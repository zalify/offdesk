//! Recall (撤回) a message the person sent to a coding agent: copy the agent's session
//! file up to just before that message under a new session id, so the agent can be
//! restarted on the copy and that message (and everything after it) is gone from its
//! context. The original session file is never touched.
//!
//! Message ids are the transcript's "<byte offset of the line>:<block>"
//! (`agent_transcript.rs`). Session ids are UUIDs, and the copy swaps the old id for a
//! new one of the same length, so every message kept keeps its id.
use std::io::Write;
use std::path::{Path, PathBuf};

use offdesk_protocol::AgentMessageRole;
use serde_json::Value;

use crate::agent_transcript::Format;

pub const NOT_FOUND: &str = "找不到这条消息，它可能已经不在当前对话里了";
pub const UNSUPPORTED: &str = "当前对话暂不支持撤回";
pub const CODEX_REVERT_FILES_UNSUPPORTED: &str =
    "Codex 暂不支持同时撤销文件改动，请取消勾选后仅回退对话";
pub const AGY_HIBERNATED_UNSUPPORTED: &str = "请先唤醒这个 Antigravity 对话后再撤回";

/// One complete line of a session file: where it starts and its bytes (no newline).
struct Line<'a> {
    at: usize,
    bytes: &'a [u8],
}

/// The complete lines of `content`; a last line still being written is left out.
fn lines(content: &[u8]) -> Vec<Line<'_>> {
    let mut out = Vec::new();
    let mut at = 0usize;
    while at < content.len() {
        let Some(rel) = content[at..].iter().position(|b| *b == b'\n') else {
            break;
        };
        out.push(Line {
            at,
            bytes: &content[at..at + rel],
        });
        at += rel + 1;
    }
    out
}

fn parse(line: &Line<'_>) -> Option<Value> {
    serde_json::from_slice(line.bytes).ok()
}

/// The text of a line that is something the person typed; None for anything else
/// (tool results, the harness's own reminders, compaction summaries, the agent).
fn person_prompt(format: Format, value: &Value) -> Option<String> {
    let entries = match format {
        Format::Claude => {
            if value.get("isCompactSummary").and_then(Value::as_bool) == Some(true) {
                return None;
            }
            crate::agent_transcript::claude_entries(value)
        }
        Format::Codex => crate::agent_transcript::codex_entries(value),
        Format::Antigravity => return None,
    };
    match entries.as_slice() {
        [(AgentMessageRole::User, text)] => Some(text.clone()),
        _ => None,
    }
}

