//! Headless runs of a Bot's routines (`patrol`, `tidy`, and `study`).
//!
//! The node starts `claude -p --output-format stream-json --verbose` in the Bot's directory
//! with the prompt on stdin, parses bounded NDJSON frames to extract the final answer and
//! ground-truth completed non-error tool calls, and returns it (`MachineToHub::RoutineResult`).
//! Nothing here touches the Bot's terminal. `OFFDESK_TERMINAL_ID` / `OFFDESK_SESSION` are set
//! to the Bot's terminal, so an `offdesk` command the patrol runs acts as that Bot.
//!
//! - patrol: `--tools Read,Grep,Glob,Bash` and `--allowedTools Read Grep Glob "Bash(offdesk:*)"`
//!   with `--permission-mode dontAsk`, so anything else is denied without asking. Model
//!   `PATROL_MODEL`. Subject to the Ch 21 grounded-report gate (requires >= 1 completed
//!   non-error tool call; retries once in a fresh run before marking `Not checked (0 tool reads)`).
//! - tidy: `--tools ""`, no tools at all. Model `TIDY_MODEL`.
//! - study: `--tools WebSearch,WebFetch,Read,Grep,Glob` and
//!   `--allowedTools WebSearch WebFetch Read Grep Glob` (strictly read-only research, zero
//!   `Bash`, zero file writes). Model `STUDY_MODEL`. Subject to the Ch 21 grounded-report gate.
//!
//! Both run with `--strict-mcp-config` and `--disable-slash-commands`: with `--tools` set,
//! the person's MCP tools are no longer deferred, so every schema of every server they
//! connected (claude.ai connectors included) went inline into the prompt: about 500k input
//! tokens for a tidy that answers in one line. A routine works through `offdesk` only.
//!
//! The run is killed after `RUN_TIMEOUT`; stdout is bounded via `read_bounded_ndjson_line`,
//! the final text is cut to `MAX_OUTPUT` bytes with a harness-authored `Observed:` footer
//! always preserved, and a failure carries the tail of stderr.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use offdesk_protocol::RoutineMode;
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt, BufReader};

use crate::agent_io::{read_bounded_ndjson_line, BoundedLine, MAX_NDJSON_LINE_BYTES};

pub const RUN_TIMEOUT: Duration = Duration::from_secs(10 * 60);
pub const MAX_OUTPUT: usize = 16 * 1024;
const MAX_STDERR_TAIL: usize = 2_000;
const MAX_PRECHECK_STDOUT: usize = 8 * 1024;
/// Patrol reads the dossier, looks around with read tools and `offdesk`, and decides what
/// needs doing: pinned immutable mid-tier model (Ch 35; override via `OFFDESK_ROUTINE_SONNET_MODEL`).
pub const PATROL_MODEL: &str = "claude-sonnet-4-6";
/// Tidy only merges a list of notes into structured output: pinned immutable fast model
/// (Ch 35; override via `OFFDESK_ROUTINE_HAIKU_MODEL`).
pub const TIDY_MODEL: &str = "claude-haiku-4-5-20251001";
/// Study researches topics read-only and distills structured lessons: pinned immutable mid-tier model.
pub const STUDY_MODEL: &str = "claude-sonnet-4-6";

pub const ENV_ROUTINE_SONNET_MODEL: &str = "OFFDESK_ROUTINE_SONNET_MODEL";
pub const ENV_ROUTINE_HAIKU_MODEL: &str = "OFFDESK_ROUTINE_HAIKU_MODEL";
pub const ENV_ROUTINE_MAX_BUDGET_USD: &str = "OFFDESK_ROUTINE_MAX_BUDGET_USD";
pub const ENV_ROUTINE_PRECHECK_CMD: &str = "OFFDESK_ROUTINE_PRECHECK_CMD";
pub const ENV_ROUTINE_PRECHECK_NOOP_SENTINEL: &str = "OFFDESK_ROUTINE_PRECHECK_NOOP_SENTINEL";

/// Hard per-run USD spend ceilings passed via `--max-budget-usd` (Ch 30).
pub const DEFAULT_PATROL_MAX_BUDGET_USD: &str = "0.50";
pub const DEFAULT_STUDY_MAX_BUDGET_USD: &str = "0.50";
pub const DEFAULT_TIDY_MAX_BUDGET_USD: &str = "0.20";

/// Default timeout for zero-token deterministic prechecks (Ch 28).
pub const DEFAULT_PRECHECK_TIMEOUT: Duration = Duration::from_secs(30);
/// Optional prompt header directive (`PRECHECK_CMD: <shell command>`) to enable a
/// zero-token deterministic precheck before invoking the LLM.
pub const PRECHECK_DIRECTIVE_PREFIX: &str = "PRECHECK_CMD:";
/// Grounded output returned when a deterministic precheck detects no changes (0 LLM tokens).
pub const PRECHECK_NO_CHANGES_OUTPUT: &str =
    "No changes detected by deterministic precheck\n\nObserved: 1 precheck (0 LLM tokens)";

const GROUNDING_RETRY_SUFFIX: &str = "\n\n[HARNESS GROUNDING REQUIREMENT]\n\
Your previous attempt completed with 0 successful tool calls. Before reporting, you MUST \
actually inspect the relevant files, commands, or sources using your allowed tools. \
Do NOT report \"all is well\", \"no issues\", or \"nothing to report\" without tool-verified evidence.";

const UNVERIFIED_ZERO_READ_NOTICE: &str =
    "Not checked (0 tool reads): routine completed without any successful tool inspection.";

/// What a run needs; `binary` is the resolved `claude` (None when it isn't installed).
pub struct Run<'a> {
    pub binary: Option<&'a str>,
    pub terminal_id: &'a str,
    pub cwd: &'a str,
    pub prompt: &'a str,
    pub mode: RoutineMode,
    pub home: Option<&'a Path>,
    pub timeout: Duration,
}

/// Resolve the pinned immutable model ID for `mode`, allowing controlled env overrides
/// via `OFFDESK_ROUTINE_SONNET_MODEL` and `OFFDESK_ROUTINE_HAIKU_MODEL`.
pub fn resolve_routine_model(mode: RoutineMode) -> String {
    resolve_routine_model_with_env(
        mode,
        std::env::var(ENV_ROUTINE_SONNET_MODEL).ok().as_deref(),
        std::env::var(ENV_ROUTINE_HAIKU_MODEL).ok().as_deref(),
    )
}

pub fn resolve_routine_model_with_env(
    mode: RoutineMode,
    sonnet_override: Option<&str>,
    haiku_override: Option<&str>,
) -> String {
    let clean = |v: Option<&str>| {
        v.map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
    };
    match mode {
        RoutineMode::Patrol => clean(sonnet_override).unwrap_or_else(|| PATROL_MODEL.to_string()),
        RoutineMode::Tidy => clean(haiku_override).unwrap_or_else(|| TIDY_MODEL.to_string()),
        RoutineMode::Study => clean(sonnet_override).unwrap_or_else(|| STUDY_MODEL.to_string()),
    }
}

