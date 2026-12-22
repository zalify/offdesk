//! Headless read-only local AI task enrichment (`HubToMachine::DraftTask`).
//!
//! Runs a local coding CLI (`claude -p` or `codex exec`) in strictly read-only
//! mode to analyze uploaded screenshots + rough user notes + Space/Bot context
//! and produce a structured `TaskDraftOutput` (title, description, tags,
//! optional due_date, suggested bot, and related files).
//!
//! Nothing here touches any interactive terminal or modifies files on disk.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use offdesk_protocol::{RunAgent, TaskDraftContextMode, TaskDraftOutput, TaskDraftPayload};
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub const DRAFT_TIMEOUT: Duration = Duration::from_secs(60);
// stream-json output (screenshots sent inline) carries every message, not only the result
const MAX_STDOUT_BYTES: usize = 1024 * 1024;
/// The model a draft uses when the PM bot doesn't name one: the one Cloud drafts with.
/// The user's own default (often Opus at high effort) takes twice as long for a title.
const DEFAULT_CLAUDE_MODEL: &str = "haiku";
/// Screenshots up to this size go to the model inside the prompt (the API takes 5 MB of
/// base64 per image); a larger or unusual one is read with the Read tool instead.
const MAX_INLINE_IMAGE_BYTES: u64 = 3_750_000;
const MAX_INLINE_IMAGES: usize = 8;
const MAX_STDERR_TAIL: usize = 1_500;

const OUTPUT_JSON_SCHEMA: &str = r#"{
  "type": "object",
  "additionalProperties": false,
  "required": ["title", "description", "tags"],
  "properties": {
    "title": {
      "type": "string",
      "description": "Concise, actionable task title (under 60 chars, no trailing period)."
    },
    "description": {
      "type": "string",
      "description": "Clear structured Markdown description with observed issue/goal, context, and concrete acceptance criteria checklist."
    },
    "tags": {
      "type": "array",
      "items": { "type": "string" },
      "description": "1 to 3 short lowercase topic tags without leading #. Never put recurrence labels like 每日重复/daily into tags; use the recurrence field instead."
    },
    "start_date": {
      "type": ["string", "null"],
      "description": "Optional start date YYYY-MM-DD only if a start date or date range is mentioned, else null."
    },
    "due_date": {
      "type": ["string", "null"],
      "description": "Optional ISO date YYYY-MM-DD when a deadline, relative date (today/tomorrow/next Monday), or recurring schedule is mentioned (for recurring tasks, set to the first upcoming occurrence date), else null."
    },
    "recurrence": {
      "type": ["string", "null"],
      "description": "Optional iCal RRULE string ONLY when the user expresses a recurring/repeating schedule: 'FREQ=DAILY' (every day / 每天 / 每日), 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' (weekdays / 每个工作日), 'FREQ=WEEKLY' (every week / 每周), 'FREQ=MONTHLY' (every month / 每月), 'FREQ=YEARLY' (every year / 每年). Set null for one-off tasks."
    },
    "suggested_bot_id": {
      "type": ["string", "null"],
      "description": "ID of the best-matching Bot from available_bots if clearly applicable, else null."
    },
    "suggested_bot_reason": {
      "type": ["string", "null"],
      "description": "One short sentence explaining why the suggested bot fits, else null."
    },
    "related_files": {
      "type": "array",
      "items": { "type": "string" },
      "description": "Up to 5 relevant workspace-relative file paths when confirmed in codebase mode."
    }
  }
}"#;

pub struct DraftRunOutcome {
    pub ok: bool,
    pub result: Option<TaskDraftOutput>,
    pub error: Option<String>,
    pub engine: Option<RunAgent>,
    pub duration_ms: u64,
}

fn resolve_engine_binary(preferred: Option<RunAgent>) -> Option<(RunAgent, String)> {
    let candidates: Vec<RunAgent> = match preferred {
        Some(RunAgent::Codex) => vec![RunAgent::Codex, RunAgent::Claude],
        _ => vec![RunAgent::Claude, RunAgent::Codex],
    };
    for agent in candidates {
        let name = match agent {
            RunAgent::Claude => "claude",
            RunAgent::Codex => "codex",
            _ => continue,
        };
        if let Some(bin) = crate::headless_agent::find_binary(name) {
            return Some((agent, bin));
        }
    }
    None
}

