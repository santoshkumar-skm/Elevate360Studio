use super::{ByteStream, ObjectMeta, StorageBackend};
use crate::config::S3Config;
use crate::error::{AppError, AppResult};
use async_trait::async_trait;
use aws_sdk_s3::Client;
use aws_sdk_s3::config::{Credentials, Region};
use aws_sdk_s3::presigning::PresigningConfig;
use aws_sdk_s3::types::{CompletedMultipartUpload, CompletedPart};
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio_util::io::ReaderStream;

/// Walk the full error source chain and join all messages with ": ".
/// AWS SDK's Display shows just "service error"; the actual code/message is
/// in one of the sources (e.g. "AccessDenied: Access Denied").
fn fmt_sdk_err(e: &dyn std::error::Error) -> String {
    let mut parts = vec![e.to_string()];
    let mut src = e.source();
    while let Some(s) = src {
        let msg = s.to_string();
        if !msg.is_empty() && !parts.contains(&msg) {
            parts.push(msg);
        }
        src = s.source();
    }
    parts.join(": ")
}

/// Stores user content in an S3-compatible bucket.
///
/// Keys are stored *as-is* inside the bucket (e.g. `"images/photo.jpg"`).
#[derive(Clone)]
pub struct S3Storage {
    /// Client used for all regular S3 operations (get, put, list, delete).
    client: Client,
    /// Separate client used *only* for generating presigned URLs.
    ///
    /// When `PUBLIC_URL` is configured its endpoint is set to the public-facing
    /// address of the server (e.g. `https://example.trycloudflare.com`).  This
    /// makes the AWS SDK embed that host into the signature so that the browser
    /// can send the PUT directly to the public URL without a signature mismatch.
    /// The `xrserver` bucket proxy then forwards the request (with
    /// `preserve_host=true`) to SeaweedFS, which validates correctly because the
    /// host in the presigned URL matches what it receives.
    presign_client: Client,
    bucket: String,
    /// URL prefix for the proxy endpoint that forwards to S3
    /// (e.g. "/content"). The server proxies reads so we never
    /// expose raw S3 URLs to the browser.
    url_prefix: String,
}

impl S3Storage {
    /// Build an `aws_sdk_s3::Client`.
    ///
    /// Uses `aws_config::load_from_env()` to obtain the full default
    /// credentials chain (env vars → ~/.aws → **EC2 instance metadata**).
    /// Explicit access key / secret from `S3Config` override that chain when
    /// provided (useful for local dev with MinIO / SeaweedFS).
    ///
    /// `endpoint` overrides the S3 endpoint URL; `force_path_style` is
    /// enabled whenever an endpoint is supplied.
    async fn build_client(cfg: &S3Config, endpoint: Option<&str>) -> Client {
        // Load the default AWS config — this resolves credentials from the
        // standard chain (env vars, ~/.aws/credentials, EC2 IMDS, ECS, …).
        let sdk_config = aws_config::load_from_env().await;

        let mut builder = aws_sdk_s3::config::Builder::from(&sdk_config)
            .region(Region::new(cfg.region.clone()));

        if let Some(ep) = endpoint {
            builder = builder.endpoint_url(ep).force_path_style(true);
        }

        // If explicit credentials were supplied in .env, they take priority.
        if let (Some(ak), Some(sk)) = (&cfg.access_key_id, &cfg.secret_access_key) {
            builder = builder.credentials_provider(Credentials::new(
                ak.clone(),
                sk.clone(),
                None,
                None,
                "env",
            ));
        }

        Client::from_conf(builder.build())
    }

    /// Create a new S3Storage from the app's S3Config.
    ///
    /// `presign_endpoint` — when `Some`, a *second* S3 client is built using
    /// this URL as its endpoint purely for generating presigned URLs.  Use the
    /// public-facing server URL (`PUBLIC_URL`) here so that the AWS Sig V4
    /// signature embeds the correct host from the start.
    pub async fn new(
        cfg: &S3Config,
        url_prefix: impl Into<String>,
        presign_endpoint: Option<String>,
    ) -> AppResult<Self> {
        let client = Self::build_client(cfg, cfg.endpoint.as_deref()).await;

        // Build a dedicated presign client when a public URL override is given.
        // Falls back to the regular client when no override is configured.
        let presign_client = match presign_endpoint.as_deref() {
            Some(public_ep) => Self::build_client(cfg, Some(public_ep)).await,
            None => client.clone(),
        };

        Ok(Self {
            client,
            presign_client,
            bucket: cfg.bucket.clone(),
            url_prefix: url_prefix.into(),
        })
    }
}

