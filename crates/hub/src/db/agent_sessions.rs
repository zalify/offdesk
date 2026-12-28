use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension};
use offdesk_protocol::{AgentKind, AgentModelInfo, AgentSessionInfo, AgentSessionStatus};

use super::now_ms;
use super::types::AgentSessionRow;
use super::write_tx::WriteTx;

/// High-water mark of event rows per session before non-destructive chunk
/// coalescing/pruning runs. Durable semantic events are never deleted.
const EVENT_HISTORY_PER_SESSION: i64 = 5000;
/// Low-water mark targeted when pruning old streaming chunk rows so trimming
/// does not rescan on every subsequent insert.
const EVENT_HISTORY_LOW_WATER: i64 = 4500;
/// Most recent completed turns whose streaming chunks stay untouched.
const PROTECTED_RECENT_TURNS: usize = 10;
/// Fallback tail rows kept untouched when fewer than `PROTECTED_RECENT_TURNS`
/// completed turns exist.
const PROTECTED_TAIL_ROWS: usize = 200;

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
        last_machine_seq: row.get::<_, i64>(22).unwrap_or(0),
        provider_session_cursor_seq: row.get::<_, i64>(23).unwrap_or(0),
    })
}

const COLUMNS: &str = "id, user_id, machine_id, agent_kind, cwd, title, status, auto_run, \
     acp_session_id, workspace_group_id, available_models, current_model_id, \
     requested_model_id, last_event_seq, created_at, updated_at, \
     space_id, handle, soul_md, memory_md, persistent, is_coordinator, \
     last_machine_seq, provider_session_cursor_seq";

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
/// Also resets `provider_session_cursor_seq` because a cursor is bound to a
/// specific provider session incarnation.
pub fn clear_acp_session_id(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute(
        "UPDATE agent_sessions
         SET acp_session_id = NULL, provider_session_cursor_seq = 0, updated_at = ?1
         WHERE id = ?2",
        params![now, id],
    )?;
    Ok(())
}

/// Reset the incarnation-scoped machine sequence watermark for `session_id` to 0.
/// Call on a new session incarnation (`AgentSessionStart` / `AgentSessionUpdate(Starting)`)
/// so a fresh provider/node process starting at seq 1 is never dropped by a stale
/// `last_machine_seq` from an earlier incarnation.
pub fn reset_machine_seq(conn: &Connection, session_id: &str) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute(
        "UPDATE agent_sessions SET last_machine_seq = 0, updated_at = ?1 WHERE id = ?2",
        params![now, session_id],
    )?;
    Ok(())
}

/// Atomically advance `last_machine_seq` when `machine_seq` is strictly newer
/// than the persisted watermark (used when Hub suppresses an echoed `UserMessage`
/// without inserting a duplicate event row). Returns `true` if `machine_seq` was
/// newer, `false` if it was a duplicate/replay (`machine_seq <= last_machine_seq`)
/// or the session does not exist.
pub fn advance_machine_seq_if_newer(
    conn: &Connection,
    session_id: &str,
    machine_seq: u64,
) -> rusqlite::Result<bool> {
    if machine_seq == 0 {
        return Ok(true);
    }
    let tx = WriteTx::begin(conn)?;
    let existing: Option<i64> = tx
        .query_row(
            "SELECT last_machine_seq FROM agent_sessions WHERE id = ?1",
            params![session_id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(last_mseq) = existing else {
        return Ok(false);
    };
    if machine_seq <= last_mseq.max(0) as u64 {
        return Ok(false);
    }
    tx.execute(
        "UPDATE agent_sessions SET last_machine_seq = ?1, updated_at = ?2 WHERE id = ?3",
        params![machine_seq as i64, now_ms(), session_id],
    )?;
    tx.commit()?;
    Ok(true)
}

/// Atomically persist the provider session cursor (`provider_session_cursor_seq`)
/// and optionally bind it to a new `acp_session_id`.
pub fn update_provider_session_cursor(
    conn: &Connection,
    session_id: &str,
    acp_session_id: Option<&str>,
    cursor_seq: u64,
) -> rusqlite::Result<()> {
    let tx = WriteTx::begin(conn)?;
    let now = now_ms();
    if let Some(acp_id) = acp_session_id {
        tx.execute(
            "UPDATE agent_sessions
             SET acp_session_id = ?1, provider_session_cursor_seq = ?2, updated_at = ?3
             WHERE id = ?4",
            params![acp_id, cursor_seq as i64, now, session_id],
        )?;
    } else {
        tx.execute(
            "UPDATE agent_sessions
             SET provider_session_cursor_seq = ?1, updated_at = ?2
             WHERE id = ?3",
            params![cursor_seq as i64, now, session_id],
        )?;
    }
    tx.commit()?;
    Ok(())
}

/// Atomically append an event to `agent_session_events`, advance Hub's
/// authoritative monotonic `last_event_seq`, update incarnation-scoped
/// `last_machine_seq` (when `machine_seq` is `Some`), and optionally update
/// `status` — all in ONE `IMMEDIATE` transaction.
///
/// - When `machine_seq` is `Some(mseq)` and `mseq > 0`: if `mseq <= last_machine_seq`,
///   returns `Ok(None)` without mutating state (idempotent dedup of replayed frames).
/// - Allocates Hub-authoritative monotonic `seq = last_event_seq + 1` independently
///   of machine seq resets so frontend cursors remain strictly monotonic.
/// - Never uses `INSERT OR IGNORE` so new events can never collide or be silently dropped.
pub fn append_event_tx(
    conn: &Connection,
    session_id: &str,
    machine_seq: Option<u64>,
    _event_type: &str,
    payload_json: &str,
    new_status: Option<&str>,
) -> rusqlite::Result<Option<u64>> {
    let tx = WriteTx::begin(conn)?;
    let watermarks: Option<(i64, i64)> = tx
        .query_row(
            "SELECT last_event_seq, last_machine_seq FROM agent_sessions WHERE id = ?1",
            params![session_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let Some((last_event_seq, last_machine_seq)) = watermarks else {
        return Ok(None);
    };

    if let Some(mseq) = machine_seq {
        if mseq > 0 && mseq <= last_machine_seq.max(0) as u64 {
            return Ok(None);
        }
    }

    let max_existing_seq: i64 = tx.query_row(
        "SELECT COALESCE(MAX(seq), 0) FROM agent_session_events WHERE session_id = ?1",
        params![session_id],
        |row| row.get(0),
    )?;
    let next_seq = last_event_seq.max(max_existing_seq).max(0) as u64 + 1;
    let now = now_ms();
    tx.execute(
        "INSERT INTO agent_session_events (session_id, seq, event_json, created_at)
         VALUES (?1, ?2, ?3, ?4)",
        params![session_id, next_seq as i64, payload_json, now],
    )?;

    let next_machine_seq = match machine_seq {
        Some(mseq) if mseq > 0 => mseq as i64,
        _ => last_machine_seq,
    };

    if let Some(status) = new_status {
        tx.execute(
            "UPDATE agent_sessions
             SET last_event_seq = ?1, last_machine_seq = ?2, status = ?3, updated_at = ?4
             WHERE id = ?5",
            params![next_seq as i64, next_machine_seq, status, now, session_id],
        )?;
    } else {
        tx.execute(
            "UPDATE agent_sessions
             SET last_event_seq = ?1, last_machine_seq = ?2, updated_at = ?3
             WHERE id = ?4",
            params![next_seq as i64, next_machine_seq, now, session_id],
        )?;
    }

    trim_session_events_non_destructive(&tx, session_id)?;
    tx.commit()?;
    Ok(Some(next_seq))
}

/// Find all distinct `machine_id`s that currently own at least one live
/// structured session (`starting`, `working`, `asked`, `idle`). Used at Hub
/// startup to arm disconnect grace timers for offline machines.
pub fn distinct_machine_ids_with_live_sessions(conn: &Connection) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT DISTINCT machine_id FROM agent_sessions
         WHERE status IN ('starting', 'working', 'asked', 'idle')
         ORDER BY machine_id ASC",
    )?;
    let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
    rows.collect()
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

/// Return the next turn's pre-turn workspace checkpoint key (`"turn-<N>"`),
/// where `<N>` is the number of `user_message` events currently recorded for
/// `session_id` (i.e. `turn-0` before the first user turn, `turn-1` before the
/// second, etc.).
pub fn next_turn_checkpoint_key(conn: &Connection, session_id: &str) -> rusqlite::Result<String> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM agent_session_events
         WHERE session_id = ?1
           AND json_extract(event_json, '$.type') = 'user_message'",
        params![session_id],
        |row| row.get(0),
    )?;
    Ok(format!("turn-{}", count.max(0)))
}

/// Target cut point resolved for rewinding a structured agent session to just
/// before a specific user turn.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StructuredRewindTarget {
    pub target_seq: u64,
    pub kept_user_turns: u32,
    pub text: String,
}

