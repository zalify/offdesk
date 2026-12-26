//! Work items as tasks on Offdesk Cloud (OFF-187, OFF-216; docs/agent-bridge-protocol.md,
//! "Work items"). Once a hub is connected, its Bots' items are tasks of the person's own list
//! there, or the task the conversation was started on. Each item keeps here which task it is,
//! how much of its log Cloud has, and the last change it took from there.

use offdesk_protocol::{LocalTaskRef, DEFAULT_LOCAL_TASK_PREFIX};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

use super::bot_item_progress::PROGRESS_MERGE_MS;
use super::bot_work_items::{clip, find_item, find_item_by_id, is_open_status, list_events_for_view, WorkItemEvent, WorkItemRow};
use super::terminal_bots::get_bot;
use super::task_ids::{self, OnTask};
use super::{local_task_refs, settings};

/// One message's items, events per item and bytes (a server takes up to 1 MiB).
const MAX_ITEMS: usize = 10;
const MAX_EVENTS: usize = 50;
const MAX_BYTES: usize = 300_000;
/// Longest text of an event that's sent; the whole of it stays in the item's log here.
const MAX_TEXT: usize = 4_000;
/// How long an item the server refused waits before it's offered again.
const RETRY_MS: i64 = 10 * 60_000;
/// When this person's items were first sent (`user_settings`).
const SINCE_KEY: &str = "cloud_items_since";

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bot_item_cloud (
            item_id TEXT PRIMARY KEY REFERENCES bot_work_items(id) ON DELETE CASCADE,
            task_id TEXT,
            task_ref TEXT,
            acked_seq INTEGER NOT NULL DEFAULT 0, -- the last event of its log Cloud has
            change_id INTEGER NOT NULL DEFAULT 0, -- the last change from Cloud applied here
            gone INTEGER NOT NULL DEFAULT 0,      -- its task was deleted: nothing more is sent
            error TEXT,
            retry_at INTEGER NOT NULL DEFAULT 0,
            -- The Cloud task the conversation it was made in is on: it's that task, not a new one
            on_ref TEXT,
            terminal_id TEXT                      -- that conversation
        );
        ",
    )
}

/// The task an item is on Cloud: `(id, ref)`. `None` before it has one or once it's deleted.
pub fn task_of(
    conn: &Connection,
    item_id: &str,
) -> rusqlite::Result<Option<(String, Option<String>)>> {
    conn.query_row(
        "SELECT task_id, task_ref FROM bot_item_cloud WHERE item_id = ?1 AND task_id IS NOT NULL AND gone = 0",
        params![item_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
}

/// What the first thing a Bot takes on in a conversation started on a Cloud task is.
#[derive(Debug, PartialEq)]
pub enum FirstOn {
    /// Not on a task, or this conversation has its item already: a task of its own.
    Another,
    /// The Bot has an open item for the task: that one, from now on also this conversation's.
    Has(Box<WorkItemRow>),
    /// The new item is that task (`bind`).
    Is(OnTask),
}

pub fn first_on_task(conn: &Connection, user_id: &str, bot_id: &str, terminal_id: &str) -> rusqlite::Result<FirstOn> {
    let Some(on) = task_ids::of_terminal(conn, terminal_id)? else {
        return Ok(FirstOn::Another);
    };
    let taken: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM bot_item_cloud WHERE terminal_id = ?1 AND
            CASE WHEN COALESCE(task_id, on_id) IS NOT NULL AND ?3 IS NOT NULL THEN COALESCE(task_id, on_id) = ?3 ELSE COALESCE(task_ref, on_ref) = ?2 END)",
        params![terminal_id, on.number, on.id],
        |r| r.get(0),
    )?;
    if taken {
        return Ok(FirstOn::Another);
    }
    let item = match &on.id {
        Some(id) => find_item_by_id(conn, user_id, id)?,
        None => find_item(conn, user_id, &on.number)?.filter(|item| item.task_ref == on.number),
    };
    Ok(match item {
        Some(item) if item.bot_id == bot_id && is_open_status(&item.status) => {
            conn.execute(
                "INSERT INTO bot_item_cloud (item_id, terminal_id) VALUES (?1, ?2)
                 ON CONFLICT(item_id) DO UPDATE SET terminal_id = excluded.terminal_id",
                params![item.id, terminal_id],
            )?;
            FirstOn::Has(Box::new(item))
        }
        _ => FirstOn::Is(on),
    })
}

