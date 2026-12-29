//! `/api/cloud-cache`: the person's kept copy of what the apps last read from Cloud
//! (see `db::cloud_cache`). The Hub neither reads nor checks what is in it.

use axum::{
    extract::{DefaultBodyLimit, State},
    http::StatusCode,
    response::Json,
    routing::get,
    Router,
};
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::db;
use crate::db::cloud_cache::CloudCacheEntry;
use crate::AppState;

/// A list of a few hundred tasks with their notes; well above what one has been seen to take
const MAX_BODY_BYTES: usize = 16 * 1024 * 1024;

type ApiError = (StatusCode, Json<serde_json::Value>);

fn db_error(e: impl std::fmt::Display) -> ApiError {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(serde_json::json!({"error": format!("DB error: {e}")})),
    )
}

#[derive(Serialize)]
struct CacheResponse {
    entries: Vec<CloudCacheEntry>,
}

#[derive(Deserialize)]
struct PutEntry {
    key: String,
    #[serde(default)]
    etag: String,
    body: String,
}

#[derive(Deserialize)]
struct PutRequest {
    #[serde(default)]
    entries: Vec<PutEntry>,
    /// Keys no longer kept (a list the person left)
    #[serde(default)]
    remove: Vec<String>,
}

async fn get_cache(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<CacheResponse>, ApiError> {
    let conn = state.db.get().map_err(db_error)?;
    let entries = db::cloud_cache::list(&conn, &auth_user.user_id).map_err(db_error)?;
    Ok(Json(CacheResponse { entries }))
}

async fn put_cache(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<PutRequest>,
) -> Result<StatusCode, ApiError> {
    let conn = state.db.get().map_err(db_error)?;
    for entry in &req.entries {
        if entry.key.is_empty() || entry.key.len() > 512 {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "key must be 1 to 512 bytes"})),
            ));
        }
        db::cloud_cache::put(
            &conn,
            &auth_user.user_id,
            &entry.key,
            &entry.etag,
            &entry.body,
        )
        .map_err(db_error)?;
    }
    for key in &req.remove {
        db::cloud_cache::remove(&conn, &auth_user.user_id, key).map_err(db_error)?;
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn clear_cache(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<StatusCode, ApiError> {
    let conn = state.db.get().map_err(db_error)?;
    db::cloud_cache::clear(&conn, &auth_user.user_id).map_err(db_error)?;
    Ok(StatusCode::NO_CONTENT)
}

pub fn router() -> Router<AppState> {
    Router::new().route(
        "/api/cloud-cache",
        get(get_cache)
            .put(put_cache)
            .delete(clear_cache)
            .layer(DefaultBodyLimit::max(MAX_BODY_BYTES)),
    )
}
