//! Headless one-shot read-only Second Brain consultation (`HubToMachine::RunConsult`).
//!
//! Executes an independent heterogeneous strong model (`codex exec` or `claude -p`)
//! strictly in read-only, zero-tool, zero-MCP mode against a structured decision brief
//! and returns a compact `ConsultOutput` critique. Never silently downgrades reasoning
//! effort when falling back between engines.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use offdesk_protocol::{
    ConsultEffort, ConsultOutput, ConsultPreferredEntry, ConsultRequestPayload, ConsultStatus,
    RunAgent,
};
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// 5-minute ceiling to allow High / Xhigh reasoning without premature aborts.
pub const CONSULT_TIMEOUT: Duration = Duration::from_secs(300);

const MAX_STDOUT_BYTES: usize = 1024 * 1024;
const MAX_STDERR_BYTES: usize = 32 * 1024;
const MAX_STDERR_TAIL: usize = 1_500;
const MAX_EVIDENCE_BYTES: usize = 12 * 1024;

const OUTPUT_JSON_SCHEMA: &str = r#"{
  "type": "object",
  "additionalProperties": false,
  "required": ["recommendation", "reason", "blind_spots", "counterargument", "verification"],
  "properties": {
    "recommendation": {
      "type": "string",
      "description": "Clear, direct recommendation or verdict derived from first principles."
    },
    "reason": {
      "type": "string",
      "description": "Concise reasoning explaining why this recommendation dominates the alternatives."
    },
    "blind_spots": {
      "type": "array",
      "items": { "type": "string" },
      "description": "Key blind spots, hidden risks, edge cases, or unstated assumptions in the framing."
    },
    "counterargument": {
      "type": "string",
      "description": "Strongest steel-manned counterargument against your own recommendation."
    },
    "verification": {
      "type": "string",
      "description": "Concrete, minimal check or experiment to verify the recommendation before committing."
    }
  }
}"#;

#[derive(Debug, Clone)]
pub struct ConsultOutcome {
    pub status: ConsultStatus,
    pub result: Option<ConsultOutput>,
    pub skip_reason: Option<String>,
    pub error: Option<String>,
    pub engine: Option<RunAgent>,
    pub model: Option<String>,
    pub effort: Option<ConsultEffort>,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConsultCandidate {
    pub engine: RunAgent,
    pub model: Option<String>,
    pub binary: String,
}

#[derive(Debug)]
struct AttemptFailure {
    message: String,
    timed_out: bool,
}

struct AttemptSuccess {
    output: ConsultOutput,
    resolved_model: Option<String>,
}

/// Infer the underlying model family (`"claude"`, `"codex"`, `"gemini"`) so Second Brain
/// consultations always cross model families.
///
/// Inspects `model` first (important for multi-provider harnesses like Antigravity running
/// Claude vs Gemini), then falls back to `engine`.
pub fn infer_model_family(engine: Option<RunAgent>, model: Option<&str>) -> Option<&'static str> {
    if let Some(raw_model) = model.map(str::trim).filter(|m| !m.is_empty()) {
        let lower = raw_model.to_ascii_lowercase();
        let tokens: Vec<&str> = lower
            .split(|c: char| matches!(c, '/' | '-' | '_' | ':' | '.' | ' '))
            .filter(|t| !t.is_empty())
            .collect();

        if lower.contains("claude")
            || lower.contains("opus")
            || lower.contains("sonnet")
            || lower.contains("haiku")
        {
            return Some("claude");
        }
        if lower.contains("gpt")
            || lower.contains("codex")
            || lower.contains("openai")
            || tokens.iter().any(|t| matches!(*t, "o1" | "o3" | "o4"))
        {
            return Some("codex");
        }
        if lower.contains("gemini")
            || tokens
                .iter()
                .any(|t| matches!(*t, "neon" | "helium" | "carbon" | "hydrogen"))
        {
            return Some("gemini");
        }
    }

    match engine {
        Some(RunAgent::Claude) => Some("claude"),
        Some(RunAgent::Codex) => Some("codex"),
        Some(RunAgent::Antigravity) => Some("gemini"),
        Some(RunAgent::Other) | None => None,
    }
}

/// Build the ordered, deduplicated list of installed heterogeneous candidates for a
/// consultation request.
pub fn select_consult_candidates(
    preferred: &[ConsultPreferredEntry],
    caller_engine: Option<RunAgent>,
    caller_model: Option<&str>,
    allow_fallback: bool,
    installed_codex: Option<&str>,
    installed_claude: Option<&str>,
) -> Vec<ConsultCandidate> {
    let caller_family = infer_model_family(caller_engine, caller_model);
    let mut raw: Vec<(RunAgent, Option<String>)> = Vec::new();

    // 1. User-preferred entries whose model family differs from the caller (Codex / Claude V1).
    for entry in preferred {
        if !matches!(entry.engine, RunAgent::Codex | RunAgent::Claude) {
            continue;
        }
        let model = entry
            .model
            .as_deref()
            .map(str::trim)
            .filter(|m| !m.is_empty())
            .map(ToOwned::to_owned);
        let family = infer_model_family(Some(entry.engine), model.as_deref());
        if caller_family.is_some() && family == caller_family {
            continue;
        }
        raw.push((entry.engine, model));
    }

    // 2. Append automatic heterogeneous defaults when fallback is allowed or preferred is empty.
    if allow_fallback || preferred.is_empty() {
        let defaults: &[RunAgent] = match caller_family {
            Some("claude") => &[RunAgent::Codex],
            Some("codex") => &[RunAgent::Claude],
            Some("gemini") | None => &[RunAgent::Codex, RunAgent::Claude],
            Some(_) => &[RunAgent::Codex, RunAgent::Claude],
        };
        for &engine in defaults {
            raw.push((engine, None));
        }
    }

    // 3. Deduplicate by (engine, model) preserving order, and keep only installed binaries.
    let mut out: Vec<ConsultCandidate> = Vec::new();
    for (engine, model) in raw {
        if out
            .iter()
            .any(|existing| existing.engine == engine && existing.model == model)
        {
            continue;
        }
        let binary = match engine {
            RunAgent::Codex => installed_codex,
            RunAgent::Claude => installed_claude,
            _ => None,
        };
        if let Some(bin) = binary.map(str::trim).filter(|b| !b.is_empty()) {
            out.push(ConsultCandidate {
                engine,
                model,
                binary: bin.to_string(),
            });
        }
    }
    out
}

