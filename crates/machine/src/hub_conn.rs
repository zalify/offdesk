use bytes::Bytes;
use futures::{SinkExt, StreamExt};
use offdesk_protocol::{
    compression::{AttachCompressor, DEFLATE_RAW_V1},
    encode_agent_browser_frame, encode_attach_output_frame, DirEntry, HubToMachine, MachineToHub,
    TerminalTitleSource,
};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_tungstenite::{
    connect_async_with_config,
    tungstenite::{protocol::WebSocketConfig, Message},
};

use crate::acp::AcpManager;
use crate::agent_browser::{AgentBrowserEvent, AgentBrowserManager};
use crate::attach::{AttachEvent, AttachManager};
use crate::osc_title::OscTitleScanner;
use crate::pty::{tmux_resize_window, tmux_window_size, PtyManager};
use crate::session_watcher::SessionWatcher;
use crate::stats::should_emit_stats;
use crate::upload::UploadManager;

const HUB_OUTBOUND_CAPACITY: usize = 256;
/// Max messages drained per send batch. 64 × 16KiB PTY reads caps a merged
/// frame at 1MiB — far under tungstenite's frame limits.
const SEND_BATCH_LIMIT: usize = 64;
/// Covers the whole WebSocket handshake (TCP, TLS, HTTP upgrade), and the
/// register message. A hub being replaced can accept and then never answer.
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);

/// How one connection attempt ended up, for picking the reconnect delay.
#[derive(Debug, Clone, Copy)]
enum Attempt {
    Failed,
    Rejected,
    /// Authenticated, and then stayed up this long.
    Dropped(Duration),
}

/// Reconnect delays: 500ms, 1s, 2s, then 3s. Only a connection that stayed
/// up for a while starts the sequence over, so one that authenticates and
/// drops at once backs off like a failure.
struct ReconnectBackoff {
    next: Duration,
}

impl ReconnectBackoff {
    const MIN: Duration = Duration::from_millis(500);
    const MAX: Duration = Duration::from_secs(3);
    const STABLE: Duration = Duration::from_secs(10);

    fn new() -> Self {
        Self { next: Self::MIN }
    }

    fn delay(&mut self, attempt: Attempt) -> Duration {
        match attempt {
            Attempt::Rejected => {
                self.next = Self::MAX;
                Self::MAX
            }
            Attempt::Dropped(uptime) if uptime >= Self::STABLE => {
                // The first retry that fails waits MIN too: a hub being
                // redeployed is back within about a second.
                self.next = Self::MIN;
                Self::MIN
            }
            Attempt::Dropped(_) | Attempt::Failed => {
                let delay = self.next;
                self.next = (delay * 2).min(Self::MAX);
                delay
            }
        }
    }
}

type HubSocket =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn open_hub_socket(url: &str, timeout: Duration) -> Result<HubSocket, String> {
    let config = WebSocketConfig::default()
        .max_message_size(Some(32 * 1024 * 1024))
        .max_frame_size(Some(32 * 1024 * 1024));
    let (ws_stream, _) =
        tokio::time::timeout(timeout, connect_async_with_config(url, Some(config), true))
            .await
            .map_err(|_| format!("WebSocket connect timed out after {timeout:?}"))?
            .map_err(|e| format!("WebSocket connect failed: {}", e))?;
    Ok(ws_stream)
}

pub(crate) enum OutboundHubMessage {
    Json(MachineToHub),
    AttachOutput {
        attach_id: String,
        data: Bytes,
    },
    /// Turn deflate-raw-v1 on/off for one attach in the send loop. Flows
    /// through the same channel as output so it is ordered against that
    /// attach's AttachOutput chunks: the send task creates the per-attach
    /// compressor before the first compressed chunk and drops it after the
    /// last one.
    AttachCompression {
        attach_id: String,
        enable: bool,
    },
    /// One agent browser screencast frame (JPEG + CDP metadata JSON).
    AgentBrowserFrame {
        browser_id: String,
        meta: Bytes,
        jpeg: Bytes,
    },
}

/// One WebSocket message ready to feed to the sink.
#[derive(Debug, PartialEq)]
enum WireMessage {
    Json(String),
    AttachFrame {
        attach_id: String,
        payload: Vec<u8>,
    },
    /// Pass-through of OutboundHubMessage::AttachCompression; consumed by the
    /// send loop, never sent on the wire. Acts as a merge barrier.
    AttachCompression {
        attach_id: String,
        enable: bool,
    },
    /// Never merged with anything: a JPEG is one self-contained message.
    AgentBrowserFrame {
        browser_id: String,
        meta: Bytes,
        jpeg: Bytes,
    },
}

/// Flatten a drained send batch into wire messages, merging *adjacent*
/// AttachOutput chunks for the same attach into one frame payload. Channel
/// order is preserved exactly: chunks for different attaches never reorder,
/// and JSON messages act as merge barriers.
fn coalesce_outbound_batch(
    batch: impl IntoIterator<Item = OutboundHubMessage>,
) -> Vec<WireMessage> {
    let mut wire: Vec<WireMessage> = Vec::new();
    for message in batch {
        match message {
            OutboundHubMessage::Json(msg) => {
                wire.push(WireMessage::Json(serde_json::to_string(&msg).unwrap()));
            }
            OutboundHubMessage::AttachCompression { attach_id, enable } => {
                wire.push(WireMessage::AttachCompression { attach_id, enable });
            }
            OutboundHubMessage::AgentBrowserFrame {
                browser_id,
                meta,
                jpeg,
            } => {
                wire.push(WireMessage::AgentBrowserFrame {
                    browser_id,
                    meta,
                    jpeg,
                });
            }
            OutboundHubMessage::AttachOutput { attach_id, data } => {
                if let Some(WireMessage::AttachFrame {
                    attach_id: last_id,
                    payload,
                }) = wire.last_mut()
                {
                    if *last_id == attach_id {
                        payload.extend_from_slice(&data);
                        continue;
                    }
                }
                wire.push(WireMessage::AttachFrame {
                    attach_id,
                    payload: data.to_vec(),
                });
            }
        }
    }
    wire
}

/// Convert a Hub WebSocket or HTTP URL (e.g. `wss://host/ws/machine`,
/// `ws://127.0.0.1:4317/ws/machine?foo=bar`, or `https://host/prefix/ws/machine`)
/// into its HTTP base URL without `/ws/machine`, trailing slash, query, or fragment.
pub fn hub_ws_url_to_http_base(ws_url: &str) -> Option<String> {
    let trimmed = ws_url.trim();
    let (scheme_raw, rest) = trimmed.split_once("://")?;
    let http_scheme = match scheme_raw.to_ascii_lowercase().as_str() {
        "wss" | "https" => "https",
        "ws" | "http" => "http",
        _ => return None,
    };

    let without_query = rest
        .split_once(['?', '#'])
        .map(|(head, _)| head)
        .unwrap_or(rest);

    let (authority, path_raw) = match without_query.find('/') {
        Some(idx) => (&without_query[..idx], &without_query[idx..]),
        None => (without_query, ""),
    };
    if authority.is_empty() {
        return None;
    }

    let mut path = path_raw.trim_end_matches('/');
    if let Some(prefix) = path.strip_suffix("/ws/machine") {
        path = prefix.trim_end_matches('/');
    }

    if path.is_empty() {
        Some(format!("{http_scheme}://{authority}"))
    } else {
        Some(format!("{http_scheme}://{authority}{path}"))
    }
}

/// Inject `OFFDESK_SANDBOX_API_URL` derived from `hub_url` when starting a
/// sandboxed session that did not already receive one from Hub.
/// NEVER injects any machine, node, or host API token.
fn inject_sandbox_api_url(
    env_vars: &mut std::collections::HashMap<String, String>,
    has_sandbox: bool,
    hub_url: &str,
) {
    if !has_sandbox {
        return;
    }
    let needs_url = env_vars
        .get("OFFDESK_SANDBOX_API_URL")
        .map(|v| v.trim().is_empty())
        .unwrap_or(true);
    if needs_url {
        if let Some(http_base) = hub_ws_url_to_http_base(hub_url) {
            env_vars.insert("OFFDESK_SANDBOX_API_URL".to_string(), http_base);
        }
    }
}

pub struct HubConnection {
    pub machine_id: String,
    pub machine_name: String,
    pub machine_secret: String,
    pub hub_url: String,
    pub pty_manager: Arc<PtyManager>,
    pub agent_browser: Arc<AgentBrowserManager>,
    /// Signals from agents' hooks and reports (crate::agent_socket), to pass on
    pub agent_signals: tokio::sync::broadcast::Sender<MachineToHub>,
    /// Persistent ACP / headless agent session registry that survives brief Hub
    /// WS disconnects and buffers events until reconnect.
    pub acp_manager: Arc<AcpManager>,
}

impl HubConnection {
    /// Connect to the Hub and handle messages. Reconnects on failure.
    pub async fn run(&self) {
        let mut backoff = ReconnectBackoff::new();
        loop {
            tracing::info!("Connecting to Hub at {}", self.hub_url);
            let mut authenticated_at = None;
            let mut rejected = false;
            match self
                .connect_once(&mut authenticated_at, &mut rejected)
                .await
            {
                Ok(()) => tracing::info!("Hub connection closed"),
                Err(e) => tracing::error!("Hub connection error: {}", e),
            }
            let attempt = match authenticated_at {
                Some(at) => Attempt::Dropped(at.elapsed()),
                None if rejected => Attempt::Rejected,
                None => Attempt::Failed,
            };
            let delay = backoff.delay(attempt);
            tracing::info!("Reconnecting in {:?}...", delay);
            tokio::time::sleep(delay).await;
        }
    }

