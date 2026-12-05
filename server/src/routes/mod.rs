pub mod assets;
pub mod content;
pub mod llm;
pub mod workspaces;

use crate::state::AppState;
use axum::Router;

/// Build the complete API router.
pub fn api_router() -> Router<AppState> {
    Router::new()
        .nest("/api/assets", assets::router())
        .nest("/api/workspaces", workspaces::router())
        .nest("/api/llm", llm::router())
}

/// Build the content-proxy router (serves user content from storage backend).
pub fn content_router() -> Router<AppState> {
    content::router()
}
