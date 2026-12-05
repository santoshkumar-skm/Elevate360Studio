use crate::db::assets::{self as asset_entity, ActiveModel, Column, Entity as AssetEntity};
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use crate::thumbnail;
use axum::extract::{DefaultBodyLimit, Multipart, Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use sea_orm::*;
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use uuid::Uuid;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list_assets).post(upload_asset))
        .route("/request-upload", post(request_upload))
        .route("/finalize-upload", post(finalize_upload))
        .route("/scan", post(scan_assets))
        .route("/generate-thumbnails", post(generate_thumbnails))
        .route("/{id}", get(get_asset).delete(delete_asset))
        // Remove the default 2 MB body limit so large asset files (splats,
        // videos, 3D models) can be uploaded without the connection being
        // aborted mid-stream by the server.  The streaming ingest path in
        // upload_asset writes directly to a temp file and never buffers the
        // full body in memory, so there is no RAM concern with removing this.
        .layer(DefaultBodyLimit::disable())
}

// ── Query parameters ────────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct ListParams {
    /// Filter by asset type (image, video, environment, 3dmodel, splat)
    #[serde(rename = "type")]
    pub asset_type: Option<String>,
}

// ── Response DTOs ───────────────────────────────────────────────────────────

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetDto {
    pub id: String,
    pub name: String,
    pub url: String,
    #[serde(rename = "type")]
    pub asset_type: String,
    pub thumbnail_url: Option<String>,
    pub content_type: Option<String>,
    pub size: Option<i64>,
    pub metadata: Option<serde_json::Value>,
    pub created_at: String,
    pub updated_at: String,
}

impl AssetDto {
    fn from_model(m: asset_entity::Model, state: &AppState) -> Self {
        let url = state.storage.public_url(&m.storage_key);
        let thumbnail_url = m
            .thumbnail_key
            .as_deref()
            .map(|k| state.storage.public_url(k));
        let metadata = m
            .metadata
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok());

        Self {
            id: m.id,
            name: m.name,
            url,
            asset_type: m.asset_type,
            thumbnail_url,
            content_type: m.content_type,
            size: m.size,
            metadata,
            created_at: m.created_at,
            updated_at: m.updated_at,
        }
    }
}

// ── Handlers ────────────────────────────────────────────────────────────────