    async fn connect_once(
        &self,
        authenticated_at: &mut Option<std::time::Instant>,
        rejected: &mut bool,
    ) -> Result<(), String> {
        let ws_stream = open_hub_socket(&self.hub_url, HANDSHAKE_TIMEOUT).await?;

        // Terminal output is a stream of small, latency-sensitive frames.
        // Without TCP_NODELAY, Nagle holds them back while ACKs are in
        // flight and keystroke echo stutters.
        {
            use tokio_tungstenite::MaybeTlsStream;
            let tcp = match ws_stream.get_ref() {
                MaybeTlsStream::Plain(tcp) => Some(tcp),
                MaybeTlsStream::Rustls(tls) => Some(tls.get_ref().0),
                _ => None,
            };
            if let Some(tcp) = tcp {
                let _ = tcp.set_nodelay(true);
            }
        }

        let (mut ws_tx, mut ws_rx) = ws_stream.split();

        // Send registration with real machine_secret
        let register = MachineToHub::Register {
            machine_id: self.machine_id.clone(),
            machine_secret: self.machine_secret.clone(),
            name: self.machine_name.clone(),
            os: std::env::consts::OS.to_string(),
            home_dir: dirs_home(),
            capabilities: vec![
                DEFLATE_RAW_V1.to_string(),
                offdesk_protocol::composer::COMPOSER_V1.to_string(),
                offdesk_protocol::FS_READ_CAPABILITY.to_string(),
                offdesk_protocol::FS_WRITE_CAPABILITY.to_string(),
                offdesk_protocol::FS_OPS_CAPABILITY.to_string(),
                offdesk_protocol::UPLOAD_CHUNKED_CAPABILITY.to_string(),
                offdesk_protocol::AGENT_KEYS_CAPABILITY.to_string(),
                offdesk_protocol::AGENT_CHOOSE_CAPABILITY.to_string(),
                offdesk_protocol::AGENT_TUI_KEYS_CAPABILITY.to_string(),
                offdesk_protocol::AGENT_PASTE_CAPABILITY.to_string(),
                offdesk_protocol::AGENT_START_CAPABILITY.to_string(),
                offdesk_protocol::AGENT_START_DIRS_CAPABILITY.to_string(),
                offdesk_protocol::AGENT_TRANSCRIPT_CAPABILITY.to_string(),
                offdesk_protocol::LOCAL_SESSIONS_CAPABILITY.to_string(),
                offdesk_protocol::AGENT_FORK_CAPABILITY.to_string(),
                offdesk_protocol::AGENT_REWIND_CAPABILITY.to_string(),
                offdesk_protocol::STRUCTURED_REWIND_CAPABILITY.to_string(),
                offdesk_protocol::AGENT_SANDBOX_CAPABILITY.to_string(),
                offdesk_protocol::LIVE_TERMINAL_SIZES_CAPABILITY.to_string(),
                offdesk_protocol::ROUTINE_RUN_CAPABILITY.to_string(),
                offdesk_protocol::TERMINAL_HIBERNATE_CAPABILITY.to_string(),
                offdesk_protocol::MCP_SERVERS_CAPABILITY.to_string(),
                offdesk_protocol::MCP_LOGIN_CAPABILITY.to_string(),
                offdesk_protocol::MCP_EDIT_CAPABILITY.to_string(),
                offdesk_protocol::BOT_SKILLS_CAPABILITY.to_string(),
                offdesk_protocol::AGENT_SESSION_KEEPALIVE_CAPABILITY.to_string(),
                offdesk_protocol::AGENT_NATIVE_STEER_CAPABILITY.to_string(),
                offdesk_protocol::CONSULT_CAPABILITY.to_string(),
            ],
            version: Some(env!("CARGO_PKG_VERSION").to_string()),
        };
        let msg = serde_json::to_string(&register).unwrap();
        tokio::time::timeout(HANDSHAKE_TIMEOUT, ws_tx.send(Message::Text(msg.into())))
            .await
            .map_err(|_| "Timed out sending registration to hub".to_string())?
            .map_err(|e| format!("Send failed: {}", e))?;

        // Wait for AuthResult before proceeding
        let auth_timeout = tokio::time::Duration::from_secs(10);
        let auth_result = tokio::time::timeout(auth_timeout, async {
            while let Some(Ok(msg)) = ws_rx.next().await {
                if let Message::Text(text) = msg {
                    if let Ok(hub_msg) = serde_json::from_str::<HubToMachine>(&text) {
                        return Some(hub_msg);
                    }
                }
            }
            None
        })
        .await;

        match auth_result {
            Ok(Some(HubToMachine::AuthResult { ok: true, .. })) => {
                *authenticated_at = Some(std::time::Instant::now());
                tracing::info!("Machine authenticated successfully");
            }
            Ok(Some(HubToMachine::AuthResult { ok: false, message })) => {
                *rejected = true;
                return Err(format!(
                    "Authentication failed: {}",
                    message.unwrap_or_else(|| "unknown reason".to_string())
                ));
            }
            Ok(Some(_)) => {
                return Err(
                    "Expected AuthResult as first message from hub, got something else".to_string(),
                );
            }
            Ok(None) => {
                return Err("Connection closed before receiving AuthResult".to_string());
            }
            Err(_) => {
                return Err("Timed out waiting for AuthResult from hub".to_string());
            }
        }

        // Channel for sending messages to Hub
        let (send_tx, mut send_rx) = mpsc::channel::<OutboundHubMessage>(HUB_OUTBOUND_CAPACITY);

        let pty = self.pty_manager.clone();
        let attach_mgr = Arc::new(AttachManager::new());
        let upload_mgr = Arc::new(UploadManager::new());

        // Agent sessions: persistent AcpManager survives brief Hub WS
        // disconnects (e.g. Hub blue-green restarts). Attach a fresh forwarding
        // channel so buffered events replay first, followed by
        // ExistingAgentSessions reconciliation.
        let acp_manager = self.acp_manager.clone();
        let (acp_tx, mut acp_rx) = mpsc::channel::<MachineToHub>(512);
        let send_tx_for_acp = send_tx.clone();
        let mut acp_forward_task = tokio::spawn(async move {
            while let Some(msg) = acp_rx.recv().await {
                if send_tx_for_acp
                    .send(OutboundHubMessage::Json(msg))
                    .await
                    .is_err()
                {
                    break;
                }
            }
        });

        // Agents' hooks and reports, passed on while this connection is up
        let mut agent_signals = self.agent_signals.subscribe();
        let send_tx_for_signals = send_tx.clone();
        let mut agent_signal_task = tokio::spawn(async move {
            loop {
                match agent_signals.recv().await {
                    Ok(signal) => {
                        if send_tx_for_signals
                            .send(OutboundHubMessage::Json(signal))
                            .await
                            .is_err()
                        {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
        });

        // Start the session watcher so terminals that die while no browser
        // is attached still get reported back to the hub.
        let (deaths_tx, mut deaths_rx) = mpsc::unbounded_channel();
        let _watcher =
            SessionWatcher::start(pty.clone(), deaths_tx, std::time::Duration::from_secs(5));
        let send_tx_for_deaths = send_tx.clone();
        let pty_for_deaths = pty.clone();
        tokio::spawn(async move {
            while let Some(death) = deaths_rx.recv().await {
                let resume = pty_for_deaths.forget_dead_session(&death.terminal_id);
                let _ = send_tx_for_deaths
                    .send(OutboundHubMessage::Json(MachineToHub::TerminalDied {
                        terminal_id: death.terminal_id,
                        reason: "tmux session vanished".into(),
                        agent: resume
                            .as_ref()
                            .map(|r| crate::pty::agent_kind_to_run_agent(r.agent)),
                        session_id: resume
                            .as_ref()
                            .and_then(|r| r.session_id().map(str::to_string)),
                        resume_argv: resume.map(|r| r.argv).unwrap_or_default(),
                    }))
                    .await;
            }
        });

        // Report existing terminals (recovered from tmux after restart). The
        // hub builds its terminal records from this list; per-attach byte
        // streams are established on-demand when browsers connect, so there
        // is no scrollback or background subscription to set up here.
        // The report must go out even when empty: it is the hub's only
        // signal to destroy persisted terminals that no longer exist (e.g.
        // after a reboot killed every tmux session).
        let existing = pty.list_terminals();
        let terminals: Vec<offdesk_protocol::TerminalInfo> = existing
            .iter()
            .map(|s| offdesk_protocol::TerminalInfo {
                id: s.id.clone(),
                machine_id: self.machine_id.clone(),
                title: s.title.clone(),
                cwd: s.cwd.clone(),
                title_source: Default::default(),
                workspace_group_id: None,
                cols: s.cols,
                rows: s.rows,
                attention: None,
                opened_by: None,
                last_activity_ms: None,
                last_message_ms: None,
                last_said: None,
                custom_title: None,
                reachable: true,
            })
            .collect();
        tracing::info!("Reporting {} existing terminals to hub", terminals.len());
        let _ = send_tx
            .send(OutboundHubMessage::Json(MachineToHub::ExistingTerminals {
                terminals,
            }))
            .await;

        report_installed_agents(send_tx.clone());

        // Task: periodically report remaining LLM usage for installed coding agents
        let send_tx_usage = send_tx.clone();
        let mut model_usage_task = tokio::spawn(async move {
            let mut interval = tokio::time::interval(crate::model_usage::MODEL_USAGE_POLL_INTERVAL);
            loop {
                interval.tick().await;
                let usage = crate::model_usage::collect_all(false).await;
                if send_tx_usage
                    .send(OutboundHubMessage::Json(MachineToHub::ModelUsage { usage }))
                    .await
                    .is_err()
                {
                    break;
                }
            }
        });

        // Agent browsers: subscribe before listing so nothing falls in
        // between, report the full list (like ExistingTerminals), then
        // forward live events and screencast frames.
        let mut browser_events = self.agent_browser.subscribe();
        let existing_browsers = self.agent_browser.list().await.unwrap_or_default();
        let _ = send_tx
            .send(OutboundHubMessage::Json(
                MachineToHub::ExistingAgentBrowsers {
                    browsers: existing_browsers,
                },
            ))
            .await;
        let send_tx_browsers = send_tx.clone();
        let browsers_manager = self.agent_browser.clone();
        let mut agent_browser_task = tokio::spawn(async move {
            loop {
                let message = match browser_events.recv().await {
                    Ok(AgentBrowserEvent::Created(browser)) => {
                        OutboundHubMessage::Json(MachineToHub::AgentBrowserCreated { browser })
                    }
                    Ok(AgentBrowserEvent::Updated(browser)) => {
                        OutboundHubMessage::Json(MachineToHub::AgentBrowserUpdated { browser })
                    }
                    Ok(AgentBrowserEvent::Destroyed(browser_id)) => {
                        OutboundHubMessage::Json(MachineToHub::AgentBrowserDestroyed { browser_id })
                    }
                    Ok(AgentBrowserEvent::Frame {
                        browser_id,
                        meta,
                        jpeg,
                    }) => OutboundHubMessage::AgentBrowserFrame {
                        browser_id,
                        meta,
                        jpeg,
                    },
                    // Missed events: resync the whole list.
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                        OutboundHubMessage::Json(MachineToHub::ExistingAgentBrowsers {
                            browsers: browsers_manager.list().await.unwrap_or_default(),
                        })
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                };
                if send_tx_browsers.send(message).await.is_err() {
                    break;
                }
            }
        });

        // Task: periodically send resource stats
        let send_tx_stats = send_tx.clone();
        let mut stats_task = tokio::spawn(async move {
            let mut collector = crate::stats::StatsCollector::new();
            let mut interval = tokio::time::interval(std::time::Duration::from_secs(5));
            let mut last_sent = None;
            let mut silent_intervals = 0;
            // Initial CPU reading needs a warmup tick
            interval.tick().await;
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            loop {
                interval.tick().await;
                let stats = collector.collect();
                if !should_emit_stats(last_sent.as_ref(), &stats, silent_intervals) {
                    silent_intervals = silent_intervals.saturating_add(1);
                    continue;
                }
                if send_tx_stats
                    .send(OutboundHubMessage::Json(MachineToHub::ResourceStats {
                        stats: stats.clone(),
                    }))
                    .await
                    .is_err()
                {
                    break;
                }
                last_sent = Some(stats);
                silent_intervals = 0;
            }
        });

        // tmux holds the live pane title for every terminal even when nobody
        // is attached, so poll it directly and report those titles as OSC —
        // the hub's precedence (OSC beats process) does the rest. The
        // foreground process name remains the fallback for untitled panes;
        // it now rides in the same `list-panes -a` poll (`current_command`),
        // so metadata needs one tmux subprocess rather than one per untitled
        // terminal. Attention checks additionally capture candidate agent panes.
        // Titles, cwds and attention are reported only when they
        // change — every report used to trigger a synchronous SQLite write
        // on the hub — and the dedup maps reset with each hub connection,
        // so a reconnected hub always gets a full refresh. Activity (for
        // sorting sessions by recent; see `terminal_activity`) is reported in
        // 30-second steps.
        let pty_for_titles = pty.clone();
        let send_tx_for_titles = send_tx.clone();
        let attach_mgr_for_titles = attach_mgr.clone();
        let mut title_fallback_task = tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(5));
            interval.tick().await;
            let mut last_sent_cwd: std::collections::HashMap<String, String> =
                std::collections::HashMap::new();
            let mut last_sent_title: std::collections::HashMap<
                String,
                (String, TerminalTitleSource),
            > = std::collections::HashMap::new();
            let mut last_sent_attention = std::collections::HashMap::new();
            let mut last_sent_agent = std::collections::HashMap::new();
            // An agent that runs without Offdesk's hooks: its working/idle state comes from
            // the screen
            let mut screen_status: std::collections::HashMap<
                String,
                crate::screen_status::ScreenStatus,
            > = std::collections::HashMap::new();
            // By terminal: the command its agent was started with, and whether that has hooks
            let mut has_hooks: std::collections::HashMap<
                String,
                (crate::revive::ResumeCommand, bool),
            > = std::collections::HashMap::new();
            let mut last_sent_activity: std::collections::HashMap<String, i64> =
                std::collections::HashMap::new();
            let mut last_sent_message: std::collections::HashMap<String, i64> =
                std::collections::HashMap::new();
            let mut last_sent_memory: std::collections::HashMap<String, u64> =
                std::collections::HashMap::new();
            let mut memory_poll_tick: u32 = 0;
            let mut last_screen_cache: std::collections::HashMap<
                String,
                (Option<i64>, Option<String>, crate::pty::ScreenRead),
            > = std::collections::HashMap::new();
            loop {
                interval.tick().await;
                let sample_memory = memory_poll_tick % 12 == 0;
                memory_poll_tick = memory_poll_tick.wrapping_add(1);
                let poll_pty = pty_for_titles.clone();
                let screen_cache_snapshot = last_screen_cache.clone();
                let polled = tokio::task::spawn_blocking(move || {
                    let panes = poll_pty.try_pane_infos()?;
                    let screens =
                        poll_pty.terminal_screens_incremental(&panes, &screen_cache_snapshot);
                    let (agents, transcript_mtimes, last_messages) =
                        poll_pty.terminal_agents_and_transcript_mtimes(&panes);
                    let memories: std::collections::HashMap<String, u64> = if sample_memory {
                        panes
                            .iter()
                            .filter_map(|(tid, pane)| {
                                let pid = pane.pid?;
                                let bytes = crate::pty_daemon::process_tree_memory(pid, Some(tid))
                                    .total_footprint_bytes();
                                (bytes > 0).then(|| (tid.clone(), bytes))
                            })
                            .collect()
                    } else {
                        std::collections::HashMap::new()
                    };
                    Ok::<_, String>((
                        panes,
                        screens,
                        agents,
                        transcript_mtimes,
                        last_messages,
                        memories,
                    ))
                })
                .await
                .map_err(|error| error.to_string())
                .and_then(|polled| polled);
                // Report nothing when the panes couldn't be read: "no agent" for every
                // terminal would end all their runs (OFF-206)
                let (pane_infos, screens, agents, transcript_mtimes, last_messages, memories) =
                    match polled {
                        Ok(polled) => polled,
                        Err(error) => {
                            tracing::warn!(
                                "terminal metadata poll failed, reporting nothing: {error}"
                            );
                            continue;
                        }
                    };
                let terminal_ids = pty_for_titles.list_terminal_ids();
                // Drop dedup state for terminals that no longer exist so the
                // maps can't grow without bound over a long connection.
                last_sent_cwd.retain(|id, _| terminal_ids.contains(id));
                last_sent_title.retain(|id, _| terminal_ids.contains(id));
                last_sent_attention.retain(|id, _| terminal_ids.contains(id));
                last_sent_agent.retain(|id, _| terminal_ids.contains(id));
                screen_status.retain(|id, _| terminal_ids.contains(id));
                has_hooks.retain(|id, _| terminal_ids.contains(id));
                last_sent_activity.retain(|id, _| terminal_ids.contains(id));
                last_sent_message.retain(|id, _| terminal_ids.contains(id));
                last_sent_memory.retain(|id, _| terminal_ids.contains(id));
                last_screen_cache.retain(|id, _| terminal_ids.contains(id));
                for (tid, read) in &screens {
                    let pane = pane_infos.get(tid);
                    last_screen_cache.insert(
                        tid.clone(),
                        (
                            pane.and_then(|p| p.activity_ms),
                            pane.and_then(|p| p.current_command.clone()),
                            *read,
                        ),
                    );
                }
                attach_mgr_for_titles.retain_sessions(|id| terminal_ids.iter().any(|t| t == id));
                // Return freed glibc per-thread malloc arenas back to the OS on the
                // 60-second memory-sampling tick so long-lived daemons never ratchet RSS.
                #[cfg(all(target_os = "linux", target_env = "gnu"))]
                if !memories.is_empty() {
                    // SAFETY: `malloc_trim(0)` is thread-safe in glibc and releases
                    // free pages from arenas back to the kernel without invalidating allocations.
                    unsafe {
                        libc::malloc_trim(0);
                    }
                }
                let now_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|elapsed| elapsed.as_millis() as i64)
                    .unwrap_or_default();
                for terminal_id in terminal_ids {
                    // The agent first: the hub opens a run for it, then attention
                    // can make that run wait on a person
                    // No agent seen yet says nothing: to the hub, "none" after a run began
                    // through its hooks would mean the agent left
                    let agent = agents.get(&terminal_id).copied().flatten();
                    if last_sent_agent.get(&terminal_id).copied().flatten() != agent {
                        if send_tx_for_titles
                            .send(OutboundHubMessage::Json(MachineToHub::TerminalAgent {
                                terminal_id: terminal_id.clone(),
                                agent,
                            }))
                            .await
                            .is_err()
                        {
                            return;
                        }
                        last_sent_agent.insert(terminal_id.clone(), agent);
                    }
                    let screen = screens.get(&terminal_id).copied().unwrap_or_default();
                    let attention = screen.attention;
                    if last_sent_attention.get(&terminal_id) != Some(&attention) {
                        if send_tx_for_titles
                            .send(OutboundHubMessage::Json(MachineToHub::TerminalAttention {
                                terminal_id: terminal_id.clone(),
                                attention,
                            }))
                            .await
                            .is_err()
                        {
                            return;
                        }
                        last_sent_attention.insert(terminal_id.clone(), attention);
                    }
                    let swarm_workers_active = agent
                        == Some(offdesk_protocol::RunAgent::Antigravity)
                        && pty_for_titles.has_active_agy_swarm_workers(&terminal_id);
                    let from_screen = match agent {
                        Some(offdesk_protocol::RunAgent::Antigravity) => true,
                        Some(
                            offdesk_protocol::RunAgent::Claude | offdesk_protocol::RunAgent::Codex,
                        ) => pty_for_titles.agent_command(&terminal_id).is_some_and(|command| {
                            let known = has_hooks
                                .get(&terminal_id)
                                .filter(|(checked, _)| *checked == command)
                                .map(|(_, has)| *has);
                            let has = known.unwrap_or_else(|| {
                                let has = crate::agent_start::has_state_hooks(&command);
                                has_hooks.insert(terminal_id.clone(), (command, has));
                                has
                            });
                            // A screen that couldn't be read says nothing
                            !has && screen.agent_working.is_some()
                        }),
                        _ => false,
                    };
                    if from_screen {
                        let signal = screen_status
                            .entry(terminal_id.clone())
                            .or_default()
                            .poll(
                                screen.agent_working == Some(true) || swarm_workers_active,
                                attention.is_some(),
                            );
                        if let Some(signal) = signal {
                            // "hooks": the hub only accepts hooks/report from a node, and
                            // the status line is the stand-in for lifecycle hooks
                            if send_tx_for_titles
                                .send(OutboundHubMessage::Json(MachineToHub::AgentSignal {
                                    terminal_id: terminal_id.clone(),
                                    agent,
                                    source: "hooks".into(),
                                    signal,
                                }))
                                .await
                                .is_err()
                            {
                                return;
                            }
                        }
                    } else {
                        screen_status.remove(&terminal_id);
                    }
                    let pane_info = pane_infos.get(&terminal_id);
                    let last_sent = last_sent_activity.get(&terminal_id).copied();
                    // For agent conversations with a transcript file on disk,
                    // prefer the transcript's mtime (actual last message time)
                    // over tmux's window_activity, which gets reset to "now" on
                    // every offdesk-node / tmux restart or reconnect.
                    let transcript_ms = transcript_mtimes.get(&terminal_id).copied();
                    let output_ms = transcript_ms.or_else(|| {
                        pane_info.and_then(|info| info.activity_ms).filter(|at| {
                            last_sent.is_none()
                                || !attach_mgr_for_titles.is_view_redraw(&terminal_id, *at)
                        })
                    });
                    let agent_working = agent
                        .filter(|agent| {
                            matches!(
                                agent,
                                offdesk_protocol::RunAgent::Claude
                                    | offdesk_protocol::RunAgent::Codex
                                    | offdesk_protocol::RunAgent::Antigravity
                            )
                        })
                        .and(if swarm_workers_active {
                            Some(true)
                        } else {
                            screen.agent_working
                        });
                    let activity_ms = terminal_activity(
                        last_sent,
                        output_ms,
                        agent_working,
                        attach_mgr_for_titles.last_typed_input(&terminal_id),
                        now_ms,
                    );
                    if let Some(at_ms) = activity_to_report(last_sent, activity_ms) {
                        if send_tx_for_titles
                            .send(OutboundHubMessage::Json(MachineToHub::TerminalActivity {
                                terminal_id: terminal_id.clone(),
                                at_ms,
                            }))
                            .await
                            .is_err()
                        {
                            return;
                        }
                        last_sent_activity.insert(terminal_id.clone(), at_ms);
                    }
                    if let Some(at_ms) = last_message_to_report(
                        last_sent_message.get(&terminal_id).copied(),
                        last_messages.get(&terminal_id).map(|last| last.at_ms),
                        now_ms,
                    ) {
                        if send_tx_for_titles
                            .send(OutboundHubMessage::Json(
                                MachineToHub::TerminalLastMessage {
                                    terminal_id: terminal_id.clone(),
                                    at_ms,
                                    said: last_messages
                                        .get(&terminal_id)
                                        .and_then(|last| last.said.clone()),
                                },
                            ))
                            .await
                            .is_err()
                        {
                            return;
                        }
                        last_sent_message.insert(terminal_id.clone(), at_ms);
                    }
                    if let Some(&mem_bytes) = memories.get(&terminal_id) {
                        const MEMORY_REPORT_STEP_BYTES: u64 = 64 * 1024 * 1024;
                        let should_send = match last_sent_memory.get(&terminal_id).copied() {
                            None => true,
                            Some(prev) => prev.abs_diff(mem_bytes) >= MEMORY_REPORT_STEP_BYTES,
                        };
                        if should_send {
                            if send_tx_for_titles
                                .send(OutboundHubMessage::Json(MachineToHub::TerminalMemory {
                                    terminal_id: terminal_id.clone(),
                                    memory_bytes: mem_bytes,
                                }))
                                .await
                                .is_err()
                            {
                                return;
                            }
                            last_sent_memory.insert(terminal_id.clone(), mem_bytes);
                        }
                    }
                    let title_update = match pane_info.and_then(|info| info.title.as_ref()) {
                        Some(title) => Some((title.clone(), TerminalTitleSource::Osc)),
                        None => {
                            fallback_title(pane_info.and_then(|info| info.current_command.clone()))
                        }
                    };
                    // Never report an empty title: it would only flip the
                    // hub-side title_source and storm TerminalUpdated events.
                    if let Some(update) = title_update {
                        if last_sent_title.get(&terminal_id) != Some(&update) {
                            if send_tx_for_titles
                                .send(OutboundHubMessage::Json(MachineToHub::TerminalTitle {
                                    terminal_id: terminal_id.clone(),
                                    title: update.0.clone(),
                                    source: update.1,
                                }))
                                .await
                                .is_err()
                            {
                                return;
                            }
                            last_sent_title.insert(terminal_id.clone(), update);
                        }
                    }
                    if let Some(cwd) = pane_info.and_then(|info| info.cwd.as_ref()) {
                        if last_sent_cwd.get(&terminal_id) != Some(cwd) {
                            if send_tx_for_titles
                                .send(OutboundHubMessage::Json(MachineToHub::TerminalCwd {
                                    terminal_id: terminal_id.clone(),
                                    cwd: cwd.clone(),
                                }))
                                .await
                                .is_err()
                            {
                                return;
                            }
                            last_sent_cwd.insert(terminal_id, cwd.clone());
                        }
                    }
                }
            }
        });

        // Task: forward send_tx messages to WebSocket, with periodic WS ping.
        // Messages are drained in batches: consecutive AttachOutput chunks
        // for the same attach merge into one frame, everything in a batch is
        // fed to the sink and flushed once. Under burst output (a build, an
        // agent streaming) this collapses dozens of tiny PTY reads into one
        // WS write instead of one syscall + frame header + masking pass per
        // read. Order across the channel is preserved — only *adjacent*
        // same-attach chunks merge, and JSON messages act as barriers.
        // Compression (deflate-raw-v1) applies after the merge, at the WS
        // message boundary: one sync flush per frame, one long-lived
        // compressor per attach (context takeover). The hub relays the bytes
        // verbatim; the browser's inflater equally accepts merged or split
        // deliveries of this stream.
        let mut send_task = tokio::spawn(async move {
            let mut ping_interval = tokio::time::interval(Duration::from_secs(30));
            ping_interval.tick().await; // skip immediate first tick
            let mut batch: Vec<OutboundHubMessage> = Vec::with_capacity(SEND_BATCH_LIMIT);
            let mut compressors: std::collections::HashMap<String, AttachCompressor> =
                std::collections::HashMap::new();
            'outer: loop {
                tokio::select! {
                    received = send_rx.recv_many(&mut batch, SEND_BATCH_LIMIT) => {
                        if received == 0 {
                            break; // channel closed
                        }
                        for wire in coalesce_outbound_batch(batch.drain(..)) {
                            let message = match wire {
                                WireMessage::Json(text) => Message::Text(text.into()),
                                WireMessage::AttachCompression { attach_id, enable } => {
                                    if enable {
                                        compressors.insert(attach_id, AttachCompressor::new());
                                    } else {
                                        compressors.remove(&attach_id);
                                    }
                                    continue;
                                }
                                WireMessage::AgentBrowserFrame { browser_id, meta, jpeg } => {
                                    Message::Binary(
                                        encode_agent_browser_frame(&browser_id, &meta, &jpeg).into(),
                                    )
                                }
                                WireMessage::AttachFrame { attach_id, payload } => {
                                    let payload = match compressors.get_mut(&attach_id) {
                                        Some(compressor) => {
                                            compressor.compress_message(&payload)
                                        }
                                        None => payload,
                                    };
                                    Message::Binary(
                                        encode_attach_output_frame(&attach_id, &payload).into(),
                                    )
                                }
                            };
                            if ws_tx.feed(message).await.is_err() {
                                break 'outer;
                            }
                        }
                        if ws_tx.flush().await.is_err() {
                            break;
                        }
                    }
                    _ = ping_interval.tick() => {
                        if ws_tx.send(Message::Ping(vec![].into())).await.is_err() {
                            tracing::warn!("WS ping failed, connection likely dead");
                            break;
                        }
                    }
                }
            }
        });

