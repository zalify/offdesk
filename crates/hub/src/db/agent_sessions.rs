use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension};
use offdesk_protocol::{AgentKind, AgentModelInfo, AgentSessionInfo, AgentSessionStatus};

use super::now_ms;
use super::types::AgentSessionRow;

/// Events kept per session; older rows are trimmed on insert.
const EVENT_HISTORY_PER_SESSION: i64 = 5000;

pub fn kind_name(kind: AgentKind) -> &'static str {
    match kind {
        AgentKind::Claude => "claude",
        AgentKind::Codex => "codex",
        AgentKind::Antigravity => "antigravity",
        AgentKind::Grok => "grok",
        AgentKind::Kimi => "kimi",
    }
}

pub fn kind_from_name(name: &str) -> AgentKind {
    match name {
        "codex" => AgentKind::Codex,
        "antigravity" | "agy" => AgentKind::Antigravity,
        "grok" => AgentKind::Grok,
        "kimi" => AgentKind::Kimi,
        _ => AgentKind::Claude,
    }
}

pub fn status_name(status: AgentSessionStatus) -> &'static str {
    match status {
        AgentSessionStatus::Starting => "starting",
        AgentSessionStatus::Working => "working",
        AgentSessionStatus::Asked => "asked",
        AgentSessionStatus::Idle => "idle",
        AgentSessionStatus::Error => "error",
        AgentSessionStatus::Disconnected => "disconnected",
    }
}

/// Inverse of `status_name` for hydrating rows. Unknown values fall back to
/// Error rather than failing the whole query.
pub fn status_from_name(name: &str) -> AgentSessionStatus {
    match name {
        "starting" => AgentSessionStatus::Starting,
        "working" => AgentSessionStatus::Working,
        "asked" => AgentSessionStatus::Asked,
        "idle" => AgentSessionStatus::Idle,
        "disconnected" => AgentSessionStatus::Disconnected,
        _ => AgentSessionStatus::Error,
    }
}

pub fn row_to_info(row: &AgentSessionRow) -> AgentSessionInfo {
    AgentSessionInfo {
        id: row.id.clone(),
        machine_id: row.machine_id.clone(),
        agent_kind: kind_from_name(&row.agent_kind),
        cwd: row.cwd.clone(),
        title: row.title.clone(),
        status: status_from_name(&row.status),
        auto_run: row.auto_run,
        acp_session_id: row.acp_session_id.clone(),
        workspace_group_id: row.workspace_group_id.clone(),
        // Stored by the hub itself from validated machine updates; a
        // malformed row degrades to "no models" rather than failing reads.
        available_models: serde_json::from_str(&row.available_models).unwrap_or_default(),
        current_model_id: row.current_model_id.clone(),
        last_event_seq: row.last_event_seq.max(0) as u64,
        created_at_ms: row.created_at,
        space_id: row.space_id.clone(),
        handle: row.handle.clone(),
        persistent: if row.persistent { Some(true) } else { None },
        is_coordinator: row.is_coordinator,
    }
}

fn map_row(row: &rusqlite::Row) -> rusqlite::Result<AgentSessionRow> {
    Ok(AgentSessionRow {
        id: row.get(0)?,
        user_id: row.get(1)?,
        machine_id: row.get(2)?,
        agent_kind: row.get(3)?,
        cwd: row.get(4)?,
        title: row.get(5)?,
        status: row.get(6)?,
        auto_run: row.get::<_, i64>(7)? != 0,
        acp_session_id: row.get(8)?,
        workspace_group_id: row.get(9)?,
        available_models: row.get(10)?,
        current_model_id: row.get(11)?,
        requested_model_id: row.get(12)?,
        last_event_seq: row.get(13)?,
        created_at: row.get(14)?,
        updated_at: row.get(15)?,
        space_id: row.get(16)?,
        handle: row.get(17)?,
        soul_md: row.get(18)?,
        memory_md: row.get(19)?,
        persistent: row.get::<_, i64>(20).unwrap_or(0) != 0,
        is_coordinator: row.get::<_, i64>(21).unwrap_or(0) != 0,
    })
}

const COLUMNS: &str = "id, user_id, machine_id, agent_kind, cwd, title, status, auto_run, \
     acp_session_id, workspace_group_id, available_models, current_model_id, \
     requested_model_id, last_event_seq, created_at, updated_at, \
     space_id, handle, soul_md, memory_md, persistent, is_coordinator";

