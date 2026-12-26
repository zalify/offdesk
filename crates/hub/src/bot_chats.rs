//! Opening a new conversation with a Bot for a message from another Bot (`chat: new`), or for
//! a comment on a Cloud task that mentions it.
//!
//! The message becomes the conversation's first one, so nothing is typed into a
//! conversation the person has going with that Bot. It is started like a new conversation
//! from the app: the Bot's engine, machine and folder, attached to the Bot
//! (`terminal_bot_sessions`). While the machine is offline the message waits and this
//! task tries again; once the machine was asked, it is tried only once.

use std::time::Duration;

use offdesk_protocol::{AgentPermissionMode, BrowserEvent, RunAgent, StartAgentRun, AGENT_START_CAPABILITY};

use crate::db::bot_messages::{self, MessageRow};
use crate::db::terminal_bots::{self, TerminalBotRow};
use crate::db::{bot_dossier, hot_cache, now_ms, terminal_sessions};
use crate::machine_manager::{StartError, START_TIMEOUT};
use crate::AppState;

/// How often messages waiting for a conversation are looked at (fallback sweep;
/// `wake_chats()` delivers instant wakeup on new Bot messages).
const TICK: Duration = Duration::from_secs(15);

static CHATS_WAKE: std::sync::OnceLock<tokio::sync::Notify> = std::sync::OnceLock::new();

fn chats_wake() -> &'static tokio::sync::Notify {
    CHATS_WAKE.get_or_init(tokio::sync::Notify::new)
}

/// Immediately wake the background Bot chat-opener task after inserting a message
/// that may need a new conversation, eliminating multi-second polling delay.
pub fn wake_chats() {
    chats_wake().notify_one();
}

pub fn start(state: AppState) {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(TICK);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let wake = chats_wake();
        loop {
            tokio::select! {
                _ = interval.tick() => {}
                _ = wake.notified() => {}
            }
            open_due(&state, None).await;
        }
    });
}

/// Open the conversations messages are waiting for (only this Bot's, if given).
pub async fn open_due(state: &AppState, bot_id: Option<&str>) {
    let due = {
        let Ok(conn) = state.db.get() else { return };
        match bot_messages::due_messages(&conn, now_ms()) {
            Ok(due) => due,
            Err(error) => {
                tracing::warn!("messages waiting for a conversation: {error}");
                return;
            }
        }
    };
    for msg in due.iter().filter(|m| m.needs_new_chat && bot_id.is_none_or(|id| id == m.to_bot_id)) {
        open(state, msg).await;
    }
}

pub fn engine_of(bot: &TerminalBotRow) -> RunAgent {
    match bot.engine.as_deref().map(RunAgent::from_name) {
        Some(agent) if agent != RunAgent::Other => agent,
        _ => RunAgent::Claude,
    }
}

/// The folder a Bot's conversations start in: its main one's, falling back to its
/// saved hibernation snapshot, its Space's default folder, or `~`.
pub fn folder_of(conn: &rusqlite::Connection, bot: &TerminalBotRow) -> String {
    if !bot.terminal_id.trim().is_empty() {
        if let Some(cwd) = terminal_sessions::find_by_id(conn, &bot.terminal_id)
            .ok()
            .flatten()
            .map(|t| t.cwd)
            .filter(|c| !c.trim().is_empty())
        {
            return cwd;
        }
    }
    if let Some(cwd) = bot
        .parsed_resume()
        .map(|s| s.cwd)
        .filter(|c| !c.trim().is_empty())
    {
        return cwd;
    }
    if let Some(ref sid) = bot.space_id {
        if let Some(cwd) = crate::db::spaces::get_space(conn, &bot.user_id, sid)
            .ok()
            .flatten()
            .and_then(|s| s.default_cwd)
            .filter(|c| !c.trim().is_empty())
        {
            return cwd;
        }
    }
    "~".to_string()
}