/// Makes a new item the Cloud task `on`, which its conversation was started on.
pub fn bind(conn: &Connection, item_id: &str, on: &OnTask, terminal_id: Option<&str>) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO bot_item_cloud (item_id, on_ref, on_id, terminal_id) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(item_id) DO UPDATE SET on_ref = excluded.on_ref, on_id = excluded.on_id,
            terminal_id = COALESCE(excluded.terminal_id, terminal_id)",
        params![item_id, on.number, on.id, terminal_id],
    )?;
    Ok(())
}

/// Since when the person's items are sent: from the first time there's a Cloud to send them
/// to. What was closed before stays here.
pub fn since(conn: &Connection, user_id: &str, now: i64) -> rusqlite::Result<i64> {
    if let Some(at) = settings::get_user_setting(conn, user_id, SINCE_KEY)?.and_then(|at| at.parse().ok()) {
        return Ok(at);
    }
    settings::set_user_setting(conn, user_id, SINCE_KEY, &now.to_string())?;
    Ok(now)
}

/// What the server made of one item.
#[derive(Debug, Deserialize)]
pub struct ItemAck {
    pub id: String,
    #[serde(default)]
    pub seq: Option<i64>,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default, rename = "ref")]
    pub task_ref: Option<String>,
    #[serde(default)]
    pub gone: bool,
    #[serde(default)]
    pub error: Option<String>,
}

pub fn acknowledge(
    conn: &Connection,
    user_id: &str,
    ack: &ItemAck,
    now: i64,
) -> rusqlite::Result<()> {
    let retry_at = if ack.error.is_some() {
        now + RETRY_MS
    } else {
        0
    };
    conn.execute(
        "INSERT INTO bot_item_cloud (item_id, task_id, task_ref, acked_seq, gone, error, retry_at)
         SELECT id, ?3, ?4, COALESCE(?5, 0), ?6, ?7, ?8 FROM bot_work_items WHERE id = ?1 AND user_id = ?2
         ON CONFLICT(item_id) DO UPDATE SET
            task_id = COALESCE(excluded.task_id, task_id), task_ref = COALESCE(excluded.task_ref, task_ref),
            acked_seq = MAX(acked_seq, excluded.acked_seq), gone = MAX(gone, excluded.gone),
            error = excluded.error, retry_at = excluded.retry_at",
        params![ack.id, user_id, ack.task_id, ack.task_ref, ack.seq, ack.gone, ack.error, retry_at],
    )?;
    if ack.task_id.is_some() {
        task_ids::fill(conn)?;
    }
    // Another computer's items take numbers there too
    if let Some((prefix, seq)) = ack.task_ref.as_deref().and_then(LocalTaskRef::parse_ref) {
        if prefix == DEFAULT_LOCAL_TASK_PREFIX {
            local_task_refs::skip_to(conn, seq as i64)?;
        }
    }
    Ok(())
}

/// Whether a change from Cloud still has to be applied: each is, once, in order.
pub fn is_new_change(conn: &Connection, item_id: &str, change_id: i64) -> rusqlite::Result<bool> {
    let last: Option<i64> = conn
        .query_row(
            "SELECT change_id FROM bot_item_cloud WHERE item_id = ?1",
            params![item_id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(last.is_some_and(|last| change_id > last))
}

pub fn change_applied(conn: &Connection, item_id: &str, change_id: i64) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE bot_item_cloud SET change_id = MAX(change_id, ?1) WHERE item_id = ?2",
        params![change_id, item_id],
    )?;
    Ok(())
}

