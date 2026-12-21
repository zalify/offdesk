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
pub const UNSUPPORTED: &str = "只有 Claude Code 和 Codex 的对话可以撤回";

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
    let old_id = session_id_of(format, path, &content)
        .ok_or_else(|| "认不出 Agent 的会话文件".to_string())?;
    let new_id = uuid::Uuid::new_v4().to_string();
    if format == Format::Claude && !has_conversation(format, &content, cut) {
        return Ok(Rewound {
            session_id: new_id,
            path: None,
        });
    }
    let bytes = rewrite(&content, cut, &old_id, &new_id);
    let new_path = new_session_path(format, path, &old_id, &new_id)
        .ok_or_else(|| "认不出 Agent 的会话文件".to_string())?;
    write_new(&new_path, &bytes).map_err(|e| format!("无法保存撤回后的会话：{e}"))?;
    Ok(Rewound {
        session_id: new_id,
        path: Some(new_path),
    })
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
}
