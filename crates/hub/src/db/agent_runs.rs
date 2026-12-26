//! Agent runs and their requests (docs/plans/2026-10-14-agent-runs.md). A run is one
//! coding agent process's life in one terminal; the machine manager opens and ends
//! them from what nodes report (`MachineToHub::TerminalAgent`, attention, terminal
//! and machine lifecycle). Runs belong to a machine, so they're visible to its owner.

use offdesk_protocol::{
    AgentQuestionOption, AgentReportKind, AgentRequestKind, AgentRunInfo, AgentRunProgress,
    AgentRunReport, AgentRunRequest, AgentRunStatus, RunAgent,
};
use rusqlite::{params, Connection, OptionalExtension};

use super::now_ms;

#[derive(Debug, Clone, PartialEq)]
pub struct AgentRunRow {
    pub id: String,
    pub machine_id: String,
    pub terminal_id: Option<String>,
    pub agent: RunAgent,
    pub cwd: String,
    pub status: AgentRunStatus,
    pub started_at: i64,
    pub updated_at: i64,
    pub ended_at: Option<i64>,
    pub progress: Option<AgentRunProgress>,
    pub report: Option<AgentRunReport>,
    pub label: Option<String>,
    pub external_ref: Option<String>,
    /// The id of the task `external_ref` names (`task_ids`); the database fills it in.
    pub task_id: Option<String>,
    pub parent_run_id: Option<String>,
    pub orchestration_id: Option<String>,
    pub role: Option<String>,
}

const COLUMNS: &str = "id, machine_id, terminal_id, agent, cwd, status, started_at, updated_at, \
     ended_at, progress_done, progress_total, progress_current, report_kind, report_text, \
     report_link, report_at, label, external_ref, parent_run_id, orchestration_id, role, task_id";
/// Events kept per run; older ones are trimmed on insert.
const EVENTS_PER_RUN: i64 = 500;
/// Prompts, notes and current steps are cut to this many characters.
const MAX_TEXT: usize = 2000;

/// Text from an agent, trimmed and cut to `MAX_TEXT` characters.
pub fn clip(text: &str) -> String {
    let text = text.trim();
    match text.char_indices().nth(MAX_TEXT) {
        Some((at, _)) => format!("{}…", &text[..at]),
        None => text.to_string(),
    }
}

fn map_row(row: &rusqlite::Row) -> rusqlite::Result<AgentRunRow> {
    Ok(AgentRunRow {
        id: row.get(0)?,
        machine_id: row.get(1)?,
        terminal_id: row.get(2)?,
        agent: RunAgent::from_name(&row.get::<_, String>(3)?),
        cwd: row.get(4)?,
        status: AgentRunStatus::from_name(&row.get::<_, String>(5)?),
        started_at: row.get(6)?,
        updated_at: row.get(7)?,
        ended_at: row.get(8)?,
        progress: match (
            row.get::<_, Option<i64>>(9)?,
            row.get::<_, Option<i64>>(10)?,
        ) {
            (Some(done), Some(total)) => Some(AgentRunProgress {
                done: done.max(0) as u32,
                total: total.max(0) as u32,
                current: row.get(11)?,
            }),
            _ => None,
        },
        report: match (
            row.get::<_, Option<String>>(12)?,
            row.get::<_, Option<String>>(13)?,
        ) {
            (Some(kind), Some(text)) => Some(AgentRunReport {
                kind: AgentReportKind::from_name(&kind),
                text,
                link: row.get(14)?,
                at_ms: row.get::<_, Option<i64>>(15)?.unwrap_or_default(),
            }),
            _ => None,
        },
        label: row.get(16)?,
        external_ref: row.get(17)?,
        parent_run_id: row.get(18)?,
        orchestration_id: row.get(19)?,
        role: row.get(20)?,
        task_id: row.get(21)?,
    })
}

pub fn find(conn: &Connection, id: &str) -> rusqlite::Result<Option<AgentRunRow>> {
    conn.query_row(
        &format!("SELECT {COLUMNS} FROM agent_runs WHERE id = ?1"),
        params![id],
        map_row,
    )
    .optional()
}

