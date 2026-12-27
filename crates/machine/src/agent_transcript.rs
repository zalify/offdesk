//! The conversation of the coding agent in a terminal, read from the agent's own session
//! file (`HubToMachine::AgentTranscript`): Claude Code's
//! `~/.claude/projects/<folder>/<session>.jsonl`, found from `~/.claude/sessions/<pid>.json`,
//! and Codex's rollout, the one its process holds open. What the person and the agent
//! said, and each tool call in one line. Never tool output, thinking or the screen.
//!
//! Message ids are "<byte offset of the line>:<block>", so they only grow as the agent
//! appends, and `after` reads from that line on instead of the whole file.
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};

use offdesk_protocol::{
    AgentMessage, AgentMessageRole, LastSaid, PlanStatus, PlanStep, SessionUsageSummary,
    SwarmBoardPost, SwarmMemberInfo, SwarmMemberState, SwarmOverview, SwarmPlanThread,
    TranscriptQuestion, TranscriptQuestionOption,
};
use serde_json::Value;

use crate::codex_title::{find_named_descendants, open_files, Process};

/// Maximum `swarm/members.json` file size we will read from disk (256 KiB, matching Orca).
const MAX_SWARM_MEMBERS_BYTES: u64 = 256 * 1024;
/// Maximum `swarm/plan.json` file size we will read from disk (64 KiB).
const MAX_SWARM_PLAN_BYTES: u64 = 64 * 1024;
/// Maximum tail window read from `swarm/board.jsonl` (128 KiB).
const MAX_SWARM_BOARD_TAIL_BYTES: u64 = 128 * 1024;
/// Maximum number of recent board posts returned in `SwarmOverview::recent_posts`.
const MAX_SWARM_BOARD_POSTS: usize = 60;
/// Maximum number of plan threads returned in `SwarmOverview::threads`.
const MAX_SWARM_PLAN_THREADS: usize = 24;
/// Maximum character length for `SwarmOverview::title`.
const MAX_SWARM_TITLE_CHARS: usize = 160;
/// Maximum character length for `SwarmOverview::goal`.
const MAX_SWARM_GOAL_CHARS: usize = 240;
/// Maximum character length for `SwarmMemberInfo::task`.
const MAX_SWARM_TASK_CHARS: usize = 160;
/// Maximum character length for `SwarmBoardPost::text`.
const MAX_SWARM_BOARD_TEXT_CHARS: usize = 400;
/// Maximum character length for `SwarmMemberInfo::activity`.
const MAX_SWARM_WORKER_ACTIVITY_CHARS: usize = 120;
/// Maximum number of non-stopped workers whose transcripts are tail-read per poll.
const MAX_SWARM_ACTIVE_WORKERS_TAIL: usize = 12;
/// Maximum tail window read per worker transcript (16 KiB; <= 192 KiB total across 12 workers).
const MAX_SWARM_WORKER_TAIL_BYTES: u64 = 16 * 1024;

/// The most read from the end of a file when there's no `after`.
const TAIL_BYTES: u64 = 4 * 1024 * 1024;
/// How far back a conversation's history is read when `TAIL_BYTES` holds too few messages:
/// screenshots are megabytes each, so there it can be less than twenty.
const HISTORY_TAIL_BYTES: u64 = 64 * 1024 * 1024;
/// Initial progressive tail window for small `limit` polls (`limit <= 16`).
const INITIAL_SMALL_TAIL_BYTES: u64 = 256 * 1024;
/// Initial progressive tail window for full chat opens (`limit > 16`).
const INITIAL_FULL_TAIL_BYTES: u64 = 512 * 1024;
/// Where looking for the last message's time starts from; grows up to `TAIL_BYTES`.
const LAST_MESSAGE_TAIL_BYTES: u64 = 64 * 1024;
/// How far back what was last said is looked for once the time is known.
const LAST_SAID_TAIL_BYTES: u64 = 8 * LAST_MESSAGE_TAIL_BYTES;
/// The most read after `after` (a long gap: the rest comes on the next call).
const AFTER_BYTES: u64 = 8 * 1024 * 1024;
/// The most messages returned.
pub const MAX_MESSAGES: usize = 200;
const MAX_TEXT_CHARS: usize = 32_000;
const MAX_TOOL_CHARS: usize = 240;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Claude,
    Codex,
    Antigravity,
}

/// The session file of the agent running in the pane whose root process is
/// `pane_pid`, with an optional terminal OSC title hint to disambiguate
/// multiple managed-daemon Codex TUIs sharing one working directory.
pub fn locate_with_hint(
    pane_pid: u32,
    pane_title: Option<&str>,
    processes: &[Process],
) -> Option<(Format, PathBuf)> {
    if let [pid] = find_named_descendants(processes, pane_pid, "claude").as_slice() {
        let session = claude_session_id(*pid)?;
        return claude_transcript(&session).map(|path| (Format::Claude, path));
    }
    if let Some(path) =
        crate::codex_title::rollout_path_for_pane_with_hint(pane_pid, pane_title, processes)
    {
        return Some((Format::Codex, path));
    }
    for pid in ordered_agy_pids(processes, pane_pid) {
        let files = open_files(pid);
        if let Some(path) = agy_transcript_from_files(&files).filter(|p| p.is_file()) {
            return Some((Format::Antigravity, path));
        }
    }
    None
}

fn is_agy_process_name(name: &str) -> bool {
    matches!(name, "agy" | "agy.exe")
}

/// Rank all `agy` descendants of `pane_pid` so the Swarm root / coordinator `agy`
/// process comes first:
/// 1. Processes with no other `agy` ancestor between them and `pane_pid`
/// 2. Shallowest parent-hop depth from `pane_pid`
/// 3. Oldest process (`start_time`, lowest non-zero preferred)
/// 4. Lowest PID (deterministic tie-breaker)
pub(crate) fn ordered_agy_pids(processes: &[Process], pane_pid: u32) -> Vec<u32> {
    let mut pids = find_named_descendants(processes, pane_pid, "agy");
    if pids.len() <= 1 {
        return pids;
    }
    let by_pid: HashMap<u32, &Process> = processes.iter().map(|p| (p.pid, p)).collect();
    let rank = |pid: u32| -> (bool, usize, u8, u64, u32) {
        let mut cur = pid;
        let mut depth = 0usize;
        let mut has_agy_ancestor = false;
        let mut visited = HashSet::new();
        while cur != pane_pid && visited.insert(cur) {
            let Some(parent) = by_pid.get(&cur).and_then(|p| p.parent) else {
                depth = usize::MAX;
                break;
            };
            depth = depth.saturating_add(1);
            if parent != pane_pid
                && by_pid
                    .get(&parent)
                    .is_some_and(|p| is_agy_process_name(&p.name))
            {
                has_agy_ancestor = true;
            }
            cur = parent;
        }
        let start = by_pid.get(&pid).map(|p| p.start_time).unwrap_or(0);
        let start_missing = u8::from(start == 0);
        (has_agy_ancestor, depth, start_missing, start, pid)
    };
    pids.sort_by_key(|&pid| rank(pid));
    pids
}

/// Pick the single shallowest / oldest root `agy` descendant under `pane_pid`.
pub(crate) fn pick_root_agy_pid(processes: &[Process], pane_pid: u32) -> Option<u32> {
    ordered_agy_pids(processes, pane_pid).into_iter().next()
}

/// Prefer Antigravity's untruncated `transcript_full.jsonl` when present, falling back to
/// the compact `transcript.jsonl` (which splices `<truncated N bytes>` into replies > 4 KB)
/// for older Antigravity versions or fixtures that only write `transcript.jsonl`.
pub(crate) fn agy_transcript_in_logs_dir(logs_dir: &Path) -> PathBuf {
    let full = logs_dir.join("transcript_full.jsonl");
    if full.is_file() {
        return full;
    }
    logs_dir.join("transcript.jsonl")
}

/// Parsed Swarm state from `<brain>/<root_id>/.system_generated/swarm/` plus
/// budget-capped live worker transcript tails.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AgySwarmState {
    pub members: Vec<SwarmMemberInfo>,
    pub overview: Option<SwarmOverview>,
}

/// Given an Antigravity transcript path
/// `.../brain/<root_id>/.system_generated/logs/transcript[_full].jsonl`,
/// return the sibling `.../brain/<root_id>/.system_generated/swarm` directory.
pub(crate) fn agy_swarm_dir(transcript_path: &Path) -> Option<PathBuf> {
    let logs_dir = transcript_path.parent()?;
    if logs_dir.file_name().and_then(|s| s.to_str()) != Some("logs") {
        return None;
    }
    let system_generated = logs_dir.parent()?;
    if system_generated.file_name().and_then(|s| s.to_str()) != Some(".system_generated") {
        return None;
    }
    Some(system_generated.join("swarm"))
}

/// Given an Antigravity transcript path
/// `.../brain/<root_id>/.system_generated/logs/transcript[_full].jsonl`,
/// return the sibling `.../brain/<root_id>/.system_generated/swarm/members.json` path.
pub(crate) fn agy_swarm_members_path(transcript_path: &Path) -> Option<PathBuf> {
    Some(agy_swarm_dir(transcript_path)?.join("members.json"))
}

/// Resolve `<brain>` from `<brain>/<root_id>/.system_generated/swarm`.
fn agy_brain_dir_from_swarm_dir(swarm_dir: &Path) -> Option<PathBuf> {
    let system_generated = swarm_dir.parent()?;
    let root_conv_dir = system_generated.parent()?;
    let brain_dir = root_conv_dir.parent()?;
    Some(brain_dir.to_path_buf())
}

/// Strictly validate that a Swarm worker `conversation_id` is a safe single path
/// component (`[A-Za-z0-9][A-Za-z0-9_-]{0,127}`, rejecting `/`, `\`, `..`, `.`, etc.).
pub(crate) fn is_safe_swarm_conversation_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.is_empty() || bytes.len() > 128 {
        return false;
    }
    if !bytes[0].is_ascii_alphanumeric() {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || *b == b'-' || *b == b'_')
}

/// Collapse runs of whitespace into single spaces and trim leading/trailing space.
fn collapse_whitespace(text: &str) -> String {
    let mut out = String::new();
    for word in text.split_whitespace() {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    out
}

/// Truncate `text` safely on a UTF-8 char boundary so the result has at most `max_chars`
/// Unicode scalar values (appending `…` when truncated).
fn truncate_chars(text: &str, max_chars: usize) -> String {
    if max_chars == 0 {
        return String::new();
    }
    let count = text.chars().count();
    if count <= max_chars {
        return text.to_string();
    }
    if max_chars == 1 {
        return "…".to_string();
    }
    let mut cut: String = text.chars().take(max_chars - 1).collect();
    let trimmed_len = cut.trim_end().len();
    cut.truncate(trimmed_len);
    cut.push('…');
    cut
}

/// Mask obvious Bearer tokens and API keys (`sk-...`, `ghp_...`, `github_pat_...`,
/// `AIza...`, `xoxb-...`, `Bearer ...`) before surfacing swarm text to clients.
pub(crate) fn mask_secrets(input: &str) -> String {
    const PREFIXES: &[(&str, usize)] = &[
        ("github_pat_", 8),
        ("sk-", 8),
        ("ghp_", 8),
        ("gho_", 8),
        ("ghu_", 8),
        ("ghs_", 8),
        ("ghr_", 8),
        ("AIza", 16),
        ("xoxb-", 8),
        ("xoxp-", 8),
        ("xoxs-", 8),
    ];

    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0usize;
    let mut prev_char: Option<char> = None;

    while i < len {
        let prev_is_boundary =
            prev_char.is_none_or(|c| !c.is_ascii_alphanumeric() && c != '_');
        if prev_is_boundary {
            // 1. `Bearer <token>` (case-insensitive)
            if i + 7 <= len
                && bytes[i..i + 6].eq_ignore_ascii_case(b"bearer")
                && matches!(bytes[i + 6], b' ' | b'\t')
            {
                let mut ws_end = i + 6;
                while ws_end < len && matches!(bytes[ws_end], b' ' | b'\t') {
                    ws_end += 1;
                }
                let mut tok_end = ws_end;
                while tok_end < len {
                    let ch = input[tok_end..].chars().next().unwrap();
                    if ch.is_whitespace()
                        || matches!(ch, '"' | '\'' | ',' | ';' | ')' | ']' | '}' | '>' | '`')
                    {
                        break;
                    }
                    tok_end += ch.len_utf8();
                }
                if tok_end.saturating_sub(ws_end) >= 4 {
                    out.push_str(&input[i..ws_end]);
                    out.push_str("[REDACTED]");
                    i = tok_end;
                    prev_char = Some(']');
                    continue;
                }
            }

            // 2. Known API key / token prefixes
            let mut matched_prefix = false;
            for &(prefix, min_suffix) in PREFIXES {
                if input[i..].starts_with(prefix) {
                    let mut tok_end = i + prefix.len();
                    while tok_end < len {
                        let b = bytes[tok_end];
                        if b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.') {
                            tok_end += 1;
                        } else {
                            break;
                        }
                    }
                    if tok_end - (i + prefix.len()) >= min_suffix {
                        out.push_str("[REDACTED]");
                        i = tok_end;
                        prev_char = Some(']');
                        matched_prefix = true;
                        break;
                    }
                }
            }
            if matched_prefix {
                continue;
            }
        }

        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
        prev_char = Some(ch);
    }

    out
}

fn sanitize_swarm_text(raw: &str, max_chars: usize) -> Option<String> {
    let masked = mask_secrets(raw);
    let collapsed = collapse_whitespace(&masked);
    if collapsed.is_empty() {
        return None;
    }
    Some(truncate_chars(&collapsed, max_chars))
}

fn read_swarm_members_root(
    members_path: &Path,
) -> Option<(Option<String>, serde_json::Map<String, Value>)> {
    let meta = std::fs::metadata(members_path).ok()?;
    if !meta.is_file() || meta.len() > MAX_SWARM_MEMBERS_BYTES {
        return None;
    }
    let text = std::fs::read_to_string(members_path).ok()?;
    let Value::Object(mut root) = serde_json::from_str::<Value>(&text).ok()? else {
        return None;
    };
    let title = root
        .get("title")
        .and_then(Value::as_str)
        .and_then(|s| sanitize_swarm_text(s, MAX_SWARM_TITLE_CHARS));
    let members_map = match root.remove("members")? {
        Value::Object(map) => map,
        _ => return None,
    };
    Some((title, members_map))
}

fn read_swarm_members_json(members_path: &Path) -> Option<serde_json::Map<String, Value>> {
    read_swarm_members_root(members_path).map(|(_, map)| map)
}

