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
    AgentEvent, AgentQuestionOption, AgentSessionStatus, HeadlessSandboxConfig, MachineToHub,
};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio::sync::{mpsc, OwnedSemaphorePermit};
use tokio::time::Instant;

use crate::acp::SessionCommand;
use crate::headless_agent::{spawn_error_message, HeadlessSessionHandle};

/// Default idle timeout after which an idle warm `claude` child process is
/// gracefully closed (0 MB RAM) while the session actor remains alive with its
/// `cli_session_id` for transparent `--resume` on the next prompt.
pub const DEFAULT_IDLE_RELEASE_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// Grace window to wait after sending a `control_request` `interrupt` (and again
/// after sending `SIGINT`) before force-killing an unresponsive child process.
const DEFAULT_INTERRUPT_GRACE: Duration = Duration::from_secs(3);

/// Maximum time to wait for a child process to exit cleanly after closing stdin
/// during idle auto-release before escalating to `kill()`.
const IDLE_SHUTDOWN_GRACE: Duration = Duration::from_secs(2);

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
For interactive UI wireframes, prototypes, dashboards, SVG diagrams, or playgrounds, write a \
self-contained HTML file (inline CSS + vanilla JS, zero external CDN dependencies; call \
`window.offdesk.sendPrompt(\"...\")` on interactive buttons/choices to send selections back) \
and push it live to the Artifact Stage with `offdesk artifact push ./file.html --title \"Title\"` \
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
#[allow(clippy::too_many_arguments)]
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
    spawn_claude_stream_json_session_with_timeouts(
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
        outbound,
    )
}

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
        outbound,
        ended: ended.clone(),
        live: None,
        active_turn: false,
        active_turn_permit: None,
        pending_permission: None,
        pending_cancel: None,
        turn_state: TurnParseState::default(),
        next_control_req_id: 1,
        pending_control_requests: HashMap::new(),
        queued_prompts: VecDeque::new(),
        idle_deadline: None,
        bg_tasks: ClaudeBackgroundTaskTracker::default(),
    };
    tokio::spawn(actor.run(cmd_rx));

    HeadlessSessionHandle { cmd_tx, ended }
}

struct LiveProcess {
    child: Child,
    stdin: ChildStdin,
    line_rx: mpsc::Receiver<Option<String>>,
    stderr_task: tokio::task::JoinHandle<String>,
}

struct PendingPermission {
    request_id: String,
    tool_use_id: Option<String>,
    input: Value,
}

struct PendingCancel {
    deadline: Instant,
    sent_sigint: bool,
}

#[derive(Debug)]
enum OutgoingControlKind {
    SetModel(String),
    Interrupt,
}

#[derive(Default)]
struct TurnParseState {
    saw_stream_text: bool,
    saw_stream_thinking: bool,
    streamed_tool_ids: HashSet<String>,
    saw_turn_end: bool,
}

/// Tracks live Claude Code background tasks, scheduled wakeups/crons, and in-flight
/// foreground tool calls so idle-release NEVER kills a child process while async work
/// (e.g. `run_in_background: true` Bash/Agent subagents, `CronCreate`, `ScheduleWakeup`,
/// or `system.task_started`) is still running inside it.
#[derive(Default, Debug)]
struct ClaudeBackgroundTaskTracker {
    /// Active background `task_id` / `tool_use_id` values waiting for completion.
    bg_tasks: HashSet<String>,
    /// Active recurring `CronCreate` jobs (`CronDelete` decrements).
    cron_count: usize,
    /// Pending one-shot `ScheduleWakeup` / `Monitor` waits.
    pending_wakeups: usize,
    /// In-flight tool calls in the current turn (cleared on `tool_result` or `result`).
    active_tool_calls: HashSet<String>,
}

impl ClaudeBackgroundTaskTracker {
    fn has_active_work(&self) -> bool {
        !self.bg_tasks.is_empty()
            || self.cron_count > 0
            || self.pending_wakeups > 0
            || !self.active_tool_calls.is_empty()
    }

    fn clear_all(&mut self) {
        self.bg_tasks.clear();
        self.cron_count = 0;
        self.pending_wakeups = 0;
        self.active_tool_calls.clear();
    }

