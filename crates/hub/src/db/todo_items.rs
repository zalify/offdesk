//! One task, whoever keeps it (ODK-288). The person's to-dos (`todos`) and what Bots took on
//! (`bot_work_items`) are numbered by one count (`ODK-<n>`), and a Bot that takes a to-do on
//! works on that to-do: its item carries `todo_id`, the same number, and the two always say
//! the same status. None of it needs Offdesk Cloud.
//!
//! The item changes in many places (questions, hand-offs, reviews), so a trigger keeps the
//! to-do up with it. A person changing the to-do goes the other way through `follow`, which
//! also writes the item's log and tells the Bot.

use offdesk_protocol::{checklist, TodoInfo};
use rusqlite::{params, Connection, OptionalExtension};

use super::write_tx::WriteTx;
use super::bot_item_cloud;
use super::bot_messages::queue_notice;
use super::bot_text::{clean_text, MAX_BODY, MAX_TITLE};
use super::bot_work_items::{
    clip, create_item_with, find_item_by_id, is_open_status, update_item, ItemExtra, ItemPatch, NewItem, WorkItemRow,
};
use super::task_ids::OnTask;
use super::terminal_bots::{get_bot, Actor, BotError};

/// SQL for a to-do's status that says what the item status `{item}` does.
const TODO_STATUS_SQL: &str = "CASE {item} WHEN 'planned' THEN 'open' WHEN 'review' THEN 'in-review'
    WHEN 'done' THEN 'done' WHEN 'canceled' THEN 'canceled' ELSE 'in-progress' END";

/// Away while tables are brought up to date, like `task_ids::drop_triggers`.
pub fn drop_triggers(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "DROP TRIGGER IF EXISTS trg_bot_work_items_todo_ai; DROP TRIGGER IF EXISTS trg_bot_work_items_todo_au;",
    )
}

/// Adds the columns and numbers the to-dos that have none, oldest first. Everything is added
/// next to what was there; a hub from before it still runs on it.
pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    let tx = conn.unchecked_transaction()?;
    drop_triggers(&tx)?;
    if !super::column_exists(&tx, "todos", "ref_seq")? {
        tx.execute("ALTER TABLE todos ADD COLUMN ref_seq INTEGER", [])?;
    }
    if !super::column_exists(&tx, "bot_work_items", "todo_id")? {
        tx.execute("ALTER TABLE bot_work_items ADD COLUMN todo_id TEXT", [])?;
    }
    let unnumbered: Vec<String> = tx
        .prepare("SELECT id FROM todos WHERE ref_seq IS NULL ORDER BY created_at, id")?
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for id in unnumbered {
        let seq = super::local_task_refs::take_seq(&tx)?;
        tx.execute("UPDATE todos SET ref_seq = ?1 WHERE id = ?2", params![seq, id])?;
    }
    tx.execute_batch(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_work_items_todo ON bot_work_items(todo_id) WHERE todo_id IS NOT NULL;
         CREATE INDEX IF NOT EXISTS idx_todos_ref_seq ON todos(ref_seq);",
    )?;
    let status = TODO_STATUS_SQL.replace("{item}", "NEW.status");
    for (name, event, retitled) in [
        ("ai", "INSERT", "0"),
        ("au", "UPDATE OF status, title, todo_id", "NEW.title IS NOT OLD.title"),
    ] {
        tx.execute_batch(&format!(
            "CREATE TRIGGER trg_bot_work_items_todo_{name} AFTER {event} ON bot_work_items WHEN NEW.todo_id IS NOT NULL
             BEGIN
                UPDATE todos SET
                    status = {status},
                    completed_at = CASE WHEN {status} = 'done' THEN COALESCE(completed_at, NEW.updated_at) END,
                    canceled_at = CASE WHEN {status} = 'canceled' THEN COALESCE(canceled_at, NEW.updated_at) END,
                    title = CASE WHEN {retitled} THEN NEW.title ELSE title END,
                    updated_at = NEW.updated_at, version = version + 1
                WHERE id = NEW.todo_id AND user_id = NEW.user_id
                  AND ({status} <> CASE status WHEN 'not-started' THEN 'open' ELSE status END
                       OR ({retitled} AND title <> NEW.title));
             END;"
        ))?;
    }
    tx.commit()
}

