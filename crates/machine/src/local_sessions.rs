//! The person's own recent Claude Code and Codex sessions on this machine, from the
//! agents' session files (`HubToMachine::LocalSessions`): those no Offdesk terminal runs,
//! because they were started in the person's own terminal or have ended. Each says what
//! it was about (what the person first said in it), where, and whether an agent outside
//! Offdesk has it open now. One of them can be read (`LocalSessionTranscript`) and
//! continued in a new Offdesk terminal (`AgentStart::resume`).
//!
//! Claude Code keeps a session in `~/.claude/projects/<folder>/<session>.jsonl` and the
//! session each of its processes is in under `~/.claude/sessions/<pid>.json`; Codex in
//! `~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-<time>-<session>.jsonl`, which its
//! process holds open.

use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;

use offdesk_protocol::{is_session_id, AgentMessage, LocalSession, RunAgent};
use serde_json::Value;

use crate::agent_transcript::{self, Format};
use crate::codex_title::Process;

const MAX_SESSION_META_CACHE: usize = 4096;
const MAX_SESSION_PATH_CACHE: usize = 2048;

#[derive(Clone)]
struct CachedSessionMeta {
    mtime_ms: i64,
    len: u64,
    session: Option<LocalSession>,
}

fn session_meta_cache() -> &'static Mutex<HashMap<PathBuf, CachedSessionMeta>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, CachedSessionMeta>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn session_path_cache() -> &'static Mutex<HashMap<(RunAgent, String), PathBuf>> {
    static CACHE: OnceLock<Mutex<HashMap<(RunAgent, String), PathBuf>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cached_session_meta(
    path: &Path,
    mtime_ms: i64,
    len: u64,
    parse: impl FnOnce() -> Option<LocalSession>,
) -> Option<LocalSession> {
    if let Ok(guard) = session_meta_cache().lock() {
        if let Some(entry) = guard.get(path) {
            if entry.mtime_ms == mtime_ms && entry.len == len {
                return entry.session.clone();
            }
        }
    }
    let parsed = parse();
    if let Ok(mut guard) = session_meta_cache().lock() {
        if guard.len() >= MAX_SESSION_META_CACHE {
            guard.clear();
        }
        guard.insert(
            path.to_path_buf(),
            CachedSessionMeta {
                mtime_ms,
                len,
                session: parsed.clone(),
            },
        );
    }
    parsed
}

fn file_mtime_and_len(path: &Path) -> Option<(i64, u64)> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime_ms = meta
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_millis() as i64;
    Some((mtime_ms, meta.len()))
}

/// The most of a session file read for its folder and first message, and from its end
/// for the name Claude Code gave it last.
const HEAD_BYTES: u64 = 512 * 1024;
const TAIL_BYTES: u64 = 256 * 1024;
const TITLE_CHARS: usize = 120;
pub const MAX_SESSIONS: usize = 100;

/// Sessions written to since `since_ms`, newest first, at most `limit`. `pane_pids`: the
/// root processes of Offdesk's terminals, whose agents are runs already.
pub fn list(since_ms: i64, limit: usize, pane_pids: &[u32]) -> Vec<LocalSession> {
    let processes = crate::codex_title::snapshot_processes();
    let open = open_sessions(&processes, pane_pids, crate::codex_title::open_files);
    let mut sessions: Vec<LocalSession> = Vec::new();
    if let Some(home) = agent_transcript::claude_home() {
        sessions.extend(claude_sessions(&home.join("projects"), since_ms));
    }
    if let Some(home) = codex_home() {
        sessions.extend(codex_sessions(&home.join("sessions"), since_ms));
    }
    let mut sessions: Vec<LocalSession> = sessions
        .into_iter()
        .filter(|session| open.get(&session.session_id) != Some(&Owner::Offdesk))
        .map(|mut session| {
            session.open_elsewhere = open.get(&session.session_id) == Some(&Owner::Elsewhere);
            session
        })
        .collect();
    sessions.sort_by(|a, b| b.updated_at_ms.cmp(&a.updated_at_ms));
    sessions.truncate(limit.clamp(1, MAX_SESSIONS));
    sessions
}

/// One session's conversation, as `agent_transcript::read` gives a run's. None: no such
/// session file.
#[cfg(test)]
pub fn read(
    agent: RunAgent,
    session_id: &str,
    after: Option<&str>,
    limit: usize,
) -> Result<Option<Vec<AgentMessage>>, String> {
    read_page(agent, session_id, after, None, limit).map(|opt| opt.map(|checked| checked.messages))
}

