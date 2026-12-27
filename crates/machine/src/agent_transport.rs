//! Driver-facing structured agent transport (`Direct` vs `Relayed` via `agent-daemon`).
//!
//! Structured agent drivers (`acp.rs`, `claude_stream_json.rs`,
//! `codex_app_server.rs`) use `AgentTransport` instead of owning a raw child
//! process directly:
//! - When `agent_daemon_enabled()` is `true` (default on Unix unless
//!   `OFFDESK_AGENT_DAEMON=0|false`), `AgentDaemonClient` spawns or attaches to
//!   a persistent session inside `offdesk-node agent-daemon`. Calling `detach()`
//!   on node shutdown disconnects IPC while keeping the child process running.
//! - When `agent_daemon_enabled()` is `false` (Windows, explicit kill switch,
//!   or unit tests), `AgentTransport::Direct` runs the child process in-process
//!   with identical bounded NDJSON reading, rolling stderr tail, process-group
//!   isolation, and single-use answer tracking.

use std::collections::HashSet;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::mpsc;

#[allow(unused_imports)]
pub use crate::agent_daemon::{
    AgentDaemonPaths, AgentRelayMeta, AgentSessionSummary, ReattachSnapshot, SessionSignal,
};
use crate::agent_daemon::{AgentDaemonRequest, AgentDaemonResponse, AttachStreamEvent};
use crate::agent_io::{
    configure_process_group, kill_process_group, read_bounded_ndjson_line, send_sigint_group,
    BoundedLine, StderrRingBuffer, MAX_NDJSON_LINE_BYTES,
};
#[cfg(unix)]
use crate::daemon_common::{read_json_frame_async, spawn_detached_command, write_json_frame_async};
#[cfg(unix)]
use tokio::net::UnixStream;

const MAX_STDERR_LINE_BYTES: usize = 256 * 1024;
const TRANSPORT_LINE_CHANNEL_CAP: usize = 512;

/// Returns `true` when persistent `agent-daemon` relaying should be used.
///
/// Defaults to `true` on Unix; returns `false` on non-Unix or when
/// `OFFDESK_AGENT_DAEMON` is set to `0` or `false` (case-insensitive).
pub fn agent_daemon_enabled() -> bool {
    #[cfg(not(unix))]
    {
        false
    }
    #[cfg(unix)]
    {
        match std::env::var("OFFDESK_AGENT_DAEMON") {
            Ok(val) => {
                let norm = val.trim().to_ascii_lowercase();
                !(norm == "0" || norm == "false" || norm == "off" || norm == "no")
            }
            Err(_) => true,
        }
    }
}

/// Parameters for spawning (or reattaching) a structured agent inside `agent-daemon`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentSpawnSpec {
    pub session_id: String,
    pub agent_kind: String,
    pub cwd: String,
    pub argv: Vec<String>,
    pub env: Vec<(String, String)>,
    pub auto_run: bool,
    pub acp_session_id: Option<String>,
    pub current_model_id: Option<String>,
    pub linked_terminal_id: Option<String>,
    pub last_hub_seq: u64,
}

/// Client for managing persistent structured-agent sessions via `agent-daemon`.
#[derive(Debug, Clone)]
pub struct AgentDaemonClient {
    paths: AgentDaemonPaths,
}

impl Default for AgentDaemonClient {
    fn default() -> Self {
        Self::new()
    }
}

impl AgentDaemonClient {
    pub fn new() -> Self {
        Self {
            paths: AgentDaemonPaths::from_env(),
        }
    }

    #[allow(dead_code)]
    pub fn with_paths(paths: AgentDaemonPaths) -> Self {
        Self { paths }
    }

    #[allow(dead_code)]
    pub fn paths(&self) -> &AgentDaemonPaths {
        &self.paths
    }

    pub async fn ping(&self) -> Result<u32, String> {
        crate::agent_daemon::ping_at(&self.paths.socket_path).await
    }

