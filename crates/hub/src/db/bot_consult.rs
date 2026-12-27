//! Built-in Second Brain (`offdesk consult`) persistence, configuration, budget gating,
//! and deduplication helpers (pure SQL, zero LLM calls).

use offdesk_protocol::SecondBrainConfig;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use sha2::{Digest, Sha256};

use super::settings;

/// User-level default config key in `user_settings`.
pub const USER_CONFIG_KEY: &str = "second_brain.config";

/// Window within which an identical completed consult for the same `(user_id, bot_id)` is
/// treated as a duplicate and skipped during auto-consult (5 minutes).
pub const DEDUPE_WINDOW_MS: i64 = 5 * 60 * 1000;

/// Maximum characters stored in `question_preview`.
const QUESTION_PREVIEW_CHARS: usize = 160;

/// Maximum rows returned by `list_logs`.
const MAX_LOGS_LIMIT: usize = 200;

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bot_consult_logs (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            bot_id TEXT,
            terminal_id TEXT,
            task_ref TEXT,
            reason TEXT NOT NULL,
            question_hash TEXT NOT NULL,
            question_preview TEXT NOT NULL,
            caller_engine TEXT,
            consult_engine TEXT,
            consult_model TEXT,
            effort TEXT NOT NULL,
            status TEXT NOT NULL,
            duration_ms INTEGER NOT NULL DEFAULT 0,
            recommendation TEXT,
            blind_spots_count INTEGER NOT NULL DEFAULT 0,
            skip_reason TEXT,
            error TEXT,
            created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_bot_consult_logs_user_created
            ON bot_consult_logs(user_id, created_at DESC);

        CREATE INDEX IF NOT EXISTS idx_bot_consult_logs_task
            ON bot_consult_logs(user_id, bot_id, task_ref, created_at DESC);
        ",
    )
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ConsultLogRow {
    pub id: String,
    pub user_id: String,
    pub bot_id: Option<String>,
    pub terminal_id: Option<String>,
    pub task_ref: Option<String>,
    pub reason: String,
    pub question_hash: String,
    pub question_preview: String,
    pub caller_engine: Option<String>,
    pub consult_engine: Option<String>,
    pub consult_model: Option<String>,
    pub effort: String,
    pub status: String,
    pub duration_ms: i64,
    pub recommendation: Option<String>,
    pub blind_spots_count: i64,
    pub skip_reason: Option<String>,
    pub error: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct NewConsultLog<'a> {
    pub id: &'a str,
    pub user_id: &'a str,
    pub bot_id: Option<&'a str>,
    pub terminal_id: Option<&'a str>,
    pub task_ref: Option<&'a str>,
    pub reason: &'a str,
    pub question_hash: &'a str,
    pub question_preview: &'a str,
    pub caller_engine: Option<&'a str>,
    pub consult_engine: Option<&'a str>,
    pub consult_model: Option<&'a str>,
    pub effort: &'a str,
    pub status: &'a str,
    pub duration_ms: i64,
    pub recommendation: Option<&'a str>,
    pub blind_spots_count: i64,
    pub skip_reason: Option<&'a str>,
    pub error: Option<&'a str>,
    pub created_at: i64,
}

const LOG_COLUMNS: &str = "id, user_id, bot_id, terminal_id, task_ref, reason, question_hash, \
    question_preview, caller_engine, consult_engine, consult_model, effort, status, duration_ms, \
    recommendation, blind_spots_count, skip_reason, error, created_at";

fn log_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<ConsultLogRow> {
    Ok(ConsultLogRow {
        id: r.get(0)?,
        user_id: r.get(1)?,
        bot_id: r.get(2)?,
        terminal_id: r.get(3)?,
        task_ref: r.get(4)?,
        reason: r.get(5)?,
        question_hash: r.get(6)?,
        question_preview: r.get(7)?,
        caller_engine: r.get(8)?,
        consult_engine: r.get(9)?,
        consult_model: r.get(10)?,
        effort: r.get(11)?,
        status: r.get(12)?,
        duration_ms: r.get(13)?,
        recommendation: r.get(14)?,
        blind_spots_count: r.get(15)?,
        skip_reason: r.get(16)?,
        error: r.get(17)?,
        created_at: r.get(18)?,
    })
}