#[async_trait]
impl StorageBackend for S3Storage {
    async fn put(&self, key: &str, data: bytes::Bytes, content_type: &str) -> AppResult<String> {
        self.client
            .put_object()
            .bucket(&self.bucket)
            .key(key)
            .body(data.into())
            .content_type(content_type)
            .send()
            .await
            .map_err(|e| AppError::S3(fmt_sdk_err(&e)))?;

        Ok(self.public_url(key))
    }

    /// Upload a temp file to S3.
    ///
    /// Files smaller than 5 MB use a single PutObject call. Larger files use
    /// the multipart upload API (8 MB parts). This keeps RAM usage O(1 part)
    /// regardless of file size and supports files up to 5 TB.
    async fn put_file(
        &self,
        key: &str,
        path: &std::path::Path,
        content_type: &str,
    ) -> AppResult<String> {
        const MULTIPART_THRESHOLD: u64 = 5 * 1024 * 1024; // 5 MB
        const PART_SIZE: usize = 8 * 1024 * 1024; // 8 MB

        let file_size = tokio::fs::metadata(path).await?.len();

        // For small files use a single PutObject — no multipart permissions needed.
        if file_size < MULTIPART_THRESHOLD {
            let data = tokio::fs::read(path).await?;
            tokio::fs::remove_file(path).await.ok();
            return self.put(key, data.into(), content_type).await;
        }

        // Initiate multipart upload
        let create_resp = self
            .client
            .create_multipart_upload()
            .bucket(&self.bucket)
            .key(key)
            .content_type(content_type)
            .send()
            .await
            .map_err(|e| AppError::S3(fmt_sdk_err(&e)))?;

        let upload_id = create_resp
            .upload_id()
            .ok_or_else(|| AppError::S3("No upload_id returned from S3".into()))?
            .to_string();

        // Upload parts
        let mut file = tokio::fs::File::open(path).await?;
        let mut part_number = 1i32;
        let mut completed_parts: Vec<CompletedPart> = Vec::new();

        loop {
            // Read up to PART_SIZE bytes from the file
            let mut buf = vec![0u8; PART_SIZE];
            let mut total = 0usize;
            while total < PART_SIZE {
                let n = file.read(&mut buf[total..]).await?;
                if n == 0 {
                    break; // EOF
                }
                total += n;
            }

            if total == 0 {
                break; // nothing left to upload
            }
            buf.truncate(total);

            let part_bytes = bytes::Bytes::from(buf);
            let part_resp = self
                .client
                .upload_part()
                .bucket(&self.bucket)
                .key(key)
                .upload_id(&upload_id)
                .part_number(part_number)
                .body(part_bytes.into())
                .send()
                .await
                .map_err(|e| AppError::S3(format!("upload_part {part_number}: {}", fmt_sdk_err(&e))))?;

            let etag = part_resp
                .e_tag()
                .ok_or_else(|| AppError::S3(format!("No ETag in part {part_number} response")))?
                .to_string();

            completed_parts.push(
                CompletedPart::builder()
                    .part_number(part_number)
                    .e_tag(etag)
                    .build(),
            );

            part_number += 1;

            // If we read less than a full part, we've hit EOF
            if total < PART_SIZE {
                break;
            }
        }

        // Complete the multipart upload
        let completed_upload = CompletedMultipartUpload::builder()
            .set_parts(Some(completed_parts))
            .build();

        self.client
            .complete_multipart_upload()
            .bucket(&self.bucket)
            .key(key)
            .upload_id(&upload_id)
            .multipart_upload(completed_upload)
            .send()
            .await
            .map_err(|e| AppError::S3(fmt_sdk_err(&e)))?;

        // Clean up temp file
        tokio::fs::remove_file(path).await.ok();

        Ok(self.public_url(key))
    }

    async fn get(&self, key: &str) -> AppResult<(ObjectMeta, ByteStream)> {
        let resp = self
            .client
            .get_object()
            .bucket(&self.bucket)
            .key(key)
            .send()
            .await
            .map_err(|e| AppError::S3(fmt_sdk_err(&e)))?;

        let meta = ObjectMeta {
            key: key.to_string(),
            content_type: resp.content_type().map(|s| s.to_string()),
            size: resp.content_length().unwrap_or(0) as u64,
            last_modified: resp.last_modified().map(|t| t.to_string()),
        };

        // Stream the S3 body via AsyncRead → ReaderStream so hyper delivers
        // data in small chunks (≤64 KiB) to the socket.  Collecting the whole
        // body into a single Bytes panics on Windows for objects ≥ 4 GiB
        // because IoSlice::new() asserts buf.len() ≤ u32::MAX.
        let reader = resp.body.into_async_read();
        let byte_stream: ByteStream = Box::pin(ReaderStream::new(reader));

        Ok((meta, byte_stream))
    }