    /// Ensure `offdesk-node agent-daemon` is running on `self.paths`, spawning a
    /// detached background daemon process if needed.
    pub async fn ensure_running(&self) -> Result<(), String> {
        #[cfg(not(unix))]
        {
            return Err("agent-daemon is only supported on Unix".to_string());
        }

        #[cfg(unix)]
        {
            if self.ping().await.is_ok() {
                return Ok(());
            }

            let exe =
                std::env::current_exe().map_err(|e| format!("current_exe failed: {}", e))?;
            let mut cmd = std::process::Command::new(exe);
            cmd.arg("agent-daemon")
                .env("OFFDESK_AGENT_DAEMON_SOCK", &self.paths.socket_path)
                .env("OFFDESK_AGENT_DAEMON_LOCK", &self.paths.lock_path)
                .env("OFFDESK_AGENT_SPOOL_DIR", &self.paths.spool_dir)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());

            let _ = spawn_detached_command(&mut cmd)?;

            for _ in 0..100 {
                tokio::time::sleep(Duration::from_millis(50)).await;
                if self.ping().await.is_ok() {
                    return Ok(());
                }
            }
            Err(format!(
                "agent-daemon did not become ready at {:?}",
                self.paths.socket_path
            ))
        }
    }

    /// List all live and recently-exited sessions currently held by `agent-daemon`.
    pub async fn list_sessions(&self) -> Result<Vec<AgentSessionSummary>, String> {
        #[cfg(not(unix))]
        {
            return Ok(Vec::new());
        }

        #[cfg(unix)]
        {
            match crate::agent_daemon::rpc_at(
                &self.paths.socket_path,
                &AgentDaemonRequest::ListSessions,
            )
            .await?
            {
                AgentDaemonResponse::Sessions { sessions } => Ok(sessions),
                AgentDaemonResponse::Err { message } => Err(message),
                other => Err(format!("unexpected list_sessions response: {:?}", other)),
            }
        }
    }

    /// Crash-only startup helper: lists sessions from a running `agent-daemon`,
    /// or boots `agent-daemon` first if unrecovered `*.meta.json` files exist in
    /// `spool_dir`, or returns `Ok(vec![])` on a clean cold start.
    pub async fn list_sessions_for_recovery(&self) -> Result<Vec<AgentSessionSummary>, String> {
        #[cfg(not(unix))]
        {
            return Ok(Vec::new());
        }

        #[cfg(unix)]
        {
            if self.ping().await.is_ok() {
                return self.list_sessions().await;
            }
            let has_spools = std::fs::read_dir(&self.paths.spool_dir)
                .ok()
                .map(|entries| {
                    entries.flatten().any(|e| {
                        e.file_name()
                            .to_str()
                            .is_some_and(|n| n.ends_with(".meta.json"))
                    })
                })
                .unwrap_or(false);
            if !has_spools {
                return Ok(Vec::new());
            }
            self.ensure_running().await?;
            self.list_sessions().await
        }
    }

    /// Spawn a new managed session (or attach to the already-live session with
    /// the same `session_id`), returning `(handle, snapshot, reattached)`.
    pub async fn spawn_or_attach(
        &self,
        spec: AgentSpawnSpec,
        after_spool_seq: u64,
    ) -> Result<(RelayedAgentHandle, ReattachSnapshot, bool), String> {
        #[cfg(not(unix))]
        {
            let _ = (spec, after_spool_seq);
            return Err("agent-daemon is only supported on Unix".to_string());
        }

        #[cfg(unix)]
        {
            self.ensure_running().await?;
            let session_id = spec.session_id.clone();
            let resp = crate::agent_daemon::rpc_at(
                &self.paths.socket_path,
                &AgentDaemonRequest::SpawnSession {
                    session_id: spec.session_id,
                    agent_kind: spec.agent_kind,
                    cwd: spec.cwd,
                    argv: spec.argv,
                    env: spec.env,
                    auto_run: spec.auto_run,
                    acp_session_id: spec.acp_session_id,
                    current_model_id: spec.current_model_id,
                    linked_terminal_id: spec.linked_terminal_id,
                    last_hub_seq: spec.last_hub_seq,
                    reuse_existing: true,
                },
            )
            .await?;

            let reattached = match resp {
                AgentDaemonResponse::Spawned { reattached, .. } => reattached,
                AgentDaemonResponse::Err { message } => return Err(message),
                other => return Err(format!("unexpected spawn response: {:?}", other)),
            };

            let (handle, snapshot) = self.attach_existing(&session_id, after_spool_seq).await?;
            Ok((handle, snapshot, reattached))
        }
    }

    /// Attach to an existing live or recently-exited session inside `agent-daemon`.
    pub async fn attach_existing(
        &self,
        session_id: &str,
        after_spool_seq: u64,
    ) -> Result<(RelayedAgentHandle, ReattachSnapshot), String> {
        #[cfg(not(unix))]
        {
            let _ = (session_id, after_spool_seq);
            return Err("agent-daemon is only supported on Unix".to_string());
        }

        #[cfg(unix)]
        {
            let mut stream = UnixStream::connect(&self.paths.socket_path)
                .await
                .map_err(|e| {
                    format!(
                        "connect agent-daemon {:?} failed: {}",
                        self.paths.socket_path, e
                    )
                })?;

            write_json_frame_async(
                &mut stream,
                &AgentDaemonRequest::AttachSession {
                    session_id: session_id.to_string(),
                    after_spool_seq,
                },
            )
            .await
            .map_err(|e| format!("attach handshake write failed: {}", e))?;

            let snapshot = match read_json_frame_async::<_, AgentDaemonResponse>(&mut stream)
                .await
                .map_err(|e| format!("attach handshake read failed: {}", e))?
            {
                AgentDaemonResponse::Attached { snapshot } => snapshot,
                AgentDaemonResponse::Err { message } => return Err(message),
                other => return Err(format!("unexpected attach response: {:?}", other)),
            };

            let incarnation_id = snapshot.meta.incarnation_id.clone();
            let pid = snapshot.meta.pid;
            let last_spool_seq = Arc::new(AtomicU64::new(snapshot.meta.last_spool_seq));
            let stderr_tail = Arc::new(Mutex::new(snapshot.stderr_tail.clone()));
            let (line_tx, line_rx) =
                mpsc::channel::<Result<(u64, String), String>>(TRANSPORT_LINE_CHANNEL_CAP);

            let stderr_task = Arc::clone(&stderr_tail);
            let reader_task = tokio::spawn(async move {
                loop {
                    match read_json_frame_async::<_, AttachStreamEvent>(&mut stream).await {
                        Ok(AttachStreamEvent::Line { spool_seq, line }) => {
                            if line_tx.send(Ok((spool_seq, line))).await.is_err() {
                                break;
                            }
                        }
                        Ok(AttachStreamEvent::Exited {
                            reason,
                            stderr_tail: tail,
                        }) => {
                            if let Ok(mut guard) = stderr_task.lock() {
                                if !tail.is_empty() {
                                    *guard = tail;
                                }
                            }
                            let _ = line_tx.send(Err(reason)).await;
                            break;
                        }
                        Ok(AttachStreamEvent::Detached) => {
                            break;
                        }
                        Err(_) => {
                            break;
                        }
                    }
                }
            });

            let handle = RelayedAgentHandle {
                paths: self.paths.clone(),
                session_id: session_id.to_string(),
                incarnation_id,
                pid,
                line_rx,
                stderr_tail,
                last_spool_seq,
                reader_task: Some(reader_task),
                detached_or_killed: false,
            };

            Ok((handle, snapshot))
        }
    }

    /// Explicitly kill a managed session inside `agent-daemon`.
    #[allow(dead_code)]
    pub async fn kill_session(&self, session_id: &str) -> Result<(), String> {
        #[cfg(not(unix))]
        {
            let _ = session_id;
            return Ok(());
        }

        #[cfg(unix)]
        {
            match crate::agent_daemon::rpc_at(
                &self.paths.socket_path,
                &AgentDaemonRequest::KillSession {
                    session_id: session_id.to_string(),
                },
            )
            .await?
            {
                AgentDaemonResponse::Ok => Ok(()),
                AgentDaemonResponse::Err { message } => Err(message),
                other => Err(format!("unexpected kill_session response: {:?}", other)),
            }
        }
    }

    /// Emergency kill switch stopping all managed sessions (and flock-locked orphans).
    #[allow(dead_code)]
    pub async fn stop_all(&self) -> Result<usize, String> {
        crate::agent_daemon::stop_all_via_daemon_at(&self.paths).await
    }
}