#[allow(clippy::too_many_arguments)]
pub fn insert_session(
    conn: &Connection,
    id: &str,
    user_id: &str,
    machine_id: &str,
    agent_kind: AgentKind,
    cwd: &str,
    title: &str,
    status: AgentSessionStatus,
    auto_run: bool,
    workspace_group_id: Option<&str>,
    requested_model_id: Option<&str>,
) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute(
        "INSERT INTO agent_sessions
            (id, user_id, machine_id, agent_kind, cwd, title, status, auto_run,
             workspace_group_id, requested_model_id, last_event_seq, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?11)",
        params![
            id,
            user_id,
            machine_id,
            kind_name(agent_kind),
            cwd,
            title,
            status_name(status),
            auto_run as i64,
            workspace_group_id,
            requested_model_id,
            now
        ],
    )?;
    Ok(())
}

pub fn find_session(conn: &Connection, id: &str) -> rusqlite::Result<Option<AgentSessionRow>> {
    let mut stmt = conn.prepare(&format!("SELECT {COLUMNS} FROM agent_sessions WHERE id = ?1"))?;
    let mut rows = stmt.query_map(params![id], map_row)?;
    match rows.next() {
        Some(row) => Ok(Some(row?)),
        None => Ok(None),
    }
}

pub fn find_sessions_by_user(
    conn: &Connection,
    user_id: &str,
) -> rusqlite::Result<Vec<AgentSessionRow>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM agent_sessions WHERE user_id = ?1 ORDER BY created_at ASC, id ASC"
    ))?;
    let rows = stmt.query_map(params![user_id], map_row)?;
    rows.collect()
}

/// All structured `agent_sessions` visible to `user_id`:
/// - every session owned by `user_id`, PLUS
/// - sessions in shared Spaces where `user_id` is an invited member (`space_members`),
///   either bound to an active Bot in that Space (`terminal_bots.structured_session_id` or
///   `terminal_bot_sessions`) or scoped to that Space (`agent_sessions.space_id`) and not
///   belonging to an archived Bot.
pub fn find_sessions_visible_to_user(
    conn: &Connection,
    user_id: &str,
) -> rusqlite::Result<Vec<AgentSessionRow>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS}
         FROM agent_sessions a
         WHERE a.user_id = ?1
            OR (
                a.user_id != ?1
                AND (
                    EXISTS (
                        SELECT 1
                        FROM terminal_bots tb
                        JOIN space_members sm ON sm.space_id = tb.space_id
                        WHERE sm.user_id = ?1
                          AND tb.archived_at IS NULL
                          AND tb.user_id = a.user_id
                          AND (
                              tb.structured_session_id = a.id
                              OR EXISTS (
                                  SELECT 1
                                  FROM terminal_bot_sessions tbs
                                  WHERE tbs.bot_id = tb.id AND tbs.terminal_id = a.id
                              )
                          )
                    )
                    OR (
                        a.space_id IS NOT NULL
                        AND EXISTS (
                            SELECT 1
                            FROM space_members sm
                            JOIN spaces s ON s.id = sm.space_id
                            WHERE sm.user_id = ?1
                              AND sm.space_id = a.space_id
                              AND s.user_id = a.user_id
                        )
                        AND NOT EXISTS (
                            SELECT 1
                            FROM terminal_bots tb2
                            WHERE tb2.archived_at IS NOT NULL
                              AND tb2.user_id = a.user_id
                              AND (
                                  tb2.structured_session_id = a.id
                                  OR tb2.terminal_id = a.id
                              )
                        )
                    )
                )
            )
         ORDER BY a.created_at ASC, a.id ASC"
    ))?;
    let rows = stmt.query_map(params![user_id], map_row)?;
    rows.collect()
}

