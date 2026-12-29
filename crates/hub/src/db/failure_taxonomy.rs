//! Canonical failure taxonomy (P0) and consecutive-failure deduplicated routine incidents (P2).
//!
//! Design invariant:
//! - Orthogonal dimensions: `FailureOrigin`, `FailureScope`, `FailureRecoverability`.
//! - Any unknown / unrecognized failure MUST map to `origin: FailureOrigin::Unknown` AND
//!   `recoverability: FailureRecoverability::Hard` — blocking blind retries WITHOUT blaming the Bot.
//! - Consecutive routine failures (>= 2) open a single deduplicated incident per
//!   `incident_key = "{bot_id}:{routine_id}"` without bumping `notified_at` on repeat failures,
//!   and auto-resolve on recovery (`status = 'done'`).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::bot_text::clean_text;

/// Maximum length of `latest_error` stored on an incident row.
const MAX_INCIDENT_ERROR_CHARS: usize = 500;
/// Threshold of trailing consecutive failed runs required to open a deduplicated incident.
pub const INCIDENT_CONSECUTIVE_THRESHOLD: i64 = 2;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum FailureOrigin {
    Infrastructure,
    Engine,
    BotMistake,
    UserConfig,
    Unknown,
}

impl FailureOrigin {
    pub fn as_str(&self) -> &'static str {
        match self {
            FailureOrigin::Infrastructure => "infrastructure",
            FailureOrigin::Engine => "engine",
            FailureOrigin::BotMistake => "bot_mistake",
            FailureOrigin::UserConfig => "user_config",
            FailureOrigin::Unknown => "unknown",
        }
    }

    pub fn from_str_lossy(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "infrastructure" => FailureOrigin::Infrastructure,
            "engine" => FailureOrigin::Engine,
            "bot_mistake" => FailureOrigin::BotMistake,
            "user_config" => FailureOrigin::UserConfig,
            _ => FailureOrigin::Unknown,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum FailureScope {
    System,
    Space,
    Bot,
    Routine,
    Session,
}

impl FailureScope {
    pub fn as_str(&self) -> &'static str {
        match self {
            FailureScope::System => "system",
            FailureScope::Space => "space",
            FailureScope::Bot => "bot",
            FailureScope::Routine => "routine",
            FailureScope::Session => "session",
        }
    }

    pub fn from_str_lossy(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "system" => FailureScope::System,
            "space" => FailureScope::Space,
            "bot" => FailureScope::Bot,
            "routine" => FailureScope::Routine,
            "session" => FailureScope::Session,
            _ => FailureScope::Routine,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum FailureRecoverability {
    Hard,
    Recoverable,
    Degrade,
}

impl FailureRecoverability {
    pub fn as_str(&self) -> &'static str {
        match self {
            FailureRecoverability::Hard => "hard",
            FailureRecoverability::Recoverable => "recoverable",
            FailureRecoverability::Degrade => "degrade",
        }
    }

    pub fn from_str_lossy(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "hard" => FailureRecoverability::Hard,
            "recoverable" => FailureRecoverability::Recoverable,
            "degrade" => FailureRecoverability::Degrade,
            _ => FailureRecoverability::Hard,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FailureClassification {
    pub origin: FailureOrigin,
    pub scope: FailureScope,
    pub recoverability: FailureRecoverability,
    pub code: String,
    pub summary: String,
}

/// Deterministically classify a routine/execution failure string into orthogonal taxonomy dimensions.
///
/// Order of precedence is chosen carefully so specific engine or bot-validation patterns
/// (e.g. `unknown model key MODEL_PLACEHOLDER_M532: model not found` or `invalid json`)
/// are never swallowed by broad user-config substrings (`not found`, `invalid`).
///
/// CRITICAL INVARIANT: Any unrecognized failure maps to
/// `origin: FailureOrigin::Unknown` and `recoverability: FailureRecoverability::Hard`.
pub fn classify_routine_failure(raw_error: &str, scope: FailureScope) -> FailureClassification {
    let cleaned = clean_text(raw_error, false);
    let lower = cleaned.to_ascii_lowercase();

    // 1. Engine / model errors (check before generic `not found` so model-not-found stays Engine)
    if lower.contains("model_placeholder_") || lower.contains("unknown model key") {
        return FailureClassification {
            origin: FailureOrigin::Engine,
            scope,
            recoverability: FailureRecoverability::Hard,
            code: "engine_unknown_model".to_string(),
            summary: "Engine rejected a stale or unknown model key".to_string(),
        };
    }
    if lower.contains("rate limit")
        || lower.contains("rate_limit")
        || lower.contains("429")
        || lower.contains("too many requests")
    {
        return FailureClassification {
            origin: FailureOrigin::Engine,
            scope,
            recoverability: FailureRecoverability::Recoverable,
            code: "engine_rate_limited".to_string(),
            summary: "Engine/provider rate limit reached".to_string(),
        };
    }
    if lower.contains("serverunavailable")
        || lower.contains("server unavailable")
        || lower.contains("service unavailable")
        || lower.contains("503")
    {
        return FailureClassification {
            origin: FailureOrigin::Engine,
            scope,
            recoverability: FailureRecoverability::Recoverable,
            code: "engine_server_unavailable".to_string(),
            summary: "Engine upstream service temporarily unavailable".to_string(),
        };
    }
    if lower.contains("context_length") || lower.contains("context length") {
        return FailureClassification {
            origin: FailureOrigin::Engine,
            scope,
            recoverability: FailureRecoverability::Hard,
            code: "engine_context_length".to_string(),
            summary: "Engine context length limit exceeded".to_string(),
        };
    }
    if lower.contains("failed to rebuild agent") {
        return FailureClassification {
            origin: FailureOrigin::Engine,
            scope,
            recoverability: FailureRecoverability::Hard,
            code: "engine_rebuild_failed".to_string(),
            summary: "Engine failed to rebuild agent session".to_string(),
        };
    }

    // 2. Infrastructure errors (node offline, network, timeouts, stale runs)
    if lower.contains("stale run") || lower.contains("no answer from the bot's machine") {
        return FailureClassification {
            origin: FailureOrigin::Infrastructure,
            scope,
            recoverability: FailureRecoverability::Recoverable,
            code: "infra_stale_run".to_string(),
            summary: "Routine run timed out with no answer from the node".to_string(),
        };
    }
    if lower.contains("node offline") || lower.contains("machine offline") {
        return FailureClassification {
            origin: FailureOrigin::Infrastructure,
            scope,
            recoverability: FailureRecoverability::Recoverable,
            code: "infra_node_offline".to_string(),
            summary: "Target machine node is offline".to_string(),
        };
    }
    if lower.contains("disconnected") {
        return FailureClassification {
            origin: FailureOrigin::Infrastructure,
            scope,
            recoverability: FailureRecoverability::Recoverable,
            code: "infra_disconnected".to_string(),
            summary: "Node or transport disconnected".to_string(),
        };
    }
    if lower.contains("connection reset") || lower.contains("broken pipe") {
        return FailureClassification {
            origin: FailureOrigin::Infrastructure,
            scope,
            recoverability: FailureRecoverability::Recoverable,
            code: "infra_connection_reset".to_string(),
            summary: "Network connection was reset".to_string(),
        };
    }
    if lower.contains("timeout") || lower.contains("timed out") {
        return FailureClassification {
            origin: FailureOrigin::Infrastructure,
            scope,
            recoverability: FailureRecoverability::Recoverable,
            code: "infra_timeout".to_string(),
            summary: "Execution timed out".to_string(),
        };
    }

    // 3. Explicit Bot / output validation mistakes (check `invalid json` before `invalid`)
    if lower.contains("empty answer") {
        return FailureClassification {
            origin: FailureOrigin::BotMistake,
            scope,
            recoverability: FailureRecoverability::Recoverable,
            code: "bot_empty_answer".to_string(),
            summary: "Bot returned an empty answer".to_string(),
        };
    }
    if lower.contains("invalid json") || lower.contains("malformed") {
        return FailureClassification {
            origin: FailureOrigin::BotMistake,
            scope,
            recoverability: FailureRecoverability::Recoverable,
            code: "bot_malformed_output".to_string(),
            summary: "Bot returned malformed or invalid JSON output".to_string(),
        };
    }
    if lower.contains("tool loop") {
        return FailureClassification {
            origin: FailureOrigin::BotMistake,
            scope,
            recoverability: FailureRecoverability::Recoverable,
            code: "bot_tool_loop".to_string(),
            summary: "Bot entered a repeated tool call loop".to_string(),
        };
    }
    if lower.contains("assertion failed") {
        return FailureClassification {
            origin: FailureOrigin::BotMistake,
            scope,
            recoverability: FailureRecoverability::Recoverable,
            code: "bot_assertion_failed".to_string(),
            summary: "Bot output failed validation assertion".to_string(),
        };
    }

    // 4. User configuration / credentials / permissions
    if lower.contains("api key") || lower.contains("api_key") {
        return FailureClassification {
            origin: FailureOrigin::UserConfig,
            scope,
            recoverability: FailureRecoverability::Hard,
            code: "config_api_key".to_string(),
            summary: "Missing or rejected API key configuration".to_string(),
        };
    }
    if lower.contains("unauthorized") || lower.contains("permission denied") {
        return FailureClassification {
            origin: FailureOrigin::UserConfig,
            scope,
            recoverability: FailureRecoverability::Hard,
            code: "config_permission_denied".to_string(),
            summary: "Permission denied or unauthorized credentials".to_string(),
        };
    }
    if lower.contains("not found") {
        return FailureClassification {
            origin: FailureOrigin::UserConfig,
            scope,
            recoverability: FailureRecoverability::Hard,
            code: "config_not_found".to_string(),
            summary: "Configured resource or path was not found".to_string(),
        };
    }
    if lower.contains("invalid") {
        return FailureClassification {
            origin: FailureOrigin::UserConfig,
            scope,
            recoverability: FailureRecoverability::Hard,
            code: "config_invalid".to_string(),
            summary: "Invalid user or routine configuration".to_string(),
        };
    }

    // 5. CRITICAL INVARIANT: Unknown failure -> origin=unknown, recoverability=hard (never blames Bot)
    FailureClassification {
        origin: FailureOrigin::Unknown,
        scope,
        recoverability: FailureRecoverability::Hard,
        code: "unknown_failure".to_string(),
        summary: "Unclassified failure (halted without blaming Bot)".to_string(),
    }
}

// --- Consecutive-Failure Deduplicated Incidents (P2) ------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RoutineIncidentSummary {
    pub id: String,
    pub space_id: Option<String>,
    pub bot_id: String,
    pub bot_name: String,
    pub bot_handle: String,
    pub routine_id: String,
    pub routine_name: String,
    pub status: String,
    pub consecutive_failures: i64,
    pub failure_origin: FailureOrigin,
    pub failure_scope: FailureScope,
    pub failure_recoverability: FailureRecoverability,
    pub failure_code: String,
    pub latest_run_id: Option<String>,
    pub latest_error: Option<String>,
    pub first_failed_at: i64,
    pub last_failed_at: i64,
    pub notified_at: Option<i64>,
    pub resolved_at: Option<i64>,
}

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bot_routine_incidents (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            space_id TEXT,
            bot_id TEXT NOT NULL,
            routine_id TEXT NOT NULL,
            incident_key TEXT NOT NULL,
            status TEXT NOT NULL,
            consecutive_failures INTEGER NOT NULL,
            failure_origin TEXT NOT NULL,
            failure_scope TEXT NOT NULL,
            failure_recoverability TEXT NOT NULL,
            failure_code TEXT NOT NULL,
            latest_run_id TEXT,
            latest_error TEXT,
            first_failed_at INTEGER NOT NULL,
            last_failed_at INTEGER NOT NULL,
            notified_at INTEGER,
            resolved_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_bot_routine_incidents_key_status
            ON bot_routine_incidents(incident_key, status);
        CREATE INDEX IF NOT EXISTS idx_bot_routine_incidents_user_status
            ON bot_routine_incidents(user_id, status, last_failed_at DESC);
        CREATE INDEX IF NOT EXISTS idx_bot_routine_incidents_space_status
            ON bot_routine_incidents(user_id, space_id, status, last_failed_at DESC);
        ",
    )
}

fn incident_key_for(bot_id: &str, routine_id: &str) -> String {
    format!("{bot_id}:{routine_id}")
}

fn truncate_clean_error(raw: &str) -> String {
    let cleaned = clean_text(raw, false);
    if cleaned.chars().count() > MAX_INCIDENT_ERROR_CHARS {
        let mut s: String = cleaned.chars().take(MAX_INCIDENT_ERROR_CHARS).collect();
        s.push('…');
        s
    } else {
        cleaned
    }
}

/// Count trailing consecutive `failed` runs for `routine_id` (ordered newest first across
/// completed `done` / `failed` runs) and return `(count, earliest_failed_at_in_streak)`.
fn trailing_consecutive_failures(
    conn: &Connection,
    routine_id: &str,
) -> rusqlite::Result<(i64, Option<i64>)> {
    let mut stmt = conn.prepare(
        "SELECT status, COALESCE(finished_at, started_at)
         FROM bot_routine_runs
         WHERE routine_id = ?1 AND status IN ('done', 'failed')
         ORDER BY slot DESC, COALESCE(finished_at, started_at) DESC, rowid DESC",
    )?;
    let rows = stmt.query_map(params![routine_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
    })?;
    let mut count = 0i64;
    let mut earliest: Option<i64> = None;
    for row in rows {
        let (status, ts) = row?;
        if status == "failed" {
            count += 1;
            earliest = Some(ts);
        } else {
            break;
        }
    }
    Ok((count, earliest))
}

/// Deterministic incident lifecycle hook called inside `bot_routines::finish_run_row` whenever
/// a run transitions to `done` or `failed`.
///
/// - On `done`: resolves any `open` incident for `(bot_id, routine_id)`.
/// - On `failed`: counts trailing consecutive `failed` runs for `routine_id`. When >= 2:
///   - Updates the existing `open` incident in place WITHOUT touching `notified_at` (zero duplicate alerts).
///   - Otherwise opens a new `open` incident with `notified_at = now`.
#[allow(clippy::too_many_arguments)]
pub fn record_routine_run_outcome(
    conn: &Connection,
    routine_id: &str,
    run_id: &str,
    status: &str,
    raw_error: &str,
    classification: Option<&FailureClassification>,
    now: i64,
) -> rusqlite::Result<()> {
    let meta: Option<(String, String, Option<String>)> = conn
        .query_row(
            "SELECT r.user_id, r.bot_id, b.space_id
             FROM bot_routines r
             LEFT JOIN terminal_bots b ON b.id = r.bot_id
             WHERE r.id = ?1",
            params![routine_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((user_id, bot_id, space_id)) = meta else {
        return Ok(());
    };
    let key = incident_key_for(&bot_id, routine_id);

    if status == "done" {
        conn.execute(
            "UPDATE bot_routine_incidents
             SET status = 'resolved', resolved_at = ?1
             WHERE incident_key = ?2 AND status = 'open'",
            params![now, key],
        )?;
        return Ok(());
    }

    if status != "failed" {
        return Ok(());
    }

    let (consecutive, earliest_failed_at) = trailing_consecutive_failures(conn, routine_id)?;
    if consecutive < INCIDENT_CONSECUTIVE_THRESHOLD {
        return Ok(());
    }

    let computed;
    let cls = match classification {
        Some(c) => c,
        None => {
            computed = classify_routine_failure(raw_error, FailureScope::Routine);
            &computed
        }
    };
    let clean_error = truncate_clean_error(raw_error);

    let existing_id: Option<String> = conn
        .query_row(
            "SELECT id FROM bot_routine_incidents
             WHERE incident_key = ?1 AND status = 'open'
             ORDER BY last_failed_at DESC, rowid DESC
             LIMIT 1",
            params![key],
            |r| r.get(0),
        )
        .optional()?;

    if let Some(incident_id) = existing_id {
        // Update telemetry in place — explicitly preserve `first_failed_at` and `notified_at`.
        conn.execute(
            "UPDATE bot_routine_incidents
             SET space_id = ?2,
                 consecutive_failures = ?3,
                 failure_origin = ?4,
                 failure_scope = ?5,
                 failure_recoverability = ?6,
                 failure_code = ?7,
                 latest_run_id = ?8,
                 latest_error = ?9,
                 last_failed_at = ?10
             WHERE id = ?1",
            params![
                incident_id,
                space_id,
                consecutive,
                cls.origin.as_str(),
                cls.scope.as_str(),
                cls.recoverability.as_str(),
                cls.code,
                run_id,
                clean_error,
                now,
            ],
        )?;
    } else {
        let incident_id = uuid::Uuid::new_v4().to_string();
        let first_failed_at = earliest_failed_at.unwrap_or(now).min(now);
        conn.execute(
            "INSERT INTO bot_routine_incidents (
                id, user_id, space_id, bot_id, routine_id, incident_key, status,
                consecutive_failures, failure_origin, failure_scope, failure_recoverability,
                failure_code, latest_run_id, latest_error, first_failed_at, last_failed_at,
                notified_at, resolved_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, 'open',
                ?7, ?8, ?9, ?10,
                ?11, ?12, ?13, ?14, ?15,
                ?15, NULL
            )",
            params![
                incident_id,
                user_id,
                space_id,
                bot_id,
                routine_id,
                key,
                consecutive,
                cls.origin.as_str(),
                cls.scope.as_str(),
                cls.recoverability.as_str(),
                cls.code,
                run_id,
                clean_error,
                first_failed_at,
                now,
            ],
        )?;
    }

    Ok(())
}

fn map_incident_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<RoutineIncidentSummary> {
    let origin_str: String = row.get(9)?;
    let scope_str: String = row.get(10)?;
    let rec_str: String = row.get(11)?;
    Ok(RoutineIncidentSummary {
        id: row.get(0)?,
        space_id: row.get(1)?,
        bot_id: row.get(2)?,
        bot_name: row.get(3)?,
        bot_handle: row.get(4)?,
        routine_id: row.get(5)?,
        routine_name: row.get(6)?,
        status: row.get(7)?,
        consecutive_failures: row.get(8)?,
        failure_origin: FailureOrigin::from_str_lossy(&origin_str),
        failure_scope: FailureScope::from_str_lossy(&scope_str),
        failure_recoverability: FailureRecoverability::from_str_lossy(&rec_str),
        failure_code: row.get(12)?,
        latest_run_id: row.get(13)?,
        latest_error: row.get(14)?,
        first_failed_at: row.get(15)?,
        last_failed_at: row.get(16)?,
        notified_at: row.get(17)?,
        resolved_at: row.get(18)?,
    })
}

const INCIDENT_SELECT: &str = "SELECT i.id, COALESCE(b.space_id, i.space_id), i.bot_id,
            COALESCE(b.name, ''), COALESCE(b.handle, ''),
            i.routine_id, COALESCE(r.name, ''), i.status, i.consecutive_failures,
            i.failure_origin, i.failure_scope, i.failure_recoverability, i.failure_code,
            i.latest_run_id, i.latest_error, i.first_failed_at, i.last_failed_at,
            i.notified_at, i.resolved_at
     FROM bot_routine_incidents i
     JOIN terminal_bots b ON b.id = i.bot_id
     LEFT JOIN bot_routines r ON r.id = i.routine_id";

/// List all open incidents for `user_id` (across non-archived Bots), newest failure first.
pub fn list_open_incidents_for_user(
    conn: &Connection,
    user_id: &str,
    limit: usize,
) -> rusqlite::Result<Vec<RoutineIncidentSummary>> {
    let mut stmt = conn.prepare(&format!(
        "{INCIDENT_SELECT}
         WHERE i.user_id = ?1
           AND i.status = 'open'
           AND b.archived_at IS NULL
         ORDER BY i.last_failed_at DESC, i.id ASC
         LIMIT ?2"
    ))?;
    let rows = stmt.query_map(params![user_id, limit as i64], map_incident_row)?;
    rows.collect()
}

/// List open incidents strictly scoped to `(owner_user_id, space_id)` (`None` = Default Space).
pub fn list_open_incidents_for_space(
    conn: &Connection,
    owner_user_id: &str,
    space_id: Option<&str>,
    limit: usize,
) -> rusqlite::Result<Vec<RoutineIncidentSummary>> {
    let mut stmt = conn.prepare(&format!(
        "{INCIDENT_SELECT}
         WHERE i.user_id = ?1
           AND i.status = 'open'
           AND b.archived_at IS NULL
           AND ((?2 IS NULL AND b.space_id IS NULL) OR b.space_id = ?2)
         ORDER BY i.last_failed_at DESC, i.id ASC
         LIMIT ?3"
    ))?;
    let rows = stmt.query_map(params![owner_user_id, space_id, limit as i64], map_incident_row)?;
    rows.collect()
}

/// List all incidents (open + resolved) for a specific routine, newest first.
pub fn list_incidents_for_routine(
    conn: &Connection,
    routine_id: &str,
) -> rusqlite::Result<Vec<RoutineIncidentSummary>> {
    let mut stmt = conn.prepare(&format!(
        "{INCIDENT_SELECT}
         WHERE i.routine_id = ?1
         ORDER BY i.last_failed_at DESC, i.rowid DESC"
    ))?;
    let rows = stmt.query_map(params![routine_id], map_incident_row)?;
    rows.collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn taxonomy_serializes_as_snake_case() {
        assert_eq!(
            serde_json::to_string(&FailureOrigin::BotMistake).unwrap(),
            "\"bot_mistake\""
        );
        assert_eq!(
            serde_json::to_string(&FailureOrigin::UserConfig).unwrap(),
            "\"user_config\""
        );
        assert_eq!(
            serde_json::to_string(&FailureOrigin::Unknown).unwrap(),
            "\"unknown\""
        );
        assert_eq!(
            serde_json::to_string(&FailureScope::Routine).unwrap(),
            "\"routine\""
        );
        assert_eq!(
            serde_json::to_string(&FailureRecoverability::Recoverable).unwrap(),
            "\"recoverable\""
        );
        assert_eq!(
            serde_json::to_string(&FailureRecoverability::Hard).unwrap(),
            "\"hard\""
        );
        assert_eq!(
            serde_json::to_string(&FailureRecoverability::Degrade).unwrap(),
            "\"degrade\""
        );
    }

    #[test]
    fn classifies_infrastructure_engine_bot_config_and_unknown_strictly() {
        // Infrastructure -> recoverable
        for msg in [
            "node offline while dispatching patrol",
            "transport disconnected unexpectedly",
            "request timed out after 30s",
            "upstream timeout",
            "TCP connection reset by peer",
            "stale run marked failed by hub",
            "no answer from the Bot's machine within 11 minutes (offline, or its node is too old for patrol/tidy)",
        ] {
            let c = classify_routine_failure(msg, FailureScope::Routine);
            assert_eq!(c.origin, FailureOrigin::Infrastructure, "msg={msg}");
            assert_eq!(c.recoverability, FailureRecoverability::Recoverable, "msg={msg}");
            assert_eq!(c.scope, FailureScope::Routine);
        }

        // Engine rate-limit / unavailable -> recoverable
        for msg in [
            "HTTP 429 Too Many Requests",
            "provider rate limit exceeded",
            "rpc error: ServerUnavailable",
        ] {
            let c = classify_routine_failure(msg, FailureScope::Routine);
            assert_eq!(c.origin, FailureOrigin::Engine, "msg={msg}");
            assert_eq!(c.recoverability, FailureRecoverability::Recoverable, "msg={msg}");
        }

        // Engine hard errors (including MODEL_PLACEHOLDER_* which also contains "not found")
        for msg in [
            "failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found",
            "unknown model key foo-bar",
            "context_length exceeded maximum 200k tokens",
            "Failed to rebuild agent after restart",
        ] {
            let c = classify_routine_failure(msg, FailureScope::Session);
            assert_eq!(c.origin, FailureOrigin::Engine, "msg={msg}");
            assert_eq!(c.recoverability, FailureRecoverability::Hard, "msg={msg}");
            assert_eq!(c.scope, FailureScope::Session);
        }

        // Bot mistakes -> recoverable (including `invalid json` not shadowed by `invalid`)
        for msg in [
            "bot returned empty answer",
            "response payload was malformed",
            "invalid json in tidy proposal",
            "aborted due to tool loop detected",
            "assertion failed on schema check",
        ] {
            let c = classify_routine_failure(msg, FailureScope::Bot);
            assert_eq!(c.origin, FailureOrigin::BotMistake, "msg={msg}");
            assert_eq!(c.recoverability, FailureRecoverability::Recoverable, "msg={msg}");
        }

        // User config -> hard
        for msg in [
            "workspace path not found",
            "invalid schedule parameter",
            "permission denied reading /etc/shadow",
            "401 unauthorized token",
            "missing api key for provider",
        ] {
            let c = classify_routine_failure(msg, FailureScope::Routine);
            assert_eq!(c.origin, FailureOrigin::UserConfig, "msg={msg}");
            assert_eq!(c.recoverability, FailureRecoverability::Hard, "msg={msg}");
        }

        // CRITICAL INVARIANT: unknown/unrecognized -> origin=unknown, recoverability=hard (never bot_mistake)
        for msg in [
            "mysterious cosmic ray bitflip 0xDEADBEEF",
            "segmentation fault in native addon",
            "",
            "something went sideways",
        ] {
            let c = classify_routine_failure(msg, FailureScope::Routine);
            assert_eq!(c.origin, FailureOrigin::Unknown, "msg={msg}");
            assert_eq!(c.recoverability, FailureRecoverability::Hard, "msg={msg}");
            assert_eq!(c.code, "unknown_failure");
        }
    }
}
