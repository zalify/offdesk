//! Keeps each Bot's latest-message preview fresh (`db::bot_previews`) for the 助理 list.
//!
//! Only Bot terminals are ever read, through the same transcript request the app uses
//! (`MachineManager::terminal_transcript`, a tail of a few messages). Refreshes happen
//! when a Bot's agent run changes, every `TICK` for Bots whose agent is working, and, in
//! the background, for Bots with no or an old preview when the Bot list is requested. An
//! offline machine or a node without the transcript capability keeps the old preview.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use offdesk_protocol::{AgentRunStatus, BrowserEvent};

use crate::db::bot_previews as store;
use crate::db::now_ms;
use crate::machine_manager::MachineManager;

/// How many messages to read from the end of the transcript.
const TAIL: u32 = 5;
/// How often working Bots are refreshed.
const TICK: Duration = Duration::from_secs(20);
/// Minimum gap between two refreshes of one Bot caused by run changes.
const EVENT_GAP: Duration = Duration::from_secs(2);
/// A preview older than this is refreshed when the list is requested.
const STALE_MS: i64 = 10 * 60 * 1000;
/// Minimum gap between two background attempts for stale previews of one Bot.
const STALE_GAP: Duration = Duration::from_secs(60);
/// After a run stops being busy the agent's last lines may not be on disk yet.
const SETTLE: Duration = Duration::from_secs(6);

/// A Bot to read: `(bot id, user id, machine id, terminal id)`.
pub type Target = (String, String, String, String);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// A message was found and stored.
    Updated,
    /// The conversation has no assistant/user text (yet); the old preview stays.
    Nothing,
    /// Machine offline, old node, or the read failed; the old preview stays.
    Unavailable,
}

/// Read one Bot's transcript tail and store its latest message.
pub async fn refresh_bot(manager: &MachineManager, (bot_id, user_id, machine_id, terminal_id): &Target) -> Outcome {
    let conversation = match manager.terminal_transcript(user_id, machine_id, terminal_id, None, None, TAIL).await {
        Ok(c) => c,
        Err(_) => return Outcome::Unavailable,
    };
    let Ok(db) = manager.db.get() else { return Outcome::Unavailable };
    let now = now_ms();
    let found = if conversation.found { store::extract_preview(&conversation.messages) } else { None };
    let saved = match &found {
        Some(preview) => store::save_preview(&db, bot_id, preview, now),
        None => store::touch_refreshed(&db, bot_id, now),
    };
    match (saved, found) {
        (Err(e), _) => {
            tracing::warn!("bot {bot_id} preview not saved: {e}");
            Outcome::Unavailable
        }
        (Ok(()), Some(_)) => Outcome::Updated,
        (Ok(()), None) => Outcome::Nothing,
    }
}

#[derive(Default)]
struct Slot {
    last: Option<Instant>,
    queued: bool,
}

fn slots() -> &'static Mutex<HashMap<String, Slot>> {
    static SLOTS: OnceLock<Mutex<HashMap<String, Slot>>> = OnceLock::new();
    SLOTS.get_or_init(Default::default)
}

/// Refresh a Bot soon, at least `gap` after its previous refresh started. Requests that
/// arrive while one is already waiting are folded into it.
pub fn schedule(manager: &Arc<MachineManager>, target: Target, gap: Duration) {
    let wait = {
        let mut slots = slots().lock().unwrap_or_else(|e| e.into_inner());
        let slot = slots.entry(target.0.clone()).or_default();
        if slot.queued {
            return;
        }
        slot.queued = true;
        slot.last.map(|at| gap.saturating_sub(at.elapsed())).unwrap_or_default()
    };
    let manager = Arc::clone(manager);
    tokio::spawn(async move {
        if !wait.is_zero() {
            tokio::time::sleep(wait).await;
        }
        {
            let mut slots = slots().lock().unwrap_or_else(|e| e.into_inner());
            let slot = slots.entry(target.0.clone()).or_default();
            slot.queued = false;
            slot.last = Some(Instant::now());
        }
        refresh_bot(&manager, &target).await;
    });
}

/// Called when the Bot list is requested: Bots without a recent preview are refreshed in
/// the background. Never waits for the machines.
pub fn refresh_stale_in_background(manager: &Arc<MachineManager>) {
    let stale = match manager.db.get().map(|db| store::stale_bots(&db, now_ms() - STALE_MS)) {
        Ok(Ok(rows)) => rows,
        _ => return,
    };
    for target in stale {
        schedule(manager, target, STALE_GAP);
    }
}

/// The hub task: run changes and the working-Bot tick.
pub fn start(manager: Arc<MachineManager>) {
    tokio::spawn(async move {
        let mut events = manager.subscribe_events();
        let mut tick = tokio::time::interval(TICK);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                _ = tick.tick() => {
                    if let Ok(Ok(working)) = manager.db.get().map(|db| store::working_bots(&db)) {
                        for target in working {
                            schedule(&manager, target, TICK);
                        }
                    }
                }
                event = events.recv() => match event {
                    Ok(envelope) => {
                        if let BrowserEvent::AgentRunUpdated { run } = envelope.event {
                            on_run_updated(&manager, run.terminal_id.as_deref(), run.status);
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                },
            }
        }
    });
}