fn find_consult_binary(name: &str) -> Option<String> {
    crate::headless_agent::find_binary(name).or_else(|| {
        crate::agent_start::locate(name).map(|p| p.to_string_lossy().into_owned())
    })
}

fn truncate_utf8_bytes(s: &str, max_bytes: usize) -> (&str, bool) {
    if s.len() <= max_bytes {
        return (s, false);
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    (&s[..end], true)
}

/// Construct the structured, anchoring-free prompt for an independent consultation.
pub fn build_consult_prompt(payload: &ConsultRequestPayload) -> String {
    let mut out = String::new();
    out.push_str(
        "You are an independent senior technical advisor providing a Second Brain review.\n\
         Instructions:\n\
         - Reason strictly from first principles using ONLY the structured decision brief below.\n\
         - Do NOT assume any option or framing in the brief is correct; challenge hidden premises and avoid anchoring.\n\
         - You have no tools or codebase access; do not ask to run commands or read files.\n\
         - Be crisp, direct, and concrete. Avoid fluff.\n\
         - Return ONLY a compact JSON object matching this exact schema:\n\
           {\"recommendation\": string, \"reason\": string, \"blind_spots\": [string], \"counterargument\": string, \"verification\": string}\n",
    );

    let reason = payload.reason.trim();
    if !reason.is_empty() {
        out.push_str("\n## Why This Decision Matters\n");
        out.push_str(reason);
        out.push('\n');
    }

    out.push_str("\n## Decision Question\n");
    out.push_str(payload.question.trim());
    out.push('\n');

    if !payload.constraints.is_empty() {
        out.push_str("\n## Constraints\n");
        for item in &payload.constraints {
            let trimmed = item.trim();
            if !trimmed.is_empty() {
                out.push_str("- ");
                out.push_str(trimmed);
                out.push('\n');
            }
        }
    }

    if !payload.facts.is_empty() {
        out.push_str("\n## Known Facts\n");
        for item in &payload.facts {
            let trimmed = item.trim();
            if !trimmed.is_empty() {
                out.push_str("- ");
                out.push_str(trimmed);
                out.push('\n');
            }
        }
    }

    if !payload.options.is_empty() {
        out.push_str("\n## Candidate Options\n");
        for (idx, item) in payload.options.iter().enumerate() {
            let trimmed = item.trim();
            if !trimmed.is_empty() {
                out.push_str(&format!("{}. {}\n", idx + 1, trimmed));
            }
        }
    }

    if let Some(uncertainty) = payload
        .uncertainty
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        out.push_str("\n## Key Uncertainty\n");
        out.push_str(uncertainty);
        out.push('\n');
    }

    if let Some(evidence) = payload
        .evidence
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let (capped, truncated) = truncate_utf8_bytes(evidence, MAX_EVIDENCE_BYTES);
        out.push_str("\n## Evidence\n");
        out.push_str(capped);
        if truncated {
            out.push_str("\n...[evidence truncated at 12 KB]");
        }
        out.push('\n');
    }

    out.push_str("\nReturn ONLY the compact JSON object matching the required schema.\n");
    out
}

/// Build `codex exec` arguments for a one-shot read-only, zero-MCP consultation.
/// Preserves the exact requested reasoning effort (never downgraded).
pub fn build_codex_consult_args(
    schema_file: &Path,
    output_file: &Path,
    effort: ConsultEffort,
    model: Option<&str>,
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
    config("check_for_update_on_startup=false".to_string());

    let codex_effort = match effort {
        ConsultEffort::Medium => "medium",
        ConsultEffort::High => "high",
        ConsultEffort::Xhigh => "xhigh",
    };
    config(format!("model_reasoning_effort=\"{codex_effort}\""));

    if let Some(m) = model.map(str::trim).filter(|m| !m.is_empty()) {
        args.push("-m".to_string());
        args.push(m.to_string());
    }

    args.push("-".to_string());
    args
}