pub fn last_seq(conn: &Connection, item_id: &str) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT COALESCE(MAX(seq), 0) FROM bot_work_item_events WHERE item_id = ?1",
        params![item_id],
        |r| r.get(0),
    )
}

/// Marks what a change from Cloud wrote into the log, so Cloud knows its own news.
pub fn mark_from_cloud(conn: &Connection, item_id: &str, after_seq: i64) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE bot_work_item_events SET payload_json = json_set(payload_json, '$.via', 'cloud')
         WHERE item_id = ?1 AND seq > ?2 AND actor_kind = 'owner'",
        params![item_id, after_seq],
    )?;
    Ok(())
}

/// An event as it's sent: long texts clipped, and without the diff (it's code, and big).
fn sent_event(event: &WorkItemEvent) -> Value {
    let mut payload = event.payload.clone();
    if let Some(fields) = payload.as_object_mut() {
        fields.remove("diff");
        for value in fields.values_mut() {
            if let Some(text) = value.as_str().filter(|t| t.chars().count() > MAX_TEXT) {
                *value = json!(clip(text, MAX_TEXT));
            }
        }
    }
    let mut out = json!({
        "seq": event.seq, "kind": event.kind, "actor_kind": event.actor_kind, "payload": payload, "at": event.at,
    });
    if let Some(ask) = &event.ask {
        out["ask"] = json!({
            "id": ask.id, "question": ask.question, "status": ask.status,
            "options": ask.options.iter().map(|o| json!({ "id": o.id, "label": o.label })).collect::<Vec<_>>(),
        });
    }
    out
}

/// The events to send now: those Cloud doesn't have, less a progress report that may still
/// be merged into, and never a handover apart from its evidence.
fn due_events(events: Vec<WorkItemEvent>, acked: i64, now: i64) -> Vec<WorkItemEvent> {
    let mut due: Vec<WorkItemEvent> = events.into_iter().filter(|e| e.seq > acked).collect();
    if due
        .last()
        .is_some_and(|e| e.kind == "progress" && now - e.at < PROGRESS_MERGE_MS)
    {
        due.pop();
    }
    let split_review = due.get(MAX_EVENTS).is_some_and(|e| e.kind == "review");
    due.truncate(if split_review {
        MAX_EVENTS + 1
    } else {
        MAX_EVENTS
    });
    due
}

