use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};

/// Socket and session-name prefix this build creates terminals under.
const TMUX_SOCKET_CURRENT: &str = "offdesk";
const TMUX_PREFIX_CURRENT: &str = "odk_";

/// What webmux used before the rename. A node upgrading in place would
/// otherwise stop seeing terminals that are still running, so if the old
/// tmux server still holds sessions we keep talking to it until they are
/// all gone. tmux cannot move a session between servers, so adopting the
/// old socket is the only way to not lose them.
const TMUX_SOCKET_LEGACY: &str = "webmux";
const TMUX_PREFIX_LEGACY: &str = "wmx_";

static TMUX_NAMING: OnceLock<(&'static str, &'static str)> = OnceLock::new();

/// Probe both sockets and pin the naming for the rest of the process.
/// Called once from `PtyManager::new()`. Deliberately explicit rather than
/// lazy: a lazy probe would make every caller — unit tests included —
/// depend on whatever tmux servers happen to be running on the box.
fn resolve_tmux_naming() {
    let current = (TMUX_SOCKET_CURRENT, TMUX_PREFIX_CURRENT);
    let resolved = if sessions_on_socket(TMUX_SOCKET_CURRENT)
        .iter()
        .any(|name| name.starts_with(TMUX_PREFIX_CURRENT))
    {
        current
    } else if sessions_on_socket(TMUX_SOCKET_LEGACY)
        .iter()
        .any(|name| name.starts_with(TMUX_PREFIX_LEGACY))
    {
        tracing::warn!(
            "using the legacy tmux socket '{}': it still has terminals running \
             from before the offdesk rename, and tmux cannot move a session \
             between servers. New terminals join it too. Close them all and \
             restart offdesk-node to move to '{}'.",
            TMUX_SOCKET_LEGACY,
            TMUX_SOCKET_CURRENT
        );
        (TMUX_SOCKET_LEGACY, TMUX_PREFIX_LEGACY)
    } else {
        current
    };
    let _ = TMUX_NAMING.set(resolved);
}

/// Socket and prefix in force. Before `resolve_tmux_naming()` runs — which
/// is every unit test — this is the current pair.
fn tmux_naming() -> (&'static str, &'static str) {
    *TMUX_NAMING
        .get()
        .unwrap_or(&(TMUX_SOCKET_CURRENT, TMUX_PREFIX_CURRENT))
}

pub fn tmux_socket() -> &'static str {
    tmux_naming().0
}

/// Whether this node should use the experimental pure-Rust persistent
/// `pty-daemon` backend instead of `tmux` (`OFFDESK_PTY_BACKEND=native`).
pub fn use_native_pty_backend() -> bool {
    #[cfg(unix)]
    {
        std::env::var("OFFDESK_PTY_BACKEND")
            .map(|v| v.trim().eq_ignore_ascii_case("native"))
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        false
    }
}

fn tmux_prefix() -> &'static str {
    tmux_naming().1
}

#[derive(Debug, Clone)]
pub struct SessionInfo {
    pub id: String,
    pub title: String,
    pub cwd: String,
    pub cols: u16,
    pub rows: u16,
}

pub struct TmuxAttach {
    pub writer: Box<dyn Write + Send>,
    pub reader: Box<dyn Read + Send>,
    pub child: Box<dyn Child + Send + Sync>,
    pub master: Box<dyn MasterPty + Send>,
}

