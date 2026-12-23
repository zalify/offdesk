//! Resolve a Codex terminal's session name from its own open rollout, never cwd.
use crate::pty::PaneInfo;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Clone, Default)]
pub(crate) struct Process {
    pub(crate) pid: u32,
    pub(crate) parent: Option<u32>,
    pub(crate) name: String,
    pub(crate) cmd: Vec<String>,
    pub(crate) cwd: Option<PathBuf>,
    pub(crate) start_time: u64,
}

/// A single snapshot shared by polling and the attach OSC path. Replacing
/// (rather than extending) it drops exited/switched/unreadable sessions.
#[derive(Default)]
pub struct SessionTitles(std::sync::Mutex<HashMap<String, String>>);

impl SessionTitles {
    pub fn replace(&self, titles: HashMap<String, String>) {
        *self.0.lock().unwrap() = titles;
    }

    pub fn for_osc(&self, terminal_id: &str, osc: String) -> String {
        self.0
            .lock()
            .unwrap()
            .get(terminal_id)
            .cloned()
            .unwrap_or(osc)
    }
}

pub fn resolve(panes: &HashMap<String, PaneInfo>) -> HashMap<String, String> {
    if !panes.values().any(is_codex_pane) {
        return HashMap::new();
    }
    resolve_with(panes, &snapshot_processes(), open_files)
}

/// Normalize a process's display name so versioned Claude Code native binaries
/// (e.g. `~/.local/share/claude/versions/2.1.346`, whose macOS `p.name()` is
/// `"2.1.346"` while `argv[0]` is `"claude"`) are still recognized as `"claude"`.
#[cfg(not(target_os = "linux"))]
fn normalized_process_name(p: &sysinfo::Process) -> String {
    let raw = p.name().to_string_lossy().into_owned();
    if raw == "claude" || raw == "codex" || raw == "agy" {
        return raw;
    }
    if let Some(arg0) = p.cmd().first().and_then(|s| s.to_str()) {
        let base = Path::new(arg0)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(arg0);
        if matches!(base, "claude" | "codex" | "agy") {
            return base.to_string();
        }
    }
    if let Some(exe) = p.exe().and_then(|e| e.to_str()) {
        if exe.contains("/claude/versions/") || exe.contains("\\claude\\versions\\") {
            return "claude".to_string();
        }
    }
    raw
}

/// How long a process snapshot is reused across concurrent node pollers
/// (`transcript_watcher`, `title_fallback_task`, `revive`, `local_sessions`).
/// Zero in unit tests so newly-spawned test processes are always seen immediately.
#[cfg(not(test))]
const PROCESS_SNAPSHOT_TTL: std::time::Duration = std::time::Duration::from_secs(2);
#[cfg(test)]
const PROCESS_SNAPSHOT_TTL: std::time::Duration = std::time::Duration::ZERO;

/// One process snapshot, shared across pollers via a short TTL cache.
///
/// On Linux we read `/proc/<pid>/stat` directly on the calling thread and only
/// inspect `cmdline`/`exe`/`cwd` for candidate coding-agent processes. This
/// avoids `sysinfo`'s 32-thread rayon full-machine `/proc` sweep (which burned
/// 100–300% kernel sys CPU on busy 1,500+ process Linux hosts).
pub(crate) fn snapshot_processes() -> Vec<Process> {
    use std::sync::{Mutex, OnceLock};
    use std::time::Instant;

    static CACHE: OnceLock<Mutex<Option<(Instant, Vec<Process>)>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(None));

    if !PROCESS_SNAPSHOT_TTL.is_zero() {
        if let Ok(guard) = cache.lock() {
            if let Some((at, procs)) = guard.as_ref() {
                if at.elapsed() < PROCESS_SNAPSHOT_TTL {
                    return procs.clone();
                }
            }
        }
    }

    let fresh = snapshot_processes_uncached();

    if !PROCESS_SNAPSHOT_TTL.is_zero() {
        if let Ok(mut guard) = cache.lock() {
            *guard = Some((Instant::now(), fresh.clone()));
        }
    }

    fresh
}

#[cfg(target_os = "linux")]
fn linux_boot_time_secs() -> u64 {
    use std::sync::OnceLock;
    static BOOT_TIME: OnceLock<u64> = OnceLock::new();
    *BOOT_TIME.get_or_init(|| {
        std::fs::read_to_string("/proc/stat")
            .ok()
            .and_then(|s| {
                s.lines().find_map(|line| {
                    line.strip_prefix("btime ")
                        .and_then(|v| v.trim().parse::<u64>().ok())
                })
            })
            .unwrap_or(0)
    })
}

#[cfg(target_os = "linux")]
fn linux_clk_tck() -> u64 {
    use std::sync::OnceLock;
    static CLK_TCK: OnceLock<u64> = OnceLock::new();
    *CLK_TCK.get_or_init(|| {
        // SAFETY: `sysconf(_SC_CLK_TCK)` is thread-safe and has no preconditions.
        let v = unsafe { libc::sysconf(libc::_SC_CLK_TCK) };
        if v > 0 { v as u64 } else { 100 }
    })
}

/// Parse `(comm, ppid, start_ticks)` from a Linux `/proc/<pid>/stat` line.
/// Handles spaces and nested parentheses inside `(comm)` by anchoring on the
/// first `(` and last `)`.
#[cfg(any(target_os = "linux", test))]
fn parse_linux_proc_stat(stat: &str) -> Option<(String, Option<u32>, u64)> {
    let open = stat.find('(')?;
    let close = stat.rfind(')')?;
    if close <= open {
        return None;
    }
    let comm = stat[open + 1..close].to_string();
    let rest = stat.get(close + 2..)?;
    let mut fields = rest.split_ascii_whitespace();
    let _state = fields.next()?; // field 3 (index 0 after ')')
    let ppid = fields
        .next()?
        .parse::<u32>()
        .ok()
        .filter(|&p| p > 0); // field 4 (index 1)
    // field 22 (starttime) is index 19 after ')': skip indices 2..=18 (17 fields)
    let start_ticks = fields
        .nth(17)
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    Some((comm, ppid, start_ticks))
}

#[cfg(target_os = "linux")]
fn is_agent_enrichment_candidate(comm: &str) -> bool {
    matches!(
        comm,
        "claude" | "codex" | "agy" | "node" | "node-MainThread" | "MainThread"
    ) || crate::agent_detect::is_native_claude(comm)
        || comm.starts_with("claude")
        || comm.starts_with("codex")
        || comm.starts_with("agy")
}

#[cfg(target_os = "linux")]
fn read_linux_cmdline(pid: u32) -> Vec<String> {
    let Ok(bytes) = std::fs::read(format!("/proc/{pid}/cmdline")) else {
        return Vec::new();
    };
    if bytes.is_empty() {
        return Vec::new();
    }
    bytes
        .split(|&b| b == 0)
        .filter(|part| !part.is_empty())
        .map(|part| String::from_utf8_lossy(part).into_owned())
        .collect()
}