/// `images_attached`: the screenshots travel with the prompt (codex `-i`, or Claude
/// stream-json image blocks), so the model needn't read them from disk.
pub fn build_prompt(payload: &TaskDraftPayload, images_attached: bool) -> String {
    let is_zh = payload
        .locale
        .as_deref()
        .map(|l| l.to_lowercase().starts_with("zh"))
        .unwrap_or(true);

    let today_str = chrono::Local::now().format("%Y-%m-%d (%A)").to_string();
    let mut out = String::new();
    if is_zh {
        out.push_str(&format!(
            "你是用户的任务整理 PM 助手。当前本地日期为 {today_str}。请结合用户的简短输入、附带截图与空间上下文，输出结构化的 JSON 任务草稿。\n\
             要求：\n\
             1. 标题简明可执行（尽量 35 字以内，不要句号），准确抓住核心诉求或问题。\n\
             2. 描述使用简洁 Markdown：包含「背景/现象」和「验收标准（- [ ] 列表）」，不要废话。\n\
             3. tags 给出 1-3 个简短主题标签（不含 #）；不要把「每日重复 / 每周重复」之类写进 tags。\n\
             4. 若用户表达了周期性/重复性需求（如「每天/每日」「每个工作日」「每周」「每月」「每年」），必须设置 `recurrence` 为标准 iCal RRULE（`FREQ=DAILY`、`FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`、`FREQ=WEEKLY`、`FREQ=MONTHLY`、`FREQ=YEARLY`），同时把 `due_date` 设为首次执行日期（YYYY-MM-DD，例如今天或明天）。\n\
             5. 若用户提到具体或相对日期（如今天、明天、本周五、下周一），结合当前日期换算为 `due_date`（YYYY-MM-DD）；未提及任何日期或周期时 `due_date` 与 `recurrence` 返回 null。\n"
        ));
    } else {
        out.push_str(&format!(
            "You are the user's PM task-triage assistant. Today's local date is {today_str}. Turn the user's rough note, screenshots, and workspace context into a crisp structured JSON task draft.\n\
             Rules:\n\
             1. Concise, actionable title (<60 chars, no trailing period).\n\
             2. Clean Markdown description with Context/Issue and an Acceptance Criteria checklist (- [ ]).\n\
             3. Provide 1-3 short topic tags (without #); never put recurrence words like 'daily' into tags.\n\
             4. If the user asks for a recurring/repeating task (daily, every morning, weekdays, weekly, monthly, yearly), set `recurrence` to a canonical iCal RRULE (`FREQ=DAILY`, `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`, `FREQ=WEEKLY`, `FREQ=MONTHLY`, `FREQ=YEARLY`) AND set `due_date` to the first upcoming occurrence (YYYY-MM-DD).\n\
             5. Resolve relative dates (today, tomorrow, Friday, next Monday) against today's date into `due_date` (YYYY-MM-DD); otherwise return null for `due_date` and `recurrence`.\n"
        ));
    }

    if let Some(soul) = payload
        .bot_soul
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        out.push_str("\n## PM Agent Persona / Guidelines\n");
        let capped: String = soul.chars().take(1_200).collect();
        out.push_str(&capped);
        out.push('\n');
    }

    if let Some(space) = payload
        .space_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        out.push_str(&format!("\n## Space\n{space}\n"));
    }

    if !payload.recent_task_titles.is_empty() {
        out.push_str("\n## Recent open tasks in this space (for style & duplicate awareness)\n");
        for title in payload.recent_task_titles.iter().take(15) {
            let t = title.trim();
            if !t.is_empty() {
                out.push_str(&format!("- {t}\n"));
            }
        }
    }

    if !payload.available_bots.is_empty() {
        out.push_str("\n## Available Bots\n");
        for bot in payload.available_bots.iter().take(12) {
            match bot.role.as_deref().map(str::trim).filter(|r| !r.is_empty()) {
                Some(role) => out.push_str(&format!(
                    "- id={} | name={} | role={role}\n",
                    bot.id, bot.name
                )),
                None => out.push_str(&format!("- id={} | name={}\n", bot.id, bot.name)),
            }
        }
    }

    if !payload.image_paths.is_empty() {
        out.push_str("\n## Attached Screenshots\n");
        if images_attached {
            out.push_str("The screenshots are attached to this prompt directly. Inspect every image carefully.\n");
        } else {
            out.push_str("Call the Read tool IN PARALLEL for ALL attached screenshot files in a SINGLE turn before drafting the task:\n");
            for p in &payload.image_paths {
                out.push_str(&format!("- {p}\n"));
            }
        }
    }

    out.push_str("\n## Mode\nLIGHTWEIGHT & FAST: Do NOT crawl or grep the codebase. Only inspect the attached screenshot(s) (if any) and immediately return the JSON output.\n");

    out.push_str("\n## User Input\n");
    let raw = payload.prompt.trim();
    if raw.is_empty() {
        out.push_str(
            "(No text provided — infer the task directly from the attached screenshot(s).)\n",
        );
    } else {
        out.push_str(raw);
        out.push('\n');
    }

    out.push_str("\nReturn ONLY the JSON object matching the required schema.\n");
    out
}

/// How a draft's `claude -p` is started.
#[derive(Debug, Clone, Copy, Default)]
pub struct ClaudeLaunch {
    /// The screenshots go inside the prompt (stream-json input): one model turn, no
    /// Read tool round trip.
    pub inline_images: bool,
    /// The CLI has `--safe-mode`: the user's CLAUDE.md, skills, plugins and hooks stay
    /// out of the draft's context.
    pub safe_mode: bool,
}