/// What the metadata poll read on a terminal's screen; empty when the
/// terminal doesn't run a program the screen adapter knows.
#[derive(Debug, Clone, Copy, Default)]
pub struct ScreenRead {
    pub attention: Option<offdesk_protocol::TerminalAttention>,
    /// Whether the screen shows Claude Code or Codex mid-turn.
    pub agent_working: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PaneInfo {
    /// Root process of this pane, used to bind agent metadata to this pane.
    pub pid: Option<u32>,
    /// Live pane title; `None` when tmux has no real title (empty or the
    /// untouched hostname default).
    pub title: Option<String>,
    /// `pane_current_path`; `None` when tmux didn't report one.
    pub cwd: Option<String>,
    /// `pane_current_command` when it is a real foreground process; `None`
    /// for a bare shell (or when tmux didn't report one). Carried in the
    /// same `list-panes -a` poll so callers never need a per-terminal
    /// subprocess just to learn the process name.
    pub current_command: Option<String>,
    /// When the pane's window last had output (`window_activity`), in ms
    /// since the epoch; `None` when tmux didn't report it.
    pub activity_ms: Option<i64>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct PersistedSession {
    title: String,
    cwd: String,
    cols: u16,
    rows: u16,
    /// Boot id of the machine when this entry was last written. A mismatch
    /// at startup proves the machine rebooted and the tmux session died
    /// with it, making the entry a revive candidate.
    #[serde(default)]
    boot_id: Option<String>,
    /// Sanitized resume command for the agent that was running in this
    /// pane, refreshed by the periodic pane poll.
    #[serde(default)]
    resume: Option<crate::revive::ResumeCommand>,
}

/// Lightweight metadata holder for tmux-backed terminals.
///
/// The new architecture spawns one `tmux attach` subprocess per browser
/// (see `crate::attach::AttachManager`). PtyManager is no longer in the
/// byte-streaming path: it just creates / destroys tmux sessions, persists
/// their metadata to disk, and answers metadata queries.
pub struct PtyManager {
    codex_titles: crate::codex_title::SessionTitles,
    sessions: Arc<Mutex<HashMap<String, SessionInfo>>>,
    /// Resume commands captured by the periodic pane poll, keyed by terminal
    /// id. Persisted alongside the session metadata so a revived entry keeps
    /// its resume command across the rewrite.
    resume_commands: Mutex<HashMap<String, crate::revive::ResumeCommand>>,
}

impl PtyManager {
    /// Construct a new PtyManager. Panics if tmux is not available — see
    /// `offdesk-node start` for the user-facing check that fails fast on
    /// missing tmux. tmux is mandatory in this build.
    pub fn new() -> Self {
        if use_native_pty_backend() {
            if let Err(e) = crate::pty_daemon::ensure_daemon_running() {
                panic!("failed to start native pty-daemon: {}", e);
            }
            return Self {
                codex_titles: Default::default(),
                sessions: Arc::new(Mutex::new(HashMap::new())),
                resume_commands: Mutex::new(HashMap::new()),
            };
        }
        if !check_tmux_available() {
            panic!(
                "tmux not found in PATH. offdesk-node requires tmux. \
                 Install tmux via your package manager and try again."
            );
        }
        resolve_tmux_naming();
        ensure_tmux_config();
        Self {
            codex_titles: Default::default(),
            sessions: Arc::new(Mutex::new(HashMap::new())),
            resume_commands: Mutex::new(HashMap::new()),
        }
    }

    pub fn create_terminal(
        &self,
        id: &str,
        cwd: &str,
        cols: u16,
        rows: u16,
    ) -> Result<SessionInfo, String> {
        let resolved_cwd = resolve_cwd(cwd);
        let shell = detect_login_shell();

        #[cfg(unix)]
        if use_native_pty_backend() {
            ensure_utf8_locale();
            let mut env = Vec::new();
            for var in &["CLAUDE_CODE_NO_FLICKER"] {
                if let Ok(val) = std::env::var(var) {
                    env.push(((*var).to_string(), val));
                }
            }
            crate::pty_daemon::create_session(id, &resolved_cwd, cols, rows, &shell, env)?;
            let info = SessionInfo {
                id: id.to_string(),
                title: String::new(),
                cwd: cwd.to_string(),
                cols,
                rows,
            };
            self.sessions
                .lock()
                .map_err(|e| format!("Lock poisoned: {}", e))?
                .insert(id.to_string(), info.clone());
            self.persist();
            return Ok(info);
        }

        let tmux_name = tmux_session_name(id);

        let cols_s = cols.to_string();
        let rows_s = rows.to_string();
        let session = session_env(id);
        let mut tmux_args = tmux_base_args();
        tmux_args.extend(
            [
                "-L",
                tmux_socket(),
                "new-session",
                "-d",
                "-s",
                &tmux_name,
                "-x",
                &cols_s,
                "-y",
                &rows_s,
                "-c",
                &resolved_cwd,
                "env",
                &session,
                &shell,
            ]
            .into_iter()
            .map(String::from),
        );
        let status = new_session_cmd(&tmux_args)
            .status()
            .map_err(|e| tmux_run_error("tmux", &e))?;

        if !status.success() {
            return Err(format!("tmux new-session failed (exit {})", status));
        }

        // tmux initializes every pane title to the host name. With
        // set-titles-string "#T", that metadata would otherwise be emitted
        // as OSC 0 to each attached client and mistaken for an application
        // title. Start empty; a real OSC 0/2 from the pane can still replace
        // it normally.
        let _ = tmux_cmd().args(clear_pane_title_args(&tmux_name)).status();

        // Pin the window size to "manual" *after* the session exists, so
        // browser attaches with different viewport sizes don't tug the
        // window. The session's size is whatever new-session set it to;
        // controller-driven `tmux resize-window` calls from AttachResize
        // are the only thing that changes it from now on.
        //
        // (We can't put `set -g window-size manual` in the config file —
        // tmux 3.3a's server crashes during startup if window-size is
        // manual but no client has yet established a base size.)
        let _ = tmux_cmd()
            .args([
                "-L",
                tmux_socket(),
                "set-option",
                "-t",
                &tmux_name,
                "window-size",
                "manual",
            ])
            .status();
        // Switching to manual re-sizes a never-attached window to tmux's
        // default-size (80x24), forgetting what new-session was told. Say it
        // again, so the size a client asked for is the size the window has —
        // and the size the agent reports on attach.
        let _ = tmux_cmd()
            .args([
                "-L",
                tmux_socket(),
                "resize-window",
                "-t",
                &tmux_name,
                "-x",
                &cols.to_string(),
                "-y",
                &rows.to_string(),
            ])
            .status();

        // Forward selected environment variables into the tmux session.
        ensure_utf8_locale();
        for var in &["CLAUDE_CODE_NO_FLICKER"] {
            if let Ok(val) = std::env::var(var) {
                let _ = tmux_cmd()
                    .args([
                        "-L",
                        tmux_socket(),
                        "set-environment",
                        "-t",
                        &tmux_name,
                        var,
                        &val,
                    ])
                    .status();
            }
        }

        let info = SessionInfo {
            id: id.to_string(),
            title: String::new(),
            cwd: cwd.to_string(),
            cols,
            rows,
        };

        self.sessions
            .lock()
            .map_err(|e| format!("Lock poisoned: {}", e))?
            .insert(id.to_string(), info.clone());

        self.persist();
        Ok(info)
    }

    pub fn destroy_terminal(&self, id: &str) -> Result<(), String> {
        let removed = self
            .sessions
            .lock()
            .map_err(|e| format!("Lock poisoned: {}", e))?
            .remove(id);
        if removed.is_some() {
            #[cfg(unix)]
            if use_native_pty_backend() {
                let _ = crate::pty_daemon::destroy_session(id);
            } else {
                tmux_kill_session(id);
            }
            #[cfg(not(unix))]
            tmux_kill_session(id);
            self.resume_commands.lock().unwrap().remove(id);
            self.persist();
            Ok(())
        } else {
            Err(format!("Terminal {} not found", id))
        }
    }

    /// Send a string to the terminal as if the user typed it. Used to
    /// replay startup_command after terminal creation. Goes through
    /// `tmux send-keys`, so we don't need a long-lived PTY here.
    pub fn write_to_terminal(&self, id: &str, data: &[u8]) -> Result<(), String> {
        #[cfg(unix)]
        if use_native_pty_backend() {
            return crate::pty_daemon::write_input(id, data);
        }

        let text = std::str::from_utf8(data)
            .map_err(|e| format!("write_to_terminal expects UTF-8 data: {}", e))?;

        let name = tmux_session_name(id);
        // Send literal text first (-l prevents key-name interpretation),
        // then any embedded carriage returns become Enter via send-keys C-m.
        // For startup_command the caller passes "<cmd>\r" — we split on \r
        // so the trailing newline becomes a real Enter.
        let mut parts = text.split('\r');
        if let Some(first) = parts.next() {
            if !first.is_empty() {
                let status = tmux_cmd()
                    .args(["-L", tmux_socket(), "send-keys", "-l", "-t", &name, first])
                    .status()
                    .map_err(|e| tmux_run_error("tmux send-keys", &e))?;
                if !status.success() {
                    return Err(format!("tmux send-keys failed (exit {})", status));
                }
            }
        }
        for chunk in parts {
            // Each split boundary represents one '\r' — press Enter.
            let _ = tmux_cmd()
                .args(["-L", tmux_socket(), "send-keys", "-t", &name, "C-m"])
                .status();
            if !chunk.is_empty() {
                let _ = tmux_cmd()
                    .args(["-L", tmux_socket(), "send-keys", "-l", "-t", &name, chunk])
                    .status();
            }
        }
        Ok(())
    }

    /// Check if a terminal has a foreground process running (not just a shell).
    /// Returns (has_foreground_process, process_name).
    pub fn check_foreground_process(&self, id: &str) -> (bool, Option<String>) {
        if !self
            .sessions
            .lock()
            .map(|s| s.contains_key(id))
            .unwrap_or(false)
        {
            return (false, None);
        }

        #[cfg(unix)]
        if use_native_pty_backend() {
            let cmd = crate::pty_daemon::list_sessions()
                .into_iter()
                .find(|s| s.id == id)
                .and_then(|s| s.current_command);
            return match cmd {
                Some(c) if !c.is_empty() && !is_shell_name(&c) => (true, Some(c)),
                _ => (false, None),
            };
        }

        let tmux_name = tmux_session_name(id);
        let output = tmux_cmd()
            .args([
                "-L",
                tmux_socket(),
                "list-panes",
                "-t",
                &tmux_name,
                "-f",
                "#{pane_active}",
                "-F",
                "#{pane_current_command}",
            ])
            .output();

        match output {
            Ok(out) if out.status.success() => {
                let cmd = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if cmd.is_empty() || is_shell_name(&cmd) {
                    (false, None)
                } else {
                    (true, Some(cmd))
                }
            }
            _ => (false, None),
        }
    }

    /// Inspect only the visible pane on this machine; never stream inactive
    /// terminals to the phone just to discover a confirmation prompt.
    /// Incremental screen capture for the 5s metadata poll: skips `capture_screen`
    /// RPCs / `tmux capture-pane` subprocesses for sessions whose `activity_ms`
    /// and foreground command haven't changed since the previous poll.
    pub fn terminal_screens_incremental(
        &self,
        panes: &HashMap<String, PaneInfo>,
        cache: &HashMap<String, (Option<i64>, Option<String>, ScreenRead)>,
    ) -> HashMap<String, ScreenRead> {
        self.list_terminal_ids()
            .into_iter()
            .map(|id| {
                let pane = panes.get(&id);
                let command = pane.and_then(|p| p.current_command.as_deref());
                let activity_ms = pane.and_then(|p| p.activity_ms);
                if let (Some(ts), Some((cached_ts, cached_cmd, cached_read))) =
                    (activity_ms, cache.get(&id))
                {
                    if *cached_ts == Some(ts) && cached_cmd.as_deref() == command {
                        return (id, *cached_read);
                    }
                }
                let read = if crate::terminal_attention::supports_command(command) {
                    #[cfg(unix)]
                    let captured: Option<String> = if use_native_pty_backend() {
                        crate::pty_daemon::capture_screen(&id)
                    } else {
                        let target = format!("{}:0.0", tmux_session_name(&id));
                        tmux_cmd()
                            .args([
                                "-L",
                                tmux_socket(),
                                "capture-pane",
                                "-p",
                                "-J",
                                "-t",
                                &target,
                            ])
                            .output()
                            .ok()
                            .filter(|o| o.status.success())
                            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
                    };
                    #[cfg(not(unix))]
                    let captured: Option<String> = {
                        let target = format!("{}:0.0", tmux_session_name(&id));
                        tmux_cmd()
                            .args([
                                "-L",
                                tmux_socket(),
                                "capture-pane",
                                "-p",
                                "-J",
                                "-t",
                                &target,
                            ])
                            .output()
                            .ok()
                            .filter(|o| o.status.success())
                            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
                    };
                    captured
                        .map(|screen| ScreenRead {
                            attention: crate::terminal_attention::detect(command, &screen),
                            agent_working: Some(crate::terminal_attention::agent_working_for(
                                command, &screen,
                            )),
                        })
                        .unwrap_or_default()
                } else {
                    ScreenRead::default()
                };
                (id, read)
            })
            .collect()
    }

    /// The coding agent in each terminal's foreground (agent runs); a process
    /// snapshot is taken only when some pane's foreground is `node`.
    pub fn terminal_agents(
        &self,
        panes: &HashMap<String, PaneInfo>,
    ) -> HashMap<String, Option<offdesk_protocol::RunAgent>> {
        let processes = if panes
            .values()
            .any(|pane| crate::agent_detect::needs_processes(pane.current_command.as_deref()))
        {
            crate::codex_title::snapshot_processes()
        } else {
            Vec::new()
        };
        self.list_terminal_ids()
            .into_iter()
            .map(|id| {
                let agent = panes.get(&id).and_then(|pane| {
                    crate::agent_detect::agent_for_pane(pane.current_command.as_deref(), pane.pid, &processes)
                });
                (id, agent)
            })
            .collect()
    }

    /// Types an answer into an agent's terminal (agent runs, A3): literal text, an
    /// option's number, Enter or Escape, in order. Text is followed by a pause before
    /// Enter, so the agent's UI doesn't take the Enter as part of a paste.
    pub fn send_agent_keys(&self, id: &str, keys: &[offdesk_protocol::AgentKey]) -> Result<(), String> {
        use offdesk_protocol::AgentKey;
        if !self.list_terminal_ids().iter().any(|terminal| terminal == id) {
            return Err(format!("no terminal {id}"));
        }
        if keys.is_empty() || keys.len() > 8 || !keys.iter().all(AgentKey::is_allowed) {
            return Err("keys not allowed".to_string());
        }
        #[cfg(unix)]
        if use_native_pty_backend() {
            let mut after_text = false;
            for key in keys {
                if let AgentKey::Choose(label) = key {
                    let screen = crate::pty_daemon::capture_screen(id)
                        .ok_or_else(|| "native capture_screen failed".to_string())?;
                    let moves = crate::terminal_attention::choose_moves(&screen, label)
                        .ok_or_else(|| "that option isn't on the screen".to_string())?;
                    let seq: &[u8] = if moves < 0 { b"\x1b[A" } else { b"\x1b[B" };
                    for _ in 0..moves.unsigned_abs() {
                        crate::pty_daemon::write_input(id, seq)?;
                        std::thread::sleep(std::time::Duration::from_millis(60));
                    }
                    crate::pty_daemon::write_input(id, b"\r")?;
                    after_text = false;
                    continue;
                }
                if after_text && matches!(key, AgentKey::Enter) {
                    std::thread::sleep(std::time::Duration::from_millis(150));
                }
                match key {
                    AgentKey::Text(text) => crate::pty_daemon::write_input(id, text.as_bytes())?,
                    AgentKey::Digit(digit) => {
                        let s = digit.to_string();
                        crate::pty_daemon::write_input(id, s.as_bytes())?;
                    }
                    AgentKey::Enter => crate::pty_daemon::write_input(id, b"\r")?,
                    AgentKey::Escape => crate::pty_daemon::write_input(id, b"\x1b")?,
                    AgentKey::CtrlC => crate::pty_daemon::write_input(id, b"\x03")?,
                    AgentKey::Choose(_) => unreachable!(),
                }
                after_text = matches!(key, AgentKey::Text(_));
            }
            return Ok(());
        }
        let target = format!("{}:0.0", tmux_session_name(id));
        let mut after_text = false;
        for key in keys {
            if let AgentKey::Choose(label) = key {
                self.choose(&target, label)?;
                after_text = false;
                continue;
            }
            let (literal, value) = match key {
                AgentKey::Text(text) => (true, text.clone()),
                AgentKey::Digit(digit) => (true, digit.to_string()),
                AgentKey::Enter => (false, "Enter".to_string()),
                AgentKey::Escape => (false, "Escape".to_string()),
                AgentKey::CtrlC => (false, "C-c".to_string()),
                AgentKey::Choose(_) => unreachable!(),
            };
            if after_text && matches!(key, AgentKey::Enter) {
                std::thread::sleep(std::time::Duration::from_millis(150));
            }
            let mut args = vec!["-L", tmux_socket(), "send-keys", "-t", &target];
            if literal {
                args.extend(["-l", "--"]);
            }
            args.push(&value);
            let status = tmux_cmd().args(&args).status().map_err(|e| e.to_string())?;
            if !status.success() {
                return Err(format!("tmux send-keys failed: {status}"));
            }
            after_text = matches!(key, AgentKey::Text(_));
        }
        Ok(())
    }

    /// Highlights the menu option reading `label` on the pane's screen (Up/Down from
    /// wherever the highlight is: menus wrap, so blind keys could land elsewhere), then
    /// Enter. Refused when the option isn't on the screen.
    fn choose(&self, target: &str, label: &str) -> Result<(), String> {
        let screen = tmux_cmd()
            .args(["-L", tmux_socket(), "capture-pane", "-p", "-J", "-t", target])
            .output()
            .map_err(|e| e.to_string())?;
        if !screen.status.success() {
            return Err("tmux capture-pane failed".to_string());
        }
        let moves = crate::terminal_attention::choose_moves(&String::from_utf8_lossy(&screen.stdout), label)
            .ok_or_else(|| "that option isn't on the screen".to_string())?;
        let key = if moves < 0 { "Up" } else { "Down" };
        for _ in 0..moves.unsigned_abs() {
            let status = tmux_cmd()
                .args(["-L", tmux_socket(), "send-keys", "-t", target, key])
                .status()
                .map_err(|e| e.to_string())?;
            if !status.success() {
                return Err(format!("tmux send-keys failed: {status}"));
            }
            std::thread::sleep(std::time::Duration::from_millis(60));
        }
        let status = tmux_cmd()
            .args(["-L", tmux_socket(), "send-keys", "-t", target, "Enter"])
            .status()
            .map_err(|e| e.to_string())?;
        if status.success() { Ok(()) } else { Err(format!("tmux send-keys failed: {status}")) }
    }

    /// The conversation of the coding agent running in a terminal, from its session
    /// file (`agent_transcript.rs`): None when no agent there has one.
    /// The root process of each of this node's terminals (their agents are runs).
    pub fn pane_pids(&self) -> Vec<u32> {
        #[cfg(unix)]
        if use_native_pty_backend() {
            return crate::pty_daemon::list_sessions()
                .into_iter()
                .filter_map(|s| s.pid)
                .collect();
        }
        tmux_cmd()
            .args(["-L", tmux_socket(), "list-panes", "-a", "-F", "#{pane_pid}"])
            .output()
            .ok()
            .filter(|output| output.status.success())
            .map(|output| {
                String::from_utf8_lossy(&output.stdout)
                    .lines()
                    .filter_map(|line| line.trim().parse().ok())
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn agent_transcript(
        &self,
        id: &str,
        after: Option<&str>,
        limit: usize,
    ) -> Result<Option<Vec<offdesk_protocol::AgentMessage>>, String> {
        let pane_pid = {
            #[cfg(unix)]
            if use_native_pty_backend() {
                let sessions = crate::pty_daemon::list_sessions();
                let Some(session) = sessions.into_iter().find(|s| s.id == id) else {
                    return Err(format!("no terminal {id}"));
                };
                match session.pid {
                    Some(pid) => pid,
                    None => return Ok(None),
                }
            } else {
                self.tmux_pane_pid(id)?
            }
            #[cfg(not(unix))]
            {
                self.tmux_pane_pid(id)?
            }
        };
        let processes = crate::codex_title::snapshot_processes();
        let Some((format, path)) = crate::agent_transcript::locate(pane_pid, &processes) else {
            return Ok(None);
        };
        crate::agent_transcript::read(format, &path, after, limit)
            .map(Some)
            .map_err(|e| e.to_string())
    }

    fn tmux_pane_pid(&self, id: &str) -> Result<u32, String> {
        if !self
            .list_terminal_ids()
            .iter()
            .any(|terminal| terminal == id)
        {
            return Err(format!("no terminal {id}"));
        }
        let target = format!("{}:0.0", tmux_session_name(id));
        let output = tmux_cmd()
            .args([
                "-L",
                tmux_socket(),
                "display-message",
                "-p",
                "-t",
                &target,
                "#{pane_pid}",
            ])
            .output()
            .map_err(|e| e.to_string())?;
        String::from_utf8_lossy(&output.stdout)
            .trim()
            .parse::<u32>()
            .ok()
            .filter(|_| output.status.success())
            .ok_or_else(|| "tmux display-message failed".to_string())
    }

    /// The terminal a tmux pane (`$TMUX_PANE`, e.g. "%12") of this node belongs to.
    pub fn terminal_for_pane(&self, pane_id: &str) -> Option<String> {
        let output = tmux_cmd()
            .args(["-L", tmux_socket(), "list-panes", "-a", "-F", "#{pane_id}\t#{session_name}"])
            .output()
            .ok()
            .filter(|o| o.status.success())?;
        let terminal = pane_terminal(&String::from_utf8_lossy(&output.stdout), pane_id)?;
        self.list_terminal_ids().contains(&terminal).then_some(terminal)
    }

    pub fn update_terminal_size(&self, id: &str, cols: u16, rows: u16) {
        if let Some(session) = self.sessions.lock().unwrap().get_mut(id) {
            session.cols = cols;
            session.rows = rows;
        }
    }

    pub fn list_terminals(&self) -> Vec<SessionInfo> {
        #[cfg(unix)]
        if use_native_pty_backend() {
            let live_sizes: HashMap<String, (u16, u16)> = crate::pty_daemon::list_sessions()
                .into_iter()
                .filter(|s| s.cols > 0 && s.rows > 0)
                .map(|s| (s.id, (s.cols, s.rows)))
                .collect();
            let mut sessions = self.sessions.lock().unwrap();
            for session in sessions.values_mut() {
                if let Some(&(cols, rows)) = live_sizes.get(&session.id) {
                    session.cols = cols;
                    session.rows = rows;
                }
            }
            return sessions.values().cloned().collect();
        }
        self.sessions.lock().unwrap().values().cloned().collect()
    }

    /// Poll tmux for every pane's title and current path, mapped back to
    /// terminal ids.
    ///
    /// tmux holds the live pane title even when nobody is attached, so this
    /// sees rich OSC titles the per-attach scanner can't. One subprocess per
    /// call; a tmux failure (server down) yields an empty map, never a panic.
    pub fn pane_infos(&self) -> HashMap<String, PaneInfo> {
        #[cfg(unix)]
        let mut panes = if use_native_pty_backend() {
            let host = current_hostname();
            crate::pty_daemon::list_sessions()
                .into_iter()
                .map(|s| {
                    let title = if s.title.is_empty() || s.title == host {
                        None
                    } else {
                        Some(s.title)
                    };
                    let current_command = s
                        .current_command
                        .filter(|c| !c.is_empty() && !is_shell_name(c));
                    (
                        s.id,
                        PaneInfo {
                            pid: s.pid,
                            title,
                            cwd: (!s.cwd.is_empty()).then_some(s.cwd),
                            current_command,
                            activity_ms: (s.activity_ms > 0).then_some(s.activity_ms),
                        },
                    )
                })
                .collect()
        } else {
            let output = tmux_cmd()
                .args([
                    "-L",
                    tmux_socket(),
                    "list-panes",
                    "-a",
                    "-F",
                    "#{session_name}\t#{pane_title}\t#{pane_current_path}\t#{pane_current_command}\t#{pane_pid}\t#{window_activity}",
                ])
                .output();
            match output {
                Ok(out) if out.status.success() => {
                    parse_pane_info(&String::from_utf8_lossy(&out.stdout), &current_hostname())
                }
                _ => HashMap::new(),
            }
        };
        #[cfg(not(unix))]
        let mut panes = {
            let output = tmux_cmd()
                .args([
                    "-L",
                    tmux_socket(),
                    "list-panes",
                    "-a",
                    "-F",
                    "#{session_name}\t#{pane_title}\t#{pane_current_path}\t#{pane_current_command}\t#{pane_pid}\t#{window_activity}",
                ])
                .output();
            match output {
                Ok(out) if out.status.success() => {
                    parse_pane_info(&String::from_utf8_lossy(&out.stdout), &current_hostname())
                }
                _ => HashMap::new(),
            }
        };
        let titles = crate::codex_title::resolve(&panes);
        for (id, title) in &titles {
            if let Some(pane) = panes.get_mut(id) {
                pane.title = Some(title.clone());
            }
        }
        self.codex_titles.replace(titles);
        self.update_revive_snapshots(&panes);
        panes
    }

    /// Merge live cwd + agent resume snapshots from the pane poll into the
    /// persisted state. Writes sessions.json only when something actually
    /// changed (persist() is atomic and stamps the boot id).
    fn update_revive_snapshots(&self, panes: &HashMap<String, PaneInfo>) {
        let resolved = crate::revive::resolve_resume_commands(panes);
        let mut changed = false;
        {
            let mut commands = self.resume_commands.lock().unwrap();
            for (id, state) in resolved {
                match state {
                    Some(command) => {
                        if commands.get(&id) != Some(&command) {
                            commands.insert(id, command);
                            changed = true;
                        }
                    }
                    None => {
                        if commands.remove(&id).is_some() {
                            changed = true;
                        }
                    }
                }
            }
        }
        {
            let mut sessions = self.sessions.lock().unwrap();
            for (id, pane) in panes {
                if let Some(cwd) = &pane.cwd {
                    if let Some(info) = sessions.get_mut(id) {
                        if info.cwd != *cwd {
                            info.cwd = cwd.clone();
                            changed = true;
                        }
                    }
                }
            }
        }
        if changed {
            self.persist();
        }
    }

    pub fn resolve_osc_title(&self, terminal_id: &str, title: String) -> String {
        self.codex_titles.for_osc(terminal_id, title)
    }

    /// Cheap "is this id still alive on the machine" check used by the
    /// session watcher's reconciliation loop.
    pub fn list_terminal_ids(&self) -> Vec<String> {
        self.sessions
            .lock()
            .map(|s| s.keys().cloned().collect())
            .unwrap_or_default()
    }

    /// Recover existing tmux sessions from a previous offdesk-node run.
    /// Returns recovered SessionInfo list for reporting to the hub. The
    /// per-attach byte streams are established on-demand when browsers
    /// connect, so there is nothing more to wire up here than the metadata.
    ///
    /// Entries whose tmux session died with a reboot are recreated under
    /// their original terminal id when `restore_on_reboot` is set; when
    /// `resume_agents` is also set, the agent that was running in them is
    /// relaunched (staggered, off the startup path).
    pub fn recover_sessions(
        &self,
        restore_on_reboot: bool,
        resume_agents: bool,
    ) -> Vec<SessionInfo> {
        let persisted = load_sessions_file();
        if persisted.is_empty() {
            return vec![];
        }

        let alive = {
            let mut attempt = 0;
            loop {
                match try_tmux_list_sessions() {
                    Ok(list) => break list,
                    Err(err) => {
                        // A fresh boot leaves no daemon/tmux server listening
                        // (`No such file or directory` / `Connection refused`);
                        // retry briefly only on transient failures (like RPC
                        // timeouts under heavy load) so we don't drop live
                        // sessions on a transient stall.
                        let server_absent = err.contains("Connection refused")
                            || err.contains("No such file or directory");
                        attempt += 1;
                        if server_absent || attempt >= 3 {
                            if !server_absent {
                                tracing::warn!(
                                    "Failed to list live sessions during recovery after {} attempts: {}",
                                    attempt,
                                    err
                                );
                            }
                            break vec![];
                        }
                        tracing::warn!(
                            "Transient error listing live sessions during recovery (attempt {}): {}",
                            attempt,
                            err
                        );
                        std::thread::sleep(std::time::Duration::from_millis(500));
                    }
                }
            }
        };
        let current_boot = crate::revive::current_boot_id();
        let mut recovered = vec![];
        let mut resume_plan: Vec<(String, Option<crate::revive::ResumeCommand>)> = vec![];

        for (id, meta) in &persisted {
            let tmux_name = tmux_session_name(id);
            match crate::revive::decide_recover(
                alive.contains(&tmux_name),
                meta.boot_id.as_deref(),
                current_boot.as_deref(),
                restore_on_reboot,
            ) {
                crate::revive::RecoverDecision::Recover => {
                    let info = SessionInfo {
                        id: id.clone(),
                        title: meta.title.clone(),
                        cwd: meta.cwd.clone(),
                        cols: meta.cols,
                        rows: meta.rows,
                    };
                    self.sessions
                        .lock()
                        .unwrap()
                        .insert(id.clone(), info.clone());
                    if let Some(command) = &meta.resume {
                        self.resume_commands
                            .lock()
                            .unwrap()
                            .insert(id.clone(), command.clone());
                    }
                    recovered.push(info);
                    tracing::info!("Recovered terminal {} (tmux {})", id, tmux_name);
                }
                crate::revive::RecoverDecision::Drop => {
                    tracing::info!(
                        "tmux session {} gone (shell exited), cleaning up",
                        tmux_name
                    );
                }
                crate::revive::RecoverDecision::Revive => {
                    let cwd = revive_cwd(&meta.cwd);
                    match self.create_terminal(id, &cwd, meta.cols, meta.rows) {
                        Err(error) => {
                            tracing::warn!(
                                "Failed to revive terminal {} after reboot: {}",
                                id,
                                error
                            );
                        }
                        Ok(mut info) => {
                            // create_terminal starts with an empty title; keep
                            // the one we persisted so the hub and the next
                            // sessions.json rewrite carry it.
                            info.title = meta.title.clone();
                            if let Some(stored) = self.sessions.lock().unwrap().get_mut(id) {
                                stored.title = meta.title.clone();
                            }
                            if let Some(command) = &meta.resume {
                                self.resume_commands
                                    .lock()
                                    .unwrap()
                                    .insert(id.clone(), command.clone());
                            }
                            recovered.push(info);
                            tracing::info!(
                                "Revived terminal {} after reboot (tmux {})",
                                id,
                                tmux_name
                            );
                            if resume_agents && meta.resume.is_some() {
                                resume_plan.push((id.clone(), meta.resume.clone()));
                            }
                        }
                    }
                }
            }
        }

        // Rewrite file to drop dead sessions
        self.persist();

        // Relaunch the agents off the startup path: a fresh shell needs a
        // moment to come up, and staggering keeps a burst of resumes from
        // landing on the machine at once.
        if !resume_plan.is_empty() {
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(1));
                for (index, (id, command)) in resume_plan.iter().enumerate() {
                    if index > 0 {
                        std::thread::sleep(std::time::Duration::from_secs(2));
                    }
                    let Some(command) = command else { continue };
                    match crate::revive::join_shell_command(&command.argv) {
                        Some(line) => {
                            tracing::info!(
                                "Resuming {:?} session in terminal {}: {}",
                                command.agent,
                                id,
                                line
                            );
                            send_keys_line(id, &line);
                        }
                        None => tracing::warn!(
                            "Not resuming terminal {}: resume argv contains an unquotable token",
                            id
                        ),
                    }
                }
            });
        }

        recovered
    }

    fn persist(&self) {
        let sessions = self.sessions.lock().unwrap();
        let boot_id = crate::revive::current_boot_id();
        let resume_commands = self.resume_commands.lock().unwrap();
        let map: HashMap<String, PersistedSession> = sessions
            .iter()
            .map(|(id, info)| {
                (
                    id.clone(),
                    PersistedSession {
                        title: info.title.clone(),
                        cwd: info.cwd.clone(),
                        cols: info.cols,
                        rows: info.rows,
                        boot_id: boot_id.clone(),
                        resume: resume_commands.get(id).cloned(),
                    },
                )
            })
            .collect();
        drop(resume_commands);
        drop(sessions);

        let path = sessions_file_path();
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(&map) {
            // Write a sibling temp file and rename over the target, so a
            // crash mid-write cannot leave a truncated sessions.json behind.
            let tmp = path.with_extension("json.tmp");
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        }
    }
}

// ── Free helpers ────────────────────────────────────────────────────

/// Leading tmux arguments shared by every tmux invocation (the config
/// file flag). Built once so `new-session` can either run them directly
/// or hand them to the `systemd-run` wrapper.
fn tmux_base_args() -> Vec<String> {
    // -u: UTF-8 whatever the locale says. The agent runs as a service, and a
    // service has no LANG unless someone gives it one; without it tmux
    // decides the terminal cannot show non-ASCII and draws every such
    // character as "_" — a prompt's arrow, an accent in "sautéed", the dots
    // it fills empty space with.
    let mut args = vec!["-u".to_string()];
    let config = tmux_config_path();
    if config.exists() {
        args.push("-f".to_string());
        args.push(config.to_string_lossy().into_owned());
    }
    args
}

/// Why tmux could not be started. "No such file or directory" alone reads like
/// a missing working directory; when the binary is what's missing, say so and
/// show the PATH the node searched — a launchd service has its own, and an
/// app that moved can take the bundled tmux with it.
fn tmux_run_error(what: &str, error: &std::io::Error) -> String {
    if error.kind() == std::io::ErrorKind::NotFound {
        let path = std::env::var("PATH").unwrap_or_default();
        return format!("tmux not found on this node's PATH ({path}). Install tmux, or update Offdesk so the node finds the one it ships with");
    }
    format!("Failed to run {what}: {error}")
}

/// Create a tmux Command with TERM set and our config file.
fn tmux_cmd() -> std::process::Command {
    let mut cmd = std::process::Command::new("tmux");
    set_term_env(&mut cmd);
    cmd.args(tmux_base_args());
    cmd
}

fn set_term_env(cmd: &mut std::process::Command) {
    if std::env::var("TERM").is_err() {
        cmd.env("TERM", "xterm-256color");
    }
    // A tmux server started with no UTF-8 locale hands every shell one, and
    // zsh then prints a Chinese file name as $'\233' escapes. The service
    // unit sets LANG; a node run from a shell or an app without one gets a
    // default here, before the first tmux command can start the server.
    cmd.env("LANG", utf8_locale(std::env::var("LANG").ok().as_deref()));
}

/// The locale a terminal runs with: what is set, when it is UTF-8, else
/// en_US.UTF-8. Never C or POSIX, which is what launchd and a bare `sh` have.
fn utf8_locale(current: Option<&str>) -> String {
    match current {
        Some(lang) if lang.to_ascii_lowercase().replace('-', "").contains("utf8") => lang.to_string(),
        _ => "en_US.UTF-8".to_string(),
    }
}

/// A tmux server that outlives its node keeps the environment it started
/// with — one from before the service set LANG has none, and every shell it
/// spawns from now on is broken in the same way. Set the server's global
/// LANG on every terminal creation: cheap, idempotent, and the only way to
/// reach a server that is already running. Fails harmlessly when no server
/// is up yet; the one `new-session` starts inherits `set_term_env`'s LANG.
fn ensure_utf8_locale() {
    let lang = utf8_locale(std::env::var("LANG").ok().as_deref());
    let _ = tmux_cmd()
        .args(["-L", tmux_socket(), "set-environment", "-g", "LANG", &lang])
        .output();
}

/// Build the command that runs `tmux new-session`. On systemd machines
/// the tmux server is auto-spawned by this call, so it would land inside
/// offdesk-node.service's cgroup; distro tmux builds then stamp every
/// pane's transient scope with `PartOf=offdesk-node.service`, and a node
/// stop/restart cascades SIGTERM to every pane — killing all sessions.
/// Wrapping the spawn in `systemd-run --user --scope` births the server
/// in its own scope, so the `PartOf` chain points there instead and node
/// restarts leave sessions alone. `--collect` garbage-collects the
/// throwaway scopes of later new-session clients; no `--unit`, so
/// concurrent creates get collision-free random names.
fn new_session_cmd(tmux_args: &[String]) -> std::process::Command {
    build_new_session_cmd(tmux_args, systemd_scope_available())
}

fn build_new_session_cmd(tmux_args: &[String], use_systemd_scope: bool) -> std::process::Command {
    let mut cmd = if use_systemd_scope {
        let mut cmd = std::process::Command::new("systemd-run");
        cmd.args(["--user", "--scope", "--collect", "--quiet", "--", "tmux"]);
        cmd
    } else {
        std::process::Command::new("tmux")
    };
    // --scope passes systemd-run's environment through to the child, so
    // setting TERM on this Command works for both variants.
    set_term_env(&mut cmd);
    cmd.args(tmux_args);
    cmd
}

/// Probe once whether `systemd-run --user --scope` works here (Linux
/// with a user systemd manager). Anything else — macOS, non-systemd
/// Linux, missing binary, non-zero exit — keeps the direct spawn.
fn systemd_scope_available() -> bool {
    static AVAILABLE: OnceLock<bool> = OnceLock::new();
    *AVAILABLE.get_or_init(|| {
        let available = cfg!(target_os = "linux")
            && std::process::Command::new("systemd-run")
                .args(["--user", "--scope", "--collect", "--quiet", "true"])
                .status()
                .map(|status| status.success())
                .unwrap_or(false);
        tracing::info!(
            "tmux new-session spawn mode: {}",
            if available {
                "systemd-run scope"
            } else {
                "direct"
            }
        );
        available
    })
}

fn offdesk_dir() -> PathBuf {
    offdesk_protocol::config_dir()
}

fn tmux_config_path() -> PathBuf {
    offdesk_dir().join("tmux.conf")
}

fn user_tmux_config_path() -> PathBuf {
    offdesk_dir().join("tmux.user.conf")
}

fn osc52_script_path() -> PathBuf {
    offdesk_dir().join("osc52copy.sh")
}

/// Build the tmux config string (extracted for testability).
fn build_tmux_config(osc52_script: &str, user_config: &str) -> String {
    let mut config = String::from(
        "\
set -g default-terminal \"xterm-256color\"
# tmux defaults escape-time to 500ms: a lone ESC keypress sits in tmux for
# half a second before reaching the app (vim, Claude Code interrupts). Web
# clients always deliver complete escape sequences in one write, so a tiny
# window is enough to disambiguate.
set -s escape-time 10
set -g status off
set -g prefix None
unbind C-b
set -g mouse on
set -s set-clipboard on
set -g allow-passthrough on
# Re-emit OSC 8 hyperlinks to web attach clients (xterm.js). Without this,
# tmux drops them because TERM xterm-256color is not assumed to support them.
set -as terminal-features \"xterm*:hyperlinks\"
set -g set-titles on
set -g set-titles-string \"#T\"
set -g focus-events on
set -g history-limit 10000
bind -n WheelUpPane if -Ft= '#{mouse_any_flag}' 'send -M' 'if -Ft= \"#{pane_in_mode}\" \"send -M\" \"copy-mode -e\"'
bind -n MouseDrag1Pane if -Ft= '#{mouse_any_flag}' 'send -M' 'copy-mode -eM'
# tmux's default copy-mode wheel bindings jump 5 lines per report. Web
# clients already convert scroll distance into one report per line of
# travel (xterm scrollSensitivity), so 5x on top makes scrolling land in
# lurches. One line per report tracks the finger/trackpad 1:1.
bind -T copy-mode WheelUpPane select-pane \\; send -N1 -X scroll-up
bind -T copy-mode WheelDownPane select-pane \\; send -N1 -X scroll-down
bind -T copy-mode-vi WheelUpPane select-pane \\; send -N1 -X scroll-up
bind -T copy-mode-vi WheelDownPane select-pane \\; send -N1 -X scroll-down
",
    );
    // Drag-select end is conditional on scroll position: back in history,
    // copy-pipe keeps copy-mode so the view doesn't jump to the bottom
    // (PR #223); at the bottom, copy-pipe-and-cancel exits copy-mode
    // immediately (no jump possible there).
    config.push_str(&format!(
        "bind-key -T copy-mode MouseDragEnd1Pane if -Ft= '#{{scroll_position}}' {{ send-keys -X copy-pipe '{} #{{pane_tty}}' }} {{ send-keys -X copy-pipe-and-cancel '{} #{{pane_tty}}' }}\n",
        osc52_script, osc52_script
    ));
    config.push_str(&format!(
        "bind-key -T copy-mode-vi MouseDragEnd1Pane if -Ft= '#{{scroll_position}}' {{ send-keys -X copy-pipe '{} #{{pane_tty}}' }} {{ send-keys -X copy-pipe-and-cancel '{} #{{pane_tty}}' }}\n",
        osc52_script, osc52_script
    ));
    for var in &["CLAUDE_CODE_NO_FLICKER"] {
        if let Ok(val) = std::env::var(var) {
            config.push_str(&format!("set-environment -g {} \"{}\"\n", var, val));
        }
    }
    config.push_str(&format!("source-file -q \"{}\"\n", user_config));
    config
}

const OSC52_SCRIPT: &str =
    "#!/bin/sh\nDATA=$(base64 -w0)\nprintf \"\\033]52;c;%s\\a\" \"$DATA\" > \"$1\"\n";

/// Write a minimal tmux config and the OSC 52 helper script.
fn ensure_tmux_config() {
    let dir = offdesk_dir();
    let _ = std::fs::create_dir_all(&dir);

    let script_path = osc52_script_path();
    let _ = std::fs::write(&script_path, OSC52_SCRIPT);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&script_path, std::fs::Permissions::from_mode(0o755));
    }

