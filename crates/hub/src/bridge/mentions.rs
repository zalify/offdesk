//! Bots mentioned in a Cloud task's comments (OFF-227; docs/agent-bridge-protocol.md,
//! "Mentions"). The hub tells its Offdesk Cloud the person's Bots, Cloud passes on each comment of theirs
//! that mentions one, and the hub hands it over: into the Bot's conversation on that task, or
//! a new one, with no app open. Cloud repeats a mention until it hears what became of it, so
//! while the Bot's computer is off the hub says nothing and it waits there.

use std::collections::HashSet;
use std::sync::Mutex;

use offdesk_protocol::{TokenScope, AGENT_START_CAPABILITY};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Value};

use super::items::{is_cloud, own_cloud};
use super::{bridge_caller, Integration};
use crate::auth::AuthUser;
use crate::db::bot_messages::{self, MessageRow, TaskMention};
use crate::db::task_ids::OnTask;
use crate::db::terminal_bots::{self, SpaceScope, TerminalBotRow};
use crate::db::{agent_runs, bot_task_chats, machines, now_ms, tokens};
use crate::AppState;

#[derive(Debug, Deserialize)]
pub(super) struct Task {
    /// From servers that say it.
    #[serde(default)]
    id: Option<String>,
    #[serde(rename = "ref")]
    task_ref: String,
    title: String,
    #[serde(default)]
    description: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct Comment {
    text: String,
    /// Images and files posted with it; they're read on the task.
    #[serde(default)]
    files: u32,
}

/// The mentions taken on this connection whose end Cloud hasn't heard of.
#[derive(Default)]
pub(super) struct Taken(Mutex<HashSet<String>>);

impl Taken {
    pub(super) fn any(&self) -> bool {
        !self.0.lock().unwrap().is_empty()
    }
}

/// The person's own Bots a comment can hand a task to: those this bridge may start and talk
/// to. `None` for a server that isn't the hub's Offdesk Cloud.
pub(super) fn bots_message(state: &AppState, bridge: &Integration) -> Option<Value> {
    if !is_cloud(&bridge.url, own_cloud()) {
        return None;
    }
    let caller = bridge_caller(bridge);
    let conn = state.db.get().ok()?;
    let bots = terminal_bots::list_bots(&conn, &bridge.user_id, SpaceScope::All).ok()?;
    let bots: Vec<Value> = bots
        .iter()
        .filter(|bot| may_hand_to(&conn, &caller, bot).is_ok())
        .map(|bot| json!({ "id": bot.id, "name": bot.name, "handle": bot.handle, "machine_id": bot.machine_id }))
        .collect();
    Some(json!({ "type": "bots", "bots": bots }))
}

/// The bridge's access, as for any agent it starts (`start_as`): scopes, machine, agent, folder.
fn may_hand_to(conn: &Connection, caller: &AuthUser, bot: &TerminalBotRow) -> Result<(), &'static str> {
    if !caller.allows(TokenScope::RunsStart) || !caller.allows(TokenScope::RunsMessage) {
        return Err("This bridge can't hand tasks to Bots; it needs runs:start and runs:message");
    }
    let Some(access) = &caller.access else { return Ok(()) };
    let machine = machines::find_machine_by_id(conn, &bot.machine_id).ok().flatten();
    if !machine.as_ref().is_some_and(|m| access.allows_machine(&m.id, m.production)) {
        return Err("This bridge can't reach that Bot's machine");
    }
    if !access.allows_agent(crate::bot_chats::engine_of(bot)) {
        return Err("This bridge can't start that Bot's agent");
    }
    let home = machine.and_then(|m| m.home_dir).unwrap_or_default();
    if !access.is_full() && !access.allows_dir_at(crate::bot_chats::folder_of(conn, bot).trim(), &home) {
        return Err("That Bot's folder isn't one this bridge may start in");
    }
    Ok(())
}

/// How far a mention got, as Cloud is told; `None` while it's on its way.
fn outcome(conn: &Connection, msg: &MessageRow) -> Option<Value> {
    let mention_id = msg.id.strip_prefix(bot_messages::MENTION_ID)?;
    match msg.delivery_status.as_str() {
        "delivered" => {
            let run = msg.chat.as_deref().and_then(|chat| agent_runs::latest_for_terminal(conn, chat).ok().flatten());
            if let (Some(run), Some(on)) = (&run, &msg.task_ref) {
                // An agent started again after its handover is on no task: it's on this one now
                if run.external_ref.is_none() && run.ended_at.is_none() {
                    if let Err(error) = agent_runs::set_origin(conn, &run.id, run.label.as_deref(), Some(on)) {
                        tracing::warn!("mention {mention_id}: {error}");
                    }
                }
            }
            Some(json!({ "type": "mention_ack", "mention_id": mention_id, "ok": true, "run_id": run.map(|r| r.id) }))
        }
        "failed" | "canceled" => Some(refused(mention_id, "The Bot's computer couldn't hand it the comment")),
        _ => None,
    }
}

