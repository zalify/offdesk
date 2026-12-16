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

use offdesk_protocol::{
    RunAgent, TaskDraftContextMode, TaskDraftOutput, TaskDraftPayload,
};
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub const DRAFT_TIMEOUT: Duration = Duration::from_secs(90);
const MAX_STDOUT_BYTES: usize = 256 * 1024;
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

pub fn build_prompt(payload: &TaskDraftPayload, for_codex: bool) -> String {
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

    if let Some(soul) = payload.bot_soul.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        out.push_str("\n## PM Agent Persona / Guidelines\n");
        let capped: String = soul.chars().take(1_200).collect();
        out.push_str(&capped);
        out.push('\n');
    }

    if let Some(space) = payload.space_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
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
                Some(role) => out.push_str(&format!("- id={} | name={} | role={role}\n", bot.id, bot.name)),
                None => out.push_str(&format!("- id={} | name={}\n", bot.id, bot.name)),
            }
        }
    }

    if !payload.image_paths.is_empty() {
        out.push_str("\n## Attached Screenshots\n");
        if for_codex {
            out.push_str("The screenshots are attached to this prompt directly. Inspect every image carefully.\n");
        } else {
            out.push_str("Call the Read tool IN PARALLEL for ALL attached screenshot files in a SINGLE turn before drafting the task:\n");
            for p in &payload.image_paths {
                out.push_str(&format!("- {p}\n"));
            }
        }
    }

    match payload.context_mode {
        TaskDraftContextMode::Light => {
            out.push_str("\n## Mode\nLIGHTWEIGHT & FAST: Do NOT crawl or grep the codebase. Only inspect the attached screenshot(s) (if any) and immediately return the JSON output.\n");
        }
        TaskDraftContextMode::Codebase => {
            out.push_str(&format!(
                "\n## Mode\nREAD-ONLY CODEBASE CONTEXT (cwd: {}): After reading any screenshot(s), you may do 1-2 quick read-only Grep/Glob/Read lookups to pinpoint relevant file paths and include them in `related_files` and the description. Never edit files.\n",
                payload.cwd
            ));
        }
    }

    out.push_str("\n## User Input\n");
    let raw = payload.prompt.trim();
    if raw.is_empty() {
        out.push_str("(No text provided — infer the task directly from the attached screenshot(s).)\n");
    } else {
        out.push_str(raw);
        out.push('\n');
    }

    out.push_str("\nReturn ONLY the JSON object matching the required schema.\n");
    out
}

pub fn build_claude_args(payload: &TaskDraftPayload, settings_file: &Path) -> Vec<String> {
    let img_count = payload.image_paths.len();
    let has_images = img_count > 0;
    let max_turns = match payload.context_mode {
        TaskDraftContextMode::Light => {
            if has_images {
                std::cmp::max(6, img_count + 4).to_string()
            } else {
                "2".to_string()
            }
        }
        TaskDraftContextMode::Codebase => std::cmp::max(10, img_count + 6).to_string(),
    };

    let mut args = vec![
        "-p".to_string(),
        "--output-format".to_string(),
        "json".to_string(),
        "--no-session-persistence".to_string(),
        "--permission-mode".to_string(),
        "dontAsk".to_string(),
        "--max-turns".to_string(),
        max_turns,
        "--json-schema".to_string(),
        OUTPUT_JSON_SCHEMA.to_string(),
        "--settings".to_string(),
        settings_file.to_string_lossy().into_owned(),
    ];

    if let Some(model) = payload
        .preferred_model
        .as_deref()
        .map(str::trim)
        .filter(|m| !m.is_empty())
    {
        args.push("--model".to_string());
        args.push(model.to_string());
    }

    match payload.context_mode {
        TaskDraftContextMode::Light if has_images => {
            args.extend([
                "--tools".to_string(),
                "Read".to_string(),
                "--allowedTools".to_string(),
                "Read".to_string(),
            ]);
        }
        TaskDraftContextMode::Light => {
            args.extend(["--tools".to_string(), String::new()]);
        }
        TaskDraftContextMode::Codebase => {
            args.extend([
                "--tools".to_string(),
                "Read,Grep,Glob".to_string(),
                "--allowedTools".to_string(),
                "Read".to_string(),
                "Grep".to_string(),
                "Glob".to_string(),
            ]);
        }
    }

    args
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
    let settings_file = tmp_dir.join("settings.json");
    let _ = std::fs::write(&settings_file, r#"{"disableAllHooks":true}"#);

    let args = build_claude_args(payload, &settings_file);
    let prompt = build_prompt(payload, false);

    let mut cmd = tokio::process::Command::new(binary);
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
        let _ = stdin.write_all(prompt.as_bytes()).await;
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
                    let _ = s.take(MAX_STDOUT_BYTES as u64).read_to_end(&mut stdout_buf).await;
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

    match wait_res {
        Err(_) => {
            let _ = child.kill().await;
            Err("local AI task analysis timed out".into())
        }
        Ok((status_res, stdout_buf, stderr_buf)) => {
            let status = status_res.map_err(|e| format!("wait failed: {e}"))?;
            let stdout = String::from_utf8_lossy(&stdout_buf);
            if status.success() {
                parse_claude_json_envelope(&stdout)
            } else {
                // Sometimes Claude returns valid JSON even on non-zero exit; try parsing first.
                if let Ok(parsed) = parse_claude_json_envelope(&stdout) {
                    return Ok(parsed);
                }
                let stderr = String::from_utf8_lossy(&stderr_buf);
                let tail: String = stderr.chars().rev().take(MAX_STDERR_TAIL).collect::<String>().chars().rev().collect();
                Err(format!(
                    "claude exited with {}: {}",
                    status.code().unwrap_or(-1),
                    tail.trim()
                ))
            }
        }
    }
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

    let mut cmd = tokio::process::Command::new(binary);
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
            let tail: String = stderr.chars().rev().take(MAX_STDERR_TAIL).collect::<String>().chars().rev().collect();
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
        let args_text = build_claude_args(&text_only, settings);
        assert!(args_text.windows(2).any(|w| w[0] == "--tools" && w[1].is_empty()));

        let with_img = TaskDraftPayload {
            image_paths: vec!["/tmp/shot.png".into()],
            ..text_only
        };
        let args_img = build_claude_args(&with_img, settings);
        assert!(args_img.windows(2).any(|w| w[0] == "--tools" && w[1] == "Read"));
        assert!(!args_img.iter().any(|a| a.contains("Bash") || a.contains("Edit")));
    }
}
