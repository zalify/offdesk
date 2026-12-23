//! The conversation of the coding agent in a terminal, read from the agent's own session
//! file (`HubToMachine::AgentTranscript`): Claude Code's
//! `~/.claude/projects/<folder>/<session>.jsonl`, found from `~/.claude/sessions/<pid>.json`,
//! and Codex's rollout, the one its process holds open. What the person and the agent
//! said, and each tool call in one line. Never tool output, thinking or the screen.
//!
//! Message ids are "<byte offset of the line>:<block>", so they only grow as the agent
//! appends, and `after` reads from that line on instead of the whole file.
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use offdesk_protocol::{
    AgentMessage, AgentMessageRole, PlanStatus, PlanStep, SessionUsageSummary, TranscriptQuestion,
    TranscriptQuestionOption,
};
use serde_json::Value;

use crate::codex_title::{find_named_descendants, open_files, Process};

/// The most read from the end of a file when there's no `after`.
const TAIL_BYTES: u64 = 4 * 1024 * 1024;
/// Where looking for the last message's time starts from; grows up to `TAIL_BYTES`.
const LAST_MESSAGE_TAIL_BYTES: u64 = 64 * 1024;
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
    if let [pid] = find_named_descendants(processes, pane_pid, "agy").as_slice() {
        let files = open_files(*pid);
        if let Some(path) = agy_transcript_from_files(&files).filter(|p| p.is_file()) {
            return Some((Format::Antigravity, path));
        }
    }
    None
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

/// Resolve an Antigravity CLI transcript file from a process's open presence lock
/// (`.../antigravity-cli/presence/<uuid>.lock`) or, when no presence lock is open,
/// its open conversation SQLite handle (`.../antigravity-cli/conversations/<uuid>.db{,-wal,-shm}`),
/// mapping to `.../antigravity-cli/brain/<uuid>/.system_generated/logs/transcript_full.jsonl`
/// (falling back to `transcript.jsonl` when `transcript_full.jsonl` is absent).
pub(crate) fn agy_transcript_from_files(files: &[PathBuf]) -> Option<PathBuf> {
    let mut from_presence: Option<PathBuf> = None;
    let mut presence_ambiguous = false;
    let mut from_conversations: Option<PathBuf> = None;
    let mut conversations_ambiguous = false;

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
        let logs_dir = root_dir
            .join("brain")
            .join(id)
            .join(".system_generated")
            .join("logs");
        let transcript = agy_transcript_in_logs_dir(&logs_dir);

        if is_presence {
            if let Some(existing) = &from_presence {
                if existing != &transcript {
                    presence_ambiguous = true;
                }
            } else {
                from_presence = Some(transcript);
            }
        } else if let Some(existing) = &from_conversations {
            if existing != &transcript {
                conversations_ambiguous = true;
            }
        } else {
            from_conversations = Some(transcript);
        }
    }

    if presence_ambiguous {
        return None;
    }
    if from_presence.is_some() {
        return from_presence;
    }
    if conversations_ambiguous {
        return None;
    }
    from_conversations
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

/// When the last message in `path` was written: the message's own time. The file's mtime
/// won't do, since agents also write to it without a message (on resume, a new title).
/// Reads back from the end only as far as it needs to.
pub fn last_message_ms(format: Format, path: &Path) -> std::io::Result<Option<i64>> {
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    let mut window = LAST_MESSAGE_TAIL_BYTES;
    loop {
        let start = len.saturating_sub(window);
        file.seek(SeekFrom::Start(start))?;
        let mut bytes = Vec::new();
        (&mut file).take(window).read_to_end(&mut bytes)?;
        let latest = parse(format, &bytes, start, start > 0)
            .iter()
            .filter_map(|message| message.at_ms)
            .max();
        if latest.is_some() || start == 0 || window >= TAIL_BYTES {
            return Ok(latest);
        }
        window = (window * 8).min(TAIL_BYTES);
    }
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
                });
            }
            cursor = cursor.saturating_add(n as u64);
        }
        return Ok(IncrementalRead {
            messages: Vec::new(),
            usage: None,
            next_offset: start_offset,
            bytes_read,
        });
    };

    let consumed = last_nl + 1;
    let slice = &bytes[..consumed];
    let mut messages = parse(format, slice, start_offset, false);
    let mut usage = extract_usage(format, slice, false);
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
    })
}

