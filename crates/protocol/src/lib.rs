pub mod checklist;
pub mod composer;
use bytes::Bytes;
pub use composer::{ComposerAttachment, ComposerMessage, ComposerReceipt, ComposerStatus};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub mod compression;
pub mod domain;
pub mod keep_awake;
pub mod local_host;
pub mod managed;
pub mod orchestration;
pub mod preview;
pub mod prompt_queue;
pub mod release;
pub mod semver;
pub mod service;
pub mod task_ref;
pub use orchestration::{
    GoalSpec, NeedsYouItem, NeedsYouKind, OrchestrationDetail, OrchestrationInfo,
    OrchestrationMailInfo, OrchestrationMailKind, OrchestrationPhase, OrchestrationStatus,
    SpawnChildRunRequest, WorktreeMode,
};
pub use prompt_queue::{
    EnqueuePromptRequest, QueueActionRequest, QueuedPromptInfo, QueuedPromptStatus,
    ReorderQueueRequest, SendTerminalKeysRequest, SteerPromptRequest, TerminalQueueSnapshot,
};
pub use task_ref::{
    FileGitStatus, LocalTaskRef, LocalTaskRefRecord, DEFAULT_LOCAL_TASK_PREFIX,
};

// ── Shared data types ──

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MachineInfo {
    pub id: String,
    pub name: String,
    pub os: String,
    pub home_dir: String,
    /// Production machines gate agent sessions: they default to auto_run=false
    /// so the agent asks before acting. Set via `PATCH /api/machines/:id`.
    #[serde(default)]
    pub production: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TerminalInfo {
    pub id: String,
    pub machine_id: String,
    pub title: String,
    pub cwd: String,
    #[serde(default)]
    pub title_source: TerminalTitleSource,
    #[serde(default)]
    pub workspace_group_id: Option<String>,
    pub cols: u16,
    pub rows: u16,
    #[serde(default = "default_reachable")]
    pub reachable: bool,
    /// Best-effort detection of an interactive confirmation on the live screen.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attention: Option<TerminalAttention>,
    /// Set when the terminal was opened through the API with an API token
    /// (the `offdesk` CLI an agent drives) rather than by a person in an app.
    /// Hub-authoritative: machines never set it. Absent from older hubs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opened_by: Option<TerminalOpener>,
    /// When the terminal was last active, in ms since the epoch: someone
    /// typed into it, or it had output (tmux's `window_activity`, leaving out
    /// the repaint a viewer causes by resizing or focusing it). Claude Code
    /// and Codex count only while a turn is in progress, not for what they
    /// print while idle. Reported by the node at most every
    /// `TERMINAL_ACTIVITY_STEP_MS`. Hub memory only; absent until the node
    /// reports it, and from older nodes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_activity_ms: Option<i64>,
    /// When the last message of the terminal's agent conversation was written, in ms
    /// since the epoch, from the agent's own transcript. This is what conversation lists
    /// show and sort by. Kept by the hub in SQLite, so restarting the hub, the node or
    /// tmux never changes it. Absent for a plain shell, and until a node that reports it
    /// (`MachineToHub::TerminalLastMessage`) has seen the terminal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_message_ms: Option<i64>,
    /// What was last said in the terminal's agent conversation, for conversation lists.
    /// Like `last_message_ms` it is kept by the hub in SQLite. Tool calls don't count, so
    /// it can be older than `last_message_ms`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_said: Option<LastSaid>,
    /// User-defined manual display title; hub-authoritative and synced across
    /// all devices. Never overwritten by OSC or process title updates.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_title: Option<String>,
}

/// The last thing the person or the agent said in a conversation.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LastSaid {
    pub role: AgentMessageRole,
    /// One line, cut to `LAST_SAID_MAX_CHARS`.
    pub text: String,
}

/// Longest `LastSaid::text`, in characters: more than any list row shows.
pub const LAST_SAID_MAX_CHARS: usize = 200;

/// How far a terminal's activity time must move before the node reports it
/// again: often enough to sort sessions by "recent", rare enough that a
/// terminal streaming output doesn't send an update every poll.
pub const TERMINAL_ACTIVITY_STEP_MS: i64 = 30_000;

/// Who opened a terminal that a person didn't open from an app.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TerminalOpener {
    pub kind: TerminalOpenerKind,
    /// Human label: the `--label` the client passed, else the API token's name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TerminalOpenerKind {
    /// An API-token client: the `offdesk` CLI, its MCP server, or a script.
    Cli,
    /// A kind added by a newer hub, so older clients still read the terminal.
    #[serde(other)]
    Other,
}

impl TerminalOpenerKind {
    pub fn as_str(self) -> &'static str {
        match self {
            TerminalOpenerKind::Cli => "cli",
            TerminalOpenerKind::Other => "other",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        match name {
            "cli" => Some(TerminalOpenerKind::Cli),
            _ => None,
        }
    }
}

/// Longest opener label kept, in characters.
pub const TERMINAL_OPENER_LABEL_MAX: usize = 40;

/// Make a label safe to show: control characters dropped, whitespace trimmed,
/// at most `TERMINAL_OPENER_LABEL_MAX` characters. Empty labels become `None`.
pub fn clean_opener_label(label: &str) -> Option<String> {
    let without_controls: String = label.chars().filter(|c| !c.is_control()).collect();
    let cleaned: String = without_controls
        .trim()
        .chars()
        .take(TERMINAL_OPENER_LABEL_MAX)
        .collect();
    let cleaned = cleaned.trim_end();
    (!cleaned.is_empty()).then(|| cleaned.to_string())
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TerminalAttention {
    Confirmation,
    /// Claude Code asks whether to trust the folder it starts in ("Yes, I trust this
    /// folder" / "No, exit", unnumbered). Not a Confirmation: Enter picks the
    /// highlighted option, which is "No, exit" until someone moves it.
    FolderTrust,
}

fn default_reachable() -> bool {
    true
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TerminalTitleSource {
    Osc,
    Process,
    #[default]
    None,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    /// File size in bytes; absent for directories and from older machines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    /// Last modification time, ms since the Unix epoch.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub modified_ms: Option<u64>,
    /// Short git status marker (`"M"`, `"A"`, `"?"`, `"D"`, `"R"`, `"U"`), when available.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub git_status: Option<String>,
}

/// Capability a machine advertises when it can answer `HubToMachine::FsReadFile`.
pub const FS_READ_CAPABILITY: &str = "fs-read-v1";
/// Largest file a machine will return through `FsReadFile`. The base64 JSON
/// (~26.7 MiB) must stay under the 32 MiB hub WebSocket frame cap and the
/// paired-app transport's 32 MiB - 1 KiB response cap.
pub const FS_READ_MAX_BYTES: u64 = 20 * 1024 * 1024;

/// Why `FsReadFile` failed.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FsReadErrorCode {
    NotFound,
    IsDirectory,
    TooLarge,
    PermissionDenied,
    Io,
}

/// Capability a machine advertises when it can answer `HubToMachine::FsWriteFile`
/// (and puts `sha256` in `FsReadResult`).
pub const FS_WRITE_CAPABILITY: &str = "fs-write-v1";

/// Why `FsWriteFile` failed.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FsWriteErrorCode {
    NotFound,
    IsDirectory,
    TooLarge,
    PermissionDenied,
    /// The file on disk or the new content is not UTF-8 text.
    NotText,
    /// The file changed since the editor read it.
    Conflict,
    Io,
}

/// Capability a machine advertises when it can answer `HubToMachine::FsOp`.
pub const FS_OPS_CAPABILITY: &str = "fs-ops-v1";

/// Largest zip (`HubToMachine::FsZip`) a machine will produce, and the most the
/// app downloads in one go (it holds the whole file in memory as base64).
pub const FS_ZIP_MAX_BYTES: u64 = 256 * 1024 * 1024;

/// Why an `FsOp` failed.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FsOpErrorCode {
    NotFound,
    Exists,
    PermissionDenied,
    Invalid,
    TooLarge,
    NoSpace,
    Io,
}

/// What to do when a copy/move target already exists.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OnConflict {
    /// Fail with `exists`.
    #[default]
    Error,
    /// Pick a free Finder-style name (`name copy.ext`).
    KeepBoth,
    /// Trash the existing target first.
    Replace,
}

/// One file operation on a machine. Paths are absolute or `~`-prefixed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum FsOp {
    Mkdir {
        path: String,
    },
    CreateFile {
        path: String,
    },
    Rename {
        path: String,
        /// A bare name, not a path.
        new_name: String,
    },
    Trash {
        paths: Vec<String>,
    },
    Copy {
        sources: Vec<String>,
        dest_dir: String,
        #[serde(default)]
        on_conflict: OnConflict,
    },
    Move {
        sources: Vec<String>,
        dest_dir: String,
        #[serde(default)]
        on_conflict: OnConflict,
    },
}

/// Capability a machine advertises when it understands the chunked
/// `HubToMachine::AttachUpload*` messages.
pub const UPLOAD_CHUNKED_CAPABILITY: &str = "upload-chunked-v1";

/// Most decoded bytes one `AttachUploadChunk` may carry.
pub const UPLOAD_CHUNK_MAX_BYTES: usize = 2 * 1024 * 1024;

/// Why a chunked upload step failed.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UploadErrorCode {
    /// A chunk exceeds `UPLOAD_CHUNK_MAX_BYTES`, or the bytes sent exceed the
    /// size announced in `AttachUploadBegin`.
    TooLarge,
    /// The node's temp directory cannot hold the file.
    NoSpace,
    /// Chunk out of order, or `AttachUploadEnd` before all bytes arrived.
    BadSequence,
    /// Unknown attach or upload (never begun, aborted, or timed out).
    NotFound,
    Io,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ResourceStats {
    /// CPU usage percentage (0.0 - 100.0), averaged across all cores
    pub cpu_percent: f32,
    /// Total physical memory in bytes
    pub memory_total: u64,
    /// Used physical memory in bytes
    pub memory_used: u64,
    /// Total swap space in bytes (0 when no swap or reported by an older node).
    #[serde(default)]
    pub swap_total: u64,
    /// Used swap space in bytes (0 when no swap or reported by an older node).
    #[serde(default)]
    pub swap_used: u64,
    /// Disk info
    pub disks: Vec<DiskInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DiskInfo {
    pub mount_point: String,
    pub total_bytes: u64,
    pub used_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MachineStatsSnapshot {
    pub machine_id: String,
    pub stats: ResourceStats,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ControlLeaseSnapshot {
    pub machine_id: String,
    pub controller_device_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpaceInfo {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_cwd: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_list_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_org_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_org_name: Option<String>,
    /// `"owner"` for Spaces owned by the caller, `"member"` for Spaces joined via invite.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    /// Display name of the Space's owner (populated for joined Spaces).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner_name: Option<String>,
    /// Number of invited members in this Space (excluding the owner).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub member_count: Option<u32>,
    /// Custom display order of Bot groups within this Space.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bot_group_order: Vec<String>,
    pub sort_order: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Maximum leading character count included in `DraftInfo::content_preview`
/// when `summary_only` is `Some(true)`.
pub const DRAFT_SUMMARY_PREVIEW_CHARS: usize = 240;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DraftInfo {
    pub id: String,
    pub user_id: String,
    pub title: String,
    pub content: String,
    pub project_group: String,
    pub source_terminal_id: Option<String>,
    #[serde(default)]
    pub source_machine_id: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    pub archived: bool,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub inline_tags: Vec<String>,
    #[serde(default)]
    pub space_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_synced_at: Option<i64>,
    /// Present and `true` when `content` was omitted (e.g. WebSocket summary
    /// delta push or `summary_only=1` list responses).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary_only: Option<bool>,
    /// Exact UTF-8 byte length of the full `content` when `summary_only` is `Some(true)`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_bytes: Option<usize>,
    /// Leading prefix preview (up to `DRAFT_SUMMARY_PREVIEW_CHARS` chars) of
    /// `content` when `summary_only` is `Some(true)`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_preview: Option<String>,
}

impl DraftInfo {
    /// Convert a `DraftInfo` into a lightweight summary-only payload suitable
    /// for WebSocket state-delta broadcasts so multi-KB/MB draft bodies are
    /// never pushed over `/ws/events`.
    pub fn into_summary(mut self) -> Self {
        if self.summary_only == Some(true) {
            self.content.clear();
            return self;
        }
        let content_bytes = self.content.len();
        let content_preview: String = self
            .content
            .chars()
            .take(DRAFT_SUMMARY_PREVIEW_CHARS)
            .collect();
        self.content = String::new();
        self.summary_only = Some(true);
        self.content_bytes = Some(content_bytes);
        self.content_preview = Some(content_preview);
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TodoAttachmentInfo {
    pub id: String,
    pub todo_id: String,
    pub filename: String,
    pub mime: String,
    pub size_bytes: i64,
    pub created_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_attachment_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ItemCommentInfo {
    pub id: String,
    pub target_kind: String,
    pub target_id: String,
    pub body: String,
    #[serde(default)]
    pub author_name: String,
    #[serde(default)]
    pub via: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TodoInfo {
    pub id: String,
    /// What people call it: its Cloud task's number, or `ODK-<n>`.
    #[serde(default, rename = "ref", skip_serializing_if = "Option::is_none")]
    pub task_ref: Option<String>,
    /// The number this hub gave it, once its Cloud task has another: it still finds it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_ref: Option<String>,
    /// The Bot that took it on, by the Bot's item (`bot_work_items`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_id: Option<String>,
    pub user_id: String,
    pub title: String,
    pub notes: String,
    pub status: String,
    pub priority: u8,
    #[serde(default)]
    pub version: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_date: Option<String>,
    pub due_date: Option<String>,
    #[serde(default)]
    pub due_has_time: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reminder_minutes: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recurrence: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<String>,
    #[serde(default)]
    pub comment_count: i64,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub inline_tags: Vec<String>,
    pub project_group: String,
    #[serde(default)]
    pub space_id: Option<String>,
    #[serde(default)]
    pub draft_id: Option<String>,
    #[serde(default)]
    pub source_terminal_id: Option<String>,
    #[serde(default)]
    pub attachments: Vec<TodoAttachmentInfo>,
    /// When it was done; a canceled todo has `canceled_at` instead.
    #[serde(default)]
    pub completed_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub canceled_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archived_at: Option<i64>,
    /// The list on Offdesk Cloud it belongs to; none is the person's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_synced_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WorkspaceGroupInfo {
    pub id: String,
    pub machine_id: String,
    pub name: String,
    pub sort_order: i64,
    #[serde(default)]
    pub space_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceSplitDirection {
    Horizontal,
    Vertical,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum WorkspaceLayoutNode {
    #[serde(rename_all = "camelCase")]
    Leaf { terminal_id: String },
    #[serde(rename_all = "camelCase")]
    Split {
        direction: WorkspaceSplitDirection,
        ratio: f64,
        first: Box<WorkspaceLayoutNode>,
        second: Box<WorkspaceLayoutNode>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WorkspaceLayoutInfo {
    pub machine_id: String,
    pub group_key: String,
    pub root: Option<WorkspaceLayoutNode>,
    pub updated_at: i64,
}

// ── Agent sessions (ACP) ──

/// The coding agent driving a session. Each kind maps to a spawn command on
/// the machine (see `acp_agents` in machine.json for overrides).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AgentKind {
    Claude,
    Codex,
    #[serde(alias = "agy")]
    Antigravity,
    Grok,
    Kimi,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AgentSessionStatus {
    Starting,
    Working,
    /// The agent asked a question and is parked waiting for an answer.
    Asked,
    Idle,
    Error,
    Disconnected,
    // "done/unread" is deliberately NOT a status: the browser derives it from
    // last_seen_seq < last_event_seq while the session is Idle.
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentSessionInfo {
    pub id: String,
    pub machine_id: String,
    pub agent_kind: AgentKind,
    pub cwd: String,
    /// Agent/user visible title; defaults to the last path segment of `cwd`.
    pub title: String,
    pub status: AgentSessionStatus,
    pub auto_run: bool,
    /// The ACP session id inside the agent process, set once session/new
    /// returns; needed to resume after a disconnect.
    #[serde(default)]
    pub acp_session_id: Option<String>,
    #[serde(default)]
    pub workspace_group_id: Option<String>,
    /// Models this session can switch between; empty = the agent doesn't
    /// expose model selection (the UI renders nothing then).
    #[serde(default)]
    pub available_models: Vec<AgentModelInfo>,
    /// The model the session is currently running on, if the agent reported
    /// one. May name a model that is not in `available_models`.
    #[serde(default)]
    pub current_model_id: Option<String>,
    pub last_event_seq: u64,
    pub created_at_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handle: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub persistent: Option<bool>,
    /// Whether this Bot is the designated Space Coordinator ("Offdesk Bot").
    #[serde(default)]
    pub is_coordinator: bool,
}

/// Summary of one live agent session still running on a reconnecting node,
/// reported in `MachineToHub::ExistingAgentSessions`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LiveAgentSessionSummary {
    pub session_id: String,
    pub status: AgentSessionStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub acp_session_id: Option<String>,
    #[serde(default)]
    pub last_seq: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentQuestionOption {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub detail: Option<String>,
}

/// One model an agent session can run on. Normalized from the ACP shapes the
/// adapters actually expose: the standard `models.availableModels` of
/// session/new (claude/codex/grok) and kimi's `configOptions` select whose
/// category is "model".
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentModelInfo {
    pub model_id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
}

/// One background work item (subagent, background task, cron, timer, or child thread)
/// active or recently finished inside a structured agent session across any engine
/// (Antigravity, Claude Code, Codex).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BackgroundWorkItem {
    pub id: String,
    /// `"subagent" | "task" | "cron" | "timer" | "thread"`
    pub kind: String,
    pub label: String,
    /// `"running" | "idle" | "completed" | "failed"`
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

/// Normalized ACP session updates. The machine translates the agent-specific
/// wire format into these; the hub persists them verbatim as the session's
/// event log (the full transcript, including user prompts).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AgentEvent {
    /// Echo of user prompts, so the event log is the full transcript.
    UserMessage {
        text: String,
    },
    AgentMessageChunk {
        text: String,
    },
    ThoughtChunk {
        text: String,
    },
    ToolCall {
        tool_call_id: String,
        title: String,
        #[serde(default)]
        kind: Option<String>,
        status: String,
    },
    ToolCallUpdate {
        tool_call_id: String,
        #[serde(default)]
        status: Option<String>,
        #[serde(default)]
        content: Option<String>,
    },
    /// Raw JSON of ACP plan entries; the browser renders them later.
    Plan {
        entries_json: String,
    },
    Question {
        request_id: String,
        prompt: String,
        options: Vec<AgentQuestionOption>,
    },
    QuestionResolved {
        request_id: String,
    },
    TurnEnded {
        stop_reason: String,
    },
    Error {
        message: String,
    },
    /// Snapshot of active/recent background work items (subagents, bg tasks, crons,
    /// timers, child threads) in a structured session across Antigravity / Claude / Codex.
    BackgroundWork {
        #[serde(default)]
        items: Vec<BackgroundWorkItem>,
    },
}

/// A node that types answers into agent runs' terminals (`HubToMachine::SendAgentKeys`).
pub const AGENT_KEYS_CAPABILITY: &str = "agent-keys-v1";

/// A node that types `AgentKey::Choose`: it reads the screen to move a menu's highlight.
pub const AGENT_CHOOSE_CAPABILITY: &str = "agent-choose-v1";

/// A node that types interactive TUI navigation/selection keys (`Up`, `Down`,
/// `Left`, `Right`, `Space`, `PauseMs`) and multi-question batches (up to 64 keys).
pub const AGENT_TUI_KEYS_CAPABILITY: &str = "agent-tui-keys-v1";
/// Nodes that type `AgentKey::Paste`: a whole message pasted as is (bracketed paste),
/// line breaks and all, up to `MAX_PASTE_CHARS`.
pub const AGENT_PASTE_CAPABILITY: &str = "agent-paste-v1";
/// Nodes that can execute one-shot read-only Second Brain consultations (`HubToMachine::RunConsult`).
pub const CONSULT_CAPABILITY: &str = "consult-v1";
/// The longest message a node pastes in one go. Longer ones go as a file attachment.
pub const MAX_PASTE_CHARS: usize = 20_000;

/// Maximum number of keys in a single `SendAgentKeys` batch.
pub const MAX_AGENT_KEYS: usize = 64;

/// Maximum cumulative `PauseMs` across a single `SendAgentKeys` batch.
pub const MAX_AGENT_KEYS_PAUSE_MS: u32 = 10_000;

/// Context depth for local AI-assisted task creation (`HubToMachine::DraftTask`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskDraftContextMode {
    /// Fast mode: read uploaded screenshots + Space/task metadata only (no codebase search).
    #[default]
    Light,
    /// Read-only codebase inspection (`Read`, `Grep`, `Glob`) in the Space/Bot working directory.
    Codebase,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskDraftBotHint {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
}

/// Operating mode for the built-in Second Brain (`offdesk consult`) mechanism.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConsultMode {
    /// Bots automatically consult a heterogeneous strong model on high-leverage decisions.
    #[default]
    Auto,
    /// Only run when explicitly requested by the user (`--explicit`).
    Manual,
    /// Disabled completely (auto consults are silently skipped).
    Off,
}

/// How proactively Bots should invoke Second Brain when `mode == Auto`.
/// Injected dynamically into each Bot's dossier so live Bots adjust behavior without restarts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConsultSensitivity {
    /// Default opt-out rule at plans, tradeoffs, stuck debugging (1–2 tries), and high-stakes outputs.
    #[default]
    Proactive,
    /// Consult on substantive tradeoffs, non-trivial plans, cross-layer debugging, and risky changes.
    Balanced,
    /// Consult only on major architecture, irreversible high-risk changes, or deeply stuck issues.
    Conservative,
}

impl ConsultSensitivity {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Proactive => "proactive",
            Self::Balanced => "balanced",
            Self::Conservative => "conservative",
        }
    }

    pub fn parse_str(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "proactive" | "aggressive" | "high" => Some(Self::Proactive),
            "balanced" | "standard" | "normal" | "medium" => Some(Self::Balanced),
            "conservative" | "low" => Some(Self::Conservative),
            _ => None,
        }
    }
}

/// Minimum reasoning effort for Second Brain consultations. Defaults to `High` and is never
/// silently downgraded when selecting a fallback engine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConsultEffort {
    Medium,
    #[default]
    High,
    Xhigh,
}

impl ConsultEffort {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Medium => "medium",
            Self::High => "high",
            Self::Xhigh => "xhigh",
        }
    }

    pub fn parse_str(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "medium" | "med" => Some(Self::Medium),
            "high" => Some(Self::High),
            "xhigh" | "max" | "very_high" => Some(Self::Xhigh),
            _ => None,
        }
    }
}

/// One preferred `(engine, optional model)` entry in the user's Second Brain order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConsultPreferredEntry {
    pub engine: RunAgent,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

fn default_consult_allow_fallback() -> bool {
    true
}

fn default_consult_max_per_task() -> u32 {
    0
}

fn default_consult_daily_limit() -> u32 {
    0
}

/// User-level (and optional per-Bot override) configuration for the built-in Second Brain.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SecondBrainConfig {
    #[serde(default)]
    pub mode: ConsultMode,
    /// How proactively Bots should invoke Second Brain when `mode == Auto`.
    #[serde(default)]
    pub sensitivity: ConsultSensitivity,
    /// Ordered preferred engines/models. Empty means pure automatic heterogeneous selection.
    #[serde(default)]
    pub preferred: Vec<ConsultPreferredEntry>,
    #[serde(default)]
    pub effort: ConsultEffort,
    /// When true, falls back to another installed heterogeneous engine at the SAME effort
    /// level if the preferred one is unavailable; never silently downgrades effort.
    #[serde(default = "default_consult_allow_fallback")]
    pub allow_fallback: bool,
    #[serde(default = "default_consult_max_per_task")]
    pub max_per_task: u32,
    #[serde(default = "default_consult_daily_limit")]
    pub daily_limit: u32,
}

impl Default for SecondBrainConfig {
    fn default() -> Self {
        Self {
            mode: ConsultMode::Auto,
            sensitivity: ConsultSensitivity::Proactive,
            preferred: Vec::new(),
            effort: ConsultEffort::High,
            allow_fallback: true,
            max_per_task: default_consult_max_per_task(),
            daily_limit: default_consult_daily_limit(),
        }
    }
}

/// Request payload sent to a node (`HubToMachine::RunConsult`) for one-shot independent
/// heterogeneous-model reasoning.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConsultRequestPayload {
    pub cwd: String,
    #[serde(default)]
    pub reason: String,
    pub question: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub constraints: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub facts: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uncertainty: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub evidence: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caller_engine: Option<RunAgent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caller_model: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub preferred: Vec<ConsultPreferredEntry>,
    #[serde(default)]
    pub effort: ConsultEffort,
    #[serde(default = "default_consult_allow_fallback")]
    pub allow_fallback: bool,
}

/// Structured independent decision critique returned by the Second Brain.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConsultOutput {
    pub recommendation: String,
    pub reason: String,
    #[serde(default)]
    pub blind_spots: Vec<String>,
    #[serde(default)]
    pub counterargument: String,
    #[serde(default)]
    pub verification: String,
}

/// Outcome of a `RunConsult` execution.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConsultStatus {
    Completed,
    Skipped,
    Failed,
}

/// Request payload sent to a node (`HubToMachine::DraftTask`) to analyze
/// screenshots / rough notes using a local CLI agent and return a structured task.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskDraftPayload {
    pub cwd: String,
    #[serde(default)]
    pub prompt: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub image_paths: Vec<String>,
    #[serde(default)]
    pub context_mode: TaskDraftContextMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preferred_agent: Option<RunAgent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preferred_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot_soul: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space_name: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recent_task_titles: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub available_bots: Vec<TaskDraftBotHint>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locale: Option<String>,
}

/// Structured output produced by the local AI agent for task enrichment.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskDraftOutput {
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub due_date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recurrence: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suggested_bot_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suggested_bot_reason: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub related_files: Vec<String>,
}

/// A node that runs a Bot routine headless (`HubToMachine::RunRoutine`, answered by
/// `MachineToHub::RoutineResult`).
pub const ROUTINE_RUN_CAPABILITY: &str = "routine-run-v1";

/// What a headless routine run may do.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RoutineMode {
    /// Read the project and report through `offdesk ask` / `offdesk task`.
    Patrol,
    /// No tools: answer from the prompt alone.
    Tidy,
    /// Read-only autonomous research & lesson distillation.
    Study,
}

/// The source of a run's request when the screen showed Claude Code's folder trust
/// prompt: an approval whose yes is choosing `FOLDER_TRUST_YES`, whose no is Escape.
pub const FOLDER_TRUST_SOURCE: &str = "screen:folder-trust";
/// The option that trusts the folder in Claude Code's prompt.
pub const FOLDER_TRUST_YES: &str = "Yes, I trust this folder";
/// What that request says (fixed text: screen recognition never copies terminal text).
pub const FOLDER_TRUST_PROMPT: &str =
    "Trust this folder? Claude Code asks before it works in a folder it hasn't opened before. Declining exits it.";

/// One key (or literal text) a node types into an agent's terminal to answer it.
/// Only these: an answer can pick an option, confirm, cancel or say something; it
/// can't send control sequences.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "key", content = "value", rename_all = "snake_case")]
pub enum AgentKey {
    /// Literal text, typed as is (at most 2000 characters, no control characters).
    Text(String),
    /// A menu option's number, 1-9.
    Digit(u8),
    Enter,
    Escape,
    /// Ctrl+C (`\x03`) interrupt — used by prompt queue "Stop & run" (`jump`).
    CtrlC,
    /// Highlight the menu option whose line reads this, then Enter: for menus without
    /// numbers. The node finds it on the screen (nodes with AGENT_CHOOSE_CAPABILITY).
    Choose(String),
    /// Interactive TUI navigation & toggle keys (nodes with AGENT_TUI_KEYS_CAPABILITY).
    Up,
    Down,
    Left,
    Right,
    Space,
    /// Pause in milliseconds (10..=2000) between TUI question transitions.
    PauseMs(u16),
    /// A whole message, pasted as is (bracketed paste): line breaks (`\n`) and tabs kept,
    /// at most `MAX_PASTE_CHARS`, no other control characters (nodes with
    /// AGENT_PASTE_CAPABILITY).
    Paste(String),
}

impl AgentKey {
    /// Whether a node may type this key.
    pub fn is_allowed(&self) -> bool {
        match self {
            AgentKey::Text(text) => {
                !text.is_empty() && text.chars().count() <= 2000 && !text.chars().any(char::is_control)
            }
            AgentKey::Digit(digit) => (1..=9).contains(digit),
            AgentKey::Enter
            | AgentKey::Escape
            | AgentKey::CtrlC
            | AgentKey::Up
            | AgentKey::Down
            | AgentKey::Left
            | AgentKey::Right
            | AgentKey::Space => true,
            AgentKey::PauseMs(ms) => (10..=2_000).contains(ms),
            AgentKey::Choose(label) => {
                !label.trim().is_empty() && label.chars().count() <= 200 && !label.chars().any(char::is_control)
            }
            AgentKey::Paste(text) => {
                !text.trim().is_empty()
                    && text.chars().count() <= MAX_PASTE_CHARS
                    && !text.chars().any(|c| c.is_control() && c != '\n' && c != '\t')
            }
        }
    }

    /// True when this key requires a node advertising `AGENT_PASTE_CAPABILITY`.
    pub fn requires_paste_capability(&self) -> bool {
        matches!(self, AgentKey::Paste(_))
    }

    /// True when this key requires a node advertising `AGENT_TUI_KEYS_CAPABILITY`.
    pub fn requires_tui_keys_capability(&self) -> bool {
        matches!(
            self,
            AgentKey::Up
                | AgentKey::Down
                | AgentKey::Left
                | AgentKey::Right
                | AgentKey::Space
                | AgentKey::PauseMs(_)
        )
    }
}

/// Validates a `SendAgentKeys` batch: non-empty, within max length, every key allowed,
/// and total pause duration bounded.
pub fn validate_agent_keys(keys: &[AgentKey]) -> bool {
    if keys.is_empty() || keys.len() > MAX_AGENT_KEYS {
        return false;
    }
    let mut total_pause_ms: u32 = 0;
    for key in keys {
        if !key.is_allowed() {
            return false;
        }
        if let AgentKey::PauseMs(ms) = key {
            total_pause_ms = total_pause_ms.saturating_add(u32::from(*ms));
            if total_pause_ms > MAX_AGENT_KEYS_PAUSE_MS {
                return false;
            }
        }
    }
    true
}

/// A person's answer to a run's open request (`POST /api/agent-runs/{id}/answer`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct AgentAnswer {
    /// The request being answered; refused if it's no longer the open one.
    pub request_id: String,
    /// An approval: yes or no.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approve: Option<bool>,
    /// A question's option, by id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub option_id: Option<String>,
    /// Free text: a question in your own words, or the input it waits for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// The answering device, which must hold the machine's control lease.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
}

/// A node that starts agents itself (`HubToMachine::CreateTerminal` with `agent_start`).
pub const AGENT_START_CAPABILITY: &str = "agent-start-v1";

/// Longest first message for a started agent.
pub const MAX_START_PROMPT_BYTES: usize = 32 * 1024;
/// Longest label or external reference of a started run.
pub const MAX_START_LABEL_CHARS: usize = 200;

/// The agent's own permission mode for a started run. All but `auto` still ask or stay
/// sandboxed; `auto` is only ever chosen by the person starting the run.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AgentPermissionMode {
    /// It asks before edits and commands (Claude `default`; Codex in a read-only
    /// sandbox, asking for anything more; Antigravity's Default agent mode).
    Ask,
    /// Edits in its folder go ahead, commands still ask (Claude `acceptEdits`; Codex in
    /// a workspace-write sandbox, asking for anything more).
    AcceptEdits,
    /// It plans and changes nothing until you agree (Claude and Antigravity).
    Plan,
    /// It goes ahead without asking: Claude `auto` (its classifier asks before anything
    /// risky); Codex `--yolo` (no approvals and no sandbox at all).
    Auto,
}

