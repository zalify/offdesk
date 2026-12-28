//! Wave 3: Structured Bot runtime mode (`pty` <-> `structured`) lifecycle,
//! shared `OFFDESK_TERMINAL_ID` env propagation, auto-resume, delivery, model/engine
//! switching, and restart for Terminal Bots running on Wave 2 persistent drivers
//! (`claude --input-format stream-json`, `codex app-server`, `agy acp`).

use std::collections::HashMap;
use std::time::Duration;

use offdesk_protocol::{
    AgentEvent, AgentKind, AgentMessage, AgentMessageRole, AgentPermissionMode, AgentRunStatus,
    AgentSessionStatus, BotSleepState, BrowserEvent, HubToMachine, PlanStatus, PlanStep, RunAgent,
    TranscriptQuestion, TranscriptQuestionOption, TERMINAL_HIBERNATE_CAPABILITY,
};
use rusqlite::Connection;

use super::bot_hibernation::{
    apply_codex_model_effort_argv, format_runtime_handoff_context, resolve_target_engine_and_model,
    strip_effort_suffix, HibernateError, SwitchBotModelOutcome, SwitchBotModelRequest,
    SwitchRuntimeError, SwitchRuntimeOutcome, SwitchRuntimeRequest, SwitchTerminalRuntimeOutcome,
    SwitchTerminalRuntimeRequest, WakeError, SWITCH_TRANSCRIPT_BUDGET,
};
use super::{AgentSessionLiveEvent, MachineManager};
use crate::db::agent_sessions::{self, row_to_info};
use crate::db::terminal_bots::{self, BotResumeSnapshot, TerminalBotRow};
use crate::db::types::{AgentSessionRow, TerminalSessionRow};
use crate::db::{agent_runs, bot_dossier, bot_items, now_ms, terminal_sessions};
use crate::routes::agent_sessions::format_effective_model_id;

const MODEL_PROBE_BUDGET: Duration = Duration::from_secs(2);

#[derive(Debug)]
pub enum StructuredModeError {
    BadRequest(String),
    NotFound(String),
    Conflict(String),
    Internal(String),
}

#[derive(Debug, Clone)]
pub struct SwitchRuntimeModeRequest {
    pub mode: String,
    pub carry_context: bool,
    pub force: bool,
    pub wake: Option<bool>,
}

#[derive(Debug, Clone)]
pub struct SwitchRuntimeModeOutcome {
    pub structured_session_id: Option<String>,
    pub resumed_session_ref: Option<String>,
}

#[derive(Debug, Clone)]
pub struct UpgradeTerminalToStructuredRequest {
    pub carry_context: bool,
    pub force: bool,
}

#[derive(Debug, Clone)]
pub struct UpgradeTerminalToStructuredOutcome {
    pub session: offdesk_protocol::AgentSessionInfo,
    pub old_terminal_id: String,
    pub carried_messages: usize,
    pub resumed_session_ref: Option<String>,
}

/// Session statuses indicating the underlying structured driver process is no longer live
/// on the node (idle release, exit, node disconnect, or runtime error) and should be
/// transparently auto-resumed on the next prompt or delivery.
pub(crate) fn is_structured_session_inactive(status: &str) -> bool {
    matches!(status, "disconnected" | "error" | "exited")
}

/// Map a Terminal Bot engine string (`claude` / `codex` / `antigravity` / `agy`) to a
/// Wave 2 structured `AgentKind`. Rejects unsupported/unknown engines.
pub(crate) fn engine_to_agent_kind(engine: Option<&str>) -> Result<AgentKind, String> {
    match engine.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
        Some("claude") => Ok(AgentKind::Claude),
        Some("codex") => Ok(AgentKind::Codex),
        Some("antigravity") | Some("agy") => Ok(AgentKind::Antigravity),
        Some(other) if !other.is_empty() => Err(format!(
            "Engine '{other}' does not support structured runtime mode (supported: claude, codex, antigravity)"
        )),
        _ => Err(
            "Bot engine is unknown; structured runtime mode requires claude, codex, or antigravity"
                .to_string(),
        ),
    }
}

pub(crate) fn run_agent_to_agent_kind(agent: RunAgent) -> Result<AgentKind, String> {
    match agent {
        RunAgent::Claude => Ok(AgentKind::Claude),
        RunAgent::Codex => Ok(AgentKind::Codex),
        RunAgent::Antigravity => Ok(AgentKind::Antigravity),
        RunAgent::Other => Err(
            "Structured runtime mode is only supported for claude, codex, and antigravity"
                .to_string(),
        ),
    }
}

pub(crate) fn agent_kind_to_run_agent(kind: AgentKind) -> Option<RunAgent> {
    match kind {
        AgentKind::Claude => Some(RunAgent::Claude),
        AgentKind::Codex => Some(RunAgent::Codex),
        AgentKind::Antigravity => Some(RunAgent::Antigravity),
        AgentKind::Grok | AgentKind::Kimi => None,
    }
}

fn title_from_cwd(cwd: &str) -> String {
    cwd.trim_end_matches('/')
        .rsplit('/')
        .next()
        .filter(|segment| !segment.is_empty())
        .unwrap_or(cwd)
        .to_string()
}

/// Extract a native conversation/session id from a PTY `resume_json.argv`.
pub(crate) fn extract_session_ref_from_argv(
    argv: &[String],
    agent: Option<RunAgent>,
) -> Option<String> {
    if argv.is_empty() {
        return None;
    }
    let effective = agent.or_else(|| {
        let bin = argv[0].rsplit('/').next().unwrap_or(&argv[0]);
        match bin {
            "claude" => Some(RunAgent::Claude),
            "codex" => Some(RunAgent::Codex),
            "agy" | "antigravity" => Some(RunAgent::Antigravity),
            _ => None,
        }
    });
    match effective {
        Some(RunAgent::Claude) => {
            for i in 0..argv.len() {
                let tok = argv[i].as_str();
                if matches!(tok, "--resume" | "-r") {
                    if let Some(val) = argv.get(i + 1).map(|s| s.trim()).filter(|s| !s.is_empty() && !s.starts_with('-')) {
                        return Some(val.to_string());
                    }
                } else if let Some(val) = tok.strip_prefix("--resume=") {
                    let v = val.trim();
                    if !v.is_empty() {
                        return Some(v.to_string());
                    }
                }
            }
            None
        }
        Some(RunAgent::Codex) => {
            for i in 0..argv.len() {
                if argv[i] == "resume" {
                    if let Some(val) = argv.get(i + 1).map(|s| s.trim()).filter(|s| !s.is_empty() && !s.starts_with('-')) {
                        return Some(val.to_string());
                    }
                }
            }
            None
        }
        Some(RunAgent::Antigravity) => {
            for i in 0..argv.len() {
                let tok = argv[i].as_str();
                if tok == "--conversation" {
                    if let Some(val) = argv.get(i + 1).map(|s| s.trim()).filter(|s| !s.is_empty() && !s.starts_with('-')) {
                        return Some(val.to_string());
                    }
                } else if let Some(val) = tok.strip_prefix("--conversation=") {
                    let v = val.trim();
                    if !v.is_empty() {
                        return Some(v.to_string());
                    }
                }
            }
            None
        }
        _ => None,
    }
}

/// Best-effort extract `--model` (and Codex `-c model_reasoning_effort=...`) from PTY `resume_json.argv`.
pub(crate) fn extract_model_from_argv(argv: &[String]) -> Option<String> {
    let mut model: Option<String> = None;
    let mut effort: Option<String> = None;
    let mut i = 0;
    while i < argv.len() {
        let tok = argv[i].as_str();
        if matches!(tok, "--model" | "-m") {
            if let Some(val) = argv.get(i + 1).map(|s| s.trim()).filter(|s| !s.is_empty()) {
                model = Some(val.to_string());
            }
            i += 2;
            continue;
        }
        if let Some(val) = tok.strip_prefix("--model=") {
            let v = val.trim();
            if !v.is_empty() {
                model = Some(v.to_string());
            }
            i += 1;
            continue;
        }
        if tok == "--effort" {
            if let Some(val) = argv.get(i + 1).map(|s| s.trim()).filter(|s| !s.is_empty()) {
                effort = Some(val.to_string());
            }
            i += 2;
            continue;
        }
        if matches!(tok, "-c" | "--config") {
            if let Some(val) = argv.get(i + 1) {
                if let Some(raw_eff) = val.strip_prefix("model_reasoning_effort=") {
                    let clean = raw_eff.trim().trim_matches('"').trim_matches('\'');
                    if !clean.is_empty() {
                        effort = Some(clean.to_string());
                    }
                }
            }
            i += 2;
            continue;
        }
        i += 1;
    }
    model.and_then(|m| format_effective_model_id(&m, effort.as_deref()))
}

/// Capture the best-known native session ref for a PTY Bot from `terminal_bots.agent_session_ref`,
/// `terminal_sessions.agent_session_ref`, or `resume_json.argv`.
pub(crate) fn extract_native_session_ref(
    bot: &TerminalBotRow,
    term_session: Option<&TerminalSessionRow>,
) -> Option<String> {
    bot.agent_session_ref
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            term_session
                .and_then(|ts| ts.agent_session_ref.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        })
        .or_else(|| {
            bot.parsed_resume()
                .and_then(|snap| extract_session_ref_from_argv(&snap.argv, snap.agent))
        })
        .or_else(|| {
            term_session
                .and_then(|ts| ts.resume_json.as_deref())
                .and_then(|raw| serde_json::from_str::<BotResumeSnapshot>(raw).ok())
                .and_then(|snap| extract_session_ref_from_argv(&snap.argv, snap.agent))
        })
}

/// Shared helper to construct `env_vars` for any `HubToMachine::AgentSessionStart` dispatch:
/// 1. Resolves project-scoped Vault env vars when `vault_key` is available.
/// 2. Always injects `OFFDESK_TERMINAL_ID` whenever `explicit_terminal_id` is supplied OR
///    `session_id` is linked to an active `terminal_bots` row via
///    `find_active_bot_by_structured_session`.
pub(crate) fn build_structured_session_env_vars(
    conn: &Connection,
    user_id: &str,
    cwd: &str,
    session_id: &str,
    vault_key: Option<[u8; 32]>,
    explicit_terminal_id: Option<&str>,
) -> HashMap<String, String> {
    let mut env_vars = match vault_key {
        Some(key) => {
            let project_group = title_from_cwd(cwd);
            crate::db::vault::resolve_env_for_project(conn, &key, user_id, &project_group)
        }
        None => HashMap::new(),
    };
    let terminal_id = explicit_terminal_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            terminal_bots::find_active_bot_by_structured_session(conn, session_id)
                .ok()
                .flatten()
                .map(|b| b.terminal_id)
                .filter(|tid| !tid.trim().is_empty())
        });
    if let Some(tid) = terminal_id {
        env_vars.insert("OFFDESK_TERMINAL_ID".to_string(), tid.clone());
        env_vars.insert("OFFDESK_SESSION".to_string(), tid);
    }
    env_vars
}

/// Build `system_prompt_extra` for a structured `agent_sessions` row, automatically
/// including the linked Terminal Bot's dossier (SOUL, rules, team rules, memories)
/// whenever the session belongs to a `terminal_bots` row.
pub(crate) fn build_structured_session_system_prompt(
    conn: &Connection,
    user_id: &str,
    row: &AgentSessionRow,
    linked_bot: Option<&TerminalBotRow>,
) -> Option<String> {
    let handle = crate::bot_routing::effective_bot_handle(row);
    let mut prompt = bot_items::build_bot_system_prompt_extra(
        row.soul_md.as_deref(),
        row.memory_md.as_deref(),
        &row.cwd,
        if row.handle.is_some() || row.persistent {
            Some(handle.as_str())
        } else {
            None
        },
    );

    let owned_bot;
    let bot_ref = match linked_bot {
        Some(b) => Some(b),
        None => {
            owned_bot = terminal_bots::find_active_bot_by_structured_session(conn, &row.id)
                .ok()
                .flatten();
            owned_bot.as_ref()
        }
    };
    if let Some(bot) = bot_ref {
        if let Ok(dossier) = bot_dossier::build_dossier(conn, bot) {
            let trimmed = dossier.text.trim();
            if !trimmed.is_empty() {
                prompt = Some(match prompt {
                    Some(existing) => format!("{existing}\n\n{trimmed}"),
                    None => trimmed.to_string(),
                });
            }
        }
    }

    if row.is_coordinator {
        if let Some(ref sid) = row.space_id {
            if let Ok(entries) =
                crate::db::space_coordinator::list_space_bot_directory(conn, user_id, sid)
            {
                let space_name = crate::db::spaces::get_space(conn, user_id, sid)
                    .ok()
                    .flatten()
                    .map(|s| s.name)
                    .unwrap_or_else(|| sid.clone());
                let dir_block = crate::db::space_coordinator::format_space_directory_block(
                    &space_name,
                    &entries,
                );
                let live_ctx = crate::db::space_coordinator::build_space_live_context_block(
                    conn,
                    user_id,
                    sid,
                    &space_name,
                );
                let mut combined = dir_block;
                if !live_ctx.is_empty() {
                    combined.push_str("\n\n");
                    combined.push_str(&live_ctx);
                }
                prompt = Some(match prompt {
                    Some(existing) => format!("{existing}\n\n{combined}"),
                    None => combined,
                });
            }
        }
    }

    prompt
}

/// Default character budget for one-time lost-session recovery replay context.
pub(crate) const LOST_SESSION_REPLAY_MAX_CHARS: usize = 16_384;

/// Maximum number of tail events scanned per structured transcript request.
const STRUCTURED_TAIL_EVENTS_LIMIT: i64 = 4000;
/// Maximum character length for a single projected ThoughtChunk or ToolCallUpdate snippet.
const STRUCTURED_PROJECTION_SNIPPET_CHARS: usize = 400;

/// Paginated structured transcript projection backed directly by Hub SQLite `agent_session_events`.
#[derive(Debug, Clone)]
pub(crate) struct StructuredTranscriptPage {
    pub found: bool,
    pub messages: Vec<AgentMessage>,
    pub has_earlier: bool,
    pub reset: bool,
}

/// When a structured session is starting fresh (`resume_acp_session_id` is empty/None)
/// despite having prior durable history (`last_event_seq > 0`), build a bounded one-time
/// recovery replay context from Hub SQLite, prepend it ahead of `base_system_prompt`, and
/// return `(combined_system_prompt, Some(sent_up_to_seq))` so the caller can persist the
/// pre-call watermark before dispatch.
pub(crate) fn prepend_lost_session_replay_if_needed(
    conn: &Connection,
    row: &AgentSessionRow,
    resume_acp_session_id: Option<&str>,
    base_system_prompt: Option<String>,
) -> (Option<String>, Option<u64>) {
    let has_provider_session = resume_acp_session_id
        .map(str::trim)
        .is_some_and(|s| !s.is_empty());
    if has_provider_session || row.last_event_seq <= 0 {
        return (base_system_prompt, None);
    }
    match agent_sessions::build_lost_session_replay_context(
        conn,
        &row.id,
        LOST_SESSION_REPLAY_MAX_CHARS,
    ) {
        Ok(Some((replay_ctx, sent_up_to_seq))) if !replay_ctx.trim().is_empty() => {
            let combined = match base_system_prompt {
                Some(existing) if !existing.trim().is_empty() => {
                    format!("{replay_ctx}\n\n{existing}")
                }
                _ => replay_ctx,
            };
            (Some(combined), Some(sent_up_to_seq))
        }
        _ => (base_system_prompt, None),
    }
}

fn parse_structured_cursor_seq(cursor: &str) -> Option<u64> {
    let trimmed = cursor.trim();
    for prefix in ["seq-", "hub-error-", "tool-", "question-", "plan-"] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            if let Ok(seq) = rest.parse::<u64>() {
                return Some(seq);
            }
        }
    }
    None
}

fn truncate_projection_snippet(raw: &str, max_chars: usize) -> String {
    let normalized = raw
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if normalized.chars().count() <= max_chars {
        normalized
    } else if max_chars > 1 {
        let mut out: String = normalized.chars().take(max_chars - 1).collect();
        out.push('…');
        out
    } else {
        normalized.chars().take(max_chars).collect()
    }
}

fn parse_plan_steps(entries_json: &str) -> Vec<PlanStep> {
    let Ok(serde_json::Value::Array(items)) = serde_json::from_str::<serde_json::Value>(entries_json)
    else {
        return Vec::new();
    };
    items
        .into_iter()
        .filter_map(|item| {
            let obj = item.as_object()?;
            let title = obj
                .get("content")
                .or_else(|| obj.get("title"))
                .or_else(|| obj.get("step"))
                .or_else(|| obj.get("text"))
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())?
                .to_string();
            let status_raw = obj
                .get("status")
                .and_then(|v| v.as_str())
                .unwrap_or("pending")
                .trim()
                .to_ascii_lowercase();
            let status = match status_raw.as_str() {
                "completed" | "done" => PlanStatus::Completed,
                "in_progress" | "inprogress" | "active" | "running" => PlanStatus::InProgress,
                _ => PlanStatus::Pending,
            };
            Some(PlanStep { title, status })
        })
        .collect()
}

