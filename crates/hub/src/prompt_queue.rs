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

/// The keys that type `body` into an agent and send it. A node that pastes
/// (`AGENT_PASTE_CAPABILITY`) gets a multi-line or long message as one paste, line breaks
/// kept, up to `MAX_PASTE_CHARS`; otherwise it is typed as one line
/// (`sanitize_prompt_body`). `None` when there is nothing to send.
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
        if text.contains('\n') || text.chars().count() > 2000 {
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
        let terminal = self
            .find_user_terminal(user_id, terminal_id)
            .await
            .ok_or(AnswerError::NotFound)?;
        let keys = self
            .prompt_keys_for(&terminal.machine_id, body)
            .await
            .ok_or(AnswerError::BadRequest("Prompt body cannot be empty"))?;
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
                keys,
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
