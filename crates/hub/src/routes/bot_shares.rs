//! Sharing a Bot with members of the Space (共享 Bot, db/bot_shares.rs). The person only:
//! a scoped token never reaches these, and neither does an agent from inside a terminal
//! (sharing is the person's call, never a Bot's).
//!
//! - `GET /api/bot-shares`: every share, with this month's usage.
//! - `GET /api/terminal-bots/{bot_id}/shares`: one Bot's.
//! - `POST /api/terminal-bots/{bot_id}/shares`: share it with a member (their Cloud user id).
//! - `PATCH /api/bot-shares/{id}`: tools, MCP servers, hosts, brief, monthly limit, pause.
//! - `DELETE /api/bot-shares/{id}`: stop sharing.

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{get, patch},
    Router,
};
use serde::Serialize;

use crate::auth::AuthUser;
use crate::db::bot_shares::{self, BotShare, ShareError, ShareInput, ShareUsage};
use crate::AppState;

type ApiErr = (StatusCode, String);

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/bot-shares", get(list_all))
        .route("/api/bot-shares/{id}", patch(update_share).delete(delete_share))
        .route("/api/terminal-bots/{bot_id}/shares", get(list_for_bot).post(create_share))
}

#[derive(Debug, Serialize)]
struct ShareOut {
    #[serde(flatten)]
    share: BotShare,
    /// Where the member's files and conversations live on the Bot's machine.
    folder: String,
    usage: Option<ShareUsage>,
}

fn db_err(e: impl std::fmt::Display) -> ApiErr {
    (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}"))
}

fn share_err(e: ShareError) -> ApiErr {
    match e {
        ShareError::NotFound => (StatusCode::NOT_FOUND, "Bot not found".into()),
        ShareError::Exists => (StatusCode::CONFLICT, "This Bot is already shared with them".into()),
        ShareError::Invalid(reason) => (StatusCode::BAD_REQUEST, reason),
        ShareError::Db(e) => db_err(e),
    }
}

/// The person themselves: not a scoped token (scoped_route never lists these), not an
/// agent in one of their terminals.
fn person_only(headers: &HeaderMap) -> Result<(), ApiErr> {
    if headers.contains_key(crate::db::terminal_bots::TERMINAL_ID_HEADER) {
        return Err((StatusCode::FORBIDDEN, "Only you can share a Bot, not an agent".into()));
    }
    Ok(())
}

fn out(conn: &rusqlite::Connection, user_id: &str, share: BotShare) -> ShareOut {
    let handle = crate::db::terminal_bots::get_bot(conn, user_id, &share.bot_id)
        .ok()
        .flatten()
        .map(|bot| bot.handle)
        .unwrap_or_default();
    let usage = bot_shares::month_usage(conn, &share).ok();
    ShareOut { folder: bot_shares::member_folder(&share, &handle), share, usage }
}

async fn list_all(State(state): State<AppState>, auth: AuthUser, headers: HeaderMap) -> Result<Json<Vec<ShareOut>>, ApiErr> {
    person_only(&headers)?;
    let conn = state.db.get().map_err(db_err)?;
    let shares = bot_shares::list(&conn, &auth.user_id, None).map_err(db_err)?;
    Ok(Json(shares.into_iter().map(|s| out(&conn, &auth.user_id, s)).collect()))
}

async fn list_for_bot(
    State(state): State<AppState>,
    auth: AuthUser,
    headers: HeaderMap,
    Path(bot_id): Path<String>,
) -> Result<Json<Vec<ShareOut>>, ApiErr> {
    person_only(&headers)?;
    let conn = state.db.get().map_err(db_err)?;
    let shares = bot_shares::list(&conn, &auth.user_id, Some(&bot_id)).map_err(db_err)?;
    Ok(Json(shares.into_iter().map(|s| out(&conn, &auth.user_id, s)).collect()))
}

async fn create_share(
    State(state): State<AppState>,
    auth: AuthUser,
    headers: HeaderMap,
    Path(bot_id): Path<String>,
    Json(input): Json<ShareInput>,
) -> Result<(StatusCode, Json<ShareOut>), ApiErr> {
    person_only(&headers)?;
    let conn = state.db.get().map_err(db_err)?;
    let share = bot_shares::create(&conn, &auth.user_id, &bot_id, input).map_err(share_err)?;
    crate::bridge::shares_changed();
    Ok((StatusCode::CREATED, Json(out(&conn, &auth.user_id, share))))
}