    let config_path = tmux_config_path();
    let user_config_path = user_tmux_config_path();
    let config = build_tmux_config(
        script_path.to_str().unwrap_or("osc52copy.sh"),
        user_config_path.to_str().unwrap_or("tmux.user.conf"),
    );
    let _ = std::fs::write(&config_path, config);

    // Reload config into any already-running tmux server so that bindings
    // (e.g. OSC 52 copy) take effect without killing existing sessions.
    let _ = tmux_cmd()
        .args([
            "-L",
            tmux_socket(),
            "source-file",
            config_path.to_str().unwrap_or(""),
        ])
        .status();
}

pub fn check_tmux_available() -> bool {
    tmux_cmd()
        .arg("-V")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// What a terminal's shell, and so any agent started in it, gets as `OFFDESK_SESSION`: the
/// terminal's id. It outlives the agent runs in that terminal, and an agent passes it on
/// so Cloud can tell which session it reports from. Set with `env` on the shell because
/// `set-environment` comes too late for the first shell, and `new-session -e` needs tmux 3.2.
fn session_env(terminal_id: &str) -> String {
    format!("OFFDESK_SESSION={terminal_id}")
}

pub fn tmux_session_name(id: &str) -> String {
    format!("{}{}", tmux_prefix(), id)
}

/// Parse `tmux list-panes -a -F
/// '#{session_name}\t#{pane_title}\t#{pane_current_path}\t#{pane_current_command}\t#{pane_pid}'`
/// output into terminal_id -> PaneInfo. tmux initializes an untouched pane
/// title to the machine hostname, so empty or hostname-equal titles count as
/// "no title" (the caller falls back to the foreground process name). The
/// path and command columns may be missing or empty on older tmux — then
/// there is simply no cwd / command to report. A bare shell counts as "no
/// foreground command".
/// From `list-panes -F "#{pane_id}\t#{session_name}"`: the terminal id of `pane_id`.
fn pane_terminal(listing: &str, pane_id: &str) -> Option<String> {
    listing.lines().find_map(|line| {
        let (pane, session) = line.trim_end_matches('\r').split_once('\t')?;
        (pane == pane_id).then(|| session.strip_prefix(tmux_prefix()).map(str::to_string))?
    })
}

fn parse_pane_info(output: &str, hostname: &str) -> HashMap<String, PaneInfo> {
    let mut panes = HashMap::new();
    for line in output.lines() {
        let mut parts = line.splitn(6, '\t');
        let Some(session_name) = parts.next() else {
            continue;
        };
        let Some(terminal_id) = session_name.strip_prefix(tmux_prefix()) else {
            continue;
        };
        let title = parts
            .next()
            .map(str::trim)
            .filter(|title| !title.is_empty() && *title != hostname)
            .map(str::to_string);
        let cwd = parts
            .next()
            .map(str::trim)
            .filter(|path| !path.is_empty())
            .map(str::to_string);
        let current_command = parts
            .next()
            .map(str::trim)
            .filter(|cmd| !cmd.is_empty() && !is_shell_name(cmd))
            .map(str::to_string);
        let pid = parts.next().and_then(|value| value.trim().parse().ok());
        let activity_ms = parts
            .next()
            .and_then(|value| value.trim().parse::<i64>().ok())
            .filter(|seconds| *seconds > 0)
            .map(|seconds| seconds * 1000);
        if title.is_none() && cwd.is_none() && current_command.is_none() && activity_ms.is_none() {
            continue;
        }
        panes.insert(
            terminal_id.to_string(),
            PaneInfo {
                pid,
                title,
                cwd,
                current_command,
                activity_ms,
            },
        );
    }
    panes
}

/// The machine hostname: $HOSTNAME first, the OS resolver as fallback.
/// Empty string when neither works, which disables the hostname filter.
fn current_hostname() -> String {
    std::env::var("HOSTNAME")
        .ok()
        .filter(|value| !value.is_empty())
        .or_else(|| {
            hostname::get()
                .ok()
                .map(|name| name.to_string_lossy().into_owned())
        })
        .unwrap_or_default()
}

fn clear_pane_title_args(tmux_name: &str) -> [&str; 7] {
    ["-L", tmux_socket(), "select-pane", "-t", tmux_name, "-T", ""]
}

fn sessions_file_path() -> PathBuf {
    offdesk_dir().join("sessions.json")
}

fn load_sessions_file() -> HashMap<String, PersistedSession> {
    let path = sessions_file_path();
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// List live session names, propagating transport/command errors instead of
/// collapsing them into an empty list. Callers that act destructively on
/// missing sessions (like `SessionWatcher`) MUST use this so a transient RPC
/// timeout or OOM stall never looks like "every terminal died".
pub fn try_tmux_list_sessions() -> Result<Vec<String>, String> {
    #[cfg(unix)]
    if use_native_pty_backend() {
        return crate::pty_daemon::try_list_sessions().map(|sessions| {
            sessions
                .into_iter()
                .map(|s| tmux_session_name(&s.id))
                .collect()
        });
    }
    try_sessions_on_socket(tmux_socket())
}

/// List sessions on a named socket without consulting `tmux_naming()` —
/// this is what `tmux_naming()` itself uses to probe both sockets.
fn sessions_on_socket(socket: &str) -> Vec<String> {
    try_sessions_on_socket(socket).unwrap_or_default()
}

fn is_tmux_no_server_stderr(stderr: &str) -> bool {
    stderr.contains("no server running")
        || stderr.contains("No such file or directory")
        || stderr.contains("failed to connect to server")
}

fn try_sessions_on_socket(socket: &str) -> Result<Vec<String>, String> {
    let output = tmux_cmd()
        .args(["-L", socket, "list-sessions", "-F", "#{session_name}"])
        .output()
        .map_err(|e| format!("tmux list-sessions failed to execute: {}", e))?;

    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(|s| s.to_string())
            .collect());
    }

    let stderr = String::from_utf8_lossy(&output.stderr);
    // tmux exits 1 with one of these messages when the server genuinely has no
    // sessions running on this socket.
    if is_tmux_no_server_stderr(&stderr) {
        return Ok(Vec::new());
    }

    Err(format!(
        "tmux list-sessions exited {}: {}",
        output.status,
        stderr.trim()
    ))
}