impl AgentPermissionMode {
    /// The agent's own flags for this mode.
    pub fn args(self, agent: RunAgent) -> Result<&'static [&'static str], &'static str> {
        match (agent, self) {
            (RunAgent::Claude, AgentPermissionMode::Ask) => Ok(&["--permission-mode", "default"]),
            (RunAgent::Claude, AgentPermissionMode::AcceptEdits) => {
                Ok(&["--permission-mode", "acceptEdits"])
            }
            (RunAgent::Claude, AgentPermissionMode::Plan) => Ok(&["--permission-mode", "plan"]),
            (RunAgent::Claude, AgentPermissionMode::Auto) => Ok(&["--permission-mode", "auto"]),
            (RunAgent::Codex, AgentPermissionMode::Ask) => {
                Ok(&["--sandbox", "read-only", "--ask-for-approval", "on-request"])
            }
            (RunAgent::Codex, AgentPermissionMode::AcceptEdits) => {
                Ok(&["--sandbox", "workspace-write", "--ask-for-approval", "on-request"])
            }
            (RunAgent::Codex, AgentPermissionMode::Plan) => Err("Codex has no plan mode"),
            (RunAgent::Codex, AgentPermissionMode::Auto) => Ok(&["--yolo"]),
            // agy starts in its Auto mode when nothing is chosen (since 1.5), and `--mode`
            // has no value for its Default mode: only a session setting asks for it
            (RunAgent::Antigravity, AgentPermissionMode::Ask) => {
                Ok(&["--settings", r#"{"agentMode":""}"#])
            }
            (RunAgent::Antigravity, AgentPermissionMode::AcceptEdits) => {
                Ok(&["--mode", "accept-edits"])
            }
            (RunAgent::Antigravity, AgentPermissionMode::Plan) => Ok(&["--mode", "plan"]),
            (RunAgent::Antigravity, AgentPermissionMode::Auto) => Ok(&["--mode", "auto"]),
            (RunAgent::Other, _) => Err("Only claude, codex, and antigravity can be started"),
        }
    }
}

/// Start a coding agent in a new terminal (`POST /api/agent-runs`). The hub builds the
/// command from these fields: it never takes a command line.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct StartAgentRun {
    pub machine_id: String,
    pub agent: RunAgent,
    pub cwd: String,
    /// Its first message, passed as one argument (never through the shell).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    /// A name for the run, shown beside it ("fix tax rounding").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// The caller's own reference (an issue, a task), given to the agent as
    /// `OFFDESK_EXTERNAL_REF`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_ref: Option<String>,
    /// The id of the task `external_ref` names, when the caller knows it: the number can be
    /// renamed, the id can't.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    /// None: the agent's own settings decide.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission_mode: Option<AgentPermissionMode>,
    /// Continue this session of the agent's (a `LocalSession::session_id`) rather than
    /// start a new one. Needs `LOCAL_SESSIONS_CAPABILITY`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resume: Option<String>,
    /// Branch off the conversation running in this terminal (on the same machine): the
    /// agent starts as a copy of that session (`claude --resume <id> --fork-session`,
    /// `codex fork <id>`) and the original goes on untouched. Needs `AGENT_FORK_CAPABILITY`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fork_of: Option<String>,
    /// The calling device, which must hold the machine's control lease.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
    /// Put the new terminal's tab in this Space (must be the caller's). None: no Space,
    /// which the apps show in the Default Space.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space_id: Option<String>,
    /// The terminal will be adopted as a Bot right after it exists (the create dialog):
    /// Claude then gets the Bot's dossier through its own hooks.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub bot: bool,
    /// Start in a fresh git worktree (`<repo>-bot-<slug>`, branch `bot/<slug>`) made from
    /// the git repo `cwd` is inside, so a worker's edits stay off the person's checkout.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub worktree: bool,
    /// The Bot is a manager (the Space's dispatcher). Recorded on the run; it doesn't limit
    /// what the agent may do.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub manager: bool,
    /// Optional model ID to launch the agent with (e.g. `claude-opus-5-5`, `gemini-4-neon`, `gpt-6.3-astra`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// Optional reasoning effort level (e.g. `low`, `medium`, `high`, `xhigh`, `max`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    /// A shared Bot's session (`AgentStart::sandbox`): only the hub sets it, from a
    /// share; never read from a request.
    #[serde(skip)]
    pub sandbox: Option<AgentSandbox>,
}

/// A started run and the terminal it runs in (`POST /api/agent-runs`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct StartedAgentRun {
    pub run: AgentRunInfo,
    pub terminal: TerminalInfo,
}

/// What a node needs to start an agent in the terminal it creates. The node builds the
/// command line itself; the prompt is passed as one argument, never parsed by a shell.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentStart {
    /// Given to the agent as `OFFDESK_RUN_ID`.
    pub run_id: String,
    pub agent: RunAgent,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission_mode: Option<AgentPermissionMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_ref: Option<String>,
    /// The folders a scoped token may start in: the node refuses a `cwd` whose real
    /// path (symlinks resolved) isn't inside one of them. None: anywhere. Needs
    /// `AGENT_START_DIRS_CAPABILITY`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allowed_dirs: Option<Vec<String>>,
    /// Continue this session (`claude --resume <id>`, `codex resume <id>`). Needs
    /// `LOCAL_SESSIONS_CAPABILITY`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resume: Option<String>,
    /// See `StartAgentRun::fork_of`: the node finds that terminal's session, puts it in
    /// `resume` and starts a copy of it. The hub never sends both.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fork_of: Option<String>,
    /// A Bot's terminal: Claude starts with the dossier hooks and without the person's
    /// global CLAUDE.md / AGENTS.md. Other agents ignore it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub bot: bool,
    /// See `StartAgentRun::worktree`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub worktree: bool,
    /// See `StartAgentRun::manager`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub manager: bool,
    /// The run's label, which names the worktree and its branch.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Optional model ID passed to the agent CLI on startup (`--model <id>`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// Optional reasoning effort level passed to the agent CLI on startup.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    /// A shared Bot's session (共享 Bot): the agent runs locked down to what the share
    /// grants. Set by the hub from the share, never taken from a caller. Needs
    /// `AGENT_SANDBOX_CAPABILITY`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sandbox: Option<AgentSandbox>,
}

/// What a shared Bot's session may use. The node starts Claude with `--restricted`
/// (file tools only, inside the working folder; none of the person's own settings,
/// hooks, MCP servers or CLAUDE.md), only these MCP servers, and Bash only when named,
/// inside Claude's sandbox, which can't read outside the working folder. Anything else
/// is asked of the member in the conversation. Claude only: Codex's sandbox reads the
/// whole disk.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct AgentSandbox {
    /// Built-in tools besides the file tools, e.g. `Bash` (sandboxed) or `WebFetch`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tools: Vec<String>,
    /// MCP servers the session may use (`{name: config}`, as in `.mcp.json`), with any
    /// secrets already filled in by the hub.
    #[serde(default, skip_serializing_if = "serde_json::Map::is_empty")]
    pub mcp_servers: serde_json::Map<String, serde_json::Value>,
    /// Hosts sandboxed commands may reach; empty: none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub network_domains: Vec<String>,
    /// The Bot's brief for this session, added to the system prompt.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instructions: Option<String>,
}

impl AgentSandbox {
    /// Built-in tools a share may grant beyond the file tools.
    pub const GRANTABLE_TOOLS: &'static [&'static str] = &["Bash", "WebFetch", "WebSearch"];

    /// The tools, MCP server names and hosts are plain words; anything else is refused
    /// so nothing reaches a command line unchecked.
    pub fn validate(&self) -> Result<(), &'static str> {
        for tool in &self.tools {
            if !Self::GRANTABLE_TOOLS.contains(&tool.as_str()) {
                return Err("A shared Bot can only be given Bash, WebFetch and WebSearch");
            }
        }
        for name in self.mcp_servers.keys() {
            if name.is_empty()
                || name.len() > 64
                || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            {
                return Err("An MCP server's name is letters, digits, - and _");
            }
        }
        for host in &self.network_domains {
            let bare = host.strip_prefix("*.").unwrap_or(host);
            if bare.is_empty()
                || host.len() > 253
                || !bare.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
            {
                return Err("A network host isn't a host name");
            }
        }
        if self.instructions.as_deref().is_some_and(|i| i.chars().count() > 8000) {
            return Err("The Bot's brief is longer than 8000 characters");
        }
        Ok(())
    }
}

/// A node that starts a shared Bot's session locked down (`AgentStart::sandbox`).
pub const AGENT_SANDBOX_CAPABILITY: &str = "agent-sandbox-v1";

/// A node that checks `AgentStart::allowed_dirs` against real paths.
pub const AGENT_START_DIRS_CAPABILITY: &str = "agent-start-dirs-v1";

/// A node that reads an agent run's conversation from the agent's own session file
/// (`HubToMachine::AgentTranscript`).
pub const AGENT_TRANSCRIPT_CAPABILITY: &str = "agent-transcript-v1";

/// A node that lists the person's own recent Claude Code and Codex sessions on its
/// machine (`HubToMachine::LocalSessions`), reads one (`LocalSessionTranscript`), and
/// starts an agent that continues one (`AgentStart::resume`).
pub const LOCAL_SESSIONS_CAPABILITY: &str = "local-sessions-v1";

/// A node that starts an agent as a branch of another terminal's conversation
/// (`AgentStart::fork_of`).
pub const AGENT_FORK_CAPABILITY: &str = "agent-fork-v1";

/// A node that recalls (撤回) a message the person sent to the agent in a terminal
/// (`HubToMachine::RewindAgent`): it copies the agent's session up to just before that
/// message under a new session id (the original file is left as it was) and restarts the
/// agent in the same terminal on the copy. Claude Code and Codex only.
pub const AGENT_REWIND_CAPABILITY: &str = "agent-rewind-v1";

/// A node that supports arbitrary-node rewind for structured agent sessions
/// (`HubToMachine::RewindStructuredSession` + `HubToMachine::CheckRewindCheckpoint`),
/// including pre-turn invisible git workspace checkpoints across all engines.
pub const STRUCTURED_REWIND_CAPABILITY: &str = "structured-rewind-v1";

/// A node that reports live PTY dimensions (not stale startup dimensions) in
/// `MachineToHub::ExistingTerminals` on reconnect.
pub const LIVE_TERMINAL_SIZES_CAPABILITY: &str = "live-terminal-sizes-v1";

/// A node that can hibernate idle terminals (`HubToMachine::HibernateTerminal`) and wake
/// them on demand under their original `terminal_id` (`HubToMachine::WakeTerminal`).
pub const TERMINAL_HIBERNATE_CAPABILITY: &str = "terminal-hibernate-v1";

/// Hibernation lifecycle state of a Terminal Bot.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BotSleepState {
    #[default]
    Active,
    Hibernating,
    Hibernated,
    Waking,
    WakeFailed,
}

impl BotSleepState {
    pub fn as_str(self) -> &'static str {
        match self {
            BotSleepState::Active => "active",
            BotSleepState::Hibernating => "hibernating",
            BotSleepState::Hibernated => "hibernated",
            BotSleepState::Waking => "waking",
            BotSleepState::WakeFailed => "wake_failed",
        }
    }

    pub fn from_name(name: &str) -> Self {
        match name {
            "active" => BotSleepState::Active,
            "hibernating" => BotSleepState::Hibernating,
            "hibernated" => BotSleepState::Hibernated,
            "waking" => BotSleepState::Waking,
            "wake_failed" => BotSleepState::WakeFailed,
            _ => BotSleepState::Active,
        }
    }
}

/// One of the person's own recent agent sessions on a machine, from the agent's session
/// files, that no Offdesk terminal runs: started in their own terminal, or ended.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LocalSession {
    pub agent: RunAgent,
    pub session_id: String,
    pub cwd: String,
    /// What the person first said in it, one line (content level `conversation`).
    pub title: String,
    pub updated_at_ms: i64,
    /// An agent outside Offdesk has it open now: continuing it here would make two
    /// write the same session.
    pub open_elsewhere: bool,
}

/// Whether a string can be an agent's session id (a UUID, or Claude's ids).
pub fn is_session_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        && !id.starts_with('-')
}

/// Who said a conversation message.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AgentMessageRole {
    /// The person (what was typed or sent to the agent).
    User,
    /// The agent's reply.
    Agent,
    /// A tool the agent ran, in one line ("Bash: git status"); never its output.
    Tool,
}

/// One selectable option inside a coding agent's structured question (`AskUserQuestion` / `ask_question`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TranscriptQuestionOption {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// One structured question asked by a coding agent (e.g. Claude `AskUserQuestion` or
/// Antigravity `ask_question`), surfaced as an interactive card in Chat view.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TranscriptQuestion {
    pub question: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub header: Option<String>,
    #[serde(default)]
    pub multi_select: bool,
    #[serde(default)]
    pub options: Vec<TranscriptQuestionOption>,
}

/// Progress of one step of an agent's plan.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PlanStatus {
    #[default]
    Pending,
    InProgress,
    Completed,
}

/// One step of the plan an agent keeps (Claude `TodoWrite`, Codex `update_plan`,
/// Antigravity `update_steps`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PlanStep {
    pub title: String,
    #[serde(default)]
    pub status: PlanStatus,
}

/// One message of an agent run's conversation, read from the agent's session file.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentMessage {
    /// Stable and increasing within a session: "<byte offset>:<block>" of the file.
    pub id: String,
    pub role: AgentMessageRole,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at_ms: Option<i64>,
    /// Tool name when `role == AgentMessageRole::Tool` (e.g. `"Bash"`, `"Read"`, `"AskUserQuestion"`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_name: Option<String>,
    /// Structured questions when the tool call is an interactive question prompt.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub questions: Option<Vec<TranscriptQuestion>>,
    /// The agent's whole plan when the tool call is a plan update.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<Vec<PlanStep>>,
}

/// Token usage, context window occupancy, and rate-limit summary parsed from
/// the agent's local JSONL transcript (Claude Code, Codex CLI, Antigravity).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionUsageSummary {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_percent: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total_input_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total_output_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_read_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate_limit_primary_percent: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate_limit_secondary_percent: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate_limit_reset_at: Option<i64>,
}

/// Live execution state of one Antigravity Swarm worker, parsed from
/// `<brain>/<root_id>/.system_generated/swarm/members.json`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SwarmMemberState {
    Working,
    Idle,
    Stopped,
}

/// One non-coordinator Antigravity Swarm worker attached to a session.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SwarmMemberInfo {
    pub name: String,
    pub conversation_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub state: SwarmMemberState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activity: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activity_at_ms: Option<i64>,
}

/// One recent post from `<brain>/<root_id>/.system_generated/swarm/board.jsonl`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SwarmBoardPost {
    pub seq: u64,
    pub agent: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub time: Option<String>,
}

/// One thread or plan item parsed from `swarm/plan.json` (e.g. `threads` / `steps`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SwarmPlanThread {
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<String>,
}

/// Swarm-level overview metadata parsed from `members.json`, `plan.json`, and `board.jsonl`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct SwarmOverview {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goal: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub threads: Vec<SwarmPlanThread>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recent_posts: Vec<SwarmBoardPost>,
}

/// A run's conversation as the hub serves it (`GET /api/agent-runs/{id}/messages`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct AgentConversation {
    /// Oldest first: the last ones, or those after `after`.
    pub messages: Vec<AgentMessage>,
    /// Whether the node found the agent's session file at all.
    pub found: bool,
    /// Optional live model / context window / token usage summary.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<SessionUsageSummary>,
    /// `true` when the caller's `after` cursor was stale (file switch / rotation /
    /// large backlog) and `messages` is a fresh live tail that should replace prior items.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub reset: bool,
    /// Whether there may be messages before the first of these; `before` reads them. None:
    /// a read with `after`, or a node that can't read them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub has_earlier: Option<bool>,
    /// Active / observed Antigravity Swarm workers for this session, if any.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub swarm_members: Vec<SwarmMemberInfo>,
    /// Swarm-level overview (title, goal, recent board posts), if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub swarm_overview: Option<SwarmOverview>,
}

/// A message for a running agent (`POST /api/agent-runs/{id}/message`): typed into its
/// terminal and sent with Enter, as if the person typed it there.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct AgentRunMessage {
    pub text: String,
    /// The sending device, which must hold the machine's control lease.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
}

/// What an API token may do (docs/plans/2026-10-14-agent-runs-external-access.md, B1).
/// `Full` is everything a person can do: terminals, input, machines. The `runs:*`
/// scopes reach only agent runs.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum TokenScope {
    /// Read runs, their requests and history, as far as the content level shows.
    #[serde(rename = "runs:read")]
    RunsRead,
    /// Answer questions and input requests.
    #[serde(rename = "runs:answer")]
    RunsAnswer,
    /// Answer approvals: say yes to a command or tool call.
    #[serde(rename = "runs:approve")]
    RunsApprove,
    /// Start agents in the allowed folders, with a prompt.
    #[serde(rename = "runs:start")]
    RunsStart,
    /// Send a running agent a message: typed into its terminal with Enter.
    #[serde(rename = "runs:message")]
    RunsMessage,
    #[serde(rename = "full")]
    Full,
}

impl TokenScope {
    pub fn as_str(self) -> &'static str {
        match self {
            TokenScope::RunsRead => "runs:read",
            TokenScope::RunsAnswer => "runs:answer",
            TokenScope::RunsApprove => "runs:approve",
            TokenScope::RunsStart => "runs:start",
            TokenScope::RunsMessage => "runs:message",
            TokenScope::Full => "full",
        }
    }
}

/// How much of a run a scoped token sees. Terminal output is never shown at any level.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum ContentLevel {
    /// Status, progress counts, machine, agent, folder, times, label and reference.
    #[default]
    Metadata,
    /// Also what a request asks: its text, options and command.
    Requests,
    /// Also the agent's own notes and handover, the step it's on, and its session's title.
    Notes,
    /// Also the conversation: what the person and the agent said, and the tools it ran
    /// in one line each (from the agent's session file). Never terminal output.
    Conversation,
}

/// A scoped token's scopes and limits. A token without one (`None` in storage) is full.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct TokenAccess {
    pub scopes: Vec<TokenScope>,
    /// The machines it may reach; None: every machine except production ones.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machines: Option<Vec<String>>,
    /// Production machines too, when `machines` is None.
    #[serde(default)]
    pub include_production: bool,
    /// Where `runs:start` may start agents (and below); required with it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dirs: Option<Vec<String>>,
    /// The agents it may start; None: any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agents: Option<Vec<RunAgent>>,
    #[serde(default)]
    pub content: ContentLevel,
    /// At most this many starts in any hour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_starts_per_hour: Option<u32>,
    /// At most this many answers (and approvals) in any hour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_answers_per_hour: Option<u32>,
}

impl TokenAccess {
    pub fn is_full(&self) -> bool {
        self.scopes.contains(&TokenScope::Full)
    }

    pub fn allows(&self, scope: TokenScope) -> bool {
        self.is_full() || self.scopes.contains(&scope)
    }

    pub fn allows_machine(&self, machine_id: &str, production: bool) -> bool {
        match &self.machines {
            Some(machines) => machines.iter().any(|m| m == machine_id),
            None => self.include_production || !production,
        }
    }

    pub fn allows_agent(&self, agent: RunAgent) -> bool {
        self.agents.as_ref().is_none_or(|agents| agents.contains(&agent))
    }

    /// Checks a token's access as given when it's created: known scopes, and folders
    /// for `runs:start` that are absolute (or `~/…`) without `..`.
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.scopes.is_empty() {
            return Err("Choose what the token may do");
        }
        if self.allows(TokenScope::RunsStart) && !self.is_full() {
            let dirs = self.dirs.as_deref().unwrap_or_default();
            if dirs.is_empty() {
                return Err("A token that starts agents needs the folders it may start in");
            }
            if !dirs.iter().all(|dir| is_plain_dir(dir)) {
                return Err("Folders are absolute paths (or ~/…) without '..'");
            }
        }
        Ok(())
    }

    /// Whether `cwd` is inside one of the allowed folders, by its text: absolute (or
    /// `~/…`), no `..`. The node then checks real paths, which catches symlinks.
    pub fn allows_dir(&self, cwd: &str) -> bool {
        self.allows_dir_at(cwd, "")
    }

    /// [`Self::allows_dir`] on a machine whose home folder is `home`: `~` and `home`
    /// are the same folder there, so `/Users/me/code/x` is inside `~/code` and
    /// `~/code/x` inside `/Users/me/code`. An empty `home` (not known) compares text only.
    pub fn allows_dir_at(&self, cwd: &str, home: &str) -> bool {
        if !is_plain_dir(cwd) {
            return false;
        }
        let home = home.trim_end_matches('/');
        let expand = |path: &str| -> String {
            let path = path.trim_end_matches('/');
            if !home.starts_with('/') {
                return path.to_string();
            }
            if path == "~" {
                home.to_string()
            } else if let Some(rest) = path.strip_prefix("~/") {
                format!("{home}/{rest}")
            } else {
                path.to_string()
            }
        };
        let cwd = expand(cwd);
        self.dirs.as_deref().unwrap_or_default().iter().any(|dir| {
            let dir = expand(dir);
            dir.is_empty() || cwd == dir || cwd.starts_with(&format!("{dir}/"))
        })
    }
}

/// An absolute path (or `~`, `~/…`) with no `.` or `..` parts.
fn is_plain_dir(path: &str) -> bool {
    let rest = if path == "~" {
        ""
    } else if let Some(rest) = path.strip_prefix("~/") {
        rest
    } else if let Some(rest) = path.strip_prefix('/') {
        rest
    } else {
        return false;
    };
    !path.chars().any(char::is_control)
        && rest.split('/').all(|part| part != ".." && part != ".")
}

impl AgentStart {
    /// A prompt as it will be passed: line endings normalized to `\n`, trimmed; empty
    /// is none. Terminal controls (ESC, NUL, paste markers) are refused, and so is a
    /// leading `-`, which the agent's CLI would read as an option.
    pub fn normalize_prompt(text: &str) -> Result<Option<String>, &'static str> {
        let text = text.replace("\r\n", "\n").replace('\r', "\n");
        let text = text.trim();
        if text.is_empty() {
            return Ok(None);
        }
        if text.len() > MAX_START_PROMPT_BYTES {
            return Err("The prompt is too long (32 KB at most)");
        }
        if text.chars().any(|c| c.is_control() && c != '\n' && c != '\t') {
            return Err("The prompt contains control characters");
        }
        if text.starts_with('-') {
            return Err("The prompt can't start with '-'");
        }
        Ok(Some(text.to_string()))
    }

    /// A label or external reference: one line, trimmed, at most 200 characters.
    pub fn normalize_label(text: &str) -> Result<Option<String>, &'static str> {
        let text = text.trim();
        if text.is_empty() {
            return Ok(None);
        }
        if text.chars().count() > MAX_START_LABEL_CHARS || text.chars().any(char::is_control) {
            return Err("Labels and references are one line of at most 200 characters");
        }
        Ok(Some(text.to_string()))
    }

    /// Safe CLI option value (model id or effort level): ASCII letters, digits, and
    /// `- _ . [ ] : /`, max 128 chars, never starting with `-`.
    pub fn normalize_cli_token(text: &str) -> Result<Option<String>, &'static str> {
        let text = text.trim();
        if text.is_empty() {
            return Ok(None);
        }
        if text.len() > 128
            || text.starts_with('-')
            || !text.bytes().all(|b| {
                b.is_ascii_alphanumeric()
                    || matches!(b, b'-' | b'_' | b'.' | b'[' | b']' | b':' | b'/')
            })
        {
            return Err("Invalid model or effort identifier");
        }
        Ok(Some(text.to_string()))
    }

    /// Checks everything a node relies on: a known agent and mode, a run id that's a
    /// UUID, and a prompt and reference as `normalize_*` leaves them.
    pub fn validate(&self) -> Result<(), &'static str> {
        if !matches!(
            self.agent,
            RunAgent::Claude | RunAgent::Codex | RunAgent::Antigravity
        ) {
            return Err("Only claude, codex, and antigravity can be started");
        }
        if uuid::Uuid::parse_str(&self.run_id).is_err() {
            return Err("Invalid run id");
        }
        if let Some(mode) = self.permission_mode {
            mode.args(self.agent)?;
        }
        if self.resume.as_deref().is_some_and(|id| !is_session_id(id)) {
            return Err("Invalid session id");
        }
        if let Some(parent) = &self.fork_of {
            if !is_session_id(parent) {
                return Err("Invalid terminal id");
            }
            if self.agent == RunAgent::Antigravity {
                return Err("Antigravity can't branch a conversation");
            }
        }
        if let Some(model) = &self.model {
            if Self::normalize_cli_token(model)?.as_deref() != Some(model.as_str()) {
                return Err("Invalid model identifier");
            }
        }
        if let Some(effort) = &self.effort {
            if Self::normalize_cli_token(effort)?.as_deref() != Some(effort.as_str()) {
                return Err("Invalid effort identifier");
            }
        }
        if let Some(prompt) = &self.prompt {
            if Self::normalize_prompt(prompt)?.as_deref() != Some(prompt.as_str()) {
                return Err("The prompt isn't normalized");
            }
        }
        if let Some(reference) = &self.external_ref {
            if Self::normalize_label(reference)?.as_deref() != Some(reference.as_str()) {
                return Err("The reference isn't normalized");
            }
        }
        if let Some(sandbox) = &self.sandbox {
            sandbox.validate()?;
            // Only Claude can be kept out of the rest of the disk (`--restricted` and its
            // sandbox's reads); Codex's sandbox still reads everywhere, the hub's key too
            if self.agent != RunAgent::Claude {
                return Err("A shared Bot runs Claude");
            }
            if self.bot || self.manager || self.worktree || self.fork_of.is_some() {
                return Err("A shared Bot's session is a plain conversation");
            }
            // Locked down means the agent asks: never a mode that skips that
            if !matches!(
                self.permission_mode,
                None | Some(AgentPermissionMode::Ask | AgentPermissionMode::AcceptEdits)
            ) {
                return Err("A shared Bot's session asks before acting");
            }
        }
        Ok(())
    }
}

/// The Claude Code hook events Offdesk listens to (`offdesk agents hooks install`, and
/// the settings a node passes to a Claude it starts).
pub const CLAUDE_HOOK_EVENTS: [&str; 8] = [
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PermissionRequest",
    "PostToolUse",
    "PostToolUseFailure",
    "Notification",
    "Stop",
];

/// A path as one shell word: bare when it's only safe characters, else single-quoted.
pub fn shell_word(path: &str) -> String {
    if cfg!(windows) {
        return windows_hook_word(path);
    }
    posix_shell_word(path)
}

fn posix_shell_word(path: &str) -> String {
    if !path.is_empty() && path.chars().all(|c| c.is_ascii_alphanumeric() || "/._-+".contains(c)) {
        path.to_string()
    } else {
        format!("'{}'", path.replace('\'', "'\\''"))
    }
}

/// A Windows path as a hook command's program. Agents run hooks through Git
/// Bash, cmd.exe or PowerShell: with forward slashes a plain path means the
/// same to all three; one with a space is double-quoted, which bash and cmd
/// read (`"C:/Users/Jo Doe/…/offdesk.exe"`).
fn windows_hook_word(path: &str) -> String {
    let path = path.replace('\\', "/");
    if !path.is_empty() && path.chars().all(|c| c.is_ascii_alphanumeric() || "/._-+:".contains(c)) {
        path
    } else if !path.contains(['"', '%', '$', '`', '!']) {
        format!("\"{path}\"")
    } else {
        posix_shell_word(&path)
    }
}

/// The hook command Claude Code runs for `event`; `cli` is the `offdesk` program.
pub fn claude_hook_command(cli: &str, event: &str) -> String {
    format!("{} hook claude {event}", shell_word(cli))
}

/// Whether a Claude Code hook handler is one of Offdesk's.
pub fn is_offdesk_claude_hook(handler: &serde_json::Value) -> bool {
    handler
        .get("command")
        .and_then(serde_json::Value::as_str)
        .is_some_and(|command| command.contains(" hook claude ") && command.contains("offdesk"))
}

/// One hook group per event in `CLAUDE_HOOK_EVENTS`, running `offdesk hook claude <event>`.
pub fn claude_hook_groups(cli: &str) -> Vec<(&'static str, serde_json::Value)> {
    CLAUDE_HOOK_EVENTS
        .iter()
        .map(|event| {
            (
                *event,
                serde_json::json!({
                    "hooks": [{ "type": "command", "command": claude_hook_command(cli, event), "timeout": 5 }]
                }),
            )
        })
        .collect()
}

/// The Antigravity (`agy`) hook events Offdesk listens to (`offdesk agents hooks install`).
/// `PreToolUse` is intentionally omitted because Antigravity requires a permission
/// `decision` on stdout and Offdesk hooks never make permission decisions.
pub const ANTIGRAVITY_HOOK_EVENTS: [&str; 4] = [
    "SessionStart",
    "PreInvocation",
    "PostToolUse",
    "Stop",
];

/// The hook command Antigravity runs for `event`; `cli` is the `offdesk` program.
pub fn antigravity_hook_command(cli: &str, event: &str) -> String {
    format!("{} hook antigravity {event}", shell_word(cli))
}

/// The `"offdesk"` named hook entry for Antigravity's `~/.gemini/config/hooks.json`.
/// `PostToolUse` uses the grouped `{ matcher, hooks }` wrapper; the other events are flat.
pub fn antigravity_hooks_entry(cli: &str) -> serde_json::Value {
    let handler = |event: &str| {
        serde_json::json!({
            "type": "command",
            "command": antigravity_hook_command(cli, event),
            "timeout": 5,
        })
    };
    serde_json::json!({
        "SessionStart": [handler("SessionStart")],
        "PreInvocation": [handler("PreInvocation")],
        "PostToolUse": [{
            "matcher": "*",
            "hooks": [handler("PostToolUse")],
        }],
        "Stop": [handler("Stop")],
    })
}

/// One selectable model reported directly by a coding agent CLI on a machine.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AgentModelOption {
    /// CLI model identifier (e.g. `"claude-opus-5-5"`, `"gemini-4-neon"`, `"gpt-6.3-astra"`).
    pub id: String,
    /// Full display label (e.g. `"Opus 5.5"`, `"Gemini 4 Neon"`, `"GPT-6.3-Astra"`).
    pub label: String,
    /// Optional short label for compact controls (e.g. `"Opus 5.5"`, `"4 Neon"`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub short_label: Option<String>,
    /// Supported reasoning effort levels for this model, in order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub efforts: Vec<String>,
    /// Default reasoning effort level for this model, if known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_effort: Option<String>,
}

/// A coding agent CLI a node found, for choosing what to start.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct InstalledAgent {
    pub agent: RunAgent,
    /// What `<agent> --version` printed (first line), when it answered.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Live models & effort levels discovered directly from this CLI on the machine.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub models: Vec<AgentModelOption>,
}

/// One rate-limit / quota window for a coding agent's LLM account (e.g. 5-hour or 7-day).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ModelUsageBucket {
    /// Short identifier, e.g. `"5h"`, `"7d"`, `"gemini-5h"`, `"gemini-weekly"`.
    pub id: String,
    /// Human-readable label, e.g. `"5h"`, `"7d"`, `"Gemini · 5h"`.
    pub label: String,
    /// Remaining quota percentage in `0.0..=100.0`.
    pub remaining_percent: f64,
    /// Optional model group name (e.g. `"Gemini Models"`, `"Claude and GPT models"`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// Optional window identifier (`"5h"`, `"7d"`, `"weekly"`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window: Option<String>,
    /// Optional ISO-8601 UTC timestamp when this window resets.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resets_at: Option<String>,
}

