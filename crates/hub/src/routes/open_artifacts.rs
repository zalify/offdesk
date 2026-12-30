use std::collections::{BTreeMap, HashMap};
use std::convert::Infallible;
use std::path::{Path as FsPath, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use axum::{
    body::Bytes,
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        DefaultBodyLimit, Path, Query, State,
    },
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Json, Response,
    },
    routing::{get, patch, post},
    Router,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use futures::stream::Stream;
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation};
use offdesk_protocol::AgentKey;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::broadcast;

use crate::auth::{AuthError, AuthUser};
use crate::db::open_artifacts::{
    self, is_valid_type, normalize_rel_path, DbWriteOp, ListFilter, OpenArtifactRow,
};
use crate::AppState;

// ---------------------------------------------------------------------------
// Real-time event broadcast per artifact (for SSE live reload)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct OpenArtifactEvent {
    pub kind: String,
    pub payload: Value,
}

fn event_hub() -> &'static Mutex<HashMap<String, broadcast::Sender<OpenArtifactEvent>>> {
    static HUB: OnceLock<Mutex<HashMap<String, broadcast::Sender<OpenArtifactEvent>>>> =
        OnceLock::new();
    HUB.get_or_init(|| Mutex::new(HashMap::new()))
}

fn subscribe_artifact(id: &str) -> broadcast::Receiver<OpenArtifactEvent> {
    let mut map = event_hub().lock().unwrap();
    let tx = map.entry(id.to_string()).or_insert_with(|| {
        let (tx, _) = broadcast::channel(64);
        tx
    });
    tx.subscribe()
}

pub fn broadcast_artifact_event(id: &str, kind: &str, payload: Value) {
    let map = event_hub().lock().unwrap();
    if let Some(tx) = map.get(id) {
        let _ = tx.send(OpenArtifactEvent {
            kind: kind.to_string(),
            payload,
        });
    }
}

// ---------------------------------------------------------------------------
// Scoped frame token (HMAC-JWT) for iframe sub-resources (`/oa/<type>/<id>/project/*`)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
struct FrameTokenClaims {
    sub: String,
    aid: String,
    exp: i64,
    purpose: String,
}

fn sign_frame_token(secret: &str, user_id: &str, artifact_id: &str) -> Result<String, StatusCode> {
    let exp = chrono::Utc::now().timestamp() + 12 * 3600;
    let claims = FrameTokenClaims {
        sub: user_id.to_string(),
        aid: artifact_id.to_string(),
        exp,
        purpose: "oa_frame".to_string(),
    };
    jsonwebtoken::encode(
        &Header::new(Algorithm::HS256),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

fn verify_frame_token(secret: &str, token: &str, expected_aid: &str) -> Option<String> {
    let mut validation = Validation::new(Algorithm::HS256);
    validation.validate_exp = true;
    let data = jsonwebtoken::decode::<FrameTokenClaims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &validation,
    )
    .ok()?;
    if data.claims.purpose != "oa_frame" || data.claims.aid != expected_aid {
        return None;
    }
    Some(data.claims.sub)
}

fn extract_cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    for val in headers.get_all(header::COOKIE) {
        let Ok(raw) = val.to_str() else { continue };
        for pair in raw.split(';') {
            let Some((k, v)) = pair.trim().split_once('=') else {
                continue;
            };
            if k.trim() == name {
                return Some(v.trim());
            }
        }
    }
    None
}

// ---------------------------------------------------------------------------
// Authenticated management & editor API (`/api/open-artifacts/...`)
// ---------------------------------------------------------------------------

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/open-artifacts",
            // A canvas's screens come in one request, pictures inside them
            get(list_artifacts).post(create_artifact).layer(DefaultBodyLimit::max(MAX_PUBLISH_BYTES)),
        )
        .route("/api/open-artifacts/guides", get(list_guides))
        .route("/api/open-artifacts/guides/{artifact_type}", get(get_guide))
        .route(
            "/api/open-artifacts/{id}",
            get(get_artifact).patch(patch_artifact).delete(delete_artifact),
        )
        .route("/api/open-artifacts/{id}/frame-token", post(issue_frame_token))
        .route("/api/open-artifacts/{id}/files", get(list_files))
        .route(
            "/api/open-artifacts/{id}/file",
            get(read_file).put(write_file).delete(delete_file),
        )
        .route(
            "/api/open-artifacts/{id}/publish",
            post(publish_files).layer(DefaultBodyLimit::max(MAX_PUBLISH_BYTES)),
        )
        .route(
            "/api/open-artifacts/{id}/blobs",
            // The largest file, as base64
            post(upload_blob).layer(DefaultBodyLimit::max(MAX_BLOB_BYTES / 3 * 4 + 4)),
        )
        .route("/api/open-artifacts/{id}/blobs/{blob_id}", get(get_blob))
        .route("/api/open-artifacts/{id}/db/get", post(db_get_handler))
        .route("/api/open-artifacts/{id}/db/list", post(db_list_handler))
        .route("/api/open-artifacts/{id}/db/write", post(db_write_handler))
        .route(
            "/api/open-artifacts/{id}/comments",
            get(list_comments).post(create_comment),
        )
        .route(
            "/api/open-artifacts/{id}/comments/{cid}",
            patch(update_comment).delete(delete_comment),
        )
        .route(
            "/api/open-artifacts/{id}/comments/{cid}/reply",
            post(reply_comment),
        )
        .route("/api/open-artifacts/{id}/send-to-agent", post(send_to_agent))
        .route("/api/open-artifacts/{id}/history", get(list_history))
        .route("/api/open-artifacts/{id}/history/{rev}", get(get_history_rev))
        .route(
            "/api/open-artifacts/{id}/history/{rev}/restore",
            post(restore_history_rev),
        )
        .route("/api/open-artifacts/{id}/events", get(events_sse))
        .route("/ws/open-artifacts/{id}/events", get(events_ws))
}

#[derive(Deserialize, Default)]
struct ListQuery {
    space_id: Option<String>,
    artifact_type: Option<String>,
    terminal_id: Option<String>,
    bot_id: Option<String>,
    #[serde(default)]
    include_archived: bool,
}

async fn run_db<T, F>(pool: &crate::db::DbPool, f: F) -> Result<T, StatusCode>
where
    T: Send + 'static,
    F: FnOnce(&rusqlite::Connection) -> Result<T, StatusCode> + Send + 'static,
{
    let pool = pool.clone();
    tokio::task::spawn_blocking(move || {
        let conn = pool.get().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        f(&conn)
    })
    .await
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
}

