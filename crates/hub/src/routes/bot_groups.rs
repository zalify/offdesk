//! HTTP routes for Shared Bot Group Chat Rooms (`/api/bot-groups`).
//!
//! - `GET    /api/bot-groups` (optional `?space_id=...`)
//! - `POST   /api/bot-groups` (optional `reply_mode`, `topic`, `isolate_sessions`)
//! - `GET    /api/bot-groups/{id}` (optional `?limit=...&thread_id=...`)
//! - `PATCH  /api/bot-groups/{id}` (optional `name`, `reply_mode`, `topic`, `isolate_sessions`, `add_bot_ids`, `remove_bot_ids`)
//! - `DELETE /api/bot-groups/{id}`
//! - `POST   /api/bot-groups/{id}/threads` (owner-only)
//! - `PATCH  /api/bot-groups/{id}/threads/{thread_id}` (owner-only)
//! - `DELETE /api/bot-groups/{id}/threads/{thread_id}` (owner-only)
//! - `POST   /api/bot-groups/{id}/messages` (owner posts OR Bot replies via `X-Offdesk-Terminal-Id`; optional `thread_id`)
//! - `POST   /api/bot-groups/{id}/reply` (Bot replies via `X-Offdesk-Terminal-Id` / CLI; optional `thread_id`)
//! - `POST   /api/bot-groups/{id}/stop` (owner-only Human Stop Circuit-Breaker; optional `{ bot_id?, thread_id? }`)

use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{get, patch, post},
    Router,
};
use serde::Deserialize;
use serde_json::json;

use super::bot_messages::kick_delivery;
use super::terminal_bots::{actor_from_headers, bot_err, db_blocking, err_resp, ApiErr};
use crate::auth::AuthUser;
use crate::bot_group_delivery::{self, PostGroupResult};
use crate::db::bot_groups::{
    self, BotGroupDetail, BotGroupSummary, BotGroupThreadSummary, CreateGroupOptions,
    StopGroupResult, UpdateGroupOptions,
};
use crate::db::terminal_bots::Actor;
use crate::AppState;

#[derive(Deserialize)]
struct ListQuery {
    #[serde(default)]
    space_id: Option<String>,
}

#[derive(Deserialize)]
struct DetailQuery {
    #[serde(default)]
    limit: Option<i64>,
    #[serde(default)]
    thread_id: Option<String>,
}

#[derive(Deserialize)]
struct CreateGroupBody {
    name: String,
    #[serde(default)]
    space_id: Option<String>,
    member_bot_ids: Vec<String>,
    #[serde(default)]
    reply_mode: Option<String>,
    #[serde(default)]
    topic: Option<String>,
    #[serde(default)]
    isolate_sessions: Option<bool>,
}

#[derive(Deserialize)]
struct UpdateGroupBody {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    reply_mode: Option<String>,
    #[serde(default)]
    topic: Option<String>,
    #[serde(default)]
    isolate_sessions: Option<bool>,
    #[serde(default)]
    add_bot_ids: Vec<String>,
    #[serde(default)]
    remove_bot_ids: Vec<String>,
}

#[derive(Deserialize, Default)]
struct CreateThreadBody {
    #[serde(default)]
    title: Option<String>,
}

#[derive(Deserialize, Default)]
struct UpdateThreadBody {
    #[serde(default)]
    title: Option<String>,
}

#[derive(Deserialize)]
struct PostMessageBody {
    text: String,
    #[serde(default)]
    author_kind: Option<String>,
    #[serde(default)]
    bot_id: Option<String>,
    #[serde(default)]
    root_message_id: Option<String>,
    #[serde(default)]
    thread_id: Option<String>,
}

#[derive(Deserialize)]
struct ReplyBody {
    text: String,
    #[serde(default)]
    bot_id: Option<String>,
    #[serde(default)]
    root_message_id: Option<String>,
    #[serde(default)]
    thread_id: Option<String>,
}

#[derive(Deserialize, Default)]
struct StopGroupBody {
    #[serde(default)]
    bot_id: Option<String>,
    #[serde(default)]
    thread_id: Option<String>,
}

fn parse_optional_json<T: Default + for<'de> Deserialize<'de>>(bytes: &Bytes) -> Result<T, ApiErr> {
    if bytes.iter().all(|b| b.is_ascii_whitespace()) {
        return Ok(T::default());
    }
    serde_json::from_slice(bytes)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, format!("invalid JSON body: {e}")))
}

