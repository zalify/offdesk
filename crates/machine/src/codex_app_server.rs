//! Persistent structured JSON-RPC driver for `codex app-server`.
//!
//! Spawns `codex app-server` over stdio (newline-delimited JSON-RPC 2.0) and
//! keeps a single warm child process alive across turns for a session:
//! - Handshake: `initialize` -> response -> `initialized` notification.
//! - Thread lifecycle: `thread/resume` (with fallback to `thread/start`) or
//!   `thread/start`, reporting `thread.id` as `acp_session_id`.
//! - Zero-restart model & reasoning-effort switching via `turn/start` params
//!   (`model`, `effort`), supporting `<model>`, `<model>::<effort>`, and
//!   `<model>@<effort>`.
//! - Streaming notifications (`item/agentMessage/delta`,
//!   `item/reasoning/summaryTextDelta`, `item/reasoning/textDelta`,
//!   `item/started`, `item/completed`, `turn/completed`, `error`) mapped into
//!   the normalized `AgentEvent` wire protocol.
//! - Native server-initiated approval and user-input requests
//!   (`item/commandExecution/requestApproval`, `item/fileChange/requestApproval`,
//!   `execCommandApproval`, `applyPatchApproval`, `item/tool/requestUserInput`,
//!   `mcpServer/elicitation/request`) surfaced as `AgentEvent::Question` and
//!   answered via `SessionCommand::Answer`.
//! - Non-destructive cancellation via `turn/interrupt`.
//! - Serverless-style idle auto-release: after `idle_release_timeout` (default
//!   15 minutes) with no active turn and no pending approvals, the child
//!   process is gracefully shut down while retaining `thread_id` in the actor;
//!   the next prompt transparently respawns and sends `thread/resume`.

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
use tokio::sync::mpsc;

use crate::acp::SessionCommand;
use crate::agent_io::configure_process_group;
use crate::agent_transport::{
    AgentDaemonClient, AgentSpawnSpec, AgentTransport, ReattachSnapshot, RelayedAgentHandle,
};
use crate::headless_agent::{spawn_error_message, HeadlessSessionHandle};

/// Default idle duration before releasing the `codex app-server` child process.
pub const DEFAULT_IDLE_RELEASE_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// Default deadline after `Cancel` before escalating from `turn/interrupt` to
/// process-group termination.
const DEFAULT_CANCEL_ESCALATION_TIMEOUT: Duration = Duration::from_secs(5);

/// Bounded backoff schedule for transient `thread/resume` errors (e.g. closing
/// thread or active writer handoff).
const RESUME_TRANSIENT_BACKOFFS: [Duration; 3] = [
    Duration::from_millis(300),
    Duration::from_millis(600),
    Duration::from_millis(1200),
];

/// Maximum time to wait for `initialize` + `thread/start` / `thread/resume`.
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(60);

/// Cap serialized tool output to keep the hub event log bounded.
const TOOL_CONTENT_CAP: usize = 8 * 1024;

/// Maximum prompts queued while handshaking or while a turn is active.
const MAX_QUEUED_PROMPTS: usize = 16;

