use super::{ByteStream, ObjectMeta, StorageBackend};
use crate::error::{AppError, AppResult};
use async_trait::async_trait;
use std::path::{Path, PathBuf};
use tokio::fs;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

/// Stores user content on the local filesystem inside `root_dir`.
///
/// Keys map 1-to-1 to relative file paths, e.g.
/// `"images/photo.jpg"` → `<root_dir>/images/photo.jpg`.
#[derive(Debug, Clone)]
pub struct LocalStorage {
    root_dir: PathBuf,
    /// URL prefix the frontend uses to fetch content (e.g. "/content")
    url_prefix: String,
}

impl LocalStorage {
    pub fn new(root_dir: impl Into<PathBuf>, url_prefix: impl Into<String>) -> Self {
        Self {
            root_dir: root_dir.into(),
            url_prefix: url_prefix.into(),
        }
    }

    fn full_path(&self, key: &str) -> PathBuf {
        self.root_dir.join(key)
    }
}

#[async_trait]
impl StorageBackend for LocalStorage {
    async fn put(&self, key: &str, data: bytes::Bytes, _content_type: &str) -> AppResult<String> {
        let path = self.full_path(key);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).await?;
        }
        fs::write(&path, &data).await?;
        Ok(self.public_url(key))
    }

    /// Atomically move a temp file into the storage directory.
    ///
    /// Uses `fs::rename` — O(1) and zero-copy when the temp dir and storage
    /// root are on the same filesystem. Set `TMPDIR`/`TMP` to a path on the
    /// same volume as the storage root if cross-device errors occur.
    async fn put_file(&self, key: &str, path: &Path, _content_type: &str) -> AppResult<String> {
        let dest = self.full_path(key);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).await?;
        }
        fs::rename(path, &dest).await?;
        Ok(self.public_url(key))
    }

    async fn get(&self, key: &str) -> AppResult<(ObjectMeta, ByteStream)> {
        let path = self.full_path(key);
        if !path.exists() {
            return Err(AppError::NotFound(format!("Object not found: {key}")));
        }
        let meta = file_meta(key, &path).await?;
        let file = fs::File::open(&path).await?;
        let stream = ReaderStream::new(file);
        let boxed: ByteStream = Box::pin(stream);
        Ok((meta, boxed))
    }

    /// Seek to `start` and stream at most `end - start + 1` bytes.
    /// `meta.size` is the total file size for `Content-Range` construction.
    async fn get_range(
        &self,
        key: &str,
        start: u64,
        end: Option<u64>,
    ) -> AppResult<(ObjectMeta, ByteStream)> {
        let path = self.full_path(key);
        if !path.exists() {
            return Err(AppError::NotFound(format!("Object not found: {key}")));
        }
        let meta = file_meta(key, &path).await?;
        let mut file = fs::File::open(&path).await?;
        file.seek(std::io::SeekFrom::Start(start)).await?;

        let stream: ByteStream = if let Some(end_incl) = end {
            let take_len = (end_incl + 1).saturating_sub(start).min(meta.size.saturating_sub(start));
            Box::pin(ReaderStream::new(file.take(take_len)))
        } else {
            Box::pin(ReaderStream::new(file))
        };
        Ok((meta, stream))
    }

    async fn get_bytes(&self, key: &str) -> AppResult<(ObjectMeta, bytes::Bytes)> {
        let path = self.full_path(key);
        if !path.exists() {
            return Err(AppError::NotFound(format!("Object not found: {key}")));
        }
        let meta = file_meta(key, &path).await?;
        let data = fs::read(&path).await?;
        Ok((meta, bytes::Bytes::from(data)))
    }

    async fn exists(&self, key: &str) -> AppResult<bool> {
        Ok(self.full_path(key).exists())
    }

    async fn delete(&self, key: &str) -> AppResult<()> {
        let path = self.full_path(key);
        if path.exists() {
            fs::remove_file(&path).await?;
        }
        Ok(())
    }

    async fn list(&self, prefix: &str) -> AppResult<Vec<ObjectMeta>> {
        let dir = self.full_path(prefix);
        if !dir.exists() {
            return Ok(vec![]);
        }
        let mut entries = fs::read_dir(&dir).await?;
        let mut results = Vec::new();
        while let Some(entry) = entries.next_entry().await? {
            let ft = entry.file_type().await?;
            if ft.is_file() {
                let name = entry.file_name().to_string_lossy().to_string();
                let key = if prefix.is_empty() {
                    name
                } else {
                    format!("{prefix}/{name}")
                };
                let meta = file_meta(&key, &entry.path()).await?;
                results.push(meta);
            }
        }
        Ok(results)
    }

    fn public_url(&self, key: &str) -> String {
        format!("{}/{}", self.url_prefix.trim_end_matches('/'), key)
    }
}

async fn file_meta(key: &str, path: &Path) -> AppResult<ObjectMeta> {
    let md = fs::metadata(path).await?;
    let content_type = mime_guess::from_path(path)
        .first()
        .map(|m| m.to_string());
    let last_modified = md
        .modified()
        .ok()
        .map(|t| {
            let dt: chrono::DateTime<chrono::Utc> = t.into();
            dt.to_rfc3339()
        });
    Ok(ObjectMeta {
        key: key.to_string(),
        content_type,
        size: md.len(),
        last_modified,
    })
}
