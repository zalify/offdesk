//! Work items over the Cloud bridge (OFF-187; docs/agent-bridge-protocol.md, "Work items"):
//! the Bots' items go up as tasks, and what people do to those comes back. Only to the hub's own Offdesk Cloud, never to another server.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use offdesk_protocol::{ContentLevel, TokenScope};
use serde::Deserialize;
use serde_json::{json, Value};

use super::{bridge_caller, Integration};
use crate::db::bot_asks::{self, AnswerInput, MAX_ANSWER};
use crate::db::bot_item_cloud::{self as cloud, ItemAck};
use crate::db::bot_work_items::{self as ledger, clip, ItemPatch, WorkItemRow};
use crate::db::terminal_bots::{get_bot, Actor};
use crate::db::{bot_messages, now_ms};
use crate::AppState;

/// A server that never answers `items` (one from before it) is only offered them this often.
const UNANSWERED: Duration = Duration::from_secs(300);
/// How much of what the person wrote goes into the line typed to the Bot.
const NOTICE_CLIP: usize = 800;

/// Whether a bridge goes to the hub's own Offdesk Cloud: the same host, or the site
/// (`offdesk.so`) of the Cloud's app host (`app.offdesk.so`).
pub(super) fn is_cloud(bridge_url: &str, cloud_url: &str) -> bool {
    let host = |url: &str| {
        reqwest::Url::parse(url)
            .ok()
            .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
    };
    match (host(bridge_url), host(cloud_url)) {
        (Some(bridge), Some(cloud)) => {
            bridge == cloud || cloud.strip_prefix("app.") == Some(bridge.as_str())
        }
        _ => false,
    }
}

/// This hub's Offdesk Cloud; in tests, the bridge server next to them.
pub(super) fn own_cloud() -> &'static str {
    if cfg!(test) {
        "http://127.0.0.1"
    } else {
        crate::cloud::cloud_api()
    }
}

/// The `items` message in flight on a connection, if any.
#[derive(Default)]
pub(super) struct Outgoing(Mutex<Option<Instant>>);

impl Outgoing {
    /// The next `items` to send, when there's something to say and the last was answered.
    pub(super) async fn next(&self, state: &AppState, bridge: &Integration) -> Option<Value> {
        // Items are the Bots' own notes: the person's content level covers them or it doesn't
        if bridge.access.content < ContentLevel::Notes || !is_cloud(&bridge.url, own_cloud()) {
            return None;
        }
        if self
            .0
            .lock()
            .unwrap()
            .is_some_and(|sent| sent.elapsed() < UNANSWERED)
        {
            return None;
        }
        let (state, bridge) = (state.clone(), bridge.clone());
        let found = tokio::task::spawn_blocking(move || {
            let caller = bridge_caller(&bridge);
            let conn = state.db.get().map_err(|e| e.to_string())?;
            let since = cloud::since(&conn, &bridge.user_id, now_ms()).map_err(|e| e.to_string())?;
            cloud::pending(&conn, &bridge.user_id, now_ms(), since, |machine| {
                caller.may_reach_machine(&state.db, machine)
            })
            .map_err(|e| e.to_string())
        })
        .await;
        let items = match found {
            Ok(Ok(items)) => items,
            Ok(Err(error)) => {
                tracing::warn!("bridge items: {error}");
                return None;
            }
            Err(_) => return None,
        };
        if items.is_empty() {
            return None;
        }
        *self.0.lock().unwrap() = Some(Instant::now());
        Some(json!({ "type": "items", "items": items }))
    }

    pub(super) fn acknowledged(&self, state: &AppState, bridge: &Integration, acks: &[ItemAck]) {
        let Ok(conn) = state.db.get() else { return };
        for ack in acks {
            if let Some(error) = &ack.error {
                tracing::warn!("work item {} isn't a task on Cloud: {error}", ack.id);
            }
            if let Err(error) = cloud::acknowledge(&conn, &bridge.user_id, ack, now_ms()) {
                tracing::warn!("work item {}: {error}", ack.id);
            }
        }
        *self.0.lock().unwrap() = None;
    }
}