    fn clear_in_flight_tools(&mut self) {
        self.active_tool_calls.clear();
    }

    fn on_autonomous_turn_started(&mut self) {
        if self.pending_wakeups > 0 {
            self.pending_wakeups -= 1;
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

    fn observe_frame(&mut self, value: &Value) {
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        match kind {
            "system" => {
                let subtype = value.get("subtype").and_then(Value::as_str).unwrap_or("");
                match subtype {
                    "task_started" => {
                        if let Some(id) = value.get("task_id").and_then(Value::as_str) {
                            if !id.is_empty() {
                                self.bg_tasks.insert(id.to_string());
                            }
                        }
                        if let Some(id) = value.get("tool_use_id").and_then(Value::as_str) {
                            if !id.is_empty() {
                                self.bg_tasks.insert(id.to_string());
                            }
                        }
                    }
                    "task_notification" => {
                        if let Some(id) = value.get("task_id").and_then(Value::as_str) {
                            self.bg_tasks.remove(id);
                        }
                        if let Some(id) = value.get("tool_use_id").and_then(Value::as_str) {
                            self.bg_tasks.remove(id);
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
                            self.bg_tasks.insert(id.to_string());
                        }
                        match name {
                            "CronCreate" => {
                                self.cron_count = self.cron_count.saturating_add(1);
                            }
                            "CronDelete" => {
                                self.cron_count = self.cron_count.saturating_sub(1);
                            }
                            "ScheduleWakeup" | "Monitor" => {
                                self.pending_wakeups = self.pending_wakeups.saturating_add(1);
                            }
                            "TaskStop" => {
                                if let Some(tid) = input
                                    .and_then(|i| i.get("task_id"))
                                    .and_then(Value::as_str)
                                {
                                    self.bg_tasks.remove(tid);
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
            "user" => {
                if let Some(text) = value
                    .get("message")
                    .and_then(|m| m.get("content"))
                    .and_then(Value::as_str)
                {
                    if text.contains("<task-notification>") {
                        if let Some(tid) = extract_xml_tag(text, "task-id") {
                            self.bg_tasks.remove(tid);
                        }
                        if let Some(uid) = extract_xml_tag(text, "tool-use-id") {
                            self.bg_tasks.remove(uid);
                        }
                    }
                }
            }
            _ => {}
        }
    }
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
    outbound: mpsc::Sender<MachineToHub>,
    ended: Arc<AtomicBool>,
    live: Option<LiveProcess>,
    active_turn: bool,
    active_turn_permit: Option<OwnedSemaphorePermit>,
    pending_permission: Option<PendingPermission>,
    pending_cancel: Option<PendingCancel>,
    turn_state: TurnParseState,
    next_control_req_id: u64,
    pending_control_requests: HashMap<String, OutgoingControlKind>,
    queued_prompts: VecDeque<(String, Option<String>)>,
    idle_deadline: Option<Instant>,
    bg_tasks: ClaudeBackgroundTaskTracker,
}

impl ClaudeStreamJsonActor {
    async fn run(mut self, mut cmd_rx: mpsc::Receiver<SessionCommand>) {
        // Ready immediately — no cold npx handshake.
        self.send_update(
            Some(AgentSessionStatus::Idle),
            self.cli_session_id.clone(),
            self.model_id.clone(),
        )
        .await;

        loop {
            let idle_deadline = self.idle_deadline;
            let cancel_deadline = self.pending_cancel.as_ref().map(|c| c.deadline);

            tokio::select! {
                maybe_cmd = cmd_rx.recv() => {
                    match maybe_cmd {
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
                        Some(Some(line)) => {
                            self.handle_stdout_line(&line).await;
                        }
                        Some(None) | None => {
                            self.handle_child_eof().await;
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
            SessionCommand::Kill => {
                // Handled in the main select loop.
            }
        }
    }

    async fn start_prompt_turn(&mut self, text: String, system_prompt_delta: Option<String>) {
        self.idle_deadline = None;
        self.pending_cancel = None;
        self.turn_state = TurnParseState::default();

        self.emit(AgentEvent::UserMessage { text: text.clone() })
            .await;
        self.send_update(Some(AgentSessionStatus::Working), None, None)
            .await;

        if self.sandbox.is_some() && self.active_turn_permit.is_none() {
            let sem = crate::bwrap_sandbox::headless_turn_semaphore().clone();
            match sem.acquire_owned().await {
                Ok(permit) => {
                    self.active_turn_permit = Some(permit);
                }
                Err(_) => {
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
            if let Err(err_msg) = self.spawn_child() {
                self.active_turn_permit = None;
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
        let user_frame = self.build_user_frame(&prompt_content);

        if let Err(first_err) = self.write_json_line(&user_frame).await {
            tracing::warn!(
                session_id = %self.session_id,
                "failed to write user prompt to warm claude process ({first_err}); respawning"
            );
            self.stop_live_process(true).await;
            if let Err(err_msg) = self.spawn_child() {
                self.active_turn_permit = None;
                self.emit(AgentEvent::Error { message: err_msg }).await;
                self.emit(AgentEvent::TurnEnded {
                    stop_reason: "error".to_string(),
                })
                .await;
                self.send_update(Some(AgentSessionStatus::Idle), None, None)
                    .await;
                return;
            }
            let retry_frame = self.build_user_frame(&prompt_content);
            if let Err(second_err) = self.write_json_line(&retry_frame).await {
                self.stop_live_process(true).await;
                self.active_turn_permit = None;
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

    fn build_user_frame(&self, content: &str) -> Value {
        let mut obj = serde_json::Map::new();
        obj.insert("type".to_string(), json!("user"));
        obj.insert(
            "message".to_string(),
            json!({
                "role": "user",
                "content": content,
            }),
        );
        if let Some(ref sid) = self.cli_session_id {
            if !sid.is_empty() {
                obj.insert("session_id".to_string(), json!(sid));
            }
        }
        Value::Object(obj)
    }

    async fn handle_set_model(&mut self, model_id: String) {
        self.model_id = Some(model_id.clone());
        let (base_model, _effort) = split_model_and_effort(&model_id);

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
            if !self.active_turn && self.pending_permission.is_none() {
                self.arm_idle_timer();
            }
        }

        self.send_update(None, None, Some(model_id)).await;
    }

    async fn handle_cancel(&mut self) {
        self.queued_prompts.clear();

        // If waiting on a tool approval, reject it so Claude can unwind cleanly.
        if let Some(pending) = self.pending_permission.take() {
            let resp = build_can_use_tool_deny_response(
                &pending.request_id,
                pending.tool_use_id.as_deref(),
                "User cancelled this request.",
            );
            let _ = self.write_json_line(&resp).await;
            self.emit(AgentEvent::QuestionResolved {
                request_id: pending.request_id,
            })
            .await;
        }

        if !self.active_turn {
            return;
        }

        if self.live.is_none() {
            self.finish_cancelled_turn().await;
            return;
        }

        if let Some(ref mut pending_cancel) = self.pending_cancel {
            // A second Cancel while already waiting escalates immediately to SIGINT.
            if !pending_cancel.sent_sigint {
                if let Some(ref live) = self.live {
                    send_sigint(&live.child);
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
                send_sigint(&live.child);
            }
            cancel.sent_sigint = true;
            cancel.deadline = Instant::now() + self.interrupt_grace;
            self.pending_cancel = Some(cancel);
        } else {
            tracing::warn!(
                session_id = %self.session_id,
                "claude child did not settle after interrupt + SIGINT; killing child"
            );
            self.stop_live_process(true).await;
            self.finish_cancelled_turn().await;
        }
    }

    async fn finish_cancelled_turn(&mut self) {
        self.active_turn = false;
        self.active_turn_permit = None;
        self.pending_cancel = None;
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
        let Some(pending) = self.pending_permission.take() else {
            tracing::warn!(
                session_id = %self.session_id,
                request_id = %request_id,
                "answer for a permission request that is not pending"
            );
            return;
        };
        if pending.request_id != request_id {
            self.pending_permission = Some(pending);
            return;
        }

        let is_allow = option_id
            .as_deref()
            .map(|opt| {
                let lower = opt.to_ascii_lowercase();
                lower == "allow" || lower.starts_with("allow")
            })
            .unwrap_or(false);

        let response_frame = if is_allow {
            build_can_use_tool_allow_response(
                &pending.request_id,
                pending.tool_use_id.as_deref(),
                pending.input,
            )
        } else {
            let reason = text
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("User denied this action.");
            build_can_use_tool_deny_response(
                &pending.request_id,
                pending.tool_use_id.as_deref(),
                reason,
            )
        };

        if let Err(err) = self.write_json_line(&response_frame).await {
            tracing::warn!(
                session_id = %self.session_id,
                request_id = %request_id,
                "failed to write control_response to claude stdin: {err}"
            );
        }

        self.emit(AgentEvent::QuestionResolved { request_id }).await;
        if self.active_turn {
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
            || self.pending_permission.is_some()
            || self.live.is_none()
            || self.bg_tasks.has_active_work()
        {
            if self.bg_tasks.has_active_work() {
                tracing::debug!(
                    session_id = %self.session_id,
                    bg_tasks = self.bg_tasks.bg_tasks.len(),
                    crons = self.bg_tasks.cron_count,
                    wakeups = self.bg_tasks.pending_wakeups,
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

    async fn handle_child_eof(&mut self) {
        let Some(live) = self.live.take() else {
            return;
        };
        self.idle_deadline = None;
        self.bg_tasks.clear_all();
        self.pending_control_requests.clear();

        let mut child = live.child;
        drop(live.stdin);
        let exit_status = child.wait().await.ok();
        let stderr_text = live.stderr_task.await.unwrap_or_default();

        if let Some(pending) = self.pending_permission.take() {
            self.emit(AgentEvent::QuestionResolved {
                request_id: pending.request_id,
            })
            .await;
        }

        if self.active_turn {
            self.active_turn = false;
            self.active_turn_permit = None;
            let was_cancelling = self.pending_cancel.take().is_some();

            if was_cancelling {
                if !self.turn_state.saw_turn_end {
                    self.emit(AgentEvent::TurnEnded {
                        stop_reason: "cancelled".to_string(),
                    })
                    .await;
                }
            } else if !self.turn_state.saw_turn_end {
                let failed = exit_status.map(|s| !s.success()).unwrap_or(true);
                if failed {
                    let msg = if stderr_text.trim().is_empty() {
                        format!(
                            "{} exited with status {:?}",
                            self.binary,
                            exit_status.and_then(|s| s.code())
                        )
                    } else {
                        stderr_text.trim().to_string()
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

        // Capture session_id from any frame that carries one.
        let mut new_sid: Option<String> = None;
        if let Some(sid) = value.get("session_id").and_then(Value::as_str) {
            if !sid.is_empty() && self.cli_session_id.as_deref() != Some(sid) {
                self.cli_session_id = Some(sid.to_string());
                new_sid = Some(sid.to_string());
            }
        }

        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        self.bg_tasks.observe_frame(&value);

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
            self.bg_tasks.on_autonomous_turn_started();
            self.send_update(Some(AgentSessionStatus::Working), new_sid.take(), None)
                .await;
        } else if self.idle_deadline.is_some() {
            // Any live stdout traffic refreshes (or disarms, if bg work is now active)
            // the idle release countdown so an active child is never killed prematurely.
            self.arm_idle_timer();
        }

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
                    if self
                        .pending_permission
                        .as_ref()
                        .is_some_and(|p| p.request_id == req_id)
                    {
                        self.pending_permission = None;
                        self.emit(AgentEvent::QuestionResolved {
                            request_id: req_id.to_string(),
                        })
                        .await;
                        let status = if self.active_turn {
                            AgentSessionStatus::Working
                        } else {
                            AgentSessionStatus::Idle
                        };
                        self.send_update(Some(status), None, None).await;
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
            "system" => {
                let mut new_model: Option<String> = None;
                if value.get("subtype").and_then(Value::as_str) == Some("init") {
                    if let Some(model) = value.get("model").and_then(Value::as_str) {
                        if !model.is_empty() && self.model_id.as_deref() != Some(model) {
                            self.model_id = Some(model.to_string());
                            new_model = Some(model.to_string());
                        }
                    }
                }
                if new_sid.is_some() || new_model.is_some() {
                    self.send_update(None, new_sid, new_model).await;
                }
                return;
            }
            _ => {
                if let Some(sid) = new_sid {
                    self.send_update(None, Some(sid), None).await;
                }
            }
        }

        let events = parse_claude_stream_events(&value, &mut self.turn_state, self.pending_cancel.is_some());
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
            self.bg_tasks.clear_in_flight_tools();
            if let Some(pending) = self.pending_permission.take() {
                self.emit(AgentEvent::QuestionResolved {
                    request_id: pending.request_id,
                })
                .await;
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

            if self.auto_run {
                let resp = build_can_use_tool_allow_response(
                    request_id,
                    tool_use_id.as_deref(),
                    input,
                );
                let _ = self.write_json_line(&resp).await;
                return;
            }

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

            // Do not idle-release while waiting for user approval.
            self.idle_deadline = None;
            self.pending_permission = Some(PendingPermission {
                request_id: request_id.to_string(),
                tool_use_id,
                input,
            });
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

    fn spawn_child(&mut self) -> Result<(), String> {
        let mut cmd = self.build_command()?;
        let mut child = cmd
            .spawn()
            .map_err(|err| spawn_error_message(&self.binary, &self.cwd, &err))?;

        let stdin = child.stdin.take().expect("stdin was piped");
        let stdout = child.stdout.take().expect("stdout was piped");
        let stderr = child.stderr.take().expect("stderr was piped");

        let (line_tx, line_rx) = mpsc::channel::<Option<String>>(256);
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if line_tx.send(Some(line)).await.is_err() {
                    return;
                }
            }
            let _ = line_tx.send(None).await;
        });

        let stderr_task = tokio::spawn(async move {
            let mut buf = String::new();
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if buf.len() < 4096 {
                    if !buf.is_empty() {
                        buf.push('\n');
                    }
                    buf.push_str(&line);
                }
            }
            buf
        });

        self.live = Some(LiveProcess {
            child,
            stdin,
            line_rx,
            stderr_task,
        });
        Ok(())
    }

    fn build_claude_args(&self) -> Vec<String> {
        let mut args = vec![
            "--print".to_string(),
            "--input-format".to_string(),
            "stream-json".to_string(),
            "--output-format".to_string(),
            "stream-json".to_string(),
            "--verbose".to_string(),
            "--include-partial-messages".to_string(),
        ];

        if self.auto_run {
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
        let mut line = serde_json::to_vec(value).map_err(|e| e.to_string())?;
        line.push(b'\n');
        live.stdin
            .write_all(&line)
            .await
            .map_err(|e| e.to_string())?;
        live.stdin.flush().await.map_err(|e| e.to_string())?;
        Ok(())
    }

    async fn stop_live_process(&mut self, force_kill: bool) {
        self.idle_deadline = None;
        self.bg_tasks.clear_all();
        self.pending_control_requests.clear();
        let Some(mut live) = self.live.take() else {
            return;
        };
        // Closing stdin signals a clean EOF to Claude Code.
        drop(live.stdin);

        if force_kill {
            let _ = live.child.kill().await;
            let _ = live.child.wait().await;
        } else {
            match tokio::time::timeout(IDLE_SHUTDOWN_GRACE, live.child.wait()).await {
                Ok(_) => {}
                Err(_) => {
                    let _ = live.child.kill().await;
                    let _ = live.child.wait().await;
                }
            }
        }
        live.stderr_task.abort();
    }

    fn arm_idle_timer(&mut self) {
        if self.active_turn
            || self.pending_permission.is_some()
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
    }
}

async fn next_live_line(live: &mut Option<LiveProcess>) -> Option<Option<String>> {
    match live.as_mut() {
        Some(proc) => proc.line_rx.recv().await,
        None => std::future::pending().await,
    }
}

async fn sleep_optional(deadline: Option<Instant>) {
    match deadline {
        Some(d) => tokio::time::sleep_until(d).await,
        None => std::future::pending().await,
    }
}

#[cfg(unix)]
fn send_sigint(child: &Child) {
    if let Some(pid) = child.id() {
        unsafe {
            libc::kill(pid as libc::pid_t, libc::SIGINT);
        }
    }
}

#[cfg(not(unix))]
fn send_sigint(_child: &Child) {}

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
            if let Some(blocks) = value
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(Value::as_array)
            {
                for block in blocks {
                    match block.get("type").and_then(Value::as_str) {
                        Some("text") if !state.saw_stream_text => {
                            if let Some(text) = block.get("text").and_then(Value::as_str) {
                                if !text.is_empty() {
                                    events.push(AgentEvent::AgentMessageChunk {
                                        text: text.to_string(),
                                    });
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
            if is_error && !cancelling {
                let message = value
                    .get("result")
                    .and_then(Value::as_str)
                    .unwrap_or("Claude returned an error")
                    .to_string();
                events.push(AgentEvent::Error { message });
            }
            let stop_reason = value
                .get("stop_reason")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| {
                    if cancelling {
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
import sys
import threading

log_path = os.environ["MOCK_CLAUDE_LOG"]
pid = os.getpid()
session_id = "claude-sess-42"
for i, arg in enumerate(sys.argv):
    if arg == "--resume" and i + 1 < len(sys.argv):
        session_id = sys.argv[i + 1]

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
pending_perm_id = None
model = "claude-sonnet-4-6"
for i, arg in enumerate(sys.argv):
    if arg == "--model" and i + 1 < len(sys.argv):
        model = sys.argv[i + 1]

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
        if resp.get("request_id") == pending_perm_id:
            inner = resp.get("response", {})
            behavior = inner.get("behavior", "deny")
            pending_perm_id = None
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

        if text == "needs_permission":
            pending_turn = text
            pending_perm_id = "perm-req-1"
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
                "request_id": pending_perm_id,
                "request": {
                    "subtype": "can_use_tool",
                    "tool_name": "Bash",
                    "tool_use_id": "toolu_perm_1",
                    "input": {"command": "echo hello"},
                    "decision_reason": "Shell execution requires approval",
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

    #[test]
    fn build_claude_args_includes_all_required_flags() {
        let (tx, _rx) = mpsc::channel(8);
        let actor = ClaudeStreamJsonActor {
            session_id: "s-1".to_string(),
            binary: "/usr/local/bin/claude".to_string(),
            cwd: "/tmp".to_string(),
            auto_run: true,
            cli_session_id: Some("sid-99".to_string()),
            model_id: Some("claude-opus-4-6".to_string()),
            seq: 0,
            env_vars: HashMap::new(),
            system_prompt_extra: Some("Be concise.".to_string()),
            sandbox: None,
            idle_release_timeout: DEFAULT_IDLE_RELEASE_TIMEOUT,
            interrupt_grace: DEFAULT_INTERRUPT_GRACE,
            outbound: tx,
            ended: Arc::new(AtomicBool::new(false)),
            live: None,
            active_turn: false,
            active_turn_permit: None,
            pending_permission: None,
            pending_cancel: None,
            turn_state: TurnParseState::default(),
            next_control_req_id: 1,
            pending_control_requests: HashMap::new(),
            queued_prompts: VecDeque::new(),
            idle_deadline: None,
            bg_tasks: ClaudeBackgroundTaskTracker::default(),
        };

        let args = actor.build_claude_args();
        assert!(args.contains(&"--print".to_string()));
        assert!(args.windows(2).any(|w| w == ["--input-format", "stream-json"]));
        assert!(args.windows(2).any(|w| w == ["--output-format", "stream-json"]));
        assert!(args.contains(&"--verbose".to_string()));
        assert!(args.contains(&"--include-partial-messages".to_string()));
        assert!(args.windows(2).any(|w| w == ["--permission-mode", "bypassPermissions"]));
        assert!(args.windows(2).any(|w| w == ["--resume", "sid-99"]));
        assert!(args.windows(2).any(|w| w == ["--model", "claude-opus-4-6"]));
        assert!(args.windows(2).any(|w| w == ["--append-system-prompt", "Be concise."]));

        // Verify optional `model::effort` syntax splits cleanly into `--model` + `--effort`.
        let mut with_effort = actor;
        with_effort.model_id = Some("claude-opus-4-6::high".to_string());
        let effort_args = with_effort.build_claude_args();
        assert!(effort_args.windows(2).any(|w| w == ["--model", "claude-opus-4-6"]));
        assert!(effort_args.windows(2).any(|w| w == ["--effort", "high"]));
    }

    #[test]
    fn offdesk_terminal_id_is_exempt_from_redaction_and_vault_prompt() {
        let (tx, _rx) = mpsc::channel(8);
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
        let actor = ClaudeStreamJsonActor {
            session_id: "s-env".to_string(),
            binary: "/usr/local/bin/claude".to_string(),
            cwd: "/tmp".to_string(),
            auto_run: true,
            cli_session_id: None,
            model_id: None,
            seq: 0,
            env_vars: env_vars.clone(),
            system_prompt_extra: None,
            sandbox: None,
            idle_release_timeout: DEFAULT_IDLE_RELEASE_TIMEOUT,
            interrupt_grace: DEFAULT_INTERRUPT_GRACE,
            outbound: tx,
            ended: Arc::new(AtomicBool::new(false)),
            live: None,
            active_turn: false,
            active_turn_permit: None,
            pending_permission: None,
            pending_cancel: None,
            turn_state: TurnParseState::default(),
            next_control_req_id: 1,
            pending_control_requests: HashMap::new(),
            queued_prompts: VecDeque::new(),
            idle_deadline: None,
            bg_tasks: ClaudeBackgroundTaskTracker::default(),
        };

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
        let (tx, mut rx) = mpsc::channel(32);
        let mut actor = ClaudeStreamJsonActor {
            session_id: "s-auto".to_string(),
            binary: "/usr/local/bin/claude".to_string(),
            cwd: "/tmp".to_string(),
            auto_run: true,
            cli_session_id: Some("cli-1".to_string()),
            model_id: None,
            seq: 0,
            env_vars: HashMap::new(),
            system_prompt_extra: None,
            sandbox: None,
            idle_release_timeout: Duration::from_secs(60),
            interrupt_grace: DEFAULT_INTERRUPT_GRACE,
            outbound: tx,
            ended: Arc::new(AtomicBool::new(false)),
            live: None,
            active_turn: false,
            active_turn_permit: None,
            pending_permission: None,
            pending_cancel: None,
            turn_state: TurnParseState::default(),
            next_control_req_id: 1,
            pending_control_requests: HashMap::new(),
            queued_prompts: VecDeque::new(),
            idle_deadline: Some(Instant::now() + Duration::from_secs(5)),
            bg_tasks: ClaudeBackgroundTaskTracker::default(),
        };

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

        // 2. system task_started also tracks task_id
        tracker.observe_frame(&json!({
            "type": "system",
            "subtype": "task_started",
            "task_id": "task-42",
            "tool_use_id": "toolu_bg_bash"
        }));
        assert!(tracker.has_active_work());

        // 3. XML <task-notification> clears both task-id and tool-use-id
        tracker.observe_frame(&json!({
            "type": "user",
            "message": {
                "role": "user",
                "content": "<task-notification>\n<task-id>task-42</task-id>\n<tool-use-id>toolu_bg_bash</tool-use-id>\n</task-notification>"
            }
        }));
        assert!(!tracker.has_active_work());

        // 4. CronCreate / CronDelete lifecycle
        tracker.observe_frame(&json!({
            "type": "assistant",
            "message": {
                "role": "assistant",
                "content": [{"type": "tool_use", "id": "toolu_cron1", "name": "CronCreate", "input": {}}]
            }
        }));
        assert!(tracker.has_active_work());
        tracker.observe_frame(&json!({
            "type": "assistant",
            "message": {
                "role": "assistant",
                "content": [{"type": "tool_use", "id": "toolu_cron_del", "name": "CronDelete", "input": {}}]
            }
        }));
        assert!(!tracker.has_active_work());
    }
}
