//! Periodic SQLite hygiene and compaction for Offdesk Hub.
//!
//! Keeps `webmux.db` and `webmux.db-wal` bounded so blue-green backups,
//! rehearsals, and SQLite page cache stay fast over months of operation:
//! - Prunes delivered/failed `webhook_outbox` rows older than 7 days.
//! - Prunes orphaned `draft_versions` (for deleted drafts) and caps older
//!   versions beyond the latest 20 per draft (older than 7 days).
//! - Prunes `agent_run_events` for ended runs older than 30 days.
//! - Runs `PRAGMA wal_checkpoint(TRUNCATE)` and `PRAGMA optimize`, and
//!   performs a one-shot `VACUUM` when free pages exceed 10% of the DB.

use rusqlite::{params, Connection};

use super::now_ms;

const WEBHOOK_OUTBOX_RETENTION_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const DRAFT_VERSION_KEEP_LATEST: i64 = 20;
const DRAFT_VERSION_EXCESS_RETENTION_SECS: i64 = 7 * 24 * 60 * 60;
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

    // 1. Prune delivered or permanently failed webhook outbox entries older than 7 days.
    let outbox_cutoff = now.saturating_sub(WEBHOOK_OUTBOX_RETENTION_MS);
    report.pruned_webhook_outbox = conn.execute(
        "DELETE FROM webhook_outbox
         WHERE (delivered_at IS NOT NULL OR failed_at IS NOT NULL)
           AND created_at < ?1",
        params![outbox_cutoff],
    )?;

    // 2. Prune orphaned draft_versions whose parent draft no longer exists.
    report.pruned_orphan_draft_versions = conn.execute(
        "DELETE FROM draft_versions
         WHERE draft_id NOT IN (SELECT id FROM drafts)",
        [],
    )?;

    // 3. Cap draft_versions to the latest 20 per draft (only deleting older excess rows > 7 days).
    // `draft_versions.created_at` is stored in Unix seconds (handle ms defensively if any row uses ms).
    let now_secs = now / 1000;
    let version_cutoff_secs = now_secs.saturating_sub(DRAFT_VERSION_EXCESS_RETENTION_SECS);
    let version_cutoff_ms = now.saturating_sub(DRAFT_VERSION_EXCESS_RETENTION_SECS * 1000);
    report.pruned_excess_draft_versions = conn.execute(
        "DELETE FROM draft_versions
         WHERE id IN (
             SELECT id FROM (
                 SELECT id,
                        created_at,
                        ROW_NUMBER() OVER (PARTITION BY draft_id ORDER BY created_at DESC, rowid DESC) AS rn
                 FROM draft_versions
             )
             WHERE rn > ?1
               AND (
                   (created_at < 100000000000 AND created_at < ?2)
                   OR (created_at >= 100000000000 AND created_at < ?3)
               )
         )",
        params![DRAFT_VERSION_KEEP_LATEST, version_cutoff_secs, version_cutoff_ms],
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
        let old_s = old_ms / 1000;
        let recent_ms = now - 2 * 24 * 60 * 60 * 1000;
        let recent_s = recent_ms / 1000;

        // Seed user + integration + 3 webhook_outbox rows (old delivered, old pending, recent delivered).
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
            params![old_ms],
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
            params![recent_ms],
        )
        .unwrap();

        // Seed 1 live draft with 25 versions (5 recent + 20 old) + 1 orphan version.
        conn.execute(
            "INSERT INTO drafts (id, user_id, title, content, created_at, updated_at)
             VALUES ('d-live', 'u1', 'Live', 'body', ?1, ?2)",
            params![old_s, recent_s],
        )
        .unwrap();
        for i in 0..25i64 {
            let ts = if i < 20 { old_s + i } else { recent_s + i };
            conn.execute(
                "INSERT INTO draft_versions (id, draft_id, user_id, title, content, created_at)
                 VALUES (?1, 'd-live', 'u1', 'Live', 'snap', ?2)",
                params![format!("v-{i}"), ts],
            )
            .unwrap();
        }
        conn.execute(
            "INSERT INTO draft_versions (id, draft_id, user_id, title, content, created_at)
             VALUES ('v-orphan', 'd-deleted', 'u1', 'Gone', 'snap', ?1)",
            params![recent_s],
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
            params![recent_ms],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO agent_run_events (run_id, seq, kind, event_json, created_at)
             VALUES ('r-old', 1, 'step', '{}', ?1), ('r-new', 1, 'step', '{}', ?2)",
            params![old_ms, recent_ms],
        )
        .unwrap();

        let report = run_db_maintenance_at(&conn, now).unwrap();
        assert_eq!(
            report.pruned_webhook_outbox, 1,
            "only old delivered outbox pruned"
        );
        assert_eq!(
            report.pruned_orphan_draft_versions, 1,
            "orphan version pruned"
        );
        assert_eq!(
            report.pruned_excess_draft_versions, 5,
            "25 -> 20 versions capped"
        );
        assert_eq!(
            report.pruned_agent_run_events, 1,
            "only old ended run events pruned"
        );

        let remaining_outbox: i64 = conn
            .query_row("SELECT COUNT(*) FROM webhook_outbox", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remaining_outbox, 2);
        let remaining_versions: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM draft_versions WHERE draft_id = 'd-live'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(remaining_versions, 20);
        let remaining_events: i64 = conn
            .query_row("SELECT COUNT(*) FROM agent_run_events", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remaining_events, 1);
    }
}