/// The newest run in a terminal, open or not.
pub fn latest_for_terminal(
    conn: &Connection,
    terminal_id: &str,
) -> rusqlite::Result<Option<AgentRunRow>> {
    conn.query_row(
        &format!(
            "SELECT {COLUMNS} FROM agent_runs WHERE terminal_id = ?1
             ORDER BY started_at DESC, rowid DESC LIMIT 1"
        ),
        params![terminal_id],
        map_row,
    )
    .optional()
}

/// Marks a run as started for a Bot's terminal (`StartAgentRun::bot`).
pub fn mark_bot(conn: &Connection, run_id: &str) -> rusqlite::Result<()> {
    conn.execute("UPDATE agent_runs SET bot = 1 WHERE id = ?1", params![run_id])?;
    Ok(())
}

/// Whether a run was started by Offdesk for a Bot (`StartAgentRun::bot`).
pub fn is_bot_run(conn: &Connection, run_id: &str) -> rusqlite::Result<bool> {
    conn.query_row("SELECT bot != 0 FROM agent_runs WHERE id = ?1", params![run_id], |r| r.get(0))
        .optional()
        .map(|bot| bot.unwrap_or(false))
}

/// Marks a run as started for a manager Bot (`StartAgentRun::manager`).
pub fn mark_manager(conn: &Connection, run_id: &str) -> rusqlite::Result<()> {
    conn.execute("UPDATE agent_runs SET manager = 1 WHERE id = ?1", params![run_id])?;
    Ok(())
}

/// Whether the terminal's latest run is a Claude run started with `bot: true`: its node
/// gave it the dossier hooks, so it needs no typed notice.
pub fn latest_is_hooked_claude_bot(conn: &Connection, terminal_id: &str) -> rusqlite::Result<bool> {
    let hooked: Option<bool> = conn
        .query_row(
            "SELECT bot != 0 AND agent = 'claude' FROM agent_runs WHERE terminal_id = ?1
             ORDER BY started_at DESC, rowid DESC LIMIT 1",
            params![terminal_id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(hooked.unwrap_or(false))
}

pub fn insert(
    conn: &Connection,
    machine_id: &str,
    terminal_id: &str,
    agent: RunAgent,
    cwd: &str,
    status: AgentRunStatus,
) -> rusqlite::Result<AgentRunRow> {
    let now = now_ms();
    let row = AgentRunRow {
        id: uuid::Uuid::new_v4().to_string(),
        machine_id: machine_id.to_string(),
        terminal_id: Some(terminal_id.to_string()),
        agent,
        cwd: cwd.to_string(),
        status,
        started_at: now,
        updated_at: now,
        ended_at: status.ends_run().then_some(now),
        progress: None,
        report: None,
        label: None,
        external_ref: None,
        task_id: None,
        parent_run_id: None,
        orchestration_id: None,
        role: None,
    };
    insert_row(conn, &row)?;
    Ok(row)
}

/// A run someone started (`POST /api/agent-runs`): Starting in its new terminal until
/// the agent shows up there. `id` is the one its agent got as `OFFDESK_RUN_ID`.
#[allow(clippy::too_many_arguments)]
pub fn insert_started(
    conn: &Connection,
    id: &str,
    machine_id: &str,
    terminal_id: &str,
    agent: RunAgent,
    cwd: &str,
    label: Option<&str>,
    external_ref: Option<&str>,
) -> rusqlite::Result<AgentRunRow> {
    let now = now_ms();
    let mut row = AgentRunRow {
        id: id.to_string(),
        machine_id: machine_id.to_string(),
        terminal_id: Some(terminal_id.to_string()),
        agent,
        cwd: cwd.to_string(),
        status: AgentRunStatus::Starting,
        started_at: now,
        updated_at: now,
        ended_at: None,
        progress: None,
        report: None,
        label: label.map(str::to_string),
        external_ref: external_ref.map(str::to_string),
        task_id: None,
        parent_run_id: None,
        orchestration_id: None,
        role: None,
    };
    insert_row(conn, &row)?;
    row.task_id = conn.query_row("SELECT task_id FROM agent_runs WHERE id = ?1", params![id], |r| r.get(0))?;
    Ok(row)
}

/// Gives a run what a person named it and the task it's for.
pub fn set_origin(
    conn: &Connection,
    id: &str,
    label: Option<&str>,
    external_ref: Option<&str>,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE agent_runs SET label = ?1, external_ref = ?2 WHERE id = ?3",
        params![label, external_ref, id],
    )?;
    Ok(())
}

fn insert_row(conn: &Connection, row: &AgentRunRow) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO agent_runs
            (id, machine_id, terminal_id, agent, cwd, status, started_at, updated_at, ended_at,
             label, external_ref)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            row.id,
            row.machine_id,
            row.terminal_id,
            row.agent.as_str(),
            row.cwd,
            row.status.as_str(),
            row.started_at,
            row.updated_at,
            row.ended_at,
            row.label,
            row.external_ref
        ],
    )?;
    Ok(())
}

