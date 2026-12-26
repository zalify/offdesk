//! ACP (Agent Client Protocol) client for agent sessions.
//!
//! Each agent session spawns one child process (command per agent kind,
//! overridable via `acp_agents` in machine.json) speaking ndjson JSON-RPC on
//! stdio. This module normalizes the agent-specific wire format into
//! `AgentEvent`s and per-session state updates that are forwarded to the hub.

use std::collections::{HashMap, VecDeque};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};
use offdesk_protocol::{
    AgentEvent, AgentKind, AgentModelInfo, AgentQuestionOption, AgentSessionStatus,
    HeadlessSandboxConfig, LiveAgentSessionSummary, MachineToHub,
};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio::sync::mpsc;

/// initialize/session-new/session-load must answer within this window or the
/// session fails with an Error event. The npx-wrapped adapters are slow cold:
/// claude-code-acp's session/new boots a full Claude Code process (~57s
/// measured), and a first-ever npx run also downloads the package.
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(150);
/// tool_call_update content is serialized into the event; cap it so a chatty
/// tool can't flood the hub's event log.
const TOOL_CALL_CONTENT_CAP: usize = 8 * 1024;

/// Default spawn commands per agent kind. Every entry is an argv vector —
/// agents are never spawned through a shell.
pub fn default_agent_commands() -> HashMap<String, Vec<String>> {
    HashMap::from([
        ("kimi".to_string(), vec!["kimi".to_string(), "acp".to_string()]),
        (
            "grok".to_string(),
            vec!["grok".to_string(), "agent".to_string(), "stdio".to_string()],
        ),
        (
            "claude".to_string(),
            vec![
                "npx".to_string(),
                "--yes".to_string(),
                "@zed-industries/claude-code-acp".to_string(),
            ],
        ),
        (
            "codex".to_string(),
            vec![
                "npx".to_string(),
                "--yes".to_string(),
                "@zed-industries/codex-acp".to_string(),
            ],
        ),
        (
            "antigravity".to_string(),
            vec!["agy".to_string(), "acp".to_string()],
        ),
    ])
}

fn agent_kind_key(kind: AgentKind) -> &'static str {
    match kind {
        AgentKind::Claude => "claude",
        AgentKind::Codex => "codex",
        AgentKind::Antigravity => "antigravity",
        AgentKind::Grok => "grok",
        AgentKind::Kimi => "kimi",
    }
}

/// Resolve the argv for an agent kind: machine.json override first, built-in
/// default otherwise. A bare argv[0] that is missing from the service PATH is
/// swapped for its well-known install location when one exists — the node
/// usually runs as a systemd/launchd service whose PATH lacks the per-user
/// bin dirs these CLIs install into.
pub fn resolve_agent_command(
    overrides: &HashMap<String, Vec<String>>,
    kind: AgentKind,
) -> Vec<String> {
    let defaults = default_agent_commands();
    let mut argv = overrides
        .get(agent_kind_key(kind))
        .or_else(|| defaults.get(agent_kind_key(kind)))
        .cloned()
        .expect("every agent kind has a default command");
    if !argv[0].contains('/') && !on_path(&argv[0]) {
        if let Some(found) = well_known_binary(&argv[0]) {
            argv[0] = found;
        }
    }
    argv
}

fn on_path(name: &str) -> bool {
    let Some(path) = std::env::var_os("PATH") else {
        return false;
    };
    std::env::split_paths(&path).any(|dir| dir.join(name).is_file())
}

/// Per-user install locations the agent CLIs use, tried in order.
fn well_known_binary(name: &str) -> Option<String> {
    let home = std::env::var_os("HOME")?;
    let home = std::path::PathBuf::from(home);
    let candidates: &[&str] = match name {
        "kimi" => &[".kimi-code/bin/kimi"],
        "grok" => &[".grok/bin/grok"],
        "claude" => &[".local/bin/claude"],
        "npx" => &[".local/node/bin/npx", ".local/bin/npx"],
        _ => &[],
    };
    candidates
        .iter()
        .map(|suffix| home.join(suffix))
        .find(|path| path.is_file())
        .map(|path| path.to_string_lossy().into_owned())
}

pub(crate) enum SessionCommand {
    Prompt {
        text: String,
        system_prompt_delta: Option<String>,
    },
    Answer {
        request_id: String,
        option_id: Option<String>,
        text: Option<String>,
    },
    SetModel {
        model_id: String,
    },
    Cancel,
    Kill,
}

/// Everything the session actor reacts to: hub commands, child stdout lines,
/// child exit, and handshake watchdogs.
enum ActorMsg {
    Command(SessionCommand),
    Line(String),
    Eof(String),
    HandshakeTimeout(u64),
}

/// Maximum number of agent session messages buffered in memory while the
/// Hub WebSocket is disconnected (covers >60s of streaming chunks during a
/// Hub blue-green switch or brief network hiccup).
const DISCONNECT_BUFFER_CAP: usize = 4096;

struct AcpOutboundBroker {
    /// Currently attached Hub outbound sender (None while WS is disconnected).
    hub_tx: Option<mpsc::Sender<MachineToHub>>,
    /// FIFO ring buffer of messages emitted while disconnected (or when send failed).
    buffer: VecDeque<MachineToHub>,
    /// Live summary per session updated from outbound updates/events/exits.
    live_states: HashMap<String, LiveAgentSessionSummary>,
}

impl AcpOutboundBroker {
    fn new() -> Self {
        Self {
            hub_tx: None,
            buffer: VecDeque::new(),
            live_states: HashMap::new(),
        }
    }

    fn record_session_started(
        &mut self,
        session_id: String,
        acp_session_id: Option<String>,
        initial_seq: u64,
    ) {
        self.live_states.insert(
            session_id.clone(),
            LiveAgentSessionSummary {
                session_id,
                status: AgentSessionStatus::Starting,
                acp_session_id,
                last_seq: initial_seq,
            },
        );
    }

    fn observe_outbound(&mut self, msg: &MachineToHub) {
        match msg {
            MachineToHub::AgentSessionUpdate {
                session_id,
                status,
                acp_session_id,
                ..
            } => {
                let entry = self
                    .live_states
                    .entry(session_id.clone())
                    .or_insert_with(|| LiveAgentSessionSummary {
                        session_id: session_id.clone(),
                        status: status.unwrap_or(AgentSessionStatus::Starting),
                        acp_session_id: acp_session_id.clone(),
                        last_seq: 0,
                    });
                if let Some(st) = status {
                    entry.status = *st;
                }
                if let Some(acp) = acp_session_id {
                    entry.acp_session_id = Some(acp.clone());
                }
            }
            MachineToHub::AgentSessionEvent {
                session_id, seq, ..
            } => {
                let entry = self
                    .live_states
                    .entry(session_id.clone())
                    .or_insert_with(|| LiveAgentSessionSummary {
                        session_id: session_id.clone(),
                        status: AgentSessionStatus::Working,
                        acp_session_id: None,
                        last_seq: *seq,
                    });
                if *seq > entry.last_seq {
                    entry.last_seq = *seq;
                }
            }
            MachineToHub::AgentSessionExited { session_id, .. } => {
                self.live_states.remove(session_id);
            }
            _ => {}
        }
    }

    fn push_buffered(&mut self, msg: MachineToHub) {
        if self.buffer.len() >= DISCONNECT_BUFFER_CAP {
            self.buffer.pop_front();
        }
        self.buffer.push_back(msg);
    }
}

struct AcpSessionHandle {
    cmd_tx: mpsc::Sender<SessionCommand>,
    ended: Arc<AtomicBool>,
}

/// Registry of live agent sessions. Lives across Hub WebSocket reconnects so
/// brief Hub restarts / blue-green deployments do not kill running agent
/// processes; events emitted while disconnected are buffered and replayed on
/// reconnect before reporting `ExistingAgentSessions`.
pub struct AcpManager {
    overrides: HashMap<String, Vec<String>>,
    sessions: std::sync::Mutex<HashMap<String, AcpSessionHandle>>,
    outbound: mpsc::Sender<MachineToHub>,
    broker: Option<Arc<tokio::sync::Mutex<AcpOutboundBroker>>>,
}

impl AcpManager {
    pub fn new(overrides: HashMap<String, Vec<String>>, outbound: mpsc::Sender<MachineToHub>) -> Self {
        Self {
            overrides,
            sessions: std::sync::Mutex::new(HashMap::new()),
            outbound,
            broker: None,
        }
    }