        // Flush any agent-session events buffered during a brief Hub WS disconnect
        // and report live sessions now that `send_task` + `acp_forward_task` are
        // actively draining to the WebSocket (avoids backpressure deadlock even
        // with a full 4096-event buffer) and before `recv_task` handles new commands.
        acp_manager.attach_hub(acp_tx).await;

        // Task: drop uploads whose sender went quiet, with their partial files
        let upload_reaper = upload_mgr.clone();
        let mut upload_reap_task = tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(30));
            loop {
                interval.tick().await;
                upload_reaper.reap_idle(Duration::from_secs(120)).await;
            }
        });

        // Unified background incremental transcript tailer (250ms metadata-only
        // poll, 15s lazy path resolution, capped at 24 active terminals).
        // Shares `transcript_path_cache` with on-demand `AgentTranscript` calls.
        let transcript_path_cache = Arc::new(crate::transcript_watcher::TranscriptPathCache::new());
        let (transcript_cmd_tx, transcript_cmd_rx) =
            mpsc::unbounded_channel::<crate::transcript_watcher::WatcherCommand>();
        let mut transcript_watcher_task = spawn_transcript_watcher_task(
            pty.clone(),
            send_tx.clone(),
            transcript_path_cache.clone(),
            transcript_cmd_rx,
        );

        // Task: receive Hub messages with read timeout
        let pty_recv = pty.clone();
        let agent_browser_recv = self.agent_browser.clone();
        let send_tx_recv = send_tx.clone();
        let attach_mgr_recv = attach_mgr.clone();
        let upload_mgr_recv = upload_mgr.clone();
        let acp_manager_recv = acp_manager.clone();
        let agent_signals_recv = self.agent_signals.clone();
        let transcript_path_cache_recv = transcript_path_cache.clone();
        let transcript_cmd_tx_recv = transcript_cmd_tx.clone();
        let hub_url_recv = self.hub_url.clone();
        let mut recv_task = tokio::spawn(async move {
            loop {
                match tokio::time::timeout(Duration::from_secs(90), ws_rx.next()).await {
                    Ok(Some(Ok(msg))) => match msg {
                        Message::Text(text) => {
                            if let Ok(hub_msg) = serde_json::from_str::<HubToMachine>(&text) {
                                handle_hub_message(
                                    hub_msg,
                                    &pty_recv,
                                    &send_tx_recv,
                                    &attach_mgr_recv,
                                    &acp_manager_recv,
                                    &agent_browser_recv,
                                    &upload_mgr_recv,
                                    &agent_signals_recv,
                                    &transcript_path_cache_recv,
                                    &transcript_cmd_tx_recv,
                                    &hub_url_recv,
                                )
                                .await;
                            }
                        }
                        Message::Ping(_) => {
                            // tungstenite auto-responds to WS pings
                        }
                        Message::Close(_) => break,
                        _ => {}
                    },
                    Ok(Some(Err(_))) => break,
                    Ok(None) => break,
                    Err(_) => {
                        tracing::warn!("No message from Hub for 90s, reconnecting");
                        break;
                    }
                }
            }
        });

        tokio::select! {
            _ = &mut send_task => {},
            _ = &mut recv_task => {},
            _ = &mut stats_task => {},
            _ = &mut model_usage_task => {},
            _ = &mut title_fallback_task => {},
            _ = &mut acp_forward_task => {},
            _ = &mut agent_browser_task => {},
            _ = &mut agent_signal_task => {},
            _ = &mut upload_reap_task => {},
            _ = &mut transcript_watcher_task => {},
        }

        // Abort all tasks to ensure full cleanup
        send_task.abort();
        recv_task.abort();
        stats_task.abort();
        model_usage_task.abort();
        title_fallback_task.abort();
        acp_forward_task.abort();
        agent_browser_task.abort();
        agent_signal_task.abort();
        upload_reap_task.abort();
        transcript_watcher_task.abort();
        // Nobody is watching once the hub connection is gone.
        self.agent_browser.stop_all_screencasts().await;

        // Kill every per-attach tmux client we spawned for this hub
        // connection — when hub comes back, browsers will reattach freshly.
        attach_mgr.close_all().await;
        upload_mgr.abort_all().await;
        // Keep live agent sessions running across brief Hub WS disconnects;
        // detach the closed channel so events buffer until the next reconnect.
        acp_manager.detach_hub().await;
        // _watcher is dropped here, aborting the polling task.
        drop(_watcher);

        Ok(())
    }
}

/// Reports the coding agents installed here, found in the person's login shell (slow: off
/// the connection's path).
fn report_installed_agents(send_tx: mpsc::Sender<OutboundHubMessage>) {
    tokio::spawn(async move {
        if let Ok(agents) = tokio::task::spawn_blocking(crate::agent_start::probe).await {
            let _ = send_tx
                .send(OutboundHubMessage::Json(MachineToHub::InstalledAgents {
                    agents,
                }))
                .await;
        }
        // Agents and their hooks run the `offdesk` CLI: bring it up to this node's version
        if let Some(cli) = crate::agent_start::cli_path() {
            crate::cli_sync::spawn(cli);
        }
    });
}

fn report_model_usage(send_tx: mpsc::Sender<OutboundHubMessage>) {
    tokio::spawn(async move {
        let usage = crate::model_usage::collect_all(true).await;
        let _ = send_tx
            .send(OutboundHubMessage::Json(MachineToHub::ModelUsage { usage }))
            .await;
    });
}