    /// Issue a ranged S3 GetObject using the native `Range` header.
    ///
    /// S3 returns `Content-Range: bytes start-end/total` for range requests.
    /// `meta.size` is set to the **total** object size extracted from that
    /// header so the caller can build a correct `Content-Range` response.
    async fn get_range(
        &self,
        key: &str,
        start: u64,
        end: Option<u64>,
    ) -> AppResult<(ObjectMeta, ByteStream)> {
        let range_header = match end {
            Some(e) => format!("bytes={start}-{e}"),
            None => format!("bytes={start}-"),
        };

        let resp = self
            .client
            .get_object()
            .bucket(&self.bucket)
            .key(key)
            .range(range_header)
            .send()
            .await
            .map_err(|e| AppError::S3(fmt_sdk_err(&e)))?;

        // S3 returns "Content-Range: bytes start-end/total"; extract total.
        let total_size = resp
            .content_range()
            .and_then(|cr| cr.rsplit('/').next())
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or_else(|| start + resp.content_length().unwrap_or(0) as u64);

        let meta = ObjectMeta {
            key: key.to_string(),
            content_type: resp.content_type().map(|s| s.to_string()),
            size: total_size, // total object size, not range size
            last_modified: resp.last_modified().map(|t| t.to_string()),
        };

        // Same chunked streaming approach as get() — avoids the ≥4 GiB
        // single-Bytes panic on Windows.
        let reader = resp.body.into_async_read();
        let byte_stream: ByteStream = Box::pin(ReaderStream::new(reader));

        Ok((meta, byte_stream))
    }

    async fn get_bytes(&self, key: &str) -> AppResult<(ObjectMeta, bytes::Bytes)> {
        let resp = self
            .client
            .get_object()
            .bucket(&self.bucket)
            .key(key)
            .send()
            .await
            .map_err(|e| AppError::S3(e.to_string()))?;

        let meta = ObjectMeta {
            key: key.to_string(),
            content_type: resp.content_type().map(|s| s.to_string()),
            size: resp.content_length().unwrap_or(0) as u64,
            last_modified: resp.last_modified().map(|t| t.to_string()),
        };

        let data = resp
            .body
            .collect()
            .await
            .map_err(|e| AppError::S3(fmt_sdk_err(&e)))?
            .into_bytes();

        Ok((meta, data))
    }

    async fn exists(&self, key: &str) -> AppResult<bool> {
        match self
            .client
            .head_object()
            .bucket(&self.bucket)
            .key(key)
            .send()
            .await
        {
            Ok(_) => Ok(true),
            Err(e) => {
                let svc = e.into_service_error();
                if svc.is_not_found() {
                    Ok(false)
                } else {
                    Err(AppError::S3(fmt_sdk_err(&svc)))
                }
            }
        }
    }

    async fn delete(&self, key: &str) -> AppResult<()> {
        self.client
            .delete_object()
            .bucket(&self.bucket)
            .key(key)
            .send()
            .await
            .map_err(|e| AppError::S3(fmt_sdk_err(&e)))?;
        Ok(())
    }

    async fn list(&self, prefix: &str) -> AppResult<Vec<ObjectMeta>> {
        let resp = self
            .client
            .list_objects_v2()
            .bucket(&self.bucket)
            .prefix(prefix)
            .delimiter("/")
            .send()
            .await
            .map_err(|e| AppError::S3(fmt_sdk_err(&e)))?;

        let items = resp
            .contents()
            .iter()
            .map(|obj| ObjectMeta {
                key: obj.key().unwrap_or_default().to_string(),
                content_type: None,
                size: obj.size().unwrap_or(0) as u64,
                last_modified: obj.last_modified().map(|t| t.to_string()),
            })
            .collect();

        Ok(items)
    }

    fn public_url(&self, key: &str) -> String {
        format!("{}/{}", self.url_prefix.trim_end_matches('/'), key)
    }

    async fn presign_put_url(
        &self,
        key: &str,
        content_type: &str,
        expires_secs: u64,
    ) -> AppResult<Option<String>> {
        tracing::info!(
            key,
            content_type,
            expires_secs,
            "[presign] Generating presigned PUT URL"
        );

        let ps_config = PresigningConfig::builder()
            .expires_in(Duration::from_secs(expires_secs))
            .build()
            .map_err(|e| AppError::S3(format!("presign config: {e}")))?;

        let presigned = self
            .presign_client
            .put_object()
            .bucket(&self.bucket)
            .key(key)
            .content_type(content_type)
            .presigned(ps_config)
            .await
            .map_err(|e| AppError::S3(format!("presign_put: {e}")))?;

        let url = presigned.uri().to_string();
        tracing::info!(key, url = %url, expires_secs, "[presign] Presigned PUT URL ready");

        Ok(Some(url))
    }
}
