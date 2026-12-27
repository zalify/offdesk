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
/// Default idle auto-release timeout for persistent `agy acp` sessions (15 min).
/// When Idle with no active Swarm workers or pending permissions for this long,
/// the `agy acp` child process is gracefully closed to reclaim RAM while
/// keeping `acp_session_id` ready for transparent `session/resume` on the next
/// prompt.
const DEFAULT_AGY_IDLE_RELEASE_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// Grace window after closing stdin on idle auto-release before force-killing.
const IDLE_RELEASE_EXIT_GRACE: Duration = Duration::from_secs(2);
/// Quiet window before an autonomous `agy acp` wakeup (cron/background task
/// emitting `session/update` without `session/prompt`) settles back to `Idle`.
const AUTONOMOUS_TURN_IDLE_SETTLE: Duration = Duration::from_secs(6);
/// Upper bound quiet window when an autonomous `agy acp` turn emitted a
/// `tool_call(in_progress)` that never sent `tool_call_update(completed)` or
/// follow-up text (e.g. a silent backgrounded tool). Prevents `Working` from
/// sticking indefinitely while `AgyBackgroundTaskTracker` still guards against
/// idle-releasing any active cron/background task.
const AUTONOMOUS_TOOL_IDLE_SETTLE: Duration = Duration::from_secs(90);
/// tool_call_update content is serialized into the event; cap it so a chatty
/// tool can't flood the hub's event log.
const TOOL_CALL_CONTENT_CAP: usize = 8 * 1024;

fn default_agy_idle_release_timeout() -> Duration {
    std::env::var("OFFDESK_AGY_IDLE_RELEASE_SECS")
        .ok()
        .and_then(|raw| raw.trim().parse::<u64>().ok())
        .filter(|&secs| secs > 0)
        .map(Duration::from_secs)
        .unwrap_or(DEFAULT_AGY_IDLE_RELEASE_TIMEOUT)
}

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
    resolve_agent_command_with_auto_run(overrides, kind, false)
}