async fn handle_hub_message(
    msg: HubToMachine,
    pty: &Arc<PtyManager>,
    send_tx: &mpsc::Sender<OutboundHubMessage>,
    attach_mgr: &Arc<AttachManager>,
    acp_manager: &Arc<AcpManager>,
    agent_browser: &Arc<AgentBrowserManager>,
    upload_mgr: &Arc<UploadManager>,
    agent_signals: &tokio::sync::broadcast::Sender<MachineToHub>,
    transcript_path_cache: &Arc<crate::transcript_watcher::TranscriptPathCache>,
    transcript_cmd_tx: &mpsc::UnboundedSender<crate::transcript_watcher::WatcherCommand>,
    hub_url: &str,
) {
    match msg {
        HubToMachine::OpenPreviewStream { .. } => {} // handled by connection-owned JoinSet
        HubToMachine::ProbeAgents => report_installed_agents(send_tx.clone()),
        HubToMachine::ProbeModelUsage => report_model_usage(send_tx.clone()),
        HubToMachine::McpServers { request_id, op } => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let reply = match crate::mcp_servers::run(op).await {
                    Ok(snapshot) => MachineToHub::McpServersResult {
                        request_id,
                        snapshot,
                    },
                    Err(error) => MachineToHub::McpServersError { request_id, error },
                };
                let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
            });
        }
        HubToMachine::ListMachineSkills { request_id } => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let reply = match tokio::task::spawn_blocking(crate::bot_skills::list_machine_skills)
                    .await
                {
                    Ok(Ok(skills)) => MachineToHub::MachineSkillsResult { request_id, skills },
                    Ok(Err(error)) => MachineToHub::MachineSkillsError { request_id, error },
                    Err(err) => MachineToHub::MachineSkillsError {
                        request_id,
                        error: format!("skill discovery task failed: {err}"),
                    },
                };
                let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
            });
        }
        HubToMachine::SyncBotSkills {
            request_id,
            cwd,
            skills,
        } => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let reply = match tokio::task::spawn_blocking(move || {
                    crate::bot_skills::sync_bot_skills(&cwd, &skills)
                })
                .await
                {
                    Ok(Ok(synced_count)) => MachineToHub::BotSkillsSynced {
                        request_id,
                        synced_count,
                    },
                    Ok(Err(error)) => MachineToHub::BotSkillsSyncError { request_id, error },
                    Err(err) => MachineToHub::BotSkillsSyncError {
                        request_id,
                        error: format!("skill sync task failed: {err}"),
                    },
                };
                let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
            });
        }
        HubToMachine::UpgradeNode {
            request_id,
            target_version,
        } => crate::self_upgrade::spawn_upgrade(request_id, target_version, send_tx.clone()),
        HubToMachine::UpgradeAgentCli { request_id, agent } => {
            crate::self_upgrade::spawn_agent_cli_upgrade(request_id, agent, send_tx.clone())
        }
        HubToMachine::CreateTerminal {
            request_id,
            cwd,
            cols,
            rows,
            startup_command,
            agent_start,
            ..
        } => {
            let terminal_id = uuid::Uuid::new_v4().to_string();
            // A worker in its own git worktree: the agent (and the terminal, so the apps
            // show it) start there instead of in the person's checkout
            let mut cwd = cwd;
            let wants_worktree = agent_start.as_ref().is_some_and(|start| start.worktree);
            if wants_worktree {
                let start = agent_start.as_ref().expect("checked above");
                let refusal = if start.allowed_dirs.is_some() {
                    Some("A worktree is made beside the repo, outside the folders this token may start in".to_string())
                } else {
                    let (from, label, run_id) =
                        (cwd.clone(), start.label.clone(), start.run_id.clone());
                    match tokio::task::spawn_blocking(move || {
                        crate::agent_start::create_worktree(&from, label.as_deref(), &run_id)
                    })
                    .await
                    {
                        Ok(Ok(path)) => {
                            cwd = path.to_string_lossy().into_owned();
                            None
                        }
                        Ok(Err(error)) => Some(error),
                        Err(error) => Some(error.to_string()),
                    }
                };
                if let Some(error) = refusal {
                    let _ = send_tx
                        .send(OutboundHubMessage::Json(
                            MachineToHub::TerminalCreateError { request_id, error },
                        ))
                        .await;
                    return;
                }
            }
            // An agent to start: the node builds its command (the prompt stays out of
            // the shell's parsing)
            let startup_command = match agent_start {
                // A terminal falls back to another folder; an agent mustn't work there
                Some(_) if !std::path::Path::new(&crate::pty::resolve_cwd(&cwd)).is_dir() => {
                    let _ = send_tx
                        .send(OutboundHubMessage::Json(
                            MachineToHub::TerminalCreateError {
                                request_id,
                                error: format!("There's no folder {cwd} on this machine"),
                            },
                        ))
                        .await;
                    return;
                }
                // A scoped token's folders, by real path (symlinks can't lead out)
                Some(start)
                    if start
                        .allowed_dirs
                        .as_deref()
                        .is_some_and(|dirs| !crate::agent_start::cwd_allowed(&cwd, dirs)) =>
                {
                    let _ = send_tx
                        .send(OutboundHubMessage::Json(
                            MachineToHub::TerminalCreateError {
                                request_id,
                                error: format!(
                                    "{cwd} isn't inside the folders this token may start in"
                                ),
                            },
                        ))
                        .await;
                    return;
                }
                Some(start) => match crate::agent_start::resolve_fork(start, |parent| {
                    pty.agent_session(parent)
                })
                .and_then(|start| crate::agent_start::startup_command(&terminal_id, &start))
                {
                    Ok(command) => Some(command),
                    Err(error) => {
                        let _ = send_tx
                            .send(OutboundHubMessage::Json(
                                MachineToHub::TerminalCreateError { request_id, error },
                            ))
                            .await;
                        return;
                    }
                },
                None => startup_command,
            };
            match pty.create_terminal(&terminal_id, &cwd, cols, rows) {
                Ok(info) => {
                    let _ = send_tx
                        .send(OutboundHubMessage::Json(MachineToHub::TerminalCreated {
                            request_id,
                            terminal_id: info.id.clone(),
                            title: info.title,
                            cwd: info.cwd,
                            cols: info.cols,
                            rows: info.rows,
                        }))
                        .await;

                    // Output forwarding is now per-attach: nothing to wire
                    // here. The first browser to attach drives an OpenAttach,
                    // which spawns a fresh `tmux attach` whose bytes flow back
                    // as AttachOutput.

                    // Execute startup command after shell is ready
                    if let Some(cmd) = startup_command {
                        if !cmd.is_empty() {
                            let pty_clone = pty.clone();
                            let tid = terminal_id.clone();
                            tokio::spawn(async move {
                                let cmd_with_cr = format!("{}\r", cmd);
                                let _ = tokio::task::spawn_blocking(move || {
                                    // PowerShell takes seconds to start on a cold
                                    // PC, and what is typed before its prompt is lost
                                    #[cfg(windows)]
                                    pty_clone.wait_for_shell_prompt(
                                        &tid,
                                        std::time::Duration::from_secs(30),
                                    );
                                    // On Unix, poll every 25ms until the shell draws its first
                                    // prompt (fish/zsh/bash typically ready in 10–30ms) instead
                                    // of blindly sleeping 500ms.
                                    #[cfg(not(windows))]
                                    {
                                        let wait_until = std::time::Instant::now()
                                            + std::time::Duration::from_millis(450);
                                        while std::time::Instant::now() < wait_until {
                                            if pty_clone
                                                .sample_prompt_ready(&tid, false)
                                                .and_then(|s| s.screen)
                                                .is_some_and(|scr| !scr.trim().is_empty())
                                            {
                                                break;
                                            }
                                            std::thread::sleep(std::time::Duration::from_millis(
                                                25,
                                            ));
                                        }
                                    }
                                    let _ = pty_clone.write_to_terminal(&tid, cmd_with_cr.as_bytes());
                                })
                                .await;
                            });
                        }
                    }
                }
                Err(e) => {
                    let _ = send_tx
                        .send(OutboundHubMessage::Json(
                            MachineToHub::TerminalCreateError {
                                request_id,
                                error: e,
                            },
                        ))
                        .await;
                }
            }
        }
        // An answer to an agent run, typed into its terminal. Best effort: the run's
        // own signals (hooks, the screen) say whether it took
        HubToMachine::SendAgentKeys { terminal_id, keys } => {
            let pty = pty.clone();
            attach_mgr.note_typed_input(&terminal_id);
            tokio::task::spawn_blocking(move || {
                if let Err(error) = pty.send_agent_keys(&terminal_id, &keys) {
                    tracing::warn!("answer for {terminal_id} not typed: {error}");
                }
            });
        }
        // A Bot routine (patrol / tidy): a headless claude in the Bot's directory. It can
        // take minutes, so it runs on its own task and answers when it ends.
        HubToMachine::RunRoutine {
            run_id,
            terminal_id,
            cwd,
            prompt,
            mode,
        } => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let binary = crate::headless_agent::find_binary("claude");
                let home = dirs::home_dir();
                let (ok, output) = crate::routine_run::run(crate::routine_run::Run {
                    binary: binary.as_deref(),
                    terminal_id: &terminal_id,
                    cwd: &cwd,
                    prompt: &prompt,
                    mode,
                    home: home.as_deref(),
                    timeout: crate::routine_run::RUN_TIMEOUT,
                })
                .await;
                let _ = send_tx
                    .send(OutboundHubMessage::Json(MachineToHub::RoutineResult {
                        run_id,
                        ok,
                        output,
                    }))
                    .await;
            });
        }
        HubToMachine::DraftTask {
            request_id,
            payload,
        } => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let outcome = crate::task_draft::run(&payload).await;
                let _ = send_tx
                    .send(OutboundHubMessage::Json(MachineToHub::TaskDraftResult {
                        request_id,
                        ok: outcome.ok,
                        result: outcome.result,
                        error: outcome.error,
                        engine: outcome.engine,
                        duration_ms: outcome.duration_ms,
                    }))
                    .await;
            });
        }
        HubToMachine::RunConsult {
            request_id,
            payload,
        } => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let outcome = crate::consult::run(&payload).await;
                let _ = send_tx
                    .send(OutboundHubMessage::Json(MachineToHub::ConsultResult {
                        request_id,
                        status: outcome.status,
                        result: outcome.result,
                        skip_reason: outcome.skip_reason,
                        error: outcome.error,
                        engine: outcome.engine,
                        model: outcome.model,
                        effort: outcome.effort,
                        duration_ms: outcome.duration_ms,
                    }))
                    .await;
            });
        }
        // The conversation of the agent in a terminal, from its session file.
        // Reuses the TranscriptWatcher's cached (format, path) when fresh to
        // skip /proc walks and tmux pane listings on hot polls.
        HubToMachine::AgentTranscript {
            request_id,
            terminal_id,
            after,
            before,
            limit,
        } => {
            let pty = pty.clone();
            let send_tx = send_tx.clone();
            let path_cache = transcript_path_cache.clone();
            tokio::spawn(async move {
                let read = tokio::task::spawn_blocking(move || {
                    if let Some((format, path)) = path_cache.get_fresh(&terminal_id) {
                        match crate::agent_transcript::read_page(
                            format,
                            &path,
                            after.as_deref(),
                            before.as_deref(),
                            limit as usize,
                        ) {
                            Ok(result) => return Ok(Some(result)),
                            Err(_) => path_cache.invalidate(&terminal_id),
                        }
                    }
                    pty.agent_transcript_page(
                        &terminal_id,
                        after.as_deref(),
                        before.as_deref(),
                        limit as usize,
                    )
                })
                .await
                .unwrap_or_else(|error| Err(error.to_string()));
                let reply = match read {
                    Ok(Some(checked)) => MachineToHub::AgentTranscriptResult {
                        request_id,
                        found: true,
                        messages: checked.messages,
                        usage: checked.usage,
                        reset: checked.reset,
                        has_earlier: checked.has_earlier,
                        swarm_members: checked.swarm_members,
                        swarm_overview: checked.swarm_overview,
                    },
                    Ok(None) => MachineToHub::AgentTranscriptResult {
                        request_id,
                        found: false,
                        messages: Vec::new(),
                        usage: None,
                        reset: false,
                        has_earlier: None,
                        swarm_members: Vec::new(),
                        swarm_overview: None,
                    },
                    Err(error) => MachineToHub::AgentTranscriptError { request_id, error },
                };
                let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
            });
        }
        HubToMachine::SubscribeTranscript { terminal_id, after } => {
            let _ = transcript_cmd_tx
                .send(crate::transcript_watcher::WatcherCommand::Subscribe { terminal_id, after });
        }
        // 撤回: restart the agent on a copy of its session cut before the message
        // (or drive native rewind for Antigravity).
        HubToMachine::RewindAgent {
            request_id,
            terminal_id,
            message_id,
            text,
            revert_files,
        } => {
            let pty = pty.clone();
            let send_tx = send_tx.clone();
            let path_cache = transcript_path_cache.clone();
            let transcript_cmd_tx = transcript_cmd_tx.clone();
            tokio::spawn(async move {
                let pty_rewind = pty.clone();
                let tid = terminal_id.clone();
                let result = tokio::task::spawn_blocking(move || {
                    pty_rewind.rewind_agent(&tid, &message_id, &text, revert_files)
                })
                .await
                .unwrap_or_else(|e| Err(format!("rewind task failed: {e}")));
                let reply = match result {
                    Ok(outcome) => {
                        // Invalidate cached location so the watcher immediately re-locates
                        // the new rewound session file and emits `reset: true`.
                        path_cache.invalidate(&terminal_id);
                        let _ = transcript_cmd_tx.send(
                            crate::transcript_watcher::WatcherCommand::Invalidate {
                                terminal_id: terminal_id.clone(),
                            },
                        );
                        MachineToHub::AgentRewound {
                            request_id,
                            terminal_id,
                            agent: outcome.agent,
                            session_id: outcome.session_id,
                            resume_argv: outcome.resume_argv,
                        }
                    }
                    Err(error) => MachineToHub::AgentRewindError { request_id, error },
                };
                let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
            });
        }
        HubToMachine::UnsubscribeTranscript { terminal_id } => {
            let _ = transcript_cmd_tx
                .send(crate::transcript_watcher::WatcherCommand::Unsubscribe { terminal_id });
        }
        HubToMachine::LocalSessions {
            request_id,
            since_ms,
            limit,
        } => {
            let pty = pty.clone();
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let listed = tokio::task::spawn_blocking(move || {
                    crate::local_sessions::list(since_ms, limit as usize, &pty.pane_pids())
                })
                .await;
                let reply = match listed {
                    Ok(sessions) => MachineToHub::LocalSessionsResult {
                        request_id,
                        sessions,
                    },
                    Err(error) => MachineToHub::LocalSessionsError {
                        request_id,
                        error: error.to_string(),
                    },
                };
                let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
            });
        }
        HubToMachine::LocalSessionTranscript {
            request_id,
            agent,
            session_id,
            after,
            before,
            limit,
        } => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let read = tokio::task::spawn_blocking(move || {
                    crate::local_sessions::read_page(
                        agent,
                        &session_id,
                        after.as_deref(),
                        before.as_deref(),
                        limit as usize,
                    )
                })
                .await
                .unwrap_or_else(|error| Err(error.to_string()));
                let reply = match read {
                    Ok(Some(checked)) => MachineToHub::AgentTranscriptResult {
                        request_id,
                        found: true,
                        messages: checked.messages,
                        usage: checked.usage,
                        reset: checked.reset,
                        has_earlier: checked.has_earlier,
                        swarm_members: checked.swarm_members,
                        swarm_overview: checked.swarm_overview,
                    },
                    Ok(None) => MachineToHub::AgentTranscriptResult {
                        request_id,
                        found: false,
                        messages: Vec::new(),
                        usage: None,
                        reset: false,
                        has_earlier: None,
                        swarm_members: Vec::new(),
                        swarm_overview: None,
                    },
                    Err(error) => MachineToHub::AgentTranscriptError { request_id, error },
                };
                let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
            });
        }
        HubToMachine::DestroyTerminal { terminal_id } => {
            let _ = pty.destroy_terminal(&terminal_id);
            let _ = send_tx
                .send(OutboundHubMessage::Json(MachineToHub::TerminalDestroyed {
                    terminal_id,
                }))
                .await;
        }
        HubToMachine::FsReadFile {
            request_id,
            path,
            cwd,
        } => {
            // Reading up to 20 MiB must not stall the hub message loop.
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let message = match read_file_for_hub(&path, cwd.as_deref()).await {
                    Ok(file) => MachineToHub::FsReadResult {
                        request_id,
                        name: file.name,
                        path: file.path,
                        mime: file.mime,
                        size: file.size,
                        data_base64: file.data_base64,
                        sha256: Some(file.sha256),
                    },
                    Err(e) => MachineToHub::FsReadError {
                        request_id,
                        code: e.code,
                        message: e.message,
                        size: e.size,
                        path: e.path,
                    },
                };
                let _ = send_tx.send(OutboundHubMessage::Json(message)).await;
            });
        }
        HubToMachine::FsWriteFile {
            request_id,
            path,
            data_base64,
            base_sha256,
        } => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let message = match write_file_for_hub(&path, &data_base64, &base_sha256).await {
                    Ok(file) => MachineToHub::FsWriteResult {
                        request_id,
                        path: file.path,
                        size: file.size,
                        sha256: file.sha256,
                    },
                    Err(e) => MachineToHub::FsWriteError {
                        request_id,
                        code: e.code,
                        message: e.message,
                        sha256: e.sha256,
                    },
                };
                let _ = send_tx.send(OutboundHubMessage::Json(message)).await;
            });
        }
        HubToMachine::FsOp { request_id, op } => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                // Copy/move can be slow: keep them off the async workers.
                let result = tokio::task::spawn_blocking(move || crate::fs_ops::run(op)).await;
                let message = match result {
                    Ok(Ok(paths)) => MachineToHub::FsOpResult { request_id, paths },
                    Ok(Err(e)) => MachineToHub::FsOpError {
                        request_id,
                        code: e.code,
                        message: e.message,
                        path: e.path,
                    },
                    Err(e) => MachineToHub::FsOpError {
                        request_id,
                        code: offdesk_protocol::FsOpErrorCode::Io,
                        message: format!("File operation failed: {e}"),
                        path: None,
                    },
                };
                let _ = send_tx.send(OutboundHubMessage::Json(message)).await;
            });
        }
        msg @ (HubToMachine::FsUploadBegin { .. }
        | HubToMachine::FsUploadChunk { .. }
        | HubToMachine::FsUploadEnd { .. }
        | HubToMachine::FsUploadAbort { .. }
        | HubToMachine::FsReadRange { .. }
        | HubToMachine::FsZip { .. }) => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                if let Some(reply) = crate::fs_transfer::handle(msg).await {
                    let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
                }
            });
        }
        HubToMachine::FsListDir {
            request_id,
            path,
            show_hidden,
        } => {
            // Directory reads can hit slow disks or large folders; keep them
            // off the hub receive loop so keystrokes never stall.
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let resolved = expand_tilde(&path);
                let result =
                    tokio::task::spawn_blocking(move || read_directory(&resolved, show_hidden))
                        .await;
                let message = match result {
                    Ok(Ok(entries)) => MachineToHub::FsListResult {
                        request_id,
                        entries,
                    },
                    Ok(Err(error)) => MachineToHub::FsListError { request_id, error },
                    Err(error) => MachineToHub::FsListError {
                        request_id,
                        error: format!("Directory read failed: {error}"),
                    },
                };
                let _ = send_tx.send(OutboundHubMessage::Json(message)).await;
            });
        }
        HubToMachine::AuthResult { ok, message } => {
            if ok {
                tracing::info!("Machine authenticated successfully");
            } else {
                tracing::error!(
                    "Machine authentication failed: {}",
                    message.unwrap_or_default()
                );
            }
        }
        HubToMachine::AgentBrowser {
            request_id,
            command,
        } => {
            // A slow goto/wait must not stall the hub message loop.
            let manager = agent_browser.clone();
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let (data, error) = match manager.execute(command).await {
                    Ok(data) => (Some(data), None),
                    Err(error) => (None, Some(error)),
                };
                let _ = send_tx
                    .send(OutboundHubMessage::Json(MachineToHub::AgentBrowserResult {
                        request_id,
                        data,
                        error,
                    }))
                    .await;
            });
        }
        HubToMachine::AgentBrowserScreencastStart {
            browser_id,
            max_width,
            max_height,
            quality,
            epoch,
        } => {
            let manager = agent_browser.clone();
            tokio::spawn(async move {
                if let Err(error) = manager
                    .screencast_start(&browser_id, max_width, max_height, quality, epoch)
                    .await
                {
                    tracing::warn!(%browser_id, "screencast start failed: {error}");
                }
            });
        }
        HubToMachine::AgentBrowserScreencastStop { browser_id, epoch } => {
            let manager = agent_browser.clone();
            tokio::spawn(async move { manager.screencast_stop(&browser_id, epoch).await });
        }
        HubToMachine::AgentBrowserInput { browser_id, event } => {
            agent_browser.input(&browser_id, event);
        }
        HubToMachine::AgentBrowserSetView { browser_id, view } => {
            agent_browser.set_view(&browser_id, view);
        }
        HubToMachine::AgentBrowserFrameAck { browser_id } => {
            agent_browser.frame_ack(&browser_id);
        }
        HubToMachine::CheckForegroundProcess {
            request_id,
            terminal_id,
        } => {
            let pty = pty.clone();
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let (has_fg, process_name) =
                    tokio::task::spawn_blocking(move || pty.check_foreground_process(&terminal_id))
                        .await
                        .unwrap_or((false, None));
                let _ = send_tx
                    .send(OutboundHubMessage::Json(
                        MachineToHub::ForegroundProcessResult {
                            request_id,
                            has_foreground_process: has_fg,
                            process_name,
                        },
                    ))
                    .await;
            });
        }
        HubToMachine::Ping => {
            let _ = send_tx
                .send(OutboundHubMessage::Json(MachineToHub::Pong))
                .await;
        }
        HubToMachine::OpenAttach {
            attach_id,
            terminal_id,
            cols,
            rows,
            compress,
        } => {
            if compress {
                // Must precede this attach's first AttachOutput in the send
                // channel so the send loop has the compressor ready.
                let _ = send_tx
                    .send(OutboundHubMessage::AttachCompression {
                        attach_id: attach_id.clone(),
                        enable: true,
                    })
                    .await;
            }
            let scanner_terminal_id = terminal_id.clone();
            let upload_mgr = upload_mgr.clone();
            // The window's real size, for the hub's record and for this
            // client: with `window-size manual` it is whatever the last
            // controller set, and a client that assumes its own size sees
            // the difference as a field of dots. Sent before the attach
            // opens, so it is ordered before anything this client does once
            // it is attached — a controller's fit resize that followed it
            // would otherwise be overwritten by a stale report.
            let (open_cols, open_rows) =
                if let Some((actual_cols, actual_rows)) = tmux_window_size(&scanner_terminal_id) {
                    pty.update_terminal_size(&scanner_terminal_id, actual_cols, actual_rows);
                    let _ = send_tx
                        .send(OutboundHubMessage::Json(MachineToHub::TerminalResized {
                            terminal_id: scanner_terminal_id.clone(),
                            cols: actual_cols,
                            rows: actual_rows,
                        }))
                        .await;
                    (actual_cols, actual_rows)
                } else {
                    (cols, rows)
                };
            let mut events_rx = attach_mgr
                .open(attach_id.clone(), terminal_id, open_cols, open_rows)
                .await;
            let send_tx = send_tx.clone();
            let title_pty = pty.clone();
            tokio::spawn(async move {
                let mut scanner = OscTitleScanner::new();
                let mut last_observed_title: Option<String> = None;
                let mut debounce_task: Option<tokio::task::JoinHandle<()>> = None;
                while let Some(ev) = events_rx.recv().await {
                    match ev {
                        AttachEvent::Output(bytes) => {
                            for title in scanner.push(&bytes) {
                                let title =
                                    title_pty.resolve_osc_title(&scanner_terminal_id, title);
                                if last_observed_title.as_deref() == Some(title.as_str()) {
                                    continue;
                                }
                                last_observed_title = Some(title.clone());
                                if let Some(task) = debounce_task.take() {
                                    task.abort();
                                }
                                let send_title = send_tx.clone();
                                let terminal_id = scanner_terminal_id.clone();
                                let title_pty = title_pty.clone();
                                debounce_task = Some(tokio::spawn(async move {
                                    tokio::time::sleep(Duration::from_millis(300)).await;
                                    let title = title_pty.resolve_osc_title(&terminal_id, title);
                                    let _ = send_title
                                        .send(OutboundHubMessage::Json(
                                            MachineToHub::TerminalTitle {
                                                terminal_id,
                                                title,
                                                source: TerminalTitleSource::Osc,
                                            },
                                        ))
                                        .await;
                                }));
                            }
                            if send_tx
                                .send(OutboundHubMessage::AttachOutput {
                                    attach_id: attach_id.clone(),
                                    data: bytes,
                                })
                                .await
                                .is_err()
                            {
                                break;
                            }
                        }
                        AttachEvent::Died(reason) => {
                            upload_mgr.abort_attach(&attach_id).await;
                            let _ = send_tx
                                .send(OutboundHubMessage::Json(MachineToHub::AttachDied {
                                    attach_id: attach_id.clone(),
                                    reason: reason.to_string(),
                                }))
                                .await;
                            // Drop the per-attach compressor even if no
                            // CloseAttach follows.
                            let _ = send_tx
                                .send(OutboundHubMessage::AttachCompression {
                                    attach_id: attach_id.clone(),
                                    enable: false,
                                })
                                .await;
                            break;
                        }
                    }
                }
            });
        }
        HubToMachine::CloseAttach { attach_id } => {
            attach_mgr.close(&attach_id).await;
            upload_mgr.abort_attach(&attach_id).await;
            // Any AttachOutput queued before this point is still compressed
            // with the live compressor; this drops it afterwards.
            let _ = send_tx
                .send(OutboundHubMessage::AttachCompression {
                    attach_id,
                    enable: false,
                })
                .await;
        }
        HubToMachine::RefreshAttach { attach_id } => {
            attach_mgr.refresh(&attach_id).await;
        }
        HubToMachine::AttachComposer {
            request_id,
            attach_id,
            message,
        } => {
            let attach_mgr = attach_mgr.clone();
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                use offdesk_protocol::{ComposerReceipt, ComposerStatus};
                let id = message.id.clone();
                let prepared = tokio::task::spawn_blocking(move || prepare_composer(&message))
                    .await
                    .unwrap_or_else(|_| Err("Could not prepare attachments".into()));
                let receipt = match prepared {
                Err(detail) => ComposerReceipt { id: id.clone(), status: ComposerStatus::Failed, detail },
                Ok(paste) => match attach_mgr.write_composer(&attach_id, Bytes::from(paste)).await {
                    Ok(()) => ComposerReceipt { id: id.clone(), status: ComposerStatus::Delivered, detail: "Delivered to the terminal. Execution is not confirmed.".into() },
                    Err(status) => ComposerReceipt { id: id.clone(), status, detail: "Terminal delivery failed or could not be confirmed. Check the terminal before sending again.".into() },
                },
            };
                let _ = send_tx
                    .send(OutboundHubMessage::Json(MachineToHub::ComposerResult {
                        request_id,
                        receipt,
                    }))
                    .await;
            });
        }
        HubToMachine::AttachInput { attach_id, data } => {
            attach_mgr
                .write_input(&attach_id, Bytes::from(data.into_bytes()))
                .await;
        }
        HubToMachine::AttachResize {
            attach_id,
            cols,
            rows,
        } => {
            // Keep the tmux client PTY and tmux window at the same size.
            // Together with `window-size manual` in tmux.conf this is the
            // single source of truth for window sizing.
            if let Some(session_id) = attach_mgr.session_of(&attach_id).await {
                attach_mgr.resize(&attach_id, cols, rows).await;
                tracing::info!(
                    attach_id = %attach_id,
                    session_id = %session_id,
                    cols,
                    rows,
                    "AttachResize: resizing tmux window"
                );
                tmux_resize_window(&session_id, cols, rows);
                // Report what tmux did, not what was asked: a hub that
                // records the request draws every other client a window
                // it does not have, and fills the difference with dots.
                let (cols, rows) = tmux_window_size(&session_id).unwrap_or((cols, rows));
                pty.update_terminal_size(&session_id, cols, rows);
                let _ = send_tx
                    .send(OutboundHubMessage::Json(MachineToHub::TerminalResized {
                        terminal_id: session_id,
                        cols,
                        rows,
                    }))
                    .await;
            }
        }
        HubToMachine::AttachImagePaste {
            attach_id,
            data,
            mime,
            filename,
        } => {
            // Decode and save the image, then send the resulting bracketed
            // paste payload only through this attach's PTY. Writing through
            // both tmux send-keys and the attach would deliver the same image
            // path twice to clients that recognize pasted local images.
            if attach_mgr.session_of(&attach_id).await.is_some() {
                match handle_image_paste(&data, &mime, &filename) {
                    Ok(paste_str) => {
                        attach_mgr
                            .write_input(&attach_id, Bytes::from(paste_str.into_bytes()))
                            .await;
                    }
                    Err(e) => {
                        tracing::warn!("image_paste failed for attach {}: {}", attach_id, e);
                    }
                }
            }
        }
        HubToMachine::AttachUploadBegin {
            request_id,
            attach_id,
            upload_id,
            filename,
            mime: _,
            size,
        } => {
            let reply = if attach_mgr.session_of(&attach_id).await.is_none() {
                upload_not_found(request_id, upload_id)
            } else {
                match upload_mgr
                    .begin(&attach_id, &upload_id, &filename, size)
                    .await
                {
                    Ok(()) => MachineToHub::AttachUploadAck {
                        request_id,
                        upload_id,
                        received: 0,
                    },
                    Err((code, message)) => MachineToHub::AttachUploadError {
                        request_id,
                        upload_id,
                        code,
                        message,
                    },
                }
            };
            let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
        }
        HubToMachine::AttachUploadChunk {
            request_id,
            attach_id,
            upload_id,
            index,
            data,
        } => {
            let reply = if attach_mgr.session_of(&attach_id).await.is_none() {
                // The attach is gone; its partial file must not linger.
                upload_mgr.abort_attach(&attach_id).await;
                upload_not_found(request_id, upload_id)
            } else {
                match upload_mgr.chunk(&attach_id, &upload_id, index, &data).await {
                    Ok(received) => MachineToHub::AttachUploadAck {
                        request_id,
                        upload_id,
                        received,
                    },
                    Err((code, message)) => MachineToHub::AttachUploadError {
                        request_id,
                        upload_id,
                        code,
                        message,
                    },
                }
            };
            let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
        }
        HubToMachine::AttachUploadEnd {
            request_id,
            attach_id,
            upload_id,
        } => {
            let reply = if attach_mgr.session_of(&attach_id).await.is_none() {
                upload_mgr.abort_attach(&attach_id).await;
                upload_not_found(request_id, upload_id)
            } else {
                match upload_mgr.finish(&attach_id, &upload_id).await {
                    Ok((path, size)) => {
                        // Same single-channel paste as handle_image_paste.
                        let paste = format!("\x1b[200~{}\x1b[201~", attachment_path_text(&path));
                        attach_mgr
                            .write_input(&attach_id, Bytes::from(paste.into_bytes()))
                            .await;
                        MachineToHub::AttachUploadResult {
                            request_id,
                            upload_id,
                            path: path.to_string_lossy().into_owned(),
                            size,
                        }
                    }
                    Err((code, message)) => MachineToHub::AttachUploadError {
                        request_id,
                        upload_id,
                        code,
                        message,
                    },
                }
            };
            let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
        }
        HubToMachine::AttachUploadAbort {
            attach_id,
            upload_id,
        } => {
            upload_mgr.abort(&attach_id, &upload_id).await;
        }
        HubToMachine::AgentSessionStart {
            session_id,
            agent_kind,
            cwd,
            auto_run,
            resume_acp_session_id,
            model_id,
            initial_seq,
            mut env_vars,
            system_prompt_extra,
            sandbox,
        } => {
            inject_sandbox_api_url(&mut env_vars, sandbox.is_some(), hub_url);
            acp_manager
                .start_session(
                    session_id,
                    agent_kind,
                    cwd,
                    auto_run,
                    resume_acp_session_id,
                    model_id,
                    initial_seq.unwrap_or(0),
                    env_vars,
                    system_prompt_extra,
                    sandbox,
                )
                .await;
        }
        HubToMachine::AgentSessionPrompt {
            session_id,
            text,
            system_prompt_delta,
            checkpoint_key,
        } => {
            acp_manager
                .prompt(&session_id, text, system_prompt_delta, checkpoint_key)
                .await;
        }
        HubToMachine::CheckRewindCheckpoint {
            request_id,
            session_id,
            cwd,
            checkpoint_key,
        } => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let status = tokio::task::spawn_blocking(move || {
                    crate::git_checkpoint::check_turn_checkpoint(&cwd, &session_id, &checkpoint_key)
                })
                .await
                .unwrap_or_else(|e| crate::git_checkpoint::CheckpointAvailability {
                    available: false,
                    reason: Some(format!("checkpoint check task failed: {e}")),
                });
                let reply = MachineToHub::RewindCheckpointStatus {
                    request_id,
                    available: status.available,
                    reason: status.reason,
                };
                let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
            });
        }
        HubToMachine::RewindStructuredSession {
            request_id,
            session_id,
            agent_kind,
            cwd,
            provider_session_id,
            text,
            kept_user_turns,
            checkpoint_key,
            revert_files,
        } => {
            let acp_manager = acp_manager.clone();
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let reply = handle_rewind_structured_session(
                    acp_manager,
                    request_id.clone(),
                    session_id,
                    agent_kind,
                    cwd,
                    provider_session_id,
                    text,
                    kept_user_turns,
                    checkpoint_key,
                    revert_files,
                )
                .await
                .unwrap_or_else(|error| MachineToHub::AgentRewindError { request_id, error });
                let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
            });
        }
        HubToMachine::EmbedKitikAuthStatus {
            request_id,
            kitik_config_dir,
        } => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let req_id = request_id.clone();
                let reply = tokio::task::spawn_blocking(move || {
                    crate::kitik_auth::check_kitik_auth_status(request_id, &kitik_config_dir)
                })
                .await
                .unwrap_or_else(|e| MachineToHub::EmbedKitikAuthResult {
                    request_id: req_id,
                    ok: false,
                    authenticated: false,
                    user_code: None,
                    verification_url: None,
                    error: Some(format!("kitik auth status task failed: {e}")),
                });
                let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
            });
        }
        HubToMachine::EmbedKitikAuthStart {
            request_id,
            kitik_config_dir,
            server_url,
        } => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let reply =
                    crate::kitik_auth::start_kitik_auth(request_id, &kitik_config_dir, &server_url)
                        .await;
                let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
            });
        }
        HubToMachine::EmbedKitikAuthProvision {
            request_id,
            kitik_config_dir,
            server,
            tenant_id,
            access_token,
            refresh_token,
            access_expires_at,
            scopes,
            context_name,
        } => {
            let send_tx = send_tx.clone();
            tokio::spawn(async move {
                let req_id = request_id.clone();
                let reply = tokio::task::spawn_blocking(move || {
                    crate::kitik_auth::provision_kitik_credentials(
                        request_id,
                        &kitik_config_dir,
                        &server,
                        &tenant_id,
                        &access_token,
                        &refresh_token,
                        &access_expires_at,
                        &scopes,
                        context_name.as_deref(),
                    )
                })
                .await
                .unwrap_or_else(|e| MachineToHub::EmbedKitikAuthResult {
                    request_id: req_id,
                    ok: false,
                    authenticated: false,
                    user_code: None,
                    verification_url: None,
                    error: Some(format!("kitik auth provision task failed: {e}")),
                });
                let _ = send_tx.send(OutboundHubMessage::Json(reply)).await;
            });
        }
        HubToMachine::AgentSessionAnswer {
            session_id,
            request_id,
            option_id,
            text,
        } => {
            acp_manager
                .answer(&session_id, request_id, option_id, text)
                .await;
        }
        HubToMachine::AgentSessionCancel { session_id } => {
            acp_manager.cancel(&session_id).await;
        }
        HubToMachine::AgentSessionSetModel {
            session_id,
            model_id,
        } => {
            acp_manager.set_model(&session_id, model_id).await;
        }
        HubToMachine::AgentSessionKill { session_id } => {
            acp_manager.kill(&session_id).await;
        }
        HubToMachine::HibernateTerminal {
            request_id,
            terminal_id,
            require_idle,
        } => {
            let pty = pty.clone();
            let attach_mgr = attach_mgr.clone();
            let send_tx = send_tx.clone();
            let path_cache = transcript_path_cache.clone();
            let transcript_cmd_tx = transcript_cmd_tx.clone();
            tokio::spawn(async move {
                let attach_subscribers = attach_mgr.subscriber_count(&terminal_id).await;
                let last_human_input_ms = attach_mgr.last_typed_input(&terminal_id);
                let tid_for_blocking = terminal_id.clone();
                let result = tokio::task::spawn_blocking(move || {
                    pty.hibernate_terminal(
                        &tid_for_blocking,
                        require_idle,
                        attach_subscribers,
                        last_human_input_ms,
                    )
                })
                .await
                .unwrap_or_else(|e| Err(format!("hibernate task failed: {e}")));

                match result {
                    Ok(outcome) => {
                        path_cache.invalidate(&terminal_id);
                        let _ = transcript_cmd_tx.send(
                            crate::transcript_watcher::WatcherCommand::Invalidate {
                                terminal_id: terminal_id.clone(),
                            },
                        );
                        if !require_idle {
                            attach_mgr.close_session(&terminal_id).await;
                        }
                        let _ = send_tx
                            .send(OutboundHubMessage::Json(MachineToHub::TerminalHibernated {
                                request_id,
                                terminal_id,
                                resume_argv: outcome.resume_argv,
                                agent: outcome.agent,
                                session_id: outcome.session_id,
                                cwd: outcome.cwd,
                                cols: outcome.cols,
                                rows: outcome.rows,
                                freed_bytes: outcome.freed_bytes,
                            }))
                            .await;
                    }
                    Err(reason) => {
                        let _ = send_tx
                            .send(OutboundHubMessage::Json(
                                MachineToHub::TerminalHibernateRejected {
                                    request_id,
                                    terminal_id,
                                    reason,
                                },
                            ))
                            .await;
                    }
                }
            });
        }
        HubToMachine::WakeTerminal {
            request_id,
            terminal_id,
            cwd,
            cols,
            rows,
            resume_argv,
            agent,
            bot,
            manager,
            permission_mode,
            bot_name,
            bot_handle,
        } => {
            let pty = pty.clone();
            let send_tx = send_tx.clone();
            let path_cache = transcript_path_cache.clone();
            let transcript_cmd_tx = transcript_cmd_tx.clone();
            let mut signals_rx = agent_signals.subscribe();
            tokio::spawn(async move {
                let pty_for_wake = pty.clone();
                let tid_for_wake = terminal_id.clone();
                let wake_result = tokio::task::spawn_blocking(move || {
                    pty_for_wake.wake_terminal(
                        &tid_for_wake,
                        &cwd,
                        cols,
                        rows,
                        &resume_argv,
                        agent,
                        bot,
                        manager,
                        permission_mode,
                        bot_name,
                        bot_handle,
                    )
                })
                .await
                .unwrap_or_else(|e| Err(format!("wake task failed: {e}")));

                let plan = match wake_result {
                    Ok(plan) => plan,
                    Err(error) => {
                        let _ = send_tx
                            .send(OutboundHubMessage::Json(MachineToHub::TerminalWakeError {
                                request_id,
                                terminal_id,
                                error,
                            }))
                            .await;
                        return;
                    }
                };

                // Clear any cached pre-switch transcript path so AgentTranscript and
                // TranscriptWatcher never serve the previous engine's JSONL file after wake.
                path_cache.invalidate(&terminal_id);
                let _ = transcript_cmd_tx.send(
                    crate::transcript_watcher::WatcherCommand::Invalidate {
                        terminal_id: terminal_id.clone(),
                    },
                );

                let _ = send_tx
                    .send(OutboundHubMessage::Json(MachineToHub::TerminalWoke {
                        request_id,
                        terminal_id: terminal_id.clone(),
                    }))
                    .await;

                if let Some(cmd) = plan.launch_command {
                    if !cmd.is_empty() {
                        // Poll shell readiness in short 25ms steps (up to 450ms) instead of
                        // blindly sleeping 500ms before injecting the resume command.
                        let pty_write = pty.clone();
                        let tid_write = terminal_id.clone();
                        let cmd_with_cr = format!("{cmd}\r");
                        let _ = tokio::task::spawn_blocking(move || {
                            #[cfg(windows)]
                            pty_write.wait_for_shell_prompt(&tid_write, Duration::from_secs(30));
                            #[cfg(not(windows))]
                            {
                                let wait_until =
                                    std::time::Instant::now() + Duration::from_millis(450);
                                while std::time::Instant::now() < wait_until {
                                    if pty_write
                                        .sample_prompt_ready(&tid_write, false)
                                        .and_then(|s| s.screen)
                                        .is_some_and(|scr| !scr.trim().is_empty())
                                    {
                                        break;
                                    }
                                    std::thread::sleep(Duration::from_millis(25));
                                }
                            }
                            if let Err(err) =
                                pty_write.write_to_terminal(&tid_write, cmd_with_cr.as_bytes())
                            {
                                tracing::warn!(
                                    "failed to write wake command to {tid_write}: {err}"
                                );
                            }
                        })
                        .await;
                    }
                }

                // Prompt-Ready Gate: wait up to 28s for the resumed agent to be
                // ready for input before emitting TerminalPromptReady. Polls every
                // 200ms and evaluates immediately whenever `AgentSignal::Idle` arrives.
                let mut gate = crate::pty::PromptReadyGate::new();
                let mut saw_hook_idle = false;
                let mut sent_agent: Option<offdesk_protocol::RunAgent> = None;
                let mut sent_attention: Option<offdesk_protocol::TerminalAttention> = None;
                let deadline = tokio::time::Instant::now() + Duration::from_secs(28);
                let mut poll_tick = tokio::time::interval(Duration::from_millis(200));
                poll_tick.tick().await;

                loop {
                    let should_sample = tokio::select! {
                        _ = tokio::time::sleep_until(deadline) => {
                            tracing::warn!(
                                "wake prompt-ready gate timed out for terminal {}",
                                terminal_id
                            );
                            break;
                        }
                        sig = signals_rx.recv() => {
                            if let Ok(MachineToHub::AgentSignal {
                                terminal_id: sig_tid,
                                signal: offdesk_protocol::AgentSignal::Idle,
                                ..
                            }) = sig
                            {
                                if sig_tid == terminal_id {
                                    saw_hook_idle = true;
                                    // Only Claude short-circuits on `SessionStart` / `Idle` hook;
                                    // Antigravity & Codex must wait for regular 200ms TUI ticks
                                    // so an early `SessionStart` hook burst can't advance
                                    // `ready_streak` before the TUI input loop settles.
                                    plan.expected_agent == Some(offdesk_protocol::RunAgent::Claude)
                                } else {
                                    false
                                }
                            } else {
                                false
                            }
                        }
                        _ = poll_tick.tick() => {
                            while let Ok(sig) = signals_rx.try_recv() {
                                if let MachineToHub::AgentSignal {
                                    terminal_id: sig_tid,
                                    signal: offdesk_protocol::AgentSignal::Idle,
                                    ..
                                } = sig
                                {
                                    if sig_tid == terminal_id {
                                        saw_hook_idle = true;
                                    }
                                }
                            }
                            true
                        }
                    };
                    if !should_sample {
                        continue;
                    }
                    let pty_poll = pty.clone();
                    let tid_poll = terminal_id.clone();
                    let hook_idle = saw_hook_idle;
                    let sample = tokio::task::spawn_blocking(move || {
                        pty_poll.sample_prompt_ready(&tid_poll, hook_idle)
                    })
                    .await
                    .ok()
                    .flatten();
                    let Some(sample) = sample else {
                        break;
                    };
                    if let Some(detected) = sample.detected_agent {
                        if sent_agent != Some(detected) {
                            sent_agent = Some(detected);
                            let _ = send_tx
                                .send(OutboundHubMessage::Json(MachineToHub::TerminalAgent {
                                    terminal_id: terminal_id.clone(),
                                    agent: Some(detected),
                                }))
                                .await;
                        }
                    }
                    if sample.attention != sent_attention {
                        sent_attention = sample.attention;
                        let _ = send_tx
                            .send(OutboundHubMessage::Json(MachineToHub::TerminalAttention {
                                terminal_id: terminal_id.clone(),
                                attention: sample.attention,
                            }))
                            .await;
                    }
                    if gate.poll(plan.expected_agent, &sample) {
                        let _ = send_tx
                            .send(OutboundHubMessage::Json(
                                MachineToHub::TerminalPromptReady {
                                    terminal_id: terminal_id.clone(),
                                },
                            ))
                            .await;
                        break;
                    }
                }
            });
        }
    }
}

