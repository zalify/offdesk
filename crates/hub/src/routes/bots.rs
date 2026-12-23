use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::Json,
    routing::{get, patch},
    Router,
};
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::db::agent_sessions::{self, row_to_info};
use crate::db::bot_items::{
    self, is_valid_item_status, BotItemPatch, BotItemRow, BotProfile, BotProfilePatch, NewBotItem,
    VALID_ITEM_STATUSES,
};
use crate::AppState;

type ApiErr = (StatusCode, Json<serde_json::Value>);

fn err_resp(status: StatusCode, msg: impl Into<String>) -> ApiErr {
    (status, Json(serde_json::json!({ "error": msg.into() })))
}

fn db_err(e: impl std::fmt::Display) -> ApiErr {
    err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}"))
}

async fn db_blocking<T, F>(state: &AppState, f: F) -> Result<T, ApiErr>
where
    T: Send + 'static,
    F: FnOnce(&rusqlite::Connection) -> Result<T, ApiErr> + Send + 'static,
{
    let pool = state.db.clone();
    tokio::task::spawn_blocking(move || {
        let conn = pool.get().map_err(db_err)?;
        f(&conn)
    })
    .await
    .map_err(|e| db_err(format!("blocking task failed: {e}")))?
}

#[derive(Serialize)]
struct DocResponse {
    session_id: String,
    content: String,
}

#[derive(Deserialize)]
struct PutSoulRequest {
    content: String,
}

#[derive(Deserialize)]
struct PutMemoryRequest {
    content: String,
    #[serde(default)]
    append: bool,
}

#[derive(Deserialize)]
struct PatchProfileRequest {
    #[serde(default)]
    handle: Option<Option<String>>,
    #[serde(default)]
    space_id: Option<Option<String>>,
    #[serde(default)]
    persistent: Option<bool>,
}

#[derive(Deserialize)]
struct ListBotItemsQuery {
    status: Option<String>,
}

#[derive(Deserialize)]
struct ListAllBotItemsQuery {
    status: Option<String>,
    space_id: Option<String>,
}

#[derive(Deserialize)]
struct CreateBotItemRequest {
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    space_id: Option<String>,
    #[serde(default)]
    metadata_json: Option<String>,
    #[serde(default)]
    draft_id: Option<String>,
    #[serde(default)]
    todo_id: Option<String>,
}

#[derive(Deserialize)]
struct UpdateBotItemRequest {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    space_id: Option<Option<String>>,
    #[serde(default)]
    metadata_json: Option<String>,
    #[serde(default)]
    draft_id: Option<Option<String>>,
    #[serde(default)]
    todo_id: Option<Option<String>>,
}

async fn get_profile(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
) -> Result<Json<BotProfile>, ApiErr> {
    let user_id = auth_user.user_id;
    let profile = db_blocking(&state, move |conn| {
        bot_items::get_bot_profile(conn, &user_id, &session_id)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot session not found"))
    })
    .await?;
    Ok(Json(profile))
}

async fn patch_profile(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Json(req): Json<PatchProfileRequest>,
) -> Result<Json<BotProfile>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let (profile, updated_info) = db_blocking(&state, move |conn| {
        let handle_patch = req.handle.as_ref().map(|opt| opt.as_deref());
        let space_patch = req.space_id.as_ref().map(|opt| opt.as_deref());

        let profile = bot_items::update_bot_profile(
            conn,
            &user_id,
            &session_id,
            BotProfilePatch {
                handle: handle_patch,
                space_id: space_patch,
                persistent: req.persistent,
            },
        )
        .map_err(db_err)?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot session not found"))?;

        let updated_info = agent_sessions::find_session(conn, &session_id)
            .ok()
            .flatten()
            .map(|row| row_to_info(&row));

        Ok((profile, updated_info))
    })
    .await?;

    if let Some(info) = updated_info {
        state
            .manager
            .publish_agent_session_updated(&auth_user.user_id, info);
    }

    Ok(Json(profile))
}

async fn get_soul(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
) -> Result<Json<DocResponse>, ApiErr> {
    let user_id = auth_user.user_id;
    let resp = db_blocking(&state, move |conn| {
        let content = bot_items::get_bot_soul(conn, &user_id, &session_id)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot session not found"))?;
        Ok(DocResponse {
            session_id,
            content,
        })
    })
    .await?;
    Ok(Json(resp))
}

