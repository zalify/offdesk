//! The tasks behind the numbers this hub stores (ODK-285). A number (`OFF-187`) is what people
//! read: its key can be renamed, a moved task gets another one, and two organizations can both
//! have an `APP-7`. The id is the task. So every row that says which task it is about keeps the
//! task's id (`task_id`, `on_id`) next to the number.
//!
//! Triggers do it, so no code that writes a number can forget to: the id comes from the Bots'
//! own items and the person's to-dos, else from `task_refs`, what Cloud said a number means (`learn`). Numbers neither
//! knows are asked about over the bridge (`unresolved`, bridge/task_refs.rs). Nothing is ever
//! guessed: a number that names no task, or two, keeps its row as it was, without an id.
//!
//! Everything here is added next to what was there; a hub from before it still runs on it.

use std::collections::BTreeSet;

use offdesk_protocol::LocalTaskRef;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;

/// How long a number Cloud couldn't place waits before it's asked about again.
const ASK_AGAIN_MS: i64 = 24 * 60 * 60_000;
/// Refs in one question; a server takes up to 200.
const MAX_ASKED: usize = 100;

/// A column that holds a task's number, the one for its id, and whose row it is.
struct Place {
    table: &'static str,
    number: &'static str,
    id: &'static str,
    /// SQL for the row's user, where `{row}` is the row.
    user: &'static str,
}

const PLACES: [Place; 5] = [
    Place {
        table: "agent_runs",
        number: "external_ref",
        id: "task_id",
        user: "(SELECT m.user_id FROM machines m WHERE m.id = {row}.machine_id)",
    },
    Place {
        table: "terminal_bot_sessions",
        number: "task_ref",
        id: "task_id",
        user: "(SELECT b.user_id FROM terminal_bots b WHERE b.id = {row}.bot_id)",
    },
    Place { table: "bot_messages", number: "task_ref", id: "task_id", user: "{row}.user_id" },
    Place { table: "bot_consult_logs", number: "task_ref", id: "task_id", user: "{row}.user_id" },
    Place {
        table: "bot_item_cloud",
        number: "on_ref",
        id: "on_id",
        user: "(SELECT w.user_id FROM bot_work_items w WHERE w.id = {row}.item_id)",
    },
];

impl Place {
    fn user_of(&self, row: &str) -> String {
        self.user.replace("{row}", row)
    }

    /// SQL for the id of the task that `row`'s number names, NULL when that isn't known.
    fn id_of(&self, row: &str) -> String {
        let user = self.user_of(row);
        let number = format!("UPPER(TRIM({row}.{}))", self.number);
        format!(
            "COALESCE(
                (SELECT c.task_id FROM bot_item_cloud c JOIN bot_work_items i ON i.id = c.item_id
                  WHERE c.task_ref = {number} AND c.task_id IS NOT NULL AND i.user_id = {user} LIMIT 1),
                (SELECT COALESCE(c.task_id, CASE WHEN c.on_ref IS NULL THEN i.id END)
                   FROM bot_work_items i LEFT JOIN bot_item_cloud c ON c.item_id = i.id
                  WHERE {number} = 'ODK-' || i.ref_seq AND i.user_id = {user} LIMIT 1),
                (SELECT COALESCE(d.cloud_id, d.id) FROM todos d
                  WHERE {number} = 'ODK-' || d.ref_seq AND d.user_id = {user} LIMIT 1),
                (SELECT t.task_id FROM task_refs t WHERE t.ref = {number} AND t.user_id = {user}))"
        )
    }
}

/// SQLite refuses to drop or rename a column a trigger uses, so they're away while the other
/// tables are brought up to date (`init_db`); `init_schema` puts them back.
pub fn drop_triggers(conn: &Connection) -> rusqlite::Result<()> {
    for Place { table, id, .. } in &PLACES {
        conn.execute_batch(&format!(
            "DROP TRIGGER IF EXISTS trg_{table}_{id}_ai; DROP TRIGGER IF EXISTS trg_{table}_{id}_au;"
        ))?;
    }
    Ok(())
}

