//! Waking the recipient of orchestration mail (`offdesk orchestrate send|ask|reply|
//! worker-done`).
//!
//! Waking means typing one line into the recipient run's terminal so its agent starts a
//! turn and reads the mail. It used to be one best-effort keystroke at post time, and it
//! got lost: the recipient's terminal was momentarily unknown (its machine reconnecting,
//! the Hub restarting), the agent was mid-turn or on a question, or the line never
//! started a turn. Now every waking mail carries a delivery state in the database
//! (`orchestration_mail.delivery_status`), and the same loop that delivers Bot asks
//! (`bot_ask_delivery::start_bot_ask_delivery_task`) retries it every few seconds; an
//! agent going idle in a terminal also tries that terminal's mail at once.
//!
//! An attempt types only when it's safe (`decide_mail_delivery`): an agent is in the
//! terminal and isn't mid-turn or waiting on an answer, and no person is typing. For an
//! agent with hooks the line counts as delivered once its terminal starts a turn after
//! it; until then it's typed again (at most `MAX_DELIVERY_ATTEMPTS` times). The
//! recipient is found by its terminal, so a run that went Gone over a reconnect while
//! its agent kept running still gets its mail.

use offdesk_protocol::{AgentRunStatus, BotSleepState, OrchestrationMailInfo};

use crate::bot_ask_delivery::{decide_delivery, DeliveryContext, DeliveryDecision};
use crate::db::orchestrations::{self, MailDelivery};
use crate::db::{agent_runs, now_ms};
use crate::machine_manager::MachineManager;
use crate::prompt_queue::sanitize_prompt_body;

/// How long a mail waits for a mid-turn agent before it's typed anyway (the agent then
/// reads it when its turn ends). Guards against a run whose idle signal never comes.
pub const BUSY_HOLD_MAX_MS: i64 = 10 * 60 * 1000;
/// The most of a mail's body that goes into the typed line.
const LINE_BODY_CHARS: usize = 1200;

/// What the recipient's agent is doing, as its run says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RecipientState {
    Idle,
    /// Mid-turn: a line typed now waits in its input until the turn ends.
    Busy,
    /// Waiting on an answer (a question or approval): a typed line would answer it.
    Waiting,
}

/// Whether a mail may be typed now: the Bot-ask checks first (reachable, an agent,
/// nobody typing, no confirmation on screen, not asleep), then the recipient's turn.
pub fn decide_mail_delivery(
    ctx: &DeliveryContext,
    recipient: RecipientState,
    mail_age_ms: i64,
) -> DeliveryDecision {
    if ctx.sleep_state != BotSleepState::Active && ctx.reachable && ctx.agent_running {
        // A hibernated Bot is not woken for orchestration mail; it gets it on waking
        return DeliveryDecision::Hold("held_waking");
    }
    match decide_delivery(ctx) {
        DeliveryDecision::Deliver => {}
        hold => return hold,
    }
    match recipient {
        RecipientState::Idle => DeliveryDecision::Deliver,
        RecipientState::Waiting => DeliveryDecision::Hold("held_waiting"),
        RecipientState::Busy if mail_age_ms < BUSY_HOLD_MAX_MS => {
            DeliveryDecision::Hold("held_busy")
        }
        RecipientState::Busy => DeliveryDecision::Deliver,
    }
}

/// The line typed into the recipient's terminal: who sent what, and how to read the rest.
pub fn delivery_line(mail: &OrchestrationMailInfo) -> String {
    let short = |s: &str| s.chars().take(8).collect::<String>();
    let orch = short(&mail.orchestration_id);
    let body = sanitize_prompt_body(&mail.body);
    let clipped = body.chars().count() > LINE_BODY_CHARS;
    let body: String = body.chars().take(LINE_BODY_CHARS).collect();
    let tail = if clipped {
        format!(" … (truncated; full text: offdesk orchestrate tree {orch})")
    } else {
        String::new()
    };
    sanitize_prompt_body(&format!(
        "[offdesk orch {orch} {kind} from {from} | thread {thread}] {body}{tail}",
        kind = mail.kind.as_str(),
        from = mail.from_label,
        thread = short(&mail.thread_id),
    ))
}