async fn list_artifacts(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(q): Query<ListQuery>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let items = run_db(&state.db, move |conn| {
        if let Some(ref sid) = q.space_id {
            let owner_id = crate::db::space_members::effective_space_owner(conn, &user_id, Some(sid))
                .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
            return open_artifacts::list(
                conn,
                &owner_id,
                &ListFilter {
                    space_id: Some(sid.as_str()),
                    artifact_type: q.artifact_type.as_deref(),
                    terminal_id: q.terminal_id.as_deref(),
                    bot_id: q.bot_id.as_deref(),
                    include_archived: q.include_archived,
                },
            )
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR);
        }
        let mut out = open_artifacts::list(
            conn,
            &user_id,
            &ListFilter {
                space_id: None,
                artifact_type: q.artifact_type.as_deref(),
                terminal_id: q.terminal_id.as_deref(),
                bot_id: q.bot_id.as_deref(),
                include_archived: q.include_archived,
            },
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        let joined = crate::db::space_members::list_joined_space_owners(conn, &user_id)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        for (sid, owner_id) in joined {
            if owner_id == user_id {
                continue;
            }
            let extra = open_artifacts::list(
                conn,
                &owner_id,
                &ListFilter {
                    space_id: Some(sid.as_str()),
                    artifact_type: q.artifact_type.as_deref(),
                    terminal_id: q.terminal_id.as_deref(),
                    bot_id: q.bot_id.as_deref(),
                    include_archived: q.include_archived,
                },
            )
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
            out.extend(extra);
        }
        Ok(out)
    })
    .await?;
    Ok(Json(json!({ "artifacts": items })))
}

#[derive(Deserialize)]
struct CreateRequest {
    artifact_type: String,
    #[serde(default)]
    title: String,
    space_id: Option<String>,
    terminal_id: Option<String>,
    bot_id: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    project_group: String,
    #[serde(default)]
    pinned: bool,
    /// Optional map of relative file path -> UTF-8 text content overriding/extending the starter.
    files: Option<BTreeMap<String, String>>,
}

fn emit_open_artifact_changed(
    state: &AppState,
    owner_user_id: &str,
    artifact_id: &str,
    action: &str,
    space_id: Option<&str>,
) {
    state.manager.send_event(
        Some(owner_user_id.to_string()),
        offdesk_protocol::BrowserEvent::OpenArtifactChanged {
            artifact_id: artifact_id.to_string(),
            action: action.to_string(),
            space_id: space_id.map(ToOwned::to_owned),
        },
    );
}

async fn create_artifact(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<CreateRequest>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    if !is_valid_type(&req.artifact_type) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("Unsupported artifact_type '{}'", req.artifact_type) })),
        ));
    }
    let pool = state.db.clone();
    let user_id = auth.user_id;
    let initial: Option<BTreeMap<String, Vec<u8>>> = req.files.map(|m| {
        m.into_iter()
            .map(|(k, v)| (k, v.into_bytes()))
            .collect()
    });
    let row = tokio::task::spawn_blocking(move || {
        let conn = pool.get().map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Database unavailable" })),
            )
        })?;
        let effective_owner =
            crate::db::space_members::effective_space_owner(&conn, &user_id, req.space_id.as_deref())
                .map_err(|e| {
                    (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Json(json!({ "error": e.to_string() })),
                    )
                })?;
        open_artifacts::create_with_meta(
            &conn,
            &effective_owner,
            &req.artifact_type,
            &req.title,
            req.space_id.as_deref(),
            req.terminal_id.as_deref(),
            req.bot_id.as_deref(),
            &req.tags,
            &req.project_group,
            req.pinned,
            initial.as_ref(),
        )
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e.to_string() })),
            )
        })
    })
    .await
    .map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "Database task failed" })),
        )
    })??;
    emit_open_artifact_changed(
        &state,
        &row.user_id,
        &row.id,
        "created",
        row.space_id.as_deref(),
    );
    Ok((StatusCode::CREATED, Json(json!({ "artifact": row }))))
}

fn require_artifact_conn(
    conn: &rusqlite::Connection,
    user_id: &str,
    id: &str,
) -> Result<OpenArtifactRow, StatusCode> {
    let owner_id = crate::db::space_members::resolve_space_scoped_item_owner(
        conn,
        user_id,
        "open_artifacts",
        id,
    )
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
    .ok_or(StatusCode::NOT_FOUND)?;
    open_artifacts::get_for_user(conn, &owner_id, id)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .ok_or(StatusCode::NOT_FOUND)
}

fn user_display_name_conn(conn: &rusqlite::Connection, user_id: &str) -> String {
    conn.query_row(
        "SELECT display_name FROM users WHERE id = ?1",
        [user_id],
        |r| r.get::<_, String>(0),
    )
    .ok()
    .filter(|s| !s.trim().is_empty())
    .unwrap_or_else(|| "Owner".to_string())
}

async fn get_artifact(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let (row, files) = run_db(&state.db, move |conn| {
        let row = require_artifact_conn(conn, &user_id, &id)?;
        let files =
            open_artifacts::list_files(conn, &id).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        Ok((row, files))
    })
    .await?;
    Ok(Json(json!({ "artifact": row, "files": files })))
}

#[derive(Deserialize)]
struct PatchRequest {
    title: Option<String>,
    #[serde(default)]
    space_id: Option<Option<String>>,
    #[serde(default)]
    terminal_id: Option<Option<String>>,
    #[serde(default)]
    bot_id: Option<Option<String>>,
    archived: Option<bool>,
    #[serde(default)]
    tags: Option<Vec<String>>,
    #[serde(default)]
    project_group: Option<String>,
    #[serde(default)]
    pinned: Option<bool>,
}

