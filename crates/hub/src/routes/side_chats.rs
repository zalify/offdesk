//! Side chats (支线对话) after they started (`POST /api/side-chats` in `agent_runs`):
//!
//! - `POST /api/side-chats/register`: a side chat the app started itself (seeded, when the
//!   machine can't fork) is recorded under its conversation.
//! - `PATCH /api/side-chats/{terminal_id}`: a short title, or a new state. From inside a
//!   terminal (the CLI sends its id) only that terminal's own side chat, and only `active` or
//!   `review` ("done, please check"): closing it is the person's call.
//! - `DELETE /api/side-chats/{terminal_id}`: 转为主对话, the person only.

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{patch, post},
    Router,
};
use offdesk_protocol::{BrowserEvent, SideChatInfo, SideChatState, SideChatUpdate};
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::db::{bot_text, side_chats};
use crate::AppState;

type ApiErr = (StatusCode, String);

/// A conversation may have this many side chats that aren't done; more get refused so
/// they don't pile up.
pub const MAX_OPEN_PER_CONVERSATION: usize = 5;

fn db_err(e: impl std::fmt::Display) -> ApiErr {
    (StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}"))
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

/// The terminal the request comes from, when an agent's CLI sent it.
fn calling_terminal(headers: &HeaderMap) -> Option<String> {
    headers
        .get(crate::db::terminal_bots::TERMINAL_ID_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_string)
}

enum ConversationTarget {
    Terminal(String),
    AgentSession(String),
}

/// The machine of one of the user's open terminals or structured agent sessions.
async fn user_conversation_target(
    state: &AppState,
    user_id: &str,
    conversation_id: &str,
) -> Option<ConversationTarget> {
    let pool = state.db.clone();
    let uid = user_id.to_string();
    let cid = conversation_id.to_string();
    let found = tokio::task::spawn_blocking(move || {
        let conn = pool.get().ok()?;
        if let Some(row) = crate::db::terminal_sessions::find_by_id(&conn, &cid).ok()? {
            if row.destroyed_at.is_none() {
                // Theirs by the machine's row, so a side chat can be confirmed while its machine sleeps
                let owned = crate::db::machines::find_machines_by_user(&conn, &uid)
                    .ok()
                    .is_some_and(|machines| machines.iter().any(|m| m.id == row.machine_id));
                return Some((ConversationTarget::Terminal(row.machine_id), owned));
            }
        }
        if let Some(session) = crate::db::agent_sessions::find_session(&conn, &cid).ok()? {
            if session.user_id == uid {
                return Some((ConversationTarget::AgentSession(session.machine_id), true));
            }
        }
        None
    })
    .await
    .ok()??;
    let (target, owned) = found;
    let machine_id = match &target {
        ConversationTarget::Terminal(m) | ConversationTarget::AgentSession(m) => m,
    };
    if owned
        || state
            .manager
            .user_can_access_machine(user_id, machine_id)
            .await
    {
        Some(target)
    } else {
        None
    }
}

fn announce(state: &AppState, user_id: &str, terminal_id: &str, side_chat: Option<SideChatInfo>) {
    state.manager.send_event(
        Some(user_id.to_string()),
        BrowserEvent::SideChatUpdated {
            terminal_id: terminal_id.to_string(),
            side_chat,
        },
    );
}

fn check_room_conn(
    conn: &rusqlite::Connection,
    user_id: &str,
    parent: &str,
) -> Result<(), ApiErr> {
    let open = side_chats::open_count(conn, user_id, parent).map_err(db_err)?;
    if open >= MAX_OPEN_PER_CONVERSATION {
        return Err((
            StatusCode::CONFLICT,
            format!("This conversation already has {open} side chats that aren't done: finish or close one first"),
        ));
    }
    Ok(())
}

/// Refuse another side chat when the conversation already has `MAX_OPEN_PER_CONVERSATION`
/// that aren't done. Intended for `spawn_blocking` callers (e.g. `agent_runs`).
pub(crate) fn check_room(state: &AppState, user_id: &str, parent: &str) -> Result<(), ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    check_room_conn(&conn, user_id, parent)
}

/// Record `terminal_id` as a side chat of `parent` and tell the user's devices.
/// Intended for `spawn_blocking` callers (e.g. `agent_runs`).
pub(crate) fn record(
    state: &AppState,
    user_id: &str,
    terminal_id: &str,
    parent: &str,
) -> Result<SideChatInfo, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let info = side_chats::register(&conn, user_id, terminal_id, parent).map_err(db_err)?;
    announce(state, user_id, terminal_id, Some(info.clone()));
    Ok(info)
}

#[derive(Deserialize)]
struct RegisterBody {
    terminal_id: String,
    parent_terminal_id: String,
}