pub fn build_claude_args(
    payload: &TaskDraftPayload,
    settings_file: &Path,
    launch: ClaudeLaunch,
) -> Vec<String> {
    let img_count = payload.image_paths.len();
    let has_images = img_count > 0;
    let read_images = has_images && !launch.inline_images;
    let max_turns = if read_images {
        std::cmp::max(6, img_count + 4).to_string()
    } else {
        "2".to_string()
    };

    let mut args = vec![
        "-p".to_string(),
        "--output-format".to_string(),
        if launch.inline_images {
            "stream-json"
        } else {
            "json"
        }
        .to_string(),
        "--no-session-persistence".to_string(),
        "--permission-mode".to_string(),
        "dontAsk".to_string(),
        "--max-turns".to_string(),
        max_turns,
        "--json-schema".to_string(),
        OUTPUT_JSON_SCHEMA.to_string(),
        "--settings".to_string(),
        settings_file.to_string_lossy().into_owned(),
        // The user's MCP servers (hundreds of tool schemas, 250k+ tokens with claude.ai
        // connectors) made every draft slow and costly; a draft uses none of them.
        "--strict-mcp-config".to_string(),
    ];
    if launch.inline_images {
        args.extend([
            "--input-format".to_string(),
            "stream-json".to_string(),
            "--verbose".to_string(),
        ]);
    }
    if launch.safe_mode {
        args.push("--safe-mode".to_string());
    }

    let model = payload
        .preferred_model
        .as_deref()
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .unwrap_or(DEFAULT_CLAUDE_MODEL);
    args.push("--model".to_string());
    args.push(model.to_string());

    if read_images {
        args.extend([
            "--tools".to_string(),
            "Read".to_string(),
            "--allowedTools".to_string(),
            "Read".to_string(),
        ]);
    } else {
        args.extend(["--tools".to_string(), String::new()]);
    }

    args
}

/// The media type of a screenshot the API takes inline, from its first bytes.
fn sniff_image_media_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF8") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// The screenshots as stream-json image blocks, or None when one of them can't go inline
/// (missing, too large, or not PNG/JPEG/GIF/WebP): then all are read with the Read tool.
fn inline_image_blocks(paths: &[String]) -> Option<Vec<Value>> {
    use base64::Engine as _;
    if paths.is_empty() || paths.len() > MAX_INLINE_IMAGES {
        return None;
    }
    paths
        .iter()
        .map(|path| {
            let meta = std::fs::metadata(path).ok()?;
            if !meta.is_file() || meta.len() > MAX_INLINE_IMAGE_BYTES {
                return None;
            }
            let bytes = std::fs::read(path).ok()?;
            let media_type = sniff_image_media_type(&bytes)?;
            Some(serde_json::json!({
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": media_type,
                    "data": base64::engine::general_purpose::STANDARD.encode(&bytes),
                }
            }))
        })
        .collect()
}

/// The one stream-json line `claude -p --input-format stream-json` reads: the
/// screenshots, then the prompt.
pub fn stream_json_user_message(images: Vec<Value>, prompt: &str) -> String {
    let mut content = images;
    content.push(serde_json::json!({ "type": "text", "text": prompt }));
    let message = serde_json::json!({
        "type": "user",
        "message": { "role": "user", "content": content },
    });
    format!("{message}\n")
}

/// The draft in `claude -p --output-format stream-json` output: its last `result` line.
pub fn parse_claude_stream_result(stdout: &str) -> Result<TaskDraftOutput, String> {
    let result_line = stdout.lines().rev().find(|line| {
        serde_json::from_str::<Value>(line)
            .ok()
            .is_some_and(|v| v.get("type").and_then(Value::as_str) == Some("result"))
    });
    match result_line {
        Some(line) => parse_claude_json_envelope(line),
        None => parse_claude_json_envelope(stdout),
    }
}

/// Whether this Claude CLI has `--safe-mode` (newer ones only; an older one would refuse
/// to start with it). Asked once per process.
async fn claude_supports_safe_mode(binary: &str) -> bool {
    static SUPPORTED: tokio::sync::OnceCell<bool> = tokio::sync::OnceCell::const_new();
    *SUPPORTED
        .get_or_init(|| async {
            let help = tokio::time::timeout(
                Duration::from_secs(10),
                crate::agent_launch::agent_command(binary)
                    .arg("--help")
                    .stdin(Stdio::null())
                    .kill_on_drop(true)
                    .output(),
            )
            .await;
            match help {
                Ok(Ok(out)) => String::from_utf8_lossy(&out.stdout).contains("--safe-mode"),
                _ => false,
            }
        })
        .await
}

