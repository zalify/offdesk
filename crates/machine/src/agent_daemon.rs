//! Persistent structured-agent daemon (`offdesk-node agent-daemon`).
//!
//! Keeps structured agent child processes (`acp`, `claude stream-json`,
//! `codex app-server`) alive across `offdesk-node` restarts/upgrades so in-flight
//! turns, stdout NDJSON streams, and unanswered permission/question requests
//! survive without losing a single line.
//!
//! Architecture & safety invariants:
//! - Dedicated Unix socket `~/.offdesk/agent-daemon.sock` (overridable via
//!   `OFFDESK_AGENT_DAEMON_SOCK`) protected by an exclusive `flock` on
//!   `~/.offdesk/agent-daemon.lock` (`OFFDESK_AGENT_DAEMON_LOCK`).
//! - Spool directory `~/.offdesk/agent-spools/` (`0700` dir, `0600` files,
//!   overridable via `OFFDESK_AGENT_SPOOL_DIR`).
//! - Per-session `flock` liveness (Ch 22): daemon acquires `<session_id>.lock`
//!   BEFORE marking the session running/spawning and clears `FD_CLOEXEC` only
//!   inside the child's `pre_exec`, then closes its own copy after `spawn()`.
//!   The child owns the lock fd for its OS lifetime (surviving even daemon
//!   `SIGKILL`), and the reaper probes `flock` strictly while holding the
//!   daemon state lock.
//! - Bounded RAM (1 MiB) + `0600` disk spool (16 MiB cap per session) with
//!   monotonic `spool_seq`.
//! - Protocol snooping & single-use incarnation-bound approvals (Ch 23 + Orca):
//!   server-initiated JSON-RPC / `control_request` items are stored in
//!   `pending_agent_requests` OUTSIDE the rolling spool so they are never
//!   evicted by spool rotation, bound to `(session_id, incarnation_id,
//!   request_id)` with a single-use `answered_request_ids` set.
//! - Emergency kill switch `StopAll` (`offdesk-node agent-daemon --stop-all`,
//!   Ch 30) terminates all managed and orphan flock-locked agent process groups.

use std::collections::{HashMap, HashSet, VecDeque};
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::io::{AsyncWriteExt, BufReader};
use tokio::process::ChildStdin;
use tokio::sync::mpsc;

use crate::agent_io::{read_bounded_ndjson_line, BoundedLine, StderrRingBuffer, MAX_NDJSON_LINE_BYTES};
use crate::daemon_common::{
    acquire_flock_exclusive_nonblocking, ensure_private_dir, graceful_kill_pgid, is_pid_alive,
    now_ms, probe_flock_held, resolve_env_or_offdesk_path, send_sig_pgid, send_sig_pid,
    send_sigint_pgid, validate_path_within_boundary, validate_safe_session_id,
    write_file_atomic_durable,
};

#[cfg(unix)]
use crate::daemon_common::{
    read_json_frame_async, restrict_file_mode_0600, write_json_frame_async,
};
#[cfg(unix)]
use tokio::net::{UnixListener, UnixStream};

/// Bounded per-session RAM spool cap (1 MiB).
pub const SPOOL_RAM_CAP_BYTES: usize = 1024 * 1024;
/// Bounded per-session on-disk spool cap (16 MiB).
pub const SPOOL_DISK_CAP_BYTES: usize = 16 * 1024 * 1024;
/// Maximum retained exited session metadata/spool duration while detached (10 min).
pub const EXITED_RETENTION_MS: i64 = 10 * 60 * 1000;
/// Maximum lifetime for an orphaned detached running session (24 hours).
pub const ORPHAN_DETACHED_MAX_LIFETIME_MS: i64 = 24 * 60 * 60 * 1000;
/// Maximum unanswered agent->client requests held outside the rolling spool.
const MAX_PENDING_AGENT_REQUESTS: usize = 256;
/// Maximum answered request IDs remembered per session incarnation.
const MAX_ANSWERED_REQUEST_IDS: usize = 2048;
/// Subscriber live-stream channel capacity.
const ATTACH_EVENT_CHANNEL_CAP: usize = 512;
/// Maximum stderr line bytes drained per line.
const MAX_STDERR_LINE_BYTES: usize = 256 * 1024;
/// Default reaper sweep cadence.
const REAPER_INTERVAL: Duration = Duration::from_secs(10);

/// Socket, daemon lock, and spool directory paths for an `agent-daemon` instance.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentDaemonPaths {
    pub socket_path: PathBuf,
    pub lock_path: PathBuf,
    pub spool_dir: PathBuf,
}

impl AgentDaemonPaths {
    pub fn from_env() -> Self {
        Self {
            socket_path: default_socket_path(),
            lock_path: default_lock_path(),
            spool_dir: default_spool_dir(),
        }
    }
}

pub fn default_socket_path() -> PathBuf {
    resolve_env_or_offdesk_path("OFFDESK_AGENT_DAEMON_SOCK", "agent-daemon.sock")
}

pub fn default_lock_path() -> PathBuf {
    resolve_env_or_offdesk_path("OFFDESK_AGENT_DAEMON_LOCK", "agent-daemon.lock")
}

pub fn default_spool_dir() -> PathBuf {
    resolve_env_or_offdesk_path("OFFDESK_AGENT_SPOOL_DIR", "agent-spools")
}

/// Durable metadata persisted atomically per managed agent session.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentRelayMeta {
    pub session_id: String,
    pub incarnation_id: String,
    pub agent_kind: String,
    pub cwd: String,
    pub argv: Vec<String>,
    pub auto_run: bool,
    pub acp_session_id: Option<String>,
    pub current_model_id: Option<String>,
    pub linked_terminal_id: Option<String>,
    pub pid: Option<u32>,
    pub pgid: Option<u32>,
    pub last_hub_seq: u64,
    pub max_client_rpc_id: u64,
    pub initialize_response: Option<String>,
    pub session_start_response: Option<String>,
    pub exited: Option<String>,
    pub detached_at_ms: Option<i64>,
    pub created_at_ms: i64,
    /// Highest `spool_seq` emitted by the child stdout so far.
    #[serde(default)]
    pub last_spool_seq: u64,
    /// Last `spool_seq` acknowledged by an attached driver checkpoint.
    #[serde(default)]
    pub acked_spool_seq: u64,
    /// Unix ms when the child exited (used for 10-minute exited retention).
    #[serde(default)]
    pub exited_at_ms: Option<i64>,
    /// Unanswered server-initiated requests persisted alongside meta so they
    /// survive spool rotation and daemon restarts.
    #[serde(default)]
    pub pending_requests: Vec<PendingAgentRequest>,
    /// Single-use request IDs already answered in this incarnation.
    #[serde(default)]
    pub answered_request_ids: Vec<String>,
}

/// One server-initiated request held outside the rolling stdout spool.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingAgentRequest {
    pub request_id: String,
    pub incarnation_id: String,
    pub spool_seq: u64,
    pub payload: Value,
}

/// Summary returned by `ListSessions`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentSessionSummary {
    pub meta: AgentRelayMeta,
    pub alive: bool,
    pub attached: bool,
    pub pending_request_count: usize,
    pub stderr_tail: String,
}

/// Snapshot delivered immediately upon `AttachSession`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReattachSnapshot {
    pub meta: AgentRelayMeta,
    pub replayed_lines: Vec<String>,
    pub pending_requests: Vec<Value>,
    pub stderr_tail: String,
}

/// Signal selector for `SignalSession`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SessionSignal {
    Interrupt,
    Terminate,
    Kill,
}

/// Daemon IPC request frames.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum AgentDaemonRequest {
    Ping,
    ListSessions,
    SpawnSession {
        session_id: String,
        agent_kind: String,
        cwd: String,
        argv: Vec<String>,
        env: Vec<(String, String)>,
        auto_run: bool,
        acp_session_id: Option<String>,
        current_model_id: Option<String>,
        linked_terminal_id: Option<String>,
        last_hub_seq: u64,
        #[serde(default)]
        reuse_existing: bool,
    },
    AttachSession {
        session_id: String,
        after_spool_seq: u64,
    },
    WriteStdin {
        session_id: String,
        incarnation_id: String,
        line: String,
        answer_request_id: Option<String>,
    },
    SignalSession {
        session_id: String,
        sig: SessionSignal,
    },
    AckCheckpoint {
        session_id: String,
        last_hub_seq: u64,
        acp_session_id: Option<String>,
        current_model_id: Option<String>,
        #[serde(default)]
        acked_spool_seq: Option<u64>,
    },
    DetachClient {
        session_id: String,
    },
    KillSession {
        session_id: String,
    },
    StopAll,
}

/// Daemon IPC response frames.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum AgentDaemonResponse {
    Pong { pid: u32 },
    Ok,
    Err { message: String },
    Sessions { sessions: Vec<AgentSessionSummary> },
    Spawned {
        meta: AgentRelayMeta,
        reattached: bool,
    },
    Attached {
        snapshot: ReattachSnapshot,
    },
    StoppedAll {
        count: usize,
    },
}

/// Server-push stream events emitted on an upgraded `AttachSession` connection.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum AttachStreamEvent {
    Line { spool_seq: u64, line: String },
    Exited { reason: String, stderr_tail: String },
    Detached,
}

// ── Bounded RAM + 0600 Disk Spool ────────────────────────────────────────

#[derive(Debug, Clone)]
struct SpooledLine {
    seq: u64,
    line: String,
}

struct SessionSpool {
    path: PathBuf,
    ram: VecDeque<SpooledLine>,
    ram_bytes: usize,
    ram_cap: usize,
    disk_bytes: usize,
    disk_cap: usize,
    next_seq: u64,
    /// Lowest seq still present in the disk spool (or `None` if empty).
    disk_first_seq: Option<u64>,
}

impl SessionSpool {
    fn new(path: PathBuf, ram_cap: usize, disk_cap: usize) -> Self {
        Self {
            path,
            ram: VecDeque::new(),
            ram_bytes: 0,
            ram_cap: ram_cap.max(1024),
            disk_bytes: 0,
            disk_cap: disk_cap.max(4096),
            next_seq: 1,
            disk_first_seq: None,
        }
    }

    fn load_from_disk(path: PathBuf, ram_cap: usize, disk_cap: usize) -> Self {
        let mut spool = Self::new(path.clone(), ram_cap, disk_cap);
        let Ok(raw) = std::fs::read_to_string(&path) else {
            return spool;
        };
        spool.disk_bytes = raw.len();
        for raw_line in raw.lines() {
            let Some((seq_str, content)) = raw_line.split_once('\t') else {
                continue;
            };
            let Ok(seq) = seq_str.parse::<u64>() else {
                continue;
            };
            if spool.disk_first_seq.is_none() {
                spool.disk_first_seq = Some(seq);
            }
            spool.next_seq = spool.next_seq.max(seq + 1);
            spool.push_ram_only(seq, content.to_string());
        }
        spool
    }

    fn push_ram_only(&mut self, seq: u64, line: String) {
        let entry_bytes = line.len() + 32;
        self.ram.push_back(SpooledLine { seq, line });
        self.ram_bytes += entry_bytes;
        while self.ram_bytes > self.ram_cap && self.ram.len() > 1 {
            if let Some(evicted) = self.ram.pop_front() {
                self.ram_bytes = self.ram_bytes.saturating_sub(evicted.line.len() + 32);
            }
        }
    }

    fn append(&mut self, spool_dir: &Path, line: String) -> u64 {
        let seq = self.next_seq;
        self.next_seq += 1;

        let encoded = format!("{seq}\t{line}\n");
        let encoded_len = encoded.len();

        // Twice-canonicalized boundary check before disk mutation (Ch 24).
        if validate_path_within_boundary(spool_dir, &self.path).is_ok() {
            if self.disk_bytes.saturating_add(encoded_len) > self.disk_cap {
                self.compact_disk_with_new(spool_dir, seq, &encoded);
            } else {
                let mut opts = std::fs::OpenOptions::new();
                opts.create(true).append(true);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::OpenOptionsExt;
                    opts.mode(0o600);
                }
                if let Ok(mut f) = opts.open(&self.path) {
                    if f.write_all(encoded.as_bytes()).is_ok() {
                        self.disk_bytes = self.disk_bytes.saturating_add(encoded_len);
                        if self.disk_first_seq.is_none() {
                            self.disk_first_seq = Some(seq);
                        }
                    }
                }
            }
        }