/// The item status that says what a to-do's does, given the item's now: a Bot that waits for
/// something is still in progress.
fn item_status<'a>(todo_status: &str, now: &'a str) -> &'a str {
    match todo_status {
        "in-progress" if is_open_status(now) && !matches!(now, "planned" | "review") => now,
        "in-progress" => "working",
        "in-review" => "review",
        "done" => "done",
        "canceled" => "canceled",
        _ => "planned",
    }
}

/// The item of the Bot that has this to-do.
pub fn item_of(conn: &Connection, user_id: &str, todo_id: &str) -> rusqlite::Result<Option<WorkItemRow>> {
    let id: Option<String> = conn
        .query_row(
            "SELECT id FROM bot_work_items WHERE todo_id = ?1 AND user_id = ?2",
            params![todo_id, user_id],
            |r| r.get(0),
        )
        .optional()?;
    match id {
        Some(id) => find_item_by_id(conn, user_id, &id),
        None => Ok(None),
    }
}

/// The to-do the conversation in this terminal was started on, unless the Bot took it on
/// there already: what it takes on next is a task of its own.
pub fn first_in(conn: &Connection, user_id: &str, terminal_id: &str) -> rusqlite::Result<Option<String>> {
    let on: Option<Option<String>> = conn
        .query_row(
            "SELECT external_ref FROM agent_runs WHERE terminal_id = ?1 ORDER BY started_at DESC, rowid DESC LIMIT 1",
            params![terminal_id],
            |r| r.get(0),
        )
        .optional()?;
    let todo_id = match on.flatten().as_deref().and_then(checklist::local_todo_id) {
        Some(id) => id.to_string(),
        // Started on the Cloud task a to-do here is
        None => match on_cloud(conn, user_id, terminal_id)? {
            Some(id) => id,
            None => return Ok(None),
        },
    };
    let free: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM todos WHERE id = ?1 AND user_id = ?2)
            AND NOT EXISTS (SELECT 1 FROM bot_work_items i JOIN bot_item_cloud c ON c.item_id = i.id
                            WHERE i.todo_id = ?1 AND c.terminal_id = ?3)",
        params![todo_id, user_id, terminal_id],
        |r| r.get(0),
    )?;
    Ok(free.then_some(todo_id))
}

/// The to-do that is the Cloud task this terminal's conversation was started on. Not when a
/// Bot's item is that task already.
fn on_cloud(conn: &Connection, user_id: &str, terminal_id: &str) -> rusqlite::Result<Option<String>> {
    let Some(task_id) = super::task_ids::of_terminal(conn, terminal_id)?.and_then(|on| on.id) else {
        return Ok(None);
    };
    conn.query_row(
        "SELECT id FROM todos t WHERE t.cloud_id = ?1 AND t.user_id = ?2
            AND NOT EXISTS (SELECT 1 FROM bot_item_cloud c JOIN bot_work_items i ON i.id = c.item_id
                            WHERE COALESCE(c.task_id, c.on_id) = ?1 AND i.todo_id IS NULL AND i.user_id = ?2 AND i.closed_at IS NULL)",
        params![task_id, user_id],
        |r| r.get(0),
    )
    .optional()
}

#[derive(Default)]
pub struct Take<'a> {
    /// Which Bot, when the person gives it out; a Bot takes for itself.
    pub bot_id: Option<&'a str>,
    /// `planned` or `working`. A to-do that's in progress already stays so.
    pub status: Option<&'a str>,
    pub done_means: &'a str,
    /// The Bot wrote the to-do down itself just now: it's its own to close.
    pub own: bool,
    pub terminal: Option<&'a str>,
}

