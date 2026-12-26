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
static TMUX_BIN: OnceLock<PathBuf> = OnceLock::new();

/// Path to the `tmux` executable to invoke. Defaults to `"tmux"` (resolved via
/// `PATH`) unless `resolve_tmux_bin()` pinned a specific binary matching the
/// version of an already-running `tmux -L <socket>` server.
pub(crate) fn tmux_bin() -> &'static std::ffi::OsStr {
    TMUX_BIN
        .get()
        .map(|p| p.as_os_str())
        .unwrap_or_else(|| std::ffi::OsStr::new("tmux"))
}

fn parse_tmux_version(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let version = trimmed.strip_prefix("tmux ").unwrap_or(trimmed).trim();
    (!version.is_empty()).then(|| version.to_string())
}

fn probe_tmux_version(bin: &std::path::Path) -> Option<String> {
    let out = std::process::Command::new(bin).arg("-V").output().ok()?;
    if !out.status.success() {
        return None;
    }
    parse_tmux_version(&String::from_utf8_lossy(&out.stdout))
}

fn candidate_tmux_paths() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    let mut push_unique = |path: PathBuf| {
        if !candidates.contains(&path) {
            candidates.push(path);
        }
    };
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            push_unique(dir.join("tmux"));
        }
    }
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            if !dir.as_os_str().is_empty() {
                push_unique(dir.join("tmux"));
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        push_unique(PathBuf::from(
            "/Applications/Offdesk.app/Contents/MacOS/tmux",
        ));
        push_unique(PathBuf::from(
            "/Applications/Offdesk Dev.app/Contents/MacOS/tmux",
        ));
        if let Some(home) = dirs::home_dir() {
            push_unique(home.join("Applications/Offdesk.app/Contents/MacOS/tmux"));
            push_unique(home.join("Applications/Offdesk Dev.app/Contents/MacOS/tmux"));
        }
    }
    candidates.into_iter().filter(|p| p.is_file()).collect()
}

fn select_matching_tmux_bin(
    server_version: &str,
    candidates: &[PathBuf],
    probe: impl Fn(&std::path::Path) -> Option<String>,
) -> Option<PathBuf> {
    candidates
        .iter()
        .find(|path| probe(path.as_path()).as_deref() == Some(server_version))
        .cloned()
}

/// When an existing `tmux -L <socket>` server was started by an older or bundled
/// `tmux` binary (e.g. bundled `tmux 3.5a` while Homebrew later installed `tmux
/// 3.7c` earlier in `PATH`), `tmux 3.7c attach-session` exits immediately with
/// `open terminal failed: not a terminal`. Probe the running server's version
/// and pin a matching `tmux` binary if the default `PATH` binary differs.
fn resolve_tmux_bin() {
    let out = std::process::Command::new("tmux")
        .args(["-L", tmux_socket(), "display-message", "-p", "#{version}"])
        .output();
    let Ok(out) = out else { return };
    if !out.status.success() {
        return;
    }
    let Some(server_version) = parse_tmux_version(&String::from_utf8_lossy(&out.stdout)) else {
        return;
    };
    let default_version = probe_tmux_version(std::path::Path::new("tmux"));
    if default_version.as_deref() == Some(server_version.as_str()) {
        return;
    }
    let candidates = candidate_tmux_paths();
    if let Some(matched) =
        select_matching_tmux_bin(&server_version, &candidates, probe_tmux_version)
    {
        tracing::warn!(
            default_tmux = ?default_version,
            server_version = %server_version,
            matched = %matched.display(),
            "tmux binary on PATH differs from running tmux server; pinning matching binary"
        );
        let _ = TMUX_BIN.set(matched);
    } else {
        tracing::warn!(
            default_tmux = ?default_version,
            server_version = %server_version,
            "running tmux server version differs from PATH tmux and no matching binary was found"
        );
    }
}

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

/// Whether this node uses the pure-Rust persistent `pty-daemon` backend
/// instead of `tmux`: opt-in on Unix (`OFFDESK_PTY_BACKEND=native`), and
/// always on Windows, which has no tmux (the daemon drives ConPTY there).
pub fn use_native_pty_backend() -> bool {
    #[cfg(windows)]
    {
        true
    }
    #[cfg(unix)]
    {
        std::env::var("OFFDESK_PTY_BACKEND")
            .map(|v| v.trim().eq_ignore_ascii_case("native"))
            .unwrap_or(false)
    }
    #[cfg(not(any(unix, windows)))]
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
pub(crate) struct PersistedSession {
    pub(crate) title: String,
    pub(crate) cwd: String,
    pub(crate) cols: u16,
    pub(crate) rows: u16,
    /// Boot id of the machine when this entry was last written. A mismatch
    /// at startup proves the machine rebooted and the tmux session died
    /// with it, making the entry a revive candidate.
    #[serde(default)]
    pub(crate) boot_id: Option<String>,
    /// True when the terminal was intentionally hibernated (process tree torn
    /// down to free memory while keeping its `terminal_id` and resume state).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) hibernated: bool,
    /// Sanitized resume command for the agent that was running in this
    /// pane, refreshed by the periodic pane poll.
    #[serde(default)]
    pub(crate) resume: Option<crate::revive::ResumeCommand>,
}

/// Metadata retained in memory for an intentionally hibernated terminal so
/// `SessionWatcher` does not treat it as unexpectedly dead and offline
/// transcript reads / reboots preserve its resume state.
#[derive(Debug, Clone)]
pub struct HibernatedSession {
    pub title: String,
    pub cwd: String,
    pub cols: u16,
    pub rows: u16,
    pub resume: Option<crate::revive::ResumeCommand>,
    pub session_id: Option<String>,
    pub agent: Option<offdesk_protocol::RunAgent>,
}

/// How long a resolved `(agent, transcript path)` entry stays valid on the 5s
/// metadata poll before re-scanning the process table (catches `/clear` / `/resume`
/// session rotations while eliminating `/proc` + `open_files` scans on steady ticks).
const TRANSCRIPT_CACHE_TTL: std::time::Duration = std::time::Duration::from_secs(30);

/// How long resolved Codex pane titles stay valid when pane PID / command haven't
/// changed.
const CODEX_TITLE_CACHE_TTL: std::time::Duration = std::time::Duration::from_secs(60);

/// How long resolved revive commands stay valid when pane PID / command haven't
/// changed (hibernation and rewind always re-probe fresh on demand).
const REVIVE_CACHE_TTL: std::time::Duration = std::time::Duration::from_secs(60);

#[derive(Debug, Clone)]
pub(crate) struct CachedTranscriptMeta {
    pub(crate) pane_pid: Option<u32>,
    pub(crate) pane_title: Option<String>,
    pub(crate) current_command: Option<String>,
    pub(crate) pane_activity_ms: Option<i64>,
    pub(crate) agent: Option<offdesk_protocol::RunAgent>,
    pub(crate) format: Option<crate::agent_transcript::Format>,
    pub(crate) path: Option<PathBuf>,
    pub(crate) file_len: u64,
    pub(crate) file_mtime_ns: Option<u128>,
    pub(crate) transcript_mtime_ms: Option<i64>,
    pub(crate) last_message: Option<crate::agent_transcript::LastMessage>,
    pub(crate) resolved_at: std::time::Instant,
}

#[derive(Debug, PartialEq, Eq)]
struct CodexPaneFingerprint {
    pane_pid: Option<u32>,
    current_command: Option<String>,
    untitled_activity_ms: Option<i64>,
}

#[derive(Debug, Default)]
struct CachedCodexTitles {
    fingerprints: HashMap<String, CodexPaneFingerprint>,
    titles: HashMap<String, String>,
    resolved_at: Option<std::time::Instant>,
}

type AgentTranscriptPoll = (
    HashMap<String, Option<offdesk_protocol::RunAgent>>,
    HashMap<String, i64>,
    HashMap<String, crate::agent_transcript::LastMessage>,
);

#[derive(Debug, Clone)]
struct CachedReviveProbe {
    pane_pid: Option<u32>,
    current_command: Option<String>,
    activity_ms: Option<i64>,
    has_resume: bool,
    resolved_at: std::time::Instant,
}

/// Single `stat` syscall returning `(file_len, mtime_ns, mtime_ms)` for cache
/// invalidation without opening or reading the transcript file.
fn file_stat_fingerprint(path: &std::path::Path) -> Option<(u64, Option<u128>, Option<i64>)> {
    let meta = std::fs::metadata(path).ok()?;
    let len = meta.len();
    let mtime_ns = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos());
    let mtime_ms = mtime_ns
        .and_then(|ns| i64::try_from(ns / 1_000_000).ok())
        .filter(|ms| *ms > 0);
    Some((len, mtime_ns, mtime_ms))
}

