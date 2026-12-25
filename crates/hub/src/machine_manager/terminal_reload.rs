//! Reload a chat (OFF-197): restart the agent in a terminal on the same session, so it
//! loads its MCP servers again without losing the conversation.
//!
//! Reuses `HibernateTerminal` + `WakeTerminal`, so nodes need no new protocol: the node
//! stops the agent and keeps its resume command (`claude --resume <id>`,
//! `codex resume <id>`), and waking starts it again from that command. A Bot's own
//! terminal goes through the Bot's sleep and wake; any other terminal (a Bot's topic, a
//! plain chat) is hibernated raw and woken with what the node kept.

use std::time::Duration;

use offdesk_protocol::{
    AgentPermissionMode, AgentRunStatus, BotSleepState, HubToMachine, RunAgent,
    TERMINAL_HIBERNATE_CAPABILITY,
};
use tokio::sync::oneshot;

use super::bot_hibernation::PendingTerminalSwitch;
use super::{HibernateError, MachineManager, WakeError};
use crate::db::{agent_runs, terminal_bots, terminal_sessions};

/// How long a reload waits for the node to bring the terminal back.
const RELOAD_WAKE_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReloadError {
    NotFound(String),
    BadRequest(String),
    Conflict(String),
    Internal(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReloadOutcome {
    pub terminal_id: String,
    pub agent: RunAgent,
}

/// The node's hibernate refusals, in words a person can act on.
fn hibernate_refusal(reason: &str) -> String {
    match reason {
        "no_session_id" => "找不到这个对话的会话记录，重载会丢掉历史，所以没有重载".to_string(),
        "agent_working" => "Agent 正在回答，等这轮结束再重载".to_string(),
        "terminal_not_found" => "电脑上找不到这个对话".to_string(),
        "Hibernate request timed out" => "电脑没有及时停下 Agent，请稍后再试".to_string(),
        other if other.contains("offline") || other.contains("disconnected") => {
            "电脑已离线".to_string()
        }
        other => other.to_string(),
    }
}

fn hibernate_error(e: HibernateError) -> ReloadError {
    match e {
        HibernateError::NotFound(m) => ReloadError::NotFound(m),
        HibernateError::Conflict(m) => ReloadError::Conflict(hibernate_refusal(&m)),
        HibernateError::Internal(m) => ReloadError::Internal(m),
    }
}

impl MachineManager {
    /// Restart the agent in `terminal_id` on the same session. Refused while the agent
    /// is answering or waiting on the person, for agents other than Claude and Codex, and
    /// for nodes that can't hibernate. Returns once the node has the terminal back.
    pub async fn reload_terminal_agent(
        &self,
        user_id: &str,
        machine_id: &str,
        terminal_id: &str,
    ) -> Result<ReloadOutcome, ReloadError> {
        if !self.user_can_access_machine(user_id, machine_id).await {
            return Err(ReloadError::NotFound("Machine not found".into()));
        }
        let (online, supported, live) = {
            let machines = self.machines.lock().await;
            match machines.get(machine_id) {
                None => (false, false, None),
                Some(conn) => (
                    true,
                    conn.capabilities
                        .iter()
                        .any(|c| c == TERMINAL_HIBERNATE_CAPABILITY),
                    conn.terminals.get(terminal_id).map(|t| t.reachable),
                ),
            }
        };
        if !online {
            return Err(ReloadError::Conflict("电脑已离线".into()));
        }
        if !supported {
            return Err(ReloadError::Conflict(
                "这台电脑的 Offdesk 版本太旧，更新后才能重载对话".into(),
            ));
        }

        let (session, latest_run, bot) = {
            let conn = self
                .db
                .get()
                .map_err(|e| ReloadError::Internal(e.to_string()))?;
            let session = terminal_sessions::find_by_id(&conn, terminal_id)
                .map_err(|e| ReloadError::Internal(e.to_string()))?;
            let run = agent_runs::latest_for_terminal(&conn, terminal_id)
                .ok()
                .flatten();
            let bot = terminal_bots::find_active_bot_by_terminal(&conn, terminal_id)
                .ok()
                .flatten()
                .filter(|b| b.user_id == user_id);
            (session, run, bot)
        };
        if live.is_none() && session.is_none() {
            return Err(ReloadError::NotFound("Terminal not found".into()));
        }
        if session.as_ref().is_some_and(|s| s.machine_id != machine_id) {
            return Err(ReloadError::NotFound("Terminal not found".into()));
        }

        let agent = latest_run.as_ref().map(|r| r.agent).or_else(|| {
            bot.as_ref()
                .and_then(|b| b.engine.as_deref().map(RunAgent::from_name))
        });
        let agent = match agent {
            Some(a @ (RunAgent::Claude | RunAgent::Codex)) => a,
            Some(RunAgent::Antigravity) => {
                return Err(ReloadError::BadRequest(
                    "Antigravity 的对话暂不支持重载".into(),
                ));
            }
            _ => {
                return Err(ReloadError::BadRequest(
                    "这个对话里没有认得出的 Agent，没法重载".into(),
                ));
            }
        };
        let busy = latest_run.as_ref().is_some_and(|r| {
            r.ended_at.is_none()
                && matches!(r.status, AgentRunStatus::Working | AgentRunStatus::Waiting)
        });
        if busy {
            return Err(ReloadError::Conflict(
                "Agent 正在回答，等这轮结束再重载".into(),
            ));
        }

        let is_primary_bot = bot.as_ref().is_some_and(|b| b.terminal_id == terminal_id);
        if let Some(b) = bot.as_ref().filter(|_| is_primary_bot) {
            match b.sleep_state {
                BotSleepState::Hibernating | BotSleepState::Waking => {
                    return Err(ReloadError::Conflict("Bot 正在休眠或唤醒，稍后再试".into()));
                }
                BotSleepState::Active | BotSleepState::Hibernated | BotSleepState::WakeFailed => {}
            }
        }
        if live == Some(false) {
            return Err(ReloadError::Conflict("电脑上的这个对话暂时连不上".into()));
        }

        // Stop the agent; the node keeps how to resume it.
        if live.is_some() {
            match bot.as_ref().filter(|_| is_primary_bot) {
                Some(b) if b.sleep_state == BotSleepState::Active => self
                    .hibernate_bot_inner(user_id, &b.id, false)
                    .await
                    .map_err(hibernate_error)?,
                Some(_) => {}
                None => self
                    .hibernate_raw_terminal(machine_id, terminal_id)
                    .await
                    .map_err(hibernate_error)?,
            }
        }

        let (tx, rx) = oneshot::channel();
        self.reload_wake_waiters
            .lock()
            .unwrap()
            .insert(terminal_id.to_string(), tx);

        let sent = match bot.as_ref().filter(|_| is_primary_bot) {
            Some(b) => self
                .ensure_bot_awake(&b.id)
                .await
                .map(|_| ())
                .map_err(|e| match e {
                    WakeError::NotFound => ReloadError::NotFound("Bot not found".into()),
                    WakeError::MachineOffline(_) => ReloadError::Conflict("电脑已离线".into()),
                    WakeError::Unsupported(m) | WakeError::Conflict(m) => ReloadError::Conflict(m),
                    WakeError::Internal(m) => ReloadError::Internal(m),
                }),
            None => {
                self.wake_reloaded_terminal(user_id, machine_id, terminal_id, agent, bot.as_ref())
                    .await
            }
        };
        if let Err(e) = sent {
            self.reload_wake_waiters.lock().unwrap().remove(terminal_id);
            return Err(e);
        }

        match tokio::time::timeout(RELOAD_WAKE_TIMEOUT, rx).await {
            Ok(Ok(Ok(()))) => Ok(ReloadOutcome {
                terminal_id: terminal_id.to_string(),
                agent,
            }),
            Ok(Ok(Err(error))) => Err(ReloadError::Conflict(format!(
                "Agent 没能重新启动：{error}"
            ))),
            Ok(Err(_)) | Err(_) => {
                self.reload_wake_waiters.lock().unwrap().remove(terminal_id);
                Err(ReloadError::Conflict(
                    "电脑没有及时重新启动 Agent，请稍后看看对话".into(),
                ))
            }
        }
    }

    /// Wake a hibernated non-primary terminal on the resume command the node kept for it
    /// (an empty `resume_argv` with no agent makes the node use its own record).
    async fn wake_reloaded_terminal(
        &self,
        user_id: &str,
        machine_id: &str,
        terminal_id: &str,
        agent: RunAgent,
        bot: Option<&terminal_bots::TerminalBotRow>,
    ) -> Result<(), ReloadError> {
        let session = self.db.get().ok().and_then(|db| {
            terminal_sessions::find_by_id(&db, terminal_id)
                .ok()
                .flatten()
        });
        let cwd = session
            .as_ref()
            .map(|s| s.cwd.clone())
            .filter(|c| !c.is_empty())
            .unwrap_or_else(|| "~".to_string());
        let cols = session
            .as_ref()
            .and_then(|s| u16::try_from(s.cols).ok())
            .filter(|&c| c > 0)
            .unwrap_or(120);
        let rows = session
            .as_ref()
            .and_then(|s| u16::try_from(s.rows).ok())
            .filter(|&r| r > 0)
            .unwrap_or(36);

        // Re-open its agent run once the prompt is back, with no handoff to type.
        self.pending_terminal_switches.lock().unwrap().insert(
            terminal_id.to_string(),
            PendingTerminalSwitch {
                user_id: user_id.to_string(),
                agent,
                handoff: None,
                is_bot: bot.is_some(),
                is_manager: bot.is_some_and(|b| b.is_manager),
            },
        );

        let wake = HubToMachine::WakeTerminal {
            request_id: uuid::Uuid::new_v4().to_string(),
            terminal_id: terminal_id.to_string(),
            cwd,
            cols,
            rows,
            resume_argv: Vec::new(),
            agent: None,
            bot: bot.is_some(),
            manager: bot.is_some_and(|b| b.is_manager),
            permission_mode: bot.map(|_| AgentPermissionMode::Auto),
            bot_name: bot.map(|b| b.name.clone()),
            bot_handle: bot.map(|b| b.handle.clone()),
        };
        if self.send_to_machine(machine_id, wake).await.is_err() {
            self.pending_terminal_switches
                .lock()
                .unwrap()
                .remove(terminal_id);
            return Err(ReloadError::Conflict("电脑已离线".into()));
        }
        Ok(())
    }

    pub(super) fn resolve_reload_wake_waiter(&self, terminal_id: &str, result: Result<(), String>) {
        if let Some(tx) = self.reload_wake_waiters.lock().unwrap().remove(terminal_id) {
            let _ = tx.send(result);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use offdesk_protocol::{MachineInfo, MachineToHub, TerminalInfo};
    use tokio::sync::mpsc::Receiver;

    use super::*;
    use crate::db::now_ms;
    use crate::db::terminal_bots::{adopt_terminal, AdoptRequest, TerminalBotRow};

    fn test_pool() -> crate::db::DbPool {
        let path = std::env::temp_dir().join(format!(
            "offdesk-terminal-reload-{}.db",
            uuid::Uuid::new_v4()
        ));
        let pool = crate::db::create_pool(path.to_str().unwrap()).unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            crate::db::users::create_user(&conn, "u1", "test", "u1", "U1", None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "m1",
                "u1",
                "M1",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
        pool
    }

    fn live_term(id: &str) -> TerminalInfo {
        TerminalInfo {
            id: id.into(),
            machine_id: "m1".into(),
            title: format!("Term {id}"),
            cwd: "/work/repo".into(),
            title_source: Default::default(),
            workspace_group_id: None,
            cols: 120,
            rows: 36,
            attention: None,
            opened_by: None,
            last_activity_ms: Some(now_ms()),
            last_message_ms: None,
            last_said: None,
            custom_title: None,
            reachable: true,
        }
    }

    /// A machine with a Bot on `t-primary` and one of its topics on `t-sub`, the agent in
    /// each idle with `agent`.
    async fn setup(
        agent: RunAgent,
        status: AgentRunStatus,
    ) -> (
        Arc<MachineManager>,
        Receiver<HubToMachine>,
        TerminalBotRow,
        crate::db::DbPool,
    ) {
        let pool = test_pool();
        let manager = Arc::new(MachineManager::new(pool.clone()));
        let (_conn_id, rx) = manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "m1".into(),
                    name: "m1".into(),
                    os: "linux".into(),
                    home_dir: "/tmp".into(),
                    production: false,
                },
                Some("u1".into()),
                vec![TERMINAL_HIBERNATE_CAPABILITY.into()],
            )
            .await;
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::ExistingTerminals {
                    terminals: vec![live_term("t-primary"), live_term("t-sub")],
                },
            )
            .await;
        let bot = {
            let conn = pool.get().unwrap();
            let b = adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest {
                    terminal_id: "t-primary",
                    name: "ODK",
                    role: None,
                    handle: Some("odk"),
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            terminal_bots::attach_session(&conn, "u1", &b.id, "t-sub", None).unwrap();
            for t in ["t-primary", "t-sub"] {
                agent_runs::insert(&conn, "m1", t, agent, "/work/repo", status).unwrap();
            }
            b
        };
        (manager, rx, bot, pool)
    }

    #[tokio::test]
    async fn reloads_a_topic_on_the_session_the_node_kept() {
        let (manager, mut rx, _bot, pool) = setup(RunAgent::Claude, AgentRunStatus::Idle).await;
        let mgr = manager.clone();
        let responder = tokio::spawn(async move {
            let mut saw_hibernate = false;
            while let Some(cmd) = rx.recv().await {
                match cmd {
                    HubToMachine::HibernateTerminal {
                        request_id,
                        terminal_id,
                        require_idle,
                    } => {
                        assert_eq!(terminal_id, "t-sub");
                        // The person is looking at the chat: an idle check would refuse.
                        assert!(!require_idle);
                        saw_hibernate = true;
                        mgr.on_terminal_hibernated(
                            "m1",
                            request_id,
                            terminal_id,
                            vec!["claude".into(), "--resume".into(), "sess-1".into()],
                            Some(RunAgent::Claude),
                            Some("sess-1".into()),
                            "/work/repo".into(),
                            120,
                            36,
                            0,
                        )
                        .await;
                    }
                    HubToMachine::WakeTerminal {
                        request_id,
                        terminal_id,
                        resume_argv,
                        agent,
                        bot,
                        bot_handle,
                        ..
                    } => {
                        assert!(saw_hibernate);
                        assert_eq!(terminal_id, "t-sub");
                        // No argv and no agent: the node resumes from its own record.
                        assert!(resume_argv.is_empty());
                        assert_eq!(agent, None);
                        assert!(bot);
                        assert_eq!(bot_handle.as_deref(), Some("odk"));
                        mgr.handle_machine_message(
                            "m1",
                            MachineToHub::TerminalWoke {
                                request_id,
                                terminal_id,
                            },
                        )
                        .await;
                        break;
                    }
                    other => panic!("unexpected command: {other:?}"),
                }
            }
            rx
        });

        let out = manager
            .reload_terminal_agent("u1", "m1", "t-sub")
            .await
            .unwrap();
        assert_eq!(out.agent, RunAgent::Claude);
        let mut rx = responder.await.unwrap();

        // The prompt coming back reopens a Claude run and types nothing into the chat.
        manager
            .handle_machine_message(
                "m1",
                MachineToHub::TerminalPromptReady {
                    terminal_id: "t-sub".into(),
                },
            )
            .await;
        assert!(rx.try_recv().is_err());
        let conn = pool.get().unwrap();
        let run = agent_runs::latest_for_terminal(&conn, "t-sub")
            .unwrap()
            .unwrap();
        assert_eq!(run.agent, RunAgent::Claude);
        assert_eq!(run.ended_at, None);
    }

    #[tokio::test]
    async fn reloads_a_bots_own_terminal_through_its_sleep_and_wake() {
        let (manager, mut rx, bot, pool) = setup(RunAgent::Codex, AgentRunStatus::Idle).await;
        let mgr = manager.clone();
        let responder = tokio::spawn(async move {
            while let Some(cmd) = rx.recv().await {
                match cmd {
                    HubToMachine::HibernateTerminal {
                        request_id,
                        terminal_id,
                        ..
                    } => {
                        assert_eq!(terminal_id, "t-primary");
                        mgr.on_terminal_hibernated(
                            "m1",
                            request_id,
                            terminal_id,
                            vec!["codex".into(), "resume".into(), "sess-9".into()],
                            Some(RunAgent::Codex),
                            Some("sess-9".into()),
                            "/work/repo".into(),
                            120,
                            36,
                            0,
                        )
                        .await;
                    }
                    HubToMachine::WakeTerminal {
                        request_id,
                        terminal_id,
                        resume_argv,
                        ..
                    } => {
                        assert_eq!(terminal_id, "t-primary");
                        assert_eq!(resume_argv, vec!["codex", "resume", "sess-9"]);
                        mgr.handle_machine_message(
                            "m1",
                            MachineToHub::TerminalWoke {
                                request_id,
                                terminal_id,
                            },
                        )
                        .await;
                        break;
                    }
                    other => panic!("unexpected command: {other:?}"),
                }
            }
        });

        let out = manager
            .reload_terminal_agent("u1", "m1", "t-primary")
            .await
            .unwrap();
        assert_eq!(out.agent, RunAgent::Codex);
        responder.await.unwrap();
        let conn = pool.get().unwrap();
        let row = terminal_bots::find_bot_by_id(&conn, &bot.id)
            .unwrap()
            .unwrap();
        assert_eq!(row.sleep_state, BotSleepState::Waking);
    }

    #[tokio::test]
    async fn refuses_while_the_agent_is_answering() {
        let (manager, mut rx, _bot, _pool) = setup(RunAgent::Claude, AgentRunStatus::Working).await;
        let err = manager
            .reload_terminal_agent("u1", "m1", "t-sub")
            .await
            .unwrap_err();
        assert_eq!(
            err,
            ReloadError::Conflict("Agent 正在回答，等这轮结束再重载".into())
        );
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn refuses_antigravity() {
        let (manager, mut rx, _bot, _pool) =
            setup(RunAgent::Antigravity, AgentRunStatus::Idle).await;
        let err = manager
            .reload_terminal_agent("u1", "m1", "t-sub")
            .await
            .unwrap_err();
        assert!(matches!(err, ReloadError::BadRequest(m) if m.contains("Antigravity")));
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn passes_on_why_the_node_refused() {
        let (manager, mut rx, _bot, _pool) = setup(RunAgent::Claude, AgentRunStatus::Idle).await;
        let mgr = manager.clone();
        tokio::spawn(async move {
            if let Some(HubToMachine::HibernateTerminal {
                request_id,
                terminal_id,
                ..
            }) = rx.recv().await
            {
                mgr.handle_machine_message(
                    "m1",
                    MachineToHub::TerminalHibernateRejected {
                        request_id,
                        terminal_id,
                        reason: "no_session_id".into(),
                    },
                )
                .await;
            }
        });
        let err = manager
            .reload_terminal_agent("u1", "m1", "t-sub")
            .await
            .unwrap_err();
        assert!(matches!(err, ReloadError::Conflict(m) if m.contains("会话记录")));
    }

    #[tokio::test]
    async fn reports_a_failed_wake() {
        let (manager, mut rx, _bot, _pool) = setup(RunAgent::Claude, AgentRunStatus::Idle).await;
        let mgr = manager.clone();
        tokio::spawn(async move {
            while let Some(cmd) = rx.recv().await {
                match cmd {
                    HubToMachine::HibernateTerminal {
                        request_id,
                        terminal_id,
                        ..
                    } => {
                        mgr.on_terminal_hibernated(
                            "m1",
                            request_id,
                            terminal_id,
                            vec![],
                            Some(RunAgent::Claude),
                            None,
                            "/work/repo".into(),
                            120,
                            36,
                            0,
                        )
                        .await;
                    }
                    HubToMachine::WakeTerminal {
                        request_id,
                        terminal_id,
                        ..
                    } => {
                        mgr.handle_machine_message(
                            "m1",
                            MachineToHub::TerminalWakeError {
                                request_id,
                                terminal_id,
                                error: "claude: command not found".into(),
                            },
                        )
                        .await;
                        break;
                    }
                    _ => {}
                }
            }
        });
        let err = manager
            .reload_terminal_agent("u1", "m1", "t-sub")
            .await
            .unwrap_err();
        assert!(matches!(err, ReloadError::Conflict(m) if m.contains("claude: command not found")));
    }
}