/// Apply a machine-reported update; fields left `None` are unchanged.
#[allow(clippy::too_many_arguments)]
pub fn apply_update(
    conn: &Connection,
    id: &str,
    status: Option<AgentSessionStatus>,
    title: Option<&str>,
    acp_session_id: Option<&str>,
    available_models: Option<&[AgentModelInfo]>,
    current_model_id: Option<&str>,
) -> rusqlite::Result<()> {
    let now = now_ms();
    if let Some(status) = status {
        conn.execute(
            "UPDATE agent_sessions SET status = ?1, updated_at = ?2 WHERE id = ?3",
            params![status_name(status), now, id],
        )?;
    }
    if let Some(title) = title {
        conn.execute(
            "UPDATE agent_sessions SET title = ?1, updated_at = ?2 WHERE id = ?3",
            params![title, now, id],
        )?;
    }
    if let Some(acp_session_id) = acp_session_id {
        conn.execute(
            "UPDATE agent_sessions SET acp_session_id = ?1, updated_at = ?2 WHERE id = ?3",
            params![acp_session_id, now, id],
        )?;
    }
    if let Some(models) = available_models {
        let json = serde_json::to_string(models)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        conn.execute(
            "UPDATE agent_sessions SET available_models = ?1, updated_at = ?2 WHERE id = ?3",
            params![json, now, id],
        )?;
    }
    if let Some(model_id) = current_model_id {
        conn.execute(
            "UPDATE agent_sessions SET current_model_id = ?1, updated_at = ?2 WHERE id = ?3",
            params![model_id, now, id],
        )?;
    }
    Ok(())
}

pub fn set_status(
    conn: &Connection,
    id: &str,
    status: AgentSessionStatus,
) -> rusqlite::Result<()> {
    apply_update(conn, id, Some(status), None, None, None, None)
}

/// Persist the user's chosen model on the session row so both live snapshots
/// and subsequent auto-resumes after idle release/node restart remember it.
pub fn set_model(conn: &Connection, id: &str, model_id: &str) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute(
        "UPDATE agent_sessions
         SET requested_model_id = ?1, current_model_id = ?1, updated_at = ?2
         WHERE id = ?3",
        params![model_id, now, id],
    )?;
    Ok(())
}

/// Update the display title of a structured session (user rename or `offdesk chat title`).
pub fn set_title(conn: &Connection, id: &str, title: &str) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute(
        "UPDATE agent_sessions SET title = ?1, updated_at = ?2 WHERE id = ?3",
        params![title, now, id],
    )?;
    Ok(())
}

/// Clear the stored native/ACP conversation session reference so the next start
/// begins a clean conversation (used by `restart` with `fresh: true`).
pub fn clear_acp_session_id(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute(
        "UPDATE agent_sessions
         SET acp_session_id = NULL, updated_at = ?1
         WHERE id = ?2",
        params![now, id],
    )?;
    Ok(())
}

/// A machine-assigned event seq is only ever interesting if it advances the
/// stored watermark (a resumed session restarts its seq at 1).
pub fn bump_last_event_seq(conn: &Connection, id: &str, seq: u64) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE agent_sessions SET last_event_seq = MAX(last_event_seq, ?1), updated_at = ?2
         WHERE id = ?3",
        params![seq as i64, now_ms(), id],
    )?;
    Ok(())
}

pub fn last_event_seq(conn: &Connection, id: &str) -> rusqlite::Result<Option<u64>> {
    let row = conn.query_row(
        "SELECT last_event_seq FROM agent_sessions WHERE id = ?1",
        params![id],
        |row| row.get::<_, i64>(0),
    );
    match row {
        Ok(seq) => Ok(Some(seq.max(0) as u64)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(error) => Err(error),
    }
}

/// Deletes the session together with its events and seen markers.
pub fn delete_session(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM agent_session_events WHERE session_id = ?1",
        params![id],
    )?;
    conn.execute(
        "DELETE FROM agent_session_seen WHERE session_id = ?1",
        params![id],
    )?;
    conn.execute("DELETE FROM agent_sessions WHERE id = ?1", params![id])?;
    Ok(())
}

/// Error message persisted into `agent_session_events` when an in-flight
/// `working`/`starting` turn terminates abnormally without emitting `turn_ended`.
pub const INTERRUPTED_TURN_ERROR_MESSAGE: &str =
    "本轮生成被中断（服务重启或连接断开），未完整输出回复，请点击继续或重试。";

/// One session transitioned to `disconnected`, together with an optional
/// fallback `AgentEvent::Error` recorded when an in-flight turn was interrupted.
pub struct DisconnectedSessionOutcome {
    pub row: AgentSessionRow,
    pub interrupted_event: Option<(u64, serde_json::Value)>,
}