async fn patch_artifact(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
    Json(req): Json<PatchRequest>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let updated = run_db(&state.db, move |conn| {
        let existing = require_artifact_conn(conn, &user_id, &id)?;
        open_artifacts::update_meta_full(
            conn,
            &existing.user_id,
            &id,
            req.title.as_deref(),
            req.space_id.as_ref().map(|o| o.as_deref()),
            req.terminal_id.as_ref().map(|o| o.as_deref()),
            req.bot_id.as_ref().map(|o| o.as_deref()),
            req.archived,
            req.tags.as_deref(),
            req.project_group.as_deref(),
            req.pinned,
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .ok_or(StatusCode::NOT_FOUND)
    })
    .await?;
    emit_open_artifact_changed(
        &state,
        &updated.user_id,
        &updated.id,
        "updated",
        updated.space_id.as_deref(),
    );
    Ok(Json(json!({ "artifact": updated })))
}

async fn delete_artifact(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let id_for_db = id.clone();
    let deleted_space = run_db(&state.db, move |conn| {
        let existing = open_artifacts::get_for_user(conn, &user_id, &id_for_db)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        let Some(row) = existing else {
            return Ok(None);
        };
        let ok = open_artifacts::delete(conn, &user_id, &id_for_db)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        Ok(if ok { Some(row) } else { None })
    })
    .await?;
    let Some(row) = deleted_space else {
        return Err(StatusCode::NOT_FOUND);
    };
    emit_open_artifact_changed(
        &state,
        &row.user_id,
        &row.id,
        "deleted",
        row.space_id.as_deref(),
    );
    Ok(Json(json!({ "ok": true })))
}

async fn issue_frame_token(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let uid_for_db = user_id.clone();
    let (row, display_name) = run_db(&state.db, move |conn| {
        let row = require_artifact_conn(conn, &uid_for_db, &id)?;
        let display_name = user_display_name_conn(conn, &uid_for_db);
        Ok((row, display_name))
    })
    .await?;
    let token = sign_frame_token(&state.jwt_secret, &user_id, &row.id)?;
    Ok(Json(json!({
        "token": token,
        "artifact": row,
        "actor": { "id": user_id, "name": display_name },
        "editor_url": format!("/oa/{}/{}/", row.artifact_type, row.id)
    })))
}

async fn list_files(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let files = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id)?;
        open_artifacts::list_files(conn, &id).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
    })
    .await?;
    Ok(Json(json!({ "files": files })))
}

#[derive(Deserialize)]
struct FilePathQuery {
    path: String,
}

async fn read_file(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
    Query(q): Query<FilePathQuery>,
) -> Result<Response, StatusCode> {
    let user_id = auth.user_id;
    let path = q.path;
    let path_for_db = path.clone();
    let (bytes, hash) = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id)?;
        open_artifacts::read_file(conn, &id, &path_for_db)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
            .ok_or(StatusCode::NOT_FOUND)
    })
    .await?;
    let mime = guess_mime(&path);
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(mime).unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")),
    );
    if let Ok(etag) = HeaderValue::from_str(&format!("\"{hash}\"")) {
        headers.insert(header::ETAG, etag);
    }
    if let Ok(hv) = HeaderValue::from_str(&hash) {
        headers.insert("x-oa-hash", hv);
    }
    Ok((StatusCode::OK, headers, bytes).into_response())
}

async fn write_file(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
    Query(q): Query<FilePathQuery>,
    body: Bytes,
) -> Result<Json<Value>, StatusCode> {
    let Some(norm) = normalize_rel_path(&q.path) else {
        return Err(StatusCode::BAD_REQUEST);
    };
    let user_id = auth.user_id;
    let id_for_db = id.clone();
    let norm_for_db = norm.clone();
    let (row, hash) = run_db(&state.db, move |conn| {
        let row = require_artifact_conn(conn, &user_id, &id_for_db)?;
        let hash = open_artifacts::write_file(conn, &id_for_db, &norm_for_db, &body)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
            .ok_or(StatusCode::BAD_REQUEST)?;
        Ok((row, hash))
    })
    .await?;
    broadcast_artifact_event(&id, "files", json!({ "changed": [norm] }));
    emit_open_artifact_changed(
        &state,
        &row.user_id,
        &row.id,
        "updated",
        row.space_id.as_deref(),
    );
    Ok(Json(json!({ "path": norm, "hash": hash })))
}

async fn delete_file(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
    Query(q): Query<FilePathQuery>,
) -> Result<Json<Value>, StatusCode> {
    let Some(norm) = normalize_rel_path(&q.path) else {
        return Err(StatusCode::BAD_REQUEST);
    };
    let user_id = auth.user_id;
    let id_for_db = id.clone();
    let norm_for_db = norm.clone();
    let (row, deleted) = run_db(&state.db, move |conn| {
        let row = require_artifact_conn(conn, &user_id, &id_for_db)?;
        let deleted = open_artifacts::delete_file(conn, &id_for_db, &norm_for_db)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        Ok((row, deleted))
    })
    .await?;
    if deleted {
        broadcast_artifact_event(&id, "files", json!({ "changed": [norm] }));
        emit_open_artifact_changed(
            &state,
            &row.user_id,
            &row.id,
            "updated",
            row.space_id.as_deref(),
        );
    }
    Ok(Json(json!({ "ok": true, "deleted": deleted })))
}

#[derive(Deserialize)]
struct PublishRequest {
    #[serde(default)]
    writes: BTreeMap<String, String>,
    #[serde(default)]
    deletes: Vec<String>,
    #[serde(default)]
    note: Option<String>,
    #[serde(default = "default_true")]
    record_history: bool,
}

fn default_true() -> bool {
    true
}