/// Spawn a persistent `codex app-server` JSON-RPC session actor.
#[allow(clippy::too_many_arguments, dead_code)]
pub fn spawn_codex_app_server_session(
    session_id: String,
    binary: String,
    cwd: String,
    auto_run: bool,
    resume_acp_session_id: Option<String>,
    requested_model_id: Option<String>,
    initial_seq: u64,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    sandbox: Option<HeadlessSandboxConfig>,
    outbound: mpsc::Sender<MachineToHub>,
) -> HeadlessSessionHandle {
    spawn_codex_app_server_session_with_daemon(
        session_id,
        binary,
        cwd,
        auto_run,
        resume_acp_session_id,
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
pub(crate) fn spawn_codex_app_server_session_with_daemon(
    session_id: String,
    binary: String,
    cwd: String,
    auto_run: bool,
    resume_acp_session_id: Option<String>,
    requested_model_id: Option<String>,
    initial_seq: u64,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    sandbox: Option<HeadlessSandboxConfig>,
    agent_daemon: Option<AgentDaemonClient>,
    outbound: mpsc::Sender<MachineToHub>,
) -> HeadlessSessionHandle {
    spawn_codex_app_server_session_inner(
        session_id,
        binary,
        cwd,
        auto_run,
        resume_acp_session_id,
        requested_model_id,
        initial_seq,
        env_vars,
        system_prompt_extra,
        sandbox,
        DEFAULT_IDLE_RELEASE_TIMEOUT,
        DEFAULT_CANCEL_ESCALATION_TIMEOUT,
        agent_daemon,
        None,
        None,
        outbound,
    )
}

/// Reattach to an existing `codex app-server` session managed by `agent-daemon`.
pub(crate) fn reattach_codex_app_server_session(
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
        .unwrap_or_else(|| "codex".to_string());
    let mut env_vars = HashMap::new();
    if let Some(ref tid) = meta.linked_terminal_id {
        env_vars.insert("OFFDESK_TERMINAL_ID".to_string(), tid.clone());
        env_vars.insert("OFFDESK_SESSION".to_string(), tid.clone());
    }
    let next_rpc_id = meta.max_client_rpc_id.saturating_add(1).max(1);
    let srv = RunningServer {
        transport: AgentTransport::Relayed(handle),
        next_rpc_id,
        pending_rpcs: HashMap::new(),
    };
    spawn_codex_app_server_session_inner(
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
        DEFAULT_CANCEL_ESCALATION_TIMEOUT,
        Some(agent_daemon),
        Some(srv),
        Some(snapshot),
        outbound,
    )
}

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) fn spawn_codex_app_server_session_with_idle_timeout(
    session_id: String,
    binary: String,
    cwd: String,
    auto_run: bool,
    resume_acp_session_id: Option<String>,
    requested_model_id: Option<String>,
    initial_seq: u64,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    sandbox: Option<HeadlessSandboxConfig>,
    idle_release_timeout: Duration,
    outbound: mpsc::Sender<MachineToHub>,
) -> HeadlessSessionHandle {
    spawn_codex_app_server_session_with_timeouts(
        session_id,
        binary,
        cwd,
        auto_run,
        resume_acp_session_id,
        requested_model_id,
        initial_seq,
        env_vars,
        system_prompt_extra,
        sandbox,
        idle_release_timeout,
        DEFAULT_CANCEL_ESCALATION_TIMEOUT,
        outbound,
    )
}

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
fn spawn_codex_app_server_session_with_timeouts(
    session_id: String,
    binary: String,
    cwd: String,
    auto_run: bool,
    resume_acp_session_id: Option<String>,
    requested_model_id: Option<String>,
    initial_seq: u64,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    sandbox: Option<HeadlessSandboxConfig>,
    idle_release_timeout: Duration,
    cancel_escalation_timeout: Duration,
    outbound: mpsc::Sender<MachineToHub>,
) -> HeadlessSessionHandle {
    spawn_codex_app_server_session_inner(
        session_id,
        binary,
        cwd,
        auto_run,
        resume_acp_session_id,
        requested_model_id,
        initial_seq,
        env_vars,
        system_prompt_extra,
        sandbox,
        idle_release_timeout,
        cancel_escalation_timeout,
        None,
        None,
        None,
        outbound,
    )
}

#[allow(clippy::too_many_arguments)]
fn spawn_codex_app_server_session_inner(
    session_id: String,
    binary: String,
    cwd: String,
    auto_run: bool,
    resume_acp_session_id: Option<String>,
    requested_model_id: Option<String>,
    initial_seq: u64,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    sandbox: Option<HeadlessSandboxConfig>,
    idle_release_timeout: Duration,
    cancel_escalation_timeout: Duration,
    agent_daemon: Option<AgentDaemonClient>,
    server: Option<RunningServer>,
    reattach_snapshot: Option<ReattachSnapshot>,
    outbound: mpsc::Sender<MachineToHub>,
) -> HeadlessSessionHandle {
    let (cmd_tx, cmd_rx) = mpsc::channel::<SessionCommand>(64);
    let ended = Arc::new(AtomicBool::new(false));
    let initial_ready_emitted = reattach_snapshot.is_some();

    let (current_model, current_effort) = requested_model_id
        .as_deref()
        .map(parse_model_and_effort)
        .unwrap_or((None, None));

    let actor = CodexAppServerActor {
        session_id,
        binary,
        cwd,
        auto_run,
        thread_id: resume_acp_session_id,
        current_model_spec: requested_model_id,
        current_model,
        current_effort,
        previous_model_state: None,
        seq: initial_seq,
        env_vars,
        system_prompt_extra,
        sandbox,
        idle_release_timeout,
        cancel_escalation_timeout,
        agent_daemon,
        reattach_snapshot,
        outbound,
        ended: ended.clone(),
        server,
        active_turn: None,
        pending_approvals: HashMap::new(),
        queued_prompts: VecDeque::new(),
        bg_work: CodexBackgroundWorkTracker::default(),
        last_emitted_background_work: None,
        cancel_deadline: None,
        initial_ready_emitted,
    };

    tokio::spawn(actor.run(cmd_rx));

    HeadlessSessionHandle { cmd_tx, ended }
}

/// Parse `<model>`, `<model>::<effort>`, or `<model>@<effort>` into `(model, effort)`.
pub(crate) fn parse_model_and_effort(raw: &str) -> (Option<String>, Option<String>) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (None, None);
    }
    let split = trimmed
        .split_once("::")
        .or_else(|| trimmed.split_once('@'));
    match split {
        Some((model_part, effort_part)) => {
            let model = model_part.trim();
            let effort = effort_part.trim();
            let model = (!model.is_empty()).then(|| model.to_string());
            let effort = (!effort.is_empty()).then(|| effort.to_string());
            (model, effort)
        }
        None => (Some(trimmed.to_string()), None),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum PendingRpc {
    Initialize,
    ThreadStart,
    ThreadResume,
    ThreadUnarchive,
    TurnStart,
    TurnSteer {
        prompt: String,
        system_prompt_delta: Option<String>,
        expected_turn_id: String,
    },
    TurnInterrupt,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct QueuedPrompt {
    text: String,
    system_prompt_delta: Option<String>,
    already_emitted_user_msg: bool,
}

const CODEX_BG_LABEL_MAX_CHARS: usize = 96;
const CODEX_BG_DETAIL_MAX_CHARS: usize = 160;

fn codex_now_epoch_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn clean_codex_bg_text(raw: &str, max_chars: usize) -> Option<String> {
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

fn short_codex_thread_id(thread_id: &str) -> &str {
    if thread_id.len() > 12 {
        &thread_id[..8]
    } else {
        thread_id
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct CodexChildWorkItem {
    label: String,
    detail: Option<String>,
    started_at_ms: i64,
}

#[derive(Debug, Default)]
struct CodexBackgroundWorkTracker {
    active_child_threads: HashMap<String, CodexChildWorkItem>,
    collab_hints: HashMap<String, (Option<String>, Option<String>)>,
}

impl CodexBackgroundWorkTracker {
    fn upsert_child_thread(
        &mut self,
        thread_id: &str,
        label_hint: Option<String>,
        detail_hint: Option<String>,
    ) {
        let (cached_label, cached_detail) = self
            .collab_hints
            .get(thread_id)
            .cloned()
            .unwrap_or((None, None));
        let label_candidate = label_hint.or(cached_label);
        let detail_candidate = detail_hint.or(cached_detail);

        if let Some(existing) = self.active_child_threads.get_mut(thread_id) {
            if let Some(label) = label_candidate {
                existing.label = label;
            }
            if let Some(detail) = detail_candidate {
                existing.detail = Some(detail);
            }
            return;
        }

        let label = label_candidate
            .unwrap_or_else(|| format!("Subagent {}", short_codex_thread_id(thread_id)));
        self.active_child_threads.insert(
            thread_id.to_string(),
            CodexChildWorkItem {
                label,
                detail: detail_candidate,
                started_at_ms: codex_now_epoch_ms(),
            },
        );
    }

    fn on_child_notification(&mut self, method: &str, thread_id: &str, params: &Value) {
        match method {
            "thread/started" | "turn/started" => {
                let thread = params.get("thread");
                let label_hint = thread
                    .and_then(|t| {
                        t.get("agentNickname")
                            .or_else(|| t.get("nickname"))
                            .or_else(|| t.get("name"))
                            .or_else(|| t.get("title"))
                    })
                    .or_else(|| {
                        params
                            .get("agentNickname")
                            .or_else(|| params.get("nickname"))
                            .or_else(|| params.get("name"))
                    })
                    .and_then(Value::as_str)
                    .and_then(|s| clean_codex_bg_text(s, CODEX_BG_LABEL_MAX_CHARS));
                let detail_hint = thread
                    .and_then(|t| {
                        t.get("preview")
                            .or_else(|| t.get("prompt"))
                            .or_else(|| t.get("agentRole"))
                    })
                    .or_else(|| params.get("prompt"))
                    .and_then(Value::as_str)
                    .and_then(|s| clean_codex_bg_text(s, CODEX_BG_DETAIL_MAX_CHARS));
                self.upsert_child_thread(thread_id, label_hint, detail_hint);
            }
            "turn/completed" => {
                self.active_child_threads.remove(thread_id);
            }
            "thread/closed" => {
                self.active_child_threads.remove(thread_id);
                self.collab_hints.remove(thread_id);
            }
            _ => {}
        }
    }

    fn observe_collab_item(&mut self, item: &Value) {
        if item.get("type").and_then(Value::as_str) != Some("collabAgentToolCall") {
            return;
        }
        let tool = item.get("tool").and_then(Value::as_str).unwrap_or("");
        let label_hint = item
            .get("agentNickname")
            .or_else(|| item.get("nickname"))
            .or_else(|| item.get("receiverName"))
            .and_then(Value::as_str)
            .and_then(|s| clean_codex_bg_text(s, CODEX_BG_LABEL_MAX_CHARS));
        let prompt_hint = item
            .get("prompt")
            .and_then(Value::as_str)
            .and_then(|s| clean_codex_bg_text(s, CODEX_BG_DETAIL_MAX_CHARS));

        let mut target_ids: Vec<String> = Vec::new();
        for key in ["receiverThreadIds", "receiver_thread_ids"] {
            if let Some(arr) = item.get(key).and_then(Value::as_array) {
                for v in arr {
                    if let Some(tid) = v.as_str().filter(|s| !s.is_empty()) {
                        target_ids.push(tid.to_string());
                    }
                }
            }
        }
        for key in ["receiverThreadId", "receiver_thread_id"] {
            if let Some(tid) = item.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()) {
                if !target_ids.iter().any(|x| x == tid) {
                    target_ids.push(tid.to_string());
                }
            }
        }

        if tool == "closeAgent" {
            for tid in &target_ids {
                self.active_child_threads.remove(tid);
                self.collab_hints.remove(tid);
            }
            return;
        }

        for tid in &target_ids {
            let entry = self
                .collab_hints
                .entry(tid.clone())
                .or_insert((None, None));
            if label_hint.is_some() {
                entry.0 = label_hint.clone();
            }
            if prompt_hint.is_some() {
                entry.1 = prompt_hint.clone();
            }
            if let Some(active) = self.active_child_threads.get_mut(tid) {
                if let Some(ref l) = label_hint {
                    active.label = l.clone();
                }
                if let Some(ref d) = prompt_hint {
                    active.detail = Some(d.clone());
                }
            }
        }

        if let Some(states) = item
            .get("agentsStates")
            .or_else(|| item.get("agents_states"))
            .and_then(Value::as_object)
        {
            for (tid, state_val) in states {
                if tid.is_empty() {
                    continue;
                }
                let status = state_val
                    .get("status")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let msg = state_val
                    .get("message")
                    .and_then(Value::as_str)
                    .and_then(|s| clean_codex_bg_text(s, CODEX_BG_DETAIL_MAX_CHARS));
                match status {
                    "running" | "inProgress" | "in_progress" | "pendingInit" | "pending_init" => {
                        self.upsert_child_thread(
                            tid,
                            label_hint.clone(),
                            msg.or_else(|| prompt_hint.clone()),
                        );
                    }
                    "completed" | "failed" | "errored" | "shutdown" | "closed" | "notFound"
                    | "not_found" => {
                        self.active_child_threads.remove(tid);
                    }
                    _ => {}
                }
            }
        }
    }

    fn snapshot_items(&self) -> Vec<BackgroundWorkItem> {
        let mut items: Vec<BackgroundWorkItem> = self
            .active_child_threads
            .iter()
            .map(|(thread_id, item)| BackgroundWorkItem {
                id: thread_id.clone(),
                kind: "subagent".to_string(),
                label: item.label.clone(),
                status: "running".to_string(),
                started_at_ms: Some(item.started_at_ms),
                detail: item.detail.clone(),
            })
            .collect();
        items.sort_by(|a, b| a.id.cmp(&b.id));
        items
    }

    fn has_active_work(&self) -> bool {
        !self.active_child_threads.is_empty()
    }

    fn clear(&mut self) {
        self.active_child_threads.clear();
        self.collab_hints.clear();
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ThreadResumeErrorKind {
    Archived,
    Transient,
    NotFound,
    Other,
}

#[derive(Debug)]
enum ServerRequestKind {
    /// v2 approval (`item/commandExecution/requestApproval`, `item/fileChange/requestApproval`):
    /// responds with `{ "decision": "accept" | "acceptForSession" | "decline" | "cancel" }`.
    V2Approval,
    /// Legacy v1 approval (`execCommandApproval`, `applyPatchApproval`):
    /// responds with `{ "decision": "approved" | "approved_for_session" | "abort" | { "denied": { "rejection": ... } } }`.
    LegacyApproval,
    /// v2 permissions approval (`item/permissions/requestApproval`):
    /// responds with `{ "permissions": ..., "scope": "turn" | "session" }`.
    PermissionsApproval { requested_permissions: Value },
    /// `item/tool/requestUserInput`:
    /// responds with `{ "answers": { "<question_id>": { "answers": [...] } } }`.
    UserInput { question_ids: Vec<String> },
    /// `mcpServer/elicitation/request`:
    /// responds with `{ "action": "accept" | "cancel", "content": ..., "_meta": ... }`.
    McpElicitation,
}

struct PendingServerRequest {
    rpc_id: Value,
    kind: ServerRequestKind,
}

#[derive(Default)]
struct ActiveTurnState {
    turn_id: Option<String>,
    interrupt_requested: bool,
    interrupt_sent: bool,
    emitted_error: bool,
    streamed_agent_message_ids: HashSet<String>,
    streamed_reasoning_ids: HashSet<String>,
    started_tool_ids: HashSet<String>,
    tool_output_buffers: HashMap<String, String>,
}

struct RunningServer {
    transport: AgentTransport,
    next_rpc_id: u64,
    pending_rpcs: HashMap<u64, PendingRpc>,
}

impl RunningServer {
    async fn write_message(&mut self, value: &Value) -> Result<(), String> {
        let line = serde_json::to_vec(value)
            .map_err(|err| format!("failed to serialize JSON-RPC message: {err}"))?;
        self.transport.write_line(&line).await
    }

    async fn write_answer_message(
        &mut self,
        request_id: &str,
        value: &Value,
    ) -> Result<(), String> {
        let line = serde_json::to_vec(value)
            .map_err(|err| format!("failed to serialize JSON-RPC message: {err}"))?;
        if self.transport.is_relayed() {
            self.transport.write_answer_line(request_id, &line).await
        } else {
            self.transport.write_line(&line).await
        }
    }

    async fn send_request(
        &mut self,
        kind: PendingRpc,
        method: &str,
        params: Value,
    ) -> Result<u64, String> {
        let id = self.next_rpc_id;
        self.next_rpc_id += 1;
        self.pending_rpcs.insert(id, kind);
        let res = self
            .write_message(&json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": method,
                "params": params,
            }))
            .await;
        if res.is_err() {
            self.pending_rpcs.remove(&id);
        }
        res.map(|()| id)
    }

    async fn send_notification(&mut self, method: &str, params: Option<Value>) -> Result<(), String> {
        let payload = match params {
            Some(p) => json!({
                "jsonrpc": "2.0",
                "method": method,
                "params": p,
            }),
            None => json!({
                "jsonrpc": "2.0",
                "method": method,
            }),
        };
        self.write_message(&payload).await
    }
}

enum EnsureServerOutcome {
    Ready { cancelled: bool },
    Failed(String),
    Killed,
    Detached,
}

struct CodexAppServerActor {
    session_id: String,
    binary: String,
    cwd: String,
    auto_run: bool,
    thread_id: Option<String>,
    current_model_spec: Option<String>,
    current_model: Option<String>,
    current_effort: Option<String>,
    previous_model_state: Option<(Option<String>, Option<String>, Option<String>)>,
    seq: u64,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    sandbox: Option<HeadlessSandboxConfig>,
    idle_release_timeout: Duration,
    cancel_escalation_timeout: Duration,
    agent_daemon: Option<AgentDaemonClient>,
    reattach_snapshot: Option<ReattachSnapshot>,
    outbound: mpsc::Sender<MachineToHub>,
    ended: Arc<AtomicBool>,
    server: Option<RunningServer>,
    active_turn: Option<ActiveTurnState>,
    pending_approvals: HashMap<String, PendingServerRequest>,
    queued_prompts: VecDeque<QueuedPrompt>,
    bg_work: CodexBackgroundWorkTracker,
    last_emitted_background_work: Option<Vec<BackgroundWorkItem>>,
    cancel_deadline: Option<tokio::time::Instant>,
    initial_ready_emitted: bool,
}

impl CodexAppServerActor {
    async fn sync_background_work(&mut self) {
        let items = self.bg_work.snapshot_items();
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
        if !snapshot.replayed_lines.is_empty() || !snapshot.pending_requests.is_empty() {
            self.active_turn
                .get_or_insert_with(ActiveTurnState::default);
        }
        for line in &snapshot.replayed_lines {
            self.handle_line(line).await;
        }
        for req in &snapshot.pending_requests {
            self.restore_pending_server_request(req);
        }
        if !self.pending_approvals.is_empty() {
            self.active_turn
                .get_or_insert_with(ActiveTurnState::default);
            self.send_update(Some(AgentSessionStatus::Asked), None, None)
                .await;
        }
        snapshot.meta.exited
    }

    async fn run(mut self, mut cmd_rx: mpsc::Receiver<SessionCommand>) {
        if let Some(snapshot) = self.reattach_snapshot.take() {
            if let Some(reason) = self.apply_reattach_snapshot(snapshot).await {
                self.handle_unexpected_eof(Some(reason.clone())).await;
                self.finish_session(&reason).await;
                return;
            }
        } else {
            // Eagerly establish the persistent app-server + thread on session start
            // so `acp_session_id` (thread.id) and `Idle` status are reported immediately.
            match self.ensure_server_ready(&mut cmd_rx).await {
                EnsureServerOutcome::Ready { .. } => {
                    self.initial_ready_emitted = true;
                    self.send_update(
                        Some(AgentSessionStatus::Idle),
                        self.thread_id.clone(),
                        self.current_model_spec.clone(),
                    )
                    .await;
                }
                EnsureServerOutcome::Detached => {
                    self.detach_server().await;
                    self.ended.store(true, Ordering::Release);
                    return;
                }
                EnsureServerOutcome::Killed => {
                    self.shutdown_server().await;
                    self.finish_session("session closed").await;
                    return;
                }
                EnsureServerOutcome::Failed(message) => {
                    tracing::error!(session_id = %self.session_id, "{message}");
                    self.emit(AgentEvent::Error { message }).await;
                    self.send_update(Some(AgentSessionStatus::Error), None, None)
                        .await;
                    self.shutdown_server().await;
                    self.finish_session("startup failed").await;
                    return;
                }
            }
        }

        let idle_sleep = tokio::time::sleep(self.idle_release_timeout);
        tokio::pin!(idle_sleep);
        let mut idle_armed = false;

        loop {
            // Drain the next queued prompt whenever idle.
            if self.active_turn.is_none() && self.pending_approvals.is_empty() {
                if let Some(queued) = self.queued_prompts.pop_front() {
                    idle_armed = false;
                    match self.start_prompt_turn(queued, &mut cmd_rx).await {
                        TurnStartOutcome::Continue => {}
                        TurnStartOutcome::Killed => break,
                        TurnStartOutcome::Detached => {
                            self.detach_server().await;
                            self.ended.store(true, Ordering::Release);
                            return;
                        }
                    }
                    continue;
                }
            }

            let should_arm = self.server.is_some()
                && self.active_turn.is_none()
                && self.pending_approvals.is_empty()
                && self.queued_prompts.is_empty()
                && !self.bg_work.has_active_work();
            if should_arm && !idle_armed {
                idle_sleep
                    .as_mut()
                    .reset(tokio::time::Instant::now() + self.idle_release_timeout);
                idle_armed = true;
            } else if !should_arm {
                idle_armed = false;
            }

            tokio::select! {
                biased;

                maybe_cmd = cmd_rx.recv() => {
                    match maybe_cmd {
                        Some(SessionCommand::Detach) => {
                            self.detach_server().await;
                            self.ended.store(true, Ordering::Release);
                            return;
                        }
                        Some(SessionCommand::Kill) | None => {
                            break;
                        }
                        Some(SessionCommand::Prompt { text, system_prompt_delta }) => {
                            let steer_target = self
                                .active_turn
                                .as_ref()
                                .and_then(|turn| {
                                    if !turn.interrupt_requested
                                        && self.pending_approvals.is_empty()
                                        && self.queued_prompts.is_empty()
                                        && self.server.is_some()
                                    {
                                        turn.turn_id.clone()
                                    } else {
                                        None
                                    }
                                })
                                .and_then(|tid| {
                                    self.thread_id
                                        .clone()
                                        .map(|thread_id| (thread_id, tid))
                                });

                            if let Some((thread_id, expected_turn_id)) = steer_target {
                                idle_armed = false;
                                self.send_turn_steer(
                                    thread_id,
                                    expected_turn_id,
                                    text,
                                    system_prompt_delta,
                                )
                                .await;
                            } else if self.active_turn.is_some()
                                || !self.pending_approvals.is_empty()
                            {
                                if self.queued_prompts.len() < MAX_QUEUED_PROMPTS {
                                    self.queued_prompts.push_back(QueuedPrompt {
                                        text,
                                        system_prompt_delta,
                                        already_emitted_user_msg: false,
                                    });
                                } else {
                                    self.emit(AgentEvent::Error {
                                        message: format!(
                                            "codex session prompt queue is full ({MAX_QUEUED_PROMPTS})"
                                        ),
                                    })
                                    .await;
                                }
                            } else {
                                idle_armed = false;
                                match self
                                    .start_prompt_turn(
                                        QueuedPrompt {
                                            text,
                                            system_prompt_delta,
                                            already_emitted_user_msg: false,
                                        },
                                        &mut cmd_rx,
                                    )
                                    .await
                                {
                                    TurnStartOutcome::Continue => {}
                                    TurnStartOutcome::Killed => break,
                                    TurnStartOutcome::Detached => {
                                        self.detach_server().await;
                                        self.ended.store(true, Ordering::Release);
                                        return;
                                    }
                                }
                            }
                        }
                        Some(SessionCommand::SetModel { model_id }) => {
                            self.apply_set_model(model_id).await;
                        }
                        Some(SessionCommand::Answer { request_id, option_id, text }) => {
                            self.handle_answer(request_id, option_id, text).await;
                        }
                        Some(SessionCommand::Cancel) => {
                            self.handle_cancel().await;
                        }
                    }
                }

                maybe_line = recv_server_line(&mut self.server), if self.server.is_some() => {
                    match maybe_line {
                        Some(Ok(line)) => {
                            // Any live output from Codex refreshes the idle countdown so
                            // autonomous/background work is never killed by a stale timer.
                            idle_armed = false;
                            self.handle_line(&line).await;
                        }
                        Some(Err(reason)) => {
                            idle_armed = false;
                            self.handle_unexpected_eof(Some(reason)).await;
                        }
                        None => {
                            idle_armed = false;
                            self.handle_unexpected_eof(None).await;
                        }
                    }
                }

                _ = sleep_until_deadline(self.cancel_deadline), if self.cancel_deadline.is_some() => {
                    tracing::warn!(
                        session_id = %self.session_id,
                        "codex turn/interrupt did not settle before cancel watchdog deadline; escalating to process-group kill"
                    );
                    self.escalate_cancel_to_shutdown().await;
                }

                _ = &mut idle_sleep, if idle_armed => {
                    idle_armed = false;
                    self.release_idle_server().await;
                }
            }
        }

        self.shutdown_server().await;
        self.finish_session("session closed").await;
    }

    async fn finish_session(&mut self, reason: &str) {
        if self.ended.swap(true, Ordering::AcqRel) {
            return;
        }
        let _ = self
            .outbound
            .send(MachineToHub::AgentSessionExited {
                session_id: self.session_id.clone(),
                reason: reason.to_string(),
            })
            .await;
    }

    /// Spawn `codex app-server` (if not running), perform the `initialize` /
    /// `initialized` handshake, and open or resume the thread.
    async fn ensure_server_ready(
        &mut self,
        cmd_rx: &mut mpsc::Receiver<SessionCommand>,
    ) -> EnsureServerOutcome {
        if self.server.is_some() {
            return EnsureServerOutcome::Ready { cancelled: false };
        }

        let mut srv = match self.spawn_server_process().await {
            Ok(srv) => srv,
            Err(err) => return EnsureServerOutcome::Failed(err),
        };

        let init_params = json!({
            "clientInfo": {
                "name": "offdesk-node",
                "title": "Offdesk",
                "version": env!("CARGO_PKG_VERSION"),
            },
            "capabilities": {},
        });

        if let Err(err) = srv
            .send_request(PendingRpc::Initialize, "initialize", init_params)
            .await
        {
            Self::terminate_server(srv).await;
            return EnsureServerOutcome::Failed(err);
        }

        let deadline = tokio::time::Instant::now() + HANDSHAKE_TIMEOUT;
        let mut initialized = false;
        let mut thread_ready = false;
        let mut cancelled_during_handshake = false;
        let mut attempted_unarchive = false;
        let mut transient_resume_retries: usize = 0;
        let mut pending_resume_retry_at: Option<tokio::time::Instant> = None;

        while !thread_ready {
            tokio::select! {
                biased;

                maybe_cmd = cmd_rx.recv() => {
                    match maybe_cmd {
                        Some(SessionCommand::Detach) => {
                            self.server = Some(srv);
                            return EnsureServerOutcome::Detached;
                        }
                        Some(SessionCommand::Kill) | None => {
                            Self::terminate_server(srv).await;
                            return EnsureServerOutcome::Killed;
                        }
                        Some(SessionCommand::SetModel { model_id }) => {
                            self.apply_set_model(model_id).await;
                        }
                        Some(SessionCommand::Prompt { text, system_prompt_delta }) => {
                            if self.queued_prompts.len() < MAX_QUEUED_PROMPTS {
                                self.queued_prompts.push_back(QueuedPrompt {
                                    text,
                                    system_prompt_delta,
                                    already_emitted_user_msg: false,
                                });
                            }
                        }
                        Some(SessionCommand::Cancel) => {
                            self.queued_prompts.clear();
                            cancelled_during_handshake = true;
                        }
                        Some(SessionCommand::Answer { .. }) => {}
                    }
                }

                _ = sleep_until_deadline(pending_resume_retry_at), if pending_resume_retry_at.is_some() => {
                    pending_resume_retry_at = None;
                    if let Some(tid) = self.thread_id.clone() {
                        let params = self.build_thread_resume_params(&tid);
                        if let Err(send_err) = srv
                            .send_request(PendingRpc::ThreadResume, "thread/resume", params)
                            .await
                        {
                            Self::terminate_server(srv).await;
                            return EnsureServerOutcome::Failed(send_err);
                        }
                    }
                }

                line_res = tokio::time::timeout_at(deadline, srv.transport.next_line()) => {
                    let line = match line_res {
                        Ok(Some(Ok(line))) => line,
                        Ok(Some(Err(reason))) => {
                            let detail = srv.transport.stderr_snapshot();
                            let msg = if detail.is_empty() {
                                format!("codex app-server exited during handshake ({reason})")
                            } else {
                                format!("codex app-server exited during handshake: {detail}")
                            };
                            Self::terminate_server(srv).await;
                            return EnsureServerOutcome::Failed(msg);
                        }
                        Ok(None) => {
                            if !srv.transport.is_relayed() {
                                tokio::time::sleep(Duration::from_millis(25)).await;
                            }
                            let detail = srv.transport.stderr_snapshot();
                            Self::terminate_server(srv).await;
                            let msg = if detail.is_empty() {
                                "codex app-server exited during handshake".to_string()
                            } else {
                                format!("codex app-server exited during handshake: {detail}")
                            };
                            return EnsureServerOutcome::Failed(msg);
                        }
                        Err(_) => {
                            Self::terminate_server(srv).await;
                            return EnsureServerOutcome::Failed(format!(
                                "codex app-server handshake timed out after {HANDSHAKE_TIMEOUT:?}"
                            ));
                        }
                    };

                    let trimmed = line.trim();
                    if trimmed.is_empty() || !trimmed.starts_with('{') {
                        continue;
                    }
                    let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
                        continue;
                    };

                    // Ignore notifications during handshake; reject unknown server requests cleanly.
                    if let Some(method) = msg.get("method").and_then(Value::as_str) {
                        if let Some(id) = msg.get("id").filter(|v| !v.is_null()) {
                            let _ = srv.write_message(&json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "error": {
                                    "code": -32601,
                                    "message": format!("method not supported during handshake: {method}"),
                                },
                            })).await;
                        }
                        continue;
                    }

                    let Some(id) = msg.get("id").and_then(Value::as_u64) else {
                        continue;
                    };
                    let Some(kind) = srv.pending_rpcs.remove(&id) else {
                        continue;
                    };

                    if let Some(error) = msg.get("error") {
                        let err_text = error
                            .get("message")
                            .and_then(Value::as_str)
                            .unwrap_or("unknown JSON-RPC error")
                            .to_string();
                        match kind {
                            PendingRpc::ThreadResume => {
                                match classify_thread_resume_error(&err_text) {
                                    ThreadResumeErrorKind::Archived => {
                                        if !attempted_unarchive {
                                            if let Some(tid) = self.thread_id.clone() {
                                                attempted_unarchive = true;
                                                tracing::info!(
                                                    session_id = %self.session_id,
                                                    thread_id = %tid,
                                                    "codex thread is archived; sending thread/unarchive before retrying thread/resume"
                                                );
                                                if let Err(send_err) = srv
                                                    .send_request(
                                                        PendingRpc::ThreadUnarchive,
                                                        "thread/unarchive",
                                                        json!({ "threadId": tid }),
                                                    )
                                                    .await
                                                {
                                                    Self::terminate_server(srv).await;
                                                    return EnsureServerOutcome::Failed(send_err);
                                                }
                                                continue;
                                            }
                                        }
                                        Self::terminate_server(srv).await;
                                        return EnsureServerOutcome::Failed(format!(
                                            "codex thread/resume failed (archived): {err_text}"
                                        ));
                                    }
                                    ThreadResumeErrorKind::Transient => {
                                        if let Some(&delay) =
                                            RESUME_TRANSIENT_BACKOFFS.get(transient_resume_retries)
                                        {
                                            transient_resume_retries += 1;
                                            tracing::warn!(
                                                session_id = %self.session_id,
                                                thread_id = ?self.thread_id,
                                                attempt = transient_resume_retries,
                                                delay_ms = delay.as_millis() as u64,
                                                error = %err_text,
                                                "codex thread/resume transient error; scheduling retry without clearing thread_id"
                                            );
                                            pending_resume_retry_at =
                                                Some(tokio::time::Instant::now() + delay);
                                            continue;
                                        }
                                        Self::terminate_server(srv).await;
                                        return EnsureServerOutcome::Failed(format!(
                                            "codex thread/resume failed after retries: {err_text}"
                                        ));
                                    }
                                    ThreadResumeErrorKind::NotFound => {
                                        tracing::warn!(
                                            session_id = %self.session_id,
                                            thread_id = ?self.thread_id,
                                            error = %err_text,
                                            "codex thread/resume reported thread not found; falling back to thread/start"
                                        );
                                        self.thread_id = None;
                                        let params = self.build_thread_start_params();
                                        if let Err(send_err) = srv
                                            .send_request(
                                                PendingRpc::ThreadStart,
                                                "thread/start",
                                                params,
                                            )
                                            .await
                                        {
                                            Self::terminate_server(srv).await;
                                            return EnsureServerOutcome::Failed(send_err);
                                        }
                                        continue;
                                    }
                                    ThreadResumeErrorKind::Other => {
                                        Self::terminate_server(srv).await;
                                        return EnsureServerOutcome::Failed(format!(
                                            "codex thread/resume failed: {err_text}"
                                        ));
                                    }
                                }
                            }
                            PendingRpc::ThreadUnarchive => {
                                if err_text
                                    .to_ascii_lowercase()
                                    .contains("no archived rollout found")
                                {
                                    // Already unarchived concurrently; retry thread/resume.
                                    if let Some(tid) = self.thread_id.clone() {
                                        let params = self.build_thread_resume_params(&tid);
                                        if let Err(send_err) = srv
                                            .send_request(
                                                PendingRpc::ThreadResume,
                                                "thread/resume",
                                                params,
                                            )
                                            .await
                                        {
                                            Self::terminate_server(srv).await;
                                            return EnsureServerOutcome::Failed(send_err);
                                        }
                                        continue;
                                    }
                                }
                                Self::terminate_server(srv).await;
                                return EnsureServerOutcome::Failed(format!(
                                    "codex thread/unarchive failed: {err_text}"
                                ));
                            }
                            _ => {
                                Self::terminate_server(srv).await;
                                return EnsureServerOutcome::Failed(format!(
                                    "codex app-server {kind:?} failed: {err_text}"
                                ));
                            }
                        }
                    }

                    let result = msg.get("result").cloned().unwrap_or(Value::Null);
                    match kind {
                        PendingRpc::Initialize => {
                            if !initialized {
                                initialized = true;
                                if let Err(err) = srv.send_notification("initialized", None).await {
                                    Self::terminate_server(srv).await;
                                    return EnsureServerOutcome::Failed(err);
                                }
                                if let Some(tid) = self.thread_id.clone() {
                                    let params = self.build_thread_resume_params(&tid);
                                    if let Err(err) = srv
                                        .send_request(PendingRpc::ThreadResume, "thread/resume", params)
                                        .await
                                    {
                                        Self::terminate_server(srv).await;
                                        return EnsureServerOutcome::Failed(err);
                                    }
                                } else {
                                    let params = self.build_thread_start_params();
                                    if let Err(err) = srv
                                        .send_request(PendingRpc::ThreadStart, "thread/start", params)
                                        .await
                                    {
                                        Self::terminate_server(srv).await;
                                        return EnsureServerOutcome::Failed(err);
                                    }
                                }
                            }
                        }
                        PendingRpc::ThreadUnarchive => {
                            if let Some(tid) = self.thread_id.clone() {
                                let params = self.build_thread_resume_params(&tid);
                                if let Err(err) = srv
                                    .send_request(PendingRpc::ThreadResume, "thread/resume", params)
                                    .await
                                {
                                    Self::terminate_server(srv).await;
                                    return EnsureServerOutcome::Failed(err);
                                }
                            } else {
                                Self::terminate_server(srv).await;
                                return EnsureServerOutcome::Failed(
                                    "codex thread/unarchive completed without thread_id".to_string(),
                                );
                            }
                        }
                        PendingRpc::ThreadStart | PendingRpc::ThreadResume => {
                            let new_tid = extract_thread_id(&result)
                                .or_else(|| self.thread_id.clone());
                            let tid_changed = new_tid != self.thread_id;
                            self.thread_id = new_tid;

                            if self.current_model.is_none() {
                                if let Some(model) = extract_thread_model(&result) {
                                    self.current_model = Some(model.clone());
                                    if self.current_model_spec.is_none() {
                                        self.current_model_spec = Some(model);
                                    }
                                }
                            }

                            if self.initial_ready_emitted && tid_changed {
                                self.send_update(None, self.thread_id.clone(), None).await;
                            }
                            thread_ready = true;
                        }
                        PendingRpc::TurnStart
                        | PendingRpc::TurnSteer { .. }
                        | PendingRpc::TurnInterrupt => {}
                    }
                }
            }
        }

        self.server = Some(srv);
        EnsureServerOutcome::Ready {
            cancelled: cancelled_during_handshake,
        }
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
            if matches!(
                k.as_str(),
                "CLAUDECODE" | "CLAUDE_CODE_ENTRYPOINT" | "CODEX_THREAD_ID" | "CODEX_SANDBOX"
            ) {
                continue;
            }
            env.push((k.clone(), v.clone()));
        }
        env
    }

    async fn spawn_server_process(&self) -> Result<RunningServer, String> {
        if let Some(daemon) = self.agent_daemon.clone() {
            let argv = vec![self.binary.clone(), "app-server".to_string()];
            let linked_terminal_id = self
                .env_vars
                .get("OFFDESK_TERMINAL_ID")
                .or_else(|| self.env_vars.get("OFFDESK_SESSION"))
                .cloned();
            let spec = AgentSpawnSpec {
                session_id: self.session_id.clone(),
                agent_kind: "codex_app_server".to_string(),
                cwd: self.cwd.clone(),
                argv,
                env: self.build_relay_env(),
                auto_run: self.auto_run,
                acp_session_id: self.thread_id.clone(),
                current_model_id: self.current_model_spec.clone(),
                linked_terminal_id,
                last_hub_seq: self.seq,
            };
            let (handle, _snapshot, _reattached) = daemon.spawn_or_attach(spec, 0).await?;
            return Ok(RunningServer {
                transport: AgentTransport::Relayed(handle),
                next_rpc_id: 1,
                pending_rpcs: HashMap::new(),
            });
        }

        let mut cmd = crate::agent_launch::agent_command(&self.binary);
        cmd.arg("app-server")
            .current_dir(&self.cwd)
            .env_remove("CLAUDECODE")
            .env_remove("CLAUDE_CODE_ENTRYPOINT")
            .env_remove("CODEX_THREAD_ID")
            .env_remove("CODEX_SANDBOX")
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

        configure_process_group(&mut cmd);

        let child = cmd
            .spawn()
            .map_err(|err| spawn_error_message(&self.binary, &self.cwd, &err))?;

        let transport = AgentTransport::from_direct_child(child)?;

        Ok(RunningServer {
            transport,
            next_rpc_id: 1,
            pending_rpcs: HashMap::new(),
        })
    }

    fn approval_policy(&self) -> &'static str {
        if self.auto_run {
            "never"
        } else {
            "on-request"
        }
    }

    fn sandbox_mode(&self) -> &'static str {
        if self.sandbox.is_some() {
            "workspace-write"
        } else if self.auto_run {
            "danger-full-access"
        } else {
            "workspace-write"
        }
    }

    fn trimmed_system_prompt_extra(&self) -> Option<&str> {
        self.system_prompt_extra
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    }

    fn build_thread_start_params(&self) -> Value {
        let mut obj = serde_json::Map::new();
        obj.insert("cwd".to_string(), json!(self.cwd));
        obj.insert(
            "approvalPolicy".to_string(),
            json!(self.approval_policy()),
        );
        obj.insert("sandbox".to_string(), json!(self.sandbox_mode()));
        if let Some(ref model) = self.current_model {
            obj.insert("model".to_string(), json!(model));
        }
        if let Some(extra) = self.trimmed_system_prompt_extra() {
            obj.insert("developerInstructions".to_string(), json!(extra));
        }
        Value::Object(obj)
    }

    fn build_thread_resume_params(&self, thread_id: &str) -> Value {
        let mut obj = serde_json::Map::new();
        obj.insert("threadId".to_string(), json!(thread_id));
        obj.insert("excludeTurns".to_string(), json!(true));
        obj.insert("cwd".to_string(), json!(self.cwd));
        obj.insert(
            "approvalPolicy".to_string(),
            json!(self.approval_policy()),
        );
        obj.insert("sandbox".to_string(), json!(self.sandbox_mode()));
        if let Some(ref model) = self.current_model {
            obj.insert("model".to_string(), json!(model));
        }
        if let Some(extra) = self.trimmed_system_prompt_extra() {
            obj.insert("developerInstructions".to_string(), json!(extra));
        }
        Value::Object(obj)
    }

    async fn apply_set_model(&mut self, model_id: String) {
        if self.previous_model_state.is_none() {
            self.previous_model_state = Some((
                self.current_model_spec.clone(),
                self.current_model.clone(),
                self.current_effort.clone(),
            ));
        }
        let (model, effort) = parse_model_and_effort(&model_id);
        self.current_model = model;
        self.current_effort = effort;
        self.current_model_spec = Some(model_id.clone());
        self.send_update(None, None, Some(model_id)).await;
    }

    /// Steer an active turn natively via `turn/steer`.
    async fn send_turn_steer(
        &mut self,
        thread_id: String,
        expected_turn_id: String,
        prompt: String,
        system_prompt_delta: Option<String>,
    ) {
        self.emit(AgentEvent::UserMessage {
            text: prompt.clone(),
        })
        .await;

        let input_text = format_prompt_input(&prompt, system_prompt_delta.as_deref());
        let params = json!({
            "threadId": thread_id,
            "expectedTurnId": expected_turn_id,
            "input": [{ "type": "text", "text": input_text }],
        });
        let rpc = PendingRpc::TurnSteer {
            prompt,
            system_prompt_delta,
            expected_turn_id,
        };

        let send_res = if let Some(ref mut srv) = self.server {
            srv.send_request(rpc, "turn/steer", params).await
        } else {
            Err("codex app-server process unavailable".to_string())
        };
        if let Err(message) = send_res {
            self.emit(AgentEvent::Error { message }).await;
        }
    }

    /// Start a prompt turn. Returns `TurnStartOutcome::Killed` / `Detached` if
    /// `Kill`/`Detach` arrived while transparently respawning an idle-released server.
    async fn start_prompt_turn(
        &mut self,
        queued: QueuedPrompt,
        cmd_rx: &mut mpsc::Receiver<SessionCommand>,
    ) -> TurnStartOutcome {
        let QueuedPrompt {
            text: prompt,
            system_prompt_delta,
            already_emitted_user_msg,
        } = queued;

        if !already_emitted_user_msg {
            self.emit(AgentEvent::UserMessage {
                text: prompt.clone(),
            })
            .await;
        }
        self.send_update(Some(AgentSessionStatus::Working), None, None)
            .await;

        if self.server.is_none() {
            match self.ensure_server_ready(cmd_rx).await {
                EnsureServerOutcome::Ready { cancelled: false } => {}
                EnsureServerOutcome::Ready { cancelled: true } => {
                    self.emit(AgentEvent::TurnEnded {
                        stop_reason: "cancelled".to_string(),
                    })
                    .await;
                    self.send_update(Some(AgentSessionStatus::Idle), None, None)
                        .await;
                    return TurnStartOutcome::Continue;
                }
                EnsureServerOutcome::Killed => return TurnStartOutcome::Killed,
                EnsureServerOutcome::Detached => return TurnStartOutcome::Detached,
                EnsureServerOutcome::Failed(message) => {
                    self.emit(AgentEvent::Error { message }).await;
                    self.emit(AgentEvent::TurnEnded {
                        stop_reason: "error".to_string(),
                    })
                    .await;
                    self.send_update(Some(AgentSessionStatus::Idle), None, None)
                        .await;
                    return TurnStartOutcome::Continue;
                }
            }
        }

        let Some(thread_id) = self.thread_id.clone() else {
            self.emit(AgentEvent::Error {
                message: "codex app-server has no active thread".to_string(),
            })
            .await;
            self.emit(AgentEvent::TurnEnded {
                stop_reason: "error".to_string(),
            })
            .await;
            self.send_update(Some(AgentSessionStatus::Idle), None, None)
                .await;
            return TurnStartOutcome::Continue;
        };

        let input_text = format_prompt_input(&prompt, system_prompt_delta.as_deref());

        let mut params = serde_json::Map::new();
        params.insert("threadId".to_string(), json!(thread_id));
        params.insert(
            "input".to_string(),
            json!([{ "type": "text", "text": input_text }]),
        );
        if let Some(ref model) = self.current_model {
            params.insert("model".to_string(), json!(model));
        }
        if let Some(ref effort) = self.current_effort {
            params.insert("effort".to_string(), json!(effort));
        }

        self.active_turn = Some(ActiveTurnState::default());

        let send_res = if let Some(ref mut srv) = self.server {
            srv.send_request(PendingRpc::TurnStart, "turn/start", Value::Object(params))
                .await
        } else {
            Err("codex app-server process unavailable".to_string())
        };

        if let Err(message) = send_res {
            self.active_turn = None;
            self.cancel_deadline = None;
            self.emit(AgentEvent::Error { message }).await;
            self.emit(AgentEvent::TurnEnded {
                stop_reason: "error".to_string(),
            })
            .await;
            self.send_update(Some(AgentSessionStatus::Idle), None, None)
                .await;
        }

        TurnStartOutcome::Continue
    }

    async fn handle_cancel(&mut self) {
        self.queued_prompts.clear();
        if let Some(ref mut srv) = self.server {
            // Drop any in-flight `turn/steer` RPCs so a late steer failure
            // (e.g. `activeTurnNotSteerable` / `no active turn`) cannot resurrect
            // the cancelled prompt onto `queued_prompts` after `Cancel`.
            srv.pending_rpcs
                .retain(|_, rpc| !matches!(rpc, PendingRpc::TurnSteer { .. }));
        }
        let had_pending_approvals = self.cancel_all_pending_approvals().await;

        let Some(ref mut turn) = self.active_turn else {
            if had_pending_approvals {
                self.send_update(Some(AgentSessionStatus::Idle), None, None)
                    .await;
            }
            return;
        };
        turn.interrupt_requested = true;
        self.cancel_deadline
            .get_or_insert_with(|| tokio::time::Instant::now() + self.cancel_escalation_timeout);

        if turn.interrupt_sent {
            return;
        }
        let Some(turn_id) = turn.turn_id.clone() else {
            // `turn/start` response or `turn/started` hasn't supplied turnId yet;
            // we'll immediately send `turn/interrupt` as soon as it arrives, and
            // `cancel_deadline` bounds the wait.
            return;
        };
        let Some(thread_id) = self.thread_id.clone() else {
            self.escalate_cancel_to_shutdown().await;
            return;
        };
        turn.interrupt_sent = true;
        let send_res = if let Some(ref mut srv) = self.server {
            srv.send_request(
                PendingRpc::TurnInterrupt,
                "turn/interrupt",
                json!({
                    "threadId": thread_id,
                    "turnId": turn_id,
                }),
            )
            .await
        } else {
            Err("codex app-server process unavailable".to_string())
        };
        if let Err(err) = send_res {
            tracing::warn!(
                session_id = %self.session_id,
                error = %err,
                "failed to send codex turn/interrupt; escalating cancel to shutdown"
            );
            self.escalate_cancel_to_shutdown().await;
        }
    }

    async fn maybe_send_deferred_interrupt(&mut self) {
        let (thread_id, turn_id) = match (&self.thread_id, &mut self.active_turn) {
            (Some(tid), Some(turn))
                if turn.interrupt_requested && !turn.interrupt_sent && turn.turn_id.is_some() =>
            {
                turn.interrupt_sent = true;
                (tid.clone(), turn.turn_id.clone().unwrap())
            }
            _ => return,
        };
        let send_res = if let Some(ref mut srv) = self.server {
            srv.send_request(
                PendingRpc::TurnInterrupt,
                "turn/interrupt",
                json!({
                    "threadId": thread_id,
                    "turnId": turn_id,
                }),
            )
            .await
        } else {
            Err("codex app-server process unavailable".to_string())
        };
        if let Err(err) = send_res {
            tracing::warn!(
                session_id = %self.session_id,
                error = %err,
                "failed to send deferred codex turn/interrupt; escalating cancel to shutdown"
            );
            self.escalate_cancel_to_shutdown().await;
        }
    }

    async fn cancel_all_pending_approvals(&mut self) -> bool {
        if self.pending_approvals.is_empty() {
            return false;
        }
        let drained: Vec<(String, PendingServerRequest)> =
            self.pending_approvals.drain().collect();
        for (request_id, pending) in drained {
            let reply = build_cancel_server_request_reply(&pending.kind);
            self.send_server_reply(pending.rpc_id, reply).await;
            self.emit(AgentEvent::QuestionResolved { request_id }).await;
        }
        true
    }

    async fn escalate_cancel_to_shutdown(&mut self) {
        self.cancel_deadline = None;
        self.queued_prompts.clear();
        self.cancel_all_pending_approvals().await;
        self.shutdown_server().await;
        if self.active_turn.take().is_some() {
            self.emit(AgentEvent::TurnEnded {
                stop_reason: "cancelled".to_string(),
            })
            .await;
        }
        self.send_update(Some(AgentSessionStatus::Idle), None, None)
            .await;
    }

    async fn handle_answer(
        &mut self,
        request_id: String,
        option_id: Option<String>,
        text: Option<String>,
    ) {
        let Some(pending) = self.pending_approvals.remove(&request_id) else {
            tracing::warn!(
                session_id = %self.session_id,
                request_id = %request_id,
                "answer for a codex server request that is not pending"
            );
            return;
        };

        let result = build_server_request_reply(&pending.kind, option_id.as_deref(), text.as_deref());
        if let Some(ref mut srv) = self.server {
            let _ = srv
                .write_answer_message(
                    &request_id,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": pending.rpc_id,
                        "result": result,
                    }),
                )
                .await;
        }

        self.emit(AgentEvent::QuestionResolved { request_id }).await;
        if self.pending_approvals.is_empty() {
            let next_status = if self.active_turn.is_some() {
                AgentSessionStatus::Working
            } else {
                AgentSessionStatus::Idle
            };
            self.send_update(Some(next_status), None, None).await;
        }
    }

    async fn handle_line(&mut self, line: &str) {
        let trimmed = line.trim();
        if trimmed.is_empty() || !trimmed.starts_with('{') {
            return;
        }
        let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
            tracing::warn!(
                session_id = %self.session_id,
                "ignoring malformed codex app-server line"
            );
            return;
        };

        if let Some(method) = msg.get("method").and_then(Value::as_str) {
            if let Some(rpc_id) = msg.get("id").filter(|v| !v.is_null()).cloned() {
                let params = msg.get("params").cloned().unwrap_or(Value::Null);
                self.handle_server_request(rpc_id, method, &params).await;
            } else {
                let params = msg.get("params").cloned().unwrap_or(Value::Null);
                self.handle_notification(method, &params).await;
            }
            return;
        }

        if let Some(id) = msg.get("id").and_then(Value::as_u64) {
            self.handle_rpc_response(id, &msg).await;
        }
    }

    async fn handle_rpc_response(&mut self, id: u64, msg: &Value) {
        let kind = match self.server.as_mut() {
            Some(srv) => srv.pending_rpcs.remove(&id),
            None => None,
        };
        let Some(kind) = kind else {
            return;
        };

        if let Some(error) = msg.get("error") {
            let err_text = error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("unknown JSON-RPC error")
                .to_string();
            match kind {
                PendingRpc::TurnStart => {
                    self.active_turn = None;
                    self.cancel_deadline = None;
                    let restored_model_spec = if is_invalid_model_error(&err_text) {
                        if let Some((prev_spec, prev_model, prev_effort)) =
                            self.previous_model_state.take()
                        {
                            tracing::warn!(
                                session_id = %self.session_id,
                                rejected_model = ?self.current_model_spec,
                                restored_model = ?prev_spec,
                                error = %err_text,
                                "rolling back invalid codex SetModel selection"
                            );
                            self.current_model_spec = prev_spec.clone();
                            self.current_model = prev_model;
                            self.current_effort = prev_effort;
                            prev_spec
                        } else {
                            None
                        }
                    } else {
                        None
                    };
                    self.emit(AgentEvent::Error { message: err_text }).await;
                    self.emit(AgentEvent::TurnEnded {
                        stop_reason: "error".to_string(),
                    })
                    .await;
                    self.send_update(Some(AgentSessionStatus::Idle), None, restored_model_spec)
                        .await;
                }
                PendingRpc::TurnSteer {
                    prompt,
                    system_prompt_delta,
                    expected_turn_id,
                } => {
                    if self
                        .active_turn
                        .as_ref()
                        .is_some_and(|t| t.interrupt_requested)
                    {
                        tracing::info!(
                            session_id = %self.session_id,
                            expected_turn_id = %expected_turn_id,
                            error = %err_text,
                            "ignoring turn/steer failure because cancel was requested"
                        );
                    } else if self.active_turn.is_none() {
                        // CRITICAL SAFETY INVARIANT: never blindly send `turn/start`
                        // while `self.active_turn.is_some()`.
                        tracing::info!(
                            session_id = %self.session_id,
                            expected_turn_id = %expected_turn_id,
                            error = %err_text,
                            "codex turn finished while turn/steer was in flight; queuing for next turn"
                        );
                        self.queued_prompts.push_front(QueuedPrompt {
                            text: prompt,
                            system_prompt_delta,
                            already_emitted_user_msg: true,
                        });
                    } else if is_steer_fallback_error(error, &err_text) {
                        tracing::info!(
                            session_id = %self.session_id,
                            expected_turn_id = %expected_turn_id,
                            error = %err_text,
                            "codex active turn not steerable; queuing prompt for post-turn start"
                        );
                        self.queued_prompts.push_front(QueuedPrompt {
                            text: prompt,
                            system_prompt_delta,
                            already_emitted_user_msg: true,
                        });
                    } else {
                        tracing::warn!(
                            session_id = %self.session_id,
                            expected_turn_id = %expected_turn_id,
                            error = %err_text,
                            "codex turn/steer failed with unexpected error"
                        );
                        self.emit(AgentEvent::Error { message: err_text }).await;
                    }
                }
                PendingRpc::TurnInterrupt => {
                    tracing::warn!(
                        session_id = %self.session_id,
                        error = %err_text,
                        "codex turn/interrupt failed; escalating cancel to shutdown"
                    );
                    self.escalate_cancel_to_shutdown().await;
                }
                _ => {
                    self.emit(AgentEvent::Error { message: err_text }).await;
                }
            }
            return;
        }

        let result = msg.get("result").cloned().unwrap_or(Value::Null);
        if kind == PendingRpc::TurnStart {
            self.previous_model_state = None;
            if let Some(turn_id) = extract_turn_id(&result) {
                if let Some(ref mut turn) = self.active_turn {
                    if turn.turn_id.is_none() {
                        turn.turn_id = Some(turn_id);
                    }
                }
                self.maybe_send_deferred_interrupt().await;
            }
        }
    }

    async fn handle_server_request(&mut self, rpc_id: Value, method: &str, params: &Value) {
        match method {
            "item/commandExecution/requestApproval" => {
                if self.auto_run {
                    self.send_server_reply(rpc_id, json!({ "decision": "accept" }))
                        .await;
                    return;
                }
                let request_id = rpc_id_string(&rpc_id);
                let command = params
                    .get("command")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let reason = params
                    .get("reason")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let prompt = match (command, reason) {
                    (Some(cmd), Some(why)) => format!("Allow command `{cmd}`?\n{why}"),
                    (Some(cmd), None) => format!("Allow command `{cmd}`?"),
                    (None, Some(why)) => why.to_string(),
                    (None, None) => "Approve command execution?".to_string(),
                };
                self.register_approval_question(
                    request_id,
                    rpc_id,
                    ServerRequestKind::V2Approval,
                    prompt,
                    default_approval_options(),
                )
                .await;
            }
            "item/fileChange/requestApproval" => {
                if self.auto_run {
                    self.send_server_reply(rpc_id, json!({ "decision": "accept" }))
                        .await;
                    return;
                }
                let request_id = rpc_id_string(&rpc_id);
                let reason = params
                    .get("reason")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let grant_root = params
                    .get("grantRoot")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let prompt = match (reason, grant_root) {
                    (Some(why), Some(root)) => format!("Approve file changes in `{root}`?\n{why}"),
                    (Some(why), None) => why.to_string(),
                    (None, Some(root)) => format!("Approve file changes in `{root}`?"),
                    (None, None) => "Approve file changes?".to_string(),
                };
                self.register_approval_question(
                    request_id,
                    rpc_id,
                    ServerRequestKind::V2Approval,
                    prompt,
                    default_approval_options(),
                )
                .await;
            }
            "execCommandApproval" => {
                if self.auto_run {
                    self.send_server_reply(rpc_id, json!({ "decision": "approved" }))
                        .await;
                    return;
                }
                let request_id = rpc_id_string(&rpc_id);
                let cmd_str = extract_command_string(params.get("command"));
                let reason = params
                    .get("reason")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let prompt = match (cmd_str.as_deref(), reason) {
                    (Some(cmd), Some(why)) => format!("Allow command `{cmd}`?\n{why}"),
                    (Some(cmd), None) => format!("Allow command `{cmd}`?"),
                    (None, Some(why)) => why.to_string(),
                    (None, None) => "Approve command execution?".to_string(),
                };
                self.register_approval_question(
                    request_id,
                    rpc_id,
                    ServerRequestKind::LegacyApproval,
                    prompt,
                    default_approval_options(),
                )
                .await;
            }
            "applyPatchApproval" => {
                if self.auto_run {
                    self.send_server_reply(rpc_id, json!({ "decision": "approved" }))
                        .await;
                    return;
                }
                let request_id = rpc_id_string(&rpc_id);
                let files: Vec<&str> = params
                    .get("fileChanges")
                    .and_then(Value::as_object)
                    .map(|m| m.keys().map(String::as_str).collect())
                    .unwrap_or_default();
                let reason = params
                    .get("reason")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let prompt = if !files.is_empty() {
                    let list = truncate_cap(&files.join(", "), 120);
                    match reason {
                        Some(why) => format!("Approve patch for {list}?\n{why}"),
                        None => format!("Approve patch for {list}?"),
                    }
                } else {
                    reason.unwrap_or("Approve file patch?").to_string()
                };
                self.register_approval_question(
                    request_id,
                    rpc_id,
                    ServerRequestKind::LegacyApproval,
                    prompt,
                    default_approval_options(),
                )
                .await;
            }
            "item/tool/requestUserInput" => {
                let request_id = rpc_id_string(&rpc_id);
                let questions = params
                    .get("questions")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let question_ids: Vec<String> = questions
                    .iter()
                    .filter_map(|q| q.get("id").and_then(Value::as_str).map(str::to_string))
                    .collect();

                let prompt = questions
                    .iter()
                    .filter_map(|q| {
                        let header = q.get("header").and_then(Value::as_str).unwrap_or("");
                        let text = q.get("question").and_then(Value::as_str).unwrap_or("");
                        if !header.is_empty() && !text.is_empty() {
                            Some(format!("{header}: {text}"))
                        } else if !text.is_empty() {
                            Some(text.to_string())
                        } else if !header.is_empty() {
                            Some(header.to_string())
                        } else {
                            None
                        }
                    })
                    .collect::<Vec<_>>()
                    .join("\n");
                let prompt = if prompt.is_empty() {
                    "Codex requested user input".to_string()
                } else {
                    prompt
                };

                let options: Vec<AgentQuestionOption> = questions
                    .first()
                    .and_then(|q| q.get("options"))
                    .and_then(Value::as_array)
                    .map(|opts| {
                        opts.iter()
                            .filter_map(|opt| {
                                let label = opt.get("label")?.as_str()?.to_string();
                                let detail = opt
                                    .get("description")
                                    .and_then(Value::as_str)
                                    .map(str::to_string);
                                Some(AgentQuestionOption {
                                    id: label.clone(),
                                    label,
                                    detail,
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();

                self.register_approval_question(
                    request_id,
                    rpc_id,
                    ServerRequestKind::UserInput { question_ids },
                    prompt,
                    options,
                )
                .await;
            }
            "item/permissions/requestApproval" => {
                let requested_permissions = params
                    .get("permissions")
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                if self.auto_run {
                    self.send_server_reply(
                        rpc_id,
                        json!({
                            "permissions": requested_permissions,
                            "scope": "turn",
                        }),
                    )
                    .await;
                    return;
                }
                let request_id = rpc_id_string(&rpc_id);
                let reason = params
                    .get("reason")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let perm_keys: Vec<&str> = requested_permissions
                    .as_object()
                    .map(|m| m.keys().map(String::as_str).collect())
                    .unwrap_or_default();
                let prompt = match (reason, perm_keys.is_empty()) {
                    (Some(why), false) => format!(
                        "Approve additional permissions ({})?\n{why}",
                        truncate_cap(&perm_keys.join(", "), 120)
                    ),
                    (Some(why), true) => why.to_string(),
                    (None, false) => format!(
                        "Approve additional permissions ({})?",
                        truncate_cap(&perm_keys.join(", "), 120)
                    ),
                    (None, true) => "Approve additional permissions?".to_string(),
                };
                self.register_approval_question(
                    request_id,
                    rpc_id,
                    ServerRequestKind::PermissionsApproval {
                        requested_permissions,
                    },
                    prompt,
                    default_approval_options(),
                )
                .await;
            }
            "item/tool/call" => {
                self.send_server_reply(
                    rpc_id,
                    json!({
                        "success": false,
                        "contentItems": [],
                    }),
                )
                .await;
            }
            "mcpServer/elicitation/request" => {
                let requires_user_input = mcp_elicitation_requires_user_input(params);
                if self.auto_run && !requires_user_input {
                    self.send_server_reply(
                        rpc_id,
                        json!({ "action": "accept", "content": null, "_meta": null }),
                    )
                    .await;
                    return;
                }
                let request_id = rpc_id_string(&rpc_id);
                let base_message = params
                    .get("message")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("Approve MCP tool request?");
                let url = params
                    .get("url")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let prompt = match url {
                    Some(u) => format!("{base_message}\n{u}"),
                    None => base_message.to_string(),
                };
                self.register_approval_question(
                    request_id,
                    rpc_id,
                    ServerRequestKind::McpElicitation,
                    prompt,
                    default_approval_options(),
                )
                .await;
            }
            _ => {
                if let Some(ref mut srv) = self.server {
                    let _ = srv
                        .write_message(&json!({
                            "jsonrpc": "2.0",
                            "id": rpc_id,
                            "error": {
                                "code": -32601,
                                "message": format!("method not found: {method}"),
                            },
                        }))
                        .await;
                }
            }
        }
    }

    async fn register_approval_question(
        &mut self,
        request_id: String,
        rpc_id: Value,
        kind: ServerRequestKind,
        prompt: String,
        options: Vec<AgentQuestionOption>,
    ) {
        self.pending_approvals.insert(
            request_id.clone(),
            PendingServerRequest { rpc_id, kind },
        );
        self.emit(AgentEvent::Question {
            request_id,
            prompt,
            options,
        })
        .await;
        self.send_update(Some(AgentSessionStatus::Asked), None, None)
            .await;
    }

    fn restore_pending_server_request(&mut self, msg: &Value) {
        let Some(method) = msg.get("method").and_then(Value::as_str) else {
            return;
        };
        let Some(rpc_id) = msg.get("id").filter(|v| !v.is_null()).cloned() else {
            return;
        };
        let request_id = rpc_id_string(&rpc_id);
        if self.pending_approvals.contains_key(&request_id) {
            return;
        }
        let params = msg.get("params").cloned().unwrap_or(Value::Null);
        let kind = match method {
            "item/commandExecution/requestApproval" | "item/fileChange/requestApproval" => {
                ServerRequestKind::V2Approval
            }
            "execCommandApproval" | "applyPatchApproval" => ServerRequestKind::LegacyApproval,
            "item/permissions/requestApproval" => ServerRequestKind::PermissionsApproval {
                requested_permissions: params
                    .get("permissions")
                    .cloned()
                    .unwrap_or_else(|| json!({})),
            },
            "item/tool/requestUserInput" => {
                let question_ids = params
                    .get("questions")
                    .and_then(Value::as_array)
                    .map(|qs| {
                        qs.iter()
                            .filter_map(|q| q.get("id").and_then(Value::as_str).map(str::to_string))
                            .collect()
                    })
                    .unwrap_or_default();
                ServerRequestKind::UserInput { question_ids }
            }
            "mcpServer/elicitation/request" => ServerRequestKind::McpElicitation,
            _ => return,
        };
        self.pending_approvals
            .insert(request_id, PendingServerRequest { rpc_id, kind });
    }

    async fn send_server_reply(&mut self, rpc_id: Value, result: Value) {
        let req_id = rpc_id_string(&rpc_id);
        if let Some(ref mut srv) = self.server {
            let _ = srv
                .write_answer_message(
                    &req_id,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": rpc_id,
                        "result": result,
                    }),
                )
                .await;
        }
    }

    async fn handle_notification(&mut self, method: &str, params: &Value) {
        if let Some(notif_thread_id) = extract_notification_thread_id(params) {
            if self
                .thread_id
                .as_deref()
                .is_some_and(|root| root != notif_thread_id)
            {
                self.bg_work
                    .on_child_notification(method, notif_thread_id, params);
                self.sync_background_work().await;
                return;
            }
        }

        match method {
            "turn/started" => {
                let turn_id = extract_turn_id(params);
                if let Some(ref mut turn) = self.active_turn {
                    if turn.turn_id.is_none() {
                        turn.turn_id = turn_id;
                    }
                } else {
                    tracing::info!(
                        session_id = %self.session_id,
                        turn_id = ?turn_id,
                        "autonomous codex turn/started detected; marking Working"
                    );
                    self.active_turn = Some(ActiveTurnState {
                        turn_id,
                        ..ActiveTurnState::default()
                    });
                    self.send_update(Some(AgentSessionStatus::Working), None, None)
                        .await;
                }
                self.maybe_send_deferred_interrupt().await;
            }
            "item/agentMessage/delta"
            | "item/message/delta"
            | "codex/event/agent_message_delta" => {
                if let Some(delta) = extract_delta_text(params) {
                    if !delta.is_empty() {
                        if let (Some(turn), Some(item_id)) = (
                            self.active_turn.as_mut(),
                            params.get("itemId").and_then(Value::as_str),
                        ) {
                            turn.streamed_agent_message_ids.insert(item_id.to_string());
                        }
                        self.emit(AgentEvent::AgentMessageChunk { text: delta })
                            .await;
                    }
                }
            }
            "item/reasoning/summaryTextDelta" | "item/reasoning/textDelta" => {
                if let Some(delta) = extract_delta_text(params) {
                    if !delta.is_empty() {
                        if let (Some(turn), Some(item_id)) = (
                            self.active_turn.as_mut(),
                            params.get("itemId").and_then(Value::as_str),
                        ) {
                            turn.streamed_reasoning_ids.insert(item_id.to_string());
                        }
                        self.emit(AgentEvent::ThoughtChunk { text: delta }).await;
                    }
                }
            }
            "item/commandExecution/outputDelta" | "item/fileChange/outputDelta" => {
                if let (Some(turn), Some(item_id), Some(delta)) = (
                    self.active_turn.as_mut(),
                    params.get("itemId").and_then(Value::as_str),
                    extract_delta_text(params),
                ) {
                    let entry = turn
                        .tool_output_buffers
                        .entry(item_id.to_string())
                        .or_default();
                    if entry.len() < TOOL_CONTENT_CAP {
                        entry.push_str(&delta);
                    }
                }
            }
            "item/started" => {
                if let Some(item) = params.get("item") {
                    self.bg_work.observe_collab_item(item);
                    if let Some((tool_call_id, event)) = map_item_started(item) {
                        if let Some(ref mut turn) = self.active_turn {
                            turn.started_tool_ids.insert(tool_call_id);
                        }
                        self.emit(event).await;
                    }
                    self.sync_background_work().await;
                }
            }
            "item/completed" => {
                if let Some(item) = params.get("item") {
                    self.bg_work.observe_collab_item(item);
                    let events = self.map_item_completed(item);
                    for event in events {
                        self.emit(event).await;
                    }
                    self.sync_background_work().await;
                }
            }
            "turn/plan/updated" => {
                if let Some(plan) = params.get("plan") {
                    let serialized = truncate_cap(
                        &serde_json::to_string(plan).unwrap_or_else(|_| "[]".to_string()),
                        TOOL_CONTENT_CAP,
                    );
                    self.emit(AgentEvent::Plan {
                        entries_json: serialized,
                    })
                    .await;
                }
            }
            "serverRequest/resolved" => {
                if let Some(req_id_val) = params.get("requestId") {
                    let request_id = rpc_id_string(req_id_val);
                    if self.pending_approvals.remove(&request_id).is_some() {
                        self.emit(AgentEvent::QuestionResolved { request_id }).await;
                        if self.pending_approvals.is_empty() {
                            let next_status = if self.active_turn.is_some() {
                                AgentSessionStatus::Working
                            } else {
                                AgentSessionStatus::Idle
                            };
                            self.send_update(Some(next_status), None, None).await;
                        }
                    }
                }
            }
            "error" => {
                let will_retry = params
                    .get("willRetry")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let message = extract_error_message(params);
                if will_retry {
                    tracing::warn!(
                        session_id = %self.session_id,
                        error = %message,
                        "codex transient error (willRetry=true)"
                    );
                } else if let Some(ref mut turn) = self.active_turn {
                    turn.emitted_error = true;
                    self.emit(AgentEvent::Error { message }).await;
                } else {
                    self.emit(AgentEvent::Error { message }).await;
                    self.send_update(Some(AgentSessionStatus::Idle), None, None)
                        .await;
                }
            }
            "thread/closed" => {
                tracing::info!(
                    session_id = %self.session_id,
                    thread_id = ?self.thread_id,
                    "primary codex thread/closed notification received; dropping dead server"
                );
                self.cancel_deadline = None;
                self.bg_work.clear();
                self.sync_background_work().await;
                let leftover: Vec<String> = self.pending_approvals.drain().map(|(k, _)| k).collect();
                for request_id in leftover {
                    self.emit(AgentEvent::QuestionResolved { request_id }).await;
                }
                if let Some(turn) = self.active_turn.take() {
                    let stop_reason = if turn.interrupt_requested {
                        "cancelled"
                    } else {
                        "error"
                    };
                    self.emit(AgentEvent::TurnEnded {
                        stop_reason: stop_reason.to_string(),
                    })
                    .await;
                }
                self.send_update(Some(AgentSessionStatus::Idle), None, None)
                    .await;
                self.shutdown_server().await;
            }
            "turn/completed" => {
                self.cancel_deadline = None;
                let turn_val = params.get("turn").unwrap_or(params);
                let status = turn_val
                    .get("status")
                    .and_then(Value::as_str)
                    .unwrap_or("completed");
                let already_emitted_error = self
                    .active_turn
                    .as_ref()
                    .map(|t| t.emitted_error)
                    .unwrap_or(false);

                let stop_reason = match status {
                    "failed" => {
                        if !already_emitted_error {
                            let message = extract_error_message(turn_val);
                            self.emit(AgentEvent::Error { message }).await;
                        }
                        "error"
                    }
                    "interrupted" => "cancelled",
                    _ => "end_turn",
                };

                // Resolve any leftover pending approvals if the turn ended cleanly/abruptly.
                let leftover: Vec<String> = self.pending_approvals.drain().map(|(k, _)| k).collect();
                for request_id in leftover {
                    self.emit(AgentEvent::QuestionResolved { request_id }).await;
                }

                self.active_turn = None;
                self.emit(AgentEvent::TurnEnded {
                    stop_reason: stop_reason.to_string(),
                })
                .await;
                self.send_update(Some(AgentSessionStatus::Idle), None, None)
                    .await;
            }
            _ => {}
        }
    }

    fn map_item_completed(&mut self, item: &Value) -> Vec<AgentEvent> {
        let mut events = Vec::new();
        let item_type = item.get("type").and_then(Value::as_str).unwrap_or("");
        let id = item
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("item")
            .to_string();

        match item_type {
            "agentMessage" | "agent_message" => {
                let already_streamed = self
                    .active_turn
                    .as_ref()
                    .is_some_and(|t| t.streamed_agent_message_ids.contains(&id));
                if !already_streamed {
                    if let Some(text) = item.get("text").and_then(Value::as_str) {
                        if !text.is_empty() {
                            events.push(AgentEvent::AgentMessageChunk {
                                text: text.to_string(),
                            });
                        }
                    }
                }
            }
            "reasoning" => {
                let already_streamed = self
                    .active_turn
                    .as_ref()
                    .is_some_and(|t| t.streamed_reasoning_ids.contains(&id));
                if !already_streamed {
                    if let Some(text) = extract_reasoning_item_text(item) {
                        events.push(AgentEvent::ThoughtChunk { text });
                    }
                }
            }
            "commandExecution" | "command_execution" => {
                self.ensure_tool_started(&id, item, &mut events);
                let buffered = self.take_tool_buffer(&id);
                let raw_status = item.get("status").and_then(Value::as_str).unwrap_or("");
                let exit_code = item
                    .get("exitCode")
                    .or_else(|| item.get("exit_code"))
                    .and_then(Value::as_i64);
                let is_error = matches!(raw_status, "failed" | "declined")
                    || exit_code.is_some_and(|code| code != 0);
                let content = item
                    .get("aggregatedOutput")
                    .or_else(|| item.get("aggregated_output"))
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .or(buffered)
                    .filter(|s| !s.is_empty())
                    .map(|s| truncate_cap(&s, TOOL_CONTENT_CAP));
                events.push(AgentEvent::ToolCallUpdate {
                    tool_call_id: id,
                    status: Some(if is_error { "error" } else { "completed" }.to_string()),
                    content,
                });
            }
            "fileChange" | "file_change" => {
                self.ensure_tool_started(&id, item, &mut events);
                let buffered = self.take_tool_buffer(&id);
                let raw_status = item.get("status").and_then(Value::as_str).unwrap_or("");
                let is_error = matches!(raw_status, "failed" | "declined");
                let summary = format_file_changes(item).or(buffered);
                events.push(AgentEvent::ToolCallUpdate {
                    tool_call_id: id,
                    status: Some(if is_error { "error" } else { "completed" }.to_string()),
                    content: summary.map(|s| truncate_cap(&s, TOOL_CONTENT_CAP)),
                });
            }
            "mcpToolCall" | "mcp_tool_call" => {
                self.ensure_tool_started(&id, item, &mut events);
                let raw_status = item.get("status").and_then(Value::as_str).unwrap_or("");
                let err_val = item.get("error").filter(|v| !v.is_null());
                let is_error = raw_status == "failed" || err_val.is_some();
                let content = if let Some(err) = err_val {
                    Some(
                        err.get("message")
                            .and_then(Value::as_str)
                            .map(str::to_string)
                            .unwrap_or_else(|| err.to_string()),
                    )
                } else {
                    item.get("result")
                        .filter(|v| !v.is_null())
                        .map(|r| match r.as_str() {
                            Some(s) => s.to_string(),
                            None => serde_json::to_string(r).unwrap_or_default(),
                        })
                };
                events.push(AgentEvent::ToolCallUpdate {
                    tool_call_id: id,
                    status: Some(if is_error { "error" } else { "completed" }.to_string()),
                    content: content
                        .filter(|s| !s.is_empty())
                        .map(|s| truncate_cap(&s, TOOL_CONTENT_CAP)),
                });
            }
            "dynamicToolCall" | "dynamic_tool_call" => {
                self.ensure_tool_started(&id, item, &mut events);
                let raw_status = item.get("status").and_then(Value::as_str).unwrap_or("");
                let success = item.get("success").and_then(Value::as_bool);
                let is_error = raw_status == "failed" || success == Some(false);
                let content = item
                    .get("contentItems")
                    .filter(|v| !v.is_null())
                    .map(|v| serde_json::to_string(v).unwrap_or_default())
                    .filter(|s| !s.is_empty())
                    .map(|s| truncate_cap(&s, TOOL_CONTENT_CAP));
                events.push(AgentEvent::ToolCallUpdate {
                    tool_call_id: id,
                    status: Some(if is_error { "error" } else { "completed" }.to_string()),
                    content,
                });
            }
            "webSearch" | "web_search" => {
                self.ensure_tool_started(&id, item, &mut events);
                let content = item
                    .get("query")
                    .and_then(Value::as_str)
                    .map(|q| truncate_cap(q, TOOL_CONTENT_CAP));
                events.push(AgentEvent::ToolCallUpdate {
                    tool_call_id: id,
                    status: Some("completed".to_string()),
                    content,
                });
            }
            "collabAgentToolCall" => {
                self.ensure_tool_started(&id, item, &mut events);
                let raw_status = item.get("status").and_then(Value::as_str).unwrap_or("");
                let is_error = raw_status == "failed";
                events.push(AgentEvent::ToolCallUpdate {
                    tool_call_id: id,
                    status: Some(if is_error { "error" } else { "completed" }.to_string()),
                    content: None,
                });
            }
            _ => {}
        }

        events
    }

    fn ensure_tool_started(&mut self, id: &str, item: &Value, events: &mut Vec<AgentEvent>) {
        let already_started = self
            .active_turn
            .as_ref()
            .is_some_and(|t| t.started_tool_ids.contains(id));
        if !already_started {
            if let Some((tid, ev)) = map_item_started(item) {
                if let Some(ref mut turn) = self.active_turn {
                    turn.started_tool_ids.insert(tid);
                }
                events.push(ev);
            }
        }
    }

    fn take_tool_buffer(&mut self, id: &str) -> Option<String> {
        self.active_turn
            .as_mut()
            .and_then(|t| t.tool_output_buffers.remove(id))
    }

    async fn handle_unexpected_eof(&mut self, exit_reason: Option<String>) {
        let Some(mut srv) = self.server.take() else {
            return;
        };
        if !srv.transport.is_relayed() {
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        let detail = srv.transport.stderr_snapshot();
        if !srv.transport.is_relayed() {
            let _ = srv.transport.kill().await;
        }

        self.cancel_deadline = None;
        self.bg_work.clear();
        self.sync_background_work().await;

        let had_pending_approvals = !self.pending_approvals.is_empty();
        let leftover: Vec<String> = self.pending_approvals.drain().map(|(k, _)| k).collect();
        for request_id in leftover {
            self.emit(AgentEvent::QuestionResolved { request_id }).await;
        }

        if self.active_turn.take().is_some() {
            let message = if !detail.is_empty() {
                format!("codex app-server exited unexpectedly: {detail}")
            } else if let Some(ref reason) = exit_reason {
                format!("codex app-server exited unexpectedly ({reason})")
            } else {
                "codex app-server exited unexpectedly".to_string()
            };
            self.emit(AgentEvent::Error { message }).await;
            self.emit(AgentEvent::TurnEnded {
                stop_reason: "error".to_string(),
            })
            .await;
            self.send_update(Some(AgentSessionStatus::Idle), None, None)
                .await;
        } else if had_pending_approvals {
            self.send_update(Some(AgentSessionStatus::Idle), None, None)
                .await;
        } else {
            tracing::info!(
                session_id = %self.session_id,
                reason = ?exit_reason,
                "idle codex app-server exited; will respawn on next prompt"
            );
        }
    }

    async fn release_idle_server(&mut self) {
        let Some(srv) = self.server.take() else {
            return;
        };
        self.bg_work.clear();
        self.sync_background_work().await;
        tracing::info!(
            session_id = %self.session_id,
            thread_id = ?self.thread_id,
            "idle auto-releasing codex app-server child process"
        );
        Self::terminate_server(srv).await;
    }

    async fn shutdown_server(&mut self) {
        self.bg_work.clear();
        self.sync_background_work().await;
        if let Some(srv) = self.server.take() {
            Self::terminate_server(srv).await;
        }
    }

    async fn detach_server(&mut self) {
        self.checkpoint_daemon().await;
        self.bg_work.clear();
        if let Some(mut srv) = self.server.take() {
            let _ = srv.transport.detach().await;
        }
    }

    async fn checkpoint_daemon(&self) {
        if let Some(ref srv) = self.server {
            if srv.transport.is_relayed() {
                let _ = srv
                    .transport
                    .checkpoint(
                        self.seq,
                        self.thread_id.as_deref(),
                        self.current_model_spec.as_deref(),
                    )
                    .await;
            }
        }
    }

    async fn terminate_server(mut srv: RunningServer) {
        if let AgentTransport::Direct(ref mut h) = srv.transport {
            // Close stdin first so `codex app-server` can exit cleanly on EOF.
            h.close_stdin();
            let _ = tokio::time::timeout(Duration::from_millis(250), async {
                while h.next_line().await.is_some() {}
            })
            .await;
        }
        let _ = srv.transport.kill().await;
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

enum TurnStartOutcome {
    Continue,
    Killed,
    Detached,
}

async fn recv_server_line(server: &mut Option<RunningServer>) -> Option<Result<String, String>> {
    match server {
        Some(srv) => srv.transport.next_line().await,
        None => std::future::pending().await,
    }
}

async fn sleep_until_deadline(deadline: Option<tokio::time::Instant>) {
    match deadline {
        Some(instant) => tokio::time::sleep_until(instant).await,
        None => std::future::pending().await,
    }
}

fn format_prompt_input(prompt: &str, system_prompt_delta: Option<&str>) -> String {
    match system_prompt_delta
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(delta) => format!("[Context Update]\n{delta}\n\n[User Message]\n{prompt}"),
        None => prompt.to_string(),
    }
}

fn extract_notification_thread_id(params: &Value) -> Option<&str> {
    params
        .get("threadId")
        .and_then(Value::as_str)
        .or_else(|| {
            params
                .get("thread")
                .and_then(|t| t.get("id"))
                .and_then(Value::as_str)
        })
        .filter(|s| !s.is_empty())
}

fn classify_thread_resume_error(err_text: &str) -> ThreadResumeErrorKind {
    let lower = err_text.to_ascii_lowercase();
    if lower.contains("is archived") || lower.contains("archived") {
        ThreadResumeErrorKind::Archived
    } else if lower.contains("is closing")
        || lower.contains("already has an active writer")
        || lower.contains("busy")
        || lower.contains("temporarily unavailable")
    {
        ThreadResumeErrorKind::Transient
    } else if lower.contains("no rollout found")
        || lower.contains("thread not found")
        || lower.contains("not found")
        || lower.contains("does not exist")
    {
        ThreadResumeErrorKind::NotFound
    } else {
        ThreadResumeErrorKind::Other
    }
}

fn is_steer_fallback_error(error: &Value, err_text: &str) -> bool {
    if error.get("code").and_then(Value::as_i64) == Some(-32601) {
        return true;
    }
    if error
        .get("data")
        .and_then(|d| d.get("codexErrorInfo"))
        .and_then(|info| info.get("activeTurnNotSteerable"))
        .is_some()
    {
        return true;
    }
    if error.to_string().contains("activeTurnNotSteerable") {
        return true;
    }
    let lower = err_text.to_ascii_lowercase();
    lower.contains("activeturnnotsteerable")
        || lower.contains("-32601")
        || lower.contains("not found")
        || lower.contains("already completed")
        || lower.contains("no active turn")
        || lower.contains("not steerable")
}

fn is_invalid_model_error(err_text: &str) -> bool {
    let lower = err_text.to_ascii_lowercase();
    lower.contains("invalid_model")
        || lower.contains("model_not_found")
        || (lower.contains("model")
            && (lower.contains("not found")
                || lower.contains("invalid")
                || lower.contains("unknown")
                || lower.contains("unsupported")
                || lower.contains("does not exist")
                || lower.contains("unavailable")))
}

fn mcp_elicitation_requires_user_input(params: &Value) -> bool {
    let mode = params
        .get("mode")
        .and_then(Value::as_str)
        .map(|m| m.to_ascii_lowercase());
    if matches!(mode.as_deref(), Some("form" | "url")) {
        return true;
    }
    if let Some(schema) = params.get("requestedSchema") {
        let has_required = schema
            .get("required")
            .and_then(Value::as_array)
            .is_some_and(|arr| !arr.is_empty());
        let has_properties = schema
            .get("properties")
            .and_then(Value::as_object)
            .is_some_and(|obj| !obj.is_empty());
        if has_required || has_properties {
            return true;
        }
    }
    false
}

fn build_cancel_server_request_reply(kind: &ServerRequestKind) -> Value {
    match kind {
        ServerRequestKind::V2Approval => json!({ "decision": "cancel" }),
        ServerRequestKind::LegacyApproval => json!({ "decision": "abort" }),
        ServerRequestKind::PermissionsApproval { .. } => {
            json!({ "permissions": {}, "scope": "turn" })
        }
        ServerRequestKind::UserInput { .. } => json!({ "answers": {} }),
        ServerRequestKind::McpElicitation => json!({
            "action": "cancel",
            "content": null,
            "_meta": { "codex_approval_cancellation_reason": "user" }
        }),
    }
}

fn build_user_input_answers(
    question_ids: &[String],
    option_id: Option<&str>,
    text: Option<&str>,
) -> Value {
    let mut answers = serde_json::Map::new();
    if question_ids.is_empty() {
        return json!({ "answers": Value::Object(answers) });
    }
    if question_ids.len() == 1 {
        let answer = text
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or(option_id)
            .unwrap_or("")
            .to_string();
        answers.insert(question_ids[0].clone(), json!({ "answers": [answer] }));
        return json!({ "answers": Value::Object(answers) });
    }

    // Multiple questions: support JSON object mapping question_id -> value/array,
    // newline-separated answers matching each question, or a single value assigned
    // to the first question without blindly duplicating across the rest.
    if let Some(raw) = text.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(raw) {
            for qid in question_ids {
                let vals: Vec<String> = match map.get(qid) {
                    Some(Value::Array(arr)) => arr
                        .iter()
                        .filter_map(|v| match v {
                            Value::String(s) => Some(s.clone()),
                            Value::Null => None,
                            other => Some(other.to_string()),
                        })
                        .collect(),
                    Some(Value::String(s)) => vec![s.clone()],
                    Some(Value::Null) | None => Vec::new(),
                    Some(other) => vec![other.to_string()],
                };
                answers.insert(qid.clone(), json!({ "answers": vals }));
            }
            return json!({ "answers": Value::Object(answers) });
        }

        let lines: Vec<&str> = raw
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect();
        if lines.len() == question_ids.len() {
            for (qid, line) in question_ids.iter().zip(lines.iter()) {
                answers.insert(qid.clone(), json!({ "answers": [*line] }));
            }
            return json!({ "answers": Value::Object(answers) });
        }
        if lines.len() > 1 {
            for (idx, qid) in question_ids.iter().enumerate() {
                if idx + 1 == question_ids.len() && lines.len() > question_ids.len() {
                    let remainder = lines[idx..].join("\n");
                    answers.insert(qid.clone(), json!({ "answers": [remainder] }));
                } else if let Some(line) = lines.get(idx) {
                    answers.insert(qid.clone(), json!({ "answers": [*line] }));
                } else {
                    answers.insert(qid.clone(), json!({ "answers": [] }));
                }
            }
            return json!({ "answers": Value::Object(answers) });
        }

        // Single non-JSON line for multiple questions: assign to the first question
        // instead of corrupting all remaining questions with duplicate text.
        answers.insert(question_ids[0].clone(), json!({ "answers": [raw] }));
        for qid in &question_ids[1..] {
            answers.insert(qid.clone(), json!({ "answers": [] }));
        }
        return json!({ "answers": Value::Object(answers) });
    }

    if let Some(opt) = option_id {
        answers.insert(question_ids[0].clone(), json!({ "answers": [opt] }));
        for qid in &question_ids[1..] {
            answers.insert(qid.clone(), json!({ "answers": [] }));
        }
        return json!({ "answers": Value::Object(answers) });
    }

    for qid in question_ids {
        answers.insert(qid.clone(), json!({ "answers": [] }));
    }
    json!({ "answers": Value::Object(answers) })
}

fn default_approval_options() -> Vec<AgentQuestionOption> {
    vec![
        AgentQuestionOption {
            id: "accept".to_string(),
            label: "Allow".to_string(),
            detail: None,
        },
        AgentQuestionOption {
            id: "acceptForSession".to_string(),
            label: "Allow for session".to_string(),
            detail: None,
        },
        AgentQuestionOption {
            id: "decline".to_string(),
            label: "Deny".to_string(),
            detail: None,
        },
    ]
}

fn build_server_request_reply(
    kind: &ServerRequestKind,
    option_id: Option<&str>,
    text: Option<&str>,
) -> Value {
    match kind {
        ServerRequestKind::V2Approval => {
            let decision = match option_id {
                Some("accept" | "allow" | "allow_once" | "approved") => "accept",
                Some("acceptForSession" | "allow_always" | "approved_for_session") => {
                    "acceptForSession"
                }
                Some("cancel" | "abort") => "cancel",
                Some("decline" | "deny" | "reject" | "reject_once" | "denied") => "decline",
                Some(other) => other,
                None => {
                    if text
                        .map(str::trim)
                        .is_some_and(|t| {
                            let lower = t.to_ascii_lowercase();
                            lower == "y" || lower == "yes" || lower == "allow" || lower == "accept"
                        })
                    {
                        "accept"
                    } else {
                        "decline"
                    }
                }
            };
            json!({ "decision": decision })
        }
        ServerRequestKind::LegacyApproval => {
            let decision = match option_id {
                Some("accept" | "allow" | "allow_once" | "approved") => json!("approved"),
                Some("acceptForSession" | "allow_always" | "approved_for_session") => {
                    json!("approved_for_session")
                }
                Some("cancel" | "abort") => json!("abort"),
                _ => {
                    let rejection = text
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or("denied by user");
                    json!({ "denied": { "rejection": rejection } })
                }
            };
            json!({ "decision": decision })
        }
        ServerRequestKind::PermissionsApproval {
            requested_permissions,
        } => {
            match option_id {
                Some("accept" | "allow" | "allow_once" | "approved") => {
                    json!({
                        "permissions": requested_permissions,
                        "scope": "turn",
                    })
                }
                Some("acceptForSession" | "allow_always" | "approved_for_session") => {
                    json!({
                        "permissions": requested_permissions,
                        "scope": "session",
                    })
                }
                Some("decline" | "deny" | "reject" | "reject_once" | "denied" | "cancel" | "abort") => {
                    json!({ "permissions": {}, "scope": "turn" })
                }
                None => {
                    if text.map(str::trim).is_some_and(|t| {
                        let lower = t.to_ascii_lowercase();
                        lower == "y" || lower == "yes" || lower == "allow" || lower == "accept"
                    }) {
                        json!({
                            "permissions": requested_permissions,
                            "scope": "turn",
                        })
                    } else {
                        json!({ "permissions": {}, "scope": "turn" })
                    }
                }
                Some(_) => json!({ "permissions": {}, "scope": "turn" }),
            }
        }
        ServerRequestKind::UserInput { question_ids } => {
            build_user_input_answers(question_ids, option_id, text)
        }
        ServerRequestKind::McpElicitation => {
            let parsed_content = text
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
                .filter(Value::is_object);
            let accepted = matches!(
                option_id,
                Some("accept" | "allow" | "allow_once" | "acceptForSession" | "allow_always")
            ) || (option_id.is_none() && parsed_content.is_some());
            if accepted {
                let meta = if option_id == Some("acceptForSession") {
                    json!({ "persist": "session" })
                } else {
                    Value::Null
                };
                json!({
                    "action": "accept",
                    "content": parsed_content.unwrap_or(Value::Null),
                    "_meta": meta,
                })
            } else {
                json!({
                    "action": "cancel",
                    "content": null,
                    "_meta": { "codex_approval_cancellation_reason": "user" }
                })
            }
        }
    }
}

fn map_item_started(item: &Value) -> Option<(String, AgentEvent)> {
    let item_type = item.get("type").and_then(Value::as_str)?;
    let id = item
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("item")
        .to_string();
    match item_type {
        "commandExecution" | "command_execution" => {
            let cmd = extract_command_string(item.get("command"));
            let title = match cmd {
                Some(c) if !c.is_empty() => format!("Bash: {}", truncate_cap(&c, 80)),
                _ => "Bash".to_string(),
            };
            Some((
                id.clone(),
                AgentEvent::ToolCall {
                    tool_call_id: id,
                    title,
                    kind: Some("command".to_string()),
                    status: "running".to_string(),
                },
            ))
        }
        "fileChange" | "file_change" => {
            let title = format_file_changes_title(item);
            Some((
                id.clone(),
                AgentEvent::ToolCall {
                    tool_call_id: id,
                    title,
                    kind: Some("edit".to_string()),
                    status: "running".to_string(),
                },
            ))
        }
        "mcpToolCall" | "mcp_tool_call" => {
            let server = item.get("server").and_then(Value::as_str).unwrap_or("");
            let tool = item.get("tool").and_then(Value::as_str).unwrap_or("mcp");
            let title = if server.is_empty() {
                tool.to_string()
            } else {
                format!("{server}/{tool}")
            };
            Some((
                id.clone(),
                AgentEvent::ToolCall {
                    tool_call_id: id,
                    title,
                    kind: Some("mcp".to_string()),
                    status: "running".to_string(),
                },
            ))
        }
        "dynamicToolCall" | "dynamic_tool_call" => {
            let tool = item.get("tool").and_then(Value::as_str).unwrap_or("tool");
            Some((
                id.clone(),
                AgentEvent::ToolCall {
                    tool_call_id: id,
                    title: tool.to_string(),
                    kind: Some("tool".to_string()),
                    status: "running".to_string(),
                },
            ))
        }
        "webSearch" | "web_search" => {
            let title = match item.get("query").and_then(Value::as_str) {
                Some(q) if !q.trim().is_empty() => format!("Search: {}", truncate_cap(q.trim(), 80)),
                _ => "Web search".to_string(),
            };
            Some((
                id.clone(),
                AgentEvent::ToolCall {
                    tool_call_id: id,
                    title,
                    kind: Some("search".to_string()),
                    status: "running".to_string(),
                },
            ))
        }
        "collabAgentToolCall" => {
            let tool = item.get("tool").and_then(Value::as_str).unwrap_or("agent");
            Some((
                id.clone(),
                AgentEvent::ToolCall {
                    tool_call_id: id,
                    title: tool.to_string(),
                    kind: Some("agent".to_string()),
                    status: "running".to_string(),
                },
            ))
        }
        _ => None,
    }
}

fn extract_thread_id(result: &Value) -> Option<String> {
    result
        .get("thread")
        .and_then(|t| t.get("id"))
        .and_then(Value::as_str)
        .or_else(|| result.get("threadId").and_then(Value::as_str))
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn extract_thread_model(result: &Value) -> Option<String> {
    result
        .get("model")
        .and_then(Value::as_str)
        .or_else(|| {
            result
                .get("thread")
                .and_then(|t| t.get("model"))
                .and_then(Value::as_str)
        })
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn extract_turn_id(value: &Value) -> Option<String> {
    value
        .get("turn")
        .and_then(|t| t.get("id"))
        .and_then(Value::as_str)
        .or_else(|| value.get("turnId").and_then(Value::as_str))
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn extract_delta_text(params: &Value) -> Option<String> {
    params
        .get("delta")
        .and_then(Value::as_str)
        .or_else(|| params.get("text").and_then(Value::as_str))
        .or_else(|| {
            params
                .get("msg")
                .and_then(|m| m.get("delta"))
                .and_then(Value::as_str)
        })
        .map(str::to_string)
}

fn extract_error_message(value: &Value) -> String {
    let err_obj = value.get("error");
    let primary = err_obj
        .and_then(|e| e.get("message"))
        .and_then(Value::as_str)
        .or_else(|| err_obj.and_then(Value::as_str))
        .or_else(|| value.get("message").and_then(Value::as_str));
    let details = err_obj
        .and_then(|e| e.get("additionalDetails"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    match (primary, details) {
        (Some(msg), Some(extra)) => format!("{msg} ({extra})"),
        (Some(msg), None) => msg.to_string(),
        (None, Some(extra)) => extra.to_string(),
        (None, None) => "Codex turn failed".to_string(),
    }
}

fn extract_reasoning_item_text(item: &Value) -> Option<String> {
    if let Some(arr) = item.get("summary").and_then(Value::as_array) {
        let joined: Vec<&str> = arr.iter().filter_map(Value::as_str).collect();
        if !joined.is_empty() {
            return Some(joined.join("\n"));
        }
    }
    if let Some(arr) = item.get("content").and_then(Value::as_array) {
        let joined: Vec<&str> = arr.iter().filter_map(Value::as_str).collect();
        if !joined.is_empty() {
            return Some(joined.join("\n"));
        }
    }
    item.get("text")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn extract_command_string(val: Option<&Value>) -> Option<String> {
    let val = val?;
    if let Some(s) = val.as_str() {
        return Some(s.to_string());
    }
    if let Some(arr) = val.as_array() {
        let parts: Vec<&str> = arr.iter().filter_map(Value::as_str).collect();
        if !parts.is_empty() {
            return Some(parts.join(" "));
        }
    }
    None
}

fn format_file_changes_title(item: &Value) -> String {
    let paths: Vec<&str> = item
        .get("changes")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|c| c.get("path").and_then(Value::as_str))
                .collect()
        })
        .unwrap_or_default();
    if paths.is_empty() {
        "File change".to_string()
    } else {
        format!("Edit: {}", truncate_cap(&paths.join(", "), 80))
    }
}

fn format_file_changes(item: &Value) -> Option<String> {
    let changes = item.get("changes").and_then(Value::as_array)?;
    let lines: Vec<String> = changes
        .iter()
        .filter_map(|c| {
            let path = c.get("path").and_then(Value::as_str)?;
            let kind = c
                .get("kind")
                .and_then(|k| k.as_str().or_else(|| k.get("type").and_then(Value::as_str)))
                .unwrap_or("update");
            Some(format!("{kind}: {path}"))
        })
        .collect();
    if lines.is_empty() {
        None
    } else {
        Some(lines.join("\n"))
    }
}

fn rpc_id_string(id: &Value) -> String {
    match id {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};

    struct TempTestDir {
        path: PathBuf,
    }

    impl TempTestDir {
        fn new(prefix: &str) -> Self {
            let path = std::env::temp_dir().join(format!("{prefix}-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&path).expect("create temp test dir");
            Self { path }
        }

        fn path(&self) -> &Path {
            &self.path
        }
    }

    impl Drop for TempTestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    /// Write a scripted mock `codex` executable (Python 3) that speaks the
    /// `codex app-server` JSON-RPC 2.0 protocol and logs every spawn, request,
    /// response, and clean exit to `log_path`.
    fn write_mock_codex_binary(dir: &Path, log_path: &Path) -> String {
        let script_path = dir.join("mock-codex");
        let script = r#"#!/usr/bin/env python3
import json
import os
import sys
import time

log_path = os.environ["MOCK_CODEX_LOG"]
mode = os.environ.get("MOCK_CODEX_MODE", "standard")
pid = os.getpid()

def log(entry):
    entry["pid"] = pid
    with open(log_path, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\n")

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

log({"event": "spawn", "argv": sys.argv[1:]})

if len(sys.argv) < 2 or sys.argv[1] != "app-server":
    sys.stderr.write(f"unexpected args: {sys.argv[1:]}\n")
    sys.exit(2)

turn_counter = 0
active_thread_id = None
pending_turn = None
pending_steer_rpc_id = None
resume_attempts = 0
unarchived = False
resumed = False
perm_replied = False
tool_call_replied = False

for raw_line in sys.stdin:
    line = raw_line.strip()
    if not line:
        continue
    msg = json.loads(line)
    log({"event": "recv", "msg": msg})

    method = msg.get("method")
    rpc_id = msg.get("id")
    params = msg.get("params") or {}

    # Client response to our server-initiated approval / user-input request.
    if method is None and rpc_id is not None:
        if mode == "ask":
            if rpc_id == 101:
                # Command approval received -> next send a file change approval.
                send({
                    "id": 102,
                    "method": "item/fileChange/requestApproval",
                    "params": {
                        "threadId": active_thread_id,
                        "turnId": pending_turn,
                        "itemId": "fc-1",
                        "reason": "Write summary file",
                        "grantRoot": "/tmp",
                        "startedAtMs": 1001,
                    },
                })
            elif rpc_id == 102:
                # File approval received -> next send a user input request.
                send({
                    "id": 103,
                    "method": "item/tool/requestUserInput",
                    "params": {
                        "threadId": active_thread_id,
                        "turnId": pending_turn,
                        "itemId": "ui-1",
                        "isBlocking": True,
                        "questions": [
                            {
                                "id": "q-env",
                                "header": "Environment",
                                "question": "Which target environment?",
                                "options": [
                                    {"label": "staging", "description": "Staging cluster"},
                                    {"label": "prod", "description": "Production cluster"},
                                ],
                            }
                        ],
                    },
                })
            elif rpc_id == 103:
                send({
                    "method": "item/agentMessage/delta",
                    "params": {
                        "threadId": active_thread_id,
                        "turnId": pending_turn,
                        "itemId": "msg-approval",
                        "delta": "All approvals processed.",
                    },
                })
                send({
                    "method": "turn/completed",
                    "params": {
                        "threadId": active_thread_id,
                        "turn": {"id": pending_turn, "status": "completed"},
                    },
                })
                pending_turn = None
        elif mode == "permissions_and_dynamic_tool":
            if rpc_id == 401:
                tool_call_replied = True
            elif rpc_id == 402:
                perm_replied = True
            if tool_call_replied and perm_replied and pending_turn is not None:
                send({
                    "method": "item/agentMessage/delta",
                    "params": {
                        "threadId": active_thread_id,
                        "turnId": pending_turn,
                        "itemId": "msg-perm",
                        "delta": "Permissions and dynamic tool handled.",
                    },
                })
                send({
                    "method": "turn/completed",
                    "params": {
                        "threadId": active_thread_id,
                        "turn": {"id": pending_turn, "status": "completed"},
                    },
                })
                pending_turn = None
        elif mode == "mcp_elicitation_guard":
            if rpc_id == 501 and pending_turn is not None:
                send({
                    "method": "item/agentMessage/delta",
                    "params": {
                        "threadId": active_thread_id,
                        "turnId": pending_turn,
                        "itemId": "msg-mcp",
                        "delta": "MCP elicitation handled.",
                    },
                })
                send({
                    "method": "turn/completed",
                    "params": {
                        "threadId": active_thread_id,
                        "turn": {"id": pending_turn, "status": "completed"},
                    },
                })
                pending_turn = None
        continue

    if method == "initialize":
        send({
            "id": rpc_id,
            "result": {
                "userAgent": "mock-codex/0.180.0",
                "platformOs": "linux",
            },
        })
    elif method == "initialized":
        pass
    elif method == "thread/start":
        if mode == "cancel_during_handshake":
            time.sleep(0.18)
        active_thread_id = os.environ.get("MOCK_THREAD_ID", "thr-started-1")
        send({
            "id": rpc_id,
            "result": {
                "thread": {
                    "id": active_thread_id,
                    "model": params.get("model") or "gpt-6.3-astra",
                },
                "model": params.get("model") or "gpt-6.3-astra",
            },
        })
        if mode == "child_bg_idle":
            send({
                "method": "thread/started",
                "params": {"thread": {"id": "thr-child-bg"}},
            })
            send({
                "method": "turn/started",
                "params": {"threadId": "thr-child-bg", "turn": {"id": "child-turn-1"}},
            })
            time.sleep(0.18)
            send({
                "method": "turn/completed",
                "params": {
                    "threadId": "thr-child-bg",
                    "turn": {"id": "child-turn-1", "status": "completed"},
                },
            })
            send({
                "method": "thread/closed",
                "params": {"threadId": "thr-child-bg"},
            })
    elif method == "thread/unarchive":
        unarchived = True
        send({"id": rpc_id, "result": {}})
    elif method == "thread/resume":
        resume_attempts += 1
        tid = params.get("threadId", "thr-resumed-1")
        if mode == "resume_not_found":
            send({
                "id": rpc_id,
                "error": {"code": -32602, "message": "thread not found"},
            })
        elif mode == "resume_archived" and not unarchived:
            send({
                "id": rpc_id,
                "error": {"code": -32600, "message": f"thread {tid} is archived"},
            })
        elif mode == "resume_transient" and resume_attempts == 1:
            send({
                "id": rpc_id,
                "error": {"code": -32600, "message": f"thread {tid} is closing"},
            })
        elif mode == "resume_transient" and resume_attempts == 2:
            send({
                "id": rpc_id,
                "error": {"code": -32600, "message": f"thread {tid} already has an active writer"},
            })
        elif mode == "resume_other_err":
            send({
                "id": rpc_id,
                "error": {"code": -32000, "message": "permission denied"},
            })
        else:
            active_thread_id = tid
            resumed = True
            send({
                "id": rpc_id,
                "result": {
                    "thread": {"id": active_thread_id},
                    "model": params.get("model") or "gpt-6.3-astra",
                },
            })
    elif method == "turn/steer":
        steer_text = ""
        inp = params.get("input") or []
        if inp and isinstance(inp[0], dict):
            steer_text = inp[0].get("text", "")
        if mode == "steer_ok":
            send({"id": rpc_id, "result": {"turnId": pending_turn}})
            send({
                "method": "item/agentMessage/delta",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": pending_turn,
                    "itemId": "msg-steer",
                    "delta": f" + Steered: {steer_text}",
                },
            })
            send({
                "method": "turn/completed",
                "params": {
                    "threadId": active_thread_id,
                    "turn": {"id": pending_turn, "status": "completed"},
                },
            })
            pending_turn = None
        elif mode == "steer_not_steerable":
            send({
                "id": rpc_id,
                "error": {
                    "code": -32600,
                    "message": "active turn is not steerable",
                    "data": {"codexErrorInfo": {"activeTurnNotSteerable": {"turnKind": "compact"}}},
                },
            })
            # Let the client process the error while turn-1 is still active, then complete turn-1.
            time.sleep(0.06)
            send({
                "method": "turn/completed",
                "params": {
                    "threadId": active_thread_id,
                    "turn": {"id": pending_turn, "status": "completed"},
                },
            })
            pending_turn = None
        elif mode == "steer_race_finished":
            # Turn completes right before the steer error arrives.
            send({
                "method": "turn/completed",
                "params": {
                    "threadId": active_thread_id,
                    "turn": {"id": pending_turn, "status": "completed"},
                },
            })
            pending_turn = None
            send({
                "id": rpc_id,
                "error": {"code": -32600, "message": "no active turn"},
            })
        elif mode == "steer_cancel_race":
            # Hold steer RPC until turn/interrupt arrives, then reply steer with
            # `no active turn` after `turn/completed(interrupted)`!
            pending_steer_rpc_id = rpc_id
        elif mode == "steer_unexpected_err":
            send({
                "id": rpc_id,
                "error": {"code": -32000, "message": "internal steer failure"},
            })
            send({
                "method": "turn/completed",
                "params": {
                    "threadId": active_thread_id,
                    "turn": {"id": pending_turn, "status": "completed"},
                },
            })
            pending_turn = None
    elif method == "turn/start":
        if mode == "invalid_model_rollback" and params.get("model") == "bad-model-xyz":
            send({
                "id": rpc_id,
                "error": {"code": -32602, "message": "invalid model: bad-model-xyz"},
            })
            continue
        turn_counter += 1
        turn_id = f"turn-{turn_counter}"
        pending_turn = turn_id
        send({
            "id": rpc_id,
            "result": {"turn": {"id": turn_id, "status": "inProgress"}},
        })
        send({
            "method": "turn/started",
            "params": {
                "threadId": active_thread_id,
                "turn": {"id": turn_id, "status": "inProgress"},
            },
        })

        prompt_text = ""
        inp = params.get("input") or []
        if inp and isinstance(inp[0], dict):
            prompt_text = inp[0].get("text", "")

        if mode == "ask":
            send({
                "id": 101,
                "method": "item/commandExecution/requestApproval",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "itemId": "cmd-1",
                    "command": "rm -rf /tmp/cache",
                    "reason": "Clear temporary cache",
                    "startedAtMs": 1000,
                },
            })
        elif mode == "fail":
            send({
                "method": "error",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "willRetry": False,
                    "error": {"message": "rate limit exceeded"},
                },
            })
            send({
                "method": "turn/completed",
                "params": {
                    "threadId": active_thread_id,
                    "turn": {
                        "id": turn_id,
                        "status": "failed",
                        "error": {"message": "rate limit exceeded"},
                    },
                },
            })
            pending_turn = None
        elif mode in ("cancel", "cancel_hang", "cancel_interrupt_err", "steer_ok", "steer_not_steerable", "steer_race_finished", "steer_cancel_race", "steer_unexpected_err") and turn_counter == 1 and not resumed:
            # Stay active until turn/interrupt or turn/steer arrives.
            send({
                "method": "item/agentMessage/delta",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "itemId": "msg-active",
                    "delta": "Working...",
                },
            })
        elif mode == "cancel_with_approval" and turn_counter == 1 and not resumed:
            send({
                "id": 201,
                "method": "item/commandExecution/requestApproval",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "itemId": "cmd-cancel",
                    "command": "echo hold",
                    "reason": "Hold for cancel test",
                },
            })
        elif mode == "thread_closed" and turn_counter == 1 and not resumed:
            send({
                "id": 301,
                "method": "item/commandExecution/requestApproval",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "itemId": "cmd-close",
                    "command": "echo closing",
                    "reason": "Will close",
                },
            })
            time.sleep(0.05)
            send({
                "method": "thread/closed",
                "params": {"threadId": active_thread_id},
            })
            pending_turn = None
        elif mode == "permissions_and_dynamic_tool":
            send({
                "id": 401,
                "method": "item/tool/call",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "callId": "call-1",
                    "tool": "custom_tool",
                    "arguments": {},
                },
            })
            send({
                "id": 402,
                "method": "item/permissions/requestApproval",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "itemId": "perm-1",
                    "reason": "Need network access",
                    "permissions": {"network": {"enabled": True}},
                },
            })
        elif mode == "mcp_elicitation_guard":
            send({
                "id": 501,
                "method": "mcpServer/elicitation/request",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "mode": "form",
                    "message": "Provide API settings",
                    "requestedSchema": {
                        "type": "object",
                        "required": ["endpoint"],
                        "properties": {"endpoint": {"type": "string"}},
                    },
                },
            })
        else:
            # Rich streaming turn: reasoning, tools, deltas, completed.
            send({
                "method": "item/reasoning/summaryTextDelta",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "itemId": "rsn-1",
                    "summaryIndex": 0,
                    "delta": "Plan step 1. ",
                },
            })
            send({
                "method": "item/reasoning/textDelta",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "itemId": "rsn-1",
                    "contentIndex": 0,
                    "delta": "Checking files.",
                },
            })
            send({
                "method": "item/completed",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "item": {
                        "id": "rsn-1",
                        "type": "reasoning",
                        "summary": ["Plan step 1. "],
                        "content": ["Checking files."],
                    },
                },
            })
            send({
                "method": "item/started",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "item": {
                        "id": "cmd-1",
                        "type": "commandExecution",
                        "command": "echo hi",
                        "status": "inProgress",
                    },
                },
            })
            send({
                "method": "item/completed",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "item": {
                        "id": "cmd-1",
                        "type": "commandExecution",
                        "command": "echo hi",
                        "status": "completed",
                        "exitCode": 0,
                        "aggregatedOutput": "hi\n",
                    },
                },
            })
            send({
                "method": "item/started",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "item": {
                        "id": "mcp-1",
                        "type": "mcpToolCall",
                        "server": "github",
                        "tool": "list_prs",
                        "status": "inProgress",
                    },
                },
            })
            send({
                "method": "item/completed",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "item": {
                        "id": "mcp-1",
                        "type": "mcpToolCall",
                        "server": "github",
                        "tool": "list_prs",
                        "status": "completed",
                        "result": {"count": 2},
                    },
                },
            })
            send({
                "method": "item/agentMessage/delta",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "itemId": "msg-1",
                    "delta": f"Reply({params.get('model')}/{params.get('effort')}): ",
                },
            })
            send({
                "method": "item/agentMessage/delta",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "itemId": "msg-1",
                    "delta": prompt_text,
                },
            })
            # Completed agentMessage should NOT duplicate streamed delta text.
            send({
                "method": "item/completed",
                "params": {
                    "threadId": active_thread_id,
                    "turnId": turn_id,
                    "item": {
                        "id": "msg-1",
                        "type": "agentMessage",
                        "text": f"Reply({params.get('model')}/{params.get('effort')}): {prompt_text}",
                    },
                },
            })
            send({
                "method": "turn/completed",
                "params": {
                    "threadId": active_thread_id,
                    "turn": {"id": turn_id, "status": "completed"},
                },
            })
            pending_turn = None
    elif method == "turn/interrupt":
        if mode == "cancel_hang":
            # Acknowledge RPC but never emit turn/completed so cancel watchdog fires.
            send({"id": rpc_id, "result": {}})
        elif mode == "cancel_interrupt_err":
            send({
                "id": rpc_id,
                "error": {"code": -32000, "message": "interrupt failed"},
            })
        else:
            send({"id": rpc_id, "result": {}})
            send({
                "method": "turn/completed",
                "params": {
                    "threadId": active_thread_id,
                    "turn": {
                        "id": params.get("turnId") or pending_turn,
                        "status": "interrupted",
                    },
                },
            })
            if pending_steer_rpc_id is not None:
                send({
                    "id": pending_steer_rpc_id,
                    "error": {"code": -32600, "message": "no active turn"},
                })
                pending_steer_rpc_id = None
            pending_turn = None