async fn register_side_chat(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(body): Json<RegisterBody>,
) -> Result<(StatusCode, Json<SideChatInfo>), ApiErr> {
    if calling_terminal(&headers).is_some() {
        return Err((
            StatusCode::FORBIDDEN,
            "Only the person registers a side chat".into(),
        ));
    }
    let user_id = &auth_user.user_id;
    let (child, parent) = (
        body.terminal_id.trim().to_string(),
        body.parent_terminal_id.trim().to_string(),
    );
    if child.is_empty() || parent.is_empty() || child == parent {
        return Err((
            StatusCode::BAD_REQUEST,
            "Name the side chat and its conversation".into(),
        ));
    }
    for id in [&child, &parent] {
        if user_conversation_target(&state, user_id, id).await.is_none() {
            return Err((StatusCode::NOT_FOUND, "Conversation not found".into()));
        }
    }
    let uid = user_id.clone();
    let child_id = child.clone();
    let parent_id = parent.clone();
    let info = db_blocking(&state, move |conn| {
        let known = side_chats::find(conn, &uid, &child_id).map_err(db_err)?;
        if known.is_none() {
            check_room_conn(conn, &uid, &parent_id)?;
        }
        side_chats::register(conn, &uid, &child_id, &parent_id).map_err(db_err)
    })
    .await?;
    announce(&state, user_id, &child, Some(info.clone()));
    Ok((StatusCode::CREATED, Json(info)))
}

async fn update_side_chat(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(terminal_id): Path<String>,
    Json(update): Json<SideChatUpdate>,
) -> Result<Json<SideChatInfo>, ApiErr> {
    let user_id = &auth_user.user_id;
    let from_terminal = calling_terminal(&headers);
    if let Some(caller) = &from_terminal {
        if caller != &terminal_id {
            return Err((
                StatusCode::FORBIDDEN,
                "An agent may only change its own side chat".into(),
            ));
        }
        if update.state == Some(SideChatState::Done) {
            return Err((
                StatusCode::FORBIDDEN,
                "Only the person closes a side chat: mark it review (`offdesk chat done`) and they confirm".into(),
            ));
        }
    }
    let uid = user_id.clone();
    let tid = terminal_id.clone();
    let existing = db_blocking(&state, move |conn| {
        side_chats::find(conn, &uid, &tid).map_err(db_err)
    })
    .await?;
    let Some(existing) = existing else {
        return Err((
            StatusCode::NOT_FOUND,
            "This conversation isn't a side chat".into(),
        ));
    };
    if update.title.is_none() && update.state.is_none() {
        return Err((StatusCode::BAD_REQUEST, "Give a title or a state".into()));
    }
    let summary = match update.summary.as_deref().map(bot_text::clean_plain) {
        Some(s) if !s.is_empty() => {
            bot_text::check_len("The summary", &s, side_chats::MAX_SUMMARY)
                .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
            Some(s)
        }
        _ => None,
    };
    // Check everything before changing anything
    let title = update
        .title
        .as_deref()
        .map(side_chats::check_title)
        .transpose()
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let mut title_updated = false;
    if let Some(title) = title {
        let Some(target) = user_conversation_target(&state, user_id, &terminal_id).await else {
            return Err((StatusCode::NOT_FOUND, "Conversation not found".into()));
        };
        match target {
            ConversationTarget::Terminal(machine_id) => {
                state
                    .manager
                    .set_terminal_custom_title(user_id, &machine_id, &terminal_id, Some(title))
                    .await
                    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
            }
            ConversationTarget::AgentSession(_) => {
                let tid = terminal_id.clone();
                let next_title = title.clone();
                let updated_session = db_blocking(&state, move |conn| {
                    crate::db::agent_sessions::set_title(conn, &tid, &next_title)
                        .map_err(db_err)?;
                    Ok(crate::db::agent_sessions::find_session(conn, &tid)
                        .ok()
                        .flatten()
                        .map(|row| crate::db::agent_sessions::row_to_info(&row)))
                })
                .await?;
                if let Some(session_info) = updated_session {
                    state
                        .manager
                        .publish_agent_session_updated(user_id, session_info);
                }
            }
        }
        title_updated = true;
    }
    let info = match update.state {
        Some(next) => {
            let uid = user_id.clone();
            let tid = terminal_id.clone();
            db_blocking(&state, move |conn| {
                side_chats::set_state(conn, &uid, &tid, next, summary.as_deref()).map_err(db_err)
            })
            .await?
            .unwrap_or(existing)
        }
        None if title_updated => {
            let uid = user_id.clone();
            let tid = terminal_id.clone();
            db_blocking(&state, move |conn| {
                side_chats::find(conn, &uid, &tid).map_err(db_err)
            })
            .await?
            .unwrap_or(existing)
        }
        None => existing,
    };
    announce(&state, user_id, &terminal_id, Some(info.clone()));
    Ok(Json(info))
}

