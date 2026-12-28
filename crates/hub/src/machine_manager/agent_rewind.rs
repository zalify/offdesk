//! Recall (撤回) a message the person sent to the agent in a terminal or structured
//! session:
//! - Legacy PTY terminal: the node restarts the agent on a copy of its session cut
//!   just before that message (`HubToMachine::RewindAgent`), and the hub points the
//!   terminal's Bot at the copy.
//! - Structured `agent_sessions` session: the hub resolves the target user turn in
//!   SQLite, sends `HubToMachine::RewindStructuredSession` (engine fork or Portable
//!   Rewind + optional workspace checkpoint restore), atomically truncates events
//!   and decisions in SQLite while preserving monotonic `last_event_seq`, and
//!   broadcasts `BrowserEvent::AgentSessionRewound` + `AgentSessionUpdated`.

use offdesk_protocol::{
    AgentKind, AgentSessionStatus, BotSleepState, BrowserEvent, HubToMachine, RunAgent,
    AGENT_REWIND_CAPABILITY, STRUCTURED_REWIND_CAPABILITY,
};
use serde::Serialize;

use super::{control_action_allowed, AgentSessionLiveEvent, MachineManager, PendingResult};
use crate::prompt_queue::PromptTarget;

/// The node stops the agent (Escape, SIGTERM, then SIGKILL) and copies its session file
/// before it answers, so this is longer than the usual 10s.
const REWIND_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

/// Read-only pre-turn workspace checkpoint availability check timeout.
const CHECKPOINT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

/// Longest message text the hub passes on to find the message by.
const MAX_TEXT_CHARS: usize = 20_000;

const REWIND_NODE_TOO_OLD: &str = "这台电脑的 Offdesk 版本太旧，更新后才能撤回";
const STRUCTURED_REWIND_NODE_TOO_OLD: &str =
    "这台电脑的 Offdesk Node 版本较旧，升级后才能在结构化会话中撤回";
const STRUCTURED_REWIND_BUSY: &str = "对话正在生成中，请先停止后再撤回";
const STRUCTURED_REWIND_NOT_FOUND: &str = "找不到这条消息，它可能已经不在当前对话里了";