/// One session's conversation plus usage summary and cursor-reset signal, as
/// `agent_transcript::read_with_usage_checked` gives a live run. None: no such session file.
pub fn read_page(
    agent: RunAgent,
    session_id: &str,
    after: Option<&str>,
    before: Option<&str>,
    limit: usize,
) -> Result<Option<agent_transcript::CheckedTranscriptRead>, String> {
    read_checked_with_roots(
        agent,
        session_id,
        after,
        before,
        limit,
        agent_transcript::claude_home().as_deref(),
        codex_home().as_deref(),
        antigravity_cli_dir().as_deref(),
    )
}

#[cfg(test)]
fn read_with_roots(
    agent: RunAgent,
    session_id: &str,
    after: Option<&str>,
    limit: usize,
    claude_dir: Option<&Path>,
    codex_dir: Option<&Path>,
    antigravity_dir: Option<&Path>,
) -> Result<Option<Vec<AgentMessage>>, String> {
    read_checked_with_roots(
        agent,
        session_id,
        after,
        None,
        limit,
        claude_dir,
        codex_dir,
        antigravity_dir,
    )
    .map(|opt| opt.map(|checked| checked.messages))
}

#[allow(clippy::too_many_arguments)]
fn read_checked_with_roots(
    agent: RunAgent,
    session_id: &str,
    after: Option<&str>,
    before: Option<&str>,
    limit: usize,
    claude_dir: Option<&Path>,
    codex_dir: Option<&Path>,
    antigravity_dir: Option<&Path>,
) -> Result<Option<agent_transcript::CheckedTranscriptRead>, String> {
    if !is_session_id(session_id) {
        return Err("Invalid session id".to_string());
    }
    if matches!(agent, RunAgent::Other) {
        return Err("Only claude, codex, and antigravity sessions can be read".to_string());
    }
    let found = session_file_in(agent, session_id, claude_dir, codex_dir, antigravity_dir);
    let Some((format, path)) = found else {
        return Ok(None);
    };
    agent_transcript::read_page(format, &path, after, before, limit)
        .map(Some)
        .map_err(|e| e.to_string())
}

/// The file an agent keeps a session in, by the session's id.
pub(crate) fn session_file(agent: RunAgent, session_id: &str) -> Option<(Format, PathBuf)> {
    if !is_session_id(session_id) {
        return None;
    }
    session_file_in(
        agent,
        session_id,
        agent_transcript::claude_home().as_deref(),
        codex_home().as_deref(),
        antigravity_cli_dir().as_deref(),
    )
}

fn session_file_in(
    agent: RunAgent,
    session_id: &str,
    claude_dir: Option<&Path>,
    codex_dir: Option<&Path>,
    antigravity_dir: Option<&Path>,
) -> Option<(Format, PathBuf)> {
    // Antigravity resolves directly by session_id (O(1), no directory scan) and dynamically
    // upgrades from `transcript.jsonl` to `transcript_full.jsonl` when created, so bypass cache.
    if agent == RunAgent::Antigravity {
        return antigravity_dir
            .and_then(|dir| antigravity_transcript_file(dir, session_id))
            .map(|p| (Format::Antigravity, p));
    }
    let expected_root = match agent {
        RunAgent::Claude => claude_dir,
        RunAgent::Codex => codex_dir,
        _ => None,
    }?;
    let cache_key = (agent, session_id.to_string());
    if let Ok(guard) = session_path_cache().lock() {
        if let Some(cached) = guard.get(&cache_key) {
            if cached.starts_with(expected_root) && cached.is_file() {
                let format = match agent {
                    RunAgent::Claude => Format::Claude,
                    RunAgent::Codex => Format::Codex,
                    _ => return None,
                };
                return Some((format, cached.clone()));
            }
        }
    }
    let resolved = match agent {
        RunAgent::Claude => claude_dir
            .and_then(|home| claude_transcript_in(home, session_id))
            .map(|p| (Format::Claude, p)),
        RunAgent::Codex => codex_dir
            .and_then(|home| codex_session_file(&home.join("sessions"), session_id))
            .map(|p| (Format::Codex, p)),
        _ => None,
    };
    if let Some((_, ref path)) = resolved {
        if let Ok(mut guard) = session_path_cache().lock() {
            if guard.len() >= MAX_SESSION_PATH_CACHE {
                guard.clear();
            }
            guard.insert(cache_key, path.clone());
        }
    }
    resolved
}

