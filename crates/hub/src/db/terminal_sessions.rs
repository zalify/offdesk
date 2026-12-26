use rusqlite::{params, Connection, OptionalExtension};
use offdesk_protocol::{AgentMessageRole, LastSaid, TerminalOpener, TerminalOpenerKind, TerminalTitleSource};

use super::now_ms;
use super::types::TerminalSessionRow;

#[derive(Debug, PartialEq, Eq)]
pub enum TitleUpdateOutcome {
    Updated,
    Unchanged,
    Rejected,
}

fn title_source_name(source: TerminalTitleSource) -> &'static str {
    match source {
        TerminalTitleSource::Osc => "osc",
        TerminalTitleSource::Process => "process",
        TerminalTitleSource::None => "none",
    }
}

/// Inverse of `title_source_name` for hydrating `TerminalInfo` from DB rows.
/// Unknown values fall back to `None` (the serde default) rather than failing.
pub fn title_source_from_name(name: &str) -> TerminalTitleSource {
    match name {
        "osc" => TerminalTitleSource::Osc,
        "process" => TerminalTitleSource::Process,
        _ => TerminalTitleSource::None,
    }
}

/// Live cwd reported by the machine (tmux `pane_current_path`). Skips no-op
/// writes; returns true only when a row actually changed (false for unknown
/// or destroyed terminals, mirroring the title flow's silent ignore).
pub fn apply_cwd_update(conn: &Connection, id: &str, cwd: &str) -> rusqlite::Result<bool> {
    let updated = conn.execute(
        "UPDATE terminal_sessions SET cwd = ?1
         WHERE id = ?2 AND destroyed_at IS NULL AND cwd != ?1",
        params![cwd, id],
    )?;
    Ok(updated > 0)
}

/// Upsert a terminal row. On conflict the row is revived (`destroyed_at`
/// cleared) and a non-empty stored title is kept when the reported title is
/// empty (a restarted node has no titles); `title_source` stays as stored.
pub fn insert(
    conn: &Connection,
    id: &str,
    machine_id: &str,
    title: &str,
    cwd: &str,
    cols: u16,
    rows: u16,
) -> rusqlite::Result<()> {
    let created_at = now_ms();
    conn.execute(
        "INSERT INTO terminal_sessions (id, machine_id, title, cwd, cols, rows, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET
             machine_id = excluded.machine_id,
             title = CASE WHEN excluded.title = '' THEN terminal_sessions.title
                          ELSE excluded.title END,
             cwd = excluded.cwd,
             cols = excluded.cols,
             rows = excluded.rows,
             destroyed_at = NULL,
             hibernated_at = NULL",
        params![
            id,
            machine_id,
            title,
            cwd,
            cols as i64,
            rows as i64,
            created_at
        ],
    )?;
    Ok(())
}

pub fn mark_destroyed(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    let destroyed_at = now_ms();
    conn.execute(
        "UPDATE terminal_sessions SET destroyed_at = ?1, hibernated_at = NULL WHERE id = ?2 AND destroyed_at IS NULL",
        params![destroyed_at, id],
    )?;
    Ok(())
}

/// Undo `mark_destroyed`, for a terminal that goes on asleep.
pub fn clear_destroyed(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE terminal_sessions SET destroyed_at = NULL WHERE id = ?1",
        params![id],
    )?;
    Ok(())
}

/// Mark a terminal session as intentionally hibernated (distinct from `destroyed_at`:
/// `destroyed_at` stays NULL so the row, workspace group tab, and cwd are preserved).
pub fn mark_hibernated(
    conn: &Connection,
    id: &str,
    hibernated_at: i64,
    cwd: &str,
    cols: u16,
    rows: u16,
) -> rusqlite::Result<()> {
    mark_hibernated_with_resume(conn, id, hibernated_at, cwd, cols, rows, None, None)
}