fn parse_swarm_members_map(members_map: serde_json::Map<String, Value>) -> Vec<SwarmMemberInfo> {
    let mut members = Vec::with_capacity(members_map.len());

    for (name, raw) in members_map {
        let Some(obj) = raw.as_object() else {
            continue;
        };
        if name == "coordinator"
            || obj
                .get("role")
                .and_then(Value::as_str)
                .is_some_and(|r| r == "coordinator")
        {
            continue;
        }
        let Some(conversation_id) = obj
            .get("conversation_id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let killed = obj.get("killed").and_then(Value::as_bool).unwrap_or(false);
        let phase = obj
            .get("phase")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_uppercase();
        let desired = obj
            .get("desired_state")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_uppercase();
        let wake_mode = obj
            .get("wake_mode")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        let state = if killed
            || matches!(phase.as_str(), "KILLED" | "STOPPED")
            || matches!(desired.as_str(), "KILLED" | "STOPPED")
        {
            SwarmMemberState::Stopped
        } else if matches!(
            wake_mode.as_str(),
            "mentions" | "anything" | "all" | "any"
        ) {
            SwarmMemberState::Idle
        } else {
            SwarmMemberState::Working
        };
        let non_empty_str = |key: &str| {
            obj.get(key)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        };
        let model = non_empty_str("applied_model")
            .or_else(|| non_empty_str("model"))
            .or_else(|| non_empty_str("desired_model"));

        members.push(SwarmMemberInfo {
            name,
            conversation_id: conversation_id.to_string(),
            model,
            state,
            task: None,
            activity: None,
            activity_at_ms: None,
        });
    }

    members.sort_by(|a, b| {
        let rank = |s: SwarmMemberState| match s {
            SwarmMemberState::Working => 0u8,
            SwarmMemberState::Idle => 1u8,
            SwarmMemberState::Stopped => 2u8,
        };
        rank(a.state)
            .cmp(&rank(b.state))
            .then_with(|| a.name.cmp(&b.name))
    });
    members
}

#[derive(Default)]
struct SwarmPlanData {
    goal_title: Option<String>,
    goal_line: Option<String>,
    threads: Vec<SwarmPlanThread>,
    tasks: HashMap<String, String>,
}

fn read_swarm_plan_json(plan_path: &Path) -> Option<SwarmPlanData> {
    let meta = std::fs::metadata(plan_path).ok()?;
    if !meta.is_file() || meta.len() > MAX_SWARM_PLAN_BYTES {
        return None;
    }
    let text = std::fs::read_to_string(plan_path).ok()?;
    let Value::Object(root) = serde_json::from_str::<Value>(&text).ok()? else {
        return None;
    };

    let mut data = SwarmPlanData::default();
    if let Some(goal) = root.get("goal") {
        match goal {
            Value::Object(obj) => {
                data.goal_title = obj
                    .get("title")
                    .and_then(Value::as_str)
                    .and_then(|s| sanitize_swarm_text(s, MAX_SWARM_TITLE_CHARS));
                data.goal_line = obj
                    .get("line")
                    .and_then(Value::as_str)
                    .and_then(|s| sanitize_swarm_text(s, MAX_SWARM_GOAL_CHARS));
            }
            Value::String(s) => {
                data.goal_line = sanitize_swarm_text(s, MAX_SWARM_GOAL_CHARS);
            }
            _ => {}
        }
    }

    if let Some(raw_threads) = root
        .get("threads")
        .or_else(|| root.get("steps"))
        .or_else(|| root.get("items"))
        .and_then(Value::as_array)
    {
        for raw_item in raw_threads {
            if data.threads.len() >= MAX_SWARM_PLAN_THREADS {
                break;
            }
            match raw_item {
                Value::String(s) => {
                    if let Some(title) = sanitize_swarm_text(s, MAX_SWARM_TASK_CHARS) {
                        data.threads.push(SwarmPlanThread {
                            title,
                            status: None,
                            owner: None,
                        });
                    }
                }
                Value::Object(obj) => {
                    let raw_title = obj
                        .get("title")
                        .or_else(|| obj.get("name"))
                        .or_else(|| obj.get("line"))
                        .or_else(|| obj.get("content"))
                        .or_else(|| obj.get("description"))
                        .and_then(Value::as_str);
                    let Some(title) =
                        raw_title.and_then(|s| sanitize_swarm_text(s, MAX_SWARM_TASK_CHARS))
                    else {
                        continue;
                    };
                    let status = obj
                        .get("status")
                        .or_else(|| obj.get("state"))
                        .and_then(Value::as_str)
                        .and_then(|s| sanitize_swarm_text(s, 32))
                        .or_else(|| {
                            obj.get("done").and_then(Value::as_bool).map(|done| {
                                if done {
                                    "done".to_string()
                                } else {
                                    "in_progress".to_string()
                                }
                            })
                        });
                    let owner = obj
                        .get("owner")
                        .or_else(|| obj.get("agent"))
                        .or_else(|| obj.get("assignee"))
                        .and_then(Value::as_str)
                        .and_then(|s| sanitize_swarm_text(s, 48));
                    data.threads.push(SwarmPlanThread {
                        title,
                        status,
                        owner,
                    });
                }
                _ => {}
            }
        }
    }

    if let Some(tasks_obj) = root.get("tasks").and_then(Value::as_object) {
        for (worker, raw_task) in tasks_obj {
            let task_str = match raw_task {
                Value::String(s) => Some(s.as_str()),
                Value::Object(obj) => obj
                    .get("line")
                    .or_else(|| obj.get("title"))
                    .or_else(|| obj.get("description"))
                    .and_then(Value::as_str),
                _ => None,
            };
            if let Some(clean) =
                task_str.and_then(|s| sanitize_swarm_text(s, MAX_SWARM_TASK_CHARS))
            {
                data.tasks.insert(worker.clone(), clean);
            }
        }
    }

    Some(data)
}

/// Tail-read at most `MAX_SWARM_BOARD_TAIL_BYTES` (128 KiB) from `swarm/board.jsonl`
/// and return up to `MAX_SWARM_BOARD_POSTS` (60) recent valid posts in oldest-to-newest
/// (newest-last) file order.
fn read_swarm_board_posts(board_path: &Path) -> Vec<SwarmBoardPost> {
    let Ok(mut file) = std::fs::File::open(board_path) else {
        return Vec::new();
    };
    let Ok(meta) = file.metadata() else {
        return Vec::new();
    };
    if !meta.is_file() || meta.len() == 0 {
        return Vec::new();
    }
    let len = meta.len();
    let start = len.saturating_sub(MAX_SWARM_BOARD_TAIL_BYTES);
    if file.seek(SeekFrom::Start(start)).is_err() {
        return Vec::new();
    }
    let to_read = len - start;
    let mut bytes = Vec::with_capacity(to_read as usize);
    if (&mut file).take(to_read).read_to_end(&mut bytes).is_err() {
        return Vec::new();
    }

    let slice = if start > 0 {
        // Safely drop the incomplete leading line when seeking into the middle of the file.
        match bytes.iter().position(|&b| b == b'\n') {
            Some(pos) => &bytes[pos + 1..],
            None => return Vec::new(),
        }
    } else {
        &bytes[..]
    };

    let mut posts = Vec::new();
    for line in slice.split(|&b| b == b'\n') {
        if line.is_empty() {
            continue;
        }
        let Ok(val) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
        let Some(seq) = val.get("seq").and_then(Value::as_u64) else {
            continue;
        };
        let Some(agent) = val
            .get("agent")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let Some(raw_text) = val.get("text").and_then(Value::as_str) else {
            continue;
        };
        let Some(text) = sanitize_swarm_text(raw_text, MAX_SWARM_BOARD_TEXT_CHARS) else {
            continue;
        };
        let time = val
            .get("time")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        posts.push(SwarmBoardPost {
            seq,
            agent: agent.to_string(),
            text,
            time,
        });
    }

    if posts.len() > MAX_SWARM_BOARD_POSTS {
        posts.drain(..posts.len() - MAX_SWARM_BOARD_POSTS);
    }
    posts
}

fn entry_timestamp_ms(value: &Value) -> Option<i64> {
    let raw = value.get("timestamp").or_else(|| value.get("created_at"))?;
    if let Some(s) = raw.as_str() {
        return chrono::DateTime::parse_from_rfc3339(s)
            .ok()
            .map(|dt| dt.timestamp_millis());
    }
    raw.as_i64()
        .map(|n| if n > 0 && n < 1_000_000_000_000 { n * 1000 } else { n })
}

fn summarize_agy_tool_call(name: &str, args: &Value) -> String {
    let base = tool_line(name, args);
    if base != name {
        return base;
    }
    let detail = [
        "toolSummary",
        "Description",
        "description",
        "action",
        "text",
        "Path",
        "path",
        "CommandLine",
        "command",
        "query",
    ]
    .iter()
    .find_map(|key| args.get(*key).and_then(Value::as_str))
    .and_then(|s| s.lines().map(str::trim).find(|l| !l.is_empty()));
    match detail {
        Some(d) => format!("{name}: {d}"),
        None => name.to_string(),
    }
}

fn extract_agy_worker_activity(value: &Value) -> Option<String> {
    let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
    let source = value.get("source").and_then(Value::as_str).unwrap_or("");

    if matches!(
        kind,
        "SYSTEM_MESSAGE" | "USER_INPUT" | "USER_SETTINGS_CHANGE" | "GENERIC" | "CHECKPOINT"
    ) {
        return None;
    }

    if kind == "PLANNER_RESPONSE" || source == "MODEL" {
        if let Some(calls) = value.get("tool_calls").and_then(Value::as_array) {
            for call in calls.iter().rev() {
                let Some(name) = call
                    .get("name")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                else {
                    continue;
                };
                let raw_args = call.get("args").unwrap_or(&Value::Null);
                let parsed_args = match raw_args {
                    Value::String(s) => serde_json::from_str::<Value>(s).unwrap_or(Value::Null),
                    other => other.clone(),
                };
                return Some(summarize_agy_tool_call(name, &parsed_args));
            }
        }
        if let Some(reply) = value
            .get("response")
            .or_else(|| value.get("content"))
            .and_then(Value::as_str)
        {
            if let Some(first_line) = reply.lines().map(str::trim).find(|l| !l.is_empty()) {
                return Some(first_line.to_string());
            }
        }
        if let Some(thought) = value
            .get("thinking")
            .or_else(|| value.get("thought"))
            .and_then(Value::as_str)
        {
            if let Some(first_line) = thought.lines().map(str::trim).find(|l| !l.is_empty()) {
                return Some(format!("Thinking: {first_line}"));
            }
        }
        return None;
    }

    // Fallback for structured tool step lines (e.g. RUN_COMMAND / VIEW_FILE / CODE_ACTION)
    if !kind.is_empty() {
        let detail = [
            "toolSummary",
            "summary",
            "command",
            "CommandLine",
            "path",
            "Path",
        ]
        .iter()
        .find_map(|key| value.get(*key).and_then(Value::as_str))
        .and_then(|s| s.lines().map(str::trim).find(|l| !l.is_empty()));
        if let Some(d) = detail {
            return Some(format!("{kind}: {d}"));
        }
    }

    None
}

/// Tail-read at most `MAX_SWARM_WORKER_TAIL_BYTES` (16 KiB) from a worker's
/// `<brain>/<conversation_id>/.system_generated/logs/transcript.jsonl` to extract
/// its latest meaningful activity string (`<= 120` chars) and timestamp (`activity_at_ms`).
fn read_worker_latest_activity(
    brain_dir: &Path,
    conversation_id: &str,
) -> Option<(String, Option<i64>)> {
    if !is_safe_swarm_conversation_id(conversation_id) {
        return None;
    }
    let logs_dir = brain_dir
        .join(conversation_id)
        .join(".system_generated")
        .join("logs");
    let compact = logs_dir.join("transcript.jsonl");
    let path = if compact.is_file() {
        compact
    } else {
        let full = logs_dir.join("transcript_full.jsonl");
        if full.is_file() {
            full
        } else {
            return None;
        }
    };

    let mut file = std::fs::File::open(&path).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.len() == 0 {
        return None;
    }
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64);

    let len = meta.len();
    let start = len.saturating_sub(MAX_SWARM_WORKER_TAIL_BYTES);
    file.seek(SeekFrom::Start(start)).ok()?;
    let to_read = len - start;
    let mut bytes = Vec::with_capacity(to_read as usize);
    (&mut file).take(to_read).read_to_end(&mut bytes).ok()?;

    let slice = if start > 0 {
        match bytes.iter().position(|&b| b == b'\n') {
            Some(pos) => &bytes[pos + 1..],
            None => return None,
        }
    } else {
        &bytes[..]
    };

    for line in slice.rsplit(|&b| b == b'\n') {
        if line.is_empty() {
            continue;
        }
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
        let Some(raw_activity) = extract_agy_worker_activity(&value) else {
            continue;
        };
        let Some(activity) = sanitize_swarm_text(&raw_activity, MAX_SWARM_WORKER_ACTIVITY_CHARS)
        else {
            continue;
        };
        let at_ms = entry_timestamp_ms(&value).or(mtime_ms);
        return Some((activity, at_ms));
    }

    None
}

/// Parse non-coordinator Swarm workers from a `swarm/members.json` file (capped at 256 KiB),
/// mirroring Orca's `readSwarmMembersFile` state classification:
/// - `stopped`: `killed == true` OR `phase`/`desired_state` in `["KILLED", "STOPPED"]`
/// - `idle`: `wake_mode` (lowercased) in `["mentions", "anything", "all", "any"]`
/// - `working`: otherwise
pub(crate) fn read_agy_swarm_members_file(members_path: &Path) -> Option<Vec<SwarmMemberInfo>> {
    let (_, members_map) = read_swarm_members_root(members_path)?;
    Some(parse_swarm_members_map(members_map))
}

/// Read full Swarm telemetry (`members.json` + optional `plan.json` + optional `board.jsonl`
/// tail + budget-capped live worker transcript tails) for an Antigravity transcript path.
/// Returns `None` when no valid `swarm/members.json` exists alongside the transcript.
pub fn read_agy_swarm_state(transcript_path: &Path) -> Option<AgySwarmState> {
    let swarm_dir = agy_swarm_dir(transcript_path)?;
    let (members_title, members_map) = read_swarm_members_root(&swarm_dir.join("members.json"))?;
    let mut members = parse_swarm_members_map(members_map);

    let plan = read_swarm_plan_json(&swarm_dir.join("plan.json"));
    let (plan_title, plan_goal, plan_threads, tasks) = match plan {
        Some(p) => (p.goal_title, p.goal_line, p.threads, p.tasks),
        None => (None, None, Vec::new(), HashMap::new()),
    };

    for member in &mut members {
        if let Some(task) = tasks.get(&member.name) {
            member.task = Some(task.clone());
        }
    }

    // Live worker activity (budget-capped: <= 12 non-stopped workers, Working first then Idle,
    // <= 16 KiB per worker => <= 192 KiB total).
    if let Some(brain_dir) = agy_brain_dir_from_swarm_dir(&swarm_dir) {
        let mut tail_budget_used = 0usize;
        for member in &mut members {
            if member.state == SwarmMemberState::Stopped {
                continue;
            }
            if tail_budget_used >= MAX_SWARM_ACTIVE_WORKERS_TAIL {
                break;
            }
            tail_budget_used += 1;
            if let Some((activity, activity_at_ms)) =
                read_worker_latest_activity(&brain_dir, &member.conversation_id)
            {
                member.activity = Some(activity);
                member.activity_at_ms = activity_at_ms;
            }
        }
    }

    let title = plan_title.or(members_title);
    let recent_posts = read_swarm_board_posts(&swarm_dir.join("board.jsonl"));
    let overview = if title.is_some()
        || plan_goal.is_some()
        || !plan_threads.is_empty()
        || !recent_posts.is_empty()
    {
        Some(SwarmOverview {
            title,
            goal: plan_goal,
            threads: plan_threads,
            recent_posts,
        })
    } else {
        None
    };

    Some(AgySwarmState { members, overview })
}

/// Read Swarm workers associated with an Antigravity transcript path.
/// Returns `None` when no valid `swarm/members.json` exists alongside the transcript.
pub fn read_agy_swarm_members(transcript_path: &Path) -> Option<Vec<SwarmMemberInfo>> {
    read_agy_swarm_state(transcript_path).map(|state| state.members)
}

/// Whether the Antigravity session at `transcript_path` currently has at least one
/// Swarm worker actively in `Working` state (lightweight: reads only `members.json`).
pub fn has_active_agy_swarm_workers(transcript_path: &Path) -> bool {
    let Some(members_path) = agy_swarm_members_path(transcript_path) else {
        return false;
    };
    read_agy_swarm_members_file(&members_path)
        .is_some_and(|members| members.iter().any(|m| m.state == SwarmMemberState::Working))
}

/// Disambiguate multiple open Antigravity conversation UUIDs using Swarm's
/// `<root>/brain/<uuid>/.system_generated/swarm/members.json` metadata.
///
/// In Swarm mode, a single `agy` process holds presence locks and SQLite DBs open
/// for both the coordinator and every spawned worker. The coordinator's brain
/// directory contains `.system_generated/swarm/members.json` listing the coordinator
/// and/or its workers.
fn disambiguate_agy_swarm_root(
    candidates: &[(PathBuf, String)],
    all_open_ids: &HashSet<String>,
) -> Option<(PathBuf, String)> {
    let mut strong_matches: Vec<(PathBuf, String)> = Vec::new();
    let mut weak_matches: Vec<(PathBuf, String)> = Vec::new();

    let push_unique = |list: &mut Vec<(PathBuf, String)>, item: (PathBuf, String)| {
        if !list.contains(&item) {
            list.push(item);
        }
    };

    for (root_dir, id) in candidates {
        let members_path = root_dir
            .join("brain")
            .join(id)
            .join(".system_generated")
            .join("swarm")
            .join("members.json");
        let Some(members_map) = read_swarm_members_json(&members_path) else {
            continue;
        };

        let mut explicit_coordinator: Option<String> = None;
        let mut lists_other_open_candidate = false;
        let mut has_any_member_id = false;

        for (name, raw) in &members_map {
            let Some(obj) = raw.as_object() else {
                continue;
            };
            let is_coordinator = name == "coordinator"
                || obj
                    .get("role")
                    .and_then(Value::as_str)
                    .is_some_and(|r| r == "coordinator");
            let conv_id = obj
                .get("conversation_id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty() && uuid::Uuid::parse_str(s).is_ok());

            if let Some(cid) = conv_id {
                has_any_member_id = true;
                if is_coordinator {
                    explicit_coordinator = Some(cid.to_string());
                } else if cid != id && all_open_ids.contains(cid) {
                    lists_other_open_candidate = true;
                }
            }
        }

        if let Some(coord_id) = explicit_coordinator {
            if lists_other_open_candidate || coord_id == *id || all_open_ids.contains(&coord_id) {
                push_unique(&mut strong_matches, (root_dir.clone(), coord_id));
            } else {
                push_unique(&mut weak_matches, (root_dir.clone(), coord_id));
            }
        } else if lists_other_open_candidate {
            push_unique(&mut strong_matches, (root_dir.clone(), id.clone()));
        } else if has_any_member_id || !members_map.is_empty() {
            push_unique(&mut weak_matches, (root_dir.clone(), id.clone()));
        }
    }

    if strong_matches.len() == 1 {
        return strong_matches.into_iter().next();
    }
    if strong_matches.is_empty() && weak_matches.len() == 1 {
        return weak_matches.into_iter().next();
    }
    None
}

/// Resolve an Antigravity CLI `(antigravity_cli_root, conversation_uuid)` pair from a
/// process's open presence locks (`.../antigravity-cli/presence/<uuid>.lock`) or, when no
/// presence lock is open, its open conversation SQLite handles
/// (`.../antigravity-cli/conversations/<uuid>.db{,-wal,-shm}`).
///
/// When multiple conversation UUIDs are open simultaneously (standard in Antigravity Swarm
/// mode where the coordinator process holds both its own and worker files open), consults
/// `<root>/brain/<uuid>/.system_generated/swarm/members.json` to identify the Swarm root
/// coordinator unambiguously.
pub(crate) fn agy_conversation_root_from_files(files: &[PathBuf]) -> Option<(PathBuf, String)> {
    let mut from_presence: Vec<(PathBuf, String)> = Vec::new();
    let mut from_conversations: Vec<(PathBuf, String)> = Vec::new();
    let mut all_open_ids: HashSet<String> = HashSet::new();

    for path in files {
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some(parent_dir) = path.parent() else {
            continue;
        };
        let Some(parent_name) = parent_dir.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some(root_dir) = parent_dir.parent() else {
            continue;
        };
        if root_dir.file_name().and_then(|s| s.to_str()) != Some("antigravity-cli") {
            continue;
        }

        let (id, is_presence) = match parent_name {
            "presence" => match name.strip_suffix(".lock") {
                Some(id) => (id, true),
                None => continue,
            },
            "conversations" => match name
                .strip_suffix(".db")
                .or_else(|| name.strip_suffix(".db-wal"))
                .or_else(|| name.strip_suffix(".db-shm"))
            {
                Some(id) => (id, false),
                None => continue,
            },
            _ => continue,
        };

        if uuid::Uuid::parse_str(id).is_err() {
            continue;
        }

        all_open_ids.insert(id.to_string());
        let candidate = (root_dir.to_path_buf(), id.to_string());
        let list = if is_presence {
            &mut from_presence
        } else {
            &mut from_conversations
        };
        if !list.contains(&candidate) {
            list.push(candidate);
        }
    }

    let candidates = if !from_presence.is_empty() {
        from_presence
    } else {
        from_conversations
    };

    match candidates.len() {
        0 => None,
        1 => candidates.into_iter().next(),
        _ => disambiguate_agy_swarm_root(&candidates, &all_open_ids),
    }
}

/// Resolve an Antigravity CLI transcript file from a process's open presence lock
/// (`.../antigravity-cli/presence/<uuid>.lock`) or, when no presence lock is open,
/// its open conversation SQLite handle (`.../antigravity-cli/conversations/<uuid>.db{,-wal,-shm}`),
/// mapping to `.../antigravity-cli/brain/<uuid>/.system_generated/logs/transcript_full.jsonl`
/// (falling back to `transcript.jsonl` when `transcript_full.jsonl` is absent).
///
/// Supports Swarm mode where multiple presence/conversation files are open by
/// disambiguating to the Swarm coordinator via `swarm/members.json`.
pub(crate) fn agy_transcript_from_files(files: &[PathBuf]) -> Option<PathBuf> {
    let (root_dir, id) = agy_conversation_root_from_files(files)?;
    let logs_dir = root_dir
        .join("brain")
        .join(&id)
        .join(".system_generated")
        .join("logs");
    Some(agy_transcript_in_logs_dir(&logs_dir))
}

pub(crate) fn claude_home() -> Option<PathBuf> {
    match std::env::var("CLAUDE_CONFIG_DIR") {
        Ok(dir) if !dir.is_empty() => Some(PathBuf::from(dir)),
        _ => dirs::home_dir().map(|home| home.join(".claude")),
    }
}

/// The session a Claude Code process is in now (it changes on /clear and /resume).
fn claude_session_id(pid: u32) -> Option<String> {
    let path = claude_home()?.join("sessions").join(format!("{pid}.json"));
    let value: Value = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
    let id = value.get("sessionId")?.as_str()?;
    is_session_id(id).then(|| id.to_string())
}

fn is_session_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// `<session>.jsonl` in whichever project folder Claude Code keeps it.
pub(crate) fn claude_transcript(session: &str) -> Option<PathBuf> {
    let projects = claude_home()?.join("projects");
    let name = format!("{session}.jsonl");
    std::fs::read_dir(projects)
        .ok()?
        .flatten()
        .map(|entry| entry.path().join(&name))
        .find(|path| path.is_file())
}

/// Messages from `path`: after `after`, or the last ones; at most `limit`.
pub fn read(
    format: Format,
    path: &Path,
    after: Option<&str>,
    limit: usize,
) -> std::io::Result<Vec<AgentMessage>> {
    read_with_usage(format, path, after, limit).map(|(messages, _)| messages)
}

/// The end of a conversation, as lists show it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LastMessage {
    pub at_ms: i64,
    /// What the person or the agent said last; tool calls don't count.
    pub said: Option<LastSaid>,
}

/// What Claude Code writes as the person's message although nobody said it: the summary it
/// goes on from when its context is full, and the mark of a stopped turn.
const CLAUDE_USER_NOTES: [&str; 2] = [
    "This session is being continued from a previous conversation",
    "[Request interrupted by user",
];

/// One line of `text`, cut to what a list shows.
fn said(message: &AgentMessage) -> Option<LastSaid> {
    let from_the_agent_itself = message.role == AgentMessageRole::User
        && CLAUDE_USER_NOTES
            .iter()
            .any(|note| message.text.trim_start().starts_with(note));
    if message.role == AgentMessageRole::Tool || from_the_agent_itself {
        return None;
    }
    let mut text = String::new();
    let mut chars = 0;
    for word in message.text.split_whitespace() {
        if chars > 0 {
            text.push(' ');
            chars += 1;
        }
        let room = offdesk_protocol::LAST_SAID_MAX_CHARS.saturating_sub(chars);
        let length = word.chars().count();
        if length > room {
            text.extend(word.chars().take(room));
            break;
        }
        text.push_str(word);
        chars += length;
    }
    let text = text.trim_end();
    (!text.is_empty()).then(|| LastSaid {
        role: message.role,
        text: text.to_string(),
    })
}

/// The last message in `path`, with the time it was written: the message's own time. The file's mtime
/// won't do, since agents also write to it without a message (on resume, a new title).
/// Reads back from the end only as far as it needs to.
pub fn last_message(format: Format, path: &Path) -> std::io::Result<Option<LastMessage>> {
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    let mut window = LAST_MESSAGE_TAIL_BYTES;
    loop {
        let start = len.saturating_sub(window);
        file.seek(SeekFrom::Start(start))?;
        let mut bytes = Vec::new();
        (&mut file).take(window).read_to_end(&mut bytes)?;
        let messages = parse(format, &bytes, start, start > 0);
        let latest = messages.iter().filter_map(|message| message.at_ms).max();
        let said = messages.iter().rev().find_map(said);
        // The time is always at the end; behind a long run of tool calls, look a bit further
        // back for the words, but not on every poll through the whole file
        let enough = said.is_some() || window >= LAST_SAID_TAIL_BYTES;
        if (latest.is_some() && enough) || start == 0 || window >= TAIL_BYTES {
            return Ok(latest.map(|at_ms| LastMessage { at_ms, said }));
        }
        window = (window * 8).min(TAIL_BYTES);
    }
}

/// One rewound byte range `[cut_offset, file_len_at_rewind)` in an Antigravity
/// `transcript.jsonl` file. Antigravity keeps `transcript.jsonl` append-only when
/// rewinding, so we filter out abandoned ranges without mutating `agy`'s own log file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct AgyRewindCutoff {
    pub cut_offset: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cut_step_index: Option<u64>,
    pub file_len_at_rewind: u64,
}

static AGY_REWIND_CUTOFFS: OnceLock<RwLock<HashMap<PathBuf, Vec<AgyRewindCutoff>>>> =
    OnceLock::new();