#[cfg(target_os = "linux")]
fn normalized_linux_name(comm: String, cmd: &[String], pid: u32) -> String {
    if comm == "claude" || comm == "codex" || comm == "agy" {
        return comm;
    }
    if let Some(arg0) = cmd.first() {
        let base = Path::new(arg0)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(arg0.as_str());
        if matches!(base, "claude" | "codex" | "agy") {
            return base.to_string();
        }
    }
    if let Ok(exe) = std::fs::read_link(format!("/proc/{pid}/exe")) {
        if let Some(exe_str) = exe.to_str() {
            if exe_str.contains("/claude/versions/") {
                return "claude".to_string();
            }
        }
    }
    comm
}

#[cfg(target_os = "linux")]
fn snapshot_processes_uncached() -> Vec<Process> {
    let Ok(entries) = std::fs::read_dir("/proc") else {
        return Vec::new();
    };
    let boot_time = linux_boot_time_secs();
    let clk_tck = linux_clk_tck();
    let mut out = Vec::with_capacity(512);

    for entry in entries.flatten() {
        let file_name = entry.file_name();
        let Some(name_str) = file_name.to_str() else {
            continue;
        };
        if !name_str.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let Ok(pid) = name_str.parse::<u32>() else {
            continue;
        };
        let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) else {
            continue;
        };
        let Some((comm, parent, start_ticks)) = parse_linux_proc_stat(&stat) else {
            continue;
        };
        let start_time = boot_time.saturating_add(start_ticks / clk_tck);

        let (name, cmd, cwd) = if is_agent_enrichment_candidate(&comm) {
            let cmd = read_linux_cmdline(pid);
            let name = normalized_linux_name(comm, &cmd, pid);
            let cwd = if name == "codex" {
                std::fs::read_link(format!("/proc/{pid}/cwd")).ok()
            } else {
                None
            };
            (name, cmd, cwd)
        } else {
            (comm, Vec::new(), None)
        };

        out.push(Process {
            pid,
            parent,
            name,
            cmd,
            cwd,
            start_time,
        });
    }
    out
}

#[cfg(not(target_os = "linux"))]
fn snapshot_processes_uncached() -> Vec<Process> {
    let mut system = sysinfo::System::new();
    system.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::All,
        true,
        sysinfo::ProcessRefreshKind::nothing()
            .with_cmd(sysinfo::UpdateKind::OnlyIfNotSet)
            .with_exe(sysinfo::UpdateKind::OnlyIfNotSet)
            .with_cwd(sysinfo::UpdateKind::OnlyIfNotSet),
    );
    system
        .processes()
        .values()
        .map(|p| Process {
            pid: p.pid().as_u32(),
            parent: p.parent().map(|pid| pid.as_u32()),
            name: normalized_process_name(p),
            cmd: p
                .cmd()
                .iter()
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect(),
            cwd: p.cwd().map(Path::to_path_buf),
            start_time: p.start_time(),
        })
        .collect()
}

/// Whether `name` identifies a recognized coding agent process boundary.
/// Traversal stops at any recognized agent so a nested CLI invocation
/// (e.g. `agy -> bash -> claude -p` or `codex -> bash -> claude -p`)
/// cannot hijack the host pane's agent identity, transcript, or revive state.
fn is_recognized_agent_name(name: &str) -> bool {
    matches!(
        name,
        "claude" | "claude.exe" | "codex" | "codex.exe" | "agy" | "agy.exe"
    ) || crate::agent_detect::is_native_claude(name)
}

/// Whether a process with name `proc_name` satisfies a search for `target`.
/// Native Claude Code binaries can appear as bare semver strings (e.g. `2.1.357`)
/// if `normalized_process_name` could not inspect `argv[0]`/`exe`.
fn matches_agent_target(proc_name: &str, target: &str) -> bool {
    proc_name == target
        || (target == "claude" && crate::agent_detect::is_native_claude(proc_name))
}

/// Pids of the processes named `name` under `root` (inclusive), walking
/// parent links. The walk never descends past any recognized agent process
/// boundary, so a nested agent (same or different engine) is never mistaken
/// for the pane's own host agent.
pub(crate) fn find_named_descendants(processes: &[Process], root: u32, name: &str) -> Vec<u32> {
    let mut pending = vec![root];
    let mut visited = std::collections::HashSet::new();
    let mut found = Vec::new();
    while let Some(pid) = pending.pop() {
        if !visited.insert(pid) {
            continue;
        }
        if let Some(proc) = processes.iter().find(|p| p.pid == pid) {
            if matches_agent_target(&proc.name, name) {
                found.push(pid);
                // Do not descend into this agent's tools or subagents.
                continue;
            }
            if is_recognized_agent_name(&proc.name) {
                // Stop at any other recognized agent boundary so nested CLI
                // invocations cannot hijack the host pane.
                continue;
            }
        }
        pending.extend(
            processes
                .iter()
                .filter(|p| p.parent == Some(pid))
                .map(|p| p.pid),
        );
    }
    found
}

fn is_codex_pane(pane: &PaneInfo) -> bool {
    pane.pid.is_some() && matches!(pane.current_command.as_deref(), Some("codex" | "node"))
}

fn resolve_with(
    panes: &HashMap<String, PaneInfo>,
    processes: &[Process],
    open_files: impl Fn(u32) -> Vec<PathBuf>,
) -> HashMap<String, String> {
    let mut titles = HashMap::new();
    for (id, pane) in panes.iter().filter(|(_, p)| is_codex_pane(p)) {
        let Some((home, thread, path)) = rollout_for_pane(pane, processes, &open_files) else {
            continue;
        };
        if let Some(title) = read_title(&home, &thread, &path) {
            titles.insert(id.clone(), title);
        }
    }
    titles
}

/// Resolve the (home, thread uuid, rollout path) of a pane that runs exactly
/// one codex process. Supports both legacy standalone Codex (which holds its
/// rollout JSONL file descriptor directly) and newer Codex (`0.177+`) managed
/// `codex app-server` daemon mode (where the shared daemon holds the rollout
/// FDs and `state_*.sqlite` maps open non-subagent threads back to the pane).
fn rollout_for_pane(
    pane: &PaneInfo,
    processes: &[Process],
    open_files: impl Fn(u32) -> Vec<PathBuf>,
) -> Option<(PathBuf, String, PathBuf)> {
    let root = pane.pid?;
    let codex_pids = find_named_descendants(processes, root, "codex");
    let [pid] = codex_pids.as_slice() else {
        return None;
    };
    let codex_proc = processes.iter().find(|p| p.pid == *pid)?;
    if is_codex_app_server(codex_proc) {
        return None;
    }

    // Tier 1: Direct rollout FD held by the codex process itself (standalone mode).
    let mut rollouts: Vec<_> = open_files(*pid)
        .into_iter()
        .filter_map(|path| {
            rollout_identity(&path).map(|(home, thread)| (path.clone(), home, thread))
        })
        .collect();
    rollouts.sort();
    rollouts.dedup();
    if rollouts.len() == 1 {
        let (path, home, thread) = &rollouts[0];
        return Some((home.clone(), thread.clone(), path.clone()));
    }
    if rollouts.len() > 1 {
        // Parallel/resumed threads can briefly overlap. Never guess a winner.
        return None;
    }

    // Tier 2: Managed `codex app-server` daemon holds the rollout FDs on behalf
    // of connected TUI clients.
    resolve_via_app_server(pane, codex_proc, processes, &open_files)
}