/// What someone did to a work item's task.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(super) enum Change {
    Status {
        status: String,
        /// What the Bot's person wrote sending the work back.
        #[serde(default)]
        note: Option<String>,
        /// The Bot's own person did it. Anyone else's change is written down, but nothing
        /// is typed to the Bot for it.
        #[serde(default, rename = "byOwner")]
        by_owner: bool,
    },
    Answer {
        #[serde(rename = "askId")]
        ask_id: String,
        /// The option's place in the question's options, from 0.
        #[serde(default)]
        option: Option<usize>,
        #[serde(default)]
        text: Option<String>,
    },
    #[serde(other)]
    Unknown,
}

/// An item's status as its task shows it.
fn task_status(status: &str) -> &'static str {
    match status {
        "planned" => "not-started",
        "review" => "in-review",
        "done" => "done",
        "canceled" => "canceled",
        _ => "in-progress",
    }
}

/// Applies a change once. A repeat (its answer got lost) is fine and does nothing.
pub(super) async fn apply(
    state: &AppState,
    bridge: &Integration,
    change_id: i64,
    item_id: &str,
    change: &Change,
) -> Result<(), String> {
    if !is_cloud(&bridge.url, own_cloud()) {
        return Err("Only this hub's Offdesk Cloud can change work items".into());
    }
    let caller = bridge_caller(bridge);
    let (item, before) = {
        let conn = state.db.get().map_err(|e| e.to_string())?;
        let item = ledger::find_item(&conn, &bridge.user_id, item_id)
            .map_err(|e| e.to_string())?
            .filter(|item| item.id == item_id)
            .ok_or("No such work item")?;
        if !cloud::is_new_change(&conn, &item.id, change_id).map_err(|e| e.to_string())? {
            return Ok(());
        }
        let machine = get_bot(&conn, &bridge.user_id, &item.bot_id)
            .map_err(|e| e.to_string())?
            .map(|b| b.machine_id);
        if !machine.is_some_and(|m| caller.may_reach_machine(&state.db, &m)) {
            return Err("This bridge can't reach that Bot's machine".into());
        }
        let before = cloud::last_seq(&conn, &item.id).map_err(|e| e.to_string())?;
        (item, before)
    };
    let applied = match change {
        Change::Status {
            status,
            note,
            by_owner,
        } => {
            if !caller.allows(TokenScope::RunsMessage) {
                Err("This bridge can't change work items; it needs runs:message".to_string())
            } else {
                set_status(state, bridge, &item, status, note.as_deref(), *by_owner).await
            }
        }
        Change::Answer {
            ask_id,
            option,
            text,
        } => {
            if !caller.allows(TokenScope::RunsAnswer) && !caller.allows(TokenScope::RunsApprove) {
                Err("This bridge can't answer; it needs runs:answer or runs:approve".to_string())
            } else {
                answer(state, bridge, &item, ask_id, *option, text.as_deref()).await
            }
        }
        Change::Unknown => Err("This hub can't do that yet".to_string()),
    };
    caller.audit(
        &state.db,
        "work_item",
        &item.id,
        applied.as_ref().err().map_or("ok", String::as_str),
    );
    let conn = state.db.get().map_err(|e| e.to_string())?;
    cloud::mark_from_cloud(&conn, &item.id, before).map_err(|e| e.to_string())?;
    cloud::change_applied(&conn, &item.id, change_id).map_err(|e| e.to_string())?;
    applied
}