/// A Bot takes a to-do on: from now on its item is that to-do. One to-do has one Bot at a time.
pub fn take(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    todo_id: &str,
    how: &Take<'_>,
) -> Result<WorkItemRow, BotError> {
    let tx = WriteTx::begin(conn)?;
    let todo = super::todos::get_todo(conn, user_id, todo_id)?
        .ok_or_else(|| BotError::NotFound("task not found".into()))?;
    let bot_id = match actor {
        Actor::Bot(id) => Some(id.as_str()),
        _ => how.bot_id,
    };
    let had = item_of(conn, user_id, &todo.id)?;
    let item = match had {
        Some(item) if Some(item.bot_id.as_str()) == bot_id && is_open_status(&item.status) => item,
        Some(item) if is_open_status(&item.status) => {
            let who = get_bot(conn, user_id, &item.bot_id)?.map_or_else(|| "another Bot".into(), |b| format!("@{}", b.handle));
            return Err(BotError::Conflict(format!("{who} has this task ({}, {})", item.task_ref, item.status)));
        }
        Some(item) if Some(item.bot_id.as_str()) == bot_id => {
            let patch = ItemPatch { status: Some(how.status.unwrap_or("working")), ..Default::default() };
            update_item(conn, user_id, actor, &item.id, &patch)?
        }
        closed => {
            // Another Bot finished it, or gave it up: that item keeps its log, on its own
            if let Some(item) = closed {
                conn.execute("UPDATE bot_work_items SET todo_id = NULL WHERE id = ?1", params![item.id])?;
            }
            let begun = matches!(todo.status.as_str(), "in-progress" | "in-review");
            let new = NewItem {
                title: &clip(&clean_text(&todo.title, false), MAX_TITLE - 1),
                body: &clip(&clean_text(&todo.notes, true), MAX_BODY - 1),
                done_means: how.done_means,
                status: if begun { Some("working") } else { how.status },
            };
            let extra = ItemExtra { todo: Some(&todo), given: !how.own, ..Default::default() };
            create_item_with(conn, user_id, actor, bot_id, &new, &extra)?
        }
    };
    bind_to_cloud(conn, &todo)?;
    if let Some(terminal) = how.terminal {
        conn.execute(
            "INSERT INTO bot_item_cloud (item_id, terminal_id) VALUES (?1, ?2)
             ON CONFLICT(item_id) DO UPDATE SET terminal_id = excluded.terminal_id",
            params![item.id, terminal],
        )?;
    }
    tx.commit()?;
    find_item_by_id(conn, user_id, &item.id)?.ok_or_else(|| BotError::NotFound("item not found".into()))
}

/// Once a to-do is a task on Cloud, the item on it is that task there and not another.
pub fn bind_to_cloud(conn: &Connection, todo: &TodoInfo) -> rusqlite::Result<()> {
    let Some(cloud_id) = &todo.cloud_id else { return Ok(()) };
    let item: Option<String> = conn
        .query_row("SELECT id FROM bot_work_items WHERE todo_id = ?1", params![todo.id], |r| r.get(0))
        .optional()?;
    match (item, &todo.cloud_ref) {
        (Some(item), Some(number)) => {
            bot_item_cloud::bind(conn, &item, &OnTask { number: number.clone(), id: Some(cloud_id.clone()) }, None)
        }
        _ => Ok(()),
    }
}

/// The person (or a run's report, `Actor::System`) changed a to-do a Bot has: its item says
/// the same from now on. The Bot to wake, when there's something it has to know.
pub fn follow(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    before: &TodoInfo,
    after: &TodoInfo,
) -> Result<Option<String>, BotError> {
    let Some(item) = item_of(conn, user_id, &after.id)? else {
        return Ok(None);
    };
    let (title, body) = (
        clip(&clean_text(&after.title, false), MAX_TITLE - 1),
        clip(&clean_text(&after.notes, true), MAX_BODY - 1),
    );
    let to = if before.status == after.status { item.status.as_str() } else { item_status(&after.status, &item.status) };
    let moved = to != item.status;
    let note = match to {
        "done" => Some(DONE_THERE),
        "canceled" => Some(CANCELED_THERE),
        _ => None,
    };
    let patch = ItemPatch {
        title: (before.title != after.title).then_some(title.as_str()),
        body: (before.notes != after.notes).then_some(body.as_str()),
        status: moved.then_some(to),
        note: note.filter(|_| moved),
        ..Default::default()
    };
    let tx = WriteTx::begin(conn)?;
    let now = update_item(conn, user_id, actor, &item.id, &patch)?;
    let bot = tell_moved(conn, user_id, actor, &item.status, &now)?;
    tx.commit()?;
    Ok(bot)
}

/// The close notes of a task the person closed without saying why.
const DONE_THERE: &str = "在任务里标记为完成";
const CANCELED_THERE: &str = "在任务里取消";

