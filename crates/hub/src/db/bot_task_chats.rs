//! Which of a Bot's conversations a Cloud task's work is in (OFF-227), so that a comment on the
//! task goes there instead of opening another.

use std::collections::HashSet;

use rusqlite::{params, Connection};

use super::bot_messages::NEW_CHAT;
use super::bot_work_items::{find_item, find_item_by_id, is_open_status};
use super::task_ids::OnTask;
use super::terminal_bots::{terminal_belongs_to_bot, TerminalBotRow};

/// The conversation is open, and its agent is running, hibernated or, having handed its work
/// over, still there (`waiting`, `MachineManager::agents_waiting`).
fn goes_on(conn: &Connection, terminal_id: &str, waiting: &HashSet<String>) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM terminal_sessions ts WHERE ts.id = ?1 AND ts.destroyed_at IS NULL AND (
            ?2 OR ts.hibernated_at IS NOT NULL
            OR EXISTS (SELECT 1 FROM terminal_bots b WHERE b.terminal_id = ts.id AND b.archived_at IS NULL AND b.sleep_state != 'active')
            OR EXISTS (SELECT 1 FROM agent_runs r WHERE r.terminal_id = ts.id AND r.ended_at IS NULL)))",
        params![terminal_id, waiting.contains(terminal_id)],
        |r| r.get(0),
    )
}