fn parse_user_message_seq(message_id: &str) -> Option<u64> {
    let trimmed = message_id.trim();
    for prefix in ["live-seq-", "seq-"] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            if let Ok(seq) = rest.parse::<u64>() {
                return Some(seq);
            }
        }
    }
    None
}

fn normalize_rewind_text(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Locate the user turn to cut before when rewinding a structured session.
///
/// Matches by exact `seq` parsed from `message_id` (`"seq-<N>"` or
/// `"live-seq-<N>"`) first when `text` is empty or matches after collapsing
/// whitespace; otherwise falls back to the latest `user_message` whose
/// whitespace-collapsed text matches `text`.
pub fn find_user_turn_cut_target(
    conn: &Connection,
    session_id: &str,
    message_id: &str,
    text: &str,
) -> rusqlite::Result<Option<StructuredRewindTarget>> {
    let mut stmt = conn.prepare(
        "SELECT seq, event_json FROM agent_session_events
         WHERE session_id = ?1
           AND json_extract(event_json, '$.type') = 'user_message'
         ORDER BY seq ASC",
    )?;
    let rows = stmt
        .query_map(params![session_id], |row| {
            Ok((row.get::<_, i64>(0)?.max(0) as u64, row.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut user_turns: Vec<(u64, String)> = Vec::with_capacity(rows.len());
    for (seq, raw) in rows {
        let extracted = serde_json::from_str::<offdesk_protocol::AgentEvent>(&raw)
            .ok()
            .and_then(|ev| match ev {
                offdesk_protocol::AgentEvent::UserMessage { text } => Some(text),
                _ => None,
            })
            .or_else(|| {
                serde_json::from_str::<serde_json::Value>(&raw)
                    .ok()
                    .and_then(|v| v.get("text").and_then(|t| t.as_str()).map(str::to_string))
            })
            .unwrap_or_default();
        user_turns.push((seq, extracted));
    }

    let wanted_seq = parse_user_message_seq(message_id);
    let norm_wanted = normalize_rewind_text(text);

    if let Some(seq) = wanted_seq {
        if let Some((idx, (row_seq, row_text))) = user_turns
            .iter()
            .enumerate()
            .find(|(_, (row_seq, _))| *row_seq == seq)
        {
            if norm_wanted.is_empty() || normalize_rewind_text(row_text) == norm_wanted {
                return Ok(Some(StructuredRewindTarget {
                    target_seq: *row_seq,
                    kept_user_turns: idx as u32,
                    text: row_text.clone(),
                }));
            }
        }
    }

    if !norm_wanted.is_empty() {
        if let Some((idx, (row_seq, row_text))) = user_turns
            .iter()
            .enumerate()
            .rev()
            .find(|(_, (_, row_text))| normalize_rewind_text(row_text) == norm_wanted)
        {
            return Ok(Some(StructuredRewindTarget {
                target_seq: *row_seq,
                kept_user_turns: idx as u32,
                text: row_text.clone(),
            }));
        }
    }

    Ok(None)
}

/// Atomically truncate durable structured session events and recorded decisions
/// at/after `cut_before_seq`, bind the rewound `acp_session_id` (or `None` for
/// Portable Rewind / turn-0 rewind), mark the session `disconnected`, and reset
/// incarnation watermarks (`last_machine_seq`, `provider_session_cursor_seq`)
/// while strictly preserving monotonic `last_event_seq`.
pub fn apply_structured_rewind_tx(
    conn: &Connection,
    session_id: &str,
    cut_before_seq: u64,
    new_acp_session_id: Option<&str>,
) -> rusqlite::Result<Option<AgentSessionRow>> {
    let tx = WriteTx::begin(conn)?;
    let exists: Option<i64> = tx
        .query_row(
            "SELECT 1 FROM agent_sessions WHERE id = ?1",
            params![session_id],
            |row| row.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Ok(None);
    }

    tx.execute(
        "DELETE FROM agent_session_events WHERE session_id = ?1 AND seq >= ?2",
        params![session_id, cut_before_seq as i64],
    )?;
    tx.execute(
        "DELETE FROM session_decisions WHERE session_id = ?1 AND source_seq >= ?2",
        params![session_id, cut_before_seq as i64],
    )?;

    let normalized_acp = new_acp_session_id
        .map(str::trim)
        .filter(|s| !s.is_empty());
    tx.execute(
        "UPDATE agent_sessions
         SET acp_session_id = ?1,
             status = 'disconnected',
             last_machine_seq = 0,
             provider_session_cursor_seq = 0,
             updated_at = ?2
         WHERE id = ?3",
        params![normalized_acp, now_ms(), session_id],
    )?;

    let updated = {
        let mut stmt =
            tx.prepare(&format!("SELECT {COLUMNS} FROM agent_sessions WHERE id = ?1"))?;
        let mut rows = stmt.query_map(params![session_id], map_row)?;
        match rows.next() {
            Some(row) => Some(row?),
            None => None,
        }
    };
    tx.commit()?;
    Ok(updated)
}

/// Deletes the session together with its events, decisions, and seen markers.
pub fn delete_session(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM agent_session_events WHERE session_id = ?1",
        params![id],
    )?;
    conn.execute(
        "DELETE FROM session_decisions WHERE session_id = ?1",
        params![id],
    )?;
    conn.execute(
        "DELETE FROM agent_session_seen WHERE session_id = ?1",
        params![id],
    )?;
    conn.execute("DELETE FROM agent_sessions WHERE id = ?1", params![id])?;
    Ok(())
}

/// A durable 3-part pre-compaction decision record (Ch 12: Decided / Why / Tried).
/// Re-injected verbatim across session recoveries and compactions — never re-summarized.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct SessionDecisionRow {
    pub id: String,
    pub session_id: String,
    pub decided: String,
    pub why: String,
    pub tried: String,
    pub source_seq: i64,
    pub created_at: String,
}

/// Persist a 3-part decision record (`decided`, `why`, `tried`) for `session_id`.
pub fn record_session_decision(
    conn: &Connection,
    session_id: &str,
    decided: &str,
    why: &str,
    tried: &str,
    source_seq: i64,
) -> rusqlite::Result<SessionDecisionRow> {
    let row = SessionDecisionRow {
        id: uuid::Uuid::new_v4().to_string(),
        session_id: session_id.to_string(),
        decided: decided.trim().to_string(),
        why: why.trim().to_string(),
        tried: tried.trim().to_string(),
        source_seq,
        created_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
    };
    let tx = WriteTx::begin(conn)?;
    tx.execute(
        "INSERT INTO session_decisions
            (id, session_id, decided, why, tried, source_seq, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            row.id,
            row.session_id,
            row.decided,
            row.why,
            row.tried,
            row.source_seq,
            row.created_at,
        ],
    )?;
    tx.commit()?;
    Ok(row)
}

/// Return up to `limit` most recent recorded decisions for `session_id`,
/// ordered chronologically (oldest first).
pub fn list_session_decisions(
    conn: &Connection,
    session_id: &str,
    limit: usize,
) -> rusqlite::Result<Vec<SessionDecisionRow>> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare(
        "SELECT id, session_id, decided, why, tried, source_seq, created_at
         FROM (
             SELECT id, session_id, decided, why, tried, source_seq, created_at, rowid AS _rid
             FROM session_decisions
             WHERE session_id = ?1
             ORDER BY created_at DESC, _rid DESC
             LIMIT ?2
         )
         ORDER BY created_at ASC, _rid ASC",
    )?;
    let rows = stmt.query_map(params![session_id, limit as i64], |row| {
        Ok(SessionDecisionRow {
            id: row.get(0)?,
            session_id: row.get(1)?,
            decided: row.get(2)?,
            why: row.get(3)?,
            tried: row.get(4)?,
            source_seq: row.get(5)?,
            created_at: row.get(6)?,
        })
    })?;
    rows.collect()
}

fn format_session_decisions_block(decisions: &[SessionDecisionRow]) -> String {
    let mut out = String::from("[Recorded Decisions — Preserve Verbatim]\n");
    for d in decisions {
        out.push_str("- Decided: ");
        out.push_str(&d.decided);
        out.push('\n');
        out.push_str("  Why: ");
        out.push_str(&d.why);
        out.push('\n');
        out.push_str("  Tried: ");
        if d.tried.is_empty() {
            out.push_str("(none)");
        } else {
            out.push_str(&d.tried);
        }
        out.push('\n');
    }
    out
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
    let Some(next_seq) = append_event_tx(conn, &row.id, None, "error", &event_json, None)? else {
        return Ok(None);
    };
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
    reconcile_machine_live_sessions_fenced(conn, machine_id, live, None, None)
}

/// Fenced variant of [`reconcile_machine_live_sessions`]:
/// - Never marks a session `disconnected` if it was created or updated strictly
///   after `connected_at_ms` OR is in `started_on_conn` (started over the current
///   connection). This prevents a delayed `ExistingAgentSessions` snapshot from
///   clobbering a concurrent `AgentSessionStart`.
pub fn reconcile_machine_live_sessions_fenced(
    conn: &Connection,
    machine_id: &str,
    live: &[offdesk_protocol::LiveAgentSessionSummary],
    connected_at_ms: Option<i64>,
    started_on_conn: Option<&std::collections::HashSet<String>>,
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
        if started_on_conn.is_some_and(|set| set.contains(&row.id)) {
            continue;
        }
        if let Some(conn_ts) = connected_at_ms {
            if row.updated_at > conn_ts || row.created_at > conn_ts {
                continue;
            }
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

/// Return the most recent `background_work` snapshot persisted for `session_id`
/// (empty if none exists). Used on page reload / session-view projection so
/// active subagents, bg tasks, crons, timers, and child threads survive refresh.
pub fn latest_background_work(
    conn: &Connection,
    session_id: &str,
) -> rusqlite::Result<Vec<offdesk_protocol::BackgroundWorkItem>> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT event_json FROM agent_session_events
             WHERE session_id = ?1
               AND json_extract(event_json, '$.type') = 'background_work'
             ORDER BY seq DESC
             LIMIT 1",
            params![session_id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(raw) = raw else {
        return Ok(Vec::new());
    };
    match serde_json::from_str::<offdesk_protocol::AgentEvent>(&raw) {
        Ok(offdesk_protocol::AgentEvent::BackgroundWork { items }) => Ok(items),
        _ => Ok(Vec::new()),
    }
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
    trim_session_events_non_destructive(conn, session_id)?;
    Ok(())
}

/// Non-destructive history trimming:
/// - NEVER deletes durable semantic events (`user_message`, `tool_call`,
///   `tool_call_update`, `question`, `question_resolved`, `plan`, `error`,
///   `turn_ended`, or any non-chunk event).
/// - NEVER renumbers `seq`.
/// - When row count exceeds `EVENT_HISTORY_PER_SESSION`, first deletes old
///   `thought_chunk` rows and coalesces consecutive `agent_message_chunk` runs
///   (in-place at the run's first `seq`) in turns older than the most recent
///   `PROTECTED_RECENT_TURNS` completed turns.
/// - If still over cap (e.g. a single massive streaming turn), applies the same
///   compaction to chunks older than the newest `PROTECTED_TAIL_ROWS` rows, and
///   finally prunes only oldest `agent_message_chunk` rows in the trim zone down
///   to `EVENT_HISTORY_LOW_WATER`.
pub fn trim_session_events_non_destructive(
    conn: &Connection,
    session_id: &str,
) -> rusqlite::Result<()> {
    trim_session_events_with_limits(
        conn,
        session_id,
        EVENT_HISTORY_PER_SESSION,
        EVENT_HISTORY_LOW_WATER,
        PROTECTED_RECENT_TURNS,
        PROTECTED_TAIL_ROWS,
    )
}

fn trim_session_events_with_limits(
    conn: &Connection,
    session_id: &str,
    cap: i64,
    low_water: i64,
    protected_turns: usize,
    protected_tail: usize,
) -> rusqlite::Result<()> {
    let total: i64 = conn.query_row(
        "SELECT COUNT(*) FROM agent_session_events WHERE session_id = ?1",
        params![session_id],
        |row| row.get(0),
    )?;
    if total <= cap {
        return Ok(());
    }

    let chunk_rows: i64 = conn.query_row(
        "SELECT COUNT(*) FROM agent_session_events
         WHERE session_id = ?1
           AND (event_json LIKE '%\"agent_message_chunk\"%' OR event_json LIKE '%\"thought_chunk\"%')",
        params![session_id],
        |row| row.get(0),
    )?;
    if chunk_rows == 0 {
        return Ok(());
    }

    let rows: Vec<(u64, String)> = {
        let mut stmt = conn.prepare(
            "SELECT seq, event_json FROM agent_session_events
             WHERE session_id = ?1 ORDER BY seq ASC",
        )?;
        let mapped = stmt.query_map(params![session_id], |row| {
            Ok((row.get::<_, i64>(0)?.max(0) as u64, row.get::<_, String>(1)?))
        })?;
        mapped.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let mut turn_ended_seqs: Vec<u64> = Vec::new();
    for (seq, raw) in &rows {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(raw) {
            if v.get("type").and_then(|t| t.as_str()) == Some("turn_ended") {
                turn_ended_seqs.push(*seq);
            }
        }
    }

    let turn_cutoff_seq = if turn_ended_seqs.len() > protected_turns {
        Some(turn_ended_seqs[turn_ended_seqs.len() - protected_turns - 1])
    } else {
        None
    };
    let tail_cutoff_seq = if rows.len() > protected_tail {
        Some(rows[rows.len() - protected_tail - 1].0)
    } else {
        None
    };

    let mut remaining = total;
    let mut surviving_chunk_seqs: Vec<u64> = Vec::new();

    if let Some(tc) = turn_cutoff_seq {
        let (deleted, kept_chunks) = compact_chunk_zone(conn, session_id, &rows, None, tc)?;
        remaining -= deleted as i64;
        surviving_chunk_seqs.extend(kept_chunks);
    }

    if remaining > cap {
        if let Some(tail_c) = tail_cutoff_seq {
            if turn_cutoff_seq.map_or(true, |tc| tail_c > tc) {
                let (deleted, kept_chunks) =
                    compact_chunk_zone(conn, session_id, &rows, turn_cutoff_seq, tail_c)?;
                remaining -= deleted as i64;
                surviving_chunk_seqs.extend(kept_chunks);
            }
        }
    }

    if remaining > cap && !surviving_chunk_seqs.is_empty() {
        let target = low_water.min(cap);
        for chunk_seq in surviving_chunk_seqs {
            if remaining <= target {
                break;
            }
            let affected = conn.execute(
                "DELETE FROM agent_session_events WHERE session_id = ?1 AND seq = ?2",
                params![session_id, chunk_seq as i64],
            )?;
            remaining -= affected as i64;
        }
    }

    Ok(())
}

/// Compact streaming chunks with `min_seq_exclusive < seq <= max_seq_inclusive`:
/// - Deletes `thought_chunk` rows.
/// - Coalesces consecutive `agent_message_chunk` runs (len >= 2) into the run's
///   first `seq` (preserving original `seq` and combined text) and deletes the
///   redundant subsequent chunk rows.
/// - Leaves all durable semantic events completely untouched.
/// Returns `(deleted_count, surviving_agent_message_chunk_seqs)`.
fn compact_chunk_zone(
    conn: &Connection,
    session_id: &str,
    rows: &[(u64, String)],
    min_seq_exclusive: Option<u64>,
    max_seq_inclusive: u64,
) -> rusqlite::Result<(usize, Vec<u64>)> {
    let mut to_delete: Vec<u64> = Vec::new();
    let mut to_update: Vec<(u64, String)> = Vec::new();
    let mut surviving_chunks: Vec<u64> = Vec::new();

    let mut run_first_seq: Option<u64> = None;
    let mut run_count: usize = 0;
    let mut run_text = String::new();

    let flush_run = |run_first_seq: &mut Option<u64>,
                     run_count: &mut usize,
                     run_text: &mut String,
                     to_update: &mut Vec<(u64, String)>,
                     surviving_chunks: &mut Vec<u64>| {
        if let Some(first_seq) = run_first_seq.take() {
            if *run_count >= 2 {
                let coalesced = offdesk_protocol::AgentEvent::AgentMessageChunk {
                    text: std::mem::take(run_text),
                };
                if let Ok(json) = serde_json::to_string(&coalesced) {
                    to_update.push((first_seq, json));
                }
            } else {
                run_text.clear();
            }
            surviving_chunks.push(first_seq);
            *run_count = 0;
        }
    };

    for (seq, raw) in rows {
        if let Some(min_seq) = min_seq_exclusive {
            if *seq <= min_seq {
                continue;
            }
        }
        if *seq > max_seq_inclusive {
            break;
        }
        let parsed = serde_json::from_str::<offdesk_protocol::AgentEvent>(raw).ok();
        match parsed {
            Some(offdesk_protocol::AgentEvent::ThoughtChunk { .. }) => {
                to_delete.push(*seq);
            }
            Some(offdesk_protocol::AgentEvent::AgentMessageChunk { text }) => {
                if run_first_seq.is_none() {
                    run_first_seq = Some(*seq);
                    run_count = 1;
                    run_text.push_str(&text);
                } else {
                    run_count += 1;
                    run_text.push_str(&text);
                    to_delete.push(*seq);
                }
            }
            _ => {
                flush_run(
                    &mut run_first_seq,
                    &mut run_count,
                    &mut run_text,
                    &mut to_update,
                    &mut surviving_chunks,
                );
            }
        }
    }
    flush_run(
        &mut run_first_seq,
        &mut run_count,
        &mut run_text,
        &mut to_update,
        &mut surviving_chunks,
    );

    for (seq, json) in to_update {
        conn.execute(
            "UPDATE agent_session_events SET event_json = ?1 WHERE session_id = ?2 AND seq = ?3",
            params![json, session_id, seq as i64],
        )?;
    }
    let mut deleted = 0usize;
    for seq in to_delete {
        deleted += conn.execute(
            "DELETE FROM agent_session_events WHERE session_id = ?1 AND seq = ?2",
            params![session_id, seq as i64],
        )?;
    }

    Ok((deleted, surviving_chunks))
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    if max_chars == 0 {
        return String::new();
    }
    let count = text.chars().count();
    if count <= max_chars {
        return text.to_string();
    }
    if max_chars <= 3 {
        return text.chars().take(max_chars).collect();
    }
    let mut out: String = text.chars().take(max_chars - 3).collect();
    out.push_str("...");
    out
}

/// Reconstruct a bounded one-time recovery summary of recent user prompts,
/// assistant replies, tool outcomes, questions/decisions, plans, and errors
/// from durable `agent_session_events`, along with the `max_seq` watermark
/// (`sent_up_to_seq`, captured BEFORE dispatch).
///
/// Any recorded `session_decisions` for `session_id` are ALWAYS injected
/// verbatim at the top of the recovery block (`[Recorded Decisions — Preserve Verbatim]`)
/// before the rolling turn tail, and are never re-summarized or truncated away
/// by long chat history.
///
/// Returns `Ok(None)` when `max_chars == 0` or the session has neither recorded
/// decisions nor meaningful durable history to replay.
pub fn build_lost_session_replay_context(
    conn: &Connection,
    session_id: &str,
    max_chars: usize,
) -> rusqlite::Result<Option<(String, u64)>> {
    if max_chars == 0 {
        return Ok(None);
    }

    const REPLAY_SCAN_LIMIT: i64 = 2000;
    const REPLAY_DECISIONS_LIMIT: usize = 100;
    let decisions = list_session_decisions(conn, session_id, REPLAY_DECISIONS_LIMIT)?;

    let mut rows: Vec<(u64, String)> = {
        let mut stmt = conn.prepare(
            "SELECT seq, event_json FROM agent_session_events
             WHERE session_id = ?1
             ORDER BY seq DESC
             LIMIT ?2",
        )?;
        let mapped = stmt.query_map(params![session_id, REPLAY_SCAN_LIMIT], |row| {
            Ok((row.get::<_, i64>(0)?.max(0) as u64, row.get::<_, String>(1)?))
        })?;
        mapped.collect::<rusqlite::Result<Vec<_>>>()?
    };
    if rows.is_empty() && decisions.is_empty() {
        return Ok(None);
    }

    let max_seq = rows
        .first()
        .map(|(seq, _)| *seq)
        .unwrap_or_else(|| {
            decisions
                .iter()
                .map(|d| d.source_seq.max(0) as u64)
                .max()
                .unwrap_or(0)
        });
    rows.reverse();

    struct ToolEntryMeta {
        entry_idx: usize,
        title: String,
        status: String,
    }

    let mut entries: Vec<String> = Vec::new();
    let mut assistant_buf = String::new();
    let mut tool_meta: HashMap<String, ToolEntryMeta> = HashMap::new();
    let mut question_idx: HashMap<String, usize> = HashMap::new();

    let flush_assistant = |buf: &mut String, entries: &mut Vec<String>| {
        let trimmed = buf.trim();
        if !trimmed.is_empty() {
            entries.push(format!("[Assistant]: {}", truncate_chars(trimmed, 1600)));
        }
        buf.clear();
    };

    for (_, raw) in &rows {
        let Ok(event) = serde_json::from_str::<offdesk_protocol::AgentEvent>(raw) else {
            continue;
        };
        match event {
            offdesk_protocol::AgentEvent::UserMessage { text } => {
                flush_assistant(&mut assistant_buf, &mut entries);
                let trimmed = text.trim();
                if !trimmed.is_empty() {
                    entries.push(format!("[User]: {}", truncate_chars(trimmed, 1200)));
                }
            }
            offdesk_protocol::AgentEvent::AgentMessageChunk { text } => {
                assistant_buf.push_str(&text);
            }
            offdesk_protocol::AgentEvent::ThoughtChunk { .. } => {}
            offdesk_protocol::AgentEvent::ToolCall {
                tool_call_id,
                title,
                kind,
                status,
            } => {
                flush_assistant(&mut assistant_buf, &mut entries);
                let label = match kind.as_deref().filter(|k| !k.is_empty()) {
                    Some(k) => format!("{title} [{k}]"),
                    None => title.clone(),
                };
                let idx = entries.len();
                entries.push(format!("[Tool]: {label} ({status})"));
                tool_meta.insert(
                    tool_call_id,
                    ToolEntryMeta {
                        entry_idx: idx,
                        title: label,
                        status,
                    },
                );
            }
            offdesk_protocol::AgentEvent::ToolCallUpdate {
                tool_call_id,
                status,
                content,
            } => {
                let content_snippet = content
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| truncate_chars(s, 240));
                if let Some(meta) = tool_meta.get_mut(&tool_call_id) {
                    if let Some(st) = status {
                        meta.status = st;
                    }
                    let line = match content_snippet {
                        Some(snippet) => {
                            format!("[Tool]: {} ({}) — {}", meta.title, meta.status, snippet)
                        }
                        None => format!("[Tool]: {} ({})", meta.title, meta.status),
                    };
                    entries[meta.entry_idx] = line;
                } else {
                    flush_assistant(&mut assistant_buf, &mut entries);
                    let st = status.unwrap_or_else(|| "updated".to_string());
                    let line = match content_snippet {
                        Some(snippet) => format!("[Tool {tool_call_id}]: ({st}) — {snippet}"),
                        None => format!("[Tool {tool_call_id}]: ({st})"),
                    };
                    let idx = entries.len();
                    entries.push(line);
                    tool_meta.insert(
                        tool_call_id.clone(),
                        ToolEntryMeta {
                            entry_idx: idx,
                            title: tool_call_id,
                            status: st,
                        },
                    );
                }
            }
            offdesk_protocol::AgentEvent::Question {
                request_id,
                prompt,
                options,
            } => {
                flush_assistant(&mut assistant_buf, &mut entries);
                let opts = if options.is_empty() {
                    String::new()
                } else {
                    let labels: Vec<&str> = options.iter().map(|o| o.label.as_str()).collect();
                    format!(" [options: {}]", truncate_chars(&labels.join(", "), 200))
                };
                let idx = entries.len();
                entries.push(format!(
                    "[Question]: {}{}",
                    truncate_chars(prompt.trim(), 400),
                    opts
                ));
                question_idx.insert(request_id, idx);
            }
            offdesk_protocol::AgentEvent::QuestionResolved { request_id } => {
                if let Some(&idx) = question_idx.get(&request_id) {
                    entries[idx].push_str(" (resolved)");
                } else {
                    flush_assistant(&mut assistant_buf, &mut entries);
                    entries.push(format!("[Decision]: Question {request_id} resolved"));
                }
            }
            offdesk_protocol::AgentEvent::Plan { entries_json } => {
                flush_assistant(&mut assistant_buf, &mut entries);
                let trimmed = entries_json.trim();
                if !trimmed.is_empty() {
                    entries.push(format!("[Plan]: {}", truncate_chars(trimmed, 400)));
                }
            }
            offdesk_protocol::AgentEvent::Error { message } => {
                flush_assistant(&mut assistant_buf, &mut entries);
                let trimmed = message.trim();
                if !trimmed.is_empty() {
                    entries.push(format!("[Error]: {}", truncate_chars(trimmed, 600)));
                }
            }
            offdesk_protocol::AgentEvent::TurnEnded { .. } => {
                flush_assistant(&mut assistant_buf, &mut entries);
            }
            offdesk_protocol::AgentEvent::BackgroundWork { .. } => {}
        }
    }
    flush_assistant(&mut assistant_buf, &mut entries);

    if entries.is_empty() && decisions.is_empty() {
        return Ok(None);
    }

    let header = format!(
        "[Recovered Session Context — One-Time Replay up to event #{max_seq}]\n\
         A fresh provider session was started after the previous session could not be resumed. \
         Use this durable history to continue without repeating completed work:\n\n"
    );

    if decisions.is_empty() {
        let header_chars = header.chars().count();
        if header_chars >= max_chars {
            return Ok(Some((truncate_chars(&header, max_chars), max_seq)));
        }

        let budget = max_chars - header_chars;
        let mut picked: Vec<String> = Vec::new();
        let mut used = 0usize;
        for entry in entries.iter().rev() {
            let entry_chars = entry.chars().count();
            let extra = if picked.is_empty() {
                entry_chars
            } else {
                entry_chars + 1
            };
            if used + extra > budget {
                if picked.is_empty() {
                    picked.push(truncate_chars(entry, budget));
                }
                break;
            }
            used += extra;
            picked.push(entry.clone());
        }
        picked.reverse();

        let mut out = header;
        out.push_str(&picked.join("\n"));
        return Ok(Some((out, max_seq)));
    }

    // Recorded decisions are ALWAYS preserved verbatim at the top before the
    // rolling turn tail, even when chat history exceeds `max_chars`.
    let decisions_block = format_session_decisions_block(&decisions);
    if entries.is_empty() {
        let mut out = header;
        out.push_str(decisions_block.trim_end());
        return Ok(Some((out, max_seq)));
    }

    let mut prefix = header;
    prefix.push_str(&decisions_block);
    prefix.push('\n');

    let prefix_chars = prefix.chars().count();
    let tail_budget = max_chars.saturating_sub(prefix_chars);
    if tail_budget == 0 {
        return Ok(Some((prefix.trim_end().to_string(), max_seq)));
    }

    let mut picked: Vec<String> = Vec::new();
    let mut used = 0usize;
    for entry in entries.iter().rev() {
        let entry_chars = entry.chars().count();
        let extra = if picked.is_empty() {
            entry_chars
        } else {
            entry_chars + 1
        };
        if used + extra > tail_budget {
            if picked.is_empty() {
                picked.push(truncate_chars(entry, tail_budget));
            }
            break;
        }
        used += extra;
        picked.push(entry.clone());
    }
    picked.reverse();

    prefix.push_str(&picked.join("\n"));
    Ok(Some((prefix, max_seq)))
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
    fn events_trim_non_destructively_preserves_durable_events_and_coalesces_old_chunks() {
        let conn = test_db();
        insert_test_session(&conn, "s-1");

        // 15 turns * (~360 events/turn) > 5000 rows so non-destructive trimming triggers.
        let mut expected_durable_seqs: Vec<u64> = Vec::new();
        for turn in 0..15u64 {
            let user_seq = append_event_tx(
                &conn,
                "s-1",
                None,
                "user_message",
                &serde_json::to_string(&offdesk_protocol::AgentEvent::UserMessage {
                    text: format!("prompt-{turn}"),
                })
                .unwrap(),
                None,
            )
            .unwrap()
            .unwrap();
            expected_durable_seqs.push(user_seq);

            for t in 0..5u64 {
                append_event_tx(
                    &conn,
                    "s-1",
                    None,
                    "thought_chunk",
                    &serde_json::to_string(&offdesk_protocol::AgentEvent::ThoughtChunk {
                        text: format!("think-{turn}-{t}"),
                    })
                    .unwrap(),
                    None,
                )
                .unwrap()
                .unwrap();
            }

            let tool_seq = append_event_tx(
                &conn,
                "s-1",
                None,
                "tool_call",
                &serde_json::to_string(&offdesk_protocol::AgentEvent::ToolCall {
                    tool_call_id: format!("tc-{turn}"),
                    title: format!("Run step {turn}"),
                    kind: Some("bash".to_string()),
                    status: "running".to_string(),
                })
                .unwrap(),
                None,
            )
            .unwrap()
            .unwrap();
            expected_durable_seqs.push(tool_seq);

            let tool_upd_seq = append_event_tx(
                &conn,
                "s-1",
                None,
                "tool_call_update",
                &serde_json::to_string(&offdesk_protocol::AgentEvent::ToolCallUpdate {
                    tool_call_id: format!("tc-{turn}"),
                    status: Some("completed".to_string()),
                    content: Some("ok".to_string()),
                })
                .unwrap(),
                None,
            )
            .unwrap()
            .unwrap();
            expected_durable_seqs.push(tool_upd_seq);

            if turn == 0 {
                for (ty, ev) in [
                    (
                        "question",
                        offdesk_protocol::AgentEvent::Question {
                            request_id: "q-0".to_string(),
                            prompt: "Proceed?".to_string(),
                            options: vec![],
                        },
                    ),
                    (
                        "question_resolved",
                        offdesk_protocol::AgentEvent::QuestionResolved {
                            request_id: "q-0".to_string(),
                        },
                    ),
                    (
                        "plan",
                        offdesk_protocol::AgentEvent::Plan {
                            entries_json: r#"[{"step":"verify"}]"#.to_string(),
                        },
                    ),
                    (
                        "error",
                        offdesk_protocol::AgentEvent::Error {
                            message: "transient warning".to_string(),
                        },
                    ),
                ] {
                    let s = append_event_tx(
                        &conn,
                        "s-1",
                        None,
                        ty,
                        &serde_json::to_string(&ev).unwrap(),
                        None,
                    )
                    .unwrap()
                    .unwrap();
                    expected_durable_seqs.push(s);
                }
            }

            for c in 0..350u64 {
                append_event_tx(
                    &conn,
                    "s-1",
                    None,
                    "agent_message_chunk",
                    &serde_json::to_string(&offdesk_protocol::AgentEvent::AgentMessageChunk {
                        text: if c == 0 {
                            format!("reply-{turn}:")
                        } else {
                            "x".to_string()
                        },
                    })
                    .unwrap(),
                    None,
                )
                .unwrap()
                .unwrap();
            }

            let end_seq = append_event_tx(
                &conn,
                "s-1",
                None,
                "turn_ended",
                &serde_json::to_string(&offdesk_protocol::AgentEvent::TurnEnded {
                    stop_reason: "end_turn".to_string(),
                })
                .unwrap(),
                None,
            )
            .unwrap()
            .unwrap();
            expected_durable_seqs.push(end_seq);
        }

        let remaining = events_page(&conn, "s-1", 0, 10_000).unwrap();
        assert!(
            (remaining.len() as i64) <= EVENT_HISTORY_PER_SESSION,
            "old streaming chunks should compact below cap, got {}",
            remaining.len()
        );

        let remaining_by_seq: HashMap<u64, String> = remaining.into_iter().collect();
        for durable_seq in &expected_durable_seqs {
            assert!(
                remaining_by_seq.contains_key(durable_seq),
                "durable semantic event at seq {durable_seq} must never be deleted or renumbered"
            );
        }

        // Turn 0's assistant reply chunks must be coalesced with full text intact.
        let has_coalesced_turn0 = remaining_by_seq.values().any(|raw| {
            matches!(
                serde_json::from_str::<offdesk_protocol::AgentEvent>(raw),
                Ok(offdesk_protocol::AgentEvent::AgentMessageChunk { ref text })
                    if text.starts_with("reply-0:") && text.len() == "reply-0:".len() + 349
            )
        });
        assert!(
            has_coalesced_turn0,
            "old completed turn's streaming chunks must coalesce without losing assistant text"
        );
    }

    #[test]
    fn durable_only_events_are_never_deleted_past_cap() {
        let conn = test_db();
        insert_test_session(&conn, "s-durable");
        for i in 1..=25u64 {
            insert_event(
                &conn,
                "s-durable",
                i,
                &serde_json::to_string(&offdesk_protocol::AgentEvent::UserMessage {
                    text: format!("msg-{i}"),
                })
                .unwrap(),
            )
            .unwrap();
        }
        // Directly invoke trimming with a low cap (10) — zero durable rows may be deleted.
        trim_session_events_with_limits(&conn, "s-durable", 10, 8, 2, 4).unwrap();
        let all = events_page(&conn, "s-durable", 0, 100).unwrap();
        assert_eq!(all.len(), 25);
        assert_eq!(all[0].0, 1);
        assert_eq!(all[24].0, 25);
    }

    #[test]
    fn append_event_tx_dedups_machine_seq_and_keeps_hub_seq_monotonic_across_incarnations() {
        let conn = test_db();
        insert_test_session(&conn, "s-inc");

        // Machine incarnation 1 sends seq 1, 2, 3.
        assert_eq!(
            append_event_tx(
                &conn,
                "s-inc",
                Some(1),
                "agent_message_chunk",
                r#"{"type":"agent_message_chunk","text":"a"}"#,
                Some("working"),
            )
            .unwrap(),
            Some(1)
        );
        assert_eq!(
            append_event_tx(
                &conn,
                "s-inc",
                Some(2),
                "agent_message_chunk",
                r#"{"type":"agent_message_chunk","text":"b"}"#,
                None,
            )
            .unwrap(),
            Some(2)
        );
        assert_eq!(
            append_event_tx(
                &conn,
                "s-inc",
                Some(3),
                "turn_ended",
                r#"{"type":"turn_ended","stop_reason":"end_turn"}"#,
                Some("idle"),
            )
            .unwrap(),
            Some(3)
        );

        // Replayed frames (machine_seq <= 3) return Ok(None) and do not mutate events.
        assert_eq!(
            append_event_tx(
                &conn,
                "s-inc",
                Some(2),
                "agent_message_chunk",
                r#"{"type":"agent_message_chunk","text":"dup"}"#,
                None,
            )
            .unwrap(),
            None
        );
        assert_eq!(
            append_event_tx(
                &conn,
                "s-inc",
                Some(3),
                "turn_ended",
                r#"{"type":"turn_ended","stop_reason":"end_turn"}"#,
                None,
            )
            .unwrap(),
            None
        );

        // Hub-synthesized event (machine_seq = None) advances Hub seq without touching last_machine_seq.
        assert_eq!(
            append_event_tx(
                &conn,
                "s-inc",
                None,
                "user_message",
                r#"{"type":"user_message","text":"next"}"#,
                Some("working"),
            )
            .unwrap(),
            Some(4)
        );
        let row = find_session(&conn, "s-inc").unwrap().unwrap();
        assert_eq!(row.last_event_seq, 4);
        assert_eq!(row.last_machine_seq, 3);
        assert_eq!(row.status, "working");

        // Fresh incarnation resets last_machine_seq to 0 while Hub last_event_seq stays 4.
        reset_machine_seq(&conn, "s-inc").unwrap();
        let row = find_session(&conn, "s-inc").unwrap().unwrap();
        assert_eq!(row.last_machine_seq, 0);
        assert_eq!(row.last_event_seq, 4);

        // New incarnation starts at machine_seq = 1 -> accepted at Hub seq = 5!
        assert_eq!(
            append_event_tx(
                &conn,
                "s-inc",
                Some(1),
                "agent_message_chunk",
                r#"{"type":"agent_message_chunk","text":"fresh-incarnation"}"#,
                None,
            )
            .unwrap(),
            Some(5)
        );
        let row = find_session(&conn, "s-inc").unwrap().unwrap();
        assert_eq!(row.last_event_seq, 5);
        assert_eq!(row.last_machine_seq, 1);
    }

    #[test]
    fn append_event_tx_concurrent_writers_allocate_unique_monotonic_seqs() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-append-tx-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("hub.db");
        let pool = crate::db::create_pool(db_path.to_str().unwrap()).unwrap();
        {
            let conn = pool.get().unwrap();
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
            insert_test_session(&conn, "s-conc");
        }

        let seqs = std::sync::Mutex::new(Vec::<u64>::new());
        std::thread::scope(|scope| {
            for worker in 0..4usize {
                let pool = pool.clone();
                let seqs = &seqs;
                scope.spawn(move || {
                    for i in 0..25usize {
                        let conn = pool.get().unwrap();
                        let payload = format!(
                            r#"{{"type":"user_message","text":"w{worker}-{i}"}}"#
                        );
                        let seq = append_event_tx(
                            &conn,
                            "s-conc",
                            None,
                            "user_message",
                            &payload,
                            None,
                        )
                        .unwrap()
                        .expect("event persisted");
                        seqs.lock().unwrap().push(seq);
                    }
                });
            }
        });

        let mut collected = seqs.into_inner().unwrap();
        collected.sort_unstable();
        assert_eq!(collected, (1..=100u64).collect::<Vec<_>>());

        let conn = pool.get().unwrap();
        let row = find_session(&conn, "s-conc").unwrap().unwrap();
        assert_eq!(row.last_event_seq, 100);
        let evs = events_page(&conn, "s-conc", 0, 200).unwrap();
        assert_eq!(evs.len(), 100);
        drop(conn);
        drop(pool);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn provider_session_cursor_updates_and_clears_atomically() {
        let conn = test_db();
        insert_test_session(&conn, "s-cur");

        let row = find_session(&conn, "s-cur").unwrap().unwrap();
        assert_eq!(row.last_machine_seq, 0);
        assert_eq!(row.provider_session_cursor_seq, 0);

        update_provider_session_cursor(&conn, "s-cur", Some("acp-1"), 42).unwrap();
        let row = find_session(&conn, "s-cur").unwrap().unwrap();
        assert_eq!(row.acp_session_id.as_deref(), Some("acp-1"));
        assert_eq!(row.provider_session_cursor_seq, 42);

        update_provider_session_cursor(&conn, "s-cur", None, 55).unwrap();
        let row = find_session(&conn, "s-cur").unwrap().unwrap();
        assert_eq!(row.acp_session_id.as_deref(), Some("acp-1"));
        assert_eq!(row.provider_session_cursor_seq, 55);

        clear_acp_session_id(&conn, "s-cur").unwrap();
        let row = find_session(&conn, "s-cur").unwrap().unwrap();
        assert_eq!(row.acp_session_id, None);
        assert_eq!(row.provider_session_cursor_seq, 0);
    }

    #[test]
    fn build_lost_session_replay_context_summarizes_durable_history_and_bounds_chars() {
        let conn = test_db();
        insert_test_session(&conn, "s-replay");

        // Empty session returns None.
        assert_eq!(
            build_lost_session_replay_context(&conn, "s-replay", 4096).unwrap(),
            None
        );

        let events = [
            offdesk_protocol::AgentEvent::UserMessage {
                text: "Check deployment health".to_string(),
            },
            offdesk_protocol::AgentEvent::ThoughtChunk {
                text: "internal chain of thought should not leak".to_string(),
            },
            offdesk_protocol::AgentEvent::ToolCall {
                tool_call_id: "tc-1".to_string(),
                title: "cargo test".to_string(),
                kind: Some("bash".to_string()),
                status: "running".to_string(),
            },
            offdesk_protocol::AgentEvent::ToolCallUpdate {
                tool_call_id: "tc-1".to_string(),
                status: Some("completed".to_string()),
                content: Some("42 passed, 0 failed".to_string()),
            },
            offdesk_protocol::AgentEvent::AgentMessageChunk {
                text: "All 42 tests ".to_string(),
            },
            offdesk_protocol::AgentEvent::AgentMessageChunk {
                text: "passed cleanly.".to_string(),
            },
            offdesk_protocol::AgentEvent::Question {
                request_id: "q-1".to_string(),
                prompt: "Deploy to staging?".to_string(),
                options: vec![offdesk_protocol::AgentQuestionOption {
                    id: "yes".to_string(),
                    label: "Yes".to_string(),
                    detail: None,
                }],
            },
            offdesk_protocol::AgentEvent::QuestionResolved {
                request_id: "q-1".to_string(),
            },
            offdesk_protocol::AgentEvent::Error {
                message: "Previous provider session expired".to_string(),
            },
            offdesk_protocol::AgentEvent::TurnEnded {
                stop_reason: "end_turn".to_string(),
            },
        ];
        for ev in &events {
            append_event_tx(
                &conn,
                "s-replay",
                None,
                "event",
                &serde_json::to_string(ev).unwrap(),
                None,
            )
            .unwrap();
        }

        let (ctx, watermark) = build_lost_session_replay_context(&conn, "s-replay", 4096)
            .unwrap()
            .expect("replay context built");
        assert_eq!(watermark, events.len() as u64);
        assert!(ctx.contains("Check deployment health"));
        assert!(ctx.contains("cargo test"));
        assert!(ctx.contains("42 passed, 0 failed"));
        assert!(ctx.contains("All 42 tests passed cleanly."));
        assert!(ctx.contains("Deploy to staging?"));
        assert!(ctx.contains("(resolved)"));
        assert!(ctx.contains("Previous provider session expired"));
        assert!(!ctx.contains("internal chain of thought"));

        // Tight max_chars must be strictly respected without panicking on UTF-8 boundaries.
        let (bounded, wm2) = build_lost_session_replay_context(&conn, "s-replay", 260)
            .unwrap()
            .expect("bounded context");
        assert_eq!(wm2, events.len() as u64);
        assert!(
            bounded.chars().count() <= 260,
            "bounded len {} exceeded 260",
            bounded.chars().count()
        );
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

    #[test]
    fn session_decisions_migration_is_idempotent_and_round_trips() {
        let conn = test_db();
        // Re-running init_db must succeed cleanly without clobbering existing rows.
        crate::db::init_db(&conn).unwrap();
        insert_test_session(&conn, "s-dec");

        let d1 = record_session_decision(
            &conn,
            "s-dec",
            "Query export table 1 month at a time",
            "Database kills connections after 60s",
            "1-year query and 120s client timeout both failed",
            12,
        )
        .unwrap();
        let d2 = record_session_decision(
            &conn,
            "s-dec",
            "Never restart payments worker automatically",
            "In-flight settlements can double-charge on abrupt restart",
            "",
            25,
        )
        .unwrap();

        // Idempotent migration after rows exist.
        crate::db::init_db(&conn).unwrap();

        let all = list_session_decisions(&conn, "s-dec", 10).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0], d1);
        assert_eq!(all[1], d2);

        // Limit keeps the most recent N in chronological order.
        let latest_one = list_session_decisions(&conn, "s-dec", 1).unwrap();
        assert_eq!(latest_one, vec![d2.clone()]);
        assert!(list_session_decisions(&conn, "s-dec", 0).unwrap().is_empty());

        // Deleting the session cleans up its decisions as well.
        delete_session(&conn, "s-dec").unwrap();
        assert!(list_session_decisions(&conn, "s-dec", 10).unwrap().is_empty());
    }

    #[test]
    fn replay_context_always_injects_decisions_verbatim_ahead_of_long_history() {
        let conn = test_db();
        insert_test_session(&conn, "s-dec-replay");

        record_session_decision(
            &conn,
            "s-dec-replay",
            "Batch exports in 1-month slices",
            "Gateway hard-closes connections at 60s",
            "1-year range timed out; 120s timeout still killed by gateway",
            3,
        )
        .unwrap();
        record_session_decision(
            &conn,
            "s-dec-replay",
            "Keep staging flag disabled on weekends",
            "On-call rotation does not cover staging alerts",
            "Tried auto-enable once and paged team at 03:00",
            9,
        )
        .unwrap();

        // Append lots of long turns that vastly exceed `max_chars`.
        for i in 1..=30u64 {
            let user_ev = offdesk_protocol::AgentEvent::UserMessage {
                text: format!("Turn {i}: {}", "verbose-history ".repeat(40)),
            };
            let reply_ev = offdesk_protocol::AgentEvent::AgentMessageChunk {
                text: format!("Reply {i}: {}", "long-analysis ".repeat(40)),
            };
            append_event_tx(
                &conn,
                "s-dec-replay",
                None,
                "user_message",
                &serde_json::to_string(&user_ev).unwrap(),
                None,
            )
            .unwrap();
            append_event_tx(
                &conn,
                "s-dec-replay",
                None,
                "agent_message_chunk",
                &serde_json::to_string(&reply_ev).unwrap(),
                None,
            )
            .unwrap();
            append_event_tx(
                &conn,
                "s-dec-replay",
                None,
                "turn_ended",
                r#"{"type":"turn_ended","stop_reason":"end_turn"}"#,
                None,
            )
            .unwrap();
        }

        // Case 1: max_chars allows decisions + tail; decisions appear verbatim BEFORE tail.
        let (ctx, watermark) = build_lost_session_replay_context(&conn, "s-dec-replay", 900)
            .unwrap()
            .expect("replay context with decisions");
        assert_eq!(watermark, 90);
        let expected_block = concat!(
            "[Recorded Decisions — Preserve Verbatim]\n",
            "- Decided: Batch exports in 1-month slices\n",
            "  Why: Gateway hard-closes connections at 60s\n",
            "  Tried: 1-year range timed out; 120s timeout still killed by gateway\n",
            "- Decided: Keep staging flag disabled on weekends\n",
            "  Why: On-call rotation does not cover staging alerts\n",
            "  Tried: Tried auto-enable once and paged team at 03:00\n",
        );
        let dec_pos = ctx
            .find(expected_block)
            .expect("verbatim decisions block must be preserved intact");
        let tail_pos = ctx
            .find("[Assistant]: Reply 30:")
            .expect("recent turn tail should follow decisions");
        assert!(
            dec_pos < tail_pos,
            "recorded decisions must appear before rolling turn tail"
        );

        // Case 2: even when max_chars is tighter than the decisions block itself,
        // recorded decisions are NEVER truncated away by long chat history.
        let (tight_ctx, tight_wm) = build_lost_session_replay_context(&conn, "s-dec-replay", 200)
            .unwrap()
            .expect("tight replay context still preserves decisions");
        assert_eq!(tight_wm, 90);
        assert!(
            tight_ctx.contains(expected_block.trim_end()),
            "decisions must never be truncated away even under tiny max_chars: {tight_ctx}"
        );
        assert!(!tight_ctx.contains("Turn 1:"));
    }

    #[test]
    fn latest_background_work_returns_most_recent_snapshot_and_ignores_unrelated_text() {
        let conn = test_db();
        insert_test_session(&conn, "s-bg");

        assert!(latest_background_work(&conn, "s-bg").unwrap().is_empty());

        let first = offdesk_protocol::AgentEvent::BackgroundWork {
            items: vec![offdesk_protocol::BackgroundWorkItem {
                id: "sub-1".into(),
                kind: "subagent".into(),
                label: "Audit routes".into(),
                status: "running".into(),
                started_at_ms: Some(1000),
                detail: Some("Scanning handlers".into()),
            }],
        };
        insert_event(&conn, "s-bg", 1, &serde_json::to_string(&first).unwrap()).unwrap();

        let second = offdesk_protocol::AgentEvent::BackgroundWork {
            items: vec![
                offdesk_protocol::BackgroundWorkItem {
                    id: "sub-1".into(),
                    kind: "subagent".into(),
                    label: "Audit routes".into(),
                    status: "completed".into(),
                    started_at_ms: Some(1000),
                    detail: None,
                },
                offdesk_protocol::BackgroundWorkItem {
                    id: "cron-1".into(),
                    kind: "cron".into(),
                    label: "Watch CI".into(),
                    status: "running".into(),
                    started_at_ms: Some(2000),
                    detail: Some("every 2m".into()),
                },
            ],
        };
        insert_event(&conn, "s-bg", 2, &serde_json::to_string(&second).unwrap()).unwrap();

        // >= 10 decoy events mentioning "background_work" in prose/code must NOT shadow the real snapshot.
        for seq in 3..=14u64 {
            let decoy = offdesk_protocol::AgentEvent::UserMessage {
                text: format!("decoy #{seq}: please check \"background_work\" status"),
            };
            insert_event(&conn, "s-bg", seq, &serde_json::to_string(&decoy).unwrap()).unwrap();
        }

        let latest = latest_background_work(&conn, "s-bg").unwrap();
        assert_eq!(latest.len(), 2);
        assert_eq!(latest[0].id, "sub-1");
        assert_eq!(latest[0].status, "completed");
        assert_eq!(latest[1].id, "cron-1");
        assert_eq!(latest[1].kind, "cron");
    }

    #[test]
    fn next_turn_checkpoint_key_counts_user_messages() {
        let conn = test_db();
        insert_test_session(&conn, "s-cp");

        assert_eq!(next_turn_checkpoint_key(&conn, "s-cp").unwrap(), "turn-0");

        append_event_tx(
            &conn,
            "s-cp",
            None,
            "user_message",
            r#"{"type":"user_message","text":"first"}"#,
            None,
        )
        .unwrap();
        append_event_tx(
            &conn,
            "s-cp",
            None,
            "agent_message_chunk",
            r#"{"type":"agent_message_chunk","text":"reply-1"}"#,
            None,
        )
        .unwrap();
        assert_eq!(next_turn_checkpoint_key(&conn, "s-cp").unwrap(), "turn-1");

        append_event_tx(
            &conn,
            "s-cp",
            None,
            "user_message",
            r#"{"type":"user_message","text":"second"}"#,
            None,
        )
        .unwrap();
        assert_eq!(next_turn_checkpoint_key(&conn, "s-cp").unwrap(), "turn-2");
    }

    #[test]
    fn find_user_turn_cut_target_matches_seq_live_seq_text_fallback_and_duplicates() {
        let conn = test_db();
        insert_test_session(&conn, "s-cut");

        let s1 = append_event_tx(
            &conn,
            "s-cut",
            None,
            "user_message",
            r#"{"type":"user_message","text":"fix   the\nlogin"}"#,
            None,
        )
        .unwrap()
        .unwrap();
        append_event_tx(
            &conn,
            "s-cut",
            None,
            "agent_message_chunk",
            r#"{"type":"agent_message_chunk","text":"done 1"}"#,
            None,
        )
        .unwrap();
        let s2 = append_event_tx(
            &conn,
            "s-cut",
            None,
            "user_message",
            r#"{"type":"user_message","text":"add tests"}"#,
            None,
        )
        .unwrap()
        .unwrap();
        let s3 = append_event_tx(
            &conn,
            "s-cut",
            None,
            "user_message",
            r#"{"type":"user_message","text":"fix the login"}"#,
            None,
        )
        .unwrap()
        .unwrap();

        // Exact seq-<N> with normalized whitespace text matches first duplicate.
        let t1 = find_user_turn_cut_target(&conn, "s-cut", &format!("seq-{s1}"), "fix the login")
            .unwrap()
            .expect("match seq-1");
        assert_eq!(t1.target_seq, s1);
        assert_eq!(t1.kept_user_turns, 0);
        assert_eq!(t1.text, "fix   the\nlogin");

        // live-seq-<N> with empty text matches exact seq.
        let t2 = find_user_turn_cut_target(&conn, "s-cut", &format!("live-seq-{s2}"), "")
            .unwrap()
            .expect("match live-seq");
        assert_eq!(t2.target_seq, s2);
        assert_eq!(t2.kept_user_turns, 1);
        assert_eq!(t2.text, "add tests");

        // Non-seq message_id (e.g. native transcript offset id) falls back to latest matching text.
        let t3 = find_user_turn_cut_target(&conn, "s-cut", "1200:0", "  fix   the   login ")
            .unwrap()
            .expect("fallback to latest duplicate");
        assert_eq!(t3.target_seq, s3);
        assert_eq!(t3.kept_user_turns, 2);

        // Exact seq with mismatched text falls back to matching text.
        let t4 = find_user_turn_cut_target(&conn, "s-cut", &format!("seq-{s1}"), "add tests")
            .unwrap()
            .expect("fallback when seq text mismatches");
        assert_eq!(t4.target_seq, s2);
        assert_eq!(t4.kept_user_turns, 1);

        // Non-existent text / seq returns None.
        assert_eq!(
            find_user_turn_cut_target(&conn, "s-cut", "999:0", "never existed").unwrap(),
            None
        );
        assert_eq!(
            find_user_turn_cut_target(&conn, "s-cut", "seq-999", "").unwrap(),
            None
        );
    }

    #[test]
    fn apply_structured_rewind_tx_truncates_events_decisions_and_preserves_monotonic_seq() {
        let conn = test_db();
        insert_test_session(&conn, "s-rew");
        apply_update(
            &conn,
            "s-rew",
            Some(AgentSessionStatus::Idle),
            None,
            Some("acp-old"),
            None,
            None,
        )
        .unwrap();
        update_provider_session_cursor(&conn, "s-rew", Some("acp-old"), 5).unwrap();

        let seq1 = append_event_tx(
            &conn,
            "s-rew",
            Some(1),
            "user_message",
            r#"{"type":"user_message","text":"turn 0 prompt"}"#,
            None,
        )
        .unwrap()
        .unwrap();
        append_event_tx(
            &conn,
            "s-rew",
            Some(2),
            "agent_message_chunk",
            r#"{"type":"agent_message_chunk","text":"turn 0 reply"}"#,
            None,
        )
        .unwrap();
        append_event_tx(
            &conn,
            "s-rew",
            Some(3),
            "turn_ended",
            r#"{"type":"turn_ended","stop_reason":"end_turn"}"#,
            Some("idle"),
        )
        .unwrap();
        record_session_decision(&conn, "s-rew", "Keep decision 1", "Early constraint", "", 2)
            .unwrap();

        let seq_turn1 = append_event_tx(
            &conn,
            "s-rew",
            Some(4),
            "user_message",
            r#"{"type":"user_message","text":"turn 1 bad prompt"}"#,
            None,
        )
        .unwrap()
        .unwrap();
        append_event_tx(
            &conn,
            "s-rew",
            Some(5),
            "agent_message_chunk",
            r#"{"type":"agent_message_chunk","text":"turn 1 bad reply"}"#,
            None,
        )
        .unwrap();
        record_session_decision(
            &conn,
            "s-rew",
            "Discard decision 2",
            "Made during rewound turn",
            "",
            seq_turn1 as i64,
        )
        .unwrap();

        let before = find_session(&conn, "s-rew").unwrap().unwrap();
        assert_eq!(before.last_event_seq, 5);
        assert_eq!(before.last_machine_seq, 5);

        // Portable rewind to before turn 1 (keeps turn 0 only, acp_session_id -> None).
        let updated = apply_structured_rewind_tx(&conn, "s-rew", seq_turn1, None)
            .unwrap()
            .expect("session exists");
        assert_eq!(updated.status, "disconnected");
        assert_eq!(updated.acp_session_id, None);
        assert_eq!(updated.last_machine_seq, 0);
        assert_eq!(updated.provider_session_cursor_seq, 0);
        assert_eq!(
            updated.last_event_seq, 5,
            "last_event_seq MUST stay strictly monotonic"
        );

        let surviving_events = events_page(&conn, "s-rew", 0, 100).unwrap();
        assert_eq!(surviving_events.len(), 3);
        assert!(surviving_events.iter().all(|(seq, _)| *seq < seq_turn1));

        let surviving_decisions = list_session_decisions(&conn, "s-rew", 10).unwrap();
        assert_eq!(surviving_decisions.len(), 1);
        assert_eq!(surviving_decisions[0].decided, "Keep decision 1");

        // Lost-session replay context includes ONLY surviving turn 0 and decision 1.
        let (replay_ctx, watermark) = build_lost_session_replay_context(&conn, "s-rew", 4096)
            .unwrap()
            .expect("kept turn produces replay context");
        assert_eq!(watermark, 3);
        assert!(replay_ctx.contains("turn 0 prompt"));
        assert!(replay_ctx.contains("turn 0 reply"));
        assert!(replay_ctx.contains("Keep decision 1"));
        assert!(!replay_ctx.contains("turn 1 bad prompt"));
        assert!(!replay_ctx.contains("turn 1 bad reply"));
        assert!(!replay_ctx.contains("Discard decision 2"));

        // Next appended event gets seq = 6 (> old last_event_seq = 5).
        let next_seq = append_event_tx(
            &conn,
            "s-rew",
            Some(1),
            "user_message",
            r#"{"type":"user_message","text":"retry turn 1"}"#,
            None,
        )
        .unwrap()
        .unwrap();
        assert_eq!(next_seq, 6);

        // Rewind to turn 0 (cut_before_seq = seq1): all events and decisions gone -> replay is None.
        let updated0 = apply_structured_rewind_tx(&conn, "s-rew", seq1, None)
            .unwrap()
            .expect("session exists");
        assert_eq!(updated0.last_event_seq, 6);
        assert!(events_page(&conn, "s-rew", 0, 100).unwrap().is_empty());
        assert!(list_session_decisions(&conn, "s-rew", 10).unwrap().is_empty());
        assert_eq!(
            build_lost_session_replay_context(&conn, "s-rew", 4096).unwrap(),
            None
        );

        // Non-existent session returns Ok(None).
        assert!(apply_structured_rewind_tx(&conn, "missing", 1, None)
            .unwrap()
            .is_none());
    }
}