fn claude_transcript_in(home: &Path, session: &str) -> Option<PathBuf> {
    let projects = home.join("projects");
    let name = format!("{session}.jsonl");
    std::fs::read_dir(projects)
        .ok()?
        .flatten()
        .map(|entry| entry.path().join(&name))
        .find(|path| path.is_file())
}

pub(crate) fn antigravity_cli_dir() -> Option<PathBuf> {
    match std::env::var_os("ANTIGRAVITY_CLI_DIR").filter(|dir| !dir.is_empty()) {
        Some(dir) => Some(PathBuf::from(dir)),
        None => dirs::home_dir().map(|home| home.join(".gemini").join("antigravity-cli")),
    }
}

pub(crate) fn antigravity_transcript_file(root: &Path, session_id: &str) -> Option<PathBuf> {
    let logs = root
        .join("brain")
        .join(session_id)
        .join(".system_generated")
        .join("logs");
    let path = crate::agent_transcript::agy_transcript_in_logs_dir(&logs);
    path.is_file().then_some(path)
}

pub(crate) fn codex_home() -> Option<PathBuf> {
    match std::env::var_os("CODEX_HOME").filter(|dir| !dir.is_empty()) {
        Some(dir) => Some(PathBuf::from(dir)),
        None => dirs::home_dir().map(|home| home.join(".codex")),
    }
}

// ── Who has a session open ─────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Owner {
    /// An agent in one of Offdesk's terminals: a run already.
    Offdesk,
    /// An agent somewhere else (the person's own terminal).
    Elsewhere,
}

/// The sessions agents have open now, by session id, and whose those agents are.
fn open_sessions(
    processes: &[Process],
    pane_pids: &[u32],
    open_files: impl Fn(u32) -> Vec<PathBuf>,
) -> HashMap<String, Owner> {
    let alive: HashMap<u32, &Process> = processes.iter().map(|p| (p.pid, p)).collect();
    let panes: HashSet<u32> = pane_pids.iter().copied().collect();
    let owner = |pid: u32| {
        if under(&alive, pid, &panes) {
            Owner::Offdesk
        } else {
            Owner::Elsewhere
        }
    };
    let mut open = HashMap::new();
    // Claude Code: the session each process is in
    if let Some(dir) = agent_transcript::claude_home().map(|home| home.join("sessions")) {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let Some(pid) = entry
                .path()
                .file_stem()
                .and_then(|stem| stem.to_str())
                .and_then(|stem| stem.parse::<u32>().ok())
                .filter(|pid| alive.contains_key(pid))
            else {
                continue;
            };
            let Some(id) = std::fs::read_to_string(entry.path())
                .ok()
                .and_then(|text| serde_json::from_str::<Value>(&text).ok())
                .and_then(|value| value.get("sessionId")?.as_str().map(str::to_string))
                .filter(|id| is_session_id(id))
            else {
                continue;
            };
            merge(&mut open, id, owner(pid));
        }
    }
    // Codex: the rollout each process holds open, plus managed `codex app-server`
    // daemon rollouts matched back to each Offdesk pane.
    for process in processes.iter().filter(|p| p.name == "codex") {
        for path in open_files(process.pid) {
            if let Some(id) = codex_session_id_from_name(&path) {
                merge(&mut open, id, owner(process.pid));
            }
        }
    }
    for &pane_pid in pane_pids {
        if let Some(id) =
            crate::codex_title::thread_id_for_pane_pid_with(pane_pid, processes, &open_files)
        {
            merge(&mut open, id, Owner::Offdesk);
        }
    }
    open
}

/// An Offdesk terminal wins: the session is its run's, whoever else has it open.
fn merge(open: &mut HashMap<String, Owner>, id: String, owner: Owner) {
    let entry = open.entry(id).or_insert(owner);
    if owner == Owner::Offdesk {
        *entry = Owner::Offdesk;
    }
}

/// Whether `pid` is one of `roots` or under one of them.
fn under(alive: &HashMap<u32, &Process>, mut pid: u32, roots: &HashSet<u32>) -> bool {
    for _ in 0..64 {
        if roots.contains(&pid) {
            return true;
        }
        match alive.get(&pid).and_then(|p| p.parent) {
            Some(parent) if parent != pid => pid = parent,
            _ => return false,
        }
    }
    false
}

// ── The session files ─────────────────────────────────────────────