async fn publish_files(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
    Json(req): Json<PublishRequest>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let id_for_db = id.clone();
    let record_history = req.record_history;
    let writes: BTreeMap<String, Vec<u8>> = req
        .writes
        .into_iter()
        .map(|(k, v)| (k, v.into_bytes()))
        .collect();
    let deletes = req.deletes;
    let note = req.note;
    let (row, hashes) = run_db(&state.db, move |conn| {
        let row = require_artifact_conn(conn, &user_id, &id_for_db)?;
        let actor = user_display_name_conn(conn, &user_id);
        let hashes = open_artifacts::publish_batch(
            conn,
            &id_for_db,
            &writes,
            &deletes,
            &actor,
            note.as_deref(),
            record_history,
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        Ok((row, hashes))
    })
    .await?;
    let changed: Vec<String> = hashes.keys().cloned().collect();
    if !changed.is_empty() {
        broadcast_artifact_event(&id, "files", json!({ "changed": changed }));
        if record_history {
            broadcast_artifact_event(&id, "history", json!({ "changed": true }));
        }
        emit_open_artifact_changed(
            &state,
            &row.user_id,
            &row.id,
            "updated",
            row.space_id.as_deref(),
        );
    }
    Ok(Json(json!({ "hashes": hashes })))
}

// ---------------------------------------------------------------------------
// Authoring Guides API (`/api/open-artifacts/guides/{artifact_type}`)
// Strict file allowlist serving official SKILL.md + reference/*.{md,json,ts}.
// ---------------------------------------------------------------------------

fn resolve_guides_dir() -> Option<PathBuf> {
    let env_dir = std::env::var("OFFDESK_OPEN_ARTIFACTS_DIR")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(|s| PathBuf::from(s).join("guides"));
    let candidates = [
        env_dir,
        Some(PathBuf::from("/app/open-artifacts/guides")),
        Some(PathBuf::from("vendor/open-artifacts/dist/server/guides")),
        Some(PathBuf::from("vendor/open-artifacts/artifact-types")),
        Some(PathBuf::from("../../vendor/open-artifacts/artifact-types")),
    ];
    for cand in candidates.into_iter().flatten() {
        if cand.join("slides").join("SKILL.md").is_file() {
            return Some(cand);
        }
    }
    None
}

fn is_allowed_guide_ref_filename(name: &str) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.starts_with('.')
        || trimmed.bytes().any(|b| b == 0 || b < 0x20)
    {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    lower.ends_with(".md") || lower.ends_with(".json") || lower.ends_with(".d.ts")
}

fn list_guide_refs_for_type(guides_root: &FsPath, artifact_type: &str) -> Vec<String> {
    let ref_dir = guides_root.join(artifact_type).join("reference");
    let Ok(rd) = std::fs::read_dir(ref_dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = rd
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| is_allowed_guide_ref_filename(n))
        .collect();
    names.sort();
    names
}

#[derive(Deserialize, Default)]
struct GuideQuery {
    #[serde(rename = "ref")]
    reference: Option<String>,
}

async fn list_guides(_auth: AuthUser) -> Result<Json<Value>, StatusCode> {
    let Some(root) = resolve_guides_dir() else {
        return Ok(Json(json!({ "guides": [] })));
    };
    let mut guides = Vec::new();
    for t in open_artifacts::VALID_TYPES {
        if root.join(t).join("SKILL.md").is_file() {
            let refs = list_guide_refs_for_type(&root, t);
            guides.push(json!({
                "type": t,
                "references": refs,
            }));
        }
    }
    Ok(Json(json!({ "guides": guides })))
}

async fn get_guide(
    _auth: AuthUser,
    Path(artifact_type): Path<String>,
    Query(q): Query<GuideQuery>,
) -> Result<Json<Value>, StatusCode> {
    if !is_valid_type(&artifact_type) {
        return Err(StatusCode::NOT_FOUND);
    }
    let Some(root) = resolve_guides_dir() else {
        return Err(StatusCode::NOT_FOUND);
    };
    let refs = list_guide_refs_for_type(&root, &artifact_type);
    let (file_label, target_path) = match q.reference.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(ref_name) => {
            if !is_allowed_guide_ref_filename(ref_name) {
                return Err(StatusCode::BAD_REQUEST);
            }
            (
                format!("reference/{ref_name}"),
                root.join(&artifact_type).join("reference").join(ref_name),
            )
        }
        None => (
            "SKILL.md".to_string(),
            root.join(&artifact_type).join("SKILL.md"),
        ),
    };
    let content = tokio::fs::read_to_string(&target_path)
        .await
        .map_err(|_| StatusCode::NOT_FOUND)?;
    Ok(Json(json!({
        "type": artifact_type,
        "file": file_label,
        "content": content,
        "references": refs,
    })))
}

fn resolve_artifact_user(
    state: &AppState,
    auth: Result<AuthUser, AuthError>,
    frame_token: Option<&str>,
    artifact_id: &str,
) -> Result<String, StatusCode> {
    if let Ok(user) = auth {
        return Ok(user.user_id);
    }
    if let Some(tok) = frame_token {
        if let Some(uid) = verify_frame_token(&state.jwt_secret, tok, artifact_id) {
            return Ok(uid);
        }
    }
    Err(StatusCode::UNAUTHORIZED)
}

const MAX_BLOB_BYTES: usize = 25 * 1024 * 1024;
/// The files of one create or publish request, together.
const MAX_PUBLISH_BYTES: usize = 32 * 1024 * 1024;

#[derive(Deserialize, Default)]
struct UploadQuery {
    oa_t: Option<String>,
    /// The body is this file as base64: encrypted requests only carry text.
    base64_mime: Option<String>,
}

async fn upload_blob(
    State(state): State<AppState>,
    auth: Result<AuthUser, AuthError>,
    Path(id): Path<String>,
    Query(q): Query<UploadQuery>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, StatusCode> {
    let user_id = resolve_artifact_user(&state, auth, q.oa_t.as_deref(), &id)?;
    let (body, mime) = match q.base64_mime {
        Some(mime) => (
            Bytes::from(BASE64.decode(&body).map_err(|_| StatusCode::BAD_REQUEST)?),
            mime,
        ),
        None => {
            let mime = headers
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("application/octet-stream")
                .to_string();
            (body, mime)
        }
    };
    let body_len = body.len();
    let mime_for_db = mime.clone();
    let blob_id = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id)?;
        if body.is_empty() || body.len() > MAX_BLOB_BYTES {
            return Err(StatusCode::PAYLOAD_TOO_LARGE);
        }
        open_artifacts::put_blob(conn, &id, &mime_for_db, &body)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
    })
    .await?;
    Ok(Json(json!({
        "id": blob_id,
        "url": format!("./_blob/{blob_id}"),
        "size": body_len,
        "mime": mime
    })))
}

async fn get_blob(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((id, blob_id)): Path<(String, String)>,
) -> Result<Response, StatusCode> {
    let user_id = auth.user_id;
    let (mime, data) = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id)?;
        open_artifacts::get_blob(conn, &id, &blob_id)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
            .ok_or(StatusCode::NOT_FOUND)
    })
    .await?;
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(&mime).unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=31536000, immutable"),
    );
    Ok((StatusCode::OK, headers, data).into_response())
}

#[derive(Deserialize)]
struct DbGetRequest {
    path: String,
}

async fn db_get_handler(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
    Json(req): Json<DbGetRequest>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let path = req.path;
    let path_for_db = path.clone();
    let data = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id)?;
        open_artifacts::db_get(conn, &id, &path_for_db)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
    })
    .await?;
    Ok(Json(json!({ "path": path, "data": data })))
}

