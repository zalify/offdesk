pub mod store;

use crate::{auth::AuthUser, AppState};
use axum::{
    body::{to_bytes, Body},
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, RawQuery, State,
    },
    http::{header::HeaderName, HeaderValue, Request as HttpRequest, StatusCode},
    response::{IntoResponse, Response as HttpResponse},
    routing::{delete, get, post},
    Json, Router,
};
#[cfg(test)]
use base64::Engine;
use futures::{SinkExt, StreamExt};
use offdesk_secure::{
    messages::{Authenticate, AuthenticationResult, Request, Response},
    routes::Route,
    Channel, Identity, MAX_MESSAGE, MAX_RECORD,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};
use tokio::{
    sync::{mpsc, Mutex, Notify, Semaphore},
    task::JoinSet,
};
use tower::ServiceExt;

/// Bumped whenever a device is revoked so active secure connections wake up
/// and re-check SQLite immediately instead of polling every second.
static REVOCATION_EPOCH: AtomicU64 = AtomicU64::new(0);
static REVOCATION_NOTIFY: Notify = Notify::const_new();
const REVOCATION_RECHECK_INTERVAL: Duration = Duration::from_secs(30);
/// Requests of one device that run at a time.
const HTTP_RUNNING: usize = 16;
/// Requests of one device that run or wait for their turn.
const HTTP_ADMITTED: usize = 256;
/// The longest a request waits for its turn. With the 30 s it may then run this stays under the
/// 40 s after which the app gives up on the whole connection.
const HTTP_TURN_TIMEOUT: Duration = Duration::from_secs(8);
/// A page that reads forty files at once waits for them instead of being refused.
struct HttpSlots {
    running: Arc<Semaphore>,
    admitted: Arc<Semaphore>,
}

#[derive(Clone)]
struct SecureState {
    app: AppState,
    inner: Router,
    identity: Arc<Identity>,
    handshakes: Arc<Semaphore>,
}

#[cfg(test)]
pub fn router(app: AppState, inner: Router, database: &str) -> Result<Router, String> {
    let identity = Arc::new(store::load_identity(database)?);
    Ok(router_with_identity(app, inner, identity))
}

pub fn router_with_identity(app: AppState, inner: Router, identity: Arc<Identity>) -> Router {
    let state = SecureState {
        app,
        inner,
        identity,
        handshakes: Arc::new(Semaphore::new(32)),
    };
    Router::new()
        .route("/ws/secure", get(upgrade))
        .with_state(state)
}

const MAX_ACTIVE_PAIRING_CODES_PER_USER: i64 = 12;

#[derive(Default, Deserialize)]
struct CreatePairingCodeRequest {
    #[serde(default)]
    hub_url: Option<String>,
}

#[derive(Serialize)]
struct CreatePairingCodeResponse {
    pairing_uri: String,
    hub_url: String,
    public_key: String,
    expires_at: i64,
    routes: Vec<Route>,
}

/// Authenticated route for an already-paired / signed-in client (iOS, Android,
/// Desktop, or Web) to mint a short-lived one-time encrypted pairing code for
/// another device without needing access to the host computer.
pub fn pairing_router(
    listen: String,
    remote_url: Option<String>,
    database: String,
    identity: Arc<Identity>,
) -> Router<AppState> {
    Router::new().route(
        "/api/security/pairing-codes",
        post(
            move |State(state): State<AppState>,
                  user: AuthUser,
                  body: Option<Json<CreatePairingCodeRequest>>| {
                let listen = listen.clone();
                let remote_url = remote_url.clone();
                let database = database.clone();
                let identity = identity.clone();
                async move {
                    create_pairing_code(
                        state,
                        user,
                        body.map(|Json(req)| req).unwrap_or_default(),
                        &listen,
                        remote_url.as_deref(),
                        &database,
                        identity,
                    )
                    .await
                }
            },
        ),
    )
}

async fn create_pairing_code(
    state: AppState,
    user: AuthUser,
    req: CreatePairingCodeRequest,
    listen: &str,
    remote_url: Option<&str>,
    database: &str,
    identity: Arc<Identity>,
) -> Result<Json<CreatePairingCodeResponse>, (StatusCode, Json<serde_json::Value>)> {
    let err = |status: StatusCode, msg: String| (status, Json(serde_json::json!({ "error": msg })));

    // Never allow API tokens (CLI/agent/bridge) to mint new device pairings;
    // only direct user app sessions (encrypted device or JWT login) may pair.
    if !user.is_full() || user.api_token_id.is_some() {
        return Err(err(
            StatusCode::FORBIDDEN,
            "Only signed-in app sessions can create device pairing codes".into(),
        ));
    }

    let mut routes = crate::connections::advertised_routes(
        listen,
        remote_url,
        &state.base_url,
        database,
    );
    if routes.is_empty() {
        let fallback = crate::first_run::reachable_base_url(&state.base_url, listen);
        if let Ok(route) = Route::from_url(&fallback) {
            routes.push(route);
        }
    }
    if routes.is_empty() {
        return Err(err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "No reachable Hub address available for pairing".into(),
        ));
    }

    let target_url = match req
        .hub_url
        .as_deref()
        .map(|s| s.trim().trim_end_matches('/'))
        .filter(|s| !s.is_empty())
    {
        Some(requested) => {
            // Compared in the routes' own form: origin plus any relay `/h/<id>` prefix
            let requested = Route::from_url(requested).map(|r| r.hub_url);
            if let Some(matched) = routes
                .iter()
                .find(|r| requested.as_deref() == Ok(r.hub_url.as_str()))
            {
                matched.hub_url.clone()
            } else {
                return Err(err(
                    StatusCode::BAD_REQUEST,
                    "Requested hub_url is not one of this Hub's advertised addresses".into(),
                ));
            }
        }
        None => routes[0].hub_url.clone(),
    };

    let db = state.db.clone();
    let user_id = user.user_id;
    let minted = tokio::task::spawn_blocking(move || {
        let conn = db
            .get()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        let now = crate::db::now_ms();
        let active_count = store::count_active_pairing_codes(&conn, &user_id, now)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        if active_count >= MAX_ACTIVE_PAIRING_CODES_PER_USER {
            return Err((
                StatusCode::TOO_MANY_REQUESTS,
                "Too many active pairing codes; wait a few minutes before generating another."
                    .into(),
            ));
        }
        let (descriptor, expires_at) = store::mint(&conn, &user_id, &target_url, &identity, now)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
        let pairing_uri = descriptor
            .to_url()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
        Ok((pairing_uri, descriptor.endpoint, expires_at))
    })
    .await
    .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|(status, msg)| err(status, msg))?;

    let (pairing_uri, endpoint, expires_at) = minted;
    Ok(Json(CreatePairingCodeResponse {
        pairing_uri,
        hub_url: endpoint.hub_url,
        public_key: endpoint.public_key,
        expires_at,
        routes,
    }))
}
pub fn management_router() -> Router<AppState> {
    Router::new()
        .route("/api/security/devices", get(list_devices))
        .route("/api/security/devices/{id}", delete(revoke_device))
}
async fn list_devices(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<store::Device>>, StatusCode> {
    let conn = state
        .db
        .get()
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(Json(
        store::list(&conn, &user.user_id).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?,
    ))
}
async fn revoke_device(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<StatusCode, StatusCode> {
    let db = state.db.clone();
    let user_id = user.user_id;
    let revoked = tokio::task::spawn_blocking(move || {
        let conn = db.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        store::revoke(&conn, &user_id, &id, crate::db::now_ms())
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
    })
    .await
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)??;
    if revoked {
        REVOCATION_EPOCH.fetch_add(1, Ordering::Release);
        REVOCATION_NOTIFY.notify_waiters();
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(StatusCode::NOT_FOUND)
    }
}
async fn upgrade(
    State(state): State<SecureState>,
    RawQuery(raw_query): RawQuery,
    ws: WebSocketUpgrade,
) -> HttpResponse {
    let Ok(permit) = state.handshakes.clone().try_acquire_owned() else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    let compress = raw_query.as_deref().is_some_and(|q| {
        url::form_urlencoded::parse(q.as_bytes()).any(|(k, v)| k == "compress" && v == "1")
    });
    let mut response = ws
        .max_frame_size(MAX_RECORD)
        .max_message_size(MAX_RECORD)
        .on_upgrade(move |socket| async move {
            let mut socket = socket;
            let authenticated =
                tokio::time::timeout(Duration::from_secs(15), authenticate(&mut socket, &state))
                    .await;
            drop(permit);
            if let Ok(Ok((channel, device, public_key))) = authenticated {
                serve(socket, state, channel, device, public_key, compress).await;
            }
        });
    if compress {
        response.headers_mut().insert(
            HeaderName::from_static(offdesk_secure::wire::COMPRESS_HEADER),
            HeaderValue::from_static("1"),
        );
    }
    response
}
async fn binary(socket: &mut WebSocket) -> Result<Vec<u8>, String> {
    match socket.next().await {
        Some(Ok(Message::Binary(bytes))) if bytes.len() <= MAX_RECORD => Ok(bytes.to_vec()),
        _ => Err("Secure handshake interrupted".into()),
    }
}
async fn authenticate(
    socket: &mut WebSocket,
    state: &SecureState,
) -> Result<(Channel, store::Device, [u8; 32]), String> {
    let mut handshake = state.identity.responder().map_err(|e| e.to_string())?;
    let first = binary(socket).await?;
    let mut plain = vec![0; MAX_RECORD];
    if handshake
        .read_message(&first, &mut plain)
        .map_err(|e| e.to_string())?
        != 0
    {
        return Err("Handshake payloads are not supported".into());
    }
    let key: [u8; 32] = handshake
        .get_remote_static()
        .ok_or("Missing device identity")?
        .try_into()
        .map_err(|_| "Invalid device identity")?;
    let mut response = vec![0; MAX_RECORD];
    let n = handshake
        .write_message(&[], &mut response)
        .map_err(|e| e.to_string())?;
    response.truncate(n);
    socket
        .send(Message::Binary(response.into()))
        .await
        .map_err(|_| "Handshake interrupted")?;
    let mut channel = Channel::new(handshake.into_transport_mode().map_err(|e| e.to_string())?);
    // Require an initiator transport message before responding with any user
    // information. IK handshake payloads have weaker forward-secrecy properties.
    let record = binary(socket).await?;
    if record.len() > 4096 {
        return Err("Authentication request is too large".into());
    }
    let messages = channel.decode(&record).map_err(|e| e.to_string())?;
    if messages.len() != 1 {
        return Err("Invalid authentication request".into());
    }
    let auth: Authenticate =
        serde_json::from_slice(&messages[0]).map_err(|_| "Invalid authentication request")?;
    let device = (|| -> Result<store::Device, String> {
        let mut conn = state.app.db.get().map_err(|e| e.to_string())?;
        match auth {
            Authenticate::Pair { code, device_name } => {
                store::pair(&mut conn, &key, &code, &device_name, crate::db::now_ms())
            }
            Authenticate::Resume => store::active(&conn, &key)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| {
                    "This device is not paired or has been revoked. Scan a new pairing code.".into()
                }),
        }
    })();
    let answer = match &device {
        Ok(device) => AuthenticationResult::Ready {
            device_id: device.id.clone(),
        },
        Err(message) => AuthenticationResult::Rejected {
            message: message.clone(),
        },
    };
    let bytes = serde_json::to_vec(&answer).map_err(|e| e.to_string())?;
    for record in channel.encode(&bytes).map_err(|e| e.to_string())? {
        socket
            .send(Message::Binary(record.into()))
            .await
            .map_err(|_| "Authentication interrupted")?;
    }
    let device = device?;
    if let Ok(conn) = state.app.db.get() {
        let _ = conn.execute(
            "UPDATE secure_devices SET last_seen_at=?1 WHERE id=?2",
            rusqlite::params![crate::db::now_ms(), device.id],
        );
    }
    Ok((channel, device, key))
}

