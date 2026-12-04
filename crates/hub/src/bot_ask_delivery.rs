//! Typing a Bot ask's answer into the Bot's terminal.
//!
//! The prompt queue dispatches on an agent *idle* signal, which comes from hooks that a
//! hand-started agent may never send, so answers don't depend on it. A hub task re-checks
//! every pending delivery every few seconds (`start_bot_ask_delivery_task`); an answer,
//! and an agent idle signal, also trigger an attempt at once. A delivery goes ahead only
//! when every check in `decide_delivery` passes, so nothing is typed into a bare shell
//! (it would run), over a person's typing, or onto a confirmation prompt. It needs no
//! controller lease, and each ask is typed at most once (`bot_asks::claim_delivery`).

use std::sync::Arc;
use std::time::Duration;

use offdesk_protocol::{AgentKey, HubToMachine, RunAgent, TerminalAttention, AGENT_KEYS_CAPABILITY};

use crate::db::bot_asks::{self, BotAskRow};
use crate::db::{agent_runs, now_ms};
use crate::machine_manager::MachineManager;
use crate::prompt_queue::sanitize_prompt_body;

/// How often pending deliveries are re-checked.
pub const DELIVERY_TICK: Duration = Duration::from_secs(3);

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
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeliveryDecision {
    Deliver,
    /// Wait; the value is the `delivery_status` to record.
    Hold(&'static str),
}

/// Whether the answer may be typed now. Order matters: an unreachable terminal is just
/// `pending` (retry), no agent is never typed into, then the human-facing holds.
pub fn decide_delivery(ctx: &DeliveryContext) -> DeliveryDecision {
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
        Ok(Some(run)) if run.ended_at.is_none()
            && run.status != offdesk_protocol::AgentRunStatus::Starting
            && run.agent != RunAgent::Other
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

    /// Try to type one answered or skipped ask. True if it was sent.
    pub async fn attempt_bot_ask_delivery(&self, ask: &BotAskRow) -> bool {
        let terminal = self.find_user_terminal(&ask.user_id, &ask.terminal_id).await;
        let machine_id = terminal.as_ref().map(|t| t.machine_id.clone());
        let can_type = match &machine_id {
            Some(machine_id) => self.machine_supports(machine_id, AGENT_KEYS_CAPABILITY).await,
            None => false,
        };
        let ctx = DeliveryContext {
            reachable: terminal.as_ref().is_some_and(|t| t.reachable) && can_type,
            agent_running: self
                .db
                .get()
                .map(|conn| agent_running(&conn, &ask.terminal_id))
                .unwrap_or(false),
            human_typing: self.human_typing_recently(&ask.terminal_id),
            confirmation_on_screen: terminal
                .as_ref()
                .is_some_and(|t| t.attention == Some(TerminalAttention::Confirmation)),
        };
        let Ok(conn) = self.db.get() else { return false };
        match decide_delivery(&ctx) {
            DeliveryDecision::Hold(status) => {
                let _ = bot_asks::set_delivery_status(&conn, &ask.id, status);
                false
            }
            DeliveryDecision::Deliver => {
                let Some(machine_id) = machine_id else { return false };
                // Whoever claims it types it; a concurrent attempt loses here.
                if !bot_asks::claim_delivery(&conn, &ask.id).unwrap_or(false) {
                    return false;
                }
                let line = delivery_line(ask);
                let sent = !line.is_empty()
                    && self
                        .send_to_machine(
                            &machine_id,
                            HubToMachine::SendAgentKeys {
                                terminal_id: ask.terminal_id.clone(),
                                keys: vec![AgentKey::Text(line), AgentKey::Enter],
                            },
                        )
                        .await
                        .is_ok();
                let _ = bot_asks::finish_delivery(&conn, &ask.id, sent);
                sent
            }
        }
    }

    /// The hub task that keeps retrying held deliveries.
    pub fn start_bot_ask_delivery_task(self: &Arc<Self>) {
        let manager = Arc::clone(self);
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(DELIVERY_TICK);
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                interval.tick().await;
                manager.deliver_due_bot_asks().await;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bot_asks::{answer_ask, create_ask, find_ask, skip_ask, AnswerInput, NewAsk};
    use crate::db::terminal_bots::{adopt_terminal, Actor, AdoptRequest};
    use offdesk_protocol::{MachineInfo, MachineToHub, TerminalInfo};

    fn ctx() -> DeliveryContext {
        DeliveryContext { reachable: true, agent_running: true, human_typing: false, confirmation_on_screen: false }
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
                &AdoptRequest { terminal_id: "t1", name: "Probe", role: None, handle: None, space_id: None },
            )
            .unwrap();
            let ask = create_ask(
                &conn, "u1", &Actor::Bot(bot.id),
                &NewAsk { question: "Ship it?", options: &["Yes".to_string(), "No".to_string()], recommended: None, allow_free_text: true, item: None },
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
            vec![AgentKey::Text("[Offdesk] 主人回答了你的问题「Ship it?」：Yes".into()), AgentKey::Enter]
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
            AgentKey::Text("[Offdesk] 主人跳过了你的问题「Ship it?」，请自行判断或换个问法。".into())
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
        let bot = adopt_terminal(&conn, "u1", &AdoptRequest { terminal_id: "t1", name: "A", role: None, handle: None, space_id: None }).unwrap();
        let q = create_ask(
            &conn, "u1", &Actor::Bot(bot.id),
            &NewAsk { question: "which?", options: &["a".to_string()], recommended: None, allow_free_text: true, item: None },
        )
        .unwrap();
        let done = answer_ask(&conn, "u1", &Actor::Owner, &q.id, &AnswerInput { option_id: None, text: Some("line one\nline two\t\u{1b}[31mred") }, None).unwrap();
        let line = delivery_line(&done);
        assert!(!line.contains('\n') && !line.contains('\u{1b}') && !line.contains('\t'), "{line:?}");
        assert!(line.starts_with("[Offdesk] 主人回答了你的问题「which?」：line one line two"));
    }
}