/// Result of reconciling a reconnecting machine's live `ExistingAgentSessions`
/// against SQLite.
pub struct ReconcileMachineSessionsOutcome {
    /// Sessions confirmed still alive on the node whose DB row was restored/updated.
    pub restored: Vec<AgentSessionRow>,
    /// Previously-live DB sessions NOT present on the node, now marked `disconnected`.
    pub disconnected: Vec<DisconnectedSessionOutcome>,
}

fn last_event_type(conn: &Connection, session_id: &str) -> rusqlite::Result<Option<String>> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT event_json FROM agent_session_events
             WHERE session_id = ?1 ORDER BY seq DESC LIMIT 1",
            params![session_id],
            |row| row.get(0),
        )
        .optional()?;
    Ok(raw.and_then(|json_str| {
        serde_json::from_str::<serde_json::Value>(&json_str)
            .ok()
            .and_then(|v| v.get("type").and_then(|t| t.as_str()).map(|s| s.to_string()))
    }))
}

/// If `row` was mid-turn (`working` or `starting`) and the event log does not
/// already end with `turn_ended` or `error`, append an explicit `error` event
/// so callers and Embed UI never see a silent mid-turn cutoff.
pub fn record_interrupted_turn_if_needed(
    conn: &Connection,
    row: &AgentSessionRow,
    custom_reason: Option<&str>,
) -> rusqlite::Result<Option<(u64, serde_json::Value)>> {
    if row.status != "working" && row.status != "starting" {
        return Ok(None);
    }
    if matches!(
        last_event_type(conn, &row.id)?.as_deref(),
        Some("turn_ended") | Some("error")
    ) {
        return Ok(None);
    }
    let next_seq = row.last_event_seq.max(0) as u64 + 1;
    let message = match custom_reason.map(str::trim).filter(|s| !s.is_empty()) {
        Some(reason) => format!("{INTERRUPTED_TURN_ERROR_MESSAGE}（{reason}）"),
        None => INTERRUPTED_TURN_ERROR_MESSAGE.to_string(),
    };
    let event = offdesk_protocol::AgentEvent::Error { message };
    let event_json = serde_json::to_string(&event).unwrap_or_else(|_| {
        format!(
            r#"{{"type":"error","message":"{}"}}"#,
            INTERRUPTED_TURN_ERROR_MESSAGE
        )
    });
    let event_value = serde_json::to_value(&event).unwrap_or_else(|_| {
        serde_json::json!({
            "type": "error",
            "message": INTERRUPTED_TURN_ERROR_MESSAGE,
        })
    });
    insert_event(conn, &row.id, next_seq, &event_json)?;
    bump_last_event_seq(conn, &row.id, next_seq)?;
    Ok(Some((next_seq, event_value)))
}

/// Mark every still-live session of a machine Disconnected, recording an
/// explicit interrupted-turn `error` event for any `working`/`starting` row
/// that had not yet received `turn_ended`.
pub fn mark_machine_sessions_disconnected_with_interruption(
    conn: &Connection,
    machine_id: &str,
) -> rusqlite::Result<Vec<DisconnectedSessionOutcome>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM agent_sessions
         WHERE machine_id = ?1 AND status IN ('starting', 'working', 'asked', 'idle')"
    ))?;
    let rows = stmt
        .query_map(params![machine_id], map_row)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let mut outcomes = Vec::with_capacity(rows.len());
    for row in rows {
        let interrupted_event = record_interrupted_turn_if_needed(conn, &row, None)?;
        let bumped_seq = interrupted_event
            .as_ref()
            .map(|(seq, _)| *seq as i64)
            .unwrap_or(row.last_event_seq);
        set_status(conn, &row.id, AgentSessionStatus::Disconnected)?;
        outcomes.push(DisconnectedSessionOutcome {
            row: AgentSessionRow {
                status: "disconnected".to_string(),
                last_event_seq: bumped_seq,
                ..row
            },
            interrupted_event,
        });
    }
    Ok(outcomes)
}

