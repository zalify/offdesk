//! A local task (a Hub todo) handed to an agent keeps up with its run (OFF-193), the way
//! Offdesk Cloud keeps its own tasks up with the runs that carry their ref (`syncTask`).
//! The run is started with `external_ref` `todo:<id>`; then:
//!
//! - it starts: the todo goes in progress (unless it is already further along);
//! - `offdesk run check …`: those items of the todo's checklist are ticked;
//! - `offdesk run done`: the todo goes to review.
//!
//! Cloud tasks are not touched here: their runs reach Cloud over the bridge, which does
//! the same there. Only the todo's own person's runs can change it.

use offdesk_protocol::checklist;
use offdesk_protocol::{AgentReportKind, TodoInfo};
use rusqlite::Connection;

use crate::db::terminal_bots::Actor;
use crate::db::todo_items;
use crate::db::todos::{self, TodoPatch, TodoWriteError};

/// The todo the run's ref names, as its person sees it.
fn linked(
    conn: &Connection,
    user_id: &str,
    external_ref: Option<&str>,
) -> rusqlite::Result<Option<TodoInfo>> {
    let Some(id) = external_ref.and_then(checklist::local_todo_id) else {
        return Ok(None);
    };
    todos::get_todo(conn, user_id, id)
}

fn write(
    conn: &Connection,
    user_id: &str,
    id: &str,
    patch: TodoPatch<'_>,
) -> rusqlite::Result<Option<TodoInfo>> {
    let before = todos::get_todo(conn, user_id, id)?;
    match todos::update_todo(conn, user_id, id, patch) {
        Ok(todo) => {
            // The Bot that has it hears nothing: it's its own report
            if let (Some(before), Some(after)) = (&before, &todo) {
                if let Err(error) = todo_items::follow(conn, user_id, &Actor::System, before, after) {
                    tracing::warn!(todo_id = id, "could not update the item on the todo of a run: {error}");
                }
            }
            Ok(todo)
        }
        Err(TodoWriteError::Db(error)) => Err(error),
        Err(TodoWriteError::BadRequest(reason)) => {
            tracing::warn!(todo_id = id, "could not update the todo of a run: {reason}");
            Ok(None)
        }
    }
}

/// A run for it started: in progress, from not started.
pub fn on_started(
    conn: &Connection,
    user_id: &str,
    external_ref: Option<&str>,
) -> rusqlite::Result<Option<TodoInfo>> {
    let Some(todo) = linked(conn, user_id, external_ref)? else {
        return Ok(None);
    };
    if !matches!(todo.status.as_str(), "open" | "not-started") {
        return Ok(None);
    }
    write(
        conn,
        user_id,
        &todo.id,
        TodoPatch {
            status: Some("in-progress"),
            ..Default::default()
        },
    )
}

/// What the run's agent reported: ticks for `check`, review for `finished`. The todo as it
/// is now when it changed.
pub fn on_report(
    conn: &Connection,
    user_id: &str,
    external_ref: Option<&str>,
    kind: AgentReportKind,
    text: &str,
) -> rusqlite::Result<Option<TodoInfo>> {
    if !matches!(kind, AgentReportKind::Check | AgentReportKind::Finished) {
        return Ok(None);
    }
    let Some(todo) = linked(conn, user_id, external_ref)? else {
        return Ok(None);
    };
    match kind {
        AgentReportKind::Check => {
            let notes = tick(&todo.notes, text);
            match notes {
                Some(notes) => write(
                    conn,
                    user_id,
                    &todo.id,
                    TodoPatch {
                        notes: Some(&notes),
                        ..Default::default()
                    },
                ),
                None => Ok(None),
            }
        }
        _ if matches!(todo.status.as_str(), "open" | "not-started" | "in-progress") => write(
            conn,
            user_id,
            &todo.id,
            TodoPatch {
                status: Some("in-review"),
                ..Default::default()
            },
        ),
        _ => Ok(None),
    }
}