/// Sets a run's status without changing `updated_at` (used for transport
/// bookkeeping like machine disconnect → Gone and reconnect resume so idle
/// conversations never get stamped with the restart time).
pub fn set_status_preserving_updated_at(
    conn: &Connection,
    id: &str,
    status: AgentRunStatus,
) -> rusqlite::Result<Option<AgentRunRow>> {
    let now = now_ms();
    conn.execute(
        "UPDATE agent_runs SET status = ?1,
             ended_at = CASE WHEN ?3 THEN coalesce(ended_at, ?2) ELSE NULL END
         WHERE id = ?4",
        params![status.as_str(), now, status.ends_run(), id],
    )?;
    if status.ends_run() {
        resolve_open_request(conn, id, "ended")?;
    }
    find(conn, id)
}

/// Returns the last recorded status from `agent_run_events`, if any.
pub fn last_recorded_status(
    conn: &Connection,
    run_id: &str,
) -> rusqlite::Result<Option<AgentRunStatus>> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT json_extract(event_json, '$.status') FROM agent_run_events
             WHERE run_id = ?1 AND kind = 'status'
             ORDER BY seq DESC LIMIT 1",
            params![run_id],
            |row| row.get(0),
        )
        .optional()?
        .flatten();
    Ok(raw.as_deref().map(AgentRunStatus::from_name))
}

/// Sets a run's status: an ending status (Done, Error, Gone) stamps `ended_at` and
/// resolves its open request; any other status reopens it.
pub fn set_status(
    conn: &Connection,
    id: &str,
    status: AgentRunStatus,
) -> rusqlite::Result<Option<AgentRunRow>> {
    let now = now_ms();
    conn.execute(
        "UPDATE agent_runs SET status = ?1, updated_at = ?2,
             ended_at = CASE WHEN ?3 THEN coalesce(ended_at, ?2) ELSE NULL END
         WHERE id = ?4",
        params![status.as_str(), now, status.ends_run(), id],
    )?;
    if status.ends_run() {
        resolve_open_request(conn, id, "ended")?;
    }
    find(conn, id)
}

/// Records how far along the run is (from the agent's task list).
pub fn set_progress(
    conn: &Connection,
    id: &str,
    progress: &AgentRunProgress,
) -> rusqlite::Result<Option<AgentRunRow>> {
    conn.execute(
        "UPDATE agent_runs SET progress_done = ?1, progress_total = ?2, progress_current = ?3,
             updated_at = ?4 WHERE id = ?5",
        params![
            progress.done,
            progress.total,
            progress.current.as_deref().map(clip),
            now_ms(),
            id
        ],
    )?;
    find(conn, id)
}

/// Records the agent's latest report about itself.
pub fn set_report(
    conn: &Connection,
    id: &str,
    kind: AgentReportKind,
    text: &str,
    link: Option<&str>,
) -> rusqlite::Result<Option<AgentRunRow>> {
    let now = now_ms();
    conn.execute(
        "UPDATE agent_runs SET report_kind = ?1, report_text = ?2, report_link = ?3, report_at = ?4,
             updated_at = ?4 WHERE id = ?5",
        params![kind.as_str(), clip(text), link.map(clip), now, id],
    )?;
    find(conn, id)
}