async fn update_share(
    State(state): State<AppState>,
    auth: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<ShareInput>,
) -> Result<Json<ShareOut>, ApiErr> {
    person_only(&headers)?;
    let conn = state.db.get().map_err(db_err)?;
    let share = bot_shares::update(&conn, &auth.user_id, &id, input).map_err(share_err)?;
    crate::bridge::shares_changed();
    Ok(Json(out(&conn, &auth.user_id, share)))
}

async fn delete_share(
    State(state): State<AppState>,
    auth: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiErr> {
    person_only(&headers)?;
    let conn = state.db.get().map_err(db_err)?;
    if !bot_shares::delete(&conn, &auth.user_id, &id).map_err(db_err)? {
        return Err((StatusCode::NOT_FOUND, "Share not found".into()));
    }
    crate::bridge::shares_changed();
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::body::{to_bytes, Body};
    use axum::http::{header, Method, Request, StatusCode};
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use crate::{attach_router::HubRouter, auth::sign_jwt, machine_manager::MachineManager, AppState};

    fn test_state() -> AppState {
        let pool = Pool::builder().max_size(1).build(SqliteConnectionManager::memory()).unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "user-a", "test", "user-a", "user-a", None, "admin").unwrap();
        conn.execute(
            "INSERT INTO terminal_bots (id, user_id, space_id, terminal_id, machine_id, name, handle, role, engine, created_at, updated_at)
             VALUES ('bot-1', 'user-a', NULL, 't1', 'm-a', 'Shop', 'shop', 'Edits the theme', 'claude', 1, 1)",
            [],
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

    async fn call(state: &AppState, method: Method, uri: &str, terminal: bool, body: Option<Value>) -> (StatusCode, Value) {
        let mut req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {}", sign_jwt("user-a", &state.jwt_secret)))
            .header(header::CONTENT_TYPE, "application/json");
        if terminal {
            req = req.header(crate::db::terminal_bots::TERMINAL_ID_HEADER, "t1");
        }
        // The whole API, so a path that clashes with another route fails here
        let app = crate::routes::router().with_state(state.clone());
        let response = app
            .oneshot(req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn the_person_shares_a_bot_and_an_agent_cant() {
        let state = test_state();
        let share = json!({ "member_id": "cloud-lin", "member_name": "Lin", "tools": ["WebFetch"], "monthly_usd": 20.0,
            "mcp_servers": { "shop": { "type": "http", "url": "https://x/mcp", "headers": { "Authorization": "Bearer {{vault:SHOP}}" } } } });
        let (status, _) = call(&state, Method::POST, "/api/terminal-bots/bot-1/shares", true, Some(share.clone())).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "not from inside a terminal");
        let (status, made) = call(&state, Method::POST, "/api/terminal-bots/bot-1/shares", false, Some(share.clone())).await;
        assert_eq!(status, StatusCode::CREATED, "{made}");
        assert_eq!(made["folder"], "~/Offdesk/shared/shop/lin-cloud-li");
        assert_eq!(made["usage"]["est_usd"], 0.0);
        let (status, _) = call(&state, Method::POST, "/api/terminal-bots/bot-1/shares", false, Some(share)).await;
        assert_eq!(status, StatusCode::CONFLICT);

        let id = made["id"].as_str().unwrap();
        let (status, paused) = call(&state, Method::PATCH, &format!("/api/bot-shares/{id}"), false, Some(json!({ "state": "paused", "monthly_usd": null }))).await;
        assert_eq!((status, paused["state"].as_str(), paused["monthly_usd"].is_null()), (StatusCode::OK, Some("paused"), true));
        let (_, all) = call(&state, Method::GET, "/api/bot-shares", false, None).await;
        assert_eq!(all.as_array().unwrap().len(), 1);
        let (status, _) = call(&state, Method::DELETE, &format!("/api/bot-shares/{id}"), false, None).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        let (_, mine) = call(&state, Method::GET, "/api/terminal-bots/bot-1/shares", false, None).await;
        assert_eq!(mine, json!([]));
    }
}