/// Run the unified bounded incremental `TranscriptWatcher` for this Hub connection.
/// On Linux, uses zero-dependency kernel `inotify` (`AsyncFd`) for `< 2ms` instant
/// wakeups on JSONL appends with a 2s safety fallback tick (8x fewer idle `stat()`
/// syscalls); falls back to 250ms metadata polling on other platforms.
fn spawn_transcript_watcher_task(
    pty: Arc<PtyManager>,
    send_tx: mpsc::Sender<OutboundHubMessage>,
    path_cache: Arc<crate::transcript_watcher::TranscriptPathCache>,
    mut cmd_rx: mpsc::UnboundedReceiver<crate::transcript_watcher::WatcherCommand>,
) -> tokio::task::JoinHandle<()> {
    use crate::transcript_watcher::{TranscriptWatcher, WatcherCommand, POLL_INTERVAL};
    tokio::spawn(async move {
        let watcher = Arc::new(std::sync::Mutex::new(TranscriptWatcher::new(path_cache)));
        #[cfg(target_os = "linux")]
        let mut inotify = crate::transcript_watcher::linux_inotify::LinuxFileWatcher::new().ok();
        #[cfg(target_os = "linux")]
        let poll_dur = if inotify.is_some() {
            crate::transcript_watcher::LINUX_FALLBACK_POLL_INTERVAL
        } else {
            POLL_INTERVAL
        };
        #[cfg(not(target_os = "linux"))]
        let poll_dur = POLL_INTERVAL;

        let mut interval = tokio::time::interval(poll_dur);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            #[cfg(target_os = "linux")]
            let trigger_poll = {
                let wait_inotify = async {
                    match inotify.as_ref() {
                        Some(w) => w.wait_event().await.is_ok(),
                        None => std::future::pending::<bool>().await,
                    }
                };
                tokio::select! {
                    Some(cmd) = cmd_rx.recv() => {
                        match cmd {
                            WatcherCommand::Subscribe { terminal_id, after } => {
                                let w = watcher.clone();
                                let p = pty.clone();
                                let reply = tokio::task::spawn_blocking(move || {
                                    let mut guard = w.lock().unwrap();
                                    let msg = guard.subscribe_catchup(&p, &terminal_id, after.as_deref());
                                    let paths = guard.watched_paths();
                                    (msg, paths)
                                })
                                .await;
                                if let Ok((msg, paths)) = reply {
                                    if let Some(ref mut w) = inotify {
                                        w.sync_paths(&paths);
                                    }
                                    if send_tx.send(OutboundHubMessage::Json(msg)).await.is_err() {
                                        break;
                                    }
                                }
                            }
                            WatcherCommand::Unsubscribe { terminal_id } => {
                                if let Ok(mut guard) = watcher.lock() {
                                    guard.set_subscribed(terminal_id, false);
                                }
                            }
                            WatcherCommand::Invalidate { terminal_id } => {
                                if let Ok(mut guard) = watcher.lock() {
                                    guard.invalidate(&terminal_id);
                                    let paths = guard.watched_paths();
                                    if let Some(ref mut w) = inotify {
                                        w.sync_paths(&paths);
                                    }
                                }
                            }
                        }
                        false
                    }
                    ok = wait_inotify => ok,
                    _ = interval.tick() => true,
                }
            };

            #[cfg(not(target_os = "linux"))]
            let trigger_poll = tokio::select! {
                Some(cmd) = cmd_rx.recv() => {
                    match cmd {
                        WatcherCommand::Subscribe { terminal_id, after } => {
                            let w = watcher.clone();
                            let p = pty.clone();
                            let reply = tokio::task::spawn_blocking(move || {
                                let mut guard = w.lock().unwrap();
                                guard.subscribe_catchup(&p, &terminal_id, after.as_deref())
                            })
                            .await;
                            if let Ok(msg) = reply {
                                if send_tx.send(OutboundHubMessage::Json(msg)).await.is_err() {
                                    break;
                                }
                            }
                        }
                        WatcherCommand::Unsubscribe { terminal_id } => {
                            if let Ok(mut guard) = watcher.lock() {
                                guard.set_subscribed(terminal_id, false);
                            }
                        }
                        WatcherCommand::Invalidate { terminal_id } => {
                            if let Ok(mut guard) = watcher.lock() {
                                guard.invalidate(&terminal_id);
                            }
                        }
                    }
                    false
                }
                _ = interval.tick() => true,
            };

            if !trigger_poll {
                continue;
            }

            let w = watcher.clone();
            let p = pty.clone();
            let polled = tokio::task::spawn_blocking(move || {
                let mut guard = w.lock().unwrap();
                let deltas = guard.sync_and_poll(&p);
                let paths = guard.watched_paths();
                (deltas, paths)
            })
            .await;
            if let Ok((deltas, paths)) = polled {
                #[cfg(target_os = "linux")]
                if let Some(ref mut w) = inotify {
                    w.sync_paths(&paths);
                }
                #[cfg(not(target_os = "linux"))]
                let _ = paths;
                for delta in deltas {
                    if send_tx
                        .send(OutboundHubMessage::Json(delta.into_machine_msg()))
                        .await
                        .is_err()
                    {
                        return;
                    }
                }
            }
        }
    })
}