        self.push_ram_only(seq, line);
        seq
    }

    fn compact_disk_with_new(&mut self, spool_dir: &Path, new_seq: u64, new_encoded: &str) {
        let target_bytes = self.disk_cap / 2;
        let existing = std::fs::read_to_string(&self.path).unwrap_or_default();
        let mut kept: Vec<&str> = Vec::new();
        let mut total = new_encoded.len();

        for raw_line in existing.lines().rev() {
            let line_len = raw_line.len() + 1;
            if total.saturating_add(line_len) > target_bytes && !kept.is_empty() {
                break;
            }
            kept.push(raw_line);
            total = total.saturating_add(line_len);
        }
        kept.reverse();

        let mut buf = String::with_capacity(total);
        let mut first_seq = None;
        for l in &kept {
            if first_seq.is_none() {
                first_seq = l.split_once('\t').and_then(|(s, _)| s.parse::<u64>().ok());
            }
            buf.push_str(l);
            buf.push('\n');
        }
        if first_seq.is_none() {
            first_seq = Some(new_seq);
        }
        buf.push_str(new_encoded);

        if validate_path_within_boundary(spool_dir, &self.path).is_ok()
            && write_file_atomic_durable(&self.path, buf.as_bytes()).is_ok()
        {
            self.disk_bytes = buf.len();
            self.disk_first_seq = first_seq;
        }
    }

    /// Return all spooled lines with `seq > after_spool_seq` in monotonic order.
    fn lines_after(&self, after_spool_seq: u64) -> Vec<String> {
        let ram_first = self.ram.front().map(|r| r.seq);
        let disk_has_older = match (self.disk_first_seq, ram_first) {
            (Some(df), Some(rf)) => df < rf && after_spool_seq + 1 < rf,
            (Some(_), None) => true,
            _ => false,
        };

        if !disk_has_older {
            return self
                .ram
                .iter()
                .filter(|r| r.seq > after_spool_seq)
                .map(|r| r.line.clone())
                .collect();
        }

        let mut out = Vec::new();
        let mut highest_from_disk = after_spool_seq;
        if let Ok(raw) = std::fs::read_to_string(&self.path) {
            for raw_line in raw.lines() {
                let Some((seq_str, content)) = raw_line.split_once('\t') else {
                    continue;
                };
                let Ok(seq) = seq_str.parse::<u64>() else {
                    continue;
                };
                if seq > after_spool_seq {
                    out.push(content.to_string());
                    highest_from_disk = highest_from_disk.max(seq);
                }
            }
        }
        for r in &self.ram {
            if r.seq > highest_from_disk {
                out.push(r.line.clone());
            }
        }
        out
    }

    fn last_seq(&self) -> u64 {
        self.next_seq.saturating_sub(1)
    }
}

// ── Protocol Snooping Helpers (ACP / Claude stream-json / Codex) ─────────