fn query_tail_events_with_timestamps(
    conn: &Connection,
    session_id: &str,
    before_seq: Option<u64>,
    max_rows: i64,
) -> (Vec<(u64, String, i64)>, bool) {
    let fetch_limit = max_rows.saturating_add(1);
    let mut rows: Vec<(u64, String, i64)> = match before_seq {
        Some(before) => {
            let Ok(mut stmt) = conn.prepare(
                "SELECT seq, event_json, created_at
                 FROM agent_session_events
                 WHERE session_id = ?1 AND seq < ?2
                 ORDER BY seq DESC
                 LIMIT ?3",
            ) else {
                return (Vec::new(), false);
            };
            let mapped = stmt.query_map(
                rusqlite::params![session_id, before as i64, fetch_limit],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?.max(0) as u64,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                    ))
                },
            );
            match mapped {
                Ok(iter) => iter.filter_map(Result::ok).collect(),
                Err(_) => return (Vec::new(), false),
            }
        }
        None => {
            let Ok(mut stmt) = conn.prepare(
                "SELECT seq, event_json, created_at
                 FROM agent_session_events
                 WHERE session_id = ?1
                 ORDER BY seq DESC
                 LIMIT ?2",
            ) else {
                return (Vec::new(), false);
            };
            let mapped = stmt.query_map(rusqlite::params![session_id, fetch_limit], |row| {
                Ok((
                    row.get::<_, i64>(0)?.max(0) as u64,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            });
            match mapped {
                Ok(iter) => iter.filter_map(Result::ok).collect(),
                Err(_) => return (Vec::new(), false),
            }
        }
    };

    let had_older_raw_events = (rows.len() as i64) > max_rows;
    if had_older_raw_events {
        rows.truncate(max_rows as usize);
    }
    rows.reverse();
    (rows, had_older_raw_events)
}

fn project_structured_events(events: Vec<(u64, String, i64)>) -> Vec<(u64, u64, AgentMessage)> {
    let mut messages: Vec<(u64, u64, AgentMessage)> = Vec::new();
    let mut assistant_buf = String::new();
    let mut assistant_start_seq: Option<u64> = None;
    let mut assistant_last_seq: Option<u64> = None;
    let mut assistant_at_ms: Option<i64> = None;

    let mut thought_buf = String::new();
    let mut thought_start_seq: Option<u64> = None;
    let mut thought_last_seq: Option<u64> = None;
    let mut thought_at_ms: Option<i64> = None;

    let mut tool_index_by_id: HashMap<String, usize> = HashMap::new();
    let mut tool_base_text_by_id: HashMap<String, String> = HashMap::new();
    let mut question_index_by_id: HashMap<String, usize> = HashMap::new();

    let flush_thought = |buf: &mut String,
                         start_seq: &mut Option<u64>,
                         last_seq: &mut Option<u64>,
                         at_ms: &mut Option<i64>,
                         out: &mut Vec<(u64, u64, AgentMessage)>| {
        let trimmed = buf.trim();
        if !trimmed.is_empty() {
            let sseq = start_seq.unwrap_or(0);
            let lseq = last_seq.unwrap_or(sseq);
            out.push((
                sseq,
                lseq,
                AgentMessage {
                    id: format!("seq-{sseq}"),
                    role: AgentMessageRole::Tool,
                    text: truncate_projection_snippet(trimmed, STRUCTURED_PROJECTION_SNIPPET_CHARS),
                    at_ms: at_ms.filter(|&t| t > 0),
                    tool_name: Some("Thought".to_string()),
                    questions: None,
                    plan: None,
                },
            ));
        }
        buf.clear();
        *start_seq = None;
        *last_seq = None;
        *at_ms = None;
    };

    let flush_assistant = |buf: &mut String,
                           start_seq: &mut Option<u64>,
                           last_seq: &mut Option<u64>,
                           at_ms: &mut Option<i64>,
                           out: &mut Vec<(u64, u64, AgentMessage)>| {
        let trimmed = buf.trim();
        if !trimmed.is_empty() {
            let sseq = start_seq.unwrap_or(0);
            let lseq = last_seq.unwrap_or(sseq);
            out.push((
                sseq,
                lseq,
                AgentMessage {
                    id: format!("seq-{sseq}"),
                    role: AgentMessageRole::Agent,
                    text: trimmed.to_string(),
                    at_ms: at_ms.filter(|&t| t > 0),
                    tool_name: None,
                    questions: None,
                    plan: None,
                },
            ));
        }
        buf.clear();
        *start_seq = None;
        *last_seq = None;
        *at_ms = None;
    };

    for (seq, raw_json, created_at_ms) in events {
        let Ok(ev) = serde_json::from_str::<AgentEvent>(&raw_json) else {
            continue;
        };
        let at_ms = (created_at_ms > 0).then_some(created_at_ms);
        match ev {
            AgentEvent::UserMessage { text } => {
                flush_thought(
                    &mut thought_buf,
                    &mut thought_start_seq,
                    &mut thought_last_seq,
                    &mut thought_at_ms,
                    &mut messages,
                );
                flush_assistant(
                    &mut assistant_buf,
                    &mut assistant_start_seq,
                    &mut assistant_last_seq,
                    &mut assistant_at_ms,
                    &mut messages,
                );
                let trimmed = text.trim();
                if !trimmed.is_empty() {
                    messages.push((
                        seq,
                        seq,
                        AgentMessage {
                            id: format!("seq-{seq}"),
                            role: AgentMessageRole::User,
                            text: trimmed.to_string(),
                            at_ms,
                            tool_name: None,
                            questions: None,
                            plan: None,
                        },
                    ));
                }
            }
            AgentEvent::ThoughtChunk { text } => {
                flush_assistant(
                    &mut assistant_buf,
                    &mut assistant_start_seq,
                    &mut assistant_last_seq,
                    &mut assistant_at_ms,
                    &mut messages,
                );
                if thought_start_seq.is_none() {
                    thought_start_seq = Some(seq);
                }
                thought_last_seq = Some(seq);
                if created_at_ms > 0 {
                    thought_at_ms = Some(created_at_ms);
                }
                thought_buf.push_str(&text);
            }
            AgentEvent::AgentMessageChunk { text } => {
                flush_thought(
                    &mut thought_buf,
                    &mut thought_start_seq,
                    &mut thought_last_seq,
                    &mut thought_at_ms,
                    &mut messages,
                );
                if assistant_start_seq.is_none() {
                    assistant_start_seq = Some(seq);
                }
                assistant_last_seq = Some(seq);
                if created_at_ms > 0 {
                    assistant_at_ms = Some(created_at_ms);
                }
                assistant_buf.push_str(&text);
            }
            AgentEvent::ToolCall {
                tool_call_id,
                title,
                kind,
                status,
            } => {
                flush_thought(
                    &mut thought_buf,
                    &mut thought_start_seq,
                    &mut thought_last_seq,
                    &mut thought_at_ms,
                    &mut messages,
                );
                flush_assistant(
                    &mut assistant_buf,
                    &mut assistant_start_seq,
                    &mut assistant_last_seq,
                    &mut assistant_at_ms,
                    &mut messages,
                );
                let clean_title = title.trim();
                let tool_name = kind
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .or_else(|| {
                        (!clean_title.is_empty()).then(|| {
                            clean_title
                                .split(':')
                                .next()
                                .unwrap_or(clean_title)
                                .trim()
                                .to_string()
                        })
                    })
                    .unwrap_or_else(|| "Tool".to_string());
                let base_text = if clean_title.is_empty() {
                    tool_name.clone()
                } else {
                    clean_title.to_string()
                };
                let status_clean = status.trim();
                let display_text = if status_clean.is_empty()
                    || status_clean.eq_ignore_ascii_case("completed")
                    || status_clean.eq_ignore_ascii_case("pending")
                    || status_clean.eq_ignore_ascii_case("in_progress")
                {
                    base_text.clone()
                } else {
                    format!("{base_text} [{status_clean}]")
                };
                if let Some(&idx) = (!tool_call_id.is_empty())
                    .then(|| tool_index_by_id.get(&tool_call_id))
                    .flatten()
                {
                    messages[idx].1 = messages[idx].1.max(seq);
                    messages[idx].2.text = display_text;
                    messages[idx].2.tool_name = Some(tool_name);
                    if at_ms.is_some() {
                        messages[idx].2.at_ms = at_ms;
                    }
                    tool_base_text_by_id.insert(tool_call_id, base_text);
                } else {
                    let idx = messages.len();
                    messages.push((
                        seq,
                        seq,
                        AgentMessage {
                            id: format!("seq-{seq}"),
                            role: AgentMessageRole::Tool,
                            text: display_text,
                            at_ms,
                            tool_name: Some(tool_name),
                            questions: None,
                            plan: None,
                        },
                    ));
                    if !tool_call_id.is_empty() {
                        tool_index_by_id.insert(tool_call_id.clone(), idx);
                        tool_base_text_by_id.insert(tool_call_id, base_text);
                    }
                }
            }
            AgentEvent::ToolCallUpdate {
                tool_call_id,
                status,
                content,
            } => {
                let status_clean = status.as_deref().map(str::trim).filter(|s| !s.is_empty());
                let content_snippet = content
                    .as_deref()
                    .map(|c| truncate_projection_snippet(c, STRUCTURED_PROJECTION_SNIPPET_CHARS))
                    .filter(|s| !s.is_empty());
                if let Some(&idx) = (!tool_call_id.is_empty())
                    .then(|| tool_index_by_id.get(&tool_call_id))
                    .flatten()
                {
                    let base = tool_base_text_by_id
                        .get(&tool_call_id)
                        .cloned()
                        .unwrap_or_else(|| messages[idx].2.text.clone());
                    let mut next = base;
                    if let Some(st) = status_clean {
                        if !st.eq_ignore_ascii_case("in_progress")
                            && !st.eq_ignore_ascii_case("pending")
                        {
                            next.push_str(&format!(" [{st}]"));
                        }
                    }
                    if let Some(snippet) = content_snippet {
                        next.push_str(&format!(" — {snippet}"));
                    }
                    messages[idx].1 = messages[idx].1.max(seq);
                    messages[idx].2.text = next;
                    if at_ms.is_some() {
                        messages[idx].2.at_ms = at_ms;
                    }
                } else if status_clean.is_some() || content_snippet.is_some() {
                    flush_thought(
                        &mut thought_buf,
                        &mut thought_start_seq,
                        &mut thought_last_seq,
                        &mut thought_at_ms,
                        &mut messages,
                    );
                    flush_assistant(
                        &mut assistant_buf,
                        &mut assistant_start_seq,
                        &mut assistant_last_seq,
                        &mut assistant_at_ms,
                        &mut messages,
                    );
                    let label = if !tool_call_id.is_empty() {
                        tool_call_id.clone()
                    } else {
                        "Tool".to_string()
                    };
                    let mut text = label.clone();
                    if let Some(st) = status_clean {
                        text.push_str(&format!(" [{st}]"));
                    }
                    if let Some(snippet) = content_snippet {
                        text.push_str(&format!(" — {snippet}"));
                    }
                    let idx = messages.len();
                    messages.push((
                        seq,
                        seq,
                        AgentMessage {
                            id: format!("seq-{seq}"),
                            role: AgentMessageRole::Tool,
                            text,
                            at_ms,
                            tool_name: Some(label),
                            questions: None,
                            plan: None,
                        },
                    ));
                    if !tool_call_id.is_empty() {
                        tool_index_by_id.insert(tool_call_id.clone(), idx);
                        tool_base_text_by_id.insert(tool_call_id, messages[idx].2.text.clone());
                    }
                }
            }
            AgentEvent::Question {
                request_id,
                prompt,
                options,
            } => {
                flush_thought(
                    &mut thought_buf,
                    &mut thought_start_seq,
                    &mut thought_last_seq,
                    &mut thought_at_ms,
                    &mut messages,
                );
                flush_assistant(
                    &mut assistant_buf,
                    &mut assistant_start_seq,
                    &mut assistant_last_seq,
                    &mut assistant_at_ms,
                    &mut messages,
                );
                let clean_prompt = prompt.trim().to_string();
                let mapped_options: Vec<TranscriptQuestionOption> = options
                    .into_iter()
                    .map(|opt| TranscriptQuestionOption {
                        label: opt.label,
                        description: opt.detail,
                    })
                    .collect();
                let idx = messages.len();
                messages.push((
                    seq,
                    seq,
                    AgentMessage {
                        id: format!("seq-{seq}"),
                        role: AgentMessageRole::Tool,
                        text: if clean_prompt.is_empty() {
                            "AskUserQuestion".to_string()
                        } else {
                            clean_prompt.clone()
                        },
                        at_ms,
                        tool_name: Some("AskUserQuestion".to_string()),
                        questions: Some(vec![TranscriptQuestion {
                            question: clean_prompt,
                            header: None,
                            multi_select: false,
                            options: mapped_options,
                        }]),
                        plan: None,
                    },
                ));
                if !request_id.is_empty() {
                    question_index_by_id.insert(request_id, idx);
                }
            }
            AgentEvent::QuestionResolved { request_id } => {
                if let Some(&idx) = question_index_by_id.get(&request_id) {
                    messages[idx].1 = messages[idx].1.max(seq);
                    messages[idx].2.questions = None;
                    if !messages[idx].2.text.ends_with(" (resolved)") {
                        messages[idx].2.text.push_str(" (resolved)");
                    }
                }
            }
            AgentEvent::Plan { entries_json } => {
                flush_thought(
                    &mut thought_buf,
                    &mut thought_start_seq,
                    &mut thought_last_seq,
                    &mut thought_at_ms,
                    &mut messages,
                );
                flush_assistant(
                    &mut assistant_buf,
                    &mut assistant_start_seq,
                    &mut assistant_last_seq,
                    &mut assistant_at_ms,
                    &mut messages,
                );
                let steps = parse_plan_steps(&entries_json);
                let completed = steps
                    .iter()
                    .filter(|s| s.status == PlanStatus::Completed)
                    .count();
                let summary = if steps.is_empty() {
                    let fallback = truncate_projection_snippet(
                        &entries_json,
                        STRUCTURED_PROJECTION_SNIPPET_CHARS,
                    );
                    if fallback.is_empty() || fallback == "[]" {
                        "Plan".to_string()
                    } else {
                        format!("Plan: {fallback}")
                    }
                } else {
                    format!("Plan ({completed}/{} completed)", steps.len())
                };
                messages.push((
                    seq,
                    seq,
                    AgentMessage {
                        id: format!("seq-{seq}"),
                        role: AgentMessageRole::Tool,
                        text: summary,
                        at_ms,
                        tool_name: Some("Plan".to_string()),
                        questions: None,
                        plan: (!steps.is_empty()).then_some(steps),
                    },
                ));
            }
            AgentEvent::TurnEnded { .. } => {
                flush_thought(
                    &mut thought_buf,
                    &mut thought_start_seq,
                    &mut thought_last_seq,
                    &mut thought_at_ms,
                    &mut messages,
                );
                if created_at_ms > 0 && assistant_at_ms.is_none() {
                    assistant_at_ms = Some(created_at_ms);
                }
                flush_assistant(
                    &mut assistant_buf,
                    &mut assistant_start_seq,
                    &mut assistant_last_seq,
                    &mut assistant_at_ms,
                    &mut messages,
                );
            }
            AgentEvent::Error { message } => {
                flush_thought(
                    &mut thought_buf,
                    &mut thought_start_seq,
                    &mut thought_last_seq,
                    &mut thought_at_ms,
                    &mut messages,
                );
                flush_assistant(
                    &mut assistant_buf,
                    &mut assistant_start_seq,
                    &mut assistant_last_seq,
                    &mut assistant_at_ms,
                    &mut messages,
                );
                let trimmed = message.trim();
                if !trimmed.is_empty() {
                    messages.push((
                        seq,
                        seq,
                        AgentMessage {
                            id: format!("hub-error-{seq}"),
                            role: AgentMessageRole::Agent,
                            text: format!("⚠️ {trimmed}"),
                            at_ms,
                            tool_name: None,
                            questions: None,
                            plan: None,
                        },
                    ));
                }
            }
            AgentEvent::BackgroundWork { .. } => {}
        }
    }
    flush_thought(
        &mut thought_buf,
        &mut thought_start_seq,
        &mut thought_last_seq,
        &mut thought_at_ms,
        &mut messages,
    );
    flush_assistant(
        &mut assistant_buf,
        &mut assistant_start_seq,
        &mut assistant_last_seq,
        &mut assistant_at_ms,
        &mut messages,
    );
    messages
}

fn session_has_any_events(conn: &Connection, session_id: &str) -> bool {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM agent_session_events WHERE session_id = ?1)",
        rusqlite::params![session_id],
        |row| row.get::<_, i64>(0),
    )
    .unwrap_or(0)
        != 0
}

fn session_has_events_before(conn: &Connection, session_id: &str, before_seq: u64) -> bool {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM agent_session_events WHERE session_id = ?1 AND seq < ?2)",
        rusqlite::params![session_id, before_seq as i64],
        |row| row.get::<_, i64>(0),
    )
    .unwrap_or(0)
        != 0
}