fn parse_draft_json_str(raw: &str) -> Option<TaskDraftOutput> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(parsed) = serde_json::from_str::<TaskDraftOutput>(trimmed) {
        if !parsed.title.trim().is_empty() {
            return Some(parsed);
        }
    }
    // Strip markdown ```json ... ``` fences if present
    let stripped = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```"))
        .map(str::trim)
        .and_then(|s| s.strip_suffix("```"))
        .map(str::trim)
        .unwrap_or(trimmed);
    if let Ok(parsed) = serde_json::from_str::<TaskDraftOutput>(stripped) {
        if !parsed.title.trim().is_empty() {
            return Some(parsed);
        }
    }
    // Extract first {...} object fallback
    if let (Some(start), Some(end)) = (stripped.find('{'), stripped.rfind('}')) {
        if end > start {
            if let Ok(parsed) = serde_json::from_str::<TaskDraftOutput>(&stripped[start..=end]) {
                if !parsed.title.trim().is_empty() {
                    return Some(parsed);
                }
            }
        }
    }
    None
}

pub fn parse_claude_json_envelope(stdout: &str) -> Result<TaskDraftOutput, String> {
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        return Err("local AI returned empty output".into());
    }
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        if let Some(so) = val.get("structured_output") {
            if let Ok(parsed) = serde_json::from_value::<TaskDraftOutput>(so.clone()) {
                if !parsed.title.trim().is_empty() {
                    return Ok(parsed);
                }
            }
        }
        if let Some(res_str) = val.get("result").and_then(Value::as_str) {
            if let Some(parsed) = parse_draft_json_str(res_str) {
                return Ok(parsed);
            }
        }
        if let Ok(parsed) = serde_json::from_value::<TaskDraftOutput>(val.clone()) {
            if !parsed.title.trim().is_empty() {
                return Ok(parsed);
            }
        }
        if let Some(subtype) = val.get("subtype").and_then(Value::as_str) {
            if subtype == "error_max_turns" {
                return Err("local AI hit max turns before finishing task draft".into());
            }
        }
        if let Some(err) = val.get("error").and_then(Value::as_str) {
            return Err(err.to_string());
        }
    }
    parse_draft_json_str(trimmed).ok_or_else(|| {
        let preview: String = trimmed.chars().take(240).collect();
        format!("could not parse structured task draft from AI output: {preview}")
    })
}

fn normalize_recurrence(raw: Option<String>) -> Option<String> {
    let s = raw?.trim().to_string();
    if s.is_empty() || s.eq_ignore_ascii_case("null") || s.eq_ignore_ascii_case("none") {
        return None;
    }
    let stripped = s
        .strip_prefix("RRULE:")
        .or_else(|| s.strip_prefix("rrule:"))
        .unwrap_or(&s)
        .trim();
    let upper = stripped.to_ascii_uppercase();
    match upper.as_str() {
        "DAILY" | "EVERYDAY" | "EVERY DAY" => Some("FREQ=DAILY".into()),
        "WEEKDAYS" | "WORKDAYS" | "EVERY WEEKDAY" => {
            Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR".into())
        }
        "WEEKLY" | "EVERY WEEK" => Some("FREQ=WEEKLY".into()),
        "MONTHLY" | "EVERY MONTH" => Some("FREQ=MONTHLY".into()),
        "YEARLY" | "ANNUALLY" | "EVERY YEAR" => Some("FREQ=YEARLY".into()),
        _ if upper.starts_with("FREQ=") => Some(upper),
        _ => None,
    }
}

fn normalize_iso_date(raw: Option<String>) -> Option<String> {
    let s = raw?.trim().to_string();
    if s.is_empty() || s.eq_ignore_ascii_case("null") {
        return None;
    }
    Some(s)
}

fn sanitize_output(mut output: TaskDraftOutput) -> TaskDraftOutput {
    output.title = output.title.trim().to_string();
    output.description = output.description.trim().to_string();
    output.tags = output
        .tags
        .into_iter()
        .map(|t| t.trim().trim_start_matches('#').to_lowercase())
        .filter(|t| !t.is_empty())
        .take(5)
        .collect();
    output.start_date = normalize_iso_date(output.start_date);
    output.due_date = normalize_iso_date(output.due_date);
    output.recurrence = normalize_recurrence(output.recurrence);
    output
}

fn effective_cwd(raw_cwd: &str) -> PathBuf {
    let expanded = if raw_cwd == "~" || raw_cwd.starts_with("~/") {
        dirs::home_dir()
            .map(|h| h.join(raw_cwd.trim_start_matches("~/").trim_start_matches('~')))
            .unwrap_or_else(|| PathBuf::from(raw_cwd))
    } else {
        PathBuf::from(raw_cwd)
    };
    if expanded.is_dir() {
        expanded
    } else {
        dirs::home_dir().unwrap_or_else(|| PathBuf::from("/tmp"))
    }
}