type Sockets = Arc<Mutex<HashMap<String, mpsc::Sender<tokio_tungstenite::tungstenite::Message>>>>;
async fn serve(
    socket: WebSocket,
    state: SecureState,
    channel: Channel,
    device: store::Device,
    key: [u8; 32],
    compress: bool,
) {
    let (writer, mut reader) = socket.split();
    let channel = Arc::new(Mutex::new(channel));
    let (out_tx, out_rx) = offdesk_secure::outbound::queue();
    let out_tx = out_tx.with_compression(compress);
    let write_channel = channel.clone();
    let mut write_task = tokio::spawn(async move {
        let _ = out_rx.run(writer, write_channel, |record| Message::Binary(record.into())).await;
    });
    let token = crate::auth::sign_jwt(&device.user_id, &state.app.jwt_secret);
    let sockets: Sockets = Arc::new(Mutex::new(HashMap::new()));
    let http_slots = HttpSlots {
        running: Arc::new(Semaphore::new(HTTP_RUNNING)),
        admitted: Arc::new(Semaphore::new(HTTP_ADMITTED)),
    };
    let mut tasks = JoinSet::new();
    let mut checked_epoch = REVOCATION_EPOCH.load(Ordering::Acquire);
    let mut revocations = tokio::time::interval(REVOCATION_RECHECK_INTERVAL);
    revocations.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    // First tick fires immediately; skip it since `authenticate()` just verified the device.
    revocations.reset();
    loop {
        let current_epoch = REVOCATION_EPOCH.load(Ordering::Acquire);
        if current_epoch != checked_epoch {
            checked_epoch = current_epoch;
            let db = state.app.db.clone();
            let active = tokio::task::spawn_blocking(move || {
                db.get().ok().and_then(|conn| store::active(&conn, &key).ok()).flatten()
            })
            .await
            .ok()
            .flatten();
            if active.is_none() {
                break;
            }
        }
        tokio::select! {
            _ = &mut write_task => break,
            _ = REVOCATION_NOTIFY.notified() => {
                // Epoch check at top of loop will verify this device against SQLite.
            }
            _ = revocations.tick() => {
                checked_epoch = REVOCATION_EPOCH.load(Ordering::Acquire);
                let db = state.app.db.clone();
                let active = tokio::task::spawn_blocking(move || {
                    db.get().ok().and_then(|conn| store::active(&conn, &key).ok()).flatten()
                })
                .await
                .ok()
                .flatten();
                if active.is_none() { break; }
            }
            Some(_) = tasks.join_next() => {},
            incoming = reader.next() => {
                let records = match incoming {
                    Some(Ok(Message::Binary(record))) => record,
                    Some(Ok(Message::Ping(_))) | Some(Ok(Message::Pong(_))) => continue,
                    _ => break,
                };
                let Ok(messages) = channel.lock().await.decode(&records) else { break; };
                let mut valid = true;
                for bytes in messages {
                    let Ok(request) = offdesk_secure::wire::request(&bytes) else { valid = false; break; };
                    dispatch(request, &state, &token, &sockets, &out_tx, &http_slots, &mut tasks).await;
                }
                if !valid { break; }
            }
        }
    }
    write_task.abort();
    tasks.abort_all();
    sockets.lock().await.clear();
}