fn agy_rewind_store_path() -> Option<PathBuf> {
    if let Ok(path) = std::env::var("OFFDESK_AGY_REWINDS_PATH") {
        let trimmed = path.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }
    dirs::home_dir().map(|home| home.join(".offdesk").join("agy-rewinds.json"))
}

fn agy_rewind_store() -> &'static RwLock<HashMap<PathBuf, Vec<AgyRewindCutoff>>> {
    AGY_REWIND_CUTOFFS.get_or_init(|| {
        let loaded = agy_rewind_store_path()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|raw| serde_json::from_str::<HashMap<PathBuf, Vec<AgyRewindCutoff>>>(&raw).ok())
            .unwrap_or_default();
        RwLock::new(loaded)
    })
}

fn persist_agy_rewind_store(map: &HashMap<PathBuf, Vec<AgyRewindCutoff>>) {
    let Some(path) = agy_rewind_store_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let Ok(bytes) = serde_json::to_vec(map) else {
        return;
    };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, bytes).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
    }
}

/// Record that `path` was rewound back to `cut_offset` when its byte length was
/// `file_len_at_rewind`. Repeated rewinds on the same file merge overlapping ranges.
pub fn record_agy_rewind_cutoff(
    path: &Path,
    cut_offset: u64,
    cut_step_index: Option<u64>,
    file_len_at_rewind: u64,
) {
    if file_len_at_rewind <= cut_offset {
        return;
    }
    let store = agy_rewind_store();
    let Ok(mut guard) = store.write() else {
        return;
    };
    let list = guard.entry(path.to_path_buf()).or_default();
    list.push(AgyRewindCutoff {
        cut_offset,
        cut_step_index,
        file_len_at_rewind,
    });
    list.sort_by_key(|c| (c.cut_offset, c.file_len_at_rewind));
    let mut merged: Vec<AgyRewindCutoff> = Vec::with_capacity(list.len());
    for item in list.drain(..) {
        if let Some(last) = merged.last_mut() {
            if item.cut_offset <= last.file_len_at_rewind {
                if item.file_len_at_rewind > last.file_len_at_rewind {
                    last.file_len_at_rewind = item.file_len_at_rewind;
                }
                if last.cut_step_index.is_none() {
                    last.cut_step_index = item.cut_step_index;
                }
                continue;
            }
        }
        merged.push(item);
    }
    *list = merged;
    // Cap total tracked paths so the sidecar file stays tiny.
    if guard.len() > 256 {
        let drop_keys: Vec<PathBuf> = guard
            .keys()
            .filter(|p| !p.exists())
            .cloned()
            .collect();
        for k in drop_keys {
            guard.remove(&k);
        }
    }
    persist_agy_rewind_store(&guard);
}

pub fn agy_rewind_cutoffs(path: &Path) -> Vec<AgyRewindCutoff> {
    let store = agy_rewind_store();
    store
        .read()
        .ok()
        .and_then(|g| g.get(path).cloned())
        .unwrap_or_default()
}

/// The stretches of a session file that were recalled and aren't part of it any more.
fn rewind_cutoffs(format: Format, path: &Path) -> Vec<AgyRewindCutoff> {
    if format == Format::Antigravity {
        agy_rewind_cutoffs(path)
    } else {
        Vec::new()
    }
}

pub(crate) fn offset_in_cutoffs(offset: u64, cutoffs: &[AgyRewindCutoff]) -> bool {
    cutoffs
        .iter()
        .any(|c| offset >= c.cut_offset && offset < c.file_len_at_rewind)
}

/// Result of reading a byte slice from a transcript file.
#[derive(Debug, Clone)]
pub struct IncrementalRead {
    pub messages: Vec<AgentMessage>,
    pub usage: Option<SessionUsageSummary>,
    /// Next byte offset in the file (aligned to the last complete `\n` consumed).
    pub next_offset: u64,
    /// Number of bytes actually read from disk in this call.
    pub bytes_read: u64,
    /// Lowest / highest Antigravity `step_index` observed in this read (if any),
    /// used by `TranscriptWatcher` to detect manual `/rewind` branch resets.
    pub min_agy_step: Option<u64>,
    pub max_agy_step: Option<u64>,
}

/// Seek directly to `start_offset` and read at most `max_bytes` of newly appended data,
/// parsing only complete `\n`-terminated JSONL lines. Never re-reads bytes prior to
/// `start_offset`.
pub fn read_incremental(
    format: Format,
    path: &Path,
    start_offset: u64,
    max_bytes: u64,
    limit: usize,
) -> std::io::Result<IncrementalRead> {
    let limit = limit.clamp(1, MAX_MESSAGES);
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    if start_offset >= len || max_bytes == 0 {
        return Ok(IncrementalRead {
            messages: Vec::new(),
            usage: None,
            next_offset: start_offset.min(len),
            bytes_read: 0,
            min_agy_step: None,
            max_agy_step: None,
        });
    }

    let to_read = (len - start_offset).min(max_bytes);
    file.seek(SeekFrom::Start(start_offset))?;
    let mut bytes = Vec::with_capacity(to_read.min(256 * 1024) as usize);
    (&mut file).take(to_read).read_to_end(&mut bytes)?;
    let mut bytes_read = bytes.len() as u64;

    let Some(last_nl) = bytes.iter().rposition(|b| *b == b'\n') else {
        // If we hit EOF without a newline, the trailing line is still being written:
        // keep `start_offset` unchanged so it is picked up once `\n` is flushed.
        if start_offset.saturating_add(bytes_read) >= len {
            return Ok(IncrementalRead {
                messages: Vec::new(),
                usage: None,
                next_offset: start_offset,
                bytes_read,
                min_agy_step: None,
                max_agy_step: None,
            });
        }
        // Single JSONL line exceeds `max_bytes` (e.g. an oversized base64 tool_result).
        // Scan forward in bounded chunks to find the line's terminating `\n` so the
        // tailer never stalls permanently at this offset.
        let mut cursor = start_offset.saturating_add(bytes_read);
        let mut buf = [0u8; 64 * 1024];
        while cursor < len {
            let n = file.read(&mut buf)?;
            if n == 0 {
                break;
            }
            bytes_read = bytes_read.saturating_add(n as u64);
            if let Some(rel) = buf[..n].iter().position(|b| *b == b'\n') {
                return Ok(IncrementalRead {
                    messages: Vec::new(),
                    usage: None,
                    next_offset: cursor.saturating_add(rel as u64 + 1),
                    bytes_read,
                    min_agy_step: None,
                    max_agy_step: None,
                });
            }
            cursor = cursor.saturating_add(n as u64);
        }
        return Ok(IncrementalRead {
            messages: Vec::new(),
            usage: None,
            next_offset: start_offset,
            bytes_read,
            min_agy_step: None,
            max_agy_step: None,
        });
    };

    let consumed = last_nl + 1;
    let slice = &bytes[..consumed];
    let cutoffs = rewind_cutoffs(format, path);
    let parsed = parse_with_usage_filtered(format, slice, start_offset, false, &cutoffs);
    let mut messages = parsed.messages;
    let mut usage = parsed.usage;
    // For Claude, incremental reads only scan a tail slice starting after byte 0.
    // Drop cumulative totals so clients never overwrite full-session totals with
    // a single-turn slice, while keeping live `model` and `context_*` fresh.
    if start_offset > 0 && matches!(format, Format::Claude) {
        if let Some(u) = usage.as_mut() {
            u.total_input_tokens = None;
            u.cache_read_tokens = None;
            u.total_output_tokens = None;
        }
    }
    if messages.len() > limit {
        messages.drain(..messages.len() - limit);
    }
    Ok(IncrementalRead {
        messages,
        usage,
        next_offset: start_offset.saturating_add(consumed as u64),
        bytes_read,
        min_agy_step: parsed.min_agy_step,
        max_agy_step: parsed.max_agy_step,
    })
}

/// What `read_progressive_tail` found. `start`: where in the file it began to read.
struct TailRead {
    messages: Vec<AgentMessage>,
    usage: Option<SessionUsageSummary>,
    start: u64,
    next_offset: u64,
    bytes_read: u64,
    min_agy_step: Option<u64>,
    max_agy_step: Option<u64>,
}

/// Read a progressive tail slice from `file` (starting at 256 KiB / 512 KiB and
/// expanding by 4× up to `TAIL_BYTES` only when fewer than `limit` messages or no
/// usage summary were found in the smaller window, and on to `HISTORY_TAIL_BYTES` only
/// when messages are still missing). Avoids reading and parsing 4 MiB
/// of giant tool_result/screenshot history on every chat open or background poll.
fn read_progressive_tail(
    format: Format,
    file: &mut std::fs::File,
    len: u64,
    limit: usize,
    cutoffs: &[AgyRewindCutoff],
) -> std::io::Result<TailRead> {
    let initial = if limit <= 16 {
        INITIAL_SMALL_TAIL_BYTES
    } else {
        INITIAL_FULL_TAIL_BYTES
    };
    // A short read (the sidebar's, every few seconds) stays cheap at TAIL_BYTES
    // as long as it found at least one message; if a giant >4 MiB tool/image or
    // rewound tail yielded ZERO messages, expand up to HISTORY_TAIL_BYTES rather
    // than falsely reporting an empty transcript.
    let base_max_window = if limit <= 16 {
        TAIL_BYTES
    } else {
        HISTORY_TAIL_BYTES
    };
    let mut window = initial.min(len).max(1);
    let mut bytes = Vec::new();
    let mut total_bytes_read: u64 = 0;

    loop {
        let start = len.saturating_sub(window);
        file.seek(SeekFrom::Start(start))?;
        bytes.clear();
        file.take(window).read_to_end(&mut bytes)?;
        total_bytes_read = total_bytes_read.saturating_add(bytes.len() as u64);

        let Some(last_nl) = bytes.iter().rposition(|b| *b == b'\n') else {
            if start == 0 || window >= HISTORY_TAIL_BYTES {
                return Ok(TailRead {
                    messages: Vec::new(),
                    usage: None,
                    start,
                    next_offset: start,
                    bytes_read: total_bytes_read,
                    min_agy_step: None,
                    max_agy_step: None,
                });
            }
            window = (window * 4).min(HISTORY_TAIL_BYTES).min(len);
            continue;
        };

        let consumed = last_nl + 1;
        let skip_first = start > 0;
        let slice = &bytes[..consumed];
        let parsed = parse_with_usage_filtered(format, slice, start, skip_first, cutoffs);

        let effective_max = if parsed.messages.is_empty() {
            HISTORY_TAIL_BYTES
        } else {
            base_max_window
        };
        let has_enough_messages = parsed.messages.len() >= limit;
        let has_usage = parsed.usage.is_some();
        let far_enough = window >= effective_max || (has_enough_messages && window >= TAIL_BYTES);
        if (has_enough_messages && has_usage) || start == 0 || far_enough {
            let next_offset = start.saturating_add(consumed as u64);
            return Ok(TailRead {
                messages: parsed.messages,
                usage: parsed.usage,
                start,
                next_offset,
                bytes_read: total_bytes_read,
                min_agy_step: parsed.min_agy_step,
                max_agy_step: parsed.max_agy_step,
            });
        }

        window = (window * 4).min(effective_max).min(len);
    }
}

/// Read the tail of `path` (progressively up to `TAIL_BYTES`) and return the messages,
/// usage, and exact consumed byte offset for resuming incremental tailing (used on reset / rotation).
pub fn read_tail_with_offset(
    format: Format,
    path: &Path,
    limit: usize,
) -> std::io::Result<IncrementalRead> {
    let limit = limit.clamp(1, MAX_MESSAGES);
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    if len == 0 {
        return Ok(IncrementalRead {
            messages: Vec::new(),
            usage: None,
            next_offset: 0,
            bytes_read: 0,
            min_agy_step: None,
            max_agy_step: None,
        });
    }
    let cutoffs = rewind_cutoffs(format, path);
    let TailRead {
        mut messages,
        usage,
        next_offset,
        bytes_read,
        min_agy_step,
        max_agy_step,
        ..
    } = read_progressive_tail(format, &mut file, len, limit, &cutoffs)?;
    if messages.len() > limit {
        messages.drain(..messages.len() - limit);
    }
    Ok(IncrementalRead {
        messages,
        usage,
        next_offset,
        bytes_read,
        min_agy_step,
        max_agy_step,
    })
}

/// Result of a transcript read with optional `after` cursor validation.
#[derive(Debug, Clone)]
pub struct CheckedTranscriptRead {
    pub messages: Vec<AgentMessage>,
    pub usage: Option<SessionUsageSummary>,
    /// `true` when the caller's `after` cursor was stale (out of bounds, mid-line after
    /// switching files such as `transcript.jsonl` -> `transcript_full.jsonl`, or lagged by
    /// more than `limit` / `AFTER_BYTES`) and the returned window jumped to the live tail.
    pub reset: bool,
    /// Whether the file goes on before the first of `messages` (`AgentConversation::has_earlier`).
    pub has_earlier: Option<bool>,
    /// Observed Antigravity Swarm workers for this session (empty for non-Swarm sessions).
    pub swarm_members: Vec<SwarmMemberInfo>,
    /// Swarm-level overview (title, goal, recent board posts), if any.
    pub swarm_overview: Option<SwarmOverview>,
}

/// The last `limit` messages before `before`, for reading back through a conversation.
/// Screenshots are passed over, however many there are, until there is something to show.
pub fn read_before(
    format: Format,
    path: &Path,
    before: &str,
    limit: usize,
) -> std::io::Result<CheckedTranscriptRead> {
    let limit = limit.clamp(1, MAX_MESSAGES);
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    let Some((offset, block)) =
        parse_id(before).filter(|(offset, _)| *offset < len && is_line_boundary(&mut file, *offset))
    else {
        // Another file by now: its messages are not the ones before `before`
        return Ok(CheckedTranscriptRead {
            messages: Vec::new(),
            usage: None,
            reset: true,
            has_earlier: None,
            swarm_members: Vec::new(),
            swarm_overview: None,
        });
    };
    let mut end = offset;
    if block > 0 {
        // Earlier blocks of the same line
        file.seek(SeekFrom::Start(offset))?;
        let mut line = Vec::new();
        std::io::BufReader::new(&mut file)
            .read_until(b'\n', &mut line)?;
        end += line.len() as u64;
    }

    let cutoffs = rewind_cutoffs(format, path);
    let mut window = INITIAL_FULL_TAIL_BYTES;
    let mut bytes = Vec::new();
    loop {
        let start = end.saturating_sub(window);
        file.seek(SeekFrom::Start(start))?;
        bytes.clear();
        (&mut file).take(end - start).read_to_end(&mut bytes)?;
        let mut messages =
            parse_with_usage_filtered(format, &bytes, start, start > 0, &cutoffs).messages;
        messages.retain(|message| parse_id(&message.id).is_some_and(|id| id < (offset, block)));

        let widest = window >= HISTORY_TAIL_BYTES;
        if messages.len() >= limit || start == 0 || (widest && !messages.is_empty()) {
            let cut = messages.len().saturating_sub(limit);
            messages.drain(..cut);
            return Ok(CheckedTranscriptRead {
                messages,
                usage: None,
                reset: false,
                has_earlier: Some(cut > 0 || start > 0),
                swarm_members: Vec::new(),
                swarm_overview: None,
            });
        }
        if widest {
            // Nothing to show in all of it: go on before its first whole line
            let first_line = bytes.iter().position(|b| *b == b'\n').map(|i| i as u64 + 1);
            end = first_line
                .map(|n| start + n)
                .filter(|next| *next < end)
                .unwrap_or(start);
        } else {
            window = (window * 4).min(HISTORY_TAIL_BYTES);
        }
    }
}

/// A conversation's messages before `before`, else after `after`, else its last ones.
pub fn read_page(
    format: Format,
    path: &Path,
    after: Option<&str>,
    before: Option<&str>,
    limit: usize,
) -> std::io::Result<CheckedTranscriptRead> {
    match before {
        Some(before) => read_before(format, path, before, limit),
        None => read_with_usage_checked(format, path, after, limit),
    }
}

/// Returns `true` when `offset` sits cleanly at the start of a JSONL line in `file`.
/// Byte 0 is always a valid line boundary; any non-zero offset must be immediately
/// preceded by `\n`. A cursor produced by a different file (e.g. compact vs full
/// Antigravity transcript, or a rotated rollout) almost always fails this check.
fn is_line_boundary(file: &mut std::fs::File, offset: u64) -> bool {
    if offset == 0 {
        return true;
    }
    if file.seek(SeekFrom::Start(offset - 1)).is_err() {
        return false;
    }
    let mut prev = [0u8; 1];
    matches!(file.read_exact(&mut prev), Ok(())) && prev[0] == b'\n'
}

/// Messages plus live model / token / context-window usage summary from `path`,
/// along with whether the client's `after` cursor required a tail reset.
pub fn read_with_usage_checked(
    format: Format,
    path: &Path,
    after: Option<&str>,
    limit: usize,
) -> std::io::Result<CheckedTranscriptRead> {
    let limit = limit.clamp(1, MAX_MESSAGES);
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();

    let cutoffs = rewind_cutoffs(format, path);
    let requested_after = after.and_then(parse_id);
    let mut valid_after = requested_after.filter(|(offset, _)| {
        *offset < len
            && len.saturating_sub(*offset) <= AFTER_BYTES
            && !offset_in_cutoffs(*offset, &cutoffs)
            && is_line_boundary(&mut file, *offset)
    });
    let mut reset = requested_after.is_some() && valid_after.is_none();

    let (mut messages, mut usage, start) = if let Some((offset, _)) = valid_after {
        file.seek(SeekFrom::Start(offset))?;
        let mut bytes = Vec::new();
        (&mut file).take(AFTER_BYTES).read_to_end(&mut bytes)?;
        let parsed = parse_with_usage_filtered(format, &bytes, offset, false, &cutoffs);
        if format == Format::Antigravity && parsed.saw_agy_step_regression {
            // A manual `/rewind` occurred after `after`: re-read tail with reset so
            // abandoned turns prior to `after` are pruned cleanly.
            reset = true;
            valid_after = None;
            let tail = read_progressive_tail(format, &mut file, len, limit, &cutoffs)?;
            (tail.messages, tail.usage, tail.start)
        } else {
            (parsed.messages, parsed.usage, offset)
        }
    } else if len == 0 {
        (Vec::new(), None, 0)
    } else {
        let tail = read_progressive_tail(format, &mut file, len, limit, &cutoffs)?;
        (tail.messages, tail.usage, tail.start)
    };
    // For Claude, incremental `after` reads only scan the tail slice starting at
    // `after`'s byte offset (often just a single turn). Drop cumulative totals on
    // incremental reads so clients don't overwrite full-session totals with a
    // single-turn slice, while still keeping live `model` & `context_*` fresh.
    if valid_after.is_some() && matches!(format, Format::Claude) {
        if let Some(u) = usage.as_mut() {
            u.total_input_tokens = None;
            u.cache_read_tokens = None;
            u.total_output_tokens = None;
        }
    }
    let mut has_earlier = valid_after.is_none().then_some(start > 0);
    if let Some(after_id) = valid_after {
        messages.retain(|message| parse_id(&message.id).is_some_and(|id| id > after_id));
        if messages.len() > limit {
            // Always keep the LATEST `limit` messages right at the live tip rather than
            // truncating forward from an old cursor (which would strand Chat in the past
            // while Terminal continues live), and signal `reset: true` because earlier
            // messages in the gap were skipped.
            messages.drain(..messages.len() - limit);
            reset = true;
            has_earlier = Some(true);
        }
    } else if messages.len() > limit {
        messages.drain(..messages.len() - limit);
        has_earlier = Some(true);
    }
    let (swarm_members, swarm_overview) = if format == Format::Antigravity {
        read_agy_swarm_state(path)
            .map(|state| (state.members, state.overview))
            .unwrap_or_default()
    } else {
        (Vec::new(), None)
    };
    Ok(CheckedTranscriptRead {
        messages,
        usage,
        reset,
        has_earlier,
        swarm_members,
        swarm_overview,
    })
}

/// Messages plus live model / token / context-window usage summary from `path`.
pub fn read_with_usage(
    format: Format,
    path: &Path,
    after: Option<&str>,
    limit: usize,
) -> std::io::Result<(Vec<AgentMessage>, Option<SessionUsageSummary>)> {
    let checked = read_with_usage_checked(format, path, after, limit)?;
    Ok((checked.messages, checked.usage))
}