/// Remaining LLM quota snapshot for one coding agent CLI on a machine.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ProviderModelUsage {
    /// Which coding agent (`claude`, `codex`, `antigravity`).
    pub agent: RunAgent,
    /// Account email or identifier if known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    /// Subscription / plan tier label if known (e.g. `"Ultra"`, `"Plus"`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<String>,
    /// Remaining quota windows (5h, 7d, model groups).
    #[serde(default)]
    pub buckets: Vec<ModelUsageBucket>,
    /// Optional extra credits balance string (e.g. Codex credits balance).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credits_balance: Option<String>,
    /// Where the reading came from (`"live"`, `"cache"`, `"session_log"`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    /// Non-fatal status/error note when unavailable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// Unix epoch ms when this provider's data was last updated.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at_ms: Option<i64>,
    /// Installed CLI version on this machine (e.g. `"2.1.307"`, `"0.122.0"`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cli_version: Option<String>,
    /// Latest published CLI version known by the hub (when available from public registry).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub latest_cli_version: Option<String>,
    /// Number of currently open/active agent runs on this machine using this CLI.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_session_count: Option<u32>,
}

/// Aggregated LLM remaining usage snapshot reported by one machine.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MachineModelUsage {
    #[serde(default)]
    pub providers: Vec<ProviderModelUsage>,
    /// Unix epoch ms when the node collected this snapshot.
    pub collected_at_ms: i64,
}

/// Machine-tagged snapshot used in Hub REST responses.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MachineModelUsageSnapshot {
    pub machine_id: String,
    pub machine_name: String,
    pub online: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<MachineModelUsage>,
}

/// Lifecycle stage of a remote Hub or Node self-upgrade.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UpgradeStage {
    Downloading,
    Installing,
    Restarting,
    Completed,
    Failed,
}

/// Where the node listens for agents' hooks and reports (`offdesk hook`, `offdesk run`):
/// a Unix socket in the config directory, readable only by its user.
pub fn agent_socket_path() -> std::path::PathBuf {
    agent_socket_path_in(&config_dir(), &std::env::temp_dir())
}

/// Unix socket paths are limited to about 104 bytes (macOS): a config directory too
/// deep for it gets a socket in `temp` named after it, the same for the node and CLI.
pub fn agent_socket_path_in(config: &std::path::Path, temp: &std::path::Path) -> std::path::PathBuf {
    const MAX_SOCKET_PATH: usize = 100;
    let path = config.join("agent.sock");
    if path.as_os_str().len() < MAX_SOCKET_PATH {
        return path;
    }
    // FNV-1a: stable across builds, unlike the std hasher
    let hash = config
        .as_os_str()
        .as_encoded_bytes()
        .iter()
        .fold(0xcbf2_9ce4_8422_2325u64, |hash, byte| (hash ^ u64::from(*byte)).wrapping_mul(0x0100_0000_01b3));
    temp.join(format!("offdesk-agent-{hash:016x}.sock"))
}

/// One line a hook or report writes to the node's agent socket. The node finds the
/// terminal from `$OFFDESK_TERMINAL_ID` (native terminals, which have no tmux) or from the
/// tmux pane the agent runs in, so agents need no token.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LocalAgentReport {
    /// `$OFFDESK_TERMINAL_ID` of the agent's process: the id of the node's terminal it runs
    /// in. Native-backend terminals have no tmux pane, so this is all they can say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal_id: Option<String>,
    /// `$TMUX_PANE` of the agent's process, e.g. "%12" (empty outside tmux).
    #[serde(default)]
    pub tmux_pane: String,
    /// The tmux socket from `$TMUX`, so a pane of another tmux server (with the same
    /// pane number) is never taken for one of the node's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tmux_socket: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<RunAgent>,
    pub source: String,
    pub signal: AgentSignal,
}

/// The node lists and edits its coding agents' own MCP servers
/// (`HubToMachine::McpServers`): Claude Code's user scope and Codex's config.toml.
pub const MCP_SERVERS_CAPABILITY: &str = "mcp-servers-v1";
/// The node can sign Claude Code in to an MCP server for an app on another device
/// (`McpServersOp::LoginStart` / `LoginFinish`).
pub const MCP_LOGIN_CAPABILITY: &str = "mcp-login-v1";
/// The node can change a server's address or command, turn it off and on
/// (`McpServersOp::Edit` / `SetEnabled`), sign in again from scratch
/// (`LoginStart::fresh`), and reports a server that moved (`McpServerEntry::moved_to`).
pub const MCP_EDIT_CAPABILITY: &str = "mcp-edit-v1";

/// The node discovers installed skills on the machine and syncs per-Bot enabled
/// skills into a Bot's workspace (`HubToMachine::ListMachineSkills` / `SyncBotSkills`).
pub const BOT_SKILLS_CAPABILITY: &str = "bot-skills-v1";

/// The node keeps live `AcpManager` agent sessions running across brief Hub WS
/// disconnects, buffers their outbound events in memory, replays them on
/// reconnect, and reports still-live sessions via `MachineToHub::ExistingAgentSessions`.
pub const AGENT_SESSION_KEEPALIVE_CAPABILITY: &str = "agent-session-keepalive-v1";

/// The node supports native non-destructive mid-turn steering (`promptSteers`
/// for Antigravity ACP, `priority: "now"/"next"` for Claude stream-json, and
/// `turn/steer` for Codex app-server) when `HubToMachine::AgentSessionPrompt`
/// arrives while a turn is active, without requiring destructive
/// `AgentSessionCancel` first.
pub const AGENT_NATIVE_STEER_CAPABILITY: &str = "agent-native-steer-v1";

/// Longest Bot skill folder name accepted for workspace sync.
pub const BOT_SKILL_NAME_MAX: usize = 128;

/// Validates that a skill name is a safe single path segment (no traversal,
/// path separators, drive specifiers, hidden dotfiles, or control characters).
pub fn is_safe_skill_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= BOT_SKILL_NAME_MAX
        && name.trim() == name
        && !name.starts_with('.')
        && !name.contains("..")
        && name
            .chars()
            .all(|c| !c.is_control() && c != '/' && c != '\\' && c != ':' && c != '\0')
}

/// One installed skill discovered on a machine (folder containing `SKILL.md`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MachineSkillInfo {
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub source_path: String,
    /// Root scope where the skill was discovered (`"agents"`, `"claude"`, `"gemini"`).
    #[serde(default)]
    pub scope: String,
}

/// One skill enabled for a Bot to be synced into its workspace.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BotSkillSyncEntry {
    pub name: String,
    pub source_path: String,
}

/// How an MCP server is reached.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum McpTransport {
    Stdio,
    Http,
    Sse,
}

/// An MCP server to add to an agent's own config, as the person typed it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct McpServerSpec {
    pub transport: McpTransport,
    /// The command to start (stdio).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub args: Vec<String>,
    /// Environment of the command (stdio).
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub env: std::collections::BTreeMap<String, String>,
    /// The server's address (http, sse).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// Request headers (http, sse), e.g. Authorization.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub headers: std::collections::BTreeMap<String, String>,
}

/// Longest MCP server name; it becomes part of the agent's tool names.
pub const MCP_SERVER_NAME_MAX: usize = 64;

/// An MCP server's name: letters, digits, - and _ (what both agents accept).
pub fn is_mcp_server_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MCP_SERVER_NAME_MAX
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

impl McpServerSpec {
    /// Refuses what an agent couldn't start: no command for stdio, no http(s) address
    /// otherwise, odd environment or header names, SSE for Codex (it only speaks HTTP).
    pub fn validate(&self, agent: RunAgent) -> Result<(), &'static str> {
        let word = |k: &str| {
            !k.is_empty()
                && k.len() <= 128
                && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        };
        match self.transport {
            McpTransport::Stdio => {
                if self.command.as_deref().is_none_or(|c| c.trim().is_empty()) {
                    return Err("A stdio server needs a command");
                }
                if !self.env.keys().all(|k| word(k)) {
                    return Err("An environment variable's name is letters, digits, - and _");
                }
            }
            McpTransport::Http | McpTransport::Sse => {
                let url = self.url.as_deref().unwrap_or("").trim();
                if !(url.starts_with("https://") || url.starts_with("http://")) {
                    return Err("The server's address starts with https:// or http://");
                }
                if !self.headers.keys().all(|k| word(k)) {
                    return Err("A header's name is letters, digits, - and _");
                }
                if self.transport == McpTransport::Sse && agent == RunAgent::Codex {
                    return Err("Codex only connects to HTTP servers, not SSE");
                }
            }
        }
        if !matches!(agent, RunAgent::Claude | RunAgent::Codex) {
            return Err("Only Claude Code and Codex servers can be managed here");
        }
        Ok(())
    }
}

/// What the app asks the node to do with its agents' MCP servers.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum McpServersOp {
    /// Read the servers from the agents' config files.
    List,
    /// List, and ask Claude Code which of its servers connect (`claude mcp list`).
    Check,
    Add {
        agent: RunAgent,
        name: String,
        server: McpServerSpec,
    },
    Remove { agent: RunAgent, name: String },
    /// Change where a server is: its address (http, sse) or its command line (stdio).
    /// Its keys (environment, headers) are kept.
    Edit {
        agent: RunAgent,
        name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        url: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        command: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        args: Option<Vec<String>>,
    },
    /// Turn a server off (new sessions don't load it) or back on, keeping its config.
    SetEnabled {
        agent: RunAgent,
        name: String,
        enabled: bool,
    },
    /// Start signing the agent in to an OAuth server (`claude mcp login --no-browser`):
    /// answered with `McpServersSnapshot::login`. The agent then waits, a few minutes,
    /// for the browser to come back to `http://localhost:<port>/callback`.
    LoginStart {
        agent: RunAgent,
        name: String,
        /// Forget the stored sign-in first (`claude mcp logout`): an expired or
        /// refused token, or a server whose address changed.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        fresh: bool,
    },
    /// The address the browser came back to, wherever it was opened (a phone, another
    /// computer): the node hands it to the waiting agent on this machine.
    LoginFinish { login_id: String, callback_url: String },
}

/// A sign-in waiting for the browser (`McpServersOp::LoginStart`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct McpLoginStarted {
    pub login_id: String,
    /// The authorization page to open.
    pub auth_url: String,
    /// The port of `http://localhost:<port>/callback`, where the browser comes back.
    pub port: u16,
    /// How long the agent waits, in seconds.
    pub expires_in: u64,
}

/// Whether a server answered the last check.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum McpServerHealth {
    Connected,
    NeedsAuth,
    Failed,
    #[serde(other)]
    Unknown,
}

/// One server in an agent's config. Environment and header values are never sent:
/// they're usually keys; only their names are.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct McpServerEntry {
    pub name: String,
    pub transport: McpTransport,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub args: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub env_keys: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub header_keys: Vec<String>,
    /// Off: new sessions don't load it. Codex keeps `enabled = false` in its config;
    /// a Claude Code server that is off is kept aside by the node until turned on.
    pub enabled: bool,
    /// Set by `Check` (Claude Code only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub health: Option<McpServerHealth>,
    /// Why it failed, as the agent put it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Set by `Check` for a remote server whose own metadata (RFC 9728 protected
    /// resource, or a permanent redirect) names another address: where it lives now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub moved_to: Option<String>,
}

/// One agent's servers on the machine.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct McpAgentServers {
    pub agent: RunAgent,
    /// Whether the agent's CLI is on the machine.
    pub installed: bool,
    pub servers: Vec<McpServerEntry>,
    /// The config couldn't be read (the list is then empty).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// The node's answer to `HubToMachine::McpServers`: every agent's servers after the op.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct McpServersSnapshot {
    pub agents: Vec<McpAgentServers>,
    /// Whether health was checked this time.
    #[serde(default)]
    pub checked: bool,
    /// For `LoginStart`: the sign-in it started.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub login: Option<McpLoginStarted>,
}

/// The coding agent of an agent run: a CLI in a terminal (docs/plans/2026-10-14-agent-runs.md).
/// Distinct from `AgentKind`, which names ACP adapters.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum RunAgent {
    Claude,
    Codex,
    Antigravity,
    /// An agent added by a newer hub or node, so older peers still read the run.
    #[serde(other)]
    Other,
}

impl RunAgent {
    pub fn as_str(self) -> &'static str {
        match self {
            RunAgent::Claude => "claude",
            RunAgent::Codex => "codex",
            RunAgent::Antigravity => "antigravity",
            RunAgent::Other => "other",
        }
    }

    pub fn from_name(name: &str) -> RunAgent {
        match name {
            "claude" => RunAgent::Claude,
            "codex" => RunAgent::Codex,
            "antigravity" | "agy" => RunAgent::Antigravity,
            _ => RunAgent::Other,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AgentRunStatus {
    Starting,
    Working,
    /// A request (approval, question, input) waits on a person.
    Waiting,
    /// A turn ended; the agent waits for its next instruction. Not finished.
    Idle,
    /// The agent process exited (or reported it finished).
    Done,
    Error,
    /// Its terminal closed or its machine went away; state unknown.
    Gone,
    #[serde(other)]
    Other,
}

impl AgentRunStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            AgentRunStatus::Starting => "starting",
            AgentRunStatus::Working => "working",
            AgentRunStatus::Waiting => "waiting",
            AgentRunStatus::Idle => "idle",
            AgentRunStatus::Done => "done",
            AgentRunStatus::Error => "error",
            AgentRunStatus::Gone => "gone",
            AgentRunStatus::Other => "other",
        }
    }

    pub fn from_name(name: &str) -> AgentRunStatus {
        match name {
            "starting" => AgentRunStatus::Starting,
            "working" => AgentRunStatus::Working,
            "waiting" => AgentRunStatus::Waiting,
            "idle" => AgentRunStatus::Idle,
            "done" => AgentRunStatus::Done,
            "error" => AgentRunStatus::Error,
            "gone" => AgentRunStatus::Gone,
            _ => AgentRunStatus::Other,
        }
    }

    /// Done, Error and Gone end a run.
    pub fn ends_run(self) -> bool {
        matches!(self, AgentRunStatus::Done | AgentRunStatus::Error | AgentRunStatus::Gone)
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AgentRequestKind {
    /// Whether to run a tool or command.
    Approval,
    /// A question the agent asked, usually with options.
    Question,
    /// The agent stopped for free-form input.
    Input,
    #[serde(other)]
    Other,
}

impl AgentRequestKind {
    pub fn as_str(self) -> &'static str {
        match self {
            AgentRequestKind::Approval => "approval",
            AgentRequestKind::Question => "question",
            AgentRequestKind::Input => "input",
            AgentRequestKind::Other => "other",
        }
    }

    pub fn from_name(name: &str) -> AgentRequestKind {
        match name {
            "approval" => AgentRequestKind::Approval,
            "question" => AgentRequestKind::Question,
            "input" => AgentRequestKind::Input,
            _ => AgentRequestKind::Other,
        }
    }
}

/// Something a run waits on a person for.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentRunRequest {
    pub id: String,
    pub kind: AgentRequestKind,
    /// The question or command, when its source gives one. Screen recognition never
    /// does (terminal text stays out of the status protocol).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<AgentQuestionOption>,
    /// Where it was recognized: "screen", "hooks", or FOLDER_TRUST_SOURCE for Claude
    /// Code's folder trust prompt; later "acp", "report".
    pub source: String,
    pub created_at_ms: i64,
    /// When a person's answer was typed into the terminal. The request stays open
    /// until the agent's own signals (hooks, the screen) show it moved on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answer_sent_at_ms: Option<i64>,
}

/// How far along a run is, from the agent's own task list.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AgentRunProgress {
    pub done: u32,
    pub total: u32,
    /// The step in progress, when the agent names it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AgentReportKind {
    /// Progress worth telling a person.
    Note,
    /// It stopped and needs help.
    Blocked,
    /// It finished items of its task's checklist: the text is the items, one per line,
    /// each a number from the list or words from the item (OFF-193).
    Check,
    /// It says the work is finished.
    Finished,
    #[serde(other)]
    Other,
}

impl AgentReportKind {
    pub fn as_str(self) -> &'static str {
        match self {
            AgentReportKind::Note => "note",
            AgentReportKind::Blocked => "blocked",
            AgentReportKind::Check => "check",
            AgentReportKind::Finished => "finished",
            AgentReportKind::Other => "other",
        }
    }

    pub fn from_name(name: &str) -> AgentReportKind {
        match name {
            "note" => AgentReportKind::Note,
            "blocked" => AgentReportKind::Blocked,
            "check" => AgentReportKind::Check,
            "finished" => AgentReportKind::Finished,
            _ => AgentReportKind::Other,
        }
    }
}

/// The latest thing a run's agent reported about itself (`offdesk run note|blocked|done`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentRunReport {
    pub kind: AgentReportKind,
    pub text: String,
    /// A link it handed over, e.g. a pull request. Stored as given; never fetched.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    pub at_ms: i64,
}

/// What a running agent says about itself, through its hooks or its own report
/// (`offdesk hook …`, `offdesk run …`), via the node's local socket.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "signal", rename_all = "snake_case")]
pub enum AgentSignal {
    /// It's working (a prompt arrived, a tool runs, a request was answered).
    Working,
    /// A turn ended; it waits for its next instruction.
    Idle,
    /// It waits on a person: an approval, a question (often with options), or input.
    Waiting {
        request: AgentRequestKind,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        prompt: Option<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        options: Vec<AgentQuestionOption>,
    },
    /// Its task list changed.
    Progress(AgentRunProgress),
    /// A note, that it's blocked, or that it finished.
    Report {
        kind: AgentReportKind,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        link: Option<String>,
    },
    /// A command it ran is worth a line in its Bot's work item: tests, a build, a pull
    /// request, a screenshot. Says nothing about the run's state.
    Milestone {
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        link: Option<String>,
    },
    /// A signal a newer node knows.
    #[serde(other)]
    Other,
}

/// One agent process's life in one terminal: a run (docs/plans/2026-10-14-agent-runs.md).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentRunInfo {
    pub id: String,
    pub machine_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal_id: Option<String>,
    pub agent: RunAgent,
    pub cwd: String,
    pub status: AgentRunStatus,
    /// The open request, while the run is Waiting.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request: Option<AgentRunRequest>,
    /// From the agent's task list, when its hooks report it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub progress: Option<AgentRunProgress>,
    /// The latest note, blocked or finished report from the agent itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report: Option<AgentRunReport>,
    /// The name it was started with (`POST /api/agent-runs`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// The starter's own reference (an issue, a task).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_ref: Option<String>,
    /// The id of the task `external_ref` names, once it's known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    /// What the agent calls its session while it runs: its terminal's title as the agent
    /// set it (Claude Code names the conversation). How to tell runs apart that weren't
    /// started with a label.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Parent run id when spawned as a child worker in an orchestration.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_run_id: Option<String>,
    /// Orchestration id when this run belongs to a multi-agent orchestration.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orchestration_id: Option<String>,
    /// Optional worker role within an orchestration (e.g. "planner", "implementer", "verifier").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    pub started_at_ms: i64,
    pub updated_at_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BrowserStateSnapshot {
    pub snapshot_seq: u64,
    pub last_focused_terminal_id: Option<String>,
    pub machines: Vec<MachineInfo>,
    pub terminals: Vec<TerminalInfo>,
    pub workspace_groups: Vec<WorkspaceGroupInfo>,
    #[serde(default)]
    pub spaces: Vec<SpaceInfo>,
    pub workspace_layouts: Vec<WorkspaceLayoutInfo>,
    pub machine_stats: Vec<MachineStatsSnapshot>,
    pub control_leases: Vec<ControlLeaseSnapshot>,
    #[serde(default)]
    pub agent_sessions: Vec<AgentSessionInfo>,
    /// session_id → last_seen_seq for the requesting user (cross-device read sync).
    #[serde(default)]
    pub agent_session_seen: HashMap<String, u64>,
    /// Live agent browsers on the user's online machines.
    #[serde(default)]
    pub agent_browsers: Vec<AgentBrowserInfo>,
    /// Agent runs on the user's machines: open ones and those ended in the last day.
    #[serde(default)]
    pub agent_runs: Vec<AgentRunInfo>,
    /// Side chats (支线对话): conversations branched off another one, with their state.
    #[serde(default)]
    pub side_chats: Vec<SideChatInfo>,
}

/// Where a side chat stands. The agent in it may only move it to `Review` (it says it's
/// done) or back to `Active`; only the person makes it `Done`.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SideChatState {
    #[default]
    Active,
    /// The agent says it's done and waits for the person to confirm.
    Review,
    /// The person confirmed: the side chat folds away under its conversation.
    Done,
}

impl SideChatState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Review => "review",
            Self::Done => "done",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "active" => Some(Self::Active),
            "review" => Some(Self::Review),
            "done" => Some(Self::Done),
            _ => None,
        }
    }
}

/// A side chat (支线对话): the terminal it runs in, the conversation it branched off,
/// and where it stands.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SideChatInfo {
    pub terminal_id: String,
    pub parent_terminal_id: String,
    #[serde(default)]
    pub state: SideChatState,
    /// What the agent says it delivered, when it moved the side chat to review.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    /// Optional title snapshot from `terminal_sessions` so hibernated/offline done side
    /// chats remain identifiable in the sidebar history drawer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Optional machine id snapshot from `terminal_sessions`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine_id: Option<String>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

/// `PATCH /api/side-chats/{terminal_id}`: the agent in the side chat (its own only) or the
/// person. A title is short enough for a phone's list row.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct SideChatUpdate {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<SideChatState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
}

/// A side chat's title: what it's for, short enough for a phone's list row: at most this
/// many CJK characters, or twice as many letters (each CJK character takes two columns).
pub const SIDE_CHAT_TITLE_MAX: usize = 12;

// ── Hub → Machine messages ──

/// One agent browser = one tab of the node's headless Chromium.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct AgentBrowserInfo {
    pub id: String,
    /// Filled in by the hub; the node leaves it unset.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine_id: Option<String>,
    pub url: String,
    pub title: String,
    /// Terminal the browser was opened from (set by `offdesk browser open`
    /// when it runs inside an offdesk terminal on the same machine).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opener_terminal_id: Option<String>,
    /// Who drives the page. Owned by the hub (the node never sets it).
    #[serde(default)]
    pub controller: AgentBrowserController,
    /// While `controller` is `Human`: the viewer device that took control.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub controller_device_id: Option<String>,
    /// While `controller` is `Human`: when it took control (ms since epoch).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub controller_since: Option<i64>,
    /// The agent is asking a person for help; cleared when a person hands
    /// control back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handoff: Option<AgentBrowserHandoff>,
    /// The agent took control back from a person (or from a pending
    /// handoff). Owned by the hub; cleared when a person takes control.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reclaimed: Option<AgentBrowserReclaim>,
    /// The browser whose page opened this one (a popup or a `target=_blank`
    /// link). Set by the node.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opener_browser_id: Option<String>,
    /// The tab lives in its own isolated browser context (opened with
    /// `--private`). Set by the node; absent from older nodes.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub private: bool,
    /// Back / forward / loading state for the toolbar. Set by the node;
    /// absent from older nodes, which cannot navigate for a person.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nav: Option<AgentBrowserNav>,
    /// A JavaScript dialog the page is waiting on. Set by the node.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dialog: Option<AgentBrowserDialog>,
    /// The viewport the page is laid out for. Set by the node; absent from
    /// older nodes, which only know the desktop one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<AgentBrowserView>,
}