fn head(path: &Path) -> Vec<u8> {
    let mut bytes = Vec::new();
    if let Ok(file) = std::fs::File::open(path) {
        let _ = file.take(HEAD_BYTES).read_to_end(&mut bytes);
    }
    bytes
}

/// The end of a file, from the first whole line in it.
fn tail(path: &Path) -> Vec<u8> {
    use std::io::{Seek, SeekFrom};
    let mut bytes = Vec::new();
    let Ok(mut file) = std::fs::File::open(path) else {
        return bytes;
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let start = len.saturating_sub(TAIL_BYTES);
    if file.seek(SeekFrom::Start(start)).is_ok() {
        let _ = file.take(TAIL_BYTES).read_to_end(&mut bytes);
    }
    if start > 0 {
        let first = bytes
            .iter()
            .position(|b| *b == b'\n')
            .map_or(bytes.len(), |i| i + 1);
        bytes.drain(..first);
    }
    bytes
}

/// The name the person gave a Claude Code session (/rename), else the one Claude Code
/// made up for it: the last of either.
fn claude_name(bytes: &[u8]) -> Option<String> {
    let mut custom = None;
    let mut made = None;
    for value in lines(bytes) {
        match value.get("type").and_then(Value::as_str) {
            Some("custom-title") => {
                custom = value
                    .get("customTitle")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            }
            Some("ai-title") => {
                made = value
                    .get("aiTitle")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            }
            _ => {}
        }
    }
    custom
        .or(made)
        .map(|name| title_from(&name))
        .filter(|name| !name.is_empty())
}

/// A session continued after its context ran out starts with the summary, not with
/// anything the person said.
fn continued(text: &str) -> bool {
    text.starts_with("This session is being continued from a previous conversation")
}

/// Each whole line of `bytes` as JSON.
fn lines(bytes: &[u8]) -> impl Iterator<Item = Value> + '_ {
    let whole = bytes
        .iter()
        .rposition(|b| *b == b'\n')
        .map_or(&bytes[..0], |end| &bytes[..end]);
    whole
        .split(|b| *b == b'\n')
        .filter_map(|line| serde_json::from_slice::<Value>(line).ok())
}

/// The first line of what the person first said, shortened, with Offdesk Bot
/// dossier/delegation/side-chat system prefixes stripped.
fn title_from(text: &str) -> String {
    let cleaned = agent_transcript::strip_offdesk_system_prefix(text);
    let line = cleaned
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or_default();
    agent_transcript::clip(line, TITLE_CHARS)
}

fn claude_sessions(projects: &Path, since_ms: i64) -> Vec<LocalSession> {
    let mut sessions = Vec::new();
    for folder in std::fs::read_dir(projects).into_iter().flatten().flatten() {
        for entry in std::fs::read_dir(folder.path())
            .into_iter()
            .flatten()
            .flatten()
        {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            let Some(id) = path
                .file_stem()
                .and_then(|s| s.to_str())
                .filter(|id| is_session_id(id))
            else {
                continue;
            };
            let Some((updated, file_len)) =
                file_mtime_and_len(&path).filter(|(ms, _)| *ms >= since_ms)
            else {
                continue;
            };
            if let Some(session) = cached_session_meta(&path, updated, file_len, || {
                let start = head(&path);
                let name = claude_name(&tail(&path)).or_else(|| claude_name(&start));
                claude_session(&start, id, updated, name)
            }) {
                sessions.push(session);
            }
        }
    }
    sessions
}

/// `name`: what it's called (`claude_name`), in place of what the person first said.
fn claude_session(
    bytes: &[u8],
    id: &str,
    updated_at_ms: i64,
    name: Option<String>,
) -> Option<LocalSession> {
    let mut cwd = None;
    let mut title = None;
    for value in lines(bytes) {
        if cwd.is_none() {
            cwd = value.get("cwd").and_then(Value::as_str).map(str::to_string);
        }
        if title.is_none() {
            title = agent_transcript::claude_entries(&value)
                .into_iter()
                .filter(|(role, text)| {
                    *role == offdesk_protocol::AgentMessageRole::User && !continued(text)
                })
                .map(|(_, text)| title_from(&text))
                .find(|t| !t.is_empty());
        }
        if cwd.is_some() && title.is_some() {
            break;
        }
    }
    Some(LocalSession {
        agent: RunAgent::Claude,
        session_id: id.to_string(),
        cwd: cwd?,
        title: name.or(title).filter(|t| !t.is_empty())?,
        updated_at_ms,
        open_elsewhere: false,
    })
}

