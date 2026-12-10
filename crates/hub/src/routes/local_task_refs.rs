use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::Json,
    routing::{get, post},
    Router,
};
use offdesk_protocol::LocalTaskRefRecord;
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::db;
use crate::AppState;

type ApiError = (StatusCode, Json<serde_json::Value>);

fn internal_error(e: impl std::fmt::Display) -> ApiError {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(serde_json::json!({ "error": format!("DB error: {e}") })),
    )
}

fn bad_request(msg: &str) -> ApiError {
    (
        StatusCode::BAD_REQUEST,
        Json(serde_json::json!({ "error": msg })),
    )
}

#[derive(Deserialize)]
struct AssignLocalTaskRefRequest {
    session_id: String,
    #[serde(default)]
    title: Option<String>,
}

#[derive(Deserialize)]
struct PromoteLocalTaskRefRequest {
    cloud_ref: String,
    cloud_list_id: String,
}

async fn list_local_task_refs(
    State(state): State<AppState>,
    _auth_user: AuthUser,
) -> Result<Json<Vec<LocalTaskRefRecord>>, ApiError> {
    let conn = state.db.get().map_err(internal_error)?;
    let records = db::local_task_refs::list_local_task_refs(&conn).map_err(internal_error)?;
    Ok(Json(records))
}

async fn assign_local_task_ref(
    State(state): State<AppState>,
    _auth_user: AuthUser,
    Json(req): Json<AssignLocalTaskRefRequest>,
) -> Result<Json<LocalTaskRefRecord>, ApiError> {
    let session_id = req.session_id.trim();
    if session_id.is_empty() {
        return Err(bad_request("session_id must not be empty"));
    }
    let conn = state.db.get().map_err(internal_error)?;
    let record = db::local_task_refs::assign_or_get_local_task_ref(
        &conn,
        session_id,
        req.title.as_deref(),
    )
    .map_err(internal_error)?;
    Ok(Json(record))
}

async fn promote_local_task_ref(
    State(state): State<AppState>,
    _auth_user: AuthUser,
    Path(local_ref): Path<String>,
    Json(req): Json<PromoteLocalTaskRefRequest>,
) -> Result<Json<LocalTaskRefRecord>, ApiError> {
    let local_ref = local_ref.trim();
    let cloud_ref = req.cloud_ref.trim();
    let cloud_list_id = req.cloud_list_id.trim();
    if local_ref.is_empty() || cloud_ref.is_empty() || cloud_list_id.is_empty() {
        return Err(bad_request(
            "local_ref, cloud_ref, and cloud_list_id must not be empty",
        ));
    }
    let conn = state.db.get().map_err(internal_error)?;
    let promoted =
        db::local_task_refs::promote_local_task_ref(&conn, local_ref, cloud_ref, cloud_list_id)
            .map_err(internal_error)?;
    match promoted {
        Some(record) => Ok(Json(record)),
        None => Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": format!("Local task ref not found: {local_ref}") })),
        )),
    }
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/local-task-refs", get(list_local_task_refs))
        .route("/api/local-task-refs/assign", post(assign_local_task_ref))
        .route(
            "/api/local-task-refs/{local_ref}/promote",
            post(promote_local_task_ref),
        )
}