fn rpc_id_key(val: &Value) -> Option<String> {
    match val {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// Extract a client response's wire request key (JSON-RPC response `id` or
/// Claude `control_response.response.request_id`).
fn extract_client_reply_key(val: &Value) -> Option<String> {
    if val.get("type").and_then(Value::as_str) == Some("control_response") {
        return val
            .get("response")
            .and_then(|r| r.get("request_id"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
    }
    if val.get("result").is_some() || val.get("error").is_some() {
        return val.get("id").and_then(rpc_id_key);
    }
    None
}

struct SessionPaths {
    lock_path: PathBuf,
    meta_path: PathBuf,
    spool_path: PathBuf,
}

fn resolve_session_paths(spool_dir: &Path, session_id: &str) -> Result<SessionPaths, String> {
    validate_safe_session_id(session_id)?;
    let lock_path = spool_dir.join(format!("{session_id}.lock"));
    let meta_path = spool_dir.join(format!("{session_id}.meta.json"));
    let spool_path = spool_dir.join(format!("{session_id}.spool.ndjson"));

    validate_path_within_boundary(spool_dir, &lock_path)?;
    validate_path_within_boundary(spool_dir, &meta_path)?;
    validate_path_within_boundary(spool_dir, &spool_path)?;

    Ok(SessionPaths {
        lock_path,
        meta_path,
        spool_path,
    })
}

/// Returns `true` if `meta_path` records an active (non-exited) agent process whose
/// OS PID is still alive (or whose spawn is still in flight with `pid == None`).
fn session_lock_owner_alive(meta_path: &Path) -> bool {
    let Ok(raw) = std::fs::read(meta_path) else {
        return false;
    };
    let Ok(meta) = serde_json::from_slice::<AgentRelayMeta>(&raw) else {
        return false;
    };
    if meta.exited.is_some() {
        return false;
    }
    match meta.pid {
        Some(pid) => is_pid_alive(pid),
        None => true,
    }
}

struct ActiveSubscriber {
    id: u64,
    tx: mpsc::Sender<AttachStreamEvent>,
}

struct ManagedSession {
    meta: AgentRelayMeta,
    spool: SessionSpool,
    stderr_ring: StderrRingBuffer,
    stdin: Option<Arc<tokio::sync::Mutex<ChildStdin>>>,
    pending_requests: Vec<PendingAgentRequest>,
    answered_request_ids: HashSet<String>,
    answered_order: VecDeque<String>,
    /// Track client-sent `initialize` RPC/control request ID to cache its response.
    init_rpc_key: Option<String>,
    /// Track client-sent `session/new` / `session/load` / `session/resume` / `thread/start` / `thread/resume` RPC ID.
    session_start_rpc_key: Option<String>,
    subscriber: Option<ActiveSubscriber>,
    lock_path: PathBuf,
    meta_path: PathBuf,
    /// True if recovered from a prior crashed daemon while its flock is still held.
    orphan_from_prior_daemon: bool,
}

impl ManagedSession {
    fn sync_meta_requests(&mut self) {
        self.meta.pending_requests = self.pending_requests.clone();
        self.meta.answered_request_ids = self.answered_order.iter().cloned().collect();
        self.meta.last_spool_seq = self.spool.last_seq();
    }

    fn persist_meta(&mut self, spool_dir: &Path) {
        self.sync_meta_requests();
        // Second boundary check immediately before disk write (Ch 24).
        if validate_path_within_boundary(spool_dir, &self.meta_path).is_err() {
            return;
        }
        if let Ok(bytes) = serde_json::to_vec_pretty(&self.meta) {
            if let Err(err) = write_file_atomic_durable(&self.meta_path, &bytes) {
                tracing::warn!(
                    session_id = %self.meta.session_id,
                    "failed to persist agent relay meta: {err}"
                );
            }
        }
    }

    fn record_answered_id(&mut self, id: String) {
        if self.answered_request_ids.insert(id.clone()) {
            self.answered_order.push_back(id);
            while self.answered_order.len() > MAX_ANSWERED_REQUEST_IDS {
                if let Some(old) = self.answered_order.pop_front() {
                    self.answered_request_ids.remove(&old);
                }
            }
        }
    }

    /// Observe one stdout NDJSON line from the agent process.
    /// Returns `true` if `meta` changed and should be persisted atomically.
    fn observe_agent_line(&mut self, spool_seq: u64, line: &str) -> bool {
        // Fast gate: skip parsing non-JSON or giant streaming text deltas that
        // cannot carry requests, responses, or session init metadata.
        if !line.starts_with('{') || line.len() > 2 * 1024 * 1024 {
            return false;
        }
        let Ok(val) = serde_json::from_str::<Value>(line) else {
            return false;
        };
        if !val.is_object() {
            return false;
        }
        let mut dirty = false;

        // 1. Claude `stream-json` control_request / control_cancel_request / system init
        if let Some(ftype) = val.get("type").and_then(Value::as_str) {
            match ftype {
                "control_request" => {
                    if let Some(req_id) = val
                        .get("request_id")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                    {
                        self.hold_pending_request(req_id.to_string(), spool_seq, val.clone());
                        dirty = true;
                    }
                    return dirty;
                }
                "control_cancel_request" => {
                    if let Some(req_id) = val.get("request_id").and_then(Value::as_str) {
                        if self.remove_pending_request(req_id) {
                            dirty = true;
                        }
                    }
                    return dirty;
                }
                "control_response" => {
                    if let Some(req_id) = val
                        .get("response")
                        .and_then(|r| r.get("request_id"))
                        .and_then(Value::as_str)
                    {
                        if self.init_rpc_key.as_deref() == Some(req_id)
                            && self.meta.initialize_response.is_none()
                        {
                            self.meta.initialize_response = Some(line.to_string());
                            dirty = true;
                        }
                    }
                    return dirty;
                }
                "system" => {
                    if let Some(sid) = val
                        .get("session_id")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                    {
                        if self.meta.acp_session_id.as_deref() != Some(sid) {
                            self.meta.acp_session_id = Some(sid.to_string());
                            dirty = true;
                        }
                    }
                    if let Some(model) = val
                        .get("model")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                    {
                        if self.meta.current_model_id.as_deref() != Some(model) {
                            self.meta.current_model_id = Some(model.to_string());
                            dirty = true;
                        }
                    }
                    return dirty;
                }
                _ => {}
            }
        }

        // 2. JSON-RPC 2.0 server-initiated requests & cancellations
        if let Some(method) = val.get("method").and_then(Value::as_str) {
            if matches!(
                method,
                "serverRequest/resolved" | "session/cancel_request" | "$/cancelRequest"
            ) {
                let target = val
                    .get("params")
                    .and_then(|p| p.get("requestId").or_else(|| p.get("id")))
                    .and_then(rpc_id_key);
                if let Some(req_id) = target {
                    if self.remove_pending_request(&req_id) {
                        dirty = true;
                    }
                }
                return dirty;
            }
            if val.get("result").is_none() && val.get("error").is_none() {
                if let Some(req_id) = val.get("id").and_then(rpc_id_key) {
                    self.hold_pending_request(req_id, spool_seq, val.clone());
                    dirty = true;
                }
            }
            return dirty;
        }

        // 3. JSON-RPC 2.0 responses to client `initialize` or `session/*` / `thread/*`
        if val.get("result").is_some() {
            if let Some(resp_id) = val.get("id").and_then(rpc_id_key) {
                if self.init_rpc_key.as_deref() == Some(resp_id.as_str())
                    && self.meta.initialize_response.is_none()
                {
                    self.meta.initialize_response = Some(line.to_string());
                    dirty = true;
                }
                if self.session_start_rpc_key.as_deref() == Some(resp_id.as_str()) {
                    self.meta.session_start_response = Some(line.to_string());
                    let extracted_sid = val
                        .get("result")
                        .and_then(|r| {
                            r.get("sessionId")
                                .and_then(Value::as_str)
                                .or_else(|| {
                                    r.get("thread")
                                        .and_then(|t| t.get("id"))
                                        .and_then(Value::as_str)
                                })
                        })
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    if let Some(sid) = extracted_sid {
                        self.meta.acp_session_id = Some(sid);
                    }
                    dirty = true;
                }
            }
        }

        dirty
    }

    fn hold_pending_request(&mut self, request_id: String, spool_seq: u64, payload: Value) {
        self.pending_requests
            .retain(|r| r.request_id != request_id);
        if self.pending_requests.len() >= MAX_PENDING_AGENT_REQUESTS {
            tracing::warn!(
                session_id = %self.meta.session_id,
                "pending_agent_requests reached cap ({}); refusing to evict older requests",
                MAX_PENDING_AGENT_REQUESTS
            );
            return;
        }
        self.pending_requests.push(PendingAgentRequest {
            request_id,
            incarnation_id: self.meta.incarnation_id.clone(),
            spool_seq,
            payload,
        });
    }

    fn remove_pending_request(&mut self, request_id: &str) -> bool {
        let before = self.pending_requests.len();
        self.pending_requests
            .retain(|r| r.request_id != request_id);
        self.pending_requests.len() != before
    }

    /// Validate and record a client stdin write (including single-use
    /// incarnation-bound approval checks). Returns `Ok(dirty_meta)` if allowed.
    fn validate_and_observe_client_line(
        &mut self,
        incarnation_id: &str,
        line: &str,
        answer_request_id: Option<&str>,
    ) -> Result<bool, String> {
        if incarnation_id != self.meta.incarnation_id {
            return Err(format!(
                "incarnation mismatch for session '{}': expected '{}', got '{}'",
                self.meta.session_id, self.meta.incarnation_id, incarnation_id
            ));
        }

        let trimmed = line.trim();
        let parsed = if trimmed.starts_with('{') {
            serde_json::from_str::<Value>(trimmed).ok()
        } else {
            None
        };
        let wire_reply_key = parsed.as_ref().and_then(extract_client_reply_key);

        let mut dirty = false;

        // Enforce single-use incarnation-bound approvals (Ch 23).
        if let Some(explicit_req_id) = answer_request_id {
            if self.answered_request_ids.contains(explicit_req_id) {
                return Err(format!(
                    "duplicate answer rejected: request '{}' already answered in incarnation '{}'",
                    explicit_req_id, self.meta.incarnation_id
                ));
            }
            if let Some(ref wk) = wire_reply_key {
                if self.answered_request_ids.contains(wk) {
                    return Err(format!(
                        "duplicate answer rejected: wire request '{}' already answered in incarnation '{}'",
                        wk, self.meta.incarnation_id
                    ));
                }
            }
            let matched_key = if let Some(ref wk) = wire_reply_key {
                if self.pending_requests.iter().any(|r| r.request_id == *wk) {
                    Some(wk.clone())
                } else if self
                    .pending_requests
                    .iter()
                    .any(|r| r.request_id == explicit_req_id)
                {
                    Some(explicit_req_id.to_string())
                } else {
                    None
                }
            } else if self
                .pending_requests
                .iter()
                .any(|r| r.request_id == explicit_req_id)
            {
                Some(explicit_req_id.to_string())
            } else {
                None
            };

            let Some(pending_key) = matched_key else {
                return Err(format!(
                    "stale or unknown approval request '{}' for session '{}' incarnation '{}'",
                    explicit_req_id, self.meta.session_id, self.meta.incarnation_id
                ));
            };

            // Mark `used` BEFORE forwarding to child stdin (Ch 23 crash-safe order).
            self.remove_pending_request(&pending_key);
            self.record_answered_id(explicit_req_id.to_string());
            self.record_answered_id(pending_key);
            dirty = true;
        } else if let Some(ref wk) = wire_reply_key {
            if self.answered_request_ids.contains(wk) {
                return Err(format!(
                    "duplicate answer rejected: request '{}' already answered in incarnation '{}'",
                    wk, self.meta.incarnation_id
                ));
            }
            if self.remove_pending_request(wk) {
                self.record_answered_id(wk.clone());
                dirty = true;
            }
        }

        // Observe client-initiated JSON-RPC / Claude control requests for
        // `max_client_rpc_id`, `initialize_response`, and `session_start_response`.
        if let Some(ref val) = parsed {
            if let Some(method) = val.get("method").and_then(Value::as_str) {
                if let Some(id_num) = val.get("id").and_then(Value::as_u64) {
                    if id_num > self.meta.max_client_rpc_id {
                        self.meta.max_client_rpc_id = id_num;
                        dirty = true;
                    }
                }
                if let Some(key) = val.get("id").and_then(rpc_id_key) {
                    if method == "initialize" && self.init_rpc_key.is_none() {
                        self.init_rpc_key = Some(key);
                    } else if matches!(
                        method,
                        "session/new"
                            | "session/load"
                            | "session/resume"
                            | "thread/start"
                            | "thread/resume"
                    ) {
                        self.session_start_rpc_key = Some(key);
                    }
                }
            } else if val.get("type").and_then(Value::as_str) == Some("control_request") {
                let subtype = val
                    .get("request")
                    .and_then(|r| r.get("subtype"))
                    .and_then(Value::as_str);
                if subtype == Some("initialize") && self.init_rpc_key.is_none() {
                    self.init_rpc_key = val
                        .get("request_id")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                }
            }
        }

        Ok(dirty)
    }

    fn summary(&self) -> AgentSessionSummary {
        let mut meta = self.meta.clone();
        meta.last_spool_seq = self.spool.last_seq();
        meta.pending_requests = self.pending_requests.clone();
        AgentSessionSummary {
            alive: meta.exited.is_none(),
            attached: self.subscriber.is_some(),
            pending_request_count: self.pending_requests.len(),
            stderr_tail: self.stderr_ring.snapshot(),
            meta,
        }
    }

    fn snapshot(&self, after_spool_seq: u64) -> ReattachSnapshot {
        let mut meta = self.meta.clone();
        meta.last_spool_seq = self.spool.last_seq();
        meta.pending_requests = self.pending_requests.clone();
        let replayed_lines = self.spool.lines_after(after_spool_seq);
        let pending_requests = self
            .pending_requests
            .iter()
            .map(|r| r.payload.clone())
            .collect();
        ReattachSnapshot {
            meta,
            replayed_lines,
            pending_requests,
            stderr_tail: self.stderr_ring.snapshot(),
        }
    }
}

struct DaemonInner {
    sessions: HashMap<String, ManagedSession>,
    next_sub_id: u64,
}

struct AgentDaemonState {
    paths: AgentDaemonPaths,
    ram_cap: usize,
    disk_cap: usize,
    inner: Mutex<DaemonInner>,
}

impl AgentDaemonState {
    fn with_caps(paths: AgentDaemonPaths, ram_cap: usize, disk_cap: usize) -> Self {
        Self {
            paths,
            ram_cap,
            disk_cap,
            inner: Mutex::new(DaemonInner {
                sessions: HashMap::new(),
                next_sub_id: 1,
            }),
        }
    }

    /// Crash-only boot recovery (Ch 15 + Ch 22): scan `<spool_dir>/*.meta.json`
    /// under the daemon state lock and probe each session's `flock` to
    /// distinguish genuinely alive orphan children from dead ones without
    /// PID-reuse hazards.
    fn recover_spools_on_boot(&self) {
        let Ok(entries) = std::fs::read_dir(&self.paths.spool_dir) else {
            return;
        };
        let Ok(mut inner) = self.inner.lock() else {
            return;
        };
        let now = now_ms();

        for entry in entries.flatten() {
            let path = entry.path();
            let Some(fname) = path.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            let Some(session_id) = fname.strip_suffix(".meta.json") else {
                continue;
            };
            let Ok(sp) = resolve_session_paths(&self.paths.spool_dir, session_id) else {
                continue;
            };
            let Ok(raw) = std::fs::read(&sp.meta_path) else {
                continue;
            };
            let Ok(mut meta) = serde_json::from_slice::<AgentRelayMeta>(&raw) else {
                tracing::warn!("ignoring corrupt agent relay meta at {:?}", sp.meta_path);
                continue;
            };
            if meta.session_id != session_id {
                continue;
            }

            let spool = SessionSpool::load_from_disk(sp.spool_path, self.ram_cap, self.disk_cap);
            meta.last_spool_seq = meta.last_spool_seq.max(spool.last_seq());

            // Ch 22 invariant: probe per-session flock strictly while holding daemon state lock!
            let flock_held = probe_flock_held(&sp.lock_path).unwrap_or(false);
            let pid_alive = meta.pid.map(is_pid_alive).unwrap_or(true);
            let mut orphan_alive = false;
            if meta.exited.is_none() {
                if flock_held && pid_alive {
                    // Child survived a previous daemon SIGKILL and still holds its inherited flock!
                    orphan_alive = true;
                    if meta.detached_at_ms.is_none() {
                        meta.detached_at_ms = Some(now);
                    }
                } else {
                    // Lock is free OR recorded agent PID is dead (e.g. a detached grandchild
                    // inherited the non-CLOEXEC lock fd after the agent exited).
                    meta.exited = Some(if flock_held {
                        "process exited while agent-daemon was offline (stale lock fd held by grandchild)".to_string()
                    } else {
                        "process exited while agent-daemon was offline".to_string()
                    });
                    meta.exited_at_ms = Some(now);
                    if meta.detached_at_ms.is_none() {
                        meta.detached_at_ms = Some(now);
                    }
                }
            }

            // Drop expired exited sessions on boot.
            if meta.exited.is_some() {
                let exited_at = meta.exited_at_ms.or(meta.detached_at_ms).unwrap_or(now);
                if now.saturating_sub(exited_at) >= EXITED_RETENTION_MS {
                    let _ = std::fs::remove_file(&sp.meta_path);
                    let _ = std::fs::remove_file(&spool.path);
                    continue;
                }
            }

            let pending_requests = meta.pending_requests.clone();
            let mut answered_request_ids = HashSet::new();
            let mut answered_order = VecDeque::new();
            for id in &meta.answered_request_ids {
                if answered_request_ids.insert(id.clone()) {
                    answered_order.push_back(id.clone());
                }
            }

            let mut managed = ManagedSession {
                meta,
                spool,
                stderr_ring: StderrRingBuffer::default(),
                stdin: None,
                pending_requests,
                answered_request_ids,
                answered_order,
                init_rpc_key: None,
                session_start_rpc_key: None,
                subscriber: None,
                lock_path: sp.lock_path,
                meta_path: sp.meta_path,
                orphan_from_prior_daemon: orphan_alive,
            };
            managed.persist_meta(&self.paths.spool_dir);
            inner.sessions.insert(session_id.to_string(), managed);
        }
    }

    /// Periodic reaper holding daemon state lock WHILE checking `running` AND
    /// probing per-session `flock` (Ch 22 exact race prevention).
    fn reap_once(&self) {
        let mut to_kill: Vec<(String, Option<u32>, Option<u32>)> = Vec::new();
        {
            let Ok(mut inner) = self.inner.lock() else {
                return;
            };
            let now = now_ms();
            let mut remove_ids: Vec<(String, PathBuf, PathBuf)> = Vec::new();

            for (sid, session) in inner.sessions.iter_mut() {
                if session.meta.exited.is_none() {
                    // Ch 22 invariant: daemon state lock is held across BOTH
                    // reading `exited.is_none()` AND probing the session's `flock`.
                    let held = probe_flock_held(&session.lock_path).unwrap_or(true);
                    let pid_alive = session.meta.pid.map(is_pid_alive).unwrap_or(true);
                    if !held || !pid_alive {
                        let reason = if !held {
                            "process exited (session flock released)".to_string()
                        } else {
                            "process exited (agent pid no longer alive)".to_string()
                        };
                        session.meta.exited = Some(reason.clone());
                        session.meta.exited_at_ms = Some(now);
                        if session.meta.detached_at_ms.is_none() && session.subscriber.is_none() {
                            session.meta.detached_at_ms = Some(now);
                        }
                        session.stdin = None;
                        session.persist_meta(&self.paths.spool_dir);
                        if let Some(sub) = session.subscriber.take() {
                            let _ = sub.tx.try_send(AttachStreamEvent::Exited {
                                reason,
                                stderr_tail: session.stderr_ring.snapshot(),
                            });
                        }
                        continue;
                    }

                    // Enforce 24h max lifetime on orphaned detached sessions.
                    if session.subscriber.is_none() {
                        if let Some(detached_at) = session.meta.detached_at_ms {
                            if now.saturating_sub(detached_at) >= ORPHAN_DETACHED_MAX_LIFETIME_MS {
                                to_kill.push((sid.clone(), session.meta.pid, session.meta.pgid));
                                session.meta.exited = Some(
                                    "detached session exceeded 24h max lifetime".to_string(),
                                );
                                session.meta.exited_at_ms = Some(now);
                                session.stdin = None;
                                session.persist_meta(&self.paths.spool_dir);
                            }
                        }
                    }
                } else if session.subscriber.is_none() {
                    // Exited & detached: retain for up to 10 minutes.
                    let exited_at = session
                        .meta
                        .exited_at_ms
                        .or(session.meta.detached_at_ms)
                        .unwrap_or(now);
                    if now.saturating_sub(exited_at) >= EXITED_RETENTION_MS {
                        remove_ids.push((
                            sid.clone(),
                            session.meta_path.clone(),
                            session.spool.path.clone(),
                        ));
                    }
                }
            }

            for (sid, meta_path, spool_path) in remove_ids {
                inner.sessions.remove(&sid);
                let _ = std::fs::remove_file(meta_path);
                let _ = std::fs::remove_file(spool_path);
            }
        }

        // Terminate any 24h-expired orphans outside the state lock.
        for (sid, pid, pgid) in to_kill {
            tracing::warn!(session_id = %sid, "terminating 24h-expired detached agent session");
            std::thread::spawn(move || graceful_kill_pgid(pid, pgid, 2_000));
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn spawn_session(
        self: &Arc<Self>,
        session_id: String,
        agent_kind: String,
        cwd: String,
        argv: Vec<String>,
        env: Vec<(String, String)>,
        auto_run: bool,
        acp_session_id: Option<String>,
        current_model_id: Option<String>,
        linked_terminal_id: Option<String>,
        last_hub_seq: u64,
        reuse_existing: bool,
    ) -> Result<(AgentRelayMeta, bool), String> {
        if argv.is_empty() {
            return Err("argv must not be empty".to_string());
        }
        let sp = resolve_session_paths(&self.paths.spool_dir, &session_id)?;

        // Hold daemon state lock across: check existing -> acquire session flock ->
        // persist running meta -> spawn child (inheriting flock fd via pre_exec) ->
        // close daemon's copy of lock fd -> register in map (Ch 22 parent-first invariant!).
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "daemon state lock poisoned".to_string())?;

        if let Some(existing) = inner.sessions.get(&session_id) {
            if existing.meta.exited.is_none() && !existing.orphan_from_prior_daemon {
                if reuse_existing {
                    let mut meta = existing.meta.clone();
                    meta.last_spool_seq = existing.spool.last_seq();
                    return Ok((meta, true));
                }
                return Err(format!("session '{}' is already running", session_id));
            }
        }

        // Clear any stale spool/meta from a previously exited session with the same ID.
        let mut prior_owner_alive = false;
        if let Some(old) = inner.sessions.remove(&session_id) {
            if old.orphan_from_prior_daemon && old.meta.exited.is_none() {
                graceful_kill_pgid(old.meta.pid, old.meta.pgid, 1_000);
                prior_owner_alive = old.meta.pid.is_some_and(is_pid_alive);
            }
            let _ = std::fs::remove_file(&old.spool.path);
            let _ = std::fs::remove_file(&old.meta_path);
        }

        // Second boundary validation immediately before lock/meta/spool creation (Ch 24).
        validate_path_within_boundary(&self.paths.spool_dir, &sp.lock_path)?;
        validate_path_within_boundary(&self.paths.spool_dir, &sp.meta_path)?;
        validate_path_within_boundary(&self.paths.spool_dir, &sp.spool_path)?;

        // Step 1 (Ch 22): Acquire exclusive flock BEFORE writing running meta or spawning.
        // If the lock is still held, check whether an active agent process actually owns it:
        // a detached background grandchild (e.g. `astro preview` / `workerd` / `vite`) can
        // inherit the non-CLOEXEC flock descriptor and hold the old inode after the agent
        // exits. When no live agent owns the session, safely rotate the poisoned lock inode
        // without killing unrelated background servers.
        let lock_file = match acquire_flock_exclusive_nonblocking(&sp.lock_path)? {
            Some(file) => file,
            None => {
                if prior_owner_alive || session_lock_owner_alive(&sp.meta_path) {
                    return Err(format!(
                        "per-session lock {:?} is still held by an active process",
                        sp.lock_path
                    ));
                }
                tracing::warn!(
                    "rotating stale per-session lock {:?} held only by leaked grandchild fd",
                    sp.lock_path
                );
                let _ = std::fs::remove_file(&sp.lock_path);
                acquire_flock_exclusive_nonblocking(&sp.lock_path)?.ok_or_else(|| {
                    format!(
                        "per-session lock {:?} is still held by an active process",
                        sp.lock_path
                    )
                })?
            }
        };

        let incarnation_id = uuid::Uuid::new_v4().to_string();
        let now = now_ms();
        let mut meta = AgentRelayMeta {
            session_id: session_id.clone(),
            incarnation_id: incarnation_id.clone(),
            agent_kind,
            cwd: cwd.clone(),
            argv: argv.clone(),
            auto_run,
            acp_session_id,
            current_model_id,
            linked_terminal_id,
            pid: None,
            pgid: None,
            last_hub_seq,
            max_client_rpc_id: 0,
            initialize_response: None,
            session_start_response: None,
            exited: None,
            detached_at_ms: Some(now),
            created_at_ms: now,
            last_spool_seq: 0,
            acked_spool_seq: 0,
            exited_at_ms: None,
            pending_requests: Vec::new(),
            answered_request_ids: Vec::new(),
        };

        // Write pre-spawn running meta atomically while holding the lock.
        let pre_bytes = serde_json::to_vec_pretty(&meta)
            .map_err(|e| format!("serialize meta failed: {}", e))?;
        write_file_atomic_durable(&sp.meta_path, &pre_bytes)?;

        // Step 2: Configure child command with process-group isolation + inherited lock fd.
        let mut cmd = tokio::process::Command::new(&argv[0]);
        if argv.len() > 1 {
            cmd.args(&argv[1..]);
        }
        cmd.current_dir(&cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        for (k, v) in env {
            cmd.env(k, v);
        }

        #[cfg(unix)]
        {
            use std::os::unix::io::AsRawFd;
            let lock_fd = lock_file.as_raw_fd();
            unsafe {
                cmd.pre_exec(move || {
                    if libc::setpgid(0, 0) != 0 {
                        return Err(std::io::Error::last_os_error());
                    }
                    crate::daemon_common::clear_cloexec(lock_fd)?;
                    Ok(())
                });
            }
        }

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(err) => {
                drop(lock_file);
                let _ = std::fs::remove_file(&sp.meta_path);
                return Err(format!("spawn '{}' failed: {}", argv[0], err));
            }
        };

        let pid = child.id();
        meta.pid = pid;
        meta.pgid = pid;

        // Persist post-spawn meta with PID/PGID atomically BEFORE releasing daemon's lock fd!
        let post_bytes = serde_json::to_vec_pretty(&meta)
            .map_err(|e| format!("serialize meta failed: {}", e))?;
        let _ = write_file_atomic_durable(&sp.meta_path, &post_bytes);

        // Step 3 (Ch 22): Drop daemon's copy of `lock_file` now that the child owns
        // the inherited fd! From this point onward, `flock` reflects purely the
        // child's OS liveness.
        drop(lock_file);

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "child stdin unavailable".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "child stdout unavailable".to_string())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "child stderr unavailable".to_string())?;

        let stderr_ring = StderrRingBuffer::default();
        let managed = ManagedSession {
            meta: meta.clone(),
            spool: SessionSpool::new(sp.spool_path, self.ram_cap, self.disk_cap),
            stderr_ring: stderr_ring.clone(),
            stdin: Some(Arc::new(tokio::sync::Mutex::new(stdin))),
            pending_requests: Vec::new(),
            answered_request_ids: HashSet::new(),
            answered_order: VecDeque::new(),
            init_rpc_key: None,
            session_start_rpc_key: None,
            subscriber: None,
            lock_path: sp.lock_path,
            meta_path: sp.meta_path,
            orphan_from_prior_daemon: false,
        };
        inner.sessions.insert(session_id.clone(), managed);
        drop(inner);

        // Spawn stderr tail reader task.
        let stderr_ring_task = stderr_ring.clone();
        let stderr_handle = tokio::spawn(async move {
            let mut reader = BufReader::new(stderr);
            loop {
                match read_bounded_ndjson_line(&mut reader, MAX_STDERR_LINE_BYTES).await {
                    Ok(BoundedLine::Line(line)) => stderr_ring_task.push_line(&line),
                    Ok(BoundedLine::Oversized { dropped_bytes }) => {
                        stderr_ring_task.push_line(&format!(
                            "[stderr line truncated: {dropped_bytes} bytes]"
                        ));
                    }
                    Ok(BoundedLine::Eof) | Err(_) => break,
                }
            }
        });

        // Spawn stdout NDJSON spooler + protocol snooper + live forwarder task.
        let state_for_io = Arc::clone(self);
        let sid_for_io = session_id.clone();
        let inc_for_io = incarnation_id.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stdout);
            loop {
                match read_bounded_ndjson_line(&mut reader, MAX_NDJSON_LINE_BYTES).await {
                    Ok(BoundedLine::Line(line)) => {
                        let subscriber_tx = {
                            let Ok(mut inner) = state_for_io.inner.lock() else {
                                break;
                            };
                            let Some(session) = inner.sessions.get_mut(&sid_for_io) else {
                                break;
                            };
                            if session.meta.incarnation_id != inc_for_io {
                                break;
                            }
                            let seq = session
                                .spool
                                .append(&state_for_io.paths.spool_dir, line.clone());
                            session.meta.last_spool_seq = seq;
                            if session.observe_agent_line(seq, &line) {
                                session.persist_meta(&state_for_io.paths.spool_dir);
                            }
                            session
                                .subscriber
                                .as_ref()
                                .map(|s| (s.tx.clone(), seq))
                        };
                        if let Some((tx, seq)) = subscriber_tx {
                            // Use send().await outside daemon mutex so slow clients
                            // never stall mutex operations or drop lines.
                            let _ = tx.send(AttachStreamEvent::Line { spool_seq: seq, line }).await;
                        }
                    }
                    Ok(BoundedLine::Oversized { dropped_bytes }) => {
                        tracing::warn!(
                            session_id = %sid_for_io,
                            "dropped oversized stdout NDJSON line ({dropped_bytes} bytes)"
                        );
                    }
                    Ok(BoundedLine::Eof) | Err(_) => break,
                }
            }

            // Wait for child exit status and give stderr a brief window to flush.
            let exit_reason = match child.wait().await {
                Ok(status) => {
                    if status.success() {
                        "process exited cleanly (status 0)".to_string()
                    } else {
                        format!("process exited ({status})")
                    }
                }
                Err(err) => format!("process wait failed: {err}"),
            };
            let _ = tokio::time::timeout(Duration::from_millis(250), stderr_handle).await;

            let notify = {
                let Ok(mut inner) = state_for_io.inner.lock() else {
                    return;
                };
                let Some(session) = inner.sessions.get_mut(&sid_for_io) else {
                    return;
                };
                if session.meta.incarnation_id != inc_for_io {
                    return;
                }
                let now = now_ms();
                if session.meta.exited.is_none() {
                    session.meta.exited = Some(exit_reason.clone());
                }
                session.meta.exited_at_ms = Some(now);
                if session.subscriber.is_none() && session.meta.detached_at_ms.is_none() {
                    session.meta.detached_at_ms = Some(now);
                }
                session.stdin = None;
                session.persist_meta(&state_for_io.paths.spool_dir);
                let reason = session
                    .meta
                    .exited
                    .clone()
                    .unwrap_or_else(|| exit_reason.clone());
                let stderr_tail = session.stderr_ring.snapshot();
                session
                    .subscriber
                    .take()
                    .map(|sub| (sub.tx, reason, stderr_tail))
            };

            if let Some((tx, reason, stderr_tail)) = notify {
                let _ = tx
                    .send(AttachStreamEvent::Exited {
                        reason,
                        stderr_tail,
                    })
                    .await;
            }
        });

        Ok((meta, false))
    }

    async fn write_stdin(
        &self,
        session_id: &str,
        incarnation_id: &str,
        line: &str,
        answer_request_id: Option<&str>,
    ) -> Result<(), String> {
        let stdin_arc = {
            let mut inner = self
                .inner
                .lock()
                .map_err(|_| "daemon state lock poisoned".to_string())?;
            let session = inner
                .sessions
                .get_mut(session_id)
                .ok_or_else(|| format!("session '{}' not found", session_id))?;
            if session.meta.exited.is_some() {
                return Err(format!("session '{}' has already exited", session_id));
            }
            let dirty = session.validate_and_observe_client_line(
                incarnation_id,
                line,
                answer_request_id,
            )?;
            if dirty {
                session.persist_meta(&self.paths.spool_dir);
            }
            session
                .stdin
                .clone()
                .ok_or_else(|| format!("session '{}' stdin is closed", session_id))?
        };

        let mut payload = line.as_bytes().to_vec();
        if !payload.ends_with(b"\n") {
            payload.push(b'\n');
        }
        let mut stdin = stdin_arc.lock().await;
        stdin
            .write_all(&payload)
            .await
            .map_err(|e| format!("write child stdin failed: {}", e))?;
        stdin
            .flush()
            .await
            .map_err(|e| format!("flush child stdin failed: {}", e))?;
        Ok(())
    }

    fn signal_session(&self, session_id: &str, sig: SessionSignal) -> Result<(), String> {
        let (pid, pgid) = {
            let inner = self
                .inner
                .lock()
                .map_err(|_| "daemon state lock poisoned".to_string())?;
            let session = inner
                .sessions
                .get(session_id)
                .ok_or_else(|| format!("session '{}' not found", session_id))?;
            (session.meta.pid, session.meta.pgid)
        };

        match sig {
            SessionSignal::Interrupt => {
                if let Some(p) = pid {
                    send_sigint_pgid(p, pgid);
                }
            }
            SessionSignal::Terminate => {
                if let Some(pg) = pgid.or(pid) {
                    send_sig_pgid(pg, false);
                }
                if let Some(p) = pid {
                    send_sig_pid(p, false);
                }
            }
            SessionSignal::Kill => {
                if let Some(pg) = pgid.or(pid) {
                    send_sig_pgid(pg, true);
                }
                if let Some(p) = pid {
                    send_sig_pid(p, true);
                }
            }
        }
        Ok(())
    }

    fn ack_checkpoint(
        &self,
        session_id: &str,
        last_hub_seq: u64,
        acp_session_id: Option<String>,
        current_model_id: Option<String>,
        acked_spool_seq: Option<u64>,
    ) -> Result<(), String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "daemon state lock poisoned".to_string())?;
        let session = inner
            .sessions
            .get_mut(session_id)
            .ok_or_else(|| format!("session '{}' not found", session_id))?;
        if last_hub_seq > session.meta.last_hub_seq {
            session.meta.last_hub_seq = last_hub_seq;
        }
        if let Some(sid) = acp_session_id.filter(|s| !s.is_empty()) {
            session.meta.acp_session_id = Some(sid);
        }
        if let Some(mid) = current_model_id.filter(|s| !s.is_empty()) {
            session.meta.current_model_id = Some(mid);
        }
        if let Some(acked) = acked_spool_seq {
            let clamped = acked.min(session.spool.last_seq());
            session.meta.acked_spool_seq = session.meta.acked_spool_seq.max(clamped);
        }
        session.persist_meta(&self.paths.spool_dir);
        Ok(())
    }

    fn detach_client(&self, session_id: &str) -> Result<(), String> {
        let old_sub = {
            let mut inner = self
                .inner
                .lock()
                .map_err(|_| "daemon state lock poisoned".to_string())?;
            let session = inner
                .sessions
                .get_mut(session_id)
                .ok_or_else(|| format!("session '{}' not found", session_id))?;
            session.meta.detached_at_ms = Some(now_ms());
            session.persist_meta(&self.paths.spool_dir);
            session.subscriber.take()
        };
        if let Some(sub) = old_sub {
            let _ = sub.tx.try_send(AttachStreamEvent::Detached);
        }
        Ok(())
    }

    async fn kill_session(&self, session_id: &str) -> Result<(), String> {
        let (pid, pgid, meta_path, spool_path, old_sub) = {
            let mut inner = self
                .inner
                .lock()
                .map_err(|_| "daemon state lock poisoned".to_string())?;
            let Some(mut session) = inner.sessions.remove(session_id) else {
                return Err(format!("session '{}' not found", session_id));
            };
            session.stdin = None;
            (
                session.meta.pid,
                session.meta.pgid,
                session.meta_path,
                session.spool.path,
                session.subscriber.take(),
            )
        };

        if let Some(sub) = old_sub {
            let _ = sub.tx.try_send(AttachStreamEvent::Exited {
                reason: "killed by client".to_string(),
                stderr_tail: String::new(),
            });
        }

        let _ = tokio::task::spawn_blocking(move || {
            graceful_kill_pgid(pid, pgid, 1_500);
        })
        .await;

        let _ = std::fs::remove_file(meta_path);
        let _ = std::fs::remove_file(spool_path);
        Ok(())
    }

    async fn stop_all(&self) -> usize {
        let drained: Vec<(Option<u32>, Option<u32>, PathBuf, PathBuf, Option<ActiveSubscriber>)> = {
            let Ok(mut inner) = self.inner.lock() else {
                return 0;
            };
            inner
                .sessions
                .drain()
                .map(|(_, mut s)| {
                    s.stdin = None;
                    (
                        s.meta.pid,
                        s.meta.pgid,
                        s.meta_path,
                        s.spool.path,
                        s.subscriber.take(),
                    )
                })
                .collect()
        };

        let count = drained.len();
        for (pid, pgid, meta_path, spool_path, old_sub) in drained {
            if let Some(sub) = old_sub {
                let _ = sub.tx.try_send(AttachStreamEvent::Exited {
                    reason: "stopped by agent-daemon --stop-all".to_string(),
                    stderr_tail: String::new(),
                });
            }
            let _ = tokio::task::spawn_blocking(move || {
                graceful_kill_pgid(pid, pgid, 1_500);
            })
            .await;
            let _ = std::fs::remove_file(meta_path);
            let _ = std::fs::remove_file(spool_path);
        }
        count
    }
}

