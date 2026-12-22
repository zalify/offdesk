use offdesk_protocol::{LocalTaskRef, LocalTaskRefRecord, DEFAULT_LOCAL_TASK_PREFIX};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS local_task_refs (
            local_ref TEXT PRIMARY KEY,
            seq INTEGER NOT NULL UNIQUE,
            session_id TEXT NOT NULL UNIQUE,
            title TEXT NOT NULL DEFAULT '',
            promoted_cloud_ref TEXT,
            promoted_list_id TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS local_task_ref_seq (
            prefix TEXT PRIMARY KEY,
            last_seq INTEGER NOT NULL DEFAULT 0
        );

        CREATE INDEX IF NOT EXISTS idx_local_task_refs_seq
            ON local_task_refs(seq DESC);
        ",
    )
}

fn map_record(row: &rusqlite::Row<'_>) -> rusqlite::Result<LocalTaskRefRecord> {
    let seq_i64: i64 = row.get(1)?;
    Ok(LocalTaskRefRecord {
        local_ref: row.get(0)?,
        seq: seq_i64.max(0) as u64,
        session_id: row.get(2)?,
        title: row.get(3)?,
        promoted_cloud_ref: row.get(4)?,
        promoted_list_id: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
    })
}

/// The next `ODK-*` number, taken: conversations and Bots' tasks share one count, so a ref
/// names one thing. Runs inside the caller's transaction.
pub(crate) fn take_seq(conn: &Connection) -> rusqlite::Result<i64> {
    conn.query_row(
        "INSERT INTO local_task_ref_seq (prefix, last_seq)
         VALUES (?1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM local_task_refs))
         ON CONFLICT(prefix) DO UPDATE SET last_seq = MAX(last_seq + 1, excluded.last_seq)
         RETURNING last_seq",
        params![DEFAULT_LOCAL_TASK_PREFIX],
        |r| r.get(0),
    )
}

/// Cloud gave a task `ODK-<seq>`: nothing here is numbered that, or less, from now on.
pub(crate) fn skip_to(conn: &Connection, seq: i64) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO local_task_ref_seq (prefix, last_seq) VALUES (?1, ?2)
         ON CONFLICT(prefix) DO UPDATE SET last_seq = MAX(last_seq, excluded.last_seq)",
        params![DEFAULT_LOCAL_TASK_PREFIX, seq],
    )?;
    Ok(())
}

/// Atomically returns the existing `ODK-*` record for `session_id`, or allocates
/// the next sequential `ODK-<n>` reference and persists it.
pub fn assign_or_get_local_task_ref(
    conn: &Connection,
    session_id: &str,
    title: Option<&str>,
) -> rusqlite::Result<LocalTaskRefRecord> {
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;

    let existing: Option<LocalTaskRefRecord> = tx
        .query_row(
            "SELECT local_ref, seq, session_id, title, promoted_cloud_ref, promoted_list_id, created_at, updated_at
             FROM local_task_refs
             WHERE session_id = ?1",
            params![session_id],
            map_record,
        )
        .optional()?;

    if let Some(mut rec) = existing {
        if let Some(new_title) = title.map(str::trim).filter(|t| !t.is_empty()) {
            if rec.title.is_empty() {
                let now = now_ms();
                tx.execute(
                    "UPDATE local_task_refs SET title = ?1, updated_at = ?2 WHERE local_ref = ?3",
                    params![new_title, now, rec.local_ref],
                )?;
                rec.title = new_title.to_string();
                rec.updated_at = now;
            }
        }
        tx.commit()?;
        return Ok(rec);
    }

    let next_seq = take_seq(&tx)?;
    let next_seq_u64 = next_seq as u64;
    let local_ref = LocalTaskRef::format_ref(DEFAULT_LOCAL_TASK_PREFIX, next_seq_u64);
    let clean_title = title.map(str::trim).unwrap_or("").to_string();
    let now = now_ms();

    tx.execute(
        "INSERT INTO local_task_refs
            (local_ref, seq, session_id, title, promoted_cloud_ref, promoted_list_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, NULL, NULL, ?5, ?5)",
        params![local_ref, next_seq, session_id, clean_title, now],
    )?;

    tx.commit()?;

    Ok(LocalTaskRefRecord {
        local_ref,
        seq: next_seq_u64,
        session_id: session_id.to_string(),
        title: clean_title,
        promoted_cloud_ref: None,
        promoted_list_id: None,
        created_at: now,
        updated_at: now,
    })
}

