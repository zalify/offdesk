//! Permission-scoped deterministic Space Decision Snapshot (`mise`, P1).
//!
//! Produces a bounded, secret-redacted, freshly-timestamped decision view for a single Space
//! (or the owner's Default Space when `space_id == None`). NEVER leaks data across Spaces
//! or across users.

use std::collections::HashMap;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use super::action_approvals::{self, ActionApprovalView};
use super::bot_routines;
use super::bot_text::clean_text;
use super::botfather::{self, BotHygieneSummary};
use super::failure_taxonomy::{
    self, FailureOrigin, FailureRecoverability, FailureScope, RoutineIncidentSummary,
};
use super::terminal_bots::{self, BotError, SpaceScope};

pub const DEFAULT_STALE_AFTER_MS: i64 = 60_000;
pub const MAX_RECENT_ROUTINE_RUNS: usize = 20;
pub const MAX_TOP_TASK_ITEMS: usize = 10;
pub const MAX_RESULT_PREVIEW_CHARS: usize = 240;
pub const MAX_INCIDENTS_IN_SNAPSHOT: usize = 50;
pub const MAX_APPROVALS_IN_SNAPSHOT: usize = 50;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SpaceMiseActiveBot {
    pub bot_id: String,
    pub name: String,
    pub handle: String,
    pub sleep_state: String,
    pub dossier_version: i64,
    pub needs_tidy: bool,
    pub open_incidents_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SpaceMiseTopTaskItem {
    pub id: String,
    pub title: String,
    pub status: String,
    pub assignee_bot_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SpaceMiseOpenTasksSummary {
    pub open_count: usize,
    pub waiting_count: usize,
    pub working_count: usize,
    pub top_items: Vec<SpaceMiseTopTaskItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SpaceMiseRecentRoutineRun {
    pub run_id: String,
    pub routine_id: String,
    pub routine_name: String,
    pub bot_id: String,
    pub bot_name: String,
    pub kind: String,
    pub status: String,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub failure_origin: Option<FailureOrigin>,
    pub failure_scope: Option<FailureScope>,
    pub failure_recoverability: Option<FailureRecoverability>,
    pub failure_code: Option<String>,
    pub result_preview: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpaceMiseSnapshot {
    pub space_id: Option<String>,
    pub space_name: String,
    pub generated_at: i64,
    pub stale_after_ms: i64,
    pub active_bots: Vec<SpaceMiseActiveBot>,
    pub open_tasks_summary: SpaceMiseOpenTasksSummary,
    pub recent_routine_runs: Vec<SpaceMiseRecentRoutineRun>,
    pub active_incidents: Vec<RoutineIncidentSummary>,
    pub pending_approvals: Vec<ActionApprovalView>,
    pub hygiene_alerts: Vec<BotHygieneSummary>,
    pub warnings: Vec<String>,
}

fn redact_and_cap(raw: Option<&str>, max_chars: usize) -> String {
    let Some(raw) = raw else {
        return String::new();
    };
    let cleaned = clean_text(raw, false);
    if cleaned.chars().count() > max_chars {
        let mut s: String = cleaned.chars().take(max_chars.saturating_sub(1)).collect();
        s.push('…');
        s
    } else {
        cleaned
    }
}

/// Build a deterministic, permission-scoped, bounded Space decision snapshot (`mise`).
///
/// `owner_user_id` MUST be the Space's owner (resolved via `space_members::resolve_space_access`
/// for named Spaces, or `auth_user.user_id` for the caller's own Default Space).
pub fn build_space_mise_snapshot(
    conn: &Connection,
    owner_user_id: &str,
    space_id: Option<&str>,
    space_name: &str,
    now: i64,
) -> Result<SpaceMiseSnapshot, BotError> {
    let scope = match space_id {
        Some(id) => SpaceScope::Space(id),
        None => SpaceScope::Unscoped,
    };

    // 1. Active (non-archived) Bots strictly within this Space
    let bots = terminal_bots::list_bots(conn, owner_user_id, scope)?;

    // 2. Open incidents strictly within this Space
    let active_incidents = failure_taxonomy::list_open_incidents_for_space(
        conn,
        owner_user_id,
        space_id,
        MAX_INCIDENTS_IN_SNAPSHOT,
    )?;

    let mut incident_counts_by_bot: HashMap<String, usize> = HashMap::new();
    for inc in &active_incidents {
        *incident_counts_by_bot.entry(inc.bot_id.clone()).or_insert(0) += 1;
    }

    // 3. Per-Bot hygiene and active_bots projection
    let mut active_bots = Vec::with_capacity(bots.len());
    let mut hygiene_alerts = Vec::new();
    for bot in &bots {
        let hygiene = botfather::compute_bot_hygiene(conn, owner_user_id, bot)?;
        let needs_tidy = hygiene.needs_tidy;
        if needs_tidy {
            hygiene_alerts.push(hygiene);
        }
        active_bots.push(SpaceMiseActiveBot {
            bot_id: bot.id.clone(),
            name: bot.name.clone(),
            handle: bot.handle.clone(),
            sleep_state: bot.sleep_state.as_str().to_string(),
            dossier_version: bot.dossier_version,
            needs_tidy,
            open_incidents_count: incident_counts_by_bot.get(&bot.id).copied().unwrap_or(0),
        });
    }

    // 4. Open tasks summary strictly within this Space (bounded top 10 items)
    let (open_count, waiting_count, working_count): (i64, i64, i64) = conn.query_row(
        "SELECT
            COUNT(*),
            COALESCE(SUM(CASE WHEN status = 'waiting' THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN status = 'working' THEN 1 ELSE 0 END), 0)
         FROM bot_work_items
         WHERE user_id = ?1
           AND status IN ('planned', 'working', 'waiting', 'needs_you', 'review')
           AND ((?2 IS NULL AND space_id IS NULL) OR space_id = ?2)",
        params![owner_user_id, space_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;

    let top_items: Vec<SpaceMiseTopTaskItem> = {
        let mut stmt = conn.prepare(
            "SELECT id, title, status, bot_id
             FROM bot_work_items
             WHERE user_id = ?1
               AND status IN ('planned', 'working', 'waiting', 'needs_you', 'review')
               AND ((?2 IS NULL AND space_id IS NULL) OR space_id = ?2)
             ORDER BY updated_at DESC, id ASC
             LIMIT ?3",
        )?;
        let rows = stmt.query_map(
            params![owner_user_id, space_id, MAX_TOP_TASK_ITEMS as i64],
            |r| {
                let raw_title: String = r.get(1)?;
                Ok(SpaceMiseTopTaskItem {
                    id: r.get(0)?,
                    title: redact_and_cap(Some(&raw_title), MAX_RESULT_PREVIEW_CHARS),
                    status: r.get(2)?,
                    assignee_bot_id: r.get(3)?,
                })
            },
        )?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    let open_tasks_summary = SpaceMiseOpenTasksSummary {
        open_count: open_count.max(0) as usize,
        waiting_count: waiting_count.max(0) as usize,
        working_count: working_count.max(0) as usize,
        top_items,
    };

    // 5. Recent routine runs strictly within this Space (capped at 20, result_preview <= 240 chars & redacted)
    let recent_routine_runs: Vec<SpaceMiseRecentRoutineRun> = {
        let mut stmt = conn.prepare(
            "SELECT rr.id, rr.routine_id, r.name, b.id, b.name, r.kind, rr.status,
                    rr.started_at, rr.finished_at,
                    rr.failure_origin, rr.failure_scope, rr.failure_recoverability, rr.failure_code,
                    rr.result
             FROM bot_routine_runs rr
             JOIN bot_routines r ON r.id = rr.routine_id
             JOIN terminal_bots b ON b.id = r.bot_id
             WHERE b.user_id = ?1
               AND b.archived_at IS NULL
               AND ((?2 IS NULL AND b.space_id IS NULL) OR b.space_id = ?2)
             ORDER BY rr.started_at DESC, rr.slot DESC, rr.rowid DESC
             LIMIT ?3",
        )?;
        let rows = stmt.query_map(
            params![owner_user_id, space_id, MAX_RECENT_ROUTINE_RUNS as i64],
            |r| {
                let origin_raw: Option<String> = r.get(9)?;
                let scope_raw: Option<String> = r.get(10)?;
                let rec_raw: Option<String> = r.get(11)?;
                let result_raw: Option<String> = r.get(13)?;
                Ok(SpaceMiseRecentRoutineRun {
                    run_id: r.get(0)?,
                    routine_id: r.get(1)?,
                    routine_name: r.get(2)?,
                    bot_id: r.get(3)?,
                    bot_name: r.get(4)?,
                    kind: r.get(5)?,
                    status: r.get(6)?,
                    started_at: r.get(7)?,
                    finished_at: r.get(8)?,
                    failure_origin: origin_raw.as_deref().map(FailureOrigin::from_str_lossy),
                    failure_scope: scope_raw.as_deref().map(FailureScope::from_str_lossy),
                    failure_recoverability: rec_raw
                        .as_deref()
                        .map(FailureRecoverability::from_str_lossy),
                    failure_code: r.get(12)?,
                    result_preview: redact_and_cap(
                        result_raw.as_deref(),
                        MAX_RESULT_PREVIEW_CHARS,
                    ),
                })
            },
        )?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    // 6. Pending high-risk action approvals strictly within this Space (auto-expiring due ones)
    let pending_approvals = action_approvals::list_pending_approvals_for_space(
        conn,
        owner_user_id,
        space_id,
        now,
        MAX_APPROVALS_IN_SNAPSHOT,
    )?;

    // 7. Deterministic operator warnings scoped strictly to this Space
    let mut warnings = Vec::new();
    if !active_incidents.is_empty() {
        warnings.push(format!(
            "{} 个定时任务存在未解决的连续失败告警",
            active_incidents.len()
        ));
    }
    if !pending_approvals.is_empty() {
        warnings.push(format!(
            "{} 项高危动作等待 Owner 审批",
            pending_approvals.len()
        ));
    }
    if !hygiene_alerts.is_empty() {
        warnings.push(format!(
            "{} 个智能体档案触发瘦身建议",
            hygiene_alerts.len()
        ));
    }
    // Check overdue enabled routines belonging strictly to bots in this Space
    let bot_ids: std::collections::HashSet<&str> =
        bots.iter().map(|b| b.id.as_str()).collect();
    if !bot_ids.is_empty() {
        let overdue_in_space =
            bot_routines::find_overdue_enabled_routines(conn, Some(owner_user_id), now)?
                .into_iter()
                .filter(|o| bot_ids.contains(o.bot_id.as_str()))
                .count();
        if overdue_in_space > 0 {
            warnings.push(format!(
                "{overdue_in_space} 个启用中的定时任务已超过 2x 预期周期未完成有效执行"
            ));
        }
    }

    Ok(SpaceMiseSnapshot {
        space_id: space_id.map(str::to_string),
        space_name: space_name.to_string(),
        generated_at: now,
        stale_after_ms: DEFAULT_STALE_AFTER_MS,
        active_bots,
        open_tasks_summary,
        recent_routine_runs,
        active_incidents,
        pending_approvals,
        hygiene_alerts,
        warnings,
    })
}