/// The notes with the items `text` names (one per line) ticked; None when nothing changes.
/// An item that names nothing, or more than one, is skipped: the others still count.
pub fn tick(notes: &str, text: &str) -> Option<String> {
    let all = checklist::items(notes);
    let mut chosen = Vec::new();
    for query in text.lines() {
        match checklist::pick(&all, &[query.to_string()]) {
            Ok(items) => chosen.extend(items),
            Err(reason) => tracing::info!("run check: {reason}"),
        }
    }
    checklist::set(notes, &chosen, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::todos::{create_todo, NewTodo};

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_db(&conn).unwrap();
        for user in ["u1", "u2"] {
            crate::db::users::create_user(&conn, user, "local", user, "Test", None, "admin")
                .unwrap();
        }
        conn
    }

    fn todo(conn: &Connection, user: &str, notes: &str) -> TodoInfo {
        let new = NewTodo {
            title: "Sync",
            notes,
            due_date: None,
            priority: 0,
            tags: &[],
            project_group: "~",
            space_id: None,
            draft_id: None,
            source_terminal_id: None,
        };
        create_todo(conn, user, new).unwrap()
    }

    #[test]
    fn a_run_on_a_todo_moves_it_along_and_ticks_its_checklist() {
        let conn = db();
        let todo = todo(
            &conn,
            "u1",
            "## Done when\n- [ ] status moves\n- [x] kept\n- [ ] page refreshes",
        );
        let reference = format!("todo:{}", todo.id);
        let r = Some(reference.as_str());

        assert_eq!(
            on_started(&conn, "u1", r).unwrap().unwrap().status,
            "in-progress"
        );
        assert!(
            on_started(&conn, "u1", r).unwrap().is_none(),
            "already in progress"
        );

        let ticked = on_report(
            &conn,
            "u1",
            r,
            AgentReportKind::Check,
            "1\nnothing like this\npage",
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            ticked.notes,
            "## Done when\n- [x] status moves\n- [x] kept\n- [x] page refreshes"
        );
        assert!(
            on_report(&conn, "u1", r, AgentReportKind::Check, "1")
                .unwrap()
                .is_none(),
            "nothing left to tick"
        );
        assert!(on_report(&conn, "u1", r, AgentReportKind::Note, "1")
            .unwrap()
            .is_none());

        assert_eq!(
            on_report(&conn, "u1", r, AgentReportKind::Finished, "Shipped")
                .unwrap()
                .unwrap()
                .status,
            "in-review"
        );
        assert!(
            on_report(&conn, "u1", r, AgentReportKind::Finished, "again")
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn a_canceled_todo_stays_canceled_whatever_its_run_does() {
        let conn = db();
        let todo = todo(&conn, "u1", "- [ ] one");
        let reference = format!("todo:{}", todo.id);
        let r = Some(reference.as_str());
        on_started(&conn, "u1", r).unwrap().unwrap();
        let cancel = TodoPatch { status: Some("canceled"), ..Default::default() };
        todos::update_todo(&conn, "u1", &todo.id, cancel).unwrap();
        assert!(on_started(&conn, "u1", r).unwrap().is_none());
        assert!(on_report(&conn, "u1", r, AgentReportKind::Finished, "all done")
            .unwrap()
            .is_none());
        let now = todos::get_todo(&conn, "u1", &todo.id).unwrap().unwrap();
        assert_eq!(now.status, "canceled");
    }

    #[test]
    fn only_its_own_persons_todo_and_only_todo_refs() {
        let conn = db();
        let todo = todo(&conn, "u1", "- [ ] one");
        let reference = format!("todo:{}", todo.id);
        assert!(on_started(&conn, "u2", Some(&reference)).unwrap().is_none());
        assert!(
            on_report(&conn, "u2", Some(&reference), AgentReportKind::Check, "1")
                .unwrap()
                .is_none()
        );
        assert!(on_started(&conn, "u1", Some("OFF-193")).unwrap().is_none());
        assert!(on_started(&conn, "u1", None).unwrap().is_none());
        assert_eq!(
            todos::get_todo(&conn, "u1", &todo.id)
                .unwrap()
                .unwrap()
                .status,
            todo.status
        );
    }
}
