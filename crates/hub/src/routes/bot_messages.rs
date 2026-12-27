//! Bot-to-Bot messages (`offdesk handoff`, `question`, `reply`) and their delivery state.
//!
//! Same actor model as `terminal_bots`: `X-Offdesk-Terminal-Id` from a non-archived Bot
//! terminal acts as that Bot, no header is the owner. A Bot only lists messages it sent or
//! received; the owner lists all and filters by delivery state (`held`, `failed`, ...).
//! After a message is stored the hub tries to type it at once; a held message is retried by
//! the delivery loop.

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::post,
    Router,
};
use serde::{Deserialize, Serialize};

use super::terminal_bots::{actor_from_headers, bot_err, db_err, err_resp, ApiErr};
use crate::auth::AuthUser;
use crate::db::bot_messages::{self, MessageFilter, MessageRow, SendInput};
use crate::db::now_ms;
use crate::db::terminal_bots::{self, Actor, TERMINAL_ID_HEADER};
use crate::AppState;

#[derive(Deserialize)]
struct SendBody {
    kind: String,
    /// Target Bot id or `@handle` (not used for a reply).
    #[serde(default)]
    to: Option<String>,
    text: String,
    #[serde(default)]
    done_means: Option<String>,
    #[serde(default)]
    title: Option<String>,
    /// Handoff of an existing item (number or id) instead of a new one.
    #[serde(default)]
    item: Option<String>,
    /// Reply: the question's message id (or its short id).
    #[serde(default, alias = "in_reply_to")]
    reply_to: Option<String>,
    /// Optional explicit collaboration chain root id.
    #[serde(default)]
    root_request_id: Option<String>,
    /// Handoff: `general` (default) or `code`.
    #[serde(default)]
    work_kind: Option<String>,
    /// Question or handoff: `new`, `main` or a conversation's id. Missing (an older CLI):
    /// the main conversation.
    #[serde(default)]
    chat: Option<String>,
}

/// Try to deliver what is waiting for this Bot right now: open the new conversations, and
/// type into the ones it has (a no-op while a guard holds). Something for the main
/// conversation of a Bot that is hibernated or failed to wake triggers an on-demand wake.
pub(crate) async fn kick_delivery(state: &AppState, user_id: &str, bot_id: &str) {
    let bot = match state.db.get() {
        Ok(conn) => terminal_bots::get_bot(&conn, user_id, bot_id).ok().flatten(),
        Err(_) => None,
    };
    let Some(bot) = bot else { return };
    let due: Vec<MessageRow> = match state.db.get() {
        Ok(conn) => bot_messages::due_messages(&conn, now_ms())
            .unwrap_or_default()
            .into_iter()
            .filter(|m| m.to_bot_id == bot.id)
            .collect(),
        Err(_) => return,
    };
    if due.iter().any(|m| m.needs_new_chat) {
        crate::bot_chats::open_due(state, Some(&bot.id)).await;
    }
    let mut terminals: Vec<&str> =
        due.iter().filter(|m| !m.needs_new_chat).map(|m| m.to_terminal_id.as_str()).collect();
    terminals.sort_unstable();
    terminals.dedup();
    for terminal_id in terminals {
        if terminal_id.trim().is_empty() {
            state.manager.deliver_due_bot_messages().await;
            continue;
        }
        let is_structured_session = state
            .db
            .get()
            .ok()
            .and_then(|conn| {
                crate::db::agent_sessions::find_session(&conn, terminal_id)
                    .ok()
                    .flatten()
            })
            .is_some();
        if !is_structured_session {
            let sleep_state = state
                .db
                .get()
                .ok()
                .map(|conn| state.manager.terminal_sleep_state(&conn, terminal_id))
                .unwrap_or(offdesk_protocol::BotSleepState::Active);
            if matches!(
                sleep_state,
                offdesk_protocol::BotSleepState::Hibernated | offdesk_protocol::BotSleepState::WakeFailed
            ) {
                let _ = state.manager.ensure_terminal_awake(terminal_id).await;
            }
        }
        state.manager.deliver_bot_messages_for_terminal(terminal_id).await;
    }
}