/// Build `claude -p` arguments for a one-shot read-only, zero-tool, zero-MCP consultation.
/// Preserves the exact requested reasoning effort (`Xhigh` -> `--effort max`, never downgraded).
pub fn build_claude_consult_args(
    settings_file: &Path,
    effort: ConsultEffort,
    model: Option<&str>,
) -> Vec<String> {
    let claude_effort = match effort {
        ConsultEffort::Medium => "medium",
        ConsultEffort::High => "high",
        ConsultEffort::Xhigh => "max",
    };

    let mut args = vec![
        "-p".to_string(),
        "--output-format".to_string(),
        "json".to_string(),
        "--json-schema".to_string(),
        OUTPUT_JSON_SCHEMA.to_string(),
        "--strict-mcp-config".to_string(),
        "--mcp-config".to_string(),
        r#"{"mcpServers":{}}"#.to_string(),
        "--tools".to_string(),
        String::new(),
        "--no-session-persistence".to_string(),
        "--setting-sources".to_string(),
        "user".to_string(),
        "--permission-mode".to_string(),
        "dontAsk".to_string(),
        "--settings".to_string(),
        settings_file.to_string_lossy().into_owned(),
        "--effort".to_string(),
        claude_effort.to_string(),
    ];

    if let Some(m) = model.map(str::trim).filter(|m| !m.is_empty()) {
        args.push("--model".to_string());
        args.push(m.to_string());
    }

    args
}

fn apply_consult_env(cmd: &mut tokio::process::Command) {
    cmd.env("OFFDESK_IN_CONSULT", "1")
        .env_remove("OFFDESK_TERMINAL_ID")
        .env_remove("OFFDESK_BOT_SESSION_ID")
        .env_remove("OFFDESK_EXTERNAL_REF")
        .env_remove("CLAUDECODE")
        .env_remove("CLAUDE_CODE_ENTRYPOINT");
}

fn sanitize_consult_output(mut output: ConsultOutput) -> Option<ConsultOutput> {
    output.recommendation = output.recommendation.trim().to_string();
    if output.recommendation.is_empty() {
        return None;
    }
    output.reason = output.reason.trim().to_string();
    output.blind_spots = output
        .blind_spots
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    output.counterargument = output.counterargument.trim().to_string();
    output.verification = output.verification.trim().to_string();
    Some(output)
}

fn parse_consult_json_str(raw: &str) -> Option<ConsultOutput> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(parsed) = serde_json::from_str::<ConsultOutput>(trimmed) {
        if let Some(clean) = sanitize_consult_output(parsed) {
            return Some(clean);
        }
    }

    // Strip markdown ```json ... ``` or ``` ... ``` fences if present.
    let stripped = if let Some(rest) = trimmed.strip_prefix("```") {
        let after_lang = rest
            .split_once('\n')
            .map(|(_, body)| body)
            .unwrap_or(rest)
            .trim();
        after_lang
            .strip_suffix("```")
            .map(str::trim)
            .unwrap_or(after_lang)
    } else {
        trimmed
    };

    if let Ok(parsed) = serde_json::from_str::<ConsultOutput>(stripped) {
        if let Some(clean) = sanitize_consult_output(parsed) {
            return Some(clean);
        }
    }

    // Extract first {...} object fallback.
    if let (Some(start), Some(end)) = (stripped.find('{'), stripped.rfind('}')) {
        if end > start {
            if let Ok(parsed) = serde_json::from_str::<ConsultOutput>(&stripped[start..=end]) {
                if let Some(clean) = sanitize_consult_output(parsed) {
                    return Some(clean);
                }
            }
        }
    }
    None
}

fn extract_claude_envelope_model(val: &Value) -> Option<String> {
    if let Some(model) = val
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Some(model.to_string());
    }
    if let Some(usage) = val.get("modelUsage").and_then(Value::as_object) {
        if let Some(first_key) = usage.keys().next().map(|s| s.trim()).filter(|s| !s.is_empty()) {
            return Some(first_key.to_string());
        }
    }
    None
}

/// Parse `ConsultOutput` from direct JSON, fenced JSON, or a Claude `--output-format json`
/// structured-output envelope.
pub fn parse_consult_output(raw: &str) -> Result<ConsultOutput, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("consult model returned empty output".into());
    }

    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        if let Some(so) = val.get("structured_output") {
            if let Ok(parsed) = serde_json::from_value::<ConsultOutput>(so.clone()) {
                if let Some(clean) = sanitize_consult_output(parsed) {
                    return Ok(clean);
                }
            }
        }
        if let Some(res_str) = val.get("result").and_then(Value::as_str) {
            if let Some(parsed) = parse_consult_json_str(res_str) {
                return Ok(parsed);
            }
            if val.get("is_error").and_then(Value::as_bool) == Some(true)
                && !res_str.trim().is_empty()
            {
                return Err(res_str.trim().to_string());
            }
        }
        if let Ok(parsed) = serde_json::from_value::<ConsultOutput>(val.clone()) {
            if let Some(clean) = sanitize_consult_output(parsed) {
                return Ok(clean);
            }
        }
        if let Some(subtype) = val.get("subtype").and_then(Value::as_str) {
            if subtype == "error_max_turns" {
                return Err("consult model hit max turns before producing structured output".into());
            }
        }
        if let Some(err) = val.get("error").and_then(Value::as_str) {
            return Err(err.to_string());
        }
    }

    parse_consult_json_str(trimmed).ok_or_else(|| {
        let preview: String = trimmed.chars().take(240).collect();
        format!("could not parse structured consult output: {preview}")
    })
}