/// Reconcile a keepalive-capable node's `ExistingAgentSessions` report against
/// SQLite:
/// - Sessions still alive on the node keep/restore their live status and
///   `acp_session_id` without ever flashing `disconnected`.
/// - Previously-live DB sessions absent from `live` are marked `disconnected`,
///   and any that were mid-turn (`working`/`starting`) get an explicit error event.
pub fn reconcile_machine_live_sessions(
    conn: &Connection,
    machine_id: &str,
    live: &[offdesk_protocol::LiveAgentSessionSummary],
) -> rusqlite::Result<ReconcileMachineSessionsOutcome> {
    let live_by_id: HashMap<&str, &offdesk_protocol::LiveAgentSessionSummary> =
        live.iter().map(|s| (s.session_id.as_str(), s)).collect();

    let mut restored = Vec::new();
    for summary in live {
        if let Some(existing) = find_session(conn, &summary.session_id)? {
            if existing.machine_id != machine_id {
                continue;
            }
            let target_status_name = status_name(summary.status);
            let status_changed = existing.status != target_status_name;
            let acp_changed = summary
                .acp_session_id
                .as_deref()
                .map(|v| existing.acp_session_id.as_deref() != Some(v))
                .unwrap_or(false);
            if status_changed || acp_changed {
                apply_update(
                    conn,
                    &existing.id,
                    if status_changed {
                        Some(summary.status)
                    } else {
                        None
                    },
                    None,
                    if acp_changed {
                        summary.acp_session_id.as_deref()
                    } else {
                        None
                    },
                    None,
                    None,
                )?;
                if let Some(updated) = find_session(conn, &existing.id)? {
                    restored.push(updated);
                }
            }
        }
    }

    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM agent_sessions
         WHERE machine_id = ?1 AND status IN ('starting', 'working', 'asked', 'idle')"
    ))?;
    let active_rows = stmt
        .query_map(params![machine_id], map_row)?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut disconnected = Vec::new();
    for row in active_rows {
        if live_by_id.contains_key(row.id.as_str()) {
            continue;
        }
        let interrupted_event = record_interrupted_turn_if_needed(conn, &row, None)?;
        let bumped_seq = interrupted_event
            .as_ref()
            .map(|(seq, _)| *seq as i64)
            .unwrap_or(row.last_event_seq);
        set_status(conn, &row.id, AgentSessionStatus::Disconnected)?;
        disconnected.push(DisconnectedSessionOutcome {
            row: AgentSessionRow {
                status: "disconnected".to_string(),
                last_event_seq: bumped_seq,
                ..row
            },
            interrupted_event,
        });
    }

    Ok(ReconcileMachineSessionsOutcome {
        restored,
        disconnected,
    })
}

/// Mark every still-live session of a machine Disconnected; returns the
/// affected rows (post-update) so the caller can broadcast each change.
pub fn mark_machine_sessions_disconnected(
    conn: &Connection,
    machine_id: &str,
) -> rusqlite::Result<Vec<AgentSessionRow>> {
    Ok(mark_machine_sessions_disconnected_with_interruption(conn, machine_id)?
        .into_iter()
        .map(|o| o.row)
        .collect())
}

pub fn insert_event(
    conn: &Connection,
    session_id: &str,
    seq: u64,
    event_json: &str,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO agent_session_events (session_id, seq, event_json, created_at)
         VALUES (?1, ?2, ?3, ?4)",
        params![session_id, seq as i64, event_json, now_ms()],
    )?;
    // Trim to the newest EVENT_HISTORY_PER_SESSION rows for this session.
    conn.execute(
        "DELETE FROM agent_session_events
         WHERE session_id = ?1 AND seq <= (
             SELECT MAX(seq) FROM agent_session_events WHERE session_id = ?1
         ) - ?2",
        params![session_id, EVENT_HISTORY_PER_SESSION],
    )?;
    Ok(())
}

/// One page of the session's event log: (seq, event_json) pairs with
/// seq > from_seq, oldest first.
pub fn events_page(
    conn: &Connection,
    session_id: &str,
    from_seq: u64,
    limit: u64,
) -> rusqlite::Result<Vec<(u64, String)>> {
    let mut stmt = conn.prepare(
        "SELECT seq, event_json FROM agent_session_events
         WHERE session_id = ?1 AND seq > ?2 ORDER BY seq ASC LIMIT ?3",
    )?;
    let rows = stmt.query_map(params![session_id, from_seq as i64, limit as i64], |row| {
        Ok((row.get::<_, i64>(0)?.max(0) as u64, row.get::<_, String>(1)?))
    })?;
    rows.collect()
}