async fn send(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(body): Json<SendBody>,
) -> Result<(StatusCode, Json<MessageRow>), ApiErr> {
    let msg = {
        let conn = state.db.get().map_err(db_err)?;
        let actor = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
        bot_messages::send_message(
            &conn,
            &auth_user.user_id,
            &actor,
            &SendInput {
                kind: &body.kind,
                to: body.to.as_deref(),
                text: &body.text,
                done_means: body.done_means.as_deref(),
                title: body.title.as_deref(),
                item: body.item.as_deref(),
                reply_to: body.reply_to.as_deref(),
                work_kind: body.work_kind.as_deref(),
                chat: body.chat.as_deref(),
                from_chat: headers.get(TERMINAL_ID_HEADER).and_then(|v| v.to_str().ok()),
                root_request_id: body.root_request_id.as_deref(),
            },
        )
        .map_err(bot_err)?
    };
    if msg.kind == "reply" {
        if let Some(ref reply_to) = msg.reply_to {
            if let Ok(conn) = state.db.get() {
                if let Ok(Some(consult)) =
                    crate::db::embed_sessions::find_consultation_by_question_msg_id(&conn, reply_to)
                {
                    state.manager.notify_embed_consult_replied(&consult.id);
                }
            }
        }
    }
    // Embed consultation replies are marked delivered in `send_message` so they never
    // spam the mother Bot's main terminal.
    if msg.delivery_status != "delivered" {
        kick_delivery(&state, &auth_user.user_id, &msg.to_bot_id).await;
    }
    // Report the state after the attempt.
    let msg = state
        .db
        .get()
        .ok()
        .and_then(|conn| bot_messages::find_message(&conn, &auth_user.user_id, &msg.id).ok().flatten())
        .unwrap_or(msg);
    Ok((StatusCode::CREATED, Json(msg)))
}

#[derive(Deserialize)]
struct ListQuery {
    status: Option<String>,
    bot_id: Option<String>,
    kind: Option<String>,
    limit: Option<i64>,
}

async fn list(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Query(query): Query<ListQuery>,
) -> Result<Json<Vec<MessageRow>>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let actor = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    let non_empty = |s: &Option<String>| s.as_deref().map(str::trim).filter(|v| !v.is_empty()).map(str::to_string);
    // A Bot sees only its own traffic; the owner may narrow to one Bot.
    let involving = match &actor {
        Actor::Bot(id) => Some(id.clone()),
        _ => non_empty(&query.bot_id),
    };
    let rows = bot_messages::list_messages(
        &conn,
        &auth_user.user_id,
        &MessageFilter {
            status: non_empty(&query.status).as_deref(),
            involving_bot: involving.as_deref(),
            kind: non_empty(&query.kind).as_deref(),
            limit: query.limit,
        },
    )
    .map_err(bot_err)?;
    Ok(Json(rows))
}

#[derive(Serialize)]
struct StopChainResponse {
    canceled_messages: usize,
}