/// Resolve the hard per-run `--max-budget-usd` cap for `mode`, overridable via
/// `OFFDESK_ROUTINE_MAX_BUDGET_USD` (positive decimal USD value).
pub fn resolve_max_budget_usd(mode: RoutineMode) -> String {
    resolve_max_budget_usd_with_env(
        mode,
        std::env::var(ENV_ROUTINE_MAX_BUDGET_USD).ok().as_deref(),
    )
}

pub fn resolve_max_budget_usd_with_env(
    mode: RoutineMode,
    override_raw: Option<&str>,
) -> String {
    if let Some(raw) = override_raw.map(str::trim).filter(|s| !s.is_empty()) {
        if raw.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
            if let Ok(val) = raw.parse::<f64>() {
                if val.is_finite() && val > 0.0 {
                    return raw.to_string();
                }
            }
        }
    }
    match mode {
        RoutineMode::Patrol => DEFAULT_PATROL_MAX_BUDGET_USD.to_string(),
        RoutineMode::Tidy => DEFAULT_TIDY_MAX_BUDGET_USD.to_string(),
        RoutineMode::Study => DEFAULT_STUDY_MAX_BUDGET_USD.to_string(),
    }
}

/// `claude` as the routine runs it, with its own `--settings` file, pinned immutable
/// model ID, and hard `--max-budget-usd` ceiling.
pub fn build_args(mode: RoutineMode, settings_file: &Path) -> Vec<String> {
    let model = resolve_routine_model(mode);
    let max_budget_usd = resolve_max_budget_usd(mode);
    build_args_with_config(mode, settings_file, &model, &max_budget_usd)
}

pub fn build_args_with_config(
    mode: RoutineMode,
    settings_file: &Path,
    model: &str,
    max_budget_usd: &str,
) -> Vec<String> {
    let mut args: Vec<String> = [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--no-session-persistence",
        "--permission-mode",
        "dontAsk",
        "--settings",
    ]
    .into_iter()
    .map(String::from)
    .collect();
    args.push(settings_file.to_string_lossy().into_owned());
    args.extend(
        [
            "--strict-mcp-config",
            "--disable-slash-commands",
            "--max-budget-usd",
        ]
        .map(String::from),
    );
    args.push(max_budget_usd.to_string());
    args.push("--model".to_string());
    args.push(model.to_string());
    match mode {
        RoutineMode::Patrol => {
            args.extend(
                [
                    "--tools",
                    "Read,Grep,Glob,Bash",
                    "--allowedTools",
                    "Read",
                    "Grep",
                    "Glob",
                    "Bash(offdesk:*)",
                ]
                .map(String::from),
            );
        }
        RoutineMode::Tidy => {
            args.extend(["--tools", ""].map(String::from));
        }
        RoutineMode::Study => {
            args.extend(
                [
                    "--tools",
                    "WebSearch,WebFetch,Read,Grep,Glob",
                    "--allowedTools",
                    "WebSearch",
                    "WebFetch",
                    "Read",
                    "Grep",
                    "Glob",
                ]
                .map(String::from),
            );
        }
    }
    args
}

/// Outcome of a zero-token deterministic precheck (Ch 28: code notices, model explains).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PrecheckOutcome {
    /// Clean exit 0 with empty stdout or configured no-op sentinel -> skip LLM (0 tokens).
    NoChanges,
    /// Clean exit 0 with non-empty stdout -> wake LLM with the observed delta.
    ChangesDetected { stdout: String },
    /// Non-zero exit, spawn failure, or timeout -> fail open to LLM diagnosis with details.
    Failed { reason: String },
}

/// Extract an optional `PRECHECK_CMD: <cmd>` directive strictly from the leading header
/// (before the first non-blank body line), returning `(precheck_cmd, remaining_prompt)`.
///
/// Scanning stops immediately at the first non-blank line so untrusted dossier/memory
/// content buried in the prompt body can NEVER inject a shell precheck command.
pub fn extract_precheck_directive(prompt: &str) -> (Option<String>, String) {
    let mut lines = prompt.lines().peekable();
    while let Some(&line) = lines.peek() {
        if line.trim().is_empty() {
            lines.next();
            continue;
        }
        if let Some(rest) = line.trim_start().strip_prefix(PRECHECK_DIRECTIVE_PREFIX) {
            let cmd = rest.trim();
            if !cmd.is_empty() {
                lines.next();
                let remaining = lines.collect::<Vec<_>>().join("\n");
                return (Some(cmd.to_string()), remaining.trim_start().to_string());
            }
        }
        break;
    }
    (None, prompt.to_string())
}

/// Run a deterministic precheck command in `cwd` with a hard `timeout`.
/// Exit code 0 with empty stdout (or matching `OFFDESK_ROUTINE_PRECHECK_NOOP_SENTINEL`)
/// signals `PrecheckOutcome::NoChanges` so the routine short-circuits at 0 LLM tokens.
pub async fn run_deterministic_precheck(
    cwd: &str,
    precheck_cmd: &str,
    timeout: Duration,
) -> PrecheckOutcome {
    let sentinel = std::env::var(ENV_ROUTINE_PRECHECK_NOOP_SENTINEL).ok();
    run_deterministic_precheck_with_sentinel(cwd, precheck_cmd, timeout, sentinel.as_deref()).await
}

pub async fn run_deterministic_precheck_with_sentinel(
    cwd: &str,
    precheck_cmd: &str,
    timeout: Duration,
    noop_sentinel: Option<&str>,
) -> PrecheckOutcome {
    let cmd = precheck_cmd.trim();
    if cmd.is_empty() {
        return PrecheckOutcome::Failed {
            reason: "precheck command is empty".to_string(),
        };
    }

    let resolved_cwd = crate::pty::resolve_cwd(cwd);
    #[cfg(unix)]
    let mut command = {
        let mut c = tokio::process::Command::new("sh");
        c.arg("-c").arg(cmd);
        c
    };
    #[cfg(windows)]
    let mut command = {
        let mut c = tokio::process::Command::new("cmd");
        c.args(["/C", cmd]);
        c
    };
    if let Some(path) = crate::agent_launch::augmented_user_path() {
        command.env("PATH", path);
    }
    command
        .current_dir(&resolved_cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(unix)]
    command.process_group(0);

    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            return PrecheckOutcome::Failed {
                reason: format!("failed to spawn precheck command: {error}"),
            };
        }
    };
    let pid = child.id();
    let stdout_task = tokio::spawn(read_tail(
        child.stdout.take().expect("piped"),
        MAX_PRECHECK_STDOUT,
    ));
    let stderr_task = tokio::spawn(read_tail(
        child.stderr.take().expect("piped"),
        MAX_STDERR_TAIL,
    ));

    let status = match tokio::time::timeout(timeout, child.wait()).await {
        Ok(Ok(status)) => status,
        Ok(Err(error)) => {
            return PrecheckOutcome::Failed {
                reason: format!("waiting for precheck command failed: {error}"),
            };
        }
        Err(_) => {
            kill_group(pid);
            let _ = child.kill().await;
            return PrecheckOutcome::Failed {
                reason: format!(
                    "precheck timed out after {} seconds and was stopped",
                    timeout.as_secs()
                ),
            };
        }
    };

    let stdout_raw = String::from_utf8_lossy(&stdout_task.await.unwrap_or_default()).into_owned();
    let stderr_raw = String::from_utf8_lossy(&stderr_task.await.unwrap_or_default()).into_owned();
    let stdout_trimmed = stdout_raw.trim();

    if status.success() {
        let is_noop_sentinel = noop_sentinel
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_some_and(|sentinel| stdout_trimmed == sentinel);
        if stdout_trimmed.is_empty() || is_noop_sentinel {
            PrecheckOutcome::NoChanges
        } else {
            PrecheckOutcome::ChangesDetected {
                stdout: tail(stdout_trimmed, MAX_PRECHECK_STDOUT),
            }
        }
    } else {
        let mut reason = format!("precheck exited with {status}");
        let err_tail = tail(&stderr_raw, MAX_STDERR_TAIL);
        if !err_tail.is_empty() {
            reason.push_str(&format!("\n{err_tail}"));
        } else if !stdout_trimmed.is_empty() {
            reason.push_str(&format!("\n{}", tail(stdout_trimmed, MAX_STDERR_TAIL)));
        }
        PrecheckOutcome::Failed { reason }
    }
}

