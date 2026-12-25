use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::Json,
    routing::{get, post},
    Router,
};
use offdesk_protocol::{AgentRunStatus, BotSleepState};
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::db;
use crate::db::messages::{AgentMessageRow, ListMessagesFilter, NewAgentMessage};
use crate::db::terminal_bots::{BotSessionLink, SpaceScope, TerminalBotRow};
use crate::AppState;

const MAX_BOT_MSG_PROMPT_BODY_CHARS: usize = 16_000;

struct MatchedBot {
    bot: TerminalBotRow,
    explicit_terminal_id: Option<String>,
    sorted_sub_sessions: Vec<BotSessionLink>,
    primary_destroyed: bool,
}

struct ResolvedBotTarget {
    bot_id: String,
    machine_id: String,
    terminal_id: String,
}

fn short_id(id: &str) -> String {
    id.chars().take(8).collect()
}

fn terminal_id_matches(candidate: &str, query: &str) -> bool {
    if candidate.is_empty() || query.is_empty() {
        return false;
    }
    candidate == query || (query.len() >= 6 && candidate.starts_with(query))
}

fn bot_owns_terminal(bot: &TerminalBotRow, sessions: &[BotSessionLink], tid: &str) -> bool {
    terminal_id_matches(&bot.terminal_id, tid)
        || sessions
            .iter()
            .any(|s| terminal_id_matches(&s.terminal_id, tid))
}

fn find_matching_terminal_on_bot(
    bot: &TerminalBotRow,
    sessions: &[BotSessionLink],
    query: &str,
) -> Option<String> {
    if !bot.terminal_id.is_empty() && bot.terminal_id == query {
        return Some(bot.terminal_id.clone());
    }
    if let Some(sub) = sessions.iter().find(|s| !s.terminal_id.is_empty() && s.terminal_id == query)
    {
        return Some(sub.terminal_id.clone());
    }
    if terminal_id_matches(&bot.terminal_id, query) {
        return Some(bot.terminal_id.clone());
    }
    let sub_matches: Vec<&BotSessionLink> = sessions
        .iter()
        .filter(|s| terminal_id_matches(&s.terminal_id, query))
        .collect();
    if sub_matches.len() == 1 {
        return Some(sub_matches[0].terminal_id.clone());
    }
    None
}

fn build_matched_bot(
    conn: &rusqlite::Connection,
    bot: TerminalBotRow,
    explicit_terminal_id: Option<String>,
    mut sessions: Vec<BotSessionLink>,
) -> MatchedBot {
    sessions.retain(|s| s.terminal_id != bot.terminal_id && !s.terminal_id.trim().is_empty());
    sessions.sort_by(|a, b| {
        let a_recent = a.last_message_at.unwrap_or(a.created_at);
        let b_recent = b.last_message_at.unwrap_or(b.created_at);
        b_recent
            .cmp(&a_recent)
            .then_with(|| b.created_at.cmp(&a.created_at))
    });
    let primary_destroyed = !bot.terminal_id.trim().is_empty()
        && db::terminal_sessions::find_by_id(conn, &bot.terminal_id)
            .ok()
            .flatten()
            .is_some_and(|r| r.destroyed_at.is_some());
    MatchedBot {
        bot,
        explicit_terminal_id,
        sorted_sub_sessions: sessions,
        primary_destroyed,
    }
}