/// Mark a terminal session as intentionally hibernated and optionally persist its
/// per-session `resume_json` and `agent_session_ref` (used by Bot sub-sessions so
/// each conversation can sleep and wake independently with its own resume args).
#[allow(clippy::too_many_arguments)]
pub fn mark_hibernated_with_resume(
    conn: &Connection,
    id: &str,
    hibernated_at: i64,
    cwd: &str,
    cols: u16,
    rows: u16,
    resume_json: Option<&str>,
    agent_session_ref: Option<&str>,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE terminal_sessions
         SET hibernated_at = ?1,
             cwd = ?2,
             cols = ?3,
             rows = ?4,
             resume_json = COALESCE(?5, resume_json),
             agent_session_ref = COALESCE(?6, agent_session_ref)
         WHERE id = ?7 AND destroyed_at IS NULL",
        params![
            hibernated_at,
            cwd,
            cols as i64,
            rows as i64,
            resume_json,
            agent_session_ref,
            id
        ],
    )?;
    Ok(())
}

/// Clear `hibernated_at` when a hibernated terminal wakes back up.
pub fn clear_hibernated(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE terminal_sessions SET hibernated_at = NULL WHERE id = ?1",
        params![id],
    )?;
    Ok(())
}

/// Update `resume_json` and clear stale `agent_session_ref` when a terminal
/// switches coding-agent runtime, so offline transcript lookups never fall back
/// to the previous engine's session file.
pub fn set_runtime_target(
    conn: &Connection,
    id: &str,
    resume_json: &str,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE terminal_sessions
         SET resume_json = ?1,
             agent_session_ref = NULL
         WHERE id = ?2 AND destroyed_at IS NULL",
        params![resume_json, id],
    )?;
    Ok(())
}

/// Whether a terminal session is currently marked hibernated (and not destroyed).
pub fn is_hibernated(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    let flag: Option<bool> = conn
        .query_row(
            "SELECT hibernated_at IS NOT NULL FROM terminal_sessions
             WHERE id = ?1 AND destroyed_at IS NULL",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(flag.unwrap_or(false))
}

pub fn update_size(conn: &Connection, id: &str, cols: u16, rows: u16) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE terminal_sessions SET cols = ?1, rows = ?2 WHERE id = ?3",
        params![cols as i64, rows as i64, id],
    )?;
    Ok(())
}

pub fn update_metadata(
    conn: &Connection,
    id: &str,
    title: &str,
    cwd: &str,
    cols: u16,
    rows: u16,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE terminal_sessions SET title = ?1, cwd = ?2, cols = ?3, rows = ?4 WHERE id = ?5",
        params![title, cwd, cols as i64, rows as i64, id],
    )?;
    Ok(())
}

pub fn apply_title_update(
    conn: &Connection,
    id: &str,
    title: &str,
    source: TerminalTitleSource,
) -> rusqlite::Result<TitleUpdateOutcome> {
    let current = conn.query_row(
        "SELECT title, title_source FROM terminal_sessions WHERE id = ?1 AND destroyed_at IS NULL",
        params![id],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
    );
    let (current_title, current_source) = match current {
        Ok(current) => current,
        Err(rusqlite::Error::QueryReturnedNoRows) => return Ok(TitleUpdateOutcome::Rejected),
        Err(error) => return Err(error),
    };
    let next_source = title_source_name(source);
    // Empty-to-empty "updates" carry no information — treat them as no-ops
    // regardless of source, so a source flip alone never broadcasts a
    // TerminalUpdated with an unchanged (empty) title.
    if title.is_empty() && current_title.is_empty() {
        return Ok(TitleUpdateOutcome::Unchanged);
    }
    if current_source == "osc" && source == TerminalTitleSource::Process {
        return Ok(TitleUpdateOutcome::Rejected);
    }
    if current_title == title && current_source == next_source {
        return Ok(TitleUpdateOutcome::Unchanged);
    }
    conn.execute(
        "UPDATE terminal_sessions SET title = ?1, title_source = ?2 WHERE id = ?3",
        params![title, next_source, id],
    )?;
    Ok(TitleUpdateOutcome::Updated)
}

pub fn assign_workspace_group(
    conn: &Connection,
    id: &str,
    workspace_group_id: Option<&str>,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE terminal_sessions SET workspace_group_id = ?1 WHERE id = ?2",
        params![workspace_group_id, id],
    )?;
    Ok(())
}