fn audit(conn: &Connection, bridge: &Integration, action: &str, target: &str, result: &str) {
    let name = format!("bridge:{}", bridge.name);
    if let Err(error) = tokens::insert_audit(conn, &bridge.user_id, &bridge.id, &name, action, target, result) {
        tracing::warn!("token audit: {error}");
    }
}

fn refused(mention_id: &str, error: &str) -> Value {
    json!({ "type": "mention_ack", "mention_id": mention_id, "ok": false, "error": error })
}

/// The ends of the mentions taken on this connection that came since.
pub(super) fn settled(state: &AppState, bridge: &Integration, taken: &Taken) -> Vec<Value> {
    let mut open = taken.0.lock().unwrap();
    if open.is_empty() {
        return Vec::new();
    }
    let Ok(conn) = state.db.get() else { return Vec::new() };
    let mut out = Vec::new();
    open.retain(|id| match bot_messages::find_message(&conn, &bridge.user_id, id) {
        Ok(Some(msg)) => match outcome(&conn, &msg) {
            Some(ack) => {
                out.push(ack);
                false
            }
            None => true,
        },
        Ok(None) => false,
        Err(_) => true,
    });
    out
}

/// Takes a mention once; the answer to send now, if its end is known. Saying nothing makes
/// Cloud send it again.
pub(super) async fn take(
    state: &AppState,
    bridge: &Integration,
    taken: &Taken,
    mention_id: &str,
    bot_id: &str,
    task: &Task,
    comment: &Comment,
) -> Option<Value> {
    if !is_cloud(&bridge.url, own_cloud()) {
        return Some(refused(mention_id, "Only this hub's Offdesk Cloud can hand tasks to its Bots"));
    }
    let id = format!("{}{mention_id}", bot_messages::MENTION_ID);
    let caller = bridge_caller(bridge);
    let bot = {
        let conn = state.db.get().ok()?;
        if let Some(msg) = bot_messages::find_message(&conn, &bridge.user_id, &id).ok()? {
            let ack = outcome(&conn, &msg);
            if ack.is_none() {
                taken.0.lock().unwrap().insert(id);
            }
            return ack;
        }
        let bot = terminal_bots::get_bot(&conn, &bridge.user_id, bot_id).ok()?;
        let Some(bot) = bot.filter(|b| b.archived_at.is_none()) else {
            return Some(refused(mention_id, "That Bot is no longer here"));
        };
        if let Err(reason) = may_hand_to(&conn, &caller, &bot) {
            audit(&conn, bridge, "mention", &bot.id, reason);
            return Some(refused(mention_id, reason));
        }
        bot
    };
    // Its computer is off: nothing is taken, so the comment can still be deleted
    if !state.manager.user_can_access_machine(&bot.user_id, &bot.machine_id).await
        || !state.manager.machine_supports(&bot.machine_id, AGENT_START_CAPABILITY).await
    {
        return None;
    }
    {
        let conn = state.db.get().ok()?;
        // An earlier comment is opening the conversation this one goes into
        let on = OnTask { number: task.task_ref.clone(), id: task.id.clone() };
        if bot_messages::opens_chat_on(&conn, &bot.id, &on).ok()? {
            return None;
        }
        let chat = bot_task_chats::conversation_on(&conn, &bot, &on, &state.manager.agents_waiting(&conn).ok()?).ok()?;
        // Counted like the bridge's other starts and messages
        let access = caller.access.as_ref();
        let (action, counted, limit): (_, &[&str], _) = match &chat {
            Some(_) => ("message", &["answer", "approve", "message"], access.and_then(|a| a.max_answers_per_hour)),
            None => ("start", &["start"], access.and_then(|a| a.max_starts_per_hour)),
        };
        let hour_ago = now_ms() - 3_600_000;
        if let Some(limit) = limit {
            if tokens::count_audit(&conn, &bridge.id, counted, hour_ago).ok()? >= i64::from(limit) {
                return None;
            }
        }
        let mention = TaskMention {
            task_ref: &task.task_ref,
            task_id: task.id.as_deref(),
            title: &task.title,
            description: &task.description,
            text: &comment.text,
            files: comment.files,
        };
        if let Err(error) = bot_messages::queue_mention(&conn, &id, &bot, chat.as_deref(), &mention) {
            tracing::warn!("mention {mention_id}: {error}");
            return None;
        }
        audit(&conn, bridge, action, &bot.id, "ok");
    }
    taken.0.lock().unwrap().insert(id);
    // Opening a conversation takes a while; the connection goes on meanwhile
    let state = state.clone();
    tokio::spawn(async move { crate::routes::bot_messages::kick_delivery(&state, &bot.user_id, &bot.id).await });
    None
}