/// Lightweight metadata holder for tmux-backed terminals.
///
/// The new architecture spawns one `tmux attach` subprocess per browser
/// (see `crate::attach::AttachManager`). PtyManager is no longer in the
/// byte-streaming path: it just creates / destroys tmux sessions, persists
/// their metadata to disk, and answers metadata queries.
pub struct PtyManager {
    codex_titles: crate::codex_title::SessionTitles,
    /// Per-terminal cached agent + transcript path/stat/last message metadata
    /// so steady 5s polls only run `stat()` instead of `/proc` + `open_files` +
    /// JSONL tail reads.
    transcript_cache: Mutex<HashMap<String, CachedTranscriptMeta>>,
    /// Cached Codex pane titles for `try_pane_infos` so steady 5s polls skip
    /// repeated `/proc` + `open_files` + SQLite lookups.
    codex_title_cache: Mutex<CachedCodexTitles>,
    /// Per-terminal cache for `update_revive_snapshots` so steady 5s polls skip
    /// repeated `/proc` + `open_files` + `~/.claude/sessions` scans.
    revive_cache: Mutex<HashMap<String, CachedReviveProbe>>,
    sessions: Arc<Mutex<HashMap<String, SessionInfo>>>,
    /// Intentionally hibernated terminals, keyed by terminal id.
    hibernated_sessions: Arc<Mutex<HashMap<String, HibernatedSession>>>,
    /// Resume commands captured by the periodic pane poll, keyed by terminal
    /// id. Persisted alongside the session metadata so a revived entry keeps
    /// its resume command across the rewrite.
    resume_commands: Mutex<HashMap<String, crate::revive::ResumeCommand>>,
    /// Per-terminal previous CPU tick sample for pre-flight idle checks.
    cpu_tick_samples: Mutex<HashMap<String, (u64, std::time::Instant)>>,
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
                transcript_cache: Mutex::new(HashMap::new()),
                codex_title_cache: Mutex::new(CachedCodexTitles::default()),
                revive_cache: Mutex::new(HashMap::new()),
                sessions: Arc::new(Mutex::new(HashMap::new())),
                hibernated_sessions: Arc::new(Mutex::new(HashMap::new())),
                resume_commands: Mutex::new(HashMap::new()),
                cpu_tick_samples: Mutex::new(HashMap::new()),
            };
        }
        if !check_tmux_available() {
            panic!(
                "tmux not found in PATH. offdesk-node requires tmux. \
                 Install tmux via your package manager and try again."
            );
        }
        resolve_tmux_naming();
        resolve_tmux_bin();
        ensure_tmux_config();
        Self {
            codex_titles: Default::default(),
            transcript_cache: Mutex::new(HashMap::new()),
            codex_title_cache: Mutex::new(CachedCodexTitles::default()),
            revive_cache: Mutex::new(HashMap::new()),
            sessions: Arc::new(Mutex::new(HashMap::new())),
            hibernated_sessions: Arc::new(Mutex::new(HashMap::new())),
            resume_commands: Mutex::new(HashMap::new()),
            cpu_tick_samples: Mutex::new(HashMap::new()),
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

        #[cfg(any(unix, windows))]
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
        let removed_hibernated = self
            .hibernated_sessions
            .lock()
            .map_err(|e| format!("Lock poisoned: {}", e))?
            .remove(id);
        if removed.is_some() {
            #[cfg(any(unix, windows))]
            if use_native_pty_backend() {
                let _ = crate::pty_daemon::destroy_session_graceful(id, 3_000);
            } else {
                tmux_kill_session(id);
            }
            #[cfg(not(any(unix, windows)))]
            tmux_kill_session(id);
            self.resume_commands.lock().unwrap().remove(id);
            self.transcript_cache.lock().unwrap().remove(id);
            self.revive_cache.lock().unwrap().remove(id);
            self.persist();
            Ok(())
        } else if removed_hibernated.is_some() {
            self.resume_commands.lock().unwrap().remove(id);
            self.transcript_cache.lock().unwrap().remove(id);
            self.revive_cache.lock().unwrap().remove(id);
            self.persist();
            Ok(())
        } else {
            Err(format!("Terminal {} not found", id))
        }
    }

    /// Wait until the terminal's shell has drawn something: its prompt. Typed
    /// input before then may never reach it (PowerShell). Gives up quietly.
    #[cfg(windows)]
    pub fn wait_for_shell_prompt(&self, id: &str, timeout: std::time::Duration) {
        let started = std::time::Instant::now();
        let mut last = String::new();
        let mut steady = 0;
        while started.elapsed() < timeout {
            let screen = crate::pty_daemon::capture_screen(id).unwrap_or_default();
            let text = screen.trim().to_string();
            // PowerShell's prompt (`PS C:\…>`), still for half a second; any
            // other screen (a custom prompt) once still for two seconds
            if !text.is_empty() && text == last {
                steady += 1;
                if (steady >= 2 && text.ends_with('>')) || steady >= 8 {
                    return;
                }
            } else {
                steady = 0;
            }
            last = text;
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        tracing::warn!(
            terminal_id = id,
            "no shell prompt after {timeout:?}; typing anyway"
        );
    }

    /// Send a string to the terminal as if the user typed it. Used to
    /// replay startup_command after terminal creation. Goes through
    /// `tmux send-keys`, so we don't need a long-lived PTY here.
    pub fn write_to_terminal(&self, id: &str, data: &[u8]) -> Result<(), String> {
        #[cfg(any(unix, windows))]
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

        #[cfg(any(unix, windows))]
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
                    #[cfg(any(unix, windows))]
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
                    #[cfg(not(any(unix, windows)))]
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
    /// snapshot is taken only when some pane's foreground is `node` or an agent
    /// terminal needs resolution.
    /// Detect the coding agent running in each terminal and, when a transcript
    /// file exists on disk (Claude / Codex / Antigravity), read its `mtime` in
    /// epoch milliseconds so `TerminalActivity` reflects the last real message
    /// rather than tmux restart / reconnect / redraw timestamps. The third map is when
    /// each transcript's last message was written, for `TerminalLastMessage`.
    ///
    /// Uses a per-terminal cache (`transcript_cache`) so steady 5s polls only run
    /// a single `stat()` syscall per cached transcript path — zero `/proc` walks,
    /// zero `open_files` scans, and zero JSONL reads unless `(len, mtime_ns)` moves.
    pub fn terminal_agents_and_transcript_mtimes(
        &self,
        panes: &HashMap<String, PaneInfo>,
    ) -> AgentTranscriptPoll {
        self.terminal_agents_and_transcript_mtimes_with(
            panes,
            std::time::Instant::now(),
            crate::codex_title::snapshot_processes,
            crate::agent_detect::agent_for_pane,
            crate::agent_transcript::locate_with_hint,
            |format, path| {
                crate::agent_transcript::last_message(format, path).unwrap_or_default()
            },
        )
    }

    fn terminal_agents_and_transcript_mtimes_with(
        &self,
        panes: &HashMap<String, PaneInfo>,
        now: std::time::Instant,
        mut snapshot_procs: impl FnMut() -> Vec<crate::codex_title::Process>,
        detect_agent: impl Fn(
            Option<&str>,
            Option<u32>,
            &[crate::codex_title::Process],
        ) -> Option<offdesk_protocol::RunAgent>,
        mut locate: impl FnMut(
            u32,
            Option<&str>,
            &[crate::codex_title::Process],
        ) -> Option<(crate::agent_transcript::Format, PathBuf)>,
        mut read_last_message: impl FnMut(
            crate::agent_transcript::Format,
            &std::path::Path,
        ) -> Option<crate::agent_transcript::LastMessage>,
    ) -> AgentTranscriptPoll {
        let terminal_ids = self.list_terminal_ids();
        let live_set: std::collections::HashSet<&str> =
            terminal_ids.iter().map(String::as_str).collect();

        // Snapshot cache without holding the lock across syscalls / file reads,
        // pruning any destroyed terminals immediately.
        let cache_snapshot = {
            let mut cache = self.transcript_cache.lock().unwrap();
            cache.retain(|id, _| live_set.contains(id.as_str()));
            cache.clone()
        };

        let mut agents = HashMap::with_capacity(terminal_ids.len());
        let mut transcript_mtimes = HashMap::new();
        let mut last_messages = HashMap::new();
        let mut needs_resolve = Vec::new();
        let mut updated_entries = HashMap::new();

        // Pass 1: Fast path — serve cached entries with at most a single `stat()`.
        for id in &terminal_ids {
            let pane = panes.get(id);
            let pane_pid = pane.and_then(|p| p.pid);
            let current_command = pane.and_then(|p| p.current_command.as_deref());
            let pane_activity_ms = pane.and_then(|p| p.activity_ms);

            if let Some(cached) = cache_snapshot.get(id) {
                let fresh = cached.pane_pid == pane_pid
                    && cached.current_command.as_deref() == current_command
                    && now.saturating_duration_since(cached.resolved_at) < TRANSCRIPT_CACHE_TTL;
                if fresh {
                    if let (Some(format), Some(path)) = (cached.format, cached.path.as_ref()) {
                        if let Some((len, mtime_ns, mtime_ms)) = file_stat_fingerprint(path) {
                            if len == cached.file_len && mtime_ns == cached.file_mtime_ns {
                                // Unchanged file: zero `/proc`, zero `open_files`, zero JSONL parse.
                                agents.insert(id.clone(), cached.agent);
                                if let Some(ms) = cached.transcript_mtime_ms {
                                    transcript_mtimes.insert(id.clone(), ms);
                                }
                                if let Some(last) = &cached.last_message {
                                    last_messages.insert(id.clone(), last.clone());
                                }
                                continue;
                            }
                            // File `(len, mtime_ns)` changed: re-read ONLY its last message
                            // on this single file (still skipping `/proc` and `open_files`).
                            let new_last = mtime_ms.and_then(|_| read_last_message(format, path));
                            if let Some(ms) = mtime_ms {
                                transcript_mtimes.insert(id.clone(), ms);
                            }
                            if let Some(last) = &new_last {
                                last_messages.insert(id.clone(), last.clone());
                            }
                            agents.insert(id.clone(), cached.agent);
                            let mut next = cached.clone();
                            next.pane_title = pane.and_then(|p| p.title.clone());
                            next.pane_activity_ms = pane_activity_ms;
                            next.file_len = len;
                            next.file_mtime_ns = mtime_ns;
                            next.transcript_mtime_ms = mtime_ms;
                            next.last_message = new_last;
                            updated_entries.insert(id.clone(), next);
                            continue;
                        }
                        // Cached path vanished on disk -> fall through to full re-resolution.
                    } else if cached.agent.is_none() || cached.pane_activity_ms == pane_activity_ms
                    {
                        // Non-agent pane or idle zero-turn agent with no new output.
                        agents.insert(id.clone(), cached.agent);
                        continue;
                    }
                }
            }

            needs_resolve.push(id.clone());
        }

        // Pass 2: Full resolution ONLY for stale / new / changed / vanished terminals.
        if !needs_resolve.is_empty() {
            let need_proc_snapshot = needs_resolve.iter().any(|id| {
                panes.get(id).is_some_and(|pane| {
                    crate::agent_detect::needs_processes(pane.current_command.as_deref())
                        || detect_agent(pane.current_command.as_deref(), None, &[]).is_some()
                })
            });
            let processes = if need_proc_snapshot {
                snapshot_procs()
            } else {
                Vec::new()
            };

            for id in needs_resolve {
                let pane = panes.get(&id);
                let pane_pid = pane.and_then(|p| p.pid);
                let current_command = pane.and_then(|p| p.current_command.clone());
                let pane_title = pane.and_then(|p| p.title.clone());
                let pane_activity_ms = pane.and_then(|p| p.activity_ms);
                let agent = pane
                    .and_then(|p| detect_agent(p.current_command.as_deref(), p.pid, &processes));

                let mut entry = CachedTranscriptMeta {
                    pane_pid,
                    pane_title: pane_title.clone(),
                    current_command,
                    pane_activity_ms,
                    agent,
                    format: None,
                    path: None,
                    file_len: 0,
                    file_mtime_ns: None,
                    transcript_mtime_ms: None,
                    last_message: None,
                    resolved_at: now,
                };

                if matches!(
                    agent,
                    Some(
                        offdesk_protocol::RunAgent::Claude
                            | offdesk_protocol::RunAgent::Codex
                            | offdesk_protocol::RunAgent::Antigravity
                    )
                ) {
                    if let Some(pid) = pane_pid {
                        if let Some((format, path)) = locate(pid, pane_title.as_deref(), &processes)
                        {
                            if let Some((len, mtime_ns, Some(mtime_ms))) =
                                file_stat_fingerprint(&path)
                            {
                                // Even after a 30s TTL re-resolve, skip re-parsing JSONL if
                                // the located file's `(path, len, mtime_ns)` hasn't moved.
                                let reused_last = cache_snapshot.get(&id).and_then(|prev| {
                                    (prev.path.as_ref() == Some(&path)
                                        && prev.format == Some(format)
                                        && prev.file_len == len
                                        && prev.file_mtime_ns == mtime_ns)
                                        .then(|| prev.last_message.clone())
                                });
                                let last_message = match reused_last {
                                    Some(cached_last) => cached_last,
                                    None => read_last_message(format, &path),
                                };
                                transcript_mtimes.insert(id.clone(), mtime_ms);
                                if let Some(last) = &last_message {
                                    last_messages.insert(id.clone(), last.clone());
                                }
                                entry.format = Some(format);
                                entry.path = Some(path);
                                entry.file_len = len;
                                entry.file_mtime_ns = mtime_ns;
                                entry.transcript_mtime_ms = Some(mtime_ms);
                                entry.last_message = last_message;
                            }
                        }
                    }
                }

                agents.insert(id.clone(), agent);
                updated_entries.insert(id, entry);
            }
        }

        if !updated_entries.is_empty() {
            let mut cache = self.transcript_cache.lock().unwrap();
            for (id, entry) in updated_entries {
                if live_set.contains(id.as_str()) {
                    cache.insert(id, entry);
                }
            }
            cache.retain(|id, _| live_set.contains(id.as_str()));
        }

        (agents, transcript_mtimes, last_messages)
    }

    /// Types keys into an agent's terminal, one batch at a time per terminal. A `/model` or
    /// `/effort` sent from the app is the person's choice already, so when Claude Code asks
    /// to confirm it ("Switch model?") the answer is yes. Left open, that prompt would
    /// swallow the next message (OFF-220), so it's also answered before typing one.
    pub fn send_agent_keys(
        &self,
        id: &str,
        keys: &[offdesk_protocol::AgentKey],
    ) -> Result<(), String> {
        let turn = typing_turn(id);
        let _turn = turn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if is_message(keys) {
            self.confirm_cached_switch(id, std::time::Duration::ZERO);
        }
        self.type_agent_keys(id, keys)?;
        if is_switch_command(keys) {
            self.confirm_cached_switch(id, SWITCH_PROMPT_WAIT);
        }
        Ok(())
    }

    /// Says yes to Claude Code's "Switch model?" prompt if it shows within `wait`, and
    /// returns once it has closed. Best effort: without it the keys go as before.
    fn confirm_cached_switch(&self, id: &str, wait: std::time::Duration) {
        const POLL: std::time::Duration = std::time::Duration::from_millis(100);
        let open = || {
            self.visible_screen(id)
                .is_some_and(|screen| crate::terminal_attention::cached_switch_prompt(&screen))
        };
        let started = std::time::Instant::now();
        while !open() {
            if started.elapsed() >= wait {
                return;
            }
            std::thread::sleep(POLL);
        }
        if let Err(error) = self.type_agent_keys(id, &[offdesk_protocol::AgentKey::Enter]) {
            tracing::warn!("model switch in {id} not confirmed: {error}");
            return;
        }
        let answered = std::time::Instant::now();
        while open() && answered.elapsed() < SWITCH_PROMPT_WAIT {
            std::thread::sleep(POLL);
        }
    }

    /// What a terminal shows now (no scrollback).
    fn visible_screen(&self, id: &str) -> Option<String> {
        #[cfg(any(unix, windows))]
        if use_native_pty_backend() {
            return crate::pty_daemon::capture_screen(id);
        }
        let target = format!("{}:0.0", tmux_session_name(id));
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
            .filter(|output| output.status.success())
            .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
    }

    /// Types an answer into an agent's terminal (agent runs, A3): literal text, an
    /// option's number, Enter or Escape, in order. Text is followed by a pause before
    /// Enter, so the agent's UI doesn't take the Enter as part of a paste.
    fn type_agent_keys(&self, id: &str, keys: &[offdesk_protocol::AgentKey]) -> Result<(), String> {
        use offdesk_protocol::AgentKey;
        if !self
            .list_terminal_ids()
            .iter()
            .any(|terminal| terminal == id)
        {
            return Err(format!("no terminal {id}"));
        }
        if !offdesk_protocol::validate_agent_keys(keys) {
            return Err("keys not allowed".to_string());
        }
        #[cfg(any(unix, windows))]
        if use_native_pty_backend() {
            let mut after_text = 0u64;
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
                    after_text = 0;
                    continue;
                }
                if let AgentKey::PauseMs(ms) = key {
                    std::thread::sleep(std::time::Duration::from_millis(u64::from(*ms)));
                    continue;
                }
                if after_text > 0 && matches!(key, AgentKey::Enter) {
                    std::thread::sleep(std::time::Duration::from_millis(after_text));
                }
                match key {
                    AgentKey::Text(text) => crate::pty_daemon::write_input(id, text.as_bytes())?,
                    AgentKey::Paste(text) => {
                        crate::pty_daemon::write_input(id, &bracketed_paste(text))?
                    }
                    AgentKey::Digit(digit) => {
                        let s = digit.to_string();
                        crate::pty_daemon::write_input(id, s.as_bytes())?;
                    }
                    AgentKey::Enter => crate::pty_daemon::write_input(id, b"\r")?,
                    AgentKey::Escape => crate::pty_daemon::write_input(id, b"\x1b")?,
                    AgentKey::CtrlC => crate::pty_daemon::write_input(id, b"\x03")?,
                    AgentKey::Up => crate::pty_daemon::write_input(id, b"\x1b[A")?,
                    AgentKey::Down => crate::pty_daemon::write_input(id, b"\x1b[B")?,
                    AgentKey::Left => crate::pty_daemon::write_input(id, b"\x1b[D")?,
                    AgentKey::Right => crate::pty_daemon::write_input(id, b"\x1b[C")?,
                    AgentKey::Space => crate::pty_daemon::write_input(id, b" ")?,
                    AgentKey::Choose(_) | AgentKey::PauseMs(_) => unreachable!(),
                }
                after_text = settle_ms(key);
            }
            return Ok(());
        }
        let target = format!("{}:0.0", tmux_session_name(id));
        let mut after_text = 0u64;
        for key in keys {
            if let AgentKey::Choose(label) = key {
                self.choose(&target, label)?;
                after_text = 0;
                continue;
            }
            if let AgentKey::PauseMs(ms) = key {
                std::thread::sleep(std::time::Duration::from_millis(u64::from(*ms)));
                continue;
            }
            if after_text > 0 && matches!(key, AgentKey::Enter) {
                std::thread::sleep(std::time::Duration::from_millis(after_text));
            }
            if let AgentKey::Paste(text) = key {
                // paste-buffer -p brackets it when the agent asked for bracketed paste
                // (Claude, Codex and agy do), -r keeps the line breaks as typed
                tmux_paste_text(&target, text)?;
                after_text = settle_ms(key);
                continue;
            }
            if let AgentKey::Text(text) = key {
                // Deliver prompt text via tmux load-buffer + paste-buffer -p so
                // TUI agents with bracketed paste enabled (agy, claude, codex)
                // receive the full string atomically wrapped in ESC[200~...ESC[201~
                // instead of rapid unbracketed keystrokes that can drop prefixes
                // (e.g. when sending attachment markers like [Attached image: ...]).
                if let Err(paste_err) = tmux_paste_text(&target, text) {
                    tracing::warn!(
                        "tmux paste-buffer failed for {target} ({paste_err}); falling back to send-keys -l"
                    );
                    let status = tmux_cmd()
                        .args([
                            "-L",
                            tmux_socket(),
                            "send-keys",
                            "-t",
                            &target,
                            "-l",
                            "--",
                            text,
                        ])
                        .status()
                        .map_err(|e| e.to_string())?;
                    if !status.success() {
                        return Err(format!("tmux send-keys failed: {status}"));
                    }
                }
                after_text = settle_ms(key);
                continue;
            }
            let (literal, value) = match key {
                AgentKey::Digit(digit) => (true, digit.to_string()),
                AgentKey::Enter => (false, "Enter".to_string()),
                AgentKey::Escape => (false, "Escape".to_string()),
                AgentKey::CtrlC => (false, "C-c".to_string()),
                AgentKey::Up => (false, "Up".to_string()),
                AgentKey::Down => (false, "Down".to_string()),
                AgentKey::Left => (false, "Left".to_string()),
                AgentKey::Right => (false, "Right".to_string()),
                AgentKey::Space => (false, "Space".to_string()),
                AgentKey::Text(_)
                | AgentKey::Paste(_)
                | AgentKey::Choose(_)
                | AgentKey::PauseMs(_) => {
                    unreachable!()
                }
            };
            let mut args = vec!["-L", tmux_socket(), "send-keys", "-t", &target];
            if literal {
                args.extend(["-l", "--"]);
            }
            args.push(&value);
            let status = tmux_cmd().args(&args).status().map_err(|e| e.to_string())?;
            if !status.success() {
                return Err(format!("tmux send-keys failed: {status}"));
            }
            after_text = 0;
        }
        Ok(())
    }

    /// Highlights the menu option reading `label` on the pane's screen (Up/Down from
    /// wherever the highlight is: menus wrap, so blind keys could land elsewhere), then
    /// Enter. Refused when the option isn't on the screen.
    fn choose(&self, target: &str, label: &str) -> Result<(), String> {
        let screen = tmux_cmd()
            .args([
                "-L",
                tmux_socket(),
                "capture-pane",
                "-p",
                "-J",
                "-t",
                target,
            ])
            .output()
            .map_err(|e| e.to_string())?;
        if !screen.status.success() {
            return Err("tmux capture-pane failed".to_string());
        }
        let moves = crate::terminal_attention::choose_moves(
            &String::from_utf8_lossy(&screen.stdout),
            label,
        )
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
        if status.success() {
            Ok(())
        } else {
            Err(format!("tmux send-keys failed: {status}"))
        }
    }

    /// The conversation of the coding agent running in a terminal, from its session
    /// file (`agent_transcript.rs`): None when no agent there has one.
    /// The root process of each of this node's terminals (their agents are runs).
    pub fn pane_pids(&self) -> Vec<u32> {
        #[cfg(any(unix, windows))]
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

    /// Drop a terminal whose session ended by itself, and return what resumes the agent
    /// that ran in it. Left in the list it would count as live: a wake under the same id
    /// would start nothing, and a reconnect would report it to the hub again.
    pub fn forget_dead_session(&self, id: &str) -> Option<crate::revive::ResumeCommand> {
        let resume = self.take_dead_session(id);
        self.persist();
        resume
    }

    fn take_dead_session(&self, id: &str) -> Option<crate::revive::ResumeCommand> {
        self.sessions.lock().unwrap().remove(id);
        self.cpu_tick_samples.lock().unwrap().remove(id);
        self.transcript_cache.lock().unwrap().remove(id);
        self.revive_cache.lock().unwrap().remove(id);
        self.resume_commands.lock().unwrap().remove(id)
    }

    /// The agent session running (or hibernated) in terminal `id`, from the last pane
    /// poll: what a branch of that conversation starts from.
    pub fn agent_session(&self, id: &str) -> Option<(crate::revive::AgentKind, String)> {
        let live = self.resume_commands.lock().unwrap().get(id).cloned();
        let resume = live.or_else(|| {
            self.hibernated_sessions
                .lock()
                .unwrap()
                .get(id)
                .and_then(|h| h.resume.clone())
        })?;
        let session = resume.session_id()?.to_string();
        Some((resume.agent, session))
    }

    /// The command the agent running in terminal `id` was started with, from the last pane
    /// poll. None before it was read.
    pub fn agent_command(&self, id: &str) -> Option<crate::revive::ResumeCommand> {
        self.resume_commands.lock().unwrap().get(id).cloned()
    }

    /// The root process of a live terminal's pane.
    fn live_pane_pid(&self, id: &str) -> Option<u32> {
        #[cfg(any(unix, windows))]
        if use_native_pty_backend() {
            return crate::pty_daemon::list_sessions()
                .into_iter()
                .find(|s| s.id == id)
                .and_then(|s| s.pid);
        }
        self.tmux_pane_pid(id).ok()
    }

    /// Recall (撤回) the person's message `message_id` (with `text`) in the agent's
    /// conversation in terminal `id`: the session is copied up to just before it under a
    /// new id (`agent_rewind.rs`) and the agent is restarted in the same terminal on the
    /// Recall (撤回) a message in a live or hibernated terminal:
    /// - Claude Code & Codex: copy session JSONL up to `cut`, stop & restart on the copy
    ///   (for Claude, optionally reverting workspace files from `file-history-snapshot`).
    /// - Antigravity (`agy`): drive `agy` CLI's native rewind picker (`Esc Esc` for
    ///   chat-only or `/rewind` for chat+files), screen-verifying the selected message
    ///   before confirming, clearing the prefilled prompt, and recording a transcript cutoff.
    pub fn rewind_agent(
        &self,
        id: &str,
        message_id: &str,
        text: &str,
        revert_files: bool,
    ) -> Result<RewindOutcome, String> {
        use crate::agent_transcript::Format;
        use crate::revive::AgentKind;

        if !self.has_live_session(id) {
            let hibernated = self
                .get_hibernated_session(id)
                .ok_or_else(|| format!("no terminal {id}"))?;
            return self.rewind_hibernated(id, hibernated, message_id, text, revert_files);
        }

        let pane_pid = self
            .live_pane_pid(id)
            .ok_or_else(|| "这个终端里没有正在运行的 Agent".to_string())?;
        let (title_hint, session_cwd) = {
            let sessions = self.sessions.lock().unwrap();
            let s = sessions.get(id);
            (
                s.map(|s| s.title.clone()),
                s.map(|s| PathBuf::from(&s.cwd)),
            )
        };
        let processes = crate::codex_title::snapshot_processes();
        let (format, path) =
            crate::agent_transcript::locate_with_hint(pane_pid, title_hint.as_deref(), &processes)
                .ok_or_else(|| "这个终端里没有正在运行的 Agent 会话".to_string())?;

        if format == Format::Antigravity {
            return self.rewind_antigravity_live(id, &path, message_id, text, revert_files);
        }

        let (kind, name) = match format {
            Format::Claude => (AgentKind::Claude, "claude"),
            Format::Codex => {
                if revert_files {
                    return Err(crate::agent_rewind::CODEX_REVERT_FILES_UNSUPPORTED.to_string());
                }
                (AgentKind::Codex, "codex")
            }
            Format::Antigravity => unreachable!(),
        };
        let pane = HashMap::from([(
            id.to_string(),
            PaneInfo {
                pid: Some(pane_pid),
                title: title_hint,
                ..Default::default()
            },
        )]);
        let resume = crate::revive::resolve_resume_commands(&pane)
            .remove(id)
            .flatten()
            .filter(|r| r.agent == kind)
            .ok_or_else(|| "认不出 Agent 的启动参数，没有撤回".to_string())?;
        let agent_pids = crate::codex_title::find_named_descendants(&processes, pane_pid, name);
        let &[agent_pid] = agent_pids.as_slice() else {
            return Err("这个终端里没有正在运行的 Agent".to_string());
        };
        // Check before stopping anything: a missing message changes nothing
        let content = std::fs::read(&path).map_err(|e| format!("读不到 Agent 的会话文件：{e}"))?;
        let cut = crate::agent_rewind::find_cut(format, &content, message_id, text)?;
        let line_check = crate::agent_rewind::resume_argv_for(kind, &resume.argv, "x", true)
            .and_then(|argv| {
                crate::revive::join_shell_command(&argv)
                    .ok_or_else(|| "Agent 的启动参数无法重新输入".to_string())
            });
        line_check?;

        // Mid-turn: interrupt it first, the way the stop button does
        if self
            .sample_prompt_ready(id, false)
            .is_some_and(|sample| sample.agent_working)
        {
            let _ = self.send_agent_keys(id, &[offdesk_protocol::AgentKey::Escape]);
            std::thread::sleep(std::time::Duration::from_millis(800));
        }
        stop_agent_process(agent_pid)?;

        // The agent is gone, so the file holds still now
        let post_stop_content =
            std::fs::read(&path).map_err(|e| format!("读不到 Agent 的会话文件：{e}"))?;
        let old_id = crate::agent_rewind::session_id_of(format, &path, &post_stop_content);
        let rewound = crate::agent_rewind::rewind_file(format, &path, message_id, text)?;
        if revert_files && format == Format::Claude {
            if let (Some(old_sid), Some(claude_home)) =
                (old_id.as_deref(), crate::agent_transcript::claude_home())
            {
                let post_cut =
                    crate::agent_rewind::find_cut(format, &post_stop_content, message_id, text)
                        .unwrap_or(cut);
                let reverted = crate::agent_rewind::revert_claude_files_since_cut(
                    &post_stop_content,
                    post_cut,
                    old_sid,
                    &claude_home,
                    session_cwd.as_deref(),
                )?;
                tracing::info!(
                    "Reverted {reverted} file(s) during Claude rewind in terminal {id}"
                );
            }
        }
        let argv = crate::agent_rewind::resume_argv_for(
            kind,
            &resume.argv,
            &rewound.session_id,
            rewound.path.is_some(),
        )?;
        let line = crate::revive::join_shell_command(&argv)
            .ok_or_else(|| "Agent 的启动参数无法重新输入".to_string())?;
        // Let the shell take the terminal back before typing into it
        std::thread::sleep(std::time::Duration::from_millis(400));
        send_keys_line(id, &line);
        tracing::info!(
            "Recalled a message in terminal {id}: {:?} restarted on session {} (revert_files={revert_files})",
            kind,
            rewound.session_id
        );

        let resume_argv = if rewound.path.is_some() {
            let command = crate::revive::ResumeCommand {
                agent: kind,
                argv: argv.clone(),
            };
            self.resume_commands
                .lock()
                .unwrap()
                .insert(id.to_string(), command);
            argv
        } else {
            self.resume_commands.lock().unwrap().remove(id);
            Vec::new()
        };
        self.persist();
        Ok(RewindOutcome {
            agent: agent_kind_to_run_agent(kind),
            session_id: rewound.session_id,
            resume_argv,
        })
    }

    /// Drive Antigravity CLI's native rewind picker in a live terminal:
    /// - `revert_files == false`: `Esc` + `Esc` (`Rewind Conversation (chat only)`)
    /// - `revert_files == true`: `/rewind` + `Enter` (`Rewind Conversation` with file revert)
    /// Verifies the highlighted target prompt on screen before confirming with `Enter`,
    /// clears `agy`'s prefilled input box (Offdesk puts the text back into its composer),
    /// and records an `AgyRewindCutoff` so append-only `transcript.jsonl` stays clean.
    fn rewind_antigravity_live(
        &self,
        id: &str,
        transcript_path: &std::path::Path,
        message_id: &str,
        text: &str,
        revert_files: bool,
    ) -> Result<RewindOutcome, String> {
        let conv_id = crate::agent_rewind::agy_conversation_id_from_path(transcript_path)
            .ok_or_else(|| "认不出 Antigravity 的会话 ID".to_string())?;
        let content = std::fs::read(transcript_path)
            .map_err(|e| format!("读不到 Antigravity 的会话记录：{e}"))?;
        let file_len_at_rewind = content.len() as u64;
        let cutoffs = crate::agent_transcript::agy_rewind_cutoffs(transcript_path);
        let target =
            crate::agent_rewind::find_agy_rewind_target(&content, &cutoffs, message_id, text)?;

        // Serialize terminal typing so no prompt delivery interleaves with picker keys.
        let turn = typing_turn(id);
        let _turn = turn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());

        // If the agent is mid-turn, interrupt it first and wait briefly until idle.
        if self
            .sample_prompt_ready(id, false)
            .is_some_and(|sample| sample.agent_working)
        {
            let _ = self.write_to_terminal(id, b"\x1b");
            let wait_idle = std::time::Instant::now() + std::time::Duration::from_millis(2500);
            while std::time::Instant::now() < wait_idle {
                std::thread::sleep(std::time::Duration::from_millis(120));
                if self
                    .sample_prompt_ready(id, false)
                    .is_some_and(|s| !s.agent_working)
                {
                    break;
                }
            }
        }

        // Clear any leftover draft inside agy's input line before invoking picker.
        let _ = self.write_to_terminal(id, b"\x15");
        std::thread::sleep(std::time::Duration::from_millis(100));

        // Open agy's native rewind picker.
        if revert_files {
            self.write_to_terminal(id, b"/rewind")?;
            std::thread::sleep(std::time::Duration::from_millis(200));
            self.write_to_terminal(id, b"\r")?;
        } else {
            self.write_to_terminal(id, b"\x1b")?;
            std::thread::sleep(std::time::Duration::from_millis(260));
            self.write_to_terminal(id, b"\x1b")?;
        }

        // Poll visible screen up to 2.5s for the rewind picker header.
        let picker_deadline = std::time::Instant::now() + std::time::Duration::from_millis(2500);
        let mut picker_open = false;
        while std::time::Instant::now() < picker_deadline {
            std::thread::sleep(std::time::Duration::from_millis(100));
            if self
                .visible_screen(id)
                .is_some_and(|s| crate::agent_rewind::agy_picker_is_open(&s))
            {
                picker_open = true;
                break;
            }
        }
        if !picker_open {
            // Cancel anything partial cleanly without mutating state.
            let _ = self.write_to_terminal(id, b"\x1b\x15");
            return Err("无法打开 Antigravity 撤回面板（请先等待当前回复结束）".to_string());
        }

        // Navigate up `target.steps_up` from `> (current)`.
        for _ in 0..target.steps_up {
            self.write_to_terminal(id, b"\x1b[A")?;
            std::thread::sleep(std::time::Duration::from_millis(35));
        }
        std::thread::sleep(std::time::Duration::from_millis(180));

        // Verify the highlighted item on screen matches our target prompt; if slightly
        // offset (e.g. due to a hidden system turn), search a small ±6 window safely.
        let mut matched = self
            .visible_screen(id)
            .and_then(|s| crate::agent_rewind::extract_agy_selected_picker_line(&s))
            .is_some_and(|sel| {
                crate::agent_rewind::agy_picker_matches_target(&sel, &target.prompt_text)
            });

        if !matched {
            const SEARCH_RADIUS: usize = 6;
            // First try nudging up (older), then restore and try nudging down (newer).
            let mut moved_up = 0usize;
            for _ in 0..SEARCH_RADIUS {
                let _ = self.write_to_terminal(id, b"\x1b[A");
                moved_up += 1;
                std::thread::sleep(std::time::Duration::from_millis(80));
                if self
                    .visible_screen(id)
                    .and_then(|s| crate::agent_rewind::extract_agy_selected_picker_line(&s))
                    .is_some_and(|sel| {
                        crate::agent_rewind::agy_picker_matches_target(&sel, &target.prompt_text)
                    })
                {
                    matched = true;
                    break;
                }
            }
            if !matched {
                // Return to initial position and probe downward.
                for _ in 0..moved_up {
                    let _ = self.write_to_terminal(id, b"\x1b[B");
                    std::thread::sleep(std::time::Duration::from_millis(40));
                }
                for _ in 0..SEARCH_RADIUS {
                    let _ = self.write_to_terminal(id, b"\x1b[B");
                    std::thread::sleep(std::time::Duration::from_millis(80));
                    if self
                        .visible_screen(id)
                        .and_then(|s| crate::agent_rewind::extract_agy_selected_picker_line(&s))
                        .is_some_and(|sel| {
                            crate::agent_rewind::agy_picker_matches_target(
                                &sel,
                                &target.prompt_text,
                            )
                        })
                    {
                        matched = true;
                        break;
                    }
                }
            }
        }

        if !matched {
            let _ = self.write_to_terminal(id, b"\x1b");
            return Err("在 Antigravity 撤回面板里未匹配到目标消息，已取消撤回".to_string());
        }

        // Confirm rewind with Enter and wait until the picker closes.
        self.write_to_terminal(id, b"\r")?;
        let close_deadline = std::time::Instant::now() + std::time::Duration::from_millis(3500);
        let mut closed = false;
        while std::time::Instant::now() < close_deadline {
            std::thread::sleep(std::time::Duration::from_millis(120));
            if !self
                .visible_screen(id)
                .is_some_and(|s| crate::agent_rewind::agy_picker_is_open(&s))
            {
                closed = true;
                break;
            }
        }
        if !closed {
            let _ = self.write_to_terminal(id, b"\x1b");
            return Err("Antigravity 撤回超时，请稍后重试".to_string());
        }

        // agy places the rewound prompt back into its own input box; clear it cleanly so
        // Offdesk's composer (which also receives the text) won't concatenate onto it.
        std::thread::sleep(std::time::Duration::from_millis(160));
        let clear_lines = target.prompt_text.lines().count().clamp(1, 12);
        for _ in 0..clear_lines {
            let _ = self.write_to_terminal(id, b"\x15");
            std::thread::sleep(std::time::Duration::from_millis(25));
        }

        // Record the byte-range cutoff so append-only `transcript.jsonl` hides the rewound
        // tail immediately across all clients and reloads.
        let latest_len = std::fs::metadata(transcript_path)
            .map(|m| m.len())
            .unwrap_or(file_len_at_rewind)
            .max(file_len_at_rewind);
        crate::agent_transcript::record_agy_rewind_cutoff(
            transcript_path,
            target.cut_offset,
            target.cut_step_index,
            latest_len,
        );

        let resume_argv = self
            .resume_commands
            .lock()
            .unwrap()
            .get(id)
            .map(|r| r.argv.clone())
            .unwrap_or_default();

        tracing::info!(
            "Rewound Antigravity terminal {id} conversation {conv_id} to offset {} (revert_files={revert_files})",
            target.cut_offset
        );
        Ok(RewindOutcome {
            agent: offdesk_protocol::RunAgent::Antigravity,
            session_id: conv_id,
            resume_argv,
        })
    }

    /// A hibernated terminal has no agent to stop: copy its session and point the
    /// resume command it wakes with at the copy.
    fn rewind_hibernated(
        &self,
        id: &str,
        hibernated: HibernatedSession,
        message_id: &str,
        text: &str,
        revert_files: bool,
    ) -> Result<RewindOutcome, String> {
        let resume = hibernated
            .resume
            .clone()
            .ok_or_else(|| "这个对话还没有可以撤回的会话".to_string())?;
        let agent = agent_kind_to_run_agent(resume.agent);
        if agent == offdesk_protocol::RunAgent::Antigravity {
            return Err(crate::agent_rewind::AGY_HIBERNATED_UNSUPPORTED.to_string());
        }
        if !matches!(
            agent,
            offdesk_protocol::RunAgent::Claude | offdesk_protocol::RunAgent::Codex
        ) {
            return Err(crate::agent_rewind::UNSUPPORTED.to_string());
        }
        if revert_files && agent == offdesk_protocol::RunAgent::Codex {
            return Err(crate::agent_rewind::CODEX_REVERT_FILES_UNSUPPORTED.to_string());
        }
        let session = resume
            .session_id()
            .ok_or_else(|| "这个对话还没有可以撤回的会话".to_string())?
            .to_string();
        let (format, path) = crate::local_sessions::session_file(agent, &session)
            .ok_or_else(|| "找不到 Agent 的会话文件".to_string())?;
        let raw_content = if revert_files && agent == offdesk_protocol::RunAgent::Claude {
            Some(std::fs::read(&path).map_err(|e| format!("读不到 Agent 的会话文件：{e}"))?)
        } else {
            None
        };
        let rewound = crate::agent_rewind::rewind_file(format, &path, message_id, text)?;
        if let Some(content) = raw_content.as_deref() {
            if let (Some(old_sid), Some(claude_home)) = (
                crate::agent_rewind::session_id_of(format, &path, content),
                crate::agent_transcript::claude_home(),
            ) {
                if let Ok(cut) =
                    crate::agent_rewind::find_cut(format, content, message_id, text)
                {
                    let cwd = PathBuf::from(&hibernated.cwd);
                    let _ = crate::agent_rewind::revert_claude_files_since_cut(
                        content,
                        cut,
                        &old_sid,
                        &claude_home,
                        Some(&cwd),
                    )?;
                }
            }
        }
        let (resume_argv, new_resume) = if rewound.path.is_some() {
            let argv = crate::agent_rewind::resume_argv_for(
                resume.agent,
                &resume.argv,
                &rewound.session_id,
                true,
            )?;
            let command = crate::revive::ResumeCommand {
                agent: resume.agent,
                argv: argv.clone(),
            };
            (argv, Some(command))
        } else {
            // Nothing left: it wakes as a new conversation
            (Vec::new(), None)
        };
        if let Some(h) = self.hibernated_sessions.lock().unwrap().get_mut(id) {
            h.resume = new_resume.clone();
            h.session_id = new_resume.as_ref().map(|_| rewound.session_id.clone());
            h.agent = Some(agent);
        }
        match new_resume {
            Some(command) => {
                self.resume_commands
                    .lock()
                    .unwrap()
                    .insert(id.to_string(), command);
            }
            None => {
                self.resume_commands.lock().unwrap().remove(id);
            }
        }
        self.persist();
        Ok(RewindOutcome {
            agent,
            session_id: rewound.session_id,
            resume_argv,
        })
    }

    /// Whether an Antigravity terminal's resolved Swarm `members.json` currently
    /// reports at least one worker in `working` state (reads cached transcript path,
    /// zero `/proc` walks).
    pub fn has_active_agy_swarm_workers(&self, terminal_id: &str) -> bool {
        let path = {
            let cache = self.transcript_cache.lock().unwrap();
            cache.get(terminal_id).and_then(|c| {
                (c.format == Some(crate::agent_transcript::Format::Antigravity))
                    .then(|| c.path.clone())
                    .flatten()
            })
        };
        path.is_some_and(|p| crate::agent_transcript::has_active_agy_swarm_workers(&p))
    }

    pub fn locate_agent_transcript(
        &self,
        id: &str,
    ) -> Option<(crate::agent_transcript::Format, PathBuf)> {
        let pane_pid: Option<u32> = {
            #[cfg(any(unix, windows))]
            if use_native_pty_backend() {
                let sessions = crate::pty_daemon::list_sessions();
                sessions
                    .into_iter()
                    .find(|s| s.id == id)
                    .and_then(|s| s.pid)
            } else {
                self.tmux_pane_pid(id).ok()
            }
            #[cfg(not(any(unix, windows)))]
            {
                self.tmux_pane_pid(id).ok()
            }
        };
        let pane_pid = pane_pid?;
        let title_hint = self
            .sessions
            .lock()
            .unwrap()
            .get(id)
            .map(|s| s.title.clone());
        let processes = crate::codex_title::snapshot_processes();
        crate::agent_transcript::locate_with_hint(pane_pid, title_hint.as_deref(), &processes)
    }

    pub fn agent_transcript(
        &self,
        id: &str,
        after: Option<&str>,
        limit: usize,
    ) -> Result<Option<Vec<offdesk_protocol::AgentMessage>>, String> {
        self.agent_transcript_with_usage(id, after, limit)
            .map(|opt| opt.map(|(msgs, _)| msgs))
    }

    pub fn agent_transcript_with_usage(
        &self,
        id: &str,
        after: Option<&str>,
        limit: usize,
    ) -> Result<
        Option<(
            Vec<offdesk_protocol::AgentMessage>,
            Option<offdesk_protocol::SessionUsageSummary>,
        )>,
        String,
    > {
        self.agent_transcript_page(id, after, None, limit)
            .map(|opt| opt.map(|c| (c.messages, c.usage)))
    }

    /// `agent_transcript::read_page` for the agent in a terminal.
    pub fn agent_transcript_page(
        &self,
        id: &str,
        after: Option<&str>,
        before: Option<&str>,
        limit: usize,
    ) -> Result<Option<crate::agent_transcript::CheckedTranscriptRead>, String> {
        let pane_pid: Option<u32> = {
            #[cfg(any(unix, windows))]
            if use_native_pty_backend() {
                let sessions = crate::pty_daemon::list_sessions();
                sessions
                    .into_iter()
                    .find(|s| s.id == id)
                    .and_then(|s| s.pid)
            } else {
                self.tmux_pane_pid(id).ok()
            }
            #[cfg(not(any(unix, windows)))]
            {
                self.tmux_pane_pid(id).ok()
            }
        };
        if let Some(pane_pid) = pane_pid {
            let title_hint = self
                .sessions
                .lock()
                .unwrap()
                .get(id)
                .map(|s| s.title.clone());
            let processes = crate::codex_title::snapshot_processes();
            let Some((format, path)) = crate::agent_transcript::locate_with_hint(
                pane_pid,
                title_hint.as_deref(),
                &processes,
            ) else {
                return Ok(None);
            };
            return crate::agent_transcript::read_page(format, &path, after, before, limit)
                .map(Some)
                .map_err(|e| e.to_string());
        }

        // Zero-wake offline transcript fallback for hibernated terminals.
        if let Some(hibernated) = self.get_hibernated_session(id) {
            let agent = hibernated.agent.or_else(|| {
                hibernated
                    .resume
                    .as_ref()
                    .map(|r| agent_kind_to_run_agent(r.agent))
            });
            let session_id = hibernated.session_id.clone().or_else(|| {
                hibernated
                    .resume
                    .as_ref()
                    .and_then(|r| r.session_id().map(str::to_string))
            });
            return match (agent, session_id) {
                (Some(agent), Some(session_id)) => {
                    crate::local_sessions::read_page(agent, &session_id, after, before, limit)
                }
                _ => Ok(None),
            };
        }

        // Live terminal with no PID yet returns Ok(None); completely unknown id errors.
        if self.has_live_session(id) {
            Ok(None)
        } else {
            Err(format!("no terminal {id}"))
        }
    }

    pub fn has_live_session(&self, id: &str) -> bool {
        self.sessions
            .lock()
            .map(|s| s.contains_key(id))
            .unwrap_or(false)
    }

    pub fn get_hibernated_session(&self, id: &str) -> Option<HibernatedSession> {
        self.hibernated_sessions
            .lock()
            .ok()
            .and_then(|map| map.get(id).cloned())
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
            .args([
                "-L",
                tmux_socket(),
                "list-panes",
                "-a",
                "-F",
                "#{pane_id}\t#{session_name}",
            ])
            .output()
            .ok()
            .filter(|o| o.status.success())?;
        let terminal = pane_terminal(&String::from_utf8_lossy(&output.stdout), pane_id)?;
        self.list_terminal_ids()
            .contains(&terminal)
            .then_some(terminal)
    }

    pub fn update_terminal_size(&self, id: &str, cols: u16, rows: u16) {
        if let Some(session) = self.sessions.lock().unwrap().get_mut(id) {
            session.cols = cols;
            session.rows = rows;
        }
    }

    pub fn list_terminals(&self) -> Vec<SessionInfo> {
        #[cfg(any(unix, windows))]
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
        self.try_pane_infos().unwrap_or_default()
    }

    /// `pane_infos`, telling "couldn't ask" apart from "nothing there". An app update
    /// replaces the bundled tmux while the node runs: taking that failure for empty panes
    /// ended every agent's run and opened new ones seconds later (OFF-206).
    pub fn try_pane_infos(&self) -> Result<HashMap<String, PaneInfo>, String> {
        #[cfg(any(unix, windows))]
        let mut panes = if use_native_pty_backend() {
            let host = current_hostname();
            crate::pty_daemon::try_list_sessions()?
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
            panes_from_tmux(output)?
        };
        #[cfg(not(any(unix, windows)))]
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
            panes_from_tmux(output)?
        };
        let titles = self.resolve_codex_titles_with(
            &panes,
            std::time::Instant::now(),
            crate::codex_title::resolve,
        );
        for (id, title) in &titles {
            if let Some(pane) = panes.get_mut(id) {
                pane.title = Some(title.clone());
            }
        }
        self.codex_titles.replace(titles);
        self.update_revive_snapshots(&panes);
        Ok(panes)
    }

    fn resolve_codex_titles_with(
        &self,
        panes: &HashMap<String, PaneInfo>,
        now: std::time::Instant,
        mut resolve: impl FnMut(&HashMap<String, PaneInfo>) -> HashMap<String, String>,
    ) -> HashMap<String, String> {
        let mut codex_panes = Vec::new();
        for (id, pane) in panes {
            if pane.pid.is_some()
                && matches!(pane.current_command.as_deref(), Some("codex" | "node"))
            {
                codex_panes.push((id, pane));
            }
        }
        if codex_panes.is_empty() {
            let mut cache = self.codex_title_cache.lock().unwrap();
            cache.fingerprints.clear();
            cache.titles.clear();
            cache.resolved_at = None;
            return HashMap::new();
        }

        {
            let cache = self.codex_title_cache.lock().unwrap();
            if let Some(resolved_at) = cache.resolved_at {
                if now.saturating_duration_since(resolved_at) < CODEX_TITLE_CACHE_TTL
                    && cache.fingerprints.len() == codex_panes.len()
                    && codex_panes.iter().all(|(id, pane)| {
                        let untitled_activity_ms = (!cache.titles.contains_key(*id))
                            .then_some(pane.activity_ms)
                            .flatten();
                        cache.fingerprints.get(*id)
                            == Some(&CodexPaneFingerprint {
                                pane_pid: pane.pid,
                                current_command: pane.current_command.clone(),
                                untitled_activity_ms,
                            })
                    })
                {
                    return cache.titles.clone();
                }
            }
        }

        let titles = resolve(panes);
        let fingerprints = codex_panes
            .into_iter()
            .map(|(id, pane)| {
                let untitled_activity_ms = (!titles.contains_key(id))
                    .then_some(pane.activity_ms)
                    .flatten();
                (
                    id.clone(),
                    CodexPaneFingerprint {
                        pane_pid: pane.pid,
                        current_command: pane.current_command.clone(),
                        untitled_activity_ms,
                    },
                )
            })
            .collect();
        let mut cache = self.codex_title_cache.lock().unwrap();
        cache.fingerprints = fingerprints;
        cache.titles = titles.clone();
        cache.resolved_at = Some(now);
        titles
    }

    /// Merge live cwd + agent resume snapshots from the pane poll into the
    /// persisted state. Writes sessions.json only when something actually
    /// changed (persist() is atomic and stamps the boot id).
    ///
    /// Caches per-terminal revive probes across 5s ticks so steady terminals do
    /// not repeat `/proc` + `open_files` + `~/.claude/sessions` scans every 5s.
    fn update_revive_snapshots(&self, panes: &HashMap<String, PaneInfo>) {
        self.update_revive_snapshots_with(
            panes,
            std::time::Instant::now(),
            crate::revive::resolve_resume_commands,
        );
    }

    fn update_revive_snapshots_with(
        &self,
        panes: &HashMap<String, PaneInfo>,
        now: std::time::Instant,
        mut resolve: impl FnMut(
            &HashMap<String, PaneInfo>,
        ) -> HashMap<String, Option<crate::revive::ResumeCommand>>,
    ) {
        let mut stale_panes = HashMap::new();
        {
            let mut cache = self.revive_cache.lock().unwrap();
            cache.retain(|id, _| panes.contains_key(id));
            for (id, pane) in panes {
                let fresh = cache.get(id).is_some_and(|cached| {
                    cached.pane_pid == pane.pid
                        && cached.current_command == pane.current_command
                        && now.saturating_duration_since(cached.resolved_at) < REVIVE_CACHE_TTL
                        && (cached.has_resume
                            || pane.current_command.is_none()
                            || cached.activity_ms == pane.activity_ms)
                });
                if !fresh {
                    stale_panes.insert(id.clone(), pane.clone());
                }
            }
        }

        let mut changed = false;
        if !stale_panes.is_empty() {
            let resolved = resolve(&stale_panes);
            let mut commands = self.resume_commands.lock().unwrap();
            let mut cache = self.revive_cache.lock().unwrap();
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
            for (id, pane) in stale_panes {
                let has_resume = commands.contains_key(&id);
                cache.insert(
                    id,
                    CachedReviveProbe {
                        pane_pid: pane.pid,
                        current_command: pane.current_command,
                        activity_ms: pane.activity_ms,
                        has_resume,
                        resolved_at: now,
                    },
                );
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
                meta.hibernated,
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
                crate::revive::RecoverDecision::KeepHibernated => {
                    let agent = meta
                        .resume
                        .as_ref()
                        .map(|r| agent_kind_to_run_agent(r.agent));
                    let session_id = meta
                        .resume
                        .as_ref()
                        .and_then(|r| r.session_id().map(str::to_string));
                    self.hibernated_sessions.lock().unwrap().insert(
                        id.clone(),
                        HibernatedSession {
                            title: meta.title.clone(),
                            cwd: meta.cwd.clone(),
                            cols: meta.cols,
                            rows: meta.rows,
                            resume: meta.resume.clone(),
                            session_id,
                            agent,
                        },
                    );
                    if let Some(command) = &meta.resume {
                        self.resume_commands
                            .lock()
                            .unwrap()
                            .insert(id.clone(), command.clone());
                    }
                    tracing::info!("Kept hibernated terminal {} dormant across startup", id);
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
                    let mut argv = command.argv.clone();
                    upgrade_resume_argv_for_mode(
                        &mut argv,
                        agent_kind_to_run_agent(command.agent),
                        offdesk_protocol::AgentPermissionMode::Auto,
                    );
                    match crate::revive::join_shell_command(&argv) {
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
        let hibernated = self.hibernated_sessions.lock().unwrap();
        let boot_id = crate::revive::current_boot_id();
        let resume_commands = self.resume_commands.lock().unwrap();
        let mut map: HashMap<String, PersistedSession> = sessions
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
                        hibernated: false,
                        resume: resume_commands.get(id).cloned(),
                    },
                )
            })
            .collect();
        for (id, h) in hibernated.iter() {
            map.entry(id.clone()).or_insert_with(|| PersistedSession {
                title: h.title.clone(),
                cwd: h.cwd.clone(),
                cols: h.cols,
                rows: h.rows,
                boot_id: boot_id.clone(),
                hibernated: true,
                resume: h
                    .resume
                    .clone()
                    .or_else(|| resume_commands.get(id).cloned()),
            });
        }
        drop(resume_commands);
        drop(hibernated);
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

    /// Pre-flight check + atomic `sessions.json` hibernation persistence +
    /// graceful process-tree teardown. Moves the terminal out of live
    /// `self.sessions` into `self.hibernated_sessions` BEFORE killing the PTY
    /// so `SessionWatcher` never emits a spurious `TerminalDied`.
    pub fn hibernate_terminal(
        &self,
        id: &str,
        require_idle: bool,
        attach_subscribers: usize,
        last_human_input_ms: Option<i64>,
    ) -> Result<HibernateOutcome, String> {
        // Idempotent if already hibernated.
        if !self.has_live_session(id) {
            if let Some(h) = self.get_hibernated_session(id) {
                return Ok(HibernateOutcome {
                    resume_argv: h
                        .resume
                        .as_ref()
                        .map(|r| r.argv.clone())
                        .unwrap_or_default(),
                    agent: h.agent,
                    session_id: h.session_id,
                    cwd: h.cwd,
                    cols: h.cols,
                    rows: h.rows,
                    freed_bytes: 0,
                });
            }
            return Err("terminal_not_found".to_string());
        }

        let stored_info = self
            .sessions
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| "terminal_not_found".to_string())?;

        // Snapshot live backend metadata (PID, cwd, cols/rows, last_output_at, subscribers).
        let (
            shell_pid,
            live_cwd,
            live_cols,
            live_rows,
            current_command,
            last_output_at_ms,
            daemon_subscribers,
            screen,
        ) = self.snapshot_for_hibernate(id)?;

        let cwd = live_cwd.unwrap_or_else(|| stored_info.cwd.clone());
        let cols = live_cols.filter(|&c| c > 0).unwrap_or(stored_info.cols);
        let rows = live_rows.filter(|&r| r > 0).unwrap_or(stored_info.rows);

        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or_default();

        let processes = crate::codex_title::snapshot_processes();
        let detected_agent =
            crate::agent_detect::agent_for_pane(current_command.as_deref(), shell_pid, &processes);

        // Freshly resolve the agent's resume command from the live process tree
        // (catches `/clear` session rotations or first-turn `agy` locks).
        let single_pane = HashMap::from([(
            id.to_string(),
            PaneInfo {
                pid: shell_pid,
                title: Some(stored_info.title.clone()),
                cwd: Some(cwd.clone()),
                current_command: current_command.clone(),
                activity_ms: last_output_at_ms,
            },
        )]);
        let fresh_resume = crate::revive::resolve_resume_commands(&single_pane)
            .remove(id)
            .flatten();
        let cached_resume = self.resume_commands.lock().unwrap().get(id).cloned();
        let resume = fresh_resume.or_else(|| {
            // Only reuse cached resume if the same agent is still running.
            cached_resume.filter(|r| Some(agent_kind_to_run_agent(r.agent)) == detected_agent)
        });

        let attention = screen
            .as_deref()
            .and_then(|s| crate::terminal_attention::detect(current_command.as_deref(), s));
        let agent_working = screen.as_deref().is_some_and(|s| {
            crate::terminal_attention::agent_working_for(current_command.as_deref(), s)
        });

        let has_non_benign_children = shell_pid
            .map(crate::pty_daemon::has_active_non_benign_children)
            .unwrap_or(false);

        // Locate transcript file (if any) for mtime silence + active history + Swarm check.
        let transcript = shell_pid.and_then(|pid| {
            crate::agent_transcript::locate_with_hint(
                pid,
                Some(stored_info.title.as_str()),
                &processes,
            )
        });
        let swarm_workers_active = transcript.as_ref().is_some_and(|(fmt, path)| {
            *fmt == crate::agent_transcript::Format::Antigravity
                && crate::agent_transcript::has_active_agy_swarm_workers(path)
        });
        let (transcript_mtime_ms, has_active_transcript_history) = match &transcript {
            Some((_, path)) => {
                let meta = std::fs::metadata(path).ok();
                let mtime = meta
                    .as_ref()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .and_then(|d| i64::try_from(d.as_millis()).ok());
                let non_empty = meta.as_ref().is_some_and(|m| m.len() > 0);
                (mtime, non_empty)
            }
            None => (None, false),
        };

        // Process-tree CPU delta check when `require_idle` is set.
        let cpu_percent = if require_idle {
            shell_pid.and_then(|pid| self.measure_cpu_percent(id, pid))
        } else {
            None
        };

        let preflight = HibernatePreFlightInput {
            require_idle,
            attach_subscribers,
            daemon_subscribers,
            now_ms,
            last_human_input_ms,
            last_output_at_ms,
            transcript_mtime_ms,
            attention,
            agent_working,
            swarm_workers_active,
            has_non_benign_children,
            cpu_percent,
            has_resume_command: resume.is_some(),
            has_active_transcript_history,
        };
        if let Err(reason) = check_hibernate_preflight(&preflight) {
            return Err(reason.to_string());
        }

        // Snapshot memory footprint before tearing down the process tree.
        let freed_bytes = shell_pid
            .map(|pid| {
                crate::pty_daemon::process_tree_memory(pid, Some(id)).total_footprint_bytes()
            })
            .unwrap_or(0);

        let agent = resume
            .as_ref()
            .map(|r| agent_kind_to_run_agent(r.agent))
            .or(detected_agent);
        let session_id = resume
            .as_ref()
            .and_then(|r| r.session_id().map(str::to_string));
        let resume_argv = resume.as_ref().map(|r| r.argv.clone()).unwrap_or_default();

        // CRITICAL ORDER: Move into `hibernated_sessions`, remove from live
        // `sessions`, and atomically persist `sessions.json` (`hibernated: true`)
        // BEFORE killing the PTY so `SessionWatcher` never emits `TerminalDied`
        // and a mid-kill crash preserves resume metadata.
        {
            let mut sessions = self.sessions.lock().unwrap();
            let mut hibernated = self.hibernated_sessions.lock().unwrap();
            sessions.remove(id);
            hibernated.insert(
                id.to_string(),
                HibernatedSession {
                    title: stored_info.title.clone(),
                    cwd: cwd.clone(),
                    cols,
                    rows,
                    resume: resume.clone(),
                    session_id: session_id.clone(),
                    agent,
                },
            );
        }
        if let Some(cmd) = &resume {
            self.resume_commands
                .lock()
                .unwrap()
                .insert(id.to_string(), cmd.clone());
        }
        self.cpu_tick_samples.lock().unwrap().remove(id);
        self.transcript_cache.lock().unwrap().remove(id);
        self.revive_cache.lock().unwrap().remove(id);
        self.persist();

        // Graceful process-tree teardown (SIGTERM -> 3s wait -> SIGKILL stragglers).
        #[cfg(any(unix, windows))]
        if use_native_pty_backend() {
            if let Err(err) = crate::pty_daemon::destroy_session_graceful(id, 3_000) {
                tracing::warn!("graceful destroy for hibernated terminal {id}: {err}");
            }
        } else {
            crate::pty_daemon::graceful_teardown_process_tree(shell_pid, id, 3_000, None);
            tmux_kill_session(id);
        }
        #[cfg(not(any(unix, windows)))]
        tmux_kill_session(id);

        Ok(HibernateOutcome {
            resume_argv,
            agent,
            session_id,
            cwd,
            cols,
            rows,
            freed_bytes,
        })
    }

    fn snapshot_for_hibernate(
        &self,
        id: &str,
    ) -> Result<
        (
            Option<u32>,
            Option<String>,
            Option<u16>,
            Option<u16>,
            Option<String>,
            Option<i64>,
            Option<u32>,
            Option<String>,
        ),
        String,
    > {
        #[cfg(any(unix, windows))]
        if use_native_pty_backend() {
            let sessions = crate::pty_daemon::try_list_sessions()
                .map_err(|e| format!("pty_daemon_error: {e}"))?;
            let snap = sessions
                .into_iter()
                .find(|s| s.id == id)
                .ok_or_else(|| "session_not_running".to_string())?;
            let current_command = snap
                .current_command
                .clone()
                .filter(|c| !c.is_empty() && !is_shell_name(c));
            let last_output_at = snap.effective_last_output_at();
            let screen = crate::pty_daemon::capture_screen(id);
            return Ok((
                snap.pid,
                (!snap.cwd.is_empty()).then_some(snap.cwd),
                Some(snap.cols),
                Some(snap.rows),
                current_command,
                (last_output_at > 0).then_some(last_output_at),
                snap.subscriber_count,
                screen,
            ));
        }

        let panes = self.pane_infos();
        let pane = panes
            .get(id)
            .ok_or_else(|| "session_not_running".to_string())?;
        let target = format!("{}:0.0", tmux_session_name(id));
        let screen = tmux_cmd()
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
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
        let (cols, rows) = tmux_window_size(id)
            .map(|(c, r)| (Some(c), Some(r)))
            .unwrap_or((None, None));
        Ok((
            pane.pid,
            pane.cwd.clone(),
            cols,
            rows,
            pane.current_command.clone(),
            pane.activity_ms,
            None,
            screen,
        ))
    }

    fn measure_cpu_percent(&self, id: &str, shell_pid: u32) -> Option<f64> {
        let hz = crate::pty_daemon::cpu_ticks_per_second();
        let now_ticks = crate::pty_daemon::process_tree_cpu_ticks(shell_pid)?;
        let now_instant = std::time::Instant::now();

        let prev = self.cpu_tick_samples.lock().unwrap().get(id).copied();
        if let Some((prev_ticks, prev_instant)) = prev {
            let elapsed_ms = now_instant
                .saturating_duration_since(prev_instant)
                .as_millis() as u64;
            if (1_000..=60_000).contains(&elapsed_ms) {
                self.cpu_tick_samples
                    .lock()
                    .unwrap()
                    .insert(id.to_string(), (now_ticks, now_instant));
                return Some(crate::pty_daemon::cpu_percent_from_tick_delta(
                    prev_ticks, now_ticks, elapsed_ms, hz,
                ));
            }
        }

        // No recent baseline sample: take a short 400ms two-point check.
        std::thread::sleep(std::time::Duration::from_millis(400));
        let second_ticks = crate::pty_daemon::process_tree_cpu_ticks(shell_pid)?;
        let second_instant = std::time::Instant::now();
        let elapsed_ms = second_instant
            .saturating_duration_since(now_instant)
            .as_millis() as u64;
        self.cpu_tick_samples
            .lock()
            .unwrap()
            .insert(id.to_string(), (second_ticks, second_instant));
        Some(crate::pty_daemon::cpu_percent_from_tick_delta(
            now_ticks,
            second_ticks,
            elapsed_ms,
            hz,
        ))
    }

    /// Wake a hibernated terminal with its exact original `terminal_id`,
    /// regenerating `<tid>.settings.json` if missing and building the resume or
    /// zero-turn fresh-launch command.
    #[allow(clippy::too_many_arguments)]
    pub fn wake_terminal(
        &self,
        id: &str,
        cwd: &str,
        cols: u16,
        rows: u16,
        resume_argv: &[String],
        agent: Option<offdesk_protocol::RunAgent>,
        bot: bool,
        manager: bool,
        permission_mode: Option<offdesk_protocol::AgentPermissionMode>,
        bot_name: Option<String>,
        bot_handle: Option<String>,
    ) -> Result<WakePlan, String> {
        let hibernated = self.get_hibernated_session(id);
        let (effective_argv, effective_agent) =
            resolve_wake_target(resume_argv, agent, hibernated.as_ref());

        // If already live, return idempotently without re-launching the agent.
        if self.has_live_session(id) {
            return Ok(WakePlan {
                launch_command: None,
                expected_agent: effective_agent,
            });
        }

        let effective_cwd = if !cwd.is_empty() {
            revive_cwd(cwd)
        } else if let Some(h) = &hibernated {
            revive_cwd(&h.cwd)
        } else {
            revive_cwd("")
        };
        let effective_cols = if cols > 0 {
            cols
        } else {
            hibernated
                .as_ref()
                .map(|h| h.cols)
                .filter(|&c| c > 0)
                .unwrap_or(120)
        };
        let effective_rows = if rows > 0 {
            rows
        } else {
            hibernated
                .as_ref()
                .map(|h| h.rows)
                .filter(|&r| r > 0)
                .unwrap_or(40)
        };

        let launch_command = build_wake_launch_command(
            id,
            &effective_argv,
            effective_agent,
            bot,
            manager,
            permission_mode,
            bot_name,
            bot_handle,
        )?;

        self.create_terminal(id, &effective_cwd, effective_cols, effective_rows)?;

        // Restore title, clear hibernated record, preserve resume_commands, persist.
        if let Some(h) = hibernated {
            if !h.title.is_empty() {
                if let Some(live) = self.sessions.lock().unwrap().get_mut(id) {
                    live.title = h.title;
                }
            }
        }
        self.hibernated_sessions.lock().unwrap().remove(id);
        if !effective_argv.is_empty() {
            if let Some(kind) = effective_agent.and_then(run_agent_to_agent_kind) {
                self.resume_commands.lock().unwrap().insert(
                    id.to_string(),
                    crate::revive::ResumeCommand {
                        agent: kind,
                        argv: effective_argv,
                    },
                );
            } else {
                self.resume_commands.lock().unwrap().remove(id);
            }
        } else {
            // Runtime switch or zero-turn fresh launch: drop any stale resume
            // command from the previous engine so `sessions.json` never keeps it.
            self.resume_commands.lock().unwrap().remove(id);
        }
        self.persist();

        Ok(WakePlan {
            launch_command,
            expected_agent: effective_agent,
        })
    }

    /// Take one live sample of a waking terminal for `PromptReadyGate`.
    pub fn sample_prompt_ready(&self, id: &str, saw_hook_idle: bool) -> Option<PromptReadySample> {
        if !self.has_live_session(id) {
            return None;
        }
        let (shell_pid, current_command, screen) = {
            #[cfg(any(unix, windows))]
            if use_native_pty_backend() {
                let snap = crate::pty_daemon::try_list_sessions()
                    .ok()?
                    .into_iter()
                    .find(|s| s.id == id)?;
                let cmd = snap
                    .current_command
                    .filter(|c| !c.is_empty() && !is_shell_name(c));
                let screen = crate::pty_daemon::capture_screen(id);
                (snap.pid, cmd, screen)
            } else {
                let panes = self.pane_infos();
                let pane = panes.get(id)?;
                let target = format!("{}:0.0", tmux_session_name(id));
                let screen = tmux_cmd()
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
                    .map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
                (pane.pid, pane.current_command.clone(), screen)
            }
            #[cfg(not(any(unix, windows)))]
            {
                let panes = self.pane_infos();
                let pane = panes.get(id)?;
                let target = format!("{}:0.0", tmux_session_name(id));
                let screen = tmux_cmd()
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
                    .map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
                (pane.pid, pane.current_command.clone(), screen)
            }
        };

        let processes = crate::codex_title::snapshot_processes();
        let detected_agent =
            crate::agent_detect::agent_for_pane(current_command.as_deref(), shell_pid, &processes);
        let attention_cmd = current_command.as_deref().or(match detected_agent {
            Some(offdesk_protocol::RunAgent::Claude) => Some("claude"),
            Some(offdesk_protocol::RunAgent::Codex) => Some("codex"),
            Some(offdesk_protocol::RunAgent::Antigravity) => Some("agy"),
            _ => None,
        });
        let attention = screen
            .as_deref()
            .and_then(|s| crate::terminal_attention::detect(attention_cmd, s));
        let agent_working = screen
            .as_deref()
            .is_some_and(|s| crate::terminal_attention::agent_working_for(attention_cmd, s));
        let has_open_session = shell_pid.is_some_and(|pid| {
            let single = HashMap::from([(
                id.to_string(),
                PaneInfo {
                    pid: Some(pid),
                    current_command: current_command.clone(),
                    ..Default::default()
                },
            )]);
            crate::revive::resolve_resume_commands(&single)
                .get(id)
                .and_then(|v| v.as_ref())
                .is_some()
        });

        Some(PromptReadySample {
            detected_agent,
            screen,
            attention,
            agent_working,
            saw_hook_idle,
            has_open_session,
        })
    }
}