/// Appends to a run's history (requests, reports, status changes); keeps the newest
/// `EVENTS_PER_RUN`.
pub fn insert_event(
    conn: &Connection,
    run_id: &str,
    kind: &str,
    event: &serde_json::Value,
) -> rusqlite::Result<i64> {
    let seq: i64 = conn.query_row(
        "SELECT coalesce(max(seq), 0) + 1 FROM agent_run_events WHERE run_id = ?1",
        params![run_id],
        |row| row.get(0),
    )?;
    conn.execute(
        "INSERT INTO agent_run_events (run_id, seq, kind, event_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![run_id, seq, kind, event.to_string(), now_ms()],
    )?;
    conn.execute(
        "DELETE FROM agent_run_events WHERE run_id = ?1 AND seq <= ?2",
        params![run_id, seq - EVENTS_PER_RUN],
    )?;
    Ok(seq)
}

/// A run's history after `after_seq`, oldest first.
/// Whether a run has an event of this kind.
pub fn has_event(conn: &Connection, run_id: &str, kind: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM agent_run_events WHERE run_id = ?1 AND kind = ?2)",
        params![run_id, kind],
        |row| row.get(0),
    )
}

/// A coding agent is in the terminal's foreground: the run is open, past Starting, and
/// its agent is known.
pub fn agent_present(run: &AgentRunRow) -> bool {
    run.ended_at.is_none() && run.status != AgentRunStatus::Starting && run.agent != RunAgent::Other
}

/// Whether the agent's hooks have reported on this run. Hook and self-report signals are
/// recorded as `status` / `request` events with `source` "hooks" or "report" (the only
/// sources a node accepts); the hub's own events use "start", "answer" or "screen". A
/// run without one has a status only the process detection or the hub guessed, so the
/// UI must not present it as working or idle.
pub fn has_hook_signal(conn: &Connection, run_id: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (
             SELECT 1 FROM agent_run_events
             WHERE run_id = ?1 AND kind IN ('status', 'request')
               AND json_extract(event_json, '$.source') IN ('hooks', 'report'))",
        params![run_id],
        |row| row.get(0),
    )
}

pub fn list_events(
    conn: &Connection,
    run_id: &str,
    after_seq: i64,
    limit: i64,
) -> rusqlite::Result<Vec<serde_json::Value>> {
    let mut stmt = conn.prepare(
        "SELECT seq, kind, event_json, created_at FROM agent_run_events
         WHERE run_id = ?1 AND seq > ?2 ORDER BY seq LIMIT ?3",
    )?;
    let rows = stmt.query_map(params![run_id, after_seq, limit], |row| {
        let event: String = row.get(2)?;
        Ok(serde_json::json!({
            "seq": row.get::<_, i64>(0)?,
            "kind": row.get::<_, String>(1)?,
            "event": serde_json::from_str::<serde_json::Value>(&event).unwrap_or_default(),
            "created_at_ms": row.get::<_, i64>(3)?,
        }))
    })?;
    rows.collect()
}

/// Ends every open run on a machine with `status`; returns the runs it ended.
pub fn end_open_for_machine(
    conn: &Connection,
    machine_id: &str,
    status: AgentRunStatus,
) -> rusqlite::Result<Vec<AgentRunRow>> {
    let mut stmt =
        conn.prepare("SELECT id FROM agent_runs WHERE machine_id = ?1 AND ended_at IS NULL")?;
    let ids = stmt
        .query_map(params![machine_id], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut ended = Vec::new();
    for id in ids {
        let updated = if status == AgentRunStatus::Gone {
            set_status_preserving_updated_at(conn, &id, status)?
        } else {
            set_status(conn, &id, status)?
        };
        if let Some(row) = updated {
            ended.push(row);
        }
    }
    Ok(ended)
}

/// Runs on the user's machines, newest first: open ones, and those that ended at or
/// after `ended_since` (ms). `machine_id` narrows it to one machine.
pub fn list_for_user(
    conn: &Connection,
    user_id: &str,
    ended_since: i64,
    machine_id: Option<&str>,
    limit: i64,
) -> rusqlite::Result<Vec<AgentRunRow>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {} FROM agent_runs r JOIN machines m ON m.id = r.machine_id
         WHERE m.user_id = ?1 AND (r.ended_at IS NULL OR r.ended_at >= ?2)
           AND (?3 IS NULL OR r.machine_id = ?3)
         ORDER BY r.started_at DESC, r.rowid DESC LIMIT ?4",
        COLUMNS
            .split(", ")
            .map(|c| format!("r.{c}"))
            .collect::<Vec<_>>()
            .join(", ")
    ))?;
    let rows = stmt.query_map(params![user_id, ended_since, machine_id, limit], map_row)?;
    rows.collect()
}