async fn open(state: &AppState, msg: &MessageRow) {
    let (bot, cwd, group_label) = {
        let Ok(conn) = state.db.get() else { return };
        // If this is an isolated group turn and another concurrent turn already opened and bound
        // a live sub-session for `(group, thread, bot)`, retarget this message to that session
        // instead of spawning a duplicate terminal.
        if let Some(ref group_id) = msg.group_id {
            if let Ok(Some(existing_tid)) = crate::db::bot_groups::member_session_terminal_id(
                &conn,
                group_id,
                msg.group_thread_id.as_deref(),
                &msg.to_bot_id,
            ) {
                let _ = bot_messages::retarget_chat(&conn, &msg.id, &existing_tid);
                drop(conn);
                crate::bot_ask_delivery::wake_delivery();
                return;
            }
        }
        let Ok(Some(bot)) = terminal_bots::get_bot(&conn, &msg.user_id, &msg.to_bot_id) else { return };
        let cwd = folder_of(&conn, &bot);
        let group_label = msg.group_id.as_deref().and_then(|gid| {
            crate::db::bot_groups::group_session_label(&conn, gid, msg.group_thread_id.as_deref())
                .ok()
                .flatten()
        });
        (bot, cwd, group_label)
    };
    if bot.runtime_mode == "structured" {
        if let Some(ref structured_sid) = bot.structured_session_id {
            let online = state
                .manager
                .user_can_access_machine(&bot.user_id, &bot.machine_id)
                .await;
            {
                let Ok(conn) = state.db.get() else { return };
                if !online {
                    let _ = bot_messages::set_message_status(&conn, &msg.id, "pending");
                    return;
                }
                if !bot_messages::claim_message(&conn, &msg.id) {
                    return;
                }
            }
            let vault_key = crate::db::vault::derive_vault_key(&state.jwt_secret);
            let sent = state
                .manager
                .deliver_to_structured_session(
                    &bot.user_id,
                    structured_sid,
                    bot_messages::opening_text(msg),
                    Some(vault_key),
                )
                .await
                .is_ok();
            if let Ok(conn) = state.db.get() {
                let _ = bot_messages::finish_message(&conn, &msg.id, sent);
            }
            return;
        }
    }
    let ready = state.manager.user_can_access_machine(&bot.user_id, &bot.machine_id).await
        && state.manager.machine_supports(&bot.machine_id, AGENT_START_CAPABILITY).await;
    {
        let Ok(conn) = state.db.get() else { return };
        if !ready {
            let _ = bot_messages::set_message_status(&conn, &msg.id, "pending");
            return;
        }
        if !bot_messages::claim_message(&conn, &msg.id) {
            return;
        }
    }

    let agent = engine_of(&bot);
    let text = bot_messages::opening_text(msg);
    let label = group_label.unwrap_or_else(|| bot_messages::chat_label(msg));
    let task_ref = msg.task_ref.clone().or_else(|| msg.item_ref.clone());
    // Claude gets its dossier through its own hooks; the others are told to read it
    let prompt = if agent == RunAgent::Claude {
        text
    } else {
        format!("{}\n\n{text}", bot_dossier::notice_text(&bot.name, bot.dossier_version))
    };
    let start = StartAgentRun {
        fork_of: None,
        machine_id: bot.machine_id.clone(),
        agent,
        cwd,
        prompt: Some(prompt),
        label: Some(label.clone()),
        // Cloud follows the work on a task by it
        external_ref: msg.task_ref.clone(),
        task_id: None, // known here since the mention came
        permission_mode: Some(AgentPermissionMode::Auto),
        resume: None,
        device_id: None,
        space_id: bot.space_id.clone(),
        bot: true,
        worktree: false,
        manager: false,
        model: None,
        effort: None,
        sandbox: None,
    };
    let (run, terminal) = match state.manager.start_agent_run(&bot.user_id, start, None, None).await {
        Ok(started) => started,
        Err(error) => {
            tracing::warn!(message = %msg.id, bot = %bot.handle, "could not open a conversation: {error:?}");
            if let Ok(conn) = state.db.get() {
                let _ = match error {
                    // Refused before the machine was asked: wait for it
                    StartError::Unavailable(_) => bot_messages::finish_message(&conn, &msg.id, false),
                    _ => bot_messages::fail_message(&conn, &msg.id),
                };
            }
            return;
        }
    };

    // Persist the clean task/message label as custom_title so non-Claude engines
    // (Codex/Antigravity) never overwrite the sidebar title with the dossier notice.
    if let Err(error) = state
        .manager
        .set_terminal_custom_title(&bot.user_id, &bot.machine_id, &terminal.id, Some(label))
        .await
    {
        tracing::warn!(terminal = %terminal.id, "could not set conversation custom title: {error}");
    }

    // Attached first: the agent asks for its Bot's dossier as it starts
    if let Ok(conn) = state.db.get() {
        if let Err(error) =
            terminal_bots::attach_session(&conn, &bot.user_id, &bot.id, &terminal.id, task_ref.as_deref())
        {
            tracing::warn!(terminal = %terminal.id, "could not attach the conversation to its Bot: {error}");
        }
        let _ = bot_messages::mark_opened(&conn, &msg.id, &terminal.id);
        if let Some(ref group_id) = msg.group_id {
            if let Err(error) = crate::db::bot_groups::bind_member_session(
                &conn,
                group_id,
                msg.group_thread_id.as_deref(),
                &bot.id,
                &terminal.id,
            ) {
                tracing::warn!(
                    terminal = %terminal.id,
                    group_id = %group_id,
                    "could not bind isolated group session to member: {error}"
                );
            }
        }
    }
    match crate::routes::terminals::auto_create_workspace_group_in_space(
        state,
        &bot.user_id,
        &bot.machine_id,
        &terminal.cwd,
        bot.space_id.as_deref(),
    )
    .await
    {
        Ok(group) => {
            let _ = state
                .manager
                .set_terminal_workspace_group(&bot.user_id, &bot.machine_id, &terminal.id, Some(group))
                .await;
        }
        Err((_, error)) => tracing::warn!(terminal = %terminal.id, "could not give the conversation a tab: {error}"),
    }
    hot_cache::invalidate_terminal_bots(state, &bot.user_id);
    state.manager.send_event(
        Some(bot.user_id.clone()),
        BrowserEvent::TerminalBotsChanged { bot_id: bot.id.clone(), action: "session_attached".to_string() },
    );
    let (manager, user_id) = (state.manager.clone(), bot.user_id);
    tokio::spawn(async move {
        tokio::time::sleep(START_TIMEOUT).await;
        manager.expire_start(&user_id, &run.id);
    });
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use offdesk_protocol::{AgentStart, HubToMachine, MachineInfo, MachineToHub};
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;

    use super::*;
    use crate::db::bot_messages::{find_message, send_message, SendInput};
    use crate::db::terminal_bots::{adopt_terminal, find_bot_for_terminal, Actor, AdoptRequest};
    use crate::{attach_router::HubRouter, machine_manager::MachineManager};

    /// Bots `asker` (terminal `t-asker`) and `app` (`t-app`, in /work/app) on machine `m1`.
    fn test_state() -> AppState {
        let pool = Pool::builder().max_size(1).build(SqliteConnectionManager::memory()).unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "u1", "test", "u1", "u1", None, "admin").unwrap();
        crate::db::machines::ensure_machine_for_user(&conn, "m1", "u1", "m1", Some("linux"), Some("/home/a")).unwrap();
        for (term, name, cwd) in [("t-asker", "Asker", "/work"), ("t-app", "App", "/work/app")] {
            terminal_sessions::insert(&conn, term, "m1", "t", cwd, 80, 24).unwrap();
            let adopt =
                AdoptRequest { terminal_id: term, name, role: None, handle: None, space_id: None, is_manager: false };
            adopt_terminal(&conn, "u1", &adopt).unwrap();
        }
        drop(conn);
        AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool,
            jwt_secret: "test-secret".to_string(),
            base_url: "http://localhost:4317".to_string(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        }
    }

    /// A machine that starts what it is asked to (or refuses) and records it, along with
    /// anything typed into a terminal.
    async fn connect(state: &AppState, works: bool) -> (Arc<Mutex<Vec<(String, AgentStart)>>>, Arc<Mutex<usize>>) {
        let machine = MachineInfo {
            id: "m1".into(),
            name: "m1".into(),
            os: "linux".into(),
            home_dir: "/home/a".into(),
            production: false,
        };
        let (_, mut commands) = state
            .manager
            .register_machine_with_capabilities(machine, Some("u1".into()), vec![AGENT_START_CAPABILITY.into()])
            .await;
        let (started, typed) = (Arc::new(Mutex::new(Vec::new())), Arc::new(Mutex::new(0)));
        let (manager, log, keys) = (state.manager.clone(), started.clone(), typed.clone());
        tokio::spawn(async move {
            while let Some(command) = commands.recv().await {
                match command {
                    HubToMachine::CreateTerminal { request_id, cwd, agent_start, .. } => {
                        let n = {
                            let mut log = log.lock().unwrap();
                            log.push((cwd.clone(), agent_start.unwrap()));
                            log.len()
                        };
                        let answer = if works {
                            MachineToHub::TerminalCreated {
                                request_id,
                                terminal_id: format!("chat-{n}"),
                                title: "t".into(),
                                cwd,
                                cols: 120,
                                rows: 36,
                            }
                        } else {
                            MachineToHub::TerminalCreateError { request_id, error: "no such folder".into() }
                        };
                        manager.handle_machine_message("m1", answer).await;
                    }
                    HubToMachine::SendAgentKeys { .. } => *keys.lock().unwrap() += 1,
                    _ => {}
                }
            }
        });
        (started, typed)
    }

    fn ask(state: &AppState) -> MessageRow {
        let conn = state.db.get().unwrap();
        let asker = find_bot_for_terminal(&conn, "u1", "t-asker").unwrap().unwrap();
        let input = SendInput {
            kind: "question",
            to: Some("@app"),
            text: "Is PR 7 right?",
            chat: Some("new"),
            from_chat: Some("t-asker"),
            ..Default::default()
        };
        send_message(&conn, "u1", &Actor::Bot(asker.id), &input).unwrap()
    }

    fn read(state: &AppState, id: &str) -> MessageRow {
        find_message(&state.db.get().unwrap(), "u1", id).unwrap().unwrap()
    }

    #[tokio::test]
    async fn a_question_opens_its_own_conversation_once_the_machine_is_there() {
        let state = test_state();
        let msg = ask(&state);
        // Offline: it waits, and the delivery loop leaves the main conversation alone
        open_due(&state, None).await;
        assert_eq!(state.manager.deliver_due_bot_messages().await, 0);
        assert_eq!(read(&state, &msg.id).delivery_status, "pending");

        let (started, typed) = connect(&state, true).await;
        open_due(&state, Some("another-bot")).await;
        assert!(started.lock().unwrap().is_empty());
        open_due(&state, None).await;
        open_due(&state, None).await;
        {
            let started = started.lock().unwrap();
            assert_eq!(started.len(), 1, "opened once");
            let (cwd, start) = &started[0];
            assert_eq!((cwd.as_str(), start.agent, start.bot), ("/work/app", RunAgent::Claude, true));
            let prompt = start.prompt.as_deref().unwrap();
            assert!(prompt.starts_with("[Offdesk] @asker 问你") && prompt.contains("Is PR 7 right?"), "{prompt}");
            assert_eq!(start.label.as_deref(), Some("@asker · Is PR 7 right?"));
        }
        assert_eq!(*typed.lock().unwrap(), 0, "nothing typed into a conversation that was already there");
        let msg = read(&state, &msg.id);
        assert_eq!((msg.delivery_status.as_str(), msg.chat.as_deref()), ("delivered", Some("chat-1")));
        let conn = state.db.get().unwrap();
        assert_eq!(find_bot_for_terminal(&conn, "u1", "chat-1").unwrap().unwrap().handle, "app");
    }

    #[tokio::test]
    async fn a_conversation_the_machine_could_not_open_is_not_tried_again() {
        let state = test_state();
        let (started, _) = connect(&state, false).await;
        let msg = ask(&state);
        open_due(&state, None).await;
        open_due(&state, None).await;
        assert_eq!(started.lock().unwrap().len(), 1);
        assert_eq!(read(&state, &msg.id).delivery_status, "failed");
    }

    #[tokio::test]
    async fn a_handoff_for_non_claude_bot_persists_clean_ticket_title_and_task_ref() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            conn.execute("UPDATE terminal_bots SET engine = 'antigravity' WHERE handle = 'app'", []).unwrap();
        }
        let (started, _) = connect(&state, true).await;
        let _msg = {
            let conn = state.db.get().unwrap();
            let asker = find_bot_for_terminal(&conn, "u1", "t-asker").unwrap().unwrap();
            let input = SendInput {
                kind: "handoff",
                to: Some("@app"),
                title: Some("修复首页导航"),
                text: "修复首页导航样式错位",
                done_means: Some("tests pass"),
                chat: Some("new"),
                from_chat: Some("t-asker"),
                ..Default::default()
            };
            send_message(&conn, "u1", &Actor::Bot(asker.id), &input).unwrap()
        };
        open_due(&state, None).await;
        {
            let started = started.lock().unwrap();
            assert_eq!(started.len(), 1);
            let (_, start) = &started[0];
            assert_eq!(start.agent, RunAgent::Antigravity);
            assert_eq!(start.label.as_deref(), Some("ODK-1 修复首页导航"));
            let prompt = start.prompt.as_deref().unwrap();
            assert!(prompt.starts_with("[Offdesk] 你是 Bot「App」。运行 offdesk dossier"));
            assert!(prompt.contains("[Offdesk] @asker 移交给你 ODK-1：修复首页导航"));
        }
        let conn = state.db.get().unwrap();
        let row = terminal_sessions::find_by_id(&conn, "chat-1").unwrap().unwrap();
        assert_eq!(row.custom_title.as_deref(), Some("ODK-1 修复首页导航"));
        let bot = find_bot_for_terminal(&conn, "u1", "chat-1").unwrap().unwrap();
        let sessions = terminal_bots::list_sessions_by_bot(&conn, "u1").unwrap();
        let link = sessions.get(&bot.id).unwrap().iter().find(|s| s.terminal_id == "chat-1").unwrap();
        assert_eq!(link.task_ref.as_deref(), Some("ODK-1"));
    }

    #[tokio::test]
    async fn bot_group_isolated_turn_opens_bound_subsession_with_clean_label() {
        let state = test_state();
        let (started, typed) = connect(&state, true).await;

        let (group_id, thread_id, app_bot_id) = {
            let conn = state.db.get().unwrap();
            let app = find_bot_for_terminal(&conn, "u1", "t-app").unwrap().unwrap();
            let g = crate::db::bot_groups::create_group(
                &conn,
                "u1",
                "Release War Room",
                None,
                &[app.id.clone()],
                &crate::db::bot_groups::CreateGroupOptions {
                    isolate_sessions: Some(true),
                    ..Default::default()
                },
            )
            .unwrap();
            let t = crate::db::bot_groups::create_thread(&conn, "u1", &g.id, Some("iOS Fix")).unwrap();
            crate::bot_group_delivery::post_owner_message(&conn, "u1", &g.id, "Check build", None).unwrap();
            crate::bot_group_delivery::post_owner_message(
                &conn,
                "u1",
                &g.id,
                "Check iOS scroll",
                Some(&t.id),
            )
            .unwrap();
            (g.id, t.id, app.id)
        };

        open_due(&state, None).await;
        {
            let started = started.lock().unwrap();
            assert_eq!(started.len(), 2);
            assert_eq!(started[0].1.label.as_deref(), Some("Group: Release War Room"));
            assert_eq!(
                started[1].1.label.as_deref(),
                Some("Group: Release War Room · iOS Fix")
            );
        }
        assert_eq!(*typed.lock().unwrap(), 0, "main terminal must not be touched");

        let conn = state.db.get().unwrap();
        let main_session =
            crate::db::bot_groups::member_session_terminal_id(&conn, &group_id, None, &app_bot_id)
                .unwrap();
        let thread_session = crate::db::bot_groups::member_session_terminal_id(
            &conn,
            &group_id,
            Some(&thread_id),
            &app_bot_id,
        )
        .unwrap();
        assert_eq!(main_session.as_deref(), Some("chat-1"));
        assert_eq!(thread_session.as_deref(), Some("chat-2"));
    }
}