fn normalize(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn same_text(found: &str, wanted: &str) -> bool {
    wanted.trim().is_empty() || normalize(found) == normalize(wanted)
}

fn message_offset(message_id: &str) -> Option<usize> {
    let (offset, block) = message_id.split_once(':')?;
    block.parse::<u32>().ok()?;
    offset.parse().ok()
}

/// Where the copy ends: the start of the first line that belongs to the turn the
/// person's message `message_id` (with `text`) opened. Found by the id first; when the
/// id points at no such message (or at another one), by the text, latest first.
pub fn find_cut(
    format: Format,
    content: &[u8],
    message_id: &str,
    text: &str,
) -> Result<usize, String> {
    if !matches!(format, Format::Claude | Format::Codex) {
        return Err(UNSUPPORTED.to_string());
    }
    let lines = lines(content);
    let by_id = message_offset(message_id).and_then(|offset| {
        let index = lines.iter().position(|line| line.at == offset)?;
        let prompt = person_prompt(format, &parse(&lines[index])?)?;
        same_text(&prompt, text).then_some(index)
    });
    let index = match by_id {
        Some(index) => index,
        None if !text.trim().is_empty() => lines
            .iter()
            .enumerate()
            .rev()
            .find(|(_, line)| {
                parse(line)
                    .and_then(|value| person_prompt(format, &value))
                    .is_some_and(|prompt| same_text(&prompt, text))
            })
            .map(|(index, _)| index)
            .ok_or_else(|| NOT_FOUND.to_string())?,
        None => return Err(NOT_FOUND.to_string()),
    };
    let start = turn_start(format, &lines, index);
    if start == 0 && format == Format::Codex {
        // The rollout's first line is its session_meta: never cut that away
        return Err(NOT_FOUND.to_string());
    }
    Ok(lines[start].at)
}

/// Step back from the person's message over the lines the agent writes just before it
/// for the same turn, so the copy doesn't end on half a turn.
fn turn_start(format: Format, lines: &[Line<'_>], index: usize) -> usize {
    let target = parse(&lines[index]);
    let target_uuid = target
        .as_ref()
        .and_then(|v| v.get("uuid"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let mut start = index;
    while start > 0 {
        let Some(prev) = parse(&lines[start - 1]) else {
            break;
        };
        let belongs = match format {
            // The file snapshot Claude Code takes for the message it is about to log
            Format::Claude => {
                prev.get("type").and_then(Value::as_str) == Some("file-history-snapshot")
                    && target_uuid.is_some()
                    && prev.get("messageId").and_then(Value::as_str) == target_uuid.as_deref()
            }
            // A Codex turn opens with its context and settings, then the message
            Format::Codex => match prev.get("type").and_then(Value::as_str) {
                Some("turn_context" | "world_state") => true,
                Some("event_msg") => matches!(
                    prev.get("payload")
                        .and_then(|p| p.get("type"))
                        .and_then(Value::as_str),
                    Some("task_started" | "turn_started" | "thread_settings_applied")
                ),
                _ => false,
            },
            Format::Antigravity => false,
        };
        if !belongs {
            break;
        }
        start -= 1;
    }
    start
}

/// Whether anything of the conversation is left before `cut` (Claude: a message by
/// either side). Claude Code can't resume a session file with no messages in it.
pub fn has_conversation(format: Format, content: &[u8], cut: usize) -> bool {
    lines(&content[..cut.min(content.len())])
        .iter()
        .filter_map(parse)
        .any(|value| match format {
            Format::Claude => matches!(
                value.get("type").and_then(Value::as_str),
                Some("user" | "assistant")
            ),
            _ => true,
        })
}

/// The session id the file belongs to: Claude Code's file name, Codex's session_meta.
pub fn session_id_of(format: Format, path: &Path, content: &[u8]) -> Option<String> {
    let id = match format {
        Format::Claude => path.file_stem()?.to_str()?.to_string(),
        Format::Codex => {
            let first = lines(content).into_iter().next()?;
            let value = parse(&first)?;
            if value.get("type").and_then(Value::as_str) != Some("session_meta") {
                return None;
            }
            value.get("payload")?.get("id")?.as_str()?.to_string()
        }
        Format::Antigravity => return None,
    };
    uuid::Uuid::parse_str(&id).ok()?;
    Some(id)
}

/// `content` up to `cut` with every JSON string that is exactly `old_id` changed to
/// `new_id` (Claude's `sessionId`, Codex's session_meta `id` / `session_id` and each
/// event's `thread_id`). Both are UUIDs, so offsets (and message ids) stay the same.
pub fn rewrite(content: &[u8], cut: usize, old_id: &str, new_id: &str) -> Vec<u8> {
    let kept = &content[..cut.min(content.len())];
    let from = format!("\"{old_id}\"");
    let to = format!("\"{new_id}\"");
    let from = from.as_bytes();
    let mut out = Vec::with_capacity(kept.len());
    let mut i = 0usize;
    while i < kept.len() {
        if kept[i..].starts_with(from) {
            out.extend_from_slice(to.as_bytes());
            i += from.len();
        } else {
            out.push(kept[i]);
            i += 1;
        }
    }
    if out.last().is_some_and(|b| *b != b'\n') {
        out.push(b'\n');
    }
    out
}

/// Where the copy goes: next to the original, named for the new id the way the agent
/// names its own sessions.
pub fn new_session_path(
    format: Format,
    path: &Path,
    old_id: &str,
    new_id: &str,
) -> Option<PathBuf> {
    let name = path.file_name()?.to_str()?;
    let new_name = match format {
        Format::Claude => format!("{new_id}.jsonl"),
        Format::Codex if name.contains(old_id) => name.replace(old_id, new_id),
        Format::Codex => format!(
            "rollout-{}-{new_id}.jsonl",
            chrono::Local::now().format("%Y-%m-%dT%H-%M-%S")
        ),
        Format::Antigravity => return None,
    };
    Some(path.with_file_name(new_name))
}

/// A recalled copy of a session, written next to the original.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rewound {
    pub session_id: String,
    /// None when nothing of the conversation was left to copy (Claude): the agent
    /// starts a new session under `session_id` instead.
    pub path: Option<PathBuf>,
}

/// Alias used by structured session rewind callers.
pub type RewoundSession = Rewound;

/// Locate the byte cut offset just before the `kept_user_turns`-th (0-indexed)
/// user turn in `content`.
///
/// Using the user-turn index avoids ambiguity when the same prompt text (e.g.
/// `"continue"`) appears multiple times in a conversation. When the message at
/// `kept_user_turns` does not match `text` (or is out of bounds) and `text` is
/// non-empty, falls back to the closest user turn matching `text` (tie-breaking
/// toward the later turn).
pub fn find_cut_by_turn_index(
    format: Format,
    content: &[u8],
    kept_user_turns: u32,
    text: &str,
) -> Result<usize, String> {
    if !matches!(format, Format::Claude | Format::Codex) {
        return Err(UNSUPPORTED.to_string());
    }
    let all_lines = lines(content);
    let user_turns: Vec<(usize, String)> = all_lines
        .iter()
        .enumerate()
        .filter_map(|(idx, line)| {
            let value = parse(line)?;
            let prompt = person_prompt(format, &value)?;
            Some((idx, prompt))
        })
        .collect();
    if user_turns.is_empty() {
        return Err(NOT_FOUND.to_string());
    }

    let target_turn = kept_user_turns as usize;
    let exact_match = user_turns
        .get(target_turn)
        .filter(|(_, prompt)| same_text(prompt, text))
        .map(|(line_idx, _)| *line_idx);

    let line_index = match exact_match {
        Some(idx) => idx,
        None if !text.trim().is_empty() => user_turns
            .iter()
            .enumerate()
            .filter(|(_, (_, prompt))| same_text(prompt, text))
            .min_by_key(|(turn_idx, _)| {
                let dist = turn_idx.abs_diff(target_turn);
                // Prefer closest turn to `kept_user_turns`; break ties toward the later turn.
                (dist, usize::MAX - *turn_idx)
            })
            .map(|(_, (line_idx, _))| *line_idx)
            .ok_or_else(|| NOT_FOUND.to_string())?,
        None => return Err(NOT_FOUND.to_string()),
    };

    let start = turn_start(format, &all_lines, line_index);
    if start == 0 && format == Format::Codex {
        // The rollout's first line is its session_meta: never cut that away.
        return Err(NOT_FOUND.to_string());
    }
    Ok(all_lines[start].at)
}

fn rewind_file_at_cut(
    format: Format,
    path: &Path,
    content: &[u8],
    cut: usize,
) -> Result<Rewound, String> {
    let old_id = session_id_of(format, path, content)
        .ok_or_else(|| "认不出 Agent 的会话文件".to_string())?;
    let new_id = uuid::Uuid::new_v4().to_string();
    if format == Format::Claude && !has_conversation(format, content, cut) {
        return Ok(Rewound {
            session_id: new_id,
            path: None,
        });
    }
    let bytes = rewrite(content, cut, &old_id, &new_id);
    let new_path = new_session_path(format, path, &old_id, &new_id)
        .ok_or_else(|| "认不出 Agent 的会话文件".to_string())?;
    write_new(&new_path, &bytes).map_err(|e| format!("无法保存撤回后的会话：{e}"))?;
    Ok(Rewound {
        session_id: new_id,
        path: Some(new_path),
    })
}

/// Cut the session in `path` just before the person's message and save the copy under
/// a new id. Fails, writing nothing, when the message isn't there.
pub fn rewind_file(
    format: Format,
    path: &Path,
    message_id: &str,
    text: &str,
) -> Result<Rewound, String> {
    let content = std::fs::read(path).map_err(|e| format!("读不到 Agent 的会话文件：{e}"))?;
    let cut = find_cut(format, &content, message_id, text)?;
    rewind_file_at_cut(format, path, &content, cut)
}

/// Cut the session in `source` just before the `kept_user_turns`-th user turn and save
/// the copy under a new id. Fails, writing nothing, when the target turn isn't found.
pub fn rewind_file_by_turn_index(
    format: Format,
    source: &Path,
    kept_user_turns: u32,
    text: &str,
) -> Result<RewoundSession, String> {
    let content = std::fs::read(source).map_err(|e| format!("读不到 Agent 的会话文件：{e}"))?;
    let cut = find_cut_by_turn_index(format, &content, kept_user_turns, text)?;
    rewind_file_at_cut(format, source, &content, cut)
}

fn is_safe_provider_session_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Encode a working directory the way Claude Code names its project folders under
/// `~/.claude/projects/<encoded-cwd>/` (replacing non-alphanumeric chars other than `-`
/// with `-`).
fn encode_claude_project_dir(cwd: &str) -> String {
    cwd.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' {
                c
            } else {
                '-'
            }
        })
        .collect()
}