fn on_run_updated(manager: &Arc<MachineManager>, terminal_id: Option<&str>, status: AgentRunStatus) {
    let Some(terminal_id) = terminal_id else { return };
    let Ok(db) = manager.db.get() else { return };
    let Ok(Some((bot_id, user_id, machine_id))) = store::bot_on_terminal(&db, terminal_id) else { return };
    drop(db);
    let target = (bot_id, user_id, machine_id, terminal_id.to_string());
    schedule(manager, target.clone(), EVENT_GAP);
    if !matches!(status, AgentRunStatus::Working | AgentRunStatus::Starting) {
        let manager = Arc::clone(manager);
        tokio::spawn(async move {
            tokio::time::sleep(SETTLE).await;
            schedule(&manager, target, EVENT_GAP);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::terminal_bots::{adopt_terminal, AdoptRequest};
    use offdesk_protocol::{
        AgentMessage, AgentMessageRole, HubToMachine, MachineInfo, MachineToHub, AGENT_TRANSCRIPT_CAPABILITY,
    };
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;

    fn manager_with_bot() -> (Arc<MachineManager>, Target) {
        let pool = Pool::builder().max_size(1).build(SqliteConnectionManager::memory()).unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            crate::db::users::create_user(&conn, "u1", "test", "u1", "u1", None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(&conn, "m1", "u1", "m1", Some("linux"), Some("/h")).unwrap();
            crate::db::terminal_sessions::insert(&conn, "t1", "m1", "t", "/tmp", 80, 24).unwrap();
        }
        let bot = {
            let conn = pool.get().unwrap();
            adopt_terminal(
                &conn,
                "u1",
                &AdoptRequest { terminal_id: "t1", name: "W", role: None, handle: None, space_id: None, is_manager: false },
            )
            .unwrap()
        };
        let manager = Arc::new(MachineManager::new(pool));
        (manager, (bot.id, "u1".into(), "m1".into(), "t1".into()))
    }

    fn msg(role: AgentMessageRole, text: &str, at: i64) -> AgentMessage {
        AgentMessage { id: format!("{at}:0"), role, text: text.into(), at_ms: Some(at), tool_name: None, questions: None, plan: None }
    }

    async fn online_with_transcript(manager: &Arc<MachineManager>, messages: Vec<AgentMessage>, found: bool) -> String {
        let (conn_id, mut rx) = manager
            .register_machine_with_capabilities(
                MachineInfo { id: "m1".into(), name: "m1".into(), os: "linux".into(), home_dir: "/h".into(), production: false },
                Some("u1".into()),
                vec![AGENT_TRANSCRIPT_CAPABILITY.to_string()],
            )
            .await;
        let manager = manager.clone();
        tokio::spawn(async move {
            while let Some(command) = rx.recv().await {
                if let HubToMachine::AgentTranscript { request_id, terminal_id, limit, .. } = command {
                    assert_eq!(terminal_id, "t1");
                    assert_eq!(limit, TAIL);
                    manager
                        .handle_machine_message(
                            "m1",
                            MachineToHub::AgentTranscriptResult { request_id, found, messages: messages.clone(), usage: None, reset: false, has_earlier: None, swarm_members: vec![], swarm_overview: None },
                        )
                        .await;
                }
            }
        });
        conn_id
    }

    fn stored(manager: &MachineManager, bot_id: &str) -> Option<store::StoredPreview> {
        store::get_preview(&manager.db.get().unwrap(), bot_id).unwrap()
    }

    #[tokio::test]
    async fn refresh_stores_the_latest_text_and_an_unavailable_machine_keeps_the_old_one() {
        let (manager, target) = manager_with_bot();
        // Machine offline: nothing stored, nothing breaks
        assert_eq!(refresh_bot(&manager, &target).await, Outcome::Unavailable);
        assert_eq!(stored(&manager, &target.0), None);

        let conn_id = online_with_transcript(
            &manager,
            vec![
                msg(AgentMessageRole::User, "[Offdesk] 用户：查一下", 1),
                msg(AgentMessageRole::Agent, "查完了，三处问题", 2),
                msg(AgentMessageRole::Tool, "Bash: ls", 3),
            ],
            true,
        )
        .await;
        assert_eq!(refresh_bot(&manager, &target).await, Outcome::Updated);
        let p = stored(&manager, &target.0).unwrap();
        assert_eq!((p.text.as_str(), p.role.as_str(), p.at_ms), ("查完了，三处问题", "assistant", Some(2)));

        // The machine drops: the old preview stays
        manager.unregister_machine("m1", &conn_id).await;
        assert_eq!(refresh_bot(&manager, &target).await, Outcome::Unavailable);
        assert_eq!(stored(&manager, &target.0).unwrap().text, "查完了，三处问题");
    }

    #[tokio::test]
    async fn an_empty_or_missing_conversation_keeps_the_old_preview() {
        let (manager, target) = manager_with_bot();
        {
            let db = manager.db.get().unwrap();
            let old = store::Preview { text: "old".into(), role: "assistant", at_ms: Some(5) };
            store::save_preview(&db, &target.0, &old, 100).unwrap();
        }
        online_with_transcript(&manager, vec![], false).await;
        assert_eq!(refresh_bot(&manager, &target).await, Outcome::Nothing);
        let p = stored(&manager, &target.0).unwrap();
        assert_eq!((p.text.as_str(), p.at_ms), ("old", Some(5)));
        assert!(p.refreshed_at > 100, "no longer stale");
    }
}