// ── Direct in-process handle ─────────────────────────────────────────────

/// In-process child handle used when `agent_daemon_enabled()` is `false`
/// (e.g., Windows, `OFFDESK_AGENT_DAEMON=0`, or unit tests without daemon).
pub struct DirectAgentHandle {
    child: Child,
    stdin: Option<ChildStdin>,
    line_rx: mpsc::Receiver<Result<String, String>>,
    stderr_ring: StderrRingBuffer,
    stdout_task: Option<tokio::task::JoinHandle<()>>,
    stderr_task: Option<tokio::task::JoinHandle<()>>,
    answered_request_ids: HashSet<String>,
}

impl DirectAgentHandle {
    /// Wrap an already-spawned `tokio::process::Child` (which must have piped
    /// `stdin`, `stdout`, and `stderr`).
    pub fn from_child(mut child: Child) -> Result<Self, String> {
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "direct child missing piped stdin".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "direct child missing piped stdout".to_string())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "direct child missing piped stderr".to_string())?;

        let stderr_ring = StderrRingBuffer::default();
        let stderr_ring_task = stderr_ring.clone();
        let stderr_task = tokio::spawn(async move {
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

        let (line_tx, line_rx) =
            mpsc::channel::<Result<String, String>>(TRANSPORT_LINE_CHANNEL_CAP);
        let stdout_task = tokio::spawn(async move {
            let mut reader = BufReader::new(stdout);
            loop {
                match read_bounded_ndjson_line(&mut reader, MAX_NDJSON_LINE_BYTES).await {
                    Ok(BoundedLine::Line(line)) => {
                        if line_tx.send(Ok(line)).await.is_err() {
                            break;
                        }
                    }
                    Ok(BoundedLine::Oversized { dropped_bytes }) => {
                        tracing::warn!(
                            "dropped oversized direct stdout NDJSON line ({dropped_bytes} bytes)"
                        );
                    }
                    Ok(BoundedLine::Eof) => break,
                    Err(err) => {
                        let _ = line_tx.send(Err(format!("stdout read error: {err}"))).await;
                        break;
                    }
                }
            }
        });

        Ok(Self {
            child,
            stdin: Some(stdin),
            line_rx,
            stderr_ring,
            stdout_task: Some(stdout_task),
            stderr_task: Some(stderr_task),
            answered_request_ids: HashSet::new(),
        })
    }

    #[allow(dead_code)]
    pub fn spawn(argv: &[String], cwd: &str, env: &[(String, String)]) -> Result<Self, String> {
        if argv.is_empty() {
            return Err("argv must not be empty".to_string());
        }
        let mut cmd = Command::new(&argv[0]);
        if argv.len() > 1 {
            cmd.args(&argv[1..]);
        }
        cmd.current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        for (k, v) in env {
            cmd.env(k, v);
        }
        configure_process_group(&mut cmd);
        let child = cmd
            .spawn()
            .map_err(|e| format!("spawn '{}' failed: {}", argv[0], e))?;
        Self::from_child(child)
    }

    #[allow(dead_code)]
    pub fn pid(&self) -> Option<u32> {
        self.child.id()
    }

    pub async fn write_line(&mut self, line: &[u8]) -> Result<(), String> {
        let stdin = self
            .stdin
            .as_mut()
            .ok_or_else(|| "direct child stdin closed".to_string())?;
        stdin
            .write_all(line)
            .await
            .map_err(|e| format!("stdin write failed: {}", e))?;
        if !line.ends_with(b"\n") {
            stdin
                .write_all(b"\n")
                .await
                .map_err(|e| format!("stdin newline write failed: {}", e))?;
        }
        stdin
            .flush()
            .await
            .map_err(|e| format!("stdin flush failed: {}", e))
    }

    pub async fn write_answer_line(
        &mut self,
        request_id: &str,
        line: &[u8],
    ) -> Result<(), String> {
        if !self.answered_request_ids.insert(request_id.to_string()) {
            return Err(format!(
                "duplicate answer rejected: request '{}' already answered",
                request_id
            ));
        }
        self.write_line(line).await
    }

    pub async fn next_line(&mut self) -> Option<Result<String, String>> {
        self.line_rx.recv().await
    }

    pub fn stderr_snapshot(&self) -> String {
        self.stderr_ring.snapshot()
    }

    pub fn send_sigint(&self) {
        send_sigint_group(&self.child);
    }

    pub fn close_stdin(&mut self) {
        self.stdin = None;
    }

    pub async fn kill(&mut self) -> Result<(), String> {
        self.stdin = None;
        kill_process_group(&mut self.child).await;
        if let Some(t) = self.stdout_task.take() {
            t.abort();
        }
        if let Some(t) = self.stderr_task.take() {
            t.abort();
        }
        Ok(())
    }

    pub async fn detach(&mut self) -> Result<(), String> {
        // Direct handles have no daemon to hold the child; close stdin and drop tasks.
        self.stdin = None;
        if let Some(t) = self.stdout_task.take() {
            t.abort();
        }
        if let Some(t) = self.stderr_task.take() {
            t.abort();
        }
        Ok(())
    }
}