/// Read the tail of `path` (up to `TAIL_BYTES`) and return the messages, usage, and
/// exact consumed byte offset for resuming incremental tailing (used on reset / rotation).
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
        });
    }
    let start = len.saturating_sub(TAIL_BYTES);
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    file.take(TAIL_BYTES).read_to_end(&mut bytes)?;
    let bytes_read = bytes.len() as u64;
    let Some(last_nl) = bytes.iter().rposition(|b| *b == b'\n') else {
        return Ok(IncrementalRead {
            messages: Vec::new(),
            usage: None,
            next_offset: start,
            bytes_read,
        });
    };
    let consumed = last_nl + 1;
    let skip_first = start > 0;
    let slice = &bytes[..consumed];
    let mut messages = parse(format, slice, start, skip_first);
    let usage = extract_usage(format, slice, skip_first);
    if messages.len() > limit {
        messages.drain(..messages.len() - limit);
    }
    Ok(IncrementalRead {
        messages,
        usage,
        next_offset: start.saturating_add(consumed as u64),
        bytes_read,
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

    let requested_after = after.and_then(parse_id);
    let valid_after = requested_after.filter(|(offset, _)| {
        *offset < len
            && len.saturating_sub(*offset) <= AFTER_BYTES
            && is_line_boundary(&mut file, *offset)
    });
    let mut reset = requested_after.is_some() && valid_after.is_none();

    let (start, max) = match valid_after {
        Some((offset, _)) => (offset, AFTER_BYTES),
        None => (len.saturating_sub(TAIL_BYTES), TAIL_BYTES),
    };
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    file.take(max).read_to_end(&mut bytes)?;
    let skip_first = valid_after.is_none() && start > 0;
    let mut messages = parse(format, &bytes, start, skip_first);
    let mut usage = extract_usage(format, &bytes, skip_first);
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
    if let Some(after_id) = valid_after {
        messages.retain(|message| parse_id(&message.id).is_some_and(|id| id > after_id));
        if messages.len() > limit {
            // Always keep the LATEST `limit` messages right at the live tip rather than
            // truncating forward from an old cursor (which would strand Chat in the past
            // while Terminal continues live), and signal `reset: true` because earlier
            // messages in the gap were skipped.
            messages.drain(..messages.len() - limit);
            reset = true;
        }
    } else if messages.len() > limit {
        messages.drain(..messages.len() - limit);
    }
    Ok(CheckedTranscriptRead {
        messages,
        usage,
        reset,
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

/// Extract live model, context window occupancy, cumulative tokens, and rate-limit
/// percentages from a Claude Code or Codex JSONL transcript slice.
pub fn extract_usage(format: Format, bytes: &[u8], skip_first: bool) -> Option<SessionUsageSummary> {
    let mut summary = SessionUsageSummary::default();
    let mut saw_any = false;
    let mut offset = 0usize;
    let mut first = true;

    // Claude streams multiple JSONL lines per assistant turn (one per content block)
    // carrying identical usage snapshots. Deduplicate by `message.id` (falling back
    // to `requestId` or line offset), keeping the last line per turn so `output_tokens`
    // reflects the final value.
    struct ClaudeTurnUsage {
        non_cached_input: u64,
        cache_read: u64,
        output: u64,
    }
    let mut claude_turns: std::collections::HashMap<String, ClaudeTurnUsage> =
        std::collections::HashMap::new();
    let mut claude_observed_max_ctx: u64 = 0;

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
        if line.is_empty() {
            continue;
        }
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            continue;
        };

        match format {
            Format::Claude => {
                // `/model` applies from the next turn: until that turn's own model is
                // written, this is the one the session runs
                if let Some(model) = claude_switched_model(&value) {
                    summary.model = Some(model);
                    saw_any = true;
                    continue;
                }
                if value.get("type").and_then(Value::as_str) != Some("assistant") {
                    continue;
                }
                // Skip subagent / sidechain turns so they don't pollute main session model or context.
                if value.get("isSidechain").and_then(Value::as_bool) == Some(true) {
                    continue;
                }
                let Some(msg) = value.get("message") else {
                    continue;
                };
                if let Some(m) = msg.get("model").and_then(Value::as_str).map(str::trim) {
                    if !m.is_empty() && m != "<synthetic>" {
                        summary.model = Some(m.to_string());
                        saw_any = true;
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
                        saw_any = true;
                        let ctx = input + cache_read + cache_create;
                        if ctx > 0 {
                            summary.context_tokens = Some(ctx);
                            claude_observed_max_ctx = claude_observed_max_ctx.max(ctx);
                        }
                        let turn_key = msg
                            .get("id")
                            .and_then(Value::as_str)
                            .or_else(|| value.get("requestId").and_then(Value::as_str))
                            .map(ToOwned::to_owned)
                            .unwrap_or_else(|| format!("line:{line_offset}"));
                        claude_turns.insert(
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
                            summary.model = Some(m.trim().to_string());
                            saw_any = true;
                        }
                    }
                } else if kind == "event_msg" {
                    let Some(payload) = value.get("payload") else {
                        continue;
                    };
                    if payload.get("type").and_then(Value::as_str) != Some("token_count") {
                        continue;
                    }
                    if let Some(info) = payload.get("info") {
                        if let Some(window) =
                            info.get("model_context_window").and_then(Value::as_u64)
                        {
                            if window > 0 {
                                summary.context_window = Some(window);
                                saw_any = true;
                            }
                        }
                        if let Some(last) = info.get("last_token_usage") {
                            // Codex `input_tokens` already includes `cached_input_tokens`, so
                            // the fallback sums `input_tokens + output_tokens` (matching `total_tokens`).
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
                                summary.context_tokens = Some(total);
                                saw_any = true;
                            }
                        }
                        if let Some(totals) = info.get("total_token_usage") {
                            let cached = totals
                                .get("cached_input_tokens")
                                .and_then(Value::as_u64)
                                .unwrap_or(0);
                            if let Some(inp) = totals.get("input_tokens").and_then(Value::as_u64) {
                                // Align with Claude: Input = non-cached input tokens.
                                summary.total_input_tokens = Some(inp.saturating_sub(cached));
                                saw_any = true;
                            }
                            if let Some(out) = totals.get("output_tokens").and_then(Value::as_u64) {
                                summary.total_output_tokens = Some(out);
                                saw_any = true;
                            }
                            if totals.get("cached_input_tokens").and_then(Value::as_u64).is_some() {
                                summary.cache_read_tokens = Some(cached);
                                saw_any = true;
                            }
                        }
                    }
                    if let Some(limits) = payload.get("rate_limits") {
                        if let Some(p) = limits.get("primary") {
                            if let Some(pct) = p.get("used_percent").and_then(Value::as_f64) {
                                summary.rate_limit_primary_percent = Some(pct);
                                saw_any = true;
                            }
                            if let Some(reset) = p.get("resets_at").and_then(Value::as_i64) {
                                summary.rate_limit_reset_at = Some(reset);
                            }
                        }
                        if let Some(s) = limits.get("secondary") {
                            if let Some(pct) = s.get("used_percent").and_then(Value::as_f64) {
                                summary.rate_limit_secondary_percent = Some(pct);
                                saw_any = true;
                            }
                        }
                    }
                }
            }
            Format::Antigravity => {
                if let Some(m) = value.get("model").and_then(Value::as_str) {
                    if !m.trim().is_empty() {
                        summary.model = Some(m.trim().to_string());
                        saw_any = true;
                    }
                }
            }
        }
    }

    // Finalize deduplicated totals and context window / percentage after scanning all lines
    // so window resolution and field ordering are always consistent.
    if matches!(format, Format::Claude) && !claude_turns.is_empty() {
        let mut total_in = 0u64;
        let mut total_cache = 0u64;
        let mut total_out = 0u64;
        for t in claude_turns.values() {
            total_in = total_in.saturating_add(t.non_cached_input);
            total_cache = total_cache.saturating_add(t.cache_read);
            total_out = total_out.saturating_add(t.output);
        }
        summary.total_input_tokens = Some(total_in);
        summary.cache_read_tokens = Some(total_cache);
        summary.total_output_tokens = Some(total_out);
        if summary.context_tokens.is_some() {
            summary.context_window = Some(claude_context_window(
                summary.model.as_deref(),
                claude_observed_max_ctx,
            ));
        }
    }

    if let (Some(ctx), Some(window)) = (summary.context_tokens, summary.context_window) {
        if ctx > 0 && window > 0 {
            summary.context_percent = Some((ctx as f64) / (window as f64) * 100.0);
        }
    }

    saw_any.then_some(summary)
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

/// The messages in `bytes`, which start at `base` in the file. `skip_first`: it starts
/// mid-line (a tail), so the first line is cut and skipped. Only whole lines are read.
pub fn parse(format: Format, bytes: &[u8], base: u64, skip_first: bool) -> Vec<AgentMessage> {
    let mut messages = Vec::new();
    let mut offset = 0usize;
    let mut first = true;
    while offset < bytes.len() {
        let Some(end) = bytes[offset..]
            .iter()
            .position(|b| *b == b'\n')
            .map(|i| offset + i)
        else {
            break; // a line still being written
        };
        let line = &bytes[offset..end];
        let at = base + offset as u64;
        offset = end + 1;
        if std::mem::take(&mut first) && skip_first {
            continue;
        }
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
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
            continue;
        }
        let entries = match format {
            Format::Claude => claude_entries_rich(&value),
            Format::Codex => codex_entries_rich(&value),
            Format::Antigravity => antigravity_entries_rich(&value),
        };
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
    messages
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

/// Antigravity CLI `transcript.jsonl` entries: user turns, planner responses, and tool calls.
fn antigravity_entries_rich(value: &Value) -> Vec<ParsedEntry> {
    let source = value.get("source").and_then(Value::as_str);
    let kind = value.get("type").and_then(Value::as_str);
    if matches!(source, Some("USER" | "USER_EXPLICIT")) || kind == Some("USER_INPUT") {
        let Some(text) = value
            .get("content")
            .or_else(|| value.get("text"))
            .and_then(Value::as_str)
            .map(antigravity_user_request)
            .and_then(said_by_person)
        else {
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
        assert_eq!(last_message_ms(Format::Claude, &path).unwrap(), Some(at));
        std::fs::write(&path, lines(&values[1..])).unwrap();
        assert_eq!(last_message_ms(Format::Claude, &path).unwrap(), None);
        std::fs::remove_dir_all(&dir).unwrap();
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
}