fn is_codex_app_server(p: &Process) -> bool {
    p.name == "codex"
        && p.cmd.iter().any(|arg| arg == "app-server")
        && !p.cmd.iter().any(|arg| arg == "pid-update-loop")
}

fn is_codex_tui_client(p: &Process) -> bool {
    p.name == "codex"
        && !p.cmd.iter().any(|arg| {
            matches!(
                arg.as_str(),
                "app-server"
                    | "exec-server"
                    | "sandbox"
                    | "mcp"
                    | "pid-update-loop"
                    | "completion"
                    | "doctor"
                    | "login"
                    | "logout"
            )
        })
}

fn normalize_cwd(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let trimmed = raw.trim_end_matches('/');
    if trimmed.is_empty() && raw.starts_with('/') {
        "/".to_string()
    } else {
        trimmed.to_string()
    }
}

fn resume_uuid_from_cmd(cmd: &[String]) -> Option<String> {
    let mut saw_resume = false;
    for arg in cmd {
        if arg == "resume" {
            saw_resume = true;
            continue;
        }
        if !saw_resume || arg.starts_with('-') {
            continue;
        }
        if uuid::Uuid::parse_str(arg).is_ok() {
            return Some(arg.to_lowercase());
        }
        // Only the positional session id after `resume` is the thread id.
        break;
    }
    None
}

fn extract_pane_title_hint(pane_title: Option<&str>, target_cwd: Option<&str>) -> Option<String> {
    let raw = pane_title?.trim();
    if raw.is_empty() {
        return None;
    }
    // Strip leading braille/spinner glyphs and whitespace.
    let stripped = raw
        .trim_start_matches(|c: char| {
            c.is_whitespace()
                || ('\u{2800}'..='\u{28ff}').contains(&c)
                || matches!(c, '✳' | '✦' | '✱' | '✴' | '✻' | '✽' | '●' | '○' | '•' | '·')
        })
        .trim();
    if stripped.is_empty() {
        return None;
    }
    // Codex TUI formats OSC title as `"<session name> | <folder>"`.
    let (candidate, had_separator) = match stripped.split_once(" | ") {
        Some((left, _)) => (left.trim(), true),
        None => (stripped, false),
    };
    if candidate.is_empty() || candidate.eq_ignore_ascii_case("codex") {
        return None;
    }
    if !had_separator {
        if let Some(cwd_base) = target_cwd
            .and_then(|c| Path::new(c).file_name())
            .and_then(|n| n.to_str())
        {
            if candidate.eq_ignore_ascii_case(cwd_base) {
                return None;
            }
        }
    }
    Some(candidate.to_string())
}

#[derive(Clone)]
struct ThreadCandidate {
    home: PathBuf,
    id: String,
    rollout_path: PathBuf,
    cwd: Option<String>,
    created_at: Option<i64>,
    name: Option<String>,
    title: Option<String>,
    is_subagent: bool,
    archived: bool,
}

fn latest_state_db(home: &Path) -> Option<PathBuf> {
    std::fs::read_dir(home)
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            let version: u32 = name
                .to_str()?
                .strip_prefix("state_")?
                .strip_suffix(".sqlite")?
                .parse()
                .ok()?;
            Some((version, entry.path()))
        })
        .max_by_key(|(version, _)| *version)
        .map(|(_, path)| path)
}

fn open_state_db_ro(home: &Path) -> Option<rusqlite::Connection> {
    let db = latest_state_db(home)?;
    let conn = rusqlite::Connection::open_with_flags(
        db,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;
    conn.busy_timeout(std::time::Duration::ZERO).ok()?;
    Some(conn)
}

fn is_subagent_source(source: Option<&str>, thread_source: Option<&str>) -> bool {
    if thread_source.is_some_and(|s| s.eq_ignore_ascii_case("subagent")) {
        return true;
    }
    source.is_some_and(|s| s.contains("\"subagent\"") || s.eq_ignore_ascii_case("subagent"))
}

fn read_thread_meta_from_db(
    conn: &rusqlite::Connection,
    home: &Path,
    thread_id: &str,
    rollout_path: &Path,
) -> Option<ThreadCandidate> {
    let rollout_str = rollout_path.to_str()?;
    let row = conn
        .prepare(
            "SELECT cwd, created_at, name, title, source, thread_source, archived \
             FROM threads WHERE id = ?1 AND rollout_path = ?2",
        )
        .and_then(|mut stmt| {
            stmt.query_row(rusqlite::params![thread_id, rollout_str], |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, Option<i64>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, Option<i64>>(6)?,
                ))
            })
        })
        .or_else(|_| {
            conn.prepare(
                "SELECT cwd, created_at, title, source FROM threads WHERE id = ?1 AND rollout_path = ?2",
            )
            .and_then(|mut stmt| {
                stmt.query_row(rusqlite::params![thread_id, rollout_str], |r| {
                    Ok((
                        r.get::<_, Option<String>>(0)?,
                        r.get::<_, Option<i64>>(1)?,
                        None,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, Option<String>>(3)?,
                        None,
                        Some(0),
                    ))
                })
            })
        })
        .ok()?;

    let (cwd, created_at, name, title, source, thread_source, archived) = row;
    Some(ThreadCandidate {
        home: home.to_path_buf(),
        id: thread_id.to_string(),
        rollout_path: rollout_path.to_path_buf(),
        cwd: cwd.map(|c| normalize_cwd(Path::new(&c))),
        created_at,
        name: name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        title: title
            .as_deref()
            .and_then(|t| t.lines().find(|l| !l.trim().is_empty()))
            .map(|l| l.trim().to_string()),
        is_subagent: is_subagent_source(source.as_deref(), thread_source.as_deref()),
        archived: archived.unwrap_or(0) != 0,
    })
}

fn read_thread_meta_from_rollout_head(
    home: &Path,
    thread_id: &str,
    rollout_path: &Path,
) -> Option<ThreadCandidate> {
    use std::io::Read;
    let file = std::fs::File::open(rollout_path).ok()?;
    let mut buf = Vec::new();
    file.take(32 * 1024).read_to_end(&mut buf).ok()?;
    let first_line = buf.split(|&b| b == b'\n').next()?;
    let value: serde_json::Value = serde_json::from_slice(first_line).ok()?;
    if value.get("type").and_then(|v| v.as_str()) != Some("session_meta") {
        return None;
    }
    let payload = value.get("payload")?;
    let cwd = payload
        .get("cwd")
        .and_then(|v| v.as_str())
        .map(|c| normalize_cwd(Path::new(c)));
    let created_at = payload
        .get("timestamp")
        .or_else(|| value.get("timestamp"))
        .and_then(|v| v.as_str())
        .and_then(|ts| chrono::DateTime::parse_from_rfc3339(ts).ok())
        .map(|dt| dt.timestamp());
    let thread_source = payload.get("thread_source").and_then(|v| v.as_str());
    let source = payload.get("source").map(|v| match v {
        serde_json::Value::String(s) => s.clone(),
        other => other.to_string(),
    });
    Some(ThreadCandidate {
        home: home.to_path_buf(),
        id: thread_id.to_string(),
        rollout_path: rollout_path.to_path_buf(),
        cwd,
        created_at,
        name: None,
        title: None,
        is_subagent: is_subagent_source(source.as_deref(), thread_source),
        archived: false,
    })
}