    /// Create a persistent `AcpManager` whose outbound events are buffered in
    /// memory across Hub WS disconnects and replayed automatically when
    /// `attach_hub` is called on reconnect.
    pub fn new_persistent(overrides: HashMap<String, Vec<String>>) -> Arc<Self> {
        let (tx, mut rx) = mpsc::channel::<MachineToHub>(512);
        let broker = Arc::new(tokio::sync::Mutex::new(AcpOutboundBroker::new()));
        let broker_task = broker.clone();
        tokio::spawn(async move {
            while let Some(msg) = rx.recv().await {
                let mut guard = broker_task.lock().await;
                guard.observe_outbound(&msg);
                let maybe_tx = guard.hub_tx.clone();
                if let Some(hub_tx) = maybe_tx {
                    match hub_tx.try_send(msg) {
                        Ok(()) => continue,
                        Err(mpsc::error::TrySendError::Full(unsent)) => {
                            // Slow socket: release lock while awaiting capacity, then retry.
                            drop(guard);
                            if let Err(mpsc::error::SendError(unsent)) = hub_tx.send(unsent).await {
                                let mut guard = broker_task.lock().await;
                                guard.hub_tx = None;
                                guard.push_buffered(unsent);
                            }
                        }
                        Err(mpsc::error::TrySendError::Closed(unsent)) => {
                            guard.hub_tx = None;
                            guard.push_buffered(unsent);
                        }
                    }
                } else {
                    guard.push_buffered(msg);
                }
            }
        });

        Arc::new(Self {
            overrides,
            sessions: std::sync::Mutex::new(HashMap::new()),
            outbound: tx,
            broker: Some(broker),
        })
    }

    /// Attach a fresh Hub outbound channel after WS authentication:
    /// 1) Replays all buffered messages from the disconnect window in FIFO order.
    /// 2) Sends `ExistingAgentSessions` listing all still-live sessions so the
    ///    Hub preserves them and reconciles any that died while offline.
    /// 3) Routes all subsequent outbound messages directly to `hub_tx`.
    pub async fn attach_hub(&self, hub_tx: mpsc::Sender<MachineToHub>) {
        let Some(broker) = &self.broker else {
            return;
        };
        let mut guard = broker.lock().await;
        // Prune any sessions whose actor already set `ended` so live_states stays exact.
        let alive_ids: std::collections::HashSet<String> = {
            let mut map = self.sessions.lock().unwrap();
            map.retain(|_, h| !h.ended.load(Ordering::Acquire));
            map.keys().cloned().collect()
        };
        guard.live_states.retain(|id, _| alive_ids.contains(id));

        let buffered_count = guard.buffer.len();
        while let Some(msg) = guard.buffer.pop_front() {
            if let Err(mpsc::error::SendError(unsent)) = hub_tx.send(msg).await {
                guard.buffer.push_front(unsent);
                return;
            }
        }

        let live_sessions: Vec<LiveAgentSessionSummary> =
            guard.live_states.values().cloned().collect();
        if buffered_count > 0 || !live_sessions.is_empty() {
            tracing::info!(
                buffered_events = buffered_count,
                live_agent_sessions = live_sessions.len(),
                "Reattached AcpManager to Hub after reconnect"
            );
        }
        if hub_tx
            .send(MachineToHub::ExistingAgentSessions {
                sessions: live_sessions,
            })
            .await
            .is_err()
        {
            return;
        }
        guard.hub_tx = Some(hub_tx);
    }

    /// Detach the dropped Hub outbound channel without killing running agent
    /// sessions; subsequent events buffer in memory until the next `attach_hub`.
    pub async fn detach_hub(&self) {
        let Some(broker) = &self.broker else {
            return;
        };
        let mut guard = broker.lock().await;
        guard.hub_tx = None;
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn start_session(
        &self,
        session_id: String,
        agent_kind: AgentKind,
        cwd: String,
        auto_run: bool,
        resume_acp_session_id: Option<String>,
        requested_model_id: Option<String>,
        initial_seq: u64,
        env_vars: HashMap<String, String>,
        system_prompt_extra: Option<String>,
        sandbox: Option<HeadlessSandboxConfig>,
    ) {
        // A stale handle (session already running, e.g. duplicate start) is
        // replaced: kill the old process before spawning a new one.
        self.kill(&session_id).await;
        if let Some(broker) = &self.broker {
            broker.lock().await.record_session_started(
                session_id.clone(),
                resume_acp_session_id.clone(),
                initial_seq,
            );
        }
        // Space directories may be saved as `~/...`; a process's working
        // directory is never shell-expanded, so expand it here.
        let cwd = crate::hub_conn::expand_tilde(&cwd);

        // Fast path: when local `claude`, `codex`, or `agy` CLI is installed and no
        // explicit `acp_agents` override is configured, use the direct driver
        // (persistent bidirectional `stream-json` for Claude, `codex app-server`
        // for Codex, headless stream-JSON for Antigravity).
        if let Some(binary) =
            crate::headless_agent::resolve_direct_binary(&self.overrides, agent_kind)
        {
            let handle = match agent_kind {
                AgentKind::Claude => crate::claude_stream_json::spawn_claude_stream_json_session(
                    session_id.clone(),
                    binary,
                    cwd,
                    auto_run,
                    resume_acp_session_id,
                    requested_model_id,
                    initial_seq,
                    env_vars,
                    system_prompt_extra,
                    sandbox,
                    self.outbound.clone(),
                ),
                AgentKind::Codex => crate::codex_app_server::spawn_codex_app_server_session(
                    session_id.clone(),
                    binary,
                    cwd,
                    auto_run,
                    resume_acp_session_id,
                    requested_model_id,
                    initial_seq,
                    env_vars,
                    system_prompt_extra,
                    sandbox,
                    self.outbound.clone(),
                ),
                _ => crate::headless_agent::spawn_headless_session(
                    session_id.clone(),
                    agent_kind,
                    binary,
                    cwd,
                    auto_run,
                    resume_acp_session_id,
                    requested_model_id,
                    initial_seq,
                    env_vars,
                    system_prompt_extra,
                    sandbox,
                    self.outbound.clone(),
                ),
            };
            self.sessions.lock().unwrap().insert(
                session_id,
                AcpSessionHandle {
                    cmd_tx: handle.cmd_tx,
                    ended: handle.ended,
                },
            );
            return;
        }

        let argv = resolve_agent_command(&self.overrides, agent_kind);
        let mut cmd = tokio::process::Command::new(&argv[0]);
        cmd.args(&argv[1..])
            .current_dir(&cwd)
            // A node started from inside a Claude Code terminal would leak
            // these into the adapter, whose nested-session guard then refuses
            // to launch claude. The agents we host are not nested sessions.
            .env_remove("CLAUDECODE")
            .env_remove("CLAUDE_CODE_ENTRYPOINT")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        if agent_kind == AgentKind::Antigravity {
            cmd.env("AGY_CLI_DISABLE_AUTO_UPDATE", "true");
        }
        let spawn = cmd.spawn();

        let mut child = match spawn {
            Ok(child) => child,
            Err(error) => {
                tracing::error!(
                    session_id = %session_id,
                    command = ?argv,
                    "failed to spawn agent: {error}"
                );
                self.emit_event(&session_id, 1, AgentEvent::Error {
                    message: crate::headless_agent::spawn_error_message(&argv.join(" "), &cwd, &error),
                })
                .await;
                let _ = self
                    .outbound
                    .send(MachineToHub::AgentSessionUpdate {
                        session_id: session_id.clone(),
                        status: Some(AgentSessionStatus::Error),
                        title: None,
                        acp_session_id: None,
                        available_models: None,
                        current_model_id: None,
                    })
                    .await;
                let _ = self
                    .outbound
                    .send(MachineToHub::AgentSessionExited {
                        session_id,
                        reason: "spawn failed".to_string(),
                    })
                    .await;
                return;
            }
        };

        let stdin = child.stdin.take().expect("stdin was piped");
        let stdout = child.stdout.take().expect("stdout was piped");

        let (cmd_tx, cmd_rx) = mpsc::channel::<SessionCommand>(64);
        let (actor_tx, actor_rx) = mpsc::channel::<ActorMsg>(256);
        let ended = Arc::new(AtomicBool::new(false));

        // Bridge hub commands into the actor's single event loop.
        {
            let actor_tx = actor_tx.clone();
            tokio::spawn(async move {
                let mut cmd_rx = cmd_rx;
                while let Some(cmd) = cmd_rx.recv().await {
                    if actor_tx.send(ActorMsg::Command(cmd)).await.is_err() {
                        break;
                    }
                }
            });
        }

        // Reader: child stdout → actor. ndjson, one JSON-RPC message per line.
        {
            let actor_tx = actor_tx.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stdout).lines();
                loop {
                    match lines.next_line().await {
                        Ok(Some(line)) => {
                            if actor_tx.send(ActorMsg::Line(line)).await.is_err() {
                                return;
                            }
                        }
                        Ok(None) => {
                            let _ = actor_tx
                                .send(ActorMsg::Eof("agent process closed stdout".to_string()))
                                .await;
                            return;
                        }
                        Err(error) => {
                            let _ = actor_tx
                                .send(ActorMsg::Eof(format!("stdout read failed: {error}")))
                                .await;
                            return;
                        }
                    }
                }
            });
        }

        let actor = SessionActor {
            session_id: session_id.clone(),
            cwd,
            auto_run,
            seq: 0,
            acp_session_id: None,
            resume_acp_session_id,
            suppress_updates: false,
            failed: false,
            pending_question: None,
            queued_commands: std::collections::VecDeque::new(),
            pending: HashMap::new(),
            next_rpc_id: 1,
            available_models: Vec::new(),
            current_model_id: None,
            supports_models: false,
            requested_model_id,
            flush_after_set_model: false,
            modes: None,
            stdin,
            child,
            outbound: self.outbound.clone(),
            self_tx: actor_tx,
            ended: ended.clone(),
        };
        tokio::spawn(actor.run(actor_rx));

        self.sessions.lock().unwrap().insert(
            session_id,
            AcpSessionHandle { cmd_tx, ended },
        );
    }

    pub async fn prompt(
        &self,
        session_id: &str,
        text: String,
        system_prompt_delta: Option<String>,
    ) {
        self.send_command(
            session_id,
            SessionCommand::Prompt {
                text,
                system_prompt_delta,
            },
        )
        .await;
    }

    pub async fn answer(
        &self,
        session_id: &str,
        request_id: String,
        option_id: Option<String>,
        text: Option<String>,
    ) {
        self.send_command(
            session_id,
            SessionCommand::Answer {
                request_id,
                option_id,
                text,
            },
        )
        .await;
    }

    pub async fn cancel(&self, session_id: &str) {
        self.send_command(session_id, SessionCommand::Cancel).await;
    }

    pub async fn set_model(&self, session_id: &str, model_id: String) {
        self.send_command(session_id, SessionCommand::SetModel { model_id })
            .await;
    }

    /// Terminate the agent process. The actor reports AgentSessionExited once
    /// the child's stdout closes.
    pub async fn kill(&self, session_id: &str) {
        let handle = self.sessions.lock().unwrap().remove(session_id);
        if let Some(handle) = handle {
            let _ = handle.cmd_tx.send(SessionCommand::Kill).await;
        }
    }

    /// Kill every session (hub connection dropped or machine shutting down).
    pub async fn kill_all(&self) {
        let handles: Vec<AcpSessionHandle> =
            self.sessions.lock().unwrap().drain().map(|(_, h)| h).collect();
        for handle in handles {
            let _ = handle.cmd_tx.send(SessionCommand::Kill).await;
        }
    }

    async fn send_command(&self, session_id: &str, cmd: SessionCommand) {
        let handle = self.sessions.lock().unwrap().get(session_id).map(|h| {
            (h.cmd_tx.clone(), h.ended.clone())
        });
        let delivered = match handle {
            Some((cmd_tx, ended)) if !ended.load(Ordering::Acquire) => {
                if cmd_tx.send(cmd).await.is_err() {
                    tracing::warn!(session_id = %session_id, "agent session actor is gone");
                    false
                } else {
                    true
                }
            }
            _ => {
                tracing::warn!(session_id = %session_id, "command for unknown agent session");
                false
            }
        };
        if !delivered {
            // Reconcile hub state immediately instead of silently dropping the
            // prompt and leaving the browser stuck on "Thinking...".
            let _ = self
                .outbound
                .send(MachineToHub::AgentSessionExited {
                    session_id: session_id.to_string(),
                    reason: "session not found on machine".to_string(),
                })
                .await;
        }
    }

    async fn emit_event(&self, session_id: &str, seq: u64, event: AgentEvent) {
        let _ = self
            .outbound
            .send(MachineToHub::AgentSessionEvent {
                session_id: session_id.to_string(),
                seq,
                event,
            })
            .await;
    }
}