async fn set_status(
    state: &AppState,
    bridge: &Integration,
    item: &WorkItemRow,
    status: &str,
    note: Option<&str>,
    by_owner: bool,
) -> Result<(), String> {
    let note = note.map(str::trim).filter(|n| !n.is_empty());
    let (to, close_note, said) = match status {
        "not-started" => ("planned", None, "改回未开始，先不用做"),
        "in-progress" => ("working", note, "改回进行中，请继续"),
        "in-review" => ("review", None, "移到待审核"),
        "done" => (
            "done",
            Some(note.unwrap_or("在 Offdesk 任务里标记为完成")),
            "标记为完成",
        ),
        "canceled" => (
            "canceled",
            Some(note.unwrap_or("在 Offdesk 任务里取消")),
            "取消，不用再做",
        ),
        _ => return Err("Unknown status".into()),
    };
    let changes = task_status(&item.status) != status;
    if !changes && note.is_none() {
        return Ok(());
    }
    {
        let conn = state.db.get().map_err(|e| e.to_string())?;
        if changes {
            let patch = ItemPatch {
                status: Some(to),
                note: close_note,
                ..Default::default()
            };
            ledger::update_item(&conn, &bridge.user_id, &Actor::Owner, &item.id, &patch)
                .map_err(|e| e.to_string())?;
            if let Some(todo_id) = &item.todo_id {
                if let Ok(Some(todo)) = crate::db::todos::get_todo(&conn, &bridge.user_id, todo_id) {
                    state.manager.publish_todo_updated(&bridge.user_id, todo);
                }
            }
        }
        if !by_owner {
            return Ok(());
        }
        let wrote = note
            .map(|n| format!("：{}", clip(&n.replace(['\n', '\r'], " "), NOTICE_CLIP)))
            .unwrap_or_default();
        let text = format!("[Offdesk] 用户在任务里把 {} {said}{wrote}", item.task_ref);
        bot_messages::queue_notice(&conn, &bridge.user_id, None, &item.bot_id, &item.id, &text)
            .map_err(|e| e.to_string())?;
    }
    // Waking a Bot takes a while; the connection goes on meanwhile
    let (state, user_id, bot_id) = (state.clone(), bridge.user_id.clone(), item.bot_id.clone());
    tokio::spawn(async move {
        crate::routes::bot_messages::kick_delivery(&state, &user_id, &bot_id).await
    });
    Ok(())
}

async fn answer(
    state: &AppState,
    bridge: &Integration,
    item: &WorkItemRow,
    ask_id: &str,
    option: Option<usize>,
    text: Option<&str>,
) -> Result<(), String> {
    let ask = {
        let conn = state.db.get().map_err(|e| e.to_string())?;
        bot_asks::find_ask(&conn, &bridge.user_id, ask_id).map_err(|e| e.to_string())?
    }
    .filter(|ask| ask.item_id.as_deref() == Some(item.id.as_str()))
    .ok_or("No such question")?;
    let chosen = option
        .map(|i| ask.options.get(i).ok_or("No such option"))
        .transpose()?;
    let text = text.map(str::trim).filter(|t| !t.is_empty());
    // The hub takes an option or words; both together go as words, naming the option
    let words = match (chosen, text) {
        (Some(option), Some(text)) if ask.allow_free_text => {
            Some(format!("{} — {text}", option.label))
        }
        (Some(_), _) => None,
        (None, text) => text.map(str::to_string),
    }
    .map(|words| clip(&words, MAX_ANSWER - 1));
    let input = AnswerInput {
        option_id: chosen.filter(|_| words.is_none()).map(|o| o.id.as_str()),
        text: words.as_deref(),
    };
    crate::routes::bot_asks::close_as_owner(
        state,
        &bridge.user_id,
        &Actor::Owner,
        ask_id,
        false,
        &input,
        Some("offdesk-cloud"),
    )
    .await
    .map(|_| ())
    .map_err(|(_, body)| {
        body.0["error"]
            .as_str()
            .unwrap_or("The answer wasn't taken")
            .to_string()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn items_only_go_to_the_hubs_own_cloud() {
        let cloud = "https://app.offdesk.so";
        assert!(is_cloud("wss://offdesk.so/api/bridge", cloud));
        assert!(is_cloud("wss://app.offdesk.so/api/bridge", cloud));
        assert!(!is_cloud("wss://evil.so/api/bridge", cloud));
        assert!(!is_cloud("wss://offdesk.so.evil.com/api/bridge", cloud));
        assert!(!is_cloud("ws://localhost:9/bridge", cloud));
        assert!(is_cloud("ws://localhost:9/bridge", "http://localhost:8788"));
    }

    #[test]
    fn a_change_reads_as_cloud_sends_it() {
        let read = |v: Value| serde_json::from_value::<Change>(v).unwrap();
        assert!(matches!(
            read(json!({ "kind": "status", "status": "done", "byOwner": true })),
            Change::Status { by_owner: true, .. }
        ));
        assert!(matches!(
            read(json!({ "kind": "answer", "askId": "a", "option": 1, "text": null })),
            Change::Answer {
                option: Some(1),
                ..
            }
        ));
        assert!(matches!(read(json!({ "kind": "later" })), Change::Unknown));
    }
}