/// Returns `true` when an error indicates the CLI is not logged in, lacks an active
/// subscription/billing plan, or has exhausted quota/rate limits.
pub fn is_unavailable_subscription_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    const PATTERNS: &[&str] = &[
        "not logged in",
        "please log in",
        "login required",
        "codex login",
        "claude login",
        "claude auth",
        "authentication failed",
        "authentication_error",
        "auth required",
        "unauthenticated",
        "unauthorized",
        "invalid api key",
        "invalid_api_key",
        "missing api key",
        "api key not found",
        "no api key",
        "token expired",
        "expired token",
        "refresh token",
        "oauth",
        "sign in",
        "signed out",
        "no credentials",
        "missing credentials",
        "subscription",
        "no active plan",
        "upgrade your plan",
        "credit balance",
        "insufficient_quota",
        "quota exceeded",
        "billing",
        "payment required",
        "usage limit",
        "rate limit",
        "rate_limit",
        "too many requests",
        "http 401",
        "status 401",
        "401 unauthorized",
        "http 402",
        "status 402",
        "http 429",
        "status 429",
    ];
    PATTERNS.iter().any(|p| lower.contains(p))
}

/// Returns `true` when an error indicates the requested model does not exist or is not
/// enabled for the account.
pub fn is_model_not_found_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    const PATTERNS: &[&str] = &[
        "model_not_found",
        "model not found",
        "does not exist",
        "unknown model",
        "invalid model",
        "unsupported model",
        "not supported",
        "no access to model",
        "model is not available",
    ];
    PATTERNS.iter().any(|p| lower.contains(p))
}

fn stderr_tail(bytes: &[u8]) -> String {
    let stderr = String::from_utf8_lossy(bytes);
    stderr
        .chars()
        .rev()
        .take(MAX_STDERR_TAIL)
        .collect::<String>()
        .chars()
        .rev()
        .collect::<String>()
        .trim()
        .to_string()
}

fn effective_work_dir(tmp_dir: &Path) -> PathBuf {
    // Run inside the isolated temp directory so no repository CLAUDE.md, AGENTS.md,
    // or project-level config can bleed into an independent first-principles consult.
    tmp_dir.to_path_buf()
}

async fn run_codex_once(
    binary: &str,
    tmp_dir: &Path,
    prompt: &str,
    effort: ConsultEffort,
    model: Option<&str>,
) -> Result<AttemptSuccess, AttemptFailure> {
    let schema_file = tmp_dir.join("consult-schema.json");
    let output_file = tmp_dir.join("consult-last-message.json");
    if let Err(e) = std::fs::write(&schema_file, OUTPUT_JSON_SCHEMA) {
        return Err(AttemptFailure {
            message: format!("failed to write codex schema file: {e}"),
            timed_out: false,
        });
    }

    let args = build_codex_consult_args(
        &schema_file,
        &output_file,
        effort,
        model,
        &crate::mcp_servers::codex_mcp_server_names(),
    );

    let mut cmd = crate::agent_launch::agent_command(binary);
    cmd.args(&args)
        .current_dir(effective_work_dir(tmp_dir))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    apply_consult_env(&mut cmd);

    let mut child = cmd.spawn().map_err(|e| AttemptFailure {
        message: format!("failed to spawn codex CLI: {e}"),
        timed_out: false,
    })?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(prompt.as_bytes()).await;
        let _ = stdin.shutdown().await;
    }

    let mut stdout_handle = child.stdout.take();
    let mut stderr_handle = child.stderr.take();

    let wait_res = tokio::time::timeout(CONSULT_TIMEOUT, async {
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
                    let _ = e
                        .take(MAX_STDERR_BYTES as u64)
                        .read_to_end(&mut stderr_buf)
                        .await;
                }
            }
        );
        (status, stdout_buf, stderr_buf)
    })
    .await;

    match wait_res {
        Err(_) => {
            let _ = child.kill().await;
            Err(AttemptFailure {
                message: format!("codex consult timed out after {}s", CONSULT_TIMEOUT.as_secs()),
                timed_out: true,
            })
        }
        Ok((status_res, stdout_buf, stderr_buf)) => {
            let status = status_res.map_err(|e| AttemptFailure {
                message: format!("wait failed: {e}"),
                timed_out: false,
            })?;
            if let Ok(content) = std::fs::read_to_string(&output_file) {
                if let Ok(parsed) = parse_consult_output(&content) {
                    return Ok(AttemptSuccess {
                        output: parsed,
                        resolved_model: model.map(ToOwned::to_owned),
                    });
                }
            }
            let stdout = String::from_utf8_lossy(&stdout_buf);
            if status.success() {
                if let Ok(parsed) = parse_consult_output(&stdout) {
                    return Ok(AttemptSuccess {
                        output: parsed,
                        resolved_model: model.map(ToOwned::to_owned),
                    });
                }
            }
            let tail = stderr_tail(&stderr_buf);
            let detail = if tail.is_empty() {
                let preview: String = stdout.trim().chars().take(400).collect();
                preview
            } else {
                tail
            };
            Err(AttemptFailure {
                message: format!(
                    "codex exited with {}: {}",
                    status.code().unwrap_or(-1),
                    detail
                ),
                timed_out: false,
            })
        }
    }
}

