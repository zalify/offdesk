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
/// The most read after `after` (a long gap: the rest comes on the next call).
const AFTER_BYTES: u64 = 8 * 1024 * 1024;
/// The most messages returned.
pub const MAX_MESSAGES: usize = 200;
const MAX_TEXT_CHARS: usize = 8000;
const MAX_TOOL_CHARS: usize = 240;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Claude,
    Codex,
    Antigravity,
}

/// The session file of the agent running in the pane whose root process is `pane_pid`.
pub fn locate(pane_pid: u32, processes: &[Process]) -> Option<(Format, PathBuf)> {
    if let [pid] = find_named_descendants(processes, pane_pid, "claude").as_slice() {
        let session = claude_session_id(*pid)?;
        return claude_transcript(&session).map(|path| (Format::Claude, path));
    }
    if let Some(path) = crate::codex_title::rollout_path_for_pane_pid(pane_pid, processes) {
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

/// Resolve an Antigravity CLI transcript file from a process's open presence lock
/// (`.../antigravity-cli/presence/<uuid>.lock`) or, when no presence lock is open,
/// its open conversation SQLite handle (`.../antigravity-cli/conversations/<uuid>.db{,-wal,-shm}`),
/// mapping to `.../antigravity-cli/brain/<uuid>/.system_generated/logs/transcript.jsonl`.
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
        let transcript = root_dir
            .join("brain")
            .join(id)
            .join(".system_generated")
            .join("logs")
            .join("transcript.jsonl");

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

/// Messages plus live model / token / context-window usage summary from `path`.
pub fn read_with_usage(
    format: Format,
    path: &Path,
    after: Option<&str>,
    limit: usize,
) -> std::io::Result<(Vec<AgentMessage>, Option<SessionUsageSummary>)> {
    let limit = limit.clamp(1, MAX_MESSAGES);
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    let after = after.and_then(parse_id).filter(|(offset, _)| *offset < len);
    let (start, max) = match after {
        Some((offset, _)) => (offset, AFTER_BYTES),
        None => (len.saturating_sub(TAIL_BYTES), TAIL_BYTES),
    };
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    file.take(max).read_to_end(&mut bytes)?;
    let skip_first = after.is_none() && start > 0;
    let mut messages = parse(format, &bytes, start, skip_first);
    let usage = extract_usage(format, &bytes, skip_first);
    if let Some(after) = after {
        messages.retain(|message| parse_id(&message.id).is_some_and(|id| id > after));
        messages.truncate(limit);
    } else if messages.len() > limit {
        messages.drain(..messages.len() - limit);
    }
    Ok((messages, usage))
}

/// Extract live model, context window occupancy, cumulative tokens, and rate-limit
/// percentages from a Claude Code or Codex JSONL transcript slice.
pub fn extract_usage(format: Format, bytes: &[u8], skip_first: bool) -> Option<SessionUsageSummary> {
    let mut summary = SessionUsageSummary::default();
    let mut saw_any = false;
    let mut offset = 0usize;
    let mut first = true;

    while offset < bytes.len() {
        let Some(end) = bytes[offset..]
            .iter()
            .position(|b| *b == b'\n')
            .map(|i| offset + i)
        else {
            break;
        };
        let line = &bytes[offset..end];
        offset = end + 1;
        if std::mem::take(&mut first) && skip_first {
            continue;
        }
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            continue;
        };

        match format {
            Format::Claude => {
                if value.get("type").and_then(Value::as_str) != Some("assistant") {
                    continue;
                }
                let Some(msg) = value.get("message") else {
                    continue;
                };
                if let Some(m) = msg.get("model").and_then(Value::as_str) {
                    if !m.trim().is_empty() {
                        summary.model = Some(m.trim().to_string());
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
                        let window: u64 = summary
                            .model
                            .as_deref()
                            .map(|m| if m.to_lowercase().contains("1m") { 1_000_000 } else { 200_000 })
                            .unwrap_or(200_000);
                        summary.context_tokens = Some(ctx);
                        summary.context_window = Some(window);
                        summary.context_percent =
                            Some(((ctx as f64) / (window as f64) * 100.0).min(100.0));
                        summary.total_input_tokens =
                            Some(summary.total_input_tokens.unwrap_or(0) + input + cache_create);
                        summary.cache_read_tokens =
                            Some(summary.cache_read_tokens.unwrap_or(0) + cache_read);
                        summary.total_output_tokens =
                            Some(summary.total_output_tokens.unwrap_or(0) + output);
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
                            let total = last
                                .get("total_tokens")
                                .and_then(Value::as_u64)
                                .unwrap_or_else(|| {
                                    last.get("input_tokens").and_then(Value::as_u64).unwrap_or(0)
                                        + last
                                            .get("cached_input_tokens")
                                            .and_then(Value::as_u64)
                                            .unwrap_or(0)
                                });
                            if total > 0 {
                                summary.context_tokens = Some(total);
                                if let Some(w) = summary.context_window {
                                    if w > 0 {
                                        summary.context_percent =
                                            Some(((total as f64) / (w as f64) * 100.0).min(100.0));
                                    }
                                }
                                saw_any = true;
                            }
                        }
                        if let Some(totals) = info.get("total_token_usage") {
                            if let Some(inp) = totals.get("input_tokens").and_then(Value::as_u64) {
                                summary.total_input_tokens = Some(inp);
                                saw_any = true;
                            }
                            if let Some(out) = totals.get("output_tokens").and_then(Value::as_u64) {
                                summary.total_output_tokens = Some(out);
                                saw_any = true;
                            }
                            if let Some(cached) =
                                totals.get("cached_input_tokens").and_then(Value::as_u64)
                            {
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
}