log({"event": "exit"})
"#;
        std::fs::write(&script_path, script).expect("write mock codex script");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = std::fs::metadata(&script_path).unwrap().permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&script_path, perms).unwrap();
        }
        let _ = log_path;
        script_path.to_string_lossy().into_owned()
    }

    fn read_mock_log(log_path: &Path) -> Vec<Value> {
        let Ok(content) = std::fs::read_to_string(log_path) else {
            return Vec::new();
        };
        content
            .lines()
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .collect()
    }

    async fn collect_until(
        rx: &mut mpsc::Receiver<MachineToHub>,
        mut done: impl FnMut(&MachineToHub) -> bool,
    ) -> Vec<MachineToHub> {
        let mut out = Vec::new();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        loop {
            match tokio::time::timeout_at(deadline, rx.recv()).await {
                Ok(Some(msg)) => {
                    let finished = done(&msg);
                    out.push(msg);
                    if finished {
                        return out;
                    }
                }
                _ => panic!("timed out waiting for expected message; collected: {out:?}"),
            }
        }
    }

    fn events_of(msgs: &[MachineToHub]) -> Vec<&AgentEvent> {
        msgs.iter()
            .filter_map(|m| match m {
                MachineToHub::AgentSessionEvent { event, .. } => Some(event),
                _ => None,
            })
            .collect()
    }

    fn is_turn_ended_idle(saw_turn_end: &mut bool, msg: &MachineToHub) -> bool {
        if matches!(
            msg,
            MachineToHub::AgentSessionEvent {
                event: AgentEvent::TurnEnded { .. },
                ..
            }
        ) {
            *saw_turn_end = true;
        }
        *saw_turn_end
            && matches!(
                msg,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
    }

    #[test]
    fn parse_model_and_effort_variants() {
        assert_eq!(
            parse_model_and_effort("gpt-6.3-astra"),
            (Some("gpt-6.3-astra".to_string()), None)
        );
        assert_eq!(
            parse_model_and_effort("gpt-6.3-astra::high"),
            (Some("gpt-6.3-astra".to_string()), Some("high".to_string()))
        );
        assert_eq!(
            parse_model_and_effort("gpt-6.3-astra@medium"),
            (
                Some("gpt-6.3-astra".to_string()),
                Some("medium".to_string())
            )
        );
        assert_eq!(parse_model_and_effort("  "), (None, None));
        assert_eq!(
            parse_model_and_effort("gpt-6.3-astra::"),
            (Some("gpt-6.3-astra".to_string()), None)
        );
    }

    #[tokio::test]
    async fn handshake_thread_start_and_streaming_events() {
        let dir = TempTestDir::new("offdesk-codex-basic");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            ("MOCK_THREAD_ID".to_string(), "thr-basic-42".to_string()),
            ("SECRET_TOKEN".to_string(), "super-secret-value".to_string()),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-1".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            Some("gpt-6.3-astra".to_string()),
            0,
            env,
            Some("Be concise.".to_string()),
            None,
            tx,
        );

        let ready = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        assert!(ready.iter().any(|m| matches!(
            m,
            MachineToHub::AgentSessionUpdate {
                acp_session_id: Some(tid),
                current_model_id: Some(model),
                ..
            } if tid == "thr-basic-42" && model == "gpt-6.3-astra"
        )));

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "hello super-secret-value".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        let mut saw_end = false;
        let turn_msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        let evs = events_of(&turn_msgs);

        assert!(matches!(
            evs[0],
            AgentEvent::UserMessage { text } if text == "hello super-secret-value"
        ));
        assert!(evs
            .iter()
            .any(|e| matches!(e, AgentEvent::ThoughtChunk { text } if text == "Plan step 1. ")));
        assert!(evs
            .iter()
            .any(|e| matches!(e, AgentEvent::ThoughtChunk { text } if text == "Checking files.")));
        assert!(evs.iter().any(|e| matches!(
            e,
            AgentEvent::ToolCall {
                tool_call_id,
                kind: Some(kind),
                status,
                ..
            } if tool_call_id == "cmd-1" && kind == "command" && status == "running"
        )));
        assert!(evs.iter().any(|e| matches!(
            e,
            AgentEvent::ToolCallUpdate {
                tool_call_id,
                status: Some(status),
                content: Some(content),
            } if tool_call_id == "cmd-1" && status == "completed" && content.contains("hi")
        )));
        assert!(evs.iter().any(|e| matches!(
            e,
            AgentEvent::ToolCall {
                tool_call_id,
                title,
                kind: Some(kind),
                ..
            } if tool_call_id == "mcp-1" && title == "github/list_prs" && kind == "mcp"
        )));

        // Streamed text chunks should NOT be duplicated by item/completed, and secrets are redacted.
        let streamed_text: String = evs
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(
            streamed_text,
            "Reply(gpt-6.3-astra/None): hello [REDACTED:SECRET_TOKEN]"
        );

        assert!(evs.iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "end_turn"
        )));

        // Verify handshake & thread/start wire requests.
        let log = read_mock_log(&log_path);
        let methods: Vec<&str> = log
            .iter()
            .filter(|e| e["event"] == "recv")
            .filter_map(|e| e["msg"]["method"].as_str())
            .collect();
        assert_eq!(
            methods,
            vec!["initialize", "initialized", "thread/start", "turn/start"]
        );

        let thread_start = log
            .iter()
            .find(|e| e["event"] == "recv" && e["msg"]["method"] == "thread/start")
            .unwrap();
        assert_eq!(
            thread_start["msg"]["params"]["developerInstructions"],
            "Be concise."
        );
        assert_eq!(thread_start["msg"]["params"]["approvalPolicy"], "never");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
        assert!(handle.ended.load(Ordering::Acquire));
    }

    #[tokio::test]
    async fn zero_restart_set_model_and_effort_switching() {
        let dir = TempTestDir::new("offdesk-codex-model");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([(
            "MOCK_CODEX_LOG".to_string(),
            log_path.to_string_lossy().into_owned(),
        )]);

        let handle = spawn_codex_app_server_session(
            "sess-model".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            Some("gpt-6.3-astra".to_string()),
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        // Switch model + effort via `::` syntax with zero process restart.
        handle
            .cmd_tx
            .send(SessionCommand::SetModel {
                model_id: "gpt-6.3-astra::high".to_string(),
            })
            .await
            .unwrap();

        let update = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    current_model_id: Some(ref mid),
                    ..
                } if mid == "gpt-6.3-astra::high"
            )
        })
        .await;
        assert!(!update.is_empty());

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "turn one".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let mut saw_end = false;
        let t1 = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        let t1_text: String = events_of(&t1)
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(t1_text, "Reply(gpt-6.3-astra/high): turn one");

        // Switch again via `@` syntax.
        handle
            .cmd_tx
            .send(SessionCommand::SetModel {
                model_id: "gpt-6.3-astra@medium".to_string(),
            })
            .await
            .unwrap();
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "turn two".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let mut saw_end2 = false;
        let t2 = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end2, m)).await;
        let t2_text: String = events_of(&t2)
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(t2_text, "Reply(gpt-6.3-astra/medium): turn two");

        // Exactly ONE spawn happened — zero restarts across model/effort switches!
        let log = read_mock_log(&log_path);
        let spawns: Vec<i64> = log
            .iter()
            .filter(|e| e["event"] == "spawn")
            .filter_map(|e| e["pid"].as_i64())
            .collect();
        assert_eq!(spawns.len(), 1, "expected zero restarts, got spawns: {spawns:?}");

        let turn_starts: Vec<&Value> = log
            .iter()
            .filter(|e| e["event"] == "recv" && e["msg"]["method"] == "turn/start")
            .collect();
        assert_eq!(turn_starts.len(), 2);
        assert_eq!(turn_starts[0]["msg"]["params"]["model"], "gpt-6.3-astra");
        assert_eq!(turn_starts[0]["msg"]["params"]["effort"], "high");
        assert_eq!(turn_starts[1]["msg"]["params"]["model"], "gpt-6.3-astra");
        assert_eq!(turn_starts[1]["msg"]["params"]["effort"], "medium");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn server_initiated_approval_request_and_answer() {
        let dir = TempTestDir::new("offdesk-codex-approval");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            ("MOCK_CODEX_MODE".to_string(), "ask".to_string()),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-approval".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            false,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "clean cache and deploy".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        // 1. Command execution approval (id=101)
        let q1_msgs = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Asked),
                    ..
                }
            )
        })
        .await;
        assert!(events_of(&q1_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::Question { request_id, prompt, options }
                if request_id == "101"
                && prompt.contains("rm -rf /tmp/cache")
                && options.iter().any(|o| o.id == "accept")
                && options.iter().any(|o| o.id == "decline")
        )));

        handle
            .cmd_tx
            .send(SessionCommand::Answer {
                request_id: "101".to_string(),
                option_id: Some("accept".to_string()),
                text: None,
            })
            .await
            .unwrap();

        // 2. File change approval (id=102) -> decline
        let q2_msgs = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Asked),
                    ..
                }
            )
        })
        .await;
        assert!(events_of(&q2_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::QuestionResolved { request_id } if request_id == "101"
        )));
        assert!(events_of(&q2_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::Question { request_id, .. } if request_id == "102"
        )));

        handle
            .cmd_tx
            .send(SessionCommand::Answer {
                request_id: "102".to_string(),
                option_id: Some("decline".to_string()),
                text: None,
            })
            .await
            .unwrap();

        // 3. Tool user input request (id=103) -> answer with option
        let q3_msgs = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Asked),
                    ..
                }
            )
        })
        .await;
        assert!(events_of(&q3_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::Question { request_id, prompt, options }
                if request_id == "103"
                && prompt.contains("Which target environment?")
                && options.len() == 2
        )));

        handle
            .cmd_tx
            .send(SessionCommand::Answer {
                request_id: "103".to_string(),
                option_id: Some("staging".to_string()),
                text: None,
            })
            .await
            .unwrap();

        let mut saw_end = false;
        let done_msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        assert!(events_of(&done_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::AgentMessageChunk { text } if text == "All approvals processed."
        )));
        assert!(events_of(&done_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "end_turn"
        )));

        // Verify exact JSON-RPC replies received by mock server.
        let log = read_mock_log(&log_path);
        let r101 = log
            .iter()
            .find(|e| e["event"] == "recv" && e["msg"]["id"] == 101)
            .unwrap();
        assert_eq!(r101["msg"]["result"]["decision"], "accept");

        let r102 = log
            .iter()
            .find(|e| e["event"] == "recv" && e["msg"]["id"] == 102)
            .unwrap();
        assert_eq!(r102["msg"]["result"]["decision"], "decline");

        let r103 = log
            .iter()
            .find(|e| e["event"] == "recv" && e["msg"]["id"] == 103)
            .unwrap();
        assert_eq!(
            r103["msg"]["result"]["answers"]["q-env"]["answers"],
            json!(["staging"])
        );

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn cancel_sends_turn_interrupt_without_killing_server() {
        let dir = TempTestDir::new("offdesk-codex-cancel");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            ("MOCK_CODEX_MODE".to_string(), "cancel".to_string()),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-cancel".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "long task".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        // Wait until first delta arrives (confirming turn is active with turnId).
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { .. },
                    ..
                }
            )
        })
        .await;

        handle.cmd_tx.send(SessionCommand::Cancel).await.unwrap();

        let mut saw_end = false;
        let cancel_msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        assert!(events_of(&cancel_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "cancelled"
        )));

        // Next prompt still runs on the EXACT SAME warm server PID!
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "follow up".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let mut saw_end2 = false;
        let follow_msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end2, m)).await;
        assert!(events_of(&follow_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "end_turn"
        )));

        let log = read_mock_log(&log_path);
        let spawns: Vec<i64> = log
            .iter()
            .filter(|e| e["event"] == "spawn")
            .filter_map(|e| e["pid"].as_i64())
            .collect();
        assert_eq!(spawns.len(), 1, "Cancel must NOT kill codex app-server");

        let interrupt = log
            .iter()
            .find(|e| e["event"] == "recv" && e["msg"]["method"] == "turn/interrupt")
            .expect("turn/interrupt must be sent");
        assert_eq!(interrupt["msg"]["params"]["turnId"], "turn-1");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn idle_auto_release_kills_child_and_respawns_with_thread_resume() {
        let dir = TempTestDir::new("offdesk-codex-idle");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            ("MOCK_THREAD_ID".to_string(), "thr-serverless-99".to_string()),
        ]);

        let handle = spawn_codex_app_server_session_with_idle_timeout(
            "sess-idle".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            Some("gpt-6.3-astra".to_string()),
            0,
            env,
            None,
            None,
            Duration::from_millis(50),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(ref tid),
                    ..
                } if tid == "thr-serverless-99"
            )
        })
        .await;

        // Wait for the 50ms idle timeout to release the child process.
        let deadline = tokio::time::Instant::now() + Duration::from_secs(3);
        loop {
            let log = read_mock_log(&log_path);
            if log.iter().any(|e| e["event"] == "exit") {
                break;
            }
            assert!(
                tokio::time::Instant::now() < deadline,
                "child did not exit after idle auto-release timeout; log={log:?}"
            );
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(
            !handle.ended.load(Ordering::Acquire),
            "actor must stay alive after idle child release"
        );

        // Sending a new prompt transparently respawns and calls thread/resume!
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "wake back up".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        let mut saw_end = false;
        let wake_msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        assert!(events_of(&wake_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "end_turn"
        )));

        let log = read_mock_log(&log_path);
        let spawn_pids: Vec<i64> = log
            .iter()
            .filter(|e| e["event"] == "spawn")
            .filter_map(|e| e["pid"].as_i64())
            .collect();
        assert_eq!(spawn_pids.len(), 2, "expected initial spawn + respawn");
        assert_ne!(spawn_pids[0], spawn_pids[1]);

        let resume_req = log
            .iter()
            .find(|e| e["event"] == "recv" && e["msg"]["method"] == "thread/resume")
            .expect("respawn must call thread/resume");
        assert_eq!(resume_req["pid"], spawn_pids[1]);
        assert_eq!(resume_req["msg"]["params"]["threadId"], "thr-serverless-99");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn resume_not_found_falls_back_to_thread_start() {
        let dir = TempTestDir::new("offdesk-codex-resume-fallback");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "resume_not_found".to_string(),
            ),
            (
                "MOCK_THREAD_ID".to_string(),
                "thr-fresh-fallback".to_string(),
            ),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-fallback".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            Some("stale-thread-id".to_string()),
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        let ready = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        assert!(ready.iter().any(|m| matches!(
            m,
            MachineToHub::AgentSessionUpdate {
                acp_session_id: Some(tid),
                ..
            } if tid == "thr-fresh-fallback"
        )));

        let log = read_mock_log(&log_path);
        let methods: Vec<&str> = log
            .iter()
            .filter(|e| e["event"] == "recv")
            .filter_map(|e| e["msg"]["method"].as_str())
            .collect();
        assert_eq!(
            methods,
            vec!["initialize", "initialized", "thread/resume", "thread/start"]
        );

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn error_notification_and_failed_turn_emit_single_error_and_idle() {
        let dir = TempTestDir::new("offdesk-codex-fail");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            ("MOCK_CODEX_MODE".to_string(), "fail".to_string()),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-fail".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "trigger error".to_string(),
                system_prompt_delta: Some("Extra turn context".to_string()),
            })
            .await
            .unwrap();

        let mut saw_end = false;
        let msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        let evs = events_of(&msgs);

        let errors: Vec<&str> = evs
            .iter()
            .filter_map(|e| match e {
                AgentEvent::Error { message } => Some(message.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(errors, vec!["rate limit exceeded"]);
        assert!(evs.iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "error"
        )));

        // Verify `"error"` notification during an active turn does NOT emit a premature
        // `Idle` status update before `TurnEnded`.
        let turn_end_idx = msgs
            .iter()
            .position(|m| {
                matches!(
                    m,
                    MachineToHub::AgentSessionEvent {
                        event: AgentEvent::TurnEnded { .. },
                        ..
                    }
                )
            })
            .expect("TurnEnded must be emitted");
        assert!(
            !msgs[..turn_end_idx].iter().any(|m| matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )),
            "must not emit premature Idle before TurnEnded; msgs={msgs:?}"
        );

        // Verify system_prompt_delta was prepended to turn/start input text.
        let log = read_mock_log(&log_path);
        let turn_start = log
            .iter()
            .find(|e| e["event"] == "recv" && e["msg"]["method"] == "turn/start")
            .unwrap();
        let input_text = turn_start["msg"]["params"]["input"][0]["text"]
            .as_str()
            .unwrap();
        assert!(input_text.contains("Extra turn context"));
        assert!(input_text.ends_with("trigger error"));

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    fn make_test_actor(
        session_id: &str,
        thread_id: Option<&str>,
        auto_run: bool,
        env_vars: HashMap<String, String>,
        outbound: mpsc::Sender<MachineToHub>,
    ) -> CodexAppServerActor {
        CodexAppServerActor {
            session_id: session_id.to_string(),
            binary: "codex".to_string(),
            cwd: "/tmp".to_string(),
            auto_run,
            thread_id: thread_id.map(str::to_string),
            current_model_spec: None,
            current_model: None,
            current_effort: None,
            previous_model_state: None,
            seq: 0,
            env_vars,
            system_prompt_extra: None,
            sandbox: None,
            idle_release_timeout: DEFAULT_IDLE_RELEASE_TIMEOUT,
            cancel_escalation_timeout: DEFAULT_CANCEL_ESCALATION_TIMEOUT,
            agent_daemon: None,
            reattach_snapshot: None,
            outbound,
            ended: Arc::new(AtomicBool::new(false)),
            server: None,
            active_turn: None,
            pending_approvals: HashMap::new(),
            queued_prompts: VecDeque::new(),
            bg_work: CodexBackgroundWorkTracker::default(),
            last_emitted_background_work: None,
            cancel_deadline: None,
            initial_ready_emitted: true,
        }
    }

    #[test]
    fn offdesk_terminal_id_is_exempt_from_redaction() {
        let (tx, _rx) = mpsc::channel(8);
        let mut env_vars = HashMap::new();
        env_vars.insert(
            "OFFDESK_TERMINAL_ID".to_string(),
            "term-codex-uuid-9876".to_string(),
        );
        env_vars.insert("SECRET_TOKEN".to_string(), "codex-secret-token".to_string());
        let actor = make_test_actor("s-codex-env", None, true, env_vars, tx);

        let out = actor.redact("tid=term-codex-uuid-9876 key=codex-secret-token".to_string());
        assert!(out.contains("term-codex-uuid-9876"));
        assert!(out.contains("[REDACTED:SECRET_TOKEN]"));
    }

    #[tokio::test]
    async fn autonomous_turn_started_promotes_active_turn_and_marks_working() {
        let (tx, mut rx) = mpsc::channel(16);
        let mut actor = make_test_actor("s-codex-auto", Some("thread-1"), true, HashMap::new(), tx);

        actor
            .handle_notification("turn/started", &json!({ "turnId": "turn-auto-1" }))
            .await;
        assert_eq!(
            actor.active_turn.as_ref().and_then(|t| t.turn_id.as_deref()),
            Some("turn-auto-1")
        );
        let update = rx.try_recv().expect("Working status update");
        assert!(matches!(
            update,
            MachineToHub::AgentSessionUpdate {
                status: Some(AgentSessionStatus::Working),
                ..
            }
        ));
    }

    #[test]
    fn classify_thread_resume_error_variants() {
        assert_eq!(
            classify_thread_resume_error("thread thr-1 is archived"),
            ThreadResumeErrorKind::Archived
        );
        assert_eq!(
            classify_thread_resume_error("session thr-1 is closing"),
            ThreadResumeErrorKind::Transient
        );
        assert_eq!(
            classify_thread_resume_error("thread thr-1 already has an active writer"),
            ThreadResumeErrorKind::Transient
        );
        assert_eq!(
            classify_thread_resume_error("resource temporarily unavailable"),
            ThreadResumeErrorKind::Transient
        );
        assert_eq!(
            classify_thread_resume_error("no rollout found for thread id thr-1"),
            ThreadResumeErrorKind::NotFound
        );
        assert_eq!(
            classify_thread_resume_error("thread not found"),
            ThreadResumeErrorKind::NotFound
        );
        assert_eq!(
            classify_thread_resume_error("permission denied"),
            ThreadResumeErrorKind::Other
        );
    }

    #[test]
    fn build_thread_resume_params_sets_exclude_turns_true() {
        let (tx, _rx) = mpsc::channel(4);
        let actor = make_test_actor("s-resume-params", Some("thr-1"), true, HashMap::new(), tx);
        let params = actor.build_thread_resume_params("thr-1");
        assert_eq!(params["threadId"], "thr-1");
        assert_eq!(params["excludeTurns"], json!(true));
    }

    #[test]
    fn multi_question_user_input_maps_json_newlines_and_single_answer_cleanly() {
        let qids = vec!["q1".to_string(), "q2".to_string()];

        // JSON object maps each question individually.
        let json_reply = build_server_request_reply(
            &ServerRequestKind::UserInput {
                question_ids: qids.clone(),
            },
            None,
            Some(r#"{"q1": "staging", "q2": ["us-east", "eu-west"]}"#),
        );
        assert_eq!(json_reply["answers"]["q1"]["answers"], json!(["staging"]));
        assert_eq!(
            json_reply["answers"]["q2"]["answers"],
            json!(["us-east", "eu-west"])
        );

        // Matching newline-separated answers map 1-to-1.
        let nl_reply = build_server_request_reply(
            &ServerRequestKind::UserInput {
                question_ids: qids.clone(),
            },
            None,
            Some("alpha\nbeta"),
        );
        assert_eq!(nl_reply["answers"]["q1"]["answers"], json!(["alpha"]));
        assert_eq!(nl_reply["answers"]["q2"]["answers"], json!(["beta"]));

        // Single answer assigns to q1 and leaves q2 empty instead of duplicating.
        let single_reply = build_server_request_reply(
            &ServerRequestKind::UserInput { question_ids: qids },
            None,
            Some("only-first"),
        );
        assert_eq!(
            single_reply["answers"]["q1"]["answers"],
            json!(["only-first"])
        );
        assert_eq!(single_reply["answers"]["q2"]["answers"], json!([]));
    }

    #[test]
    fn mcp_elicitation_guard_detects_forms_urls_and_required_schemas() {
        assert!(mcp_elicitation_requires_user_input(&json!({
            "mode": "form",
            "message": "Enter credentials"
        })));
        assert!(mcp_elicitation_requires_user_input(&json!({
            "mode": "url",
            "url": "https://example.com/auth"
        })));
        assert!(mcp_elicitation_requires_user_input(&json!({
            "message": "Provide token",
            "requestedSchema": {
                "type": "object",
                "required": ["token"],
                "properties": { "token": { "type": "string" } }
            }
        })));
        assert!(!mcp_elicitation_requires_user_input(&json!({
            "message": "Allow read-only MCP call?",
            "requestedSchema": { "type": "object", "properties": {} }
        })));
    }

    #[tokio::test]
    async fn child_thread_notifications_are_isolated_from_root_turn() {
        let (tx, mut rx) = mpsc::channel(32);
        let mut actor = make_test_actor("s-child-iso", Some("thr-root"), true, HashMap::new(), tx);
        actor.active_turn = Some(ActiveTurnState {
            turn_id: Some("root-turn-1".to_string()),
            ..ActiveTurnState::default()
        });

        // Child thread notifications must track background work without touching root turn.
        actor
            .handle_notification(
                "thread/started",
                &json!({ "thread": { "id": "thr-sub-1" } }),
            )
            .await;
        assert!(actor.bg_work.has_active_work());

        actor
            .handle_notification(
                "item/agentMessage/delta",
                &json!({ "threadId": "thr-sub-1", "delta": "subagent text" }),
            )
            .await;
        actor
            .handle_notification(
                "turn/completed",
                &json!({
                    "threadId": "thr-sub-1",
                    "turn": { "id": "sub-turn-1", "status": "completed" }
                }),
            )
            .await;

        assert!(
            actor.active_turn.is_some(),
            "child turn/completed must NOT clear root active_turn"
        );
        assert!(!actor.bg_work.has_active_work());
        let mut bg_snapshots = Vec::new();
        while let Ok(msg) = rx.try_recv() {
            match msg {
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::BackgroundWork { items },
                    ..
                } => bg_snapshots.push(items),
                other => panic!(
                    "child thread notifications must ONLY emit BackgroundWork events (never root text/TurnEnded/Idle), got: {other:?}"
                ),
            }
        }
        assert_eq!(bg_snapshots.len(), 2, "expected start + clear BackgroundWork snapshots");
        assert_eq!(bg_snapshots[0].len(), 1);
        assert_eq!(bg_snapshots[0][0].id, "thr-sub-1");
        assert_eq!(bg_snapshots[0][0].kind, "subagent");
        assert!(bg_snapshots[1].is_empty(), "completion must clear BackgroundWork to []");
    }

    #[tokio::test]
    async fn child_background_work_blocks_idle_auto_release_until_completed() {
        let dir = TempTestDir::new("offdesk-codex-bg-idle");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            ("MOCK_CODEX_MODE".to_string(), "child_bg_idle".to_string()),
            ("MOCK_THREAD_ID".to_string(), "thr-root-bg".to_string()),
        ]);

        let started_at = tokio::time::Instant::now();
        let handle = spawn_codex_app_server_session_with_idle_timeout(
            "sess-bg-idle".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            env,
            None,
            None,
            Duration::from_millis(60),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(ref tid),
                    ..
                } if tid == "thr-root-bg"
            )
        })
        .await;

        // Wait until child exits via idle auto-release; must NOT happen before the 180ms child work ends.
        let deadline = tokio::time::Instant::now() + Duration::from_secs(3);
        loop {
            let log = read_mock_log(&log_path);
            if log.iter().any(|e| e["event"] == "exit") {
                let elapsed = started_at.elapsed();
                assert!(
                    elapsed >= Duration::from_millis(160),
                    "idle release fired too early ({elapsed:?}) while child thread was active"
                );
                break;
            }
            assert!(
                tokio::time::Instant::now() < deadline,
                "child did not idle-release after child background thread completed"
            );
            tokio::time::sleep(Duration::from_millis(15)).await;
        }

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn native_turn_steer_steers_active_turn_without_second_turn_start() {
        let dir = TempTestDir::new("offdesk-codex-steer-ok");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            ("MOCK_CODEX_MODE".to_string(), "steer_ok".to_string()),
            ("MOCK_THREAD_ID".to_string(), "thr-steer-1".to_string()),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-steer-ok".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "initial task".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        // Wait until first delta arrives so turn-1 is active with turn_id known.
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { .. },
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "focus on tests".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        let mut saw_end = false;
        let msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        let evs = events_of(&msgs);

        let user_msgs: Vec<&str> = evs
            .iter()
            .filter_map(|e| match e {
                AgentEvent::UserMessage { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(user_msgs, vec!["focus on tests"]);

        let streamed: String = evs
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert!(streamed.contains("Steered: focus on tests"));

        let log = read_mock_log(&log_path);
        let turn_starts: Vec<&Value> = log
            .iter()
            .filter(|e| e["event"] == "recv" && e["msg"]["method"] == "turn/start")
            .collect();
        assert_eq!(turn_starts.len(), 1, "steer must not send a second turn/start");

        let steer = log
            .iter()
            .find(|e| e["event"] == "recv" && e["msg"]["method"] == "turn/steer")
            .expect("turn/steer must be sent");
        assert_eq!(steer["msg"]["params"]["threadId"], "thr-steer-1");
        assert_eq!(steer["msg"]["params"]["expectedTurnId"], "turn-1");
        assert_eq!(
            steer["msg"]["params"]["input"][0]["text"],
            "focus on tests"
        );

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn turn_steer_not_steerable_falls_back_safely_without_duplicate_user_message() {
        let dir = TempTestDir::new("offdesk-codex-steer-fallback");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "steer_not_steerable".to_string(),
            ),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-steer-fb".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "turn one".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { .. },
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "steered follow up".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        // Wait for BOTH turn-1 AND fallback turn-2 to finish.
        let mut saw_end1 = false;
        let t1_msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end1, m)).await;
        let mut saw_end2 = false;
        let t2_msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end2, m)).await;

        let all_user_msgs: Vec<&str> = events_of(&t1_msgs)
            .into_iter()
            .chain(events_of(&t2_msgs))
            .filter_map(|e| match e {
                AgentEvent::UserMessage { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(
            all_user_msgs,
            vec!["steered follow up"],
            "fallback must NOT emit duplicate UserMessage"
        );

        let t2_streamed: String = events_of(&t2_msgs)
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert!(t2_streamed.contains("steered follow up"));

        let log = read_mock_log(&log_path);
        let methods: Vec<&str> = log
            .iter()
            .filter(|e| e["event"] == "recv")
            .filter_map(|e| e["msg"]["method"].as_str())
            .collect();
        assert_eq!(
            methods,
            vec![
                "initialize",
                "initialized",
                "thread/start",
                "turn/start",
                "turn/steer",
                "turn/start",
            ]
        );

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn turn_steer_race_when_turn_finishes_in_flight_starts_next_turn_once() {
        let dir = TempTestDir::new("offdesk-codex-steer-race");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "steer_race_finished".to_string(),
            ),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-steer-race".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "turn one".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { .. },
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "race follow up".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        let mut saw_end1 = false;
        let t1 = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end1, m)).await;
        let mut saw_end2 = false;
        let t2 = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end2, m)).await;

        let user_msgs: Vec<&str> = events_of(&t1)
            .into_iter()
            .chain(events_of(&t2))
            .filter_map(|e| match e {
                AgentEvent::UserMessage { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(user_msgs, vec!["race follow up"]);

        let t2_text: String = events_of(&t2)
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert!(t2_text.contains("race follow up"));

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn turn_steer_unexpected_error_emits_error_event() {
        let dir = TempTestDir::new("offdesk-codex-steer-err");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "steer_unexpected_err".to_string(),
            ),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-steer-err".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "turn one".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { .. },
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "steer that fails".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        let mut saw_end = false;
        let msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        assert!(events_of(&msgs).iter().any(|e| matches!(
            e,
            AgentEvent::Error { message } if message.contains("internal steer failure")
        )));

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn cancel_watchdog_escalates_to_process_group_kill_and_recovers() {
        let dir = TempTestDir::new("offdesk-codex-cancel-watchdog");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            ("MOCK_CODEX_MODE".to_string(), "cancel_hang".to_string()),
        ]);

        let handle = spawn_codex_app_server_session_with_timeouts(
            "sess-watchdog".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            env,
            None,
            None,
            DEFAULT_IDLE_RELEASE_TIMEOUT,
            Duration::from_millis(120),
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "hanging turn".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { .. },
                    ..
                }
            )
        })
        .await;

        handle.cmd_tx.send(SessionCommand::Cancel).await.unwrap();

        let mut saw_end = false;
        let cancel_msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        assert!(events_of(&cancel_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "cancelled"
        )));

        // Subsequent prompt transparently respawns a fresh server process.
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "fresh turn".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let mut saw_end2 = false;
        let next_msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end2, m)).await;
        assert!(events_of(&next_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "end_turn"
        )));

        let log = read_mock_log(&log_path);
        let spawns: Vec<i64> = log
            .iter()
            .filter(|e| e["event"] == "spawn")
            .filter_map(|e| e["pid"].as_i64())
            .collect();
        assert_eq!(spawns.len(), 2, "watchdog escalation must kill & respawn server");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn cancel_declines_pending_approvals_and_clears_queued_prompts() {
        let dir = TempTestDir::new("offdesk-codex-cancel-approval");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "cancel_with_approval".to_string(),
            ),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-cancel-appr".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            false,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "needs approval".to_string(),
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

        // Queue a prompt while approval is pending, then cancel!
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "should be discarded".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        handle.cmd_tx.send(SessionCommand::Cancel).await.unwrap();

        let mut saw_end = false;
        let msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        let evs = events_of(&msgs);
        assert!(evs.iter().any(|e| matches!(
            e,
            AgentEvent::QuestionResolved { request_id } if request_id == "201"
        )));
        assert!(evs.iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "cancelled"
        )));

        // Give a brief window to ensure discarded queued prompt is NOT started.
        tokio::time::sleep(Duration::from_millis(80)).await;

        let log = read_mock_log(&log_path);
        let cancel_reply = log
            .iter()
            .find(|e| e["event"] == "recv" && e["msg"]["id"] == 201)
            .expect("pending approval must receive cancel reply");
        assert_eq!(cancel_reply["msg"]["result"]["decision"], "cancel");

        let turn_starts: Vec<&Value> = log
            .iter()
            .filter(|e| e["event"] == "recv" && e["msg"]["method"] == "turn/start")
            .collect();
        assert_eq!(
            turn_starts.len(),
            1,
            "queued prompt must be cleared by Cancel"
        );

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn cancel_during_handshake_clears_queued_prompts() {
        let dir = TempTestDir::new("offdesk-codex-cancel-hs");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "cancel_during_handshake".to_string(),
            ),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-cancel-hs".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        // Queue a prompt and cancel BEFORE handshake finishes.
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "queued during handshake".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        handle.cmd_tx.send(SessionCommand::Cancel).await.unwrap();

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        tokio::time::sleep(Duration::from_millis(80)).await;
        let log = read_mock_log(&log_path);
        assert!(
            !log.iter()
                .any(|e| e["event"] == "recv" && e["msg"]["method"] == "turn/start"),
            "cancelled handshake prompt must never call turn/start"
        );

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn cancel_escalates_immediately_on_turn_interrupt_rpc_error() {
        let dir = TempTestDir::new("offdesk-codex-cancel-err");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "cancel_interrupt_err".to_string(),
            ),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-cancel-err".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "task".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { .. },
                    ..
                }
            )
        })
        .await;

        handle.cmd_tx.send(SessionCommand::Cancel).await.unwrap();
        let mut saw_end = false;
        let msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        assert!(events_of(&msgs).iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "cancelled"
        )));

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn resume_archived_unarchives_then_resumes_with_exclude_turns() {
        let dir = TempTestDir::new("offdesk-codex-resume-arch");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "resume_archived".to_string(),
            ),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-arch".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            Some("thr-arch-1".to_string()),
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        let ready = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;
        assert!(ready.iter().any(|m| matches!(
            m,
            MachineToHub::AgentSessionUpdate {
                acp_session_id: Some(tid),
                ..
            } if tid == "thr-arch-1"
        )));

        let log = read_mock_log(&log_path);
        let methods: Vec<&str> = log
            .iter()
            .filter(|e| e["event"] == "recv")
            .filter_map(|e| e["msg"]["method"].as_str())
            .collect();
        assert_eq!(
            methods,
            vec![
                "initialize",
                "initialized",
                "thread/resume",
                "thread/unarchive",
                "thread/resume",
            ]
        );
        let first_resume = log
            .iter()
            .find(|e| e["event"] == "recv" && e["msg"]["method"] == "thread/resume")
            .unwrap();
        assert_eq!(first_resume["msg"]["params"]["excludeTurns"], json!(true));

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn resume_transient_retries_with_backoff_without_wiping_thread_id() {
        let dir = TempTestDir::new("offdesk-codex-resume-trans");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "resume_transient".to_string(),
            ),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-trans".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            Some("thr-trans-1".to_string()),
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        let ready = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;
        assert!(ready.iter().any(|m| matches!(
            m,
            MachineToHub::AgentSessionUpdate {
                acp_session_id: Some(tid),
                ..
            } if tid == "thr-trans-1"
        )));

        let log = read_mock_log(&log_path);
        let methods: Vec<&str> = log
            .iter()
            .filter(|e| e["event"] == "recv")
            .filter_map(|e| e["msg"]["method"].as_str())
            .collect();
        assert_eq!(
            methods,
            vec![
                "initialize",
                "initialized",
                "thread/resume",
                "thread/resume",
                "thread/resume",
            ]
        );

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn resume_other_error_fails_without_calling_thread_start() {
        let dir = TempTestDir::new("offdesk-codex-resume-other");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "resume_other_err".to_string(),
            ),
        ]);

        let _handle = spawn_codex_app_server_session(
            "sess-other-err".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            Some("thr-keep-id".to_string()),
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        let log = read_mock_log(&log_path);
        let methods: Vec<&str> = log
            .iter()
            .filter(|e| e["event"] == "recv")
            .filter_map(|e| e["msg"]["method"].as_str())
            .collect();
        assert_eq!(
            methods,
            vec!["initialize", "initialized", "thread/resume"]
        );
    }

    #[tokio::test]
    async fn primary_thread_closed_resolves_approvals_ends_turn_and_respawns() {
        let dir = TempTestDir::new("offdesk-codex-thread-closed");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            ("MOCK_CODEX_MODE".to_string(), "thread_closed".to_string()),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-closed".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            false,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "trigger close".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        let mut saw_end = false;
        let msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        let evs = events_of(&msgs);
        assert!(evs.iter().any(|e| matches!(
            e,
            AgentEvent::QuestionResolved { request_id } if request_id == "301"
        )));
        assert!(evs.iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { .. }
        )));

        // Next prompt transparently respawns a new child process.
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "after close".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let mut saw_end2 = false;
        let respawn_msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end2, m)).await;
        assert!(events_of(&respawn_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "end_turn"
        )));

        let log = read_mock_log(&log_path);
        let spawns: Vec<i64> = log
            .iter()
            .filter(|e| e["event"] == "spawn")
            .filter_map(|e| e["pid"].as_i64())
            .collect();
        assert_eq!(spawns.len(), 2, "primary thread/closed must drop dead server and respawn");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn invalid_set_model_rolls_back_on_turn_start_rejection() {
        let dir = TempTestDir::new("offdesk-codex-model-rollback");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "invalid_model_rollback".to_string(),
            ),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-rollback".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            Some("gpt-6.3-astra::medium".to_string()),
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        // Switch to an invalid model.
        handle
            .cmd_tx
            .send(SessionCommand::SetModel {
                model_id: "bad-model-xyz::high".to_string(),
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    current_model_id: Some(ref mid),
                    ..
                } if mid == "bad-model-xyz::high"
            )
        })
        .await;

        // First prompt fails with invalid model -> must roll back to gpt-6.3-astra::medium!
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "try bad model".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        let mut saw_end = false;
        let fail_msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        assert!(fail_msgs.iter().any(|m| matches!(
            m,
            MachineToHub::AgentSessionUpdate {
                status: Some(AgentSessionStatus::Idle),
                current_model_id: Some(ref mid),
                ..
            } if mid == "gpt-6.3-astra::medium"
        )));

        // Subsequent prompt succeeds using the rolled-back valid model & effort!
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "retry after rollback".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        let mut saw_end2 = false;
        let ok_msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end2, m)).await;
        let streamed: String = events_of(&ok_msgs)
            .iter()
            .filter_map(|e| match e {
                AgentEvent::AgentMessageChunk { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(streamed, "Reply(gpt-6.3-astra/medium): retry after rollback");

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn permissions_request_approval_and_dynamic_tool_call_are_handled() {
        let dir = TempTestDir::new("offdesk-codex-perm-tool");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "permissions_and_dynamic_tool".to_string(),
            ),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-perm-tool".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            false,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "check permissions".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();

        let asked_msgs = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Asked),
                    ..
                }
            )
        })
        .await;
        assert!(events_of(&asked_msgs).iter().any(|e| matches!(
            e,
            AgentEvent::Question { request_id, prompt, .. }
                if request_id == "402" && prompt.contains("Need network access")
        )));

        handle
            .cmd_tx
            .send(SessionCommand::Answer {
                request_id: "402".to_string(),
                option_id: Some("acceptForSession".to_string()),
                text: None,
            })
            .await
            .unwrap();

        let mut saw_end = false;
        let done = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        assert!(events_of(&done).iter().any(|e| matches!(
            e,
            AgentEvent::AgentMessageChunk { text } if text.contains("Permissions and dynamic tool handled.")
        )));

        let log = read_mock_log(&log_path);
        let r401 = log
            .iter()
            .find(|e| e["event"] == "recv" && e["msg"]["id"] == 401)
            .expect("item/tool/call must receive reply");
        assert_eq!(r401["msg"]["result"]["success"], json!(false));
        assert_eq!(r401["msg"]["result"]["contentItems"], json!([]));

        let r402 = log
            .iter()
            .find(|e| e["event"] == "recv" && e["msg"]["id"] == 402)
            .expect("item/permissions/requestApproval must receive reply");
        assert_eq!(r402["msg"]["result"]["scope"], "session");
        assert_eq!(
            r402["msg"]["result"]["permissions"],
            json!({ "network": { "enabled": true } })
        );

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn mcp_elicitation_form_is_not_auto_accepted_in_auto_run_mode() {
        let dir = TempTestDir::new("offdesk-codex-mcp-guard");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "mcp_elicitation_guard".to_string(),
            ),
        ]);

        // auto_run = true! Form elicitation MUST still surface as AgentEvent::Question.
        let handle = spawn_codex_app_server_session(
            "sess-mcp-guard".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "run mcp tool".to_string(),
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
        assert!(events_of(&asked).iter().any(|e| matches!(
            e,
            AgentEvent::Question { request_id, prompt, .. }
                if request_id == "501" && prompt.contains("Provide API settings")
        )));

        handle
            .cmd_tx
            .send(SessionCommand::Answer {
                request_id: "501".to_string(),
                option_id: None,
                text: Some(r#"{"endpoint":"https://api.example.com"}"#.to_string()),
            })
            .await
            .unwrap();

        let mut saw_end = false;
        collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;

        let log = read_mock_log(&log_path);
        let r501 = log
            .iter()
            .find(|e| e["event"] == "recv" && e["msg"]["id"] == 501)
            .expect("mcp elicitation reply");
        assert_eq!(r501["msg"]["result"]["action"], "accept");
        assert_eq!(
            r501["msg"]["result"]["content"],
            json!({ "endpoint": "https://api.example.com" })
        );

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn handle_answer_emits_idle_when_no_active_turn_and_no_more_approvals() {
        let (tx, mut rx) = mpsc::channel(16);
        let mut actor = make_test_actor("s-idle-answer", Some("thr-1"), false, HashMap::new(), tx);

        actor.pending_approvals.insert(
            "req-1".to_string(),
            PendingServerRequest {
                rpc_id: json!(900),
                kind: ServerRequestKind::V2Approval,
            },
        );
        actor
            .handle_answer("req-1".to_string(), Some("accept".to_string()), None)
            .await;

        let ev = rx.try_recv().expect("QuestionResolved");
        assert!(matches!(
            ev,
            MachineToHub::AgentSessionEvent {
                event: AgentEvent::QuestionResolved { ref request_id },
                ..
            } if request_id == "req-1"
        ));
        let upd = rx.try_recv().expect("Idle status update");
        assert!(matches!(
            upd,
            MachineToHub::AgentSessionUpdate {
                status: Some(AgentSessionStatus::Idle),
                ..
            }
        ));
    }

    #[tokio::test]
    async fn cancel_prunes_inflight_turn_steer_so_it_never_resurrects() {
        let dir = TempTestDir::new("offdesk-codex-steer-cancel");
        let log_path = dir.path().join("mock.jsonl");
        let binary = write_mock_codex_binary(dir.path(), &log_path);

        let (tx, mut rx) = mpsc::channel(128);
        let env = HashMap::from([
            (
                "MOCK_CODEX_LOG".to_string(),
                log_path.to_string_lossy().into_owned(),
            ),
            (
                "MOCK_CODEX_MODE".to_string(),
                "steer_cancel_race".to_string(),
            ),
        ]);

        let handle = spawn_codex_app_server_session(
            "sess-steer-cancel".to_string(),
            binary,
            dir.path().to_string_lossy().into_owned(),
            true,
            None,
            None,
            0,
            env,
            None,
            None,
            tx,
        );

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(_),
                    ..
                }
            )
        })
        .await;

        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "turn one".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { .. },
                    ..
                }
            )
        })
        .await;

        // Send a mid-turn steer, then immediately Cancel before turn/steer resolves.
        handle
            .cmd_tx
            .send(SessionCommand::Prompt {
                text: "steered prompt that must not resurrect".to_string(),
                system_prompt_delta: None,
            })
            .await
            .unwrap();
        handle.cmd_tx.send(SessionCommand::Cancel).await.unwrap();

        let mut saw_end = false;
        let msgs = collect_until(&mut rx, |m| is_turn_ended_idle(&mut saw_end, m)).await;
        assert!(events_of(&msgs).iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "cancelled"
        )));

        // Wait briefly to ensure no second turn/start is launched after the late steer error.
        tokio::time::sleep(Duration::from_millis(100)).await;

        let log = read_mock_log(&log_path);
        let turn_starts: Vec<&Value> = log
            .iter()
            .filter(|e| e["event"] == "recv" && e["msg"]["method"] == "turn/start")
            .collect();
        assert_eq!(
            turn_starts.len(),
            1,
            "late turn/steer error after Cancel must NOT resurrect a second turn/start"
        );

        handle.cmd_tx.send(SessionCommand::Kill).await.unwrap();
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
    }

    #[tokio::test]
    async fn reattach_snapshot_seeds_active_turn_for_mid_turn_deltas_and_approvals() {
        let make_meta = || crate::agent_transport::AgentRelayMeta {
            session_id: "codex-reattach-1".to_string(),
            incarnation_id: "inc-1".to_string(),
            agent_kind: "codex_app_server".to_string(),
            cwd: "/tmp".to_string(),
            argv: vec!["codex".to_string(), "app-server".to_string()],
            auto_run: false,
            acp_session_id: Some("thr-1".to_string()),
            current_model_id: None,
            linked_terminal_id: None,
            pid: Some(12345),
            pgid: Some(12345),
            last_hub_seq: 4,
            max_client_rpc_id: 2,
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

        // 1. Idle reattach keeps active_turn = None.
        let (tx1, _rx1) = mpsc::channel(32);
        let mut idle_actor =
            make_test_actor("codex-reattach-1", Some("thr-1"), false, HashMap::new(), tx1);
        assert!(idle_actor
            .apply_reattach_snapshot(ReattachSnapshot {
                meta: make_meta(),
                replayed_lines: Vec::new(),
                pending_requests: Vec::new(),
                stderr_tail: String::new(),
            })
            .await
            .is_none());
        assert!(idle_actor.active_turn.is_none());

        // 2. Mid-turn reattach seeds active_turn so replayed deltas deduplicate item/completed
        //    and answering a restored approval returns status to Working (not Idle).
        let (tx2, mut rx2) = mpsc::channel(64);
        let mut mid_actor =
            make_test_actor("codex-reattach-1", Some("thr-1"), false, HashMap::new(), tx2);
        let delta_line = json!({
            "jsonrpc": "2.0",
            "method": "item/agentMessage/delta",
            "params": { "threadId": "thr-1", "itemId": "msg-1", "delta": "hello from replay" }
        })
        .to_string();
        let approval_req = json!({
            "jsonrpc": "2.0",
            "id": 42,
            "method": "item/commandExecution/requestApproval",
            "params": { "threadId": "thr-1", "command": "ls" }
        });
        assert!(mid_actor
            .apply_reattach_snapshot(ReattachSnapshot {
                meta: make_meta(),
                replayed_lines: vec![delta_line],
                pending_requests: vec![approval_req],
                stderr_tail: String::new(),
            })
            .await
            .is_none());
        assert!(mid_actor.active_turn.is_some());
        assert!(mid_actor
            .active_turn
            .as_ref()
            .unwrap()
            .streamed_agent_message_ids
            .contains("msg-1"));
        assert!(mid_actor.pending_approvals.contains_key("42"));

        // Drain replay messages (delta + Asked).
        let mut drained = Vec::new();
        while let Ok(m) = rx2.try_recv() {
            drained.push(m);
        }
        assert!(drained.iter().any(|m| matches!(
            m,
            MachineToHub::AgentSessionUpdate {
                status: Some(AgentSessionStatus::Asked),
                ..
            }
        )));

        // Answering restored approval MUST transition status to Working (not Idle).
        mid_actor
            .handle_answer("42".to_string(), Some("accept".to_string()), None)
            .await;
        let mut ans_msgs = Vec::new();
        while let Ok(m) = rx2.try_recv() {
            ans_msgs.push(m);
        }
        assert!(
            ans_msgs.iter().any(|m| matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Working),
                    ..
                }
            )),
            "answering restored Codex approval mid-turn must transition to Working: {ans_msgs:?}"
        );

        // Subsequent item/completed for msg-1 MUST NOT emit a duplicate AgentMessageChunk!
        let completed_line = json!({
            "jsonrpc": "2.0",
            "method": "item/completed",
            "params": {
                "threadId": "thr-1",
                "item": { "id": "msg-1", "type": "agentMessage", "text": "hello from replay" }
            }
        })
        .to_string();
        mid_actor.handle_line(&completed_line).await;
        let mut comp_msgs = Vec::new();
        while let Ok(m) = rx2.try_recv() {
            comp_msgs.push(m);
        }
        assert!(
            !comp_msgs.iter().any(|m| matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { .. },
                    ..
                }
            )),
            "item/completed must not duplicate already-streamed replayed delta: {comp_msgs:?}"
        );
    }

    #[tokio::test]
    async fn background_work_events_emit_for_child_subagents_and_collab_and_clear_on_completion_or_close() {
        let (tx, mut rx) = mpsc::channel(64);
        let mut actor = make_test_actor("s-codex-bg-ev", Some("thr-root"), true, HashMap::new(), tx);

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

        // 0. Root turn without child threads emits zero BackgroundWork events.
        actor
            .handle_notification(
                "turn/started",
                &json!({ "threadId": "thr-root", "turn": { "id": "turn-1" } }),
            )
            .await;
        assert!(drain_bg(&mut rx).is_empty());

        // 1. collabAgentToolCall enriches metadata + child thread/started emits BackgroundWork.
        actor
            .handle_notification(
                "item/started",
                &json!({
                    "threadId": "thr-root",
                    "item": {
                        "id": "collab-1",
                        "type": "collabAgentToolCall",
                        "tool": "spawnAgent",
                        "agentNickname": "Auditor",
                        "prompt": "Inspect auth middleware",
                        "receiverThreadIds": ["thr-sub-a"]
                    }
                }),
            )
            .await;
        actor
            .handle_notification(
                "thread/started",
                &json!({ "thread": { "id": "thr-sub-a" } }),
            )
            .await;
        let snaps = drain_bg(&mut rx);
        assert_eq!(snaps.len(), 1);
        assert_eq!(snaps[0].len(), 1);
        assert_eq!(snaps[0][0].id, "thr-sub-a");
        assert_eq!(snaps[0][0].kind, "subagent");
        assert_eq!(snaps[0][0].label, "Auditor");
        assert_eq!(snaps[0][0].detail.as_deref(), Some("Inspect auth middleware"));
        assert_eq!(snaps[0][0].status, "running");
        assert!(snaps[0][0].started_at_ms.is_some());

        // 2. Duplicate child turn/started without metadata change is deduplicated.
        actor
            .handle_notification(
                "turn/started",
                &json!({ "threadId": "thr-sub-a", "turn": { "id": "sub-turn-1" } }),
            )
            .await;
        assert!(drain_bg(&mut rx).is_empty());

        // 3. Second child thread adds sorted entry; completing first shrinks; closing second emits [].
        actor
            .handle_notification(
                "thread/started",
                &json!({
                    "thread": { "id": "thr-sub-b", "name": "Verifier", "preview": "Run tests" }
                }),
            )
            .await;
        let snaps = drain_bg(&mut rx);
        assert_eq!(snaps.len(), 1);
        assert_eq!(snaps[0].len(), 2);
        assert_eq!(snaps[0][0].id, "thr-sub-a");
        assert_eq!(snaps[0][1].id, "thr-sub-b");
        assert_eq!(snaps[0][1].label, "Verifier");
        assert_eq!(snaps[0][1].detail.as_deref(), Some("Run tests"));

        actor
            .handle_notification(
                "turn/completed",
                &json!({
                    "threadId": "thr-sub-a",
                    "turn": { "id": "sub-turn-1", "status": "completed" }
                }),
            )
            .await;
        let snaps = drain_bg(&mut rx);
        assert_eq!(snaps.len(), 1);
        assert_eq!(snaps[0].len(), 1);
        assert_eq!(snaps[0][0].id, "thr-sub-b");

        actor
            .handle_notification("thread/closed", &json!({ "threadId": "thr-sub-b" }))
            .await;
        let snaps = drain_bg(&mut rx);
        assert_eq!(snaps.len(), 1);
        assert!(snaps[0].is_empty(), "closing last child must emit empty []");

        // 4. Root thread/closed clears any active child subagent to [].
        actor
            .handle_notification(
                "thread/started",
                &json!({ "thread": { "id": "thr-sub-c" } }),
            )
            .await;
        assert_eq!(drain_bg(&mut rx).len(), 1);

        actor
            .handle_notification("thread/closed", &json!({ "threadId": "thr-root" }))
            .await;
        let snaps = drain_bg(&mut rx);
        assert_eq!(snaps.len(), 1);
        assert!(snaps[0].is_empty(), "root thread/closed must clear BackgroundWork to []");
    }
}
