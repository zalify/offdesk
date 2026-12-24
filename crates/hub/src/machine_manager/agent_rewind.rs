//! Recall (撤回) a message the person sent to the agent in a terminal: the node restarts
//! the agent on a copy of its session cut just before that message
//! (`HubToMachine::RewindAgent`), and the hub points the terminal's Bot at the copy.

use offdesk_protocol::{BotSleepState, HubToMachine, RunAgent, AGENT_REWIND_CAPABILITY};

use super::{control_action_allowed, MachineManager, PendingResult};
use crate::prompt_queue::PromptTarget;

/// The node stops the agent (Escape, SIGTERM, then SIGKILL) and copies its session file
/// before it answers, so this is longer than the usual 10s.
const REWIND_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

/// Longest message text the hub passes on to find the message by.
const MAX_TEXT_CHARS: usize = 20_000;

const REWIND_NODE_TOO_OLD: &str = "这台电脑的 Offdesk 版本太旧，更新后才能撤回";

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
}

impl MachineManager {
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