/// Resolve whether `to_terminal_id` or `to_label` maps to a non-archived Bot owned by `user_id`,
/// excluding the sender's own Bot if `from_terminal_id` belongs to it.
fn match_bot_target_in_db(
    conn: &rusqlite::Connection,
    user_id: &str,
    to_terminal_id: Option<&str>,
    to_label: Option<&str>,
    from_terminal_id: Option<&str>,
) -> Option<MatchedBot> {
    let bots = db::terminal_bots::list_bots(conn, user_id, SpaceScope::All).ok()?;
    if bots.is_empty() {
        return None;
    }
    let mut sessions_by_bot =
        db::terminal_bots::list_sessions_by_bot(conn, user_id).unwrap_or_default();
    let from_tid = from_terminal_id.map(str::trim).filter(|s| !s.is_empty());

    let is_eligible = |bot: &TerminalBotRow| -> bool {
        if let Some(ft) = from_tid {
            let subs = sessions_by_bot
                .get(&bot.id)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            if bot_owns_terminal(bot, subs, ft) {
                return false;
            }
        }
        true
    };

    // If an explicit `to_terminal_id` was supplied, only match by terminal ownership
    // (never hijack a plain terminal message because its title happens to match a Bot's name).
    if let Some(to_tid) = to_terminal_id.map(str::trim).filter(|s| !s.is_empty()) {
        let mut matches: Vec<(usize, String)> = Vec::new();
        for (idx, bot) in bots.iter().enumerate() {
            if !is_eligible(bot) {
                continue;
            }
            let subs = sessions_by_bot
                .get(&bot.id)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            if let Some(matched_tid) = find_matching_terminal_on_bot(bot, subs, to_tid) {
                matches.push((idx, matched_tid));
            }
        }
        if matches.len() == 1 {
            let (idx, matched_tid) = matches.remove(0);
            let bot = bots.into_iter().nth(idx)?;
            let subs = sessions_by_bot.remove(&bot.id).unwrap_or_default();
            return Some(build_matched_bot(conn, bot, Some(matched_tid), subs));
        }
        return None;
    }

    let raw_label = to_label?.trim();
    if raw_label.is_empty() {
        return None;
    }
    let clean = raw_label.trim_start_matches('@');
    if clean.is_empty() {
        return None;
    }

    // 1. Exact handle / @handle match (case-insensitive)
    if let Some(idx) = bots.iter().position(|b| {
        is_eligible(b) && !b.handle.is_empty() && b.handle.eq_ignore_ascii_case(clean)
    }) {
        let bot = bots.into_iter().nth(idx)?;
        let subs = sessions_by_bot.remove(&bot.id).unwrap_or_default();
        return Some(build_matched_bot(conn, bot, None, subs));
    }

    // 2. Exact bot.id or primary/sub-session terminal_id match (exact or >=6-char unique prefix)
    let mut id_matches: Vec<(usize, Option<String>)> = Vec::new();
    for (idx, bot) in bots.iter().enumerate() {
        if !is_eligible(bot) {
            continue;
        }
        if bot.id == clean {
            id_matches.push((idx, None));
            continue;
        }
        let subs = sessions_by_bot
            .get(&bot.id)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        if let Some(matched_tid) = find_matching_terminal_on_bot(bot, subs, clean) {
            id_matches.push((idx, Some(matched_tid)));
        }
    }
    if id_matches.len() == 1 {
        let (idx, matched_tid) = id_matches.remove(0);
        let bot = bots.into_iter().nth(idx)?;
        let subs = sessions_by_bot.remove(&bot.id).unwrap_or_default();
        return Some(build_matched_bot(conn, bot, matched_tid, subs));
    }

    // 3. Exact Bot display name match (case-insensitive, only if unique)
    let name_matches: Vec<usize> = bots
        .iter()
        .enumerate()
        .filter(|(_, b)| is_eligible(b) && b.name.eq_ignore_ascii_case(clean))
        .map(|(idx, _)| idx)
        .collect();
    if name_matches.len() == 1 {
        let bot = bots.into_iter().nth(name_matches[0])?;
        let subs = sessions_by_bot.remove(&bot.id).unwrap_or_default();
        return Some(build_matched_bot(conn, bot, None, subs));
    }

    None
}

async fn resolve_target_bot_for_message(
    state: &AppState,
    user_id: &str,
    to_terminal_id: Option<&str>,
    to_label: Option<&str>,
    from_terminal_id: Option<&str>,
) -> Option<ResolvedBotTarget> {
    let matched = {
        let conn = state.db.get().ok()?;
        match_bot_target_in_db(&conn, user_id, to_terminal_id, to_label, from_terminal_id)
    }?;

    let target_terminal_id = if let Some(tid) = matched.explicit_terminal_id {
        tid
    } else {
        let primary = matched.bot.terminal_id.trim();
        if !primary.is_empty() && !matched.primary_destroyed {
            if matched.sorted_sub_sessions.is_empty()
                || state
                    .manager
                    .find_user_prompt_target(user_id, primary)
                    .await
                    .is_some()
            {
                primary.to_string()
            } else {
                let mut chosen = None;
                for sub in &matched.sorted_sub_sessions {
                    if state
                        .manager
                        .find_user_prompt_target(user_id, &sub.terminal_id)
                        .await
                        .is_some()
                    {
                        chosen = Some(sub.terminal_id.clone());
                        break;
                    }
                }
                chosen.unwrap_or_else(|| primary.to_string())
            }
        } else {
            let mut chosen = None;
            for sub in &matched.sorted_sub_sessions {
                if state
                    .manager
                    .find_user_prompt_target(user_id, &sub.terminal_id)
                    .await
                    .is_some()
                {
                    chosen = Some(sub.terminal_id.clone());
                    break;
                }
            }
            chosen.or_else(|| {
                matched
                    .sorted_sub_sessions
                    .first()
                    .map(|s| s.terminal_id.clone())
            })?
        }
    };

    Some(ResolvedBotTarget {
        bot_id: matched.bot.id,
        machine_id: matched.bot.machine_id,
        terminal_id: target_terminal_id,
    })
}

fn format_bot_message_prompt(row: &AgentMessageRow) -> String {
    let short_thread = short_id(&row.thread_id);
    let reply_target = row
        .from_terminal_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(short_id)
        .unwrap_or_else(|| row.from_label.clone());
    let body_trimmed = row.body.trim();
    let body_display = if body_trimmed.chars().count() > MAX_BOT_MSG_PROMPT_BODY_CHARS {
        let clipped: String = body_trimmed
            .chars()
            .take(MAX_BOT_MSG_PROMPT_BODY_CHARS)
            .collect();
        format!(
            "{clipped}\n…（消息过长已截断，完整内容请执行：offdesk msg tail --thread {short_thread}）"
        )
    } else {
        body_trimmed.to_string()
    };
    format!(
        "[Offdesk] 收到来自 {} 的消息（thread {}）：\n{}\n\n回复请执行：offdesk msg send --to {} --thread {} \"你的回复\"",
        row.from_label, short_thread, body_display, reply_target, short_thread
    )
}

