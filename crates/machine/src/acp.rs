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
    BackgroundWorkItem, HeadlessSandboxConfig, LiveAgentSessionSummary, MachineToHub,
};
use tokio::sync::mpsc;

use crate::agent_transport::{
    AgentDaemonClient, AgentSpawnSpec, AgentTransport, ReattachSnapshot, RelayedAgentHandle,
};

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
/// Quiet window before an autonomous `agy acp` wakeup (cron/background task
/// emitting `session/update` without `session/prompt`) settles back to `Idle`.
const AUTONOMOUS_TURN_IDLE_SETTLE: Duration = Duration::from_secs(20);
/// Upper bound quiet window when an autonomous `agy acp` turn emitted a
/// `tool_call(in_progress)` that never sent `tool_call_update(completed)` or
/// follow-up text (e.g. a silent backgrounded tool). Prevents `Working` from
/// sticking indefinitely while `AgyBackgroundTaskTracker` still guards against
/// idle-releasing any active cron/background task.
const AUTONOMOUS_TOOL_IDLE_SETTLE: Duration = Duration::from_secs(120);
/// Timeout for `session/set_model` so a hung adapter never blocks queued prompts.
const SET_MODEL_TIMEOUT: Duration = Duration::from_secs(30);
/// Timeout after `session/cancel` before force-recycling a hung ACP child.
const CANCEL_TIMEOUT: Duration = Duration::from_secs(15);
/// Grace window after `Cancel` during which trailing autonomous `session/update`
/// frames do not bounce the session status back to `Working`.
const STOP_GRACE: Duration = Duration::from_secs(5);
/// Delay before retrying a transient `session/resume` or `session/load` error.
const RESUME_RETRY_DELAY: Duration = Duration::from_secs(1);
/// Bounded TTL (60m) for in-turn background `execute`/`schedule`/`run_workflow`
/// tool calls preserved across model steps.
const IN_TURN_BACKGROUND_TTL: Duration = Duration::from_secs(60 * 60);
/// Retry notice emitted by Antigravity when the model retries malformed output;
/// filtered out so it does not pollute transcript or trigger fatal classification.
const RETRY_NOTICE: &str = "⚠ Model produced invalid output.";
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

fn acp_daemon_agent_kind(kind: AgentKind) -> String {
    format!("acp:{}", agent_kind_key(kind))
}