/// Type one command line into a tmux session and press Enter. Literal
/// send-keys (-l) so the text is never interpreted as key names.
fn send_keys_line(id: &str, line: &str) {
    #[cfg(unix)]
    if use_native_pty_backend() {
        let mut payload = Vec::with_capacity(line.len() + 1);
        payload.extend_from_slice(line.as_bytes());
        payload.push(b'\r');
        if let Err(err) = crate::pty_daemon::write_input(id, &payload) {
            tracing::warn!("Failed to write resume command to native terminal {}: {}", id, err);
        }
        return;
    }
    let tmux_name = tmux_session_name(id);
    let _ = tmux_cmd()
        .args([
            "-L",
            tmux_socket(),
            "send-keys",
            "-l",
            "-t",
            &tmux_name,
            line,
        ])
        .status();
    let _ = tmux_cmd()
        .args(["-L", tmux_socket(), "send-keys", "-t", &tmux_name, "Enter"])
        .status();
}

fn tmux_kill_session(id: &str) {
    let name = tmux_session_name(id);
    let _ = tmux_cmd()
        .args(["-L", tmux_socket(), "kill-session", "-t", &name])
        .status();
}

/// Spawn a fresh `tmux attach` for the given session id.
///
/// Returns the attach's PTY writer, reader, and the child process handle.
/// Caller owns the lifecycle: drop / kill the child to detach. Used by
/// `crate::attach::AttachManager` to give each browser its own tmux client
/// view of the session.
pub fn spawn_tmux_attach(session_id: &str, cols: u16, rows: u16) -> Result<TmuxAttach, String> {
    let tmux_name = tmux_session_name(session_id);
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed to open pty: {}", e))?;
    let portable_pty::PtyPair { slave, master } = pair;

    let mut cmd = CommandBuilder::new("tmux");
    // -u for the same reason as in tmux_base_args: the attaching client is
    // what decides how the screen is drawn, and this one is always UTF-8.
    cmd.args(["-u", "-L", tmux_socket(), "attach-session", "-t", &tmux_name]);
    let term = std::env::var("TERM").unwrap_or_else(|_| "xterm-256color".to_string());
    cmd.env("TERM", term);
    if std::env::var("LANG").is_err() {
        cmd.env("LANG", "en_US.UTF-8");
    }

    let child = slave
        .spawn_command(cmd)
        .map_err(|e| format!("Failed to spawn tmux attach: {}", e))?;
    drop(slave);

    let writer = master
        .take_writer()
        .map_err(|e| format!("Failed to get writer: {}", e))?;
    let reader = master
        .try_clone_reader()
        .map_err(|e| format!("Failed to get reader: {}", e))?;

    Ok(TmuxAttach {
        writer,
        reader,
        child,
        master,
    })
}