/// One-click stop circuit-breaker (`POST /api/bots/{id}/stop-chain`):
/// accepts a Bot id (or its terminal id) and cancels all pending/held Bot messages
/// sharing any active `root_request_id` collaboration chain involving that Bot.
async fn stop_chain(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<StopChainResponse>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let actor = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    let bot = terminal_bots::get_bot(&conn, &auth_user.user_id, &id)
        .map_err(db_err)?
        .filter(|b| b.archived_at.is_none())
        .or_else(|| {
            terminal_bots::find_bot_for_terminal(&conn, &auth_user.user_id, &id)
                .ok()
                .flatten()
        })
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "bot not found"))?;
    if let Actor::Bot(ref caller_id) = actor {
        if caller_id != &bot.id {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "a bot can only stop its own collaboration chain",
            ));
        }
    }
    let canceled_messages =
        bot_messages::cancel_active_chains_for_bot(&conn, &auth_user.user_id, &bot.id)
            .map_err(db_err)?;
    Ok(Json(StopChainResponse { canceled_messages }))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/bot-messages", post(send).get(list))
        .route("/api/bots/{id}/stop-chain", post(stop_chain))
        .route("/api/terminal-bots/{id}/stop-chain", post(stop_chain))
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
    use serde_json::Value;
    use tower::ServiceExt;

    use crate::{
        attach_router::HubRouter,
        auth::sign_jwt,
        db::{
            bot_messages::{
                claim_message, find_message, finish_message, send_message, SendInput,
            },
            terminal_bots::{adopt_terminal, Actor, AdoptRequest},
        },
        machine_manager::MachineManager,
        AppState,
    };

    fn test_state() -> AppState {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            crate::db::users::create_user(&conn, "u1", "test", "u1", "u1", None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "m1",
                "u1",
                "m1",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
        AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool,
            jwt_secret: "secret".into(),
            base_url: "http://localhost:4317".into(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        }
    }

    #[tokio::test]
    async fn stop_chain_route_cancels_active_chain_and_returns_count() {
        let state = test_state();
        let (alpha_id, hop2_id, unrelated_id) = {
            let conn = state.db.get().unwrap();
            for tid in ["t-a", "t-b", "t-c", "t-x", "t-y"] {
                crate::db::terminal_sessions::insert(&conn, tid, "m1", tid, "/tmp", 80, 24).unwrap();
            }
            let a = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest { terminal_id: "t-a", name: "Alpha", role: None, handle: None, space_id: None, is_manager: false },
            )
            .unwrap();
            let b = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest { terminal_id: "t-b", name: "Beta", role: None, handle: None, space_id: None, is_manager: false },
            )
            .unwrap();
            let _c = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest { terminal_id: "t-c", name: "Gamma", role: None, handle: None, space_id: None, is_manager: false },
            )
            .unwrap();
            let x = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest { terminal_id: "t-x", name: "Xray", role: None, handle: None, space_id: None, is_manager: false },
            )
            .unwrap();
            let _y = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest { terminal_id: "t-y", name: "Yankee", role: None, handle: None, space_id: None, is_manager: false },
            )
            .unwrap();

            let m1 = send_message(
                &conn,
                "u1",
                &Actor::Bot(a.id.clone()),
                &SendInput { kind: "question", to: Some("@beta"), text: "Step 1", ..Default::default() },
            )
            .unwrap();
            assert!(claim_message(&conn, &m1.id));
            finish_message(&conn, &m1.id, true).unwrap();

            let m2 = send_message(
                &conn,
                "u1",
                &Actor::Bot(b.id),
                &SendInput { kind: "question", to: Some("@gamma"), text: "Step 2", from_chat: Some("t-b"), ..Default::default() },
            )
            .unwrap();
            let unrelated = send_message(
                &conn,
                "u1",
                &Actor::Bot(x.id),
                &SendInput { kind: "question", to: Some("@yankee"), text: "Other", ..Default::default() },
            )
            .unwrap();
            (a.id, m2.id, unrelated.id)
        };

        let token = sign_jwt("u1", &state.jwt_secret);
        let app = super::router().with_state(state.clone());
        let req = Request::builder()
            .method(Method::POST)
            .uri(format!("/api/bots/{alpha_id}/stop-chain"))
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap();
        let resp = app.oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = to_bytes(resp.into_body(), 64 * 1024).await.unwrap();
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["canceled_messages"], 1);

        let conn = state.db.get().unwrap();
        assert_eq!(find_message(&conn, "u1", &hop2_id).unwrap().unwrap().delivery_status, "canceled");
        assert_eq!(find_message(&conn, "u1", &unrelated_id).unwrap().unwrap().delivery_status, "pending");
    }
}
