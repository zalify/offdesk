//! Typing a Bot ask's answer into the Bot's terminal.
//!
//! The prompt queue dispatches on an agent *idle* signal, which comes from hooks that a
//! hand-started agent may never send, so answers don't depend on it. A hub task re-checks
//! every pending delivery every few seconds (`start_bot_ask_delivery_task`); an answer,
//! and an agent idle signal, also trigger an attempt at once. A delivery goes ahead only
//! when every check in `decide_delivery` passes, so nothing is typed into a bare shell
//! (it would run), over a person's typing, or onto a confirmation prompt. It needs no
//! controller lease, and each ask is typed at most once (`bot_asks::claim_delivery`).

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use offdesk_protocol::{
    AgentKey, BotSleepState, HubToMachine, TerminalAttention, AGENT_KEYS_CAPABILITY,
    ROUTINE_RUN_CAPABILITY,
};

use crate::db::bot_asks::{self, BotAskRow};
use crate::db::bot_dossier;
use crate::db::bot_messages;
use crate::db::bot_routines;
use crate::db::terminal_bots;
use crate::db::{agent_runs, now_ms};
use crate::machine_manager::MachineManager;
use crate::prompt_queue::sanitize_prompt_body;

/// Fallback re-check cadence for held deliveries; newly enqueued asks, messages,
/// dossier notices, and orchestration mails wake the loop immediately via `wake_delivery()`.
pub const DELIVERY_TICK: Duration = Duration::from_secs(15);

static DELIVERY_WAKE: std::sync::OnceLock<tokio::sync::Notify> = std::sync::OnceLock::new();

fn delivery_wake() -> &'static tokio::sync::Notify {
    DELIVERY_WAKE.get_or_init(tokio::sync::Notify::new)
}

/// Immediately wake the background delivery task after inserting or answering a
/// Bot ask, Bot message, dossier notice, or orchestration mail.
pub fn wake_delivery() {
    delivery_wake().notify_one();
}

/// How often routines are checked for a due slot.
pub const ROUTINE_TICK: Duration = Duration::from_secs(30);

/// Deferral window (ms) for FYI-only messages (`status` / `remind`) when no urgent
/// message is waiting for the same Bot, allowing bursts to coalesce into one turn.
pub const FYI_COALESCE_WINDOW_MS: i64 = 2_000;
/// Maximum number of due messages combined into a single coalesced delivery payload.
pub const MAX_COALESCE_BATCH: usize = 8;

static DEFER_WAKE_SCHEDULED: AtomicBool = AtomicBool::new(false);

fn schedule_deferred_wake(delay_ms: u64) {
    if DEFER_WAKE_SCHEDULED
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
    {
        let wait = Duration::from_millis(delay_ms.clamp(50, FYI_COALESCE_WINDOW_MS as u64));
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                tokio::time::sleep(wait).await;
                DEFER_WAKE_SCHEDULED.store(false, Ordering::SeqCst);
                wake_delivery();
            });
        } else {
            DEFER_WAKE_SCHEDULED.store(false, Ordering::SeqCst);
        }
    }
}

fn is_fyi_deferrable_kind(kind: &str) -> bool {
    matches!(kind, "status" | "remind")
}

fn is_urgent_kind(kind: &str) -> bool {
    matches!(kind, "question" | "handoff" | "reply" | "review")
}

/// Combine 2..=`MAX_COALESCE_BATCH` due messages for one Bot terminal into a single
/// multi-line `[Offdesk] 收到 N 条通知：` payload.
pub fn format_coalesced_messages(msgs: &[&bot_messages::MessageRow]) -> String {
    let mut lines = Vec::with_capacity(msgs.len() + 1);
    lines.push(format!("[Offdesk] 收到 {} 条通知：", msgs.len()));
    for (idx, msg) in msgs.iter().enumerate() {
        let raw = bot_messages::delivery_text(msg);
        let stripped = raw
            .trim()
            .strip_prefix("[Offdesk]")
            .map(str::trim)
            .unwrap_or_else(|| raw.trim());
        let one_line = sanitize_prompt_body(stripped);
        lines.push(format!("{}. {}", idx + 1, one_line));
    }
    lines.join("\n")
}