/// Resize the tmux window for a session. With `window-size manual` set in
/// tmux.conf, this is the single source of truth for window sizing —
/// clients attaching/detaching no longer auto-resize.
/// Force a full redraw of one tmux client, identified by the pid of its
/// `tmux attach` process. Used after the hub dropped output frames for a
/// slow browser: the hub keeps no bytes to retransmit, so a redraw is the
/// only way to repair that client's screen. Both subprocess calls are
/// best-effort — a vanished client just means there is nothing to repair.
pub fn refresh_tmux_client_by_pid(pid: u32) {
    let output = tmux_cmd()
        .args([
            "-L",
            tmux_socket(),
            "list-clients",
            "-F",
            "#{client_pid}\t#{client_tty}",
        ])
        .output();
    let Ok(out) = output else { return };
    if !out.status.success() {
        return;
    }
    let pid_text = pid.to_string();
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        let mut parts = line.splitn(2, '\t');
        if parts.next() != Some(pid_text.as_str()) {
            continue;
        }
        if let Some(tty) = parts.next().map(str::trim).filter(|tty| !tty.is_empty()) {
            let _ = tmux_cmd()
                .args(["-L", tmux_socket(), "refresh-client", "-t", tty])
                .status();
        }
        return;
    }
}

pub fn tmux_resize_window(session_id: &str, cols: u16, rows: u16) {
    #[cfg(unix)]
    if use_native_pty_backend() {
        let _ = crate::pty_daemon::resize_session(session_id, cols, rows);
        return;
    }
    let name = tmux_session_name(session_id);
    let _ = tmux_cmd()
        .args([
            "-L",
            tmux_socket(),
            "resize-window",
            "-t",
            &name,
            "-x",
            &cols.to_string(),
            "-y",
            &rows.to_string(),
        ])
        .status();
}

