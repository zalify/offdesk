use offdesk_protocol::{
    AgentKey, BotSleepState, BrowserEvent, HubToMachine, TerminalAttention, TerminalInfo,
    TerminalQueueSnapshot,
};

use crate::db::{agent_runs, prompt_queue as db_queue, terminal_bots};
use crate::machine_manager::{control_action_allowed, AnswerError, MachineManager, WakeError};

/// Resolved target for per-terminal prompt queue operations.
pub(crate) enum PromptTarget {
    /// Live terminal ready to accept `SendAgentKeys`.
    Live { machine_id: String },
    /// Non-archived Bot whose terminal is hibernated, hibernating, waking, or wake_failed.
    SleepingBot {
        machine_id: String,
        sleep_state: BotSleepState,
    },
    /// Native structured `agent_sessions` row (bound to a Bot or standalone structured chat).
    StructuredSession {
        machine_id: String,
        session_id: String,
    },
}

impl PromptTarget {
    pub(crate) fn machine_id(&self) -> &str {
        match self {
            Self::Live { machine_id }
            | Self::SleepingBot { machine_id, .. }
            | Self::StructuredSession { machine_id, .. } => machine_id,
        }
    }
}

/// Sanitize a queued prompt body for `AgentKey::Text`: collapse newlines/tabs into
/// spaces and drop other control characters so `AgentKey::is_allowed` always holds.
pub(crate) fn sanitize_prompt_body(body: &str) -> String {
    let cleaned: String = body
        .chars()
        .map(|c| match c {
            '\r' | '\n' | '\t' => ' ',
            c if c.is_control() => ' ',
            other => other,
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.chars().count() <= 2000 {
        trimmed.to_string()
    } else {
        trimmed.chars().take(2000).collect()
    }
}

/// Minimum character length above which a single-line prompt is sent as a
/// bracketed `AgentKey::Paste` (when the machine supports it) instead of raw
/// `AgentKey::Text`, preventing rapid-input paste-burst detectors in Codex/TUI
/// agents from swallowing the trailing `Enter`.
pub(crate) const PASTE_THRESHOLD_CHARS: usize = 120;

/// The keys that type `body` into an agent and send it. A node that pastes
/// (`AGENT_PASTE_CAPABILITY`) gets a multi-line or long message (> `PASTE_THRESHOLD_CHARS`)
/// as one bracketed paste, line breaks kept, up to `MAX_PASTE_CHARS`; otherwise it is typed
/// as one line (`sanitize_prompt_body`). `None` when there is nothing to send.
pub(crate) fn prompt_keys(body: &str, paste: bool) -> Option<Vec<AgentKey>> {
    let key = if paste {
        let text: String = body
            .replace("\r\n", "\n")
            .chars()
            .map(|c| match c {
                '\r' => '\n',
                '\n' | '\t' => c,
                c if c.is_control() => ' ',
                other => other,
            })
            .collect();
        let text = text.trim();
        if text.is_empty() {
            return None;
        }
        if text.contains('\n') || text.chars().count() > PASTE_THRESHOLD_CHARS {
            AgentKey::Paste(text.chars().take(offdesk_protocol::MAX_PASTE_CHARS).collect())
        } else {
            AgentKey::Text(text.to_string())
        }
    } else {
        let line = sanitize_prompt_body(body);
        if line.is_empty() {
            return None;
        }
        AgentKey::Text(line)
    };
    Some(vec![key, AgentKey::Enter])
}

/// A message longer than a node can paste: refused up front rather than cut short.
pub(crate) fn prompt_too_long(body: &str) -> bool {
    body.trim().chars().count() > offdesk_protocol::MAX_PASTE_CHARS
}

impl MachineManager {
    /// `prompt_keys` for a terminal on `machine_id`.
    pub(crate) async fn prompt_keys_for(&self, machine_id: &str, body: &str) -> Option<Vec<AgentKey>> {
        let paste = self
            .machine_supports(machine_id, offdesk_protocol::AGENT_PASTE_CAPABILITY)
            .await;
        prompt_keys(body, paste)
    }

    pub async fn find_user_terminal(
        &self,
        user_id: &str,
        terminal_id: &str,
    ) -> Option<TerminalInfo> {
        self.list_terminals_for_user(user_id, None)
            .await
            .into_iter()
            .find(|t| t.id == terminal_id)
    }

    /// Resolve a user's terminal for prompt-queue operations, including non-archived
    /// Bots and hibernated resumable non-Bot / side-chat terminals that are currently
    /// hibernated, hibernating, waking, or wake_failed.
    pub(crate) async fn find_user_prompt_target(
        &self,
        user_id: &str,
        terminal_id: &str,
    ) -> Option<PromptTarget> {
        let sleeping_target = if let Ok(conn) = self.db.get() {
            if let Ok(Some(bot)) = terminal_bots::find_active_bot_by_terminal(&conn, terminal_id) {
                if bot.user_id == user_id {
                    let sleep_state = self.terminal_sleep_state(&conn, terminal_id);
                    if sleep_state != BotSleepState::Active {
                        Some((bot.machine_id, sleep_state))
                    } else {
                        None
                    }
                } else {
                    None
                }
            } else {
                // Non-Bot / side-chat hibernated resumable terminal (`terminal_sessions`).
                let sleep_state = self.terminal_sleep_state(&conn, terminal_id);
                if sleep_state != BotSleepState::Active {
                    crate::db::terminal_sessions::find_by_id(&conn, terminal_id)
                        .ok()
                        .flatten()
                        .filter(|row| row.destroyed_at.is_none())
                        .and_then(|row| {
                            let owned = crate::db::machines::find_machines_by_user(&conn, user_id)
                                .ok()
                                .is_some_and(|ms| ms.iter().any(|m| m.id == row.machine_id));
                            owned.then_some((row.machine_id, sleep_state))
                        })
                } else {
                    None
                }
            }
        } else {
            None
        };
        if let Some((machine_id, sleep_state)) = sleeping_target {
            return Some(PromptTarget::SleepingBot {
                machine_id,
                sleep_state,
            });
        }
        if let Ok(conn) = self.db.get() {
            if let Ok(Some(sess)) = crate::db::agent_sessions::find_session(&conn, terminal_id) {
                if sess.user_id == user_id {
                    return Some(PromptTarget::StructuredSession {
                        machine_id: sess.machine_id,
                        session_id: sess.id,
                    });
                }
            }
        }
        self.find_user_terminal(user_id, terminal_id)
            .await
            .map(|t| PromptTarget::Live {
                machine_id: t.machine_id,
            })
    }

    /// Resolve effective `(owner_user_id, is_owner, space_id)` for a prompt operation.
    /// Allows both the terminal's owner and any Space Member of the terminal's Bot Space.
    pub(crate) fn resolve_prompt_space_access(
        &self,
        caller_user_id: &str,
        terminal_id: &str,
    ) -> (String, bool, Option<String>) {
        if let Ok(conn) = self.db.get() {
            if let Ok(Some(access)) =
                crate::db::space_members::resolve_terminal_access(&conn, caller_user_id, terminal_id)
            {
                return (access.owner_user_id, access.is_owner, access.space_id);
            }
        }
        (caller_user_id.to_string(), true, None)
    }

    fn attribute_prompt_body(
        &self,
        caller_user_id: &str,
        space_id: Option<&str>,
        is_owner: bool,
        body: &str,
    ) -> String {
        let Ok(conn) = self.db.get() else {
            return body.to_string();
        };
        crate::db::space_members::format_shared_space_message(
            &conn,
            caller_user_id,
            space_id,
            is_owner,
            body,
        )
    }

    /// Enqueue a prompt onto a terminal (or sleeping Bot) and wake the Bot if it is
    /// currently hibernated or previously failed to wake.
    pub async fn enqueue_terminal_prompt(
        &self,
        user_id: &str,
        terminal_id: &str,
        body: &str,
    ) -> Result<TerminalQueueSnapshot, AnswerError> {
        let trimmed = body.trim();
        if trimmed.is_empty() {
            return Err(AnswerError::BadRequest("Prompt body cannot be empty"));
        }
        if prompt_too_long(trimmed) {
            return Err(AnswerError::BadRequest(
                "The message is longer than 20,000 characters: send it as a file",
            ));
        }
        let (owner_user_id, is_owner, space_id) =
            self.resolve_prompt_space_access(user_id, terminal_id);
        let formatted_body =
            self.attribute_prompt_body(user_id, space_id.as_deref(), is_owner, trimmed);
        let owner = owner_user_id.as_str();
        let target = self
            .find_user_prompt_target(owner, terminal_id)
            .await
            .ok_or(AnswerError::NotFound)?;

        let machine_id = target.machine_id().to_string();
        if let PromptTarget::StructuredSession { session_id, .. } = target {
            if !self.user_can_access_machine(owner, &machine_id).await {
                return Err(AnswerError::Unavailable("The machine is offline"));
            }
            // When the structured session is currently mid-turn (`working` / `starting`)
            // or already has queued prompts waiting in Hub's queue, enqueue into
            // `terminal_prompt_queue` instead of dispatching blindly into the node's
            // hidden single-flight queue. That way:
            // 1. The UI immediately shows the Queue Strip (`队列中 · 立即发送 / 撤回 / 取消`);
            // 2. Clicking Stop pauses the queue instead of silently discarding the prompt;
            // 3. `AgentSessionUpdate(Idle)` flushes the queue in order automatically.
            let should_queue_in_hub = {
                let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
                let busy = crate::db::agent_sessions::find_session(&conn, &session_id)
                    .ok()
                    .flatten()
                    .is_some_and(|s| matches!(s.status.as_str(), "working" | "starting"));
                let has_queued = db_queue::list_queued(&conn, owner, terminal_id)
                    .map(|items| !items.is_empty())
                    .unwrap_or(false);
                busy || has_queued
            };
            if should_queue_in_hub {
                let snapshot = {
                    let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
                    db_queue::enqueue(&conn, owner, &machine_id, terminal_id, &formatted_body)
                        .map_err(|_| AnswerError::Internal)?;
                    db_queue::get_snapshot(&conn, owner, terminal_id)
                        .map_err(|_| AnswerError::Internal)?
                };
                self.broadcast_prompt_queue(owner, terminal_id);
                return Ok(snapshot);
            }
            self.deliver_to_structured_session(owner, &session_id, formatted_body, None)
                .await
                .map_err(|err| match err {
                    crate::machine_manager::StructuredModeError::NotFound(_) => {
                        AnswerError::NotFound
                    }
                    crate::machine_manager::StructuredModeError::BadRequest(_) => {
                        AnswerError::BadRequest("Invalid structured prompt request")
                    }
                    crate::machine_manager::StructuredModeError::Conflict(_) => {
                        AnswerError::Unavailable("The machine is offline")
                    }
                    crate::machine_manager::StructuredModeError::Internal(_) => {
                        AnswerError::Internal
                    }
                })?;
            let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
            return db_queue::get_snapshot(&conn, owner, terminal_id)
                .map_err(|_| AnswerError::Internal);
        }
        if let PromptTarget::SleepingBot { sleep_state, .. } = target {
            if !self.user_can_access_machine(owner, &machine_id).await {
                return Err(AnswerError::Unavailable("The machine is offline"));
            }
            if matches!(
                sleep_state,
                BotSleepState::Hibernated | BotSleepState::WakeFailed
            ) {
                match self.ensure_terminal_awake(terminal_id).await {
                    Ok(_) => {}
                    Err(WakeError::MachineOffline(_)) => {
                        return Err(AnswerError::Unavailable("The machine is offline"));
                    }
                    Err(WakeError::Unsupported(_)) => {
                        return Err(AnswerError::Unavailable(
                            "Machine does not support terminal wake",
                        ));
                    }
                    Err(WakeError::Conflict(_)) => {
                        // Transitioning through Hibernating; on_terminal_hibernated will wake it.
                    }
                    Err(WakeError::NotFound) => return Err(AnswerError::NotFound),
                    Err(WakeError::Internal(_)) => return Err(AnswerError::Internal),
                }
            }
        }

        let snapshot = {
            let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
            db_queue::enqueue(&conn, owner, &machine_id, terminal_id, &formatted_body)
                .map_err(|_| AnswerError::Internal)?;
            if matches!(target, PromptTarget::SleepingBot { .. }) {
                let _ = db_queue::set_paused(&conn, owner, terminal_id, false, None);
            }
            db_queue::get_snapshot(&conn, owner, terminal_id)
                .map_err(|_| AnswerError::Internal)?
        };
        self.broadcast_prompt_queue(owner, terminal_id);

        if matches!(target, PromptTarget::SleepingBot { .. }) {
            let latest_state = self
                .db
                .get()
                .ok()
                .map(|c| self.terminal_sleep_state(&c, terminal_id));
            match latest_state {
                Some(BotSleepState::Active) => {
                    self.try_dispatch_next_queued_prompt(owner, &machine_id, terminal_id)
                        .await;
                    let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
                    return db_queue::get_snapshot(&conn, owner, terminal_id)
                        .map_err(|_| AnswerError::Internal);
                }
                Some(BotSleepState::Hibernated | BotSleepState::WakeFailed) => {
                    let _ = self.ensure_terminal_awake(terminal_id).await;
                }
                _ => {}
            }
        }

        Ok(snapshot)
    }

    pub fn broadcast_prompt_queue(&self, user_id: &str, terminal_id: &str) {
        let snapshot = {
            let Ok(conn) = self.db.get() else {
                return;
            };
            db_queue::get_snapshot(&conn, user_id, terminal_id).ok()
        };
        if let Some(snapshot) = snapshot {
            self.send_event(
                Some(user_id.to_string()),
                BrowserEvent::TerminalQueueUpdated(snapshot),
            );
        }
    }

    /// Auto-pause a terminal's prompt queue (only when there are queued prompts waiting)
    /// so subsequent prompts never pile into a failed, blocked, or interrupted turn.
    pub fn pause_prompt_queue_if_non_empty(
        &self,
        user_id: &str,
        terminal_id: &str,
        reason: &str,
    ) {
        let snapshot = {
            let Ok(conn) = self.db.get() else {
                return;
            };
            let Ok(items) = db_queue::list_queued(&conn, user_id, terminal_id) else {
                return;
            };
            if items.is_empty() {
                return;
            }
            if db_queue::set_paused(&conn, user_id, terminal_id, true, Some(reason)).is_ok() {
                db_queue::get_snapshot(&conn, user_id, terminal_id).ok()
            } else {
                None
            }
        };
        if let Some(snapshot) = snapshot {
            self.send_event(
                Some(user_id.to_string()),
                BrowserEvent::TerminalQueueUpdated(snapshot),
            );
        }
    }

    /// Attempt to pop and inject the next queued prompt for `terminal_id` when the
    /// agent turn becomes idle/finished. Respects pause state, `msg_wake_suppression_reason`,
    /// open `agent_run_requests`, and `TerminalAttention::Confirmation`.
    pub async fn try_dispatch_next_queued_prompt(
        &self,
        user_id: &str,
        machine_id: &str,
        terminal_id: &str,
    ) -> bool {
        if self.msg_wake_suppression_reason(terminal_id, None).is_some() {
            return false;
        }
        // Structured `agent_sessions` dispatch directly through `deliver_to_structured_session`
        // once the session is no longer `working` / `starting` / `asked`.
        let structured_session = self.db.get().ok().and_then(|conn| {
            crate::db::agent_sessions::find_session(&conn, terminal_id)
                .ok()
                .flatten()
                .filter(|s| s.user_id == user_id)
        });
        if let Some(sess) = structured_session {
            if matches!(sess.status.as_str(), "working" | "starting" | "asked") {
                return false;
            }
            if !self.user_can_access_machine(user_id, &sess.machine_id).await {
                return false;
            }
            let next = {
                let Ok(conn) = self.db.get() else {
                    return false;
                };
                match db_queue::pop_next_queued(&conn, user_id, terminal_id) {
                    Ok(Some(item)) => item,
                    _ => return false,
                }
            };
            let send_res = self
                .deliver_to_structured_session(user_id, &sess.id, next.body, None)
                .await;
            if send_res.is_err() {
                if let Ok(conn) = self.db.get() {
                    let _ = db_queue::mark_failed(&conn, user_id, &next.id, "Delivery failed");
                    let _ = db_queue::set_paused(
                        &conn,
                        user_id,
                        terminal_id,
                        true,
                        Some("Machine offline while dispatching queued prompt"),
                    );
                }
                self.broadcast_prompt_queue(user_id, terminal_id);
                return false;
            }
            self.broadcast_prompt_queue(user_id, terminal_id);
            return true;
        }
        if let Some(term) = self.find_user_terminal(user_id, terminal_id).await {
            if matches!(term.attention, Some(TerminalAttention::Confirmation)) {
                return false;
            }
        }
        let next = {
            let Ok(conn) = self.db.get() else {
                return false;
            };
            // Never pop and inject a queued prompt while the terminal is still
            // hibernated, waking, or mid-runtime-switch: an agent's early
            // `SessionStart` hook emits `AgentSignal::Idle` before the TUI has
            // finished mounting its input loop. `on_terminal_prompt_ready`
            // flushes the queue once `PromptReadyGate` confirms the TUI is ready.
            if !self.terminal_ready_for_prompt_delivery(&conn, terminal_id) {
                return false;
            }
            if let Ok(Some(run)) = agent_runs::latest_for_terminal(&conn, terminal_id) {
                if agent_runs::open_request(&conn, &run.id)
                    .ok()
                    .flatten()
                    .is_some()
                {
                    return false;
                }
            }
            match db_queue::pop_next_queued(&conn, user_id, terminal_id) {
                Ok(Some(item)) => item,
                _ => return false,
            }
        };

        let Some(keys) = self.prompt_keys_for(machine_id, &next.body).await else {
            if let Ok(conn) = self.db.get() {
                let _ = db_queue::mark_failed(&conn, user_id, &next.id, "Prompt was empty");
            }
            self.broadcast_prompt_queue(user_id, terminal_id);
            return false;
        };

        let send_res = self
            .send_to_machine(
                machine_id,
                HubToMachine::SendAgentKeys {
                    terminal_id: terminal_id.to_string(),
                    keys,
                },
            )
            .await;

        if send_res.is_err() {
            if let Ok(conn) = self.db.get() {
                let _ = db_queue::mark_failed(&conn, user_id, &next.id, "Machine offline");
                let _ = db_queue::set_paused(
                    &conn,
                    user_id,
                    terminal_id,
                    true,
                    Some("Machine offline while dispatching queued prompt"),
                );
            }
            self.broadcast_prompt_queue(user_id, terminal_id);
            return false;
        }

        self.broadcast_prompt_queue(user_id, terminal_id);
        true
    }

    /// Inject a steering prompt immediately into the terminal without mutating the queue.
    /// When `terminal_id` belongs to a hibernated, hibernating, waking, or wake_failed Bot,
    /// queues the prompt (clearing any stale pause) and wakes the Bot so the message is
    /// dispatched automatically once `TerminalPromptReady` arrives.
    pub async fn steer_terminal_prompt(
        &self,
        user_id: &str,
        terminal_id: &str,
        body: &str,
        device_id: Option<&str>,
    ) -> Result<TerminalQueueSnapshot, AnswerError> {
        if body.trim().is_empty() {
            return Err(AnswerError::BadRequest("Prompt body cannot be empty"));
        }
        if prompt_too_long(body) {
            return Err(AnswerError::BadRequest(
                "The message is longer than 20,000 characters: send it as a file",
            ));
        }
        let (owner_user_id, is_owner, space_id) =
            self.resolve_prompt_space_access(user_id, terminal_id);
        let formatted_body =
            self.attribute_prompt_body(user_id, space_id.as_deref(), is_owner, body.trim());
        let owner = owner_user_id.as_str();
        let target = self
            .find_user_prompt_target(owner, terminal_id)
            .await
            .ok_or(AnswerError::NotFound)?;
        let device = device_id.filter(|d| !d.is_empty());

        let live_machine_id = match target {
            PromptTarget::StructuredSession {
                machine_id,
                session_id,
            } => {
                if !self.user_can_access_machine(owner, &machine_id).await {
                    return Err(AnswerError::Unavailable("The machine is offline"));
                }
                // True mid-turn steer ("立即发送 / 插队") on a busy structured session:
                // - When the node advertises `AGENT_NATIVE_STEER_CAPABILITY` and the
                //   session engine natively supports non-destructive mid-turn steering
                //   (`antigravity` concurrent `session/prompt`, `claude` `priority:"now"`,
                //   `codex` `turn/steer`), deliver `AgentSessionPrompt` directly WITHOUT
                //   sending destructive `AgentSessionCancel` so background tasks (`gh run
                //   watch`, subagents, crons) survive steering!
                // - For older nodes or non-steerable engines (`grok`, `kimi`), fall back
                //   to cancelling the in-flight turn first on the same ordered channel.
                let session_info = self.db.get().ok().and_then(|conn| {
                    crate::db::agent_sessions::find_session(&conn, &session_id)
                        .ok()
                        .flatten()
                });
                let is_working = session_info
                    .as_ref()
                    .is_some_and(|s| s.status == "working");
                let engine_supports_native_steer = session_info.as_ref().is_some_and(|s| {
                    matches!(s.agent_kind.as_str(), "antigravity" | "claude" | "codex")
                });
                let use_native_steer = engine_supports_native_steer
                    && self
                        .machine_supports(&machine_id, offdesk_protocol::AGENT_NATIVE_STEER_CAPABILITY)
                        .await;
                if is_working && !use_native_steer {
                    let _ = self
                        .send_to_machine(
                            &machine_id,
                            HubToMachine::AgentSessionCancel {
                                session_id: session_id.clone(),
                            },
                        )
                        .await;
                }
                self.deliver_to_structured_session(owner, &session_id, formatted_body, None)
                    .await
                    .map_err(|err| match err {
                        crate::machine_manager::StructuredModeError::NotFound(_) => {
                            AnswerError::NotFound
                        }
                        crate::machine_manager::StructuredModeError::BadRequest(_) => {
                            AnswerError::BadRequest("Invalid structured prompt request")
                        }
                        crate::machine_manager::StructuredModeError::Conflict(_) => {
                            AnswerError::Unavailable("The machine is offline")
                        }
                        crate::machine_manager::StructuredModeError::Internal(_) => {
                            AnswerError::Internal
                        }
                    })?;
                let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
                if db_queue::list_queued(&conn, owner, terminal_id)
                    .map(|items| items.is_empty())
                    .unwrap_or(false)
                {
                    let _ = db_queue::set_paused(&conn, owner, terminal_id, false, None);
                }
                return db_queue::get_snapshot(&conn, owner, terminal_id)
                    .map_err(|_| AnswerError::Internal);
            }
            PromptTarget::Live { machine_id } => {
                if !self.user_can_access_machine(owner, &machine_id).await {
                    return Err(AnswerError::Unavailable("The machine is offline"));
                }
                if is_owner
                    && !control_action_allowed(
                        self.get_controller(owner, &machine_id).as_deref(),
                        device,
                    )
                {
                    return Err(AnswerError::Conflict("Take control of the machine first"));
                }
                machine_id
            }
            PromptTarget::SleepingBot {
                machine_id,
                sleep_state,
            } => {
                if !self.user_can_access_machine(owner, &machine_id).await {
                    return Err(AnswerError::Unavailable("The machine is offline"));
                }
                if is_owner
                    && !control_action_allowed(
                        self.get_controller(owner, &machine_id).as_deref(),
                        device,
                    )
                {
                    return Err(AnswerError::Conflict("Take control of the machine first"));
                }

                let mut became_active = false;
                if matches!(
                    sleep_state,
                    BotSleepState::Hibernated | BotSleepState::WakeFailed
                ) {
                    match self.ensure_terminal_awake(terminal_id).await {
                        Ok(BotSleepState::Active) => {
                            became_active = true;
                        }
                        Ok(_) => {}
                        Err(WakeError::MachineOffline(_)) => {
                            return Err(AnswerError::Unavailable("The machine is offline"));
                        }
                        Err(WakeError::Unsupported(_)) => {
                            return Err(AnswerError::Unavailable(
                                "Machine does not support terminal wake",
                            ));
                        }
                        Err(WakeError::Conflict(_)) => {
                            // Bot is transitioning through Hibernating; queue now and wake once hibernated.
                        }
                        Err(WakeError::NotFound) => return Err(AnswerError::NotFound),
                        Err(WakeError::Internal(_)) => return Err(AnswerError::Internal),
                    }
                }

                if became_active {
                    machine_id
                } else {
                    let snapshot = {
                        let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
                        db_queue::enqueue(&conn, owner, &machine_id, terminal_id, &formatted_body)
                            .map_err(|_| AnswerError::Internal)?;
                        let _ = db_queue::set_paused(&conn, owner, terminal_id, false, None);
                        db_queue::get_snapshot(&conn, owner, terminal_id)
                            .map_err(|_| AnswerError::Internal)?
                    };
                    self.broadcast_prompt_queue(owner, terminal_id);

                    // Guard against races where the session finished waking or hibernating concurrently.
                    let latest_state = self
                        .db
                        .get()
                        .ok()
                        .map(|c| self.terminal_sleep_state(&c, terminal_id));
                    match latest_state {
                        Some(BotSleepState::Active) => {
                            self.try_dispatch_next_queued_prompt(owner, &machine_id, terminal_id)
                                .await;
                            let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
                            return db_queue::get_snapshot(&conn, owner, terminal_id)
                                .map_err(|_| AnswerError::Internal);
                        }
                        Some(BotSleepState::Hibernated | BotSleepState::WakeFailed) => {
                            let _ = self.ensure_terminal_awake(terminal_id).await;
                        }
                        _ => {}
                    }
                    return Ok(snapshot);
                }
            }
        };

        let keys = self
            .prompt_keys_for(&live_machine_id, &formatted_body)
            .await
            .ok_or(AnswerError::BadRequest("Prompt body cannot be empty"))?;
        self.send_to_machine(
            &live_machine_id,
            HubToMachine::SendAgentKeys {
                terminal_id: terminal_id.to_string(),
                keys,
            },
        )
        .await
        .map_err(|_| AnswerError::Unavailable("The machine is offline"))?;

        let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
        db_queue::get_snapshot(&conn, owner, terminal_id).map_err(|_| AnswerError::Internal)
    }

    /// Inject structured TUI keys (e.g. `ask_question` arrows/space/Enter) directly into a
    /// terminal via `HubToMachine::SendAgentKeys` (`tmux send-keys`), avoiding a fragile
    /// short-lived `tmux attach-session` WebSocket.
    pub async fn send_terminal_keys(
        &self,
        user_id: &str,
        terminal_id: &str,
        keys: Vec<AgentKey>,
        device_id: Option<&str>,
    ) -> Result<(), AnswerError> {
        if !offdesk_protocol::validate_agent_keys(&keys) {
            return Err(AnswerError::BadRequest("Invalid key sequence"));
        }
        let (owner_user_id, is_owner, _) =
            self.resolve_prompt_space_access(user_id, terminal_id);
        let owner = owner_user_id.as_str();
        let terminal = self
            .find_user_terminal(owner, terminal_id)
            .await
            .ok_or(AnswerError::NotFound)?;
        let device = device_id.filter(|d| !d.is_empty());
        if is_owner
            && !control_action_allowed(
                self.get_controller(owner, &terminal.machine_id).as_deref(),
                device,
            )
        {
            return Err(AnswerError::Conflict("Take control of the machine first"));
        }
        let needs_tui_caps = keys.len() > 8
            || keys
                .iter()
                .any(AgentKey::requires_tui_keys_capability);
        if needs_tui_caps
            && !self
                .machine_supports(
                    &terminal.machine_id,
                    offdesk_protocol::AGENT_TUI_KEYS_CAPABILITY,
                )
                .await
        {
            return Err(AnswerError::Unavailable(
                "Node does not support TUI navigation keys yet",
            ));
        }
        self.send_to_machine(
            &terminal.machine_id,
            HubToMachine::SendAgentKeys {
                terminal_id: terminal.id.clone(),
                keys,
            },
        )
        .await
        .map_err(|_| AnswerError::Unavailable("The machine is offline"))
    }

    /// "Stop & run" (`jump`): send Ctrl+C (`\x03`), pause briefly, then immediately
    /// dispatch the targeted queued prompt and unpause the queue.
    pub async fn jump_queued_prompt(
        &self,
        user_id: &str,
        terminal_id: &str,
        item_id: &str,
        device_id: Option<&str>,
    ) -> Result<TerminalQueueSnapshot, AnswerError> {
        let terminal = self
            .find_user_terminal(user_id, terminal_id)
            .await
            .ok_or(AnswerError::NotFound)?;
        let device = device_id.filter(|d| !d.is_empty());
        if !control_action_allowed(
            self.get_controller(user_id, &terminal.machine_id).as_deref(),
            device,
        ) {
            return Err(AnswerError::Conflict("Take control of the machine first"));
        }
        let item = {
            let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
            db_queue::take_specific_queued(&conn, user_id, terminal_id, item_id)
                .map_err(|_| AnswerError::Internal)?
                .ok_or(AnswerError::NotFound)?
        };
        let keys = self
            .prompt_keys_for(&terminal.machine_id, &item.body)
            .await
            .ok_or(AnswerError::BadRequest("Prompt body cannot be empty"))?;

        // Interrupt current turn first
        self.send_to_machine(
            &terminal.machine_id,
            HubToMachine::SendAgentKeys {
                terminal_id: terminal.id.clone(),
                keys: vec![AgentKey::CtrlC],
            },
        )
        .await
        .map_err(|_| AnswerError::Unavailable("The machine is offline"))?;

        tokio::time::sleep(std::time::Duration::from_millis(120)).await;

        let send_res = self
            .send_to_machine(
                &terminal.machine_id,
                HubToMachine::SendAgentKeys {
                    terminal_id: terminal.id.clone(),
                    keys,
                },
            )
            .await;

        let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
        if send_res.is_err() {
            let _ = db_queue::mark_failed(&conn, user_id, &item.id, "Machine offline");
            let _ = db_queue::set_paused(
                &conn,
                user_id,
                terminal_id,
                true,
                Some("Machine offline while jumping to queued prompt"),
            );
            self.broadcast_prompt_queue(user_id, terminal_id);
            return Err(AnswerError::Unavailable("The machine is offline"));
        }
        let _ = db_queue::set_paused(&conn, user_id, terminal_id, false, None);
        let snapshot =
            db_queue::get_snapshot(&conn, user_id, terminal_id).map_err(|_| AnswerError::Internal)?;
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::TerminalQueueUpdated(snapshot.clone()),
        );
        Ok(snapshot)
    }

    /// Resume a paused queue and immediately attempt to dispatch the next item if ready.
    pub async fn resume_prompt_queue(
        &self,
        user_id: &str,
        terminal_id: &str,
        device_id: Option<&str>,
    ) -> Result<TerminalQueueSnapshot, AnswerError> {
        let terminal = self
            .find_user_terminal(user_id, terminal_id)
            .await
            .ok_or(AnswerError::NotFound)?;
        let device = device_id.filter(|d| !d.is_empty());
        if !control_action_allowed(
            self.get_controller(user_id, &terminal.machine_id).as_deref(),
            device,
        ) {
            return Err(AnswerError::Conflict("Take control of the machine first"));
        }
        {
            let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
            db_queue::set_paused(&conn, user_id, terminal_id, false, None)
                .map_err(|_| AnswerError::Internal)?;
        }
        self.try_dispatch_next_queued_prompt(user_id, &terminal.machine_id, terminal_id)
            .await;
        let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
        let snapshot =
            db_queue::get_snapshot(&conn, user_id, terminal_id).map_err(|_| AnswerError::Internal)?;
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::TerminalQueueUpdated(snapshot.clone()),
        );
        Ok(snapshot)
    }
}