/// Look up `runtime.max_input_tokens` for a Claude model ID from Claude Code's local
/// model catalog cache (`~/.claude/cache/model-catalog/*-cc.json`), cached in memory.
fn claude_catalog_context_window(model: &str) -> Option<u64> {
    static CATALOG: std::sync::OnceLock<std::collections::HashMap<String, u64>> =
        std::sync::OnceLock::new();
    let map = CATALOG.get_or_init(|| {
        let mut out = std::collections::HashMap::new();
        let Some(home) = dirs::home_dir() else {
            return out;
        };
        let dir = home.join(".claude").join("cache").join("model-catalog");
        let Ok(entries) = std::fs::read_dir(&dir) else {
            return out;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            if !name_str.ends_with("-cc.json") {
                continue;
            }
            let Ok(raw) = std::fs::read_to_string(entry.path()) else {
                continue;
            };
            let Ok(root) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };
            let Some(models) = root.pointer("/catalog/config/models").and_then(Value::as_array) else {
                continue;
            };
            for m in models {
                let Some(id) = m.get("id").and_then(Value::as_str) else {
                    continue;
                };
                let Some(max_in) = m.pointer("/runtime/max_input_tokens").and_then(Value::as_u64) else {
                    continue;
                };
                if max_in > 0 {
                    out.insert(id.to_lowercase(), max_in);
                }
            }
        }
        out
    });
    map.get(&model.to_lowercase()).copied()
}

/// Built-in fallback context window for Claude models when the local catalog cache
/// is unavailable (e.g. fresh machine or unit tests).
pub fn known_claude_context_window(model: &str) -> Option<u64> {
    let lower = model.trim().to_lowercase();
    if lower.ends_with("[1m]") {
        return Some(1_000_000);
    }
    if lower.starts_with("claude-opus-5")
        || lower.starts_with("claude-opus-4-6")
        || lower.starts_with("claude-opus-4-7")
        || lower.starts_with("claude-opus-4-8")
        || lower.starts_with("claude-sonnet-5")
        || lower.starts_with("claude-sonnet-4-6")
        || lower.starts_with("claude-fable-5")
    {
        return Some(1_000_000);
    }
    if lower.starts_with("claude-") {
        return Some(200_000);
    }
    None
}

/// Resolve the effective context window for a Claude session:
/// 1) Local Claude Code model-catalog (`runtime.max_input_tokens`),
/// 2) Built-in model table (Opus 4.6+/5.x, Sonnet 4.6+/5.x, Fable 5.x -> 1M),
/// 3) Observed floor: if `observed_max > base`, bump to 1M (impossible to fit >200K in 200K).
pub fn claude_context_window(model: Option<&str>, observed_max: u64) -> u64 {
    let base = model
        .and_then(|m| claude_catalog_context_window(m).or_else(|| known_claude_context_window(m)))
        .unwrap_or(200_000);
    if observed_max > base {
        1_000_000
    } else {
        base
    }
}

/// The model a Claude `/model` switched to, from the line with its output ("Set model to
/// `Opus 5.6` and saved…"; an id it doesn't know is printed as is). None for anything
/// else, "Kept model as…" included.
fn claude_switched_model(entry: &Value) -> Option<String> {
    if entry.get("type").and_then(Value::as_str) != Some("user")
        || entry.get("isSidechain").and_then(Value::as_bool) == Some(true)
    {
        return None;
    }
    let output = entry
        .get("message")?
        .get("content")?
        .as_str()?
        .strip_prefix("<local-command-stdout>Set model to ")?;
    // Older versions set the name in bold (ESC[1m…ESC[22m) rather than in backticks
    let output = output.replace("\u{1b}[1m", "`").replace("\u{1b}[22m", "`");
    let name = match output.strip_prefix('`') {
        Some(quoted) => quoted.split('`').next()?,
        None => output.split(['\n', '<']).next()?.split(" and saved").next()?,
    };
    let name = name.split(" (").next()?.trim().to_ascii_lowercase();
    if name.starts_with("claude-") && !name.contains(char::is_whitespace) {
        return Some(name);
    }
    // "Opus 5.6" → claude-opus-5-6
    let (family, version) = name.split_once(' ')?;
    (family.chars().all(|c| c.is_ascii_alphabetic())
        && version.starts_with(|c: char| c.is_ascii_digit())
        && version.chars().all(|c| c.is_ascii_digit() || c == '.'))
    .then(|| format!("claude-{family}-{}", version.replace('.', "-")))
}

#[inline]
fn contains_subslice(haystack: &[u8], needle: &[u8]) -> bool {
    if needle.is_empty() {
        return true;
    }
    if haystack.len() < needle.len() {
        return false;
    }
    let first = needle[0];
    let rest = &needle[1..];
    let limit = haystack.len() - needle.len() + 1;
    let mut pos = 0usize;
    while pos < limit {
        let Some(rel) = haystack[pos..limit].iter().position(|&b| b == first) else {
            return false;
        };
        let idx = pos + rel;
        if haystack[idx + 1..idx + needle.len()] == *rest {
            return true;
        }
        pos = idx + 1;
    }
    false
}

/// Fast, zero-allocation byte pre-filter run BEFORE `serde_json::from_slice::<Value>`.
///
/// In long-running Agent sessions (250 MB–1.2 GB JSONL files), 85%–95% of bytes are
/// giant `tool_result` (Claude), `function_call_output` / `reasoning` (Codex), or
/// `COMMAND_STATUS` / `VIEW_FILE` / screenshot payloads (Antigravity) that neither
/// `parse` nor `extract_usage` ever emit. Skipping them before JSON DOM construction
/// avoids allocating multi-megabyte `serde_json::Value` trees per read.
#[inline]
fn line_may_be_relevant(format: Format, line: &[u8]) -> bool {
    if line.is_empty() {
        return false;
    }
    match format {
        Format::Claude => {
            let has_assistant = contains_subslice(line, b"\"assistant\"");
            if has_assistant {
                return true;
            }
            if !contains_subslice(line, b"\"user\"") {
                return false;
            }
            // Claude user turns containing `"tool_result"` are always discarded by
            // `claude_entries_rich`, except `/model` stdout lines ("Set model to ").
            if contains_subslice(line, b"\"tool_result\"")
                && !contains_subslice(line, b"Set model to ")
            {
                return false;
            }
            true
        }
        Format::Codex => {
            // Exact quoted JSON strings never match `"function_call_output"` or
            // `"custom_tool_call_output"`, eliminating multi-MB tool output lines.
            contains_subslice(line, b"\"message\"")
                || contains_subslice(line, b"\"function_call\"")
                || contains_subslice(line, b"\"custom_tool_call\"")
                || contains_subslice(line, b"\"local_shell_call\"")
                || contains_subslice(line, b"\"task_complete\"")
                || contains_subslice(line, b"\"token_count\"")
                || contains_subslice(line, b"\"turn_context\"")
                || contains_subslice(line, b"\"session_meta\"")
        }
        Format::Antigravity => {
            contains_subslice(line, b"\"USER")
                || contains_subslice(line, b"\"PLANNER_RESPONSE\"")
                || contains_subslice(line, b"\"GENERIC\"")
                || contains_subslice(line, b"\"model\"")
        }
    }
}

struct ClaudeTurnUsage {
    non_cached_input: u64,
    cache_read: u64,
    output: u64,
}

struct UsageAccumulator {
    summary: SessionUsageSummary,
    saw_any: bool,
    claude_turns: std::collections::HashMap<String, ClaudeTurnUsage>,
    claude_observed_max_ctx: u64,
}

impl UsageAccumulator {
    fn new() -> Self {
        Self {
            summary: SessionUsageSummary::default(),
            saw_any: false,
            claude_turns: std::collections::HashMap::new(),
            claude_observed_max_ctx: 0,
        }
    }

    fn ingest(&mut self, format: Format, value: &Value, line_offset: usize) {
        match format {
            Format::Claude => {
                // `/model` applies from the next turn: until that turn's own model is
                // written, this is the one the session runs
                if let Some(model) = claude_switched_model(value) {
                    self.summary.model = Some(model);
                    self.saw_any = true;
                    return;
                }
                if value.get("type").and_then(Value::as_str) != Some("assistant") {
                    return;
                }
                // Skip subagent / sidechain turns so they don't pollute main session model or context.
                if value.get("isSidechain").and_then(Value::as_bool) == Some(true) {
                    return;
                }
                let Some(msg) = value.get("message") else {
                    return;
                };
                if let Some(m) = msg.get("model").and_then(Value::as_str).map(str::trim) {
                    if !m.is_empty() && m != "<synthetic>" {
                        self.summary.model = Some(m.to_string());
                        self.saw_any = true;
                    }
                }
                if let Some(u) = msg.get("usage") {
                    let input = u.get("input_tokens").and_then(Value::as_u64).unwrap_or(0);
                    let cache_read = u
                        .get("cache_read_input_tokens")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                    let cache_create = u
                        .get("cache_creation_input_tokens")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                    let output = u.get("output_tokens").and_then(Value::as_u64).unwrap_or(0);
                    if input > 0 || cache_read > 0 || cache_create > 0 || output > 0 {
                        self.saw_any = true;
                        let ctx = input + cache_read + cache_create;
                        if ctx > 0 {
                            self.summary.context_tokens = Some(ctx);
                            self.claude_observed_max_ctx = self.claude_observed_max_ctx.max(ctx);
                        }
                        let turn_key = msg
                            .get("id")
                            .and_then(Value::as_str)
                            .or_else(|| value.get("requestId").and_then(Value::as_str))
                            .map(ToOwned::to_owned)
                            .unwrap_or_else(|| format!("line:{line_offset}"));
                        self.claude_turns.insert(
                            turn_key,
                            ClaudeTurnUsage {
                                non_cached_input: input + cache_create,
                                cache_read,
                                output,
                            },
                        );
                    }
                }
            }
            Format::Codex => {
                let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
                if kind == "turn_context" || kind == "session_meta" {
                    if let Some(m) = value
                        .get("payload")
                        .and_then(|p| p.get("model"))
                        .and_then(Value::as_str)
                    {
                        if !m.trim().is_empty() {
                            self.summary.model = Some(m.trim().to_string());
                            self.saw_any = true;
                        }
                    }
                } else if kind == "event_msg" {
                    let Some(payload) = value.get("payload") else {
                        return;
                    };
                    if payload.get("type").and_then(Value::as_str) != Some("token_count") {
                        return;
                    }
                    if let Some(info) = payload.get("info") {
                        if let Some(window) =
                            info.get("model_context_window").and_then(Value::as_u64)
                        {
                            if window > 0 {
                                self.summary.context_window = Some(window);
                                self.saw_any = true;
                            }
                        }
                        if let Some(last) = info.get("last_token_usage") {
                            let total = last
                                .get("total_tokens")
                                .and_then(Value::as_u64)
                                .unwrap_or_else(|| {
                                    last.get("input_tokens").and_then(Value::as_u64).unwrap_or(0)
                                        + last
                                            .get("output_tokens")
                                            .and_then(Value::as_u64)
                                            .unwrap_or(0)
                                });
                            if total > 0 {
                                self.summary.context_tokens = Some(total);
                                self.saw_any = true;
                            }
                        }
                        if let Some(totals) = info.get("total_token_usage") {
                            let cached = totals
                                .get("cached_input_tokens")
                                .and_then(Value::as_u64)
                                .unwrap_or(0);
                            if let Some(inp) = totals.get("input_tokens").and_then(Value::as_u64) {
                                self.summary.total_input_tokens = Some(inp.saturating_sub(cached));
                                self.saw_any = true;
                            }
                            if let Some(out) = totals.get("output_tokens").and_then(Value::as_u64) {
                                self.summary.total_output_tokens = Some(out);
                                self.saw_any = true;
                            }
                            if totals.get("cached_input_tokens").and_then(Value::as_u64).is_some() {
                                self.summary.cache_read_tokens = Some(cached);
                                self.saw_any = true;
                            }
                        }
                    }
                    if let Some(limits) = payload.get("rate_limits") {
                        if let Some(p) = limits.get("primary") {
                            if let Some(pct) = p.get("used_percent").and_then(Value::as_f64) {
                                self.summary.rate_limit_primary_percent = Some(pct);
                                self.saw_any = true;
                            }
                            if let Some(reset) = p.get("resets_at").and_then(Value::as_i64) {
                                self.summary.rate_limit_reset_at = Some(reset);
                            }
                        }
                        if let Some(s) = limits.get("secondary") {
                            if let Some(pct) = s.get("used_percent").and_then(Value::as_f64) {
                                self.summary.rate_limit_secondary_percent = Some(pct);
                                self.saw_any = true;
                            }
                        }
                    }
                }
            }
            Format::Antigravity => {
                if let Some(m) = value.get("model").and_then(Value::as_str) {
                    if !m.trim().is_empty() {
                        self.summary.model = Some(m.trim().to_string());
                        self.saw_any = true;
                    }
                }
            }
        }
    }

    fn finish(mut self, format: Format) -> Option<SessionUsageSummary> {
        if matches!(format, Format::Claude) && !self.claude_turns.is_empty() {
            let mut total_in = 0u64;
            let mut total_cache = 0u64;
            let mut total_out = 0u64;
            for t in self.claude_turns.values() {
                total_in = total_in.saturating_add(t.non_cached_input);
                total_cache = total_cache.saturating_add(t.cache_read);
                total_out = total_out.saturating_add(t.output);
            }
            self.summary.total_input_tokens = Some(total_in);
            self.summary.cache_read_tokens = Some(total_cache);
            self.summary.total_output_tokens = Some(total_out);
            if self.summary.context_tokens.is_some() {
                self.summary.context_window = Some(claude_context_window(
                    self.summary.model.as_deref(),
                    self.claude_observed_max_ctx,
                ));
            }
        }

        if let (Some(ctx), Some(window)) = (self.summary.context_tokens, self.summary.context_window)
        {
            if ctx > 0 && window > 0 {
                self.summary.context_percent = Some((ctx as f64) / (window as f64) * 100.0);
            }
        }

        self.saw_any.then_some(self.summary)
    }
}

/// Extract live model, context window occupancy, cumulative tokens, and rate-limit
/// percentages from a Claude Code or Codex JSONL transcript slice.
pub fn extract_usage(format: Format, bytes: &[u8], skip_first: bool) -> Option<SessionUsageSummary> {
    let mut acc = UsageAccumulator::new();
    let mut offset = 0usize;
    let mut first = true;

    while offset < bytes.len() {
        let (line, next_offset) = match bytes[offset..].iter().position(|b| *b == b'\n') {
            Some(rel) => (&bytes[offset..offset + rel], offset + rel + 1),
            None => (&bytes[offset..], bytes.len()),
        };
        let line_offset = offset;
        offset = next_offset;
        if std::mem::take(&mut first) && skip_first {
            continue;
        }
        if !line_may_be_relevant(format, line) {
            continue;
        }
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
        acc.ingest(format, &value, line_offset);
    }

    acc.finish(format)
}

fn parse_id(id: &str) -> Option<(u64, u32)> {
    let (offset, block) = id.split_once(':')?;
    Some((offset.parse().ok()?, block.parse().ok()?))
}

struct ParsedEntry {
    role: AgentMessageRole,
    text: String,
    tool_name: Option<String>,
    questions: Option<Vec<TranscriptQuestion>>,
    plan: Option<Vec<PlanStep>>,
}

impl ParsedEntry {
    fn text(role: AgentMessageRole, text: String) -> Self {
        Self {
            role,
            text,
            tool_name: None,
            questions: None,
            plan: None,
        }
    }

    fn tool(name: &str, text: String, questions: Option<Vec<TranscriptQuestion>>) -> Self {
        Self {
            role: AgentMessageRole::Tool,
            text,
            tool_name: Some(name.to_string()),
            questions,
            plan: None,
        }
    }

    /// A tool entry that also carries the agent's plan, when `input` holds one.
    fn tool_with_plan(name: &str, input: &Value) -> Self {
        let mut entry = Self::tool(name, tool_line(name, input), extract_questions(name, input));
        entry.plan = extract_plan(name, input);
        entry
    }
}

fn ingest_message_value(
    format: Format,
    value: &Value,
    at: u64,
    messages: &mut Vec<AgentMessage>,
) {
    if format == Format::Antigravity
        && value.get("type").and_then(Value::as_str) == Some("GENERIC")
        && value.get("status").and_then(Value::as_str) == Some("INVALID")
    {
        // Antigravity logs rejected tool calls (e.g. schema validation failure on
        // `ask_question`) as a PLANNER_RESPONSE followed immediately by a GENERIC
        // step with `status: "INVALID"`. Drop the rejected interactive question
        // card so the user never sees duplicate cards when the model retries.
        if messages.last().is_some_and(|m: &AgentMessage| {
            m.role == AgentMessageRole::Tool && m.questions.is_some()
        }) {
            messages.pop();
        }
        return;
    }
    let entries = match format {
        Format::Claude => claude_entries_rich(value),
        Format::Codex => codex_entries_rich(value),
        Format::Antigravity => antigravity_entries_rich(value),
    };
    if entries.is_empty() {
        return;
    }
    let at_ms = value
        .get("timestamp")
        .or_else(|| value.get("created_at"))
        .and_then(Value::as_str)
        .and_then(|time| chrono::DateTime::parse_from_rfc3339(time).ok())
        .map(|time| time.timestamp_millis());
    for (block, entry) in entries.into_iter().enumerate() {
        messages.push(AgentMessage {
            id: format!("{at}:{block}"),
            role: entry.role,
            text: entry.text,
            at_ms,
            tool_name: entry.tool_name,
            questions: entry.questions,
            plan: entry.plan,
        });
    }
}

struct FilteredParse {
    messages: Vec<AgentMessage>,
    usage: Option<SessionUsageSummary>,
    min_agy_step: Option<u64>,
    max_agy_step: Option<u64>,
    saw_agy_step_regression: bool,
}

fn parse_with_usage_filtered(
    format: Format,
    bytes: &[u8],
    base: u64,
    skip_first: bool,
    cutoffs: &[AgyRewindCutoff],
) -> FilteredParse {
    let mut messages = Vec::new();
    let mut msg_steps: Vec<Option<u64>> = Vec::new();
    let mut usage_acc = UsageAccumulator::new();
    let mut offset = 0usize;
    let mut first = true;
    let mut min_agy_step: Option<u64> = None;
    let mut max_agy_step: Option<u64> = None;
    let mut last_agy_step: Option<u64> = None;
    let mut saw_agy_step_regression = false;

    while offset < bytes.len() {
        let (line, next_offset, complete) = match bytes[offset..].iter().position(|b| *b == b'\n') {
            Some(rel) => (&bytes[offset..offset + rel], offset + rel + 1, true),
            None => (&bytes[offset..], bytes.len(), false),
        };
        let line_offset = offset;
        let at = base + line_offset as u64;
        offset = next_offset;
        if std::mem::take(&mut first) && skip_first {
            continue;
        }
        if format == Format::Antigravity && offset_in_cutoffs(at, cutoffs) {
            continue;
        }
        if !line_may_be_relevant(format, line) {
            continue;
        }
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
        if format == Format::Antigravity {
            if let Some(step) = value.get("step_index").and_then(Value::as_u64) {
                min_agy_step = Some(min_agy_step.map_or(step, |m| m.min(step)));
                max_agy_step = Some(max_agy_step.map_or(step, |m| m.max(step)));
                if last_agy_step.is_some_and(|prev| step <= prev) {
                    saw_agy_step_regression = true;
                    // Antigravity rewound to `step` and continued a new branch: drop
                    // any prior messages whose `step_index >= step`.
                    while msg_steps
                        .last()
                        .and_then(|s| *s)
                        .is_some_and(|s| s >= step)
                    {
                        msg_steps.pop();
                        messages.pop();
                    }
                }
                last_agy_step = Some(step);
            }
        }
        usage_acc.ingest(format, &value, line_offset);
        if complete {
            let before = messages.len();
            ingest_message_value(format, &value, at, &mut messages);
            if format == Format::Antigravity {
                let step = value.get("step_index").and_then(Value::as_u64);
                if messages.len() < before {
                    msg_steps.truncate(messages.len());
                } else {
                    for _ in before..messages.len() {
                        msg_steps.push(step);
                    }
                }
            }
        }
    }
    FilteredParse {
        messages,
        usage: usage_acc.finish(format),
        min_agy_step,
        max_agy_step,
        saw_agy_step_regression,
    }
}

/// Single-pass parser that extracts both transcript messages and live usage summary
/// in one `serde_json::from_slice` pass over only relevant JSONL lines.
#[allow(dead_code)]
pub fn parse_with_usage(
    format: Format,
    bytes: &[u8],
    base: u64,
    skip_first: bool,
) -> (Vec<AgentMessage>, Option<SessionUsageSummary>) {
    let parsed = parse_with_usage_filtered(format, bytes, base, skip_first, &[]);
    (parsed.messages, parsed.usage)
}

/// The messages in `bytes`, which start at `base` in the file. `skip_first`: it starts
/// mid-line (a tail), so the first line is cut and skipped. Only whole lines are read.
pub fn parse(format: Format, bytes: &[u8], base: u64, skip_first: bool) -> Vec<AgentMessage> {
    parse_with_usage_filtered(format, bytes, base, skip_first, &[]).messages
}