async fn put_soul(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Json(req): Json<PutSoulRequest>,
) -> Result<Json<DocResponse>, ApiErr> {
    let user_id = auth_user.user_id;
    let resp = db_blocking(&state, move |conn| {
        let updated = bot_items::set_bot_soul(conn, &user_id, &session_id, &req.content)
            .map_err(db_err)?;
        if !updated {
            return Err(err_resp(StatusCode::NOT_FOUND, "Bot session not found"));
        }
        Ok(DocResponse {
            session_id,
            content: req.content,
        })
    })
    .await?;
    Ok(Json(resp))
}

async fn get_memory(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
) -> Result<Json<DocResponse>, ApiErr> {
    let user_id = auth_user.user_id;
    let resp = db_blocking(&state, move |conn| {
        let content = bot_items::get_bot_memory(conn, &user_id, &session_id)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot session not found"))?;
        Ok(DocResponse {
            session_id,
            content,
        })
    })
    .await?;
    Ok(Json(resp))
}

async fn put_memory(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Json(req): Json<PutMemoryRequest>,
) -> Result<Json<DocResponse>, ApiErr> {
    let user_id = auth_user.user_id;
    let resp = db_blocking(&state, move |conn| {
        let final_content = if req.append {
            let existing = bot_items::get_bot_memory(conn, &user_id, &session_id)
                .map_err(db_err)?
                .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot session not found"))?;
            if existing.trim().is_empty() {
                req.content
            } else if existing.ends_with('\n') {
                format!("{existing}{}", req.content)
            } else {
                format!("{existing}\n{}", req.content)
            }
        } else {
            req.content
        };
        let updated =
            bot_items::set_bot_memory(conn, &user_id, &session_id, &final_content)
                .map_err(db_err)?;
        if !updated {
            return Err(err_resp(StatusCode::NOT_FOUND, "Bot session not found"));
        }
        Ok(DocResponse {
            session_id,
            content: final_content,
        })
    })
    .await?;
    Ok(Json(resp))
}

async fn list_bot_items(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Query(q): Query<ListBotItemsQuery>,
) -> Result<Json<Vec<BotItemRow>>, ApiErr> {
    let user_id = auth_user.user_id;
    let items = db_blocking(&state, move |conn| {
        // Verify caller owns the bot session
        let exists = bot_items::get_bot_profile(conn, &user_id, &session_id)
            .map_err(db_err)?
            .is_some();
        if !exists {
            return Err(err_resp(StatusCode::NOT_FOUND, "Bot session not found"));
        }
        if let Some(ref st) = q.status {
            if !st.trim().is_empty() && !is_valid_item_status(st.trim()) {
                return Err(err_resp(
                    StatusCode::BAD_REQUEST,
                    format!(
                        "Invalid status '{st}'. Expected one of: {}",
                        VALID_ITEM_STATUSES.join(", ")
                    ),
                ));
            }
        }
        bot_items::list_items_for_bot(conn, &user_id, &session_id, q.status.as_deref())
            .map_err(db_err)
    })
    .await?;
    Ok(Json(items))
}

async fn create_bot_item(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Json(req): Json<CreateBotItemRequest>,
) -> Result<(StatusCode, Json<BotItemRow>), ApiErr> {
    if req.title.trim().is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "title must not be empty"));
    }
    let status = req
        .status
        .as_deref()
        .map(str::trim)
        .unwrap_or("open")
        .to_string();
    if !is_valid_item_status(&status) {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            format!(
                "Invalid status '{status}'. Expected one of: {}",
                VALID_ITEM_STATUSES.join(", ")
            ),
        ));
    }

    let user_id = auth_user.user_id;
    let item = db_blocking(&state, move |conn| {
        let profile = bot_items::get_bot_profile(conn, &user_id, &session_id)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot session not found"))?;

        let space_id = req.space_id.as_deref().or(profile.space_id.as_deref());
        bot_items::create_item(
            conn,
            NewBotItem {
                user_id: &user_id,
                space_id,
                bot_session_id: &session_id,
                kind: req.kind.as_deref().unwrap_or("task"),
                title: &req.title,
                body: &req.body,
                status: &status,
                metadata_json: req.metadata_json.as_deref().unwrap_or("{}"),
                draft_id: req.draft_id.as_deref(),
                todo_id: req.todo_id.as_deref(),
            },
        )
        .map_err(db_err)
    })
    .await?;

    Ok((StatusCode::CREATED, Json(item)))
}