/// What an in-flight JSON-RPC request is waiting for.
#[derive(Debug, PartialEq)]
enum PendingRpc {
    Initialize,
    SessionNew,
    SessionLoad,
    Prompt,
    /// session/set_model; carries the requested model so the success path can
    /// report it as current.
    SetModel { model_id: String },
}

/// Commands (prompt/answer/cancel) arriving while the handshake is still in
/// flight are queued and flushed in order once the ACP session exists. Real
/// agents take seconds to initialize; rejecting early commands races the UI.
const MAX_QUEUED_COMMANDS: usize = 16;

struct SessionActor {
    session_id: String,
    /// Working directory the agent was spawned with; ACP wants it back in
    /// session/new and session/load params.
    cwd: String,
    auto_run: bool,
    /// Per-session monotonic event sequence, machine-assigned, starts at 1.
    seq: u64,
    acp_session_id: Option<String>,
    resume_acp_session_id: Option<String>,
    /// True while session/load is replaying history: those updates must not
    /// be re-emitted to the hub, which already has them.
    suppress_updates: bool,
    /// Set once the session has failed; guards against duplicate Error events.
    failed: bool,
    /// Parked session/request_permission: (request_id string, JSON-RPC id).
    pending_question: Option<(String, Value)>,
    /// Commands received before the ACP session was ready, in arrival order.
    queued_commands: std::collections::VecDeque<SessionCommand>,
    pending: HashMap<u64, PendingRpc>,
    next_rpc_id: u64,
    /// Model state reported by session/new (or session/load). Normalized from
    /// either ACP shape: the standard `models` key (claude/codex/grok) or
    /// kimi's `configOptions` select whose category is "model".
    available_models: Vec<AgentModelInfo>,
    current_model_id: Option<String>,
    /// False until the agent surfaces any model info; SetModel commands are
    /// rejected locally with an Error event while this is false.
    supports_models: bool,
    /// Create-time model: applied via session/set_model right after the
    /// session is ready, before queued prompts are flushed.
    requested_model_id: Option<String>,
    /// Queued commands flush after the create-time set_model answers, so the
    /// first prompt runs on the requested model.
    flush_after_set_model: bool,
    /// Modes the agent advertised (ACP `modes` key). Parsed and stashed for a
    /// future mode UI; deliberately not surfaced yet.
    modes: Option<Value>,
    stdin: ChildStdin,
    child: Child,
    outbound: mpsc::Sender<MachineToHub>,
    self_tx: mpsc::Sender<ActorMsg>,
    ended: Arc<AtomicBool>,
}

impl SessionActor {
    async fn run(mut self, mut rx: mpsc::Receiver<ActorMsg>) {
        self.begin().await;
        while let Some(msg) = rx.recv().await {
            match msg {
                ActorMsg::Command(cmd) => self.handle_command(cmd).await,
                ActorMsg::Line(line) => self.handle_line(&line).await,
                ActorMsg::Eof(reason) => {
                    self.on_eof(reason).await;
                    break;
                }
                ActorMsg::HandshakeTimeout(id) => self.on_handshake_timeout(id).await,
            }
            if self.ended.load(Ordering::Acquire) {
                break;
            }
        }
        // Never leave the agent running past its session.
        let _ = self.child.kill().await;
    }