async fn list_groups(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<ListQuery>,
) -> Result<Json<Vec<BotGroupSummary>>, ApiErr> {
    let user_id = auth_user.user_id;
    let groups = db_blocking(&state, move |conn| {
        bot_groups::list_groups(conn, &user_id, query.space_id.as_deref()).map_err(bot_err)
    })
    .await?;
    Ok(Json(groups))
}

async fn create_group(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(body): Json<CreateGroupBody>,
) -> Result<(StatusCode, Json<BotGroupSummary>), ApiErr> {
    let user_id = auth_user.user_id;
    let group = db_blocking(&state, move |conn| {
        if matches!(actor_from_headers(conn, &user_id, &headers)?, Actor::Bot(_)) {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "only the owner can create bot groups",
            ));
        }
        bot_groups::create_group(
            conn,
            &user_id,
            &body.name,
            body.space_id.as_deref(),
            &body.member_bot_ids,
            &CreateGroupOptions {
                reply_mode: body.reply_mode.as_deref(),
                topic: body.topic.as_deref(),
                isolate_sessions: body.isolate_sessions,
            },
        )
        .map_err(bot_err)
    })
    .await?;
    Ok((StatusCode::CREATED, Json(group)))
}

async fn get_group(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<String>,
    Query(query): Query<DetailQuery>,
) -> Result<Json<BotGroupDetail>, ApiErr> {
    let user_id = auth_user.user_id;
    let detail = db_blocking(&state, move |conn| {
        let resolved = bot_groups::resolve_group_id(conn, &user_id, &id).map_err(bot_err)?;
        bot_groups::get_group_detail(
            conn,
            &user_id,
            &resolved,
            query.limit,
            query.thread_id.as_deref(),
        )
        .map_err(bot_err)?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "group not found"))
    })
    .await?;
    Ok(Json(detail))
}

async fn update_group(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<UpdateGroupBody>,
) -> Result<Json<BotGroupSummary>, ApiErr> {
    let user_id = auth_user.user_id;
    let updated = db_blocking(&state, move |conn| {
        if matches!(actor_from_headers(conn, &user_id, &headers)?, Actor::Bot(_)) {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "only the owner can update bot groups",
            ));
        }
        let resolved = bot_groups::resolve_group_id(conn, &user_id, &id).map_err(bot_err)?;
        bot_groups::update_group(
            conn,
            &user_id,
            &resolved,
            &UpdateGroupOptions {
                name: body.name.as_deref(),
                reply_mode: body.reply_mode.as_deref(),
                topic: body.topic.as_deref(),
                isolate_sessions: body.isolate_sessions,
                add_bot_ids: &body.add_bot_ids,
                remove_bot_ids: &body.remove_bot_ids,
            },
        )
        .map_err(bot_err)
    })
    .await?;
    Ok(Json(updated))
}

async fn delete_group(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiErr> {
    let user_id = auth_user.user_id;
    db_blocking(&state, move |conn| {
        if matches!(actor_from_headers(conn, &user_id, &headers)?, Actor::Bot(_)) {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "only the owner can delete bot groups",
            ));
        }
        let resolved = bot_groups::resolve_group_id(conn, &user_id, &id).map_err(bot_err)?;
        let archived = bot_groups::archive_group(conn, &user_id, &resolved).map_err(bot_err)?;
        if !archived {
            return Err(err_resp(StatusCode::NOT_FOUND, "group not found"));
        }
        Ok(())
    })
    .await?;
    Ok(Json(json!({ "archived": true })))
}

async fn create_thread(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    raw_body: Bytes,
) -> Result<(StatusCode, Json<BotGroupThreadSummary>), ApiErr> {
    let body: CreateThreadBody = parse_optional_json(&raw_body)?;
    let user_id = auth_user.user_id;
    let thread = db_blocking(&state, move |conn| {
        if matches!(actor_from_headers(conn, &user_id, &headers)?, Actor::Bot(_)) {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "only the owner can create group threads",
            ));
        }
        let resolved = bot_groups::resolve_group_id(conn, &user_id, &id).map_err(bot_err)?;
        bot_groups::create_thread(conn, &user_id, &resolved, body.title.as_deref())
            .map_err(bot_err)
    })
    .await?;
    Ok((StatusCode::CREATED, Json(thread)))
}

