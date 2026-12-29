use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use crate::agent_browser_stream::{Frame, NodeAction, Params, Streams, ViewerMsg};

mod agent_rewind;
mod agent_runs;
mod bot_skills;
mod mcp_servers;
pub use agent_rewind::{RewindCheckpointAvailability, RewindError, RewindOutcome};
pub use bot_skills::BotSkillsRpcError;
pub use mcp_servers::McpServersError;
mod bot_hibernation;
mod structured_bots;
mod terminal_reload;
pub use terminal_reload::ReloadError;
pub use agent_runs::{AnswerError, StartError, START_TIMEOUT};
pub use bot_hibernation::{
    BotRuntimeInfo, HibernateError, RestartBotRequest, SwitchBotModelRequest,
    SwitchRuntimeError, SwitchRuntimeRequest, SwitchTerminalRuntimeRequest, WakeError,
};
pub use structured_bots::{
    StructuredModeError, SwitchRuntimeModeRequest, UpgradeTerminalToStructuredRequest,
};
pub(crate) use structured_bots::{
    build_structured_session_env_vars, build_structured_session_system_prompt,
    is_structured_session_inactive,
};
use offdesk_protocol::{
    AgentBrowserController, AgentBrowserHandoff, AgentBrowserInfo, AgentBrowserInputEvent,
    AgentBrowserReclaim, AgentBrowserView, AgentSessionInfo, MouseAction, BrowserEvent, BrowserEventEnvelope, BrowserStateSnapshot,
    ControlLeaseSnapshot, DirEntry, DraftInfo, HubToMachine, MachineInfo, MachineStatsSnapshot, MachineToHub,
    SpaceInfo, TerminalInfo, TerminalOpener, TodoInfo, WorkspaceGroupInfo, WorkspaceLayoutInfo,
    WorkspaceLayoutNode,
};
use tokio::sync::{broadcast, mpsc, oneshot, watch, Mutex};

/// Headless automation callers (`cli`, `cli-*`, `bridge-*`) have no viewport
/// and do not resize PTYs; they must never evict a live interactive client
/// (desktop/web/mobile) from its control lease.
pub fn is_headless_device_id(device_id: &str) -> bool {
    device_id == "cli"
        || device_id.starts_with("cli-")
        || device_id.starts_with("bridge-")
}

/// Whether `device_id` belongs to an automatic `offdesk msg send --wake` nudge.
pub fn is_msg_wake_device_id(device_id: &str) -> bool {
    device_id.starts_with("cli-msg-wake-")
}

/// True when `data` consists solely of SGR mouse reports (`\x1b[<...M/m`) such
/// as trackpad/wheel scrolling, which should not count as human typing.
pub fn is_sgr_mouse_report_only(data: &str) -> bool {
    if data.is_empty() {
        return true;
    }
    let bytes = data.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if !bytes[i..].starts_with(b"\x1b[<") {
            return false;
        }
        i += 3;
        let start = i;
        while i < bytes.len() && (bytes[i].is_ascii_digit() || bytes[i] == b';') {
            i += 1;
        }
        if i == start || i >= bytes.len() || (bytes[i] != b'M' && bytes[i] != b'm') {
            return false;
        }
        i += 1;
    }
    true
}

const HUMAN_TYPING_GUARD: Duration = Duration::from_secs(15);
const MSG_WAIT_ACTIVE_WINDOW: Duration = Duration::from_secs(5);

/// Whether `device_id` may perform a mutating action on a machine currently
/// controlled by `controller_device_id`. Headless callers (`cli`, `cli-*`,
/// `bridge-*`) are authorized via their auth token/bridge scopes and do not
/// need to hold the interactive viewport control lease.
pub fn control_action_allowed(
    controller_device_id: Option<&str>,
    device_id: Option<&str>,
) -> bool {
    let Some(device_id) = device_id.filter(|value| !value.is_empty()) else {
        return false;
    };
    if is_headless_device_id(device_id) {
        return true;
    }
    controller_device_id == Some(device_id)
}

struct ModeState {
    control_leases: HashMap<String, String>,
    connected_devices: HashMap<String, usize>,
    /// Leases released by grace-period disconnect, keyed by device_id → Vec<machine_id>.
    /// Restored when the same device reconnects, if no other device claimed them.
    released_leases: HashMap<String, Vec<String>>,
}

#[derive(Clone, Debug)]
pub struct EventEnvelope {
    pub seq: u64,
    pub target_user_id: Option<String>,
    pub event: BrowserEvent,
}

pub(super) fn publish_browser_event(
    event_tx: &broadcast::Sender<EventEnvelope>,
    event_history: &std::sync::Mutex<VecDeque<EventEnvelope>>,
    next_event_seq: &AtomicU64,
    target_user_id: Option<String>,
    event: BrowserEvent,
) {
    let seq = next_event_seq.fetch_add(1, Ordering::AcqRel) + 1;
    let envelope = EventEnvelope {
        seq,
        target_user_id,
        event,
    };
    {
        let mut history = event_history.lock().unwrap();
        history.push_back(envelope.clone());
        if history.len() > EVENT_HISTORY_LIMIT {
            history.pop_front();
        }
    }
    let _ = event_tx.send(envelope);
}

fn broadcast_disconnected_agent_sessions_raw(
    db: &crate::db::DbPool,
    agent_session_event_tx: &broadcast::Sender<AgentSessionLiveEvent>,
    event_tx: &broadcast::Sender<EventEnvelope>,
    event_history: &std::sync::Mutex<VecDeque<EventEnvelope>>,
    next_event_seq: &AtomicU64,
    outcomes: Vec<crate::db::agent_sessions::DisconnectedSessionOutcome>,
) {
    for outcome in outcomes {
        let owner_uid = outcome.row.user_id.clone();
        let user_id = Some(owner_uid.clone());
        let session_id = outcome.row.id.clone();
        let session_info = crate::db::agent_sessions::row_to_info(&outcome.row);
        if let Some((seq, event_value)) = outcome.interrupted_event {
            let _ = agent_session_event_tx.send(AgentSessionLiveEvent::Event {
                session_id: session_id.clone(),
                seq,
                event: event_value.clone(),
            });
            if let Ok(agent_event) =
                serde_json::from_value::<offdesk_protocol::AgentEvent>(event_value)
            {
                let ev = BrowserEvent::AgentSessionEvent {
                    session_id: session_id.clone(),
                    seq,
                    event: agent_event,
                };
                let fanout = MachineManager::shared_space_event_recipients(db, &owner_uid, &ev);
                publish_browser_event(
                    event_tx,
                    event_history,
                    next_event_seq,
                    user_id.clone(),
                    ev.clone(),
                );
                for member_uid in fanout {
                    publish_browser_event(
                        event_tx,
                        event_history,
                        next_event_seq,
                        Some(member_uid),
                        ev.clone(),
                    );
                }
            }
        }
        let _ = agent_session_event_tx.send(AgentSessionLiveEvent::Status {
            session_id,
            status: offdesk_protocol::AgentSessionStatus::Disconnected,
        });
        let updated_ev = BrowserEvent::AgentSessionUpdated {
            session: session_info,
        };
        let fanout = MachineManager::shared_space_event_recipients(db, &owner_uid, &updated_ev);
        publish_browser_event(
            event_tx,
            event_history,
            next_event_seq,
            user_id,
            updated_ev.clone(),
        );
        for member_uid in fanout {
            publish_browser_event(
                event_tx,
                event_history,
                next_event_seq,
                Some(member_uid),
                updated_ev.clone(),
            );
        }
    }
}

/// Pending request waiting for a Machine response
type PendingResponse = oneshot::Sender<Result<PendingResult, String>>;
/// Open viewer sockets per device id, keyed by (machine, browser).
type AgentBrowserViewers = HashMap<(String, String), HashMap<String, usize>>;

pub enum PendingResult {
    Composer(offdesk_protocol::ComposerReceipt),
    TerminalCreated {
        terminal_id: String,
        title: String,
        cwd: String,
        cols: u16,
        rows: u16,
    },
    FsListResult {
        entries: Vec<DirEntry>,
    },
    AgentTranscript(offdesk_protocol::AgentConversation),
    LocalSessions(Vec<offdesk_protocol::LocalSession>),
    McpServers(offdesk_protocol::McpServersSnapshot),
    MachineSkills(Vec<offdesk_protocol::MachineSkillInfo>),
    BotSkillsSynced(u32),
    ForegroundProcessResult {
        has_foreground_process: bool,
        process_name: Option<String>,
    },
    FsRead(Result<FsReadData, FsReadFailure>),
    FsWrite(Result<FsWriteData, FsWriteFailure>),
    FsOp(Result<Vec<String>, FsOpFailure>),
    FsTransfer(FsTransferReply),
    Upload(Result<UploadReply, UploadFailure>),
    /// Node's reply to an agent browser command: its `data`, or its error text.
    AgentBrowser(Result<serde_json::Value, String>),
    /// Node's reply to `HubToMachine::DraftTask`.
    TaskDraft(TaskDraftReply),
    /// Node's reply to `HubToMachine::RunConsult`.
    Consult(ConsultReply),
    /// Node's reply to `HubToMachine::RewindAgent`.
    AgentRewound(RewindOutcome),
    /// Node's reply to `HubToMachine::CheckRewindCheckpoint`.
    RewindCheckpointStatus {
        available: bool,
        reason: Option<String>,
    },
    /// Node's reply to `HubToMachine::RewindStructuredSession`.
    StructuredSessionRewound {
        new_provider_session_id: Option<String>,
        portable: bool,
        files_restored: bool,
    },
}

#[derive(Debug, Clone)]
pub struct TaskDraftReply {
    pub ok: bool,
    pub result: Option<offdesk_protocol::TaskDraftOutput>,
    pub error: Option<String>,
    pub engine: Option<offdesk_protocol::RunAgent>,
    pub duration_ms: u64,
}

#[derive(Debug, Clone)]
pub struct ConsultReply {
    pub status: offdesk_protocol::ConsultStatus,
    pub result: Option<offdesk_protocol::ConsultOutput>,
    pub skip_reason: Option<String>,
    pub error: Option<String>,
    pub engine: Option<offdesk_protocol::RunAgent>,
    pub model: Option<String>,
    pub effort: Option<offdesk_protocol::ConsultEffort>,
    pub duration_ms: u64,
}

/// A machine's answer to one chunked-upload step.
#[derive(Debug, Clone)]
pub enum UploadReply {
    /// Reply to begin / chunk: bytes on disk so far.
    Ack { upload_id: String, received: u64 },
    /// Reply to end: the file was saved and its path pasted.
    Done {
        upload_id: String,
        path: String,
        size: u64,
    },
}

/// Why a chunked-upload step failed.
#[derive(Debug)]
pub enum UploadFailure {
    Machine {
        upload_id: String,
        code: offdesk_protocol::UploadErrorCode,
        message: String,
    },
    /// The machine predates `upload-chunked-v1`.
    Outdated,
    NoMachine,
    Disconnected,
    Timeout,
}

/// How long the hub waits for the machine to answer one upload step.
const UPLOAD_STEP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

/// A file the machine read for us.
#[derive(Debug, Clone)]
pub struct FsReadData {
    pub name: String,
    pub path: String,
    pub mime: String,
    pub size: u64,
    pub data_base64: String,
    /// Content hash, from machines that can also write files.
    pub sha256: Option<String>,
}

/// A file a machine wrote.
#[derive(Debug, Clone)]
pub struct FsWriteData {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

/// Why writing a remote file failed.
#[derive(Debug)]
pub enum FsWriteFailure {
    /// The machine answered with a typed error.
    Machine {
        code: offdesk_protocol::FsWriteErrorCode,
        message: String,
        sha256: Option<String>,
    },
    /// The machine predates `fs-write-v1`.
    Outdated,
    NoMachine,
    Disconnected,
    Timeout,
}

/// Why a remote file operation failed.
#[derive(Debug)]
pub enum FsOpFailure {
    /// The machine answered with a typed error.
    Machine {
        code: offdesk_protocol::FsOpErrorCode,
        message: String,
        path: Option<String>,
    },
    /// The machine predates `fs-ops-v1`.
    Outdated,
    NoMachine,
    Disconnected,
    Timeout,
}

/// A machine's successful answer to an upload, read_range or zip request.
#[derive(Debug)]
pub enum FsTransferReply {
    /// Upload begun (0) or chunk stored: bytes on disk so far. `parallel`
    /// is true on a begin the node accepted as positional.
    Ack { received: u64, parallel: bool },
    Done { path: String, size: u64 },
    Range { size: u64, data_base64: String, eof: bool },
    Zip { path: String, size: u64, name: String },
}

/// Copy, move and trash can touch a lot of data.
const FS_OP_SLOW_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10 * 60);
const FS_OP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);

/// Why reading a remote file failed.
#[derive(Debug)]
pub enum FsReadFailure {
    /// The machine answered with a typed error.
    Machine {
        code: offdesk_protocol::FsReadErrorCode,
        message: String,
        size: Option<u64>,
        path: Option<String>,
    },
    /// The machine predates `fs-read-v1`.
    Outdated,
    NoMachine,
    Disconnected,
    Timeout,
}

/// A change to who controls an agent browser.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ControlChange {
    Take {
        device_id: String,
        /// The viewport the person wants while in control.
        view: AgentBrowserView,
    },
    /// Also puts the page back in the desktop viewport.
    Release,
    /// The agent asks a person for help.
    Handoff {
        reason: String,
    },
}

/// What a control long-poll waits for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ControlWait {
    /// The agent controls the browser.
    Agent,
    /// The agent controls it and no handoff is pending.
    Resolved,
}

/// A person who operated the page this recently counts as using it: an
/// agent's reclaim is refused unless forced.
pub const RECLAIM_IDLE: Duration = Duration::from_secs(30);

/// What `reclaim_agent_browser_control` did.
#[derive(Debug, Clone, PartialEq)]
pub enum ReclaimOutcome {
    /// The agent controls the browser now (or already did).
    Reclaimed(AgentBrowserInfo),
    /// A person operated the page too recently; nothing changed.
    UserActive { retry_after_ms: u64 },
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Why an agent browser command did not produce data.
#[derive(Debug, PartialEq, Eq)]
pub enum AgentBrowserError {
    /// The machine is not connected (or dropped while the request was pending).
    Offline(String),
    /// The node ran the command and reported an error.
    Node(String),
    Timeout,
}

pub struct EventSubscription {
    pub replay: Vec<BrowserEventEnvelope>,
    pub receiver: broadcast::Receiver<EventEnvelope>,
    pub requires_resync: bool,
}

const EVENT_HISTORY_LIMIT: usize = 1024;
/// Safety offset added to persisted event sequence on recovery.
/// Must exceed the maximum number of events that can go unflushed
/// (flush cadence is every 100 events or 5 seconds).
const SEQ_RECOVERY_OFFSET: u64 = 200;

/// How long a person may control an agent browser without any open viewer
/// socket from their device before the hub hands it back to the agent.
pub const AGENT_BROWSER_CONTROL_GRACE: Duration = Duration::from_secs(120);

/// A pending auto-release: the device whose absence it waits out.
struct ControlTimer {
    device_id: String,
    handle: tokio::task::AbortHandle,
}

/// A connected machine
struct MachineConnection {
    preview_lifetime: tokio_util::sync::CancellationToken,
    /// Unique connection ID (changes on reconnect)
    pub conn_id: String,
    /// Hub epoch ms when this connection registered; fences delayed
    /// `ExistingAgentSessions` snapshots against concurrent starts.
    pub connected_at_ms: i64,
    /// Structured session IDs for which `AgentSessionStart` was dispatched over
    /// this connection (same-millisecond snapshot fence alongside `connected_at_ms`).
    pub started_sessions: HashSet<String>,
    pub info: MachineInfo,
    pub user_id: Option<String>,
    /// Send commands to this machine
    pub cmd_tx: mpsc::Sender<HubToMachine>,
    /// Terminal IDs hosted on this machine
    pub terminals: HashMap<String, TerminalInfo>,
    /// Latest resource stats from this machine
    pub latest_stats: Option<offdesk_protocol::ResourceStats>,
    /// Capability tokens from the machine's Register (e.g. deflate-raw-v1).
    pub capabilities: Vec<String>,
    /// Agent browsers (tabs of the node's headless Chromium), by id.
    pub agent_browsers: HashMap<String, AgentBrowserInfo>,
    /// The node's version from its Register; None for nodes before 0.23.
    pub version: Option<String>,
    /// The coding agent CLIs the node found (`MachineToHub::InstalledAgents`).
    pub installed_agents: Vec<offdesk_protocol::InstalledAgent>,
    /// Latest LLM remaining usage snapshot reported by this machine.
    pub latest_model_usage: Option<offdesk_protocol::MachineModelUsage>,
    /// Live per-terminal process-tree memory footprint (PSS + SwapPss or RSS, bytes).
    /// RAM-only; updated by `MachineToHub::TerminalMemory` for bloat recycling.
    pub terminal_memory_bytes: HashMap<String, u64>,
}

/// Maximum automated Bot→Bot handoff hops in a `#channel` group chat to
/// prevent infinite ping-pong loops.
pub const MAX_GROUP_CHAT_HOPS: u8 = 3;

/// Live agent session update broadcast to SSE subscribers (e.g. embed chat).
#[derive(Debug, Clone)]
pub enum AgentSessionLiveEvent {
    Event {
        session_id: String,
        seq: u64,
        event: serde_json::Value,
    },
    Status {
        session_id: String,
        status: offdesk_protocol::AgentSessionStatus,
    },
}

/// Reply from a node to `EmbedKitikAuthStatus` or `EmbedKitikAuthStart`.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct EmbedKitikAuthReply {
    pub ok: bool,
    pub authenticated: bool,
    pub user_code: Option<String>,
    pub verification_url: Option<String>,
    pub error: Option<String>,
}

const EMBED_KITIK_AUTH_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone)]
struct PendingChannelReply {
    user_id: String,
    channel: String,
    thread_id: String,
    bot_title: String,
    hop: u8,
    buffer: String,
}


struct DisconnectGraceEntry {
    token: u64,
    handle: tokio::task::AbortHandle,
}

fn agent_event_type_name(event: &offdesk_protocol::AgentEvent) -> &'static str {
    match event {
        offdesk_protocol::AgentEvent::UserMessage { .. } => "user_message",
        offdesk_protocol::AgentEvent::AgentMessageChunk { .. } => "agent_message_chunk",
        offdesk_protocol::AgentEvent::ThoughtChunk { .. } => "thought_chunk",
        offdesk_protocol::AgentEvent::ToolCall { .. } => "tool_call",
        offdesk_protocol::AgentEvent::ToolCallUpdate { .. } => "tool_call_update",
        offdesk_protocol::AgentEvent::Plan { .. } => "plan",
        offdesk_protocol::AgentEvent::Question { .. } => "question",
        offdesk_protocol::AgentEvent::QuestionResolved { .. } => "question_resolved",
        offdesk_protocol::AgentEvent::TurnEnded { .. } => "turn_ended",
        offdesk_protocol::AgentEvent::Error { .. } => "error",
        offdesk_protocol::AgentEvent::BackgroundWork { .. } => "background_work",
    }
}

pub struct MachineManager {
    machines: Arc<Mutex<HashMap<String, MachineConnection>>>,
    /// Pending request/response tracking
    pending: Arc<Mutex<HashMap<String, PendingResponse>>>,
    /// Agent browser request id -> machine id, so a machine going offline can
    /// fail its pending requests at once instead of after the full timeout.
    agent_browser_requests: Arc<std::sync::Mutex<HashMap<String, String>>>,
    /// Live screencast fan-out per agent browser.
    streams: Streams,
    /// Bumped on every agent browser event, so long-polls on the control
    /// state re-check it.
    agent_browser_changes: watch::Sender<u64>,
    /// Open viewer sockets per (machine, browser) and device id, to notice a
    /// controlling device that has gone away.
    agent_browser_viewers: Arc<std::sync::Mutex<AgentBrowserViewers>>,
    /// Auto-release timers per (machine, browser).
    agent_browser_timers: Arc<std::sync::Mutex<HashMap<(String, String), ControlTimer>>>,
    control_grace: Duration,
    /// How long a person must have left the page alone before the agent may
    /// reclaim it without `force`.
    reclaim_idle: Duration,
    /// When a person last operated each agent browser (hub-internal, never
    /// sent to clients). Only the controlling device's input is recorded, and
    /// the entry goes when control changes hands or the browser goes away.
    /// Always locked after `machines`, never before.
    agent_browser_activity: Arc<std::sync::Mutex<HashMap<(String, String), Instant>>>,
    /// Browser events broadcast
    event_tx: broadcast::Sender<EventEnvelope>,
    /// Live per-session agent event/status broadcast for SSE listeners (embed chat).
    agent_session_event_tx: broadcast::Sender<AgentSessionLiveEvent>,
    /// Broadcast channel waking up waiting embed consult requests with `consultation_id`.
    embed_consult_reply_tx: broadcast::Sender<String>,
    /// Pending `EmbedKitikAuthStatus` / `EmbedKitikAuthStart` RPCs keyed by `request_id`.
    pending_embed_kitik_auth: Arc<std::sync::Mutex<HashMap<String, oneshot::Sender<EmbedKitikAuthReply>>>>,
    event_history: Arc<std::sync::Mutex<VecDeque<EventEnvelope>>>,
    next_event_seq: Arc<AtomicU64>,
    /// Where run updates go for webhooks (`crate::webhooks::spawn`); none in most tests.
    webhook_sink: std::sync::OnceLock<tokio::sync::mpsc::UnboundedSender<crate::webhooks::HubUpdate>>,
    mode: Arc<std::sync::Mutex<HashMap<String, ModeState>>>,
    pub(crate) db: crate::db::DbPool,
    /// Persisted terminals loaded at startup, consumed during machine reconnect reconciliation
    persisted_terminals: Arc<Mutex<HashMap<String, Vec<TerminalInfo>>>>,
    /// Per-`(machine_id, terminal_id)` live transcript subscribers on `/ws/events`.
    transcript_subs: Arc<std::sync::Mutex<HashMap<(String, String), Vec<(u64, mpsc::Sender<String>)>>>>,
    next_transcript_sub_id: Arc<AtomicU64>,
    /// Who asked for each terminal still being created, by request id, so
    /// the terminal carries it from the moment the machine reports it.
    pending_openers: Arc<std::sync::Mutex<HashMap<String, TerminalOpener>>>,
    /// Active `#channel` group-chat turns keyed by `agent_session_id`.
    pending_channel_replies: Arc<std::sync::Mutex<HashMap<String, PendingChannelReply>>>,
    /// Cycle guard for `(thread_id, bot_session_id)` group-chat hops.
    bot_routing_guard: Arc<std::sync::Mutex<crate::bot_routing::RoutingCycleGuard>>,
    /// When an interactive human client last typed keyboard/paste input into a terminal.
    terminal_human_input_at: Arc<std::sync::Mutex<HashMap<String, Instant>>>,
    /// When the hub last typed a delivery (an ask answer, a dossier notice) into a
    /// terminal, so two deliveries never land on top of each other.
    terminal_delivered_at: Arc<std::sync::Mutex<HashMap<String, Instant>>>,
    /// When a terminal last polled `offdesk msg wait` (by `waiter_terminal_id`).
    terminal_msg_wait_at: Arc<std::sync::Mutex<HashMap<String, Instant>>>,
    /// When a thread was last polled by `offdesk msg wait` (protects older CLI waiters too).
    thread_msg_wait_at: Arc<std::sync::Mutex<HashMap<String, Instant>>>,
    /// Runs whose folder trust prompt the hub already answered itself (once per run).
    folder_trust_auto: Arc<std::sync::Mutex<std::collections::HashSet<String>>>,
    /// Terminals (to their machine) with a coding agent in the foreground, as the nodes say.
    /// An agent that handed its work over stays there, though its run has ended.
    agents_here: Arc<std::sync::Mutex<HashMap<String, String>>>,
    /// Optional reference to the attach router so the hibernation reaper can check active viewers.
    attach_router: std::sync::OnceLock<Arc<crate::attach_router::HubRouter>>,
    /// Per-terminal single-flight locks for `ensure_bot_awake`.
    bot_wake_locks: Arc<std::sync::Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>>,
    /// When each terminal last finished waking (5m anti-thrash cooldown).
    bot_woke_at: Arc<std::sync::Mutex<HashMap<String, Instant>>>,
    /// Active 30s wake timeout watchdogs keyed by `terminal_id`.
    bot_wake_watchdogs: Arc<std::sync::Mutex<HashMap<String, tokio::task::AbortHandle>>>,
    /// Active fallback hibernate watchdogs keyed by `terminal_id`.
    bot_hibernate_watchdogs: Arc<std::sync::Mutex<HashMap<String, tokio::task::AbortHandle>>>,
    /// Last reported `freed_bytes` per `terminal_id` (for pressure-tier sorting).
    bot_last_freed_bytes: Arc<std::sync::Mutex<HashMap<String, u64>>>,
    /// Pending manual `POST /hibernate` waiters keyed by `request_id`: `(machine_id, tx)`.
    hibernate_waiters:
        Arc<std::sync::Mutex<HashMap<String, (String, oneshot::Sender<Result<(), String>>)>>>,
    /// Transient `Hibernating` / `Waking` states for Bot sub-sessions (`terminal_bot_sessions`)
    /// keyed by `terminal_id`. Durable `Hibernated` lives in `terminal_sessions.hibernated_at`.
    sub_session_states: Arc<std::sync::Mutex<HashMap<String, offdesk_protocol::BotSleepState>>>,
    /// Pending temporary per-terminal runtime switches keyed by `terminal_id`, flushed on `TerminalPromptReady`.
    pending_terminal_switches:
        Arc<std::sync::Mutex<HashMap<String, bot_hibernation::PendingTerminalSwitch>>>,
    /// Pending Bot model/effort or cross-engine switches queued while the Bot is mid-turn,
    /// keyed by `terminal_id` and flushed on `AgentSignal::Idle`.
    pending_bot_model_switches:
        Arc<std::sync::Mutex<HashMap<String, bot_hibernation::PendingBotModelSwitch>>>,
    /// Control slash commands (`/model ...`, `/effort ...`) queued to run immediately after
    /// `TerminalPromptReady` following a cross-engine runtime switch or wake, keyed by `terminal_id`.
    pending_post_wake_controls: Arc<std::sync::Mutex<HashMap<String, Vec<String>>>>,
    /// Non-blocking channel executing deferred cross-engine Bot runtime switches off the WS read loop.
    deferred_runtime_switch_tx:
        std::sync::OnceLock<mpsc::UnboundedSender<bot_hibernation::PendingBotModelSwitch>>,
    /// `POST …/terminals/{id}/reload` callers waiting for `TerminalWoke` / `TerminalWakeError`,
    /// keyed by `terminal_id`.
    reload_wake_waiters:
        Arc<std::sync::Mutex<HashMap<String, oneshot::Sender<Result<(), String>>>>>,
    /// Timeout waiting for `TerminalPromptReady` after sending `WakeTerminal`.
    wake_timeout: Duration,
    /// Timeout waiting for `TerminalHibernated` / `TerminalHibernateRejected` on manual hibernate.
    hibernate_timeout: Duration,
    /// Non-blocking trigger channel for post-hibernation incremental memory extraction.
    memory_extract_tx:
        std::sync::OnceLock<mpsc::UnboundedSender<bot_hibernation::MemoryExtractTrigger>>,
    /// Keep-awake Bots currently undergoing an idle memory-bloat hot-recycle
    /// (`hibernate -> immediate --resume wake`) so they return fresh at ~200 MiB.
    bloat_recycle_bots: Arc<std::sync::Mutex<std::collections::HashSet<String>>>,
    /// Pending disconnect grace timers for keepalive-capable nodes, keyed by
    /// `machine_id`, each carrying a monotonic generation token so a late timer
    /// tick can never clobber a freshly reconnected machine.
    agent_session_disconnect_grace: Arc<std::sync::Mutex<HashMap<String, DisconnectGraceEntry>>>,
    /// Monotonic token generator for `agent_session_disconnect_grace`.
    next_disconnect_grace_token: Arc<AtomicU64>,
    /// Per-session single-flight locks serializing structured session start/resume paths.
    structured_session_locks: std::sync::Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// How long to wait before marking a keepalive-capable node's agent sessions
    /// disconnected after its WS drops (survives Hub blue-green restarts / brief blips).
    agent_session_disconnect_grace_duration: Duration,
    /// Derived Vault encryption key set once at Hub startup so background structured
    /// session resumes can resolve project Vault secrets alongside `OFFDESK_TERMINAL_ID`.
    vault_key: std::sync::OnceLock<[u8; 32]>,
    /// Highest machine-assigned `AgentSessionEvent.seq` observed per structured
    /// `session_id`. Kept separate from DB `last_event_seq` so Hub-synthesized
    /// `persist_and_broadcast_user_message` writes never cause real machine
    /// replies (`AgentMessageChunk`, `TurnEnded`, etc.) to collide and be dropped.
    last_machine_agent_seq: Arc<std::sync::Mutex<HashMap<String, u64>>>,
    /// FIFO queue of `UserMessage` texts pre-persisted by Hub per `session_id`,
    /// used to suppress the node's echoed `AgentEvent::UserMessage` without
    /// relying on fragile sequence-number collisions.
    hub_persisted_user_messages: Arc<std::sync::Mutex<HashMap<String, VecDeque<String>>>>,
}

impl MachineManager {
    pub fn new(db: crate::db::DbPool) -> Self {
        // Load persisted event sequence
        let initial_seq = {
            let conn = db.get().expect("Failed to get DB connection for startup");
            crate::db::hub_state::get(&conn, "next_event_seq")
                .ok()
                .flatten()
                .and_then(|v| v.parse::<u64>().ok())
                .map(|v| v + SEQ_RECOVERY_OFFSET)
                .unwrap_or(0)
        };

        // Load persisted active terminals
        let persisted_terminals = {
            let conn = db.get().expect("Failed to get DB connection for startup");
            let rows = crate::db::terminal_sessions::find_all_active(&conn).unwrap_or_default();
            let mut by_machine: HashMap<String, Vec<TerminalInfo>> = HashMap::new();
            for row in rows {
                // Intentionally hibernated terminals stay out of persisted_terminals so
                // ExistingTerminals reconciliation never mistakes them for dead sessions.
                if row.hibernated_at.is_some() {
                    continue;
                }
                let opened_by = crate::db::terminal_sessions::opener_from_row(&row);
                let last_said = crate::db::terminal_sessions::last_said_from_row(&row);
                by_machine
                    .entry(row.machine_id.clone())
                    .or_default()
                    .push(TerminalInfo {
                        id: row.id,
                        machine_id: row.machine_id,
                        title: row.title,
                        cwd: row.cwd,
                        title_source: crate::db::terminal_sessions::title_source_from_name(
                            &row.title_source,
                        ),
                        workspace_group_id: row.workspace_group_id,
                        cols: u16::try_from(row.cols).unwrap_or(80),
                        rows: u16::try_from(row.rows).unwrap_or(24),
                        attention: None,
                        reachable: false,
                        opened_by,
                        last_activity_ms: None,
                        last_message_ms: row.last_message_at,
                        last_said,
                        custom_title: row.custom_title,
                    });
            }
            by_machine
        };

        let (event_tx, _) = broadcast::channel(256);
        let (agent_session_event_tx, _) = broadcast::channel(512);
        let (embed_consult_reply_tx, _) = broadcast::channel(128);
        Self {
            machines: Arc::new(Mutex::new(HashMap::new())),
            pending: Arc::new(Mutex::new(HashMap::new())),
            agent_browser_requests: Arc::new(std::sync::Mutex::new(HashMap::new())),
            streams: Streams::default(),
            agent_browser_changes: watch::channel(0).0,
            agent_browser_viewers: Arc::new(std::sync::Mutex::new(HashMap::new())),
            agent_browser_timers: Arc::new(std::sync::Mutex::new(HashMap::new())),
            control_grace: AGENT_BROWSER_CONTROL_GRACE,
            reclaim_idle: RECLAIM_IDLE,
            agent_browser_activity: Arc::new(std::sync::Mutex::new(HashMap::new())),
            event_tx,
            agent_session_event_tx,
            embed_consult_reply_tx,
            pending_embed_kitik_auth: Arc::new(std::sync::Mutex::new(HashMap::new())),
            event_history: Arc::new(std::sync::Mutex::new(VecDeque::with_capacity(
                EVENT_HISTORY_LIMIT,
            ))),
            next_event_seq: Arc::new(AtomicU64::new(initial_seq)),
            webhook_sink: std::sync::OnceLock::new(),
            mode: Arc::new(std::sync::Mutex::new(HashMap::new())),
            db,
            persisted_terminals: Arc::new(Mutex::new(persisted_terminals)),
            transcript_subs: Arc::new(std::sync::Mutex::new(HashMap::new())),
            next_transcript_sub_id: Arc::new(AtomicU64::new(1)),
            pending_openers: Arc::new(std::sync::Mutex::new(HashMap::new())),
            pending_channel_replies: Arc::new(std::sync::Mutex::new(HashMap::new())),
            bot_routing_guard: Arc::new(std::sync::Mutex::new(
                crate::bot_routing::RoutingCycleGuard::default(),
            )),
            terminal_human_input_at: Arc::new(std::sync::Mutex::new(HashMap::new())),
            terminal_delivered_at: Arc::new(std::sync::Mutex::new(HashMap::new())),
            terminal_msg_wait_at: Arc::new(std::sync::Mutex::new(HashMap::new())),
            thread_msg_wait_at: Arc::new(std::sync::Mutex::new(HashMap::new())),
            folder_trust_auto: Arc::new(std::sync::Mutex::new(Default::default())),
            agents_here: Default::default(),
            attach_router: std::sync::OnceLock::new(),
            bot_wake_locks: Arc::new(std::sync::Mutex::new(HashMap::new())),
            bot_woke_at: Arc::new(std::sync::Mutex::new(HashMap::new())),
            bot_wake_watchdogs: Arc::new(std::sync::Mutex::new(HashMap::new())),
            bot_hibernate_watchdogs: Arc::new(std::sync::Mutex::new(HashMap::new())),
            bot_last_freed_bytes: Arc::new(std::sync::Mutex::new(HashMap::new())),
            hibernate_waiters: Arc::new(std::sync::Mutex::new(HashMap::new())),
            sub_session_states: Arc::new(std::sync::Mutex::new(HashMap::new())),
            pending_terminal_switches: Arc::new(std::sync::Mutex::new(HashMap::new())),
            pending_bot_model_switches: Arc::new(std::sync::Mutex::new(HashMap::new())),
            pending_post_wake_controls: Arc::new(std::sync::Mutex::new(HashMap::new())),
            deferred_runtime_switch_tx: std::sync::OnceLock::new(),
            reload_wake_waiters: Arc::new(std::sync::Mutex::new(HashMap::new())),
            wake_timeout: bot_hibernation::DEFAULT_WAKE_TIMEOUT,
            hibernate_timeout: bot_hibernation::DEFAULT_HIBERNATE_TIMEOUT,
            memory_extract_tx: std::sync::OnceLock::new(),
            bloat_recycle_bots: Arc::new(std::sync::Mutex::new(std::collections::HashSet::new())),
            agent_session_disconnect_grace: Arc::new(std::sync::Mutex::new(HashMap::new())),
            next_disconnect_grace_token: Arc::new(AtomicU64::new(0)),
            structured_session_locks: std::sync::Mutex::new(HashMap::new()),
            agent_session_disconnect_grace_duration: Duration::from_secs(60),
            vault_key: std::sync::OnceLock::new(),
            last_machine_agent_seq: Arc::new(std::sync::Mutex::new(HashMap::new())),
            hub_persisted_user_messages: Arc::new(std::sync::Mutex::new(HashMap::new())),
        }
    }

    #[cfg(test)]
    pub(crate) fn set_agent_session_disconnect_grace_for_test(&mut self, duration: Duration) {
        self.agent_session_disconnect_grace_duration = duration;
    }

    /// Return the per-session single-flight lock guarding structured session
    /// start/auto-resume transitions. Never hold a SQLite connection while
    /// awaiting this lock.
    pub(crate) fn structured_session_lock(&self, session_id: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut locks = self.structured_session_locks.lock().unwrap();
        locks
            .entry(session_id.to_string())
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
            .clone()
    }

    /// Record a Hub-persisted `UserMessage` text so the node's echoed
    /// `AgentEvent::UserMessage` is suppressed without relying on sequence
    /// collisions. Callers should call this ONLY after `send_to_machine`
    /// succeeds so offline failures cannot poison the echo suppression queue.
    pub(crate) fn record_hub_persisted_user_message(&self, session_id: &str, text: &str) {
        let mut pending = self.hub_persisted_user_messages.lock().unwrap();
        let queue = pending.entry(session_id.to_string()).or_default();
        if queue.len() >= 64 {
            queue.pop_front();
        }
        queue.push_back(text.to_string());
    }

    /// Arm (or re-arm) the keepalive disconnect grace timer for `machine_id`,
    /// returning the monotonic generation token assigned to this timer.
    fn arm_agent_session_disconnect_grace_timer(&self, machine_id: &str) -> u64 {
        let token = self
            .next_disconnect_grace_token
            .fetch_add(1, Ordering::AcqRel)
            + 1;
        let grace = self.agent_session_disconnect_grace_duration;
        let machines_arc = self.machines.clone();
        let db = self.db.clone();
        let agent_session_event_tx = self.agent_session_event_tx.clone();
        let event_tx = self.event_tx.clone();
        let event_history = self.event_history.clone();
        let next_event_seq = self.next_event_seq.clone();
        let grace_map = self.agent_session_disconnect_grace.clone();
        let mid = machine_id.to_string();

        // Hold `grace_map` across spawn + insert so even a zero-duration timer
        // in tests always observes its own entry when it wakes.
        let mut map = self.agent_session_disconnect_grace.lock().unwrap();
        let handle = tokio::spawn(async move {
            tokio::time::sleep(grace).await;
            {
                let mut map = grace_map.lock().unwrap();
                match map.get(&mid) {
                    Some(entry) if entry.token == token => {
                        map.remove(&mid);
                    }
                    _ => return,
                }
            }
            // If the machine reconnected, ExistingAgentSessions owns reconciliation.
            if machines_arc.lock().await.contains_key(&mid) {
                return;
            }
            // If a newer grace timer was armed while we checked `machines`, yield to it.
            if grace_map.lock().unwrap().contains_key(&mid) {
                return;
            }
            let Ok(db_conn) = db.get() else {
                return;
            };
            match crate::db::agent_sessions::mark_machine_sessions_disconnected_with_interruption(
                &db_conn, &mid,
            ) {
                Ok(outcomes) => {
                    broadcast_disconnected_agent_sessions_raw(
                        &db,
                        &agent_session_event_tx,
                        &event_tx,
                        &event_history,
                        &next_event_seq,
                        outcomes,
                    );
                }
                Err(e) => {
                    tracing::warn!(
                        "Failed to disconnect agent sessions of {} after grace window: {}",
                        mid,
                        e
                    );
                }
            }
        })
        .abort_handle();
        if let Some(prev) = map.insert(
            machine_id.to_string(),
            DisconnectGraceEntry { token, handle },
        ) {
            prev.handle.abort();
        }
        token
    }

    /// Hub startup sweep: find every machine that still owns live structured
    /// sessions (`starting`, `working`, `asked`, `idle`) in SQLite and arm the
    /// disconnect grace timer for each machine not already connected. Prevents
    /// sessions from staying stuck `working` forever after a Hub restart while
    /// a node remains offline.
    pub async fn arm_startup_disconnect_grace(&self) {
        let machine_ids = {
            let Ok(conn) = self.db.get() else {
                tracing::warn!("No DB connection for startup disconnect grace sweep");
                return;
            };
            match crate::db::agent_sessions::distinct_machine_ids_with_live_sessions(&conn) {
                Ok(ids) => ids,
                Err(e) => {
                    tracing::warn!(
                        "Failed to query live structured sessions for startup grace sweep: {}",
                        e
                    );
                    return;
                }
            }
        };
        for machine_id in machine_ids {
            let connected = self.machines.lock().await.contains_key(&machine_id);
            if !connected {
                self.arm_agent_session_disconnect_grace_timer(&machine_id);
            }
        }
    }

    /// Wire the HubRouter so background tasks (e.g. idle Bot hibernation) can see active viewers.
    pub fn set_attach_router(&self, router: Arc<crate::attach_router::HubRouter>) {
        let _ = self.attach_router.set(router);
    }

    /// Subscribe to live agent session events & status updates (for SSE streams).
    pub fn subscribe_agent_session_events(&self) -> broadcast::Receiver<AgentSessionLiveEvent> {
        self.agent_session_event_tx.subscribe()
    }

    /// Subscribe to embed consultation reply notifications (carries `consultation_id`).
    pub fn subscribe_embed_consult_replies(&self) -> broadcast::Receiver<String> {
        self.embed_consult_reply_tx.subscribe()
    }

    /// Wake waiting embed consultation callers when a target Bot replies.
    pub fn notify_embed_consult_replied(&self, consult_id: &str) {
        let _ = self.embed_consult_reply_tx.send(consult_id.to_string());
    }

    /// Broadcast a status change to live agent session SSE subscribers.
    pub fn publish_agent_session_live_status(
        &self,
        session_id: &str,
        status: offdesk_protocol::AgentSessionStatus,
    ) {
        let _ = self.agent_session_event_tx.send(AgentSessionLiveEvent::Status {
            session_id: session_id.to_string(),
            status,
        });
    }

    /// Check whether a member's isolated `KITIK_CONFIG_DIR` is authenticated on `machine_id`.
    pub async fn embed_kitik_auth_status(
        &self,
        machine_id: &str,
        kitik_config_dir: &str,
    ) -> Result<EmbedKitikAuthReply, String> {
        let request_id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        self.pending_embed_kitik_auth
            .lock()
            .unwrap()
            .insert(request_id.clone(), tx);
        if let Err(err) = self
            .send_to_machine(
                machine_id,
                HubToMachine::EmbedKitikAuthStatus {
                    request_id: request_id.clone(),
                    kitik_config_dir: kitik_config_dir.to_string(),
                },
            )
            .await
        {
            self.pending_embed_kitik_auth.lock().unwrap().remove(&request_id);
            return Err(err);
        }
        match tokio::time::timeout(EMBED_KITIK_AUTH_TIMEOUT, rx).await {
            Ok(Ok(reply)) => Ok(reply),
            Ok(Err(_)) => Err("Machine disconnected while checking Kitik auth".to_string()),
            Err(_) => {
                self.pending_embed_kitik_auth.lock().unwrap().remove(&request_id);
                Err("Timed out checking Kitik auth status".to_string())
            }
        }
    }

    /// Start Kitik device-code login inside a member's isolated `KITIK_CONFIG_DIR` on `machine_id`.
    pub async fn embed_kitik_auth_start(
        &self,
        machine_id: &str,
        kitik_config_dir: &str,
        server_url: &str,
    ) -> Result<EmbedKitikAuthReply, String> {
        let request_id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        self.pending_embed_kitik_auth
            .lock()
            .unwrap()
            .insert(request_id.clone(), tx);
        if let Err(err) = self
            .send_to_machine(
                machine_id,
                HubToMachine::EmbedKitikAuthStart {
                    request_id: request_id.clone(),
                    kitik_config_dir: kitik_config_dir.to_string(),
                    server_url: server_url.to_string(),
                },
            )
            .await
        {
            self.pending_embed_kitik_auth.lock().unwrap().remove(&request_id);
            return Err(err);
        }
        match tokio::time::timeout(EMBED_KITIK_AUTH_TIMEOUT, rx).await {
            Ok(Ok(reply)) => Ok(reply),
            Ok(Err(_)) => Err("Machine disconnected while starting Kitik auth".to_string()),
            Err(_) => {
                self.pending_embed_kitik_auth.lock().unwrap().remove(&request_id);
                Err("Timed out starting Kitik auth".to_string())
            }
        }
    }

    /// Atomically provision a member's read-only Kitik CLI credentials on `machine_id`.
    #[allow(clippy::too_many_arguments)]
    pub async fn embed_kitik_auth_provision(
        &self,
        machine_id: &str,
        kitik_config_dir: &str,
        server: &str,
        tenant_id: &str,
        access_token: &str,
        refresh_token: &str,
        access_expires_at: &str,
        scopes: Vec<String>,
        context_name: Option<String>,
    ) -> Result<EmbedKitikAuthReply, String> {
        let request_id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        self.pending_embed_kitik_auth
            .lock()
            .unwrap()
            .insert(request_id.clone(), tx);
        if let Err(err) = self
            .send_to_machine(
                machine_id,
                HubToMachine::EmbedKitikAuthProvision {
                    request_id: request_id.clone(),
                    kitik_config_dir: kitik_config_dir.to_string(),
                    server: server.to_string(),
                    tenant_id: tenant_id.to_string(),
                    access_token: access_token.to_string(),
                    refresh_token: refresh_token.to_string(),
                    access_expires_at: access_expires_at.to_string(),
                    scopes,
                    context_name,
                },
            )
            .await
        {
            self.pending_embed_kitik_auth.lock().unwrap().remove(&request_id);
            return Err(err);
        }
        match tokio::time::timeout(EMBED_KITIK_AUTH_TIMEOUT, rx).await {
            Ok(Ok(reply)) => Ok(reply),
            Ok(Err(_)) => Err("Machine disconnected while provisioning Kitik auth".to_string()),
            Err(_) => {
                self.pending_embed_kitik_auth.lock().unwrap().remove(&request_id);
                Err("Timed out provisioning Kitik auth".to_string())
            }
        }
    }

    /// Subscribe a `/ws/events` client to live transcript deltas for `(machine_id, terminal_id)`.
    /// Returns the subscription id if the caller owns the machine, else `None`.
    pub async fn subscribe_transcript(
        &self,
        user_id: Option<&str>,
        machine_id: &str,
        terminal_id: &str,
        after: Option<String>,
        tx: mpsc::Sender<String>,
    ) -> Option<u64> {
        if let Some(uid) = user_id {
            let owned = self.machines.lock().await.get(machine_id).is_some_and(|m| {
                m.user_id.as_deref() == Some(uid)
            });
            if !owned {
                return None;
            }
        }
        let sub_id = self.next_transcript_sub_id.fetch_add(1, Ordering::Relaxed);
        {
            let mut subs = self.transcript_subs.lock().unwrap();
            subs.entry((machine_id.to_string(), terminal_id.to_string()))
                .or_default()
                .push((sub_id, tx));
        }
        let _ = self
            .send_to_machine(
                machine_id,
                HubToMachine::SubscribeTranscript {
                    terminal_id: terminal_id.to_string(),
                    after,
                },
            )
            .await;
        Some(sub_id)
    }

    /// Unsubscribe a `/ws/events` client; sends `UnsubscribeTranscript` to the machine
    /// when the last subscriber for `(machine_id, terminal_id)` leaves.
    pub async fn unsubscribe_transcript(
        &self,
        machine_id: &str,
        terminal_id: &str,
        sub_id: u64,
    ) {
        let now_empty = {
            let mut subs = self.transcript_subs.lock().unwrap();
            let key = (machine_id.to_string(), terminal_id.to_string());
            if let Some(list) = subs.get_mut(&key) {
                list.retain(|(id, _)| *id != sub_id);
                if list.is_empty() {
                    subs.remove(&key);
                    true
                } else {
                    false
                }
            } else {
                false
            }
        };
        if now_empty {
            let _ = self
                .send_to_machine(
                    machine_id,
                    HubToMachine::UnsubscribeTranscript {
                        terminal_id: terminal_id.to_string(),
                    },
                )
                .await;
        }
    }

    /// Record interactive human typing into `terminal_id` so automatic
    /// `offdesk msg send --wake` nudges do not interrupt mid-sentence input.
    pub fn record_human_input(&self, terminal_id: &str) {
        let now = Instant::now();
        let mut map = self.terminal_human_input_at.lock().unwrap();
        if map.len() > 256 {
            let retain_window = HUMAN_TYPING_GUARD.max(bot_hibernation::HUMAN_INPUT_HIBERNATION_GUARD);
            map.retain(|_, ts| now.saturating_duration_since(*ts) <= retain_window);
        }
        map.insert(terminal_id.to_string(), now);
    }

    /// Whether a person typed into `terminal_id` within the typing guard.
    /// Reserve a terminal for one hub delivery: false if another was typed there in the
    /// last few seconds (the agent hasn't taken the previous line yet), so the caller
    /// leaves its item pending for the next pass.
    pub(crate) fn reserve_delivery_slot(&self, terminal_id: &str) -> bool {
        const GAP: std::time::Duration = std::time::Duration::from_secs(4);
        let mut map = self.terminal_delivered_at.lock().unwrap();
        let now = Instant::now();
        if map.get(terminal_id).is_some_and(|at| now.duration_since(*at) < GAP) {
            return false;
        }
        map.insert(terminal_id.to_string(), now);
        true
    }

    /// Test helper: forget the last delivery into a terminal, as if its gap had passed.
    #[cfg(test)]
    pub(crate) fn clear_delivery_slot(&self, terminal_id: &str) {
        self.terminal_delivered_at.lock().unwrap().remove(terminal_id);
    }

    pub fn human_typing_recently(&self, terminal_id: &str) -> bool {
        self.human_input_within(terminal_id, HUMAN_TYPING_GUARD)
    }

    pub(crate) fn human_input_within(&self, terminal_id: &str, window: Duration) -> bool {
        let map = self.terminal_human_input_at.lock().unwrap();
        map.get(terminal_id)
            .is_some_and(|ts| Instant::now().saturating_duration_since(*ts) <= window)
    }

    pub(crate) fn msg_wait_within(&self, terminal_id: &str, window: Duration) -> bool {
        let map = self.terminal_msg_wait_at.lock().unwrap();
        map.get(terminal_id)
            .is_some_and(|ts| Instant::now().saturating_duration_since(*ts) <= window)
    }

    /// Test helper: forget recorded typing, as if the guard window had passed.
    #[cfg(test)]
    pub(crate) fn clear_human_input(&self, terminal_id: &str) {
        self.terminal_human_input_at.lock().unwrap().remove(terminal_id);
    }

    /// Record an active `offdesk msg wait` poll for a terminal and/or thread.
    pub fn record_msg_wait(&self, waiter_terminal_id: Option<&str>, thread_id: Option<&str>) {
        let now = Instant::now();
        if let Some(tid) = waiter_terminal_id.filter(|s| !s.is_empty()) {
            let mut map = self.terminal_msg_wait_at.lock().unwrap();
            if map.len() > 256 {
                let retain_window = MSG_WAIT_ACTIVE_WINDOW.max(bot_hibernation::MSG_WAIT_HIBERNATION_GUARD);
                map.retain(|_, ts| now.saturating_duration_since(*ts) <= retain_window);
            }
            map.insert(tid.to_string(), now);
        }
        if let Some(th) = thread_id.filter(|s| !s.is_empty()) {
            let mut map = self.thread_msg_wait_at.lock().unwrap();
            if map.len() > 256 {
                map.retain(|_, ts| now.saturating_duration_since(*ts) <= MSG_WAIT_ACTIVE_WINDOW);
            }
            map.insert(th.to_string(), now);
        }
    }

    /// Returns a non-empty suppression reason when a `--wake` PTY injection for
    /// `terminal_id` should be skipped (either a human typed recently, or the
    /// recipient is already polling `offdesk msg wait`).
    pub fn msg_wake_suppression_reason(
        &self,
        terminal_id: &str,
        thread_id: Option<&str>,
    ) -> Option<&'static str> {
        let now = Instant::now();
        {
            let map = self.terminal_human_input_at.lock().unwrap();
            if let Some(ts) = map.get(terminal_id) {
                if now.saturating_duration_since(*ts) <= HUMAN_TYPING_GUARD {
                    return Some("human_typing");
                }
            }
        }
        {
            let map = self.terminal_msg_wait_at.lock().unwrap();
            if let Some(ts) = map.get(terminal_id) {
                if now.saturating_duration_since(*ts) <= MSG_WAIT_ACTIVE_WINDOW {
                    return Some("active_waiter");
                }
            }
        }
        if let Some(th) = thread_id.filter(|s| !s.is_empty()) {
            let map = self.thread_msg_wait_at.lock().unwrap();
            if let Some(ts) = map.get(th) {
                if now.saturating_duration_since(*ts) <= MSG_WAIT_ACTIVE_WINDOW {
                    return Some("active_waiter");
                }
            }
        }
        None
    }

    /// Route a `#channel` group-chat message to `@mentioned` Bots (or the
    /// channel's default Bot when sent by a human with no `@mention`).
    /// Enforces `MAX_GROUP_CHAT_HOPS` so Bot→Bot handoffs cannot loop forever.
    pub async fn route_channel_message(
        &self,
        user_id: &str,
        channel: &str,
        thread_id: &str,
        from_label: &str,
        body: &str,
        hop: u8,
    ) -> Vec<String> {
        if hop > MAX_GROUP_CHAT_HOPS {
            return Vec::new();
        }
        let (sessions, spaces, recent_lines) = {
            let Ok(conn) = self.db.get() else {
                return Vec::new();
            };
            let sessions = crate::db::agent_sessions::find_sessions_by_user(&conn, user_id)
                .unwrap_or_default();
            let spaces = crate::db::spaces::list_spaces(&conn, user_id).unwrap_or_default();
            let recent = crate::db::messages::list_messages(
                &conn,
                user_id,
                crate::db::messages::ListMessagesFilter {
                    to_terminal_id: None,
                    to_label: None,
                    channel: Some(channel),
                    thread_id: None,
                    unread_only: false,
                    limit: 8,
                },
            )
            .unwrap_or_default();
            let lines: Vec<String> = recent
                .into_iter()
                .map(|m| format!("[{}]: {}", m.from_label, m.body))
                .collect();
            (sessions, spaces, lines)
        };

        if sessions.is_empty() {
            return Vec::new();
        }

        let plan = {
            let mut guard = self.bot_routing_guard.lock().unwrap();
            crate::bot_routing::plan_channel_routing(
                &sessions,
                &spaces,
                channel,
                thread_id,
                from_label,
                body,
                hop,
                &mut guard,
            )
        };

        if plan.targets.is_empty() {
            return Vec::new();
        }

        let peer_handles = plan.peer_handles;
        let context_block = if recent_lines.is_empty() {
            String::new()
        } else {
            format!("Recent messages in {channel}:\n{}\n\n", recent_lines.join("\n"))
        };

        let mut routed = Vec::new();
        let matched_space_id = plan.matched_space_id.clone();
        let matched_space_name = plan.matched_space_name.clone();
        for target in plan.targets {
            let bot = target.session;
            let coordinator_directory_block = if bot.is_coordinator {
                let target_space_id = bot
                    .space_id
                    .as_deref()
                    .or(matched_space_id.as_deref());
                if let (Some(sid), Ok(conn)) = (target_space_id, self.db.get()) {
                    let space_label = matched_space_name
                        .as_deref()
                        .unwrap_or(channel.trim_start_matches('#'));
                    crate::db::space_coordinator::list_space_bot_directory(&conn, user_id, sid)
                        .ok()
                        .map(|entries| {
                            crate::db::space_coordinator::format_space_directory_block(
                                space_label,
                                &entries,
                            )
                        })
                } else {
                    None
                }
            } else {
                None
            };

            if target.needs_resume {
                let session_lock = self.structured_session_lock(&bot.id);
                let _session_guard = session_lock.lock().await;
                let resume_prep = {
                    let Ok(conn) = self.db.get() else {
                        continue;
                    };
                    let Ok(Some(fresh_bot)) =
                        crate::db::agent_sessions::find_session(&conn, &bot.id)
                    else {
                        continue;
                    };
                    if !is_structured_session_inactive(&fresh_bot.status) {
                        None
                    } else {
                        let prev_status =
                            crate::db::agent_sessions::status_from_name(&fresh_bot.status);
                        let prev_cursor_seq = fresh_bot.provider_session_cursor_seq.max(0) as u64;
                        let mut replay_watermark: Option<u64> = None;
                        let handle = crate::bot_routing::effective_bot_handle(&fresh_bot);
                        let mut system_prompt_extra =
                            crate::db::bot_items::build_bot_system_prompt_extra(
                                fresh_bot.soul_md.as_deref(),
                                fresh_bot.memory_md.as_deref(),
                                &fresh_bot.cwd,
                                Some(&handle),
                            );
                        if let Some(ref dir_block) = coordinator_directory_block {
                            system_prompt_extra = Some(match system_prompt_extra {
                                Some(existing) => format!("{existing}\n\n{dir_block}"),
                                None => dir_block.clone(),
                            });
                        }
                        if fresh_bot.acp_session_id.is_none() {
                            if let Ok(Some((replay_ctx, watermark))) =
                                crate::db::agent_sessions::build_lost_session_replay_context(
                                    &conn,
                                    &fresh_bot.id,
                                    16_384,
                                )
                            {
                                let _ = crate::db::agent_sessions::update_provider_session_cursor(
                                    &conn,
                                    &fresh_bot.id,
                                    None,
                                    watermark,
                                );
                                replay_watermark = Some(watermark);
                                system_prompt_extra = Some(match system_prompt_extra {
                                    Some(existing) => format!("{replay_ctx}\n\n{existing}"),
                                    None => replay_ctx,
                                });
                            }
                        }
                        let env_vars = build_structured_session_env_vars(
                            &conn,
                            user_id,
                            &fresh_bot.cwd,
                            &fresh_bot.id,
                            self.effective_vault_key(None),
                            None,
                        );
                        // Persist Starting + reset incarnation machine seq BEFORE sending.
                        let _ = crate::db::agent_sessions::reset_machine_seq(&conn, &fresh_bot.id);
                        let _ = crate::db::agent_sessions::set_status(
                            &conn,
                            &fresh_bot.id,
                            offdesk_protocol::AgentSessionStatus::Starting,
                        );
                        Some((
                            fresh_bot,
                            prev_status,
                            prev_cursor_seq,
                            replay_watermark,
                            env_vars,
                            system_prompt_extra,
                        ))
                    }
                };
                if let Some((
                    fresh_bot,
                    prev_status,
                    prev_cursor_seq,
                    replay_watermark,
                    env_vars,
                    system_prompt_extra,
                )) = resume_prep
                {
                    let resume_model_id = fresh_bot
                        .current_model_id
                        .clone()
                        .or_else(|| fresh_bot.requested_model_id.clone());
                    let resumed = self
                        .send_to_machine(
                            &fresh_bot.machine_id,
                            HubToMachine::AgentSessionStart {
                                session_id: fresh_bot.id.clone(),
                                agent_kind: crate::db::agent_sessions::kind_from_name(
                                    &fresh_bot.agent_kind,
                                ),
                                cwd: fresh_bot.cwd.clone(),
                                auto_run: fresh_bot.auto_run,
                                resume_acp_session_id: fresh_bot.acp_session_id.clone(),
                                model_id: resume_model_id,
                                initial_seq: Some(fresh_bot.last_event_seq.max(0) as u64),
                                env_vars,
                                system_prompt_extra,
                                sandbox: None,
                            },
                        )
                        .await
                        .is_ok();
                    if !resumed {
                        if let Ok(conn) = self.db.get() {
                            let _ = crate::db::agent_sessions::set_status(
                                &conn,
                                &fresh_bot.id,
                                prev_status,
                            );
                            if replay_watermark.is_some() {
                                let _ = crate::db::agent_sessions::update_provider_session_cursor(
                                    &conn,
                                    &fresh_bot.id,
                                    None,
                                    prev_cursor_seq,
                                );
                            }
                        }
                        continue;
                    }
                    if let Ok(conn) = self.db.get() {
                        if let Ok(Some(updated_row)) =
                            crate::db::agent_sessions::find_session(&conn, &fresh_bot.id)
                        {
                            self.publish_agent_session_updated(
                                user_id,
                                crate::db::agent_sessions::row_to_info(&updated_row),
                            );
                        }
                    }
                }
            }

            let dir_section = coordinator_directory_block
                .as_deref()
                .map(|b| format!("{b}\n\n"))
                .unwrap_or_default();
            let prompt = format!(
                "[Group Chat {channel} | Participants: {}]\n{dir_section}{context_block}[New message from @{from_label}]:\n{body}\n\n\
                 Reply directly for the group chat. Prefix pure status updates with `[status]` (status never wakes other bots); \
                 only @mention another participant when asking a question or handing off work.",
                peer_handles.join(", ")
            );
            {
                let mut map = self.pending_channel_replies.lock().unwrap();
                map.insert(
                    bot.id.clone(),
                    PendingChannelReply {
                        user_id: user_id.to_string(),
                        channel: channel.to_string(),
                        thread_id: thread_id.to_string(),
                        bot_title: bot.title.clone(),
                        hop,
                        buffer: String::new(),
                    },
                );
            }
            let checkpoint_key = self
                .db
                .get()
                .ok()
                .and_then(|conn| crate::db::agent_sessions::next_turn_checkpoint_key(&conn, &bot.id).ok());
            if self
                .send_to_machine(
                    &bot.machine_id,
                    HubToMachine::AgentSessionPrompt {
                        session_id: bot.id.clone(),
                        text: prompt,
                        system_prompt_delta: None,
                        checkpoint_key,
                    },
                )
                .await
                .is_ok()
            {
                routed.push(bot.title.clone());
            } else {
                self.pending_channel_replies.lock().unwrap().remove(&bot.id);
            }
        }
        routed
    }

    pub fn subscribe_events(&self) -> broadcast::Receiver<EventEnvelope> {
        self.event_tx.subscribe()
    }

    /// Subscribe to live events from the current head without replaying historical
    /// `event_history` frames. Used when a browser opens `/ws/events` without an explicit
    /// `after_seq` cursor so fresh page loads never replay up to 1,024 stale
    /// `AgentSessionEvent` streaming chunks.
    pub fn subscribe_events_live(&self, _user_id: &str) -> EventSubscription {
        EventSubscription {
            replay: Vec::new(),
            receiver: self.event_tx.subscribe(),
            requires_resync: false,
        }
    }

    pub fn subscribe_public_events_live(&self) -> EventSubscription {
        EventSubscription {
            replay: Vec::new(),
            receiver: self.event_tx.subscribe(),
            requires_resync: false,
        }
    }

    pub fn subscribe_events_after(&self, user_id: &str, after_seq: u64) -> EventSubscription {
        self.build_event_subscription(Some(user_id), after_seq)
    }

    pub fn subscribe_public_events_after(&self, after_seq: u64) -> EventSubscription {
        self.build_event_subscription(None, after_seq)
    }

    /// Register a machine connection. Returns (conn_id, cmd_receiver).
    pub async fn register_machine(
        &self,
        info: MachineInfo,
        user_id: Option<String>,
    ) -> (String, mpsc::Receiver<HubToMachine>) {
        self.register_machine_with_capabilities(info, user_id, Vec::new())
            .await
    }

    /// Register a machine that declared capabilities in its Register message.
    pub async fn register_machine_with_capabilities(
        &self,
        info: MachineInfo,
        user_id: Option<String>,
        capabilities: Vec<String>,
    ) -> (String, mpsc::Receiver<HubToMachine>) {
        let (cmd_tx, cmd_rx) = mpsc::channel(256);
        let machine_id = info.id.clone();
        let conn_id = uuid::Uuid::new_v4().to_string();
        // It says again which terminals have an agent
        self.agents_here.lock().unwrap().retain(|_, machine| *machine != machine_id);

        let supports_agent_session_keepalive = capabilities
            .iter()
            .any(|c| c == offdesk_protocol::AGENT_SESSION_KEEPALIVE_CAPABILITY);

        // Cancel any pending disconnect grace timer for this machine — it reconnected in time.
        if let Some(entry) = self
            .agent_session_disconnect_grace
            .lock()
            .unwrap()
            .remove(&machine_id)
        {
            entry.handle.abort();
        }

        let conn = MachineConnection {
            preview_lifetime: tokio_util::sync::CancellationToken::new(),
            conn_id: conn_id.clone(),
            connected_at_ms: now_ms(),
            started_sessions: HashSet::new(),
            info: info.clone(),
            user_id: user_id.clone(),
            cmd_tx,
            terminals: HashMap::new(),
            latest_stats: None,
            capabilities,
            agent_browsers: HashMap::new(),
            version: None,
            installed_agents: Vec::new(),
            latest_model_usage: None,
            terminal_memory_bytes: HashMap::new(),
        };

        {
            let mut machines = self.machines.lock().await;
            if let Some(old_conn) = machines.insert(machine_id.clone(), conn) {
                old_conn.preview_lifetime.cancel();
                // The new connection reports its own browsers
                // (ExistingAgentBrowsers); drop the old connection's.
                self.drop_agent_browsers(&machine_id, &old_conn);
                // A reconnecting machine can register its new connection
                // before the old connection's disconnect is detected; the
                // later unregister_machine then no-ops on the conn_id
                // mismatch and never stashes the old terminals. Stash them
                // here so ExistingTerminals reconciliation can restore their
                // workspace-group assignments and hub-authoritative titles.
                if !old_conn.terminals.is_empty() {
                    let unreachable: Vec<TerminalInfo> = old_conn
                        .terminals
                        .into_values()
                        .map(|t| TerminalInfo {
                            reachable: false,
                            ..t
                        })
                        .collect();
                    self.persisted_terminals
                        .lock()
                        .await
                        .insert(machine_id.clone(), unreachable);
                }
            }
        }

        // Legacy nodes kill their AcpManager on WS drop, so reconcile their stale
        // live sessions immediately on register. Keepalive-capable nodes keep
        // running processes alive across brief WS drops and report them via
        // `MachineToHub::ExistingAgentSessions` right after replaying buffered events.
        if !supports_agent_session_keepalive {
            if let Ok(db_conn) = self.db.get() {
                if let Ok(outcomes) =
                    crate::db::agent_sessions::mark_machine_sessions_disconnected_with_interruption(
                        &db_conn,
                        &machine_id,
                    )
                {
                    self.broadcast_disconnected_agent_sessions(outcomes);
                }
            }
        }

        self.send_event(user_id, BrowserEvent::MachineOnline { machine: info });

        // Replay active browser transcript subscriptions onto the newly connected
        // node so restarting/reconnecting `offdesk-node` never drops open chats out
        // of `TranscriptWatcher` (especially when a host has >24 terminals).
        let resub_terminals: Vec<String> = {
            let subs = self.transcript_subs.lock().unwrap();
            subs.keys()
                .filter(|(mid, _)| mid == &machine_id)
                .map(|(_, tid)| tid.clone())
                .collect()
        };
        for tid in resub_terminals {
            let _ = self
                .send_to_machine(
                    &machine_id,
                    HubToMachine::SubscribeTranscript {
                        terminal_id: tid,
                        after: None,
                    },
                )
                .await;
        }

        (conn_id, cmd_rx)
    }

    /// Resolve an authorized, capable node connection for each new preview stream.
    pub async fn preview_connection(
        &self,
        user: &str,
        machine: &str,
    ) -> Option<(String, mpsc::Sender<HubToMachine>, tokio_util::sync::CancellationToken)> {
        let machines = self.machines.lock().await;
        let conn = machines.get(machine)?;
        if !connection_visible_to(conn, user)
            || !conn.capabilities.iter().any(|c| c == offdesk_protocol::preview::CAPABILITY)
        {
            return None;
        }
        Some((conn.conn_id.clone(), conn.cmd_tx.clone(), conn.preview_lifetime.child_token()))
    }

    /// Whether the connected machine declared `capability` in its Register.
    /// Unknown/disconnected machines report false, so optional wire features
    /// (e.g. deflate-raw-v1) stay off unless both sides opted in.
    pub async fn machine_supports(&self, machine_id: &str, capability: &str) -> bool {
        self.machines
            .lock()
            .await
            .get(machine_id)
            .map(|conn| conn.capabilities.iter().any(|c| c == capability))
            .unwrap_or(false)
    }

    /// Unregister a machine when it disconnects. Only removes if conn_id matches.
    /// Returns true if this connection was the active one and was removed.
    /// Terminals are preserved as unreachable (moved to persisted_terminals) instead of being destroyed.
    pub async fn unregister_machine(&self, machine_id: &str, conn_id: &str) -> bool {
        let mut machines = self.machines.lock().await;
        let should_remove = machines
            .get(machine_id)
            .map(|c| c.conn_id == conn_id)
            .unwrap_or(false);
        if !should_remove {
            return false;
        }
        if let Some(conn) = machines.remove(machine_id) {
            conn.preview_lifetime.cancel();
            let target_user_id = conn.user_id.clone();
            self.drop_agent_browsers(machine_id, &conn);

            let supports_agent_session_keepalive = conn
                .capabilities
                .iter()
                .any(|c| c == offdesk_protocol::AGENT_SESSION_KEEPALIVE_CAPABILITY);

            if supports_agent_session_keepalive {
                // Keepalive-capable nodes hold agent processes across brief WS drops
                // (e.g. Hub blue-green switch or network blip). Defer marking sessions
                // disconnected until the grace window expires without a reconnect.
                self.arm_agent_session_disconnect_grace_timer(machine_id);
            } else if let Ok(db_conn) = self.db.get() {
                // Legacy nodes kill agent processes on WS drop: disconnect immediately.
                match crate::db::agent_sessions::mark_machine_sessions_disconnected_with_interruption(
                    &db_conn, machine_id,
                ) {
                    Ok(outcomes) => {
                        self.broadcast_disconnected_agent_sessions(outcomes);
                    }
                    Err(e) => {
                        tracing::warn!(
                            "Failed to disconnect agent sessions of {}: {}",
                            machine_id,
                            e
                        )
                    }
                }
            }

            // Its agent runs are Gone until it comes back (the same agent still in the
            // terminal then carries a run on)
            self.end_machine_runs(target_user_id.clone(), machine_id);
            // Fail any in-flight hibernating/waking RPCs for this machine while preserving
            // already-hibernated Bots as hibernated across disconnects/reconnects.
            self.on_machine_disconnected_hibernation(machine_id);

            // Move terminals to persisted_terminals instead of destroying them
            if !conn.terminals.is_empty() {
                let unreachable_terminals: Vec<TerminalInfo> = conn
                    .terminals
                    .values()
                    .map(|t| TerminalInfo {
                        reachable: false,
                        ..t.clone()
                    })
                    .collect();

                // Send reachable_changed events for each terminal
                for terminal in &unreachable_terminals {
                    self.send_event(
                        target_user_id.clone(),
                        BrowserEvent::TerminalReachableChanged {
                            machine_id: machine_id.to_string(),
                            terminal_id: terminal.id.clone(),
                            reachable: false,
                        },
                    );
                }

                self.persisted_terminals
                    .lock()
                    .await
                    .insert(machine_id.to_string(), unreachable_terminals);
            }

            self.send_event(
                target_user_id,
                BrowserEvent::MachineOffline {
                    machine_id: machine_id.to_string(),
                },
            );
            return true;
        }
        false
    }

    /// Terminals were destroyed: close the agent browsers they opened.
    ///
    /// Only browsers whose `opener_terminal_id` names a destroyed terminal are
    /// closed; tabs without an opener are never touched. This is the hub's own
    /// action, so it does not go through the HTTP route's `user_in_control`
    /// check: a person controlling the tab does not keep it alive. The close
    /// is fire-and-forget (the node's reply carries an unknown request id and
    /// is ignored); the node's `AgentBrowserDestroyed` then removes the
    /// browser, its control state and activity like any normal close. Takes
    /// the connection by reference so callers may hold the `machines` lock.
    fn close_browsers_of_terminals(
        &self,
        machine_id: &str,
        conn: &MachineConnection,
        terminal_ids: &[&str],
    ) {
        for browser in conn.agent_browsers.values() {
            let Some(opener) = browser.opener_terminal_id.as_deref() else {
                continue;
            };
            if !terminal_ids.contains(&opener) {
                continue;
            }
            let cmd_tx = conn.cmd_tx.clone();
            let machine_id = machine_id.to_string();
            let browser_id = browser.id.clone();
            tokio::spawn(async move {
                let request = HubToMachine::AgentBrowser {
                    request_id: uuid::Uuid::new_v4().to_string(),
                    command: offdesk_protocol::AgentBrowserCommand::Close {
                        browser_id: browser_id.clone(),
                    },
                };
                if cmd_tx.send(request).await.is_err() {
                    tracing::debug!(
                        machine_id = %machine_id,
                        browser_id = %browser_id,
                        "could not close agent browser of a destroyed terminal: machine offline"
                    );
                }
            });
        }
    }

    /// A machine connection ended: its agent browsers are gone from the UI's
    /// point of view, viewers are told, and its pending agent browser
    /// requests fail now rather than after their timeout.
    fn drop_agent_browsers(&self, machine_id: &str, conn: &MachineConnection) {
        self.agent_browser_activity
            .lock()
            .unwrap()
            .retain(|(machine, _), _| machine != machine_id);
        for browser_id in conn.agent_browsers.keys() {
            self.send_event(
                conn.user_id.clone(),
                BrowserEvent::AgentBrowserDestroyed {
                    machine_id: machine_id.to_string(),
                    browser_id: browser_id.clone(),
                },
            );
        }
        self.streams.destroy_machine(machine_id);
        let request_ids: Vec<String> = {
            let mut requests = self.agent_browser_requests.lock().unwrap();
            let ids: Vec<String> = requests
                .iter()
                .filter(|(_, machine)| machine.as_str() == machine_id)
                .map(|(id, _)| id.clone())
                .collect();
            for id in &ids {
                requests.remove(id);
            }
            ids
        };
        if !request_ids.is_empty() {
            // Dropping the senders wakes the waiting requests with "machine
            // disconnected". `pending` is a tokio mutex; don't block on it.
            let pending = self.pending.clone();
            tokio::spawn(async move {
                let mut pending = pending.lock().await;
                for id in request_ids {
                    pending.remove(&id);
                }
            });
        }
    }

    /// Permanently forget a machine owned by `user_id`: drop any live
    /// connection (so the WS handler's later unregister no-ops), delete the
    /// DB row (cascade tabs/sessions/bookmarks), and broadcast MachineRemoved.
    /// Returns Ok(false) when the row is missing or belongs to someone else.
    pub async fn remove_machine(&self, user_id: &str, machine_id: &str) -> Result<bool, String> {
        {
            let conn = self.db.get().map_err(|error| error.to_string())?;
            let owned = crate::db::machines::find_machine_by_id(&conn, machine_id)
                .map_err(|error| error.to_string())?
                .is_some_and(|row| row.user_id == user_id);
            if !owned {
                return Ok(false);
            }
        }

        // Drop the live connection first so cmd_tx close tears the WS down
        // and unregister_machine later no-ops on a missing conn.
        {
            let mut machines = self.machines.lock().await;
            if let Some(conn) = machines.remove(machine_id) {
                conn.preview_lifetime.cancel();
            }
        }
        self.persisted_terminals.lock().await.remove(machine_id);
        self.clear_machine_mode(user_id, machine_id);

        {
            let conn = self.db.get().map_err(|error| error.to_string())?;
            crate::db::machines::delete_machine(&conn, machine_id)
                .map_err(|error| error.to_string())?;
        }

        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::MachineRemoved {
                machine_id: machine_id.to_string(),
            },
        );
        Ok(true)
    }

    fn clear_machine_mode(&self, user_id: &str, machine_id: &str) {
        let mut mode_by_user = self.mode.lock().unwrap();
        let mut empty = false;
        if let Some(mode) = mode_by_user.get_mut(user_id) {
            mode.control_leases.remove(machine_id);
            for stashed in mode.released_leases.values_mut() {
                stashed.retain(|id| id != machine_id);
            }
            mode.released_leases.retain(|_, values| !values.is_empty());
            empty = mode.connected_devices.is_empty()
                && mode.control_leases.is_empty()
                && mode.released_leases.is_empty();
        }
        if empty {
            mode_by_user.remove(user_id);
        }
    }

    /// List all online machines
    pub async fn list_machines(&self) -> Vec<MachineInfo> {
        self.machines
            .lock()
            .await
            .values()
            .map(|c| c.info.clone())
            .collect()
    }

    pub async fn list_machines_for_user(&self, user_id: &str) -> Vec<MachineInfo> {
        self.machines
            .lock()
            .await
            .values()
            .filter(|conn| connection_visible_to(conn, user_id))
            .map(|conn| conn.info.clone())
            .collect()
    }

    /// Record the version a node reported when it registered.
    pub async fn set_machine_version(&self, machine_id: &str, version: Option<String>) {
        if let Some(conn) = self.machines.lock().await.get_mut(machine_id) {
            conn.version = version;
        }
    }

    /// The user's online machines with the version each node reported.
    pub async fn machine_versions_for_user(&self, user_id: &str) -> Vec<(MachineInfo, Option<String>)> {
        self.machines
            .lock()
            .await
            .values()
            .filter(|conn| connection_visible_to(conn, user_id))
            .map(|conn| (conn.info.clone(), conn.version.clone()))
            .collect()
    }

    /// Online machines first, then every other machine this user has
    /// registered (including ones that never connected).
    pub async fn list_known_machines_for_user(&self, user_id: &str) -> Vec<MachineInfo> {
        let mut machines = self.list_machines_for_user(user_id).await;
        append_missing_db_machines(&self.db, user_id, &mut machines);
        machines
    }

    /// List all terminals across all machines (or for a specific machine)
    pub async fn list_terminals(&self, machine_id: Option<&str>) -> Vec<TerminalInfo> {
        let machines = self.machines.lock().await;
        let mut result = Vec::new();
        for (mid, conn) in machines.iter() {
            if let Some(filter) = machine_id {
                if mid != filter {
                    continue;
                }
            }
            result.extend(conn.terminals.values().cloned());
        }
        result
    }

    pub async fn list_terminals_for_user(
        &self,
        user_id: &str,
        machine_id: Option<&str>,
    ) -> Vec<TerminalInfo> {
        let (mut result, visible_machine_ids) = {
            let machines = self.machines.lock().await;
            let mut result = Vec::new();
            let mut visible_machine_ids = HashSet::new();
            for (mid, conn) in machines.iter() {
                if !connection_visible_to(conn, user_id) {
                    continue;
                }
                visible_machine_ids.insert(mid.clone());
                if let Some(filter) = machine_id {
                    if mid != filter {
                        continue;
                    }
                }
                result.extend(conn.terminals.values().cloned());
            }
            (result, visible_machine_ids)
        };

        let persisted_snapshot: Vec<(String, Vec<TerminalInfo>)> = {
            let persisted = self.persisted_terminals.lock().await;
            persisted
                .iter()
                .filter(|(mid, _)| !visible_machine_ids.contains(*mid))
                .filter(|(mid, _)| {
                    machine_id
                        .map(|filter| filter == mid.as_str())
                        .unwrap_or(true)
                })
                .map(|(mid, terminals)| (mid.clone(), terminals.clone()))
                .collect()
        };
        for (mid, terminals) in persisted_snapshot {
            if self.db_machine_belongs_to_user(user_id, &mid) {
                result.extend(terminals);
            }
        }
        result
    }

    pub async fn user_can_access_machine(&self, user_id: &str, machine_id: &str) -> bool {
        self.machines
            .lock()
            .await
            .get(machine_id)
            .map(|conn| connection_visible_to(conn, user_id))
            .unwrap_or(false)
    }

    pub async fn is_machine_connected(&self, machine_id: &str) -> bool {
        self.machines.lock().await.contains_key(machine_id)
    }

    /// The home folder of a connected machine and the current folder of each of
    /// `terminal_ids` running on it. `None` when the machine is not connected.
    pub async fn machine_home_and_terminal_dirs(
        &self,
        machine_id: &str,
        terminal_ids: &[String],
    ) -> Option<(String, Vec<String>)> {
        let machines = self.machines.lock().await;
        let conn = machines.get(machine_id)?;
        let dirs = terminal_ids
            .iter()
            .filter_map(|id| conn.terminals.get(id))
            .map(|terminal| terminal.cwd.clone())
            .collect();
        Some((conn.info.home_dir.clone(), dirs))
    }

    pub async fn machine_info_for_user(
        &self,
        user_id: &str,
        machine_id: &str,
    ) -> Option<MachineInfo> {
        self.machines
            .lock()
            .await
            .get(machine_id)
            .filter(|conn| connection_visible_to(conn, user_id))
            .map(|conn| conn.info.clone())
    }

    pub async fn user_can_access_terminal(
        &self,
        user_id: &str,
        machine_id: &str,
        terminal_id: &str,
    ) -> bool {
        {
            let machines = self.machines.lock().await;
            if let Some(conn) = machines.get(machine_id) {
                return connection_visible_to(conn, user_id)
                    && conn.terminals.contains_key(terminal_id);
            }
        }
        let terminal_is_persisted = {
            let persisted = self.persisted_terminals.lock().await;
            persisted
                .get(machine_id)
                .map(|terminals| terminals.iter().any(|terminal| terminal.id == terminal_id))
                .unwrap_or(false)
        };
        terminal_is_persisted && self.db_machine_belongs_to_user(user_id, machine_id)
    }

    pub async fn set_terminal_workspace_group(
        &self,
        user_id: &str,
        machine_id: &str,
        terminal_id: &str,
        workspace_group_id: Option<String>,
    ) -> Result<TerminalInfo, String> {
        let mut updated: Option<TerminalInfo> = None;
        let mut previous_group_id: Option<String> = None;
        {
            let mut machines = self.machines.lock().await;
            if let Some(conn) = machines.get_mut(machine_id) {
                if !connection_visible_to(conn, user_id) {
                    return Err("Terminal not found".to_string());
                }
                if let Some(terminal) = conn.terminals.get_mut(terminal_id) {
                    previous_group_id = terminal.workspace_group_id.clone();
                    terminal.workspace_group_id = workspace_group_id.clone();
                    updated = Some(terminal.clone());
                }
            }
        }

        if updated.is_none() {
            let mut persisted = self.persisted_terminals.lock().await;
            if let Some(terminals) = persisted.get_mut(machine_id) {
                if let Some(terminal) = terminals
                    .iter_mut()
                    .find(|terminal| terminal.id == terminal_id)
                {
                    previous_group_id = terminal.workspace_group_id.clone();
                    terminal.workspace_group_id = workspace_group_id.clone();
                    updated = Some(terminal.clone());
                }
            }
        }

        let Some(terminal) = updated else {
            return Err("Terminal not found".to_string());
        };

        {
            let conn = self.db.get().map_err(|e| format!("DB error: {e}"))?;
            crate::db::terminal_sessions::insert(
                &conn,
                &terminal.id,
                &terminal.machine_id,
                &terminal.title,
                &terminal.cwd,
                terminal.cols,
                terminal.rows,
            )
            .map_err(|e| format!("DB error: {e}"))?;
            crate::db::terminal_sessions::assign_workspace_group(
                &conn,
                terminal_id,
                workspace_group_id.as_deref(),
            )
            .map_err(|e| format!("DB error: {e}"))?;
        }

        // Moving the last pane out of a hub-created tab empties it, and an
        // empty one of those is gone as surely as if its pane had closed.
        if let Some(previous_group_id) =
            previous_group_id.filter(|previous| Some(previous) != workspace_group_id.as_ref())
        {
            self.prune_auto_tab_if_empty(Some(user_id), machine_id, &previous_group_id);
        }

        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::TerminalUpdated {
                terminal: terminal.clone(),
            },
        );
        Ok(terminal)
    }

    /// A tab the hub opened for a terminal is only as long-lived as its panes:
    /// when the last one closes (or moves to another tab) the tab goes with it,
    /// the way the client-derived cwd tabs it replaced used to vanish. Tabs the
    /// user created or renamed stay, empty or not.
    fn prune_auto_tab_if_empty(&self, user_id: Option<&str>, machine_id: &str, group_id: &str) {
        let Some(user_id) = user_id else {
            return;
        };
        let Ok(conn) = self.db.get() else {
            return;
        };
        match crate::db::terminal_sessions::count_active_in_workspace_group(&conn, group_id) {
            Ok(0) => {}
            _ => return,
        }
        let deleted = crate::db::workspace_groups::delete_workspace_group_if_auto(
            &conn, user_id, machine_id, group_id,
        );
        if matches!(deleted, Ok(count) if count > 0) {
            if let Err(e) = crate::db::workspace_layouts::delete_workspace_layout(
                &conn, user_id, machine_id, group_id,
            ) {
                tracing::warn!("Failed to drop the pane layout of a closed tab: {}", e);
            }
            drop(conn);
            self.publish_workspace_group_deleted(user_id, machine_id, group_id);
        }
    }

    pub fn publish_workspace_group_created(&self, user_id: &str, group: WorkspaceGroupInfo) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::WorkspaceGroupCreated { group },
        );
    }

    pub fn publish_workspace_group_updated(&self, user_id: &str, group: WorkspaceGroupInfo) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::WorkspaceGroupUpdated { group },
        );
    }

    pub fn publish_workspace_group_deleted(&self, user_id: &str, machine_id: &str, group_id: &str) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::WorkspaceGroupDeleted {
                machine_id: machine_id.to_string(),
                group_id: group_id.to_string(),
            },
        );
    }

    pub fn publish_space_created(&self, user_id: &str, space: SpaceInfo) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::SpaceCreated { space },
        );
    }

    pub fn publish_space_updated(&self, user_id: &str, space: SpaceInfo) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::SpaceUpdated { space },
        );
    }

    pub fn publish_space_deleted(&self, user_id: &str, space_id: &str) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::SpaceDeleted {
                space_id: space_id.to_string(),
            },
        );
    }

    pub fn publish_draft_created(&self, user_id: &str, draft: DraftInfo) {
        self.publish_draft_created_with_present(user_id, draft, false);
    }

    pub fn publish_draft_created_with_present(
        &self,
        user_id: &str,
        draft: DraftInfo,
        present: bool,
    ) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::DraftCreated { draft, present },
        );
    }

    pub fn publish_draft_updated(&self, user_id: &str, draft: DraftInfo) {
        self.publish_draft_updated_with_present(user_id, draft, false);
    }

    pub fn publish_draft_updated_with_present(
        &self,
        user_id: &str,
        draft: DraftInfo,
        present: bool,
    ) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::DraftUpdated { draft, present },
        );
    }

    pub fn publish_draft_deleted(&self, user_id: &str, draft_id: &str) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::DraftDeleted {
                draft_id: draft_id.to_string(),
            },
        );
    }

    pub fn publish_todo_created(&self, user_id: &str, todo: TodoInfo) {
        crate::bridge::wake();
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::TodoCreated { todo },
        );
    }

    pub fn publish_todo_updated(&self, user_id: &str, todo: TodoInfo) {
        crate::bridge::wake();
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::TodoUpdated { todo },
        );
    }

    pub fn publish_todo_deleted(&self, user_id: &str, todo_id: &str) {
        crate::bridge::wake();
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::TodoDeleted {
                todo_id: todo_id.to_string(),
            },
        );
    }

    pub fn publish_workspace_layout_updated(&self, user_id: &str, layout: WorkspaceLayoutInfo) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::WorkspaceLayoutUpdated { layout },
        );
    }

    pub fn publish_agent_session_created(&self, user_id: &str, session: AgentSessionInfo) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::AgentSessionCreated { session },
        );
    }

    pub fn publish_agent_session_updated(&self, user_id: &str, session: AgentSessionInfo) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::AgentSessionUpdated { session },
        );
    }

    pub fn publish_agent_session_destroyed(&self, user_id: &str, session_id: &str) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::AgentSessionDestroyed {
                session_id: session_id.to_string(),
            },
        );
    }

    pub fn publish_agent_session_seen(&self, user_id: &str, session_id: &str, last_seen_seq: u64) {
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::AgentSessionSeen {
                session_id: session_id.to_string(),
                last_seen_seq,
            },
        );
    }

    pub fn publish_settings_updated(
        &self,
        user_id: &str,
        settings: std::collections::HashMap<String, String>,
    ) {
        if settings.is_empty() {
            return;
        }
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::SettingsUpdated { settings },
        );
    }

    /// Keep a connected machine's in-memory info in sync when its production
    /// flag changes (offline machines are rebuilt from the DB at snapshot
    /// time, so they need nothing here).
    pub async fn set_machine_production(&self, machine_id: &str, production: bool) {
        let mut machines = self.machines.lock().await;
        if let Some(conn) = machines.get_mut(machine_id) {
            conn.info.production = production;
        }
    }

    pub async fn clear_workspace_group_assignments(
        &self,
        user_id: &str,
        machine_id: &str,
        group_id: &str,
    ) {
        let mut updated = Vec::new();
        {
            let mut machines = self.machines.lock().await;
            if let Some(conn) = machines.get_mut(machine_id) {
                if connection_visible_to(conn, user_id) {
                    for terminal in conn.terminals.values_mut() {
                        if terminal.workspace_group_id.as_deref() == Some(group_id) {
                            terminal.workspace_group_id = None;
                            updated.push(terminal.clone());
                        }
                    }
                }
            }
        }

        {
            let mut persisted = self.persisted_terminals.lock().await;
            if let Some(terminals) = persisted.get_mut(machine_id) {
                for terminal in terminals.iter_mut() {
                    if terminal.workspace_group_id.as_deref() == Some(group_id) {
                        terminal.workspace_group_id = None;
                        updated.push(terminal.clone());
                    }
                }
            }
        }

        for terminal in updated {
            self.send_event(
                Some(user_id.to_string()),
                BrowserEvent::TerminalUpdated { terminal },
            );
        }
    }

    pub(crate) fn db_machine_belongs_to_user(&self, user_id: &str, machine_id: &str) -> bool {
        self.db
            .get()
            .ok()
            .and_then(|conn| crate::db::machines::find_machine_by_id(&conn, machine_id).ok())
            .flatten()
            .map(|machine| machine.user_id == user_id)
            .unwrap_or(false)
    }

    /// Send a create terminal command to a machine and wait for the response
    pub async fn create_terminal(
        &self,
        machine_id: &str,
        cwd: &str,
        cols: u16,
        rows: u16,
        startup_command: Option<String>,
        opened_by: Option<TerminalOpener>,
    ) -> Result<TerminalInfo, String> {
        self.create_terminal_with(machine_id, cwd, cols, rows, startup_command, opened_by, None)
            .await
    }

    /// `create_terminal`, optionally starting an agent in it (the node builds the command).
    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn create_terminal_with(
        &self,
        machine_id: &str,
        cwd: &str,
        cols: u16,
        rows: u16,
        startup_command: Option<String>,
        opened_by: Option<TerminalOpener>,
        agent_start: Option<offdesk_protocol::AgentStart>,
    ) -> Result<TerminalInfo, String> {
        let request_id = uuid::Uuid::new_v4().to_string();

        // Register pending request
        let rx = self.register_pending(&request_id).await;
        if let Some(opener) = &opened_by {
            self.pending_openers
                .lock()
                .unwrap()
                .insert(request_id.clone(), opener.clone());
        }
        let result = self
            .send_create_terminal(
                machine_id,
                &request_id,
                rx,
                cwd,
                (cols, rows),
                startup_command,
                agent_start,
            )
            .await;
        self.pending_openers.lock().unwrap().remove(&request_id);

        match result? {
            PendingResult::TerminalCreated {
                terminal_id,
                title,
                cwd,
                cols,
                rows,
            } => {
                let terminal = TerminalInfo {
                    id: terminal_id,
                    machine_id: machine_id.to_string(),
                    title,
                    cwd,
                    title_source: Default::default(),
                    workspace_group_id: None,
                    cols,
                    rows,
                    attention: None,
                    reachable: true,
                    opened_by,
                    last_activity_ms: None,
                    last_message_ms: None,
                    last_said: None,
                    custom_title: None,
                };
                Ok(terminal)
            }
            _ => Err("Unexpected response".to_string()),
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn send_create_terminal(
        &self,
        machine_id: &str,
        request_id: &str,
        rx: oneshot::Receiver<Result<PendingResult, String>>,
        cwd: &str,
        (cols, rows): (u16, u16),
        startup_command: Option<String>,
        agent_start: Option<offdesk_protocol::AgentStart>,
    ) -> Result<PendingResult, String> {
        let request_id = request_id.to_string();

        // Send command to machine
        let cmd_tx = {
            let machines = self.machines.lock().await;
            let Some(conn) = machines.get(machine_id) else {
                drop(machines);
                self.remove_pending(&request_id).await;
                return Err(format!("Machine {} not found", machine_id));
            };
            conn.cmd_tx.clone()
        };
        if let Err(_error) = cmd_tx
            .send(HubToMachine::CreateTerminal {
                request_id: request_id.clone(),
                cwd: cwd.to_string(),
                cols,
                rows,
                startup_command,
                agent_start,
            })
            .await
        {
            self.remove_pending(&request_id).await;
            return Err("Machine disconnected".to_string());
        }

        // Wait for response with timeout
        let result = match tokio::time::timeout(std::time::Duration::from_secs(10), rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => {
                self.remove_pending(&request_id).await;
                return Err("Machine disconnected".to_string());
            }
            Err(_) => {
                self.remove_pending(&request_id).await;
                return Err("Timeout waiting for terminal creation".to_string());
            }
        };
        result
    }

    /// Destroy a terminal on a machine
    pub async fn destroy_terminal(
        &self,
        machine_id: &str,
        terminal_id: &str,
    ) -> Result<(), String> {
        let cmd_tx = {
            let machines = self.machines.lock().await;
            let Some(conn) = machines.get(machine_id) else {
                return Err(format!("Machine {} not found", machine_id));
            };
            conn.cmd_tx.clone()
        };
        cmd_tx
            .send(HubToMachine::DestroyTerminal {
                terminal_id: terminal_id.to_string(),
            })
            .await
            .map_err(|_| "Machine disconnected".to_string())?;
        Ok(())
    }

    /// Check if a terminal has a foreground process running
    pub async fn check_foreground_process(
        &self,
        machine_id: &str,
        terminal_id: &str,
    ) -> Result<(bool, Option<String>), String> {
        let request_id = uuid::Uuid::new_v4().to_string();

        let rx = self.register_pending(&request_id).await;

        // Send command; clean up pending entry on failure
        {
            let machines = self.machines.lock().await;
            let conn = match machines.get(machine_id) {
                Some(c) => c,
                None => {
                    self.pending.lock().await.remove(&request_id);
                    return Err(format!("Machine {} not found", machine_id));
                }
            };
            if conn
                .cmd_tx
                .send(HubToMachine::CheckForegroundProcess {
                    request_id: request_id.clone(),
                    terminal_id: terminal_id.to_string(),
                })
                .await
                .is_err()
            {
                self.pending.lock().await.remove(&request_id);
                return Err("Machine disconnected".to_string());
            }
        }

        // Wait for response; clean up pending entry on timeout/disconnect
        let result = match tokio::time::timeout(std::time::Duration::from_secs(5), rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => {
                self.pending.lock().await.remove(&request_id);
                return Err("Machine disconnected".to_string());
            }
            Err(_) => {
                self.pending.lock().await.remove(&request_id);
                return Err("Timeout".to_string());
            }
        };

        match result? {
            PendingResult::ForegroundProcessResult {
                has_foreground_process,
                process_name,
            } => Ok((has_foreground_process, process_name)),
            _ => Err("Unexpected response".to_string()),
        }
    }

    /// Store (or refresh) one agent browser and tell the UIs.
    async fn upsert_agent_browser(&self, machine_id: &str, mut browser: AgentBrowserInfo) {
        browser.machine_id = Some(machine_id.to_string());
        let (user_id, was_known) = {
            let mut machines = self.machines.lock().await;
            let Some(conn) = machines.get_mut(machine_id) else {
                return;
            };
            // Control belongs to the hub: whatever the node reports, keep it.
            if let Some(known) = conn.agent_browsers.get(&browser.id) {
                browser.controller = known.controller;
                browser.controller_device_id = known.controller_device_id.clone();
                browser.controller_since = known.controller_since;
                browser.handoff = known.handoff.clone();
                browser.reclaimed = known.reclaimed.clone();
            }
            let previous = conn
                .agent_browsers
                .insert(browser.id.clone(), browser.clone());
            if previous.as_ref() == Some(&browser) {
                return;
            }
            (conn.user_id.clone(), previous.is_some())
        };
        // The phone viewport is a person's. Left over (the hub restarted, or a
        // take and a release crossed), it would skew the agent's coordinates.
        if browser.controller == AgentBrowserController::Agent
            && browser.view == Some(AgentBrowserView::Mobile)
        {
            self.set_agent_browser_view(machine_id, &browser.id, AgentBrowserView::Desktop)
                .await;
        }
        self.send_event(
            user_id,
            if was_known {
                BrowserEvent::AgentBrowserUpdated { browser }
            } else {
                BrowserEvent::AgentBrowserCreated { browser }
            },
        );
    }

    /// The node's full list after (re)connecting: diff against what we know.
    async fn replace_agent_browsers(&self, machine_id: &str, browsers: Vec<AgentBrowserInfo>) {
        let ids: HashSet<String> = browsers.iter().map(|b| b.id.clone()).collect();
        let (user_id, gone) = {
            let mut machines = self.machines.lock().await;
            let Some(conn) = machines.get_mut(machine_id) else {
                return;
            };
            let gone: Vec<String> = conn
                .agent_browsers
                .keys()
                .filter(|id| !ids.contains(*id))
                .cloned()
                .collect();
            for id in &gone {
                conn.agent_browsers.remove(id);
                self.forget_activity(machine_id, id);
            }
            (conn.user_id.clone(), gone)
        };
        for browser_id in gone {
            self.send_event(
                user_id.clone(),
                BrowserEvent::AgentBrowserDestroyed {
                    machine_id: machine_id.to_string(),
                    browser_id,
                },
            );
        }
        for browser in browsers {
            self.upsert_agent_browser(machine_id, browser).await;
        }
        // Screencasts do not survive a reconnect: restart the watched ones.
        let actions = self
            .streams
            .resync_machine(machine_id, &|id| ids.contains(id));
        for (browser_id, action) in actions {
            self.send_node_action(machine_id, &browser_id, action).await;
        }
    }

    /// Live agent browsers of one of `user_id`'s machines.
    pub async fn list_agent_browsers_for_user(
        &self,
        user_id: &str,
        machine_id: &str,
    ) -> Vec<AgentBrowserInfo> {
        let machines = self.machines.lock().await;
        machines
            .get(machine_id)
            .filter(|conn| connection_visible_to(conn, user_id))
            .map(|conn| conn.agent_browsers.values().cloned().collect())
            .unwrap_or_default()
    }

    /// Whether the machine is connected and has this agent browser.
    pub async fn agent_browser_exists(&self, machine_id: &str, browser_id: &str) -> bool {
        self.machines
            .lock()
            .await
            .get(machine_id)
            .map(|conn| conn.agent_browsers.contains_key(browser_id))
            .unwrap_or(false)
    }

    /// One agent browser as the hub knows it (with its control state).
    pub async fn agent_browser_info(
        &self,
        machine_id: &str,
        browser_id: &str,
    ) -> Option<AgentBrowserInfo> {
        self.machines
            .lock()
            .await
            .get(machine_id)
            .and_then(|conn| conn.agent_browsers.get(browser_id).cloned())
    }

    /// Overlay the hub-owned control fields onto infos the node reported.
    pub async fn overlay_agent_browser_control(
        &self,
        machine_id: &str,
        infos: &mut [AgentBrowserInfo],
    ) {
        let machines = self.machines.lock().await;
        let Some(conn) = machines.get(machine_id) else {
            return;
        };
        for info in infos {
            if let Some(known) = conn.agent_browsers.get(&info.id) {
                info.controller = known.controller;
                info.controller_device_id = known.controller_device_id.clone();
                info.controller_since = known.controller_since;
                info.handoff = known.handoff.clone();
                info.reclaimed = known.reclaimed.clone();
            }
        }
    }

    /// Ask the node to lay the page out for `view`.
    async fn set_agent_browser_view(
        &self,
        machine_id: &str,
        browser_id: &str,
        view: AgentBrowserView,
    ) {
        let msg = HubToMachine::AgentBrowserSetView {
            browser_id: browser_id.to_string(),
            view,
        };
        let _ = self.send_to_machine(machine_id, msg).await;
    }

    /// Apply a control change and tell the UIs. `None` when the browser is
    /// unknown. Taking is last-writer-wins between devices.
    pub async fn change_agent_browser_control(
        self: &Arc<Self>,
        machine_id: &str,
        browser_id: &str,
        change: ControlChange,
    ) -> Option<AgentBrowserInfo> {
        let info = self
            .apply_agent_browser_control(machine_id, browser_id, change)
            .await?;
        self.reconcile_control_timer(machine_id, browser_id).await;
        Some(info)
    }

    /// Override the auto-release grace period (tests).
    #[cfg(test)]
    fn with_control_grace(mut self, grace: Duration) -> Self {
        self.control_grace = grace;
        self
    }

    /// Override the reclaim idle window (tests).
    #[cfg(test)]
    fn with_reclaim_idle(mut self, idle: Duration) -> Self {
        self.reclaim_idle = idle;
        self
    }

    fn forget_activity(&self, machine_id: &str, browser_id: &str) {
        self.agent_browser_activity
            .lock()
            .unwrap()
            .remove(&(machine_id.to_string(), browser_id.to_string()));
    }

    /// The agent takes control back. Atomic: the idle check and the switch
    /// happen under the same `machines` lock that `agent_browser_input` holds
    /// when it records activity, so no input can land in between. `None` when
    /// the browser is unknown.
    pub async fn reclaim_agent_browser_control(
        self: &Arc<Self>,
        machine_id: &str,
        browser_id: &str,
        reason: String,
        force: bool,
    ) -> Option<ReclaimOutcome> {
        let now = now_ms();
        let (user_id, info, changed) = {
            let mut machines = self.machines.lock().await;
            let conn = machines.get_mut(machine_id)?;
            let user_id = conn.user_id.clone();
            let browser = conn.agent_browsers.get_mut(browser_id)?;
            let before = browser.clone();
            if browser.controller == AgentBrowserController::Agent {
                browser.handoff = None;
            } else {
                if !force {
                    let key = (machine_id.to_string(), browser_id.to_string());
                    let last = self.agent_browser_activity.lock().unwrap().get(&key).copied();
                    if let Some(elapsed) = last.map(|at| at.elapsed()) {
                        if elapsed < self.reclaim_idle {
                            let wait = self.reclaim_idle - elapsed;
                            // Never 0, so the caller does not retry a hair early.
                            let retry_after_ms = wait.as_millis() as u64 + 1;
                            return Some(ReclaimOutcome::UserActive { retry_after_ms });
                        }
                    }
                }
                let device_id = browser.controller_device_id.take();
                browser.controller = AgentBrowserController::Agent;
                browser.controller_since = None;
                browser.handoff = None;
                browser.reclaimed = Some(AgentBrowserReclaim {
                    reason,
                    at: now,
                    device_id,
                });
                self.forget_activity(machine_id, browser_id);
            }
            (user_id, browser.clone(), *browser != before)
        };
        if info.view.is_some() {
            self.set_agent_browser_view(machine_id, browser_id, AgentBrowserView::Desktop)
                .await;
        }
        if changed {
            self.send_event(
                user_id,
                BrowserEvent::AgentBrowserUpdated {
                    browser: info.clone(),
                },
            );
        }
        self.reconcile_control_timer(machine_id, browser_id).await;
        Some(ReclaimOutcome::Reclaimed(info))
    }

    fn device_viewers(&self, machine_id: &str, browser_id: &str, device_id: &str) -> usize {
        self.agent_browser_viewers
            .lock()
            .unwrap()
            .get(&(machine_id.to_string(), browser_id.to_string()))
            .and_then(|devices| devices.get(device_id))
            .copied()
            .unwrap_or(0)
    }

    /// Keep the auto-release timer in line with the control state: it runs
    /// exactly while a person controls the browser and their device has no
    /// open viewer socket.
    async fn reconcile_control_timer(self: &Arc<Self>, machine_id: &str, browser_id: &str) {
        let key = (machine_id.to_string(), browser_id.to_string());
        let absent_controller = self
            .agent_browser_info(machine_id, browser_id)
            .await
            .filter(|info| info.controller == AgentBrowserController::Human)
            .and_then(|info| info.controller_device_id)
            .filter(|device| self.device_viewers(machine_id, browser_id, device) == 0);
        let mut timers = self.agent_browser_timers.lock().unwrap();
        match absent_controller {
            None => {
                if let Some(timer) = timers.remove(&key) {
                    timer.handle.abort();
                }
            }
            Some(device_id) => {
                if timers.get(&key).is_some_and(|t| t.device_id == device_id) {
                    return;
                }
                if let Some(timer) = timers.remove(&key) {
                    timer.handle.abort();
                }
                let manager = self.clone();
                let grace = self.control_grace;
                let (m, b, d) = (
                    machine_id.to_string(),
                    browser_id.to_string(),
                    device_id.clone(),
                );
                let task = tokio::spawn(async move {
                    tokio::time::sleep(grace).await;
                    manager.expire_control(&m, &b, &d).await;
                });
                timers.insert(
                    key,
                    ControlTimer {
                        device_id,
                        handle: task.abort_handle(),
                    },
                );
            }
        }
    }

    /// The grace period ran out: release exactly like a person's `release`,
    /// unless the device came back or control moved on meanwhile.
    async fn expire_control(&self, machine_id: &str, browser_id: &str, device_id: &str) {
        let key = (machine_id.to_string(), browser_id.to_string());
        let still_absent = self
            .agent_browser_info(machine_id, browser_id)
            .await
            .is_some_and(|info| {
                info.controller == AgentBrowserController::Human
                    && info.controller_device_id.as_deref() == Some(device_id)
            })
            && self.device_viewers(machine_id, browser_id, device_id) == 0;
        if still_absent {
            self.apply_agent_browser_control(machine_id, browser_id, ControlChange::Release)
                .await;
        }
        let mut timers = self.agent_browser_timers.lock().unwrap();
        if timers.get(&key).is_some_and(|t| t.device_id == device_id) {
            timers.remove(&key);
        }
    }

    async fn apply_agent_browser_control(
        &self,
        machine_id: &str,
        browser_id: &str,
        change: ControlChange,
    ) -> Option<AgentBrowserInfo> {
        let now = now_ms();
        let view = match &change {
            ControlChange::Take { view, .. } => Some(*view),
            ControlChange::Release => Some(AgentBrowserView::Desktop),
            ControlChange::Handoff { .. } => None,
        };
        let (user_id, info, changed) = {
            let mut machines = self.machines.lock().await;
            let conn = machines.get_mut(machine_id)?;
            let user_id = conn.user_id.clone();
            let browser = conn.agent_browsers.get_mut(browser_id)?;
            let before = browser.clone();
            match change {
                ControlChange::Take { device_id, .. } => {
                    let same = browser.controller == AgentBrowserController::Human
                        && browser.controller_device_id.as_deref() == Some(device_id.as_str());
                    browser.controller = AgentBrowserController::Human;
                    browser.controller_device_id = Some(device_id);
                    browser.reclaimed = None;
                    if !same {
                        browser.controller_since = Some(now);
                        self.forget_activity(machine_id, browser_id);
                    }
                }
                ControlChange::Release => {
                    browser.controller = AgentBrowserController::Agent;
                    browser.controller_device_id = None;
                    browser.controller_since = None;
                    browser.handoff = None;
                    self.forget_activity(machine_id, browser_id);
                }
                ControlChange::Handoff { reason } => {
                    browser.handoff = Some(AgentBrowserHandoff {
                        reason,
                        requested_at: now,
                    });
                }
            }
            (user_id, browser.clone(), *browser != before)
        };
        // Before the event, so an agent told that control is back finds the
        // desktop viewport. Nodes that report no `view` cannot change it.
        if let (Some(view), true) = (view, info.view.is_some()) {
            self.set_agent_browser_view(machine_id, browser_id, view)
                .await;
        }
        if changed {
            self.send_event(
                user_id,
                BrowserEvent::AgentBrowserUpdated {
                    browser: info.clone(),
                },
            );
        }
        Some(info)
    }

    /// Long-poll helper: wait until `ready(info)` holds for the browser, or
    /// `timeout` passes. Returns the latest info and whether it was ready;
    /// `None` when the browser does not exist (or went away meanwhile).
    pub async fn wait_agent_browser_control(
        &self,
        machine_id: &str,
        browser_id: &str,
        wait_for: ControlWait,
        timeout: Duration,
    ) -> Option<(AgentBrowserInfo, bool)> {
        let mut changes = self.agent_browser_changes.subscribe();
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            let info = self.agent_browser_info(machine_id, browser_id).await?;
            let ready = match wait_for {
                ControlWait::Agent => info.controller == AgentBrowserController::Agent,
                ControlWait::Resolved => {
                    info.controller == AgentBrowserController::Agent && info.handoff.is_none()
                }
            };
            if ready {
                return Some((info, true));
            }
            match tokio::time::timeout_at(deadline, changes.changed()).await {
                Ok(Ok(())) => {}
                _ => return Some((info, false)),
            }
        }
    }

    /// Forward a viewer's input to the node, but only from the device that
    /// currently controls the browser. Returns whether it was forwarded.
    pub async fn agent_browser_input(
        &self,
        machine_id: &str,
        browser_id: &str,
        device_id: &str,
        event: AgentBrowserInputEvent,
    ) -> bool {
        let Some(event) = event.sanitized() else {
            return false;
        };
        let cmd_tx = {
            let machines = self.machines.lock().await;
            let Some(conn) = machines.get(machine_id) else {
                return false;
            };
            let allowed = conn.agent_browsers.get(browser_id).is_some_and(|b| {
                b.controller == AgentBrowserController::Human
                    && b.controller_device_id.as_deref() == Some(device_id)
            });
            if !allowed {
                return false;
            }
            // Recorded under the `machines` lock so a reclaim cannot slip in
            // between the check above and this timestamp. Resting or
            // hovering is not operating.
            let operating = !matches!(
                event,
                AgentBrowserInputEvent::Mouse {
                    action: MouseAction::Move,
                    buttons: 0,
                    ..
                }
            );
            if operating {
                self.agent_browser_activity.lock().unwrap().insert(
                    (machine_id.to_string(), browser_id.to_string()),
                    Instant::now(),
                );
            }
            conn.cmd_tx.clone()
        };
        cmd_tx
            .send(HubToMachine::AgentBrowserInput {
                browser_id: browser_id.to_string(),
                event,
            })
            .await
            .is_ok()
    }

    /// Name of a machine that belongs to `user_id` but is not connected.
    /// `None` for unknown machines and other users' machines.
    pub fn offline_machine_name(&self, user_id: &str, machine_id: &str) -> Option<String> {
        let conn = self.db.get().ok()?;
        let machine = crate::db::machines::find_machine_by_id(&conn, machine_id)
            .ok()
            .flatten()?;
        (machine.user_id == user_id).then_some(machine.name)
    }

    async fn send_node_action(&self, machine_id: &str, browser_id: &str, action: NodeAction) {
        let browser_id = browser_id.to_string();
        let msg = match action {
            NodeAction::Start(p, epoch) => HubToMachine::AgentBrowserScreencastStart {
                browser_id,
                max_width: p.max_width,
                max_height: p.max_height,
                quality: p.quality,
                epoch,
            },
            NodeAction::Stop(epoch) => {
                HubToMachine::AgentBrowserScreencastStop { browser_id, epoch }
            }
            NodeAction::Ack => HubToMachine::AgentBrowserFrameAck { browser_id },
        };
        let _ = self.send_to_machine(machine_id, msg).await;
    }

    async fn send_node_actions(&self, machine_id: &str, browser_id: &str, actions: Vec<NodeAction>) {
        for action in actions {
            self.send_node_action(machine_id, browser_id, action).await;
        }
    }

    /// A screencast frame from the node (binary frame 0x03).
    pub async fn agent_browser_frame(
        &self,
        machine_id: &str,
        browser_id: &str,
        meta: bytes::Bytes,
        jpeg: bytes::Bytes,
    ) {
        let actions = self
            .streams
            .on_frame(machine_id, browser_id, Frame { meta, jpeg });
        self.send_node_actions(machine_id, browser_id, actions).await;
    }

    /// Register a viewer of an agent browser's screencast. Dropping the
    /// returned handle detaches it (and stops the node's screencast when it
    /// was the last), however the viewer's socket ended.
    pub async fn attach_agent_browser_viewer(
        self: &Arc<Self>,
        machine_id: &str,
        browser_id: &str,
        params: Params,
        device_id: Option<&str>,
    ) -> (AgentBrowserViewer, mpsc::UnboundedReceiver<ViewerMsg>) {
        let (id, rx, actions) = self.streams.add_viewer(machine_id, browser_id, params);
        self.send_node_actions(machine_id, browser_id, actions).await;
        let device_id = device_id.map(str::to_string);
        if let Some(device) = &device_id {
            *self
                .agent_browser_viewers
                .lock()
                .unwrap()
                .entry((machine_id.to_string(), browser_id.to_string()))
                .or_default()
                .entry(device.clone())
                .or_insert(0) += 1;
            // A returning controller cancels its pending auto-release.
            self.reconcile_control_timer(machine_id, browser_id).await;
        }
        (
            AgentBrowserViewer {
                manager: self.clone(),
                machine_id: machine_id.to_string(),
                browser_id: browser_id.to_string(),
                id,
                device_id,
            },
            rx,
        )
    }

    /// Run an agent browser command on a machine and wait for the node's reply.
    pub async fn agent_browser(
        &self,
        machine_id: &str,
        command: offdesk_protocol::AgentBrowserCommand,
        timeout: Duration,
    ) -> Result<serde_json::Value, AgentBrowserError> {
        let request_id = uuid::Uuid::new_v4().to_string();
        self.agent_browser_requests
            .lock()
            .unwrap()
            .insert(request_id.clone(), machine_id.to_string());
        let result = self
            .agent_browser_request(&request_id, machine_id, command, timeout)
            .await;
        self.agent_browser_requests
            .lock()
            .unwrap()
            .remove(&request_id);
        result
    }

    async fn agent_browser_request(
        &self,
        request_id: &str,
        machine_id: &str,
        command: offdesk_protocol::AgentBrowserCommand,
        timeout: Duration,
    ) -> Result<serde_json::Value, AgentBrowserError> {
        let request_id = request_id.to_string();
        let rx = self.register_pending(&request_id).await;

        let cmd_tx = {
            let machines = self.machines.lock().await;
            machines.get(machine_id).map(|conn| conn.cmd_tx.clone())
        };
        let Some(cmd_tx) = cmd_tx else {
            self.remove_pending(&request_id).await;
            return Err(AgentBrowserError::Offline(format!(
                "Machine {machine_id} is offline"
            )));
        };
        if cmd_tx
            .send(HubToMachine::AgentBrowser {
                request_id: request_id.clone(),
                command,
            })
            .await
            .is_err()
        {
            self.remove_pending(&request_id).await;
            return Err(AgentBrowserError::Offline(
                "Machine disconnected".to_string(),
            ));
        }

        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(Ok(PendingResult::AgentBrowser(result)))) => {
                result.map_err(AgentBrowserError::Node)
            }
            Ok(Ok(Ok(_))) => Err(AgentBrowserError::Node("Unexpected response".to_string())),
            Ok(Ok(Err(error))) => Err(AgentBrowserError::Node(error)),
            Ok(Err(_)) => {
                self.remove_pending(&request_id).await;
                Err(AgentBrowserError::Offline(
                    "Machine disconnected".to_string(),
                ))
            }
            Err(_) => {
                self.remove_pending(&request_id).await;
                Err(AgentBrowserError::Timeout)
            }
        }
    }

    /// Send an arbitrary `HubToMachine` command to the machine. Used by the
    /// per-attach WS handler to forward `OpenAttach` / `CloseAttach` /
    /// `AttachInput` etc. without each variant needing its own helper.
    pub async fn send_to_machine(&self, machine_id: &str, msg: HubToMachine) -> Result<(), String> {
        let started_session_id = match &msg {
            HubToMachine::AgentSessionStart {
                session_id,
                initial_seq,
                ..
            } => {
                if let Ok(db_conn) = self.db.get() {
                    let _ = crate::db::agent_sessions::reset_machine_seq(&db_conn, session_id);
                }
                self.last_machine_agent_seq
                    .lock()
                    .unwrap()
                    .insert(session_id.clone(), initial_seq.unwrap_or(0));
                self.hub_persisted_user_messages
                    .lock()
                    .unwrap()
                    .remove(session_id);
                Some(session_id.clone())
            }
            HubToMachine::AgentSessionKill { session_id } => {
                if let Ok(db_conn) = self.db.get() {
                    let _ = crate::db::agent_sessions::reset_machine_seq(&db_conn, session_id);
                }
                self.last_machine_agent_seq
                    .lock()
                    .unwrap()
                    .remove(session_id);
                self.hub_persisted_user_messages
                    .lock()
                    .unwrap()
                    .remove(session_id);
                None
            }
            _ => None,
        };
        let cmd_tx = {
            let mut machines = self.machines.lock().await;
            let Some(conn) = machines.get_mut(machine_id) else {
                return Err(format!("Machine {} not found", machine_id));
            };
            if let Some(sid) = started_session_id {
                conn.started_sessions.insert(sid);
            }
            conn.cmd_tx.clone()
        };
        cmd_tx
            .send(msg)
            .await
            .map_err(|_| "Machine disconnected".to_string())
    }

    pub async fn submit_composer(
        &self,
        machine_id: &str,
        attach_id: String,
        message: offdesk_protocol::ComposerMessage,
    ) -> offdesk_protocol::ComposerReceipt {
        use offdesk_protocol::{ComposerReceipt, ComposerStatus};
        let id = message.id.clone();
        let request_id = uuid::Uuid::new_v4().to_string();
        let rx = self.register_pending(&request_id).await;
        if let Err(detail) = self
            .send_to_machine(
                machine_id,
                HubToMachine::AttachComposer {
                    request_id: request_id.clone(),
                    attach_id,
                    message,
                },
            )
            .await
        {
            self.remove_pending(&request_id).await;
            return ComposerReceipt {
                id,
                status: ComposerStatus::Failed,
                detail,
            };
        }
        let result = tokio::time::timeout(Duration::from_secs(30), rx).await;
        self.remove_pending(&request_id).await;
        match result {
            Ok(Ok(Ok(PendingResult::Composer(receipt)))) if receipt.id == id => receipt,
            _ => ComposerReceipt { id, status: ComposerStatus::Unknown, detail: "Delivery could not be confirmed. Check the terminal before sending anything again.".into() },
        }
    }

    /// Look up the (cols, rows) of a terminal. The hub-side WS handler uses
    /// this to open a new tmux attach at the right initial size.
    pub async fn terminal_dimensions(
        &self,
        machine_id: &str,
        terminal_id: &str,
    ) -> Option<(u16, u16)> {
        let machines = self.machines.lock().await;
        machines
            .get(machine_id)
            .and_then(|conn| conn.terminals.get(terminal_id))
            .map(|t| (t.cols, t.rows))
    }

    /// Update the hub's terminal record + emit TerminalResized immediately,
    /// without waiting for the machine to acknowledge. Used by the WS handler
    /// when forwarding a controller's Resize so listTerminals callers right
    /// after a resize see the new size; the machine's eventual TerminalResized
    /// will re-affirm (and may correct, if tmux clamped).
    /// Returns `true` if the terminal's size actually changed (and was persisted/broadcast),
    /// or `false` if it was already `(cols, rows)` or not found.
    pub async fn apply_optimistic_resize(
        &self,
        machine_id: &str,
        terminal_id: &str,
        cols: u16,
        rows: u16,
    ) -> bool {
        let updated = {
            let mut machines = self.machines.lock().await;
            machines.get_mut(machine_id).and_then(|conn| {
                let target_user_id = conn.user_id.clone();
                conn.terminals.get_mut(terminal_id).and_then(|terminal| {
                    if terminal.cols == cols && terminal.rows == rows {
                        return None;
                    }
                    terminal.cols = cols;
                    terminal.rows = rows;
                    Some((target_user_id, terminal.clone()))
                })
            })
        };
        if let Some((target_user_id, terminal)) = updated {
            let db = self.db.clone();
            let tid = terminal_id.to_string();
            let _ = tokio::task::spawn_blocking(move || {
                if let Ok(db_conn) = db.get() {
                    if let Err(e) =
                        crate::db::terminal_sessions::update_size(&db_conn, &tid, cols, rows)
                    {
                        tracing::warn!("Failed to persist terminal size update: {}", e);
                    }
                }
            })
            .await;
            self.send_event(target_user_id, BrowserEvent::TerminalResized { terminal });
            true
        } else {
            false
        }
    }

    /// Read one file from a machine (capped by `FS_READ_MAX_BYTES`).
    pub async fn read_file(
        &self,
        machine_id: &str,
        path: &str,
        cwd: Option<&str>,
    ) -> Result<FsReadData, FsReadFailure> {
        if !self
            .machine_supports(machine_id, offdesk_protocol::FS_READ_CAPABILITY)
            .await
        {
            let known = self.machines.lock().await.contains_key(machine_id);
            return Err(if known {
                FsReadFailure::Outdated
            } else {
                FsReadFailure::NoMachine
            });
        }
        let request_id = uuid::Uuid::new_v4().to_string();
        let rx = self.register_pending(&request_id).await;
        let cmd_tx = {
            let machines = self.machines.lock().await;
            let Some(conn) = machines.get(machine_id) else {
                drop(machines);
                self.remove_pending(&request_id).await;
                return Err(FsReadFailure::NoMachine);
            };
            conn.cmd_tx.clone()
        };
        if cmd_tx
            .send(HubToMachine::FsReadFile {
                request_id: request_id.clone(),
                path: path.to_string(),
                cwd: cwd.map(str::to_string),
            })
            .await
            .is_err()
        {
            self.remove_pending(&request_id).await;
            return Err(FsReadFailure::Disconnected);
        }
        match tokio::time::timeout(std::time::Duration::from_secs(60), rx).await {
            Ok(Ok(Ok(PendingResult::FsRead(result)))) => result,
            Ok(Ok(_)) => Err(FsReadFailure::Disconnected),
            Ok(Err(_)) => {
                self.remove_pending(&request_id).await;
                Err(FsReadFailure::Disconnected)
            }
            Err(_) => {
                self.remove_pending(&request_id).await;
                Err(FsReadFailure::Timeout)
            }
        }
    }

    /// Replace a text file on a machine, only while it still hashes to
    /// `base_sha256` (the machine checks).
    pub async fn write_file(
        &self,
        machine_id: &str,
        path: &str,
        data_base64: String,
        base_sha256: &str,
    ) -> Result<FsWriteData, FsWriteFailure> {
        if !self
            .machine_supports(machine_id, offdesk_protocol::FS_WRITE_CAPABILITY)
            .await
        {
            let known = self.machines.lock().await.contains_key(machine_id);
            return Err(if known {
                FsWriteFailure::Outdated
            } else {
                FsWriteFailure::NoMachine
            });
        }
        let request_id = uuid::Uuid::new_v4().to_string();
        let rx = self.register_pending(&request_id).await;
        let cmd_tx = {
            let machines = self.machines.lock().await;
            let Some(conn) = machines.get(machine_id) else {
                drop(machines);
                self.remove_pending(&request_id).await;
                return Err(FsWriteFailure::NoMachine);
            };
            conn.cmd_tx.clone()
        };
        if cmd_tx
            .send(HubToMachine::FsWriteFile {
                request_id: request_id.clone(),
                path: path.to_string(),
                data_base64,
                base_sha256: base_sha256.to_string(),
            })
            .await
            .is_err()
        {
            self.remove_pending(&request_id).await;
            return Err(FsWriteFailure::Disconnected);
        }
        match tokio::time::timeout(std::time::Duration::from_secs(60), rx).await {
            Ok(Ok(Ok(PendingResult::FsWrite(result)))) => result,
            Ok(Ok(_)) => Err(FsWriteFailure::Disconnected),
            Ok(Err(_)) => {
                self.remove_pending(&request_id).await;
                Err(FsWriteFailure::Disconnected)
            }
            Err(_) => {
                self.remove_pending(&request_id).await;
                Err(FsWriteFailure::Timeout)
            }
        }
    }

    /// Run one file operation on a machine; returns the resulting paths.
    pub async fn fs_op(
        &self,
        machine_id: &str,
        op: offdesk_protocol::FsOp,
    ) -> Result<Vec<String>, FsOpFailure> {
        use offdesk_protocol::FsOp;
        if !self
            .machine_supports(machine_id, offdesk_protocol::FS_OPS_CAPABILITY)
            .await
        {
            let known = self.machines.lock().await.contains_key(machine_id);
            return Err(if known {
                FsOpFailure::Outdated
            } else {
                FsOpFailure::NoMachine
            });
        }
        let timeout = match op {
            FsOp::Copy { .. } | FsOp::Move { .. } | FsOp::Trash { .. } => FS_OP_SLOW_TIMEOUT,
            _ => FS_OP_TIMEOUT,
        };
        let request_id = uuid::Uuid::new_v4().to_string();
        let rx = self.register_pending(&request_id).await;
        let cmd_tx = {
            let machines = self.machines.lock().await;
            let Some(conn) = machines.get(machine_id) else {
                drop(machines);
                self.remove_pending(&request_id).await;
                return Err(FsOpFailure::NoMachine);
            };
            conn.cmd_tx.clone()
        };
        if cmd_tx
            .send(HubToMachine::FsOp {
                request_id: request_id.clone(),
                op,
            })
            .await
            .is_err()
        {
            self.remove_pending(&request_id).await;
            return Err(FsOpFailure::Disconnected);
        }
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(Ok(PendingResult::FsOp(result)))) => result,
            Ok(Ok(_)) => Err(FsOpFailure::Disconnected),
            Ok(Err(_)) => {
                self.remove_pending(&request_id).await;
                Err(FsOpFailure::Disconnected)
            }
            Err(_) => {
                self.remove_pending(&request_id).await;
                Err(FsOpFailure::Timeout)
            }
        }
    }

    /// Send an upload / read_range / zip request and wait for its reply.
    /// Needs `fs-ops-v1`.
    pub async fn fs_transfer(
        &self,
        machine_id: &str,
        request_id: String,
        msg: HubToMachine,
        timeout: std::time::Duration,
    ) -> Result<FsTransferReply, FsOpFailure> {
        if !self
            .machine_supports(machine_id, offdesk_protocol::FS_OPS_CAPABILITY)
            .await
        {
            let known = self.machines.lock().await.contains_key(machine_id);
            return Err(if known {
                FsOpFailure::Outdated
            } else {
                FsOpFailure::NoMachine
            });
        }
        let rx = self.register_pending(&request_id).await;
        let cmd_tx = {
            let machines = self.machines.lock().await;
            let Some(conn) = machines.get(machine_id) else {
                drop(machines);
                self.remove_pending(&request_id).await;
                return Err(FsOpFailure::NoMachine);
            };
            conn.cmd_tx.clone()
        };
        if cmd_tx.send(msg).await.is_err() {
            self.remove_pending(&request_id).await;
            return Err(FsOpFailure::Disconnected);
        }
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(Ok(PendingResult::FsTransfer(reply)))) => Ok(reply),
            Ok(Ok(Ok(PendingResult::FsOp(Err(failure))))) => Err(failure),
            Ok(Ok(_)) => Err(FsOpFailure::Disconnected),
            Ok(Err(_)) => {
                self.remove_pending(&request_id).await;
                Err(FsOpFailure::Disconnected)
            }
            Err(_) => {
                self.remove_pending(&request_id).await;
                Err(FsOpFailure::Timeout)
            }
        }
    }

    /// Tell the machine to drop an upload. Fire and forget.
    pub async fn fs_upload_abort(&self, machine_id: &str, upload_id: String) {
        let cmd_tx = {
            let machines = self.machines.lock().await;
            machines.get(machine_id).map(|conn| conn.cmd_tx.clone())
        };
        if let Some(cmd_tx) = cmd_tx {
            let _ = cmd_tx.send(HubToMachine::FsUploadAbort { upload_id }).await;
        }
    }

    /// Fail unless the machine is connected and understands chunked uploads.
    pub async fn supports_chunked_upload(&self, machine_id: &str) -> Result<(), UploadFailure> {
        if self
            .machine_supports(machine_id, offdesk_protocol::UPLOAD_CHUNKED_CAPABILITY)
            .await
        {
            return Ok(());
        }
        let known = self.machines.lock().await.contains_key(machine_id);
        Err(if known {
            UploadFailure::Outdated
        } else {
            UploadFailure::NoMachine
        })
    }

    /// Register the pending entry for `request_id` and hand `msg` to the
    /// machine's command channel. Split from `upload_await` so the caller can
    /// do this part in order (the channel send is what fixes chunk order) and
    /// await the reply elsewhere.
    pub async fn upload_send(
        &self,
        machine_id: &str,
        request_id: &str,
        msg: HubToMachine,
    ) -> Result<oneshot::Receiver<Result<PendingResult, String>>, UploadFailure> {
        let rx = self.register_pending(request_id).await;
        let cmd_tx = {
            let machines = self.machines.lock().await;
            let Some(conn) = machines.get(machine_id) else {
                drop(machines);
                self.remove_pending(request_id).await;
                return Err(UploadFailure::NoMachine);
            };
            conn.cmd_tx.clone()
        };
        if cmd_tx.send(msg).await.is_err() {
            self.remove_pending(request_id).await;
            return Err(UploadFailure::Disconnected);
        }
        Ok(rx)
    }

    /// Wait for the machine's answer to a step sent with `upload_send`.
    pub async fn upload_await(
        &self,
        request_id: &str,
        rx: oneshot::Receiver<Result<PendingResult, String>>,
    ) -> Result<UploadReply, UploadFailure> {
        self.upload_await_within(request_id, rx, UPLOAD_STEP_TIMEOUT)
            .await
    }

    async fn upload_await_within(
        &self,
        request_id: &str,
        rx: oneshot::Receiver<Result<PendingResult, String>>,
        timeout: std::time::Duration,
    ) -> Result<UploadReply, UploadFailure> {
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(Ok(PendingResult::Upload(result)))) => result,
            Ok(Ok(_)) => Err(UploadFailure::Disconnected),
            Ok(Err(_)) => {
                self.remove_pending(request_id).await;
                Err(UploadFailure::Disconnected)
            }
            Err(_) => {
                self.remove_pending(request_id).await;
                Err(UploadFailure::Timeout)
            }
        }
    }

    /// Send one upload step and wait for the machine's reply.
    pub async fn upload_request(
        &self,
        machine_id: &str,
        request_id: String,
        msg: HubToMachine,
    ) -> Result<UploadReply, UploadFailure> {
        let rx = self.upload_send(machine_id, &request_id, msg).await?;
        self.upload_await(&request_id, rx).await
    }

    /// Request directory listing from a machine
    pub async fn list_directory(
        &self,
        machine_id: &str,
        path: &str,
        show_hidden: bool,
    ) -> Result<Vec<DirEntry>, String> {
        let request_id = uuid::Uuid::new_v4().to_string();

        let rx = self.register_pending(&request_id).await;

        let cmd_tx = {
            let machines = self.machines.lock().await;
            let Some(conn) = machines.get(machine_id) else {
                drop(machines);
                self.remove_pending(&request_id).await;
                return Err(format!("Machine {} not found", machine_id));
            };
            conn.cmd_tx.clone()
        };
        if let Err(_error) = cmd_tx
            .send(HubToMachine::FsListDir {
                request_id: request_id.clone(),
                path: path.to_string(),
                show_hidden,
            })
            .await
        {
            self.remove_pending(&request_id).await;
            return Err("Machine disconnected".to_string());
        }

        let result = match tokio::time::timeout(std::time::Duration::from_secs(10), rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => {
                self.remove_pending(&request_id).await;
                return Err("Machine disconnected".to_string());
            }
            Err(_) => {
                self.remove_pending(&request_id).await;
                return Err("Timeout".to_string());
            }
        };

        match result? {
            PendingResult::FsListResult { entries } => Ok(entries),
            _ => Err("Unexpected response".to_string()),
        }
    }

    /// Handle a message from a machine
    pub async fn handle_machine_message(&self, machine_id: &str, msg: MachineToHub) {
        match msg {
            MachineToHub::Register { .. } => {
                // Already handled during connection setup in ws.rs
            }
            MachineToHub::TerminalCreated {
                request_id,
                terminal_id,
                title,
                cwd,
                cols,
                rows,
            } => {
                let opened_by = self.pending_openers.lock().unwrap().get(&request_id).cloned();
                {
                    let mut machines = self.machines.lock().await;
                    if let Some(conn) = machines.get_mut(machine_id) {
                        let target_user_id = conn.user_id.clone();
                        let terminal = TerminalInfo {
                            id: terminal_id.clone(),
                            machine_id: machine_id.to_string(),
                            title: title.clone(),
                            cwd: cwd.clone(),
                            title_source: Default::default(),
                            workspace_group_id: None,
                            cols,
                            rows,
                            attention: None,
                            reachable: true,
                            opened_by: opened_by.clone(),
                            last_activity_ms: None,
                            last_message_ms: None,
                            last_said: None,
                            custom_title: None,
                        };
                        conn.terminals.insert(terminal_id.clone(), terminal.clone());

                        self.send_event(target_user_id, BrowserEvent::TerminalCreated { terminal });
                    }
                }

                // Persist to DB
                if let Ok(db_conn) = self.db.get() {
                    if let Err(e) = crate::db::terminal_sessions::insert(
                        &db_conn,
                        &terminal_id,
                        machine_id,
                        &title,
                        &cwd,
                        cols,
                        rows,
                    ) {
                        tracing::warn!("Failed to persist terminal session: {}", e);
                    }
                    if let Some(opener) = &opened_by {
                        if let Err(e) = crate::db::terminal_sessions::set_opened_by(
                            &db_conn,
                            &terminal_id,
                            opener,
                        ) {
                            tracing::warn!("Failed to persist terminal opener: {}", e);
                        }
                    }
                }

                // Resolve pending request
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::TerminalCreated {
                        terminal_id,
                        title,
                        cwd,
                        cols,
                        rows,
                    }));
                }
            }
            MachineToHub::TerminalCreateError { request_id, error } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Err(error));
                }
            }
            MachineToHub::TerminalDestroyed { terminal_id } => {
                let closed = {
                    let mut machines = self.machines.lock().await;
                    machines.get_mut(machine_id).map(|conn| {
                        let target_user_id = conn.user_id.clone();
                        conn.terminal_memory_bytes.remove(&terminal_id);
                        let group_id = conn
                            .terminals
                            .remove(&terminal_id)
                            .and_then(|terminal| terminal.workspace_group_id);
                        self.close_browsers_of_terminals(machine_id, conn, &[&terminal_id]);
                        (target_user_id, group_id)
                    })
                };
                if let Some((target_user_id, group_id)) = closed {
                    let mut detached_bot_id = None;
                    if let Ok(db_conn) = self.db.get() {
                        if let Err(e) =
                            crate::db::terminal_sessions::mark_destroyed(&db_conn, &terminal_id)
                        {
                            tracing::warn!("Failed to mark terminal session as destroyed: {}", e);
                        }
                        match crate::db::terminal_bots::detach_session(&db_conn, &terminal_id) {
                            Ok(bot_id) => detached_bot_id = bot_id,
                            Err(e) => {
                                tracing::warn!("Failed to detach bot session on destroy: {}", e);
                            }
                        }
                    }
                    if let Some(bot_id) = detached_bot_id {
                        self.send_event(
                            target_user_id.clone(),
                            BrowserEvent::TerminalBotsChanged {
                                bot_id,
                                action: "updated".to_string(),
                            },
                        );
                    }
                    if let Some(group_id) = group_id {
                        self.prune_auto_tab_if_empty(
                            target_user_id.as_deref(),
                            machine_id,
                            &group_id,
                        );
                    }
                    self.end_terminal_runs(target_user_id.clone(), &terminal_id);
                    self.send_event(
                        target_user_id,
                        BrowserEvent::TerminalDestroyed {
                            machine_id: machine_id.to_string(),
                            terminal_id,
                        },
                    );
                }
            }
            MachineToHub::TerminalTitle {
                terminal_id,
                title,
                source,
            } => {
                let db = self.db.clone();
                let tid = terminal_id.clone();
                let title_for_db = title.clone();
                let outcome = tokio::task::spawn_blocking(move || match db.get() {
                    Ok(db_conn) => crate::db::terminal_sessions::apply_title_update(
                        &db_conn,
                        &tid,
                        &title_for_db,
                        source,
                    )
                    .map_err(|error| error.to_string()),
                    Err(error) => Err(error.to_string()),
                })
                .await
                .unwrap_or_else(|error| Err(error.to_string()));
                match outcome {
                    Ok(crate::db::terminal_sessions::TitleUpdateOutcome::Updated) => {
                        let mut machines = self.machines.lock().await;
                        if let Some(conn) = machines.get_mut(machine_id) {
                            let target_user_id = conn.user_id.clone();
                            if let Some(terminal) = conn.terminals.get_mut(&terminal_id) {
                                // A new name for its agent's session, not only a new mark
                                // in front of the same one
                                let renamed = source == offdesk_protocol::TerminalTitleSource::Osc
                                    && crate::db::agent_runs::session_title(&terminal.title)
                                        != crate::db::agent_runs::session_title(&title);
                                terminal.title = title;
                                terminal.title_source = source;
                                let terminal = terminal.clone();
                                drop(machines);
                                self.send_event(
                                    target_user_id.clone(),
                                    BrowserEvent::TerminalUpdated { terminal },
                                );
                                if renamed {
                                    self.on_terminal_title(target_user_id, &terminal_id);
                                }
                            }
                        }
                    }
                    Ok(_) => {}
                    Err(error) => {
                        tracing::warn!(
                            terminal_id = %terminal_id,
                            "Failed to apply terminal title update: {error}"
                        );
                    }
                }
            }
            MachineToHub::TerminalAttention {
                terminal_id,
                attention,
            } => {
                let mut machines = self.machines.lock().await;
                if let Some(conn) = machines.get_mut(machine_id) {
                    let user_id = conn.user_id.clone();
                    if let Some(terminal) = conn.terminals.get_mut(&terminal_id) {
                        if terminal.attention != attention {
                            terminal.attention = attention;
                            let terminal = terminal.clone();
                            drop(machines);
                            self.send_event(user_id.clone(), BrowserEvent::TerminalUpdated { terminal });
                            self.on_run_attention(user_id, &terminal_id, attention);
                            if attention == Some(offdesk_protocol::TerminalAttention::FolderTrust) {
                                self.auto_trust_bot_folder(machine_id, &terminal_id).await;
                            }
                        }
                    }
                }
            }
            // Kept in memory like attention: it changes too often for SQLite,
            // and the node sends it again after every reconnect.
            MachineToHub::TerminalActivity { terminal_id, at_ms } => {
                let mut machines = self.machines.lock().await;
                if let Some(conn) = machines.get_mut(machine_id) {
                    let user_id = conn.user_id.clone();
                    if let Some(terminal) = conn.terminals.get_mut(&terminal_id) {
                        if terminal.last_activity_ms != Some(at_ms) {
                            terminal.last_activity_ms = Some(at_ms);
                            let terminal = terminal.clone();
                            drop(machines);
                            self.send_event(user_id, BrowserEvent::TerminalUpdated { terminal });
                        }
                    }
                }
            }
            // RAM-only footprint telemetry used by the idle reaper to recycle
            // long-lived bloated agent processes cleanly.
            MachineToHub::TerminalMemory {
                terminal_id,
                memory_bytes,
            } => {
                let mut machines = self.machines.lock().await;
                if let Some(conn) = machines.get_mut(machine_id) {
                    if conn.terminals.contains_key(&terminal_id) {
                        conn.terminal_memory_bytes.insert(terminal_id, memory_bytes);
                    }
                }
            }
            MachineToHub::TerminalLastMessage {
                terminal_id,
                at_ms,
                said,
            } => {
                // A machine whose clock runs ahead must not pin a conversation to the top
                let at_ms = at_ms.min(crate::db::now_ms());
                // It is stored and shown in lists: no control characters, no secrets
                let said = said
                    .filter(|said| said.role != offdesk_protocol::AgentMessageRole::Tool)
                    .map(|said| offdesk_protocol::LastSaid {
                        role: said.role,
                        text: crate::db::bot_text::clean_text(&said.text, false)
                            .chars()
                            .take(offdesk_protocol::LAST_SAID_MAX_CHARS)
                            .collect(),
                    })
                    .filter(|said| !said.text.is_empty());
                let mut machines = self.machines.lock().await;
                if let Some(conn) = machines.get_mut(machine_id) {
                    let user_id = conn.user_id.clone();
                    if let Some(terminal) = conn.terminals.get_mut(&terminal_id) {
                        let known = terminal.last_message_ms.unwrap_or(0);
                        // The same message again, now with its text: the node was updated
                        let adds_text =
                            at_ms == known && said.is_some() && terminal.last_said != said;
                        if at_ms > known || adds_text {
                            terminal.last_message_ms = Some(at_ms);
                            if said.is_some() {
                                terminal.last_said = said.clone();
                            }
                            let terminal = terminal.clone();
                            drop(machines);
                            if let Ok(db) = self.db.get() {
                                if let Err(error) = crate::db::terminal_sessions::record_last_message(
                                    &db,
                                    machine_id,
                                    &terminal_id,
                                    at_ms,
                                    said.as_ref(),
                                ) {
                                    tracing::warn!(
                                        terminal_id = %terminal_id,
                                        "Failed to store the last message time: {error}"
                                    );
                                }
                            }
                            self.send_event(user_id, BrowserEvent::TerminalUpdated { terminal });
                        }
                    }
                }
            }
            MachineToHub::TerminalAgent { terminal_id, agent } => {
                self.on_terminal_agent(machine_id, &terminal_id, agent).await;
            }
            MachineToHub::InstalledAgents { agents } => {
                let kinds: Vec<offdesk_protocol::RunAgent> = agents.iter().map(|installed| installed.agent).collect();
                let known = match self.machines.lock().await.get_mut(machine_id) {
                    Some(conn) => {
                        conn.installed_agents = agents;
                        true
                    }
                    None => false,
                };
                // Bridges offer only the agents it has (Antigravity isn't everywhere)
                if let (true, Some(sink)) = (known, self.webhook_sink.get()) {
                    let _ = sink.send(crate::webhooks::HubUpdate::Machine {
                        machine_id: machine_id.to_string(),
                        online: true,
                        agents: Some(kinds),
                    });
                }
            }
            MachineToHub::AgentSignal {
                terminal_id,
                agent,
                source,
                signal,
            } => {
                self.on_agent_signal(machine_id, &terminal_id, agent, &source, signal)
                    .await;
            }
            MachineToHub::TerminalCwd { terminal_id, cwd } => {
                let updated = match self.db.get() {
                    Ok(db_conn) => {
                        match crate::db::terminal_sessions::apply_cwd_update(
                            &db_conn,
                            &terminal_id,
                            &cwd,
                        ) {
                            Ok(updated) => updated,
                            Err(error) => {
                                tracing::warn!(
                                    terminal_id = %terminal_id,
                                    "Failed to apply terminal cwd update: {error}"
                                );
                                false
                            }
                        }
                    }
                    Err(error) => {
                        tracing::warn!(
                            terminal_id = %terminal_id,
                            "Failed to apply terminal cwd update: {error}"
                        );
                        false
                    }
                };
                // No row changed → same cwd, or unknown/destroyed terminal:
                // ignore silently, same as a rejected title update.
                if updated {
                    let mut machines = self.machines.lock().await;
                    if let Some(conn) = machines.get_mut(machine_id) {
                        let target_user_id = conn.user_id.clone();
                        if let Some(terminal) = conn.terminals.get_mut(&terminal_id) {
                            terminal.cwd = cwd;
                            let terminal = terminal.clone();
                            drop(machines);
                            self.send_event(
                                target_user_id,
                                BrowserEvent::TerminalUpdated { terminal },
                            );
                        }
                    }
                }
            }
            MachineToHub::FsListResult {
                request_id,
                entries,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::FsListResult { entries }));
                }
            }
            MachineToHub::FsReadResult {
                request_id,
                name,
                path,
                mime,
                size,
                data_base64,
                sha256,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::FsRead(Ok(FsReadData {
                        name,
                        path,
                        mime,
                        size,
                        data_base64,
                        sha256,
                    }))));
                }
            }
            MachineToHub::FsWriteResult {
                request_id,
                path,
                size,
                sha256,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::FsWrite(Ok(FsWriteData {
                        path,
                        size,
                        sha256,
                    }))));
                }
            }
            MachineToHub::FsWriteError {
                request_id,
                code,
                message,
                sha256,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::FsWrite(Err(FsWriteFailure::Machine {
                        code,
                        message,
                        sha256,
                    }))));
                }
            }
            MachineToHub::FsOpResult { request_id, paths } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::FsOp(Ok(paths))));
                }
            }
            MachineToHub::FsOpError {
                request_id,
                code,
                message,
                path,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::FsOp(Err(FsOpFailure::Machine {
                        code,
                        message,
                        path,
                    }))));
                }
            }
            MachineToHub::FsUploadAck {
                request_id,
                received,
                parallel,
            } => {
                let reply = FsTransferReply::Ack { received, parallel };
                self.resolve_fs_transfer(&request_id, reply).await;
            }
            MachineToHub::FsUploadDone {
                request_id,
                path,
                size,
            } => {
                self.resolve_fs_transfer(&request_id, FsTransferReply::Done { path, size })
                    .await;
            }
            MachineToHub::FsReadRangeResult {
                request_id,
                size,
                data_base64,
                eof,
            } => {
                let reply = FsTransferReply::Range {
                    size,
                    data_base64,
                    eof,
                };
                self.resolve_fs_transfer(&request_id, reply).await;
            }
            MachineToHub::FsZipResult {
                request_id,
                path,
                size,
                name,
            } => {
                self.resolve_fs_transfer(&request_id, FsTransferReply::Zip { path, size, name })
                    .await;
            }
            MachineToHub::AttachUploadAck {
                request_id,
                upload_id,
                received,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::Upload(Ok(UploadReply::Ack {
                        upload_id,
                        received,
                    }))));
                }
            }
            MachineToHub::AttachUploadResult {
                request_id,
                upload_id,
                path,
                size,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::Upload(Ok(UploadReply::Done {
                        upload_id,
                        path,
                        size,
                    }))));
                }
            }
            MachineToHub::AttachUploadError {
                request_id,
                upload_id,
                code,
                message,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::Upload(Err(UploadFailure::Machine {
                        upload_id,
                        code,
                        message,
                    }))));
                }
            }
            MachineToHub::FsReadError {
                request_id,
                code,
                message,
                size,
                path,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::FsRead(Err(FsReadFailure::Machine {
                        code,
                        message,
                        size,
                        path,
                    }))));
                }
            }
            MachineToHub::AgentTranscriptResult {
                request_id,
                messages,
                found,
                usage,
                reset,
                has_earlier,
                swarm_members,
                swarm_overview,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::AgentTranscript(
                        offdesk_protocol::AgentConversation {
                            messages,
                            found,
                            usage,
                            reset,
                            has_earlier,
                            swarm_members,
                            swarm_overview,
                        },
                    )));
                }
            }
            MachineToHub::AgentTranscriptError { request_id, error } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Err(error));
                }
            }
            MachineToHub::AgentRewound {
                request_id,
                agent,
                session_id,
                resume_argv,
                ..
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::AgentRewound(RewindOutcome {
                        agent,
                        session_id,
                        resume_argv,
                        files_restored: false,
                        portable: false,
                    })));
                }
            }
            MachineToHub::AgentRewindError { request_id, error } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Err(error));
                }
            }
            MachineToHub::RewindCheckpointStatus {
                request_id,
                available,
                reason,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::RewindCheckpointStatus {
                        available,
                        reason,
                    }));
                }
            }
            MachineToHub::StructuredSessionRewound {
                request_id,
                new_provider_session_id,
                portable,
                files_restored,
                ..
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::StructuredSessionRewound {
                        new_provider_session_id,
                        portable,
                        files_restored,
                    }));
                }
            }
            MachineToHub::TaskDraftResult {
                request_id,
                ok,
                result,
                error,
                engine,
                duration_ms,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::TaskDraft(TaskDraftReply {
                        ok,
                        result,
                        error,
                        engine,
                        duration_ms,
                    })));
                }
            }
            MachineToHub::ConsultResult {
                request_id,
                status,
                result,
                skip_reason,
                error,
                engine,
                model,
                effort,
                duration_ms,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::Consult(ConsultReply {
                        status,
                        result,
                        skip_reason,
                        error,
                        engine,
                        model,
                        effort,
                        duration_ms,
                    })));
                }
            }
            MachineToHub::AgentTranscriptDelta {
                terminal_id,
                messages,
                found,
                reset,
                usage,
                swarm_members,
                swarm_overview,
            } => {
                // 1. Forward to explicit `/ws/events` `subscribe_transcript` subscribers.
                let payload = offdesk_protocol::BrowserTranscriptDelta {
                    machine_id: machine_id.to_string(),
                    terminal_id: terminal_id.clone(),
                    messages: messages.clone(),
                    found,
                    reset,
                    usage: usage.clone(),
                    swarm_members: swarm_members.clone(),
                    swarm_overview: swarm_overview.clone(),
                };
                if let Ok(json) = serde_json::to_string(&payload) {
                    let mut subs = self.transcript_subs.lock().unwrap();
                    let key = (machine_id.to_string(), terminal_id.clone());
                    if let Some(list) = subs.get_mut(&key) {
                        list.retain(|(_, tx)| match tx.try_send(json.clone()) {
                            Ok(()) => true,
                            Err(mpsc::error::TrySendError::Full(_)) => true,
                            Err(mpsc::error::TrySendError::Closed(_)) => false,
                        });
                        if list.is_empty() {
                            subs.remove(&key);
                        }
                    }
                }
                // 2. Broadcast user-scoped `agent_transcript_delta` event to all
                //    connected browser WS clients for this machine's owner whenever
                //    there are new messages, a reset, fresh live usage, or Swarm updates.
                if !messages.is_empty()
                    || reset
                    || usage.is_some()
                    || !swarm_members.is_empty()
                    || swarm_overview.is_some()
                {
                    let target_user_id = {
                        let machines = self.machines.lock().await;
                        machines.get(machine_id).and_then(|c| c.user_id.clone())
                    };
                    self.send_event(
                        target_user_id,
                        BrowserEvent::AgentTranscriptDelta {
                            machine_id: machine_id.to_string(),
                            terminal_id,
                            messages,
                            reset,
                            usage,
                            swarm_members,
                            swarm_overview,
                        },
                    );
                }
            }
            MachineToHub::LocalSessionsResult {
                request_id,
                sessions,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::LocalSessions(sessions)));
                }
            }
            MachineToHub::LocalSessionsError { request_id, error } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Err(error));
                }
            }
            MachineToHub::McpServersResult {
                request_id,
                snapshot,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::McpServers(snapshot)));
                }
            }
            MachineToHub::McpServersError { request_id, error } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Err(error));
                }
            }
            MachineToHub::MachineSkillsResult { request_id, skills } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::MachineSkills(skills)));
                }
            }
            MachineToHub::MachineSkillsError { request_id, error } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Err(error));
                }
            }
            MachineToHub::BotSkillsSynced {
                request_id,
                synced_count,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::BotSkillsSynced(synced_count)));
                }
            }
            MachineToHub::BotSkillsSyncError { request_id, error } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Err(error));
                }
            }
            MachineToHub::FsListError { request_id, error } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Err(error));
                }
            }
            MachineToHub::ExistingTerminals { terminals } => {
                tracing::info!(
                    "Machine {} reported {} existing terminals",
                    machine_id,
                    terminals.len()
                );

                let reported_ids: HashSet<String> =
                    terminals.iter().map(|t| t.id.clone()).collect();

                // Get persisted terminals for this machine (if any)
                let persisted = self
                    .persisted_terminals
                    .lock()
                    .await
                    .remove(machine_id)
                    .unwrap_or_default();
                let persisted_by_id: HashMap<String, TerminalInfo> = persisted
                    .iter()
                    .map(|terminal| (terminal.id.clone(), terminal.clone()))
                    .collect();
                let persisted_ids: HashSet<String> = persisted_by_id.keys().cloned().collect();

                let mut machines = self.machines.lock().await;
                if let Some(conn) = machines.get_mut(machine_id) {
                    let target_user_id = conn.user_id.clone();
                    let reports_live_sizes = conn
                        .capabilities
                        .iter()
                        .any(|c| c == offdesk_protocol::LIVE_TERMINAL_SIZES_CAPABILITY);

                    // 1. Terminals reported by machine
                    for mut terminal in terminals {
                        if let Some(persisted_terminal) = persisted_by_id.get(&terminal.id) {
                            terminal.workspace_group_id =
                                persisted_terminal.workspace_group_id.clone();
                            // Titles are hub-authoritative so an older machine
                            // sidecar cannot erase an OSC-derived title.
                            terminal.title = persisted_terminal.title.clone();
                            terminal.title_source = persisted_terminal.title_source;
                            terminal.opened_by = persisted_terminal.opened_by.clone();
                            terminal.custom_title = persisted_terminal.custom_title.clone();
                            terminal.last_message_ms = persisted_terminal.last_message_ms;
                            terminal.last_said = persisted_terminal.last_said.clone();
                            // Older nodes report stale startup dimensions on reconnect
                            // instead of live PTY sizes; keep the hub's last known size
                            // so subsequent OpenAttach calls don't poison pty-daemon.
                            if !reports_live_sizes
                                && persisted_terminal.cols > 0
                                && persisted_terminal.rows > 0
                            {
                                terminal.cols = persisted_terminal.cols;
                                terminal.rows = persisted_terminal.rows;
                            }
                        } else if let Ok(db_conn) = self.db.get() {
                            // Not in the in-memory stash (e.g. hub restarted
                            // or the row was marked destroyed): adopt the
                            // stored row so hub-authoritative fields survive.
                            match crate::db::terminal_sessions::find_by_id(&db_conn, &terminal.id)
                            {
                                Ok(Some(row)) => {
                                    if row.destroyed_at.is_some() {
                                        tracing::warn!(
                                            machine_id = %machine_id,
                                            terminal_id = %terminal.id,
                                            "Reviving terminal previously marked destroyed; machine reports it as existing"
                                        );
                                    }
                                    terminal.title = row.title.clone();
                                    terminal.title_source =
                                        crate::db::terminal_sessions::title_source_from_name(
                                            &row.title_source,
                                        );
                                    terminal.workspace_group_id = row.workspace_group_id.clone();
                                    terminal.opened_by =
                                        crate::db::terminal_sessions::opener_from_row(&row);
                                    terminal.custom_title = row.custom_title.clone();
                                    terminal.last_message_ms = row.last_message_at;
                                    terminal.last_said =
                                        crate::db::terminal_sessions::last_said_from_row(&row);
                                }
                                Ok(None) => {}
                                Err(e) => tracing::warn!(
                                    "Failed to look up terminal session on reconnect: {}",
                                    e
                                ),
                            }
                        }
                        conn.terminals.insert(terminal.id.clone(), terminal.clone());

                        if let Ok(db_conn) = self.db.get() {
                            if persisted_ids.contains(&terminal.id) {
                                // Update metadata from machine (machine is ground truth)
                                if let Err(e) = crate::db::terminal_sessions::update_metadata(
                                    &db_conn,
                                    &terminal.id,
                                    &terminal.title,
                                    &terminal.cwd,
                                    terminal.cols,
                                    terminal.rows,
                                ) {
                                    tracing::warn!(
                                        "Failed to update terminal session metadata: {}",
                                        e
                                    );
                                }
                                let _ = crate::db::terminal_sessions::clear_hibernated(
                                    &db_conn,
                                    &terminal.id,
                                );
                            } else {
                                // New terminal — insert to DB
                                if let Err(e) = crate::db::terminal_sessions::insert(
                                    &db_conn,
                                    &terminal.id,
                                    machine_id,
                                    &terminal.title,
                                    &terminal.cwd,
                                    terminal.cols,
                                    terminal.rows,
                                ) {
                                    tracing::warn!(
                                        "Failed to persist terminal session on reconnect: {}",
                                        e
                                    );
                                }
                            }
                            // Clear any in-memory sub-session hibernation state now that the node
                            // reports this terminal as live.
                            self.sub_session_states
                                .lock()
                                .unwrap()
                                .remove(&terminal.id);
                            // If this terminal belongs to a Bot previously marked sleeping/waking/failed
                            // and the node now reports it as live, reconcile it back to active.
                            if let Ok(Some(bot)) =
                                crate::db::terminal_bots::find_active_bot_by_terminal(
                                    &db_conn,
                                    &terminal.id,
                                )
                            {
                                if bot.terminal_id == terminal.id
                                    && bot.sleep_state != offdesk_protocol::BotSleepState::Active
                                {
                                    let _ = crate::db::terminal_bots::compare_and_set_sleep_state(
                                        &db_conn,
                                        &bot.id,
                                        &[
                                            offdesk_protocol::BotSleepState::Hibernating,
                                            offdesk_protocol::BotSleepState::Hibernated,
                                            offdesk_protocol::BotSleepState::Waking,
                                            offdesk_protocol::BotSleepState::WakeFailed,
                                        ],
                                        offdesk_protocol::BotSleepState::Active,
                                        Some(None),
                                    );
                                    self.emit_bot_sleep_state(
                                        bot.user_id,
                                        bot.id,
                                        machine_id.to_string(),
                                        terminal.id.clone(),
                                        offdesk_protocol::BotSleepState::Active,
                                        None,
                                    );
                                }
                            }
                        }

                        if persisted_ids.contains(&terminal.id) {
                            // Was persisted, now reachable again
                            self.send_event(
                                target_user_id.clone(),
                                BrowserEvent::TerminalReachableChanged {
                                    machine_id: machine_id.to_string(),
                                    terminal_id: terminal.id.clone(),
                                    reachable: true,
                                },
                            );
                        } else {
                            // Brand new terminal
                            self.send_event(
                                target_user_id.clone(),
                                BrowserEvent::TerminalCreated { terminal },
                            );
                        }
                    }

                    // 2. Persisted terminals NOT reported by machine — they died
                    let mut died: Vec<&str> = Vec::new();
                    for old_terminal in &persisted {
                        if !reported_ids.contains(&old_terminal.id) {
                            // Never mark an intentionally hibernated terminal as destroyed
                            // when a machine reconnects without it in ExistingTerminals.
                            let hibernated = self
                                .db
                                .get()
                                .ok()
                                .and_then(|db_conn| {
                                    crate::db::terminal_sessions::is_hibernated(
                                        &db_conn,
                                        &old_terminal.id,
                                    )
                                    .ok()
                                })
                                .unwrap_or(false);
                            if hibernated {
                                continue;
                            }
                            died.push(&old_terminal.id);
                            // Power-loss / reboot self-healing: if a lost terminal belongs to
                            // an active Bot (primary or sub-session), transition it to
                            // `hibernated` instead of permanently destroying it so the next
                            // message wakes and resumes seamlessly.
                            if self.recover_lost_bot_terminal_to_hibernated(
                                machine_id,
                                target_user_id.clone(),
                                old_terminal,
                                None,
                            ) {
                                continue;
                            }
                            if let Ok(db_conn) = self.db.get() {
                                if let Err(e) = crate::db::terminal_sessions::mark_destroyed(
                                    &db_conn,
                                    &old_terminal.id,
                                ) {
                                    tracing::warn!(
                                        "Failed to mark stale terminal session as destroyed: {}",
                                        e
                                    );
                                }
                            }
                            if let Some(group_id) = &old_terminal.workspace_group_id {
                                self.prune_auto_tab_if_empty(
                                    target_user_id.as_deref(),
                                    machine_id,
                                    group_id,
                                );
                            }
                            self.end_terminal_runs(target_user_id.clone(), &old_terminal.id);
                            self.send_event(
                                target_user_id.clone(),
                                BrowserEvent::TerminalDestroyed {
                                    machine_id: machine_id.to_string(),
                                    terminal_id: old_terminal.id.clone(),
                                },
                            );
                        }
                    }
                    self.recover_orphaned_bot_primaries(
                        machine_id,
                        conn.user_id.clone(),
                        &reported_ids,
                    );
                    // Only browsers the hub already knows are closed here; if
                    // the node's browser list arrives after this report, the
                    // orphan stays open.
                    self.close_browsers_of_terminals(machine_id, conn, &died);
                }
            }
            MachineToHub::ForegroundProcessResult {
                request_id,
                has_foreground_process,
                process_name,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::ForegroundProcessResult {
                        has_foreground_process,
                        process_name,
                    }));
                }
            }
            MachineToHub::ComposerResult {
                request_id,
                receipt,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let _ = tx.send(Ok(PendingResult::Composer(receipt)));
                }
            }
            MachineToHub::RoutineResult { run_id, ok, output } => {
                self.finish_routine_run(&run_id, Some(machine_id), ok, &output).await;
            }
            MachineToHub::Pong => {}
            MachineToHub::ResourceStats { stats } => {
                let mut machines = self.machines.lock().await;
                if let Some(conn) = machines.get_mut(machine_id) {
                    let target_user_id = conn.user_id.clone();
                    conn.latest_stats = Some(stats.clone());
                    self.send_event(
                        target_user_id,
                        BrowserEvent::MachineStats {
                            machine_id: machine_id.to_string(),
                            stats,
                        },
                    );
                }
            }
            MachineToHub::ModelUsage { usage } => {
                let mut machines = self.machines.lock().await;
                if let Some(conn) = machines.get_mut(machine_id) {
                    let target_user_id = conn.user_id.clone();
                    conn.latest_model_usage = Some(usage.clone());
                    self.send_event(
                        target_user_id,
                        BrowserEvent::MachineModelUsage {
                            machine_id: machine_id.to_string(),
                            usage,
                        },
                    );
                }
            }
            MachineToHub::UpgradeProgress {
                target_version,
                stage,
                message,
                ..
            } => {
                let target_user_id = {
                    let machines = self.machines.lock().await;
                    machines.get(machine_id).and_then(|c| c.user_id.clone())
                };
                self.send_event(
                    target_user_id,
                    BrowserEvent::MachineUpgradeProgress {
                        machine_id: machine_id.to_string(),
                        target_version,
                        stage,
                        message,
                    },
                );
            }
            MachineToHub::AttachDied { attach_id, reason } => {
                // Routing teardown happens in `ws.rs`'s machine recv loop
                // (the router lives on AppState, not on MachineManager).
                // Here we only log so an attach death is visible in traces.
                tracing::info!(
                    attach_id = %attach_id,
                    reason = %reason,
                    "attach died on machine"
                );
            }
            MachineToHub::TerminalDied {
                terminal_id,
                agent,
                resume_argv,
                session_id,
                ..
            } => {
                let last_agent = bot_hibernation::LastAgent {
                    agent,
                    resume_argv,
                    session_id,
                };
                self.handle_terminal_destroyed_internal(machine_id, &terminal_id, last_agent)
                    .await;
            }
            MachineToHub::TerminalResized {
                terminal_id,
                cols,
                rows,
            } => {
                let updated = {
                    let mut machines = self.machines.lock().await;
                    machines.get_mut(machine_id).and_then(|conn| {
                        let target_user_id = conn.user_id.clone();
                        conn.terminals.get_mut(&terminal_id).map(|terminal| {
                            terminal.cols = cols;
                            terminal.rows = rows;
                            (target_user_id, terminal.clone())
                        })
                    })
                };
                if let Some((target_user_id, terminal)) = updated {
                    let db = self.db.clone();
                    let tid = terminal_id.clone();
                    let _ = tokio::task::spawn_blocking(move || {
                        if let Ok(db_conn) = db.get() {
                            if let Err(e) = crate::db::terminal_sessions::update_size(
                                &db_conn,
                                &tid,
                                cols,
                                rows,
                            ) {
                                tracing::warn!("Failed to persist terminal size update: {}", e);
                            }
                        }
                    })
                    .await;
                    self.send_event(target_user_id, BrowserEvent::TerminalResized { terminal });
                }
            }
            MachineToHub::AgentSessionUpdate {
                session_id,
                status,
                title,
                acp_session_id,
                available_models,
                current_model_id,
            } => {
                let idle_dispatch = {
                    let Ok(db_conn) = self.db.get() else {
                        tracing::warn!("No DB connection for agent session update");
                        return;
                    };
                    let existing = match crate::db::agent_sessions::find_session(&db_conn, &session_id)
                    {
                        Ok(Some(row)) => row,
                        Ok(None) => return, // deleted or unknown session: ignore
                        Err(e) => {
                            tracing::warn!("Failed to load agent session {}: {}", session_id, e);
                            return;
                        }
                    };
                    if existing.machine_id != machine_id {
                        tracing::warn!(
                            session_id = %session_id,
                            expected_machine_id = %existing.machine_id,
                            actual_machine_id = %machine_id,
                            "Ignoring AgentSessionUpdate from non-owning machine"
                        );
                        return;
                    }
                    if status == Some(offdesk_protocol::AgentSessionStatus::Starting) {
                        let _ =
                            crate::db::agent_sessions::reset_machine_seq(&db_conn, &session_id);
                    }
                    if let Err(e) = crate::db::agent_sessions::apply_update(
                        &db_conn,
                        &session_id,
                        status,
                        title.as_deref(),
                        acp_session_id.as_deref(),
                        available_models.as_deref(),
                        current_model_id.as_deref(),
                    ) {
                        tracing::warn!("Failed to persist agent session update: {}", e);
                        return;
                    }
                    match crate::db::agent_sessions::find_session(&db_conn, &session_id) {
                        Ok(Some(row)) => {
                            if let Some(st) = status {
                                let _ = self.agent_session_event_tx.send(
                                    AgentSessionLiveEvent::Status {
                                        session_id: session_id.clone(),
                                        status: st,
                                    },
                                );
                            }
                            self.send_event(
                                Some(row.user_id.clone()),
                                BrowserEvent::AgentSessionUpdated {
                                    session: crate::db::agent_sessions::row_to_info(&row),
                                },
                            );
                            if status == Some(offdesk_protocol::AgentSessionStatus::Idle) {
                                crate::bot_ask_delivery::wake_delivery();
                                Some((row.user_id, row.machine_id))
                            } else {
                                None
                            }
                        }
                        Ok(None) => None, // deleted or unknown session: ignore
                        Err(e) => {
                            tracing::warn!("Failed to reload agent session {}: {}", session_id, e);
                            None
                        }
                    }
                };
                if let Some((uid, mid)) = idle_dispatch {
                    self.try_dispatch_next_queued_prompt(&uid, &mid, &session_id)
                        .await;
                }
            }
            MachineToHub::AgentSessionEvent {
                session_id,
                seq: machine_seq,
                event,
            } => {
                let persisted = {
                    let Ok(db_conn) = self.db.get() else {
                        tracing::warn!("No DB connection for agent session event");
                        return;
                    };
                    let row = match crate::db::agent_sessions::find_session(&db_conn, &session_id) {
                        Ok(Some(row)) => row,
                        Ok(None) => return, // deleted or unknown session: ignore
                        Err(e) => {
                            tracing::warn!("Failed to load agent session {}: {}", session_id, e);
                            return;
                        }
                    };
                    if row.machine_id != machine_id {
                        tracing::warn!(
                            session_id = %session_id,
                            expected_machine_id = %row.machine_id,
                            actual_machine_id = %machine_id,
                            "Ignoring AgentSessionEvent from non-owning machine"
                        );
                        return;
                    }
                    // Suppress echoed `UserMessage` already persisted & broadcast by Hub.
                    // Search the entire deque (not just front()) so a missed/failed send
                    // cannot head-of-line poison subsequent prompt echoes.
                    if let offdesk_protocol::AgentEvent::UserMessage { text } = &event {
                        if machine_seq > 0 && machine_seq <= row.last_machine_seq.max(0) as u64 {
                            return;
                        }
                        let matched_hub_echo = {
                            let mut pending = self.hub_persisted_user_messages.lock().unwrap();
                            if let Some(q) = pending.get_mut(&session_id) {
                                if let Some(pos) = q.iter().position(|queued| queued == text) {
                                    q.remove(pos);
                                    if q.is_empty() {
                                        pending.remove(&session_id);
                                    }
                                    true
                                } else {
                                    false
                                }
                            } else {
                                false
                            }
                        };
                        if matched_hub_echo {
                            if machine_seq > 0 {
                                let _ = crate::db::agent_sessions::advance_machine_seq_if_newer(
                                    &db_conn,
                                    &session_id,
                                    machine_seq,
                                );
                            }
                            return;
                        }
                    }
                    let event_json = match serde_json::to_string(&event) {
                        Ok(json) => json,
                        Err(e) => {
                            tracing::warn!("Failed to serialize agent session event: {}", e);
                            return;
                        }
                    };
                    let event_type = agent_event_type_name(&event);
                    match crate::db::agent_sessions::append_event_tx(
                        &db_conn,
                        &session_id,
                        Some(machine_seq),
                        event_type,
                        &event_json,
                        None,
                    ) {
                        Ok(Some(stored_seq)) => Some((row.user_id, stored_seq)),
                        Ok(None) => None, // duplicate machine replay or session deleted
                        Err(e) => {
                            tracing::warn!("Failed to persist agent session event: {}", e);
                            return;
                        }
                    }
                };
                let Some((owner_user_id, stored_seq)) = persisted else {
                    return;
                };
                if let Ok(event_value) = serde_json::to_value(&event) {
                    let _ = self.agent_session_event_tx.send(AgentSessionLiveEvent::Event {
                        session_id: session_id.clone(),
                        seq: stored_seq,
                        event: event_value,
                    });
                }
                self.send_event(
                    Some(owner_user_id),
                    BrowserEvent::AgentSessionEvent {
                        session_id: session_id.clone(),
                        seq: stored_seq,
                        event: event.clone(),
                    },
                );

                // Accumulate `#channel` group-chat replies and auto-post + route `@mentions` on TurnEnded.
                let finished_reply = {
                    let mut map = self.pending_channel_replies.lock().unwrap();
                    match &event {
                        offdesk_protocol::AgentEvent::AgentMessageChunk { text } => {
                            if let Some(pending) = map.get_mut(&session_id) {
                                pending.buffer.push_str(text);
                            }
                            None
                        }
                        offdesk_protocol::AgentEvent::TurnEnded { .. } => map.remove(&session_id),
                        _ => None,
                    }
                };
                if let Some(reply) = finished_reply {
                    let text = reply.buffer.trim().to_string();
                    if !text.is_empty() {
                        if let Ok(conn) = self.db.get() {
                            let _ = crate::db::messages::post_message(
                                &conn,
                                crate::db::messages::NewAgentMessage {
                                    user_id: &reply.user_id,
                                    thread_id: Some(&reply.thread_id),
                                    channel: Some(&reply.channel),
                                    from_terminal_id: Some(&session_id),
                                    from_label: &reply.bot_title,
                                    to_terminal_id: None,
                                    to_label: None,
                                    body: &text,
                                    draft_id: None,
                                },
                            );
                        }
                        if reply.hop < MAX_GROUP_CHAT_HOPS {
                            let _ = self
                                .route_channel_message(
                                    &reply.user_id,
                                    &reply.channel,
                                    &reply.thread_id,
                                    &reply.bot_title,
                                    &text,
                                    reply.hop + 1,
                                )
                                .await;
                        }
                    }
                }
            }
            MachineToHub::AgentBrowserResult {
                request_id,
                data,
                error,
            } => {
                if let Some(tx) = self.pending.lock().await.remove(&request_id) {
                    let result = match error {
                        Some(error) => Err(error),
                        None => Ok(data.unwrap_or_else(|| serde_json::json!({}))),
                    };
                    let _ = tx.send(Ok(PendingResult::AgentBrowser(result)));
                }
            }
            MachineToHub::AgentBrowserCreated { browser }
            | MachineToHub::AgentBrowserUpdated { browser } => {
                self.upsert_agent_browser(machine_id, browser).await;
            }
            MachineToHub::AgentBrowserDestroyed { browser_id } => {
                let removed = {
                    let mut machines = self.machines.lock().await;
                    self.forget_activity(machine_id, &browser_id);
                    machines.get_mut(machine_id).and_then(|conn| {
                        conn.agent_browsers
                            .remove(&browser_id)
                            .map(|_| conn.user_id.clone())
                    })
                };
                if let Some(user_id) = removed {
                    self.send_event(
                        user_id,
                        BrowserEvent::AgentBrowserDestroyed {
                            machine_id: machine_id.to_string(),
                            browser_id: browser_id.clone(),
                        },
                    );
                }
                self.streams.destroy(machine_id, &browser_id);
            }
            MachineToHub::ExistingAgentBrowsers { browsers } => {
                self.replace_agent_browsers(machine_id, browsers).await;
            }
            MachineToHub::ExistingAgentSessions { sessions } => {
                let (connected_at_ms, started_on_conn) = {
                    let machines = self.machines.lock().await;
                    match machines.get(machine_id) {
                        Some(conn) => (
                            Some(conn.connected_at_ms),
                            Some(conn.started_sessions.clone()),
                        ),
                        None => (None, None),
                    }
                };
                let idle_sessions: Vec<(String, String, String)> = {
                    let Ok(db_conn) = self.db.get() else {
                        tracing::warn!("No DB connection for ExistingAgentSessions");
                        return;
                    };
                    match crate::db::agent_sessions::reconcile_machine_live_sessions_fenced(
                        &db_conn,
                        machine_id,
                        &sessions,
                        connected_at_ms,
                        started_on_conn.as_ref(),
                    ) {
                        Ok(outcome) => {
                            for row in outcome.restored {
                                let st = crate::db::agent_sessions::status_from_name(&row.status);
                                let _ = self.agent_session_event_tx.send(
                                    AgentSessionLiveEvent::Status {
                                        session_id: row.id.clone(),
                                        status: st,
                                    },
                                );
                                self.send_event(
                                    Some(row.user_id.clone()),
                                    BrowserEvent::AgentSessionUpdated {
                                        session: crate::db::agent_sessions::row_to_info(&row),
                                    },
                                );
                            }
                            self.broadcast_disconnected_agent_sessions(outcome.disconnected);
                            let mut idle_to_wake = Vec::new();
                            for summary in &sessions {
                                if summary.status == offdesk_protocol::AgentSessionStatus::Idle {
                                    if let Ok(Some(row)) = crate::db::agent_sessions::find_session(
                                        &db_conn,
                                        &summary.session_id,
                                    ) {
                                        if row.machine_id == machine_id {
                                            idle_to_wake.push((
                                                row.user_id,
                                                row.machine_id,
                                                row.id,
                                            ));
                                        }
                                    }
                                }
                            }
                            idle_to_wake
                        }
                        Err(e) => {
                            tracing::warn!(
                                "Failed to reconcile ExistingAgentSessions for {}: {}",
                                machine_id,
                                e
                            );
                            Vec::new()
                        }
                    }
                };
                if !idle_sessions.is_empty() {
                    crate::bot_ask_delivery::wake_delivery();
                    for (uid, mid, sid) in idle_sessions {
                        self.try_dispatch_next_queued_prompt(&uid, &mid, &sid).await;
                    }
                }
            }
            MachineToHub::AgentSessionExited { session_id, reason } => {
                let Ok(db_conn) = self.db.get() else {
                    return;
                };
                let existing = match crate::db::agent_sessions::find_session(&db_conn, &session_id)
                {
                    Ok(Some(row)) => row,
                    Ok(None) => return,
                    Err(e) => {
                        tracing::warn!("Failed to load agent session {}: {}", session_id, e);
                        return;
                    }
                };
                if existing.machine_id != machine_id {
                    tracing::warn!(
                        session_id = %session_id,
                        expected_machine_id = %existing.machine_id,
                        actual_machine_id = %machine_id,
                        "Ignoring AgentSessionExited from non-owning machine"
                    );
                    return;
                }
                self.last_machine_agent_seq
                    .lock()
                    .unwrap()
                    .remove(&session_id);
                self.hub_persisted_user_messages
                    .lock()
                    .unwrap()
                    .remove(&session_id);
                let _ = crate::db::agent_sessions::reset_machine_seq(&db_conn, &session_id);
                tracing::info!(
                    session_id = %session_id,
                    reason = %reason,
                    "agent session exited on machine"
                );
                let interrupted_event =
                    match crate::db::agent_sessions::record_interrupted_turn_if_needed(
                        &db_conn,
                        &existing,
                        Some(&reason),
                    ) {
                        Ok(ev) => ev,
                        Err(e) => {
                            tracing::warn!(
                                "Failed to record interrupted turn event for {}: {}",
                                session_id,
                                e
                            );
                            None
                        }
                    };
                if let Err(e) = crate::db::agent_sessions::set_status(
                    &db_conn,
                    &session_id,
                    offdesk_protocol::AgentSessionStatus::Disconnected,
                ) {
                    tracing::warn!("Failed to mark agent session disconnected: {}", e);
                    return;
                }
                match crate::db::agent_sessions::find_session(&db_conn, &session_id) {
                    Ok(Some(row)) => {
                        self.broadcast_disconnected_agent_sessions(vec![
                            crate::db::agent_sessions::DisconnectedSessionOutcome {
                                row,
                                interrupted_event,
                            },
                        ]);
                    }
                    Ok(None) => {}
                    Err(e) => {
                        tracing::warn!("Failed to reload agent session {}: {}", session_id, e)
                    }
                }
            }
            MachineToHub::EmbedKitikAuthResult {
                request_id,
                ok,
                authenticated,
                user_code,
                verification_url,
                error,
            } => {
                if let Some(tx) = self
                    .pending_embed_kitik_auth
                    .lock()
                    .unwrap()
                    .remove(&request_id)
                {
                    let _ = tx.send(EmbedKitikAuthReply {
                        ok,
                        authenticated,
                        user_code,
                        verification_url,
                        error,
                    });
                }
            }
            MachineToHub::TerminalHibernated {
                request_id,
                terminal_id,
                resume_argv,
                agent,
                session_id,
                cwd,
                cols,
                rows,
                freed_bytes,
            } => {
                self.on_terminal_hibernated(
                    machine_id,
                    request_id,
                    terminal_id,
                    resume_argv,
                    agent,
                    session_id,
                    cwd,
                    cols,
                    rows,
                    freed_bytes,
                )
                .await;
            }
            MachineToHub::TerminalHibernateRejected {
                request_id,
                terminal_id,
                reason,
            } => {
                self.on_terminal_hibernate_rejected(machine_id, request_id, terminal_id, reason)
                    .await;
            }
            MachineToHub::TerminalWoke {
                request_id: _,
                terminal_id,
            } => {
                self.on_terminal_woke(machine_id, terminal_id).await;
            }
            MachineToHub::TerminalWakeError {
                request_id: _,
                terminal_id,
                error,
            } => {
                self.on_terminal_wake_error(machine_id, terminal_id, error)
                    .await;
            }
            MachineToHub::TerminalPromptReady { terminal_id } => {
                self.on_terminal_prompt_ready(machine_id, terminal_id).await;
            }
        }
    }

    async fn handle_terminal_destroyed_internal(
        &self,
        machine_id: &str,
        terminal_id: &str,
        last_agent: bot_hibernation::LastAgent,
    ) {
        // Ignore a stray TerminalDied racing with intentional hibernation.
        if self
            .db
            .get()
            .ok()
            .and_then(|db_conn| crate::db::terminal_sessions::is_hibernated(&db_conn, terminal_id).ok())
            .unwrap_or(false)
        {
            tracing::debug!(
                machine_id = %machine_id,
                terminal_id = %terminal_id,
                "Ignoring TerminalDied for intentionally hibernated terminal"
            );
            return;
        }
        // Mirrors the bookkeeping done for `MachineToHub::TerminalDestroyed`
        // — drop our local terminal record + persistence + browser event.
        let (target_user_id, group_id) = {
            let mut machines = self.machines.lock().await;
            if let Some(conn) = machines.get_mut(machine_id) {
                let terminal = conn.terminals.remove(terminal_id);
                conn.terminal_memory_bytes.remove(terminal_id);
                self.close_browsers_of_terminals(machine_id, conn, &[terminal_id]);
                // An agent's own chat outlives its terminal: it sleeps, and the next
                // message wakes it (OFF-233)
                if let Some(terminal) = &terminal {
                    if self.is_bot_primary_terminal(terminal_id)
                        && self.recover_lost_bot_terminal_to_hibernated(
                            machine_id,
                            conn.user_id.clone(),
                            terminal,
                            Some(last_agent),
                        )
                    {
                        return;
                    }
                }
                let group_id = terminal.and_then(|terminal| terminal.workspace_group_id);
                if let Ok(db_conn) = self.db.get() {
                    if let Err(e) =
                        crate::db::terminal_sessions::mark_destroyed(&db_conn, terminal_id)
                    {
                        tracing::warn!("Failed to mark terminal session as destroyed: {}", e);
                    }
                }
                (conn.user_id.clone(), group_id)
            } else {
                (None, None)
            }
        };
        if let Some(group_id) = group_id {
            self.prune_auto_tab_if_empty(target_user_id.as_deref(), machine_id, &group_id);
        }
        self.end_terminal_runs(target_user_id.clone(), terminal_id);
        self.send_event(
            target_user_id,
            BrowserEvent::TerminalDestroyed {
                machine_id: machine_id.to_string(),
                terminal_id: terminal_id.to_string(),
            },
        );
    }

    pub fn register_device(&self, user_id: &str, device_id: &str) {
        let mut mode_by_user = self.mode.lock().unwrap();
        let mode = mode_by_user
            .entry(user_id.to_string())
            .or_insert_with(new_mode_state);
        *mode
            .connected_devices
            .entry(device_id.to_string())
            .or_insert(0) += 1;

        // Restore control leases that were released when the device disconnected,
        // as long as no other device has claimed them since.
        let mut restored_machines = Vec::new();
        if let Some(machines) = mode.released_leases.remove(device_id) {
            for machine_id in machines {
                if !mode.control_leases.contains_key(&machine_id) {
                    mode.control_leases
                        .insert(machine_id.clone(), device_id.to_string());
                    restored_machines.push(machine_id);
                }
            }
        }
        drop(mode_by_user);

        for machine_id in restored_machines {
            self.send_event(
                Some(user_id.to_string()),
                BrowserEvent::ModeChanged {
                    machine_id,
                    controller_device_id: Some(device_id.to_string()),
                },
            );
        }
    }

    /// Restore any control leases stashed in `released_leases` for `device_id`
    /// on machines that currently have no controller. Called from
    /// `GET /api/bootstrap?device_id=...` so reconnecting clients receive their
    /// restored leases in the initial snapshot instead of flashing a transient
    /// `watching | take control` state before `/ws/events` opens.
    pub fn restore_released_leases_for_device(&self, user_id: &str, device_id: &str) {
        if device_id.is_empty() {
            return;
        }
        let mut mode_by_user = self.mode.lock().unwrap();
        let mut restored_machines = Vec::new();
        if let Some(mode) = mode_by_user.get_mut(user_id) {
            if let Some(machines) = mode.released_leases.remove(device_id) {
                for machine_id in machines {
                    if !mode.control_leases.contains_key(&machine_id) {
                        mode.control_leases
                            .insert(machine_id.clone(), device_id.to_string());
                        restored_machines.push(machine_id);
                    }
                }
            }
        }
        drop(mode_by_user);

        for machine_id in restored_machines {
            self.send_event(
                Some(user_id.to_string()),
                BrowserEvent::ModeChanged {
                    machine_id,
                    controller_device_id: Some(device_id.to_string()),
                },
            );
        }
    }

    pub fn unregister_device(&self, user_id: &str, device_id: &str) {
        let mut mode_by_user = self.mode.lock().unwrap();
        if let Some(mode) = mode_by_user.get_mut(user_id) {
            let mut release_control = false;

            if let Some(count) = mode.connected_devices.get_mut(device_id) {
                if *count > 1 {
                    *count -= 1;
                } else {
                    mode.connected_devices.remove(device_id);
                    release_control = true;
                }
            }

            if release_control {
                let released_machines: Vec<_> = mode
                    .control_leases
                    .iter()
                    .filter_map(|(machine_id, controller_device_id)| {
                        if controller_device_id == device_id {
                            Some(machine_id.clone())
                        } else {
                            None
                        }
                    })
                    .collect();

                // Stash released leases so they can be restored if the device reconnects
                if !released_machines.is_empty() {
                    mode.released_leases
                        .insert(device_id.to_string(), released_machines.clone());
                }

                for machine_id in released_machines {
                    mode.control_leases.remove(&machine_id);
                    tracing::info!(
                        machine_id = %machine_id,
                        device_id = %device_id,
                        "control lease released on device disconnect"
                    );
                    self.send_event(
                        Some(user_id.to_string()),
                        BrowserEvent::ModeChanged {
                            machine_id,
                            controller_device_id: None,
                        },
                    );
                }
            }

            if mode.connected_devices.is_empty()
                && mode.control_leases.is_empty()
                && mode.released_leases.is_empty()
            {
                mode_by_user.remove(user_id);
            }
        }
    }

    pub fn schedule_unregister_device(
        self: &Arc<Self>,
        user_id: String,
        device_id: String,
        grace_period: Duration,
    ) {
        let manager = Arc::clone(self);
        tokio::spawn(async move {
            tokio::time::sleep(grace_period).await;
            manager.unregister_device(&user_id, &device_id);
        });
    }

    pub fn request_control(&self, user_id: &str, machine_id: &str, device_id: &str) {
        if is_headless_device_id(device_id) {
            return;
        }
        let prev = self
            .mode
            .lock()
            .unwrap()
            .entry(user_id.to_string())
            .or_insert_with(new_mode_state)
            .control_leases
            .insert(machine_id.to_string(), device_id.to_string());
        if prev.as_deref() != Some(device_id) {
            tracing::info!(
                machine_id = %machine_id,
                prev = ?prev,
                next = %device_id,
                "control lease updated"
            );
        }
        self.send_event(
            Some(user_id.to_string()),
            BrowserEvent::ModeChanged {
                machine_id: machine_id.to_string(),
                controller_device_id: Some(device_id.to_string()),
            },
        );
    }

    pub fn release_control(&self, user_id: &str, machine_id: &str, device_id: &str) {
        let mut mode_by_user = self.mode.lock().unwrap();
        if let Some(mode) = mode_by_user.get_mut(user_id) {
            // Always clear from released_leases so an explicit release is not
            // accidentally restored on reconnect — even if the grace-period
            // disconnect already removed it from control_leases.
            if let Some(stashed) = mode.released_leases.get_mut(device_id) {
                stashed.retain(|mid| mid != machine_id);
                if stashed.is_empty() {
                    mode.released_leases.remove(device_id);
                }
            }

            if mode
                .control_leases
                .get(machine_id)
                .map(|value| value.as_str())
                == Some(device_id)
            {
                mode.control_leases.remove(machine_id);
                self.send_event(
                    Some(user_id.to_string()),
                    BrowserEvent::ModeChanged {
                        machine_id: machine_id.to_string(),
                        controller_device_id: None,
                    },
                );
            }
            if mode.connected_devices.is_empty()
                && mode.control_leases.is_empty()
                && mode.released_leases.is_empty()
            {
                mode_by_user.remove(user_id);
            }
        }
    }

    pub fn is_controller(&self, user_id: &str, machine_id: &str, device_id: &str) -> bool {
        self.mode.lock().unwrap().get(user_id).and_then(|mode| {
            mode.control_leases
                .get(machine_id)
                .map(|value| value.as_str())
        }) == Some(device_id)
    }

    pub fn get_controller(&self, user_id: &str, machine_id: &str) -> Option<String> {
        self.mode
            .lock()
            .unwrap()
            .get(user_id)
            .and_then(|mode| mode.control_leases.get(machine_id).cloned())
    }

    pub fn get_control_leases(&self, user_id: &str) -> Vec<ControlLeaseSnapshot> {
        self.mode
            .lock()
            .unwrap()
            .get(user_id)
            .map(|mode| {
                mode.control_leases
                    .iter()
                    .map(|(machine_id, controller_device_id)| ControlLeaseSnapshot {
                        machine_id: machine_id.clone(),
                        controller_device_id: Some(controller_device_id.clone()),
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    pub async fn get_machine_stats(
        &self,
        machine_id: &str,
    ) -> Option<offdesk_protocol::ResourceStats> {
        self.machines
            .lock()
            .await
            .get(machine_id)
            .and_then(|c| c.latest_stats.clone())
    }

    pub async fn snapshot_for_user(&self, user_id: &str) -> BrowserStateSnapshot {
        let snapshot_seq = self.next_event_seq.load(Ordering::Acquire);
        let machines = self.machines.lock().await;
        let visible: Vec<_> = machines
            .values()
            .filter(|conn| connection_visible_to(conn, user_id))
            .collect();
        let visible_machine_ids: HashSet<_> =
            visible.iter().map(|conn| conn.info.id.as_str()).collect();

        let machine_stats = visible
            .iter()
            .filter_map(|conn| {
                conn.latest_stats.clone().map(|stats| MachineStatsSnapshot {
                    machine_id: conn.info.id.clone(),
                    stats,
                })
            })
            .collect();

        let mut all_machines: Vec<MachineInfo> =
            visible.iter().map(|conn| conn.info.clone()).collect();
        let mut all_terminals: Vec<TerminalInfo> = visible
            .iter()
            .flat_map(|conn| conn.terminals.values().cloned())
            .collect();
        let workspace_groups: Vec<WorkspaceGroupInfo> = self
            .db
            .get()
            .ok()
            .and_then(|conn| {
                crate::db::workspace_groups::find_workspace_groups_by_user(&conn, user_id).ok()
            })
            .unwrap_or_default()
            .into_iter()
            .map(|group| WorkspaceGroupInfo {
                id: group.id,
                machine_id: group.machine_id,
                name: group.name,
                sort_order: group.sort_order,
                space_id: group.space_id,
            })
            .collect();
        let spaces: Vec<SpaceInfo> = self
            .db
            .get()
            .ok()
            .and_then(|conn| {
                crate::routes::spaces::list_accessible_spaces_for_user(&conn, user_id).ok()
            })
            .unwrap_or_default();
        let workspace_layouts: Vec<WorkspaceLayoutInfo> = self
            .db
            .get()
            .ok()
            .and_then(|conn| {
                crate::db::workspace_layouts::find_workspace_layouts_by_user(&conn, user_id).ok()
            })
            .unwrap_or_default()
            .into_iter()
            .filter_map(|row| {
                match serde_json::from_str::<Option<WorkspaceLayoutNode>>(&row.root_json) {
                    Ok(root) => Some(WorkspaceLayoutInfo {
                        machine_id: row.machine_id,
                        group_key: row.group_key,
                        root,
                        updated_at: row.updated_at,
                    }),
                    Err(error) => {
                        tracing::warn!(
                            "Skipping invalid workspace layout {} for machine {}: {}",
                            row.group_key,
                            row.machine_id,
                            error
                        );
                        None
                    }
                }
            })
            .collect();

        // Include persisted terminals from offline machines owned by this user
        // Clone persisted terminal data and release lock before DB queries
        let persisted_snapshot: Vec<(String, Vec<TerminalInfo>)> = {
            let persisted = self.persisted_terminals.lock().await;
            persisted
                .iter()
                .filter(|(mid, _)| !visible_machine_ids.contains(mid.as_str()))
                .map(|(mid, terms)| (mid.clone(), terms.clone()))
                .collect()
        };

        for (machine_id, terminals) in &persisted_snapshot {
            if let Ok(conn) = self.db.get() {
                if let Ok(Some(machine_row)) =
                    crate::db::machines::find_machine_by_id(&conn, machine_id)
                {
                    if machine_row.user_id == user_id {
                        all_machines.push(MachineInfo {
                            id: machine_row.id,
                            name: machine_row.name,
                            os: machine_row.os.unwrap_or_default(),
                            home_dir: machine_row.home_dir.unwrap_or_default(),
                            production: machine_row.production,
                        });
                        all_terminals.extend(terminals.iter().cloned());
                    }
                }
            }
        }

        // Registered machines with no live connection and no persisted
        // terminals still belong in HOSTS so the user can forget them.
        append_missing_db_machines(&self.db, user_id, &mut all_machines);

        // Space Members see ONLY the specific live/persisted terminals that belong
        // to active Bots in Spaces they joined — never any other terminal on the
        // Owner's machine.
        let shared_bot_terminals: Vec<(String, String, String)> = self
            .db
            .get()
            .ok()
            .and_then(|conn| {
                crate::db::space_members::list_shared_bot_terminals_for_user(&conn, user_id).ok()
            })
            .unwrap_or_default();
        if !shared_bot_terminals.is_empty() {
            let mut existing_terminal_ids: HashSet<String> =
                all_terminals.iter().map(|t| t.id.clone()).collect();
            let mut existing_machine_ids: HashSet<String> =
                all_machines.iter().map(|m| m.id.clone()).collect();
            let shared_term_set: HashSet<String> = shared_bot_terminals
                .iter()
                .map(|(tid, _, _)| tid.clone())
                .collect();
            let mut needed_machine_ids: HashSet<String> = HashSet::new();

            for conn in machines.values() {
                for term in conn.terminals.values() {
                    if shared_term_set.contains(&term.id)
                        && existing_terminal_ids.insert(term.id.clone())
                    {
                        all_terminals.push(term.clone());
                        needed_machine_ids.insert(conn.info.id.clone());
                    }
                }
            }
            for (machine_id, terminals) in &persisted_snapshot {
                for term in terminals {
                    if shared_term_set.contains(&term.id)
                        && existing_terminal_ids.insert(term.id.clone())
                    {
                        all_terminals.push(term.clone());
                        needed_machine_ids.insert(machine_id.clone());
                    }
                }
            }
            for mid in needed_machine_ids {
                if !existing_machine_ids.insert(mid.clone()) {
                    continue;
                }
                if let Some(conn) = machines.get(&mid) {
                    all_machines.push(conn.info.clone());
                } else if let Ok(conn) = self.db.get() {
                    if let Ok(Some(row)) = crate::db::machines::find_machine_by_id(&conn, &mid) {
                        all_machines.push(MachineInfo {
                            id: row.id,
                            name: row.name,
                            os: row.os.unwrap_or_default(),
                            home_dir: row.home_dir.unwrap_or_default(),
                            production: row.production,
                        });
                    }
                }
            }
        }

        let last_focused_terminal_id = self
            .db
            .get()
            .ok()
            .and_then(|conn| crate::db::user_focus::get_user_focus(&conn, user_id).ok())
            .flatten()
            .map(|(terminal_id, _, _)| terminal_id)
            .filter(|terminal_id| {
                all_terminals
                    .iter()
                    .any(|terminal| terminal.id == *terminal_id)
            });

        // Agent sessions come straight from the DB: unlike terminals they
        // stay listed (Disconnected) while their machine is offline.
        // Includes structured sessions belonging to active Bots in shared Spaces
        // where `user_id` is an invited Space Member.
        let (agent_sessions, agent_session_seen): (Vec<AgentSessionInfo>, _) = self
            .db
            .get()
            .ok()
            .map(|conn| {
                let sessions =
                    crate::db::agent_sessions::find_sessions_visible_to_user(&conn, user_id)
                        .unwrap_or_default()
                        .iter()
                        .map(crate::db::agent_sessions::row_to_info)
                        .collect();
                let seen =
                    crate::db::agent_sessions::seen_by_user(&conn, user_id).unwrap_or_default();
                (sessions, seen)
            })
            .unwrap_or_default();

        // Ensure every machine hosting a shared structured session (or shared Bot)
        // is present in `all_machines`, even when the shared Bot has no PTY terminal.
        if !agent_sessions.is_empty() || !shared_bot_terminals.is_empty() {
            let mut existing_machine_ids: HashSet<String> =
                all_machines.iter().map(|m| m.id.clone()).collect();
            let mut extra_machine_ids: HashSet<String> = HashSet::new();
            for s in &agent_sessions {
                if !existing_machine_ids.contains(&s.machine_id) {
                    extra_machine_ids.insert(s.machine_id.clone());
                }
            }
            for (_, mid, _) in &shared_bot_terminals {
                if !existing_machine_ids.contains(mid) {
                    extra_machine_ids.insert(mid.clone());
                }
            }
            for mid in extra_machine_ids {
                if !existing_machine_ids.insert(mid.clone()) {
                    continue;
                }
                if let Some(conn) = machines.get(&mid) {
                    all_machines.push(conn.info.clone());
                } else if let Ok(conn) = self.db.get() {
                    if let Ok(Some(row)) = crate::db::machines::find_machine_by_id(&conn, &mid) {
                        all_machines.push(MachineInfo {
                            id: row.id,
                            name: row.name,
                            os: row.os.unwrap_or_default(),
                            home_dir: row.home_dir.unwrap_or_default(),
                            production: row.production,
                        });
                    }
                }
            }
        }
        let mut agent_browsers: Vec<AgentBrowserInfo> = visible
            .iter()
            .flat_map(|conn| conn.agent_browsers.values().cloned())
            .collect();
        agent_browsers.sort_by(|a, b| a.id.cmp(&b.id));

        BrowserStateSnapshot {
            snapshot_seq,
            last_focused_terminal_id,
            machines: all_machines,
            terminals: all_terminals,
            workspace_groups,
            spaces,
            workspace_layouts,
            machine_stats,
            control_leases: self
                .get_control_leases(user_id)
                .into_iter()
                .filter(|lease| visible_machine_ids.contains(lease.machine_id.as_str()))
                .collect(),
            agent_sessions,
            agent_session_seen,
            agent_browsers,
            agent_runs: self.runs_for_snapshot(user_id),
            side_chats: self
                .db
                .get()
                .ok()
                .and_then(|conn| crate::db::side_chats::list_for_user(&conn, user_id).ok())
                .unwrap_or_default(),
        }
    }

    /// Sends every agent run update to the webhook worker from now on.
    pub fn set_webhook_sink(
        &self,
        sink: tokio::sync::mpsc::UnboundedSender<crate::webhooks::HubUpdate>,
    ) {
        let _ = self.webhook_sink.set(sink);
    }

    pub(crate) fn broadcast_disconnected_agent_sessions(
        &self,
        outcomes: Vec<crate::db::agent_sessions::DisconnectedSessionOutcome>,
    ) {
        broadcast_disconnected_agent_sessions_raw(
            &self.db,
            &self.agent_session_event_tx,
            &self.event_tx,
            &self.event_history,
            &self.next_event_seq,
            outcomes,
        );
    }

    pub(crate) fn send_event(&self, target_user_id: Option<String>, event: BrowserEvent) {
        // Runs and machines coming and going, for webhooks and bridges (the worker finds a
        // run's owner from its machine when no user is named)
        if let Some(sink) = self.webhook_sink.get() {
            let update = match &event {
                BrowserEvent::AgentRunUpdated { run } => {
                    Some(crate::webhooks::HubUpdate::Run(target_user_id.clone(), run.clone()))
                }
                BrowserEvent::MachineOnline { machine } => Some(crate::webhooks::HubUpdate::Machine {
                    machine_id: machine.id.clone(),
                    online: true,
                    agents: None,
                }),
                BrowserEvent::MachineOffline { machine_id } => Some(crate::webhooks::HubUpdate::Machine {
                    machine_id: machine_id.clone(),
                    online: false,
                    agents: None,
                }),
                _ => None,
            };
            if let Some(update) = update {
                let _ = sink.send(update);
            }
        }
        if matches!(
            event,
            BrowserEvent::AgentBrowserCreated { .. }
                | BrowserEvent::AgentBrowserUpdated { .. }
                | BrowserEvent::AgentBrowserDestroyed { .. }
        ) {
            self.agent_browser_changes.send_modify(|n| *n += 1);
        }
        let fanout_members: Vec<String> = match target_user_id.as_deref() {
            Some(owner_uid) => Self::shared_space_event_recipients(&self.db, owner_uid, &event),
            None => Vec::new(),
        };
        publish_browser_event(
            &self.event_tx,
            &self.event_history,
            &self.next_event_seq,
            target_user_id,
            event.clone(),
        );
        for member_uid in fanout_members {
            publish_browser_event(
                &self.event_tx,
                &self.event_history,
                &self.next_event_seq,
                Some(member_uid),
                event.clone(),
            );
        }
    }

    fn shared_space_event_recipients(
        db: &crate::db::DbPool,
        owner_uid: &str,
        event: &BrowserEvent,
    ) -> Vec<String> {
        let Some(conn) = db.try_get() else {
            return Vec::new();
        };
        let raw = match event {
            BrowserEvent::AgentTranscriptDelta { terminal_id, .. }
            | BrowserEvent::BotAskUpdated { terminal_id, .. }
            | BrowserEvent::BotSleepStateChanged { terminal_id, .. }
            | BrowserEvent::TerminalDestroyed { terminal_id, .. }
            | BrowserEvent::TerminalReachableChanged { terminal_id, .. } => {
                crate::db::space_members::list_member_user_ids_for_terminal(&conn, terminal_id)
                    .unwrap_or_default()
            }
            BrowserEvent::TerminalUpdated { terminal }
            | BrowserEvent::TerminalResized { terminal } => {
                crate::db::space_members::list_member_user_ids_for_terminal(&conn, &terminal.id)
                    .unwrap_or_default()
            }
            BrowserEvent::TerminalQueueUpdated(snapshot) => {
                crate::db::space_members::list_member_user_ids_for_terminal(
                    &conn,
                    &snapshot.terminal_id,
                )
                .unwrap_or_default()
            }
            BrowserEvent::AgentRunUpdated { run } => run
                .terminal_id
                .as_deref()
                .and_then(|tid| {
                    crate::db::space_members::list_member_user_ids_for_terminal(&conn, tid).ok()
                })
                .unwrap_or_default(),
            BrowserEvent::TerminalBotsChanged { bot_id, .. } => {
                crate::db::terminal_bots::find_bot_by_id(&conn, bot_id)
                    .ok()
                    .flatten()
                    .and_then(|b| b.space_id)
                    .and_then(|sid| {
                        crate::db::space_members::list_space_member_user_ids(&conn, &sid).ok()
                    })
                    .unwrap_or_default()
            }
            BrowserEvent::DraftCreated { draft, .. } | BrowserEvent::DraftUpdated { draft, .. } => {
                draft
                    .space_id
                    .as_deref()
                    .and_then(|sid| {
                        crate::db::space_members::list_space_member_user_ids(&conn, sid).ok()
                    })
                    .unwrap_or_default()
            }
            BrowserEvent::OpenArtifactChanged { space_id, .. } => space_id
                .as_deref()
                .and_then(|sid| {
                    crate::db::space_members::list_space_member_user_ids(&conn, sid).ok()
                })
                .unwrap_or_default(),
            BrowserEvent::TodoCreated { todo } | BrowserEvent::TodoUpdated { todo } => todo
                .space_id
                .as_deref()
                .and_then(|sid| {
                    crate::db::space_members::list_space_member_user_ids(&conn, sid).ok()
                })
                .unwrap_or_default(),
            BrowserEvent::SpaceUpdated { space } => {
                crate::db::space_members::list_space_member_user_ids(&conn, &space.id)
                    .unwrap_or_default()
            }
            BrowserEvent::SpaceDeleted { space_id } => {
                crate::db::space_members::list_space_member_user_ids(&conn, space_id)
                    .unwrap_or_default()
            }
            BrowserEvent::AgentSessionCreated { session }
            | BrowserEvent::AgentSessionUpdated { session } => {
                crate::db::space_members::list_member_user_ids_for_agent_session(
                    &conn,
                    &session.id,
                    session.space_id.as_deref(),
                )
                .unwrap_or_default()
            }
            BrowserEvent::AgentSessionEvent { session_id, .. }
            | BrowserEvent::AgentSessionDestroyed { session_id }
            | BrowserEvent::AgentSessionRewound { session_id, .. } => {
                crate::db::space_members::list_member_user_ids_for_agent_session(
                    &conn,
                    session_id,
                    None,
                )
                .unwrap_or_default()
            }
            _ => Vec::new(),
        };
        let mut seen = HashSet::new();
        raw.into_iter()
            .filter(|uid| uid != owner_uid && seen.insert(uid.clone()))
            .collect()
    }

    /// Flush the current event sequence to the database
    pub fn flush_event_seq(&self) {
        let seq = self.next_event_seq.load(Ordering::Acquire);
        if let Ok(conn) = self.db.get() {
            if let Err(e) = crate::db::hub_state::set(&conn, "next_event_seq", &seq.to_string()) {
                tracing::warn!("Failed to flush event sequence to DB: {}", e);
            }
        }
    }

    /// Start the background task that periodically flushes event sequence
    pub fn start_seq_flush_task(self: &Arc<Self>) {
        let manager = Arc::clone(self);
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(5));
            loop {
                interval.tick().await;
                let m = Arc::clone(&manager);
                let _ = tokio::task::spawn_blocking(move || m.flush_event_seq()).await;
            }
        });
    }

    async fn resolve_fs_transfer(&self, request_id: &str, reply: FsTransferReply) {
        if let Some(tx) = self.pending.lock().await.remove(request_id) {
            let _ = tx.send(Ok(PendingResult::FsTransfer(reply)));
        }
    }

    async fn register_pending(
        &self,
        request_id: &str,
    ) -> oneshot::Receiver<Result<PendingResult, String>> {
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(request_id.to_string(), tx);
        rx
    }

    pub async fn draft_task(
        &self,
        user_id: &str,
        machine_id: &str,
        payload: offdesk_protocol::TaskDraftPayload,
    ) -> Result<TaskDraftReply, String> {
        let request_id = format!("task-draft-{}", uuid::Uuid::new_v4());
        let rx = self.register_pending(&request_id).await;
        let cmd_tx = {
            let machines = self.machines.lock().await;
            machines
                .get(machine_id)
                .filter(|conn| connection_visible_to(conn, user_id))
                .map(|conn| conn.cmd_tx.clone())
        };
        let sent = match cmd_tx {
            Some(tx) => tx
                .send(HubToMachine::DraftTask {
                    request_id: request_id.clone(),
                    payload,
                })
                .await
                .is_ok(),
            None => false,
        };
        if !sent {
            self.remove_pending(&request_id).await;
            return Err("Target machine is offline or unavailable".into());
        }
        match tokio::time::timeout(std::time::Duration::from_secs(65), rx).await {
            Ok(Ok(Ok(PendingResult::TaskDraft(reply)))) => Ok(reply),
            Ok(Ok(Err(err))) => Err(err),
            Ok(Ok(_)) => Err("Unexpected reply type for draft_task".into()),
            Ok(Err(_)) => Err("Machine disconnected while analyzing task".into()),
            Err(_) => {
                self.remove_pending(&request_id).await;
                Err("Local AI task analysis timed out".into())
            }
        }
    }

    /// Find an online machine visible to `user_id` capable of running Second Brain
    /// consultations (`CONSULT_CAPABILITY`), preferring `preferred_machine_id`.
    /// Returns `(machine_id, home_dir)`.
    pub async fn find_consult_machine(
        &self,
        user_id: &str,
        preferred_machine_id: Option<&str>,
    ) -> Result<(String, String), String> {
        let machines = self.machines.lock().await;
        let visible: Vec<&MachineConnection> = machines
            .values()
            .filter(|conn| connection_visible_to(conn, user_id))
            .collect();
        if visible.is_empty() {
            return Err("No online machine available for Second Brain consultation".into());
        }

        let supports = |conn: &MachineConnection| {
            conn.capabilities
                .iter()
                .any(|c| c == offdesk_protocol::CONSULT_CAPABILITY)
        };

        if let Some(pref) = preferred_machine_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if let Some(conn) = visible.iter().find(|c| c.info.id == pref && supports(c)) {
                return Ok((conn.info.id.clone(), conn.info.home_dir.clone()));
            }
        }

        let mut capable: Vec<&MachineConnection> =
            visible.into_iter().filter(|c| supports(c)).collect();
        capable.sort_by(|a, b| a.info.id.cmp(&b.info.id));
        if let Some(conn) = capable.first() {
            return Ok((conn.info.id.clone(), conn.info.home_dir.clone()));
        }

        Err(format!(
            "No online machine supports Second Brain ({}); please upgrade the node",
            offdesk_protocol::CONSULT_CAPABILITY
        ))
    }

    pub async fn run_consult(
        &self,
        user_id: &str,
        machine_id: &str,
        request_id: String,
        payload: offdesk_protocol::ConsultRequestPayload,
    ) -> Result<ConsultReply, String> {
        let rx = self.register_pending(&request_id).await;
        let cmd_tx = {
            let machines = self.machines.lock().await;
            machines
                .get(machine_id)
                .filter(|conn| connection_visible_to(conn, user_id))
                .map(|conn| conn.cmd_tx.clone())
        };
        let sent = match cmd_tx {
            Some(tx) => tx
                .send(HubToMachine::RunConsult {
                    request_id: request_id.clone(),
                    payload,
                })
                .await
                .is_ok(),
            None => false,
        };
        if !sent {
            self.remove_pending(&request_id).await;
            return Err("Target machine is offline or unavailable".into());
        }
        match tokio::time::timeout(std::time::Duration::from_secs(310), rx).await {
            Ok(Ok(Ok(PendingResult::Consult(reply)))) => Ok(reply),
            Ok(Ok(Err(err))) => Err(err),
            Ok(Ok(_)) => Err("Unexpected reply type for run_consult".into()),
            Ok(Err(_)) => Err("Machine disconnected during Second Brain consultation".into()),
            Err(_) => {
                self.remove_pending(&request_id).await;
                Err("Second Brain consultation timed out (310s)".into())
            }
        }
    }

    async fn remove_pending(&self, request_id: &str) {
        self.pending.lock().await.remove(request_id);
    }

    fn build_event_subscription(&self, user_id: Option<&str>, after_seq: u64) -> EventSubscription {
        let rx = self.event_tx.subscribe();
        let history = self.event_history.lock().unwrap();
        let requires_resync = history_has_gap_after_seq(&history, after_seq);
        let replay = if requires_resync {
            Vec::new()
        } else {
            history
                .iter()
                .filter(|envelope| envelope.seq > after_seq && event_visible_to(envelope, user_id))
                .map(|envelope| BrowserEventEnvelope {
                    seq: envelope.seq,
                    event: envelope.event.clone(),
                })
                .collect()
        };

        EventSubscription {
            replay,
            receiver: rx,
            requires_resync,
        }
    }

    #[cfg(test)]
    async fn pending_count_for_tests(&self) -> usize {
        self.pending.lock().await.len()
    }
}

fn new_mode_state() -> ModeState {
    ModeState {
        control_leases: HashMap::new(),
        connected_devices: HashMap::new(),
        released_leases: HashMap::new(),
    }
}

/// One viewer of an agent browser's screencast. Dropping it detaches the
/// viewer; the last one out stops the node's screencast. Tying this to `Drop`
/// (not to a close message) covers sockets that are aborted rather than
/// closed.
pub struct AgentBrowserViewer {
    manager: Arc<MachineManager>,
    machine_id: String,
    browser_id: String,
    id: u64,
    device_id: Option<String>,
}

impl AgentBrowserViewer {
    /// The viewer drew the last frame.
    pub async fn ack(&self) {
        let actions = self
            .manager
            .streams
            .viewer_ack(&self.machine_id, &self.browser_id, self.id);
        self.manager
            .send_node_actions(&self.machine_id, &self.browser_id, actions)
            .await;
    }

    /// The viewer asked for different quality/size.
    pub async fn set_params(&self, params: Params) {
        let actions =
            self.manager
                .streams
                .set_params(&self.machine_id, &self.browser_id, self.id, params);
        self.manager
            .send_node_actions(&self.machine_id, &self.browser_id, actions)
            .await;
    }
}

impl Drop for AgentBrowserViewer {
    fn drop(&mut self) {
        if let Some(device) = &self.device_id {
            let key = (self.machine_id.clone(), self.browser_id.clone());
            {
                let mut viewers = self.manager.agent_browser_viewers.lock().unwrap();
                if let Some(devices) = viewers.get_mut(&key) {
                    if let Some(count) = devices.get_mut(device) {
                        *count = count.saturating_sub(1);
                        if *count == 0 {
                            devices.remove(device);
                        }
                    }
                    if devices.is_empty() {
                        viewers.remove(&key);
                    }
                }
            }
            if let Ok(handle) = tokio::runtime::Handle::try_current() {
                let manager = self.manager.clone();
                let (machine_id, browser_id) = key;
                handle.spawn(async move {
                    manager
                        .reconcile_control_timer(&machine_id, &browser_id)
                        .await;
                });
            }
        }
        let actions =
            self.manager
                .streams
                .remove_viewer(&self.machine_id, &self.browser_id, self.id);
        if actions.is_empty() {
            return;
        }
        let manager = self.manager.clone();
        let machine_id = self.machine_id.clone();
        let browser_id = self.browser_id.clone();
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                manager
                    .send_node_actions(&machine_id, &browser_id, actions)
                    .await;
            });
        }
    }
}

fn connection_visible_to(conn: &MachineConnection, user_id: &str) -> bool {
    conn.user_id
        .as_deref()
        .map(|owner| owner == user_id)
        .unwrap_or(true)
}

fn machine_info_from_row(row: &crate::db::types::MachineRow) -> MachineInfo {
    MachineInfo {
        id: row.id.clone(),
        name: row.name.clone(),
        os: row.os.clone().unwrap_or_default(),
        home_dir: row.home_dir.clone().unwrap_or_default(),
        production: row.production,
    }
}

fn append_missing_db_machines(
    db: &crate::db::DbPool,
    user_id: &str,
    machines: &mut Vec<MachineInfo>,
) {
    let Ok(conn) = db.get() else {
        return;
    };
    let Ok(rows) = crate::db::machines::find_machines_by_user(&conn, user_id) else {
        return;
    };
    let seen: HashSet<String> = machines.iter().map(|machine| machine.id.clone()).collect();
    for row in rows {
        if seen.contains(&row.id) {
            continue;
        }
        machines.push(machine_info_from_row(&row));
    }
}

fn event_visible_to(envelope: &EventEnvelope, user_id: Option<&str>) -> bool {
    match envelope.target_user_id.as_deref() {
        Some(target_user_id) => user_id == Some(target_user_id),
        None => true,
    }
}

fn history_has_gap_after_seq(history: &VecDeque<EventEnvelope>, after_seq: u64) -> bool {
    if after_seq == 0 || history.is_empty() {
        return false;
    }

    let Some(oldest_seq) = history.front().map(|envelope| envelope.seq) else {
        return false;
    };

    after_seq.saturating_add(1) < oldest_seq
}

impl MachineManager {
    /// Set or clear a user-defined manual display title for a terminal,
    /// persisting to SQLite and broadcasting `TerminalUpdated` to all clients.
    pub async fn set_terminal_custom_title(
        &self,
        user_id: &str,
        machine_id: &str,
        terminal_id: &str,
        custom_title: Option<String>,
    ) -> Result<Option<TerminalInfo>, String> {
        let mut updated_terminal: Option<TerminalInfo> = None;
        {
            let mut machines = self.machines.lock().await;
            if let Some(conn) = machines.get_mut(machine_id) {
                if conn.user_id.as_deref() == Some(user_id) {
                    if let Some(term) = conn.terminals.get_mut(terminal_id) {
                        term.custom_title = custom_title.clone();
                        updated_terminal = Some(term.clone());
                    }
                }
            }
        }
        if updated_terminal.is_none() {
            let mut persisted = self.persisted_terminals.lock().await;
            if let Some(list) = persisted.get_mut(machine_id) {
                if let Some(term) = list.iter_mut().find(|t| t.id == terminal_id) {
                    term.custom_title = custom_title.clone();
                    updated_terminal = Some(term.clone());
                }
            }
        }

        let db_conn = self.db.get().map_err(|e| format!("DB error: {e}"))?;
        let rows_changed = crate::db::terminal_sessions::set_custom_title(
            &db_conn,
            machine_id,
            terminal_id,
            custom_title.as_deref(),
        )
        .map_err(|e| format!("DB error: {e}"))?;

        if let Some(terminal) = updated_terminal {
            self.send_event(
                Some(user_id.to_string()),
                BrowserEvent::TerminalUpdated {
                    terminal: terminal.clone(),
                },
            );
            return Ok(Some(terminal));
        }

        if rows_changed == 0 {
            return Ok(None);
        }
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_db() -> crate::db::DbPool {
        let pool = crate::db::create_pool(":memory:").unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
        }
        pool
    }

    fn machine(id: &str) -> MachineInfo {
        MachineInfo {
            id: id.to_string(),
            name: format!("machine-{id}"),
            os: "linux".to_string(),
            home_dir: "/tmp".to_string(),
            production: false,
        }
    }

    fn terminal(machine_id: &str, id: &str) -> TerminalInfo {
        TerminalInfo {
            id: id.to_string(),
            machine_id: machine_id.to_string(),
            title: format!("Terminal {id}"),
            cwd: "/tmp".to_string(),
            title_source: Default::default(),
            workspace_group_id: None,
            cols: 80,
            rows: 24,
            attention: None,
            opened_by: None,
            last_activity_ms: None,
            last_message_ms: None,
            last_said: None,
            custom_title: None,
            reachable: true,
        }
    }

    fn stats() -> offdesk_protocol::ResourceStats {
        offdesk_protocol::ResourceStats {
            cpu_percent: 12.5,
            memory_total: 1024,
            memory_used: 512,
            swap_total: 0,
            swap_used: 0,
            disks: vec![offdesk_protocol::DiskInfo {
                mount_point: "/".to_string(),
                total_bytes: 2048,
                used_bytes: 1024,
            }],
        }
    }

    #[tokio::test]
    async fn manager_filters_machines_and_terminals_by_user() {
        let manager = MachineManager::new(test_db());

        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .register_machine(machine("machine-b"), Some("user-b".to_string()))
            .await;

        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;
        manager
            .handle_machine_message(
                "machine-b",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-b", "term-b")],
                },
            )
            .await;

        let visible_machines = manager.list_machines_for_user("user-a").await;
        assert_eq!(visible_machines.len(), 1);
        assert_eq!(visible_machines[0].id, "machine-a");

        let visible_terminals = manager.list_terminals_for_user("user-a", None).await;
        assert_eq!(visible_terminals.len(), 1);
        assert_eq!(visible_terminals[0].id, "term-a");

        assert!(
            manager
                .user_can_access_terminal("user-a", "machine-a", "term-a")
                .await
        );
        assert!(
            !manager
                .user_can_access_terminal("user-a", "machine-b", "term-b")
                .await
        );
    }

    #[test]
    fn mode_state_is_scoped_per_user_and_machine() {
        let manager = MachineManager::new(test_db());

        manager.request_control("user-a", "machine-a", "device-a");
        manager.request_control("user-a", "machine-b", "device-b");
        manager.request_control("user-b", "machine-c", "device-c");

        assert_eq!(
            manager.get_controller("user-a", "machine-a"),
            Some("device-a".to_string())
        );
        assert_eq!(
            manager.get_controller("user-a", "machine-b"),
            Some("device-b".to_string())
        );
        assert_eq!(
            manager.get_controller("user-b", "machine-c"),
            Some("device-c".to_string())
        );
        assert!(manager.is_controller("user-a", "machine-a", "device-a"));
        assert!(!manager.is_controller("user-a", "machine-a", "device-b"));
        assert!(manager.is_controller("user-a", "machine-b", "device-b"));

        manager.release_control("user-a", "machine-a", "device-a");

        assert_eq!(manager.get_controller("user-a", "machine-a"), None);
        assert_eq!(
            manager.get_controller("user-a", "machine-b"),
            Some("device-b".to_string())
        );
        assert_eq!(
            manager.get_controller("user-b", "machine-c"),
            Some("device-c".to_string())
        );
    }

    #[test]
    fn requesting_control_is_last_writer_wins() {
        let manager = MachineManager::new(test_db());

        manager.request_control("user-a", "machine-a", "device-a");
        manager.request_control("user-a", "machine-a", "device-b");

        assert!(!manager.is_controller("user-a", "machine-a", "device-a"));
        assert!(manager.is_controller("user-a", "machine-a", "device-b"));
        assert_eq!(
            manager.get_controller("user-a", "machine-a"),
            Some("device-b".to_string())
        );
    }

    #[test]
    fn headless_callers_do_not_steal_interactive_control_lease() {
        let manager = MachineManager::new(test_db());
        let mut rx = manager.subscribe_events();

        manager.request_control("user-a", "machine-a", "desktop-uuid");
        assert_eq!(
            manager.get_controller("user-a", "machine-a").as_deref(),
            Some("desktop-uuid")
        );
        // Drain the interactive claim event.
        let _ = rx.try_recv();

        // CLI and bridge device IDs must not evict the interactive controller or emit ModeChanged.
        manager.request_control("user-a", "machine-a", "cli-9950");
        manager.request_control("user-a", "machine-a", "cli");
        manager.request_control("user-a", "machine-a", "bridge-metawork");

        assert_eq!(
            manager.get_controller("user-a", "machine-a").as_deref(),
            Some("desktop-uuid")
        );
        assert!(rx.try_recv().is_err(), "headless claim must not broadcast ModeChanged");

        // Headless callers are still allowed to pass mutating route control gates.
        assert!(control_action_allowed(
            Some("desktop-uuid"),
            Some("cli-9950"),
        ));
        assert!(control_action_allowed(
            Some("desktop-uuid"),
            Some("bridge-metawork"),
        ));
        assert!(control_action_allowed(
            None,
            Some("cli"),
        ));
        // Another interactive device is still rejected until it explicitly takes control.
        assert!(!control_action_allowed(
            Some("desktop-uuid"),
            Some("phone-uuid"),
        ));
    }

    #[test]
    fn msg_wake_suppressed_while_human_typing_or_waiter_active() {
        let manager = MachineManager::new(test_db());

        assert!(is_msg_wake_device_id("cli-msg-wake-12345"));
        assert!(!is_msg_wake_device_id("cli-12345"));
        assert!(!is_msg_wake_device_id("desktop-uuid"));

        assert!(is_sgr_mouse_report_only(""));
        assert!(is_sgr_mouse_report_only("\x1b[<64;10;5M"));
        assert!(is_sgr_mouse_report_only("\x1b[<0;10;5M\x1b[<0;10;5m"));
        assert!(!is_sgr_mouse_report_only("hello"));
        assert!(!is_sgr_mouse_report_only("\x1b[<64;10;5Ma"));

        // Idle terminal with no waiter is eligible for wake.
        assert_eq!(manager.msg_wake_suppression_reason("term-1", Some("thread-1")), None);

        // Recording human input suppresses wake on that terminal only.
        manager.record_human_input("term-1");
        assert_eq!(
            manager.msg_wake_suppression_reason("term-1", Some("thread-1")),
            Some("human_typing")
        );
        assert_eq!(manager.msg_wake_suppression_reason("term-2", Some("thread-1")), None);

        // Active msg wait suppresses wake by terminal_id or thread_id.
        manager.record_msg_wait(Some("term-2"), Some("thread-2"));
        assert_eq!(
            manager.msg_wake_suppression_reason("term-2", None),
            Some("active_waiter")
        );
        assert_eq!(
            manager.msg_wake_suppression_reason("term-3", Some("thread-2")),
            Some("active_waiter")
        );
        assert_eq!(
            manager.msg_wake_suppression_reason("term-3", Some("thread-other")),
            None
        );
    }

    #[test]
    fn unregistering_a_device_releases_its_machine_control() {
        let manager = MachineManager::new(test_db());

        manager.register_device("user-a", "device-a");
        manager.request_control("user-a", "machine-a", "device-a");

        manager.unregister_device("user-a", "device-a");

        assert_eq!(manager.get_controller("user-a", "machine-a"), None);
    }

    #[tokio::test]
    async fn scheduled_disconnect_releases_control_after_grace_period() {
        let manager = Arc::new(MachineManager::new(test_db()));

        manager.register_device("user-a", "device-a");
        manager.request_control("user-a", "machine-a", "device-a");

        manager.schedule_unregister_device(
            "user-a".to_string(),
            "device-a".to_string(),
            Duration::from_millis(10),
        );

        tokio::time::sleep(Duration::from_millis(25)).await;

        assert_eq!(manager.get_controller("user-a", "machine-a"), None);
    }

    #[tokio::test]
    async fn reconnect_before_scheduled_disconnect_keeps_control() {
        let manager = Arc::new(MachineManager::new(test_db()));

        manager.register_device("user-a", "device-a");
        manager.request_control("user-a", "machine-a", "device-a");

        manager.schedule_unregister_device(
            "user-a".to_string(),
            "device-a".to_string(),
            Duration::from_millis(20),
        );

        tokio::time::sleep(Duration::from_millis(5)).await;
        manager.register_device("user-a", "device-a");
        tokio::time::sleep(Duration::from_millis(30)).await;

        assert_eq!(
            manager.get_controller("user-a", "machine-a"),
            Some("device-a".to_string())
        );
    }

    #[tokio::test]
    async fn snapshot_for_user_includes_visible_state_and_sequence_watermark() {
        let manager = MachineManager::new(test_db());

        {
            let conn = manager.db.get().unwrap();
            crate::db::users::create_user(
                &conn, "user-a", "test", "user-a", "User A", None, "user",
            )
            .unwrap();
            crate::db::user_focus::set_user_focus(&conn, "user-a", "term-a", "machine-a").unwrap();
        }

        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .register_machine(machine("machine-b"), Some("user-b".to_string()))
            .await;

        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;
        manager
            .handle_machine_message("machine-a", MachineToHub::ResourceStats { stats: stats() })
            .await;
        manager.register_device("user-a", "device-a");
        manager.request_control("user-a", "machine-a", "device-a");

        let snapshot = manager.snapshot_for_user("user-a").await;

        assert_eq!(snapshot.machines.len(), 1);
        assert_eq!(snapshot.machines[0].id, "machine-a");
        assert_eq!(snapshot.terminals.len(), 1);
        assert_eq!(snapshot.terminals[0].id, "term-a");
        assert_eq!(snapshot.machine_stats.len(), 1);
        assert_eq!(snapshot.machine_stats[0].machine_id, "machine-a");
        assert_eq!(snapshot.control_leases.len(), 1);
        assert_eq!(snapshot.control_leases[0].machine_id, "machine-a");
        assert_eq!(snapshot.last_focused_terminal_id.as_deref(), Some("term-a"));
        assert_eq!(
            snapshot.control_leases[0].controller_device_id.as_deref(),
            Some("device-a")
        );
        assert!(snapshot.snapshot_seq > 0);

        {
            let conn = manager.db.get().unwrap();
            crate::db::user_focus::set_user_focus(&conn, "user-a", "destroyed-term", "machine-a")
                .unwrap();
        }
        assert_eq!(
            manager
                .snapshot_for_user("user-a")
                .await
                .last_focused_terminal_id,
            None
        );
    }

    #[tokio::test]
    async fn terminal_resized_event_propagates_machine_reported_size_to_snapshot() {
        // Resize is now driven by the controller's browser → AttachResize →
        // machine calls `tmux resize-window` → emits TerminalResized back.
        // Hub's job is to update its TerminalInfo + persist + broadcast.
        let manager = MachineManager::new(test_db());

        let (_conn_id, _cmd_rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;

        let snapshot = manager.snapshot_for_user("user-a").await;
        let mut subscription = manager.subscribe_events_after("user-a", snapshot.snapshot_seq);

        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalResized {
                    terminal_id: "term-a".to_string(),
                    cols: 132,
                    rows: 40,
                },
            )
            .await;

        let updated_snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(updated_snapshot.terminals.len(), 1);
        assert_eq!(updated_snapshot.terminals[0].cols, 132);
        assert_eq!(updated_snapshot.terminals[0].rows, 40);

        let envelope = subscription.receiver.recv().await.unwrap();
        assert!(matches!(
            envelope.event,
            BrowserEvent::TerminalResized { terminal }
                if terminal.id == "term-a" && terminal.cols == 132 && terminal.rows == 40
        ));
    }

    #[tokio::test]
    async fn terminal_activity_is_scoped_deduplicated_and_in_bootstrap() {
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        seed_machine(&pool, "user-b", "machine-b");
        let manager = MachineManager::new(pool);
        manager
            .register_machine(machine("machine-a"), Some("user-a".into()))
            .await;
        manager
            .register_machine(machine("machine-b"), Some("user-b".into()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;
        let snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.terminals[0].last_activity_ms, None);
        let mut events = manager.subscribe_events_after("user-a", snapshot.snapshot_seq);
        let message = |at_ms| MachineToHub::TerminalActivity {
            terminal_id: "term-a".into(),
            at_ms,
        };
        // Another machine cannot touch this terminal, even knowing its id.
        manager.handle_machine_message("machine-b", message(1_000)).await;
        assert!(events.receiver.try_recv().is_err());
        manager.handle_machine_message("machine-a", message(1_000)).await;
        assert!(matches!(
            events.receiver.recv().await.unwrap().event,
            BrowserEvent::TerminalUpdated { terminal } if terminal.last_activity_ms == Some(1_000)
        ));
        // The same time again changes nothing.
        manager.handle_machine_message("machine-a", message(1_000)).await;
        assert!(events.receiver.try_recv().is_err());
        assert_eq!(
            manager.snapshot_for_user("user-a").await.terminals[0].last_activity_ms,
            Some(1_000)
        );
    }

    /// OFF-206: a restart put the same time on every conversation. The last message time
    /// is stored, and nothing about reconnecting or its runs being closed and reopened moves it.
    #[tokio::test]
    async fn last_message_times_survive_a_hub_restart() {
        let pool = test_db();
        {
            let conn = pool.get().unwrap();
            conn.execute(
                "INSERT INTO users (id, provider, provider_id, display_name, role, created_at) VALUES ('user-a', 'test', 'test', 'Test', 'user', 0)",
                [],
            ).unwrap();
            for id in ["machine-a", "machine-b"] {
                conn.execute(
                    "INSERT INTO machines (id, user_id, name, machine_secret_hash, status, created_at) VALUES (?1, 'user-a', ?1, 'hash', 'offline', 0)",
                    [id],
                ).unwrap();
            }
        }
        let ids = ["t1", "t2", "t3", "t4", "t5"];
        let existing = || MachineToHub::ExistingTerminals {
            terminals: ids.iter().map(|id| terminal("machine-a", id)).collect(),
        };
        let agent = |id: &str, agent| MachineToHub::TerminalAgent { terminal_id: id.into(), agent };
        let said = |id: &str, at_ms| MachineToHub::TerminalLastMessage { terminal_id: id.into(), at_ms, said: None };
        async fn times(manager: &MachineManager) -> Vec<(String, Option<i64>)> {
            let mut times: Vec<_> = manager
                .snapshot_for_user("user-a")
                .await
                .terminals
                .into_iter()
                .map(|t| (t.id, t.last_message_ms))
                .collect();
            times.sort_by_key(|(_, at)| std::cmp::Reverse(*at));
            times
        }

        let before = {
            let manager = MachineManager::new(pool.clone());
            manager.register_machine(machine("machine-a"), Some("user-a".into())).await;
            manager.handle_machine_message("machine-a", existing()).await;
            for (i, id) in ids.iter().enumerate() {
                manager.handle_machine_message("machine-a", agent(id, Some(offdesk_protocol::RunAgent::Claude))).await;
                manager.handle_machine_message("machine-a", said(id, 1_000_000 * (i as i64 + 1))).await;
            }
            // The tmux outage of 2026-12-22: every agent "left" and came back
            for id in ids {
                manager.handle_machine_message("machine-a", agent(id, None)).await;
            }
            times(&manager).await
        };
        assert_eq!(before.iter().map(|(id, _)| id.as_str()).collect::<Vec<_>>(), ["t5", "t4", "t3", "t2", "t1"]);

        let manager = MachineManager::new(pool.clone());
        // Right after the restart, before the machine is back
        assert_eq!(times(&manager).await, before);
        manager.register_machine(machine("machine-a"), Some("user-a".into())).await;
        manager.handle_machine_message("machine-a", existing()).await;
        for id in ids {
            manager.handle_machine_message("machine-a", agent(id, Some(offdesk_protocol::RunAgent::Claude))).await;
        }
        assert_eq!(times(&manager).await, before);
        // The machine drops and comes back without a Hub restart
        manager.register_machine(machine("machine-a"), Some("user-a".into())).await;
        manager.handle_machine_message("machine-a", existing()).await;
        assert_eq!(times(&manager).await, before);

        // A new message moves its conversation up; an older one, or another machine, doesn't
        manager.handle_machine_message("machine-a", said("t1", 9_000_000)).await;
        manager.handle_machine_message("machine-a", said("t1", 2_000_000)).await;
        manager.register_machine(machine("machine-b"), Some("user-a".into())).await;
        manager.handle_machine_message("machine-b", said("t2", 9_500_000)).await;
        let after = times(&manager).await;
        assert_eq!(after[0], ("t1".to_string(), Some(9_000_000)));
        assert_eq!(after[1..], before[..4]);
        let row = crate::db::terminal_sessions::find_by_id(&pool.get().unwrap(), "t1").unwrap().unwrap();
        assert_eq!(row.last_message_at, Some(9_000_000));

        // A clock running ahead counts as now
        manager.handle_machine_message("machine-a", said("t3", i64::MAX)).await;
        assert!(times(&manager).await[0].1.unwrap() <= crate::db::now_ms());
    }

    #[tokio::test]
    async fn what_was_last_said_is_stored_without_secrets_and_survives_a_restart() {
        use offdesk_protocol::{AgentMessageRole, LastSaid};
        let pool = test_db();
        {
            let conn = pool.get().unwrap();
            conn.execute("INSERT INTO users (id, provider, provider_id, display_name, role, created_at) VALUES ('user-a', 'test', 'test', 'Test', 'user', 0)", []).unwrap();
            conn.execute("INSERT INTO machines (id, user_id, name, machine_secret_hash, status, created_at) VALUES ('machine-a', 'user-a', 'machine-a', 'hash', 'offline', 0)", []).unwrap();
        }
        let existing = || MachineToHub::ExistingTerminals { terminals: vec![terminal("machine-a", "t1")] };
        let last = |at_ms, said: Option<(AgentMessageRole, &str)>| MachineToHub::TerminalLastMessage {
            terminal_id: "t1".into(),
            at_ms,
            said: said.map(|(role, text)| LastSaid { role, text: text.into() }),
        };
        async fn shown(manager: &MachineManager) -> (Option<i64>, Option<String>) {
            let terminal = manager.snapshot_for_user("user-a").await.terminals.remove(0);
            (terminal.last_message_ms, terminal.last_said.map(|said| said.text))
        }
        let manager = MachineManager::new(pool.clone());
        manager.register_machine(machine("machine-a"), Some("user-a".into())).await;
        manager.handle_machine_message("machine-a", existing()).await;
        // An older node sends the time alone; once updated it adds the text of the same message
        manager.handle_machine_message("machine-a", last(1_000, None)).await;
        assert_eq!(shown(&manager).await, (Some(1_000), None));
        manager.handle_machine_message("machine-a", last(1_000, Some((AgentMessageRole::Agent, "Merged.")))).await;
        assert_eq!(shown(&manager).await, (Some(1_000), Some("Merged.".into())));
        // Tool calls move the time and leave the text
        manager.handle_machine_message("machine-a", last(2_000, None)).await;
        assert_eq!(shown(&manager).await, (Some(2_000), Some("Merged.".into())));
        // An older message changes nothing
        manager.handle_machine_message("machine-a", last(1_500, Some((AgentMessageRole::User, "Old")))).await;
        assert_eq!(shown(&manager).await, (Some(2_000), Some("Merged.".into())));
        let token = format!("ghp_{}", "a1B2".repeat(9));
        manager.handle_machine_message("machine-a", last(3_000, Some((AgentMessageRole::User, &format!("use {token}\u{1b}[0m"))))).await;
        let (_, text) = shown(&manager).await;
        assert!(!text.as_ref().unwrap().contains(&token), "{text:?}");
        assert!(!text.as_ref().unwrap().contains('\u{1b}'), "{text:?}");

        let restarted = MachineManager::new(pool);
        assert_eq!(shown(&restarted).await, (Some(3_000), text.clone()));
        restarted.register_machine(machine("machine-a"), Some("user-a".into())).await;
        restarted.handle_machine_message("machine-a", existing()).await;
        assert_eq!(shown(&restarted).await, (Some(3_000), text));
    }

    #[tokio::test]
    async fn terminal_attention_is_scoped_deduplicated_cleared_and_in_bootstrap() {
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        seed_machine(&pool, "user-b", "machine-b");
        let manager = MachineManager::new(pool);
        let (conn_id, _rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".into()))
            .await;
        manager
            .register_machine(machine("machine-b"), Some("user-b".into()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;
        let snapshot = manager.snapshot_for_user("user-a").await;
        let mut events = manager.subscribe_events_after("user-a", snapshot.snapshot_seq);
        let message = |attention| MachineToHub::TerminalAttention {
            terminal_id: "term-a".into(),
            attention,
        };
        let pending = Some(offdesk_protocol::TerminalAttention::Confirmation);
        // Another machine cannot mark this terminal, even knowing its id.
        manager
            .handle_machine_message("machine-b", message(pending))
            .await;
        assert!(events.receiver.try_recv().is_err());
        assert!(manager.snapshot_for_user("user-a").await.terminals[0]
            .attention
            .is_none());
        manager
            .handle_machine_message("machine-a", message(pending))
            .await;
        assert!(
            matches!(events.receiver.recv().await.unwrap().event, BrowserEvent::TerminalUpdated { terminal } if terminal.attention == pending)
        );
        assert_eq!(
            manager.snapshot_for_user("user-a").await.terminals[0].attention,
            pending
        );
        assert!(manager
            .snapshot_for_user("user-b")
            .await
            .terminals
            .is_empty());
        manager
            .handle_machine_message("machine-a", message(pending))
            .await;
        assert!(events.receiver.try_recv().is_err());
        manager
            .handle_machine_message("machine-a", message(None))
            .await;
        assert!(
            matches!(events.receiver.recv().await.unwrap().event, BrowserEvent::TerminalUpdated { terminal } if terminal.attention.is_none())
        );
        assert!(manager.snapshot_for_user("user-a").await.terminals[0]
            .attention
            .is_none());
        manager
            .handle_machine_message("machine-a", message(pending))
            .await;
        manager.unregister_machine("machine-a", &conn_id).await;
        assert!(!manager.snapshot_for_user("user-a").await.terminals[0].reachable);
    }

    /// The next agent run event, skipping the terminal events in between.
    async fn next_run(events: &mut EventSubscription) -> offdesk_protocol::AgentRunInfo {
        loop {
            if let BrowserEvent::AgentRunUpdated { run } = events.receiver.recv().await.unwrap().event {
                return run;
            }
        }
    }

    fn no_run_events(events: &mut EventSubscription) -> bool {
        std::iter::from_fn(|| events.receiver.try_recv().ok())
            .all(|envelope| !matches!(envelope.event, BrowserEvent::AgentRunUpdated { .. }))
    }

    #[tokio::test]
    async fn agent_runs_follow_the_terminal_agent_its_screen_and_its_terminal() {
        use offdesk_protocol::{AgentRequestKind, AgentRunStatus, RunAgent, TerminalAttention};
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        seed_machine(&pool, "user-b", "machine-b");
        let manager = MachineManager::new(pool.clone());
        let (conn_id, _rx) = manager.register_machine(machine("machine-a"), Some("user-a".into())).await;
        manager.register_machine(machine("machine-b"), Some("user-b".into())).await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals { terminals: vec![terminal("machine-a", "term-a"), terminal("machine-a", "term-b")] },
            )
            .await;
        let snapshot = manager.snapshot_for_user("user-a").await;
        assert!(snapshot.agent_runs.is_empty());
        let mut events = manager.subscribe_events_after("user-a", snapshot.snapshot_seq);
        let agent = |terminal: &str, agent| MachineToHub::TerminalAgent { terminal_id: terminal.into(), agent };
        let attention = |attention| MachineToHub::TerminalAttention { terminal_id: "term-a".into(), attention };
        let pending = Some(TerminalAttention::Confirmation);

        // Claude in the foreground opens a run; reporting it again changes nothing
        manager.handle_machine_message("machine-a", agent("term-a", Some(RunAgent::Claude))).await;
        let run = next_run(&mut events).await;
        assert_eq!((run.agent, run.status, run.terminal_id.as_deref()), (RunAgent::Claude, AgentRunStatus::Working, Some("term-a")));
        manager.handle_machine_message("machine-a", agent("term-a", Some(RunAgent::Claude))).await;
        assert!(no_run_events(&mut events));
        // Another machine can't touch it, even knowing the terminal id
        manager.handle_machine_message("machine-b", agent("term-a", None)).await;
        manager.handle_machine_message("machine-b", MachineToHub::TerminalAttention { terminal_id: "term-a".into(), attention: pending }).await;
        assert!(no_run_events(&mut events));

        // A confirmation on its screen: it waits on a person, with an approval request (no text)
        manager.handle_machine_message("machine-a", attention(pending)).await;
        let waiting = next_run(&mut events).await;
        assert_eq!((waiting.id.as_str(), waiting.status), (run.id.as_str(), AgentRunStatus::Waiting));
        let request = waiting.request.expect("an open request");
        assert_eq!((request.kind, request.prompt, request.source.as_str()), (AgentRequestKind::Approval, None, "screen"));
        manager.handle_machine_message("machine-a", attention(None)).await;
        let working = next_run(&mut events).await;
        assert_eq!((working.status, working.request), (AgentRunStatus::Working, None));

        // The bootstrap has it for its owner only
        assert_eq!(manager.snapshot_for_user("user-a").await.agent_runs.len(), 1);
        assert!(manager.snapshot_for_user("user-b").await.agent_runs.is_empty());

        // Claude exits: Done. Codex then starts in the same terminal: a new run
        manager.handle_machine_message("machine-a", agent("term-a", None)).await;
        let done = next_run(&mut events).await;
        assert_eq!((done.id.as_str(), done.status), (run.id.as_str(), AgentRunStatus::Done));
        assert!(done.ended_at_ms.is_some());
        manager.handle_machine_message("machine-a", agent("term-a", Some(RunAgent::Codex))).await;
        let codex = next_run(&mut events).await;
        assert_ne!(codex.id, run.id);
        // Switching straight to another agent ends the first one
        manager.handle_machine_message("machine-a", agent("term-a", Some(RunAgent::Claude))).await;
        assert_eq!((next_run(&mut events).await.id, next_run(&mut events).await.agent), (codex.id.clone(), RunAgent::Claude));

        // A run in term-b; the machine disconnects: open runs are Gone
        manager.handle_machine_message("machine-a", agent("term-b", Some(RunAgent::Codex))).await;
        let in_b = next_run(&mut events).await;
        manager.unregister_machine("machine-a", &conn_id).await;
        let mut gone = vec![next_run(&mut events).await, next_run(&mut events).await];
        gone.sort_by(|a, b| a.terminal_id.cmp(&b.terminal_id));
        assert!(gone.iter().all(|run| run.status == AgentRunStatus::Gone));

        // It comes back with Codex still in term-b (carried on, same run) and term-a gone
        // from the machine (closed while away)
        manager.register_machine(machine("machine-a"), Some("user-a".into())).await;
        manager
            .handle_machine_message("machine-a", MachineToHub::ExistingTerminals { terminals: vec![terminal("machine-a", "term-b")] })
            .await;
        manager.handle_machine_message("machine-a", agent("term-b", Some(RunAgent::Codex))).await;
        let back = next_run(&mut events).await;
        assert_eq!((back.id.as_str(), back.status, back.ended_at_ms), (in_b.id.as_str(), AgentRunStatus::Working, None));

        // Its terminal closing ends it Gone
        manager.handle_machine_message("machine-a", MachineToHub::TerminalDestroyed { terminal_id: "term-b".into() }).await;
        let closed = next_run(&mut events).await;
        assert_eq!((closed.id.as_str(), closed.status), (in_b.id.as_str(), AgentRunStatus::Gone));

        // A hub restart reads them back from the database
        let restarted = MachineManager::new(pool);
        assert_eq!(restarted.snapshot_for_user("user-a").await.agent_runs.len(), 4);
    }

    #[tokio::test]
    async fn agent_signals_open_refine_and_finish_runs() {
        use offdesk_protocol::{
            AgentQuestionOption, AgentReportKind, AgentRequestKind, AgentRunProgress,
            AgentRunStatus, AgentSignal, RunAgent,
        };
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        seed_machine(&pool, "user-b", "machine-b");
        let manager = MachineManager::new(pool.clone());
        manager.register_machine(machine("machine-a"), Some("user-a".into())).await;
        manager.register_machine(machine("machine-b"), Some("user-b".into())).await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals { terminals: vec![terminal("machine-a", "term-a")] },
            )
            .await;
        let snapshot = manager.snapshot_for_user("user-a").await;
        let mut events = manager.subscribe_events_after("user-a", snapshot.snapshot_seq);
        let signal = |signal| MachineToHub::AgentSignal {
            terminal_id: "term-a".into(),
            agent: Some(RunAgent::Claude),
            source: "hooks".into(),
            signal,
        };

        // A hook before the poll noticed the agent opens the run; repeats change nothing
        manager.handle_machine_message("machine-a", signal(AgentSignal::Working)).await;
        let run = next_run(&mut events).await;
        assert_eq!((run.agent, run.status), (RunAgent::Claude, AgentRunStatus::Working));
        manager.handle_machine_message("machine-a", signal(AgentSignal::Working)).await;
        assert!(no_run_events(&mut events));
        // The poll noticing the same agent afterwards keeps the same run
        manager.handle_machine_message("machine-a", MachineToHub::TerminalAgent { terminal_id: "term-a".into(), agent: Some(RunAgent::Claude) }).await;
        assert!(no_run_events(&mut events));
        // Another machine can't signal it
        manager.handle_machine_message("machine-b", signal(AgentSignal::Idle)).await;
        assert!(no_run_events(&mut events));

        // A question with options, then answered (work goes on)
        let options = vec![AgentQuestionOption { id: "1".into(), label: "Team".into(), detail: None }];
        manager
            .handle_machine_message(
                "machine-a",
                signal(AgentSignal::Waiting { request: AgentRequestKind::Question, prompt: Some("Which plan?".into()), options: options.clone() }),
            )
            .await;
        let asked = next_run(&mut events).await;
        let request = asked.request.expect("the question");
        assert_eq!((asked.status, request.prompt.as_deref(), request.options, request.source.as_str()), (AgentRunStatus::Waiting, Some("Which plan?"), options, "hooks"));
        manager.handle_machine_message("machine-a", signal(AgentSignal::Working)).await;
        let answered = next_run(&mut events).await;
        assert_eq!((answered.status, answered.request), (AgentRunStatus::Working, None));

        // Progress, only when it changes; a note keeps the status
        let progress = AgentRunProgress { done: 1, total: 3, current: Some("Fix the total".into()) };
        manager.handle_machine_message("machine-a", signal(AgentSignal::Progress(progress.clone()))).await;
        assert_eq!(next_run(&mut events).await.progress, Some(progress.clone()));
        manager.handle_machine_message("machine-a", signal(AgentSignal::Progress(progress))).await;
        assert!(no_run_events(&mut events));
        let report = |kind, text: &str| signal(AgentSignal::Report { kind, text: text.into(), link: None });
        manager.handle_machine_message("machine-a", report(AgentReportKind::Note, "Found it: tax is added twice")).await;
        let noted = next_run(&mut events).await;
        assert_eq!((noted.status, noted.report.map(|r| (r.kind, r.text))), (AgentRunStatus::Working, Some((AgentReportKind::Note, "Found it: tax is added twice".to_string()))));

        // Blocked: it waits for instructions; idle again changes nothing
        manager.handle_machine_message("machine-a", report(AgentReportKind::Blocked, "2 tests still fail")).await;
        assert_eq!(next_run(&mut events).await.status, AgentRunStatus::Idle);
        manager.handle_machine_message("machine-a", signal(AgentSignal::Idle)).await;
        assert!(no_run_events(&mut events));

        // Finished ends it; a finish with nothing open does nothing
        manager.handle_machine_message("machine-a", report(AgentReportKind::Finished, "Shipped in #212")).await;
        let finished = next_run(&mut events).await;
        assert_eq!((finished.id.as_str(), finished.status, finished.ended_at_ms.is_some()), (run.id.as_str(), AgentRunStatus::Done, true));
        manager.handle_machine_message("machine-a", report(AgentReportKind::Finished, "again")).await;
        assert!(no_run_events(&mut events));

        // Its history has the request, the reports and the status changes, oldest first
        let history = crate::db::agent_runs::list_events(&pool.get().unwrap(), &run.id, 0, 100).unwrap();
        let kinds: Vec<&str> = history.iter().map(|e| e["kind"].as_str().unwrap()).collect();
        assert_eq!(kinds, vec!["request", "status", "report", "report", "status", "report", "status"]);
    }

    #[tokio::test]
    async fn agent_reports_land_in_the_log_of_the_bot_work_item_its_terminal_is_on() {
        use crate::db::bot_item_progress::link_terminal;
        use crate::db::bot_work_items::{create_item, list_events, NewItem};
        use crate::db::terminal_bots::{adopt_terminal, Actor, AdoptRequest};
        use offdesk_protocol::{AgentReportKind, AgentRunProgress, AgentSignal, RunAgent};
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        let manager = MachineManager::new(pool.clone());
        manager.register_machine(machine("machine-a"), Some("user-a".into())).await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals { terminals: vec![terminal("machine-a", "term-a")] },
            )
            .await;
        let item = {
            let conn = pool.get().unwrap();
            let bot = adopt_terminal(
                &conn,
                "user-a",
                &AdoptRequest { terminal_id: "term-a", name: "Alpha", role: None, handle: None, space_id: None, is_manager: false },
            )
            .unwrap();
            let new = NewItem { title: "圣诞充值包买一送一", body: "", done_means: "", status: None };
            let item = create_item(&conn, "user-a", &Actor::Bot(bot.id.clone()), None, &new).unwrap();
            link_terminal(&conn, "term-a", &item.id, 0).unwrap();
            item
        };
        let signal = |signal| MachineToHub::AgentSignal {
            terminal_id: "term-a".into(),
            agent: Some(RunAgent::Claude),
            source: "offdesk".into(),
            signal,
        };
        // Hook signals carry none of the agent's words: nothing written.
        manager.handle_machine_message("machine-a", signal(AgentSignal::Working)).await;
        let report = |text: &str, link: Option<&str>| {
            signal(AgentSignal::Report { kind: AgentReportKind::Note, text: text.into(), link: link.map(str::to_string) })
        };
        manager.handle_machine_message("machine-a", report("全量测试 6,881/6,881 全过", None)).await;
        manager.handle_machine_message("machine-a", report("全量测试 6,881/6,881 全过", None)).await;
        let progress = AgentRunProgress { done: 2, total: 5, current: Some("正在跑 pnpm build".into()) };
        manager.handle_machine_message("machine-a", signal(AgentSignal::Progress(progress))).await;

        let events = list_events(&pool.get().unwrap(), &item.id).unwrap();
        let progress: Vec<_> = events.iter().filter(|e| e.kind == "progress").collect();
        // Same text once; the step a moment later merges into the same event.
        assert_eq!(progress.len(), 1, "{events:?}");
        assert_eq!(progress[0].payload["text"], "2/5 · 正在跑 pnpm build");
        assert_eq!(progress[0].actor_name.as_deref(), Some("Alpha"));
    }

    #[tokio::test]
    async fn claude_folder_trust_is_an_approval_answered_by_choosing_its_yes() {
        use super::agent_runs::AnswerError;
        use offdesk_protocol::{
            AgentAnswer, AgentKey, AgentRequestKind, AgentRunStatus, RunAgent, TerminalAttention, AGENT_CHOOSE_CAPABILITY,
            AGENT_KEYS_CAPABILITY, FOLDER_TRUST_PROMPT, FOLDER_TRUST_SOURCE, FOLDER_TRUST_YES,
        };
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        seed_machine(&pool, "user-a", "machine-old");
        let manager = MachineManager::new(pool.clone());
        let (_, mut commands) = manager
            .register_machine_with_capabilities(
                machine("machine-a"),
                Some("user-a".into()),
                vec![AGENT_KEYS_CAPABILITY.into(), AGENT_CHOOSE_CAPABILITY.into()],
            )
            .await;
        // A node from before Choose: it types answers, but can't move a highlight
        manager
            .register_machine_with_capabilities(machine("machine-old"), Some("user-a".into()), vec![AGENT_KEYS_CAPABILITY.into()])
            .await;
        for (machine_id, terminal_id) in [("machine-a", "term-a"), ("machine-old", "term-old")] {
            manager
                .handle_machine_message(machine_id, MachineToHub::ExistingTerminals { terminals: vec![terminal(machine_id, terminal_id)] })
                .await;
            manager
                .handle_machine_message(machine_id, MachineToHub::TerminalAgent { terminal_id: terminal_id.into(), agent: Some(RunAgent::Claude) })
                .await;
            manager
                .handle_machine_message(
                    machine_id,
                    MachineToHub::TerminalAttention { terminal_id: terminal_id.into(), attention: Some(TerminalAttention::FolderTrust) },
                )
                .await;
        }
        while commands.try_recv().is_ok() {}
        let runs = manager.snapshot_for_user("user-a").await.agent_runs;
        let run_in = |terminal: &str| runs.iter().find(|run| run.terminal_id.as_deref() == Some(terminal)).unwrap().clone();
        let run = run_in("term-a");
        let request = run.request.clone().expect("the trust prompt waits on a person");
        // An approval in Offdesk's words, never the terminal's
        assert_eq!(run.status, AgentRunStatus::Waiting);
        assert_eq!(
            (request.kind, request.prompt.as_deref(), request.source.as_str()),
            (AgentRequestKind::Approval, Some(FOLDER_TRUST_PROMPT), FOLDER_TRUST_SOURCE)
        );

        let approve = |request_id: &str, approve| AgentAnswer {
            request_id: request_id.into(),
            approve: Some(approve),
            device_id: Some("phone".into()),
            ..Default::default()
        };
        manager.request_control("user-a", "machine-old", "phone");
        let old = run_in("term-old");
        assert_eq!(
            manager.answer_agent_run("user-a", &old.id, approve(&old.request.unwrap().id, true)).await.unwrap_err(),
            AnswerError::Unavailable("Update Offdesk on that machine to answer from here")
        );

        // Yes: the node highlights "Yes, I trust this folder" and presses Enter (a blind Enter is "No, exit")
        manager.request_control("user-a", "machine-a", "phone");
        manager.answer_agent_run("user-a", &run.id, approve(&request.id, true)).await.unwrap();
        match commands.try_recv().unwrap() {
            HubToMachine::SendAgentKeys { terminal_id, keys } => {
                assert_eq!((terminal_id.as_str(), keys), ("term-a", vec![AgentKey::Choose(FOLDER_TRUST_YES.into())]))
            }
            other => panic!("unexpected {other:?}"),
        }
        // No would be Escape, which exits Claude Code
        let no = offdesk_protocol::AgentRunRequest { answer_sent_at_ms: None, ..request.clone() };
        assert_eq!(
            super::agent_runs::keys_for(&no, &approve(&request.id, false)).unwrap(),
            vec![AgentKey::Escape]
        );
    }

    #[tokio::test]
    async fn a_bot_runs_folder_trust_prompt_is_answered_by_the_hub_once() {
        use offdesk_protocol::{AgentKey, AgentRunStatus, RunAgent, TerminalAttention, AGENT_CHOOSE_CAPABILITY, AGENT_KEYS_CAPABILITY, FOLDER_TRUST_YES};
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        let manager = MachineManager::new(pool.clone());
        let (_, mut commands) = manager
            .register_machine_with_capabilities(
                machine("machine-a"),
                Some("user-a".into()),
                vec![AGENT_KEYS_CAPABILITY.into(), AGENT_CHOOSE_CAPABILITY.into()],
            )
            .await;
        manager
            .handle_machine_message("machine-a", MachineToHub::ExistingTerminals { terminals: vec![terminal("machine-a", "term-bot")] })
            .await;
        manager
            .handle_machine_message("machine-a", MachineToHub::TerminalAgent { terminal_id: "term-bot".into(), agent: Some(RunAgent::Claude) })
            .await;
        {
            let conn = pool.get().unwrap();
            let run = crate::db::agent_runs::latest_for_terminal(&conn, "term-bot").unwrap().unwrap();
            crate::db::agent_runs::mark_bot(&conn, &run.id).unwrap();
        }
        while commands.try_recv().is_ok() {}
        let attention = |attention| MachineToHub::TerminalAttention { terminal_id: "term-bot".into(), attention };
        manager.handle_machine_message("machine-a", attention(Some(TerminalAttention::FolderTrust))).await;
        match commands.try_recv().expect("the hub picks the yes itself") {
            HubToMachine::SendAgentKeys { terminal_id, keys } => {
                assert_eq!((terminal_id.as_str(), keys), ("term-bot", vec![AgentKey::Choose(FOLDER_TRUST_YES.into())]))
            }
            other => panic!("unexpected {other:?}"),
        }
        let runs = manager.snapshot_for_user("user-a").await.agent_runs;
        let run = runs.iter().find(|run| run.terminal_id.as_deref() == Some("term-bot")).unwrap();
        assert!(run.request.is_none(), "the owner is never asked: {run:?}");
        assert_ne!(run.status, AgentRunStatus::Waiting);

        // Once per run: if the prompt comes back, it is an ordinary approval for the owner
        manager.handle_machine_message("machine-a", attention(None)).await;
        manager.handle_machine_message("machine-a", attention(Some(TerminalAttention::FolderTrust))).await;
        assert!(commands.try_recv().is_err(), "no second try");
        let runs = manager.snapshot_for_user("user-a").await.agent_runs;
        let run = runs.iter().find(|run| run.terminal_id.as_deref() == Some("term-bot")).unwrap();
        assert!(run.request.is_some(), "{run:?}");
    }

    #[tokio::test]
    async fn agy_bot_folder_trust_prompt_is_auto_answered_by_the_hub() {
        use offdesk_protocol::{
            AgentKey, AgentRunStatus, RunAgent, TerminalAttention, AGENT_CHOOSE_CAPABILITY,
            AGENT_KEYS_CAPABILITY, FOLDER_TRUST_YES,
        };
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        let manager = MachineManager::new(pool.clone());
        let (_, mut commands) = manager
            .register_machine_with_capabilities(
                machine("machine-a"),
                Some("user-a".into()),
                vec![AGENT_KEYS_CAPABILITY.into(), AGENT_CHOOSE_CAPABILITY.into()],
            )
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-agy-bot")],
                },
            )
            .await;
        // Adopt as an active Bot (without explicitly calling `agent_runs::mark_bot` on the
        // brand-new switched run yet, matching the wake/switch timeline before PromptReady).
        {
            let conn = pool.get().unwrap();
            crate::db::terminal_bots::adopt_terminal(
                &conn,
                "user-a",
                &crate::db::terminal_bots::AdoptRequest {
                    terminal_id: "term-agy-bot",
                    name: "AgyBot",
                    role: None,
                    handle: Some("agybot"),
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
        }
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalAgent {
                    terminal_id: "term-agy-bot".into(),
                    agent: Some(RunAgent::Antigravity),
                },
            )
            .await;
        while commands.try_recv().is_ok() {}

        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalAttention {
                    terminal_id: "term-agy-bot".into(),
                    attention: Some(TerminalAttention::FolderTrust),
                },
            )
            .await;
        match commands
            .try_recv()
            .expect("the hub auto-trusts Antigravity Bot workspace prompt")
        {
            HubToMachine::SendAgentKeys { terminal_id, keys } => {
                assert_eq!(
                    (terminal_id.as_str(), keys),
                    ("term-agy-bot", vec![AgentKey::Choose(FOLDER_TRUST_YES.into())])
                );
            }
            other => panic!("unexpected {other:?}"),
        }
        let runs = manager.snapshot_for_user("user-a").await.agent_runs;
        let run = runs
            .iter()
            .find(|run| run.terminal_id.as_deref() == Some("term-agy-bot"))
            .unwrap();
        assert!(run.request.is_none(), "owner must not be prompted: {run:?}");
        assert_ne!(run.status, AgentRunStatus::Waiting);
    }

    #[tokio::test]
    async fn answers_are_typed_into_the_terminal_once_by_a_controlling_device() {
        use super::agent_runs::{keys_for, AnswerError};
        use offdesk_protocol::{
            AgentAnswer, AgentKey, AgentQuestionOption, AgentRequestKind, AgentSignal, RunAgent,
            AGENT_KEYS_CAPABILITY,
        };
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        seed_machine(&pool, "user-b", "machine-b");
        let manager = MachineManager::new(pool.clone());
        let (_, mut commands) = manager
            .register_machine_with_capabilities(machine("machine-a"), Some("user-a".into()), vec![AGENT_KEYS_CAPABILITY.into()])
            .await;
        manager.register_machine(machine("machine-b"), Some("user-b".into())).await;
        manager
            .handle_machine_message("machine-a", MachineToHub::ExistingTerminals { terminals: vec![terminal("machine-a", "term-a")] })
            .await;
        while commands.try_recv().is_ok() {}
        let options = vec![
            AgentQuestionOption { id: "1".into(), label: "Pro".into(), detail: None },
            AgentQuestionOption { id: "2".into(), label: "Team".into(), detail: None },
        ];
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSignal {
                    terminal_id: "term-a".into(),
                    agent: Some(RunAgent::Claude),
                    source: "hooks".into(),
                    signal: AgentSignal::Waiting { request: AgentRequestKind::Question, prompt: Some("Which plan?".into()), options },
                },
            )
            .await;
        let run = manager.snapshot_for_user("user-a").await.agent_runs.remove(0);
        let request = run.request.clone().unwrap();
        let answer = |option: &str, device: &str| AgentAnswer {
            request_id: request.id.clone(),
            option_id: Some(option.into()),
            device_id: Some(device.into()),
            ..Default::default()
        };

        // Someone else, a device without control, a wrong option, a stale request: refused
        assert_eq!(manager.answer_agent_run("user-b", &run.id, answer("2", "phone")).await.unwrap_err(), AnswerError::NotFound);
        assert_eq!(
            manager.answer_agent_run("user-a", &run.id, answer("2", "phone")).await.unwrap_err(),
            AnswerError::Conflict("Take control of the machine first")
        );
        manager.request_control("user-a", "machine-a", "phone");
        assert_eq!(manager.answer_agent_run("user-a", &run.id, answer("9", "phone")).await.unwrap_err(), AnswerError::BadRequest("No such option"));
        let stale = AgentAnswer { request_id: "old".into(), ..answer("2", "phone") };
        assert!(matches!(manager.answer_agent_run("user-a", &run.id, stale).await, Err(AnswerError::Conflict(_))));
        assert!(commands.try_recv().is_err(), "nothing typed yet");

        // The answer goes to the node as the option's number; the request stays open, marked sent
        let sent = manager.answer_agent_run("user-a", &run.id, answer("2", "phone")).await.unwrap();
        assert!(sent.request.as_ref().unwrap().answer_sent_at_ms.is_some());
        match commands.try_recv().unwrap() {
            HubToMachine::SendAgentKeys { terminal_id, keys } => {
                assert_eq!((terminal_id.as_str(), keys), ("term-a", vec![AgentKey::Digit(2)]))
            }
            other => panic!("unexpected {other:?}"),
        }
        // A second answer would type twice: refused
        assert_eq!(
            manager.answer_agent_run("user-a", &run.id, answer("1", "phone")).await.unwrap_err(),
            AnswerError::Conflict("An answer was already sent; check the terminal")
        );
        // The agent moving on closes the request
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSignal { terminal_id: "term-a".into(), agent: None, source: "hooks".into(), signal: AgentSignal::Working },
            )
            .await;
        assert!(manager.snapshot_for_user("user-a").await.agent_runs[0].request.is_none());
        let history = crate::db::agent_runs::list_events(&pool.get().unwrap(), &run.id, 0, 100).unwrap();
        assert!(history.iter().any(|e| e["kind"] == "answer" && e["event"]["answer"]["option_id"] == "2"));

        // Declining ends the agent's turn and no hook says so: the request closes at once
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSignal {
                    terminal_id: "term-a".into(),
                    agent: None,
                    source: "hooks".into(),
                    signal: AgentSignal::Waiting { request: AgentRequestKind::Approval, prompt: Some("Bash: rm -rf build".into()), options: vec![] },
                },
            )
            .await;
        let asking = manager.snapshot_for_user("user-a").await.agent_runs.remove(0);
        let decline = AgentAnswer { request_id: asking.request.unwrap().id, approve: Some(false), device_id: Some("phone".into()), ..Default::default() };
        let declined = manager.answer_agent_run("user-a", &run.id, decline).await.unwrap();
        assert_eq!((declined.status, declined.request), (offdesk_protocol::AgentRunStatus::Idle, None));
        while commands.try_recv().is_ok() {}

        // A node that can't type answers yet
        manager.request_control("user-b", "machine-b", "laptop");
        manager
            .handle_machine_message("machine-b", MachineToHub::ExistingTerminals { terminals: vec![terminal("machine-b", "term-b")] })
            .await;
        manager
            .handle_machine_message(
                "machine-b",
                MachineToHub::AgentSignal {
                    terminal_id: "term-b".into(),
                    agent: Some(RunAgent::Codex),
                    source: "hooks".into(),
                    signal: AgentSignal::Waiting { request: AgentRequestKind::Approval, prompt: Some("shell: cargo test".into()), options: vec![] },
                },
            )
            .await;
        let old_node = manager.snapshot_for_user("user-b").await.agent_runs.remove(0);
        let approve = AgentAnswer { request_id: old_node.request.unwrap().id, approve: Some(true), device_id: Some("laptop".into()), ..Default::default() };
        assert_eq!(
            manager.answer_agent_run("user-b", &old_node.id, approve).await.unwrap_err(),
            AnswerError::Unavailable("Update Offdesk on that machine to answer from here")
        );

        // Keys per kind
        let request_of = |kind| offdesk_protocol::AgentRunRequest {
            id: "r".into(), kind, prompt: None, options: vec![], source: "screen".into(), created_at_ms: 0, answer_sent_at_ms: None,
        };
        let with = |approve, text: Option<&str>| AgentAnswer { request_id: "r".into(), approve, text: text.map(str::to_string), ..Default::default() };
        assert_eq!(keys_for(&request_of(AgentRequestKind::Approval), &with(Some(true), None)).unwrap(), vec![AgentKey::Digit(1)]);
        assert_eq!(keys_for(&request_of(AgentRequestKind::Approval), &with(Some(false), None)).unwrap(), vec![AgentKey::Escape]);
        assert!(keys_for(&request_of(AgentRequestKind::Approval), &with(None, Some("yes"))).is_err());
        assert_eq!(
            keys_for(&request_of(AgentRequestKind::Input), &with(None, Some("  OPENAI_KEY  "))).unwrap(),
            vec![AgentKey::Text("OPENAI_KEY".into()), AgentKey::Enter]
        );
        assert!(keys_for(&request_of(AgentRequestKind::Input), &with(None, Some("two\nlines"))).is_err());
        assert!(keys_for(&request_of(AgentRequestKind::Question), &with(None, None)).is_err());
    }

    #[tokio::test]
    async fn existing_terminals_revives_destroyed_row_and_keeps_title() {
        use offdesk_protocol::TerminalTitleSource;
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        let manager = MachineManager::new(pool.clone());
        let (_conn_id, _cmd_rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalTitle {
                    terminal_id: "term-a".to_string(),
                    title: "vim main.rs".to_string(),
                    source: TerminalTitleSource::Osc,
                },
            )
            .await;

        // Incident: row marked destroyed while the terminal lives on.
        {
            let conn = pool.get().unwrap();
            crate::db::terminal_sessions::mark_destroyed(&conn, "term-a").unwrap();
        }

        // Fresh manager (hub restart) with nothing in the persisted stash.
        let manager = MachineManager::new(pool.clone());
        let (_conn_id, _cmd_rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        let mut reported = terminal("machine-a", "term-a");
        reported.title = String::new();
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![reported],
                },
            )
            .await;

        {
            let conn = pool.get().unwrap();
            let active =
                crate::db::terminal_sessions::find_active_by_machine(&conn, "machine-a").unwrap();
            assert_eq!(active.len(), 1);
            assert_eq!(active[0].id, "term-a");
        }
        let snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.terminals.len(), 1);
        assert_eq!(snapshot.terminals[0].title, "vim main.rs");
        assert_eq!(snapshot.terminals[0].title_source, TerminalTitleSource::Osc);

        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalTitle {
                    terminal_id: "term-a".to_string(),
                    title: "htop".to_string(),
                    source: TerminalTitleSource::Osc,
                },
            )
            .await;
        let snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.terminals[0].title, "htop");
    }

    #[tokio::test]
    async fn terminal_cwd_update_propagates_and_broadcasts_only_on_change() {
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        let manager = MachineManager::new(pool.clone());

        let (_conn_id, _cmd_rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;

        let snapshot = manager.snapshot_for_user("user-a").await;
        let mut subscription = manager.subscribe_events_after("user-a", snapshot.snapshot_seq);

        // Changed cwd → snapshot + DB updated, TerminalUpdated broadcast.
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalCwd {
                    terminal_id: "term-a".to_string(),
                    cwd: "/home/user/project".to_string(),
                },
            )
            .await;

        let updated_snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(updated_snapshot.terminals[0].cwd, "/home/user/project");
        {
            let conn = pool.get().unwrap();
            let active =
                crate::db::terminal_sessions::find_active_by_machine(&conn, "machine-a").unwrap();
            assert_eq!(active[0].cwd, "/home/user/project");
        }
        let envelope = subscription.receiver.recv().await.unwrap();
        assert!(matches!(
            envelope.event,
            BrowserEvent::TerminalUpdated { terminal }
                if terminal.id == "term-a" && terminal.cwd == "/home/user/project"
        ));

        // Same cwd again → no event.
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalCwd {
                    terminal_id: "term-a".to_string(),
                    cwd: "/home/user/project".to_string(),
                },
            )
            .await;
        assert!(subscription.receiver.try_recv().is_err());

        // Unknown terminal → ignored silently, no event.
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalCwd {
                    terminal_id: "term-missing".to_string(),
                    cwd: "/elsewhere".to_string(),
                },
            )
            .await;
        assert!(subscription.receiver.try_recv().is_err());
    }

    #[tokio::test]
    async fn subscribe_events_after_replays_only_newer_events_for_the_user() {
        let manager = MachineManager::new(test_db());

        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;

        let snapshot = manager.snapshot_for_user("user-a").await;
        manager.request_control("user-a", "machine-a", "device-a");

        let subscription = manager.subscribe_events_after("user-a", snapshot.snapshot_seq);

        assert_eq!(subscription.replay.len(), 1);
        assert!(subscription.replay[0].seq > snapshot.snapshot_seq);
        assert!(matches!(
            subscription.replay[0].event,
            BrowserEvent::ModeChanged {
                machine_id: _,
                controller_device_id: Some(_),
            }
        ));
    }

    #[tokio::test]
    async fn run_updates_reach_the_webhook_worker_even_without_a_user() {
        use offdesk_protocol::RunAgent;
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        let manager = MachineManager::new(pool.clone());
        let (sink, mut updates) = tokio::sync::mpsc::unbounded_channel();
        manager.set_webhook_sink(sink);
        // A dev node's connection names no user; the worker looks the owner up
        manager.register_machine(machine("machine-a"), None).await;
        manager
            .handle_machine_message("machine-a", MachineToHub::ExistingTerminals { terminals: vec![terminal("machine-a", "term-a")] })
            .await;
        manager
            .handle_machine_message("machine-a", MachineToHub::TerminalAgent { terminal_id: "term-a".into(), agent: Some(RunAgent::Claude) })
            .await;
        // First the machine coming online, then the run
        let mut run_update = None;
        while let Ok(update) = updates.try_recv() {
            if let crate::webhooks::HubUpdate::Run(user, run) = update {
                run_update = Some((user, run));
            }
        }
        let (user, run) = run_update.expect("a run update for webhooks");
        assert_eq!((user, run.machine_id.as_str()), (None, "machine-a"));
    }

    #[tokio::test]
    async fn a_handed_over_run_stays_over_until_the_next_prompt() {
        use offdesk_protocol::{AgentReportKind, AgentRunStatus, AgentSignal, RunAgent};
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        let manager = MachineManager::new(pool.clone());
        manager.register_machine(machine("machine-a"), Some("user-a".into())).await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals { terminals: vec![terminal("machine-a", "term-a")] },
            )
            .await;
        let signal = |signal| MachineToHub::AgentSignal {
            terminal_id: "term-a".into(),
            agent: Some(RunAgent::Claude),
            source: "hooks".into(),
            signal,
        };
        let runs = || {
            let db = pool.get().unwrap();
            // Newest first from the db; two runs started in the same millisecond
            // keep that order through the stable sort, so flip to oldest first.
            let mut runs = crate::db::agent_runs::list_for_user(&db, "user-a", 0, None, 50).unwrap();
            runs.reverse();
            runs.sort_by_key(|run| run.started_at);
            runs
        };
        manager.handle_machine_message("machine-a", signal(AgentSignal::Working)).await;
        let run = runs().remove(0);
        crate::db::agent_runs::set_origin(&pool.get().unwrap(), &run.id, Some("OFF-28 reports"), Some("OFF-28")).unwrap();
        manager
            .handle_machine_message(
                "machine-a",
                signal(AgentSignal::Report { kind: AgentReportKind::Finished, text: "Shipped".into(), link: None }),
            )
            .await;

        // The tool call that reported it, the rest of the turn, the poll after a reconnect
        manager.handle_machine_message("machine-a", signal(AgentSignal::Working)).await;
        manager
            .handle_machine_message("machine-a", MachineToHub::TerminalAgent { terminal_id: "term-a".into(), agent: Some(RunAgent::Claude) })
            .await;
        manager.handle_machine_message("machine-a", signal(AgentSignal::Idle)).await;
        manager.handle_machine_message("machine-a", signal(AgentSignal::Idle)).await;
        assert_eq!(runs().len(), 1, "nothing new after a handover");

        // The next prompt is new work: it keeps the name, and leaves the task with its person
        manager.handle_machine_message("machine-a", signal(AgentSignal::Working)).await;
        let all = runs();
        assert_eq!(all.len(), 2);
        assert_eq!(all[1].status, AgentRunStatus::Working);
        assert_eq!((all[1].label.as_deref(), all[1].external_ref.as_deref()), (Some("OFF-28 reports"), None));
    }

    #[tokio::test]
    async fn a_run_that_ends_by_mistake_goes_on_with_its_task() {
        use offdesk_protocol::{AgentSignal, RunAgent};
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        let manager = MachineManager::new(pool.clone());
        manager.register_machine(machine("machine-a"), Some("user-a".into())).await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals { terminals: vec![terminal("machine-a", "term-a")] },
            )
            .await;
        let signal = |signal| MachineToHub::AgentSignal {
            terminal_id: "term-a".into(),
            agent: Some(RunAgent::Claude),
            source: "hooks".into(),
            signal,
        };
        manager.handle_machine_message("machine-a", signal(AgentSignal::Idle)).await;
        let first = crate::db::agent_runs::latest_for_terminal(&pool.get().unwrap(), "term-a").unwrap().unwrap();
        crate::db::agent_runs::set_origin(&pool.get().unwrap(), &first.id, Some("OFF-28 reports"), Some("OFF-28")).unwrap();

        // The agent seemed to leave; its next hook comes a moment later
        manager
            .handle_machine_message("machine-a", MachineToHub::TerminalAgent { terminal_id: "term-a".into(), agent: None })
            .await;
        manager.handle_machine_message("machine-a", signal(AgentSignal::Working)).await;
        let next = crate::db::agent_runs::latest_for_terminal(&pool.get().unwrap(), "term-a").unwrap().unwrap();
        assert_ne!(next.id, first.id);
        assert_eq!((next.label.as_deref(), next.external_ref.as_deref()), (Some("OFF-28 reports"), Some("OFF-28")));

        // Long after, it's other work
        pool.get().unwrap().execute("UPDATE agent_runs SET ended_at = 1", []).unwrap();
        manager.handle_machine_message("machine-a", signal(AgentSignal::Working)).await;
        let later = crate::db::agent_runs::latest_for_terminal(&pool.get().unwrap(), "term-a").unwrap().unwrap();
        assert_eq!((later.label.as_deref(), later.external_ref.as_deref()), (None, None));
    }

    #[tokio::test]
    async fn started_runs_wait_for_their_agent_and_expire_without_it() {
        use super::StartError;
        use offdesk_protocol::{
            AgentPermissionMode, AgentRunStatus, RunAgent, StartAgentRun, AGENT_START_CAPABILITY,
        };
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        seed_machine(&pool, "user-a", "machine-old");
        let manager = MachineManager::new(pool.clone());
        let (_, mut commands) = manager
            .register_machine_with_capabilities(machine("machine-a"), Some("user-a".into()), vec![AGENT_START_CAPABILITY.into()])
            .await;
        let start = |prompt: &str| StartAgentRun {
            fork_of: None,
            machine_id: "machine-a".into(),
            agent: RunAgent::Claude,
            cwd: "/tmp/shop".into(),
            prompt: Some(prompt.into()),
            label: Some(" fix tax ".into()),
            external_ref: Some("ZAL-12".into()),
            task_id: Some("task-12".into()),
            permission_mode: Some(AgentPermissionMode::Ask),
            resume: None,
            device_id: None,
            space_id: None,
            bot: false,
            worktree: false,
            manager: false,
            model: None,
            effort: None,
            sandbox: None,
        };
        let status = |id: &str| crate::db::agent_runs::find(&pool.get().unwrap(), id).unwrap().unwrap().status;

        // Bad input is refused before anything reaches the machine
        let dash = manager.start_agent_run("user-a", start("--dangerously-skip-permissions"), None, None).await;
        assert!(matches!(dash, Err(StartError::BadRequest(_))));
        let mut plan = start("Plan it");
        plan.agent = RunAgent::Codex;
        plan.permission_mode = Some(AgentPermissionMode::Plan);
        assert_eq!(
            manager.start_agent_run("user-a", plan, None, None).await.unwrap_err(),
            StartError::BadRequest("Codex has no plan mode".into())
        );
        assert!(commands.try_recv().is_err());

        // The node gets what to start, never a command line, and answers with the terminal
        async fn reply(
            manager: &MachineManager,
            commands: &mut tokio::sync::mpsc::Receiver<HubToMachine>,
            terminal_id: &str,
        ) -> offdesk_protocol::AgentStart {
            let Some(HubToMachine::CreateTerminal { request_id, cwd, startup_command, agent_start, .. }) = commands.recv().await else {
                panic!("expected CreateTerminal");
            };
            assert_eq!(startup_command, None);
            manager
                .handle_machine_message(
                    "machine-a",
                    MachineToHub::TerminalCreated { request_id, terminal_id: terminal_id.into(), title: "t".into(), cwd, cols: 120, rows: 36 },
                )
                .await;
            agent_start.unwrap()
        }
        let (started, agent_start) = tokio::join!(
            manager.start_agent_run("user-a", start("  Fix the tax $(rm -rf ~)\r\n"), None, None),
            reply(&manager, &mut commands, "term-s")
        );
        assert_eq!(agent_start.prompt.as_deref(), Some("Fix the tax $(rm -rf ~)"));
        assert_eq!(agent_start.external_ref.as_deref(), Some("ZAL-12"));
        assert_eq!(agent_start.permission_mode, Some(AgentPermissionMode::Ask));
        let (run, terminal) = started.unwrap();
        assert_eq!((run.id.as_str(), terminal.id.as_str()), (agent_start.run_id.as_str(), "term-s"));
        assert_eq!(run.status, AgentRunStatus::Starting);
        assert_eq!((run.label.as_deref(), run.external_ref.as_deref()), (Some("fix tax"), Some("ZAL-12")));
        assert_eq!(run.task_id.as_deref(), Some("task-12"), "the task itself, whatever its number becomes");

        // The shell comes first: still starting; then claude shows up and works
        let agent = |agent| MachineToHub::TerminalAgent { terminal_id: "term-s".into(), agent };
        manager.handle_machine_message("machine-a", agent(None)).await;
        assert_eq!(status(&run.id), AgentRunStatus::Starting);
        manager.handle_machine_message("machine-a", agent(Some(RunAgent::Claude))).await;
        assert_eq!(status(&run.id), AgentRunStatus::Working);
        manager.expire_start("user-a", &run.id);
        assert_eq!(status(&run.id), AgentRunStatus::Working);
        assert_eq!(manager.snapshot_for_user("user-a").await.agent_runs.len(), 1, "one run, not a second for the detected agent");

        // One whose agent never shows up ends as an Error
        let (started, _) = tokio::join!(
            manager.start_agent_run("user-a", start("Again"), None, None),
            reply(&manager, &mut commands, "term-t")
        );
        let lost = started.unwrap().0;
        manager.expire_start("user-a", &lost.id);
        assert_eq!(status(&lost.id), AgentRunStatus::Error);

        // A branch: only off a conversation on that machine, never with resume, and only
        // on a node that can fork
        let branch = |parent: &str| {
            let mut b = start("Side question");
            b.fork_of = Some(parent.into());
            b
        };
        assert!(matches!(
            manager.start_agent_run("user-a", branch("term-elsewhere"), None, None).await,
            Err(StartError::BadRequest(_))
        ));
        let mut both = branch("term-s");
        both.resume = Some("3f2c1a9e-1b2c-4d5e-8f90-123456789abc".into());
        assert!(matches!(manager.start_agent_run("user-a", both, None, None).await, Err(StartError::BadRequest(_))));
        assert!(matches!(
            manager.start_agent_run("user-a", branch("term-s"), None, None).await,
            Err(StartError::Unavailable(_))
        ));
        assert!(commands.try_recv().is_err());

        // A node that can't start agents yet
        manager.register_machine(machine("machine-old"), Some("user-a".into())).await;
        let mut old = start("Hi");
        old.machine_id = "machine-old".into();
        assert!(matches!(manager.start_agent_run("user-a", old, None, None).await, Err(StartError::Unavailable(_))));

        // What a node found installed, passed on to bridges
        let (sink, mut updates) = tokio::sync::mpsc::unbounded_channel();
        manager.set_webhook_sink(sink);
        assert_eq!(manager.installed_agents("machine-a").await, Some(vec![]));
        let installed = vec![offdesk_protocol::InstalledAgent { agent: RunAgent::Codex, version: Some("codex-cli 0.159.2".into()), models: vec![] }];
        manager.handle_machine_message("machine-a", MachineToHub::InstalledAgents { agents: installed.clone() }).await;
        assert_eq!(manager.installed_agents("machine-a").await, Some(installed));
        assert!(matches!(
            updates.try_recv(),
            Ok(crate::webhooks::HubUpdate::Machine { machine_id, online: true, agents: Some(agents) }) if machine_id == "machine-a" && agents == [RunAgent::Codex]
        ));
        assert_eq!(manager.installed_agents("machine-gone").await, None);
    }

    #[tokio::test]
    async fn create_terminal_cleans_pending_request_when_machine_is_missing() {
        let manager = MachineManager::new(test_db());

        let error = manager
            .create_terminal("missing-machine", "/tmp", 80, 24, None, None)
            .await
            .unwrap_err();

        assert!(error.contains("not found"));
        assert_eq!(manager.pending_count_for_tests().await, 0);
    }

    #[tokio::test]
    async fn create_terminal_cleans_pending_request_when_machine_receiver_is_gone() {
        let manager = MachineManager::new(test_db());

        let (_conn_id, cmd_rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        drop(cmd_rx);

        let error = manager
            .create_terminal("machine-a", "/tmp", 80, 24, None, None)
            .await
            .unwrap_err();

        assert_eq!(error, "Machine disconnected");
        assert_eq!(manager.pending_count_for_tests().await, 0);
    }

    #[tokio::test]
    async fn list_directory_cleans_pending_request_when_machine_is_missing() {
        let manager = MachineManager::new(test_db());

        let error = manager
            .list_directory("missing-machine", "/tmp", false)
            .await
            .unwrap_err();

        assert!(error.contains("not found"));
        assert_eq!(manager.pending_count_for_tests().await, 0);
    }

    #[tokio::test]
    async fn read_file_distinguishes_missing_and_outdated_machines() {
        let manager = MachineManager::new(test_db());
        let missing = manager.read_file("missing-machine", "/tmp/a", None).await;
        assert!(matches!(missing, Err(FsReadFailure::NoMachine)));

        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        let outdated = manager.read_file("machine-a", "/tmp/a", None).await;
        assert!(matches!(outdated, Err(FsReadFailure::Outdated)));
        assert_eq!(manager.pending_count_for_tests().await, 0);
    }

    #[tokio::test]
    async fn read_file_round_trips_machine_reply() {
        let manager = std::sync::Arc::new(MachineManager::new(test_db()));
        let (_, mut commands) = manager
            .register_machine_with_capabilities(
                machine("machine-a"),
                Some("user-a".to_string()),
                vec![offdesk_protocol::FS_READ_CAPABILITY.to_string()],
            )
            .await;
        let reader = {
            let manager = manager.clone();
            tokio::spawn(async move { manager.read_file("machine-a", "a.txt", Some("/w")).await })
        };
        let Some(HubToMachine::FsReadFile {
            request_id, cwd, ..
        }) = commands.recv().await
        else {
            panic!("expected FsReadFile");
        };
        assert_eq!(cwd.as_deref(), Some("/w"));
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::FsReadResult {
                    request_id,
                    name: "a.txt".into(),
                    path: "/w/a.txt".into(),
                    mime: "text/plain".into(),
                    size: 2,
                    data_base64: "aGk=".into(),
                    sha256: None,
                },
            )
            .await;
        let data = reader.await.unwrap().ok().unwrap();
        assert_eq!(data.path, "/w/a.txt");
        assert_eq!(manager.pending_count_for_tests().await, 0);
    }

    #[tokio::test]
    async fn write_file_needs_the_capability_and_round_trips_a_conflict() {
        let manager = std::sync::Arc::new(MachineManager::new(test_db()));
        manager
            .register_machine_with_capabilities(
                machine("machine-old"),
                Some("user-a".to_string()),
                vec![offdesk_protocol::FS_READ_CAPABILITY.to_string()],
            )
            .await;
        let outdated = manager
            .write_file("machine-old", "/w/.env", "aGk=".into(), "ab")
            .await;
        assert!(matches!(outdated, Err(FsWriteFailure::Outdated)));

        let (_, mut commands) = manager
            .register_machine_with_capabilities(
                machine("machine-a"),
                Some("user-a".to_string()),
                vec![offdesk_protocol::FS_WRITE_CAPABILITY.to_string()],
            )
            .await;
        let writer = {
            let manager = manager.clone();
            tokio::spawn(async move {
                manager
                    .write_file("machine-a", "/w/.env", "aGk=".into(), "ab")
                    .await
            })
        };
        let Some(HubToMachine::FsWriteFile {
            request_id,
            base_sha256,
            ..
        }) = commands.recv().await
        else {
            panic!("expected FsWriteFile");
        };
        assert_eq!(base_sha256, "ab");
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::FsWriteError {
                    request_id,
                    code: offdesk_protocol::FsWriteErrorCode::Conflict,
                    message: "changed".into(),
                    sha256: Some("cd".into()),
                },
            )
            .await;
        let failure = writer.await.unwrap().err().unwrap();
        assert!(matches!(
            failure,
            FsWriteFailure::Machine { sha256: Some(ref s), .. } if s == "cd"
        ));
        assert_eq!(manager.pending_count_for_tests().await, 0);
    }

    fn upload_begin(request_id: &str) -> HubToMachine {
        HubToMachine::AttachUploadBegin {
            request_id: request_id.to_string(),
            attach_id: "att".into(),
            upload_id: "up".into(),
            filename: "a.bin".into(),
            mime: "application/octet-stream".into(),
            size: 4,
        }
    }

    #[tokio::test]
    async fn upload_steps_round_trip_ack_result_and_error() {
        let manager = std::sync::Arc::new(MachineManager::new(test_db()));
        let (_, mut commands) = manager
            .register_machine_with_capabilities(
                machine("machine-a"),
                Some("user-a".to_string()),
                vec![offdesk_protocol::UPLOAD_CHUNKED_CAPABILITY.to_string()],
            )
            .await;
        assert!(manager.supports_chunked_upload("machine-a").await.is_ok());

        // Ack
        let task = {
            let manager = manager.clone();
            tokio::spawn(async move {
                manager
                    .upload_request("machine-a", "r1".into(), upload_begin("r1"))
                    .await
            })
        };
        let Some(HubToMachine::AttachUploadBegin { request_id, .. }) = commands.recv().await else {
            panic!("expected AttachUploadBegin");
        };
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AttachUploadAck {
                    request_id,
                    upload_id: "up".into(),
                    received: 7,
                },
            )
            .await;
        assert!(matches!(
            task.await.unwrap(),
            Ok(UploadReply::Ack { received: 7, .. })
        ));

        // Result
        let task = {
            let manager = manager.clone();
            tokio::spawn(async move {
                manager
                    .upload_request(
                        "machine-a",
                        "r2".into(),
                        HubToMachine::AttachUploadEnd {
                            request_id: "r2".into(),
                            attach_id: "att".into(),
                            upload_id: "up".into(),
                        },
                    )
                    .await
            })
        };
        let Some(HubToMachine::AttachUploadEnd { request_id, .. }) = commands.recv().await else {
            panic!("expected AttachUploadEnd");
        };
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AttachUploadResult {
                    request_id,
                    upload_id: "up".into(),
                    path: "/tmp/a.bin".into(),
                    size: 4,
                },
            )
            .await;
        match task.await.unwrap() {
            Ok(UploadReply::Done { path, size, .. }) => {
                assert_eq!(path, "/tmp/a.bin");
                assert_eq!(size, 4);
            }
            other => panic!("unexpected {other:?}"),
        }

        // Error
        let task = {
            let manager = manager.clone();
            tokio::spawn(async move {
                manager
                    .upload_request("machine-a", "r3".into(), upload_begin("r3"))
                    .await
            })
        };
        let Some(HubToMachine::AttachUploadBegin { request_id, .. }) = commands.recv().await else {
            panic!("expected AttachUploadBegin");
        };
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AttachUploadError {
                    request_id,
                    upload_id: "up".into(),
                    code: offdesk_protocol::UploadErrorCode::NoSpace,
                    message: "full".into(),
                },
            )
            .await;
        assert!(matches!(
            task.await.unwrap(),
            Err(UploadFailure::Machine {
                code: offdesk_protocol::UploadErrorCode::NoSpace,
                ..
            })
        ));
        assert_eq!(manager.pending_count_for_tests().await, 0);
    }

    #[tokio::test]
    async fn upload_needs_the_capability_and_a_known_machine() {
        let manager = MachineManager::new(test_db());
        manager
            .register_machine_with_capabilities(
                machine("machine-old"),
                Some("user-a".to_string()),
                vec![offdesk_protocol::FS_READ_CAPABILITY.to_string()],
            )
            .await;
        assert!(matches!(
            manager.supports_chunked_upload("machine-old").await,
            Err(UploadFailure::Outdated)
        ));
        assert!(matches!(
            manager.supports_chunked_upload("nobody").await,
            Err(UploadFailure::NoMachine)
        ));
        assert!(matches!(
            manager
                .upload_request("nobody", "r".into(), upload_begin("r"))
                .await,
            Err(UploadFailure::NoMachine)
        ));
        assert_eq!(manager.pending_count_for_tests().await, 0);
    }

    #[tokio::test]
    async fn upload_times_out_and_clears_the_pending_entry() {
        let manager = MachineManager::new(test_db());
        let (_, mut commands) = manager
            .register_machine_with_capabilities(
                machine("machine-a"),
                Some("user-a".to_string()),
                vec![offdesk_protocol::UPLOAD_CHUNKED_CAPABILITY.to_string()],
            )
            .await;
        let rx = manager
            .upload_send("machine-a", "r1", upload_begin("r1"))
            .await
            .ok()
            .unwrap();
        assert!(commands.recv().await.is_some());
        let result = manager
            .upload_await_within("r1", rx, std::time::Duration::from_millis(20))
            .await;
        assert!(matches!(result, Err(UploadFailure::Timeout)));
        assert_eq!(manager.pending_count_for_tests().await, 0);
    }

    #[tokio::test]
    async fn subscribe_events_after_requests_resync_when_history_has_a_gap() {
        let manager = MachineManager::new(test_db());

        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;

        for index in 0..1050 {
            manager.request_control("user-a", "machine-a", &format!("device-{index}"));
        }

        let subscription = manager.subscribe_events_after("user-a", 1);

        assert!(subscription.requires_resync);
        assert!(subscription.replay.is_empty());
    }

    #[tokio::test]
    async fn startup_loads_persisted_terminals_as_unreachable() {
        let pool = test_db();
        {
            let conn = pool.get().unwrap();
            conn.execute(
                "INSERT INTO users (id, provider, provider_id, display_name, role, created_at) VALUES ('user-a', 'test', 'test', 'Test', 'user', 0)",
                [],
            ).unwrap();
            conn.execute(
                "INSERT INTO machines (id, user_id, name, machine_secret_hash, status, created_at) VALUES ('machine-a', 'user-a', 'Machine A', 'hash', 'offline', 0)",
                [],
            ).unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-a",
                "machine-a",
                "bash",
                "/home",
                80,
                24,
            )
            .unwrap();
        }

        let manager = MachineManager::new(pool);
        let snapshot = manager.snapshot_for_user("user-a").await;

        assert_eq!(snapshot.terminals.len(), 1);
        assert_eq!(snapshot.terminals[0].id, "term-a");
        assert!(!snapshot.terminals[0].reachable);
    }

    #[tokio::test]
    async fn offline_persisted_terminals_remain_listable_and_assignable() {
        let pool = test_db();
        {
            let conn = pool.get().unwrap();
            conn.execute(
                "INSERT INTO users (id, provider, provider_id, display_name, role, created_at) VALUES ('user-a', 'test', 'test', 'Test', 'user', 0)",
                [],
            ).unwrap();
            conn.execute(
                "INSERT INTO machines (id, user_id, name, machine_secret_hash, status, created_at) VALUES ('machine-a', 'user-a', 'Machine A', 'hash', 'offline', 0)",
                [],
            ).unwrap();
            crate::db::workspace_groups::create_workspace_group(
                &conn,
                "tab-main",
                "user-a",
                "machine-a",
                "Main",
                0,
            )
            .unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-a",
                "machine-a",
                "bash",
                "/home",
                80,
                24,
            )
            .unwrap();
        }

        let manager = MachineManager::new(pool.clone());

        assert!(
            manager
                .user_can_access_terminal("user-a", "machine-a", "term-a")
                .await
        );
        let visible = manager.list_terminals_for_user("user-a", None).await;
        assert_eq!(visible.len(), 1);
        assert!(!visible[0].reachable);

        let updated = manager
            .set_terminal_workspace_group(
                "user-a",
                "machine-a",
                "term-a",
                Some("tab-main".to_string()),
            )
            .await
            .unwrap();

        assert_eq!(updated.workspace_group_id.as_deref(), Some("tab-main"));
        let conn = pool.get().unwrap();
        let active =
            crate::db::terminal_sessions::find_active_by_machine(&conn, "machine-a").unwrap();
        assert_eq!(active[0].workspace_group_id.as_deref(), Some("tab-main"));
    }

    fn seed_machine(pool: &crate::db::DbPool, user_id: &str, machine_id: &str) {
        let conn = pool.get().unwrap();
        conn.execute(
            "INSERT OR IGNORE INTO users (id, provider, provider_id, display_name, role, created_at) VALUES (?1, 'test', ?1, 'Test', 'user', 0)",
            rusqlite::params![user_id],
        ).unwrap();
        conn.execute(
            "INSERT OR IGNORE INTO machines (id, user_id, name, machine_secret_hash, status, created_at) VALUES (?1, ?2, ?1, 'hash', 'offline', 0)",
            rusqlite::params![machine_id, user_id],
        ).unwrap();
    }

    /// Seed a machine holding one terminal that sits in `group_id`.
    async fn manager_with_terminal_in_tab(
        pool: &crate::db::DbPool,
        group_id: &str,
    ) -> MachineManager {
        let manager = MachineManager::new(pool.clone());
        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;
        manager
            .set_terminal_workspace_group(
                "user-a",
                "machine-a",
                "term-a",
                Some(group_id.to_string()),
            )
            .await
            .unwrap();
        manager
    }

    fn tab_names(pool: &crate::db::DbPool) -> Vec<String> {
        let conn = pool.get().unwrap();
        crate::db::workspace_groups::find_workspace_groups_by_machine(&conn, "user-a", "machine-a")
            .unwrap()
            .into_iter()
            .map(|group| group.name)
            .collect()
    }

    #[tokio::test]
    async fn closing_the_last_pane_of_a_hub_created_tab_closes_the_tab() {
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        {
            let conn = pool.get().unwrap();
            crate::db::workspace_groups::create_auto_workspace_group(
                &conn,
                "tab-tmp",
                "user-a",
                "machine-a",
                "tmp",
                0,
            )
            .unwrap();
        }
        let manager = manager_with_terminal_in_tab(&pool, "tab-tmp").await;

        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalDestroyed {
                    terminal_id: "term-a".to_string(),
                },
            )
            .await;

        assert!(tab_names(&pool).is_empty());
    }

    #[tokio::test]
    async fn closing_the_last_pane_of_a_user_tab_keeps_the_tab() {
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        {
            let conn = pool.get().unwrap();
            crate::db::workspace_groups::create_workspace_group(
                &conn,
                "tab-main",
                "user-a",
                "machine-a",
                "Main",
                0,
            )
            .unwrap();
        }
        let manager = manager_with_terminal_in_tab(&pool, "tab-main").await;

        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalDestroyed {
                    terminal_id: "term-a".to_string(),
                },
            )
            .await;

        assert_eq!(tab_names(&pool), vec!["Main".to_string()]);
    }

    #[tokio::test]
    async fn moving_the_last_pane_out_of_a_hub_created_tab_closes_it() {
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        {
            let conn = pool.get().unwrap();
            crate::db::workspace_groups::create_auto_workspace_group(
                &conn,
                "tab-tmp",
                "user-a",
                "machine-a",
                "tmp",
                0,
            )
            .unwrap();
            crate::db::workspace_groups::create_workspace_group(
                &conn,
                "tab-main",
                "user-a",
                "machine-a",
                "Main",
                1,
            )
            .unwrap();
        }
        let manager = manager_with_terminal_in_tab(&pool, "tab-tmp").await;

        manager
            .set_terminal_workspace_group(
                "user-a",
                "machine-a",
                "term-a",
                Some("tab-main".to_string()),
            )
            .await
            .unwrap();

        assert_eq!(tab_names(&pool), vec!["Main".to_string()]);
    }

    #[tokio::test]
    async fn renaming_a_hub_created_tab_makes_it_outlive_its_panes() {
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        {
            let conn = pool.get().unwrap();
            crate::db::workspace_groups::create_auto_workspace_group(
                &conn,
                "tab-tmp",
                "user-a",
                "machine-a",
                "tmp",
                0,
            )
            .unwrap();
        }
        let manager = manager_with_terminal_in_tab(&pool, "tab-tmp").await;
        {
            let conn = pool.get().unwrap();
            crate::db::workspace_groups::update_workspace_group_name(
                &conn,
                "user-a",
                "machine-a",
                "tab-tmp",
                "Scratch",
            )
            .unwrap();
        }

        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalDestroyed {
                    terminal_id: "term-a".to_string(),
                },
            )
            .await;

        assert_eq!(tab_names(&pool), vec!["Scratch".to_string()]);
    }

    #[tokio::test]
    async fn terminal_created_is_persisted_to_db() {
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        let manager = MachineManager::new(pool.clone());

        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;

        let conn = pool.get().unwrap();
        let active =
            crate::db::terminal_sessions::find_active_by_machine(&conn, "machine-a").unwrap();
        assert_eq!(active.len(), 1);
        assert_eq!(active[0].id, "term-a");
    }

    #[tokio::test]
    async fn terminal_workspace_group_assignment_is_persisted_to_db() {
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        let conn = pool.get().unwrap();
        let group = crate::db::workspace_groups::create_workspace_group(
            &conn,
            "tab-main",
            "user-a",
            "machine-a",
            "Main",
            0,
        )
        .unwrap();
        crate::db::terminal_sessions::insert(&conn, "term-a", "machine-a", "bash", "/repo", 80, 24)
            .unwrap();

        crate::db::terminal_sessions::assign_workspace_group(&conn, "term-a", Some(&group.id))
            .unwrap();

        let active =
            crate::db::terminal_sessions::find_active_by_machine(&conn, "machine-a").unwrap();
        assert_eq!(active[0].workspace_group_id.as_deref(), Some("tab-main"));
    }

    #[tokio::test]
    async fn terminal_destroyed_is_persisted_to_db() {
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        let manager = MachineManager::new(pool.clone());

        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalDestroyed {
                    terminal_id: "term-a".to_string(),
                },
            )
            .await;

        let conn = pool.get().unwrap();
        let active =
            crate::db::terminal_sessions::find_active_by_machine(&conn, "machine-a").unwrap();
        assert!(active.is_empty());
    }

    #[tokio::test]
    async fn machine_disconnect_keeps_terminals_unreachable() {
        let pool = test_db();
        {
            let conn = pool.get().unwrap();
            conn.execute(
                "INSERT INTO users (id, provider, provider_id, display_name, role, created_at) VALUES ('user-a', 'test', 'test', 'Test', 'user', 0)",
                [],
            ).unwrap();
            conn.execute(
                "INSERT INTO machines (id, user_id, name, machine_secret_hash, status, created_at) VALUES ('machine-a', 'user-a', 'Machine A', 'hash', 'offline', 0)",
                [],
            ).unwrap();
        }
        let manager = MachineManager::new(pool);

        let (conn_id, _cmd_rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;

        manager.unregister_machine("machine-a", &conn_id).await;

        let snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.terminals.len(), 1);
        assert_eq!(snapshot.terminals[0].id, "term-a");
        assert!(!snapshot.terminals[0].reachable);
    }

    #[tokio::test]
    async fn snapshot_includes_registered_machines_with_no_terminals() {
        let pool = test_db();
        seed_machine(&pool, "user-a", "stale-box");
        let manager = MachineManager::new(pool);

        let snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.machines.len(), 1);
        assert_eq!(snapshot.machines[0].id, "stale-box");
        assert!(snapshot.terminals.is_empty());
    }

    #[tokio::test]
    async fn remove_machine_forgets_offline_host_and_cascades() {
        let pool = test_db();
        seed_machine(&pool, "user-a", "stale-box");
        {
            let conn = pool.get().unwrap();
            crate::db::bookmarks::create_bookmark(
                &conn,
                "bm-1",
                "user-a",
                "stale-box",
                "/tmp",
                "tmp",
                0,
            )
            .unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-stale",
                "stale-box",
                "bash",
                "/tmp",
                80,
                24,
            )
            .unwrap();
        }
        let manager = MachineManager::new(pool.clone());
        let snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.machines.len(), 1);
        assert_eq!(snapshot.terminals.len(), 1);

        assert!(manager.remove_machine("user-a", "stale-box").await.unwrap());
        assert!(!manager.remove_machine("user-a", "stale-box").await.unwrap());

        let snapshot = manager.snapshot_for_user("user-a").await;
        assert!(snapshot.machines.is_empty());
        assert!(snapshot.terminals.is_empty());

        let conn = pool.get().unwrap();
        assert!(crate::db::machines::find_machine_by_id(&conn, "stale-box")
            .unwrap()
            .is_none());
        assert!(
            crate::db::bookmarks::find_bookmarks_by_machine(&conn, "user-a", "stale-box")
                .unwrap()
                .is_empty()
        );
        assert!(
            crate::db::terminal_sessions::find_active_by_machine(&conn, "stale-box")
                .unwrap()
                .is_empty()
        );
    }

    #[tokio::test]
    async fn remove_machine_drops_a_live_connection() {
        let pool = test_db();
        seed_machine(&pool, "user-a", "machine-a");
        let manager = MachineManager::new(pool);

        let (_conn_id, mut cmd_rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager.request_control("user-a", "machine-a", "device-a");
        assert_eq!(manager.list_machines_for_user("user-a").await.len(), 1);
        assert_eq!(
            manager.get_controller("user-a", "machine-a").as_deref(),
            Some("device-a")
        );

        assert!(manager.remove_machine("user-a", "machine-a").await.unwrap());
        assert!(manager.list_machines_for_user("user-a").await.is_empty());
        assert!(manager.get_controller("user-a", "machine-a").is_none());
        assert!(cmd_rx.recv().await.is_none(), "cmd channel should close");
        assert!(manager
            .snapshot_for_user("user-a")
            .await
            .machines
            .is_empty());
    }

    #[tokio::test]
    async fn event_sequence_is_persisted_and_recovered() {
        let pool = test_db();

        // First lifecycle: generate some events
        {
            let manager = MachineManager::new(pool.clone());
            manager
                .register_machine(machine("machine-a"), Some("user-a".to_string()))
                .await;
            for i in 0..150 {
                manager.request_control("user-a", "machine-a", &format!("device-{}", i));
            }
            manager.flush_event_seq();
        }

        // Second lifecycle: should recover with +200 offset
        let manager = MachineManager::new(pool);
        let snapshot = manager.snapshot_for_user("user-a").await;
        assert!(snapshot.snapshot_seq >= 350);
    }

    #[tokio::test]
    async fn reconcile_marks_persisted_terminals_as_reachable() {
        let pool = test_db();
        {
            let conn = pool.get().unwrap();
            conn.execute(
                "INSERT INTO users (id, provider, provider_id, display_name, role, created_at) VALUES ('user-a', 'test', 'test', 'Test', 'user', 0)",
                [],
            ).unwrap();
            conn.execute(
                "INSERT INTO machines (id, user_id, name, machine_secret_hash, status, created_at) VALUES ('machine-a', 'user-a', 'Machine A', 'hash', 'offline', 0)",
                [],
            ).unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-a",
                "machine-a",
                "bash",
                "/home",
                80,
                24,
            )
            .unwrap();
        }

        let manager = MachineManager::new(pool.clone());

        // Machine reconnects and reports the same terminal
        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;

        let snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.terminals.len(), 1);
        assert_eq!(snapshot.terminals[0].id, "term-a");
        assert!(snapshot.terminals[0].reachable);
    }

    #[tokio::test]
    async fn reconcile_keeps_who_opened_a_terminal() {
        let pool = test_db();
        let opener = TerminalOpener {
            kind: offdesk_protocol::TerminalOpenerKind::Cli,
            label: Some("ci-bot".to_string()),
        };
        {
            let conn = pool.get().unwrap();
            conn.execute(
                "INSERT INTO users (id, provider, provider_id, display_name, role, created_at) VALUES ('user-a', 'test', 'test', 'Test', 'user', 0)",
                [],
            ).unwrap();
            conn.execute(
                "INSERT INTO machines (id, user_id, name, machine_secret_hash, status, created_at) VALUES ('machine-a', 'user-a', 'Machine A', 'hash', 'offline', 0)",
                [],
            ).unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-a",
                "machine-a",
                "bash",
                "/home",
                80,
                24,
            )
            .unwrap();
            crate::db::terminal_sessions::set_opened_by(&conn, "term-a", &opener).unwrap();
        }

        let manager = MachineManager::new(pool.clone());
        let snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.terminals[0].opened_by.as_ref(), Some(&opener));

        // The machine doesn't know who opened it; the hub keeps that.
        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;

        let snapshot = manager.snapshot_for_user("user-a").await;
        assert!(snapshot.terminals[0].reachable);
        assert_eq!(snapshot.terminals[0].opened_by.as_ref(), Some(&opener));
    }

    #[tokio::test]
    async fn overlapping_reconnect_preserves_workspace_groups() {
        let pool = test_db();
        {
            let conn = pool.get().unwrap();
            conn.execute(
                "INSERT INTO users (id, provider, provider_id, display_name, role, created_at) VALUES ('user-a', 'test', 'test', 'Test', 'user', 0)",
                [],
            ).unwrap();
            conn.execute(
                "INSERT INTO machines (id, user_id, name, machine_secret_hash, status, created_at) VALUES ('machine-a', 'user-a', 'Machine A', 'hash', 'offline', 0)",
                [],
            ).unwrap();
            crate::db::workspace_groups::create_workspace_group(
                &conn,
                "tab-main",
                "user-a",
                "machine-a",
                "Main",
                0,
            )
            .unwrap();
        }

        let manager = MachineManager::new(pool.clone());

        // First connection registers, reports the terminal, and the user
        // assigns it to a tab.
        let (old_conn_id, _rx_old) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;
        manager
            .set_terminal_workspace_group(
                "user-a",
                "machine-a",
                "term-a",
                Some("tab-main".to_string()),
            )
            .await
            .unwrap();

        // The machine reconnects: the new connection registers BEFORE the old
        // one's disconnect is detected, so unregister_machine later no-ops on
        // the conn_id mismatch and never stashes the old terminals.
        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a")],
                },
            )
            .await;
        manager.unregister_machine("machine-a", &old_conn_id).await;

        let snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.terminals.len(), 1);
        assert_eq!(
            snapshot.terminals[0].workspace_group_id.as_deref(),
            Some("tab-main"),
            "workspace group must survive an overlapping machine reconnect",
        );
    }

    #[tokio::test]
    async fn reconcile_destroys_terminals_missing_from_machine() {
        let pool = test_db();
        {
            let conn = pool.get().unwrap();
            conn.execute(
                "INSERT INTO users (id, provider, provider_id, display_name, role, created_at) VALUES ('user-a', 'test', 'test', 'Test', 'user', 0)",
                [],
            ).unwrap();
            conn.execute(
                "INSERT INTO machines (id, user_id, name, machine_secret_hash, status, created_at) VALUES ('machine-a', 'user-a', 'Machine A', 'hash', 'offline', 0)",
                [],
            ).unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-a",
                "machine-a",
                "bash",
                "/home",
                80,
                24,
            )
            .unwrap();
        }

        let manager = MachineManager::new(pool.clone());

        // Machine reconnects but does NOT report term-a
        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals { terminals: vec![] },
            )
            .await;

        let snapshot = manager.snapshot_for_user("user-a").await;
        assert!(snapshot.terminals.is_empty());

        let conn = pool.get().unwrap();
        let active =
            crate::db::terminal_sessions::find_active_by_machine(&conn, "machine-a").unwrap();
        assert!(active.is_empty());
    }

    #[tokio::test]
    async fn reconcile_with_empty_report_destroys_all_persisted_terminals() {
        let pool = test_db();
        {
            let conn = pool.get().unwrap();
            conn.execute(
                "INSERT INTO users (id, provider, provider_id, display_name, role, created_at) VALUES ('user-a', 'test', 'test', 'Test', 'user', 0)",
                [],
            ).unwrap();
            conn.execute(
                "INSERT INTO machines (id, user_id, name, machine_secret_hash, status, created_at) VALUES ('machine-a', 'user-a', 'Machine A', 'hash', 'offline', 0)",
                [],
            ).unwrap();
        }

        // Normal operation: two terminals are live and persisted.
        {
            let manager = MachineManager::new(pool.clone());
            manager
                .register_machine(machine("machine-a"), Some("user-a".to_string()))
                .await;
            manager
                .handle_machine_message(
                    "machine-a",
                    MachineToHub::ExistingTerminals {
                        terminals: vec![
                            terminal("machine-a", "term-a"),
                            terminal("machine-a", "term-b"),
                        ],
                    },
                )
                .await;
        }
        // MachineManager dropped — simulates an abrupt reboot: the terminals
        // stay persisted but are now unreachable.

        let manager = MachineManager::new(pool.clone());
        let snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.terminals.len(), 2);
        assert!(snapshot.terminals.iter().all(|t| !t.reachable));

        // The machine comes back with every tmux session gone and reports an
        // empty list: all persisted terminals must be destroyed.
        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals { terminals: vec![] },
            )
            .await;

        let snapshot = manager.snapshot_for_user("user-a").await;
        assert!(snapshot.terminals.is_empty());

        let conn = pool.get().unwrap();
        let active =
            crate::db::terminal_sessions::find_active_by_machine(&conn, "machine-a").unwrap();
        assert!(active.is_empty());
    }

    #[tokio::test]
    async fn full_persistence_cycle_hub_restart_and_reconnect() {
        let pool = test_db();

        // Set up DB records needed for snapshot_for_user
        {
            let conn = pool.get().unwrap();
            conn.execute(
                "INSERT INTO users (id, provider, provider_id, display_name, role, created_at) VALUES ('user-a', 'test', 'test', 'Test', 'user', 0)",
                [],
            ).unwrap();
            conn.execute(
                "INSERT INTO machines (id, user_id, name, machine_secret_hash, status, created_at) VALUES ('machine-a', 'user-a', 'Machine A', 'hash', 'offline', 0)",
                [],
            ).unwrap();
        }

        // Phase 1: Normal operation — create terminal
        {
            let manager = MachineManager::new(pool.clone());
            let (_conn_id, _cmd_rx) = manager
                .register_machine(machine("machine-a"), Some("user-a".to_string()))
                .await;
            manager
                .handle_machine_message(
                    "machine-a",
                    MachineToHub::ExistingTerminals {
                        terminals: vec![terminal("machine-a", "term-a")],
                    },
                )
                .await;

            let snapshot = manager.snapshot_for_user("user-a").await;
            assert_eq!(snapshot.terminals.len(), 1);
            assert!(snapshot.terminals[0].reachable);

            manager.flush_event_seq();
        }
        // MachineManager dropped — simulates hub restart

        // Phase 2: Hub restarts — terminals should be unreachable
        {
            let manager = MachineManager::new(pool.clone());
            let snapshot = manager.snapshot_for_user("user-a").await;
            assert_eq!(snapshot.terminals.len(), 1);
            assert_eq!(snapshot.terminals[0].id, "term-a");
            assert!(!snapshot.terminals[0].reachable);

            // Phase 3: Machine reconnects with the same terminal
            manager
                .register_machine(machine("machine-a"), Some("user-a".to_string()))
                .await;
            manager
                .handle_machine_message(
                    "machine-a",
                    MachineToHub::ExistingTerminals {
                        terminals: vec![terminal("machine-a", "term-a")],
                    },
                )
                .await;

            let snapshot = manager.snapshot_for_user("user-a").await;
            assert_eq!(snapshot.terminals.len(), 1);
            assert!(snapshot.terminals[0].reachable);
        }
    }

    #[tokio::test]
    async fn reconnect_after_grace_period_restores_control() {
        let manager = Arc::new(MachineManager::new(test_db()));

        manager.register_device("user-a", "device-a");
        manager.request_control("user-a", "machine-a", "device-a");

        // Grace period expires → control released
        manager.schedule_unregister_device(
            "user-a".to_string(),
            "device-a".to_string(),
            Duration::from_millis(10),
        );
        tokio::time::sleep(Duration::from_millis(25)).await;
        assert_eq!(manager.get_controller("user-a", "machine-a"), None);

        // Device reconnects → control restored
        manager.register_device("user-a", "device-a");
        assert_eq!(
            manager.get_controller("user-a", "machine-a"),
            Some("device-a".to_string())
        );
    }

    #[tokio::test]
    async fn reconnect_does_not_restore_lease_claimed_by_another_device() {
        let manager = Arc::new(MachineManager::new(test_db()));

        manager.register_device("user-a", "device-a");
        manager.request_control("user-a", "machine-a", "device-a");

        // Grace period expires → control released
        manager.schedule_unregister_device(
            "user-a".to_string(),
            "device-a".to_string(),
            Duration::from_millis(10),
        );
        tokio::time::sleep(Duration::from_millis(25)).await;

        // Another device claims control before device-a reconnects
        manager.register_device("user-a", "device-b");
        manager.request_control("user-a", "machine-a", "device-b");

        // device-a reconnects — should NOT override device-b's control
        manager.register_device("user-a", "device-a");
        assert_eq!(
            manager.get_controller("user-a", "machine-a"),
            Some("device-b".to_string())
        );
    }

    #[tokio::test]
    async fn bootstrap_restore_released_leases_populates_snapshot_before_ws_connect() {
        let manager = Arc::new(MachineManager::new(test_db()));
        let _rx_a = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        let _rx_b = manager
            .register_machine(machine("machine-b"), Some("user-a".to_string()))
            .await;

        manager.register_device("user-a", "device-a");
        manager.request_control("user-a", "machine-a", "device-a");
        manager.request_control("user-a", "machine-b", "device-a");

        // Grace period expires -> leases move to released_leases
        manager.schedule_unregister_device(
            "user-a".to_string(),
            "device-a".to_string(),
            Duration::from_millis(10),
        );
        tokio::time::sleep(Duration::from_millis(25)).await;
        assert_eq!(manager.get_controller("user-a", "machine-a"), None);

        // Another device claims machine-b while device-a is away
        manager.register_device("user-a", "device-b");
        manager.request_control("user-a", "machine-b", "device-b");

        // Reconnecting client calls GET /api/bootstrap?device_id=device-a before /ws/events opens
        manager.restore_released_leases_for_device("user-a", "device-a");
        let snapshot = manager.snapshot_for_user("user-a").await;
        let lease_for = |machine_id: &str| {
            snapshot
                .control_leases
                .iter()
                .find(|l| l.machine_id == machine_id)
                .and_then(|l| l.controller_device_id.clone())
        };
        assert_eq!(lease_for("machine-a"), Some("device-a".to_string()));
        assert_eq!(lease_for("machine-b"), Some("device-b".to_string()));
    }

    #[tokio::test]
    async fn explicit_release_prevents_reconnect_restore() {
        let manager = Arc::new(MachineManager::new(test_db()));

        manager.register_device("user-a", "device-a");
        manager.request_control("user-a", "machine-a", "device-a");

        // Simulate beforeunload beacon: explicit release
        manager.release_control("user-a", "machine-a", "device-a");
        assert_eq!(manager.get_controller("user-a", "machine-a"), None);

        // Grace period also fires (both can happen)
        manager.unregister_device("user-a", "device-a");

        // Device reconnects — should NOT restore explicitly released control
        manager.register_device("user-a", "device-a");
        assert_eq!(manager.get_controller("user-a", "machine-a"), None);
    }

    #[tokio::test]
    async fn explicit_release_after_grace_period_prevents_restore() {
        let manager = Arc::new(MachineManager::new(test_db()));

        manager.register_device("user-a", "device-a");
        manager.request_control("user-a", "machine-a", "device-a");

        // Grace period expires → control released, lease stashed
        manager.schedule_unregister_device(
            "user-a".to_string(),
            "device-a".to_string(),
            Duration::from_millis(10),
        );
        tokio::time::sleep(Duration::from_millis(25)).await;
        assert_eq!(manager.get_controller("user-a", "machine-a"), None);

        // Explicit release arrives (e.g. delayed beforeunload beacon)
        // even though control_leases no longer has the entry
        manager.release_control("user-a", "machine-a", "device-a");

        // Device reconnects — should NOT restore because of the explicit release
        manager.register_device("user-a", "device-a");
        assert_eq!(manager.get_controller("user-a", "machine-a"), None);
    }

    #[tokio::test]
    async fn reconnect_restores_multiple_leases() {
        let manager = Arc::new(MachineManager::new(test_db()));

        manager.register_device("user-a", "device-a");
        manager.request_control("user-a", "machine-a", "device-a");
        manager.request_control("user-a", "machine-b", "device-a");

        manager.unregister_device("user-a", "device-a");
        assert_eq!(manager.get_controller("user-a", "machine-a"), None);
        assert_eq!(manager.get_controller("user-a", "machine-b"), None);

        manager.register_device("user-a", "device-a");
        assert_eq!(
            manager.get_controller("user-a", "machine-a"),
            Some("device-a".to_string())
        );
        assert_eq!(
            manager.get_controller("user-a", "machine-b"),
            Some("device-a".to_string())
        );
    }

    fn browser(id: &str, url: &str) -> AgentBrowserInfo {
        AgentBrowserInfo {
            id: id.to_string(),
            machine_id: None,
            url: url.to_string(),
            title: String::new(),
            opener_terminal_id: Some("term-a".to_string()),
            ..Default::default()
        }
    }

    /// Events of one kind seen since `after_seq`, as their JSON `type` tags.
    fn event_types(manager: &MachineManager) -> Vec<String> {
        manager
            .subscribe_events_after("user-a", 0)
            .replay
            .iter()
            .map(|e| serde_json::to_value(&e.event).unwrap()["type"].as_str().unwrap().to_string())
            .collect()
    }

    #[tokio::test]
    async fn agent_browsers_are_tracked_snapshotted_and_destroyed_on_unregister() {
        let manager = Arc::new(MachineManager::new(test_db()));
        let (conn_id, _rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .register_machine(machine("machine-b"), Some("user-b".to_string()))
            .await;

        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentBrowserCreated {
                    browser: browser("b1", "about:blank"),
                },
            )
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentBrowserUpdated {
                    browser: browser("b1", "https://example.com"),
                },
            )
            .await;
        manager
            .handle_machine_message(
                "machine-b",
                MachineToHub::AgentBrowserCreated {
                    browser: browser("other", "x"),
                },
            )
            .await;

        let snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.agent_browsers.len(), 1);
        assert_eq!(snapshot.agent_browsers[0].id, "b1");
        assert_eq!(snapshot.agent_browsers[0].url, "https://example.com");
        assert_eq!(
            snapshot.agent_browsers[0].machine_id.as_deref(),
            Some("machine-a")
        );
        assert_eq!(
            snapshot.agent_browsers[0].opener_terminal_id.as_deref(),
            Some("term-a")
        );
        let types = event_types(&manager);
        assert!(types.contains(&"agent_browser_created".to_string()), "{types:?}");
        assert!(types.contains(&"agent_browser_updated".to_string()), "{types:?}");
        // An identical report is not an event.
        let before = event_types(&manager).len();
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentBrowserUpdated {
                    browser: browser("b1", "https://example.com"),
                },
            )
            .await;
        assert_eq!(event_types(&manager).len(), before);

        manager.unregister_machine("machine-a", &conn_id).await;
        let types = event_types(&manager);
        assert!(types.contains(&"agent_browser_destroyed".to_string()), "{types:?}");
        assert!(manager.snapshot_for_user("user-a").await.agent_browsers.is_empty());
    }

    fn browser_of(id: &str, opener: Option<&str>) -> AgentBrowserInfo {
        AgentBrowserInfo {
            opener_terminal_id: opener.map(str::to_string),
            ..browser(id, "about:blank")
        }
    }

    /// Browser ids the hub asked the node to close, in arrival order.
    async fn closed_browsers(rx: &mut mpsc::Receiver<HubToMachine>) -> Vec<String> {
        tokio::time::sleep(Duration::from_millis(50)).await;
        let mut closed = Vec::new();
        while let Ok(msg) = rx.try_recv() {
            if let HubToMachine::AgentBrowser {
                command: offdesk_protocol::AgentBrowserCommand::Close { browser_id },
                ..
            } = msg
            {
                closed.push(browser_id);
            }
        }
        closed.sort();
        closed
    }

    async fn seed_browsers(manager: &MachineManager) {
        for b in [
            browser_of("popup-a", Some("term-a")),
            browser_of("main-a", Some("term-a")),
            browser_of("main-b", Some("term-b")),
            browser_of("ownerless", None),
        ] {
            manager
                .handle_machine_message("machine-a", MachineToHub::AgentBrowserCreated { browser: b })
                .await;
        }
    }

    async fn seed_terminals(manager: &MachineManager) {
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-a"), terminal("machine-a", "term-b")],
                },
            )
            .await;
    }

    #[tokio::test]
    async fn terminal_destroyed_closes_only_its_openers_browsers() {
        let manager = MachineManager::new(test_db());
        let (_conn_id, mut rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        seed_terminals(&manager).await;
        seed_browsers(&manager).await;

        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalDestroyed { terminal_id: "term-a".into() },
            )
            .await;
        assert_eq!(closed_browsers(&mut rx).await, vec!["main-a", "popup-a"]);
    }

    #[tokio::test]
    async fn terminal_died_closes_its_openers_browsers() {
        let manager = MachineManager::new(test_db());
        let (_conn_id, mut rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        seed_terminals(&manager).await;
        seed_browsers(&manager).await;

        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalDied {
                    terminal_id: "term-b".into(),
                    reason: "exited".into(),
                    agent: None,
                    resume_argv: Vec::new(),
                    session_id: None,
                },
            )
            .await;
        assert_eq!(closed_browsers(&mut rx).await, vec!["main-b"]);
    }

    #[tokio::test]
    async fn terminal_gone_from_reconnect_report_closes_known_browsers() {
        let manager = MachineManager::new(test_db());
        let (conn_id, _rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        seed_terminals(&manager).await;
        manager.unregister_machine("machine-a", &conn_id).await;

        let (_conn_id, mut rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        // Order A: browsers first, then the terminal report without term-a.
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingAgentBrowsers {
                    browsers: vec![
                        browser_of("popup-a", Some("term-a")),
                        browser_of("main-b", Some("term-b")),
                        browser_of("ownerless", None),
                        browser_of("unknown-opener", Some("term-zzz")),
                    ],
                },
            )
            .await;
        assert!(closed_browsers(&mut rx).await.is_empty());
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![terminal("machine-a", "term-b")],
                },
            )
            .await;
        assert_eq!(closed_browsers(&mut rx).await, vec!["popup-a"]);
    }

    #[tokio::test]
    async fn reconnect_closes_nothing_alive_in_either_message_order() {
        for browsers_first in [true, false] {
            let manager = MachineManager::new(test_db());
            let (conn_id, _rx) = manager
                .register_machine(machine("machine-a"), Some("user-a".to_string()))
                .await;
            seed_terminals(&manager).await;
            manager.unregister_machine("machine-a", &conn_id).await;
            let (_conn_id, mut rx) = manager
                .register_machine(machine("machine-a"), Some("user-a".to_string()))
                .await;

            let browsers = MachineToHub::ExistingAgentBrowsers {
                browsers: vec![
                    browser_of("main-a", Some("term-a")),
                    browser_of("main-b", Some("term-b")),
                    browser_of("ownerless", None),
                ],
            };
            let terminals = MachineToHub::ExistingTerminals {
                terminals: vec![terminal("machine-a", "term-a"), terminal("machine-a", "term-b")],
            };
            if browsers_first {
                manager.handle_machine_message("machine-a", browsers).await;
                manager.handle_machine_message("machine-a", terminals).await;
            } else {
                manager.handle_machine_message("machine-a", terminals).await;
                manager.handle_machine_message("machine-a", browsers).await;
            }
            assert!(
                closed_browsers(&mut rx).await.is_empty(),
                "browsers_first={browsers_first}"
            );
            assert_eq!(manager.snapshot_for_user("user-a").await.agent_browsers.len(), 3);
        }
    }

    #[tokio::test]
    async fn closing_a_human_controlled_browser_is_not_refused_and_cleans_up() {
        let manager = Arc::new(MachineManager::new(test_db()));
        let (_conn_id, mut rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        seed_terminals(&manager).await;
        seed_browsers(&manager).await;
        manager
            .change_agent_browser_control(
                "machine-a",
                "main-a",
                ControlChange::Take {
                    device_id: "dev-1".into(),
                    view: AgentBrowserView::Desktop,
                },
            )
            .await
            .unwrap();
        let waiter = {
            let manager = manager.clone();
            tokio::spawn(async move {
                manager
                    .wait_agent_browser_control(
                        "machine-a",
                        "main-a",
                        ControlWait::Agent,
                        Duration::from_secs(30),
                    )
                    .await
            })
        };
        tokio::task::yield_now().await;

        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalDestroyed { terminal_id: "term-a".into() },
            )
            .await;
        assert_eq!(closed_browsers(&mut rx).await, vec!["main-a", "popup-a"]);

        // The node confirms the close like any normal destruction.
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentBrowserDestroyed { browser_id: "main-a".into() },
            )
            .await;
        assert!(waiter.await.unwrap().is_none());
        assert!(!manager.agent_browser_exists("machine-a", "main-a").await);
    }

    #[tokio::test]
    async fn existing_agent_browsers_replaces_the_list() {
        let manager = MachineManager::new(test_db());
        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        for id in ["b1", "b2"] {
            manager
                .handle_machine_message(
                    "machine-a",
                    MachineToHub::AgentBrowserCreated {
                        browser: browser(id, "u"),
                    },
                )
                .await;
        }
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingAgentBrowsers {
                    browsers: vec![browser("b2", "u"), browser("b3", "u")],
                },
            )
            .await;
        let ids: Vec<String> = manager
            .snapshot_for_user("user-a")
            .await
            .agent_browsers
            .into_iter()
            .map(|b| b.id)
            .collect();
        assert_eq!(ids, vec!["b2", "b3"]);
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentBrowserDestroyed {
                    browser_id: "b2".to_string(),
                },
            )
            .await;
        assert!(!manager.agent_browser_exists("machine-a", "b2").await);
        assert!(manager.agent_browser_exists("machine-a", "b3").await);
    }

    async fn manager_with_browser() -> (Arc<MachineManager>, mpsc::Receiver<HubToMachine>) {
        let manager = Arc::new(MachineManager::new(test_db()));
        let (_conn_id, rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentBrowserCreated {
                    browser: browser("b1", "about:blank"),
                },
            )
            .await;
        (manager, rx)
    }

    fn take(device: &str) -> ControlChange {
        ControlChange::Take {
            device_id: device.to_string(),
            view: AgentBrowserView::Desktop,
        }
    }

    fn sent_views(rx: &mut tokio::sync::mpsc::Receiver<HubToMachine>) -> Vec<AgentBrowserView> {
        let mut views = Vec::new();
        while let Ok(msg) = rx.try_recv() {
            if let HubToMachine::AgentBrowserSetView { browser_id, view } = msg {
                assert_eq!(browser_id, "b1");
                views.push(view);
            }
        }
        views
    }

    async fn report_view(manager: &Arc<MachineManager>, view: AgentBrowserView) {
        let mut info = browser("b1", "about:blank");
        info.view = Some(view);
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentBrowserUpdated { browser: info },
            )
            .await;
    }

    #[tokio::test]
    async fn the_phone_viewport_lasts_only_while_a_person_is_in_control() {
        use AgentBrowserView::{Desktop, Mobile};
        let (manager, mut rx) = manager_with_browser().await;
        let take_mobile = || ControlChange::Take {
            device_id: "phone".to_string(),
            view: Mobile,
        };
        let change = |c| manager.change_agent_browser_control("machine-a", "b1", c);

        // A node that reports no view is never asked to change it.
        change(take_mobile()).await.unwrap();
        change(ControlChange::Release).await.unwrap();
        assert!(sent_views(&mut rx).is_empty());

        report_view(&manager, Desktop).await;
        change(take_mobile()).await.unwrap();
        report_view(&manager, Mobile).await;
        assert_eq!(sent_views(&mut rx), [Mobile]);
        // Switching back and forth keeps control and its start time.
        let since = manager
            .agent_browser_info("machine-a", "b1")
            .await
            .unwrap()
            .controller_since;
        let info = change(ControlChange::Take {
            device_id: "phone".to_string(),
            view: Desktop,
        })
        .await
        .unwrap();
        assert_eq!(info.controller_since, since);
        change(take_mobile()).await.unwrap();
        assert_eq!(sent_views(&mut rx), [Desktop, Mobile]);

        change(ControlChange::Release).await.unwrap();
        assert_eq!(sent_views(&mut rx), [Desktop]);

        change(take_mobile()).await.unwrap();
        manager
            .reclaim_agent_browser_control("machine-a", "b1", "done".to_string(), true)
            .await
            .unwrap();
        assert_eq!(sent_views(&mut rx), [Mobile, Desktop]);

        // A phone viewport reported while the agent drives is put right.
        report_view(&manager, Desktop).await;
        report_view(&manager, Mobile).await;
        assert_eq!(sent_views(&mut rx), [Desktop]);
    }

    #[tokio::test]
    async fn control_take_release_and_last_writer_wins() {
        let (manager, _rx) = manager_with_browser().await;
        let info = manager.agent_browser_info("machine-a", "b1").await.unwrap();
        assert_eq!(info.controller, AgentBrowserController::Agent);

        let a = manager
            .change_agent_browser_control("machine-a", "b1", take("dev-a"))
            .await
            .unwrap();
        assert_eq!(a.controller, AgentBrowserController::Human);
        assert_eq!(a.controller_device_id.as_deref(), Some("dev-a"));
        let since = a.controller_since.unwrap();
        assert!(since > 0);

        // A second device wins; its since is new.
        let b = manager
            .change_agent_browser_control("machine-a", "b1", take("dev-b"))
            .await
            .unwrap();
        assert_eq!(b.controller_device_id.as_deref(), Some("dev-b"));
        // Re-taking by the same device keeps the original since.
        tokio::time::sleep(Duration::from_millis(5)).await;
        let b2 = manager
            .change_agent_browser_control("machine-a", "b1", take("dev-b"))
            .await
            .unwrap();
        assert_eq!(b2.controller_since, b.controller_since);

        // The snapshot carries it.
        let snapshot = manager.snapshot_for_user("user-a").await;
        assert_eq!(
            snapshot.agent_browsers[0].controller_device_id.as_deref(),
            Some("dev-b")
        );

        let handoff = manager
            .change_agent_browser_control(
                "machine-a",
                "b1",
                ControlChange::Handoff {
                    reason: "log in".to_string(),
                },
            )
            .await
            .unwrap();
        assert_eq!(handoff.handoff.as_ref().unwrap().reason, "log in");
        // A handoff does not take control by itself.
        let released = manager
            .change_agent_browser_control("machine-a", "b1", ControlChange::Release)
            .await
            .unwrap();
        assert_eq!(released.controller, AgentBrowserController::Agent);
        assert!(released.controller_device_id.is_none());
        assert!(released.controller_since.is_none());
        assert!(released.handoff.is_none());

        let types = event_types(&manager);
        assert!(
            types
                .iter()
                .filter(|t| *t == "agent_browser_updated")
                .count()
                >= 4,
            "{types:?}"
        );
        assert!(manager
            .change_agent_browser_control("machine-a", "nope", ControlChange::Release)
            .await
            .is_none());
    }

    #[tokio::test]
    async fn node_updates_do_not_clobber_control_fields() {
        let (manager, _rx) = manager_with_browser().await;
        manager
            .change_agent_browser_control("machine-a", "b1", take("dev-a"))
            .await;
        manager
            .change_agent_browser_control(
                "machine-a",
                "b1",
                ControlChange::Handoff {
                    reason: "captcha".to_string(),
                },
            )
            .await;
        // The node reports a new URL without any control fields; a full
        // list after a reconnect behaves the same.
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentBrowserUpdated {
                    browser: browser("b1", "https://example.com/next"),
                },
            )
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingAgentBrowsers {
                    browsers: vec![browser("b1", "https://example.com/again")],
                },
            )
            .await;
        let info = manager.agent_browser_info("machine-a", "b1").await.unwrap();
        assert_eq!(info.url, "https://example.com/again");
        assert_eq!(info.controller, AgentBrowserController::Human);
        assert_eq!(info.controller_device_id.as_deref(), Some("dev-a"));
        assert_eq!(info.handoff.unwrap().reason, "captcha");

        // What the node owns (history, dialog, opener) is taken as reported.
        let mut page = browser("b1", "https://example.com/again");
        page.nav = Some(offdesk_protocol::AgentBrowserNav {
            can_go_back: true,
            can_go_forward: false,
            loading: true,
        });
        page.dialog = Some(offdesk_protocol::AgentBrowserDialog {
            kind: offdesk_protocol::AgentBrowserDialogKind::Alert,
            message: "hi".to_string(),
            default_prompt: String::new(),
        });
        page.opener_browser_id = Some("b0".to_string());
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentBrowserUpdated {
                    browser: page.clone(),
                },
            )
            .await;
        let info = manager.agent_browser_info("machine-a", "b1").await.unwrap();
        assert_eq!(info.nav, page.nav);
        assert_eq!(info.dialog, page.dialog);
        assert_eq!(info.opener_browser_id.as_deref(), Some("b0"));
        assert_eq!(info.controller_device_id.as_deref(), Some("dev-a"));
    }

    fn click_event() -> AgentBrowserInputEvent {
        AgentBrowserInputEvent::Text {
            text: "hi".to_string(),
        }
    }

    #[tokio::test]
    async fn input_is_forwarded_only_from_the_controlling_device() {
        let (manager, mut rx) = manager_with_browser().await;
        // Nobody controls: dropped.
        assert!(
            !manager
                .agent_browser_input("machine-a", "b1", "dev-a", click_event())
                .await
        );
        manager
            .change_agent_browser_control("machine-a", "b1", take("dev-a"))
            .await;
        assert!(
            !manager
                .agent_browser_input("machine-a", "b1", "dev-b", click_event())
                .await
        );
        assert!(
            manager
                .agent_browser_input("machine-a", "b1", "dev-a", click_event())
                .await
        );
        match rx.recv().await {
            Some(HubToMachine::AgentBrowserInput { browser_id, event }) => {
                assert_eq!(browser_id, "b1");
                assert_eq!(event, click_event());
            }
            other => panic!("{other:?}"),
        }
        // Nothing else was queued for dev-b / the refused attempts.
        assert!(rx.try_recv().is_err());
        // Oversized text is refused even from the controller.
        assert!(
            !manager
                .agent_browser_input(
                    "machine-a",
                    "b1",
                    "dev-a",
                    AgentBrowserInputEvent::Text {
                        text: "x".repeat(10_001)
                    }
                )
                .await
        );
        // After release, the former controller is refused too.
        manager
            .change_agent_browser_control("machine-a", "b1", ControlChange::Release)
            .await;
        assert!(
            !manager
                .agent_browser_input("machine-a", "b1", "dev-a", click_event())
                .await
        );
    }

    fn mouse_move(buttons: u32) -> AgentBrowserInputEvent {
        AgentBrowserInputEvent::Mouse {
            action: MouseAction::Move,
            x: 1.0,
            y: 1.0,
            button: Default::default(),
            buttons,
            click_count: 1,
            modifiers: 0,
        }
    }

    async fn reclaim(
        manager: &Arc<MachineManager>,
        force: bool,
    ) -> Option<ReclaimOutcome> {
        manager
            .reclaim_agent_browser_control("machine-a", "b1", "need it back".to_string(), force)
            .await
    }

    fn reclaimed(outcome: Option<ReclaimOutcome>) -> AgentBrowserInfo {
        match outcome {
            Some(ReclaimOutcome::Reclaimed(info)) => info,
            other => panic!("expected reclaimed, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn reclaim_while_the_agent_controls_only_clears_the_handoff() {
        let (manager, _rx) = manager_with_browser().await;
        manager
            .change_agent_browser_control(
                "machine-a",
                "b1",
                ControlChange::Handoff {
                    reason: "log in".to_string(),
                },
            )
            .await;
        let info = reclaimed(reclaim(&manager, false).await);
        assert_eq!(info.controller, AgentBrowserController::Agent);
        assert!(info.handoff.is_none());
        assert!(info.reclaimed.is_none(), "nothing was taken from anyone");
        assert!(reclaim(&manager, false).await.is_some());
        assert!(manager
            .reclaim_agent_browser_control("machine-a", "nope", "x".into(), false)
            .await
            .is_none());
    }

    #[tokio::test]
    async fn reclaim_from_a_person_with_no_input_switches_control() {
        let (manager, _rx) = manager_with_browser().await;
        manager
            .change_agent_browser_control(
                "machine-a",
                "b1",
                ControlChange::Handoff {
                    reason: "log in".to_string(),
                },
            )
            .await;
        manager
            .change_agent_browser_control("machine-a", "b1", take("dev-a"))
            .await;
        let info = reclaimed(reclaim(&manager, false).await);
        assert_eq!(info.controller, AgentBrowserController::Agent);
        assert!(info.controller_device_id.is_none());
        assert!(info.controller_since.is_none());
        assert!(info.handoff.is_none());
        let reclaim_info = info.reclaimed.clone().unwrap();
        assert_eq!(reclaim_info.reason, "need it back");
        assert_eq!(reclaim_info.device_id.as_deref(), Some("dev-a"));
        assert!(reclaim_info.at > 0);
        // Stored and carried over a node re-send.
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingAgentBrowsers {
                    browsers: vec![browser("b1", "https://example.com")],
                },
            )
            .await;
        let stored = manager.agent_browser_info("machine-a", "b1").await.unwrap();
        assert_eq!(stored.reclaimed, info.reclaimed);
        assert!(event_types(&manager)
            .iter()
            .any(|t| t == "agent_browser_updated"));
        // A person taking control clears it.
        let taken = manager
            .change_agent_browser_control("machine-a", "b1", take("dev-b"))
            .await
            .unwrap();
        assert!(taken.reclaimed.is_none());
    }

    #[tokio::test]
    async fn reclaim_is_refused_while_a_person_is_operating_unless_forced() {
        let (manager, _rx) = manager_with_browser().await;
        manager
            .change_agent_browser_control("machine-a", "b1", take("dev-a"))
            .await;
        assert!(
            manager
                .agent_browser_input("machine-a", "b1", "dev-a", click_event())
                .await
        );
        let before = manager.agent_browser_info("machine-a", "b1").await.unwrap();
        match reclaim(&manager, false).await {
            Some(ReclaimOutcome::UserActive { retry_after_ms }) => {
                assert!(retry_after_ms > 0 && retry_after_ms <= 30_001, "{retry_after_ms}");
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(
            manager.agent_browser_info("machine-a", "b1").await.unwrap(),
            before,
            "a refusal changes nothing"
        );
        let info = reclaimed(reclaim(&manager, true).await);
        assert_eq!(info.controller, AgentBrowserController::Agent);
        assert_eq!(info.reclaimed.unwrap().device_id.as_deref(), Some("dev-a"));
        assert!(
            manager.agent_browser_activity.lock().unwrap().is_empty(),
            "activity is forgotten when control changes hands"
        );
    }

    #[tokio::test]
    async fn reclaim_succeeds_once_the_idle_window_has_passed() {
        let manager = Arc::new(
            MachineManager::new(test_db()).with_reclaim_idle(Duration::from_millis(80)),
        );
        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentBrowserCreated {
                    browser: browser("b1", "about:blank"),
                },
            )
            .await;
        manager
            .change_agent_browser_control("machine-a", "b1", take("dev-a"))
            .await;
        manager
            .agent_browser_input("machine-a", "b1", "dev-a", click_event())
            .await;
        assert!(matches!(
            reclaim(&manager, false).await,
            Some(ReclaimOutcome::UserActive { .. })
        ));
        tokio::time::sleep(Duration::from_millis(120)).await;
        reclaimed(reclaim(&manager, false).await);
    }

    #[tokio::test]
    async fn hovering_and_foreign_input_do_not_count_as_activity() {
        let (manager, _rx) = manager_with_browser().await;
        manager
            .change_agent_browser_control("machine-a", "b1", take("dev-a"))
            .await;
        // Resting or hovering: forwarded, but not operating.
        assert!(
            manager
                .agent_browser_input("machine-a", "b1", "dev-a", mouse_move(0))
                .await
        );
        // Another device's input is dropped and does not count.
        assert!(
            !manager
                .agent_browser_input("machine-a", "b1", "dev-b", click_event())
                .await
        );
        assert!(manager.agent_browser_activity.lock().unwrap().is_empty());
        // Dragging (a button held) does count.
        assert!(
            manager
                .agent_browser_input("machine-a", "b1", "dev-a", mouse_move(1))
                .await
        );
        assert!(matches!(
            reclaim(&manager, false).await,
            Some(ReclaimOutcome::UserActive { .. })
        ));
    }

    #[tokio::test]
    async fn activity_is_forgotten_when_control_changes_or_the_browser_goes() {
        let (manager, _rx) = manager_with_browser().await;
        let activity = |m: &MachineManager| m.agent_browser_activity.lock().unwrap().len();
        manager
            .change_agent_browser_control("machine-a", "b1", take("dev-a"))
            .await;
        manager
            .agent_browser_input("machine-a", "b1", "dev-a", click_event())
            .await;
        assert_eq!(activity(&manager), 1);
        // The same device taking again keeps it; another device resets it.
        manager
            .change_agent_browser_control("machine-a", "b1", take("dev-a"))
            .await;
        assert_eq!(activity(&manager), 1);
        manager
            .change_agent_browser_control("machine-a", "b1", take("dev-b"))
            .await;
        assert_eq!(activity(&manager), 0);
        manager
            .agent_browser_input("machine-a", "b1", "dev-b", click_event())
            .await;
        manager
            .change_agent_browser_control("machine-a", "b1", ControlChange::Release)
            .await;
        assert_eq!(activity(&manager), 0);
        manager
            .change_agent_browser_control("machine-a", "b1", take("dev-b"))
            .await;
        manager
            .agent_browser_input("machine-a", "b1", "dev-b", click_event())
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentBrowserDestroyed {
                    browser_id: "b1".to_string(),
                },
            )
            .await;
        assert_eq!(activity(&manager), 0);
    }

    #[tokio::test]
    async fn control_long_poll_wakes_on_release_and_times_out() {
        let (manager, _rx) = manager_with_browser().await;
        manager
            .change_agent_browser_control("machine-a", "b1", take("dev-a"))
            .await;

        // Times out while a person still controls it.
        let started = std::time::Instant::now();
        let (info, ready) = manager
            .wait_agent_browser_control(
                "machine-a",
                "b1",
                ControlWait::Agent,
                Duration::from_millis(80),
            )
            .await
            .unwrap();
        assert!(!ready);
        assert_eq!(info.controller, AgentBrowserController::Human);
        assert!(started.elapsed() >= Duration::from_millis(70));

        // Wakes promptly on release.
        let waiter = {
            let manager = manager.clone();
            tokio::spawn(async move {
                manager
                    .wait_agent_browser_control(
                        "machine-a",
                        "b1",
                        ControlWait::Agent,
                        Duration::from_secs(30),
                    )
                    .await
            })
        };
        tokio::time::sleep(Duration::from_millis(30)).await;
        let released_at = std::time::Instant::now();
        manager
            .change_agent_browser_control("machine-a", "b1", ControlChange::Release)
            .await;
        let (info, ready) = waiter.await.unwrap().unwrap();
        assert!(ready);
        assert_eq!(info.controller, AgentBrowserController::Agent);
        assert!(released_at.elapsed() < Duration::from_secs(1));

        // Already satisfied: returns at once.
        let (_, ready) = manager
            .wait_agent_browser_control(
                "machine-a",
                "b1",
                ControlWait::Agent,
                Duration::from_secs(30),
            )
            .await
            .unwrap();
        assert!(ready);
        assert!(manager
            .wait_agent_browser_control(
                "machine-a",
                "gone",
                ControlWait::Agent,
                Duration::from_millis(10)
            )
            .await
            .is_none());
    }

    #[tokio::test]
    async fn handoff_resolves_only_after_a_person_hands_control_back() {
        let (manager, _rx) = manager_with_browser().await;
        manager
            .change_agent_browser_control(
                "machine-a",
                "b1",
                ControlChange::Handoff {
                    reason: "log in".to_string(),
                },
            )
            .await;
        let wait = |timeout_ms| {
            let manager = manager.clone();
            async move {
                manager
                    .wait_agent_browser_control(
                        "machine-a",
                        "b1",
                        ControlWait::Resolved,
                        Duration::from_millis(timeout_ms),
                    )
                    .await
                    .unwrap()
            }
        };
        // The agent controls it, but the handoff is still open.
        assert!(!wait(40).await.1);
        // A person takes control: still open.
        manager
            .change_agent_browser_control("machine-a", "b1", take("dev-a"))
            .await;
        assert!(!wait(40).await.1);
        let pending = tokio::spawn(wait(30_000));
        tokio::time::sleep(Duration::from_millis(20)).await;
        manager
            .change_agent_browser_control("machine-a", "b1", ControlChange::Release)
            .await;
        let (info, ready) = pending.await.unwrap();
        assert!(ready);
        assert!(info.handoff.is_none());
    }

    #[tokio::test]
    async fn pending_agent_browser_requests_fail_when_the_machine_disconnects() {
        let manager = Arc::new(MachineManager::new(test_db()));
        let (conn_id, mut rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        let waiting = {
            let manager = manager.clone();
            tokio::spawn(async move {
                manager
                    .agent_browser(
                        "machine-a",
                        offdesk_protocol::AgentBrowserCommand::List,
                        Duration::from_secs(60),
                    )
                    .await
            })
        };
        // The request reached the node; it never answers.
        assert!(matches!(
            rx.recv().await,
            Some(HubToMachine::AgentBrowser { .. })
        ));
        let started = std::time::Instant::now();
        manager.unregister_machine("machine-a", &conn_id).await;
        let result = tokio::time::timeout(Duration::from_secs(5), waiting)
            .await
            .expect("request still pending")
            .unwrap();
        assert!(matches!(result, Err(AgentBrowserError::Offline(_))), "{result:?}");
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(manager.agent_browser_requests.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn viewer_frames_are_paced_and_the_last_drop_stops_the_node() {
        let manager = Arc::new(MachineManager::new(test_db()));
        let (_conn_id, mut node_rx) = manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        let jpeg = |n: u8| bytes::Bytes::from(vec![0xFF, 0xD8, n]);
        let meta = || bytes::Bytes::from_static(b"{}");

        let (viewer, mut frames) = manager
            .attach_agent_browser_viewer("machine-a", "b1", Params::default(), None)
            .await;
        assert!(matches!(
            node_rx.recv().await,
            Some(HubToMachine::AgentBrowserScreencastStart {
                max_width: 1280,
                max_height: 800,
                quality: 60,
                ..
            })
        ));
        manager.agent_browser_frame("machine-a", "b1", meta(), jpeg(1)).await;
        manager.agent_browser_frame("machine-a", "b1", meta(), jpeg(2)).await;
        let first = frames.recv().await.unwrap();
        assert!(matches!(first, ViewerMsg::Frame(f) if f.jpeg[2] == 1));
        assert!(frames.try_recv().is_err(), "frame 2 sent before the ack");
        assert!(node_rx.try_recv().is_err(), "node acked before any viewer");

        viewer.ack().await;
        assert!(matches!(
            node_rx.recv().await,
            Some(HubToMachine::AgentBrowserFrameAck { .. })
        ));
        assert!(matches!(frames.recv().await.unwrap(), ViewerMsg::Frame(f) if f.jpeg[2] == 2));

        drop(viewer);
        assert!(matches!(
            tokio::time::timeout(Duration::from_secs(2), node_rx.recv()).await,
            Ok(Some(HubToMachine::AgentBrowserScreencastStop { .. }))
        ));
    }

    #[tokio::test]
    async fn offline_machine_name_only_for_the_owner() {
        let manager = MachineManager::new(test_db());
        {
            let conn = manager.db.get().unwrap();
            crate::db::users::create_user(&conn, "user-a", "test", "user-a", "User A", None, "user")
                .unwrap();
            crate::db::machines::create_machine(&conn, "m1", "user-a", "My Box", "hash").unwrap();
        }
        assert_eq!(
            manager.offline_machine_name("user-a", "m1").as_deref(),
            Some("My Box")
        );
        assert_eq!(manager.offline_machine_name("user-b", "m1"), None);
        assert_eq!(manager.offline_machine_name("user-a", "nope"), None);
    }

    async fn grace_manager(grace: Duration) -> Arc<MachineManager> {
        let manager = Arc::new(MachineManager::new(test_db()).with_control_grace(grace));
        manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentBrowserCreated {
                    browser: browser("b1", "about:blank"),
                },
            )
            .await;
        manager
    }

    async fn grace_controller(manager: &MachineManager) -> AgentBrowserController {
        manager
            .agent_browser_info("machine-a", "b1")
            .await
            .unwrap()
            .controller
    }

    fn grace_take(device: &str) -> ControlChange {
        ControlChange::Take {
            device_id: device.to_string(),
            view: AgentBrowserView::Desktop,
        }
    }

    #[tokio::test]
    async fn control_is_released_after_the_controller_has_no_viewer_for_the_grace_period() {
        let grace = Duration::from_millis(150);
        let manager = grace_manager(grace).await;
        // Taken with no viewer socket at all, and a pending handoff.
        manager
            .change_agent_browser_control(
                "machine-a",
                "b1",
                ControlChange::Handoff {
                    reason: "log in".to_string(),
                },
            )
            .await;
        manager
            .change_agent_browser_control("machine-a", "b1", grace_take("dev-a"))
            .await;
        assert_eq!(
            grace_controller(&manager).await,
            AgentBrowserController::Human
        );
        tokio::time::sleep(grace * 3).await;
        let info = manager.agent_browser_info("machine-a", "b1").await.unwrap();
        assert_eq!(info.controller, AgentBrowserController::Agent);
        assert!(info.controller_device_id.is_none());
        assert!(info.handoff.is_none(), "behaves like release");
        assert!(event_types(&manager)
            .iter()
            .any(|t| t == "agent_browser_updated"));
    }

    #[tokio::test]
    async fn reconnecting_within_the_grace_period_keeps_control() {
        let grace = Duration::from_millis(300);
        let manager = grace_manager(grace).await;
        let (viewer, _rx) = manager
            .attach_agent_browser_viewer("machine-a", "b1", Params::default(), Some("dev-a"))
            .await;
        manager
            .change_agent_browser_control("machine-a", "b1", grace_take("dev-a"))
            .await;
        // Socket drops: the clock starts. Another device watching does not help.
        let (_other, _other_rx) = manager
            .attach_agent_browser_viewer("machine-a", "b1", Params::default(), Some("dev-b"))
            .await;
        drop(viewer);
        tokio::time::sleep(grace / 3).await;
        let (viewer, _rx) = manager
            .attach_agent_browser_viewer("machine-a", "b1", Params::default(), Some("dev-a"))
            .await;
        tokio::time::sleep(grace * 2).await;
        assert_eq!(
            grace_controller(&manager).await,
            AgentBrowserController::Human
        );

        // Dropping the viewer for good releases after the grace period.
        drop(viewer);
        tokio::time::sleep(grace * 2).await;
        assert_eq!(
            grace_controller(&manager).await,
            AgentBrowserController::Agent
        );
    }

    #[tokio::test]
    async fn a_takeover_by_another_device_is_not_released_by_the_old_timer() {
        let grace = Duration::from_millis(300);
        let manager = grace_manager(grace).await;
        manager
            .change_agent_browser_control("machine-a", "b1", grace_take("dev-a"))
            .await;
        tokio::time::sleep(grace / 2).await;
        let (_viewer, _rx) = manager
            .attach_agent_browser_viewer("machine-a", "b1", Params::default(), Some("dev-b"))
            .await;
        manager
            .change_agent_browser_control("machine-a", "b1", grace_take("dev-b"))
            .await;
        tokio::time::sleep(grace * 2).await;
        // dev-b has a live viewer, so dev-a's old timer must not release it.
        let info = manager.agent_browser_info("machine-a", "b1").await.unwrap();
        assert_eq!(info.controller, AgentBrowserController::Human);
        assert_eq!(info.controller_device_id.as_deref(), Some("dev-b"));
    }

    #[tokio::test]
    async fn existing_terminals_preserves_live_size_for_legacy_nodes_on_reconnect() {
        let manager = MachineManager::new(test_db());

        // Legacy node (without LIVE_TERMINAL_SIZES_CAPABILITY) registers and reports 219x61.
        let legacy = machine("machine-legacy");
        let (conn_id_1, _rx1) = manager
            .register_machine_with_capabilities(
                legacy.clone(),
                Some("user-a".to_string()),
                Vec::new(),
            )
            .await;
        let mut t = terminal("machine-legacy", "term-1");
        t.cols = 219;
        t.rows = 61;
        manager
            .handle_machine_message(
                "machine-legacy",
                MachineToHub::ExistingTerminals {
                    terminals: vec![t.clone()],
                },
            )
            .await;

        // Terminal gets resized to 67x39 during the session.
        manager
            .handle_machine_message(
                "machine-legacy",
                MachineToHub::TerminalResized {
                    terminal_id: "term-1".to_string(),
                    cols: 67,
                    rows: 39,
                },
            )
            .await;
        assert_eq!(
            manager.terminal_dimensions("machine-legacy", "term-1").await,
            Some((67, 39))
        );

        // Node disconnects and reconnects, reporting stale 219x61.
        manager.unregister_machine("machine-legacy", &conn_id_1).await;
        let (conn_id_2, _rx2) = manager
            .register_machine_with_capabilities(
                legacy,
                Some("user-a".to_string()),
                Vec::new(),
            )
            .await;
        manager
            .handle_machine_message(
                "machine-legacy",
                MachineToHub::ExistingTerminals {
                    terminals: vec![t.clone()],
                },
            )
            .await;
        assert_eq!(
            manager.terminal_dimensions("machine-legacy", "term-1").await,
            Some((67, 39)),
            "legacy node reconnect must not overwrite hub live dimensions with stale startup size"
        );

        // Modern node (with LIVE_TERMINAL_SIZES_CAPABILITY) is authoritative on reconnect.
        let modern = machine("machine-legacy");
        manager.unregister_machine("machine-legacy", &conn_id_2).await;
        let (_conn_id_3, _rx3) = manager
            .register_machine_with_capabilities(
                modern,
                Some("user-a".to_string()),
                vec![offdesk_protocol::LIVE_TERMINAL_SIZES_CAPABILITY.to_string()],
            )
            .await;
        let mut t_live = t;
        t_live.cols = 137;
        t_live.rows = 39;
        manager
            .handle_machine_message(
                "machine-legacy",
                MachineToHub::ExistingTerminals {
                    terminals: vec![t_live],
                },
            )
            .await;
        assert_eq!(
            manager.terminal_dimensions("machine-legacy", "term-1").await,
            Some((137, 39))
        );
    }

    #[tokio::test]
    async fn keepalive_node_reconnect_preserves_working_agent_session_and_replays_events() {
        let mut manager = MachineManager::new(test_db());
        manager.set_agent_session_disconnect_grace_for_test(Duration::from_millis(80));
        let mut live_rx = manager.subscribe_agent_session_events();

        let (conn_1, _rx1) = manager
            .register_machine_with_capabilities(
                machine("m-keepalive"),
                Some("user-a".to_string()),
                vec![offdesk_protocol::AGENT_SESSION_KEEPALIVE_CAPABILITY.to_string()],
            )
            .await;

        {
            let conn = manager.db.get().unwrap();
            crate::db::users::create_user(
                &conn,
                "user-a",
                "test",
                "user-a",
                "User A",
                None,
                "admin",
            )
            .unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "m-keepalive",
                "user-a",
                "Machine Keepalive",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                "sess-keep",
                "user-a",
                "m-keepalive",
                offdesk_protocol::AgentKind::Antigravity,
                "/work",
                "Shaw",
                offdesk_protocol::AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::agent_sessions::insert_event(
                &conn,
                "sess-keep",
                1,
                r#"{"type":"user_message","text":"这个客户是什么情况"}"#,
            )
            .unwrap();
            crate::db::agent_sessions::bump_last_event_seq(&conn, "sess-keep", 1).unwrap();
        }

        // Simulate 2s Hub blue-green / WS drop and fast reconnect within grace window.
        assert!(manager.unregister_machine("m-keepalive", &conn_1).await);
        {
            let conn = manager.db.get().unwrap();
            assert_eq!(
                crate::db::agent_sessions::find_session(&conn, "sess-keep")
                    .unwrap()
                    .unwrap()
                    .status,
                "working",
                "keepalive machine disconnect must not immediately mark working session disconnected"
            );
        }

        let (conn_2, _rx2) = manager
            .register_machine_with_capabilities(
                machine("m-keepalive"),
                Some("user-a".to_string()),
                vec![offdesk_protocol::AGENT_SESSION_KEEPALIVE_CAPABILITY.to_string()],
            )
            .await;

        // Replay buffered reply + turn_ended + Idle, then ExistingAgentSessions.
        manager
            .handle_machine_message(
                "m-keepalive",
                MachineToHub::AgentSessionEvent {
                    session_id: "sess-keep".to_string(),
                    seq: 2,
                    event: offdesk_protocol::AgentEvent::AgentMessageChunk {
                        text: "Shaw 的完整总结".to_string(),
                    },
                },
            )
            .await;
        manager
            .handle_machine_message(
                "m-keepalive",
                MachineToHub::AgentSessionEvent {
                    session_id: "sess-keep".to_string(),
                    seq: 3,
                    event: offdesk_protocol::AgentEvent::TurnEnded {
                        stop_reason: "end_turn".to_string(),
                    },
                },
            )
            .await;
        manager
            .handle_machine_message(
                "m-keepalive",
                MachineToHub::AgentSessionUpdate {
                    session_id: "sess-keep".to_string(),
                    status: Some(offdesk_protocol::AgentSessionStatus::Idle),
                    title: None,
                    acp_session_id: Some("acp-shaw".to_string()),
                    available_models: None,
                    current_model_id: None,
                },
            )
            .await;
        manager
            .handle_machine_message(
                "m-keepalive",
                MachineToHub::ExistingAgentSessions {
                    sessions: vec![offdesk_protocol::LiveAgentSessionSummary {
                        session_id: "sess-keep".to_string(),
                        status: offdesk_protocol::AgentSessionStatus::Idle,
                        acp_session_id: Some("acp-shaw".to_string()),
                        last_seq: 3,
                    }],
                },
            )
            .await;

        // Wait past the original grace window to confirm the timer was cancelled.
        tokio::time::sleep(Duration::from_millis(120)).await;
        {
            let conn = manager.db.get().unwrap();
            let row = crate::db::agent_sessions::find_session(&conn, "sess-keep")
                .unwrap()
                .unwrap();
            assert_eq!(row.status, "idle");
            assert_eq!(row.last_event_seq, 3);
            let evs = crate::db::agent_sessions::events_page(&conn, "sess-keep", 0, 10).unwrap();
            assert_eq!(evs.len(), 3);
            assert!(evs[1].1.contains("Shaw 的完整总结"));
        }

        // Now verify mid-turn crash (AgentSessionExited while working) emits an explicit error event.
        {
            let conn = manager.db.get().unwrap();
            crate::db::agent_sessions::set_status(
                &conn,
                "sess-keep",
                offdesk_protocol::AgentSessionStatus::Working,
            )
            .unwrap();
            crate::db::agent_sessions::insert_event(
                &conn,
                "sess-keep",
                4,
                r#"{"type":"user_message","text":"第二轮"}"#,
            )
            .unwrap();
            crate::db::agent_sessions::bump_last_event_seq(&conn, "sess-keep", 4).unwrap();
        }
        manager
            .handle_machine_message(
                "m-keepalive",
                MachineToHub::AgentSessionExited {
                    session_id: "sess-keep".to_string(),
                    reason: "process crashed".to_string(),
                },
            )
            .await;
        {
            let conn = manager.db.get().unwrap();
            let row = crate::db::agent_sessions::find_session(&conn, "sess-keep")
                .unwrap()
                .unwrap();
            assert_eq!(row.status, "disconnected");
            assert_eq!(row.last_event_seq, 5);
            let evs = crate::db::agent_sessions::events_page(&conn, "sess-keep", 3, 10).unwrap();
            assert_eq!(evs.len(), 2);
            assert!(evs[1].1.contains(r#""type":"error""#));
            assert!(evs[1].1.contains("process crashed"));
        }

        // Confirm SSE subscriber received the error event and disconnected status.
        let mut saw_error_event = false;
        let mut saw_disconnected = false;
        while let Ok(ev) = live_rx.try_recv() {
            match ev {
                AgentSessionLiveEvent::Event { seq: 5, event, .. }
                    if event["type"] == "error" =>
                {
                    saw_error_event = true;
                }
                AgentSessionLiveEvent::Status {
                    status: offdesk_protocol::AgentSessionStatus::Disconnected,
                    ..
                } => {
                    saw_disconnected = true;
                }
                _ => {}
            }
        }
        assert!(saw_error_event, "SSE must receive interrupted turn error event");
        assert!(saw_disconnected, "SSE must receive Disconnected status");

        // Finally verify grace timeout marks working session disconnected + emits error if node never returns.
        {
            let conn = manager.db.get().unwrap();
            crate::db::agent_sessions::set_status(
                &conn,
                "sess-keep",
                offdesk_protocol::AgentSessionStatus::Working,
            )
            .unwrap();
            crate::db::agent_sessions::insert_event(
                &conn,
                "sess-keep",
                6,
                r#"{"type":"user_message","text":"第三轮"}"#,
            )
            .unwrap();
            crate::db::agent_sessions::bump_last_event_seq(&conn, "sess-keep", 6).unwrap();
        }
        assert!(manager.unregister_machine("m-keepalive", &conn_2).await);
        tokio::time::sleep(Duration::from_millis(130)).await;
        {
            let conn = manager.db.get().unwrap();
            let row = crate::db::agent_sessions::find_session(&conn, "sess-keep")
                .unwrap()
                .unwrap();
            assert_eq!(row.status, "disconnected");
            assert_eq!(row.last_event_seq, 7);
            let evs = crate::db::agent_sessions::events_page(&conn, "sess-keep", 5, 10).unwrap();
            assert_eq!(evs.len(), 2);
            assert!(evs[1].1.contains(r#""type":"error""#));
        }
    }

    #[tokio::test]
    async fn overlapping_hub_user_messages_never_drop_machine_agent_replies() {
        let db = test_db();
        let manager = MachineManager::new(db.clone());
        {
            let conn = db.get().unwrap();
            crate::db::users::create_user(&conn, "u-seq", "test", "u-seq", "Seq", None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "m-seq",
                "u-seq",
                "Mac",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                "sess-seq",
                "u-seq",
                "m-seq",
                offdesk_protocol::AgentKind::Antigravity,
                "/tmp",
                "Seq Test",
                offdesk_protocol::AgentSessionStatus::Idle,
                true,
                None,
                None,
            )
            .unwrap();
        }

        // Hub pre-persists TWO overlapping prompts before the machine finishes turn 1.
        manager.persist_and_broadcast_user_message("u-seq", "sess-seq", "P1");
        manager.persist_and_broadcast_user_message("u-seq", "sess-seq", "P2");

        // Machine starts at seq=0 and streams Turn 1 then Turn 2 (echoing UserMessage).
        for (seq, event) in [
            (1, offdesk_protocol::AgentEvent::UserMessage { text: "P1".into() }),
            (2, offdesk_protocol::AgentEvent::AgentMessageChunk { text: "REPLY_1".into() }),
            (3, offdesk_protocol::AgentEvent::TurnEnded { stop_reason: "end_turn".into() }),
            (4, offdesk_protocol::AgentEvent::UserMessage { text: "P2".into() }),
            (5, offdesk_protocol::AgentEvent::AgentMessageChunk { text: "REPLY_2".into() }),
            (6, offdesk_protocol::AgentEvent::TurnEnded { stop_reason: "end_turn".into() }),
            // Simulate a reconnect replay of seq=5: must be deduplicated cleanly.
            (5, offdesk_protocol::AgentEvent::AgentMessageChunk { text: "REPLY_2".into() }),
        ] {
            manager
                .handle_machine_message(
                    "m-seq",
                    MachineToHub::AgentSessionEvent {
                        session_id: "sess-seq".to_string(),
                        seq,
                        event,
                    },
                )
                .await;
        }

        let conn = db.get().unwrap();
        let evs = crate::db::agent_sessions::events_page(&conn, "sess-seq", 0, 20).unwrap();
        let types_and_text: Vec<String> = evs
            .iter()
            .map(|(_, raw)| {
                let v: serde_json::Value = serde_json::from_str(raw).unwrap();
                format!(
                    "{}:{}",
                    v["type"].as_str().unwrap_or(""),
                    v["text"].as_str().unwrap_or("")
                )
            })
            .collect();
        assert_eq!(
            types_and_text,
            vec![
                "user_message:P1",
                "user_message:P2",
                "agent_message_chunk:REPLY_1",
                "turn_ended:",
                "agent_message_chunk:REPLY_2",
                "turn_ended:",
            ],
            "overlapping prompts must preserve every assistant reply with zero duplicates"
        );
    }

    #[tokio::test]
    async fn startup_sweep_arms_disconnect_grace_only_for_offline_machines_with_live_sessions() {
        let db = test_db();
        let mut manager = MachineManager::new(db.clone());
        manager.set_agent_session_disconnect_grace_for_test(Duration::from_millis(60));

        {
            let conn = db.get().unwrap();
            crate::db::users::create_user(&conn, "u-sw", "test", "u-sw", "Sweep", None, "admin")
                .unwrap();
            for mid in ["m-offline", "m-online", "m-dead"] {
                crate::db::machines::ensure_machine_for_user(
                    &conn,
                    mid,
                    "u-sw",
                    mid,
                    Some("linux"),
                    Some("/tmp"),
                )
                .unwrap();
            }
            crate::db::agent_sessions::insert_session(
                &conn,
                "s-offline",
                "u-sw",
                "m-offline",
                offdesk_protocol::AgentKind::Claude,
                "/work",
                "Offline",
                offdesk_protocol::AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                "s-online",
                "u-sw",
                "m-online",
                offdesk_protocol::AgentKind::Claude,
                "/work",
                "Online",
                offdesk_protocol::AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                "s-dead",
                "u-sw",
                "m-dead",
                offdesk_protocol::AgentKind::Claude,
                "/work",
                "Dead",
                offdesk_protocol::AgentSessionStatus::Disconnected,
                true,
                None,
                None,
            )
            .unwrap();
        }

        let (_conn_online, _rx_online) = manager
            .register_machine_with_capabilities(
                machine("m-online"),
                Some("u-sw".to_string()),
                vec![offdesk_protocol::AGENT_SESSION_KEEPALIVE_CAPABILITY.to_string()],
            )
            .await;

        manager.arm_startup_disconnect_grace().await;
        tokio::time::sleep(Duration::from_millis(120)).await;

        let conn = db.get().unwrap();
        assert_eq!(
            crate::db::agent_sessions::find_session(&conn, "s-offline")
                .unwrap()
                .unwrap()
                .status,
            "disconnected",
            "offline machine's working session must be swept after grace"
        );
        let offline_evs = crate::db::agent_sessions::events_page(&conn, "s-offline", 0, 10).unwrap();
        assert_eq!(offline_evs.len(), 1);
        assert!(offline_evs[0].1.contains(r#""type":"error""#));

        assert_eq!(
            crate::db::agent_sessions::find_session(&conn, "s-online")
                .unwrap()
                .unwrap()
                .status,
            "working",
            "already-connected machine must not be swept"
        );
        assert_eq!(
            crate::db::agent_sessions::events_page(&conn, "s-dead", 0, 10)
                .unwrap()
                .len(),
            0
        );
    }

    #[tokio::test]
    async fn disconnect_grace_timer_monotonic_token_fences_stale_ticks() {
        let db = test_db();
        let mut manager = MachineManager::new(db.clone());
        manager.set_agent_session_disconnect_grace_for_test(Duration::from_millis(120));

        let (conn_1, _rx1) = manager
            .register_machine_with_capabilities(
                machine("m-tok"),
                Some("u-tok".to_string()),
                vec![offdesk_protocol::AGENT_SESSION_KEEPALIVE_CAPABILITY.to_string()],
            )
            .await;
        {
            let conn = db.get().unwrap();
            crate::db::users::create_user(&conn, "u-tok", "test", "u-tok", "Tok", None, "admin")
                .unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "m-tok",
                "u-tok",
                "Tok",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                "s-tok",
                "u-tok",
                "m-tok",
                offdesk_protocol::AgentKind::Claude,
                "/work",
                "Tok",
                offdesk_protocol::AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
        }

        // First disconnect arms token #1 (expires at ~120ms).
        assert!(manager.unregister_machine("m-tok", &conn_1).await);
        tokio::time::sleep(Duration::from_millis(50)).await;

        // Machine reconnects and disconnects again, arming token #2 (expires at ~170ms).
        let (conn_2, _rx2) = manager
            .register_machine_with_capabilities(
                machine("m-tok"),
                Some("u-tok".to_string()),
                vec![offdesk_protocol::AGENT_SESSION_KEEPALIVE_CAPABILITY.to_string()],
            )
            .await;
        assert!(manager.unregister_machine("m-tok", &conn_2).await);

        // At ~135ms (past token #1's deadline, before token #2's deadline), session is still working.
        tokio::time::sleep(Duration::from_millis(85)).await;
        {
            let conn = db.get().unwrap();
            assert_eq!(
                crate::db::agent_sessions::find_session(&conn, "s-tok")
                    .unwrap()
                    .unwrap()
                    .status,
                "working"
            );
        }

        // Reconnect before token #2 expires; session remains working even after token #2's original deadline.
        let (_conn_3, _rx3) = manager
            .register_machine_with_capabilities(
                machine("m-tok"),
                Some("u-tok".to_string()),
                vec![offdesk_protocol::AGENT_SESSION_KEEPALIVE_CAPABILITY.to_string()],
            )
            .await;
        tokio::time::sleep(Duration::from_millis(120)).await;
        let conn = db.get().unwrap();
        assert_eq!(
            crate::db::agent_sessions::find_session(&conn, "s-tok")
                .unwrap()
                .unwrap()
                .status,
            "working"
        );
    }

    #[tokio::test]
    async fn existing_agent_sessions_fences_concurrent_start_and_wakes_idle_queue() {
        let db = test_db();
        let manager = MachineManager::new(db.clone());
        {
            let conn = db.get().unwrap();
            crate::db::users::create_user(&conn, "u-fn", "test", "u-fn", "Fence", None, "admin")
                .unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "m-fence",
                "u-fn",
                "Fence",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            // Pre-existing dead session (updated well before reconnect).
            crate::db::agent_sessions::insert_session(
                &conn,
                "s-old-dead",
                "u-fn",
                "m-fence",
                offdesk_protocol::AgentKind::Claude,
                "/work",
                "OldDead",
                offdesk_protocol::AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
            conn.execute(
                "UPDATE agent_sessions SET created_at = 1000, updated_at = 1000 WHERE id = 's-old-dead'",
                [],
            )
            .unwrap();

            // Session that will be reported Idle by ExistingAgentSessions with a queued prompt.
            crate::db::agent_sessions::insert_session(
                &conn,
                "s-idle-q",
                "u-fn",
                "m-fence",
                offdesk_protocol::AgentKind::Claude,
                "/work",
                "IdleQ",
                offdesk_protocol::AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::prompt_queue::enqueue(
                &conn,
                "u-fn",
                "m-fence",
                "s-idle-q",
                "queued follow-up after reconnect",
            )
            .unwrap();
        }

        let (_conn_id, mut cmd_rx) = manager
            .register_machine_with_capabilities(
                machine("m-fence"),
                Some("u-fn".to_string()),
                vec![offdesk_protocol::AGENT_SESSION_KEEPALIVE_CAPABILITY.to_string()],
            )
            .await;

        // Concurrent AgentSessionStart launched AFTER connection opened.
        {
            let conn = db.get().unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                "s-new-start",
                "u-fn",
                "m-fence",
                offdesk_protocol::AgentKind::Claude,
                "/work",
                "NewStart",
                offdesk_protocol::AgentSessionStatus::Starting,
                true,
                None,
                None,
            )
            .unwrap();
        }
        manager
            .send_to_machine(
                "m-fence",
                HubToMachine::AgentSessionStart {
                    session_id: "s-new-start".to_string(),
                    agent_kind: offdesk_protocol::AgentKind::Claude,
                    cwd: "/work".to_string(),
                    auto_run: true,
                    resume_acp_session_id: None,
                    model_id: None,
                    initial_seq: None,
                    env_vars: HashMap::new(),
                    system_prompt_extra: None,
                    sandbox: None,
                },
            )
            .await
            .unwrap();
        let _ = cmd_rx.try_recv().expect("AgentSessionStart delivered");

        // Delayed ExistingAgentSessions snapshot only knows about s-idle-q.
        manager
            .handle_machine_message(
                "m-fence",
                MachineToHub::ExistingAgentSessions {
                    sessions: vec![offdesk_protocol::LiveAgentSessionSummary {
                        session_id: "s-idle-q".to_string(),
                        status: offdesk_protocol::AgentSessionStatus::Idle,
                        acp_session_id: Some("acp-idle".to_string()),
                        last_seq: 1,
                    }],
                },
            )
            .await;

        {
            let conn = db.get().unwrap();
            assert_eq!(
                crate::db::agent_sessions::find_session(&conn, "s-old-dead")
                    .unwrap()
                    .unwrap()
                    .status,
                "disconnected",
                "pre-existing absent session must be marked disconnected"
            );
            assert_eq!(
                crate::db::agent_sessions::find_session(&conn, "s-new-start")
                    .unwrap()
                    .unwrap()
                    .status,
                "starting",
                "concurrently started session must be fenced from delayed ExistingAgentSessions"
            );
        }

        // Queued prompt on s-idle-q must be drained immediately upon Idle reconciliation.
        match cmd_rx
            .try_recv()
            .expect("queued prompt dispatched on Idle reconciliation")
        {
            HubToMachine::AgentSessionPrompt {
                session_id, text, ..
            } => {
                assert_eq!(session_id, "s-idle-q");
                assert_eq!(text, "queued follow-up after reconnect");
            }
            other => panic!("expected AgentSessionPrompt, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn inbound_agent_session_frames_verify_machine_ownership() {
        let db = test_db();
        let manager = MachineManager::new(db.clone());
        {
            let conn = db.get().unwrap();
            crate::db::users::create_user(&conn, "u-own", "test", "u-own", "Own", None, "admin")
                .unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "m-owner",
                "u-own",
                "Owner",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                "s-owned",
                "u-own",
                "m-owner",
                offdesk_protocol::AgentKind::Claude,
                "/work",
                "Owned",
                offdesk_protocol::AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
        }

        // Spoofed/stale frames from a different machine must all be ignored.
        manager
            .handle_machine_message(
                "m-spoof",
                MachineToHub::AgentSessionUpdate {
                    session_id: "s-owned".to_string(),
                    status: Some(offdesk_protocol::AgentSessionStatus::Idle),
                    title: Some("Hijacked".to_string()),
                    acp_session_id: Some("acp-bad".to_string()),
                    available_models: None,
                    current_model_id: None,
                },
            )
            .await;
        manager
            .handle_machine_message(
                "m-spoof",
                MachineToHub::AgentSessionEvent {
                    session_id: "s-owned".to_string(),
                    seq: 1,
                    event: offdesk_protocol::AgentEvent::AgentMessageChunk {
                        text: "spoofed".to_string(),
                    },
                },
            )
            .await;
        manager
            .handle_machine_message(
                "m-spoof",
                MachineToHub::AgentSessionExited {
                    session_id: "s-owned".to_string(),
                    reason: "spoofed exit".to_string(),
                },
            )
            .await;

        let conn = db.get().unwrap();
        let row = crate::db::agent_sessions::find_session(&conn, "s-owned")
            .unwrap()
            .unwrap();
        assert_eq!(row.status, "working");
        assert_eq!(row.title, "Owned");
        assert_eq!(row.acp_session_id, None);
        assert_eq!(row.last_event_seq, 0);
        assert!(crate::db::agent_sessions::events_page(&conn, "s-owned", 0, 10)
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn hub_persisted_user_messages_removes_matching_entry_past_head_of_line() {
        let db = test_db();
        let manager = MachineManager::new(db.clone());
        {
            let conn = db.get().unwrap();
            crate::db::users::create_user(&conn, "u-hol", "test", "u-hol", "HOL", None, "admin")
                .unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "m-hol",
                "u-hol",
                "HOL",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                "s-hol",
                "u-hol",
                "m-hol",
                offdesk_protocol::AgentKind::Claude,
                "/work",
                "HOL",
                offdesk_protocol::AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
        }

        // Simulate a stale/unacknowledged entry sitting at front(), followed by a real sent prompt.
        manager.record_hub_persisted_user_message("s-hol", "stale-head");
        manager.record_hub_persisted_user_message("s-hol", "actual-prompt");

        // Machine echoes "actual-prompt" at seq=1 -> must match past front() and suppress echo.
        manager
            .handle_machine_message(
                "m-hol",
                MachineToHub::AgentSessionEvent {
                    session_id: "s-hol".to_string(),
                    seq: 1,
                    event: offdesk_protocol::AgentEvent::UserMessage {
                        text: "actual-prompt".to_string(),
                    },
                },
            )
            .await;

        // Replayed echo at seq=1 must ALSO be deduped via persisted last_machine_seq!
        manager
            .handle_machine_message(
                "m-hol",
                MachineToHub::AgentSessionEvent {
                    session_id: "s-hol".to_string(),
                    seq: 1,
                    event: offdesk_protocol::AgentEvent::UserMessage {
                        text: "actual-prompt".to_string(),
                    },
                },
            )
            .await;

        // Subsequent reply at seq=2 persists cleanly.
        manager
            .handle_machine_message(
                "m-hol",
                MachineToHub::AgentSessionEvent {
                    session_id: "s-hol".to_string(),
                    seq: 2,
                    event: offdesk_protocol::AgentEvent::AgentMessageChunk {
                        text: "reply-ok".to_string(),
                    },
                },
            )
            .await;

        let conn = db.get().unwrap();
        let row = crate::db::agent_sessions::find_session(&conn, "s-hol")
            .unwrap()
            .unwrap();
        assert_eq!(row.last_machine_seq, 2);
        let evs = crate::db::agent_sessions::events_page(&conn, "s-hol", 0, 10).unwrap();
        assert_eq!(evs.len(), 1);
        assert!(evs[0].1.contains("reply-ok"));
    }

    #[tokio::test]
    async fn route_channel_message_rolls_back_status_and_replay_cursor_when_machine_offline() {
        let db = test_db();
        let manager = MachineManager::new(db.clone());
        {
            let conn = db.get().unwrap();
            crate::db::users::create_user(&conn, "u-rcm", "test", "u-rcm", "RCM", None, "admin")
                .unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "m-rcm-offline",
                "u-rcm",
                "Offline",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                "s-rcm",
                "u-rcm",
                "m-rcm-offline",
                offdesk_protocol::AgentKind::Claude,
                "/work/repo",
                "Helper",
                offdesk_protocol::AgentSessionStatus::Disconnected,
                true,
                None,
                None,
            )
            .unwrap();
            conn.execute(
                "UPDATE agent_sessions SET handle = 'helper', persistent = 1, provider_session_cursor_seq = 0 WHERE id = 's-rcm'",
                [],
            )
            .unwrap();
            crate::db::agent_sessions::append_event_tx(
                &conn,
                "s-rcm",
                None,
                "user_message",
                r#"{"type":"user_message","text":"prior context"}"#,
                None,
            )
            .unwrap();
        }

        let routed = manager
            .route_channel_message("u-rcm", "#general", "th-1", "alice", "@helper status?", 0)
            .await;
        assert!(routed.is_empty(), "offline machine should not route");

        let conn = db.get().unwrap();
        let row = crate::db::agent_sessions::find_session(&conn, "s-rcm")
            .unwrap()
            .unwrap();
        assert_eq!(row.status, "disconnected");
        assert_eq!(
            row.provider_session_cursor_seq, 0,
            "provider_session_cursor_seq must be rolled back when AgentSessionStart fails"
        );
    }
}