/// `rollout-<time>-<session>.jsonl` → the session: the UUID at the end of the name.
fn codex_session_id_from_name(path: &Path) -> Option<String> {
    let name = path.file_name()?.to_str()?;
    let stem = name.strip_prefix("rollout-")?.strip_suffix(".jsonl")?;
    let id = stem.get(stem.len().checked_sub(36)?..)?;
    uuid::Uuid::parse_str(id).ok().map(|_| id.to_string())
}

/// The day folders written to since `since_ms` (a day early: the folder is the session's
/// start, in local time), then their rollouts.
fn codex_rollouts(sessions: &Path, since_ms: i64) -> Vec<PathBuf> {
    let since = chrono::DateTime::from_timestamp_millis(since_ms)
        .map(|time| time.date_naive() - chrono::Duration::days(1))
        .map(|day| day.format("%Y%m%d").to_string())
        .unwrap_or_default();
    let mut files = Vec::new();
    let names = |dir: &Path| -> Vec<(String, PathBuf)> {
        std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| Some((e.file_name().to_str()?.to_string(), e.path())))
            .collect()
    };
    for (year, year_dir) in names(sessions) {
        for (month, month_dir) in names(&year_dir) {
            for (day, day_dir) in names(&month_dir) {
                if format!("{year}{month}{day}") < since {
                    continue;
                }
                files.extend(names(&day_dir).into_iter().map(|(_, path)| path));
            }
        }
    }
    files
}

fn codex_sessions(sessions: &Path, since_ms: i64) -> Vec<LocalSession> {
    codex_rollouts(sessions, since_ms)
        .into_iter()
        .filter_map(|path| {
            let (updated, file_len) =
                file_mtime_and_len(&path).filter(|(ms, _)| *ms >= since_ms)?;
            let id = codex_session_id_from_name(&path)?;
            cached_session_meta(&path, updated, file_len, || {
                codex_session(&head(&path), &id, updated)
            })
        })
        .collect()
}

fn codex_session(bytes: &[u8], id: &str, updated_at_ms: i64) -> Option<LocalSession> {
    let mut cwd = None;
    let mut title = None;
    for value in lines(bytes) {
        if cwd.is_none() && value.get("type").and_then(Value::as_str) == Some("session_meta") {
            cwd = value
                .get("payload")
                .and_then(|payload| payload.get("cwd"))
                .and_then(Value::as_str)
                .map(str::to_string);
        }
        if title.is_none() {
            title = agent_transcript::codex_entries(&value)
                .into_iter()
                .filter(|(role, text)| {
                    *role == offdesk_protocol::AgentMessageRole::User && !continued(text)
                })
                .map(|(_, text)| title_from(&text))
                .find(|t| !t.is_empty());
        }
        if cwd.is_some() && title.is_some() {
            break;
        }
    }
    Some(LocalSession {
        agent: RunAgent::Codex,
        session_id: id.to_string(),
        cwd: cwd?,
        title: title.filter(|t| !t.is_empty())?,
        updated_at_ms,
        open_elsewhere: false,
    })
}