#[derive(Deserialize, Default)]
struct DbListRequest {
    prefix: Option<String>,
}

async fn db_list_handler(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
    Json(req): Json<DbListRequest>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let prefix = req.prefix;
    let entries = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id)?;
        open_artifacts::db_list(conn, &id, prefix.as_deref())
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
    })
    .await?;
    let docs: Vec<Value> = entries
        .into_iter()
        .map(|(path, data)| json!({ "path": path, "data": data }))
        .collect();
    Ok(Json(json!({ "documents": docs })))
}

#[derive(Deserialize)]
struct DbWriteRequest {
    writes: Vec<DbWriteOp>,
}

async fn db_write_handler(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
    Json(req): Json<DbWriteRequest>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let id_for_db = id.clone();
    let writes = req.writes;
    let changed = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id_for_db)?;
        open_artifacts::db_write(conn, &id_for_db, &writes)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
    })
    .await?;
    if !changed.is_empty() {
        broadcast_artifact_event(&id, "db", json!({ "paths": changed }));
    }
    Ok(Json(json!({ "ok": true, "paths": changed })))
}

async fn list_comments(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let threads = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id)?;
        open_artifacts::list_comments(conn, &id).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
    })
    .await?;
    Ok(Json(json!({ "threads": threads })))
}

#[derive(Deserialize)]
struct CreateCommentRequest {
    #[serde(default)]
    anchor: Value,
    text: String,
}

async fn create_comment(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
    Json(req): Json<CreateCommentRequest>,
) -> Result<(StatusCode, Json<Value>), StatusCode> {
    let user_id = auth.user_id;
    let id_for_db = id.clone();
    let (thread, threads) = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id_for_db)?;
        let name = user_display_name_conn(conn, &user_id);
        let thread = open_artifacts::create_comment(
            conn,
            &id_for_db,
            &req.anchor,
            &user_id,
            &name,
            &req.text,
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        let threads = open_artifacts::list_comments(conn, &id_for_db).unwrap_or_default();
        Ok((thread, threads))
    })
    .await?;
    broadcast_artifact_event(&id, "comments", json!({ "threads": threads }));
    Ok((StatusCode::CREATED, Json(json!({ "thread": thread }))))
}

#[derive(Deserialize)]
struct ReplyCommentRequest {
    text: String,
}

async fn reply_comment(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((id, cid)): Path<(String, String)>,
    Json(req): Json<ReplyCommentRequest>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let id_for_db = id.clone();
    let (thread, threads) = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id_for_db)?;
        let name = user_display_name_conn(conn, &user_id);
        let thread = open_artifacts::reply_comment(
            conn,
            &id_for_db,
            &cid,
            &user_id,
            &name,
            &req.text,
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .ok_or(StatusCode::NOT_FOUND)?;
        let threads = open_artifacts::list_comments(conn, &id_for_db).unwrap_or_default();
        Ok((thread, threads))
    })
    .await?;
    broadcast_artifact_event(&id, "comments", json!({ "threads": threads }));
    Ok(Json(json!({ "thread": thread })))
}

#[derive(Deserialize)]
struct UpdateCommentRequest {
    resolved: Option<bool>,
    anchor: Option<Value>,
    message_id: Option<String>,
    text: Option<String>,
}

async fn update_comment(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((id, cid)): Path<(String, String)>,
    Json(req): Json<UpdateCommentRequest>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let id_for_db = id.clone();
    let (thread, threads) = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id_for_db)?;
        let edit_msg = match (req.message_id.as_deref(), req.text.as_deref()) {
            (Some(mid), Some(txt)) => Some((mid, txt)),
            _ => None,
        };
        let thread = open_artifacts::update_comment(
            conn,
            &id_for_db,
            &cid,
            req.resolved,
            req.anchor.as_ref(),
            edit_msg,
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .ok_or(StatusCode::NOT_FOUND)?;
        let threads = open_artifacts::list_comments(conn, &id_for_db).unwrap_or_default();
        Ok((thread, threads))
    })
    .await?;
    broadcast_artifact_event(&id, "comments", json!({ "threads": threads }));
    Ok(Json(json!({ "thread": thread })))
}

async fn delete_comment(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((id, cid)): Path<(String, String)>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let id_for_db = id.clone();
    let threads = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id_for_db)?;
        let deleted = open_artifacts::delete_comment(conn, &id_for_db, &cid)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        if !deleted {
            return Err(StatusCode::NOT_FOUND);
        }
        Ok(open_artifacts::list_comments(conn, &id_for_db).unwrap_or_default())
    })
    .await?;
    broadcast_artifact_event(&id, "comments", json!({ "threads": threads }));
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct SendToAgentRequest {
    text: String,
    terminal_id: Option<String>,
    device_id: Option<String>,
}

async fn send_to_agent(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
    Json(req): Json<SendToAgentRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let user_id = auth.user_id;
    let uid_for_db = user_id.clone();
    let row = run_db(&state.db, move |conn| require_artifact_conn(conn, &uid_for_db, &id))
        .await
        .map_err(|s| (s, Json(json!({ "error": "Artifact not found" }))))?;
    let target_terminal = req
        .terminal_id
        .as_deref()
        .or(row.terminal_id.as_deref())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| {
            (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "No linked agent session for this artifact" })),
            )
        })?;
    let trimmed = req.text.trim();
    if trimmed.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Message text is empty" })),
        ));
    }
    let formatted = format!(
        "[Open Artifact: {} ({}) odk://open-artifact/{}] {}",
        row.title, row.artifact_type, row.id, trimmed
    );
    let safe_line: String = formatted
        .chars()
        .map(|c| if c == '\r' || c == '\n' { ' ' } else { c })
        .take(1900)
        .collect();
    state
        .manager
        .send_terminal_keys(
            &user_id,
            target_terminal,
            vec![AgentKey::Text(safe_line), AgentKey::Enter],
            req.device_id.as_deref(),
        )
        .await
        .map_err(|e| {
            (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": format!("Could not deliver to agent session: {e:?}") })),
            )
        })?;
    Ok(Json(json!({ "ok": true, "delivered": true, "terminal_id": target_terminal })))
}

async fn list_history(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let entries = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id)?;
        open_artifacts::list_history(conn, &id).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
    })
    .await?;
    Ok(Json(json!({ "entries": entries })))
}