fn find_codex_rollout_recursive(dir: &Path, provider_session_id: &str, depth: usize) -> Option<PathBuf> {
    if depth > 6 {
        return None;
    }
    let entries = std::fs::read_dir(dir).ok()?;
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            let matched = path
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|name| name.ends_with(".jsonl") && name.contains(provider_session_id));
            if matched {
                return Some(path);
            }
        } else if path.is_dir() {
            subdirs.push(path);
        }
    }
    // Check newest date directories first (descending lexicographical order on yyyy/mm/dd).
    subdirs.sort_by(|a, b| b.cmp(a));
    for sub in subdirs {
        if let Some(found) = find_codex_rollout_recursive(&sub, provider_session_id, depth + 1) {
            return Some(found);
        }
    }
    None
}

fn find_session_file_by_id_in(
    format: Format,
    cwd: &str,
    provider_session_id: &str,
    claude_home: Option<&Path>,
    codex_home: Option<&Path>,
) -> Option<PathBuf> {
    if !is_safe_provider_session_id(provider_session_id) {
        return None;
    }
    match format {
        Format::Claude => {
            let projects = claude_home?.join("projects");
            let file_name = format!("{provider_session_id}.jsonl");
            let expanded_cwd = crate::hub_conn::expand_tilde(cwd);
            if !expanded_cwd.is_empty() {
                let encoded = encode_claude_project_dir(&expanded_cwd);
                let direct = projects.join(&encoded).join(&file_name);
                if direct.is_file() {
                    return Some(direct);
                }
            }
            std::fs::read_dir(&projects)
                .ok()?
                .flatten()
                .map(|entry| entry.path().join(&file_name))
                .find(|path| path.is_file())
        }
        Format::Codex => {
            let sessions = codex_home?.join("sessions");
            find_codex_rollout_recursive(&sessions, provider_session_id, 0)
        }
        Format::Antigravity => None,
    }
}

/// Locate a Claude or Codex session JSONL file directly by `provider_session_id`
/// (and optional `cwd` fast path for Claude) without needing a PTY pane.
pub fn find_session_file_by_id(
    format: Format,
    cwd: &str,
    provider_session_id: &str,
) -> Option<PathBuf> {
    find_session_file_by_id_in(
        format,
        cwd,
        provider_session_id,
        crate::agent_transcript::claude_home().as_deref(),
        crate::local_sessions::codex_home().as_deref(),
    )
}

fn write_new(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    let written = file.write_all(bytes).and_then(|()| file.sync_all());
    if written.is_err() {
        let _ = std::fs::remove_file(path);
    }
    written
}

/// The resume command for the new session: the agent's own flags, its session swapped.
/// Claude with nothing left to resume starts a new session under that id instead.
pub fn resume_argv_for(
    kind: crate::revive::AgentKind,
    argv: &[String],
    new_id: &str,
    has_file: bool,
) -> Result<Vec<String>, String> {
    use crate::revive::AgentKind;
    let mut out = argv.to_vec();
    match kind {
        AgentKind::Claude => {
            let at = out
                .iter()
                .position(|t| t == "--resume")
                .ok_or_else(|| "认不出 Agent 的启动参数".to_string())?;
            if at + 1 >= out.len() {
                return Err("认不出 Agent 的启动参数".to_string());
            }
            if has_file {
                out[at + 1] = new_id.to_string();
            } else {
                out[at] = "--session-id".to_string();
                out[at + 1] = new_id.to_string();
            }
        }
        AgentKind::Codex => {
            let at = out
                .iter()
                .position(|t| t == "resume")
                .ok_or_else(|| "认不出 Agent 的启动参数".to_string())?;
            if at + 1 >= out.len() {
                return Err("认不出 Agent 的启动参数".to_string());
            }
            out[at + 1] = new_id.to_string();
        }
        AgentKind::Antigravity => return Err(UNSUPPORTED.to_string()),
    }
    Ok(out)
}

/// Resolved target inside an Antigravity `transcript.jsonl` for native rewind.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgyRewindTarget {
    /// Byte offset of the target `USER_INPUT` line in `transcript.jsonl`.
    pub cut_offset: u64,
    /// `step_index` of the target `USER_INPUT` line (if present).
    pub cut_step_index: Option<u64>,
    /// How many `Up` arrow presses from `> (current)` reach this user turn.
    pub steps_up: usize,
    /// Total active user turns before rewind.
    pub total_user_turns: usize,
    /// Extracted user prompt text of the target turn.
    pub prompt_text: String,
}

/// Extract the conversation UUID from an Antigravity transcript path
/// (`.../antigravity-cli/brain/<uuid>/.system_generated/logs/transcript.jsonl`).
pub fn agy_conversation_id_from_path(path: &Path) -> Option<String> {
    let logs = path.parent()?;
    let sys_gen = logs.parent()?;
    let conv_dir = sys_gen.parent()?;
    let id = conv_dir.file_name()?.to_str()?;
    uuid::Uuid::parse_str(id).ok()?;
    Some(id.to_string())
}