async fn list_all_bot_items(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(q): Query<ListAllBotItemsQuery>,
) -> Result<Json<Vec<BotItemRow>>, ApiErr> {
    if let Some(ref st) = q.status {
        if !st.trim().is_empty() && !is_valid_item_status(st.trim()) {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                format!(
                    "Invalid status '{st}'. Expected one of: {}",
                    VALID_ITEM_STATUSES.join(", ")
                ),
            ));
        }
    }
    let user_id = auth_user.user_id;
    let items = db_blocking(&state, move |conn| {
        bot_items::list_items_for_user(conn, &user_id, q.status.as_deref(), q.space_id.as_deref())
            .map_err(db_err)
    })
    .await?;
    Ok(Json(items))
}

async fn patch_bot_item(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(item_id): Path<String>,
    Json(req): Json<UpdateBotItemRequest>,
) -> Result<Json<BotItemRow>, ApiErr> {
    if let Some(ref st) = req.status {
        if !is_valid_item_status(st.trim()) {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                format!(
                    "Invalid status '{st}'. Expected one of: {}",
                    VALID_ITEM_STATUSES.join(", ")
                ),
            ));
        }
    }
    let user_id = auth_user.user_id;
    let updated = db_blocking(&state, move |conn| {
        bot_items::update_item(
            conn,
            &user_id,
            &item_id,
            BotItemPatch {
                title: req.title.as_deref(),
                body: req.body.as_deref(),
                status: req.status.as_deref(),
                kind: req.kind.as_deref(),
                space_id: req.space_id.as_ref().map(|o| o.as_deref()),
                metadata_json: req.metadata_json.as_deref(),
                draft_id: req.draft_id.as_ref().map(|o| o.as_deref()),
                todo_id: req.todo_id.as_ref().map(|o| o.as_deref()),
            },
        )
        .map_err(db_err)?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot item not found"))
    })
    .await?;
    Ok(Json(updated))
}