// --- config helpers ----------------------------------------------------------------------

pub fn bot_override_key(bot_id: &str) -> String {
    format!("second_brain.bot.{bot_id}")
}

pub fn get_user_config(conn: &Connection, user_id: &str) -> rusqlite::Result<SecondBrainConfig> {
    let raw = settings::get_user_setting(conn, user_id, USER_CONFIG_KEY)?;
    Ok(match raw {
        Some(json) => match serde_json::from_str::<SecondBrainConfig>(&json) {
            Ok(cfg) => cfg,
            Err(err) => {
                tracing::warn!(user_id = %user_id, error = %err, "Invalid second_brain.config JSON; falling back to default");
                SecondBrainConfig::default()
            }
        },
        None => SecondBrainConfig::default(),
    })
}

pub fn set_user_config(
    conn: &Connection,
    user_id: &str,
    config: &SecondBrainConfig,
) -> rusqlite::Result<()> {
    let json = serde_json::to_string(config).expect("SecondBrainConfig is serializable");
    settings::set_user_setting(conn, user_id, USER_CONFIG_KEY, &json)
}

pub fn get_bot_override(
    conn: &Connection,
    user_id: &str,
    bot_id: &str,
) -> rusqlite::Result<Option<SecondBrainConfig>> {
    let key = bot_override_key(bot_id);
    let raw = settings::get_user_setting(conn, user_id, &key)?;
    Ok(match raw {
        Some(json) => match serde_json::from_str::<SecondBrainConfig>(&json) {
            Ok(cfg) => Some(cfg),
            Err(err) => {
                tracing::warn!(user_id = %user_id, bot_id = %bot_id, error = %err, "Invalid per-bot second_brain override JSON; ignoring");
                None
            }
        },
        None => None,
    })
}

pub fn set_bot_override(
    conn: &Connection,
    user_id: &str,
    bot_id: &str,
    config: Option<&SecondBrainConfig>,
) -> rusqlite::Result<()> {
    let key = bot_override_key(bot_id);
    match config {
        Some(cfg) => {
            let json = serde_json::to_string(cfg).expect("SecondBrainConfig is serializable");
            settings::set_user_setting(conn, user_id, &key, &json)
        }
        None => settings::delete_user_setting(conn, user_id, &key),
    }
}

pub fn resolve_effective_config(
    conn: &Connection,
    user_id: &str,
    bot_id: Option<&str>,
) -> rusqlite::Result<SecondBrainConfig> {
    let (cfg, _) = resolve_config_with_override_flag(conn, user_id, bot_id)?;
    Ok(cfg)
}

/// Resolve the effective `SecondBrainConfig` together with whether a per-Bot override was
/// active for `bot_id`.
pub fn resolve_config_with_override_flag(
    conn: &Connection,
    user_id: &str,
    bot_id: Option<&str>,
) -> rusqlite::Result<(SecondBrainConfig, bool)> {
    if let Some(bid) = bot_id.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(override_cfg) = get_bot_override(conn, user_id, bid)? {
            return Ok((override_cfg, true));
        }
    }
    Ok((get_user_config(conn, user_id)?, false))
}

// --- budget & dedupe helpers -------------------------------------------------------------

/// Start of the current UTC day in milliseconds since the Unix epoch.
pub fn utc_midnight_ms(now_ms: i64) -> i64 {
    const DAY_MS: i64 = 86_400_000;
    now_ms.div_euclid(DAY_MS) * DAY_MS
}