#[cfg(unix)]
async fn handle_client_connection(state: Arc<AgentDaemonState>, mut stream: UnixStream) {
    let req: AgentDaemonRequest = match read_json_frame_async(&mut stream).await {
        Ok(r) => r,
        Err(_) => return,
    };

    match req {
        AgentDaemonRequest::Ping => {
            let _ = write_json_frame_async(
                &mut stream,
                &AgentDaemonResponse::Pong {
                    pid: std::process::id(),
                },
            )
            .await;
        }
        AgentDaemonRequest::ListSessions => {
            let sessions = state
                .inner
                .lock()
                .map(|inner| inner.sessions.values().map(|s| s.summary()).collect())
                .unwrap_or_default();
            let _ = write_json_frame_async(&mut stream, &AgentDaemonResponse::Sessions { sessions })
                .await;
        }
        AgentDaemonRequest::SpawnSession {
            session_id,
            agent_kind,
            cwd,
            argv,
            env,
            auto_run,
            acp_session_id,
            current_model_id,
            linked_terminal_id,
            last_hub_seq,
            reuse_existing,
        } => {
            let resp = match state.spawn_session(
                session_id,
                agent_kind,
                cwd,
                argv,
                env,
                auto_run,
                acp_session_id,
                current_model_id,
                linked_terminal_id,
                last_hub_seq,
                reuse_existing,
            ) {
                Ok((meta, reattached)) => AgentDaemonResponse::Spawned { meta, reattached },
                Err(message) => AgentDaemonResponse::Err { message },
            };
            let _ = write_json_frame_async(&mut stream, &resp).await;
        }
        AgentDaemonRequest::WriteStdin {
            session_id,
            incarnation_id,
            line,
            answer_request_id,
        } => {
            let resp = match state
                .write_stdin(
                    &session_id,
                    &incarnation_id,
                    &line,
                    answer_request_id.as_deref(),
                )
                .await
            {
                Ok(()) => AgentDaemonResponse::Ok,
                Err(message) => AgentDaemonResponse::Err { message },
            };
            let _ = write_json_frame_async(&mut stream, &resp).await;
        }
        AgentDaemonRequest::SignalSession { session_id, sig } => {
            let resp = match state.signal_session(&session_id, sig) {
                Ok(()) => AgentDaemonResponse::Ok,
                Err(message) => AgentDaemonResponse::Err { message },
            };
            let _ = write_json_frame_async(&mut stream, &resp).await;
        }
        AgentDaemonRequest::AckCheckpoint {
            session_id,
            last_hub_seq,
            acp_session_id,
            current_model_id,
            acked_spool_seq,
        } => {
            let resp = match state.ack_checkpoint(
                &session_id,
                last_hub_seq,
                acp_session_id,
                current_model_id,
                acked_spool_seq,
            ) {
                Ok(()) => AgentDaemonResponse::Ok,
                Err(message) => AgentDaemonResponse::Err { message },
            };
            let _ = write_json_frame_async(&mut stream, &resp).await;
        }
        AgentDaemonRequest::DetachClient { session_id } => {
            let resp = match state.detach_client(&session_id) {
                Ok(()) => AgentDaemonResponse::Ok,
                Err(message) => AgentDaemonResponse::Err { message },
            };
            let _ = write_json_frame_async(&mut stream, &resp).await;
        }
        AgentDaemonRequest::KillSession { session_id } => {
            let resp = match state.kill_session(&session_id).await {
                Ok(()) => AgentDaemonResponse::Ok,
                Err(message) => AgentDaemonResponse::Err { message },
            };
            let _ = write_json_frame_async(&mut stream, &resp).await;
        }
        AgentDaemonRequest::StopAll => {
            let count = state.stop_all().await;
            let _ = write_json_frame_async(&mut stream, &AgentDaemonResponse::StoppedAll { count })
                .await;
        }
        AgentDaemonRequest::AttachSession {
            session_id,
            after_spool_seq,
        } => {
            handle_attach_session(state, stream, session_id, after_spool_seq).await;
        }
    }
}