pub fn clear_workspace_group(conn: &Connection, workspace_group_id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE terminal_sessions SET workspace_group_id = NULL WHERE workspace_group_id = ?1",
        params![workspace_group_id],
    )?;
    Ok(())
}

/// Live panes still in a tab — 0 means the tab is empty and a hub-created one
/// can go.
pub fn count_active_in_workspace_group(
    conn: &Connection,
    workspace_group_id: &str,
) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM terminal_sessions
         WHERE workspace_group_id = ?1 AND destroyed_at IS NULL",
        params![workspace_group_id],
        |row| row.get(0),
    )
}

const SESSION_COLUMNS: &str = "id, machine_id, title, title_source, cwd, workspace_group_id, \
     cols, rows, created_at, destroyed_at, hibernated_at, opened_by_kind, opened_by_label, custom_title, \
     last_message_at, resume_json, agent_session_ref, last_said_role, last_said_text";

fn session_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TerminalSessionRow> {
    Ok(TerminalSessionRow {
        id: row.get(0)?,
        machine_id: row.get(1)?,
        title: row.get(2)?,
        title_source: row.get(3)?,
        cwd: row.get(4)?,
        workspace_group_id: row.get(5)?,
        cols: row.get(6)?,
        rows: row.get(7)?,
        created_at: row.get(8)?,
        destroyed_at: row.get(9)?,
        hibernated_at: row.get(10)?,
        opened_by_kind: row.get(11)?,
        opened_by_label: row.get(12)?,
        custom_title: row.get(13)?,
        last_message_at: row.get(14)?,
        resume_json: row.get(15)?,
        agent_session_ref: row.get(16)?,
        last_said_role: row.get(17)?,
        last_said_text: row.get(18)?,
    })
}

pub fn find_active_by_machine(
    conn: &Connection,
    machine_id: &str,
) -> rusqlite::Result<Vec<TerminalSessionRow>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {SESSION_COLUMNS}
         FROM terminal_sessions WHERE machine_id = ?1 AND destroyed_at IS NULL
         ORDER BY created_at ASC, id ASC"
    ))?;
    let rows = stmt.query_map(params![machine_id], session_row)?;
    rows.collect()
}

/// Look a row up by id, including destroyed ones.
pub fn find_by_id(conn: &Connection, id: &str) -> rusqlite::Result<Option<TerminalSessionRow>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {SESSION_COLUMNS} FROM terminal_sessions WHERE id = ?1"
    ))?;
    let mut rows = stmt.query_map(params![id], session_row)?;
    rows.next().transpose()
}

pub fn find_all_active(conn: &Connection) -> rusqlite::Result<Vec<TerminalSessionRow>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {SESSION_COLUMNS}
         FROM terminal_sessions WHERE destroyed_at IS NULL
         ORDER BY machine_id ASC, created_at ASC, id ASC"
    ))?;
    let rows = stmt.query_map([], session_row)?;
    rows.collect()
}

/// Record who opened a terminal (an API-token client). Written once when the
/// hub creates the terminal; a machine reconnect never touches it.
pub fn set_opened_by(
    conn: &Connection,
    id: &str,
    opener: &TerminalOpener,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE terminal_sessions SET opened_by_kind = ?1, opened_by_label = ?2 WHERE id = ?3",
        params![opener.kind.as_str(), opener.label, id],
    )?;
    Ok(())
}

/// Set or clear a user-defined manual display title for a terminal.
/// Passing `None` clears the override so the live OSC/process title shows again.
pub fn set_custom_title(
    conn: &Connection,
    machine_id: &str,
    id: &str,
    custom_title: Option<&str>,
) -> rusqlite::Result<usize> {
    conn.execute(
        "UPDATE terminal_sessions SET custom_title = ?1
         WHERE id = ?2 AND machine_id = ?3 AND destroyed_at IS NULL",
        params![custom_title, id, machine_id],
    )
}

