//! Persistent bidirectional `claude --print --input-format stream-json --output-format stream-json`
//! driver for Claude Code bot sessions.
//!
//! Keeps a warm Claude Code child process across turns (zero cold-start overhead
//! between prompts), supports zero-restart model switching (`set_model`),
//! non-destructive turn interruption (`interrupt`), native bidirectional tool
//! approval (`can_use_tool` -> `AgentEvent::Question` -> `control_response`),
//! and serverless-style idle auto-release (closing the idle child after
//! `DEFAULT_IDLE_RELEASE_TIMEOUT` while retaining `cli_session_id` so the next
//! prompt transparently respawns with `--resume <cli_session_id>`).

use std::collections::{HashMap, HashSet, VecDeque};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use offdesk_protocol::{
    AgentEvent, AgentQuestionOption, AgentSessionStatus, BackgroundWorkItem,
    HeadlessSandboxConfig, MachineToHub,
};
use serde_json::{json, Value};
use tokio::sync::{mpsc, OwnedSemaphorePermit};
use tokio::time::Instant;

use crate::acp::SessionCommand;
use crate::agent_io::configure_process_group;
use crate::agent_transport::{
    AgentDaemonClient, AgentSpawnSpec, AgentTransport, ReattachSnapshot, RelayedAgentHandle,
};
use crate::headless_agent::{spawn_error_message, HeadlessSessionHandle};

/// Default idle timeout after which an idle warm `claude` child process is
/// gracefully closed (0 MB RAM) while the session actor remains alive with its
/// `cli_session_id` for transparent `--resume` on the next prompt.
pub const DEFAULT_IDLE_RELEASE_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// Grace window to wait after sending a `control_request` `interrupt` (and again
/// after sending `SIGINT`) before force-killing an unresponsive child process.
const DEFAULT_INTERRUPT_GRACE: Duration = Duration::from_secs(3);

const TOOL_CONTENT_CAP: usize = 8 * 1024;
const PERMISSION_INPUT_SUMMARY_CAP: usize = 240;
const MAX_QUEUED_PROMPTS: usize = 16;

/// Control request subtypes that belong to remote-tool hosts and should be left
/// unanswered rather than rejected with an error.
const SILENT_CONTROL_SUBTYPES: &[&str] = &[
    "remote_tool_call",
    "remote_plumbing_call",
    "remote_tools_probe",
    "remote_tools_reannounce",
];

const DEFAULT_BOT_SYSTEM_PROMPT: &str = "\
You are an Offdesk Bot (a headless orchestrator, not bound to a single terminal). \
You may dispatch sub-agents natively or spawn/coordinate worker terminals via `offdesk` CLI \
(`offdesk open`, `offdesk msg send/post`, `offdesk artifact`, `offdesk task`, `offdesk memo`, `offdesk note`). \
For UI screens, wireframes, mockups, or several screens or options to compare, make a design canvas: \
write one plain self-contained `.html` file per screen in a folder (inline CSS, no scripts, \
`<meta name=\"canvas-size\" content=\"390x844\">` for its size) and push the folder with \
`offdesk artifact push ./folder --title \"Title\"`. \
For one thing to use (a small tool, a clickable prototype, an explainer or playground), write a \
self-contained HTML file (inline CSS + vanilla JS, zero external CDN dependencies; call \
`window.offdesk.sendPrompt(\"...\")` on interactive buttons/choices to send selections back) \
and push it as a page with `offdesk artifact push ./file.html --title \"Title\"` \
(re-run with the same title or `--id` to iterate v2/v3, `artifact watch ./file.html` for live reload, \
`artifact open <id>`, `artifact share <id>` for a live public URL only when asked). \
For actionable follow-up tasks/reminders for the user use `offdesk task` \
(`todo add \"text @today !1 #tag\"`, `todo today`, `todo inbox`, `todo done <id>`, `todo from-note <id>`); \
for quick flomo-style notes/memos use `offdesk memo \"text #topic/sub\"` (or `offdesk note add`); \
for titled long-form reports use `offdesk note write --title \"Title\"` (or `-f <file>`; `draft` is an alias); \
you can also `note append`, `note ls`, `note search`, `note stats`. \
Notes support rich embeds: local images (`![alt](/abs/path.png)` or `file://<machine_id>/abs/path.png` via `offdesk fetch --plain`), \
Mermaid diagrams (```mermaid```), vector/chart artifacts (```svg``` / ```html```), and inline databases \
(`offdesk db create ... --in-note <note-id>` or a ```database\\n<id>\\n``` fence inside the Note). \
Notes, memos, and todos can be tagged with `--tag topic/sub` (or inline `#topic/sub`) \
so the user can find them by topic. \
For structured multi-row datasets with custom columns (comparison tables, bug matrices, CSVs — \
not personal checklists or logs) use `offdesk db`: `db create <name> --col Status:select=todo,done [--in-note <note-id>]`, \
`db add <db> <title> --set Status=todo`, `db query <db> --where Status=todo`, \
`db update`, `db import`; run `offdesk db --help` for details. \
`offdesk note share <note>` / `offdesk db share <db>` return a public read-only URL \
for showing results to people outside Offdesk — only use it when the user asked for \
a shareable/public link.";

/// Spawn a persistent bidirectional `claude stream-json` session actor.
///
/// Returns the exact same `HeadlessSessionHandle` used by `AcpManager`.
#[allow(clippy::too_many_arguments, dead_code)]
pub fn spawn_claude_stream_json_session(
    session_id: String,
    binary: String,
    cwd: String,
    auto_run: bool,
    resume_session_id: Option<String>,
    requested_model_id: Option<String>,
    initial_seq: u64,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    sandbox: Option<HeadlessSandboxConfig>,
    outbound: mpsc::Sender<MachineToHub>,
) -> HeadlessSessionHandle {
    spawn_claude_stream_json_session_with_daemon(
        session_id,
        binary,
        cwd,
        auto_run,
        resume_session_id,
        requested_model_id,
        initial_seq,
        env_vars,
        system_prompt_extra,
        sandbox,
        None,
        outbound,
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn spawn_claude_stream_json_session_with_daemon(
    session_id: String,
    binary: String,
    cwd: String,
    auto_run: bool,
    resume_session_id: Option<String>,
    requested_model_id: Option<String>,
    initial_seq: u64,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    sandbox: Option<HeadlessSandboxConfig>,
    agent_daemon: Option<AgentDaemonClient>,
    outbound: mpsc::Sender<MachineToHub>,
) -> HeadlessSessionHandle {
    spawn_claude_stream_json_session_inner(
        session_id,
        binary,
        cwd,
        auto_run,
        resume_session_id,
        requested_model_id,
        initial_seq,
        env_vars,
        system_prompt_extra,
        sandbox,
        DEFAULT_IDLE_RELEASE_TIMEOUT,
        DEFAULT_INTERRUPT_GRACE,
        agent_daemon,
        None,
        None,
        outbound,
    )
}

/// Reattach to an existing `claude stream-json` session managed by `agent-daemon`.
pub(crate) fn reattach_claude_stream_json_session(
    handle: RelayedAgentHandle,
    snapshot: ReattachSnapshot,
    agent_daemon: AgentDaemonClient,
    outbound: mpsc::Sender<MachineToHub>,
) -> HeadlessSessionHandle {
    let meta = &snapshot.meta;
    let binary = meta
        .argv
        .first()
        .cloned()
        .unwrap_or_else(|| "claude".to_string());
    let mut env_vars = HashMap::new();
    if let Some(ref tid) = meta.linked_terminal_id {
        env_vars.insert("OFFDESK_TERMINAL_ID".to_string(), tid.clone());
        env_vars.insert("OFFDESK_SESSION".to_string(), tid.clone());
    }
    spawn_claude_stream_json_session_inner(
        meta.session_id.clone(),
        binary,
        meta.cwd.clone(),
        meta.auto_run,
        meta.acp_session_id.clone(),
        meta.current_model_id.clone(),
        meta.last_hub_seq,
        env_vars,
        None,
        None,
        DEFAULT_IDLE_RELEASE_TIMEOUT,
        DEFAULT_INTERRUPT_GRACE,
        Some(agent_daemon),
        Some(LiveProcess {
            transport: AgentTransport::Relayed(handle),
        }),
        Some(snapshot),
        outbound,
    )
}

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) fn spawn_claude_stream_json_session_with_timeouts(
    session_id: String,
    binary: String,
    cwd: String,
    auto_run: bool,
    resume_session_id: Option<String>,
    requested_model_id: Option<String>,
    initial_seq: u64,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    sandbox: Option<HeadlessSandboxConfig>,
    idle_release_timeout: Duration,
    interrupt_grace: Duration,
    outbound: mpsc::Sender<MachineToHub>,
) -> HeadlessSessionHandle {
    spawn_claude_stream_json_session_inner(
        session_id,
        binary,
        cwd,
        auto_run,
        resume_session_id,
        requested_model_id,
        initial_seq,
        env_vars,
        system_prompt_extra,
        sandbox,
        idle_release_timeout,
        interrupt_grace,
        None,
        None,
        None,
        outbound,
    )
}

#[allow(clippy::too_many_arguments)]
fn spawn_claude_stream_json_session_inner(
    session_id: String,
    binary: String,
    cwd: String,
    auto_run: bool,
    resume_session_id: Option<String>,
    requested_model_id: Option<String>,
    initial_seq: u64,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    sandbox: Option<HeadlessSandboxConfig>,
    idle_release_timeout: Duration,
    interrupt_grace: Duration,
    agent_daemon: Option<AgentDaemonClient>,
    live: Option<LiveProcess>,
    reattach_snapshot: Option<ReattachSnapshot>,
    outbound: mpsc::Sender<MachineToHub>,
) -> HeadlessSessionHandle {
    let (cmd_tx, cmd_rx) = mpsc::channel::<SessionCommand>(64);
    let ended = Arc::new(AtomicBool::new(false));

    let actor = ClaudeStreamJsonActor {
        session_id,
        binary,
        cwd,
        auto_run,
        cli_session_id: resume_session_id,
        model_id: requested_model_id,
        seq: initial_seq,
        env_vars,
        system_prompt_extra,
        sandbox,
        idle_release_timeout,
        interrupt_grace,
        agent_daemon,
        reattach_snapshot,
        outbound,
        ended: ended.clone(),
        live,
        active_turn: false,
        active_turn_permit: None,
        pending_permissions: HashMap::new(),
        pending_cancel: None,
        turn_state: TurnParseState::default(),
        compacting: false,
        pending_steer_count: 0,
        current_turn_prompt: None,
        retried_stale_resume: false,
        api_retry_401_count: 0,
        next_control_req_id: 1,
        pending_control_requests: HashMap::new(),
        queued_prompts: VecDeque::new(),
        idle_deadline: None,
        bg_tasks: ClaudeBackgroundTaskTracker::default(),
        last_emitted_background_work: None,
    };
    tokio::spawn(actor.run(cmd_rx));

    HeadlessSessionHandle { cmd_tx, ended }
}

struct LiveProcess {
    transport: AgentTransport,
}

#[derive(Debug, Clone)]
struct AskQuestionMeta {
    question: String,
    /// Ordered `(option_id, label)` pairs surfaced in `AgentEvent::Question`.
    options: Vec<(String, String)>,
}

#[derive(Debug)]
enum PendingControlKind {
    CanUseTool {
        tool_name: String,
        tool_use_id: Option<String>,
        input: Value,
        ask_questions: Option<Vec<AskQuestionMeta>>,
    },
    Elicitation,
    UserDialog,
}

#[derive(Debug)]
struct PendingPermission {
    request_id: String,
    kind: PendingControlKind,
}

struct PendingCancel {
    deadline: Instant,
    sent_sigint: bool,
}

#[derive(Debug)]
enum OutgoingControlKind {
    SetModel(String),
    ApplyFlagSettings(String),
    Interrupt,
}

#[derive(Default)]
struct TurnParseState {
    saw_stream_text: bool,
    saw_stream_thinking: bool,
    streamed_tool_ids: HashSet<String>,
    saw_turn_end: bool,
}

#[derive(Debug, Clone)]
enum PendingScheduledTool {
    CronCreate {
        label: String,
        detail: Option<String>,
    },
    CronDelete {
        job_id: Option<String>,
    },
    ScheduleWakeup {
        stop: bool,
        label: String,
        detail: Option<String>,
    },
    Monitor {
        label: String,
        detail: Option<String>,
    },
}

const BG_LABEL_MAX_CHARS: usize = 96;
const BG_DETAIL_MAX_CHARS: usize = 160;

fn claude_now_epoch_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn clean_bg_text(raw: &str, max_chars: usize) -> Option<String> {
    let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return None;
    }
    if collapsed.chars().count() <= max_chars {
        Some(collapsed)
    } else {
        let mut s: String = collapsed.chars().take(max_chars.saturating_sub(1)).collect();
        s.push('…');
        Some(s)
    }
}