#[cfg(unix)]
async fn handle_attach_session(
    state: Arc<AgentDaemonState>,
    mut stream: UnixStream,
    session_id: String,
    after_spool_seq: u64,
) {
    let (tx, mut rx) = mpsc::channel::<AttachStreamEvent>(ATTACH_EVENT_CHANNEL_CAP);

    // Subscribe BEFORE capturing snapshot so zero lines can be lost between
    // `replayed_lines` and live `AttachStreamEvent::Line` delivery.
    let setup: Result<_, String> = (|| {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "daemon state lock poisoned".to_string())?;
        let sub_id = inner.next_sub_id;
        inner.next_sub_id += 1;

        let session = inner
            .sessions
            .get_mut(&session_id)
            .ok_or_else(|| format!("session '{}' not found", session_id))?;

        let snapshot = session.snapshot(after_spool_seq);
        let snapshot_last_seq = snapshot.meta.last_spool_seq;
        let already_exited = snapshot
            .meta
            .exited
            .clone()
            .map(|r| (r, snapshot.stderr_tail.clone()));

        let prev_sub = if already_exited.is_none() {
            session.meta.detached_at_ms = None;
            session.persist_meta(&state.paths.spool_dir);
            session.subscriber.replace(ActiveSubscriber { id: sub_id, tx })
        } else {
            session.subscriber.take()
        };

        Ok((sub_id, snapshot, snapshot_last_seq, already_exited, prev_sub))
    })();

    let (sub_id, snapshot, snapshot_last_seq, already_exited, prev_sub) = match setup {
        Ok(v) => v,
        Err(message) => {
            let _ = write_json_frame_async(&mut stream, &AgentDaemonResponse::Err { message })
                .await;
            return;
        }
    };
    if let Some(old) = prev_sub {
        let _ = old.tx.try_send(AttachStreamEvent::Detached);
    }

    if write_json_frame_async(&mut stream, &AgentDaemonResponse::Attached { snapshot })
        .await
        .is_err()
    {
        detach_if_current(&state, &session_id, sub_id);
        return;
    }

    // If the session already exited while detached, immediately deliver Exited
    // after the snapshot (which contained all remaining replayed lines).
    if let Some((reason, stderr_tail)) = already_exited {
        let _ = write_json_frame_async(
            &mut stream,
            &AttachStreamEvent::Exited {
                reason,
                stderr_tail,
            },
        )
        .await;
        return;
    }

    let (mut read_half, mut write_half) = stream.into_split();
    let mut eof_buf = [0u8; 64];

    loop {
        tokio::select! {
            maybe_ev = rx.recv() => {
                let Some(ev) = maybe_ev else {
                    break;
                };
                if let AttachStreamEvent::Line { spool_seq, .. } = &ev {
                    if *spool_seq <= snapshot_last_seq {
                        continue;
                    }
                }
                let terminal = matches!(
                    ev,
                    AttachStreamEvent::Exited { .. } | AttachStreamEvent::Detached
                );
                if write_json_frame_async(&mut write_half, &ev).await.is_err() {
                    break;
                }
                if terminal {
                    break;
                }
            }
            read_res = tokio::io::AsyncReadExt::read(&mut read_half, &mut eof_buf) => {
                // Client closed or crashed (EOF/error) -> detach cleanly while keeping child alive!
                match read_res {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
            }
        }
    }

    detach_if_current(&state, &session_id, sub_id);
}

fn detach_if_current(state: &Arc<AgentDaemonState>, session_id: &str, sub_id: u64) {
    if let Ok(mut inner) = state.inner.lock() {
        if let Some(session) = inner.sessions.get_mut(session_id) {
            if session.subscriber.as_ref().is_some_and(|s| s.id == sub_id) {
                session.subscriber = None;
                if session.meta.detached_at_ms.is_none() {
                    session.meta.detached_at_ms = Some(now_ms());
                }
                session.persist_meta(&state.paths.spool_dir);
            }
        }
    }
}

/// Run the persistent `agent-daemon` using default/env-overridden paths.
pub async fn run_agent_daemon() -> Result<(), String> {
    run_agent_daemon_with_paths(AgentDaemonPaths::from_env()).await
}

/// Run the persistent `agent-daemon` on explicit paths (used by hermetic tests).
#[cfg(unix)]
pub async fn run_agent_daemon_with_paths(paths: AgentDaemonPaths) -> Result<(), String> {
    run_agent_daemon_with_options(paths, SPOOL_RAM_CAP_BYTES, SPOOL_DISK_CAP_BYTES, REAPER_INTERVAL)
        .await
}