async fn remove_side_chat(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(terminal_id): Path<String>,
) -> Result<StatusCode, ApiErr> {
    if calling_terminal(&headers).is_some() {
        return Err((
            StatusCode::FORBIDDEN,
            "Only the person moves a side chat to the main list".into(),
        ));
    }
    let uid = auth_user.user_id.clone();
    let tid = terminal_id.clone();
    let removed = db_blocking(&state, move |conn| {
        side_chats::remove(conn, &uid, &tid).map_err(db_err)
    })
    .await?;
    if removed {
        announce(&state, &auth_user.user_id, &terminal_id, None);
    }
    Ok(StatusCode::NO_CONTENT)
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/side-chats/register", post(register_side_chat))
        .route(
            "/api/side-chats/{terminal_id}",
            patch(update_side_chat).delete(remove_side_chat),
        )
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

    use crate::db::terminal_bots::TERMINAL_ID_HEADER;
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
        for (user, machine) in [("user-a", "m-a"), ("user-b", "m-b")] {
            crate::db::users::create_user(&conn, user, "test", user, user, None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                machine,
                user,
                machine,
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
        for (term, machine) in [
            ("main", "m-a"),
            ("s1", "m-a"),
            ("s2", "m-a"),
            ("s3", "m-a"),
            ("s4", "m-a"),
            ("s5", "m-a"),
            ("s6", "m-a"),
            ("t-b", "m-b"),
        ] {
            crate::db::terminal_sessions::insert(&conn, term, machine, "t", "/tmp", 80, 24)
                .unwrap();
        }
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

    async fn call(
        state: &AppState,
        user: &str,
        method: Method,
        uri: &str,
        terminal: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, String) {
        let token = sign_jwt(user, &state.jwt_secret);
        let mut req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(t) = terminal {
            req = req.header(TERMINAL_ID_HEADER, t);
        }
        let response = super::router()
            .with_state(state.clone())
            .oneshot(
                req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, String::from_utf8_lossy(&bytes).into_owned())
    }

    fn register(child: &str) -> Value {
        json!({ "terminal_id": child, "parent_terminal_id": "main" })
    }

    #[tokio::test]
    async fn the_agent_hands_its_side_chat_back_and_only_the_person_closes_it() {
        let state = test_state();
        let reg = "/api/side-chats/register";
        // Only the person registers, only their own conversations
        assert_eq!(
            call(
                &state,
                "user-a",
                Method::POST,
                reg,
                Some("s1"),
                Some(register("s1"))
            )
            .await
            .0,
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            call(
                &state,
                "user-b",
                Method::POST,
                reg,
                None,
                Some(register("s1"))
            )
            .await
            .0,
            StatusCode::NOT_FOUND
        );
        let (status, text) = call(
            &state,
            "user-a",
            Method::POST,
            reg,
            None,
            Some(register("s1")),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{text}");

        // The agent in s1: a short title, then "done, please check"
        let uri = "/api/side-chats/s1";
        let (status, text) = call(
            &state,
            "user-a",
            Method::PATCH,
            uri,
            Some("s1"),
            Some(json!({ "title": "这是一个明显超过十二个字的支线标题" })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
        let (status, text) = call(
            &state,
            "user-a",
            Method::PATCH,
            uri,
            Some("s1"),
            Some(json!({ "title": "查 OTA 失败原因" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let (status, text) = call(
            &state,
            "user-a",
            Method::PATCH,
            uri,
            Some("s1"),
            Some(json!({ "state": "review", "summary": "Token 过期，已换新" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let info: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(
            (info["state"].as_str(), info["summary"].as_str()),
            (Some("review"), Some("Token 过期，已换新"))
        );
        // It may not close it, nor touch another conversation
        assert_eq!(
            call(
                &state,
                "user-a",
                Method::PATCH,
                uri,
                Some("s1"),
                Some(json!({ "state": "done" }))
            )
            .await
            .0,
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            call(
                &state,
                "user-a",
                Method::PATCH,
                uri,
                Some("s2"),
                Some(json!({ "state": "review" }))
            )
            .await
            .0,
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            call(&state, "user-a", Method::DELETE, uri, Some("s1"), None)
                .await
                .0,
            StatusCode::FORBIDDEN
        );
        // A conversation that isn't a side chat
        assert_eq!(
            call(
                &state,
                "user-a",
                Method::PATCH,
                "/api/side-chats/main",
                None,
                Some(json!({ "state": "done" }))
            )
            .await
            .0,
            StatusCode::NOT_FOUND
        );

        // The person confirms
        let (status, text) = call(
            &state,
            "user-a",
            Method::PATCH,
            uri,
            None,
            Some(json!({ "state": "done" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let snapshot = state.manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.side_chats.len(), 1);
        assert_eq!(
            snapshot.side_chats[0].state,
            offdesk_protocol::SideChatState::Done
        );
        assert!(state
            .manager
            .snapshot_for_user("user-b")
            .await
            .side_chats
            .is_empty());

        // 转为主对话
        assert_eq!(
            call(&state, "user-a", Method::DELETE, uri, None, None)
                .await
                .0,
            StatusCode::NO_CONTENT
        );
        assert!(state
            .manager
            .snapshot_for_user("user-a")
            .await
            .side_chats
            .is_empty());
    }

    #[tokio::test]
    async fn a_conversation_keeps_at_most_five_open_side_chats() {
        let state = test_state();
        let reg = "/api/side-chats/register";
        for child in ["s1", "s2", "s3", "s4", "s5"] {
            assert_eq!(
                call(
                    &state,
                    "user-a",
                    Method::POST,
                    reg,
                    None,
                    Some(register(child))
                )
                .await
                .0,
                StatusCode::CREATED
            );
        }
        let (status, text) = call(
            &state,
            "user-a",
            Method::POST,
            reg,
            None,
            Some(register("s6")),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT, "{text}");
        // Registering one again isn't a new one
        assert_eq!(
            call(
                &state,
                "user-a",
                Method::POST,
                reg,
                None,
                Some(register("s5"))
            )
            .await
            .0,
            StatusCode::CREATED
        );
        // One done makes room
        call(
            &state,
            "user-a",
            Method::PATCH,
            "/api/side-chats/s1",
            None,
            Some(json!({ "state": "done" })),
        )
        .await;
        assert_eq!(
            call(
                &state,
                "user-a",
                Method::POST,
                reg,
                None,
                Some(register("s6"))
            )
            .await
            .0,
            StatusCode::CREATED
        );
    }

    #[tokio::test]
    async fn structured_agent_session_supports_register_title_review_done_and_remove() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                "sess-parent",
                "user-a",
                "m-a",
                offdesk_protocol::AgentKind::Antigravity,
                "/work",
                "Parent Bot",
                offdesk_protocol::AgentSessionStatus::Idle,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                "sess-clone",
                "user-a",
                "m-a",
                offdesk_protocol::AgentKind::Antigravity,
                "/work",
                "Parent Bot · 分身",
                offdesk_protocol::AgentSessionStatus::Idle,
                true,
                None,
                None,
            )
            .unwrap();
        }

        // Register structured clone under structured parent
        let (status, text) = call(
            &state,
            "user-a",
            Method::POST,
            "/api/side-chats/register",
            None,
            Some(json!({
                "terminal_id": "sess-clone",
                "parent_terminal_id": "sess-parent",
            })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{text}");
        let created: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(created["title"].as_str(), Some("Parent Bot · 分身"));
        assert_eq!(created["machine_id"].as_str(), Some("m-a"));

        // Agent updates title and hands back for review via X-Offdesk-Terminal-Id
        let uri = "/api/side-chats/sess-clone";
        let (status, text) = call(
            &state,
            "user-a",
            Method::PATCH,
            uri,
            Some("sess-clone"),
            Some(json!({ "title": "查分身状态" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let titled: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(titled["title"].as_str(), Some("查分身状态"));

        // Title persisted to agent_sessions row
        {
            let conn = state.db.get().unwrap();
            let row = crate::db::agent_sessions::find_session(&conn, "sess-clone")
                .unwrap()
                .unwrap();
            assert_eq!(row.title, "查分身状态");
        }

        let (status, text) = call(
            &state,
            "user-a",
            Method::PATCH,
            uri,
            Some("sess-clone"),
            Some(json!({ "state": "review", "summary": "已完成检查" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let review: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(review["state"].as_str(), Some("review"));
        assert_eq!(review["summary"].as_str(), Some("已完成检查"));

        // Snapshot includes the structured clone in side_chats
        let snapshot = state.manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.side_chats.len(), 1);
        assert_eq!(snapshot.side_chats[0].terminal_id, "sess-clone");
        assert_eq!(snapshot.side_chats[0].title.as_deref(), Some("查分身状态"));

        // User confirms done, then removes
        let (status, _) = call(
            &state,
            "user-a",
            Method::PATCH,
            uri,
            None,
            Some(json!({ "state": "done" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let (status, _) = call(&state, "user-a", Method::DELETE, uri, None, None).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        assert!(state
            .manager
            .snapshot_for_user("user-a")
            .await
            .side_chats
            .is_empty());
    }
}