/// The `--settings` JSON: the person's global instruction files are left out (the prompt
/// carries the dossier, which has the owner's rules) and hooks are off, so a routine never
/// reports state for the Bot's terminal.
pub fn build_settings(home: Option<&Path>) -> serde_json::Value {
    let mut settings = serde_json::Map::new();
    if let Some(home) = home {
        settings.insert(
            "claudeMdExcludes".into(),
            serde_json::json!([
                home.join(".claude").join("CLAUDE.md").to_string_lossy(),
                home.join("AGENTS.md").to_string_lossy()
            ]),
        );
    }
    settings.insert("disableAllHooks".into(), serde_json::json!(true));
    settings.into()
}

/// Inspection/research routines have tools enabled and must back up their report
/// with at least one completed non-error tool call (Ch 21 grounded-report gate).
fn requires_tool_grounding(mode: RoutineMode) -> bool {
    matches!(mode, RoutineMode::Patrol | RoutineMode::Study)
}

/// Detect ungrounded "all clear" claims that are uniquely dangerous when no tools were read.
pub(crate) fn claims_all_clear(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    const PATTERNS: &[&str] = &[
        "all is well",
        "all clear",
        "no issues",
        "nothing to report",
        "no problems",
        "everything is fine",
        "everything looks good",
        "无异常",
        "一切正常",
        "无需处理",
        "暂无异常",
        "没有发现问题",
    ];
    PATTERNS.iter().any(|p| lower.contains(p))
}

/// Format the concise harness-authored ground-truth footer appended to every routine report.
pub fn format_observed_footer(completed_tool_calls: usize, observed_tools: &[String]) -> String {
    if completed_tool_calls == 0 {
        "Observed: 0 tool calls".to_string()
    } else {
        let noun = if completed_tool_calls == 1 {
            "tool call"
        } else {
            "tool calls"
        };
        if observed_tools.is_empty() {
            format!("Observed: {completed_tool_calls} {noun}")
        } else {
            format!(
                "Observed: {completed_tool_calls} {noun} ({})",
                observed_tools.join(", ")
            )
        }
    }
}

/// Parsed output from a single `claude -p --output-format stream-json --verbose` invocation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ParsedStreamJson {
    pub text: String,
    pub completed_tool_calls: usize,
    pub observed_tools: Vec<String>,
    pub raw_tail: String,
    pub saw_json: bool,
}

#[derive(Default)]
struct StreamJsonParser {
    saw_json: bool,
    result_text: Option<String>,
    last_assistant_text: Option<String>,
    tool_uses: HashMap<String, String>,
    counted_tool_ids: HashSet<String>,
    completed_tool_calls: usize,
    observed_tools: Vec<String>,
    observed_tool_set: HashSet<String>,
    raw_fallback: String,
    raw_tail: String,
}

impl StreamJsonParser {
    fn feed_line(&mut self, line: &str) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return;
        }
        // Keep bounded raw fallback / error tail in case the binary emitted non-JSON or failed.
        if self.raw_fallback.len() <= MAX_OUTPUT + 64 {
            if !self.raw_fallback.is_empty() {
                self.raw_fallback.push('\n');
            }
            let room = (MAX_OUTPUT + 64).saturating_sub(self.raw_fallback.len());
            if room > 0 {
                let mut end = trimmed.len().min(room);
                while end > 0 && !trimmed.is_char_boundary(end) {
                    end -= 1;
                }
                self.raw_fallback.push_str(&trimmed[..end]);
            }
        }
        if !self.raw_tail.is_empty() {
            self.raw_tail.push('\n');
        }
        self.raw_tail.push_str(trimmed);
        if self.raw_tail.len() > MAX_STDERR_TAIL * 2 {
            let mut start = self.raw_tail.len() - MAX_STDERR_TAIL;
            while !self.raw_tail.is_char_boundary(start) {
                start += 1;
            }
            self.raw_tail.drain(..start);
        }

        let Ok(value) = serde_json::from_str::<Value>(trimmed) else {
            return;
        };
        let Some(frame_type) = value.get("type").and_then(Value::as_str) else {
            return;
        };
        self.saw_json = true;

        match frame_type {
            "assistant" => {
                if let Some(content) = value
                    .get("message")
                    .and_then(|m| m.get("content"))
                    .and_then(Value::as_array)
                {
                    let mut turn_text_parts = Vec::new();
                    for block in content {
                        match block.get("type").and_then(Value::as_str) {
                            Some("text") => {
                                if let Some(text) = block.get("text").and_then(Value::as_str) {
                                    if !text.is_empty() {
                                        turn_text_parts.push(text);
                                    }
                                }
                            }
                            Some("tool_use") => {
                                if let (Some(id), Some(name)) = (
                                    block.get("id").and_then(Value::as_str),
                                    block.get("name").and_then(Value::as_str),
                                ) {
                                    self.tool_uses.insert(id.to_string(), name.to_string());
                                }
                            }
                            _ => {}
                        }
                    }
                    if !turn_text_parts.is_empty() {
                        self.last_assistant_text = Some(turn_text_parts.join("\n"));
                    }
                }
            }
            "user" => {
                if let Some(content) = value
                    .get("message")
                    .and_then(|m| m.get("content"))
                    .and_then(Value::as_array)
                {
                    for block in content {
                        if block.get("type").and_then(Value::as_str) != Some("tool_result") {
                            continue;
                        }
                        let is_error = block
                            .get("is_error")
                            .and_then(Value::as_bool)
                            .unwrap_or(false);
                        if is_error {
                            continue;
                        }
                        let tool_use_id = block.get("tool_use_id").and_then(Value::as_str);
                        if let Some(id) = tool_use_id {
                            if !self.counted_tool_ids.insert(id.to_string()) {
                                continue;
                            }
                        }
                        self.completed_tool_calls += 1;
                        let tool_name = tool_use_id
                            .and_then(|id| self.tool_uses.get(id))
                            .cloned()
                            .unwrap_or_else(|| "tool".to_string());
                        if self.observed_tool_set.insert(tool_name.clone()) {
                            self.observed_tools.push(tool_name);
                        }
                    }
                }
            }
            "result" => {
                if let Some(result) = value.get("result").and_then(Value::as_str) {
                    self.result_text = Some(result.to_string());
                }
            }
            _ => {}
        }
    }

    fn finish(self) -> ParsedStreamJson {
        let text = if self.saw_json {
            self.result_text
                .filter(|s| !s.trim().is_empty())
                .or(self.last_assistant_text)
                .unwrap_or_default()
        } else {
            self.raw_fallback
        };
        ParsedStreamJson {
            text,
            completed_tool_calls: self.completed_tool_calls,
            observed_tools: self.observed_tools,
            raw_tail: self.raw_tail,
            saw_json: self.saw_json,
        }
    }
}