fn parse_acp_daemon_agent_kind(raw: &str) -> AgentKind {
    let trimmed = raw.strip_prefix("acp:").unwrap_or(raw);
    match trimmed {
        "claude" => AgentKind::Claude,
        "codex" => AgentKind::Codex,
        "antigravity" => AgentKind::Antigravity,
        "grok" => AgentKind::Grok,
        "kimi" => AgentKind::Kimi,
        _ => AgentKind::Antigravity,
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
    /// Disconnect from `agent-daemon` IPC for node restart/upgrade without
    /// killing the managed child process or emitting `AgentSessionExited`.
    Detach,
}

/// Everything the session actor reacts to: hub commands, handshake watchdogs,
/// idle auto-release ticks, and Swarm updates.
enum ActorMsg {
    Command(SessionCommand),
    HandshakeTimeout {
        generation: u64,
        rpc_id: u64,
    },
    SetModelTimeout {
        generation: u64,
        rpc_id: u64,
    },
    CancelTimeout {
        generation: u64,
        seq: u64,
    },
    ResumeRetry {
        generation: u64,
    },
    IdleCheck(u64),
    AutonomousIdleSettle(u64),
    SwarmUpdate(crate::agy_acp_swarm::SwarmSnapshot),
    BackgroundWorkTick,
}

#[derive(Debug, Clone)]
struct InTurnBackgroundCall {
    started_monotonic: tokio::time::Instant,
    started_at_ms: i64,
    kind: &'static str,
    explicit_background: bool,
    label: String,
}

fn acp_now_epoch_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn classify_in_turn_background_call(title: &str, kind: Option<&str>) -> (&'static str, bool, String) {
    let lower = title.to_ascii_lowercase();
    let (item_kind, explicit_background) = if lower.contains("invoke_subagent") {
        ("subagent", true)
    } else if lower.contains("schedule") {
        ("timer", true)
    } else if lower.contains("run_workflow") {
        ("task", true)
    } else {
        let _ = kind;
        ("task", false)
    };
    let collapsed = title.split_whitespace().collect::<Vec<_>>().join(" ");
    let label = if collapsed.is_empty() {
        "Background task".to_string()
    } else if collapsed.chars().count() > 96 {
        let mut s: String = collapsed.chars().take(95).collect();
        s.push('…');
        s
    } else {
        collapsed
    };
    (item_kind, explicit_background, label)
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

    fn record_session_recovered(
        &mut self,
        session_id: String,
        status: AgentSessionStatus,
        acp_session_id: Option<String>,
        last_seq: u64,
    ) {
        self.live_states.insert(
            session_id.clone(),
            LiveAgentSessionSummary {
                session_id,
                status,
                acp_session_id,
                last_seq,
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
    cwd: String,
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
    agent_daemon: Option<AgentDaemonClient>,
    agy_idle_release_timeout: Duration,
    agy_swarm_config: crate::agy_acp_swarm::SwarmObserverConfig,
    #[cfg(test)]
    test_set_model_timeout: Option<Duration>,
    #[cfg(test)]
    test_cancel_timeout: Option<Duration>,
    #[cfg(test)]
    test_autonomous_turn_idle_settle: Option<Duration>,
    #[cfg(test)]
    test_stop_grace: Option<Duration>,
    #[cfg(test)]
    test_resume_retry_delay: Option<Duration>,
}

impl AcpManager {
    pub fn new(overrides: HashMap<String, Vec<String>>, outbound: mpsc::Sender<MachineToHub>) -> Self {
        Self {
            overrides,
            sessions: std::sync::Mutex::new(HashMap::new()),
            outbound,
            broker: None,
            agent_daemon: None,
            agy_idle_release_timeout: default_agy_idle_release_timeout(),
            agy_swarm_config: crate::agy_acp_swarm::SwarmObserverConfig::default(),
            #[cfg(test)]
            test_set_model_timeout: None,
            #[cfg(test)]
            test_cancel_timeout: None,
            #[cfg(test)]
            test_autonomous_turn_idle_settle: None,
            #[cfg(test)]
            test_stop_grace: None,
            #[cfg(test)]
            test_resume_retry_delay: None,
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

    #[cfg(test)]
    pub(crate) fn with_test_timeouts(
        mut self,
        set_model_timeout: Option<Duration>,
        cancel_timeout: Option<Duration>,
        autonomous_turn_idle_settle: Option<Duration>,
        stop_grace: Option<Duration>,
        resume_retry_delay: Option<Duration>,
    ) -> Self {
        self.test_set_model_timeout = set_model_timeout;
        self.test_cancel_timeout = cancel_timeout;
        self.test_autonomous_turn_idle_settle = autonomous_turn_idle_settle;
        self.test_stop_grace = stop_grace;
        self.test_resume_retry_delay = resume_retry_delay;
        self
    }

    /// Create a persistent `AcpManager` whose outbound events are buffered in
    /// memory across Hub WS disconnects and replayed automatically when
    /// `attach_hub` is called on reconnect.
    pub fn new_persistent(overrides: HashMap<String, Vec<String>>) -> Arc<Self> {
        let daemon = crate::agent_transport::agent_daemon_enabled()
            .then(AgentDaemonClient::new);
        Self::new_persistent_with_daemon(overrides, daemon)
    }

    pub(crate) fn new_persistent_with_daemon(
        overrides: HashMap<String, Vec<String>>,
        agent_daemon: Option<AgentDaemonClient>,
    ) -> Arc<Self> {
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
            agent_daemon,
            agy_idle_release_timeout: default_agy_idle_release_timeout(),
            agy_swarm_config: crate::agy_acp_swarm::SwarmObserverConfig::default(),
            #[cfg(test)]
            test_set_model_timeout: None,
            #[cfg(test)]
            test_cancel_timeout: None,
            #[cfg(test)]
            test_autonomous_turn_idle_settle: None,
            #[cfg(test)]
            test_stop_grace: None,
            #[cfg(test)]
            test_resume_retry_delay: None,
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
        // Strip internal Antigravity `MODEL_PLACEHOLDER_*` sentinels up front so
        // stale persisted IDs are never stored as `desired_model_id` or sent to
        // `session/set_model`.
        let requested_model_id = requested_model_id.filter(|id| !is_placeholder_model_id(id));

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
            let handle_cwd = cwd.clone();
            let handle = match agent_kind {
                AgentKind::Claude => {
                    crate::claude_stream_json::spawn_claude_stream_json_session_with_daemon(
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
                        self.agent_daemon.clone(),
                        self.outbound.clone(),
                    )
                }
                AgentKind::Codex => {
                    crate::codex_app_server::spawn_codex_app_server_session_with_daemon(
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
                        self.agent_daemon.clone(),
                        self.outbound.clone(),
                    )
                }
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
                    cwd: handle_cwd,
                },
            );
            return;
        }

        let argv = resolve_agent_command_with_auto_run(&self.overrides, agent_kind, auto_run);
        let (cmd_tx, cmd_rx) = mpsc::channel::<SessionCommand>(64);
        let (actor_tx, actor_rx) = mpsc::channel::<ActorMsg>(256);
        let ended = Arc::new(AtomicBool::new(false));

        let (process, reattach_snapshot) = match spawn_acp_process(
            &session_id,
            agent_kind,
            &argv,
            &cwd,
            &env_vars,
            auto_run,
            resume_acp_session_id.as_deref(),
            requested_model_id.as_deref(),
            linked_terminal_id.as_deref(),
            initial_seq,
            1,
            self.agent_daemon.as_ref(),
        )
        .await
        {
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
                    AgentEvent::Error { message: error },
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

        #[cfg(test)]
        let set_model_timeout = self.test_set_model_timeout.unwrap_or(SET_MODEL_TIMEOUT);
        #[cfg(not(test))]
        let set_model_timeout = SET_MODEL_TIMEOUT;

        #[cfg(test)]
        let cancel_timeout = self.test_cancel_timeout.unwrap_or(CANCEL_TIMEOUT);
        #[cfg(not(test))]
        let cancel_timeout = CANCEL_TIMEOUT;

        #[cfg(test)]
        let autonomous_turn_idle_settle = self
            .test_autonomous_turn_idle_settle
            .unwrap_or(AUTONOMOUS_TURN_IDLE_SETTLE);
        #[cfg(not(test))]
        let autonomous_turn_idle_settle = AUTONOMOUS_TURN_IDLE_SETTLE;

        #[cfg(test)]
        let stop_grace = self.test_stop_grace.unwrap_or(STOP_GRACE);
        #[cfg(not(test))]
        let stop_grace = STOP_GRACE;

        #[cfg(test)]
        let resume_retry_delay = self.test_resume_retry_delay.unwrap_or(RESUME_RETRY_DELAY);
        #[cfg(not(test))]
        let resume_retry_delay = RESUME_RETRY_DELAY;

        let handle_cwd = cwd.clone();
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
            was_resumed_session: false,
            suppress_updates: false,
            failed: false,
            pending_question: None,
            queued_commands: std::collections::VecDeque::new(),
            pending_retry_prompt: None,
            pending: HashMap::new(),
            next_rpc_id: 1,
            supports_load_session: false,
            supports_session_resume: false,
            supports_agy_system_prompt_meta: false,
            advertised_auth_methods: Vec::new(),
            authenticated: false,
            mid_session_auth_retried: false,
            available_models: Vec::new(),
            current_model_id: None,
            desired_model_id: requested_model_id.clone(),
            supports_models: false,
            requested_model_id,
            flush_after_set_model: false,
            retried_empty_catalog: false,
            retried_transient_resume: false,
            modes: None,
            current_status: AgentSessionStatus::Starting,
            idle_since: None,
            idle_release_timeout,
            idle_timer_seq: 0,
            autonomous_working: false,
            autonomous_settle_seq: 0,
            cancel_grace_until: None,
            cancel_watchdog_seq: 0,
            provisional_failure_notice: None,
            idle_released: false,
            reopening: false,
            next_generation: 2,
            process: Some(process),
            active_tool_calls: std::collections::HashSet::new(),
            in_turn_background_calls: HashMap::new(),
            swarm_observer: None,
            swarm_observer_config: self.agy_swarm_config.clone(),
            swarm_has_active_workers: false,
            last_swarm_plan_event: None,
            background_task_tracker: None,
            bg_poll_task: None,
            bg_has_active: Arc::new(AtomicBool::new(false)),
            last_emitted_background_work: None,
            set_model_timeout,
            cancel_timeout,
            autonomous_turn_idle_settle,
            stop_grace,
            resume_retry_delay,
            agent_daemon: self.agent_daemon.clone(),
            reattach_snapshot,
            recovered_max_client_rpc_id: 0,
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
                cwd: handle_cwd,
            },
        );
    }

    pub async fn prompt(
        &self,
        session_id: &str,
        text: String,
        system_prompt_delta: Option<String>,
        checkpoint_key: Option<String>,
    ) {
        if let Some(key) = checkpoint_key.filter(|k| !k.trim().is_empty()) {
            let cwd = {
                let map = self.sessions.lock().unwrap();
                map.get(session_id)
                    .filter(|h| !h.ended.load(Ordering::Acquire) && !h.cwd.is_empty())
                    .map(|h| h.cwd.clone())
            };
            if let Some(cwd) = cwd {
                let sid = session_id.to_string();
                let key_clone = key.clone();
                match tokio::time::timeout(
                    Duration::from_secs(5),
                    tokio::task::spawn_blocking(move || {
                        crate::git_checkpoint::capture_turn_checkpoint(&cwd, &sid, &key_clone)
                    }),
                )
                .await
                {
                    Ok(Ok(Ok(_))) => {}
                    Ok(Ok(Err(err))) => {
                        tracing::warn!(
                            session_id = %session_id,
                            checkpoint_key = %key,
                            "git checkpoint capture failed (continuing prompt): {err}"
                        );
                    }
                    Ok(Err(join_err)) => {
                        tracing::warn!(
                            session_id = %session_id,
                            checkpoint_key = %key,
                            "git checkpoint capture task failed (continuing prompt): {join_err}"
                        );
                    }
                    Err(_) => {
                        tracing::warn!(
                            session_id = %session_id,
                            checkpoint_key = %key,
                            "git checkpoint capture timed out after 5s (continuing prompt)"
                        );
                    }
                }
            }
        }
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

    /// Terminate the agent process and wait briefly (up to `timeout`) for the
    /// session actor to finish exiting so no child process races with file
    /// restore or transcript forking during structured rewind.
    pub async fn kill_and_wait(&self, session_id: &str, timeout: Duration) {
        let handle = self.sessions.lock().unwrap().remove(session_id);
        let Some(handle) = handle else {
            return;
        };
        let ended = handle.ended.clone();
        let _ = handle.cmd_tx.send(SessionCommand::Kill).await;
        let deadline = tokio::time::Instant::now() + timeout;
        while !ended.load(Ordering::Acquire) && tokio::time::Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    /// Kill every session (hub connection dropped or machine shutting down without daemon).
    pub async fn kill_all(&self) {
        let handles: Vec<AcpSessionHandle> =
            self.sessions.lock().unwrap().drain().map(|(_, h)| h).collect();
        for handle in handles {
            let _ = handle.cmd_tx.send(SessionCommand::Kill).await;
        }
    }

    /// Gracefully detach every session from `agent-daemon` IPC before node
    /// restart/upgrade so managed agent children stay alive, keep spooling
    /// output, and do not emit `AgentSessionExited`.
    pub async fn detach_all_for_restart(&self) {
        let handles: Vec<AcpSessionHandle> =
            self.sessions.lock().unwrap().drain().map(|(_, h)| h).collect();
        let ended_flags: Vec<Arc<AtomicBool>> = handles.iter().map(|h| h.ended.clone()).collect();
        for handle in handles {
            let _ = handle.cmd_tx.send(SessionCommand::Detach).await;
        }
        // Wait briefly for actors to flush final checkpoints and DetachClient RPCs.
        let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
        while tokio::time::Instant::now() < deadline {
            if ended_flags.iter().all(|f| f.load(Ordering::Acquire)) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    /// Crash-only startup recovery (Ch 15): list live and recently-exited
    /// sessions held by `agent-daemon`, reattach the matching driver actor
    /// starting at `last_hub_seq` + replaying buffered lines + restoring
    /// pending permission requests, and seed `AcpOutboundBroker::live_states`
    /// so `ExistingAgentSessions` immediately reports recovered sessions on WS connect.
    pub async fn recover_from_daemon(&self) -> usize {
        let Some(daemon) = self.agent_daemon.clone() else {
            return 0;
        };
        let summaries = match daemon.list_sessions_for_recovery().await {
            Ok(list) => list,
            Err(err) => {
                tracing::warn!("agent-daemon recovery listing failed: {err}");
                return 0;
            }
        };
        let mut recovered = 0usize;
        for summary in summaries {
            let sid = summary.meta.session_id.clone();
            if self.sessions.lock().unwrap().contains_key(&sid) {
                continue;
            }
            let after_seq = summary.meta.acked_spool_seq;
            let (relayed, snapshot) = match daemon.attach_existing(&sid, after_seq).await {
                Ok(pair) => pair,
                Err(err) => {
                    tracing::warn!(
                        session_id = %sid,
                        "failed to reattach recovered agent-daemon session: {err}"
                    );
                    continue;
                }
            };
            let linked_terminal_id = snapshot.meta.linked_terminal_id.clone();
            let initial_status = if !snapshot.pending_requests.is_empty() {
                AgentSessionStatus::Asked
            } else if !snapshot.replayed_lines.is_empty() {
                AgentSessionStatus::Working
            } else {
                AgentSessionStatus::Idle
            };

            if snapshot.meta.exited.is_none() {
                if let Some(broker) = &self.broker {
                    broker.lock().await.record_session_recovered(
                        sid.clone(),
                        initial_status,
                        snapshot.meta.acp_session_id.clone(),
                        snapshot.meta.last_hub_seq,
                    );
                }
            }

            let recovered_cwd = snapshot.meta.cwd.clone();
            let handle = match snapshot.meta.agent_kind.as_str() {
                "claude_stream_json" => {
                    let h = crate::claude_stream_json::reattach_claude_stream_json_session(
                        relayed,
                        snapshot,
                        daemon.clone(),
                        self.outbound.clone(),
                    );
                    AcpSessionHandle {
                        cmd_tx: h.cmd_tx,
                        ended: h.ended,
                        linked_terminal_id,
                        cwd: recovered_cwd,
                    }
                }
                "codex_app_server" => {
                    let h = crate::codex_app_server::reattach_codex_app_server_session(
                        relayed,
                        snapshot,
                        daemon.clone(),
                        self.outbound.clone(),
                    );
                    AcpSessionHandle {
                        cmd_tx: h.cmd_tx,
                        ended: h.ended,
                        linked_terminal_id,
                        cwd: recovered_cwd,
                    }
                }
                _ => self.spawn_reattached_acp_actor(
                    relayed,
                    snapshot,
                    daemon.clone(),
                    linked_terminal_id,
                ),
            };
            self.sessions.lock().unwrap().insert(sid, handle);
            recovered += 1;
        }
        recovered
    }

    fn spawn_reattached_acp_actor(
        &self,
        relayed: RelayedAgentHandle,
        snapshot: ReattachSnapshot,
        daemon: AgentDaemonClient,
        linked_terminal_id: Option<String>,
    ) -> AcpSessionHandle {
        let meta = &snapshot.meta;
        let agent_kind = parse_acp_daemon_agent_kind(&meta.agent_kind);
        let (cmd_tx, cmd_rx) = mpsc::channel::<SessionCommand>(64);
        let (actor_tx, actor_rx) = mpsc::channel::<ActorMsg>(256);
        let ended = Arc::new(AtomicBool::new(false));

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

        let mut env_vars = HashMap::new();
        if let Some(ref tid) = linked_terminal_id {
            env_vars.insert("OFFDESK_TERMINAL_ID".to_string(), tid.clone());
            env_vars.insert("OFFDESK_SESSION".to_string(), tid.clone());
        }

        let idle_release_timeout = if agent_kind == AgentKind::Antigravity {
            Some(self.agy_idle_release_timeout)
        } else {
            None
        };

        #[cfg(test)]
        let set_model_timeout = self.test_set_model_timeout.unwrap_or(SET_MODEL_TIMEOUT);
        #[cfg(not(test))]
        let set_model_timeout = SET_MODEL_TIMEOUT;

        #[cfg(test)]
        let cancel_timeout = self.test_cancel_timeout.unwrap_or(CANCEL_TIMEOUT);
        #[cfg(not(test))]
        let cancel_timeout = CANCEL_TIMEOUT;

        #[cfg(test)]
        let autonomous_turn_idle_settle = self
            .test_autonomous_turn_idle_settle
            .unwrap_or(AUTONOMOUS_TURN_IDLE_SETTLE);
        #[cfg(not(test))]
        let autonomous_turn_idle_settle = AUTONOMOUS_TURN_IDLE_SETTLE;

        #[cfg(test)]
        let stop_grace = self.test_stop_grace.unwrap_or(STOP_GRACE);
        #[cfg(not(test))]
        let stop_grace = STOP_GRACE;

        #[cfg(test)]
        let resume_retry_delay = self.test_resume_retry_delay.unwrap_or(RESUME_RETRY_DELAY);
        #[cfg(not(test))]
        let resume_retry_delay = RESUME_RETRY_DELAY;

        let initial_status = if !snapshot.pending_requests.is_empty() {
            AgentSessionStatus::Asked
        } else if !snapshot.replayed_lines.is_empty() {
            AgentSessionStatus::Working
        } else {
            AgentSessionStatus::Idle
        };

        let initial_model_id = meta
            .current_model_id
            .clone()
            .filter(|id| !is_placeholder_model_id(id));
        let handle_cwd = meta.cwd.clone();
        let actor = SessionActor {
            session_id: meta.session_id.clone(),
            agent_kind,
            spawn_argv: meta.argv.clone(),
            cwd: meta.cwd.clone(),
            env_vars,
            system_prompt_extra: None,
            system_prompt_applied: true,
            auto_run: meta.auto_run,
            seq: meta.last_hub_seq,
            acp_session_id: meta.acp_session_id.clone(),
            resume_acp_session_id: meta.acp_session_id.clone(),
            was_resumed_session: false,
            suppress_updates: false,
            failed: false,
            pending_question: None,
            queued_commands: std::collections::VecDeque::new(),
            pending_retry_prompt: None,
            pending: HashMap::new(),
            next_rpc_id: meta.max_client_rpc_id.saturating_add(1).max(1),
            supports_load_session: false,
            supports_session_resume: false,
            supports_agy_system_prompt_meta: false,
            advertised_auth_methods: Vec::new(),
            authenticated: true,
            mid_session_auth_retried: false,
            available_models: Vec::new(),
            current_model_id: initial_model_id.clone(),
            desired_model_id: initial_model_id,
            supports_models: false,
            requested_model_id: None,
            flush_after_set_model: false,
            retried_empty_catalog: false,
            retried_transient_resume: false,
            modes: None,
            current_status: initial_status,
            idle_since: None,
            idle_release_timeout,
            idle_timer_seq: 0,
            autonomous_working: false,
            autonomous_settle_seq: 0,
            cancel_grace_until: None,
            cancel_watchdog_seq: 0,
            provisional_failure_notice: None,
            idle_released: false,
            reopening: false,
            next_generation: 2,
            process: Some(ChildProcess {
                generation: 1,
                transport: AgentTransport::Relayed(relayed),
            }),
            active_tool_calls: std::collections::HashSet::new(),
            in_turn_background_calls: HashMap::new(),
            swarm_observer: None,
            swarm_observer_config: self.agy_swarm_config.clone(),
            swarm_has_active_workers: false,
            last_swarm_plan_event: None,
            background_task_tracker: None,
            bg_poll_task: None,
            bg_has_active: Arc::new(AtomicBool::new(false)),
            last_emitted_background_work: None,
            set_model_timeout,
            cancel_timeout,
            autonomous_turn_idle_settle,
            stop_grace,
            resume_retry_delay,
            agent_daemon: Some(daemon),
            recovered_max_client_rpc_id: meta.max_client_rpc_id,
            reattach_snapshot: Some(snapshot),
            outbound: self.outbound.clone(),
            self_tx: actor_tx,
            ended: ended.clone(),
        };
        tokio::spawn(actor.run(actor_rx));

        AcpSessionHandle {
            cmd_tx,
            ended,
            linked_terminal_id,
            cwd: handle_cwd,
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
    transport: AgentTransport,
}

#[allow(clippy::too_many_arguments)]
async fn spawn_acp_process(
    session_id: &str,
    agent_kind: AgentKind,
    argv: &[String],
    cwd: &str,
    env_vars: &HashMap<String, String>,
    auto_run: bool,
    acp_session_id: Option<&str>,
    current_model_id: Option<&str>,
    linked_terminal_id: Option<&str>,
    last_hub_seq: u64,
    generation: u64,
    agent_daemon: Option<&AgentDaemonClient>,
) -> Result<(ChildProcess, Option<ReattachSnapshot>), String> {
    if let Some(daemon) = agent_daemon {
        let mut env_vec = Vec::with_capacity(env_vars.len() + 3);
        env_vec.push(("OFFDESK_BOT_SESSION_ID".to_string(), session_id.to_string()));
        if !env_vars.contains_key("PATH") {
            if let Some(path) = crate::agent_launch::augmented_user_path() {
                env_vec.push(("PATH".to_string(), path.to_string_lossy().into_owned()));
            }
        }
        for (k, v) in env_vars {
            if k == "CLAUDECODE" || k == "CLAUDE_CODE_ENTRYPOINT" {
                continue;
            }
            env_vec.push((k.clone(), v.clone()));
        }
        if agent_kind == AgentKind::Antigravity {
            env_vec.push((
                "AGY_CLI_DISABLE_AUTO_UPDATE".to_string(),
                "true".to_string(),
            ));
        }
        let spec = AgentSpawnSpec {
            session_id: session_id.to_string(),
            agent_kind: acp_daemon_agent_kind(agent_kind),
            cwd: cwd.to_string(),
            argv: argv.to_vec(),
            env: env_vec,
            auto_run,
            acp_session_id: acp_session_id.map(str::to_string),
            current_model_id: current_model_id.map(str::to_string),
            linked_terminal_id: linked_terminal_id.map(str::to_string),
            last_hub_seq,
        };
        let (relayed, snapshot, reattached) = daemon.spawn_or_attach(spec, 0).await?;
        return Ok((
            ChildProcess {
                generation,
                transport: AgentTransport::Relayed(relayed),
            },
            reattached.then_some(snapshot),
        ));
    }

    let mut cmd = tokio::process::Command::new(&argv[0]);
    crate::agent_io::configure_process_group(&mut cmd);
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
        .stderr(Stdio::piped())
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
    let child = cmd
        .spawn()
        .map_err(|error| crate::headless_agent::spawn_error_message(&argv.join(" "), cwd, &error))?;
    let transport = AgentTransport::from_direct_child(child)?;
    Ok((ChildProcess { generation, transport }, None))
}

async fn next_acp_line(process: &mut Option<ChildProcess>) -> Option<Result<String, String>> {
    match process.as_mut() {
        Some(proc) => proc.transport.next_line().await,
        None => std::future::pending().await,
    }
}

/// Prompt context retained while a `session/prompt` RPC is in flight so a
/// recoverable Antigravity lost-session / stale-placeholder-model failure on
/// the first attempt can silently rebuild a fresh ACP session and replay the
/// user's turn at most once without duplicating `UserMessage`.
#[derive(Debug, Clone, PartialEq)]
struct PromptRetryContext {
    raw_text: String,
    system_prompt_delta: Option<String>,
    auto_retried: bool,
}

/// What an in-flight JSON-RPC request is waiting for.
#[derive(Debug, PartialEq)]
enum PendingRpc {
    Initialize,
    Authenticate,
    /// Mid-session `-32000` auth retry that replays a prompt once authenticated.
    AuthenticateForPrompt {
        wire_text: String,
        retry: Option<PromptRetryContext>,
    },
    SessionNew,
    SessionLoad,
    SessionResume {
        session_id: String,
        is_idle_reopen: bool,
    },
    Prompt {
        wire_text: String,
        retry: Option<PromptRetryContext>,
    },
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
    /// True when the active ACP session was opened via `session/resume` or
    /// `session/load` (used to distinguish first-time vs persistent thought
    /// signature corruption).
    was_resumed_session: bool,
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
    /// Prompt staged for a single silent retry on a freshly created ACP session
    /// after a recoverable lost-session / stale-placeholder-model failure.
    pending_retry_prompt: Option<PromptRetryContext>,
    pending: HashMap<u64, PendingRpc>,
    next_rpc_id: u64,
    /// Capabilities advertised by `initialize`.
    supports_load_session: bool,
    supports_session_resume: bool,
    supports_agy_system_prompt_meta: bool,
    advertised_auth_methods: Vec<String>,
    authenticated: bool,
    /// Guards mid-session `-32000` auth retry to once per child generation.
    mid_session_auth_retried: bool,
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
    /// Guards one-time retry of Antigravity `session/new` when model catalog is empty.
    retried_empty_catalog: bool,
    /// Guards one-time 1s retry of transient `session/resume` / `session/load` errors.
    retried_transient_resume: bool,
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
    /// Grace deadline after `Cancel` during which trailing autonomous updates
    /// must not bounce UI status back to `Working`.
    cancel_grace_until: Option<tokio::time::Instant>,
    /// Monotonic token for the `CancelTimeout` watchdog.
    cancel_watchdog_seq: u64,
    /// Buffered Antigravity `\n⚠ ...\n` fatal notice chunk: flushed as normal
    /// text if subsequent model output arrives, or committed as `Error` +
    /// `TurnEnded("error")` if still pending on `end_turn`.
    provisional_failure_notice: Option<String>,
    /// True while the `agy acp` child was gracefully closed on idle timeout
    /// (or recycled on lost/poisoned session) and the actor is parked waiting
    /// for the next Prompt to respawn it.
    idle_released: bool,
    /// True while transparently respawning + calling `session/resume` after
    /// an idle auto-release or child recycle.
    reopening: bool,
    next_generation: u64,
    process: Option<ChildProcess>,
    /// Tool calls currently reported as `pending` or `in_progress` via ACP
    /// `session/update` (root conversation only; `<childUuid>:` calls excluded).
    active_tool_calls: std::collections::HashSet<String>,
    /// Backgroundable root tool calls (`execute`, `run_command`, `schedule`,
    /// `run_workflow`, `invoke_subagent`) tracked across model steps and
    /// non-cancel turns with bounded `IN_TURN_BACKGROUND_TTL`.
    in_turn_background_calls: HashMap<String, InTurnBackgroundCall>,
    swarm_observer: Option<crate::agy_acp_swarm::AgySwarmObserver>,
    swarm_observer_config: crate::agy_acp_swarm::SwarmObserverConfig,
    swarm_has_active_workers: bool,
    last_swarm_plan_event: Option<AgentEvent>,
    background_task_tracker: Option<crate::agy_acp_swarm::AgyBackgroundTaskTracker>,
    bg_poll_task: Option<tokio::task::JoinHandle<()>>,
    bg_has_active: Arc<AtomicBool>,
    last_emitted_background_work: Option<Vec<BackgroundWorkItem>>,
    set_model_timeout: Duration,
    cancel_timeout: Duration,
    autonomous_turn_idle_settle: Duration,
    stop_grace: Duration,
    resume_retry_delay: Duration,
    agent_daemon: Option<AgentDaemonClient>,
    reattach_snapshot: Option<ReattachSnapshot>,
    recovered_max_client_rpc_id: u64,
    outbound: mpsc::Sender<MachineToHub>,
    self_tx: mpsc::Sender<ActorMsg>,
    ended: Arc<AtomicBool>,
}

impl SessionActor {
    async fn run(mut self, mut rx: mpsc::Receiver<ActorMsg>) {
        if let Some(snapshot) = self.reattach_snapshot.take() {
            self.apply_reattach_snapshot(snapshot).await;
            if self.ended.load(Ordering::Acquire) {
                return;
            }
        } else {
            self.begin().await;
        }
        loop {
            tokio::select! {
                maybe_msg = rx.recv() => {
                    let Some(msg) = maybe_msg else {
                        break;
                    };
                    match msg {
                        ActorMsg::Command(SessionCommand::Detach) => {
                            self.detach_for_restart().await;
                            return;
                        }
                        ActorMsg::Command(cmd) => self.handle_command(cmd).await,
                        ActorMsg::HandshakeTimeout { generation, rpc_id } => {
                            if self.is_current_generation(generation) {
                                self.on_handshake_timeout(rpc_id).await;
                            }
                        }
                        ActorMsg::SetModelTimeout { generation, rpc_id } => {
                            if self.is_current_generation(generation) {
                                self.on_set_model_timeout(rpc_id).await;
                            }
                        }
                        ActorMsg::CancelTimeout { generation, seq } => {
                            if self.is_current_generation(generation) {
                                self.on_cancel_timeout(seq).await;
                            }
                        }
                        ActorMsg::ResumeRetry { generation } => {
                            if self.is_current_generation(generation) {
                                self.on_resume_retry().await;
                            }
                        }
                        ActorMsg::IdleCheck(timer_seq) => self.on_idle_check(timer_seq).await,
                        ActorMsg::AutonomousIdleSettle(seq) => self.on_autonomous_idle_settle(seq).await,
                        ActorMsg::SwarmUpdate(snapshot) => self.on_swarm_update(snapshot).await,
                        ActorMsg::BackgroundWorkTick => self.sync_background_work().await,
                    }
                }
                maybe_line = next_acp_line(&mut self.process), if self.process.is_some() => {
                    match maybe_line {
                        Some(Ok(line)) => self.handle_line(&line).await,
                        Some(Err(reason)) => {
                            self.on_eof(reason).await;
                            break;
                        }
                        None => {
                            self.on_eof("agent process closed stdout".to_string()).await;
                            break;
                        }
                    }
                }
            }
            if self.ended.load(Ordering::Acquire) {
                break;
            }
        }
        self.stop_swarm_observer();
        // Never leave the agent or its process group running past its session.
        if let Some(mut proc) = self.process.take() {
            let _ = proc.transport.kill().await;
        }
    }

    async fn apply_reattach_snapshot(&mut self, snapshot: ReattachSnapshot) {
        if let Some(ref init_raw) = snapshot.meta.initialize_response {
            if let Ok(val) = serde_json::from_str::<Value>(init_raw) {
                if let Some(result) = val.get("result") {
                    self.adopt_initialize_capabilities(result);
                }
            }
        }
        if let Some(ref start_raw) = snapshot.meta.session_start_response {
            if let Ok(val) = serde_json::from_str::<Value>(start_raw) {
                if let Some(result) = val.get("result") {
                    self.adopt_session_config(result, true);
                    if self.acp_session_id.is_none() {
                        self.acp_session_id = result
                            .get("sessionId")
                            .and_then(Value::as_str)
                            .map(str::to_string);
                    }
                }
            }
        }
        if self.acp_session_id.is_some() {
            self.start_swarm_observer();
        }
        for line in &snapshot.replayed_lines {
            self.handle_line(line).await;
        }
        for req in &snapshot.pending_requests {
            if req.get("method").and_then(Value::as_str) == Some("session/request_permission") {
                if let Some(rpc_id) = req.get("id").cloned() {
                    let request_id = rpc_id_string(&rpc_id);
                    if self.pending_question.as_ref().map(|(id, _)| id.as_str())
                        != Some(request_id.as_str())
                    {
                        self.pending_question = Some((request_id, rpc_id));
                        self.current_status = AgentSessionStatus::Asked;
                        self.clear_idle_timer();
                    }
                }
            }
        }
        if let Some(reason) = snapshot.meta.exited {
            self.on_eof(reason).await;
        } else {
            self.maybe_arm_idle_timer();
        }
    }

    async fn detach_for_restart(&mut self) {
        self.stop_swarm_observer();
        self.clear_idle_timer();
        self.checkpoint_daemon().await;
        if let Some(mut proc) = self.process.take() {
            let _ = proc.transport.detach().await;
        }
        self.ended.store(true, Ordering::Release);
    }

    async fn checkpoint_daemon(&self) {
        if let Some(ref proc) = self.process {
            if proc.transport.is_relayed() {
                let _ = proc
                    .transport
                    .checkpoint(
                        self.seq,
                        self.acp_session_id.as_deref(),
                        self.current_model_id.as_deref(),
                    )
                    .await;
            }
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

    async fn try_write_message_raw(&mut self, value: &Value) -> Result<(), (String, String)> {
        let Some(proc) = self.process.as_mut() else {
            return Ok(());
        };
        let line = serde_json::to_vec(value).expect("JSON-RPC messages serialize");
        if let Err(error) = proc.transport.write_line(&line).await {
            let tail = proc.transport.stderr_snapshot();
            return Err((error, tail));
        }
        Ok(())
    }

    async fn try_write_answer_raw(
        &mut self,
        request_id: &str,
        value: &Value,
    ) -> Result<(), (String, String)> {
        let Some(proc) = self.process.as_mut() else {
            return Ok(());
        };
        let line = serde_json::to_vec(value).expect("JSON-RPC messages serialize");
        let res = if proc.transport.is_relayed() {
            proc.transport.write_answer_line(request_id, &line).await
        } else {
            proc.transport.write_line(&line).await
        };
        if let Err(error) = res {
            let tail = proc.transport.stderr_snapshot();
            return Err((error, tail));
        }
        Ok(())
    }

    /// Write a JSON-RPC frame to the child's stdin. Returns `false` if writing
    /// or flushing failed (in which case the dead child has been retired or the
    /// session failed cleanly with `stderr_tail` diagnostics).
    async fn write_message(&mut self, value: &Value) -> bool {
        match self.try_write_message_raw(value).await {
            Ok(()) => true,
            Err((error, stderr_tail)) => {
                let detail = if stderr_tail.is_empty() {
                    format!("agent stdin write failed: {error}")
                } else {
                    format!("agent stdin write failed: {error} ({stderr_tail})")
                };
                tracing::warn!(session_id = %self.session_id, "{detail}");
                self.handle_broken_stdin(detail).await;
                false
            }
        }
    }

    async fn handle_broken_stdin(&mut self, detail: String) {
        let had_prompt = self.has_pending_prompt();
        if self.agent_kind == AgentKind::Antigravity && self.acp_session_id.is_some() {
            self.emit_event(AgentEvent::Error { message: detail }).await;
            self.recycle_child(true, true).await;
            if had_prompt {
                self.emit_event(AgentEvent::TurnEnded {
                    stop_reason: "error".to_string(),
                })
                .await;
            }
            self.send_status(AgentSessionStatus::Idle).await;
        } else {
            self.fail(detail).await;
        }
    }

    async fn send_request(&mut self, kind: PendingRpc, method: &str, params: Value) {
        let id = self.next_rpc_id;
        self.next_rpc_id += 1;
        // Handshake steps fail the session if the agent never answers.
        let needs_handshake_watchdog = matches!(
            kind,
            PendingRpc::Initialize
                | PendingRpc::Authenticate
                | PendingRpc::AuthenticateForPrompt { .. }
                | PendingRpc::SessionNew
                | PendingRpc::SessionLoad
                | PendingRpc::SessionResume { .. }
        );
        let needs_set_model_watchdog = matches!(kind, PendingRpc::SetModel { .. });
        let generation = self.current_generation();
        self.pending.insert(id, kind);
        let written = self
            .write_message(&json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": method,
                "params": params,
            }))
            .await;
        if !written {
            return;
        }

        if needs_handshake_watchdog {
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
        } else if needs_set_model_watchdog {
            let self_tx = self.self_tx.clone();
            let timeout = self.set_model_timeout;
            tokio::spawn(async move {
                tokio::time::sleep(timeout).await;
                let _ = self_tx
                    .send(ActorMsg::SetModelTimeout {
                        generation,
                        rpc_id: id,
                    })
                    .await;
            });
        }
    }

    async fn send_notification(&mut self, method: &str, params: Value) {
        let _ = self
            .write_message(&json!({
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
            self.pending_retry_prompt = None;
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
                    if is_placeholder_model_id(&model_id) {
                        self.emit_event(AgentEvent::Error {
                            message: format!(
                                "invalid internal placeholder model ID: \"{model_id}\""
                            ),
                        })
                        .await;
                        return;
                    }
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
                SessionCommand::Cancel => {
                    self.cancel_grace_until = Some(tokio::time::Instant::now() + self.stop_grace);
                }
                SessionCommand::Answer { .. } | SessionCommand::Kill | SessionCommand::Detach => {}
            }
            return;
        }
        if self.reopening {
            if matches!(cmd, SessionCommand::Cancel) {
                self.queued_commands
                    .retain(|queued| !matches!(queued, SessionCommand::Prompt { .. }));
                self.pending_retry_prompt = None;
                self.in_turn_background_calls.clear();
                self.sync_background_work().await;
                self.provisional_failure_notice = None;
                self.cancel_grace_until = Some(tokio::time::Instant::now() + self.stop_grace);
                self.emit_event(AgentEvent::TurnEnded {
                    stop_reason: "cancelled".to_string(),
                })
                .await;
                self.send_status(AgentSessionStatus::Idle).await;
                return;
            }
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
            if matches!(cmd, SessionCommand::Prompt { .. }) {
                let must_queue = self.flush_after_set_model
                    || (self.has_pending_prompt() && self.agent_kind != AgentKind::Antigravity);
                if must_queue {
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
            SessionCommand::SetModel { model_id } => {
                let _ = self.handle_set_model(model_id).await;
            }
            SessionCommand::Cancel => {
                // Dropping queued prompts prevents a cancelled turn from immediately
                // launching buffered prompts behind the user's back.
                self.queued_commands
                    .retain(|queued| !matches!(queued, SessionCommand::Prompt { .. }));
                self.in_turn_background_calls.clear();
                self.sync_background_work().await;
                self.provisional_failure_notice = None;
                self.cancel_grace_until = Some(tokio::time::Instant::now() + self.stop_grace);
                let mut had_question = false;
                if let Some((request_id, rpc_id)) = self.pending_question.take() {
                    had_question = true;
                    let _ = self
                        .try_write_answer_raw(
                            &request_id,
                            &json!({
                                "jsonrpc": "2.0",
                                "id": rpc_id,
                                "result": {"outcome": {"outcome": "cancelled"}},
                            }),
                        )
                        .await;
                    self.emit_event(AgentEvent::QuestionResolved { request_id })
                        .await;
                }
                if let Some(acp_session_id) = self.acp_session_id.clone() {
                    self.send_notification("session/cancel", json!({"sessionId": acp_session_id}))
                        .await;
                }
                if self.has_pending_prompt() {
                    self.arm_cancel_watchdog();
                } else if self.autonomous_working {
                    self.autonomous_working = false;
                    self.autonomous_settle_seq = self.autonomous_settle_seq.wrapping_add(1);
                    self.active_tool_calls.clear();
                    self.emit_event(AgentEvent::TurnEnded {
                        stop_reason: "cancelled".to_string(),
                    })
                    .await;
                    self.send_status(AgentSessionStatus::Idle).await;
                    self.maybe_arm_idle_timer();
                } else if had_question {
                    self.send_status(AgentSessionStatus::Idle).await;
                    self.maybe_arm_idle_timer();
                }
            }
            SessionCommand::Kill => self.kill_child().await,
            SessionCommand::Detach => self.detach_for_restart().await,
        }
    }

    fn has_pending_prompt(&self) -> bool {
        self.pending.values().any(|kind| {
            matches!(
                kind,
                PendingRpc::Prompt { .. } | PendingRpc::AuthenticateForPrompt { .. }
            )
        })
    }

    /// Run queued commands in FIFO order. Non-Antigravity engines stop once a
    /// `session/prompt` RPC is in flight so their turns remain strictly
    /// single-flight; Antigravity supports native concurrent `promptSteers`.
    async fn flush_queued_commands(&mut self) {
        if let Some(retry) = self.pending_retry_prompt.take() {
            self.send_retried_prompt(retry).await;
        }
        while let Some(cmd) = self.queued_commands.pop_front() {
            if matches!(cmd, SessionCommand::Prompt { .. })
                && self.has_pending_prompt()
                && self.agent_kind != AgentKind::Antigravity
            {
                self.queued_commands.push_front(cmd);
                break;
            }
            self.execute_command(cmd).await;
        }
    }

    async fn kill_child(&mut self) {
        // Unblock a parked permission request so the agent's own teardown
        // path can run before we kill it.
        if let Some((request_id, rpc_id)) = self.pending_question.take() {
            let _ = self
                .try_write_answer_raw(
                    &request_id,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": rpc_id,
                        "result": {"outcome": {"outcome": "cancelled"}},
                    }),
                )
                .await;
        }
        if let Some(proc) = self.process.as_mut() {
            let _ = proc.transport.kill().await;
        }
    }

    fn compose_prompt_wire_text(
        &mut self,
        text: &str,
        system_prompt_delta: Option<&str>,
    ) -> String {
        if !self.system_prompt_applied {
            self.system_prompt_applied = true;
            crate::headless_agent::compose_antigravity_prompt(
                text,
                true,
                self.system_prompt_extra.as_deref(),
                system_prompt_delta,
                None,
            )
        } else if system_prompt_delta
            .map(str::trim)
            .is_some_and(|s| !s.is_empty())
        {
            crate::headless_agent::compose_antigravity_prompt(
                text,
                false,
                None,
                system_prompt_delta,
                None,
            )
        } else {
            text.to_string()
        }
    }

    async fn handle_prompt(&mut self, text: String, system_prompt_delta: Option<String>) {
        if is_blocked_logout_command(&text) {
            self.emit_event(AgentEvent::UserMessage { text }).await;
            self.emit_event(AgentEvent::Error {
                message: "/logout is disabled in managed sessions to protect the shared host account"
                    .to_string(),
            })
            .await;
            if !self.has_pending_prompt() {
                self.emit_event(AgentEvent::TurnEnded {
                    stop_reason: "error".to_string(),
                })
                .await;
                let status = if self.pending_question.is_some() {
                    AgentSessionStatus::Asked
                } else {
                    AgentSessionStatus::Idle
                };
                self.send_status(status).await;
                self.maybe_arm_idle_timer();
            }
            return;
        }
        let acp_session_id = self
            .acp_session_id
            .clone()
            .expect("execute_command only runs once the ACP session exists");
        let wire_text = self.compose_prompt_wire_text(&text, system_prompt_delta.as_deref());
        let retry = Some(PromptRetryContext {
            raw_text: text.clone(),
            system_prompt_delta,
            auto_retried: false,
        });
        // Echo of the prompt: the event log is the full transcript.
        self.emit_event(AgentEvent::UserMessage { text }).await;
        self.cancel_grace_until = None;
        if !self.has_pending_prompt() {
            self.provisional_failure_notice = None;
        }
        self.autonomous_working = false;
        self.autonomous_settle_seq = self.autonomous_settle_seq.wrapping_add(1);
        self.clear_idle_timer();
        self.send_status(AgentSessionStatus::Working).await;
        self.send_request(
            PendingRpc::Prompt {
                wire_text: wire_text.clone(),
                retry,
            },
            "session/prompt",
            json!({
                "sessionId": acp_session_id,
                "prompt": [{"type": "text", "text": wire_text}],
            }),
        )
        .await;
    }

    async fn send_retried_prompt(&mut self, retry: PromptRetryContext) {
        let Some(acp_session_id) = self.acp_session_id.clone() else {
            return;
        };
        let wire_text =
            self.compose_prompt_wire_text(&retry.raw_text, retry.system_prompt_delta.as_deref());
        // Do NOT re-emit `AgentEvent::UserMessage`: the first attempt already
        // recorded the user's message in the transcript.
        self.cancel_grace_until = None;
        if !self.has_pending_prompt() {
            self.provisional_failure_notice = None;
        }
        self.autonomous_working = false;
        self.autonomous_settle_seq = self.autonomous_settle_seq.wrapping_add(1);
        self.clear_idle_timer();
        if self.current_status != AgentSessionStatus::Working {
            self.send_status(AgentSessionStatus::Working).await;
        }
        self.send_request(
            PendingRpc::Prompt {
                wire_text: wire_text.clone(),
                retry: Some(PromptRetryContext {
                    auto_retried: true,
                    ..retry
                }),
            },
            "session/prompt",
            json!({
                "sessionId": acp_session_id,
                "prompt": [{"type": "text", "text": wire_text}],
            }),
        )
        .await;
    }

    /// Send `session/set_model`. Returns `true` if the RPC was dispatched and
    /// is awaiting a response, or `false` if rejected locally / write failed.
    async fn handle_set_model(&mut self, model_id: String) -> bool {
        if is_placeholder_model_id(&model_id) {
            self.emit_event(AgentEvent::Error {
                message: format!("invalid internal placeholder model ID: \"{model_id}\""),
            })
            .await;
            return false;
        }
        if !self.supports_models {
            self.emit_event(AgentEvent::Error {
                message: "this agent does not support model switching".to_string(),
            })
            .await;
            return false;
        }
        let Some(acp_session_id) = self.acp_session_id.clone() else {
            return false;
        };
        self.send_request(
            PendingRpc::SetModel {
                model_id: model_id.clone(),
            },
            "session/set_model",
            json!({"sessionId": acp_session_id, "modelId": model_id}),
        )
        .await;
        true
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

    /// Strip any cached internal `MODEL_PLACEHOLDER_*` sentinel from actor model
    /// state so it can never be re-applied across session restore or rebuild.
    fn clear_placeholder_model_selection(&mut self) {
        if self
            .current_model_id
            .as_deref()
            .is_some_and(is_placeholder_model_id)
        {
            self.current_model_id = None;
        }
        if self
            .desired_model_id
            .as_deref()
            .is_some_and(is_placeholder_model_id)
        {
            self.desired_model_id = None;
        }
        if self
            .requested_model_id
            .as_deref()
            .is_some_and(is_placeholder_model_id)
        {
            self.requested_model_id = None;
        }
    }

    /// Apply the create-time model, if any: session/set_model first, queued
    /// commands only after it answers (success or error — never blocking the
    /// session on a model the agent refuses).
    async fn apply_requested_model_then_flush(&mut self) {
        let Some(model_id) = self
            .requested_model_id
            .take()
            .filter(|id| !is_placeholder_model_id(id))
        else {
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
        if !self.handle_set_model(model_id).await {
            self.flush_after_set_model = false;
            self.flush_queued_commands().await;
        }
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
        if let Err((error, stderr_tail)) = self
            .try_write_answer_raw(
                &request_id,
                &json!({
                    "jsonrpc": "2.0",
                    "id": rpc_id,
                    "result": {"outcome": outcome},
                }),
            )
            .await
        {
            self.emit_event(AgentEvent::QuestionResolved { request_id })
                .await;
            let detail = if stderr_tail.is_empty() {
                format!("agent stdin write failed: {error}")
            } else {
                format!("agent stdin write failed: {error} ({stderr_tail})")
            };
            tracing::warn!(session_id = %self.session_id, "{detail}");
            self.handle_broken_stdin(detail).await;
            return;
        }
        self.emit_event(AgentEvent::QuestionResolved { request_id })
            .await;
        self.send_status(AgentSessionStatus::Working).await;
        if self.autonomous_working && !self.has_pending_prompt() {
            self.schedule_autonomous_idle_settle_after(self.autonomous_turn_idle_settle);
        }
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
                        let _ = self
                            .write_message(&json!({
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

    async fn flush_provisional_failure_notice(&mut self) {
        if let Some(text) = self.provisional_failure_notice.take() {
            self.emit_event(AgentEvent::AgentMessageChunk { text }).await;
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
        let Some(event) = map_session_update(&update) else {
            return;
        };

        let tool_call_id_opt = match &event {
            AgentEvent::ToolCall { tool_call_id, .. } if !tool_call_id.is_empty() => {
                Some(tool_call_id.as_str())
            }
            AgentEvent::ToolCallUpdate { tool_call_id, .. } if !tool_call_id.is_empty() => {
                Some(tool_call_id.as_str())
            }
            _ => None,
        };
        let is_child_tool_call = self.agent_kind == AgentKind::Antigravity
            && tool_call_id_opt.is_some_and(|id| {
                antigravity_child_tool_agent_id(self.acp_session_id.as_deref(), id).is_some()
            });

        let has_pending_prompt = self.has_pending_prompt();
        let in_cancel_grace = match self.cancel_grace_until {
            Some(until) if tokio::time::Instant::now() < until => true,
            Some(_) => {
                self.cancel_grace_until = None;
                false
            }
            None => false,
        };

        // Antigravity retry notice filtering & provisional `\n⚠ ...\n` fatal
        // notice buffering: buffer fatal notices until `end_turn` (committing
        // as `Error` + `TurnEnded("error")`), or flush as normal text if any
        // subsequent model output arrives.
        if self.agent_kind == AgentKind::Antigravity {
            match &event {
                AgentEvent::AgentMessageChunk { text } => {
                    if is_agy_retry_notice(text) {
                        return;
                    }
                    if is_agy_provisional_failure_notice(text) {
                        match &mut self.provisional_failure_notice {
                            Some(existing) => existing.push_str(text),
                            None => self.provisional_failure_notice = Some(text.clone()),
                        }
                        if !has_pending_prompt && !in_cancel_grace {
                            if self.current_status == AgentSessionStatus::Idle {
                                self.autonomous_working = true;
                                self.clear_idle_timer();
                                self.send_status(AgentSessionStatus::Working).await;
                            }
                            if self.autonomous_working {
                                self.schedule_autonomous_idle_settle_after(
                                    self.autonomous_turn_idle_settle,
                                );
                            }
                        }
                        return;
                    }
                    if !text.is_empty() {
                        self.flush_provisional_failure_notice().await;
                    }
                }
                AgentEvent::ThoughtChunk { text } if !text.is_empty() => {
                    self.flush_provisional_failure_notice().await;
                }
                AgentEvent::ToolCall { .. } | AgentEvent::ToolCallUpdate { .. }
                    if !is_child_tool_call =>
                {
                    self.flush_provisional_failure_notice().await;
                }
                _ => {}
            }
        }

        let mut bg_work_touched = false;
        if !is_child_tool_call {
            match &event {
                AgentEvent::ToolCall {
                    tool_call_id,
                    title,
                    kind,
                    status,
                } if !tool_call_id.is_empty() => match status.as_str() {
                    "pending" | "in_progress" => {
                        self.active_tool_calls.insert(tool_call_id.clone());
                        if self.agent_kind == AgentKind::Antigravity
                            && is_backgroundable_tool_call(title, kind.as_deref())
                        {
                            let (bg_kind, explicit_background, label) =
                                classify_in_turn_background_call(title, kind.as_deref());
                            self.in_turn_background_calls
                                .entry(tool_call_id.clone())
                                .or_insert_with(|| InTurnBackgroundCall {
                                    started_monotonic: tokio::time::Instant::now(),
                                    started_at_ms: acp_now_epoch_ms(),
                                    kind: bg_kind,
                                    explicit_background,
                                    label,
                                });
                            bg_work_touched = true;
                        }
                    }
                    "completed" | "failed" | "cancelled" | "error" => {
                        self.active_tool_calls.remove(tool_call_id);
                        if self.in_turn_background_calls.remove(tool_call_id).is_some()
                            || self.agent_kind == AgentKind::Antigravity
                        {
                            bg_work_touched = true;
                        }
                    }
                    _ => {}
                },
                AgentEvent::ToolCallUpdate {
                    tool_call_id,
                    status: Some(status),
                    ..
                } if !tool_call_id.is_empty() => match status.as_str() {
                    "pending" | "in_progress" => {
                        self.active_tool_calls.insert(tool_call_id.clone());
                    }
                    "completed" | "failed" | "cancelled" | "error" => {
                        self.active_tool_calls.remove(tool_call_id);
                        if self.in_turn_background_calls.remove(tool_call_id).is_some()
                            || self.agent_kind == AgentKind::Antigravity
                        {
                            bg_work_touched = true;
                        }
                    }
                    _ => {}
                },
                AgentEvent::AgentMessageChunk { .. } | AgentEvent::ThoughtChunk { .. } => {
                    // Once the model resumes thinking or speaking, any prior
                    // unclosed foreground `tool_call` has yielded foreground
                    // control. Backgroundable calls remain tracked in
                    // `in_turn_background_calls` and `AgyBackgroundTaskTracker`.
                    self.active_tool_calls.clear();
                }
                _ => {}
            }
        }
        if bg_work_touched {
            self.sync_background_work().await;
        }

        // Autonomous `agy acp` wakeups (cron triggers, background command
        // completions, subagent replies) stream `session/update` without an
        // incoming `session/prompt` RPC. Transition status to `Working` so
        // the UI shows live execution, keep `idle_since` cleared, and settle
        // cleanly back to `Idle` once tool calls finish and output quiets.
        // Child subagent tool calls (`<childUuid>:...`) and frames arriving
        // inside `STOP_GRACE` after `Cancel` never flip root status to Working.
        let is_turn_activity = !is_child_tool_call
            && matches!(
                event,
                AgentEvent::AgentMessageChunk { .. }
                    | AgentEvent::ThoughtChunk { .. }
                    | AgentEvent::ToolCall { .. }
                    | AgentEvent::ToolCallUpdate { .. }
            );
        if self.agent_kind == AgentKind::Antigravity && is_turn_activity && !has_pending_prompt {
            if !in_cancel_grace {
                if self.current_status == AgentSessionStatus::Idle {
                    self.autonomous_working = true;
                    self.clear_idle_timer();
                    self.send_status(AgentSessionStatus::Working).await;
                }
                if self.autonomous_working {
                    if !self.active_tool_calls.is_empty() {
                        self.schedule_autonomous_idle_settle_after(AUTONOMOUS_TOOL_IDLE_SETTLE);
                    } else {
                        self.schedule_autonomous_idle_settle_after(
                            self.autonomous_turn_idle_settle,
                        );
                    }
                }
            }
        } else if self.agent_kind == AgentKind::Antigravity && !is_child_tool_call {
            if !self.active_tool_calls.is_empty() {
                self.clear_idle_timer();
            } else if self.current_status == AgentSessionStatus::Idle {
                self.idle_since = Some(tokio::time::Instant::now());
                self.maybe_arm_idle_timer();
            }
        }
        self.emit_event(event).await;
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

        // Formless servers ask user questions via `interaction_*` permission
        // requests; NEVER auto-approve them, even when `auto_run` is enabled.
        let is_interaction_question = params
            .get("toolCall")
            .and_then(|tool_call| tool_call.get("toolCallId"))
            .and_then(Value::as_str)
            .is_some_and(|id| id.starts_with("interaction_"));

        if self.auto_run && !is_interaction_question {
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
            let req_id = rpc_id_string(&rpc_id);
            let _ = self
                .try_write_answer_raw(
                    &req_id,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": rpc_id,
                        "result": {"outcome": outcome},
                    }),
                )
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
        let kind = match self.pending.remove(&id) {
            Some(kind) => kind,
            None => {
                // Recover completion of a `session/prompt` RPC sent prior to a
                // node restart/reattach via `agent-daemon`.
                let is_recovered_prompt_resp = id <= self.recovered_max_client_rpc_id
                    && (message
                        .get("result")
                        .and_then(|r| r.get("stopReason"))
                        .and_then(Value::as_str)
                        .is_some()
                        || (message.get("error").is_some()
                            && self.current_status == AgentSessionStatus::Working));
                if is_recovered_prompt_resp {
                    PendingRpc::Prompt {
                        wire_text: String::new(),
                        retry: None,
                    }
                } else {
                    return;
                }
            }
        };
        if let Some(error) = message.get("error") {
            let err_info = parse_rpc_error(error);
            self.handle_rpc_error(kind, err_info).await;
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
            PendingRpc::AuthenticateForPrompt { wire_text, retry } => {
                if let Some(acp_session_id) = self.acp_session_id.clone() {
                    self.send_request(
                        PendingRpc::Prompt {
                            wire_text: wire_text.clone(),
                            retry,
                        },
                        "session/prompt",
                        json!({
                            "sessionId": acp_session_id,
                            "prompt": [{"type": "text", "text": wire_text}],
                        }),
                    )
                    .await;
                }
            }
            PendingRpc::SessionNew => {
                self.suppress_updates = false;
                self.adopt_session_config(&result, true);
                self.clear_placeholder_model_selection();
                if self.agent_kind == AgentKind::Antigravity
                    && self.available_models.is_empty()
                    && !self.retried_empty_catalog
                {
                    self.retried_empty_catalog = true;
                    tracing::warn!(
                        session_id = %self.session_id,
                        "Antigravity session/new returned empty model catalog; retrying once"
                    );
                    self.start_acp_session_fresh().await;
                    return;
                }
                self.was_resumed_session = false;
                self.retried_transient_resume = false;
                let was_reopening = self.reopening;
                self.reopening = false;
                self.acp_session_id = result
                    .get("sessionId")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                if self.desired_model_id.is_none() {
                    self.desired_model_id = self.current_model_id.clone();
                } else if was_reopening {
                    if let Some(desired) = self
                        .desired_model_id
                        .clone()
                        .filter(|id| !is_placeholder_model_id(id))
                    {
                        if self.supports_models
                            && self.current_model_id.as_deref() != Some(desired.as_str())
                        {
                            self.requested_model_id = Some(desired);
                        }
                    }
                }
                let next_status = if self.pending_retry_prompt.is_some() {
                    AgentSessionStatus::Working
                } else {
                    AgentSessionStatus::Idle
                };
                self.current_status = next_status;
                let _ = self
                    .outbound
                    .send(MachineToHub::AgentSessionUpdate {
                        session_id: self.session_id.clone(),
                        status: Some(next_status),
                        title: None,
                        acp_session_id: self.acp_session_id.clone(),
                        available_models: Some(self.available_models.clone()),
                        current_model_id: self.current_model_id.clone(),
                    })
                    .await;
                self.checkpoint_daemon().await;
                self.start_swarm_observer();
                self.apply_requested_model_then_flush().await;
                self.maybe_arm_idle_timer();
            }
            PendingRpc::SessionLoad => {
                self.suppress_updates = false;
                self.reopening = false;
                self.was_resumed_session = true;
                self.retried_transient_resume = false;
                self.system_prompt_applied = true;
                // The load succeeded, so the resumed id is the live ACP
                // session id again.
                self.acp_session_id = self.resume_acp_session_id.clone();
                self.adopt_session_config(&result, false);
                self.clear_placeholder_model_selection();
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
                self.was_resumed_session = true;
                self.retried_transient_resume = false;
                self.system_prompt_applied = true;
                self.acp_session_id = result
                    .get("sessionId")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .or(Some(resumed_id));
                self.adopt_session_config(&result, false);
                self.clear_placeholder_model_selection();
                if is_idle_reopen {
                    if let Some(desired) = self
                        .desired_model_id
                        .clone()
                        .filter(|id| !is_placeholder_model_id(id))
                    {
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
                    self.checkpoint_daemon().await;
                    self.start_swarm_observer();
                    self.apply_requested_model_then_flush().await;
                    self.maybe_arm_idle_timer();
                }
            }
            PendingRpc::Prompt { retry, .. } => {
                let stop_reason = result
                    .get("stopReason")
                    .and_then(Value::as_str)
                    .unwrap_or("end_turn")
                    .to_string();
                if stop_reason == "cancelled" {
                    self.provisional_failure_notice = None;
                    self.in_turn_background_calls.clear();
                    self.cancel_grace_until =
                        Some(tokio::time::Instant::now() + self.stop_grace);
                }
                if self.agent_kind == AgentKind::Antigravity {
                    self.sync_background_work().await;
                }
                if stop_reason == "end_turn" {
                    if let Some(notice) = self.provisional_failure_notice.take() {
                        self.commit_provisional_failure_notice(notice, retry).await;
                        return;
                    }
                }
                // Concurrent promptSteers: wait until the last in-flight prompt
                // finishes before emitting TurnEnded or flipping to Idle.
                if self.has_pending_prompt() {
                    return;
                }
                // Any foreground tool calls from this prompt turn are done;
                // backgroundable calls stay tracked in `in_turn_background_calls`
                // and `AgyBackgroundTaskTracker`.
                self.active_tool_calls.clear();
                self.cancel_watchdog_seq = self.cancel_watchdog_seq.wrapping_add(1);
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
                self.checkpoint_daemon().await;
                if self.flush_after_set_model {
                    self.flush_after_set_model = false;
                    self.flush_queued_commands().await;
                }
                self.maybe_arm_idle_timer();
            }
        }
    }

    async fn commit_provisional_failure_notice(
        &mut self,
        notice: String,
        retry: Option<PromptRetryContext>,
    ) {
        let poisoned = self.agent_kind == AgentKind::Antigravity
            && is_poisoned_session_error(&notice, self.was_resumed_session);
        let lost = !poisoned
            && self.agent_kind == AgentKind::Antigravity
            && is_lost_session_error(&notice, self.acp_session_id.as_deref());
        let unknown_placeholder = is_unknown_placeholder_model_error(&notice);
        let clean = clean_agy_failure_notice(&notice);
        let should_auto_rebuild =
            lost && (unknown_placeholder || self.was_resumed_session);
        if should_auto_rebuild {
            if let Some(retry_ctx) = retry.filter(|r| !r.auto_retried && !r.raw_text.is_empty()) {
                self.rebuild_fresh_and_retry_prompt(retry_ctx, &clean).await;
                return;
            }
        }
        self.emit_event(AgentEvent::Error { message: clean }).await;
        if poisoned || (lost && unknown_placeholder) {
            self.clear_placeholder_model_selection();
            self.recycle_child(false, false).await;
            self.emit_event(AgentEvent::TurnEnded {
                stop_reason: "error".to_string(),
            })
            .await;
            self.send_status(AgentSessionStatus::Idle).await;
            return;
        }
        if lost {
            self.recycle_child(true, false).await;
            self.emit_event(AgentEvent::TurnEnded {
                stop_reason: "error".to_string(),
            })
            .await;
            self.send_status(AgentSessionStatus::Idle).await;
            return;
        }
        if self.has_pending_prompt() {
            return;
        }
        self.active_tool_calls.clear();
        self.cancel_watchdog_seq = self.cancel_watchdog_seq.wrapping_add(1);
        self.emit_event(AgentEvent::TurnEnded {
            stop_reason: "error".to_string(),
        })
        .await;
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

    async fn handle_rpc_error(&mut self, kind: PendingRpc, err: RpcErrorInfo) {
        let code = err.code;
        let text = err.combined_text();
        // ACP auth-required (-32000): authenticate once with an advertised
        // method (preferring Antigravity's `oauth-personal`) and retry.
        // Also supports mid-session `-32000` retry once per child generation.
        if code == Some(-32000) {
            if !self.authenticated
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
            } else if !self.mid_session_auth_retried {
                if let PendingRpc::Prompt { wire_text, retry } = &kind {
                    if let Some(method_id) = self.pick_auth_method() {
                        self.mid_session_auth_retried = true;
                        let wire_text = wire_text.clone();
                        let retry = retry.clone();
                        self.send_request(
                            PendingRpc::AuthenticateForPrompt { wire_text, retry },
                            "authenticate",
                            json!({ "methodId": method_id }),
                        )
                        .await;
                        return;
                    }
                }
            }
        }
        match kind {
            PendingRpc::SessionLoad | PendingRpc::SessionResume { .. } => {
                let is_idle_reopen = matches!(
                    kind,
                    PendingRpc::SessionResume {
                        is_idle_reopen: true,
                        ..
                    }
                );
                if is_transient_resume_error(&err) {
                    // NEVER wipe `resume_acp_session_id` on transient errors.
                    self.suppress_updates = false;
                    if !self.retried_transient_resume {
                        self.retried_transient_resume = true;
                        let generation = self.current_generation();
                        let delay = self.resume_retry_delay;
                        let self_tx = self.self_tx.clone();
                        tracing::warn!(
                            session_id = %self.session_id,
                            "transient ACP resume error ({text}); scheduling retry in {delay:?}"
                        );
                        tokio::spawn(async move {
                            tokio::time::sleep(delay).await;
                            let _ = self_tx.send(ActorMsg::ResumeRetry { generation }).await;
                        });
                        return;
                    }
                    if is_idle_reopen {
                        self.queued_commands.clear();
                        self.emit_event(AgentEvent::Error {
                            message: format!("session resume temporarily unavailable: {text}"),
                        })
                        .await;
                        self.recycle_child(true, false).await;
                        self.emit_event(AgentEvent::TurnEnded {
                            stop_reason: "error".to_string(),
                        })
                        .await;
                        self.send_status(AgentSessionStatus::Idle).await;
                    } else {
                        self.fail(format!("session resume temporarily unavailable: {text}"))
                            .await;
                    }
                    return;
                }
                // Session is genuinely not found, invalid, or corrupted: wipe
                // `resume_acp_session_id` and start fresh.
                self.suppress_updates = false;
                self.resume_acp_session_id = None;
                self.was_resumed_session = false;
                self.retried_transient_resume = false;
                self.clear_placeholder_model_selection();
                let silent_placeholder_rebuild = self.agent_kind == AgentKind::Antigravity
                    && is_unknown_placeholder_model_error(&text);
                if !silent_placeholder_rebuild {
                    self.emit_event(AgentEvent::Error {
                        message: format!("session history was not restored: {text}"),
                    })
                    .await;
                }
                self.start_acp_session_fresh().await;
            }
            PendingRpc::Initialize | PendingRpc::Authenticate | PendingRpc::SessionNew => {
                self.fail(format!("ACP handshake failed: {text}")).await;
            }
            PendingRpc::AuthenticateForPrompt { .. } => {
                self.emit_event(AgentEvent::Error {
                    message: format!("ACP authentication failed: {text}"),
                })
                .await;
                if self.has_pending_prompt() {
                    return;
                }
                self.active_tool_calls.clear();
                self.cancel_watchdog_seq = self.cancel_watchdog_seq.wrapping_add(1);
                self.emit_event(AgentEvent::TurnEnded {
                    stop_reason: "error".to_string(),
                })
                .await;
                let status = if self.pending_question.is_some() {
                    AgentSessionStatus::Asked
                } else {
                    AgentSessionStatus::Idle
                };
                self.send_status(status).await;
                self.maybe_arm_idle_timer();
            }
            PendingRpc::Prompt { retry, .. } => {
                self.provisional_failure_notice = None;
                let poisoned = self.agent_kind == AgentKind::Antigravity
                    && is_poisoned_session_error(&text, self.was_resumed_session);
                let lost = !poisoned
                    && self.agent_kind == AgentKind::Antigravity
                    && is_lost_session_error(&text, self.acp_session_id.as_deref());
                let unknown_placeholder = is_unknown_placeholder_model_error(&text);
                let should_auto_rebuild =
                    lost && (unknown_placeholder || self.was_resumed_session);
                if should_auto_rebuild {
                    if let Some(retry_ctx) =
                        retry.filter(|r| !r.auto_retried && !r.raw_text.is_empty())
                    {
                        self.rebuild_fresh_and_retry_prompt(retry_ctx, &text).await;
                        return;
                    }
                }
                if poisoned || (lost && unknown_placeholder) {
                    self.emit_event(AgentEvent::Error { message: text }).await;
                    self.clear_placeholder_model_selection();
                    self.recycle_child(false, false).await;
                    self.emit_event(AgentEvent::TurnEnded {
                        stop_reason: "error".to_string(),
                    })
                    .await;
                    self.send_status(AgentSessionStatus::Idle).await;
                    return;
                }
                if lost {
                    self.emit_event(AgentEvent::Error { message: text }).await;
                    self.recycle_child(true, false).await;
                    self.emit_event(AgentEvent::TurnEnded {
                        stop_reason: "error".to_string(),
                    })
                    .await;
                    self.send_status(AgentSessionStatus::Idle).await;
                    return;
                }
                self.emit_event(AgentEvent::Error { message: text }).await;
                // Concurrent promptSteers: do not emit TurnEnded or flip to
                // Idle while another prompt is still in flight.
                if self.has_pending_prompt() {
                    return;
                }
                self.active_tool_calls.clear();
                self.cancel_watchdog_seq = self.cancel_watchdog_seq.wrapping_add(1);
                self.emit_event(AgentEvent::TurnEnded {
                    stop_reason: "error".to_string(),
                })
                .await;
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
        self.system_prompt_applied = false;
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
        let bg_self_tx = self.self_tx.clone();
        let bg_has_active = self.bg_has_active.clone();
        let active_interval = self.swarm_observer_config.active_poll_interval;
        let idle_interval = self.swarm_observer_config.idle_poll_interval;
        self.bg_poll_task = Some(tokio::spawn(async move {
            loop {
                let delay = if bg_has_active.load(Ordering::Acquire) {
                    active_interval
                } else {
                    idle_interval
                };
                tokio::time::sleep(delay).await;
                if bg_self_tx.send(ActorMsg::BackgroundWorkTick).await.is_err() {
                    break;
                }
            }
        }));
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
        if let Some(task) = self.bg_poll_task.take() {
            task.abort();
        }
        self.bg_has_active.store(false, Ordering::Release);
        self.swarm_has_active_workers = false;
        self.last_swarm_plan_event = None;
        self.background_task_tracker = None;
    }

    fn prune_in_turn_background_calls(&mut self) {
        let now = tokio::time::Instant::now();
        self.in_turn_background_calls.retain(|_, call| {
            now.saturating_duration_since(call.started_monotonic) < IN_TURN_BACKGROUND_TTL
        });
    }

    fn snapshot_background_work(&mut self) -> Vec<BackgroundWorkItem> {
        self.prune_in_turn_background_calls();
        let mut items = self
            .background_task_tracker
            .as_mut()
            .map(|tracker| tracker.snapshot_items())
            .unwrap_or_default();
        let seen_ids: std::collections::HashSet<String> =
            items.iter().map(|i| i.id.clone()).collect();
        let turn_active = self.has_pending_prompt() || self.autonomous_working;
        for (tool_call_id, call) in &self.in_turn_background_calls {
            if seen_ids.contains(tool_call_id) {
                continue;
            }
            // Ordinary foreground `run_command`/`execute` calls are already shown in
            // the tool-call group and composer seat; only emit them as BackgroundWork
            // when they are explicitly asynchronous (`invoke_subagent`, `schedule`,
            // `run_workflow`) or outlive the turn without completing (`!turn_active`).
            if !call.explicit_background && turn_active {
                continue;
            }
            items.push(BackgroundWorkItem {
                id: tool_call_id.clone(),
                kind: call.kind.to_string(),
                label: call.label.clone(),
                status: "running".to_string(),
                started_at_ms: Some(call.started_at_ms),
                detail: None,
            });
        }
        items.sort_by(|a, b| a.id.cmp(&b.id).then_with(|| a.kind.cmp(&b.kind)));
        self.bg_has_active.store(
            !items.is_empty() || !self.in_turn_background_calls.is_empty(),
            Ordering::Release,
        );
        items
    }

    async fn sync_background_work(&mut self) {
        let items = self.snapshot_background_work();
        if self.last_emitted_background_work.is_none() && items.is_empty() {
            return;
        }
        if self.last_emitted_background_work.as_ref() == Some(&items) {
            return;
        }
        self.last_emitted_background_work = Some(items.clone());
        self.emit_event(AgentEvent::BackgroundWork { items }).await;
    }

    fn has_active_background_work_fresh(&mut self) -> bool {
        self.prune_in_turn_background_calls();
        if !self.active_tool_calls.is_empty() || !self.in_turn_background_calls.is_empty() {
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
        self.sync_background_work().await;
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
        self.prune_in_turn_background_calls();
        if self.swarm_has_active_workers || !self.active_tool_calls.is_empty() {
            self.clear_idle_timer();
            return;
        }
        if !self.in_turn_background_calls.is_empty() {
            self.idle_since = None;
            self.schedule_idle_check(timeout);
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

    fn arm_cancel_watchdog(&mut self) {
        self.cancel_watchdog_seq = self.cancel_watchdog_seq.wrapping_add(1);
        let seq = self.cancel_watchdog_seq;
        let generation = self.current_generation();
        let timeout = self.cancel_timeout;
        let self_tx = self.self_tx.clone();
        tokio::spawn(async move {
            tokio::time::sleep(timeout).await;
            let _ = self_tx
                .send(ActorMsg::CancelTimeout { generation, seq })
                .await;
        });
    }

    async fn on_cancel_timeout(&mut self, seq: u64) {
        if seq != self.cancel_watchdog_seq || !self.has_pending_prompt() {
            return;
        }
        tracing::warn!(
            session_id = %self.session_id,
            "ACP session/cancel timed out; force-recycling child while keeping acp_session_id"
        );
        self.cancel_grace_until = Some(tokio::time::Instant::now() + self.stop_grace);
        let keep_id = self.acp_session_id.is_some();
        self.recycle_child(keep_id, true).await;
        self.emit_event(AgentEvent::TurnEnded {
            stop_reason: "cancelled".to_string(),
        })
        .await;
        self.send_status(AgentSessionStatus::Idle).await;
    }

    async fn on_set_model_timeout(&mut self, rpc_id: u64) {
        if let Some(PendingRpc::SetModel { model_id }) = self.pending.remove(&rpc_id) {
            tracing::warn!(
                session_id = %self.session_id,
                model_id = %model_id,
                "ACP session/set_model timed out"
            );
            self.emit_event(AgentEvent::Error {
                message: format!(
                    "model \"{model_id}\" switch timed out after {:?}",
                    self.set_model_timeout
                ),
            })
            .await;
            if self.flush_after_set_model {
                self.flush_after_set_model = false;
                self.flush_queued_commands().await;
            }
            self.maybe_arm_idle_timer();
        }
    }

    async fn on_resume_retry(&mut self) {
        if self.failed || self.ended.load(Ordering::Acquire) || self.process.is_none() {
            return;
        }
        if self.resume_acp_session_id.is_none() {
            return;
        }
        if !self.reopening && self.acp_session_id.is_some() {
            return;
        }
        self.start_acp_session().await;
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
        if self.has_pending_prompt() || self.pending_question.is_some() {
            return;
        }
        self.active_tool_calls.clear();
        self.autonomous_working = false;
        if self.agent_kind == AgentKind::Antigravity {
            self.sync_background_work().await;
        }
        if let Some(notice) = self.provisional_failure_notice.take() {
            self.commit_provisional_failure_notice(notice, None).await;
            return;
        }
        self.emit_event(AgentEvent::TurnEnded {
            stop_reason: "end_turn".to_string(),
        })
        .await;
        self.sync_background_work().await;
        self.send_status(AgentSessionStatus::Idle).await;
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
        self.sync_background_work().await;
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
        self.release_idle_child().await;
    }

    async fn release_idle_child(&mut self) {
        if self.process.is_none() {
            return;
        }
        tracing::info!(
            session_id = %self.session_id,
            acp_session_id = ?self.acp_session_id,
            generation = self.current_generation(),
            "Idle-releasing Antigravity ACP child process"
        );
        self.recycle_child(true, false).await;
    }

    /// Tear down the current child process without ending the logical session
    /// actor, leaving `idle_released = true` so the next prompt transparently
    /// respawns and either resumes (`keep_acp_session_id == true`) or starts a
    /// fresh ACP conversation (`keep_acp_session_id == false`).
    async fn recycle_child(&mut self, keep_acp_session_id: bool, force_kill: bool) {
        self.recycle_child_inner(keep_acp_session_id, force_kill, false)
            .await;
    }

    async fn recycle_child_inner(
        &mut self,
        keep_acp_session_id: bool,
        force_kill: bool,
        await_kill: bool,
    ) {
        self.stop_swarm_observer();
        self.pending.clear();
        self.pending_retry_prompt = None;
        if let Some((request_id, _)) = self.pending_question.take() {
            self.emit_event(AgentEvent::QuestionResolved { request_id })
                .await;
        }
        self.active_tool_calls.clear();
        self.in_turn_background_calls.clear();
        self.sync_background_work().await;
        self.provisional_failure_notice = None;
        self.autonomous_working = false;
        self.autonomous_settle_seq = self.autonomous_settle_seq.wrapping_add(1);
        self.cancel_watchdog_seq = self.cancel_watchdog_seq.wrapping_add(1);
        self.flush_after_set_model = false;
        self.reopening = false;
        self.idle_released = true;
        self.clear_idle_timer();
        if !keep_acp_session_id {
            self.acp_session_id = None;
            self.resume_acp_session_id = None;
            self.was_resumed_session = false;
            self.system_prompt_applied = false;
        }
        let Some(mut proc) = self.process.take() else {
            return;
        };
        if await_kill {
            let _ = proc.transport.kill().await;
        } else {
            tokio::spawn(async move {
                if !force_kill {
                    if let AgentTransport::Direct(ref mut h) = proc.transport {
                        h.close_stdin();
                        let _ = tokio::time::timeout(Duration::from_secs(2), async {
                            while h.next_line().await.is_some() {}
                        })
                        .await;
                    }
                }
                let _ = proc.transport.kill().await;
            });
        }
    }

    /// Silently drop a poisoned/stale ACP session (and strip any placeholder
    /// model selection), spawn a fresh ACP session, re-apply any valid
    /// non-placeholder model, and replay the user's prompt once.
    async fn rebuild_fresh_and_retry_prompt(&mut self, retry: PromptRetryContext, reason: &str) {
        tracing::warn!(
            session_id = %self.session_id,
            acp_session_id = ?self.acp_session_id,
            "Antigravity recoverable lost/stale-model session error ({reason}); silently rebuilding fresh ACP session and retrying prompt once"
        );
        self.clear_placeholder_model_selection();
        self.recycle_child_inner(false, true, true).await;
        self.pending_retry_prompt = Some(PromptRetryContext {
            auto_retried: true,
            ..retry
        });
        self.respawn_for_resume().await;
    }

    async fn respawn_for_resume(&mut self) {
        self.idle_released = false;
        self.reopening = true;
        self.clear_idle_timer();
        self.clear_placeholder_model_selection();
        self.autonomous_working = false;
        self.autonomous_settle_seq = self.autonomous_settle_seq.wrapping_add(1);
        self.cancel_watchdog_seq = self.cancel_watchdog_seq.wrapping_add(1);
        self.active_tool_calls.clear();
        self.in_turn_background_calls.clear();
        self.sync_background_work().await;
        self.provisional_failure_notice = None;
        self.background_task_tracker = None;
        self.pending.clear();
        self.authenticated = false;
        self.mid_session_auth_retried = false;
        self.retried_empty_catalog = false;
        self.retried_transient_resume = false;
        self.resume_acp_session_id = self.acp_session_id.clone();

        let generation = self.next_generation;
        self.next_generation += 1;
        let linked_terminal_id = self
            .env_vars
            .get("OFFDESK_TERMINAL_ID")
            .or_else(|| self.env_vars.get("OFFDESK_SESSION"))
            .map(String::as_str);
        match spawn_acp_process(
            &self.session_id,
            self.agent_kind,
            &self.spawn_argv,
            &self.cwd,
            &self.env_vars,
            self.auto_run,
            self.resume_acp_session_id.as_deref(),
            self.desired_model_id.as_deref(),
            linked_terminal_id,
            self.seq,
            generation,
            self.agent_daemon.as_ref(),
        )
        .await
        {
            Ok((proc, _)) => {
                self.process = Some(proc);
                self.begin().await;
            }
            Err(msg) => {
                self.reopening = false;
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
        self.in_turn_background_calls.clear();
        self.sync_background_work().await;
        self.clear_idle_timer();
        // The queued commands die with the session; this Error event is the
        // one notice the queue gets.
        self.queued_commands.clear();
        self.pending_retry_prompt = None;
        tracing::error!(session_id = %self.session_id, "{message}");
        self.emit_event(AgentEvent::Error { message }).await;
        self.send_status(AgentSessionStatus::Error).await;
        if let Some(proc) = self.process.as_mut() {
            let _ = proc.transport.kill().await;
        }
    }

    async fn on_eof(&mut self, reason: String) {
        if self.ended.swap(true, Ordering::AcqRel) {
            return;
        }
        self.stop_swarm_observer();
        self.in_turn_background_calls.clear();
        self.sync_background_work().await;
        self.clear_idle_timer();
        self.queued_commands.clear();
        self.pending_retry_prompt = None;
        let stderr_tail = if let Some(proc) = self.process.as_mut() {
            if !proc.transport.is_relayed() {
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
            let tail = proc.transport.stderr_snapshot();
            if !proc.transport.is_relayed() {
                let _ = proc.transport.kill().await;
            }
            tail
        } else {
            String::new()
        };
        let detail = if stderr_tail.is_empty() {
            reason
        } else {
            format!("{reason}: {stderr_tail}")
        };
        let detail = redact_env_secrets(&self.env_vars, detail);
        let _ = self
            .outbound
            .send(MachineToHub::AgentSessionExited {
                session_id: self.session_id.clone(),
                reason: detail,
            })
            .await;
    }

    async fn emit_event(&mut self, event: AgentEvent) {
        let event = redact_agent_event(&self.env_vars, event);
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
        self.checkpoint_daemon().await;
    }
}

/// Redact Vault/secret env values injected into an ACP session before emitting
/// text to the Hub, matching `claude_stream_json.rs` and `codex_app_server.rs`.
fn redact_env_secrets(env_vars: &HashMap<String, String>, mut text: String) -> String {
    for (name, secret) in env_vars {
        if crate::bwrap_sandbox::is_non_secret_sandbox_env(name.as_str()) {
            continue;
        }
        if secret.len() >= 8 && text.contains(secret.as_str()) {
            text = text.replace(secret.as_str(), &format!("[REDACTED:{name}]"));
        }
    }
    text
}

fn redact_agent_event(env_vars: &HashMap<String, String>, event: AgentEvent) -> AgentEvent {
    if env_vars.is_empty() {
        return event;
    }
    match event {
        AgentEvent::AgentMessageChunk { text } => AgentEvent::AgentMessageChunk {
            text: redact_env_secrets(env_vars, text),
        },
        AgentEvent::ThoughtChunk { text } => AgentEvent::ThoughtChunk {
            text: redact_env_secrets(env_vars, text),
        },
        AgentEvent::ToolCall {
            tool_call_id,
            title,
            kind,
            status,
        } => AgentEvent::ToolCall {
            tool_call_id,
            title: redact_env_secrets(env_vars, title),
            kind,
            status,
        },
        AgentEvent::ToolCallUpdate {
            tool_call_id,
            status,
            content,
        } => AgentEvent::ToolCallUpdate {
            tool_call_id,
            status,
            content: content.map(|c| redact_env_secrets(env_vars, c)),
        },
        AgentEvent::Plan { entries_json } => AgentEvent::Plan {
            entries_json: redact_env_secrets(env_vars, entries_json),
        },
        AgentEvent::Question {
            request_id,
            prompt,
            options,
        } => AgentEvent::Question {
            request_id,
            prompt: redact_env_secrets(env_vars, prompt),
            options,
        },
        AgentEvent::Error { message } => AgentEvent::Error {
            message: redact_env_secrets(env_vars, message),
        },
        other => other,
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

/// Parsed JSON-RPC error payload preserving both `message` and `data` details.
#[derive(Debug, Clone)]
struct RpcErrorInfo {
    code: Option<i64>,
    message: String,
    data_words: Option<String>,
    error_name: Option<String>,
}

impl RpcErrorInfo {
    fn combined_text(&self) -> String {
        match self.data_words.as_deref() {
            Some(details) if !details.is_empty() => {
                if self.message.is_empty() || details.contains(&self.message) {
                    details.to_string()
                } else if self.message.contains(details) {
                    self.message.clone()
                } else {
                    format!("{}: {details}", self.message)
                }
            }
            _ => self.message.clone(),
        }
    }
}

fn parse_rpc_error(error: &Value) -> RpcErrorInfo {
    let code = error.get("code").and_then(Value::as_i64);
    let message = error
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or("unknown JSON-RPC error")
        .to_string();
    let data = error.get("data");
    let data_words = match data {
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }
        Some(Value::Object(obj)) => obj
            .get("details")
            .or_else(|| obj.get("message"))
            .or_else(|| obj.get("reason"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        _ => None,
    };
    let error_name = data
        .and_then(Value::as_object)
        .and_then(|obj| {
            obj.get("errorName")
                .or_else(|| obj.get("reason"))
                .and_then(Value::as_str)
        })
        .map(str::to_string);
    RpcErrorInfo {
        code,
        message,
        data_words,
        error_name,
    }
}

fn is_placeholder_model_id(model_id: &str) -> bool {
    let trimmed = model_id.trim();
    let Some(rest) = trimmed.strip_prefix("MODEL_PLACEHOLDER_") else {
        return false;
    };
    !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn is_blocked_logout_command(text: &str) -> bool {
    text.trim()
        .split_whitespace()
        .next()
        .is_some_and(|first| first.eq_ignore_ascii_case("/logout"))
}

fn is_uuid_36(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.len() != 36 {
        return false;
    }
    for (i, &b) in bytes.iter().enumerate() {
        if matches!(i, 8 | 13 | 18 | 23) {
            if b != b'-' {
                return false;
            }
        } else if !b.is_ascii_hexdigit() {
            return false;
        }
    }
    true
}

/// Extract `<childUuid>` from an Antigravity child-conversation `toolCallId`
/// (`<childUuid>:<callId>`) when the 36-char UUID differs from `root_session_id`.
fn antigravity_child_tool_agent_id<'a>(
    root_session_id: Option<&str>,
    tool_call_id: &'a str,
) -> Option<&'a str> {
    let (prefix, rest) = tool_call_id.split_once(':')?;
    if prefix.is_empty() || rest.is_empty() || !is_uuid_36(prefix) {
        return None;
    }
    if let Some(root) = root_session_id {
        if prefix.eq_ignore_ascii_case(root) {
            return None;
        }
    }
    Some(prefix)
}

fn is_backgroundable_tool_call(title: &str, kind: Option<&str>) -> bool {
    if kind.is_some_and(|k| k.eq_ignore_ascii_case("execute")) {
        return true;
    }
    let lower = title.to_ascii_lowercase();
    lower.contains("run_command")
        || lower.contains("schedule")
        || lower.contains("run_workflow")
        || lower.contains("invoke_subagent")
        || lower == "execute"
}

fn is_agy_retry_notice(text: &str) -> bool {
    text.trim() == RETRY_NOTICE
}

fn has_blank_line(text: &str) -> bool {
    text.lines().any(|l| l.trim().is_empty())
}

fn unwrap_agy_warning_frame(text: &str) -> Option<&str> {
    let body = text
        .strip_prefix("\r\n⚠ ")
        .or_else(|| text.strip_prefix("\n⚠ "))?;
    let body = body
        .strip_suffix("\r\n")
        .or_else(|| body.strip_suffix('\n'))?;
    if body.ends_with('\n') || body.ends_with('\r') || body.trim().is_empty() {
        return None;
    }
    if has_blank_line(body) {
        return None;
    }
    Some(body)
}

fn is_agy_unframed_failure_notice(trimmed: &str) -> bool {
    const PREFIXES: &[&str] = &[
        "⚠ agent executor error:",
        "agent executor error:",
        "⚠ failed to construct executor:",
        "failed to construct executor:",
        "⚠ request failed (code ",
        "⚠ request failed with status ",
        "⚠ request failed with empty body (code ",
        "API key not valid. Please pass a valid API key.",
        "Agent execution error: failed to create Gemini client:",
        "Agent connection was lost and could not be re-established: Failed to rebuild agent:",
        "⚠ There was a network issue connecting to the server, please try again.",
    ];
    if PREFIXES.iter().any(|p| trimmed.starts_with(p)) && !has_blank_line(trimmed) {
        return true;
    }
    const RPC_STATUSES: &[&str] = &[
        "⚠ CANCELLED (code ",
        "⚠ UNKNOWN (code ",
        "⚠ INVALID_ARGUMENT (code ",
        "⚠ DEADLINE_EXCEEDED (code ",
        "⚠ NOT_FOUND (code ",
        "⚠ ALREADY_EXISTS (code ",
        "⚠ PERMISSION_DENIED (code ",
        "⚠ RESOURCE_EXHAUSTED (code ",
        "⚠ FAILED_PRECONDITION (code ",
        "⚠ ABORTED (code ",
        "⚠ OUT_OF_RANGE (code ",
        "⚠ UNIMPLEMENTED (code ",
        "⚠ INTERNAL (code ",
        "⚠ UNAVAILABLE (code ",
        "⚠ DATA_LOSS (code ",
        "⚠ UNAUTHENTICATED (code ",
    ];
    RPC_STATUSES.iter().any(|p| trimmed.starts_with(p)) && !has_blank_line(trimmed)
}

/// True when an Antigravity `agent_message_chunk` is a server-injected fatal
/// warning frame (`\n⚠ ...\n`) or known executor error notice that should be
/// buffered provisionally until `end_turn` (or flushed as normal text if
/// subsequent model output arrives).
fn is_agy_provisional_failure_notice(text: &str) -> bool {
    if is_agy_retry_notice(text) {
        return false;
    }
    if unwrap_agy_warning_frame(text).is_some() {
        return true;
    }
    is_agy_unframed_failure_notice(text.trim())
}

fn clean_agy_failure_notice(notice: &str) -> String {
    let trimmed = notice.trim();
    trimmed
        .strip_prefix("⚠ ")
        .unwrap_or(trimmed)
        .trim()
        .to_string()
}

fn is_corrupted_thought_signature(text: &str) -> bool {
    text.contains("Corrupted thought signature")
}

fn is_poisoned_session_error(text: &str, was_resumed_session: bool) -> bool {
    text.contains("mediaresolve: request inline media budget exceeded")
        || (was_resumed_session && is_corrupted_thought_signature(text))
}

fn is_unknown_placeholder_model_error(text: &str) -> bool {
    text.contains("unknown model key MODEL_PLACEHOLDER_")
}

fn is_lost_session_error(text: &str, acp_session_id: Option<&str>) -> bool {
    if text.contains("Session not found")
        || text.contains("Failed to rebuild agent")
        || text.contains("plan model not specified")
        || is_unknown_placeholder_model_error(text)
        || is_corrupted_thought_signature(text)
    {
        return true;
    }
    if let Some(sid) = acp_session_id {
        if !sid.is_empty() && text.contains(&format!("Session not found: {sid}")) {
            return true;
        }
    }
    false
}

fn is_transient_resume_error(err: &RpcErrorInfo) -> bool {
    if let Some(name) = err.error_name.as_deref() {
        if matches!(
            name,
            "ServerUnavailable"
                | "CatalogNotReady"
                | "ServiceUnavailableError"
                | "session_busy"
        ) {
            return true;
        }
    }
    let combined = err.combined_text().to_ascii_lowercase();
    combined.contains("serverunavailable")
        || combined.contains("server unavailable")
        || combined.contains("catalognotready")
        || combined.contains("catalog not ready")
        || combined.contains("session_busy")
        || combined.contains("when the session is idle")
        || combined.contains("temporarily unavailable")
        || combined.contains("timed out")
        || combined.contains("timeout")
}

/// Normalize the model state out of a session/new (or session/load) result.
/// Two shapes exist in the wild (verified by probing the agents):
/// - Standard ACP `models`: `{availableModels: [{modelId, name,
///   description}], currentModelId}` — claude-code-acp, codex-acp, grok.
/// - kimi's `configOptions`: a select whose category is "model", with
///   `options: [{value, name, description?}]` and `currentValue`.
///
/// Strips internal `MODEL_PLACEHOLDER_*` sentinel enums reported by Antigravity.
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
                        let model_id = item.get("modelId")?.as_str()?.to_string();
                        if is_placeholder_model_id(&model_id) {
                            return None;
                        }
                        Some(AgentModelInfo {
                            model_id,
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
            .filter(|id| !is_placeholder_model_id(id))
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
                    let model_id = item.get("value")?.as_str()?.to_string();
                    if is_placeholder_model_id(&model_id) {
                        return None;
                    }
                    Some(AgentModelInfo {
                        model_id,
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
        .filter(|id| !is_placeholder_model_id(id))
        .map(str::to_string);
    Some((available, current))
}

fn extract_tool_call_update_content(update: &Value) -> Option<String> {
    let raw_content = update.get("content").filter(|c| !c.is_null());
    let content_is_empty_array = raw_content
        .and_then(Value::as_array)
        .is_some_and(|arr| arr.is_empty());
    if let Some(c) = raw_content {
        if !content_is_empty_array {
            return Some(capped(c, TOOL_CALL_CONTENT_CAP));
        }
    }
    if let Some(raw_output) = update.get("rawOutput").and_then(Value::as_object) {
        let mut normalized = serde_json::Map::new();
        if let Some(stdout) = raw_output
            .get("combinedOutput")
            .or_else(|| raw_output.get("combined_output"))
            .and_then(Value::as_str)
        {
            normalized.insert("stdout".to_string(), Value::String(stdout.to_string()));
        }
        if let Some(exit_code) = raw_output
            .get("exitCode")
            .or_else(|| raw_output.get("exit_code"))
            .and_then(Value::as_i64)
        {
            normalized.insert("exitCode".to_string(), Value::Number(exit_code.into()));
        }
        if !normalized.is_empty() {
            return Some(capped(&Value::Object(normalized), TOOL_CALL_CONTENT_CAP));
        }
    }
    raw_content.map(|c| capped(c, TOOL_CALL_CONTENT_CAP))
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
            content: extract_tool_call_update_content(update),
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

        manager.prompt("s-basic", "hello world".to_string(), None, None).await;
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

        manager.prompt("s-auto", "do it".to_string(), None, None).await;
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
        manager.prompt("s-queued", "hello early".to_string(), None, None).await;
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

        manager.prompt("s-ask", "may I?".to_string(), None, None).await;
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
        manager.prompt("s-die", "die".to_string(), None, None).await;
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

        manager.prompt("s-kill", "hi".to_string(), None, None).await;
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
        manager.prompt("s-resume", "still here".to_string(), None, None).await;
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
            .prompt("s-create-model", "on the new model".to_string(), None, None)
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
        manager.prompt("s-switch", "still alive".to_string(), None, None).await;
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
        manager.prompt("s-no-models", "ping".to_string(), None, None).await;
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
                cwd: String::new(),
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

        manager.prompt("agy-warm", "turn one".to_string(), None, None).await;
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

        manager.prompt("agy-warm", "turn two".to_string(), None, None).await;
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
        manager.prompt("agy-swarm", "turn 1".to_string(), None, None).await;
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
        manager.prompt("agy-swarm", "turn 2".to_string(), None, None).await;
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
        manager.prompt("agy-swarm", "turn 3 after idle".to_string(), None, None).await;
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

        manager.prompt("agy-sys", "hello".to_string(), None, None).await;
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
        manager.prompt("agy-sys", "second".to_string(), None, None).await;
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
        manager.prompt("agy-cron", "turn 1".to_string(), None, None).await;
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
        manager.prompt("agy-cron", "turn 2".to_string(), None, None).await;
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
        manager.prompt("agy-cron", "turn 3".to_string(), None, None).await;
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

        let (tx, mut rx) = mpsc::channel(256);
        let overrides = HashMap::from([(
            "kimi".to_string(),
            vec!["python3".to_string(), script.to_string_lossy().into_owned()],
        )]);
        let manager = AcpManager::new(overrides, tx);
        let env_vars = HashMap::from([
            ("MOCK_AGY_STATE".to_string(), state_path.to_string_lossy().into_owned()),
            ("MOCK_AGY_LOG".to_string(), log_path.to_string_lossy().into_owned()),
        ]);

        manager
            .start_session(
                "kimi-queue".to_string(),
                AgentKind::Kimi,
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
        // Non-Antigravity ACP engines serialize prompts single-flight.
        manager.prompt("kimi-queue", "first prompt".to_string(), None, None).await;
        manager.prompt("kimi-queue", "second prompt".to_string(), None, None).await;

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

        manager.kill("kimi-queue").await;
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
        let manager = AcpManager::new(overrides, tx)
            .with_antigravity_test_config(
                Duration::from_secs(60),
                crate::agy_acp_swarm::SwarmObserverConfig {
                    brain_dir: Some(root.join("brain")),
                    active_poll_interval: Duration::from_millis(50),
                    idle_poll_interval: Duration::from_millis(100),
                },
            )
            .with_test_timeouts(
                None,
                None,
                Some(Duration::from_millis(200)),
                None,
                None,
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

        manager.prompt("agy-settle", "arm cron".to_string(), None, None).await;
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

        // ...and cleanly settle back to Idle (emitting TurnEnded("end_turn"))
        // despite unclosed `Run schedule` and `call_patrol_bg` tool calls!
        let settled = tokio::time::timeout(
            Duration::from_secs(5),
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
        .await
        .expect("autonomous turn must settle back to Idle");
        assert!(
            events_of(&settled).iter().any(|(_, ev)| matches!(
                ev,
                AgentEvent::TurnEnded { stop_reason } if stop_reason == "end_turn"
            )),
            "autonomous settle must emit TurnEnded(end_turn): {settled:?}"
        );

        manager.kill("agy-settle").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn parse_rpc_error_extracts_data_details_and_error_name() {
        let with_details = parse_rpc_error(&json!({
            "code": -32603,
            "message": "Internal error",
            "data": {"details": "Session not found: conv-1", "errorName": "ServerUnavailable"}
        }));
        assert_eq!(with_details.code, Some(-32603));
        assert_eq!(with_details.error_name.as_deref(), Some("ServerUnavailable"));
        assert_eq!(
            with_details.combined_text(),
            "Internal error: Session not found: conv-1"
        );
        assert!(is_transient_resume_error(&with_details));

        let with_string_data = parse_rpc_error(&json!({
            "code": -32002,
            "message": "Request failed",
            "data": "unknown model key MODEL_PLACEHOLDER_M1"
        }));
        assert_eq!(
            with_string_data.combined_text(),
            "Request failed: unknown model key MODEL_PLACEHOLDER_M1"
        );
        assert!(is_lost_session_error(&with_string_data.combined_text(), None));
    }

    #[test]
    fn model_placeholder_stripping_and_validation() {
        assert!(is_placeholder_model_id("MODEL_PLACEHOLDER_M1"));
        assert!(is_placeholder_model_id("MODEL_PLACEHOLDER_DEFAULT_2"));
        assert!(!is_placeholder_model_id("gemini-3.1-pro-high"));
        assert!(!is_placeholder_model_id("MODEL_PLACEHOLDER_"));

        let payload = json!({
            "models": {
                "currentModelId": "MODEL_PLACEHOLDER_M1",
                "availableModels": [
                    {"modelId": "MODEL_PLACEHOLDER_M1", "name": "Placeholder"},
                    {"modelId": "gemini-3.1-pro-high", "name": "Gemini 3.1 Pro"}
                ]
            }
        });
        let (models, current) = parse_session_models(&payload).unwrap();
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].model_id, "gemini-3.1-pro-high");
        assert_eq!(current, None);

        let config_payload = json!({
            "configOptions": [{
                "category": "model",
                "currentValue": "MODEL_PLACEHOLDER_X",
                "options": [
                    {"value": "MODEL_PLACEHOLDER_X", "name": "Bad"},
                    {"value": "real-model", "name": "Real"}
                ]
            }]
        });
        let (models2, current2) = parse_session_models(&config_payload).unwrap();
        assert_eq!(models2.len(), 1);
        assert_eq!(models2[0].model_id, "real-model");
        assert_eq!(current2, None);
    }

    #[test]
    fn child_uuid_tool_call_prefix_detection() {
        let root = Some("11111111-2222-3333-4444-555555555555");
        let child = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
        assert_eq!(
            antigravity_child_tool_agent_id(root, &format!("{child}:call_1")),
            Some(child)
        );
        // Root UUID itself is not a child.
        assert_eq!(
            antigravity_child_tool_agent_id(
                root,
                "11111111-2222-3333-4444-555555555555:call_1"
            ),
            None
        );
        // Non-UUID prefixes are root tool calls.
        assert_eq!(antigravity_child_tool_agent_id(root, "tool:call_1"), None);
        assert_eq!(antigravity_child_tool_agent_id(root, "call_1"), None);
    }

    #[test]
    fn logout_command_and_raw_output_normalization() {
        assert!(is_blocked_logout_command("/logout"));
        assert!(is_blocked_logout_command("  /logout --all  "));
        assert!(is_blocked_logout_command("/LOGOUT"));
        assert!(!is_blocked_logout_command("/logout/path"));
        assert!(!is_blocked_logout_command("please do not /logout"));

        let update = json!({
            "sessionUpdate": "tool_call_update",
            "toolCallId": "call-1",
            "status": "completed",
            "rawOutput": {
                "combinedOutput": "hello stdout\n",
                "exitCode": 0
            }
        });
        match map_session_update(&update) {
            Some(AgentEvent::ToolCallUpdate {
                tool_call_id,
                status,
                content: Some(content),
            }) => {
                assert_eq!(tool_call_id, "call-1");
                assert_eq!(status.as_deref(), Some("completed"));
                let parsed: Value = serde_json::from_str(&content).unwrap();
                assert_eq!(parsed["stdout"], "hello stdout\n");
                assert_eq!(parsed["exitCode"], 0);
            }
            other => panic!("unexpected mapped update: {other:?}"),
        }
    }

    #[test]
    fn provisional_notice_and_session_classification_helpers() {
        assert!(is_agy_retry_notice("⚠ Model produced invalid output."));
        assert!(is_agy_retry_notice("\n⚠ Model produced invalid output.\n"));
        assert!(!is_agy_provisional_failure_notice(
            "\n⚠ Model produced invalid output.\n"
        ));
        assert!(is_agy_provisional_failure_notice(
            "\n⚠ agent executor error: upstream failed\n"
        ));
        assert!(is_agy_provisional_failure_notice(
            "failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found"
        ));
        assert!(is_agy_provisional_failure_notice(
            "\n⚠ failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found\n"
        ));
        assert!(is_agy_provisional_failure_notice(
            "⚠ failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found"
        ));
        assert!(!is_agy_provisional_failure_notice(
            "Normal text mentioning ⚠ warning"
        ));
        assert!(!is_agy_provisional_failure_notice(
            "\n⚠ first paragraph\n\nsecond paragraph\n"
        ));
        assert!(is_unknown_placeholder_model_error(
            "failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found"
        ));

        assert!(is_poisoned_session_error(
            "mediaresolve: request inline media budget exceeded",
            false
        ));
        assert!(!is_poisoned_session_error("Corrupted thought signature", false));
        assert!(is_poisoned_session_error("Corrupted thought signature", true));
        assert!(is_lost_session_error("Corrupted thought signature", None));
        assert!(is_lost_session_error("Failed to rebuild agent: timeout", None));
        assert!(is_lost_session_error(
            "failed to construct executor: plan model not specified",
            None
        ));
        assert!(is_lost_session_error(
            "unknown model key MODEL_PLACEHOLDER_M7",
            None
        ));
    }

    #[tokio::test]
    async fn antigravity_concurrent_prompt_steers_without_cancel_and_waits_for_last_turn_end() {
        let root = std::env::temp_dir().join(format!("offdesk-acp-steer-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        if std::process::Command::new("python3").arg("--version").output().is_err() {
            let _ = std::fs::remove_dir_all(&root);
            return;
        }
        let script = root.join("mock_steer_acp.py");
        let log_path = root.join("rpc.jsonl");
        std::fs::write(
            &script,
            r#"
import json, os, sys, threading, time

LOG = os.environ["MOCK_LOG"]
sid = "steer-session-1"
lock = threading.Lock()
in_flight = []
saw_second = threading.Event()

def send(obj):
    with lock:
        sys.stdout.write(json.dumps(obj) + "\n")
        sys.stdout.flush()

def log(entry):
    with open(LOG, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry) + "\n")

def handle_first(mid):
    # Wait up to 3s for the concurrent steer prompt to arrive before replying.
    saw_second.wait(timeout=3.0)
    send({
        "jsonrpc": "2.0",
        "method": "session/update",
        "params": {
            "sessionId": sid,
            "update": {
                "sessionUpdate": "agent_message_chunk",
                "content": {"type": "text", "text": "reply-1"},
            },
        },
    })
    send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})

def handle_second(mid):
    time.sleep(0.15)
    send({
        "jsonrpc": "2.0",
        "method": "session/update",
        "params": {
            "sessionId": sid,
            "update": {
                "sessionUpdate": "agent_message_chunk",
                "content": {"type": "text", "text": "reply-2"},
            },
        },
    })
    send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    mid = msg.get("id")
    method = msg.get("method")
    log({"method": method, "id": mid})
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
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": sid,
                "models": {
                    "currentModelId": "gemini-3.8-flash-high",
                    "availableModels": [{"modelId": "gemini-3.8-flash-high", "name": "Flash"}],
                },
            },
        })
    elif method == "session/prompt":
        in_flight.append(mid)
        if len(in_flight) == 1:
            threading.Thread(target=handle_first, args=(mid,), daemon=True).start()
        else:
            saw_second.set()
            threading.Thread(target=handle_second, args=(mid,), daemon=True).start()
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
        let env_vars = HashMap::from([(
            "MOCK_LOG".to_string(),
            log_path.to_string_lossy().into_owned(),
        )]);

        manager
            .start_session(
                "agy-steer".to_string(),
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

        manager.prompt("agy-steer", "first".to_string(), None, None).await;
        manager.prompt("agy-steer", "steer second".to_string(), None, None).await;

        let mut saw_turn_end = false;
        let msgs = collect_until(&mut rx, |m| {
            saw_turn_end |= is_turn_ended(m);
            saw_turn_end
                && matches!(
                    m,
                    MachineToHub::AgentSessionUpdate {
                        status: Some(AgentSessionStatus::Idle),
                        ..
                    }
                )
        })
        .await;

        let events = events_of(&msgs);
        let turn_ends = events
            .iter()
            .filter(|(_, ev)| matches!(ev, AgentEvent::TurnEnded { .. }))
            .count();
        assert_eq!(
            turn_ends, 1,
            "TurnEnded must only fire once the last concurrent prompt finishes: {events:?}"
        );
        let r1_pos = events
            .iter()
            .position(|(_, ev)| matches!(ev, AgentEvent::AgentMessageChunk { text } if text == "reply-1"));
        let r2_pos = events
            .iter()
            .position(|(_, ev)| matches!(ev, AgentEvent::AgentMessageChunk { text } if text == "reply-2"));
        let end_pos = events
            .iter()
            .position(|(_, ev)| matches!(ev, AgentEvent::TurnEnded { .. }));
        assert!(r1_pos.is_some() && r2_pos.is_some() && r2_pos < end_pos);

        let log = read_mock_log(&log_path);
        assert!(
            !log.iter()
                .any(|e| e.get("method").and_then(Value::as_str) == Some("session/cancel")),
            "concurrent promptSteers must NOT emit session/cancel: {log:?}"
        );

        manager.kill("agy-steer").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn antigravity_provisional_warning_notice_flushes_or_commits_and_filters_retry_notice() {
        let root = std::env::temp_dir().join(format!("offdesk-acp-notice-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        if std::process::Command::new("python3").arg("--version").output().is_err() {
            let _ = std::fs::remove_dir_all(&root);
            return;
        }
        let script = root.join("mock_notice_acp.py");
        std::fs::write(
            &script,
            r#"
import json, sys

sid = "notice-session-1"

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

def chunk(text):
    send({
        "jsonrpc": "2.0",
        "method": "session/update",
        "params": {
            "sessionId": sid,
            "update": {
                "sessionUpdate": "agent_message_chunk",
                "content": {"type": "text", "text": text},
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
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": sid,
                "models": {
                    "currentModelId": "m1",
                    "availableModels": [{"modelId": "m1", "name": "M1"}],
                },
            },
        })
    elif method == "session/prompt":
        text = msg["params"]["prompt"][0]["text"]
        if text == "recover":
            chunk("\n⚠ Model produced invalid output.\n")
            chunk("\n⚠ transient warning\n")
            chunk("recovered answer")
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
        elif text == "fatal":
            chunk("\n⚠ agent executor error: upstream returned 500\n")
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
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
                "agy-notice".to_string(),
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

        // Turn 1: RETRY_NOTICE filtered; provisional warning flushed on subsequent output.
        manager.prompt("agy-notice", "recover".to_string(), None, None).await;
        let msgs1 = collect_until(&mut rx, is_turn_ended).await;
        let evs1 = events_of(&msgs1);
        assert!(
            !evs1.iter().any(|(_, ev)| matches!(ev, AgentEvent::AgentMessageChunk { text } if text.contains("invalid output"))),
            "RETRY_NOTICE must be filtered: {evs1:?}"
        );
        assert!(
            evs1.iter().any(|(_, ev)| matches!(ev, AgentEvent::AgentMessageChunk { text } if text.contains("transient warning"))),
            "provisional warning must flush as normal text when subsequent output arrives: {evs1:?}"
        );
        assert!(evs1.iter().any(|(_, ev)| matches!(ev, AgentEvent::AgentMessageChunk { text } if text == "recovered answer")));
        assert!(!evs1.iter().any(|(_, ev)| matches!(ev, AgentEvent::Error { .. })));
        assert!(evs1.iter().any(|(_, ev)| matches!(ev, AgentEvent::TurnEnded { stop_reason } if stop_reason == "end_turn")));

        // Turn 2: trailing provisional warning commits as Error + TurnEnded("error").
        manager.prompt("agy-notice", "fatal".to_string(), None, None).await;
        let msgs2 = collect_until(&mut rx, is_turn_ended).await;
        let evs2 = events_of(&msgs2);
        assert!(
            !evs2.iter().any(|(_, ev)| matches!(ev, AgentEvent::AgentMessageChunk { .. })),
            "committed fatal notice must not leak as normal message chunk: {evs2:?}"
        );
        assert!(evs2.iter().any(|(_, ev)| matches!(
            ev,
            AgentEvent::Error { message } if message.contains("agent executor error: upstream returned 500")
        )));
        assert!(evs2.iter().any(|(_, ev)| matches!(
            ev,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "error"
        )));

        manager.kill("agy-notice").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn antigravity_poisoned_and_lost_session_recovery_and_transient_resume_retry() {
        let root = std::env::temp_dir().join(format!("offdesk-acp-recover-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        if std::process::Command::new("python3").arg("--version").output().is_err() {
            let _ = std::fs::remove_dir_all(&root);
            return;
        }
        let script = root.join("mock_recover_acp.py");
        let state_path = root.join("state.json");
        let log_path = root.join("rpc.jsonl");
        std::fs::write(
            &script,
            r#"
import json, os, sys

STATE = os.environ["MOCK_STATE"]
LOG = os.environ["MOCK_LOG"]
pid = os.getpid()

def load():
    if os.path.exists(STATE):
        with open(STATE, "r", encoding="utf-8") as fh:
            return json.load(fh)
    return {"counter": 0, "resume_attempts": 0}

def save(s):
    with open(STATE, "w", encoding="utf-8") as fh:
        json.dump(s, fh)

def log(e):
    e["pid"] = pid
    with open(LOG, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(e) + "\n")

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    mid = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}
    log({"method": method, "params": params})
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
        s = load()
        s["counter"] += 1
        sid = f"conv-{s['counter']}"
        save(s)
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": sid,
                "models": {
                    "currentModelId": "m1",
                    "availableModels": [{"modelId": "m1", "name": "M1"}],
                },
            },
        })
    elif method == "session/resume":
        s = load()
        s["resume_attempts"] += 1
        save(s)
        if s["resume_attempts"] == 1:
            # Transient error on first resume attempt: must retry without wiping resume id.
            send({
                "jsonrpc": "2.0",
                "id": mid,
                "error": {
                    "code": -32603,
                    "message": "temporary failure",
                    "data": {"errorName": "CatalogNotReady", "details": "catalog warming up"},
                },
            })
        else:
            send({
                "jsonrpc": "2.0",
                "id": mid,
                "result": {
                    "sessionId": params["sessionId"],
                    "models": {
                        "currentModelId": "m1",
                        "availableModels": [{"modelId": "m1", "name": "M1"}],
                    },
                },
            })
    elif method == "session/prompt":
        sid = params["sessionId"]
        text = params["prompt"][0]["text"]
        if text == "trigger-lost":
            send({
                "jsonrpc": "2.0",
                "id": mid,
                "error": {
                    "code": -32603,
                    "message": "Internal error",
                    "data": {"details": "Failed to rebuild agent: stale runtime"},
                },
            })
        elif text == "trigger-poison":
            send({
                "jsonrpc": "2.0",
                "id": mid,
                "error": {
                    "code": -32603,
                    "message": "agent executor error: mediaresolve: request inline media budget exceeded",
                },
            })
        else:
            send({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {
                    "sessionId": sid,
                    "update": {
                        "sessionUpdate": "agent_message_chunk",
                        "content": {"type": "text", "text": f"sid={sid} pid={pid} text={text}"},
                    },
                },
            })
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
"#,
        )
        .unwrap();

        let (tx, mut rx) = mpsc::channel(256);
        let overrides = HashMap::from([(
            "antigravity".to_string(),
            vec!["python3".to_string(), script.to_string_lossy().into_owned()],
        )]);
        let manager = AcpManager::new(overrides, tx)
            .with_antigravity_test_config(
                Duration::from_secs(60),
                crate::agy_acp_swarm::SwarmObserverConfig {
                    brain_dir: Some(root.join("brain")),
                    active_poll_interval: Duration::from_millis(50),
                    idle_poll_interval: Duration::from_millis(100),
                },
            )
            .with_test_timeouts(
                None,
                None,
                None,
                None,
                Some(Duration::from_millis(80)),
            );
        let env_vars = HashMap::from([
            ("MOCK_STATE".to_string(), state_path.to_string_lossy().into_owned()),
            ("MOCK_LOG".to_string(), log_path.to_string_lossy().into_owned()),
        ]);

        manager
            .start_session(
                "agy-recover".to_string(),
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

        // 1. Trigger lost/rebuildable error -> recycles child keeping `conv-1`.
        manager.prompt("agy-recover", "trigger-lost".to_string(), None, None).await;
        let lost_msgs = collect_until(&mut rx, is_turn_ended).await;
        assert!(events_of(&lost_msgs).iter().any(|(_, ev)| matches!(
            ev,
            AgentEvent::Error { message } if message.contains("Failed to rebuild agent")
        )));

        // 2. Next prompt respawns, hits transient CatalogNotReady once, retries resume, and keeps `conv-1`!
        manager.prompt("agy-recover", "after-lost".to_string(), None, None).await;
        let resumed_msgs = collect_until(&mut rx, is_turn_ended).await;
        let resumed_reply = events_of(&resumed_msgs)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => Some(text.clone()),
                _ => None,
            })
            .expect("resumed reply");
        assert!(
            resumed_reply.contains("sid=conv-1") && resumed_reply.contains("text=after-lost"),
            "lost session + transient resume retry must preserve conv-1: {resumed_reply}"
        );

        // 3. Trigger poisoned media budget error -> clears session id and recycles child.
        manager.prompt("agy-recover", "trigger-poison".to_string(), None, None).await;
        let poison_msgs = collect_until(&mut rx, is_turn_ended).await;
        assert!(events_of(&poison_msgs).iter().any(|(_, ev)| matches!(
            ev,
            AgentEvent::Error { message } if message.contains("media budget exceeded")
        )));

        // 4. Next prompt starts a brand-new conversation (`conv-2`) via `session/new`.
        manager.prompt("agy-recover", "after-poison".to_string(), None, None).await;
        let fresh_msgs = collect_until(&mut rx, is_turn_ended).await;
        let fresh_reply = events_of(&fresh_msgs)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => Some(text.clone()),
                _ => None,
            })
            .expect("fresh reply");
        assert!(
            fresh_reply.contains("sid=conv-2") && fresh_reply.contains("text=after-poison"),
            "poisoned session must start fresh conv-2: {fresh_reply}"
        );

        let log = read_mock_log(&log_path);
        let resume_calls = log
            .iter()
            .filter(|e| e.get("method").and_then(Value::as_str) == Some("session/resume"))
            .count();
        assert_eq!(resume_calls, 2, "expected 1 transient failure + 1 retry resume");

        manager.kill("agy-recover").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn interaction_permission_never_auto_approves_and_logout_is_blocked() {
        let root = std::env::temp_dir().join(format!("offdesk-acp-guard-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        if std::process::Command::new("python3").arg("--version").output().is_err() {
            let _ = std::fs::remove_dir_all(&root);
            return;
        }
        let script = root.join("mock_guard_acp.py");
        let log_path = root.join("rpc.jsonl");
        std::fs::write(
            &script,
            r#"
import json, os, sys

LOG = os.environ["MOCK_LOG"]
sid = "guard-session-1"

def log(e):
    with open(LOG, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(e) + "\n")

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    mid = msg.get("id")
    method = msg.get("method")
    if method is None:
        # Response to our server->client request_permission.
        log({"reply_to": mid, "result": msg.get("result")})
        if mid == "perm-interaction-1":
            send({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {
                    "sessionId": sid,
                    "update": {
                        "sessionUpdate": "agent_message_chunk",
                        "content": {"type": "text", "text": "answered:" + msg["result"]["outcome"]["optionId"]},
                    },
                },
            })
            send({"jsonrpc": "2.0", "id": pending_prompt_id, "result": {"stopReason": "end_turn"}})
        continue
    log({"method": method, "params": msg.get("params")})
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
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": sid,
                "models": {
                    "currentModelId": "m1",
                    "availableModels": [{"modelId": "m1", "name": "M1"}],
                },
            },
        })
    elif method == "session/prompt":
        pending_prompt_id = mid
        # First send a normal permission (should auto-approve), then an interaction_ question (must NOT auto-approve).
        send({
            "jsonrpc": "2.0",
            "id": "perm-normal-1",
            "method": "session/request_permission",
            "params": {
                "sessionId": sid,
                "toolCall": {"toolCallId": "tool_exec_1", "title": "Run command"},
                "options": [{"optionId": "allow-once", "name": "Allow once", "kind": "allow_once"}],
            },
        })
        send({
            "jsonrpc": "2.0",
            "id": "perm-interaction-1",
            "method": "session/request_permission",
            "params": {
                "sessionId": sid,
                "toolCall": {"toolCallId": "interaction_ask_1", "title": "Choose deployment target"},
                "options": [
                    {"optionId": "opt-staging", "name": "Staging", "kind": "allow_once"},
                    {"optionId": "opt-prod", "name": "Production", "kind": "allow_once"},
                ],
            },
        })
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
        let env_vars = HashMap::from([(
            "MOCK_LOG".to_string(),
            log_path.to_string_lossy().into_owned(),
        )]);

        manager
            .start_session(
                "agy-guard".to_string(),
                AgentKind::Antigravity,
                root.to_string_lossy().into_owned(),
                true, // auto_run = true!
                None,
                None,
                0,
                env_vars,
                None,
                None,
            )
            .await;
        collect_until(&mut rx, session_ready).await;

        // 1. Bare /logout is blocked locally without hitting the child process.
        manager.prompt("agy-guard", "/logout".to_string(), None, None).await;
        let logout_msgs = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;
        assert!(events_of(&logout_msgs).iter().any(|(_, ev)| matches!(
            ev,
            AgentEvent::Error { message } if message.contains("/logout is disabled")
        )));
        assert!(events_of(&logout_msgs).iter().any(|(_, ev)| matches!(
            ev,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "error"
        )));

        // 2. Prompt triggers both a normal permission (auto-approved) and an interaction_ question (must park!).
        manager.prompt("agy-guard", "ask me".to_string(), None, None).await;
        let q_msgs = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Asked),
                    ..
                }
            )
        })
        .await;
        let req_id = events_of(&q_msgs)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::Question { request_id, prompt, .. } => {
                    assert_eq!(prompt, "Choose deployment target");
                    Some(request_id.clone())
                }
                _ => None,
            })
            .expect("interaction_ permission must surface a Question even when auto_run=true");
        assert_eq!(req_id, "perm-interaction-1");

        // Resolve the question and finish the turn.
        manager
            .answer("agy-guard", req_id, Some("opt-staging".to_string()), None)
            .await;
        let done_msgs = collect_until(&mut rx, is_turn_ended).await;
        assert!(events_of(&done_msgs).iter().any(|(_, ev)| matches!(
            ev,
            AgentEvent::AgentMessageChunk { text } if text == "answered:opt-staging"
        )));

        let log = read_mock_log(&log_path);
        assert!(
            !log.iter().any(|e| e.get("method").and_then(Value::as_str) == Some("session/prompt")
                && e.pointer("/params/prompt/0/text").and_then(Value::as_str) == Some("/logout")),
            "/logout must never be sent to child process"
        );

        manager.kill("agy-guard").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn cancel_watchdog_and_set_model_timeout_and_stop_grace_and_child_uuid_isolation() {
        let root = std::env::temp_dir().join(format!("offdesk-acp-watchdogs-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        if std::process::Command::new("python3").arg("--version").output().is_err() {
            let _ = std::fs::remove_dir_all(&root);
            return;
        }
        let script = root.join("mock_watchdog_acp.py");
        let state_path = root.join("state.json");
        std::fs::write(
            &script,
            r#"
import json, os, sys, threading, time

STATE = os.environ["MOCK_STATE"]
pid = os.getpid()
sid = "11111111-2222-3333-4444-555555555555"
child_uuid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"

def load():
    if os.path.exists(STATE):
        with open(STATE, "r", encoding="utf-8") as fh:
            return json.load(fh)
    return {"new_calls": 0}

def save(s):
    with open(STATE, "w", encoding="utf-8") as fh:
        json.dump(s, fh)

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

def emit_child_tool_update():
    time.sleep(0.08)
    send({
        "jsonrpc": "2.0",
        "method": "session/update",
        "params": {
            "sessionId": sid,
            "update": {
                "sessionUpdate": "tool_call",
                "toolCallId": f"{child_uuid}:sub_call_1",
                "title": "child tool",
                "status": "in_progress",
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
    params = msg.get("params") or {}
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
        s = load()
        s["new_calls"] += 1
        save(s)
        if s["new_calls"] == 1:
            # First session/new returns only placeholder model -> stripped to empty catalog -> retries once!
            send({
                "jsonrpc": "2.0",
                "id": mid,
                "result": {
                    "sessionId": sid,
                    "models": {
                        "currentModelId": "MODEL_PLACEHOLDER_M1",
                        "availableModels": [{"modelId": "MODEL_PLACEHOLDER_M1", "name": "Placeholder"}],
                    },
                },
            })
        else:
            send({
                "jsonrpc": "2.0",
                "id": mid,
                "result": {
                    "sessionId": sid,
                    "models": {
                        "currentModelId": "m1",
                        "availableModels": [
                            {"modelId": "m1", "name": "M1"},
                            {"modelId": "m2", "name": "M2"},
                        ],
                    },
                },
            })
            threading.Thread(target=emit_child_tool_update, daemon=True).start()
    elif method == "session/resume":
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": params["sessionId"],
                "models": {
                    "currentModelId": "m1",
                    "availableModels": [{"modelId": "m1", "name": "M1"}],
                },
            },
        })
    elif method == "session/set_model":
        # Deliberately hang on set_model("m2") to trigger SetModelTimeout!
        if params.get("modelId") == "m2":
            continue
        send({"jsonrpc": "2.0", "id": mid, "result": {}})
    elif method == "session/prompt":
        text = params["prompt"][0]["text"]
        if text == "hang-on-cancel":
            # Never answer session/prompt so CancelTimeout recycles the child.
            continue
        send({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": sid,
                "update": {
                    "sessionUpdate": "agent_message_chunk",
                    "content": {"type": "text", "text": f"pid={pid} ok={text}"},
                },
            },
        })
        send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
    elif method == "session/cancel":
        # Ignore cancel to test CancelTimeout watchdog.
        continue
"#,
        )
        .unwrap();

        let (tx, mut rx) = mpsc::channel(256);
        let overrides = HashMap::from([(
            "antigravity".to_string(),
            vec!["python3".to_string(), script.to_string_lossy().into_owned()],
        )]);
        let manager = AcpManager::new(overrides, tx)
            .with_antigravity_test_config(
                Duration::from_secs(60),
                crate::agy_acp_swarm::SwarmObserverConfig {
                    brain_dir: Some(root.join("brain")),
                    active_poll_interval: Duration::from_millis(50),
                    idle_poll_interval: Duration::from_millis(100),
                },
            )
            .with_test_timeouts(
                Some(Duration::from_millis(120)),
                Some(Duration::from_millis(150)),
                Some(Duration::from_millis(200)),
                Some(Duration::from_millis(300)),
                None,
            );
        let env_vars = HashMap::from([(
            "MOCK_STATE".to_string(),
            state_path.to_string_lossy().into_owned(),
        )]);

        // Request hung model "m2" at create time and race a prompt in:
        // 1) Empty catalog retry fires once and receives real models.
        // 2) SetModelTimeout fires after 120ms and unblocks the queued prompt!
        manager
            .start_session(
                "agy-wd".to_string(),
                AgentKind::Antigravity,
                root.to_string_lossy().into_owned(),
                true,
                None,
                Some("m2".to_string()),
                0,
                env_vars,
                None,
                None,
            )
            .await;
        manager.prompt("agy-wd", "after-model-timeout".to_string(), None, None).await;

        let mut saw_end = false;
        let msgs1 = collect_until(&mut rx, |m| {
            saw_end |= is_turn_ended(m);
            saw_end
                && matches!(
                    m,
                    MachineToHub::AgentSessionUpdate {
                        status: Some(AgentSessionStatus::Idle),
                        ..
                    }
                )
        })
        .await;
        assert!(events_of(&msgs1).iter().any(|(_, ev)| matches!(
            ev,
            AgentEvent::Error { message } if message.contains("switch timed out")
        )));
        let reply1 = events_of(&msgs1)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => Some(text.clone()),
                _ => None,
            })
            .expect("queued prompt must flush after SetModelTimeout");
        assert!(reply1.contains("ok=after-model-timeout"));
        let pid1 = reply1.split_whitespace().next().unwrap().to_string();

        // Wait briefly for child UUID tool_call update; verify root status did NOT flip to Working!
        tokio::time::sleep(Duration::from_millis(150)).await;
        while let Ok(msg) = rx.try_recv() {
            assert!(
                !matches!(
                    msg,
                    MachineToHub::AgentSessionUpdate {
                        status: Some(AgentSessionStatus::Working),
                        ..
                    }
                ),
                "child UUID tool_call must NOT flip root session to Working: {msg:?}"
            );
        }

        // Send a prompt that hangs even after Cancel -> CancelTimeout force-recycles child keeping sessionId!
        manager.prompt("agy-wd", "hang-on-cancel".to_string(), None, None).await;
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
        manager.cancel("agy-wd").await;
        let mut saw_cancel_end = false;
        let cancel_msgs = collect_until(&mut rx, |m| {
            saw_cancel_end |= is_turn_ended(m);
            saw_cancel_end
                && matches!(
                    m,
                    MachineToHub::AgentSessionUpdate {
                        status: Some(AgentSessionStatus::Idle),
                        ..
                    }
                )
        })
        .await;
        assert!(events_of(&cancel_msgs).iter().any(|(_, ev)| matches!(
            ev,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "cancelled"
        )));

        // Next prompt transparently respawns a new PID and resumes cleanly!
        manager.prompt("agy-wd", "resumed-ok".to_string(), None, None).await;
        let msgs2 = collect_until(&mut rx, is_turn_ended).await;
        let reply2 = events_of(&msgs2)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => Some(text.clone()),
                _ => None,
            })
            .expect("resumed reply after cancel watchdog");
        let pid2 = reply2.split_whitespace().next().unwrap().to_string();
        assert_ne!(pid1, pid2, "cancel watchdog must recycle the hung child");
        assert!(reply2.contains("ok=resumed-ok"));

        manager.kill("agy-wd").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn eof_includes_stderr_tail_diagnostics() {
        let root = std::env::temp_dir().join(format!("offdesk-acp-stderr-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        if std::process::Command::new("python3").arg("--version").output().is_err() {
            let _ = std::fs::remove_dir_all(&root);
            return;
        }
        let script = root.join("mock_crash_stderr.py");
        std::fs::write(
            &script,
            r#"
import sys, time
sys.stderr.write("fatal: diagnostic tail marker 42\n")
sys.stderr.flush()
time.sleep(0.05)
sys.exit(2)
"#,
        )
        .unwrap();

        let (tx, mut rx) = mpsc::channel(64);
        let overrides = HashMap::from([(
            "kimi".to_string(),
            vec!["python3".to_string(), script.to_string_lossy().into_owned()],
        )]);
        let manager = AcpManager::new(overrides, tx);
        manager
            .start_session(
                "s-stderr".to_string(),
                AgentKind::Kimi,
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

        let msgs = collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
        assert!(
            msgs.iter().any(|m| matches!(
                m,
                MachineToHub::AgentSessionExited { reason, .. }
                if reason.contains("diagnostic tail marker 42")
            )),
            "EOF reason must include rolling stderr tail: {msgs:?}"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn antigravity_mid_session_auth_retry_and_corrupted_thought_signature_recovery() {
        let root = std::env::temp_dir().join(format!("offdesk-acp-auth-sig-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        if std::process::Command::new("python3").arg("--version").output().is_err() {
            let _ = std::fs::remove_dir_all(&root);
            return;
        }
        let script = root.join("mock_auth_sig_acp.py");
        let state_path = root.join("state.json");
        let log_path = root.join("rpc.jsonl");
        std::fs::write(
            &script,
            r#"
import json, os, sys

STATE = os.environ["MOCK_STATE"]
LOG = os.environ["MOCK_LOG"]
pid = os.getpid()
reauthed = False

def load():
    if os.path.exists(STATE):
        with open(STATE, "r", encoding="utf-8") as fh:
            return json.load(fh)
    return {"counter": 0}

def save(s):
    with open(STATE, "w", encoding="utf-8") as fh:
        json.dump(s, fh)

def log(e):
    e["pid"] = pid
    with open(LOG, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(e) + "\n")

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    mid = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}
    log({"method": method, "params": params})
    if method == "initialize":
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "protocolVersion": 1,
                "agentCapabilities": {"loadSession": False, "sessionCapabilities": {"resume": {}}},
                "authMethods": [{"id": "oauth-personal", "name": "Google"}],
            },
        })
    elif method == "authenticate":
        reauthed = True
        send({"jsonrpc": "2.0", "id": mid, "result": {}})
    elif method == "session/new":
        s = load()
        s["counter"] += 1
        sid = f"sig-conv-{s['counter']}"
        save(s)
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": sid,
                "models": {
                    "currentModelId": "m1",
                    "availableModels": [{"modelId": "m1", "name": "M1"}],
                },
            },
        })
    elif method == "session/resume":
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": params["sessionId"],
                "models": {
                    "currentModelId": "m1",
                    "availableModels": [{"modelId": "m1", "name": "M1"}],
                },
            },
        })
    elif method == "session/prompt":
        sid = params["sessionId"]
        text = params["prompt"][0]["text"]
        if text == "need-mid-auth" and not reauthed:
            send({
                "jsonrpc": "2.0",
                "id": mid,
                "error": {"code": -32000, "message": "Authentication required"},
            })
        elif text == "corrupt-sig":
            send({
                "jsonrpc": "2.0",
                "id": mid,
                "error": {
                    "code": -32603,
                    "message": "INVALID_ARGUMENT (code 400): Corrupted thought signature",
                },
            })
        else:
            send({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {
                    "sessionId": sid,
                    "update": {
                        "sessionUpdate": "agent_message_chunk",
                        "content": {"type": "text", "text": f"sid={sid} reauthed={reauthed} text={text}"},
                    },
                },
            })
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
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
        let env_vars = HashMap::from([
            ("MOCK_STATE".to_string(), state_path.to_string_lossy().into_owned()),
            ("MOCK_LOG".to_string(), log_path.to_string_lossy().into_owned()),
        ]);

        manager
            .start_session(
                "agy-auth-sig".to_string(),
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

        // 1. Mid-session -32000 triggers authenticate and transparently replays prompt.
        manager.prompt("agy-auth-sig", "need-mid-auth".to_string(), None, None).await;
        let auth_msgs = collect_until(&mut rx, is_turn_ended).await;
        assert!(
            events_of(&auth_msgs).iter().any(|(_, ev)| matches!(
                ev,
                AgentEvent::AgentMessageChunk { text }
                if text.contains("sid=sig-conv-1") && text.contains("reauthed=True")
            )),
            "mid-session -32000 must authenticate and replay prompt: {auth_msgs:?}"
        );

        // 2. First Corrupted thought signature on fresh session recycles & KEEPS sig-conv-1 for resume.
        manager.prompt("agy-auth-sig", "corrupt-sig".to_string(), None, None).await;
        collect_until(&mut rx, is_turn_ended).await;

        // 3. Second prompt resumes sig-conv-1 (was_resumed_session=true) and hits Corrupted thought signature again -> poisoned!
        manager.prompt("agy-auth-sig", "corrupt-sig".to_string(), None, None).await;
        collect_until(&mut rx, is_turn_ended).await;

        // 4. Third prompt must start a fresh session (sig-conv-2)!
        manager.prompt("agy-auth-sig", "after-poison-sig".to_string(), None, None).await;
        let fresh_msgs = collect_until(&mut rx, is_turn_ended).await;
        assert!(
            events_of(&fresh_msgs).iter().any(|(_, ev)| matches!(
                ev,
                AgentEvent::AgentMessageChunk { text }
                if text.contains("sid=sig-conv-2") && text.contains("text=after-poison-sig")
            )),
            "resumed Corrupted thought signature must poison and start fresh sig-conv-2: {fresh_msgs:?}"
        );

        manager.kill("agy-auth-sig").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn cancel_during_reopening_and_stop_grace_and_in_turn_bg_call_protection() {
        let root = std::env::temp_dir().join(format!("offdesk-acp-reopen-cancel-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        if std::process::Command::new("python3").arg("--version").output().is_err() {
            let _ = std::fs::remove_dir_all(&root);
            return;
        }
        let script = root.join("mock_reopen_cancel.py");
        let state_path = root.join("state.json");
        let log_path = root.join("rpc.jsonl");
        std::fs::write(
            &script,
            r#"
import json, os, sys, threading, time

STATE = os.environ["MOCK_STATE"]
LOG = os.environ["MOCK_LOG"]
pid = os.getpid()
sid = "reopen-conv-1"

def load():
    if os.path.exists(STATE):
        with open(STATE, "r", encoding="utf-8") as fh:
            return json.load(fh)
    return {"resumes": 0}

def save(s):
    with open(STATE, "w", encoding="utf-8") as fh:
        json.dump(s, fh)

def log(e):
    e["pid"] = pid
    with open(LOG, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(e) + "\n")

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

def emit_trailing_autonomous():
    time.sleep(0.05)
    send({
        "jsonrpc": "2.0",
        "method": "session/update",
        "params": {
            "sessionId": sid,
            "update": {
                "sessionUpdate": "agent_message_chunk",
                "content": {"type": "text", "text": "trailing-after-cancel"},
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
    params = msg.get("params") or {}
    log({"method": method, "params": params})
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
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": sid,
                "models": {
                    "currentModelId": "m1",
                    "availableModels": [{"modelId": "m1", "name": "M1"}],
                },
            },
        })
    elif method == "session/resume":
        s = load()
        s["resumes"] += 1
        save(s)
        # Slow resume so Cancel arrives while actor is `reopening == true`.
        time.sleep(0.25)
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": sid,
                "models": {
                    "currentModelId": "m1",
                    "availableModels": [{"modelId": "m1", "name": "M1"}],
                },
            },
        })
    elif method == "session/prompt":
        text = params["prompt"][0]["text"]
        if text == "sync-exec":
            send({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {
                    "sessionId": sid,
                    "update": {
                        "sessionUpdate": "tool_call",
                        "toolCallId": "exec-sync-1",
                        "title": "run_command: echo hi",
                        "kind": "execute",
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
                        "sessionUpdate": "tool_call_update",
                        "toolCallId": "exec-sync-1",
                        "status": "completed",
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
                        "content": {"type": "text", "text": f"pid={pid} sync-ok"},
                    },
                },
            })
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
        elif text == "start-bg-exec":
            send({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {
                    "sessionId": sid,
                    "update": {
                        "sessionUpdate": "tool_call",
                        "toolCallId": "exec-bg-1",
                        "title": "run_command",
                        "kind": "execute",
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
                        "content": {"type": "text", "text": f"pid={pid} bg-started"},
                    },
                },
            })
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
        elif text == "finish-bg-exec":
            send({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {
                    "sessionId": sid,
                    "update": {
                        "sessionUpdate": "tool_call_update",
                        "toolCallId": "exec-bg-1",
                        "status": "completed",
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
                        "content": {"type": "text", "text": f"pid={pid} bg-finished"},
                    },
                },
            })
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
        elif text == "cancellable-turn":
            # Wait for session/cancel and emit a trailing autonomous update right after.
            pending_cancel_id = mid
        else:
            send({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {
                    "sessionId": sid,
                    "update": {
                        "sessionUpdate": "agent_message_chunk",
                        "content": {"type": "text", "text": f"pid={pid} echo={text}"},
                    },
                },
            })
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
    elif method == "session/cancel":
        send({"jsonrpc": "2.0", "id": pending_cancel_id, "result": {"stopReason": "cancelled"}})
        threading.Thread(target=emit_trailing_autonomous, daemon=True).start()
"#,
        )
        .unwrap();

        let (tx, mut rx) = mpsc::channel(256);
        let overrides = HashMap::from([(
            "antigravity".to_string(),
            vec!["python3".to_string(), script.to_string_lossy().into_owned()],
        )]);
        let manager = AcpManager::new(overrides, tx)
            .with_antigravity_test_config(
                Duration::from_millis(80),
                crate::agy_acp_swarm::SwarmObserverConfig {
                    brain_dir: Some(root.join("brain")),
                    active_poll_interval: Duration::from_millis(50),
                    idle_poll_interval: Duration::from_millis(100),
                },
            )
            .with_test_timeouts(
                None,
                None,
                Some(Duration::from_millis(200)),
                Some(Duration::from_millis(400)),
                None,
            );
        let env_vars = HashMap::from([
            ("MOCK_STATE".to_string(), state_path.to_string_lossy().into_owned()),
            ("MOCK_LOG".to_string(), log_path.to_string_lossy().into_owned()),
        ]);

        manager
            .start_session(
                "agy-reopen-cancel".to_string(),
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

        // 0. A normal synchronous `run_command` that starts and completes within the turn
        //    must NOT emit bogus BackgroundWork UI cards (it is already shown in the tool group & seat).
        manager.prompt("agy-reopen-cancel", "sync-exec".to_string(), None, None).await;
        let msgs0 = collect_until(&mut rx, is_turn_ended).await;
        assert!(
            !events_of(&msgs0)
                .iter()
                .any(|(_, ev)| matches!(ev, AgentEvent::BackgroundWork { items } if !items.is_empty())),
            "synchronous in-turn run_command must not emit non-empty BackgroundWork: {msgs0:?}"
        );

        // 1. Start an unclosed background `execute` tool call; sleep past 80ms idle timeout -> MUST stay on same PID!
        manager.prompt("agy-reopen-cancel", "start-bg-exec".to_string(), None, None).await;
        let msgs1 = collect_until(&mut rx, is_turn_ended).await;
        assert!(
            events_of(&msgs1).iter().any(|(_, ev)| matches!(
                ev,
                AgentEvent::BackgroundWork { items }
                    if items.iter().any(|i| i.id == "exec-bg-1" && i.kind == "task")
            )),
            "in_turn_background_calls start must emit BackgroundWork: {msgs1:?}"
        );
        let pid1 = events_of(&msgs1)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => {
                    Some(text.split_whitespace().next().unwrap().to_string())
                }
                _ => None,
            })
            .expect("pid1");

        tokio::time::sleep(Duration::from_millis(200)).await;
        manager.prompt("agy-reopen-cancel", "finish-bg-exec".to_string(), None, None).await;
        let msgs2 = collect_until(&mut rx, is_turn_ended).await;
        assert!(
            events_of(&msgs2).iter().any(|(_, ev)| matches!(
                ev,
                AgentEvent::BackgroundWork { items } if items.is_empty()
            )),
            "completing last in_turn_background_calls item must emit empty BackgroundWork: {msgs2:?}"
        );
        let pid2 = events_of(&msgs2)
            .into_iter()
            .find_map(|(_, ev)| match ev {
                AgentEvent::AgentMessageChunk { text } => {
                    Some(text.split_whitespace().next().unwrap().to_string())
                }
                _ => None,
            })
            .expect("pid2");
        assert_eq!(pid1, pid2, "in_turn_background_calls must block idle auto-release");

        // 2. Test STOP_GRACE: cancel an active turn; trailing autonomous update must NOT bounce to Working!
        manager.prompt("agy-reopen-cancel", "cancellable-turn".to_string(), None, None).await;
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
        manager.cancel("agy-reopen-cancel").await;
        let mut saw_cancel = false;
        collect_until(&mut rx, |m| {
            saw_cancel |= is_turn_ended(m);
            saw_cancel
                && matches!(
                    m,
                    MachineToHub::AgentSessionUpdate {
                        status: Some(AgentSessionStatus::Idle),
                        ..
                    }
                )
        })
        .await;
        // Wait for the trailing autonomous chunk (arrives at +50ms, inside 400ms STOP_GRACE).
        let trailing_msgs = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { text },
                    ..
                } if text == "trailing-after-cancel"
            )
        })
        .await;
        assert!(
            !statuses_of(&trailing_msgs).contains(&AgentSessionStatus::Working),
            "trailing autonomous update during STOP_GRACE must NOT bounce to Working: {trailing_msgs:?}"
        );

        // 3. Let child #1 idle-release, then prompt + Cancel immediately during reopening!
        tokio::time::sleep(Duration::from_millis(180)).await;
        manager
            .prompt("agy-reopen-cancel", "should-be-pruned".to_string(), None, None)
            .await;
        tokio::time::sleep(Duration::from_millis(40)).await;
        manager.cancel("agy-reopen-cancel").await;

        let mut saw_reopen_cancel = false;
        let reopen_cancel_msgs = collect_until(&mut rx, |m| {
            saw_reopen_cancel |= is_turn_ended(m);
            saw_reopen_cancel
                && matches!(
                    m,
                    MachineToHub::AgentSessionUpdate {
                        status: Some(AgentSessionStatus::Idle),
                        ..
                    }
                )
        })
        .await;
        assert!(events_of(&reopen_cancel_msgs).iter().any(|(_, ev)| matches!(
            ev,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "cancelled"
        )));

        // Wait past the 250ms resume completion and verify the pruned prompt was NEVER sent!
        tokio::time::sleep(Duration::from_millis(320)).await;
        let log = read_mock_log(&log_path);
        assert!(
            !log.iter().any(|e| e.get("method").and_then(Value::as_str) == Some("session/prompt")
                && e.pointer("/params/prompt/0/text").and_then(Value::as_str)
                    == Some("should-be-pruned")),
            "Cancel during reopening must prune queued prompts: {log:?}"
        );

        manager.kill("agy-reopen-cancel").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn cancel_resolves_idle_parked_question_and_recycle_resolves_orphan_question() {
        let root = std::env::temp_dir().join(format!("offdesk-acp-qcancel-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        if std::process::Command::new("python3").arg("--version").output().is_err() {
            let _ = std::fs::remove_dir_all(&root);
            return;
        }
        let script = root.join("mock_qcancel_acp.py");
        std::fs::write(
            &script,
            r#"
import json, sys, threading, time

sid = "qcancel-conv-1"

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

def emit_unsolicited_question():
    time.sleep(0.05)
    send({
        "jsonrpc": "2.0",
        "id": "q-idle-1",
        "method": "session/request_permission",
        "params": {
            "sessionId": sid,
            "toolCall": {"toolCallId": "interaction_idle_1", "title": "Approve idle check?"},
            "options": [{"optionId": "yes", "name": "Yes", "kind": "allow_once"}],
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
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": sid,
                "models": {
                    "currentModelId": "m1",
                    "availableModels": [{"modelId": "m1", "name": "M1"}],
                },
            },
        })
        threading.Thread(target=emit_unsolicited_question, daemon=True).start()
    elif method == "session/prompt":
        # Park a question and then fail with lost-session error so recycle_child clears it.
        send({
            "jsonrpc": "2.0",
            "id": "q-recycle-1",
            "method": "session/request_permission",
            "params": {
                "sessionId": sid,
                "toolCall": {"toolCallId": "interaction_rec_1", "title": "Pending before loss"},
                "options": [{"optionId": "yes", "name": "Yes", "kind": "allow_once"}],
            },
        })
        time.sleep(0.05)
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "error": {
                "code": -32603,
                "message": "Internal error",
                "data": {"details": "Failed to rebuild agent: lost"},
            },
        })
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
                "agy-qcancel".to_string(),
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

        // Wait for the unsolicited idle question (`Asked` with no pending prompt and !autonomous_working).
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

        // Cancel must emit QuestionResolved("q-idle-1") AND transition status back to Idle!
        manager.cancel("agy-qcancel").await;
        let cancel_msgs = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    ..
                }
            )
        })
        .await;
        assert!(events_of(&cancel_msgs).iter().any(|(_, ev)| matches!(
            ev,
            AgentEvent::QuestionResolved { request_id } if request_id == "q-idle-1"
        )));

        // Trigger a prompt that parks a question and immediately hits lost-session recycle_child ->
        // recycle_child must emit QuestionResolved("q-recycle-1") so no orphan card remains!
        manager.prompt("agy-qcancel", "lose-with-question".to_string(), None, None).await;
        let rec_msgs = collect_until(&mut rx, is_turn_ended).await;
        assert!(
            events_of(&rec_msgs).iter().any(|(_, ev)| matches!(
                ev,
                AgentEvent::QuestionResolved { request_id } if request_id == "q-recycle-1"
            )),
            "recycle_child must emit QuestionResolved for parked questions: {rec_msgs:?}"
        );

        manager.kill("agy-qcancel").await;
        collect_until(&mut rx, |m| matches!(m, MachineToHub::AgentSessionExited { .. })).await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn agent_daemon_detach_recover_replays_turn_and_answers_pending_permission() {
        let root = std::env::temp_dir().join(format!(
            "offdesk-wave4-e2e-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();

        let paths = crate::agent_transport::AgentDaemonPaths {
            socket_path: root.join("agent-daemon.sock"),
            lock_path: root.join("agent-daemon.lock"),
            spool_dir: root.join("agent-spools"),
        };
        let daemon_paths = paths.clone();
        let daemon_task = tokio::spawn(async move {
            let _ = crate::agent_daemon::run_agent_daemon_with_paths(daemon_paths).await;
        });

        let client = crate::agent_transport::AgentDaemonClient::with_paths(paths);
        let mut ready = false;
        for _ in 0..100 {
            if client.ping().await.is_ok() {
                ready = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(ready, "isolated agent-daemon did not become ready");

        let trigger = root.join("continue_after_detach");
        let script = root.join("mock-acp-e2e.py");
        std::fs::write(
            &script,
            format!(
                r#"import json, os, sys, time

trigger = {trigger:?}
sid = "acp-e2e-1"

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

pending_prompt_id = None

for raw in sys.stdin:
    raw = raw.strip()
    if not raw:
        continue
    msg = json.loads(raw)
    mid = msg.get("id")
    method = msg.get("method")
    if method == "initialize":
        send({{
            "jsonrpc": "2.0",
            "id": mid,
            "result": {{
                "protocolVersion": 1,
                "agentCapabilities": {{"loadSession": False}},
            }},
        }})
    elif method == "session/new":
        send({{
            "jsonrpc": "2.0",
            "id": mid,
            "result": {{
                "sessionId": sid,
                "models": {{
                    "currentModelId": "m1",
                    "availableModels": [{{"modelId": "m1", "name": "M1"}}],
                }},
            }},
        }})
    elif method == "session/prompt":
        pending_prompt_id = mid
        send({{
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {{
                "sessionId": sid,
                "update": {{
                    "sessionUpdate": "agent_message_chunk",
                    "content": {{"type": "text", "text": "part-1-before-detach "}},
                }},
            }},
        }})
        deadline = time.time() + 10.0
        while not os.path.exists(trigger) and time.time() < deadline:
            time.sleep(0.02)
        send({{
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {{
                "sessionId": sid,
                "update": {{
                    "sessionUpdate": "agent_message_chunk",
                    "content": {{"type": "text", "text": "part-2-while-detached "}},
                }},
            }},
        }})
        send({{
            "jsonrpc": "2.0",
            "id": "perm-e2e-1",
            "method": "session/request_permission",
            "params": {{
                "sessionId": sid,
                "toolCall": {{"toolCallId": "tc-1", "title": "Approve deploy step"}},
                "options": [
                    {{"optionId": "allow-once", "name": "Allow", "kind": "allow_once"}},
                    {{"optionId": "deny", "name": "Deny", "kind": "reject_once"}},
                ],
            }},
        }})
    elif mid == "perm-e2e-1" and "result" in msg:
        outcome = msg["result"].get("outcome", {{}})
        if outcome.get("optionId") == "allow-once":
            send({{
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {{
                    "sessionId": sid,
                    "update": {{
                        "sessionUpdate": "agent_message_chunk",
                        "content": {{"type": "text", "text": "part-3-after-permission"}},
                    }},
                }},
            }})
        send({{
            "jsonrpc": "2.0",
            "id": pending_prompt_id,
            "result": {{"stopReason": "end_turn"}},
        }})
"#,
                trigger = trigger.to_string_lossy()
            ),
        )
        .unwrap();

        let overrides = HashMap::from([(
            "kimi".to_string(),
            vec!["python3".to_string(), script.to_string_lossy().into_owned()],
        )]);

        // 1. First AcpManager starts the session through agent-daemon and begins a prompt.
        let mgr1 = AcpManager::new_persistent_with_daemon(overrides.clone(), Some(client.clone()));
        let (hub_tx1, mut hub_rx1) = mpsc::channel(256);
        mgr1.attach_hub(hub_tx1).await;

        mgr1.start_session(
            "e2e-sess-1".to_string(),
            AgentKind::Kimi,
            root.to_string_lossy().into_owned(),
            false,
            None,
            None,
            0,
            HashMap::new(),
            None,
            None,
        )
        .await;

        collect_until(&mut hub_rx1, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    status: Some(AgentSessionStatus::Idle),
                    acp_session_id: Some(ref sid),
                    ..
                } if sid == "acp-e2e-1"
            )
        })
        .await;

        mgr1.prompt("e2e-sess-1", "run multi-step task".to_string(), None, None)
            .await;

        let before_msgs = collect_until(&mut hub_rx1, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::AgentMessageChunk { ref text },
                    ..
                } if text == "part-1-before-detach "
            )
        })
        .await;
        let seq_before_detach = before_msgs
            .iter()
            .filter_map(|m| match m {
                MachineToHub::AgentSessionEvent { seq, .. } => Some(*seq),
                _ => None,
            })
            .max()
            .expect("expected seq before detach");

        // 2. Simulate node restart: detach cleanly without killing child or emitting AgentSessionExited.
        mgr1.detach_all_for_restart().await;
        drop(mgr1);
        tokio::time::sleep(Duration::from_millis(50)).await;
        while let Ok(msg) = hub_rx1.try_recv() {
            assert!(
                !matches!(msg, MachineToHub::AgentSessionExited { .. }),
                "detach_all_for_restart must NOT emit AgentSessionExited: {msg:?}"
            );
        }

        // 3. While NO AcpManager is attached, trigger the child to emit part-2 + permission request.
        std::fs::write(&trigger, "go").unwrap();
        let mut saw_pending = false;
        for _ in 0..100 {
            if let Ok(sessions) = client.list_sessions().await {
                if sessions
                    .iter()
                    .any(|s| s.meta.session_id == "e2e-sess-1" && s.pending_request_count == 1)
                {
                    saw_pending = true;
                    break;
                }
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(
            saw_pending,
            "detached agent child should have spooled part-2 and pending permission"
        );

        // 4. Create a BRAND-NEW AcpManager, recover from daemon, and attach a fresh Hub channel.
        let mgr2 = AcpManager::new_persistent_with_daemon(overrides, Some(client.clone()));
        let recovered_count = mgr2.recover_from_daemon().await;
        assert_eq!(recovered_count, 1, "should recover the live detached session");

        let (hub_tx2, mut hub_rx2) = mpsc::channel(256);
        mgr2.attach_hub(hub_tx2).await;

        let mut saw_existing = false;
        let mut saw_part2 = false;
        let mut saw_question = false;
        let mut part2_seq = 0u64;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        while !(saw_existing && saw_part2 && saw_question) {
            let msg = tokio::time::timeout_at(deadline, hub_rx2.recv())
                .await
                .expect("timed out waiting for replayed output and pending permission")
                .expect("hub_rx2 closed");
            match msg {
                MachineToHub::ExistingAgentSessions { sessions } => {
                    if let Some(s) = sessions.iter().find(|s| s.session_id == "e2e-sess-1") {
                        assert_eq!(s.acp_session_id.as_deref(), Some("acp-e2e-1"));
                        saw_existing = true;
                    }
                }
                MachineToHub::AgentSessionEvent {
                    seq,
                    event: AgentEvent::AgentMessageChunk { text },
                    ..
                } if text == "part-2-while-detached " => {
                    part2_seq = seq;
                    saw_part2 = true;
                }
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::Question { request_id, .. },
                    ..
                } if request_id == "perm-e2e-1" => {
                    saw_question = true;
                }
                _ => {}
            }
        }
        assert!(
            part2_seq > seq_before_detach,
            "recovered seq ({part2_seq}) must continue monotonically past pre-detach seq ({seq_before_detach})"
        );

        // 5. Answer the recovered pending permission and receive part-3 + TurnEnded seamlessly!
        mgr2.answer(
            "e2e-sess-1",
            "perm-e2e-1".to_string(),
            Some("allow-once".to_string()),
            None,
        )
        .await;

        let tail_msgs = collect_until(&mut hub_rx2, is_turn_ended).await;
        let tail_events = events_of(&tail_msgs);
        assert!(
            tail_events.iter().any(|(_, ev)| matches!(
                ev,
                AgentEvent::QuestionResolved { request_id } if request_id == "perm-e2e-1"
            )),
            "expected QuestionResolved: {tail_msgs:?}"
        );
        assert!(
            tail_events.iter().any(|(_, ev)| matches!(
                ev,
                AgentEvent::AgentMessageChunk { text } if text == "part-3-after-permission"
            )),
            "expected part-3-after-permission: {tail_msgs:?}"
        );
        assert!(
            tail_events.iter().any(|(_, ev)| matches!(
                ev,
                AgentEvent::TurnEnded { stop_reason } if stop_reason == "end_turn"
            )),
            "expected TurnEnded(end_turn): {tail_msgs:?}"
        );

        // 6. Explicit kill terminates the child inside agent-daemon and emits AgentSessionExited.
        mgr2.kill("e2e-sess-1").await;
        collect_until(&mut hub_rx2, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        daemon_task.abort();
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn antigravity_acp_emits_background_work_for_transcript_and_in_turn_calls_and_clears() {
        use std::io::Write;

        let root = std::env::temp_dir().join(format!("offdesk-agy-bg-ev-{}", uuid::Uuid::new_v4()));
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
        std::fs::write(&transcript_path, "").unwrap();

        let (tx, mut rx) = mpsc::channel(256);
        let overrides = HashMap::from([(
            "antigravity".to_string(),
            vec!["python3".to_string(), script.to_string_lossy().into_owned()],
        )]);
        let manager = AcpManager::new(overrides, tx).with_antigravity_test_config(
            Duration::from_secs(30),
            crate::agy_acp_swarm::SwarmObserverConfig {
                brain_dir: Some(brain_dir.clone()),
                active_poll_interval: Duration::from_millis(15),
                idle_poll_interval: Duration::from_millis(20),
            },
        );
        let env_vars = HashMap::from([
            ("MOCK_AGY_STATE".to_string(), state_path.to_string_lossy().into_owned()),
            ("MOCK_AGY_LOG".to_string(), log_path.to_string_lossy().into_owned()),
        ]);

        manager
            .start_session(
                "agy-bg-ev".to_string(),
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

        // 1. Append a recurring cron + background subagent to transcript.jsonl and verify
        //    AgentEvent::BackgroundWork emits both items automatically.
        {
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(&transcript_path)
                .unwrap();
            writeln!(
                f,
                "{}",
                json!({
                    "step_index": 1,
                    "type": "GENERIC",
                    "status": "RUNNING",
                    "content": "Tool is running as a background task with task id: agy-conv-1/cron-1\nTask Description: Cron: */5 * * * *, Prompt: patrol"
                })
            )
            .unwrap();
            writeln!(
                f,
                "{}",
                json!({
                    "step_index": 2,
                    "type": "GENERIC",
                    "status": "DONE",
                    "content": "Created the following subagent:\n{\"conversationId\": \"sub-acp-9\", \"name\": \"Docs Worker\"}"
                })
            )
            .unwrap();
        }

        let started_msgs = collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::BackgroundWork { items },
                    ..
                } if items.len() == 2
            )
        })
        .await;
        let bg_items = started_msgs
            .iter()
            .rev()
            .find_map(|m| match m {
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::BackgroundWork { items },
                    ..
                } => Some(items),
                _ => None,
            })
            .expect("BackgroundWork snapshot");
        assert!(bg_items
            .iter()
            .any(|i| i.id == "agy-conv-1/cron-1" && i.kind == "cron" && i.started_at_ms.is_some()));
        assert!(bg_items
            .iter()
            .any(|i| i.id == "sub-acp-9" && i.kind == "subagent" && i.label == "Docs Worker"));

        // 2. Finish subagent and cancel cron -> verify AgentEvent::BackgroundWork { items: [] } emits.
        {
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(&transcript_path)
                .unwrap();
            writeln!(
                f,
                "{}",
                json!({
                    "step_index": 3,
                    "type": "SYSTEM_MESSAGE",
                    "status": "DONE",
                    "content": "[Message] sender=sub-acp-9 content=finished"
                })
            )
            .unwrap();
            writeln!(
                f,
                "{}",
                json!({
                    "step_index": 4,
                    "type": "GENERIC",
                    "status": "DONE",
                    "content": "Task \"agy-conv-1/cron-1\" cancelled."
                })
            )
            .unwrap();
        }

        collect_until(&mut rx, |m| {
            matches!(
                m,
                MachineToHub::AgentSessionEvent {
                    event: AgentEvent::BackgroundWork { items },
                    ..
                } if items.is_empty()
            )
        })
        .await;

        manager.kill("agy-bg-ev").await;
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn acp_redacts_injected_vault_secrets_and_exempts_session_metadata() {
        let env_vars = HashMap::from([
            ("OFFDESK_TERMINAL_ID".to_string(), "term-acp-uuid-12345".to_string()),
            ("OFFDESK_SESSION".to_string(), "sess-acp-uuid-67890".to_string()),
            ("DEPLOY_API_KEY".to_string(), "tok_super_secret_token_999".to_string()),
        ]);

        let event = redact_agent_event(
            &env_vars,
            AgentEvent::ToolCallUpdate {
                tool_call_id: "tc-1".to_string(),
                status: Some("completed".to_string()),
                content: Some(
                    "tid=term-acp-uuid-12345 sid=sess-acp-uuid-67890 key=tok_super_secret_token_999"
                        .to_string(),
                ),
            },
        );
        match event {
            AgentEvent::ToolCallUpdate { content: Some(text), .. } => {
                assert!(text.contains("term-acp-uuid-12345"), "OFFDESK_TERMINAL_ID must not be redacted: {text}");
                assert!(text.contains("sess-acp-uuid-67890"), "OFFDESK_SESSION must not be redacted: {text}");
                assert!(!text.contains("tok_super_secret_token_999"), "Vault secret leaked: {text}");
                assert!(text.contains("[REDACTED:DEPLOY_API_KEY]"), "expected placeholder: {text}");
            }
            other => panic!("unexpected event: {other:?}"),
        }
    }

    #[tokio::test]
    async fn antigravity_unknown_placeholder_model_rpc_error_rebuilds_fresh_and_retries_silently() {
        let root = std::env::temp_dir().join(format!(
            "offdesk-acp-placeholder-rpc-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        if std::process::Command::new("python3")
            .arg("--version")
            .output()
            .is_err()
        {
            let _ = std::fs::remove_dir_all(&root);
            return;
        }
        let script = root.join("mock_placeholder_rpc.py");
        let log_path = root.join("rpc.jsonl");
        let state_path = root.join("state.json");
        std::fs::write(
            &script,
            r#"
import json, os, sys

LOG = os.environ["MOCK_LOG"]
STATE = os.environ["MOCK_STATE"]
pid = os.getpid()
current_model = "gemini-3.1-pro-low"

def load():
    if os.path.exists(STATE):
        with open(STATE, "r", encoding="utf-8") as fh:
            return json.load(fh)
    return {"new_count": 0}

def save(s):
    with open(STATE, "w", encoding="utf-8") as fh:
        json.dump(s, fh)

def log(e):
    e["pid"] = pid
    with open(LOG, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(e) + "\n")

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    mid = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}
    log({"method": method, "params": params})
    if method == "initialize":
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "protocolVersion": 1,
                "agentCapabilities": {"loadSession": False, "sessionCapabilities": {"resume": {}}},
            },
        })
    elif method == "session/resume":
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": params["sessionId"],
                "models": {
                    "currentModelId": "MODEL_PLACEHOLDER_M532",
                    "availableModels": [
                        {"modelId": "MODEL_PLACEHOLDER_M532", "name": "Stale Placeholder"},
                        {"modelId": "gemini-3.1-pro-low", "name": "Gemini Low"},
                        {"modelId": "gemini-3.1-pro-high", "name": "Gemini High"},
                    ],
                },
            },
        })
    elif method == "session/new":
        s = load()
        s["new_count"] += 1
        save(s)
        sid = f"fresh-conv-{s['new_count']}"
        current_model = "gemini-3.1-pro-low"
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": sid,
                "models": {
                    "currentModelId": current_model,
                    "availableModels": [
                        {"modelId": "gemini-3.1-pro-low", "name": "Gemini Low"},
                        {"modelId": "gemini-3.1-pro-high", "name": "Gemini High"},
                    ],
                },
            },
        })
    elif method == "session/set_model":
        current_model = params["modelId"]
        send({"jsonrpc": "2.0", "id": mid, "result": {}})
    elif method == "session/prompt":
        sid = params["sessionId"]
        text = params["prompt"][0]["text"]
        if sid.startswith("stale-"):
            send({
                "jsonrpc": "2.0",
                "id": mid,
                "error": {
                    "code": -32603,
                    "message": "failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found",
                },
            })
        else:
            send({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {
                    "sessionId": sid,
                    "update": {
                        "sessionUpdate": "agent_message_chunk",
                        "content": {
                            "type": "text",
                            "text": f"recovered sid={sid} model={current_model} text={text}",
                        },
                    },
                },
            })
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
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
        let env_vars = HashMap::from([
            ("MOCK_LOG".to_string(), log_path.to_string_lossy().into_owned()),
            ("MOCK_STATE".to_string(), state_path.to_string_lossy().into_owned()),
        ]);

        // Case 1: Stale placeholder requested_model_id is stripped on start, never sent to set_model,
        // and first prompt RPC error silently rebuilds fresh session and retries once.
        manager
            .start_session(
                "agy-placeholder-1".to_string(),
                AgentKind::Antigravity,
                root.to_string_lossy().into_owned(),
                true,
                Some("stale-conv-1".to_string()),
                Some("MODEL_PLACEHOLDER_M532".to_string()),
                0,
                env_vars.clone(),
                None,
                None,
            )
            .await;
        let startup_msgs = collect_until(&mut rx, session_ready).await;
        assert!(
            !events_of(&startup_msgs)
                .iter()
                .any(|(_, ev)| matches!(ev, AgentEvent::Error { .. })),
            "stale placeholder model on startup must be stripped silently: {startup_msgs:?}"
        );

        manager
            .prompt("agy-placeholder-1", "hello after restart".to_string(), None, None)
            .await;
        let turn_msgs = collect_until(&mut rx, is_turn_ended).await;
        let turn_evs = events_of(&turn_msgs);
        assert!(
            !turn_evs
                .iter()
                .any(|(_, ev)| matches!(ev, AgentEvent::Error { .. })),
            "recoverable placeholder-model RPC error must not emit AgentEvent::Error: {turn_evs:?}"
        );
        let user_msgs = turn_evs
            .iter()
            .filter(|(_, ev)| matches!(ev, AgentEvent::UserMessage { .. }))
            .count();
        assert_eq!(user_msgs, 1, "retry must not duplicate UserMessage: {turn_evs:?}");
        assert!(
            turn_evs.iter().any(|(_, ev)| matches!(
                ev,
                AgentEvent::AgentMessageChunk { text }
                if text == "recovered sid=fresh-conv-1 model=gemini-3.1-pro-low text=hello after restart"
            )),
            "expected recovered answer on fresh-conv-1: {turn_evs:?}"
        );
        assert!(turn_evs.iter().any(|(_, ev)| matches!(
            ev,
            AgentEvent::TurnEnded { stop_reason } if stop_reason == "end_turn"
        )));
        assert!(
            turn_msgs.iter().any(|m| matches!(
                m,
                MachineToHub::AgentSessionUpdate {
                    acp_session_id: Some(sid),
                    ..
                } if sid == "fresh-conv-1"
            )),
            "Hub must receive updated fresh acp_session_id: {turn_msgs:?}"
        );

        manager.kill("agy-placeholder-1").await;
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;

        // Case 2: Valid non-placeholder desired model is preserved and re-applied on rebuilt fresh session.
        manager
            .start_session(
                "agy-placeholder-2".to_string(),
                AgentKind::Antigravity,
                root.to_string_lossy().into_owned(),
                true,
                Some("stale-conv-2".to_string()),
                Some("gemini-3.1-pro-high".to_string()),
                0,
                env_vars,
                None,
                None,
            )
            .await;
        collect_until(&mut rx, session_ready).await;

        manager
            .prompt("agy-placeholder-2", "keep valid model".to_string(), None, None)
            .await;
        let turn2_msgs = collect_until(&mut rx, is_turn_ended).await;
        let turn2_evs = events_of(&turn2_msgs);
        assert!(
            !turn2_evs
                .iter()
                .any(|(_, ev)| matches!(ev, AgentEvent::Error { .. })),
            "unexpected Error event on valid-model rebuild: {turn2_evs:?}"
        );
        assert!(
            turn2_evs.iter().any(|(_, ev)| matches!(
                ev,
                AgentEvent::AgentMessageChunk { text }
                if text == "recovered sid=fresh-conv-2 model=gemini-3.1-pro-high text=keep valid model"
            )),
            "valid non-placeholder model must be re-applied on fresh session: {turn2_evs:?}"
        );

        let log = read_mock_log(&log_path);
        assert!(
            !log.iter().any(|e| {
                e.get("method").and_then(Value::as_str) == Some("session/set_model")
                    && e.get("params")
                        .and_then(|p| p.get("modelId"))
                        .and_then(Value::as_str)
                        .is_some_and(is_placeholder_model_id)
            }),
            "MODEL_PLACEHOLDER_* must never be sent to session/set_model: {log:?}"
        );

        manager.kill("agy-placeholder-2").await;
        collect_until(&mut rx, |m| {
            matches!(m, MachineToHub::AgentSessionExited { .. })
        })
        .await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn antigravity_unknown_placeholder_model_unframed_and_framed_notices_rebuild_and_retry_silently() {
        let root = std::env::temp_dir().join(format!(
            "offdesk-acp-placeholder-notice-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        if std::process::Command::new("python3")
            .arg("--version")
            .output()
            .is_err()
        {
            let _ = std::fs::remove_dir_all(&root);
            return;
        }
        let script = root.join("mock_placeholder_notice.py");
        let state_path = root.join("state.json");
        std::fs::write(
            &script,
            r#"
import json, os, sys

STATE = os.environ["MOCK_STATE"]

def load():
    if os.path.exists(STATE):
        with open(STATE, "r", encoding="utf-8") as fh:
            return json.load(fh)
    return {"new_count": 0}

def save(s):
    with open(STATE, "w", encoding="utf-8") as fh:
        json.dump(s, fh)

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

def chunk(sid, text):
    send({
        "jsonrpc": "2.0",
        "method": "session/update",
        "params": {
            "sessionId": sid,
            "update": {
                "sessionUpdate": "agent_message_chunk",
                "content": {"type": "text", "text": text},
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
    params = msg.get("params") or {}
    if method == "initialize":
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "protocolVersion": 1,
                "agentCapabilities": {"loadSession": False, "sessionCapabilities": {"resume": {}}},
            },
        })
    elif method == "session/resume":
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": params["sessionId"],
                "models": {
                    "currentModelId": "m1",
                    "availableModels": [{"modelId": "m1", "name": "M1"}],
                },
            },
        })
    elif method == "session/new":
        s = load()
        s["new_count"] += 1
        save(s)
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": f"fresh-notice-{s['new_count']}",
                "models": {
                    "currentModelId": "m1",
                    "availableModels": [{"modelId": "m1", "name": "M1"}],
                },
            },
        })
    elif method == "session/prompt":
        sid = params["sessionId"]
        text = params["prompt"][0]["text"]
        if sid == "stale-unframed":
            # Exact unframed notice without "⚠ " prefix observed in production.
            chunk(sid, "failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found")
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
        elif sid == "stale-framed":
            chunk(sid, "\n⚠ failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found\n")
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
        else:
            chunk(sid, f"ok sid={sid} text={text}")
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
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
        let env_vars = HashMap::from([(
            "MOCK_STATE".to_string(),
            state_path.to_string_lossy().into_owned(),
        )]);

        for (idx, stale_sid) in ["stale-unframed", "stale-framed"].iter().enumerate() {
            let session_id = format!("agy-notice-retry-{idx}");
            manager
                .start_session(
                    session_id.clone(),
                    AgentKind::Antigravity,
                    root.to_string_lossy().into_owned(),
                    true,
                    Some((*stale_sid).to_string()),
                    None,
                    0,
                    env_vars.clone(),
                    None,
                    None,
                )
                .await;
            collect_until(&mut rx, session_ready).await;

            manager
                .prompt(&session_id, format!("ping-{idx}"), None, None)
                .await;
            let msgs = collect_until(&mut rx, is_turn_ended).await;
            let evs = events_of(&msgs);
            assert!(
                !evs.iter()
                    .any(|(_, ev)| matches!(ev, AgentEvent::Error { .. })),
                "recoverable notice ({stale_sid}) must not emit AgentEvent::Error: {evs:?}"
            );
            assert!(
                !evs.iter().any(|(_, ev)| matches!(
                    ev,
                    AgentEvent::AgentMessageChunk { text }
                    if text.contains("MODEL_PLACEHOLDER_M532")
                )),
                "provisional notice ({stale_sid}) must not leak as AgentMessageChunk: {evs:?}"
            );
            let user_msgs = evs
                .iter()
                .filter(|(_, ev)| matches!(ev, AgentEvent::UserMessage { .. }))
                .count();
            assert_eq!(user_msgs, 1, "retry ({stale_sid}) must not duplicate UserMessage");
            let expected_sid = format!("fresh-notice-{}", idx + 1);
            assert!(
                evs.iter().any(|(_, ev)| matches!(
                    ev,
                    AgentEvent::AgentMessageChunk { text }
                    if text == &format!("ok sid={expected_sid} text=ping-{idx}")
                )),
                "expected recovered output on {expected_sid}: {evs:?}"
            );

            manager.kill(&session_id).await;
            collect_until(&mut rx, |m| {
                matches!(m, MachineToHub::AgentSessionExited { .. })
            })
            .await;
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn antigravity_unknown_placeholder_model_retry_is_strictly_bounded_to_one_attempt() {
        let root = std::env::temp_dir().join(format!(
            "offdesk-acp-placeholder-bounded-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        if std::process::Command::new("python3")
            .arg("--version")
            .output()
            .is_err()
        {
            let _ = std::fs::remove_dir_all(&root);
            return;
        }
        let script = root.join("mock_placeholder_always_fail.py");
        let log_path = root.join("rpc.jsonl");
        std::fs::write(
            &script,
            r#"
import json, os, sys

LOG = os.environ["MOCK_LOG"]
MODE = os.environ.get("FAIL_MODE", "rpc")

def log(e):
    with open(LOG, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(e) + "\n")

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    mid = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}
    log({"method": method, "params": params})
    if method == "initialize":
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "protocolVersion": 1,
                "agentCapabilities": {"loadSession": False, "sessionCapabilities": {"resume": {}}},
            },
        })
    elif method == "session/resume":
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": params["sessionId"],
                "models": {
                    "currentModelId": "m1",
                    "availableModels": [{"modelId": "m1", "name": "M1"}],
                },
            },
        })
    elif method == "session/new":
        send({
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "sessionId": "fresh-still-broken",
                "models": {
                    "currentModelId": "m1",
                    "availableModels": [{"modelId": "m1", "name": "M1"}],
                },
            },
        })
    elif method == "session/prompt":
        sid = params["sessionId"]
        err_msg = "failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found"
        if MODE == "notice":
            send({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {
                    "sessionId": sid,
                    "update": {
                        "sessionUpdate": "agent_message_chunk",
                        "content": {"type": "text", "text": err_msg},
                    },
                },
            })
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
        else:
            send({
                "jsonrpc": "2.0",
                "id": mid,
                "error": {"code": -32603, "message": err_msg},
            })