/// The size tmux actually gave the window — what every client sees, and
/// what the hub should record. A resize request is a request: tmux clamps
/// it, and with `window-size manual` the window keeps the last size any
/// controller set, however many clients attach since.
pub fn tmux_window_size(session_id: &str) -> Option<(u16, u16)> {
    #[cfg(unix)]
    if use_native_pty_backend() {
        return crate::pty_daemon::list_sessions()
            .into_iter()
            .find(|s| s.id == session_id)
            .and_then(|s| (s.cols > 0 && s.rows > 0).then_some((s.cols, s.rows)));
    }
    let name = tmux_session_name(session_id);
    let output = tmux_cmd()
        .args([
            "-L",
            tmux_socket(),
            "display-message",
            "-p",
            "-t",
            &name,
            "#{window_width} #{window_height}",
        ])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut parts = text.split_whitespace();
    let cols = parts.next()?.parse::<u16>().ok()?;
    let rows = parts.next()?.parse::<u16>().ok()?;
    (cols > 0 && rows > 0).then_some((cols, rows))
}

fn detect_login_shell() -> String {
    let user = std::env::var("USER").unwrap_or_default();
    if !user.is_empty() {
        if let Some(shell) = detect_shell_for_user(&user) {
            return shell;
        }
    }
    std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string())
}

