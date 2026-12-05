use std::env;
use std::path::PathBuf;

/// Server configuration loaded from environment variables.
#[derive(Debug, Clone)]
pub struct AppConfig {
    /// Host to bind the server to
    pub host: String,
    /// Port to bind the server to
    pub port: u16,
    /// Path to the SQLite database file
    pub database_url: String,
    /// Root directory for the frontend build (dist/)
    pub static_dir: PathBuf,
    /// Root directory for user content (public/ sub-folders)
    pub content_dir: PathBuf,
    /// S3 configuration (None = use local filesystem)
    pub s3: Option<S3Config>,
    /// Optional built-in reverse proxy configuration (replaces Caddy)
    pub proxy: ProxyConfig,
    /// Public-facing base URL of this server (e.g. https://example.trycloudflare.com).
    /// When set, presigned S3 URLs have their origin rewritten to this value so
    /// browsers can reach them through a reverse proxy / tunnel.
    pub public_url: Option<String>,
}

/// S3 storage configuration.
#[derive(Debug, Clone)]
pub struct S3Config {
    pub bucket: String,
    pub region: String,
    pub endpoint: Option<String>,
    pub access_key_id: Option<String>,
    pub secret_access_key: Option<String>,
}

/// Optional built-in reverse proxy configuration.
///
/// All fields are `None` by default (proxy disabled). Set them via `.env` to
/// enable Caddy-free operation:
///
/// * `PROXY_S3_URL=http://localhost:8333`   — forwards `/{S3_BUCKET}/*` to SeaweedFS/MinIO.
/// * `PROXY_FRONTEND_URL=http://localhost:8000` — forwards the SPA fallback (including
///   WebSocket/HMR upgrades) to the Vite dev server.
#[derive(Debug, Clone, Default)]
pub struct ProxyConfig {
    /// If set, `/{S3_BUCKET}/*` requests are reverse-proxied to this URL.
    /// Requires `S3_BUCKET` to also be set so the path prefix is known.
    pub s3_url: Option<String>,
    /// If set, unmatched requests (SPA fallback) are reverse-proxied to this
    /// URL instead of serving files from `STATIC_DIR`.
    /// WebSocket upgrade requests (Vite HMR) are tunnelled transparently.
    pub frontend_url: Option<String>,
}

impl AppConfig {
    /// Load configuration from environment variables.
    ///
    /// Required:
    ///   (none — all have defaults)
    ///
    /// Optional:
    ///   HOST                  (default "0.0.0.0")
    ///   PORT                  (default 3001)
    ///   DATABASE_URL          (default "sqlite:./data/xr.db?mode=rwc")
    ///   STATIC_DIR            (default "../dist")
    ///   CONTENT_DIR           (default "../public")
    ///   S3_BUCKET             (enables S3 mode when set)
    ///   S3_REGION             (default "us-east-1")
    ///   S3_ENDPOINT           (optional, for MinIO / LocalStack)
    ///   AWS_ACCESS_KEY_ID     (optional, falls back to SDK chain)
    ///   AWS_SECRET_ACCESS_KEY (optional, falls back to SDK chain)
    ///   PROXY_S3_URL          (optional, enables S3-bucket reverse proxy)
    ///   PROXY_FRONTEND_URL    (optional, enables SPA / Vite dev-server proxy)
    ///   PUBLIC_URL            (optional, public base URL for presigned URL rewriting)
    pub fn from_env() -> Self {
        let host = env::var("HOST").unwrap_or_else(|_| "0.0.0.0".into());
        let port: u16 = env::var("PORT")
            .ok()
            .and_then(|p| p.parse().ok())
            .unwrap_or(3001);

        let database_url =
            env::var("DATABASE_URL").unwrap_or_else(|_| "sqlite:./data/xr.db?mode=rwc".into());

        let static_dir = PathBuf::from(env::var("STATIC_DIR").unwrap_or_else(|_| "../dist".into()));

        let content_dir =
            PathBuf::from(env::var("CONTENT_DIR").unwrap_or_else(|_| "../public".into()));

        let s3 = env::var("S3_BUCKET").ok().map(|bucket| S3Config {
            bucket,
            region: env::var("S3_REGION").unwrap_or_else(|_| "us-east-1".into()),
            endpoint: env::var("S3_ENDPOINT").ok(),
            access_key_id: env::var("AWS_ACCESS_KEY_ID").ok(),
            secret_access_key: env::var("AWS_SECRET_ACCESS_KEY").ok(),
        });

        let proxy = ProxyConfig {
            s3_url: env::var("PROXY_S3_URL").ok(),
            frontend_url: env::var("PROXY_FRONTEND_URL").ok(),
        };

        let public_url = env::var("PUBLIC_URL")
            .ok()
            .map(|u| u.trim_end_matches('/').to_string());

        Self {
            host,
            port,
            database_url,
            static_dir,
            content_dir,
            s3,
            proxy,
            public_url,
        }
    }

    /// Returns true when S3 is configured for user-content storage.
    pub fn use_s3(&self) -> bool {
        self.s3.is_some()
    }
}