/// Runs in one transaction: either all of it is there afterwards, or none.
pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    let tx = conn.unchecked_transaction()?;
    drop_triggers(&tx)?;
    tx.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS task_refs (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            ref TEXT NOT NULL,             -- upper case
            task_id TEXT,                  -- NULL: `problem` says why
            list_id TEXT,                  -- the task's team; NULL for the person's own list
            problem TEXT,                  -- 'missing' (names no task of theirs) or 'ambiguous' (two)
            checked_at INTEGER NOT NULL,
            PRIMARY KEY (user_id, ref)
        );
        ",
    )?;
    for place in &PLACES {
        let Place { table, number, id, .. } = place;
        if !super::column_exists(&tx, table, id)? {
            tx.execute(&format!("ALTER TABLE {table} ADD COLUMN {id} TEXT"), [])?;
        }
        tx.execute_batch(&format!(
            "CREATE INDEX IF NOT EXISTS idx_{table}_{id} ON {table}({id}) WHERE {id} IS NOT NULL;
             CREATE TRIGGER trg_{table}_{id}_ai AFTER INSERT ON {table}
             WHEN NEW.{number} IS NOT NULL AND NEW.{id} IS NULL
             BEGIN
                UPDATE {table} SET {id} = {found} WHERE rowid = NEW.rowid;
             END;
             CREATE TRIGGER trg_{table}_{id}_au AFTER UPDATE OF {number} ON {table}
             WHEN NEW.{number} IS NOT OLD.{number}
             BEGIN
                UPDATE {table} SET {id} = {found} WHERE rowid = NEW.rowid;
             END;",
            found = place.id_of("NEW"),
        ))?;
    }
    fill(&tx)?;
    tx.commit()
}

/// Gives the rows without an id theirs, where it's known by now. An id that's there stays.
pub fn fill(conn: &Connection) -> rusqlite::Result<usize> {
    let mut filled = 0;
    for place in &PLACES {
        let Place { table, number, id, .. } = place;
        let found = place.id_of(table);
        filled += conn.execute(
            &format!("UPDATE {table} SET {id} = {found} WHERE {id} IS NULL AND {number} IS NOT NULL AND {found} IS NOT NULL"),
            [],
        )?;
    }
    Ok(filled)
}

fn is_problem(problem: &str) -> bool {
    matches!(problem, "missing" | "ambiguous")
}

/// The number names this task: said by Cloud, or by an app that has the task open.
pub fn learn(conn: &Connection, user_id: &str, number: &str, task_id: &str, now: i64) -> rusqlite::Result<()> {
    keep(conn, user_id, &Meaning { number: number.into(), task_id: Some(task_id.into()), list_id: None, problem: None }, now)
}

/// What Cloud says a number means (`refs`).
#[derive(Debug, Clone, Deserialize)]
pub struct Meaning {
    #[serde(rename = "ref")]
    pub number: String,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub list_id: Option<String>,
    #[serde(default, rename = "error")]
    pub problem: Option<String>,
}

fn keep(conn: &Connection, user_id: &str, said: &Meaning, now: i64) -> rusqlite::Result<()> {
    let Some((prefix, seq)) = LocalTaskRef::parse_ref(&said.number.to_ascii_uppercase()) else {
        return Ok(());
    };
    let number = LocalTaskRef::format_ref(&prefix, seq);
    let task_id = said.task_id.as_deref().map(str::trim).filter(|id| !id.is_empty() && id.len() <= 64);
    let problem = said.problem.as_deref().filter(|p| is_problem(p));
    if task_id.is_none() && problem.is_none() {
        return Ok(());
    }
    // A number that stops naming a task (it was deleted) named it all the same
    conn.execute(
        "INSERT INTO task_refs (user_id, ref, task_id, list_id, problem, checked_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(user_id, ref) DO UPDATE SET
            task_id = COALESCE(excluded.task_id, task_id), list_id = COALESCE(excluded.list_id, list_id),
            problem = CASE WHEN COALESCE(excluded.task_id, task_id) IS NULL THEN excluded.problem END,
            checked_at = excluded.checked_at",
        params![user_id, number, task_id, said.list_id, if task_id.is_some() { None } else { problem }, now],
    )?;
    Ok(())
}