async fn error(out: &offdesk_secure::outbound::Sender, id: String, message: &str) {
    let _ = out
        .send(Response::Error {
            id,
            message: message.into(),
        })
        .await;
}
fn api_path(path: &str) -> bool {
    path.starts_with("/api/") && !path.contains('#') && !path.contains('\\') && path.len() < 8192
}
/// An Open Artifacts editor's own files. The iOS app can only frame an editor
/// it serves itself, so it reads them here rather than from the Hub's address.
fn editor_file_path(path: &str) -> bool {
    (path.starts_with("/oa/") || path.starts_with("/oa-assets/"))
        && !path.contains('#')
        && !path.contains('\\')
        && path.len() < 8192
}
fn extract_safe_headers(headers: &axum::http::HeaderMap) -> (String, Vec<(String, String)>) {
    const ALLOWLIST: &[&str] = &[
        "content-type",
        "etag",
        "x-oa-hash",
        "content-disposition",
        "cache-control",
    ];
    // Stay well below wire::MAX_HTTP_BINARY_META (16 KiB) after JSON serialization.
    const MAX_HEADER_BYTES: usize = 4_096;
    let mut content_type = String::new();
    let mut forwarded = Vec::new();
    let mut total_bytes = 0usize;
    for &name in ALLOWLIST {
        for value in headers.get_all(name) {
            let Ok(text) = value.to_str() else {
                continue;
            };
            let entry_bytes = name.len() + text.len();
            if total_bytes + entry_bytes > MAX_HEADER_BYTES {
                continue;
            }
            if name == "content-type" && content_type.is_empty() {
                content_type = text.to_owned();
            }
            total_bytes += entry_bytes;
            forwarded.push((name.to_owned(), text.to_owned()));
        }
    }
    (content_type, forwarded)
}
fn is_binary_content_type(content_type: &str) -> bool {
    let mime = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    mime.starts_with("image/")
        || mime.starts_with("audio/")
        || mime.starts_with("video/")
        || mime.starts_with("font/")
        || matches!(
            mime.as_str(),
            "application/octet-stream"
                | "application/pdf"
                | "application/wasm"
                | "application/zip"
                | "application/gzip"
        )
}
fn websocket_url(path: &str, token: &str) -> Result<url::Url, String> {
    if !path.starts_with('/') || path.starts_with("//") || path.contains('\\') || path.len() > 8192
    {
        return Err("Invalid socket path".into());
    }
    let mut url = url::Url::parse("ws://offdesk.internal")
        .unwrap()
        .join(path)
        .map_err(|_| "Invalid socket path")?;
    let allowed = matches!(
        url.path(),
        "/ws/events" | "/ws/terminal-previews" | "/ws/terminals-mux"
    ) || url.path().starts_with("/ws/terminal/")
        || url.path().starts_with("/ws/agent-browser/")
        || url.path().starts_with("/ws/open-artifacts/");
    if !allowed || url.host_str() != Some("offdesk.internal") || url.fragment().is_some() {
        return Err("Unsupported socket path".into());
    }
    let query: Vec<_> = url
        .query_pairs()
        .filter(|(key, _)| key != "token" && key != "api_token")
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    url.set_query(None);
    url.query_pairs_mut()
        .extend_pairs(query)
        .append_pair("token", token);
    Ok(url)
}
async fn dispatch(
    request: Request,
    state: &SecureState,
    token: &str,
    sockets: &Sockets,
    out: &offdesk_secure::outbound::Sender,
    slots: &HttpSlots,
    tasks: &mut JoinSet<()>,
) {
    match request {
        Request::Ping { id } => {
            if id.len() <= 64 {
                let _ = out.try_send(Response::Pong { id });
            }
        }
        Request::Http {
            id,
            method,
            path,
            body,
        } => {
            let editor_file = editor_file_path(&path);
            if id.len() > 64
                || !(api_path(&path) || (editor_file && method == "GET"))
                || !matches!(method.as_str(), "GET" | "POST" | "PUT" | "PATCH" | "DELETE")
            {
                error(out, id, "Invalid API request").await;
                return;
            }
            let Ok(admitted) = slots.admitted.clone().try_acquire_owned() else {
                error(out, id, "Too many pending requests").await;
                return;
            };
            let request = HttpRequest::builder()
                .method(method.as_str())
                .uri(&path)
                .header("authorization", format!("Bearer {token}"))
                .header("content-type", "application/json")
                .body(Body::from(body.unwrap_or_default()));
            let Ok(request) = request else {
                error(out, id, "Invalid API request").await;
                return;
            };
            let running = slots.running.clone();
            let router = state.inner.clone();
            let out = out.clone();
            let supports_binary = out.compression_enabled();
            let is_file_transfer = path.contains("/fs/read")
                || path.contains("/fs/upload")
                || path.contains("/fs/zip")
                || path.contains("/file")
                || path.contains("/upload")
                || path.contains("/blobs");
            let request_timeout = if is_file_transfer {
                Duration::from_secs(120)
            } else {
                Duration::from_secs(30)
            };
            tasks.spawn(async move {
                let Ok(Ok(permit)) =
                    tokio::time::timeout(HTTP_TURN_TIMEOUT, running.acquire_owned()).await
                else {
                    drop(admitted);
                    error(&out, id, "Too many pending requests").await;
                    return;
                };
                let response =
                    tokio::time::timeout(request_timeout, router.oneshot(request)).await;
                let answer = match response {
                    Ok(Ok(response)) => {
                        let status = response.status().as_u16();
                        let (content_type, headers) = extract_safe_headers(response.headers());
                        let max_body = if supports_binary {
                            MAX_MESSAGE - offdesk_secure::wire::MAX_HTTP_BINARY_META - 64
                        } else {
                            MAX_MESSAGE - 1024
                        };
                        match to_bytes(response.into_body(), max_body).await {
                            Ok(bytes) => {
                                // An editor's file keeps its type: a script served without one doesn't run.
                                if supports_binary
                                    && (editor_file || is_binary_content_type(&content_type))
                                {
                                    Response::HttpBinary {
                                        id,
                                        status,
                                        content_type,
                                        headers,
                                        data: bytes.to_vec(),
                                    }
                                } else {
                                    match String::from_utf8(bytes.to_vec()) {
                                        Ok(body) => Response::Http { id, status, body },
                                        Err(err) if supports_binary => {
                                            let content_type = if content_type.is_empty() {
                                                "application/octet-stream".into()
                                            } else {
                                                content_type
                                            };
                                            Response::HttpBinary {
                                                id,
                                                status,
                                                content_type,
                                                headers,
                                                data: err.into_bytes(),
                                            }
                                        }
                                        Err(_) => Response::Error {
                                            id,
                                            message: "Unsupported binary API response".into(),
                                        },
                                    }
                                }
                            }
                            Err(_) => Response::Error {
                                id,
                                message: "API response is too large".into(),
                            },
                        }
                    }
                    _ => Response::Error {
                        id,
                        message: "Hub request timed out".into(),
                    },
                };
                drop(permit);
                drop(admitted);
                let _ = out.send(answer).await;
            });
        }
        Request::Open { id, path } => {
            let url = match websocket_url(&path, token) {
                Ok(url) => url,
                Err(reason) => {
                    error(out, id, &reason).await;
                    return;
                }
            };
            let mut entries = sockets.lock().await;
            if id.len() > 64 || entries.len() >= 128 || entries.contains_key(&id) {
                drop(entries);
                error(out, id, "Invalid or duplicate socket").await;
                return;
            }
            let (send, mut receive) = mpsc::channel(32);
            entries.insert(id.clone(), send);
            drop(entries);
            let sockets = sockets.clone();
            let router = state.inner.clone();
            let out = out.clone();
            tasks.spawn(async move {
                // Run the existing WebSocket handlers on an in-process duplex
                // HTTP connection. No credentials or decrypted bytes traverse
                // a loopback TCP port, the relay, or an HTTP proxy.
                let (server_io, client_io) = tokio::io::duplex(64 * 1024);
                tokio::spawn(async move {
                    let _ = hyper::server::conn::http1::Builder::new()
                        .serve_connection(hyper_util::rt::TokioIo::new(server_io), hyper_util::service::TowerToHyperService::new(router))
                        .with_upgrades().await;
                });
                let mut config = tokio_tungstenite::tungstenite::protocol::WebSocketConfig::default();
                config.max_message_size = Some(MAX_MESSAGE);
                config.max_frame_size = Some(MAX_MESSAGE);
                let connected = tokio::time::timeout(Duration::from_secs(10), tokio_tungstenite::client_async_with_config(url.as_str(), client_io, Some(config))).await;
                if let Ok(Ok((mut socket, _))) = connected {
                    let _ = out.send(Response::Opened { id: id.clone() }).await;
                    loop {
                        tokio::select! {
                            message = receive.recv() => match message {
                                Some(message) => { if socket.send(message).await.is_err() { break; } },
                                None => break,
                            },
                            message = socket.next() => {
                                use tokio_tungstenite::tungstenite::Message as WsMessage;
                                let response = match message {
                                    Some(Ok(WsMessage::Text(data))) => Response::Text { id: id.clone(), data: data.to_string() },
                                    Some(Ok(WsMessage::Binary(data))) => Response::Binary { id: id.clone(), data: data.to_vec() },
                                    Some(Ok(WsMessage::Ping(_))) | Some(Ok(WsMessage::Pong(_))) => continue,
                                    _ => break,
                                };
                                if out.send(response).await.is_err() { break; }
                            }
                        }
                    }
                } else { error(&out,id.clone(),"Could not open the Hub socket").await; }
                sockets.lock().await.remove(&id);
                let _ = out.send(Response::Closed { id }).await;
            });
        }
        Request::Text { id, data } => {
            let sender = sockets.lock().await.get(&id).cloned();
            if let Some(sender) = sender {
                if sender
                    .try_send(tokio_tungstenite::tungstenite::Message::Text(data.into()))
                    .is_err()
                {
                    sockets.lock().await.remove(&id);
                    error(out, id, "Socket is backpressured; reconnect before sending").await;
                }
            } else {
                error(out, id, "Socket is closed").await;
            }
        }
        Request::Binary { id, data } => {
            let sender = sockets.lock().await.get(&id).cloned();
            if let Some(sender) = sender {
                if sender
                    .try_send(tokio_tungstenite::tungstenite::Message::Binary(
                        data.into(),
                    ))
                    .is_err()
                {
                    sockets.lock().await.remove(&id);
                    error(out, id, "Socket is backpressured; reconnect before sending").await;
                }
            } else {
                error(out, id, "Invalid binary socket message").await;
            }
        }
        Request::Close { id } => {
            sockets.lock().await.remove(&id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use offdesk_secure::{client::Client, pairing::Endpoint};
    #[tokio::test]
    async fn encrypted_only_endpoint_pairs_proxies_http_and_websockets_and_enforces_revocation() {
        let root =
            std::env::temp_dir().join(format!("offdesk-secure-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let database = root.join("hub.db");
        let database = database.to_str().unwrap();
        let pool = crate::db::create_pool(database).unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            crate::db::users::create_user(
                &conn,
                "secure-owner",
                "test",
                "secure-owner",
                "Secure owner",
                None,
                "admin",
            )
            .unwrap();
        }
        let state = AppState {
            manager: Arc::new(crate::machine_manager::MachineManager::new(pool.clone())),
            router: Arc::new(crate::attach_router::HubRouter::new()),
            db: pool.clone(),
            jwt_secret: "isolated-encrypted-test".into(),
            base_url: "https://remote.example".into(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        };
        let inner = crate::routes::router()
            .merge(crate::connections::router("0.0.0.0:4317".into(), None, database.into()))
            .merge(crate::ws::router())
            .route("/ws/terminal/secure-test-echo", get(|ws: WebSocketUpgrade| async {
                ws.on_upgrade(|mut socket| async move {
                    while let Some(Ok(Message::Binary(bytes))) = socket.next().await {
                        if socket.send(Message::Binary(bytes)).await.is_err() { break; }
                    }
                })
            }))
            .with_state(state.clone());
        let denied = inner.clone().oneshot(HttpRequest::builder().uri("/api/connection-routes").body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(denied.status(), StatusCode::UNAUTHORIZED, "LAN metadata is not public");
        let encrypted = router(state, inner, database).unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let serving = tokio::spawn(async move {
            axum::serve(listener, encrypted).await.unwrap();
        });
        assert_eq!(
            reqwest::get(format!("{base}/api/auth/me"))
                .await
                .unwrap()
                .status(),
            StatusCode::NOT_FOUND
        );
        // Preflight proves this local Hub identity without minting a code or
        // registering a device, and observes the dedicated listener's boundary.
        let checked_endpoint = crate::tunnel_check::local_endpoint(database, &base).unwrap();
        let report = crate::tunnel_check::check(&checked_endpoint).await;
        assert!(report.identity_verified);
        assert!(report.legacy_routes_hidden);
        assert!(report.passed(false));
        assert!(!report.passed(true)); // Local HTTP is not a public HTTPS tunnel.
        {
            let conn = pool.get().unwrap();
            let counts: (i64, i64) = conn.query_row(
                "SELECT (SELECT COUNT(*) FROM secure_devices), (SELECT COUNT(*) FROM secure_pairing_codes)",
                [], |row| Ok((row.get(0)?, row.get(1)?)),
            ).unwrap();
            assert_eq!(counts, (0, 0));
        }
        let wrong_key = Endpoint { hub_url: base.clone(), public_key: base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Identity::generate().unwrap().public()) };
        let wrong_report = crate::tunnel_check::check(&wrong_key).await;
        assert!(!wrong_report.identity_verified);
        assert!(wrong_report.legacy_routes.is_empty());
        // Model a relay that terminates the outer WebSocket and records all
        // traffic in both directions. It has no Hub or device private key.
        let relay_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let relay_base = format!("http://{}", relay_listener.local_addr().unwrap());
        let captured = Arc::new(Mutex::new(Vec::<Vec<u8>>::new()));
        let relay_captured = captured.clone();
        let origin = base.replace("http:", "ws:") + "/ws/secure";
        let relay = tokio::spawn(async move {
            while let Ok((io, _)) = relay_listener.accept().await {
                let origin = origin.clone();
                let captured = relay_captured.clone();
                tokio::spawn(async move {
                    let Ok(mut client) = tokio_tungstenite::accept_async(io).await else {
                        return;
                    };
                    let Ok((mut hub, _)) = tokio_tungstenite::connect_async(origin).await else {
                        return;
                    };
                    loop {
                        tokio::select! {
                            message = client.next() => match message {
                                Some(Ok(message)) => {
                                    captured.lock().await.push(message.clone().into_data().to_vec());
                                    if hub.send(message).await.is_err() { break; }
                                }, _ => break,
                            },
                            message = hub.next() => match message {
                                Some(Ok(message)) => {
                                    captured.lock().await.push(message.clone().into_data().to_vec());
                                    if client.send(message).await.is_err() { break; }
                                }, _ => break,
                            },
                        }
                    }
                });
            }
        });
        let hub = store::load_identity(database).unwrap();
        let endpoint = Endpoint {
            hub_url: relay_base,
            public_key: base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(hub.public()),
        };
        let (descriptor, _) = store::mint(
            &pool.get().unwrap(),
            "secure-owner",
            &base,
            &hub,
            crate::db::now_ms(),
        )
        .unwrap();
        let phone = Identity::generate().unwrap();
        let (client, device_id) = Client::connect(
            &endpoint,
            &phone,
            Authenticate::Pair {
                code: descriptor.code,
                device_name: "Test phone".into(),
            },
        )
        .await
        .unwrap();
        match client
            .request("GET".into(), "/api/auth/me".into(), None)
            .await
            .unwrap()
        {
            Response::Http { status, body, .. } => {
                assert_eq!(status, 200);
                assert!(body.contains("Secure owner"));
            }
            _ => panic!("expected HTTP response"),
        }
        // The same QR-paired device resumes directly after pairing via relay.
        // No second code, user, or device is created for the alternate origin.
        let direct = Endpoint { hub_url: base.clone(), public_key: endpoint.public_key.clone() };
        let (alternate, alternate_id) = Client::connect(&direct, &phone, Authenticate::Resume).await.unwrap();
        assert_eq!(alternate_id, device_id);
        match alternate.request("GET".into(), "/api/connection-routes".into(), None).await.unwrap() {
            Response::Http { status: 200, body, .. } => {
                let routes: Vec<offdesk_secure::routes::Route> = serde_json::from_str(&body).unwrap();
                assert!(routes.iter().any(|r| r.hub_url == "https://remote.example"));
            }
            _ => panic!("expected authenticated route discovery"),
        }
        // A verified managed address is discovered over the existing encrypted
        // session without restarting the Hub or consuming another pairing code.
        let managed_dir = root.join("hub.db.cloud");
        std::fs::create_dir(&managed_dir).unwrap();
        let managed = "https://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.cloud.offdesk.dev";
        for expected in [managed, "https://remote.example"] {
            if expected == managed { std::fs::write(managed_dir.join("verified-url"), managed).unwrap(); }
            else { std::fs::remove_file(managed_dir.join("verified-url")).unwrap(); }
            match alternate.request("GET".into(), "/api/connection-routes".into(), None).await.unwrap() {
                Response::Http { status: 200, body, .. } => {
                    let routes: Vec<offdesk_secure::routes::Route> = serde_json::from_str(&body).unwrap();
                    assert_eq!(routes[0].hub_url, expected);
                },
                _ => panic!("expected authenticated route discovery"),
            }
        }
        assert_eq!(store::list(&pool.get().unwrap(), "secure-owner").unwrap().len(), 1);
        alternate.close();
        assert!(Client::connect(&wrong_key, &phone, Authenticate::Resume).await.is_err());
        // A failed alternate handshake does not close the current route.
        let mut events = client
            .open_socket("events".into(), "/ws/events?device_id=secure-test".into())
            .await
            .unwrap();
        assert!(matches!(events.recv().await, Some(Response::Opened { .. })));
        client
            .socket_text("events".into(), r#"{"type":"ping","t":42}"#.into())
            .await
            .unwrap();
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                match events.recv().await {
                    Some(Response::Text { data, .. }) if data.contains("pong") => {
                        assert!(data.contains("42"));
                        break;
                    }
                    Some(_) => {}
                    None => panic!("event stream closed before pong"),
                }
            }
        })
        .await
        .unwrap();
        let mut binary = client.open_socket("binary".into(), "/ws/terminal/secure-test-echo".into()).await.unwrap();
        assert!(matches!(binary.recv().await, Some(Response::Opened { .. })));
        let bytes: Vec<u8> = (0..100 * 1024).map(|n| (n % 256) as u8).collect();
        client.socket_binary("binary".into(), base64::engine::general_purpose::STANDARD.encode(&bytes)).await.unwrap();
        let answer = tokio::time::timeout(Duration::from_secs(5), binary.recv()).await.unwrap();
        assert!(matches!(answer, Some(Response::Binary { data, .. }) if data == bytes));
        client.close_socket("binary".into()).await.unwrap();
        client.close();
        let (resumed, _) = Client::connect(&endpoint, &phone, Authenticate::Resume)
            .await
            .unwrap();
        let _ = resumed
            .request(
                "DELETE".into(),
                format!("/api/security/devices/{device_id}"),
                None,
            )
            .await;
        tokio::time::timeout(Duration::from_secs(4), async {
            while !resumed.is_closed() {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .unwrap();
        assert!(Client::connect(&endpoint, &phone, Authenticate::Resume)
            .await
            .is_err());
        let captured = captured.lock().await;
        for record in captured.iter() {
            for plaintext in [
                b"Secure owner".as_slice(),
                b"Test phone",
                b"/api/auth/me",
                b"device_id",
                b"pong",
            ] {
                assert!(!record
                    .windows(plaintext.len())
                    .any(|bytes| bytes == plaintext));
            }
        }
        assert!(!captured.is_empty());
        relay.abort();
        serving.abort();
        let _ = serving.await;
        drop(pool);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn virtual_sockets_cannot_access_machine_registration_or_other_origins() {
        assert!(websocket_url("/ws/machine", "token").is_err());
        assert!(websocket_url("//elsewhere/ws/events", "token").is_err());
        assert!(websocket_url("/ws/terminal/a/../../machine", "token").is_err());
        let url = websocket_url("/ws/events?token=untrusted&device_id=phone", "internal").unwrap();
        assert_eq!(url.query_pairs().filter(|(k, _)| k == "token").count(), 1);
        assert_eq!(
            url.query_pairs().find(|(k, _)| k == "token").unwrap().1,
            "internal"
        );
        assert!(websocket_url("/ws/open-artifacts/../machine", "token").is_err());
        assert!(websocket_url("/ws/open-artifacts/oa_1/events", "token").is_ok());
        let mux = websocket_url("/ws/terminals-mux?device_id=phone", "internal").unwrap();
        assert_eq!(mux.path(), "/ws/terminals-mux");
        assert_eq!(
            mux.query_pairs().find(|(k, _)| k == "token").unwrap().1,
            "internal"
        );
    }

    #[tokio::test]
    async fn authenticated_app_session_mints_pairing_code_and_rejects_api_tokens_and_unknown_hosts() {
        let root = std::env::temp_dir().join(format!(
            "offdesk-secure-pairing-api-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir(&root).unwrap();
        let database = root.join("hub.db");
        let database_str = database.to_str().unwrap().to_string();
        let pool = crate::db::create_pool(&database_str).unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            crate::db::users::create_user(
                &conn,
                "owner-1",
                "test",
                "owner-1",
                "Owner",
                None,
                "admin",
            )
            .unwrap();
        }
        let state = AppState {
            manager: Arc::new(crate::MachineManager::new(pool.clone())),
            router: Arc::new(crate::HubRouter::new()),
            db: pool.clone(),
            jwt_secret: "pairing-api-test-secret".into(),
            base_url: "http://127.0.0.1:4317".into(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        };
        let identity = Arc::new(store::load_identity(&database_str).unwrap());
        let app = crate::routes::router()
            .merge(pairing_router(
                "127.0.0.1:4317".into(),
                Some("https://remote.example".into()),
                database_str.clone(),
                identity.clone(),
            ))
            .with_state(state.clone());

        // 1. Unauthenticated request is rejected.
        let unauth = app
            .clone()
            .oneshot(
                HttpRequest::builder()
                    .method("POST")
                    .uri("/api/security/pairing-codes")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

        // 2. Full API token (`odk_...`) is rejected — only app sessions may mint pairings.
        let raw_token = "odk_test_full_token_secret_value_123456";
        {
            let conn = pool.get().unwrap();
            crate::db::tokens::create_api_token(
                &conn,
                "tok-1",
                "owner-1",
                "cli",
                &crate::auth::hash_token(raw_token),
                None,
            )
            .unwrap();
        }
        let api_tok_resp = app
            .clone()
            .oneshot(
                HttpRequest::builder()
                    .method("POST")
                    .uri("/api/security/pairing-codes")
                    .header("authorization", format!("Bearer {raw_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(api_tok_resp.status(), StatusCode::FORBIDDEN);

        // 3. Spoofed / unadvertised hub_url is rejected with 400.
        let jwt = crate::auth::sign_jwt("owner-1", &state.jwt_secret);
        let spoofed = app
            .clone()
            .oneshot(
                HttpRequest::builder()
                    .method("POST")
                    .uri("/api/security/pairing-codes")
                    .header("authorization", format!("Bearer {jwt}"))
                    .header("content-type", "application/json")
                    .body(Body::from(r#"{"hub_url":"https://evil.example"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(spoofed.status(), StatusCode::BAD_REQUEST);

        // 4. Valid app session mints a working pairing URI defaulting to the advertised remote route.
        let ok = app
            .clone()
            .oneshot(
                HttpRequest::builder()
                    .method("POST")
                    .uri("/api/security/pairing-codes")
                    .header("authorization", format!("Bearer {jwt}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(ok.status(), StatusCode::OK);
        let payload: serde_json::Value =
            serde_json::from_slice(&to_bytes(ok.into_body(), 64 * 1024).await.unwrap()).unwrap();
        let uri = payload["pairing_uri"].as_str().unwrap();
        assert_eq!(payload["hub_url"].as_str().unwrap(), "https://remote.example");
        let parsed = offdesk_secure::pairing::PairingDescriptor::parse(uri).unwrap();
        assert_eq!(parsed.endpoint.hub_url, "https://remote.example");
        assert!(payload["routes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["hub_url"] == "https://remote.example"));

        // Verify the minted code actually pairs a second device cleanly.
        let second_phone = Identity::generate().unwrap();
        let mut conn = pool.get().unwrap();
        let paired = store::pair(
            &mut conn,
            second_phone.public(),
            &parsed.code,
            "Second iPhone",
            crate::db::now_ms(),
        )
        .unwrap();
        assert_eq!(paired.user_id, "owner-1");
        assert_eq!(paired.name, "Second iPhone");
        drop(conn);

        // 5. On the relay: the QR code keeps the global slug address, and a relay path route
        // that was verified and advertised can be asked for.
        let managed_dir = root.join("hub.db.cloud");
        std::fs::create_dir(&managed_dir).unwrap();
        let path_route = "https://hk.relay.offdesk.cloud/h/0b6f3c2e-8d4a-4f1e-9c7b-2a5d6e8f0a1b";
        let global = "https://ryanz.relay.offdesk.cloud";
        std::fs::write(managed_dir.join("verified-url"), global).unwrap();
        std::fs::write(managed_dir.join("verified-routes"), path_route).unwrap();
        let mint = |body: String| {
            app.clone().oneshot(
                HttpRequest::builder()
                    .method("POST")
                    .uri("/api/security/pairing-codes")
                    .header("authorization", format!("Bearer {jwt}"))
                    .header("content-type", "application/json")
                    .body(Body::from(body))
                    .unwrap(),
            )
        };
        let default = mint("{}".into()).await.unwrap();
        assert_eq!(default.status(), StatusCode::OK);
        let body = to_bytes(default.into_body(), 64 * 1024).await.unwrap();
        let payload: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(payload["hub_url"], global);
        let routes = payload["routes"].as_array().unwrap();
        assert!(routes.iter().any(|r| r["hub_url"] == path_route));
        let chosen = mint(format!(r#"{{"hub_url":"{path_route}/"}}"#))
            .await
            .unwrap();
        assert_eq!(chosen.status(), StatusCode::OK);
        let body = to_bytes(chosen.into_body(), 64 * 1024).await.unwrap();
        let payload: serde_json::Value = serde_json::from_slice(&body).unwrap();
        let uri = payload["pairing_uri"].as_str().unwrap();
        let parsed = offdesk_secure::pairing::PairingDescriptor::parse(uri).unwrap();
        assert_eq!(parsed.endpoint.hub_url, path_route);
        // Another Hub's prefix on the same host was never advertised
        let other = r#"{"hub_url":"https://hk.relay.offdesk.cloud/h/11111111-2222-3333-4444-555555555555"}"#;
        let other = mint(other.into()).await.unwrap();
        assert_eq!(other.status(), StatusCode::BAD_REQUEST);

        // 6. Active unused code rate limit kicks in at MAX_ACTIVE_PAIRING_CODES_PER_USER
        // (two of them minted just above).
        for _ in 0..MAX_ACTIVE_PAIRING_CODES_PER_USER - 2 {
            let res = app
                .clone()
                .oneshot(
                    HttpRequest::builder()
                        .method("POST")
                        .uri("/api/security/pairing-codes")
                        .header("authorization", format!("Bearer {jwt}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(res.status(), StatusCode::OK);
        }
        let limited = app
            .clone()
            .oneshot(
                HttpRequest::builder()
                    .method("POST")
                    .uri("/api/security/pairing-codes")
                    .header("authorization", format!("Bearer {jwt}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(limited.status(), StatusCode::TOO_MANY_REQUESTS);

        drop(pool);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn secure_sessions_support_both_legacy_uncompressed_and_negotiated_compressed_wire() {
        use offdesk_secure::wire::{WireMessage, COMPRESS_HEADER};
        use tokio_tungstenite::tungstenite::Message as ClientWsMessage;

        let root = std::env::temp_dir().join(format!(
            "offdesk-secure-compress-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir(&root).unwrap();
        let database = root.join("hub.db");
        let database_str = database.to_str().unwrap();
        let pool = crate::db::create_pool(database_str).unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            crate::db::users::create_user(
                &conn,
                "compress-owner",
                "test",
                "compress-owner",
                "Compress Owner",
                None,
                "admin",
            )
            .unwrap();
        }
        let state = AppState {
            manager: Arc::new(crate::machine_manager::MachineManager::new(pool.clone())),
            router: Arc::new(crate::attach_router::HubRouter::new()),
            db: pool.clone(),
            jwt_secret: "compress-integration-test".into(),
            base_url: "https://remote.example".into(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        };

        let large_payload = serde_json::to_string(
            &(0..80)
                .map(|i| {
                    serde_json::json!({
                        "id": format!("terminal-session-{i:03}"),
                        "machine": "workstation-macbook-pro",
                        "title": format!("cargo test --workspace pane {i}"),
                        "cwd": "/Users/dev/projects/webmux/crates/secure",
                        "status": "running",
                        "cols": 160,
                        "rows": 48,
                    })
                })
                .collect::<Vec<_>>(),
        )
        .unwrap();
        assert!(large_payload.len() > 10_000);
        let get_payload = large_payload.clone();

        let inner = crate::routes::router()
            .route(
                "/api/test/large-json",
                get(move || {
                    let body = get_payload.clone();
                    async move { (StatusCode::OK, body) }
                })
                .post(|body: String| async move { (StatusCode::OK, body) }),
            )
            .with_state(state.clone());

        let encrypted = router(state, inner, database_str).unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let serving = tokio::spawn(async move {
            axum::serve(listener, encrypted).await.unwrap();
        });

        let hub = store::load_identity(database_str).unwrap();
        let endpoint = Endpoint {
            hub_url: base.clone(),
            public_key: base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(hub.public()),
        };
        let (descriptor, _) = store::mint(
            &pool.get().unwrap(),
            "compress-owner",
            &base,
            &hub,
            crate::db::now_ms(),
        )
        .unwrap();
        let device = Identity::generate().unwrap();

        // 1. Modern Client::connect negotiates ?compress=1 + x-offdesk-compress: 1 end-to-end.
        let (client, _device_id) = Client::connect(
            &endpoint,
            &device,
            Authenticate::Pair {
                code: descriptor.code,
                device_name: "Compressed Client".into(),
            },
        )
        .await
        .unwrap();
        assert!(
            client.compression_enabled(),
            "Client::connect to updated Hub must negotiate compression"
        );
        match client
            .request("GET".into(), "/api/test/large-json".into(), None)
            .await
            .unwrap()
        {
            Response::Http { status, body, .. } => {
                assert_eq!(status, 200);
                assert_eq!(body, large_payload);
            }
            _ => panic!("expected Http response"),
        }
        match client
            .request(
                "POST".into(),
                "/api/test/large-json".into(),
                Some(large_payload.clone()),
            )
            .await
            .unwrap()
        {
            Response::Http { status, body, .. } => {
                assert_eq!(status, 200);
                assert_eq!(body, large_payload);
            }
            _ => panic!("expected Http response"),
        }
        client.close();

        // Helper to run a raw Noise session and inspect exact decrypted wire bytes.
        async fn raw_session_round_trip(
            ws_url: &str,
            hub_pub: &[u8; 32],
            device: &Identity,
            send_compressed: bool,
            post_body: &str,
        ) -> (Option<String>, Vec<u8>) {
            let (mut socket, upgrade_resp) =
                tokio_tungstenite::connect_async(ws_url).await.unwrap();
            let header = upgrade_resp
                .headers()
                .get(COMPRESS_HEADER)
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_owned());

            let mut handshake = device.initiator(hub_pub).unwrap();
            let mut wire = vec![0; MAX_RECORD];
            let n = handshake.write_message(&[], &mut wire).unwrap();
            wire.truncate(n);
            socket
                .send(ClientWsMessage::Binary(wire.into()))
                .await
                .unwrap();
            let hello = match socket.next().await.unwrap().unwrap() {
                ClientWsMessage::Binary(b) => b,
                other => panic!("unexpected handshake message: {other:?}"),
            };
            assert_eq!(
                handshake.read_message(&hello, &mut [0; MAX_RECORD]).unwrap(),
                0
            );
            let mut channel = Channel::new(handshake.into_transport_mode().unwrap());

            let auth = serde_json::to_vec(&Authenticate::Resume).unwrap();
            for rec in channel.encode(&auth).unwrap() {
                socket
                    .send(ClientWsMessage::Binary(rec.into()))
                    .await
                    .unwrap();
            }
            let auth_reply = match socket.next().await.unwrap().unwrap() {
                ClientWsMessage::Binary(b) => b,
                other => panic!("unexpected auth message: {other:?}"),
            };
            let auth_msgs = channel.decode(&auth_reply).unwrap();
            assert!(matches!(
                serde_json::from_slice::<AuthenticationResult>(&auth_msgs[0]).unwrap(),
                AuthenticationResult::Ready { .. }
            ));

            let req = Request::Http {
                id: "wire-check".into(),
                method: "POST".into(),
                path: "/api/test/large-json".into(),
                body: Some(post_body.to_owned()),
            };
            let req_wire = req.encode_with(send_compressed).unwrap();
            assert_eq!(req_wire[0], if send_compressed { 2 } else { 0 });
            for rec in channel.encode(&req_wire).unwrap() {
                socket
                    .send(ClientWsMessage::Binary(rec.into()))
                    .await
                    .unwrap();
            }

            let response_wire = loop {
                let frame = match socket.next().await.unwrap().unwrap() {
                    ClientWsMessage::Binary(b) => b,
                    ClientWsMessage::Ping(_) | ClientWsMessage::Pong(_) => continue,
                    other => panic!("unexpected response frame: {other:?}"),
                };
                let mut msgs = channel.decode(&frame).unwrap();
                if let Some(msg) = msgs.pop() {
                    break msg;
                }
            };
            (header, response_wire)
        }

        // 2. Legacy session (NO ?compress=1): Hub MUST NOT set x-offdesk-compress and MUST
        //    emit uncompressed tag 0 even for >10 KiB JSON responses.
        let legacy_url = endpoint.websocket_url().unwrap();
        let (legacy_header, legacy_wire) =
            raw_session_round_trip(&legacy_url, hub.public(), &device, false, &large_payload).await;
        assert_eq!(legacy_header, None);
        assert_eq!(
            legacy_wire[0], 0,
            "legacy session without ?compress=1 must receive tag 0"
        );
        match offdesk_secure::wire::response(&legacy_wire).unwrap() {
            Response::Http { status, body, .. } => {
                assert_eq!(status, 200);
                assert_eq!(body, large_payload);
            }
            _ => panic!("expected Http response"),
        }

        // 3. Compressed session (?compress=1): Hub MUST echo x-offdesk-compress: 1, accept
        //    compressed tag 2 requests, and emit compressed tag 2 responses (>= 5x smaller).
        let compressed_url = format!("{legacy_url}?compress=1");
        let (compressed_header, compressed_wire) =
            raw_session_round_trip(&compressed_url, hub.public(), &device, true, &large_payload)
                .await;
        assert_eq!(compressed_header.as_deref(), Some("1"));
        assert_eq!(
            compressed_wire[0], 2,
            "compressed session with ?compress=1 must receive tag 2"
        );
        let ratio = legacy_wire.len() as f64 / compressed_wire.len() as f64;
        eprintln!(
            "hub secure end-to-end JSON: legacy={}B compressed={}B ratio={ratio:.2}x",
            legacy_wire.len(),
            compressed_wire.len()
        );
        assert!(
            ratio >= 5.0,
            "expected >= 5x wire compression ratio, got {ratio:.2}x (raw={}, compressed={})",
            legacy_wire.len(),
            compressed_wire.len()
        );
        match offdesk_secure::wire::response(&compressed_wire).unwrap() {
            Response::Http { status, body, .. } => {
                assert_eq!(status, 200);
                assert_eq!(body, large_payload);
            }
            _ => panic!("expected Http response"),
        }

        serving.abort();
        let _ = serving.await;
        drop(pool);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn binary_http_responses_use_tag_3_on_v3_sessions_and_preserve_legacy_rejection() {
        use offdesk_secure::wire::WireMessage;
        use tokio_tungstenite::tungstenite::Message as ClientWsMessage;

        let root = std::env::temp_dir().join(format!(
            "offdesk-secure-http-binary-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir(&root).unwrap();
        let database = root.join("hub.db");
        let database_str = database.to_str().unwrap();
        let pool = crate::db::create_pool(database_str).unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            crate::db::users::create_user(
                &conn,
                "bin-owner",
                "test",
                "bin-owner",
                "Binary Owner",
                None,
                "admin",
            )
            .unwrap();
        }
        let state = AppState {
            manager: Arc::new(crate::machine_manager::MachineManager::new(pool.clone())),
            router: Arc::new(crate::attach_router::HubRouter::new()),
            db: pool.clone(),
            jwt_secret: "http-binary-integration-test".into(),
            base_url: "https://remote.example".into(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        };

        // An editor as the Hub ships it, and an artifact to open in it.
        let assets_dir = root.join("open-artifacts");
        std::fs::create_dir_all(assets_dir.join("editors/slides/assets")).unwrap();
        std::fs::write(assets_dir.join("editors/slides/index.html"), "<p>slides</p>").unwrap();
        std::fs::write(assets_dir.join("editors/slides/assets/a-1.js"), "run()").unwrap();
        let artifact_id = crate::db::open_artifacts::create(
            &pool.get().unwrap(),
            "bin-owner",
            "slides",
            "Deck",
            None,
            None,
            None,
            None,
        )
        .unwrap()
        .id;

        // PNG magic header + 64 KiB of non-UTF8 bytes.
        let mut png_bytes = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
        png_bytes.extend((0..64 * 1024).map(|i| ((i * 31 + 0x80) % 256) as u8));
        assert!(std::str::from_utf8(&png_bytes).is_err());
        let route_png = png_bytes.clone();

        let inner = crate::routes::router()
            .route(
                "/api/test/image.png",
                get(move || {
                    let body = route_png.clone();
                    async move {
                        (
                            StatusCode::OK,
                            [
                                ("content-type", "image/png"),
                                ("etag", "\"png-v1\""),
                                ("x-oa-hash", "sha256-0123456789abcdef"),
                                ("cache-control", "public, max-age=3600"),
                                ("content-disposition", "inline; filename=\"logo.png\""),
                                ("x-internal-secret", "must-not-leak"),
                            ],
                            body,
                        )
                    }
                }),
            )
            .route(
                "/api/test/slow",
                get(|| async {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    "done"
                }),
            )
            .route(
                "/api/test/raw-non-utf8",
                get(|| async { (StatusCode::OK, vec![0xffu8, 0xfe, 0x00, 0x80]) }),
            )
            .with_state(state.clone())
            .merge(crate::routes::open_artifacts::assets_router(
                state.clone(),
                assets_dir.clone(),
            ))
            .route("/internal", get(|| async { "never" }));

        let encrypted = router(state, inner, database_str).unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let serving = tokio::spawn(async move {
            axum::serve(listener, encrypted).await.unwrap();
        });

        let hub = store::load_identity(database_str).unwrap();
        let endpoint = Endpoint {
            hub_url: base.clone(),
            public_key: base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(hub.public()),
        };
        let (descriptor, _) = store::mint(
            &pool.get().unwrap(),
            "bin-owner",
            &base,
            &hub,
            crate::db::now_ms(),
        )
        .unwrap();
        let device = Identity::generate().unwrap();

        // 1. Modern v3 Client::connect (?compress=1) receives Response::HttpBinary with exact bytes
        //    and safe headers (while filtering out non-allowlisted headers).
        let (client, _) = Client::connect(
            &endpoint,
            &device,
            Authenticate::Pair {
                code: descriptor.code,
                device_name: "Binary Client".into(),
            },
        )
        .await
        .unwrap();
        assert!(client.compression_enabled());

        match client
            .request("GET".into(), "/api/test/image.png".into(), None)
            .await
            .unwrap()
        {
            Response::HttpBinary {
                status,
                content_type,
                headers,
                data,
                ..
            } => {
                assert_eq!(status, 200);
                assert_eq!(content_type, "image/png");
                assert_eq!(data, png_bytes);
                assert!(headers.contains(&("content-type".into(), "image/png".into())));
                assert!(headers.contains(&("etag".into(), "\"png-v1\"".into())));
                assert!(headers.contains(&("x-oa-hash".into(), "sha256-0123456789abcdef".into())));
                assert!(headers.contains(&(
                    "cache-control".into(),
                    "public, max-age=3600".into()
                )));
                assert!(headers.contains(&(
                    "content-disposition".into(),
                    "inline; filename=\"logo.png\"".into()
                )));
                assert!(!headers.iter().any(|(k, _)| k == "x-internal-secret"));
            }
            _ => panic!("expected HttpBinary response on v3 session"),
        }

        // More at once than run at a time: the others wait their turn, none is refused.
        let burst = (0..HTTP_RUNNING * 4)
            .map(|_| client.request("GET".into(), "/api/test/slow".into(), None));
        for answer in futures::future::join_all(burst).await {
            assert!(matches!(answer, Ok(Response::Http { status: 200, .. })));
        }

        // Editors: text files keep their content type, and only files are readable.
        for (path, mime, text) in [
            (format!("/oa/slides/{artifact_id}/"), "text/html; charset=utf-8", "<p>slides</p>"),
            (
                format!("/oa/slides/{artifact_id}/assets/a-1.js"),
                "application/javascript; charset=utf-8",
                "run()",
            ),
        ] {
            match client.request("GET".into(), path, None).await.unwrap() {
                Response::HttpBinary { status, content_type, data, .. } => {
                    assert_eq!((status, content_type.as_str()), (200, mime));
                    assert_eq!(data, text.as_bytes());
                }
                _ => panic!("expected an editor file"),
            }
        }
        match client
            .request("GET".into(), format!("/oa/slides/{artifact_id}/project/x.html"), None)
            .await
            .unwrap()
        {
            Response::HttpBinary { status, .. } => assert_eq!(status, 401, "needs its token"),
            _ => panic!("expected an editor file"),
        }
        for (method, path) in [("POST", "/oa-assets/support.js"), ("GET", "/internal")] {
            assert!(client.request(method.into(), path.into(), None).await.is_err());
        }

        // An upload as base64, and the event it and other changes come with.
        let mut events = client
            .open_socket("oa-events".into(), format!("/ws/open-artifacts/{artifact_id}/events"))
            .await
            .unwrap();
        assert!(matches!(events.recv().await, Some(Response::Opened { .. })));
        crate::routes::open_artifacts::broadcast_artifact_event(
            &artifact_id,
            "files",
            serde_json::json!({ "changed": ["project/s1.html"] }),
        );
        match events.recv().await {
            Some(Response::Text { data, .. }) => assert_eq!(
                serde_json::from_str::<serde_json::Value>(&data).unwrap(),
                serde_json::json!({ "kind": "files", "payload": { "changed": ["project/s1.html"] } })
            ),
            other => panic!("expected the event, got {:?}", other.map(|r| r.id().to_owned())),
        }
        // Past axum's 2 MB default, which a phone's photo is
        let photo: Vec<u8> = (0..3 * 1024 * 1024).map(|i| (i * 31 % 251) as u8).collect();
        let uploaded = match client
            .request(
                "POST".into(),
                format!("/api/open-artifacts/{artifact_id}/blobs?base64_mime=image%2Fpng"),
                Some(base64::engine::general_purpose::STANDARD.encode(&photo)),
            )
            .await
            .unwrap()
        {
            Response::Http { status: 200, body, .. } => {
                serde_json::from_str::<serde_json::Value>(&body).unwrap()
            }
            Response::Http { status, body, .. } => panic!("upload answered {status}: {body}"),
            _ => panic!("expected JSON"),
        };
        assert_eq!(uploaded["mime"], "image/png");
        match client
            .request(
                "GET".into(),
                format!(
                    "/api/open-artifacts/{artifact_id}/blobs/{}",
                    uploaded["id"].as_str().unwrap()
                ),
                None,
            )
            .await
            .unwrap()
        {
            Response::HttpBinary { content_type, data, .. } => {
                assert_eq!(content_type, "image/png");
                assert_eq!(data, photo);
            }
            _ => panic!("expected the picture"),
        }

        // Non-UTF8 body with non-binary / default content-type also succeeds on v3.
        match client
            .request("GET".into(), "/api/test/raw-non-utf8".into(), None)
            .await
            .unwrap()
        {
            Response::HttpBinary {
                status,
                content_type,
                data,
                ..
            } => {
                assert_eq!(status, 200);
                assert_eq!(content_type, "application/octet-stream");
                assert_eq!(data, vec![0xffu8, 0xfe, 0x00, 0x80]);
            }
            _ => panic!("expected HttpBinary fallback for non-UTF8 response"),
        }
        client.close();

        // Helper for inspecting exact raw decrypted wire bytes on v3 vs legacy sessions.
        async fn raw_get(ws_url: &str, hub_pub: &[u8; 32], device: &Identity, path: &str) -> Vec<u8> {
            let (mut socket, _) = tokio_tungstenite::connect_async(ws_url).await.unwrap();
            let mut handshake = device.initiator(hub_pub).unwrap();
            let mut wire = vec![0; MAX_RECORD];
            let n = handshake.write_message(&[], &mut wire).unwrap();
            wire.truncate(n);
            socket
                .send(ClientWsMessage::Binary(wire.into()))
                .await
                .unwrap();
            let hello = match socket.next().await.unwrap().unwrap() {
                ClientWsMessage::Binary(b) => b,
                other => panic!("unexpected handshake message: {other:?}"),
            };
            assert_eq!(
                handshake.read_message(&hello, &mut [0; MAX_RECORD]).unwrap(),
                0
            );
            let mut channel = Channel::new(handshake.into_transport_mode().unwrap());

            let auth = serde_json::to_vec(&Authenticate::Resume).unwrap();
            for rec in channel.encode(&auth).unwrap() {
                socket
                    .send(ClientWsMessage::Binary(rec.into()))
                    .await
                    .unwrap();
            }
            let auth_reply = match socket.next().await.unwrap().unwrap() {
                ClientWsMessage::Binary(b) => b,
                other => panic!("unexpected auth message: {other:?}"),
            };
            let auth_msgs = channel.decode(&auth_reply).unwrap();
            assert!(matches!(
                serde_json::from_slice::<AuthenticationResult>(&auth_msgs[0]).unwrap(),
                AuthenticationResult::Ready { .. }
            ));

            let req = Request::Http {
                id: "bin-req".into(),
                method: "GET".into(),
                path: path.to_owned(),
                body: None,
            };
            let req_wire = req.encode().unwrap();
            for rec in channel.encode(&req_wire).unwrap() {
                socket
                    .send(ClientWsMessage::Binary(rec.into()))
                    .await
                    .unwrap();
            }

            loop {
                let frame = match socket.next().await.unwrap().unwrap() {
                    ClientWsMessage::Binary(b) => b,
                    ClientWsMessage::Ping(_) | ClientWsMessage::Pong(_) => continue,
                    other => panic!("unexpected response frame: {other:?}"),
                };
                let mut msgs = channel.decode(&frame).unwrap();
                if let Some(msg) = msgs.pop() {
                    return msg;
                }
            }
        }

        // 2. Verify raw v3 (?compress=1) wire uses tag 3 with zero base64 inflation.
        let legacy_url = endpoint.websocket_url().unwrap();
        let v3_url = format!("{legacy_url}?compress=1");
        let v3_wire = raw_get(&v3_url, hub.public(), &device, "/api/test/image.png").await;
        assert_eq!(v3_wire[0], 3, "v3 binary HTTP response must use wire tag 3");
        assert!(
            v3_wire.len() < png_bytes.len() + 512,
            "expected zero base64 overhead on wire, got {} for {} payload",
            v3_wire.len(),
            png_bytes.len()
        );

        // 3. Legacy session (NO ?compress=1) MUST NOT emit tag 3 and still safely rejects
        //    non-UTF8 responses with Response::Error on tag 0.
        let legacy_wire = raw_get(&legacy_url, hub.public(), &device, "/api/test/image.png").await;
        assert_eq!(
            legacy_wire[0], 0,
            "legacy session must stay on tag 0 JSON error"
        );
        match offdesk_secure::wire::response(&legacy_wire).unwrap() {
            Response::Error { message, .. } => {
                assert_eq!(message, "Unsupported binary API response");
            }
            _ => panic!("expected legacy Response::Error for binary API response"),
        }

        serving.abort();
        let _ = serving.await;
        drop(pool);
        std::fs::remove_dir_all(root).unwrap();
    }
}
