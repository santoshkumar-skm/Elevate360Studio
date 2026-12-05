//! Built-in reverse proxy for the XR server.
//!
//! Provides:
//! - `make_proxy_client()` — a shared `reqwest::Client` suited for transparent proxying.
//! - `proxy_http()` — forwards a normal HTTP request to an upstream base URL.
//! - `proxy_ws()` — tunnels a WebSocket upgrade (e.g. Vite HMR) to an upstream host.
//!
//! Enable via `.env`:
//!   `PROXY_S3_URL=http://localhost:8333`
//!   `PROXY_FRONTEND_URL=http://localhost:8000`

use axum::{
    body::Body,
    http::{HeaderMap, HeaderName, HeaderValue, Request, StatusCode},
    response::Response,
};
use reqwest::Client;
use std::str::FromStr;
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;

// ── Hop-by-hop headers that must not be forwarded ───────────────────────────
//
// RFC 7230 §6.1 — these headers are connection-specific and must be removed
// before forwarding the request/response to the next hop.
static HOP_BY_HOP: &[&str] = &[
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
];

/// Build a `reqwest::Client` suitable for transparent proxying:
/// - no automatic redirects (upstream 3xx is forwarded verbatim)
/// - no cookie store (cookies belong to the browser ↔ upstream pair)
/// - connection pooling enabled for performance
pub fn make_proxy_client() -> Client {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("failed to build proxy HTTP client")
}

/// Forward a normal (non-WebSocket) HTTP request to `target_base`.
///
/// * `target_base` — e.g. `"http://localhost:8333"` (no trailing slash)
/// * The request path + query string are appended verbatim.
/// * Hop-by-hop headers are stripped.
/// * `preserve_host` — when `true` the original `Host` header from the client
///   is forwarded unchanged (required for S3 Sig V4 presigned URL validation,
///   since the signature covers the `host` header value).
///   When `false`, `Host` is rewritten to the upstream's host:port.
/// * The upstream response (status, filtered headers, streamed body) is returned
///   as an axum `Response`.
pub async fn proxy_http(
    client: &Client,
    target_base: &str,
    preserve_host: bool,
    req: Request<Body>,
) -> Response<Body> {
    // Build the upstream URL: base + path + optional query string
    let path_and_query = req
        .uri()
        .path_and_query()
        .map(|pq| pq.as_str())
        .unwrap_or("/");

    let target_url = format!("{}{}", target_base.trim_end_matches('/'), path_and_query);

    // Extract upstream host for the Host header
    let upstream_host = match url_host(target_base) {
        Some(h) => h,
        None => {
            tracing::error!("proxy_http: could not parse upstream host from {target_base}");
            return error_response(StatusCode::BAD_GATEWAY, "invalid upstream URL");
        }
    };

    // Build the reqwest request — same method, filtered headers, streamed body
    let method = reqwest::Method::from_str(req.method().as_str())
        .unwrap_or(reqwest::Method::GET);

    let mut builder = client.request(method, &target_url);

    // Forward headers (strip hop-by-hop, conditionally rewrite Host)
    let mut fwd_headers = reqwest::header::HeaderMap::new();
    for (name, value) in req.headers() {
        let name_lower = name.as_str().to_ascii_lowercase();
        if HOP_BY_HOP.contains(&name_lower.as_str()) {
            continue;
        }
        if let (Ok(rname), Ok(rvalue)) = (
            reqwest::header::HeaderName::from_str(name.as_str()),
            reqwest::header::HeaderValue::from_bytes(value.as_bytes()),
        ) {
            fwd_headers.append(rname, rvalue);
        }
    }
    // If preserve_host is false, overwrite the Host header with the upstream's
    // host:port. For S3 presigned-URL proxying, preserve_host must be true so
    // that the signature (which covers the original Host value) stays valid.
    if !preserve_host {
        fwd_headers.insert(
            reqwest::header::HOST,
            reqwest::header::HeaderValue::from_str(&upstream_host)
                .unwrap_or_else(|_| reqwest::header::HeaderValue::from_static("localhost")),
        );
    }
    builder = builder.headers(fwd_headers);

    // Stream the request body to the upstream without buffering.
    // IMPORTANT: never use `to_bytes()` here — a 4 GB presigned PUT would
    // require 4 GB of RAM and will OOM or time out before the body is forwarded.
    let body_stream = req.into_body().into_data_stream();
    builder = builder.body(reqwest::Body::wrap_stream(body_stream));

    // Send to upstream
    let upstream_resp = match builder.send().await {
        Ok(r) => r,
        Err(e) => {
            tracing::error!("proxy_http: upstream request failed: {e}");
            return error_response(StatusCode::BAD_GATEWAY, "upstream request failed");
        }
    };

    // Map upstream response → axum Response
    let status = StatusCode::from_u16(upstream_resp.status().as_u16())
        .unwrap_or(StatusCode::BAD_GATEWAY);

    let mut resp_headers = HeaderMap::new();
    for (name, value) in upstream_resp.headers() {
        let name_lower = name.as_str().to_ascii_lowercase();
        if HOP_BY_HOP.contains(&name_lower.as_str()) {
            continue;
        }
        if let (Ok(hname), Ok(hval)) = (
            HeaderName::from_str(name.as_str()),
            HeaderValue::from_bytes(value.as_bytes()),
        ) {
            resp_headers.append(hname, hval);
        }
    }

    let stream = upstream_resp.bytes_stream();
    let body = Body::from_stream(stream);

    let mut response = Response::new(body);
    *response.status_mut() = status;
    *response.headers_mut() = resp_headers;
    response
}