/// Keeps Cloud's answer and gives the rows with those numbers their ids. How many got one.
pub fn answered(conn: &Connection, user_id: &str, said: &[Meaning], now: i64) -> rusqlite::Result<usize> {
    let tx = conn.unchecked_transaction()?;
    for meaning in said {
        keep(&tx, user_id, meaning, now)?;
    }
    let filled = fill(&tx)?;
    tx.commit()?;
    Ok(filled)
}

/// Numbers in this person's rows whose task isn't known, to ask Cloud about. Not those of
/// conversations here (`local_task_refs`), which no task has.
pub fn unresolved(conn: &Connection, user_id: &str, now: i64) -> rusqlite::Result<Vec<String>> {
    let mut asked = BTreeSet::new();
    let mut known = conn.prepare(
        "SELECT EXISTS (SELECT 1 FROM local_task_refs WHERE local_ref = ?2)
             OR EXISTS (SELECT 1 FROM task_refs WHERE user_id = ?1 AND ref = ?2 AND (task_id IS NOT NULL OR checked_at > ?3))",
    )?;
    for place in &PLACES {
        let Place { table, number, id, .. } = place;
        let mut stmt = conn.prepare(&format!(
            "SELECT DISTINCT UPPER(TRIM(x.{number})) FROM {table} x WHERE x.{id} IS NULL AND x.{number} IS NOT NULL AND {} = ?1",
            place.user_of("x")
        ))?;
        for found in stmt.query_map(params![user_id], |r| r.get::<_, String>(0))? {
            let found = found?;
            if LocalTaskRef::parse_ref(&found).is_some()
                && !known.query_row(params![user_id, found, now - ASK_AGAIN_MS], |r| r.get::<_, bool>(0))?
            {
                asked.insert(found);
            }
        }
    }
    Ok(asked.into_iter().take(MAX_ASKED).collect())
}

/// The task a conversation is on: the number and, where known, the id.
#[derive(Debug, Clone, PartialEq)]
pub struct OnTask {
    pub number: String,
    pub id: Option<String>,
}