#[derive(Deserialize)]
struct ListMessagesQuery {
    to: Option<String>,
    to_label: Option<String>,
    channel: Option<String>,
    thread: Option<String>,
    #[serde(default)]
    waiter_terminal_id: Option<String>,
    #[serde(default)]
    unread: bool,
    #[serde(default = "default_limit")]
    limit: usize,
}

#[derive(Serialize)]
struct PostMessageResponse {
    #[serde(flatten)]
    message: AgentMessageRow,
    #[serde(skip_serializing_if = "Option::is_none")]
    wake_suppressed_reason: Option<&'static str>,
}

fn default_limit() -> usize {
    50
}

#[derive(Deserialize)]
struct PostMessageRequest {
    body: String,
    #[serde(default)]
    thread_id: Option<String>,
    #[serde(default)]
    channel: Option<String>,
    #[serde(default)]
    from_terminal_id: Option<String>,
    #[serde(default)]
    from_label: Option<String>,
    #[serde(default)]
    to_terminal_id: Option<String>,
    #[serde(default)]
    to_label: Option<String>,
    #[serde(default)]
    draft_id: Option<String>,
}

#[derive(Deserialize)]
struct MarkReadRequest {
    ids: Vec<String>,
}

type ApiErr = (StatusCode, Json<serde_json::Value>);

fn db_err(e: impl std::fmt::Display) -> ApiErr {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(serde_json::json!({"error": format!("DB error: {e}")})),
    )
}

async fn list_messages(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<ListMessagesQuery>,
) -> Result<Json<Vec<AgentMessageRow>>, ApiErr> {
    if query.waiter_terminal_id.is_some() || query.thread.is_some() {
        state
            .manager
            .record_msg_wait(query.waiter_terminal_id.as_deref(), query.thread.as_deref());
    }
    let conn = state.db.get().map_err(db_err)?;
    let rows = db::messages::list_messages(
        &conn,
        &auth_user.user_id,
        ListMessagesFilter {
            to_terminal_id: query.to.as_deref(),
            to_label: query.to_label.as_deref(),
            channel: query.channel.as_deref(),
            thread_id: query.thread.as_deref(),
            unread_only: query.unread,
            limit: query.limit,
        },
    )
    .map_err(db_err)?;
    Ok(Json(rows))
}

async fn post_message(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<PostMessageRequest>,
) -> Result<Json<PostMessageResponse>, ApiErr> {
    if req.body.trim().is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": "message body must not be empty"})),
        ));
    }

    let resolved_bot = resolve_target_bot_for_message(
        &state,
        &auth_user.user_id,
        req.to_terminal_id.as_deref(),
        req.to_label.as_deref(),
        req.from_terminal_id.as_deref(),
    )
    .await;

    let row = {
        let conn = state.db.get().map_err(db_err)?;
        let req_to_tid = req
            .to_terminal_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let effective_to_terminal_id = resolved_bot
            .as_ref()
            .map(|target| target.terminal_id.as_str())
            .or(req_to_tid);
        db::messages::post_message(
            &conn,
            NewAgentMessage {
                user_id: &auth_user.user_id,
                thread_id: req.thread_id.as_deref(),
                channel: req.channel.as_deref(),
                from_terminal_id: req.from_terminal_id.as_deref(),
                from_label: req.from_label.as_deref().unwrap_or("agent"),
                to_terminal_id: effective_to_terminal_id,
                to_label: req.to_label.as_deref(),
                body: &req.body,
                draft_id: req.draft_id.as_deref(),
            },
        )
        .map_err(db_err)?
    };

    let mut wake_suppressed_reason = row.to_terminal_id.as_deref().and_then(|to_tid| {
        state
            .manager
            .msg_wake_suppression_reason(to_tid, Some(&row.thread_id))
    });

    if let Some(target) = resolved_bot {
        if wake_suppressed_reason != Some("active_waiter") {
            let prompt = format_bot_message_prompt(&row);
            match state
                .manager
                .enqueue_terminal_prompt(&auth_user.user_id, &target.terminal_id, &prompt)
                .await
            {
                Ok(snapshot) => {
                    wake_suppressed_reason = Some("bot_prompt_delivery");
                    let dispatch_machine_id = snapshot
                        .items
                        .last()
                        .map(|item| item.machine_id.clone())
                        .unwrap_or(target.machine_id);
                    let should_dispatch_now = state
                        .db
                        .get()
                        .ok()
                        .map(|conn| {
                            let sleep = state
                                .manager
                                .terminal_sleep_state(&conn, &target.terminal_id);
                            if sleep != BotSleepState::Active {
                                return false;
                            }
                            let is_busy = crate::db::agent_runs::latest_for_terminal(
                                &conn,
                                &target.terminal_id,
                            )
                            .ok()
                            .flatten()
                            .is_some_and(|run| {
                                matches!(
                                    run.status,
                                    AgentRunStatus::Working
                                        | AgentRunStatus::Starting
                                        | AgentRunStatus::Waiting
                                )
                            });
                            !is_busy
                        })
                        .unwrap_or(false);
                    if should_dispatch_now {
                        state
                            .manager
                            .try_dispatch_next_queued_prompt(
                                &auth_user.user_id,
                                &dispatch_machine_id,
                                &target.terminal_id,
                            )
                            .await;
                    }
                }
                Err(err) => {
                    tracing::warn!(
                        bot_id = %target.bot_id,
                        terminal_id = %target.terminal_id,
                        error = ?err,
                        "failed to enqueue bot prompt delivery for agent message"
                    );
                }
            }
        }
    }

    Ok(Json(PostMessageResponse {
        message: row,
        wake_suppressed_reason,
    }))
}