/// Process-name fallback for the periodic title task. `None` (and empty)
/// means "nothing worth reporting" — an empty title update would only flip
/// the hub-side title_source and storm TerminalUpdated events.
fn fallback_title(process_name: Option<String>) -> Option<(String, TerminalTitleSource)> {
    process_name
        .filter(|name| !name.is_empty())
        .map(|name| (name, TerminalTitleSource::Process))
}

/// When a terminal was last active, for the "recent" order: when someone
/// typed into it, or its output (`output_ms`, tmux's time without a viewer's
/// repaint). Claude Code and Codex print without working (a hint, a recap,
/// their status line), so for them (`agent_working` is their screen read)
/// only a turn in progress counts, as the poll's time. The first report
/// takes the output time as it is, so a terminal starts where tmux has it.
fn terminal_activity(
    last_sent: Option<i64>,
    output_ms: Option<i64>,
    agent_working: Option<bool>,
    typed_ms: Option<i64>,
    now_ms: i64,
) -> Option<i64> {
    let Some(last_sent) = last_sent else {
        return output_ms.max(typed_ms);
    };
    let own = match agent_working {
        Some(working) => working.then_some(now_ms),
        None => output_ms,
    };
    own.max(typed_ms.filter(|at| *at > last_sent))
}

/// The activity time to report for a terminal, if any: the first one seen,
/// then only once it has moved by `TERMINAL_ACTIVITY_STEP_MS`, so a terminal
/// streaming output reports every 30 seconds rather than every poll.
fn activity_to_report(last_sent: Option<i64>, current: Option<i64>) -> Option<i64> {
    let current = current?;
    match last_sent {
        Some(last) if (current - last).abs() < offdesk_protocol::TERMINAL_ACTIVITY_STEP_MS => None,
        _ => Some(current),
    }
}

/// The last message time to report for a terminal, if any: the first one seen and any new
/// one, but a conversation in full flow only every `TERMINAL_ACTIVITY_STEP_MS` (the hub
/// writes each to SQLite). Its final message is reported once that long has passed.
fn last_message_to_report(
    last_sent: Option<i64>,
    current: Option<i64>,
    now_ms: i64,
) -> Option<i64> {
    let current = current?;
    let step = offdesk_protocol::TERMINAL_ACTIVITY_STEP_MS;
    match last_sent {
        Some(last) if current <= last => None,
        Some(last) if current - last < step && now_ms - current < step => None,
        _ => Some(current),
    }
}

fn prepare_composer(message: &offdesk_protocol::ComposerMessage) -> Result<String, String> {
    use std::io::Write;
    message.validate()?;
    let mut decoded = Vec::new();
    let mut total = 0;
    for attachment in &message.attachments {
        use base64::Engine;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(&attachment.data)
            .map_err(|_| "A file is incomplete or invalid. Attach it again.".to_string())?;
        total += bytes.len();
        if total > offdesk_protocol::composer::MAX_COMPOSER_ATTACHMENT_BYTES {
            return Err("Files exceed 20 MB".into());
        }
        decoded.push(bytes);
    }
    let mut text = message.text.replace("\r\n", "\n").replace('\r', "\n");
    if !decoded.is_empty() {
        let dir = std::env::temp_dir().join(format!("offdesk-composer-{}", uuid::Uuid::new_v4()));
        let mut builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder
            .create(&dir)
            .map_err(|e| format!("Could not save attachments: {e}"))?;
        let saved = (|| -> Result<(), String> {
            for (index, bytes) in decoded.iter().enumerate() {
                let ext = match message.attachments[index].mime.as_str() {
                    "image/jpeg" => "jpg",
                    "image/webp" => "webp",
                    "image/gif" => "gif",
                    "image/png" => "png",
                    _ => "bin",
                };
                let name = message.attachments[index]
                    .filename
                    .as_deref()
                    .map(safe_attachment_name)
                    .unwrap_or_else(|| format!("image-{index}.{ext}"));
                let path = dir.join(format!("{index}-{name}"));
                let mut file = std::fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&path)
                    .map_err(|e| e.to_string())?;
                file.write_all(bytes).map_err(|e| e.to_string())?;
                if !text.is_empty() {
                    text.push('\n');
                }
                text.push_str(&attachment_path_text(&path));
            }
            Ok(())
        })();
        if let Err(error) = saved {
            let _ = std::fs::remove_dir_all(&dir);
            return Err(error);
        }
    }
    Ok(format!("\x1b[200~{text}\x1b[201~"))
}

fn upload_not_found(request_id: String, upload_id: String) -> MachineToHub {
    MachineToHub::AttachUploadError {
        request_id,
        upload_id,
        code: offdesk_protocol::UploadErrorCode::NotFound,
        message: "Terminal attach is gone".into(),
    }
}

pub(crate) fn safe_attachment_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base.chars().filter(|c| !c.is_control()).take(180).collect();
    let cleaned = cleaned.trim_start_matches('.').trim();
    if cleaned.is_empty() {
        "attachment.bin".into()
    } else {
        cleaned.into()
    }
}

pub(crate) fn attachment_path_text(path: &std::path::Path) -> String {
    let text = path.to_string_lossy();
    if text
        .chars()
        .all(|c| c.is_alphanumeric() || matches!(c, '/' | '_' | '-' | '.'))
    {
        text.into_owned()
    } else {
        format!("'{}'", text.replace('\'', "'\\''"))
    }
}

/// Largest upload (pasted attachment or browser upload) the node will save.
pub(crate) const MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024;

/// A new, empty `offdesk-upload-<uuid>` directory under the temp dir, mode
/// 0o700 so other local users cannot read or pre-create anything inside it.
pub(crate) fn create_private_upload_dir() -> std::io::Result<std::path::PathBuf> {
    let dir = std::env::temp_dir().join(format!("offdesk-upload-{}", uuid::Uuid::new_v4()));
    let mut builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(&dir)?;
    Ok(dir)
}

/// Save `files` (name, bytes) into one fresh private directory and return
/// their paths in order. Each call has a unique 0o700 directory: never trust
/// a client path, overwrite an existing file, or follow a pre-created
/// temporary symlink. A name used twice gets its index as a prefix. The
/// files stay on disk; the caller decides when they are no longer needed.
pub(crate) fn save_upload_files(
    files: &[(&str, &[u8])],
) -> Result<Vec<std::path::PathBuf>, String> {
    use std::io::Write;
    let dir = create_private_upload_dir().map_err(|e| format!("Could not save attachment: {e}"))?;
    let result = (|| -> Result<Vec<std::path::PathBuf>, String> {
        let mut used = std::collections::HashSet::new();
        let mut paths = Vec::new();
        for (index, (name, data)) in files.iter().enumerate() {
            let mut name = safe_attachment_name(name);
            if !used.insert(name.clone()) {
                name = format!("{index}-{name}");
            }
            let path = dir.join(name);
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&path)
                .map_err(|e| format!("Could not create attachment: {e}"))?;
            file.write_all(data)
                .map_err(|e| format!("Could not write attachment: {e}"))?;
            paths.push(path);
        }
        Ok(paths)
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&dir);
    }
    result
}

fn handle_image_paste(base64_data: &str, _mime: &str, filename: &str) -> Result<String, String> {
    use base64::Engine;
    if base64_data.len() > MAX_UPLOAD_BYTES * 4 / 3 + 16 {
        return Err("File exceeds 25 MB".into());
    }
    let data = base64::engine::general_purpose::STANDARD
        .decode(base64_data)
        .map_err(|e| format!("Base64 decode failed: {e}"))?;
    if data.len() > MAX_UPLOAD_BYTES {
        return Err("File exceeds 25 MB".into());
    }
    let paths = save_upload_files(&[(filename, &data)])?;
    Ok(format!(
        "\x1b[200~{}\x1b[201~",
        attachment_path_text(&paths[0])
    ))
}

fn read_directory(path: &str, show_hidden: bool) -> Result<Vec<DirEntry>, String> {
    let entries =
        std::fs::read_dir(path).map_err(|e| format!("Failed to read directory: {}", e))?;
    let git_map = crate::fs_ops::collect_dir_git_status(std::path::Path::new(path));

    let mut result: Vec<DirEntry> = entries
        .filter_map(|entry| {
            let entry = entry.ok()?;
            let name = entry.file_name().to_string_lossy().to_string();
            if !show_hidden && name.starts_with('.') {
                return None;
            }
            let path = entry.path().to_string_lossy().to_string();
            // Follow symlinks for the type so a link to a directory is
            // browsable; fall back to the link's own type when it dangles.
            let meta = std::fs::metadata(entry.path()).ok();
            let is_dir = match &meta {
                Some(m) => m.is_dir(),
                None => entry.file_type().ok()?.is_dir(),
            };
            let size = meta.as_ref().filter(|m| m.is_file()).map(|m| m.len());
            let modified_ms = meta
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64);
            let git_status = git_map.get(&name).cloned();
            Some(DirEntry {
                name,
                path,
                is_dir,
                size,
                modified_ms,
                git_status,
            })
        })
        .collect();

    result.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.cmp(&b.name)));
    Ok(result)
}

struct FsReadOk {
    name: String,
    path: String,
    mime: String,
    size: u64,
    data_base64: String,
    sha256: String,
}

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::Digest;
    hex::encode(sha2::Sha256::digest(bytes))
}

struct FsReadFail {
    code: offdesk_protocol::FsReadErrorCode,
    message: String,
    size: Option<u64>,
    path: Option<String>,
}

impl FsReadFail {
    fn new(code: offdesk_protocol::FsReadErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            size: None,
            path: None,
        }
    }

    fn from_io(error: &std::io::Error, path: &str) -> Self {
        use offdesk_protocol::FsReadErrorCode as Code;
        let code = match error.kind() {
            std::io::ErrorKind::NotFound => Code::NotFound,
            std::io::ErrorKind::PermissionDenied => Code::PermissionDenied,
            _ => Code::Io,
        };
        Self::new(code, format!("{path}: {error}"))
    }
}

/// `~`, `~/x`, absolute, or relative-to-`cwd`.
fn resolve_read_path(path: &str, cwd: Option<&str>) -> Result<std::path::PathBuf, FsReadFail> {
    use std::path::{Path, PathBuf};
    if path.is_empty() {
        return Err(FsReadFail::new(
            offdesk_protocol::FsReadErrorCode::NotFound,
            "Empty path",
        ));
    }
    let expanded = expand_tilde(path);
    let p = Path::new(&expanded);
    if p.is_absolute() {
        return Ok(p.to_path_buf());
    }
    match cwd {
        Some(cwd) if !cwd.is_empty() => {
            let base = PathBuf::from(expand_tilde(cwd));
            Ok(base.join(p))
        }
        _ => Err(FsReadFail::new(
            offdesk_protocol::FsReadErrorCode::Io,
            format!("Relative path {path} needs a working directory"),
        )),
    }
}

fn guess_mime(path: &std::path::Path) -> String {
    mime_guess::from_path(path)
        .first_or_octet_stream()
        .essence_str()
        .to_string()
}

async fn read_file_for_hub(path: &str, cwd: Option<&str>) -> Result<FsReadOk, FsReadFail> {
    use offdesk_protocol::{FsReadErrorCode as Code, FS_READ_MAX_BYTES};
    let candidate = resolve_read_path(path, cwd)?;
    let resolved = tokio::fs::canonicalize(&candidate)
        .await
        .map_err(|e| FsReadFail::from_io(&e, &candidate.to_string_lossy()))?;
    let resolved_str = resolved.to_string_lossy().to_string();
    let meta = tokio::fs::metadata(&resolved)
        .await
        .map_err(|e| FsReadFail::from_io(&e, &resolved_str))?;
    if meta.is_dir() {
        let mut fail = FsReadFail::new(Code::IsDirectory, format!("{resolved_str} is a directory"));
        fail.path = Some(resolved_str);
        return Err(fail);
    }
    if !meta.is_file() {
        return Err(FsReadFail::new(
            Code::Io,
            format!("{resolved_str} is not a regular file"),
        ));
    }
    if meta.len() > FS_READ_MAX_BYTES {
        let mut fail = FsReadFail::new(
            Code::TooLarge,
            format!(
                "{resolved_str} is {} bytes; the limit is {FS_READ_MAX_BYTES}",
                meta.len()
            ),
        );
        fail.size = Some(meta.len());
        fail.path = Some(resolved_str);
        return Err(fail);
    }
    // Bound the read too, in case the file grew after the stat.
    use tokio::io::AsyncReadExt;
    let file = tokio::fs::File::open(&resolved)
        .await
        .map_err(|e| FsReadFail::from_io(&e, &resolved_str))?;
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(FS_READ_MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|e| FsReadFail::from_io(&e, &resolved_str))?;
    if bytes.len() as u64 > FS_READ_MAX_BYTES {
        let mut fail = FsReadFail::new(
            Code::TooLarge,
            format!("{resolved_str} is larger than {FS_READ_MAX_BYTES} bytes"),
        );
        fail.path = Some(resolved_str);
        return Err(fail);
    }
    let size = bytes.len() as u64;
    let name = resolved
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| resolved_str.clone());
    // Encoding and hashing 20 MiB is CPU work; keep it off the async workers.
    let (data_base64, sha256) = tokio::task::spawn_blocking(move || {
        use base64::Engine;
        (
            base64::engine::general_purpose::STANDARD.encode(&bytes),
            sha256_hex(&bytes),
        )
    })
    .await
    .map_err(|e| FsReadFail::new(Code::Io, format!("Encoding failed: {e}")))?;
    Ok(FsReadOk {
        mime: guess_mime(&resolved),
        name,
        path: resolved_str,
        size,
        data_base64,
        sha256,
    })
}

struct FsWriteOk {
    path: String,
    size: u64,
    sha256: String,
}

struct FsWriteFail {
    code: offdesk_protocol::FsWriteErrorCode,
    message: String,
    sha256: Option<String>,
}

impl FsWriteFail {
    fn new(code: offdesk_protocol::FsWriteErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            sha256: None,
        }
    }

    fn from_io(error: &std::io::Error, path: &str) -> Self {
        use offdesk_protocol::FsWriteErrorCode as Code;
        let code = match error.kind() {
            std::io::ErrorKind::NotFound => Code::NotFound,
            std::io::ErrorKind::PermissionDenied => Code::PermissionDenied,
            _ => Code::Io,
        };
        Self::new(code, format!("{path}: {error}"))
    }
}

/// UTF-8 without NUL bytes: what the app's text editor can round-trip.
fn is_editable_text(bytes: &[u8]) -> bool {
    !bytes.contains(&0) && std::str::from_utf8(bytes).is_ok()
}