async fn update_thread(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, thread_id)): Path<(String, String)>,
    Json(body): Json<UpdateThreadBody>,
) -> Result<Json<BotGroupThreadSummary>, ApiErr> {
    let user_id = auth_user.user_id;
    let updated = db_blocking(&state, move |conn| {
        if matches!(actor_from_headers(conn, &user_id, &headers)?, Actor::Bot(_)) {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "only the owner can update group threads",
            ));
        }
        let resolved = bot_groups::resolve_group_id(conn, &user_id, &id).map_err(bot_err)?;
        bot_groups::update_thread(conn, &user_id, &resolved, &thread_id, body.title.as_deref())
            .map_err(bot_err)
    })
    .await?;
    Ok(Json(updated))
}

async fn delete_thread(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, thread_id)): Path<(String, String)>,
) -> Result<Json<serde_json::Value>, ApiErr> {
    let user_id = auth_user.user_id;
    db_blocking(&state, move |conn| {
        if matches!(actor_from_headers(conn, &user_id, &headers)?, Actor::Bot(_)) {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "only the owner can archive group threads",
            ));
        }
        let resolved = bot_groups::resolve_group_id(conn, &user_id, &id).map_err(bot_err)?;
        let archived =
            bot_groups::archive_thread(conn, &user_id, &resolved, &thread_id).map_err(bot_err)?;
        if !archived {
            return Err(err_resp(StatusCode::NOT_FOUND, "thread not found"));
        }
        Ok(())
    })
    .await?;
    Ok(Json(json!({ "archived": true })))
}

async fn kick_dispatched(state: &AppState, user_id: &str, bot_ids: &[String]) {
    for bot_id in bot_ids {
        kick_delivery(state, user_id, bot_id).await;
    }
}

async fn post_message(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<PostMessageBody>,
) -> Result<(StatusCode, Json<PostGroupResult>), ApiErr> {
    let user_id = auth_user.user_id.clone();
    let result = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        let resolved = bot_groups::resolve_group_id(conn, &user_id, &id).map_err(bot_err)?;
        match actor {
            Actor::Bot(bot_id) => bot_group_delivery::post_bot_reply(
                conn,
                &user_id,
                &resolved,
                &bot_id,
                &body.text,
                body.root_message_id.as_deref(),
                body.thread_id.as_deref(),
            )
            .map_err(bot_err),
            Actor::Owner => {
                if body.author_kind.as_deref() == Some("bot") {
                    let bot_id = body
                        .bot_id
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| {
                            err_resp(
                                StatusCode::BAD_REQUEST,
                                "bot_id is required when author_kind is 'bot' without a Bot terminal header",
                            )
                        })?;
                    bot_group_delivery::post_bot_reply(
                        conn,
                        &user_id,
                        &resolved,
                        bot_id,
                        &body.text,
                        body.root_message_id.as_deref(),
                        body.thread_id.as_deref(),
                    )
                    .map_err(bot_err)
                } else {
                    bot_group_delivery::post_owner_message(
                        conn,
                        &user_id,
                        &resolved,
                        &body.text,
                        body.thread_id.as_deref(),
                    )
                    .map_err(bot_err)
                }
            }
            Actor::System => Err(err_resp(
                StatusCode::FORBIDDEN,
                "system cannot post group messages",
            )),
        }
    })
    .await?;

    kick_dispatched(&state, &auth_user.user_id, &result.dispatched_bot_ids).await;
    Ok((StatusCode::CREATED, Json(result)))
}

async fn post_reply(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<ReplyBody>,
) -> Result<(StatusCode, Json<PostGroupResult>), ApiErr> {
    let user_id = auth_user.user_id.clone();
    let result = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        let resolved = bot_groups::resolve_group_id(conn, &user_id, &id).map_err(bot_err)?;
        let bot_id = match actor {
            Actor::Bot(id) => id,
            Actor::Owner => body
                .bot_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .ok_or_else(|| {
                    err_resp(
                        StatusCode::BAD_REQUEST,
                        "reply must be sent from a Bot terminal (X-Offdesk-Terminal-Id) or specify bot_id",
                    )
                })?,
            Actor::System => {
                return Err(err_resp(
                    StatusCode::FORBIDDEN,
                    "system cannot post group replies",
                ));
            }
        };
        bot_group_delivery::post_bot_reply(
            conn,
            &user_id,
            &resolved,
            &bot_id,
            &body.text,
            body.root_message_id.as_deref(),
            body.thread_id.as_deref(),
        )
        .map_err(bot_err)
    })
    .await?;

    kick_dispatched(&state, &auth_user.user_id, &result.dispatched_bot_ids).await;
    Ok((StatusCode::CREATED, Json(result)))
}