/// Paginated projection of a structured session's SQLite `agent_session_events` log,
/// querying the **tail window** (`ORDER BY seq DESC LIMIT N`, reversed to chronological
/// order) and honoring `after`, `before`, and `limit` with accurate `has_earlier`.
pub(crate) fn extract_structured_session_messages_page(
    conn: &Connection,
    session_id: &str,
    after: Option<&str>,
    before: Option<&str>,
    limit: usize,
) -> StructuredTranscriptPage {
    let effective_limit = limit.clamp(1, 200);
    let has_any = session_has_any_events(conn, session_id);
    if !has_any {
        return StructuredTranscriptPage {
            found: false,
            messages: Vec::new(),
            has_earlier: false,
            reset: false,
        };
    }

    if let Some(before_cursor) = before.map(str::trim).filter(|s| !s.is_empty()) {
        let Some(before_seq) = parse_structured_cursor_seq(before_cursor) else {
            return StructuredTranscriptPage {
                found: true,
                messages: Vec::new(),
                has_earlier: false,
                reset: false,
            };
        };
        let (events, had_older_raw) = query_tail_events_with_timestamps(
            conn,
            session_id,
            Some(before_seq),
            STRUCTURED_TAIL_EVENTS_LIMIT,
        );
        let mut projected: Vec<(u64, u64, AgentMessage)> = project_structured_events(events)
            .into_iter()
            .filter(|(start_seq, _, _)| *start_seq < before_seq)
            .collect();
        let trimmed = projected.len() > effective_limit;
        if trimmed {
            let split = projected.len() - effective_limit;
            projected = projected.split_off(split);
        }
        let has_earlier = trimmed
            || had_older_raw
            || projected.first().is_some_and(|(first_start_seq, _, _)| {
                session_has_events_before(conn, session_id, *first_start_seq)
            });
        return StructuredTranscriptPage {
            found: true,
            messages: projected.into_iter().map(|(_, _, m)| m).collect(),
            has_earlier,
            reset: false,
        };
    }

    let (events, had_older_raw) =
        query_tail_events_with_timestamps(conn, session_id, None, STRUCTURED_TAIL_EVENTS_LIMIT);
    let earliest_fetched_seq = events.first().map(|(seq, _, _)| *seq).unwrap_or(0);
    let mut projected = project_structured_events(events);

    if let Some(after_cursor) = after.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(after_seq) = parse_structured_cursor_seq(after_cursor) {
            let cursor_fell_off_window = had_older_raw && earliest_fetched_seq > after_seq + 1;
            if cursor_fell_off_window {
                let truncated = projected.len() > effective_limit;
                if truncated {
                    let split = projected.len() - effective_limit;
                    projected = projected.split_off(split);
                }
                return StructuredTranscriptPage {
                    found: true,
                    messages: projected.into_iter().map(|(_, _, m)| m).collect(),
                    has_earlier: true,
                    reset: true,
                };
            }
            // Filter on `last_seq > after_seq` so in-place updates (appended streaming
            // chunks, `ToolCallUpdate`, `QuestionResolved`) are always returned with their
            // stable `seq-{start_seq}` ID for frontend upsert-by-id.
            let mut newer: Vec<(u64, u64, AgentMessage)> = projected
                .into_iter()
                .filter(|(_, last_seq, _)| *last_seq > after_seq)
                .collect();
            let overflowed = newer.len() > effective_limit;
            if overflowed {
                let split = newer.len() - effective_limit;
                newer = newer.split_off(split);
                return StructuredTranscriptPage {
                    found: true,
                    messages: newer.into_iter().map(|(_, _, m)| m).collect(),
                    has_earlier: true,
                    reset: true,
                };
            }
            let has_earlier = newer.first().is_some_and(|(first_start_seq, _, _)| {
                session_has_events_before(conn, session_id, *first_start_seq)
            }) || session_has_events_before(conn, session_id, after_seq.saturating_add(1));
            return StructuredTranscriptPage {
                found: true,
                messages: newer.into_iter().map(|(_, _, m)| m).collect(),
                has_earlier,
                reset: false,
            };
        }
        // Unrecognized cursor (e.g. disk byte-offset `"20:0"` after machine went offline):
        // return a fresh tail window with `reset: true` so the client cleanly resyncs.
        let truncated = projected.len() > effective_limit;
        if truncated {
            let split = projected.len() - effective_limit;
            projected = projected.split_off(split);
        }
        let has_earlier = truncated || had_older_raw;
        return StructuredTranscriptPage {
            found: true,
            messages: projected.into_iter().map(|(_, _, m)| m).collect(),
            has_earlier,
            reset: true,
        };
    }

    let truncated = projected.len() > effective_limit;
    if truncated {
        let split = projected.len() - effective_limit;
        projected = projected.split_off(split);
    }
    let has_earlier = truncated
        || had_older_raw
        || projected.first().is_some_and(|(first_start_seq, _, _)| {
            session_has_events_before(conn, session_id, *first_start_seq)
        });
    StructuredTranscriptPage {
        found: true,
        messages: projected.into_iter().map(|(_, _, m)| m).collect(),
        has_earlier,
        reset: false,
    }
}

/// Reconstruct recent conversation messages from the tail window of `agent_session_events`
/// (including user prompts, assistant replies, thoughts, tool calls/updates, questions, plans,
/// and errors) so offline reads and cross-engine structured switches stay accurate even after
/// thousands of streaming events.
pub(crate) fn extract_structured_session_messages(
    conn: &Connection,
    session_id: &str,
) -> Vec<AgentMessage> {
    let (events, _) =
        query_tail_events_with_timestamps(conn, session_id, None, STRUCTURED_TAIL_EVENTS_LIMIT);
    project_structured_events(events)
        .into_iter()
        .map(|(_, _, m)| m)
        .collect()
}

impl MachineManager {
    /// Wrapper exposing `prepend_lost_session_replay_if_needed` to Hub routes
    /// without widening `machine_manager::structured_bots` visibility.
    pub(crate) fn prepend_lost_session_replay_if_needed(
        conn: &Connection,
        row: &AgentSessionRow,
        resume_acp_session_id: Option<&str>,
        base_system_prompt: Option<String>,
    ) -> (Option<String>, Option<u64>) {
        prepend_lost_session_replay_if_needed(conn, row, resume_acp_session_id, base_system_prompt)
    }

    /// Store the Hub's derived Vault key once at startup so background/manager-driven
    /// structured session resumes can resolve project Vault secrets alongside `OFFDESK_TERMINAL_ID`.
    pub fn set_vault_key(&self, key: [u8; 32]) {
        let _ = self.vault_key.set(key);
    }

    pub(crate) fn effective_vault_key(&self, override_key: Option<[u8; 32]>) -> Option<[u8; 32]> {
        override_key.or_else(|| self.vault_key.get().copied())
    }