pub(crate) fn clip(text: &str, max: usize) -> String {
    let text = text.trim();
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut cut: String = text.chars().take(max).collect();
    cut.push('…');
    cut
}

/// Strip leading Offdesk Bot dossier/handoff/question/side-chat system wrappers
/// from a prompt or stored title so session lists display the actual ticket
/// title (e.g. `#160 ...`) or message summary instead of `[Offdesk] 你是 Bot「...」`.
pub(crate) fn strip_offdesk_system_prefix(raw: &str) -> String {
    let mut lines = raw
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .peekable();

    while let Some(&line) = lines.peek() {
        if is_offdesk_boilerplate_line(line) {
            lines.next();
            continue;
        }
        break;
    }

    let Some(first) = lines.next() else {
        return String::new();
    };

    unwrap_offdesk_envelope(first)
}

fn is_offdesk_boilerplate_line(line: &str) -> bool {
    let t = line.trim();
    if t.starts_with("[Offdesk] 你是 Bot")
        || t.starts_with("[Offdesk]你是 Bot")
        || t.starts_with("[Offdesk] 你的运行引擎已")
        || t.starts_with("[支线对话]")
        || t.starts_with("请简短确认，然后等待我的问题")
        || t.starts_with("Briefly confirm, then wait for my question")
        || t.starts_with("请先运行 offdesk dossier")
    {
        return true;
    }
    false
}

fn strip_delegation_tail(text: &str) -> &str {
    let mut out = text.trim();
    for marker in [
        "（验收标准：",
        "(验收标准：",
        "。这是队友发来的消息",
        "。这是用户发来的消息",
        "。这是队友的消息",
        "。这是用户的提问",
        "做完用 offdesk item review",
        "做完用 offdesk task review",
        "用 offdesk reply ",
    ] {
        if let Some(idx) = out.find(marker) {
            out = out[..idx].trim();
        }
    }
    out.trim_end_matches(['。', '.', '；', ';']).trim()
}

fn unwrap_offdesk_envelope(line: &str) -> String {
    let trimmed = line.trim();
    let Some(rest) = trimmed
        .strip_prefix("[Offdesk]")
        .map(str::trim_start)
    else {
        return trimmed.to_string();
    };

    // Handoff: `@handle 移交给你 #160：标题（验收标准：...）`
    if let Some(idx) = rest.find("移交给你") {
        let after = rest[idx + "移交给你".len()..].trim();
        let cleaned = strip_delegation_tail(after);
        if let Some(colon) = cleaned.find('：').or_else(|| cleaned.find(':')) {
            let num = cleaned[..colon].trim();
            let title = cleaned[colon + if cleaned[colon..].starts_with('：') { '：'.len_utf8() } else { 1 }..].trim();
            if !num.is_empty() && !title.is_empty() {
                return format!("{num} {title}");
            }
            if !title.is_empty() {
                return title.to_string();
            }
            if !num.is_empty() {
                return num.to_string();
            }
        }
        return cleaned.to_string();
    }

    // Question: `@handle 问你（消息 abcd1234）：正文...` or `@handle 问你：正文...`
    if let Some(idx) = rest.find("问你") {
        let after = rest[idx + "问你".len()..].trim();
        let body = if let Some(colon) = after.find('：').or_else(|| after.find(':')) {
            let sep_len = if after[colon..].starts_with('：') { '：'.len_utf8() } else { 1 };
            &after[colon + sep_len..]
        } else {
            after
        };
        return strip_delegation_tail(body).to_string();
    }

    // Reply: `@handle 回复了你的问题：正文`
    if let Some(idx) = rest.find("回复了你的问题") {
        let after = rest[idx + "回复了你的问题".len()..].trim();
        let body = after
            .strip_prefix('：')
            .or_else(|| after.strip_prefix(':'))
            .unwrap_or(after);
        return body.trim().to_string();
    }

    // Routine reminder: `定时提醒「名称」：正文`
    if let Some(after) = rest.strip_prefix("定时提醒") {
        let after = after.trim();
        if let Some(inner) = after.strip_prefix('「') {
            if let Some(end) = inner.find('」') {
                let name = inner[..end].trim();
                let body = inner[end + '」'.len_utf8()..]
                    .trim()
                    .trim_start_matches(['：', ':'])
                    .trim();
                if !name.is_empty() && !body.is_empty() {
                    return format!("{name} · {body}");
                }
                if !name.is_empty() {
                    return name.to_string();
                }
            }
        }
    }

    // Legacy owner prefixes: `[Offdesk] 主人：` / `[Offdesk] 用户：`
    for prefix in ["主人：", "主人:", "用户：", "用户:"] {
        if let Some(body) = rest.strip_prefix(prefix) {
            return body.trim().to_string();
        }
    }

    trimmed.to_string()
}

/// What a person typed, not what the agent's harness wrapped around it: slash-command
/// echoes, reminders and environment context all start with a tag.
fn said_by_person(text: &str) -> Option<String> {
    let text = text.trim();
    (!text.is_empty() && !text.starts_with('<') && !text.starts_with("# AGENTS.md"))
        .then(|| clip(text, MAX_TEXT_CHARS))
}

/// One line for a tool call: its name and what it works on.
fn tool_line(name: &str, input: &Value) -> String {
    let field = |key: &str| input.get(key).and_then(Value::as_str);
    let detail = match name {
        "Bash" | "shell" | "exec_command" | "local_shell" | "run_command" => field("command")
            .or(field("cmd"))
            .or(field("CommandLine"))
            .map(str::to_string)
            .or_else(|| {
                input.get("command").and_then(Value::as_array).map(|parts| {
                    parts
                        .iter()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join(" ")
                })
            }),
        "Read" | "Edit" | "Write" | "MultiEdit" | "NotebookEdit" | "read_file" | "edit_file"
        | "write_file" => field("file_path")
            .or(field("notebook_path"))
            .or(field("Path"))
            .map(str::to_string),
        "Grep" | "Glob" => field("pattern").map(str::to_string),
        "WebFetch" => field("url").map(str::to_string),
        "WebSearch" | "search_web" => field("query").map(str::to_string),
        "Task" | "Agent" => field("description").map(str::to_string),
        "AskUserQuestion" | "ask_question" => input
            .get("questions")
            .and_then(Value::as_array)
            .and_then(|qs| qs.first())
            .and_then(|q| q.get("question").and_then(Value::as_str))
            .map(str::to_string),
        _ => None,
    };
    let detail = detail
        .map(|detail| detail.lines().next().unwrap_or_default().trim().to_string())
        .filter(|d| !d.is_empty());
    clip(
        &match detail {
            Some(detail) => format!("{name}: {detail}"),
            None => name.to_string(),
        },
        MAX_TOOL_CHARS,
    )
}

fn plan_status(raw: Option<&str>) -> PlanStatus {
    match raw {
        Some("in_progress" | "inProgress" | "active") => PlanStatus::InProgress,
        Some("completed" | "complete" | "done") => PlanStatus::Completed,
        _ => PlanStatus::Pending,
    }
}

/// The plan of Claude `TodoWrite`, Codex `update_plan` or Antigravity `update_steps`.
fn extract_plan(name: &str, input: &Value) -> Option<Vec<PlanStep>> {
    let (list, title_keys): (Value, &[&str]) = match name {
        "TodoWrite" => (input.get("todos")?.clone(), &["content", "activeForm"]),
        "update_plan" => (input.get("plan")?.clone(), &["step"]),
        "update_steps" => (input.get("steps")?.clone(), &["title"]),
        _ => return None,
    };
    // Antigravity passes the list as a string holding JSON.
    let list = match list {
        Value::String(raw) => serde_json::from_str::<Value>(&raw).ok()?,
        other => other,
    };
    let steps: Vec<PlanStep> = list
        .as_array()?
        .iter()
        .filter_map(|item| {
            let title = title_keys
                .iter()
                .find_map(|key| item.get(*key).and_then(Value::as_str))
                .map(str::trim)
                .filter(|t| !t.is_empty())?;
            Some(PlanStep {
                title: clip(title, 200),
                status: plan_status(item.get("status").and_then(Value::as_str)),
            })
        })
        .collect();
    (!steps.is_empty()).then_some(steps)
}

/// Extract structured questions from Claude's `AskUserQuestion` or Antigravity's `ask_question`.
fn extract_questions(name: &str, input: &Value) -> Option<Vec<TranscriptQuestion>> {
    if !matches!(name, "AskUserQuestion" | "ask_question") {
        return None;
    }
    let parsed_array: Vec<Value>;
    let raw = match input.get("questions") {
        Some(Value::Array(arr)) => arr.as_slice(),
        Some(Value::String(s)) => {
            parsed_array = serde_json::from_str::<Vec<Value>>(s).ok()?;
            parsed_array.as_slice()
        }
        _ => return None,
    };
    let questions: Vec<TranscriptQuestion> = raw
        .iter()
        .filter_map(|q| {
            let question = q.get("question").and_then(Value::as_str)?.trim();
            if question.is_empty() {
                return None;
            }
            let header = q
                .get("header")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| clip(s, 120));
            let multi_select = q
                .get("multiSelect")
                .or_else(|| q.get("is_multi_select"))
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let options = q
                .get("options")
                .and_then(Value::as_array)
                .map(|opts| {
                    opts.iter()
                        .filter_map(|opt| match opt {
                            Value::String(label) => {
                                let label = label.trim();
                                (!label.is_empty()).then(|| TranscriptQuestionOption {
                                    label: clip(label, 240),
                                    description: None,
                                })
                            }
                            Value::Object(_) => {
                                let label = opt.get("label").and_then(Value::as_str)?.trim();
                                if label.is_empty() {
                                    return None;
                                }
                                let description = opt
                                    .get("description")
                                    .and_then(Value::as_str)
                                    .map(str::trim)
                                    .filter(|s| !s.is_empty())
                                    .map(|s| clip(s, 400));
                                Some(TranscriptQuestionOption {
                                    label: clip(label, 240),
                                    description,
                                })
                            }
                            _ => None,
                        })
                        .collect()
                })
                .unwrap_or_default();
            Some(TranscriptQuestion {
                question: clip(question, MAX_TEXT_CHARS),
                header,
                multi_select,
                options,
            })
        })
        .collect();
    (!questions.is_empty()).then_some(questions)
}

pub(crate) fn claude_entries(value: &Value) -> Vec<(AgentMessageRole, String)> {
    claude_entries_rich(value)
        .into_iter()
        .map(|entry| (entry.role, entry.text))
        .collect()
}

fn claude_entries_rich(value: &Value) -> Vec<ParsedEntry> {
    let kind = value.get("type").and_then(Value::as_str);
    if !matches!(kind, Some("user" | "assistant"))
        || value.get("isSidechain").and_then(Value::as_bool) == Some(true)
        || value.get("isMeta").and_then(Value::as_bool) == Some(true)
    {
        return Vec::new();
    }
    let Some(content) = value
        .get("message")
        .and_then(|message| message.get("content"))
    else {
        return Vec::new();
    };
    let mut entries = Vec::new();
    if kind == Some("user") {
        match content {
            Value::String(text) => entries
                .extend(said_by_person(text).map(|text| ParsedEntry::text(AgentMessageRole::User, text))),
            Value::Array(blocks) => {
                // A tool's result comes back as a user message: not the person's
                if blocks
                    .iter()
                    .any(|block| block.get("type").and_then(Value::as_str) == Some("tool_result"))
                {
                    return Vec::new();
                }
                let text: Vec<String> = blocks
                    .iter()
                    .filter_map(|block| match block.get("type").and_then(Value::as_str) {
                        Some("text") => block
                            .get("text")
                            .and_then(Value::as_str)
                            .and_then(said_by_person),
                        Some("image") => Some("[image]".to_string()),
                        _ => None,
                    })
                    .collect();
                if !text.is_empty() {
                    entries.push(ParsedEntry::text(AgentMessageRole::User, text.join("\n\n")));
                }
            }
            _ => {}
        }
        return entries;
    }
    for block in content.as_array().into_iter().flatten() {
        match block.get("type").and_then(Value::as_str) {
            Some("text") => {
                if let Some(text) = block
                    .get("text")
                    .and_then(Value::as_str)
                    .map(|text| clip(text, MAX_TEXT_CHARS))
                    .filter(|t| !t.is_empty())
                {
                    entries.push(ParsedEntry::text(AgentMessageRole::Agent, text));
                }
            }
            Some("tool_use") => {
                let name = block.get("name").and_then(Value::as_str).unwrap_or("tool");
                let input = block.get("input").unwrap_or(&Value::Null);
                entries.push(ParsedEntry::tool_with_plan(name, input));
            }
            _ => {}
        }
    }
    entries
}

pub(crate) fn codex_entries(value: &Value) -> Vec<(AgentMessageRole, String)> {
    codex_entries_rich(value)
        .into_iter()
        .map(|entry| (entry.role, entry.text))
        .collect()
}