/// Locate the user turn to rewind to inside an Antigravity `transcript.jsonl`,
/// respecting both previously recorded rewind cutoffs and `step_index` branch collapses.
pub fn find_agy_rewind_target(
    content: &[u8],
    cutoffs: &[crate::agent_transcript::AgyRewindCutoff],
    message_id: &str,
    text: &str,
) -> Result<AgyRewindTarget, String> {
    struct ActiveTurn {
        offset: u64,
        step_index: Option<u64>,
        text: String,
    }

    let mut active_turns: Vec<ActiveTurn> = Vec::new();
    let mut last_step: Option<u64> = None;

    for line in lines(content) {
        let at = line.at as u64;
        if crate::agent_transcript::offset_in_cutoffs(at, cutoffs) {
            continue;
        }
        let Some(value) = parse(&line) else {
            continue;
        };
        let step = value.get("step_index").and_then(Value::as_u64);
        if let Some(s) = step {
            if last_step.is_some_and(|prev| s <= prev) {
                while active_turns
                    .last()
                    .and_then(|t| t.step_index)
                    .is_some_and(|ts| ts >= s)
                {
                    active_turns.pop();
                }
            }
            last_step = Some(s);
        }
        if let Some(prompt) = crate::agent_transcript::antigravity_user_text(&value) {
            active_turns.push(ActiveTurn {
                offset: at,
                step_index: step,
                text: prompt,
            });
        }
    }

    if active_turns.is_empty() {
        return Err(NOT_FOUND.to_string());
    }

    let by_id = message_offset(message_id).and_then(|offset| {
        let idx = active_turns.iter().position(|t| t.offset == offset as u64)?;
        same_text(&active_turns[idx].text, text).then_some(idx)
    });
    let target_idx = match by_id {
        Some(idx) => idx,
        None if !text.trim().is_empty() => active_turns
            .iter()
            .enumerate()
            .rev()
            .find(|(_, t)| same_text(&t.text, text))
            .map(|(idx, _)| idx)
            .ok_or_else(|| NOT_FOUND.to_string())?,
        None => return Err(NOT_FOUND.to_string()),
    };

    let total = active_turns.len();
    let chosen = &active_turns[target_idx];
    Ok(AgyRewindTarget {
        cut_offset: chosen.offset,
        cut_step_index: chosen.step_index,
        steps_up: total.saturating_sub(target_idx),
        total_user_turns: total,
        prompt_text: chosen.text.clone(),
    })
}

/// Whether `screen` currently displays Antigravity CLI's rewind picker overlay.
pub fn agy_picker_is_open(screen: &str) -> bool {
    screen.contains("Rewind Conversation")
        && (screen.contains("Navigate") || screen.contains("(current)"))
}

/// Extract the currently highlighted item text (`> ...`) inside Antigravity CLI's
/// `Rewind Conversation` picker panel (below the `Rewind Conversation` header).
pub fn extract_agy_selected_picker_line(screen: &str) -> Option<String> {
    let after_header = screen.rsplit_once("Rewind Conversation")?.1;
    for raw in after_header.lines() {
        let trimmed = raw.trim_start();
        if let Some(rest) = trimmed
            .strip_prefix("> ")
            .or_else(|| trimmed.strip_prefix("❯ "))
            .or_else(|| trimmed.strip_prefix("› "))
        {
            let text = rest.trim();
            if !text.is_empty() {
                return Some(text.to_string());
            }
        }
    }
    None
}

/// Check whether a highlighted line from Antigravity's rewind picker represents
/// `target_text`. Antigravity collapses whitespace and may truncate long prompts with `…`.
pub fn agy_picker_matches_target(selected: &str, target_text: &str) -> bool {
    let sel_clean = selected
        .trim()
        .trim_end_matches('…')
        .trim_end_matches("...")
        .trim();
    if sel_clean.is_empty() || sel_clean == "(current)" {
        return false;
    }
    let norm_sel = normalize(sel_clean);
    let norm_target = normalize(target_text);
    if norm_sel.is_empty() || norm_target.is_empty() {
        return false;
    }
    if norm_sel == norm_target {
        return true;
    }
    // Picker truncates long prompts to a single line: accept prefix match if at least
    // 12 chars (or the full target if shorter).
    if norm_target.starts_with(&norm_sel) {
        return norm_sel.chars().count() >= 12.min(norm_target.chars().count());
    }
    false
}

/// Revert workspace files tracked in Claude Code's `file-history-snapshot` entries
/// at or after `cut`, restoring backups from `<claude_home>/file-history/<old_id>/`
/// or deleting newly created files whose pre-turn `backupFileName` was `null`.
pub fn revert_claude_files_since_cut(
    content: &[u8],
    cut: usize,
    old_session_id: &str,
    claude_home: &Path,
    fallback_cwd: Option<&Path>,
) -> Result<usize, String> {
    let mut earliest_backups: std::collections::BTreeMap<PathBuf, Option<String>> =
        std::collections::BTreeMap::new();

    for line in lines(content) {
        if line.at < cut {
            continue;
        }
        let Some(value) = parse(&line) else {
            continue;
        };
        if value.get("type").and_then(Value::as_str) != Some("file-history-snapshot") {
            continue;
        }
        let Some(backups) = value
            .get("snapshot")
            .and_then(|s| s.get("trackedFileBackups"))
            .and_then(Value::as_object)
        else {
            continue;
        };
        for (file_key, meta) in backups {
            let resolved = resolve_claude_backup_target_path(file_key, meta, fallback_cwd);
            let Some(target_path) = resolved else {
                continue;
            };
            let backup_name = meta
                .get("backupFileName")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .map(str::to_string);
            // Keep the EARLIEST snapshot at/after `cut` for each file (its state right
            // before the first edit in the rewound region).
            earliest_backups.entry(target_path).or_insert(backup_name);
        }
    }

    let backup_dir = claude_home.join("file-history").join(old_session_id);
    let mut reverted = 0usize;
    for (target_path, backup_name) in earliest_backups {
        match backup_name {
            Some(fname) => {
                // Guard against path traversal in backupFileName
                if fname.contains('/') || fname.contains('\\') || fname.contains("..") {
                    continue;
                }
                let src = backup_dir.join(&fname);
                if !src.is_file() {
                    continue;
                }
                if let Some(parent) = target_path.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                std::fs::copy(&src, &target_path).map_err(|e| {
                    format!(
                        "无法恢复文件 {}：{e}",
                        target_path.to_string_lossy()
                    )
                })?;
                reverted += 1;
            }
            None => {
                // File did not exist prior to the rewound turn.
                if target_path.is_file() {
                    std::fs::remove_file(&target_path).map_err(|e| {
                        format!(
                            "无法撤销新建文件 {}：{e}",
                            target_path.to_string_lossy()
                        )
                    })?;
                    reverted += 1;
                }
            }
        }
    }
    Ok(reverted)
}