#[cfg(test)]
mod tests {
    use super::{prompt_keys, prompt_too_long};
    use offdesk_protocol::{AgentKey, MAX_PASTE_CHARS};

    #[test]
    fn a_node_that_pastes_gets_multi_line_and_long_messages_as_written() {
        assert_eq!(
            prompt_keys("  打分\r\nq01 9\n\tq02 8  ", true),
            Some(vec![AgentKey::Paste("打分\nq01 9\n\tq02 8".into()), AgentKey::Enter])
        );
        let long = "长".repeat(3000);
        assert_eq!(prompt_keys(&long, true), Some(vec![AgentKey::Paste(long.clone()), AgentKey::Enter]));
        // Single-line messages longer than PASTE_THRESHOLD_CHARS also use bracketed Paste
        let medium = "长".repeat(150);
        assert_eq!(prompt_keys(&medium, true), Some(vec![AgentKey::Paste(medium), AgentKey::Enter]));
        // One short line is still typed
        assert_eq!(prompt_keys("ok", true), Some(vec![AgentKey::Text("ok".into()), AgentKey::Enter]));
        // Escape sequences can't ride along
        assert_eq!(
            prompt_keys("a\n\u{1b}[201~b", true),
            Some(vec![AgentKey::Paste("a\n [201~b".into()), AgentKey::Enter])
        );
        assert_eq!(prompt_keys(" \n ", true), None);
        for keys in [prompt_keys("a\nb", true), prompt_keys(&long, true)] {
            assert!(offdesk_protocol::validate_agent_keys(&keys.unwrap()));
        }
    }

    #[test]
    fn an_older_node_still_gets_one_line() {
        assert_eq!(
            prompt_keys("打分\nq01 9", false),
            Some(vec![AgentKey::Text("打分 q01 9".into()), AgentKey::Enter])
        );
        assert_eq!(prompt_keys("\n", false), None);
    }

    #[test]
    fn a_message_a_node_cannot_paste_is_refused() {
        assert!(!prompt_too_long(&"x".repeat(MAX_PASTE_CHARS)));
        assert!(prompt_too_long(&"x".repeat(MAX_PASTE_CHARS + 1)));
    }
}
