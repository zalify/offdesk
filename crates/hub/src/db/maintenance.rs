//! Periodic SQLite hygiene and compaction for Offdesk Hub.
//!
//! Keeps `webmux.db` and `webmux.db-wal` bounded so blue-green backups,
//! rehearsals, and SQLite page cache stay fast over months of operation:
//! - Prunes delivered `webhook_outbox` rows older than 24 hours and
//!   permanently failed rows older than 7 days (pending rows untouched).
//! - Prunes orphaned `draft_versions` (for deleted drafts) and caps version
//!   history per draft (latest 20 for normal drafts, latest 5 for large
//!   >256 KiB snapshots so large canvases/docs cannot bloat the DB).
//! - Prunes `agent_run_events` for ended runs older than 30 days.
//! - Runs `PRAGMA wal_checkpoint(TRUNCATE)` and `PRAGMA optimize`, and
//!   performs a one-shot `VACUUM` when free pages exceed 10% of the DB.

use rusqlite::{params, Connection};

use super::now_ms;

const WEBHOOK_OUTBOX_DELIVERED_RETENTION_MS: i64 = 24 * 60 * 60 * 1000;
const WEBHOOK_OUTBOX_FAILED_RETENTION_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const DRAFT_VERSION_KEEP_LATEST: i64 = 20;
const DRAFT_VERSION_LARGE_KEEP_LATEST: i64 = 5;
const DRAFT_VERSION_LARGE_BYTES: i64 = 256 * 1024;
const AGENT_RUN_EVENTS_RETENTION_MS: i64 = 30 * 24 * 60 * 60 * 1000;

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct MaintenanceReport {
    pub pruned_webhook_outbox: usize,
    pub pruned_orphan_draft_versions: usize,
    pub pruned_excess_draft_versions: usize,
    pub pruned_agent_run_events: usize,
    pub vacuumed: bool,
}

impl MaintenanceReport {
    pub fn total_pruned(&self) -> usize {
        self.pruned_webhook_outbox
            + self.pruned_orphan_draft_versions
            + self.pruned_excess_draft_versions
            + self.pruned_agent_run_events
    }
}

/// Run a safe, bounded database maintenance pass using the current wall-clock time.
pub fn run_db_maintenance(conn: &Connection) -> rusqlite::Result<MaintenanceReport> {
    run_db_maintenance_at(conn, now_ms())
}