async fn mark_read(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<MarkReadRequest>,
) -> Result<Json<serde_json::Value>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let updated = db::messages::mark_messages_read(&conn, &auth_user.user_id, &req.ids)
        .map_err(db_err)?;
    Ok(Json(serde_json::json!({ "marked": updated })))
}

#[derive(Deserialize)]
struct SendChannelMessageRequest {
    body: String,
    #[serde(default)]
    from_label: Option<String>,
    #[serde(default)]
    thread_id: Option<String>,
}

fn normalize_channel(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with('#') {
        trimmed.to_string()
    } else {
        format!("#{trimmed}")
    }
}

async fn list_channels(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<Vec<String>>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let mut channels: Vec<String> = Vec::new();
    let mut push_unique = |ch: String| {
        if !ch.is_empty() && !channels.iter().any(|c| c.eq_ignore_ascii_case(&ch)) {
            channels.push(ch);
        }
    };

    if let Ok(mut stmt) = conn.prepare(
        "SELECT DISTINCT channel FROM agent_messages
         WHERE user_id = ?1 AND channel IS NOT NULL AND channel != ''
         ORDER BY channel ASC",
    ) {
        if let Ok(rows) = stmt.query_map(rusqlite::params![&auth_user.user_id], |r| {
            r.get::<_, String>(0)
        }) {
            for ch in rows.flatten() {
                push_unique(normalize_channel(&ch));
            }
        }
    }

    if let Ok(sessions) = crate::db::agent_sessions::find_sessions_by_user(&conn, &auth_user.user_id)
    {
        for s in sessions {
            if let Some(proj) = s
                .cwd
                .trim_end_matches('/')
                .rsplit('/')
                .next()
                .filter(|seg| !seg.is_empty())
            {
                push_unique(format!("#{proj}"));
            }
        }
    }

    if channels.is_empty() {
        channels.push("#general".to_string());
    }
    Ok(Json(channels))
}