/// The rollout of a Codex session, wherever its day folder is.
fn codex_session_file(sessions: &Path, id: &str) -> Option<PathBuf> {
    let suffix = format!("-{id}.jsonl");
    codex_rollouts(sessions, 0).into_iter().find(|path| {
        path.file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with("rollout-") && n.ends_with(&suffix))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch() -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("offdesk-local-sessions-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn process(pid: u32, parent: Option<u32>, name: &str) -> Process {
        Process {
            pid,
            parent,
            name: name.to_string(),
            ..Default::default()
        }
    }

    #[test]
    fn a_claude_session_is_its_folder_and_what_the_person_first_said() {
        let file = concat!(
            r#"{"type":"user","isMeta":true,"cwd":"/w/app","message":{"content":"<command-name>/clear</command-name>"}}"#,
            "\n",
            r#"{"type":"user","cwd":"/w/app","message":{"content":"Fix the login form\nand its tests"}}"#,
            "\n",
            r#"{"type":"assistant","cwd":"/w/app","message":{"content":[{"type":"text","text":"On it"}]}}"#,
            "\n",
        );
        let session = claude_session(file.as_bytes(), "abc-123", 5, None).unwrap();
        assert_eq!(session.cwd, "/w/app");
        assert_eq!(session.title, "Fix the login form");
        assert_eq!(session.agent, RunAgent::Claude);
        // Nothing said yet: not a session to show
        assert!(claude_session(
            br#"{"type":"user","isMeta":true,"cwd":"/w","message":{"content":"x"}}"#,
            "a",
            1,
            None
        )
        .is_none());
        // Continued after its context ran out: the summary isn't a title, its name is
        let continued = concat!(
            r#"{"type":"user","cwd":"/w","message":{"content":"This session is being continued from a previous conversation that ran out of context."}}"#,
            "\n",
            r#"{"type":"ai-title","aiTitle":"Login form schema"}"#,
            "\n",
            r#"{"type":"custom-title","customTitle":"Login rework"}"#,
            "\n",
            r#"{"type":"ai-title","aiTitle":"Login form schema, v2"}"#,
            "\n",
        );
        assert!(claude_session(continued.as_bytes(), "a", 1, None).is_none());
        let name = claude_name(continued.as_bytes());
        assert_eq!(
            name.as_deref(),
            Some("Login rework"),
            "the person's name wins"
        );
        assert_eq!(
            claude_session(continued.as_bytes(), "a", 1, name)
                .unwrap()
                .title,
            "Login rework"
        );
    }

    #[test]
    fn a_codex_session_is_named_by_its_rollout_and_read_from_its_meta() {
        let path = Path::new("/h/.codex/sessions/2026/11/17/rollout-2026-11-17T19-34-50-01a1e949-c33c-7740-896d-873ba7421beb.jsonl");
        assert_eq!(
            codex_session_id_from_name(path).as_deref(),
            Some("01a1e949-c33c-7740-896d-873ba7421beb")
        );
        assert_eq!(
            codex_session_id_from_name(Path::new("/h/notes.jsonl")),
            None
        );
        let file = concat!(
            r#"{"type":"session_meta","payload":{"id":"x","cwd":"/w/site"}}"#,
            "\n",
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>…</environment_context>"}]}}"#,
            "\n",
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Why is CI red?"}]}}"#,
            "\n",
        );
        let session = codex_session(file.as_bytes(), "x", 9).unwrap();
        assert_eq!(
            (session.cwd.as_str(), session.title.as_str()),
            ("/w/site", "Why is CI red?")
        );
    }

    #[test]
    fn open_sessions_tell_offdesk_terminals_from_the_persons_own() {
        let dir = scratch();
        // Pane 10 runs codex 11 (a run); codex 21 runs in the person's own terminal (20)
        let processes = [
            process(10, Some(1), "zsh"),
            process(11, Some(10), "codex"),
            process(20, Some(1), "zsh"),
            process(21, Some(20), "codex"),
        ];
        let files = |pid: u32| match pid {
            11 => vec![dir
                .as_path()
                .join("rollout-2026-11-17T00-00-00-11111111-1111-1111-1111-111111111111.jsonl")],
            21 => vec![
                dir.as_path()
                    .join("rollout-2026-11-17T00-00-00-22222222-2222-2222-2222-222222222222.jsonl"),
                dir.as_path().join("log.txt"),
            ],
            _ => vec![],
        };
        let open = open_sessions(&processes, &[10], files);
        assert_eq!(
            open.get("11111111-1111-1111-1111-111111111111"),
            Some(&Owner::Offdesk)
        );
        assert_eq!(
            open.get("22222222-2222-2222-2222-222222222222"),
            Some(&Owner::Elsewhere)
        );
    }

    #[test]
    fn codex_day_folders_before_the_window_are_skipped() {
        let dir = scratch();
        let day = |d: &str| {
            let path = dir.as_path().join("2026/11").join(d);
            std::fs::create_dir_all(&path).unwrap();
            let file = path.join(format!(
                "rollout-2026-11-{d}T00-00-00-{d}000000-0000-0000-0000-000000000000.jsonl"
            ));
            std::fs::write(&file, "").unwrap();
            file
        };
        let (old, new) = (day("01"), day("17"));
        let since = chrono::NaiveDate::from_ymd_opt(2026, 11, 16)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap()
            .and_utc()
            .timestamp_millis();
        let found = codex_rollouts(dir.as_path(), since);
        assert!(found.contains(&new) && !found.contains(&old));
        assert_eq!(
            codex_session_file(dir.as_path(), "01000000-0000-0000-0000-000000000000"),
            Some(old)
        );
    }

    #[test]
    fn antigravity_session_can_be_read_from_disk_without_live_process() {
        let root = scratch();
        let session_id = "4ae4329b-951b-4cd5-bc68-4dbe50a5e81c";
        let logs = root
            .join("brain")
            .join(session_id)
            .join(".system_generated")
            .join("logs");
        std::fs::create_dir_all(&logs).unwrap();
        let transcript = logs.join("transcript.jsonl");
        let lines = concat!(
            r#"{"source":"USER_EXPLICIT","type":"USER_INPUT","created_at":"2026-12-10T01:00:00Z","content":"<USER_REQUEST>\nCheck memory\n</USER_REQUEST>"}"#,
            "\n",
            r#"{"source":"MODEL","type":"PLANNER_RESPONSE","created_at":"2026-12-10T01:00:05Z","response":"Checking host RAM now.","tool_calls":[{"name":"run_command","args":{"CommandLine":"free -h"}}]}"#,
            "\n",
        );
        std::fs::write(&transcript, lines).unwrap();

        let msgs = read_with_roots(
            RunAgent::Antigravity,
            session_id,
            None,
            50,
            None,
            None,
            Some(&root),
        )
        .unwrap()
        .expect("antigravity transcript found");
        assert_eq!(msgs.len(), 3);
        assert_eq!(msgs[0].role, offdesk_protocol::AgentMessageRole::User);
        assert_eq!(msgs[0].text, "Check memory");
        assert_eq!(msgs[1].role, offdesk_protocol::AgentMessageRole::Agent);
        assert_eq!(msgs[1].text, "Checking host RAM now.");
        assert_eq!(msgs[2].role, offdesk_protocol::AgentMessageRole::Tool);
        assert_eq!(msgs[2].text, "run_command: free -h");

        // When transcript_full.jsonl is also present, read_with_roots must prefer it so
        // `<truncated N bytes>` in compact transcript.jsonl never leaks into chat replies.
        let full_transcript = logs.join("transcript_full.jsonl");
        let full_lines = concat!(
            r#"{"source":"USER_EXPLICIT","type":"USER_INPUT","created_at":"2026-12-10T01:00:00Z","content":"<USER_REQUEST>\nCheck memory\n</USER_REQUEST>"}"#,
            "\n",
            r#"{"source":"MODEL","type":"PLANNER_RESPONSE","created_at":"2026-12-10T01:00:05Z","response":"Full untruncated reply with complete details."}"#,
            "\n",
        );
        std::fs::write(&full_transcript, full_lines).unwrap();
        let full_msgs = read_with_roots(
            RunAgent::Antigravity,
            session_id,
            None,
            50,
            None,
            None,
            Some(&root),
        )
        .unwrap()
        .expect("full antigravity transcript found");
        assert_eq!(full_msgs[1].text, "Full untruncated reply with complete details.");
        std::fs::remove_file(&full_transcript).unwrap();

        // Incremental `after` read works identically.
        let newer = read_with_roots(
            RunAgent::Antigravity,
            session_id,
            Some(&msgs[0].id),
            50,
            None,
            None,
            Some(&root),
        )
        .unwrap()
        .unwrap();
        assert_eq!(newer.len(), 2);

        // Missing session returns Ok(None).
        let missing = read_with_roots(
            RunAgent::Antigravity,
            "11111111-1111-4111-8111-111111111111",
            None,
            50,
            None,
            None,
            Some(&root),
        )
        .unwrap();
        assert!(missing.is_none());

        // Path traversal / invalid session id is rejected.
        assert!(read_with_roots(
            RunAgent::Antigravity,
            "../etc/passwd",
            None,
            50,
            None,
            None,
            Some(&root),
        )
        .is_err());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn read_checked_preserves_reset_on_backlog_truncation_and_stale_cursor() {
        let root = scratch();
        let session_id = "7bf5329b-1111-4cd5-bc68-4dbe50a5e81c";
        let proj = root.join("projects").join("demo");
        std::fs::create_dir_all(&proj).unwrap();
        let transcript = proj.join(format!("{session_id}.jsonl"));
        let mut lines = String::new();
        for i in 1..=6 {
            lines.push_str(&format!(
                r#"{{"type":"user","cwd":"/w/demo","timestamp":"2026-12-10T01:00:0{i}Z","message":{{"content":"turn {i}"}}}}"#
            ));
            lines.push('\n');
        }
        std::fs::write(&transcript, &lines).unwrap();

        let all = read_checked_with_roots(
            RunAgent::Claude,
            session_id,
            None,
            None,
            50,
            Some(&root),
            None,
            None,
        )
        .unwrap()
        .expect("session found");
        assert!(!all.reset);
        assert_eq!(all.messages.len(), 6);

        // Normal incremental read within limit -> reset = false.
        let inc = read_checked_with_roots(
            RunAgent::Claude,
            session_id,
            Some(&all.messages[3].id),
            None,
            10,
            Some(&root),
            None,
            None,
        )
        .unwrap()
        .unwrap();
        assert!(!inc.reset);
        assert_eq!(inc.messages.len(), 2);
        assert_eq!(inc.messages[0].text, "turn 5");
        assert_eq!(inc.messages[1].text, "turn 6");

        // Backlog exceeds limit -> jumps to latest `limit` messages and signals reset = true.
        let truncated = read_checked_with_roots(
            RunAgent::Claude,
            session_id,
            Some(&all.messages[0].id),
            None,
            2,
            Some(&root),
            None,
            None,
        )
        .unwrap()
        .unwrap();
        assert!(truncated.reset, "must signal reset when messages between cursor and tip were truncated");
        assert_eq!(truncated.messages.len(), 2);
        assert_eq!(truncated.messages[0].text, "turn 5");
        assert_eq!(truncated.messages[1].text, "turn 6");

        // Stale / mid-line cursor -> signals reset = true.
        let stale = read_checked_with_roots(
            RunAgent::Claude,
            session_id,
            Some("3:0"),
            None,
            2,
            Some(&root),
            None,
            None,
        )
        .unwrap()
        .unwrap();
        assert!(stale.reset, "must signal reset on mid-line / invalid cursor offset");
        assert_eq!(stale.messages.len(), 2);

        // Out-of-bounds cursor -> signals reset = true.
        let oob = read_checked_with_roots(
            RunAgent::Claude,
            session_id,
            Some("9999999:0"),
            None,
            2,
            Some(&root),
            None,
            None,
        )
        .unwrap()
        .unwrap();
        assert!(oob.reset, "must signal reset on out-of-bounds cursor");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn session_meta_cache_reuses_unchanged_and_invalidates_on_change() {
        let root = scratch();
        let path = root.join("11111111-1111-1111-1111-111111111111.jsonl");
        std::fs::write(&path, "abc").unwrap();

        let mut parses = 0usize;
        let first = cached_session_meta(&path, 1_000, 3, || {
            parses += 1;
            Some(LocalSession {
                agent: RunAgent::Claude,
                session_id: "11111111-1111-1111-1111-111111111111".into(),
                cwd: "/repo".into(),
                title: "first".into(),
                updated_at_ms: 1_000,
                open_elsewhere: false,
            })
        });
        assert_eq!(parses, 1);
        assert_eq!(first.as_ref().unwrap().title, "first");

        // Same (mtime_ms, len) hits cache without calling parse closure.
        let second = cached_session_meta(&path, 1_000, 3, || {
            parses += 1;
            None
        });
        assert_eq!(parses, 1);
        assert_eq!(second.as_ref().unwrap().title, "first");

        // Changed len invalidates and re-parses.
        let third = cached_session_meta(&path, 1_000, 10, || {
            parses += 1;
            Some(LocalSession {
                agent: RunAgent::Claude,
                session_id: "11111111-1111-1111-1111-111111111111".into(),
                cwd: "/repo".into(),
                title: "updated".into(),
                updated_at_ms: 1_000,
                open_elsewhere: false,
            })
        });
        assert_eq!(parses, 2);
        assert_eq!(third.as_ref().unwrap().title, "updated");

        let _ = std::fs::remove_dir_all(&root);
    }

    /// By hand, on a machine with sessions: `cargo test -p offdesk-machine this_machine -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn this_machines_sessions() {
        let started = std::time::Instant::now();
        let week = chrono::Utc::now().timestamp_millis() - 7 * 86_400_000;
        let sessions = list(week, 20, &[]);
        for session in &sessions {
            println!(
                "{:?} {} {} {:?} open_elsewhere={}",
                session.agent,
                session.session_id,
                session.cwd,
                session.title,
                session.open_elsewhere
            );
        }
        println!("{} in {:?}", sessions.len(), started.elapsed());
        if let Some(first) = sessions.first() {
            let read = read(first.agent, &first.session_id, None, 5)
                .unwrap()
                .unwrap();
            assert!(!read.is_empty());
        }
    }
}