/// One page of the session's event log including Hub `created_at` epoch ms timestamps:
/// `(seq, event_json, created_at_ms)` with `seq > from_seq`, oldest first.
pub fn events_page_with_timestamps(
    conn: &Connection,
    session_id: &str,
    from_seq: u64,
    limit: u64,
) -> rusqlite::Result<Vec<(u64, String, i64)>> {
    let mut stmt = conn.prepare(
        "SELECT seq, event_json, created_at FROM agent_session_events
         WHERE session_id = ?1 AND seq > ?2 ORDER BY seq ASC LIMIT ?3",
    )?;
    let rows = stmt.query_map(params![session_id, from_seq as i64, limit as i64], |row| {
        Ok((
            row.get::<_, i64>(0)?.max(0) as u64,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?,
        ))
    })?;
    rows.collect()
}

/// Return the single most recent `(seq, event_json, created_at_ms)` recorded
/// in `agent_session_events` for `session_id`, if any.
pub fn latest_event_with_timestamp(
    conn: &Connection,
    session_id: &str,
) -> rusqlite::Result<Option<(u64, String, i64)>> {
    conn.query_row(
        "SELECT seq, event_json, created_at FROM agent_session_events
         WHERE session_id = ?1
         ORDER BY seq DESC
         LIMIT 1",
        params![session_id],
        |row| {
            Ok((
                row.get::<_, i64>(0)?.max(0) as u64,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
            ))
        },
    )
    .optional()
}

/// Advance the user's read cursor, monotonically (never decreases); returns
/// the effective cursor after the upsert.
pub fn upsert_seen(
    conn: &Connection,
    user_id: &str,
    session_id: &str,
    last_seen_seq: u64,
) -> rusqlite::Result<u64> {
    conn.execute(
        "INSERT INTO agent_session_seen (user_id, session_id, last_seen_seq)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(user_id, session_id) DO UPDATE SET
             last_seen_seq = MAX(last_seen_seq, excluded.last_seen_seq)",
        params![user_id, session_id, last_seen_seq as i64],
    )?;
    let seq = conn.query_row(
        "SELECT last_seen_seq FROM agent_session_seen WHERE user_id = ?1 AND session_id = ?2",
        params![user_id, session_id],
        |row| row.get::<_, i64>(0),
    )?;
    Ok(seq.max(0) as u64)
}

pub fn seen_by_user(conn: &Connection, user_id: &str) -> rusqlite::Result<HashMap<String, u64>> {
    let mut stmt = conn.prepare(
        "SELECT session_id, last_seen_seq FROM agent_session_seen WHERE user_id = ?1",
    )?;
    let rows = stmt.query_map(params![user_id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, i64>(1)?.max(0) as u64,
        ))
    })?;
    rows.collect()
}

#[cfg(test)]
mod tests {
    use rusqlite::Connection;

    use super::*;

    fn test_db() -> Connection {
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
        conn
    }

    fn insert_test_session(conn: &Connection, id: &str) {
        insert_session(
            conn,
            id,
            "user-a",
            "machine-a",
            AgentKind::Kimi,
            "/work/repo",
            "repo",
            AgentSessionStatus::Starting,
            true,
            None,
            None,
        )
        .unwrap();
    }

    #[test]
    fn session_round_trips_through_insert_and_find() {
        let conn = test_db();
        insert_test_session(&conn, "s-1");

        let row = find_session(&conn, "s-1").unwrap().unwrap();
        assert_eq!(row.user_id, "user-a");
        assert_eq!(row.agent_kind, "kimi");
        assert_eq!(row.status, "starting");
        assert!(row.auto_run);
        assert_eq!(row.last_event_seq, 0);

        let info = row_to_info(&row);
        assert_eq!(info.agent_kind, AgentKind::Kimi);
        assert_eq!(info.status, AgentSessionStatus::Starting);
        assert_eq!(info.title, "repo");

        assert!(find_session(&conn, "missing").unwrap().is_none());
    }

    #[test]
    fn apply_update_touches_only_given_fields() {
        let conn = test_db();
        insert_test_session(&conn, "s-1");

        apply_update(
            &conn,
            "s-1",
            Some(AgentSessionStatus::Working),
            None,
            Some("acp-9"),
            None,
            None,
        )
        .unwrap();
        let row = find_session(&conn, "s-1").unwrap().unwrap();
        assert_eq!(row.status, "working");
        assert_eq!(row.acp_session_id.as_deref(), Some("acp-9"));
        assert_eq!(row.title, "repo", "untouched fields stay");
    }

