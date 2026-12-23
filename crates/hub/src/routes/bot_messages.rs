//! Bot-to-Bot messages (`offdesk handoff`, `question`, `reply`) and their delivery state.
//!
//! Same actor model as `terminal_bots`: `X-Offdesk-Terminal-Id` from a non-archived Bot
//! terminal acts as that Bot, no header is the owner. A Bot only lists messages it sent or
//! received; the owner lists all and filters by delivery state (`held`, `failed`, ...).
//! After a message is stored the hub tries to type it at once; a held message is retried by
//! the delivery loop.

use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::post,
    Router,
};
use serde::Deserialize;

use super::terminal_bots::{actor_from_headers, bot_err, db_err, ApiErr};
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
    #[serde(default)]
    reply_to: Option<String>,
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

pub fn router() -> Router<AppState> {
    Router::new().route("/api/bot-messages", post(send).get(list))
}
