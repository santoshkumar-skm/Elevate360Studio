pub mod local;
pub mod s3;

use crate::error::AppResult;
use async_trait::async_trait;
use futures::Stream;
use std::pin::Pin;

/// Metadata about a stored object.
#[derive(Debug, Clone, serde::Serialize)]
pub struct ObjectMeta {
    /// Relative key (e.g. "images/photo.jpg")
    pub key: String,
    /// MIME content type
    pub content_type: Option<String>,
    /// Size in bytes
    pub size: u64,
    /// Last modified (ISO-8601)
    pub last_modified: Option<String>,
}

/// Byte-stream type returned when reading objects.
pub type ByteStream = Pin<Box<dyn Stream<Item = Result<bytes::Bytes, std::io::Error>> + Send>>;

/// Storage backend trait — implemented by both LocalStorage and S3Storage.
///
/// All keys are *relative* paths within the user-content namespace,
/// e.g. `"images/photo.jpg"` or `"workspaces/my-workspace.json"`.
#[async_trait]
pub trait StorageBackend: Send + Sync + 'static {
    /// Store bytes under the given key. Returns the publicly-accessible URL.
    async fn put(&self, key: &str, data: bytes::Bytes, content_type: &str) -> AppResult<String>;

    /// Read the object as a byte stream.
    async fn get(&self, key: &str) -> AppResult<(ObjectMeta, ByteStream)>;

    /// Read the full object into memory (convenience).
    async fn get_bytes(&self, key: &str) -> AppResult<(ObjectMeta, bytes::Bytes)>;

    /// Check whether an object exists.
    async fn exists(&self, key: &str) -> AppResult<bool>;

    /// Delete an object.
    async fn delete(&self, key: &str) -> AppResult<()>;

    /// List objects under a prefix (non-recursive). Returns keys.
    async fn list(&self, prefix: &str) -> AppResult<Vec<ObjectMeta>>;

    /// Store a local file under the given key without loading it fully into memory.
    /// Returns the publicly-accessible URL.
    ///
    /// The default implementation reads the file into memory and calls [`put`].
    /// Backends should override this for large-file efficiency (e.g. atomic rename,
    /// S3 multipart upload).
    async fn put_file(
        &self,
        key: &str,
        path: &std::path::Path,
        content_type: &str,
    ) -> AppResult<String> {
        let data = tokio::fs::read(path).await?;
        self.put(key, bytes::Bytes::from(data), content_type).await
    }

    /// Read a byte range of the object as a stream.
    ///
    /// `start` is the first byte to return (inclusive, 0-based).
    /// `end` is the last byte to return (inclusive); `None` means to end of object.
    ///
    /// The returned `ObjectMeta.size` is the **total** object size (not the range
    /// size), so callers can construct a correct `Content-Range` header.
    ///
    /// The default implementation loads the full object and slices it in memory.
    /// Backends should override for efficiency (seek for local files, S3 Range
    /// header for S3).
    async fn get_range(
        &self,
        key: &str,
        start: u64,
        end: Option<u64>,
    ) -> AppResult<(ObjectMeta, ByteStream)> {
        use futures::StreamExt;
        let (meta, full_stream) = self.get(key).await?;
        let total = meta.size;
        let actual_end = end
            .map(|e| e.min(total.saturating_sub(1)))
            .unwrap_or(total.saturating_sub(1));
        let range_len = (actual_end + 1).saturating_sub(start) as usize;

        // Collect, slice, re-wrap — correct but loads into memory.
        // Both concrete backends override this with an efficient implementation.
        let mut buf = bytes::BytesMut::new();
        let mut s = full_stream;
        while let Some(chunk) = s.next().await {
            buf.extend_from_slice(&chunk?);
        }
        let all = buf.freeze();
        let sliced = all.slice(start as usize..(start as usize + range_len).min(all.len()));
        let stream: ByteStream = Box::pin(futures::stream::once(async move { Ok(sliced) }));
        Ok((meta, stream))
    }

    /// Return a URL that the browser can use to fetch the object.
    /// For local storage this is a relative path; for S3 it may be a presigned URL
    /// or a path through the proxy endpoint.
    fn public_url(&self, key: &str) -> String;

    /// Generate a presigned PUT URL so the browser can upload directly to S3
    /// without the file passing through this server.
    ///
    /// Returns `Ok(None)` for backends that do not support presigning (e.g.
    /// local filesystem storage).  Returns `Ok(Some(url))` with a URL valid
    /// for `expires_secs` seconds for S3-compatible backends.
    async fn presign_put_url(
        &self,
        _key: &str,
        _content_type: &str,
        _expires_secs: u64,
    ) -> AppResult<Option<String>> {
        Ok(None)
    }
}

/// Convenience alias used throughout the app.
pub type DynStorage = std::sync::Arc<dyn StorageBackend>;