fn is_claude_subagent_type(raw: &str) -> bool {
    let lower = raw.to_ascii_lowercase();
    lower.contains("agent") || lower.contains("subagent")
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ClaudeBackgroundItem {
    kind: &'static str,
    label: String,
    detail: Option<String>,
    started_at_ms: i64,
}

#[derive(Debug, Default)]
struct BgTaskMetaHint {
    kind: Option<&'static str>,
    label: Option<String>,
    detail: Option<String>,
}

/// Returns true for root-level Claude Code stream-json frames (those without a
/// non-null `parent_tool_use_id`). Non-root frames belong to subagents and must
/// not mutate root turn state or overwrite `cli_session_id`.
fn is_root_frame(value: &Value) -> bool {
    value.get("parent_tool_use_id").is_none_or(Value::is_null)
}

fn is_terminal_bg_task_status(status: &str) -> bool {
    matches!(
        status,
        "completed" | "failed" | "stopped" | "cancelled" | "killed"
    )
}

/// Tracks live Claude Code background tasks, scheduled wakeups/crons, and in-flight
/// foreground tool calls so idle-release NEVER kills a child process while async work
/// (e.g. `run_in_background: true` Bash/Agent subagents, `CronCreate`, `ScheduleWakeup`,
/// or `system.task_started`) is still running inside it.
#[derive(Default, Debug)]
struct ClaudeBackgroundTaskTracker {
    /// Active background canonical IDs (`task_id` once known, else `tool_use_id`).
    bg_tasks: HashMap<String, ClaudeBackgroundItem>,
    /// Alias map `tool_use_id -> task_id` so settling by either ID never leaks the other.
    tool_use_to_task: HashMap<String, String>,
    /// Active recurring `CronCreate` jobs (`CronDelete` removes).
    crons: VecDeque<(String, ClaudeBackgroundItem)>,
    /// Pending one-shot `ScheduleWakeup` / `Monitor` waits.
    wakeups: VecDeque<(String, ClaudeBackgroundItem)>,
    /// In-flight tool calls in the current turn (cleared on `tool_result` or `result`).
    active_tool_calls: HashSet<String>,
    /// Scheduled-tool `tool_use` calls awaiting non-error `tool_result` before committing.
    pending_scheduled_tools: HashMap<String, PendingScheduledTool>,
}

impl ClaudeBackgroundTaskTracker {
    fn cron_count(&self) -> usize {
        self.crons.len()
    }

    fn pending_wakeups(&self) -> usize {
        self.wakeups.len()
    }

    fn has_active_work(&self) -> bool {
        !self.bg_tasks.is_empty()
            || !self.crons.is_empty()
            || !self.wakeups.is_empty()
            || !self.active_tool_calls.is_empty()
    }

    fn clear_all(&mut self) {
        self.bg_tasks.clear();
        self.tool_use_to_task.clear();
        self.crons.clear();
        self.wakeups.clear();
        self.active_tool_calls.clear();
        self.pending_scheduled_tools.clear();
    }

    fn clear_in_flight_tools(&mut self) {
        self.active_tool_calls.clear();
        self.pending_scheduled_tools.clear();
    }

    fn on_autonomous_turn_started(&mut self) {
        let _ = self.wakeups.pop_front();
    }

    fn snapshot_items(&self) -> Vec<BackgroundWorkItem> {
        let mut items =
            Vec::with_capacity(self.bg_tasks.len() + self.crons.len() + self.wakeups.len());
        for (id, item) in &self.bg_tasks {
            items.push(BackgroundWorkItem {
                id: id.clone(),
                kind: item.kind.to_string(),
                label: item.label.clone(),
                status: "running".to_string(),
                started_at_ms: Some(item.started_at_ms),
                detail: item.detail.clone(),
            });
        }
        for (id, item) in &self.crons {
            items.push(BackgroundWorkItem {
                id: id.clone(),
                kind: item.kind.to_string(),
                label: item.label.clone(),
                status: "running".to_string(),
                started_at_ms: Some(item.started_at_ms),
                detail: item.detail.clone(),
            });
        }
        for (id, item) in &self.wakeups {
            items.push(BackgroundWorkItem {
                id: id.clone(),
                kind: item.kind.to_string(),
                label: item.label.clone(),
                status: "running".to_string(),
                started_at_ms: Some(item.started_at_ms),
                detail: item.detail.clone(),
            });
        }
        items.sort_by(|a, b| a.id.cmp(&b.id).then_with(|| a.kind.cmp(&b.kind)));
        items
    }

    fn merge_bg_item(
        existing: Option<ClaudeBackgroundItem>,
        hint: BgTaskMetaHint,
        fallback_id: &str,
    ) -> ClaudeBackgroundItem {
        let started_at_ms = existing
            .as_ref()
            .map(|e| e.started_at_ms)
            .unwrap_or_else(claude_now_epoch_ms);
        let kind = hint
            .kind
            .or_else(|| existing.as_ref().map(|e| e.kind))
            .unwrap_or("task");
        let label = hint
            .label
            .or_else(|| existing.as_ref().map(|e| e.label.clone()))
            .unwrap_or_else(|| {
                if kind == "subagent" {
                    format!("Subagent {fallback_id}")
                } else {
                    format!("Background task {fallback_id}")
                }
            });
        let detail = hint
            .detail
            .or_else(|| existing.and_then(|e| e.detail));
        ClaudeBackgroundItem {
            kind,
            label,
            detail,
            started_at_ms,
        }
    }

    fn record_task_started(
        &mut self,
        task_id: Option<&str>,
        tool_use_id: Option<&str>,
        hint: BgTaskMetaHint,
    ) {
        let tid = task_id.filter(|s| !s.is_empty());
        let uid = tool_use_id.filter(|s| !s.is_empty());
        match (tid, uid) {
            (Some(t), Some(u)) => {
                // Promote placeholder tool_use_id into canonical task_id so only one key lives in bg_tasks.
                let promoted = self.bg_tasks.remove(u);
                let existing = self.bg_tasks.remove(t).or(promoted);
                let merged = Self::merge_bg_item(existing, hint, t);
                self.bg_tasks.insert(t.to_string(), merged);
                self.tool_use_to_task.insert(u.to_string(), t.to_string());
            }
            (Some(t), None) => {
                let existing = self.bg_tasks.remove(t);
                let merged = Self::merge_bg_item(existing, hint, t);
                self.bg_tasks.insert(t.to_string(), merged);
            }
            (None, Some(u)) => {
                if let Some(mapped_tid) = self.tool_use_to_task.get(u).cloned() {
                    let existing = self.bg_tasks.remove(&mapped_tid);
                    let merged = Self::merge_bg_item(existing, hint, &mapped_tid);
                    self.bg_tasks.insert(mapped_tid, merged);
                } else {
                    let existing = self.bg_tasks.remove(u);
                    let merged = Self::merge_bg_item(existing, hint, u);
                    self.bg_tasks.insert(u.to_string(), merged);
                }
            }
            (None, None) => {}
        }
    }

    fn remove_task(&mut self, task_id: Option<&str>, tool_use_id: Option<&str>) {
        if let Some(uid) = tool_use_id.filter(|s| !s.is_empty()) {
            self.bg_tasks.remove(uid);
            if let Some(mapped_tid) = self.tool_use_to_task.remove(uid) {
                self.bg_tasks.remove(&mapped_tid);
            }
        }
        if let Some(tid) = task_id.filter(|s| !s.is_empty()) {
            self.bg_tasks.remove(tid);
            let mapped_uids: Vec<String> = self
                .tool_use_to_task
                .iter()
                .filter_map(|(u, t)| (t == tid).then(|| u.clone()))
                .collect();
            for u in mapped_uids {
                self.tool_use_to_task.remove(&u);
                self.bg_tasks.remove(&u);
            }
        }
    }

    fn observe_emitted_event(&mut self, event: &AgentEvent) {
        match event {
            AgentEvent::ToolCall { tool_call_id, .. } => {
                self.active_tool_calls.insert(tool_call_id.clone());
            }
            AgentEvent::ToolCallUpdate {
                tool_call_id,
                status,
                ..
            } => {
                let done = status
                    .as_deref()
                    .is_some_and(|s| matches!(s, "completed" | "error" | "failed" | "cancelled"));
                if done {
                    self.active_tool_calls.remove(tool_call_id);
                }
            }
            _ => {}
        }
    }

    fn extract_system_task_hint(obj: &Value) -> BgTaskMetaHint {
        let task_type = obj
            .get("task_type")
            .or_else(|| obj.get("type"))
            .and_then(Value::as_str);
        let kind = task_type.and_then(|t| {
            if is_claude_subagent_type(t) {
                Some("subagent")
            } else if t != "system" {
                Some("task")
            } else {
                None
            }
        });
        let label = obj
            .get("description")
            .or_else(|| obj.get("name"))
            .or_else(|| obj.get("title"))
            .and_then(Value::as_str)
            .and_then(|s| clean_bg_text(s, BG_LABEL_MAX_CHARS));
        let detail = obj
            .get("summary")
            .or_else(|| obj.get("prompt"))
            .or_else(|| obj.get("command"))
            .and_then(Value::as_str)
            .and_then(|s| clean_bg_text(s, BG_DETAIL_MAX_CHARS));
        BgTaskMetaHint {
            kind,
            label,
            detail,
        }
    }

    fn observe_frame(&mut self, value: &Value) {
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        match kind {
            "system" => {
                let subtype = value.get("subtype").and_then(Value::as_str).unwrap_or("");
                match subtype {
                    "task_started" => {
                        if value.get("ambient").and_then(Value::as_bool) == Some(true) {
                            return;
                        }
                        let tid = value.get("task_id").and_then(Value::as_str);
                        let uid = value.get("tool_use_id").and_then(Value::as_str);
                        let hint = Self::extract_system_task_hint(value);
                        self.record_task_started(tid, uid, hint);
                    }
                    "task_notification" => {
                        let tid = value.get("task_id").and_then(Value::as_str);
                        let uid = value.get("tool_use_id").and_then(Value::as_str);
                        self.remove_task(tid, uid);
                    }
                    "task_updated" => {
                        let tid = value.get("task_id").and_then(Value::as_str);
                        let uid = value.get("tool_use_id").and_then(Value::as_str);
                        let patch = value.get("patch");
                        let status = patch
                            .and_then(|p| p.get("status"))
                            .and_then(Value::as_str)
                            .or_else(|| value.get("status").and_then(Value::as_str));
                        if status.is_some_and(is_terminal_bg_task_status) {
                            self.remove_task(tid, uid);
                        } else if patch
                            .and_then(|p| p.get("is_backgrounded"))
                            .and_then(Value::as_bool)
                            == Some(true)
                        {
                            let hint = patch
                                .map(Self::extract_system_task_hint)
                                .unwrap_or_else(|| Self::extract_system_task_hint(value));
                            self.record_task_started(tid, uid, hint);
                        } else if let Some(tid) = tid.filter(|s| !s.is_empty()) {
                            if let Some(existing) = self.bg_tasks.get_mut(tid) {
                                let hint = patch
                                    .map(Self::extract_system_task_hint)
                                    .unwrap_or_else(|| Self::extract_system_task_hint(value));
                                if let Some(label) = hint.label {
                                    existing.label = label;
                                }
                                if let Some(detail) = hint.detail {
                                    existing.detail = Some(detail);
                                }
                            }
                        }
                    }
                    "background_tasks_changed" => {
                        if let Some(tasks) = value.get("tasks").and_then(Value::as_array) {
                            let prev_tasks = std::mem::take(&mut self.bg_tasks);
                            self.tool_use_to_task.clear();
                            for task in tasks {
                                if task.get("ambient").and_then(Value::as_bool) == Some(true) {
                                    continue;
                                }
                                if task
                                    .get("status")
                                    .and_then(Value::as_str)
                                    .is_some_and(is_terminal_bg_task_status)
                                {
                                    continue;
                                }
                                let tid = task
                                    .get("task_id")
                                    .or_else(|| task.get("id"))
                                    .and_then(Value::as_str);
                                let uid = task.get("tool_use_id").and_then(Value::as_str);
                                let hint = Self::extract_system_task_hint(task);
                                let prev = tid
                                    .and_then(|t| prev_tasks.get(t).cloned())
                                    .or_else(|| uid.and_then(|u| prev_tasks.get(u).cloned()));
                                if let Some(existing) = prev {
                                    if let Some(t) = tid.filter(|s| !s.is_empty()) {
                                        self.bg_tasks.insert(t.to_string(), existing);
                                    } else if let Some(u) = uid.filter(|s| !s.is_empty()) {
                                        self.bg_tasks.insert(u.to_string(), existing);
                                    }
                                }
                                self.record_task_started(tid, uid, hint);
                            }
                        }
                    }
                    _ => {}
                }
            }
            "assistant" => {
                if let Some(blocks) = value
                    .get("message")
                    .and_then(|m| m.get("content"))
                    .and_then(Value::as_array)
                {
                    for block in blocks {
                        if block.get("type").and_then(Value::as_str) != Some("tool_use") {
                            continue;
                        }
                        let name = block.get("name").and_then(Value::as_str).unwrap_or("");
                        let id = block.get("id").and_then(Value::as_str).unwrap_or("");
                        let input = block.get("input");
                        let run_in_background = input
                            .and_then(|i| i.get("run_in_background"))
                            .and_then(Value::as_bool)
                            .unwrap_or(false);
                        if run_in_background && !id.is_empty() {
                            let hint = build_claude_tool_bg_hint(name, input);
                            self.record_task_started(None, Some(id), hint);
                        }
                        match name {
                            "CronCreate" if !id.is_empty() => {
                                let cron_expr = input
                                    .and_then(|i| {
                                        i.get("cron")
                                            .or_else(|| i.get("schedule"))
                                            .or_else(|| i.get("expression"))
                                    })
                                    .and_then(Value::as_str)
                                    .and_then(|s| clean_bg_text(s, BG_LABEL_MAX_CHARS));
                                let prompt = input
                                    .and_then(|i| {
                                        i.get("prompt").or_else(|| i.get("description"))
                                    })
                                    .and_then(Value::as_str)
                                    .and_then(|s| clean_bg_text(s, BG_DETAIL_MAX_CHARS));
                                let (label, detail) = match (cron_expr, prompt) {
                                    (Some(expr), p) => (format!("Cron: {expr}"), p),
                                    (None, Some(p)) => (p, None),
                                    (None, None) => ("Scheduled cron".to_string(), None),
                                };
                                self.pending_scheduled_tools.insert(
                                    id.to_string(),
                                    PendingScheduledTool::CronCreate { label, detail },
                                );
                            }
                            "CronDelete" if !id.is_empty() => {
                                let job_id = input
                                    .and_then(|i| {
                                        i.get("id")
                                            .or_else(|| i.get("job_id"))
                                            .or_else(|| i.get("task_id"))
                                    })
                                    .and_then(Value::as_str)
                                    .map(str::to_string);
                                self.pending_scheduled_tools.insert(
                                    id.to_string(),
                                    PendingScheduledTool::CronDelete { job_id },
                                );
                            }
                            "ScheduleWakeup" if !id.is_empty() => {
                                let stop = input
                                    .and_then(|i| i.get("stop"))
                                    .and_then(Value::as_bool)
                                    .unwrap_or(false);
                                let delay_secs = input
                                    .and_then(|i| i.get("delaySeconds"))
                                    .and_then(Value::as_u64);
                                let reason = input
                                    .and_then(|i| {
                                        i.get("reason")
                                            .or_else(|| i.get("prompt"))
                                            .or_else(|| i.get("description"))
                                    })
                                    .and_then(Value::as_str)
                                    .and_then(|s| clean_bg_text(s, BG_DETAIL_MAX_CHARS));
                                let (label, detail) = match (delay_secs, reason) {
                                    (Some(secs), r) => (format!("Wakeup ({secs}s)"), r),
                                    (None, Some(r)) => (r, None),
                                    (None, None) => ("Scheduled wakeup".to_string(), None),
                                };
                                self.pending_scheduled_tools.insert(
                                    id.to_string(),
                                    PendingScheduledTool::ScheduleWakeup {
                                        stop,
                                        label,
                                        detail,
                                    },
                                );
                            }
                            "Monitor" if !id.is_empty() => {
                                let label = input
                                    .and_then(|i| {
                                        i.get("description").or_else(|| i.get("name"))
                                    })
                                    .and_then(Value::as_str)
                                    .and_then(|s| clean_bg_text(s, BG_LABEL_MAX_CHARS))
                                    .unwrap_or_else(|| "Monitor".to_string());
                                let detail = input
                                    .and_then(|i| i.get("command").or_else(|| i.get("pattern")))
                                    .and_then(Value::as_str)
                                    .and_then(|s| clean_bg_text(s, BG_DETAIL_MAX_CHARS));
                                self.pending_scheduled_tools.insert(
                                    id.to_string(),
                                    PendingScheduledTool::Monitor { label, detail },
                                );
                            }
                            "TaskStop" => {
                                if let Some(tid) = input
                                    .and_then(|i| i.get("task_id"))
                                    .and_then(Value::as_str)
                                {
                                    self.remove_task(Some(tid), None);
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
            "user" => {
                let content = value.get("message").and_then(|m| m.get("content"));
                if let Some(text) = content.and_then(Value::as_str) {
                    if text.contains("<task-notification>") {
                        let tid = extract_xml_tag(text, "task-id");
                        let uid = extract_xml_tag(text, "tool-use-id");
                        self.remove_task(tid, uid);
                    }
                } else if let Some(blocks) = content.and_then(Value::as_array) {
                    for block in blocks {
                        if block.get("type").and_then(Value::as_str) != Some("tool_result") {
                            continue;
                        }
                        let Some(uid) = block.get("tool_use_id").and_then(Value::as_str) else {
                            continue;
                        };
                        let is_error = block
                            .get("is_error")
                            .and_then(Value::as_bool)
                            .unwrap_or(false);
                        if let Some(pending) = self.pending_scheduled_tools.remove(uid) {
                            if !is_error {
                                match pending {
                                    PendingScheduledTool::CronCreate { label, detail } => {
                                        let cron_id = extract_cron_id_from_result(block)
                                            .unwrap_or_else(|| format!("cron:{uid}"));
                                        self.crons.push_back((
                                            cron_id,
                                            ClaudeBackgroundItem {
                                                kind: "cron",
                                                label,
                                                detail,
                                                started_at_ms: claude_now_epoch_ms(),
                                            },
                                        ));
                                    }
                                    PendingScheduledTool::CronDelete { job_id } => {
                                        if let Some(ref target) = job_id {
                                            if let Some(pos) = self
                                                .crons
                                                .iter()
                                                .position(|(id, _)| id == target)
                                            {
                                                self.crons.remove(pos);
                                            } else {
                                                let _ = self.crons.pop_front();
                                            }
                                        } else {
                                            let _ = self.crons.pop_front();
                                        }
                                    }
                                    PendingScheduledTool::ScheduleWakeup {
                                        stop: false,
                                        label,
                                        detail,
                                    } => {
                                        self.wakeups.push_back((
                                            format!("timer:{uid}"),
                                            ClaudeBackgroundItem {
                                                kind: "timer",
                                                label,
                                                detail,
                                                started_at_ms: claude_now_epoch_ms(),
                                            },
                                        ));
                                    }
                                    PendingScheduledTool::ScheduleWakeup { stop: true, .. } => {
                                        let _ = self.wakeups.pop_front();
                                    }
                                    PendingScheduledTool::Monitor { label, detail } => {
                                        self.wakeups.push_back((
                                            format!("monitor:{uid}"),
                                            ClaudeBackgroundItem {
                                                kind: "task",
                                                label,
                                                detail,
                                                started_at_ms: claude_now_epoch_ms(),
                                            },
                                        ));
                                    }
                                }
                            }
                        }
                        if is_error {
                            // If a `run_in_background` tool_use errored immediately, clear its placeholder.
                            self.remove_task(None, Some(uid));
                        }
                    }
                }
            }
            _ => {}
        }
    }
}

fn build_claude_tool_bg_hint(name: &str, input: Option<&Value>) -> BgTaskMetaHint {
    let is_agent = matches!(name, "Agent" | "Task");
    let kind = Some(if is_agent { "subagent" } else { "task" });
    let desc = input
        .and_then(|i| i.get("description").or_else(|| i.get("name")))
        .and_then(Value::as_str)
        .and_then(|s| clean_bg_text(s, BG_LABEL_MAX_CHARS));
    let subagent_type = input
        .and_then(|i| i.get("subagent_type"))
        .and_then(Value::as_str)
        .and_then(|s| clean_bg_text(s, BG_LABEL_MAX_CHARS));
    let command = input
        .and_then(|i| i.get("command"))
        .and_then(Value::as_str)
        .and_then(|s| clean_bg_text(s, BG_DETAIL_MAX_CHARS));
    let prompt = input
        .and_then(|i| i.get("prompt"))
        .and_then(Value::as_str)
        .and_then(|s| clean_bg_text(s, BG_DETAIL_MAX_CHARS));

    if is_agent {
        let label = desc
            .or_else(|| subagent_type.clone())
            .unwrap_or_else(|| "Subagent".to_string());
        let detail = prompt.or_else(|| subagent_type.filter(|t| t != &label));
        BgTaskMetaHint {
            kind,
            label: Some(label),
            detail,
        }
    } else if name == "Bash" {
        let (label, detail) = match (desc, command) {
            (Some(d), Some(cmd)) => (d, Some(cmd)),
            (Some(d), None) => (d, None),
            (None, Some(cmd)) => (
                clean_bg_text(&cmd, BG_LABEL_MAX_CHARS).unwrap_or_else(|| "Bash".to_string()),
                None,
            ),
            (None, None) => ("Bash".to_string(), None),
        };
        BgTaskMetaHint {
            kind,
            label: Some(label),
            detail,
        }
    } else {
        let label = desc.unwrap_or_else(|| {
            if name.is_empty() {
                "Background task".to_string()
            } else {
                name.to_string()
            }
        });
        BgTaskMetaHint {
            kind,
            label: Some(label),
            detail: command.or(prompt),
        }
    }
}

fn extract_cron_id_from_result(block: &Value) -> Option<String> {
    let text = block.get("content").and_then(Value::as_str)?;
    if let Ok(parsed) = serde_json::from_str::<Value>(text) {
        if let Some(id) = parsed
            .get("id")
            .or_else(|| parsed.get("job_id"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            return Some(id.to_string());
        }
    }
    None
}

fn extract_xml_tag<'a>(text: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = text.find(&open)? + open.len();
    let end = text[start..].find(&close)?;
    let inner = text[start..start + end].trim();
    (!inner.is_empty()).then_some(inner)
}

fn frame_indicates_autonomous_turn(value: &Value, kind: &str) -> bool {
    match kind {
        "stream_event" | "assistant" => true,
        "user" => {
            let content = value.get("message").and_then(|m| m.get("content"));
            if let Some(text) = content.and_then(Value::as_str) {
                text.contains("<task-notification>")
            } else {
                content.and_then(Value::as_array).is_some_and(|arr| {
                    arr.iter()
                        .any(|b| b.get("type").and_then(Value::as_str) == Some("tool_result"))
                })
            }
        }
        "system" => {
            let subtype = value.get("subtype").and_then(Value::as_str).unwrap_or("");
            matches!(subtype, "task_notification" | "compact_boundary")
                || (subtype == "status"
                    && value.get("status").and_then(Value::as_str) == Some("compacting"))
                || (subtype == "session_state_changed"
                    && value.get("state").and_then(Value::as_str) == Some("running"))
        }
        _ => false,
    }
}

struct ClaudeStreamJsonActor {
    session_id: String,
    binary: String,
    cwd: String,
    auto_run: bool,
    cli_session_id: Option<String>,
    model_id: Option<String>,
    seq: u64,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    sandbox: Option<HeadlessSandboxConfig>,
    idle_release_timeout: Duration,
    interrupt_grace: Duration,
    agent_daemon: Option<AgentDaemonClient>,
    reattach_snapshot: Option<ReattachSnapshot>,
    outbound: mpsc::Sender<MachineToHub>,
    ended: Arc<AtomicBool>,
    live: Option<LiveProcess>,
    active_turn: bool,
    active_turn_permit: Option<OwnedSemaphorePermit>,
    pending_permissions: HashMap<String, PendingPermission>,
    pending_cancel: Option<PendingCancel>,
    turn_state: TurnParseState,
    compacting: bool,
    pending_steer_count: usize,
    current_turn_prompt: Option<(String, Option<String>)>,
    retried_stale_resume: bool,
    api_retry_401_count: u32,
    next_control_req_id: u64,
    pending_control_requests: HashMap<String, OutgoingControlKind>,
    queued_prompts: VecDeque<(String, Option<String>)>,
    idle_deadline: Option<Instant>,
    bg_tasks: ClaudeBackgroundTaskTracker,
    last_emitted_background_work: Option<Vec<BackgroundWorkItem>>,
}

impl ClaudeStreamJsonActor {
    async fn sync_background_work(&mut self) {
        let items = self.bg_tasks.snapshot_items();
        if self.last_emitted_background_work.is_none() && items.is_empty() {
            return;
        }
        if self.last_emitted_background_work.as_ref() == Some(&items) {
            return;
        }
        self.last_emitted_background_work = Some(items.clone());
        self.emit(AgentEvent::BackgroundWork { items }).await;
    }
    async fn apply_reattach_snapshot(&mut self, snapshot: ReattachSnapshot) -> Option<String> {
        for line in &snapshot.replayed_lines {
            self.handle_stdout_line(line).await;
        }
        for req in &snapshot.pending_requests {
            self.restore_pending_control_request(req);
        }
        if !self.pending_permissions.is_empty() {
            self.active_turn = true;
            self.idle_deadline = None;
            self.send_update(Some(AgentSessionStatus::Asked), None, None)
                .await;
        }
        if let Some(exit_reason) = snapshot.meta.exited {
            return Some(exit_reason);
        }
        if !self.active_turn && self.live.is_some() {
            self.arm_idle_timer();
        }
        None
    }

    async fn run(mut self, mut cmd_rx: mpsc::Receiver<SessionCommand>) {
        if let Some(snapshot) = self.reattach_snapshot.take() {
            if let Some(exit_reason) = self.apply_reattach_snapshot(snapshot).await {
                self.handle_child_eof(Some(exit_reason)).await;
                self.active_turn_permit = None;
                self.ended.store(true, Ordering::Release);
                let _ = self
                    .outbound
                    .send(MachineToHub::AgentSessionExited {
                        session_id: self.session_id.clone(),
                        reason: "session exited while detached".to_string(),
                    })
                    .await;
                return;
            }
        } else {
            // Ready immediately — no cold npx handshake.
            self.send_update(
                Some(AgentSessionStatus::Idle),
                self.cli_session_id.clone(),
                self.model_id.clone(),
            )
            .await;
        }

        loop {
            let idle_deadline = self.idle_deadline;
            let cancel_deadline = self.pending_cancel.as_ref().map(|c| c.deadline);

            tokio::select! {
                maybe_cmd = cmd_rx.recv() => {
                    match maybe_cmd {
                        Some(SessionCommand::Detach) => {
                            self.checkpoint_daemon().await;
                            if let Some(mut live) = self.live.take() {
                                let _ = live.transport.detach().await;
                            }
                            self.active_turn_permit = None;
                            self.ended.store(true, Ordering::Release);
                            return;
                        }
                        Some(SessionCommand::Kill) | None => {
                            self.queued_prompts.clear();
                            self.stop_live_process(true).await;
                            break;
                        }
                        Some(cmd) => {
                            self.handle_command(cmd).await;
                        }
                    }
                }
                maybe_line = next_live_line(&mut self.live) => {
                    match maybe_line {
                        Some(Ok(line)) => {
                            self.handle_stdout_line(&line).await;
                        }
                        Some(Err(reason)) => {
                            self.handle_child_eof(Some(reason)).await;
                        }
                        None => {
                            self.handle_child_eof(None).await;
                        }
                    }
                }
                () = sleep_optional(idle_deadline) => {
                    self.handle_idle_release().await;
                }
                () = sleep_optional(cancel_deadline) => {
                    self.handle_cancel_timeout().await;
                }
            }
        }

        self.active_turn_permit = None;
        self.ended.store(true, Ordering::Release);
        let _ = self
            .outbound
            .send(MachineToHub::AgentSessionExited {
                session_id: self.session_id.clone(),
                reason: "session closed".to_string(),
            })
            .await;
    }

    async fn handle_command(&mut self, cmd: SessionCommand) {
        match cmd {
            SessionCommand::Prompt {
                text,
                system_prompt_delta,
            } => {
                if self.active_turn {
                    if self.live.is_some()
                        && self.pending_cancel.is_none()
                        && self.pending_permissions.is_empty()
                    {
                        let prompt_content =
                            compose_turn_prompt(&text, system_prompt_delta.as_deref());
                        let priority = if self.compacting { "next" } else { "now" };
                        let steer_frame = self.build_user_frame(&prompt_content, Some(priority));
                        match self.write_json_line(&steer_frame).await {
                            Ok(()) => {
                                self.pending_steer_count =
                                    self.pending_steer_count.saturating_add(1);
                                self.emit(AgentEvent::UserMessage { text }).await;
                                return;
                            }
                            Err(err) => {
                                tracing::warn!(
                                    session_id = %self.session_id,
                                    "failed to write mid-turn steer frame ({err}); falling back to prompt queue"
                                );
                            }
                        }
                    }
                    self.enqueue_prompt(text, system_prompt_delta).await;
                    return;
                }
                self.start_prompt_turn(text, system_prompt_delta).await;
            }
            SessionCommand::SetModel { model_id } => {
                self.handle_set_model(model_id).await;
            }
            SessionCommand::Cancel => {
                self.handle_cancel().await;
            }
            SessionCommand::Answer {
                request_id,
                option_id,
                text,
            } => {
                self.handle_answer(request_id, option_id, text).await;
            }
            SessionCommand::Kill | SessionCommand::Detach => {
                // Handled in the main select loop.
            }
        }
    }

    async fn enqueue_prompt(&mut self, text: String, system_prompt_delta: Option<String>) {
        if self.queued_prompts.len() < MAX_QUEUED_PROMPTS {
            self.queued_prompts.push_back((text, system_prompt_delta));
        } else {
            self.emit(AgentEvent::Error {
                message: format!(
                    "prompt queue is full ({MAX_QUEUED_PROMPTS}); wait for the active turn to finish"
                ),
            })
            .await;
        }
    }

    async fn start_prompt_turn(&mut self, text: String, system_prompt_delta: Option<String>) {
        self.retried_stale_resume = false;
        self.start_prompt_turn_inner(text, system_prompt_delta, true)
            .await;
    }

    async fn start_prompt_turn_inner(
        &mut self,
        text: String,
        system_prompt_delta: Option<String>,
        emit_user_message: bool,
    ) {
        self.idle_deadline = None;
        self.pending_cancel = None;
        self.turn_state = TurnParseState::default();
        self.pending_steer_count = 0;
        self.compacting = false;
        self.api_retry_401_count = 0;
        self.current_turn_prompt = Some((text.clone(), system_prompt_delta.clone()));

        if emit_user_message {
            self.emit(AgentEvent::UserMessage { text: text.clone() })
                .await;
        }
        self.send_update(Some(AgentSessionStatus::Working), None, None)
            .await;

        if self.sandbox.is_some() && self.active_turn_permit.is_none() {
            let sem = crate::bwrap_sandbox::headless_turn_semaphore().clone();
            match sem.acquire_owned().await {
                Ok(permit) => {
                    self.active_turn_permit = Some(permit);
                }
                Err(_) => {
                    self.current_turn_prompt = None;
                    self.emit(AgentEvent::Error {
                        message: "headless concurrency semaphore closed".to_string(),
                    })
                    .await;
                    self.emit(AgentEvent::TurnEnded {
                        stop_reason: "error".to_string(),
                    })
                    .await;
                    self.send_update(Some(AgentSessionStatus::Idle), None, None)
                        .await;
                    return;
                }
            }
        }

        if self.live.is_none() {
            if let Err(err_msg) = self.spawn_child().await {
                self.active_turn_permit = None;
                self.current_turn_prompt = None;
                self.emit(AgentEvent::Error { message: err_msg }).await;
                self.emit(AgentEvent::TurnEnded {
                    stop_reason: "error".to_string(),
                })
                .await;
                self.send_update(Some(AgentSessionStatus::Idle), None, None)
                    .await;
                return;
            }
        }

        let prompt_content = compose_turn_prompt(&text, system_prompt_delta.as_deref());
        let user_frame = self.build_user_frame(&prompt_content, None);

        if let Err(first_err) = self.write_json_line(&user_frame).await {
            tracing::warn!(
                session_id = %self.session_id,
                "failed to write user prompt to warm claude process ({first_err}); respawning"
            );
            self.stop_live_process(true).await;
            if let Err(err_msg) = self.spawn_child().await {
                self.active_turn_permit = None;
                self.current_turn_prompt = None;
                self.emit(AgentEvent::Error { message: err_msg }).await;
                self.emit(AgentEvent::TurnEnded {
                    stop_reason: "error".to_string(),
                })
                .await;
                self.send_update(Some(AgentSessionStatus::Idle), None, None)
                    .await;
                return;
            }
            let retry_frame = self.build_user_frame(&prompt_content, None);
            if let Err(second_err) = self.write_json_line(&retry_frame).await {
                self.stop_live_process(true).await;
                self.active_turn_permit = None;
                self.current_turn_prompt = None;
                self.emit(AgentEvent::Error {
                    message: format!("failed to send prompt to claude: {second_err}"),
                })
                .await;
                self.emit(AgentEvent::TurnEnded {
                    stop_reason: "error".to_string(),
                })
                .await;
                self.send_update(Some(AgentSessionStatus::Idle), None, None)
                    .await;
                return;
            }
        }

        self.active_turn = true;
    }

    fn build_user_frame(&self, content: &str, priority: Option<&str>) -> Value {
        let mut obj = serde_json::Map::new();
        obj.insert("type".to_string(), json!("user"));
        obj.insert("uuid".to_string(), json!(uuid::Uuid::new_v4().to_string()));
        obj.insert(
            "message".to_string(),
            json!({
                "role": "user",
                "content": content,
            }),
        );
        obj.insert("parent_tool_use_id".to_string(), Value::Null);
        if let Some(prio) = priority {
            obj.insert("priority".to_string(), json!(prio));
        }
        if let Some(ref sid) = self.cli_session_id {
            if !sid.is_empty() {
                obj.insert("session_id".to_string(), json!(sid));
            }
        }
        Value::Object(obj)
    }

    async fn handle_set_model(&mut self, model_id: String) {
        self.model_id = Some(model_id.clone());
        let (base_model, effort) = split_model_and_effort(&model_id);

        if self.live.is_some() && !base_model.is_empty() {
            let req_id = self.next_request_id();
            let frame = json!({
                "type": "control_request",
                "request_id": req_id,
                "request": {
                    "subtype": "set_model",
                    "model": base_model,
                },
            });
            if let Err(err) = self.write_json_line(&frame).await {
                tracing::warn!(
                    session_id = %self.session_id,
                    "failed to send set_model control_request to claude: {err}"
                );
            } else {
                self.pending_control_requests
                    .insert(req_id, OutgoingControlKind::SetModel(model_id.clone()));
            }

            if let Some(level) = effort {
                let effort_req_id = self.next_request_id();
                let effort_frame = json!({
                    "type": "control_request",
                    "request_id": effort_req_id,
                    "request": {
                        "subtype": "apply_flag_settings",
                        "settings": {
                            "effortLevel": level,
                        },
                    },
                });
                if let Err(err) = self.write_json_line(&effort_frame).await {
                    tracing::warn!(
                        session_id = %self.session_id,
                        "failed to send apply_flag_settings control_request to claude: {err}"
                    );
                } else {
                    self.pending_control_requests.insert(
                        effort_req_id,
                        OutgoingControlKind::ApplyFlagSettings(level.to_string()),
                    );
                }
            }

            if !self.active_turn && self.pending_permissions.is_empty() {
                self.arm_idle_timer();
            }
        }

        self.send_update(None, None, Some(model_id)).await;
    }

    async fn handle_cancel(&mut self) {
        self.queued_prompts.clear();

        // Deny/cancel ALL pending interactive prompts so Claude can unwind cleanly.
        let had_pending_permissions = !self.pending_permissions.is_empty();
        if had_pending_permissions {
            let mut drained: Vec<PendingPermission> =
                self.pending_permissions.drain().map(|(_, p)| p).collect();
            drained.sort_by(|a, b| a.request_id.cmp(&b.request_id));
            for pending in drained {
                let req_id = pending.request_id.clone();
                let resp = build_cancel_control_response(&pending, "User cancelled this request.");
                let _ = self.write_answer_json_line(&req_id, &resp).await;
                self.emit(AgentEvent::QuestionResolved {
                    request_id: pending.request_id,
                })
                .await;
            }
        }

        if !self.active_turn {
            if had_pending_permissions {
                self.send_update(Some(AgentSessionStatus::Idle), None, None)
                    .await;
                if self.live.is_some() {
                    self.arm_idle_timer();
                }
            }
            return;
        }

        if self.live.is_none() {
            self.finish_cancelled_turn().await;
            return;
        }

        if let Some(ref mut pending_cancel) = self.pending_cancel {
            // A second Cancel while already waiting escalates immediately to SIGINT on the process group.
            if !pending_cancel.sent_sigint {
                if let Some(ref live) = self.live {
                    let _ = live.transport.send_sigint().await;
                }
                pending_cancel.sent_sigint = true;
                pending_cancel.deadline = Instant::now() + self.interrupt_grace;
            }
            return;
        }

        let req_id = self.next_request_id();
        let frame = json!({
            "type": "control_request",
            "request_id": req_id,
            "request": {
                "subtype": "interrupt",
            },
        });
        if let Err(err) = self.write_json_line(&frame).await {
            tracing::warn!(
                session_id = %self.session_id,
                "failed to send interrupt control_request ({err}); stopping child"
            );
            self.stop_live_process(true).await;
            self.finish_cancelled_turn().await;
            return;
        }
        self.pending_control_requests
            .insert(req_id, OutgoingControlKind::Interrupt);
        self.pending_cancel = Some(PendingCancel {
            deadline: Instant::now() + self.interrupt_grace,
            sent_sigint: false,
        });
    }

    async fn handle_cancel_timeout(&mut self) {
        let Some(mut cancel) = self.pending_cancel.take() else {
            return;
        };
        if !self.active_turn {
            return;
        }
        if !cancel.sent_sigint {
            if let Some(ref live) = self.live {
                let _ = live.transport.send_sigint().await;
            }
            cancel.sent_sigint = true;
            cancel.deadline = Instant::now() + self.interrupt_grace;
            self.pending_cancel = Some(cancel);
        } else {
            tracing::warn!(
                session_id = %self.session_id,
                "claude child did not settle after interrupt + SIGINT; killing process group"
            );
            self.stop_live_process(true).await;
            self.finish_cancelled_turn().await;
        }
    }

    async fn finish_cancelled_turn(&mut self) {
        self.active_turn = false;
        self.active_turn_permit = None;
        self.pending_cancel = None;
        self.pending_steer_count = 0;
        self.compacting = false;
        self.api_retry_401_count = 0;
        self.current_turn_prompt = None;
        self.retried_stale_resume = false;
        if !self.turn_state.saw_turn_end {
            self.turn_state.saw_turn_end = true;
            self.emit(AgentEvent::TurnEnded {
                stop_reason: "cancelled".to_string(),
            })
            .await;
        }
        if let Some((next_text, next_delta)) = self.queued_prompts.pop_front() {
            self.start_prompt_turn(next_text, next_delta).await;
            return;
        }
        self.send_update(Some(AgentSessionStatus::Idle), None, None)
            .await;
        if self.live.is_some() {
            self.arm_idle_timer();
        }
    }

    async fn handle_answer(
        &mut self,
        request_id: String,
        option_id: Option<String>,
        text: Option<String>,
    ) {
        let Some(pending) = self.pending_permissions.remove(&request_id) else {
            tracing::warn!(
                session_id = %self.session_id,
                request_id = %request_id,
                "answer for a permission request that is not pending"
            );
            return;
        };

        let response_frame =
            build_answer_control_response(pending, option_id.as_deref(), text.as_deref());

        if let Err(err) = self
            .write_answer_json_line(&request_id, &response_frame)
            .await
        {
            tracing::warn!(
                session_id = %self.session_id,
                request_id = %request_id,
                "failed to write control_response to claude stdin: {err}"
            );
        }

        self.emit(AgentEvent::QuestionResolved { request_id }).await;
        if !self.pending_permissions.is_empty() {
            self.send_update(Some(AgentSessionStatus::Asked), None, None)
                .await;
        } else if self.active_turn {
            self.send_update(Some(AgentSessionStatus::Working), None, None)
                .await;
        } else {
            self.send_update(Some(AgentSessionStatus::Idle), None, None)
                .await;
            if self.live.is_some() {
                self.arm_idle_timer();
            }
        }
    }

    async fn handle_idle_release(&mut self) {
        self.idle_deadline = None;
        if self.active_turn
            || !self.pending_permissions.is_empty()
            || self.live.is_none()
            || self.bg_tasks.has_active_work()
        {
            if self.bg_tasks.has_active_work() {
                tracing::debug!(
                    session_id = %self.session_id,
                    bg_tasks = self.bg_tasks.bg_tasks.len(),
                    crons = self.bg_tasks.cron_count(),
                    wakeups = self.bg_tasks.pending_wakeups(),
                    active_tools = self.bg_tasks.active_tool_calls.len(),
                    "skipping claude stream-json idle release while background work is active"
                );
            }
            return;
        }
        tracing::info!(
            session_id = %self.session_id,
            cli_session_id = ?self.cli_session_id,
            "releasing idle claude stream-json child process (session stays warm via --resume)"
        );
        self.stop_live_process(false).await;
    }

    async fn retry_after_stale_resume(&mut self, source: &str) {
        tracing::warn!(
            session_id = %self.session_id,
            stale_cli_session_id = ?self.cli_session_id,
            source,
            "stale --resume session detected; clearing cli_session_id and retrying fresh"
        );
        self.cli_session_id = None;
        self.retried_stale_resume = true;
        self.active_turn = false;
        self.pending_steer_count = 0;
        self.compacting = false;
        self.api_retry_401_count = 0;
        self.turn_state = TurnParseState::default();
        self.stop_live_process(true).await;

        if let Some((prompt_text, prompt_delta)) = self.current_turn_prompt.clone() {
            self.start_prompt_turn_inner(prompt_text, prompt_delta, false)
                .await;
        }
    }

    async fn handle_child_eof(&mut self, exit_reason: Option<String>) {
        let Some(mut live) = self.live.take() else {
            return;
        };
        self.idle_deadline = None;
        self.bg_tasks.clear_all();
        self.sync_background_work().await;
        self.pending_control_requests.clear();
        self.compacting = false;
        self.pending_steer_count = 0;
        self.api_retry_401_count = 0;

        // Give stderr a brief moment to flush on Direct transport before snapshotting.
        if !live.transport.is_relayed() {
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        let stderr_text = live.transport.stderr_snapshot();
        if !live.transport.is_relayed() {
            let _ = live.transport.kill().await;
        }

        let had_pending_permissions = !self.pending_permissions.is_empty();
        if had_pending_permissions {
            let mut drained: Vec<PendingPermission> =
                self.pending_permissions.drain().map(|(_, p)| p).collect();
            drained.sort_by(|a, b| a.request_id.cmp(&b.request_id));
            for pending in drained {
                self.emit(AgentEvent::QuestionResolved {
                    request_id: pending.request_id,
                })
                .await;
            }
        }

        if self.active_turn {
            let was_cancelling = self.pending_cancel.take().is_some();

            // Self-heal stale `--resume` once per turn if stderr reports a missing session ID.
            if !was_cancelling
                && !self.turn_state.saw_turn_end
                && self.cli_session_id.is_some()
                && !self.retried_stale_resume
                && is_stale_resume_error(&stderr_text)
                && self.current_turn_prompt.is_some()
            {
                self.retry_after_stale_resume("stderr EOF").await;
                return;
            }

            self.active_turn = false;
            self.active_turn_permit = None;
            self.current_turn_prompt = None;
            self.retried_stale_resume = false;

            if was_cancelling {
                if !self.turn_state.saw_turn_end {
                    self.emit(AgentEvent::TurnEnded {
                        stop_reason: "cancelled".to_string(),
                    })
                    .await;
                }
            } else if !self.turn_state.saw_turn_end {
                let clean_zero_exit = exit_reason
                    .as_deref()
                    .is_some_and(|r| r.contains("(status 0)"));
                let failed = !clean_zero_exit;
                if failed {
                    let msg = if !stderr_text.trim().is_empty() {
                        stderr_text.trim().to_string()
                    } else if let Some(ref reason) = exit_reason {
                        format!("{} {reason}", self.binary)
                    } else {
                        format!("{} exited unexpectedly before turn completion", self.binary)
                    };
                    self.emit(AgentEvent::Error { message: msg }).await;
                }
                self.emit(AgentEvent::TurnEnded {
                    stop_reason: if failed { "error" } else { "end_turn" }.to_string(),
                })
                .await;
            }

            self.send_update(Some(AgentSessionStatus::Idle), None, None)
                .await;

            // Drain next queued prompt (will transparently respawn).
            if let Some((next_text, next_delta)) = self.queued_prompts.pop_front() {
                self.start_prompt_turn(next_text, next_delta).await;
            }
        } else if had_pending_permissions && self.pending_permissions.is_empty() {
            self.send_update(Some(AgentSessionStatus::Idle), None, None)
                .await;
        }
    }

    async fn settle_turn_from_session_idle(&mut self, new_sid: Option<String>) {
        if !self.turn_state.saw_turn_end {
            self.turn_state.saw_turn_end = true;
            self.emit(AgentEvent::TurnEnded {
                stop_reason: "end_turn".to_string(),
            })
            .await;
        }
        self.active_turn = false;
        self.active_turn_permit = None;
        self.pending_cancel = None;
        self.pending_steer_count = 0;
        self.compacting = false;
        self.api_retry_401_count = 0;
        self.current_turn_prompt = None;
        self.retried_stale_resume = false;
        self.bg_tasks.clear_in_flight_tools();
        self.send_update(Some(AgentSessionStatus::Idle), new_sid, None)
            .await;

        if let Some((next_text, next_delta)) = self.queued_prompts.pop_front() {
            self.start_prompt_turn(next_text, next_delta).await;
        } else if self.live.is_some() {
            self.arm_idle_timer();
        }
    }

    async fn handle_stdout_line(&mut self, line: &str) {
        let trimmed = line.trim();
        if trimmed.is_empty() || !trimmed.starts_with('{') {
            return;
        }
        let Ok(value) = serde_json::from_str::<Value>(trimmed) else {
            return;
        };

        let is_root = is_root_frame(&value);
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");

        // Capture session_id ONLY from root frames (never let subagent frames overwrite it).
        let mut new_sid: Option<String> = None;
        if is_root {
            if let Some(sid) = value.get("session_id").and_then(Value::as_str) {
                if !sid.is_empty() && self.cli_session_id.as_deref() != Some(sid) {
                    self.cli_session_id = Some(sid.to_string());
                    new_sid = Some(sid.to_string());
                }
            }
        }

        // Always allow background task tracker to observe relevant frames.
        self.bg_tasks.observe_frame(&value);
        self.sync_background_work().await;

        // Control frames are handled regardless of parent_tool_use_id so subagent tool
        // approval requests still receive a control_response.
        match kind {
            "control_request" => {
                if let Some(sid) = new_sid {
                    self.send_update(None, Some(sid), None).await;
                }
                self.handle_incoming_control_request(&value).await;
                return;
            }
            "control_cancel_request" => {
                if let Some(sid) = new_sid {
                    self.send_update(None, Some(sid), None).await;
                }
                if let Some(req_id) = value.get("request_id").and_then(Value::as_str) {
                    if self.pending_permissions.remove(req_id).is_some() {
                        self.emit(AgentEvent::QuestionResolved {
                            request_id: req_id.to_string(),
                        })
                        .await;
                        if self.pending_permissions.is_empty() {
                            let status = if self.active_turn {
                                AgentSessionStatus::Working
                            } else {
                                AgentSessionStatus::Idle
                            };
                            self.send_update(Some(status), None, None).await;
                            if !self.active_turn && self.live.is_some() {
                                self.arm_idle_timer();
                            }
                        }
                    }
                }
                return;
            }
            "control_response" => {
                if let Some(sid) = new_sid {
                    self.send_update(None, Some(sid), None).await;
                }
                self.handle_incoming_control_response(&value).await;
                return;
            }
            _ => {}
        }

        // Non-root subagent frames MUST NOT mutate root TurnParseState, trigger root
        // result / TurnEnded / Idle, or overwrite root session metadata.
        if !is_root {
            if self.idle_deadline.is_some() {
                self.arm_idle_timer();
            }
            return;
        }

        // Any autonomous turn woken inside the live Claude process (e.g. a background
        // subagent or background Bash `<task-notification>`, scheduled wakeup, or
        // compaction) MUST cancel any stale idle timer and mark the session Working so
        // `handle_idle_release` never kills the child mid-execution.
        if !self.active_turn && frame_indicates_autonomous_turn(&value, kind) {
            tracing::info!(
                session_id = %self.session_id,
                kind = %kind,
                "autonomous claude stream-json turn detected; cancelling idle release and marking Working"
            );
            self.active_turn = true;
            self.idle_deadline = None;
            self.turn_state = TurnParseState::default();
            self.api_retry_401_count = 0;
            self.bg_tasks.on_autonomous_turn_started();
            self.sync_background_work().await;
            self.send_update(Some(AgentSessionStatus::Working), new_sid.take(), None)
                .await;
        } else if self.idle_deadline.is_some() {
            // Any live stdout traffic refreshes (or disarms, if bg work is now active)
            // the idle release countdown so an active child is never killed prematurely.
            self.arm_idle_timer();
        }

        if kind == "system" {
            let subtype = value.get("subtype").and_then(Value::as_str).unwrap_or("");
            match subtype {
                "init" => {
                    let mut new_model: Option<String> = None;
                    if let Some(model) = value.get("model").and_then(Value::as_str) {
                        if !model.is_empty() && self.model_id.as_deref() != Some(model) {
                            self.model_id = Some(model.to_string());
                            new_model = Some(model.to_string());
                        }
                    }
                    if new_sid.is_some() || new_model.is_some() {
                        self.send_update(None, new_sid, new_model).await;
                    }
                }
                "status" => {
                    self.compacting =
                        value.get("status").and_then(Value::as_str) == Some("compacting");
                    if let Some(sid) = new_sid {
                        self.send_update(None, Some(sid), None).await;
                    }
                }
                "compact_boundary" => {
                    self.compacting = false;
                    if let Some(sid) = new_sid {
                        self.send_update(None, Some(sid), None).await;
                    }
                }
                "session_state_changed" => {
                    if value.get("state").and_then(Value::as_str) == Some("idle")
                        && self.active_turn
                        && self.pending_permissions.is_empty()
                    {
                        self.settle_turn_from_session_idle(new_sid.take()).await;
                    } else if let Some(sid) = new_sid {
                        self.send_update(None, Some(sid), None).await;
                    }
                }
                "api_retry" => {
                    if let Some(sid) = new_sid {
                        self.send_update(None, Some(sid), None).await;
                    }
                    let error_status = value
                        .get("error_status")
                        .or_else(|| value.get("status"))
                        .and_then(Value::as_u64);
                    let attempt = value.get("attempt").and_then(Value::as_u64).unwrap_or(0);
                    let err_detail = value
                        .get("error")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty());
                    if error_status == Some(403) {
                        self.emit(AgentEvent::Error {
                            message: format_api_retry_error(403, attempt, err_detail),
                        })
                        .await;
                    } else if error_status == Some(401) {
                        self.api_retry_401_count = self.api_retry_401_count.saturating_add(1);
                        if attempt >= 2 || self.api_retry_401_count >= 2 {
                            self.emit(AgentEvent::Error {
                                message: format_api_retry_error(
                                    401,
                                    attempt.max(u64::from(self.api_retry_401_count)),
                                    err_detail,
                                ),
                            })
                            .await;
                        }
                    }
                }
                _ => {
                    if let Some(sid) = new_sid {
                        self.send_update(None, Some(sid), None).await;
                    }
                }
            }
            return;
        }

        if let Some(sid) = new_sid {
            self.send_update(None, Some(sid), None).await;
        }

        // Root `result` pre-checks:
        // 1. Native mid-turn steer abort keeps active_turn open for the steered continuation.
        // 2. Stale `--resume` error transparently respawns fresh once per turn.
        if kind == "result" {
            let terminal_reason = value.get("terminal_reason").and_then(Value::as_str);
            if self.pending_steer_count > 0
                && matches!(terminal_reason, Some("aborted_streaming" | "aborted_tools"))
            {
                self.pending_steer_count -= 1;
                self.turn_state = TurnParseState::default();
                self.compacting = false;
                self.bg_tasks.clear_in_flight_tools();
                return;
            }

            let is_error = value
                .get("is_error")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if is_error
                && self.pending_cancel.is_none()
                && self.cli_session_id.is_some()
                && !self.retried_stale_resume
                && result_has_stale_resume_error(&value)
                && self.current_turn_prompt.is_some()
            {
                self.retry_after_stale_resume("result frame").await;
                return;
            }
        } else if kind == "assistant" && value.get("error").is_none() {
            self.api_retry_401_count = 0;
        }

        let events =
            parse_claude_stream_events(&value, &mut self.turn_state, self.pending_cancel.is_some());
        let mut saw_result = false;
        for event in events {
            self.bg_tasks.observe_emitted_event(&event);
            if matches!(event, AgentEvent::TurnEnded { .. }) {
                self.turn_state.saw_turn_end = true;
                saw_result = true;
            }
            self.emit(event).await;
        }

        if saw_result || kind == "result" {
            if let Some(usage) = value.get("usage") {
                let total_cost_usd = value.get("total_cost_usd").and_then(Value::as_f64);
                tracing::debug!(
                    session_id = %self.session_id,
                    total_cost_usd = ?total_cost_usd,
                    usage = %usage,
                    "claude stream-json turn completed"
                );
            }
            self.active_turn = false;
            self.active_turn_permit = None;
            self.pending_cancel = None;
            self.pending_steer_count = 0;
            self.compacting = false;
            self.api_retry_401_count = 0;
            self.current_turn_prompt = None;
            self.retried_stale_resume = false;
            self.bg_tasks.clear_in_flight_tools();
            if !self.pending_permissions.is_empty() {
                let mut drained: Vec<PendingPermission> =
                    self.pending_permissions.drain().map(|(_, p)| p).collect();
                drained.sort_by(|a, b| a.request_id.cmp(&b.request_id));
                for pending in drained {
                    self.emit(AgentEvent::QuestionResolved {
                        request_id: pending.request_id,
                    })
                    .await;
                }
            }
            self.send_update(Some(AgentSessionStatus::Idle), None, None)
                .await;

            if let Some((next_text, next_delta)) = self.queued_prompts.pop_front() {
                self.start_prompt_turn(next_text, next_delta).await;
            } else if self.live.is_some() {
                self.arm_idle_timer();
            }
        }
    }

    async fn handle_incoming_control_request(&mut self, value: &Value) {
        let Some(request_id) = value.get("request_id").and_then(Value::as_str) else {
            return;
        };
        let Some(request) = value.get("request") else {
            return;
        };
        let subtype = request
            .get("subtype")
            .and_then(Value::as_str)
            .unwrap_or("");

        if SILENT_CONTROL_SUBTYPES.contains(&subtype) {
            return;
        }

        if subtype == "can_use_tool" {
            let tool_name = request
                .get("tool_name")
                .and_then(Value::as_str)
                .unwrap_or("Tool")
                .to_string();
            let tool_use_id = request
                .get("tool_use_id")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let input = request
                .get("input")
                .filter(|v| v.is_object())
                .cloned()
                .unwrap_or_else(|| json!({}));

            let requires_user_interaction = tool_name == "AskUserQuestion"
                || tool_name == "ExitPlanMode"
                || request
                    .get("requires_user_interaction")
                    .and_then(Value::as_bool)
                    .unwrap_or(false)
                || request
                    .get("requiresUserInteraction")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);

            if self.auto_run && !requires_user_interaction {
                let resp = build_can_use_tool_allow_response(
                    request_id,
                    tool_use_id.as_deref(),
                    input,
                );
                let _ = self.write_answer_json_line(request_id, &resp).await;
                return;
            }

            let (prompt, options, ask_questions) = if tool_name == "AskUserQuestion" {
                format_ask_user_question_prompt(&input)
            } else {
                let prompt = format_permission_prompt(
                    &tool_name,
                    &input,
                    request.get("title").and_then(Value::as_str),
                    request.get("description").and_then(Value::as_str),
                    request.get("decision_reason").and_then(Value::as_str),
                );
                let options = vec![
                    AgentQuestionOption {
                        id: "allow".to_string(),
                        label: "Allow".to_string(),
                        detail: None,
                    },
                    AgentQuestionOption {
                        id: "deny".to_string(),
                        label: "Deny".to_string(),
                        detail: None,
                    },
                ];
                (prompt, options, None)
            };

            // Do not idle-release while waiting for user interaction.
            self.idle_deadline = None;
            self.pending_permissions.insert(
                request_id.to_string(),
                PendingPermission {
                    request_id: request_id.to_string(),
                    kind: PendingControlKind::CanUseTool {
                        tool_name,
                        tool_use_id,
                        input,
                        ask_questions,
                    },
                },
            );
            self.emit(AgentEvent::Question {
                request_id: request_id.to_string(),
                prompt,
                options,
            })
            .await;
            self.send_update(Some(AgentSessionStatus::Asked), None, None)
                .await;
            return;
        }

        if subtype == "elicitation" {
            let prompt = format_elicitation_prompt(request);
            let options = vec![
                AgentQuestionOption {
                    id: "accept".to_string(),
                    label: "Accept".to_string(),
                    detail: None,
                },
                AgentQuestionOption {
                    id: "decline".to_string(),
                    label: "Decline".to_string(),
                    detail: None,
                },
            ];
            self.idle_deadline = None;
            self.pending_permissions.insert(
                request_id.to_string(),
                PendingPermission {
                    request_id: request_id.to_string(),
                    kind: PendingControlKind::Elicitation,
                },
            );
            self.emit(AgentEvent::Question {
                request_id: request_id.to_string(),
                prompt,
                options,
            })
            .await;
            self.send_update(Some(AgentSessionStatus::Asked), None, None)
                .await;
            return;
        }

        if subtype == "request_user_dialog" {
            let (prompt, options) = format_user_dialog_prompt(request);
            self.idle_deadline = None;
            self.pending_permissions.insert(
                request_id.to_string(),
                PendingPermission {
                    request_id: request_id.to_string(),
                    kind: PendingControlKind::UserDialog,
                },
            );
            self.emit(AgentEvent::Question {
                request_id: request_id.to_string(),
                prompt,
                options,
            })
            .await;
            self.send_update(Some(AgentSessionStatus::Asked), None, None)
                .await;
            return;
        }

        // Reject unsupported control requests so Claude never hangs waiting on us.
        let err_resp = json!({
            "type": "control_response",
            "response": {
                "subtype": "error",
                "request_id": request_id,
                "error": format!("Unsupported control request subtype: {subtype}"),
            }
        });
        let _ = self.write_json_line(&err_resp).await;
    }

    async fn handle_incoming_control_response(&mut self, value: &Value) {
        let Some(response) = value.get("response") else {
            return;
        };
        let req_id = response
            .get("request_id")
            .and_then(Value::as_str)
            .unwrap_or("");
        let pending = self.pending_control_requests.remove(req_id);
        let subtype = response
            .get("subtype")
            .and_then(Value::as_str)
            .unwrap_or("");

        if subtype != "success" {
            let err_msg = response
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("control request failed");
            match pending {
                Some(OutgoingControlKind::SetModel(model)) => {
                    self.emit(AgentEvent::Error {
                        message: format!("model \"{model}\" was not applied: {err_msg}"),
                    })
                    .await;
                }
                Some(OutgoingControlKind::ApplyFlagSettings(level)) => {
                    tracing::warn!(
                        session_id = %self.session_id,
                        effort = %level,
                        "apply_flag_settings control_request returned error: {err_msg}"
                    );
                }
                Some(OutgoingControlKind::Interrupt) => {
                    tracing::warn!(
                        session_id = %self.session_id,
                        "interrupt control_request returned error: {err_msg}"
                    );
                }
                None => {}
            }
        }
    }

    fn restore_pending_control_request(&mut self, value: &Value) {
        if value.get("type").and_then(Value::as_str) != Some("control_request") {
            return;
        }
        let Some(request_id) = value.get("request_id").and_then(Value::as_str) else {
            return;
        };
        if self.pending_permissions.contains_key(request_id) {
            return;
        }
        let Some(request) = value.get("request") else {
            return;
        };
        let subtype = request
            .get("subtype")
            .and_then(Value::as_str)
            .unwrap_or("");
        let kind = match subtype {
            "can_use_tool" => {
                let tool_name = request
                    .get("tool_name")
                    .and_then(Value::as_str)
                    .unwrap_or("Tool")
                    .to_string();
                let tool_use_id = request
                    .get("tool_use_id")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                let input = request
                    .get("input")
                    .filter(|v| v.is_object())
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                let ask_questions = if tool_name == "AskUserQuestion" {
                    format_ask_user_question_prompt(&input).2
                } else {
                    None
                };
                PendingControlKind::CanUseTool {
                    tool_name,
                    tool_use_id,
                    input,
                    ask_questions,
                }
            }
            "elicitation" => PendingControlKind::Elicitation,
            "request_user_dialog" => PendingControlKind::UserDialog,
            _ => return,
        };
        self.idle_deadline = None;
        self.pending_permissions.insert(
            request_id.to_string(),
            PendingPermission {
                request_id: request_id.to_string(),
                kind,
            },
        );
    }

    fn uses_bwrap(&self) -> bool {
        self.sandbox.as_ref().is_some_and(|s| s.use_bwrap)
    }

    fn build_relay_env(&self) -> Vec<(String, String)> {
        let mut env = Vec::new();
        env.push(("OFFDESK_BOT_SESSION_ID".to_string(), self.session_id.clone()));
        let is_read_only = crate::bwrap_sandbox::is_read_only_capability_profile(&self.env_vars);
        if !self.env_vars.contains_key("PATH") {
            if let Some(path) = crate::agent_launch::augmented_user_path() {
                env.push(("PATH".to_string(), path.to_string_lossy().into_owned()));
            }
        }
        for (k, v) in &self.env_vars {
            if is_read_only && crate::bwrap_sandbox::is_stripped_in_read_only_profile(k) {
                continue;
            }
            if k == "CLAUDECODE" || k == "CLAUDE_CODE_ENTRYPOINT" {
                continue;
            }
            env.push((k.clone(), v.clone()));
        }
        env
    }

    async fn spawn_child(&mut self) -> Result<(), String> {
        if let Some(daemon) = self.agent_daemon.clone() {
            if !self.uses_bwrap() {
                let mut argv = Vec::with_capacity(16);
                argv.push(self.binary.clone());
                argv.extend(self.build_claude_args());
                let linked_terminal_id = self
                    .env_vars
                    .get("OFFDESK_TERMINAL_ID")
                    .or_else(|| self.env_vars.get("OFFDESK_SESSION"))
                    .cloned();
                let spec = AgentSpawnSpec {
                    session_id: self.session_id.clone(),
                    agent_kind: "claude_stream_json".to_string(),
                    cwd: self.cwd.clone(),
                    argv,
                    env: self.build_relay_env(),
                    auto_run: self.auto_run,
                    acp_session_id: self.cli_session_id.clone(),
                    current_model_id: self.model_id.clone(),
                    linked_terminal_id,
                    last_hub_seq: self.seq,
                };
                let (handle, _snapshot, _reattached) = daemon.spawn_or_attach(spec, 0).await?;
                self.live = Some(LiveProcess {
                    transport: AgentTransport::Relayed(handle),
                });
                return Ok(());
            }
        }

        let mut cmd = self.build_command()?;
        let child = cmd
            .spawn()
            .map_err(|err| spawn_error_message(&self.binary, &self.cwd, &err))?;
        let transport = AgentTransport::from_direct_child(child)?;
        self.live = Some(LiveProcess { transport });
        Ok(())
    }

    fn build_claude_args(&self) -> Vec<String> {
        self.build_claude_args_for_uid(running_as_root())
    }

    fn build_claude_args_for_uid(&self, is_root_uid: bool) -> Vec<String> {
        let mut args = vec![
            "--print".to_string(),
            "--input-format".to_string(),
            "stream-json".to_string(),
            "--output-format".to_string(),
            "stream-json".to_string(),
            "--verbose".to_string(),
            "--include-partial-messages".to_string(),
        ];

        // Claude CLI refuses `--permission-mode bypassPermissions` when running as root;
        // fall back to `--permission-prompt-tool stdio` and auto-allow non-interactive tools
        // in `handle_incoming_control_request`.
        if self.auto_run && !is_root_uid {
            args.push("--permission-mode".to_string());
            args.push("bypassPermissions".to_string());
        } else {
            args.push("--permission-prompt-tool".to_string());
            args.push("stdio".to_string());
        }

        let is_resuming = self.cli_session_id.is_some();
        if let Some(ref sid) = self.cli_session_id {
            args.push("--resume".to_string());
            args.push(sid.clone());
        }

        if let Some(ref model) = self.model_id {
            let (base_model, effort) = split_model_and_effort(model);
            if !base_model.is_empty() {
                args.push("--model".to_string());
                args.push(base_model.to_string());
            }
            if let Some(level) = effort {
                args.push("--effort".to_string());
                args.push(level.to_string());
            }
        }

        if let Some(sys) = compose_system_prompt(
            &self.env_vars,
            self.system_prompt_extra.as_deref(),
            is_resuming,
        ) {
            args.push("--append-system-prompt".to_string());
            args.push(sys);
        }

        args
    }

    fn build_command(&self) -> Result<tokio::process::Command, String> {
        let claude_args = self.build_claude_args();

        if let Some(ref sandbox_cfg) = self.sandbox {
            if sandbox_cfg.use_bwrap {
                let host_home = dirs::home_dir()
                    .ok_or_else(|| "cannot determine host HOME directory for sandbox".to_string())?;
                let prepared =
                    crate::bwrap_sandbox::prepare_member_sandbox(sandbox_cfg, &host_home)?;
                let mut sandbox_args = claude_args;
                for ro_dir in &prepared.readonly_dirs {
                    if ro_dir.exists() {
                        sandbox_args.push("--add-dir".to_string());
                        sandbox_args.push(ro_dir.to_string_lossy().into_owned());
                    }
                }
                let mut extra_env = self.env_vars.clone();
                extra_env.insert(
                    "OFFDESK_BOT_SESSION_ID".to_string(),
                    self.session_id.clone(),
                );
                let mut cmd = crate::bwrap_sandbox::build_bwrap_command(
                    &prepared,
                    &self.binary,
                    &sandbox_args,
                    &extra_env,
                )?;
                cmd.stdin(Stdio::piped());
                configure_process_group(&mut cmd);
                return Ok(cmd);
            }
        }

        let mut cmd = crate::agent_launch::agent_command(&self.binary);
        cmd.current_dir(&self.cwd)
            .env_remove("CLAUDECODE")
            .env_remove("CLAUDE_CODE_ENTRYPOINT")
            .env("OFFDESK_BOT_SESSION_ID", &self.session_id)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        configure_process_group(&mut cmd);

        let is_read_only =
            crate::bwrap_sandbox::is_read_only_capability_profile(&self.env_vars);
        if is_read_only {
            cmd.env_remove("OFFDESK_SANDBOX_CUSTOMER_ID")
                .env_remove("OFFDESK_CUSTOMER_ACCESS_TOKEN");
        }
        if !self.env_vars.contains_key("PATH") {
            if let Some(path) = crate::agent_launch::augmented_user_path() {
                cmd.env("PATH", path);
            }
        }
        for (k, v) in &self.env_vars {
            if is_read_only && crate::bwrap_sandbox::is_stripped_in_read_only_profile(k) {
                continue;
            }
            cmd.env(k, v);
        }

        cmd.args(&claude_args);
        Ok(cmd)
    }

    async fn write_json_line(&mut self, value: &Value) -> Result<(), String> {
        let Some(live) = self.live.as_mut() else {
            return Err("claude process is not running".to_string());
        };
        let line = serde_json::to_vec(value).map_err(|e| e.to_string())?;
        live.transport.write_line(&line).await
    }

    async fn write_answer_json_line(
        &mut self,
        request_id: &str,
        value: &Value,
    ) -> Result<(), String> {
        let Some(live) = self.live.as_mut() else {
            return Err("claude process is not running".to_string());
        };
        let line = serde_json::to_vec(value).map_err(|e| e.to_string())?;
        if live.transport.is_relayed() {
            live.transport.write_answer_line(request_id, &line).await
        } else {
            live.transport.write_line(&line).await
        }
    }

    async fn checkpoint_daemon(&self) {
        if let Some(ref live) = self.live {
            if live.transport.is_relayed() {
                let _ = live
                    .transport
                    .checkpoint(
                        self.seq,
                        self.cli_session_id.as_deref(),
                        self.model_id.as_deref(),
                    )
                    .await;
            }
        }
    }

    async fn stop_live_process(&mut self, force_kill: bool) {
        self.idle_deadline = None;
        self.bg_tasks.clear_all();
        self.sync_background_work().await;
        self.pending_control_requests.clear();
        let Some(mut live) = self.live.take() else {
            return;
        };
        if !force_kill {
            if let AgentTransport::Direct(ref mut h) = live.transport {
                // Closing stdin signals a clean EOF to Claude Code before escalating to SIGKILL.
                h.close_stdin();
                let _ = tokio::time::timeout(Duration::from_secs(2), async {
                    while h.next_line().await.is_some() {}
                })
                .await;
            }
        }
        let _ = live.transport.kill().await;
    }

    fn arm_idle_timer(&mut self) {
        if self.active_turn
            || !self.pending_permissions.is_empty()
            || self.bg_tasks.has_active_work()
        {
            self.idle_deadline = None;
            return;
        }
        self.idle_deadline = Some(Instant::now() + self.idle_release_timeout);
    }

    fn next_request_id(&mut self) -> String {
        let id = self.next_control_req_id;
        self.next_control_req_id += 1;
        format!("req-{id}")
    }

    fn redact(&self, mut text: String) -> String {
        for (name, secret) in &self.env_vars {
            if crate::bwrap_sandbox::is_non_secret_sandbox_env(name.as_str()) {
                continue;
            }
            if secret.len() >= 8 && text.contains(secret.as_str()) {
                text = text.replace(secret.as_str(), &format!("[REDACTED:{name}]"));
            }
        }
        text
    }

    async fn emit(&mut self, event: AgentEvent) {
        let event = match event {
            AgentEvent::AgentMessageChunk { text } => AgentEvent::AgentMessageChunk {
                text: self.redact(text),
            },
            AgentEvent::ThoughtChunk { text } => AgentEvent::ThoughtChunk {
                text: self.redact(text),
            },
            AgentEvent::ToolCallUpdate {
                tool_call_id,
                status,
                content,
            } => AgentEvent::ToolCallUpdate {
                tool_call_id,
                status,
                content: content.map(|c| self.redact(c)),
            },
            AgentEvent::Question {
                request_id,
                prompt,
                options,
            } => AgentEvent::Question {
                request_id,
                prompt: self.redact(prompt),
                options,
            },
            AgentEvent::Error { message } => AgentEvent::Error {
                message: self.redact(message),
            },
            other => other,
        };
        self.seq += 1;
        let _ = self
            .outbound
            .send(MachineToHub::AgentSessionEvent {
                session_id: self.session_id.clone(),
                seq: self.seq,
                event,
            })
            .await;
        self.checkpoint_daemon().await;
    }

    async fn send_update(
        &self,
        status: Option<AgentSessionStatus>,
        acp_session_id: Option<String>,
        current_model_id: Option<String>,
    ) {
        let _ = self
            .outbound
            .send(MachineToHub::AgentSessionUpdate {
                session_id: self.session_id.clone(),
                status,
                title: None,
                acp_session_id,
                available_models: None,
                current_model_id,
            })
            .await;
        self.checkpoint_daemon().await;
    }
}

async fn next_live_line(live: &mut Option<LiveProcess>) -> Option<Result<String, String>> {
    match live.as_mut() {
        Some(proc) => proc.transport.next_line().await,
        None => std::future::pending().await,
    }
}

async fn sleep_optional(deadline: Option<Instant>) {
    match deadline {
        Some(d) => tokio::time::sleep_until(d).await,
        None => std::future::pending().await,
    }
}

fn running_as_root() -> bool {
    #[cfg(unix)]
    {
        unsafe { libc::geteuid() == 0 }
    }
    #[cfg(not(unix))]
    {
        false
    }
}

fn is_stale_resume_error(text: &str) -> bool {
    text.to_ascii_lowercase()
        .contains("no conversation found with session id")
}

fn result_has_stale_resume_error(value: &Value) -> bool {
    if let Some(res) = value.get("result").and_then(Value::as_str) {
        if is_stale_resume_error(res) {
            return true;
        }
    }
    if let Some(errors) = value.get("errors").and_then(Value::as_array) {
        for err in errors {
            if let Some(s) = err.as_str() {
                if is_stale_resume_error(s) {
                    return true;
                }
            } else if let Some(s) = err.get("message").and_then(Value::as_str) {
                if is_stale_resume_error(s) {
                    return true;
                }
            }
        }
    }
    false
}

fn extract_result_error_message(value: &Value) -> String {
    if let Some(res) = value
        .get("result")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return res.to_string();
    }
    if let Some(errors) = value.get("errors").and_then(Value::as_array) {
        let collected: Vec<String> = errors
            .iter()
            .filter_map(|item| {
                if let Some(s) = item.as_str() {
                    let t = s.trim();
                    (!t.is_empty()).then(|| t.to_string())
                } else if let Some(s) = item.get("message").and_then(Value::as_str) {
                    let t = s.trim();
                    (!t.is_empty()).then(|| t.to_string())
                } else {
                    None
                }
            })
            .collect();
        if !collected.is_empty() {
            return collected.join("\n");
        }
    }
    "Claude returned an error".to_string()
}

fn format_api_retry_error(status: u64, attempt: u64, detail: Option<&str>) -> String {
    let base = match status {
        403 => "Claude API returned HTTP 403 (forbidden)".to_string(),
        401 => format!(
            "Claude API authentication failed with repeated HTTP 401 (attempt {attempt})"
        ),
        other => format!("Claude API retry failed with HTTP {other} (attempt {attempt})"),
    };
    match detail {
        Some(d) => format!("{base}: {d}"),
        None => base,
    }
}

fn format_ask_user_question_prompt(
    input: &Value,
) -> (String, Vec<AgentQuestionOption>, Option<Vec<AskQuestionMeta>>) {
    let Some(raw_questions) = input.get("questions").and_then(Value::as_array) else {
        let prompt = format_permission_prompt("AskUserQuestion", input, None, None, None);
        return (prompt, Vec::new(), None);
    };

    let mut prompt_lines = Vec::new();
    let mut ui_options = Vec::new();
    let mut metas = Vec::new();
    let multi_q = raw_questions.len() > 1;

    for (qi, q) in raw_questions.iter().enumerate() {
        let q_text = q
            .get("question")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        if !q_text.is_empty() {
            if multi_q {
                prompt_lines.push(format!("{}. {q_text}", qi + 1));
            } else {
                prompt_lines.push(q_text.clone());
            }
        }

        let mut q_opts = Vec::new();
        if let Some(opts) = q.get("options").and_then(Value::as_array) {
            for (oi, opt) in opts.iter().enumerate() {
                let label = opt
                    .get("label")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("Option")
                    .to_string();
                let detail = opt
                    .get("description")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                let opt_id = if multi_q {
                    format!("q{qi}-opt-{oi}")
                } else {
                    format!("opt-{oi}")
                };
                q_opts.push((opt_id.clone(), label.clone()));
                ui_options.push(AgentQuestionOption {
                    id: opt_id,
                    label,
                    detail,
                });
            }
        }

        metas.push(AskQuestionMeta {
            question: q_text,
            options: q_opts,
        });
    }

    let prompt = if prompt_lines.is_empty() {
        "Claude is asking a question.".to_string()
    } else {
        prompt_lines.join("\n")
    };
    (prompt, ui_options, Some(metas))
}

fn format_elicitation_prompt(request: &Value) -> String {
    let server = request
        .get("mcp_server_name")
        .or_else(|| request.get("serverName"))
        .or_else(|| request.get("displayName"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("MCP server");
    let message = request
        .get("message")
        .or_else(|| request.get("description"))
        .or_else(|| request.get("title"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let url = request
        .get("url")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let mut prompt = match message {
        Some(m) => format!("{server}: {m}"),
        None => format!("{server} requests input"),
    };
    if let Some(u) = url {
        prompt.push('\n');
        prompt.push_str(u);
    }
    prompt
}

fn format_user_dialog_prompt(request: &Value) -> (String, Vec<AgentQuestionOption>) {
    let title = request
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let message = request
        .get("message")
        .or_else(|| request.get("description"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let prompt = match (title, message) {
        (Some(t), Some(m)) if t != m => format!("{t}\n{m}"),
        (Some(t), _) => t.to_string(),
        (None, Some(m)) => m.to_string(),
        (None, None) => "Claude requests user confirmation.".to_string(),
    };

    let options = if let Some(arr) = request.get("options").and_then(Value::as_array) {
        let parsed: Vec<AgentQuestionOption> = arr
            .iter()
            .enumerate()
            .filter_map(|(idx, item)| {
                if let Some(s) = item.as_str() {
                    let label = s.trim();
                    (!label.is_empty()).then(|| AgentQuestionOption {
                        id: format!("opt-{idx}"),
                        label: label.to_string(),
                        detail: None,
                    })
                } else {
                    let label = item
                        .get("label")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())?;
                    let id = item
                        .get("id")
                        .or_else(|| item.get("value"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("opt-{idx}"));
                    let detail = item
                        .get("description")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    Some(AgentQuestionOption {
                        id,
                        label: label.to_string(),
                        detail,
                    })
                }
            })
            .collect();
        if parsed.is_empty() {
            default_dialog_options()
        } else {
            parsed
        }
    } else {
        default_dialog_options()
    };

    (prompt, options)
}

fn default_dialog_options() -> Vec<AgentQuestionOption> {
    vec![
        AgentQuestionOption {
            id: "confirm".to_string(),
            label: "Confirm".to_string(),
            detail: None,
        },
        AgentQuestionOption {
            id: "cancel".to_string(),
            label: "Cancel".to_string(),
            detail: None,
        },
    ]
}

fn build_ask_user_question_response(
    request_id: &str,
    tool_use_id: Option<&str>,
    mut input: Value,
    ask_questions: Option<&[AskQuestionMeta]>,
    option_id: Option<&str>,
    text: Option<&str>,
) -> Value {
    let trimmed_text = text.map(str::trim).filter(|s| !s.is_empty());
    let trimmed_opt = option_id.map(str::trim).filter(|s| !s.is_empty());

    // Check if the caller matched one of the surfaced question options by id or label.
    let mut matched_opt: Option<(usize, String)> = None;
    if let (Some(oid), Some(questions)) = (trimmed_opt, ask_questions) {
        'outer: for (qi, q) in questions.iter().enumerate() {
            for (opt_id, label) in &q.options {
                if opt_id == oid || label == oid {
                    matched_opt = Some((qi, label.clone()));
                    break 'outer;
                }
            }
        }
    }

    // Explicit cancel/deny with no matching option and no custom text denies the tool call.
    if matched_opt.is_none() && trimmed_text.is_none() {
        if let Some(oid) = trimmed_opt {
            let lower = oid.to_ascii_lowercase();
            if lower == "deny" || lower == "cancel" || lower == "decline" {
                return build_can_use_tool_deny_response(
                    request_id,
                    tool_use_id,
                    "User dismissed this question.",
                );
            }
        }
    }

    let mut answers = serde_json::Map::new();
    // If custom text is already a JSON object mapping question text -> answer, preserve it.
    let parsed_json_answers = trimmed_text
        .and_then(|t| serde_json::from_str::<Value>(t).ok())
        .and_then(|v| match v {
            Value::Object(map) => Some(map),
            _ => None,
        });

    if let Some(map) = parsed_json_answers {
        answers = map;
    } else if let Some(questions) = ask_questions {
        if let Some((qi, label)) = matched_opt {
            if let Some(q) = questions.get(qi) {
                if !q.question.is_empty() {
                    answers.insert(q.question.clone(), json!(label));
                }
            }
        } else if let Some(answer_text) = trimmed_text.or(trimmed_opt) {
            if let Some(q) = questions.first() {
                if !q.question.is_empty() {
                    answers.insert(q.question.clone(), json!(answer_text));
                }
            }
        }
    } else if let Some(answer_text) = trimmed_text.or(trimmed_opt) {
        answers.insert("answer".to_string(), json!(answer_text));
    }

    if let Some(obj) = input.as_object_mut() {
        obj.insert("answers".to_string(), Value::Object(answers));
    } else {
        input = json!({ "answers": Value::Object(answers) });
    }

    build_can_use_tool_allow_response(request_id, tool_use_id, input)
}

fn build_answer_control_response(
    pending: PendingPermission,
    option_id: Option<&str>,
    text: Option<&str>,
) -> Value {
    match pending.kind {
        PendingControlKind::CanUseTool {
            tool_name,
            tool_use_id,
            input,
            ask_questions,
        } => {
            if tool_name == "AskUserQuestion" {
                return build_ask_user_question_response(
                    &pending.request_id,
                    tool_use_id.as_deref(),
                    input,
                    ask_questions.as_deref(),
                    option_id,
                    text,
                );
            }
            let is_allow = option_id
                .map(|opt| {
                    let lower = opt.to_ascii_lowercase();
                    lower == "allow" || lower.starts_with("allow") || lower == "approve"
                })
                .unwrap_or(false);
            if is_allow {
                build_can_use_tool_allow_response(
                    &pending.request_id,
                    tool_use_id.as_deref(),
                    input,
                )
            } else {
                let reason = text
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("User denied this action.");
                build_can_use_tool_deny_response(
                    &pending.request_id,
                    tool_use_id.as_deref(),
                    reason,
                )
            }
        }
        PendingControlKind::Elicitation => {
            let trimmed_text = text.map(str::trim).filter(|s| !s.is_empty());
            let lower_opt = option_id.map(|s| s.trim().to_ascii_lowercase());
            let inner = match lower_opt.as_deref() {
                Some("cancel") => json!({ "action": "cancel" }),
                Some("decline" | "deny" | "reject") => json!({ "action": "decline" }),
                Some("accept" | "allow" | "confirm") => {
                    let content = match trimmed_text {
                        Some(t) => serde_json::from_str::<Value>(t)
                            .ok()
                            .filter(Value::is_object)
                            .unwrap_or_else(|| json!({ "value": t })),
                        None => json!({}),
                    };
                    json!({ "action": "accept", "content": content })
                }
                _ if trimmed_text.is_some() => {
                    let t = trimmed_text.unwrap();
                    let content = serde_json::from_str::<Value>(t)
                        .ok()
                        .filter(Value::is_object)
                        .unwrap_or_else(|| json!({ "value": t }));
                    json!({ "action": "accept", "content": content })
                }
                _ => json!({ "action": "decline" }),
            };
            json!({
                "type": "control_response",
                "response": {
                    "subtype": "success",
                    "request_id": pending.request_id,
                    "response": inner,
                }
            })
        }
        PendingControlKind::UserDialog => {
            let trimmed_text = text.map(str::trim).filter(|s| !s.is_empty());
            let trimmed_opt = option_id.map(str::trim).filter(|s| !s.is_empty());
            let lower_opt = trimmed_opt.map(|s| s.to_ascii_lowercase());
            let inner = if matches!(lower_opt.as_deref(), Some("cancel" | "deny" | "decline")) {
                json!({ "behavior": "cancelled" })
            } else {
                let mut obj = serde_json::Map::new();
                obj.insert("behavior".to_string(), json!("confirmed"));
                if let Some(oid) = trimmed_opt {
                    obj.insert("option_id".to_string(), json!(oid));
                }
                if let Some(t) = trimmed_text {
                    obj.insert("text".to_string(), json!(t));
                }
                Value::Object(obj)
            };
            json!({
                "type": "control_response",
                "response": {
                    "subtype": "success",
                    "request_id": pending.request_id,
                    "response": inner,
                }
            })
        }
    }
}

fn build_cancel_control_response(pending: &PendingPermission, message: &str) -> Value {
    match &pending.kind {
        PendingControlKind::CanUseTool { tool_use_id, .. } => {
            build_can_use_tool_deny_response(&pending.request_id, tool_use_id.as_deref(), message)
        }
        PendingControlKind::Elicitation => json!({
            "type": "control_response",
            "response": {
                "subtype": "success",
                "request_id": pending.request_id,
                "response": { "action": "cancel" },
            }
        }),
        PendingControlKind::UserDialog => json!({
            "type": "control_response",
            "response": {
                "subtype": "success",
                "request_id": pending.request_id,
                "response": { "behavior": "cancelled" },
            }
        }),
    }
}

fn compose_system_prompt(
    env_vars: &HashMap<String, String>,
    system_prompt_extra: Option<&str>,
    is_resuming: bool,
) -> Option<String> {
    let extra = system_prompt_extra
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if is_resuming {
        return extra.map(str::to_string);
    }

    let mut sys = String::from(DEFAULT_BOT_SYSTEM_PROMPT);
    let mut secret_keys: Vec<&str> = env_vars
        .keys()
        .map(String::as_str)
        .filter(|k| !crate::bwrap_sandbox::is_non_secret_sandbox_env(k))
        .collect();
    if !secret_keys.is_empty() {
        secret_keys.sort_unstable();
        sys.push_str(&format!(
            " Scoped Vault credentials are pre-injected in your environment as: {}. \
             Use them via `$VAR` without printing raw secret values.",
            secret_keys.join(", ")
        ));
    }
    if let Some(extra) = extra {
        sys.push_str("\n\n");
        sys.push_str(extra);
    }
    Some(sys)
}

fn split_model_and_effort(raw: &str) -> (&str, Option<&str>) {
    match raw.split_once("::") {
        Some((model, effort)) => {
            let effort = effort.trim();
            (model.trim(), (!effort.is_empty()).then_some(effort))
        }
        None => (raw.trim(), None),
    }
}

fn compose_turn_prompt(text: &str, system_prompt_delta: Option<&str>) -> String {
    match system_prompt_delta.map(str::trim).filter(|s| !s.is_empty()) {
        Some(delta) => format!("{delta}\n\n{text}"),
        None => text.to_string(),
    }
}

fn build_can_use_tool_allow_response(
    request_id: &str,
    tool_use_id: Option<&str>,
    updated_input: Value,
) -> Value {
    let mut inner = serde_json::Map::new();
    inner.insert("behavior".to_string(), json!("allow"));
    inner.insert("updatedInput".to_string(), updated_input);
    if let Some(tid) = tool_use_id {
        if !tid.is_empty() {
            inner.insert("toolUseID".to_string(), json!(tid));
        }
    }
    json!({
        "type": "control_response",
        "response": {
            "subtype": "success",
            "request_id": request_id,
            "response": Value::Object(inner),
        }
    })
}

fn build_can_use_tool_deny_response(
    request_id: &str,
    tool_use_id: Option<&str>,
    message: &str,
) -> Value {
    let mut inner = serde_json::Map::new();
    inner.insert("behavior".to_string(), json!("deny"));
    inner.insert("message".to_string(), json!(message));
    if let Some(tid) = tool_use_id {
        if !tid.is_empty() {
            inner.insert("toolUseID".to_string(), json!(tid));
        }
    }
    json!({
        "type": "control_response",
        "response": {
            "subtype": "success",
            "request_id": request_id,
            "response": Value::Object(inner),
        }
    })
}

fn format_permission_prompt(
    tool_name: &str,
    input: &Value,
    title: Option<&str>,
    description: Option<&str>,
    decision_reason: Option<&str>,
) -> String {
    let detail = title
        .or(description)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            for key in ["command", "file_path", "path", "pattern", "url", "query"] {
                if let Some(val) = input.get(key).and_then(Value::as_str) {
                    let clean = val.trim();
                    if !clean.is_empty() {
                        return Some(truncate_cap(clean, PERMISSION_INPUT_SUMMARY_CAP));
                    }
                }
            }
            if input.as_object().is_some_and(|m| !m.is_empty()) {
                serde_json::to_string(input)
                    .ok()
                    .map(|s| truncate_cap(&s, PERMISSION_INPUT_SUMMARY_CAP))
            } else {
                None
            }
        });

    let mut prompt = match detail {
        Some(d) => format!("Allow {tool_name}: {d}"),
        None => format!("Allow tool {tool_name}?"),
    };
    if let Some(reason) = decision_reason.map(str::trim).filter(|s| !s.is_empty()) {
        prompt.push('\n');
        prompt.push_str(reason);
    }
    prompt
}

fn truncate_cap(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let mut end = max;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &s[..end])
}

fn extract_tool_result_text(content: Option<&Value>) -> Option<String> {
    let val = content?;
    if let Some(s) = val.as_str() {
        return Some(s.to_string());
    }
    if let Some(arr) = val.as_array() {
        let joined: Vec<&str> = arr
            .iter()
            .filter_map(|item| item.get("text").and_then(Value::as_str))
            .collect();
        if !joined.is_empty() {
            return Some(joined.join("\n"));
        }
    }
    None
}

/// Translate one non-control Claude Code `stream-json` stdout frame into
/// normalized `AgentEvent`s while deduplicating partial deltas vs final
/// `assistant` frames.
fn parse_claude_stream_events(
    value: &Value,
    state: &mut TurnParseState,
    cancelling: bool,
) -> Vec<AgentEvent> {
    let mut events = Vec::new();
    let kind = value.get("type").and_then(Value::as_str).unwrap_or("");

    match kind {
        "stream_event" => {
            let Some(ev) = value.get("event") else {
                return events;
            };
            let ev_type = ev.get("type").and_then(Value::as_str).unwrap_or("");
            match ev_type {
                "content_block_start" => {
                    if let Some(block) = ev.get("content_block") {
                        if block.get("type").and_then(Value::as_str) == Some("tool_use") {
                            let id = block
                                .get("id")
                                .and_then(Value::as_str)
                                .unwrap_or("tool")
                                .to_string();
                            let name = block
                                .get("name")
                                .and_then(Value::as_str)
                                .unwrap_or("Tool")
                                .to_string();
                            state.streamed_tool_ids.insert(id.clone());
                            events.push(AgentEvent::ToolCall {
                                tool_call_id: id,
                                title: name,
                                kind: Some("tool".to_string()),
                                status: "running".to_string(),
                            });
                        }
                    }
                }
                "content_block_delta" => {
                    if let Some(delta) = ev.get("delta") {
                        match delta.get("type").and_then(Value::as_str) {
                            Some("text_delta") => {
                                if let Some(text) = delta.get("text").and_then(Value::as_str) {
                                    if !text.is_empty() {
                                        state.saw_stream_text = true;
                                        events.push(AgentEvent::AgentMessageChunk {
                                            text: text.to_string(),
                                        });
                                    }
                                }
                            }
                            Some("thinking_delta") => {
                                if let Some(text) = delta.get("thinking").and_then(Value::as_str) {
                                    if !text.is_empty() {
                                        state.saw_stream_thinking = true;
                                        events.push(AgentEvent::ThoughtChunk {
                                            text: text.to_string(),
                                        });
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                }
                _ => {}
            }
        }
        "assistant" => {
            let mut assistant_text_parts: Vec<&str> = Vec::new();
            if let Some(blocks) = value
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(Value::as_array)
            {
                for block in blocks {
                    match block.get("type").and_then(Value::as_str) {
                        Some("text") => {
                            if let Some(text) = block.get("text").and_then(Value::as_str) {
                                if !text.is_empty() {
                                    assistant_text_parts.push(text);
                                    if !state.saw_stream_text {
                                        events.push(AgentEvent::AgentMessageChunk {
                                            text: text.to_string(),
                                        });
                                    }
                                }
                            }
                        }
                        Some("thinking") if !state.saw_stream_thinking => {
                            if let Some(text) = block.get("thinking").and_then(Value::as_str) {
                                if !text.is_empty() {
                                    events.push(AgentEvent::ThoughtChunk {
                                        text: text.to_string(),
                                    });
                                }
                            }
                        }
                        Some("tool_use") => {
                            let id = block
                                .get("id")
                                .and_then(Value::as_str)
                                .unwrap_or("tool")
                                .to_string();
                            if !state.streamed_tool_ids.contains(&id) {
                                let name = block
                                    .get("name")
                                    .and_then(Value::as_str)
                                    .unwrap_or("Tool")
                                    .to_string();
                                events.push(AgentEvent::ToolCall {
                                    tool_call_id: id,
                                    title: name,
                                    kind: Some("tool".to_string()),
                                    status: "running".to_string(),
                                });
                            }
                        }
                        _ => {}
                    }
                }
            }
            if let Some(err_code) = value
                .get("error")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let detail = assistant_text_parts.join("\n");
                let message = if detail.trim().is_empty() {
                    err_code.to_string()
                } else {
                    format!("{err_code}: {}", detail.trim())
                };
                events.push(AgentEvent::Error { message });
            }
            // Reset per-assistant-message deduplication flags so a second
            // assistant message after a tool_result falls back cleanly.
            state.saw_stream_text = false;
            state.saw_stream_thinking = false;
            state.streamed_tool_ids.clear();
        }
        "user" => {
            if let Some(blocks) = value
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(Value::as_array)
            {
                for block in blocks {
                    if block.get("type").and_then(Value::as_str) == Some("tool_result") {
                        let tool_call_id = block
                            .get("tool_use_id")
                            .and_then(Value::as_str)
                            .unwrap_or("tool")
                            .to_string();
                        let is_error = block
                            .get("is_error")
                            .and_then(Value::as_bool)
                            .unwrap_or(false);
                        let content = extract_tool_result_text(block.get("content"))
                            .map(|s| truncate_cap(&s, TOOL_CONTENT_CAP));
                        events.push(AgentEvent::ToolCallUpdate {
                            tool_call_id,
                            status: Some(if is_error { "error" } else { "completed" }.to_string()),
                            content,
                        });
                    }
                }
            }
        }
        "result" => {
            let is_error = value
                .get("is_error")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let terminal_reason = value.get("terminal_reason").and_then(Value::as_str);
            let aborted_reason =
                matches!(terminal_reason, Some("aborted_streaming" | "aborted_tools"));
            if is_error && !cancelling && !aborted_reason {
                let message = extract_result_error_message(value);
                events.push(AgentEvent::Error { message });
            }
            let stop_reason = value
                .get("stop_reason")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| {
                    if cancelling || aborted_reason {
                        "cancelled".to_string()
                    } else if is_error {
                        "error".to_string()
                    } else {
                        "end_turn".to_string()
                    }
                });
            events.push(AgentEvent::TurnEnded { stop_reason });
        }
        _ => {}
    }

    events
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// Executable Python 3 mock `claude` CLI speaking Claude Code's bidirectional
    /// `stream-json` protocol on stdin/stdout and logging every spawn, PID, argv,
    /// stdin frame, and exit to `$MOCK_CLAUDE_LOG`.
    const MOCK_CLAUDE_SCRIPT: &str = r#"#!/usr/bin/env python3
import json
import os
import signal
import subprocess
import sys

log_path = os.environ["MOCK_CLAUDE_LOG"]
pid = os.getpid()
session_id = "claude-sess-42"
resumed_sid = None
for i, arg in enumerate(sys.argv):
    if arg == "--resume" and i + 1 < len(sys.argv):
        session_id = sys.argv[i + 1]
        resumed_sid = sys.argv[i + 1]

def log(entry):
    entry["pid"] = pid
    with open(log_path, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\n")

def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

log({"event": "spawn", "argv": sys.argv[1:]})

if os.environ.get("MOCK_CLAUDE_IGNORE_INTERRUPT") == "1":
    signal.signal(signal.SIGINT, signal.SIG_IGN)

inited = False
pending_turn = None
pending_perms = {}
model = "claude-sonnet-4-6"
effort = None
for i, arg in enumerate(sys.argv):
    if arg == "--model" and i + 1 < len(sys.argv):
        model = sys.argv[i + 1]
    if arg == "--effort" and i + 1 < len(sys.argv):
        effort = sys.argv[i + 1]

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    frame = json.loads(line)
    log({"event": "stdin", "frame": frame})
    ftype = frame.get("type")

    if ftype == "control_request":
        req_id = frame["request_id"]
        req = frame["request"]
        subtype = req.get("subtype")
        if subtype == "set_model":
            model = req.get("model", model)
            emit({
                "type": "control_response",
                "response": {
                    "subtype": "success",
                    "request_id": req_id,
                    "response": {"model": model},
                },
            })
        elif subtype == "apply_flag_settings":
            settings = req.get("settings", {})
            if "effortLevel" in settings:
                effort = settings["effortLevel"]
            emit({
                "type": "control_response",
                "response": {
                    "subtype": "success",
                    "request_id": req_id,
                    "response": {"settings": settings},
                },
            })
        elif subtype == "interrupt":
            if os.environ.get("MOCK_CLAUDE_IGNORE_INTERRUPT") == "1":
                continue
            emit({
                "type": "control_response",
                "response": {
                    "subtype": "success",
                    "request_id": req_id,
                    "response": {},
                },
            })
            if pending_turn is not None:
                pending_turn = None
                pending_perms.clear()
                emit({
                    "type": "result",
                    "session_id": session_id,
                    "is_error": False,
                    "stop_reason": "cancelled",
                    "result": "",
                })
        continue

    if ftype == "control_response":
        resp = frame.get("response", {})
        rid = resp.get("request_id")
        if rid in pending_perms:
            meta = pending_perms.pop(rid)
            inner = resp.get("response", {})
            kind = meta.get("kind", "can_use_tool")
            if kind == "ask_user_question":
                answers = inner.get("updatedInput", {}).get("answers", {})
                questions = inner.get("updatedInput", {}).get("questions", [])
                emit({
                    "type": "stream_event",
                    "session_id": session_id,
                    "event": {
                        "type": "content_block_delta",
                        "index": 0,
                        "delta": {
                            "type": "text_delta",
                            "text": f"answered:{json.dumps(answers, sort_keys=True)}:qlen={len(questions)}",
                        },
                    },
                })
                emit({
                    "type": "result",
                    "session_id": session_id,
                    "is_error": False,
                    "stop_reason": "end_turn",
                    "result": "",
                })
                pending_turn = None
            elif kind == "concurrent":
                behavior = inner.get("behavior", "deny")
                emit({
                    "type": "user",
                    "session_id": session_id,
                    "message": {
                        "role": "user",
                        "content": [{
                            "type": "tool_result",
                            "tool_use_id": meta["tool_use_id"],
                            "is_error": behavior != "allow",
                            "content": f"{rid}:{behavior}",
                        }],
                    },
                })
                if not pending_perms and pending_turn == "concurrent_permissions":
                    emit({
                        "type": "stream_event",
                        "session_id": session_id,
                        "event": {
                            "type": "content_block_delta",
                            "index": 0,
                            "delta": {"type": "text_delta", "text": "all-concurrent-done"},
                        },
                    })
                    emit({
                        "type": "result",
                        "session_id": session_id,
                        "is_error": False,
                        "stop_reason": "end_turn",
                        "result": "all-concurrent-done",
                    })
                    pending_turn = None
            elif kind in ("elicitation", "request_user_dialog"):
                emit({
                    "type": "stream_event",
                    "session_id": session_id,
                    "event": {
                        "type": "content_block_delta",
                        "index": 0,
                        "delta": {"type": "text_delta", "text": f"{kind}:{json.dumps(inner, sort_keys=True)}"},
                    },
                })
                emit({
                    "type": "result",
                    "session_id": session_id,
                    "is_error": False,
                    "stop_reason": "end_turn",
                    "result": "",
                })
                pending_turn = None
            else:
                behavior = inner.get("behavior", "deny")
                emit({
                    "type": "user",
                    "session_id": session_id,
                    "message": {
                        "role": "user",
                        "content": [{
                            "type": "tool_result",
                            "tool_use_id": "toolu_perm_1",
                            "is_error": behavior != "allow",
                            "content": f"perm:{behavior}:{inner.get('message', '')}",
                        }],
                    },
                })
                emit({
                    "type": "stream_event",
                    "session_id": session_id,
                    "event": {
                        "type": "content_block_delta",
                        "index": 0,
                        "delta": {"type": "text_delta", "text": f"after-{behavior}"},
                    },
                })
                emit({
                    "type": "result",
                    "session_id": session_id,
                    "is_error": False,
                    "stop_reason": "end_turn",
                    "result": f"after-{behavior}",
                })
                pending_turn = None
        continue

    if ftype == "user":
        text = frame.get("message", {}).get("content", "")
        priority = frame.get("priority")

        # Simulate stale --resume failure on first spawn when requested.
        stale_mode = os.environ.get("MOCK_CLAUDE_STALE_MODE")
        if resumed_sid == "stale-sid-999" and stale_mode == "stderr":
            sys.stderr.write("Error: No conversation found with session ID: stale-sid-999\n")
            sys.stderr.flush()
            sys.exit(1)
        if resumed_sid == "stale-sid-999" and stale_mode == "result":
            emit({
                "type": "result",
                "session_id": resumed_sid,
                "is_error": True,
                "errors": ["No conversation found with session ID: stale-sid-999"],
                "result": "",
            })
            continue

        # Handle mid-turn native steer arriving while a turn is open.
        if pending_turn in ("steer_slow_turn", "compacting_turn") and priority is not None:
            emit({
                "type": "result",
                "session_id": session_id,
                "is_error": True,
                "terminal_reason": "aborted_streaming",
                "result": "",
            })
            emit({
                "type": "stream_event",
                "session_id": session_id,
                "event": {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {"type": "text_delta", "text": f"steered[{priority}]: {text}"},
                },
            })
            emit({
                "type": "result",
                "session_id": session_id,
                "is_error": False,
                "stop_reason": "end_turn",
                "result": f"steered[{priority}]: {text}",
            })
            pending_turn = None
            continue

        if not inited:
            inited = True
            emit({
                "type": "system",
                "subtype": "init",
                "session_id": session_id,
                "model": model,
            })

        if text == "slow_turn":
            pending_turn = text
            emit({
                "type": "stream_event",
                "session_id": session_id,
                "event": {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {"type": "text_delta", "text": "working..."},
                },
            })
            continue

        if text == "steer_slow_turn":
            pending_turn = text
            emit({
                "type": "stream_event",
                "session_id": session_id,
                "event": {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {"type": "text_delta", "text": "initial-part"},
                },
            })
            continue

        if text == "compacting_turn":
            pending_turn = text
            emit({
                "type": "system",
                "subtype": "status",
                "status": "compacting",
                "session_id": session_id,
            })
            emit({
                "type": "stream_event",
                "session_id": session_id,
                "event": {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {"type": "text_delta", "text": "compacting-now"},
                },
            })
            continue

        if text == "grandchild_holds_stderr":
            # Spawn a grandchild that keeps stderr open past the 2s drain timeout, then exit immediately.
            subprocess.Popen(
                [sys.executable, "-c", "import time; time.sleep(8)"],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=sys.stderr,
            )
            sys.stderr.write("grandchild-stderr-marker: child crashed\n")
            sys.stderr.flush()
            sys.exit(1)

        if text == "needs_permission":
            pending_turn = text
            pending_perms["perm-req-1"] = {"kind": "can_use_tool", "tool_use_id": "toolu_perm_1"}
            emit({
                "type": "stream_event",
                "session_id": session_id,
                "event": {
                    "type": "content_block_start",
                    "index": 0,
                    "content_block": {"type": "tool_use", "id": "toolu_perm_1", "name": "Bash"},
                },
            })
            emit({
                "type": "control_request",
                "request_id": "perm-req-1",
                "request": {
                    "subtype": "can_use_tool",
                    "tool_name": "Bash",
                    "tool_use_id": "toolu_perm_1",
                    "input": {"command": "echo hello"},
                    "decision_reason": "Shell execution requires approval",
                },
            })
            continue

        if text == "ask_user_question":
            pending_turn = text
            pending_perms["ask-req-1"] = {"kind": "ask_user_question", "tool_use_id": "toolu_ask_1"}
            emit({
                "type": "control_request",
                "request_id": "ask-req-1",
                "request": {
                    "subtype": "can_use_tool",
                    "tool_name": "AskUserQuestion",
                    "tool_use_id": "toolu_ask_1",
                    "input": {
                        "questions": [{
                            "question": "Which database should we use?",
                            "header": "Database",
                            "options": [
                                {"label": "PostgreSQL", "description": "Relational SQL"},
                                {"label": "SQLite", "description": "Embedded file DB"},
                            ],
                        }],
                    },
                },
            })
            continue

        if text == "concurrent_permissions":
            pending_turn = text
            pending_perms["perm-a"] = {"kind": "concurrent", "tool_use_id": "toolu_a"}
            pending_perms["perm-b"] = {"kind": "concurrent", "tool_use_id": "toolu_b"}
            emit({
                "type": "control_request",
                "request_id": "perm-a",
                "request": {
                    "subtype": "can_use_tool",
                    "tool_name": "Bash",
                    "tool_use_id": "toolu_a",
                    "input": {"command": "echo A"},
                },
            })
            emit({
                "type": "control_request",
                "request_id": "perm-b",
                "request": {
                    "subtype": "can_use_tool",
                    "tool_name": "Bash",
                    "tool_use_id": "toolu_b",
                    "input": {"command": "echo B"},
                },
            })
            continue

        if text == "elicitation_turn":
            pending_turn = text
            pending_perms["elicit-1"] = {"kind": "elicitation"}
            emit({
                "type": "control_request",
                "request_id": "elicit-1",
                "request": {
                    "subtype": "elicitation",
                    "mcp_server_name": "docs-mcp",
                    "message": "Confirm read access",
                    "mode": "form",
                },
            })
            continue

        if text == "dialog_turn":
            pending_turn = text
            pending_perms["dlg-1"] = {"kind": "request_user_dialog"}
            emit({
                "type": "control_request",
                "request_id": "dlg-1",
                "request": {
                    "subtype": "request_user_dialog",
                    "title": "Confirm deployment",
                    "message": "Proceed with staging rollout?",
                },
            })
            continue

        # Standard turn: emit thinking + tool_use + tool_result + partial text deltas + duplicate assistant + result
        emit({
            "type": "stream_event",
            "session_id": session_id,
            "event": {
                "type": "content_block_delta",
                "index": 0,
                "delta": {"type": "thinking_delta", "thinking": f"thinking:{text}"},
            },
        })
        emit({
            "type": "stream_event",
            "session_id": session_id,
            "event": {
                "type": "content_block_start",
                "index": 1,
                "content_block": {"type": "tool_use", "id": "toolu_1", "name": "Read"},
            },
        })
        emit({
            "type": "stream_event",
            "session_id": session_id,
            "event": {
                "type": "content_block_delta",
                "index": 2,
                "delta": {"type": "text_delta", "text": f"reply[{model}]: "},
            },
        })
        emit({
            "type": "stream_event",
            "session_id": session_id,
            "event": {
                "type": "content_block_delta",
                "index": 2,
                "delta": {"type": "text_delta", "text": text},
            },
        })
        # Complete assistant frame should NOT duplicate streamed text or streamed tool_use
        emit({
            "type": "assistant",
            "session_id": session_id,
            "message": {
                "content": [
                    {"type": "thinking", "thinking": f"thinking:{text}"},
                    {"type": "tool_use", "id": "toolu_1", "name": "Read"},
                    {"type": "text", "text": f"reply[{model}]: {text}"},
                ]
            },
        })
        emit({
            "type": "user",
            "session_id": session_id,
            "message": {
                "role": "user",
                "content": [{
                    "type": "tool_result",
                    "tool_use_id": "toolu_1",
                    "is_error": False,
                    "content": "file contents",
                }],
            },
        })
        emit({
            "type": "result",
            "session_id": session_id,
            "is_error": False,
            "stop_reason": "end_turn",
            "result": f"reply[{model}]: {text}",
            "usage": {"input_tokens": 10, "output_tokens": 5},
        })

log({"event": "eof_exit"})
"#;

    struct MockClaudeEnv {
        dir: PathBuf,
        binary: String,
        log_path: PathBuf,
    }

    impl MockClaudeEnv {
        fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "offdesk-claude-stream-json-{tag}-{}",
                uuid::Uuid::new_v4()
            ));
            std::fs::create_dir_all(&dir).unwrap();
            let bin_path = dir.join("mock-claude");
            std::fs::write(&bin_path, MOCK_CLAUDE_SCRIPT).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mut perms = std::fs::metadata(&bin_path).unwrap().permissions();
                perms.set_mode(0o755);
                std::fs::set_permissions(&bin_path, perms).unwrap();
            }
            let log_path = dir.join("mock.jsonl");
            Self {
                dir,
                binary: bin_path.to_string_lossy().into_owned(),
                log_path,
            }
        }

        fn env_vars(&self) -> HashMap<String, String> {
            HashMap::from([(
                "MOCK_CLAUDE_LOG".to_string(),
                self.log_path.to_string_lossy().into_owned(),
            )])
        }

        fn read_log(&self) -> Vec<Value> {
            let Ok(text) = std::fs::read_to_string(&self.log_path) else {
                return Vec::new();
            };
            text.lines()
                .filter(|l| !l.trim().is_empty())
                .map(|l| serde_json::from_str(l).unwrap())
                .collect()
        }
    }

    impl Drop for MockClaudeEnv {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    async fn collect_until(
        rx: &mut mpsc::Receiver<MachineToHub>,
        mut pred: impl FnMut(&MachineToHub) -> bool,
    ) -> Vec<MachineToHub> {
        let mut out = Vec::new();
        let deadline = tokio::time::sleep(Duration::from_secs(10));
        tokio::pin!(deadline);
        loop {
            tokio::select! {
                msg = rx.recv() => {
                    let msg = msg.expect("outbound channel closed before predicate matched");
                    let done = pred(&msg);
                    out.push(msg);
                    if done {
                        return out;
                    }
                }
                () = &mut deadline => {
                    panic!("timed out waiting for outbound message; collected so far: {out:?}");
                }
            }
        }
    }

    async fn collect_turn(rx: &mut mpsc::Receiver<MachineToHub>) -> Vec<MachineToHub> {
        let mut saw_turn_end = false;
        collect_until(rx, |msg| {
            if matches!(
                msg,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::TurnEnded { .. },
                    ..
                }
            ) {
                saw_turn_end = true;
            }
            saw_turn_end
                && matches!(
                    msg,
                    MachineToHub::AgentSessionUpdate {
                        status: Some(AgentSessionStatus::Idle),
                        ..
                    }
                )
        })
        .await
    }

    fn events_of(msgs: &[MachineToHub]) -> Vec<&AgentEvent> {
        msgs.iter()
            .filter_map(|m| match m {
                MachineToHub::AgentSessionEvent { event, .. } => Some(event),
                _ => None,
            })
            .collect()
    }

    #[tokio::test]
    async fn multi_turn_reuses_same_warm_process_pid() {
        let mock = MockClaudeEnv::new("multi-turn");
        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-multi".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            mock.env_vars(),
            Some("Extra instructions".to_string()),
            None,
            Duration::from_secs(60),
            Duration::from_secs(2),
            tx,
        );

        // Initial Idle status
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        // Turn 1
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "first prompt".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let turn1 = collect_turn(&mut rx).await;

        // Verify session_id was captured and reported
        assert!(turn1.iter().any(|m| matches!(
            m,
            MachineToHub::AgentSessionUpdate {
                acp_session_id: Some(sid),
                ..
            } if sid == "claude-sess-42"
        )));

        // Verify partial deltas were emitted WITHOUT duplication from `assistant` frame
        let t1_events = events_of(&turn1);
        let text_chunks: String = t1_events
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(text_chunks, "reply[claude-sonnet-4-6]: first prompt");
        let tool_calls: Vec<_> = t1_events
            .iter()
            .filter(|e| matches!(e, AgentEvent::ToolCall { .. }))
            .collect();
        assert_eq!(tool_calls.len(), 1, "tool_use must not be duplicated");
        assert!(t1_events.iter().any(|e| matches!(
            e,
            AgentEvent::ThoughtChunk { text } if text == "thinking:first prompt"
        )));
        assert!(t1_events.iter().any(|e| matches!(
            e,
            AgentEvent::ToolCallUpdate {
                tool_call_id,
                status: Some(status),
                content: Some(content),
            } if tool_call_id == "toolu_1" && status == "completed" && content == "file contents"
        )));

        // Turn 2 on the SAME warm process
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "second prompt".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let turn2 = collect_turn(&mut rx).await;
        let t2_text: String = events_of(&turn2)
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(t2_text, "reply[claude-sonnet-4-6]: second prompt");

        // Kill and verify clean shutdown
        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
        assert!(handle.ended.load(Ordering::Acquire));

        let logs = mock.read_log();
        let spawns: Vec<_> = logs.iter().filter(|e| e["event"] == "spawn").collect();
        assert_eq!(spawns.len(), 1, "must spawn only ONE warm child across 2 turns");
        let spawn_pid = spawns[0]["pid"].as_i64().unwrap();

        let user_frames: Vec<_> = logs
            .iter()
            .filter(|e| e["event"] == "stdin" && e["frame"]["type"] == "user")
            .collect();
        assert_eq!(user_frames.len(), 2);
        assert_eq!(user_frames[0]["pid"].as_i64().unwrap(), spawn_pid);
        assert_eq!(user_frames[1]["pid"].as_i64().unwrap(), spawn_pid);
        assert_eq!(
            user_frames[1]["frame"]["session_id"].as_str(),
            Some("claude-sess-42")
        );
    }

    #[tokio::test]
    async fn set_model_sends_control_request_without_restarting_child() {
        let mock = MockClaudeEnv::new("set-model");
        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-model".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            mock.env_vars(),
            None,
            None,
            Duration::from_secs(60),
            Duration::from_secs(2),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        // Warm the child with turn 1
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "turn1".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_turn(&mut rx).await;

        // Switch model without restarting child
        handle
            .cmd_tx
            .send(SessionCommand::SetModel {
                model_id: "claude-opus-4-6".to_string(),
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    current_model_id: Some(ref id),
                    ..
                } if id == "claude-opus-4-6"
            )
        })
        .await;

        // Turn 2 should run on the new model on the SAME PID
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "turn2".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let turn2 = collect_turn(&mut rx).await;
        let t2_text: String = events_of(&turn2)
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(t2_text, "reply[claude-opus-4-6]: turn2");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        let logs = mock.read_log();
        let spawns: Vec<_> = logs.iter().filter(|e| e["event"] == "spawn").collect();
        assert_eq!(spawns.len(), 1, "SetModel must NOT restart child");

        let set_model_reqs: Vec<_> = logs
            .iter()
            .filter(|e| {
                e["event"] == "stdin"
                    && e["frame"]["type"] == "control_request"
                    && e["frame"]["request"]["subtype"] == "set_model"
            })
            .collect();
        assert_eq!(set_model_reqs.len(), 1);
        assert_eq!(
            set_model_reqs[0]["frame"]["request"]["model"].as_str(),
            Some("claude-opus-4-6")
        );
    }

    #[tokio::test]
    async fn cancel_sends_interrupt_control_request_without_killing_child() {
        let mock = MockClaudeEnv::new("cancel-interrupt");
        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-cancel".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            mock.env_vars(),
            None,
            None,
            Duration::from_secs(60),
            Duration::from_secs(2),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        // Start a slow turn and wait until streaming starts
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "slow_turn".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { text },
                    ..
                } if text == "working..."
            )
        })
        .await;

        // Interrupt non-destructively
        handle.cmd_tx.send(SessionCommand::Cancel).await.unwrap();
        let cancelled_msgs = collect_turn(&mut rx).await;
        assert!(events_of(&cancelled_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "cancelled"
        )));

        // Follow-up turn must reuse the SAME warm child PID
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "still warm".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let next_turn = collect_turn(&mut rx).await;
        let next_text: String = events_of(&next_turn)
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(next_text, "reply[claude-sonnet-4-6]: still warm");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        let logs = mock.read_log();
        let spawns: Vec<_> = logs.iter().filter(|e| e["event"] == "spawn").collect();
        assert_eq!(spawns.len(), 1, "non-destructive interrupt must keep child alive");

        let interrupt_reqs: Vec<_> = logs
            .iter()
            .filter(|e| {
                e["event"] == "stdin"
                    && e["frame"]["type"] == "control_request"
                    && e["frame"]["request"]["subtype"] == "interrupt"
            })
            .collect();
        assert_eq!(interrupt_reqs.len(), 1);
    }

    #[tokio::test]
    async fn can_use_tool_permission_request_allow_and_deny_roundtrip() {
        let mock = MockClaudeEnv::new("permissions");
        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-perm".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            false, // auto_run = false -> --permission-prompt-tool stdio
            None,
            None,
            0,
            mock.env_vars(),
            None,
            None,
            Duration::from_secs(60),
            Duration::from_secs(2),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        // Turn 1: Allow permission
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "needs_permission".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let mut saw_question = false;
        let asked_msgs = collect_until(&mut rx, |m| {
            if matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::Question { .. },
                    ..
                }
            ) {
                saw_question = true;
            }
            saw_question
                && matches!(
                    m,
                    MachineToHub::AgentSessionUpdate {
                        status: Some(AgentSessionStatus::Asked),
                        ..
                    }
                )
        })
        .await;

        let req_id = events_of(&asked_msgs)
            .into_iter()
            .find_map(|e| match e {
                AgentEvent::Question {
                    request_id,
                    prompt,
                    options,
                } => {
                    assert!(prompt.contains("Bash"));
                    assert!(prompt.contains("echo hello"));
                    assert_eq!(options.len(), 2);
                    assert_eq!(options[0].id, "allow");
                    assert_eq!(options[1].id, "deny");
                    Some(request_id.clone())
                }
                _ => None,
            })
            .expect("Question event");
        assert_eq!(req_id, "perm-req-1");

        handle
            .cmd_tx
            .send(SessionCommand::Answer {
                request_id: req_id.clone(),
                option_id: Some("allow".to_string()),
                text: None,
            })
            .await
            .unwrap();
        let resolved_turn = collect_turn(&mut rx).await;
        assert!(events_of(&resolved_turn).iter().any(|e| matches!(
            e,
            AgentEvent::QuestionResolved { request_id } if request_id == "perm-req-1"
        )));
        assert!(resolved_turn.iter().any(|m| matches!(
            m,
            MachineToHub::AgentSessionUpdate {
                status: Some(AgentSessionStatus::Working),
                ..
            }
        )));
        assert!(events_of(&resolved_turn).iter().any(|e| matches!(
            e,
            AgentEvent::AgentMessageChunk { text } if text == "after-allow"
        )));

        // Turn 2: Deny permission with custom message
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "needs_permission".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Asked),
                    ..
                }
            )
        })
        .await;
        handle
            .cmd_tx
            .send(SessionCommand::Answer {
                request_id: "perm-req-1".to_string(),
                option_id: Some("deny".to_string()),
                text: Some("too risky".to_string()),
            })
            .await
            .unwrap();
        let denied_turn = collect_turn(&mut rx).await;
        assert!(events_of(&denied_turn).iter().any(|e| matches!(
            e,
            AgentEvent::AgentMessageChunk { text } if text == "after-deny"
        )));

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        let logs = mock.read_log();
        let spawn_argv: Vec<String> = logs
            .iter()
            .find(|e| e["event"] == "spawn")
            .unwrap()["argv"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect();
        assert!(spawn_argv.contains(&"--permission-prompt-tool".to_string()));
        assert!(spawn_argv.contains(&"stdio".to_string()));
        assert!(!spawn_argv.contains(&"bypassPermissions".to_string()));

        let ctrl_resps: Vec<_> = logs
            .iter()
            .filter(|e| e["event"] == "stdin" && e["frame"]["type"] == "control_response")
            .collect();
        assert_eq!(ctrl_resps.len(), 2);
        assert_eq!(
            ctrl_resps[0]["frame"]["response"]["subtype"].as_str(),
            Some("success")
        );
        assert_eq!(
            ctrl_resps[0]["frame"]["response"]["response"]["behavior"].as_str(),
            Some("allow")
        );
        assert_eq!(
            ctrl_resps[0]["frame"]["response"]["response"]["updatedInput"],
            json!({"command": "echo hello"})
        );
        assert_eq!(
            ctrl_resps[1]["frame"]["response"]["response"]["behavior"].as_str(),
            Some("deny")
        );
        assert_eq!(
            ctrl_resps[1]["frame"]["response"]["response"]["message"].as_str(),
            Some("too risky")
        );
    }

    #[tokio::test]
    async fn idle_auto_release_stops_child_and_respawns_with_resume() {
        let mock = MockClaudeEnv::new("idle-release");
        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-idle".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            mock.env_vars(),
            None,
            None,
            Duration::from_millis(60),
            Duration::from_secs(2),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        // Turn 1
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "before idle".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_turn(&mut rx).await;

        // Wait for idle auto-release (60ms timeout + process EOF exit)
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            let logs = mock.read_log();
            if logs.iter().any(|e| e["event"] == "eof_exit") {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "timed out waiting for idle child to exit cleanly; logs={logs:?}"
            );
            tokio::time::sleep(Duration::from_millis(20)).await;
        }

        // Actor must remain alive (no AgentSessionExited, ended == false)
        assert!(!handle.ended.load(Ordering::Acquire));
        assert!(rx.try_recv().is_err(), "idle release must not emit exit");

        // Turn 2 transparently respawns with --resume claude-sess-42
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "after idle".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let turn2 = collect_turn(&mut rx).await;
        let t2_text: String = events_of(&turn2)
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(t2_text, "reply[claude-sonnet-4-6]: after idle");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        let logs = mock.read_log();
        let spawns: Vec<_> = logs.iter().filter(|e| e["event"] == "spawn").collect();
        assert_eq!(spawns.len(), 2, "must spawn fresh then respawn after idle");
        assert_ne!(
            spawns[0]["pid"].as_i64().unwrap(),
            spawns[1]["pid"].as_i64().unwrap(),
            "respawned process must have a new PID"
        );
        let second_argv: Vec<String> = spawns[1]["argv"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect();
        let resume_idx = second_argv
            .iter()
            .position(|a| a == "--resume")
            .expect("respawn must include --resume");
        assert_eq!(second_argv[resume_idx + 1], "claude-sess-42");
    }

    #[tokio::test]
    async fn unresponsive_cancel_escalates_and_recovers_on_next_prompt() {
        let mock = MockClaudeEnv::new("cancel-escalate");
        let mut env_vars = mock.env_vars();
        env_vars.insert("MOCK_CLAUDE_IGNORE_INTERRUPT".to_string(), "1".to_string());

        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-esc".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            env_vars,
            None,
            None,
            Duration::from_secs(60),
            Duration::from_millis(80), // fast grace window for test
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "slow_turn".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { text },
                    ..
                } if text == "working..."
            )
        })
        .await;

        handle.cmd_tx.send(SessionCommand::Cancel).await.unwrap();
        let cancelled = collect_turn(&mut rx).await;
        assert!(events_of(&cancelled).iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "cancelled"
        )));

        // Next prompt recovers cleanly via --resume
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "recovered".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let recovered = collect_turn(&mut rx).await;
        let text: String = events_of(&recovered)
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(text, "reply[claude-sonnet-4-6]: recovered");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    fn make_unit_actor(
        session_id: &str,
        auto_run: bool,
        cli_session_id: Option<&str>,
        model_id: Option<&str>,
        env_vars: HashMap<String, String>,
        system_prompt_extra: Option<&str>,
    ) -> (ClaudeStreamJsonActor, mpsc::Receiver<MachineToHub>) {
        let (tx, rx) = mpsc::channel(64);
        let actor = ClaudeStreamJsonActor {
            session_id: session_id.to_string(),
            binary: "/usr/local/bin/claude".to_string(),
            cwd: "/tmp".to_string(),
            auto_run,
            cli_session_id: cli_session_id.map(str::to_string),
            model_id: model_id.map(str::to_string),
            seq: 0,
            env_vars,
            system_prompt_extra: system_prompt_extra.map(str::to_string),
            sandbox: None,
            idle_release_timeout: DEFAULT_IDLE_RELEASE_TIMEOUT,
            interrupt_grace: DEFAULT_INTERRUPT_GRACE,
            agent_daemon: None,
            reattach_snapshot: None,
            outbound: tx,
            ended: Arc::new(AtomicBool::new(false)),
            live: None,
            active_turn: false,
            active_turn_permit: None,
            pending_permissions: HashMap::new(),
            pending_cancel: None,
            turn_state: TurnParseState::default(),
            compacting: false,
            pending_steer_count: 0,
            current_turn_prompt: None,
            retried_stale_resume: false,
            api_retry_401_count: 0,
            next_control_req_id: 1,
            pending_control_requests: HashMap::new(),
            queued_prompts: VecDeque::new(),
            idle_deadline: None,
            bg_tasks: ClaudeBackgroundTaskTracker::default(),
            last_emitted_background_work: None,
        };
        (actor, rx)
    }

    #[test]
    fn build_claude_args_includes_all_required_flags() {
        let (actor, _rx) = make_unit_actor(
            "s-1",
            true,
            Some("sid-99"),
            Some("claude-opus-4-6"),
            HashMap::new(),
            Some("Be concise."),
        );

        let args = actor.build_claude_args_for_uid(false);
        assert!(args.contains(&"--print".to_string()));
        assert!(args.windows(2).any(|w| w == ["--input-format", "stream-json"]));
        assert!(args.windows(2).any(|w| w == ["--output-format", "stream-json"]));
        assert!(args.contains(&"--verbose".to_string()));
        assert!(args.contains(&"--include-partial-messages".to_string()));
        assert!(args.windows(2).any(|w| w == ["--permission-mode", "bypassPermissions"]));
        assert!(args.windows(2).any(|w| w == ["--resume", "sid-99"]));
        assert!(args.windows(2).any(|w| w == ["--model", "claude-opus-4-6"]));
        assert!(args.windows(2).any(|w| w == ["--append-system-prompt", "Be concise."]));

        // Running as root must NOT pass `--permission-mode bypassPermissions`;
        // it falls back to `--permission-prompt-tool stdio`.
        let root_args = actor.build_claude_args_for_uid(true);
        assert!(!root_args.contains(&"bypassPermissions".to_string()));
        assert!(root_args
            .windows(2)
            .any(|w| w == ["--permission-prompt-tool", "stdio"]));

        // Verify optional `model::effort` syntax splits cleanly into `--model` + `--effort`.
        let mut with_effort = actor;
        with_effort.model_id = Some("claude-opus-4-6::high".to_string());
        let effort_args = with_effort.build_claude_args_for_uid(false);
        assert!(effort_args.windows(2).any(|w| w == ["--model", "claude-opus-4-6"]));
        assert!(effort_args.windows(2).any(|w| w == ["--effort", "high"]));
    }

    #[test]
    fn offdesk_terminal_id_is_exempt_from_redaction_and_vault_prompt() {
        let mut env_vars = HashMap::new();
        env_vars.insert(
            "OFFDESK_TERMINAL_ID".to_string(),
            "term-bot-uuid-12345".to_string(),
        );
        env_vars.insert(
            "OFFDESK_SESSION".to_string(),
            "sess-bot-uuid-67890".to_string(),
        );
        env_vars.insert(
            "OFFDESK_SANDBOX_CAPABILITY_PROFILE".to_string(),
            "read_only".to_string(),
        );
        env_vars.insert(
            "OFFDESK_SANDBOX_SCOPE_TYPE".to_string(),
            "workspace".to_string(),
        );
        env_vars.insert(
            "OFFDESK_SANDBOX_PARTITION_KEY".to_string(),
            "partition-key-001".to_string(),
        );
        env_vars.insert(
            "OFFDESK_KITIK_AUTH_LOCK_FILE".to_string(),
            "/tmp/member/.kitik/.kitik-auth.lock".to_string(),
        );
        env_vars.insert(
            "OFFDESK_CUSTOMER_ACCESS_TOKEN".to_string(),
            "catok-secret-value-123".to_string(),
        );
        env_vars.insert("MY_API_SECRET".to_string(), "super-secret-value".to_string());
        let (actor, _rx) = make_unit_actor("s-env", true, None, None, env_vars.clone(), None);

        let out = actor.redact(
            "tid=term-bot-uuid-12345 sess=sess-bot-uuid-67890 prof=read_only scope=workspace part=partition-key-001 lock=/tmp/member/.kitik/.kitik-auth.lock catok=catok-secret-value-123 secret=super-secret-value"
                .to_string(),
        );
        assert!(out.contains("term-bot-uuid-12345"), "OFFDESK_TERMINAL_ID must not be redacted");
        assert!(out.contains("sess-bot-uuid-67890"), "OFFDESK_SESSION must not be redacted");
        assert!(out.contains("read_only"), "OFFDESK_SANDBOX_CAPABILITY_PROFILE must not be redacted");
        assert!(out.contains("workspace"), "OFFDESK_SANDBOX_SCOPE_TYPE must not be redacted");
        assert!(out.contains("partition-key-001"), "OFFDESK_SANDBOX_PARTITION_KEY must not be redacted");
        assert!(
            out.contains("/tmp/member/.kitik/.kitik-auth.lock"),
            "OFFDESK_KITIK_AUTH_LOCK_FILE must not be redacted"
        );
        assert!(out.contains("[REDACTED:OFFDESK_CUSTOMER_ACCESS_TOKEN]"));
        assert!(out.contains("[REDACTED:MY_API_SECRET]"));

        let sys = compose_system_prompt(&env_vars, None, false).unwrap();
        assert!(sys.contains("MY_API_SECRET"));
        assert!(!sys.contains("OFFDESK_TERMINAL_ID"));
        assert!(!sys.contains("OFFDESK_SESSION"));
        assert!(!sys.contains("OFFDESK_SANDBOX_CAPABILITY_PROFILE"));
        assert!(!sys.contains("OFFDESK_SANDBOX_SCOPE_TYPE"));
        assert!(!sys.contains("OFFDESK_SANDBOX_PARTITION_KEY"));
        assert!(!sys.contains("OFFDESK_KITIK_AUTH_LOCK_FILE"));
    }

    #[tokio::test]
    async fn autonomous_task_notification_cancels_stale_idle_timer_and_marks_working() {
        let (mut actor, mut rx) =
            make_unit_actor("s-auto", true, Some("cli-1"), None, HashMap::new(), None);
        actor.idle_deadline = Some(Instant::now() + Duration::from_secs(5));

        // Background subagent completes while actor had a stale idle_deadline armed.
        let notif = json!({
            "type": "user",
            "message": {
                "role": "user",
                "content": "<task-notification><task-id>bg-1</task-id><tool-use-id>toolu_bg1</tool-use-id><status>completed</status></task-notification>"
            }
        });
        actor.handle_stdout_line(&notif.to_string()).await;
        assert!(actor.active_turn, "autonomous wakeup must promote active_turn");
        assert!(
            actor.idle_deadline.is_none(),
            "stale idle_deadline must be cancelled immediately on autonomous wakeup"
        );

        let update = rx.try_recv().expect("Working status update");
        assert!(matches!(
            update,
            MachineToHub::AgentSessionUpdate {
                status: Some(AgentSessionStatus::Working),
                ..
            }
        ));

        // Tool call emitted during autonomous turn keeps active_turn=true & idle_deadline=None.
        let tool_use = json!({
            "type": "assistant",
            "message": {
                "role": "assistant",
                "content": [{"type": "tool_use", "id": "toolu_cmd1", "name": "Bash", "input": {"command": "echo hi"}}]
            }
        });
        actor.handle_stdout_line(&tool_use.to_string()).await;
        assert!(actor.active_turn);
        assert!(actor.idle_deadline.is_none());
        assert!(actor.bg_tasks.active_tool_calls.contains("toolu_cmd1"));

        // When result arrives, active_turn returns to false and status returns to Idle.
        let result_frame = json!({
            "type": "result",
            "subtype": "success",
            "is_error": false,
            "stop_reason": "end_turn"
        });
        actor.handle_stdout_line(&result_frame.to_string()).await;
        assert!(!actor.active_turn);
        assert!(actor.bg_tasks.active_tool_calls.is_empty());
    }

    #[test]
    fn background_tasks_and_crons_suppress_idle_timer_until_completed() {
        let mut tracker = ClaudeBackgroundTaskTracker::default();
        assert!(!tracker.has_active_work());

        // 1. run_in_background: true tool_use suppresses idle release
        tracker.observe_frame(&json!({
            "type": "assistant",
            "message": {
                "role": "assistant",
                "content": [{
                    "type": "tool_use",
                    "id": "toolu_bg_bash",
                    "name": "Bash",
                    "input": {"command": "sleep 600", "run_in_background": true}
                }]
            }
        }));
        assert!(tracker.has_active_work());

        // 2. system task_started promotes tool_use_id -> canonical task_id (no duplicate key)
        tracker.observe_frame(&json!({
            "type": "system",
            "subtype": "task_started",
            "task_id": "task-42",
            "tool_use_id": "toolu_bg_bash"
        }));
        assert!(tracker.has_active_work());
        assert_eq!(tracker.bg_tasks.len(), 1);
        assert!(tracker.bg_tasks.contains_key("task-42"));

        // 3. task_notification with ONLY task_id clears without leaking tool_use_id
        tracker.observe_frame(&json!({
            "type": "system",
            "subtype": "task_notification",
            "task_id": "task-42",
            "status": "completed"
        }));
        assert!(!tracker.has_active_work(), "must not leak tool_use_id key");
        assert!(tracker.tool_use_to_task.is_empty());

        // 4. task_started with both IDs cleared via ONLY tool_use_id
        tracker.observe_frame(&json!({
            "type": "system",
            "subtype": "task_started",
            "task_id": "task-43",
            "tool_use_id": "toolu_bg_2"
        }));
        tracker.observe_frame(&json!({
            "type": "system",
            "subtype": "task_notification",
            "tool_use_id": "toolu_bg_2"
        }));
        assert!(!tracker.has_active_work(), "must clear task_id via alias map");

        // 5. task_updated terminal statuses remove the task
        for terminal in ["completed", "failed", "stopped", "cancelled"] {
            tracker.observe_frame(&json!({
                "type": "system",
                "subtype": "task_started",
                "task_id": format!("task-{terminal}"),
                "tool_use_id": format!("toolu-{terminal}")
            }));
            assert!(tracker.has_active_work());
            tracker.observe_frame(&json!({
                "type": "system",
                "subtype": "task_updated",
                "task_id": format!("task-{terminal}"),
                "patch": { "status": terminal }
            }));
            assert!(
                !tracker.has_active_work(),
                "task_updated status={terminal} must remove task"
            );
        }

        // 6. background_tasks_changed reconciles live roster (and clears when empty)
        tracker.observe_frame(&json!({
            "type": "system",
            "subtype": "background_tasks_changed",
            "tasks": [
                {"task_id": "t-live", "tool_use_id": "u-live", "status": "running"},
                {"task_id": "t-done", "status": "completed"}
            ]
        }));
        assert!(tracker.has_active_work());
        assert_eq!(tracker.bg_tasks.len(), 1);
        assert!(tracker.bg_tasks.contains_key("t-live"));

        tracker.observe_frame(&json!({
            "type": "system",
            "subtype": "background_tasks_changed",
            "tasks": []
        }));
        assert!(!tracker.has_active_work());

        // 7. CronCreate / ScheduleWakeup / Monitor commit ONLY on non-error tool_result
        tracker.observe_frame(&json!({
            "type": "assistant",
            "message": {
                "role": "assistant",
                "content": [
                    {"type": "tool_use", "id": "toolu_cron_err", "name": "CronCreate", "input": {}},
                    {"type": "tool_use", "id": "toolu_cron_ok", "name": "CronCreate", "input": {}},
                    {"type": "tool_use", "id": "toolu_wake_err", "name": "ScheduleWakeup", "input": {"delaySeconds": 60}},
                    {"type": "tool_use", "id": "toolu_wake_ok", "name": "ScheduleWakeup", "input": {"delaySeconds": 60}},
                    {"type": "tool_use", "id": "toolu_mon_ok", "name": "Monitor", "input": {}}
                ]
            }
        }));
        // Not committed before tool_result
        assert!(!tracker.has_active_work());

        // Error tool_results must NOT commit
        tracker.observe_frame(&json!({
            "type": "user",
            "message": {
                "role": "user",
                "content": [
                    {"type": "tool_result", "tool_use_id": "toolu_cron_err", "is_error": true, "content": "denied"},
                    {"type": "tool_result", "tool_use_id": "toolu_wake_err", "is_error": true, "content": "invalid"}
                ]
            }
        }));
        assert!(!tracker.has_active_work());

        // Non-error tool_results commit cron_count=1 and pending_wakeups=2
        tracker.observe_frame(&json!({
            "type": "user",
            "message": {
                "role": "user",
                "content": [
                    {"type": "tool_result", "tool_use_id": "toolu_cron_ok", "is_error": false, "content": "ok"},
                    {"type": "tool_result", "tool_use_id": "toolu_wake_ok", "is_error": false, "content": "ok"},
                    {"type": "tool_result", "tool_use_id": "toolu_mon_ok", "is_error": false, "content": "ok"}
                ]
            }
        }));
        assert_eq!(tracker.cron_count(), 1);
        assert_eq!(tracker.pending_wakeups(), 2);
        assert!(tracker.has_active_work());

        // ScheduleWakeup { stop: true } decrements pending_wakeups on non-error tool_result
        tracker.observe_frame(&json!({
            "type": "assistant",
            "message": {
                "role": "assistant",
                "content": [
                    {"type": "tool_use", "id": "toolu_wake_stop", "name": "ScheduleWakeup", "input": {"stop": true}},
                    {"type": "tool_use", "id": "toolu_cron_del", "name": "CronDelete", "input": {}}
                ]
            }
        }));
        tracker.observe_frame(&json!({
            "type": "user",
            "message": {
                "role": "user",
                "content": [
                    {"type": "tool_result", "tool_use_id": "toolu_wake_stop", "is_error": false, "content": "stopped"},
                    {"type": "tool_result", "tool_use_id": "toolu_cron_del", "is_error": false, "content": "deleted"}
                ]
            }
        }));
        assert_eq!(tracker.cron_count(), 0);
        assert_eq!(tracker.pending_wakeups(), 1);
    }

    #[tokio::test]
    async fn native_mid_turn_steer_sends_priority_now_and_next_and_handles_aborted_streaming() {
        let mock = MockClaudeEnv::new("native-steer");
        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-steer".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            mock.env_vars(),
            None,
            None,
            Duration::from_secs(60),
            Duration::from_secs(2),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        // 1. Mid-turn steer during normal turn -> priority: "now"
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "steer_slow_turn".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { text },
                    ..
                } if text == "initial-part"
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "change course".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let steered_turn = collect_turn(&mut rx).await;
        let steered_events = events_of(&steered_turn);
        // Aborted streaming intermediate result MUST NOT emit Error or premature TurnEnded.
        assert!(
            !steered_events
                .iter()
                .any(|e| matches!(e, AgentEvent::Error { .. })),
            "aborted_streaming during steer must not emit Error: {steered_events:?}"
        );
        let turn_ends = steered_events
            .iter()
            .filter(|e| matches!(e, AgentEvent::TurnEnded { .. }))
            .count();
        assert_eq!(
            turn_ends, 1,
            "must emit exactly one TurnEnded after steered continuation finishes"
        );
        assert!(steered_events.iter().any(|e| matches!(
            e,
            AgentEvent::UserMessage { text } if text == "change course"
        )));
        assert!(steered_events.iter().any(|e| matches!(
            e,
            AgentEvent::AgentMessageChunk { text } if text == "steered[now]: change course"
        )));

        // 2. Mid-turn steer while compacting -> priority: "next"
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "compacting_turn".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { text },
                    ..
                } if text == "compacting-now"
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "after compact".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let compact_steered = collect_turn(&mut rx).await;
        assert!(events_of(&compact_steered).iter().any(|e| matches!(
            e,
            AgentEvent::AgentMessageChunk { text } if text == "steered[next]: after compact"
        )));

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        let logs = mock.read_log();
        let steer_frames: Vec<_> = logs
            .iter()
            .filter(|e| {
                e["event"] == "stdin"
                    && e["frame"]["type"] == "user"
                    && e["frame"].get("priority").is_some()
            })
            .collect();
        assert_eq!(steer_frames.len(), 2);
        assert_eq!(steer_frames[0]["frame"]["priority"].as_str(), Some("now"));
        assert!(steer_frames[0]["frame"]["uuid"].as_str().is_some());
        assert!(steer_frames[0]["frame"]["parent_tool_use_id"].is_null());
        assert_eq!(steer_frames[1]["frame"]["priority"].as_str(), Some("next"));
    }

    #[tokio::test]
    async fn subagent_non_root_frames_never_corrupt_root_state_or_session_id() {
        let (mut actor, mut rx) =
            make_unit_actor("s-sub", true, Some("root-sid"), None, HashMap::new(), None);
        actor.active_turn = true;

        // Root streams a text delta and a tool_use.
        actor
            .handle_stdout_line(
                &json!({
                    "type": "stream_event",
                    "session_id": "root-sid",
                    "parent_tool_use_id": null,
                    "event": {
                        "type": "content_block_delta",
                        "delta": { "type": "text_delta", "text": "hello " }
                    }
                })
                .to_string(),
            )
            .await;
        assert!(actor.turn_state.saw_stream_text);

        // Non-root subagent emits assistant + result with a different session_id.
        actor
            .handle_stdout_line(
                &json!({
                    "type": "assistant",
                    "session_id": "subagent-sid-999",
                    "parent_tool_use_id": "toolu_agent_1",
                    "message": {
                        "content": [{ "type": "text", "text": "subagent internal text" }]
                    }
                })
                .to_string(),
            )
            .await;
        actor
            .handle_stdout_line(
                &json!({
                    "type": "result",
                    "session_id": "subagent-sid-999",
                    "parent_tool_use_id": "toolu_agent_1",
                    "is_error": false,
                    "stop_reason": "end_turn",
                    "result": "subagent done"
                })
                .to_string(),
            )
            .await;

        // Root invariants MUST remain intact!
        assert_eq!(actor.cli_session_id.as_deref(), Some("root-sid"));
        assert!(
            actor.active_turn,
            "subagent result must NOT end root active_turn"
        );
        assert!(
            actor.turn_state.saw_stream_text,
            "subagent assistant frame must NOT reset root saw_stream_text"
        );
        assert!(!actor.turn_state.saw_turn_end);

        // Drain channel and assert no TurnEnded, Idle, or subagent text was emitted.
        let mut emitted = Vec::new();
        while let Ok(msg) = rx.try_recv() {
            emitted.push(msg);
        }
        assert!(
            !emitted.iter().any(|m| matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::TurnEnded { .. },
                    ..
                }
            )),
            "subagent result must not emit TurnEnded: {emitted:?}"
        );
        assert!(
            !emitted.iter().any(|m| matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )),
            "subagent result must not flip status to Idle"
        );
        assert!(
            !emitted.iter().any(|m| matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(ref sid),
                    ..
                } if sid == "subagent-sid-999"
            )),
            "subagent session_id must not leak"
        );
    }

    #[tokio::test]
    async fn stderr_task_timeout_does_not_hang_when_grandchild_holds_stderr_open() {
        let mock = MockClaudeEnv::new("stderr-timeout");
        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-stderr-to".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            mock.env_vars(),
            None,
            None,
            Duration::from_secs(60),
            Duration::from_secs(2),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        let started = Instant::now();
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "grandchild_holds_stderr".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let msgs = collect_turn(&mut rx).await;
        let elapsed = started.elapsed();

        assert!(
            elapsed < Duration::from_secs(6),
            "handle_child_eof must time out stderr drain in ~2s instead of hanging on 30s grandchild; took {elapsed:?}"
        );
        let evs = events_of(&msgs);
        assert!(
            evs.iter().any(|e| matches!(
                e,
                AgentEvent::Error { message } if message.contains("grandchild-stderr-marker")
            )),
            "rolling StderrRingBuffer must preserve stderr captured before timeout: {evs:?}"
        );

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn stale_resume_self_heals_from_stderr_without_duplicating_user_message() {
        let mock = MockClaudeEnv::new("stale-resume-stderr");
        let mut env_vars = mock.env_vars();
        env_vars.insert("MOCK_CLAUDE_STALE_MODE".to_string(), "stderr".to_string());

        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-stale-stderr".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            true,
            Some("stale-sid-999".to_string()),
            None,
            0,
            env_vars,
            None,
            None,
            Duration::from_secs(60),
            Duration::from_secs(2),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "hello after stale".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let turn = collect_turn(&mut rx).await;
        let evs = events_of(&turn);

        // UserMessage must be emitted exactly ONCE (not duplicated on automatic retry).
        let user_msgs = evs
            .iter()
            .filter(|e| matches!(e, AgentEvent::UserMessage { .. }))
            .count();
        assert_eq!(user_msgs, 1, "UserMessage must not be duplicated on stale-resume retry");
        assert!(
            !evs.iter().any(|e| matches!(e, AgentEvent::Error { .. })),
            "self-healed stale resume must not emit Error: {evs:?}"
        );
        let text: String = evs
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(text, "reply[claude-sonnet-4-6]: hello after stale");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        let logs = mock.read_log();
        let spawns: Vec<_> = logs.iter().filter(|e| e["event"] == "spawn").collect();
        assert_eq!(spawns.len(), 2, "must spawn with --resume then respawn fresh");
        assert!(spawns[0]["argv"]
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a.as_str() == Some("--resume")));
        assert!(!spawns[1]["argv"]
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a.as_str() == Some("--resume")));
    }

    #[tokio::test]
    async fn stale_resume_self_heals_from_result_errors_array() {
        let mock = MockClaudeEnv::new("stale-resume-result");
        let mut env_vars = mock.env_vars();
        env_vars.insert("MOCK_CLAUDE_STALE_MODE".to_string(), "result".to_string());

        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-stale-res".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            true,
            Some("stale-sid-999".to_string()),
            None,
            0,
            env_vars,
            None,
            None,
            Duration::from_secs(60),
            Duration::from_secs(2),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "retry via result".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let turn = collect_turn(&mut rx).await;
        let evs = events_of(&turn);
        assert_eq!(
            evs.iter()
                .filter(|e| matches!(e, AgentEvent::UserMessage { .. }))
                .count(),
            1
        );
        assert!(!evs.iter().any(|e| matches!(e, AgentEvent::Error { .. })));
        let text: String = evs
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(text, "reply[claude-sonnet-4-6]: retry via result");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        let logs = mock.read_log();
        let spawns: Vec<_> = logs.iter().filter(|e| e["event"] == "spawn").collect();
        assert_eq!(spawns.len(), 2);
        assert!(!spawns[1]["argv"]
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a.as_str() == Some("--resume")));
    }

    #[tokio::test]
    async fn ask_user_question_never_auto_allows_and_formats_updated_input_answers() {
        let mock = MockClaudeEnv::new("ask-user-question");
        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-ask".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            true, // auto_run = true MUST STILL surface AskUserQuestion!
            None,
            None,
            0,
            mock.env_vars(),
            None,
            None,
            Duration::from_secs(60),
            Duration::from_secs(2),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "ask_user_question".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        let asked = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Asked),
                    ..
                }
            )
        })
        .await;

        let (req_id, opt_id) = events_of(&asked)
            .into_iter()
            .find_map(|e| match e {
                AgentEvent::Question {
                    request_id,
                    prompt,
                    options,
                } => {
                    assert!(prompt.contains("Which database should we use?"));
                    assert_eq!(options.len(), 2);
                    assert_eq!(options[0].label, "PostgreSQL");
                    assert_eq!(options[1].label, "SQLite");
                    Some((request_id.clone(), options[0].id.clone()))
                }
                _ => None,
            })
            .expect("AskUserQuestion must emit Question even when auto_run=true");

        handle
            .cmd_tx
            .send(SessionCommand::Answer {
                request_id: req_id,
                option_id: Some(opt_id),
                text: None,
            })
            .await
            .unwrap();
        let turn = collect_turn(&mut rx).await;
        let reply: String = events_of(&turn)
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(
            reply,
            r#"answered:{"Which database should we use?": "PostgreSQL"}:qlen=1"#
        );

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        let logs = mock.read_log();
        let ctrl_resp = logs
            .iter()
            .find(|e| e["event"] == "stdin" && e["frame"]["type"] == "control_response")
            .expect("control_response");
        let updated = &ctrl_resp["frame"]["response"]["response"]["updatedInput"];
        assert_eq!(
            updated["answers"]["Which database should we use?"].as_str(),
            Some("PostgreSQL")
        );
        assert_eq!(
            updated["questions"].as_array().map(Vec::len),
            Some(1),
            "original questions array must be preserved in updatedInput"
        );
    }

    #[tokio::test]
    async fn exit_plan_mode_and_requires_user_interaction_never_auto_allow() {
        let (mut actor, mut rx) =
            make_unit_actor("s-interactive", true, None, None, HashMap::new(), None);
        actor.active_turn = true;

        // ExitPlanMode
        actor
            .handle_stdout_line(
                &json!({
                    "type": "control_request",
                    "request_id": "plan-1",
                    "request": {
                        "subtype": "can_use_tool",
                        "tool_name": "ExitPlanMode",
                        "tool_use_id": "toolu_plan_1",
                        "input": { "plan": "Step 1: ship it" }
                    }
                })
                .to_string(),
            )
            .await;
        assert!(actor.pending_permissions.contains_key("plan-1"));

        // Arbitrary tool with requires_user_interaction: true
        actor
            .handle_stdout_line(
                &json!({
                    "type": "control_request",
                    "request_id": "inter-1",
                    "request": {
                        "subtype": "can_use_tool",
                        "tool_name": "CustomPromptTool",
                        "tool_use_id": "toolu_custom_1",
                        "requires_user_interaction": true,
                        "input": { "prompt": "Confirm?" }
                    }
                })
                .to_string(),
            )
            .await;
        assert!(actor.pending_permissions.contains_key("inter-1"));
        assert_eq!(actor.pending_permissions.len(), 2);

        let mut questions = Vec::new();
        while let Ok(msg) = rx.try_recv() {
            if let MachineToHub::AgentSessionEvent {
                event: AgentEvent::Question { request_id, .. },
                ..
            } = msg
            {
                questions.push(request_id);
            }
        }
        assert_eq!(questions, vec!["plan-1", "inter-1"]);
    }

    #[tokio::test]
    async fn concurrent_permissions_and_cancel_denies_all_pending_requests() {
        let mock = MockClaudeEnv::new("concurrent-perms");
        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-conc".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            false,
            None,
            None,
            0,
            mock.env_vars(),
            None,
            None,
            Duration::from_secs(60),
            Duration::from_secs(2),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        // 1. Both concurrent permissions arrive; answering one keeps Asked, answering both completes.
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "concurrent_permissions".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let mut seen_qs = HashSet::new();
        collect_until(&mut rx, |m| {
            if let MachineToHub::AgentSessionEvent {
                event: AgentEvent::Question { request_id, .. },
                ..
            } = m
            {
                seen_qs.insert(request_id.clone());
            }
            seen_qs.contains("perm-a") && seen_qs.contains("perm-b")
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Answer {
                request_id: "perm-a".to_string(),
                option_id: Some("allow".to_string()),
                text: None,
            })
            .await
            .unwrap();
        // After answering only perm-a, status should remain Asked while perm-b is still pending.
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::QuestionResolved { request_id },
                    ..
                } if request_id == "perm-a"
            )
        })
        .await;
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Asked),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Answer {
                request_id: "perm-b".to_string(),
                option_id: Some("allow".to_string()),
                text: None,
            })
            .await
            .unwrap();
        let turn1 = collect_turn(&mut rx).await;
        assert!(events_of(&turn1).iter().any(|e| matches!(
            e,
            AgentEvent::AgentMessageChunk { text } if text == "all-concurrent-done"
        )));

        // 2. Now trigger concurrent permissions again and Cancel -> MUST deny BOTH and emit QuestionResolved for BOTH!
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "concurrent_permissions".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let mut seen_qs2 = HashSet::new();
        collect_until(&mut rx, |m| {
            if let MachineToHub::AgentSessionEvent {
                event: AgentEvent::Question { request_id, .. },
                ..
            } = m
            {
                seen_qs2.insert(request_id.clone());
            }
            seen_qs2.contains("perm-a") && seen_qs2.contains("perm-b")
        })
        .await;

        handle.cmd_tx.send(SessionCommand::Cancel).await.unwrap();
        let cancelled = collect_turn(&mut rx).await;
        let resolved_ids: HashSet<String> = events_of(&cancelled)
            .into_iter()
            .filter_map(|e| match e {
                AgentEvent::QuestionResolved { request_id } => Some(request_id.clone()),
                _ => None,
            })
            .collect();
        assert!(resolved_ids.contains("perm-a"), "must resolve perm-a on Cancel");
        assert!(resolved_ids.contains("perm-b"), "must resolve perm-b on Cancel");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        let logs = mock.read_log();
        let deny_resps: Vec<_> = logs
            .iter()
            .filter(|e| {
                e["event"] == "stdin"
                    && e["frame"]["type"] == "control_response"
                    && e["frame"]["response"]["response"]["behavior"] == "deny"
            })
            .collect();
        assert_eq!(deny_resps.len(), 2, "Cancel must deny both concurrent permissions");
    }

    #[tokio::test]
    async fn elicitation_and_request_user_dialog_roundtrip() {
        let mock = MockClaudeEnv::new("elicit-dialog");
        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-elicit".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            mock.env_vars(),
            None,
            None,
            Duration::from_secs(60),
            Duration::from_secs(2),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        // 1. Elicitation
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "elicitation_turn".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::Question { request_id, .. },
                    ..
                } if request_id == "elicit-1"
            )
        })
        .await;
        handle
            .cmd_tx
            .send(SessionCommand::Answer {
                request_id: "elicit-1".to_string(),
                option_id: Some("accept".to_string()),
                text: None,
            })
            .await
            .unwrap();
        let elicit_turn = collect_turn(&mut rx).await;
        assert!(events_of(&elicit_turn).iter().any(|e| matches!(
            e,
            AgentEvent::AgentMessageChunk { text } if text.contains(r#""action": "accept""#)
        )));

        // 2. request_user_dialog
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "dialog_turn".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::Question { request_id, .. },
                    ..
                } if request_id == "dlg-1"
            )
        })
        .await;
        handle
            .cmd_tx
            .send(SessionCommand::Answer {
                request_id: "dlg-1".to_string(),
                option_id: Some("confirm".to_string()),
                text: None,
            })
            .await
            .unwrap();
        let dlg_turn = collect_turn(&mut rx).await;
        assert!(events_of(&dlg_turn).iter().any(|e| matches!(
            e,
            AgentEvent::AgentMessageChunk { text } if text.contains(r#""behavior": "confirmed""#)
        )));

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn set_model_with_effort_sends_apply_flag_settings() {
        let mock = MockClaudeEnv::new("set-model-effort");
        let (tx, mut rx) = mpsc::channel(128);
        let handle = spawn_claude_stream_json_session_with_timeouts(
            "sess-effort".to_string(),
            mock.binary.clone(),
            mock.dir.to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            mock.env_vars(),
            None,
            None,
            Duration::from_secs(60),
            Duration::from_secs(2),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;

        // Warm the child
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "warm".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_turn(&mut rx).await;

        // Switch model with ::high effort
        handle
            .cmd_tx
            .send(SessionCommand::SetModel {
                model_id: "claude-sonnet-4-6::high".to_string(),
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    current_model_id: Some(ref id),
                    ..
                } if id == "claude-sonnet-4-6::high"
            )
        })
        .await;

        // Run a second turn so mock processes both control_requests before Kill
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "after-effort".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_turn(&mut rx).await;

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        let logs = mock.read_log();
        let flag_reqs: Vec<_> = logs
            .iter()
            .filter(|e| {
                e["event"] == "stdin"
                    && e["frame"]["type"] == "control_request"
                    && e["frame"]["request"]["subtype"] == "apply_flag_settings"
            })
            .collect();
        assert_eq!(flag_reqs.len(), 1, "must send apply_flag_settings for effort");
        assert_eq!(
            flag_reqs[0]["frame"]["request"]["settings"]["effortLevel"].as_str(),
            Some("high")
        );
    }

    #[tokio::test]
    async fn session_state_changed_idle_settles_autonomous_turn_and_api_retry_surfaces_auth_errors()
    {
        let (mut actor, mut rx) =
            make_unit_actor("s-proto", true, Some("cli-1"), None, HashMap::new(), None);

        // Autonomous turn opens via assistant frame, then settles via session_state_changed idle (no result frame).
        actor
            .handle_stdout_line(
                &json!({
                    "type": "assistant",
                    "message": { "content": [{ "type": "text", "text": "autonomous output" }] }
                })
                .to_string(),
            )
            .await;
        assert!(actor.active_turn);

        actor
            .handle_stdout_line(
                &json!({
                    "type": "system",
                    "subtype": "session_state_changed",
                    "state": "idle"
                })
                .to_string(),
            )
            .await;
        assert!(!actor.active_turn, "session_state_changed idle must settle turn");

        let mut msgs = Vec::new();
        while let Ok(m) = rx.try_recv() {
            msgs.push(m);
        }
        assert!(events_of(&msgs)
            .iter()
            .any(|e| matches!(e, AgentEvent::TurnEnded { .. })));
        assert!(msgs.iter().any(|m| matches!(
            m,
            MachineToHub::AgentSessionUpdate {
                status: Some(AgentSessionStatus::Idle),
                ..
            }
        )));

        // api_retry: 1st 401 should NOT emit Error; 2nd 401 MUST emit Error; 403 immediately emits Error.
        actor
            .handle_stdout_line(
                &json!({
                    "type": "system",
                    "subtype": "api_retry",
                    "error_status": 401,
                    "attempt": 1,
                    "error": "token expired"
                })
                .to_string(),
            )
            .await;
        assert!(rx.try_recv().is_err(), "single 401 attempt 1 must not emit Error");

        actor
            .handle_stdout_line(
                &json!({
                    "type": "system",
                    "subtype": "api_retry",
                    "error_status": 401,
                    "attempt": 2,
                    "error": "invalid credentials"
                })
                .to_string(),
            )
            .await;
        assert!(matches!(
            rx.try_recv(),
            Ok(MachineToHub::AgentSessionEvent {
                event: AgentEvent::Error { ref message },
                ..
            }) if message.contains("401")
        ));

        actor
            .handle_stdout_line(
                &json!({
                    "type": "system",
                    "subtype": "api_retry",
                    "error_status": 403,
                    "attempt": 1,
                    "error": "account forbidden"
                })
                .to_string(),
            )
            .await;
        assert!(matches!(
            rx.try_recv(),
            Ok(MachineToHub::AgentSessionEvent {
                event: AgentEvent::Error { ref message },
                ..
            }) if message.contains("403")
        ));

        // assistant.error and result.errors[] parsing
        let mut state = TurnParseState::default();
        let assistant_evs = parse_claude_stream_events(
            &json!({
                "type": "assistant",
                "error": "authentication_failed",
                "message": { "content": [{ "type": "text", "text": "Please sign in" }] }
            }),
            &mut state,
            false,
        );
        assert!(assistant_evs.iter().any(|e| matches!(
            e,
            AgentEvent::Error { message } if message.contains("authentication_failed")
        )));

        let result_evs = parse_claude_stream_events(
            &json!({
                "type": "result",
                "is_error": true,
                "result": "",
                "errors": ["rate limit exceeded", "retry later"]
            }),
            &mut state,
            false,
        );
        assert!(result_evs.iter().any(|e| matches!(
            e,
            AgentEvent::Error { message } if message.contains("rate limit exceeded") && message.contains("retry later")
        )));
    }

    #[tokio::test]
    async fn reattach_snapshot_preserves_idle_vs_pending_permission_turn_state() {
        let make_meta = || crate::agent_transport::AgentRelayMeta {
            session_id: "claude-reattach-1".to_string(),
            incarnation_id: "inc-1".to_string(),
            agent_kind: "claude_stream_json".to_string(),
            cwd: "/tmp".to_string(),
            argv: vec!["claude".to_string()],
            auto_run: false,
            acp_session_id: Some("cli-1".to_string()),
            current_model_id: Some("sonnet".to_string()),
            linked_terminal_id: None,
            pid: Some(12345),
            pgid: Some(12345),
            last_hub_seq: 5,
            max_client_rpc_id: 0,
            initialize_response: None,
            session_start_response: None,
            exited: None,
            detached_at_ms: None,
            created_at_ms: 0,
            last_spool_seq: 0,
            acked_spool_seq: 0,
            exited_at_ms: None,
            pending_requests: Vec::new(),
            answered_request_ids: Vec::new(),
            owner_generation_id: None,
            owner_socket_path: None,
            ownership_released: false,
        };

        // 1. Idle reattach: empty replayed_lines & pending_requests -> active_turn MUST stay false!
        let (mut idle_actor, _rx1) = make_unit_actor(
            "claude-reattach-1",
            false,
            Some("cli-1"),
            Some("sonnet"),
            HashMap::new(),
            None,
        );
        let exited = idle_actor
            .apply_reattach_snapshot(ReattachSnapshot {
                meta: make_meta(),
                replayed_lines: Vec::new(),
                pending_requests: Vec::new(),
                stderr_tail: String::new(),
            })
            .await;
        assert!(exited.is_none());
        assert!(
            !idle_actor.active_turn,
            "idle recovered Claude session must NOT set active_turn=true"
        );
        assert!(idle_actor.pending_permissions.is_empty());

        // 2. Pending permission reattach: active_turn MUST be true and status Asked emitted.
        let (mut asked_actor, mut rx2) = make_unit_actor(
            "claude-reattach-1",
            false,
            Some("cli-1"),
            Some("sonnet"),
            HashMap::new(),
            None,
        );
        let perm_req = json!({
            "type": "control_request",
            "request_id": "req-perm-9",
            "request": {
                "subtype": "can_use_tool",
                "tool_name": "Bash",
                "tool_use_id": "tu-9",
                "input": { "command": "ls" }
            }
        });
        let exited = asked_actor
            .apply_reattach_snapshot(ReattachSnapshot {
                meta: make_meta(),
                replayed_lines: Vec::new(),
                pending_requests: vec![perm_req],
                stderr_tail: String::new(),
            })
            .await;
        assert!(exited.is_none());
        assert!(
            asked_actor.active_turn,
            "pending permission on reattach must mark active_turn=true"
        );
        assert!(asked_actor.pending_permissions.contains_key("req-perm-9"));
        assert!(asked_actor.idle_deadline.is_none());
        assert!(matches!(
            rx2.try_recv(),
            Ok(MachineToHub::AgentSessionUpdate {
                status: Some(AgentSessionStatus::Asked),
                ..
            })
        ));
    }

    #[tokio::test]
    async fn background_work_events_emit_deduplicated_snapshots_and_clear_on_completion_and_eof() {
        let (mut actor, mut rx) = make_unit_actor(
            "claude-bg-events",
            true,
            Some("sid-bg-1"),
            Some("claude-opus-4-6"),
            HashMap::new(),
            None,
        );

        let drain_bg = |rx: &mut mpsc::Receiver<MachineToHub>| -> Vec<Vec<BackgroundWorkItem>> {
            let mut out = Vec::new();
            while let Ok(msg) = rx.try_recv() {
                if let MachineToHub::AgentSessionEvent {
                    event: AgentEvent::BackgroundWork { items },
                    ..
                } = msg
                {
                    out.push(items);
                }
            }
            out
        };

        // 0. Normal assistant text with no background work emits zero BackgroundWork events.
        actor
            .handle_stdout_line(
                &json!({
                    "type": "assistant",
                    "message": { "role": "assistant", "content": [{ "type": "text", "text": "hi" }] }
                })
                .to_string(),
            )
            .await;
        assert!(drain_bg(&mut rx).is_empty());

        // 1. Background Agent tool_use emits BackgroundWork(subagent) immediately.
        actor
            .handle_stdout_line(
                &json!({
                    "type": "assistant",
                    "message": {
                        "role": "assistant",
                        "content": [{
                            "type": "tool_use",
                            "id": "toolu_sub_1",
                            "name": "Agent",
                            "input": {
                                "run_in_background": true,
                                "description": "Audit auth routes",
                                "prompt": "Check JWT middleware"
                            }
                        }]
                    }
                })
                .to_string(),
            )
            .await;
        let snaps = drain_bg(&mut rx);
        assert_eq!(snaps.len(), 1);
        assert_eq!(snaps[0].len(), 1);
        assert_eq!(snaps[0][0].id, "toolu_sub_1");
        assert_eq!(snaps[0][0].kind, "subagent");
        assert_eq!(snaps[0][0].label, "Audit auth routes");
        assert_eq!(snaps[0][0].detail.as_deref(), Some("Check JWT middleware"));
        assert_eq!(snaps[0][0].status, "running");
        let original_started_at = snaps[0][0].started_at_ms.expect("started_at_ms set");

        // 2. system.task_started promotes placeholder ID to canonical task_id while preserving metadata.
        let task_started = json!({
            "type": "system",
            "subtype": "task_started",
            "task_id": "task-sub-1",
            "tool_use_id": "toolu_sub_1"
        })
        .to_string();
        actor.handle_stdout_line(&task_started).await;
        let snaps = drain_bg(&mut rx);
        assert_eq!(snaps.len(), 1);
        assert_eq!(snaps[0][0].id, "task-sub-1");
        assert_eq!(snaps[0][0].kind, "subagent");
        assert_eq!(snaps[0][0].label, "Audit auth routes");
        assert_eq!(snaps[0][0].started_at_ms, Some(original_started_at));

        // 3. Re-observing identical task_started is deduplicated (no duplicate event).
        actor.handle_stdout_line(&task_started).await;
        assert!(drain_bg(&mut rx).is_empty());

        // 4. CronCreate + non-error tool_result adds a cron item alongside the subagent.
        actor
            .handle_stdout_line(
                &json!({
                    "type": "assistant",
                    "message": {
                        "role": "assistant",
                        "content": [{
                            "type": "tool_use",
                            "id": "toolu_cron_1",
                            "name": "CronCreate",
                            "input": { "cron": "*/5 * * * *", "prompt": "Patrol CI" }
                        }]
                    }
                })
                .to_string(),
            )
            .await;
        assert!(drain_bg(&mut rx).is_empty(), "cron must wait for tool_result");
        actor
            .handle_stdout_line(
                &json!({
                    "type": "user",
                    "message": {
                        "role": "user",
                        "content": [{
                            "type": "tool_result",
                            "tool_use_id": "toolu_cron_1",
                            "is_error": false,
                            "content": "{\"id\":\"cron-job-1\"}"
                        }]
                    }
                })
                .to_string(),
            )
            .await;
        let snaps = drain_bg(&mut rx);
        assert_eq!(snaps.len(), 1);
        assert_eq!(snaps[0].len(), 2);
        let cron_item = snaps[0].iter().find(|i| i.kind == "cron").expect("cron item");
        assert_eq!(cron_item.id, "cron-job-1");
        assert_eq!(cron_item.label, "Cron: */5 * * * *");
        assert_eq!(cron_item.detail.as_deref(), Some("Patrol CI"));

        // 5. Completing subagent removes it, leaving only cron; deleting cron emits empty [].
        actor
            .handle_stdout_line(
                &json!({
                    "type": "system",
                    "subtype": "task_notification",
                    "task_id": "task-sub-1",
                    "status": "completed"
                })
                .to_string(),
            )
            .await;
        let snaps = drain_bg(&mut rx);
        assert_eq!(snaps.len(), 1);
        assert_eq!(snaps[0].len(), 1);
        assert_eq!(snaps[0][0].id, "cron-job-1");

        actor
            .handle_stdout_line(
                &json!({
                    "type": "assistant",
                    "message": {
                        "role": "assistant",
                        "content": [{
                            "type": "tool_use",
                            "id": "toolu_cron_del_1",
                            "name": "CronDelete",
                            "input": { "id": "cron-job-1" }
                        }]
                    }
                })
                .to_string(),
            )
            .await;
        actor
            .handle_stdout_line(
                &json!({
                    "type": "user",
                    "message": {
                        "role": "user",
                        "content": [{
                            "type": "tool_result",
                            "tool_use_id": "toolu_cron_del_1",
                            "is_error": false,
                            "content": "deleted"
                        }]
                    }
                })
                .to_string(),
            )
            .await;
        let snaps = drain_bg(&mut rx);
        assert_eq!(snaps.len(), 1);
        assert!(snaps[0].is_empty(), "last item removal must emit empty []");

        // 6. ScheduleWakeup timer emits kind="timer" and clears when process stops / EOFs.
        actor
            .handle_stdout_line(
                &json!({
                    "type": "assistant",
                    "message": {
                        "role": "assistant",
                        "content": [{
                            "type": "tool_use",
                            "id": "toolu_wake_1",
                            "name": "ScheduleWakeup",
                            "input": { "delaySeconds": 90, "reason": "Recheck deploy" }
                        }]
                    }
                })
                .to_string(),
            )
            .await;
        actor
            .handle_stdout_line(
                &json!({
                    "type": "user",
                    "message": {
                        "role": "user",
                        "content": [{
                            "type": "tool_result",
                            "tool_use_id": "toolu_wake_1",
                            "is_error": false,
                            "content": "scheduled"
                        }]
                    }
                })
                .to_string(),
            )
            .await;
        let snaps = drain_bg(&mut rx);
        assert_eq!(snaps.len(), 1);
        assert_eq!(snaps[0][0].kind, "timer");
        assert_eq!(snaps[0][0].label, "Wakeup (90s)");
        assert_eq!(snaps[0][0].detail.as_deref(), Some("Recheck deploy"));

        actor.stop_live_process(true).await;
        let snaps = drain_bg(&mut rx);
        assert_eq!(snaps.len(), 1);
        assert!(snaps[0].is_empty(), "stop_live_process must emit empty []");
    }
}