/// The Bot's conversation on this task that still goes on: the newest started on it (by the
/// task's id where both sides have it, else by its number),
/// or, when the task is one of its open work items, the one it works on that in.
pub fn conversation_on(
    conn: &Connection,
    bot: &TerminalBotRow,
    task: &OnTask,
    waiting: &HashSet<String>,
) -> rusqlite::Result<Option<String>> {
    let task_ref = task.number.trim();
    let mut stmt = conn.prepare(
        "SELECT ts.id FROM terminal_sessions ts
         LEFT JOIN terminal_bot_sessions s ON s.terminal_id = ts.id AND s.bot_id = ?1
         LEFT JOIN agent_runs r ON r.id = (SELECT id FROM agent_runs WHERE terminal_id = ts.id ORDER BY started_at DESC, rowid DESC LIMIT 1)
         WHERE (ts.id = ?2 OR s.bot_id IS NOT NULL) AND ts.destroyed_at IS NULL
           AND CASE WHEN r.external_ref IS NOT NULL
                THEN CASE WHEN r.task_id IS NOT NULL AND ?4 IS NOT NULL THEN r.task_id = ?4 ELSE r.external_ref = ?3 COLLATE NOCASE END
                ELSE CASE WHEN s.task_id IS NOT NULL AND ?4 IS NOT NULL THEN s.task_id = ?4 ELSE s.task_ref = ?3 COLLATE NOCASE END END
         ORDER BY ts.created_at DESC, ts.rowid DESC",
    )?;
    let started = stmt
        .query_map(params![bot.id, bot.terminal_id, task_ref, task.id], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for terminal_id in started {
        if goes_on(conn, &terminal_id, waiting)? {
            return Ok(Some(terminal_id));
        }
    }
    let item = match &task.id {
        Some(id) => find_item_by_id(conn, &bot.user_id, id)?,
        None => find_item(conn, &bot.user_id, task_ref)?.filter(|item| item.task_ref.eq_ignore_ascii_case(task_ref)),
    };
    let item = item.filter(|item| {
        item.bot_id == bot.id && is_open_status(&item.status) && item.status != "planned"
    });
    let Some(item) = item else { return Ok(None) };
    // Where it last touched the item, else where it was handed over, else its main one (as
    // the review flow's notices go)
    let mut stmt = conn.prepare(
        "SELECT terminal_id FROM (
            SELECT terminal_id, 0 AS rank, linked_at AS at FROM bot_item_terminals WHERE item_id = ?1
            UNION ALL
            SELECT chat, 1, created_at FROM bot_messages
             WHERE item_id = ?1 AND to_bot_id = ?2 AND kind = 'handoff' AND chat IS NOT NULL AND chat != ?3
         ) ORDER BY rank, at DESC",
    )?;
    let places = stmt
        .query_map(params![item.id, bot.id, NEW_CHAT], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for terminal_id in places.iter().chain([&bot.terminal_id]) {
        if terminal_belongs_to_bot(conn, bot, terminal_id)? && goes_on(conn, terminal_id, waiting)? {
            return Ok(Some(terminal_id.clone()));
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use offdesk_protocol::{AgentRunStatus, RunAgent};

    use super::*;
    use crate::db::bot_item_progress::link_terminal;
    use crate::db::bot_work_items::{create_item, update_item, ItemPatch, NewItem};
    use crate::db::terminal_bots::{adopt_terminal, attach_session, Actor, AdoptRequest};
    use crate::db::{agent_runs, terminal_sessions};

    fn on_number(number: &str) -> OnTask {
        OnTask { number: number.into(), id: None }
    }

    fn setup() -> (Connection, TerminalBotRow) {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "u1", "test", "u1", "u1", None, "admin").unwrap();
        crate::db::machines::ensure_machine_for_user(&conn, "m1", "u1", "m1", Some("linux"), Some("/home/a")).unwrap();
        terminal_sessions::insert(&conn, "main", "m1", "t", "/w", 80, 24).unwrap();
        let adopt = AdoptRequest { terminal_id: "main", name: "Odk", role: None, handle: None, space_id: None, is_manager: false };
        let bot = adopt_terminal(&conn, "u1", &adopt).unwrap();
        (conn, bot)
    }

    fn work(conn: &Connection, terminal: &str, on: Option<&str>) -> String {
        let run = agent_runs::insert(conn, "m1", terminal, RunAgent::Claude, "/w", AgentRunStatus::Working).unwrap();
        agent_runs::set_origin(conn, &run.id, None, on).unwrap();
        run.id
    }

    #[test]
    fn a_task_is_worked_on_in_the_conversation_started_on_it_while_that_goes_on() {
        let (conn, bot) = setup();
        let on = |task: &str| conversation_on(&conn, &bot, &on_number(task), &HashSet::new()).unwrap();
        work(&conn, "main", None);
        terminal_sessions::insert(&conn, "c1", "m1", "t", "/w", 80, 24).unwrap();
        assert_eq!(on("APP-7"), None);
        let run = work(&conn, "c1", Some("APP-7"));
        assert_eq!(on("APP-7"), None, "not the Bot's");
        attach_session(&conn, "u1", &bot.id, "c1", Some("APP-7")).unwrap();
        assert_eq!((on("app-7"), on("APP-70")), (Some("c1".into()), None));
        // Its agent ended: a shell is left. Hibernated, it wakes up again
        agent_runs::set_status(&conn, &run, AgentRunStatus::Done).unwrap();
        assert_eq!(on("APP-7"), None);
        let waiting = HashSet::from(["c1".to_string()]);
        assert_eq!(conversation_on(&conn, &bot, &on_number("APP-7"), &waiting).unwrap(), Some("c1".into()), "it handed over and waits");
        conn.execute("UPDATE terminal_sessions SET hibernated_at = 1 WHERE id = 'c1'", []).unwrap();
        assert_eq!(on("APP-7"), Some("c1".into()));
        // Started again after its handover, on no task of its own
        conn.execute("UPDATE terminal_sessions SET hibernated_at = NULL WHERE id = 'c1'", []).unwrap();
        work(&conn, "c1", None);
        assert_eq!(on("APP-7"), Some("c1".into()));
        conn.execute("UPDATE terminal_sessions SET destroyed_at = 1 WHERE id = 'c1'", []).unwrap();
        assert_eq!(on("APP-7"), None);
    }

    #[test]
    fn a_work_item_is_worked_on_where_the_bot_last_touched_it() {
        let (conn, bot) = setup();
        let actor = Actor::Bot(bot.id.clone());
        let new = NewItem { title: "Cart", body: "", done_means: "", status: Some("planned") };
        let item = create_item(&conn, "u1", &actor, None, &new).unwrap();
        let on = || conversation_on(&conn, &bot, &on_number(&item.task_ref), &HashSet::new()).unwrap();
        work(&conn, "main", None);
        assert_eq!(on(), None, "nothing goes on yet");
        let status = |to: &str| update_item(&conn, "u1", &actor, &item.id, &ItemPatch { status: Some(to), ..Default::default() }).unwrap();
        status("working");
        assert_eq!(on(), Some("main".into()));
        terminal_sessions::insert(&conn, "c1", "m1", "t", "/w", 80, 24).unwrap();
        attach_session(&conn, "u1", &bot.id, "c1", None).unwrap();
        work(&conn, "c1", None);
        link_terminal(&conn, "c1", &item.id, 5).unwrap();
        assert_eq!(on(), Some("c1".into()));
    }
}