/// Resolve the argv for an agent kind, appending `--dangerously-skip-permissions`
/// for Antigravity (`agy acp`) sessions running in `auto_run` / Bot mode so the
/// ACP server auto-approves tool execution without stalling on interactive prompts.
pub fn resolve_agent_command_with_auto_run(
    overrides: &HashMap<String, Vec<String>>,
    kind: AgentKind,
    auto_run: bool,
) -> Vec<String> {
    let defaults = default_agent_commands();
    let mut argv = overrides
        .get(agent_kind_key(kind))
        .or_else(|| defaults.get(agent_kind_key(kind)))
        .cloned()
        .expect("every agent kind has a default command");
    if !argv[0].contains('/') && !on_path(&argv[0]) {
        if let Some(found) = crate::headless_agent::find_binary(&argv[0])
            .or_else(|| well_known_binary(&argv[0]))
        {
            argv[0] = found;
        }
    }
    if kind == AgentKind::Antigravity && auto_run {
        let bin = std::path::Path::new(&argv[0])
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&argv[0]);
        let is_agy_acp = matches!(bin, "agy" | "agy.exe")
            && argv.iter().skip(1).any(|arg| arg == "acp");
        if is_agy_acp
            && !argv
                .iter()
                .any(|arg| arg == "--dangerously-skip-permissions")
        {
            argv.push("--dangerously-skip-permissions".to_string());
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
        "agy" => &[".local/bin/agy", ".gemini/bin/agy"],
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
/// child exit, handshake watchdogs, idle auto-release ticks, and Swarm updates.
enum ActorMsg {
    Command(SessionCommand),
    Line {
        generation: u64,
        line: String,
    },
    Eof {
        generation: u64,
        reason: String,
    },
    HandshakeTimeout {
        generation: u64,
        rpc_id: u64,
    },
    IdleCheck(u64),
    AutonomousIdleSettle(u64),
    SwarmUpdate(crate::agy_acp_swarm::SwarmSnapshot),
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
    linked_terminal_id: Option<String>,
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
    agy_idle_release_timeout: Duration,
    agy_swarm_config: crate::agy_acp_swarm::SwarmObserverConfig,
}

impl AcpManager {
    pub fn new(overrides: HashMap<String, Vec<String>>, outbound: mpsc::Sender<MachineToHub>) -> Self {
        Self {
            overrides,
            sessions: std::sync::Mutex::new(HashMap::new()),
            outbound,
            broker: None,
            agy_idle_release_timeout: default_agy_idle_release_timeout(),
            agy_swarm_config: crate::agy_acp_swarm::SwarmObserverConfig::default(),
        }
    }

    #[cfg(test)]
    pub(crate) fn with_antigravity_test_config(
        mut self,
        idle_release_timeout: Duration,
        swarm_config: crate::agy_acp_swarm::SwarmObserverConfig,
    ) -> Self {
        self.agy_idle_release_timeout = idle_release_timeout;
        self.agy_swarm_config = swarm_config;
        self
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
            agy_idle_release_timeout: default_agy_idle_release_timeout(),
            agy_swarm_config: crate::agy_acp_swarm::SwarmObserverConfig::default(),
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

    /// True if `id` matches any live (non-ended) structured session ID or its
    /// linked Bot `$OFFDESK_TERMINAL_ID`. Used by `agent_socket` so `offdesk run`
    /// and agent hooks continue working after a Bot switches from PTY to structured.
    pub fn has_terminal_or_session(&self, id: &str) -> bool {
        let map = self.sessions.lock().unwrap();
        map.iter().any(|(sid, handle)| {
            !handle.ended.load(Ordering::Acquire)
                && (sid == id || handle.linked_terminal_id.as_deref() == Some(id))
        })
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
        mut env_vars: HashMap<String, String>,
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

        apply_default_session_identity_env(&session_id, sandbox.as_ref(), &mut env_vars);

        let linked_terminal_id = env_vars
            .get("OFFDESK_TERMINAL_ID")
            .or_else(|| env_vars.get("OFFDESK_SESSION"))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        // Fast path: when local `claude` or `codex` CLI is installed and no
        // explicit `acp_agents` override is configured, use the direct persistent
        // driver (bidirectional `stream-json` for Claude, `codex app-server` for
        // Codex). Standard `AgentKind::Antigravity` sessions always route to the
        // native persistent `agy acp` client below; only Linux bubblewrap-sandboxed
        // embedded Antigravity sessions stay on the per-turn bwrap runner.
        let direct_binary = if agent_kind == AgentKind::Antigravity
            && sandbox.as_ref().is_some_and(|s| s.use_bwrap)
        {
            if self.overrides.contains_key("antigravity") || self.overrides.contains_key("agy") {
                None
            } else {
                crate::headless_agent::find_binary("agy")
            }
        } else {
            crate::headless_agent::resolve_direct_binary(&self.overrides, agent_kind)
        };
        if let Some(binary) = direct_binary {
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
                    linked_terminal_id,
                },
            );
            return;
        }

        let argv = resolve_agent_command_with_auto_run(&self.overrides, agent_kind, auto_run);
        let (cmd_tx, cmd_rx) = mpsc::channel::<SessionCommand>(64);
        let (actor_tx, actor_rx) = mpsc::channel::<ActorMsg>(256);
        let ended = Arc::new(AtomicBool::new(false));

        let process = match spawn_acp_child(
            &session_id,
            agent_kind,
            &argv,
            &cwd,
            &env_vars,
            1,
            actor_tx.clone(),
        ) {
            Ok(proc) => proc,
            Err(error) => {
                tracing::error!(
                    session_id = %session_id,
                    command = ?argv,
                    "failed to spawn agent: {error}"
                );
                self.emit_event(
                    &session_id,
                    initial_seq.saturating_add(1),
                    AgentEvent::Error {
                        message: crate::headless_agent::spawn_error_message(
                            &argv.join(" "),
                            &cwd,
                            &error,
                        ),
                    },
                )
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

        let idle_release_timeout = if agent_kind == AgentKind::Antigravity {
            Some(self.agy_idle_release_timeout)
        } else {
            None
        };

        let actor = SessionActor {
            session_id: session_id.clone(),
            agent_kind,
            spawn_argv: argv,
            cwd,
            env_vars,
            system_prompt_extra,
            system_prompt_applied: resume_acp_session_id.is_some(),
            auto_run,
            seq: initial_seq,
            acp_session_id: None,
            resume_acp_session_id,
            suppress_updates: false,
            failed: false,
            pending_question: None,
            queued_commands: std::collections::VecDeque::new(),
            pending: HashMap::new(),
            next_rpc_id: 1,
            supports_load_session: false,
            supports_session_resume: false,
            supports_agy_system_prompt_meta: false,
            advertised_auth_methods: Vec::new(),
            authenticated: false,
            available_models: Vec::new(),
            current_model_id: None,
            desired_model_id: requested_model_id.clone(),
            supports_models: false,
            requested_model_id,
            flush_after_set_model: false,
            modes: None,
            current_status: AgentSessionStatus::Starting,
            idle_since: None,
            idle_release_timeout,
            idle_timer_seq: 0,
            autonomous_working: false,
            autonomous_settle_seq: 0,
            idle_released: false,
            reopening: false,
            next_generation: 2,
            process: Some(process),
            active_tool_calls: std::collections::HashSet::new(),
            swarm_observer: None,
            swarm_observer_config: self.agy_swarm_config.clone(),
            swarm_has_active_workers: false,
            last_swarm_plan_event: None,
            background_task_tracker: None,
            outbound: self.outbound.clone(),
            self_tx: actor_tx,
            ended: ended.clone(),
        };
        tokio::spawn(actor.run(actor_rx));

        self.sessions.lock().unwrap().insert(
            session_id,
            AcpSessionHandle {
                cmd_tx,
                ended,
                linked_terminal_id,
            },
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

/// Mirror PTY terminal identity (`pty_daemon.rs`): every non-sandboxed
/// structured session exposes `OFFDESK_TERMINAL_ID` and `OFFDESK_SESSION` so
/// `offdesk run`, `offdesk artifact`, `offdesk note`, etc. work out of the box
/// even for standalone sessions not created via `structured_bots`. Linked Bots
/// preserve their Hub-supplied `OFFDESK_TERMINAL_ID` (bot's `terminal_id`) so
/// `offdesk bot whoami`/`item`/`memory` stay bound.
fn apply_default_session_identity_env(
    session_id: &str,
    sandbox: Option<&HeadlessSandboxConfig>,
    env_vars: &mut HashMap<String, String>,
) {
    if sandbox.is_some() {
        return;
    }
    let effective_tid = env_vars
        .get("OFFDESK_TERMINAL_ID")
        .or_else(|| env_vars.get("OFFDESK_SESSION"))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| session_id.to_string());
    env_vars.insert("OFFDESK_TERMINAL_ID".to_string(), effective_tid.clone());
    env_vars.insert("OFFDESK_SESSION".to_string(), effective_tid);
}

/// One running ACP child process owned by [`SessionActor`].
struct ChildProcess {
    generation: u64,
    stdin: ChildStdin,
    child: Child,
}

fn spawn_acp_child(
    session_id: &str,
    agent_kind: AgentKind,
    argv: &[String],
    cwd: &str,
    env_vars: &HashMap<String, String>,
    generation: u64,
    actor_tx: mpsc::Sender<ActorMsg>,
) -> std::io::Result<ChildProcess> {
    let mut cmd = tokio::process::Command::new(&argv[0]);
    cmd.args(&argv[1..])
        .current_dir(cwd)
        // A node started from inside a Claude Code terminal would leak
        // these into the adapter, whose nested-session guard then refuses
        // to launch claude. The agents we host are not nested sessions.
        .env_remove("CLAUDECODE")
        .env_remove("CLAUDE_CODE_ENTRYPOINT")
        .env("OFFDESK_BOT_SESSION_ID", session_id)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    if !env_vars.contains_key("PATH") {
        if let Some(path) = crate::agent_launch::augmented_user_path() {
            cmd.env("PATH", path);
        }
    }
    for (k, v) in env_vars {
        cmd.env(k, v);
    }
    if agent_kind == AgentKind::Antigravity {
        cmd.env("AGY_CLI_DISABLE_AUTO_UPDATE", "true");
    }
    let mut child = cmd.spawn()?;
    let stdin = child.stdin.take().expect("stdin was piped");
    let stdout = child.stdout.take().expect("stdout was piped");

    // Reader: child stdout → actor. ndjson, one JSON-RPC message per line.
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        loop {
            match lines.next_line().await {
                Ok(Some(line)) => {
                    if actor_tx
                        .send(ActorMsg::Line { generation, line })
                        .await
                        .is_err()
                    {
                        return;
                    }
                }
                Ok(None) => {
                    let _ = actor_tx
                        .send(ActorMsg::Eof {
                            generation,
                            reason: "agent process closed stdout".to_string(),
                        })
                        .await;
                    return;
                }
                Err(error) => {
                    let _ = actor_tx
                        .send(ActorMsg::Eof {
                            generation,
                            reason: format!("stdout read failed: {error}"),
                        })
                        .await;
                    return;
                }
            }
        }
    });

    Ok(ChildProcess {
        generation,
        stdin,
        child,
    })
}

/// What an in-flight JSON-RPC request is waiting for.
#[derive(Debug, PartialEq)]
enum PendingRpc {
    Initialize,
    Authenticate,
    SessionNew,
    SessionLoad,
    SessionResume {
        session_id: String,
        is_idle_reopen: bool,
    },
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
    agent_kind: AgentKind,
    spawn_argv: Vec<String>,
    /// Working directory the agent was spawned with; ACP wants it back in
    /// session/new, session/load, and session/resume params.
    cwd: String,
    env_vars: HashMap<String, String>,
    system_prompt_extra: Option<String>,
    /// True once `system_prompt_extra` has been delivered (via `session/new`
    /// `_meta` or prepended on the first prompt) or when resuming an existing
    /// session that already has its system context.
    system_prompt_applied: bool,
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
    /// Commands received before the ACP session was ready (or while reopening
    /// from idle auto-release), in arrival order.
    queued_commands: std::collections::VecDeque<SessionCommand>,
    pending: HashMap<u64, PendingRpc>,
    next_rpc_id: u64,
    /// Capabilities advertised by `initialize`.
    supports_load_session: bool,
    supports_session_resume: bool,
    supports_agy_system_prompt_meta: bool,
    advertised_auth_methods: Vec<String>,
    authenticated: bool,
    /// Model state reported by session/new (or session/load / session/resume).
    /// Normalized from either ACP shape: the standard `models` key
    /// (claude/codex/grok/agy) or `configOptions` select whose category is "model".
    available_models: Vec<AgentModelInfo>,
    current_model_id: Option<String>,
    /// Desired model preserved across idle auto-release so a transparently
    /// resumed `agy acp` process re-applies it if its default differs.
    desired_model_id: Option<String>,
    /// False until the agent surfaces any model info; SetModel commands are
    /// rejected locally with an Error event while this is false.
    supports_models: bool,
    /// Create-time (or idle-reopen) model: applied via session/set_model right
    /// after the session is ready, before queued prompts are flushed.
    requested_model_id: Option<String>,
    /// Queued commands flush after the set_model answers, so the first prompt
    /// runs on the requested model.
    flush_after_set_model: bool,
    /// Modes the agent advertised (ACP `modes` key). Parsed and stashed for a
    /// future mode UI; deliberately not surfaced yet.
    modes: Option<Value>,
    current_status: AgentSessionStatus,
    /// When this Antigravity session last entered `Idle` with no active Swarm
    /// workers; cleared while working, waiting on a question, or Swarm-active.
    idle_since: Option<tokio::time::Instant>,
    idle_release_timeout: Option<Duration>,
    idle_timer_seq: u64,
    /// True while an autonomous `agy acp` wakeup (cron/background task with no
    /// in-flight `session/prompt`) has transitioned UI status to `Working`.
    autonomous_working: bool,
    autonomous_settle_seq: u64,
    /// True while the `agy acp` child was gracefully closed on idle timeout
    /// and the actor is parked waiting for the next Prompt to resume it.
    idle_released: bool,
    /// True while transparently respawning + calling `session/resume` after
    /// an idle auto-release.
    reopening: bool,
    next_generation: u64,
    process: Option<ChildProcess>,
    /// Tool calls currently reported as `pending` or `in_progress` via ACP
    /// `session/update` (including autonomous cron / background wakeups).
    active_tool_calls: std::collections::HashSet<String>,
    swarm_observer: Option<crate::agy_acp_swarm::AgySwarmObserver>,
    swarm_observer_config: crate::agy_acp_swarm::SwarmObserverConfig,
    swarm_has_active_workers: bool,
    last_swarm_plan_event: Option<AgentEvent>,
    background_task_tracker: Option<crate::agy_acp_swarm::AgyBackgroundTaskTracker>,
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
                ActorMsg::Line { generation, line } => {
                    if self.is_current_generation(generation) {
                        self.handle_line(&line).await;
                    }
                }
                ActorMsg::Eof { generation, reason } => {
                    if self.is_current_generation(generation) {
                        self.on_eof(reason).await;
                        break;
                    }
                }
                ActorMsg::HandshakeTimeout { generation, rpc_id } => {
                    if self.is_current_generation(generation) {
                        self.on_handshake_timeout(rpc_id).await;
                    }
                }
                ActorMsg::IdleCheck(timer_seq) => self.on_idle_check(timer_seq).await,
                ActorMsg::AutonomousIdleSettle(seq) => self.on_autonomous_idle_settle(seq).await,
                ActorMsg::SwarmUpdate(snapshot) => self.on_swarm_update(snapshot).await,
            }
            if self.ended.load(Ordering::Acquire) {
                break;
            }
        }
        self.stop_swarm_observer();
        // Never leave the agent running past its session.
        if let Some(mut proc) = self.process.take() {
            let _ = proc.child.kill().await;
        }
    }

    fn is_current_generation(&self, generation: u64) -> bool {
        self.process.as_ref().map(|p| p.generation) == Some(generation)
    }

    fn current_generation(&self) -> u64 {
        self.process.as_ref().map(|p| p.generation).unwrap_or(0)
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
        let Some(proc) = self.process.as_mut() else {
            return;
        };
        let mut line = serde_json::to_vec(value).expect("JSON-RPC messages serialize");
        line.push(b'\n');
        if let Err(error) = proc.stdin.write_all(&line).await {
            tracing::warn!(session_id = %self.session_id, "agent stdin write failed: {error}");
        } else {
            let _ = proc.stdin.flush().await;
        }
    }

    async fn send_request(&mut self, kind: PendingRpc, method: &str, params: Value) {
        let id = self.next_rpc_id;
        self.next_rpc_id += 1;
        // Handshake steps fail the session if the agent never answers.
        let needs_watchdog = matches!(
            kind,
            PendingRpc::Initialize
                | PendingRpc::Authenticate
                | PendingRpc::SessionNew
                | PendingRpc::SessionLoad
                | PendingRpc::SessionResume { .. }
        );
        let generation = self.current_generation();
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
                let _ = self_tx
                    .send(ActorMsg::HandshakeTimeout {
                        generation,
                        rpc_id: id,
                    })
                    .await;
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
        // Kill always applies immediately — even mid-handshake or while idle-released.
        if matches!(cmd, SessionCommand::Kill) {
            self.queued_commands.clear();
            self.stop_swarm_observer();
            if self.process.is_some() {
                self.kill_child().await;
            } else {
                self.on_eof("session closed".to_string()).await;
            }
            return;
        }
        if self.idle_released {
            match cmd {
                SessionCommand::Prompt { .. } => {
                    self.queued_commands.push_back(cmd);
                    self.respawn_for_resume().await;
                }
                SessionCommand::SetModel { model_id } => {
                    if !self.supports_models {
                        self.emit_event(AgentEvent::Error {
                            message: "this agent does not support model switching".to_string(),
                        })
                        .await;
                        return;
                    }
                    self.desired_model_id = Some(model_id.clone());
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
                }
                SessionCommand::Answer { .. } | SessionCommand::Cancel | SessionCommand::Kill => {}
            }
            return;
        }
        if self.reopening {
            if self.queued_commands.len() >= MAX_QUEUED_COMMANDS {
                self.emit_event(AgentEvent::Error {
                    message: format!(
                        "agent session is resuming and its command queue is full ({MAX_QUEUED_COMMANDS})"
                    ),
                })
                .await;
            } else {
                self.queued_commands.push_back(cmd);
            }
            return;
        }
        if self.acp_session_id.is_some() {
            if matches!(cmd, SessionCommand::Prompt { .. }) && self.has_pending_prompt() {
                if self.queued_commands.len() >= MAX_QUEUED_COMMANDS {
                    self.emit_event(AgentEvent::Error {
                        message: format!(
                            "agent session is busy and its command queue is full ({MAX_QUEUED_COMMANDS})"
                        ),
                    })
                    .await;
                } else {
                    self.queued_commands.push_back(cmd);
                }
                return;
            }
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
                system_prompt_delta,
            } => self.handle_prompt(text, system_prompt_delta).await,
            SessionCommand::Answer {
                request_id,
                option_id,
                text,
            } => self.handle_answer(request_id, option_id, text).await,
            SessionCommand::SetModel { model_id } => self.handle_set_model(model_id).await,
            SessionCommand::Cancel => {
                // Dropping queued prompts prevents a cancelled turn from immediately
                // launching buffered prompts behind the user's back.
                self.queued_commands
                    .retain(|queued| !matches!(queued, SessionCommand::Prompt { .. }));
                if let Some(acp_session_id) = self.acp_session_id.clone() {
                    self.send_notification("session/cancel", json!({"sessionId": acp_session_id}))
                        .await;
                }
            }
            SessionCommand::Kill => self.kill_child().await,
        }
    }

    fn has_pending_prompt(&self) -> bool {
        self.pending
            .values()
            .any(|kind| matches!(kind, PendingRpc::Prompt))
    }

    /// Run queued commands in FIFO order, stopping once a `session/prompt` RPC
    /// is in flight so ACP turns remain strictly single-flight.
    async fn flush_queued_commands(&mut self) {
        while let Some(cmd) = self.queued_commands.pop_front() {
            if matches!(cmd, SessionCommand::Prompt { .. }) && self.has_pending_prompt() {
                self.queued_commands.push_front(cmd);
                break;
            }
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
        if let Some(proc) = self.process.as_mut() {
            let _ = proc.child.kill().await;
        }
    }

    async fn handle_prompt(&mut self, text: String, system_prompt_delta: Option<String>) {
        let acp_session_id = self
            .acp_session_id
            .clone()
            .expect("execute_command only runs once the ACP session exists");
        let wire_text = if !self.system_prompt_applied {
            self.system_prompt_applied = true;
            crate::headless_agent::compose_antigravity_prompt(
                &text,
                true,
                self.system_prompt_extra.as_deref(),
                system_prompt_delta.as_deref(),
                None,
            )
        } else if system_prompt_delta
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty())
        {
            crate::headless_agent::compose_antigravity_prompt(
                &text,
                false,
                None,
                system_prompt_delta.as_deref(),
                None,
            )
        } else {
            text.clone()
        };
        // Echo of the prompt: the event log is the full transcript.
        self.emit_event(AgentEvent::UserMessage { text }).await;
        self.autonomous_working = false;
        self.autonomous_settle_seq = self.autonomous_settle_seq.wrapping_add(1);
        self.clear_idle_timer();
        self.send_status(AgentSessionStatus::Working).await;
        self.send_request(
            PendingRpc::Prompt,
            "session/prompt",
            json!({
                "sessionId": acp_session_id,
                "prompt": [{"type": "text", "text": wire_text}],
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
            let tool_status_update: Option<(&str, &str)> = match &event {
                AgentEvent::ToolCall {
                    tool_call_id,
                    status,
                    ..
                } if !tool_call_id.is_empty() => Some((tool_call_id.as_str(), status.as_str())),
                AgentEvent::ToolCallUpdate {
                    tool_call_id,
                    status: Some(status),
                    ..
                } if !tool_call_id.is_empty() => Some((tool_call_id.as_str(), status.as_str())),
                _ => None,
            };
            if let Some((tool_call_id, status)) = tool_status_update {
                match status {
                    "pending" | "in_progress" => {
                        self.active_tool_calls.insert(tool_call_id.to_string());
                    }
                    "completed" | "failed" | "cancelled" | "error" => {
                        self.active_tool_calls.remove(tool_call_id);
                    }
                    _ => {}
                }
            } else if matches!(
                event,
                AgentEvent::AgentMessageChunk { .. } | AgentEvent::ThoughtChunk { .. }
            ) {
                // Once the model resumes thinking or speaking, any prior
                // unclosed `tool_call` (such as `Run schedule` or a command
                // that moved to a background task, which `agy acp` never closes
                // with `tool_call_update(completed)`) has already yielded
                // foreground control. Long-running background tasks and crons
                // remain tracked authoritatively by `AgyBackgroundTaskTracker`.
                self.active_tool_calls.clear();
            }
            // Autonomous `agy acp` wakeups (cron triggers, background command
            // completions, subagent replies) stream `session/update` without an
            // incoming `session/prompt` RPC. Transition status to `Working` so
            // the UI shows live execution, keep `idle_since` cleared, and settle
            // cleanly back to `Idle` once tool calls finish and output quiets.
            let is_turn_activity = matches!(
                event,
                AgentEvent::AgentMessageChunk { .. }
                    | AgentEvent::ThoughtChunk { .. }
                    | AgentEvent::ToolCall { .. }
                    | AgentEvent::ToolCallUpdate { .. }
            );
            let has_pending_prompt = self
                .pending
                .values()
                .any(|kind| matches!(kind, PendingRpc::Prompt));
            if self.agent_kind == AgentKind::Antigravity && is_turn_activity && !has_pending_prompt
            {
                if self.current_status == AgentSessionStatus::Idle {
                    self.autonomous_working = true;
                    self.clear_idle_timer();
                    self.send_status(AgentSessionStatus::Working).await;
                }
                if self.autonomous_working {
                    if !self.active_tool_calls.is_empty() {
                        self.schedule_autonomous_idle_settle_after(AUTONOMOUS_TOOL_IDLE_SETTLE);
                    } else {
                        self.schedule_autonomous_idle_settle_after(AUTONOMOUS_TURN_IDLE_SETTLE);
                    }
                }
            } else if self.agent_kind == AgentKind::Antigravity {
                if !self.active_tool_calls.is_empty() {
                    self.clear_idle_timer();
                } else if self.current_status == AgentSessionStatus::Idle {
                    self.idle_since = Some(tokio::time::Instant::now());
                    self.maybe_arm_idle_timer();
                }
            }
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
        self.clear_idle_timer();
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
            let code = error.get("code").and_then(Value::as_i64);
            let text = error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("unknown JSON-RPC error")
                .to_string();
            self.handle_rpc_error(kind, code, text).await;
            return;
        }
        let result = message.get("result").cloned().unwrap_or(Value::Null);
        match kind {
            PendingRpc::Initialize => {
                self.adopt_initialize_capabilities(&result);
                self.start_acp_session().await;
            }
            PendingRpc::Authenticate => {
                self.start_acp_session().await;
            }
            PendingRpc::SessionNew => {
                self.suppress_updates = false;
                let was_reopening = self.reopening;
                self.reopening = false;
                self.acp_session_id = result
                    .get("sessionId")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                self.adopt_session_config(&result, true);
                if self.desired_model_id.is_none() {
                    self.desired_model_id = self.current_model_id.clone();
                } else if was_reopening {
                    if let Some(desired) = self.desired_model_id.clone() {
                        if self.supports_models
                            && self.current_model_id.as_deref() != Some(desired.as_str())
                        {
                            self.requested_model_id = Some(desired);
                        }
                    }
                }
                self.current_status = AgentSessionStatus::Idle;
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
                self.start_swarm_observer();
                self.apply_requested_model_then_flush().await;
                self.maybe_arm_idle_timer();
            }
            PendingRpc::SessionLoad => {
                self.suppress_updates = false;
                self.reopening = false;
                self.system_prompt_applied = true;
                // The load succeeded, so the resumed id is the live ACP
                // session id again.
                self.acp_session_id = self.resume_acp_session_id.clone();
                self.adopt_session_config(&result, false);
                if self.desired_model_id.is_none() {
                    self.desired_model_id = self.current_model_id.clone();
                }
                self.send_status(AgentSessionStatus::Idle).await;
                self.start_swarm_observer();
                self.apply_requested_model_then_flush().await;
                self.maybe_arm_idle_timer();
            }
            PendingRpc::SessionResume {
                session_id: resumed_id,
                is_idle_reopen,
            } => {
                self.suppress_updates = false;
                self.reopening = false;
                self.system_prompt_applied = true;
                self.acp_session_id = result
                    .get("sessionId")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .or(Some(resumed_id));
                self.adopt_session_config(&result, false);
                if is_idle_reopen {
                    if let Some(desired) = self.desired_model_id.clone() {
                        if self.supports_models
                            && self.current_model_id.as_deref() != Some(desired.as_str())
                        {
                            self.requested_model_id = Some(desired);
                        }
                    }
                    self.current_status = AgentSessionStatus::Idle;
                    self.start_swarm_observer();
                    self.apply_requested_model_then_flush().await;
                    self.maybe_arm_idle_timer();
                } else {
                    if self.desired_model_id.is_none() {
                        self.desired_model_id = self.current_model_id.clone();
                    }
                    self.current_status = AgentSessionStatus::Idle;
                    let _ = self
                        .outbound
                        .send(MachineToHub::AgentSessionUpdate {
                            session_id: self.session_id.clone(),
                            status: Some(AgentSessionStatus::Idle),
                            title: None,
                            acp_session_id: self.acp_session_id.clone(),
                            available_models: (!self.available_models.is_empty())
                                .then(|| self.available_models.clone()),
                            current_model_id: self.current_model_id.clone(),
                        })
                        .await;
                    self.start_swarm_observer();
                    self.apply_requested_model_then_flush().await;
                    self.maybe_arm_idle_timer();
                }
            }
            PendingRpc::Prompt => {
                // Any foreground tool calls from this prompt turn are done;
                // unclosed background tools (e.g. `schedule`) are tracked by
                // `AgyBackgroundTaskTracker` so they must not leak here.
                self.active_tool_calls.clear();
                let stop_reason = result
                    .get("stopReason")
                    .and_then(Value::as_str)
                    .unwrap_or("end_turn")
                    .to_string();
                self.emit_event(AgentEvent::TurnEnded { stop_reason }).await;
                if self.pending_question.is_none() && !self.queued_commands.is_empty() {
                    self.flush_queued_commands().await;
                    if self.has_pending_prompt() {
                        return;
                    }
                }
                let status = if self.pending_question.is_some() {
                    AgentSessionStatus::Asked
                } else {
                    AgentSessionStatus::Idle
                };
                self.send_status(status).await;
                self.maybe_arm_idle_timer();
            }
            PendingRpc::SetModel { model_id } => {
                self.current_model_id = Some(model_id.clone());
                self.desired_model_id = Some(model_id.clone());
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
                self.maybe_arm_idle_timer();
            }
        }
    }

    async fn handle_rpc_error(&mut self, kind: PendingRpc, code: Option<i64>, text: String) {
        // ACP auth-required (-32000): authenticate once with an advertised
        // method (preferring Antigravity's `oauth-personal`) and retry.
        if code == Some(-32000)
            && !self.authenticated
            && matches!(
                kind,
                PendingRpc::SessionNew
                    | PendingRpc::SessionLoad
                    | PendingRpc::SessionResume { .. }
            )
        {
            if let Some(method_id) = self.pick_auth_method() {
                self.authenticated = true;
                self.suppress_updates = false;
                self.send_request(
                    PendingRpc::Authenticate,
                    "authenticate",
                    json!({ "methodId": method_id }),
                )
                .await;
                return;
            }
        }
        match kind {
            PendingRpc::SessionLoad | PendingRpc::SessionResume { .. } => {
                // The agent no longer has that history: start fresh and say so.
                self.suppress_updates = false;
                self.resume_acp_session_id = None;
                self.emit_event(AgentEvent::Error {
                    message: format!("session history was not restored: {text}"),
                })
                .await;
                self.start_acp_session_fresh().await;
            }
            PendingRpc::Initialize | PendingRpc::Authenticate | PendingRpc::SessionNew => {
                self.fail(format!("ACP handshake failed: {text}")).await;
            }
            PendingRpc::Prompt => {
                self.active_tool_calls.clear();
                self.emit_event(AgentEvent::Error { message: text }).await;
                if self.pending_question.is_none() && !self.queued_commands.is_empty() {
                    self.flush_queued_commands().await;
                    if self.has_pending_prompt() {
                        return;
                    }
                }
                self.send_status(AgentSessionStatus::Idle).await;
                self.maybe_arm_idle_timer();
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
                self.maybe_arm_idle_timer();
            }
        }
    }

    fn adopt_initialize_capabilities(&mut self, result: &Value) {
        let caps = result.get("agentCapabilities");
        self.supports_load_session = caps
            .and_then(|c| c.get("loadSession"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        self.supports_session_resume = caps
            .and_then(|c| c.get("sessionCapabilities"))
            .and_then(|sc| sc.get("resume"))
            .is_some_and(|v| !v.is_null());
        self.supports_agy_system_prompt_meta = caps
            .and_then(|c| c.get("_meta"))
            .and_then(|m| m.get("antigravity"))
            .and_then(|a| a.get("systemPrompt"))
            .and_then(|sp| sp.get("append"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        self.advertised_auth_methods = result
            .get("authMethods")
            .and_then(Value::as_array)
            .map(|methods| {
                methods
                    .iter()
                    .filter_map(|m| m.get("id").and_then(Value::as_str).map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
    }

    fn pick_auth_method(&self) -> Option<String> {
        if self
            .advertised_auth_methods
            .iter()
            .any(|id| id == "oauth-personal")
        {
            return Some("oauth-personal".to_string());
        }
        self.advertised_auth_methods.first().cloned()
    }

    /// Handshake succeeded: resume via `session/resume` (preferred for
    /// Antigravity so history is not replayed) or `session/load`, else
    /// `session/new`.
    async fn start_acp_session(&mut self) {
        if let Some(acp_session_id) = self.resume_acp_session_id.clone() {
            let prefer_resume = self.supports_session_resume
                && (self.agent_kind == AgentKind::Antigravity || !self.supports_load_session);
            if prefer_resume {
                self.suppress_updates = false;
                self.send_request(
                    PendingRpc::SessionResume {
                        session_id: acp_session_id.clone(),
                        is_idle_reopen: self.reopening,
                    },
                    "session/resume",
                    json!({
                        "sessionId": acp_session_id,
                        "cwd": self.cwd,
                        "mcpServers": [],
                    }),
                )
                .await;
            } else {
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
            }
        } else {
            self.start_acp_session_fresh().await;
        }
    }

    async fn start_acp_session_fresh(&mut self) {
        let mut params = json!({"cwd": self.cwd, "mcpServers": []});
        if self.agent_kind == AgentKind::Antigravity && self.supports_agy_system_prompt_meta {
            if let Some(extra) = self
                .system_prompt_extra
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                params["_meta"] = json!({
                    "antigravity": {
                        "systemPrompt": {
                            "append": extra,
                        }
                    }
                });
                self.system_prompt_applied = true;
            }
        }
        self.send_request(PendingRpc::SessionNew, "session/new", params)
            .await;
    }

    fn start_swarm_observer(&mut self) {
        if self.agent_kind != AgentKind::Antigravity {
            return;
        }
        let Some(acp_session_id) = self.acp_session_id.clone() else {
            return;
        };
        self.stop_swarm_observer();
        self.background_task_tracker = Some(
            crate::agy_acp_swarm::AgyBackgroundTaskTracker::new_at_eof(
                &acp_session_id,
                self.swarm_observer_config.brain_dir.as_deref(),
            ),
        );
        let (tx, mut rx) = mpsc::channel(32);
        let Some(observer) = crate::agy_acp_swarm::AgySwarmObserver::spawn(
            &acp_session_id,
            self.swarm_observer_config.clone(),
            tx,
        ) else {
            return;
        };
        self.swarm_has_active_workers = observer.has_active_workers();
        self.swarm_observer = Some(observer);
        let self_tx = self.self_tx.clone();
        tokio::spawn(async move {
            while let Some(snapshot) = rx.recv().await {
                if self_tx.send(ActorMsg::SwarmUpdate(snapshot)).await.is_err() {
                    break;
                }
            }
        });
    }

    fn stop_swarm_observer(&mut self) {
        if let Some(observer) = self.swarm_observer.take() {
            observer.stop();
        }
        self.swarm_has_active_workers = false;
        self.last_swarm_plan_event = None;
        self.background_task_tracker = None;
    }

    fn has_active_background_work_fresh(&mut self) -> bool {
        if !self.active_tool_calls.is_empty() {
            return true;
        }
        self.background_task_tracker
            .as_mut()
            .is_some_and(|tracker| tracker.refresh_and_has_active_work())
    }

    fn has_active_swarm_workers_fresh(&mut self) -> bool {
        if let Some(observer) = self.swarm_observer.as_ref() {
            let active = observer.has_active_workers_fresh();
            self.swarm_has_active_workers = active;
            active
        } else {
            self.swarm_has_active_workers
        }
    }

    async fn on_swarm_update(&mut self, snapshot: crate::agy_acp_swarm::SwarmSnapshot) {
        self.swarm_has_active_workers = snapshot.has_active_workers;
        let plan_event = crate::agy_acp_swarm::swarm_plan_event(&snapshot.members);
        if self.last_swarm_plan_event.as_ref() != Some(&plan_event) {
            self.last_swarm_plan_event = Some(plan_event.clone());
            self.emit_event(plan_event).await;
        }
        if snapshot.has_active_workers {
            self.clear_idle_timer();
        } else {
            self.maybe_arm_idle_timer();
        }
    }

    fn clear_idle_timer(&mut self) {
        self.idle_since = None;
        self.idle_timer_seq = self.idle_timer_seq.wrapping_add(1);
    }

    fn maybe_arm_idle_timer(&mut self) {
        if self.agent_kind != AgentKind::Antigravity {
            return;
        }
        let Some(timeout) = self.idle_release_timeout else {
            return;
        };
        if self.process.is_none()
            || self.idle_released
            || self.reopening
            || self.current_status != AgentSessionStatus::Idle
            || self.pending_question.is_some()
            || !self.pending.is_empty()
            || !self.queued_commands.is_empty()
            || self.acp_session_id.is_none()
        {
            return;
        }
        if self.swarm_has_active_workers || !self.active_tool_calls.is_empty() {
            self.clear_idle_timer();
            return;
        }
        let since = self.idle_since.get_or_insert_with(tokio::time::Instant::now);
        let remaining = timeout.saturating_sub(since.elapsed());
        self.schedule_idle_check(remaining);
    }

    fn schedule_idle_check(&mut self, delay: Duration) {
        self.idle_timer_seq = self.idle_timer_seq.wrapping_add(1);
        let timer_seq = self.idle_timer_seq;
        let self_tx = self.self_tx.clone();
        tokio::spawn(async move {
            tokio::time::sleep(delay).await;
            let _ = self_tx.send(ActorMsg::IdleCheck(timer_seq)).await;
        });
    }

    fn schedule_autonomous_idle_settle_after(&mut self, delay: Duration) {
        self.autonomous_settle_seq = self.autonomous_settle_seq.wrapping_add(1);
        let seq = self.autonomous_settle_seq;
        let self_tx = self.self_tx.clone();
        tokio::spawn(async move {
            tokio::time::sleep(delay).await;
            let _ = self_tx.send(ActorMsg::AutonomousIdleSettle(seq)).await;
        });
    }

    async fn on_autonomous_idle_settle(&mut self, seq: u64) {
        if seq != self.autonomous_settle_seq || !self.autonomous_working {
            return;
        }
        let has_pending_prompt = self
            .pending
            .values()
            .any(|kind| matches!(kind, PendingRpc::Prompt));
        if has_pending_prompt {
            return;
        }
        self.active_tool_calls.clear();
        self.autonomous_working = false;
        let status = if self.pending_question.is_some() {
            AgentSessionStatus::Asked
        } else {
            AgentSessionStatus::Idle
        };
        self.send_status(status).await;
        self.maybe_arm_idle_timer();
    }

    async fn on_idle_check(&mut self, timer_seq: u64) {
        if timer_seq != self.idle_timer_seq {
            return;
        }
        if self.agent_kind != AgentKind::Antigravity {
            return;
        }
        let Some(timeout) = self.idle_release_timeout else {
            return;
        };
        if self.process.is_none()
            || self.idle_released
            || self.reopening
            || self.current_status != AgentSessionStatus::Idle
            || self.pending_question.is_some()
            || !self.pending.is_empty()
            || !self.queued_commands.is_empty()
            || self.acp_session_id.is_none()
        {
            return;
        }
        // Authoritative check right before releasing: NEVER idle-release while
        // any Swarm worker, active tool call, background task, or in-process
        // `schedule` cron/timer is alive inside this `agy acp` process.
        if self.has_active_swarm_workers_fresh() || self.has_active_background_work_fresh() {
            self.idle_since = None;
            self.schedule_idle_check(timeout);
            return;
        }
        let since = self.idle_since.get_or_insert_with(tokio::time::Instant::now);
        let elapsed = since.elapsed();
        if elapsed < timeout {
            self.schedule_idle_check(timeout - elapsed);
            return;
        }
        self.release_idle_child();
    }

    fn release_idle_child(&mut self) {
        let Some(proc) = self.process.take() else {
            return;
        };
        tracing::info!(
            session_id = %self.session_id,
            acp_session_id = ?self.acp_session_id,
            generation = proc.generation,
            "Idle-releasing Antigravity ACP child process"
        );
        self.stop_swarm_observer();
        self.active_tool_calls.clear();
        self.autonomous_working = false;
        self.autonomous_settle_seq = self.autonomous_settle_seq.wrapping_add(1);
        self.idle_released = true;
        self.clear_idle_timer();
        let ChildProcess {
            stdin, mut child, ..
        } = proc;
        drop(stdin);
        tokio::spawn(async move {
            if tokio::time::timeout(IDLE_RELEASE_EXIT_GRACE, child.wait())
                .await
                .is_err()
            {
                let _ = child.kill().await;
                let _ = child.wait().await;
            }
        });
    }

    async fn respawn_for_resume(&mut self) {
        self.idle_released = false;
        self.reopening = true;
        self.clear_idle_timer();
        self.autonomous_working = false;
        self.autonomous_settle_seq = self.autonomous_settle_seq.wrapping_add(1);
        self.active_tool_calls.clear();
        self.background_task_tracker = None;
        self.pending.clear();
        self.authenticated = false;
        self.resume_acp_session_id = self.acp_session_id.clone();

        let generation = self.next_generation;
        self.next_generation += 1;
        match spawn_acp_child(
            &self.session_id,
            self.agent_kind,
            &self.spawn_argv,
            &self.cwd,
            &self.env_vars,
            generation,
            self.self_tx.clone(),
        ) {
            Ok(proc) => {
                self.process = Some(proc);
                self.begin().await;
            }
            Err(error) => {
                self.reopening = false;
                let msg = crate::headless_agent::spawn_error_message(
                    &self.spawn_argv.join(" "),
                    &self.cwd,
                    &error,
                );
                self.fail(msg).await;
                self.on_eof("respawn failed".to_string()).await;
            }
        }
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
        self.stop_swarm_observer();
        self.clear_idle_timer();
        // The queued commands die with the session; this Error event is the
        // one notice the queue gets.
        self.queued_commands.clear();
        tracing::error!(session_id = %self.session_id, "{message}");
        self.emit_event(AgentEvent::Error { message }).await;
        self.send_status(AgentSessionStatus::Error).await;
        if let Some(proc) = self.process.as_mut() {
            let _ = proc.child.kill().await;
        }
    }

    async fn on_eof(&mut self, reason: String) {
        if self.ended.swap(true, Ordering::AcqRel) {
            return;
        }
        self.stop_swarm_observer();
        self.clear_idle_timer();
        self.queued_commands.clear();
        let status = self
            .process
            .as_mut()
            .and_then(|proc| proc.child.try_wait().ok().flatten())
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

    async fn send_status(&mut self, status: AgentSessionStatus) {
        self.current_status = status;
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
                linked_terminal_id: Some("term-bot-1".to_string()),
            },
        );
        assert!(manager.has_terminal_or_session("s-keep"));
        assert!(manager.has_terminal_or_session("term-bot-1"));
        assert!(!manager.has_terminal_or_session("unknown"));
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

    /// Write a self-contained mock `agy acp` Python script into `dir` that:
    /// - Speaks Antigravity ACP JSON-RPC (`initialize`, `authenticate`,
    ///   `session/new`, `session/resume`, `session/set_model`, `session/prompt`,
    ///   `session/cancel`).
    /// - Persists sessions across process respawns in `state_path`.
    /// - Appends every received RPC + PID + `AGY_CLI_DISABLE_AUTO_UPDATE` env
    ///   to `log_path`.
    /// - Echoes `pid=<pid> model=<model> prompt=<text>` in `agent_message_chunk`.
    fn write_mock_agy_acp_script(dir: &std::path::Path) -> Option<PathBuf> {
        let python3_available = std::process::Command::new("python3")
            .arg("-V")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !python3_available {
            return None;
        }
        let script_path = dir.join("mock-agy-acp.py");
        let script = r#"#!/usr/bin/env python3
import json
import os
import sys

STATE_PATH = os.environ["MOCK_AGY_STATE"]
LOG_PATH = os.environ["MOCK_AGY_LOG"]
REQUIRE_AUTH = os.environ.get("MOCK_AGY_REQUIRE_AUTH") == "1"
ADVERTISE_META = os.environ.get("MOCK_AGY_META", "1") == "1"
RESET_MODEL_ON_RESUME = os.environ.get("MOCK_AGY_RESET_MODEL_ON_RESUME", "1") == "1"

MODELS = [
    {"modelId": "gemini-3.8-flash-high", "name": "Gemini 3.8 Flash (High)"},
    {"modelId": "gemini-3.1-pro-high", "name": "Gemini 3.1 Pro (High)"},
]

pid = os.getpid()
authenticated = not REQUIRE_AUTH

def log_event(entry):
    entry["pid"] = pid
    entry["disable_auto_update"] = os.environ.get("AGY_CLI_DISABLE_AUTO_UPDATE")
    with open(LOG_PATH, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry) + "\n")

def load_state():
    if os.path.exists(STATE_PATH):
        with open(STATE_PATH, "r", encoding="utf-8") as fh:
            return json.load(fh)
    return {"counter": 0, "sessions": {}}

def save_state(state):
    tmp = STATE_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(state, fh)
    os.replace(tmp, STATE_PATH)

def send(msg):
    sys.stdout.write(json.dumps(msg) + "\n")
    sys.stdout.flush()

def respond(req_id, result):
    send({"jsonrpc": "2.0", "id": req_id, "result": result})

def respond_error(req_id, code, message):
    send({"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}})

log_event({"event": "spawn", "argv": sys.argv[1:]})

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    method = msg.get("method")
    req_id = msg.get("id")
    params = msg.get("params") or {}
    log_event({"method": method, "params": params})

    if method == "initialize":
        caps = {
            "loadSession": True,
            "sessionCapabilities": {"resume": {}},
        }
        if ADVERTISE_META:
            caps["_meta"] = {"antigravity": {"systemPrompt": {"append": True}}}
        respond(req_id, {
            "protocolVersion": 1,
            "agentCapabilities": caps,
            "authMethods": [
                {"id": "oauth-personal", "name": "Log in with Google"},
            ],
        })
    elif method == "authenticate":
        authenticated = True
        respond(req_id, {})
    elif method == "session/new":
        if not authenticated:
            respond_error(req_id, -32000, "Authentication required")
            continue
        state = load_state()
        state["counter"] += 1
        sid = f"agy-conv-{state['counter']}"
        state["sessions"][sid] = {"model": "gemini-3.8-flash-high"}
        save_state(state)
        respond(req_id, {
            "sessionId": sid,
            "models": {
                "currentModelId": "gemini-3.8-flash-high",
                "availableModels": MODELS,
            },
        })
    elif method == "session/resume":
        if not authenticated:
            respond_error(req_id, -32000, "Authentication required")
            continue
        sid = params.get("sessionId")
        state = load_state()
        if sid not in state["sessions"]:
            respond_error(req_id, -32002, f"Session not found: {sid}")
            continue
        reported_model = (
            "gemini-3.8-flash-high"
            if RESET_MODEL_ON_RESUME
            else state["sessions"][sid]["model"]
        )
        state["sessions"][sid]["model"] = reported_model
        save_state(state)
        respond(req_id, {
            "sessionId": sid,
            "models": {
                "currentModelId": reported_model,
                "availableModels": MODELS,
            },
        })
    elif method == "session/set_model":
        sid = params.get("sessionId")
        model_id = params.get("modelId")
        state = load_state()
        if sid not in state["sessions"]:
            respond_error(req_id, -32602, "unknown session")
            continue
        state["sessions"][sid]["model"] = model_id
        save_state(state)
        respond(req_id, {})
    elif method == "session/prompt":
        sid = params.get("sessionId")
        state = load_state()
        if sid not in state["sessions"]:
            respond_error(req_id, -32602, "unknown session")
            continue
        text = "".join(
            b.get("text", "")
            for b in params.get("prompt", [])
            if b.get("type") == "text"
        )
        model_id = state["sessions"][sid]["model"]
        send({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {
                    "sessionUpdate": "agent_message_chunk",
                    "content": {
                        "type": "text",
                        "text": f"pid={pid} model={model_id} prompt={text}",
                    },
                },
            },
        })
        respond(req_id, {"stopReason": "end_turn"})
    elif method == "session/cancel":
        continue
    elif req_id is not None:
        respond_error(req_id, -32601, f"method not found: {method}")
"#;
        std::fs::write(&script_path, script).ok()?;
        Some(script_path)
    }

    fn read_mock_log(path: &std::path::Path) -> Vec<Value> {
        let Ok(raw) = std::fs::read_to_string(path) else {
            return Vec::new();
        };
        raw.lines()
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .collect()
    }

    #[test]
    fn antigravity_routes_to_persistent_acp_not_headless() {
        // Standard Antigravity sessions must never take the one-shot headless path.
        assert!(
            crate::headless_agent::resolve_direct_binary(&HashMap::new(), AgentKind::Antigravity)
                .is_none()
        );
        let cmd = resolve_agent_command(&HashMap::new(), AgentKind::Antigravity);
        assert_eq!(cmd.len(), 2);
        assert_eq!(cmd[1], "acp");
        assert!(
            cmd[0] == "agy" || cmd[0].ends_with("/agy") || cmd[0].ends_with("\\agy.exe"),
            "unexpected resolved agy command: {cmd:?}"
        );
    }

    #[test]
    fn antigravity_acp_auto_run_adds_dangerously_skip_permissions_flag() {
        let empty = HashMap::new();
        let auto_cmd = resolve_agent_command_with_auto_run(&empty, AgentKind::Antigravity, true);
        assert!(
            auto_cmd.iter().any(|arg| arg == "acp")
                && auto_cmd
                    .iter()
                    .any(|arg| arg == "--dangerously-skip-permissions"),
            "expected --dangerously-skip-permissions for auto_run agy acp: {auto_cmd:?}"
        );

        let manual_cmd = resolve_agent_command_with_auto_run(&empty, AgentKind::Antigravity, false);
        assert!(
            !manual_cmd
                .iter()
                .any(|arg| arg == "--dangerously-skip-permissions"),
            "manual agy acp must not skip permissions: {manual_cmd:?}"
        );

        // Idempotent when already configured in overrides.
        let explicit = HashMap::from([(
            "antigravity".to_string(),
            vec![
                "/usr/local/bin/agy".to_string(),
                "acp".to_string(),
                "--dangerously-skip-permissions".to_string(),
            ],
        )]);
        let explicit_cmd =
            resolve_agent_command_with_auto_run(&explicit, AgentKind::Antigravity, true);
        assert_eq!(
            explicit_cmd
                .iter()
                .filter(|arg| arg.as_str() == "--dangerously-skip-permissions")
                .count(),
            1
        );

        // Custom non-agy-acp script overrides (e.g. mock harness) are left untouched.
        let custom = HashMap::from([(
            "antigravity".to_string(),
            vec!["python3".to_string(), "mock-agy-acp.py".to_string()],
        )]);
        let custom_cmd =
            resolve_agent_command_with_auto_run(&custom, AgentKind::Antigravity, true);
        assert_eq!(custom_cmd, vec!["python3", "mock-agy-acp.py"]);
    }

    #[tokio::test]
    async fn antigravity_acp_warm_multi_turn_set_model_and_auth_reuses_same_process() {
        let root = std::env::temp_dir().join(format!("offdesk-agy-warm-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let Some(script) = write_mock_agy_acp_script(&root) else {
            let _ = std::fs::remove_dir_all(&root);
            return;
        };
        let state_path = root.join("state.json");
        let log_path = root.join("rpc.jsonl");
        let brain_dir = root.join("brain");

        let (tx, mut rx) = mpsc::channel(256);
        let overrides = HashMap::from([(
            "antigravity".to_string(),
            vec!["python3".to_string(), script.to_string_lossy().into_owned()],
        )]);
        let manager = AcpManager::new(overrides, tx).with_antigravity_test_config(
            Duration::from_secs(60),
            crate::agy_acp_swarm::SwarmObserverConfig {
                brain_dir: Some(brain_dir),
                active_poll_interval: Duration::from_millis(20),
                idle_poll_interval: Duration::from_millis(50),
            },
        );

        let env_vars = HashMap::from([
            ("MOCK_AGY_STATE".to_string(), state_path.to_string_lossy().into_owned()),
            ("MOCK_AGY_LOG".to_string(), log_path.to_string_lossy().into_owned()),
            ("MOCK_AGY_REQUIRE_AUTH".to_string(), "1".to_string()),
        ]);

        manager
            .start_session(
                "agy-warm".to_string(),
                AgentKind::Antigravity,
                root.to_string_lossy().into_owned(),
                true,
                None,
                Some("gemini-3.1-pro-high".to_string()),
                0,
                env_vars,
                Some("SOUL instructions".to_string()),
                None,
            )
            .await;

        manager.prompt("agy-warm", "turn one".to_string(), None).await;
        let msgs1 = collect_until(&mut rx, is_turn_ended).await;
        let reply1 = events_of(&msgs1)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => Some(text.clone()),
                _ => None,
            })
            .expect("turn 1 reply");
        assert!(
            reply1.contains("model=gemini-3.1-pro-high") && reply1.contains("prompt=turn one"),
            "unexpected turn 1 reply: {reply1}"
        );

        manager.prompt("agy-warm", "turn two".to_string(), None).await;
        let msgs2 = collect_until(&mut rx, is_turn_ended).await;
        let reply2 = events_of(&msgs2)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => Some(text.clone()),
                _ => None,
            })
            .expect("turn 2 reply");
        assert!(
            reply2.contains("model=gemini-3.1-pro-high") && reply2.contains("prompt=turn two"),
            "unexpected turn 2 reply: {reply2}"
        );

        // Extract PIDs from both replies and verify the exact same warm process served both turns.
        let pid1 = reply1.split_whitespace().next().unwrap();
        let pid2 = reply2.split_whitespace().next().unwrap();
        assert_eq!(pid1, pid2, "multi-turn prompts must reuse the same warm agy acp process");

        let log = read_mock_log(&log_path);
        let spawns: Vec<&Value> = log
            .iter()
            .filter(|e| e.get("event").and_then(Value::as_str) == Some("spawn"))
            .collect();
        assert_eq!(spawns.len(), 1, "expected exactly one warm process spawn");
        assert_eq!(
            spawns[0].get("disable_auto_update").and_then(Value::as_str),
            Some("true"),
            "AGY_CLI_DISABLE_AUTO_UPDATE=true must be set"
        );
        assert!(
            log.iter().any(|e| e.get("method").and_then(Value::as_str) == Some("authenticate")),
            "auth-required (-32000) must trigger authenticate RPC"
        );
        let session_new = log
            .iter()
            .rfind(|e| e.get("method").and_then(Value::as_str) == Some("session/new"))
            .expect("session/new logged");
        assert_eq!(
            session_new
                .pointer("/params/_meta/antigravity/systemPrompt/append")
                .and_then(Value::as_str),
            Some("SOUL instructions")
        );

        manager.kill("agy-warm").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn antigravity_acp_swarm_blocks_idle_release_and_resumes_after_idle() {
        let root = std::env::temp_dir().join(format!("offdesk-agy-idle-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let Some(script) = write_mock_agy_acp_script(&root) else {
            let _ = std::fs::remove_dir_all(&root);
            return;
        };
        let state_path = root.join("state.json");
        let log_path = root.join("rpc.jsonl");
        let brain_dir = root.join("brain");

        let (tx, mut rx) = mpsc::channel(256);
        let overrides = HashMap::from([(
            "antigravity".to_string(),
            vec!["python3".to_string(), script.to_string_lossy().into_owned()],
        )]);
        let manager = AcpManager::new(overrides, tx).with_antigravity_test_config(
            Duration::from_millis(60),
            crate::agy_acp_swarm::SwarmObserverConfig {
                brain_dir: Some(brain_dir.clone()),
                active_poll_interval: Duration::from_millis(15),
                idle_poll_interval: Duration::from_millis(20),
            },
        );

        let env_vars = HashMap::from([
            ("MOCK_AGY_STATE".to_string(), state_path.to_string_lossy().into_owned()),
            ("MOCK_AGY_LOG".to_string(), log_path.to_string_lossy().into_owned()),
            ("MOCK_AGY_RESET_MODEL_ON_RESUME".to_string(), "1".to_string()),
        ]);

        // Pre-create active Swarm worker for `agy-conv-1` before start so there
        // is zero chance of idle release racing the first turn.
        let members_path = brain_dir
            .join("agy-conv-1")
            .join(".system_generated")
            .join("swarm")
            .join("members.json");
        std::fs::create_dir_all(members_path.parent().unwrap()).unwrap();
        std::fs::write(
            &members_path,
            serde_json::to_vec_pretty(&json!({
                "members": {
                    "coordinator": { "conversation_id": "agy-conv-1", "role": "coordinator" },
                    "worker-1": {
                        "conversation_id": "22222222-2222-3333-4444-555555555555",
                        "applied_model": "gemini-3.8-flash",
                        "phase": "RUNNING"
                    }
                }
            }))
            .unwrap(),
        )
        .unwrap();

        manager
            .start_session(
                "agy-swarm".to_string(),
                AgentKind::Antigravity,
                root.to_string_lossy().into_owned(),
                true,
                None,
                Some("gemini-3.1-pro-high".to_string()),
                0,
                env_vars,
                None,
                None,
            )
            .await;

        // Wait for initial ready + active Swarm Plan event.
        let mut saw_ready = false;
        let mut saw_working_plan = false;
        let init_msgs = collect_until(&mut rx, |msg| {
            if session_ready(msg) {
                saw_ready = true;
            }
            if let MachineToHub::AgentSessionEvent {
                event: AgentEvent::Plan { entries_json },
                ..
            } = msg
            {
                if entries_json.contains("Swarm: worker-1 (gemini-3.8-flash)")
                    && entries_json.contains("\"in_progress\"")
                {
                    saw_working_plan = true;
                }
            }
            saw_ready && saw_working_plan
        })
        .await;
        assert!(init_msgs.iter().any(session_ready));

        // Turn 1 on warm process #1.
        manager.prompt("agy-swarm", "turn 1".to_string(), None).await;
        let msgs1 = collect_until(&mut rx, is_turn_ended).await;
        let reply1 = events_of(&msgs1)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => Some(text.clone()),
                _ => None,
            })
            .expect("turn 1 reply");
        let pid1 = reply1.split_whitespace().next().unwrap().to_string();

        // Sleep well past the 60ms idle_release_timeout while Swarm worker is still `working`.
        tokio::time::sleep(Duration::from_millis(200)).await;

        // Turn 2 must STILL run on the exact same process (Swarm blocked idle auto-release!).
        manager.prompt("agy-swarm", "turn 2".to_string(), None).await;
        let msgs2 = collect_until(&mut rx, is_turn_ended).await;
        let reply2 = events_of(&msgs2)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => Some(text.clone()),
                _ => None,
            })
            .expect("turn 2 reply");
        let pid2 = reply2.split_whitespace().next().unwrap().to_string();
        assert_eq!(
            pid1, pid2,
            "active Swarm worker must block idle auto-release"
        );

        // Transition Swarm worker to idle (`wake_mode: "mentions"`).
        std::fs::write(
            &members_path,
            serde_json::to_vec_pretty(&json!({
                "members": {
                    "coordinator": { "conversation_id": "agy-conv-1", "role": "coordinator" },
                    "worker-1": {
                        "conversation_id": "22222222-2222-3333-4444-555555555555",
                        "applied_model": "gemini-3.8-flash",
                        "wake_mode": "mentions"
                    }
                }
            }))
            .unwrap(),
        )
        .unwrap();

        // Wait for the updated Swarm Plan event with status "pending".
        collect_until(&mut rx, |msg| {
            matches!(
                msg,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::Plan { entries_json },
                    ..
                } if entries_json.contains("\"pending\"")
            )
        })
        .await;

        // Now wait past the 60ms idle_release_timeout so child #1 is gracefully released.
        tokio::time::sleep(Duration::from_millis(180)).await;

        // Drain any incidental updates and verify NO AgentSessionExited was emitted!
        while let Ok(msg) = rx.try_recv() {
            assert!(
                !matches!(msg, MachineToHub::AgentSessionExited { .. }),
                "idle auto-release must NOT emit AgentSessionExited: {msg:?}"
            );
        }

        // Turn 3 must transparently respawn child #2, call `session/resume`,
        // re-apply `gemini-3.1-pro-high` via `session/set_model`, and run `session/prompt`!
        manager.prompt("agy-swarm", "turn 3 after idle".to_string(), None).await;
        let msgs3 = collect_until(&mut rx, is_turn_ended).await;
        let reply3 = events_of(&msgs3)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => Some(text.clone()),
                _ => None,
            })
            .expect("turn 3 reply");
        let pid3 = reply3.split_whitespace().next().unwrap().to_string();
        assert_ne!(
            pid1, pid3,
            "idle auto-release must stop child #1 and transparently respawn child #2 on next prompt"
        );
        assert!(
            reply3.contains("model=gemini-3.1-pro-high")
                && reply3.contains("prompt=turn 3 after idle"),
            "resumed session must re-apply selected model before prompt: {reply3}"
        );

        let log = read_mock_log(&log_path);
        let spawns: Vec<&Value> = log
            .iter()
            .filter(|e| e.get("event").and_then(Value::as_str) == Some("spawn"))
            .collect();
        assert_eq!(spawns.len(), 2, "expected initial spawn + 1 idle-resume respawn");
        let resume_calls: Vec<&Value> = log
            .iter()
            .filter(|e| e.get("method").and_then(Value::as_str) == Some("session/resume"))
            .collect();
        assert_eq!(resume_calls.len(), 1, "expected exactly one session/resume call");
        assert_eq!(
            resume_calls[0].pointer("/params/sessionId").and_then(Value::as_str),
            Some("agy-conv-1")
        );

        manager.kill("agy-swarm").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn antigravity_acp_prepends_system_prompt_when_meta_unsupported() {
        let root = std::env::temp_dir().join(format!("offdesk-agy-sys-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let Some(script) = write_mock_agy_acp_script(&root) else {
            let _ = std::fs::remove_dir_all(&root);
            return;
        };
        let state_path = root.join("state.json");
        let log_path = root.join("rpc.jsonl");
        let brain_dir = root.join("brain");

        let (tx, mut rx) = mpsc::channel(256);
        let overrides = HashMap::from([(
            "antigravity".to_string(),
            vec!["python3".to_string(), script.to_string_lossy().into_owned()],
        )]);
        let manager = AcpManager::new(overrides, tx).with_antigravity_test_config(
            Duration::from_secs(60),
            crate::agy_acp_swarm::SwarmObserverConfig {
                brain_dir: Some(brain_dir),
                active_poll_interval: Duration::from_millis(50),
                idle_poll_interval: Duration::from_millis(100),
            },
        );

        let env_vars = HashMap::from([
            ("MOCK_AGY_STATE".to_string(), state_path.to_string_lossy().into_owned()),
            ("MOCK_AGY_LOG".to_string(), log_path.to_string_lossy().into_owned()),
            ("MOCK_AGY_META".to_string(), "0".to_string()),
        ]);

        manager
            .start_session(
                "agy-sys".to_string(),
                AgentKind::Antigravity,
                root.to_string_lossy().into_owned(),
                true,
                None,
                None,
                0,
                env_vars,
                Some("FIRST_TURN_SYSTEM_CONTEXT".to_string()),
                None,
            )
            .await;

        manager.prompt("agy-sys", "hello".to_string(), None).await;
        let msgs1 = collect_until(&mut rx, is_turn_ended).await;
        // Echoed UserMessage stays clean.
        assert!(events_of(&msgs1).iter().any(|(_, ev)| matches!(
            ev,
            AgentEvent::UserMessage { text } if text == "hello"
        )));
        // Wire prompt received system_prompt_extra prepended.
        let reply1 = events_of(&msgs1)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => Some(text.clone()),
                _ => None,
            })
            .unwrap();
        assert!(reply1.contains("FIRST_TURN_SYSTEM_CONTEXT") && reply1.contains("hello"));

        // Second turn does NOT repeat system_prompt_extra.
        manager.prompt("agy-sys", "second".to_string(), None).await;
        let msgs2 = collect_until(&mut rx, is_turn_ended).await;
        let reply2 = events_of(&msgs2)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => Some(text.clone()),
                _ => None,
            })
            .unwrap();
        assert!(!reply2.contains("FIRST_TURN_SYSTEM_CONTEXT"));
        assert!(reply2.contains("prompt=second"));

        manager.kill("agy-sys").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn antigravity_acp_blocks_idle_release_while_schedule_cron_active() {
        let root = std::env::temp_dir().join(format!("offdesk-agy-cron-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let Some(script) = write_mock_agy_acp_script(&root) else {
            let _ = std::fs::remove_dir_all(&root);
            return;
        };
        let state_path = root.join("state.json");
        let log_path = root.join("rpc.jsonl");
        let brain_dir = root.join("brain");
        let transcript_path = brain_dir
            .join("agy-conv-1")
            .join(".system_generated")
            .join("logs")
            .join("transcript.jsonl");
        std::fs::create_dir_all(transcript_path.parent().unwrap()).unwrap();
        // Historical dead cron line from a prior process MUST NOT keep the new process pinned.
        std::fs::write(
            &transcript_path,
            format!(
                "{}\n",
                json!({
                    "step_index": 1,
                    "type": "GENERIC",
                    "status": "RUNNING",
                    "content": "Tool is running as a background task with task id: agy-conv-1/task-old\nTask Description: Cron: */5 * * * *, Prompt: old"
                })
            ),
        )
        .unwrap();

        let (tx, mut rx) = mpsc::channel(256);
        let overrides = HashMap::from([(
            "antigravity".to_string(),
            vec!["python3".to_string(), script.to_string_lossy().into_owned()],
        )]);
        let manager = AcpManager::new(overrides, tx).with_antigravity_test_config(
            Duration::from_millis(70),
            crate::agy_acp_swarm::SwarmObserverConfig {
                brain_dir: Some(brain_dir.clone()),
                active_poll_interval: Duration::from_millis(20),
                idle_poll_interval: Duration::from_millis(30),
            },
        );

        let env_vars = HashMap::from([
            ("MOCK_AGY_STATE".to_string(), state_path.to_string_lossy().into_owned()),
            ("MOCK_AGY_LOG".to_string(), log_path.to_string_lossy().into_owned()),
        ]);

        manager
            .start_session(
                "agy-cron".to_string(),
                AgentKind::Antigravity,
                root.to_string_lossy().into_owned(),
                true,
                None,
                None,
                0,
                env_vars,
                None,
                None,
            )
            .await;

        collect_until(&mut rx, session_ready).await;

        // Turn 1 starts on child #1.
        manager.prompt("agy-cron", "turn 1".to_string(), None).await;
        let msgs1 = collect_until(&mut rx, is_turn_ended).await;
        let pid1 = events_of(&msgs1)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => {
                    Some(text.split_whitespace().next().unwrap().to_string())
                }
                _ => None,
            })
            .expect("turn 1 pid");

        // Append a live recurring `schedule` cron created by this process.
        {
            use std::io::Write;
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(&transcript_path)
                .unwrap();
            writeln!(
                f,
                "{}",
                json!({
                    "step_index": 2,
                    "type": "GENERIC",
                    "status": "RUNNING",
                    "content": "Tool is running as a background task with task id: agy-conv-1/task-live\nTask Description: Cron: */5 * * * *, Prompt: patrol"
                })
            )
            .unwrap();
        }

        // Wait well past the 70ms idle timeout: child #1 MUST remain alive!
        tokio::time::sleep(Duration::from_millis(220)).await;
        manager.prompt("agy-cron", "turn 2".to_string(), None).await;
        let msgs2 = collect_until(&mut rx, is_turn_ended).await;
        let pid2 = events_of(&msgs2)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => {
                    Some(text.split_whitespace().next().unwrap().to_string())
                }
                _ => None,
            })
            .expect("turn 2 pid");
        assert_eq!(pid1, pid2, "active schedule cron must block idle auto-release");

        // Now cancel the cron; subsequent idle window MUST release child #1 cleanly.
        {
            use std::io::Write;
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(&transcript_path)
                .unwrap();
            writeln!(
                f,
                "{}",
                json!({
                    "step_index": 3,
                    "type": "GENERIC",
                    "status": "DONE",
                    "content": "Task \"agy-conv-1/task-live\" cancelled."
                })
            )
            .unwrap();
        }

        tokio::time::sleep(Duration::from_millis(220)).await;
        manager.prompt("agy-cron", "turn 3".to_string(), None).await;
        let msgs3 = collect_until(&mut rx, is_turn_ended).await;
        let pid3 = events_of(&msgs3)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => {
                    Some(text.split_whitespace().next().unwrap().to_string())
                }
                _ => None,
            })
            .expect("turn 3 pid");
        assert_ne!(
            pid1, pid3,
            "once schedule cron is cancelled, idle auto-release should reclaim child #1"
        );

        manager.kill("agy-cron").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn acp_serializes_overlapping_prompts_single_flight() {
        let root = std::env::temp_dir().join(format!("offdesk-acp-queue-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let Some(script) = write_mock_agy_acp_script(&root) else {
            let _ = std::fs::remove_dir_all(&root);
            return;
        };
        let state_path = root.join("state.json");
        let log_path = root.join("rpc.jsonl");
        let brain_dir = root.join("brain");

        let (tx, mut rx) = mpsc::channel(256);
        let overrides = HashMap::from([(
            "antigravity".to_string(),
            vec!["python3".to_string(), script.to_string_lossy().into_owned()],
        )]);
        let manager = AcpManager::new(overrides, tx).with_antigravity_test_config(
            Duration::from_secs(60),
            crate::agy_acp_swarm::SwarmObserverConfig {
                brain_dir: Some(brain_dir),
                active_poll_interval: Duration::from_millis(50),
                idle_poll_interval: Duration::from_millis(100),
            },
        );
        let env_vars = HashMap::from([
            ("MOCK_AGY_STATE".to_string(), state_path.to_string_lossy().into_owned()),
            ("MOCK_AGY_LOG".to_string(), log_path.to_string_lossy().into_owned()),
        ]);

        manager
            .start_session(
                "agy-queue".to_string(),
                AgentKind::Antigravity,
                root.to_string_lossy().into_owned(),
                true,
                None,
                None,
                0,
                env_vars,
                None,
                None,
            )
            .await;
        collect_until(&mut rx, session_ready).await;

        // Fire two prompts back-to-back without awaiting the first turn.
        manager.prompt("agy-queue", "first prompt".to_string(), None).await;
        manager.prompt("agy-queue", "second prompt".to_string(), None).await;

        let msgs1 = collect_until(&mut rx, is_turn_ended).await;
        let msgs2 = collect_until(&mut rx, is_turn_ended).await;
        let all_replies: Vec<String> = events_of(&msgs1)
            .into_iter()
            .chain(events_of(&msgs2))
            .filter_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => Some(text.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(all_replies.len(), 2, "both queued prompts must complete: {all_replies:?}");
        assert!(all_replies[0].contains("first prompt"));
        assert!(all_replies[1].contains("second prompt"));

        manager.kill("agy-queue").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn default_session_identity_env_mirrors_pty_and_respects_linked_bot_and_sandbox() {
        // Standalone non-sandboxed session defaults both vars to session_id.
        let mut standalone = HashMap::new();
        apply_default_session_identity_env("sess-standalone", None, &mut standalone);
        assert_eq!(standalone.get("OFFDESK_TERMINAL_ID").map(String::as_str), Some("sess-standalone"));
        assert_eq!(standalone.get("OFFDESK_SESSION").map(String::as_str), Some("sess-standalone"));

        // Linked Bot preserves Hub-supplied OFFDESK_TERMINAL_ID and mirrors OFFDESK_SESSION.
        let mut bot_env = HashMap::from([("OFFDESK_TERMINAL_ID".to_string(), "bot-tid-1".to_string())]);
        apply_default_session_identity_env("sess-bot", None, &mut bot_env);
        assert_eq!(bot_env.get("OFFDESK_TERMINAL_ID").map(String::as_str), Some("bot-tid-1"));
        assert_eq!(bot_env.get("OFFDESK_SESSION").map(String::as_str), Some("bot-tid-1"));

        // Sandboxed session never receives host terminal identity vars.
        let mut sandboxed = HashMap::new();
        let cfg = HeadlessSandboxConfig {
            use_bwrap: true,
            member_root: "/tmp/sb".to_string(),
            readonly_dirs: vec![],
            kitik_config_dir: None,
            jiashun_gaps_dir: None,
        };
        apply_default_session_identity_env("sess-sb", Some(&cfg), &mut sandboxed);
        assert!(!sandboxed.contains_key("OFFDESK_TERMINAL_ID"));
        assert!(!sandboxed.contains_key("OFFDESK_SESSION"));
    }

    #[tokio::test]
    async fn autonomous_turn_settles_to_idle_after_unclosed_schedule_tool_call() {
        let root = std::env::temp_dir().join(format!("offdesk-acp-settle-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        if std::process::Command::new("python3").arg("--version").output().is_err() {
            let _ = std::fs::remove_dir_all(&root);
            return;
        }
        let script = root.join("mock_settle_acp.py");
        std::fs::write(
            &script,
            r#"
import json, sys, threading, time

sid = "settle-acp-session-1"

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

def autonomous_cron_tick():
    time.sleep(0.3)
    send({
        "jsonrpc": "2.0",
        "method": "session/update",
        "params": {
            "sessionId": sid,
            "update": {
                "sessionUpdate": "tool_call",
                "toolCallId": "call_patrol_bg",
                "title": "night5_patrol.py",
                "status": "in_progress",
            },
        },
    })
    time.sleep(0.1)
    # Note: no tool_call_update(completed) for call_patrol_bg (backgrounded command),
    # followed directly by final assistant reply chunk.
    send({
        "jsonrpc": "2.0",
        "method": "session/update",
        "params": {
            "sessionId": sid,
            "update": {
                "sessionUpdate": "agent_message_chunk",
                "content": {"type": "text", "text": "PATROL_CLEAN"},
            },
        },
    })

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    mid = msg.get("id")
    method = msg.get("method")
    if method == "initialize":
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "protocolVersion": 1,
                "agentCapabilities": {"loadSession": False, "sessionCapabilities": {"resume": {}}},
            },
        })
    elif method == "session/new":
        send({"jsonrpc": "2.0", "id": mid, "result": {"sessionId": sid}})
    elif method == "session/prompt":
        # Emit an unclosed `Run schedule` tool_call (mirrors real `agy acp` behavior).
        send({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {
                    "sessionUpdate": "tool_call",
                    "toolCallId": "call_run_schedule",
                    "title": "Run schedule",
                    "status": "in_progress",
                },
            },
        })
        send({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {
                    "sessionUpdate": "agent_message_chunk",
                    "content": {"type": "text", "text": "cron armed"},
                },
            },
        })
        send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
        threading.Thread(target=autonomous_cron_tick, daemon=True).start()
"#,
        )
        .unwrap();

        let (tx, mut rx) = mpsc::channel(256);
        let overrides = HashMap::from([(
            "antigravity".to_string(),
            vec!["python3".to_string(), script.to_string_lossy().into_owned()],
        )]);
        let manager = AcpManager::new(overrides, tx).with_antigravity_test_config(
            Duration::from_secs(60),
            crate::agy_acp_swarm::SwarmObserverConfig {
                brain_dir: Some(root.join("brain")),
                active_poll_interval: Duration::from_millis(50),
                idle_poll_interval: Duration::from_millis(100),
            },
        );

        manager
            .start_session(
                "agy-settle".to_string(),
                AgentKind::Antigravity,
                root.to_string_lossy().into_owned(),
                true,
                None,
                None,
                0,
                HashMap::new(),
                None,
                None,
            )
            .await;
        collect_until(&mut rx, session_ready).await;

        manager.prompt("agy-settle", "arm cron".to_string(), None).await;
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

        // Autonomous cron tick should flip status to Working...
        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Working),
                    ..
                }
            )
        })
        .await;

        // ...and cleanly settle back to Idle after AUTONOMOUS_TURN_IDLE_SETTLE (6s)
        // despite unclosed `Run schedule` and `call_patrol_bg` tool calls!
        let settled = tokio::time::timeout(
            Duration::from_secs(12),
            collect_until(&mut rx, |m| {
                matches!(
                    m,
                    MachineToHub::AgentSessionUpdate {
                        status: Some(AgentSessionStatus::Idle),
                        ..
                    }
                )
            }),
        )
        .await;
        assert!(
            settled.is_ok(),
            "autonomous turn must settle back to Idle even after unclosed Run schedule / background tool calls"
        );

        manager.kill("agy-settle").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }
}