/// The person moved a Bot's task: it's told what that means. The Bot to wake.
pub fn tell_moved(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    from: &str,
    item: &WorkItemRow,
) -> Result<Option<String>, BotError> {
    if item.status == from || !matches!(actor, Actor::Owner) {
        return Ok(None);
    }
    let said = match item.status.as_str() {
        "planned" => "改回未开始，先不用做",
        "review" => "移到待审核",
        "done" => "标记为完成",
        "canceled" => "取消，不用再做",
        _ => "改回进行中，请继续",
    };
    // Why, when it isn't only that they did
    let why = match item.close_note.as_str() {
        "" | DONE_THERE | CANCELED_THERE | "Marked done on the task" | "Canceled on the task" => String::new(),
        note => format!("：{}", clip(note, 800)),
    };
    let line = format!("[Offdesk] 用户在任务里把 {} {said}{why}", item.task_ref);
    queue_notice(conn, user_id, None, &item.bot_id, &item.id, &line)?;
    Ok(Some(item.bot_id.clone()))
}

/// The person wrote on a task a Bot is on: it reads it. The Bot to wake.
pub fn tell_said(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    item: &WorkItemRow,
    text: &str,
) -> Result<Option<String>, BotError> {
    if !matches!(actor, Actor::Owner) || !is_open_status(&item.status) {
        return Ok(None);
    }
    let line = format!("[Offdesk] 用户在 {} 里评论：{}", item.task_ref, clip(text.trim(), 800));
    queue_notice(conn, user_id, None, &item.bot_id, &item.id, &line)?;
    Ok(Some(item.bot_id.clone()))
}

/// Before the person deletes a to-do: the Bot that has it stops. Returns the Bot to wake.
pub fn let_go(conn: &Connection, user_id: &str, todo_id: &str) -> Result<Option<String>, BotError> {
    release(conn, user_id, todo_id, "任务被删除", |number| format!("[Offdesk] 用户删除了 {number}，不用再做"))
}

/// The person gives a to-do to a Bot; one that was on it stops. Returns that one, to wake it.
pub fn hand_to(conn: &Connection, user_id: &str, todo_id: &str, bot_id: &str) -> Result<Option<String>, BotError> {
    let bot = get_bot(conn, user_id, bot_id)?.ok_or_else(|| BotError::NotFound("bot not found".into()))?;
    let tx = WriteTx::begin(conn)?;
    let stopped = match item_of(conn, user_id, todo_id)? {
        Some(item) if item.bot_id != bot.id => release(conn, user_id, todo_id, &format!("改由 {} 来做", bot.name), |number| {
            format!("[Offdesk] 用户把 {number} 交给了 {}，不用再做", bot.name)
        })?,
        _ => None,
    };
    // It says it's under way once the Bot starts
    take(conn, user_id, &Actor::Owner, todo_id, &Take { bot_id: Some(&bot.id), status: Some("planned"), ..Default::default() })?;
    tx.commit()?;
    Ok(stopped)
}