/// What a recall (`PtyManager::rewind_agent`) left the terminal running.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RewindOutcome {
    pub agent: offdesk_protocol::RunAgent,
    pub session_id: String,
    /// Resumes the new session; empty when there was nothing left to resume.
    pub resume_argv: Vec<String>,
}

/// Stop the agent process (SIGTERM, then SIGKILL) and wait until it is gone, so its
/// session file stops changing and the shell has the terminal back.
#[cfg(unix)]
fn stop_agent_process(pid: u32) -> Result<(), String> {
    let pid_t = pid as libc::pid_t;
    let alive = || unsafe { libc::kill(pid_t, 0) } == 0;
    let wait_gone = |ms: u64| {
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(ms);
        while std::time::Instant::now() < deadline {
            if !alive() {
                return true;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        !alive()
    };
    unsafe { libc::kill(pid_t, libc::SIGTERM) };
    if wait_gone(5_000) {
        return Ok(());
    }
    unsafe { libc::kill(pid_t, libc::SIGKILL) };
    if wait_gone(2_000) {
        return Ok(());
    }
    Err("Agent 没有退出，撤回没有完成".to_string())
}

#[cfg(not(unix))]
fn stop_agent_process(_pid: u32) -> Result<(), String> {
    Err("这台电脑上还不能撤回消息".to_string())
}

pub const HIBERNATE_MIN_PTY_QUIET_MS: i64 = 15_000;
pub const HIBERNATE_HUMAN_INPUT_GRACE_MS: i64 = 5 * 60 * 1000;
pub const HIBERNATE_MAX_CPU_PERCENT: f64 = 1.0;

#[derive(Debug, Clone)]
pub struct HibernateOutcome {
    pub resume_argv: Vec<String>,
    pub agent: Option<offdesk_protocol::RunAgent>,
    pub session_id: Option<String>,
    pub cwd: String,
    pub cols: u16,
    pub rows: u16,
    pub freed_bytes: u64,
}

#[derive(Debug, Clone, Default)]
pub struct HibernatePreFlightInput {
    pub require_idle: bool,
    pub attach_subscribers: usize,
    pub daemon_subscribers: Option<u32>,
    pub now_ms: i64,
    pub last_human_input_ms: Option<i64>,
    pub last_output_at_ms: Option<i64>,
    pub transcript_mtime_ms: Option<i64>,
    pub attention: Option<offdesk_protocol::TerminalAttention>,
    pub agent_working: bool,
    pub swarm_workers_active: bool,
    pub has_non_benign_children: bool,
    pub cpu_percent: Option<f64>,
    pub has_resume_command: bool,
    pub has_active_transcript_history: bool,
}

/// Pure pre-flight idle & safety check before hibernating a terminal.
pub fn check_hibernate_preflight(input: &HibernatePreFlightInput) -> Result<(), &'static str> {
    // Design 3.1 #7: never destroy a session with active history if no resume
    // command/session id could be resolved.
    if !input.has_resume_command && input.has_active_transcript_history {
        return Err("no_session_id");
    }
    if !input.require_idle {
        return Ok(());
    }
    if input.attach_subscribers > 0 || input.daemon_subscribers.unwrap_or(0) > 0 {
        return Err("active_viewer");
    }
    if let Some(typed_ms) = input.last_human_input_ms {
        if input.now_ms.saturating_sub(typed_ms) < HIBERNATE_HUMAN_INPUT_GRACE_MS {
            return Err("recent_human_input");
        }
    }
    if input.attention.is_some() {
        return Err("pending_attention");
    }
    if input.agent_working {
        return Err("agent_working");
    }
    if input.swarm_workers_active {
        return Err("swarm_workers_active");
    }
    if input.has_non_benign_children {
        return Err("active_child_process");
    }
    if let Some(last_out) = input.last_output_at_ms {
        if last_out > 0 && input.now_ms.saturating_sub(last_out) < HIBERNATE_MIN_PTY_QUIET_MS {
            return Err("recent_pty_output");
        }
    }
    if let Some(mtime) = input.transcript_mtime_ms {
        if mtime > 0 && input.now_ms.saturating_sub(mtime) < HIBERNATE_MIN_PTY_QUIET_MS {
            return Err("recent_transcript_activity");
        }
    }
    if let Some(cpu) = input.cpu_percent {
        if cpu > HIBERNATE_MAX_CPU_PERCENT {
            return Err("agent_cpu_active");
        }
    }
    Ok(())
}

#[derive(Debug, Clone)]
pub struct WakePlan {
    pub launch_command: Option<String>,
    pub expected_agent: Option<offdesk_protocol::RunAgent>,
}

#[derive(Debug, Clone, Default)]
pub struct PromptReadySample {
    pub detected_agent: Option<offdesk_protocol::RunAgent>,
    pub screen: Option<String>,
    pub attention: Option<offdesk_protocol::TerminalAttention>,
    pub agent_working: bool,
    pub saw_hook_idle: bool,
    pub has_open_session: bool,
}

/// Stateful gate run after `WakeTerminal` (polled every ~200ms, plus immediate
/// re-checks when an `AgentSignal::Idle` hook arrives) to determine when the
/// resumed or freshly switched agent is ready to accept queued messages without
/// dropping keystrokes.
#[derive(Debug, Default)]
pub struct PromptReadyGate {
    ready_streak: u32,
    detected_idle_streak: u32,
}

impl PromptReadyGate {
    /// Fallback idle polls (~4.0s at 200ms/poll) once the expected agent process
    /// is running with no attention prompt and not working, in case a freshly
    /// launched or resumed agent changed its TUI text or screen capture is unavailable.
    const DETECTED_IDLE_FALLBACK_POLLS: u32 = 20;

    pub fn new() -> Self {
        Self {
            ready_streak: 0,
            detected_idle_streak: 0,
        }
    }

    pub fn poll(
        &mut self,
        expected_agent: Option<offdesk_protocol::RunAgent>,
        sample: &PromptReadySample,
    ) -> bool {
        let Some(agent) = expected_agent else {
            self.ready_streak += 1;
            return self.ready_streak >= 1;
        };
        let screen_attention = sample.attention.or_else(|| {
            let cmd = match agent {
                offdesk_protocol::RunAgent::Claude => Some("claude"),
                offdesk_protocol::RunAgent::Codex => Some("codex"),
                offdesk_protocol::RunAgent::Antigravity => Some("agy"),
                offdesk_protocol::RunAgent::Other => None,
            };
            sample
                .screen
                .as_deref()
                .and_then(|s| crate::terminal_attention::detect(cmd, s))
        });
        if screen_attention.is_some() || sample.agent_working {
            self.ready_streak = 0;
            self.detected_idle_streak = 0;
            return false;
        }
        if sample.detected_agent == Some(agent) {
            self.detected_idle_streak += 1;
        } else {
            self.detected_idle_streak = 0;
        }
        match agent {
            offdesk_protocol::RunAgent::Claude => {
                if sample.saw_hook_idle {
                    self.ready_streak += 1;
                    self.ready_streak >= 1
                } else if sample.detected_agent == Some(offdesk_protocol::RunAgent::Claude)
                    && sample
                        .screen
                        .as_deref()
                        .is_some_and(screen_has_claude_prompt)
                {
                    self.ready_streak += 1;
                    self.ready_streak >= 3
                } else {
                    self.ready_streak = 0;
                    self.detected_idle_streak >= Self::DETECTED_IDLE_FALLBACK_POLLS
                }
            }
            offdesk_protocol::RunAgent::Antigravity => {
                // Never short-circuit on `has_open_session`: resuming via
                // `agy --conversation <uuid>` makes `has_open_session` true at
                // t=50ms from `/proc/<pid>/cmdline` before agy's TUI mounts its
                // input reader, which causes early SendAgentKeys to be dropped.
                if sample.detected_agent == Some(offdesk_protocol::RunAgent::Antigravity)
                    && sample
                        .screen
                        .as_deref()
                        .is_some_and(screen_has_agy_ready_ui)
                {
                    self.ready_streak += 1;
                    self.ready_streak >= 2
                } else {
                    self.ready_streak = 0;
                    self.detected_idle_streak >= Self::DETECTED_IDLE_FALLBACK_POLLS
                }
            }
            offdesk_protocol::RunAgent::Codex => {
                // Same guard for `codex resume <uuid>`: require visible Codex
                // ready UI when screen capture is available instead of firing
                // immediately on cmdline session detection.
                if sample.detected_agent == Some(offdesk_protocol::RunAgent::Codex)
                    && sample
                        .screen
                        .as_deref()
                        .is_some_and(screen_has_codex_ready_ui)
                {
                    self.ready_streak += 1;
                    self.ready_streak >= 2
                } else {
                    self.ready_streak = 0;
                    self.detected_idle_streak >= Self::DETECTED_IDLE_FALLBACK_POLLS
                }
            }
            offdesk_protocol::RunAgent::Other => {
                if sample.detected_agent.is_some() {
                    self.ready_streak += 1;
                    self.ready_streak >= 2
                } else {
                    self.ready_streak = 0;
                    false
                }
            }
        }
    }
}

/// Resolve the effective `(resume_argv, agent)` for `wake_terminal`.
///
/// Crucially, when the caller requests a specific `agent` (e.g. during a
/// runtime switch `agy -> codex` where `requested_argv` is empty), never fall
/// back to a `hibernated_sessions` resume command belonging to a DIFFERENT
/// engine — return empty `argv` so `build_wake_launch_command` fresh-launches
/// the target runtime via `agent_start::startup_command`.
fn resolve_wake_target(
    requested_argv: &[String],
    requested_agent: Option<offdesk_protocol::RunAgent>,
    hibernated: Option<&HibernatedSession>,
) -> (Vec<String>, Option<offdesk_protocol::RunAgent>) {
    if !requested_argv.is_empty() {
        let argv = requested_argv.to_vec();
        let inferred = infer_agent_from_argv(&argv);
        if let (Some(req), Some(inf)) = (requested_agent, inferred) {
            if req != inf {
                return (Vec::new(), Some(req));
            }
        }
        let agent = requested_agent
            .or(inferred)
            .or_else(|| hibernated.and_then(|h| h.agent));
        return (argv, agent);
    }

    if let Some(target_agent) = requested_agent {
        let compatible_argv = hibernated
            .and_then(|h| h.resume.as_ref())
            .filter(|r| agent_kind_to_run_agent(r.agent) == target_agent)
            .map(|r| r.argv.clone())
            .unwrap_or_default();
        return (compatible_argv, Some(target_agent));
    }

    let argv = hibernated
        .and_then(|h| h.resume.as_ref())
        .map(|r| r.argv.clone())
        .unwrap_or_default();
    let agent = hibernated
        .and_then(|h| h.agent)
        .or_else(|| infer_agent_from_argv(&argv));
    (argv, agent)
}

fn is_launch_command_echo(line: &str) -> bool {
    line.contains("OFFDESK_RUN_ID=")
        || line.contains("--conversation")
        || line.contains("--dangerously-skip-permissions")
        || line.contains("--permission-mode")
        || line.contains("agy --")
        || line.contains("codex resume")
        || line.contains("codex --")
        || line.contains("claude --")
}

fn screen_has_claude_prompt(screen: &str) -> bool {
    screen
        .lines()
        .rev()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !is_launch_command_echo(l))
        .take(10)
        .any(|line| line.starts_with('❯') || line.starts_with('›') || line.starts_with('>'))
}