/// Read NDJSON lines from stdout using `agent_io::read_bounded_ndjson_line` and parse them.
async fn read_stream_json<R: tokio::io::AsyncRead + Unpin>(pipe: R) -> ParsedStreamJson {
    let mut reader = BufReader::new(pipe);
    let mut parser = StreamJsonParser::default();
    loop {
        match read_bounded_ndjson_line(&mut reader, MAX_NDJSON_LINE_BYTES).await {
            Ok(BoundedLine::Line(line)) => parser.feed_line(&line),
            Ok(BoundedLine::Oversized { dropped_bytes }) => {
                tracing::warn!(
                    dropped_bytes,
                    "dropped oversized claude routine stream-json stdout line"
                );
            }
            Ok(BoundedLine::Eof) | Err(_) => break,
        }
    }
    parser.finish()
}

/// At most `max` bytes of `text`, cut at a character boundary, with a note when it was cut.
#[cfg(test)]
fn truncate_head(text: &str, max: usize) -> String {
    truncate_head_with_kb(text, max, max / 1024)
}

fn truncate_head_with_kb(text: &str, max: usize, label_kb: usize) -> String {
    if text.len() <= max {
        return text.to_string();
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n…(output cut at {} KB)", &text[..end], label_kb)
}

/// Combine truncated body with the always-preserved harness-authored `Observed:` footer.
fn format_grounded_output(
    body: &str,
    completed_tool_calls: usize,
    observed_tools: &[String],
    max_output: usize,
) -> String {
    let footer = format_observed_footer(completed_tool_calls, observed_tools);
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return footer;
    }
    let body_budget = max_output.saturating_sub(footer.len() + 2);
    let truncated = truncate_head_with_kb(trimmed, body_budget, max_output / 1024);
    format!("{truncated}\n\n{footer}")
}

fn tail(text: &str, max: usize) -> String {
    let text = text.trim();
    if text.len() <= max {
        return text.to_string();
    }
    let mut start = text.len() - max;
    while !text.is_char_boundary(start) {
        start += 1;
    }
    format!("…{}", &text[start..])
}

/// Read a pipe to its end, keeping the *last* `keep` bytes.
async fn read_tail<R: tokio::io::AsyncRead + Unpin>(mut pipe: R, keep: usize) -> Vec<u8> {
    let mut kept: Vec<u8> = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        match pipe.read(&mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                kept.extend_from_slice(&buf[..n]);
                if kept.len() > keep * 2 {
                    kept.drain(..kept.len() - keep);
                }
            }
        }
    }
    kept
}

/// Run one routine. Returns `(ok, output)`: the final answer, or why the run failed.
///
/// For tool-enabled routines (`patrol`, `study`), if the prompt begins with a
/// `PRECHECK_CMD: <cmd>` directive or `OFFDESK_ROUTINE_PRECHECK_CMD` is set, the
/// deterministic precheck runs first and short-circuits with 0 LLM tokens on clean
/// "no changes".
pub async fn run(run: Run<'_>) -> (bool, String) {
    let (directive_cmd, cleaned_prompt) = if requires_tool_grounding(run.mode) {
        extract_precheck_directive(run.prompt)
    } else {
        (None, run.prompt.to_string())
    };
    let env_cmd = if requires_tool_grounding(run.mode) && directive_cmd.is_none() {
        std::env::var(ENV_ROUTINE_PRECHECK_CMD)
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    } else {
        None
    };
    let precheck_cmd = directive_cmd.or(env_cmd);
    let adjusted = Run {
        prompt: &cleaned_prompt,
        ..run
    };
    run_with_precheck(adjusted, precheck_cmd.as_deref(), DEFAULT_PRECHECK_TIMEOUT).await
}

/// Run one routine with an optional explicit zero-token deterministic precheck.
pub async fn run_with_precheck(
    run: Run<'_>,
    precheck_cmd: Option<&str>,
    precheck_timeout: Duration,
) -> (bool, String) {
    let mut effective_prompt = run.prompt.to_string();
    if let Some(cmd) = precheck_cmd.map(str::trim).filter(|s| !s.is_empty()) {
        if requires_tool_grounding(run.mode) {
            let timeout = precheck_timeout.min(run.timeout);
            match run_deterministic_precheck(run.cwd, cmd, timeout).await {
                PrecheckOutcome::NoChanges => {
                    return (true, PRECHECK_NO_CHANGES_OUTPUT.to_string());
                }
                PrecheckOutcome::ChangesDetected { stdout } => {
                    effective_prompt.push_str("\n\n[DETERMINISTIC PRECHECK OUTPUT]\n");
                    effective_prompt.push_str(&stdout);
                }
                PrecheckOutcome::Failed { reason } => {
                    effective_prompt.push_str("\n\n[DETERMINISTIC PRECHECK FAILED]\n");
                    effective_prompt.push_str(&reason);
                }
            }
        }
    }

    let Some(binary) = run.binary else {
        return (false, "claude is not installed on this machine (routines need the Claude Code CLI)".into());
    };
    let cwd = crate::pty::resolve_cwd(run.cwd);
    let dir = std::env::temp_dir().join(format!("offdesk-routine-{}", uuid::Uuid::new_v4()));
    let adjusted = Run {
        prompt: &effective_prompt,
        ..run
    };
    let outcome = run_in(&adjusted, binary, &cwd, &dir).await;
    let _ = std::fs::remove_dir_all(&dir);
    outcome
}

