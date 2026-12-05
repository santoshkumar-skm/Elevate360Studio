use crate::storage::DynStorage;
use sea_orm::DatabaseConnection;
use std::sync::Arc;

/// Shared application state injected into all handlers via Axum's `State`.
#[derive(Clone)]
pub struct AppState {
    /// Database connection (SeaORM)
    pub db: DatabaseConnection,
    /// Storage backend (local or S3)
    pub storage: DynStorage,
    /// HTTP client used by the built-in reverse proxy (shared across handlers).
    /// Also available to any route handler that needs to make outbound HTTP calls.
    #[allow(dead_code)]
    pub http_client: Arc<reqwest::Client>,
}