pub fn run_db_maintenance_at(conn: &Connection, now: i64) -> rusqlite::Result<MaintenanceReport> {
    let mut report = MaintenanceReport::default();

    // 1. Prune already-delivered webhook outbox entries older than 24h and
    // permanently failed entries older than 7 days (pending rows are untouched).
    let delivered_cutoff = now.saturating_sub(WEBHOOK_OUTBOX_DELIVERED_RETENTION_MS);
    let failed_cutoff = now.saturating_sub(WEBHOOK_OUTBOX_FAILED_RETENTION_MS);
    report.pruned_webhook_outbox = conn.execute(
        "DELETE FROM webhook_outbox
         WHERE (delivered_at IS NOT NULL AND created_at < ?1)
            OR (failed_at IS NOT NULL AND created_at < ?2)",
        params![delivered_cutoff, failed_cutoff],
    )?;

    // 2. Prune orphaned draft_versions whose parent draft no longer exists.
    report.pruned_orphan_draft_versions = conn.execute(
        "DELETE FROM draft_versions
         WHERE draft_id NOT IN (SELECT id FROM drafts)",
        [],
    )?;

    // 3. Cap draft_versions per draft immediately: keep latest 20 for normal drafts,
    // and latest 5 for large (>256 KiB) snapshots so heavy docs/canvases stay bounded.
    report.pruned_excess_draft_versions = conn.execute(
        "DELETE FROM draft_versions
         WHERE id IN (
             SELECT id FROM (
                 SELECT id,
                        LENGTH(content) AS content_bytes,
                        ROW_NUMBER() OVER (PARTITION BY draft_id ORDER BY created_at DESC, rowid DESC) AS rn
                 FROM draft_versions
             )
             WHERE rn > ?1
                OR (content_bytes > ?2 AND rn > ?3)
         )",
        params![
            DRAFT_VERSION_KEEP_LATEST,
            DRAFT_VERSION_LARGE_BYTES,
            DRAFT_VERSION_LARGE_KEEP_LATEST,
        ],
    )?;

    // 4. Prune agent_run_events belonging to runs that ended more than 30 days ago.
    let run_events_cutoff = now.saturating_sub(AGENT_RUN_EVENTS_RETENTION_MS);
    report.pruned_agent_run_events = conn.execute(
        "DELETE FROM agent_run_events
         WHERE run_id IN (
             SELECT id FROM agent_runs
             WHERE ended_at IS NOT NULL AND ended_at < ?1
         )",
        params![run_events_cutoff],
    )?;

    // 5. Reclaim WAL and refresh query planner statistics.
    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA optimize;");

    // 6. Physically compact DB on disk when free pages exceed 10% (and at least 1 MiB).
    let page_count: i64 = conn
        .query_row("PRAGMA page_count", [], |r| r.get(0))
        .unwrap_or(0);
    let freelist_count: i64 = conn
        .query_row("PRAGMA freelist_count", [], |r| r.get(0))
        .unwrap_or(0);
    if page_count > 0 && freelist_count >= 256 && freelist_count * 10 >= page_count {
        if conn
            .execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);")
            .is_ok()
        {
            report.vacuumed = true;
        }
    }

    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn open_test_conn() -> Connection {
        let conn = Connection::open_in_memory().expect("open memory");
        db::init_db(&conn).expect("init_db");
        conn
    }

    #[test]
    fn maintenance_prunes_stale_outbox_excess_versions_and_old_run_events_while_preserving_active()
    {
        let conn = open_test_conn();
        let now = 2_000_000_000_000i64; // ms
        let old_ms = now - 40 * 24 * 60 * 60 * 1000;
        let two_days_ago_ms = now - 2 * 24 * 60 * 60 * 1000;
        let fresh_ms = now - 2 * 60 * 60 * 1000; // 2 hours ago

        // Seed user + integration + 4 webhook_outbox rows:
        // - e1: delivered 2 days ago -> pruned (>24h)
        // - e2: pending 40 days ago -> kept (undelivered)
        // - e3: delivered 2 hours ago -> kept (<24h)
        // - e4: failed 2 days ago -> kept (<7d)
        conn.execute(
            "INSERT INTO users (id, provider, provider_id, display_name, created_at) VALUES ('u1', 'local', 'u1', 'u1', ?1)",
            params![old_ms],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO integrations (id, user_id, name, kind, url, secret, created_at)
             VALUES ('int-1', 'u1', 'test', 'webhook', 'https://example.com', 'sec', ?1)",
            params![old_ms],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO webhook_outbox (integration_id, event_id, event_type, body, created_at, next_attempt_at, delivered_at)
             VALUES ('int-1', 'e1', 't', '{}', ?1, ?1, ?1)",
            params![two_days_ago_ms],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO webhook_outbox (integration_id, event_id, event_type, body, created_at, next_attempt_at, delivered_at)
             VALUES ('int-1', 'e2', 't', '{}', ?1, ?1, NULL)",
            params![old_ms],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO webhook_outbox (integration_id, event_id, event_type, body, created_at, next_attempt_at, delivered_at)
             VALUES ('int-1', 'e3', 't', '{}', ?1, ?1, ?1)",
            params![fresh_ms],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO webhook_outbox (integration_id, event_id, event_type, body, created_at, next_attempt_at, failed_at)
             VALUES ('int-1', 'e4', 't', '{}', ?1, ?1, ?1)",
            params![two_days_ago_ms],
        )
        .unwrap();

        // Seed 1 normal live draft (25 versions -> 20), 1 large live draft (8 x 300 KiB versions -> 5), + 1 orphan version.
        conn.execute(
            "INSERT INTO drafts (id, user_id, title, content, created_at, updated_at)
             VALUES ('d-live', 'u1', 'Live', 'body', ?1, ?2)",
            params![old_ms, fresh_ms],
        )
        .unwrap();
        for i in 0..25i64 {
            conn.execute(
                "INSERT INTO draft_versions (id, draft_id, user_id, title, content, created_at)
                 VALUES (?1, 'd-live', 'u1', 'Live', 'snap', ?2)",
                params![format!("v-{i}"), fresh_ms + i],
            )
            .unwrap();
        }
        conn.execute(
            "INSERT INTO drafts (id, user_id, title, content, created_at, updated_at)
             VALUES ('d-large', 'u1', 'Large', 'body', ?1, ?2)",
            params![old_ms, fresh_ms],
        )
        .unwrap();
        let large_body = "x".repeat(300 * 1024);
        for i in 0..8i64 {
            conn.execute(
                "INSERT INTO draft_versions (id, draft_id, user_id, title, content, created_at)
                 VALUES (?1, 'd-large', 'u1', 'Large', ?2, ?3)",
                params![format!("vl-{i}"), large_body, fresh_ms + i],
            )
            .unwrap();
        }
        conn.execute(
            "INSERT INTO draft_versions (id, draft_id, user_id, title, content, created_at)
             VALUES ('v-orphan', 'd-deleted', 'u1', 'Gone', 'snap', ?1)",
            params![fresh_ms],
        )
        .unwrap();

        // Seed 2 agent_runs (old ended + recent ended) with events.
        conn.execute(
            "INSERT INTO machines (id, user_id, name, machine_secret_hash, created_at)
             VALUES ('m1', 'u1', 'box', 'sec', ?1)",
            params![old_ms],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO agent_runs (id, machine_id, terminal_id, agent, cwd, status, started_at, updated_at, ended_at)
             VALUES ('r-old', 'm1', 't1', 'claude', '/tmp', 'done', ?1, ?1, ?1)",
            params![old_ms],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO agent_runs (id, machine_id, terminal_id, agent, cwd, status, started_at, updated_at, ended_at)
             VALUES ('r-new', 'm1', 't1', 'claude', '/tmp', 'done', ?1, ?1, ?1)",
            params![fresh_ms],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO agent_run_events (run_id, seq, kind, event_json, created_at)
             VALUES ('r-old', 1, 'step', '{}', ?1), ('r-new', 1, 'step', '{}', ?2)",
            params![old_ms, fresh_ms],
        )
        .unwrap();

        let report = run_db_maintenance_at(&conn, now).unwrap();
        assert_eq!(
            report.pruned_webhook_outbox, 1,
            "only >24h delivered outbox pruned"
        );
        assert_eq!(
            report.pruned_orphan_draft_versions, 1,
            "orphan version pruned"
        );
        assert_eq!(
            report.pruned_excess_draft_versions, 8,
            "normal 25->20 (5) + large 8->5 (3)"
        );
        assert_eq!(
            report.pruned_agent_run_events, 1,
            "only old ended run events pruned"
        );

        let remaining_outbox: i64 = conn
            .query_row("SELECT COUNT(*) FROM webhook_outbox", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remaining_outbox, 3);
        let remaining_versions: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM draft_versions WHERE draft_id = 'd-live'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(remaining_versions, 20);
        let remaining_large_versions: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM draft_versions WHERE draft_id = 'd-large'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(remaining_large_versions, 5);
        let remaining_events: i64 = conn
            .query_row("SELECT COUNT(*) FROM agent_run_events", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remaining_events, 1);
    }
}