    /// Kick off the ACP handshake.
    async fn begin(&mut self) {
        self.send_request(
            PendingRpc::Initialize,
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientCapabilities": {"fs": {"readTextFile": false, "writeTextFile": false}},
            }),
        )
        .await;
    }

    async fn write_message(&mut self, value: &Value) {
        let mut line = serde_json::to_vec(value).expect("JSON-RPC messages serialize");
        line.push(b'\n');
        if let Err(error) = self.stdin.write_all(&line).await {
            tracing::warn!(session_id = %self.session_id, "agent stdin write failed: {error}");
        } else {
            let _ = self.stdin.flush().await;
        }
    }

    async fn send_request(&mut self, kind: PendingRpc, method: &str, params: Value) {
        let id = self.next_rpc_id;
        self.next_rpc_id += 1;
        // Handshake steps fail the session if the agent never answers.
        let needs_watchdog =
            matches!(kind, PendingRpc::Initialize | PendingRpc::SessionNew | PendingRpc::SessionLoad);
        self.pending.insert(id, kind);
        self.write_message(&json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        }))
        .await;

        if needs_watchdog {
            let self_tx = self.self_tx.clone();
            tokio::spawn(async move {
                tokio::time::sleep(HANDSHAKE_TIMEOUT).await;
                let _ = self_tx.send(ActorMsg::HandshakeTimeout(id)).await;
            });
        }
    }

    async fn send_notification(&mut self, method: &str, params: Value) {
        self.write_message(&json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
        }))
        .await;
    }

    async fn handle_command(&mut self, cmd: SessionCommand) {
        // Kill always applies immediately — even mid-handshake.
        if matches!(cmd, SessionCommand::Kill) {
            self.queued_commands.clear();
            self.kill_child().await;
            return;
        }
        if self.acp_session_id.is_some() {
            self.execute_command(cmd).await;
        } else if self.failed {
            self.emit_event(AgentEvent::Error {
                message: "agent session failed to start".to_string(),
            })
            .await;
        } else if self.queued_commands.len() >= MAX_QUEUED_COMMANDS {
            self.emit_event(AgentEvent::Error {
                message: format!(
                    "agent session is still starting and its command queue is full ({MAX_QUEUED_COMMANDS})"
                ),
            })
            .await;
        } else {
            // Still handshaking: queue without an error, flush on ready.
            self.queued_commands.push_back(cmd);
        }
    }

    async fn execute_command(&mut self, cmd: SessionCommand) {
        match cmd {
            SessionCommand::Prompt {
                text,
                system_prompt_delta: _,
            } => self.handle_prompt(text).await,
            SessionCommand::Answer {
                request_id,
                option_id,
                text,
            } => self.handle_answer(request_id, option_id, text).await,
            SessionCommand::SetModel { model_id } => self.handle_set_model(model_id).await,
            SessionCommand::Cancel => {
                if let Some(acp_session_id) = self.acp_session_id.clone() {
                    self.send_notification("session/cancel", json!({"sessionId": acp_session_id}))
                        .await;
                }
            }
            SessionCommand::Kill => self.kill_child().await,
        }
    }

    /// Run the commands that arrived while the handshake was in flight, in
    /// order. Called once the ACP session exists (session/new or session/load
    /// completed).
    async fn flush_queued_commands(&mut self) {
        while let Some(cmd) = self.queued_commands.pop_front() {
            self.execute_command(cmd).await;
        }
    }

    async fn kill_child(&mut self) {
        // Unblock a parked permission request so the agent's own teardown
        // path can run before we kill it.
        if let Some((_, rpc_id)) = self.pending_question.take() {
            self.write_message(&json!({
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": {"outcome": {"outcome": "cancelled"}},
            }))
            .await;
        }
        let _ = self.child.kill().await;
    }

    async fn handle_prompt(&mut self, text: String) {
        let acp_session_id = self
            .acp_session_id
            .clone()
            .expect("execute_command only runs once the ACP session exists");
        // Echo of the prompt: the event log is the full transcript.
        self.emit_event(AgentEvent::UserMessage { text: text.clone() })
            .await;
        self.send_status(AgentSessionStatus::Working).await;
        self.send_request(
            PendingRpc::Prompt,
            "session/prompt",
            json!({
                "sessionId": acp_session_id,
                "prompt": [{"type": "text", "text": text}],
            }),
        )
        .await;
    }

    async fn handle_set_model(&mut self, model_id: String) {
        if !self.supports_models {
            self.emit_event(AgentEvent::Error {
                message: "this agent does not support model switching".to_string(),
            })
            .await;
            return;
        }
        let Some(acp_session_id) = self.acp_session_id.clone() else {
            return;
        };
        self.send_request(
            PendingRpc::SetModel {
                model_id: model_id.clone(),
            },
            "session/set_model",
            json!({"sessionId": acp_session_id, "modelId": model_id}),
        )
        .await;
    }

    /// Record the model/mode state from a session/new or session/load result.
    /// `replace` (session/new) redefines the state; session/load only fills
    /// in what it actually carries.
    fn adopt_session_config(&mut self, result: &Value, replace: bool) {
        let parsed = parse_session_models(result);
        if replace || parsed.is_some() {
            let (models, current) = parsed.unwrap_or_default();
            self.supports_models = !models.is_empty() || current.is_some();
            self.available_models = models;
            self.current_model_id = current;
        }
        if let Some(modes) = result.get("modes") {
            self.modes = Some(modes.clone());
        }
    }

    /// Apply the create-time model, if any: session/set_model first, queued
    /// commands only after it answers (success or error — never blocking the
    /// session on a model the agent refuses).
    async fn apply_requested_model_then_flush(&mut self) {
        let Some(model_id) = self.requested_model_id.take() else {
            self.flush_queued_commands().await;
            return;
        };
        if !self.supports_models {
            self.emit_event(AgentEvent::Error {
                message: format!(
                    "this agent does not support model selection; requested model \"{model_id}\" was not applied"
                ),
            })
            .await;
            self.flush_queued_commands().await;
            return;
        }
        self.flush_after_set_model = true;
        self.handle_set_model(model_id).await;
    }

    async fn handle_answer(
        &mut self,
        request_id: String,
        option_id: Option<String>,
        text: Option<String>,
    ) {
        let Some((pending_request_id, rpc_id)) = self.pending_question.take() else {
            tracing::warn!(
                session_id = %self.session_id,
                request_id = %request_id,
                "answer for a question that is not pending"
            );
            return;
        };
        if pending_request_id != request_id {
            // Not our question: re-park and ignore.
            self.pending_question = Some((pending_request_id, rpc_id));
            return;
        }
        let outcome = match option_id {
            Some(option_id) => json!({"outcome": "selected", "optionId": option_id}),
            // ACP request_permission has no free-form answer channel; a
            // text-only answer cancels the request.
            None => {
                if text.is_some() {
                    tracing::info!(
                        session_id = %self.session_id,
                        "text-only answer has no ACP channel; cancelling the permission request"
                    );
                }
                json!({"outcome": "cancelled"})
            }
        };
        self.write_message(&json!({
            "jsonrpc": "2.0",
            "id": rpc_id,
            "result": {"outcome": outcome},
        }))
        .await;
        self.emit_event(AgentEvent::QuestionResolved { request_id })
            .await;
        self.send_status(AgentSessionStatus::Working).await;
    }

    async fn handle_line(&mut self, line: &str) {
        let message: Value = match serde_json::from_str(line) {
            Ok(message) => message,
            // Malformed output from the child must not kill the session.
            Err(error) => {
                tracing::warn!(
                    session_id = %self.session_id,
                    "ignoring malformed agent output line: {error}"
                );
                return;
            }
        };

        if let Some(method) = message.get("method").and_then(Value::as_str) {
            match method {
                "session/update" => self.handle_session_update(&message).await,
                "session/request_permission" => self.handle_permission_request(&message).await,
                _ => {
                    // Unknown server request: answer method-not-found so the
                    // agent never hangs waiting on us. Notifications carry no
                    // id and are simply ignored (forward-compat).
                    if let Some(id) = message.get("id") {
                        let id = id.clone();
                        self.write_message(&json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": {"code": -32601, "message": format!("method not found: {method}")},
                        }))
                        .await;
                    }
                }
            }
            return;
        }

        if let Some(id) = message.get("id").and_then(Value::as_u64) {
            self.handle_response(id, &message).await;
        }
    }

    async fn handle_session_update(&mut self, message: &Value) {
        let update = message
            .get("params")
            .and_then(|params| params.get("update"))
            .cloned()
            .unwrap_or(Value::Null);
        if self.suppress_updates {
            // session/load history replay: track state only, the hub already
            // has these events.
            return;
        }
        if let Some(event) = map_session_update(&update) {
            self.emit_event(event).await;
        }
    }

    async fn handle_permission_request(&mut self, message: &Value) {
        let Some(rpc_id) = message.get("id").cloned() else {
            return;
        };
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        let options: Vec<&Value> = params
            .get("options")
            .and_then(Value::as_array)
            .map(|options| options.iter().collect())
            .unwrap_or_default();

        if self.auto_run {
            // Auto-run (yolo): pick the first allow option, preferring
            // allow_once. No event is emitted for auto-approved requests.
            let selected = options
                .iter()
                .find(|option| option.get("kind").and_then(Value::as_str) == Some("allow_once"))
                .or_else(|| {
                    options.iter().find(|option| {
                        option
                            .get("kind")
                            .and_then(Value::as_str)
                            .map(|kind| kind.starts_with("allow"))
                            .unwrap_or(false)
                    })
                })
                .and_then(|option| option.get("optionId").and_then(Value::as_str))
                .map(str::to_string);
            let outcome = match selected {
                Some(option_id) => json!({"outcome": "selected", "optionId": option_id}),
                None => json!({"outcome": "cancelled"}),
            };
            self.write_message(&json!({
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": {"outcome": outcome},
            }))
            .await;
            return;
        }

        let request_id = rpc_id_string(&rpc_id);
        let prompt = params
            .get("toolCall")
            .and_then(|tool_call| tool_call.get("title"))
            .and_then(Value::as_str)
            .unwrap_or("Permission requested")
            .to_string();
        let options: Vec<AgentQuestionOption> = options
            .iter()
            .map(|option| AgentQuestionOption {
                id: option
                    .get("optionId")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                label: option
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                detail: None,
            })
            .collect();
        self.pending_question = Some((request_id.clone(), rpc_id));
        self.emit_event(AgentEvent::Question {
            request_id,
            prompt,
            options,
        })
        .await;
        self.send_status(AgentSessionStatus::Asked).await;
    }

    async fn handle_response(&mut self, id: u64, message: &Value) {
        let Some(kind) = self.pending.remove(&id) else {
            return;
        };
        if let Some(error) = message.get("error") {
            let text = error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("unknown JSON-RPC error")
                .to_string();
            self.handle_rpc_error(kind, text).await;
            return;
        }
        let result = message.get("result").cloned().unwrap_or(Value::Null);
        match kind {
            PendingRpc::Initialize => self.start_acp_session().await,
            PendingRpc::SessionNew => {
                self.suppress_updates = false;
                self.acp_session_id = result
                    .get("sessionId")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                self.adopt_session_config(&result, true);
                let _ = self
                    .outbound
                    .send(MachineToHub::AgentSessionUpdate {
                        session_id: self.session_id.clone(),
                        status: Some(AgentSessionStatus::Idle),
                        title: None,
                        acp_session_id: self.acp_session_id.clone(),
                        available_models: Some(self.available_models.clone()),
                        current_model_id: self.current_model_id.clone(),
                    })
                    .await;
                self.apply_requested_model_then_flush().await;
            }
            PendingRpc::SessionLoad => {
                self.suppress_updates = false;
                // The load succeeded, so the resumed id is the live ACP
                // session id again.
                self.acp_session_id = self.resume_acp_session_id.clone();
                self.adopt_session_config(&result, false);
                self.send_status(AgentSessionStatus::Idle).await;
                self.apply_requested_model_then_flush().await;
            }
            PendingRpc::Prompt => {
                let stop_reason = result
                    .get("stopReason")
                    .and_then(Value::as_str)
                    .unwrap_or("end_turn")
                    .to_string();
                self.emit_event(AgentEvent::TurnEnded { stop_reason }).await;
                let status = if self.pending_question.is_some() {
                    AgentSessionStatus::Asked
                } else {
                    AgentSessionStatus::Idle
                };
                self.send_status(status).await;
            }
            PendingRpc::SetModel { model_id } => {
                self.current_model_id = Some(model_id.clone());
                let _ = self
                    .outbound
                    .send(MachineToHub::AgentSessionUpdate {
                        session_id: self.session_id.clone(),
                        status: None,
                        title: None,
                        acp_session_id: None,
                        available_models: None,
                        current_model_id: Some(model_id),
                    })
                    .await;
                if self.flush_after_set_model {
                    self.flush_after_set_model = false;
                    self.flush_queued_commands().await;
                }
            }
        }
    }

    async fn handle_rpc_error(&mut self, kind: PendingRpc, text: String) {
        match kind {
            PendingRpc::SessionLoad => {
                // The agent no longer has that history: start fresh and say so.
                self.suppress_updates = false;
                self.emit_event(AgentEvent::Error {
                    message: format!("session history was not restored: {text}"),
                })
                .await;
                self.start_acp_session_fresh().await;
            }
            PendingRpc::Initialize | PendingRpc::SessionNew => {
                self.fail(format!("ACP handshake failed: {text}")).await;
            }
            PendingRpc::Prompt => {
                self.emit_event(AgentEvent::Error { message: text }).await;
                self.send_status(AgentSessionStatus::Idle).await;
            }
            PendingRpc::SetModel { model_id } => {
                // A refused model switch must not fail the session.
                self.emit_event(AgentEvent::Error {
                    message: format!("model \"{model_id}\" was not applied: {text}"),
                })
                .await;
                if self.flush_after_set_model {
                    self.flush_after_set_model = false;
                    self.flush_queued_commands().await;
                }
            }
        }
    }

    /// Handshake succeeded: resume via session/load when asked to, else
    /// session/new.
    async fn start_acp_session(&mut self) {
        if let Some(acp_session_id) = self.resume_acp_session_id.clone() {
            self.suppress_updates = true;
            self.send_request(
                PendingRpc::SessionLoad,
                "session/load",
                json!({
                    "sessionId": acp_session_id,
                    "cwd": self.cwd,
                    "mcpServers": [],
                }),
            )
            .await;
        } else {
            self.start_acp_session_fresh().await;
        }
    }

    async fn start_acp_session_fresh(&mut self) {
        self.send_request(
            PendingRpc::SessionNew,
            "session/new",
            json!({"cwd": self.cwd, "mcpServers": []}),
        )
        .await;
    }

    async fn on_handshake_timeout(&mut self, id: u64) {
        if let Some(kind) = self.pending.remove(&id) {
            self.fail(format!("ACP {kind:?} timed out after {HANDSHAKE_TIMEOUT:?}"))
                .await;
        }
    }

    /// Fail the session: Error event, Error status, kill the child. The
    /// resulting EOF reports AgentSessionExited.
    async fn fail(&mut self, message: String) {
        if self.failed {
            return;
        }
        self.failed = true;
        // The queued commands die with the session; this Error event is the
        // one notice the queue gets.
        self.queued_commands.clear();
        tracing::error!(session_id = %self.session_id, "{message}");
        self.emit_event(AgentEvent::Error { message }).await;
        self.send_status(AgentSessionStatus::Error).await;
        let _ = self.child.kill().await;
    }

    async fn on_eof(&mut self, reason: String) {
        if self.ended.swap(true, Ordering::AcqRel) {
            return;
        }
        self.queued_commands.clear();
        let status = self
            .child
            .try_wait()
            .ok()
            .flatten()
            .map(|status| format!(" ({status})"))
            .unwrap_or_default();
        let _ = self
            .outbound
            .send(MachineToHub::AgentSessionExited {
                session_id: self.session_id.clone(),
                reason: format!("{reason}{status}"),
            })
            .await;
    }

    async fn emit_event(&mut self, event: AgentEvent) {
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

    async fn send_status(&self, status: AgentSessionStatus) {
        let _ = self
            .outbound
            .send(MachineToHub::AgentSessionUpdate {
                session_id: self.session_id.clone(),
                status: Some(status),
                title: None,
                acp_session_id: None,
                available_models: None,
                current_model_id: None,
            })
            .await;
    }
}