pub async fn run(payload: &TaskDraftPayload) -> DraftRunOutcome {
    let started = Instant::now();
    let Some((engine, binary)) = resolve_engine_binary(payload.preferred_agent) else {
        return DraftRunOutcome {
            ok: false,
            result: None,
            error: Some("No local Claude Code or Codex CLI found on this machine".into()),
            engine: None,
            duration_ms: started.elapsed().as_millis() as u64,
        };
    };

    let cwd = effective_cwd(&payload.cwd);
    tracing::info!(
        engine = ?engine,
        mode = ?payload.context_mode,
        images = payload.image_paths.len(),
        cwd = %cwd.display(),
        "task_draft: starting local AI task draft"
    );
    let tmp_dir = std::env::temp_dir().join(format!("offdesk-task-draft-{}", uuid::Uuid::new_v4()));
    let _ = std::fs::create_dir_all(&tmp_dir);

    let outcome = match engine {
        RunAgent::Claude => run_claude(&binary, &cwd, &tmp_dir, payload).await,
        RunAgent::Codex => run_codex(&binary, &cwd, &tmp_dir, payload).await,
        _ => Err("Unsupported local engine".into()),
    };

    let _ = std::fs::remove_dir_all(&tmp_dir);
    let duration_ms = started.elapsed().as_millis() as u64;
    match outcome {
        Ok(res) => {
            let sanitized = sanitize_output(res);
            tracing::info!(
                engine = ?engine,
                duration_ms,
                title = %sanitized.title,
                recurrence = ?sanitized.recurrence,
                "task_draft: completed local AI task draft"
            );
            DraftRunOutcome {
                ok: true,
                result: Some(sanitized),
                error: None,
                engine: Some(engine),
                duration_ms,
            }
        }
        Err(err) => {
            tracing::warn!(
                engine = ?engine,
                duration_ms,
                error = %err,
                "task_draft: local AI task draft failed"
            );
            DraftRunOutcome {
                ok: false,
                result: None,
                error: Some(err),
                engine: Some(engine),
                duration_ms,
            }
        }
    }
}

async fn run_claude(
    binary: &str,
    cwd: &Path,
    tmp_dir: &Path,
    payload: &TaskDraftPayload,
) -> Result<TaskDraftOutput, String> {
    let safe_mode = claude_supports_safe_mode(binary).await;
    let inline = inline_image_blocks(&payload.image_paths);
    let Some(images) = inline else {
        return run_claude_once(
            binary,
            cwd,
            tmp_dir,
            payload,
            ClaudeLaunch {
                inline_images: false,
                safe_mode,
            },
            None,
        )
        .await;
    };
    let started = Instant::now();
    match run_claude_once(
        binary,
        cwd,
        tmp_dir,
        payload,
        ClaudeLaunch {
            inline_images: true,
            safe_mode,
        },
        Some(images),
    )
    .await
    {
        Ok(draft) => Ok(draft),
        // A CLI that can't take the screenshots inline fails at once: read them instead
        Err(err) if started.elapsed() < Duration::from_secs(20) => {
            tracing::warn!(error = %err, "task_draft: inline screenshots failed, reading them with the Read tool");
            run_claude_once(
                binary,
                cwd,
                tmp_dir,
                payload,
                ClaudeLaunch {
                    inline_images: false,
                    safe_mode,
                },
                None,
            )
            .await
        }
        Err(err) => Err(err),
    }
}

