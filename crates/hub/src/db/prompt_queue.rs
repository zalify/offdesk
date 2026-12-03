use offdesk_protocol::{QueuedPromptInfo, QueuedPromptStatus, TerminalQueueSnapshot};
use rusqlite::{params, Connection, OptionalExtension};

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS terminal_prompt_queue (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            machine_id TEXT NOT NULL,
            terminal_id TEXT NOT NULL,
            body TEXT NOT NULL,
            position INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'queued',
            error_reason TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS terminal_prompt_queue_state (
            terminal_id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            paused INTEGER NOT NULL DEFAULT 0,
            pause_reason TEXT,
            updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_prompt_queue_term_pos
            ON terminal_prompt_queue(user_id, terminal_id, status, position ASC);
        ",
    )
}

fn map_item(row: &rusqlite::Row<'_>) -> rusqlite::Result<QueuedPromptInfo> {
    let status_raw: String = row.get(5)?;
    Ok(QueuedPromptInfo {
        id: row.get(0)?,
        terminal_id: row.get(1)?,
        machine_id: row.get(2)?,
        body: row.get(3)?,
        position: row.get(4)?,
        status: QueuedPromptStatus::from_name(&status_raw),
        error_reason: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

pub fn get_pause_state(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
) -> rusqlite::Result<(bool, Option<String>)> {
    let row: Option<(i64, Option<String>)> = conn
        .query_row(
            "SELECT paused, pause_reason
             FROM terminal_prompt_queue_state
             WHERE terminal_id = ?1 AND user_id = ?2",
            params![terminal_id, user_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    Ok(match row {
        Some((paused, reason)) => (paused != 0, reason),
        None => (false, None),
    })
}

pub fn set_paused(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
    paused: bool,
    pause_reason: Option<&str>,
) -> rusqlite::Result<()> {
    let now = now_ms();
    let paused_int: i64 = if paused { 1 } else { 0 };
    let reason = if paused { pause_reason } else { None };
    conn.execute(
        "INSERT INTO terminal_prompt_queue_state (terminal_id, user_id, paused, pause_reason, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(terminal_id) DO UPDATE SET
             user_id = excluded.user_id,
             paused = excluded.paused,
             pause_reason = excluded.pause_reason,
             updated_at = excluded.updated_at",
        params![terminal_id, user_id, paused_int, reason, now],
    )?;
    Ok(())
}

pub fn list_queued(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
) -> rusqlite::Result<Vec<QueuedPromptInfo>> {
    let mut stmt = conn.prepare(
        "SELECT id, terminal_id, machine_id, body, position, status, error_reason, created_at, updated_at
         FROM terminal_prompt_queue
         WHERE user_id = ?1 AND terminal_id = ?2 AND status = 'queued'
         ORDER BY position ASC, created_at ASC",
    )?;
    let rows = stmt
        .query_map(params![user_id, terminal_id], map_item)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub fn get_snapshot(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
) -> rusqlite::Result<TerminalQueueSnapshot> {
    let (paused, pause_reason) = get_pause_state(conn, user_id, terminal_id)?;
    let items = list_queued(conn, user_id, terminal_id)?;
    Ok(TerminalQueueSnapshot {
        terminal_id: terminal_id.to_string(),
        paused,
        pause_reason,
        items,
    })
}

pub fn enqueue(
    conn: &Connection,
    user_id: &str,
    machine_id: &str,
    terminal_id: &str,
    body: &str,
) -> rusqlite::Result<QueuedPromptInfo> {
    let now = now_ms();
    let id = uuid::Uuid::new_v4().to_string();
    let next_pos: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(position), -1) + 1
             FROM terminal_prompt_queue
             WHERE user_id = ?1 AND terminal_id = ?2 AND status = 'queued'",
            params![user_id, terminal_id],
            |r| r.get(0),
        )?;
    conn.execute(
        "INSERT INTO terminal_prompt_queue
            (id, user_id, machine_id, terminal_id, body, position, status, error_reason, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'queued', NULL, ?7, ?7)",
        params![id, user_id, machine_id, terminal_id, body, next_pos, now],
    )?;
    Ok(QueuedPromptInfo {
        id,
        terminal_id: terminal_id.to_string(),
        machine_id: machine_id.to_string(),
        body: body.to_string(),
        position: next_pos,
        status: QueuedPromptStatus::Queued,
        error_reason: None,
        created_at: now,
        updated_at: now,
    })
}

pub fn remove_item(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
    item_id: &str,
) -> rusqlite::Result<bool> {
    let now = now_ms();
    let updated = conn.execute(
        "UPDATE terminal_prompt_queue
         SET status = 'cancelled', updated_at = ?4
         WHERE id = ?1 AND user_id = ?2 AND terminal_id = ?3 AND status = 'queued'",
        params![item_id, user_id, terminal_id, now],
    )?;
    Ok(updated > 0)
}

pub fn reorder(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
    item_ids: &[String],
) -> rusqlite::Result<TerminalQueueSnapshot> {
    let current = list_queued(conn, user_id, terminal_id)?;
    let mut ordered_ids: Vec<String> = Vec::with_capacity(current.len());
    for wanted in item_ids {
        if current.iter().any(|item| &item.id == wanted) && !ordered_ids.contains(wanted) {
            ordered_ids.push(wanted.clone());
        }
    }
    for item in &current {
        if !ordered_ids.contains(&item.id) {
            ordered_ids.push(item.id.clone());
        }
    }
    let now = now_ms();
    for (idx, id) in ordered_ids.iter().enumerate() {
        conn.execute(
            "UPDATE terminal_prompt_queue
             SET position = ?1, updated_at = ?2
             WHERE id = ?3 AND user_id = ?4 AND terminal_id = ?5 AND status = 'queued'",
            params![idx as i64, now, id, user_id, terminal_id],
        )?;
    }
    get_snapshot(conn, user_id, terminal_id)
}

pub fn pop_next_queued(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
) -> rusqlite::Result<Option<QueuedPromptInfo>> {
    let (paused, _) = get_pause_state(conn, user_id, terminal_id)?;
    if paused {
        return Ok(None);
    }
    let next: Option<QueuedPromptInfo> = conn
        .query_row(
            "SELECT id, terminal_id, machine_id, body, position, status, error_reason, created_at, updated_at
             FROM terminal_prompt_queue
             WHERE user_id = ?1 AND terminal_id = ?2 AND status = 'queued'
             ORDER BY position ASC, created_at ASC
             LIMIT 1",
            params![user_id, terminal_id],
            map_item,
        )
        .optional()?;
    let Some(mut item) = next else {
        return Ok(None);
    };
    let now = now_ms();
    conn.execute(
        "UPDATE terminal_prompt_queue
         SET status = 'dispatched', updated_at = ?2
         WHERE id = ?1",
        params![item.id, now],
    )?;
    item.status = QueuedPromptStatus::Dispatched;
    item.updated_at = now;
    Ok(Some(item))
}

pub fn take_specific_queued(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
    item_id: &str,
) -> rusqlite::Result<Option<QueuedPromptInfo>> {
    let found: Option<QueuedPromptInfo> = conn
        .query_row(
            "SELECT id, terminal_id, machine_id, body, position, status, error_reason, created_at, updated_at
             FROM terminal_prompt_queue
             WHERE id = ?1 AND user_id = ?2 AND terminal_id = ?3 AND status = 'queued'",
            params![item_id, user_id, terminal_id],
            map_item,
        )
        .optional()?;
    let Some(mut item) = found else {
        return Ok(None);
    };
    let now = now_ms();
    conn.execute(
        "UPDATE terminal_prompt_queue
         SET status = 'dispatched', updated_at = ?2
         WHERE id = ?1",
        params![item.id, now],
    )?;
    item.status = QueuedPromptStatus::Dispatched;
    item.updated_at = now;
    Ok(Some(item))
}

pub fn mark_failed(
    conn: &Connection,
    user_id: &str,
    item_id: &str,
    reason: &str,
) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute(
        "UPDATE terminal_prompt_queue
         SET status = 'failed', error_reason = ?3, updated_at = ?4
         WHERE id = ?1 AND user_id = ?2",
        params![item_id, user_id, reason, now],
    )?;
    Ok(())
}

pub fn discard_all(conn: &Connection, user_id: &str, terminal_id: &str) -> rusqlite::Result<usize> {
    let now = now_ms();
    let count = conn.execute(
        "UPDATE terminal_prompt_queue
         SET status = 'cancelled', updated_at = ?3
         WHERE user_id = ?1 AND terminal_id = ?2 AND status = 'queued'",
        params![user_id, terminal_id, now],
    )?;
    set_paused(conn, user_id, terminal_id, false, None)?;
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        conn
    }

    #[test]
    fn init_schema_is_idempotent_on_existing_db() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        enqueue(&conn, "u1", "m1", "t1", "first").unwrap();
        // Second call against pre-existing populated tables must succeed and keep data
        init_schema(&conn).unwrap();
        let snap = get_snapshot(&conn, "u1", "t1").unwrap();
        assert_eq!(snap.items.len(), 1);
        assert_eq!(snap.items[0].body, "first");
    }

    #[test]
    fn enqueue_reorder_pop_pause_resume_discard_lifecycle() {
        let conn = mem_conn();
        let a = enqueue(&conn, "u1", "m1", "t1", "first").unwrap();
        let b = enqueue(&conn, "u1", "m1", "t1", "second").unwrap();
        let c = enqueue(&conn, "u1", "m1", "t1", "third").unwrap();

        let reordered = reorder(&conn, "u1", "t1", &[c.id.clone(), a.id.clone()]).unwrap();
        let bodies: Vec<_> = reordered.items.iter().map(|i| i.body.as_str()).collect();
        assert_eq!(bodies, vec!["third", "first", "second"]);

        // Pause prevents auto-pop
        set_paused(&conn, "u1", "t1", true, Some("Agent blocked")).unwrap();
        assert!(pop_next_queued(&conn, "u1", "t1").unwrap().is_none());
        let snap = get_snapshot(&conn, "u1", "t1").unwrap();
        assert!(snap.paused);
        assert_eq!(snap.pause_reason.as_deref(), Some("Agent blocked"));

        // Resume allows pop in reordered sequence
        set_paused(&conn, "u1", "t1", false, None).unwrap();
        let popped = pop_next_queued(&conn, "u1", "t1").unwrap().unwrap();
        assert_eq!(popped.id, c.id);
        assert_eq!(popped.status, QueuedPromptStatus::Dispatched);

        // Remove specific item
        assert!(remove_item(&conn, "u1", "t1", &a.id).unwrap());
        assert!(!remove_item(&conn, "u1", "t1", &a.id).unwrap());

        // Discard remaining
        let discarded = discard_all(&conn, "u1", "t1").unwrap();
        assert_eq!(discarded, 1);
        assert!(get_snapshot(&conn, "u1", "t1").unwrap().items.is_empty());
        assert_eq!(b.body, "second");
    }

    #[test]
    fn cross_user_isolation() {
        let conn = mem_conn();
        let item = enqueue(&conn, "u1", "m1", "t1", "secret").unwrap();
        assert!(get_snapshot(&conn, "u2", "t1").unwrap().items.is_empty());
        assert!(!remove_item(&conn, "u2", "t1", &item.id).unwrap());
        assert!(take_specific_queued(&conn, "u2", "t1", &item.id)
            .unwrap()
            .is_none());
        assert_eq!(get_snapshot(&conn, "u1", "t1").unwrap().items.len(), 1);
    }
}