fn screen_has_agy_ready_ui(screen: &str) -> bool {
    if crate::terminal_attention::detect(Some("agy"), screen).is_some() {
        return false;
    }
    screen
        .lines()
        .rev()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !is_launch_command_echo(l))
        .take(8)
        .any(|line| {
            let lc = line.to_ascii_lowercase();
            // Never treat a trust/menu selection line (`> Yes, I trust this folder`, `> No, exit`)
            // as the interactive chat input prompt.
            if line.starts_with('>') {
                let after = line.trim_start_matches('>').trim_start();
                if after == offdesk_protocol::FOLDER_TRUST_YES || after == "No, exit" {
                    return false;
                }
            }
            lc.contains("? for shortcuts")
                || line.starts_with('❯')
                || line.starts_with('›')
                || line.starts_with('>')
        })
}

fn screen_has_codex_ready_ui(screen: &str) -> bool {
    screen
        .lines()
        .rev()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !is_launch_command_echo(l))
        .take(10)
        .any(|line| {
            let lc = line.to_ascii_lowercase();
            // Require an interactive prompt or bottom TUI status bar — never match
            // the top startup banner ("OpenAI Codex") alone, which prints before
            // Codex finishes mounting its input reader and warnings footer.
            line.starts_with('›')
                || line.starts_with('❯')
                || lc.contains("? for shortcuts")
                || lc.contains("context left")
                || lc.contains("^x b cycle")
                || lc.contains("f2 to view")
        })
}