/// Record when the terminal's agent conversation got its last message, and what was said
/// last (`None` keeps what is stored). Only moves forward, and only a message's own time is ever written here: connecting, restarting or resuming
/// must not touch it (OFF-206). Returns whether the row changed.
pub fn record_last_message(
    conn: &Connection,
    machine_id: &str,
    id: &str,
    at_ms: i64,
    said: Option<&LastSaid>,
) -> rusqlite::Result<bool> {
    let updated = conn.execute(
        "UPDATE terminal_sessions SET last_message_at = ?1,
             last_said_role = coalesce(?4, last_said_role),
             last_said_text = coalesce(?5, last_said_text)
         WHERE id = ?2 AND machine_id = ?3 AND coalesce(last_message_at, 0) <= ?1",
        params![
            at_ms,
            id,
            machine_id,
            said.map(|said| said_role_name(said.role)),
            said.map(|said| said.text.as_str()),
        ],
    )?;
    Ok(updated > 0)
}

fn said_role_name(role: AgentMessageRole) -> &'static str {
    match role {
        AgentMessageRole::User => "user",
        AgentMessageRole::Agent => "agent",
        AgentMessageRole::Tool => "tool",
    }
}

/// What was last said in a row's conversation, if known.
pub fn last_said_from_row(row: &TerminalSessionRow) -> Option<LastSaid> {
    let role = match row.last_said_role.as_deref()? {
        "user" => AgentMessageRole::User,
        "agent" => AgentMessageRole::Agent,
        _ => return None,
    };
    Some(LastSaid {
        role,
        text: row.last_said_text.clone()?,
    })
}

/// The opener stored on a row, if any. Unknown kinds (written by a later
/// version, read after a downgrade) are dropped rather than failing the row.
pub fn opener_from_row(row: &TerminalSessionRow) -> Option<TerminalOpener> {
    let kind = TerminalOpenerKind::from_name(row.opened_by_kind.as_deref()?)?;
    Some(TerminalOpener {
        kind,
        label: row.opened_by_label.clone(),
    })
}

#[cfg(test)]
mod tests {
    use rusqlite::{params, Connection};
    use offdesk_protocol::TerminalTitleSource;

    use super::{
        apply_cwd_update, apply_title_update, find_active_by_machine, find_all_active, find_by_id,
        insert, mark_destroyed, TitleUpdateOutcome,
    };

    fn insert_session(conn: &Connection, id: &str, created_at: i64) {
        conn.execute(
            "INSERT INTO terminal_sessions
                (id, machine_id, title, cwd, cols, rows, created_at)
             VALUES (?1, 'machine-a', ?2, '/tmp', 80, 24, ?3)",
            params![id, format!("Terminal {id}"), created_at],
        )
        .unwrap();
    }