// ── Relayed `agent-daemon` handle ────────────────────────────────────────

/// Attached client handle to a persistent session running inside `agent-daemon`.
pub struct RelayedAgentHandle {
    paths: AgentDaemonPaths,
    session_id: String,
    incarnation_id: String,
    #[allow(dead_code)]
    pid: Option<u32>,
    line_rx: mpsc::Receiver<Result<(u64, String), String>>,
    stderr_tail: Arc<Mutex<String>>,
    last_spool_seq: Arc<AtomicU64>,
    reader_task: Option<tokio::task::JoinHandle<()>>,
    detached_or_killed: bool,
}

impl RelayedAgentHandle {
    #[allow(dead_code)]
    pub fn session_id(&self) -> &str {
        &self.session_id
    }

    #[allow(dead_code)]
    pub fn incarnation_id(&self) -> &str {
        &self.incarnation_id
    }

    #[allow(dead_code)]
    pub fn pid(&self) -> Option<u32> {
        self.pid
    }

    pub fn last_spool_seq(&self) -> u64 {
        self.last_spool_seq.load(Ordering::Relaxed)
    }

    pub async fn write_line(&mut self, line: &[u8]) -> Result<(), String> {
        self.write_stdin_inner(line, None).await
    }

    /// Answer a server-initiated permission/question request.
    ///
    /// Enforces single-use incarnation-bound approval semantics inside
    /// `agent-daemon`: duplicate, stale, or wrong-incarnation answers are
    /// rejected before reaching child stdin.
    pub async fn write_answer_line(
        &mut self,
        request_id: &str,
        line: &[u8],
    ) -> Result<(), String> {
        self.write_stdin_inner(line, Some(request_id.to_string()))
            .await
    }