/// Deterministic SHA-256 hex digest of a normalized consultation prompt for 5-minute dedupe.
pub fn hash_question(reason: &str, question: &str, options: &[String]) -> String {
    let normalize = |s: &str| -> String {
        s.split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase()
    };
    let mut hasher = Sha256::new();
    hasher.update(normalize(reason).as_bytes());
    hasher.update(b"\n");
    hasher.update(normalize(question).as_bytes());
    for opt in options {
        hasher.update(b"\nopt:");
        hasher.update(normalize(opt).as_bytes());
    }
    hex::encode(hasher.finalize())
}

/// Single-line preview of `question` capped at `QUESTION_PREVIEW_CHARS`.
pub fn preview_question(question: &str) -> String {
    let collapsed = question.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() > QUESTION_PREVIEW_CHARS {
        let head: String = collapsed.chars().take(QUESTION_PREVIEW_CHARS).collect();
        format!("{head}…")
    } else {
        collapsed
    }
}

/// Count completed consultations for `user_id` since UTC midnight of `now_ms`.
pub fn count_today_completed(
    conn: &Connection,
    user_id: &str,
    now_ms: i64,
) -> rusqlite::Result<u32> {
    let since = utc_midnight_ms(now_ms);
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM bot_consult_logs
         WHERE user_id = ?1 AND status = 'completed' AND created_at >= ?2",
        params![user_id, since],
        |r| r.get(0),
    )?;
    Ok(count.max(0) as u32)
}

/// Count completed consultations for the current task (scoped by `task_ref` when present,
/// otherwise by `terminal_id` without a `task_ref`).
pub fn count_task_completed(
    conn: &Connection,
    user_id: &str,
    bot_id: Option<&str>,
    task_ref: Option<&str>,
    terminal_id: Option<&str>,
) -> rusqlite::Result<u32> {
    let bot_id = bot_id.map(str::trim).filter(|s| !s.is_empty());
    let task_ref = task_ref.map(str::trim).filter(|s| !s.is_empty());
    let terminal_id = terminal_id.map(str::trim).filter(|s| !s.is_empty());

    let count: i64 = match (task_ref, bot_id, terminal_id) {
        (Some(tr), Some(bid), _) => conn.query_row(
            "SELECT COUNT(*) FROM bot_consult_logs
             WHERE user_id = ?1 AND bot_id = ?2 AND task_ref = ?3 AND status = 'completed'",
            params![user_id, bid, tr],
            |r| r.get(0),
        )?,
        (Some(tr), None, _) => conn.query_row(
            "SELECT COUNT(*) FROM bot_consult_logs
             WHERE user_id = ?1 AND task_ref = ?2 AND status = 'completed'",
            params![user_id, tr],
            |r| r.get(0),
        )?,
        (None, Some(bid), Some(tid)) => conn.query_row(
            "SELECT COUNT(*) FROM bot_consult_logs
             WHERE user_id = ?1 AND bot_id = ?2 AND terminal_id = ?3
               AND task_ref IS NULL AND status = 'completed'",
            params![user_id, bid, tid],
            |r| r.get(0),
        )?,
        (None, None, Some(tid)) => conn.query_row(
            "SELECT COUNT(*) FROM bot_consult_logs
             WHERE user_id = ?1 AND terminal_id = ?2
               AND task_ref IS NULL AND status = 'completed'",
            params![user_id, tid],
            |r| r.get(0),
        )?,
        (None, _, None) => 0,
    };
    Ok(count.max(0) as u32)
}