/// How far up `with_ancestors` follows `parent_run_id`.
const ANCESTOR_DEPTH: usize = 8;

/// `rows` plus the runs they came from (`parent_run_id`, then theirs), however long
/// ago those ended, appended after them. A subtask names its parent by run, and the
/// apps find the conversation it came from through that run's terminal: a parent that
/// ended before the listing's window (a coordinator whose run a Hub restart ended,
/// and whose conversation went on) would otherwise cut every subtask loose.
pub fn with_ancestors(
    conn: &Connection,
    user_id: &str,
    mut rows: Vec<AgentRunRow>,
) -> rusqlite::Result<Vec<AgentRunRow>> {
    let mut seen: std::collections::HashSet<String> = rows.iter().map(|r| r.id.clone()).collect();
    let mut frontier: Vec<String> = rows.iter().filter_map(|r| r.parent_run_id.clone()).collect();
    for _ in 0..ANCESTOR_DEPTH {
        let mut next = Vec::new();
        for id in frontier {
            if !seen.insert(id.clone()) {
                continue;
            }
            if let Some(row) = find_for_user(conn, &id, user_id)? {
                if let Some(parent) = row.parent_run_id.clone() {
                    next.push(parent);
                }
                rows.push(row);
            }
        }
        if next.is_empty() {
            break;
        }
        frontier = next;
    }
    Ok(rows)
}

/// The run, if it's on one of the user's machines.
pub fn find_for_user(
    conn: &Connection,
    id: &str,
    user_id: &str,
) -> rusqlite::Result<Option<AgentRunRow>> {
    let row = find(conn, id)?;
    let Some(row) = row else { return Ok(None) };
    let owner: Option<String> = conn
        .query_row(
            "SELECT user_id FROM machines WHERE id = ?1",
            params![row.machine_id],
            |r| r.get(0),
        )
        .optional()?;
    Ok((owner.as_deref() == Some(user_id)).then_some(row))
}

pub fn open_request(conn: &Connection, run_id: &str) -> rusqlite::Result<Option<AgentRunRequest>> {
    conn.query_row(
        "SELECT id, kind, prompt, options, source, created_at, answered_at FROM agent_run_requests
         WHERE run_id = ?1 AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 1",
        params![run_id],
        |row| {
            let options: String = row.get(3)?;
            Ok(AgentRunRequest {
                id: row.get(0)?,
                kind: AgentRequestKind::from_name(&row.get::<_, String>(1)?),
                prompt: row.get(2)?,
                options: serde_json::from_str::<Vec<AgentQuestionOption>>(&options)
                    .unwrap_or_default(),
                source: row.get(4)?,
                created_at_ms: row.get(5)?,
                answer_sent_at_ms: row.get(6)?,
            })
        },
    )
    .optional()
}

/// Opens a request on a run, superseding one still open.
pub fn insert_request(
    conn: &Connection,
    run_id: &str,
    kind: AgentRequestKind,
    prompt: Option<&str>,
    options: &[AgentQuestionOption],
    source: &str,
) -> rusqlite::Result<()> {
    resolve_open_request(conn, run_id, "superseded")?;
    let options: Vec<AgentQuestionOption> = options
        .iter()
        .take(10)
        .map(|option| AgentQuestionOption {
            id: clip(&option.id),
            label: clip(&option.label),
            detail: option.detail.as_deref().map(clip),
        })
        .collect();
    conn.execute(
        "INSERT INTO agent_run_requests (id, run_id, kind, prompt, options, source, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            uuid::Uuid::new_v4().to_string(),
            run_id,
            kind.as_str(),
            prompt.map(clip),
            serde_json::to_string(&options).unwrap_or_else(|_| "[]".to_string()),
            source,
            now_ms()
        ],
    )?;
    Ok(())
}