/// The task the latest run in this terminal was started on.
pub fn of_terminal(conn: &Connection, terminal_id: &str) -> rusqlite::Result<Option<OnTask>> {
    let on: Option<(Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT external_ref, task_id FROM agent_runs WHERE terminal_id = ?1 ORDER BY started_at DESC, rowid DESC LIMIT 1",
            params![terminal_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    Ok(on.and_then(|(number, id)| {
        let (prefix, seq) = LocalTaskRef::parse_ref(&number?)?;
        Some(OnTask { number: LocalTaskRef::format_ref(&prefix, seq), id })
    }))
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;
    use crate::db::bot_item_cloud::{acknowledge, bind, first_on_task, FirstOn, ItemAck};
    use crate::db::bot_task_chats::conversation_on;
    use crate::db::bot_work_items::{create_item, find_item, find_item_by_id, NewItem};
    use crate::db::terminal_bots::{adopt_terminal, attach_session, list_sessions_by_bot, Actor, AdoptRequest, TerminalBotRow};
    use crate::db::{init_db, machines, terminal_sessions, users};

    fn setup() -> (Connection, TerminalBotRow) {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        for (user, machine) in [("u1", "m1"), ("u2", "m2")] {
            users::create_user(&conn, user, "test", user, user, None, "admin").unwrap();
            machines::ensure_machine_for_user(&conn, machine, user, machine, Some("linux"), Some("/home/a")).unwrap();
        }
        for terminal in ["t1", "t2", "t3"] {
            terminal_sessions::insert(&conn, terminal, "m1", "t", "/w", 80, 24).unwrap();
        }
        let adopt = AdoptRequest { terminal_id: "t1", name: "Odk", role: None, handle: None, space_id: None, is_manager: false };
        let bot = adopt_terminal(&conn, "u1", &adopt).unwrap();
        (conn, bot)
    }

    fn run(conn: &Connection, id: &str, machine: &str, terminal: &str, number: Option<&str>) {
        conn.execute(
            "INSERT INTO agent_runs (id, machine_id, terminal_id, agent, status, started_at, updated_at, external_ref)
             VALUES (?1, ?2, ?3, 'claude', 'working', 1, 1, ?4)",
            params![id, machine, terminal, number],
        )
        .unwrap();
    }

    fn id_of(conn: &Connection, run: &str) -> Option<String> {
        conn.query_row("SELECT task_id FROM agent_runs WHERE id = ?1", [run], |r| r.get(0)).unwrap()
    }

    fn item(conn: &Connection, bot: &TerminalBotRow, title: &str) -> String {
        let new = NewItem { title, body: "", done_means: "", status: None };
        create_item(conn, "u1", &Actor::Bot(bot.id.clone()), None, &new).unwrap().id
    }

    fn said(value: serde_json::Value) -> Vec<Meaning> {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn rows_from_before_get_ids_and_keep_everything_else() {
        let (conn, bot) = setup();
        let (mine, given) = (item(&conn, &bot, "mine"), item(&conn, &bot, "given"));
        let ack = ItemAck { id: given.clone(), seq: Some(1), task_id: Some("task-7".into()), task_ref: Some("APP-7".into()), gone: false, error: None };
        acknowledge(&conn, "u1", &ack, 1).unwrap();
        // As a hub from before this has them: no ids, no triggers
        drop_triggers(&conn).unwrap();
        for place in &PLACES {
            let Place { table, id, .. } = place;
            conn.execute_batch(&format!(
                "DROP INDEX idx_{table}_{id}; ALTER TABLE {table} DROP COLUMN {id};"
            ))
            .unwrap();
        }
        conn.execute_batch("DROP TABLE task_refs;").unwrap();
        for (id, number) in [("own", Some("ODK-1")), ("on", Some("app-7")), ("unknown", Some("OLD-3")), ("todo", Some("todo:x")), ("none", None)] {
            run(&conn, id, "m1", "t1", number);
        }
        let before: Vec<(String, Option<String>)> = conn
            .prepare("SELECT id, external_ref FROM agent_runs ORDER BY id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();

        for _ in 0..2 {
            init_schema(&conn).unwrap();
            assert_eq!(id_of(&conn, "own"), Some(mine.clone()));
            assert_eq!(id_of(&conn, "on").as_deref(), Some("task-7"));
            for other in ["unknown", "todo", "none"] {
                assert_eq!(id_of(&conn, other), None, "{other}");
            }
        }
        let after: Vec<(String, Option<String>)> = conn
            .prepare("SELECT id, external_ref FROM agent_runs ORDER BY id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(before, after);
        assert_eq!(unresolved(&conn, "u1", 1).unwrap(), ["OLD-3"]);
    }

    #[test]
    fn what_cloud_cannot_place_stays_without_an_id_and_is_asked_again_a_day_later() {
        let (conn, _bot) = setup();
        for (id, number) in [("a", "OLD-3"), ("b", "APP-1"), ("c", "GONE-9")] {
            run(&conn, id, "m1", "t1", Some(number));
        }
        run(&conn, "theirs", "m2", "t9", Some("OLD-3"));
        assert_eq!(unresolved(&conn, "u1", 1).unwrap(), ["APP-1", "GONE-9", "OLD-3"]);
        let filled = answered(
            &conn,
            "u1",
            &said(serde_json::json!([
                { "ref": "OLD-3", "task_id": "task-3", "list_id": null }, { "ref": "APP-1", "error": "ambiguous" },
                { "ref": "GONE-9", "error": "missing" }, { "ref": "not a number", "task_id": "x" }, { "ref": "ODD-1", "error": "?" }
            ])),
            1_000,
        )
        .unwrap();
        assert_eq!(filled, 1);
        assert_eq!((id_of(&conn, "a").as_deref(), id_of(&conn, "b"), id_of(&conn, "c")), (Some("task-3"), None, None));
        assert_eq!(id_of(&conn, "theirs"), None, "another person's OLD-3 is another task");
        assert_eq!(unresolved(&conn, "u2", 1).unwrap(), ["OLD-3"]);
        assert!(unresolved(&conn, "u1", 2_000).unwrap().is_empty());
        assert_eq!(unresolved(&conn, "u1", 1_001 + ASK_AGAIN_MS).unwrap(), ["APP-1", "GONE-9"]);
        // Deleted since: it named that task all the same
        answered(&conn, "u1", &said(serde_json::json!([{ "ref": "OLD-3", "error": "missing" }])), 3_000).unwrap();
        run(&conn, "later", "m1", "t1", Some("old-3"));
        assert_eq!(id_of(&conn, "later").as_deref(), Some("task-3"));
    }

    #[test]
    fn a_row_follows_its_own_number_and_keeps_the_id_it_got() {
        let (conn, _bot) = setup();
        learn(&conn, "u1", "APP-7", "task-7", 1).unwrap();
        run(&conn, "r", "m1", "t1", Some("APP-7"));
        assert_eq!(id_of(&conn, "r").as_deref(), Some("task-7"));
        // The number is another task's by now: this row's work was on the first
        learn(&conn, "u1", "APP-7", "task-8", 2).unwrap();
        fill(&conn).unwrap();
        assert_eq!(id_of(&conn, "r").as_deref(), Some("task-7"));
        conn.execute("UPDATE agent_runs SET external_ref = NULL WHERE id = 'r'", []).unwrap();
        assert_eq!(id_of(&conn, "r"), None);
        conn.execute("UPDATE agent_runs SET external_ref = 'APP-7' WHERE id = 'r'", []).unwrap();
        assert_eq!(id_of(&conn, "r").as_deref(), Some("task-8"));
    }

    #[test]
    fn a_renamed_number_finds_the_conversation_and_a_reused_one_does_not() {
        let (conn, bot) = setup();
        learn(&conn, "u1", "OLD-7", "task-7", 1).unwrap();
        run(&conn, "r", "m1", "t2", Some("OLD-7"));
        attach_session(&conn, "u1", &bot.id, "t2", Some("OLD-7")).unwrap();
        let on = |number: &str, id: Option<&str>| {
            let task = OnTask { number: number.into(), id: id.map(Into::into) };
            conversation_on(&conn, &bot, &task, &HashSet::new()).unwrap()
        };
        assert_eq!(on("NEW-7", Some("task-7")).as_deref(), Some("t2"));
        assert_eq!(on("OLD-7", Some("task-99")), None, "another task has that number now");
        assert_eq!(on("old-7", None).as_deref(), Some("t2"), "a server that says no id");

        // Its item is the one task, found from a conversation that knows it by the new number
        let id = item(&conn, &bot, "cart");
        let task = of_terminal(&conn, "t2").unwrap().unwrap();
        assert_eq!(first_on_task(&conn, "u1", &bot.id, "t2").unwrap(), FirstOn::Is(task.clone()));
        bind(&conn, &id, &task, Some("t2")).unwrap();
        assert_eq!(find_item_by_id(&conn, "u1", "task-7").unwrap().unwrap().id, id);
        learn(&conn, "u1", "NEW-7", "task-7", 2).unwrap();
        run(&conn, "r2", "m1", "t3", Some("NEW-7"));
        assert!(matches!(first_on_task(&conn, "u1", &bot.id, "t3").unwrap(), FirstOn::Has(found) if found.id == id));
    }

    #[test]
    fn a_conversation_shows_the_number_its_task_has_now() {
        let (conn, bot) = setup();
        let id = item(&conn, &bot, "cart");
        attach_session(&conn, "u1", &bot.id, "t2", Some("ODK-1")).unwrap();
        let shown = || {
            let links = list_sessions_by_bot(&conn, "u1").unwrap().remove(&bot.id).unwrap();
            let link = links.into_iter().find(|link| link.terminal_id == "t2").unwrap();
            (link.task_ref.unwrap(), link.task_id.unwrap())
        };
        assert_eq!(shown(), ("ODK-1".into(), id.clone()));
        let ack = ItemAck { id: id.clone(), seq: Some(1), task_id: Some(id.clone()), task_ref: Some("ME-130".into()), gone: false, error: None };
        acknowledge(&conn, "u1", &ack, 1).unwrap();
        assert_eq!(shown(), ("ME-130".into(), id.clone()));
        for name in ["ODK-1", "me-130", &id] {
            assert_eq!(find_item(&conn, "u1", name).unwrap().unwrap().id, id, "{name}");
        }
    }
}