/// Replace an existing text file from the app's editor. Only files that
/// exist and are text, and only while they still hold what the editor read
/// (`base_sha256`): a newer change on the machine is never overwritten. The
/// new content goes to a temporary file beside it, with the file's
/// permissions, and is renamed over it, so a reader never sees half a file.
async fn write_file_for_hub(
    path: &str,
    data_base64: &str,
    base_sha256: &str,
) -> Result<FsWriteOk, FsWriteFail> {
    use offdesk_protocol::{FsWriteErrorCode as Code, FS_READ_MAX_BYTES};
    let expanded = expand_tilde(path);
    if !std::path::Path::new(&expanded).is_absolute() {
        return Err(FsWriteFail::new(
            Code::Io,
            format!("{path} is not an absolute path"),
        ));
    }
    let data = {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD
            .decode(data_base64)
            .map_err(|e| FsWriteFail::new(Code::Io, format!("Bad content: {e}")))?
    };
    if data.len() as u64 > FS_READ_MAX_BYTES {
        return Err(FsWriteFail::new(
            Code::TooLarge,
            format!(
                "The new content is {} bytes; the limit is {FS_READ_MAX_BYTES}",
                data.len()
            ),
        ));
    }
    if !is_editable_text(&data) {
        return Err(FsWriteFail::new(
            Code::NotText,
            "The new content is not UTF-8 text",
        ));
    }
    // A symlink is followed: the file it points to changes, the link stays.
    let resolved = tokio::fs::canonicalize(&expanded)
        .await
        .map_err(|e| FsWriteFail::from_io(&e, &expanded))?;
    let resolved_str = resolved.to_string_lossy().to_string();
    let meta = tokio::fs::metadata(&resolved)
        .await
        .map_err(|e| FsWriteFail::from_io(&e, &resolved_str))?;
    if meta.is_dir() {
        return Err(FsWriteFail::new(
            Code::IsDirectory,
            format!("{resolved_str} is a directory"),
        ));
    }
    if !meta.is_file() {
        return Err(FsWriteFail::new(
            Code::Io,
            format!("{resolved_str} is not a regular file"),
        ));
    }
    if meta.len() > FS_READ_MAX_BYTES {
        return Err(FsWriteFail::new(
            Code::TooLarge,
            format!("{resolved_str} is larger than {FS_READ_MAX_BYTES} bytes"),
        ));
    }
    let current = tokio::fs::read(&resolved)
        .await
        .map_err(|e| FsWriteFail::from_io(&e, &resolved_str))?;
    if !is_editable_text(&current) {
        return Err(FsWriteFail::new(
            Code::NotText,
            format!("{resolved_str} is not UTF-8 text"),
        ));
    }
    let current_sha256 = sha256_hex(&current);
    if !current_sha256.eq_ignore_ascii_case(base_sha256) {
        let mut fail = FsWriteFail::new(
            Code::Conflict,
            format!("{resolved_str} changed on the machine since it was opened"),
        );
        fail.sha256 = Some(current_sha256);
        return Err(fail);
    }

    let dir = resolved.parent().ok_or_else(|| {
        FsWriteFail::new(Code::Io, format!("{resolved_str} has no parent directory"))
    })?;
    let name = resolved
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let temp = dir.join(format!(".{name}.offdesk-{}.tmp", uuid::Uuid::new_v4()));
    let temp_str = temp.to_string_lossy().to_string();
    let written = async {
        use tokio::io::AsyncWriteExt;
        let mut file = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .await?;
        file.write_all(&data).await?;
        file.sync_all().await?;
        drop(file);
        tokio::fs::set_permissions(&temp, meta.permissions()).await?;
        tokio::fs::rename(&temp, &resolved).await
    }
    .await;
    if let Err(e) = written {
        let _ = tokio::fs::remove_file(&temp).await;
        return Err(FsWriteFail::from_io(&e, &temp_str));
    }
    Ok(FsWriteOk {
        size: data.len() as u64,
        sha256: sha256_hex(&data),
        path: resolved_str,
    })
}

#[allow(clippy::too_many_arguments)]
async fn handle_rewind_structured_session(
    acp_manager: Arc<AcpManager>,
    request_id: String,
    session_id: String,
    agent_kind: offdesk_protocol::AgentKind,
    cwd: String,
    provider_session_id: Option<String>,
    text: String,
    kept_user_turns: u32,
    checkpoint_key: Option<String>,
    revert_files: bool,
) -> Result<MachineToHub, String> {
    use crate::agent_transcript::Format;
    use offdesk_protocol::AgentKind;

    let expanded_cwd = expand_tilde(&cwd);
    let clean_checkpoint_key = checkpoint_key
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty());

    // Step (a): If `revert_files` is requested, preflight-check git checkpoint availability
    // FIRST (or Claude native file-history fallback when non-git / no-checkpoint) before
    // killing the actor or mutating anything.
    let mut git_checkpoint_available = false;
    let mut use_claude_native_revert = false;

    if revert_files {
        let git_status = if let Some(ref key) = clean_checkpoint_key {
            let cwd_check = expanded_cwd.clone();
            let sid_check = session_id.clone();
            let key_check = key.clone();
            tokio::task::spawn_blocking(move || {
                crate::git_checkpoint::check_turn_checkpoint(&cwd_check, &sid_check, &key_check)
            })
            .await
            .map_err(|e| format!("checkpoint preflight task failed: {e}"))?
        } else {
            crate::git_checkpoint::CheckpointAvailability {
                available: false,
                reason: Some("no_checkpoint".to_string()),
            }
        };

        if git_status.available {
            git_checkpoint_available = true;
        } else {
            let reason = git_status.reason.as_deref().unwrap_or("no_checkpoint");
            // Allow Claude native file-history snapshot fallback when non-git or no git checkpoint.
            let can_try_claude_native = agent_kind == AgentKind::Claude
                && reason != "git_locked"
                && provider_session_id.as_deref().is_some_and(|s| !s.trim().is_empty());

            if can_try_claude_native {
                let cwd_check = expanded_cwd.clone();
                let psid = provider_session_id.clone().unwrap_or_default();
                let text_check = text.clone();
                let native_ok = tokio::task::spawn_blocking(move || -> bool {
                    let Some(_claude_home) = crate::agent_transcript::claude_home() else {
                        return false;
                    };
                    let Some(path) =
                        crate::agent_rewind::find_session_file_by_id(Format::Claude, &cwd_check, &psid)
                    else {
                        return false;
                    };
                    let Ok(content) = std::fs::read(&path) else {
                        return false;
                    };
                    crate::agent_rewind::session_id_of(Format::Claude, &path, &content).is_some()
                        && crate::agent_rewind::find_cut_by_turn_index(
                            Format::Claude,
                            &content,
                            kept_user_turns,
                            &text_check,
                        )
                        .is_ok()
                })
                .await
                .unwrap_or(false);
                if native_ok {
                    use_claude_native_revert = true;
                }
            }

            if !use_claude_native_revert {
                let err_msg = match reason {
                    "git_locked" => {
                        "git_locked: 仓库存在 .git/index.lock，暂无法撤销文件改动".to_string()
                    }
                    "not_git_repo" => {
                        "not_git_repo: 当前目录不是 Git 仓库，无法撤销文件改动".to_string()
                    }
                    _ => "no_checkpoint: 未找到该轮次的文件检查点，无法撤销文件改动".to_string(),
                };
                return Err(err_msg);
            }
        }
    }

    // Step (b): Stop any running actor and wait briefly so no child process races with
    // transcript forking or file restore.
    acp_manager
        .kill_and_wait(&session_id, Duration::from_secs(3))
        .await;

    // Step (c): Engine context rewind (+ optional Claude native file revert fallback).
    let cwd_for_rewind = expanded_cwd.clone();
    let psid_for_rewind = provider_session_id.clone();
    let text_for_rewind = text.clone();
    let (new_provider_session_id, portable, mut files_restored) =
        tokio::task::spawn_blocking(move || -> Result<(Option<String>, bool, bool), String> {
            match agent_kind {
                AgentKind::Claude => {
                    let source_path = psid_for_rewind
                        .as_deref()
                        .filter(|s| !s.trim().is_empty())
                        .and_then(|psid| {
                            crate::agent_rewind::find_session_file_by_id(
                                Format::Claude,
                                &cwd_for_rewind,
                                psid,
                            )
                        });

                    if kept_user_turns == 0 {
                        let mut restored = false;
                        if use_claude_native_revert {
                            let path = source_path.ok_or_else(|| {
                                "找不到 Claude 会话文件，无法撤销文件改动".to_string()
                            })?;
                            let claude_home = crate::agent_transcript::claude_home()
                                .ok_or_else(|| "找不到 Claude 配置目录".to_string())?;
                            let content = std::fs::read(&path)
                                .map_err(|e| format!("读不到 Claude 会话文件：{e}"))?;
                            let old_id = crate::agent_rewind::session_id_of(
                                Format::Claude,
                                &path,
                                &content,
                            )
                            .ok_or_else(|| "认不出 Claude 会话文件".to_string())?;
                            let cut = crate::agent_rewind::find_cut_by_turn_index(
                                Format::Claude,
                                &content,
                                0,
                                &text_for_rewind,
                            )?;
                            crate::agent_rewind::revert_claude_files_since_cut(
                                &content,
                                cut,
                                &old_id,
                                &claude_home,
                                Some(std::path::Path::new(&cwd_for_rewind)),
                            )?;
                            restored = true;
                        }
                        return Ok((None, false, restored));
                    }

                    if let Some(path) = source_path {
                        match crate::agent_rewind::rewind_file_by_turn_index(
                            Format::Claude,
                            &path,
                            kept_user_turns,
                            &text_for_rewind,
                        ) {
                            Ok(rewound) => {
                                let mut restored = false;
                                if use_claude_native_revert {
                                    let claude_home = crate::agent_transcript::claude_home()
                                        .ok_or_else(|| "找不到 Claude 配置目录".to_string())?;
                                    let content = std::fs::read(&path)
                                        .map_err(|e| format!("读不到 Claude 会话文件：{e}"))?;
                                    let old_id = crate::agent_rewind::session_id_of(
                                        Format::Claude,
                                        &path,
                                        &content,
                                    )
                                    .ok_or_else(|| "认不出 Claude 会话文件".to_string())?;
                                    let cut = crate::agent_rewind::find_cut_by_turn_index(
                                        Format::Claude,
                                        &content,
                                        kept_user_turns,
                                        &text_for_rewind,
                                    )?;
                                    crate::agent_rewind::revert_claude_files_since_cut(
                                        &content,
                                        cut,
                                        &old_id,
                                        &claude_home,
                                        Some(std::path::Path::new(&cwd_for_rewind)),
                                    )?;
                                    restored = true;
                                }
                                let new_id = rewound.path.as_ref().map(|_| rewound.session_id);
                                return Ok((new_id, false, restored));
                            }
                            Err(err) => {
                                if use_claude_native_revert {
                                    return Err(err);
                                }
                                tracing::warn!(
                                    "Claude structured rewind file cut failed, falling back to portable rewind: {err}"
                                );
                            }
                        }
                    } else if use_claude_native_revert {
                        return Err("找不到 Claude 会话文件，无法撤销文件改动".to_string());
                    }

                    Ok((None, true, false))
                }
                AgentKind::Codex => {
                    if kept_user_turns == 0 {
                        return Ok((None, false, false));
                    }
                    if let Some(path) = psid_for_rewind
                        .as_deref()
                        .filter(|s| !s.trim().is_empty())
                        .and_then(|psid| {
                            crate::agent_rewind::find_session_file_by_id(
                                Format::Codex,
                                &cwd_for_rewind,
                                psid,
                            )
                        })
                    {
                        match crate::agent_rewind::rewind_file_by_turn_index(
                            Format::Codex,
                            &path,
                            kept_user_turns,
                            &text_for_rewind,
                        ) {
                            Ok(rewound) => {
                                let new_id = rewound.path.as_ref().map(|_| rewound.session_id);
                                return Ok((new_id, false, false));
                            }
                            Err(err) => {
                                tracing::warn!(
                                    "Codex structured rewind file cut failed, falling back to portable rewind: {err}"
                                );
                            }
                        }
                    }
                    Ok((None, true, false))
                }
                AgentKind::Antigravity | AgentKind::Grok | AgentKind::Kimi => {
                    Ok((None, true, false))
                }
            }
        })
        .await
        .map_err(|e| format!("structured rewind task failed: {e}"))??;

    // Step (d): Restore pre-turn git workspace checkpoint if requested and available.
    if revert_files && git_checkpoint_available {
        let key = clean_checkpoint_key
            .ok_or_else(|| "no_checkpoint: missing checkpoint key".to_string())?;
        let cwd_restore = expanded_cwd.clone();
        let sid_restore = session_id.clone();
        tokio::task::spawn_blocking(move || {
            crate::git_checkpoint::restore_turn_checkpoint(&cwd_restore, &sid_restore, &key)
        })
        .await
        .map_err(|e| format!("git restore task failed: {e}"))??;
        files_restored = true;
    }

    // Step (e): Reply with StructuredSessionRewound.
    Ok(MachineToHub::StructuredSessionRewound {
        request_id,
        session_id,
        new_provider_session_id,
        portable,
        files_restored,
    })
}

pub(crate) fn expand_tilde(path: &str) -> String {
    if path.starts_with("~/") || path == "~" {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/".to_string());
        path.replacen('~', &home, 1)
    } else {
        path.to_string()
    }
}