async fn get_history_rev(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((id, rev)): Path<(String, i64)>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let files = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id)?;
        open_artifacts::get_history_files(conn, &id, rev)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
            .ok_or(StatusCode::NOT_FOUND)
    })
    .await?;
    Ok(Json(json!({ "rev": rev, "files": files })))
}

async fn restore_history_rev(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((id, rev)): Path<(String, i64)>,
) -> Result<Json<Value>, StatusCode> {
    let user_id = auth.user_id;
    let id_for_db = id.clone();
    let ok = run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id_for_db)?;
        let actor = user_display_name_conn(conn, &user_id);
        open_artifacts::restore_history_rev(conn, &id_for_db, rev, &actor)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
    })
    .await?;
    if !ok {
        return Err(StatusCode::NOT_FOUND);
    }
    broadcast_artifact_event(&id, "files", json!({ "restored": rev }));
    Ok(Json(json!({ "ok": true, "restored": rev })))
}

async fn events_sse(
    State(state): State<AppState>,
    auth: Result<AuthUser, AuthError>,
    Path(id): Path<String>,
    Query(q): Query<FrameQuery>,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, StatusCode> {
    let user_id = resolve_artifact_user(&state, auth, q.oa_t.as_deref(), &id)?;
    let id_for_db = id.clone();
    run_db(&state.db, move |conn| {
        let _ = require_artifact_conn(conn, &user_id, &id_for_db)?;
        Ok(())
    })
    .await?;
    let rx = subscribe_artifact(&id);
    let initial = futures::stream::once(async { Ok(Event::default().event("ready").data("{}")) });
    let updates = futures::stream::unfold(rx, |mut rx| async move {
        loop {
            match rx.recv().await {
                Ok(ev) => {
                    let data = serde_json::to_string(&ev.payload).unwrap_or_else(|_| "{}".into());
                    return Some((Ok(Event::default().event(ev.kind).data(data)), rx));
                }
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    return Some((
                        Ok(Event::default().event("files").data("{\"resync\":true}")),
                        rx,
                    ));
                }
                Err(broadcast::error::RecvError::Closed) => return None,
            }
        }
    });
    let stream = futures::StreamExt::chain(initial, updates);
    Ok(Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(20))))
}

/// The same events over a WebSocket, which the encrypted transport can carry.
async fn events_ws(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let user_id = params
        .get("token")
        .and_then(|t| crate::auth::verify_bearer_token(t, &state.db, &state.jwt_secret).ok());
    let Some(user_id) = user_id else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let id_for_db = id.clone();
    let allowed = run_db(&state.db, move |conn| {
        require_artifact_conn(conn, &user_id, &id_for_db).map(|_| ())
    })
    .await;
    if let Err(status) = allowed {
        return status.into_response();
    }
    let rx = subscribe_artifact(&id);
    ws.on_upgrade(move |socket| send_events(socket, rx))
}

async fn send_events(mut socket: WebSocket, mut rx: broadcast::Receiver<OpenArtifactEvent>) {
    loop {
        let event = tokio::select! {
            event = rx.recv() => match event {
                Ok(event) => event,
                Err(broadcast::error::RecvError::Lagged(_)) => OpenArtifactEvent {
                    kind: "files".into(),
                    payload: json!({ "resync": true }),
                },
                Err(broadcast::error::RecvError::Closed) => return,
            },
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => return,
                Some(Ok(_)) => continue,
            },
        };
        let Ok(text) = serde_json::to_string(&event) else {
            continue;
        };
        if socket.send(Message::Text(text.into())).await.is_err() {
            return;
        }
    }
}

// ---------------------------------------------------------------------------
// Editor static bundle + scoped-cookie artifact asset serving (`/oa/*`, `/oa-assets/*`)
// ---------------------------------------------------------------------------

#[derive(Clone)]
struct AssetsState {
    hub: AppState,
    assets_dir: PathBuf,
}

pub fn assets_router(hub: AppState, assets_dir: PathBuf) -> Router {
    let st = AssetsState { hub, assets_dir };
    Router::new()
        .route(
            "/oa-assets/{*path}",
            get(serve_shared_asset).options(preflight_shared_asset),
        )
        .route("/oa/{artifact_type}/{id}", get(redirect_oa_slash))
        .route("/oa/{artifact_type}/{id}/", get(serve_oa_index))
        .route("/oa/{artifact_type}/{id}/{*rel}", get(serve_oa_subpath))
        .with_state(st)
}

#[derive(Deserialize, Default)]
struct FrameQuery {
    oa_t: Option<String>,
}

async fn redirect_oa_slash(
    Path((artifact_type, id)): Path<(String, String)>,
    uri: axum::http::Uri,
) -> Response {
    let qs = uri
        .query()
        .map(|q| format!("?{q}"))
        .unwrap_or_default();
    let loc = format!("/oa/{artifact_type}/{id}/{qs}");
    (
        StatusCode::PERMANENT_REDIRECT,
        [(header::LOCATION, HeaderValue::from_str(&loc).unwrap_or_else(|_| HeaderValue::from_static("/")))],
    )
        .into_response()
}

fn check_frame_auth(
    st: &AssetsState,
    headers: &HeaderMap,
    query: &FrameQuery,
    id: &str,
) -> Option<(String, Option<String>)> {
    if let Some(tok) = query.oa_t.as_deref() {
        if let Some(uid) = verify_frame_token(&st.hub.jwt_secret, tok, id) {
            return Some((uid, Some(tok.to_string())));
        }
    }
    let cookie_name = format!("oa_frame_{id}");
    if let Some(tok) = extract_cookie(headers, &cookie_name) {
        if let Some(uid) = verify_frame_token(&st.hub.jwt_secret, tok, id) {
            return Some((uid, None));
        }
    }
    None
}

fn is_https_request(headers: &HeaderMap) -> bool {
    headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(',').next().unwrap_or("").trim().eq_ignore_ascii_case("https"))
        .unwrap_or(false)
}

fn cookie_header_for(
    artifact_type: &str,
    id: &str,
    tok: &str,
    https: bool,
) -> Option<HeaderValue> {
    let attrs = if https {
        "HttpOnly; SameSite=None; Secure; Partitioned"
    } else {
        "HttpOnly; SameSite=Lax"
    };
    HeaderValue::from_str(&format!(
        "oa_frame_{id}={tok}; {attrs}; Path=/oa/{artifact_type}/{id}/; Max-Age=43200"
    ))
    .ok()
}