impl MachineManager {
    /// One pass over the mail still to be delivered. Returns how many lines were typed.
    pub async fn deliver_due_orchestration_mail(&self) -> usize {
        self.deliver_orchestration_mail_matching(None).await
    }

    /// An agent went idle in this terminal (or a mail was just posted for it): try its
    /// mail now.
    pub async fn deliver_orchestration_mail_for_terminal(&self, terminal_id: &str) -> usize {
        self.deliver_orchestration_mail_matching(Some(terminal_id))
            .await
    }

    async fn deliver_orchestration_mail_matching(&self, terminal_id: Option<&str>) -> usize {
        let due = {
            let Ok(conn) = self.db.get() else { return 0 };
            match orchestrations::due_mail_deliveries(&conn, now_ms()) {
                Ok(due) => due,
                Err(error) => {
                    tracing::warn!("orchestration mail deliveries: {error}");
                    return 0;
                }
            }
        };
        let mut typed = 0;
        for delivery in due {
            if let Some(only) = terminal_id {
                let target = self.db.get().ok().and_then(|conn| {
                    agent_runs::find(&conn, &delivery.to_run_id)
                        .ok()
                        .flatten()?
                        .terminal_id
                });
                if target.as_deref() != Some(only) {
                    continue;
                }
            }
            if self.attempt_orchestration_mail_delivery(&delivery).await {
                typed += 1;
            }
        }
        typed
    }