    /// Persist an `AgentEvent::UserMessage` on `session_id` atomically via
    /// `append_event_tx` (advancing Hub-authoritative `last_event_seq` without
    /// touching `last_machine_seq`), record it in `hub_persisted_user_messages` so
    /// the echoed machine frame is deduplicated, and broadcast it to live browser
    /// & SSE subscribers.
    ///
    /// Callers MUST invoke this only AFTER `send_to_machine(AgentSessionPrompt)`
    /// succeeds so offline failures never poison `hub_persisted_user_messages`.
    pub(crate) fn persist_and_broadcast_user_message(&self, user_id: &str, session_id: &str, text: &str) {
        let event = AgentEvent::UserMessage {
            text: text.to_string(),
        };
        let Ok(event_json) = serde_json::to_string(&event) else {
            return;
        };
        let seq = {
            let Ok(conn) = self.db.get() else { return };
            match agent_sessions::append_event_tx(
                &conn,
                session_id,
                None,
                "user_message",
                &event_json,
                None,
            ) {
                Ok(Some(seq)) => seq,
                _ => return,
            }
        };
        self.record_hub_persisted_user_message(session_id, text);
        if let Ok(event_value) = serde_json::to_value(&event) {
            let _ = self.agent_session_event_tx.send(AgentSessionLiveEvent::Event {
                session_id: session_id.to_string(),
                seq,
                event: event_value,
            });
        }
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::AgentSessionEvent {
                session_id: session_id.to_string(),
                seq,
                event,
            },
        );
    }

    /// Ensure a structured `agent_sessions` row is live on its machine under a
    /// per-session single-flight lock (never holding SQLite locks across `.await`).
    ///
    /// If its status is dormant (`disconnected` / `error` / `exited`), transitions
    /// DB status to `starting` and resets `last_machine_seq` BEFORE dispatching
    /// `HubToMachine::AgentSessionStart` (rolling back status on send failure).
    /// When starting fresh (`acp_session_id == None`) with prior durable history,
    /// prepends a bounded one-time recovery replay context and records its pre-call
    /// watermark in `provider_session_cursor_seq`.
    pub(crate) async fn ensure_structured_session_running(
        &self,
        user_id: &str,
        session_id: &str,
        vault_key_override: Option<[u8; 32]>,
    ) -> Result<AgentSessionRow, StructuredModeError> {
        let lock = self.structured_session_lock(session_id);
        let _guard = lock.lock().await;

        let vault_key = self.effective_vault_key(vault_key_override);
        let (
            row,
            needs_resume,
            prev_status,
            prev_cursor_seq,
            replay_watermark,
            env_vars,
            system_prompt_extra,
            starting_row,
        ) = {
            let conn = self
                .db
                .get()
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            let row = agent_sessions::find_session(&conn, session_id)
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?
                .filter(|r| r.user_id == user_id)
                .ok_or_else(|| {
                    StructuredModeError::NotFound("Structured agent session not found".into())
                })?;
            let inactive = is_structured_session_inactive(&row.status);
            if !inactive {
                (
                    row.clone(),
                    false,
                    agent_sessions::status_from_name(&row.status),
                    row.provider_session_cursor_seq.max(0) as u64,
                    None,
                    HashMap::new(),
                    None,
                    row,
                )
            } else {
                if row.cwd.trim().is_empty() {
                    return Err(StructuredModeError::Conflict(
                        "Agent session has no working directory to resume in".into(),
                    ));
                }
                let prev_status = agent_sessions::status_from_name(&row.status);
                let prev_cursor_seq = row.provider_session_cursor_seq.max(0) as u64;
                let env_vars = build_structured_session_env_vars(
                    &conn,
                    user_id,
                    &row.cwd,
                    &row.id,
                    vault_key,
                    None,
                );
                let base_prompt =
                    build_structured_session_system_prompt(&conn, user_id, &row, None);
                let (system_prompt_extra, replay_watermark) =
                    prepend_lost_session_replay_if_needed(
                        &conn,
                        &row,
                        row.acp_session_id.as_deref(),
                        base_prompt,
                    );
                // DB-before-send: mark Starting and reset incarnation machine seq
                // before sending `AgentSessionStart` so early inbound frames never
                // race with DB state or get dropped by a stale `last_machine_seq`.
                agent_sessions::set_status(&conn, &row.id, AgentSessionStatus::Starting)
                    .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
                agent_sessions::reset_machine_seq(&conn, &row.id)
                    .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
                if let Some(sent_up_to_seq) = replay_watermark {
                    let _ = agent_sessions::update_provider_session_cursor(
                        &conn,
                        &row.id,
                        None,
                        sent_up_to_seq,
                    );
                }
                let starting_row = agent_sessions::find_session(&conn, &row.id)
                    .map_err(|e| StructuredModeError::Internal(e.to_string()))?
                    .unwrap_or_else(|| row.clone());
                (
                    row,
                    true,
                    prev_status,
                    prev_cursor_seq,
                    replay_watermark,
                    env_vars,
                    system_prompt_extra,
                    starting_row,
                )
            }
        };

        if !needs_resume {
            let online = self.machines.lock().await.contains_key(&row.machine_id);
            if !online {
                return Err(StructuredModeError::Conflict(
                    "Bot's machine is offline".into(),
                ));
            }
            return Ok(row);
        }

        let resume_model_id = row
            .current_model_id
            .clone()
            .or_else(|| row.requested_model_id.clone());

        if let Err(err) = self
            .send_to_machine(
                &row.machine_id,
                HubToMachine::AgentSessionStart {
                    session_id: row.id.clone(),
                    agent_kind: agent_sessions::kind_from_name(&row.agent_kind),
                    cwd: row.cwd.clone(),
                    auto_run: row.auto_run,
                    resume_acp_session_id: row.acp_session_id.clone(),
                    model_id: resume_model_id,
                    initial_seq: Some(row.last_event_seq.max(0) as u64),
                    env_vars,
                    system_prompt_extra,
                    sandbox: None,
                },
            )
            .await
        {
            if let Ok(conn) = self.db.get() {
                let _ = agent_sessions::set_status(&conn, &row.id, prev_status);
                if replay_watermark.is_some() {
                    let _ = agent_sessions::update_provider_session_cursor(
                        &conn,
                        &row.id,
                        row.acp_session_id.as_deref(),
                        prev_cursor_seq,
                    );
                }
            }
            return Err(StructuredModeError::Conflict(err));
        }

        self.publish_agent_session_updated(user_id, row_to_info(&starting_row));
        Ok(starting_row)
    }

    /// Deliver a message/prompt to a Bot's structured session:
    /// 1. Auto-resumes the structured session (with `OFFDESK_TERMINAL_ID`) if dormant.
    /// 2. Dispatches `HubToMachine::AgentSessionPrompt`.
    /// 3. Persists & broadcasts `AgentEvent::UserMessage` (and records in
    ///    `hub_persisted_user_messages`) ONLY AFTER `send_to_machine` succeeds so
    ///    offline send failures never poison the echo deduplication queue.
    pub(crate) async fn deliver_to_structured_session(
        &self,
        user_id: &str,
        session_id: &str,
        text: String,
        vault_key_override: Option<[u8; 32]>,
    ) -> Result<(), StructuredModeError> {
        let row = self
            .ensure_structured_session_running(user_id, session_id, vault_key_override)
            .await?;
        let checkpoint_key = self
            .db
            .get()
            .ok()
            .and_then(|conn| agent_sessions::next_turn_checkpoint_key(&conn, &row.id).ok());
        self.send_to_machine(
            &row.machine_id,
            HubToMachine::AgentSessionPrompt {
                session_id: row.id.clone(),
                text: text.clone(),
                system_prompt_delta: None,
                checkpoint_key,
            },
        )
        .await
        .map_err(StructuredModeError::Conflict)?;
        self.persist_and_broadcast_user_message(user_id, &row.id, &text);
        Ok(())
    }

    /// Bidirectional Terminal Bot runtime mode switch (`pty` <-> `structured`).
    pub async fn switch_bot_runtime_mode(
        &self,
        user_id: &str,
        bot_id: &str,
        req: SwitchRuntimeModeRequest,
        vault_key_override: Option<[u8; 32]>,
    ) -> Result<SwitchRuntimeModeOutcome, StructuredModeError> {
        let mode = req.mode.trim().to_ascii_lowercase();
        match mode.as_str() {
            "structured" => {
                self.switch_bot_to_structured(
                    user_id,
                    bot_id,
                    req.carry_context,
                    req.force,
                    req.wake,
                    vault_key_override,
                )
                .await
            }
            "pty" => {
                self.switch_bot_to_pty(user_id, bot_id, req.carry_context, req.force)
                    .await
            }
            _ => Err(StructuredModeError::BadRequest(format!(
                "Invalid runtime mode '{}'; expected 'structured' or 'pty'",
                req.mode
            ))),
        }
    }

    async fn switch_bot_to_structured(
        &self,
        user_id: &str,
        bot_id: &str,
        carry_context: bool,
        force: bool,
        wake: Option<bool>,
        vault_key_override: Option<[u8; 32]>,
    ) -> Result<SwitchRuntimeModeOutcome, StructuredModeError> {
        let (bot, existing_structured, current_agent_opt, latest_run) = {
            let conn = self
                .db
                .get()
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            let bot = terminal_bots::get_bot(&conn, user_id, bot_id)
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?
                .filter(|b| b.archived_at.is_none())
                .ok_or_else(|| StructuredModeError::NotFound("Bot not found".into()))?;
            let existing = bot
                .structured_session_id
                .as_deref()
                .and_then(|sid| agent_sessions::find_session(&conn, sid).ok().flatten())
                .filter(|s| s.user_id == user_id);
            let run = if bot.terminal_id.trim().is_empty() {
                None
            } else {
                agent_runs::latest_for_terminal(&conn, &bot.terminal_id)
                    .ok()
                    .flatten()
            };
            let current = run
                .as_ref()
                .filter(|r| r.ended_at.is_none() && r.agent != RunAgent::Other)
                .map(|r| r.agent.as_str().to_string())
                .or_else(|| {
                    bot.parsed_resume()
                        .and_then(|s| s.agent)
                        .filter(|a| *a != RunAgent::Other)
                        .map(|a| a.as_str().to_string())
                })
                .or_else(|| bot.engine.clone())
                .or_else(|| existing.as_ref().map(|s| s.agent_kind.clone()));
            (bot, existing, current, run)
        };

        let should_wake = wake.unwrap_or(bot.sleep_state != BotSleepState::Hibernated);

        // Idempotent: already in structured mode with a valid bound `agent_sessions` row.
        if bot.runtime_mode == "structured" {
            if let Some(existing) = existing_structured {
                if !should_wake {
                    return Ok(SwitchRuntimeModeOutcome {
                        structured_session_id: Some(existing.id),
                        resumed_session_ref: existing.acp_session_id,
                    });
                }
                let live = self
                    .ensure_structured_session_running(user_id, &existing.id, vault_key_override)
                    .await?;
                return Ok(SwitchRuntimeModeOutcome {
                    structured_session_id: Some(live.id),
                    resumed_session_ref: live.acp_session_id,
                });
            }
        }

        // Validate supported engine (400 if unsupported or unknown).
        let agent_kind =
            engine_to_agent_kind(current_agent_opt.as_deref()).map_err(StructuredModeError::BadRequest)?;
        let engine_str = agent_sessions::kind_name(agent_kind).to_string();

        // Check machine online, hibernation support, and PTY reachability.
        let (online, supports_hibernate, pty_reachable, machine_home) = {
            let machines = self.machines.lock().await;
            match machines.get(&bot.machine_id) {
                None => (false, false, false, None),
                Some(conn) => (
                    true,
                    conn.capabilities
                        .iter()
                        .any(|c| c == TERMINAL_HIBERNATE_CAPABILITY),
                    !bot.terminal_id.trim().is_empty()
                        && conn
                            .terminals
                            .get(&bot.terminal_id)
                            .is_some_and(|t| t.reachable),
                    (!conn.info.home_dir.trim().is_empty()).then(|| conn.info.home_dir.clone()),
                ),
            }
        };
        if should_wake && !online {
            return Err(StructuredModeError::Conflict(
                "Bot's machine is offline".into(),
            ));
        }

        // Busy / transitional sleep-state guard when `!force`.
        if !force {
            match bot.sleep_state {
                BotSleepState::Hibernating => {
                    return Err(StructuredModeError::Conflict(
                        "Bot is currently hibernating; retry shortly or pass force: true".into(),
                    ));
                }
                BotSleepState::Waking => {
                    return Err(StructuredModeError::Conflict(
                        "Bot is currently waking up; retry once active or pass force: true".into(),
                    ));
                }
                BotSleepState::Active => {
                    let busy = latest_run.as_ref().is_some_and(|r| {
                        r.ended_at.is_none()
                            && matches!(r.status, AgentRunStatus::Working | AgentRunStatus::Waiting)
                    });
                    if busy {
                        return Err(StructuredModeError::Conflict(
                            "Bot is currently busy; wait until idle or pass force: true".into(),
                        ));
                    }
                }
                BotSleepState::Hibernated | BotSleepState::WakeFailed => {}
            }
        }

        // Best-effort probe current live model before tearing down PTY.
        let probed_model = if bot.sleep_state == BotSleepState::Active && pty_reachable {
            match tokio::time::timeout(
                MODEL_PROBE_BUDGET,
                self.terminal_transcript(user_id, &bot.machine_id, &bot.terminal_id, None, None, 1),
            )
            .await
            {
                Ok(Ok(conv)) => conv.usage.and_then(|u| u.model),
                _ => None,
            }
        } else {
            None
        };

        // Gracefully hibernate active PTY (preserving `terminal_bots` row and `terminal_id`).
        if bot.sleep_state == BotSleepState::Active && pty_reachable && supports_hibernate {
            if let Err(err) = self.hibernate_bot_inner(user_id, bot_id, false).await {
                if !force {
                    return Err(match err {
                        HibernateError::NotFound(m) => StructuredModeError::NotFound(m),
                        HibernateError::Conflict(m) => StructuredModeError::Conflict(m),
                        HibernateError::Internal(m) => StructuredModeError::Internal(m),
                    });
                }
                tracing::warn!(
                    bot_id = %bot.id,
                    "hibernate_bot_inner failed during forced PTY->structured switch: {:?}",
                    err
                );
            }
        }
        if !bot.terminal_id.trim().is_empty() {
            self.end_terminal_runs_cleanly(Some(user_id.to_string()), &bot.terminal_id);
            self.agents_here.lock().unwrap().remove(&bot.terminal_id);
        }

        let vault_key = self.effective_vault_key(vault_key_override);

        // Re-read fresh bot & terminal_session (populated by `TerminalHibernated` if active)
        // and create/reuse the bound `agent_sessions` row.
        let (
            session_id,
            reused_existing,
            prev_reused_status,
            cwd,
            model_id,
            resumed_session_ref,
            initial_seq,
            env_vars,
            system_prompt_extra,
        ) = {
            let conn = self
                .db
                .get()
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            let fresh_bot = terminal_bots::get_bot(&conn, user_id, bot_id)
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?
                .filter(|b| b.archived_at.is_none())
                .ok_or_else(|| StructuredModeError::NotFound("Bot not found".into()))?;
            let term_session = if fresh_bot.terminal_id.trim().is_empty() {
                None
            } else {
                terminal_sessions::find_by_id(&conn, &fresh_bot.terminal_id)
                    .ok()
                    .flatten()
            };
            let old_snap = fresh_bot.parsed_resume();
            let cwd = old_snap
                .as_ref()
                .map(|s| s.cwd.clone())
                .filter(|c| !c.trim().is_empty())
                .or_else(|| {
                    term_session
                        .as_ref()
                        .map(|ts| ts.cwd.clone())
                        .filter(|c| !c.trim().is_empty())
                })
                .or_else(|| {
                    fresh_bot.space_id.as_deref().and_then(|sid| {
                        crate::db::spaces::get_space(&conn, user_id, sid)
                            .ok()
                            .flatten()
                            .and_then(|s| s.default_cwd)
                            .filter(|c| !c.trim().is_empty())
                    })
                })
                .or(machine_home)
                .unwrap_or_else(|| "~".to_string());

            let workspace_group_id = term_session
                .as_ref()
                .and_then(|ts| ts.workspace_group_id.clone());

            let captured_ref = extract_native_session_ref(&fresh_bot, term_session.as_ref());
            let resumed_ref = if carry_context { captured_ref } else { None };
            let model_id = probed_model.or_else(|| {
                old_snap
                    .as_ref()
                    .and_then(|snap| extract_model_from_argv(&snap.argv))
            });

            // Reuse existing bound `agent_sessions` row if same engine & machine; else create new.
            let reusable = fresh_bot
                .structured_session_id
                .as_deref()
                .and_then(|sid| agent_sessions::find_session(&conn, sid).ok().flatten())
                .filter(|s| {
                    s.user_id == user_id
                        && s.machine_id == fresh_bot.machine_id
                        && s.agent_kind == engine_str
                });

            let initial_session_status = if should_wake {
                AgentSessionStatus::Starting
            } else {
                AgentSessionStatus::Disconnected
            };

            let (sid, reused, prev_status, initial_seq, effective_model) = match reusable {
                Some(existing) => {
                    let prev_status = agent_sessions::status_from_name(&existing.status);
                    let eff_model = model_id
                        .clone()
                        .or(existing.current_model_id.clone())
                        .or(existing.requested_model_id.clone());
                    if !carry_context {
                        agent_sessions::clear_acp_session_id(&conn, &existing.id)
                            .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
                    }
                    agent_sessions::apply_update(
                        &conn,
                        &existing.id,
                        Some(initial_session_status),
                        Some(&fresh_bot.name),
                        resumed_ref.as_deref(),
                        None,
                        eff_model.as_deref(),
                    )
                    .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
                    if should_wake {
                        agent_sessions::reset_machine_seq(&conn, &existing.id)
                            .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
                    }
                    if let Some(ref m) = eff_model {
                        let _ = agent_sessions::set_model(&conn, &existing.id, m);
                    }
                    let seq = existing.last_event_seq.max(0) as u64;
                    (existing.id, true, Some(prev_status), Some(seq), eff_model)
                }
                None => {
                    let new_sid = uuid::Uuid::new_v4().to_string();
                    agent_sessions::insert_session(
                        &conn,
                        &new_sid,
                        user_id,
                        &fresh_bot.machine_id,
                        agent_kind,
                        &cwd,
                        &fresh_bot.name,
                        initial_session_status,
                        true,
                        workspace_group_id.as_deref(),
                        model_id.as_deref(),
                    )
                    .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
                    if let Some(ref acp_ref) = resumed_ref {
                        agent_sessions::apply_update(
                            &conn,
                            &new_sid,
                            None,
                            None,
                            Some(acp_ref),
                            None,
                            None,
                        )
                        .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
                    }
                    let _ = bot_items::update_bot_profile(
                        &conn,
                        user_id,
                        &new_sid,
                        bot_items::BotProfilePatch {
                            handle: Some(Some(fresh_bot.handle.as_str())),
                            space_id: fresh_bot.space_id.as_deref().map(Some),
                            persistent: Some(true),
                        },
                    );
                    (new_sid, false, None, None, model_id)
                }
            };

            let env_vars = build_structured_session_env_vars(
                &conn,
                user_id,
                &cwd,
                &sid,
                vault_key,
                Some(&fresh_bot.terminal_id),
            );
            let session_row = agent_sessions::find_session(&conn, &sid)
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?
                .ok_or_else(|| {
                    StructuredModeError::Internal("newly created agent_session missing".into())
                })?;
            let base_prompt = build_structured_session_system_prompt(
                &conn,
                user_id,
                &session_row,
                Some(&fresh_bot),
            );
            let system_prompt_extra = if carry_context {
                let (combined, wm) = prepend_lost_session_replay_if_needed(
                    &conn,
                    &session_row,
                    resumed_ref.as_deref(),
                    base_prompt,
                );
                if let Some(sent_up_to_seq) = wm {
                    let _ = agent_sessions::update_provider_session_cursor(
                        &conn,
                        &sid,
                        None,
                        sent_up_to_seq,
                    );
                }
                combined
            } else {
                base_prompt
            };

            (
                sid,
                reused,
                prev_status,
                cwd,
                effective_model,
                resumed_ref,
                initial_seq,
                env_vars,
                system_prompt_extra,
            )
        };

        // Dispatch `HubToMachine::AgentSessionStart` with `OFFDESK_TERMINAL_ID` when waking immediately.
        // When `should_wake == false` (e.g. hibernated Bot lazy migration), leave the bound
        // `agent_sessions` row in `Disconnected` state so the first prompt/message auto-resumes it on demand.
        if should_wake {
            let lock = self.structured_session_lock(&session_id);
            let _guard = lock.lock().await;
            if let Err(err) = self
                .send_to_machine(
                    &bot.machine_id,
                    HubToMachine::AgentSessionStart {
                        session_id: session_id.clone(),
                        agent_kind,
                        cwd,
                        auto_run: true,
                        resume_acp_session_id: resumed_session_ref.clone(),
                        model_id,
                        initial_seq,
                        env_vars,
                        system_prompt_extra,
                        sandbox: None,
                    },
                )
                .await
            {
                if let Ok(conn) = self.db.get() {
                    if reused_existing {
                        if let Some(prev) = prev_reused_status {
                            let _ = agent_sessions::set_status(&conn, &session_id, prev);
                        }
                    } else {
                        let _ = agent_sessions::delete_session(&conn, &session_id);
                    }
                }
                return Err(StructuredModeError::Conflict(err));
            }
        }

        // Update `terminal_bots`: `runtime_mode = "structured"`, `structured_session_id = Some(sid)`,
        // `sleep_state = Active`. Explicitly clear `agent_session_ref` when `carry_context == false`
        // so old PTY history cannot leak into the fresh structured session.
        let session_info = {
            let conn = self
                .db
                .get()
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            terminal_bots::set_structured_runtime(
                &conn,
                &bot.id,
                &engine_str,
                &session_id,
                !carry_context,
            )
            .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            if !carry_context && !bot.terminal_id.trim().is_empty() {
                let _ = conn.execute(
                    "UPDATE terminal_sessions SET agent_session_ref = NULL WHERE id = ?1",
                    rusqlite::params![bot.terminal_id],
                );
            }
            let _ = bot_dossier::close_notices_for_bot(&conn, &bot.id);
            agent_sessions::find_session(&conn, &session_id)
                .ok()
                .flatten()
                .map(|r| row_to_info(&r))
        };

        if let Some(info) = session_info {
            if reused_existing {
                self.publish_agent_session_updated(user_id, info);
            } else {
                self.publish_agent_session_created(user_id, info);
            }
        }
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::TerminalBotsChanged {
                bot_id: bot.id.clone(),
                action: "runtime_mode_changed".to_string(),
            },
        );

        Ok(SwitchRuntimeModeOutcome {
            structured_session_id: Some(session_id),
            resumed_session_ref,
        })
    }

    /// Upgrade ANY legacy PTY AI conversation (a Bot's clone in `terminal_bot_sessions`,
    /// a `side_chats` branch, a standalone Claude/Codex/Antigravity PTY, or a Bot's
    /// primary terminal) into a Native Structured `agent_sessions` row without PTY.
    /// Preserves native CLI session resume (`acp_session_id`) or carries recent turns,
    /// rewires `terminal_bot_sessions` and `side_chats` atomically, and destroys the
    /// legacy PTY so no ghost terminal remains.
    pub async fn upgrade_terminal_to_structured(
        &self,
        user_id: &str,
        machine_id: &str,
        terminal_id: &str,
        req: UpgradeTerminalToStructuredRequest,
        vault_key_override: Option<[u8; 32]>,
    ) -> Result<UpgradeTerminalToStructuredOutcome, StructuredModeError> {
        if !self.user_can_access_machine(user_id, machine_id).await {
            return Err(StructuredModeError::NotFound("Machine not found".into()));
        }

        // 1. Idempotent if `terminal_id` is already a structured `agent_sessions` row.
        let existing_structured = {
            let conn = self
                .db
                .get()
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            agent_sessions::find_session(&conn, terminal_id)
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?
                .filter(|s| s.user_id == user_id && s.machine_id == machine_id)
        };
        if let Some(existing) = existing_structured {
            let live = self
                .ensure_structured_session_running(user_id, &existing.id, vault_key_override)
                .await?;
            let resumed = live.acp_session_id.clone();
            return Ok(UpgradeTerminalToStructuredOutcome {
                session: row_to_info(&live),
                old_terminal_id: terminal_id.to_string(),
                carried_messages: 0,
                resumed_session_ref: resumed,
            });
        }

        // 2. Inspect owning Bot, `terminal_sessions` row, and latest `agent_runs`.
        let (term_session, latest_run, bot_owner) = {
            let conn = self
                .db
                .get()
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            let ts = terminal_sessions::find_by_id(&conn, terminal_id)
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            let run = agent_runs::latest_for_terminal(&conn, terminal_id)
                .ok()
                .flatten();
            let bot = terminal_bots::find_active_bot_by_terminal(&conn, terminal_id)
                .ok()
                .flatten()
                .filter(|b| b.user_id == user_id);
            (ts, run, bot)
        };

        // 3. If this terminal is a Bot's primary terminal, delegate to `switch_bot_runtime_mode`.
        if let Some(ref bot) = bot_owner {
            if bot.terminal_id == terminal_id {
                let outcome = self
                    .switch_bot_runtime_mode(
                        user_id,
                        &bot.id,
                        SwitchRuntimeModeRequest {
                            mode: "structured".to_string(),
                            carry_context: req.carry_context,
                            force: req.force,
                            wake: Some(true),
                        },
                        vault_key_override,
                    )
                    .await?;
                let sid = outcome.structured_session_id.ok_or_else(|| {
                    StructuredModeError::Internal(
                        "switch_bot_runtime_mode returned no structured_session_id".into(),
                    )
                })?;
                let session = {
                    let conn = self
                        .db
                        .get()
                        .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
                    agent_sessions::find_session(&conn, &sid)
                        .map_err(|e| StructuredModeError::Internal(e.to_string()))?
                        .map(|r| row_to_info(&r))
                        .ok_or_else(|| {
                            StructuredModeError::Internal(
                                "structured session missing after mode switch".into(),
                            )
                        })?
                };
                return Ok(UpgradeTerminalToStructuredOutcome {
                    session,
                    old_terminal_id: terminal_id.to_string(),
                    carried_messages: 0,
                    resumed_session_ref: outcome.resumed_session_ref,
                });
            }
        }

        // 4. Verify machine online & terminal exists.
        let (online, supports_hibernate, live_term, machine_home) = {
            let machines = self.machines.lock().await;
            match machines.get(machine_id) {
                None => (false, false, None, None),
                Some(conn) => (
                    true,
                    conn.capabilities
                        .iter()
                        .any(|c| c == TERMINAL_HIBERNATE_CAPABILITY),
                    conn.terminals.get(terminal_id).cloned(),
                    (!conn.info.home_dir.trim().is_empty()).then(|| conn.info.home_dir.clone()),
                ),
            }
        };
        if !online {
            return Err(StructuredModeError::Conflict(
                "Target machine is offline".into(),
            ));
        }
        if live_term.is_none() && term_session.is_none() {
            return Err(StructuredModeError::NotFound("Terminal not found".into()));
        }
        if let Some(ref ts) = term_session {
            if ts.machine_id != machine_id {
                return Err(StructuredModeError::NotFound("Terminal not found".into()));
            }
        }

        // 5. Busy guard when `!req.force`.
        if !req.force {
            let busy = latest_run.as_ref().is_some_and(|r| {
                r.ended_at.is_none()
                    && matches!(r.status, AgentRunStatus::Working | AgentRunStatus::Waiting)
            });
            if busy {
                return Err(StructuredModeError::Conflict(
                    "Conversation is currently busy; wait until idle or pass force: true".into(),
                ));
            }
        }

        // 6. Infer AI engine (Claude / Codex / Antigravity); reject plain shells.
        let inferred_engine = latest_run
            .as_ref()
            .filter(|r| r.ended_at.is_none() && r.agent != RunAgent::Other)
            .map(|r| r.agent.as_str().to_string())
            .or_else(|| {
                latest_run
                    .as_ref()
                    .filter(|r| r.agent != RunAgent::Other)
                    .map(|r| r.agent.as_str().to_string())
            })
            .or_else(|| {
                term_session
                    .as_ref()
                    .and_then(|ts| ts.resume_json.as_deref())
                    .and_then(|raw| serde_json::from_str::<BotResumeSnapshot>(raw).ok())
                    .and_then(|snap| snap.agent)
                    .filter(|a| *a != RunAgent::Other)
                    .map(|a| a.as_str().to_string())
            })
            .or_else(|| {
                bot_owner
                    .as_ref()
                    .and_then(|b| b.engine.clone())
                    .filter(|e| !e.trim().is_empty())
            })
            .or_else(|| {
                let candidate = live_term
                    .as_ref()
                    .map(|t| t.title.as_str())
                    .or_else(|| term_session.as_ref().map(|ts| ts.title.as_str()))
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if candidate.contains("claude") {
                    Some("claude".to_string())
                } else if candidate.contains("codex") {
                    Some("codex".to_string())
                } else if candidate.contains("antigravity") || candidate.contains("agy") {
                    Some("antigravity".to_string())
                } else {
                    None
                }
            });
        let agent_kind = engine_to_agent_kind(inferred_engine.as_deref())
            .map_err(StructuredModeError::BadRequest)?;
        let run_agent = agent_kind_to_run_agent(agent_kind).unwrap_or(RunAgent::Other);

        // 7. Best-effort probe transcript BEFORE closing the PTY to capture live model &
        //    fallback handoff messages if no native CLI session ref is recorded.
        let is_live = live_term.is_some();
        let (probed_model, fallback_handoff) = if is_live {
            match tokio::time::timeout(
                MODEL_PROBE_BUDGET,
                self.terminal_transcript(user_id, machine_id, terminal_id, None, None, 40),
            )
            .await
            {
                Ok(Ok(conv)) if conv.found => {
                    let model = conv.usage.and_then(|u| u.model);
                    let handoff = if req.carry_context {
                        super::bot_hibernation::format_runtime_handoff_context(
                            &conv.messages,
                            Some(run_agent),
                            run_agent,
                        )
                    } else {
                        None
                    };
                    (model, handoff)
                }
                _ => (None, None),
            }
        } else {
            (None, None)
        };

        // 8. Gracefully hibernate (captures `agent_session_ref` + `resume_json`) or destroy old PTY.
        if is_live {
            if supports_hibernate && live_term.as_ref().is_some_and(|t| t.reachable) {
                if let Err(err) = self.hibernate_raw_terminal(machine_id, terminal_id).await {
                    if !req.force {
                        return Err(match err {
                            HibernateError::NotFound(m) => StructuredModeError::NotFound(m),
                            HibernateError::Conflict(m) => StructuredModeError::Conflict(m),
                            HibernateError::Internal(m) => StructuredModeError::Internal(m),
                        });
                    }
                    tracing::warn!(
                        terminal_id = %terminal_id,
                        "hibernate_raw_terminal failed during forced PTY->structured upgrade: {:?}",
                        err
                    );
                    let _ = self
                        .send_to_machine(
                            machine_id,
                            HubToMachine::DestroyTerminal {
                                terminal_id: terminal_id.to_string(),
                            },
                        )
                        .await;
                }
            } else {
                let _ = self
                    .send_to_machine(
                        machine_id,
                        HubToMachine::DestroyTerminal {
                            terminal_id: terminal_id.to_string(),
                        },
                    )
                    .await;
            }
            // Remove from in-memory live terminal map so UI snapshot drops the old PTY right away.
            let removed = {
                let mut machines = self.machines.lock().await;
                machines
                    .get_mut(machine_id)
                    .and_then(|conn| conn.terminals.remove(terminal_id))
                    .is_some()
            };
            if removed {
                self.send_event(
                    Some(user_id.to_string()),
                    BrowserEvent::TerminalDestroyed {
                        machine_id: machine_id.to_string(),
                        terminal_id: terminal_id.to_string(),
                    },
                );
            }
        }
        self.end_terminal_runs_cleanly(Some(user_id.to_string()), terminal_id);
        self.agents_here.lock().unwrap().remove(terminal_id);

        let vault_key = self.effective_vault_key(vault_key_override);

        // 9. Re-read fresh `terminal_sessions` row (populated by `TerminalHibernated`) and
        //    create the new Native Structured `agent_sessions` row.
        let new_sid = uuid::Uuid::new_v4().to_string();
        let (cwd, model_id, resumed_session_ref, env_vars, system_prompt_extra) = {
            let conn = self
                .db
                .get()
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            let fresh_ts = terminal_sessions::find_by_id(&conn, terminal_id)
                .ok()
                .flatten();
            let parsed_snap = fresh_ts
                .as_ref()
                .and_then(|ts| ts.resume_json.as_deref())
                .and_then(|raw| serde_json::from_str::<BotResumeSnapshot>(raw).ok());
            let cwd = live_term
                .as_ref()
                .map(|t| t.cwd.clone())
                .filter(|c| !c.trim().is_empty())
                .or_else(|| {
                    fresh_ts
                        .as_ref()
                        .map(|ts| ts.cwd.clone())
                        .filter(|c| !c.trim().is_empty())
                })
                .or_else(|| {
                    parsed_snap
                        .as_ref()
                        .map(|s| s.cwd.clone())
                        .filter(|c| !c.trim().is_empty())
                })
                .or(machine_home)
                .unwrap_or_else(|| "~".to_string());
            let title = fresh_ts
                .as_ref()
                .and_then(|ts| ts.custom_title.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .or_else(|| {
                    live_term
                        .as_ref()
                        .map(|t| t.title.trim().to_string())
                        .filter(|s| !s.is_empty())
                })
                .or_else(|| {
                    fresh_ts
                        .as_ref()
                        .map(|ts| ts.title.trim().to_string())
                        .filter(|s| !s.is_empty())
                })
                .or_else(|| bot_owner.as_ref().map(|b| b.name.clone()))
                .unwrap_or_else(|| title_from_cwd(&cwd));
            let workspace_group_id = fresh_ts
                .as_ref()
                .and_then(|ts| ts.workspace_group_id.clone());

            // Never inherit `bot.agent_session_ref` (that belongs to the Bot's main chat);
            // only resume the clone/terminal's own captured native session ref.
            let captured_ref = fresh_ts
                .as_ref()
                .and_then(|ts| ts.agent_session_ref.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .or_else(|| {
                    parsed_snap
                        .as_ref()
                        .and_then(|snap| extract_session_ref_from_argv(&snap.argv, snap.agent))
                });
            let resumed_ref = if req.carry_context { captured_ref } else { None };
            let model_id = probed_model.or_else(|| {
                parsed_snap
                    .as_ref()
                    .and_then(|snap| extract_model_from_argv(&snap.argv))
            });

            agent_sessions::insert_session(
                &conn,
                &new_sid,
                user_id,
                machine_id,
                agent_kind,
                &cwd,
                &title,
                AgentSessionStatus::Starting,
                true,
                workspace_group_id.as_deref(),
                model_id.as_deref(),
            )
            .map_err(|e| StructuredModeError::Internal(e.to_string()))?;

            if let Some(ref acp_ref) = resumed_ref {
                agent_sessions::apply_update(
                    &conn,
                    &new_sid,
                    None,
                    None,
                    Some(acp_ref),
                    None,
                    None,
                )
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            }

            if let Some(ref bot) = bot_owner {
                let _ = bot_items::update_bot_profile(
                    &conn,
                    user_id,
                    &new_sid,
                    bot_items::BotProfilePatch {
                        handle: None,
                        space_id: bot.space_id.as_deref().map(Some),
                        persistent: Some(true),
                    },
                );
            }

            let env_vars = build_structured_session_env_vars(
                &conn,
                user_id,
                &cwd,
                &new_sid,
                vault_key,
                Some(&new_sid),
            );
            let session_row = agent_sessions::find_session(&conn, &new_sid)
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?
                .ok_or_else(|| {
                    StructuredModeError::Internal("newly created agent_session missing".into())
                })?;
            let system_prompt_extra = build_structured_session_system_prompt(
                &conn,
                user_id,
                &session_row,
                bot_owner.as_ref(),
            );
            (cwd, model_id, resumed_ref, env_vars, system_prompt_extra)
        };

        // 10. Start the structured driver process on the machine.
        {
            let lock = self.structured_session_lock(&new_sid);
            let _guard = lock.lock().await;
            if let Err(err) = self
                .send_to_machine(
                    machine_id,
                    HubToMachine::AgentSessionStart {
                        session_id: new_sid.clone(),
                        agent_kind,
                        cwd,
                        auto_run: true,
                        resume_acp_session_id: resumed_session_ref.clone(),
                        model_id,
                        initial_seq: None,
                        env_vars,
                        system_prompt_extra,
                        sandbox: None,
                    },
                )
                .await
            {
                if let Ok(conn) = self.db.get() {
                    let _ = agent_sessions::delete_session(&conn, &new_sid);
                }
                return Err(StructuredModeError::Conflict(err));
            }
        }

        // 11. Rewire `terminal_bot_sessions` & `side_chats` to `new_sid` and mark old PTY destroyed.
        let (session_info, rewired_bot_id, rewired_self_side, rewired_child_sides) = {
            let conn = self
                .db
                .get()
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            let rewired_bot_id =
                terminal_bots::rewire_session_terminal_id(&conn, terminal_id, &new_sid)
                    .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            let (self_side, child_sides) =
                crate::db::side_chats::rewire_terminal_id(&conn, user_id, terminal_id, &new_sid)
                    .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            let _ = terminal_sessions::mark_destroyed(&conn, terminal_id);
            let info = agent_sessions::find_session(&conn, &new_sid)
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?
                .map(|r| row_to_info(&r))
                .ok_or_else(|| {
                    StructuredModeError::Internal("newly created agent_session missing".into())
                })?;
            (info, rewired_bot_id, self_side, child_sides)
        };

        self.publish_agent_session_created(user_id, session_info.clone());

        if let Some(self_side) = rewired_self_side {
            self.send_event(
                Some(user_id.to_string()),
                BrowserEvent::SideChatUpdated {
                    terminal_id: terminal_id.to_string(),
                    side_chat: None,
                },
            );
            self.send_event(
                Some(user_id.to_string()),
                BrowserEvent::SideChatUpdated {
                    terminal_id: new_sid.clone(),
                    side_chat: Some(self_side),
                },
            );
        }
        for child in rewired_child_sides {
            self.send_event(
                Some(user_id.to_string()),
                BrowserEvent::SideChatUpdated {
                    terminal_id: child.terminal_id.clone(),
                    side_chat: Some(child),
                },
            );
        }
        if let Some(bot_id) = rewired_bot_id {
            self.send_event(
                Some(user_id.to_string()),
                BrowserEvent::TerminalBotsChanged {
                    bot_id,
                    action: "session_upgraded_structured".to_string(),
                },
            );
        }

        // 12. If no native session ref was available to resume, deliver fallback handoff turns.
        let carried_messages = if resumed_session_ref.is_none() {
            if let Some((handoff_text, count)) = fallback_handoff {
                let checkpoint_key = self
                    .db
                    .get()
                    .ok()
                    .and_then(|conn| agent_sessions::next_turn_checkpoint_key(&conn, &new_sid).ok());
                if self
                    .send_to_machine(
                        machine_id,
                        HubToMachine::AgentSessionPrompt {
                            session_id: new_sid.clone(),
                            text: handoff_text.clone(),
                            system_prompt_delta: None,
                            checkpoint_key,
                        },
                    )
                    .await
                    .is_ok()
                {
                    self.persist_and_broadcast_user_message(user_id, &new_sid, &handoff_text);
                    count
                } else {
                    0
                }
            } else {
                0
            }
        } else {
            0
        };

        Ok(UpgradeTerminalToStructuredOutcome {
            session: session_info,
            old_terminal_id: terminal_id.to_string(),
            carried_messages,
            resumed_session_ref,
        })
    }

    async fn switch_bot_to_pty(
        &self,
        user_id: &str,
        bot_id: &str,
        carry_context: bool,
        force: bool,
    ) -> Result<SwitchRuntimeModeOutcome, StructuredModeError> {
        let (bot, bound_session) = {
            let conn = self
                .db
                .get()
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            let bot = terminal_bots::get_bot(&conn, user_id, bot_id)
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?
                .filter(|b| b.archived_at.is_none())
                .ok_or_else(|| StructuredModeError::NotFound("Bot not found".into()))?;
            let session = bot
                .structured_session_id
                .as_deref()
                .and_then(|sid| agent_sessions::find_session(&conn, sid).ok().flatten());
            (bot, session)
        };

        // Idempotent if already in PTY mode.
        if bot.runtime_mode == "pty" && bot.structured_session_id.is_none() {
            return Ok(SwitchRuntimeModeOutcome {
                structured_session_id: None,
                resumed_session_ref: bot.agent_session_ref,
            });
        }

        if !force {
            if let Some(ref session) = bound_session {
                if session.status == "working" {
                    return Err(StructuredModeError::Conflict(
                        "Bot is currently busy; wait until idle or pass force: true".into(),
                    ));
                }
            }
        }

        let (online, supports_hibernate, pty_reachable) = {
            let machines = self.machines.lock().await;
            match machines.get(&bot.machine_id) {
                None => (false, false, false),
                Some(conn) => (
                    true,
                    conn.capabilities
                        .iter()
                        .any(|c| c == TERMINAL_HIBERNATE_CAPABILITY),
                    !bot.terminal_id.trim().is_empty()
                        && conn
                            .terminals
                            .get(&bot.terminal_id)
                            .is_some_and(|t| t.reachable),
                ),
            }
        };
        if !online {
            return Err(StructuredModeError::Conflict(
                "Bot's machine is offline".into(),
            ));
        }

        // Send `AgentSessionKill` if the structured session is live.
        if let Some(ref session) = bound_session {
            if !is_structured_session_inactive(&session.status) {
                let _ = self
                    .send_to_machine(
                        &bot.machine_id,
                        HubToMachine::AgentSessionKill {
                            session_id: session.id.clone(),
                        },
                    )
                    .await;
            }
            let updated_info = {
                let conn = self
                    .db
                    .get()
                    .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
                let _ = agent_sessions::set_status(
                    &conn,
                    &session.id,
                    AgentSessionStatus::Disconnected,
                );
                agent_sessions::find_session(&conn, &session.id)
                    .ok()
                    .flatten()
                    .map(|r| row_to_info(&r))
            };
            if let Some(info) = updated_info {
                self.publish_agent_session_updated(user_id, info);
            }
        }

        // Read `acp_session_id` + `model_id` from bound session and write back into
        // `agent_session_ref` + `resume_json` so PTY resumes the exact same conversation.
        let acp_session_id = bound_session
            .as_ref()
            .and_then(|s| s.acp_session_id.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let latest_model_id = bound_session.as_ref().and_then(|s| {
            s.current_model_id
                .clone()
                .or_else(|| s.requested_model_id.clone())
        });
        let resumed_session_ref = if carry_context {
            acp_session_id.clone()
        } else {
            None
        };

        let should_wake_pty = {
            let conn = self
                .db
                .get()
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            let term_session = if bot.terminal_id.trim().is_empty() {
                None
            } else {
                terminal_sessions::find_by_id(&conn, &bot.terminal_id)
                    .ok()
                    .flatten()
            };
            let old_snap = bot.parsed_resume();
            let effective_agent = bound_session
                .as_ref()
                .and_then(|s| agent_kind_to_run_agent(agent_sessions::kind_from_name(&s.agent_kind)))
                .or_else(|| old_snap.as_ref().and_then(|s| s.agent))
                .or_else(|| bot.engine.as_deref().map(RunAgent::from_name))
                .filter(|a| *a != RunAgent::Other);
            let cwd = bound_session
                .as_ref()
                .map(|s| s.cwd.clone())
                .filter(|c| !c.trim().is_empty())
                .or_else(|| old_snap.as_ref().map(|s| s.cwd.clone()).filter(|c| !c.is_empty()))
                .or_else(|| term_session.as_ref().map(|ts| ts.cwd.clone()).filter(|c| !c.is_empty()))
                .unwrap_or_else(|| "~".to_string());
            let cols = old_snap
                .as_ref()
                .map(|s| s.cols)
                .filter(|&c| c > 0)
                .or_else(|| {
                    term_session
                        .as_ref()
                        .and_then(|ts| u16::try_from(ts.cols).ok())
                        .filter(|&c| c > 0)
                })
                .unwrap_or(120);
            let rows = old_snap
                .as_ref()
                .map(|s| s.rows)
                .filter(|&r| r > 0)
                .or_else(|| {
                    term_session
                        .as_ref()
                        .and_then(|ts| u16::try_from(ts.rows).ok())
                        .filter(|&r| r > 0)
                })
                .unwrap_or(36);

            let mut argv = if let Some(ref sid) = resumed_session_ref {
                Self::synthesize_resume_argv(effective_agent, Some(sid))
            } else {
                Vec::new()
            };
            if effective_agent == Some(RunAgent::Codex) {
                if let Some(ref raw_model) = latest_model_id {
                    let (base, effort) = strip_effort_suffix(raw_model);
                    argv = apply_codex_model_effort_argv(&argv, Some(base), effort);
                }
            }
            let new_snap = BotResumeSnapshot {
                agent: effective_agent,
                argv,
                cwd,
                cols,
                rows,
                bot: old_snap.as_ref().map(|s| s.bot).unwrap_or(true),
                manager: bot.is_manager,
                permission_mode: old_snap
                    .as_ref()
                    .and_then(|s| s.permission_mode)
                    .or(Some(AgentPermissionMode::Auto)),
            };
            let resume_json = serde_json::to_string(&new_snap)
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;

            if !bot.terminal_id.trim().is_empty() && !pty_reachable && supports_hibernate {
                terminal_bots::restore_pty_from_structured(
                    &conn,
                    &bot.id,
                    &bot.terminal_id,
                    effective_agent.map(|a| a.as_str()),
                    resumed_session_ref.as_deref(),
                    &resume_json,
                    now_ms(),
                )
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
                true
            } else {
                terminal_bots::update_bot_runtime_mode(&conn, &bot.id, "pty", None)
                    .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
                if let Some(agent) = effective_agent {
                    let _ = terminal_bots::set_rewound_session(
                        &conn,
                        &bot.id,
                        resumed_session_ref.as_deref(),
                        agent,
                        Some(&resume_json),
                    );
                }
                false
            }
        };

        if should_wake_pty {
            self.ensure_bot_awake(&bot.id).await.map_err(|e| match e {
                WakeError::NotFound => StructuredModeError::NotFound("Bot not found".into()),
                WakeError::MachineOffline(m)
                | WakeError::Unsupported(m)
                | WakeError::Conflict(m) => StructuredModeError::Conflict(m),
                WakeError::Internal(m) => StructuredModeError::Internal(m),
            })?;
        }

        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::TerminalBotsChanged {
                bot_id: bot.id.clone(),
                action: "runtime_mode_changed".to_string(),
            },
        );

        Ok(SwitchRuntimeModeOutcome {
            structured_session_id: None,
            resumed_session_ref,
        })
    }

    /// Zero-restart same-engine model/effort switch OR cross-engine switch for a structured Bot.
    pub(crate) async fn switch_structured_bot_model(
        &self,
        user_id: &str,
        bot: &TerminalBotRow,
        session_id: &str,
        req: SwitchBotModelRequest,
        effort: Option<String>,
        model_req: Option<String>,
    ) -> Result<SwitchBotModelOutcome, SwitchRuntimeError> {
        let session = {
            let conn = self
                .db
                .get()
                .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?;
            agent_sessions::find_session(&conn, session_id)
                .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?
                .filter(|s| s.user_id == user_id)
                .ok_or_else(|| {
                    SwitchRuntimeError::NotFound("Structured agent session not found".into())
                })?
        };

        let current_agent =
            agent_kind_to_run_agent(agent_sessions::kind_from_name(&session.agent_kind))
                .or_else(|| bot.engine.as_deref().map(RunAgent::from_name))
                .filter(|a| *a != RunAgent::Other);

        let (online, installed_agents) = {
            let machines = self.machines.lock().await;
            match machines.get(&bot.machine_id) {
                None => (false, Vec::new()),
                Some(conn) => (true, conn.installed_agents.clone()),
            }
        };
        if !online {
            return Err(SwitchRuntimeError::Conflict(
                "Bot's machine is offline".into(),
            ));
        }

        let (target_engine, resolved_model) = resolve_target_engine_and_model(
            req.engine,
            model_req.as_deref(),
            current_agent,
            &installed_agents,
        )?;
        if !installed_agents.is_empty()
            && !installed_agents.iter().any(|a| a.agent == target_engine)
        {
            return Err(SwitchRuntimeError::BadRequest(format!(
                "目标引擎 {} 未在该机器上安装",
                target_engine.as_str()
            )));
        }

        let cross_engine = current_agent != Some(target_engine);
        if cross_engine {
            let carried = self
                .switch_structured_bot_engine(
                    user_id,
                    bot,
                    session_id,
                    target_engine,
                    resolved_model.clone(),
                    effort.clone(),
                    req.carry_context,
                    false,
                )
                .await?;
            return Ok(SwitchBotModelOutcome {
                bot_id: bot.id.clone(),
                terminal_id: bot.terminal_id.clone(),
                status: "applied",
                previous_engine: current_agent,
                target_engine,
                model: resolved_model,
                effort,
                cross_engine: true,
                carried_messages: carried,
                message: format!(
                    "Switched structured runtime to {} (carried {} messages)",
                    target_engine.as_str(),
                    carried
                ),
            });
        }

        // Same-engine zero-restart model/effort switch.
        let base_model = resolved_model.clone().or_else(|| {
            session
                .current_model_id
                .as_deref()
                .or(session.requested_model_id.as_deref())
                .map(|raw| strip_effort_suffix(raw).0.to_string())
                .filter(|s| !s.is_empty())
        });
        let Some(effective_model_id) = base_model
            .as_deref()
            .and_then(|m| format_effective_model_id(m, effort.as_deref()))
        else {
            return Ok(SwitchBotModelOutcome {
                bot_id: bot.id.clone(),
                terminal_id: bot.terminal_id.clone(),
                status: "noop",
                previous_engine: current_agent,
                target_engine,
                model: resolved_model,
                effort,
                cross_engine: false,
                carried_messages: 0,
                message: format!("Already on engine {}", target_engine.as_str()),
            });
        };

        if !is_structured_session_inactive(&session.status) {
            self.send_to_machine(
                &bot.machine_id,
                HubToMachine::AgentSessionSetModel {
                    session_id: session.id.clone(),
                    model_id: effective_model_id.clone(),
                },
            )
            .await
            .map_err(SwitchRuntimeError::Conflict)?;
        }

        let updated_info = {
            let conn = self
                .db
                .get()
                .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?;
            agent_sessions::set_model(&conn, &session.id, &effective_model_id)
                .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?;
            let _ = terminal_bots::set_structured_runtime(
                &conn,
                &bot.id,
                target_engine.as_str(),
                &session.id,
                false,
            );
            agent_sessions::find_session(&conn, &session.id)
                .ok()
                .flatten()
                .map(|r| row_to_info(&r))
        };
        if let Some(info) = updated_info {
            self.publish_agent_session_updated(user_id, info);
        }

        Ok(SwitchBotModelOutcome {
            bot_id: bot.id.clone(),
            terminal_id: bot.terminal_id.clone(),
            status: "applied",
            previous_engine: current_agent,
            target_engine,
            model: Some(effective_model_id.clone()),
            effort,
            cross_engine: false,
            carried_messages: 0,
            message: format!(
                "Switched structured model to {} on {} (zero-restart)",
                effective_model_id,
                target_engine.as_str()
            ),
        })
    }

    /// Native structured-mode handler for `switch_bot_runtime`: switches a structured Bot's
    /// default engine and bound `agent_sessions` row without ever falling back to legacy PTY.
    pub(crate) async fn switch_structured_bot_runtime_native(
        &self,
        user_id: &str,
        bot: &TerminalBotRow,
        req: SwitchRuntimeRequest,
        resolved_model: Option<String>,
        effort: Option<String>,
    ) -> Result<SwitchRuntimeOutcome, SwitchRuntimeError> {
        let old_session = {
            let conn = self
                .db
                .get()
                .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?;
            bot.structured_session_id
                .as_deref()
                .and_then(|sid| agent_sessions::find_session(&conn, sid).ok().flatten())
                .filter(|s| s.user_id == user_id)
        };
        let outcome = self
            .switch_structured_session_inner(
                user_id,
                &bot.machine_id,
                old_session,
                Some(bot),
                req.agent,
                resolved_model,
                effort,
                req.carry_context,
                req.force,
                true,
                req.wake.unwrap_or(true),
            )
            .await?;
        Ok(SwitchRuntimeOutcome {
            carried_messages: outcome.carried_messages,
        })
    }

    /// Conversation-scoped temporary engine switch for a structured `agent_sessions` row
    /// (`POST /api/machines/{m}/terminals/{session_id}/switch-runtime`).
    /// Updates any owning Bot's `structured_session_id` so chat follows the new session
    /// seamlessly, WITHOUT changing `terminal_bots.engine`.
    pub(crate) async fn switch_structured_session_runtime(
        &self,
        user_id: &str,
        machine_id: &str,
        old_session: AgentSessionRow,
        req: SwitchTerminalRuntimeRequest,
    ) -> Result<SwitchTerminalRuntimeOutcome, SwitchRuntimeError> {
        let linked_bot = {
            let conn = self
                .db
                .get()
                .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?;
            terminal_bots::find_active_bot_by_structured_session(&conn, &old_session.id)
                .ok()
                .flatten()
                .filter(|b| b.user_id == user_id)
        };
        self.switch_structured_session_inner(
            user_id,
            machine_id,
            Some(old_session),
            linked_bot.as_ref(),
            req.agent,
            None,
            None,
            req.carry_context,
            req.force,
            false,
            true,
        )
        .await
    }

    /// Cross-engine switch for a structured Bot: extracts recent turns from the old
    /// structured session (`LocalSessionTranscript` / `agent_session_events`) for context
    /// handoff, kills old structured session, spawns a new structured session for target
    /// `AgentKind` with `OFFDESK_TERMINAL_ID`, updates `terminal_bots`, and delivers the
    /// handoff prompt.
    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn switch_structured_bot_engine(
        &self,
        user_id: &str,
        bot: &TerminalBotRow,
        old_session_id: &str,
        target_engine: RunAgent,
        resolved_model: Option<String>,
        effort: Option<String>,
        carry_context: bool,
        force: bool,
    ) -> Result<usize, SwitchRuntimeError> {
        let old_session = {
            let conn = self
                .db
                .get()
                .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?;
            agent_sessions::find_session(&conn, old_session_id)
                .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?
                .filter(|s| s.user_id == user_id)
                .ok_or_else(|| {
                    SwitchRuntimeError::NotFound("Structured agent session not found".into())
                })?
        };
        let outcome = self
            .switch_structured_session_inner(
                user_id,
                &bot.machine_id,
                Some(old_session),
                Some(bot),
                target_engine,
                resolved_model,
                effort,
                carry_context,
                force,
                true,
                true,
            )
            .await?;
        Ok(outcome.carried_messages)
    }

    #[allow(clippy::too_many_arguments)]
    async fn switch_structured_session_inner(
        &self,
        user_id: &str,
        machine_id: &str,
        old_session: Option<AgentSessionRow>,
        linked_bot: Option<&TerminalBotRow>,
        target_engine: RunAgent,
        resolved_model: Option<String>,
        effort: Option<String>,
        carry_context: bool,
        force: bool,
        persist_bot_default_engine: bool,
        should_wake: bool,
    ) -> Result<SwitchTerminalRuntimeOutcome, SwitchRuntimeError> {
        let target_kind = run_agent_to_agent_kind(target_engine)
            .map_err(SwitchRuntimeError::BadRequest)?;

        let current_agent = old_session
            .as_ref()
            .and_then(|s| agent_kind_to_run_agent(agent_sessions::kind_from_name(&s.agent_kind)))
            .or_else(|| {
                linked_bot
                    .and_then(|b| b.engine.as_deref())
                    .map(RunAgent::from_name)
            })
            .filter(|a| *a != RunAgent::Other);

        // Already on the target engine with a valid session: idempotent no-op (or wake if dormant).
        if let Some(ref old) = old_session {
            if current_agent == Some(target_engine) {
                if should_wake && is_structured_session_inactive(&old.status) {
                    self.ensure_structured_session_running(user_id, &old.id, None)
                        .await
                        .map_err(|e| match e {
                            StructuredModeError::BadRequest(m) => SwitchRuntimeError::BadRequest(m),
                            StructuredModeError::NotFound(m) => SwitchRuntimeError::NotFound(m),
                            StructuredModeError::Conflict(m) => SwitchRuntimeError::Conflict(m),
                            StructuredModeError::Internal(m) => SwitchRuntimeError::Internal(m),
                        })?;
                }
                if persist_bot_default_engine {
                    if let Some(bot) = linked_bot {
                        if bot.engine.as_deref() != Some(target_engine.as_str()) {
                            let conn = self
                                .db
                                .get()
                                .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?;
                            let _ = terminal_bots::set_structured_runtime(
                                &conn,
                                &bot.id,
                                target_engine.as_str(),
                                &old.id,
                                false,
                            );
                        }
                    }
                }
                return Ok(SwitchTerminalRuntimeOutcome {
                    terminal_id: old.id.clone(),
                    agent: target_engine,
                    carried_messages: 0,
                    in_place: true,
                });
            }
        }

        let (online, installed) = {
            let machines = self.machines.lock().await;
            match machines.get(machine_id) {
                None => (false, Vec::new()),
                Some(conn) => (true, conn.installed_agents.clone()),
            }
        };
        if !online {
            return Err(SwitchRuntimeError::Conflict(
                "Bot's machine is offline".into(),
            ));
        }
        if !installed.is_empty() && !installed.iter().any(|a| a.agent == target_engine) {
            return Err(SwitchRuntimeError::BadRequest(format!(
                "目标引擎 {} 未在该机器上安装",
                target_engine.as_str()
            )));
        }
        if !force {
            if let Some(ref old) = old_session {
                if old.status == "working" {
                    return Err(SwitchRuntimeError::Conflict(
                        "Bot is currently busy; wait until idle or pass force: true".into(),
                    ));
                }
            }
        }

        // Best-effort read recent messages via the unified structured transcript bridge
        // (`LocalSessionTranscript` on disk -> `agent_session_events` fallback) BEFORE stopping
        // the old session so pre-switch history is carried seamlessly into the new engine.
        let handoff = if carry_context {
            if let Some(ref old) = old_session {
                let messages = match tokio::time::timeout(
                    SWITCH_TRANSCRIPT_BUDGET,
                    self.terminal_transcript(user_id, machine_id, &old.id, None, None, 40),
                )
                .await
                {
                    Ok(Ok(conv)) if conv.found && !conv.messages.is_empty() => conv.messages,
                    _ => self
                        .db
                        .get()
                        .ok()
                        .map(|conn| extract_structured_session_messages(&conn, &old.id))
                        .unwrap_or_default(),
                };
                format_runtime_handoff_context(&messages, current_agent, target_engine)
            } else {
                None
            }
        } else {
            None
        };

        // Kill / retire old structured session if present.
        if let Some(ref old) = old_session {
            if !is_structured_session_inactive(&old.status) {
                let _ = self
                    .send_to_machine(
                        machine_id,
                        HubToMachine::AgentSessionKill {
                            session_id: old.id.clone(),
                        },
                    )
                    .await;
            }
            let old_info = {
                let conn = self
                    .db
                    .get()
                    .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?;
                let _ = agent_sessions::set_status(
                    &conn,
                    &old.id,
                    AgentSessionStatus::Disconnected,
                );
                agent_sessions::find_session(&conn, &old.id)
                    .ok()
                    .flatten()
                    .map(|r| row_to_info(&r))
            };
            if let Some(info) = old_info {
                self.publish_agent_session_updated(user_id, info);
            }
        }

        let new_sid = uuid::Uuid::new_v4().to_string();
        let effective_model = resolved_model
            .as_deref()
            .and_then(|m| format_effective_model_id(m, effort.as_deref()));
        let cwd = old_session
            .as_ref()
            .map(|s| s.cwd.clone())
            .filter(|c| !c.trim().is_empty())
            .unwrap_or_else(|| {
                linked_bot
                    .and_then(|bot| {
                        self.db
                            .get()
                            .ok()
                            .map(|conn| crate::bot_chats::folder_of(&conn, bot))
                    })
                    .filter(|c| !c.trim().is_empty())
                    .unwrap_or_else(|| "~".to_string())
            });
        let title = linked_bot
            .map(|b| b.name.clone())
            .or_else(|| old_session.as_ref().map(|s| s.title.clone()))
            .filter(|t| !t.trim().is_empty())
            .unwrap_or_else(|| title_from_cwd(&cwd));
        let auto_run = if linked_bot.is_some() {
            true
        } else {
            old_session.as_ref().map(|s| s.auto_run).unwrap_or(true)
        };
        let initial_status = if should_wake {
            AgentSessionStatus::Starting
        } else {
            AgentSessionStatus::Disconnected
        };
        let vault_key = self.effective_vault_key(None);

        let (env_vars, system_prompt_extra) = {
            let conn = self
                .db
                .get()
                .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?;
            agent_sessions::insert_session(
                &conn,
                &new_sid,
                user_id,
                machine_id,
                target_kind,
                &cwd,
                &title,
                initial_status,
                auto_run,
                old_session
                    .as_ref()
                    .and_then(|s| s.workspace_group_id.as_deref()),
                effective_model.as_deref(),
            )
            .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?;

            if let Some(bot) = linked_bot {
                let _ = bot_items::update_bot_profile(
                    &conn,
                    user_id,
                    &new_sid,
                    bot_items::BotProfilePatch {
                        handle: Some(Some(bot.handle.as_str())),
                        space_id: bot.space_id.as_deref().map(Some),
                        persistent: Some(true),
                    },
                );
            } else if let Some(ref old) = old_session {
                let _ = bot_items::update_bot_profile(
                    &conn,
                    user_id,
                    &new_sid,
                    bot_items::BotProfilePatch {
                        handle: old.handle.as_deref().map(Some),
                        space_id: old.space_id.as_deref().map(Some),
                        persistent: Some(old.persistent),
                    },
                );
            }

            let env_vars = build_structured_session_env_vars(
                &conn,
                user_id,
                &cwd,
                &new_sid,
                vault_key,
                linked_bot.map(|b| b.terminal_id.as_str()),
            );
            let row = agent_sessions::find_session(&conn, &new_sid)
                .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?
                .ok_or_else(|| {
                    SwitchRuntimeError::Internal("newly created agent_session missing".into())
                })?;
            let base_sys = build_structured_session_system_prompt(&conn, user_id, &row, linked_bot);
            // Cross-engine switch starts a brand new session (`new_sid`, seq=0): carry
            // bounded recovery context from `old`, but never write `old`'s seq watermark
            // into `new_sid.provider_session_cursor_seq` (session-scoped cursor invariant).
            let sys = if carry_context {
                if let Some(ref old) = old_session {
                    let (combined, _old_wm) =
                        prepend_lost_session_replay_if_needed(&conn, old, None, base_sys);
                    combined
                } else {
                    base_sys
                }
            } else {
                base_sys
            };
            (env_vars, sys)
        };

        if should_wake {
            let lock = self.structured_session_lock(&new_sid);
            let _guard = lock.lock().await;
            if let Err(err) = self
                .send_to_machine(
                    machine_id,
                    HubToMachine::AgentSessionStart {
                        session_id: new_sid.clone(),
                        agent_kind: target_kind,
                        cwd,
                        auto_run,
                        resume_acp_session_id: None,
                        model_id: effective_model,
                        initial_seq: None,
                        env_vars,
                        system_prompt_extra,
                        sandbox: None,
                    },
                )
                .await
            {
                if let Ok(conn) = self.db.get() {
                    let _ = agent_sessions::delete_session(&conn, &new_sid);
                }
                return Err(SwitchRuntimeError::Conflict(err));
            }
        }

        let new_info = {
            let conn = self
                .db
                .get()
                .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?;
            if let Some(bot) = linked_bot {
                if persist_bot_default_engine {
                    terminal_bots::set_structured_runtime(
                        &conn,
                        &bot.id,
                        target_engine.as_str(),
                        &new_sid,
                        true,
                    )
                    .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?;
                } else {
                    terminal_bots::set_structured_session_preserving_engine(
                        &conn,
                        &bot.id,
                        &new_sid,
                        true,
                    )
                    .map_err(|e| SwitchRuntimeError::Internal(e.to_string()))?;
                }
            }
            agent_sessions::find_session(&conn, &new_sid)
                .ok()
                .flatten()
                .map(|r| row_to_info(&r))
        };
        if let Some(info) = new_info {
            self.publish_agent_session_created(user_id, info);
        }
        if let Some(bot) = linked_bot {
            self.send_event(
                Some(user_id.to_string()),
                BrowserEvent::TerminalBotsChanged {
                    bot_id: bot.id.clone(),
                    action: "runtime_switched".to_string(),
                },
            );
        }

        let carried_messages = if let Some((handoff_text, count)) = handoff {
            if should_wake {
                let checkpoint_key = self
                    .db
                    .get()
                    .ok()
                    .and_then(|conn| agent_sessions::next_turn_checkpoint_key(&conn, &new_sid).ok());
                if self
                    .send_to_machine(
                        machine_id,
                        HubToMachine::AgentSessionPrompt {
                            session_id: new_sid.clone(),
                            text: handoff_text.clone(),
                            system_prompt_delta: None,
                            checkpoint_key,
                        },
                    )
                    .await
                    .is_ok()
                {
                    self.persist_and_broadcast_user_message(user_id, &new_sid, &handoff_text);
                    count
                } else {
                    0
                }
            } else {
                0
            }
        } else {
            0
        };

        Ok(SwitchTerminalRuntimeOutcome {
            terminal_id: new_sid,
            agent: target_engine,
            carried_messages,
            in_place: false,
        })
    }

    /// Restart a structured Bot in place: kills the live structured process, clears
    /// `acp_session_id` when `fresh == true`, and respawns via `AgentSessionStart` with
    /// `OFFDESK_TERMINAL_ID`.
    pub(crate) async fn restart_structured_bot(
        &self,
        user_id: &str,
        bot: &TerminalBotRow,
        session_id: &str,
        fresh: bool,
    ) -> Result<(), HibernateError> {
        let lock = self.structured_session_lock(session_id);
        let _guard = lock.lock().await;

        let online = self.machines.lock().await.contains_key(&bot.machine_id);
        if !online {
            return Err(HibernateError::Conflict("Bot's machine is offline".into()));
        }

        // Verify session exists before issuing kill.
        {
            let conn = self
                .db
                .get()
                .map_err(|e| HibernateError::Internal(e.to_string()))?;
            agent_sessions::find_session(&conn, session_id)
                .map_err(|e| HibernateError::Internal(e.to_string()))?
                .filter(|s| s.user_id == user_id)
                .ok_or_else(|| {
                    HibernateError::NotFound("Structured agent session not found".into())
                })?;
        }

        // Best-effort kill any currently live process on the node.
        let _ = self
            .send_to_machine(
                &bot.machine_id,
                HubToMachine::AgentSessionKill {
                    session_id: session_id.to_string(),
                },
            )
            .await;

        let vault_key = self.effective_vault_key(None);
        let (
            session,
            prev_status,
            prev_cursor_seq,
            replay_watermark,
            env_vars,
            system_prompt_extra,
            starting_info,
        ) = {
            let conn = self
                .db
                .get()
                .map_err(|e| HibernateError::Internal(e.to_string()))?;
            if fresh {
                agent_sessions::clear_acp_session_id(&conn, session_id)
                    .map_err(|e| HibernateError::Internal(e.to_string()))?;
                let _ = conn.execute(
                    "UPDATE terminal_bots SET agent_session_ref = NULL, updated_at = ?1 WHERE id = ?2",
                    rusqlite::params![now_ms(), bot.id],
                );
            }
            let session = agent_sessions::find_session(&conn, session_id)
                .map_err(|e| HibernateError::Internal(e.to_string()))?
                .ok_or_else(|| {
                    HibernateError::NotFound("Structured agent session not found".into())
                })?;
            let prev_status = agent_sessions::status_from_name(&session.status);
            let prev_cursor_seq = session.provider_session_cursor_seq.max(0) as u64;
            let env_vars = build_structured_session_env_vars(
                &conn,
                user_id,
                &session.cwd,
                &session.id,
                vault_key,
                Some(&bot.terminal_id),
            );
            let base_sys =
                build_structured_session_system_prompt(&conn, user_id, &session, Some(bot));
            let (sys, replay_watermark) = if fresh {
                (base_sys, None)
            } else {
                prepend_lost_session_replay_if_needed(
                    &conn,
                    &session,
                    session.acp_session_id.as_deref(),
                    base_sys,
                )
            };
            // DB-before-send: transition to Starting and reset machine seq before sending Start.
            agent_sessions::set_status(&conn, &session.id, AgentSessionStatus::Starting)
                .map_err(|e| HibernateError::Internal(e.to_string()))?;
            agent_sessions::reset_machine_seq(&conn, &session.id)
                .map_err(|e| HibernateError::Internal(e.to_string()))?;
            if let Some(sent_up_to_seq) = replay_watermark {
                let _ = agent_sessions::update_provider_session_cursor(
                    &conn,
                    &session.id,
                    None,
                    sent_up_to_seq,
                );
            }
            let starting_info = agent_sessions::find_session(&conn, &session.id)
                .ok()
                .flatten()
                .map(|r| row_to_info(&r));
            (
                session,
                prev_status,
                prev_cursor_seq,
                replay_watermark,
                env_vars,
                sys,
                starting_info,
            )
        };

        let resume_acp = if fresh {
            None
        } else {
            session.acp_session_id.clone()
        };
        let model_id = session
            .current_model_id
            .clone()
            .or_else(|| session.requested_model_id.clone());

        if let Err(err) = self
            .send_to_machine(
                &bot.machine_id,
                HubToMachine::AgentSessionStart {
                    session_id: session.id.clone(),
                    agent_kind: agent_sessions::kind_from_name(&session.agent_kind),
                    cwd: session.cwd.clone(),
                    auto_run: session.auto_run,
                    resume_acp_session_id: resume_acp,
                    model_id,
                    initial_seq: Some(session.last_event_seq.max(0) as u64),
                    env_vars,
                    system_prompt_extra,
                    sandbox: None,
                },
            )
            .await
        {
            if let Ok(conn) = self.db.get() {
                let _ = agent_sessions::set_status(&conn, &session.id, prev_status);
                if replay_watermark.is_some() {
                    let _ = agent_sessions::update_provider_session_cursor(
                        &conn,
                        &session.id,
                        session.acp_session_id.as_deref(),
                        prev_cursor_seq,
                    );
                }
            }
            return Err(HibernateError::Conflict(err));
        }

        if let Some(info) = starting_info {
            self.publish_agent_session_updated(user_id, info);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use offdesk_protocol::{AgentQuestionOption, MachineInfo};
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use std::sync::Arc;

    fn test_pool() -> Pool<SqliteConnectionManager> {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "user-1", "test", "alice", "Alice", None, "admin")
            .unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "machine-1",
            "user-1",
            "devbox",
            Some("linux"),
            Some("/home/alice"),
        )
        .unwrap();
        pool
    }

    fn push_event(conn: &Connection, session_id: &str, event: &AgentEvent) -> u64 {
        let payload = serde_json::to_string(event).unwrap();
        let event_type = serde_json::to_value(event)
            .unwrap()
            .get("type")
            .and_then(|v| v.as_str())
            .unwrap_or("unknown")
            .to_string();
        agent_sessions::append_event_tx(conn, session_id, None, &event_type, &payload, None)
            .unwrap()
            .unwrap()
    }

    #[test]
    fn extract_structured_session_messages_queries_tail_and_projects_all_event_types() {
        let pool = test_pool();
        let conn = pool.get().unwrap();
        agent_sessions::insert_session(
            &conn,
            "sess-tail",
            "user-1",
            "machine-1",
            AgentKind::Claude,
            "/work/repo",
            "Tail Test",
            AgentSessionStatus::Idle,
            true,
            None,
            None,
        )
        .unwrap();

        // Seed > 2,050 older events so an old ASC LIMIT 2000 query would miss the newest turns.
        for i in 1..=2_050u64 {
            let ev = AgentEvent::UserMessage {
                text: format!("old-msg-{i}"),
            };
            let raw = serde_json::to_string(&ev).unwrap();
            conn.execute(
                "INSERT INTO agent_session_events (session_id, seq, event_json, created_at)
                 VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params!["sess-tail", i as i64, raw, 1_700_000_000_000i64 + i as i64],
            )
            .unwrap();
        }
        agent_sessions::bump_last_event_seq(&conn, "sess-tail", 2_050).unwrap();

        // Append rich recent events at the tail.
        push_event(
            &conn,
            "sess-tail",
            &AgentEvent::UserMessage {
                text: "recent prompt".into(),
            },
        );
        push_event(
            &conn,
            "sess-tail",
            &AgentEvent::ThoughtChunk {
                text: "checking repository state".into(),
            },
        );
        push_event(
            &conn,
            "sess-tail",
            &AgentEvent::ToolCall {
                tool_call_id: "tc-1".into(),
                title: "Bash: cargo test".into(),
                kind: Some("Bash".into()),
                status: "in_progress".into(),
            },
        );
        push_event(
            &conn,
            "sess-tail",
            &AgentEvent::ToolCallUpdate {
                tool_call_id: "tc-1".into(),
                status: Some("completed".into()),
                content: Some("all tests passed".into()),
            },
        );
        push_event(
            &conn,
            "sess-tail",
            &AgentEvent::Plan {
                entries_json: r#"[{"content":"Step 1","status":"completed"},{"content":"Step 2","status":"in_progress"}]"#.into(),
            },
        );
        push_event(
            &conn,
            "sess-tail",
            &AgentEvent::Question {
                request_id: "q-resolved".into(),
                prompt: "Proceed with staging?".into(),
                options: vec![AgentQuestionOption {
                    id: "yes".into(),
                    label: "Yes".into(),
                    detail: Some("Deploy now".into()),
                }],
            },
        );
        push_event(
            &conn,
            "sess-tail",
            &AgentEvent::QuestionResolved {
                request_id: "q-resolved".into(),
            },
        );
        push_event(
            &conn,
            "sess-tail",
            &AgentEvent::Question {
                request_id: "q-open".into(),
                prompt: "Approve production release?".into(),
                options: vec![AgentQuestionOption {
                    id: "approve".into(),
                    label: "Approve".into(),
                    detail: None,
                }],
            },
        );
        push_event(
            &conn,
            "sess-tail",
            &AgentEvent::AgentMessageChunk {
                text: "Final answer ready.".into(),
            },
        );
        push_event(
            &conn,
            "sess-tail",
            &AgentEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
        );
        push_event(
            &conn,
            "sess-tail",
            &AgentEvent::Error {
                message: "transient network hiccup".into(),
            },
        );

        let msgs = extract_structured_session_messages(&conn, "sess-tail");
        assert!(
            msgs.iter().any(|m| m.text == "recent prompt"),
            "tail query must include events beyond seq 2000"
        );
        assert!(msgs
            .iter()
            .any(|m| m.role == AgentMessageRole::Tool && m.tool_name.as_deref() == Some("Thought")));
        let tool = msgs
            .iter()
            .find(|m| m.role == AgentMessageRole::Tool && m.tool_name.as_deref() == Some("Bash"))
            .expect("ToolCall projected");
        assert!(tool.text.contains("Bash: cargo test"));
        assert!(tool.text.contains("completed"));
        assert!(tool.text.contains("all tests passed"));

        let plan = msgs
            .iter()
            .find(|m| m.tool_name.as_deref() == Some("Plan"))
            .expect("Plan projected");
        let steps = plan.plan.as_ref().expect("plan steps parsed");
        assert_eq!(steps.len(), 2);
        assert_eq!(steps[0].status, PlanStatus::Completed);
        assert_eq!(steps[1].status, PlanStatus::InProgress);

        let resolved_q = msgs
            .iter()
            .find(|m| m.text.contains("Proceed with staging?"))
            .expect("resolved Question projected");
        assert!(
            resolved_q.questions.is_none(),
            "QuestionResolved must clear interactive questions payload"
        );

        let open_q = msgs
            .iter()
            .find(|m| m.text.contains("Approve production release?"))
            .expect("open Question projected");
        assert_eq!(open_q.questions.as_ref().unwrap().len(), 1);
        assert_eq!(
            open_q.questions.as_ref().unwrap()[0].options[0].label,
            "Approve"
        );

        assert!(msgs
            .iter()
            .any(|m| m.role == AgentMessageRole::Agent && m.text == "Final answer ready."));
        assert!(msgs
            .iter()
            .any(|m| m.id.starts_with("hub-error-") && m.text.contains("transient network hiccup")));
    }

    #[test]
    fn extract_structured_session_messages_page_honors_before_after_limit_and_has_earlier() {
        let pool = test_pool();
        let conn = pool.get().unwrap();
        agent_sessions::insert_session(
            &conn,
            "sess-page",
            "user-1",
            "machine-1",
            AgentKind::Codex,
            "/work/repo",
            "Page Test",
            AgentSessionStatus::Idle,
            true,
            None,
            None,
        )
        .unwrap();

        for i in 1..=5 {
            push_event(
                &conn,
                "sess-page",
                &AgentEvent::UserMessage {
                    text: format!("msg-{i}"),
                },
            );
        }

        // Initial tail page with limit=2 -> returns msg-4, msg-5 with has_earlier=true.
        let p1 = extract_structured_session_messages_page(&conn, "sess-page", None, None, 2);
        assert!(p1.found);
        assert!(!p1.reset);
        assert!(p1.has_earlier);
        let p1_texts: Vec<&str> = p1.messages.iter().map(|m| m.text.as_str()).collect();
        assert_eq!(p1_texts, vec!["msg-4", "msg-5"]);

        // Page backwards with `before` -> returns msg-2, msg-3 with has_earlier=true.
        let p2 = extract_structured_session_messages_page(
            &conn,
            "sess-page",
            None,
            Some(&p1.messages[0].id),
            2,
        );
        assert!(p2.has_earlier);
        let p2_texts: Vec<&str> = p2.messages.iter().map(|m| m.text.as_str()).collect();
        assert_eq!(p2_texts, vec!["msg-2", "msg-3"]);

        // Final backwards page -> returns msg-1 with has_earlier=false.
        let p3 = extract_structured_session_messages_page(
            &conn,
            "sess-page",
            None,
            Some(&p2.messages[0].id),
            2,
        );
        assert!(!p3.has_earlier);
        let p3_texts: Vec<&str> = p3.messages.iter().map(|m| m.text.as_str()).collect();
        assert_eq!(p3_texts, vec!["msg-1"]);

        // Incremental `after` when up-to-date -> empty, reset=false.
        let last_id = p1.messages.last().unwrap().id.clone();
        let after_none =
            extract_structured_session_messages_page(&conn, "sess-page", Some(&last_id), None, 10);
        assert!(after_none.found);
        assert!(!after_none.reset);
        assert!(after_none.messages.is_empty());

        // Append msg-6 -> `after` returns only msg-6.
        push_event(
            &conn,
            "sess-page",
            &AgentEvent::UserMessage {
                text: "msg-6".into(),
            },
        );
        let after_one =
            extract_structured_session_messages_page(&conn, "sess-page", Some(&last_id), None, 10);
        assert!(!after_one.reset);
        assert_eq!(after_one.messages.len(), 1);
        assert_eq!(after_one.messages[0].text, "msg-6");

        // Unrecognized disk cursor triggers clean reset to tail.
        let stale =
            extract_structured_session_messages_page(&conn, "sess-page", Some("20:0"), None, 2);
        assert!(stale.reset);
        assert_eq!(stale.messages.len(), 2);
        assert_eq!(stale.messages[1].text, "msg-6");
    }

    #[test]
    fn extract_structured_session_messages_after_returns_inplace_chunk_tool_and_question_updates() {
        let pool = test_pool();
        let conn = pool.get().unwrap();
        agent_sessions::insert_session(
            &conn,
            "sess-after-inplace",
            "user-1",
            "machine-1",
            AgentKind::Claude,
            "/work/repo",
            "Inplace After",
            AgentSessionStatus::Working,
            true,
            None,
            None,
        )
        .unwrap();

        // 1. Streaming AgentMessageChunk updates an existing message in place.
        let chunk1_seq = push_event(
            &conn,
            "sess-after-inplace",
            &AgentEvent::AgentMessageChunk {
                text: "Hello ".into(),
            },
        );
        let chunk_cursor = format!("seq-{chunk1_seq}");
        let p0 = extract_structured_session_messages_page(
            &conn,
            "sess-after-inplace",
            Some(&chunk_cursor),
            None,
            20,
        );
        assert!(p0.messages.is_empty());

        push_event(
            &conn,
            "sess-after-inplace",
            &AgentEvent::AgentMessageChunk {
                text: "world!".into(),
            },
        );
        let p1 = extract_structured_session_messages_page(
            &conn,
            "sess-after-inplace",
            Some(&chunk_cursor),
            None,
            20,
        );
        assert!(!p1.reset);
        assert_eq!(p1.messages.len(), 1);
        assert_eq!(p1.messages[0].id, chunk_cursor);
        assert_eq!(p1.messages[0].text, "Hello world!");

        // 2. ToolCallUpdate updates an existing ToolCall in place and is returned by `?after=seq-<tool_seq>`.
        let tool_seq = push_event(
            &conn,
            "sess-after-inplace",
            &AgentEvent::ToolCall {
                tool_call_id: "tc-inplace".into(),
                title: "Bash: cargo check".into(),
                kind: Some("Bash".into()),
                status: "in_progress".into(),
            },
        );
        let tool_cursor = format!("seq-{tool_seq}");
        push_event(
            &conn,
            "sess-after-inplace",
            &AgentEvent::ToolCallUpdate {
                tool_call_id: "tc-inplace".into(),
                status: Some("completed".into()),
                content: Some("0 errors".into()),
            },
        );
        let p2 = extract_structured_session_messages_page(
            &conn,
            "sess-after-inplace",
            Some(&tool_cursor),
            None,
            20,
        );
        assert_eq!(p2.messages.len(), 1);
        assert_eq!(p2.messages[0].id, tool_cursor);
        assert!(p2.messages[0].text.contains("completed"));
        assert!(p2.messages[0].text.contains("0 errors"));

        // 3. QuestionResolved updates an existing Question in place and is returned by `?after=seq-<q_seq>`.
        let q_seq = push_event(
            &conn,
            "sess-after-inplace",
            &AgentEvent::Question {
                request_id: "req-inplace".into(),
                prompt: "Deploy now?".into(),
                options: vec![AgentQuestionOption {
                    id: "yes".into(),
                    label: "Yes".into(),
                    detail: None,
                }],
            },
        );
        let q_cursor = format!("seq-{q_seq}");
        push_event(
            &conn,
            "sess-after-inplace",
            &AgentEvent::QuestionResolved {
                request_id: "req-inplace".into(),
            },
        );
        let p3 = extract_structured_session_messages_page(
            &conn,
            "sess-after-inplace",
            Some(&q_cursor),
            None,
            20,
        );
        assert_eq!(p3.messages.len(), 1);
        assert_eq!(p3.messages[0].id, q_cursor);
        assert!(p3.messages[0].questions.is_none());
        assert!(p3.messages[0].text.contains("(resolved)"));
    }

    #[tokio::test]
    async fn ensure_structured_session_running_is_single_flight_replays_lost_session_and_rolls_back_offline() {
        let pool = test_pool();
        let manager = Arc::new(MachineManager::new(pool.clone()));

        {
            let conn = pool.get().unwrap();
            agent_sessions::insert_session(
                &conn,
                "sess-sf",
                "user-1",
                "machine-1",
                AgentKind::Claude,
                "/work/repo",
                "SF Bot",
                AgentSessionStatus::Disconnected,
                true,
                None,
                Some("claude-sonnet-4-5"),
            )
            .unwrap();
            bot_items::set_bot_soul(&conn, "user-1", "sess-sf", "Always verify invariants.").unwrap();
            // Seed durable history + stale last_machine_seq while acp_session_id is None (lost session).
            let ev1 = serde_json::to_string(&AgentEvent::UserMessage {
                text: "Remember decision alpha".into(),
            })
            .unwrap();
            agent_sessions::append_event_tx(&conn, "sess-sf", Some(42), "user_message", &ev1, None)
                .unwrap();
            let ev2 = serde_json::to_string(&AgentEvent::AgentMessageChunk {
                text: "Confirmed decision alpha.".into(),
            })
            .unwrap();
            agent_sessions::append_event_tx(
                &conn,
                "sess-sf",
                Some(43),
                "agent_message_chunk",
                &ev2,
                None,
            )
            .unwrap();
        }

        // 1. Offline attempt fails and rolls DB status back to Disconnected (never left stuck Starting).
        let offline_err = manager
            .ensure_structured_session_running("user-1", "sess-sf", None)
            .await;
        assert!(offline_err.is_err());
        {
            let conn = pool.get().unwrap();
            let row = agent_sessions::find_session(&conn, "sess-sf")
                .unwrap()
                .unwrap();
            assert_eq!(row.status, "disconnected");
            assert_eq!(row.provider_session_cursor_seq, 0);
        }

        // 2. Register machine online and fire two concurrent auto-resumes: must send ONLY ONE Start.
        let (_conn_id, mut rx) = manager
            .register_machine(
                MachineInfo {
                    id: "machine-1".into(),
                    name: "devbox".into(),
                    os: "linux".into(),
                    home_dir: "/home/alice".into(),
                    production: false,
                },
                Some("user-1".into()),
            )
            .await;

        let (r1, r2) = tokio::join!(
            manager.ensure_structured_session_running("user-1", "sess-sf", None),
            manager.ensure_structured_session_running("user-1", "sess-sf", None),
        );
        r1.expect("first resume succeeds");
        r2.expect("second concurrent resume succeeds without double start");

        match rx.recv().await {
            Some(HubToMachine::AgentSessionStart {
                session_id,
                resume_acp_session_id,
                system_prompt_extra,
                model_id,
                auto_run,
                ..
            }) => {
                assert_eq!(session_id, "sess-sf");
                assert_eq!(resume_acp_session_id, None);
                assert_eq!(model_id.as_deref(), Some("claude-sonnet-4-5"));
                assert!(auto_run);
                let prompt = system_prompt_extra.expect("replay + policy system prompt");
                assert!(
                    prompt.contains("Remember decision alpha"),
                    "lost-session replay missing prior history: {prompt}"
                );
                assert!(
                    prompt.contains("Always verify invariants."),
                    "policy soul_md must be re-applied: {prompt}"
                );
            }
            other => panic!("expected single AgentSessionStart, got {other:?}"),
        }
        assert!(
            rx.try_recv().is_err(),
            "single-flight lock must prevent a duplicate AgentSessionStart"
        );

        let conn = pool.get().unwrap();
        let row = agent_sessions::find_session(&conn, "sess-sf")
            .unwrap()
            .unwrap();
        assert_eq!(row.status, "starting");
        assert_eq!(row.last_machine_seq, 0, "machine seq must reset on start");
        assert_eq!(
            row.provider_session_cursor_seq, 2,
            "pre-call replay watermark must be recorded"
        );
    }

    #[tokio::test]
    async fn switch_bot_to_structured_without_carry_context_clears_agent_session_ref() {
        let pool = test_pool();
        let manager = Arc::new(MachineManager::new(pool.clone()));
        let (_conn_id, mut rx) = manager
            .register_machine(
                MachineInfo {
                    id: "machine-1".into(),
                    name: "devbox".into(),
                    os: "linux".into(),
                    home_dir: "/home/alice".into(),
                    production: false,
                },
                Some("user-1".into()),
            )
            .await;

        let bot_id = {
            let conn = pool.get().unwrap();
            terminal_sessions::insert(&conn, "term-old", "machine-1", "Old", "/work/repo", 120, 36)
                .unwrap();
            let bot = terminal_bots::adopt_terminal(
                &conn,
                "user-1",
                &terminal_bots::AdoptRequest {
                    terminal_id: "term-old",
                    name: "Worker",
                    role: None,
                    handle: Some("worker"),
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            terminal_sessions::mark_hibernated(
                &conn,
                "term-old",
                now_ms(),
                "/work/repo",
                120,
                36,
            )
            .unwrap();
            conn.execute(
                "UPDATE terminal_sessions SET agent_session_ref = 'old-pty-conv' WHERE id = 'term-old'",
                [],
            )
            .unwrap();
            terminal_bots::mark_hibernated(
                &conn,
                &bot.id,
                now_ms(),
                r#"{"agent":"claude","argv":["claude","--resume","old-pty-conv"],"cwd":"/work/repo","cols":120,"rows":36,"bot":true,"manager":false}"#,
                Some("old-pty-conv"),
                Some("claude"),
            )
            .unwrap();
            bot.id
        };

        let outcome = manager
            .switch_bot_runtime_mode(
                "user-1",
                &bot_id,
                SwitchRuntimeModeRequest {
                    mode: "structured".into(),
                    carry_context: false,
                    force: false,
                    wake: Some(true),
                },
                None,
            )
            .await
            .expect("switch to structured succeeds");
        assert_eq!(outcome.resumed_session_ref, None);

        match rx.recv().await {
            Some(HubToMachine::AgentSessionStart {
                resume_acp_session_id,
                ..
            }) => {
                assert_eq!(
                    resume_acp_session_id, None,
                    "carry_context=false must start fresh without old session ref"
                );
            }
            other => panic!("expected AgentSessionStart, got {other:?}"),
        }

        let conn = pool.get().unwrap();
        let bot = terminal_bots::find_bot_by_id(&conn, &bot_id)
            .unwrap()
            .unwrap();
        assert_eq!(bot.runtime_mode, "structured");
        assert_eq!(
            bot.agent_session_ref, None,
            "terminal_bots.agent_session_ref must be cleared when carry_context=false"
        );
        let ts = terminal_sessions::find_by_id(&conn, "term-old")
            .unwrap()
            .unwrap();
        assert_eq!(
            ts.agent_session_ref, None,
            "terminal_sessions.agent_session_ref must be cleared when carry_context=false"
        );
    }

    #[tokio::test]
    async fn upgrade_terminal_to_structured_migrates_pty_bot_clone_and_rewires_side_chat() {
        let pool = test_pool();
        let manager = Arc::new(MachineManager::new(pool.clone()));
        let (_conn_id, mut rx) = manager
            .register_machine(
                MachineInfo {
                    id: "machine-1".into(),
                    name: "devbox".into(),
                    os: "linux".into(),
                    home_dir: "/home/alice".into(),
                    production: false,
                },
                Some("user-1".into()),
            )
            .await;

        let bot_id = {
            let conn = pool.get().unwrap();
            terminal_sessions::insert(
                &conn, "term-main", "machine-1", "Main Bot", "/work/repo", 120, 36,
            )
            .unwrap();
            let bot = terminal_bots::adopt_terminal(
                &conn,
                "user-1",
                &terminal_bots::AdoptRequest {
                    terminal_id: "term-main",
                    name: "Dev Bot",
                    role: None,
                    handle: Some("devbot"),
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            terminal_bots::set_structured_runtime(&conn, &bot.id, "antigravity", "sess-main", false)
                .unwrap();

            // Legacy PTY clone attached to the already-structured Bot + registered as a side chat.
            terminal_sessions::insert(
                &conn,
                "term-clone-pty",
                "machine-1",
                "Feature Clone",
                "/work/repo",
                120,
                36,
            )
            .unwrap();
            conn.execute(
                "UPDATE terminal_sessions
                 SET agent_session_ref = 'agy-conv-clone-42',
                     resume_json = ?1
                 WHERE id = 'term-clone-pty'",
                rusqlite::params![
                    r#"{"agent":"antigravity","argv":["agy","--conversation","agy-conv-clone-42"],"cwd":"/work/repo","cols":120,"rows":36,"bot":true,"manager":false}"#,
                ],
            )
            .unwrap();
            terminal_bots::attach_session(&conn, "user-1", &bot.id, "term-clone-pty", Some("T-99"))
                .unwrap();
            crate::db::side_chats::register(&conn, "user-1", "term-clone-pty", "sess-main")
                .unwrap();
            bot.id
        };

        let outcome = manager
            .upgrade_terminal_to_structured(
                "user-1",
                "machine-1",
                "term-clone-pty",
                UpgradeTerminalToStructuredRequest {
                    carry_context: true,
                    force: false,
                },
                None,
            )
            .await
            .expect("upgrade PTY clone to structured succeeds");

        assert_eq!(outcome.old_terminal_id, "term-clone-pty");
        assert_eq!(
            outcome.resumed_session_ref.as_deref(),
            Some("agy-conv-clone-42")
        );
        assert_eq!(outcome.session.agent_kind, AgentKind::Antigravity);
        assert_eq!(outcome.session.title, "Feature Clone");

        match rx.recv().await {
            Some(HubToMachine::AgentSessionStart {
                session_id,
                agent_kind,
                resume_acp_session_id,
                ..
            }) => {
                assert_eq!(session_id, outcome.session.id);
                assert_eq!(agent_kind, AgentKind::Antigravity);
                assert_eq!(
                    resume_acp_session_id.as_deref(),
                    Some("agy-conv-clone-42")
                );
            }
            other => panic!("expected AgentSessionStart, got {other:?}"),
        }

        let conn = pool.get().unwrap();
        // Old PTY marked destroyed so zero ghost remains
        let old_ts = terminal_sessions::find_by_id(&conn, "term-clone-pty")
            .unwrap()
            .unwrap();
        assert!(old_ts.destroyed_at.is_some());

        // `terminal_bot_sessions` rewired to new structured session id with task_ref preserved
        let rewired_task_ref: Option<String> = conn
            .query_row(
                "SELECT task_ref FROM terminal_bot_sessions WHERE bot_id = ?1 AND terminal_id = ?2",
                rusqlite::params![bot_id, outcome.session.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(rewired_task_ref.as_deref(), Some("T-99"));

        // `side_chats` rewired to new structured session id
        assert!(
            crate::db::side_chats::find(&conn, "user-1", "term-clone-pty")
                .unwrap()
                .is_none()
        );
        let side = crate::db::side_chats::find(&conn, "user-1", &outcome.session.id)
            .unwrap()
            .expect("rewired side chat");
        assert_eq!(side.parent_terminal_id, "sess-main");
    }
}