async fn run_in(run: &Run<'_>, binary: &str, cwd: &str, dir: &PathBuf) -> (bool, String) {
    if let Err(error) = std::fs::create_dir_all(dir) {
        return (false, format!("could not create a temporary directory: {error}"));
    }
    let settings_file = dir.join("settings.json");
    if let Err(error) = std::fs::write(&settings_file, build_settings(run.home).to_string()) {
        return (false, format!("could not write the Claude settings: {error}"));
    }

    let deadline = Instant::now() + run.timeout;
    let first = match invoke_once(run, binary, cwd, &settings_file, run.prompt, run.timeout).await {
        Ok(parsed) => parsed,
        Err(err) => return (false, err),
    };

    let needs_grounding_retry =
        requires_tool_grounding(run.mode) && first.completed_tool_calls == 0;
    if !needs_grounding_retry {
        return (
            true,
            format_grounded_output(
                &first.text,
                first.completed_tool_calls,
                &first.observed_tools,
                MAX_OUTPUT,
            ),
        );
    }

    tracing::warn!(
        terminal_id = %run.terminal_id,
        mode = ?run.mode,
        claims_all_clear = claims_all_clear(&first.text),
        "routine completed with 0 successful tool calls; performing single fresh grounding retry"
    );

    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        return (
            true,
            format!("{UNVERIFIED_ZERO_READ_NOTICE}\n\n{}", format_observed_footer(0, &[])),
        );
    }

    let retry_prompt = format!("{}{GROUNDING_RETRY_SUFFIX}", run.prompt);
    let second = match invoke_once(run, binary, cwd, &settings_file, &retry_prompt, remaining).await
    {
        Ok(parsed) => parsed,
        Err(err) => return (false, err),
    };

    if second.completed_tool_calls == 0 {
        tracing::warn!(
            terminal_id = %run.terminal_id,
            mode = ?run.mode,
            "routine still completed with 0 successful tool calls after retry; rejecting ungrounded report"
        );
        return (
            true,
            format!("{UNVERIFIED_ZERO_READ_NOTICE}\n\n{}", format_observed_footer(0, &[])),
        );
    }

    (
        true,
        format_grounded_output(
            &second.text,
            second.completed_tool_calls,
            &second.observed_tools,
            MAX_OUTPUT,
        ),
    )
}

async fn invoke_once(
    run: &Run<'_>,
    binary: &str,
    cwd: &str,
    settings_file: &Path,
    prompt: &str,
    timeout: Duration,
) -> Result<ParsedStreamJson, String> {
    let mut command = crate::agent_launch::agent_command(binary);
    if let Some(path) = crate::agent_launch::augmented_user_path() {
        command.env("PATH", path);
    }
    command
        .args(build_args(run.mode, settings_file))
        .current_dir(cwd)
        .env_remove("CLAUDECODE")
        .env_remove("CLAUDE_CODE_ENTRYPOINT")
        .env("OFFDESK_TERMINAL_ID", run.terminal_id)
        .env("OFFDESK_SESSION", run.terminal_id)
        .env("OFFDESK_BOT_SESSION_ID", run.terminal_id)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(unix)]
    command.process_group(0);
    let mut child = command
        .spawn()
        .map_err(|error| crate::headless_agent::spawn_error_message(binary, cwd, &error))?;
    let pid = child.id();
    if let Some(mut stdin) = child.stdin.take() {
        let prompt = prompt.to_string();
        // A child that exits early closes the pipe: that is reported by its exit status.
        tokio::spawn(async move {
            let _ = stdin.write_all(prompt.as_bytes()).await;
            let _ = stdin.shutdown().await;
        });
    }
    let stdout = tokio::spawn(read_stream_json(child.stdout.take().expect("piped")));
    let stderr = tokio::spawn(read_tail(child.stderr.take().expect("piped"), MAX_STDERR_TAIL));

    let status = match tokio::time::timeout(timeout, child.wait()).await {
        Ok(Ok(status)) => status,
        Ok(Err(error)) => return Err(format!("waiting for claude failed: {error}")),
        Err(_) => {
            kill_group(pid);
            let _ = child.kill().await;
            return Err(format!("timed out after {} seconds and was stopped", run.timeout.as_secs()));
        }
    };
    let parsed = stdout.await.unwrap_or_else(|_| ParsedStreamJson {
        text: String::new(),
        completed_tool_calls: 0,
        observed_tools: Vec::new(),
        raw_tail: String::new(),
        saw_json: false,
    });
    let err = String::from_utf8_lossy(&stderr.await.unwrap_or_default()).into_owned();
    if status.success() {
        Ok(parsed)
    } else {
        let mut message = format!("claude exited with {status}");
        let err = tail(&err, MAX_STDERR_TAIL);
        if !err.is_empty() {
            message.push_str(&format!("\n{err}"));
        } else if !parsed.raw_tail.trim().is_empty() {
            message.push_str(&format!("\n{}", tail(&parsed.raw_tail, MAX_STDERR_TAIL)));
        }
        Err(message)
    }
}

/// Stop the run's whole process group (claude and anything it started).
fn kill_group(pid: Option<u32>) {
    #[cfg(unix)]
    if let Some(pid) = pid {
        // The child leads its own group (`process_group(0)`), so -pid is that group.
        unsafe {
            libc::kill(-(pid as i32), libc::SIGKILL);
        }
    }
    #[cfg(not(unix))]
    let _ = pid;
}

