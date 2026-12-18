use offdesk_protocol::{
    AgentKey, BrowserEvent, HubToMachine, TerminalAttention, TerminalInfo, TerminalQueueSnapshot,
};

use crate::db::{agent_runs, prompt_queue as db_queue};
use crate::machine_manager::{control_action_allowed, AnswerError, MachineManager};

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

impl MachineManager {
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

    pub fn broadcast_prompt_queue(&self, user_id: &str, terminal_id: &str) {
        let Ok(conn) = self.db.get() else {
            return;
        };
        if let Ok(snapshot) = db_queue::get_snapshot(&conn, user_id, terminal_id) {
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
            if let Ok(snapshot) = db_queue::get_snapshot(&conn, user_id, terminal_id) {
                self.send_event(
                    Some(user_id.to_string()),
                    BrowserEvent::TerminalQueueUpdated(snapshot),
                );
            }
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
        if let Some(term) = self.find_user_terminal(user_id, terminal_id).await {
            if matches!(term.attention, Some(TerminalAttention::Confirmation)) {
                return false;
            }
        }
        let next = {
            let Ok(conn) = self.db.get() else {
                return false;
            };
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

        let sanitized = sanitize_prompt_body(&next.body);
        if sanitized.is_empty() {
            if let Ok(conn) = self.db.get() {
                let _ = db_queue::mark_failed(&conn, user_id, &next.id, "Prompt was empty");
            }
            self.broadcast_prompt_queue(user_id, terminal_id);
            return false;
        }

        let send_res = self
            .send_to_machine(
                machine_id,
                HubToMachine::SendAgentKeys {
                    terminal_id: terminal_id.to_string(),
                    keys: vec![AgentKey::Text(sanitized), AgentKey::Enter],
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
    pub async fn steer_terminal_prompt(
        &self,
        user_id: &str,
        terminal_id: &str,
        body: &str,
        device_id: Option<&str>,
    ) -> Result<TerminalQueueSnapshot, AnswerError> {
        let sanitized = sanitize_prompt_body(body);
        if sanitized.is_empty() {
            return Err(AnswerError::BadRequest("Prompt body cannot be empty"));
        }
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
        self.send_to_machine(
            &terminal.machine_id,
            HubToMachine::SendAgentKeys {
                terminal_id: terminal.id.clone(),
                keys: vec![AgentKey::Text(sanitized), AgentKey::Enter],
            },
        )
        .await
        .map_err(|_| AnswerError::Unavailable("The machine is offline"))?;

        let conn = self.db.get().map_err(|_| AnswerError::Internal)?;
        db_queue::get_snapshot(&conn, user_id, terminal_id).map_err(|_| AnswerError::Internal)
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
        let sanitized = sanitize_prompt_body(&item.body);
        if sanitized.is_empty() {
            return Err(AnswerError::BadRequest("Prompt body cannot be empty"));
        }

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
                    keys: vec![AgentKey::Text(sanitized), AgentKey::Enter],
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