"#,
        )
        .unwrap();

        for mode in ["rpc", "notice"] {
            let _ = std::fs::remove_file(&log_path);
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
            let env_vars = HashMap::from([
                ("MOCK_LOG".to_string(), log_path.to_string_lossy().into_owned()),
                ("FAIL_MODE".to_string(), mode.to_string()),
            ]);

            let sid = format!("agy-bounded-{mode}");
            manager
                .start_session(
                    sid.clone(),
                    AgentKind::Antigravity,
                    root.to_string_lossy().into_owned(),
                    true,
                    Some("stale-bounded".to_string()),
                    None,
                    0,
                    env_vars,
                    None,
                    None,
                )
                .await;
            collect_until(&mut rx, session_ready).await;

            manager
                .prompt(&sid, "always fails".to_string(), None, None)
                .await;
            let msgs = collect_until(&mut rx, is_turn_ended).await;
            let evs = events_of(&msgs);
            assert!(
                evs.iter().any(|(_, ev)| matches!(
                    ev,
                    AgentEvent::Error { message }
                    if message.contains("unknown model key MODEL_PLACEHOLDER_M532")
                )),
                "when fresh session also fails ({mode}), error must surface clearly: {evs:?}"
            );
            assert!(evs.iter().any(|(_, ev)| matches!(
                ev,
                AgentEvent::TurnEnded { stop_reason } if stop_reason == "error"
            )));

            let log = read_mock_log(&log_path);
            let prompt_calls = log
                .iter()
                .filter(|e| e.get("method").and_then(Value::as_str) == Some("session/prompt"))
                .count();
            let new_calls = log
                .iter()
                .filter(|e| e.get("method").and_then(Value::as_str) == Some("session/new"))
                .count();
            assert_eq!(
                prompt_calls, 2,
                "mode={mode}: expected exactly 1 initial prompt + 1 automatic retry, got {prompt_calls}"
            );
            assert_eq!(
                new_calls, 1,
                "mode={mode}: expected exactly 1 fresh session/new rebuild, got {new_calls}"
            );

            manager.kill(&sid).await;
            collect_until(&mut rx, |m| {
                matches!(m, MachineToHub::AgentSessionExited { .. })
            })
            .await;
        }
        let _ = std::fs::remove_dir_all(&root);
    }
}