/// The items with something Cloud doesn't have yet, as they're sent. Only of Bots `may_send`
/// allows (by machine), and not those closed before `since`. One on a to-do waits until the
/// to-do is a task there (`todo_cloud`): it's that task.
pub fn pending(
    conn: &Connection,
    user_id: &str,
    now: i64,
    since: i64,
    may_send: impl Fn(&str) -> bool,
) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = conn.prepare_cached(
        "SELECT i.id, COALESCE(i.ref_seq, 0), c.on_ref, COALESCE(c.acked_seq, 0), c.on_id, i.todo_id IS NOT NULL
         FROM bot_work_items i
         LEFT JOIN bot_item_cloud c ON c.item_id = i.id
         WHERE i.user_id = ?1 AND COALESCE(c.gone, 0) = 0 AND COALESCE(c.retry_at, 0) <= ?2
           AND (i.todo_id IS NULL OR c.task_id IS NOT NULL OR c.on_id IS NOT NULL)
           AND (c.task_id IS NOT NULL OR i.closed_at IS NULL OR i.closed_at >= ?3)
           AND EXISTS (SELECT 1 FROM bot_work_item_events e WHERE e.item_id = i.id AND e.seq > COALESCE(c.acked_seq, 0))
         ORDER BY i.number",
    )?;
    let rows = stmt
        .query_map(params![user_id, now, since], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?
        .collect::<rusqlite::Result<Vec<(String, i64, Option<String>, i64, Option<String>, bool)>>>()?;
    let (mut out, mut bytes) = (Vec::new(), 0);
    for (item_id, seq, on, acked, on_id, is_todo) in rows {
        let Some(item) = find_item(conn, user_id, &item_id)? else {
            continue;
        };
        let Some(bot) = get_bot(conn, user_id, &item.bot_id)?.filter(|b| may_send(&b.machine_id))
        else {
            continue;
        };
        let events = due_events(list_events_for_view(conn, &item)?, acked, now);
        if events.is_empty() {
            continue;
        }
        let machine: Option<String> = conn
            .query_row(
                "SELECT name FROM machines WHERE id = ?1",
                params![bot.machine_id],
                |r| r.get(0),
            )
            .optional()?;
        let mut sent = json!({
            "id": item.id, "number": seq, "list_number": true, "on": on, "on_id": on_id, "title": item.title, "body": item.body,
            "done_means": item.done_means, "status": item.status, "machine": machine,
            "bot": { "id": bot.id, "name": bot.name, "handle": bot.handle },
        });
        // The hub keeps what the person's to-do says itself, and sends it with their list
        if is_todo {
            sent["todo"] = json!(true);
        }
        let mut size = sent.to_string().len();
        let mut shown: Vec<Value> = Vec::new();
        for event in &events {
            let value = sent_event(event);
            size += value.to_string().len();
            // The evidence goes with its handover even when that's a little over
            if !shown.is_empty() && size > MAX_BYTES && event.kind != "review" {
                break;
            }
            shown.push(value);
        }
        sent["events"] = json!(shown);
        if !out.is_empty() && bytes + size > MAX_BYTES {
            break;
        }
        bytes += size;
        out.push(sent);
        if out.len() == MAX_ITEMS {
            break;
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bot_item_progress::{link_terminal, record_progress, ProgressReport};
    use crate::db::bot_work_items::{
        add_comment, create_item, review_item, update_item, view_item, ItemPatch, NewItem,
        ReviewInput,
    };
    use crate::db::now_ms;
    use crate::db::spaces::create_space;
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, Actor, AdoptRequest};

    fn setup() -> (Connection, Actor) {
        let conn = test_conn();
        create_space(&conn, "s1", "u1", "App", None, None, None, 0).unwrap();
        add_terminal(&conn, "t1", "m1");
        let bot = adopt_terminal(
            &conn,
            "u1",
            &AdoptRequest {
                terminal_id: "t1",
                name: "阿应",
                role: None,
                handle: None,
                space_id: Some("s1"),
                is_manager: false,
            },
        )
        .unwrap();
        (conn, Actor::Bot(bot.id))
    }

    fn make(conn: &Connection, bot: &Actor, title: &str) -> String {
        create_item(
            conn,
            "u1",
            bot,
            None,
            &NewItem {
                title,
                body: "",
                done_means: "",
                status: None,
            },
        )
        .unwrap()
        .id
    }

    fn all(conn: &Connection) -> Vec<Value> {
        pending(conn, "u1", now_ms(), 0, |_| true).unwrap()
    }

    fn run_on(conn: &Connection, id: &str, terminal: &str, on: Option<&str>, at: i64) {
        conn.execute(
            "INSERT INTO agent_runs (id, machine_id, terminal_id, agent, status, started_at, updated_at, external_ref)
             VALUES (?1, 'm1', ?2, 'claude', 'working', ?3, ?3, ?4)",
            params![id, terminal, at, on],
        )
        .unwrap();
    }

    fn ack(conn: &Connection, id: &str, seq: i64) {
        let ack = ItemAck {
            id: id.into(),
            seq: Some(seq),
            task_id: Some("task-1".into()),
            task_ref: Some("APP-7".into()),
            gone: false,
            error: None,
        };
        acknowledge(conn, "u1", &ack, now_ms()).unwrap();
    }

    #[test]
    fn every_open_item_goes_with_its_number_and_what_was_closed_before_stays() {
        let (conn, bot) = setup();
        let closed = make(&conn, &bot, "old");
        let patch = ItemPatch { status: Some("done"), note: Some("ok"), ..Default::default() };
        update_item(&conn, "u1", &bot, &closed, &patch).unwrap();
        let open = make(&conn, &bot, "open");
        conn.execute("UPDATE bot_work_items SET space_id = NULL WHERE id = ?1", [&open]).unwrap();

        let from = since(&conn, "u1", now_ms() + 1).unwrap();
        assert_eq!(since(&conn, "u1", from + 500).unwrap(), from, "set once");
        let sent = pending(&conn, "u1", now_ms(), from, |_| true).unwrap();
        assert_eq!(sent.len(), 1, "one without a Space goes too: {sent:?}");
        assert_eq!((sent[0]["id"].as_str(), sent[0]["number"].as_i64()), (Some(open.as_str()), Some(2)));
        assert!(sent[0]["on"].is_null());
        assert!(pending(&conn, "u1", now_ms(), from, |_| false).unwrap().is_empty(), "a machine the bridge can't reach");
        assert!(pending(&conn, "u2", now_ms(), 0, |_| true).unwrap().is_empty());
    }

    #[test]
    fn the_first_item_of_a_conversation_on_a_task_is_that_task() {
        let (conn, bot) = setup();
        let Actor::Bot(bot_id) = &bot else { unreachable!() };
        let first = |terminal: &str| first_on_task(&conn, "u1", bot_id, terminal).unwrap();
        assert_eq!(first("t1"), FirstOn::Another, "no run yet");
        run_on(&conn, "r1", "t1", Some("OFF-216"), 1);
        assert_eq!(first("t1"), FirstOn::Is(OnTask { number: "OFF-216".into(), id: None }));
        let id = make(&conn, &bot, "merge the two");
        bind(&conn, &id, &OnTask { number: "OFF-216".into(), id: None }, Some("t1")).unwrap();
        let item = find_item(&conn, "u1", "off-216").unwrap().unwrap();
        assert_eq!((item.id.as_str(), item.task_ref.as_str(), item.assigned), (id.as_str(), "OFF-216", true));
        assert_eq!(all(&conn)[0]["on"], "OFF-216");
        // The person accepts what they gave out
        let done = ItemPatch { status: Some("done"), note: Some("ok"), ..Default::default() };
        assert!(update_item(&conn, "u1", &bot, &id, &done).is_err());
        let review = ItemPatch { status: Some("review"), note: Some("look"), ..Default::default() };
        update_item(&conn, "u1", &bot, &id, &review).unwrap();

        // A second one here is a split; another conversation on the task finds the first
        assert_eq!(first("t1"), FirstOn::Another);
        run_on(&conn, "r2", "t2", Some("OFF-216"), 2);
        assert!(matches!(first("t2"), FirstOn::Has(found) if found.id == id));
        assert_eq!(first("t2"), FirstOn::Another);
        // A local todo, or work that was handed over, is no Cloud task
        run_on(&conn, "r3", "t3", Some("todo:abc"), 3);
        assert_eq!(first("t3"), FirstOn::Another);
        run_on(&conn, "r4", "t1", None, 4);
        assert_eq!(task_ids::of_terminal(&conn, "t1").unwrap(), None);
    }

    #[test]
    fn a_number_cloud_gave_away_is_not_used_again() {
        let (conn, bot) = setup();
        let id = make(&conn, &bot, "x");
        assert_eq!(find_item(&conn, "u1", "ODK-1").unwrap().unwrap().id, id);
        let given = ItemAck {
            id: id.clone(),
            seq: Some(1),
            task_id: Some("task-1".into()),
            task_ref: Some("ODK-9".into()),
            gone: false,
            error: None,
        };
        acknowledge(&conn, "u1", &given, now_ms()).unwrap();
        assert_eq!(find_item(&conn, "u1", &id).unwrap().unwrap().task_ref, "ODK-9");
        let next = make(&conn, &bot, "y");
        assert_eq!(find_item(&conn, "u1", &next).unwrap().unwrap().task_ref, "ODK-10");
    }

    #[test]
    fn only_new_events_are_sent_and_a_refused_item_waits() {
        let (conn, bot) = setup();
        let id = make(&conn, &bot, "x");
        ack(&conn, &id, 1);
        let item = find_item(&conn, "u1", &id).unwrap().unwrap();
        assert_eq!(
            view_item(&conn, item, now_ms(), 3)
                .unwrap()
                .cloud_ref
                .as_deref(),
            Some("APP-7")
        );
        assert!(pending(&conn, "u1", now_ms(), 0, |_| true).unwrap().is_empty());

        // A progress report can still be merged into for a minute
        link_terminal(&conn, "t1", &id, now_ms()).unwrap();
        record_progress(
            &conn,
            "u1",
            "t1",
            &ProgressReport {
                text: "tests pass",
                link: None,
                source: "note",
            },
            now_ms(),
        )
        .unwrap();
        assert!(pending(&conn, "u1", now_ms(), 0, |_| true).unwrap().is_empty());
        let later = now_ms() + PROGRESS_MERGE_MS;
        assert_eq!(
            pending(&conn, "u1", later, 0, |_| true).unwrap()[0]["events"][0]["payload"]["text"],
            "tests pass"
        );

        // The diff stays here, and a long comment is clipped
        add_comment(&conn, "u1", &bot, &id, &"长".repeat(5_000)).unwrap();
        review_item(
            &conn,
            "u1",
            &bot,
            &id,
            &ReviewInput {
                diff: Some("+ secret code"),
                note: Some("done"),
                pr: None,
            },
        )
        .unwrap();
        let sent = pending(&conn, "u1", now_ms(), 0, |_| true).unwrap();
        assert!(!sent[0].to_string().contains("secret code"));
        let kinds: Vec<_> = sent[0]["events"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["kind"].as_str().unwrap())
            .collect();
        assert_eq!(kinds, ["progress", "commented", "status", "review"]);
        assert_eq!(
            sent[0]["events"][1]["payload"]["text"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            MAX_TEXT + 1
        );

        let refused = ItemAck {
            id: id.clone(),
            seq: None,
            task_id: None,
            task_ref: None,
            gone: false,
            error: Some("no".into()),
        };
        acknowledge(&conn, "u1", &refused, now_ms()).unwrap();
        assert!(pending(&conn, "u1", now_ms(), 0, |_| true).unwrap().is_empty());
        assert_eq!(
            pending(&conn, "u1", now_ms() + RETRY_MS + 1, 0, |_| true)
                .unwrap()
                .len(),
            1
        );
        // Its task was deleted on Cloud: it goes on by itself here
        let gone = ItemAck {
            id: id.clone(),
            seq: Some(5),
            task_id: None,
            task_ref: None,
            gone: true,
            error: None,
        };
        acknowledge(&conn, "u1", &gone, now_ms()).unwrap();
        add_comment(&conn, "u1", &bot, &id, "still here").unwrap();
        assert!(pending(&conn, "u1", now_ms(), 0, |_| true).unwrap().is_empty());
        assert_eq!(task_of(&conn, &id).unwrap(), None);
    }

    #[test]
    fn a_change_counts_once() {
        let (conn, bot) = setup();
        let id = make(&conn, &bot, "x");
        assert!(
            !is_new_change(&conn, &id, 1).unwrap(),
            "never sent: nothing can change it from there"
        );
        ack(&conn, &id, 1);
        assert!(is_new_change(&conn, &id, 5).unwrap());
        change_applied(&conn, &id, 5).unwrap();
        assert!(!is_new_change(&conn, &id, 5).unwrap());
        assert!(is_new_change(&conn, &id, 6).unwrap());
    }
}