    async fn write_stdin_inner(
        &mut self,
        line: &[u8],
        answer_request_id: Option<String>,
    ) -> Result<(), String> {
        #[cfg(not(unix))]
        {
            let _ = (line, answer_request_id);
            return Err("agent-daemon is only supported on Unix".to_string());
        }

        #[cfg(unix)]
        {
            let text = std::str::from_utf8(line)
                .map_err(|e| format!("stdin line is not valid UTF-8: {}", e))?
                .to_string();
            match crate::agent_daemon::rpc_at(
                &self.paths.socket_path,
                &AgentDaemonRequest::WriteStdin {
                    session_id: self.session_id.clone(),
                    incarnation_id: self.incarnation_id.clone(),
                    line: text,
                    answer_request_id,
                },
            )
            .await?
            {
                AgentDaemonResponse::Ok => Ok(()),
                AgentDaemonResponse::Err { message } => Err(message),
                other => Err(format!("unexpected write_stdin response: {:?}", other)),
            }
        }
    }

    pub async fn next_line(&mut self) -> Option<Result<String, String>> {
        match self.line_rx.recv().await {
            Some(Ok((spool_seq, line))) => {
                self.last_spool_seq.fetch_max(spool_seq, Ordering::Relaxed);
                Some(Ok(line))
            }
            Some(Err(err)) => Some(Err(err)),
            None => None,
        }
    }