async fn run_claude_once(
    binary: &str,
    tmp_dir: &Path,
    prompt: &str,
    effort: ConsultEffort,
    model: Option<&str>,
) -> Result<AttemptSuccess, AttemptFailure> {
    let settings_file = tmp_dir.join("consult-settings.json");
    if let Err(e) = std::fs::write(&settings_file, r#"{"disableAllHooks":true}"#) {
        return Err(AttemptFailure {
            message: format!("failed to write claude settings file: {e}"),
            timed_out: false,
        });
    }

    let args = build_claude_consult_args(&settings_file, effort, model);

    let mut cmd = crate::agent_launch::agent_command(binary);
    cmd.args(&args)
        .current_dir(effective_work_dir(tmp_dir))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    apply_consult_env(&mut cmd);

    let mut child = cmd.spawn().map_err(|e| AttemptFailure {
        message: format!("failed to spawn claude CLI: {e}"),
        timed_out: false,
    })?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(prompt.as_bytes()).await;
        let _ = stdin.shutdown().await;
    }

    let mut stdout_handle = child.stdout.take();
    let mut stderr_handle = child.stderr.take();

    let wait_res = tokio::time::timeout(CONSULT_TIMEOUT, async {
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
                    let _ = e
                        .take(MAX_STDERR_BYTES as u64)
                        .read_to_end(&mut stderr_buf)
                        .await;
                }
            }
        );
        (status, stdout_buf, stderr_buf)
    })
    .await;

    match wait_res {
        Err(_) => {
            let _ = child.kill().await;
            Err(AttemptFailure {
                message: format!(
                    "claude consult timed out after {}s",
                    CONSULT_TIMEOUT.as_secs()
                ),
                timed_out: true,
            })
        }
        Ok((status_res, stdout_buf, stderr_buf)) => {
            let status = status_res.map_err(|e| AttemptFailure {
                message: format!("wait failed: {e}"),
                timed_out: false,
            })?;
            let stdout = String::from_utf8_lossy(&stdout_buf);
            let envelope_model = serde_json::from_str::<Value>(stdout.trim())
                .ok()
                .and_then(|v| extract_claude_envelope_model(&v));

            if let Ok(parsed) = parse_consult_output(&stdout) {
                return Ok(AttemptSuccess {
                    output: parsed,
                    resolved_model: model
                        .map(ToOwned::to_owned)
                        .or(envelope_model),
                });
            }

            let parse_err = parse_consult_output(&stdout).err();
            let tail = stderr_tail(&stderr_buf);
            let detail = if !tail.is_empty() {
                tail
            } else if let Some(pe) = parse_err {
                pe
            } else {
                stdout.trim().chars().take(400).collect()
            };
            Err(AttemptFailure {
                message: format!(
                    "claude exited with {}: {}",
                    status.code().unwrap_or(-1),
                    detail
                ),
                timed_out: false,
            })
        }
    }
}

async fn run_candidate(
    candidate: &ConsultCandidate,
    tmp_dir: &Path,
    prompt: &str,
    effort: ConsultEffort,
) -> Result<AttemptSuccess, AttemptFailure> {
    match candidate.engine {
        RunAgent::Codex => {
            run_codex_once(
                &candidate.binary,
                tmp_dir,
                prompt,
                effort,
                candidate.model.as_deref(),
            )
            .await
        }
        RunAgent::Claude => {
            run_claude_once(
                &candidate.binary,
                tmp_dir,
                prompt,
                effort,
                candidate.model.as_deref(),
            )
            .await
        }
        other => Err(AttemptFailure {
            message: format!("unsupported consult engine: {other:?}"),
            timed_out: false,
        }),
    }
}

