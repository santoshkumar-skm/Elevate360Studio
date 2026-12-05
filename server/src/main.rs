mod config;
mod db;
mod error;
mod migration;
mod proxy;
mod routes;
mod state;
mod storage;
mod thumbnail;

use config::AppConfig;
use migration::Migrator;
use sea_orm::{Database, DatabaseConnection};
use sea_orm_migration::MigratorTrait;
use state::AppState;
use std::sync::Arc;
use tower_http::compression::CompressionLayer;
use tower_http::trace::TraceLayer;
use tracing_subscriber::EnvFilter;
use clap::Parser;
use std::path::PathBuf;

/// XR training web server
#[derive(Parser)]
#[command(name = "xrserver", version, about)]
struct Cli {
    /// Environment file to load (overrides XRSERVER_ENV and the default .env search)
    #[arg(long, value_name = "FILE", env = "XRSERVER_ENV")]
    env: Option<PathBuf>,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // Parse CLI args first — also reads XRSERVER_ENV from the real OS environment,
    // before dotenvy runs, so the var cannot be self-injected from a .env file.
    let cli = Cli::parse();

    // Load the environment file.
    // Priority: --env / XRSERVER_ENV  >  default .env candidate search
    let (env_base_dir, env_file_source): (Option<PathBuf>, String) = if let Some(ref path) = cli.env {
        // Explicit path: hard error if the file is missing.
        dotenvy::from_path(path)
            .map_err(|e| anyhow::anyhow!("failed to load env file '{}': {}", path.display(), e))?;
        let base = path.canonicalize().ok().and_then(|p| p.parent().map(|d| d.to_path_buf()));
        let label = format!("{}  [--env / XRSERVER_ENV]", path.display());
        (base, label)
    } else {
        // Default candidate search: ./  →  server/  →  <exe-dir>/
        let mut candidates = vec![
            PathBuf::from(".env"),
            PathBuf::from("server/.env"),
        ];
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join(".env"));
            }
        }
        let mut base = None;
        let mut label = String::from("(none found)  [default]");
        for candidate in &candidates {
            if dotenvy::from_path(candidate).is_ok() {
                base = candidate.canonicalize().ok().and_then(|p| p.parent().map(|d| d.to_path_buf()));
                label = format!("{}  [default]", candidate.display());
                break;
            }
        }
        (base, label)
    };

    // If .env was loaded from outside the CWD, rebase relative env-var paths.
    if let Some(ref base) = env_base_dir {
        let cwd = std::env::current_dir().unwrap_or_default();
        if base != &cwd {
            let rebase_var = |var: &str| {
                if let Ok(val) = std::env::var(var) {
                    let rebased = if let Some(rest) = val
                        .strip_prefix("sqlite:./")
                        .or_else(|| val.strip_prefix("sqlite:.\\"))
                    {
                        let (rel, query) = rest
                            .split_once('?')
                            .map(|(r, q)| (r, format!("?{q}")))
                            .unwrap_or((rest, String::new()));
                        // On Windows, PathBuf::display() may produce a UNC
                        // extended-length path (\\?\...) which breaks the
                        // SQLite URL parser.  Convert backslashes to forward
                        // slashes so the URL stays well-formed.
                        let abs = base.join(rel);
                        let abs_str = abs.to_string_lossy().replace('\\', "/");
                        // Strip the UNC \\?/ prefix if present; SQLite URLs
                        // use the plain absolute path.
                        let abs_str = abs_str
                            .strip_prefix("//?/")
                            .unwrap_or(&abs_str)
                            .to_string();
                        format!("sqlite:{}{}", abs_str, query)
                    } else if val.starts_with("../") || val.starts_with("..\\") {
                        base.join(&val).display().to_string()
                    } else if val.starts_with("./") || val.starts_with(".\\") {
                        base.join(val.trim_start_matches("./").trim_start_matches(".\\")).display().to_string()
                    } else {
                        return;
                    };
                    unsafe { std::env::set_var(var, rebased) };
                }
            };
            rebase_var("DATABASE_URL");
            rebase_var("STATIC_DIR");
            rebase_var("CONTENT_DIR");
        }
    }

    // Initialise structured logging
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info,xr_server=debug,tower_http=debug")),
        )
        .init();

    let cfg = AppConfig::from_env();
    tracing::info!("Configuration loaded");
    tracing::info!("  Env file : {}", env_file_source);
    tracing::info!("  Database : {}", cfg.database_url);
    tracing::info!("  Static   : {}", cfg.static_dir.display());
    tracing::info!("  Content  : {}", cfg.content_dir.display());
    tracing::info!(
        "  Storage  : {}",
        if cfg.use_s3() { "S3" } else { "Local filesystem" }
    );
    if let Some(ref url) = cfg.proxy.s3_url {
        tracing::info!("  Proxy S3 : {}", url);
    }
    if let Some(ref url) = cfg.proxy.frontend_url {
        tracing::info!("  Proxy FE : {} (WebSocket/HMR tunnel enabled)", url);
    }

    // ── Database ────────────────────────────────────────────────────────
    // Ensure the data/ directory exists for the SQLite file
    if cfg.database_url.contains("sqlite:") {
        let db_path = cfg
            .database_url
            .trim_start_matches("sqlite:")
            .split('?')
            .next()
            .unwrap_or("./data/xr.db");
        if let Some(parent) = std::path::Path::new(db_path).parent() {
            std::fs::create_dir_all(parent)?;
        }
    }

    let db: DatabaseConnection = Database::connect(&cfg.database_url).await?;
    tracing::info!("Database connected");

    // Run migrations
    Migrator::up(&db, None).await?;
    tracing::info!("Migrations applied");

    // ── Storage backend ────────────────────────────────────────────────
    let storage_backend: storage::DynStorage = if let Some(ref s3cfg) = cfg.s3 {
        tracing::info!(
            "Initialising S3 storage (bucket={})",
            s3cfg.bucket
        );
        Arc::new(storage::s3::S3Storage::new(s3cfg, "/content", cfg.public_url.clone()).await?)
    } else {
        tracing::info!(
            "Using local storage (root={})",
            cfg.content_dir.display()
        );
        Arc::new(storage::local::LocalStorage::new(&cfg.content_dir, "/content"))
    };

    // ── HTTP client for built-in reverse proxy ─────────────────────────────
    let http_client = Arc::new(proxy::make_proxy_client());

    let app_state = AppState {
        db,
        storage: storage_backend,
        http_client: Arc::clone(&http_client),
    };

    // ── Router ──────────────────────────────────────────────────────────────
    // Clone the DB handle before `app_state` is moved into the router so we
    // can close the connection explicitly after the server shuts down.
    let db_handle = app_state.db.clone();

    // Base router: JSON API + content proxy
    let mut router: axum::Router<AppState> = axum::Router::new()
        .merge(routes::api_router())
        .nest("/content", routes::content_router());

    // ── Optional S3 / SeaweedFS bucket proxy ─────────────────────────────────
    // Replaces the Caddy rule: handle /xr-360-training/* { reverse_proxy ... }
    // Requires both PROXY_S3_URL and S3_BUCKET to be set.
    if let (Some(s3_url), Some(s3cfg)) = (cfg.proxy.s3_url.clone(), &cfg.s3) {
        // Pattern: /bucketname/{*path} — matches everything under the bucket prefix
        let route_pattern = format!("/{}{{*path}}", s3cfg.bucket);
        let client = Arc::clone(&http_client);
        tracing::info!("S3 bucket proxy: {} → {}", route_pattern, s3_url);
        router = router.route(
            &route_pattern,
            axum::routing::any(move |req: axum::extract::Request| {
                let c = Arc::clone(&client);
                let url = s3_url.clone();
                // preserve_host = true: the original client Host header must be
                // forwarded unchanged so that AWS Sig V4 presigned URL signatures
                // (which cover the host header value) validate correctly in SeaweedFS.
                async move { proxy::proxy_http(&c, &url, true, req).await }
            }),
        );
    }

    // ── SPA fallback: Vite dev-server proxy OR static file serving ───────────
    let router = if let Some(frontend_url) = cfg.proxy.frontend_url.clone() {
        // Dev mode — forward unmatched requests to the Vite dev server.
        // WebSocket upgrade requests (Vite HMR) are tunnelled transparently.
        let client = Arc::clone(&http_client);
        router.fallback(axum::routing::any(
            move |req: axum::extract::Request| {
                let c = Arc::clone(&client);
                let url = frontend_url.clone();
                async move {
                    let is_ws = req
                        .headers()
                        .get(axum::http::header::UPGRADE)
                        .and_then(|v| v.to_str().ok())
                        .map(|v| v.eq_ignore_ascii_case("websocket"))
                        .unwrap_or(false);
                    if is_ws {
                        proxy::proxy_ws(&url, req).await
                    } else {
                        proxy::proxy_http(&c, &url, false, req).await
                    }
                }
            },
        ))
    } else {
        // Production mode — serve pre-built static files from STATIC_DIR.
        router.fallback_service(
            tower_http::services::ServeDir::new(&cfg.static_dir).fallback(
                tower_http::services::ServeFile::new(cfg.static_dir.join("index.html")),
            ),
        )
    };

    let app = router
        .layer(TraceLayer::new_for_http())
        .layer(CompressionLayer::new())
        .with_state(app_state);

    // ── Start server ────────────────────────────────────────────────────
    let addr = format!("{}:{}", cfg.host, cfg.port);
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    tracing::info!("🚀 Server listening on http://{addr}");

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    // ── Graceful shutdown ───────────────────────────────────────────────
    // Close the database connection so SQLite flushes the WAL, releases the
    // file lock, and avoids any corruption on abrupt process exit.
    tracing::info!("Closing database connection…");
    db_handle.close().await?;
    tracing::info!("Database closed. Shutdown complete.");

    Ok(())
}

/// Resolves when the process receives Ctrl-C (all platforms) or SIGTERM (Unix).
async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("failed to install Ctrl+C handler");
    };

    #[cfg(unix)]
    let sigterm = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("failed to install SIGTERM handler")
            .recv()
            .await;
    };

    // On Windows there is no SIGTERM; use a future that never resolves as the
    // other branch so the select! still compiles and only Ctrl-C fires.
    #[cfg(not(unix))]
    let sigterm = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c  => { tracing::info!("Received Ctrl-C"); },
        _ = sigterm => { tracing::info!("Received SIGTERM"); },
    }
}