    pub fn stderr_snapshot(&self) -> String {
        self.stderr_tail
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    /// Persist checkpoint metadata (`last_hub_seq`, `acp_session_id`,
    /// `current_model_id`) back to `agent-daemon`.
    pub async fn checkpoint(
        &self,
        last_hub_seq: u64,
        acp_session_id: Option<&str>,
        current_model_id: Option<&str>,
    ) -> Result<(), String> {
        #[cfg(not(unix))]
        {
            let _ = (last_hub_seq, acp_session_id, current_model_id);
            return Ok(());
        }

        #[cfg(unix)]
        {
            let acked = self.last_spool_seq();
            match crate::agent_daemon::rpc_at(
                &self.paths.socket_path,
                &AgentDaemonRequest::AckCheckpoint {
                    session_id: self.session_id.clone(),
                    last_hub_seq,
                    acp_session_id: acp_session_id.map(str::to_string),
                    current_model_id: current_model_id.map(str::to_string),
                    acked_spool_seq: Some(acked),
                },
            )
            .await?
            {
                AgentDaemonResponse::Ok => Ok(()),
                AgentDaemonResponse::Err { message } => Err(message),
                other => Err(format!("unexpected checkpoint response: {:?}", other)),
            }
        }
    }

    pub async fn send_sigint(&self) -> Result<(), String> {
        #[cfg(not(unix))]
        {
            return Ok(());
        }

        #[cfg(unix)]
        {
            match crate::agent_daemon::rpc_at(
                &self.paths.socket_path,
                &AgentDaemonRequest::SignalSession {
                    session_id: self.session_id.clone(),
                    sig: SessionSignal::Interrupt,
                },
            )
            .await?
            {
                AgentDaemonResponse::Ok => Ok(()),
                AgentDaemonResponse::Err { message } => Err(message),
                other => Err(format!("unexpected signal response: {:?}", other)),
            }
        }
    }

    /// Explicitly kill the managed child process AND remove its session from `agent-daemon`.
    pub async fn kill(&mut self) -> Result<(), String> {
        self.detached_or_killed = true;
        if let Some(t) = self.reader_task.take() {
            t.abort();
        }
        #[cfg(not(unix))]
        {
            return Ok(());
        }
        #[cfg(unix)]
        {
            match crate::agent_daemon::rpc_at(
                &self.paths.socket_path,
                &AgentDaemonRequest::KillSession {
                    session_id: self.session_id.clone(),
                },
            )
            .await
            {
                Ok(AgentDaemonResponse::Ok) => Ok(()),
                Ok(AgentDaemonResponse::Err { message }) if message.contains("not found") => Ok(()),
                Ok(AgentDaemonResponse::Err { message }) => Err(message),
                Ok(other) => Err(format!("unexpected kill response: {:?}", other)),
                Err(err) => Err(err),
            }
        }
    }

    /// Disconnect from `agent-daemon` IPC while keeping the child process alive
    /// and spooling output for a future reattach!
    pub async fn detach(&mut self) -> Result<(), String> {
        self.detached_or_killed = true;
        if let Some(t) = self.reader_task.take() {
            t.abort();
        }
        #[cfg(not(unix))]
        {
            return Ok(());
        }
        #[cfg(unix)]
        {
            match crate::agent_daemon::rpc_at(
                &self.paths.socket_path,
                &AgentDaemonRequest::DetachClient {
                    session_id: self.session_id.clone(),
                },
            )
            .await
            {
                Ok(AgentDaemonResponse::Ok) => Ok(()),
                Ok(AgentDaemonResponse::Err { message }) if message.contains("not found") => Ok(()),
                Ok(AgentDaemonResponse::Err { message }) => Err(message),
                Ok(other) => Err(format!("unexpected detach response: {:?}", other)),
                Err(err) => Err(err),
            }
        }
    }
}

impl Drop for RelayedAgentHandle {
    fn drop(&mut self) {
        if let Some(t) = self.reader_task.take() {
            t.abort();
        }
    }
}

// ── Unified `AgentTransport` enum ────────────────────────────────────────

/// Unified stdio NDJSON transport over either an in-process child (`Direct`)
/// or a persistent `agent-daemon` session (`Relayed`).
pub enum AgentTransport {
    Direct(DirectAgentHandle),
    Relayed(RelayedAgentHandle),
}

impl AgentTransport {
    #[allow(dead_code)]
    pub fn spawn_direct(
        argv: &[String],
        cwd: &str,
        env: &[(String, String)],
    ) -> Result<Self, String> {
        Ok(Self::Direct(DirectAgentHandle::spawn(argv, cwd, env)?))
    }

    pub fn from_direct_child(child: Child) -> Result<Self, String> {
        Ok(Self::Direct(DirectAgentHandle::from_child(child)?))
    }

    pub fn is_relayed(&self) -> bool {
        matches!(self, Self::Relayed(_))
    }

    #[allow(dead_code)]
    pub fn session_id(&self) -> Option<&str> {
        match self {
            Self::Direct(_) => None,
            Self::Relayed(h) => Some(h.session_id()),
        }
    }