/// How a page is laid out. `Mobile` only ever lasts while a person controls
/// the browser: agents count on the desktop viewport.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AgentBrowserView {
    #[default]
    Desktop,
    Mobile,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct AgentBrowserNav {
    pub can_go_back: bool,
    pub can_go_forward: bool,
    /// The main frame is loading.
    pub loading: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AgentBrowserDialogKind {
    Alert,
    Confirm,
    Prompt,
    /// "Leave site?": accepting leaves, dismissing stays.
    Beforeunload,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentBrowserDialog {
    pub kind: AgentBrowserDialogKind,
    pub message: String,
    /// What a `prompt` is prefilled with.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub default_prompt: String,
}

/// Longest dialog message the node reports.
pub const AGENT_BROWSER_MAX_DIALOG_MESSAGE: usize = 2_000;
/// Longest URL a person can navigate to.
pub const AGENT_BROWSER_MAX_URL: usize = 8_192;

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AgentBrowserController {
    #[default]
    Agent,
    Human,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentBrowserHandoff {
    pub reason: String,
    /// ms since epoch
    pub requested_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentBrowserReclaim {
    pub reason: String,
    /// ms since epoch
    pub at: i64,
    /// The device that lost control, when a person had it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
}

/// CSS viewport of every agent browser; input coordinates live in it.
pub const AGENT_BROWSER_VIEWPORT_WIDTH: u32 = 1280;
pub const AGENT_BROWSER_VIEWPORT_HEIGHT: u32 = 800;
/// CSS viewport of `AgentBrowserView::Mobile`. It fits inside the desktop one,
/// so the window never has to grow and input clamping holds for both.
pub const AGENT_BROWSER_MOBILE_VIEWPORT_WIDTH: u32 = 390;
pub const AGENT_BROWSER_MOBILE_VIEWPORT_HEIGHT: u32 = 720;
/// Longest `text` input event accepted.
pub const AGENT_BROWSER_MAX_INPUT_TEXT: usize = 10_000;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MouseAction {
    Move,
    Down,
    Up,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MouseButton {
    Left,
    Middle,
    Right,
    #[default]
    None,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum KeyAction {
    Down,
    Up,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NavAction {
    Back,
    Forward,
    Reload,
    Stop,
    /// Load `url`.
    Goto,
}

fn one() -> u32 {
    1
}

/// A human's input to an agent browser (from a viewer). Coordinates are CSS
/// px in the 1280x800 viewport; `modifiers` is the CDP bitmask
/// (Alt 1, Ctrl 2, Meta 4, Shift 8).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AgentBrowserInputEvent {
    Mouse {
        action: MouseAction,
        x: f64,
        y: f64,
        #[serde(default)]
        button: MouseButton,
        #[serde(default)]
        buttons: u32,
        #[serde(default = "one")]
        click_count: u32,
        #[serde(default)]
        modifiers: u32,
    },
    Wheel {
        x: f64,
        y: f64,
        #[serde(default)]
        delta_x: f64,
        #[serde(default)]
        delta_y: f64,
        #[serde(default)]
        modifiers: u32,
    },
    /// A browser `KeyboardEvent`.
    Key {
        action: KeyAction,
        key: String,
        #[serde(default)]
        code: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text: Option<String>,
        #[serde(default)]
        modifiers: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        key_code: Option<u32>,
    },
    /// Insert text as is (IME commit, paste).
    Text { text: String },
    /// The toolbar: back, forward, reload, stop, or load `url` (`goto`).
    Navigate {
        action: NavAction,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        url: Option<String>,
    },
    /// Answer the JavaScript dialog the page is showing.
    Dialog {
        accept: bool,
        /// The answer to a `prompt`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        prompt_text: Option<String>,
    },
}

impl AgentBrowserInputEvent {
    /// Clamp coordinates into the viewport and bound field sizes; `None`
    /// when the event is not acceptable (non-finite numbers, oversized text).
    pub fn sanitized(self) -> Option<Self> {
        let max_x = (AGENT_BROWSER_VIEWPORT_WIDTH - 1) as f64;
        let max_y = (AGENT_BROWSER_VIEWPORT_HEIGHT - 1) as f64;
        let coord = |v: f64, max: f64| v.is_finite().then(|| v.clamp(0.0, max));
        let delta = |v: f64| v.is_finite().then(|| v.clamp(-10_000.0, 10_000.0));
        let modifiers = |m: u32| m & 0xf;
        match self {
            Self::Mouse {
                action,
                x,
                y,
                button,
                buttons,
                click_count,
                modifiers: m,
            } => Some(Self::Mouse {
                action,
                x: coord(x, max_x)?,
                y: coord(y, max_y)?,
                button,
                buttons: buttons & 0x1f,
                click_count: click_count.clamp(1, 3),
                modifiers: modifiers(m),
            }),
            Self::Wheel {
                x,
                y,
                delta_x,
                delta_y,
                modifiers: m,
            } => Some(Self::Wheel {
                x: coord(x, max_x)?,
                y: coord(y, max_y)?,
                delta_x: delta(delta_x)?,
                delta_y: delta(delta_y)?,
                modifiers: modifiers(m),
            }),
            Self::Key {
                action,
                key,
                code,
                text,
                modifiers: m,
                key_code,
            } => {
                if key.is_empty()
                    || key.chars().count() > 32
                    || code.chars().count() > 32
                    || text.as_ref().is_some_and(|t| t.chars().count() > 8)
                    || key_code.is_some_and(|k| k > 255)
                {
                    return None;
                }
                Some(Self::Key {
                    action,
                    key,
                    code,
                    text,
                    modifiers: modifiers(m),
                    key_code,
                })
            }
            Self::Text { text } => (!text.is_empty()
                && text.chars().count() <= AGENT_BROWSER_MAX_INPUT_TEXT)
                .then_some(Self::Text { text }),
            Self::Navigate {
                action: NavAction::Goto,
                url,
            } => {
                let url = url?.trim().to_string();
                (!url.is_empty() && url.len() <= AGENT_BROWSER_MAX_URL).then_some(Self::Navigate {
                    action: NavAction::Goto,
                    url: Some(url),
                })
            }
            Self::Navigate { action, .. } => Some(Self::Navigate { action, url: None }),
            Self::Dialog {
                accept,
                prompt_text,
            } => (prompt_text
                .as_ref()
                .is_none_or(|t| t.chars().count() <= AGENT_BROWSER_MAX_INPUT_TEXT))
            .then_some(Self::Dialog {
                accept,
                prompt_text,
            }),
        }
    }
}

/// A string that never shows up in `Debug` output (logs, panics, test
/// failures). Serializes as the plain string.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Secret(String);

impl Secret {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(<redacted>)")
    }
}

impl Drop for Secret {
    /// Best effort: overwrite the bytes before the memory is freed.
    fn drop(&mut self) {
        let mut bytes = std::mem::take(&mut self.0).into_bytes();
        for byte in bytes.iter_mut() {
            // SAFETY: `byte` is a valid, aligned, exclusive reference.
            unsafe { std::ptr::write_volatile(byte, 0) };
        }
    }
}

/// Base64 text too big to print: its `Debug` shows only the length, so a
/// 20 MB upload never lands in a log.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Base64Data(String);

impl Base64Data {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for Base64Data {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "<{} bytes base64>", self.0.len())
    }
}

/// One local file sent with `AgentBrowserCommand::Upload`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct UploadFile {
    /// The file's base name; the node sanitizes it again.
    pub name: String,
    pub data: Base64Data,
}

/// Commands an agent can run against an agent browser. Replies:
/// Open/Goto -> `AgentBrowserInfo`; List -> `Vec<AgentBrowserInfo>`;
/// Snapshot -> `{"snapshot": string}`; Screenshot -> `{"png_base64": string}`;
/// Wait -> `{"matched": bool, "message"?: string}` (a timeout is not an
/// error); Upload -> `{"files": ["name", ...], "input": "<the input used>"}`;
/// Dialog -> `{"dialog": AgentBrowserDialog}` (the one answered); the rest ->
/// `{}`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AgentBrowserCommand {
    Open {
        #[serde(default)]
        url: Option<String>,
        #[serde(default)]
        opener_terminal_id: Option<String>,
        /// Open in a fresh, isolated browser context: no shared cookies or
        /// logins, nothing persisted. Older nodes ignore this field.
        #[serde(default)]
        private: bool,
    },
    List,
    Close {
        browser_id: String,
    },
    Goto {
        browser_id: String,
        url: String,
    },
    Snapshot {
        browser_id: String,
    },
    /// Click by `ref` (from a snapshot), by visible `text` (the smallest
    /// element that is not covered by another one, in any frame), or at a
    /// viewport point `xy` (`[x, y]` in CSS pixels of the top-level page);
    /// exactly one of the three. Replies `{}` for a ref,
    /// `{"clicked": "<tag> \"<text>\""}` for text and for a point (what was
    /// under it, best effort).
    Click {
        browser_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        r#ref: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        xy: Option<(f64, f64)>,
    },
    /// Fill a saved login into the page's username / password (and optional TOTP)
    /// fields, in any frame whose origin is allowed by `allowed_domains`. Replies
    /// `{"filled": ["username","password"], "frames": ["host", ...],
    /// "submitted": bool}`; never the values.
    Login {
        browser_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        username: Option<Secret>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        password: Option<Secret>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        totp: Option<Secret>,
        allowed_domains: Vec<String>,
        #[serde(default)]
        submit: bool,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        fill_totp: bool,
    },
    /// List 1Password login items matching the browser's current page on the node.
    /// The Hub injects `token` and `allowed_vaults` from encrypted user config;
    /// any caller-supplied token is overwritten by the Hub.
    OnePasswordLogins {
        browser_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        token: Option<Secret>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        allowed_vaults: Vec<String>,
    },
    /// Fetch a 1Password item on the node and fill username/password (or live TOTP
    /// on a 2FA step) directly into the browser via CDP without exposing secrets to
    /// the caller or LLM. Hub injects `token` and `allowed_vaults` server-side.
    OnePasswordLogin {
        browser_id: String,
        item: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        vault: Option<String>,
        #[serde(default)]
        submit: bool,
        #[serde(default)]
        fill_totp: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        token: Option<Secret>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        allowed_vaults: Vec<String>,
    },
    /// Verify a 1Password Service Account token on a node and return accessible
    /// vault metadata (`id`, `name`). Human-only management probe; never returns secrets.
    OnePasswordVerify {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        token: Option<Secret>,
    },
    Fill {
        browser_id: String,
        r#ref: String,
        text: String,
    },
    /// Put local files into a page's `<input type=file>`. With a `ref` that
    /// is the input, it is used; with any other `ref` (an upload button) the
    /// ref is clicked and the file chooser it opens is answered; without a
    /// `ref` the page must have exactly one file input, unless `nth` picks
    /// one: the Nth (1-based) file input of the page, in document order with
    /// frames in enumeration order; the files go straight into it (no click,
    /// no chooser). `nth` excludes `ref`.
    Upload {
        browser_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        r#ref: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        nth: Option<u32>,
        files: Vec<UploadFile>,
    },
    Press {
        browser_id: String,
        key: String,
    },
    Wait {
        browser_id: String,
        #[serde(default)]
        text: Option<String>,
        #[serde(default)]
        url_regex: Option<String>,
        #[serde(default)]
        idle_ms: Option<u64>,
        timeout_ms: u64,
    },
    Screenshot {
        browser_id: String,
        #[serde(default)]
        full_page: bool,
    },
    /// Answer the JavaScript dialog (alert, confirm, prompt, leave page) the
    /// page is showing. While one is open, commands that read or act on the
    /// page fail and say so.
    Dialog {
        browser_id: String,
        accept: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        prompt_text: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum HubToMachine {
    /// Look for the coding agents again, after one was installed; answered with
    /// `MachineToHub::InstalledAgents`.
    #[serde(rename = "probe_agents")]
    ProbeAgents,
    /// Collect current remaining LLM usage for installed coding agents; answered with
    /// `MachineToHub::ModelUsage`.
    #[serde(rename = "probe_model_usage")]
    ProbeModelUsage,
    /// Download and atomically install `target_version` of `offdesk-node` (or `ODK.app`),
    /// then restart the node service without disrupting tmux sessions.
    #[serde(rename = "upgrade_node")]
    UpgradeNode {
        request_id: String,
        target_version: String,
    },
    /// Upgrade one installed coding agent CLI (`claude update`, `codex update`, `agy update`)
    /// and re-probe installed agents & models afterwards.
    #[serde(rename = "upgrade_agent_cli")]
    UpgradeAgentCli {
        request_id: String,
        agent: RunAgent,
    },
    #[serde(rename = "open_preview_stream")]
    OpenPreviewStream {
        stream_id: String,
        ticket: String,
        port: u16,
        address_family: preview::AddressFamily,
        expires_at: i64,
    },
    #[serde(rename = "attach_composer")]
    AttachComposer {
        request_id: String,
        attach_id: String,
        message: ComposerMessage,
    },
    #[serde(rename = "create_terminal")]
    CreateTerminal {
        request_id: String,
        cwd: String,
        cols: u16,
        rows: u16,
        #[serde(skip_serializing_if = "Option::is_none", default)]
        startup_command: Option<String>,
        /// Start this agent in the new terminal (nodes with `AGENT_START_CAPABILITY`;
        /// the hub never sends it with `startup_command`).
        #[serde(skip_serializing_if = "Option::is_none", default)]
        agent_start: Option<AgentStart>,
    },
    #[serde(rename = "destroy_terminal")]
    DestroyTerminal { terminal_id: String },
    /// Gracefully hibernate a terminal: snapshot its resume state, tear down its PTY and
    /// descendant process tree, and keep its `terminal_id` reserved for `WakeTerminal`.
    /// Needs `TERMINAL_HIBERNATE_CAPABILITY`. Answered by `TerminalHibernated` or
    /// `TerminalHibernateRejected`.
    #[serde(rename = "hibernate_terminal")]
    HibernateTerminal {
        request_id: String,
        terminal_id: String,
        /// When true (idle reaper), abort if the node sees active viewers, recent output,
        /// an active agent turn, or non-benign child processes.
        #[serde(default)]
        require_idle: bool,
    },
    /// Wake a hibernated terminal under its original `terminal_id`, recreating its PTY and
    /// resuming (or fresh-launching) its coding agent. Needs `TERMINAL_HIBERNATE_CAPABILITY`.
    /// Answered by `TerminalWoke` or `TerminalWakeError`, followed by `TerminalPromptReady`
    /// once the resumed agent is ready for input.
    #[serde(rename = "wake_terminal")]
    WakeTerminal {
        request_id: String,
        terminal_id: String,
        cwd: String,
        cols: u16,
        rows: u16,
        /// Sanitized resume argv captured prior to hibernation. Empty for zero-turn Bots
        /// that had no conversation id yet (node performs a fresh Bot launch).
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        resume_argv: Vec<String>,
        /// Which coding agent to resume or fresh-launch.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent: Option<RunAgent>,
        /// Whether this terminal belongs to a Bot (used to regenerate `<tid>.settings.json`
        /// with dossier & state hooks for Claude, and bypass flags).
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        bot: bool,
        /// Whether this Bot is its Space's manager.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        manager: bool,
        /// Permission mode for settings regeneration or fresh launch.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        permission_mode: Option<AgentPermissionMode>,
        /// Optional Bot display name (for fresh-launch metadata).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bot_name: Option<String>,
        /// Optional Bot handle without leading `@` (for fresh-launch metadata).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bot_handle: Option<String>,
    },
    #[serde(rename = "fs_list")]
    FsListDir {
        request_id: String,
        path: String,
        #[serde(default)]
        show_hidden: bool,
    },
    /// Read one file (<= `FS_READ_MAX_BYTES`). Needs `FS_READ_CAPABILITY`.
    #[serde(rename = "fs_read_file")]
    FsReadFile {
        request_id: String,
        path: String,
        /// Base for relative paths.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cwd: Option<String>,
    },
    /// Replace an existing text file (<= `FS_READ_MAX_BYTES`), only while its
    /// content still hashes to `base_sha256`. Needs `FS_WRITE_CAPABILITY`.
    #[serde(rename = "fs_write_file")]
    FsWriteFile {
        request_id: String,
        /// Absolute path, as `FsReadResult` resolved it.
        path: String,
        data_base64: String,
        /// Hex SHA-256 of the content the edit started from.
        base_sha256: String,
    },
    /// Run one file operation. Needs `FS_OPS_CAPABILITY`. Answered by
    /// `FsOpResult` or `FsOpError`.
    #[serde(rename = "fs_op")]
    FsOp { request_id: String, op: FsOp },
    /// Start an upload into a directory. Needs `FS_OPS_CAPABILITY`. Answered
    /// by `FsUploadAck { received: 0 }` or `FsOpError`.
    #[serde(rename = "fs_upload_begin")]
    FsUploadBegin {
        request_id: String,
        upload_id: String,
        dest_dir: String,
        /// A bare file name.
        filename: String,
        size: u64,
        #[serde(default)]
        on_conflict: OnConflict,
        /// Offer positional chunks: every chunk but the last is exactly this
        /// many bytes and chunk `i` lives at offset `i * chunk_bytes`, so
        /// chunks may arrive in any order and concurrently. A node that
        /// accepts says so with `FsUploadAck { parallel: true }`; older nodes
        /// ignore the field and keep the in-order contract.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chunk_bytes: Option<u32>,
    },
    /// Next chunk (base64, at most `UPLOAD_CHUNK_MAX_BYTES` decoded). In
    /// order, unless the begin was acked with `parallel: true`.
    /// Answered by `FsUploadAck` or `FsOpError`.
    #[serde(rename = "fs_upload_chunk")]
    FsUploadChunk {
        request_id: String,
        upload_id: String,
        index: u32,
        data: String,
    },
    /// Finish an upload. Answered by `FsUploadDone` or `FsOpError`.
    #[serde(rename = "fs_upload_end")]
    FsUploadEnd {
        request_id: String,
        upload_id: String,
    },
    /// Drop an upload and its part file. No reply.
    #[serde(rename = "fs_upload_abort")]
    FsUploadAbort { upload_id: String },
    /// Read a byte range of a regular file. Needs `FS_OPS_CAPABILITY`.
    /// Answered by `FsReadRangeResult` or `FsOpError`.
    #[serde(rename = "fs_read_range")]
    FsReadRange {
        request_id: String,
        path: String,
        offset: u64,
        length: u64,
    },
    /// Zip files/folders into a node-owned temp dir. Needs `FS_OPS_CAPABILITY`.
    /// Answered by `FsZipResult` or `FsOpError`.
    #[serde(rename = "fs_zip")]
    FsZip {
        request_id: String,
        paths: Vec<String>,
    },
    /// Start a chunked upload into an attach. Needs `UPLOAD_CHUNKED_CAPABILITY`.
    /// Answered by `AttachUploadAck { received: 0 }`.
    #[serde(rename = "attach_upload_begin")]
    AttachUploadBegin {
        request_id: String,
        attach_id: String,
        upload_id: String,
        filename: String,
        mime: String,
        size: u64,
    },
    /// Next piece of an upload; `index` counts from 0 and must arrive in
    /// order. `data` is this chunk's own Base64 (<= `UPLOAD_CHUNK_MAX_BYTES`
    /// decoded). Answered by `AttachUploadAck`.
    #[serde(rename = "attach_upload_chunk")]
    AttachUploadChunk {
        request_id: String,
        attach_id: String,
        upload_id: String,
        index: u32,
        data: String,
    },
    /// Finish an upload: the node pastes the saved path into the attach and
    /// answers `AttachUploadResult`.
    #[serde(rename = "attach_upload_end")]
    AttachUploadEnd {
        request_id: String,
        attach_id: String,
        upload_id: String,
    },
    /// Drop a partial upload. No reply.
    #[serde(rename = "attach_upload_abort")]
    AttachUploadAbort { attach_id: String, upload_id: String },
    #[serde(rename = "auth_result")]
    AuthResult { ok: bool, message: Option<String> },
    #[serde(rename = "check_foreground_process")]
    CheckForegroundProcess {
        request_id: String,
        terminal_id: String,
    },
    /// Drive an agent browser (headless Chromium owned by the node).
    #[serde(rename = "agent_browser")]
    AgentBrowser {
        request_id: String,
        command: AgentBrowserCommand,
    },
    /// Start (or restart with new parameters) the live JPEG screencast of an
    /// agent browser. The node sends one frame, then waits for
    /// `AgentBrowserFrameAck` before the next.
    #[serde(rename = "agent_browser_screencast_start")]
    AgentBrowserScreencastStart {
        browser_id: String,
        max_width: u32,
        max_height: u32,
        quality: u32,
        /// Orders start/stop pairs that may arrive out of order: the node
        /// ignores one older than the newest it has seen. 0 (an old hub)
        /// means "apply in arrival order".
        #[serde(default)]
        epoch: u64,
    },
    #[serde(rename = "agent_browser_screencast_stop")]
    AgentBrowserScreencastStop {
        browser_id: String,
        #[serde(default)]
        epoch: u64,
    },
    /// The hub (a viewer) has taken the last screencast frame.
    #[serde(rename = "agent_browser_frame_ack")]
    AgentBrowserFrameAck { browser_id: String },
    /// Lay a page out for this viewport. Older nodes ignore it (and report no
    /// `view` in their records).
    #[serde(rename = "agent_browser_set_view")]
    AgentBrowserSetView {
        browser_id: String,
        view: AgentBrowserView,
    },
    /// A person's mouse / keyboard / text input for an agent browser. Sent
    /// only while a person controls it; the node applies them in order.
    #[serde(rename = "agent_browser_input")]
    AgentBrowserInput {
        browser_id: String,
        event: AgentBrowserInputEvent,
    },
    #[serde(rename = "open_attach")]
    OpenAttach {
        attach_id: String,
        terminal_id: String,
        cols: u16,
        rows: u16,
        /// deflate-raw-v1: compress this attach's output stream. Set by the
        /// hub only when the browser requested compression AND the machine
        /// declared the capability; old machines deserialize fine (serde
        /// default) and old hubs never set it.
        #[serde(default)]
        compress: bool,
    },
    #[serde(rename = "close_attach")]
    CloseAttach { attach_id: String },
    /// Ask tmux to fully redraw the client behind this attach. Sent by the
    /// hub after it had to drop output frames for a slow browser: the hub is
    /// byte-stateless, so a full redraw is the only way to repair the
    /// client's screen. Older machines fail to parse the unknown variant and
    /// simply skip it.
    #[serde(rename = "refresh_attach")]
    RefreshAttach { attach_id: String },
    #[serde(rename = "attach_input")]
    AttachInput { attach_id: String, data: String },
    /// Read the conversation of the agent in a terminal from its session file (nodes
    /// with AGENT_TRANSCRIPT_CAPABILITY). Answered by `AgentTranscriptResult` or
    /// `AgentTranscriptError`.
    #[serde(rename = "agent_transcript")]
    AgentTranscript {
        request_id: String,
        terminal_id: String,
        /// Only messages after this id; None: the last `limit`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        after: Option<String>,
        /// Only messages before this id, the last `limit` of them (`after` is then ignored).
        /// Older nodes ignore it; only one that answers with `has_earlier` knows it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        before: Option<String>,
        limit: u32,
    },
    /// Subscribe to live incremental transcript updates for a terminal.
    /// Answered with an initial `AgentTranscriptDelta` catch-up (after `after`)
    /// followed by push deltas whenever the session JSONL file grows.
    #[serde(rename = "subscribe_transcript")]
    SubscribeTranscript {
        terminal_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        after: Option<String>,
    },
    /// Stop pushing live transcript deltas for a terminal.
    #[serde(rename = "unsubscribe_transcript")]
    UnsubscribeTranscript { terminal_id: String },
    /// The person's recent agent sessions on the machine that no Offdesk terminal runs
    /// (nodes with LOCAL_SESSIONS_CAPABILITY). Answered by `LocalSessionsResult` or
    /// `LocalSessionsError`.
    #[serde(rename = "local_sessions")]
    LocalSessions {
        request_id: String,
        /// Sessions written to since then.
        since_ms: i64,
        limit: u32,
    },
    /// List or change the agents' own MCP servers (nodes with MCP_SERVERS_CAPABILITY).
    /// Answered by `McpServersResult` or `McpServersError`.
    #[serde(rename = "mcp_servers")]
    McpServers {
        request_id: String,
        op: McpServersOp,
    },
    /// Discover installed skills on the machine (nodes with BOT_SKILLS_CAPABILITY).
    /// Answered by `MachineSkillsResult` or `MachineSkillsError`.
    #[serde(rename = "list_machine_skills")]
    ListMachineSkills { request_id: String },
    /// Sync a Bot's enabled skills into its workspace `<cwd>/.claude/skills` and
    /// `<cwd>/.agents/skills` (nodes with BOT_SKILLS_CAPABILITY).
    /// Answered by `BotSkillsSynced` or `BotSkillsSyncError`.
    #[serde(rename = "sync_bot_skills")]
    SyncBotSkills {
        request_id: String,
        cwd: String,
        skills: Vec<BotSkillSyncEntry>,
    },
    /// Read one of those sessions (nodes with LOCAL_SESSIONS_CAPABILITY). Answered by
    /// `AgentTranscriptResult` or `AgentTranscriptError`.
    #[serde(rename = "local_session_transcript")]
    LocalSessionTranscript {
        request_id: String,
        agent: RunAgent,
        session_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        after: Option<String>,
        /// Only messages before this id, the last `limit` of them (`after` is then ignored).
        /// Older nodes ignore it; only one that answers with `has_earlier` knows it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        before: Option<String>,
        limit: u32,
    },
    /// Recall one of the person's messages in a terminal's conversation (nodes with
    /// AGENT_REWIND_CAPABILITY): the agent rolls back to just before that message
    /// (restarting on a cut copy for Claude/Codex, or driving native rewind for
    /// Antigravity). Answered by `AgentRewound` or `AgentRewindError`; nothing
    /// changes when the message isn't found.
    #[serde(rename = "rewind_agent")]
    RewindAgent {
        request_id: String,
        terminal_id: String,
        /// The message's id in the transcript (`AgentMessage::id`).
        message_id: String,
        /// The message's text, used to check the id and to find the message when the id
        /// no longer points at it.
        #[serde(default)]
        text: String,
        /// When `true`, also revert workspace file changes made at/after the recalled
        /// message (supported on Antigravity and Claude Code). Defaults to `false`
        /// (conversation-only rewind).
        #[serde(default)]
        revert_files: bool,
    },
    /// Type an answer into an agent run's terminal (nodes with AGENT_KEYS_CAPABILITY).
    #[serde(rename = "send_agent_keys")]
    SendAgentKeys {
        terminal_id: String,
        keys: Vec<AgentKey>,
    },
    /// Run a Bot routine headless in `cwd` (nodes with ROUTINE_RUN_CAPABILITY). Answered by
    /// `RoutineResult`; a node that doesn't know this message never answers, so the hub
    /// gives up on its own timeout.
    #[serde(rename = "run_routine")]
    RunRoutine {
        run_id: String,
        /// The Bot's terminal: `offdesk` run by the routine acts as that Bot.
        terminal_id: String,
        cwd: String,
        prompt: String,
        mode: RoutineMode,
    },
    /// Analyze screenshots and rough notes with a local read-only headless CLI
    /// agent (`claude -p` or `codex exec`) and return structured task fields.
    #[serde(rename = "draft_task")]
    DraftTask {
        request_id: String,
        payload: TaskDraftPayload,
    },
    /// Run a one-shot read-only heterogeneous Second Brain consultation (`offdesk consult`).
    #[serde(rename = "run_consult")]
    RunConsult {
        request_id: String,
        payload: ConsultRequestPayload,
    },
    #[serde(rename = "attach_resize")]
    AttachResize {
        attach_id: String,
        cols: u16,
        rows: u16,
    },
    #[serde(rename = "attach_image_paste")]
    AttachImagePaste {
        attach_id: String,
        data: String,
        mime: String,
        filename: String,
    },
    #[serde(rename = "ping")]
    Ping,
    /// Start an agent session on the machine. With `resume_acp_session_id`
    /// set, the machine tries ACP session/load first and falls back to a
    /// fresh session when the agent no longer has that history.
    #[serde(rename = "agent_session_start")]
    AgentSessionStart {
        session_id: String,
        agent_kind: AgentKind,
        cwd: String,
        auto_run: bool,
        #[serde(skip_serializing_if = "Option::is_none", default)]
        resume_acp_session_id: Option<String>,
        /// Model requested at create time. ACP session/new has no model
        /// param, so the machine applies this via session/set_model right
        /// after the session is ready, before flushing queued prompts.
        #[serde(skip_serializing_if = "Option::is_none", default)]
        model_id: Option<String>,
        /// Resume event sequence watermark so headless runners continue
        /// numbering above previously persisted events.
        #[serde(skip_serializing_if = "Option::is_none", default)]
        initial_seq: Option<u64>,
        /// Scoped Vault environment variables injected into the headless agent
        /// process (never echoed in logs or transcripts).
        #[serde(skip_serializing_if = "HashMap::is_empty", default)]
        env_vars: HashMap<String, String>,
        /// Optional extra system prompt injected into the headless agent
        /// (e.g., persistent Bot SOUL.md + MEMORY.md + workspace bot-file paths).
        #[serde(skip_serializing_if = "Option::is_none", default)]
        system_prompt_extra: Option<String>,
        /// Optional Linux bubblewrap (bwrap) per-member isolation sandbox for
        /// embedded / shared headless `agy` sessions.
        #[serde(skip_serializing_if = "Option::is_none", default)]
        sandbox: Option<HeadlessSandboxConfig>,
    },
    #[serde(rename = "agent_session_prompt")]
    AgentSessionPrompt {
        session_id: String,
        text: String,
        /// Optional refreshed mother dossier / customer context block to
        /// prepend on this turn (including `--resume` turns) whenever the
        /// mother Bot's `dossier_version` or customer context changed.
        #[serde(skip_serializing_if = "Option::is_none", default)]
        system_prompt_delta: Option<String>,
        /// Optional pre-turn workspace git checkpoint key (e.g. `"turn-2"`).
        /// When set, the node captures an invisible git checkpoint ref before
        /// delivering this prompt so a later structured rewind can optionally
        /// restore workspace files.
        #[serde(skip_serializing_if = "Option::is_none", default)]
        checkpoint_key: Option<String>,
    },
    /// Read-only preflight check for whether a pre-turn git workspace checkpoint
    /// exists for `(session_id, checkpoint_key)` in `cwd`. Answered by
    /// `MachineToHub::RewindCheckpointStatus`.
    #[serde(rename = "check_rewind_checkpoint")]
    CheckRewindCheckpoint {
        request_id: String,
        session_id: String,
        cwd: String,
        checkpoint_key: String,
    },
    /// Rewind a structured agent session to just before a target user message
    /// (nodes with `STRUCTURED_REWIND_CAPABILITY`). Stops any running actor,
    /// performs engine-appropriate context rewind (Claude/Codex transcript fork
    /// or Portable Rewind for Antigravity/ACP), and optionally restores the
    /// pre-turn workspace git checkpoint. Answered by `StructuredSessionRewound`
    /// or `AgentRewindError`.
    #[serde(rename = "rewind_structured_session")]
    RewindStructuredSession {
        request_id: String,
        session_id: String,
        agent_kind: AgentKind,
        cwd: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        provider_session_id: Option<String>,
        #[serde(default)]
        text: String,
        /// Number of user turns kept before the target message (0 = rewind to start).
        #[serde(default)]
        kept_user_turns: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        checkpoint_key: Option<String>,
        #[serde(default)]
        revert_files: bool,
    },
    /// Check whether a member's isolated `KITIK_CONFIG_DIR` already has valid
    /// `kitik` CLI credentials (zero LLM token cost).
    #[serde(rename = "embed_kitik_auth_status")]
    EmbedKitikAuthStatus {
        request_id: String,
        kitik_config_dir: String,
    },
    /// Spawn a lightweight `kitik login --server <url> --json` inside the
    /// member's isolated `KITIK_CONFIG_DIR` to obtain the 8-char device code
    /// and `/p/cli-authorize` URL for the embed onboarding banner.
    #[serde(rename = "embed_kitik_auth_start")]
    EmbedKitikAuthStart {
        request_id: String,
        kitik_config_dir: String,
        server_url: String,
    },
    /// Atomically provision a member's read-only `kitik` CLI credentials
    /// (`credentials.json` + `config.json`, `0600`) inside their isolated
    /// `KITIK_CONFIG_DIR` during S2S SSO minting for zero-click onboarding.
    #[serde(rename = "embed_kitik_auth_provision")]
    EmbedKitikAuthProvision {
        request_id: String,
        kitik_config_dir: String,
        server: String,
        tenant_id: String,
        access_token: String,
        refresh_token: String,
        access_expires_at: String,
        #[serde(default)]
        scopes: Vec<String>,
        #[serde(skip_serializing_if = "Option::is_none", default)]
        context_name: Option<String>,
    },
    #[serde(rename = "agent_session_answer")]
    AgentSessionAnswer {
        session_id: String,
        request_id: String,
        #[serde(default)]
        option_id: Option<String>,
        #[serde(default)]
        text: Option<String>,
    },
    /// Cancel the current turn (ACP session/cancel).
    #[serde(rename = "agent_session_cancel")]
    AgentSessionCancel { session_id: String },
    /// Switch the session's model (ACP session/set_model). Agents that never
    /// reported models reject this locally with an Error event.
    #[serde(rename = "agent_session_set_model")]
    AgentSessionSetModel {
        session_id: String,
        model_id: String,
    },
    /// Terminate the agent process.
    #[serde(rename = "agent_session_kill")]
    AgentSessionKill { session_id: String },
}

// ── Machine → Hub messages ──

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum MachineToHub {
    #[serde(rename = "composer_result")]
    ComposerResult {
        request_id: String,
        receipt: ComposerReceipt,
    },
    #[serde(rename = "register")]
    Register {
        machine_id: String,
        machine_secret: String,
        name: String,
        os: String,
        home_dir: String,
        /// Optional capability list (e.g. `DEFLATE_RAW_V1`). Old hubs ignore
        /// it; old machines omit it and deserialize fine on new hubs.
        #[serde(default)]
        capabilities: Vec<String>,
        /// The node's own version (`offdesk-node --version`), so the hub can
        /// show which machines are behind. Absent from nodes before 0.23.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        version: Option<String>,
    },
    #[serde(rename = "terminal_created")]
    TerminalCreated {
        request_id: String,
        terminal_id: String,
        title: String,
        cwd: String,
        cols: u16,
        rows: u16,
    },
    #[serde(rename = "terminal_create_error")]
    TerminalCreateError { request_id: String, error: String },
    #[serde(rename = "terminal_destroyed")]
    TerminalDestroyed { terminal_id: String },
    /// Reply to `HubToMachine::HibernateTerminal`: the terminal's PTY and process tree were
    /// torn down cleanly and its `terminal_id` is parked for `WakeTerminal`.
    #[serde(rename = "terminal_hibernated")]
    TerminalHibernated {
        request_id: String,
        terminal_id: String,
        /// Sanitized resume argv captured prior to teardown (empty for zero-turn sessions).
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        resume_argv: Vec<String>,
        /// Detected coding agent, if any.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent: Option<RunAgent>,
        /// Agent's session / conversation id for offline disk transcript reads.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        session_id: Option<String>,
        cwd: String,
        cols: u16,
        rows: u16,
        /// Estimated RAM + Swap bytes freed by tearing down the terminal's process tree.
        #[serde(default)]
        freed_bytes: u64,
    },
    /// Reply to `HubToMachine::HibernateTerminal` when pre-flight checks failed (e.g. active
    /// turn, attached viewer, non-benign child process, or terminal not found).
    #[serde(rename = "terminal_hibernate_rejected")]
    TerminalHibernateRejected {
        request_id: String,
        terminal_id: String,
        reason: String,
    },
    /// Reply to `HubToMachine::WakeTerminal`: the PTY was recreated under `terminal_id` and
    /// the resume/launch command was written to the shell.
    #[serde(rename = "terminal_woke")]
    TerminalWoke {
        request_id: String,
        terminal_id: String,
    },
    /// Reply to `HubToMachine::WakeTerminal` when waking failed.
    #[serde(rename = "terminal_wake_error")]
    TerminalWakeError {
        request_id: String,
        terminal_id: String,
        error: String,
    },
    /// Emitted once a woken terminal's coding agent has finished cold-starting and its prompt
    /// is ready to receive typed messages (Prompt-Ready Gate).
    #[serde(rename = "terminal_prompt_ready")]
    TerminalPromptReady { terminal_id: String },
    #[serde(rename = "fs_list_result")]
    FsListResult {
        request_id: String,
        entries: Vec<DirEntry>,
    },
    #[serde(rename = "fs_list_error")]
    FsListError { request_id: String, error: String },
    #[serde(rename = "agent_transcript_result")]
    AgentTranscriptResult {
        request_id: String,
        messages: Vec<AgentMessage>,
        found: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        usage: Option<SessionUsageSummary>,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        reset: bool,
        /// See `AgentConversation::has_earlier`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        has_earlier: Option<bool>,
        /// Active / observed Antigravity Swarm workers for this session, if any.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        swarm_members: Vec<SwarmMemberInfo>,
        /// Swarm-level overview (title, goal, recent board posts), if any.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        swarm_overview: Option<SwarmOverview>,
    },
    #[serde(rename = "agent_transcript_error")]
    AgentTranscriptError { request_id: String, error: String },
    /// Reply to `HubToMachine::RewindAgent`: the agent now runs on `session_id`.
    #[serde(rename = "agent_rewound")]
    AgentRewound {
        request_id: String,
        terminal_id: String,
        agent: RunAgent,
        /// The new session (the cut copy) the agent was restarted on.
        session_id: String,
        /// The command line that resumes it, for a later wake.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        resume_argv: Vec<String>,
    },
    #[serde(rename = "agent_rewind_error")]
    AgentRewindError { request_id: String, error: String },
    /// Reply to `HubToMachine::CheckRewindCheckpoint`.
    #[serde(rename = "rewind_checkpoint_status")]
    RewindCheckpointStatus {
        request_id: String,
        available: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    /// Reply to `HubToMachine::RewindStructuredSession`.
    #[serde(rename = "structured_session_rewound")]
    StructuredSessionRewound {
        request_id: String,
        session_id: String,
        /// New provider session id to resume on next turn (`None` for portable
        /// rewind or when rewound to before the first turn).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        new_provider_session_id: Option<String>,
        /// True when the engine rewound via Portable Rewind (Hub will replay
        /// kept history into a fresh session on the next turn).
        #[serde(default)]
        portable: bool,
        /// True when workspace files were restored from the pre-turn checkpoint.
        #[serde(default)]
        files_restored: bool,
    },
    /// Live incremental transcript push (from the machine's background
    /// `TranscriptWatcher` or `SubscribeTranscript`).
    #[serde(rename = "agent_transcript_delta")]
    AgentTranscriptDelta {
        terminal_id: String,
        messages: Vec<AgentMessage>,
        #[serde(default = "default_true")]
        found: bool,
        #[serde(default)]
        reset: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        usage: Option<SessionUsageSummary>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        swarm_members: Vec<SwarmMemberInfo>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        swarm_overview: Option<SwarmOverview>,
    },
    /// The end of a `RunRoutine`: `output` is the final answer (at most 16 KB) or, when
    /// `ok` is false, why it failed.
    #[serde(rename = "routine_result")]
    RoutineResult { run_id: String, ok: bool, output: String },
    /// Reply to `HubToMachine::DraftTask`.
    #[serde(rename = "task_draft_result")]
    TaskDraftResult {
        request_id: String,
        ok: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        result: Option<TaskDraftOutput>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        engine: Option<RunAgent>,
        #[serde(default)]
        duration_ms: u64,
    },
    /// Reply to `HubToMachine::RunConsult`.
    #[serde(rename = "consult_result")]
    ConsultResult {
        request_id: String,
        status: ConsultStatus,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        result: Option<ConsultOutput>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        skip_reason: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        engine: Option<RunAgent>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        effort: Option<ConsultEffort>,
        #[serde(default)]
        duration_ms: u64,
    },
    #[serde(rename = "local_sessions_result")]
    LocalSessionsResult {
        request_id: String,
        sessions: Vec<LocalSession>,
    },
    #[serde(rename = "local_sessions_error")]
    LocalSessionsError { request_id: String, error: String },
    #[serde(rename = "mcp_servers_result")]
    McpServersResult {
        request_id: String,
        snapshot: McpServersSnapshot,
    },
    #[serde(rename = "mcp_servers_error")]
    McpServersError { request_id: String, error: String },
    #[serde(rename = "machine_skills_result")]
    MachineSkillsResult {
        request_id: String,
        skills: Vec<MachineSkillInfo>,
    },
    #[serde(rename = "machine_skills_error")]
    MachineSkillsError { request_id: String, error: String },
    #[serde(rename = "bot_skills_synced")]
    BotSkillsSynced {
        request_id: String,
        synced_count: u32,
    },
    #[serde(rename = "bot_skills_sync_error")]
    BotSkillsSyncError { request_id: String, error: String },
    #[serde(rename = "fs_read_result")]
    FsReadResult {
        request_id: String,
        name: String,
        /// Resolved absolute path.
        path: String,
        mime: String,
        size: u64,
        data_base64: String,
        /// Hex SHA-256 of the content, from nodes with `FS_WRITE_CAPABILITY`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sha256: Option<String>,
    },
    /// Reply to `AttachUploadBegin` (`received` = 0) and every chunk
    /// (`received` = bytes on disk so far).
    #[serde(rename = "attach_upload_ack")]
    AttachUploadAck {
        request_id: String,
        upload_id: String,
        received: u64,
    },
    /// Reply to `AttachUploadEnd`, after the path was pasted into the attach.
    #[serde(rename = "attach_upload_result")]
    AttachUploadResult {
        request_id: String,
        upload_id: String,
        /// Absolute path of the saved file on the node.
        path: String,
        size: u64,
    },
    #[serde(rename = "attach_upload_error")]
    AttachUploadError {
        request_id: String,
        upload_id: String,
        code: UploadErrorCode,
        message: String,
    },
    #[serde(rename = "fs_write_result")]
    FsWriteResult {
        request_id: String,
        path: String,
        size: u64,
        sha256: String,
    },
    #[serde(rename = "fs_write_error")]
    FsWriteError {
        request_id: String,
        code: FsWriteErrorCode,
        message: String,
        /// The content's hash now, for `Conflict`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sha256: Option<String>,
    },
    #[serde(rename = "fs_op_result")]
    FsOpResult {
        request_id: String,
        /// Resulting absolute paths, in input order.
        paths: Vec<String>,
    },
    /// Upload begun (`received` 0) or a chunk stored (bytes on disk so far).
    /// `parallel` is set only on the begin ack, when the node accepted the
    /// offered `chunk_bytes` (positional, out-of-order chunks).
    #[serde(rename = "fs_upload_ack")]
    FsUploadAck {
        request_id: String,
        received: u64,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        parallel: bool,
    },
    /// Upload finished; `path` is where the file ended up.
    #[serde(rename = "fs_upload_done")]
    FsUploadDone {
        request_id: String,
        path: String,
        size: u64,
    },
    #[serde(rename = "fs_read_range_result")]
    FsReadRangeResult {
        request_id: String,
        /// Whole file size.
        size: u64,
        data_base64: String,
        /// The range reached the end of the file.
        eof: bool,
    },
    #[serde(rename = "fs_zip_result")]
    FsZipResult {
        request_id: String,
        /// Absolute path of the zip on the node.
        path: String,
        size: u64,
        /// Suggested download name, without `.zip`.
        name: String,
    },
    #[serde(rename = "fs_op_error")]
    FsOpError {
        request_id: String,
        code: FsOpErrorCode,
        message: String,
        /// The item that failed, when one specific item did.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        path: Option<String>,
    },
    #[serde(rename = "fs_read_error")]
    FsReadError {
        request_id: String,
        code: FsReadErrorCode,
        message: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        size: Option<u64>,
        /// Resolved absolute path, when resolution got that far.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        path: Option<String>,
    },
    #[serde(rename = "existing_terminals")]
    ExistingTerminals { terminals: Vec<TerminalInfo> },
    #[serde(rename = "resource_stats")]
    ResourceStats { stats: ResourceStats },
    #[serde(rename = "foreground_process_result")]
    ForegroundProcessResult {
        request_id: String,
        has_foreground_process: bool,
        process_name: Option<String>,
    },
    /// Reply to `HubToMachine::AgentBrowser`. Exactly one of `data` / `error`
    /// is set; `data` shape depends on the command (see `AgentBrowserCommand`).
    #[serde(rename = "agent_browser_result")]
    AgentBrowserResult {
        request_id: String,
        #[serde(default)]
        data: Option<serde_json::Value>,
        #[serde(default)]
        error: Option<String>,
    },
    #[serde(rename = "agent_browser_created")]
    AgentBrowserCreated { browser: AgentBrowserInfo },
    #[serde(rename = "agent_browser_updated")]
    AgentBrowserUpdated { browser: AgentBrowserInfo },
    #[serde(rename = "agent_browser_destroyed")]
    AgentBrowserDestroyed { browser_id: String },
    /// Sent on every (re)connect, like `ExistingTerminals`.
    #[serde(rename = "existing_agent_browsers")]
    ExistingAgentBrowsers { browsers: Vec<AgentBrowserInfo> },
    /// Sent on every (re)connect by nodes declaring `AGENT_SESSION_KEEPALIVE_CAPABILITY`,
    /// right after replaying any buffered events from the disconnect window.
    #[serde(rename = "existing_agent_sessions")]
    ExistingAgentSessions {
        sessions: Vec<LiveAgentSessionSummary>,
    },
    #[serde(rename = "attach_died")]
    AttachDied { attach_id: String, reason: String },
    #[serde(rename = "terminal_died")]
    TerminalDied {
        terminal_id: String,
        reason: String,
        /// The agent that ran in it and the command that resumes its session, when the node
        /// knew them: a Bot's own chat sleeps on them instead of being lost.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent: Option<RunAgent>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        resume_argv: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        session_id: Option<String>,
    },
    #[serde(rename = "terminal_resized")]
    TerminalResized {
        terminal_id: String,
        cols: u16,
        rows: u16,
    },
    #[serde(rename = "terminal_title")]
    TerminalTitle {
        terminal_id: String,
        title: String,
        source: TerminalTitleSource,
    },
    #[serde(rename = "terminal_cwd")]
    TerminalCwd { terminal_id: String, cwd: String },
    /// When the terminal last had output (ms since the epoch), sent when it
    /// moves by `TERMINAL_ACTIVITY_STEP_MS` or more.
    #[serde(rename = "terminal_activity")]
    TerminalActivity { terminal_id: String, at_ms: i64 },
    /// Approximate process-tree memory footprint (PSS + SwapPss or RSS, bytes)
    /// for a live terminal. Sent periodically when it changes significantly so
    /// the Hub can recycle idle bloated agent processes cleanly. Older hubs ignore it.
    #[serde(rename = "terminal_memory")]
    TerminalMemory {
        terminal_id: String,
        memory_bytes: u64,
    },
    /// When the last message in a terminal's agent transcript was written (the message's
    /// own time, not when it was seen). Sent for every such terminal after a reconnect,
    /// then as it moves. Older hubs ignore it.
    #[serde(rename = "terminal_last_message")]
    TerminalLastMessage {
        terminal_id: String,
        at_ms: i64,
        /// Absent from older nodes, and while only tool calls are in reach.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        said: Option<LastSaid>,
    },
    #[serde(rename = "terminal_attention")]
    TerminalAttention {
        terminal_id: String,
        attention: Option<TerminalAttention>,
    },
    /// The coding agent in a terminal's foreground, sent on change (and for every
    /// terminal after a reconnect); `None` when there's none. The hub makes runs of it.
    #[serde(rename = "terminal_agent")]
    TerminalAgent {
        terminal_id: String,
        agent: Option<RunAgent>,
    },
    /// What the agent in a terminal says about its run, through its hooks ("hooks") or
    /// its own report ("report"). The hub opens a run for it if none is open.
    /// The coding agent CLIs this node found, sent after it registers.
    #[serde(rename = "installed_agents")]
    InstalledAgents { agents: Vec<InstalledAgent> },
    /// Remaining LLM usage snapshot for the coding agents logged in on this machine.
    #[serde(rename = "model_usage")]
    ModelUsage { usage: MachineModelUsage },
    /// Progress update during a remote node self-upgrade.
    #[serde(rename = "upgrade_progress")]
    UpgradeProgress {
        request_id: String,
        target_version: String,
        stage: UpgradeStage,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
    #[serde(rename = "agent_signal")]
    AgentSignal {
        terminal_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent: Option<RunAgent>,
        source: String,
        signal: AgentSignal,
    },
    #[serde(rename = "pong")]
    Pong,
    /// Agent session state changes. Fields left `None` are unchanged.
    #[serde(rename = "agent_session_update")]
    AgentSessionUpdate {
        session_id: String,
        #[serde(default)]
        status: Option<AgentSessionStatus>,
        #[serde(default)]
        title: Option<String>,
        #[serde(default)]
        acp_session_id: Option<String>,
        /// Some = the agent's model list (empty means the agent explicitly
        /// reported no model support); None = unchanged.
        #[serde(default)]
        available_models: Option<Vec<AgentModelInfo>>,
        #[serde(default)]
        current_model_id: Option<String>,
    },
    /// One normalized agent event. `seq` is per-session monotonic and
    /// machine-assigned, starting at 1 (restarted on resume; the hub ignores
    /// seq ≤ its stored last_event_seq).
    #[serde(rename = "agent_session_event")]
    AgentSessionEvent {
        session_id: String,
        seq: u64,
        event: AgentEvent,
    },
    /// The agent process exited or its stdio closed.
    #[serde(rename = "agent_session_exited")]
    AgentSessionExited { session_id: String, reason: String },
    /// Result of an `EmbedKitikAuthStatus` or `EmbedKitikAuthStart` request.
    #[serde(rename = "embed_kitik_auth_result")]
    EmbedKitikAuthResult {
        request_id: String,
        ok: bool,
        authenticated: bool,
        #[serde(skip_serializing_if = "Option::is_none", default)]
        user_code: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none", default)]
        verification_url: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none", default)]
        error: Option<String>,
    },
}

fn default_true_sandbox() -> bool {
    true
}

/// Per-member filesystem & credential sandbox configuration for headless
/// embedded `agy` sessions (Linux bubblewrap / `bwrap` mount namespace).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct HeadlessSandboxConfig {
    /// Host path of the member's isolated workspace root (e.g.
    /// `~/Offdesk/shared/jiashun/<externalUserId>`). Subdirectories
    /// `uploads/`, `outputs/`, `.kitik/`, `.agy-data/`, `gaps/` live here.
    pub member_root: String,
    /// Host directories mounted read-only inside the sandbox (e.g.
    /// `/home/chareice/projects/jiashun-agents/shared-readonly`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub readonly_dirs: Vec<String>,
    /// Override for `KITIK_CONFIG_DIR` inside the sandbox (defaults to
    /// `<member_root>/.kitik`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kitik_config_dir: Option<String>,
    /// Override for `JIASHUN_GAPS_DIR` inside the sandbox (defaults to
    /// `<member_root>/gaps`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jiashun_gaps_dir: Option<String>,
    /// Enforce bubblewrap (`bwrap`) mount-namespace isolation (defaults to true).
    #[serde(default = "default_true_sandbox")]
    pub use_bwrap: bool,
}

// ── Browser-facing events (Hub → Browser via events WebSocket) ──

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum BrowserEvent {
    /// A Bot asked a question (`offdesk ask`), or one was answered, skipped or replaced:
    /// apps reload the open question cards (`GET /api/bot-asks`).
    #[serde(rename = "bot_ask_updated")]
    BotAskUpdated {
        ask_id: String,
        terminal_id: String,
        status: String,
    },
    /// A side chat was registered, changed state, or moved to the top level (`removed`).
    #[serde(rename = "terminal_side_chat_updated")]
    SideChatUpdated {
        terminal_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        side_chat: Option<SideChatInfo>,
    },
    #[serde(rename = "machine_online")]
    MachineOnline { machine: MachineInfo },
    #[serde(rename = "machine_offline")]
    MachineOffline { machine_id: String },
    /// The user forgot this machine. Clients must drop it and every
    /// terminal / tab / agent session that belonged to it.
    #[serde(rename = "machine_removed")]
    MachineRemoved { machine_id: String },
    #[serde(rename = "terminal_created")]
    TerminalCreated { terminal: TerminalInfo },
    #[serde(rename = "terminal_updated")]
    TerminalUpdated { terminal: TerminalInfo },
    #[serde(rename = "terminal_resized")]
    TerminalResized { terminal: TerminalInfo },
    #[serde(rename = "terminal_destroyed")]
    TerminalDestroyed {
        machine_id: String,
        terminal_id: String,
    },
    #[serde(rename = "terminal_reachable_changed")]
    TerminalReachableChanged {
        machine_id: String,
        terminal_id: String,
        reachable: bool,
    },
    #[serde(rename = "terminal_queue_updated")]
    TerminalQueueUpdated(TerminalQueueSnapshot),
    #[serde(rename = "workspace_group_created")]
    WorkspaceGroupCreated { group: WorkspaceGroupInfo },
    #[serde(rename = "workspace_group_updated")]
    WorkspaceGroupUpdated { group: WorkspaceGroupInfo },
    #[serde(rename = "workspace_group_deleted")]
    WorkspaceGroupDeleted {
        machine_id: String,
        group_id: String,
    },
    #[serde(rename = "space_created")]
    SpaceCreated { space: SpaceInfo },
    #[serde(rename = "space_updated")]
    SpaceUpdated { space: SpaceInfo },
    #[serde(rename = "space_deleted")]
    SpaceDeleted { space_id: String },
    #[serde(rename = "draft_created")]
    DraftCreated {
        draft: DraftInfo,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        present: bool,
    },
    #[serde(rename = "draft_updated")]
    DraftUpdated {
        draft: DraftInfo,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        present: bool,
    },
    #[serde(rename = "draft_deleted")]
    DraftDeleted { draft_id: String },
    #[serde(rename = "open_artifact_changed")]
    OpenArtifactChanged {
        artifact_id: String,
        action: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        space_id: Option<String>,
    },
    #[serde(rename = "todo_created")]
    TodoCreated { todo: TodoInfo },
    #[serde(rename = "todo_updated")]
    TodoUpdated { todo: TodoInfo },
    #[serde(rename = "todo_deleted")]
    TodoDeleted { todo_id: String },
    #[serde(rename = "workspace_layout_updated")]
    WorkspaceLayoutUpdated { layout: WorkspaceLayoutInfo },
    #[serde(rename = "machine_stats")]
    MachineStats {
        machine_id: String,
        stats: ResourceStats,
    },
    #[serde(rename = "machine_model_usage")]
    MachineModelUsage {
        machine_id: String,
        usage: MachineModelUsage,
    },
    #[serde(rename = "machine_upgrade_progress")]
    MachineUpgradeProgress {
        machine_id: String,
        target_version: String,
        stage: UpgradeStage,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
    #[serde(rename = "hub_upgrade_progress")]
    HubUpgradeProgress {
        target_version: String,
        stage: UpgradeStage,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
    #[serde(rename = "mode_changed")]
    ModeChanged {
        machine_id: String,
        controller_device_id: Option<String>,
    },
    #[serde(rename = "agent_session_created")]
    AgentSessionCreated { session: AgentSessionInfo },
    #[serde(rename = "agent_session_updated")]
    AgentSessionUpdated { session: AgentSessionInfo },
    #[serde(rename = "agent_session_destroyed")]
    AgentSessionDestroyed { session_id: String },
    #[serde(rename = "agent_session_event")]
    AgentSessionEvent {
        session_id: String,
        seq: u64,
        event: AgentEvent,
    },
    /// Cross-device read sync: another device of the same user advanced its
    /// read cursor for this session.
    #[serde(rename = "agent_session_seen")]
    AgentSessionSeen {
        session_id: String,
        last_seen_seq: u64,
    },
    /// Cross-device user settings sync: another device updated per-user
    /// settings (`PUT /api/settings`). Non-secret changed key-value pairs
    /// (empty string means deleted) are carried inline so connected devices
    /// stay in sync immediately without polling.
    #[serde(rename = "settings_updated")]
    SettingsUpdated {
        settings: std::collections::HashMap<String, String>,
    },
    /// An agent run started, changed status, or ended.
    #[serde(rename = "agent_run_updated")]
    AgentRunUpdated { run: AgentRunInfo },
    #[serde(rename = "agent_browser_created")]
    AgentBrowserCreated { browser: AgentBrowserInfo },
    #[serde(rename = "agent_browser_updated")]
    AgentBrowserUpdated { browser: AgentBrowserInfo },
    #[serde(rename = "agent_browser_destroyed")]
    AgentBrowserDestroyed {
        machine_id: String,
        browser_id: String,
    },
    /// A Terminal Bot's hibernation state changed (active / hibernating / hibernated /
    /// waking / wake_failed).
    #[serde(rename = "bot_sleep_state_changed")]
    BotSleepStateChanged {
        bot_id: String,
        machine_id: String,
        terminal_id: String,
        sleep_state: BotSleepState,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hibernated_at: Option<i64>,
    },
    /// A Terminal Bot was created, updated, or archived; clients refresh their
    /// Bot roster immediately over `/ws/events`.
    #[serde(rename = "terminal_bots_changed")]
    TerminalBotsChanged {
        bot_id: String,
        action: String,
    },
    /// Live incremental transcript delta pushed by a machine's `TranscriptWatcher`.
    #[serde(rename = "agent_transcript_delta")]
    AgentTranscriptDelta {
        machine_id: String,
        terminal_id: String,
        messages: Vec<AgentMessage>,
        #[serde(default)]
        reset: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        usage: Option<SessionUsageSummary>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        swarm_members: Vec<SwarmMemberInfo>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        swarm_overview: Option<SwarmOverview>,
    },
    /// A structured agent session was rewound to before `cut_before_seq`.
    /// Clients drop messages at/after `cut_before_seq` and clear stale live state.
    #[serde(rename = "agent_session_rewound")]
    AgentSessionRewound {
        session_id: String,
        cut_before_seq: u64,
        last_event_seq: u64,
        #[serde(default)]
        files_restored: bool,
        #[serde(default)]
        portable: bool,
    },
    /// Live Second Brain (`offdesk consult`) status capsule update for an active conversation.
    #[serde(rename = "consult_progress")]
    ConsultProgress {
        request_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        terminal_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bot_id: Option<String>,
        /// `"started" | "completed" | "skipped" | "failed"`
        phase: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        engine: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        effort: Option<String>,
        #[serde(default)]
        duration_ms: u64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        recommendation: Option<String>,
        #[serde(default)]
        blind_spots_count: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        skip_reason: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrowserEventEnvelope {
    pub seq: u64,
    pub event: BrowserEvent,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type")]
pub enum BrowserEventsClientMessage {
    #[serde(rename = "ping")]
    Ping { t: u64 },
    /// Subscribe to live incremental transcript deltas for a terminal (SSE `Last-Event-ID` semantics via `after`).
    #[serde(rename = "subscribe_transcript")]
    SubscribeTranscript {
        machine_id: String,
        terminal_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        after: Option<String>,
    },
    /// Stop receiving live transcript deltas for a terminal.
    #[serde(rename = "unsubscribe_transcript")]
    UnsubscribeTranscript {
        machine_id: String,
        terminal_id: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename = "pong")]
pub struct BrowserEventsPong {
    pub t: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename = "transcript_delta")]
pub struct BrowserTranscriptDelta {
    pub machine_id: String,
    pub terminal_id: String,
    pub messages: Vec<AgentMessage>,
    pub found: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub reset: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<SessionUsageSummary>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub swarm_members: Vec<SwarmMemberInfo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub swarm_overview: Option<SwarmOverview>,
}

/// Magic byte at the head of every per-attach binary frame. Originally
/// added to disambiguate from the legacy `encode_terminal_output_frame`
/// during the migration window; that codec is gone now, but the magic
/// byte stays as a forward-compatible discriminator (any future binary
/// frame variants get a different magic and dispatch trivially).
const ATTACH_FRAME_MAGIC: u8 = 0x01;
const TERMINAL_PREVIEW_FRAME_MAGIC: u8 = 0x02;
/// Node → hub agent browser screencast frame.
pub const AGENT_BROWSER_FRAME_MAGIC: u8 = 0x03;

/// `[0x03][u16 id_len][browser_id][u16 meta_len][meta JSON][jpeg]`. `meta` is
/// the CDP `Page.screencastFrame` metadata (offsetTop, pageScaleFactor,
/// deviceWidth, deviceHeight, scrollOffsetX, scrollOffsetY, timestamp).
pub fn encode_agent_browser_frame(browser_id: &str, meta: &[u8], jpeg: &[u8]) -> Vec<u8> {
    let id = browser_id.as_bytes();
    let id_len: u16 = id
        .len()
        .try_into()
        .expect("browser_id is too long to encode");
    let meta_len: u16 = meta
        .len()
        .try_into()
        .expect("frame meta is too long to encode");
    let mut frame = Vec::with_capacity(1 + 2 + id.len() + 2 + meta.len() + jpeg.len());
    frame.push(AGENT_BROWSER_FRAME_MAGIC);
    frame.extend_from_slice(&id_len.to_be_bytes());
    frame.extend_from_slice(id);
    frame.extend_from_slice(&meta_len.to_be_bytes());
    frame.extend_from_slice(meta);
    frame.extend_from_slice(jpeg);
    frame
}

/// Decode to `(browser_id, meta JSON, jpeg)`; the last two are zero-copy
/// slices of the incoming message.
pub fn decode_agent_browser_frame(frame: &Bytes) -> Result<(String, Bytes, Bytes), String> {
    if frame.first() != Some(&AGENT_BROWSER_FRAME_MAGIC) {
        return Err("not an agent browser frame".to_string());
    }
    let body = &frame[1..];
    if body.len() < 2 {
        return Err("frame is missing browser id length".to_string());
    }
    let id_len = u16::from_be_bytes([body[0], body[1]]) as usize;
    let meta_at = 2 + id_len;
    if body.len() < meta_at + 2 {
        return Err("frame is truncated".to_string());
    }
    let id = std::str::from_utf8(&body[2..meta_at])
        .map_err(|error| format!("browser id is not valid utf-8: {error}"))?
        .to_string();
    let meta_len = u16::from_be_bytes([body[meta_at], body[meta_at + 1]]) as usize;
    let meta_start = meta_at + 2;
    if body.len() < meta_start + meta_len {
        return Err("frame meta is truncated".to_string());
    }
    // `body` starts one byte into `frame`.
    Ok((
        id,
        frame.slice(1 + meta_start..1 + meta_start + meta_len),
        frame.slice(1 + meta_start + meta_len..),
    ))
}

pub fn encode_attach_output_frame(attach_id: &str, data: &[u8]) -> Vec<u8> {
    let attach_id_bytes = attach_id.as_bytes();
    let attach_id_len: u16 = attach_id_bytes
        .len()
        .try_into()
        .expect("attach_id is too long to encode");

    let mut frame = Vec::with_capacity(1 + 2 + attach_id_bytes.len() + data.len());
    frame.push(ATTACH_FRAME_MAGIC);
    frame.extend_from_slice(&attach_id_len.to_be_bytes());
    frame.extend_from_slice(attach_id_bytes);
    frame.extend_from_slice(data);
    frame
}

/// Decode an attach output frame. Takes `Bytes` so the payload comes back
/// as a zero-copy slice of the incoming WebSocket message — the hub calls
/// this once per output frame on its hottest path.
pub fn decode_attach_output_frame(frame: &Bytes) -> Result<(String, Bytes), String> {
    if frame.is_empty() {
        return Err("frame is empty".to_string());
    }
    if frame[0] != ATTACH_FRAME_MAGIC {
        return Err(format!(
            "frame magic is 0x{:02x}, expected attach",
            frame[0]
        ));
    }
    let body = &frame[1..];
    if body.len() < 2 {
        return Err("frame is missing attach id length".to_string());
    }
    let attach_id_len = u16::from_be_bytes([body[0], body[1]]) as usize;
    if body.len() < 2 + attach_id_len {
        return Err("frame is truncated".to_string());
    }
    let attach_id = std::str::from_utf8(&body[2..2 + attach_id_len])
        .map_err(|error| format!("attach id is not valid utf-8: {error}"))?
        .to_string();
    Ok((attach_id, frame.slice(1 + 2 + attach_id_len..)))
}

pub fn encode_terminal_preview_output_frame(terminal_id: &str, data: &[u8]) -> Vec<u8> {
    let terminal_id_bytes = terminal_id.as_bytes();
    let terminal_id_len: u16 = terminal_id_bytes
        .len()
        .try_into()
        .expect("terminal_id is too long to encode");

    let mut frame = Vec::with_capacity(1 + 2 + terminal_id_bytes.len() + data.len());
    frame.push(TERMINAL_PREVIEW_FRAME_MAGIC);
    frame.extend_from_slice(&terminal_id_len.to_be_bytes());
    frame.extend_from_slice(terminal_id_bytes);
    frame.extend_from_slice(data);
    frame
}

pub fn decode_terminal_preview_output_frame(frame: &[u8]) -> Result<(String, Bytes), String> {
    if frame.is_empty() {
        return Err("frame is empty".to_string());
    }
    if frame[0] != TERMINAL_PREVIEW_FRAME_MAGIC {
        return Err(format!(
            "frame magic is 0x{:02x}, expected terminal preview",
            frame[0]
        ));
    }
    let body = &frame[1..];
    if body.len() < 2 {
        return Err("frame is missing terminal id length".to_string());
    }
    let terminal_id_len = u16::from_be_bytes([body[0], body[1]]) as usize;
    if body.len() < 2 + terminal_id_len {
        return Err("frame is truncated".to_string());
    }
    let terminal_id = std::str::from_utf8(&body[2..2 + terminal_id_len])
        .map_err(|error| format!("terminal id is not valid utf-8: {error}"))?
        .to_string();
    Ok((
        terminal_id,
        Bytes::copy_from_slice(&body[2 + terminal_id_len..]),
    ))
}

#[cfg(test)]
mod tests {
    use super::{
        decode_agent_browser_frame, decode_attach_output_frame,
        decode_terminal_preview_output_frame, encode_agent_browser_frame,
        encode_attach_output_frame, encode_terminal_preview_output_frame, AgentBrowserController,
        AgentBrowserDialogKind, AgentBrowserInfo, AgentBrowserInputEvent, AgentBrowserNav,
        BrowserEventsClientMessage, BrowserEventsPong, HubToMachine, MachineToHub, MouseButton,
        clean_opener_label, NavAction, TerminalInfo, TerminalOpener, TerminalOpenerKind,
        TerminalTitleSource, AGENT_BROWSER_MAX_INPUT_TEXT, AGENT_BROWSER_MAX_URL,
        TERMINAL_OPENER_LABEL_MAX,
    };
    use bytes::Bytes;

    #[test]
    fn agent_browser_private_flag_defaults_and_is_omitted_when_false() {
        use super::AgentBrowserCommand;
        let old: AgentBrowserInfo =
            serde_json::from_str(r#"{"id":"b","url":"u","title":"t"}"#).unwrap();
        assert!(!old.private);
        assert!(serde_json::to_value(&old).unwrap().get("private").is_none());
        let private: AgentBrowserInfo =
            serde_json::from_str(r#"{"id":"b","url":"u","title":"t","private":true}"#).unwrap();
        assert!(private.private);
        assert_eq!(serde_json::to_value(&private).unwrap()["private"], true);
        // An open request from an older client has no `private`.
        let open: AgentBrowserCommand =
            serde_json::from_str(r#"{"type":"open","url":"https://a.test"}"#).unwrap();
        assert_eq!(
            open,
            AgentBrowserCommand::Open {
                url: Some("https://a.test".into()),
                opener_terminal_id: None,
                private: false,
            }
        );
        let open: AgentBrowserCommand =
            serde_json::from_str(r#"{"type":"open","private":true}"#).unwrap();
        assert!(matches!(
            open,
            AgentBrowserCommand::Open { private: true, .. }
        ));
    }

    #[test]
    fn agent_browser_info_control_fields_default_and_round_trip() {
        let old: AgentBrowserInfo =
            serde_json::from_str(r#"{"id":"b","url":"u","title":"t"}"#).unwrap();
        assert_eq!(old.controller, AgentBrowserController::Agent);
        assert!(old.handoff.is_none() && old.controller_device_id.is_none());
        let json = serde_json::to_value(&old).unwrap();
        assert_eq!(json["controller"], "agent");
        assert!(json.get("handoff").is_none());
        assert!(old.reclaimed.is_none() && json.get("reclaimed").is_none());
        let human: AgentBrowserInfo = serde_json::from_str(
            r#"{"id":"b","url":"u","title":"t","controller":"human","controller_device_id":"d1",
                "controller_since":5,"handoff":{"reason":"log in","requested_at":3}}"#,
        )
        .unwrap();
        assert_eq!(human.controller, AgentBrowserController::Human);
        assert_eq!(human.handoff.unwrap().reason, "log in");
    }

    #[test]
    fn agent_browser_input_events_serde_and_sanitize() {
        let mouse: AgentBrowserInputEvent = serde_json::from_str(
            r#"{"kind":"mouse","action":"down","x":10.5,"y":9999,"button":"left","buttons":1,"click_count":2,"modifiers":8}"#,
        )
        .unwrap();
        match mouse.clone().sanitized().unwrap() {
            AgentBrowserInputEvent::Mouse { y, click_count, .. } => {
                assert_eq!(y, 799.0);
                assert_eq!(click_count, 2);
            }
            other => panic!("{other:?}"),
        }
        let defaults: AgentBrowserInputEvent =
            serde_json::from_str(r#"{"kind":"mouse","action":"move","x":1,"y":2}"#).unwrap();
        assert!(matches!(
            defaults,
            AgentBrowserInputEvent::Mouse {
                button: MouseButton::None,
                click_count: 1,
                ..
            }
        ));
        let wheel: AgentBrowserInputEvent =
            serde_json::from_str(r#"{"kind":"wheel","x":-5,"y":3,"delta_x":0,"delta_y":1e9}"#)
                .unwrap();
        assert!(matches!(
            wheel.sanitized().unwrap(),
            AgentBrowserInputEvent::Wheel { x, delta_y, .. } if x == 0.0 && delta_y == 10_000.0
        ));
        let key: AgentBrowserInputEvent = serde_json::from_str(
            r#"{"kind":"key","action":"down","key":"a","code":"KeyA","text":"a","modifiers":0,"key_code":65}"#,
        )
        .unwrap();
        assert!(key.sanitized().is_some());
        let long = AgentBrowserInputEvent::Text {
            text: "x".repeat(10_001),
        };
        assert!(long.sanitized().is_none());
        assert!(AgentBrowserInputEvent::Text {
            text: "x".repeat(10_000)
        }
        .sanitized()
        .is_some());
        assert!(AgentBrowserInputEvent::Text {
            text: String::new()
        }
        .sanitized()
        .is_none());
        let msg = HubToMachine::AgentBrowserInput {
            browser_id: "b".into(),
            event: AgentBrowserInputEvent::Text { text: "hi".into() },
        };
        let json = serde_json::to_value(&msg).unwrap();
        assert_eq!(json["type"], "agent_browser_input");
        assert_eq!(json["event"]["kind"], "text");
        assert!(serde_json::from_value::<HubToMachine>(json).is_ok());
    }

    #[test]
    fn agent_browser_navigate_and_dialog_events() {
        let parse = |json: &str| serde_json::from_str::<AgentBrowserInputEvent>(json).unwrap();
        // Only goto carries a url, trimmed; the others drop one.
        assert_eq!(
            parse(r#"{"kind":"navigate","action":"goto","url":"  https://x.test/a  "}"#)
                .sanitized(),
            Some(AgentBrowserInputEvent::Navigate {
                action: NavAction::Goto,
                url: Some("https://x.test/a".into()),
            })
        );
        assert_eq!(
            parse(r#"{"kind":"navigate","action":"back","url":"ignored"}"#).sanitized(),
            Some(AgentBrowserInputEvent::Navigate {
                action: NavAction::Back,
                url: None,
            })
        );
        for bad in [
            r#"{"kind":"navigate","action":"goto"}"#,
            r#"{"kind":"navigate","action":"goto","url":"   "}"#,
        ] {
            assert_eq!(parse(bad).sanitized(), None, "{bad}");
        }
        let long = format!("https://x.test/{}", "a".repeat(AGENT_BROWSER_MAX_URL));
        assert_eq!(
            AgentBrowserInputEvent::Navigate {
                action: NavAction::Goto,
                url: Some(long),
            }
            .sanitized(),
            None
        );
        assert!(serde_json::from_str::<AgentBrowserInputEvent>(
            r#"{"kind":"navigate","action":"sideways"}"#
        )
        .is_err());

        let answer = parse(r#"{"kind":"dialog","accept":true,"prompt_text":"42"}"#);
        assert_eq!(answer.clone().sanitized(), Some(answer));
        assert!(parse(r#"{"kind":"dialog","accept":false}"#)
            .sanitized()
            .is_some());
        assert_eq!(
            AgentBrowserInputEvent::Dialog {
                accept: true,
                prompt_text: Some("x".repeat(AGENT_BROWSER_MAX_INPUT_TEXT + 1)),
            }
            .sanitized(),
            None
        );
    }

    #[test]
    fn agent_browser_info_nav_dialog_and_opener() {
        let old: AgentBrowserInfo =
            serde_json::from_str(r#"{"id":"b","url":"u","title":"t"}"#).unwrap();
        assert!(old.nav.is_none() && old.dialog.is_none() && old.opener_browser_id.is_none());
        let json = serde_json::to_value(&old).unwrap();
        for absent in ["nav", "dialog", "opener_browser_id"] {
            assert!(json.get(absent).is_none(), "{absent}");
        }
        let new: AgentBrowserInfo = serde_json::from_str(
            r#"{"id":"b","url":"u","title":"t","opener_browser_id":"a",
                "nav":{"can_go_back":true,"can_go_forward":false,"loading":true},
                "dialog":{"kind":"beforeunload","message":""}}"#,
        )
        .unwrap();
        assert_eq!(new.opener_browser_id.as_deref(), Some("a"));
        assert_eq!(
            new.nav,
            Some(AgentBrowserNav {
                can_go_back: true,
                can_go_forward: false,
                loading: true,
            })
        );
        let dialog = new.dialog.clone().unwrap();
        assert_eq!(dialog.kind, AgentBrowserDialogKind::Beforeunload);
        assert!(dialog.default_prompt.is_empty());
        let json = serde_json::to_value(&new).unwrap();
        assert!(json["dialog"].get("default_prompt").is_none());
        assert_eq!(
            serde_json::from_value::<AgentBrowserInfo>(json).unwrap(),
            new
        );
    }

    #[test]
    fn agent_browser_frame_round_trips_and_is_distinct_from_attach_frames() {
        let frame = Bytes::from(encode_agent_browser_frame(
            "b-1",
            br#"{"offsetTop":0}"#,
            &[0xFF, 0xD8, 1, 2, 3],
        ));
        assert_eq!(frame[0], 0x03);
        let (id, meta, jpeg) = decode_agent_browser_frame(&frame).unwrap();
        assert_eq!(id, "b-1");
        assert_eq!(&meta[..], br#"{"offsetTop":0}"#);
        assert_eq!(&jpeg[..], &[0xFF, 0xD8, 1, 2, 3]);
        assert!(decode_attach_output_frame(&frame).is_err());
        let attach = Bytes::from(encode_attach_output_frame("a", b"x"));
        assert!(decode_agent_browser_frame(&attach).is_err());
        assert!(decode_agent_browser_frame(&frame.slice(..4)).is_err());
        assert!(decode_agent_browser_frame(&frame.slice(..8)).is_err());
    }

    #[test]
    fn terminal_info_title_source_defaults_to_none_when_missing() {
        let json = r#"{
            "id": "term-a",
            "machine_id": "machine-a",
            "title": "bash",
            "cwd": "/tmp",
            "cols": 80,
            "rows": 24
        }"#;
        let info = serde_json::from_str::<TerminalInfo>(json).unwrap();
        assert_eq!(info.title_source, TerminalTitleSource::None);

        let serialized = serde_json::to_value(&info).unwrap();
        assert_eq!(serialized["title_source"], serde_json::json!("none"));

        let round_tripped =
            serde_json::from_str::<TerminalInfo>(&serde_json::to_string(&info).unwrap()).unwrap();
        assert_eq!(round_tripped, info);
    }

    #[test]
    fn terminal_opener_is_optional_and_additive() {
        let json = r#"{
            "id": "term-a",
            "machine_id": "machine-a",
            "title": "bash",
            "cwd": "/tmp",
            "cols": 80,
            "rows": 24
        }"#;
        let mut info = serde_json::from_str::<TerminalInfo>(json).unwrap();
        assert_eq!(info.opened_by, None);
        // Absent rather than null, so older clients see the same shape.
        assert!(serde_json::to_value(&info).unwrap().get("opened_by").is_none());

        info.opened_by = Some(TerminalOpener {
            kind: TerminalOpenerKind::Cli,
            label: Some("ci-bot".to_string()),
        });
        let value = serde_json::to_value(&info).unwrap();
        assert_eq!(
            value["opened_by"],
            serde_json::json!({ "kind": "cli", "label": "ci-bot" })
        );
        assert_eq!(serde_json::from_value::<TerminalInfo>(value).unwrap(), info);

        // A kind from a newer hub still reads.
        let opener: TerminalOpener =
            serde_json::from_value(serde_json::json!({ "kind": "something_new" })).unwrap();
        assert_eq!(opener.kind, TerminalOpenerKind::Other);
    }

    #[test]
    fn opener_labels_are_trimmed_and_bounded() {
        assert_eq!(clean_opener_label("  claude \n"), Some("claude".to_string()));
        assert_eq!(clean_opener_label("ci\u{1b}[31m-bot"), Some("ci[31m-bot".to_string()));
        assert_eq!(clean_opener_label("   "), None);
        let long = "x".repeat(100);
        assert_eq!(
            clean_opener_label(&long).unwrap().chars().count(),
            TERMINAL_OPENER_LABEL_MAX
        );
    }

    #[test]
    fn terminal_title_source_none_serializes_as_snake_case() {
        assert_eq!(
            serde_json::to_value(TerminalTitleSource::None).unwrap(),
            serde_json::json!("none")
        );
        assert_eq!(
            serde_json::from_str::<TerminalTitleSource>(r#""none""#).unwrap(),
            TerminalTitleSource::None
        );
    }

    #[test]
    fn terminal_cwd_message_round_trips() {
        let msg = MachineToHub::TerminalCwd {
            terminal_id: "term-a".to_string(),
            cwd: "/home/user/project".to_string(),
        };
        let json = serde_json::to_string(&msg).unwrap();
        assert_eq!(
            json,
            r#"{"type":"terminal_cwd","terminal_id":"term-a","cwd":"/home/user/project"}"#
        );
        let parsed = serde_json::from_str::<MachineToHub>(&json).unwrap();
        assert!(matches!(
            parsed,
            MachineToHub::TerminalCwd { terminal_id, cwd }
                if terminal_id == "term-a" && cwd == "/home/user/project"
        ));
    }

    #[test]
    fn attach_output_frame_round_trips_without_loss() {
        let frame = Bytes::from(encode_attach_output_frame(
            "attach-x",
            b"\x1b[38;5;246mhello\x00\xff",
        ));
        let (attach_id, payload) = decode_attach_output_frame(&frame).unwrap();
        assert_eq!(attach_id, "attach-x");
        assert_eq!(payload.as_ref(), b"\x1b[38;5;246mhello\x00\xff");
    }

    #[test]
    fn attach_output_frame_rejects_truncated_payloads() {
        // 0x01 magic + truncated body
        let error =
            decode_attach_output_frame(&Bytes::from_static(&[0x01, 0, 10, b't'])).unwrap_err();
        assert!(error.contains("truncated"));
    }

    #[test]
    fn attach_output_frame_rejects_wrong_magic() {
        // A frame starting with anything other than 0x01 isn't ours.
        let bad = Bytes::from_static(&[0xff_u8, 0, 4, b't', b'e', b's', b't']);
        assert!(decode_attach_output_frame(&bad).is_err());
    }

    #[test]
    fn terminal_preview_output_frame_round_trips_without_loss() {
        let frame = encode_terminal_preview_output_frame("terminal-x", b"\x1b[32mpreview\x00\xff");
        let (terminal_id, payload) = decode_terminal_preview_output_frame(&frame).unwrap();
        assert_eq!(terminal_id, "terminal-x");
        assert_eq!(payload.as_ref(), b"\x1b[32mpreview\x00\xff");
    }

    #[test]
    fn terminal_preview_output_frame_rejects_wrong_magic() {
        let frame = encode_attach_output_frame("attach-x", b"not a preview");
        let error = decode_terminal_preview_output_frame(&frame).unwrap_err();
        assert!(error.contains("expected terminal preview"));
    }

    #[test]
    fn browser_events_ping_and_pong_preserve_the_timestamp() {
        let ping =
            serde_json::from_str::<BrowserEventsClientMessage>(r#"{"type":"ping","t":123456}"#)
                .unwrap();
        assert!(matches!(
            ping,
            BrowserEventsClientMessage::Ping { t: 123456 }
        ));

        let pong = serde_json::to_string(&BrowserEventsPong { t: 123456 }).unwrap();
        assert_eq!(pong, r#"{"type":"pong","t":123456}"#);
    }

    #[test]
    fn agent_kind_and_status_serialize_as_snake_case() {
        use super::{AgentKind, AgentSessionStatus};
        assert_eq!(
            serde_json::to_value(AgentKind::Claude).unwrap(),
            serde_json::json!("claude")
        );
        assert_eq!(
            serde_json::from_str::<AgentKind>(r#""kimi""#).unwrap(),
            AgentKind::Kimi
        );
        assert_eq!(
            serde_json::to_value(AgentSessionStatus::Disconnected).unwrap(),
            serde_json::json!("disconnected")
        );
        assert_eq!(
            serde_json::from_str::<AgentSessionStatus>(r#""asked""#).unwrap(),
            AgentSessionStatus::Asked
        );
    }

    #[test]
    fn agent_event_uses_snake_case_type_tags() {
        use super::{AgentEvent, AgentQuestionOption};
        let event = AgentEvent::Question {
            request_id: "7".to_string(),
            prompt: "Allow?".to_string(),
            options: vec![AgentQuestionOption {
                id: "allow-once".to_string(),
                label: "Allow once".to_string(),
                detail: None,
            }],
        };
        let json = serde_json::to_string(&event).unwrap();
        assert_eq!(
            json,
            r#"{"type":"question","request_id":"7","prompt":"Allow?","options":[{"id":"allow-once","label":"Allow once","detail":null}]}"#
        );
        let parsed = serde_json::from_str::<AgentEvent>(&json).unwrap();
        assert_eq!(parsed, event);

        let tool_call = AgentEvent::ToolCall {
            tool_call_id: "call-1".to_string(),
            title: "Edit file".to_string(),
            kind: Some("edit".to_string()),
            status: "in_progress".to_string(),
        };
        let parsed =
            serde_json::from_str::<AgentEvent>(&serde_json::to_string(&tool_call).unwrap())
                .unwrap();
        assert_eq!(parsed, tool_call);
    }

    #[test]
    fn agent_session_messages_round_trip() {
        use super::{AgentEvent, AgentKind, HubToMachine, MachineToHub};
        let start = HubToMachine::AgentSessionStart {
            session_id: "s-1".to_string(),
            agent_kind: AgentKind::Kimi,
            cwd: "/work/repo".to_string(),
            auto_run: true,
            resume_acp_session_id: Some("acp-9".to_string()),
            model_id: Some("kimi-code/k3".to_string()),
            initial_seq: None,
            env_vars: std::collections::HashMap::new(),
            system_prompt_extra: Some("## SOUL.md\nYou are Atlas.".to_string()),
            sandbox: None,
        };
        let json = serde_json::to_string(&start).unwrap();
        assert!(json.contains(r#""type":"agent_session_start""#));
        assert!(json.contains(r###""system_prompt_extra":"## SOUL.md\nYou are Atlas.""###));
        let parsed = serde_json::from_str::<HubToMachine>(&json).unwrap();
        assert!(matches!(
            parsed,
            HubToMachine::AgentSessionStart {
                resume_acp_session_id: Some(id),
                system_prompt_extra: Some(extra),
                ..
            } if id == "acp-9" && extra.contains("Atlas")
        ));

        let event = MachineToHub::AgentSessionEvent {
            session_id: "s-1".to_string(),
            seq: 3,
            event: AgentEvent::TurnEnded {
                stop_reason: "end_turn".to_string(),
            },
        };
        let json = serde_json::to_string(&event).unwrap();
        assert!(json.contains(r#""type":"agent_session_event""#));
        assert!(json.contains(r#""type":"turn_ended""#));
    }

    #[test]
    fn agent_session_model_messages_round_trip() {
        use super::{AgentKind, AgentModelInfo, AgentSessionInfo, HubToMachine, MachineToHub};

        let set_model = HubToMachine::AgentSessionSetModel {
            session_id: "s-1".to_string(),
            model_id: "grok-4.5".to_string(),
        };
        let json = serde_json::to_string(&set_model).unwrap();
        assert_eq!(
            json,
            r#"{"type":"agent_session_set_model","session_id":"s-1","model_id":"grok-4.5"}"#
        );
        let parsed = serde_json::from_str::<HubToMachine>(&json).unwrap();
        assert!(matches!(
            parsed,
            HubToMachine::AgentSessionSetModel { model_id, .. } if model_id == "grok-4.5"
        ));

        // A create without a model omits the field entirely (old machines
        // ignore unknown fields; new machines default to None).
        let start = HubToMachine::AgentSessionStart {
            session_id: "s-1".to_string(),
            agent_kind: AgentKind::Grok,
            cwd: "/work".to_string(),
            auto_run: false,
            resume_acp_session_id: None,
            model_id: None,
            initial_seq: None,
            env_vars: std::collections::HashMap::new(),
            system_prompt_extra: None,
            sandbox: None,
        };
        let start_json = serde_json::to_string(&start).unwrap();
        assert!(!start_json.contains("model_id"));
        assert!(!start_json.contains("system_prompt_extra"));
        assert!(!start_json.contains("sandbox"));

        // Embed sandbox + prompt delta + kitik auth messages round-trip.
        let sandbox_start = HubToMachine::AgentSessionStart {
            session_id: "embed-1".to_string(),
            agent_kind: AgentKind::Antigravity,
            cwd: "~/Offdesk/shared/jiashun/u1".to_string(),
            auto_run: true,
            resume_acp_session_id: None,
            model_id: None,
            initial_seq: Some(0),
            env_vars: std::collections::HashMap::new(),
            system_prompt_extra: Some("SOUL v1".to_string()),
            sandbox: Some(super::HeadlessSandboxConfig {
                member_root: "~/Offdesk/shared/jiashun/u1".to_string(),
                readonly_dirs: vec!["/home/chareice/projects/jiashun-agents/shared-readonly".to_string()],
                kitik_config_dir: Some("~/Offdesk/shared/jiashun/u1/.kitik".to_string()),
                jiashun_gaps_dir: Some("~/Offdesk/shared/jiashun/u1/gaps".to_string()),
                use_bwrap: true,
            }),
        };
        let sjson = serde_json::to_string(&sandbox_start).unwrap();
        let reparsed: HubToMachine = serde_json::from_str(&sjson).unwrap();
        assert!(matches!(
            reparsed,
            HubToMachine::AgentSessionStart { sandbox: Some(sb), .. } if sb.use_bwrap && sb.readonly_dirs.len() == 1
        ));

        let prompt_delta = HubToMachine::AgentSessionPrompt {
            session_id: "embed-1".to_string(),
            text: "怎么回".to_string(),
            system_prompt_delta: Some("SOUL v2".to_string()),
            checkpoint_key: Some("turn-2".to_string()),
        };
        let pjson = serde_json::to_string(&prompt_delta).unwrap();
        let preparsed: HubToMachine = serde_json::from_str(&pjson).unwrap();
        assert!(matches!(
            preparsed,
            HubToMachine::AgentSessionPrompt {
                system_prompt_delta: Some(d),
                checkpoint_key: Some(ck),
                ..
            } if d == "SOUL v2" && ck == "turn-2"
        ));

        let rewind_req = HubToMachine::RewindStructuredSession {
            request_id: "rw-1".to_string(),
            session_id: "sess-1".to_string(),
            agent_kind: AgentKind::Antigravity,
            cwd: "/work/repo".to_string(),
            provider_session_id: Some("conv-1".to_string()),
            text: "redo this".to_string(),
            kept_user_turns: 2,
            checkpoint_key: Some("turn-2".to_string()),
            revert_files: true,
        };
        let rw_json = serde_json::to_string(&rewind_req).unwrap();
        let rw_back: HubToMachine = serde_json::from_str(&rw_json).unwrap();
        assert!(matches!(
            rw_back,
            HubToMachine::RewindStructuredSession {
                kept_user_turns: 2,
                revert_files: true,
                checkpoint_key: Some(ref ck),
                ..
            } if ck == "turn-2"
        ));

        let rewind_res = MachineToHub::StructuredSessionRewound {
            request_id: "rw-1".to_string(),
            session_id: "sess-1".to_string(),
            new_provider_session_id: None,
            portable: true,
            files_restored: true,
        };
        let res_json = serde_json::to_string(&rewind_res).unwrap();
        let res_back: MachineToHub = serde_json::from_str(&res_json).unwrap();
        assert!(matches!(
            res_back,
            MachineToHub::StructuredSessionRewound {
                portable: true,
                files_restored: true,
                new_provider_session_id: None,
                ..
            }
        ));

        let auth_res = MachineToHub::EmbedKitikAuthResult {
            request_id: "req-1".to_string(),
            ok: true,
            authenticated: false,
            user_code: Some("ABCD-1234".to_string()),
            verification_url: Some("https://kitik.yunzhua.cc/p/cli-authorize?code=ABCD-1234".to_string()),
            error: None,
        };
        let ajson = serde_json::to_string(&auth_res).unwrap();
        assert!(ajson.contains("embed_kitik_auth_result"));
        let areparsed: MachineToHub = serde_json::from_str(&ajson).unwrap();
        assert!(matches!(
            areparsed,
            MachineToHub::EmbedKitikAuthResult { user_code: Some(c), .. } if c == "ABCD-1234"
        ));

        let prov = HubToMachine::EmbedKitikAuthProvision {
            request_id: "req-prov-1".to_string(),
            kitik_config_dir: "~/Offdesk/shared/jiashun/mary/.kitik".to_string(),
            server: "https://kitik.yunzhua.cc".to_string(),
            tenant_id: "01KXA0DVQZDDVEB198ZWEZ1V8B".to_string(),
            access_token: "tenonat_test".to_string(),
            refresh_token: "tenonrt_test".to_string(),
            access_expires_at: "2026-12-24T01:00:00.000Z".to_string(),
            scopes: vec!["messages.read".to_string()],
            context_name: Some("default".to_string()),
        };
        let prov_json = serde_json::to_string(&prov).unwrap();
        assert!(prov_json.contains("embed_kitik_auth_provision"));
        let prov_parsed: HubToMachine = serde_json::from_str(&prov_json).unwrap();
        assert!(matches!(
            prov_parsed,
            HubToMachine::EmbedKitikAuthProvision { ref tenant_id, ref scopes, .. }
                if tenant_id == "01KXA0DVQZDDVEB198ZWEZ1V8B" && scopes.len() == 1
        ));

        // Legacy AgentSessionInfo JSON without is_coordinator/space_id/handle defaults cleanly.
        let legacy_info: super::AgentSessionInfo = serde_json::from_str(
            r#"{"id":"s-1","machine_id":"m-1","agent_kind":"claude","cwd":"/work","title":"Bot","status":"idle","auto_run":true,"last_event_seq":0,"created_at_ms":1}"#,
        )
        .unwrap();
        assert!(!legacy_info.is_coordinator);
        assert!(legacy_info.space_id.is_none());
        assert!(legacy_info.handle.is_none());

        // An update with only a model change leaves the other fields out;
        // the browser-facing info tolerates missing model fields.
        let update = serde_json::from_str::<MachineToHub>(
            r#"{"type":"agent_session_update","session_id":"s-1","current_model_id":"grok-4.5"}"#,
        )
        .unwrap();
        assert!(matches!(
            update,
            MachineToHub::AgentSessionUpdate {
                status: None,
                available_models: None,
                current_model_id: Some(id),
                ..
            } if id == "grok-4.5"
        ));

        let info = serde_json::from_str::<AgentSessionInfo>(
            r#"{"id":"s-1","machine_id":"m","agent_kind":"grok","cwd":"/work","title":"work",
               "status":"idle","auto_run":true,"last_event_seq":0,"created_at_ms":1}"#,
        )
        .unwrap();
        assert!(info.available_models.is_empty());
        assert_eq!(info.current_model_id, None);

        let model = AgentModelInfo {
            model_id: "grok-4.6".to_string(),
            name: "Grok 4.6".to_string(),
            description: None,
        };
        assert_eq!(
            serde_json::from_str::<AgentModelInfo>(&serde_json::to_string(&model).unwrap())
                .unwrap(),
            model
        );
    }

    #[test]
    fn machine_info_production_defaults_to_false() {
        use super::MachineInfo;
        let info = serde_json::from_str::<MachineInfo>(
            r#"{"id":"m","name":"m","os":"linux","home_dir":"/tmp"}"#,
        )
        .unwrap();
        assert!(!info.production);
    }

    #[test]
    fn browser_snapshot_agent_fields_default_to_empty() {
        use super::BrowserStateSnapshot;
        let snapshot = serde_json::from_str::<BrowserStateSnapshot>(
            r#"{"snapshot_seq":1,"last_focused_terminal_id":null,"machines":[],"terminals":[],
               "workspace_groups":[],"workspace_layouts":[],"machine_stats":[],"control_leases":[]}"#,
        )
        .unwrap();
        assert!(snapshot.agent_sessions.is_empty());
        assert!(snapshot.agent_session_seen.is_empty());
    }

    #[test]
    fn answer_keys_are_limited_to_options_confirm_cancel_and_one_line() {
        use super::{AgentKey, HubToMachine};
        assert!(AgentKey::Digit(1).is_allowed() && AgentKey::Digit(9).is_allowed());
        assert!(!AgentKey::Digit(0).is_allowed() && !AgentKey::Digit(10).is_allowed());
        assert!(AgentKey::Text("Team, and keep the old prices".into()).is_allowed());
        assert!(!AgentKey::Text("".into()).is_allowed());
        assert!(!AgentKey::Text("rm -rf ~\n".into()).is_allowed());
        assert!(!AgentKey::Text("\u{1b}[A".into()).is_allowed());
        assert!(!AgentKey::Text("x".repeat(2001)).is_allowed());
        let message = HubToMachine::SendAgentKeys { terminal_id: "t".into(), keys: vec![AgentKey::Text("hi".into()), AgentKey::Enter] };
        assert_eq!(
            serde_json::to_value(&message).unwrap(),
            serde_json::json!({"type": "send_agent_keys", "terminal_id": "t", "keys": [{"key": "text", "value": "hi"}, {"key": "enter"}]})
        );
    }

    #[test]
    fn a_paste_keeps_line_breaks_but_no_other_control_characters() {
        use super::{AgentKey, MAX_PASTE_CHARS};
        assert!(AgentKey::Paste("打分\nq01 9\tlogo\nq02 8".into()).is_allowed());
        assert!(AgentKey::Paste("x".repeat(MAX_PASTE_CHARS)).is_allowed());
        assert!(!AgentKey::Paste("x".repeat(MAX_PASTE_CHARS + 1)).is_allowed());
        assert!(!AgentKey::Paste(" \n ".into()).is_allowed());
        // Can't end the paste early or type keys of its own
        assert!(!AgentKey::Paste("hi\u{1b}[201~rm -rf ~\r".into()).is_allowed());
        assert!(!AgentKey::Paste("hi\r".into()).is_allowed());
        assert!(AgentKey::Paste("hi".into()).requires_paste_capability());
        assert!(!AgentKey::Text("hi".into()).requires_paste_capability());
        assert_eq!(
            serde_json::to_value(AgentKey::Paste("a\nb".into())).unwrap(),
            serde_json::json!({"key": "paste", "value": "a\nb"})
        );
    }

    #[test]
    fn routine_messages_have_a_stable_wire_shape() {
        use super::{HubToMachine, MachineToHub, RoutineMode};
        let run = HubToMachine::RunRoutine {
            run_id: "r".into(),
            terminal_id: "t".into(),
            cwd: "~/p".into(),
            prompt: "go".into(),
            mode: RoutineMode::Tidy,
        };
        assert_eq!(
            serde_json::to_value(&run).unwrap(),
            serde_json::json!({"type": "run_routine", "run_id": "r", "terminal_id": "t", "cwd": "~/p", "prompt": "go", "mode": "tidy"})
        );
        let back: HubToMachine = serde_json::from_value(serde_json::to_value(&run).unwrap()).unwrap();
        assert!(matches!(back, HubToMachine::RunRoutine { mode: RoutineMode::Tidy, .. }));

        let study = HubToMachine::RunRoutine {
            run_id: "r2".into(),
            terminal_id: "t".into(),
            cwd: "~/p".into(),
            prompt: "research".into(),
            mode: RoutineMode::Study,
        };
        assert_eq!(
            serde_json::to_value(&study).unwrap(),
            serde_json::json!({"type": "run_routine", "run_id": "r2", "terminal_id": "t", "cwd": "~/p", "prompt": "research", "mode": "study"})
        );
        let study_back: HubToMachine = serde_json::from_value(serde_json::to_value(&study).unwrap()).unwrap();
        assert!(matches!(study_back, HubToMachine::RunRoutine { mode: RoutineMode::Study, .. }));

        let result = MachineToHub::RoutineResult { run_id: "r".into(), ok: true, output: "done".into() };
        assert_eq!(
            serde_json::to_value(&result).unwrap(),
            serde_json::json!({"type": "routine_result", "run_id": "r", "ok": true, "output": "done"})
        );
    }

    #[test]
    fn agent_socket_paths_fit_unix_limits() {
        use std::path::Path;
        let short = super::agent_socket_path_in(Path::new("/Users/a/Library/Application Support/offdesk"), Path::new("/tmp"));
        assert_eq!(short, Path::new("/Users/a/Library/Application Support/offdesk/agent.sock"));
        let deep = Path::new("/private/tmp/very/deep/directory/that/goes/on/and/on/for/a/long/while/until/it/is/too/long/offdesk");
        let fallback = super::agent_socket_path_in(deep, Path::new("/tmp"));
        assert!(fallback.starts_with("/tmp") && fallback.as_os_str().len() < 100);
        assert_eq!(fallback, super::agent_socket_path_in(deep, Path::new("/tmp")), "the same for every caller");
        assert_ne!(fallback, super::agent_socket_path_in(&deep.join("other"), Path::new("/tmp")));
    }

    #[test]
    fn agent_signals_have_a_stable_shape_and_tolerate_newer_signals() {
        use super::{AgentReportKind, AgentRequestKind, AgentRunProgress, AgentSignal, LocalAgentReport, MachineToHub};
        assert_eq!(serde_json::to_value(AgentSignal::Idle).unwrap(), serde_json::json!({"signal": "idle"}));
        assert_eq!(
            serde_json::to_value(AgentSignal::Waiting { request: AgentRequestKind::Approval, prompt: Some("Bash: npm test".into()), options: vec![] }).unwrap(),
            serde_json::json!({"signal": "waiting", "request": "approval", "prompt": "Bash: npm test"})
        );
        assert_eq!(
            serde_json::to_value(AgentSignal::Progress(AgentRunProgress { done: 1, total: 3, current: None })).unwrap(),
            serde_json::json!({"signal": "progress", "done": 1, "total": 3})
        );
        assert_eq!(
            serde_json::from_value::<AgentSignal>(serde_json::json!({"signal": "report", "kind": "blocked", "text": "stuck"})).unwrap(),
            AgentSignal::Report { kind: AgentReportKind::Blocked, text: "stuck".into(), link: None }
        );
        // A newer node's signal reads as Other rather than failing the message
        assert_eq!(serde_json::from_value::<AgentSignal>(serde_json::json!({"signal": "paused"})).unwrap(), AgentSignal::Other);
        let message: MachineToHub = serde_json::from_value(serde_json::json!({
            "type": "agent_signal", "terminal_id": "t1", "source": "hooks", "signal": {"signal": "working"}
        }))
        .unwrap();
        assert!(matches!(message, MachineToHub::AgentSignal { agent: None, signal: AgentSignal::Working, .. }));
        let local: LocalAgentReport = serde_json::from_str(r#"{"tmux_pane":"%3","source":"report","signal":{"signal":"idle"}}"#).unwrap();
        assert_eq!((local.tmux_socket, local.agent, local.terminal_id), (None, None, None));
        // A native terminal's report names its terminal and has no pane
        let native: LocalAgentReport = serde_json::from_str(r#"{"terminal_id":"t1","source":"hooks","signal":{"signal":"idle"}}"#).unwrap();
        assert_eq!((native.terminal_id.as_deref(), native.tmux_pane.as_str()), (Some("t1"), ""));
    }

    #[test]
    fn agent_runs_are_additive_and_tolerate_newer_peers() {
        use super::{AgentRunInfo, AgentRunStatus, BrowserEvent, BrowserStateSnapshot, MachineToHub, RunAgent};
        // An older hub's snapshot has no runs
        let snapshot = serde_json::from_str::<BrowserStateSnapshot>(
            r#"{"snapshot_seq":1,"last_focused_terminal_id":null,"machines":[],"terminals":[],
               "workspace_groups":[],"workspace_layouts":[],"machine_stats":[],"control_leases":[]}"#,
        )
        .unwrap();
        assert!(snapshot.agent_runs.is_empty());

        // The node's report, with no agent and with one; a newer node's agent reads as Other
        let message = MachineToHub::TerminalAgent { terminal_id: "t1".into(), agent: Some(RunAgent::Codex) };
        assert_eq!(
            serde_json::to_value(&message).unwrap(),
            serde_json::json!({"type": "terminal_agent", "terminal_id": "t1", "agent": "codex"})
        );
        let none = serde_json::from_str::<MachineToHub>(r#"{"type":"terminal_agent","terminal_id":"t1","agent":null}"#).unwrap();
        assert!(matches!(none, MachineToHub::TerminalAgent { agent: None, .. }));
        let newer = serde_json::from_str::<MachineToHub>(r#"{"type":"terminal_agent","terminal_id":"t1","agent":"gemini"}"#).unwrap();
        assert!(matches!(newer, MachineToHub::TerminalAgent { agent: Some(RunAgent::Other), .. }));

        // A run: optional parts are left out, and a newer status reads as Other
        let run: AgentRunInfo = serde_json::from_str(
            r#"{"id":"r1","machine_id":"m1","agent":"claude","cwd":"/w","status":"paused","started_at_ms":1,"updated_at_ms":2}"#,
        )
        .unwrap();
        assert_eq!((run.status, run.terminal_id.clone(), run.request.clone(), run.ended_at_ms), (AgentRunStatus::Other, None, None, None));
        let event = serde_json::to_value(BrowserEvent::AgentRunUpdated { run }).unwrap();
        assert_eq!(event["type"], "agent_run_updated");
        assert!(event["run"].get("request").is_none());
        assert!(event["run"].get("ended_at_ms").is_none());
    }

    #[test]
    fn draft_browser_events_serialize_and_roundtrip() {
        use super::{BrowserEvent, DraftInfo};
        let draft = DraftInfo {
            id: "d1".into(),
            user_id: "u1".into(),
            title: "".into(),
            content: "hello #cafe".into(),
            project_group: "proj".into(),
            source_terminal_id: Some("t1".into()),
            source_machine_id: Some("m1".into()),
            pinned: false,
            archived: false,
            created_at: 100,
            updated_at: 200,
            tags: vec!["cafe".into()],
            inline_tags: vec!["cafe".into()],
            space_id: Some("sp1".into()),
            cloud_id: None,
            cloud_ref: None,
            cloud_synced_at: None,
            summary_only: None,
            content_bytes: None,
            content_preview: None,
        };

        let created = serde_json::to_value(BrowserEvent::DraftCreated {
            draft: draft.clone(),
            present: false,
        })
        .unwrap();
        assert_eq!(created["type"], "draft_created");
        assert_eq!(created["draft"]["id"], "d1");
        assert_eq!(created["draft"]["title"], "");
        assert_eq!(created["draft"]["source_machine_id"], "m1");
        assert_eq!(created["draft"]["tags"], serde_json::json!(["cafe"]));
        assert!(created.get("present").is_none());
        assert!(created["draft"].get("summary_only").is_none());
        assert!(created["draft"].get("content_bytes").is_none());
        assert!(created["draft"].get("content_preview").is_none());
        let roundtrip: BrowserEvent = serde_json::from_value(created).unwrap();
        assert!(matches!(roundtrip, BrowserEvent::DraftCreated { draft: d, present: false } if d == draft));

        let created_present = serde_json::to_value(BrowserEvent::DraftCreated {
            draft: draft.clone(),
            present: true,
        })
        .unwrap();
        assert_eq!(created_present["present"], true);
        let roundtrip: BrowserEvent = serde_json::from_value(created_present).unwrap();
        assert!(matches!(roundtrip, BrowserEvent::DraftCreated { draft: d, present: true } if d == draft));

        // Backward compatibility: older payloads without source_machine_id default to None.
        let legacy: DraftInfo = serde_json::from_value(serde_json::json!({
            "id": "d2",
            "user_id": "u1",
            "title": "Legacy",
            "content": "body",
            "project_group": "~",
            "source_terminal_id": null,
            "pinned": false,
            "archived": false,
            "created_at": 1,
            "updated_at": 2
        }))
        .unwrap();
        assert_eq!(legacy.source_machine_id, None);
        assert_eq!(legacy.summary_only, None);
        assert_eq!(legacy.content_bytes, None);
        assert_eq!(legacy.content_preview, None);

        let updated = serde_json::to_value(BrowserEvent::DraftUpdated {
            draft: draft.clone(),
            present: false,
        })
        .unwrap();
        assert_eq!(updated["type"], "draft_updated");
        assert!(updated.get("present").is_none());
        let roundtrip: BrowserEvent = serde_json::from_value(updated).unwrap();
        assert!(matches!(roundtrip, BrowserEvent::DraftUpdated { draft: d, present: false } if d == draft));

        let updated_present = serde_json::to_value(BrowserEvent::DraftUpdated {
            draft: draft.clone(),
            present: true,
        })
        .unwrap();
        assert_eq!(updated_present["present"], true);
        let roundtrip: BrowserEvent = serde_json::from_value(updated_present).unwrap();
        assert!(matches!(roundtrip, BrowserEvent::DraftUpdated { draft: d, present: true } if d == draft));

        let deleted = serde_json::to_value(BrowserEvent::DraftDeleted { draft_id: "d1".into() }).unwrap();
        assert_eq!(deleted, serde_json::json!({"type": "draft_deleted", "draft_id": "d1"}));
        let roundtrip: BrowserEvent = serde_json::from_value(deleted).unwrap();
        assert!(matches!(roundtrip, BrowserEvent::DraftDeleted { draft_id } if draft_id == "d1"));
    }

    #[test]
    fn draft_summary_delta_never_leaks_large_body() {
        use super::{BrowserEvent, DraftInfo, DRAFT_SUMMARY_PREVIEW_CHARS};
        let huge_body = format!(
            "# Huge Spec\n\n{}TAIL_SECRET_MARKER_999",
            "a".repeat(64 * 1024)
        );
        let full = DraftInfo {
            id: "d-big".into(),
            user_id: "u1".into(),
            title: "Huge Spec".into(),
            content: huge_body.clone(),
            project_group: "webmux".into(),
            source_terminal_id: Some("t1".into()),
            source_machine_id: Some("m1".into()),
            pinned: true,
            archived: false,
            created_at: 1000,
            updated_at: 2000,
            tags: vec!["perf".into()],
            inline_tags: vec![],
            space_id: Some("sp1".into()),
            cloud_id: None,
            cloud_ref: None,
            cloud_synced_at: None,
            summary_only: None,
            content_bytes: None,
            content_preview: None,
        };

        let summary = full.into_summary();
        assert_eq!(summary.content, "");
        assert_eq!(summary.summary_only, Some(true));
        assert_eq!(summary.content_bytes, Some(huge_body.len()));
        assert_eq!(
            summary.content_preview.as_deref().unwrap().chars().count(),
            DRAFT_SUMMARY_PREVIEW_CHARS
        );

        let ev = BrowserEvent::DraftUpdated {
            draft: summary.clone(),
            present: false,
        };
        let serialized = serde_json::to_string(&ev).unwrap();
        assert!(serialized.len() < 2048, "WS event too large: {} bytes", serialized.len());
        assert!(!serialized.contains("TAIL_SECRET_MARKER_999"));

        let val: serde_json::Value = serde_json::from_str(&serialized).unwrap();
        assert_eq!(val["type"], "draft_updated");
        assert_eq!(val["draft"]["id"], "d-big");
        assert_eq!(val["draft"]["content"], "");
        assert_eq!(val["draft"]["summary_only"], true);
        assert_eq!(val["draft"]["content_bytes"], huge_body.len());

        let roundtrip: BrowserEvent = serde_json::from_value(val).unwrap();
        assert!(matches!(roundtrip, BrowserEvent::DraftUpdated { draft: d, present: false } if d == summary));

        // Calling into_summary() again is idempotent and preserves content_bytes.
        let again = summary.clone().into_summary();
        assert_eq!(again, summary);
    }

    #[test]
    fn todo_browser_events_serialize_and_roundtrip() {
        use super::{BrowserEvent, TodoInfo};
        let todo = TodoInfo {
            id: "td1".into(),
            task_ref: Some("ODK-1".into()),
            local_ref: None,
            list_id: None,
            item_id: None,
            user_id: "u1".into(),
            title: "Ship todos #work/v1".into(),
            notes: "Keep it clean".into(),
            status: "open".into(),
            priority: 3,
            version: 1,
            start_date: None,
            due_date: Some("2026-12-01".into()),
            due_has_time: false,
            reminder_minutes: None,
            recurrence: None,
            agent_id: None,
            comment_count: 0,
            tags: vec!["urgent".into(), "work/v1".into()],
            inline_tags: vec!["work/v1".into()],
            project_group: "~".into(),
            space_id: Some("sp1".into()),
            draft_id: Some("d1".into()),
            source_terminal_id: Some("t1".into()),
            attachments: vec![],
            completed_at: None,
            canceled_at: None,
            archived_at: None,
            cloud_id: None,
            cloud_ref: None,
            cloud_synced_at: None,
            created_at: 100,
            updated_at: 200,
        };

        let created = serde_json::to_value(BrowserEvent::TodoCreated { todo: todo.clone() }).unwrap();
        assert_eq!(created["type"], "todo_created");
        assert_eq!(created["todo"]["id"], "td1");
        assert_eq!(created["todo"]["priority"], 3);
        assert_eq!(created["todo"]["due_date"], "2026-12-01");
        let roundtrip: BrowserEvent = serde_json::from_value(created).unwrap();
        assert!(matches!(roundtrip, BrowserEvent::TodoCreated { todo: t } if t == todo));

        let updated = serde_json::to_value(BrowserEvent::TodoUpdated { todo: todo.clone() }).unwrap();
        assert_eq!(updated["type"], "todo_updated");
        let roundtrip: BrowserEvent = serde_json::from_value(updated).unwrap();
        assert!(matches!(roundtrip, BrowserEvent::TodoUpdated { todo: t } if t == todo));

        let deleted = serde_json::to_value(BrowserEvent::TodoDeleted { todo_id: "td1".into() }).unwrap();
        assert_eq!(deleted, serde_json::json!({"type": "todo_deleted", "todo_id": "td1"}));
        let roundtrip: BrowserEvent = serde_json::from_value(deleted).unwrap();
        assert!(matches!(roundtrip, BrowserEvent::TodoDeleted { todo_id } if todo_id == "td1"));
    }

    // ── deflate-raw-v1 negotiation: old-peer compatibility ──

    #[test]
    fn open_attach_without_compress_deserializes_uncompressed() {
        // Old hubs never send `compress`; new machines must default to false.
        use super::HubToMachine;
        let parsed = serde_json::from_str::<HubToMachine>(
            r#"{"type":"open_attach","attach_id":"a-1","terminal_id":"t-1","cols":80,"rows":24}"#,
        )
        .unwrap();
        assert!(matches!(
            parsed,
            HubToMachine::OpenAttach {
                compress: false,
                ..
            }
        ));

        let with_compress = serde_json::from_str::<HubToMachine>(
            r#"{"type":"open_attach","attach_id":"a-1","terminal_id":"t-1","cols":80,"rows":24,"compress":true}"#,
        )
        .unwrap();
        assert!(matches!(
            with_compress,
            HubToMachine::OpenAttach { compress: true, .. }
        ));
    }

    #[test]
    fn fs_read_messages_round_trip() {
        use super::{FsReadErrorCode, MachineToHub};
        let request = HubToMachine::FsReadFile {
            request_id: "r".into(),
            path: "a.txt".into(),
            cwd: Some("/tmp".into()),
        };
        let json = serde_json::to_string(&request).unwrap();
        assert!(json.contains(r#""type":"fs_read_file""#));
        assert!(matches!(
            serde_json::from_str::<HubToMachine>(&json).unwrap(),
            HubToMachine::FsReadFile { cwd: Some(c), .. } if c == "/tmp"
        ));
        let no_cwd: HubToMachine =
            serde_json::from_str(r#"{"type":"fs_read_file","request_id":"r","path":"/x"}"#)
                .unwrap();
        assert!(matches!(no_cwd, HubToMachine::FsReadFile { cwd: None, .. }));

        let ok = MachineToHub::FsReadResult {
            request_id: "r".into(),
            name: "a.txt".into(),
            path: "/tmp/a.txt".into(),
            mime: "text/plain".into(),
            size: 2,
            data_base64: "aGk=".into(),
            sha256: None,
        };
        let json = serde_json::to_string(&ok).unwrap();
        assert!(!json.contains("sha256"));
        assert!(matches!(
            serde_json::from_str::<MachineToHub>(&json).unwrap(),
            MachineToHub::FsReadResult {
                size: 2,
                sha256: None,
                ..
            }
        ));

        let err = MachineToHub::FsReadError {
            request_id: "r".into(),
            code: FsReadErrorCode::TooLarge,
            message: "big".into(),
            size: Some(99),
            path: None,
        };
        let json = serde_json::to_string(&err).unwrap();
        assert!(json.contains(r#""code":"too_large""#));
        assert!(!json.contains("\"path\""));
        assert!(matches!(
            serde_json::from_str::<MachineToHub>(&json).unwrap(),
            MachineToHub::FsReadError {
                code: FsReadErrorCode::TooLarge,
                size: Some(99),
                ..
            }
        ));
    }

    #[test]
    fn fs_write_messages_round_trip() {
        use super::{FsWriteErrorCode, MachineToHub};
        let request = HubToMachine::FsWriteFile {
            request_id: "r".into(),
            path: "/tmp/.env".into(),
            data_base64: "aGk=".into(),
            base_sha256: "ab".into(),
        };
        let json = serde_json::to_string(&request).unwrap();
        assert!(json.contains(r#""type":"fs_write_file""#));
        assert!(matches!(
            serde_json::from_str::<HubToMachine>(&json).unwrap(),
            HubToMachine::FsWriteFile { base_sha256, .. } if base_sha256 == "ab"
        ));

        let conflict = MachineToHub::FsWriteError {
            request_id: "r".into(),
            code: FsWriteErrorCode::Conflict,
            message: "changed".into(),
            sha256: Some("cd".into()),
        };
        let json = serde_json::to_string(&conflict).unwrap();
        assert!(json.contains(r#""code":"conflict""#));
        assert!(matches!(
            serde_json::from_str::<MachineToHub>(&json).unwrap(),
            MachineToHub::FsWriteError {
                code: FsWriteErrorCode::Conflict,
                sha256: Some(_),
                ..
            }
        ));
    }

    #[test]
    fn fs_op_messages_round_trip() {
        use super::{FsOp, FsOpErrorCode, MachineToHub, OnConflict};
        let request = HubToMachine::FsOp {
            request_id: "r".into(),
            op: FsOp::Copy {
                sources: vec!["~/a".into()],
                dest_dir: "/tmp".into(),
                on_conflict: OnConflict::KeepBoth,
            },
        };
        let json = serde_json::to_string(&request).unwrap();
        assert!(json.contains(r#""type":"fs_op""#));
        assert!(json.contains(r#""op":"copy""#));
        assert!(json.contains(r#""on_conflict":"keep_both""#));
        assert!(matches!(
            serde_json::from_str::<HubToMachine>(&json).unwrap(),
            HubToMachine::FsOp {
                op: FsOp::Copy {
                    on_conflict: OnConflict::KeepBoth,
                    ..
                },
                ..
            }
        ));

        // on_conflict defaults to error; every op parses by its tag.
        let op: FsOp =
            serde_json::from_str(r#"{"op":"move","sources":["/a"],"dest_dir":"/b"}"#).unwrap();
        assert!(matches!(
            op,
            FsOp::Move {
                on_conflict: OnConflict::Error,
                ..
            }
        ));
        for json in [
            r#"{"op":"mkdir","path":"/a"}"#,
            r#"{"op":"create_file","path":"/a"}"#,
            r#"{"op":"rename","path":"/a","new_name":"b"}"#,
            r#"{"op":"trash","paths":["/a"]}"#,
        ] {
            let op: FsOp = serde_json::from_str(json).unwrap();
            assert_eq!(serde_json::to_string(&op).unwrap(), json);
        }

        let ok = MachineToHub::FsOpResult {
            request_id: "r".into(),
            paths: vec!["/b/a".into()],
        };
        let json = serde_json::to_string(&ok).unwrap();
        assert!(json.contains(r#""type":"fs_op_result""#));
        assert!(matches!(
            serde_json::from_str::<MachineToHub>(&json).unwrap(),
            MachineToHub::FsOpResult { paths, .. } if paths == ["/b/a"]
        ));

        let failed = MachineToHub::FsOpError {
            request_id: "r".into(),
            code: FsOpErrorCode::PermissionDenied,
            message: "no".into(),
            path: Some("/a".into()),
        };
        let json = serde_json::to_string(&failed).unwrap();
        assert!(json.contains(r#""code":"permission_denied""#));
        assert!(matches!(
            serde_json::from_str::<MachineToHub>(&json).unwrap(),
            MachineToHub::FsOpError {
                code: FsOpErrorCode::PermissionDenied,
                path: Some(_),
                ..
            }
        ));
        // path is optional on the wire.
        let json = r#"{"type":"fs_op_error","request_id":"r","code":"io","message":"x"}"#;
        assert!(matches!(
            serde_json::from_str::<MachineToHub>(json).unwrap(),
            MachineToHub::FsOpError { path: None, .. }
        ));
    }

    #[test]
    fn fs_upload_parallel_negotiation_is_backward_compatible() {
        use super::{MachineToHub, OnConflict};
        let begin = HubToMachine::FsUploadBegin {
            request_id: "r".into(),
            upload_id: "u".into(),
            dest_dir: "/d".into(),
            filename: "a".into(),
            size: 9,
            on_conflict: OnConflict::Error,
            chunk_bytes: Some(4096),
        };
        let json = serde_json::to_string(&begin).unwrap();
        assert!(json.contains(r#""chunk_bytes":4096"#));
        assert!(matches!(
            serde_json::from_str::<HubToMachine>(&json).unwrap(),
            HubToMachine::FsUploadBegin { chunk_bytes: Some(4096), .. }
        ));
        // An old hub never sends it.
        let old = r#"{"type":"fs_upload_begin","request_id":"r","upload_id":"u","dest_dir":"/d","filename":"a","size":1}"#;
        assert!(matches!(
            serde_json::from_str::<HubToMachine>(old).unwrap(),
            HubToMachine::FsUploadBegin { chunk_bytes: None, .. }
        ));
        // An old node's ack has no `parallel`; a serial ack does not emit it.
        let old_ack = r#"{"type":"fs_upload_ack","request_id":"r","received":0}"#;
        assert!(matches!(
            serde_json::from_str::<MachineToHub>(old_ack).unwrap(),
            MachineToHub::FsUploadAck { parallel: false, .. }
        ));
        let serial = MachineToHub::FsUploadAck {
            request_id: "r".into(),
            received: 0,
            parallel: false,
        };
        assert_eq!(serde_json::to_string(&serial).unwrap(), old_ack);
        let ack = r#"{"type":"fs_upload_ack","request_id":"r","received":0,"parallel":true}"#;
        assert!(matches!(
            serde_json::from_str::<MachineToHub>(ack).unwrap(),
            MachineToHub::FsUploadAck { parallel: true, .. }
        ));
        // Unknown fields are ignored (no deny_unknown_fields): an old node
        // deserializes a begin carrying `chunk_bytes` as a serial begin.
        let with_unknown = r#"{"type":"fs_upload_begin","request_id":"r","upload_id":"u","dest_dir":"/d","filename":"a","size":1,"future_field":1}"#;
        assert!(serde_json::from_str::<HubToMachine>(with_unknown).is_ok());
    }

    #[test]
    fn fs_transfer_messages_round_trip() {
        use super::{MachineToHub, OnConflict};
        let begin = HubToMachine::FsUploadBegin {
            request_id: "r".into(),
            upload_id: "u".into(),
            dest_dir: "~/d".into(),
            filename: "a.txt".into(),
            size: 5,
            on_conflict: OnConflict::Replace,
            chunk_bytes: None,
        };
        let json = serde_json::to_string(&begin).unwrap();
        assert!(json.contains(r#""type":"fs_upload_begin""#));
        // Absent when not offered, so older nodes see the old shape.
        assert!(!json.contains("chunk_bytes"));
        assert!(json.contains(r#""on_conflict":"replace""#));
        assert!(matches!(
            serde_json::from_str::<HubToMachine>(&json).unwrap(),
            HubToMachine::FsUploadBegin { size: 5, on_conflict: OnConflict::Replace, .. }
        ));
        // on_conflict defaults to error.
        let json = r#"{"type":"fs_upload_begin","request_id":"r","upload_id":"u","dest_dir":"/d","filename":"a","size":1}"#;
        assert!(matches!(
            serde_json::from_str::<HubToMachine>(json).unwrap(),
            HubToMachine::FsUploadBegin { on_conflict: OnConflict::Error, .. }
        ));
        for json in [
            r#"{"type":"fs_upload_chunk","request_id":"r","upload_id":"u","index":2,"data":"YQ=="}"#,
            r#"{"type":"fs_upload_end","request_id":"r","upload_id":"u"}"#,
            r#"{"type":"fs_upload_abort","upload_id":"u"}"#,
            r#"{"type":"fs_read_range","request_id":"r","path":"/a","offset":4,"length":8}"#,
            r#"{"type":"fs_zip","request_id":"r","paths":["/a","/b"]}"#,
        ] {
            let msg: HubToMachine = serde_json::from_str(json).unwrap();
            assert_eq!(serde_json::to_string(&msg).unwrap(), json);
        }
        for json in [
            r#"{"type":"fs_upload_ack","request_id":"r","received":3}"#,
            r#"{"type":"fs_upload_done","request_id":"r","path":"/d/a","size":3}"#,
            r#"{"type":"fs_read_range_result","request_id":"r","size":9,"data_base64":"YQ==","eof":true}"#,
            r#"{"type":"fs_zip_result","request_id":"r","path":"/t/x.zip","size":9,"name":"x"}"#,
        ] {
            let msg: MachineToHub = serde_json::from_str(json).unwrap();
            assert_eq!(serde_json::to_string(&msg).unwrap(), json);
        }
    }

    #[test]
    fn attach_upload_messages_round_trip() {
        use super::{MachineToHub, UploadErrorCode};
        let begin = HubToMachine::AttachUploadBegin {
            request_id: "r".into(),
            attach_id: "a".into(),
            upload_id: "u".into(),
            filename: "x.pdf".into(),
            mime: "application/pdf".into(),
            size: 5,
        };
        let json = serde_json::to_string(&begin).unwrap();
        assert!(json.contains(r#""type":"attach_upload_begin""#));
        assert!(matches!(
            serde_json::from_str::<HubToMachine>(&json).unwrap(),
            HubToMachine::AttachUploadBegin { size: 5, .. }
        ));
        let chunk = HubToMachine::AttachUploadChunk {
            request_id: "r".into(),
            attach_id: "a".into(),
            upload_id: "u".into(),
            index: 3,
            data: "aGk=".into(),
        };
        let json = serde_json::to_string(&chunk).unwrap();
        assert!(json.contains(r#""type":"attach_upload_chunk""#));
        assert!(matches!(
            serde_json::from_str::<HubToMachine>(&json).unwrap(),
            HubToMachine::AttachUploadChunk { index: 3, .. }
        ));
        let end = HubToMachine::AttachUploadEnd {
            request_id: "r".into(),
            attach_id: "a".into(),
            upload_id: "u".into(),
        };
        assert!(serde_json::to_string(&end).unwrap().contains(r#""type":"attach_upload_end""#));
        let abort = HubToMachine::AttachUploadAbort {
            attach_id: "a".into(),
            upload_id: "u".into(),
        };
        let json = serde_json::to_string(&abort).unwrap();
        assert!(json.contains(r#""type":"attach_upload_abort""#));
        assert!(matches!(
            serde_json::from_str::<HubToMachine>(&json).unwrap(),
            HubToMachine::AttachUploadAbort { .. }
        ));

        let ack = MachineToHub::AttachUploadAck {
            request_id: "r".into(),
            upload_id: "u".into(),
            received: 9,
        };
        let json = serde_json::to_string(&ack).unwrap();
        assert!(json.contains(r#""type":"attach_upload_ack""#));
        assert!(matches!(
            serde_json::from_str::<MachineToHub>(&json).unwrap(),
            MachineToHub::AttachUploadAck { received: 9, .. }
        ));
        let result = MachineToHub::AttachUploadResult {
            request_id: "r".into(),
            upload_id: "u".into(),
            path: "/tmp/x.pdf".into(),
            size: 5,
        };
        let json = serde_json::to_string(&result).unwrap();
        assert!(json.contains(r#""type":"attach_upload_result""#));
        assert!(matches!(
            serde_json::from_str::<MachineToHub>(&json).unwrap(),
            MachineToHub::AttachUploadResult { size: 5, .. }
        ));
        let err = MachineToHub::AttachUploadError {
            request_id: "r".into(),
            upload_id: "u".into(),
            code: UploadErrorCode::NoSpace,
            message: "full".into(),
        };
        let json = serde_json::to_string(&err).unwrap();
        assert!(json.contains(r#""type":"attach_upload_error""#));
        assert!(json.contains(r#""code":"no_space""#));
        assert!(matches!(
            serde_json::from_str::<MachineToHub>(&json).unwrap(),
            MachineToHub::AttachUploadError { code: UploadErrorCode::NoSpace, .. }
        ));
    }

    #[test]
    fn fs_list_is_compatible_with_old_peers() {
        use super::DirEntry;
        let old: HubToMachine =
            serde_json::from_str(r#"{"type":"fs_list","request_id":"r","path":"~"}"#).unwrap();
        assert!(matches!(
            old,
            HubToMachine::FsListDir {
                show_hidden: false,
                ..
            }
        ));
        let entry: DirEntry =
            serde_json::from_str(r#"{"name":"a","path":"/a","is_dir":false}"#).unwrap();
        assert_eq!(entry.size, None);
        assert_eq!(entry.git_status, None);
        let json = serde_json::to_string(&entry).unwrap();
        assert!(
            !json.contains("size")
                && !json.contains("modified_ms")
                && !json.contains("git_status")
        );

        let with_git: DirEntry = serde_json::from_str(
            r#"{"name":"a","path":"/a","is_dir":false,"git_status":"M"}"#,
        )
        .unwrap();
        assert_eq!(with_git.git_status.as_deref(), Some("M"));
        assert!(serde_json::to_string(&with_git)
            .unwrap()
            .contains(r#""git_status":"M""#));
    }

    #[test]
    fn register_without_capabilities_deserializes_with_none() {
        // Old machines omit the capability list; new hubs must see it as
        // "no capabilities" so compression stays off.
        use super::MachineToHub;
        let parsed = serde_json::from_str::<MachineToHub>(
            r#"{"type":"register","machine_id":"m","machine_secret":"s","name":"n","os":"linux","home_dir":"/tmp"}"#,
        )
        .unwrap();
        assert!(matches!(
            parsed,
            MachineToHub::Register { capabilities, .. } if capabilities.is_empty()
        ));

        let with_caps = serde_json::from_str::<MachineToHub>(
            r#"{"type":"register","machine_id":"m","machine_secret":"s","name":"n","os":"linux","home_dir":"/tmp","capabilities":["deflate-raw-v1"]}"#,
        )
        .unwrap();
        assert!(matches!(
            with_caps,
            MachineToHub::Register { capabilities, .. }
                if capabilities == ["deflate-raw-v1"]
        ));
    }
    #[test]
    fn token_access_keeps_to_its_machines_and_folders() {
        use super::{ContentLevel, RunAgent, TokenAccess, TokenScope};
        let access = TokenAccess {
            scopes: vec![TokenScope::RunsStart],
            dirs: Some(vec!["/w/shop/".into(), "~/notes".into()]),
            agents: Some(vec![RunAgent::Claude]),
            ..Default::default()
        };
        assert_eq!(access.validate(), Ok(()));
        assert!(access.allows_dir("/w/shop") && access.allows_dir("/w/shop/api") && access.allows_dir("~/notes/x"));
        for outside in ["/w/shop/../etc", "/w/shopping", "/w", "w/shop", "~/notes/./x", "/w/shop/\u{1b}x"] {
            assert!(!access.allows_dir(outside), "{outside}");
        }
        // On a machine with a known home, ~ and the home folder are the same folder
        let home = "/Users/me";
        assert!(access.allows_dir_at("/Users/me/notes", home) && access.allows_dir_at("/Users/me/notes/x/", home));
        assert!(access.allows_dir_at("~/notes/x", home) && access.allows_dir_at("/w/shop/api", home));
        for outside in ["/Users/me/notesy", "/Users/me", "/Users/other/notes", "/Users/me/notes/../x", "~"] {
            assert!(!access.allows_dir_at(outside, home), "{outside}");
        }
        let absolute = TokenAccess { dirs: Some(vec!["/Users/me/code".into()]), ..access.clone() };
        assert!(absolute.allows_dir_at("~/code/app", home) && !absolute.allows_dir("~/code/app"));
        assert!(!absolute.allows_dir_at("~/code/app", "") && !absolute.allows_dir_at("~/code/app", "relative"));
        assert!(access.allows_agent(RunAgent::Claude) && !access.allows_agent(RunAgent::Codex));
        assert!(access.allows(TokenScope::RunsStart) && !access.allows(TokenScope::RunsApprove));
        // Production machines only when named or let in
        assert!(access.allows_machine("m", false) && !access.allows_machine("m", true));
        let named = TokenAccess { machines: Some(vec!["p".into()]), ..access.clone() };
        assert!(named.allows_machine("p", true) && !named.allows_machine("m", false));
        // Starting needs plain folders; content defaults to metadata
        assert!(TokenAccess { dirs: None, ..access.clone() }.validate().is_err());
        assert!(TokenAccess { dirs: Some(vec!["/w/../etc".into()]), ..access.clone() }.validate().is_err());
        assert!(TokenAccess::default().validate().is_err());
        let parsed: TokenAccess = serde_json::from_str(r#"{"scopes":["runs:read"]}"#).unwrap();
        assert_eq!(parsed.content, ContentLevel::Metadata);
        assert!(serde_json::from_str::<TokenAccess>(r#"{"scopes":["runs:all"]}"#).is_err());
    }

    #[test]
    fn agent_starts_take_a_prompt_never_a_command() {
        use super::{AgentPermissionMode, AgentStart, HubToMachine, InstalledAgent, MachineToHub, RunAgent};
        // Line endings and space are tidied; controls and a leading dash are refused
        assert_eq!(AgentStart::normalize_prompt("  Fix it\r\nthen test \t ").unwrap().as_deref(), Some("Fix it\nthen test"));
        assert_eq!(AgentStart::normalize_prompt(" \n ").unwrap(), None);
        assert!(AgentStart::normalize_prompt("a\u{1b}[201~b").is_err());
        assert!(AgentStart::normalize_prompt("--dangerously-skip-permissions").is_err());
        assert!(AgentStart::normalize_prompt(&"x".repeat(super::MAX_START_PROMPT_BYTES + 1)).is_err());
        assert!(AgentStart::normalize_label("two\nlines").is_err());

        // Modes map to the agent's own flags; only auto goes ahead without asking
        assert_eq!(AgentPermissionMode::AcceptEdits.args(RunAgent::Claude).unwrap(), ["--permission-mode", "acceptEdits"]);
        assert!(AgentPermissionMode::Plan.args(RunAgent::Codex).is_err());
        assert_eq!(AgentPermissionMode::Auto.args(RunAgent::Claude).unwrap(), ["--permission-mode", "auto"]);
        assert_eq!(AgentPermissionMode::Auto.args(RunAgent::Codex).unwrap(), ["--yolo"]);
        assert_eq!(AgentPermissionMode::Ask.args(RunAgent::Antigravity).unwrap(), ["--settings", r#"{"agentMode":""}"#]);
        assert_eq!(AgentPermissionMode::AcceptEdits.args(RunAgent::Antigravity).unwrap(), ["--mode", "accept-edits"]);
        assert_eq!(AgentPermissionMode::Plan.args(RunAgent::Antigravity).unwrap(), ["--mode", "plan"]);
        assert_eq!(AgentPermissionMode::Auto.args(RunAgent::Antigravity).unwrap(), ["--mode", "auto"]);
        assert_eq!(RunAgent::from_name("antigravity"), RunAgent::Antigravity);
        assert_eq!(RunAgent::from_name("agy"), RunAgent::Antigravity);
        assert!(serde_json::from_str::<AgentPermissionMode>(r#""bypass_permissions""#).is_err());

        let mut start = AgentStart {
            fork_of: None,
            run_id: "44444444-4444-4444-8444-444444444444".into(),
            agent: RunAgent::Codex,
            prompt: Some("Fix it".into()),
            permission_mode: Some(AgentPermissionMode::Ask),
            external_ref: None,
            allowed_dirs: None,
            resume: None,
            bot: false,
            worktree: false,
            manager: false,
            label: None,
            model: None,
            effort: None,
            sandbox: None,
        };
        assert_eq!(start.validate(), Ok(()));
        start.prompt = Some(" Fix it".into());
        assert!(start.validate().is_err(), "a node only takes what the hub normalized");
        start.prompt = None;
        start.run_id = "../x".into();
        assert!(start.validate().is_err());

        // A plain terminal's message is as before; old nodes ignore the new field
        let plain = HubToMachine::CreateTerminal { request_id: "r".into(), cwd: "/w".into(), cols: 80, rows: 24, startup_command: None, agent_start: None };
        assert_eq!(serde_json::to_value(&plain).unwrap(), serde_json::json!({"type": "create_terminal", "request_id": "r", "cwd": "/w", "cols": 80, "rows": 24}));
        let installed = MachineToHub::InstalledAgents { agents: vec![InstalledAgent { agent: RunAgent::Claude, version: None, models: vec![] }] };
        assert_eq!(serde_json::to_value(&installed).unwrap(), serde_json::json!({"type": "installed_agents", "agents": [{"agent": "claude"}]}));
    }
}

// ---------------------------------------------------------------------------
// Config directory
// ---------------------------------------------------------------------------

/// Directory holding every on-disk file offdesk owns: the CLI's
/// `config.toml`, the node's `machine.json` and `sessions.json`, and the
/// generated tmux config. On Linux this is `~/.config/offdesk`; on macOS
/// `dirs::config_dir()` resolves to `~/Library/Application Support`.
///
/// The first call after an upgrade from webmux moves the old `webmux`
/// directory into place, so a rename does not orphan a registered machine.
/// The move only happens when the new directory does not exist yet, so it
/// can never clobber a fresh config.
pub fn config_dir() -> std::path::PathBuf {
    // Allows isolated development/test daemons without touching user services,
    // credentials or tmux session metadata. No legacy migration in this mode.
    if let Some(path) = std::env::var_os("OFFDESK_CONFIG_DIR").filter(|p| !p.is_empty()) {
        return std::path::PathBuf::from(path);
    }
    let base = dirs::config_dir().unwrap_or_else(|| std::path::PathBuf::from("."));
    let dir = base.join("offdesk");
    static MIGRATED: std::sync::OnceLock<()> = std::sync::OnceLock::new();
    MIGRATED.get_or_init(|| {
        let legacy = base.join("webmux");
        if !dir.exists() && legacy.is_dir() {
            match std::fs::rename(&legacy, &dir) {
                Ok(()) => eprintln!(
                    "offdesk: moved {} to {} (webmux -> offdesk rename)",
                    legacy.display(),
                    dir.display()
                ),
                Err(error) => eprintln!(
                    "offdesk: could not move {} to {}: {error}",
                    legacy.display(),
                    dir.display()
                ),
            }
        }
    });
    dir
}

#[cfg(test)]
mod login_command_tests {
    use super::*;

    #[test]
    fn hook_words_for_windows_shells() {
        assert_eq!(
            windows_hook_word(r"C:\Users\a\AppData\Local\offdesk\bin\offdesk.exe"),
            "C:/Users/a/AppData/Local/offdesk/bin/offdesk.exe"
        );
        assert_eq!(
            windows_hook_word(r"C:\Users\Jo Doe\offdesk.exe"),
            "\"C:/Users/Jo Doe/offdesk.exe\""
        );
        assert!(is_offdesk_claude_hook(&serde_json::json!({
            "command": format!("{} hook claude Stop", windows_hook_word(r"C:\x\offdesk.exe"))
        })));
    }

    fn login() -> AgentBrowserCommand {
        AgentBrowserCommand::Login {
            browser_id: "b1".into(),
            username: Some(Secret::new("alice@example.com")),
            password: Some(Secret::new("hunter2-very-secret")),
            totp: None,
            allowed_domains: vec!["aliyun.com".into()],
            submit: true,
            fill_totp: false,
        }
    }

    #[test]
    fn debug_output_never_contains_the_secrets() {
        let command = login();
        for rendered in [
            format!("{command:?}"),
            format!("{command:#?}"),
            format!(
                "{:?}",
                HubToMachine::AgentBrowser {
                    request_id: "r".into(),
                    command: command.clone()
                }
            ),
        ] {
            assert!(!rendered.contains("hunter2"), "{rendered}");
            assert!(!rendered.contains("alice@"), "{rendered}");
            assert!(rendered.contains("aliyun.com"), "{rendered}");
            assert!(rendered.contains("redacted"), "{rendered}");
        }
    }

    #[test]
    fn upload_wire_format_and_terse_debug() {
        let command = AgentBrowserCommand::Upload {
            browser_id: "b1".into(),
            r#ref: None,
            nth: None,
            files: vec![UploadFile {
                name: "id.png".into(),
                data: Base64Data::new("aGVsbG8gd29ybGQ="),
            }],
        };
        let wire = serde_json::to_value(&command).unwrap();
        assert_eq!(
            wire,
            serde_json::json!({
                "type": "upload",
                "browser_id": "b1",
                "files": [{"name": "id.png", "data": "aGVsbG8gd29ybGQ="}],
            })
        );
        assert_eq!(serde_json::from_value::<AgentBrowserCommand>(wire).unwrap(), command);
        let rendered = format!("{command:?}");
        assert!(rendered.contains("id.png"), "{rendered}");
        assert!(rendered.contains("<16 bytes base64>"), "{rendered}");
        assert!(!rendered.contains("aGVsbG8"), "{rendered}");
    }

    #[test]
    fn upload_nth_is_optional_on_the_wire() {
        // An old peer's JSON has no `nth`.
        let old = serde_json::json!({
            "type": "upload", "browser_id": "b1", "ref": "e3", "files": [],
        });
        match serde_json::from_value::<AgentBrowserCommand>(old).unwrap() {
            AgentBrowserCommand::Upload { nth, r#ref, .. } => {
                assert_eq!(nth, None);
                assert_eq!(r#ref.as_deref(), Some("e3"));
            }
            other => panic!("{other:?}"),
        }
        let command = AgentBrowserCommand::Upload {
            browser_id: "b1".into(),
            r#ref: None,
            nth: Some(2),
            files: vec![],
        };
        let wire = serde_json::to_value(&command).unwrap();
        assert_eq!(wire["nth"], 2);
        assert_eq!(serde_json::from_value::<AgentBrowserCommand>(wire).unwrap(), command);
    }

    #[test]
    fn login_and_click_wire_format() {
        let wire = serde_json::to_value(login()).unwrap();
        assert_eq!(
            wire,
            serde_json::json!({
                "type": "login",
                "browser_id": "b1",
                "username": "alice@example.com",
                "password": "hunter2-very-secret",
                "allowed_domains": ["aliyun.com"],
                "submit": true,
            })
        );
        assert_eq!(serde_json::from_value::<AgentBrowserCommand>(wire).unwrap(), login());
        // Optional fields may be left out; an old-style click still parses.
        let minimal: AgentBrowserCommand = serde_json::from_value(serde_json::json!({
            "type": "login", "browser_id": "b", "allowed_domains": []
        }))
        .unwrap();
        assert!(matches!(minimal, AgentBrowserCommand::Login { submit: false, username: None, password: None, .. }));
        let click: AgentBrowserCommand =
            serde_json::from_value(serde_json::json!({"type": "click", "browser_id": "b", "ref": "e3"}))
                .unwrap();
        assert_eq!(
            click,
            AgentBrowserCommand::Click { browser_id: "b".into(), r#ref: Some("e3".into()), text: None, xy: None }
        );
        let by_text = serde_json::to_value(AgentBrowserCommand::Click {
            browser_id: "b".into(),
            r#ref: None,
            text: Some("账密登录".into()),
            xy: None,
        })
        .unwrap();
        assert_eq!(by_text, serde_json::json!({"type": "click", "browser_id": "b", "text": "账密登录"}));
        let by_xy = AgentBrowserCommand::Click {
            browser_id: "b".into(),
            r#ref: None,
            text: None,
            xy: Some((640.0, 360.5)),
        };
        let wire = serde_json::to_value(&by_xy).unwrap();
        assert_eq!(wire, serde_json::json!({"type": "click", "browser_id": "b", "xy": [640.0, 360.5]}));
        assert_eq!(serde_json::from_value::<AgentBrowserCommand>(wire).unwrap(), by_xy);
    }

    #[test]
    fn bot_sleep_state_and_resource_stats_swap_round_trip() {
        use super::{BotSleepState, BrowserEvent, ResourceStats, TERMINAL_HIBERNATE_CAPABILITY};
        assert_eq!(TERMINAL_HIBERNATE_CAPABILITY, "terminal-hibernate-v1");
        assert_eq!(BotSleepState::default(), BotSleepState::Active);
        for (state, wire_name) in [
            (BotSleepState::Active, "active"),
            (BotSleepState::Hibernating, "hibernating"),
            (BotSleepState::Hibernated, "hibernated"),
            (BotSleepState::Waking, "waking"),
            (BotSleepState::WakeFailed, "wake_failed"),
        ] {
            assert_eq!(state.as_str(), wire_name);
            assert_eq!(BotSleepState::from_name(wire_name), state);
            let json = serde_json::to_value(state).unwrap();
            assert_eq!(json, serde_json::json!(wire_name));
            assert_eq!(serde_json::from_value::<BotSleepState>(json).unwrap(), state);
        }
        assert_eq!(BotSleepState::from_name("unknown"), BotSleepState::Active);

        // Older nodes omit swap_total / swap_used: deserialize cleanly as 0.
        let old_stats: ResourceStats = serde_json::from_value(serde_json::json!({
            "cpu_percent": 12.5,
            "memory_total": 64_000_000_000u64,
            "memory_used": 30_000_000_000u64,
            "disks": [],
        }))
        .unwrap();
        assert_eq!((old_stats.swap_total, old_stats.swap_used), (0, 0));

        let new_stats = ResourceStats {
            cpu_percent: 12.5,
            memory_total: 64_000_000_000,
            memory_used: 30_000_000_000,
            swap_total: 24_000_000_000,
            swap_used: 21_000_000_000,
            disks: vec![],
        };
        let wire = serde_json::to_value(&new_stats).unwrap();
        assert_eq!(wire["swap_total"], 24_000_000_000u64);
        assert_eq!(wire["swap_used"], 21_000_000_000u64);
        assert_eq!(serde_json::from_value::<ResourceStats>(wire).unwrap(), new_stats);

        let evt = BrowserEvent::BotSleepStateChanged {
            bot_id: "bot-1".into(),
            machine_id: "m-1".into(),
            terminal_id: "t-1".into(),
            sleep_state: BotSleepState::Hibernated,
            hibernated_at: Some(1_700_000_000_000),
        };
        let wire = serde_json::to_value(&evt).unwrap();
        assert_eq!(wire["type"], "bot_sleep_state_changed");
        assert_eq!(wire["sleep_state"], "hibernated");
        assert_eq!(wire["hibernated_at"], 1_700_000_000_000i64);
        let decoded: BrowserEvent = serde_json::from_value(wire).unwrap();
        assert!(matches!(
            decoded,
            BrowserEvent::BotSleepStateChanged {
                sleep_state: BotSleepState::Hibernated,
                hibernated_at: Some(1_700_000_000_000),
                ..
            }
        ));
    }

    #[test]
    fn hibernate_and_wake_wire_messages_round_trip() {
        use super::{AgentPermissionMode, RunAgent};

        let hib = HubToMachine::HibernateTerminal {
            request_id: "req-1".into(),
            terminal_id: "term-1".into(),
            require_idle: true,
        };
        let wire = serde_json::to_value(&hib).unwrap();
        assert_eq!(
            wire,
            serde_json::json!({
                "type": "hibernate_terminal",
                "request_id": "req-1",
                "terminal_id": "term-1",
                "require_idle": true,
            })
        );
        assert!(matches!(
            serde_json::from_value::<HubToMachine>(wire).unwrap(),
            HubToMachine::HibernateTerminal { require_idle: true, .. }
        ));

        let wake = HubToMachine::WakeTerminal {
            request_id: "req-2".into(),
            terminal_id: "term-1".into(),
            cwd: "/work/repo".into(),
            cols: 120,
            rows: 36,
            resume_argv: vec!["claude".into(), "--resume".into(), "sess-1".into()],
            agent: Some(RunAgent::Claude),
            bot: true,
            manager: false,
            permission_mode: Some(AgentPermissionMode::Auto),
            bot_name: Some("Worker".into()),
            bot_handle: Some("worker".into()),
        };
        let wire = serde_json::to_value(&wake).unwrap();
        assert_eq!(wire["type"], "wake_terminal");
        assert_eq!(wire["agent"], "claude");
        assert_eq!(wire["bot"], true);
        assert!(wire.get("manager").is_none());
        assert_eq!(wire["permission_mode"], "auto");
        assert!(matches!(
            serde_json::from_value::<HubToMachine>(wire).unwrap(),
            HubToMachine::WakeTerminal {
                bot: true,
                manager: false,
                agent: Some(RunAgent::Claude),
                ..
            }
        ));

        let hibernated = MachineToHub::TerminalHibernated {
            request_id: "req-1".into(),
            terminal_id: "term-1".into(),
            resume_argv: vec!["agy".into(), "--conversation".into(), "conv-1".into()],
            agent: Some(RunAgent::Antigravity),
            session_id: Some("conv-1".into()),
            cwd: "/work/repo".into(),
            cols: 120,
            rows: 36,
            freed_bytes: 256 * 1024 * 1024,
        };
        let wire = serde_json::to_value(&hibernated).unwrap();
        assert_eq!(wire["type"], "terminal_hibernated");
        assert_eq!(wire["agent"], "antigravity");
        assert_eq!(wire["session_id"], "conv-1");
        assert_eq!(wire["freed_bytes"], 256 * 1024 * 1024);
        assert!(matches!(
            serde_json::from_value::<MachineToHub>(wire).unwrap(),
            MachineToHub::TerminalHibernated {
                agent: Some(RunAgent::Antigravity),
                freed_bytes: 268_435_456,
                ..
            }
        ));

        for msg in [
            MachineToHub::TerminalHibernateRejected {
                request_id: "req-1".into(),
                terminal_id: "term-1".into(),
                reason: "active_viewer".into(),
            },
            MachineToHub::TerminalWoke {
                request_id: "req-2".into(),
                terminal_id: "term-1".into(),
            },
            MachineToHub::TerminalWakeError {
                request_id: "req-2".into(),
                terminal_id: "term-1".into(),
                error: "cwd gone".into(),
            },
            MachineToHub::TerminalPromptReady {
                terminal_id: "term-1".into(),
            },
        ] {
            let wire = serde_json::to_value(&msg).unwrap();
            let _: MachineToHub = serde_json::from_value(wire).unwrap();
        }
    }

    #[test]
    fn a_branch_names_a_terminal_and_an_agent_that_can_fork() {
        let mut start = AgentStart {
            fork_of: Some("t-1".into()),
            run_id: uuid::Uuid::new_v4().to_string(),
            agent: RunAgent::Claude,
            prompt: None,
            permission_mode: None,
            external_ref: None,
            allowed_dirs: None,
            resume: None,
            bot: false,
            worktree: false,
            manager: false,
            label: None,
            model: None,
            effort: None,
            sandbox: None,
        };
        assert!(start.validate().is_ok());
        start.fork_of = Some("-x; rm".into());
        assert!(start.validate().is_err());
        start.fork_of = Some("t-1".into());
        start.agent = RunAgent::Antigravity;
        assert!(start.validate().is_err());
        // Older hubs and nodes leave it out entirely
        let json = serde_json::to_value(AgentStart { fork_of: None, agent: RunAgent::Claude, ..start }).unwrap();
        assert!(json.get("fork_of").is_none());
    }

    #[test]
    fn agent_transcript_delta_round_trips_and_stays_backward_compatible() {
        use super::{
            AgentMessage, AgentMessageRole, BrowserEvent, BrowserTranscriptDelta, MachineToHub,
            SessionUsageSummary,
        };

        let msg = AgentMessage {
            id: "128:0".into(),
            role: AgentMessageRole::Agent,
            text: "Hello from incremental tailer".into(),
            at_ms: Some(1_735_000_000_000),
            tool_name: None,
            questions: None,
            plan: None,
        };
        let usage = SessionUsageSummary {
            model: Some("claude-sonnet-4-6".into()),
            context_tokens: Some(42_000),
            context_window: Some(1_000_000),
            context_percent: Some(4.2),
            ..Default::default()
        };

        // Full MachineToHub::AgentTranscriptDelta round-trip
        let delta = MachineToHub::AgentTranscriptDelta {
            terminal_id: "term-1".into(),
            messages: vec![msg.clone()],
            found: true,
            reset: true,
            usage: Some(usage.clone()),
            swarm_members: vec![],
            swarm_overview: None,
        };
        let wire = serde_json::to_value(&delta).unwrap();
        assert_eq!(wire["type"], "agent_transcript_delta");
        assert_eq!(wire["terminal_id"], "term-1");
        assert_eq!(wire["reset"], true);
        assert_eq!(wire["usage"]["model"], "claude-sonnet-4-6");
        let decoded: MachineToHub = serde_json::from_value(wire).unwrap();
        assert!(matches!(
            decoded,
            MachineToHub::AgentTranscriptDelta {
                terminal_id,
                messages,
                found: true,
                reset: true,
                usage: Some(u),
                swarm_members,
                swarm_overview: None,
            } if terminal_id == "term-1" && messages == vec![msg.clone()] && u == usage && swarm_members.is_empty()
        ));

        // Older nodes omit `reset` and `usage`
        let legacy_wire = serde_json::json!({
            "type": "agent_transcript_delta",
            "terminal_id": "term-legacy",
            "messages": [],
            "found": true,
        });
        let legacy_decoded: MachineToHub = serde_json::from_value(legacy_wire).unwrap();
        assert!(matches!(
            legacy_decoded,
            MachineToHub::AgentTranscriptDelta {
                terminal_id,
                messages,
                found: true,
                reset: false,
                usage: None,
                swarm_members,
                swarm_overview: None,
            } if terminal_id == "term-legacy" && messages.is_empty() && swarm_members.is_empty()
        ));

        // Wire payload omitting `found` defaults `found` to true
        let minimal_wire = serde_json::json!({
            "type": "agent_transcript_delta",
            "terminal_id": "term-min",
            "messages": [msg.clone()],
        });
        let minimal_decoded: MachineToHub = serde_json::from_value(minimal_wire).unwrap();
        assert!(matches!(
            minimal_decoded,
            MachineToHub::AgentTranscriptDelta {
                found: true,
                reset: false,
                usage: None,
                swarm_overview: None,
                ..
            }
        ));

        // BrowserEvent::AgentTranscriptDelta round-trip
        let evt = BrowserEvent::AgentTranscriptDelta {
            machine_id: "m-1".into(),
            terminal_id: "term-1".into(),
            messages: vec![msg.clone()],
            reset: false,
            usage: Some(usage.clone()),
            swarm_members: vec![],
            swarm_overview: None,
        };
        let evt_wire = serde_json::to_value(&evt).unwrap();
        assert_eq!(evt_wire["type"], "agent_transcript_delta");
        assert_eq!(evt_wire["machine_id"], "m-1");
        assert_eq!(evt_wire["terminal_id"], "term-1");
        assert_eq!(evt_wire["reset"], false);
        assert_eq!(evt_wire["usage"]["contextTokens"], 42_000);
        let evt_decoded: BrowserEvent = serde_json::from_value(evt_wire).unwrap();
        assert!(matches!(
            evt_decoded,
            BrowserEvent::AgentTranscriptDelta {
                machine_id,
                terminal_id,
                messages,
                reset: false,
                usage: Some(u),
                swarm_members,
                swarm_overview: None,
            } if machine_id == "m-1" && terminal_id == "term-1" && messages == vec![msg.clone()] && u == usage && swarm_members.is_empty()
        ));

        // BrowserTranscriptDelta backward compatibility
        let btd = BrowserTranscriptDelta {
            machine_id: "m-1".into(),
            terminal_id: "term-1".into(),
            messages: vec![msg],
            found: true,
            reset: false,
            usage: Some(usage),
            swarm_members: vec![],
            swarm_overview: None,
        };
        let btd_wire = serde_json::to_value(&btd).unwrap();
        assert_eq!(btd_wire["type"], "transcript_delta");
        assert!(btd_wire.get("reset").is_none());
        assert!(btd_wire.get("swarm_overview").is_none());
        let btd_decoded: BrowserTranscriptDelta = serde_json::from_value(btd_wire).unwrap();
        assert_eq!(btd_decoded, btd);
    }

    #[test]
    fn swarm_telemetry_fields_round_trip_and_backward_compat() {
        use super::{
            AgentConversation, BrowserEvent, BrowserTranscriptDelta, MachineToHub, SwarmBoardPost,
            SwarmMemberInfo, SwarmMemberState, SwarmOverview, SwarmPlanThread,
        };

        // 1. Legacy SwarmMemberInfo without task/activity/activity_at_ms deserializes cleanly.
        let legacy_member: SwarmMemberInfo = serde_json::from_value(serde_json::json!({
            "name": "coder",
            "conversation_id": "conv-1",
            "state": "working"
        }))
        .unwrap();
        assert_eq!(legacy_member.name, "coder");
        assert_eq!(legacy_member.state, SwarmMemberState::Working);
        assert_eq!(legacy_member.model, None);
        assert_eq!(legacy_member.task, None);
        assert_eq!(legacy_member.activity, None);
        assert_eq!(legacy_member.activity_at_ms, None);
        // Optional None fields are omitted from serialized JSON.
        let legacy_serialized = serde_json::to_value(&legacy_member).unwrap();
        assert!(legacy_serialized.get("task").is_none());
        assert!(legacy_serialized.get("activity").is_none());
        assert!(legacy_serialized.get("activity_at_ms").is_none());

        // 2. Full SwarmMemberInfo + SwarmOverview round-trip across all wire types.
        let member = SwarmMemberInfo {
            name: "rust-swarm".into(),
            conversation_id: "11111111-2222-3333-4444-555555555555".into(),
            model: Some("gemini-3.1-pro".into()),
            state: SwarmMemberState::Working,
            task: Some("Implement Plan B telemetry".into()),
            activity: Some("run_command: cargo test".into()),
            activity_at_ms: Some(1_735_000_000_000),
        };
        let overview = SwarmOverview {
            title: Some("Swarm visibility".into()),
            goal: Some("Expose plan, board, and live worker activity".into()),
            threads: vec![SwarmPlanThread {
                title: "Build live ticker & board drawer".into(),
                status: Some("in_progress".into()),
                owner: Some("rust-swarm".into()),
            }],
            recent_posts: vec![SwarmBoardPost {
                seq: 4,
                agent: "rust-swarm".into(),
                text: "Protocol types updated".into(),
                time: Some("2026-12-27T11:45:00Z".into()),
            }],
        };

        let conv = AgentConversation {
            messages: vec![],
            found: true,
            usage: None,
            reset: false,
            has_earlier: Some(false),
            swarm_members: vec![member.clone()],
            swarm_overview: Some(overview.clone()),
        };
        let conv_json = serde_json::to_value(&conv).unwrap();
        assert_eq!(conv_json["swarm_overview"]["title"], "Swarm visibility");
        assert_eq!(conv_json["swarm_overview"]["recent_posts"][0]["seq"], 4);
        assert_eq!(
            conv_json["swarm_members"][0]["activity"],
            "run_command: cargo test"
        );
        let conv_back: AgentConversation = serde_json::from_value(conv_json).unwrap();
        assert_eq!(conv_back, conv);

        // Legacy AgentConversation JSON without swarm_overview deserializes cleanly.
        let legacy_conv: AgentConversation = serde_json::from_value(serde_json::json!({
            "messages": [],
            "found": true
        }))
        .unwrap();
        assert_eq!(legacy_conv.swarm_overview, None);
        assert!(legacy_conv.swarm_members.is_empty());

        // MachineToHub::AgentTranscriptResult round-trip & backward compat.
        let res = MachineToHub::AgentTranscriptResult {
            request_id: "req-1".into(),
            messages: vec![],
            found: true,
            usage: None,
            reset: false,
            has_earlier: None,
            swarm_members: vec![member.clone()],
            swarm_overview: Some(overview.clone()),
        };
        let res_back: MachineToHub =
            serde_json::from_value(serde_json::to_value(&res).unwrap()).unwrap();
        assert!(matches!(
            res_back,
            MachineToHub::AgentTranscriptResult {
                swarm_overview: Some(ref ov),
                ref swarm_members,
                ..
            } if ov == &overview && swarm_members == &vec![member.clone()]
        ));
        let legacy_res: MachineToHub = serde_json::from_value(serde_json::json!({
            "type": "agent_transcript_result",
            "request_id": "req-old",
            "messages": [],
            "found": true
        }))
        .unwrap();
        assert!(matches!(
            legacy_res,
            MachineToHub::AgentTranscriptResult {
                swarm_overview: None,
                ..
            }
        ));

        // MachineToHub::AgentTranscriptDelta & BrowserEvent & BrowserTranscriptDelta round-trip.
        let m_delta = MachineToHub::AgentTranscriptDelta {
            terminal_id: "t-1".into(),
            messages: vec![],
            found: true,
            reset: false,
            usage: None,
            swarm_members: vec![member.clone()],
            swarm_overview: Some(overview.clone()),
        };
        let m_delta_back: MachineToHub =
            serde_json::from_value(serde_json::to_value(&m_delta).unwrap()).unwrap();
        assert!(matches!(
            m_delta_back,
            MachineToHub::AgentTranscriptDelta {
                swarm_overview: Some(ref ov),
                ..
            } if ov == &overview
        ));

        let b_evt = BrowserEvent::AgentTranscriptDelta {
            machine_id: "m-1".into(),
            terminal_id: "t-1".into(),
            messages: vec![],
            reset: false,
            usage: None,
            swarm_members: vec![member.clone()],
            swarm_overview: Some(overview.clone()),
        };
        let b_evt_back: BrowserEvent =
            serde_json::from_value(serde_json::to_value(&b_evt).unwrap()).unwrap();
        assert!(matches!(
            b_evt_back,
            BrowserEvent::AgentTranscriptDelta {
                swarm_overview: Some(ref ov),
                ..
            } if ov == &overview
        ));

        let btd = BrowserTranscriptDelta {
            machine_id: "m-1".into(),
            terminal_id: "t-1".into(),
            messages: vec![],
            found: true,
            reset: false,
            usage: None,
            swarm_members: vec![member],
            swarm_overview: Some(overview.clone()),
        };
        let btd_back: BrowserTranscriptDelta =
            serde_json::from_value(serde_json::to_value(&btd).unwrap()).unwrap();
        assert_eq!(btd_back, btd);

        // SwarmOverview with empty fields omits optional keys cleanly.
        let empty_ov = SwarmOverview::default();
        let empty_json = serde_json::to_value(&empty_ov).unwrap();
        assert_eq!(empty_json, serde_json::json!({}));

        // Legacy SwarmOverview without `threads` deserializes cleanly.
        let legacy_ov: SwarmOverview = serde_json::from_value(serde_json::json!({
            "title": "Legacy Swarm",
            "recent_posts": [{ "seq": 1, "agent": "coordinator", "text": "Start" }]
        }))
        .unwrap();
        assert_eq!(legacy_ov.title.as_deref(), Some("Legacy Swarm"));
        assert!(legacy_ov.threads.is_empty());
        assert_eq!(legacy_ov.recent_posts.len(), 1);

        // Unified AgentEvent::BackgroundWork round-trip and optional field omission.
        let bg_event = super::AgentEvent::BackgroundWork {
            items: vec![
                super::BackgroundWorkItem {
                    id: "sub-1".into(),
                    kind: "subagent".into(),
                    label: "Audit auth routes".into(),
                    status: "running".into(),
                    started_at_ms: Some(1_735_000_000_000),
                    detail: Some("Checking JWT middleware".into()),
                },
                super::BackgroundWorkItem {
                    id: "cron-1".into(),
                    kind: "cron".into(),
                    label: "CI poll".into(),
                    status: "idle".into(),
                    started_at_ms: None,
                    detail: None,
                },
            ],
        };
        let bg_json = serde_json::to_value(&bg_event).unwrap();
        assert_eq!(bg_json["type"], "background_work");
        assert_eq!(bg_json["items"][0]["kind"], "subagent");
        assert!(bg_json["items"][1].get("started_at_ms").is_none());
        assert!(bg_json["items"][1].get("detail").is_none());
        let bg_back: super::AgentEvent = serde_json::from_value(bg_json).unwrap();
        assert_eq!(bg_back, bg_event);

        // Minimal payload omitting `items` defaults cleanly.
        let bg_empty: super::AgentEvent =
            serde_json::from_value(serde_json::json!({ "type": "background_work" })).unwrap();
        assert_eq!(
            bg_empty,
            super::AgentEvent::BackgroundWork { items: vec![] }
        );
    }

    #[test]
    fn bot_skills_protocol_round_trip_and_name_validation() {
        use super::{
            is_safe_skill_name, BotSkillSyncEntry, HubToMachine, MachineSkillInfo, MachineToHub,
            BOT_SKILLS_CAPABILITY,
        };

        assert_eq!(BOT_SKILLS_CAPABILITY, "bot-skills-v1");
        assert!(is_safe_skill_name("code-review"));
        assert!(is_safe_skill_name("agently_mail"));
        assert!(is_safe_skill_name("my.skill"));
        assert!(!is_safe_skill_name(""));
        assert!(!is_safe_skill_name("."));
        assert!(!is_safe_skill_name(".."));
        assert!(!is_safe_skill_name(".hidden"));
        assert!(!is_safe_skill_name("../escape"));
        assert!(!is_safe_skill_name("a/b"));
        assert!(!is_safe_skill_name("a\\b"));
        assert!(!is_safe_skill_name("C:drive"));
        assert!(!is_safe_skill_name("bad\0name"));

        let list_req = HubToMachine::ListMachineSkills {
            request_id: "req-1".into(),
        };
        let list_wire = serde_json::to_value(&list_req).unwrap();
        assert_eq!(list_wire["type"], "list_machine_skills");
        let list_back: HubToMachine = serde_json::from_value(list_wire).unwrap();
        assert!(matches!(list_back, HubToMachine::ListMachineSkills { request_id } if request_id == "req-1"));

        let sync_req = HubToMachine::SyncBotSkills {
            request_id: "req-2".into(),
            cwd: "/work/bot".into(),
            skills: vec![BotSkillSyncEntry {
                name: "code-review".into(),
                source_path: "/home/u/.agents/skills/code-review".into(),
            }],
        };
        let sync_wire = serde_json::to_value(&sync_req).unwrap();
        assert_eq!(sync_wire["type"], "sync_bot_skills");
        let sync_back: HubToMachine = serde_json::from_value(sync_wire).unwrap();
        assert!(matches!(
            sync_back,
            HubToMachine::SyncBotSkills { request_id, cwd, skills }
            if request_id == "req-2" && cwd == "/work/bot" && skills.len() == 1
        ));

        let res = MachineToHub::MachineSkillsResult {
            request_id: "req-1".into(),
            skills: vec![MachineSkillInfo {
                name: "code-review".into(),
                description: "Review PRs".into(),
                source_path: "/home/u/.agents/skills/code-review".into(),
                scope: "agents".into(),
            }],
        };
        let res_wire = serde_json::to_value(&res).unwrap();
        assert_eq!(res_wire["type"], "machine_skills_result");
        let res_back: MachineToHub = serde_json::from_value(res_wire).unwrap();
        assert!(matches!(
            res_back,
            MachineToHub::MachineSkillsResult { request_id, skills }
            if request_id == "req-1" && skills.len() == 1 && skills[0].name == "code-review"
        ));

        let synced = MachineToHub::BotSkillsSynced {
            request_id: "req-2".into(),
            synced_count: 1,
        };
        let synced_wire = serde_json::to_value(&synced).unwrap();
        assert_eq!(synced_wire["type"], "bot_skills_synced");
        let synced_back: MachineToHub = serde_json::from_value(synced_wire).unwrap();
        assert!(matches!(
            synced_back,
            MachineToHub::BotSkillsSynced { request_id, synced_count: 1 }
            if request_id == "req-2"
        ));
    }

    #[test]
    fn existing_agent_sessions_wire_round_trip() {
        use super::{
            AgentSessionStatus, LiveAgentSessionSummary, MachineToHub,
            AGENT_SESSION_KEEPALIVE_CAPABILITY,
        };
        assert_eq!(AGENT_SESSION_KEEPALIVE_CAPABILITY, "agent-session-keepalive-v1");
        let msg = MachineToHub::ExistingAgentSessions {
            sessions: vec![LiveAgentSessionSummary {
                session_id: "sess-1".to_string(),
                status: AgentSessionStatus::Working,
                acp_session_id: Some("acp-42".to_string()),
                last_seq: 37,
            }],
        };
        let wire = serde_json::to_value(&msg).unwrap();
        assert_eq!(wire["type"], "existing_agent_sessions");
        let back: MachineToHub = serde_json::from_value(wire).unwrap();
        assert!(matches!(
            back,
            MachineToHub::ExistingAgentSessions { sessions }
            if sessions.len() == 1
                && sessions[0].session_id == "sess-1"
                && sessions[0].status == AgentSessionStatus::Working
                && sessions[0].acp_session_id.as_deref() == Some("acp-42")
                && sessions[0].last_seq == 37
        ));
    }

}