/// Returns all local task ref records ordered by `seq DESC`.
pub fn list_local_task_refs(conn: &Connection) -> rusqlite::Result<Vec<LocalTaskRefRecord>> {
    let mut stmt = conn.prepare(
        "SELECT local_ref, seq, session_id, title, promoted_cloud_ref, promoted_list_id, created_at, updated_at
         FROM local_task_refs
         ORDER BY seq DESC",
    )?;
    let rows = stmt
        .query_map([], map_record)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// Fetches a single local task ref record by its `local_ref` (e.g. `"ODK-1"`).
pub fn get_local_task_ref(
    conn: &Connection,
    local_ref: &str,
) -> rusqlite::Result<Option<LocalTaskRefRecord>> {
    conn.query_row(
        "SELECT local_ref, seq, session_id, title, promoted_cloud_ref, promoted_list_id, created_at, updated_at
         FROM local_task_refs
         WHERE local_ref = ?1",
        params![local_ref],
        map_record,
    )
    .optional()
}

/// Promotes a local task ref by recording the linked cloud reference and list ID.
/// Returns `Ok(None)` if `local_ref` does not exist.
pub fn promote_local_task_ref(
    conn: &Connection,
    local_ref: &str,
    cloud_ref: &str,
    cloud_list_id: &str,
) -> rusqlite::Result<Option<LocalTaskRefRecord>> {
    let now = now_ms();
    let updated = conn.execute(
        "UPDATE local_task_refs
         SET promoted_cloud_ref = ?1, promoted_list_id = ?2, updated_at = ?3
         WHERE local_ref = ?4",
        params![cloud_ref, cloud_list_id, now, local_ref],
    )?;
    if updated == 0 {
        return Ok(None);
    }
    get_local_task_ref(conn, local_ref)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_db(&conn).unwrap();
        conn
    }

    #[test]
    fn init_schema_is_idempotent() {
        let conn = mem_conn();
        let rec = assign_or_get_local_task_ref(&conn, "sess-1", Some("First")).unwrap();
        assert_eq!(rec.local_ref, "ODK-1");
        init_schema(&conn).unwrap();
        let fetched = get_local_task_ref(&conn, "ODK-1").unwrap().unwrap();
        assert_eq!(fetched.session_id, "sess-1");
    }

    #[test]
    fn assign_allocates_sequential_odk_refs_and_is_idempotent_per_session() {
        let conn = mem_conn();

        let first = assign_or_get_local_task_ref(&conn, "sess-a", Some("Build API")).unwrap();
        assert_eq!(first.local_ref, "ODK-1");
        assert_eq!(first.seq, 1);
        assert_eq!(first.title, "Build API");

        // Same session returns the existing ref without incrementing sequence.
        let again = assign_or_get_local_task_ref(&conn, "sess-a", Some("Other title")).unwrap();
        assert_eq!(again.local_ref, "ODK-1");
        assert_eq!(again.seq, 1);
        assert_eq!(again.title, "Build API");

        let second = assign_or_get_local_task_ref(&conn, "sess-b", None).unwrap();
        assert_eq!(second.local_ref, "ODK-2");
        assert_eq!(second.seq, 2);
        assert_eq!(second.title, "");

        // Backfilling empty title on existing session works without changing seq.
        let backfilled = assign_or_get_local_task_ref(&conn, "sess-b", Some("Late title")).unwrap();
        assert_eq!(backfilled.local_ref, "ODK-2");
        assert_eq!(backfilled.title, "Late title");

        let third = assign_or_get_local_task_ref(&conn, "sess-c", Some("Third")).unwrap();
        assert_eq!(third.local_ref, "ODK-3");
        assert_eq!(third.seq, 3);

        // Listed in seq DESC order.
        let listed = list_local_task_refs(&conn).unwrap();
        let refs: Vec<&str> = listed.iter().map(|r| r.local_ref.as_str()).collect();
        assert_eq!(refs, vec!["ODK-3", "ODK-2", "ODK-1"]);
    }

    #[test]
    fn promote_updates_cloud_ref_and_handles_missing() {
        let conn = mem_conn();
        assign_or_get_local_task_ref(&conn, "sess-1", Some("Ship feature")).unwrap();

        let missing = promote_local_task_ref(&conn, "ODK-999", "OFF-162", "list-1").unwrap();
        assert!(missing.is_none());

        let promoted = promote_local_task_ref(&conn, "ODK-1", "OFF-162", "list-42")
            .unwrap()
            .unwrap();
        assert_eq!(promoted.local_ref, "ODK-1");
        assert_eq!(promoted.promoted_cloud_ref.as_deref(), Some("OFF-162"));
        assert_eq!(promoted.promoted_list_id.as_deref(), Some("list-42"));

        let fetched = get_local_task_ref(&conn, "ODK-1").unwrap().unwrap();
        assert_eq!(fetched.promoted_cloud_ref.as_deref(), Some("OFF-162"));
        assert_eq!(fetched.promoted_list_id.as_deref(), Some("list-42"));
    }
}