    #[test]
    fn model_state_round_trips_and_updates_partially() {
        let conn = test_db();
        insert_session(
            &conn,
            "s-1",
            "user-a",
            "machine-a",
            AgentKind::Kimi,
            "/work/repo",
            "repo",
            AgentSessionStatus::Starting,
            true,
            None,
            Some("kimi-code/k3"),
        )
        .unwrap();
        let row = find_session(&conn, "s-1").unwrap().unwrap();
        assert_eq!(row.requested_model_id.as_deref(), Some("kimi-code/k3"));
        assert_eq!(row.available_models, "[]");
        assert_eq!(row.current_model_id, None);

        let models = vec![
            AgentModelInfo {
                model_id: "kimi-code/k3".to_string(),
                name: "K3".to_string(),
                description: None,
            },
            AgentModelInfo {
                model_id: "kimi-code/k3-256k".to_string(),
                name: "K3-256k".to_string(),
                description: Some("long context".to_string()),
            },
        ];
        apply_update(&conn, "s-1", None, None, None, Some(&models), Some("kimi-code/k3"))
            .unwrap();
        let info = row_to_info(&find_session(&conn, "s-1").unwrap().unwrap());
        assert_eq!(info.available_models, models);
        assert_eq!(info.current_model_id.as_deref(), Some("kimi-code/k3"));

        // A status-only update leaves the model state alone.
        apply_update(
            &conn,
            "s-1",
            Some(AgentSessionStatus::Idle),
            None,
            None,
            None,
            None,
        )
        .unwrap();
        let info = row_to_info(&find_session(&conn, "s-1").unwrap().unwrap());
        assert_eq!(info.available_models.len(), 2);
        assert_eq!(info.status, AgentSessionStatus::Idle);
    }

    #[test]
    fn last_event_seq_never_moves_backwards() {
        let conn = test_db();
        insert_test_session(&conn, "s-1");

        bump_last_event_seq(&conn, "s-1", 5).unwrap();
        bump_last_event_seq(&conn, "s-1", 3).unwrap();
        assert_eq!(last_event_seq(&conn, "s-1").unwrap(), Some(5));
    }

    #[test]
    fn events_page_returns_ordered_events_after_from_seq() {
        let conn = test_db();
        insert_test_session(&conn, "s-1");
        for seq in 1..=5 {
            insert_event(&conn, "s-1", seq, &format!("{{\"seq\":{seq}}}")).unwrap();
        }

        let page = events_page(&conn, "s-1", 2, 2).unwrap();
        assert_eq!(
            page,
            vec![(3, "{\"seq\":3}".to_string()), (4, "{\"seq\":4}".to_string())]
        );

        // Re-inserting an existing seq is a no-op (INSERT OR IGNORE).
        insert_event(&conn, "s-1", 3, "{\"changed\":true}").unwrap();
        let page = events_page(&conn, "s-1", 2, 10).unwrap();
        assert_eq!(page[0].1, "{\"seq\":3}");
    }

    #[test]
    fn events_trim_to_the_newest_5000() {
        let conn = test_db();
        insert_test_session(&conn, "s-1");
        for seq in 1..=5001 {
            insert_event(&conn, "s-1", seq, "{}").unwrap();
        }
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM agent_session_events WHERE session_id = 's-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 5000);
        let page = events_page(&conn, "s-1", 0, 1).unwrap();
        assert_eq!(page[0].0, 2, "the oldest row was trimmed");
    }

    #[test]
    fn seen_is_monotonic_per_user() {
        let conn = test_db();
        insert_test_session(&conn, "s-1");

        assert_eq!(upsert_seen(&conn, "user-a", "s-1", 7).unwrap(), 7);
        assert_eq!(
            upsert_seen(&conn, "user-a", "s-1", 3).unwrap(),
            7,
            "a lower cursor never regresses the stored one"
        );

        let seen = seen_by_user(&conn, "user-a").unwrap();
        assert_eq!(seen.get("s-1"), Some(&7));
    }