fn attach_shared_asset_cors(headers: &mut HeaderMap) {
    headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, HEAD, OPTIONS"),
    );
    headers.insert(
        header::HeaderName::from_static("cross-origin-resource-policy"),
        HeaderValue::from_static("cross-origin"),
    );
}

async fn preflight_shared_asset() -> Response {
    let mut headers = HeaderMap::new();
    attach_shared_asset_cors(&mut headers);
    (StatusCode::NO_CONTENT, headers).into_response()
}

async fn serve_shared_asset(
    State(st): State<AssetsState>,
    Path(rel): Path<String>,
) -> Response {
    let Some(norm) = normalize_rel_path(&rel) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let full = st.assets_dir.join(&norm);
    let mut resp = serve_disk_file(&full, &norm, true).await;
    if resp.status().is_success() {
        attach_shared_asset_cors(resp.headers_mut());
    }
    resp
}

async fn serve_oa_index(
    State(st): State<AssetsState>,
    Path((artifact_type, id)): Path<(String, String)>,
    Query(q): Query<FrameQuery>,
    headers: HeaderMap,
) -> Response {
    if !is_valid_type(&artifact_type) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let auth_info = check_frame_auth(&st, &headers, &q, &id);
    let mut resp = if artifact_type == "page" {
        let Some((uid, _)) = &auth_info else {
            return StatusCode::UNAUTHORIZED.into_response();
        };
        let uid = uid.clone();
        let id_for_db = id.clone();
        let page_res = run_db(&st.hub.db, move |conn| {
            let row = require_artifact_conn(conn, &uid, &id_for_db)?;
            if row.artifact_type != "page" {
                return Err(StatusCode::NOT_FOUND);
            }
            match open_artifacts::read_file(conn, &id_for_db, "project/index.html") {
                Ok(Some((bytes, _))) => Ok(bytes),
                _ => Err(StatusCode::NOT_FOUND),
            }
        })
        .await;
        match page_res {
            Ok(bytes) => {
                let html = inject_private_page_offdesk_bridge(&bytes);
                (
                    StatusCode::OK,
                    [(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8"))],
                    html,
                )
                    .into_response()
            }
            Err(status) => status.into_response(),
        }
    } else {
        let index_path = st.assets_dir.join("editors").join(&artifact_type).join("index.html");
        serve_disk_file(&index_path, "index.html", false).await
    };

    if let Some((_, Some(tok))) = auth_info {
        if let Some(hv) = cookie_header_for(&artifact_type, &id, &tok, is_https_request(&headers)) {
            resp.headers_mut().append(header::SET_COOKIE, hv);
        }
    }
    resp
}

async fn serve_oa_subpath(
    State(st): State<AssetsState>,
    Path((artifact_type, id, rel)): Path<(String, String, String)>,
    Query(q): Query<FrameQuery>,
    headers: HeaderMap,
) -> Response {
    if !is_valid_type(&artifact_type) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(norm) = normalize_rel_path(&rel) else {
        return StatusCode::BAD_REQUEST.into_response();
    };

    // Shared board runtime (`support.js`)
    if norm == "support.js" || norm.ends_with("/support.js") {
        let full = st.assets_dir.join("support.js");
        return serve_disk_file(&full, "support.js", true).await;
    }

    // Artifact binary blobs (`_blob/<hex>`)
    if let Some(blob_id) = norm.strip_prefix("_blob/") {
        let Some((uid, _)) = check_frame_auth(&st, &headers, &q, &id) else {
            return StatusCode::UNAUTHORIZED.into_response();
        };
        let blob_id = blob_id.to_string();
        let res = run_db(&st.hub.db, move |conn| {
            let _ = require_artifact_conn(conn, &uid, &id)?;
            match open_artifacts::get_blob(conn, &id, &blob_id) {
                Ok(Some(blob)) => Ok(blob),
                _ => Err(StatusCode::NOT_FOUND),
            }
        })
        .await;
        return match res {
            Ok((mime, data)) => (
                StatusCode::OK,
                [
                    (
                        header::CONTENT_TYPE,
                        HeaderValue::from_str(&mime)
                            .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")),
                    ),
                    (
                        header::CACHE_CONTROL,
                        HeaderValue::from_static("public, max-age=31536000, immutable"),
                    ),
                ],
                data,
            )
                .into_response(),
            Err(status) => status.into_response(),
        };
    }

    // Artifact project files (`project/*`)
    if norm.starts_with("project/") {
        let Some((uid, _)) = check_frame_auth(&st, &headers, &q, &id) else {
            return StatusCode::UNAUTHORIZED.into_response();
        };
        let norm_for_db = norm.clone();
        let res = run_db(&st.hub.db, move |conn| {
            let _ = require_artifact_conn(conn, &uid, &id)?;
            match open_artifacts::read_file(conn, &id, &norm_for_db) {
                Ok(Some((bytes, _))) => Ok(bytes),
                _ => Err(StatusCode::NOT_FOUND),
            }
        })
        .await;
        return match res {
            Ok(bytes) => (
                StatusCode::OK,
                [(
                    header::CONTENT_TYPE,
                    HeaderValue::from_str(guess_mime(&norm))
                        .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")),
                )],
                bytes,
            )
                .into_response(),
            Err(status) => status.into_response(),
        };
    }

    // Static editor assets (`assets/*`, `locales/*`, `models/*`, etc.)
    let editor_file = st.assets_dir.join("editors").join(&artifact_type).join(&norm);
    serve_disk_file(&editor_file, &norm, norm.starts_with("assets/")).await
}

async fn serve_disk_file(path: &FsPath, name_for_mime: &str, immutable: bool) -> Response {
    match tokio::fs::read(path).await {
        Ok(bytes) => {
            let mut headers = HeaderMap::new();
            let mime = guess_mime(name_for_mime);
            headers.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_str(mime)
                    .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")),
            );
            headers.insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static(if immutable {
                    "public, max-age=31536000, immutable"
                } else {
                    "no-cache"
                }),
            );
            (StatusCode::OK, headers, bytes).into_response()
        }
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

fn guess_mime(path: &str) -> &'static str {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".html") || lower.ends_with(".htm") {
        "text/html; charset=utf-8"
    } else if lower.ends_with(".js") || lower.ends_with(".mjs") {
        "application/javascript; charset=utf-8"
    } else if lower.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if lower.ends_with(".json") || lower.ends_with(".jsonl") {
        "application/json; charset=utf-8"
    } else if lower.ends_with(".wasm") {
        "application/wasm"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".woff2") {
        "font/woff2"
    } else if lower.ends_with(".woff") {
        "font/woff"
    } else if lower.ends_with(".ttf") {
        "font/ttf"
    } else if lower.ends_with(".mp3") {
        "audio/mpeg"
    } else if lower.ends_with(".wav") {
        "audio/wav"
    } else if lower.ends_with(".mp4") {
        "video/mp4"
    } else if lower.ends_with(".md") || lower.ends_with(".txt") || lower.ends_with(".csv") {
        "text/plain; charset=utf-8"
    } else {
        "application/octet-stream"
    }
}