async fn stop_group(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    raw_body: Bytes,
) -> Result<Json<StopGroupResult>, ApiErr> {
    let body: StopGroupBody = parse_optional_json(&raw_body)?;
    let user_id = auth_user.user_id;
    let res = db_blocking(&state, move |conn| {
        if matches!(actor_from_headers(conn, &user_id, &headers)?, Actor::Bot(_)) {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "only the owner can trigger the group stop circuit-breaker",
            ));
        }
        let resolved = bot_groups::resolve_group_id(conn, &user_id, &id).map_err(bot_err)?;
        bot_groups::stop_group(
            conn,
            &user_id,
            &resolved,
            body.bot_id.as_deref(),
            body.thread_id.as_deref(),
        )
        .map_err(bot_err)
    })
    .await?;
    Ok(Json(res))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/bot-groups", get(list_groups).post(create_group))
        .route(
            "/api/bot-groups/{id}",
            get(get_group).patch(update_group).delete(delete_group),
        )
        .route("/api/bot-groups/{id}/threads", post(create_thread))
        .route(
            "/api/bot-groups/{id}/threads/{thread_id}",
            patch(update_thread).delete(delete_thread),
        )
        .route("/api/bot-groups/{id}/messages", post(post_message))
        .route("/api/bot-groups/{id}/reply", post(post_reply))
        .route("/api/bot-groups/{id}/stop", post(stop_group))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::{
        body::{to_bytes, Body},
        http::{header, Method, Request, StatusCode},
    };
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use crate::db::terminal_bots::{adopt_terminal, AdoptRequest, TERMINAL_ID_HEADER};
    use crate::{attach_router::HubRouter, auth::sign_jwt, machine_manager::MachineManager, AppState};

    fn test_state() -> (AppState, String, String) {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let (bot_a_id, bot_b_id) = {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            crate::db::users::create_user(&conn, "user-a", "test", "user-a", "Owner A", None, "admin")
                .unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "m-a",
                "user-a",
                "m-a",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::terminal_sessions::insert(&conn, "t-a", "m-a", "t-a", "/tmp", 80, 24)
                .unwrap();
            crate::db::terminal_sessions::insert(&conn, "t-b", "m-a", "t-b", "/tmp", 80, 24)
                .unwrap();
            let a = adopt_terminal(
                &conn,
                "user-a",
                &AdoptRequest {
                    terminal_id: "t-a",
                    name: "Alice",
                    role: Some("Architect"),
                    handle: Some("alice"),
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            let b = adopt_terminal(
                &conn,
                "user-a",
                &AdoptRequest {
                    terminal_id: "t-b",
                    name: "Bob",
                    role: Some("Builder"),
                    handle: Some("bob"),
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            (a.id, b.id)
        };
        let state = AppState {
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
        };
        (state, bot_a_id, bot_b_id)
    }

    async fn call(
        state: &AppState,
        method: Method,
        uri: &str,
        terminal_header: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let token = sign_jwt("user-a", &state.jwt_secret);
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"));
        if let Some(tid) = terminal_header {
            builder = builder.header(TERMINAL_ID_HEADER, tid);
        }
        let req = match body {
            Some(v) => builder
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(v.to_string()))
                .unwrap(),
            None => builder.body(Body::empty()).unwrap(),
        };
        let resp = super::router().with_state(state.clone()).oneshot(req).await.unwrap();
        let status = resp.status();
        let bytes = to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
        let parsed = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, parsed)
    }

    #[tokio::test]
    async fn bot_groups_http_routes_end_to_end_and_stop_circuit_breaker() {
        let (state, bot_a, bot_b) = test_state();

        // Create group with v2 fields
        let (st, created) = call(
            &state,
            Method::POST,
            "/api/bot-groups",
            None,
            Some(json!({
                "name": "API War Room",
                "member_bot_ids": [bot_a, bot_b],
                "reply_mode": "all",
                "topic": "Ship Group Chat V2",
                "isolate_sessions": true
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        assert_eq!(created["reply_mode"], json!("all"));
        assert_eq!(created["topic"], json!("Ship Group Chat V2"));
        assert_eq!(created["isolate_sessions"], json!(true));
        let group_id = created["id"].as_str().unwrap().to_string();

        // Owner posts a message mentioning @alice
        let (st, posted) = call(
            &state,
            Method::POST,
            &format!("/api/bot-groups/{group_id}/messages"),
            None,
            Some(json!({ "text": "@alice investigate latency" })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        let root_id = posted["message"]["id"].as_str().unwrap().to_string();
        assert_eq!(posted["dispatched_bot_ids"], json!([bot_a]));

        // Alice replies via Bot terminal header, mentioning @bob -> dispatches to Bob
        let (st, reply1) = call(
            &state,
            Method::POST,
            &format!("/api/bot-groups/{group_id}/reply"),
            Some("t-a"),
            Some(json!({ "text": "Found it! @bob please patch", "root_message_id": root_id })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        assert_eq!(reply1["halted"], json!(false));
        assert_eq!(reply1["dispatched_bot_ids"], json!([bot_b]));

        // Owner triggers POST /api/bot-groups/:id/stop with EMPTY body -> still 200!
        let (st, stopped) = call(
            &state,
            Method::POST,
            &format!("/api/bot-groups/{group_id}/stop"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(stopped["stopped_through_seq"], json!(2));
        assert!(stopped["canceled_deliveries"].as_u64().unwrap() >= 1);
        assert_eq!(stopped["stopped_bot_id"], Value::Null);
        assert_eq!(stopped["thread_id"], Value::Null);

        // Bot cannot trigger stop (403)
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/bot-groups/{group_id}/stop"),
            Some("t-b"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // Bob tries to hand off back to @alice under the stopped root -> HALTED!
        let (st, halted_reply) = call(
            &state,
            Method::POST,
            &format!("/api/bot-groups/{group_id}/reply"),
            Some("t-b"),
            Some(json!({ "text": "Patched, @alice please verify", "root_message_id": root_id })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        assert_eq!(halted_reply["halted"], json!(true));
        assert_eq!(halted_reply["halt_reason"], json!("stopped_by_owner"));
        assert_eq!(halted_reply["dispatched_bot_ids"], json!([]));

        // Create topic thread (owner-only), post inside it, rename, per-bot stop, and archive
        let (st, thread) = call(
            &state,
            Method::POST,
            &format!("/api/bot-groups/{group_id}/threads"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        let thread_id = thread["id"].as_str().unwrap().to_string();
        assert_eq!(thread["title"], json!("新话题"));

        // Bot cannot create thread (403)
        let (st, _) = call(
            &state,
            Method::POST,
            &format!("/api/bot-groups/{group_id}/threads"),
            Some("t-a"),
            Some(json!({ "title": "Not allowed" })),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // Post in thread -> auto-titles thread
        let (st, t_post) = call(
            &state,
            Method::POST,
            &format!("/api/bot-groups/{group_id}/messages"),
            None,
            Some(json!({ "text": "Fix websocket reconnect", "thread_id": thread_id })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        assert_eq!(t_post["message"]["thread_id"], json!(thread_id));

        // Per-bot stop in thread
        let (st, t_stop) = call(
            &state,
            Method::POST,
            &format!("/api/bot-groups/{group_id}/stop"),
            None,
            Some(json!({ "bot_id": bot_a, "thread_id": thread_id })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(t_stop["stopped_bot_id"], json!(bot_a));
        assert_eq!(t_stop["thread_id"], json!(thread_id));
        assert_eq!(t_stop["canceled_deliveries"], json!(1));

        // Detail scoped to thread shows auto-titled thread and thread messages
        let (st, t_detail) = call(
            &state,
            Method::GET,
            &format!("/api/bot-groups/{group_id}?thread_id={thread_id}"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(t_detail["active_thread_id"], json!(thread_id));
        assert_eq!(t_detail["messages"].as_array().unwrap().len(), 1);
        assert_eq!(t_detail["threads"][0]["title"], json!("Fix websocket reconnect"));

        // Rename & delete thread
        let (st, renamed) = call(
            &state,
            Method::PATCH,
            &format!("/api/bot-groups/{group_id}/threads/{thread_id}"),
            None,
            Some(json!({ "title": "WS Reconnect" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(renamed["title"], json!("WS Reconnect"));

        let (st, t_del) = call(
            &state,
            Method::DELETE,
            &format!("/api/bot-groups/{group_id}/threads/{thread_id}"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(t_del["archived"], json!(true));

        // Main room detail still lists all 3 main-room messages in order
        let (st, detail) = call(
            &state,
            Method::GET,
            &format!("/api/bot-groups/{group_id}"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(detail["messages"].as_array().unwrap().len(), 3);

        // Delete archives the group
        let (st, del) = call(
            &state,
            Method::DELETE,
            &format!("/api/bot-groups/{group_id}"),
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(del["archived"], json!(true));
    }
}