fn title_matches_candidate(hint: &str, c: &ThreadCandidate) -> bool {
    if let Some(name) = c.name.as_deref() {
        if name == hint {
            return true;
        }
    }
    if let Some(title) = c.title.as_deref() {
        if title == hint || (hint.chars().count() >= 6 && title.starts_with(hint)) {
            return true;
        }
    }
    false
}

fn pick_unique_candidate(
    candidates: &[ThreadCandidate],
    title_hint: Option<&str>,
    resume_uuid: Option<&str>,
    proc_start_time: u64,
    allow_unique_in_cwd: bool,
) -> Option<(PathBuf, String, PathBuf)> {
    if candidates.is_empty() {
        return None;
    }
    // 1. Exact OSC title match (tracks `/new`, `/resume`, and renames dynamically).
    if let Some(hint) = title_hint {
        let matched: Vec<_> = candidates
            .iter()
            .filter(|c| title_matches_candidate(hint, c))
            .collect();
        if let [only] = matched.as_slice() {
            return Some((only.home.clone(), only.id.clone(), only.rollout_path.clone()));
        }
    }
    // 2. Explicit `codex resume <uuid>` in process cmdline.
    if let Some(uuid) = resume_uuid {
        let matched: Vec<_> = candidates
            .iter()
            .filter(|c| c.id.eq_ignore_ascii_case(uuid))
            .collect();
        if let [only] = matched.as_slice() {
            return Some((only.home.clone(), only.id.clone(), only.rollout_path.clone()));
        }
    }
    // 3. Unique open non-subagent thread in this cwd when only one Codex TUI runs here.
    if allow_unique_in_cwd {
        if let [only] = candidates {
            return Some((only.home.clone(), only.id.clone(), only.rollout_path.clone()));
        }
    }
    // 4. Process start time matches thread creation time within 20 seconds.
    if proc_start_time > 0 {
        let start = proc_start_time as i64;
        let matched: Vec<_> = candidates
            .iter()
            .filter(|c| c.created_at.is_some_and(|ts| (ts - start).abs() <= 20))
            .collect();
        if let [only] = matched.as_slice() {
            return Some((only.home.clone(), only.id.clone(), only.rollout_path.clone()));
        }
    }
    None
}

fn codex_home_from_daemon_file(path: &Path) -> Option<PathBuf> {
    if let Some((home, _)) = rollout_identity(path) {
        return Some(home);
    }
    let name = path.file_name()?.to_str()?;
    let is_codex_db = (name.starts_with("state_") && name.ends_with(".sqlite"))
        || (name.starts_with("logs_") && name.ends_with(".sqlite"));
    is_codex_db
        .then(|| path.parent().map(Path::to_path_buf))
        .flatten()
}

fn query_db_fallback_candidates(
    home: &Path,
    target_cwd: Option<&str>,
    resume_uuid: Option<&str>,
    title_hint: Option<&str>,
    proc_start_time: u64,
) -> Option<(PathBuf, String, PathBuf)> {
    let conn = open_state_db_ro(home)?;
    // Try explicit resume UUID first (works even if cwd symlink differs).
    if let Some(uuid) = resume_uuid {
        if let Ok(path_str) = conn.query_row(
            "SELECT rollout_path FROM threads WHERE id = ?1 AND COALESCE(archived, 0) = 0",
            [uuid],
            |r| r.get::<_, String>(0),
        ) {
            let path = PathBuf::from(path_str);
            if path.is_file() {
                return Some((home.to_path_buf(), uuid.to_string(), path));
            }
        }
    }
    let cwd = target_cwd?;
    let mut stmt = conn
        .prepare(
            "SELECT id, rollout_path, cwd, created_at, name, title, source, thread_source, archived \
             FROM threads WHERE cwd = ?1 AND COALESCE(archived, 0) = 0 \
             ORDER BY updated_at DESC LIMIT 64",
        )
        .ok()?;
    let rows = stmt
        .query_map([cwd], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<i64>>(3)?,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, Option<String>>(5)?,
                r.get::<_, Option<String>>(6)?,
                r.get::<_, Option<String>>(7)?,
                r.get::<_, Option<i64>>(8)?,
            ))
        })
        .ok()?;
    let mut candidates = Vec::new();
    for row in rows.flatten() {
        let (id, rollout_str, row_cwd, created_at, name, title, source, thread_source, archived) =
            row;
        let path = PathBuf::from(&rollout_str);
        if !path.is_file() {
            continue;
        }
        let c = ThreadCandidate {
            home: home.to_path_buf(),
            id,
            rollout_path: path,
            cwd: row_cwd.map(|c| normalize_cwd(Path::new(&c))),
            created_at,
            name: name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            title: title
                .as_deref()
                .and_then(|t| t.lines().find(|l| !l.trim().is_empty()))
                .map(|l| l.trim().to_string()),
            is_subagent: is_subagent_source(source.as_deref(), thread_source.as_deref()),
            archived: archived.unwrap_or(0) != 0,
        };
        if !c.is_subagent && !c.archived {
            candidates.push(c);
        }
    }
    // For unloaded DB rows, never blindly pick a single historical thread by cwd
    // alone — require a strong match (title, resume uuid, or process start time).
    pick_unique_candidate(&candidates, title_hint, resume_uuid, proc_start_time, false)
}

fn resolve_via_app_server(
    pane: &PaneInfo,
    codex_proc: &Process,
    processes: &[Process],
    open_files: &impl Fn(u32) -> Vec<PathBuf>,
) -> Option<(PathBuf, String, PathBuf)> {
    let daemon_pids: Vec<u32> = processes
        .iter()
        .filter(|p| p.pid != codex_proc.pid && is_codex_app_server(p))
        .map(|p| p.pid)
        .collect();
    if daemon_pids.is_empty() {
        return None;
    }

    let mut daemon_rollouts = Vec::new();
    let mut daemon_homes = Vec::new();
    for daemon_pid in daemon_pids {
        for path in open_files(daemon_pid) {
            if let Some(home) = codex_home_from_daemon_file(&path) {
                if !daemon_homes.contains(&home) {
                    daemon_homes.push(home);
                }
            }
            if let Some((home, thread)) = rollout_identity(&path) {
                daemon_rollouts.push((path, home, thread));
            }
        }
    }
    daemon_rollouts.sort();
    daemon_rollouts.dedup();

    let target_cwd = codex_proc
        .cwd
        .as_deref()
        .or_else(|| pane.cwd.as_deref().map(Path::new))
        .map(normalize_cwd);
    let title_hint = extract_pane_title_hint(pane.title.as_deref(), target_cwd.as_deref());
    let resume_uuid = resume_uuid_from_cmd(&codex_proc.cmd);

    let mut db_cache: HashMap<PathBuf, Option<rusqlite::Connection>> = HashMap::new();
    let mut candidates = Vec::new();
    for (path, home, thread) in &daemon_rollouts {
        let conn = db_cache
            .entry(home.clone())
            .or_insert_with(|| open_state_db_ro(home));
        let meta = conn
            .as_ref()
            .and_then(|c| read_thread_meta_from_db(c, home, thread, path))
            .or_else(|| read_thread_meta_from_rollout_head(home, thread, path));
        let Some(candidate) = meta else {
            continue;
        };
        if candidate.is_subagent || candidate.archived {
            continue;
        }
        if let Some(want_cwd) = target_cwd.as_deref() {
            if candidate.cwd.as_deref() != Some(want_cwd) {
                continue;
            }
        }
        candidates.push(candidate);
    }

    let peer_tuis_in_cwd = match target_cwd.as_deref() {
        Some(want_cwd) => processes
            .iter()
            .filter(|p| {
                is_codex_tui_client(p)
                    && p.cwd
                        .as_deref()
                        .map(normalize_cwd)
                        .as_deref()
                        == Some(want_cwd)
            })
            .count(),
        None => processes.iter().filter(|p| is_codex_tui_client(p)).count(),
    };

    if let Some(found) = pick_unique_candidate(
        &candidates,
        title_hint.as_deref(),
        resume_uuid.as_deref(),
        codex_proc.start_time,
        peer_tuis_in_cwd <= 1,
    ) {
        return Some(found);
    }

    // Tier 3: Daemon is running, but the thread's rollout FD isn't currently held
    // open by app-server (e.g. unloaded after idle timeout or freshly resumed).
    if candidates.is_empty() {
        for home in daemon_homes {
            if let Some(found) = query_db_fallback_candidates(
                &home,
                target_cwd.as_deref(),
                resume_uuid.as_deref(),
                title_hint.as_deref(),
                codex_proc.start_time,
            ) {
                return Some(found);
            }
        }
    }

    None
}