/// Query the system user database for the login shell.
/// Uses `dscl` on macOS, `getent` on Linux.
fn detect_shell_for_user(user: &str) -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let output = std::process::Command::new("dscl")
            .args([".", "-read", &format!("/Users/{user}"), "UserShell"])
            .output()
            .ok()?;
        let line = String::from_utf8(output.stdout).ok()?;
        let shell = line.trim().strip_prefix("UserShell:")?.trim();
        if !shell.is_empty() && std::path::Path::new(shell).exists() {
            return Some(shell.to_string());
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let output = std::process::Command::new("getent")
            .args(["passwd", user])
            .output()
            .ok()?;
        let line = String::from_utf8(output.stdout).ok()?;
        let shell = line.trim().rsplit(':').next()?;
        if !shell.is_empty() && std::path::Path::new(shell).exists() {
            return Some(shell.to_string());
        }
    }
    None
}

fn is_shell_name(cmd: &str) -> bool {
    matches!(
        cmd,
        "bash" | "zsh" | "fish" | "sh" | "dash" | "ksh" | "csh" | "tcsh" | "nu" | "nushell"
    )
}

/// Directory to recreate a revived session in: the persisted cwd when it
/// still exists, else $HOME (then "/" if even that is unknown).
fn revive_cwd(persisted: &str) -> String {
    if !persisted.is_empty() && std::path::Path::new(&resolve_cwd(persisted)).is_dir() {
        persisted.to_string()
    } else {
        std::env::var("HOME").unwrap_or_else(|_| "/".into())
    }
}