const PRIVATE_PAGE_OFFDESK_BRIDGE_SCRIPT: &str = r#"<script>(function(){if(window.offdesk)return;function post(action,text){try{if(window.parent&&window.parent!==window){window.parent.postMessage({__offdesk_oa_page_bridge:true,action:action,text:String(text==null?'':text)},'*');}}catch(_){}}window.offdesk={sendPrompt:function(t){post('sendPrompt',t);},notify:function(t){post('notify',t);}};})();</script>"#;

/// Inject the private-only `window.offdesk` bridge into authenticated Open Artifact `page`
/// HTML documents so interactive buttons can call `window.offdesk.sendPrompt(...)` / `notify(...)`
/// identically to legacy `#artifact` HTML frames. Never used for public `/s/` viewers.
fn inject_private_page_offdesk_bridge(bytes: &[u8]) -> Vec<u8> {
    let Ok(html) = std::str::from_utf8(bytes) else {
        return bytes.to_vec();
    };
    if html.contains("__offdesk_oa_page_bridge") {
        return bytes.to_vec();
    }
    let lower = html.to_ascii_lowercase();
    if let Some(pos) = lower.find("</head>") {
        let mut out = String::with_capacity(html.len() + PRIVATE_PAGE_OFFDESK_BRIDGE_SCRIPT.len());
        out.push_str(&html[..pos]);
        out.push_str(PRIVATE_PAGE_OFFDESK_BRIDGE_SCRIPT);
        out.push_str(&html[pos..]);
        return out.into_bytes();
    }
    if let Some(pos) = lower.find("</body>") {
        let mut out = String::with_capacity(html.len() + PRIVATE_PAGE_OFFDESK_BRIDGE_SCRIPT.len());
        out.push_str(&html[..pos]);
        out.push_str(PRIVATE_PAGE_OFFDESK_BRIDGE_SCRIPT);
        out.push_str(&html[pos..]);
        return out.into_bytes();
    }
    let mut out = String::with_capacity(html.len() + PRIVATE_PAGE_OFFDESK_BRIDGE_SCRIPT.len());
    out.push_str(PRIVATE_PAGE_OFFDESK_BRIDGE_SCRIPT);
    out.push_str(html);
    out.into_bytes()
}

pub fn resolve_assets_dir(explicit: Option<&str>, static_dir: Option<&str>) -> PathBuf {
    if let Some(dir) = explicit.filter(|s| !s.trim().is_empty()) {
        return PathBuf::from(dir);
    }
    let candidates = [
        static_dir.map(|s| PathBuf::from(s).join("open-artifacts")),
        Some(PathBuf::from("/app/open-artifacts")),
        Some(PathBuf::from("vendor/open-artifacts/dist/server")),
    ];
    for cand in candidates.into_iter().flatten() {
        if cand.join("editors").is_dir() {
            return cand;
        }
    }
    PathBuf::from("vendor/open-artifacts/dist/server")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_asset_cors_headers_allow_tauri_and_web_origins() {
        let mut headers = HeaderMap::new();
        attach_shared_asset_cors(&mut headers);
        assert_eq!(
            headers.get(header::ACCESS_CONTROL_ALLOW_ORIGIN).and_then(|v| v.to_str().ok()),
            Some("*")
        );
        assert_eq!(
            headers
                .get("cross-origin-resource-policy")
                .and_then(|v| v.to_str().ok()),
            Some("cross-origin")
        );
    }

    #[test]
    fn frame_token_is_scoped_to_specific_artifact() {
        let secret = "test-secret-key";
        let tok = sign_frame_token(secret, "user_1", "oa_target").expect("sign");
        assert_eq!(
            verify_frame_token(secret, &tok, "oa_target").as_deref(),
            Some("user_1")
        );
        assert_eq!(verify_frame_token(secret, &tok, "oa_other"), None);
    }

    #[test]
    fn frame_cookie_uses_cross_site_partitioned_attributes_over_https() {
        let https = cookie_header_for("sheets", "oa_1", "tok", true)
            .expect("https cookie")
            .to_str()
            .unwrap()
            .to_string();
        assert!(https.contains("SameSite=None; Secure; Partitioned"));
        let http = cookie_header_for("sheets", "oa_1", "tok", false)
            .expect("http cookie")
            .to_str()
            .unwrap()
            .to_string();
        assert!(http.contains("SameSite=Lax"));
        assert!(!http.contains("Secure"));
    }

    #[test]
    fn guide_ref_filename_allowlist_blocks_traversal_and_unknown_exts() {
        assert!(is_allowed_guide_ref_filename("format.md"));
        assert!(is_allowed_guide_ref_filename("example.json"));
        assert!(is_allowed_guide_ref_filename("capabilities.d.ts"));
        assert!(!is_allowed_guide_ref_filename("../SKILL.md"));
        assert!(!is_allowed_guide_ref_filename("sub/format.md"));
        assert!(!is_allowed_guide_ref_filename(".hidden.md"));
        assert!(!is_allowed_guide_ref_filename("script.sh"));
        assert!(!is_allowed_guide_ref_filename(""));
    }

    #[test]
    fn private_page_bridge_injection_is_idempotent_and_safe() {
        let raw = b"<!doctype html><html><head><title>Demo</title></head><body><h1>Hi</h1></body></html>";
        let injected = String::from_utf8(inject_private_page_offdesk_bridge(raw)).unwrap();
        assert!(injected.contains("__offdesk_oa_page_bridge"));
        assert!(injected.contains("window.offdesk="));
        assert!(injected.find("__offdesk_oa_page_bridge") < injected.find("</head>"));
        // Calling a second time is a strict no-op.
        let again = String::from_utf8(inject_private_page_offdesk_bridge(injected.as_bytes())).unwrap();
        assert_eq!(again, injected);
    }
}