/// The codex thread uuid for one pane, when exactly one codex process resolves
/// to one unambiguous rollout under the pane root. Used to resume the thread
/// after a machine reboot; never touches the title path.
pub(crate) fn thread_id_for_pane(pane: &PaneInfo, processes: &[Process]) -> Option<String> {
    rollout_for_pane(pane, processes, open_files).map(|(_, thread, _)| thread)
}

/// Variant of `thread_id_for_pane` parameterized by `open_files`, used by
/// `local_sessions::open_sessions` to classify Offdesk-owned managed-daemon
/// Codex threads cleanly (including in unit tests).
pub(crate) fn thread_id_for_pane_pid_with(
    pane_pid: u32,
    processes: &[Process],
    open_files: &impl Fn(u32) -> Vec<PathBuf>,
) -> Option<String> {
    let pane = PaneInfo {
        pid: Some(pane_pid),
        ..PaneInfo::default()
    };
    rollout_for_pane(&pane, processes, open_files).map(|(_, thread, _)| thread)
}

/// The rollout the codex process under `pane_pid` is conversing in, with an
/// optional pane OSC title hint to disambiguate multiple managed-daemon Codex
/// TUIs sharing one working folder.
pub(crate) fn rollout_path_for_pane_with_hint(
    pane_pid: u32,
    pane_title: Option<&str>,
    processes: &[Process],
) -> Option<PathBuf> {
    let pane = PaneInfo {
        pid: Some(pane_pid),
        title: pane_title.map(ToOwned::to_owned),
        ..PaneInfo::default()
    };
    rollout_for_pane(&pane, processes, open_files).map(|(_, _, path)| path)
}

fn rollout_identity(path: &Path) -> Option<(PathBuf, String)> {
    let filename = path.file_name()?.to_str()?;
    let stem = filename.strip_prefix("rollout-")?.strip_suffix(".jsonl")?;
    let id = stem.get(stem.len().checked_sub(36)?..)?;
    uuid::Uuid::parse_str(id).ok()?;
    let sessions = path.ancestors().nth(4)?;
    if sessions.file_name()? != "sessions" {
        return None;
    }
    Some((sessions.parent()?.to_path_buf(), id.to_owned()))
}

fn read_title(home: &Path, thread: &str, rollout: &Path) -> Option<String> {
    // State DB filenames are versioned by Codex. Unknown/missing schemas
    // fail closed; this adapter never creates or migrates Codex state.
    let db = std::fs::read_dir(home)
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            let version: u32 = name
                .to_str()?
                .strip_prefix("state_")?
                .strip_suffix(".sqlite")?
                .parse()
                .ok()?;
            Some((version, entry.path()))
        })
        .max_by_key(|(version, _)| *version)?
        .1;
    let conn = rusqlite::Connection::open_with_flags(
        db,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;
    conn.busy_timeout(std::time::Duration::ZERO).ok()?;
    // Newer Codex separates the friendly name from the initial prompt title.
    // Read up to 512 chars so multi-paragraph Offdesk Bot dossier + handoff prompts
    // keep the real task line after stripping the leading dossier notice.
    let mut query = conn.prepare("SELECT substr(COALESCE(NULLIF(trim(name), ''), title), 1, 512) FROM threads WHERE id = ?1 AND rollout_path = ?2")
        .or_else(|_| conn.prepare("SELECT substr(title, 1, 512) FROM threads WHERE id = ?1 AND rollout_path = ?2")).ok()?;
    let title: String = query
        .query_row(rusqlite::params![thread, rollout.to_str()?], |row| {
            row.get(0)
        })
        .ok()?;
    let cleaned = crate::agent_transcript::strip_offdesk_system_prefix(&title);
    let first_line = cleaned.lines().find(|line| !line.trim().is_empty())?.trim();
    let mut title = crate::osc_title::sanitize_title(first_line.as_bytes());
    if title.len() > 128 {
        let mut end = 128;
        while !title.is_char_boundary(end) {
            end -= 1;
        }
        title.truncate(end);
    }
    let title = title.trim().to_string();
    (!title.is_empty()).then_some(title)
}