pub(crate) fn resolve_cwd(cwd: &str) -> String {
    if cwd.starts_with("~/") || cwd == "~" {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/".to_string());
        cwd.replacen('~', &home, 1)
    } else {
        cwd.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_sessions_file_entries_deserialize_with_no_revive_fields() {
        let json = r#"{ "id-1": { "title": "t", "cwd": "/tmp", "cols": 80, "rows": 24 } }"#;
        let parsed: HashMap<String, PersistedSession> = serde_json::from_str(json).unwrap();

        let entry = &parsed["id-1"];
        assert_eq!(entry.title, "t");
        assert_eq!(entry.boot_id, None);
        assert_eq!(entry.resume, None);
    }

    #[test]
    fn the_locale_a_terminal_gets_is_always_utf8() {
        assert_eq!(utf8_locale(Some("en_AU.UTF-8")), "en_AU.UTF-8");
        assert_eq!(utf8_locale(Some("zh_CN.utf8")), "zh_CN.utf8");
        assert_eq!(utf8_locale(Some("C")), "en_US.UTF-8");
        assert_eq!(utf8_locale(Some("POSIX")), "en_US.UTF-8");
        assert_eq!(utf8_locale(None), "en_US.UTF-8");
    }

    #[test]
    fn tmux_config_contains_mouse_and_clipboard() {
        let content = build_tmux_config("/tmp/osc52copy.sh", "/tmp/tmux.user.conf");
        assert!(
            content.contains("set -g set-titles on"),
            "tmux must emit pane title changes to attached clients"
        );
        assert!(
            content.contains("set -g set-titles-string \"#T\""),
            "tmux client titles must contain only the pane title"
        );
        assert!(
            !content.contains("#S:#I:#W"),
            "tmux client titles must not add session or window decoration"
        );
        assert!(content.contains("set -g mouse on"), "missing mouse on");
        assert!(
            content.contains("set -s set-clipboard on"),
            "missing set-clipboard"
        );
        assert!(
            content.contains("set -g history-limit 10000"),
            "missing history-limit"
        );
        assert!(
            content.contains("set -s escape-time 10"),
            "missing escape-time override (tmux's 500ms default delays a lone ESC)"
        );
        assert!(
            content.contains("copy-pipe '/tmp/osc52copy.sh #{pane_tty}'"),
            "missing osc52 copy binding that keeps tmux copy-mode active"
        );
        // Drag-select must enter copy-mode with scroll-exit (-e) plus -M
        // (mouse drag init), otherwise scrolling down can never leave it.
        assert!(
            content.contains(
                "bind -n MouseDrag1Pane if -Ft= '#{mouse_any_flag}' 'send -M' 'copy-mode -eM'"
            ),
            "missing MouseDrag1Pane override that enters copy-mode with -eM"
        );
        // MouseDragEnd1Pane must be conditional on #{scroll_position}: back
        // in history -> copy-pipe (stay, no jump to bottom); at the bottom ->
        // copy-pipe-and-cancel (copy and leave copy-mode immediately).
        for table in ["copy-mode", "copy-mode-vi"] {
            let binding = content
                .lines()
                .find(|l| l.starts_with(&format!("bind-key -T {} MouseDragEnd1Pane", table)))
                .unwrap_or_else(|| panic!("missing MouseDragEnd1Pane binding for {}", table));
            assert!(
                binding.contains("'#{scroll_position}'"),
                "{} MouseDragEnd1Pane must branch on #{{scroll_position}}",
                table
            );
            assert!(
                binding.contains("copy-pipe '/tmp/osc52copy.sh #{pane_tty}'"),
                "{} MouseDragEnd1Pane must keep a copy-pipe branch with the osc52 script",
                table
            );
            assert!(
                binding.contains("copy-pipe-and-cancel '/tmp/osc52copy.sh #{pane_tty}'"),
                "{} MouseDragEnd1Pane must have a copy-pipe-and-cancel branch with the osc52 script",
                table
            );
        }
        assert!(
            content.contains("WheelUpPane") && content.contains("copy-mode -e"),
            "missing scroll-to-copy-mode binding"
        );
        // Copy-mode wheel must scroll one line per report (tmux defaults to
        // 5), or web-client scrolling lands in 5-line lurches.
        for table in ["copy-mode", "copy-mode-vi"] {
            for (event, action) in
                [("WheelUpPane", "scroll-up"), ("WheelDownPane", "scroll-down")]
            {
                let line = format!(
                    "bind -T {} {} select-pane \\; send -N1 -X {}",
                    table, event, action
                );
                assert!(
                    content.contains(&line),
                    "missing 1-line wheel binding: {}",
                    line
                );
            }
        }
        // window-size is set per-session in create_terminal (after new-session)
        // rather than via the global config, because tmux 3.3a's server
        // crashes during startup if `set -g window-size manual` is in the
        // config before any client has established a base size.
        assert!(
            !content.contains("window-size manual"),
            "window-size manual should NOT be in the global config"
        );
        assert!(
            content.contains("source-file -q \"/tmp/tmux.user.conf\""),
            "missing user config source"
        );
    }

    #[test]
    fn tmux_config_enables_hyperlinks_terminal_feature() {
        let content = build_tmux_config("/tmp/osc52copy.sh", "/tmp/tmux.user.conf");
        assert!(
            content.contains(r#"set -as terminal-features "xterm*:hyperlinks""#),
            "tmux must advertise hyperlinks so OSC 8 is re-emitted to xterm.js attach clients"
        );
    }

    #[test]
    fn pane_process_identity_is_parsed_without_changing_command() {
        let panes = parse_pane_info("odk_a\ttradebase\t/same/path\tcodex\t123\n", "dev");
        assert_eq!(panes["a"].pid, Some(123));
        assert_eq!(panes["a"].current_command.as_deref(), Some("codex"));
    }

    #[test]
    fn panes_map_to_this_nodes_terminals_only() {
        let prefix = tmux_prefix();
        let listing = format!("%1\t{prefix}abc\n%2\tsomeone-elses\n%30\t{prefix}def\r\n");
        assert_eq!(pane_terminal(&listing, "%1").as_deref(), Some("abc"));
        assert_eq!(pane_terminal(&listing, "%30").as_deref(), Some("def"));
        assert_eq!(pane_terminal(&listing, "%2"), None);
        assert_eq!(pane_terminal(&listing, "%3"), None);
    }

    #[test]
    fn parse_pane_info_maps_sessions_back_to_terminal_ids() {
        let panes = parse_pane_info(
            "odk_aaa\tfix the bug\t/home/user\nodk_bbb\t✳ 了解项目\t/src\n",
            "dev",
        );
        assert_eq!(
            panes.get("aaa"),
            Some(&PaneInfo {
                title: Some("fix the bug".to_string()),
                cwd: Some("/home/user".to_string()),
                ..PaneInfo::default()
            })
        );
        assert_eq!(
            panes.get("bbb"),
            Some(&PaneInfo {
                title: Some("✳ 了解项目".to_string()),
                cwd: Some("/src".to_string()),
                ..PaneInfo::default()
            })
        );
    }

    #[test]
    fn parse_pane_info_skips_empty_and_hostname_titles() {
        let panes = parse_pane_info(
            "odk_aaa\t\t/home/user\nodk_bbb\tdev\t/dev\nodk_ccc\treal title\t/tmp\n",
            "dev",
        );
        assert_eq!(
            panes.get("aaa"),
            Some(&PaneInfo {
                title: None,
                cwd: Some("/home/user".to_string()),
                ..PaneInfo::default()
            })
        );
        assert_eq!(
            panes.get("bbb"),
            Some(&PaneInfo {
                title: None,
                cwd: Some("/dev".to_string()),
                ..PaneInfo::default()
            })
        );
        assert_eq!(
            panes.get("ccc").and_then(|info| info.title.as_deref()),
            Some("real title")
        );
    }

    #[test]
    fn parse_pane_info_skips_malformed_lines_and_foreign_sessions() {
        let panes = parse_pane_info("no tab here\nother-session\ttitle\t/tmp\n\n", "dev");
        assert!(panes.is_empty());
    }

    #[test]
    fn parse_pane_info_tolerates_crlf() {
        let panes = parse_pane_info("odk_aaa\tfix the bug\t/home/user\r\n", "dev");
        assert_eq!(
            panes.get("aaa"),
            Some(&PaneInfo {
                title: Some("fix the bug".to_string()),
                cwd: Some("/home/user".to_string()),
                ..PaneInfo::default()
            })
        );
    }

    #[test]
    fn parse_pane_info_handles_a_missing_path_column() {
        let panes = parse_pane_info("odk_aaa\tfix the bug\n", "dev");
        assert_eq!(
            panes.get("aaa"),
            Some(&PaneInfo {
                title: Some("fix the bug".to_string()),
                cwd: None,
                ..PaneInfo::default()
            })
        );
    }

    #[test]
    fn parse_pane_info_skips_an_empty_path() {
        let panes = parse_pane_info("odk_aaa\tfix the bug\t\n", "dev");
        assert_eq!(
            panes.get("aaa"),
            Some(&PaneInfo {
                title: Some("fix the bug".to_string()),
                cwd: None,
                ..PaneInfo::default()
            })
        );
        // No title and no path at all → no entry.
        let panes = parse_pane_info("odk_aaa\t\t\n", "dev");
        assert!(panes.is_empty());
    }

    #[test]
    fn parse_pane_info_extracts_a_foreground_command_but_not_a_shell() {
        let panes = parse_pane_info(
            "odk_aaa\t\t/home/user\tnvim\nodk_bbb\t\t/tmp\tfish\nodk_ccc\t\t\tcargo\n",
            "dev",
        );
        assert_eq!(
            panes.get("aaa").and_then(|i| i.current_command.as_deref()),
            Some("nvim")
        );
        // A bare shell is "no foreground command".
        assert_eq!(panes.get("bbb").and_then(|i| i.current_command.as_deref()), None);
        // Command alone is enough to keep the entry.
        assert_eq!(
            panes.get("ccc").and_then(|i| i.current_command.as_deref()),
            Some("cargo")
        );
    }

    #[test]
    fn parse_pane_info_reads_the_window_activity_in_ms() {
        let panes = parse_pane_info(
            "odk_aaa\t\t/home/user\tnvim\t42\t1792915200\nodk_bbb\t\t/tmp\t\t43\t\n",
            "dev",
        );
        assert_eq!(panes.get("aaa").and_then(|i| i.activity_ms), Some(1_792_915_200_000));
        assert_eq!(panes.get("bbb").and_then(|i| i.activity_ms), None);
    }

    #[test]
    fn is_shell_name_recognizes_shells() {
        assert!(is_shell_name("bash"));
        assert!(is_shell_name("zsh"));
        assert!(is_shell_name("fish"));
        assert!(is_shell_name("sh"));
        assert!(is_shell_name("dash"));
        assert!(is_shell_name("nu"));
        assert!(!is_shell_name("vim"));
        assert!(!is_shell_name("python"));
        assert!(!is_shell_name("cargo"));
        assert!(!is_shell_name("node"));
    }

    #[test]
    fn a_terminal_names_its_session() {
        assert_eq!(session_env("4ec9c855"), "OFFDESK_SESSION=4ec9c855");
    }

    #[test]
    fn new_session_cmd_wraps_in_systemd_scope_when_available() {
        let tmux_args: Vec<String> = [
            "-L",
            tmux_socket(),
            "new-session",
            "-d",
            "-s",
            "odk_terminal-a",
            "-x",
            "80",
            "-y",
            "24",
            "-c",
            "/tmp",
            "/bin/bash",
        ]
        .into_iter()
        .map(String::from)
        .collect();
        let cmd = build_new_session_cmd(&tmux_args, true);
        assert_eq!(cmd.get_program(), "systemd-run");
        let args: Vec<String> = cmd
            .get_args()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect();
        let mut expected: Vec<String> = ["--user", "--scope", "--collect", "--quiet", "--", "tmux"]
            .into_iter()
            .map(String::from)
            .collect();
        expected.extend(tmux_args.iter().cloned());
        assert_eq!(args, expected);
    }

    #[test]
    fn new_session_cmd_falls_back_to_direct_tmux_spawn() {
        let tmux_args: Vec<String> = ["-L", tmux_socket(), "new-session", "-d", "-s", "odk_terminal-a"]
            .into_iter()
            .map(String::from)
            .collect();
        let cmd = build_new_session_cmd(&tmux_args, false);
        assert_eq!(cmd.get_program(), "tmux");
        let args: Vec<String> = cmd
            .get_args()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect();
        assert_eq!(args, tmux_args);
    }

    #[test]
    fn revive_cwd_prefers_the_persisted_path() {
        let dir = std::env::temp_dir();
        let dir = dir.to_str().unwrap();
        assert_eq!(revive_cwd(dir), dir);
    }

    #[test]
    fn revive_cwd_falls_back_to_home_when_the_directory_is_gone() {
        let expected = std::env::var("HOME").unwrap_or_else(|_| "/".into());
        assert_eq!(revive_cwd("/nonexistent/offdesk-revive-test"), expected);
    }

    #[test]
    fn revive_cwd_falls_back_to_home_when_persisted_is_empty() {
        let expected = std::env::var("HOME").unwrap_or_else(|_| "/".into());
        assert_eq!(revive_cwd(""), expected);
    }

    #[test]
    fn clear_pane_title_targets_the_new_sessions_active_pane() {
        assert_eq!(
            clear_pane_title_args("odk_terminal-a"),
            [
                "-L",
                tmux_socket(),
                "select-pane",
                "-t",
                "odk_terminal-a",
                "-T",
                ""
            ]
        );
    }

    #[test]
    fn a_missing_tmux_names_the_path_it_was_looked_up_on() {
        let missing = std::io::Error::from(std::io::ErrorKind::NotFound);
        let message = tmux_run_error("tmux", &missing);
        assert!(message.starts_with("tmux not found on this node's PATH ("), "{message}");
        let denied = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        assert!(tmux_run_error("tmux send-keys", &denied).starts_with("Failed to run tmux send-keys: "));
    }

    #[test]
    fn tmux_no_server_stderr_only_matches_genuine_absence() {
        assert!(is_tmux_no_server_stderr("no server running on /tmp/tmux-1000/offdesk\n"));
        assert!(is_tmux_no_server_stderr(
            "error connecting to /tmp/tmux-1000/offdesk (No such file or directory)\n"
        ));
        assert!(is_tmux_no_server_stderr("failed to connect to server\n"));
        assert!(!is_tmux_no_server_stderr("cannot allocate memory\n"));
        assert!(!is_tmux_no_server_stderr(""));
    }
}
