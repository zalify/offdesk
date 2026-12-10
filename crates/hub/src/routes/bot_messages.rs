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
use crate::db::terminal_bots::{self, Actor};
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
}

/// Try to type what is waiting for this Bot's terminal right now (a no-op while a guard holds).
/// If the target Bot is hibernated or previously failed to wake, triggers an on-demand wake.
pub(super) async fn kick_delivery(state: &AppState, user_id: &str, bot_id: &str) {
    let bot = match state.db.get() {
        Ok(conn) => terminal_bots::get_bot(&conn, user_id, bot_id).ok().flatten(),
        Err(_) => None,
    };
    if let Some(bot) = bot {
        if matches!(
            bot.sleep_state,
            offdesk_protocol::BotSleepState::Hibernated | offdesk_protocol::BotSleepState::WakeFailed
        ) {
            let _ = state.manager.ensure_bot_awake(&bot.id).await;
        }
        state.manager.deliver_bot_messages_for_terminal(&bot.terminal_id).await;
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
            },
        )
        .map_err(bot_err)?
    };
    kick_delivery(&state, &auth_user.user_id, &msg.to_bot_id).await;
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