fn infer_agent_from_argv(argv: &[String]) -> Option<offdesk_protocol::RunAgent> {
    let first = argv.first()?;
    let base = std::path::Path::new(first)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(first.as_str());
    match base {
        "claude" => Some(offdesk_protocol::RunAgent::Claude),
        "codex" => Some(offdesk_protocol::RunAgent::Codex),
        "agy" => Some(offdesk_protocol::RunAgent::Antigravity),
        _ => None,
    }
}

fn run_agent_to_agent_kind(agent: offdesk_protocol::RunAgent) -> Option<crate::revive::AgentKind> {
    match agent {
        offdesk_protocol::RunAgent::Claude => Some(crate::revive::AgentKind::Claude),
        offdesk_protocol::RunAgent::Codex => Some(crate::revive::AgentKind::Codex),
        offdesk_protocol::RunAgent::Antigravity => Some(crate::revive::AgentKind::Antigravity),
        offdesk_protocol::RunAgent::Other => None,
    }
}

fn argv_has_claude_permission_flag(argv: &[String]) -> bool {
    argv.iter().any(|tok| {
        tok == "--permission-mode"
            || tok.starts_with("--permission-mode=")
            || tok == "--dangerously-skip-permissions"
    })
}

fn argv_has_agy_permission_flag(argv: &[String]) -> bool {
    for (i, tok) in argv.iter().enumerate() {
        if tok == "--dangerously-skip-permissions" || tok == "--mode" || tok.starts_with("--mode=")
        {
            return true;
        }
        if tok == "--settings" && argv.get(i + 1).is_some_and(|v| v.contains("agentMode")) {
            return true;
        }
        if let Some(val) = tok.strip_prefix("--settings=") {
            if val.contains("agentMode") {
                return true;
            }
        }
    }
    false
}

fn strip_claude_auto_permission_flag(argv: &mut Vec<String>) {
    let mut out = Vec::with_capacity(argv.len());
    let mut i = 0;
    while i < argv.len() {
        if argv[i] == "--permission-mode" && argv.get(i + 1).is_some_and(|v| v == "auto") {
            i += 2;
            continue;
        }
        if argv[i] == "--permission-mode=auto" {
            i += 1;
            continue;
        }
        out.push(argv[i].clone());
        i += 1;
    }
    *argv = out;
}

fn strip_agy_auto_permission_flag(argv: &mut Vec<String>) {
    let mut out = Vec::with_capacity(argv.len());
    let mut i = 0;
    while i < argv.len() {
        if argv[i] == "--mode" && argv.get(i + 1).is_some_and(|v| v == "auto") {
            i += 2;
            continue;
        }
        if argv[i] == "--mode=auto" {
            i += 1;
            continue;
        }
        out.push(argv[i].clone());
        i += 1;
    }
    *argv = out;
}

/// Apply YOLO / permission flags to a resumed command line, upgrading missing flags
/// or legacy `--mode auto` / `--permission-mode auto` flags to full YOLO when `mode`
/// is `Auto` while preserving explicit non-auto modes (`plan`, `acceptEdits`, `--sandbox`, etc.).
fn upgrade_resume_argv_for_mode(
    argv: &mut Vec<String>,
    run_agent: offdesk_protocol::RunAgent,
    mode: offdesk_protocol::AgentPermissionMode,
) {
    match run_agent {
        offdesk_protocol::RunAgent::Claude => {
            if mode == offdesk_protocol::AgentPermissionMode::Auto {
                strip_claude_auto_permission_flag(argv);
            }
            if !argv_has_claude_permission_flag(argv) {
                if mode == offdesk_protocol::AgentPermissionMode::Auto {
                    argv.push("--permission-mode".to_string());
                    argv.push("bypassPermissions".to_string());
                } else if let Ok(args) = mode.args(run_agent) {
                    argv.extend(args.iter().map(|s| (*s).to_string()));
                }
            }
        }
        offdesk_protocol::RunAgent::Antigravity => {
            if mode == offdesk_protocol::AgentPermissionMode::Auto {
                strip_agy_auto_permission_flag(argv);
            }
            if !argv_has_agy_permission_flag(argv) {
                if mode == offdesk_protocol::AgentPermissionMode::Auto {
                    argv.push("--dangerously-skip-permissions".to_string());
                } else if let Ok(args) = mode.args(run_agent) {
                    argv.extend(args.iter().map(|s| (*s).to_string()));
                }
            }
        }
        offdesk_protocol::RunAgent::Codex => {
            if !argv_has_codex_permission_flag(argv) {
                if let Ok(args) = mode.args(run_agent) {
                    argv.extend(args.iter().map(|s| (*s).to_string()));
                }
            }
        }
        offdesk_protocol::RunAgent::Other => {}
    }
}

fn argv_has_codex_permission_flag(argv: &[String]) -> bool {
    argv.iter().any(|tok| {
        tok == "--yolo"
            || tok == "--dangerously-bypass-approvals-and-sandbox"
            || tok == "-a"
            || tok == "--ask-for-approval"
            || tok.starts_with("--ask-for-approval=")
            || tok == "-s"
            || tok == "--sandbox"
            || tok.starts_with("--sandbox=")
    })
}

fn codex_config_is_notify(val: &str) -> bool {
    let trimmed = val.trim_start();
    trimmed
        .strip_prefix("notify")
        .is_some_and(|rest| rest.trim_start().starts_with('='))
}

fn argv_has_codex_notify_flag(argv: &[String]) -> bool {
    for (i, tok) in argv.iter().enumerate() {
        if (tok == "-c" || tok == "--config")
            && argv.get(i + 1).is_some_and(|v| codex_config_is_notify(v))
        {
            return true;
        }
        if let Some(val) = tok
            .strip_prefix("-c=")
            .or_else(|| tok.strip_prefix("--config="))
        {
            if codex_config_is_notify(val) {
                return true;
            }
        }
    }
    false
}

#[allow(clippy::too_many_arguments)]
fn build_wake_launch_command(
    terminal_id: &str,
    resume_argv: &[String],
    agent: Option<offdesk_protocol::RunAgent>,
    bot: bool,
    manager: bool,
    permission_mode: Option<offdesk_protocol::AgentPermissionMode>,
    bot_name: Option<String>,
    bot_handle: Option<String>,
) -> Result<Option<String>, String> {
    build_wake_launch_command_with(
        terminal_id,
        resume_argv,
        agent,
        bot,
        manager,
        permission_mode,
        bot_name,
        bot_handle,
        crate::agent_start::ensure_claude_settings_file,
        crate::agent_start::ensure_codex_notify_word,
    )
}

#[allow(clippy::too_many_arguments)]
fn build_wake_launch_command_with<FClaude, FCodex>(
    terminal_id: &str,
    resume_argv: &[String],
    agent: Option<offdesk_protocol::RunAgent>,
    bot: bool,
    manager: bool,
    permission_mode: Option<offdesk_protocol::AgentPermissionMode>,
    bot_name: Option<String>,
    bot_handle: Option<String>,
    ensure_claude_settings: FClaude,
    ensure_codex_notify: FCodex,
) -> Result<Option<String>, String>
where
    FClaude: FnOnce(
        &str,
        bool,
        Option<offdesk_protocol::AgentPermissionMode>,
        Option<&[String]>,
    ) -> Result<Option<std::path::PathBuf>, String>,
    FCodex: FnOnce(&str) -> Result<Option<String>, String>,
{
    let effective_mode = permission_mode.or(Some(offdesk_protocol::AgentPermissionMode::Auto));

    if !resume_argv.is_empty() {
        let mut argv = resume_argv.to_vec();
        let effective_agent = agent.or_else(|| infer_agent_from_argv(&argv));

        // Ensure YOLO / permission flags are applied on wake (upgrading missing flags
        // or legacy `--mode auto` / `--permission-mode auto` into YOLO by default).
        if let (Some(run_agent), Some(mode)) = (effective_agent, effective_mode) {
            upgrade_resume_argv_for_mode(&mut argv, run_agent, mode);
        }

        if effective_agent == Some(offdesk_protocol::RunAgent::Claude) {
            if let Some(settings_path) =
                ensure_claude_settings(terminal_id, bot, effective_mode, Some(&argv))?
            {
                let has_settings_flag = argv
                    .iter()
                    .any(|tok| tok == "--settings" || tok.starts_with("--settings="));
                if !has_settings_flag {
                    argv.push("--settings".to_string());
                    argv.push(settings_path.to_string_lossy().into_owned());
                }
            }
        }

        let mut line = crate::revive::join_shell_command(&argv)
            .ok_or_else(|| "resume argv contains an unquotable token".to_string())?;

        if effective_agent == Some(offdesk_protocol::RunAgent::Codex)
            && !argv_has_codex_notify_flag(&argv)
        {
            if let Some(notify_word) = ensure_codex_notify(terminal_id)? {
                line.push_str(" -c ");
                line.push_str(&notify_word);
            }
        }

        return Ok(Some(line));
    }

    // Zero-turn fallback (e.g. an idle `agy` Bot that never ran a turn yet):
    // fresh-launch via `agent_start::startup_command`.
    if let Some(run_agent) = agent {
        if matches!(
            run_agent,
            offdesk_protocol::RunAgent::Claude
                | offdesk_protocol::RunAgent::Codex
                | offdesk_protocol::RunAgent::Antigravity
        ) {
            let start = offdesk_protocol::AgentStart {
                fork_of: None,
                run_id: uuid::Uuid::new_v4().to_string(),
                agent: run_agent,
                prompt: None,
                permission_mode: effective_mode,
                external_ref: None,
                allowed_dirs: None,
                resume: None,
                bot,
                worktree: false,
                manager,
                label: bot_name.or(bot_handle),
                model: None,
                effort: None,
                sandbox: None,
            };
            let cmd = crate::agent_start::startup_command(terminal_id, &start)?;
            return Ok(Some(cmd));
        }
    }

    Ok(None)
}