/// Tunnel a WebSocket upgrade request to `target_base`.
///
/// Handles the Vite HMR WebSocket (path typically `/_hmr` or `/`) so that
/// browsers connected to the Axum server still receive live-reload events.
///
/// Protocol:
/// 1. Open a raw TCP connection to the upstream host:port.
/// 2. Write the original HTTP/1.1 upgrade request (headers, Upgrade, etc.) to the upstream.
/// 3. Read the upstream's `101 Switching Protocols` response.
/// 4. Consume the axum request via `hyper::upgrade::on()` to obtain the raw client stream.
/// 5. Run `tokio::io::copy_bidirectional` between both streams in a background task.
/// 6. Return 101 to the browser so the handshake completes.
pub async fn proxy_ws(
    target_base: &str,
    mut req: Request<Body>,
) -> Response<Body> {
    let upstream_host = match url_host(target_base) {
        Some(h) => h,
        None => {
            return error_response(StatusCode::BAD_GATEWAY, "invalid upstream URL");
        }
    };

    // Resolve the TCP address — use the host:port from `target_base`.
    // Default HTTP to port 80, HTTPS to 443 if no explicit port.
    let tcp_addr = upstream_host.clone();

    let path_and_query = req
        .uri()
        .path_and_query()
        .map(|pq| pq.as_str())
        .unwrap_or("/")
        .to_string();

    // Build the raw HTTP/1.1 request line + headers to send upstream
    let mut upstream_req = format!(
        "GET {} HTTP/1.1\r\nHost: {}\r\n",
        path_and_query, upstream_host
    );
    for (name, value) in req.headers() {
        // Forward all headers as-is for the WS handshake (Sec-WebSocket-Key etc.)
        // Only drop Proxy-* headers.
        let name_lower = name.as_str().to_ascii_lowercase();
        if name_lower.starts_with("proxy-") {
            continue;
        }
        if let Ok(v) = value.to_str() {
            upstream_req.push_str(&format!("{}: {}\r\n", name.as_str(), v));
        }
    }
    upstream_req.push_str("\r\n"); // end of headers

    // Connect to upstream
    let mut upstream = match TcpStream::connect(&tcp_addr).await {
        Ok(s) => s,
        Err(e) => {
            tracing::error!("proxy_ws: failed to connect to upstream {tcp_addr}: {e}");
            return error_response(StatusCode::BAD_GATEWAY, "could not reach upstream");
        }
    };

    // Send the upgrade request to upstream
    if let Err(e) = upstream.write_all(upstream_req.as_bytes()).await {
        tracing::error!("proxy_ws: failed to send upgrade request: {e}");
        return error_response(StatusCode::BAD_GATEWAY, "upstream write failed");
    }

    // Read the upstream response up to and including the blank line (`\r\n\r\n`)
    let upstream_status = match read_http_response_head(&mut upstream).await {
        Ok(head) => head,
        Err(e) => {
            tracing::error!("proxy_ws: failed to read upstream handshake: {e}");
            return error_response(StatusCode::BAD_GATEWAY, "upstream handshake failed");
        }
    };

    if upstream_status != 101 {
        tracing::error!("proxy_ws: upstream returned {upstream_status}, expected 101");
        return error_response(
            StatusCode::BAD_GATEWAY,
            "upstream did not accept WebSocket upgrade",
        );
    }

    // Extract the OnUpgrade handle from the request extensions.
    // hyper places it there for requests that carry "Connection: Upgrade".
    // We must remove it before returning the 101 response so that hyper can
    // complete the client-side upgrade handshake.
    let on_upgrade = match req.extensions_mut().remove::<hyper::upgrade::OnUpgrade>() {
        Some(u) => u,
        None => {
            tracing::error!("proxy_ws: no OnUpgrade in request extensions");
            return error_response(StatusCode::BAD_GATEWAY, "request is not upgradeable");
        }
    };

    // Spawn the bidirectional tunnel in the background
    tokio::spawn(async move {
        match on_upgrade.await {
            Ok(client_stream) => {
                let mut client_io = hyper_util::rt::TokioIo::new(client_stream);
                if let Err(e) =
                    tokio::io::copy_bidirectional(&mut client_io, &mut upstream).await
                {
                    // "connection reset" / "broken pipe" are normal on browser close
                    tracing::debug!("proxy_ws tunnel closed: {e}");
                }
            }
            Err(e) => {
                tracing::error!("proxy_ws: upgrade failed: {e}");
            }
        }
    });

    // Return 101 Switching Protocols to the browser
    let mut resp = Response::new(Body::empty());
    *resp.status_mut() = StatusCode::SWITCHING_PROTOCOLS;
    resp.headers_mut().insert(
        axum::http::header::CONNECTION,
        HeaderValue::from_static("upgrade"),
    );
    resp.headers_mut().insert(
        axum::http::header::UPGRADE,
        HeaderValue::from_static("websocket"),
    );
    resp
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/// Extract `host:port` from a base URL string (e.g. `"http://localhost:8000"` → `"localhost:8000"`).
fn url_host(base: &str) -> Option<String> {
    // Strip scheme
    let after_scheme = base
        .strip_prefix("https://")
        .or_else(|| base.strip_prefix("http://"))
        .unwrap_or(base);
    // Drop any path component
    let host_part = after_scheme.split('/').next()?;
    if host_part.is_empty() {
        return None;
    }
    // Attach default port if missing
    if host_part.contains(':') {
        Some(host_part.to_string())
    } else {
        let port = if base.starts_with("https://") { "443" } else { "80" };
        Some(format!("{host_part}:{port}"))
    }
}

/// Read bytes from `stream` until `\r\n\r\n` (end of HTTP headers) and
/// return the numeric status code from the first status line.
async fn read_http_response_head(stream: &mut TcpStream) -> anyhow::Result<u16> {
    use tokio::io::AsyncReadExt;

    let mut buf = Vec::with_capacity(1024);
    let mut tmp = [0u8; 1];

    loop {
        stream.read_exact(&mut tmp).await?;
        buf.push(tmp[0]);
        if buf.ends_with(b"\r\n\r\n") {
            break;
        }
        if buf.len() > 8192 {
            anyhow::bail!("upstream HTTP response header too large");
        }
    }

    // First line: "HTTP/1.1 101 Switching Protocols\r\n"
    let head = std::str::from_utf8(&buf)?;
    let status_str = head
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .ok_or_else(|| anyhow::anyhow!("malformed status line"))?;

    Ok(status_str.parse()?)
}

fn error_response(status: StatusCode, msg: &'static str) -> Response<Body> {
    let mut resp = Response::new(Body::from(msg));
    *resp.status_mut() = status;
    resp
}