#[cfg(unix)]
pub(crate) async fn run_agent_daemon_with_options(
    paths: AgentDaemonPaths,
    ram_cap: usize,
    disk_cap: usize,
    reaper_interval: Duration,
) -> Result<(), String> {
    if let Some(parent) = paths.socket_path.parent() {
        ensure_private_dir(parent)?;
    }
    if let Some(parent) = paths.lock_path.parent() {
        ensure_private_dir(parent)?;
    }
    ensure_private_dir(&paths.spool_dir)?;

    // Acquire exclusive daemon lock BEFORE touching the socket so competing
    // daemons can never clobber a live daemon's socket!
    let Some(_daemon_lock) = acquire_flock_exclusive_nonblocking(&paths.lock_path)? else {
        if ping_at(&paths.socket_path).await.is_ok() {
            tracing::info!(
                "agent-daemon already running at {:?}; exiting duplicate instance",
                paths.socket_path
            );
            return Ok(());
        }
        return Err(format!(
            "agent-daemon lock {:?} is already held by another process",
            paths.lock_path
        ));
    };

    if paths.socket_path.exists() {
        let _ = std::fs::remove_file(&paths.socket_path);
    }

    let listener = UnixListener::bind(&paths.socket_path)
        .map_err(|e| format!("bind {:?} failed: {}", paths.socket_path, e))?;
    restrict_file_mode_0600(&paths.socket_path);

    let state = Arc::new(AgentDaemonState::with_caps(paths.clone(), ram_cap, disk_cap));
    // Crash-only boot recovery: reconcile any surviving or exited spool files.
    state.recover_spools_on_boot();

    tracing::info!("offdesk agent-daemon listening on {:?}", paths.socket_path);

    // Periodic reaper task (Ch 22 flock probe + 10m exited retention + 24h orphan cap).
    struct AbortOnDrop(tokio::task::JoinHandle<()>);
    impl Drop for AbortOnDrop {
        fn drop(&mut self) {
            self.0.abort();
        }
    }
    let state_for_reaper = Arc::clone(&state);
    let _reaper_guard = AbortOnDrop(tokio::spawn(async move {
        let mut tick = tokio::time::interval(reaper_interval);
        tick.tick().await;
        loop {
            tick.tick().await;
            state_for_reaper.reap_once();
        }
    }));

    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                let st = Arc::clone(&state);
                tokio::spawn(async move {
                    handle_client_connection(st, stream).await;
                });
            }
            Err(err) => {
                tracing::warn!("agent-daemon accept error: {err}");
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }
    }
}

#[cfg(not(unix))]
pub async fn run_agent_daemon_with_paths(_paths: AgentDaemonPaths) -> Result<(), String> {
    Err("agent-daemon is currently supported on Unix only".to_string())
}

/// Send one RPC request to `socket_path` and read its response.
#[cfg(unix)]
pub(crate) async fn rpc_at(
    socket_path: &Path,
    req: &AgentDaemonRequest,
) -> Result<AgentDaemonResponse, String> {
    let mut stream = UnixStream::connect(socket_path)
        .await
        .map_err(|e| format!("connect agent-daemon {:?} failed: {}", socket_path, e))?;
    write_json_frame_async(&mut stream, req)
        .await
        .map_err(|e| format!("agent-daemon rpc write failed: {}", e))?;
    read_json_frame_async(&mut stream)
        .await
        .map_err(|e| format!("agent-daemon rpc read failed: {}", e))
}

#[cfg(unix)]
pub async fn ping_at(socket_path: &Path) -> Result<u32, String> {
    match rpc_at(socket_path, &AgentDaemonRequest::Ping).await? {
        AgentDaemonResponse::Pong { pid } => Ok(pid),
        other => Err(format!("unexpected ping response: {:?}", other)),
    }
}

#[cfg(not(unix))]
pub async fn ping_at(_socket_path: &Path) -> Result<u32, String> {
    Err("agent-daemon is currently supported on Unix only".to_string())
}

/// Emergency kill switch (`offdesk-node agent-daemon --stop-all`, Ch 30).
///
/// Stops all sessions managed by the running `agent-daemon`. If the daemon
/// itself is offline, falls back to scanning `<spool_dir>/*.meta.json` and
/// killing any surviving flock-locked orphan process groups directly.
pub async fn stop_all_via_daemon() -> Result<usize, String> {
    stop_all_via_daemon_at(&AgentDaemonPaths::from_env()).await
}