/// Records that a person's answer to an open request was typed in; false if the
/// request isn't open or already has one (a second answer would type twice).
pub fn mark_answer_sent(
    conn: &Connection,
    request_id: &str,
    answer: &serde_json::Value,
) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "UPDATE agent_run_requests SET answered_at = ?1, answer = ?2
         WHERE id = ?3 AND resolved_at IS NULL AND answered_at IS NULL",
        params![now_ms(), answer.to_string(), request_id],
    )?;
    Ok(changed > 0)
}

/// Resolves the run's open request, if any; returns whether there was one.
pub fn resolve_open_request(
    conn: &Connection,
    run_id: &str,
    resolution: &str,
) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "UPDATE agent_run_requests SET resolved_at = ?1, resolution = ?2
         WHERE run_id = ?3 AND resolved_at IS NULL",
        params![now_ms(), resolution, run_id],
    )?;
    Ok(changed > 0)
}

/// What an agent calls its session, from its terminal's title as the agent set it (Claude
/// Code names the conversation: "✳ Fix the login page") without the mark in front that
/// says what it's doing. None for a shell's own title ("ryan@mac:~/shop"), a path, or the
/// agent's bare name, which it shows before it has named anything.
pub fn session_title(title: &str) -> Option<String> {
    let title = title
        .trim_start_matches(|c: char| {
            c.is_whitespace()
                // Dingbats (✳ ✶ ✻ ✽) and Braille spinners (⠂ ⠐)
                || ('\u{2700}'..='\u{27BF}').contains(&c)
                || ('\u{2800}'..='\u{28FF}').contains(&c)
                || matches!(c, '*' | '·' | '•')
        })
        .trim();
    let shell = title
        .split_once(':')
        .is_some_and(|(prompt, _)| prompt.contains('@') && !prompt.contains(' '));
    let bare_name = matches!(
        title.to_lowercase().as_str(),
        "claude" | "claude code" | "codex" | "gemini" | "gemini cli"
    );
    if title.is_empty() || shell || bare_name || title.starts_with(['~', '/']) {
        return None;
    }
    Some(clip(title))
}

