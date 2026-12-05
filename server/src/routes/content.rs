use crate::error::{AppError, AppResult};
use crate::state::AppState;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;

/// Percent-decode a URI path segment into a storage key string.
/// Falls back to the encoded form if decoding produces invalid UTF-8.
fn decode_key(encoded: &str) -> String {
    urlencoding::decode(encoded)
        .map(|s| s.into_owned())
        .unwrap_or_else(|_| encoded.to_string())
}

/// User-content folders that are served from the storage backend.
const CONTENT_FOLDERS: &[&str] = &[
    "3d-models",
    "env",
    "images",
    "splats",
    "videos",
    "workspaces",
];

/// Build a router that proxies requests for user-content folders to the
/// storage backend.  Any path starting with one of `CONTENT_FOLDERS`
/// is intercepted; everything else falls through.
pub fn router() -> Router<AppState> {
    // Catch-all for each content folder
    Router::new()
        .route("/3d-models/{*path}", axum::routing::any(proxy_content))
        .route("/env/{*path}", axum::routing::any(proxy_content))
        .route("/images/{*path}", axum::routing::any(proxy_content))
        .route("/splats/{*path}", axum::routing::any(proxy_content))
        .route("/videos/{*path}", axum::routing::any(proxy_content))
        .route("/workspaces/{*path}", axum::routing::any(proxy_content))
}

/// Proxy handler: reads the object from the storage backend and returns it
/// with the correct `Content-Type`.
///
/// Supports:
/// - `HEAD` — existence check + metadata headers (used by CreateSplat.ts).
/// - `GET`  — full `200 OK` or `206 Partial Content` when a `Range` header
///            is present. `Accept-Ranges: bytes` is always advertised so
///            browsers can seek inside video/audio elements.
async fn proxy_content(
    State(state): State<AppState>,
    req: Request,
) -> AppResult<Response> {
    let uri_path = req.uri().path().trim_start_matches('/');

    // Verify the path starts with a known content folder
    let is_content = CONTENT_FOLDERS
        .iter()
        .any(|f| uri_path.starts_with(f));

    if !is_content {
        return Err(AppError::NotFound("Not a content path".into()));
    }

    // Percent-decode so filenames with spaces/special chars resolve correctly
    let key = decode_key(uri_path);

    // ── HEAD ──────────────────────────────────────────────────────────────
    if req.method() == Method::HEAD {
        let exists = state.storage.exists(&key).await?;
        if !exists {
            return Ok(StatusCode::NOT_FOUND.into_response());
        }
        let content_type = mime_guess::from_path(&key)
            .first()
            .map(|m| m.to_string())
            .unwrap_or_else(|| "application/octet-stream".into());

        let mut resp = StatusCode::OK.into_response();
        let h = resp.headers_mut();
        h.insert(
            "Content-Type",
            HeaderValue::from_str(&content_type)
                .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")),
        );
        h.insert("Accept-Ranges", HeaderValue::from_static("bytes"));
        return Ok(resp);
    }

    // ── Range request (GET with Range header) ─────────────────────────────
    if let Some(range_val) = req.headers().get("range").and_then(|v| v.to_str().ok()) {
        if let Some(range_part) = range_val.strip_prefix("bytes=") {
            // Only handle the first range specifier (no multi-range)
            let first_range = range_part.split(',').next().unwrap_or("");
            let (start_str, end_str) = first_range
                .split_once('-')
                .unwrap_or((first_range, ""));

            if let Ok(start) = start_str.trim().parse::<u64>() {
                let end: Option<u64> = end_str.trim().parse().ok();

                let (meta, stream) = state.storage.get_range(&key, start, end).await?;

                // meta.size is the *total* object size.
                let total = meta.size;
                let actual_end = end
                    .map(|e| e.min(total.saturating_sub(1)))
                    .unwrap_or(total.saturating_sub(1));
                let range_len = (actual_end + 1).saturating_sub(start);

                let content_type = meta
                    .content_type
                    .or_else(|| mime_guess::from_path(&key).first().map(|m| m.to_string()))
                    .unwrap_or_else(|| "application/octet-stream".into());

                let body = Body::from_stream(stream);
                return Ok(Response::builder()
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header("Content-Type", content_type)
                    .header(
                        "Content-Range",
                        format!("bytes {start}-{actual_end}/{total}"),
                    )
                    .header("Content-Length", range_len.to_string())
                    .header("Accept-Ranges", "bytes")
                    .header("Cache-Control", "public, max-age=3600")
                    .body(body)
                    .map_err(|e| AppError::Internal(e.to_string()))?);
            }
        }
    }

    // ── Full GET ──────────────────────────────────────────────────────────
    let (meta, stream) = state.storage.get(&key).await?;

    let content_type = meta
        .content_type
        .or_else(|| mime_guess::from_path(&key).first().map(|m| m.to_string()))
        .unwrap_or_else(|| "application/octet-stream".into());

    let body = Body::from_stream(stream);

    let mut resp = Response::builder()
        .status(StatusCode::OK)
        .header("Content-Type", &content_type)
        .header("Accept-Ranges", "bytes")
        .body(body)
        .map_err(|e| AppError::Internal(e.to_string()))?;

    if meta.size > 0 {
        resp.headers_mut().insert(
            "Content-Length",
            HeaderValue::from_str(&meta.size.to_string()).unwrap(),
        );
    }

    resp.headers_mut().insert(
        "Cache-Control",
        HeaderValue::from_static("public, max-age=3600"),
    );

    Ok(resp)
}