    #[test]
    fn disconnect_marks_only_live_sessions() {
        let conn = test_db();
        insert_test_session(&conn, "s-live");
        insert_test_session(&conn, "s-error");
        set_status(&conn, "s-error", AgentSessionStatus::Error).unwrap();

        let changed = mark_machine_sessions_disconnected(&conn, "machine-a").unwrap();
        assert_eq!(changed.len(), 1);
        assert_eq!(changed[0].id, "s-live");
        assert_eq!(changed[0].status, "disconnected");

        assert_eq!(
            find_session(&conn, "s-live").unwrap().unwrap().status,
            "disconnected"
        );
        assert_eq!(
            find_session(&conn, "s-error").unwrap().unwrap().status,
            "error",
            "already-terminal sessions are untouched"
        );
    }

    #[test]
    fn delete_session_removes_events_and_seen_rows() {
        let conn = test_db();
        insert_test_session(&conn, "s-1");
        insert_event(&conn, "s-1", 1, "{}").unwrap();
        upsert_seen(&conn, "user-a", "s-1", 1).unwrap();

        delete_session(&conn, "s-1").unwrap();
        assert!(find_session(&conn, "s-1").unwrap().is_none());
        assert!(events_page(&conn, "s-1", 0, 10).unwrap().is_empty());
        assert!(seen_by_user(&conn, "user-a").unwrap().is_empty());
    }

    #[test]
    fn reconcile_keeps_live_sessions_and_records_interrupted_error_only_for_dead_working_turns() {
        let conn = test_db();
        // s-alive: still working on node after brief Hub restart
        insert_test_session(&conn, "s-alive");
        set_status(&conn, "s-alive", AgentSessionStatus::Working).unwrap();
        insert_event(&conn, "s-alive", 1, r#"{"type":"user_message","text":"hi"}"#).unwrap();
        bump_last_event_seq(&conn, "s-alive", 1).unwrap();

        // s-crashed: was working mid-turn, NOT reported by reconnecting node
        insert_test_session(&conn, "s-crashed");
        set_status(&conn, "s-crashed", AgentSessionStatus::Working).unwrap();
        insert_event(&conn, "s-crashed", 1, r#"{"type":"user_message","text":"analyze"}"#).unwrap();
        insert_event(&conn, "s-crashed", 2, r#"{"type":"tool_call_update","tool_call_id":"t1"}"#).unwrap();
        bump_last_event_seq(&conn, "s-crashed", 2).unwrap();

        // s-idle: finished normally before disconnect, NOT reported by node
        insert_test_session(&conn, "s-idle");
        set_status(&conn, "s-idle", AgentSessionStatus::Idle).unwrap();
        insert_event(&conn, "s-idle", 1, r#"{"type":"turn_ended","stop_reason":"end_turn"}"#).unwrap();
        bump_last_event_seq(&conn, "s-idle", 1).unwrap();

        let outcome = reconcile_machine_live_sessions(
            &conn,
            "machine-a",
            &[offdesk_protocol::LiveAgentSessionSummary {
                session_id: "s-alive".to_string(),
                status: AgentSessionStatus::Working,
                acp_session_id: Some("acp-live".to_string()),
                last_seq: 1,
            }],
        )
        .unwrap();

        // s-alive stayed working and got acp_session_id synced
        assert_eq!(outcome.restored.len(), 1);
        assert_eq!(outcome.restored[0].id, "s-alive");
        assert_eq!(find_session(&conn, "s-alive").unwrap().unwrap().status, "working");
        assert_eq!(
            find_session(&conn, "s-alive").unwrap().unwrap().acp_session_id.as_deref(),
            Some("acp-live")
        );
        assert_eq!(events_page(&conn, "s-alive", 0, 10).unwrap().len(), 1);

        // s-crashed became disconnected WITH an explicit error event at seq=3
        let crashed = outcome
            .disconnected
            .iter()
            .find(|d| d.row.id == "s-crashed")
            .expect("s-crashed disconnected");
        assert!(crashed.interrupted_event.is_some());
        assert_eq!(crashed.interrupted_event.as_ref().unwrap().0, 3);
        let crashed_events = events_page(&conn, "s-crashed", 0, 10).unwrap();
        assert_eq!(crashed_events.len(), 3);
        assert!(crashed_events[2].1.contains(r#""type":"error""#));

        // s-idle became disconnected WITHOUT any spurious error event
        let idle = outcome
            .disconnected
            .iter()
            .find(|d| d.row.id == "s-idle")
            .expect("s-idle disconnected");
        assert!(idle.interrupted_event.is_none());
        assert_eq!(events_page(&conn, "s-idle", 0, 10).unwrap().len(), 1);
    }
}