#[derive(Debug)]
pub enum RewindError {
    NotFound,
    BadRequest(&'static str),
    /// No control lease, a Bot between sleep and wake, or a node too old to recall.
    Conflict(&'static str),
    Unavailable(&'static str),
    /// The node refused, e.g. the message is no longer in the session; its own words.
    Refused(String),
    Internal,
}

/// The agent's new session after a recall.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RewindOutcome {
    pub agent: RunAgent,
    pub session_id: String,
    /// Resumes the new session; empty when the recalled message was the first one.
    pub resume_argv: Vec<String>,
    /// True when workspace files were restored from a pre-turn git checkpoint.
    pub files_restored: bool,
    /// True when rewound via Portable Rewind (Hub replays kept history on next turn).
    pub portable: bool,
}

/// Read-only preflight availability for restoring workspace files during a rewind.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RewindCheckpointAvailability {
    pub can_restore_files: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

fn run_agent_from_kind(kind: AgentKind) -> RunAgent {
    match kind {
        AgentKind::Claude => RunAgent::Claude,
        AgentKind::Codex => RunAgent::Codex,
        AgentKind::Antigravity => RunAgent::Antigravity,
        AgentKind::Grok | AgentKind::Kimi => RunAgent::Other,
    }
}

impl MachineManager {
    /// Preflight check for whether a pre-turn workspace file checkpoint is available
    /// for rewinding `(terminal_id, message_id, text)`.
    pub async fn check_rewind_checkpoint(
        &self,
        user_id: &str,
        terminal_id: &str,
        message_id: &str,
        text: &str,
    ) -> Result<RewindCheckpointAvailability, RewindError> {
        let message_id = message_id.trim();
        if message_id.is_empty() {
            return Err(RewindError::BadRequest("message_id is required"));
        }
        if text.chars().count() > MAX_TEXT_CHARS {
            return Err(RewindError::BadRequest("The message text is too long"));
        }

        let maybe_session = {
            let conn = self.db.get().map_err(|_| RewindError::Internal)?;
            crate::db::agent_sessions::find_session(&conn, terminal_id)
                .map_err(|_| RewindError::Internal)?
        };

        if let Some(session) = maybe_session {
            if session.user_id != user_id {
                return Err(RewindError::NotFound);
            }
            if !self
                .user_can_access_machine(user_id, &session.machine_id)
                .await
            {
                return Ok(RewindCheckpointAvailability {
                    can_restore_files: false,
                    reason: Some("offline".to_string()),
                });
            }
            if !self
                .machine_supports(&session.machine_id, STRUCTURED_REWIND_CAPABILITY)
                .await
            {
                return Ok(RewindCheckpointAvailability {
                    can_restore_files: false,
                    reason: Some("node_too_old".to_string()),
                });
            }
            let target = {
                let conn = self.db.get().map_err(|_| RewindError::Internal)?;
                crate::db::agent_sessions::find_user_turn_cut_target(
                    &conn,
                    &session.id,
                    message_id,
                    text,
                )
                .map_err(|_| RewindError::Internal)?
            };
            let Some(target) = target else {
                return Ok(RewindCheckpointAvailability {
                    can_restore_files: false,
                    reason: Some("no_checkpoint".to_string()),
                });
            };
            let request_id = uuid::Uuid::new_v4().to_string();
            let rx = self.register_pending(&request_id).await;
            let message = HubToMachine::CheckRewindCheckpoint {
                request_id: request_id.clone(),
                session_id: session.id.clone(),
                cwd: session.cwd.clone(),
                checkpoint_key: format!("turn-{}", target.kept_user_turns),
            };
            if self
                .send_to_machine(&session.machine_id, message)
                .await
                .is_err()
            {
                self.remove_pending(&request_id).await;
                return Ok(RewindCheckpointAvailability {
                    can_restore_files: false,
                    reason: Some("offline".to_string()),
                });
            }
            return match tokio::time::timeout(CHECKPOINT_TIMEOUT, rx).await {
                Ok(Ok(Ok(PendingResult::RewindCheckpointStatus { available, reason }))) => {
                    Ok(RewindCheckpointAvailability {
                        can_restore_files: available,
                        reason,
                    })
                }
                Ok(Ok(Ok(_))) => Err(RewindError::Internal),
                Ok(Ok(Err(error))) => Ok(RewindCheckpointAvailability {
                    can_restore_files: false,
                    reason: Some(error),
                }),
                Ok(Err(_)) | Err(_) => {
                    self.remove_pending(&request_id).await;
                    Err(RewindError::Unavailable(
                        "The machine didn't answer in time",
                    ))
                }
            };
        }

        // Legacy PTY terminal (or missing).
        let _target = self
            .find_user_prompt_target(user_id, terminal_id)
            .await
            .ok_or(RewindError::NotFound)?;
        Ok(RewindCheckpointAvailability {
            can_restore_files: false,
            reason: Some("legacy_pty".to_string()),
        })
    }

    /// Recall message `message_id` (with `text`) in the agent's conversation in
    /// `terminal_id`. The device must hold the machine's control lease; a Bot that is
    /// falling asleep or waking up can't be recalled until it settles.
    pub async fn rewind_terminal_agent(
        &self,
        user_id: &str,
        terminal_id: &str,
        message_id: &str,
        text: &str,
        device_id: Option<&str>,
        revert_files: bool,
    ) -> Result<RewindOutcome, RewindError> {
        let message_id = message_id.trim();
        if message_id.is_empty() {
            return Err(RewindError::BadRequest("message_id is required"));
        }
        if text.chars().count() > MAX_TEXT_CHARS {
            return Err(RewindError::BadRequest("The message text is too long"));
        }

        let maybe_structured = {
            let conn = self.db.get().map_err(|_| RewindError::Internal)?;
            crate::db::agent_sessions::find_session(&conn, terminal_id)
                .map_err(|_| RewindError::Internal)?
        };
        if let Some(session) = maybe_structured {
            if session.user_id != user_id {
                return Err(RewindError::NotFound);
            }
            return self
                .rewind_structured_session(
                    user_id,
                    &session.id,
                    message_id,
                    text,
                    device_id,
                    revert_files,
                )
                .await;
        }

        let target = self
            .find_user_prompt_target(user_id, terminal_id)
            .await
            .ok_or(RewindError::NotFound)?;
        if let PromptTarget::SleepingBot { sleep_state, .. } = &target {
            if matches!(
                sleep_state,
                BotSleepState::Hibernating | BotSleepState::Waking
            ) {
                return Err(RewindError::Conflict("这个 Bot 正在休眠或唤醒，稍后再撤回"));
            }
        }
        let machine_id = target.machine_id().to_string();
        if !self.user_can_access_machine(user_id, &machine_id).await {
            return Err(RewindError::Unavailable("The machine is offline"));
        }
        if !control_action_allowed(
            self.get_controller(user_id, &machine_id).as_deref(),
            device_id.filter(|d| !d.is_empty()),
        ) {
            return Err(RewindError::Conflict("Take control of the machine first"));
        }
        if !self
            .machine_supports(&machine_id, AGENT_REWIND_CAPABILITY)
            .await
        {
            return Err(RewindError::Conflict(REWIND_NODE_TOO_OLD));
        }

        let request_id = uuid::Uuid::new_v4().to_string();
        let rx = self.register_pending(&request_id).await;
        let message = HubToMachine::RewindAgent {
            request_id: request_id.clone(),
            terminal_id: terminal_id.to_string(),
            message_id: message_id.to_string(),
            text: text.to_string(),
            revert_files,
        };
        if self.send_to_machine(&machine_id, message).await.is_err() {
            self.remove_pending(&request_id).await;
            return Err(RewindError::Unavailable("The machine is offline"));
        }
        let outcome = match tokio::time::timeout(REWIND_TIMEOUT, rx).await {
            Ok(Ok(Ok(PendingResult::AgentRewound(outcome)))) => outcome,
            Ok(Ok(Ok(_))) => return Err(RewindError::Internal),
            Ok(Ok(Err(error))) => {
                tracing::info!("terminal {terminal_id} recall refused: {error}");
                return Err(RewindError::Refused(error));
            }
            Ok(Err(_)) | Err(_) => {
                self.remove_pending(&request_id).await;
                return Err(RewindError::Unavailable(
                    "The machine didn't answer in time",
                ));
            }
        };
        self.point_bot_at_rewound_session(user_id, terminal_id, &outcome);
        Ok(outcome)
    }

    async fn rewind_structured_session(
        &self,
        user_id: &str,
        session_id: &str,
        message_id: &str,
        text: &str,
        device_id: Option<&str>,
        revert_files: bool,
    ) -> Result<RewindOutcome, RewindError> {
        let lock = self.structured_session_lock(session_id);
        let _guard = lock.lock().await;

        let session = {
            let conn = self.db.get().map_err(|_| RewindError::Internal)?;
            crate::db::agent_sessions::find_session(&conn, session_id)
                .map_err(|_| RewindError::Internal)?
                .filter(|r| r.user_id == user_id)
                .ok_or(RewindError::NotFound)?
        };

        if !self
            .user_can_access_machine(user_id, &session.machine_id)
            .await
        {
            return Err(RewindError::Unavailable("The machine is offline"));
        }
        if !control_action_allowed(
            self.get_controller(user_id, &session.machine_id).as_deref(),
            device_id.filter(|d| !d.is_empty()),
        ) {
            return Err(RewindError::Conflict("Take control of the machine first"));
        }
        if !self
            .machine_supports(&session.machine_id, STRUCTURED_REWIND_CAPABILITY)
            .await
        {
            return Err(RewindError::Conflict(STRUCTURED_REWIND_NODE_TOO_OLD));
        }
        if matches!(session.status.as_str(), "starting" | "working" | "asked") {
            return Err(RewindError::Conflict(STRUCTURED_REWIND_BUSY));
        }

        let target = {
            let conn = self.db.get().map_err(|_| RewindError::Internal)?;
            crate::db::agent_sessions::find_user_turn_cut_target(
                &conn,
                &session.id,
                message_id,
                text,
            )
            .map_err(|_| RewindError::Internal)?
            .ok_or_else(|| RewindError::Refused(STRUCTURED_REWIND_NOT_FOUND.to_string()))?
        };

        // Discard any queued follow-up prompts and echo-dedup entries for this session.
        let cleared_queue = {
            let conn = self.db.get().map_err(|_| RewindError::Internal)?;
            crate::db::prompt_queue::discard_all(&conn, user_id, &session.id).unwrap_or(0)
        };
        if cleared_queue > 0 {
            self.broadcast_prompt_queue(user_id, &session.id);
        }
        self.hub_persisted_user_messages
            .lock()
            .unwrap()
            .remove(&session.id);

        let kind = crate::db::agent_sessions::kind_from_name(&session.agent_kind);
        let request_id = uuid::Uuid::new_v4().to_string();
        let rx = self.register_pending(&request_id).await;
        let message = HubToMachine::RewindStructuredSession {
            request_id: request_id.clone(),
            session_id: session.id.clone(),
            agent_kind: kind,
            cwd: session.cwd.clone(),
            provider_session_id: session.acp_session_id.clone(),
            text: target.text.clone(),
            kept_user_turns: target.kept_user_turns,
            checkpoint_key: Some(format!("turn-{}", target.kept_user_turns)),
            revert_files,
        };
        if self
            .send_to_machine(&session.machine_id, message)
            .await
            .is_err()
        {
            self.remove_pending(&request_id).await;
            return Err(RewindError::Unavailable("The machine is offline"));
        }

        let (new_provider_session_id, portable, files_restored) =
            match tokio::time::timeout(REWIND_TIMEOUT, rx).await {
                Ok(Ok(Ok(PendingResult::StructuredSessionRewound {
                    new_provider_session_id,
                    portable,
                    files_restored,
                }))) => (new_provider_session_id, portable, files_restored),
                Ok(Ok(Ok(_))) => return Err(RewindError::Internal),
                Ok(Ok(Err(error))) => {
                    tracing::info!(
                        "structured session {} rewind refused: {error}",
                        session.id
                    );
                    return Err(RewindError::Refused(error));
                }
                Ok(Err(_)) | Err(_) => {
                    self.remove_pending(&request_id).await;
                    return Err(RewindError::Unavailable(
                        "The machine didn't answer in time",
                    ));
                }
            };

        let updated = {
            let conn = self.db.get().map_err(|_| RewindError::Internal)?;
            crate::db::agent_sessions::apply_structured_rewind_tx(
                &conn,
                &session.id,
                target.target_seq,
                new_provider_session_id.as_deref(),
            )
            .map_err(|_| RewindError::Internal)?
            .ok_or(RewindError::NotFound)?
        };

        self.hub_persisted_user_messages
            .lock()
            .unwrap()
            .remove(&updated.id);

        let _ = self
            .agent_session_event_tx
            .send(AgentSessionLiveEvent::Status {
                session_id: updated.id.clone(),
                status: AgentSessionStatus::Disconnected,
            });

        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::AgentSessionRewound {
                session_id: updated.id.clone(),
                cut_before_seq: target.target_seq,
                last_event_seq: updated.last_event_seq.max(0) as u64,
                files_restored,
                portable,
            },
        );
        self.publish_agent_session_updated(
            user_id,
            crate::db::agent_sessions::row_to_info(&updated),
        );

        Ok(RewindOutcome {
            agent: run_agent_from_kind(kind),
            session_id: new_provider_session_id.unwrap_or_default(),
            resume_argv: Vec::new(),
            files_restored,
            portable,
        })
    }

    /// The terminal's Bot (if it is the Bot's own terminal) wakes and reads its
    /// transcript from the new session from now on.
    fn point_bot_at_rewound_session(
        &self,
        user_id: &str,
        terminal_id: &str,
        outcome: &RewindOutcome,
    ) {
        let Ok(conn) = self.db.get() else {
            return;
        };
        let bot = match crate::db::terminal_bots::find_bot_for_terminal(&conn, user_id, terminal_id)
        {
            Ok(Some(bot)) if bot.terminal_id == terminal_id => bot,
            _ => return,
        };
        // Nothing left to resume: it wakes as a new conversation
        let session_ref = (!outcome.resume_argv.is_empty()).then_some(outcome.session_id.as_str());
        let resume_json = bot.parsed_resume().and_then(|mut snapshot| {
            snapshot.agent = Some(outcome.agent);
            snapshot.argv = outcome.resume_argv.clone();
            serde_json::to_string(&snapshot).ok()
        });
        if let Err(error) = crate::db::terminal_bots::set_rewound_session(
            &conn,
            &bot.id,
            session_ref,
            outcome.agent,
            resume_json.as_deref(),
        ) {
            tracing::warn!("bot {} recall: {error}", bot.id);
        }
    }
}