    /// Try to type one mail into its recipient's terminal. True if it was typed.
    pub async fn attempt_orchestration_mail_delivery(&self, delivery: &MailDelivery) -> bool {
        let (terminal_id, recipient, confirmable) = {
            let Ok(conn) = self.db.get() else {
                return false;
            };
            let Some(terminal_id) = agent_runs::find(&conn, &delivery.to_run_id)
                .ok()
                .flatten()
                .and_then(|run| run.terminal_id)
            else {
                // A run with no terminal can't be woken (it keeps the mail to read)
                let _ =
                    orchestrations::set_mail_delivery_status(&conn, &delivery.mail.id, "pending");
                return false;
            };
            // Whatever run is in that terminal now is the agent that reads the mail: the
            // recipient itself, or the same agent carried on after a reconnect.
            let current = agent_runs::latest_for_terminal(&conn, &terminal_id)
                .ok()
                .flatten();
            let recipient = match current.as_ref().map(|run| run.status) {
                Some(AgentRunStatus::Working | AgentRunStatus::Starting) => RecipientState::Busy,
                Some(AgentRunStatus::Waiting) => RecipientState::Waiting,
                _ => RecipientState::Idle,
            };
            // Only an agent whose hooks report turns can show that a line started one
            let confirmable = current
                .as_ref()
                .is_some_and(|run| agent_runs::has_hook_signal(&conn, &run.id).unwrap_or(false));
            (terminal_id, recipient, confirmable)
        };
        let (ctx, machine_id) = self.delivery_context(&delivery.user_id, &terminal_id).await;
        let Ok(conn) = self.db.get() else {
            return false;
        };
        let age = now_ms() - delivery.mail.created_at_ms;
        match decide_mail_delivery(&ctx, recipient, age) {
            DeliveryDecision::Hold(status) => {
                let _ = orchestrations::set_mail_delivery_status(&conn, &delivery.mail.id, status);
                false
            }
            DeliveryDecision::Deliver => {
                let Some(machine_id) = machine_id else {
                    return false;
                };
                // One line at a time per terminal; this one waits for the next pass
                if !self.reserve_delivery_slot(&terminal_id) {
                    return false;
                }
                if !orchestrations::claim_mail_delivery(&conn, &delivery.mail.id, &terminal_id)
                    .unwrap_or(false)
                {
                    return false;
                }
                let sent = self
                    .type_line(&machine_id, &terminal_id, delivery_line(&delivery.mail))
                    .await;
                // A line typed mid-turn can't be confirmed by a new turn starting
                let confirm = confirmable && recipient == RecipientState::Idle;
                let _ =
                    orchestrations::finish_mail_delivery(&conn, &delivery.mail.id, sent, confirm);
                if sent {
                    tracing::info!(
                        mail_id = %delivery.mail.id,
                        run_id = %delivery.to_run_id,
                        terminal_id,
                        attempt = delivery.attempts + 1,
                        "typed orchestration mail into its recipient's terminal"
                    );
                }
                sent
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::orchestrations::{post_mail, NewOrchestrationMail};
    use offdesk_protocol::{
        AgentKey, AgentSignal, HubToMachine, MachineInfo, MachineToHub, OrchestrationMailKind,
        RunAgent, TerminalInfo, AGENT_KEYS_CAPABILITY,
    };
    use std::sync::Arc;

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
    fn decision_waits_for_the_recipients_turn_but_not_forever() {
        use DeliveryDecision::*;
        assert_eq!(
            decide_mail_delivery(&ctx(), RecipientState::Idle, 0),
            Deliver
        );
        assert_eq!(
            decide_mail_delivery(&ctx(), RecipientState::Busy, 0),
            Hold("held_busy")
        );
        assert_eq!(
            decide_mail_delivery(&ctx(), RecipientState::Busy, BUSY_HOLD_MAX_MS),
            Deliver
        );
        assert_eq!(
            decide_mail_delivery(&ctx(), RecipientState::Waiting, BUSY_HOLD_MAX_MS * 10),
            Hold("held_waiting")
        );
        assert_eq!(
            decide_mail_delivery(
                &DeliveryContext {
                    reachable: false,
                    ..ctx()
                },
                RecipientState::Idle,
                0
            ),
            Hold("pending")
        );
        assert_eq!(
            decide_mail_delivery(
                &DeliveryContext {
                    agent_running: false,
                    ..ctx()
                },
                RecipientState::Idle,
                0
            ),
            Hold("held_no_agent")
        );
        assert_eq!(
            decide_mail_delivery(
                &DeliveryContext {
                    human_typing: true,
                    ..ctx()
                },
                RecipientState::Idle,
                0
            ),
            Hold("held_typing")
        );
        assert_eq!(
            decide_mail_delivery(
                &DeliveryContext {
                    sleep_state: BotSleepState::Hibernated,
                    ..ctx()
                },
                RecipientState::Idle,
                0
            ),
            Hold("held_waking")
        );
    }

    #[test]
    fn the_line_is_one_line_and_says_where_the_rest_is() {
        let mail = OrchestrationMailInfo {
            id: "m".into(),
            orchestration_id: "646635bd-9e82-4a82-a08e-58f222a2f913".into(),
            thread_id: "27645dce-0000".into(),
            kind: OrchestrationMailKind::WorkerDone,
            from_run_id: None,
            from_label: "5767d2c0".into(),
            to_run_id: None,
            to_label: None,
            body: "done\nPR #1".into(),
            resolved_at_ms: None,
            created_at_ms: 0,
            wake_suppressed_reason: None,
        };
        assert_eq!(
            delivery_line(&mail),
            "[offdesk orch 646635bd worker_done from 5767d2c0 | thread 27645dce] done PR #1"
        );
        let long = OrchestrationMailInfo {
            body: "x".repeat(5000),
            ..mail
        };
        let line = delivery_line(&long);
        assert!(
            line.ends_with("(truncated; full text: offdesk orchestrate tree 646635bd)"),
            "{line}"
        );
        assert!(AgentKey::Text(line).is_allowed());
    }

    fn pool() -> crate::db::DbPool {
        let path =
            std::env::temp_dir().join(format!("offdesk-orch-mail-{}.db", uuid::Uuid::new_v4()));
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

    fn term(id: &str) -> TerminalInfo {
        TerminalInfo {
            id: id.into(),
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
        pool: crate::db::DbPool,
        manager: Arc<MachineManager>,
        conn_id: String,
        rx: tokio::sync::mpsc::Receiver<HubToMachine>,
        orch: String,
        root: String,
        worker: String,
    }

    async fn connect(
        manager: &MachineManager,
    ) -> (String, tokio::sync::mpsc::Receiver<HubToMachine>) {
        let (conn_id, rx) = manager
            .register_machine_with_capabilities(
                info(),
                Some("u1".into()),
                vec![AGENT_KEYS_CAPABILITY.to_string()],
            )
            .await;
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::ExistingTerminals {
                    terminals: vec![term("t-root"), term("t-worker")],
                },
            )
            .await;
        (conn_id, rx)
    }

    async fn signal(manager: &MachineManager, terminal: &str, signal: AgentSignal) {
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::AgentSignal {
                    terminal_id: terminal.into(),
                    agent: Some(RunAgent::Claude),
                    source: "hooks".into(),
                    signal,
                },
            )
            .await;
    }

    /// Machine `m1` with a root agent in `t-root` and a worker in `t-worker`, both
    /// Claude, idle, and linked into one orchestration.
    async fn fixture() -> Fixture {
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
        let (conn_id, rx) = connect(&manager).await;
        for t in ["t-root", "t-worker"] {
            signal(&manager, t, AgentSignal::Working).await;
            signal(&manager, t, AgentSignal::Idle).await;
        }
        let (orch, root, worker) = {
            let conn = pool.get().unwrap();
            let root = agent_runs::latest_for_terminal(&conn, "t-root")
                .unwrap()
                .unwrap()
                .id;
            let worker = agent_runs::latest_for_terminal(&conn, "t-worker")
                .unwrap()
                .unwrap()
                .id;
            let orch =
                orchestrations::create_orchestration(&conn, "u1", "o", Some(&root), None).unwrap();
            orchestrations::link_run_to_orchestration(
                &conn,
                "u1",
                &root,
                &orch.id,
                None,
                Some("root"),
            )
            .unwrap();
            orchestrations::link_run_to_orchestration(
                &conn,
                "u1",
                &worker,
                &orch.id,
                Some(&root),
                Some("worker"),
            )
            .unwrap();
            // The setup's turns happened long ago: only later ones can confirm a line
            conn.execute_batch(
                "UPDATE agent_run_events SET created_at = created_at - 3600000;
                 UPDATE agent_runs SET started_at = started_at - 3600000;",
            )
            .unwrap();
            (orch.id, root, worker)
        };
        Fixture {
            pool,
            manager,
            conn_id,
            rx,
            orch,
            root,
            worker,
        }
    }

    fn post(f: &Fixture, kind: OrchestrationMailKind, to: Option<&str>) -> OrchestrationMailInfo {
        let conn = f.pool.get().unwrap();
        post_mail(
            &conn,
            NewOrchestrationMail {
                user_id: "u1",
                orchestration_id: &f.orch,
                thread_id: None,
                kind,
                from_run_id: Some(&f.worker),
                from_label: "worker",
                to_run_id: to,
                to_label: to,
                body: "done: PR #1",
            },
        )
        .unwrap()
    }

    fn state(f: &Fixture, mail: &str) -> (Option<String>, i64) {
        let conn = f.pool.get().unwrap();
        orchestrations::mail_delivery_status(&conn, mail)
            .unwrap()
            .unwrap()
    }

    fn typed(rx: &mut tokio::sync::mpsc::Receiver<HubToMachine>) -> Vec<(String, String)> {
        let mut out = Vec::new();
        while let Ok(msg) = rx.try_recv() {
            if let HubToMachine::SendAgentKeys { terminal_id, keys } = msg {
                if let Some(AgentKey::Text(text)) = keys.first() {
                    out.push((terminal_id, text.clone()));
                }
            }
        }
        out
    }

    /// Pretend the confirmation window has passed for every typed line.
    fn age_sent_lines(f: &Fixture) {
        let conn = f.pool.get().unwrap();
        conn.execute(
            "UPDATE orchestration_mail SET delivery_updated_at = delivery_updated_at - ?1 WHERE delivery_status = 'sent'",
            [orchestrations::CONFIRM_MS + 1],
        )
        .unwrap();
    }

    #[tokio::test]
    async fn mail_waits_for_a_busy_recipient_and_lands_when_it_goes_idle() {
        let mut f = fixture().await;
        signal(&f.manager, "t-root", AgentSignal::Working).await;
        let mail = post(&f, OrchestrationMailKind::WorkerDone, Some(&f.root.clone()));
        assert_eq!(f.manager.deliver_due_orchestration_mail().await, 0);
        assert_eq!(state(&f, &mail.id).0.as_deref(), Some("held_busy"));
        assert!(typed(&mut f.rx).is_empty(), "nothing typed mid-turn");

        // Its turn ends: the idle signal delivers it at once, into the root's terminal
        signal(&f.manager, "t-root", AgentSignal::Idle).await;
        let lines = typed(&mut f.rx);
        assert_eq!(lines.len(), 1, "{lines:?}");
        assert_eq!(lines[0].0, "t-root");
        assert!(
            lines[0].1.contains("worker_done from worker"),
            "{}",
            lines[0].1
        );
        assert_eq!(state(&f, &mail.id), (Some("sent".into()), 1));

        // The line starts a turn: delivered, and never typed again
        signal(&f.manager, "t-root", AgentSignal::Working).await;
        assert_eq!(f.manager.deliver_due_orchestration_mail().await, 0);
        assert_eq!(state(&f, &mail.id).0.as_deref(), Some("delivered"));
        age_sent_lines(&f);
        assert_eq!(f.manager.deliver_due_orchestration_mail().await, 0);
        assert!(typed(&mut f.rx).is_empty());
    }

    #[tokio::test]
    async fn a_line_that_starts_no_turn_is_typed_again_then_given_up() {
        let mut f = fixture().await;
        let mail = post(&f, OrchestrationMailKind::Handoff, Some(&f.worker.clone()));
        assert_eq!(f.manager.deliver_due_orchestration_mail().await, 1);
        for attempt in 2..=orchestrations::MAX_DELIVERY_ATTEMPTS {
            // Swallowed (the agent was compacting, say): no turn started
            assert_eq!(
                f.manager.deliver_due_orchestration_mail().await,
                0,
                "waits for its turn first"
            );
            age_sent_lines(&f);
            f.manager.clear_delivery_slot("t-worker");
            assert_eq!(f.manager.deliver_due_orchestration_mail().await, 1);
            assert_eq!(state(&f, &mail.id), (Some("sent".into()), attempt));
        }
        age_sent_lines(&f);
        assert_eq!(f.manager.deliver_due_orchestration_mail().await, 0);
        assert_eq!(state(&f, &mail.id).0.as_deref(), Some("unconfirmed"));
        let lines = typed(&mut f.rx);
        assert_eq!(lines.len() as i64, orchestrations::MAX_DELIVERY_ATTEMPTS);
        assert!(lines.iter().all(|(t, _)| t == "t-worker"));
    }

    #[tokio::test]
    async fn mail_for_a_run_gone_over_a_reconnect_reaches_its_still_running_agent() {
        let f = fixture().await;
        // The node restarts: every open run on the machine is Gone
        f.manager.unregister_machine("m1", &f.conn_id).await;
        {
            let conn = f.pool.get().unwrap();
            let root = agent_runs::find(&conn, &f.root).unwrap().unwrap();
            assert_eq!(root.status, AgentRunStatus::Gone);
        }
        // Mail posted while it's away waits, it isn't dropped
        let mail = post(&f, OrchestrationMailKind::WorkerDone, Some(&f.root.clone()));
        assert_eq!(f.manager.deliver_due_orchestration_mail().await, 0);
        assert_eq!(state(&f, &mail.id).0.as_deref(), Some("pending"));

        // It's back, and the root agent's next hook arrives before the agent poll: the
        // same run carries on (no stray run) and the mail is typed into its terminal
        let (_, mut rx) = connect(&f.manager).await;
        signal(&f.manager, "t-root", AgentSignal::Idle).await;
        {
            let conn = f.pool.get().unwrap();
            let latest = agent_runs::latest_for_terminal(&conn, "t-root")
                .unwrap()
                .unwrap();
            assert_eq!(latest.id, f.root, "the Gone run carried on");
            assert_eq!(latest.status, AgentRunStatus::Idle);
            assert!(latest.ended_at.is_none());
        }
        f.manager.clear_delivery_slot("t-root");
        f.manager.deliver_due_orchestration_mail().await;
        let lines = typed(&mut rx);
        assert_eq!(lines.len(), 1, "{lines:?}");
        assert_eq!(lines[0].0, "t-root");
    }

    #[tokio::test]
    async fn a_gone_run_whose_agent_posts_mail_is_carried_on() {
        let f = fixture().await;
        f.manager.unregister_machine("m1", &f.conn_id).await;
        // Away: nothing to revive into
        assert!(!f.manager.revive_reporting_run("u1", &f.root).await);
        let (_, _rx) = connect(&f.manager).await;
        // Back, and its agent reports through the API (OFFDESK_RUN_ID) before any hook
        assert!(f.manager.revive_reporting_run("u1", &f.root).await);
        let conn = f.pool.get().unwrap();
        let root = agent_runs::find(&conn, &f.root).unwrap().unwrap();
        assert_eq!((root.status, root.ended_at), (AgentRunStatus::Idle, None));
        // A run that isn't Gone, or another user's, is left alone
        drop(conn);
        assert!(!f.manager.revive_reporting_run("u1", &f.root).await);
        assert!(!f.manager.revive_reporting_run("u2", &f.worker).await);
    }

    #[tokio::test]
    async fn undelivered_mail_survives_a_hub_restart() {
        let f = fixture().await;
        let mail = post(&f, OrchestrationMailKind::Handoff, Some(&f.worker.clone()));
        // The Hub stops mid-send: the claim never finished
        {
            let conn = f.pool.get().unwrap();
            assert!(orchestrations::claim_mail_delivery(&conn, &mail.id, "t-worker").unwrap());
        }
        let pool = f.pool.clone();
        drop(f);

        // A new Hub on the same database; its machine reconnects with the agents still there
        let manager = Arc::new(MachineManager::new(pool.clone()));
        let (_, mut rx) = connect(&manager).await;
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalAgent {
                    terminal_id: "t-worker".into(),
                    agent: Some(RunAgent::Claude),
                },
            )
            .await;
        {
            let conn = pool.get().unwrap();
            conn.execute(
                "UPDATE orchestration_mail SET delivery_updated_at = delivery_updated_at - ?1 WHERE id = ?2",
                rusqlite::params![orchestrations::SENDING_STALE_MS + 1, mail.id],
            )
            .unwrap();
        }
        assert_eq!(manager.deliver_due_orchestration_mail().await, 1);
        let lines = typed(&mut rx);
        assert_eq!(lines.len(), 1, "{lines:?}");
        assert_eq!(lines[0].0, "t-worker");
        let conn = pool.get().unwrap();
        let (status, attempts) = orchestrations::mail_delivery_status(&conn, &mail.id)
            .unwrap()
            .unwrap();
        assert_eq!((status.as_deref(), attempts), (Some("sent"), 2));
    }

    #[tokio::test]
    async fn status_mail_and_mail_to_the_human_wake_no_one() {
        let mut f = fixture().await;
        let status = post(&f, OrchestrationMailKind::Status, Some(&f.root.clone()));
        let human = post(&f, OrchestrationMailKind::Question, None);
        assert_eq!(state(&f, &status.id).0, None);
        assert_eq!(state(&f, &human.id).0, None);
        assert_eq!(f.manager.deliver_due_orchestration_mail().await, 0);
        assert!(typed(&mut f.rx).is_empty());
    }
}