pub async fn stop_all_via_daemon_at(paths: &AgentDaemonPaths) -> Result<usize, String> {
    #[cfg(unix)]
    {
        if let Ok(resp) = rpc_at(&paths.socket_path, &AgentDaemonRequest::StopAll).await {
            return match resp {
                AgentDaemonResponse::StoppedAll { count } => Ok(count),
                AgentDaemonResponse::Err { message } => Err(message),
                other => Err(format!("unexpected stop-all response: {:?}", other)),
            };
        }

        // Daemon unreachable: sweep spool dir directly for flock-locked orphans!
        let mut stopped = 0usize;
        if let Ok(entries) = std::fs::read_dir(&paths.spool_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                let Some(fname) = path.file_name().and_then(|s| s.to_str()) else {
                    continue;
                };
                let Some(session_id) = fname.strip_suffix(".meta.json") else {
                    continue;
                };
                let Ok(sp) = resolve_session_paths(&paths.spool_dir, session_id) else {
                    continue;
                };
                let Ok(raw) = std::fs::read(&sp.meta_path) else {
                    continue;
                };
                let Ok(meta) = serde_json::from_slice::<AgentRelayMeta>(&raw) else {
                    continue;
                };
                if probe_flock_held(&sp.lock_path).unwrap_or(false) {
                    let pid = meta.pid;
                    let pgid = meta.pgid;
                    let _ = tokio::task::spawn_blocking(move || {
                        graceful_kill_pgid(pid, pgid, 1_500);
                    })
                    .await;
                    stopped += 1;
                }
                let _ = std::fs::remove_file(&sp.meta_path);
                let _ = std::fs::remove_file(&sp.spool_path);
            }
        }
        Ok(stopped)
    }

    #[cfg(not(unix))]
    {
        let _ = paths;
        Ok(0)
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::agent_transport::{AgentDaemonClient, AgentSpawnSpec, AgentTransport};
    use serde_json::json;

    struct TempDaemonEnv {
        dir: PathBuf,
        paths: AgentDaemonPaths,
    }

    impl TempDaemonEnv {
        fn new(label: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "offdesk-agent-daemon-test-{}-{}",
                label,
                uuid::Uuid::new_v4()
            ));
            std::fs::create_dir_all(&dir).unwrap();
            let paths = AgentDaemonPaths {
                socket_path: dir.join("agent-daemon.sock"),
                lock_path: dir.join("agent-daemon.lock"),
                spool_dir: dir.join("spools"),
            };
            Self { dir, paths }
        }
    }

    impl Drop for TempDaemonEnv {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    async fn start_inproc_daemon(
        paths: &AgentDaemonPaths,
        ram_cap: usize,
        disk_cap: usize,
    ) -> tokio::task::JoinHandle<()> {
        let p = paths.clone();
        let handle = tokio::spawn(async move {
            let _ = run_agent_daemon_with_options(p, ram_cap, disk_cap, Duration::from_millis(200))
                .await;
        });
        for _ in 0..80 {
            if ping_at(&paths.socket_path).await.is_ok() {
                return handle;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("in-process test agent-daemon failed to start at {:?}", paths.socket_path);
    }

    /// Write a self-contained python3 fake structured agent script into `dir`.
    fn write_fake_agent_script(dir: &Path) -> PathBuf {
        let script = dir.join("fake_agent.py");
        let code = r#"
import json, os, sys, time

def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

sys.stderr.write("fake-agent-boot-stderr\n")
sys.stderr.flush()

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    method = msg.get("method")
    if method == "initialize":
        emit({"jsonrpc": "2.0", "id": msg["id"], "result": {"protocolVersion": 1, "agent": "fake"}})
    elif method == "session/new":
        emit({"jsonrpc": "2.0", "id": msg["id"], "result": {"sessionId": "acp-sess-123"}})
    elif method == "turn/stream_and_ask":
        # Emit lines before, during, and after a delay so client can detach/SIGKILL mid-turn.
        count = msg.get("params", {}).get("count", 10)
        delay_ms = msg.get("params", {}).get("delay_ms", 40)
        req_id = msg.get("params", {}).get("req_id", 77)
        for i in range(1, count + 1):
            emit({"jsonrpc": "2.0", "method": "session/update", "params": {"chunk": i}})
            if i == count // 2:
                emit({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "method": "session/request_permission",
                    "params": {"tool": "write_file", "path": "notes.md"}
                })
            time.sleep(delay_ms / 1000.0)
    elif method == "turn/flood_after_perm":
        # Emit permission request, then flood > 64 KiB of chunks to force spool rotation.
        req_id = msg.get("params", {}).get("req_id", 99)
        emit({
            "jsonrpc": "2.0",
            "id": req_id,
            "method": "session/request_permission",
            "params": {"tool": "bash", "cmd": "ls"}
        })
        blob = "X" * 1024
        for i in range(120):
            emit({"jsonrpc": "2.0", "method": "session/update", "params": {"idx": i, "pad": blob}})
        emit({"jsonrpc": "2.0", "method": "turn/flood_done"})
    elif method == "turn/exit_after_delay":
        delay_ms = msg.get("params", {}).get("delay_ms", 200)
        time.sleep(delay_ms / 1000.0)
        emit({"jsonrpc": "2.0", "method": "session/update", "params": {"final": "goodbye-detached"}})
        sys.stderr.write("fake-agent-clean-exit-stderr\n")
        sys.stderr.flush()
        sys.exit(0)
    elif "result" in msg:
        # Echo back received permission answers so test oracle can verify exact count!
        emit({"jsonrpc": "2.0", "method": "answer/observed", "params": {"id": msg["id"], "result": msg["result"]}})

if os.environ.get("OFFDESK_TEST_STAY_ALIVE_ON_EOF") == "1":
    time.sleep(30)
"#;
        std::fs::write(&script, code).unwrap();
        script
    }

    #[tokio::test]
    async fn competing_daemon_rejected_by_exclusive_flock() {
        let env = TempDaemonEnv::new("flock-compete");
        let daemon = start_inproc_daemon(&env.paths, SPOOL_RAM_CAP_BYTES, SPOOL_DISK_CAP_BYTES).await;

        // Second daemon attempting to bind same paths sees live flock+ping and exits Ok without
        // clobbering the live socket.
        let res = run_agent_daemon_with_paths(env.paths.clone()).await;
        assert!(res.is_ok(), "second daemon should exit cleanly: {:?}", res);
        assert!(ping_at(&env.paths.socket_path).await.is_ok());

        let _ = stop_all_via_daemon_at(&env.paths).await;
        daemon.abort();
    }

    #[tokio::test]
    async fn spool_rotation_preserves_pending_permission_and_enforces_single_use_answer() {
        let env = TempDaemonEnv::new("single-use-perm");
        let script = write_fake_agent_script(&env.dir);
        // Use small caps (8 KiB RAM, 32 KiB disk) so 120 KiB flood forces spool compaction!
        let daemon = start_inproc_daemon(&env.paths, 8 * 1024, 32 * 1024).await;
        let client = AgentDaemonClient::with_paths(env.paths.clone());

        let spec = AgentSpawnSpec {
            session_id: "sess-perm".to_string(),
            agent_kind: "acp".to_string(),
            cwd: env.dir.to_string_lossy().into_owned(),
            argv: vec!["python3".to_string(), script.to_string_lossy().into_owned()],
            env: vec![],
            auto_run: false,
            acp_session_id: None,
            current_model_id: Some("model-v1".to_string()),
            linked_terminal_id: None,
            last_hub_seq: 0,
        };

        let (handle, _snap, reattached) = client.spawn_or_attach(spec, 0).await.unwrap();
        assert!(!reattached);
        let mut transport = AgentTransport::Relayed(handle);

        // Initialize + session/new so daemon caches responses & max_client_rpc_id.
        transport
            .write_line(br#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#)
            .await
            .unwrap();
        let init_line = transport.next_line().await.unwrap().unwrap();
        assert!(init_line.contains("protocolVersion"));

        transport
            .write_line(br#"{"jsonrpc":"2.0","id":2,"method":"session/new","params":{}}"#)
            .await
            .unwrap();
        let sess_line = transport.next_line().await.unwrap().unwrap();
        assert!(sess_line.contains("acp-sess-123"));

        // Trigger permission request + 120 KiB flood, then detach immediately.
        transport
            .write_line(br#"{"jsonrpc":"2.0","id":3,"method":"turn/flood_after_perm","params":{"req_id":99}}"#)
            .await
            .unwrap();
        transport.detach().await.unwrap();

        // Wait for flood_done to land in spool while detached.
        let mut flood_done = false;
        for _ in 0..80 {
            let list = client.list_sessions().await.unwrap();
            if list
                .iter()
                .any(|s| s.meta.session_id == "sess-perm" && s.meta.last_spool_seq >= 123)
            {
                flood_done = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        assert!(flood_done, "flood should complete while detached");

        // Reattach: permission request 99 MUST still be in pending_requests even though
        // the disk spool compacted past it!
        let (handle2, snap2) = client.attach_existing("sess-perm", 0).await.unwrap();
        assert!(
            snap2.meta.initialize_response.as_deref().unwrap_or("").contains("protocolVersion"),
            "initialize_response should be cached"
        );
        assert_eq!(snap2.meta.acp_session_id.as_deref(), Some("acp-sess-123"));
        assert_eq!(snap2.meta.max_client_rpc_id, 3);
        assert_eq!(snap2.pending_requests.len(), 1, "pending permission must survive spool rotation");
        assert_eq!(snap2.pending_requests[0]["id"], json!(99));
        assert!(snap2.stderr_tail.contains("fake-agent-boot-stderr"));

        let mut transport2 = AgentTransport::Relayed(handle2);

        // Wrong incarnation answer MUST be rejected directly at daemon IPC!
        let bad_inc = rpc_at(
            &env.paths.socket_path,
            &AgentDaemonRequest::WriteStdin {
                session_id: "sess-perm".to_string(),
                incarnation_id: "wrong-incarnation".to_string(),
                line: r#"{"jsonrpc":"2.0","id":99,"result":{"outcome":"selected"}}"#.to_string(),
                answer_request_id: Some("99".to_string()),
            },
        )
        .await
        .unwrap();
        assert!(matches!(bad_inc, AgentDaemonResponse::Err { .. }));

        // First valid answer MUST succeed.
        transport2
            .write_answer_line(
                "99",
                br#"{"jsonrpc":"2.0","id":99,"result":{"outcome":"selected"}}"#,
            )
            .await
            .unwrap();

        // Duplicate answer MUST be rejected (Ch 23 single-use)!
        let dup = transport2
            .write_answer_line(
                "99",
                br#"{"jsonrpc":"2.0","id":99,"result":{"outcome":"selected"}}"#,
            )
            .await;
        assert!(dup.is_err(), "duplicate single-use answer must fail");

        // Unknown/stale answer MUST be rejected!
        let stale = transport2
            .write_answer_line(
                "9999",
                br#"{"jsonrpc":"2.0","id":9999,"result":{"outcome":"selected"}}"#,
            )
            .await;
        assert!(stale.is_err(), "stale unknown request_id must fail");

        // Verify fake agent observed the answer exactly once.
        let obs = tokio::time::timeout(Duration::from_secs(3), transport2.next_line())
            .await
            .expect("timed out waiting for answer/observed")
            .unwrap()
            .unwrap();
        assert!(obs.contains("answer/observed"));

        // Verify atomic durable meta file exists with 0600 mode and valid JSON.
        let meta_path = env.paths.spool_dir.join("sess-perm.meta.json");
        let meta_on_disk: AgentRelayMeta =
            serde_json::from_slice(&std::fs::read(&meta_path).unwrap()).unwrap();
        assert_eq!(meta_on_disk.session_id, "sess-perm");
        assert!(meta_on_disk.pending_requests.is_empty());
        assert!(meta_on_disk.answered_request_ids.iter().any(|id| id == "99"));

        transport2.kill().await.unwrap();
        daemon.abort();
    }

    #[tokio::test]
    async fn exit_while_detached_is_retained_and_delivered_on_reattach() {
        let env = TempDaemonEnv::new("exit-detached");
        let script = write_fake_agent_script(&env.dir);
        let daemon = start_inproc_daemon(&env.paths, SPOOL_RAM_CAP_BYTES, SPOOL_DISK_CAP_BYTES).await;
        let client = AgentDaemonClient::with_paths(env.paths.clone());

        let spec = AgentSpawnSpec {
            session_id: "sess-exit".to_string(),
            agent_kind: "acp".to_string(),
            cwd: env.dir.to_string_lossy().into_owned(),
            argv: vec!["python3".to_string(), script.to_string_lossy().into_owned()],
            env: vec![],
            auto_run: true,
            acp_session_id: None,
            current_model_id: None,
            linked_terminal_id: None,
            last_hub_seq: 5,
        };

        let (handle, _, _) = client.spawn_or_attach(spec, 0).await.unwrap();
        let mut transport = AgentTransport::Relayed(handle);
        transport
            .checkpoint(12, Some("acp-99"), Some("model-x"))
            .await
            .unwrap();
        transport
            .write_line(br#"{"jsonrpc":"2.0","id":1,"method":"turn/exit_after_delay","params":{"delay_ms":150}}"#)
            .await
            .unwrap();
        transport.detach().await.unwrap();

        // Wait until child exits while detached.
        let mut saw_exited = false;
        for _ in 0..80 {
            let list = client.list_sessions().await.unwrap();
            if let Some(s) = list.iter().find(|s| s.meta.session_id == "sess-exit") {
                if s.meta.exited.is_some() {
                    saw_exited = true;
                    break;
                }
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        assert!(saw_exited, "exited session must remain retained in daemon");

        // Fresh client reattaches: must receive final event, exit status, stderr tail, and checkpointed meta!
        let (handle2, snap2) = client.attach_existing("sess-exit", 0).await.unwrap();
        assert!(snap2.meta.exited.is_some());
        assert_eq!(snap2.meta.last_hub_seq, 12);
        assert_eq!(snap2.meta.acp_session_id.as_deref(), Some("acp-99"));
        assert_eq!(snap2.meta.current_model_id.as_deref(), Some("model-x"));
        assert!(
            snap2.replayed_lines.iter().any(|l| l.contains("goodbye-detached")),
            "missing final line in replay: {:?}",
            snap2.replayed_lines
        );
        assert!(snap2.stderr_tail.contains("fake-agent-clean-exit-stderr"));

        let mut t2 = AgentTransport::Relayed(handle2);
        let terminal = t2.next_line().await;
        assert!(matches!(terminal, Some(Err(_)) | None));

        daemon.abort();
    }

    #[tokio::test]
    async fn stop_all_terminates_all_managed_sessions() {
        let env = TempDaemonEnv::new("stop-all");
        let script = write_fake_agent_script(&env.dir);
        let daemon = start_inproc_daemon(&env.paths, SPOOL_RAM_CAP_BYTES, SPOOL_DISK_CAP_BYTES).await;
        let client = AgentDaemonClient::with_paths(env.paths.clone());

        let mut pids = Vec::new();
        for sid in ["stop-a", "stop-b"] {
            let spec = AgentSpawnSpec {
                session_id: sid.to_string(),
                agent_kind: "acp".to_string(),
                cwd: env.dir.to_string_lossy().into_owned(),
                argv: vec!["python3".to_string(), script.to_string_lossy().into_owned()],
                env: vec![],
                auto_run: true,
                acp_session_id: None,
                current_model_id: None,
                linked_terminal_id: None,
                last_hub_seq: 0,
            };
            let (mut h, snap, _) = client.spawn_or_attach(spec, 0).await.unwrap();
            pids.push(snap.meta.pid.unwrap());
            h.detach().await.unwrap();
        }

        let stopped = stop_all_via_daemon_at(&env.paths).await.unwrap();
        assert_eq!(stopped, 2);
        assert!(client.list_sessions().await.unwrap().is_empty());
        for pid in pids {
            assert!(!crate::daemon_common::is_pid_alive(pid), "pid {pid} should be dead");
        }
        daemon.abort();
    }

    /// Helper entrypoint invoked in a real separate OS child process for
    /// Ch 19 multi-process `SIGKILL` fault-injection tests.
    /// No-op unless `OFFDESK_TEST_SIGKILL_ROLE` is set.
    #[test]
    fn sigkill_test_subprocess_helper() {
        let Ok(role) = std::env::var("OFFDESK_TEST_SIGKILL_ROLE") else {
            return;
        };
        let rt = tokio::runtime::Runtime::new().unwrap();
        let paths = AgentDaemonPaths::from_env();

        match role.as_str() {
            "daemon" => {
                let _ = rt.block_on(run_agent_daemon_with_options(
                    paths,
                    SPOOL_RAM_CAP_BYTES,
                    SPOOL_DISK_CAP_BYTES,
                    Duration::from_millis(100),
                ));
            }
            "client_mid_turn" => {
                rt.block_on(async {
                    let client = AgentDaemonClient::with_paths(paths);
                    let script = std::env::var("OFFDESK_TEST_SCRIPT").unwrap();
                    let cwd = std::env::var("OFFDESK_TEST_CWD").unwrap();
                    let ready_file = std::env::var("OFFDESK_TEST_READY_FILE").unwrap();

                    let spec = AgentSpawnSpec {
                        session_id: "sigkill-sess".to_string(),
                        agent_kind: "acp".to_string(),
                        cwd,
                        argv: vec!["python3".to_string(), script],
                        env: vec![(
                            "OFFDESK_TEST_STAY_ALIVE_ON_EOF".to_string(),
                            "1".to_string(),
                        )],
                        auto_run: false,
                        acp_session_id: None,
                        current_model_id: None,
                        linked_terminal_id: None,
                        last_hub_seq: 0,
                    };
                    let (handle, _, _) = client.spawn_or_attach(spec, 0).await.unwrap();
                    let mut transport = AgentTransport::Relayed(handle);
                    // Start a 12-chunk turn with permission request #77 at chunk 6.
                    transport
                        .write_line(
                            br#"{"jsonrpc":"2.0","id":1,"method":"turn/stream_and_ask","params":{"count":12,"delay_ms":50,"req_id":77}}"#,
                        )
                        .await
                        .unwrap();

                    // Read first 2 chunks, signal parent that we're mid-turn, then park until SIGKILLed!
                    let mut seen = 0usize;
                    while let Some(Ok(line)) = transport.next_line().await {
                        if line.contains("\"chunk\"") {
                            seen += 1;
                            if seen == 2 {
                                std::fs::write(&ready_file, format!("{}", transport.last_spool_seq()))
                                    .unwrap();
                                // Park forever so parent delivers real SIGKILL without Drop running!
                                tokio::time::sleep(Duration::from_secs(60)).await;
                            }
                        }
                    }
                });
            }
            _ => {}
        }
    }

    #[tokio::test]
    async fn real_multiprocess_sigkill_client_and_daemon_recovery() {
        use std::os::unix::process::ExitStatusExt;

        let env = TempDaemonEnv::new("sigkill-mp");
        let script = write_fake_agent_script(&env.dir);
        let ready_file = env.dir.join("client_ready.txt");
        let exe = std::env::current_exe().unwrap();

        // 1. Spawn real OS process for `agent-daemon`.
        let mut daemon_child = std::process::Command::new(&exe)
            .args(["--exact", "agent_daemon::tests::sigkill_test_subprocess_helper", "--nocapture"])
            .env("OFFDESK_TEST_SIGKILL_ROLE", "daemon")
            .env("OFFDESK_AGENT_DAEMON_SOCK", &env.paths.socket_path)
            .env("OFFDESK_AGENT_DAEMON_LOCK", &env.paths.lock_path)
            .env("OFFDESK_AGENT_SPOOL_DIR", &env.paths.spool_dir)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn daemon subprocess");

        for _ in 0..100 {
            if ping_at(&env.paths.socket_path).await.is_ok() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        assert!(ping_at(&env.paths.socket_path).await.is_ok(), "daemon subprocess must respond");

        // 2. Spawn real OS process for client that starts a turn and gets SIGKILLed mid-turn!
        let mut client_child = std::process::Command::new(&exe)
            .args(["--exact", "agent_daemon::tests::sigkill_test_subprocess_helper", "--nocapture"])
            .env("OFFDESK_TEST_SIGKILL_ROLE", "client_mid_turn")
            .env("OFFDESK_AGENT_DAEMON_SOCK", &env.paths.socket_path)
            .env("OFFDESK_AGENT_DAEMON_LOCK", &env.paths.lock_path)
            .env("OFFDESK_AGENT_SPOOL_DIR", &env.paths.spool_dir)
            .env("OFFDESK_TEST_SCRIPT", &script)
            .env("OFFDESK_TEST_CWD", &env.dir)
            .env("OFFDESK_TEST_READY_FILE", &ready_file)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn client subprocess");

        // Wait until client has read 2 chunks mid-turn.
        for _ in 0..150 {
            if ready_file.exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        assert!(ready_file.exists(), "client subprocess never reached mid-turn");
        let last_seen_seq: u64 = std::fs::read_to_string(&ready_file)
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        assert_eq!(last_seen_seq, 2);

        // 3. Deliver REAL OS SIGKILL to client process (no Drop / cleanup handlers run!).
        let client_pid = client_child.id();
        unsafe {
            libc::kill(client_pid as libc::pid_t, libc::SIGKILL);
        }
        let client_status = client_child.wait().unwrap();
        assert_eq!(
            client_status.signal(),
            Some(libc::SIGKILL),
            "OS wait status must confirm real SIGKILL on client"
        );

        // 4. Fresh client attaches after `last_seen_seq`: MUST receive chunks 3..=12 with ZERO
        // lost lines AND preserve unanswered permission request #77!
        let fresh_client = AgentDaemonClient::with_paths(env.paths.clone());
        let (handle, snap) = fresh_client
            .attach_existing("sigkill-sess", last_seen_seq)
            .await
            .unwrap();
        let agent_pid = snap.meta.pid.unwrap();
        let mut transport = AgentTransport::Relayed(handle);

        let mut chunks_seen: Vec<u64> = Vec::new();
        let mut saw_perm_77 = snap
            .pending_requests
            .iter()
            .any(|r| r.get("id") == Some(&json!(77)));

        for line in &snap.replayed_lines {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                if let Some(c) = v.pointer("/params/chunk").and_then(Value::as_u64) {
                    chunks_seen.push(c);
                }
                if v.get("id") == Some(&json!(77)) {
                    saw_perm_77 = true;
                }
            }
        }

        while chunks_seen.len() < 10 {
            match tokio::time::timeout(Duration::from_secs(5), transport.next_line()).await {
                Ok(Some(Ok(line))) => {
                    if let Ok(v) = serde_json::from_str::<Value>(line.as_str()) {
                        if let Some(c) = v.pointer("/params/chunk").and_then(Value::as_u64) {
                            chunks_seen.push(c);
                        }
                        if v.get("id") == Some(&json!(77)) {
                            saw_perm_77 = true;
                        }
                    }
                }
                other => panic!("unexpected stream end before chunk 12: {:?} (got {:?})", other, chunks_seen),
            }
        }

        assert_eq!(
            chunks_seen,
            vec![3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
            "zero lines may be lost or duplicated across client SIGKILL"
        );
        assert!(saw_perm_77, "pending permission #77 must be preserved across client SIGKILL");

        // Answer permission #77 once, verify duplicate is rejected.
        transport
            .write_answer_line(
                "77",
                br#"{"jsonrpc":"2.0","id":77,"result":{"outcome":"selected"}}"#,
            )
            .await
            .unwrap();
        assert!(
            transport
                .write_answer_line(
                    "77",
                    br#"{"jsonrpc":"2.0","id":77,"result":{"outcome":"selected"}}"#,
                )
                .await
                .is_err(),
            "duplicate answer after reattach must be rejected"
        );
        transport.detach().await.unwrap();

        // 5. Now SIGKILL the `agent-daemon` OS process itself while the child agent is STILL alive,
        // then verify Ch 22 inherited per-session `flock` proves the child is alive to a fresh
        // restarted daemon — and `StopAll` kills the orphan cleanly!
        let daemon_pid = daemon_child.id();
        unsafe {
            libc::kill(daemon_pid as libc::pid_t, libc::SIGKILL);
        }
        let daemon_status = daemon_child.wait().unwrap();
        assert_eq!(daemon_status.signal(), Some(libc::SIGKILL));

        // Child process still holds inherited per-session flock!
        let sess_lock = env.paths.spool_dir.join("sigkill-sess.lock");
        assert!(
            probe_flock_held(&sess_lock).unwrap(),
            "child must still hold inherited flock after daemon SIGKILL"
        );

        // Start a brand-new daemon process: crash-only boot recovery MUST detect the alive child
        // via flock (NOT mark it dead) and `StopAll` must clean it up!
        let mut daemon2 = std::process::Command::new(&exe)
            .args(["--exact", "agent_daemon::tests::sigkill_test_subprocess_helper", "--nocapture"])
            .env("OFFDESK_TEST_SIGKILL_ROLE", "daemon")
            .env("OFFDESK_AGENT_DAEMON_SOCK", &env.paths.socket_path)
            .env("OFFDESK_AGENT_DAEMON_LOCK", &env.paths.lock_path)
            .env("OFFDESK_AGENT_SPOOL_DIR", &env.paths.spool_dir)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn restarted daemon");

        for _ in 0..100 {
            if ping_at(&env.paths.socket_path).await.is_ok() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        let recovered = fresh_client.list_sessions().await.unwrap();
        let rec = recovered
            .iter()
            .find(|s| s.meta.session_id == "sigkill-sess")
            .expect("restarted daemon must recover session from disk");
        assert!(
            rec.alive,
            "restarted daemon must see flock-locked orphan as alive"
        );

        let stopped = fresh_client.stop_all().await.unwrap();
        assert_eq!(stopped, 1);
        assert!(
            !crate::daemon_common::is_pid_alive(agent_pid),
            "StopAll must terminate orphan agent process group"
        );
        assert!(
            !probe_flock_held(&sess_lock).unwrap(),
            "per-session flock must be released after StopAll"
        );

        let _ = daemon2.kill();
        let _ = daemon2.wait();
    }

    #[tokio::test]
    async fn checkpoint_acked_spool_seq_does_not_skip_unread_burst_lines() {
        let env = TempDaemonEnv::new("ckpt-burst");
        let script = write_fake_agent_script(&env.dir);
        let daemon = start_inproc_daemon(&env.paths, SPOOL_RAM_CAP_BYTES, SPOOL_DISK_CAP_BYTES).await;
        let client = AgentDaemonClient::with_paths(env.paths.clone());

        let spec = AgentSpawnSpec {
            session_id: "sess-burst".to_string(),
            agent_kind: "acp".to_string(),
            cwd: env.dir.to_string_lossy().into_owned(),
            argv: vec!["python3".to_string(), script.to_string_lossy().into_owned()],
            env: vec![],
            auto_run: true,
            acp_session_id: None,
            current_model_id: None,
            linked_terminal_id: None,
            last_hub_seq: 0,
        };

        let (handle, _, _) = client.spawn_or_attach(spec, 0).await.unwrap();
        let mut transport = AgentTransport::Relayed(handle);
        // Emit 3 lines rapidly with 0ms delay so all 3 land in spool & channel immediately.
        transport
            .write_line(
                br#"{"jsonrpc":"2.0","id":1,"method":"turn/stream_and_ask","params":{"count":3,"delay_ms":0,"req_id":55}}"#,
            )
            .await
            .unwrap();

        // Give fake agent time to emit all 4 lines (chunks 1,2,3 + perm 55) into daemon spool.
        for _ in 0..80 {
            let list = client.list_sessions().await.unwrap();
            if list
                .iter()
                .any(|s| s.meta.session_id == "sess-burst" && s.meta.last_spool_seq >= 4)
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }

        // Driver consumes ONLY line 1, checkpoints, and detaches!
        let first = transport.next_line().await.unwrap().unwrap();
        assert!(first.contains("\"chunk\": 1") || first.contains("\"chunk\":1"));
        assert_eq!(transport.last_spool_seq(), 1);
        transport.checkpoint(10, Some("acp-b"), None).await.unwrap();
        transport.detach().await.unwrap();

        // Daemon meta MUST record acked_spool_seq == 1 (NOT 4!), so reattaching
        // from acked_spool_seq replays lines 2, 3, and 4 with zero skipped lines!
        let list = client.list_sessions().await.unwrap();
        let summary = list
            .iter()
            .find(|s| s.meta.session_id == "sess-burst")
            .unwrap();
        assert_eq!(summary.meta.acked_spool_seq, 1);

        let (mut handle2, snap2) = client
            .attach_existing("sess-burst", summary.meta.acked_spool_seq)
            .await
            .unwrap();
        assert_eq!(
            snap2.replayed_lines.len(),
            3,
            "must replay unread lines 2, 3, 4: {:?}",
            snap2.replayed_lines
        );
        assert!(snap2.replayed_lines.iter().any(|l| l.contains("\"chunk\": 2") || l.contains("\"chunk\":2")));
        assert!(snap2.replayed_lines.iter().any(|l| l.contains("\"chunk\": 3") || l.contains("\"chunk\":3")));

        handle2.kill().await.unwrap();
        daemon.abort();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn leaked_grandchild_flock_fd_does_not_block_respawn() {
        let env = TempDaemonEnv::new("leak-lock");
        let daemon =
            start_inproc_daemon(&env.paths, SPOOL_RAM_CAP_BYTES, SPOOL_DISK_CAP_BYTES).await;
        let client = AgentDaemonClient::with_paths(env.paths.clone());

        // Fake agent that spawns a detached background grandchild (inheriting open fds,
        // just like a background dev server / workerd) and then exits cleanly.
        let grandchild_pid_file = env.dir.join("grandchild.pid");
        let script = env.dir.join("leak_agent.py");
        let code = format!(
            r#"
import json, subprocess, sys, time
pid_file = {pid_file:?}
child = subprocess.Popen(
    [sys.executable, "-c", "import time; time.sleep(60)"],
    stdin=subprocess.DEVNULL,
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
    start_new_session=True,
    close_fds=False,
)
with open(pid_file, "w") as f:
    f.write(str(child.pid))
sys.stdout.write(json.dumps({{"jsonrpc": "2.0", "method": "ready", "params": {{"grandchild": child.pid}}}}) + "\n")
sys.stdout.flush()
sys.exit(0)
"#,
            pid_file = grandchild_pid_file.to_string_lossy()
        );
        std::fs::write(&script, code).unwrap();

        let make_spec = |argv: Vec<String>| AgentSpawnSpec {
            session_id: "sess-leak".to_string(),
            agent_kind: "acp".to_string(),
            cwd: env.dir.to_string_lossy().into_owned(),
            argv,
            env: vec![],
            auto_run: false,
            acp_session_id: None,
            current_model_id: None,
            linked_terminal_id: None,
            last_hub_seq: 0,
        };

        // 1. Spawn the leaking agent; wait for it to exit while its detached grandchild stays alive.
        let (handle1, _snap1, _) = client
            .spawn_or_attach(
                make_spec(vec![
                    "python3".to_string(),
                    script.to_string_lossy().into_owned(),
                ]),
                0,
            )
            .await
            .unwrap();
        let mut t1 = AgentTransport::Relayed(handle1);
        let ready = t1.next_line().await.unwrap().unwrap();
        assert!(ready.contains("grandchild"));
        // Drain until EOF (agent exited cleanly).
        while let Some(Ok(_)) = t1.next_line().await {}

        // Confirm the detached grandchild is still alive AND still holds the original lock inode!
        let gc_pid: u32 = std::fs::read_to_string(&grandchild_pid_file)
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        assert!(is_pid_alive(gc_pid), "grandchild {gc_pid} should still be alive");
        let lock_path = env.paths.spool_dir.join("sess-leak.lock");
        assert!(
            probe_flock_held(&lock_path).unwrap(),
            "grandchild must still hold the leaked flock on old inode"
        );

        // Wait until daemon records the agent as exited.
        for _ in 0..80 {
            let list = client.list_sessions().await.unwrap();
            let exited = list
                .iter()
                .find(|s| s.meta.session_id == "sess-leak")
                .is_none_or(|s| s.meta.exited.is_some());
            if exited {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }

        // 2. Respawning the SAME session_id MUST succeed by rotating the poisoned lock inode
        //    even though the detached grandchild is still alive!
        let fake_agent = write_fake_agent_script(&env.dir);
        let (mut handle2, _snap2, reattached) = client
            .spawn_or_attach(
                make_spec(vec![
                    "python3".to_string(),
                    fake_agent.to_string_lossy().into_owned(),
                ]),
                0,
            )
            .await
            .expect("respawn must rotate stale lock inode instead of failing");
        assert!(!reattached);
        assert!(is_pid_alive(gc_pid), "unrelated background grandchild was not killed");

        handle2.kill().await.unwrap();
        send_sig_pid(gc_pid, true);
        daemon.abort();
    }
}