// ── Direct-upload DTOs ─────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RequestUploadInput {
    #[serde(rename = "type")]
    asset_type: String,
    filename: String,
    content_type: String,
    size: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RequestUploadResponse {
    existing: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    asset: Option<AssetDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    presigned_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    upload_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    expires_in: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FinalizeUploadInput {
    upload_key: String,
    #[serde(rename = "type")]
    asset_type: String,
    name: String,
    content_type: String,
    size: i64,
    sha256_hash: Option<String>,
    metadata: Option<serde_json::Value>,
}

// ── Handlers ────────────────────────────────────────────────────────────────

/// GET /api/assets?type={type}
async fn list_assets(
    State(state): State<AppState>,
    Query(params): Query<ListParams>,
) -> AppResult<Json<Vec<AssetDto>>> {
    let mut query = AssetEntity::find();

    if let Some(ref t) = params.asset_type
        && t != "all"
    {
        query = query.filter(Column::AssetType.eq(t.as_str()));
    }

    let models = query.all(&state.db).await?;
    let dtos: Vec<AssetDto> = models
        .into_iter()
        .map(|m| AssetDto::from_model(m, &state))
        .collect();

    Ok(Json(dtos))
}

/// GET /api/assets/:id
async fn get_asset(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<Json<AssetDto>> {
    let model = AssetEntity::find_by_id(&id)
        .one(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Asset {id} not found")))?;

    Ok(Json(AssetDto::from_model(model, &state)))
}

/// POST /api/assets  (multipart upload)
///
/// Fields:
///   - `file` (required): the asset file
///   - `name` (optional): display name (defaults to filename)
///   - `type` (required): image | video | environment | 3dmodel | splat
///   - `thumbnail` (optional): thumbnail file
///   - `metadata` (optional): JSON string
///
/// Large file strategy: each uploaded field is streamed chunk-by-chunk into a
/// temp file. This keeps RAM usage O(1 chunk) regardless of file size.
async fn upload_asset(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> AppResult<(StatusCode, Json<AssetDto>)> {
    // (filename, tmp_path, content_type, size_bytes)
    let mut file_data: Option<(String, std::path::PathBuf, String, i64)> = None;
    // (filename, tmp_path, content_type)
    let mut thumb_data: Option<(String, std::path::PathBuf, String)> = None;
    let mut name: Option<String> = None;
    let mut asset_type: Option<String> = None;
    let mut metadata_str: Option<String> = None;

    while let Some(mut field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::BadRequest(e.to_string()))?
    {
        let field_name = field.name().unwrap_or_default().to_string();
        match field_name.as_str() {
            "file" => {
                let fname = field.file_name().unwrap_or("upload").to_string();
                let ct = field
                    .content_type()
                    .unwrap_or("application/octet-stream")
                    .to_string();

                let tmp = tempfile::NamedTempFile::new()?;
                let (std_file, tmp_path) =
                    tmp.keep().map_err(|e| AppError::Io(e.error))?;
                // 4 MiB write buffer: coalesces the many small TCP-sized
                // chunks from the multipart stream into large disk writes,
                // dramatically reducing I/O syscalls for large files.
                let mut tmp_file = tokio::io::BufWriter::with_capacity(
                    4 * 1024 * 1024,
                    tokio::fs::File::from_std(std_file),
                );
                let mut size: i64 = 0;

                while let Some(chunk) = field
                    .chunk()
                    .await
                    .map_err(|e| AppError::BadRequest(e.to_string()))?
                {
                    tmp_file.write_all(&chunk).await?;
                    size += chunk.len() as i64;
                }
                tmp_file.flush().await?;
                drop(tmp_file);

                file_data = Some((fname, tmp_path, ct, size));
            }
            "thumbnail" => {
                let fname = field.file_name().unwrap_or("thumb").to_string();
                let ct = field
                    .content_type()
                    .unwrap_or("image/png")
                    .to_string();

                let tmp = tempfile::NamedTempFile::new()?;
                let (std_file, tmp_path) =
                    tmp.keep().map_err(|e| AppError::Io(e.error))?;
                let mut tmp_file = tokio::io::BufWriter::with_capacity(
                    4 * 1024 * 1024,
                    tokio::fs::File::from_std(std_file),
                );

                while let Some(chunk) = field
                    .chunk()
                    .await
                    .map_err(|e| AppError::BadRequest(e.to_string()))?
                {
                    tmp_file.write_all(&chunk).await?;
                }
                tmp_file.flush().await?;
                drop(tmp_file);

                thumb_data = Some((fname, tmp_path, ct));
            }
            "name" => {
                name = Some(
                    field
                        .text()
                        .await
                        .map_err(|e| AppError::BadRequest(e.to_string()))?,
                );
            }
            "type" => {
                asset_type = Some(
                    field
                        .text()
                        .await
                        .map_err(|e| AppError::BadRequest(e.to_string()))?,
                );
            }
            "metadata" => {
                metadata_str = Some(
                    field
                        .text()
                        .await
                        .map_err(|e| AppError::BadRequest(e.to_string()))?,
                );
            }
            _ => {}
        }
    }

    let (filename, tmp_path, content_type, size) =
        file_data.ok_or_else(|| AppError::BadRequest("Missing 'file' field".into()))?;
    let atype =
        asset_type.ok_or_else(|| AppError::BadRequest("Missing 'type' field".into()))?;

    // Determine the storage sub-folder from asset type
    let folder = type_to_folder(&atype);
    let storage_key = random_key(folder, &filename);

    state
        .storage
        .put_file(&storage_key, &tmp_path, &content_type)
        .await?;

    // Upload thumbnail if provided, otherwise auto-generate for eligible types
    let thumbnail_key = if let Some((thumb_name, thumb_tmp, thumb_ct)) = thumb_data {
        let tk = random_key(folder, &thumb_name);
        state.storage.put_file(&tk, &thumb_tmp, &thumb_ct).await?;
        Some(tk)
    } else {
        // Auto-generate a lightweight thumbnail for image-based assets
        thumbnail::generate_and_store(
            state.storage.as_ref(),
            &atype,
            &content_type,
            &tmp_path,
            folder,
            &filename,
        )
        .await?
    };

    let now = chrono::Utc::now().to_rfc3339();
    let display_name = name.unwrap_or_else(|| filename.clone());
    let id = Uuid::new_v4().to_string();

    // Insert into database
    let active = ActiveModel {
        id: Set(id.clone()),
        name: Set(display_name),
        asset_type: Set(atype),
        storage_key: Set(storage_key),
        content_type: Set(Some(content_type)),
        size: Set(Some(size)),
        thumbnail_key: Set(thumbnail_key),
        metadata: Set(metadata_str),
        created_at: Set(now.clone()),
        updated_at: Set(now),
    };
    let model = active.insert(&state.db).await?;

    Ok((
        StatusCode::CREATED,
        Json(AssetDto::from_model(model, &state)),
    ))
}

/// POST /api/assets/request-upload
///
/// Step 1 of the direct-upload flow. The server returns a presigned PUT URL
/// for browser->S3 upload, without checksum or dedup requirements.
///
/// Logging at every decision point so the bottleneck can be identified.
async fn request_upload(
    State(state): State<AppState>,
    Json(input): Json<RequestUploadInput>,
) -> AppResult<Json<RequestUploadResponse>> {
    tracing::info!(
        filename = %input.filename,
        asset_type = %input.asset_type,
        content_type = %input.content_type,
        size = input.size,
        "[request-upload] Step 1: Received upload request"
    );

    let folder = type_to_folder(&input.asset_type);
    let storage_key = random_key(folder, &input.filename);

    tracing::info!(storage_key = %storage_key, "[request-upload] Step 2: Computed storage key");

    // No dedup check in UUID-key mode.
    let existing: Option<asset_entity::Model> = None;

    if let Some(model) = existing {
        tracing::info!(
            storage_key = %storage_key,
            asset_id = %model.id,
            "[request-upload] Step 3: Dedup hit — returning existing asset"
        );
        return Ok(Json(RequestUploadResponse {
            existing: true,
            asset: Some(AssetDto::from_model(model, &state)),
            presigned_url: None,
            upload_key: None,
            expires_in: None,
        }));
    }

    tracing::info!(storage_key = %storage_key, "[request-upload] Step 3: No dedup hit — requesting presigned URL");

    const EXPIRES_SECS: u64 = 3600;
    let t0 = std::time::Instant::now();
    let presigned_url = state
        .storage
        .presign_put_url(&storage_key, &input.content_type, EXPIRES_SECS)
        .await?;
    tracing::info!(
        elapsed_ms = t0.elapsed().as_millis(),
        "[request-upload] Step 4: Presign call completed"
    );

    match presigned_url {
        None => {
            tracing::warn!("[request-upload] Storage backend does not support presigned URLs");
            Err(AppError::BadRequest(
                "Direct upload not supported by this storage backend. Use the standard upload endpoint.".into(),
            ))
        }
        Some(url) => {
            tracing::info!(
                upload_key = %storage_key,
                expires_secs = EXPIRES_SECS,
                "[request-upload] Step 5: Returning presigned URL to client"
            );
            Ok(Json(RequestUploadResponse {
                existing: false,
                asset: None,
                presigned_url: Some(url),
                upload_key: Some(storage_key),
                expires_in: Some(EXPIRES_SECS),
            }))
        }
    }
}

/// POST /api/assets/finalize-upload
///
/// Step 2 of the direct-upload flow.  Called after the browser has
/// successfully PUT the file directly to S3.  Verifies the object exists in
/// storage, inserts a DB record, and returns the `AssetDto`.
async fn finalize_upload(
    State(state): State<AppState>,
    Json(input): Json<FinalizeUploadInput>,
) -> AppResult<(StatusCode, Json<AssetDto>)> {
    tracing::info!(
        upload_key = %input.upload_key,
        asset_type = %input.asset_type,
        name = %input.name,
        size = input.size,
        sha256 = ?input.sha256_hash,
        "[finalize-upload] Step 1: Received finalize request"
    );

    // Confirm the object was actually uploaded to S3
    let t0 = std::time::Instant::now();
    let exists = state.storage.exists(&input.upload_key).await?;
    tracing::info!(
        exists,
        elapsed_ms = t0.elapsed().as_millis(),
        "[finalize-upload] Step 2: Storage existence check"
    );

    if !exists {
        tracing::warn!(upload_key = %input.upload_key, "[finalize-upload] Object not found in storage — client may not have completed the PUT");
        return Err(AppError::NotFound(format!(
            "Object '{}' not found in storage. Ensure the S3 PUT completed successfully.",
            input.upload_key
        )));
    }

    // Serialise optional metadata
    let metadata_str = input
        .metadata
        .as_ref()
        .map(|m| serde_json::to_string(m))
        .transpose()?;

    let now = chrono::Utc::now().to_rfc3339();
    let id = Uuid::new_v4().to_string();

    // Auto-generate a lightweight thumbnail for eligible image-based assets
    let folder = type_to_folder(&input.asset_type);
    let thumb_key = thumbnail::generate_and_store_from_storage(
        state.storage.as_ref(),
        &input.asset_type,
        &input.content_type,
        &input.upload_key,
        folder,
        &input.name,
    )
    .await?;

    let active = ActiveModel {
        id: Set(id.clone()),
        name: Set(input.name.clone()),
        asset_type: Set(input.asset_type.clone()),
        storage_key: Set(input.upload_key.clone()),
        content_type: Set(Some(input.content_type.clone())),
        size: Set(Some(input.size)),
        thumbnail_key: Set(thumb_key),
        metadata: Set(metadata_str),
        created_at: Set(now.clone()),
        updated_at: Set(now),
    };
    let model = active.insert(&state.db).await?;

    tracing::info!(
        asset_id = %model.id,
        upload_key = %input.upload_key,
        name = %input.name,
        "[finalize-upload] Step 3: Asset registered in database — upload complete"
    );

    Ok((StatusCode::CREATED, Json(AssetDto::from_model(model, &state))))
}

/// DELETE /api/assets/:id
///
/// S3 objects are reference-counted: the object is only deleted from storage
/// when the last DB row pointing to that `storage_key` is removed.  This
/// preserves shared content when multiple upload records deduplicate to the
/// same hash-based key.
async fn delete_asset(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<StatusCode> {
    let model = AssetEntity::find_by_id(&id)
        .one(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Asset {id} not found")))?;

    // Reference-counted delete for main storage object
    let ref_count = AssetEntity::find()
        .filter(Column::StorageKey.eq(&model.storage_key))
        .count(&state.db)
        .await?;
    if ref_count <= 1 {
        let _ = state.storage.delete(&model.storage_key).await;
    }

    // Reference-counted delete for thumbnail
    if let Some(ref tk) = model.thumbnail_key {
        let thumb_ref_count = AssetEntity::find()
            .filter(Column::ThumbnailKey.eq(tk.as_str()))
            .count(&state.db)
            .await?;
        if thumb_ref_count <= 1 {
            let _ = state.storage.delete(tk).await;
        }
    }

    // Remove from DB
    AssetEntity::delete_by_id(&id).exec(&state.db).await?;

    Ok(StatusCode::NO_CONTENT)
}

/// POST /api/assets/scan
///
/// Scan the storage backend for existing files and register any that
/// are not yet tracked in the database.  This is useful for bootstrapping
/// from an existing `public/` directory.
async fn scan_assets(State(state): State<AppState>) -> AppResult<Json<ScanResult>> {
    let folders = [
        ("images", "image"),
        ("videos", "video"),
        ("env", "environment"),
        ("3d-models", "3dmodel"),
        ("splats", "splat"),
    ];

    let mut added = 0u32;
    let mut skipped = 0u32;

    for (folder, atype) in &folders {
        let objects = state.storage.list(folder).await.unwrap_or_default();

        for obj in objects {
            // Skip thumbnails (we'll link them to their parent)
            let key = &obj.key;
            if is_thumbnail(key) {
                continue;
            }

            // Check if already in DB
            let exists = AssetEntity::find()
                .filter(Column::StorageKey.eq(key.as_str()))
                .one(&state.db)
                .await?;

            if exists.is_some() {
                skipped += 1;
                continue;
            }

            let name = key
                .rsplit('/')
                .next()
                .unwrap_or(key)
                .to_string();

            // Look for a thumbnail with similar name
            let thumb = find_thumbnail_key(key);
            let thumb_exists = if let Some(ref tk) = thumb {
                state.storage.exists(tk).await.unwrap_or(false)
            } else {
                false
            };

            let id = Uuid::new_v4().to_string();
            let now = chrono::Utc::now().to_rfc3339();

            let active = ActiveModel {
                id: Set(id),
                name: Set(name),
                asset_type: Set(ToString::to_string(&atype)),
                storage_key: Set(key.clone()),
                content_type: Set(obj.content_type.clone()),
                size: Set(Some(obj.size as i64)),
                thumbnail_key: Set(if thumb_exists { thumb } else { None }),
                metadata: Set(None),
                created_at: Set(now.clone()),
                updated_at: Set(now),
            };
            active.insert(&state.db).await?;
            added += 1;
        }
    }

    Ok(Json(ScanResult { added, skipped }))
}

/// POST /api/assets/generate-thumbnails
///
/// Batch-generate thumbnails for existing assets that are eligible (image,
/// environment) but don't yet have a `thumbnail_key`.  Returns the count
/// of thumbnails generated and skipped.
async fn generate_thumbnails(State(state): State<AppState>) -> AppResult<Json<ThumbnailResult>> {
    let assets = AssetEntity::find()
        .filter(Column::ThumbnailKey.is_null())
        .all(&state.db)
        .await?;

    let mut generated = 0u32;
    let mut skipped = 0u32;

    for model in assets {
        let ct = model.content_type.as_deref().unwrap_or("");
        let folder = type_to_folder(&model.asset_type);

        let result = thumbnail::generate_and_store_from_storage(
            state.storage.as_ref(),
            &model.asset_type,
            ct,
            &model.storage_key,
            folder,
            &model.name,
        )
        .await;

        match result {
            Ok(Some(thumb_key)) => {
                // Update the DB record with the new thumbnail key
                let mut active: ActiveModel = model.into();
                active.thumbnail_key = Set(Some(thumb_key));
                active.updated_at = Set(chrono::Utc::now().to_rfc3339());
                active.update(&state.db).await?;
                generated += 1;
            }
            Ok(None) => {
                skipped += 1;
            }
            Err(e) => {
                tracing::warn!(error = %e, "Failed to generate thumbnail, skipping");
                skipped += 1;
            }
        }
    }

    Ok(Json(ThumbnailResult { generated, skipped }))
}

#[derive(Serialize)]
struct ThumbnailResult {
    generated: u32,
    skipped: u32,
}

#[derive(Serialize)]
struct ScanResult {
    added: u32,
    skipped: u32,
}

// ── Helpers ─────────────────────────────────────────────────────────────────

fn type_to_folder(asset_type: &str) -> &str {
    match asset_type {
        "image" => "images",
        "video" => "videos",
        "environment" => "env",
        "3dmodel" => "3d-models",
        "splat" => "splats",
        _ => "uploads",
    }
}

/// Build a UUID-backed storage key.
///
/// Format: `{folder}/{id[0..2]}/{id[2..4]}/{id}.{ext}`
fn random_key(folder: &str, original_filename: &str) -> String {
    let ext = std::path::Path::new(original_filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{e}"))
        .unwrap_or_default();
    let id = Uuid::new_v4().to_string();
    format!("{folder}/{}/{}/{id}{ext}", &id[0..2], &id[2..4])
}

fn is_thumbnail(key: &str) -> bool {
    // PNGs/JPGs living next to non-image assets are likely thumbnails
    let lower = key.to_lowercase();
    let in_non_image_folder = lower.starts_with("3d-models/")
        || lower.starts_with("splats/")
        || lower.starts_with("env/");
    in_non_image_folder && (lower.ends_with(".png") || lower.ends_with(".jpg"))
}

fn find_thumbnail_key(key: &str) -> Option<String> {
    let stem = std::path::Path::new(key)
        .file_stem()?
        .to_str()?;
    let parent = key.rsplit_once('/')?.0;
    // Try .png first, then .jpg
    Some(format!("{parent}/{stem}.png"))
}