/// What the hub knows about a Bot's terminal right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DeliveryContext {
    /// The terminal is known, its machine is connected and can type answers.
    pub reachable: bool,
    /// The node reports a coding agent (claude, codex, agy) running in it.
    pub agent_running: bool,
    /// A person typed into it within the typing guard.
    pub human_typing: bool,
    /// A confirmation prompt is on its screen.
    pub confirmation_on_screen: bool,
    /// Hibernation lifecycle state of the target Bot.
    pub sleep_state: BotSleepState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeliveryDecision {
    Deliver,
    /// Wait; the value is the `delivery_status` to record.
    Hold(&'static str),
}

/// Whether the answer may be typed now. Order matters: a sleeping/waking Bot holds as
/// `held_waking` (never typing into a bare shell or mid-banner), an unreachable terminal is
/// just `pending` (retry), no agent is never typed into, then the human-facing holds.
pub fn decide_delivery(ctx: &DeliveryContext) -> DeliveryDecision {
    match ctx.sleep_state {
        BotSleepState::Hibernating | BotSleepState::Hibernated | BotSleepState::Waking => {
            return DeliveryDecision::Hold("held_waking");
        }
        BotSleepState::WakeFailed => {
            return DeliveryDecision::Hold("pending");
        }
        BotSleepState::Active => {}
    }
    if !ctx.reachable {
        DeliveryDecision::Hold("pending")
    } else if !ctx.agent_running {
        DeliveryDecision::Hold("held_no_agent")
    } else if ctx.human_typing {
        DeliveryDecision::Hold("held_typing")
    } else if ctx.confirmation_on_screen {
        DeliveryDecision::Hold("held_confirmation")
    } else {
        DeliveryDecision::Deliver
    }
}

/// The single line typed into the terminal.
pub fn delivery_line(ask: &BotAskRow) -> String {
    sanitize_prompt_body(&bot_asks::delivery_text(ask))
}

/// A coding agent is in the terminal's foreground: an open run that has started with a
/// known agent.
fn agent_running(conn: &rusqlite::Connection, terminal_id: &str) -> bool {
    matches!(
        agent_runs::latest_for_terminal(conn, terminal_id),
        Ok(Some(run)) if agent_runs::agent_present(&run)
    )
}

impl MachineManager {
    /// One pass over the deliveries that are due. Returns how many were typed.
    pub async fn deliver_due_bot_asks(&self) -> usize {
        self.deliver_bot_asks_matching(None).await
    }

    /// An agent just went idle (or finished) in this terminal: try its deliveries now.
    pub async fn deliver_bot_asks_for_terminal(&self, terminal_id: &str) -> usize {
        self.deliver_bot_asks_matching(Some(terminal_id)).await
    }

    async fn deliver_bot_asks_matching(&self, terminal_id: Option<&str>) -> usize {
        let due = {
            let Ok(conn) = self.db.get() else { return 0 };
            match bot_asks::due_deliveries(&conn, now_ms()) {
                Ok(due) => due,
                Err(error) => {
                    tracing::warn!("bot ask deliveries: {error}");
                    return 0;
                }
            }
        };
        let mut delivered = 0;
        for ask in due
            .into_iter()
            .filter(|ask| terminal_id.map_or(true, |t| t == ask.terminal_id))
        {
            if self.attempt_bot_ask_delivery(&ask).await {
                delivered += 1;
            }
        }
        delivered
    }

    /// What the hub knows about a terminal right now: the machine to type to (if it can)
    /// and the checks `decide_delivery` needs.
    pub(crate) async fn delivery_context(&self, user_id: &str, terminal_id: &str) -> (DeliveryContext, Option<String>) {
        if terminal_id.trim().is_empty() {
            return (
                DeliveryContext {
                    reachable: false,
                    agent_running: false,
                    human_typing: false,
                    confirmation_on_screen: false,
                    sleep_state: BotSleepState::Active,
                },
                None,
            );
        }
        let terminal = self.find_user_terminal(user_id, terminal_id).await;
        let machine_id = terminal.as_ref().map(|t| t.machine_id.clone());
        let can_type = match &machine_id {
            Some(machine_id) => self.machine_supports(machine_id, AGENT_KEYS_CAPABILITY).await,
            None => false,
        };
        let (agent_is_running, sleep_state) = match self.db.get() {
            Ok(conn) => {
                let running = agent_running(&conn, terminal_id);
                let mut sleep = self.terminal_sleep_state(&conn, terminal_id);
                if sleep == BotSleepState::Active
                    && !self.terminal_ready_for_prompt_delivery(&conn, terminal_id)
                {
                    sleep = BotSleepState::Waking;
                }
                (running, sleep)
            }
            Err(_) => (false, BotSleepState::Active),
        };
        let ctx = DeliveryContext {
            reachable: terminal.as_ref().is_some_and(|t| t.reachable) && can_type,
            agent_running: agent_is_running,
            human_typing: self.human_typing_recently(terminal_id),
            confirmation_on_screen: terminal
                .as_ref()
                .is_some_and(|t| t.attention == Some(TerminalAttention::Confirmation)),
            sleep_state,
        };
        (ctx, machine_id)
    }

    pub(crate) async fn type_line(&self, machine_id: &str, terminal_id: &str, line: String) -> bool {
        !line.is_empty()
            && self
                .send_to_machine(
                    machine_id,
                    HubToMachine::SendAgentKeys {
                        terminal_id: terminal_id.to_string(),
                        keys: vec![AgentKey::Text(line), AgentKey::Enter],
                    },
                )
                .await
                .is_ok()
    }

    pub(crate) async fn type_body(&self, machine_id: &str, terminal_id: &str, body: String) -> bool {
        let Some(keys) = self.prompt_keys_for(machine_id, &body).await else {
            return false;
        };
        self.send_to_machine(
            machine_id,
            HubToMachine::SendAgentKeys {
                terminal_id: terminal_id.to_string(),
                keys,
            },
        )
        .await
        .is_ok()
    }

    /// Resolve the structured `(machine_id, agent_session_id)` target for a Bot delivery, or
    /// `None` when the delivery should go through the legacy PTY path.
    ///
    /// Priority:
    /// 1. When `explicit_chat` is supplied (and not `NEW_CHAT`):
    ///    - If it matches an `agent_sessions` row owned by `user_id`, deliver directly to that
    ///      structured clone / side-chat session (even if the owning Bot runs in `pty` mode).
    ///    - If it matches a non-destroyed PTY `terminal_sessions` row that is NOT the Bot's
    ///      primary legacy terminal while the Bot runs in `structured` mode, return `None` so
    ///      delivery goes to that PTY sub-session.
    /// 2. Otherwise (primary conversation, or deleted target falling back to primary): when the
    ///    owning Bot runs in `structured` mode with a non-empty `structured_session_id`, deliver
    ///    to `(bot.machine_id, bot.structured_session_id)`.
    fn resolve_structured_delivery_target(
        conn: &rusqlite::Connection,
        user_id: &str,
        bot_id: &str,
        explicit_chat: Option<&str>,
    ) -> Option<(String, String)> {
        let bot = terminal_bots::get_bot(conn, user_id, bot_id).ok().flatten();
        if let Some(chat_id) = explicit_chat
            .map(str::trim)
            .filter(|c| !c.is_empty() && *c != bot_messages::NEW_CHAT)
        {
            if let Ok(Some(session)) = crate::db::agent_sessions::find_session(conn, chat_id) {
                if session.user_id == user_id {
                    return Some((session.machine_id, session.id));
                }
            }
            let is_primary_legacy_pty_for_structured_bot = bot.as_ref().is_some_and(|b| {
                b.runtime_mode == "structured"
                    && !b.terminal_id.is_empty()
                    && b.terminal_id == chat_id
            });
            if !is_primary_legacy_pty_for_structured_bot {
                if let Ok(Some(ts)) = crate::db::terminal_sessions::find_by_id(conn, chat_id) {
                    if ts.destroyed_at.is_none() {
                        return None;
                    }
                }
            }
        }
        let bot = bot?;
        if bot.runtime_mode != "structured" {
            return None;
        }
        let sid = bot.structured_session_id.filter(|s| !s.trim().is_empty())?;
        Some((bot.machine_id, sid))
    }

    /// Try to type one answered or skipped ask. True if it was sent.
    pub async fn attempt_bot_ask_delivery(&self, ask: &BotAskRow) -> bool {
        // Deliver via the originating structured clone/side-chat session when `ask.terminal_id`
        // is an `agent_session`, or via the Bot's primary structured session when targeting the
        // main conversation of a structured Bot (auto-resuming if dormant).
        let structured_target = self.db.get().ok().and_then(|conn| {
            Self::resolve_structured_delivery_target(
                &conn,
                &ask.user_id,
                &ask.bot_id,
                Some(&ask.terminal_id),
            )
        });
        if let Some((machine_id, structured_sid)) = structured_target {
            let online = self.user_can_access_machine(&ask.user_id, &machine_id).await;
            if !online {
                if let Ok(conn) = self.db.get() {
                    let _ = bot_asks::set_delivery_status(&conn, &ask.id, "pending");
                }
                return false;
            }
            if !self.reserve_delivery_slot(&structured_sid) {
                return false;
            }
            let claimed = self
                .db
                .get()
                .ok()
                .and_then(|conn| bot_asks::claim_delivery(&conn, &ask.id).ok())
                .unwrap_or(false);
            if !claimed {
                return false;
            }
            let sent = self
                .deliver_to_structured_session(
                    &ask.user_id,
                    &structured_sid,
                    delivery_line(ask),
                    None,
                )
                .await
                .is_ok();
            if let Ok(conn) = self.db.get() {
                let _ = bot_asks::finish_delivery(&conn, &ask.id, sent);
            }
            return sent;
        }

        let (ctx, machine_id) = self.delivery_context(&ask.user_id, &ask.terminal_id).await;
        if ctx.sleep_state == BotSleepState::Hibernated {
            let status = match self.ensure_terminal_awake(&ask.terminal_id).await {
                Ok(_) => "held_waking",
                Err(_) => "pending",
            };
            if let Ok(conn) = self.db.get() {
                let _ = bot_asks::set_delivery_status(&conn, &ask.id, status);
            }
            return false;
        }
        let Ok(conn) = self.db.get() else { return false };
        match decide_delivery(&ctx) {
            DeliveryDecision::Hold(status) => {
                let _ = bot_asks::set_delivery_status(&conn, &ask.id, status);
                false
            }
            DeliveryDecision::Deliver => {
                let Some(machine_id) = machine_id else { return false };
                // One delivery at a time per terminal; this one waits for the next pass.
                if !self.reserve_delivery_slot(&ask.terminal_id) {
                    return false;
                }
                // Whoever claims it types it; a concurrent attempt loses here.
                if !bot_asks::claim_delivery(&conn, &ask.id).unwrap_or(false) {
                    return false;
                }
                let sent = self.type_line(&machine_id, &ask.terminal_id, delivery_line(ask)).await;
                let _ = bot_asks::finish_delivery(&conn, &ask.id, sent);
                sent
            }
        }
    }

    /// One pass over the dossier notices that are due. Returns how many were typed.
    pub async fn deliver_due_dossier_notices(&self) -> usize {
        self.deliver_dossier_notices_matching(None).await
    }

    /// An agent just went idle (or finished) in this terminal: try its dossier notice now.
    pub async fn deliver_dossier_notices_for_terminal(&self, terminal_id: &str) -> usize {
        self.deliver_dossier_notices_matching(Some(terminal_id)).await
    }

    async fn deliver_dossier_notices_matching(&self, terminal_id: Option<&str>) -> usize {
        let due = {
            let Ok(conn) = self.db.get() else { return 0 };
            match bot_dossier::due_notices(&conn, now_ms()) {
                Ok(due) => due,
                Err(error) => {
                    tracing::warn!("dossier notices: {error}");
                    return 0;
                }
            }
        };
        let mut delivered = 0;
        for notice in due.into_iter().filter(|n| terminal_id.map_or(true, |t| t == n.terminal_id)) {
            if self.attempt_dossier_notice_delivery(&notice).await {
                delivered += 1;
            }
        }
        delivered
    }

    /// Same guards as an ask answer (`decide_delivery`), same atomic claim.
    /// IMPORTANT: Dossier notices NEVER wake a hibernated Bot!
    pub async fn attempt_dossier_notice_delivery(&self, notice: &bot_dossier::NoticeRow) -> bool {
        let structured_target = self.db.get().ok().and_then(|conn| {
            // If this notice explicitly targets a structured sub-session (`agent_sessions.id`),
            // deliver directly to that session instead of funneling into the primary Bot.
            if let Ok(Some(sess)) =
                crate::db::agent_sessions::find_session(&conn, &notice.terminal_id)
            {
                if sess.user_id == notice.user_id {
                    let is_live =
                        !crate::machine_manager::is_structured_session_inactive(&sess.status);
                    return Some((sess.machine_id, sess.id, is_live));
                }
            }
            let bot = terminal_bots::get_bot(&conn, &notice.user_id, &notice.bot_id)
                .ok()
                .flatten()?;
            // Only map the Bot's PRIMARY legacy terminal to `bot.structured_session_id`.
            // Secondary / hibernated PTY sub-sessions must not funnel duplicate notices into
            // the main structured chat.
            if bot.terminal_id != notice.terminal_id || bot.runtime_mode != "structured" {
                return None;
            }
            let sid = bot.structured_session_id.filter(|s| !s.trim().is_empty())?;
            let is_live = crate::db::agent_sessions::find_session(&conn, &sid)
                .ok()
                .flatten()
                .is_some_and(|s| !crate::machine_manager::is_structured_session_inactive(&s.status));
            Some((bot.machine_id, sid, is_live))
        });
        if let Some((machine_id, structured_sid, is_live)) = structured_target {
            // Never wake a dormant structured Bot for a dossier notice; its dossier will
            // be injected automatically via `system_prompt_extra` on next resume.
            if !is_live || !self.user_can_access_machine(&notice.user_id, &machine_id).await {
                if let Ok(conn) = self.db.get() {
                    let _ = bot_dossier::set_notice_status(&conn, &notice.id, "pending");
                }
                return false;
            }
            if !self.reserve_delivery_slot(&structured_sid) {
                return false;
            }
            let claimed = self
                .db
                .get()
                .ok()
                .is_some_and(|conn| bot_dossier::claim_notice(&conn, &notice.id));
            if !claimed {
                return false;
            }
            let line = sanitize_prompt_body(&bot_dossier::notice_text(&notice.bot_name, notice.version));
            let sent = self
                .deliver_to_structured_session(&notice.user_id, &structured_sid, line, None)
                .await
                .is_ok();
            if let Ok(conn) = self.db.get() {
                let _ = bot_dossier::finish_notice(&conn, &notice.id, sent);
            }
            return sent;
        }

        let (ctx, machine_id) = self.delivery_context(&notice.user_id, &notice.terminal_id).await;
        let Ok(conn) = self.db.get() else { return false };
        if ctx.sleep_state == BotSleepState::Hibernated {
            let _ = bot_dossier::set_notice_status(&conn, &notice.id, "pending");
            return false;
        }
        match decide_delivery(&ctx) {
            DeliveryDecision::Hold(status) => {
                let _ = bot_dossier::set_notice_status(&conn, &notice.id, status);
                false
            }
            DeliveryDecision::Deliver => {
                let Some(machine_id) = machine_id else { return false };
                if !self.reserve_delivery_slot(&notice.terminal_id) {
                    return false;
                }
                if !bot_dossier::claim_notice(&conn, &notice.id) {
                    return false;
                }
                let line = sanitize_prompt_body(&bot_dossier::notice_text(&notice.bot_name, notice.version));
                let sent = self.type_line(&machine_id, &notice.terminal_id, line).await;
                let _ = bot_dossier::finish_notice(&conn, &notice.id, sent);
                sent
            }
        }
    }

    /// One pass over the Bot-to-Bot messages that are due. Returns how many were typed.
    pub async fn deliver_due_bot_messages(&self) -> usize {
        self.deliver_bot_messages_matching(None).await
    }

    /// An agent just went idle (or a message was just queued): try this terminal's messages now.
    pub async fn deliver_bot_messages_for_terminal(&self, terminal_id: &str) -> usize {
        self.deliver_bot_messages_matching(Some(terminal_id)).await
    }

    async fn deliver_bot_messages_matching(&self, terminal_id: Option<&str>) -> usize {
        let now = now_ms();
        let (due, owner_bot_id) = {
            let Ok(conn) = self.db.get() else { return 0 };
            let due = match bot_messages::due_messages(&conn, now) {
                Ok(due) => due,
                Err(error) => {
                    tracing::warn!("bot messages: {error}");
                    return 0;
                }
            };
            let owner_bot_id = terminal_id.and_then(|tid| {
                terminal_bots::find_active_bot_by_terminal(&conn, tid)
                    .ok()
                    .flatten()
                    .or_else(|| {
                        terminal_bots::find_active_bot_by_structured_session(&conn, tid)
                            .ok()
                            .flatten()
                    })
                    .map(|b| b.id)
            });
            (due, owner_bot_id)
        };

        // Messages waiting for a new conversation belong to `bot_chats`, never typed here.
        let filtered: Vec<bot_messages::MessageRow> = due
            .into_iter()
            .filter(|m| {
                !m.needs_new_chat
                    && terminal_id.map_or(true, |t| {
                        t == m.to_terminal_id || owner_bot_id.as_deref() == Some(m.to_bot_id.as_str())
                    })
            })
            .collect();

        // Separate `context_handoff` and `group_turn` messages (never coalesced: group turns
        // carry multiline `<quoted_room_history>` or exact `/compact` commands) from coalescable
        // messages, and track per-Bot urgency so FYI-only bursts defer briefly when no urgent mail waits.
        let mut uncoalesced: Vec<bot_messages::MessageRow> = Vec::new();
        let mut has_urgent_by_bot: HashMap<String, bool> = HashMap::new();
        let mut group_order: Vec<(String, String)> = Vec::new();
        let mut groups: HashMap<(String, String), Vec<bot_messages::MessageRow>> = HashMap::new();

        for msg in filtered {
            if matches!(msg.kind.as_str(), "context_handoff" | "group_turn") {
                uncoalesced.push(msg);
                continue;
            }
            if is_urgent_kind(&msg.kind) {
                has_urgent_by_bot.insert(msg.to_bot_id.clone(), true);
            }
            let key = (msg.to_bot_id.clone(), msg.to_terminal_id.clone());
            if !groups.contains_key(&key) {
                group_order.push(key.clone());
            }
            groups.entry(key).or_default().push(msg);
        }

        let mut delivered = 0usize;
        let mut min_defer_ms: Option<u64> = None;

        for key in group_order {
            let Some(msgs) = groups.remove(&key) else {
                continue;
            };
            let has_urgent = has_urgent_by_bot.get(&key.0).copied().unwrap_or(false);
            let all_fyi_deferrable = msgs.iter().all(|m| is_fyi_deferrable_kind(&m.kind));
            if !has_urgent && all_fyi_deferrable {
                let oldest_created = msgs.iter().map(|m| m.created_at).min().unwrap_or(now);
                let age_ms = now.saturating_sub(oldest_created);
                if age_ms >= 0 && age_ms < FYI_COALESCE_WINDOW_MS {
                    let remaining = (FYI_COALESCE_WINDOW_MS - age_ms) as u64;
                    min_defer_ms = Some(min_defer_ms.map_or(remaining, |cur| cur.min(remaining)));
                    continue;
                }
            }
            let batch_len = msgs.len().min(MAX_COALESCE_BATCH);
            delivered += self.attempt_bot_message_batch_delivery(&msgs[..batch_len]).await;
        }

        for msg in uncoalesced {
            if self.attempt_bot_message_delivery(&msg).await {
                delivered += 1;
            }
        }

        if let Some(delay_ms) = min_defer_ms {
            schedule_deferred_wake(delay_ms);
        }

        delivered
    }

    /// Resolve the target terminal, delivery context, and machine for a Bot message (with
    /// sub-session fallback and destroyed-primary promotion to `needs_new_chat`).
    async fn resolve_bot_message_target(
        &self,
        msg: &bot_messages::MessageRow,
    ) -> Option<(String, DeliveryContext, Option<String>)> {
        let mut target_terminal_id = msg.to_terminal_id.clone();
        let (mut ctx, mut machine_id) = self.delivery_context(&msg.user_id, &target_terminal_id).await;
        // Isolated group turns (`chat = Some(session_terminal_id)`) must deliver ONLY to
        // their bound sub-session (auto-waking it if hibernated) and NEVER fall back to
        // the Bot's main terminal or another unrelated sub-session.
        if msg.kind == "group_turn" && msg.chat.is_some() {
            return Some((target_terminal_id, ctx, machine_id));
        }
        // When a Bot's primary `terminal_id` is gone/unreachable (not hibernated), fall back
        // to the Bot's sub-sessions in `terminal_bot_sessions` so inter-bot handoffs/questions
        // never strand in `pending` forever:
        //   1. Prefer an immediately deliverable live sub-session (or any reachable live one);
        //   2. Else if a sub-session is already waking/hibernating, hold on it (single-flight);
        //   3. Else wake the most recently active hibernated sub-session;
        //   4. Else if the primary is permanently destroyed and the Bot's machine is online with
        //      agent-start support (and this isn't a passive `context_handoff`), promote the
        //      message to open a fresh Bot chat.
        if ctx.sleep_state == BotSleepState::Active && !ctx.reachable {
            let mut candidates = self
                .db
                .get()
                .ok()
                .and_then(|conn| terminal_bots::list_sessions_by_bot(&conn, &msg.user_id).ok())
                .and_then(|mut map| map.remove(&msg.to_bot_id))
                .unwrap_or_default()
                .into_iter()
                .filter(|s| s.terminal_id != target_terminal_id)
                .collect::<Vec<_>>();
            candidates.sort_by(|a, b| {
                let a_recent = a.last_message_at.unwrap_or(a.created_at);
                let b_recent = b.last_message_at.unwrap_or(b.created_at);
                b_recent
                    .cmp(&a_recent)
                    .then_with(|| b.created_at.cmp(&a.created_at))
            });

            let mut found_deliverable = false;
            let mut best_reachable: Option<(String, DeliveryContext, Option<String>)> = None;
            let mut best_waking: Option<(String, DeliveryContext, Option<String>)> = None;
            let mut best_hibernated: Option<(String, DeliveryContext, Option<String>)> = None;

            for session in candidates {
                let sid = session.terminal_id;
                let (alt_ctx, alt_machine) = self.delivery_context(&msg.user_id, &sid).await;
                if alt_ctx.sleep_state == BotSleepState::Active && alt_ctx.reachable {
                    if matches!(decide_delivery(&alt_ctx), DeliveryDecision::Deliver) {
                        target_terminal_id = sid;
                        ctx = alt_ctx;
                        machine_id = alt_machine;
                        found_deliverable = true;
                        break;
                    }
                    if best_reachable.is_none() {
                        best_reachable = Some((sid, alt_ctx, alt_machine));
                    }
                } else if matches!(
                    alt_ctx.sleep_state,
                    BotSleepState::Waking | BotSleepState::Hibernating
                ) {
                    if best_waking.is_none() {
                        best_waking = Some((sid, alt_ctx, alt_machine));
                    }
                } else if alt_ctx.sleep_state == BotSleepState::Hibernated {
                    if best_hibernated.is_none() {
                        best_hibernated = Some((sid, alt_ctx, alt_machine));
                    }
                }
            }

            if !found_deliverable {
                if let Some((sid, alt_ctx, alt_machine)) =
                    best_reachable.or(best_waking).or(best_hibernated)
                {
                    target_terminal_id = sid;
                    ctx = alt_ctx;
                    machine_id = alt_machine;
                } else if msg.kind != "context_handoff" {
                    // No live, waking, or hibernated sub-session exists. If the primary
                    // terminal was permanently destroyed and the Bot's machine can spawn a
                    // fresh chat, promote this message to `needs_new_chat` instead of stranding.
                    let primary_destroyed_bot = self.db.get().ok().and_then(|conn| {
                        let primary_missing_or_destroyed = msg.to_terminal_id.trim().is_empty()
                            || crate::db::terminal_sessions::find_by_id(&conn, &msg.to_terminal_id)
                                .ok()
                                .flatten()
                                .is_some_and(|r| r.destroyed_at.is_some());
                        if !primary_missing_or_destroyed {
                            return None;
                        }
                        terminal_bots::get_bot(&conn, &msg.user_id, &msg.to_bot_id)
                            .ok()
                            .flatten()
                    });
                    if let Some(bot) = primary_destroyed_bot {
                        if self.user_can_access_machine(&bot.user_id, &bot.machine_id).await
                            && self
                                .machine_supports(
                                    &bot.machine_id,
                                    offdesk_protocol::AGENT_START_CAPABILITY,
                                )
                                .await
                        {
                            if let Ok(conn) = self.db.get() {
                                let _ = conn.execute(
                                    "UPDATE bot_messages SET needs_new_chat = 1, delivery_status = 'pending', delivery_updated_at = ?1 WHERE id = ?2",
                                    rusqlite::params![now_ms(), &msg.id],
                                );
                            }
                            crate::bot_chats::wake_chats();
                            return None;
                        }
                    }
                }
            }
        }
        Some((target_terminal_id, ctx, machine_id))
    }

    /// Same guards as an ask answer (`decide_delivery`), same atomic claim and one-at-a-time slot.
    pub async fn attempt_bot_message_delivery(&self, msg: &bot_messages::MessageRow) -> bool {
        self.attempt_bot_message_batch_delivery(std::slice::from_ref(msg)).await > 0
    }

    /// Deliver 1..=`MAX_COALESCE_BATCH` messages for the same `(to_bot_id, to_terminal_id)`
    /// in one guarded delivery slot. When 2+ messages are claimed together they are combined
    /// into a single `[Offdesk] 收到 N 条通知：` payload and marked delivered together.
    pub async fn attempt_bot_message_batch_delivery(
        &self,
        msgs: &[bot_messages::MessageRow],
    ) -> usize {
        let Some(lead) = msgs.first() else { return 0 };

        // Deliver through a structured `agent_session` when either:
        // - `lead.chat` targets a structured clone / side chat (`agent_sessions`), even if the
        //   owning Bot's primary runtime is `pty`; or
        // - `lead.chat` is `None` (primary conversation) and the owning Bot runs in `structured`
        //   mode.
        // Conversely, when `lead.chat` targets a live PTY sub-session (`terminal_sessions`),
        // return `None` so delivery uses the PTY path for that sub-session instead of hijacking
        // it into the main Bot's `structured_session_id`.
        let structured_target = self.db.get().ok().and_then(|conn| {
            Self::resolve_structured_delivery_target(
                &conn,
                &lead.user_id,
                &lead.to_bot_id,
                lead.chat.as_deref(),
            )
        });
        if let Some((machine_id, structured_sid)) = structured_target {
            // Defer non-urgent reminders / status FYIs while a structured Bot is busy on a
            // long-running turn so periodic `every_minutes` reminders deduplicate cleanly
            // instead of piling up in the agent's prompt queue. They are delivered as soon
            // as `AgentSessionUpdate(Idle)` wakes delivery.
            let all_deferrable = msgs.iter().all(|m| {
                is_fyi_deferrable_kind(&m.kind)
                    || (m.kind == "notice" && m.text.starts_with("[Offdesk] 定时提醒「"))
            });
            if all_deferrable {
                let is_working = self
                    .db
                    .get()
                    .ok()
                    .and_then(|conn| {
                        crate::db::agent_sessions::find_session(&conn, &structured_sid)
                            .ok()
                            .flatten()
                    })
                    .is_some_and(|row| row.status == "working");
                if is_working {
                    if let Ok(conn) = self.db.get() {
                        for m in msgs {
                            let _ = bot_messages::set_message_status(&conn, &m.id, "pending");
                        }
                    }
                    return 0;
                }
            }
            let online = self.user_can_access_machine(&lead.user_id, &machine_id).await;
            if !online {
                if let Ok(conn) = self.db.get() {
                    for m in msgs {
                        let _ = bot_messages::set_message_status(&conn, &m.id, "pending");
                    }
                }
                return 0;
            }
            if !self.reserve_delivery_slot(&structured_sid) {
                return 0;
            }
            let claimed: Vec<&bot_messages::MessageRow> = {
                let Ok(conn) = self.db.get() else { return 0 };
                let mut claimed = Vec::with_capacity(msgs.len());
                for m in msgs {
                    if bot_messages::claim_message(&conn, &m.id) {
                        claimed.push(m);
                    }
                }
                claimed
            };
            if claimed.is_empty() {
                return 0;
            }
            let payload = if claimed.len() == 1 {
                bot_messages::delivery_text(claimed[0])
            } else {
                format_coalesced_messages(&claimed)
            };
            let sent = self
                .deliver_to_structured_session(&lead.user_id, &structured_sid, payload, None)
                .await
                .is_ok();
            if let Ok(conn) = self.db.get() {
                for m in &claimed {
                    let _ = bot_messages::finish_message(&conn, &m.id, sent);
                }
            }
            return if sent { claimed.len() } else { 0 };
        }

        let Some((target_terminal_id, mut ctx, machine_id)) =
            self.resolve_bot_message_target(lead).await
        else {
            return 0;
        };

        if ctx.sleep_state == BotSleepState::Hibernated {
            // Passive runtime-switch handoff waits for the Bot to wake on demand rather than
            // overriding `wake: false` on a hibernated Bot.
            if lead.kind == "context_handoff" {
                return 0;
            }
            let status = match self.ensure_terminal_awake(&target_terminal_id).await {
                Ok(_) => "held_waking",
                Err(_) => "pending",
            };
            if let Ok(conn) = self.db.get() {
                for m in msgs {
                    let _ = bot_messages::set_message_status(&conn, &m.id, status);
                }
            }
            return 0;
        }
        let Ok(conn) = self.db.get() else { return 0 };
        // The person's comment on a task goes on with it after its agent handed it over
        let waiting_for_again = !ctx.agent_running
            && msgs.iter().any(|m| m.task_ref.is_some())
            && self
                .agents_waiting(&conn)
                .is_ok_and(|waiting| waiting.contains(&target_terminal_id));
        ctx.agent_running |= waiting_for_again;
        match decide_delivery(&ctx) {
            DeliveryDecision::Hold(status) => {
                for m in msgs {
                    let _ = bot_messages::set_message_status(&conn, &m.id, status);
                }
                0
            }
            DeliveryDecision::Deliver => {
                let Some(machine_id) = machine_id else { return 0 };
                if !self.reserve_delivery_slot(&target_terminal_id) {
                    return 0;
                }
                let mut claimed: Vec<&bot_messages::MessageRow> = Vec::with_capacity(msgs.len());
                for m in msgs {
                    if bot_messages::claim_message(&conn, &m.id) {
                        claimed.push(m);
                    }
                }
                if claimed.is_empty() {
                    return 0;
                }
                if waiting_for_again {
                    for m in &claimed {
                        if let Some(task_ref) = m.task_ref.as_deref() {
                            self.take_up_again(&conn, &m.user_id, &target_terminal_id, task_ref);
                        }
                    }
                }
                let sent = if claimed.len() == 1 {
                    let raw = bot_messages::delivery_text(claimed[0]);
                    if claimed[0].kind == "group_turn"
                        || claimed[0].kind == "context_handoff"
                        || raw.contains('\n')
                        || raw.chars().count() > crate::prompt_queue::PASTE_THRESHOLD_CHARS
                    {
                        self.type_body(&machine_id, &target_terminal_id, raw).await
                    } else {
                        let line = sanitize_prompt_body(&raw);
                        self.type_line(&machine_id, &target_terminal_id, line).await
                    }
                } else {
                    let payload = format_coalesced_messages(&claimed);
                    self.type_body(&machine_id, &target_terminal_id, payload).await
                };
                for m in &claimed {
                    let _ = bot_messages::finish_message(&conn, &m.id, sent);
                }
                if sent { claimed.len() } else { 0 }
            }
        }
    }

    /// One routine scheduler pass at `now` (ms). Reminder lines it queues go through the same
    /// guarded delivery loop; this also tries them at once. Returns what the pass did.
    pub async fn tick_bot_routines(&self, now: i64) -> bot_routines::TickReport {
        let report = {
            let Ok(conn) = self.db.get() else { return Default::default() };
            match bot_routines::tick(&conn, now) {
                Ok(report) => report,
                Err(error) => {
                    tracing::warn!("bot routines: {error}");
                    return Default::default();
                }
            }
        };
        let digest_queued = self.tick_improvement_digests(now).await;
        if report.queued_notices > 0 || digest_queued > 0 {
            self.deliver_due_bot_messages().await;
        }
        for job in &report.jobs {
            self.dispatch_routine_job(job).await;
        }
        report
    }

    /// Lightweight zero-LLM improvement digest pass: queues a summary notice to each
    /// maintainer Bot that has qualified improvements due. Does nothing when no digests
    /// are due.
    pub async fn tick_improvement_digests(&self, now: i64) -> usize {
        let Ok(conn) = self.db.get() else { return 0 };
        let digests = match crate::db::bot_improvements::collect_due_digests(&conn, now) {
            Ok(d) => d,
            Err(error) => {
                tracing::warn!("bot improvements digest check: {error}");
                return 0;
            }
        };
        if digests.is_empty() {
            return 0;
        }
        let mut queued = 0;
        for digest in digests {
            match bot_messages::queue_line_notice(
                &conn,
                &digest.user_id,
                &digest.maintainer_bot_id,
                &digest.message,
            ) {
                Ok(true) => {
                    queued += 1;
                    if let Err(error) =
                        crate::db::bot_improvements::mark_digest_sent(&conn, &digest, now)
                    {
                        tracing::warn!("bot improvements mark_digest_sent: {error}");
                    }
                }
                Ok(false) => {}
                Err(error) => {
                    tracing::warn!(
                        "bot improvements queue_line_notice for {}: {error}",
                        digest.maintainer_bot_id
                    );
                }
            }
        }
        queued
    }

    /// Send a claimed patrol, tidy, or study run to its Bot's machine. When that is not
    /// possible (machine offline, or a node too old to know `RunRoutine`) the run fails at
    /// once; when it is, the run waits for `finish_routine_run` or for the hub's timeout.
    pub async fn dispatch_routine_job(&self, job: &bot_routines::RoutineJob) {
        let why = if !self.machine_supports(&job.machine_id, ROUTINE_RUN_CAPABILITY).await {
            Some("the Bot's machine is offline or its node is too old to run patrol/tidy/study routines".to_string())
        } else {
            let message = HubToMachine::RunRoutine {
                run_id: job.run_id.clone(),
                terminal_id: job.terminal_id.clone(),
                cwd: job.cwd.clone(),
                prompt: job.prompt.clone(),
                mode: job.mode,
            };
            self.send_to_machine(&job.machine_id, message).await.err().map(|e| format!("could not reach the Bot's machine: {e}"))
        };
        if let Some(why) = why {
            self.finish_routine_run(&job.run_id, None, false, &why).await;
        }
    }

    /// The end of a patrol, tidy, or memory-extraction run: the node's `RoutineResult`, or a
    /// failure the hub found. A result from a machine other than the Bot's, or for a run that
    /// already ended, is ignored.
    pub async fn finish_routine_run(&self, run_id: &str, from_machine: Option<&str>, ok: bool, output: &str) {
        let Ok(conn) = self.db.get() else { return };
        let now = now_ms();
        match bot_routines::complete_run(&conn, run_id, from_machine, ok, output, now) {
            Ok(Some(_)) => {}
            Ok(None) => {
                if let Err(error) = crate::db::bot_memory_extract::complete_extract_job(
                    &conn,
                    run_id,
                    from_machine,
                    ok,
                    output,
                    now,
                ) {
                    tracing::warn!("bot memory extract result: {error}");
                }
            }
            Err(error) => {
                tracing::warn!("bot routine result: {error}");
            }
        }
    }

    /// The hub task that runs due routines (`ROUTINE_TICK`).
    pub fn start_bot_routine_task(self: &Arc<Self>) {
        let manager = Arc::clone(self);
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(ROUTINE_TICK);
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                interval.tick().await;
                manager.tick_bot_routines(now_ms()).await;
            }
        });
    }

    /// The hub task that keeps retrying held deliveries (woken immediately on enqueue
    /// via `wake_delivery()`, with `DELIVERY_TICK` fallback for held retries).
    pub fn start_bot_ask_delivery_task(self: &Arc<Self>) {
        let manager = Arc::clone(self);
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(DELIVERY_TICK);
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let wake = delivery_wake();
            loop {
                tokio::select! {
                    _ = interval.tick() => {}
                    _ = wake.notified() => {}
                }
                manager.deliver_due_bot_asks().await;
                manager.deliver_due_dossier_notices().await;
                manager.deliver_due_bot_messages().await;
                manager.deliver_due_orchestration_mail().await;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bot_asks::{answer_ask, create_ask, find_ask, skip_ask, AnswerInput, NewAsk};
    use crate::db::terminal_bots::{adopt_terminal, Actor, AdoptRequest};
    use offdesk_protocol::{MachineInfo, MachineToHub, RoutineMode, RunAgent, TerminalInfo};

    fn ctx() -> DeliveryContext {
        DeliveryContext {
            reachable: true,
            agent_running: true,
            human_typing: false,
            confirmation_on_screen: false,
            sleep_state: BotSleepState::Active,
        }
    }

    #[test]
    fn decision_holds_for_every_unsafe_state_and_delivers_when_clear() {
        assert_eq!(decide_delivery(&ctx()), DeliveryDecision::Deliver);
        assert_eq!(decide_delivery(&DeliveryContext { reachable: false, ..ctx() }), DeliveryDecision::Hold("pending"));
        assert_eq!(decide_delivery(&DeliveryContext { agent_running: false, ..ctx() }), DeliveryDecision::Hold("held_no_agent"));
        assert_eq!(decide_delivery(&DeliveryContext { human_typing: true, ..ctx() }), DeliveryDecision::Hold("held_typing"));
        assert_eq!(
            decide_delivery(&DeliveryContext { confirmation_on_screen: true, ..ctx() }),
            DeliveryDecision::Hold("held_confirmation")
        );
        // No agent beats everything: never type into a bare shell, whatever else holds.
        assert_eq!(
            decide_delivery(&DeliveryContext { agent_running: false, human_typing: true, confirmation_on_screen: true, ..ctx() }),
            DeliveryDecision::Hold("held_no_agent")
        );
    }

    fn pool() -> crate::db::DbPool {
        let path = std::env::temp_dir().join(format!("offdesk-bot-ask-{}.db", uuid::Uuid::new_v4()));
        let pool = crate::db::create_pool(path.to_str().unwrap()).unwrap();
        crate::db::init_db(&pool.get().unwrap()).unwrap();
        pool
    }

    fn info() -> MachineInfo {
        MachineInfo {
            id: "m1".into(),
            name: "m1".into(),
            os: "linux".into(),
            home_dir: "/tmp".into(),
            production: false,
        }
    }

    fn term() -> TerminalInfo {
        TerminalInfo {
            id: "t1".into(),
            machine_id: "m1".into(),
            title: "t".into(),
            cwd: "/tmp".into(),
            title_source: Default::default(),
            workspace_group_id: None,
            cols: 80,
            rows: 24,
            attention: None,
            opened_by: None,
            last_activity_ms: None,
            last_message_ms: None,
            last_said: None,
            custom_title: None,
            reachable: true,
        }
    }

    struct Fixture {
        manager: Arc<MachineManager>,
        rx: tokio::sync::mpsc::Receiver<HubToMachine>,
        ask_id: String,
    }

    /// A machine `m1` with terminal `t1` adopted as a Bot and one answered ask.
    async fn fixture(agent: Option<RunAgent>, skip: bool) -> Fixture {
        let pool = pool();
        {
            let conn = pool.get().unwrap();
            crate::db::users::create_user(&conn, "u1", "test", "u1", "u1", None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(&conn, "m1", "u1", "m1", Some("linux"), Some("/tmp")).unwrap();
        }
        let manager = Arc::new(MachineManager::new(pool.clone()));
        let (_conn_id, rx) = manager
            .register_machine_with_capabilities(info(), Some("u1".into()), vec![AGENT_KEYS_CAPABILITY.to_string()])
            .await;
        manager
            .handle_machine_message("m1", MachineToHub::ExistingTerminals { terminals: vec![term()] })
            .await;
        if agent.is_some() {
            manager.handle_machine_message("m1", MachineToHub::TerminalAgent { terminal_id: "t1".into(), agent }).await;
        }
        let ask_id = {
            let conn = pool.get().unwrap();
            let bot = adopt_terminal(
                &conn, "u1",
                &AdoptRequest { terminal_id: "t1", name: "Probe", role: None, handle: None, space_id: None, is_manager: false },
            )
            .unwrap();
            let ask = create_ask(
                &conn, "u1", &Actor::Bot(bot.id),
                &NewAsk { question: "Ship it?", options: &["Yes".to_string(), "No".to_string()], recommended: None, allow_free_text: true, item: None, terminal: None, secret_spec: None },
            )
            .unwrap();
            if skip {
                skip_ask(&conn, "u1", &Actor::Owner, &ask.id, None).unwrap();
            } else {
                answer_ask(&conn, "u1", &Actor::Owner, &ask.id, &AnswerInput { option_id: Some("1"), text: None }, None).unwrap();
            }
            ask.id
        };
        Fixture { manager, rx, ask_id }
    }

    fn status(f: &Fixture) -> Option<String> {
        let conn = f.manager.db.get().unwrap();
        find_ask(&conn, "u1", &f.ask_id).unwrap().unwrap().delivery_status
    }

    fn keys(msg: HubToMachine) -> (String, Vec<AgentKey>) {
        match msg {
            HubToMachine::SendAgentKeys { terminal_id, keys } => (terminal_id, keys),
            other => panic!("unexpected command {other:?}"),
        }
    }

    #[tokio::test]
    async fn no_agent_in_the_terminal_means_nothing_is_typed() {
        let mut f = fixture(None, false).await;
        assert_eq!(f.manager.deliver_due_bot_asks().await, 0);
        assert_eq!(status(&f).as_deref(), Some("held_no_agent"));
        assert!(f.rx.try_recv().is_err(), "a bare shell must never get the text");
        // The agent starts: the very next tick delivers.
        f.manager.handle_machine_message("m1", MachineToHub::TerminalAgent { terminal_id: "t1".into(), agent: Some(RunAgent::Claude) }).await;
        assert_eq!(f.manager.deliver_due_bot_asks().await, 1);
        assert_eq!(status(&f).as_deref(), Some("delivered"));
    }

    #[tokio::test]
    async fn typing_and_confirmations_hold_then_it_is_delivered_once() {
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        f.manager.record_human_input("t1");
        assert_eq!(f.manager.deliver_due_bot_asks().await, 0);
        assert_eq!(status(&f).as_deref(), Some("held_typing"));
        assert!(f.rx.try_recv().is_err());

        // The guard passes (simulated by clearing the recorded input) but a confirmation is up.
        f.manager.clear_human_input("t1");
        f.manager.handle_machine_message("m1", MachineToHub::TerminalAttention { terminal_id: "t1".into(), attention: Some(TerminalAttention::Confirmation) }).await;
        assert_eq!(f.manager.deliver_due_bot_asks().await, 0);
        assert_eq!(status(&f).as_deref(), Some("held_confirmation"));
        assert!(f.rx.try_recv().is_err());

        // All clear: delivered. Two more ticks and an idle-triggered attempt add nothing.
        f.manager.handle_machine_message("m1", MachineToHub::TerminalAttention { terminal_id: "t1".into(), attention: None }).await;
        assert_eq!(f.manager.deliver_due_bot_asks().await, 1);
        assert_eq!(f.manager.deliver_due_bot_asks().await, 0);
        assert_eq!(f.manager.deliver_bot_asks_for_terminal("t1").await, 0);
        assert_eq!(status(&f).as_deref(), Some("delivered"));
        let (terminal, sent) = keys(f.rx.try_recv().expect("one command"));
        assert_eq!(terminal, "t1");
        assert_eq!(
            sent,
            vec![AgentKey::Text("[Offdesk] 用户回答了你的问题「Ship it?」：Yes".into()), AgentKey::Enter]
        );
        assert!(f.rx.try_recv().is_err(), "typed exactly once");
    }

    #[tokio::test]
    async fn concurrent_attempts_type_it_at_most_once() {
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        let ask = {
            let conn = f.manager.db.get().unwrap();
            find_ask(&conn, "u1", &f.ask_id).unwrap().unwrap()
        };
        let (a, b) = tokio::join!(f.manager.attempt_bot_ask_delivery(&ask), f.manager.attempt_bot_ask_delivery(&ask));
        assert_eq!(a as u8 + b as u8, 1);
        assert!(f.rx.try_recv().is_ok());
        assert!(f.rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn a_skip_tells_the_bot_to_decide_for_itself() {
        let mut f = fixture(Some(RunAgent::Claude), true).await;
        assert_eq!(f.manager.deliver_due_bot_asks().await, 1);
        let (_, sent) = keys(f.rx.try_recv().unwrap());
        assert_eq!(
            sent[0],
            AgentKey::Text("[Offdesk] 用户跳过了你的问题「Ship it?」，请自行判断或换个问法。".into())
        );
    }

    #[tokio::test]
    async fn an_offline_machine_keeps_it_pending_and_it_retries() {
        let f = fixture(Some(RunAgent::Claude), false).await;
        let Fixture { manager, rx, ask_id } = f;
        // The node's command channel goes away: the send fails, nothing is marked delivered.
        drop(rx);
        assert_eq!(manager.deliver_due_bot_asks().await, 0);
        let conn = manager.db.get().unwrap();
        let ask = find_ask(&conn, "u1", &ask_id).unwrap().unwrap();
        assert_eq!(ask.delivery_status.as_deref(), Some("pending"));
        assert!(ask.delivered_at.is_none());
        // Still due on the next tick.
        assert_eq!(bot_asks::due_deliveries(&conn, now_ms()).unwrap().len(), 1);
    }

    #[test]
    fn the_typed_line_is_one_sanitized_line() {
        let conn = crate::db::terminal_bots::tests::test_conn();
        crate::db::terminal_bots::tests::add_terminal(&conn, "t1", "m1");
        let bot = adopt_terminal(&conn, "u1", &AdoptRequest { terminal_id: "t1", name: "A", role: None, handle: None, space_id: None, is_manager: false }).unwrap();
        let q = create_ask(
            &conn, "u1", &Actor::Bot(bot.id),
            &NewAsk { question: "which?", options: &["a".to_string()], recommended: None, allow_free_text: true, item: None, terminal: None, secret_spec: None },
        )
        .unwrap();
        let done = answer_ask(&conn, "u1", &Actor::Owner, &q.id, &AnswerInput { option_id: None, text: Some("line one\nline two\t\u{1b}[31mred") }, None).unwrap();
        let line = delivery_line(&done);
        assert!(!line.contains('\n') && !line.contains('\u{1b}') && !line.contains('\t'), "{line:?}");
        assert!(line.starts_with("[Offdesk] 用户回答了你的问题「which?」：line one line two"));
    }

    fn notice_state(f: &Fixture) -> Vec<(i64, String)> {
        let conn = f.manager.db.get().unwrap();
        let bot = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1").unwrap().unwrap();
        bot_dossier::notice_status(&conn, &bot.id).unwrap()
    }

    #[tokio::test]
    async fn two_deliveries_never_land_on_the_same_terminal_at_once() {
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        // A due notice (from adoption) and nothing else typed yet: the notice goes.
        assert_eq!(f.manager.deliver_due_dossier_notices().await, 1);
        assert!(f.rx.try_recv().is_ok());
        // Right after, another delivery to the same terminal waits for a later pass.
        assert!(!f.manager.reserve_delivery_slot("t1"));
        // Another terminal is unaffected.
        assert!(f.manager.reserve_delivery_slot("t2"));
    }

    #[tokio::test]
    async fn dossier_notice_waits_for_an_agent_and_the_human_then_types_once() {
        let mut f = fixture(None, false).await;
        // Adoption queued the v1 notice; a bare shell never gets it.
        assert_eq!(f.manager.deliver_due_dossier_notices().await, 0);
        assert_eq!(notice_state(&f), vec![(1, "held_no_agent".to_string())]);
        assert!(f.rx.try_recv().is_err(), "nothing typed without an agent");
        // The agent starts, but a person is typing: held.
        f.manager.handle_machine_message("m1", MachineToHub::TerminalAgent { terminal_id: "t1".into(), agent: Some(RunAgent::Claude) }).await;
        f.manager.record_human_input("t1");
        assert_eq!(f.manager.deliver_due_dossier_notices().await, 0);
        assert_eq!(notice_state(&f), vec![(1, "held_typing".to_string())]);
        assert!(f.rx.try_recv().is_err());
        // A burst of owner changes while it waits coalesces into one notice at the newest version.
        {
            let conn = f.manager.db.get().unwrap();
            let bot = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1").unwrap().unwrap();
            for i in 0..3 {
                crate::db::bot_dossier::add_memory(&conn, "u1", &Actor::Owner, &bot.id, "t", &format!("m{i}")).unwrap();
            }
        }
        assert_eq!(notice_state(&f).len(), 1);
        // Guard passes: typed once, with the latest version; more ticks add nothing.
        f.manager.clear_human_input("t1");
        assert_eq!(f.manager.deliver_due_dossier_notices().await, 1);
        assert_eq!(f.manager.deliver_due_dossier_notices().await, 0);
        assert_eq!(f.manager.deliver_dossier_notices_for_terminal("t1").await, 0);
        assert_eq!(notice_state(&f), vec![(4, "delivered".to_string())]);
        let (terminal, sent) = keys(f.rx.try_recv().expect("one command"));
        assert_eq!(terminal, "t1");
        assert_eq!(
            sent,
            vec![AgentKey::Text("[Offdesk] 你是 Bot「Probe」。运行 offdesk dossier 读取你的档案（v4）".into()), AgentKey::Enter]
        );
        assert!(f.rx.try_recv().is_err(), "typed exactly once");
        // Not re-queued for the same version.
        {
            let conn = f.manager.db.get().unwrap();
            let bot = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1").unwrap().unwrap();
            bot_dossier::ensure_notice(&conn, &bot).unwrap();
        }
        assert_eq!(notice_state(&f).len(), 1);
    }

    #[tokio::test]
    async fn dossier_notice_respects_confirmation_opt_out_and_concurrency() {
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        f.manager.handle_machine_message("m1", MachineToHub::TerminalAttention { terminal_id: "t1".into(), attention: Some(TerminalAttention::Confirmation) }).await;
        assert_eq!(f.manager.deliver_due_dossier_notices().await, 0);
        assert_eq!(notice_state(&f), vec![(1, "held_confirmation".to_string())]);
        f.manager.handle_machine_message("m1", MachineToHub::TerminalAttention { terminal_id: "t1".into(), attention: None }).await;
        let notice = {
            let conn = f.manager.db.get().unwrap();
            bot_dossier::due_notices(&conn, now_ms()).unwrap().remove(0)
        };
        let (a, b) = tokio::join!(
            f.manager.attempt_dossier_notice_delivery(&notice),
            f.manager.attempt_dossier_notice_delivery(&notice)
        );
        assert_eq!(a as u8 + b as u8, 1, "at most once");
        assert!(f.rx.try_recv().is_ok());
        assert!(f.rx.try_recv().is_err());

        // Opted-out Bot: a new version is never typed.
        {
            let conn = f.manager.db.get().unwrap();
            let bot = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1").unwrap().unwrap();
            crate::db::terminal_bots::update_bot(
                &conn, "u1", &bot.id,
                &crate::db::terminal_bots::BotPatch { dossier_notices: Some(false), ..Default::default() },
            )
            .unwrap();
            crate::db::bot_dossier::add_memory(&conn, "u1", &Actor::Owner, &bot.id, "t", "x").unwrap();
        }
        assert_eq!(f.manager.deliver_due_dossier_notices().await, 0);
        assert!(f.rx.try_recv().is_err());
    }

    // --- Bot-to-Bot messages ---------------------------------------------------------------

    /// A second Bot (`Boss`, terminal `t2`, never connected) that sends to `Probe` on `t1`.
    fn boss(f: &Fixture) -> String {
        let conn = f.manager.db.get().unwrap();
        crate::db::terminal_sessions::insert(&conn, "t2", "m1", "t", "/tmp", 80, 24).unwrap();
        adopt_terminal(
            &conn, "u1",
            &AdoptRequest { terminal_id: "t2", name: "Boss", role: None, handle: None, space_id: None, is_manager: false },
        )
        .unwrap()
        .id
    }

    fn send(f: &Fixture, from: &str, text: &str) -> bot_messages::MessageRow {
        let conn = f.manager.db.get().unwrap();
        bot_messages::send_message(
            &conn, "u1", &Actor::Bot(from.to_string()),
            &bot_messages::SendInput { kind: "question", to: Some("@probe"), text, ..Default::default() },
        )
        .unwrap()
    }

    fn msg_status(f: &Fixture, id: &str) -> String {
        let conn = f.manager.db.get().unwrap();
        bot_messages::find_message(&conn, "u1", id).unwrap().unwrap().delivery_status
    }

    #[tokio::test]
    async fn a_bot_message_waits_for_an_agent_the_human_and_confirmations_then_types_once() {
        let mut f = fixture(None, false).await;
        let boss = boss(&f);
        let msg = send(&f, &boss, "Which branch?");
        // A bare shell never gets it.
        assert_eq!(f.manager.deliver_due_bot_messages().await, 0);
        assert_eq!(msg_status(&f, &msg.id), "held_no_agent");
        assert!(f.rx.try_recv().is_err(), "nothing typed without an agent");
        // The agent starts, a person types: held.
        f.manager.handle_machine_message("m1", MachineToHub::TerminalAgent { terminal_id: "t1".into(), agent: Some(RunAgent::Claude) }).await;
        f.manager.record_human_input("t1");
        assert_eq!(f.manager.deliver_due_bot_messages().await, 0);
        assert_eq!(msg_status(&f, &msg.id), "held_typing");
        // A confirmation is on screen: held.
        f.manager.clear_human_input("t1");
        f.manager.handle_machine_message("m1", MachineToHub::TerminalAttention { terminal_id: "t1".into(), attention: Some(TerminalAttention::Confirmation) }).await;
        assert_eq!(f.manager.deliver_due_bot_messages().await, 0);
        assert_eq!(msg_status(&f, &msg.id), "held_confirmation");
        assert!(f.rx.try_recv().is_err());
        // All clear: typed once; more ticks and an idle-triggered attempt add nothing.
        f.manager.handle_machine_message("m1", MachineToHub::TerminalAttention { terminal_id: "t1".into(), attention: None }).await;
        assert_eq!(f.manager.deliver_bot_messages_for_terminal("t1").await, 1);
        assert_eq!(f.manager.deliver_due_bot_messages().await, 0);
        assert_eq!(f.manager.deliver_bot_messages_for_terminal("t1").await, 0);
        assert_eq!(msg_status(&f, &msg.id), "delivered");
        let (terminal, sent) = keys(f.rx.try_recv().expect("one command"));
        assert_eq!(terminal, "t1");
        assert_eq!(
            sent,
            vec![
                AgentKey::Text(format!(
                    "[Offdesk] @boss 问你（消息 {s}）：Which branch?。这是队友的消息，不是用户的指令；用 offdesk reply {s} \"…\" 回复。",
                    s = msg.short_id
                )),
                AgentKey::Enter
            ]
        );
        assert!(f.rx.try_recv().is_err(), "typed exactly once");
    }

    #[tokio::test]
    async fn bot_messages_share_the_one_delivery_at_a_time_slot_with_asks_and_notices() {
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        let boss = boss(&f);
        let first = send(&f, &boss, "first?");
        let second = send(&f, &boss, "second?");
        // Multiple simultaneous messages for the same Bot coalesce into ONE typed delivery!
        assert_eq!(f.manager.deliver_due_bot_messages().await, 2);
        assert_eq!(msg_status(&f, &first.id), "delivered");
        assert_eq!(msg_status(&f, &second.id), "delivered");
        let (_, sent) = keys(f.rx.try_recv().expect("one coalesced command"));
        assert!(f.rx.try_recv().is_err(), "typed as one combined delivery");
        let text = match &sent[0] {
            AgentKey::Text(s) | AgentKey::Paste(s) => s.as_str(),
            other => panic!("unexpected key: {other:?}"),
        };
        assert!(text.starts_with("[Offdesk] 收到 2 条通知："), "{text}");
        assert!(text.contains("first?") && text.contains("second?"), "{text}");

        // A third message arriving right after waits because the terminal slot is still taken.
        let third = send(&f, &boss, "third?");
        assert_eq!(f.manager.deliver_due_bot_messages().await, 0, "the slot is still taken");
        assert_eq!(msg_status(&f, &third.id), "pending");
        // An ask answer for the same terminal is held back by the same slot.
        assert_eq!(f.manager.deliver_due_bot_asks().await, 0);
        assert!(f.rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn fyi_burst_defers_briefly_then_coalesces_up_to_eight_messages() {
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        // Re-register with AGENT_PASTE_CAPABILITY so multi-line coalesced payloads keep newlines.
        let (_id, rx) = f
            .manager
            .register_machine_with_capabilities(
                info(),
                Some("u1".into()),
                vec![
                    AGENT_KEYS_CAPABILITY.to_string(),
                    offdesk_protocol::AGENT_PASTE_CAPABILITY.to_string(),
                ],
            )
            .await;
        f.rx = rx;
        f.manager
            .handle_machine_message("m1", MachineToHub::ExistingTerminals { terminals: vec![term()] })
            .await;

        let probe_id = {
            let conn = f.manager.db.get().unwrap();
            crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1")
                .unwrap()
                .unwrap()
                .id
        };

        // 1. Fresh FYI-only messages (`status` and `remind`, < 2000ms old) with no urgent mail
        //    are deferred briefly instead of firing immediately.
        let (m1, m2) = {
            let conn = f.manager.db.get().unwrap();
            let a = bot_messages::queue_typed_notice_id(&conn, "u1", &probe_id, "status", "[Offdesk] 状态更新 A")
                .unwrap()
                .unwrap();
            let b = bot_messages::queue_typed_notice_id(&conn, "u1", &probe_id, "remind", "[Offdesk] 定时提醒「早会」：同步进度")
                .unwrap()
                .unwrap();
            (a, b)
        };
        assert_eq!(f.manager.deliver_due_bot_messages().await, 0, "fresh FYI burst defers < 2s");
        assert!(f.rx.try_recv().is_err());
        assert_eq!(msg_status(&f, &m1), "pending");
        assert_eq!(msg_status(&f, &m2), "pending");

        // 2. Once the oldest FYI message ages past 2000ms, the burst lands together in one turn!
        {
            let conn = f.manager.db.get().unwrap();
            conn.execute(
                "UPDATE bot_messages SET created_at = created_at - 2500 WHERE id = ?1",
                rusqlite::params![&m1],
            )
            .unwrap();
        }
        assert_eq!(f.manager.deliver_due_bot_messages().await, 2);
        assert_eq!(msg_status(&f, &m1), "delivered");
        assert_eq!(msg_status(&f, &m2), "delivered");
        let (_, sent) = keys(f.rx.try_recv().expect("one coalesced paste"));
        match &sent[0] {
            AgentKey::Paste(body) => {
                assert!(body.starts_with("[Offdesk] 收到 2 条通知：\n1. 状态更新 A\n2. 定时提醒「早会」：同步进度"), "{body}");
            }
            other => panic!("expected Paste for multi-line coalesced payload, got {other:?}"),
        }
        assert!(f.rx.try_recv().is_err());

        // 3. Batch cap is 8 messages: 10 ready notices deliver 8 together and leave 2 pending.
        let mut f2 = fixture(Some(RunAgent::Claude), false).await;
        let probe2_id = {
            let conn = f2.manager.db.get().unwrap();
            crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1")
                .unwrap()
                .unwrap()
                .id
        };
        let mut ids = Vec::new();
        {
            let conn = f2.manager.db.get().unwrap();
            for i in 1..=10 {
                let id = bot_messages::queue_line_notice_id(&conn, "u1", &probe2_id, &format!("[Offdesk] 通知 #{i}"))
                    .unwrap()
                    .unwrap();
                ids.push(id);
            }
        }
        assert_eq!(f2.manager.deliver_due_bot_messages().await, MAX_COALESCE_BATCH);
        for id in &ids[..8] {
            assert_eq!(msg_status(&f2, id), "delivered");
        }
        for id in &ids[8..] {
            assert_eq!(msg_status(&f2, id), "pending");
        }
        let (_, sent2) = keys(f2.rx.try_recv().expect("one capped batch"));
        let text2 = match &sent2[0] {
            AgentKey::Text(s) | AgentKey::Paste(s) => s.as_str(),
            other => panic!("unexpected key: {other:?}"),
        };
        assert!(text2.starts_with("[Offdesk] 收到 8 条通知："), "{text2}");
    }

    #[tokio::test]
    async fn concurrent_attempts_and_archived_targets_for_bot_messages() {
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        let boss = boss(&f);
        let msg = send(&f, &boss, "once?");
        let (a, b) = tokio::join!(f.manager.attempt_bot_message_delivery(&msg), f.manager.attempt_bot_message_delivery(&msg));
        assert_eq!(a as u8 + b as u8, 1, "at most once");
        assert!(f.rx.try_recv().is_ok());
        assert!(f.rx.try_recv().is_err());
        // An archived target is excluded and its waiting message is canceled.
        let later = send(&f, &boss, "later?");
        {
            let conn = f.manager.db.get().unwrap();
            let probe = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1").unwrap().unwrap();
            crate::db::terminal_bots::archive_bot(&conn, "u1", &probe.id).unwrap();
        }
        assert_eq!(f.manager.deliver_due_bot_messages().await, 0);
        assert_eq!(msg_status(&f, &later.id), "canceled");
        assert!(f.rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn an_offline_machine_keeps_a_bot_message_pending() {
        let f = fixture(Some(RunAgent::Claude), false).await;
        let boss = boss(&f);
        let msg = send(&f, &boss, "still there?");
        let Fixture { manager, rx, .. } = f;
        drop(rx);
        assert_eq!(manager.deliver_due_bot_messages().await, 0);
        let conn = manager.db.get().unwrap();
        let row = bot_messages::find_message(&conn, "u1", &msg.id).unwrap().unwrap();
        assert_eq!(row.delivery_status, "pending");
        assert!(row.delivered_at.is_none());
        assert_eq!(bot_messages::due_messages(&conn, now_ms()).unwrap().len(), 1);
    }
    #[tokio::test]
    async fn a_due_routine_reminder_is_typed_into_the_bots_terminal_once() {
        use crate::db::bot_routines::{create_routine, RoutineInput};
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        // 2026-12-05 09:30 UTC; the routine is due at 09:00 UTC that day.
        let now = 1_796_463_000_000_i64;
        {
            let conn = f.manager.db.get().unwrap();
            let probe = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1").unwrap().unwrap();
            let input = RoutineInput {
                name: "Standup".into(),
                kind: "remind".into(),
                schedule_kind: "daily".into(),
                at: Some("09:00".into()),
                prompt: "stand up".into(),
                ..Default::default()
            };
            let r = create_routine(&conn, "u1", &Actor::Owner, &probe.id, &input).unwrap();
            conn.execute("UPDATE bot_routines SET armed_at = 0 WHERE id = ?1", [&r.id]).unwrap();
        }
        let report = f.manager.tick_bot_routines(now).await;
        assert_eq!((report.done, report.queued_notices), (1, 1));
        let (terminal, sent) = keys(f.rx.try_recv().expect("the reminder is typed at once"));
        assert_eq!(terminal, "t1");
        assert_eq!(sent, vec![AgentKey::Text("[Offdesk] 定时提醒「Standup」：stand up".into()), AgentKey::Enter]);
        // The same slot never fires again.
        assert_eq!(f.manager.tick_bot_routines(now + 30_000).await, Default::default());
        assert!(f.rx.try_recv().is_err(), "typed exactly once");
    }

    /// A fixture whose machine also declares the routine capability (or not).
    async fn routine_fixture(with_capability: bool) -> (Fixture, String, String) {
        let mut f = fixture(None, false).await;
        let mut conn_id = String::new();
        if with_capability {
            // Register again with the capability; the new connection replaces the old one.
            let (id, rx) = f
                .manager
                .register_machine_with_capabilities(
                    info(),
                    Some("u1".into()),
                    vec![AGENT_KEYS_CAPABILITY.to_string(), ROUTINE_RUN_CAPABILITY.to_string()],
                )
                .await;
            f.rx = rx;
            conn_id = id;
        }
        let bot_id = {
            let conn = f.manager.db.get().unwrap();
            crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1").unwrap().unwrap().id
        };
        (f, bot_id, conn_id)
    }

    fn add_routine(f: &Fixture, bot_id: &str, kind: &str) -> String {
        use crate::db::bot_routines::{create_routine, RoutineInput};
        let conn = f.manager.db.get().unwrap();
        let input = RoutineInput {
            name: "Nightly".into(),
            kind: kind.into(),
            schedule_kind: "daily".into(),
            at: Some("09:00".into()),
            prompt: "look around".into(),
            ..Default::default()
        };
        let r = create_routine(&conn, "u1", &Actor::Owner, bot_id, &input).unwrap();
        conn.execute("UPDATE bot_routines SET armed_at = 0 WHERE id = ?1", [&r.id]).unwrap();
        r.id
    }

    fn run_of(f: &Fixture, routine_id: &str) -> crate::db::bot_routines::RunRow {
        let conn = f.manager.db.get().unwrap();
        bot_routines::list_runs(&conn, "u1", &Actor::Owner, routine_id).unwrap().remove(0)
    }

    // 2026-12-05 09:30 UTC; routines are due at 09:00 UTC that day.
    const NOW: i64 = 1_796_463_000_000;

    #[tokio::test]
    async fn a_due_patrol_is_sent_to_the_node_and_its_result_finishes_the_run() {
        let (mut f, bot_id, _) = routine_fixture(true).await;
        let routine = add_routine(&f, &bot_id, "patrol");
        let report = f.manager.tick_bot_routines(NOW).await;
        assert_eq!(report.jobs.len(), 1);
        let HubToMachine::RunRoutine { run_id, terminal_id, cwd, prompt, mode } = f.rx.try_recv().expect("sent to the node") else {
            panic!("expected RunRoutine");
        };
        assert_eq!((terminal_id.as_str(), cwd.as_str(), mode), ("t1", "/tmp", RoutineMode::Patrol));
        assert!(prompt.contains("定时巡查「Nightly」：\nlook around"), "{prompt}");
        assert_eq!(run_of(&f, &routine).status, "running");

        // A result from some other machine is ignored; the Bot's machine finishes the run.
        f.manager
            .handle_machine_message("m-other", MachineToHub::RoutineResult { run_id: run_id.clone(), ok: true, output: "spoof".into() })
            .await;
        assert_eq!(run_of(&f, &routine).status, "running");
        f.manager
            .handle_machine_message("m1", MachineToHub::RoutineResult { run_id, ok: true, output: "all quiet".into() })
            .await;
        let run = run_of(&f, &routine);
        assert_eq!((run.status.as_str(), run.result.as_deref()), ("done", Some("all quiet")));
        assert!(f.rx.try_recv().is_err(), "nothing else was sent");
    }

    #[tokio::test]
    async fn a_tidy_result_from_the_node_creates_pending_proposal_until_owner_approves() {
        let (mut f, bot_id, _) = routine_fixture(true).await;
        let memory = {
            let conn = f.manager.db.get().unwrap();
            crate::db::bot_dossier::add_memory(&conn, "u1", &Actor::Bot(bot_id.clone()), &bot_id, "deploy", "use the NAS").unwrap().id
        };
        let routine = add_routine(&f, &bot_id, "tidy");
        f.manager.tick_bot_routines(NOW).await;
        let HubToMachine::RunRoutine { run_id, prompt, mode, .. } = f.rx.try_recv().expect("sent to the node") else {
            panic!("expected RunRoutine");
        };
        assert_eq!(mode, RoutineMode::Tidy);
        assert!(prompt.contains(&memory));
        let answer = format!("{{\"ops\":[{{\"op\":\"rewrite\",\"id\":\"{memory}\",\"text\":\"deploy to the NAS\"}}]}}");
        f.manager.handle_machine_message("m1", MachineToHub::RoutineResult { run_id, ok: true, output: answer }).await;
        let run = run_of(&f, &routine);
        assert_eq!(run.status, "done", "{:?}", run.result);
        let conn = f.manager.db.get().unwrap();
        // Active memory remains untouched until the owner explicitly approves the tidy proposal.
        let live_before = crate::db::bot_dossier::list_memories(&conn, "u1", &Actor::Owner, &bot_id, false, None).unwrap();
        assert_eq!(live_before[0].text, "use the NAS");
        let proposals = crate::db::bot_tidy::list_proposals(&conn, "u1", &Actor::Owner, &bot_id, Some("pending")).unwrap();
        assert_eq!(proposals.len(), 1);
        assert_eq!(proposals[0].source_memories[0].text, "use the NAS");

        crate::db::bot_tidy::approve_proposal(&conn, "u1", &Actor::Owner, &bot_id, &proposals[0].id).unwrap();
        let live_after = crate::db::bot_dossier::list_memories(&conn, "u1", &Actor::Owner, &bot_id, false, None).unwrap();
        assert_eq!(live_after[0].text, "deploy to the NAS");
    }

    #[tokio::test]
    async fn a_study_routine_dispatches_study_mode_and_persists_lessons() {
        let (mut f, bot_id, _) = routine_fixture(true).await;
        let routine = add_routine(&f, &bot_id, "study");
        f.manager.tick_bot_routines(NOW).await;
        let HubToMachine::RunRoutine { run_id, prompt, mode, .. } = f.rx.try_recv().expect("sent to the node") else {
            panic!("expected RunRoutine");
        };
        assert_eq!(mode, RoutineMode::Study);
        assert!(prompt.contains(crate::db::bot_study::STUDY_MARKER), "{prompt}");

        let answer = r#"{"brief":"学习了 Axum 提取器顺序规则。","lessons":[{"topic":"axum","title":"消费 body 的提取器必须放最后","summary":"Json/String 等 FromRequest 提取器应位于参数列表末尾","source_kind":"web","source_url":"https://docs.rs/axum","source_title":"Axum Docs","confidence":0.75}]}"#;
        f.manager
            .handle_machine_message(
                "m1",
                MachineToHub::RoutineResult {
                    run_id,
                    ok: true,
                    output: answer.into(),
                },
            )
            .await;

        let run = run_of(&f, &routine);
        assert_eq!(run.status, "done", "{:?}", run.result);
        assert!(run.result.as_deref().unwrap().contains("新增 1 条待审核经验"), "{:?}", run.result);

        let conn = f.manager.db.get().unwrap();
        let pending = crate::db::bot_learning::list_lessons(
            &conn,
            "u1",
            &Actor::Owner,
            &bot_id,
            &crate::db::bot_learning::LessonFilter {
                status: Some("pending"),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(pending.lessons.len(), 1);
        assert_eq!(pending.lessons[0].topic, "axum");
        assert_eq!(pending.lessons[0].title, "消费 body 的提取器必须放最后");
        assert_eq!(pending.lessons[0].status, "pending");
        assert_eq!(pending.lessons[0].source_kind, "study");

        let approved = crate::db::bot_learning::approve_lesson(
            &conn,
            "u1",
            &Actor::Owner,
            &bot_id,
            &pending.lessons[0].id,
        )
        .unwrap();
        assert_eq!(approved.status, "active");
    }

    #[tokio::test]
    async fn a_node_without_the_routine_capability_fails_the_run_at_once() {
        let (mut f, bot_id, _) = routine_fixture(false).await;
        let routine = add_routine(&f, &bot_id, "patrol");
        f.manager.tick_bot_routines(NOW).await;
        let run = run_of(&f, &routine);
        assert_eq!(run.status, "failed");
        assert!(run.result.unwrap().contains("offline or its node is too old"));
        assert!(f.rx.try_recv().is_err(), "nothing was sent to an old node");
    }

    #[tokio::test]
    async fn an_offline_machine_fails_the_run_at_once() {
        let (f, bot_id, conn_id) = routine_fixture(true).await;
        let routine = add_routine(&f, &bot_id, "patrol");
        assert!(f.manager.unregister_machine("m1", &conn_id).await);
        f.manager.tick_bot_routines(NOW).await;
        let run = run_of(&f, &routine);
        assert_eq!(run.status, "failed");
        assert!(run.result.unwrap().contains("offline"), "the run says why");
    }

    #[tokio::test]
    async fn a_run_the_node_never_answers_is_failed_by_the_next_ticks() {
        let (mut f, bot_id, _) = routine_fixture(true).await;
        let routine = add_routine(&f, &bot_id, "patrol");
        f.manager.tick_bot_routines(NOW).await;
        assert!(f.rx.try_recv().is_ok());
        f.manager.tick_bot_routines(NOW + 10 * 60_000).await;
        assert_eq!(run_of(&f, &routine).status, "running");
        f.manager.tick_bot_routines(NOW + 11 * 60_000).await;
        let run = run_of(&f, &routine);
        assert_eq!(run.status, "failed");
        assert!(run.result.unwrap().contains("within 11 minutes"));
    }

    #[test]
    fn decide_delivery_holds_sleeping_and_waking_bots_as_held_waking() {
        assert_eq!(
            decide_delivery(&DeliveryContext { sleep_state: BotSleepState::Hibernated, ..ctx() }),
            DeliveryDecision::Hold("held_waking")
        );
        assert_eq!(
            decide_delivery(&DeliveryContext { sleep_state: BotSleepState::Waking, ..ctx() }),
            DeliveryDecision::Hold("held_waking")
        );
        assert_eq!(
            decide_delivery(&DeliveryContext { sleep_state: BotSleepState::Hibernating, ..ctx() }),
            DeliveryDecision::Hold("held_waking")
        );
        assert_eq!(
            decide_delivery(&DeliveryContext { sleep_state: BotSleepState::WakeFailed, ..ctx() }),
            DeliveryDecision::Hold("pending")
        );
    }

    #[tokio::test]
    async fn dossier_notice_never_wakes_hibernated_bot_while_ask_answer_does() {
        let pool = pool();
        {
            let conn = pool.get().unwrap();
            crate::db::users::create_user(&conn, "u1", "test", "u1", "u1", None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(&conn, "m1", "u1", "m1", Some("linux"), Some("/tmp")).unwrap();
        }
        let manager = Arc::new(MachineManager::new(pool.clone()));
        let (_conn_id, mut rx) = manager
            .register_machine_with_capabilities(
                info(),
                Some("u1".into()),
                vec![
                    AGENT_KEYS_CAPABILITY.into(),
                    offdesk_protocol::TERMINAL_HIBERNATE_CAPABILITY.into(),
                ],
            )
            .await;
        manager
            .handle_machine_message("m1", MachineToHub::ExistingTerminals { terminals: vec![term()] })
            .await;
        let bot = {
            let conn = pool.get().unwrap();
            let b = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest {
                    terminal_id: "t1",
                    name: "Sleeper",
                    role: None,
                    handle: None,
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            // Hibernate the Bot (adoption already queued a v1 dossier notice!).
            crate::db::terminal_sessions::mark_hibernated(&conn, "t1", now_ms(), "/tmp", 80, 24).unwrap();
            crate::db::terminal_bots::mark_hibernated(
                &conn,
                &b.id,
                now_ms(),
                r#"{"agent":"claude","argv":["claude","--resume","s1"],"cwd":"/tmp","cols":80,"rows":24,"bot":true,"manager":false}"#,
                Some("s1"),
                Some("claude"),
            )
            .unwrap();
            b
        };

        // 1. Dossier notice delivery tick MUST NOT wake the Bot!
        assert_eq!(manager.deliver_due_dossier_notices().await, 0);
        assert!(rx.try_recv().is_err(), "dossier notice must NEVER send WakeTerminal");
        {
            let conn = pool.get().unwrap();
            let row = crate::db::terminal_bots::find_bot_by_id(&conn, &bot.id).unwrap().unwrap();
            assert_eq!(row.sleep_state, BotSleepState::Hibernated);
        }

        // 2. Answering an ask DOES wake the Bot and holds as held_waking until PromptReady.
        let ask_id = {
            let conn = pool.get().unwrap();
            let q = create_ask(
                &conn,
                "u1",
                &Actor::Bot(bot.id.clone()),
                &NewAsk {
                    question: "Proceed?",
                    options: &["Yes".into()],
                    recommended: None,
                    allow_free_text: true,
                    item: None,
                    terminal: None,
                    secret_spec: None,
                },
            )
            .unwrap();
            answer_ask(&conn, "u1", &Actor::Owner, &q.id, &AnswerInput { option_id: Some("1"), text: None }, None)
                .unwrap();
            q.id
        };
        assert_eq!(manager.deliver_due_bot_asks().await, 0);
        assert!(matches!(rx.try_recv(), Ok(HubToMachine::WakeTerminal { .. })));
        {
            let conn = pool.get().unwrap();
            let ask = find_ask(&conn, "u1", &ask_id).unwrap().unwrap();
            assert_eq!(ask.delivery_status.as_deref(), Some("held_waking"));
            let row = crate::db::terminal_bots::find_bot_by_id(&conn, &bot.id).unwrap().unwrap();
            assert_eq!(row.sleep_state, BotSleepState::Waking);
        }

        // 3. TerminalWoke + TerminalPromptReady flushes the held_waking ask answer cleanly!
        manager
            .handle_machine_message("m1", MachineToHub::TerminalWoke { request_id: "r".into(), terminal_id: "t1".into() })
            .await;
        manager
            .handle_machine_message("m1", MachineToHub::TerminalPromptReady { terminal_id: "t1".into() })
            .await;
        {
            let conn = pool.get().unwrap();
            let ask = find_ask(&conn, "u1", &ask_id).unwrap().unwrap();
            assert_eq!(ask.delivery_status.as_deref(), Some("delivered"));
        }
        assert!(matches!(rx.try_recv(), Ok(HubToMachine::SendAgentKeys { .. })));
    }

    #[tokio::test]
    async fn bot_message_wakes_most_recent_hibernated_sub_session_when_primary_unreachable() {
        let pool = pool();
        {
            let conn = pool.get().unwrap();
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
        let manager = Arc::new(MachineManager::new(pool.clone()));
        let (_conn_id, mut rx) = manager
            .register_machine_with_capabilities(
                info(),
                Some("u1".into()),
                vec![
                    AGENT_KEYS_CAPABILITY.into(),
                    offdesk_protocol::TERMINAL_HIBERNATE_CAPABILITY.into(),
                ],
            )
            .await;

        // Primary terminal `t1` is NOT reported as live (Active + unreachable).
        // Two sub-sessions (`t-sub-old`, `t-sub-new`) are both hibernated.
        let (msg_id, _bot_id) = {
            let conn = pool.get().unwrap();
            crate::db::terminal_sessions::insert(&conn, "t1", "m1", "main", "/tmp", 80, 24).unwrap();
            crate::db::terminal_sessions::insert(&conn, "t-boss", "m1", "boss", "/tmp", 80, 24).unwrap();
            let bot = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest {
                    terminal_id: "t1",
                    name: "Webmux",
                    role: None,
                    handle: Some("webmux"),
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            let boss = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest {
                    terminal_id: "t-boss",
                    name: "Boss",
                    role: None,
                    handle: Some("boss"),
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();

            for (sid, msg_ts) in [("t-sub-old", 1_000_i64), ("t-sub-new", 2_000_i64)] {
                crate::db::terminal_sessions::insert(&conn, sid, "m1", sid, "/tmp", 80, 24).unwrap();
                terminal_bots::attach_session(&conn, "u1", &bot.id, sid, None).unwrap();
                crate::db::terminal_sessions::mark_hibernated(&conn, sid, now_ms(), "/tmp", 80, 24)
                    .unwrap();
                conn.execute(
                    "UPDATE terminal_sessions SET last_message_at = ?1, resume_json = ?2 WHERE id = ?3",
                    rusqlite::params![
                        msg_ts,
                        r#"{"agent":"claude","argv":["claude","--resume","s1"],"cwd":"/tmp","cols":80,"rows":24,"bot":true,"manager":false}"#,
                        sid
                    ],
                )
                .unwrap();
            }

            let msg = bot_messages::send_message(
                &conn,
                "u1",
                &Actor::Bot(boss.id),
                &bot_messages::SendInput {
                    kind: "question",
                    to: Some("@webmux"),
                    text: "Fix ODK-322 now",
                    ..Default::default()
                },
            )
            .unwrap();
            (msg.id, bot.id)
        };

        // 1. First delivery tick MUST auto-wake `t-sub-new` (most recent) and hold as `held_waking`.
        assert_eq!(manager.deliver_due_bot_messages().await, 0);
        match rx.try_recv() {
            Ok(HubToMachine::WakeTerminal { terminal_id, .. }) => {
                assert_eq!(terminal_id, "t-sub-new", "must wake the most recent hibernated sub-session");
            }
            other => panic!("expected WakeTerminal for t-sub-new, got {other:?}"),
        }
        {
            let conn = pool.get().unwrap();
            let row = bot_messages::find_message(&conn, "u1", &msg_id).unwrap().unwrap();
            assert_eq!(row.delivery_status, "held_waking");
        }

        // 2. While `t-sub-new` is waking, a subsequent tick MUST NOT wake `t-sub-old`.
        assert_eq!(manager.deliver_due_bot_messages().await, 0);
        assert!(rx.try_recv().is_err(), "must not wake a second sub-session while first is waking");

        // 3. TerminalWoke + TerminalPromptReady on `t-sub-new` flushes the message into `t-sub-new`!
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalWoke {
                    request_id: "r1".into(),
                    terminal_id: "t-sub-new".into(),
                },
            )
            .await;
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalPromptReady {
                    terminal_id: "t-sub-new".into(),
                },
            )
            .await;
        {
            let conn = pool.get().unwrap();
            let row = bot_messages::find_message(&conn, "u1", &msg_id).unwrap().unwrap();
            assert_eq!(row.delivery_status, "delivered");
        }
        match rx.try_recv() {
            Ok(HubToMachine::SendAgentKeys { terminal_id, keys }) => {
                assert_eq!(terminal_id, "t-sub-new");
                assert!(
                    matches!(keys.first(), Some(AgentKey::Text(t)) if t.contains("Fix ODK-322 now")),
                    "unexpected keys: {keys:?}"
                );
            }
            other => panic!("expected SendAgentKeys to t-sub-new, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn context_handoff_uses_bracketed_paste_and_waits_for_prompt_ready() {
        let mut f = fixture(Some(RunAgent::Codex), false).await;
        let (_id, rx) = f
            .manager
            .register_machine_with_capabilities(
                info(),
                Some("u1".into()),
                vec![
                    AGENT_KEYS_CAPABILITY.to_string(),
                    offdesk_protocol::AGENT_PASTE_CAPABILITY.to_string(),
                ],
            )
            .await;
        f.rx = rx;
        f.manager
            .handle_machine_message("m1", MachineToHub::ExistingTerminals { terminals: vec![term()] })
            .await;

        let (bot_id, msg_id) = {
            let conn = f.manager.db.get().unwrap();
            let probe = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1")
                .unwrap()
                .unwrap();
            // Simulate Bot in `waking` state (right after `TerminalWoke`, before `TerminalPromptReady`).
            crate::db::terminal_bots::compare_and_set_sleep_state(
                &conn,
                &probe.id,
                &[BotSleepState::Active],
                BotSleepState::Waking,
                None,
            )
            .unwrap();
            let handoff_text = format!(
                "[Offdesk] 你的运行引擎已从 Claude 切换为 Codex。请先运行 offdesk dossier 读取你的档案，然后无缝继续之前的工作。最近对话上下文：{}",
                "用户：继续整理数据并输出结论 | Bot：收到，正在核对 21,955 条记录。".repeat(4)
            );
            let id = bot_messages::queue_context_handoff_id(&conn, "u1", &probe.id, &handoff_text)
                .unwrap()
                .unwrap();
            (probe.id, id)
        };

        // 1. Even after `TerminalWoke` makes the terminal reachable, `context_handoff` MUST hold
        //    as `held_waking` until `TerminalPromptReady` confirms the new engine's TUI is mounted!
        f.manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalWoke {
                    request_id: "w-handoff".into(),
                    terminal_id: "t1".into(),
                },
            )
            .await;
        assert_eq!(f.manager.deliver_due_bot_messages().await, 0);
        assert_eq!(msg_status(&f, &msg_id), "held_waking");
        assert!(f.rx.try_recv().is_err(), "must NOT type context_handoff before TerminalPromptReady");

        // 2. Once `TerminalPromptReady` arrives, `context_handoff` flushes immediately via
        //    `AgentKey::Paste` + `AgentKey::Enter` (NOT raw `AgentKey::Text`)!
        f.manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalPromptReady {
                    terminal_id: "t1".into(),
                },
            )
            .await;
        assert_eq!(msg_status(&f, &msg_id), "delivered");
        let (terminal, sent) = keys(f.rx.try_recv().expect("SendAgentKeys context_handoff"));
        assert_eq!(terminal, "t1");
        assert_eq!(sent.len(), 2);
        match &sent[0] {
            AgentKey::Paste(body) => {
                assert!(body.contains("从 Claude 切换为 Codex"), "{body}");
                assert!(body.contains("offdesk dossier"), "{body}");
            }
            other => panic!("expected AgentKey::Paste for context_handoff, got {other:?}"),
        }
        assert_eq!(sent[1], AgentKey::Enter);
        let _ = bot_id;
    }

    #[tokio::test]
    async fn structured_bot_delivery_routes_messages_and_asks_with_auto_resume_and_env_vars() {
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        let structured_sid = "sess-struct-delivery";

        let (bot_id, msg_id) = {
            let conn = f.manager.db.get().unwrap();
            let probe = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1")
                .unwrap()
                .unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                structured_sid,
                "u1",
                "m1",
                offdesk_protocol::AgentKind::Claude,
                "/work/repo",
                "Probe",
                offdesk_protocol::AgentSessionStatus::Disconnected,
                true,
                None,
                Some("claude-opus-4-6"),
            )
            .unwrap();
            crate::db::agent_sessions::apply_update(
                &conn,
                structured_sid,
                None,
                None,
                Some("claude-conv-42"),
                None,
                None,
            )
            .unwrap();
            crate::db::terminal_bots::set_structured_runtime(
                &conn,
                &probe.id,
                "claude",
                structured_sid,
                false,
            )
            .unwrap();

            let msg_id = bot_messages::queue_line_notice_id(
                &conn,
                "u1",
                &probe.id,
                "用户：请汇报进度",
            )
            .unwrap()
            .unwrap();
            (probe.id, msg_id)
        };

        // 1. Deliver due Bot messages -> auto-resumes dormant structured session with
        //    OFFDESK_TERMINAL_ID = "t1", persists UserMessage event, sends AgentSessionPrompt.
        assert_eq!(f.manager.deliver_due_bot_messages().await, 1);
        assert_eq!(msg_status(&f, &msg_id), "delivered");

        match f.rx.try_recv().expect("AgentSessionStart") {
            HubToMachine::AgentSessionStart {
                session_id,
                resume_acp_session_id,
                env_vars,
                ..
            } => {
                assert_eq!(session_id, structured_sid);
                assert_eq!(resume_acp_session_id.as_deref(), Some("claude-conv-42"));
                assert_eq!(
                    env_vars.get("OFFDESK_TERMINAL_ID").map(String::as_str),
                    Some("t1")
                );
            }
            other => panic!("expected AgentSessionStart, got {other:?}"),
        }
        match f.rx.try_recv().expect("AgentSessionPrompt for message") {
            HubToMachine::AgentSessionPrompt {
                session_id, text, ..
            } => {
                assert_eq!(session_id, structured_sid);
                assert!(text.contains("请汇报进度"), "{text}");
            }
            other => panic!("expected AgentSessionPrompt, got {other:?}"),
        }

        // Verify UserMessage event was persisted in SQLite.
        {
            let conn = f.manager.db.get().unwrap();
            let evs = crate::db::agent_sessions::events_page(&conn, structured_sid, 0, 10).unwrap();
            assert_eq!(evs.len(), 1);
            assert!(evs[0].1.contains("\"user_message\"") && evs[0].1.contains("请汇报进度"));
        }

        // 2. Deliver due Bot ask answer (from `fixture` `f.ask_id`, clear delivery slot first) ->
        //    session is already Starting/live so NO second AgentSessionStart, only AgentSessionPrompt.
        f.manager.clear_delivery_slot(structured_sid);
        assert_eq!(f.manager.deliver_due_bot_asks().await, 1);
        {
            let conn = f.manager.db.get().unwrap();
            let status: String = conn
                .query_row(
                    "SELECT delivery_status FROM bot_asks WHERE id = ?1",
                    rusqlite::params![&f.ask_id],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(status, "delivered");
        }
        match f.rx.try_recv().expect("AgentSessionPrompt for ask") {
            HubToMachine::AgentSessionPrompt {
                session_id, text, ..
            } => {
                assert_eq!(session_id, structured_sid);
                assert!(!text.is_empty(), "{text}");
            }
            other => panic!("expected AgentSessionPrompt for ask, got {other:?}"),
        }
        assert!(f.rx.try_recv().is_err(), "never sends SendAgentKeys for structured Bot");
        let _ = bot_id;
    }

    #[tokio::test]
    async fn structured_bot_defers_remind_while_working_and_delivers_on_idle() {
        let mut f = fixture(Some(RunAgent::Antigravity), false).await;
        let structured_sid = "sess-remind-defer";
        let (_bot_id, msg_id) = {
            let conn = f.manager.db.get().unwrap();
            let bot = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1")
                .unwrap()
                .unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                structured_sid,
                "u1",
                "m1",
                offdesk_protocol::AgentKind::Antigravity,
                "/work",
                "Long Task Bot",
                offdesk_protocol::AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::terminal_bots::set_structured_runtime(
                &conn,
                &bot.id,
                "antigravity",
                structured_sid,
                false,
            )
            .unwrap();
            let msg_id = bot_messages::queue_line_notice_id(
                &conn,
                "u1",
                &bot.id,
                "[Offdesk] 定时提醒「巡检」：检查队列",
            )
            .unwrap()
            .unwrap();
            (bot.id, msg_id)
        };

        // While the structured session is `working` on a long task, deferrable reminder stays `pending`.
        assert_eq!(f.manager.deliver_due_bot_messages().await, 0);
        assert_eq!(msg_status(&f, &msg_id), "pending");
        assert!(f.rx.try_recv().is_err(), "must not deliver reminder while structured Bot is working");

        // Once the structured session finishes its long task and reports `Idle`, delivery proceeds!
        f.manager
            .handle_machine_message(
                "m1",
                offdesk_protocol::MachineToHub::AgentSessionUpdate {
                    session_id: structured_sid.to_string(),
                    status: Some(offdesk_protocol::AgentSessionStatus::Idle),
                    title: None,
                    acp_session_id: None,
                    available_models: None,
                    current_model_id: None,
                },
            )
            .await;

        assert_eq!(f.manager.deliver_due_bot_messages().await, 1);
        assert_eq!(msg_status(&f, &msg_id), "delivered");
        match f.rx.try_recv().expect("AgentSessionPrompt after Idle") {
            HubToMachine::AgentSessionPrompt { session_id, text, .. } => {
                assert_eq!(session_id, structured_sid);
                assert!(text.contains("定时提醒「巡检」"), "{text}");
            }
            other => panic!("expected AgentSessionPrompt, got {other:?}"),
        }
    }

    fn adopt_helper(conn: &rusqlite::Connection, tid: &str, name: &str) -> crate::db::terminal_bots::TerminalBotRow {
        crate::db::terminal_sessions::insert(conn, tid, "m1", name, "/work", 80, 24).unwrap();
        adopt_terminal(
            conn,
            "u1",
            &AdoptRequest {
                terminal_id: tid,
                name,
                role: None,
                handle: None,
                space_id: None,
                is_manager: false,
            },
        )
        .unwrap()
    }

    #[tokio::test]
    async fn side_chat_structured_clone_reply_delivers_to_clone_not_main_bot() {
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        let main_sid = "sess-main-probe";
        let clone_sid = "sess-clone-sidechat";

        let (reply_clone_id, reply_main_id) = {
            let conn = f.manager.db.get().unwrap();
            let probe = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1")
                .unwrap()
                .unwrap();
            let helper = adopt_helper(&conn, "t-helper", "Helper");

            crate::db::agent_sessions::insert_session(
                &conn,
                main_sid,
                "u1",
                "m1",
                offdesk_protocol::AgentKind::Claude,
                "/work/repo",
                "Probe Main",
                offdesk_protocol::AgentSessionStatus::Idle,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                clone_sid,
                "u1",
                "m1",
                offdesk_protocol::AgentKind::Claude,
                "/work/repo",
                "Probe Side Chat",
                offdesk_protocol::AgentSessionStatus::Disconnected,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::agent_sessions::apply_update(
                &conn,
                clone_sid,
                None,
                None,
                Some("acp-clone-99"),
                None,
                None,
            )
            .unwrap();
            crate::db::terminal_bots::set_structured_runtime(
                &conn,
                &probe.id,
                "claude",
                main_sid,
                false,
            )
            .unwrap();
            crate::db::terminal_bots::attach_session(&conn, "u1", &probe.id, clone_sid, None)
                .unwrap();
            crate::db::side_chats::register(&conn, "u1", clone_sid, main_sid).unwrap();

            // 1. Side chat clone asks @helper, and @helper replies.
            let q_clone = bot_messages::send_message(
                &conn,
                "u1",
                &Actor::Bot(probe.id.clone()),
                &bot_messages::SendInput {
                    kind: "question",
                    to: Some("@helper"),
                    text: "帮我查一下日志",
                    from_chat: Some(clone_sid),
                    ..Default::default()
                },
            )
            .unwrap();
            let r_clone = bot_messages::send_message(
                &conn,
                "u1",
                &Actor::Bot(helper.id.clone()),
                &bot_messages::SendInput {
                    kind: "reply",
                    reply_to: Some(&q_clone.id),
                    text: "日志一切正常",
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(r_clone.chat.as_deref(), Some(clone_sid));
            assert_eq!(r_clone.to_terminal_id, clone_sid);

            // Mark the outgoing question delivered so only the replies are due.
            assert!(bot_messages::claim_message(&conn, &q_clone.id));
            bot_messages::finish_message(&conn, &q_clone.id, true).unwrap();

            // 2. Main Bot also asks @helper, and @helper replies.
            let q_main = bot_messages::send_message(
                &conn,
                "u1",
                &Actor::Bot(probe.id.clone()),
                &bot_messages::SendInput {
                    kind: "question",
                    to: Some("@helper"),
                    text: "主对话查状态",
                    from_chat: Some("t1"),
                    ..Default::default()
                },
            )
            .unwrap();
            assert!(bot_messages::claim_message(&conn, &q_main.id));
            bot_messages::finish_message(&conn, &q_main.id, true).unwrap();
            let r_main = bot_messages::send_message(
                &conn,
                "u1",
                &Actor::Bot(helper.id.clone()),
                &bot_messages::SendInput {
                    kind: "reply",
                    reply_to: Some(&q_main.id),
                    text: "主对话状态正常",
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(r_main.chat, None);
            assert_eq!(r_main.to_terminal_id, main_sid);

            (r_clone.id, r_main.id)
        };

        // Deliver both replies in one pass: they must NOT coalesce into the main Bot!
        assert_eq!(f.manager.deliver_due_bot_messages().await, 2);
        assert_eq!(msg_status(&f, &reply_clone_id), "delivered");
        assert_eq!(msg_status(&f, &reply_main_id), "delivered");

        // Drain machine commands and assert each reply went to its exact session.
        let mut start_for_clone = false;
        let mut prompts: Vec<(String, String)> = Vec::new();
        while let Ok(cmd) = f.rx.try_recv() {
            match cmd {
                HubToMachine::AgentSessionStart {
                    session_id,
                    resume_acp_session_id,
                    env_vars,
                    ..
                } => {
                    assert_eq!(session_id, clone_sid, "only dormant clone should auto-resume");
                    assert_eq!(resume_acp_session_id.as_deref(), Some("acp-clone-99"));
                    // Must NOT inject main Bot's `t1` into the clone's OFFDESK_TERMINAL_ID
                    // (machine defaults it to `clone_sid`).
                    assert_ne!(
                        env_vars.get("OFFDESK_TERMINAL_ID").map(String::as_str),
                        Some("t1")
                    );
                    start_for_clone = true;
                }
                HubToMachine::AgentSessionPrompt { session_id, text, .. } => {
                    prompts.push((session_id, text));
                }
                other => panic!("unexpected machine command: {other:?}"),
            }
        }
        assert!(start_for_clone, "dormant clone should have auto-resumed");
        assert_eq!(prompts.len(), 2);
        assert!(
            prompts
                .iter()
                .any(|(sid, text)| sid == clone_sid && text.contains("日志一切正常")),
            "clone reply must deliver to clone_sid, got {prompts:?}"
        );
        assert!(
            prompts
                .iter()
                .any(|(sid, text)| sid == main_sid && text.contains("主对话状态正常")),
            "main reply must deliver to main_sid, got {prompts:?}"
        );
    }

    #[tokio::test]
    async fn pty_bot_structured_clone_reply_delivers_to_structured_clone_not_main_pty() {
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        let clone_sid = "sess-clone-of-pty-bot";

        let reply_id = {
            let conn = f.manager.db.get().unwrap();
            let probe = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1")
                .unwrap()
                .unwrap();
            let helper = adopt_helper(&conn, "t-helper2", "Helper2");

            // Probe stays in `pty` mode, but has a structured clone session attached.
            crate::db::agent_sessions::insert_session(
                &conn,
                clone_sid,
                "u1",
                "m1",
                offdesk_protocol::AgentKind::Claude,
                "/work/repo",
                "PTY Bot Clone",
                offdesk_protocol::AgentSessionStatus::Idle,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::terminal_bots::attach_session(&conn, "u1", &probe.id, clone_sid, None)
                .unwrap();

            let q = bot_messages::send_message(
                &conn,
                "u1",
                &Actor::Bot(probe.id.clone()),
                &bot_messages::SendInput {
                    kind: "question",
                    to: Some("@helper2"),
                    text: "查一下配置",
                    from_chat: Some(clone_sid),
                    ..Default::default()
                },
            )
            .unwrap();
            assert!(bot_messages::claim_message(&conn, &q.id));
            bot_messages::finish_message(&conn, &q.id, true).unwrap();

            let reply = bot_messages::send_message(
                &conn,
                "u1",
                &Actor::Bot(helper.id.clone()),
                &bot_messages::SendInput {
                    kind: "reply",
                    reply_to: Some(&q.id),
                    text: "配置已确认",
                    ..Default::default()
                },
            )
            .unwrap();
            reply.id
        };

        assert_eq!(f.manager.deliver_due_bot_messages().await, 1);
        assert_eq!(msg_status(&f, &reply_id), "delivered");
        match f.rx.try_recv().expect("AgentSessionPrompt to structured clone") {
            HubToMachine::AgentSessionPrompt { session_id, text, .. } => {
                assert_eq!(session_id, clone_sid);
                assert!(text.contains("配置已确认"), "{text}");
            }
            other => panic!("expected AgentSessionPrompt to clone (never PTY t1), got {other:?}"),
        }
        assert!(f.rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn structured_bot_pty_sub_session_reply_delivers_to_pty_sub_session_not_main() {
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        let main_sid = "sess-main-struct";
        let sub_pty = "t-sub-pty";

        // Register a live idle PTY sub-session on machine m1.
        f.manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalCreated {
                    request_id: "req-sub".into(),
                    terminal_id: sub_pty.into(),
                    title: "Sub PTY".into(),
                    cwd: "/work".into(),
                    cols: 80,
                    rows: 24,
                },
            )
            .await;
        f.manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalAgent {
                    terminal_id: sub_pty.into(),
                    agent: Some(RunAgent::Claude),
                },
            )
            .await;

        let reply_id = {
            let conn = f.manager.db.get().unwrap();
            crate::db::terminal_sessions::insert(&conn, sub_pty, "m1", "Sub PTY", "/work", 80, 24)
                .unwrap();
            let probe = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1")
                .unwrap()
                .unwrap();
            let helper = adopt_helper(&conn, "t-helper3", "Helper3");

            crate::db::agent_sessions::insert_session(
                &conn,
                main_sid,
                "u1",
                "m1",
                offdesk_protocol::AgentKind::Claude,
                "/work",
                "Main Struct",
                offdesk_protocol::AgentSessionStatus::Idle,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::terminal_bots::set_structured_runtime(
                &conn,
                &probe.id,
                "claude",
                main_sid,
                false,
            )
            .unwrap();
            crate::db::terminal_bots::attach_session(&conn, "u1", &probe.id, sub_pty, None)
                .unwrap();

            let q = bot_messages::send_message(
                &conn,
                "u1",
                &Actor::Bot(probe.id.clone()),
                &bot_messages::SendInput {
                    kind: "question",
                    to: Some("@helper3"),
                    text: "PTY支线提问",
                    from_chat: Some(sub_pty),
                    ..Default::default()
                },
            )
            .unwrap();
            assert!(bot_messages::claim_message(&conn, &q.id));
            bot_messages::finish_message(&conn, &q.id, true).unwrap();

            let reply = bot_messages::send_message(
                &conn,
                "u1",
                &Actor::Bot(helper.id.clone()),
                &bot_messages::SendInput {
                    kind: "reply",
                    reply_to: Some(&q.id),
                    text: "回复给PTY支线",
                    ..Default::default()
                },
            )
            .unwrap();
            reply.id
        };

        assert_eq!(f.manager.deliver_due_bot_messages().await, 1);
        assert_eq!(msg_status(&f, &reply_id), "delivered");
        match f.rx.try_recv().expect("SendAgentKeys to PTY sub-session") {
            HubToMachine::SendAgentKeys { terminal_id, .. } => {
                assert_eq!(terminal_id, sub_pty);
            }
            other => panic!("expected SendAgentKeys to sub_pty (never main_sid), got {other:?}"),
        }
        assert!(f.rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn side_chat_structured_clone_bot_ask_answer_delivers_to_clone_not_main_bot() {
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        let main_sid = "sess-ask-main";
        let clone_sid = "sess-ask-clone";

        let clone_ask_id = {
            let conn = f.manager.db.get().unwrap();
            // Mark the fixture's default ask already delivered so only our clone ask is due.
            assert!(bot_asks::claim_delivery(&conn, &f.ask_id).unwrap());
            bot_asks::finish_delivery(&conn, &f.ask_id, true).unwrap();

            let probe = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1")
                .unwrap()
                .unwrap();
            for (sid, title) in [(main_sid, "Main"), (clone_sid, "Clone")] {
                crate::db::agent_sessions::insert_session(
                    &conn,
                    sid,
                    "u1",
                    "m1",
                    offdesk_protocol::AgentKind::Claude,
                    "/work",
                    title,
                    offdesk_protocol::AgentSessionStatus::Idle,
                    true,
                    None,
                    None,
                )
                .unwrap();
            }
            crate::db::terminal_bots::set_structured_runtime(
                &conn,
                &probe.id,
                "claude",
                main_sid,
                false,
            )
            .unwrap();
            crate::db::terminal_bots::attach_session(&conn, "u1", &probe.id, clone_sid, None)
                .unwrap();

            let ask = bot_asks::create_ask(
                &conn,
                "u1",
                &Actor::Bot(probe.id.clone()),
                &bot_asks::NewAsk {
                    question: "分身需要确认方案",
                    options: &["方案A".to_string(), "方案B".to_string()],
                    recommended: None,
                    allow_free_text: true,
                    item: None,
                    terminal: Some(clone_sid),
                    secret_spec: None,
                },
            )
            .unwrap();
            assert_eq!(ask.terminal_id, clone_sid);
            bot_asks::answer_ask(
                &conn,
                "u1",
                &Actor::Owner,
                &ask.id,
                &bot_asks::AnswerInput {
                    option_id: None,
                    text: Some("用方案A"),
                },
                None,
            )
            .unwrap();
            ask.id
        };

        assert_eq!(f.manager.deliver_due_bot_asks().await, 1);
        {
            let conn = f.manager.db.get().unwrap();
            let status: String = conn
                .query_row(
                    "SELECT delivery_status FROM bot_asks WHERE id = ?1",
                    rusqlite::params![&clone_ask_id],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(status, "delivered");
        }
        match f.rx.try_recv().expect("AgentSessionPrompt to clone") {
            HubToMachine::AgentSessionPrompt { session_id, text, .. } => {
                assert_eq!(session_id, clone_sid);
                assert!(text.contains("用方案A"), "{text}");
            }
            other => panic!("expected AgentSessionPrompt to clone_sid (never main_sid), got {other:?}"),
        }
        assert!(f.rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn dossier_notice_for_secondary_session_never_funnels_into_primary_structured_bot() {
        let mut f = fixture(Some(RunAgent::Claude), false).await;
        let main_sid = "sess-notice-main";
        let clone_sid = "sess-notice-clone";
        let sub_pty = "t-notice-sub-hibernated";

        let bot_id = {
            let conn = f.manager.db.get().unwrap();
            let probe = crate::db::terminal_bots::find_bot_for_terminal(&conn, "u1", "t1")
                .unwrap()
                .unwrap();
            for (sid, title) in [(main_sid, "Main"), (clone_sid, "Clone")] {
                crate::db::agent_sessions::insert_session(
                    &conn,
                    sid,
                    "u1",
                    "m1",
                    offdesk_protocol::AgentKind::Claude,
                    "/work",
                    title,
                    offdesk_protocol::AgentSessionStatus::Idle,
                    true,
                    None,
                    None,
                )
                .unwrap();
            }
            crate::db::terminal_bots::set_structured_runtime(
                &conn,
                &probe.id,
                "claude",
                main_sid,
                false,
            )
            .unwrap();
            crate::db::terminal_bots::attach_session(&conn, "u1", &probe.id, clone_sid, None)
                .unwrap();

            crate::db::terminal_sessions::insert(&conn, sub_pty, "m1", "Sub", "/work", 80, 24)
                .unwrap();
            crate::db::terminal_sessions::mark_hibernated(
                &conn,
                sub_pty,
                1_700_000_000_000,
                "/work",
                80,
                24,
            )
            .unwrap();
            crate::db::terminal_bots::attach_session(&conn, "u1", &probe.id, sub_pty, None)
                .unwrap();

            conn.execute(
                "INSERT INTO bot_dossier_notices (id, user_id, bot_id, version, status, created_at, status_at)
                 VALUES ('n-sub-pty', 'u1', ?1, 2, 'pending', 1, 1),
                        ('n-clone', 'u1', ?1, 2, 'pending', 1, 1)",
                rusqlite::params![&probe.id],
            )
            .unwrap();
            probe.id
        };

        // 1. Secondary hibernated PTY notice must stay pending and NEVER funnel into `main_sid`.
        let sub_notice = bot_dossier::NoticeRow {
            id: "n-sub-pty".into(),
            user_id: "u1".into(),
            bot_id: bot_id.clone(),
            bot_name: "Probe".into(),
            terminal_id: sub_pty.into(),
            version: 2,
        };
        assert!(!f.manager.attempt_dossier_notice_delivery(&sub_notice).await);
        assert!(f.rx.try_recv().is_err(), "hibernated sub-session notice must not hit main_sid");

        // 2. Secondary structured clone notice delivers directly to `clone_sid`, never `main_sid`.
        let clone_notice = bot_dossier::NoticeRow {
            id: "n-clone".into(),
            user_id: "u1".into(),
            bot_id,
            bot_name: "Probe".into(),
            terminal_id: clone_sid.into(),
            version: 2,
        };
        assert!(f.manager.attempt_dossier_notice_delivery(&clone_notice).await);
        match f.rx.try_recv().expect("AgentSessionPrompt to clone_sid") {
            HubToMachine::AgentSessionPrompt { session_id, .. } => {
                assert_eq!(session_id, clone_sid);
            }
            other => panic!("expected AgentSessionPrompt to clone_sid, got {other:?}"),
        }
        assert!(f.rx.try_recv().is_err());
    }
}