async fn delete_bot_item(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(item_id): Path<String>,
) -> Result<StatusCode, ApiErr> {
    let user_id = auth_user.user_id;
    let deleted = db_blocking(&state, move |conn| {
        bot_items::delete_item(conn, &user_id, &item_id).map_err(db_err)
    })
    .await?;
    if !deleted {
        return Err(err_resp(StatusCode::NOT_FOUND, "Bot item not found"));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/bots/{session_id}/profile", get(get_profile).patch(patch_profile))
        .route("/api/bots/{session_id}/soul", get(get_soul).put(put_soul))
        .route("/api/bots/{session_id}/memory", get(get_memory).put(put_memory))
        .route("/api/bots/{session_id}/items", get(list_bot_items).post(create_bot_item))
        .route("/api/bot-items", get(list_all_bot_items))
        .route("/api/bot-items/{id}", patch(patch_bot_item).delete(delete_bot_item))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::{
        body::{to_bytes, Body},
        http::{header, Method, Request, StatusCode},
    };
    use offdesk_protocol::{AgentKind, AgentSessionStatus};
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use crate::{
        attach_router::HubRouter, auth::sign_jwt, machine_manager::MachineManager, AppState,
    };

    fn test_state() -> AppState {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "user-a", "test", "user-a", "User A", None, "admin")
            .unwrap();
        crate::db::users::create_user(&conn, "user-b", "test", "user-b", "User B", None, "user")
            .unwrap();
        conn.execute(
            "INSERT INTO machines (id, user_id, name, machine_secret_hash, created_at)
             VALUES ('m1', 'user-a', 'mac', 'hash', 0)",
            [],
        )
        .unwrap();
        crate::db::agent_sessions::insert_session(
            &conn,
            "bot-1",
            "user-a",
            "m1",
            AgentKind::Claude,
            "/work/app",
            "Atlas",
            AgentSessionStatus::Idle,
            true,
            None,
            None,
        )
        .unwrap();
        drop(conn);

        AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool,
            jwt_secret: "test-secret".to_string(),
            base_url: "http://localhost:4317".to_string(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        }
    }

    async fn send_req(
        state: &AppState,
        user_id: &str,
        method: Method,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let jwt = sign_jwt(user_id, &state.jwt_secret);
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {jwt}"));
        let req_body = if let Some(val) = body {
            builder = builder.header(header::CONTENT_TYPE, "application/json");
            Body::from(val.to_string())
        } else {
            Body::empty()
        };
        let app = super::router().with_state(state.clone());
        let resp = app.oneshot(builder.body(req_body).unwrap()).await.unwrap();
        let status = resp.status();
        let bytes = to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        let parsed = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap_or(Value::Null)
        };
        (status, parsed)
    }

    #[tokio::test]
    async fn profile_soul_memory_and_items_happy_path_and_errors() {
        let state = test_state();

        // Profile update & fetch
        let (st, prof) = send_req(
            &state,
            "user-a",
            Method::PATCH,
            "/api/bots/bot-1/profile",
            Some(json!({ "handle": "@atlas", "persistent": true, "space_id": "sp-1" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(prof["handle"], "atlas");
        assert_eq!(prof["persistent"], true);
        assert_eq!(prof["space_id"], "sp-1");

        // SOUL.md PUT & GET
        let (st, _) = send_req(
            &state,
            "user-a",
            Method::PUT,
            "/api/bots/bot-1/soul",
            Some(json!({ "content": "# Identity\nRelease bot." })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let (st, soul) = send_req(&state, "user-a", Method::GET, "/api/bots/bot-1/soul", None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(soul["content"], "# Identity\nRelease bot.");

        // MEMORY.md PUT + append
        let (st, _) = send_req(
            &state,
            "user-a",
            Method::PUT,
            "/api/bots/bot-1/memory",
            Some(json!({ "content": "- Line 1" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let (st, mem) = send_req(
            &state,
            "user-a",
            Method::PUT,
            "/api/bots/bot-1/memory",
            Some(json!({ "content": "- Line 2", "append": true })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(mem["content"], "- Line 1\n- Line 2");

        // Create item (needs_you) + query globally
        let (st, created) = send_req(
            &state,
            "user-a",
            Method::POST,
            "/api/bots/bot-1/items",
            Some(json!({
                "title": "Approve release",
                "body": "Ready to tag v1.2",
                "kind": "question",
                "status": "needs_you"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        let item_id = created["id"].as_str().unwrap().to_string();
        assert_eq!(created["space_id"], "sp-1");

        let (st, needs) = send_req(
            &state,
            "user-a",
            Method::GET,
            "/api/bot-items?status=needs_you",
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(needs.as_array().unwrap().len(), 1);

        // Patch item status -> done
        let (st, patched) = send_req(
            &state,
            "user-a",
            Method::PATCH,
            &format!("/api/bot-items/{item_id}"),
            Some(json!({ "status": "done" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(patched["status"], "done");

        // Validation errors: empty title, invalid status
        let (st, _) = send_req(
            &state,
            "user-a",
            Method::POST,
            "/api/bots/bot-1/items",
            Some(json!({ "title": "   " })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        let (st, _) = send_req(
            &state,
            "user-a",
            Method::POST,
            "/api/bots/bot-1/items",
            Some(json!({ "title": "Bad status", "status": "bogus" })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        let (st, _) = send_req(
            &state,
            "user-a",
            Method::PATCH,
            &format!("/api/bot-items/{item_id}"),
            Some(json!({ "status": "invalid" })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // Cross-user isolation: user-b gets 404
        let (st, _) = send_req(&state, "user-b", Method::GET, "/api/bots/bot-1/profile", None).await;
        assert_eq!(st, StatusCode::NOT_FOUND);
        let (st, _) = send_req(
            &state,
            "user-b",
            Method::DELETE,
            &format!("/api/bot-items/{item_id}"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND);

        // Delete item by owner
        let (st, _) = send_req(
            &state,
            "user-a",
            Method::DELETE,
            &format!("/api/bot-items/{item_id}"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::NO_CONTENT);
    }
}