fn release(
    conn: &Connection,
    user_id: &str,
    todo_id: &str,
    why: &str,
    notice: impl Fn(&str) -> String,
) -> Result<Option<String>, BotError> {
    let Some(item) = item_of(conn, user_id, todo_id)? else {
        return Ok(None);
    };
    let tx = WriteTx::begin(conn)?;
    tx.execute("UPDATE bot_work_items SET todo_id = NULL WHERE id = ?1", params![item.id])?;
    if !is_open_status(&item.status) {
        tx.commit()?;
        return Ok(None);
    }
    let patch = ItemPatch { status: Some("canceled"), note: Some(why), ..Default::default() };
    update_item(conn, user_id, &Actor::Owner, &item.id, &patch)?;
    queue_notice(conn, user_id, None, &item.bot_id, &item.id, &notice(&item.task_ref))?;
    tx.commit()?;
    Ok(Some(item.bot_id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bot_item_cloud::{acknowledge, pending, ItemAck};
    use crate::db::bot_work_items::{create_item, find_item, list_events, review_item, ReviewInput};
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, AdoptRequest};
    use crate::db::todos::{complete_todo, create_todo, delete_todo, get_todo, update_todo, NewTodo, TodoPatch};

    fn setup() -> (Connection, Actor, Actor) {
        let conn = test_conn();
        let bots = [("t1", "Ada"), ("t2", "Bo")].map(|(terminal, name)| {
            add_terminal(&conn, terminal, "m1");
            let req = AdoptRequest { terminal_id: terminal, name, role: None, handle: None, space_id: None, is_manager: false };
            Actor::Bot(adopt_terminal(&conn, "u1", &req).unwrap().id)
        });
        let [a, b] = bots;
        (conn, a, b)
    }

    fn todo(conn: &Connection, title: &str) -> TodoInfo {
        let new = NewTodo {
            title, notes: "Notes", due_date: None, priority: 0, tags: &[], project_group: "~", space_id: None,
            draft_id: None, source_terminal_id: None,
        };
        create_todo(conn, "u1", new).unwrap()
    }

    fn now(conn: &Connection, id: &str) -> TodoInfo {
        get_todo(conn, "u1", id).unwrap().unwrap()
    }

    fn set(conn: &Connection, actor: &Actor, key: &str, status: &str, note: Option<&str>) -> Result<WorkItemRow, BotError> {
        update_item(conn, "u1", actor, key, &ItemPatch { status: Some(status), note, waiting_on: Some("x"), ..Default::default() })
    }

    /// The person's change, as the routes make it.
    fn person(conn: &Connection, id: &str, status: &str) -> Option<String> {
        let before = now(conn, id);
        let after = update_todo(conn, "u1", id, TodoPatch { status: Some(status), ..Default::default() }).unwrap().unwrap();
        follow(conn, "u1", &Actor::Owner, &before, &after).unwrap()
    }

    #[test]
    fn one_count_numbers_everything() {
        let (conn, a, _) = setup();
        let first = todo(&conn, "One");
        let item = create_item(&conn, "u1", &a, None, &NewItem { title: "Two", body: "", done_means: "", status: None }).unwrap();
        let third = todo(&conn, "Three");
        let refs = [first.task_ref.unwrap(), item.task_ref, third.task_ref.unwrap()];
        assert_eq!(refs, ["ODK-1", "ODK-2", "ODK-3"]);
    }

    #[test]
    fn todos_from_before_get_numbers_and_keep_everything_else() {
        let (conn, a, _) = setup();
        let (one, two) = (todo(&conn, "One"), todo(&conn, "Two"));
        let item = create_item(&conn, "u1", &a, None, &NewItem { title: "Mine", body: "", done_means: "", status: None }).unwrap();
        crate::db::task_ids::drop_triggers(&conn).unwrap();
        drop_triggers(&conn).unwrap();
        conn.execute_batch(
            "DROP INDEX idx_bot_work_items_todo; DROP INDEX idx_todos_ref_seq;
             ALTER TABLE todos DROP COLUMN ref_seq; ALTER TABLE bot_work_items DROP COLUMN todo_id;
             UPDATE todos SET created_at = CASE title WHEN 'One' THEN 1 ELSE 2 END;",
        )
        .unwrap();
        for _ in 0..2 {
            crate::db::init_db(&conn).unwrap();
            assert_eq!(now(&conn, &one.id).task_ref.as_deref(), Some("ODK-4"));
            assert_eq!(now(&conn, &two.id).task_ref.as_deref(), Some("ODK-5"));
            assert_eq!(find_item(&conn, "u1", &item.id).unwrap().unwrap().task_ref, item.task_ref);
            assert_eq!((now(&conn, &one.id).notes, now(&conn, &one.id).version), (one.notes.clone(), one.version));
        }
    }

    #[test]
    fn a_taken_todo_and_its_item_are_one_task() {
        let (conn, a, b) = setup();
        let t = todo(&conn, "Fix [it]");
        let item = take(&conn, "u1", &a, &t.id, &Take { terminal: Some("t1"), ..Default::default() }).unwrap();
        assert_eq!((item.title.as_str(), item.body.as_str()), ("Fix [it]", "Notes"));
        assert_eq!(Some(item.task_ref.clone()), t.task_ref);
        assert_eq!(now(&conn, &t.id).item_id, Some(item.id.clone()));
        assert_eq!(now(&conn, &t.id).status, "in-progress");
        // Found by any of its names
        for key in [&t.id, &item.id, &item.task_ref] {
            assert_eq!(find_item(&conn, "u1", key).unwrap().unwrap().id, item.id);
        }
        // Again is the same one; nobody else gets it meanwhile
        assert_eq!(take(&conn, "u1", &a, &t.id, &Take::default()).unwrap().id, item.id);
        let taken = take(&conn, "u1", &b, &t.id, &Take::default()).unwrap_err();
        assert!(matches!(&taken, BotError::Conflict(m) if m.contains("@ada")), "{taken:?}");

        set(&conn, &a, &item.id, "waiting", None).unwrap();
        assert_eq!(now(&conn, &t.id).status, "in-progress");
        // The person's work goes back to the person
        assert!(matches!(set(&conn, &a, &item.id, "done", Some("did it")), Err(BotError::Forbidden(_))));
        review_item(&conn, "u1", &a, &item.id, &ReviewInput { note: Some("did it"), ..Default::default() }).unwrap();
        assert_eq!(now(&conn, &t.id).status, "in-review");
        set(&conn, &Actor::Owner, &item.id, "done", Some("ok")).unwrap();
        let done = now(&conn, &t.id);
        assert_eq!(done.status, "done");
        assert!(done.completed_at.is_some());
    }

    #[test]
    fn what_the_person_does_reaches_the_bot_once() {
        let (conn, a, _) = setup();
        let t = todo(&conn, "Fix it");
        let item = take(&conn, "u1", &a, &t.id, &Take::default()).unwrap();
        let notices = || -> i64 { conn.query_row("SELECT COUNT(*) FROM bot_messages WHERE kind = 'notice'", [], |r| r.get(0)).unwrap() };
        let status = || find_item(&conn, "u1", &item.id).unwrap().unwrap().status;
        assert_eq!(person(&conn, &t.id, "in-progress"), None);
        assert_eq!((status().as_str(), notices()), ("working", 0));
        assert_eq!(person(&conn, &t.id, "canceled"), Some(item.bot_id.clone()));
        assert_eq!((status().as_str(), notices()), ("canceled", 1));
        assert!(now(&conn, &t.id).canceled_at.is_some());
        // The Bot can't undo that; the person can
        assert!(take(&conn, "u1", &a, &t.id, &Take::default()).is_err());
        person(&conn, &t.id, "in-progress");
        assert_eq!((status().as_str(), notices()), ("working", 2));

        let before = now(&conn, &t.id);
        let done = complete_todo(&conn, "u1", &t.id).unwrap().unwrap();
        follow(&conn, "u1", &Actor::Owner, &before, &done).unwrap();
        assert_eq!(status(), "done");
        assert_eq!(now(&conn, &t.id).status, "done");

        let retitled = update_todo(&conn, "u1", &t.id, TodoPatch { title: Some("Fix that"), ..Default::default() }).unwrap().unwrap();
        follow(&conn, "u1", &Actor::Owner, &done, &retitled).unwrap();
        assert_eq!(find_item(&conn, "u1", &item.id).unwrap().unwrap().title, "Fix that");
    }

    #[test]
    fn deleting_a_todo_stops_its_bot() {
        let (conn, a, _) = setup();
        let t = todo(&conn, "Fix it");
        let item = take(&conn, "u1", &a, &t.id, &Take::default()).unwrap();
        assert_eq!(let_go(&conn, "u1", &t.id).unwrap(), Some(item.bot_id));
        assert!(delete_todo(&conn, "u1", &t.id).unwrap());
        let left = find_item(&conn, "u1", &item.id).unwrap().unwrap();
        assert_eq!((left.status.as_str(), left.todo_id), ("canceled", None));
    }

    #[test]
    fn the_person_can_give_it_to_another_bot() {
        let (conn, a, b) = setup();
        let (Actor::Bot(first), Actor::Bot(second)) = (&a, &b) else { unreachable!() };
        let t = todo(&conn, "Fix it");
        assert_eq!(hand_to(&conn, "u1", &t.id, first).unwrap(), None);
        let item = item_of(&conn, "u1", &t.id).unwrap().unwrap();
        // The same one again changes nothing
        assert_eq!(hand_to(&conn, "u1", &t.id, first).unwrap(), None);
        assert_eq!(item_of(&conn, "u1", &t.id).unwrap().unwrap().id, item.id);

        assert_eq!(hand_to(&conn, "u1", &t.id, second).unwrap().as_ref(), Some(first));
        let old = find_item_by_id(&conn, "u1", &item.id).unwrap().unwrap();
        assert_eq!((old.status.as_str(), old.todo_id), ("canceled", None));
        assert_eq!(&item_of(&conn, "u1", &t.id).unwrap().unwrap().bot_id, second);
        assert_eq!(now(&conn, &t.id).status, t.status);
        assert!(hand_to(&conn, "u1", &t.id, "nobody").is_err());
        assert!(hand_to(&conn, "u2", &t.id, second).is_err());
    }

    #[test]
    fn what_the_person_says_on_it_reaches_the_bot() {
        let (conn, a, _) = setup();
        let item = create_item(&conn, "u1", &a, None, &NewItem { title: "Mine", body: "", done_means: "", status: None }).unwrap();
        let said = |who: &Actor| tell_said(&conn, "u1", who, &item, "use the new logo").unwrap();
        assert_eq!(said(&a), None);
        assert_eq!(said(&Actor::Owner).as_ref(), Some(&item.bot_id));
        let text: String = conn.query_row("SELECT text FROM bot_messages WHERE kind = 'notice'", [], |r| r.get(0)).unwrap();
        assert_eq!(text, "[Offdesk] 用户在 ODK-1 里评论：use the new logo");

        let closed = set(&conn, &Actor::Owner, &item.id, "canceled", Some("no")).unwrap();
        assert_eq!(tell_moved(&conn, "u1", &Actor::Owner, &item.status, &closed).unwrap().as_ref(), Some(&item.bot_id));
        let texts: Vec<String> = conn.prepare("SELECT text FROM bot_messages WHERE text LIKE '%取消%'").unwrap()
            .query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
        assert_eq!(texts, ["[Offdesk] 用户在任务里把 ODK-1 取消，不用再做：no"]);
        assert_eq!(tell_said(&conn, "u1", &Actor::Owner, &closed, "why").unwrap(), None);
    }

    #[test]
    fn another_bot_can_do_it_over() {
        let (conn, a, b) = setup();
        let t = todo(&conn, "Fix it");
        let own = take(&conn, "u1", &a, &t.id, &Take { own: true, ..Default::default() }).unwrap();
        // Its own to-do it may close itself
        set(&conn, &a, &own.id, "done", Some("did it")).unwrap();
        let over = take(&conn, "u1", &b, &t.id, &Take::default()).unwrap();
        assert_ne!(over.id, own.id);
        assert_eq!(now(&conn, &t.id).status, "in-progress");
        let old = find_item(&conn, "u1", &own.id).unwrap().unwrap();
        assert_eq!((old.status.as_str(), old.todo_id), ("done", None));
    }

    #[test]
    fn the_first_thing_taken_on_in_its_conversation_is_the_todo() {
        let (conn, a, _) = setup();
        let t = todo(&conn, "Fix it");
        assert_eq!(first_in(&conn, "u1", "t1").unwrap(), None);
        conn.execute(
            "INSERT INTO agent_runs (id, machine_id, terminal_id, agent, status, started_at, updated_at, external_ref)
             VALUES ('r', 'm1', 't1', 'claude', 'working', 1, 1, ?1)",
            [format!("todo:{}", t.id)],
        )
        .unwrap();
        assert_eq!(first_in(&conn, "u2", "t1").unwrap(), None);
        assert_eq!(first_in(&conn, "u1", "t1").unwrap(), Some(t.id.clone()));
        take(&conn, "u1", &a, &t.id, &Take { terminal: Some("t1"), ..Default::default() }).unwrap();
        assert_eq!(first_in(&conn, "u1", "t1").unwrap(), None);
    }

    #[test]
    fn with_cloud_it_is_the_todos_task_there() {
        let (conn, a, _) = setup();
        let t = todo(&conn, "Fix it");
        let item = take(&conn, "u1", &a, &t.id, &Take::default()).unwrap();
        let sent = || pending(&conn, "u1", crate::db::now_ms(), 0, |_| true).unwrap();
        // Not a second task there while the to-do isn't one yet
        assert!(sent().is_empty());
        let patch = TodoPatch { cloud_id: Some(Some("cloud-1")), cloud_ref: Some(Some("APP-4")), ..Default::default() };
        assert_eq!(update_todo(&conn, "u1", &t.id, patch).unwrap().unwrap().task_ref.as_deref(), Some("APP-4"));
        let out = sent();
        assert_eq!((out.len(), &out[0]["on"], &out[0]["on_id"]), (1, &"APP-4".into(), &"cloud-1".into()));
        assert_eq!(find_item(&conn, "u1", "APP-4").unwrap().unwrap().id, item.id);
        let seq = list_events(&conn, &item.id).unwrap().last().unwrap().seq;
        let ack = ItemAck { id: item.id, seq: Some(seq), task_id: Some("cloud-1".into()), task_ref: Some("APP-4".into()), gone: false, error: None };
        acknowledge(&conn, "u1", &ack, 1).unwrap();
        assert!(sent().is_empty());
    }
}