pub fn to_info(conn: &Connection, row: &AgentRunRow) -> rusqlite::Result<AgentRunInfo> {
    let request = if row.ended_at.is_none() {
        open_request(conn, &row.id)?
    } else {
        None
    };
    // Only while it runs: once it ends, the title is the next run's or the shell's
    let title = match (&row.terminal_id, row.ended_at) {
        (Some(terminal_id), None) => conn
            .query_row(
                "SELECT title FROM terminal_sessions
                 WHERE id = ?1 AND title_source = 'osc' AND destroyed_at IS NULL",
                params![terminal_id],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .as_deref()
            .and_then(session_title),
        _ => None,
    };
    Ok(AgentRunInfo {
        id: row.id.clone(),
        machine_id: row.machine_id.clone(),
        terminal_id: row.terminal_id.clone(),
        agent: row.agent,
        cwd: row.cwd.clone(),
        status: row.status,
        request,
        progress: row.progress.clone(),
        report: row.report.clone(),
        label: row.label.clone(),
        external_ref: row.external_ref.clone(),
        task_id: row.task_id.clone(),
        title,
        parent_run_id: row.parent_run_id.clone(),
        orchestration_id: row.orchestration_id.clone(),
        role: row.role.clone(),
        started_at_ms: row.started_at,
        updated_at_ms: row.updated_at,
        ended_at_ms: row.ended_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{init_db, machines, terminal_sessions, users};
    use offdesk_protocol::TerminalTitleSource;

    fn test_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        for (user, machine) in [("user-a", "machine-a"), ("user-b", "machine-b")] {
            users::create_user(&conn, user, "test", user, user, None, "admin").unwrap();
            machines::ensure_machine_for_user(
                &conn,
                machine,
                user,
                machine,
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
        conn
    }

    #[test]
    fn runs_open_end_reopen_and_stay_with_their_machine_owner() {
        let conn = test_db();
        let run = insert(
            &conn,
            "machine-a",
            "t1",
            RunAgent::Claude,
            "/w",
            AgentRunStatus::Working,
        )
        .unwrap();
        assert_eq!(
            latest_for_terminal(&conn, "t1").unwrap().unwrap().id,
            run.id
        );

        insert_request(
            &conn,
            &run.id,
            AgentRequestKind::Approval,
            None,
            &[],
            "screen",
        )
        .unwrap();
        let waiting = set_status(&conn, &run.id, AgentRunStatus::Waiting)
            .unwrap()
            .unwrap();
        let info = to_info(&conn, &waiting).unwrap();
        assert_eq!(
            info.request.as_ref().map(|r| r.kind),
            Some(AgentRequestKind::Approval)
        );
        assert_eq!(info.request.as_ref().and_then(|r| r.prompt.clone()), None);

        let gone = set_status(&conn, &run.id, AgentRunStatus::Gone)
            .unwrap()
            .unwrap();
        assert!(gone.ended_at.is_some());
        assert!(
            open_request(&conn, &run.id).unwrap().is_none(),
            "ending resolves the request"
        );
        let reopened = set_status(&conn, &run.id, AgentRunStatus::Working)
            .unwrap()
            .unwrap();
        assert_eq!(reopened.ended_at, None);

        assert_eq!(
            list_for_user(&conn, "user-a", 0, None, 50).unwrap().len(),
            1
        );
        assert!(list_for_user(&conn, "user-b", 0, None, 50)
            .unwrap()
            .is_empty());
        assert!(find_for_user(&conn, &run.id, "user-b").unwrap().is_none());
        assert!(find_for_user(&conn, &run.id, "user-a").unwrap().is_some());
    }

    #[test]
    fn a_session_is_called_what_its_agent_titled_it() {
        assert_eq!(session_title("✳ Fix the login page").as_deref(), Some("Fix the login page"));
        assert_eq!(session_title("⠐ 磁盘空间清理").as_deref(), Some("磁盘空间清理"));
        assert_eq!(session_title("ZAL-88 新产品定位 wireframe").as_deref(), Some("ZAL-88 新产品定位 wireframe"));
        assert_eq!(session_title("✳ Claude Code"), None, "its bare name names nothing yet");
        assert_eq!(session_title("ryan@Mac-mini-2:~/work/shop"), None, "the shell's own title");
        assert_eq!(session_title("~/work/shop"), None);
        assert_eq!(session_title(" ✳ "), None);
    }

    #[test]
    fn an_open_run_has_its_terminals_title_and_an_ended_one_does_not() {
        let conn = test_db();
        terminal_sessions::insert(&conn, "t1", "machine-a", "shell", "/w", 80, 24).unwrap();
        let run = insert(&conn, "machine-a", "t1", RunAgent::Claude, "/w", AgentRunStatus::Working).unwrap();
        assert_eq!(to_info(&conn, &run).unwrap().title, None, "a title the agent didn't set");

        terminal_sessions::apply_title_update(&conn, "t1", "✳ Onboarding UX", TerminalTitleSource::Osc).unwrap();
        assert_eq!(to_info(&conn, &run).unwrap().title.as_deref(), Some("Onboarding UX"));

        let done = set_status(&conn, &run.id, AgentRunStatus::Done).unwrap().unwrap();
        assert_eq!(to_info(&conn, &done).unwrap().title, None);
    }

    #[test]
    fn a_machine_going_away_ends_only_its_open_runs() {
        let conn = test_db();
        let open = insert(
            &conn,
            "machine-a",
            "t1",
            RunAgent::Codex,
            "/w",
            AgentRunStatus::Working,
        )
        .unwrap();
        let done = insert(
            &conn,
            "machine-a",
            "t2",
            RunAgent::Claude,
            "/w",
            AgentRunStatus::Working,
        )
        .unwrap();
        set_status(&conn, &done.id, AgentRunStatus::Done).unwrap();
        let other = insert(
            &conn,
            "machine-b",
            "t3",
            RunAgent::Claude,
            "/w",
            AgentRunStatus::Working,
        )
        .unwrap();

        let ended = end_open_for_machine(&conn, "machine-a", AgentRunStatus::Gone).unwrap();
        assert_eq!(
            ended.iter().map(|r| r.id.clone()).collect::<Vec<_>>(),
            vec![open.id]
        );
        assert_eq!(
            find(&conn, &done.id).unwrap().unwrap().status,
            AgentRunStatus::Done
        );
        assert_eq!(find(&conn, &other.id).unwrap().unwrap().ended_at, None);
    }

    #[test]
    fn listing_skips_runs_that_ended_before_the_window() {
        let conn = test_db();
        let old = insert(
            &conn,
            "machine-a",
            "t1",
            RunAgent::Claude,
            "/w",
            AgentRunStatus::Working,
        )
        .unwrap();
        set_status(&conn, &old.id, AgentRunStatus::Done).unwrap();
        conn.execute(
            "UPDATE agent_runs SET ended_at = 1 WHERE id = ?1",
            params![old.id],
        )
        .unwrap();
        let live = insert(
            &conn,
            "machine-a",
            "t2",
            RunAgent::Codex,
            "/w",
            AgentRunStatus::Working,
        )
        .unwrap();
        let listed = list_for_user(&conn, "user-a", 1000, None, 50).unwrap();
        assert_eq!(
            listed.iter().map(|r| r.id.clone()).collect::<Vec<_>>(),
            vec![live.id]
        );
        assert!(list_for_user(&conn, "user-a", 0, Some("machine-b"), 50)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn subtasks_bring_the_runs_they_came_from_however_long_ago_those_ended() {
        let conn = test_db();
        let run = |terminal: &str| {
            insert(&conn, "machine-a", terminal, RunAgent::Claude, "/w", AgentRunStatus::Working)
                .unwrap()
        };
        let end_long_ago = |id: &str| {
            set_status(&conn, id, AgentRunStatus::Done).unwrap();
            conn.execute("UPDATE agent_runs SET ended_at = 1 WHERE id = ?1", params![id])
                .unwrap();
        };
        let link = |child: &str, parent: &str| {
            conn.execute(
                "UPDATE agent_runs SET parent_run_id = ?2 WHERE id = ?1",
                params![child, parent],
            )
            .unwrap();
        };
        let root = run("t-root");
        end_long_ago(&root.id);
        let coordinator = run("t-coord");
        end_long_ago(&coordinator.id);
        let worker = run("t-worker");
        link(&coordinator.id, &root.id);
        link(&worker.id, &coordinator.id);

        let listed = list_for_user(&conn, "user-a", 1000, None, 50).unwrap();
        assert_eq!(listed.len(), 1);
        let ids: Vec<String> = with_ancestors(&conn, "user-a", listed)
            .unwrap()
            .into_iter()
            .map(|r| r.id)
            .collect();
        assert_eq!(ids, vec![worker.id.clone(), coordinator.id, root.id]);
        // Someone else's listing never pulls in these runs
        let worker_row = find(&conn, &worker.id).unwrap().unwrap();
        assert_eq!(with_ancestors(&conn, "user-b", vec![worker_row]).unwrap().len(), 1);
    }

    #[test]
    fn disconnect_and_reconnect_preserve_updated_at_and_idle_status() {
        let conn = test_db();
        let run = insert(
            &conn,
            "machine-a",
            "t1",
            RunAgent::Claude,
            "/w",
            AgentRunStatus::Idle,
        )
        .unwrap();
        insert_event(
            &conn,
            &run.id,
            "status",
            &serde_json::json!({ "status": "idle", "source": "hooks" }),
        )
        .unwrap();
        let original_ts: i64 = 1_700_000_000_000;
        conn.execute(
            "UPDATE agent_runs SET updated_at = ?1 WHERE id = ?2",
            params![original_ts, run.id],
        )
        .unwrap();

        let ended = end_open_for_machine(&conn, "machine-a", AgentRunStatus::Gone).unwrap();
        assert_eq!(ended.len(), 1);
        assert_eq!(ended[0].status, AgentRunStatus::Gone);
        assert_eq!(ended[0].updated_at, original_ts);

        assert_eq!(
            last_recorded_status(&conn, &run.id).unwrap(),
            Some(AgentRunStatus::Idle)
        );
        let resumed = set_status_preserving_updated_at(&conn, &run.id, AgentRunStatus::Idle)
            .unwrap()
            .unwrap();
        assert_eq!(resumed.status, AgentRunStatus::Idle);
        assert_eq!(resumed.ended_at, None);
        assert_eq!(resumed.updated_at, original_ts);
    }
}