fn dirs_home() -> String {
    std::env::var("HOME").unwrap_or_else(|_| "/".to_string())
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn a_hub_that_never_answers_the_handshake_times_out() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/ws/machine", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (_held_open, _) = listener.accept().await.unwrap();
            std::future::pending::<()>().await;
        });

        let result = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            super::open_hub_socket(&url, std::time::Duration::from_millis(200)),
        )
        .await
        .expect("the handshake timeout should fire");

        assert!(result.unwrap_err().contains("timed out"));
        server.abort();
    }

    #[test]
    fn reconnect_backs_off_and_only_a_stable_connection_resets_it() {
        use super::{Attempt, ReconnectBackoff};
        use std::time::Duration;
        let ms = Duration::from_millis;
        let mut backoff = ReconnectBackoff::new();
        for expected in [500, 1000, 2000, 3000, 3000] {
            assert_eq!(backoff.delay(Attempt::Failed), ms(expected));
        }
        let stable = Attempt::Dropped(Duration::from_secs(60));
        assert_eq!(backoff.delay(stable), ms(500));
        for expected in [500, 1000, 2000] {
            assert_eq!(backoff.delay(Attempt::Failed), ms(expected));
        }

        // Authenticating and dropping at once, over and over, does not hot-loop.
        backoff.delay(stable);
        let flap = Attempt::Dropped(ms(10));
        for expected in [500, 1000, 2000, 3000, 3000] {
            assert_eq!(backoff.delay(flap), ms(expected));
        }

        let mut backoff = ReconnectBackoff::new();
        assert_eq!(backoff.delay(Attempt::Rejected), ms(3000));
        assert_eq!(backoff.delay(Attempt::Rejected), ms(3000));
    }

    use super::*;

    #[test]
    fn composer_prepares_all_images_before_terminal_input() {
        let message = offdesk_protocol::ComposerMessage {
            id: uuid::Uuid::new_v4().to_string(),
            text: "第一行\r\n第二行".into(),
            attachments: vec![offdesk_protocol::ComposerAttachment {
                mime: "image/png".into(),
                filename: None,
                data: "b2ZmZGVzaw==".into(),
            }],
        };
        let paste = prepare_composer(&message).unwrap();
        assert!(paste.starts_with("\x1b[200~第一行\n第二行\n"));
        let path = paste
            .strip_suffix("\x1b[201~")
            .unwrap()
            .lines()
            .last()
            .unwrap();
        assert_eq!(std::fs::read(path).unwrap(), b"offdesk");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let parent = std::path::Path::new(path).parent().unwrap();
            assert_eq!(
                std::fs::metadata(parent).unwrap().permissions().mode() & 0o777,
                0o700
            );
        }
        std::fs::remove_dir_all(std::path::Path::new(path).parent().unwrap()).unwrap();
        let mut invalid = message;
        invalid
            .attachments
            .push(offdesk_protocol::ComposerAttachment {
                mime: "image/png".into(),
                filename: None,
                data: "truncated!".into(),
            });
        assert!(prepare_composer(&invalid).is_err());
    }

    #[test]
    fn an_agent_is_active_while_it_works_or_is_typed_into() {
        let last = Some(1_000_000);
        // First report: tmux's time, even for an agent.
        assert_eq!(
            terminal_activity(None, Some(900_000), Some(false), None, 2_000_000),
            Some(900_000)
        );
        // An idle agent's output (a hint going away, a recap) is not activity.
        assert_eq!(
            terminal_activity(last, Some(1_900_000), Some(false), None, 2_000_000),
            None
        );
        // Working, it is active now.
        assert_eq!(
            terminal_activity(last, None, Some(true), None, 2_000_000),
            Some(2_000_000)
        );
        // Typing into it is, and an old keystroke doesn't move it back.
        assert_eq!(
            terminal_activity(last, None, Some(false), Some(1_500_000), 2_000_000),
            Some(1_500_000)
        );
        assert_eq!(
            terminal_activity(last, None, Some(false), Some(800_000), 2_000_000),
            None
        );
        // Any other program: its output, or typing if later.
        assert_eq!(
            terminal_activity(last, Some(1_900_000), None, None, 2_000_000),
            Some(1_900_000)
        );
        assert_eq!(
            terminal_activity(last, Some(1_200_000), None, Some(1_500_000), 2_000_000),
            Some(1_500_000)
        );
        assert_eq!(terminal_activity(last, None, None, None, 2_000_000), None);
    }

    #[test]
    fn last_messages_are_reported_first_then_in_steps_and_settle() {
        let now = 2_000_000;
        assert_eq!(last_message_to_report(None, None, now), None);
        // After a reconnect: however old, as it is
        assert_eq!(last_message_to_report(None, Some(5_000), now), Some(5_000));
        assert_eq!(last_message_to_report(Some(5_000), Some(5_000), now), None);
        // A new message after a pause shows at once
        assert_eq!(
            last_message_to_report(Some(5_000), Some(now), now),
            Some(now)
        );
        // Mid-conversation: held back, then sent as the last one once things go quiet
        assert_eq!(
            last_message_to_report(Some(now - 10_000), Some(now), now),
            None
        );
        assert_eq!(
            last_message_to_report(Some(now - 10_000), Some(now), now + 30_000),
            Some(now)
        );
        // A rewound conversation doesn't move back
        assert_eq!(last_message_to_report(Some(now), Some(5_000), now), None);
    }

    #[test]
    fn activity_is_reported_first_then_in_steps() {
        assert_eq!(activity_to_report(None, None), None);
        assert_eq!(activity_to_report(None, Some(1_000_000)), Some(1_000_000));
        assert_eq!(activity_to_report(Some(1_000_000), Some(1_000_000)), None);
        assert_eq!(activity_to_report(Some(1_000_000), Some(1_029_000)), None);
        assert_eq!(
            activity_to_report(Some(1_000_000), Some(1_030_000)),
            Some(1_030_000)
        );
        // A clock that went back is reported too.
        assert_eq!(
            activity_to_report(Some(1_000_000), Some(900_000)),
            Some(900_000)
        );
    }

    #[test]
    fn fallback_title_skips_absent_and_empty_process_names() {
        assert_eq!(fallback_title(None), None);
        assert_eq!(fallback_title(Some(String::new())), None);
        assert_eq!(
            fallback_title(Some("vim".to_string())),
            Some(("vim".to_string(), TerminalTitleSource::Process))
        );
    }

    #[test]
    fn image_paste_returns_bracketed_path_for_single_attach_write() {
        let paste = handle_image_paste("b2ZmZGVzaw==", "application/pdf", "../../report.pdf")
            .expect("file paste should be prepared");
        let path = std::path::PathBuf::from(
            paste
                .strip_prefix("\x1b[200~")
                .unwrap()
                .strip_suffix("\x1b[201~")
                .unwrap(),
        );
        assert_eq!(path.file_name().unwrap(), "report.pdf");
        assert!(path
            .parent()
            .unwrap()
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("offdesk-upload-"));
        assert_eq!(std::fs::read(&path).unwrap(), b"offdesk");
        let second = handle_image_paste("bmV3", "application/pdf", "report.pdf").unwrap();
        assert_ne!(paste, second);
        assert_eq!(std::fs::read(&path).unwrap(), b"offdesk");
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
        let other = second
            .strip_prefix("\x1b[200~")
            .unwrap()
            .strip_suffix("\x1b[201~")
            .unwrap();
        std::fs::remove_dir_all(std::path::Path::new(other).parent().unwrap()).unwrap();
        assert_eq!(
            safe_attachment_name("C:\\folder\\..\\notes.txt"),
            "notes.txt"
        );
        assert_eq!(safe_attachment_name("..\x1b\r\n"), "attachment.bin");
        assert_eq!(
            attachment_path_text(std::path::Path::new("/tmp/my report's.pdf")),
            "'/tmp/my report'\\''s.pdf'"
        );
    }

    #[test]
    fn coalesce_merges_only_adjacent_chunks_of_the_same_attach() {
        let batch = vec![
            OutboundHubMessage::AttachOutput {
                attach_id: "a".into(),
                data: Bytes::from_static(b"one"),
            },
            OutboundHubMessage::AttachOutput {
                attach_id: "a".into(),
                data: Bytes::from_static(b"two"),
            },
            OutboundHubMessage::AttachOutput {
                attach_id: "b".into(),
                data: Bytes::from_static(b"three"),
            },
            OutboundHubMessage::AttachOutput {
                attach_id: "a".into(),
                data: Bytes::from_static(b"four"),
            },
        ];
        assert_eq!(
            coalesce_outbound_batch(batch),
            vec![
                WireMessage::AttachFrame {
                    attach_id: "a".into(),
                    payload: b"onetwo".to_vec(),
                },
                WireMessage::AttachFrame {
                    attach_id: "b".into(),
                    payload: b"three".to_vec(),
                },
                WireMessage::AttachFrame {
                    attach_id: "a".into(),
                    payload: b"four".to_vec(),
                },
            ]
        );
    }

    #[test]
    fn coalesce_never_merges_agent_browser_frames() {
        let frame = || OutboundHubMessage::AgentBrowserFrame {
            browser_id: "b".into(),
            meta: Bytes::from_static(b"{}"),
            jpeg: Bytes::from_static(b"\xFF\xD8"),
        };
        let batch = vec![
            OutboundHubMessage::AttachOutput {
                attach_id: "a".into(),
                data: Bytes::from_static(b"x"),
            },
            frame(),
            OutboundHubMessage::AttachOutput {
                attach_id: "a".into(),
                data: Bytes::from_static(b"y"),
            },
            frame(),
            frame(),
        ];
        let wire = coalesce_outbound_batch(batch);
        assert_eq!(wire.len(), 5);
        assert!(matches!(wire[1], WireMessage::AgentBrowserFrame { .. }));
        assert!(matches!(wire[3], WireMessage::AgentBrowserFrame { .. }));
        assert!(matches!(wire[4], WireMessage::AgentBrowserFrame { .. }));
    }

    #[test]
    fn coalesce_treats_json_messages_as_merge_barriers() {
        let batch = vec![
            OutboundHubMessage::AttachOutput {
                attach_id: "a".into(),
                data: Bytes::from_static(b"before"),
            },
            OutboundHubMessage::Json(MachineToHub::Pong),
            OutboundHubMessage::AttachOutput {
                attach_id: "a".into(),
                data: Bytes::from_static(b"after"),
            },
        ];
        let wire = coalesce_outbound_batch(batch);
        assert_eq!(wire.len(), 3);
        assert_eq!(
            wire[0],
            WireMessage::AttachFrame {
                attach_id: "a".into(),
                payload: b"before".to_vec(),
            }
        );
        assert!(matches!(&wire[1], WireMessage::Json(text) if text.contains("pong")));
        assert_eq!(
            wire[2],
            WireMessage::AttachFrame {
                attach_id: "a".into(),
                payload: b"after".to_vec(),
            }
        );
    }

    fn scratch_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("offdesk-fsread-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[tokio::test]
    async fn fs_read_returns_content_and_mime_for_relative_path() {
        let dir = scratch_dir();
        std::fs::write(dir.join("note.txt"), b"hello").unwrap();
        let ok = read_file_for_hub("note.txt", Some(dir.to_str().unwrap()))
            .await
            .ok()
            .unwrap();
        assert_eq!(ok.name, "note.txt");
        assert_eq!(ok.size, 5);
        assert_eq!(ok.mime, "text/plain");
        assert_eq!(ok.data_base64, "aGVsbG8=");
        assert_eq!(
            ok.path,
            std::fs::canonicalize(dir.join("note.txt"))
                .unwrap()
                .to_string_lossy()
        );
        std::fs::remove_dir_all(dir).ok();
    }

    #[tokio::test]
    async fn fs_read_reports_typed_errors() {
        use offdesk_protocol::{FsReadErrorCode as Code, FS_READ_MAX_BYTES};
        let dir = scratch_dir();
        let dir_str = dir.to_str().unwrap();

        let missing = read_file_for_hub("nope", Some(dir_str))
            .await
            .err()
            .unwrap();
        assert_eq!(missing.code, Code::NotFound);

        let relative = read_file_for_hub("nope", None).await.err().unwrap();
        assert_eq!(relative.code, Code::Io);

        let directory = read_file_for_hub(dir_str, None).await.err().unwrap();
        assert_eq!(directory.code, Code::IsDirectory);
        assert_eq!(
            directory.path.as_deref(),
            Some(std::fs::canonicalize(&dir).unwrap().to_str().unwrap())
        );

        let big = dir.join("big.bin");
        let file = std::fs::File::create(&big).unwrap();
        file.set_len(FS_READ_MAX_BYTES + 1).unwrap();
        let too_large = read_file_for_hub(big.to_str().unwrap(), None)
            .await
            .err()
            .unwrap();
        assert_eq!(too_large.code, Code::TooLarge);
        assert_eq!(too_large.size, Some(FS_READ_MAX_BYTES + 1));
        std::fs::remove_dir_all(dir).ok();
    }

    fn b64(bytes: &[u8]) -> String {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    #[tokio::test]
    async fn fs_write_replaces_the_file_it_read_and_keeps_its_mode() {
        let dir = scratch_dir();
        let env = dir.join(".env");
        std::fs::write(&env, b"A=1\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&env, std::fs::Permissions::from_mode(0o600)).unwrap();
        }
        let read = read_file_for_hub(env.to_str().unwrap(), None)
            .await
            .ok()
            .unwrap();
        assert_eq!(read.sha256, sha256_hex(b"A=1\n"));

        let written = write_file_for_hub(&read.path, &b64(b"A=2\n"), &read.sha256)
            .await
            .ok()
            .unwrap();
        assert_eq!(std::fs::read(&env).unwrap(), b"A=2\n");
        assert_eq!(written.size, 4);
        assert_eq!(written.sha256, sha256_hex(b"A=2\n"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&env).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        // No temporary file is left beside it.
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(dir).ok();
    }

    #[tokio::test]
    async fn fs_write_refuses_a_changed_file_binary_content_and_new_files() {
        use offdesk_protocol::FsWriteErrorCode as Code;
        let dir = scratch_dir();
        let note = dir.join("note.txt");
        std::fs::write(&note, b"one").unwrap();
        let note_str = note.to_str().unwrap();
        let base = sha256_hex(b"one");
        std::fs::write(&note, b"two").unwrap();

        let conflict = write_file_for_hub(note_str, &b64(b"mine"), &base)
            .await
            .err()
            .unwrap();
        assert_eq!(conflict.code, Code::Conflict);
        assert_eq!(conflict.sha256, Some(sha256_hex(b"two")));
        assert_eq!(std::fs::read(&note).unwrap(), b"two");

        let binary = write_file_for_hub(note_str, &b64(b"a\0b"), &sha256_hex(b"two"))
            .await
            .err()
            .unwrap();
        assert_eq!(binary.code, Code::NotText);

        let image = dir.join("x.bin");
        std::fs::write(&image, [0u8, 1, 2]).unwrap();
        let on_disk = write_file_for_hub(
            image.to_str().unwrap(),
            &b64(b"text"),
            &sha256_hex(&[0, 1, 2]),
        )
        .await
        .err()
        .unwrap();
        assert_eq!(on_disk.code, Code::NotText);

        let missing = dir.join("new.txt");
        let not_found = write_file_for_hub(missing.to_str().unwrap(), &b64(b"x"), &base)
            .await
            .err()
            .unwrap();
        assert_eq!(not_found.code, Code::NotFound);
        assert!(!missing.exists());

        let relative = write_file_for_hub("note.txt", &b64(b"x"), &base)
            .await
            .err()
            .unwrap();
        assert_eq!(relative.code, Code::Io);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn read_directory_hides_dotfiles_unless_asked_and_reports_size() {
        let dir = scratch_dir();
        std::fs::write(dir.join("a.txt"), b"abc").unwrap();
        std::fs::write(dir.join(".hidden"), b"x").unwrap();
        std::fs::create_dir(dir.join("sub")).unwrap();
        let dir_str = dir.to_str().unwrap();

        let visible = read_directory(dir_str, false).unwrap();
        assert_eq!(
            visible.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
            ["sub", "a.txt"]
        );
        let file = visible.iter().find(|e| e.name == "a.txt").unwrap();
        assert_eq!(file.size, Some(3));
        assert!(file.modified_ms.is_some());
        assert_eq!(visible[0].size, None);

        let all = read_directory(dir_str, true).unwrap();
        assert!(all.iter().any(|e| e.name == ".hidden"));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn hub_ws_url_to_http_base_handles_ws_http_queries_and_prefixes() {
        assert_eq!(
            hub_ws_url_to_http_base("wss://hub.example.com/ws/machine").as_deref(),
            Some("https://hub.example.com")
        );
        assert_eq!(
            hub_ws_url_to_http_base("ws://127.0.0.1:4317/ws/machine?foo=bar").as_deref(),
            Some("http://127.0.0.1:4317")
        );
        assert_eq!(
            hub_ws_url_to_http_base("ws://127.0.0.1:4317/ws/machine#frag").as_deref(),
            Some("http://127.0.0.1:4317")
        );
        assert_eq!(
            hub_ws_url_to_http_base("https://hub.example.com/ws/machine/").as_deref(),
            Some("https://hub.example.com")
        );
        assert_eq!(
            hub_ws_url_to_http_base("http://127.0.0.1:4317/").as_deref(),
            Some("http://127.0.0.1:4317")
        );
        assert_eq!(
            hub_ws_url_to_http_base("https://host/prefix/ws/machine").as_deref(),
            Some("https://host/prefix")
        );
        assert_eq!(
            hub_ws_url_to_http_base("wss://host/a/b/ws/machine/?token=xyz#top").as_deref(),
            Some("https://host/a/b")
        );
        assert_eq!(
            hub_ws_url_to_http_base("https://host/prefix/").as_deref(),
            Some("https://host/prefix")
        );
        assert_eq!(hub_ws_url_to_http_base("ftp://host/ws/machine"), None);
        assert_eq!(hub_ws_url_to_http_base("ws://"), None);
        assert_eq!(hub_ws_url_to_http_base("ws:///ws/machine"), None);
        assert_eq!(hub_ws_url_to_http_base(""), None);
    }

    #[test]
    fn inject_sandbox_api_url_derives_without_adding_host_tokens() {
        let mut env = std::collections::HashMap::new();
        inject_sandbox_api_url(
            &mut env,
            true,
            "wss://hub.example.com/ws/machine?v=1",
        );
        assert_eq!(
            env.get("OFFDESK_SANDBOX_API_URL").map(String::as_str),
            Some("https://hub.example.com")
        );
        // Must NEVER add any host/machine/node auth token
        assert_eq!(env.len(), 1);

        // Existing explicit URL is preserved
        let mut preset = std::collections::HashMap::new();
        preset.insert(
            "OFFDESK_SANDBOX_API_URL".to_string(),
            "https://custom.example.com".to_string(),
        );
        inject_sandbox_api_url(&mut preset, true, "ws://127.0.0.1:4317/ws/machine");
        assert_eq!(
            preset.get("OFFDESK_SANDBOX_API_URL").map(String::as_str),
            Some("https://custom.example.com")
        );

        // Non-sandbox sessions are untouched
        let mut non_sandbox = std::collections::HashMap::new();
        inject_sandbox_api_url(&mut non_sandbox, false, "ws://127.0.0.1:4317/ws/machine");
        assert!(non_sandbox.is_empty());
    }

    #[tokio::test]
    async fn structured_rewind_preflight_rejects_revert_files_when_checkpoint_unavailable() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-structured-rewind-nongit-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("note.txt");
        std::fs::write(&file, "untouched").unwrap();

        let (tx, _rx) = mpsc::channel(8);
        let acp_manager = Arc::new(AcpManager::new(std::collections::HashMap::new(), tx));

        let err = handle_rewind_structured_session(
            acp_manager,
            "req-1".to_string(),
            "sess-1".to_string(),
            offdesk_protocol::AgentKind::Antigravity,
            dir.to_string_lossy().into_owned(),
            None,
            "hello".to_string(),
            1,
            Some("turn-1".to_string()),
            true,
        )
        .await
        .unwrap_err();
        assert!(err.contains("not_git_repo"), "unexpected error: {err}");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "untouched");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn structured_rewind_restores_git_checkpoint_and_handles_engine_modes() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-structured-rewind-git-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let run_git = |args: &[&str]| {
            let out = std::process::Command::new("git")
                .current_dir(&dir)
                .env("GIT_AUTHOR_NAME", "Test User")
                .env("GIT_AUTHOR_EMAIL", "test@example.com")
                .env("GIT_COMMITTER_NAME", "Test User")
                .env("GIT_COMMITTER_EMAIL", "test@example.com")
                .args(args)
                .output()
                .unwrap();
            assert!(out.status.success(), "git {:?} failed", args);
        };
        run_git(&["init", "-b", "main"]);
        std::fs::write(dir.join("app.txt"), "v1\n").unwrap();
        run_git(&["add", "."]);
        run_git(&["commit", "-m", "init"]);

        let cwd = dir.to_string_lossy().into_owned();
        crate::git_checkpoint::capture_turn_checkpoint(&cwd, "sess-agy", "turn-1")
            .unwrap()
            .unwrap();
        std::fs::write(dir.join("app.txt"), "v2-broken\n").unwrap();
        std::fs::write(dir.join("extra.txt"), "remove-me\n").unwrap();

        let (tx, _rx) = mpsc::channel(8);
        let acp_manager = Arc::new(AcpManager::new(std::collections::HashMap::new(), tx));

        let reply = handle_rewind_structured_session(
            acp_manager.clone(),
            "req-agy".to_string(),
            "sess-agy".to_string(),
            offdesk_protocol::AgentKind::Antigravity,
            cwd.clone(),
            None,
            "second prompt".to_string(),
            1,
            Some("turn-1".to_string()),
            true,
        )
        .await
        .unwrap();
        match reply {
            MachineToHub::StructuredSessionRewound {
                request_id,
                session_id,
                new_provider_session_id,
                portable,
                files_restored,
            } => {
                assert_eq!(request_id, "req-agy");
                assert_eq!(session_id, "sess-agy");
                assert_eq!(new_provider_session_id, None);
                assert!(portable);
                assert!(files_restored);
            }
            other => panic!("unexpected reply: {other:?}"),
        }
        assert_eq!(std::fs::read_to_string(dir.join("app.txt")).unwrap(), "v1\n");
        assert!(!dir.join("extra.txt").exists());

        // Claude/Codex rewound to turn 0 start fresh (non-portable, no provider session id).
        for kind in [
            offdesk_protocol::AgentKind::Claude,
            offdesk_protocol::AgentKind::Codex,
        ] {
            let reply = handle_rewind_structured_session(
                acp_manager.clone(),
                "req-zero".to_string(),
                "sess-zero".to_string(),
                kind,
                cwd.clone(),
                None,
                "first prompt".to_string(),
                0,
                None,
                false,
            )
            .await
            .unwrap();
            match reply {
                MachineToHub::StructuredSessionRewound {
                    request_id,
                    session_id,
                    new_provider_session_id,
                    portable,
                    files_restored,
                } => {
                    assert_eq!(request_id, "req-zero");
                    assert_eq!(session_id, "sess-zero");
                    assert_eq!(new_provider_session_id, None);
                    assert!(!portable);
                    assert!(!files_restored);
                }
                other => panic!("unexpected reply: {other:?}"),
            }
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}