/// Execute a one-shot read-only heterogeneous Second Brain consultation.
pub async fn run(payload: &ConsultRequestPayload) -> ConsultOutcome {
    let started = Instant::now();
    let installed_codex = find_consult_binary("codex");
    let installed_claude = find_consult_binary("claude");

    let candidates = select_consult_candidates(
        &payload.preferred,
        payload.caller_engine,
        payload.caller_model.as_deref(),
        payload.allow_fallback,
        installed_codex.as_deref(),
        installed_claude.as_deref(),
    );

    if candidates.is_empty() {
        return ConsultOutcome {
            status: ConsultStatus::Skipped,
            result: None,
            skip_reason: Some(
                "No eligible heterogeneous model CLI installed on this machine".into(),
            ),
            error: None,
            engine: None,
            model: None,
            effort: Some(payload.effort),
            duration_ms: started.elapsed().as_millis() as u64,
        };
    }

    let prompt = build_consult_prompt(payload);
    let max_attempts = if payload.allow_fallback {
        std::cmp::min(2, candidates.len())
    } else {
        1
    };

    let mut last_engine = None;
    let mut last_model = None;
    let mut last_error = String::new();
    let mut all_subscription_unavailable = true;

    for (idx, candidate) in candidates.iter().take(max_attempts).enumerate() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "offdesk-consult-{}-{}",
            uuid::Uuid::new_v4(),
            idx
        ));
        let _ = std::fs::create_dir_all(&tmp_dir);

        tracing::info!(
            attempt = idx + 1,
            engine = ?candidate.engine,
            model = ?candidate.model,
            effort = ?payload.effort,
            caller_engine = ?payload.caller_engine,
            caller_model = ?payload.caller_model,
            "consult: starting heterogeneous second-brain consultation"
        );

        let attempt = run_candidate(candidate, &tmp_dir, &prompt, payload.effort).await;
        let _ = std::fs::remove_dir_all(&tmp_dir);

        match attempt {
            Ok(success) => {
                let duration_ms = started.elapsed().as_millis() as u64;
                tracing::info!(
                    engine = ?candidate.engine,
                    model = ?success.resolved_model,
                    effort = ?payload.effort,
                    duration_ms,
                    "consult: completed second-brain consultation"
                );
                return ConsultOutcome {
                    status: ConsultStatus::Completed,
                    result: Some(success.output),
                    skip_reason: None,
                    error: None,
                    engine: Some(candidate.engine),
                    model: success.resolved_model,
                    effort: Some(payload.effort),
                    duration_ms,
                };
            }
            Err(failure) => {
                let is_sub_err =
                    !failure.timed_out && is_unavailable_subscription_error(&failure.message);
                let is_model_err =
                    !failure.timed_out && is_model_not_found_error(&failure.message);
                if !is_sub_err {
                    all_subscription_unavailable = false;
                }

                last_engine = Some(candidate.engine);
                last_model = candidate.model.clone();
                last_error = failure.message.clone();

                tracing::warn!(
                    attempt = idx + 1,
                    engine = ?candidate.engine,
                    model = ?candidate.model,
                    timed_out = failure.timed_out,
                    is_sub_err,
                    is_model_err,
                    error = %failure.message,
                    "consult: candidate attempt failed"
                );

                let can_retry = payload.allow_fallback
                    && idx + 1 < max_attempts
                    && !failure.timed_out
                    && (is_sub_err || is_model_err);
                if !can_retry {
                    break;
                }
            }
        }
    }

    let duration_ms = started.elapsed().as_millis() as u64;
    if all_subscription_unavailable {
        ConsultOutcome {
            status: ConsultStatus::Skipped,
            result: None,
            skip_reason: Some(format!(
                "Heterogeneous consult CLI unavailable (login/subscription/quota): {last_error}"
            )),
            error: None,
            engine: last_engine,
            model: last_model,
            effort: Some(payload.effort),
            duration_ms,
        }
    } else {
        ConsultOutcome {
            status: ConsultStatus::Failed,
            result: None,
            skip_reason: None,
            error: Some(last_error),
            engine: last_engine,
            model: last_model,
            effort: Some(payload.effort),
            duration_ms,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn infer_model_family_checks_model_before_engine() {
        // Antigravity running Claude vs Gemini models
        assert_eq!(
            infer_model_family(Some(RunAgent::Antigravity), Some("claude-opus-4-6")),
            Some("claude")
        );
        assert_eq!(
            infer_model_family(Some(RunAgent::Antigravity), Some("sonnet")),
            Some("claude")
        );
        assert_eq!(
            infer_model_family(Some(RunAgent::Antigravity), Some("gemini-4-neon-high")),
            Some("gemini")
        );
        assert_eq!(
            infer_model_family(Some(RunAgent::Antigravity), Some("neon")),
            Some("gemini")
        );
        assert_eq!(
            infer_model_family(Some(RunAgent::Antigravity), Some("helium")),
            Some("gemini")
        );
        assert_eq!(
            infer_model_family(Some(RunAgent::Antigravity), Some("carbon")),
            Some("gemini")
        );
        assert_eq!(
            infer_model_family(Some(RunAgent::Antigravity), Some("hydrogen")),
            Some("gemini")
        );
        assert_eq!(
            infer_model_family(Some(RunAgent::Antigravity), None),
            Some("gemini")
        );

        // OpenAI / Codex models
        assert_eq!(
            infer_model_family(None, Some("gpt-5.4")),
            Some("codex")
        );
        assert_eq!(
            infer_model_family(None, Some("o3-pro")),
            Some("codex")
        );
        assert_eq!(
            infer_model_family(None, Some("openai/o4-mini")),
            Some("codex")
        );
        assert_eq!(
            infer_model_family(None, Some("o1")),
            Some("codex")
        );
        assert_eq!(
            infer_model_family(Some(RunAgent::Codex), None),
            Some("codex")
        );

        // Claude fallback and unknown
        assert_eq!(
            infer_model_family(Some(RunAgent::Claude), Some("haiku")),
            Some("claude")
        );
        assert_eq!(
            infer_model_family(Some(RunAgent::Claude), None),
            Some("claude")
        );
        assert_eq!(infer_model_family(Some(RunAgent::Other), None), None);
        assert_eq!(infer_model_family(None, Some("   ")), None);
    }

    #[test]
    fn select_consult_candidates_enforces_heterogeneity_order_and_fallback() {
        // Claude caller -> skips Claude preferred entries, picks Codex
        let preferred = vec![
            ConsultPreferredEntry {
                engine: RunAgent::Claude,
                model: Some("opus".into()),
            },
            ConsultPreferredEntry {
                engine: RunAgent::Codex,
                model: Some("gpt-5.4".into()),
            },
        ];
        let got = select_consult_candidates(
            &preferred,
            Some(RunAgent::Claude),
            Some("claude-opus-4-6"),
            true,
            Some("/usr/bin/codex"),
            Some("/usr/bin/claude"),
        );
        assert_eq!(
            got,
            vec![
                ConsultCandidate {
                    engine: RunAgent::Codex,
                    model: Some("gpt-5.4".into()),
                    binary: "/usr/bin/codex".into(),
                },
                ConsultCandidate {
                    engine: RunAgent::Codex,
                    model: None,
                    binary: "/usr/bin/codex".into(),
                },
            ]
        );

        // Codex caller with empty preferred -> defaults to Claude
        let got = select_consult_candidates(
            &[],
            Some(RunAgent::Codex),
            Some("gpt-5.4"),
            true,
            Some("/usr/bin/codex"),
            Some("/usr/bin/claude"),
        );
        assert_eq!(
            got,
            vec![ConsultCandidate {
                engine: RunAgent::Claude,
                model: None,
                binary: "/usr/bin/claude".into(),
            }]
        );

        // Antigravity running Gemini -> defaults to [Codex, Claude]
        let got = select_consult_candidates(
            &[],
            Some(RunAgent::Antigravity),
            Some("gemini-4-neon"),
            true,
            Some("/usr/bin/codex"),
            Some("/usr/bin/claude"),
        );
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].engine, RunAgent::Codex);
        assert_eq!(got[1].engine, RunAgent::Claude);

        // Antigravity running Claude -> excludes Claude, defaults to [Codex]
        let got = select_consult_candidates(
            &[],
            Some(RunAgent::Antigravity),
            Some("claude-sonnet-4-6"),
            true,
            Some("/usr/bin/codex"),
            Some("/usr/bin/claude"),
        );
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].engine, RunAgent::Codex);

        // Fallback disabled with only same-family preferred -> empty (triggers Skipped)
        let same_only = vec![ConsultPreferredEntry {
            engine: RunAgent::Claude,
            model: Some("opus".into()),
        }];
        let got = select_consult_candidates(
            &same_only,
            Some(RunAgent::Claude),
            None,
            false,
            Some("/usr/bin/codex"),
            Some("/usr/bin/claude"),
        );
        assert!(got.is_empty());

        // Fallback disabled with missing preferred binary -> empty (no silent fallback)
        let codex_only = vec![ConsultPreferredEntry {
            engine: RunAgent::Codex,
            model: Some("gpt-5.4".into()),
        }];
        let got = select_consult_candidates(
            &codex_only,
            Some(RunAgent::Antigravity),
            Some("gemini-2.5-pro"),
            false,
            None,
            Some("/usr/bin/claude"),
        );
        assert!(got.is_empty());

        // Deduplicates duplicate (engine, model) entries while preserving order
        let dupes = vec![
            ConsultPreferredEntry {
                engine: RunAgent::Codex,
                model: None,
            },
            ConsultPreferredEntry {
                engine: RunAgent::Codex,
                model: Some("   ".into()),
            },
        ];
        let got = select_consult_candidates(
            &dupes,
            Some(RunAgent::Claude),
            None,
            true,
            Some("/usr/bin/codex"),
            Some("/usr/bin/claude"),
        );
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].engine, RunAgent::Codex);
        assert_eq!(got[0].model, None);
    }

    #[test]
    fn build_codex_consult_args_preserves_effort_and_disables_mcp_and_writes() {
        let servers = vec![
            "zalify".to_string(),
            "computer-use".to_string(),
            "invalid.dotted".to_string(),
        ];
        let args = build_codex_consult_args(
            Path::new("/tmp/schema.json"),
            Path::new("/tmp/out.json"),
            ConsultEffort::Xhigh,
            Some("gpt-5.4"),
            &servers,
        );

        assert_eq!(args[0], "exec");
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--sandbox" && w[1] == "read-only"));
        assert!(args.iter().any(|a| a == "--skip-git-repo-check"));
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--output-schema" && w[1] == "/tmp/schema.json"));
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--output-last-message" && w[1] == "/tmp/out.json"));
        assert!(args
            .windows(2)
            .any(|w| w[0] == "-m" && w[1] == "gpt-5.4"));
        assert_eq!(args.last().map(String::as_str), Some("-"));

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
                "check_for_update_on_startup=false",
                "model_reasoning_effort=\"xhigh\"",
            ]
        );

        let high_args = build_codex_consult_args(
            Path::new("/s.json"),
            Path::new("/o.json"),
            ConsultEffort::High,
            None,
            &[],
        );
        assert!(high_args
            .windows(2)
            .any(|w| w[0] == "-c" && w[1] == "model_reasoning_effort=\"high\""));
        assert!(!high_args.iter().any(|a| a == "-m"));

        let med_args = build_codex_consult_args(
            Path::new("/s.json"),
            Path::new("/o.json"),
            ConsultEffort::Medium,
            None,
            &[],
        );
        assert!(med_args
            .windows(2)
            .any(|w| w[0] == "-c" && w[1] == "model_reasoning_effort=\"medium\""));
    }

    #[test]
    fn build_claude_consult_args_preserves_effort_and_disables_tools_and_mcp() {
        let settings = Path::new("/tmp/settings.json");

        let xhigh_args =
            build_claude_consult_args(settings, ConsultEffort::Xhigh, Some("claude-opus-4-6"));
        assert_eq!(xhigh_args[0], "-p");
        assert!(xhigh_args
            .windows(2)
            .any(|w| w[0] == "--output-format" && w[1] == "json"));
        assert!(xhigh_args.iter().any(|a| a == "--json-schema"));
        assert!(xhigh_args.iter().any(|a| a == "--strict-mcp-config"));
        assert!(xhigh_args
            .windows(2)
            .any(|w| w[0] == "--mcp-config" && w[1] == r#"{"mcpServers":{}}"#));
        assert!(xhigh_args
            .windows(2)
            .any(|w| w[0] == "--tools" && w[1].is_empty()));
        assert!(xhigh_args.iter().any(|a| a == "--no-session-persistence"));
        assert!(xhigh_args
            .windows(2)
            .any(|w| w[0] == "--setting-sources" && w[1] == "user"));
        assert!(xhigh_args
            .windows(2)
            .any(|w| w[0] == "--effort" && w[1] == "max"));
        assert!(xhigh_args
            .windows(2)
            .any(|w| w[0] == "--model" && w[1] == "claude-opus-4-6"));

        let high_args = build_claude_consult_args(settings, ConsultEffort::High, None);
        assert!(high_args
            .windows(2)
            .any(|w| w[0] == "--effort" && w[1] == "high"));
        assert!(!high_args.iter().any(|a| a == "--model"));

        let med_args = build_claude_consult_args(settings, ConsultEffort::Medium, None);
        assert!(med_args
            .windows(2)
            .any(|w| w[0] == "--effort" && w[1] == "medium"));
    }

    #[test]
    fn parse_consult_output_handles_direct_fenced_and_claude_envelope() {
        // 1. Direct JSON
        let direct = r#"{
            "recommendation": "Use an append-only ledger table",
            "reason": "Eliminates update race conditions",
            "blind_spots": ["  Compaction needed  ", ""],
            "counterargument": "Higher read latency without snapshots",
            "verification": "Benchmark 100k rows with SQLite WAL"
        }"#;
        let parsed = parse_consult_output(direct).unwrap();
        assert_eq!(parsed.recommendation, "Use an append-only ledger table");
        assert_eq!(parsed.blind_spots, vec!["Compaction needed"]);

        // 2. Markdown fenced JSON
        let fenced = "Here is my judgment:\n```json\n{\n  \"recommendation\": \"Ship option B\",\n  \"reason\": \"Lower blast radius\",\n  \"blind_spots\": [\"Migration window\"],\n  \"counterargument\": \"Slightly more code\",\n  \"verification\": \"Canary 5% traffic\"\n}\n```";
        let parsed = parse_consult_output(fenced).unwrap();
        assert_eq!(parsed.recommendation, "Ship option B");
        assert_eq!(parsed.verification, "Canary 5% traffic");

        // 3. Claude structured_output envelope
        let envelope = r#"{
            "type": "result",
            "subtype": "success",
            "structured_output": {
                "recommendation": "Keep protocol additive",
                "reason": "Old nodes stay compatible",
                "blind_spots": ["Capability negotiation lag"],
                "counterargument": "Carries legacy fields longer",
                "verification": "Test old node against new hub"
            }
        }"#;
        let parsed = parse_consult_output(envelope).unwrap();
        assert_eq!(parsed.recommendation, "Keep protocol additive");
        assert_eq!(parsed.blind_spots, vec!["Capability negotiation lag"]);

        // 4. Claude result-string envelope with fenced JSON
        let result_str_envelope = r#"{
            "type": "result",
            "result": "```json\n{\"recommendation\":\"Use WAL\",\"reason\":\"Safe concurrency\",\"blind_spots\":[],\"counterargument\":\"Extra -wal file\",\"verification\":\"Run concurrent writes\"}\n```"
        }"#;
        let parsed = parse_consult_output(result_str_envelope).unwrap();
        assert_eq!(parsed.recommendation, "Use WAL");

        // 5. Empty or error output fails cleanly
        assert!(parse_consult_output("").is_err());
        assert!(
            parse_consult_output(r#"{"type":"result","is_error":true,"result":"Not logged in"}"#)
                .is_err()
        );
    }

    #[test]
    fn subscription_error_classifier_detects_auth_quota_and_ignores_generic_errors() {
        assert!(is_unavailable_subscription_error(
            "Error: Not logged in. Please run `codex login`."
        ));
        assert!(is_unavailable_subscription_error(
            "API Error: 401 Unauthorized - invalid_api_key"
        ));
        assert!(is_unavailable_subscription_error(
            "Your credit balance is too low to access the Anthropic API"
        ));
        assert!(is_unavailable_subscription_error(
            "insufficient_quota: You exceeded your current quota"
        ));
        assert!(is_unavailable_subscription_error(
            "OAuth token expired, please sign in again"
        ));
        assert!(is_unavailable_subscription_error(
            "No active plan / subscription required"
        ));
        assert!(is_unavailable_subscription_error(
            "Rate limit exceeded (HTTP 429)"
        ));

        // Generic failures / timeouts / parse errors are NOT subscription errors
        assert!(!is_unavailable_subscription_error(
            "codex consult timed out after 300s"
        ));
        assert!(!is_unavailable_subscription_error(
            "could not parse structured consult output"
        ));
        assert!(!is_unavailable_subscription_error(
            "failed to spawn codex CLI: Permission denied"
        ));
    }

    #[test]
    fn build_consult_prompt_caps_evidence_at_12kb_safely() {
        let big_evidence = "证".repeat(6_000); // 18,000 UTF-8 bytes
        let payload = ConsultRequestPayload {
            cwd: "/tmp".into(),
            reason: "Architectural choice".into(),
            question: "Should we shard by tenant or region?".into(),
            constraints: vec!["Single binary deployment".into()],
            facts: vec!["10k active tenants".into()],
            options: vec!["Tenant shard".into(), "Region shard".into()],
            uncertainty: Some("Cross-region latency".into()),
            evidence: Some(big_evidence),
            caller_engine: Some(RunAgent::Claude),
            caller_model: Some("claude-opus-4-6".into()),
            preferred: vec![],
            effort: ConsultEffort::High,
            allow_fallback: true,
        };
        let prompt = build_consult_prompt(&payload);
        assert!(prompt.contains("first principles"));
        assert!(prompt.contains("Should we shard by tenant or region?"));
        assert!(prompt.contains("[evidence truncated at 12 KB]"));
        assert!(prompt.len() < 15_000);
    }
}