    #[test]
    fn insert_on_conflict_revives_row_and_keeps_nonempty_title() {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "user-a", "test", "user-a", "User A", None, "admin")
            .unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "machine-a",
            "user-a",
            "Machine A",
            Some("linux"),
            Some("/tmp"),
        )
        .unwrap();

        insert(&conn, "t1", "machine-a", "", "/tmp", 80, 24).unwrap();
        apply_title_update(&conn, "t1", "vim", TerminalTitleSource::Osc).unwrap();
        mark_destroyed(&conn, "t1").unwrap();
        assert!(find_by_id(&conn, "t1").unwrap().unwrap().destroyed_at.is_some());
        assert!(find_active_by_machine(&conn, "machine-a").unwrap().is_empty());

        // Empty reported title: revive, keep stored title and source.
        insert(&conn, "t1", "machine-a", "", "/home", 100, 30).unwrap();
        let row = find_by_id(&conn, "t1").unwrap().unwrap();
        assert!(row.destroyed_at.is_none());
        assert_eq!(row.title, "vim");
        assert_eq!(row.title_source, "osc");
        assert_eq!(row.cwd, "/home");
        assert_eq!(find_active_by_machine(&conn, "machine-a").unwrap().len(), 1);
        assert_eq!(
            apply_title_update(&conn, "t1", "htop", TerminalTitleSource::Osc).unwrap(),
            TitleUpdateOutcome::Updated
        );

        // Non-empty reported title still overwrites.
        insert(&conn, "t1", "machine-a", "named", "/home", 100, 30).unwrap();
        assert_eq!(find_by_id(&conn, "t1").unwrap().unwrap().title, "named");
        assert!(find_by_id(&conn, "missing").unwrap().is_none());
    }

    #[test]
    fn active_sessions_are_returned_in_stable_creation_order() {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "user-a", "test", "user-a", "User A", None, "admin")
            .unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "machine-a",
            "user-a",
            "Machine A",
            Some("linux"),
            Some("/tmp"),
        )
        .unwrap();

        insert_session(&conn, "late", 200);
        insert_session(&conn, "same-b", 100);
        insert_session(&conn, "same-a", 100);

        let machine_ids: Vec<String> = find_active_by_machine(&conn, "machine-a")
            .unwrap()
            .into_iter()
            .map(|row| row.id)
            .collect();
        assert_eq!(machine_ids, ["same-a", "same-b", "late"]);

        let all_ids: Vec<String> = find_all_active(&conn)
            .unwrap()
            .into_iter()
            .map(|row| row.id)
            .collect();
        assert_eq!(all_ids, ["same-a", "same-b", "late"]);
    }

    #[test]
    fn process_title_never_overwrites_an_osc_title() {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "user-a", "test", "user-a", "User A", None, "admin")
            .unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "machine-a",
            "user-a",
            "Machine A",
            Some("linux"),
            Some("/tmp"),
        )
        .unwrap();
        insert_session(&conn, "term-a", 100);

        assert_eq!(
            apply_title_update(&conn, "term-a", "editor", TerminalTitleSource::Osc).unwrap(),
            TitleUpdateOutcome::Updated
        );
        assert_eq!(
            apply_title_update(
                &conn,
                "term-a",
                "foreground-process",
                TerminalTitleSource::Process,
            )
            .unwrap(),
            TitleUpdateOutcome::Rejected
        );

        let row = find_active_by_machine(&conn, "machine-a")
            .unwrap()
            .remove(0);
        assert_eq!(row.title, "editor");
        assert_eq!(row.title_source, "osc");
    }

    #[test]
    fn empty_to_empty_title_updates_are_no_ops_regardless_of_source() {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "user-a", "test", "user-a", "User A", None, "admin")
            .unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "machine-a",
            "user-a",
            "Machine A",
            Some("linux"),
            Some("/tmp"),
        )
        .unwrap();
        // A terminal whose stored title is still empty (source "none").
        conn.execute(
            "INSERT INTO terminal_sessions
                (id, machine_id, title, cwd, cols, rows, created_at)
             VALUES ('term-a', 'machine-a', '', '/tmp', 80, 24, 100)",
            [],
        )
        .unwrap();

        for source in [TerminalTitleSource::Osc, TerminalTitleSource::Process] {
            assert_eq!(
                apply_title_update(&conn, "term-a", "", source).unwrap(),
                TitleUpdateOutcome::Unchanged
            );
        }
        // The source flip must not have been persisted either.
        let row = find_active_by_machine(&conn, "machine-a")
            .unwrap()
            .remove(0);
        assert_eq!(row.title, "");
        assert_eq!(row.title_source, "none");

        // A real title still applies normally from the same state.
        assert_eq!(
            apply_title_update(&conn, "term-a", "editor", TerminalTitleSource::Osc).unwrap(),
            TitleUpdateOutcome::Updated
        );
    }

    #[test]
    fn cwd_update_applies_only_on_real_changes() {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "user-a", "test", "user-a", "User A", None, "admin")
            .unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "machine-a",
            "user-a",
            "Machine A",
            Some("linux"),
            Some("/tmp"),
        )
        .unwrap();
        insert_session(&conn, "term-a", 100);

        // Changed cwd → applied.
        assert!(apply_cwd_update(&conn, "term-a", "/home/user/project").unwrap());
        let row = find_active_by_machine(&conn, "machine-a")
            .unwrap()
            .remove(0);
        assert_eq!(row.cwd, "/home/user/project");

        // Same cwd again → no-op.
        assert!(!apply_cwd_update(&conn, "term-a", "/home/user/project").unwrap());

        // Unknown terminal → silently ignored.
        assert!(!apply_cwd_update(&conn, "term-missing", "/elsewhere").unwrap());

        // Destroyed terminal → silently ignored.
        super::mark_destroyed(&conn, "term-a").unwrap();
        assert!(!apply_cwd_update(&conn, "term-a", "/elsewhere").unwrap());
    }
}