/// Whether an identical completed consultation (`question_hash`) already finished for this
/// `(user_id, bot_id)` within the last 5 minutes.
pub fn has_recent_duplicate(
    conn: &Connection,
    user_id: &str,
    bot_id: Option<&str>,
    question_hash: &str,
    now_ms: i64,
) -> rusqlite::Result<bool> {
    let since = now_ms.saturating_sub(DEDUPE_WINDOW_MS);
    let bot_id = bot_id.map(str::trim).filter(|s| !s.is_empty());
    let exists: i64 = match bot_id {
        Some(bid) => conn.query_row(
            "SELECT EXISTS(
                SELECT 1 FROM bot_consult_logs
                WHERE user_id = ?1 AND bot_id = ?2 AND question_hash = ?3
                  AND status = 'completed' AND created_at >= ?4
            )",
            params![user_id, bid, question_hash, since],
            |r| r.get(0),
        )?,
        None => conn.query_row(
            "SELECT EXISTS(
                SELECT 1 FROM bot_consult_logs
                WHERE user_id = ?1 AND bot_id IS NULL AND question_hash = ?2
                  AND status = 'completed' AND created_at >= ?3
            )",
            params![user_id, question_hash, since],
            |r| r.get(0),
        )?,
    };
    Ok(exists != 0)
}

// --- log CRUD ----------------------------------------------------------------------------

pub fn insert_log(conn: &Connection, log: &NewConsultLog<'_>) -> rusqlite::Result<ConsultLogRow> {
    conn.execute(
        "INSERT INTO bot_consult_logs (
            id, user_id, bot_id, terminal_id, task_ref, reason, question_hash, question_preview,
            caller_engine, consult_engine, consult_model, effort, status, duration_ms,
            recommendation, blind_spots_count, skip_reason, error, created_at
         ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
            ?9, ?10, ?11, ?12, ?13, ?14,
            ?15, ?16, ?17, ?18, ?19
         )",
        params![
            log.id,
            log.user_id,
            log.bot_id,
            log.terminal_id,
            log.task_ref,
            log.reason,
            log.question_hash,
            log.question_preview,
            log.caller_engine,
            log.consult_engine,
            log.consult_model,
            log.effort,
            log.status,
            log.duration_ms,
            log.recommendation,
            log.blind_spots_count,
            log.skip_reason,
            log.error,
            log.created_at,
        ],
    )?;
    conn.query_row(
        &format!("SELECT {LOG_COLUMNS} FROM bot_consult_logs WHERE id = ?1"),
        params![log.id],
        log_row,
    )
    .optional()?
    .ok_or(rusqlite::Error::QueryReturnedNoRows)
}

pub fn list_logs(
    conn: &Connection,
    user_id: &str,
    limit: usize,
) -> rusqlite::Result<Vec<ConsultLogRow>> {
    let limit = limit.clamp(1, MAX_LOGS_LIMIT) as i64;
    let mut stmt = conn.prepare(&format!(
        "SELECT {LOG_COLUMNS} FROM bot_consult_logs
         WHERE user_id = ?1
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?2"
    ))?;
    let rows = stmt.query_map(params![user_id, limit], log_row)?;
    rows.collect()
}

#[cfg(test)]
mod tests {
    use offdesk_protocol::{ConsultEffort, ConsultMode, ConsultPreferredEntry, RunAgent};
    use rusqlite::Connection;

    use super::*;

