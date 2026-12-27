//! Wave 3: Structured Bot runtime mode (`pty` <-> `structured`) lifecycle,
//! shared `OFFDESK_TERMINAL_ID` env propagation, auto-resume, delivery, model/engine
//! switching, and restart for Terminal Bots running on Wave 2 persistent drivers
//! (`claude --input-format stream-json`, `codex app-server`, `agy acp`).

use std::collections::HashMap;
use std::time::Duration;

use offdesk_protocol::{
    AgentEvent, AgentKind, AgentMessage, AgentMessageRole, AgentPermissionMode, AgentRunStatus,
    AgentSessionStatus, BotSleepState, BrowserEvent, HubToMachine, RunAgent,
    TERMINAL_HIBERNATE_CAPABILITY,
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

/// Reconstruct recent user/assistant conversation turns from `agent_session_events`
/// so cross-engine structured switches can hand off context via `format_runtime_handoff_context`.
pub(crate) fn extract_structured_session_messages(
    conn: &Connection,
    session_id: &str,
) -> Vec<AgentMessage> {
    let events = match agent_sessions::events_page_with_timestamps(conn, session_id, 0, 2000) {
        Ok(rows) => rows,
        Err(_) => return Vec::new(),
    };
    let mut messages: Vec<AgentMessage> = Vec::new();
    let mut assistant_buf = String::new();
    let mut assistant_start_seq: Option<u64> = None;
    let mut assistant_at_ms: Option<i64> = None;

    let flush_assistant = |buf: &mut String,
                           start_seq: &mut Option<u64>,
                           at_ms: &mut Option<i64>,
                           out: &mut Vec<AgentMessage>| {
        let trimmed = buf.trim();
        if !trimmed.is_empty() {
            out.push(AgentMessage {
                id: format!("seq-{}", start_seq.unwrap_or(0)),
                role: AgentMessageRole::Agent,
                text: trimmed.to_string(),
                at_ms: at_ms.filter(|&t| t > 0),
                tool_name: None,
                questions: None,
                plan: None,
            });
        }
        buf.clear();
        *start_seq = None;
        *at_ms = None;
    };

    for (seq, raw_json, created_at_ms) in events {
        let Ok(ev) = serde_json::from_str::<AgentEvent>(&raw_json) else {
            continue;
        };
        match ev {
            AgentEvent::UserMessage { text } => {
                flush_assistant(
                    &mut assistant_buf,
                    &mut assistant_start_seq,
                    &mut assistant_at_ms,
                    &mut messages,
                );
                let trimmed = text.trim();
                if !trimmed.is_empty() {
                    messages.push(AgentMessage {
                        id: format!("seq-{seq}"),
                        role: AgentMessageRole::User,
                        text: trimmed.to_string(),
                        at_ms: (created_at_ms > 0).then_some(created_at_ms),
                        tool_name: None,
                        questions: None,
                        plan: None,
                    });
                }
            }
            AgentEvent::AgentMessageChunk { text } => {
                if assistant_start_seq.is_none() {
                    assistant_start_seq = Some(seq);
                }
                if created_at_ms > 0 {
                    assistant_at_ms = Some(created_at_ms);
                }
                assistant_buf.push_str(&text);
            }
            AgentEvent::TurnEnded { .. } => {
                if created_at_ms > 0 && assistant_at_ms.is_none() {
                    assistant_at_ms = Some(created_at_ms);
                }
                flush_assistant(
                    &mut assistant_buf,
                    &mut assistant_start_seq,
                    &mut assistant_at_ms,
                    &mut messages,
                );
            }
            AgentEvent::Error { message } => {
                flush_assistant(
                    &mut assistant_buf,
                    &mut assistant_start_seq,
                    &mut assistant_at_ms,
                    &mut messages,
                );
                let trimmed = message.trim();
                if !trimmed.is_empty() {
                    messages.push(AgentMessage {
                        id: format!("hub-error-{seq}"),
                        role: AgentMessageRole::Agent,
                        text: format!("⚠️ {trimmed}"),
                        at_ms: (created_at_ms > 0).then_some(created_at_ms),
                        tool_name: None,
                        questions: None,
                        plan: None,
                    });
                }
            }
            _ => {}
        }
    }
    flush_assistant(
        &mut assistant_buf,
        &mut assistant_start_seq,
        &mut assistant_at_ms,
        &mut messages,
    );
    messages
}

impl MachineManager {
    /// Store the Hub's derived Vault key once at startup so background/manager-driven
    /// structured session resumes can resolve project Vault secrets alongside `OFFDESK_TERMINAL_ID`.
    pub fn set_vault_key(&self, key: [u8; 32]) {
        let _ = self.vault_key.set(key);
    }

    pub(crate) fn effective_vault_key(&self, override_key: Option<[u8; 32]>) -> Option<[u8; 32]> {
        override_key.or_else(|| self.vault_key.get().copied())
    }

    /// Persist an `AgentEvent::UserMessage` on `session_id` (advancing `last_event_seq` by 1)
    /// and broadcast it to live browser & SSE subscribers.
    /// Seeds `last_machine_agent_seq` at the pre-injection watermark and records the
    /// prompt text in `hub_persisted_user_messages` so overlapping prompts never cause
    /// machine replies to collide with Hub-allocated sequence numbers or duplicate
    /// user bubbles.
    pub(crate) fn persist_and_broadcast_user_message(&self, user_id: &str, session_id: &str, text: &str) {
        let event = AgentEvent::UserMessage {
            text: text.to_string(),
        };
        let Ok(event_json) = serde_json::to_string(&event) else {
            return;
        };
        let seq = {
            let Ok(conn) = self.db.get() else { return };
            let last_seq = agent_sessions::last_event_seq(&conn, session_id)
                .ok()
                .flatten()
                .unwrap_or(0);
            self.last_machine_agent_seq
                .lock()
                .unwrap()
                .entry(session_id.to_string())
                .or_insert(last_seq);
            let next_seq = last_seq + 1;
            if agent_sessions::insert_event(&conn, session_id, next_seq, &event_json).is_err() {
                return;
            }
            let _ = agent_sessions::bump_last_event_seq(&conn, session_id, next_seq);
            next_seq
        };
        {
            let mut pending = self.hub_persisted_user_messages.lock().unwrap();
            let queue = pending.entry(session_id.to_string()).or_default();
            if queue.len() >= 64 {
                queue.pop_front();
            }
            queue.push_back(text.to_string());
        }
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

    /// Ensure a structured `agent_sessions` row is live on its machine.
    /// If its status is dormant (`disconnected` / `error` / `exited`), dispatches
    /// `HubToMachine::AgentSessionStart` with `resume_acp_session_id` and `env_vars`
    /// (always injecting `OFFDESK_TERMINAL_ID` when linked to a `terminal_bots` row).
    pub(crate) async fn ensure_structured_session_running(
        &self,
        user_id: &str,
        session_id: &str,
        vault_key_override: Option<[u8; 32]>,
    ) -> Result<AgentSessionRow, StructuredModeError> {
        let vault_key = self.effective_vault_key(vault_key_override);
        let (row, needs_resume, env_vars, system_prompt_extra) = {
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
                (row, false, HashMap::new(), None)
            } else {
                if row.cwd.trim().is_empty() {
                    return Err(StructuredModeError::Conflict(
                        "Agent session has no working directory to resume in".into(),
                    ));
                }
                let env_vars = build_structured_session_env_vars(
                    &conn,
                    user_id,
                    &row.cwd,
                    &row.id,
                    vault_key,
                    None,
                );
                let system_prompt_extra =
                    build_structured_session_system_prompt(&conn, user_id, &row, None);
                (row, true, env_vars, system_prompt_extra)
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

        self.send_to_machine(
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
        .map_err(StructuredModeError::Conflict)?;

        let updated = {
            let conn = self
                .db
                .get()
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            agent_sessions::set_status(&conn, &row.id, AgentSessionStatus::Starting)
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            agent_sessions::find_session(&conn, &row.id)
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?
                .unwrap_or(row)
        };
        self.publish_agent_session_updated(user_id, row_to_info(&updated));
        Ok(updated)
    }

    /// Deliver a message/prompt to a Bot's structured session:
    /// 1. Auto-resumes the structured session (with `OFFDESK_TERMINAL_ID`) if dormant.
    /// 2. Persists & broadcasts `AgentEvent::UserMessage`.
    /// 3. Dispatches `HubToMachine::AgentSessionPrompt`.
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
        self.persist_and_broadcast_user_message(user_id, &row.id, &text);
        self.send_to_machine(
            &row.machine_id,
            HubToMachine::AgentSessionPrompt {
                session_id: row.id,
                text,
                system_prompt_delta: None,
            },
        )
        .await
        .map_err(StructuredModeError::Conflict)?;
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

            let (sid, reused, initial_seq, effective_model) = match reusable {
                Some(existing) => {
                    let eff_model = model_id
                        .clone()
                        .or(existing.current_model_id.clone())
                        .or(existing.requested_model_id.clone());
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
                    if let Some(ref m) = eff_model {
                        let _ = agent_sessions::set_model(&conn, &existing.id, m);
                    }
                    let seq = existing.last_event_seq.max(0) as u64;
                    (existing.id, true, Some(seq), eff_model)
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
                    (new_sid, false, None, model_id)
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
            let system_prompt_extra = build_structured_session_system_prompt(
                &conn,
                user_id,
                &session_row,
                Some(&fresh_bot),
            );

            (
                sid,
                reused,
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
        // `agent_sessions` row in `Exited` state so the first prompt/message auto-resumes it on demand.
        if should_wake {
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
                if !reused_existing {
                    if let Ok(conn) = self.db.get() {
                        let _ = agent_sessions::delete_session(&conn, &session_id);
                    }
                }
                return Err(StructuredModeError::Conflict(err));
            }
        }

        // Update `terminal_bots`: `runtime_mode = "structured"`, `structured_session_id = Some(sid)`,
        // `sleep_state = Active`.
        let session_info = {
            let conn = self
                .db
                .get()
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
            terminal_bots::set_structured_runtime(&conn, &bot.id, &engine_str, &session_id, false)
                .map_err(|e| StructuredModeError::Internal(e.to_string()))?;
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
            let sys = build_structured_session_system_prompt(&conn, user_id, &row, linked_bot);
            (env_vars, sys)
        };

        if should_wake {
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
                self.persist_and_broadcast_user_message(user_id, &new_sid, &handoff_text);
                let _ = self
                    .send_to_machine(
                        machine_id,
                        HubToMachine::AgentSessionPrompt {
                            session_id: new_sid.clone(),
                            text: handoff_text,
                            system_prompt_delta: None,
                        },
                    )
                    .await;
                count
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
        let (session, env_vars, system_prompt_extra) = {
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
            let env_vars = build_structured_session_env_vars(
                &conn,
                user_id,
                &session.cwd,
                &session.id,
                vault_key,
                Some(&bot.terminal_id),
            );
            let sys = build_structured_session_system_prompt(&conn, user_id, &session, Some(bot));
            (session, env_vars, sys)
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

        self.send_to_machine(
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
        .map_err(HibernateError::Conflict)?;

        let updated_info = {
            let conn = self
                .db
                .get()
                .map_err(|e| HibernateError::Internal(e.to_string()))?;
            agent_sessions::set_status(&conn, &session.id, AgentSessionStatus::Starting)
                .map_err(|e| HibernateError::Internal(e.to_string()))?;
            agent_sessions::find_session(&conn, &session.id)
                .ok()
                .flatten()
                .map(|r| row_to_info(&r))
        };
        if let Some(info) = updated_info {
            self.publish_agent_session_updated(user_id, info);
        }
        Ok(())
    }
}
