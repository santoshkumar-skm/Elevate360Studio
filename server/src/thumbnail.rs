//! Lightweight thumbnail generation for image-based assets.
//!
//! Produces a small JPEG thumbnail (≤ 200px on the longest side) that the
//! Asset Browser can load instantly instead of pulling the full-resolution file.

use crate::error::{AppError, AppResult};
use crate::storage::StorageBackend;
use std::path::Path;

/// Maximum dimension (width or height) for generated thumbnails.
const THUMB_MAX_DIM: u32 = 200;

/// JPEG quality (1–100). 70 gives good visual quality at small file sizes.
const THUMB_QUALITY: u8 = 70;

/// Asset types eligible for automatic thumbnail generation.
fn supports_auto_thumbnail(asset_type: &str, content_type: &str) -> bool {
    match asset_type {
        "image" | "environment" => content_type.starts_with("image/"),
        _ => false,
    }
}

/// Generate a thumbnail from a local temp file and upload it to storage.
///
/// Returns `Some(thumbnail_storage_key)` on success, or `None` if the asset
/// type / content type is not eligible or the image cannot be decoded.
pub async fn generate_and_store(
    storage: &dyn StorageBackend,
    asset_type: &str,
    content_type: &str,
    source_path: &Path,
    storage_folder: &str,
    original_filename: &str,
) -> AppResult<Option<String>> {
    if !supports_auto_thumbnail(asset_type, content_type) {
        return Ok(None);
    }

    // Read original file and generate thumbnail on a blocking thread
    let src = source_path.to_path_buf();
    let thumb_bytes = tokio::task::spawn_blocking(move || generate_jpeg_thumbnail(&src))
        .await
        .map_err(|e| AppError::Internal(format!("thumbnail task panicked: {e}")))?;

    let thumb_bytes = match thumb_bytes {
        Ok(bytes) => bytes,
        Err(e) => {
            tracing::warn!(error = %e, "Skipping thumbnail generation — image decode failed");
            return Ok(None);
        }
    };

    // Store the thumbnail
    let thumb_key = thumb_storage_key(storage_folder, original_filename);
    storage
        .put(&thumb_key, bytes::Bytes::from(thumb_bytes), "image/jpeg")
        .await?;

    tracing::info!(
        thumb_key = %thumb_key,
        "Auto-generated thumbnail stored"
    );

    Ok(Some(thumb_key))
}

/// Generate a thumbnail from a storage key (for assets already in storage, e.g. finalize-upload).
///
/// Downloads the object, generates the thumbnail, and re-uploads it.
pub async fn generate_and_store_from_storage(
    storage: &dyn StorageBackend,
    asset_type: &str,
    content_type: &str,
    storage_key: &str,
    storage_folder: &str,
    original_filename: &str,
) -> AppResult<Option<String>> {
    if !supports_auto_thumbnail(asset_type, content_type) {
        return Ok(None);
    }

    // Download the source image into memory
    let (_meta, source_bytes) = storage.get_bytes(storage_key).await?;

    let thumb_bytes =
        tokio::task::spawn_blocking(move || generate_jpeg_thumbnail_from_bytes(&source_bytes))
            .await
            .map_err(|e| AppError::Internal(format!("thumbnail task panicked: {e}")))?;

    let thumb_bytes = match thumb_bytes {
        Ok(bytes) => bytes,
        Err(e) => {
            tracing::warn!(error = %e, "Skipping thumbnail generation — image decode failed");
            return Ok(None);
        }
    };

    let thumb_key = thumb_storage_key(storage_folder, original_filename);
    storage
        .put(&thumb_key, bytes::Bytes::from(thumb_bytes), "image/jpeg")
        .await?;

    tracing::info!(thumb_key = %thumb_key, "Auto-generated thumbnail stored");

    Ok(Some(thumb_key))
}

// ── Internal helpers ────────────────────────────────────────────────────────

fn generate_jpeg_thumbnail(path: &Path) -> Result<Vec<u8>, String> {
    let img = image::open(path).map_err(|e| format!("decode: {e}"))?;
    encode_thumbnail(img)
}

fn generate_jpeg_thumbnail_from_bytes(data: &[u8]) -> Result<Vec<u8>, String> {
    let img = image::load_from_memory(data).map_err(|e| format!("decode: {e}"))?;
    encode_thumbnail(img)
}

fn encode_thumbnail(img: image::DynamicImage) -> Result<Vec<u8>, String> {
    let thumb = img.thumbnail(THUMB_MAX_DIM, THUMB_MAX_DIM);
    let rgb = thumb.to_rgb8();
    let mut buf = std::io::Cursor::new(Vec::new());
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, THUMB_QUALITY);
    encoder
        .encode_image(&rgb)
        .map_err(|e| format!("encode: {e}"))?;
    Ok(buf.into_inner())
}

/// Build a deterministic thumbnail key from the asset's folder and filename.
///
/// Format: `{folder}/thumbs/{stem}_thumb.jpg`
fn thumb_storage_key(folder: &str, original_filename: &str) -> String {
    let stem = Path::new(original_filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("thumb");
    let id = uuid::Uuid::new_v4();
    format!("{folder}/thumbs/{stem}_{id}_thumb.jpg")
}