async fn send_channel_message(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(channel): Path<String>,
    Json(req): Json<SendChannelMessageRequest>,
) -> Result<Json<serde_json::Value>, ApiErr> {
    if req.body.trim().is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": "message body must not be empty"})),
        ));
    }
    let channel = normalize_channel(&channel);
    let from_label = req.from_label.as_deref().unwrap_or("you");
    let row = {
        let conn = state.db.get().map_err(db_err)?;
        db::messages::post_message(
            &conn,
            NewAgentMessage {
                user_id: &auth_user.user_id,
                thread_id: req.thread_id.as_deref(),
                channel: Some(&channel),
                from_terminal_id: None,
                from_label,
                to_terminal_id: None,
                to_label: None,
                body: &req.body,
                draft_id: None,
            },
        )
        .map_err(db_err)?
    };

    let routed_bots = state
        .manager
        .route_channel_message(
            &auth_user.user_id,
            &channel,
            &row.thread_id,
            from_label,
            &req.body,
            0,
        )
        .await;

    Ok(Json(serde_json::json!({
        "message": row,
        "routed_bots": routed_bots,
    })))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/messages", get(list_messages).post(post_message))
        .route("/api/messages/read", post(mark_read))
        .route("/api/chat/channels", get(list_channels))
        .route("/api/chat/channels/{channel}/send", post(send_channel_message))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::attach_router::HubRouter;
    use crate::auth::sign_jwt;
    use crate::machine_manager::MachineManager;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use offdesk_protocol::{
        AgentKey, AgentSignal, HubToMachine, MachineInfo, MachineToHub, RunAgent, TerminalInfo,
        TerminalTitleSource, AGENT_KEYS_CAPABILITY, AGENT_PASTE_CAPABILITY,
        TERMINAL_HIBERNATE_CAPABILITY,
    };
    use std::sync::Arc;
    use tower::ServiceExt;

    fn test_state() -> (AppState, String, String) {
        let path = std::env::temp_dir().join(format!(
            "offdesk-messages-route-test-{}.db",
            uuid::Uuid::new_v4()
        ));
        let pool = crate::db::create_pool(path.to_str().unwrap()).unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            for (uid, mid) in [("user-a", "machine-a"), ("user-b", "machine-b")] {
                crate::db::users::create_user(&conn, uid, "test", uid, uid, None, "admin").unwrap();
                crate::db::machines::ensure_machine_for_user(
                    &conn,
                    mid,
                    uid,
                    mid,
                    Some("linux"),
                    Some("/tmp"),
                )
                .unwrap();
            }
        }
        let jwt_secret = "test-secret".to_string();
        let token_a = sign_jwt("user-a", &jwt_secret);
        let token_b = sign_jwt("user-b", &jwt_secret);
        let state = AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool,
            jwt_secret,
            base_url: "http://localhost:4317".to_string(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        };
        (state, token_a, token_b)
    }

    async fn register_machine(
        state: &AppState,
        machine_id: &str,
        user_id: &str,
        live_terminals: Vec<(&str, &str)>,
    ) -> tokio::sync::mpsc::Receiver<HubToMachine> {
        let (_, rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: machine_id.into(),
                    name: machine_id.into(),
                    os: "linux".into(),
                    home_dir: "/tmp".into(),
                    production: false,
                },
                Some(user_id.into()),
                vec![
                    AGENT_KEYS_CAPABILITY.to_string(),
                    AGENT_PASTE_CAPABILITY.to_string(),
                    TERMINAL_HIBERNATE_CAPABILITY.to_string(),
                ],
            )
            .await;
        if !live_terminals.is_empty() {
            state
                .manager
                .handle_machine_message(
                    machine_id,
                    MachineToHub::ExistingTerminals {
                        terminals: live_terminals
                            .into_iter()
                            .map(|(tid, title)| TerminalInfo {
                                id: tid.into(),
                                machine_id: machine_id.into(),
                                title: title.into(),
                                cwd: "/work".into(),
                                title_source: TerminalTitleSource::None,
                                workspace_group_id: None,
                                cols: 120,
                                rows: 36,
                                reachable: true,
                                attention: None,
                                opened_by: None,
                                last_activity_ms: None,
                                last_message_ms: None,
                                last_said: None,
                                custom_title: None,
                            })
                            .collect(),
                    },
                )
                .await;
        }
        rx
    }

    async fn call(
        state: &AppState,
        token: &str,
        method: &str,
        uri: &str,
        body: Option<serde_json::Value>,
    ) -> (StatusCode, serde_json::Value) {
        let builder = Request::builder()
            .method(method)
            .uri(uri)
            .header("authorization", format!("Bearer {token}"));
        let req = match body {
            Some(v) => builder
                .header("content-type", "application/json")
                .body(Body::from(v.to_string()))
                .unwrap(),
            None => builder.body(Body::empty()).unwrap(),
        };
        let resp = router().with_state(state.clone()).oneshot(req).await.unwrap();
        let status = resp.status();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let parsed = serde_json::from_slice(&bytes).unwrap_or_else(|_| {
            serde_json::json!({ "_raw": String::from_utf8_lossy(&bytes).to_string() })
        });
        (status, parsed)
    }

    fn adopt_bot(
        state: &AppState,
        user_id: &str,
        machine_id: &str,
        terminal_id: &str,
        name: &str,
        handle: &str,
        hibernated: bool,
    ) -> TerminalBotRow {
        let conn = state.db.get().unwrap();
        crate::db::terminal_sessions::insert(
            &conn,
            terminal_id,
            machine_id,
            "agy",
            "/work",
            120,
            36,
        )
        .unwrap();
        let bot = crate::db::terminal_bots::adopt_terminal(
            &conn,
            user_id,
            &crate::db::terminal_bots::AdoptRequest {
                terminal_id,
                name,
                role: None,
                handle: Some(handle),
                space_id: None,
                is_manager: false,
            },
        )
        .unwrap();
        if hibernated {
            let now = crate::db::now_ms();
            crate::db::terminal_sessions::mark_hibernated(&conn, terminal_id, now, "/work", 120, 36)
                .unwrap();
            crate::db::terminal_bots::mark_hibernated(
                &conn,
                &bot.id,
                now,
                r#"{"agent":"antigravity","argv":["agy","--conversation","c1"],"cwd":"/work","cols":120,"rows":36,"bot":true,"manager":false}"#,
                Some("c1"),
                Some("antigravity"),
            )
            .unwrap();
        }
        bot
    }

    #[tokio::test]
    async fn plain_terminal_post_message_to_hibernated_bot_by_handle_backfills_queues_and_wakes() {
        let (state, token_a, _) = test_state();
        let mut rx = register_machine(
            &state,
            "machine-a",
            "user-a",
            vec![("plain-guangdong-1111", "guangdongIndex")],
        )
        .await;

        let bot = adopt_bot(
            &state,
            "user-a",
            "machine-a",
            "term-gefei-9999",
            "格非",
            "gefei",
            true,
        );

        let (status, resp) = call(
            &state,
            &token_a,
            "POST",
            "/api/messages",
            Some(serde_json::json!({
                "body": "帮我看下最新转化数据",
                "thread_id": "e0d12345-aaaa-bbbb-cccc-ddddeeeeffff",
                "from_terminal_id": "plain-guangdong-1111",
                "from_label": "guangdongIndex",
                "to_label": "@gefei"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "unexpected response: {resp}");
        // Backfills `to_terminal_id` with the resolved Bot's terminal_id
        assert_eq!(resp["to_terminal_id"], "term-gefei-9999");
        assert_eq!(resp["wake_suppressed_reason"], "bot_prompt_delivery");

        // Verify `offdesk msg inbox` inside the Bot's terminal sees the message
        let (inbox_status, inbox) = call(
            &state,
            &token_a,
            "GET",
            "/api/messages?to=term-gefei-9999&unread=true",
            None,
        )
        .await;
        assert_eq!(inbox_status, StatusCode::OK);
        let inbox_rows = inbox.as_array().unwrap();
        assert_eq!(inbox_rows.len(), 1);
        assert_eq!(inbox_rows[0]["body"], "帮我看下最新转化数据");

        // Prompt is queued in `terminal_prompt_queue` with body, thread, and reply hint
        let queued = {
            let conn = state.db.get().unwrap();
            crate::db::prompt_queue::list_queued(&conn, "user-a", "term-gefei-9999").unwrap()
        };
        assert_eq!(queued.len(), 1);
        assert!(queued[0].body.contains("[Offdesk] 收到来自 guangdongIndex 的消息（thread e0d12345）："));
        assert!(queued[0].body.contains("帮我看下最新转化数据"));
        assert!(queued[0]
            .body
            .contains("offdesk msg send --to plain-gu --thread e0d12345 \"你的回复\""));

        // Hub sent `WakeTerminal` to wake the hibernated Bot
        let wake_req_id = match rx.try_recv().expect("expected WakeTerminal") {
            HubToMachine::WakeTerminal {
                request_id,
                terminal_id,
                ..
            } => {
                assert_eq!(terminal_id, "term-gefei-9999");
                request_id
            }
            other => panic!("expected WakeTerminal, got {other:?}"),
        };

        // Complete wake lifecycle -> queued prompt flushes via SendAgentKeys!
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalWoke {
                    request_id: wake_req_id,
                    terminal_id: "term-gefei-9999".into(),
                },
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalPromptReady {
                    terminal_id: "term-gefei-9999".into(),
                },
            )
            .await;

        let Some(HubToMachine::SendAgentKeys { terminal_id, keys }) = rx.recv().await else {
            panic!("expected SendAgentKeys flushed on TerminalPromptReady");
        };
        assert_eq!(terminal_id, "term-gefei-9999");
        let sent_text = match &keys[0] {
            AgentKey::Paste(t) | AgentKey::Text(t) => t.as_str(),
            other => panic!("unexpected key: {other:?}"),
        };
        assert!(sent_text.contains("帮我看下最新转化数据"));
        assert!(sent_text.contains("--thread e0d12345"));
        assert_eq!(keys.last(), Some(&AgentKey::Enter));

        let refreshed = {
            let conn = state.db.get().unwrap();
            crate::db::terminal_bots::find_bot_by_id(&conn, &bot.id)
                .unwrap()
                .unwrap()
        };
        assert_eq!(refreshed.sleep_state, BotSleepState::Active);
    }

    #[tokio::test]
    async fn plain_terminal_post_message_to_live_bot_by_terminal_id_dispatches_when_idle_and_queues_when_busy()
    {
        let (state, token_a, _) = test_state();
        let mut rx = register_machine(
            &state,
            "machine-a",
            "user-a",
            vec![
                ("plain-sender-01", "guangdongIndex"),
                ("term-bot-live-01", "agy"),
            ],
        )
        .await;

        let _bot = adopt_bot(
            &state,
            "user-a",
            "machine-a",
            "term-bot-live-01",
            "格非",
            "gefei",
            false,
        );

        // 1. Live & idle Bot -> enqueues and immediately dispatches via SendAgentKeys
        let (status, resp) = call(
            &state,
            &token_a,
            "POST",
            "/api/messages",
            Some(serde_json::json!({
                "body": "直接发给活跃 idle Bot",
                "thread_id": "abc12345-0000",
                "from_terminal_id": "plain-sender-01",
                "from_label": "guangdongIndex",
                "to_terminal_id": "term-bot-live-01",
                "to_label": "agy"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(resp["to_terminal_id"], "term-bot-live-01");
        assert_eq!(resp["wake_suppressed_reason"], "bot_prompt_delivery");

        let Some(HubToMachine::SendAgentKeys { terminal_id, keys }) = rx.try_recv().ok() else {
            panic!("expected immediate SendAgentKeys for live idle Bot");
        };
        assert_eq!(terminal_id, "term-bot-live-01");
        let sent_text = match &keys[0] {
            AgentKey::Paste(t) | AgentKey::Text(t) => t.as_str(),
            other => panic!("unexpected key: {other:?}"),
        };
        assert!(sent_text.contains("直接发给活跃 idle Bot"));
        assert!(sent_text.contains("--thread abc12345"));

        // 2. Mark Bot busy (`AgentSignal::Working`) -> enqueues without interrupting mid-turn
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSignal {
                    terminal_id: "term-bot-live-01".into(),
                    agent: Some(RunAgent::Antigravity),
                    source: "hooks".into(),
                    signal: AgentSignal::Working,
                },
            )
            .await;

        let (status, resp2) = call(
            &state,
            &token_a,
            "POST",
            "/api/messages",
            Some(serde_json::json!({
                "body": "等当前回合结束再处理",
                "thread_id": "def67890-0000",
                "from_terminal_id": "plain-sender-01",
                "from_label": "guangdongIndex",
                "to_terminal_id": "term-bot-live-01"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(resp2["wake_suppressed_reason"], "bot_prompt_delivery");
        assert!(
            rx.try_recv().is_err(),
            "busy Bot must NOT receive immediate SendAgentKeys mid-turn"
        );
        let queued = {
            let conn = state.db.get().unwrap();
            crate::db::prompt_queue::list_queued(&conn, "user-a", "term-bot-live-01").unwrap()
        };
        assert_eq!(queued.len(), 1);
        assert!(queued[0].body.contains("等当前回合结束再处理"));

        // When the Bot transitions to Idle, queued prompt dispatches automatically
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSignal {
                    terminal_id: "term-bot-live-01".into(),
                    agent: Some(RunAgent::Antigravity),
                    source: "hooks".into(),
                    signal: AgentSignal::Idle,
                },
            )
            .await;
        let Some(HubToMachine::SendAgentKeys { terminal_id, keys }) = rx.try_recv().ok() else {
            panic!("expected SendAgentKeys when busy Bot becomes Idle");
        };
        assert_eq!(terminal_id, "term-bot-live-01");
        let sent_text2 = match &keys[0] {
            AgentKey::Paste(t) | AgentKey::Text(t) => t.as_str(),
            other => panic!("unexpected key: {other:?}"),
        };
        assert!(sent_text2.contains("等当前回合结束再处理"));
    }

    #[tokio::test]
    async fn self_send_from_bot_primary_or_subsession_does_not_enqueue_self_loop() {
        let (state, token_a, _) = test_state();
        let mut rx = register_machine(
            &state,
            "machine-a",
            "user-a",
            vec![
                ("term-self-primary", "agy"),
                ("term-self-sub-01", "agy"),
            ],
        )
        .await;

        let bot = adopt_bot(
            &state,
            "user-a",
            "machine-a",
            "term-self-primary",
            "格非",
            "gefei",
            false,
        );
        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_bots::attach_session(
                &conn,
                "user-a",
                &bot.id,
                "term-self-sub-01",
                None,
            )
            .unwrap();
        }

        // Primary sending to @gefei
        let (status, resp1) = call(
            &state,
            &token_a,
            "POST",
            "/api/messages",
            Some(serde_json::json!({
                "body": "self note via handle",
                "from_terminal_id": "term-self-primary",
                "from_label": "gefei",
                "to_label": "@gefei"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert!(resp1.get("wake_suppressed_reason").is_none());

        // Sub-session sending to primary terminal_id
        let (status, resp2) = call(
            &state,
            &token_a,
            "POST",
            "/api/messages",
            Some(serde_json::json!({
                "body": "self note from sub-session",
                "from_terminal_id": "term-self-sub-01",
                "from_label": "gefei",
                "to_terminal_id": "term-self-primary"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert!(resp2.get("wake_suppressed_reason").is_none());

        let conn = state.db.get().unwrap();
        assert!(
            crate::db::prompt_queue::list_queued(&conn, "user-a", "term-self-primary")
                .unwrap()
                .is_empty()
        );
        assert!(
            crate::db::prompt_queue::list_queued(&conn, "user-a", "term-self-sub-01")
                .unwrap()
                .is_empty()
        );
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn non_bot_target_terminal_behaves_identically_without_prompt_enqueue() {
        let (state, token_a, _) = test_state();
        let mut rx = register_machine(
            &state,
            "machine-a",
            "user-a",
            vec![
                ("plain-from-1", "frontend"),
                ("plain-to-2", "agy"),
                ("bot-other-3", "agy"),
            ],
        )
        .await;

        // Even if an unrelated Bot happens to be named "agy", explicit `to_terminal_id`
        // pointing to a non-Bot terminal must NOT hijack delivery to the Bot!
        let _bot = adopt_bot(
            &state,
            "user-a",
            "machine-a",
            "bot-other-3",
            "agy",
            "otherbot",
            false,
        );

        let (status, resp) = call(
            &state,
            &token_a,
            "POST",
            "/api/messages",
            Some(serde_json::json!({
                "body": "plain message",
                "from_terminal_id": "plain-from-1",
                "from_label": "frontend",
                "to_terminal_id": "plain-to-2",
                "to_label": "agy"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(resp["to_terminal_id"], "plain-to-2");
        assert!(resp.get("wake_suppressed_reason").is_none());

        let conn = state.db.get().unwrap();
        assert!(
            crate::db::prompt_queue::list_queued(&conn, "user-a", "plain-to-2")
                .unwrap()
                .is_empty()
        );
        assert!(
            crate::db::prompt_queue::list_queued(&conn, "user-a", "bot-other-3")
                .unwrap()
                .is_empty()
        );
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn active_msg_wait_waiter_suppresses_bot_prompt_enqueue() {
        let (state, token_a, _) = test_state();
        let mut rx = register_machine(
            &state,
            "machine-a",
            "user-a",
            vec![
                ("plain-sender-99", "guangdongIndex"),
                ("term-bot-wait-99", "agy"),
            ],
        )
        .await;

        let _bot = adopt_bot(
            &state,
            "user-a",
            "machine-a",
            "term-bot-wait-99",
            "格非",
            "gefei",
            false,
        );

        // Bot terminal is actively polling `offdesk msg wait --thread th-active-1`
        let (wait_status, _) = call(
            &state,
            &token_a,
            "GET",
            "/api/messages?thread=th-active-1&waiter_terminal_id=term-bot-wait-99",
            None,
        )
        .await;
        assert_eq!(wait_status, StatusCode::OK);

        let (status, resp) = call(
            &state,
            &token_a,
            "POST",
            "/api/messages",
            Some(serde_json::json!({
                "body": "你正在等的回复来了",
                "thread_id": "th-active-1",
                "from_terminal_id": "plain-sender-99",
                "from_label": "guangdongIndex",
                "to_label": "@gefei"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(resp["to_terminal_id"], "term-bot-wait-99");
        assert_eq!(resp["wake_suppressed_reason"], "active_waiter");

        let conn = state.db.get().unwrap();
        assert!(
            crate::db::prompt_queue::list_queued(&conn, "user-a", "term-bot-wait-99")
                .unwrap()
                .is_empty()
        );
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn resolve_target_bot_matches_handle_name_id_prefix_subsession_and_respects_isolation() {
        let (state, _, _) = test_state();
        let _rx = register_machine(
            &state,
            "machine-a",
            "user-a",
            vec![("term-sub-new", "agy")],
        )
        .await;

        let bot_a = adopt_bot(
            &state,
            "user-a",
            "machine-a",
            "1748472c-c6e6-4f22-bf19-13119eb8cb51",
            "运久运营",
            "yunjiu",
            true,
        );
        let _bot_b = adopt_bot(
            &state,
            "user-b",
            "machine-b",
            "user-b-term-0001",
            "OtherUserBot",
            "gefei",
            false,
        );
        let archived = adopt_bot(
            &state,
            "user-a",
            "machine-a",
            "archived-term-0001",
            "OldBot",
            "oldbot",
            false,
        );
        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_bots::archive_bot(&conn, "user-a", &archived.id).unwrap();
            // Attach two sub-sessions to bot_a
            crate::db::terminal_sessions::insert(
                &conn,
                "term-sub-old",
                "machine-a",
                "agy",
                "/work",
                120,
                36,
            )
            .unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-sub-new",
                "machine-a",
                "agy",
                "/work",
                120,
                36,
            )
            .unwrap();
            crate::db::terminal_bots::attach_session(
                &conn,
                "user-a",
                &bot_a.id,
                "term-sub-old",
                None,
            )
            .unwrap();
            crate::db::terminal_bots::attach_session(
                &conn,
                "user-a",
                &bot_a.id,
                "term-sub-new",
                None,
            )
            .unwrap();
            conn.execute(
                "UPDATE terminal_sessions SET last_message_at = 1000 WHERE id = 'term-sub-old'",
                [],
            )
            .unwrap();
            conn.execute(
                "UPDATE terminal_sessions SET last_message_at = 5000 WHERE id = 'term-sub-new'",
                [],
            )
            .unwrap();
        }

        // @handle, handle (case-insensitive), exact name, bot.id, primary prefix, sub-session id
        for label in [
            "@yunjiu",
            "YUNJIU",
            "运久运营",
            bot_a.id.as_str(),
            "1748472c",
        ] {
            let resolved = resolve_target_bot_for_message(
                &state,
                "user-a",
                None,
                Some(label),
                Some("plain-sender"),
            )
            .await
            .unwrap_or_else(|| panic!("expected match for {label}"));
            assert_eq!(resolved.bot_id, bot_a.id);
            assert_eq!(resolved.terminal_id, "1748472c-c6e6-4f22-bf19-13119eb8cb51");
        }

        // Sub-session terminal_id via to_label targets that exact sub-session
        let sub_resolved = resolve_target_bot_for_message(
            &state,
            "user-a",
            None,
            Some("term-sub-old"),
            Some("plain-sender"),
        )
        .await
        .unwrap();
        assert_eq!(sub_resolved.terminal_id, "term-sub-old");

        // Archived Bot and other user's Bot are NOT matched
        assert!(
            resolve_target_bot_for_message(&state, "user-a", None, Some("@oldbot"), None)
                .await
                .is_none()
        );
        assert!(
            resolve_target_bot_for_message(&state, "user-a", None, Some("@gefei"), None)
                .await
                .is_none()
        );

        // When primary terminal is destroyed, falls back to most recently active sub-session
        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_sessions::mark_destroyed(
                &conn,
                "1748472c-c6e6-4f22-bf19-13119eb8cb51",
            )
            .unwrap();
        }
        let fallback = resolve_target_bot_for_message(
            &state,
            "user-a",
            None,
            Some("@yunjiu"),
            Some("plain-sender"),
        )
        .await
        .unwrap();
        assert_eq!(fallback.terminal_id, "term-sub-new");
    }

    #[test]
    fn format_bot_message_prompt_uses_from_terminal_short_id_or_from_label() {
        let with_tid = AgentMessageRow {
            id: "msg-1".into(),
            user_id: "user-a".into(),
            thread_id: "e0d12345-6789-4000-8000-000000000000".into(),
            channel: None,
            from_terminal_id: Some("98765432-aaaa-bbbb-cccc-ddddeeeeffff".into()),
            from_label: "guangdongIndex".into(),
            to_terminal_id: Some("term-gefei".into()),
            to_label: Some("@gefei".into()),
            body: "请汇报今日进度".into(),
            draft_id: None,
            read_at: None,
            created_at: 1,
        };
        assert_eq!(
            format_bot_message_prompt(&with_tid),
            "[Offdesk] 收到来自 guangdongIndex 的消息（thread e0d12345）：\n请汇报今日进度\n\n回复请执行：offdesk msg send --to 98765432 --thread e0d12345 \"你的回复\""
        );

        let without_tid = AgentMessageRow {
            from_terminal_id: None,
            ..with_tid
        };
        assert_eq!(
            format_bot_message_prompt(&without_tid),
            "[Offdesk] 收到来自 guangdongIndex 的消息（thread e0d12345）：\n请汇报今日进度\n\n回复请执行：offdesk msg send --to guangdongIndex --thread e0d12345 \"你的回复\""
        );
    }
}