async fn run_claude_once(
    binary: &str,
    cwd: &Path,
    tmp_dir: &Path,
    payload: &TaskDraftPayload,
    launch: ClaudeLaunch,
    inline_images: Option<Vec<Value>>,
) -> Result<TaskDraftOutput, String> {
    let settings_file = tmp_dir.join("settings.json");
    let _ = std::fs::write(&settings_file, r#"{"disableAllHooks":true}"#);

    let args = build_claude_args(payload, &settings_file, launch);
    let input = match inline_images {
        Some(images) if launch.inline_images => {
            stream_json_user_message(images, &build_prompt(payload, true))
        }
        _ => build_prompt(payload, false),
    };

    let mut cmd = crate::agent_launch::agent_command(binary);
    cmd.args(&args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("OFFDESK_TASK_DRAFT", "1")
        .kill_on_drop(true);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("failed to spawn claude CLI: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(input.as_bytes()).await;
        let _ = stdin.shutdown().await;
    }

    let mut stdout_handle = child.stdout.take();
    let mut stderr_handle = child.stderr.take();

    let wait_res = tokio::time::timeout(DRAFT_TIMEOUT, async {
        let mut stdout_buf = Vec::new();
        let mut stderr_buf = Vec::new();
        let (status, _, _) = tokio::join!(
            child.wait(),
            async {
                if let Some(ref mut s) = stdout_handle {
                    let _ = s
                        .take(MAX_STDOUT_BYTES as u64)
                        .read_to_end(&mut stdout_buf)
                        .await;
                }
            },
            async {
                if let Some(ref mut e) = stderr_handle {
                    let _ = e.take(16 * 1024).read_to_end(&mut stderr_buf).await;
                }
            }
        );
        (status, stdout_buf, stderr_buf)
    })
    .await;

    let parse = |stdout: &str| {
        if launch.inline_images {
            parse_claude_stream_result(stdout)
        } else {
            parse_claude_json_envelope(stdout)
        }
    };
    match wait_res {
        Err(_) => {
            let _ = child.kill().await;
            Err("local AI task analysis timed out".into())
        }
        Ok((status_res, stdout_buf, stderr_buf)) => {
            let status = status_res.map_err(|e| format!("wait failed: {e}"))?;
            let stdout = String::from_utf8_lossy(&stdout_buf);
            if status.success() {
                parse(&stdout)
            } else {
                // Sometimes Claude returns valid JSON even on non-zero exit; try parsing first.
                if let Ok(parsed) = parse(&stdout) {
                    return Ok(parsed);
                }
                let stderr = String::from_utf8_lossy(&stderr_buf);
                let tail: String = stderr
                    .chars()
                    .rev()
                    .take(MAX_STDERR_TAIL)
                    .collect::<String>()
                    .chars()
                    .rev()
                    .collect();
                Err(format!(
                    "claude exited with {}: {}",
                    status.code().unwrap_or(-1),
                    tail.trim()
                ))
            }
        }
    }
}

/// `codex exec` for a draft, the counterpart of `build_claude_args`: the person's Codex
/// config otherwise applies in full. Overrides, all `-c` (a key an older Codex doesn't
/// know is ignored):
/// - every MCP server in their config off (`mcp_server_names`): each one was started and
///   its tools offered for a draft that uses none (and an expired login stalled the start);
/// - plugins and ChatGPT apps (connectors) off, for the same reason;
/// - no AGENTS.md from the working directory (`project_doc_max_bytes=0`);
/// - low reasoning effort (people often set `high` for coding).
///
/// The model stays the person's default unless the PM bot names one: which models a Codex
/// account may use varies, so none is hard-coded. Screenshots go inline with `-i`.
pub fn build_codex_args(
    payload: &TaskDraftPayload,
    schema_file: &Path,
    output_file: &Path,
    mcp_server_names: &[String],
) -> Vec<String> {
    let mut args = vec![
        "exec".to_string(),
        "--sandbox".to_string(),
        "read-only".to_string(),
        "--skip-git-repo-check".to_string(),
        "--output-schema".to_string(),
        schema_file.to_string_lossy().into_owned(),
        "--output-last-message".to_string(),
        output_file.to_string_lossy().into_owned(),
    ];
    let mut config = |value: String| {
        args.push("-c".to_string());
        args.push(value);
    };
    for name in mcp_server_names {
        // A dotted -c path can't name a server whose name needs quoting
        if !name.is_empty()
            && name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        {
            config(format!("mcp_servers.{name}.enabled=false"));
        }
    }
    config("features.plugins=false".to_string());
    config("features.apps=false".to_string());
    config("project_doc_max_bytes=0".to_string());
    config("model_reasoning_effort=\"low\"".to_string());
    if let Some(model) = payload
        .preferred_model
        .as_deref()
        .map(str::trim)
        .filter(|m| !m.is_empty())
    {
        args.push("-m".to_string());
        args.push(model.to_string());
    }
    for img in &payload.image_paths {
        if Path::new(img).is_file() {
            args.push("-i".to_string());
            args.push(img.clone());
        }
    }
    args.push("-".to_string());
    args
}

async fn run_codex(
    binary: &str,
    cwd: &Path,
    tmp_dir: &Path,
    payload: &TaskDraftPayload,
) -> Result<TaskDraftOutput, String> {
    let schema_file = tmp_dir.join("schema.json");
    let output_file = tmp_dir.join("last-message.json");
    let _ = std::fs::write(&schema_file, OUTPUT_JSON_SCHEMA);

    let prompt = build_prompt(payload, true);
    let args = build_codex_args(
        payload,
        &schema_file,
        &output_file,
        &crate::mcp_servers::codex_mcp_server_names(),
    );

    let mut cmd = crate::agent_launch::agent_command(binary);
    cmd.args(&args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("failed to spawn codex CLI: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(prompt.as_bytes()).await;
        let _ = stdin.shutdown().await;
    }

    let mut stderr_handle = child.stderr.take();
    let wait_res = tokio::time::timeout(DRAFT_TIMEOUT, async {
        let mut stderr_buf = Vec::new();
        let (status, _) = tokio::join!(child.wait(), async {
            if let Some(ref mut e) = stderr_handle {
                let _ = e.take(16 * 1024).read_to_end(&mut stderr_buf).await;
            }
        });
        (status, stderr_buf)
    })
    .await;

    match wait_res {
        Err(_) => {
            let _ = child.kill().await;
            Err("codex task analysis timed out".into())
        }
        Ok((status_res, stderr_buf)) => {
            let status = status_res.map_err(|e| format!("wait failed: {e}"))?;
            if let Ok(content) = std::fs::read_to_string(&output_file) {
                if let Some(parsed) = parse_draft_json_str(&content) {
                    return Ok(parsed);
                }
            }
            let stderr = String::from_utf8_lossy(&stderr_buf);
            let tail: String = stderr
                .chars()
                .rev()
                .take(MAX_STDERR_TAIL)
                .collect::<String>()
                .chars()
                .rev()
                .collect();
            Err(format!(
                "codex exited with {}: {}",
                status.code().unwrap_or(-1),
                tail.trim()
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_claude_structured_output_envelope() {
        let envelope = r###"{
            "type": "result",
            "structured_output": {
                "title": "Fix popover double padding",
                "description": "## Issue\nDouble padding\n## Acceptance\n- [ ] Single layer padding",
                "tags": ["#ui", "Bug"],
                "due_date": null,
                "suggested_bot_id": "bot-1",
                "suggested_bot_reason": "Owns ODK UI",
                "related_files": ["packages/app/components/PrecisionComposerControls.web.tsx"]
            }
        }"###;
        let parsed = sanitize_output(parse_claude_json_envelope(envelope).unwrap());
        assert_eq!(parsed.title, "Fix popover double padding");
        assert_eq!(parsed.tags, vec!["ui", "bug"]);
        assert_eq!(parsed.suggested_bot_id.as_deref(), Some("bot-1"));
        assert_eq!(parsed.related_files.len(), 1);
        assert_eq!(parsed.recurrence, None);
    }

    #[test]
    fn normalizes_recurrence_and_dates() {
        let envelope = r###"{
            "type": "result",
            "structured_output": {
                "title": "每日早上检查 Gmail 待回复邮件并写总结",
                "description": "## 目标\n每天早上梳理待回复邮件",
                "tags": ["gmail", "邮件总结"],
                "start_date": "2026-12-16",
                "due_date": "2026-12-17",
                "recurrence": "RRULE:freq=daily"
            }
        }"###;
        let parsed = sanitize_output(parse_claude_json_envelope(envelope).unwrap());
        assert_eq!(parsed.start_date.as_deref(), Some("2026-12-16"));
        assert_eq!(parsed.due_date.as_deref(), Some("2026-12-17"));
        assert_eq!(parsed.recurrence.as_deref(), Some("FREQ=DAILY"));
        assert_eq!(
            normalize_recurrence(Some("weekdays".into())).as_deref(),
            Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")
        );
        assert_eq!(normalize_recurrence(Some("none".into())), None);
    }

    #[test]
    fn light_mode_without_images_disables_tools_and_with_images_only_enables_read() {
        let settings = Path::new("/tmp/s.json");
        let text_only = TaskDraftPayload {
            cwd: "/tmp".into(),
            prompt: "Add dark mode".into(),
            image_paths: vec![],
            context_mode: TaskDraftContextMode::Light,
            preferred_agent: None,
            preferred_model: None,
            bot_soul: None,
            space_name: None,
            recent_task_titles: vec![],
            available_bots: vec![],
            locale: Some("zh-CN".into()),
        };
        let args_text = build_claude_args(&text_only, settings, ClaudeLaunch::default());
        assert!(args_text
            .windows(2)
            .any(|w| w[0] == "--tools" && w[1].is_empty()));

        let with_img = TaskDraftPayload {
            image_paths: vec!["/tmp/shot.png".into()],
            ..text_only
        };
        let args_img = build_claude_args(&with_img, settings, ClaudeLaunch::default());
        assert!(args_img
            .windows(2)
            .any(|w| w[0] == "--tools" && w[1] == "Read"));
        assert!(!args_img
            .iter()
            .any(|a| a.contains("Bash") || a.contains("Edit")));
    }

    fn payload_with_images(image_paths: Vec<String>) -> TaskDraftPayload {
        TaskDraftPayload {
            cwd: "/tmp".into(),
            prompt: String::new(),
            image_paths,
            context_mode: TaskDraftContextMode::Light,
            preferred_agent: None,
            preferred_model: None,
            bot_soul: None,
            space_name: None,
            recent_task_titles: vec![],
            available_bots: vec![],
            locale: Some("zh-CN".into()),
        }
    }

    #[test]
    fn codex_drafts_turn_off_the_users_mcp_servers_plugins_and_reasoning() {
        let dir = std::env::temp_dir().join(format!("odk-codex-args-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let shot = dir.join("shot.png");
        std::fs::write(&shot, b"\x89PNG").unwrap();
        let payload = payload_with_images(vec![shot.to_string_lossy().into_owned()]);
        let servers = vec![
            "zalify".to_string(),
            "computer-use".to_string(),
            "has.dot".to_string(),
        ];
        let args = build_codex_args(
            &payload,
            Path::new("/s.json"),
            Path::new("/o.json"),
            &servers,
        );
        let overrides: Vec<&str> = args
            .windows(2)
            .filter(|w| w[0] == "-c")
            .map(|w| w[1].as_str())
            .collect();
        assert_eq!(
            overrides,
            [
                "mcp_servers.zalify.enabled=false",
                "mcp_servers.computer-use.enabled=false",
                "features.plugins=false",
                "features.apps=false",
                "project_doc_max_bytes=0",
                "model_reasoning_effort=\"low\"",
            ]
        );
        // No model named: the account's own default (none hard-coded)
        assert!(!args.iter().any(|a| a == "-m"));
        // The screenshot goes inline; the prompt comes on stdin
        assert!(args
            .windows(2)
            .any(|w| w[0] == "-i" && w[1] == shot.to_string_lossy()));
        assert_eq!(args.last().map(String::as_str), Some("-"));
        let named = TaskDraftPayload {
            preferred_model: Some("gpt-x".into()),
            ..payload_with_images(vec![])
        };
        let args = build_codex_args(&named, Path::new("/s.json"), Path::new("/o.json"), &[]);
        assert!(args.windows(2).any(|w| w[0] == "-m" && w[1] == "gpt-x"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn drafts_skip_the_users_mcp_servers_and_default_to_the_fast_model() {
        let settings = Path::new("/tmp/s.json");
        let args = build_claude_args(
            &payload_with_images(vec![]),
            settings,
            ClaudeLaunch::default(),
        );
        assert!(args.iter().any(|a| a == "--strict-mcp-config"));
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--model" && w[1] == DEFAULT_CLAUDE_MODEL));
        assert!(!args.iter().any(|a| a == "--safe-mode"));

        let named = TaskDraftPayload {
            preferred_model: Some("opus".into()),
            ..payload_with_images(vec![])
        };
        let args = build_claude_args(
            &named,
            settings,
            ClaudeLaunch {
                inline_images: false,
                safe_mode: true,
            },
        );
        assert!(args.windows(2).any(|w| w[0] == "--model" && w[1] == "opus"));
        assert_eq!(args.iter().filter(|a| *a == "--model").count(), 1);
        assert!(args.iter().any(|a| a == "--safe-mode"));
    }

    #[test]
    fn inline_screenshots_go_in_one_turn_without_tools() {
        let settings = Path::new("/tmp/s.json");
        let payload = payload_with_images(vec!["/tmp/shot.png".into()]);
        let args = build_claude_args(
            &payload,
            settings,
            ClaudeLaunch {
                inline_images: true,
                safe_mode: false,
            },
        );
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--input-format" && w[1] == "stream-json"));
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--output-format" && w[1] == "stream-json"));
        assert!(args.iter().any(|a| a == "--verbose"));
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--tools" && w[1].is_empty()));
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--max-turns" && w[1] == "2"));
        assert!(!build_prompt(&payload, true).contains("Read tool"));
    }

    #[test]
    fn screenshots_go_inline_only_when_the_api_takes_them() {
        let dir = std::env::temp_dir().join(format!("offdesk-draft-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let png = dir.join("shot.png");
        std::fs::write(&png, [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0]).unwrap();
        let jpg = dir.join("photo.heic");
        std::fs::write(&jpg, [0xFF, 0xD8, 0xFF, 0xE0, 0, 0]).unwrap();
        let bmp = dir.join("old.bmp");
        std::fs::write(&bmp, b"BM\0\0\0\0").unwrap();
        let path = |p: &Path| p.to_string_lossy().into_owned();

        let blocks = inline_image_blocks(&[path(&png), path(&jpg)]).unwrap();
        assert_eq!(blocks.len(), 2);
        assert_eq!(blocks[0]["source"]["media_type"], "image/png");
        // Sniffed from the bytes, not the name
        assert_eq!(blocks[1]["source"]["media_type"], "image/jpeg");
        assert!(inline_image_blocks(&[path(&png), path(&bmp)]).is_none());
        assert!(inline_image_blocks(&[path(&dir.join("missing.png"))]).is_none());
        assert!(inline_image_blocks(&[]).is_none());

        let line = stream_json_user_message(blocks, "draft this");
        assert!(line.ends_with('\n'));
        let msg: Value = serde_json::from_str(line.trim()).unwrap();
        assert_eq!(msg["type"], "user");
        let content = msg["message"]["content"].as_array().unwrap();
        assert_eq!(content.len(), 3);
        assert_eq!(content[2]["text"], "draft this");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_the_result_line_of_stream_json_output() {
        let stdout = [
            r#"{"type":"system","subtype":"init","tools":[]}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"…"}]}}"#,
            r#"{"type":"result","subtype":"success","structured_output":{"title":"AI 读写 Offdesk 资源时展示资源卡片","description":"背景","tags":["ui"]}}"#,
        ]
        .join("\n");
        let parsed = parse_claude_stream_result(&stdout).unwrap();
        assert_eq!(parsed.title, "AI 读写 Offdesk 资源时展示资源卡片");
        assert!(parse_claude_stream_result(r#"{"type":"system","subtype":"init"}"#).is_err());
    }
}