    fn test_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "u1", "test", "u1", "User 1", None, "admin").unwrap();
        crate::db::users::create_user(&conn, "u2", "test", "u2", "User 2", None, "user").unwrap();
        conn
    }

    #[test]
    fn config_defaults_and_user_update() {
        let conn = test_db();
        let cfg = get_user_config(&conn, "u1").unwrap();
        assert_eq!(cfg.mode, ConsultMode::Auto);
        assert_eq!(cfg.effort, ConsultEffort::High);
        assert!(cfg.allow_fallback);
        assert_eq!(cfg.max_per_task, 0);
        assert_eq!(cfg.daily_limit, 0);
        assert!(cfg.preferred.is_empty());

        let updated = SecondBrainConfig {
            mode: ConsultMode::Manual,
            sensitivity: offdesk_protocol::ConsultSensitivity::Balanced,
            preferred: vec![ConsultPreferredEntry {
                engine: RunAgent::Codex,
                model: Some("gpt-6.3-astra".into()),
            }],
            effort: ConsultEffort::Xhigh,
            allow_fallback: false,
            max_per_task: 2,
            daily_limit: 50,
        };
        set_user_config(&conn, "u1", &updated).unwrap();

        assert_eq!(get_user_config(&conn, "u1").unwrap(), updated);
        // Other user unaffected.
        assert_eq!(get_user_config(&conn, "u2").unwrap(), SecondBrainConfig::default());
    }

    #[test]
    fn per_bot_override_and_clear() {
        let conn = test_db();
        let user_cfg = SecondBrainConfig {
            mode: ConsultMode::Auto,
            effort: ConsultEffort::High,
            daily_limit: 15,
            ..SecondBrainConfig::default()
        };
        set_user_config(&conn, "u1", &user_cfg).unwrap();

        // Without override, resolves to user config.
        let (eff, is_override) = resolve_config_with_override_flag(&conn, "u1", Some("bot-1")).unwrap();
        assert_eq!(eff, user_cfg);
        assert!(!is_override);
        assert_eq!(get_bot_override(&conn, "u1", "bot-1").unwrap(), None);

        // Set per-bot override.
        let bot_cfg = SecondBrainConfig {
            mode: ConsultMode::Off,
            effort: ConsultEffort::Xhigh,
            ..SecondBrainConfig::default()
        };
        set_bot_override(&conn, "u1", "bot-1", Some(&bot_cfg)).unwrap();

        let (eff, is_override) = resolve_config_with_override_flag(&conn, "u1", Some("bot-1")).unwrap();
        assert_eq!(eff, bot_cfg);
        assert!(is_override);
        assert_eq!(resolve_effective_config(&conn, "u1", Some("bot-2")).unwrap(), user_cfg);

        // Clear override -> falls back to user config again.
        set_bot_override(&conn, "u1", "bot-1", None).unwrap();
        let (eff, is_override) = resolve_config_with_override_flag(&conn, "u1", Some("bot-1")).unwrap();
        assert_eq!(eff, user_cfg);
        assert!(!is_override);
    }

    #[test]
    fn daily_limit_task_limit_and_dedupe_queries() {
        let conn = test_db();
        let day_ms: i64 = 86_400_000;
        let today_start: i64 = 20_000 * day_ms; // exact UTC midnight
        let yesterday_ms = today_start - 1_000;
        let now = today_start + 600_000; // 10 minutes past midnight

        let h1 = hash_question("architecture", "Use SQLite or Postgres?", &["SQLite".into()]);
        let h1_same = hash_question("ARCHITECTURE", "  use   sqlite  or postgres? ", &["sqlite".into()]);
        assert_eq!(h1, h1_same);

        // Yesterday's completed log does not count toward today's daily limit.
        insert_log(
            &conn,
            &NewConsultLog {
                id: "c-yest",
                user_id: "u1",
                bot_id: Some("b1"),
                terminal_id: Some("t1"),
                task_ref: Some("ODK-1"),
                reason: "architecture",
                question_hash: &h1,
                question_preview: "Use SQLite or Postgres?",
                caller_engine: Some("claude"),
                consult_engine: Some("codex"),
                consult_model: Some("gpt-5"),
                effort: "high",
                status: "completed",
                duration_ms: 12_000,
                recommendation: Some("Keep SQLite"),
                blind_spots_count: 2,
                skip_reason: None,
                error: None,
                created_at: yesterday_ms,
            },
        )
        .unwrap();

        assert_eq!(count_today_completed(&conn, "u1", now).unwrap(), 0);
        assert!(!has_recent_duplicate(&conn, "u1", Some("b1"), &h1, now).unwrap());

        // Skipped and failed logs today do not count toward budgets or dedupe.
        for (id, status) in [("c-skip", "skipped"), ("c-fail", "failed")] {
            insert_log(
                &conn,
                &NewConsultLog {
                    id,
                    user_id: "u1",
                    bot_id: Some("b1"),
                    terminal_id: Some("t1"),
                    task_ref: Some("ODK-2"),
                    reason: "tradeoff",
                    question_hash: &h1,
                    question_preview: "Use SQLite or Postgres?",
                    caller_engine: Some("claude"),
                    consult_engine: None,
                    consult_model: None,
                    effort: "high",
                    status,
                    duration_ms: 0,
                    recommendation: None,
                    blind_spots_count: 0,
                    skip_reason: (status == "skipped").then_some("test"),
                    error: (status == "failed").then_some("boom"),
                    created_at: now - 10_000,
                },
            )
            .unwrap();
        }
        assert_eq!(count_today_completed(&conn, "u1", now).unwrap(), 0);
        assert_eq!(count_task_completed(&conn, "u1", Some("b1"), Some("ODK-2"), Some("t1")).unwrap(), 0);
        assert!(!has_recent_duplicate(&conn, "u1", Some("b1"), &h1, now).unwrap());

        // Completed log 2 minutes ago counts for today, task ODK-2, and 5-minute dedupe.
        insert_log(
            &conn,
            &NewConsultLog {
                id: "c-ok",
                user_id: "u1",
                bot_id: Some("b1"),
                terminal_id: Some("t1"),
                task_ref: Some("ODK-2"),
                reason: "architecture",
                question_hash: &h1,
                question_preview: "Use SQLite or Postgres?",
                caller_engine: Some("claude"),
                consult_engine: Some("codex"),
                consult_model: Some("gpt-5"),
                effort: "high",
                status: "completed",
                duration_ms: 25_000,
                recommendation: Some("Keep SQLite with WAL"),
                blind_spots_count: 3,
                skip_reason: None,
                error: None,
                created_at: now - 120_000,
            },
        )
        .unwrap();

        assert_eq!(count_today_completed(&conn, "u1", now).unwrap(), 1);
        assert_eq!(count_task_completed(&conn, "u1", Some("b1"), Some("ODK-2"), Some("t1")).unwrap(), 1);
        assert_eq!(count_task_completed(&conn, "u1", Some("b1"), Some("ODK-3"), Some("t1")).unwrap(), 0);
        assert!(has_recent_duplicate(&conn, "u1", Some("b1"), &h1, now).unwrap());
        // Different bot does not collide on dedupe.
        assert!(!has_recent_duplicate(&conn, "u1", Some("b2"), &h1, now).unwrap());
        // After 5 minutes + 1ms, dedupe expires.
        assert!(!has_recent_duplicate(&conn, "u1", Some("b1"), &h1, now - 120_000 + DEDUPE_WINDOW_MS + 1).unwrap());

        // Taskless terminal fallback counts completed rows where task_ref IS NULL.
        insert_log(
            &conn,
            &NewConsultLog {
                id: "c-notask",
                user_id: "u1",
                bot_id: None,
                terminal_id: Some("t-plain"),
                task_ref: None,
                reason: "stuck",
                question_hash: "other-hash",
                question_preview: "Why does build hang?",
                caller_engine: None,
                consult_engine: Some("codex"),
                consult_model: None,
                effort: "high",
                status: "completed",
                duration_ms: 9_000,
                recommendation: Some("Check lockfile"),
                blind_spots_count: 1,
                skip_reason: None,
                error: None,
                created_at: now - 1_000,
            },
        )
        .unwrap();
        assert_eq!(count_task_completed(&conn, "u1", None, None, Some("t-plain")).unwrap(), 1);
        assert_eq!(count_task_completed(&conn, "u1", None, None, None).unwrap(), 0);

        // list_logs returns newest first.
        let logs = list_logs(&conn, "u1", 10).unwrap();
        assert_eq!(logs.len(), 5);
        assert_eq!(logs[0].id, "c-notask");
        assert_eq!(logs[4].id, "c-yest");
    }
}