/// JSON-RPC ids can be strings or numbers; the Question request_id is the
/// wire form so the browser can hand it back verbatim in AgentSessionAnswer.
fn rpc_id_string(id: &Value) -> String {
    match id {
        Value::String(value) => value.clone(),
        other => other.to_string(),
    }
}

fn capped(value: &Value, cap: usize) -> String {
    let mut text = serde_json::to_string(value).unwrap_or_default();
    if text.len() > cap {
        let mut end = cap;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
    }
    text
}

fn content_text(update: &Value) -> String {
    update
        .get("content")
        .and_then(|content| content.get("text"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

/// Normalize the model state out of a session/new (or session/load) result.
/// Two shapes exist in the wild (verified by probing the agents):
/// - Standard ACP `models`: `{availableModels: [{modelId, name,
///   description}], currentModelId}` — claude-code-acp, codex-acp, grok.
/// - kimi's `configOptions`: a select whose category is "model", with
///   `options: [{value, name, description?}]` and `currentValue`.
///
/// Returns None when the result carries neither shape (callers keep their
/// previous state then — relevant for session/load).
fn parse_session_models(result: &Value) -> Option<(Vec<AgentModelInfo>, Option<String>)> {
    if let Some(models) = result.get("models") {
        let available = models
            .get("availableModels")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| {
                        Some(AgentModelInfo {
                            model_id: item.get("modelId")?.as_str()?.to_string(),
                            name: item
                                .get("name")
                                .and_then(Value::as_str)
                                .unwrap_or_default()
                                .to_string(),
                            description: item
                                .get("description")
                                .and_then(Value::as_str)
                                .map(str::to_string),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        let current = models
            .get("currentModelId")
            .and_then(Value::as_str)
            .map(str::to_string);
        return Some((available, current));
    }
    let config_options = result.get("configOptions")?.as_array()?;
    let model_option = config_options
        .iter()
        .find(|option| option.get("category").and_then(Value::as_str) == Some("model"))
        .or_else(|| {
            config_options
                .iter()
                .find(|option| option.get("id").and_then(Value::as_str) == Some("model"))
        })?;
    let available = model_option
        .get("options")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    Some(AgentModelInfo {
                        model_id: item.get("value")?.as_str()?.to_string(),
                        name: item
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string(),
                        description: item
                            .get("description")
                            .and_then(Value::as_str)
                            .map(str::to_string),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let current = model_option
        .get("currentValue")
        .and_then(Value::as_str)
        .map(str::to_string);
    Some((available, current))
}

/// Map one ACP session/update payload to a normalized AgentEvent. Unknown
/// update kinds return None and are ignored (forward-compat).
fn map_session_update(update: &Value) -> Option<AgentEvent> {
    let kind = update.get("sessionUpdate")?.as_str()?;
    match kind {
        "agent_message_chunk" => Some(AgentEvent::AgentMessageChunk {
            text: content_text(update),
        }),
        "agent_thought_chunk" => Some(AgentEvent::ThoughtChunk {
            text: content_text(update),
        }),
        "tool_call" => Some(AgentEvent::ToolCall {
            tool_call_id: update
                .get("toolCallId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            title: update
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            kind: update
                .get("kind")
                .and_then(Value::as_str)
                .map(str::to_string),
            status: update
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("pending")
                .to_string(),
        }),
        "tool_call_update" => Some(AgentEvent::ToolCallUpdate {
            tool_call_id: update
                .get("toolCallId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            status: update
                .get("status")
                .and_then(Value::as_str)
                .map(str::to_string),
            content: update.get("content").map(|c| capped(c, TOOL_CALL_CONTENT_CAP)),
        }),
        "plan" => Some(AgentEvent::Plan {
            entries_json: update
                .get("entries")
                .map(|entries| capped(entries, TOOL_CALL_CONTENT_CAP))
                .unwrap_or_else(|| "[]".to_string()),
        }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    // A Space directory saved as `~/...` must start the agent in $HOME/..., not
    // fail with "No such file or directory" (the cwd was used unexpanded).
    #[tokio::test]
    async fn start_session_expands_a_tilde_working_directory() {
        let home = std::env::var("HOME").expect("HOME is set");
        let out = std::env::temp_dir().join(format!("offdesk-acp-cwd-{}", std::process::id()));
        let _ = std::fs::remove_file(&out);
        let overrides = HashMap::from([(
            "kimi".to_string(),
            vec!["sh".to_string(), "-c".to_string(), format!("pwd > {}", out.display())],
        )]);
        let (tx, mut rx) = mpsc::channel(64);
        let manager = AcpManager::new(overrides, tx);
        manager
            .start_session("s1".into(), AgentKind::Kimi, "~".into(), true, None, None, 0, HashMap::new(), None, None)
            .await;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !out.exists() && std::time::Instant::now() < deadline {
            while rx.try_recv().is_ok() {}
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        let pwd = std::fs::read_to_string(&out).expect("the agent process started");
        let _ = std::fs::remove_file(&out);
        assert_eq!(std::fs::canonicalize(pwd.trim()).unwrap(), std::fs::canonicalize(&home).unwrap());
        manager.kill("s1").await;
    }

    #[test]
    fn spawn_error_names_a_missing_working_directory() {
        let err = std::io::Error::from(std::io::ErrorKind::NotFound);
        assert_eq!(
            crate::headless_agent::spawn_error_message("/bin/claude", "/nonexistent/offdesk-dir", &err),
            "working directory not found: /nonexistent/offdesk-dir"
        );
        assert!(crate::headless_agent::spawn_error_message("/bin/claude", "/", &err).starts_with("failed to spawn /bin/claude"));
    }

    #[test]
    fn override_with_absolute_path_is_untouched() {
        let overrides = HashMap::from([(
            "kimi".to_string(),
            vec!["/opt/custom/kimi".to_string(), "acp".to_string()],
        )]);
        assert_eq!(
            resolve_agent_command(&overrides, AgentKind::Kimi),
            vec!["/opt/custom/kimi".to_string(), "acp".to_string()],
        );
    }

    #[test]
    fn missing_bare_binary_falls_back_to_well_known_location() {
        // A name that is neither on PATH nor in a well-known location keeps
        // its bare argv (spawn then fails visibly)...
        let overrides = HashMap::from([(
            "grok".to_string(),
            vec!["definitely-not-a-real-binary-xyz".to_string()],
        )]);
        assert_eq!(
            resolve_agent_command(&overrides, AgentKind::Grok)[0],
            "definitely-not-a-real-binary-xyz",
        );
        // ...while the well-known table only ever swaps in a file that
        // actually exists under HOME (asserted indirectly: whatever comes
        // back either is the bare name or an existing absolute path).
        let resolved = resolve_agent_command(&HashMap::new(), AgentKind::Kimi);
        if resolved[0].contains('/') {
            assert!(std::path::Path::new(&resolved[0]).is_file());
        }
    }

    /// argv for the fake ACP agent, or None when python3/the script is
    /// unavailable (tests then skip). `models: false` spawns it with
    /// FAKE_ACP_MODELS=0 so it advertises no model support.
    fn fake_agent_command(ask: bool, models: bool) -> Option<Vec<String>> {
        let script = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../e2e/fake-acp-agent.py")
            .canonicalize()
            .ok()?;
        let python3_available = std::process::Command::new("python3")
            .arg("-V")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false);
        if !python3_available {
            return None;
        }
        let mut argv: Vec<String> = Vec::new();
        let mut envs: Vec<String> = Vec::new();
        if ask {
            envs.push("FAKE_ACP_ASK=1".to_string());
        }
        if !models {
            envs.push("FAKE_ACP_MODELS=0".to_string());
        }
        if !envs.is_empty() {
            // Env vars without spawning through a shell.
            argv.push("env".to_string());
            argv.extend(envs);
        }
        argv.push("python3".to_string());
        argv.push(script.to_string_lossy().into_owned());
        Some(argv)
    }

    fn harness(ask: bool, models: bool) -> Option<(AcpManager, mpsc::Receiver<MachineToHub>)> {
        let argv = fake_agent_command(ask, models)?;
        let (tx, rx) = mpsc::channel(256);
        let overrides = HashMap::from([("kimi".to_string(), argv)]);
        Some((AcpManager::new(overrides, tx), rx))
    }

    /// Collect hub-bound messages until `done` matches, or fail after 15s.
    async fn collect_until(
        rx: &mut mpsc::Receiver<MachineToHub>,
        mut done: impl FnMut(&MachineToHub) -> bool,
    ) -> Vec<MachineToHub> {
        let mut out = Vec::new();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(15);
        loop {
            match tokio::time::timeout_at(deadline, rx.recv()).await {
                Ok(Some(msg)) => {
                    let finished = done(&msg);
                    out.push(msg);
                    if finished {
                        return out;
                    }
                }
                _ => panic!("timed out waiting for expected message; got so far: {out:?}"),
            }
        }
    }

    fn is_turn_ended(msg: &MachineToHub) -> bool {
        matches!(
            msg,
            MachineToHub::AgentSessionEvent {
                event: AgentEvent::TurnEnded { .. },
                ..
            }
        )
    }

    fn session_ready(msg: &MachineToHub) -> bool {
        matches!(
            msg,
            MachineToHub::AgentSessionUpdate {
                acp_session_id: Some(_),
                ..
            }
        )
    }

    fn events_of(msgs: &[MachineToHub]) -> Vec<(u64, &AgentEvent)> {
        msgs.iter()
            .filter_map(|msg| match msg {
                MachineToHub::AgentSessionEvent { seq, event, .. } => Some((*seq, event)),
                _ => None,
            })
            .collect()
    }

    fn statuses_of(msgs: &[MachineToHub]) -> Vec<AgentSessionStatus> {
        msgs.iter()
            .filter_map(|msg| match msg {
                MachineToHub::AgentSessionUpdate {
                    status: Some(status),
                    ..
                } => Some(*status),
                _ => None,
            })
            .collect()
    }

    async fn start_and_wait_ready(
        manager: &AcpManager,
        rx: &mut mpsc::Receiver<MachineToHub>,
        session_id: &str,
        auto_run: bool,
        resume_acp_session_id: Option<String>,
    ) -> Vec<MachineToHub> {
        manager
            .start_session(
                session_id.to_string(),
                AgentKind::Kimi,
                "/tmp".to_string(),
                auto_run,
                resume_acp_session_id,
                None,
                0,
                HashMap::new(),
                None,
                None,
            )
            .await;
        collect_until(rx, session_ready).await
    }

    #[tokio::test]
    async fn prompt_produces_normalized_event_sequence() {
        let Some((manager, mut rx)) = harness(false, true) else {
            eprintln!("skipping: python3 or e2e/fake-acp-agent.py unavailable");
            return;
        };
        let ready = start_and_wait_ready(&manager, &mut rx, "s-basic", false, None).await;
        assert!(ready.iter().any(|msg| matches!(
            msg,
            MachineToHub::AgentSessionUpdate {
                status: Some(AgentSessionStatus::Idle),
                acp_session_id: Some(id),
                ..
            } if id == "fake-session-1"
        )));

        manager.prompt("s-basic", "hello world".to_string(), None).await;
        // TurnEnded is followed by the trailing Idle status update; collect
        // through it so the statuses are complete.
        let mut saw_turn_end = false;
        let msgs = collect_until(&mut rx, |msg| {
            saw_turn_end |= is_turn_ended(msg);
            saw_turn_end
                && matches!(
                    msg,
                    MachineToHub::AgentSessionUpdate {
                        status: Some(AgentSessionStatus::Idle),
                        ..
                    }
                )
        })
        .await;

        let events = events_of(&msgs);
        let seqs: Vec<u64> = events.iter().map(|(seq, _)| *seq).collect();
        assert_eq!(seqs, vec![1, 2, 3, 4, 5, 6], "per-session seq starts at 1");
        assert!(
            matches!(&events[0].1, AgentEvent::UserMessage { text } if text == "hello world"),
            "the prompt echo leads the transcript"
        );
        assert!(
            matches!(&events[1].1, AgentEvent::ThoughtChunk { text } if text == "thinking about: hello world")
        );
        assert!(
            matches!(&events[2].1, AgentEvent::AgentMessageChunk { text } if text == "echo: hello world")
        );
        assert!(matches!(
            &events[3].1,
            AgentEvent::ToolCall {
                tool_call_id,
                title,
                kind: Some(kind),
                status,
            } if tool_call_id == "fake-call-1" && title == "fake tool" && kind == "other" && status == "in_progress"
        ));
        assert!(matches!(
            &events[4].1,
            AgentEvent::ToolCallUpdate {
                tool_call_id,
                status: Some(status),
                content: Some(_),
            } if tool_call_id == "fake-call-1" && status == "completed"
        ));
        assert!(
            matches!(&events[5].1, AgentEvent::TurnEnded { stop_reason } if stop_reason == "end_turn")
        );

        let statuses = statuses_of(&msgs);
        assert_eq!(
            statuses,
            vec![AgentSessionStatus::Working, AgentSessionStatus::Idle]
        );
        manager.kill_all().await;
    }

    #[tokio::test]
    async fn auto_run_approves_permission_without_a_question_event() {
        let Some((manager, mut rx)) = harness(true, true) else {
            eprintln!("skipping: python3 or e2e/fake-acp-agent.py unavailable");
            return;
        };
        start_and_wait_ready(&manager, &mut rx, "s-auto", true, None).await;

        manager.prompt("s-auto", "do it".to_string(), None).await;
        let msgs = collect_until(&mut rx, is_turn_ended).await;

        assert!(
            !events_of(&msgs)
                .iter()
                .any(|(_, event)| matches!(event, AgentEvent::Question { .. })),
            "auto_run must auto-approve without surfacing a Question"
        );
        assert!(events_of(&msgs).iter().any(
            |(_, event)| matches!(event, AgentEvent::TurnEnded { stop_reason } if stop_reason == "end_turn")
        ));
        manager.kill_all().await;
    }

    #[tokio::test]
    async fn prompt_during_handshake_is_queued_and_runs_on_ready() {
        let Some((manager, mut rx)) = harness(false, true) else {
            eprintln!("skipping: python3 or e2e/fake-acp-agent.py unavailable");
            return;
        };
        // No start_and_wait_ready: prompt immediately, racing the handshake.
        manager
            .start_session(
                "s-queued".to_string(),
                AgentKind::Kimi,
                "/tmp".to_string(),
                true,
                None,
                None,
                0,
                HashMap::new(),
                None,
                None,
            )
            .await;
        manager.prompt("s-queued", "hello early".to_string(), None).await;
        let msgs = collect_until(&mut rx, is_turn_ended).await;

        let events = events_of(&msgs);
        assert!(
            !events
                .iter()
                .any(|(_, event)| matches!(event, AgentEvent::Error { .. })),
            "a queued prompt must not produce an error: {events:?}"
        );
        assert!(events.iter().any(|(_, event)| matches!(
            event,
            AgentEvent::AgentMessageChunk { text } if text.contains("hello early")
        )));
        manager.kill_all().await;
    }

    #[tokio::test]
    async fn question_parks_until_answer_resolves_it() {
        let Some((manager, mut rx)) = harness(true, true) else {
            eprintln!("skipping: python3 or e2e/fake-acp-agent.py unavailable");
            return;
        };
        start_and_wait_ready(&manager, &mut rx, "s-ask", false, None).await;

        manager.prompt("s-ask", "may I?".to_string(), None).await;
        // The Asked status update trails the Question event; collect through
        // it so both are captured.
        let mut saw_question = false;
        let msgs = collect_until(&mut rx, |msg| {
            saw_question |= matches!(
                msg,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::Question { .. },
                    ..
                }
            );
            saw_question
                && matches!(
                    msg,
                    MachineToHub::AgentSessionUpdate {
                        status: Some(AgentSessionStatus::Asked),
                        ..
                    }
                )
        })
        .await;

        let request_id = events_of(&msgs)
            .into_iter()
            .find_map(|(_, event)| match event {
                AgentEvent::Question {
                    request_id,
                    prompt,
                    options,
                } => {
                    assert_eq!(prompt, "fake tool");
                    assert_eq!(options.len(), 3);
                    assert_eq!(options[0].id, "allow-once");
                    assert_eq!(options[0].label, "Allow once");
                    Some(request_id.clone())
                }
                _ => None,
            })
            .expect("a Question event");
        assert_eq!(request_id, "fake-permission-1");
        assert!(
            statuses_of(&msgs).contains(&AgentSessionStatus::Asked),
            "the session parks in Asked while waiting"
        );

        manager
            .answer("s-ask", request_id.clone(), Some("allow-once".to_string()), None)
            .await;
        let mut saw_turn_end = false;
        let msgs = collect_until(&mut rx, |msg| {
            saw_turn_end |= is_turn_ended(msg);
            saw_turn_end
                && matches!(
                    msg,
                    MachineToHub::AgentSessionUpdate {
                        status: Some(AgentSessionStatus::Idle),
                        ..
                    }
                )
        })
        .await;
        let events = events_of(&msgs);
        assert!(events.iter().any(
            |(_, event)| matches!(event, AgentEvent::QuestionResolved { request_id: id } if *id == request_id)
        ));
        assert!(events.iter().any(
            |(_, event)| matches!(event, AgentEvent::TurnEnded { stop_reason } if stop_reason == "end_turn")
        ));
        let statuses = statuses_of(&msgs);
        assert_eq!(
            statuses,
            vec![AgentSessionStatus::Working, AgentSessionStatus::Idle]
        );
        manager.kill_all().await;
    }

    #[tokio::test]
    async fn child_crash_reports_exited() {
        let Some((manager, mut rx)) = harness(false, true) else {
            eprintln!("skipping: python3 or e2e/fake-acp-agent.py unavailable");
            return;
        };
        start_and_wait_ready(&manager, &mut rx, "s-die", false, None).await;

        // The fake agent hard-exits on this prompt without responding.
        manager.prompt("s-die", "die".to_string(), None).await;
        let msgs = collect_until(&mut rx, |msg| {
            matches!(msg, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        assert!(msgs.iter().any(|msg| matches!(
            msg,
            MachineToHub::AgentSessionExited { session_id, .. } if session_id == "s-die"
        )));
        assert!(
            !events_of(&msgs).iter().any(|(_, event)| matches!(event, AgentEvent::TurnEnded { .. })),
            "a crashed agent never ends its turn"
        );
        manager.kill_all().await;
    }

    #[tokio::test]
    async fn kill_terminates_the_agent_process() {
        let Some((manager, mut rx)) = harness(false, true) else {
            eprintln!("skipping: python3 or e2e/fake-acp-agent.py unavailable");
            return;
        };
        start_and_wait_ready(&manager, &mut rx, "s-kill", false, None).await;

        manager.prompt("s-kill", "hi".to_string(), None).await;
        collect_until(&mut rx, is_turn_ended).await;

        manager.kill("s-kill").await;
        let msgs = collect_until(&mut rx, |msg| {
            matches!(msg, MachineToHub::AgentSessionExited { .. })
        })
        .await;
        assert!(msgs.iter().any(|msg| matches!(
            msg,
            MachineToHub::AgentSessionExited { session_id, .. } if session_id == "s-kill"
        )));
        manager.kill_all().await;
    }

    #[tokio::test]
    async fn resume_falls_back_to_a_new_session_when_history_is_gone() {
        let Some((manager, mut rx)) = harness(false, true) else {
            eprintln!("skipping: python3 or e2e/fake-acp-agent.py unavailable");
            return;
        };
        // A fresh fake agent has no "old-session" to load: session/load
        // errors and the client must fall back to session/new.
        let msgs = start_and_wait_ready(
            &manager,
            &mut rx,
            "s-resume",
            false,
            Some("old-session".to_string()),
        )
        .await;

        assert!(events_of(&msgs).iter().any(|(_, event)| matches!(
            event,
            AgentEvent::Error { message } if message.contains("history was not restored")
        )));
        assert!(msgs.iter().any(|msg| matches!(
            msg,
            MachineToHub::AgentSessionUpdate {
                status: Some(AgentSessionStatus::Idle),
                acp_session_id: Some(id),
                ..
            } if id == "fake-session-1"
        )));

        // The fallback session is fully usable.
        manager.prompt("s-resume", "still here".to_string(), None).await;
        let msgs = collect_until(&mut rx, is_turn_ended).await;
        assert!(events_of(&msgs).iter().any(
            |(_, event)| matches!(event, AgentEvent::AgentMessageChunk { text } if text == "echo: still here")
        ));
        manager.kill_all().await;
    }

    #[test]
    fn parse_session_models_handles_both_wire_shapes() {
        // Standard ACP shape (claude/codex/grok).
        let standard = json!({
            "sessionId": "x",
            "models": {
                "currentModelId": "grok-4.6",
                "availableModels": [
                    {"modelId": "grok-4.6", "name": "Grok 4.6", "description": "frontier"},
                    {"modelId": "grok-4.5", "name": "Grok 4.5"}
                ]
            }
        });
        let (models, current) = parse_session_models(&standard).unwrap();
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].model_id, "grok-4.6");
        assert_eq!(models[0].description.as_deref(), Some("frontier"));
        assert_eq!(models[1].description, None);
        assert_eq!(current.as_deref(), Some("grok-4.6"));

        // kimi's configOptions shape: the select whose category is "model".
        let kimi = json!({
            "sessionId": "x",
            "configOptions": [
                {"type": "select", "id": "thinking", "category": "thought_level",
                 "currentValue": "high", "options": [{"value": "low", "name": "Low"}]},
                {"type": "select", "id": "model", "category": "model",
                 "currentValue": "kimi-code/k3",
                 "options": [
                     {"value": "kimi-code/kimi-for-coding", "name": "K2.7 Coding"},
                     {"value": "kimi-code/k3", "name": "K3"}
                 ]}
            ]
        });
        let (models, current) = parse_session_models(&kimi).unwrap();
        assert_eq!(
            models.iter().map(|m| m.model_id.as_str()).collect::<Vec<_>>(),
            vec!["kimi-code/kimi-for-coding", "kimi-code/k3"]
        );
        assert_eq!(current.as_deref(), Some("kimi-code/k3"));

        // Neither shape: None (session/load results often carry nothing).
        assert!(parse_session_models(&json!({"sessionId": "x"})).is_none());
        // An empty availableModels list still counts as a definitive answer.
        assert_eq!(
            parse_session_models(&json!({"models": {"availableModels": []}})),
            Some((Vec::new(), None))
        );
    }

    #[tokio::test]
    async fn ready_update_carries_the_advertised_models() {
        let Some((manager, mut rx)) = harness(false, true) else {
            eprintln!("skipping: python3 or e2e/fake-acp-agent.py unavailable");
            return;
        };
        let ready = start_and_wait_ready(&manager, &mut rx, "s-models", false, None).await;
        assert!(ready.iter().any(|msg| matches!(
            msg,
            MachineToHub::AgentSessionUpdate {
                status: Some(AgentSessionStatus::Idle),
                available_models: Some(models),
                current_model_id: Some(current),
                ..
            } if models.len() == 2
                && models[0].model_id == "fake-model-a"
                && models[1].model_id == "fake-model-b"
                && current == "fake-model-a"
        )));
        manager.kill_all().await;
    }

    #[tokio::test]
    async fn create_time_model_is_applied_before_queued_prompts() {
        let Some((manager, mut rx)) = harness(false, true) else {
            eprintln!("skipping: python3 or e2e/fake-acp-agent.py unavailable");
            return;
        };
        // Request a model at create time and race a prompt in during the
        // handshake: the set_model update must land before the prompt echo.
        manager
            .start_session(
                "s-create-model".to_string(),
                AgentKind::Kimi,
                "/tmp".to_string(),
                true,
                None,
                Some("fake-model-b".to_string()),
                0,
                HashMap::new(),
                None,
                None,
            )
            .await;
        manager
            .prompt("s-create-model", "on the new model".to_string(), None)
            .await;
        let msgs = collect_until(&mut rx, is_turn_ended).await;

        let model_update_pos = msgs.iter().position(|msg| matches!(
            msg,
            MachineToHub::AgentSessionUpdate {
                current_model_id: Some(id),
                ..
            } if id == "fake-model-b"
        ));
        let echo_pos = msgs.iter().position(|msg| matches!(
            msg,
            MachineToHub::AgentSessionEvent {
                event: AgentEvent::UserMessage { .. },
                ..
            }
        ));
        assert!(
            matches!(model_update_pos, Some(m) if Some(m) < echo_pos),
            "the create-time model applies before queued prompts flush: {msgs:?}"
        );
        assert!(events_of(&msgs).iter().any(
            |(_, event)| matches!(event, AgentEvent::AgentMessageChunk { text } if text == "echo: on the new model")
        ));
        manager.kill_all().await;
    }

    #[tokio::test]
    async fn set_model_switches_and_reports_the_current_model() {
        let Some((manager, mut rx)) = harness(false, true) else {
            eprintln!("skipping: python3 or e2e/fake-acp-agent.py unavailable");
            return;
        };
        start_and_wait_ready(&manager, &mut rx, "s-switch", false, None).await;

        manager
            .set_model("s-switch", "fake-model-b".to_string())
            .await;
        let msgs = collect_until(&mut rx, |msg| {
            matches!(
                msg,
                MachineToHub::AgentSessionUpdate {
                    current_model_id: Some(id),
                    ..
                } if id == "fake-model-b"
            )
        })
        .await;
        assert!(
            !events_of(&msgs)
                .iter()
                .any(|(_, event)| matches!(event, AgentEvent::Error { .. })),
            "a successful switch emits no error: {msgs:?}"
        );

        // And the session keeps working on the new model.
        manager.prompt("s-switch", "still alive".to_string(), None).await;
        let msgs = collect_until(&mut rx, is_turn_ended).await;
        assert!(events_of(&msgs).iter().any(
            |(_, event)| matches!(event, AgentEvent::AgentMessageChunk { text } if text == "echo: still alive")
        ));
        manager.kill_all().await;
    }

    #[tokio::test]
    async fn set_model_error_is_an_event_not_a_session_failure() {
        let Some((manager, mut rx)) = harness(false, true) else {
            eprintln!("skipping: python3 or e2e/fake-acp-agent.py unavailable");
            return;
        };
        start_and_wait_ready(&manager, &mut rx, "s-bad-model", false, None).await;

        manager
            .set_model("s-bad-model", "not-a-model".to_string())
            .await;
        let msgs = collect_until(&mut rx, |msg| {
            matches!(
                msg,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::Error { .. },
                    ..
                }
            )
        })
        .await;
        assert!(events_of(&msgs).iter().any(
            |(_, event)| matches!(event, AgentEvent::Error { message } if message.contains("not-a-model"))
        ));
        assert!(
            !statuses_of(&msgs).contains(&AgentSessionStatus::Error),
            "a refused model switch never fails the session"
        );
        manager.kill_all().await;
    }

    #[tokio::test]
    async fn set_model_is_rejected_locally_when_the_agent_reported_no_models() {
        let Some((manager, mut rx)) = harness(false, false) else {
            eprintln!("skipping: python3 or e2e/fake-acp-agent.py unavailable");
            return;
        };
        let ready = start_and_wait_ready(&manager, &mut rx, "s-no-models", false, None).await;
        assert!(ready.iter().any(|msg| matches!(
            msg,
            MachineToHub::AgentSessionUpdate {
                status: Some(AgentSessionStatus::Idle),
                available_models: Some(models),
                current_model_id: None,
                ..
            } if models.is_empty()
        )));

        manager
            .set_model("s-no-models", "fake-model-b".to_string())
            .await;
        let msgs = collect_until(&mut rx, |msg| {
            matches!(
                msg,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::Error { .. },
                    ..
                }
            )
        })
        .await;
        assert!(events_of(&msgs).iter().any(
            |(_, event)| matches!(event, AgentEvent::Error { message } if message.contains("does not support model switching")
        )));

        // The session itself is unaffected.
        manager.prompt("s-no-models", "ping".to_string(), None).await;
        let msgs = collect_until(&mut rx, is_turn_ended).await;
        assert!(events_of(&msgs).iter().any(
            |(_, event)| matches!(event, AgentEvent::AgentMessageChunk { text } if text == "echo: ping")
        ));
        manager.kill_all().await;
    }

    #[tokio::test]
    async fn persistent_broker_buffers_events_while_detached_and_replays_before_existing_sessions() {
        let manager = AcpManager::new_persistent(HashMap::new());
        // Register a live handle so attach_hub treats "s-keep" as alive.
        let (cmd_tx, _cmd_rx) = mpsc::channel(8);
        manager.sessions.lock().unwrap().insert(
            "s-keep".to_string(),
            AcpSessionHandle {
                cmd_tx,
                ended: Arc::new(AtomicBool::new(false)),
            },
        );
        if let Some(broker) = &manager.broker {
            broker.lock().await.record_session_started(
                "s-keep".to_string(),
                Some("acp-99".to_string()),
                37,
            );
        }

        // Emit events while detached (simulating a 2s Hub blue-green restart).
        manager
            .outbound
            .send(MachineToHub::AgentSessionEvent {
                session_id: "s-keep".to_string(),
                seq: 38,
                event: AgentEvent::AgentMessageChunk {
                    text: "Final summary".to_string(),
                },
            })
            .await
            .unwrap();
        manager
            .outbound
            .send(MachineToHub::AgentSessionEvent {
                session_id: "s-keep".to_string(),
                seq: 39,
                event: AgentEvent::TurnEnded {
                    stop_reason: "end_turn".to_string(),
                },
            })
            .await
            .unwrap();
        manager
            .outbound
            .send(MachineToHub::AgentSessionUpdate {
                session_id: "s-keep".to_string(),
                status: Some(AgentSessionStatus::Idle),
                title: None,
                acp_session_id: None,
                available_models: None,
                current_model_id: None,
            })
            .await
            .unwrap();

        // Give the background broker task a moment to ingest into the buffer.
        tokio::time::sleep(Duration::from_millis(30)).await;

        // Reconnect: attach a fresh Hub channel and verify exact FIFO replay
        // followed by ExistingAgentSessions.
        let (hub_tx, mut hub_rx) = mpsc::channel::<MachineToHub>(32);
        manager.attach_hub(hub_tx).await;

        let mut received = Vec::new();
        while let Ok(msg) = hub_rx.try_recv() {
            received.push(msg);
        }
        assert_eq!(received.len(), 4, "3 buffered messages + ExistingAgentSessions");
        assert!(matches!(
            &received[0],
            MachineToHub::AgentSessionEvent { seq: 38, event: AgentEvent::AgentMessageChunk { text }, .. }
            if text == "Final summary"
        ));
        assert!(matches!(
            &received[1],
            MachineToHub::AgentSessionEvent { seq: 39, event: AgentEvent::TurnEnded { .. }, .. }
        ));
        assert!(matches!(
            &received[2],
            MachineToHub::AgentSessionUpdate { status: Some(AgentSessionStatus::Idle), .. }
        ));
        assert!(matches!(
            &received[3],
            MachineToHub::ExistingAgentSessions { sessions }
            if sessions.len() == 1
                && sessions[0].session_id == "s-keep"
                && sessions[0].status == AgentSessionStatus::Idle
                && sessions[0].acp_session_id.as_deref() == Some("acp-99")
                && sessions[0].last_seq == 39
        ));

        // Detach + emit again + reattach keeps live session intact.
        manager.detach_hub().await;
        drop(hub_rx);
        manager
            .outbound
            .send(MachineToHub::AgentSessionEvent {
                session_id: "s-keep".to_string(),
                seq: 40,
                event: AgentEvent::AgentMessageChunk {
                    text: "Second blip".to_string(),
                },
            })
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;

        let (hub_tx2, mut hub_rx2) = mpsc::channel::<MachineToHub>(32);
        manager.attach_hub(hub_tx2).await;
        let first = hub_rx2.try_recv().unwrap();
        assert!(matches!(
            first,
            MachineToHub::AgentSessionEvent { seq: 40, event: AgentEvent::AgentMessageChunk { text }, .. }
            if text == "Second blip"
        ));
    }
}