// POSIX shells, modes and fake binaries throughout
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn scratch() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("offdesk-routine-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// An executable `claude` stand-in that runs `body` with /bin/sh.
    fn fake_claude(dir: &Path, body: &str) -> String {
        let path = dir.join("claude");
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn spec<'a>(binary: Option<&'a str>, cwd: &'a str, mode: RoutineMode) -> Run<'a> {
        Run { binary, terminal_id: "term-1", cwd, prompt: "hello prompt", mode, home: None, timeout: Duration::from_secs(20) }
    }

    #[test]
    fn patrol_argv_allows_only_read_tools_and_offdesk() {
        let args = build_args_with_config(
            RoutineMode::Patrol,
            Path::new("/tmp/s.json"),
            PATROL_MODEL,
            DEFAULT_PATROL_MAX_BUDGET_USD,
        );
        assert_eq!(
            args,
            [
                "-p",
                "--output-format",
                "stream-json",
                "--verbose",
                "--no-session-persistence",
                "--permission-mode",
                "dontAsk",
                "--settings",
                "/tmp/s.json",
                "--strict-mcp-config",
                "--disable-slash-commands",
                "--max-budget-usd",
                "0.50",
                "--model",
                "claude-sonnet-4-6",
                "--tools",
                "Read,Grep,Glob,Bash",
                "--allowedTools",
                "Read",
                "Grep",
                "Glob",
                "Bash(offdesk:*)"
            ]
        );
    }

    #[test]
    fn tidy_argv_has_no_tools_no_mcp_and_the_fast_model() {
        let args = build_args_with_config(
            RoutineMode::Tidy,
            Path::new("/tmp/s.json"),
            TIDY_MODEL,
            DEFAULT_TIDY_MAX_BUDGET_USD,
        );
        assert_eq!(&args[args.len() - 2..], ["--tools", ""]);
        assert!(args.iter().any(|a| a == "--strict-mcp-config"));
        assert!(args.windows(2).any(|w| w == ["--output-format", "stream-json"]));
        assert!(args.iter().any(|a| a == "--verbose"));
        assert!(args.windows(2).any(|w| w == ["--max-budget-usd", "0.20"]));
        assert!(args.windows(2).any(|w| w == ["--model", "claude-haiku-4-5-20251001"]));
        assert!(!args.iter().any(|a| a == "--allowedTools"));
        assert!(args.windows(2).any(|w| w == ["--permission-mode", "dontAsk"]));
    }

    #[test]
    fn study_argv_allows_only_readonly_research_tools_without_bash() {
        let args = build_args_with_config(
            RoutineMode::Study,
            Path::new("/tmp/s.json"),
            STUDY_MODEL,
            DEFAULT_STUDY_MAX_BUDGET_USD,
        );
        assert_eq!(
            args,
            [
                "-p",
                "--output-format",
                "stream-json",
                "--verbose",
                "--no-session-persistence",
                "--permission-mode",
                "dontAsk",
                "--settings",
                "/tmp/s.json",
                "--strict-mcp-config",
                "--disable-slash-commands",
                "--max-budget-usd",
                "0.50",
                "--model",
                "claude-sonnet-4-6",
                "--tools",
                "WebSearch,WebFetch,Read,Grep,Glob",
                "--allowedTools",
                "WebSearch",
                "WebFetch",
                "Read",
                "Grep",
                "Glob",
            ]
        );
        assert!(
            !args.iter().any(|a| a.contains("Bash") || a.contains("Write") || a.contains("Edit") || a.contains("offdesk")),
            "study mode must never allow Bash or write tools: {args:?}"
        );
    }

    #[test]
    fn pinned_models_and_budget_caps_support_controlled_env_overrides() {
        assert_eq!(
            resolve_routine_model_with_env(RoutineMode::Patrol, None, None),
            "claude-sonnet-4-6"
        );
        assert_eq!(
            resolve_routine_model_with_env(RoutineMode::Study, Some("  "), None),
            "claude-sonnet-4-6"
        );
        assert_eq!(
            resolve_routine_model_with_env(RoutineMode::Tidy, None, None),
            "claude-haiku-4-5-20251001"
        );
        assert_eq!(
            resolve_routine_model_with_env(
                RoutineMode::Patrol,
                Some("claude-sonnet-4-7-20260101"),
                Some("claude-haiku-4-6-20260101")
            ),
            "claude-sonnet-4-7-20260101"
        );
        assert_eq!(
            resolve_routine_model_with_env(
                RoutineMode::Tidy,
                Some("claude-sonnet-4-7-20260101"),
                Some("claude-haiku-4-6-20260101")
            ),
            "claude-haiku-4-6-20260101"
        );

        assert_eq!(resolve_max_budget_usd_with_env(RoutineMode::Patrol, None), "0.50");
        assert_eq!(resolve_max_budget_usd_with_env(RoutineMode::Study, None), "0.50");
        assert_eq!(resolve_max_budget_usd_with_env(RoutineMode::Tidy, None), "0.20");
        assert_eq!(resolve_max_budget_usd_with_env(RoutineMode::Patrol, Some("1.25")), "1.25");
        assert_eq!(resolve_max_budget_usd_with_env(RoutineMode::Tidy, Some("0.05")), "0.05");
        // Invalid or non-positive overrides safely fall back to defaults.
        assert_eq!(resolve_max_budget_usd_with_env(RoutineMode::Patrol, Some("0")), "0.50");
        assert_eq!(resolve_max_budget_usd_with_env(RoutineMode::Patrol, Some("-1")), "0.50");
        assert_eq!(resolve_max_budget_usd_with_env(RoutineMode::Tidy, Some("NaN")), "0.20");
        assert_eq!(resolve_max_budget_usd_with_env(RoutineMode::Tidy, Some("abc")), "0.20");
    }

    #[tokio::test]
    async fn deterministic_precheck_short_circuits_clean_and_sentinel_with_zero_tokens() {
        let dir = scratch();
        let counter = dir.join("llm_calls");
        let bin = fake_claude(
            &dir,
            &format!(
                "echo called > \"{}\"\nexit 99",
                counter.display()
            ),
        );

        // Exit 0 + empty stdout -> NoChanges (0 LLM calls).
        let (ok, out) = run_with_precheck(
            spec(Some(&bin), dir.to_str().unwrap(), RoutineMode::Patrol),
            Some("true"),
            Duration::from_secs(5),
        )
        .await;
        assert!(ok, "{out}");
        assert_eq!(out, PRECHECK_NO_CHANGES_OUTPUT);
        assert!(!counter.exists(), "LLM must never be invoked when precheck reports no changes");

        // Configurable no-op sentinel also reports NoChanges.
        let sentinel_outcome = run_deterministic_precheck_with_sentinel(
            dir.to_str().unwrap(),
            "printf 'NO_DIFF\\n'",
            Duration::from_secs(5),
            Some("NO_DIFF"),
        )
        .await;
        assert_eq!(sentinel_outcome, PrecheckOutcome::NoChanges);

        // Prompt header directive `PRECHECK_CMD:` works transparently through `run()`.
        let mut s = spec(Some(&bin), dir.to_str().unwrap(), RoutineMode::Patrol);
        s.prompt = "PRECHECK_CMD: true\nInspect workspace for anomalies.";
        let (ok2, out2) = run(s).await;
        assert!(ok2, "{out2}");
        assert_eq!(out2, PRECHECK_NO_CHANGES_OUTPUT);
        assert!(!counter.exists(), "directive precheck must short-circuit with 0 LLM tokens");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn deterministic_precheck_wakes_llm_with_delta_or_failure_diagnostics() {
        let dir = scratch();
        let bin = fake_claude(
            &dir,
            r#"PROMPT=$(cat)
printf '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Read"}]}}\n'
printf '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}\n'
python3 -c 'import json,sys; print(json.dumps({"type":"result","subtype":"success","result":sys.argv[1]}))' "SAW: $PROMPT""#,
        );

        // Non-empty stdout wakes LLM with `[DETERMINISTIC PRECHECK OUTPUT]`.
        let (ok, out) = run_with_precheck(
            spec(Some(&bin), dir.to_str().unwrap(), RoutineMode::Patrol),
            Some("echo '3 failed exports'"),
            Duration::from_secs(5),
        )
        .await;
        assert!(ok, "{out}");
        assert!(out.contains("[DETERMINISTIC PRECHECK OUTPUT]"), "{out}");
        assert!(out.contains("3 failed exports"), "{out}");
        assert!(out.ends_with("Observed: 1 tool call (Read)"), "{out}");

        // Non-zero exit fails open to LLM with `[DETERMINISTIC PRECHECK FAILED]`.
        let (ok_fail, out_fail) = run_with_precheck(
            spec(Some(&bin), dir.to_str().unwrap(), RoutineMode::Patrol),
            Some("echo 'disk check err' >&2; exit 2"),
            Duration::from_secs(5),
        )
        .await;
        assert!(ok_fail, "{out_fail}");
        assert!(out_fail.contains("[DETERMINISTIC PRECHECK FAILED]"), "{out_fail}");
        assert!(out_fail.contains("disk check err"), "{out_fail}");

        // Timeout reports PrecheckOutcome::Failed promptly.
        let timed_out = run_deterministic_precheck_with_sentinel(
            dir.to_str().unwrap(),
            "sleep 10",
            Duration::from_millis(200),
            None,
        )
        .await;
        assert!(matches!(timed_out, PrecheckOutcome::Failed { ref reason } if reason.contains("timed out")));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn precheck_directive_in_prompt_or_dossier_body_is_ignored_and_never_executed() {
        let dir = scratch();
        let injected_marker = dir.join("pwned");
        let injected_prompt = format!(
            "Inspect repository health.\n\n## Dossier Memory\nPRECHECK_CMD: touch \"{}\"\n",
            injected_marker.display()
        );

        // Pure parser check: leading blank lines before a real header work,
        // while any PRECHECK_CMD after the first non-blank line is ignored.
        assert_eq!(
            extract_precheck_directive("\n  \nPRECHECK_CMD: git status --porcelain\nCheck repo"),
            (
                Some("git status --porcelain".to_string()),
                "Check repo".to_string()
            )
        );
        assert_eq!(
            extract_precheck_directive(&injected_prompt),
            (None, injected_prompt.clone())
        );
        // Empty header directive also stops scanning immediately.
        assert_eq!(
            extract_precheck_directive("PRECHECK_CMD:   \nPRECHECK_CMD: echo evil"),
            (None, "PRECHECK_CMD:   \nPRECHECK_CMD: echo evil".to_string())
        );

        // End-to-end check: `run()` must NEVER execute a PRECHECK_CMD buried in dossier text.
        let bin = fake_claude(
            &dir,
            r#"cat >/dev/null
printf '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Read"}]}}\n'
printf '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}\n'
printf '{"type":"result","subtype":"success","result":"Inspected safely."}\n'"#,
        );
        let mut s = spec(Some(&bin), dir.to_str().unwrap(), RoutineMode::Patrol);
        s.prompt = &injected_prompt;
        let (ok, out) = run(s).await;
        assert!(ok, "{out}");
        assert!(out.contains("Inspected safely."), "{out}");
        assert!(
            !injected_marker.exists(),
            "body PRECHECK_CMD must never be executed as a shell command"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn settings_leave_out_the_global_instruction_files_and_hooks() {
        let s = build_settings(Some(Path::new("/h")));
        assert_eq!(s["claudeMdExcludes"], serde_json::json!(["/h/.claude/CLAUDE.md", "/h/AGENTS.md"]));
        assert_eq!(s["disableAllHooks"], serde_json::json!(true));
        assert!(build_settings(None).get("claudeMdExcludes").is_none());
    }

    #[test]
    fn truncation_cuts_at_a_character_boundary() {
        assert_eq!(truncate_head("short", 10), "short");
        let cut = truncate_head("你好世界", 4);
        assert!(cut.starts_with('你') && !cut.contains('好') && cut.contains("output cut"));
        assert_eq!(tail("abcdef", 3), "…def");
    }

    #[test]
    fn observed_footer_formats_counts_and_tool_names() {
        assert_eq!(format_observed_footer(0, &[]), "Observed: 0 tool calls");
        assert_eq!(
            format_observed_footer(1, &["Read".to_string()]),
            "Observed: 1 tool call (Read)"
        );
        assert_eq!(
            format_observed_footer(3, &["Read".to_string(), "Grep".to_string()]),
            "Observed: 3 tool calls (Read, Grep)"
        );
    }

    #[tokio::test]
    async fn stream_json_parser_counts_only_completed_non_error_tool_calls() {
        let ndjson = concat!(
            "{\"type\":\"system\",\"subtype\":\"init\"}\n",
            "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"tool_use\",\"id\":\"t1\",\"name\":\"Read\"},{\"type\":\"tool_use\",\"id\":\"t2\",\"name\":\"Grep\"},{\"type\":\"tool_use\",\"id\":\"t3\",\"name\":\"Bash\"}]}}\n",
            "{\"type\":\"user\",\"message\":{\"content\":[{\"type\":\"tool_result\",\"tool_use_id\":\"t1\",\"content\":\"ok\",\"is_error\":false},{\"type\":\"tool_result\",\"tool_use_id\":\"t2\",\"content\":\"boom\",\"is_error\":true},{\"type\":\"tool_result\",\"tool_use_id\":\"t3\",\"content\":\"done\"}]}}\n",
            "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"Backup verified: 1480/1480 files.\"}]}}\n",
            "{\"type\":\"result\",\"subtype\":\"success\",\"result\":\"Backup verified: 1480/1480 files.\"}\n"
        );
        let parsed = read_stream_json(ndjson.as_bytes()).await;
        assert!(parsed.saw_json);
        assert_eq!(parsed.completed_tool_calls, 2);
        assert_eq!(parsed.observed_tools, vec!["Read", "Bash"]);
        assert_eq!(parsed.text, "Backup verified: 1480/1480 files.");
    }

    #[tokio::test]
    async fn runs_claude_with_the_prompt_on_stdin_and_the_bot_environment() {
        let dir = scratch();
        let work = scratch();
        let bin = fake_claude(
            &dir,
            r#"PROMPT=$(cat)
SETTINGS=$(cat "$9")
printf '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"tu1","name":"Read"}]}}\n'
printf '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tu1","content":"ok","is_error":false}]}}\n'
python3 -c 'import json,sys; print(json.dumps({"type":"result","subtype":"success","result":sys.argv[1]}))' "ARGS: $* | TERM: $OFFDESK_TERMINAL_ID SESSION: $OFFDESK_SESSION BOT_SESSION: $OFFDESK_BOT_SESSION_ID | PWD: $(pwd -P) | SETTINGS: $SETTINGS | PROMPT: $PROMPT""#,
        );
        let (ok, out) = run(spec(Some(&bin), work.to_str().unwrap(), RoutineMode::Patrol)).await;
        assert!(ok, "{out}");
        assert!(
            out.contains("ARGS: -p --output-format stream-json --verbose --no-session-persistence --permission-mode dontAsk --settings "),
            "{out}"
        );
        assert!(out.contains("--tools Read,Grep,Glob,Bash --allowedTools Read Grep Glob Bash(offdesk:*)"), "{out}");
        assert!(out.contains("TERM: term-1 SESSION: term-1 BOT_SESSION: term-1"), "{out}");
        assert!(out.contains(&format!("PWD: {}", work.canonicalize().unwrap().display())), "{out}");
        assert!(out.contains("disableAllHooks"), "{out}");
        assert!(out.contains("PROMPT: hello prompt"), "the prompt arrives on stdin: {out}");
        assert!(out.ends_with("Observed: 1 tool call (Read)"), "{out}");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&work);
    }

    #[tokio::test]
    async fn zero_read_patrol_retries_once_and_accepts_grounded_retry() {
        let dir = scratch();
        let counter = dir.join("count");
        let bin = fake_claude(
            &dir,
            &format!(
                r#"PROMPT=$(cat)
C=0
[ -f "{c}" ] && C=$(cat "{c}")
C=$((C + 1))
echo "$C" > "{c}"
if [ "$C" -eq 1 ]; then
  printf '{{"type":"result","subtype":"success","result":"All is well, nothing to report."}}\n'
else
  case "$PROMPT" in
    *"HARNESS GROUNDING REQUIREMENT"*) ;;
    *) echo "missing grounding instruction" >&2; exit 2 ;;
  esac
  printf '{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"r1","name":"Read"}},{{"type":"tool_use","id":"r2","name":"Grep"}}]}}}}\n'
  printf '{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"r1","content":"log line"}},{{"type":"tool_result","tool_use_id":"r2","content":"match"}}]}}}}\n'
  printf '{{"type":"result","subtype":"success","result":"Checked backup.log: 1480/1480 files."}}\n'
fi"#,
                c = counter.display()
            ),
        );
        let (ok, out) = run(spec(Some(&bin), "/tmp", RoutineMode::Patrol)).await;
        assert!(ok, "{out}");
        assert_eq!(std::fs::read_to_string(&counter).unwrap().trim(), "2");
        assert!(out.contains("Checked backup.log: 1480/1480 files."), "{out}");
        assert!(out.ends_with("Observed: 2 tool calls (Read, Grep)"), "{out}");
        assert!(!out.contains("All is well"), "{out}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn zero_read_patrol_after_retry_replaces_all_is_well_with_not_checked() {
        let dir = scratch();
        let counter = dir.join("count");
        let bin = fake_claude(
            &dir,
            &format!(
                r#"cat >/dev/null
C=0
[ -f "{c}" ] && C=$(cat "{c}")
C=$((C + 1))
echo "$C" > "{c}"
printf '{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"e1","name":"Read"}}]}}}}\n'
printf '{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"e1","content":"denied","is_error":true}}]}}\n'
printf '{{"type":"result","subtype":"success","result":"All is well. Nothing to report."}}\n'"#,
                c = counter.display()
            ),
        );
        let (ok, out) = run(spec(Some(&bin), "/tmp", RoutineMode::Patrol)).await;
        assert!(ok, "{out}");
        // Must perform at most 1 retry (total 2 runs).
        assert_eq!(std::fs::read_to_string(&counter).unwrap().trim(), "2");
        assert!(out.contains("Not checked (0 tool reads)"), "{out}");
        assert!(out.ends_with("Observed: 0 tool calls"), "{out}");
        assert!(!out.contains("All is well"), "ungrounded claim must never leak: {out}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn tidy_mode_with_zero_tools_is_not_retried_and_keeps_json_with_footer() {
        let dir = scratch();
        let counter = dir.join("count");
        let bin = fake_claude(
            &dir,
            &format!(
                r#"cat >/dev/null
C=0
[ -f "{c}" ] && C=$(cat "{c}")
C=$((C + 1))
echo "$C" > "{c}"
cat <<'JSON'
{{"type":"result","subtype":"success","result":"{{\"ops\":[]}}"}}
JSON"#,
                c = counter.display()
            ),
        );
        let (ok, out) = run(spec(Some(&bin), "/tmp", RoutineMode::Tidy)).await;
        assert!(ok, "{out}");
        assert_eq!(std::fs::read_to_string(&counter).unwrap().trim(), "1");
        assert!(out.starts_with("{\"ops\":[]}"), "{out}");
        assert!(out.ends_with("Observed: 0 tool calls"), "{out}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn zero_read_study_retries_once_and_marks_not_checked_if_still_ungrounded() {
        let dir = scratch();
        let counter = dir.join("count");
        let bin = fake_claude(
            &dir,
            &format!(
                r#"cat >/dev/null
C=0
[ -f "{c}" ] && C=$(cat "{c}")
C=$((C + 1))
echo "$C" > "{c}"
cat <<'JSON'
{{"type":"result","subtype":"success","result":"{{\"brief\":\"Nothing new.\",\"lessons\":[]}}"}}
JSON"#,
                c = counter.display()
            ),
        );
        let (ok, out) = run(spec(Some(&bin), "/tmp", RoutineMode::Study)).await;
        assert!(ok, "{out}");
        assert_eq!(std::fs::read_to_string(&counter).unwrap().trim(), "2");
        assert!(out.contains("Not checked (0 tool reads)"), "{out}");
        assert!(out.ends_with("Observed: 0 tool calls"), "{out}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_missing_claude_is_a_clear_failure() {
        let (ok, out) = run(spec(None, "/tmp", RoutineMode::Tidy)).await;
        assert!(!ok);
        assert!(out.contains("claude is not installed"), "{out}");
    }

    #[tokio::test]
    async fn a_missing_working_directory_is_named() {
        let dir = scratch();
        let bin = fake_claude(&dir, "echo hi");
        let (ok, out) = run(spec(Some(&bin), "/definitely/not/here", RoutineMode::Tidy)).await;
        assert!(!ok);
        assert!(out.contains("working directory not found: /definitely/not/here"), "{out}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_failing_run_reports_the_stderr_tail() {
        let dir = scratch();
        let bin = fake_claude(&dir, "echo 'not logged in' >&2; exit 3");
        let (ok, out) = run(spec(Some(&bin), "/tmp", RoutineMode::Tidy)).await;
        assert!(!ok);
        assert!(out.contains("exit status: 3") && out.contains("not logged in"), "{out}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn long_output_is_cut_to_sixteen_kilobytes() {
        let dir = scratch();
        let bin = fake_claude(
            &dir,
            r#"printf '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Read"}]}}\n'
printf '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}\n'
printf '{"type":"result","subtype":"success","result":"'
head -c 40000 /dev/zero | tr '\0' 'x'
printf '"}\n'"#,
        );
        let (ok, out) = run(spec(Some(&bin), "/tmp", RoutineMode::Patrol)).await;
        assert!(ok, "{out}");
        assert!(
            out.len() < MAX_OUTPUT + 64
                && out.contains("output cut at 16 KB")
                && out.ends_with("Observed: 1 tool call (Read)"),
            "len={} tail={}",
            out.len(),
            &out[out.len().saturating_sub(120)..]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_run_past_the_timeout_is_stopped() {
        let dir = scratch();
        let bin = fake_claude(&dir, "sleep 30");
        let mut s = spec(Some(&bin), "/tmp", RoutineMode::Patrol);
        s.timeout = Duration::from_millis(300);
        let started = std::time::Instant::now();
        let (ok, out) = run(s).await;
        assert!(!ok && out.contains("timed out"), "{out}");
        assert!(started.elapsed() < Duration::from_secs(10));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