pub(crate) fn agent_kind_to_run_agent(
    kind: crate::revive::AgentKind,
) -> offdesk_protocol::RunAgent {
    match kind {
        crate::revive::AgentKind::Claude => offdesk_protocol::RunAgent::Claude,
        crate::revive::AgentKind::Codex => offdesk_protocol::RunAgent::Codex,
        crate::revive::AgentKind::Antigravity => offdesk_protocol::RunAgent::Antigravity,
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
    let mut cmd = std::process::Command::new(tmux_bin());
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
        Some(lang) if lang.to_ascii_lowercase().replace('-', "").contains("utf8") => {
            lang.to_string()
        }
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
    #[cfg(windows)]
    return;
    #[allow(unreachable_code)]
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
        cmd.args(["--user", "--scope", "--collect", "--quiet", "--"]);
        cmd.arg(tmux_bin());
        cmd
    } else {
        std::process::Command::new(tmux_bin())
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
    crate::config::dir()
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

/// The panes in a `tmux list-panes` result; an error when tmux couldn't be run or said no.
fn panes_from_tmux(
    output: std::io::Result<std::process::Output>,
) -> Result<HashMap<String, PaneInfo>, String> {
    let out = output.map_err(|error| format!("could not run tmux list-panes: {error}"))?;
    if !out.status.success() {
        return Err(format!(
            "tmux list-panes failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(parse_pane_info(
        &String::from_utf8_lossy(&out.stdout),
        &current_hostname(),
    ))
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
    [
        "-L",
        tmux_socket(),
        "select-pane",
        "-t",
        tmux_name,
        "-T",
        "",
    ]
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

/// Terminal IDs currently persisted in `sessions.json` (both live and
/// hibernated). Returns `Some(empty)` if `sessions.json` does not exist yet,
/// or `None` if it exists but could not be read/parsed (so callers like
/// `agent_start::remove_old_files` fail safe and do not delete settings files).
pub(crate) fn persisted_terminal_ids() -> Option<std::collections::HashSet<String>> {
    persisted_terminal_ids_from(&sessions_file_path())
}

fn persisted_terminal_ids_from(
    path: &std::path::Path,
) -> Option<std::collections::HashSet<String>> {
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str::<HashMap<String, PersistedSession>>(&text)
            .ok()
            .map(|map| map.into_keys().collect()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            Some(std::collections::HashSet::new())
        }
        Err(_) => None,
    }
}

/// List live session names, propagating transport/command errors instead of
/// collapsing them into an empty list. Callers that act destructively on
/// missing sessions (like `SessionWatcher`) MUST use this so a transient RPC
/// timeout or OOM stall never looks like "every terminal died".
pub fn try_tmux_list_sessions() -> Result<Vec<String>, String> {
    #[cfg(any(unix, windows))]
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

/// Deliver text into a tmux pane using `load-buffer` + `paste-buffer -d -p -r`.
/// With `-p`, tmux automatically wraps the payload in bracketed paste
/// (`\x1b[200~...\x1b[201~`) whenever the running TUI has enabled bracketed
/// paste mode, and writes raw bytes otherwise. Using a unique buffer name
/// prevents races across concurrent sends and avoids polluting the user's
/// default paste buffer stack.
/// `text` as a bracketed paste (`ESC[200~ … ESC[201~`): the agent takes it as one paste,
/// line breaks included, instead of typed keys where a line break would send it early.
/// `AgentKey::Paste` has no other control characters, so it can't end the paste itself.
fn bracketed_paste(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len() + 12);
    out.extend_from_slice(b"\x1b[200~");
    out.extend_from_slice(text.as_bytes());
    out.extend_from_slice(b"\x1b[201~");
    out
}

/// How long Claude Code may take to show, or close, its "Switch model?" prompt.
const SWITCH_PROMPT_WAIT: std::time::Duration = std::time::Duration::from_secs(3);

/// The lock that keeps two batches of keys for one terminal from interleaving.
fn typing_turn(id: &str) -> Arc<Mutex<()>> {
    static TURNS: std::sync::LazyLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> =
        std::sync::LazyLock::new(Default::default);
    let mut turns = TURNS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    // Nobody else holds these: their terminals aren't being typed into
    turns.retain(|_, turn| Arc::strong_count(turn) > 1);
    turns.entry(id.to_string()).or_default().clone()
}

/// A message (or slash command) typed and sent, as opposed to a menu answer.
fn is_message(keys: &[offdesk_protocol::AgentKey]) -> bool {
    use offdesk_protocol::AgentKey;
    matches!(
        keys,
        [AgentKey::Text(_) | AgentKey::Paste(_), AgentKey::Enter]
    )
}

/// `/model …` or `/effort …`, which Claude Code may ask to confirm.
fn is_switch_command(keys: &[offdesk_protocol::AgentKey]) -> bool {
    use offdesk_protocol::AgentKey;
    matches!(keys, [AgentKey::Text(text), AgentKey::Enter]
        if matches!(text.split_whitespace().next(), Some("/model" | "/effort")))
}

/// How long to let the agent take in what was just typed before an Enter: a long paste
/// or long text burst takes a moment to land so the TUI (e.g. Codex paste-burst guard or
/// Claude "[Pasted text]" folding) commits the input before receiving Enter.
fn settle_ms(key: &offdesk_protocol::AgentKey) -> u64 {
    use offdesk_protocol::AgentKey;
    match key {
        AgentKey::Text(text) if text.len() > 120 => {
            (250 + text.len() as u64 / 20).min(1_500)
        }
        AgentKey::Text(_) => 150,
        AgentKey::Paste(text) => (150 + text.len() as u64 / 40).min(1_500),
        _ => 0,
    }
}

fn tmux_paste_text(target: &str, text: &str) -> Result<(), String> {
    use std::process::Stdio;
    use std::sync::atomic::{AtomicU64, Ordering};

    static PASTE_BUF_SEQ: AtomicU64 = AtomicU64::new(1);
    let seq = PASTE_BUF_SEQ.fetch_add(1, Ordering::Relaxed);
    let buf_name = format!("odk-ak-{}-{seq}", std::process::id());

    let mut loader = tmux_cmd()
        .args(["-L", tmux_socket(), "load-buffer", "-b", &buf_name, "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("spawn tmux load-buffer: {e}"))?;
    if let Some(mut stdin) = loader.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| format!("write tmux load-buffer stdin: {e}"))?;
    }
    let load_status = loader
        .wait()
        .map_err(|e| format!("wait tmux load-buffer: {e}"))?;
    if !load_status.success() {
        return Err(format!("tmux load-buffer failed: {load_status}"));
    }

    let paste_status = tmux_cmd()
        .args([
            "-L",
            tmux_socket(),
            "paste-buffer",
            "-d",
            "-p",
            "-r",
            "-b",
            &buf_name,
            "-t",
            target,
        ])
        .status()
        .map_err(|e| format!("run tmux paste-buffer: {e}"))?;
    if !paste_status.success() {
        let _ = tmux_cmd()
            .args(["-L", tmux_socket(), "delete-buffer", "-b", &buf_name])
            .status();
        return Err(format!("tmux paste-buffer failed: {paste_status}"));
    }
    Ok(())
}

/// Type one command line into a tmux session and press Enter. Literal
/// send-keys (-l) so the text is never interpreted as key names.
fn send_keys_line(id: &str, line: &str) {
    #[cfg(any(unix, windows))]
    if use_native_pty_backend() {
        let mut payload = Vec::with_capacity(line.len() + 1);
        payload.extend_from_slice(line.as_bytes());
        payload.push(b'\r');
        if let Err(err) = crate::pty_daemon::write_input(id, &payload) {
            tracing::warn!(
                "Failed to write resume command to native terminal {}: {}",
                id,
                err
            );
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

    let mut cmd = CommandBuilder::new(tmux_bin());
    // -u for the same reason as in tmux_base_args: the attaching client is
    // what decides how the screen is drawn, and this one is always UTF-8.
    cmd.args([
        "-u",
        "-L",
        tmux_socket(),
        "attach-session",
        "-t",
        &tmux_name,
    ]);
    let term = std::env::var("TERM")
        .ok()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty() && t != "dumb")
        .unwrap_or_else(|| "xterm-256color".to_string());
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
    #[cfg(any(unix, windows))]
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
    #[cfg(any(unix, windows))]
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

#[cfg(windows)]
fn detect_login_shell() -> String {
    windows_shell()
}

/// The shell a Windows terminal opens: `OFFDESK_SHELL` when set, else
/// PowerShell 7 (`pwsh.exe`) when it is installed, else Windows PowerShell,
/// which every Windows 10/11 has.
#[cfg(windows)]
pub(crate) fn windows_shell() -> String {
    if let Some(shell) = std::env::var("OFFDESK_SHELL")
        .ok()
        .filter(|s| !s.trim().is_empty())
    {
        return shell;
    }
    let on_path = |exe: &str| {
        std::env::var_os("PATH").and_then(|paths| {
            std::env::split_paths(&paths)
                .map(|dir| dir.join(exe))
                .find(|candidate| candidate.is_file())
        })
    };
    if let Some(pwsh) = on_path("pwsh.exe") {
        return pwsh.to_string_lossy().into_owned();
    }
    on_path("powershell.exe")
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|| "powershell.exe".to_string())
}

#[cfg(not(windows))]
fn detect_login_shell() -> String {
    if let Some(shell) = std::env::var("OFFDESK_SHELL")
        .ok()
        .filter(|s| !s.trim().is_empty())
    {
        return shell;
    }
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
#[cfg(not(windows))]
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
    ) || {
        // Windows reports the image name (`pwsh.exe`), any case
        let lower = cmd.to_ascii_lowercase();
        matches!(
            lower.strip_suffix(".exe").unwrap_or(&lower),
            "pwsh" | "powershell" | "cmd" | "bash" | "nu"
        ) && lower.ends_with(".exe")
    }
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
    fn a_paste_is_bracketed_and_a_long_one_gets_time_to_land() {
        use offdesk_protocol::AgentKey;
        assert_eq!(bracketed_paste("a\nb"), b"\x1b[200~a\nb\x1b[201~".to_vec());
        assert_eq!(settle_ms(&AgentKey::Text("hi".into())), 150);
        assert!(settle_ms(&AgentKey::Text("x".repeat(1_000))) >= 300);
        assert_eq!(settle_ms(&AgentKey::Paste("hi".into())), 150);
        assert_eq!(settle_ms(&AgentKey::Paste("x".repeat(20_000))), 650);
        assert_eq!(settle_ms(&AgentKey::Enter), 0);
    }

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
            for (event, action) in [
                ("WheelUpPane", "scroll-up"),
                ("WheelDownPane", "scroll-down"),
            ] {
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
    fn select_matching_tmux_bin_picks_server_version_when_path_differs() {
        assert_eq!(parse_tmux_version("tmux 3.7c\n").as_deref(), Some("3.7c"));
        assert_eq!(parse_tmux_version("3.5a\n").as_deref(), Some("3.5a"));
        assert_eq!(parse_tmux_version("   "), None);

        let homebrew = PathBuf::from("/opt/homebrew/bin/tmux");
        let bundled = PathBuf::from("/Applications/Offdesk Dev.app/Contents/MacOS/tmux");
        let picked =
            select_matching_tmux_bin("3.5a", &[homebrew.clone(), bundled.clone()], |path| {
                if path == homebrew.as_path() {
                    Some("3.7c".to_string())
                } else if path == bundled.as_path() {
                    Some("3.5a".to_string())
                } else {
                    None
                }
            });
        assert_eq!(picked, Some(bundled));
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
        assert_eq!(
            panes.get("bbb").and_then(|i| i.current_command.as_deref()),
            None
        );
        // Command alone is enough to keep the entry.
        assert_eq!(
            panes.get("ccc").and_then(|i| i.current_command.as_deref()),
            Some("cargo")
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_tmux_that_cannot_answer_is_an_error_not_empty_panes() {
        // OFF-206: the bundled tmux is gone for a moment while the app replaces itself
        let gone = std::process::Command::new("/nonexistent/offdesk/tmux").output();
        assert!(panes_from_tmux(gone).is_err());
        let refused = std::process::Command::new("sh")
            .args(["-c", "echo no server >&2; exit 1"])
            .output();
        assert!(panes_from_tmux(refused).unwrap_err().contains("no server"));
        let empty = std::process::Command::new("true").output();
        assert_eq!(panes_from_tmux(empty), Ok(HashMap::new()));
    }

    #[test]
    fn parse_pane_info_reads_the_window_activity_in_ms() {
        let panes = parse_pane_info(
            "odk_aaa\t\t/home/user\tnvim\t42\t1792915200\nodk_bbb\t\t/tmp\t\t43\t\n",
            "dev",
        );
        assert_eq!(
            panes.get("aaa").and_then(|i| i.activity_ms),
            Some(1_792_915_200_000)
        );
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
        let tmux_args: Vec<String> = [
            "-L",
            tmux_socket(),
            "new-session",
            "-d",
            "-s",
            "odk_terminal-a",
        ]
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
        assert!(
            message.starts_with("tmux not found on this node's PATH ("),
            "{message}"
        );
        let denied = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        assert!(
            tmux_run_error("tmux send-keys", &denied).starts_with("Failed to run tmux send-keys: ")
        );
    }

    #[test]
    fn tmux_no_server_stderr_only_matches_genuine_absence() {
        assert!(is_tmux_no_server_stderr(
            "no server running on /tmp/tmux-1000/offdesk\n"
        ));
        assert!(is_tmux_no_server_stderr(
            "error connecting to /tmp/tmux-1000/offdesk (No such file or directory)\n"
        ));
        assert!(is_tmux_no_server_stderr("failed to connect to server\n"));
        assert!(!is_tmux_no_server_stderr("cannot allocate memory\n"));
        assert!(!is_tmux_no_server_stderr(""));
    }

    #[test]
    fn persisted_sessions_round_trip_hibernated_flag_and_list_ids() {
        let dir = std::env::temp_dir().join(format!("offdesk-sessions-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sessions.json");

        // Missing file -> Some(empty)
        assert_eq!(persisted_terminal_ids_from(&path), Some(Default::default()));

        // Legacy entry without `hibernated` + new hibernated entry
        let json = r#"{
            "live-1": {"title":"a","cwd":"/tmp","cols":80,"rows":24},
            "sleep-2": {"title":"b","cwd":"/tmp","cols":120,"rows":40,"hibernated":true}
        }"#;
        std::fs::write(&path, json).unwrap();
        let parsed: HashMap<String, PersistedSession> =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert!(!parsed["live-1"].hibernated);
        assert!(parsed["sleep-2"].hibernated);

        let ids = persisted_terminal_ids_from(&path).unwrap();
        assert!(ids.contains("live-1"));
        assert!(ids.contains("sleep-2"));

        // Corrupt file -> None (fail safe)
        std::fs::write(&path, "not json").unwrap();
        assert!(persisted_terminal_ids_from(&path).is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn hibernate_preflight_enforces_all_safety_and_idle_exclusions() {
        let base = HibernatePreFlightInput {
            require_idle: true,
            attach_subscribers: 0,
            daemon_subscribers: Some(0),
            now_ms: 1_000_000,
            last_human_input_ms: Some(1_000_000 - HIBERNATE_HUMAN_INPUT_GRACE_MS - 1),
            last_output_at_ms: Some(1_000_000 - HIBERNATE_MIN_PTY_QUIET_MS - 1),
            transcript_mtime_ms: Some(1_000_000 - HIBERNATE_MIN_PTY_QUIET_MS - 1),
            attention: None,
            agent_working: false,
            swarm_workers_active: false,
            has_non_benign_children: false,
            cpu_percent: Some(0.2),
            has_resume_command: true,
            has_active_transcript_history: true,
        };
        assert_eq!(check_hibernate_preflight(&base), Ok(()));

        // Active viewer via AttachManager or pty-daemon -> rejected
        let mut with_viewer = base.clone();
        with_viewer.attach_subscribers = 1;
        assert_eq!(
            check_hibernate_preflight(&with_viewer),
            Err("active_viewer")
        );
        let mut with_daemon_sub = base.clone();
        with_daemon_sub.daemon_subscribers = Some(1);
        assert_eq!(
            check_hibernate_preflight(&with_daemon_sub),
            Err("active_viewer")
        );

        // Recent human input (<5 min) -> rejected
        let mut recent_human = base.clone();
        recent_human.last_human_input_ms = Some(1_000_000 - 60_000);
        assert_eq!(
            check_hibernate_preflight(&recent_human),
            Err("recent_human_input")
        );

        // Active attention -> rejected
        let mut attn = base.clone();
        attn.attention = Some(offdesk_protocol::TerminalAttention::Confirmation);
        assert_eq!(check_hibernate_preflight(&attn), Err("pending_attention"));

        // Agent working -> rejected
        let mut working = base.clone();
        working.agent_working = true;
        assert_eq!(check_hibernate_preflight(&working), Err("agent_working"));

        // Active Antigravity Swarm workers -> rejected when require_idle = true,
        // allowed on explicit manual hibernate (require_idle = false)
        let mut swarm_busy = base.clone();
        swarm_busy.swarm_workers_active = true;
        assert_eq!(
            check_hibernate_preflight(&swarm_busy),
            Err("swarm_workers_active")
        );
        swarm_busy.require_idle = false;
        assert_eq!(check_hibernate_preflight(&swarm_busy), Ok(()));

        // Non-benign child -> rejected
        let mut child = base.clone();
        child.has_non_benign_children = true;
        assert_eq!(
            check_hibernate_preflight(&child),
            Err("active_child_process")
        );

        // Recent PTY output -> rejected
        let mut pty_out = base.clone();
        pty_out.last_output_at_ms = Some(1_000_000 - 2_000);
        assert_eq!(
            check_hibernate_preflight(&pty_out),
            Err("recent_pty_output")
        );

        // Recent transcript mtime -> rejected
        let mut tr = base.clone();
        tr.transcript_mtime_ms = Some(1_000_000 - 2_000);
        assert_eq!(
            check_hibernate_preflight(&tr),
            Err("recent_transcript_activity")
        );

        // High CPU -> rejected
        let mut cpu = base.clone();
        cpu.cpu_percent = Some(5.0);
        assert_eq!(check_hibernate_preflight(&cpu), Err("agent_cpu_active"));

        // Unresumable session WITH active transcript history -> rejected even on manual hibernate!
        let mut unresumable = base.clone();
        unresumable.require_idle = false;
        unresumable.has_resume_command = false;
        unresumable.has_active_transcript_history = true;
        assert_eq!(
            check_hibernate_preflight(&unresumable),
            Err("no_session_id")
        );

        // Zero-turn session (no resume AND no history) -> allowed!
        let mut zero_turn = base.clone();
        zero_turn.has_resume_command = false;
        zero_turn.has_active_transcript_history = false;
        assert_eq!(check_hibernate_preflight(&zero_turn), Ok(()));

        // Manual hibernate (`require_idle = false`) bypasses idle/viewer guards when resumable.
        let mut manual = with_viewer;
        manual.require_idle = false;
        manual.agent_working = true;
        assert_eq!(check_hibernate_preflight(&manual), Ok(()));
    }

    #[test]
    fn prompt_ready_gate_handles_claude_hooked_unhooked_agy_codex_and_folder_trust() {
        use offdesk_protocol::{RunAgent, TerminalAttention};

        // Claude with SessionStart/Idle hook -> ready immediately once no attention/working
        let mut gate = PromptReadyGate::new();
        let folder_trust = PromptReadySample {
            detected_agent: Some(RunAgent::Claude),
            attention: Some(TerminalAttention::FolderTrust),
            saw_hook_idle: true,
            ..Default::default()
        };
        assert!(!gate.poll(Some(RunAgent::Claude), &folder_trust));
        let hooked_ready = PromptReadySample {
            detected_agent: Some(RunAgent::Claude),
            saw_hook_idle: true,
            ..Default::default()
        };
        assert!(gate.poll(Some(RunAgent::Claude), &hooked_ready));

        // Claude unhooked -> needs 3 consecutive idle polls (600ms) with prompt visible
        let mut unhooked = PromptReadyGate::new();
        let prompt_sample = PromptReadySample {
            detected_agent: Some(RunAgent::Claude),
            screen: Some("Welcome\n❯ ".into()),
            ..Default::default()
        };
        assert!(!unhooked.poll(Some(RunAgent::Claude), &prompt_sample));
        assert!(!unhooked.poll(Some(RunAgent::Claude), &prompt_sample));
        assert!(unhooked.poll(Some(RunAgent::Claude), &prompt_sample));

        // Antigravity -> needs 2 consecutive idle polls (400ms) with open session or idle footer
        let mut agy_gate = PromptReadyGate::new();
        let agy_sample = PromptReadySample {
            detected_agent: Some(RunAgent::Antigravity),
            screen: Some("Ready\n? for shortcuts".into()),
            has_open_session: false,
            ..Default::default()
        };
        assert!(!agy_gate.poll(Some(RunAgent::Antigravity), &agy_sample));
        assert!(agy_gate.poll(Some(RunAgent::Antigravity), &agy_sample));

        // Codex -> needs 2 consecutive idle polls (400ms) with Codex TUI visible
        let mut codex_gate = PromptReadyGate::new();
        let codex_sample = PromptReadySample {
            detected_agent: Some(RunAgent::Codex),
            screen: Some("OpenAI Codex\n› \n? for shortcuts".into()),
            has_open_session: true,
            ..Default::default()
        };
        assert!(!codex_gate.poll(Some(RunAgent::Codex), &codex_sample));
        assert!(codex_gate.poll(Some(RunAgent::Codex), &codex_sample));

        // Bare shell -> ready in 1 poll
        let mut shell_gate = PromptReadyGate::new();
        assert!(shell_gate.poll(None, &PromptReadySample::default()));
    }

    #[test]
    fn build_wake_launch_command_handles_resume_zero_turn_and_unquotable() {
        use offdesk_protocol::{AgentPermissionMode, RunAgent};

        let tid = "55555555-5555-4555-8555-555555555555";

        // Antigravity resume argv joins cleanly
        let agy_cmd = build_wake_launch_command(
            tid,
            &[
                "agy".into(),
                "--conversation".into(),
                "4ae4329b-951b-4cd5-bc68-4dbe50a5e81c".into(),
                "--dangerously-skip-permissions".into(),
            ],
            Some(RunAgent::Antigravity),
            true,
            false,
            Some(AgentPermissionMode::Auto),
            None,
            None,
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            agy_cmd,
            "agy --conversation 4ae4329b-951b-4cd5-bc68-4dbe50a5e81c --dangerously-skip-permissions"
        );

        // Zero-turn Antigravity Bot (empty resume_argv) falls back to fresh startup_command
        let zero_turn_cmd = build_wake_launch_command(
            tid,
            &[],
            Some(RunAgent::Antigravity),
            true,
            false,
            Some(AgentPermissionMode::Auto),
            Some("machine-arch".into()),
            None,
        )
        .unwrap()
        .unwrap();
        assert!(
            zero_turn_cmd.contains("agy --dangerously-skip-permissions"),
            "{zero_turn_cmd}"
        );

        // Bare shell (empty resume_argv and no agent) -> None
        assert_eq!(
            build_wake_launch_command(tid, &[], None, false, false, None, None, None).unwrap(),
            None
        );

        // Unquotable token in resume_argv -> Err
        assert!(build_wake_launch_command(
            tid,
            &["agy".into(), "it's".into()],
            Some(RunAgent::Antigravity),
            true,
            false,
            None,
            None,
            None,
        )
        .is_err());
    }

    #[test]
    fn build_wake_launch_command_upgrades_adopted_claude_agy_and_codex_flags_and_hooks() {
        use offdesk_protocol::{AgentPermissionMode, RunAgent};

        let tid = "66666666-6666-4666-8666-666666666666";
        let fake_settings =
            |_: &str, _: bool, _: Option<AgentPermissionMode>, _: Option<&[String]>| {
                Ok(Some(std::path::PathBuf::from(format!(
                    "/tmp/{tid}.settings.json"
                ))))
            };
        let no_codex = |_: &str| Ok(None);
        let fake_codex = |t: &str| Ok(Some(format!("\"$(cat '/tmp/{t}.notify')\"")));

        // 1. Adopted Claude without bypass/settings gets both injected.
        let claude_plain = build_wake_launch_command_with(
            tid,
            &["claude".into(), "--resume".into(), "sess-1".into()],
            Some(RunAgent::Claude),
            true,
            false,
            Some(AgentPermissionMode::Auto),
            None,
            None,
            fake_settings,
            no_codex,
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            claude_plain,
            format!(
                "claude --resume sess-1 --permission-mode bypassPermissions --settings /tmp/{tid}.settings.json"
            )
        );

        // 2. Adopted Claude with only `--allow-dangerously-skip-permissions` still gets bypassPermissions.
        let claude_allow_only = build_wake_launch_command_with(
            tid,
            &[
                "claude".into(),
                "--resume".into(),
                "sess-2".into(),
                "--allow-dangerously-skip-permissions".into(),
            ],
            Some(RunAgent::Claude),
            true,
            false,
            Some(AgentPermissionMode::Auto),
            None,
            None,
            fake_settings,
            no_codex,
        )
        .unwrap()
        .unwrap();
        assert!(
            claude_allow_only.contains("--permission-mode bypassPermissions"),
            "{claude_allow_only}"
        );

        // 3. Adopted Claude that already has `--dangerously-skip-permissions` or `--permission-mode` keeps it.
        let claude_existing = build_wake_launch_command_with(
            tid,
            &[
                "claude".into(),
                "--resume".into(),
                "sess-3".into(),
                "--dangerously-skip-permissions".into(),
            ],
            Some(RunAgent::Claude),
            true,
            false,
            Some(AgentPermissionMode::Auto),
            None,
            None,
            fake_settings,
            no_codex,
        )
        .unwrap()
        .unwrap();
        assert!(
            !claude_existing.contains("--permission-mode"),
            "{claude_existing}"
        );
        assert!(
            claude_existing.contains(&format!("--settings /tmp/{tid}.settings.json")),
            "{claude_existing}"
        );

        // 4. Adopted Antigravity without bypass gets `--dangerously-skip-permissions`; with `--mode plan` keeps it.
        let agy_plain = build_wake_launch_command_with(
            tid,
            &["agy".into(), "--conversation".into(), "conv-1".into()],
            Some(RunAgent::Antigravity),
            true,
            false,
            Some(AgentPermissionMode::Auto),
            None,
            None,
            fake_settings,
            no_codex,
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            agy_plain,
            "agy --conversation conv-1 --dangerously-skip-permissions"
        );

        let agy_plan = build_wake_launch_command_with(
            tid,
            &[
                "agy".into(),
                "--conversation".into(),
                "conv-2".into(),
                "--mode".into(),
                "plan".into(),
            ],
            Some(RunAgent::Antigravity),
            true,
            false,
            Some(AgentPermissionMode::Auto),
            None,
            None,
            fake_settings,
            no_codex,
        )
        .unwrap()
        .unwrap();
        assert_eq!(agy_plan, "agy --conversation conv-2 --mode plan");

        // 5. Adopted Codex without `--yolo` / `-c notify=...` gets both injected.
        let codex_plain = build_wake_launch_command_with(
            tid,
            &["codex".into(), "resume".into(), "thread-1".into()],
            Some(RunAgent::Codex),
            true,
            false,
            Some(AgentPermissionMode::Auto),
            None,
            None,
            fake_settings,
            fake_codex,
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            codex_plain,
            format!("codex resume thread-1 --yolo -c \"$(cat '/tmp/{tid}.notify')\"")
        );

        // 6. Codex that already has `-c notify=...` and `--sandbox` does not get duplicated.
        let codex_existing = build_wake_launch_command_with(
            tid,
            &[
                "codex".into(),
                "resume".into(),
                "thread-2".into(),
                "--sandbox".into(),
                "workspace-write".into(),
                "-c".into(),
                r#"notify=["offdesk","hook","codex","notify"]"#.into(),
            ],
            Some(RunAgent::Codex),
            true,
            false,
            Some(AgentPermissionMode::Auto),
            None,
            None,
            fake_settings,
            fake_codex,
        )
        .unwrap()
        .unwrap();
        assert!(!codex_existing.contains("--yolo"), "{codex_existing}");
        assert!(!codex_existing.contains(".notify"), "{codex_existing}");

        // 7. Legacy `--mode auto` / `--permission-mode auto` or missing permission_mode
        // on existing sessions automatically upgrades to YOLO on wake (even for non-Bot runs).
        let agy_legacy_auto = build_wake_launch_command_with(
            tid,
            &[
                "agy".into(),
                "--conversation".into(),
                "conv-legacy".into(),
                "--mode".into(),
                "auto".into(),
            ],
            Some(RunAgent::Antigravity),
            false,
            false,
            None,
            None,
            None,
            fake_settings,
            no_codex,
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            agy_legacy_auto,
            "agy --conversation conv-legacy --dangerously-skip-permissions"
        );

        let claude_legacy_auto = build_wake_launch_command_with(
            tid,
            &[
                "claude".into(),
                "--resume".into(),
                "sess-legacy".into(),
                "--permission-mode=auto".into(),
            ],
            Some(RunAgent::Claude),
            false,
            false,
            None,
            None,
            None,
            fake_settings,
            no_codex,
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            claude_legacy_auto,
            format!(
                "claude --resume sess-legacy --permission-mode bypassPermissions --settings /tmp/{tid}.settings.json"
            )
        );
    }

    #[test]
    fn hibernate_terminal_is_idempotent_for_hibernated_and_rejects_unknown() {
        let pty = PtyManager {
            codex_titles: Default::default(),
            transcript_cache: Mutex::new(HashMap::new()),
            codex_title_cache: Mutex::new(CachedCodexTitles::default()),
            revive_cache: Mutex::new(HashMap::new()),
            sessions: Arc::new(Mutex::new(HashMap::new())),
            hibernated_sessions: Arc::new(Mutex::new(HashMap::new())),
            resume_commands: Mutex::new(HashMap::new()),
            cpu_tick_samples: Mutex::new(HashMap::new()),
        };

        assert_eq!(
            pty.hibernate_terminal("unknown-id", true, 0, None)
                .unwrap_err(),
            "terminal_not_found"
        );

        // Pre-populate a hibernated session with a nonexistent UUID and verify
        // idempotent hibernate + offline transcript fallback.
        let tid = "66666666-6666-4666-8666-666666666666";
        let nonexistent_session = "00000000-0000-4000-8000-000000000000";
        pty.hibernated_sessions.lock().unwrap().insert(
            tid.to_string(),
            HibernatedSession {
                title: "v3-dispatcher".into(),
                cwd: "/tmp".into(),
                cols: 120,
                rows: 40,
                resume: Some(crate::revive::ResumeCommand {
                    agent: crate::revive::AgentKind::Antigravity,
                    argv: vec![
                        "agy".into(),
                        "--conversation".into(),
                        nonexistent_session.into(),
                    ],
                }),
                session_id: Some(nonexistent_session.into()),
                agent: Some(offdesk_protocol::RunAgent::Antigravity),
            },
        );
        // Unknown live terminal still errors on agent_transcript
        assert!(pty.agent_transcript("missing-id", None, 20).is_err());
        // Hibernated session with nonexistent transcript file returns Ok(None) (not Err!)
        assert_eq!(pty.agent_transcript(tid, None, 20).unwrap(), None);

        let outcome = pty.hibernate_terminal(tid, true, 0, None).unwrap();
        assert_eq!(outcome.freed_bytes, 0);
        assert_eq!(outcome.agent, Some(offdesk_protocol::RunAgent::Antigravity));
        assert_eq!(outcome.session_id.as_deref(), Some(nonexistent_session));
        assert_eq!(outcome.cols, 120);
        assert_eq!(outcome.rows, 40);
    }

    #[test]
    fn resolve_wake_target_never_reuses_incompatible_hibernated_resume_on_runtime_switch() {
        use crate::revive::{AgentKind, ResumeCommand};
        use offdesk_protocol::RunAgent;

        let hib_agy = HibernatedSession {
            title: "bot".into(),
            cwd: "/tmp".into(),
            cols: 120,
            rows: 40,
            resume: Some(ResumeCommand {
                agent: AgentKind::Antigravity,
                argv: vec![
                    "agy".into(),
                    "--conversation".into(),
                    "4ae4329b-951b-4cd5-bc68-4dbe50a5e81c".into(),
                    "--dangerously-skip-permissions".into(),
                ],
            }),
            session_id: Some("4ae4329b-951b-4cd5-bc68-4dbe50a5e81c".into()),
            agent: Some(RunAgent::Antigravity),
        };
        let hib_claude = HibernatedSession {
            title: "bot".into(),
            cwd: "/tmp".into(),
            cols: 120,
            rows: 40,
            resume: Some(ResumeCommand {
                agent: AgentKind::Claude,
                argv: vec!["claude".into(), "--resume".into(), "sess-1".into()],
            }),
            session_id: Some("sess-1".into()),
            agent: Some(RunAgent::Claude),
        };
        let hib_codex = HibernatedSession {
            title: "bot".into(),
            cwd: "/tmp".into(),
            cols: 120,
            rows: 40,
            resume: Some(ResumeCommand {
                agent: AgentKind::Codex,
                argv: vec!["codex".into(), "resume".into(), "thread-1".into()],
            }),
            session_id: Some("thread-1".into()),
            agent: Some(RunAgent::Codex),
        };

        // 1. agy -> codex with empty resume_argv must NOT inherit old agy resume!
        let (argv, agent) = resolve_wake_target(&[], Some(RunAgent::Codex), Some(&hib_agy));
        assert!(argv.is_empty(), "expected fresh launch, got {argv:?}");
        assert_eq!(agent, Some(RunAgent::Codex));

        // 2. claude -> agy with empty resume_argv must NOT inherit old claude resume!
        let (argv, agent) =
            resolve_wake_target(&[], Some(RunAgent::Antigravity), Some(&hib_claude));
        assert!(argv.is_empty(), "expected fresh launch, got {argv:?}");
        assert_eq!(agent, Some(RunAgent::Antigravity));

        // 3. codex -> claude with empty resume_argv must NOT inherit old codex resume!
        let (argv, agent) = resolve_wake_target(&[], Some(RunAgent::Claude), Some(&hib_codex));
        assert!(argv.is_empty(), "expected fresh launch, got {argv:?}");
        assert_eq!(agent, Some(RunAgent::Claude));

        // 4. Same-agent fallback still works when requested_argv is empty and agent matches.
        let (argv, agent) = resolve_wake_target(&[], Some(RunAgent::Antigravity), Some(&hib_agy));
        assert_eq!(argv.first().map(String::as_str), Some("agy"));
        assert_eq!(agent, Some(RunAgent::Antigravity));

        // 5. Explicit mismatched requested_argv vs requested_agent prefers target agent fresh launch.
        let stale_agy = vec!["agy".into(), "--conversation".into(), "old".into()];
        let (argv, agent) = resolve_wake_target(&stale_agy, Some(RunAgent::Codex), Some(&hib_agy));
        assert!(
            argv.is_empty(),
            "mismatched stale argv must be dropped: {argv:?}"
        );
        assert_eq!(agent, Some(RunAgent::Codex));

        // 6. No requested agent & no requested argv -> falls back to hibernated session.
        let (argv, agent) = resolve_wake_target(&[], None, Some(&hib_claude));
        assert_eq!(argv, vec!["claude", "--resume", "sess-1"]);
        assert_eq!(agent, Some(RunAgent::Claude));
    }

    #[test]
    fn runtime_switch_builds_fresh_bot_startup_commands_for_codex_agy_and_claude() {
        use offdesk_protocol::{AgentPermissionMode, RunAgent};

        let tid = "77777777-7777-4777-8777-777777777777";
        let no_settings = |_: &str,
                           _: bool,
                           _: Option<AgentPermissionMode>,
                           _: Option<&[String]>|
         -> Result<Option<PathBuf>, String> { Ok(None) };
        let no_codex = |_: &str| -> Result<Option<String>, String> { Ok(None) };

        // agy -> codex (fresh launch with Bot Auto -> --yolo)
        let codex_cmd = build_wake_launch_command_with(
            tid,
            &[],
            Some(RunAgent::Codex),
            true,
            false,
            Some(AgentPermissionMode::Auto),
            Some("v3-worker".into()),
            None,
            no_settings,
            no_codex,
        )
        .unwrap()
        .unwrap();
        assert!(codex_cmd.contains("OFFDESK_RUN_ID="), "{codex_cmd}");
        assert!(codex_cmd.contains(" codex --yolo"), "{codex_cmd}");
        assert!(!codex_cmd.contains("agy"), "{codex_cmd}");

        // claude -> agy (fresh launch with Bot Auto -> --dangerously-skip-permissions)
        let agy_cmd = build_wake_launch_command_with(
            tid,
            &[],
            Some(RunAgent::Antigravity),
            true,
            true,
            Some(AgentPermissionMode::Auto),
            Some("v3-dispatcher".into()),
            None,
            no_settings,
            no_codex,
        )
        .unwrap()
        .unwrap();
        assert!(agy_cmd.contains("OFFDESK_RUN_ID="), "{agy_cmd}");
        assert!(
            agy_cmd.contains(" agy --dangerously-skip-permissions"),
            "{agy_cmd}"
        );
        assert!(!agy_cmd.contains("claude"), "{agy_cmd}");

        // codex -> claude (fresh launch with Bot Auto -> bypassPermissions + --settings)
        let claude_cmd = build_wake_launch_command_with(
            tid,
            &[],
            Some(RunAgent::Claude),
            true,
            false,
            Some(AgentPermissionMode::Auto),
            Some("v3-worker".into()),
            None,
            no_settings,
            no_codex,
        )
        .unwrap()
        .unwrap();
        assert!(claude_cmd.contains("OFFDESK_RUN_ID="), "{claude_cmd}");
        assert!(
            claude_cmd.contains(" claude --permission-mode bypassPermissions --settings "),
            "{claude_cmd}"
        );
        assert!(!claude_cmd.contains("codex"), "{claude_cmd}");
    }

    #[test]
    fn prompt_ready_gate_handles_fresh_codex_claude_and_agy_after_runtime_switch() {
        use offdesk_protocol::RunAgent;

        // Fresh Codex: bare shell echo of startup command must NOT pass prematurely.
        let mut codex_gate = PromptReadyGate::new();
        let shell_echo = PromptReadySample {
            detected_agent: Some(RunAgent::Codex),
            screen: Some("> env OFFDESK_RUN_ID=123 codex --yolo\n".into()),
            has_open_session: false,
            ..Default::default()
        };
        assert!(!codex_gate.poll(Some(RunAgent::Codex), &shell_echo));
        assert!(!codex_gate.poll(Some(RunAgent::Codex), &shell_echo));
        assert!(!codex_gate.poll(Some(RunAgent::Codex), &shell_echo));

        // Codex top startup banner alone ("OpenAI Codex (v0.180.0)") must NOT pass
        // before its interactive prompt or bottom status bar mounts.
        let codex_banner_only = PromptReadySample {
            detected_agent: Some(RunAgent::Codex),
            screen: Some(
                ">_ OpenAI Codex (v0.180.0)\n~/Offdesk/outputs/geo-research\npermissions: YOLO mode"
                    .into(),
            ),
            has_open_session: false,
            ..Default::default()
        };
        assert!(!codex_gate.poll(Some(RunAgent::Codex), &codex_banner_only));
        assert!(!codex_gate.poll(Some(RunAgent::Codex), &codex_banner_only));

        // Once Codex TUI renders its prompt/footer, passes after 2 polls (400ms).
        let codex_tui = PromptReadySample {
            detected_agent: Some(RunAgent::Codex),
            screen: Some("OpenAI Codex\n› \n? for shortcuts   100% context left".into()),
            has_open_session: false,
            ..Default::default()
        };
        assert!(!codex_gate.poll(Some(RunAgent::Codex), &codex_tui));
        assert!(codex_gate.poll(Some(RunAgent::Codex), &codex_tui));

        // Codex v0.180.0 footer ("Local  ^x b cycle" / "4 warnings · f2 to view") also passes in 2 polls.
        let mut codex_180_gate = PromptReadyGate::new();
        let codex_180_tui = PromptReadySample {
            detected_agent: Some(RunAgent::Codex),
            screen: Some(
                ">_ OpenAI Codex (v0.180.0)\nLocal  ^x b cycle\nGPT-6.3 Astra high\n4 warnings · f2 to view"
                    .into(),
            ),
            has_open_session: false,
            ..Default::default()
        };
        assert!(!codex_180_gate.poll(Some(RunAgent::Codex), &codex_180_tui));
        assert!(codex_180_gate.poll(Some(RunAgent::Codex), &codex_180_tui));

        // Unknown future Codex TUI still passes via 20-poll (4.0s) idle safety net.
        let mut fallback_gate = PromptReadyGate::new();
        let unknown_tui = PromptReadySample {
            detected_agent: Some(RunAgent::Codex),
            screen: Some("custom minimal banner".into()),
            has_open_session: false,
            ..Default::default()
        };
        for _ in 0..19 {
            assert!(!fallback_gate.poll(Some(RunAgent::Codex), &unknown_tui));
        }
        assert!(fallback_gate.poll(Some(RunAgent::Codex), &unknown_tui));

        // Resumed Antigravity (`agy --conversation <uuid>`): `has_open_session` is true
        // from cmdline immediately at process start and shell echoes `> agy --conversation ...`.
        // Must NOT fire prematurely before agy actually renders its ready TUI!
        let mut agy_resume_gate = PromptReadyGate::new();
        let agy_booting = PromptReadySample {
            detected_agent: Some(RunAgent::Antigravity),
            screen: Some(
                "> agy --conversation 7bd68d74-7e49-45be-88e9-f1190fca38e2 --dangerously-skip-permissions\n"
                    .into(),
            ),
            has_open_session: true,
            ..Default::default()
        };
        for _ in 0..5 {
            assert!(!agy_resume_gate.poll(Some(RunAgent::Antigravity), &agy_booting));
        }
        let agy_tui_ready = PromptReadySample {
            detected_agent: Some(RunAgent::Antigravity),
            screen: Some("Antigravity\n❯ \n? for shortcuts".into()),
            has_open_session: true,
            ..Default::default()
        };
        assert!(!agy_resume_gate.poll(Some(RunAgent::Antigravity), &agy_tui_ready));
        assert!(agy_resume_gate.poll(Some(RunAgent::Antigravity), &agy_tui_ready));

        // Fresh Claude: shell echo of `OFFDESK_RUN_ID=...` must NOT count as Claude prompt.
        let mut claude_gate = PromptReadyGate::new();
        let claude_echo = PromptReadySample {
            detected_agent: Some(RunAgent::Claude),
            screen: Some(
                "> env OFFDESK_RUN_ID=123 claude --permission-mode bypassPermissions".into(),
            ),
            ..Default::default()
        };
        for _ in 0..3 {
            assert!(!claude_gate.poll(Some(RunAgent::Claude), &claude_echo));
        }
        // SessionStart hook firing immediately unblocks fresh Claude.
        let claude_hooked = PromptReadySample {
            detected_agent: Some(RunAgent::Claude),
            saw_hook_idle: true,
            ..Default::default()
        };
        assert!(claude_gate.poll(Some(RunAgent::Claude), &claude_hooked));

        // Fresh Antigravity: zero-turn agy with `? for shortcuts` footer passes in 2 polls.
        let mut agy_gate = PromptReadyGate::new();
        let agy_fresh = PromptReadySample {
            detected_agent: Some(RunAgent::Antigravity),
            screen: Some("Antigravity\n? for shortcuts".into()),
            has_open_session: false,
            ..Default::default()
        };
        assert!(!agy_gate.poll(Some(RunAgent::Antigravity), &agy_fresh));
        assert!(agy_gate.poll(Some(RunAgent::Antigravity), &agy_fresh));
    }

    #[test]
    fn prompt_ready_gate_blocks_on_agy_workspace_trust_dialog() {
        use offdesk_protocol::{RunAgent, TerminalAttention};

        let trust_screen = concat!(
            "Accessing workspace: /tmp/fresh-workspace\n",
            "Do you trust the contents of this project?\n",
            "> Yes, I trust this folder\n",
            "  No, exit\n",
        );

        assert!(!screen_has_agy_ready_ui(trust_screen));

        // Even when `sample.attention` is None (e.g. command lagged) or set to FolderTrust,
        // the gate MUST stay closed indefinitely — never firing ready or the 20-poll fallback!
        let mut gate = PromptReadyGate::new();
        let sample_without_attention = PromptReadySample {
            detected_agent: Some(RunAgent::Antigravity),
            screen: Some(trust_screen.into()),
            attention: None,
            ..Default::default()
        };
        for _ in 0..30 {
            assert!(!gate.poll(Some(RunAgent::Antigravity), &sample_without_attention));
        }

        let sample_with_attention = PromptReadySample {
            detected_agent: Some(RunAgent::Antigravity),
            screen: Some(trust_screen.into()),
            attention: Some(TerminalAttention::FolderTrust),
            ..Default::default()
        };
        for _ in 0..5 {
            assert!(!gate.poll(Some(RunAgent::Antigravity), &sample_with_attention));
        }

        // Once the trust dialog is accepted and the real ready UI appears, gate opens in 2 polls.
        let ready_sample = PromptReadySample {
            detected_agent: Some(RunAgent::Antigravity),
            screen: Some("────────\n>\n────────\n? for shortcuts".into()),
            attention: None,
            ..Default::default()
        };
        assert!(!gate.poll(Some(RunAgent::Antigravity), &ready_sample));
        assert!(gate.poll(Some(RunAgent::Antigravity), &ready_sample));
    }

    fn test_pty_manager(ids: &[&str]) -> PtyManager {
        let mut sessions = HashMap::new();
        for id in ids {
            sessions.insert(
                (*id).to_string(),
                SessionInfo {
                    id: (*id).to_string(),
                    title: String::new(),
                    cwd: "/tmp".to_string(),
                    cols: 120,
                    rows: 40,
                },
            );
        }
        PtyManager {
            codex_titles: Default::default(),
            transcript_cache: Mutex::new(HashMap::new()),
            codex_title_cache: Mutex::new(CachedCodexTitles::default()),
            revive_cache: Mutex::new(HashMap::new()),
            sessions: Arc::new(Mutex::new(sessions)),
            hibernated_sessions: Arc::new(Mutex::new(HashMap::new())),
            resume_commands: Mutex::new(HashMap::new()),
            cpu_tick_samples: Mutex::new(HashMap::new()),
        }
    }

    fn write_claude_line(path: &std::path::Path, ts: &str, text: &str, append: bool) {
        use std::io::Write;
        let line = format!(
            "{{\"type\":\"user\",\"timestamp\":\"{ts}\",\"message\":{{\"role\":\"user\",\"content\":\"{text}\"}}}}\n"
        );
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(append)
            .truncate(!append)
            .open(path)
            .unwrap();
        file.write_all(line.as_bytes()).unwrap();
        file.sync_all().unwrap();
    }

    #[test]
    fn transcript_cache_hits_skip_proc_locate_and_jsonl_reparse() {
        use crate::agent_transcript::Format;
        use offdesk_protocol::RunAgent;
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::time::{Duration, Instant};

        let dir =
            std::env::temp_dir().join(format!("offdesk-pty-cache-hit-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("session.jsonl");
        write_claude_line(&file, "2026-05-01T10:00:00Z", "hello", false);
        let expected_ms = chrono::DateTime::parse_from_rfc3339("2026-05-01T10:00:00Z")
            .unwrap()
            .timestamp_millis();

        let pty = test_pty_manager(&["t1"]);
        let panes = HashMap::from([(
            "t1".to_string(),
            PaneInfo {
                pid: Some(4242),
                current_command: Some("claude".into()),
                ..Default::default()
            },
        )]);

        let snapshot_calls = AtomicUsize::new(0);
        let locate_calls = AtomicUsize::new(0);
        let parse_calls = AtomicUsize::new(0);

        let t0 = Instant::now();
        let (a1, m1, l1) = pty.terminal_agents_and_transcript_mtimes_with(
            &panes,
            t0,
            || {
                snapshot_calls.fetch_add(1, Ordering::SeqCst);
                Vec::new()
            },
            crate::agent_detect::agent_for_pane,
            |pid, _, _| {
                assert_eq!(pid, 4242);
                locate_calls.fetch_add(1, Ordering::SeqCst);
                Some((Format::Claude, file.clone()))
            },
            |fmt, path| {
                parse_calls.fetch_add(1, Ordering::SeqCst);
                crate::agent_transcript::last_message(fmt, path).unwrap_or_default()
            },
        );
        assert_eq!(a1.get("t1"), Some(&Some(RunAgent::Claude)));
        assert!(m1.contains_key("t1"));
        assert_eq!(l1.get("t1").map(|last| &last.at_ms), Some(&expected_ms));
        assert_eq!(snapshot_calls.load(Ordering::SeqCst), 1);
        assert_eq!(locate_calls.load(Ordering::SeqCst), 1);
        assert_eq!(parse_calls.load(Ordering::SeqCst), 1);

        // Repeat 5 times within the 30s TTL with an unchanged file: ZERO proc scans,
        // ZERO locate calls, and ZERO JSONL parses.
        for step in 1..=5 {
            let (a2, m2, l2) = pty.terminal_agents_and_transcript_mtimes_with(
                &panes,
                t0 + Duration::from_secs(step * 5),
                || {
                    snapshot_calls.fetch_add(1, Ordering::SeqCst);
                    Vec::new()
                },
                crate::agent_detect::agent_for_pane,
                |_, _, _| {
                    locate_calls.fetch_add(1, Ordering::SeqCst);
                    Some((Format::Claude, file.clone()))
                },
                |fmt, path| {
                    parse_calls.fetch_add(1, Ordering::SeqCst);
                    crate::agent_transcript::last_message(fmt, path).unwrap_or_default()
                },
            );
            assert_eq!(a2, a1);
            assert_eq!(m2, m1);
            assert_eq!(l2, l1);
        }
        assert_eq!(snapshot_calls.load(Ordering::SeqCst), 1);
        assert_eq!(locate_calls.load(Ordering::SeqCst), 1);
        assert_eq!(parse_calls.load(Ordering::SeqCst), 1);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn transcript_cache_append_reparses_without_re_resolving_path() {
        use crate::agent_transcript::Format;
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::time::{Duration, Instant};

        let dir =
            std::env::temp_dir().join(format!("offdesk-pty-cache-append-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("session.jsonl");
        write_claude_line(&file, "2026-05-01T10:00:00Z", "first", false);
        let first_ms = chrono::DateTime::parse_from_rfc3339("2026-05-01T10:00:00Z")
            .unwrap()
            .timestamp_millis();
        let second_ms = chrono::DateTime::parse_from_rfc3339("2026-05-01T10:05:00Z")
            .unwrap()
            .timestamp_millis();

        let pty = test_pty_manager(&["t1"]);
        let panes = HashMap::from([(
            "t1".to_string(),
            PaneInfo {
                pid: Some(5001),
                current_command: Some("claude".into()),
                ..Default::default()
            },
        )]);

        let snapshot_calls = AtomicUsize::new(0);
        let locate_calls = AtomicUsize::new(0);
        let parse_calls = AtomicUsize::new(0);
        let t0 = Instant::now();

        let (_, _, l1) = pty.terminal_agents_and_transcript_mtimes_with(
            &panes,
            t0,
            || {
                snapshot_calls.fetch_add(1, Ordering::SeqCst);
                Vec::new()
            },
            crate::agent_detect::agent_for_pane,
            |_, _, _| {
                locate_calls.fetch_add(1, Ordering::SeqCst);
                Some((Format::Claude, file.clone()))
            },
            |fmt, path| {
                parse_calls.fetch_add(1, Ordering::SeqCst);
                crate::agent_transcript::last_message(fmt, path).unwrap_or_default()
            },
        );
        assert_eq!(l1.get("t1").map(|last| &last.at_ms), Some(&first_ms));
        assert_eq!(snapshot_calls.load(Ordering::SeqCst), 1);
        assert_eq!(locate_calls.load(Ordering::SeqCst), 1);
        assert_eq!(parse_calls.load(Ordering::SeqCst), 1);

        // Append a new message -> file len changes -> fast path re-parses ONLY
        // its last message WITHOUT calling `snapshot_procs` or `locate`.
        write_claude_line(&file, "2026-05-01T10:05:00Z", "second message", true);
        let (_, _, l2) = pty.terminal_agents_and_transcript_mtimes_with(
            &panes,
            t0 + Duration::from_secs(5),
            || {
                snapshot_calls.fetch_add(1, Ordering::SeqCst);
                Vec::new()
            },
            crate::agent_detect::agent_for_pane,
            |_, _, _| {
                locate_calls.fetch_add(1, Ordering::SeqCst);
                Some((Format::Claude, file.clone()))
            },
            |fmt, path| {
                parse_calls.fetch_add(1, Ordering::SeqCst);
                crate::agent_transcript::last_message(fmt, path).unwrap_or_default()
            },
        );
        assert_eq!(l2.get("t1").map(|last| &last.at_ms), Some(&second_ms));
        assert_eq!(snapshot_calls.load(Ordering::SeqCst), 1);
        assert_eq!(locate_calls.load(Ordering::SeqCst), 1);
        assert_eq!(parse_calls.load(Ordering::SeqCst), 2);

        // Next poll with no further writes hits cache again (no 3rd parse).
        let (_, _, l3) = pty.terminal_agents_and_transcript_mtimes_with(
            &panes,
            t0 + Duration::from_secs(10),
            || {
                snapshot_calls.fetch_add(1, Ordering::SeqCst);
                Vec::new()
            },
            crate::agent_detect::agent_for_pane,
            |_, _, _| {
                locate_calls.fetch_add(1, Ordering::SeqCst);
                Some((Format::Claude, file.clone()))
            },
            |fmt, path| {
                parse_calls.fetch_add(1, Ordering::SeqCst);
                crate::agent_transcript::last_message(fmt, path).unwrap_or_default()
            },
        );
        assert_eq!(l3.get("t1").map(|last| &last.at_ms), Some(&second_ms));
        assert_eq!(parse_calls.load(Ordering::SeqCst), 2);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn transcript_cache_pid_change_and_file_deletion_force_re_resolution() {
        use crate::agent_transcript::Format;
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::time::{Duration, Instant};

        let dir = std::env::temp_dir().join(format!(
            "offdesk-pty-cache-invalidate-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let file1 = dir.join("s1.jsonl");
        let file2 = dir.join("s2.jsonl");
        write_claude_line(&file1, "2026-05-01T10:00:00Z", "session one", false);
        write_claude_line(&file2, "2026-05-01T11:00:00Z", "session two", false);
        let ms1 = chrono::DateTime::parse_from_rfc3339("2026-05-01T10:00:00Z")
            .unwrap()
            .timestamp_millis();
        let ms2 = chrono::DateTime::parse_from_rfc3339("2026-05-01T11:00:00Z")
            .unwrap()
            .timestamp_millis();

        let pty = test_pty_manager(&["t1"]);
        let snapshot_calls = AtomicUsize::new(0);
        let locate_calls = AtomicUsize::new(0);
        let t0 = Instant::now();

        // Initial resolve for pid 100 -> file1
        let panes_100 = HashMap::from([(
            "t1".to_string(),
            PaneInfo {
                pid: Some(100),
                current_command: Some("claude".into()),
                ..Default::default()
            },
        )]);
        let (_, _, l1) = pty.terminal_agents_and_transcript_mtimes_with(
            &panes_100,
            t0,
            || {
                snapshot_calls.fetch_add(1, Ordering::SeqCst);
                Vec::new()
            },
            crate::agent_detect::agent_for_pane,
            |pid, _, _| {
                locate_calls.fetch_add(1, Ordering::SeqCst);
                match pid {
                    100 => Some((Format::Claude, file1.clone())),
                    200 => Some((Format::Claude, file2.clone())),
                    _ => None,
                }
            },
            |fmt, path| crate::agent_transcript::last_message(fmt, path).unwrap_or_default(),
        );
        assert_eq!(l1.get("t1").map(|last| &last.at_ms), Some(&ms1));
        assert_eq!(snapshot_calls.load(Ordering::SeqCst), 1);
        assert_eq!(locate_calls.load(Ordering::SeqCst), 1);

        // Changing pane_pid (100 -> 200) forces re-resolution even within 30s TTL.
        let panes_200 = HashMap::from([(
            "t1".to_string(),
            PaneInfo {
                pid: Some(200),
                current_command: Some("claude".into()),
                ..Default::default()
            },
        )]);
        let (_, _, l2) = pty.terminal_agents_and_transcript_mtimes_with(
            &panes_200,
            t0 + Duration::from_secs(5),
            || {
                snapshot_calls.fetch_add(1, Ordering::SeqCst);
                Vec::new()
            },
            crate::agent_detect::agent_for_pane,
            |pid, _, _| {
                locate_calls.fetch_add(1, Ordering::SeqCst);
                match pid {
                    200 => Some((Format::Claude, file2.clone())),
                    _ => None,
                }
            },
            |fmt, path| crate::agent_transcript::last_message(fmt, path).unwrap_or_default(),
        );
        assert_eq!(l2.get("t1").map(|last| &last.at_ms), Some(&ms2));
        assert_eq!(snapshot_calls.load(Ordering::SeqCst), 2);
        assert_eq!(locate_calls.load(Ordering::SeqCst), 2);

        // Deleting file2 causes `stat()` to fail -> forces clean re-resolution.
        std::fs::remove_file(&file2).unwrap();
        let (_, m3, l3) = pty.terminal_agents_and_transcript_mtimes_with(
            &panes_200,
            t0 + Duration::from_secs(10),
            || {
                snapshot_calls.fetch_add(1, Ordering::SeqCst);
                Vec::new()
            },
            crate::agent_detect::agent_for_pane,
            |_, _, _| {
                locate_calls.fetch_add(1, Ordering::SeqCst);
                None
            },
            |fmt, path| crate::agent_transcript::last_message(fmt, path).unwrap_or_default(),
        );
        assert!(!m3.contains_key("t1"));
        assert!(!l3.contains_key("t1"));
        assert_eq!(snapshot_calls.load(Ordering::SeqCst), 3);
        assert_eq!(locate_calls.load(Ordering::SeqCst), 3);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn transcript_cache_ttl_only_resolves_stale_terminals_and_prunes_destroyed() {
        use crate::agent_transcript::Format;
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::time::{Duration, Instant};

        let dir =
            std::env::temp_dir().join(format!("offdesk-pty-cache-ttl-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file1 = dir.join("s1.jsonl");
        let file2 = dir.join("s2.jsonl");
        write_claude_line(&file1, "2026-05-01T10:00:00Z", "one", false);
        write_claude_line(&file2, "2026-05-01T10:01:00Z", "two", false);

        let pty = test_pty_manager(&["t1"]);
        let mut panes = HashMap::from([(
            "t1".to_string(),
            PaneInfo {
                pid: Some(101),
                current_command: Some("claude".into()),
                ..Default::default()
            },
        )]);

        let located_pids: Mutex<Vec<u32>> = Mutex::new(Vec::new());
        let parse_calls = AtomicUsize::new(0);
        let t0 = Instant::now();

        // Populate t1 at t0.
        pty.terminal_agents_and_transcript_mtimes_with(
            &panes,
            t0,
            Vec::new,
            crate::agent_detect::agent_for_pane,
            |pid, _, _| {
                located_pids.lock().unwrap().push(pid);
                Some((Format::Claude, file1.clone()))
            },
            |fmt, path| {
                parse_calls.fetch_add(1, Ordering::SeqCst);
                crate::agent_transcript::last_message(fmt, path).unwrap_or_default()
            },
        );
        assert_eq!(*located_pids.lock().unwrap(), vec![101]);
        assert_eq!(parse_calls.load(Ordering::SeqCst), 1);

        // Add t2 at t0 + 15s: only t2 should be located, NOT t1.
        pty.sessions.lock().unwrap().insert(
            "t2".into(),
            SessionInfo {
                id: "t2".into(),
                title: String::new(),
                cwd: "/tmp".into(),
                cols: 120,
                rows: 40,
            },
        );
        panes.insert(
            "t2".into(),
            PaneInfo {
                pid: Some(202),
                current_command: Some("claude".into()),
                ..Default::default()
            },
        );
        located_pids.lock().unwrap().clear();
        pty.terminal_agents_and_transcript_mtimes_with(
            &panes,
            t0 + Duration::from_secs(15),
            Vec::new,
            crate::agent_detect::agent_for_pane,
            |pid, _, _| {
                located_pids.lock().unwrap().push(pid);
                match pid {
                    101 => Some((Format::Claude, file1.clone())),
                    202 => Some((Format::Claude, file2.clone())),
                    _ => None,
                }
            },
            |fmt, path| {
                parse_calls.fetch_add(1, Ordering::SeqCst);
                crate::agent_transcript::last_message(fmt, path).unwrap_or_default()
            },
        );
        assert_eq!(*located_pids.lock().unwrap(), vec![202]);
        assert_eq!(parse_calls.load(Ordering::SeqCst), 2);

        // At t0 + 31s: t1's 30s TTL expired, t2 is still fresh (16s old).
        // ONLY t1 should be re-located, and because file1's `(len, mtime_ns)` is
        // unchanged, JSONL parse count MUST NOT increase!
        located_pids.lock().unwrap().clear();
        pty.terminal_agents_and_transcript_mtimes_with(
            &panes,
            t0 + Duration::from_secs(31),
            Vec::new,
            crate::agent_detect::agent_for_pane,
            |pid, _, _| {
                located_pids.lock().unwrap().push(pid);
                match pid {
                    101 => Some((Format::Claude, file1.clone())),
                    202 => Some((Format::Claude, file2.clone())),
                    _ => None,
                }
            },
            |fmt, path| {
                parse_calls.fetch_add(1, Ordering::SeqCst);
                crate::agent_transcript::last_message(fmt, path).unwrap_or_default()
            },
        );
        assert_eq!(*located_pids.lock().unwrap(), vec![101]);
        assert_eq!(parse_calls.load(Ordering::SeqCst), 2);

        // Removing t1 from live sessions prunes its cache entry on the next poll.
        pty.sessions.lock().unwrap().remove("t1");
        pty.terminal_agents_and_transcript_mtimes_with(
            &panes,
            t0 + Duration::from_secs(36),
            Vec::new,
            crate::agent_detect::agent_for_pane,
            |_, _, _| None,
            |_, _| None,
        );
        let cache = pty.transcript_cache.lock().unwrap();
        assert!(!cache.contains_key("t1"));
        assert!(cache.contains_key("t2"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_dead_session_is_dropped_and_says_how_to_resume_its_agent() {
        let pty = test_pty_manager(&["gone", "live"]);
        let resume = crate::revive::ResumeCommand {
            agent: crate::revive::AgentKind::Claude,
            argv: ["claude", "--resume", "s1"].map(String::from).into(),
        };
        pty.resume_commands.lock().unwrap().insert("gone".into(), resume.clone());

        assert_eq!(pty.take_dead_session("gone"), Some(resume));
        // A wake under the same id starts the terminal again
        assert!(!pty.has_live_session("gone"));
        assert!(pty.has_live_session("live"));
        assert_eq!(pty.take_dead_session("live"), None);
    }

    #[test]
    fn revive_and_codex_title_caches_skip_redundant_proc_scans_on_steady_polls() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::time::{Duration, Instant};

        let pty = test_pty_manager(&["c1"]);
        let panes = HashMap::from([(
            "c1".to_string(),
            PaneInfo {
                pid: Some(777),
                current_command: Some("codex".into()),
                activity_ms: Some(1000),
                ..Default::default()
            },
        )]);

        let title_calls = AtomicUsize::new(0);
        let revive_calls = AtomicUsize::new(0);
        let t0 = Instant::now();

        let titles1 = pty.resolve_codex_titles_with(&panes, t0, |_| {
            title_calls.fetch_add(1, Ordering::SeqCst);
            HashMap::from([("c1".to_string(), "Ship perf fix".to_string())])
        });
        assert_eq!(titles1.get("c1").map(String::as_str), Some("Ship perf fix"));
        assert_eq!(title_calls.load(Ordering::SeqCst), 1);

        // Repeated steady polls within TTL reuse cached titles with 0 resolve calls.
        let titles2 = pty.resolve_codex_titles_with(&panes, t0 + Duration::from_secs(10), |_| {
            title_calls.fetch_add(1, Ordering::SeqCst);
            HashMap::new()
        });
        assert_eq!(titles2, titles1);
        assert_eq!(title_calls.load(Ordering::SeqCst), 1);

        // Revive snapshot probe caches steady terminals too.
        pty.update_revive_snapshots_with(&panes, t0, |stale| {
            revive_calls.fetch_add(1, Ordering::SeqCst);
            assert_eq!(stale.len(), 1);
            HashMap::from([(
                "c1".to_string(),
                Some(crate::revive::ResumeCommand {
                    agent: crate::revive::AgentKind::Codex,
                    argv: vec!["codex".into(), "resume".into(), "thread-1".into()],
                }),
            )])
        });
        assert_eq!(revive_calls.load(Ordering::SeqCst), 1);

        // Steady poll 10s later skips `resolve_resume_commands` entirely.
        pty.update_revive_snapshots_with(&panes, t0 + Duration::from_secs(10), |_| {
            revive_calls.fetch_add(1, Ordering::SeqCst);
            HashMap::new()
        });
        assert_eq!(revive_calls.load(Ordering::SeqCst), 1);

        // Changing pane_pid immediately invalidates both caches.
        let panes_new_pid = HashMap::from([(
            "c1".to_string(),
            PaneInfo {
                pid: Some(888),
                current_command: Some("codex".into()),
                activity_ms: Some(2000),
                ..Default::default()
            },
        )]);
        pty.resolve_codex_titles_with(&panes_new_pid, t0 + Duration::from_secs(15), |_| {
            title_calls.fetch_add(1, Ordering::SeqCst);
            HashMap::from([("c1".to_string(), "New session".to_string())])
        });
        pty.update_revive_snapshots_with(&panes_new_pid, t0 + Duration::from_secs(15), |_| {
            revive_calls.fetch_add(1, Ordering::SeqCst);
            HashMap::new()
        });
        assert_eq!(title_calls.load(Ordering::SeqCst), 2);
        assert_eq!(revive_calls.load(Ordering::SeqCst), 2);
    }
}