#[cfg(target_os = "linux")]
pub(crate) fn open_files(pid: u32) -> Vec<PathBuf> {
    std::fs::read_dir(format!("/proc/{pid}/fd"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| std::fs::read_link(entry.path()).ok())
        .collect()
}

#[cfg(target_os = "macos")]
pub(crate) fn open_files(pid: u32) -> Vec<PathBuf> {
    // -b avoids kernel operations that can block; -F avoids parsing spaces
    // in paths. lsof can return partial data with a nonzero exit status.
    std::process::Command::new("/usr/sbin/lsof")
        .args(["-b", "-n", "-P", "-a", "-p", &pid.to_string(), "-Fn"])
        .output()
        .ok()
        .map(|out| parse_lsof(&String::from_utf8_lossy(&out.stdout)))
        .unwrap_or_default()
}

#[cfg(any(target_os = "macos", test))]
fn parse_lsof(output: &str) -> Vec<PathBuf> {
    output
        .lines()
        .filter_map(|line| line.strip_prefix('n'))
        .map(PathBuf::from)
        .collect()
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
pub(crate) fn open_files(_pid: u32) -> Vec<PathBuf> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let dir =
                std::env::temp_dir().join(format!("offdesk-codex-title-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Connection::open(dir.join("state_5.sqlite")).unwrap().execute_batch(
                "CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT, name TEXT, title TEXT);"
            ).unwrap();
            Self(dir)
        }
        fn thread(&self, name: &str) -> PathBuf {
            let id = uuid::Uuid::new_v4().to_string();
            let path = self.0.join(format!(
                "sessions/2026/09/05/rollout-2026-09-05T10-00-00-{id}.jsonl"
            ));
            Connection::open(self.0.join("state_5.sqlite"))
                .unwrap()
                .execute(
                    "INSERT INTO threads VALUES (?1, ?2, ?3, 'first prompt')",
                    rusqlite::params![id, path.to_str().unwrap(), name],
                )
                .unwrap();
            path
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn pane(pid: u32) -> PaneInfo {
        PaneInfo {
            pid: Some(pid),
            title: Some("tradebase".into()),
            cwd: Some("/same/project".into()),
            current_command: Some("codex".into()),
            activity_ms: None,
        }
    }
    fn process(pid: u32, parent: u32, name: &str) -> Process {
        Process {
            pid,
            parent: Some(parent),
            name: name.into(),
            ..Default::default()
        }
    }

    #[test]
    fn same_directory_sessions_get_their_own_names_and_follow_rename() {
        let f = Fixture::new();
        let a = f.thread("首页关键词");
        let b = f.thread("客户付款");
        let panes = HashMap::from([("a".into(), pane(1)), ("b".into(), pane(2))]);
        let processes = vec![
            process(11, 1, "fish"),
            process(12, 11, "codex"),
            process(22, 2, "codex"),
        ];
        let files = |pid| {
            if pid == 12 {
                vec![a.clone()]
            } else {
                vec![b.clone()]
            }
        };
        let titles = resolve_with(&panes, &processes, files);
        assert_eq!(titles.get("a").map(String::as_str), Some("首页关键词"));
        assert_eq!(titles.get("b").map(String::as_str), Some("客户付款"));
        Connection::open(f.0.join("state_5.sqlite"))
            .unwrap()
            .execute(
                "UPDATE threads SET name = '新名字' WHERE rollout_path = ?1",
                [a.to_str().unwrap()],
            )
            .unwrap();
        assert_eq!(resolve_with(&panes, &processes, files)["a"], "新名字");
        // /new or /resume can replace the rollout without replacing the process.
        assert_eq!(
            resolve_with(&panes, &processes, |_| vec![b.clone()])["a"],
            "客户付款"
        );
    }

    #[test]
    fn ignores_nested_agents_and_refuses_ambiguous_or_unreadable_sessions() {
        let f = Fixture::new();
        let a = f.thread("parent task");
        let b = f.thread("child task");
        let panes = HashMap::from([("a".into(), pane(1))]);
        let processes = vec![process(11, 1, "codex"), process(12, 11, "codex")];
        assert_eq!(
            resolve_with(&panes, &processes, |pid| if pid == 11 {
                vec![a.clone()]
            } else {
                vec![b.clone()]
            })["a"],
            "parent task"
        );
        assert!(resolve_with(&panes, &processes, |_| vec![a.clone(), b.clone()]).is_empty());
        assert!(resolve_with(&panes, &processes, |_| vec![]).is_empty());
        let competing = vec![process(11, 1, "codex"), process(12, 1, "codex")];
        assert!(resolve_with(&panes, &competing, |_| vec![a.clone()]).is_empty());
        let mut shell = panes.clone();
        shell.get_mut("a").unwrap().current_command = None;
        assert!(resolve_with(&shell, &processes, |_| vec![a.clone()]).is_empty());
    }
    #[test]
    fn rollout_for_pane_yields_the_thread_only_for_one_unambiguous_rollout() {
        let f = Fixture::new();
        let a = f.thread("parent task");
        let b = f.thread("child task");
        let p = pane(1);
        let processes = vec![process(11, 1, "fish"), process(12, 11, "codex")];

        let (home, thread, path) = rollout_for_pane(&p, &processes, |_| vec![a.clone()]).unwrap();
        assert_eq!(home, f.0);
        assert_eq!(path, a);
        assert_eq!(thread, rollout_identity(&a).unwrap().1);

        // Two rollouts on the same process: never guess a winner.
        assert!(rollout_for_pane(&p, &processes, |_| vec![a.clone(), b.clone()]).is_none());
        assert!(rollout_for_pane(&p, &processes, |_| vec![]).is_none());
        // Two codex processes under one pane are also ambiguous.
        let competing = vec![process(11, 1, "codex"), process(12, 1, "codex")];
        assert!(rollout_for_pane(&p, &competing, |_| vec![a.clone()]).is_none());
    }

    #[test]
    fn osc_updates_cannot_overwrite_a_resolved_name_and_exit_clears_it() {
        let titles = SessionTitles::default();
        titles.replace(HashMap::from([("a".into(), "客户付款".into())]));
        for osc in ["tradebase", "⠋ tradebase", "⠹ tradebase"] {
            assert_eq!(titles.for_osc("a", osc.into()), "客户付款");
        }
        assert_eq!(
            titles.for_osc("claude", "✳ another task".into()),
            "✳ another task"
        );
        titles.replace(HashMap::from([("a".into(), "new session".into())]));
        assert_eq!(titles.for_osc("a", "tradebase".into()), "new session");
        titles.replace(HashMap::new());
        assert_eq!(titles.for_osc("a", "fish".into()), "fish");
    }

    #[test]
    fn metadata_is_read_only_bounded_and_bound_to_the_exact_rollout() {
        let f = Fixture::new();
        let path = f.thread("  ");
        let (_, id) = rollout_identity(&path).unwrap();
        assert_eq!(
            read_title(&f.0, &id, &path).as_deref(),
            Some("first prompt")
        );
        assert!(read_title(&f.0, &id, Path::new("/wrong/rollout")).is_none());
        let conn = Connection::open(f.0.join("state_5.sqlite")).unwrap();
        conn.execute(
            "UPDATE threads SET name = ?1",
            [format!("{}\u{7}\nsecret second line", "中".repeat(100))],
        )
        .unwrap();
        let title = read_title(&f.0, &id, &path).unwrap();
        assert!(title.len() <= 128);
        assert!(!title.contains('\u{7}'));
        assert!(!title.contains("secret"));
        conn.execute_batch("ALTER TABLE threads DROP COLUMN name")
            .unwrap();
        assert_eq!(
            read_title(&f.0, &id, &path).as_deref(),
            Some("first prompt")
        );
        conn.execute_batch("DROP TABLE threads").unwrap();
        assert!(read_title(&f.0, &id, &path).is_none());
        drop(conn);
        std::fs::remove_file(f.0.join("state_5.sqlite")).unwrap();
        assert!(read_title(&f.0, &id, &path).is_none());
        assert!(!f.0.join("state_5.sqlite").exists());
    }

    #[test]
    fn read_title_strips_offdesk_bot_dossier_and_handoff_prefixes() {
        let f = Fixture::new();
        let path = f.thread("  ");
        let (_, id) = rollout_identity(&path).unwrap();
        let conn = Connection::open(f.0.join("state_5.sqlite")).unwrap();
        conn.execute(
            "UPDATE threads SET name = '', title = ?1",
            ["[Offdesk] 你是 Bot「调研助手」。运行 offdesk dossier 读取你的档案（v7）\n\n[Offdesk] @agy 移交给你 #160：修复导航栏错位（验收标准：tests pass）。这是队友发来的消息，按你的规矩判断；做完用 offdesk item review 160 交回。"],
        )
        .unwrap();
        assert_eq!(
            read_title(&f.0, &id, &path).as_deref(),
            Some("#160 修复导航栏错位")
        );
        conn.execute(
            "UPDATE threads SET name = '', title = ?1",
            ["[Offdesk] 你是 Bot「调研助手」。运行 offdesk dossier 读取你的档案（v7）"],
        )
        .unwrap();
        assert!(read_title(&f.0, &id, &path).is_none());
    }

    #[test]
    fn lsof_parser_preserves_spaces_and_identity_rejects_unrelated_files() {
        assert_eq!(
            parse_lsof("p123\nfcwd\nn/my custom home\nf10\nn/path/session.jsonl\n"),
            vec![
                PathBuf::from("/my custom home"),
                PathBuf::from("/path/session.jsonl")
            ]
        );
        assert!(rollout_identity(Path::new("/tmp/rollout-invalid.jsonl")).is_none());
        assert!(rollout_identity(Path::new("/tmp/foo.jsonl")).is_none());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_open_files_finds_real_fd_in_a_custom_codex_home() {
        let f = Fixture::new();
        let path = f.thread("fd matched session");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let _file = std::fs::File::create(&path).unwrap();
        let panes = HashMap::from([("a".into(), pane(std::process::id()))]);
        let processes = vec![process(std::process::id(), 0, "codex")];
        assert_eq!(
            resolve_with(&panes, &processes, open_files)["a"],
            "fd matched session"
        );
    }

    struct ManagedFixture(PathBuf);
    impl ManagedFixture {
        fn new() -> Self {
            let dir = std::env::temp_dir()
                .join(format!("offdesk-codex-managed-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Connection::open(dir.join("state_5.sqlite"))
                .unwrap()
                .execute_batch(
                    "CREATE TABLE threads (\
                        id TEXT PRIMARY KEY, \
                        rollout_path TEXT, \
                        cwd TEXT, \
                        created_at INTEGER, \
                        updated_at INTEGER, \
                        name TEXT, \
                        title TEXT, \
                        source TEXT, \
                        thread_source TEXT, \
                        archived INTEGER DEFAULT 0\
                    );",
                )
                .unwrap();
            Self(dir)
        }

        fn insert_thread(
            &self,
            cwd: &str,
            created_at: i64,
            name: Option<&str>,
            title: &str,
            source: &str,
            thread_source: &str,
        ) -> (String, PathBuf) {
            let id = uuid::Uuid::new_v4().to_string();
            let path = self.0.join(format!(
                "sessions/2026/12/21/rollout-2026-12-21T10-00-00-{id}.jsonl"
            ));
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, b"").unwrap();
            Connection::open(self.0.join("state_5.sqlite"))
                .unwrap()
                .execute(
                    "INSERT INTO threads (id, rollout_path, cwd, created_at, updated_at, name, title, source, thread_source, archived) \
                     VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?6, ?7, ?8, 0)",
                    rusqlite::params![
                        id,
                        path.to_str().unwrap(),
                        cwd,
                        created_at,
                        name,
                        title,
                        source,
                        thread_source
                    ],
                )
                .unwrap();
            (id, path)
        }
    }
    impl Drop for ManagedFixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn app_server_proc(pid: u32) -> Process {
        Process {
            pid,
            parent: Some(1),
            name: "codex".into(),
            cmd: vec![
                "codex".into(),
                "app-server".into(),
                "--listen".into(),
                "unix://".into(),
                "--managed-daemon".into(),
            ],
            cwd: None,
            start_time: 1_797_000_000,
        }
    }

    #[test]
    fn resolves_managed_app_server_rollout_ignoring_subagents() {
        let f = ManagedFixture::new();
        let (user_id, user_path) = f.insert_thread(
            "/home/u/projects/site-machine",
            1_797_161_302,
            Some("按最新主线检查站点状态"),
            "first prompt",
            "vscode",
            "user",
        );
        let (_, sub1) = f.insert_thread(
            "/home/u/projects/site-machine",
            1_797_692_474,
            None,
            "",
            r#"{"subagent":{"thread_spawn":{"parent_thread_id":"x"}}}"#,
            "subagent",
        );
        let (_, other_dir) = f.insert_thread(
            "/home/u/projects/other",
            1_797_161_400,
            Some("other"),
            "other prompt",
            "vscode",
            "user",
        );

        let p = PaneInfo {
            pid: Some(10),
            title: Some("按最新主线检查站点状态 | site-machine".into()),
            cwd: Some("/home/u/projects/site-machine".into()),
            current_command: Some("codex".into()),
            activity_ms: None,
        };
        let processes = vec![
            process(10, 1, "fish"),
            Process {
                pid: 11,
                parent: Some(10),
                name: "codex".into(),
                cmd: vec!["codex".into(), "--yolo".into()],
                cwd: Some(PathBuf::from("/home/u/projects/site-machine")),
                start_time: 1_797_161_300,
            },
            app_server_proc(200),
        ];
        // TUI pid 11 holds NO rollout FDs; app-server pid 200 holds all of them.
        let files = |pid: u32| {
            if pid == 200 {
                vec![user_path.clone(), sub1.clone(), other_dir.clone()]
            } else {
                vec![]
            }
        };

        let (_, resolved_id, resolved_path) = rollout_for_pane(&p, &processes, files).unwrap();
        assert_eq!(resolved_id, user_id);
        assert_eq!(resolved_path, user_path);
    }

    #[test]
    fn disambiguates_two_managed_codex_tuis_in_same_cwd_by_title_resume_or_start_time() {
        let f = ManagedFixture::new();
        let (id_a, path_a) = f.insert_thread(
            "/same/project",
            1_797_100_000,
            Some("任务A"),
            "prompt A",
            "vscode",
            "user",
        );
        let (id_b, path_b) = f.insert_thread(
            "/same/project",
            1_797_200_000,
            Some("任务B"),
            "prompt B",
            "vscode",
            "user",
        );

        let tui_a = Process {
            pid: 11,
            parent: Some(10),
            name: "codex".into(),
            cmd: vec!["codex".into(), "--yolo".into()],
            cwd: Some(PathBuf::from("/same/project")),
            start_time: 1_797_100_002,
        };
        let tui_b = Process {
            pid: 21,
            parent: Some(20),
            name: "codex".into(),
            cmd: vec!["codex".into(), "resume".into(), id_b.clone()],
            cwd: Some(PathBuf::from("/same/project")),
            start_time: 1_797_300_000, // resumed much later than created_at
        };
        let processes = vec![
            process(10, 1, "fish"),
            tui_a,
            process(20, 1, "fish"),
            tui_b,
            app_server_proc(200),
        ];
        let files = |pid: u32| {
            if pid == 200 {
                vec![path_a.clone(), path_b.clone()]
            } else {
                vec![]
            }
        };

        // Pane A has no title hint -> disambiguated by start_time within 20s of created_at.
        let pane_a = PaneInfo {
            pid: Some(10),
            title: None,
            cwd: Some("/same/project".into()),
            current_command: Some("codex".into()),
            activity_ms: None,
        };
        assert_eq!(
            rollout_for_pane(&pane_a, &processes, files).unwrap().1,
            id_a
        );

        // Pane B was resumed -> disambiguated by `resume <uuid>` in cmdline.
        let pane_b = PaneInfo {
            pid: Some(20),
            title: None,
            cwd: Some("/same/project".into()),
            current_command: Some("codex".into()),
            activity_ms: None,
        };
        assert_eq!(
            rollout_for_pane(&pane_b, &processes, files).unwrap().1,
            id_b
        );

        // Even with identical start_time and no resume arg, OSC title disambiguates cleanly.
        let mut same_time_procs = processes.clone();
        same_time_procs[1].start_time = 1_797_500_000;
        same_time_procs[3].cmd = vec!["codex".into(), "--yolo".into()];
        let titled_b = PaneInfo {
            pid: Some(20),
            title: Some("⠋ 任务B | project".into()),
            cwd: Some("/same/project".into()),
            current_command: Some("codex".into()),
            activity_ms: None,
        };
        assert_eq!(
            rollout_for_pane(&titled_b, &same_time_procs, files)
                .unwrap()
                .1,
            id_b
        );

        // Truly ambiguous (same cwd, no title, no resume arg, no start_time match): fail closed.
        let untitled_b = PaneInfo {
            pid: Some(20),
            title: Some("project".into()),
            cwd: Some("/same/project".into()),
            current_command: Some("codex".into()),
            activity_ms: None,
        };
        assert!(rollout_for_pane(&untitled_b, &same_time_procs, files).is_none());
    }

    #[test]
    fn falls_back_to_state_db_when_app_server_unloaded_idle_rollout_fd() {
        let f = ManagedFixture::new();
        let (id, path) = f.insert_thread(
            "/home/u/site",
            1_797_161_302,
            Some("问卷"),
            "hello",
            "vscode",
            "user",
        );
        let p = PaneInfo {
            pid: Some(10),
            title: Some("问卷 | site".into()),
            cwd: Some("/home/u/site".into()),
            current_command: Some("codex".into()),
            activity_ms: None,
        };
        let processes = vec![
            process(10, 1, "fish"),
            Process {
                pid: 11,
                parent: Some(10),
                name: "codex".into(),
                cmd: vec!["codex".into(), "--yolo".into()],
                cwd: Some(PathBuf::from("/home/u/site")),
                start_time: 1_797_161_301,
            },
            app_server_proc(200),
        ];
        // app-server holds state_5.sqlite open, but no rollout FD right now.
        let files = |pid: u32| {
            if pid == 200 {
                vec![f.0.join("state_5.sqlite")]
            } else {
                vec![]
            }
        };
        let (_, resolved_id, resolved_path) = rollout_for_pane(&p, &processes, files).unwrap();
        assert_eq!(resolved_id, id);
        assert_eq!(resolved_path, path);
    }

    #[test]
    fn find_named_descendants_stops_at_any_recognized_agent_boundary() {
        // 1. Host agy invoking nested `claude -p`: zsh -> agy -> bash -> claude
        let agy_with_nested_claude = vec![
            process(10, 1, "zsh"),
            process(11, 10, "agy"),
            process(12, 11, "bash"),
            process(13, 12, "claude"),
        ];
        assert_eq!(
            find_named_descendants(&agy_with_nested_claude, 10, "agy"),
            vec![11]
        );
        assert!(find_named_descendants(&agy_with_nested_claude, 10, "claude").is_empty());
        assert!(find_named_descendants(&agy_with_nested_claude, 10, "codex").is_empty());

        // 2. Host npm-shimmed codex invoking nested `claude -p`: zsh -> node -> codex -> bash -> claude
        let codex_with_nested_claude = vec![
            process(20, 1, "zsh"),
            process(21, 20, "node"),
            process(22, 21, "codex"),
            process(23, 22, "bash"),
            process(24, 23, "claude"),
        ];
        assert_eq!(
            find_named_descendants(&codex_with_nested_claude, 20, "codex"),
            vec![22]
        );
        assert!(find_named_descendants(&codex_with_nested_claude, 20, "claude").is_empty());
        assert!(find_named_descendants(&codex_with_nested_claude, 20, "agy").is_empty());

        // 3. Host claude invoking nested `claude -p`: zsh -> claude -> bash -> claude
        let claude_with_nested_claude = vec![
            process(30, 1, "zsh"),
            process(31, 30, "claude"),
            process(32, 31, "bash"),
            process(33, 32, "claude"),
        ];
        assert_eq!(
            find_named_descendants(&claude_with_nested_claude, 30, "claude"),
            vec![31]
        );

        // 4. Native-claude version binary (e.g. `2.1.357`) acts as a claude boundary
        let native_claude_with_nested_tools = vec![
            process(40, 1, "zsh"),
            process(41, 40, "2.1.357"),
            process(42, 41, "bash"),
            process(43, 42, "codex"),
            process(44, 42, "claude"),
        ];
        assert_eq!(
            find_named_descendants(&native_claude_with_nested_tools, 40, "claude"),
            vec![41]
        );
        assert!(find_named_descendants(&native_claude_with_nested_tools, 40, "codex").is_empty());

        // 5. Windows `.exe` binaries also act as agent boundaries
        let windows_agy_with_nested_claude = vec![
            process(50, 1, "pwsh.exe"),
            process(51, 50, "agy.exe"),
            process(52, 51, "bash.exe"),
            process(53, 52, "claude.exe"),
        ];
        assert_eq!(
            find_named_descendants(&windows_agy_with_nested_claude, 50, "agy.exe"),
            vec![51]
        );
        assert!(find_named_descendants(&windows_agy_with_nested_claude, 50, "claude.exe").is_empty());
        assert!(find_named_descendants(&windows_agy_with_nested_claude, 50, "claude").is_empty());
    }

    #[test]
    fn parse_linux_proc_stat_handles_spaces_parens_and_starttime() {
        // Real `/proc/<pid>/stat` format: pid (comm with (parens) & space) state ppid ... starttime(field 22)
        let stat = "12345 (my (weird) proc) S 999 12345 999 0 -1 4194304 100 0 0 0 10 5 0 0 20 0 4 0 9876543 1024000 500 18446744073709551615 0 0 0 0 0 0 0 0 0 0 0 0 17 0 0 0 0 0 0";
        let (comm, ppid, start_ticks) = parse_linux_proc_stat(stat).expect("parsed");
        assert_eq!(comm, "my (weird) proc");
        assert_eq!(ppid, Some(999));
        assert_eq!(start_ticks, 9876543);

        // Init process (ppid == 0) yields parent: None
        let init = "1 (systemd) S 0 1 1 0 -1 4194560 0 0 0 0 0 0 0 0 20 0 1 0 42 0 0";
        let (comm, ppid, start_ticks) = parse_linux_proc_stat(init).expect("init parsed");
        assert_eq!(comm, "systemd");
        assert_eq!(ppid, None);
        assert_eq!(start_ticks, 42);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_snapshot_processes_finds_self_fast() {
        let t0 = std::time::Instant::now();
        let procs = snapshot_processes();
        let elapsed = t0.elapsed();
        let me = std::process::id();
        assert!(
            procs.iter().any(|p| p.pid == me && p.start_time > 1_700_000_000),
            "current process {me} missing or invalid start_time (elapsed={elapsed:?})"
        );
    }
}