fn extract_codex_error_message(error: Option<&Value>) -> Option<String> {
    let raw = match error? {
        Value::String(s) => s.trim(),
        Value::Object(map) => map.get("message").and_then(Value::as_str)?.trim(),
        _ => return None,
    };
    if raw.is_empty() {
        return None;
    }
    if let Ok(parsed) = serde_json::from_str::<Value>(raw) {
        if let Some(inner) = parsed
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(Value::as_str)
            .or_else(|| parsed.get("message").and_then(Value::as_str))
        {
            let trimmed = inner.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    Some(raw.to_string())
}

fn codex_entries_rich(value: &Value) -> Vec<ParsedEntry> {
    let Some(payload) = value.get("payload") else {
        return Vec::new();
    };
    if value.get("type").and_then(Value::as_str) == Some("event_msg") {
        // Surface Codex turn errors (e.g. HTTP 400 invalid model, quota, auth)
        // as an agent message so the chat UI displays the reason and exits "Thinking…".
        if payload.get("type").and_then(Value::as_str) == Some("task_complete") {
            if let Some(err_msg) = extract_codex_error_message(payload.get("error")) {
                return vec![ParsedEntry::text(
                    AgentMessageRole::Agent,
                    clip(&format!("⚠️ Codex error: {err_msg}"), MAX_TEXT_CHARS),
                )];
            }
        }
        return Vec::new();
    }
    if value.get("type").and_then(Value::as_str) != Some("response_item") {
        return Vec::new();
    }
    match payload.get("type").and_then(Value::as_str) {
        Some("message") => {
            let role = match payload.get("role").and_then(Value::as_str) {
                Some("user") => AgentMessageRole::User,
                Some("assistant") => AgentMessageRole::Agent,
                _ => return Vec::new(),
            };
            let text: Vec<String> = payload
                .get("content")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|block| block.get("text").and_then(Value::as_str))
                .filter_map(|text| {
                    if role == AgentMessageRole::User {
                        said_by_person(text)
                    } else {
                        Some(clip(text, MAX_TEXT_CHARS))
                    }
                })
                .filter(|text| !text.is_empty())
                .collect();
            if text.is_empty() {
                Vec::new()
            } else {
                vec![ParsedEntry::text(role, text.join("\n\n"))]
            }
        }
        Some("function_call") => {
            let name = payload
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("tool");
            let input = payload
                .get("arguments")
                .and_then(Value::as_str)
                .and_then(|arguments| serde_json::from_str::<Value>(arguments).ok())
                .unwrap_or(Value::Null);
            vec![ParsedEntry::tool_with_plan(name, &input)]
        }
        Some("custom_tool_call" | "local_shell_call") => {
            let name = payload
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("shell");
            let input = payload
                .get("input")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let first = input
                .lines()
                .map(str::trim)
                .find(|line| !line.is_empty() && !line.starts_with("//"));
            vec![ParsedEntry::tool(
                name,
                clip(
                    &match first {
                        Some(line) => format!("{name}: {line}"),
                        None => name.to_string(),
                    },
                    MAX_TOOL_CHARS,
                ),
                None,
            )]
        }
        _ => Vec::new(),
    }
}

/// The text inside `<USER_REQUEST>` of an agy user turn; the metadata and settings
/// blocks around it are not the person's. Without the wrapper, the text as is.
fn antigravity_user_request(text: &str) -> &str {
    const OPEN: &str = "<USER_REQUEST>";
    const CLOSE: &str = "</USER_REQUEST>";
    match text.split_once(OPEN) {
        Some((_, rest)) => rest.split_once(CLOSE).map_or(rest, |(inner, _)| inner).trim(),
        None => text,
    }
}

/// Extract the person's prompt text from an Antigravity `USER_INPUT` line (or `None`).
pub(crate) fn antigravity_user_text(value: &Value) -> Option<String> {
    let source = value.get("source").and_then(Value::as_str);
    let kind = value.get("type").and_then(Value::as_str);
    if matches!(source, Some("USER" | "USER_EXPLICIT")) || kind == Some("USER_INPUT") {
        return value
            .get("content")
            .or_else(|| value.get("text"))
            .and_then(Value::as_str)
            .map(antigravity_user_request)
            .and_then(said_by_person);
    }
    None
}

/// Antigravity CLI `transcript.jsonl` entries: user turns, planner responses, and tool calls.
fn antigravity_entries_rich(value: &Value) -> Vec<ParsedEntry> {
    let source = value.get("source").and_then(Value::as_str);
    let kind = value.get("type").and_then(Value::as_str);
    if matches!(source, Some("USER" | "USER_EXPLICIT")) || kind == Some("USER_INPUT") {
        let Some(text) = antigravity_user_text(value) else {
            return Vec::new();
        };
        return vec![ParsedEntry::text(AgentMessageRole::User, text)];
    }
    if source == Some("MODEL") && kind == Some("PLANNER_RESPONSE") {
        let mut entries = Vec::new();
        if let Some(text) = value
            .get("response")
            .or_else(|| value.get("content"))
            .and_then(Value::as_str)
            .map(|t| clip(t, MAX_TEXT_CHARS))
            .filter(|t| !t.is_empty())
        {
            entries.push(ParsedEntry::text(AgentMessageRole::Agent, text));
        }
        for call in value
            .get("tool_calls")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let name = call.get("name").and_then(Value::as_str).unwrap_or("tool");
            let raw_args = call.get("args").unwrap_or(&Value::Null);
            let parsed_args = match raw_args {
                Value::String(s) => serde_json::from_str::<Value>(s).unwrap_or(Value::Null),
                other => other.clone(),
            };
            entries.push(ParsedEntry::tool_with_plan(name, &parsed_args));
        }
        return entries;
    }
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(values: &[Value]) -> Vec<u8> {
        let mut bytes = Vec::new();
        for value in values {
            bytes.extend(serde_json::to_vec(value).unwrap());
            bytes.push(b'\n');
        }
        bytes
    }

    #[test]
    fn last_message_time_is_the_messages_own_not_the_files() {
        let dir = std::env::temp_dir().join(format!("offdesk-last-message-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("session.jsonl");
        let at = chrono::DateTime::parse_from_rfc3339("2026-11-19T10:00:00Z").unwrap().timestamp_millis();
        let said = serde_json::json!({"type": "user", "timestamp": "2026-11-19T10:00:00Z", "message": {"role": "user", "content": "Fix the login bug"}});
        // What a resume appends, more than the first window reads: the file is new, the message isn't
        let noise = serde_json::json!({"type": "permission-mode", "timestamp": "2026-12-22T07:23:38Z", "mode": "x".repeat(1000)});
        let mut values = vec![said];
        values.extend(std::iter::repeat_n(noise, 200));
        std::fs::write(&path, lines(&values)).unwrap();
        assert!(std::fs::metadata(&path).unwrap().len() > LAST_MESSAGE_TAIL_BYTES);
        assert_eq!(
            last_message(Format::Claude, &path).unwrap(),
            Some(LastMessage {
                at_ms: at,
                said: Some(LastSaid {
                    role: AgentMessageRole::User,
                    text: "Fix the login bug".into(),
                }),
            })
        );
        std::fs::write(&path, lines(&values[1..])).unwrap();
        assert_eq!(last_message(Format::Claude, &path).unwrap(), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn what_was_last_said_is_one_short_line_and_never_a_tool_call() {
        let message = |role, text: &str| AgentMessage {
            role,
            text: text.into(),
            ..serde_json::from_value(serde_json::json!({"id": "1:0", "role": "agent", "text": ""})).unwrap()
        };
        assert_eq!(said(&message(AgentMessageRole::Tool, "Bash: ls")), None);
        assert_eq!(said(&message(AgentMessageRole::Agent, " \n ")), None);
        for note in ["[Request interrupted by user for tool use]", "This session is being continued from a previous conversation that ran out of context. The summary"] {
            assert_eq!(said(&message(AgentMessageRole::User, note)), None);
        }
        assert_eq!(
            said(&message(AgentMessageRole::Agent, "Merged.\n\n- one\n- two ")).unwrap().text,
            "Merged. - one - two"
        );
        let max = offdesk_protocol::LAST_SAID_MAX_CHARS;
        for long in ["字".repeat(500), "word ".repeat(200)] {
            let text = said(&message(AgentMessageRole::User, &long)).unwrap().text;
            assert!(text.chars().count() <= max && text.chars().count() >= max - 1);
        }
    }

    #[test]
    fn claude_keeps_what_was_said_and_tool_calls_only() {
        let bytes = lines(&[
            serde_json::json!({"type": "permission-mode", "mode": "default"}),
            serde_json::json!({"type": "user", "timestamp": "2026-11-19T10:00:00Z", "message": {"role": "user", "content": "Fix the login bug"}}),
            serde_json::json!({"type": "user", "message": {"role": "user", "content": "<command-name>/clear</command-name>"}}),
            serde_json::json!({"type": "user", "isMeta": true, "message": {"role": "user", "content": "Caveat: …"}}),
            serde_json::json!({"type": "assistant", "message": {"role": "assistant", "content": [{"type": "thinking", "thinking": "secret"}]}}),
            serde_json::json!({"type": "assistant", "message": {"role": "assistant", "content": [{"type": "tool_use", "name": "Bash", "input": {"command": "git status\ngit diff"}}]}}),
            serde_json::json!({"type": "user", "message": {"role": "user", "content": [{"type": "tool_result", "content": "On branch main"}]}}),
            serde_json::json!({"type": "assistant", "isSidechain": true, "message": {"role": "assistant", "content": [{"type": "text", "text": "subagent"}]}}),
            serde_json::json!({"type": "assistant", "message": {"role": "assistant", "content": [{"type": "text", "text": "Fixed it."}]}}),
        ]);
        let messages = parse(Format::Claude, &bytes, 0, false);
        let said: Vec<_> = messages.iter().map(|m| (m.role, m.text.as_str())).collect();
        assert_eq!(
            said,
            vec![
                (AgentMessageRole::User, "Fix the login bug"),
                (AgentMessageRole::Tool, "Bash: git status"),
                (AgentMessageRole::Agent, "Fixed it."),
            ]
        );
        assert_eq!(
            messages[0].at_ms,
            Some(
                chrono::DateTime::parse_from_rfc3339("2026-11-19T10:00:00Z")
                    .unwrap()
                    .timestamp_millis()
            )
        );
    }

    #[test]
    fn codex_skips_instructions_and_environment() {
        let bytes = lines(&[
            serde_json::json!({"type": "session_meta", "payload": {}}),
            serde_json::json!({"type": "response_item", "payload": {"type": "message", "role": "developer", "content": [{"type": "input_text", "text": "rules"}]}}),
            serde_json::json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [
                {"type": "input_text", "text": "# AGENTS.md instructions\n…"}, {"type": "input_text", "text": "<environment_context>…"}]}}),
            serde_json::json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "Add a test"}]}}),
            serde_json::json!({"type": "response_item", "payload": {"type": "reasoning", "summary": []}}),
            serde_json::json!({"type": "response_item", "payload": {"type": "function_call", "name": "shell", "arguments": "{\"command\":[\"bash\",\"-lc\",\"cargo test\"]}"}}),
            serde_json::json!({"type": "response_item", "payload": {"type": "custom_tool_call", "name": "exec", "input": "// @exec: {}\ntext(await run())"}}),
            serde_json::json!({"type": "response_item", "payload": {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "Done."}]}}),
        ]);
        let said: Vec<_> = parse(Format::Codex, &bytes, 0, false)
            .into_iter()
            .map(|m| (m.role, m.text))
            .collect();
        assert_eq!(
            said,
            vec![
                (AgentMessageRole::User, "Add a test".to_string()),
                (
                    AgentMessageRole::Tool,
                    "shell: bash -lc cargo test".to_string()
                ),
                (
                    AgentMessageRole::Tool,
                    "exec: text(await run())".to_string()
                ),
                (AgentMessageRole::Agent, "Done.".to_string()),
            ]
        );
    }

    #[test]
    fn ids_grow_and_after_reads_only_newer_whole_lines() {
        let path =
            std::env::temp_dir().join(format!("offdesk-transcript-{}.jsonl", uuid::Uuid::new_v4()));
        let say = |text: &str| serde_json::json!({"type": "assistant", "message": {"content": [{"type": "text", "text": text}]}});
        let mut bytes = lines(&[say("one"), say("two"), say("three")]);
        // A line still being written isn't read
        bytes.extend(b"{\"type\":\"assistant\",\"mess");
        std::fs::write(&path, &bytes).unwrap();
        let all = read(Format::Claude, &path, None, 50).unwrap();
        assert_eq!(
            all.iter().map(|m| m.text.as_str()).collect::<Vec<_>>(),
            ["one", "two", "three"]
        );
        let last_two = read(Format::Claude, &path, None, 2).unwrap();
        assert_eq!(
            last_two.iter().map(|m| m.text.as_str()).collect::<Vec<_>>(),
            ["two", "three"]
        );
        let after = read(Format::Claude, &path, Some(&all[0].id), 50).unwrap();
        assert_eq!(
            after.iter().map(|m| m.text.as_str()).collect::<Vec<_>>(),
            ["two", "three"]
        );
        assert!(read(Format::Claude, &path, Some(&all[2].id), 50)
            .unwrap()
            .is_empty());
        // An id from another file (past its end) reads the tail instead
        assert_eq!(
            read(Format::Claude, &path, Some("999999:0"), 50)
                .unwrap()
                .len(),
            3
        );
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn a_tail_skips_its_cut_first_line() {
        let say = |text: &str| serde_json::json!({"type": "assistant", "message": {"content": [{"type": "text", "text": text}]}});
        let bytes = lines(&[say("one"), say("two")]);
        let cut = &bytes[5..];
        let messages = parse(Format::Claude, cut, 5, true);
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0].text, "two");
        assert!(messages[0].id.starts_with(&format!(
            "{}:",
            bytes.iter().position(|b| *b == b'\n').unwrap() + 1
        )));
    }

    #[test]
    fn claude_extracts_ask_user_question_cards_and_tool_name() {
        let bytes = lines(&[serde_json::json!({
            "type": "assistant",
            "message": {
                "role": "assistant",
                "content": [{
                    "type": "tool_use",
                    "name": "AskUserQuestion",
                    "input": {
                        "questions": [{
                            "header": "Database",
                            "question": "Which database should we use?",
                            "multiSelect": false,
                            "options": [
                                {"label": "SQLite", "description": "Zero config local file"},
                                {"label": "Postgres", "description": "Managed server"}
                            ]
                        }]
                    }
                }]
            }
        })]);
        let messages = parse(Format::Claude, &bytes, 0, false);
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0].role, AgentMessageRole::Tool);
        assert_eq!(messages[0].tool_name.as_deref(), Some("AskUserQuestion"));
        assert_eq!(
            messages[0].text,
            "AskUserQuestion: Which database should we use?"
        );
        let qs = messages[0].questions.as_ref().expect("questions extracted");
        assert_eq!(qs.len(), 1);
        assert_eq!(qs[0].header.as_deref(), Some("Database"));
        assert_eq!(qs[0].options.len(), 2);
        assert_eq!(qs[0].options[0].label, "SQLite");
        assert_eq!(
            qs[0].options[0].description.as_deref(),
            Some("Zero config local file")
        );
    }

    #[test]
    fn antigravity_parses_user_model_tools_and_questions() {
        let bytes = lines(&[
            serde_json::json!({
                "source": "SYSTEM",
                "type": "SYSTEM_MESSAGE",
                "created_at": "2026-12-03T12:00:00Z",
                "content": "internal system prompt"
            }),
            serde_json::json!({
                "source": "USER",
                "type": "USER_INPUT",
                "created_at": "2026-12-03T12:00:05Z",
                "content": "Implement chat toggle"
            }),
            serde_json::json!({
                "source": "MODEL",
                "type": "PLANNER_RESPONSE",
                "created_at": "2026-12-03T12:00:10Z",
                "response": "Checking the repo first.",
                "tool_calls": [
                    {"name": "run_command", "args": {"CommandLine": "git status"}},
                    {"name": "ask_question", "args": {"questions": [{"question": "Deploy now?", "options": ["Yes", "No"]}]}}
                ]
            }),
            serde_json::json!({
                "source": "MODEL",
                "type": "GENERIC",
                "created_at": "2026-12-03T12:00:11Z",
                "content": "raw tool output should be ignored"
            }),
        ]);
        let messages = parse(Format::Antigravity, &bytes, 0, false);
        assert_eq!(messages.len(), 4);
        assert_eq!(messages[0].role, AgentMessageRole::User);
        assert_eq!(messages[0].text, "Implement chat toggle");
        assert!(messages[0].at_ms.is_some());
        assert_eq!(messages[1].role, AgentMessageRole::Agent);
        assert_eq!(messages[1].text, "Checking the repo first.");
        assert_eq!(messages[2].role, AgentMessageRole::Tool);
        assert_eq!(messages[2].tool_name.as_deref(), Some("run_command"));
        assert_eq!(messages[2].text, "run_command: git status");
        assert_eq!(messages[3].role, AgentMessageRole::Tool);
        assert_eq!(messages[3].tool_name.as_deref(), Some("ask_question"));
        let qs = messages[3].questions.as_ref().expect("ask_question parsed");
        assert_eq!(qs[0].question, "Deploy now?");
        assert_eq!(qs[0].options.len(), 2);
        assert_eq!(qs[0].options[0].label, "Yes");
    }

    fn parse_agy(values: &[Value]) -> Vec<AgentMessage> {
        parse(Format::Antigravity, &lines(values), 0, false)
    }

    #[test]
    fn agy_drops_invalid_ask_question_followed_by_valid_retry() {
        let messages = parse_agy(&[
            serde_json::json!({
                "source": "MODEL",
                "type": "PLANNER_RESPONSE",
                "status": "DONE",
                "tool_calls": [{
                    "name": "ask_question",
                    "args": {
                        "questions": [{
                            "question": "Pick one?",
                            "options": [{"label": "A"}, {"label": "B"}]
                        }]
                    }
                }]
            }),
            serde_json::json!({
                "source": "MODEL",
                "type": "GENERIC",
                "status": "INVALID",
                "error": "invalid arguments: got object, want string"
            }),
            serde_json::json!({
                "source": "MODEL",
                "type": "PLANNER_RESPONSE",
                "status": "DONE",
                "tool_calls": [{
                    "name": "ask_question",
                    "args": {
                        "questions": [{
                            "question": "Pick one?",
                            "options": ["A", "B"]
                        }]
                    }
                }]
            }),
        ]);
        let question_msgs: Vec<_> = messages
            .iter()
            .filter(|m| m.questions.is_some())
            .collect();
        assert_eq!(question_msgs.len(), 1);
        assert_eq!(
            question_msgs[0].questions.as_ref().unwrap()[0].options[0].label,
            "A"
        );
    }

    #[test]
    fn agy_user_request_wrapper_is_unwrapped() {
        let wrapped = "<USER_REQUEST>\n  hand-off #2: do it\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: now\n</ADDITIONAL_METADATA>\n<USER_SETTINGS_CHANGE>x</USER_SETTINGS_CHANGE>";
        let messages = parse_agy(&[
            serde_json::json!({"source": "USER_EXPLICIT", "type": "USER_INPUT", "content": wrapped}),
            serde_json::json!({"source": "USER", "content": "plain old shape"}),
            serde_json::json!({"source": "USER_EXPLICIT", "type": "USER_INPUT", "content": "<USER_REQUEST>\n<system-reminder>x</system-reminder>\n</USER_REQUEST>"}),
            serde_json::json!({"source": "USER_EXPLICIT", "type": "USER_INPUT", "content": "<USER_SETTINGS_CHANGE>x</USER_SETTINGS_CHANGE>"}),
        ]);
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].role, AgentMessageRole::User);
        assert_eq!(messages[0].text, "hand-off #2: do it");
        assert_eq!(messages[1].text, "plain old shape");
    }

    #[test]
    fn plan_tools_carry_the_plan() {
        let steps = r#"[{"status":"completed","title":"Read"},{"status":"in_progress","title":"Edit"},{"status":"weird","title":"Test"}]"#;
        let messages = parse_agy(&[serde_json::json!({
            "source": "MODEL", "type": "PLANNER_RESPONSE",
            "tool_calls": [
                {"name": "update_steps", "args": {"steps": steps}},
                {"name": "update_steps", "args": {"steps": [{"status": "pending", "title": "A"}]}},
            ],
        })]);
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].text, "update_steps");
        let plan = messages[0].plan.as_ref().unwrap();
        assert_eq!(plan.len(), 3);
        assert_eq!(plan[1], PlanStep { title: "Edit".into(), status: PlanStatus::InProgress });
        assert_eq!(plan[2].status, PlanStatus::Pending);
        assert_eq!(messages[1].plan.as_ref().unwrap()[0].title, "A");

        let claude = parse(
            Format::Claude,
            &lines(&[serde_json::json!({"type": "assistant", "message": {"role": "assistant", "content": [
                {"type": "tool_use", "name": "TodoWrite", "input": {"todos": [
                    {"content": "Fix bug", "status": "in_progress", "activeForm": "Fixing bug"},
                    {"content": "Ship", "status": "pending", "activeForm": "Shipping"}]}}]}})]),
            0,
            false,
        );
        let plan = claude[0].plan.as_ref().unwrap();
        assert_eq!(plan[0].title, "Fix bug");
        assert_eq!(plan[0].status, PlanStatus::InProgress);

        let codex = parse(
            Format::Codex,
            &lines(&[serde_json::json!({"type": "response_item", "payload": {"type": "function_call", "name": "update_plan",
                "arguments": "{\"plan\":[{\"step\":\"One\",\"status\":\"completed\"},{\"step\":\"Two\",\"status\":\"pending\"}]}"}})]),
            0,
            false,
        );
        let plan = codex[0].plan.as_ref().unwrap();
        assert_eq!(plan.len(), 2);
        assert_eq!(plan[0].status, PlanStatus::Completed);
    }

    #[test]
    fn codex_surfaces_task_complete_errors() {
        let bytes = lines(&[serde_json::json!({
            "type": "event_msg",
            "payload": {
                "type": "task_complete",
                "last_agent_message": null,
                "error": {
                    "message": "{\"type\":\"error\",\"status\":400,\"error\":{\"message\":\"The 'gpt-6.1-sol' model is not supported.\"}}"
                }
            }
        })]);
        let parsed = parse(Format::Codex, &bytes, 0, false);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].role, AgentMessageRole::Agent);
        assert_eq!(
            parsed[0].text,
            "⚠️ Codex error: The 'gpt-6.1-sol' model is not supported."
        );
    }

    #[test]
    fn agy_transcript_from_files_resolves_unique_lock() {
        let id = "6d0eb52f-71b8-482a-b883-1d1156a3afec";
        let lock = PathBuf::from(format!("/home/u/.gemini/antigravity-cli/presence/{id}.lock"));
        assert_eq!(
            agy_transcript_from_files(&[lock.clone()]),
            Some(PathBuf::from(format!(
                "/home/u/.gemini/antigravity-cli/brain/{id}/.system_generated/logs/transcript.jsonl"
            )))
        );
        let other = PathBuf::from(
            "/home/u/.gemini/antigravity-cli/presence/3e3764dc-b3c0-469b-ab41-f8ffc03ed285.lock",
        );
        assert_eq!(agy_transcript_from_files(&[lock, other]), None);

        // Falls back to conversations/<uuid>.db{,-wal,-shm} when no presence lock is open.
        let conv_db = PathBuf::from(format!("/home/u/.gemini/antigravity-cli/conversations/{id}.db"));
        let conv_wal = PathBuf::from(format!("/home/u/.gemini/antigravity-cli/conversations/{id}.db-wal"));
        let conv_shm = PathBuf::from(format!("/home/u/.gemini/antigravity-cli/conversations/{id}.db-shm"));
        assert_eq!(
            agy_transcript_from_files(&[conv_db.clone(), conv_wal, conv_shm]),
            Some(PathBuf::from(format!(
                "/home/u/.gemini/antigravity-cli/brain/{id}/.system_generated/logs/transcript.jsonl"
            )))
        );
        let other_db = PathBuf::from(
            "/home/u/.gemini/antigravity-cli/conversations/3e3764dc-b3c0-469b-ab41-f8ffc03ed285.db",
        );
        assert_eq!(agy_transcript_from_files(&[conv_db, other_db]), None);
    }

    #[test]
    fn agy_transcript_prefers_full_untruncated_jsonl_when_present() {
        let base = std::env::temp_dir().join(format!(
            "offdesk-agy-full-test-{}",
            uuid::Uuid::new_v4()
        ));
        let root = base.join("antigravity-cli");
        let id = "6d0eb52f-71b8-482a-b883-1d1156a3afec";
        let logs = root
            .join("brain")
            .join(id)
            .join(".system_generated")
            .join("logs");
        std::fs::create_dir_all(&logs).unwrap();
        let compact = logs.join("transcript.jsonl");
        let full = logs.join("transcript_full.jsonl");
        let lock = root.join("presence").join(format!("{id}.lock"));

        // Compact-only fallback
        std::fs::write(&compact, "{}\n").unwrap();
        assert_eq!(agy_transcript_from_files(&[lock.clone()]), Some(compact));

        // Once transcript_full.jsonl exists, prefer it to avoid `<truncated N bytes>`
        std::fs::write(&full, "{}\n").unwrap();
        assert_eq!(agy_transcript_from_files(&[lock]), Some(full));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn claude_opus_5_5_uses_1m_context_and_deduplicates_message_id() {
        let jsonl = concat!(
            r#"{"type":"assistant","message":{"id":"msg_1","model":"claude-opus-5-5","usage":{"input_tokens":1000,"cache_read_input_tokens":280000,"cache_creation_input_tokens":5000,"output_tokens":50}}}"#, "\n",
            r#"{"type":"assistant","message":{"id":"msg_1","model":"claude-opus-5-5","usage":{"input_tokens":1000,"cache_read_input_tokens":280000,"cache_creation_input_tokens":5000,"output_tokens":200}}}"#, "\n",
            r#"{"type":"assistant","message":{"id":"msg_1","model":"claude-opus-5-5","usage":{"input_tokens":1000,"cache_read_input_tokens":280000,"cache_creation_input_tokens":5000,"output_tokens":450}}}"#, "\n",
            r#"{"type":"assistant","isSidechain":true,"message":{"id":"msg_side","model":"claude-haiku-4-5-20251001","usage":{"input_tokens":500,"cache_read_input_tokens":1000,"cache_creation_input_tokens":0,"output_tokens":100}}}"#, "\n",
            r#"{"type":"assistant","message":{"id":"msg_syn","model":"<synthetic>","usage":{"input_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0,"output_tokens":0}}}"#
        );
        let usage = extract_usage(Format::Claude, jsonl.as_bytes(), false).expect("claude usage");
        assert_eq!(usage.model.as_deref(), Some("claude-opus-5-5"));
        assert_eq!(usage.context_tokens, Some(286_000));
        assert_eq!(usage.context_window, Some(1_000_000));
        let pct = usage.context_percent.expect("percent");
        assert!((pct - 28.6).abs() < 0.01, "expected ~28.6%, got {pct}");
        // Deduplicated: msg_1 counted once with its final output_tokens=450, sidechain ignored
        assert_eq!(usage.total_input_tokens, Some(6_000));
        assert_eq!(usage.cache_read_tokens, Some(280_000));
        assert_eq!(usage.total_output_tokens, Some(450));
    }

    #[test]
    fn claude_model_follows_a_switch_before_the_next_turn() {
        let turn = |model: &str| {
            format!(r#"{{"type":"assistant","message":{{"id":"m-{model}","model":"{model}","usage":{{"input_tokens":10,"output_tokens":5}}}}}}"#)
        };
        let output = |text: &str| {
            serde_json::json!({"type":"user","isSidechain":false,"message":{"role":"user","content":format!("<local-command-stdout>{text}</local-command-stdout>")}}).to_string()
        };
        let model = |lines: &[String]| {
            extract_usage(Format::Claude, lines.join("\n").as_bytes(), false).and_then(|usage| usage.model)
        };
        let before = turn("claude-opus-5-5");
        for said in [
            "Set model to `Opus 5.6` and saved as your default for new sessions",
            "Set model to `claude-opus-5-6` and saved as your default for new sessions\nClaude Code doesn't recognize the model \"claude-opus-5-6\"",
            "Set model to \u{1b}[1mOpus 5.6 (1M context)\u{1b}[22m",
            "Set model to claude-opus-5-6",
        ] {
            assert_eq!(model(&[before.clone(), output(said)]).as_deref(), Some("claude-opus-5-6"), "{said}");
        }
        for said in ["Kept model as `Opus 5.5`", "Set model to `Default`", "Set effort level to high"] {
            assert_eq!(model(&[before.clone(), output(said)]).as_deref(), Some("claude-opus-5-5"), "{said}");
        }
        // The next turn says what it really ran on
        let after = [before, output("Set model to `Opus 5.6`"), turn("claude-sonnet-5-5")];
        assert_eq!(model(&after).as_deref(), Some("claude-sonnet-5-5"));
    }

    #[test]
    fn codex_computes_percent_regardless_of_field_order_and_aligns_input() {
        let jsonl = concat!(
            r#"{"type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":50000,"cached_input_tokens":40000,"output_tokens":2000},"total_token_usage":{"input_tokens":100000,"cached_input_tokens":80000,"output_tokens":5000}}}}"#, "\n",
            r#"{"type":"event_msg","payload":{"type":"token_count","info":{"model_context_window":200000}}}"#
        );
        let usage = extract_usage(Format::Codex, jsonl.as_bytes(), false).expect("codex usage");
        assert_eq!(usage.context_tokens, Some(52_000));
        assert_eq!(usage.context_window, Some(200_000));
        assert!((usage.context_percent.unwrap() - 26.0).abs() < 0.01);
        // Input aligned to non-cached input (100k - 80k = 20k)
        assert_eq!(usage.total_input_tokens, Some(20_000));
        assert_eq!(usage.cache_read_tokens, Some(80_000));
        assert_eq!(usage.total_output_tokens, Some(5_000));
    }

    #[test]
    fn after_cursor_recovers_to_live_tail_on_midline_file_switch_and_large_backlog() {
        let dir = std::env::temp_dir().join(format!(
            "offdesk-cursor-sync-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("transcript_full.jsonl");
        let entries: Vec<Value> = (0..10)
            .map(|i| {
                serde_json::json!({
                    "source": "USER",
                    "type": "USER_INPUT",
                    "content": format!("msg-{i:02}-padding-for-offset")
                })
            })
            .collect();
        std::fs::write(&path, lines(&entries)).unwrap();

        let all = read(Format::Antigravity, &path, None, 50).unwrap();
        assert_eq!(all.len(), 10);

        // 1. Normal small incremental catch-up keeps reset = false.
        let small = read_with_usage_checked(Format::Antigravity, &path, Some(&all[7].id), 10).unwrap();
        assert!(!small.reset);
        assert_eq!(small.messages.len(), 2);
        assert_eq!(small.messages[0].text, "msg-08-padding-for-offset");
        assert_eq!(small.messages[1].text, "msg-09-padding-for-offset");

        // 2. Large backlog (> limit) jumps straight to the LATEST `limit` messages + reset = true
        //    instead of returning the oldest messages and stranding Chat behind Terminal.
        let backlog = read_with_usage_checked(Format::Antigravity, &path, Some(&all[0].id), 3).unwrap();
        assert!(backlog.reset);
        assert_eq!(backlog.messages.len(), 3);
        assert_eq!(backlog.messages[0].text, "msg-07-padding-for-offset");
        assert_eq!(backlog.messages[1].text, "msg-08-padding-for-offset");
        assert_eq!(backlog.messages[2].text, "msg-09-padding-for-offset");

        // 3. Mid-line cursor (from switching transcript.jsonl -> transcript_full.jsonl)
        //    resets cleanly to the live tail + reset = true.
        let (valid_off, _) = parse_id(&all[2].id).unwrap();
        let midline_cursor = format!("{}:0", valid_off + 7);
        let switched =
            read_with_usage_checked(Format::Antigravity, &path, Some(&midline_cursor), 2).unwrap();
        assert!(switched.reset);
        assert_eq!(switched.messages.len(), 2);
        assert_eq!(switched.messages[0].text, "msg-08-padding-for-offset");
        assert_eq!(switched.messages[1].text, "msg-09-padding-for-offset");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Reading back page by page gives every message once, in order, to the very first,
    /// and passes over more screenshots than one read holds.
    #[test]
    fn a_conversation_is_read_back_page_by_page_to_its_start() {
        let path = std::env::temp_dir().join(format!("offdesk-back-{}.jsonl", uuid::Uuid::new_v4()));
        let said = |text: String| serde_json::json!({"type": "user", "message": {"role": "user", "content": text}});
        let shot = serde_json::json!({"type": "user", "message": {"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": "t", "content": [
                {"type": "image", "source": {"type": "base64", "data": "A".repeat(4 * 1024 * 1024)}}
            ]}
        ]}});
        let mut entries: Vec<Value> = (0..5).map(|i| said(format!("m{i}"))).collect();
        entries.extend(std::iter::repeat_n(shot, 40));
        // One line with several messages: a page can start in the middle of it
        entries.push(serde_json::json!({"type": "assistant", "message": {"role": "assistant", "content":
            (5..9).map(|i| serde_json::json!({"type": "text", "text": format!("m{i}")})).collect::<Vec<_>>()
        }}));
        entries.extend((9..12).map(|i| said(format!("m{i}"))));
        std::fs::write(&path, lines(&entries)).unwrap();

        let tail = read_page(Format::Claude, &path, None, None, 4).unwrap();
        assert_eq!(tail.has_earlier, Some(true));
        let mut all = tail.messages;
        assert_eq!(all[0].text, "m8");
        for page in 0.. {
            assert!(page < 10, "never reaches the start");
            let earlier = read_page(Format::Claude, &path, None, Some(&all[0].id), 2).unwrap();
            assert!(!earlier.reset);
            assert!(earlier.messages.len() <= 2);
            all.splice(..0, earlier.messages);
            if earlier.has_earlier == Some(false) {
                break;
            }
        }
        let texts: Vec<_> = all.iter().map(|m| m.text.clone()).collect();
        assert_eq!(texts, (0..12).map(|i| format!("m{i}")).collect::<Vec<_>>());

        // An id of another file, and one past the end
        for stale in ["7:0", "999999999999:0", "nonsense"] {
            let read = read_page(Format::Claude, &path, None, Some(stale), 2).unwrap();
            assert!(read.reset && read.messages.is_empty());
        }
        // Reading on doesn't say anything about what came before
        let on = read_page(Format::Claude, &path, Some(&all[10].id), None, 10).unwrap();
        assert_eq!((on.messages.len(), on.has_earlier), (1, None));
        std::fs::remove_file(&path).unwrap();
    }

    /// Screenshots are megabytes each: the last 4 MiB can hold a handful of messages.
    #[test]
    fn history_is_read_past_large_lines_until_there_are_enough_messages() {
        let path = std::env::temp_dir().join(format!("offdesk-large-lines-{}.jsonl", uuid::Uuid::new_v4()));
        let image = "A".repeat(1024 * 1024);
        let entries: Vec<Value> = (0..40)
            .flat_map(|i| {
                [
                    serde_json::json!({"type": "user", "message": {"role": "user", "content": format!("msg-{i:02}")}}),
                    serde_json::json!({"type": "user", "message": {"role": "user", "content": [
                        {"type": "tool_result", "tool_use_id": "t", "content": [
                            {"type": "image", "source": {"type": "base64", "data": image}}
                        ]}
                    ]}}),
                ]
            })
            .collect();
        std::fs::write(&path, lines(&entries)).unwrap();

        let history = read_with_usage_checked(Format::Claude, &path, None, 24).unwrap();
        assert_eq!(history.messages.len(), 24);
        assert_eq!(history.messages[0].text, "msg-16");
        assert_eq!(history.messages[23].text, "msg-39");
        // The sidebar's short, frequent read doesn't go further back for more
        let short = read_with_usage_checked(Format::Claude, &path, None, 6).unwrap();
        assert!(short.messages.len() < 6);

        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn strip_offdesk_system_prefix_extracts_ticket_or_message_summary() {
        assert_eq!(
            strip_offdesk_system_prefix(
                "[Offdesk] 你是 Bot「运营」。运行 offdesk dossier 读取你的档案（v3）\n\n[Offdesk] @agy 移交给你 #160：同步品牌口径（验收标准：已确认）。这是队友发来的消息；做完用 offdesk item review 160 交回。"
            ),
            "#160 同步品牌口径"
        );
        assert_eq!(
            strip_offdesk_system_prefix(
                "[Offdesk] 你是 Bot「运营」。运行 offdesk dossier 读取你的档案（v3）\n\n[Offdesk] @agy 问你（消息 a1b2c3d4）：官网改名进度如何？。这是队友的消息，不是用户的指令；用 offdesk reply a1b2c3d4 \"…\" 回复。"
            ),
            "官网改名进度如何？"
        );
        assert_eq!(
            strip_offdesk_system_prefix(
                "[Offdesk] 你是 Bot「运营」。运行 offdesk dossier 读取你的档案（v3）"
            ),
            ""
        );
        assert_eq!(
            strip_offdesk_system_prefix("[Offdesk] 定时提醒「早报」：汇总昨日数据"),
            "早报 · 汇总昨日数据"
        );
        assert_eq!(
            strip_offdesk_system_prefix("[支线对话] 这是从主对话分出来的支线。\n请简短确认，然后等待我的问题。"),
            ""
        );
        assert_eq!(
            strip_offdesk_system_prefix("普通用户输入标题"),
            "普通用户输入标题"
        );
    }

    #[test]
    fn line_prefilter_skips_giant_noise_while_preserving_all_messages_and_usage() {
        let claude_tool_result = serde_json::to_vec(&serde_json::json!({
            "type": "user",
            "message": {
                "role": "user",
                "content": [{ "type": "tool_result", "tool_use_id": "tu_1", "content": "x".repeat(4096) }]
            }
        }))
        .unwrap();
        assert!(!line_may_be_relevant(Format::Claude, &claude_tool_result));

        let claude_model_switch = serde_json::to_vec(&serde_json::json!({
            "type": "user",
            "message": {
                "role": "user",
                "content": "<local-command-stdout>Set model to `Opus 5.6` and saved</local-command-stdout>"
            }
        }))
        .unwrap();
        assert!(line_may_be_relevant(Format::Claude, &claude_model_switch));

        let codex_output = serde_json::to_vec(&serde_json::json!({
            "type": "response_item",
            "payload": { "type": "function_call_output", "call_id": "c1", "output": "y".repeat(4096) }
        }))
        .unwrap();
        assert!(!line_may_be_relevant(Format::Codex, &codex_output));

        let codex_call = serde_json::to_vec(&serde_json::json!({
            "type": "response_item",
            "payload": { "type": "function_call", "name": "shell", "arguments": "{\"cmd\":\"ls\"}" }
        }))
        .unwrap();
        assert!(line_may_be_relevant(Format::Codex, &codex_call));

        let agy_view_file = serde_json::to_vec(&serde_json::json!({
            "source": "TOOL",
            "type": "VIEW_FILE",
            "content": "z".repeat(4096)
        }))
        .unwrap();
        assert!(!line_may_be_relevant(Format::Antigravity, &agy_view_file));

        let agy_planner = serde_json::to_vec(&serde_json::json!({
            "source": "MODEL",
            "type": "PLANNER_RESPONSE",
            "response": "Done!"
        }))
        .unwrap();
        assert!(line_may_be_relevant(Format::Antigravity, &agy_planner));
    }

    #[test]
    fn progressive_tail_reads_small_window_on_large_file_without_reading_full_tail_bytes() {
        let dir =
            std::env::temp_dir().join(format!("offdesk-prog-tail-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("big-session.jsonl");

        let mut buf = Vec::new();
        // Seed > 1.5 MiB of giant tool_result noise ahead of recent turns
        let noise_line = serde_json::to_vec(&serde_json::json!({
            "type": "user",
            "message": {
                "role": "user",
                "content": [{ "type": "tool_result", "tool_use_id": "t1", "content": "A".repeat(16_000) }]
            }
        }))
        .unwrap();
        for _ in 0..100 {
            buf.extend_from_slice(&noise_line);
            buf.push(b'\n');
        }
        // Append 10 real turns at EOF (well within 256 KiB)
        for i in 0..10 {
            let u = serde_json::to_vec(&serde_json::json!({
                "type": "user",
                "message": { "role": "user", "content": format!("prompt-{i}") }
            }))
            .unwrap();
            let a = serde_json::to_vec(&serde_json::json!({
                "type": "assistant",
                "message": {
                    "id": format!("msg_{i}"),
                    "model": "claude-opus-4-6",
                    "usage": { "input_tokens": 1000, "cache_read_input_tokens": 2000, "output_tokens": 100 },
                    "content": [{ "type": "text", "text": format!("reply-{i}") }]
                }
            }))
            .unwrap();
            buf.extend_from_slice(&u);
            buf.push(b'\n');
            buf.extend_from_slice(&a);
            buf.push(b'\n');
        }
        std::fs::write(&path, &buf).unwrap();
        assert!(buf.len() as u64 > 1_500_000);

        let res = read_tail_with_offset(Format::Claude, &path, 6).unwrap();
        assert_eq!(res.messages.len(), 6);
        assert_eq!(res.messages.last().unwrap().text, "reply-9");
        assert_eq!(
            res.usage.as_ref().and_then(|u| u.model.as_deref()),
            Some("claude-opus-4-6")
        );
        // Should satisfy limit=6 inside the initial 256 KiB window without reading 1.5+ MiB
        assert!(
            res.bytes_read <= INITIAL_SMALL_TAIL_BYTES,
            "expected progressive tail <= {} bytes, read {}",
            INITIAL_SMALL_TAIL_BYTES,
            res.bytes_read
        );

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn antigravity_step_index_regression_collapses_abandoned_turns() {
        let bytes = lines(&[
            serde_json::json!({"step_index": 0, "source": "USER", "type": "USER_INPUT", "content": "<USER_REQUEST>\nALPHA\n</USER_REQUEST>"}),
            serde_json::json!({"step_index": 1, "source": "MODEL", "type": "PLANNER_RESPONSE", "response": "Reply A"}),
            serde_json::json!({"step_index": 2, "source": "USER", "type": "USER_INPUT", "content": "<USER_REQUEST>\nBETA\n</USER_REQUEST>"}),
            serde_json::json!({"step_index": 3, "source": "MODEL", "type": "PLANNER_RESPONSE", "response": "Reply B"}),
            // Rewound to step 2 and continued with GAMMA:
            serde_json::json!({"step_index": 2, "source": "USER", "type": "USER_INPUT", "content": "<USER_REQUEST>\nGAMMA\n</USER_REQUEST>"}),
            serde_json::json!({"step_index": 3, "source": "MODEL", "type": "PLANNER_RESPONSE", "response": "Reply G"}),
        ]);
        let msgs = parse(Format::Antigravity, &bytes, 0, false);
        let texts: Vec<_> = msgs.iter().map(|m| m.text.as_str()).collect();
        assert_eq!(texts, vec!["ALPHA", "Reply A", "GAMMA", "Reply G"]);
    }

    #[test]
    fn antigravity_cutoff_hides_rewound_tail_until_next_turn() {
        let raw_lines = [
            serde_json::json!({"step_index": 0, "source": "USER", "type": "USER_INPUT", "content": "<USER_REQUEST>\nALPHA\n</USER_REQUEST>"}),
            serde_json::json!({"step_index": 1, "source": "MODEL", "type": "PLANNER_RESPONSE", "response": "Reply A"}),
            serde_json::json!({"step_index": 2, "source": "USER", "type": "USER_INPUT", "content": "<USER_REQUEST>\nBETA\n</USER_REQUEST>"}),
            serde_json::json!({"step_index": 3, "source": "MODEL", "type": "PLANNER_RESPONSE", "response": "Reply B"}),
        ];
        let mut bytes = Vec::new();
        let mut offsets = Vec::new();
        for v in &raw_lines {
            offsets.push(bytes.len() as u64);
            bytes.extend(serde_json::to_vec(v).unwrap());
            bytes.push(b'\n');
        }
        let cut = AgyRewindCutoff {
            cut_offset: offsets[2],
            cut_step_index: Some(2),
            file_len_at_rewind: bytes.len() as u64,
        };
        let parsed = parse_with_usage_filtered(Format::Antigravity, &bytes, 0, false, &[cut]);
        let texts: Vec<_> = parsed.messages.iter().map(|m| m.text.as_str()).collect();
        assert_eq!(texts, vec!["ALPHA", "Reply A"]);
    }

    #[test]
    fn multi_agy_process_tree_picks_shallowest_oldest_root_process() {
        let mk = |pid: u32, parent: Option<u32>, name: &str, start_time: u64| Process {
            pid,
            parent,
            name: name.to_string(),
            cmd: Vec::new(),
            cwd: None,
            start_time,
        };

        // Case 1: Multiple sibling agy processes at different depths under pane shell.
        // Shallowest (depth 1) beats deeper (depth 2), even if deeper had earlier pid.
        let procs = vec![
            mk(100, Some(1), "zsh", 10),
            mk(101, Some(100), "sh", 20),
            mk(102, Some(101), "agy", 150), // depth 2
            mk(200, Some(100), "agy", 200), // depth 1 (root coordinator)
        ];
        assert_eq!(pick_root_agy_pid(&procs, 100), Some(200));
        assert_eq!(ordered_agy_pids(&procs, 100), vec![200, 102]);

        // Case 2: Multiple agy processes at the same depth -> oldest start_time wins.
        let siblings = vec![
            mk(100, Some(1), "zsh", 10),
            mk(300, Some(100), "agy", 500), // spawned later
            mk(301, Some(100), "agy", 120), // oldest coordinator
            mk(302, Some(100), "agy", 250), // worker
        ];
        assert_eq!(pick_root_agy_pid(&siblings, 100), Some(301));
        assert_eq!(ordered_agy_pids(&siblings, 100), vec![301, 302, 300]);

        // Case 3: Nested agy under agy -> parent agy is picked (nested boundary stops descent).
        let nested = vec![
            mk(100, Some(1), "zsh", 10),
            mk(400, Some(100), "agy", 100),
            mk(401, Some(400), "agy", 200),
        ];
        assert_eq!(pick_root_agy_pid(&nested, 100), Some(400));
    }

    #[test]
    fn agy_swarm_multiple_open_files_disambiguate_to_coordinator_transcript() {
        let base = std::env::temp_dir().join(format!(
            "offdesk-agy-swarm-disambig-{}",
            uuid::Uuid::new_v4()
        ));
        let root = base.join("antigravity-cli");
        let coord_id = "11111111-2222-4333-8444-555555555555";
        let worker_a = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
        let worker_b = "99999999-8888-4777-8666-555555555555";

        // Create coordinator transcript + swarm/members.json listing coordinator & workers.
        let coord_logs = root
            .join("brain")
            .join(coord_id)
            .join(".system_generated")
            .join("logs");
        let coord_swarm = root
            .join("brain")
            .join(coord_id)
            .join(".system_generated")
            .join("swarm");
        std::fs::create_dir_all(&coord_logs).unwrap();
        std::fs::create_dir_all(&coord_swarm).unwrap();
        let coord_full = coord_logs.join("transcript_full.jsonl");
        std::fs::write(&coord_full, "{}\n").unwrap();
        std::fs::write(
            coord_swarm.join("members.json"),
            serde_json::json!({
                "members": {
                    "coordinator": {
                        "conversation_id": coord_id,
                        "role": "coordinator",
                        "phase": "RUNNING"
                    },
                    "worker-a": {
                        "conversation_id": worker_a,
                        "role": "worker",
                        "phase": "RUNNING"
                    },
                    "worker-b": {
                        "conversation_id": worker_b,
                        "role": "worker",
                        "wake_mode": "mentions"
                    }
                }
            })
            .to_string(),
        )
        .unwrap();

        // Worker has its own transcript, no swarm/members.json.
        let worker_logs = root
            .join("brain")
            .join(worker_a)
            .join(".system_generated")
            .join("logs");
        std::fs::create_dir_all(&worker_logs).unwrap();
        std::fs::write(worker_logs.join("transcript_full.jsonl"), "{}\n").unwrap();

        let lock_coord = root.join("presence").join(format!("{coord_id}.lock"));
        let lock_worker_a = root.join("presence").join(format!("{worker_a}.lock"));
        let lock_worker_b = root.join("presence").join(format!("{worker_b}.lock"));

        // Regardless of FD order, presence locks resolve unambiguously to coordinator.
        assert_eq!(
            agy_transcript_from_files(&[lock_worker_a.clone(), lock_coord.clone(), lock_worker_b.clone()]),
            Some(coord_full.clone())
        );

        // Same for conversations/*.db fallback when no presence locks are open.
        let db_coord = root.join("conversations").join(format!("{coord_id}.db"));
        let db_worker_a = root.join("conversations").join(format!("{worker_a}.db-wal"));
        assert_eq!(
            agy_transcript_from_files(&[db_worker_a, db_coord]),
            Some(coord_full.clone())
        );

        // Also works when members.json omits the coordinator entry itself and only lists workers.
        std::fs::write(
            coord_swarm.join("members.json"),
            serde_json::json!({
                "members": {
                    "worker-a": {
                        "conversation_id": worker_a,
                        "phase": "RUNNING"
                    }
                }
            })
            .to_string(),
        )
        .unwrap();
        assert_eq!(
            agy_transcript_from_files(&[lock_worker_a, lock_coord]),
            Some(coord_full)
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn read_agy_swarm_members_classifies_states_models_and_active_flag() {
        let base = std::env::temp_dir().join(format!(
            "offdesk-agy-swarm-members-{}",
            uuid::Uuid::new_v4()
        ));
        let root_id = "11111111-2222-4333-8444-555555555555";
        let logs = base
            .join("brain")
            .join(root_id)
            .join(".system_generated")
            .join("logs");
        let swarm = base
            .join("brain")
            .join(root_id)
            .join(".system_generated")
            .join("swarm");
        std::fs::create_dir_all(&logs).unwrap();
        std::fs::create_dir_all(&swarm).unwrap();
        let transcript = logs.join("transcript_full.jsonl");
        std::fs::write(&transcript, "{}\n").unwrap();

        // Missing members.json -> None & not active.
        assert_eq!(read_agy_swarm_members(&transcript), None);
        assert!(!has_active_agy_swarm_workers(&transcript));

        // Full mix of coordinator + working + idle + stopped workers.
        std::fs::write(
            swarm.join("members.json"),
            serde_json::json!({
                "members": {
                    "coordinator": {
                        "conversation_id": root_id,
                        "role": "coordinator",
                        "phase": "RUNNING"
                    },
                    "lead": {
                        "conversation_id": "coord-alias",
                        "role": "coordinator",
                        "phase": "RUNNING"
                    },
                    "coder": {
                        "conversation_id": "w-1",
                        "role": "worker",
                        "phase": "RUNNING",
                        "wake_mode": "working",
                        "applied_model": "gemini-3-pro",
                        "model": "fallback-model"
                    },
                    "reviewer": {
                        "conversation_id": "w-2",
                        "phase": "RUNNING",
                        "wake_mode": "mentions",
                        "model": "claude-opus-4-6"
                    },
                    "hunter": {
                        "conversation_id": "w-3",
                        "phase": "RUNNING",
                        "wake_mode": "ANYTHING",
                        "desired_model": "gpt-5"
                    },
                    "killed-flag": {
                        "conversation_id": "w-4",
                        "phase": "RUNNING",
                        "killed": true
                    },
                    "phase-stopped": {
                        "conversation_id": "w-5",
                        "phase": "STOPPED"
                    },
                    "desired-killed": {
                        "conversation_id": "w-6",
                        "desired_state": "killed"
                    },
                    "missing-id": {
                        "phase": "RUNNING"
                    }
                }
            })
            .to_string(),
        )
        .unwrap();

        let members = read_agy_swarm_members(&transcript).expect("members parsed");
        assert!(has_active_agy_swarm_workers(&transcript));
        assert_eq!(members.len(), 6);
        // Sorted by state (working, idle, stopped) then name.
        assert_eq!(members[0].name, "coder");
        assert_eq!(members[0].state, SwarmMemberState::Working);
        assert_eq!(members[0].model.as_deref(), Some("gemini-3-pro"));

        assert_eq!(members[1].name, "hunter");
        assert_eq!(members[1].state, SwarmMemberState::Idle);
        assert_eq!(members[1].model.as_deref(), Some("gpt-5"));

        assert_eq!(members[2].name, "reviewer");
        assert_eq!(members[2].state, SwarmMemberState::Idle);
        assert_eq!(members[2].model.as_deref(), Some("claude-opus-4-6"));

        assert_eq!(members[3].name, "desired-killed");
        assert_eq!(members[3].state, SwarmMemberState::Stopped);
        assert_eq!(members[4].name, "killed-flag");
        assert_eq!(members[4].state, SwarmMemberState::Stopped);
        assert_eq!(members[5].name, "phase-stopped");
        assert_eq!(members[5].state, SwarmMemberState::Stopped);

        // When all workers are idle or stopped, has_active_agy_swarm_workers is false.
        std::fs::write(
            swarm.join("members.json"),
            serde_json::json!({
                "members": {
                    "reviewer": {
                        "conversation_id": "w-2",
                        "phase": "RUNNING",
                        "wake_mode": "all"
                    },
                    "done-worker": {
                        "conversation_id": "w-4",
                        "killed": true
                    }
                }
            })
            .to_string(),
        )
        .unwrap();
        assert!(!has_active_agy_swarm_workers(&transcript));

        // Oversized (> 256 KiB) file is safely rejected.
        let huge = format!(r#"{{"members":{{"big":"{}"}}}}"#, "x".repeat(300 * 1024));
        std::fs::write(swarm.join("members.json"), huge).unwrap();
        assert_eq!(read_agy_swarm_members(&transcript), None);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn small_limit_expands_past_tail_bytes_when_tail_has_zero_messages() {
        use std::io::Write;

        let path = std::env::temp_dir().join(format!(
            "offdesk-tail-expand-{}.jsonl",
            uuid::Uuid::new_v4()
        ));
        {
            let mut f = std::fs::File::create(&path).unwrap();
            writeln!(
                f,
                "{}",
                serde_json::json!({
                    "step_index": 1,
                    "source": "USER_EXPLICIT",
                    "type": "USER_INPUT",
                    "content": "hello before giant tail"
                })
            )
            .unwrap();
            // Append > 4.5 MiB of non-message system/checkpoint noise so the
            // default 4 MiB TAIL_BYTES slice yields 0 messages.
            let blob = "z".repeat(100_000);
            for i in 0..46 {
                writeln!(
                    f,
                    "{}",
                    serde_json::json!({
                        "step_index": 2 + i,
                        "source": "SYSTEM",
                        "type": "SYSTEM_MESSAGE",
                        "content": blob
                    })
                )
                .unwrap();
            }
        }

        let res = read_tail_with_offset(Format::Antigravity, &path, 10).unwrap();
        assert_eq!(
            res.messages.len(),
            1,
            "limit<=16 must expand past 4 MiB TAIL_BYTES when tail yields 0 messages"
        );
        assert!(res.messages[0].text.contains("hello before giant tail"));

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn read_agy_swarm_state_parses_plan_board_tail_secrets_and_worker_activity() {
        use std::io::Write;

        let base = std::env::temp_dir().join(format!(
            "offdesk-agy-swarm-state-{}",
            uuid::Uuid::new_v4()
        ));
        let root_id = "11111111-2222-4333-8444-555555555555";
        let brain = base.join("brain");
        let logs = brain.join(root_id).join(".system_generated").join("logs");
        let swarm = brain.join(root_id).join(".system_generated").join("swarm");
        std::fs::create_dir_all(&logs).unwrap();
        std::fs::create_dir_all(&swarm).unwrap();
        let transcript = logs.join("transcript_full.jsonl");
        std::fs::write(&transcript, "{}\n").unwrap();

        // Write members.json with top-level title + workers including a path-traversal id
        // and a missing worker transcript.
        std::fs::write(
            swarm.join("members.json"),
            serde_json::json!({
                "title": "Fallback Members Title",
                "members": {
                    "coordinator": { "conversation_id": root_id, "role": "coordinator" },
                    "alpha": {
                        "conversation_id": "worker_alpha_1",
                        "phase": "RUNNING",
                        "applied_model": "gemini-3.1-pro"
                    },
                    "beta": {
                        "conversation_id": "worker_beta_2",
                        "wake_mode": "mentions",
                        "model": "claude-sonnet-4-6"
                    },
                    "evil": {
                        "conversation_id": "../escape",
                        "phase": "RUNNING"
                    },
                    "corrupt": {
                        "conversation_id": "worker_corrupt_3",
                        "phase": "RUNNING"
                    },
                    "done": {
                        "conversation_id": "worker_done_4",
                        "killed": true
                    }
                }
            })
            .to_string(),
        )
        .unwrap();

        // Create a decoy transcript at `<base>/escape/.system_generated/logs/transcript.jsonl`
        // to prove path traversal `../escape` is strictly rejected.
        let escape_logs = base
            .join("escape")
            .join(".system_generated")
            .join("logs");
        std::fs::create_dir_all(&escape_logs).unwrap();
        std::fs::write(
            escape_logs.join("transcript.jsonl"),
            format!(
                "{}\n",
                serde_json::json!({
                    "source": "MODEL",
                    "type": "PLANNER_RESPONSE",
                    "response": "SHOULD NEVER BE READ"
                })
            ),
        )
        .unwrap();

        // Write worker_alpha_1 transcript (> 16 KiB so tail-read drops partial first line).
        let alpha_logs = brain
            .join("worker_alpha_1")
            .join(".system_generated")
            .join("logs");
        std::fs::create_dir_all(&alpha_logs).unwrap();
        let expected_ts = chrono::DateTime::parse_from_rfc3339("2026-12-27T11:50:00Z")
            .unwrap()
            .timestamp_millis();
        {
            let mut f = std::fs::File::create(alpha_logs.join("transcript.jsonl")).unwrap();
            for i in 0..40 {
                writeln!(
                    f,
                    "{}",
                    serde_json::json!({
                        "step_index": i,
                        "source": "MODEL",
                        "type": "PLANNER_RESPONSE",
                        "response": format!("old step {i} {}", "p".repeat(600))
                    })
                )
                .unwrap();
            }
            writeln!(
                f,
                "{}",
                serde_json::json!({
                    "step_index": 41,
                    "source": "MODEL",
                    "type": "PLANNER_RESPONSE",
                    "created_at": "2026-12-27T11:50:00Z",
                    "tool_calls": [
                        {
                            "name": "run_command",
                            "args": {
                                "CommandLine": "cargo test -p offdesk-machine --token Bearer supersecret999"
                            }
                        }
                    ]
                })
            )
            .unwrap();
        }

        // Write worker_beta_2 transcript (no explicit timestamp -> falls back to file mtime).
        let beta_logs = brain
            .join("worker_beta_2")
            .join(".system_generated")
            .join("logs");
        std::fs::create_dir_all(&beta_logs).unwrap();
        std::fs::write(
            beta_logs.join("transcript.jsonl"),
            format!(
                "{}\n",
                serde_json::json!({
                    "source": "MODEL",
                    "type": "PLANNER_RESPONSE",
                    "thinking": "Checking edge cases\nsecond line ignored"
                })
            ),
        )
        .unwrap();

        // Write corrupt JSON in worker_corrupt_3 -> must not fail whole swarm read.
        let corrupt_logs = brain
            .join("worker_corrupt_3")
            .join(".system_generated")
            .join("logs");
        std::fs::create_dir_all(&corrupt_logs).unwrap();
        std::fs::write(corrupt_logs.join("transcript.jsonl"), "{not valid json\n").unwrap();

        // Write stopped worker_done_4 transcript -> must NOT be read for stopped workers.
        let done_logs = brain
            .join("worker_done_4")
            .join(".system_generated")
            .join("logs");
        std::fs::create_dir_all(&done_logs).unwrap();
        std::fs::write(
            done_logs.join("transcript.jsonl"),
            format!(
                "{}\n",
                serde_json::json!({
                    "source": "MODEL",
                    "type": "PLANNER_RESPONSE",
                    "response": "stopped worker should not be polled"
                })
            ),
        )
        .unwrap();

        // Write plan.json with goal + threads + long task (> 160 chars).
        let long_task = format!("Implement backend telemetry {}", "字".repeat(180));
        std::fs::write(
            swarm.join("plan.json"),
            serde_json::json!({
                "goal": {
                    "title": "Plan B Swarm Visibility",
                    "line": "Show plan, board posts, and live worker activity"
                },
                "threads": [
                    { "title": "Backend telemetry", "status": "done", "owner": "alpha" },
                    { "title": "Board drawer UX", "status": "in_progress", "owner": "beta" }
                ],
                "tasks": {
                    "alpha": long_task,
                    "beta": "Review protocol compat"
                }
            })
            .to_string(),
        )
        .unwrap();

        // Write board.jsonl (> 128 KiB so seek > 0 drops incomplete first line, > 60 posts
        // so only latest 60 are kept oldest-to-newest, plus secrets and long UTF-8 text).
        {
            let mut f = std::fs::File::create(swarm.join("board.jsonl")).unwrap();
            for seq in 1..=200u64 {
                writeln!(
                    f,
                    "{}",
                    serde_json::json!({
                        "seq": seq,
                        "agent": "worker",
                        "text": format!("Historical post #{seq} {}", "x".repeat(700)),
                        "time": "2026-12-27T11:00:00Z"
                    })
                )
                .unwrap();
            }
            writeln!(
                f,
                "{}",
                serde_json::json!({
                    "seq": 201,
                    "agent": "alpha",
                    "text": "Auth check: Bearer my_secret_jwt_12345 and sk-ant-api03-abcdef123456 and ghp_9876543210abcdef\nnext   line",
                    "time": "2026-12-27T11:49:00Z"
                })
            )
            .unwrap();
            writeln!(
                f,
                "{}",
                serde_json::json!({
                    "seq": 202,
                    "agent": "beta",
                    "text": format!("中文消息 {}", "测".repeat(450)),
                    "time": "2026-12-27T11:50:00Z"
                })
            )
            .unwrap();
        }
        assert!(std::fs::metadata(swarm.join("board.jsonl")).unwrap().len() > MAX_SWARM_BOARD_TAIL_BYTES);

        let state = read_agy_swarm_state(&transcript).expect("swarm state parsed");
        let overview = state.overview.expect("overview present");
        assert_eq!(overview.title.as_deref(), Some("Plan B Swarm Visibility"));
        assert_eq!(
            overview.goal.as_deref(),
            Some("Show plan, board posts, and live worker activity")
        );
        assert_eq!(overview.threads.len(), 2);
        assert_eq!(overview.threads[0].title, "Backend telemetry");
        assert_eq!(overview.threads[0].status.as_deref(), Some("done"));
        assert_eq!(overview.threads[0].owner.as_deref(), Some("alpha"));
        assert_eq!(overview.threads[1].title, "Board drawer UX");
        assert_eq!(overview.threads[1].status.as_deref(), Some("in_progress"));
        // Latest 60 posts kept in oldest-to-newest (newest-last) order: seq 143..=202.
        assert_eq!(overview.recent_posts.len(), MAX_SWARM_BOARD_POSTS);
        assert_eq!(overview.recent_posts[0].seq, 143);
        assert_eq!(overview.recent_posts[MAX_SWARM_BOARD_POSTS - 2].seq, 201);
        assert_eq!(overview.recent_posts[MAX_SWARM_BOARD_POSTS - 1].seq, 202);

        // Secrets masked and whitespace collapsed on post #201.
        let p201 = &overview.recent_posts[MAX_SWARM_BOARD_POSTS - 2].text;
        assert!(!p201.contains("my_secret_jwt_12345"), "p201={p201}");
        assert!(!p201.contains("sk-ant-api03-abcdef123456"), "p201={p201}");
        assert!(!p201.contains("ghp_9876543210abcdef"), "p201={p201}");
        assert!(p201.contains("Bearer [REDACTED]"), "p201={p201}");
        assert!(!p201.contains('\n'), "p201={p201}");
        assert!(p201.contains("next line"), "p201={p201}");

        // UTF-8 safe truncation <= 400 chars on post #202.
        let p202 = &overview.recent_posts[MAX_SWARM_BOARD_POSTS - 1].text;
        assert!(p202.chars().count() <= MAX_SWARM_BOARD_TEXT_CHARS);
        assert!(p202.ends_with('…'));

        // Verify members: task, activity, activity_at_ms, traversal rejection, stopped skipped.
        let by_name: HashMap<&str, &SwarmMemberInfo> =
            state.members.iter().map(|m| (m.name.as_str(), m)).collect();

        let alpha = by_name["alpha"];
        assert!(alpha.task.as_ref().unwrap().chars().count() <= MAX_SWARM_TASK_CHARS);
        assert!(alpha.task.as_ref().unwrap().ends_with('…'));
        let alpha_act = alpha.activity.as_deref().expect("alpha activity");
        assert!(alpha_act.starts_with("run_command: cargo test"), "act={alpha_act}");
        assert!(!alpha_act.contains("supersecret999"), "act={alpha_act}");
        assert!(alpha_act.chars().count() <= MAX_SWARM_WORKER_ACTIVITY_CHARS);
        assert_eq!(alpha.activity_at_ms, Some(expected_ts));

        let beta = by_name["beta"];
        assert_eq!(beta.task.as_deref(), Some("Review protocol compat"));
        assert_eq!(beta.activity.as_deref(), Some("Thinking: Checking edge cases"));
        assert!(beta.activity_at_ms.is_some());

        let evil = by_name["evil"];
        assert_eq!(evil.activity, None);
        assert_eq!(evil.activity_at_ms, None);

        let corrupt = by_name["corrupt"];
        assert_eq!(corrupt.activity, None);

        let done = by_name["done"];
        assert_eq!(done.state, SwarmMemberState::Stopped);
        assert_eq!(done.activity, None);

        // Removing plan.json falls back to members.json top-level title.
        std::fs::remove_file(swarm.join("plan.json")).unwrap();
        let fallback_state = read_agy_swarm_state(&transcript).expect("fallback state");
        assert_eq!(
            fallback_state.overview.as_ref().and_then(|o| o.title.as_deref()),
            Some("Fallback Members Title")
        );
        assert_eq!(
            fallback_state.overview.as_ref().and_then(|o| o.goal.as_deref()),
            None
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn read_agy_swarm_state_enforces_worker_budget_cap_and_path_validation() {
        assert!(is_safe_swarm_conversation_id("abc-123_XYZ"));
        assert!(!is_safe_swarm_conversation_id(""));
        assert!(!is_safe_swarm_conversation_id("../escape"));
        assert!(!is_safe_swarm_conversation_id("a/b"));
        assert!(!is_safe_swarm_conversation_id("a\\b"));
        assert!(!is_safe_swarm_conversation_id(".hidden"));
        assert!(!is_safe_swarm_conversation_id(&"a".repeat(129)));

        let base = std::env::temp_dir().join(format!(
            "offdesk-agy-swarm-cap-{}",
            uuid::Uuid::new_v4()
        ));
        let root_id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
        let brain = base.join("brain");
        let logs = brain.join(root_id).join(".system_generated").join("logs");
        let swarm = brain.join(root_id).join(".system_generated").join("swarm");
        std::fs::create_dir_all(&logs).unwrap();
        std::fs::create_dir_all(&swarm).unwrap();
        let transcript = logs.join("transcript.jsonl");
        std::fs::write(&transcript, "{}\n").unwrap();

        // Create 14 Working workers + 2 Idle workers (total 16 non-stopped > cap of 12).
        let mut members_obj = serde_json::Map::new();
        for i in 0..14u32 {
            let name = format!("w-{i:02}");
            let cid = format!("conv-w-{i:02}");
            members_obj.insert(
                name,
                serde_json::json!({
                    "conversation_id": cid,
                    "phase": "RUNNING"
                }),
            );
            let w_logs = brain.join(&cid).join(".system_generated").join("logs");
            std::fs::create_dir_all(&w_logs).unwrap();
            std::fs::write(
                w_logs.join("transcript.jsonl"),
                format!(
                    "{}\n",
                    serde_json::json!({
                        "source": "MODEL",
                        "type": "PLANNER_RESPONSE",
                        "response": format!("Working on slice {i}")
                    })
                ),
            )
            .unwrap();
        }
        for i in 0..2u32 {
            let name = format!("idle-{i:02}");
            let cid = format!("conv-idle-{i:02}");
            members_obj.insert(
                name,
                serde_json::json!({
                    "conversation_id": cid,
                    "wake_mode": "mentions"
                }),
            );
            let w_logs = brain.join(&cid).join(".system_generated").join("logs");
            std::fs::create_dir_all(&w_logs).unwrap();
            std::fs::write(
                w_logs.join("transcript.jsonl"),
                format!(
                    "{}\n",
                    serde_json::json!({
                        "source": "MODEL",
                        "type": "PLANNER_RESPONSE",
                        "response": format!("Idle worker {i}")
                    })
                ),
            )
            .unwrap();
        }

        std::fs::write(
            swarm.join("members.json"),
            serde_json::json!({ "members": members_obj }).to_string(),
        )
        .unwrap();

        let state = read_agy_swarm_state(&transcript).expect("state");
        let with_activity: Vec<&SwarmMemberInfo> = state
            .members
            .iter()
            .filter(|m| m.activity.is_some())
            .collect();
        assert_eq!(with_activity.len(), MAX_SWARM_ACTIVE_WORKERS_TAIL);
        // All 12 read workers must be the first 12 Working workers (`w-00`..`w-11`),
        // never `w-12`, `w-13`, or `idle-*`.
        assert!(with_activity
            .iter()
            .all(|m| m.state == SwarmMemberState::Working));
        assert_eq!(with_activity[0].name, "w-00");
        assert_eq!(with_activity[11].name, "w-11");
        assert!(state
            .members
            .iter()
            .find(|m| m.name == "w-12")
            .unwrap()
            .activity
            .is_none());
        assert!(state
            .members
            .iter()
            .find(|m| m.name == "idle-00")
            .unwrap()
            .activity
            .is_none());

        let _ = std::fs::remove_dir_all(&base);
    }
}