    #[allow(dead_code)]
    pub fn incarnation_id(&self) -> Option<&str> {
        match self {
            Self::Direct(_) => None,
            Self::Relayed(h) => Some(h.incarnation_id()),
        }
    }

    #[allow(dead_code)]
    pub fn pid(&self) -> Option<u32> {
        match self {
            Self::Direct(h) => h.pid(),
            Self::Relayed(h) => h.pid(),
        }
    }

    #[allow(dead_code)]
    pub fn last_spool_seq(&self) -> u64 {
        match self {
            Self::Direct(_) => 0,
            Self::Relayed(h) => h.last_spool_seq(),
        }
    }

    pub async fn write_line(&mut self, line: &[u8]) -> Result<(), String> {
        match self {
            Self::Direct(h) => h.write_line(line).await,
            Self::Relayed(h) => h.write_line(line).await,
        }
    }

    pub async fn write_answer_line(
        &mut self,
        request_id: &str,
        line: &[u8],
    ) -> Result<(), String> {
        match self {
            Self::Direct(h) => h.write_answer_line(request_id, line).await,
            Self::Relayed(h) => h.write_answer_line(request_id, line).await,
        }
    }

    /// Cancel-safe next stdout line (returns `Some(Ok(line))`, `Some(Err(exit_or_err))`,
    /// or `None` on clean EOF / detach).
    pub async fn next_line(&mut self) -> Option<Result<String, String>> {
        match self {
            Self::Direct(h) => h.next_line().await,
            Self::Relayed(h) => h.next_line().await,
        }
    }

    pub fn stderr_snapshot(&self) -> String {
        match self {
            Self::Direct(h) => h.stderr_snapshot(),
            Self::Relayed(h) => h.stderr_snapshot(),
        }
    }

    pub async fn checkpoint(
        &self,
        last_hub_seq: u64,
        acp_session_id: Option<&str>,
        current_model_id: Option<&str>,
    ) -> Result<(), String> {
        match self {
            Self::Direct(_) => Ok(()),
            Self::Relayed(h) => {
                h.checkpoint(last_hub_seq, acp_session_id, current_model_id)
                    .await
            }
        }
    }

    pub async fn send_sigint(&self) -> Result<(), String> {
        match self {
            Self::Direct(h) => {
                h.send_sigint();
                Ok(())
            }
            Self::Relayed(h) => h.send_sigint().await,
        }
    }

    pub async fn kill(&mut self) -> Result<(), String> {
        match self {
            Self::Direct(h) => h.kill().await,
            Self::Relayed(h) => h.kill().await,
        }
    }

    pub async fn detach(&mut self) -> Result<(), String> {
        match self {
            Self::Direct(h) => h.detach().await,
            Self::Relayed(h) => h.detach().await,
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[tokio::test]
    async fn direct_transport_reads_lines_stderr_and_enforces_single_use_answers() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-direct-transport-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let argv = vec![
            "python3".to_string(),
            "-u".to_string(),
            "-c".to_string(),
            "import sys\nsys.stderr.write('direct-err-ok\\n'); sys.stderr.flush()\nfor line in sys.stdin:\n  sys.stdout.write('ECHO:' + line); sys.stdout.flush()\n".to_string(),
        ];

        let mut transport =
            AgentTransport::spawn_direct(&argv, &dir.to_string_lossy(), &[]).unwrap();
        assert!(!transport.is_relayed());
        assert!(transport.session_id().is_none());
        assert!(transport.incarnation_id().is_none());
        assert!(transport.pid().is_some());

        transport.write_line(b"{\"hello\":1}").await.unwrap();
        let line = transport.next_line().await.unwrap().unwrap();
        assert_eq!(line, "ECHO:{\"hello\":1}");

        transport
            .write_answer_line("req-1", b"{\"answer\":true}")
            .await
            .unwrap();
        let ans = transport.next_line().await.unwrap().unwrap();
        assert_eq!(ans, "ECHO:{\"answer\":true}");

        // Second answer for the same request_id must be rejected!
        assert!(transport
            .write_answer_line("req-1", b"{\"answer\":false}")
            .await
            .is_err());

        // Give stderr task a brief moment to capture the boot line.
        for _ in 0..40 {
            if transport.stderr_snapshot().contains("direct-err-ok") {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(transport.stderr_snapshot().contains("direct-err-ok"));

        transport.send_sigint().await.unwrap();
        transport.kill().await.unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