fn resolve_claude_backup_target_path(
    file_key: &str,
    meta: &Value,
    fallback_cwd: Option<&Path>,
) -> Option<PathBuf> {
    let key_path = Path::new(file_key);
    if key_path.is_absolute() {
        return Some(key_path.to_path_buf());
    }
    if let Some(cwd) = fallback_cwd {
        let joined = cwd.join(key_path);
        if joined.exists() || key_path.components().count() > 1 {
            return Some(joined);
        }
    }
    if let Some(parent) = meta
        .get("realParentDir")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        if let Some(fname) = key_path.file_name() {
            return Some(Path::new(parent).join(fname));
        }
    }
    fallback_cwd.map(|cwd| cwd.join(key_path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::revive::AgentKind;

    const OLD: &str = "11111111-2222-4333-8444-555555555555";

    fn scratch() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("offdesk-rewind-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn join(lines: &[String]) -> Vec<u8> {
        let mut out = String::new();
        for line in lines {
            out.push_str(line);
            out.push('\n');
        }
        out.into_bytes()
    }

    fn offset_of(content: &[u8], line_index: usize) -> usize {
        lines(content)[line_index].at
    }

    fn claude_fixture() -> Vec<String> {
        let s = OLD;
        vec![
            format!(r#"{{"type":"file-history-snapshot","messageId":"u1","snapshot":{{}}}}"#),
            format!(
                r#"{{"type":"user","uuid":"u1","parentUuid":null,"sessionId":"{s}","message":{{"role":"user","content":"fix the build"}}}}"#
            ),
            format!(
                r#"{{"type":"assistant","uuid":"a1","parentUuid":"u1","sessionId":"{s}","message":{{"role":"assistant","content":[{{"type":"tool_use","id":"t1","name":"Bash","input":{{"command":"make"}}}}]}}}}"#
            ),
            format!(
                r#"{{"type":"user","uuid":"r1","parentUuid":"a1","sessionId":"{s}","message":{{"role":"user","content":[{{"type":"tool_result","tool_use_id":"t1","content":"fix the build"}}]}}}}"#
            ),
            format!(
                r#"{{"type":"assistant","uuid":"a2","parentUuid":"r1","sessionId":"{s}","message":{{"role":"assistant","content":[{{"type":"text","text":"Fixed."}}]}}}}"#
            ),
            format!(r#"{{"type":"file-history-snapshot","messageId":"u2","snapshot":{{}}}}"#),
            format!(
                r#"{{"type":"user","uuid":"u2","parentUuid":"a2","sessionId":"{s}","message":{{"role":"user","content":"now add tests"}}}}"#
            ),
            format!(
                r#"{{"type":"assistant","uuid":"a3","parentUuid":"u2","sessionId":"{s}","message":{{"role":"assistant","content":[{{"type":"text","text":"Sure"}}]}}}}"#
            ),
        ]
    }

    fn codex_fixture() -> Vec<String> {
        let s = OLD;
        vec![
            format!(r#"{{"type":"session_meta","payload":{{"session_id":"{s}","id":"{s}","cwd":"/w"}}}}"#),
            r#"{"type":"event_msg","payload":{"type":"task_started"}}"#.to_string(),
            r#"{"type":"response_item","payload":{"type":"message","role":"developer","content":[{"type":"input_text","text":"You are Codex"}]}}"#.to_string(),
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>x</environment_context>"}]}}"#.to_string(),
            r#"{"type":"turn_context","payload":{"cwd":"/w"}}"#.to_string(),
            format!(r#"{{"type":"event_msg","payload":{{"type":"thread_settings_applied","thread_id":"{s}"}}}}"#),
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"upgrade"}]}}"#.to_string(),
            r#"{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Which one?"}]}}"#.to_string(),
            format!(r#"{{"type":"event_msg","payload":{{"type":"task_complete","thread_id":"{s}"}}}}"#),
            r#"{"type":"event_msg","payload":{"type":"thread_settings_applied"}}"#.to_string(),
            r#"{"type":"event_msg","payload":{"type":"task_started"}}"#.to_string(),
            r#"{"type":"turn_context","payload":{"cwd":"/w"}}"#.to_string(),
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"codex cli"}]}}"#.to_string(),
            format!(r#"{{"type":"response_item","payload":{{"type":"function_call","name":"shell","arguments":"{{}}","thread_id":"{s}"}}}}"#),
        ]
    }

    #[test]
    fn claude_cut_by_id_drops_the_message_its_snapshot_and_everything_after() {
        let content = join(&claude_fixture());
        let id = format!("{}:0", offset_of(&content, 6));
        let cut = find_cut(Format::Claude, &content, &id, "now add tests").unwrap();
        // Cut at the snapshot taken for u2, not at u2 itself
        assert_eq!(cut, offset_of(&content, 5));
        // The messages kept are the ones the transcript showed before, ids and all
        let kept = crate::agent_transcript::parse(Format::Claude, &content[..cut], 0, false);
        let all = crate::agent_transcript::parse(Format::Claude, &content, 0, false);
        assert_eq!(kept.len(), 3);
        assert_eq!(kept[..], all[..3]);
    }

    #[test]
    fn claude_tool_results_are_never_taken_for_the_persons_message() {
        let content = join(&claude_fixture());
        // The tool result line carries the same words, but it isn't the person's
        let tool_result = format!("{}:0", offset_of(&content, 3));
        let cut = find_cut(Format::Claude, &content, &tool_result, "fix the build").unwrap();
        // Falls back to the text: the real prompt (and its snapshot) at the top
        assert_eq!(cut, 0);
        assert!(!has_conversation(Format::Claude, &content, cut));
        // A tool result alone is not found
        let only_result = join(&claude_fixture()[2..5]);
        let id = format!("{}:0", offset_of(&only_result, 1));
        assert_eq!(
            find_cut(Format::Claude, &only_result, &id, "fix the build"),
            Err(NOT_FOUND.to_string())
        );
    }

    #[test]
    fn a_missing_message_changes_nothing() {
        let content = join(&claude_fixture());
        assert_eq!(
            find_cut(Format::Claude, &content, "999999:0", "never said this"),
            Err(NOT_FOUND.to_string())
        );
        // An id that points at an agent line, with no text to fall back on
        let agent = format!("{}:0", offset_of(&content, 4));
        assert_eq!(
            find_cut(Format::Claude, &content, &agent, ""),
            Err(NOT_FOUND.to_string())
        );
        let codex = join(&codex_fixture());
        assert_eq!(
            find_cut(Format::Codex, &codex, "1:0", "not there"),
            Err(NOT_FOUND.to_string())
        );
        // The harness's own context is not a message the person can recall
        let context = format!("{}:0", offset_of(&codex, 3));
        assert_eq!(
            find_cut(Format::Codex, &codex, &context, ""),
            Err(NOT_FOUND.to_string())
        );
        assert_eq!(
            find_cut(Format::Antigravity, &content, "0:0", "x"),
            Err(UNSUPPORTED.to_string())
        );
    }

    #[test]
    fn a_stale_id_is_found_again_by_its_text() {
        let content = join(&claude_fixture());
        let wrong = format!("{}:0", offset_of(&content, 1));
        // The id points at another message: the text wins
        let cut = find_cut(Format::Claude, &content, &wrong, "now  add\ntests").unwrap();
        assert_eq!(cut, offset_of(&content, 5));
    }

    #[test]
    fn codex_cut_steps_back_over_the_turn_opening() {
        let content = join(&codex_fixture());
        let id = format!("{}:0", offset_of(&content, 12));
        let cut = find_cut(Format::Codex, &content, &id, "codex cli").unwrap();
        // thread_settings_applied, task_started and turn_context belong to the recalled turn
        assert_eq!(cut, offset_of(&content, 9));
        let first = format!("{}:0", offset_of(&content, 6));
        let cut = find_cut(Format::Codex, &content, &first, "upgrade").unwrap();
        assert_eq!(cut, offset_of(&content, 4));
    }

    #[test]
    fn the_copy_has_the_new_id_everywhere_and_the_original_is_untouched() {
        for (format, fixture, message_line, text) in [
            (Format::Claude, claude_fixture(), 6usize, "now add tests"),
            (Format::Codex, codex_fixture(), 12usize, "codex cli"),
        ] {
            let dir = scratch();
            let content = join(&fixture);
            let path = match format {
                Format::Claude => dir.join(format!("{OLD}.jsonl")),
                _ => dir.join(format!("rollout-2026-12-21T16-34-17-{OLD}.jsonl")),
            };
            std::fs::write(&path, &content).unwrap();
            let id = format!("{}:0", offset_of(&content, message_line));

            let rewound = rewind_file(format, &path, &id, text).unwrap();
            let new_path = rewound.path.clone().unwrap();
            assert_ne!(rewound.session_id, OLD);
            assert_eq!(new_path.parent(), path.parent());
            assert!(new_path
                .file_name()
                .unwrap()
                .to_str()
                .unwrap()
                .ends_with(&format!("{}.jsonl", rewound.session_id)));
            assert_eq!(std::fs::read(&path).unwrap(), content, "original untouched");

            let copy = std::fs::read(&new_path).unwrap();
            let copy_text = String::from_utf8(copy.clone()).unwrap();
            assert!(!copy_text.contains(OLD), "no old id left: {copy_text}");
            assert!(!copy_text.contains(text));
            let cut = find_cut(format, &content, &id, text).unwrap();
            assert_eq!(copy.len(), cut, "same offsets, so the same message ids");
            assert_eq!(
                session_id_of(format, &new_path, &copy).as_deref(),
                Some(rewound.session_id.as_str())
            );
            for line in copy_text.lines() {
                let value: Value = serde_json::from_str(line).unwrap();
                if let Some(session) = value.get("sessionId") {
                    assert_eq!(session, &Value::String(rewound.session_id.clone()));
                }
                if let Some(meta) = value
                    .get("payload")
                    .filter(|_| value.get("type").and_then(Value::as_str) == Some("session_meta"))
                {
                    assert_eq!(meta["id"], Value::String(rewound.session_id.clone()));
                    assert_eq!(
                        meta["session_id"],
                        Value::String(rewound.session_id.clone())
                    );
                }
            }
            // The kept messages read back exactly as before
            assert_eq!(
                crate::agent_transcript::parse(format, &copy, 0, false),
                crate::agent_transcript::parse(format, &content[..cut], 0, false)
            );
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    #[test]
    fn nothing_is_written_when_the_message_is_missing() {
        let dir = scratch();
        let path = dir.join(format!("{OLD}.jsonl"));
        let content = join(&claude_fixture());
        std::fs::write(&path, &content).unwrap();
        assert!(rewind_file(Format::Claude, &path, "5:0", "nope").is_err());
        let files: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().collect();
        assert_eq!(files.len(), 1);
        assert_eq!(std::fs::read(&path).unwrap(), content);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn recalling_the_first_claude_message_starts_a_new_session() {
        let dir = scratch();
        let path = dir.join(format!("{OLD}.jsonl"));
        let content = join(&claude_fixture());
        std::fs::write(&path, &content).unwrap();
        let id = format!("{}:0", offset_of(&content, 1));
        let rewound = rewind_file(Format::Claude, &path, &id, "fix the build").unwrap();
        assert_eq!(rewound.path, None);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_line_still_being_written_is_not_read() {
        let mut content = join(&claude_fixture()[..2]);
        content.extend_from_slice(
            br#"{"type":"user","uuid":"u9","message":{"role":"user","content":"half"#,
        );
        assert_eq!(
            find_cut(Format::Claude, &content, "0:0", "half"),
            Err(NOT_FOUND.to_string())
        );
    }

    #[test]
    fn resume_argv_swaps_only_the_session() {
        let argv: Vec<String> = ["claude", "--resume", OLD, "--settings", "/x/t.json"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(
            resume_argv_for(AgentKind::Claude, &argv, "new", true).unwrap(),
            ["claude", "--resume", "new", "--settings", "/x/t.json"]
        );
        assert_eq!(
            resume_argv_for(AgentKind::Claude, &argv, "new", false).unwrap(),
            ["claude", "--session-id", "new", "--settings", "/x/t.json"]
        );
        let codex: Vec<String> = ["codex", "resume", OLD, "--yolo"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(
            resume_argv_for(AgentKind::Codex, &codex, "new", true).unwrap(),
            ["codex", "resume", "new", "--yolo"]
        );
        assert!(resume_argv_for(AgentKind::Antigravity, &codex, "new", true).is_err());
    }

    #[test]
    fn find_agy_rewind_target_handles_step_collapse_and_prior_cutoffs() {
        let lines_vec = vec![
            r#"{"step_index":0,"source":"USER","type":"USER_INPUT","content":"<USER_REQUEST>\nALPHA\n</USER_REQUEST>"}"#.to_string(),
            r#"{"step_index":1,"source":"MODEL","type":"PLANNER_RESPONSE","response":"A1"}"#.to_string(),
            r#"{"step_index":2,"source":"USER","type":"USER_INPUT","content":"<USER_REQUEST>\nBETA_OLD\n</USER_REQUEST>"}"#.to_string(),
            r#"{"step_index":3,"source":"MODEL","type":"PLANNER_RESPONSE","response":"B_OLD"}"#.to_string(),
            // Manual /rewind back to step 2 followed by new turn BETA_NEW:
            r#"{"step_index":2,"source":"USER","type":"USER_INPUT","content":"<USER_REQUEST>\nBETA_NEW\n</USER_REQUEST>"}"#.to_string(),
            r#"{"step_index":3,"source":"MODEL","type":"PLANNER_RESPONSE","response":"B_NEW"}"#.to_string(),
            r#"{"step_index":4,"source":"USER","type":"USER_INPUT","content":"<USER_REQUEST>\nGAMMA\n</USER_REQUEST>"}"#.to_string(),
        ];
        let content = join(&lines_vec);
        let beta_new_offset = offset_of(&content, 4);
        let gamma_offset = offset_of(&content, 6);

        // Active turns after step collapse are: [ALPHA, BETA_NEW, GAMMA] (total=3).
        let target_gamma =
            find_agy_rewind_target(&content, &[], &format!("{gamma_offset}:0"), "GAMMA").unwrap();
        assert_eq!(target_gamma.total_user_turns, 3);
        assert_eq!(target_gamma.steps_up, 1);
        assert_eq!(target_gamma.cut_offset, gamma_offset as u64);
        assert_eq!(target_gamma.cut_step_index, Some(4));

        let target_beta =
            find_agy_rewind_target(&content, &[], &format!("{beta_new_offset}:0"), "BETA_NEW")
                .unwrap();
        assert_eq!(target_beta.steps_up, 2);

        // BETA_OLD was abandoned by step collapse and must not be matched.
        assert_eq!(
            find_agy_rewind_target(&content, &[], "0:0", "BETA_OLD"),
            Err(NOT_FOUND.to_string())
        );

        // With an active cutoff hiding GAMMA, only [ALPHA, BETA_NEW] remain -> BETA_NEW is steps_up=1.
        let cutoffs = [crate::agent_transcript::AgyRewindCutoff {
            cut_offset: gamma_offset as u64,
            cut_step_index: Some(4),
            file_len_at_rewind: content.len() as u64,
        }];
        let target_after =
            find_agy_rewind_target(&content, &cutoffs, &format!("{beta_new_offset}:0"), "BETA_NEW")
                .unwrap();
        assert_eq!(target_after.total_user_turns, 2);
        assert_eq!(target_after.steps_up, 1);
    }

    #[test]
    fn agy_picker_screen_parser_matches_exact_and_truncated_lines() {
        let screen = "\
Rewind Conversation (chat only)
Workspace and artifact files are left untouched.

  Reply with ONLY: ALPHA
(just now)

> Create a file hello.txt with content hi and reply ONLY: BETA
(just now) · 1 file changed +1 -0

  (current)

Keyboard: ↑/↓ Navigate  enter Select  esc Cancel";

        assert!(agy_picker_is_open(screen));
        let selected = extract_agy_selected_picker_line(screen).unwrap();
        assert_eq!(
            selected,
            "Create a file hello.txt with content hi and reply ONLY: BETA"
        );
        assert!(agy_picker_matches_target(
            &selected,
            "Create a file hello.txt with content hi and reply ONLY: BETA"
        ));
        assert!(agy_picker_matches_target(
            "Create a file hello.txt with…",
            "Create a file hello.txt with content hi and reply ONLY: BETA"
        ));
        assert!(!agy_picker_matches_target("(current)", "ALPHA"));
        assert!(!agy_picker_matches_target(&selected, "Reply with ONLY: ALPHA"));
    }

    #[test]
    fn agy_conversation_id_parses_from_brain_transcript_path() {
        let path = PathBuf::from(format!(
            "/home/u/.gemini/antigravity-cli/brain/{OLD}/.system_generated/logs/transcript.jsonl"
        ));
        assert_eq!(agy_conversation_id_from_path(&path).as_deref(), Some(OLD));
    }

    #[test]
    fn revert_claude_files_restores_backups_and_removes_created_files() {
        let dir = scratch();
        let claude_home = dir.join(".claude");
        let workdir = dir.join("work");
        let backup_dir = claude_home.join("file-history").join(OLD);
        std::fs::create_dir_all(&backup_dir).unwrap();
        std::fs::create_dir_all(&workdir).unwrap();

        let existing = workdir.join("notes.txt");
        let created = workdir.join("new.txt");
        std::fs::write(&existing, "after-edit-v2").unwrap();
        std::fs::write(&created, "brand-new-file").unwrap();
        std::fs::write(backup_dir.join("abc123@v1"), "original-v1").unwrap();
        std::fs::write(backup_dir.join("abc123@v2"), "intermediate-v2").unwrap();

        let lines_vec = vec![
            format!(r#"{{"type":"user","uuid":"u1","sessionId":"{OLD}","message":{{"role":"user","content":"turn 1"}}}}"#),
            format!(
                r#"{{"type":"file-history-snapshot","messageId":"u2","snapshot":{{"trackedFileBackups":{{"notes.txt":{{"backupFileName":"abc123@v1","version":1,"realParentDir":"{}"}},"new.txt":{{"backupFileName":null,"version":1,"realParentDir":"{}"}}}}}}}}"#,
                workdir.display(),
                workdir.display()
            ),
            format!(r#"{{"type":"user","uuid":"u2","sessionId":"{OLD}","message":{{"role":"user","content":"edit notes"}}}}"#),
            format!(
                r#"{{"type":"file-history-snapshot","messageId":"u3","snapshot":{{"trackedFileBackups":{{"notes.txt":{{"backupFileName":"abc123@v2","version":2,"realParentDir":"{}"}}}}}}}}"#,
                workdir.display()
            ),
        ];
        let content = join(&lines_vec);
        let cut = find_cut(Format::Claude, &content, &format!("{}:0", offset_of(&content, 2)), "edit notes").unwrap();
        let reverted = revert_claude_files_since_cut(
            &content,
            cut,
            OLD,
            &claude_home,
            Some(&workdir),
        )
        .unwrap();
        assert_eq!(reverted, 2);
        assert_eq!(std::fs::read_to_string(&existing).unwrap(), "original-v1");
        assert!(!created.exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn find_cut_by_turn_index_disambiguates_duplicate_prompt_texts_in_claude() {
        let s = OLD;
        let lines_vec = vec![
            format!(r#"{{"type":"file-history-snapshot","messageId":"u0","snapshot":{{}}}}"#),
            format!(
                r#"{{"type":"user","uuid":"u0","parentUuid":null,"sessionId":"{s}","message":{{"role":"user","content":"continue"}}}}"#
            ),
            format!(
                r#"{{"type":"assistant","uuid":"a0","parentUuid":"u0","sessionId":"{s}","message":{{"role":"assistant","content":[{{"type":"text","text":"Step 1"}}]}}}}"#
            ),
            format!(r#"{{"type":"file-history-snapshot","messageId":"u1","snapshot":{{}}}}"#),
            format!(
                r#"{{"type":"user","uuid":"u1","parentUuid":"a0","sessionId":"{s}","message":{{"role":"user","content":"fix tests"}}}}"#
            ),
            format!(
                r#"{{"type":"assistant","uuid":"a1","parentUuid":"u1","sessionId":"{s}","message":{{"role":"assistant","content":[{{"type":"text","text":"Step 2"}}]}}}}"#
            ),
            format!(r#"{{"type":"file-history-snapshot","messageId":"u2","snapshot":{{}}}}"#),
            format!(
                r#"{{"type":"user","uuid":"u2","parentUuid":"a1","sessionId":"{s}","message":{{"role":"user","content":"continue"}}}}"#
            ),
            format!(
                r#"{{"type":"assistant","uuid":"a2","parentUuid":"u2","sessionId":"{s}","message":{{"role":"assistant","content":[{{"type":"text","text":"Step 3"}}]}}}}"#
            ),
            format!(r#"{{"type":"file-history-snapshot","messageId":"u3","snapshot":{{}}}}"#),
            format!(
                r#"{{"type":"user","uuid":"u3","parentUuid":"a2","sessionId":"{s}","message":{{"role":"user","content":"continue"}}}}"#
            ),
            format!(
                r#"{{"type":"assistant","uuid":"a3","parentUuid":"u3","sessionId":"{s}","message":{{"role":"assistant","content":[{{"type":"text","text":"Step 4"}}]}}}}"#
            ),
        ];
        let content = join(&lines_vec);

        // Turn 0 ("continue") -> cuts at line 0 (its snapshot).
        assert_eq!(
            find_cut_by_turn_index(Format::Claude, &content, 0, "continue").unwrap(),
            offset_of(&content, 0)
        );
        // Turn 2 ("continue") -> cuts at line 6 (u2's snapshot), NOT turn 3 or turn 0!
        assert_eq!(
            find_cut_by_turn_index(Format::Claude, &content, 2, "continue").unwrap(),
            offset_of(&content, 6)
        );
        // Turn 3 ("continue") -> cuts at line 9 (u3's snapshot).
        assert_eq!(
            find_cut_by_turn_index(Format::Claude, &content, 3, "continue").unwrap(),
            offset_of(&content, 9)
        );
        // Fallback when turn index drifted: asking for turn 5 with text "fix tests" finds turn 1.
        assert_eq!(
            find_cut_by_turn_index(Format::Claude, &content, 5, "fix tests").unwrap(),
            offset_of(&content, 3)
        );
        // Fallback prefers closest matching turn when duplicates exist (asking for turn 1 with
        // text "continue" is equidistant from 0 and 2 -> breaks tie toward later turn 2).
        assert_eq!(
            find_cut_by_turn_index(Format::Claude, &content, 1, "continue").unwrap(),
            offset_of(&content, 6)
        );
    }

    #[test]
    fn find_cut_by_turn_index_and_rewind_file_work_for_codex_duplicates() {
        let s = OLD;
        let lines_vec = vec![
            format!(r#"{{"type":"session_meta","payload":{{"session_id":"{s}","id":"{s}","cwd":"/w"}}}}"#),
            r#"{"type":"turn_context","payload":{"cwd":"/w"}}"#.to_string(),
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"continue"}]}}"#.to_string(),
            r#"{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Done 1"}]}}"#.to_string(),
            r#"{"type":"event_msg","payload":{"type":"task_started"}}"#.to_string(),
            r#"{"type":"turn_context","payload":{"cwd":"/w"}}"#.to_string(),
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"continue"}]}}"#.to_string(),
            r#"{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Done 2"}]}}"#.to_string(),
            r#"{"type":"event_msg","payload":{"type":"task_started"}}"#.to_string(),
            r#"{"type":"turn_context","payload":{"cwd":"/w"}}"#.to_string(),
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"continue"}]}}"#.to_string(),
        ];
        let content = join(&lines_vec);

        // Turn 1 ("continue") cuts before line 4 (task_started + turn_context of turn 1).
        let cut = find_cut_by_turn_index(Format::Codex, &content, 1, "continue").unwrap();
        assert_eq!(cut, offset_of(&content, 4));

        // Rewind file on disk and verify rewritten session id and exact cut length.
        let dir = scratch();
        let src = dir.join(format!("rollout-2026-12-28T10-00-00-{OLD}.jsonl"));
        std::fs::write(&src, &content).unwrap();

        let rewound = rewind_file_by_turn_index(Format::Codex, &src, 1, "continue").unwrap();
        let new_path = rewound.path.unwrap();
        assert_ne!(rewound.session_id, OLD);
        let copied = std::fs::read(&new_path).unwrap();
        assert_eq!(copied.len(), cut);
        assert!(String::from_utf8(copied).unwrap().contains("Done 1"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn find_session_file_by_id_locates_claude_and_codex_files() {
        let dir = scratch();
        let claude_home = dir.join(".claude");
        let codex_home = dir.join(".codex");

        // Claude direct encoded cwd match
        let direct_proj = claude_home.join("projects").join("-workspace-demo");
        std::fs::create_dir_all(&direct_proj).unwrap();
        let claude_direct = direct_proj.join(format!("{OLD}.jsonl"));
        std::fs::write(&claude_direct, "{}\n").unwrap();

        assert_eq!(
            find_session_file_by_id_in(
                Format::Claude,
                "/workspace/demo",
                OLD,
                Some(&claude_home),
                Some(&codex_home),
            ),
            Some(claude_direct.clone())
        );

        // Claude fallback scan across projects/* when cwd differs
        assert_eq!(
            find_session_file_by_id_in(
                Format::Claude,
                "/some/other/cwd",
                OLD,
                Some(&claude_home),
                Some(&codex_home),
            ),
            Some(claude_direct)
        );

        // Codex nested date directory scan
        let codex_day = codex_home.join("sessions/2026/12/28");
        std::fs::create_dir_all(&codex_day).unwrap();
        let codex_rollout = codex_day.join(format!("rollout-2026-12-28T12-00-00-{OLD}.jsonl"));
        std::fs::write(&codex_rollout, "{}\n").unwrap();

        assert_eq!(
            find_session_file_by_id_in(
                Format::Codex,
                "/workspace/demo",
                OLD,
                Some(&claude_home),
                Some(&codex_home),
            ),
            Some(codex_rollout)
        );

        // Rejects path traversal in provider_session_id
        assert_eq!(
            find_session_file_by_id_in(
                Format::Claude,
                "/workspace/demo",
                "../evil",
                Some(&claude_home),
                Some(&codex_home),
            ),
            None
        );

        let _ = std::fs::remove_dir_all(dir);
    }
}
