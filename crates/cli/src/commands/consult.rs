//! `offdesk consult ...`: Built-in Second Brain independent heterogeneous-model consultation CLI.
//!
//! Invokes the hub's `/api/consult` endpoints (which dispatch a one-shot, read-only consultation
//! to a heterogeneous strong model on an online node without silently downgrading effort).
//!
//! Works inside a Bot terminal (`$OFFDESK_TERMINAL_ID` / `$OFFDESK_BOT_SESSION_ID`) and from
//! an owner terminal. Never nests when `$OFFDESK_IN_CONSULT=1`.

use std::io::Read;
use std::time::Duration;

use chrono::{DateTime, Utc};
use clap::{Args, Subcommand};
use offdesk_protocol::{
    ConsultEffort, ConsultMode, ConsultOutput, ConsultPreferredEntry, ConsultSensitivity,
    ConsultStatus, RunAgent, SecondBrainConfig,
};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::client::{HubClient, BOT_SESSION_ID_HEADER, IN_CONSULT_HEADER, TERMINAL_ID_HEADER};
use crate::commands::terminal_bots::{terminal_id_from_env, urlencode};
use crate::CliError;

/// Long HTTP timeout for `POST /api/consult` because `high`/`xhigh` reasoning can take 1–4 minutes.
pub const CONSULT_HTTP_TIMEOUT: Duration = Duration::from_secs(320);

pub const VALID_REASONS: &[&str] = &[
    "plan",
    "architecture",
    "tradeoff",
    "stuck",
    "high_risk",
    "review",
    "user_request",
];

pub const VALID_EFFORTS: &[&str] = &["medium", "high", "xhigh"];

pub const VALID_ENGINES: &[&str] = &["claude", "codex", "antigravity"];

pub const VALID_MODES: &[&str] = &["auto", "manual", "off"];

pub const VALID_SENSITIVITIES: &[&str] = &["proactive", "balanced", "conservative"];

const NESTED_SKIP_REASON: &str = "nested consult disabled";

// --- validators -------------------------------------------------------------------------

/// Validate and normalize `--reason` against the hub's allowed trigger reasons.
pub fn validate_reason(raw: &str) -> Result<String, CliError> {
    let normalized = raw.trim().to_ascii_lowercase();
    if VALID_REASONS.contains(&normalized.as_str()) {
        Ok(normalized)
    } else {
        Err(CliError::Usage(format!(
            "invalid --reason '{}': expected one of {}",
            raw.trim(),
            VALID_REASONS.join(", ")
        )))
    }
}

/// Validate and parse `--effort` (`medium`, `high`, or `xhigh`).
pub fn validate_effort(raw: &str) -> Result<ConsultEffort, CliError> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "medium" => Ok(ConsultEffort::Medium),
        "high" => Ok(ConsultEffort::High),
        "xhigh" => Ok(ConsultEffort::Xhigh),
        _ => Err(CliError::Usage(format!(
            "invalid --effort '{}': expected one of {}",
            raw.trim(),
            VALID_EFFORTS.join(", ")
        ))),
    }
}

/// Validate and parse `--engine` (`claude`, `codex`, or `antigravity`).
pub fn validate_engine(raw: &str) -> Result<RunAgent, CliError> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "claude" => Ok(RunAgent::Claude),
        "codex" => Ok(RunAgent::Codex),
        "antigravity" => Ok(RunAgent::Antigravity),
        _ => Err(CliError::Usage(format!(
            "invalid --engine '{}': expected one of {}",
            raw.trim(),
            VALID_ENGINES.join(", ")
        ))),
    }
}

/// Validate and parse `--mode` (`auto`, `manual`, or `off`).
pub fn validate_mode(raw: &str) -> Result<ConsultMode, CliError> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "auto" => Ok(ConsultMode::Auto),
        "manual" => Ok(ConsultMode::Manual),
        "off" => Ok(ConsultMode::Off),
        _ => Err(CliError::Usage(format!(
            "invalid --mode '{}': expected one of {}",
            raw.trim(),
            VALID_MODES.join(", ")
        ))),
    }
}

/// Validate and parse `--sensitivity` (`proactive`, `balanced`, or `conservative`).
pub fn validate_sensitivity(raw: &str) -> Result<ConsultSensitivity, CliError> {
    ConsultSensitivity::parse_str(raw).ok_or_else(|| {
        CliError::Usage(format!(
            "invalid --sensitivity '{}': expected one of {}",
            raw.trim(),
            VALID_SENSITIVITIES.join(", ")
        ))
    })
}

/// Parse a `--prefer` spec such as `codex:gpt-6.3-astra,claude` or `auto` (clears list).
pub fn parse_prefer_spec(raw: &str) -> Result<Vec<ConsultPreferredEntry>, CliError> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("auto")
        || trimmed.eq_ignore_ascii_case("none")
    {
        return Ok(Vec::new());
    }

    let mut entries = Vec::new();
    for segment in trimmed.split(',') {
        let part = segment.trim();
        if part.is_empty() {
            return Err(CliError::Usage(format!(
                "invalid --prefer spec '{}': empty entry between commas",
                raw.trim()
            )));
        }
        let (engine_raw, model) = match part.split_once(':') {
            Some((eng, mdl)) => {
                let mdl = mdl.trim();
                if mdl.is_empty() {
                    return Err(CliError::Usage(format!(
                        "invalid --prefer entry '{part}': model name cannot be empty after ':'"
                    )));
                }
                (eng.trim(), Some(mdl.to_string()))
            }
            None => (part, None),
        };
        let engine = validate_engine(engine_raw).map_err(|_| {
            CliError::Usage(format!(
                "invalid engine '{engine_raw}' in --prefer '{part}': expected one of {}",
                VALID_ENGINES.join(", ")
            ))
        })?;
        entries.push(ConsultPreferredEntry { engine, model });
    }
    Ok(entries)
}

fn parse_reason_arg(raw: &str) -> Result<String, String> {
    validate_reason(raw).map_err(|e| e.to_string())
}

fn parse_effort_arg(raw: &str) -> Result<String, String> {
    validate_effort(raw)
        .map(|e| e.as_str().to_string())
        .map_err(|e| e.to_string())
}

fn parse_engine_arg(raw: &str) -> Result<String, String> {
    validate_engine(raw)
        .map(|e| e.as_str().to_string())
        .map_err(|e| e.to_string())
}

fn parse_mode_arg(raw: &str) -> Result<String, String> {
    validate_mode(raw)
        .map(|m| mode_as_str(m).to_string())
        .map_err(|e| e.to_string())
}

fn parse_sensitivity_arg(raw: &str) -> Result<String, String> {
    validate_sensitivity(raw)
        .map(|s| s.as_str().to_string())
        .map_err(|e| e.to_string())
}

fn mode_as_str(mode: ConsultMode) -> &'static str {
    match mode {
        ConsultMode::Auto => "auto",
        ConsultMode::Manual => "manual",
        ConsultMode::Off => "off",
    }
}

// --- clap definitions -------------------------------------------------------------------

/// `offdesk consult "<question>" [...]` or subcommands (`config`, `logs`).
#[derive(Args, Debug, Clone)]
#[command(args_conflicts_with_subcommands = true)]
pub struct ConsultArgs {
    #[command(subcommand)]
    pub action: Option<ConsultAction>,

    /// Core decision question to consult the Second Brain on
    #[arg(value_name = "QUESTION")]
    pub question: Vec<String>,

    /// Trigger reason: plan, architecture, tradeoff, stuck, high_risk, review, or user_request
    #[arg(long, value_parser = parse_reason_arg)]
    pub reason: Option<String>,

    /// Hard constraint the solution must satisfy (repeatable)
    #[arg(long = "constraint", value_name = "TEXT")]
    pub constraints: Vec<String>,

    /// Verified fact or context item (repeatable)
    #[arg(long = "fact", value_name = "TEXT")]
    pub facts: Vec<String>,

    /// Candidate option being weighed (repeatable)
    #[arg(long = "option", value_name = "TEXT")]
    pub options: Vec<String>,

    /// Specific uncertainty or risk you want independently checked
    #[arg(long, value_name = "TEXT")]
    pub uncertainty: Option<String>,

    /// Read supporting evidence (logs, diff, snippet) from a file
    #[arg(long, value_name = "PATH")]
    pub evidence_file: Option<String>,

    /// Read JSON request payload or plain-text question from stdin
    #[arg(long)]
    pub stdin: bool,

    /// Explicit user-requested consultation (bypasses manual mode and auto limits)
    #[arg(long)]
    pub explicit: bool,

    /// Minimum reasoning effort: medium, high, or xhigh
    #[arg(long, value_parser = parse_effort_arg)]
    pub effort: Option<String>,

    /// Target engine override: codex, claude, or antigravity
    #[arg(long, value_parser = parse_engine_arg)]
    pub engine: Option<String>,

    /// Target model override
    #[arg(long, value_name = "MODEL")]
    pub model: Option<String>,

    /// Machine-readable JSON on stdout
    #[arg(long)]
    pub json: bool,
}

#[derive(Subcommand, Debug, Clone)]
pub enum ConsultAction {
    /// View or update Second Brain configuration (global default or per-Bot override)
    Config {
        /// Operating mode: auto, manual, or off
        #[arg(long, value_parser = parse_mode_arg, conflicts_with = "reset")]
        mode: Option<String>,
        /// Trigger sensitivity when mode=auto: proactive, balanced, or conservative
        #[arg(long, value_parser = parse_sensitivity_arg, conflicts_with = "reset")]
        sensitivity: Option<String>,
        /// Minimum reasoning effort: medium, high, or xhigh
        #[arg(long, value_parser = parse_effort_arg, conflicts_with = "reset")]
        effort: Option<String>,
        /// Comma-separated preferred engines/models (e.g. `codex:gpt-6.3-astra,claude`) or `auto` to clear
        #[arg(long, value_name = "SPEC", conflicts_with = "reset")]
        prefer: Option<String>,
        /// Fall back to another installed heterogeneous engine when preferred is unavailable
        #[arg(long, value_name = "BOOL", conflicts_with = "reset")]
        allow_fallback: Option<bool>,
        /// Max automatic consultations per task
        #[arg(long, value_name = "N", conflicts_with = "reset")]
        max_per_task: Option<u32>,
        /// Shared daily limit for automatic consultations
        #[arg(long, value_name = "N", conflicts_with = "reset")]
        daily_limit: Option<u32>,
        /// Target a specific Bot id for per-Bot override
        #[arg(long, value_name = "BOT_ID")]
        bot: Option<String>,
        /// Reset configuration to defaults (or clear per-Bot override when `--bot` is set)
        #[arg(long)]
        reset: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// List recent Second Brain consultation logs
    Logs {
        /// Max log rows to show
        #[arg(long, default_value_t = 30)]
        limit: usize,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

// --- hub request/response shapes --------------------------------------------------------

#[derive(Debug, Default, Deserialize)]
struct ConsultStdinPayload {
    #[serde(default)]
    question: Option<String>,
    #[serde(default)]
    reason: Option<String>,
    #[serde(default)]
    constraints: Vec<String>,
    #[serde(default)]
    facts: Vec<String>,
    #[serde(default)]
    options: Vec<String>,
    #[serde(default)]
    uncertainty: Option<String>,
    #[serde(default)]
    evidence: Option<String>,
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    task_ref: Option<String>,
    #[serde(default)]
    explicit: Option<bool>,
    #[serde(default)]
    effort: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    engine: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
pub struct ConsultApiResponse {
    #[serde(default)]
    pub request_id: String,
    pub status: ConsultStatus,
    #[serde(default)]
    pub result: Option<ConsultOutput>,
    #[serde(default)]
    pub skip_reason: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub engine: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ConsultConfigResponse {
    pub config: SecondBrainConfig,
    #[serde(default)]
    pub is_override: bool,
    #[serde(default)]
    pub today_used: u32,
    #[serde(default)]
    pub daily_limit: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
pub struct ConsultLogRow {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub bot_id: Option<String>,
    #[serde(default)]
    pub task_ref: Option<String>,
    #[serde(default)]
    pub reason: String,
    #[serde(default)]
    pub question_preview: String,
    #[serde(default)]
    pub caller_engine: Option<String>,
    #[serde(default)]
    pub consult_engine: Option<String>,
    #[serde(default)]
    pub consult_model: Option<String>,
    #[serde(default)]
    pub effort: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub duration_ms: u64,
    #[serde(default)]
    pub recommendation: Option<String>,
    #[serde(default)]
    pub blind_spots_count: u32,
    #[serde(default)]
    pub skip_reason: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub created_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ConsultLogsResponse {
    #[serde(default)]
    pub logs: Vec<ConsultLogRow>,
    #[serde(default)]
    pub today_used: u32,
}

// --- env & request helpers --------------------------------------------------------------

/// Returns true when `$OFFDESK_IN_CONSULT` is `"1"`, meaning this process is already running
/// inside a Second Brain consultation and must never trigger a nested consult.
pub fn is_nested_consult_env() -> bool {
    std::env::var("OFFDESK_IN_CONSULT")
        .ok()
        .is_some_and(|v| v.trim() == "1")
}

/// Emit the zero-network-call nested consult skip notice (exits 0).
pub fn emit_nested_consult_skip(json_out: bool) -> Result<(), CliError> {
    if json_out {
        let payload = json!({
            "request_id": "",
            "status": "skipped",
            "skip_reason": NESTED_SKIP_REASON,
            "duration_ms": 0,
        });
        super::out_line(&super::json_pretty(&payload)?);
    } else {
        super::out_line(&format_skipped_line(Some(NESTED_SKIP_REASON)));
    }
    Ok(())
}

fn env_non_empty(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn collect_consult_headers() -> Vec<(&'static str, String)> {
    let mut headers = Vec::new();
    if let Some(tid) = terminal_id_from_env() {
        headers.push((TERMINAL_ID_HEADER, tid));
    }
    if let Some(sid) = env_non_empty("OFFDESK_BOT_SESSION_ID") {
        headers.push((BOT_SESSION_ID_HEADER, sid));
    }
    if let Some(in_consult) = env_non_empty("OFFDESK_IN_CONSULT") {
        headers.push((IN_CONSULT_HEADER, in_consult));
    }
    headers
}

fn current_cwd_string() -> Option<String> {
    std::env::current_dir()
        .ok()
        .map(|p| p.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
}

fn read_stdin() -> Result<String, CliError> {
    let mut buf = String::new();
    std::io::stdin()
        .read_to_string(&mut buf)
        .map_err(|e| CliError::Usage(format!("failed to read stdin: {e}")))?;
    Ok(buf)
}

fn from_value<T: for<'de> Deserialize<'de>>(value: Value) -> Result<T, CliError> {
    serde_json::from_value(value)
        .map_err(|e| CliError::Protocol(format!("unexpected hub response: {e}")))
}

fn clean_items(items: impl IntoIterator<Item = String>) -> Vec<String> {
    items
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

/// Build the `POST /api/consult` JSON request payload from CLI arguments, optional stdin text,
/// optional evidence file text, cwd, and task_ref.
pub fn build_consult_request_payload(
    args: &ConsultArgs,
    stdin_raw: Option<&str>,
    evidence_from_file: Option<String>,
    default_cwd: Option<&str>,
    default_task_ref: Option<&str>,
) -> Result<Value, CliError> {
    let mut stdin_parsed = ConsultStdinPayload::default();
    let mut stdin_plain: Option<String> = None;

    if let Some(raw) = stdin_raw.map(str::trim).filter(|s| !s.is_empty()) {
        if raw.starts_with('{') {
            match serde_json::from_str::<Value>(raw) {
                Ok(Value::Object(_)) => {
                    stdin_parsed = serde_json::from_str::<ConsultStdinPayload>(raw).map_err(
                        |e| CliError::Usage(format!("invalid JSON consult payload on stdin: {e}")),
                    )?;
                }
                _ => {
                    stdin_plain = Some(raw.to_string());
                }
            }
        } else {
            stdin_plain = Some(raw.to_string());
        }
    }

    let cli_question = {
        let joined = args.question.join(" ");
        let trimmed = joined.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    };

    let (question, plain_as_evidence) = match (cli_question, stdin_parsed.question, stdin_plain) {
        (Some(q), _, plain) => (q, plain),
        (None, Some(q), _) if !q.trim().is_empty() => (q.trim().to_string(), None),
        (None, _, Some(plain)) => (plain, None),
        _ => {
            return Err(CliError::Usage(
                "provide a question, `--stdin`, or a subcommand (`offdesk consult --help`)".into(),
            ));
        }
    };

    let reason = match args
        .reason
        .as_deref()
        .or(stdin_parsed.reason.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(r) => Some(validate_reason(r)?),
        None => None,
    };

    let effort = match args
        .effort
        .as_deref()
        .or(stdin_parsed.effort.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(e) => Some(validate_effort(e)?.as_str().to_string()),
        None => None,
    };

    let engine = match args
        .engine
        .as_deref()
        .or(stdin_parsed.engine.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(e) => Some(validate_engine(e)?.as_str().to_string()),
        None => None,
    };

    let model = args
        .model
        .as_deref()
        .or(stdin_parsed.model.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let mut constraints = clean_items(stdin_parsed.constraints);
    constraints.extend(clean_items(args.constraints.clone()));

    let mut facts = clean_items(stdin_parsed.facts);
    facts.extend(clean_items(args.facts.clone()));

    let mut options = clean_items(stdin_parsed.options);
    options.extend(clean_items(args.options.clone()));

    let uncertainty = args
        .uncertainty
        .as_deref()
        .or(stdin_parsed.uncertainty.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let evidence = evidence_from_file
        .or(stdin_parsed.evidence)
        .or(plain_as_evidence)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let cwd = stdin_parsed
        .cwd
        .as_deref()
        .or(default_cwd)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let task_ref = stdin_parsed
        .task_ref
        .as_deref()
        .or(default_task_ref)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let explicit = args.explicit || stdin_parsed.explicit.unwrap_or(false);

    let mut body = serde_json::Map::new();
    body.insert("question".into(), json!(question));
    if let Some(reason) = reason {
        body.insert("reason".into(), json!(reason));
    }
    if !constraints.is_empty() {
        body.insert("constraints".into(), json!(constraints));
    }
    if !facts.is_empty() {
        body.insert("facts".into(), json!(facts));
    }
    if !options.is_empty() {
        body.insert("options".into(), json!(options));
    }
    if let Some(uncertainty) = uncertainty {
        body.insert("uncertainty".into(), json!(uncertainty));
    }
    if let Some(evidence) = evidence {
        body.insert("evidence".into(), json!(evidence));
    }
    if let Some(cwd) = cwd {
        body.insert("cwd".into(), json!(cwd));
    }
    if let Some(task_ref) = task_ref {
        body.insert("task_ref".into(), json!(task_ref));
    }
    if explicit {
        body.insert("explicit".into(), json!(true));
    }
    if let Some(effort) = effort {
        body.insert("effort".into(), json!(effort));
    }
    if let Some(model) = model {
        body.insert("model".into(), json!(model));
    }
    if let Some(engine) = engine {
        body.insert("engine".into(), json!(engine));
    }
    Ok(Value::Object(body))
}

// --- formatting helpers -----------------------------------------------------------------

/// Compact human-readable duration (e.g. `450ms`, `38s`, `2m5s`).
pub fn format_duration(duration_ms: u64) -> String {
    if duration_ms < 1000 {
        return format!("{duration_ms}ms");
    }
    let secs = (duration_ms + 500) / 1000;
    if secs < 60 {
        format!("{secs}s")
    } else {
        let mins = secs / 60;
        let rem = secs % 60;
        if rem == 0 {
            format!("{mins}m")
        } else {
            format!("{mins}m{rem}s")
        }
    }
}

/// Format a completed `POST /api/consult` response into concise, low-token agent/human output.
pub fn format_consult_output(resp: &ConsultApiResponse) -> String {
    let mut header = vec!["Second Brain".to_string()];
    let engine = resp
        .engine
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let model = resp
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    match (engine, model) {
        (Some(e), Some(m)) => header.push(format!("{e}/{m}")),
        (Some(e), None) => header.push(e.to_string()),
        (None, Some(m)) => header.push(m.to_string()),
        (None, None) => {}
    }
    if let Some(effort) = resp
        .effort
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        header.push(effort.to_string());
    }
    if resp.duration_ms > 0 {
        header.push(format_duration(resp.duration_ms));
    }

    let mut lines = vec![format!("[{}]", header.join(" · "))];
    if let Some(result) = &resp.result {
        lines.push(format!("建议: {}", result.recommendation.trim()));
        lines.push(format!("理由: {}", result.reason.trim()));
        let blind_spots: Vec<&str> = result
            .blind_spots
            .iter()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect();
        if !blind_spots.is_empty() {
            lines.push("盲点:".to_string());
            for spot in blind_spots {
                lines.push(format!("- {spot}"));
            }
        }
        if !result.counterargument.trim().is_empty() {
            lines.push(format!("反方: {}", result.counterargument.trim()));
        }
        if !result.verification.trim().is_empty() {
            lines.push(format!("验证: {}", result.verification.trim()));
        }
    } else {
        lines.push("(no result returned)".to_string());
    }
    lines.join("\n")
}

/// Format a skipped consultation line (`Skipped: <reason>`).
pub fn format_skipped_line(skip_reason: Option<&str>) -> String {
    let reason = skip_reason
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("consult skipped");
    format!("Skipped: {reason}")
}

/// Format preferred engine/model list for display.
pub fn format_prefer_list(entries: &[ConsultPreferredEntry]) -> String {
    if entries.is_empty() {
        return "auto (heterogeneous)".to_string();
    }
    entries
        .iter()
        .map(|entry| match entry.model.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(model) => format!("{}:{model}", entry.engine.as_str()),
            None => entry.engine.as_str().to_string(),
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// Format `GET`/`PUT /api/consult/config` response.
pub fn format_config_lines(resp: &ConsultConfigResponse, bot_id: Option<&str>) -> Vec<String> {
    let scope = match bot_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) if resp.is_override => format!("bot {id} override"),
        Some(id) => format!("bot {id} (inherits global)"),
        None => "global".to_string(),
    };
    let daily_limit = if resp.daily_limit > 0 {
        resp.daily_limit
    } else {
        resp.config.daily_limit
    };
    let mut lines = vec![
        format!("Second Brain config ({scope})"),
        format!("  mode:           {}", mode_as_str(resp.config.mode)),
        format!("  sensitivity:    {}", resp.config.sensitivity.as_str()),
        format!("  effort:         {}", resp.config.effort.as_str()),
        format!("  preferred:      {}", format_prefer_list(&resp.config.preferred)),
        format!("  allow_fallback: {}", resp.config.allow_fallback),
    ];
    if resp.config.max_per_task > 0 {
        lines.push(format!("  max_per_task:   {}", resp.config.max_per_task));
    }
    if daily_limit > 0 {
        lines.push(format!(
            "  daily_limit:    {} (today used: {} / {})",
            daily_limit, resp.today_used, daily_limit
        ));
    } else {
        lines.push(format!("  today_used:     {}", resp.today_used));
    }
    lines
}

fn one_line(text: &str, max: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        flat
    } else {
        format!("{}…", flat.chars().take(max).collect::<String>())
    }
}

fn format_timestamp(ts: i64) -> String {
    if ts <= 0 {
        return "-".to_string();
    }
    let dt = if ts > 1_000_000_000_000 {
        DateTime::<Utc>::from_timestamp_millis(ts)
    } else {
        DateTime::<Utc>::from_timestamp(ts, 0)
    };
    match dt {
        Some(dt) => dt.format("%Y-%m-%d %H:%M").to_string(),
        None => ts.to_string(),
    }
}

/// Format `GET /api/consult/logs` response.
pub fn format_logs_lines(resp: &ConsultLogsResponse) -> Vec<String> {
    if resp.logs.is_empty() {
        return vec![format!("(no consult logs; today used: {})", resp.today_used)];
    }
    let mut lines = Vec::with_capacity(resp.logs.len() + 2);
    lines.push(format!(
        "{:<16} {:<9} {:<12} {:<20} {:<6} {:<6} {}",
        "TIME", "STATUS", "REASON", "MODEL", "EFFORT", "DUR", "QUESTION"
    ));
    for row in &resp.logs {
        let model_label = match (
            row.consult_engine.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            row.consult_model.as_deref().map(str::trim).filter(|s| !s.is_empty()),
        ) {
            (Some(e), Some(m)) => one_line(&format!("{e}/{m}"), 20),
            (Some(e), None) => one_line(e, 20),
            (None, Some(m)) => one_line(m, 20),
            (None, None) => "-".to_string(),
        };
        let dur = if row.duration_ms > 0 {
            format_duration(row.duration_ms)
        } else {
            "-".to_string()
        };
        let reason = if row.reason.trim().is_empty() {
            "-".to_string()
        } else {
            one_line(&row.reason, 12)
        };
        let effort = if row.effort.trim().is_empty() {
            "-".to_string()
        } else {
            row.effort.trim().to_string()
        };
        let mut detail = one_line(&row.question_preview, 56);
        if row.status == "skipped" {
            if let Some(skip) = row.skip_reason.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                detail = format!("{detail} [skipped: {}]", one_line(skip, 36));
            }
        } else if row.status == "failed" {
            if let Some(err) = row.error.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                detail = format!("{detail} [error: {}]", one_line(err, 36));
            }
        }
        lines.push(format!(
            "{:<16} {:<9} {:<12} {:<20} {:<6} {:<6} {}",
            format_timestamp(row.created_at),
            row.status,
            reason,
            model_label,
            effort,
            dur,
            detail
        ));
    }
    lines.push(format!(
        "showing {} logs · today used: {}",
        resp.logs.len(),
        resp.today_used
    ));
    lines
}

fn config_path(bot_id: Option<&str>) -> String {
    match bot_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) => format!("/consult/config?bot_id={}", urlencode(id)),
        None => "/consult/config".to_string(),
    }
}

// --- command execution ------------------------------------------------------------------

pub async fn run(client: &HubClient, args: ConsultArgs) -> Result<(), CliError> {
    let header_pairs = collect_consult_headers();
    let headers: Vec<(&str, &str)> = header_pairs
        .iter()
        .map(|(k, v)| (*k, v.as_str()))
        .collect();

    match args.action {
        None => run_consult(client, &args, &headers).await,
        Some(ConsultAction::Config {
            mode,
            sensitivity,
            effort,
            prefer,
            allow_fallback,
            max_per_task,
            daily_limit,
            bot,
            reset,
            json,
        }) => {
            run_config(
                client,
                &headers,
                mode,
                sensitivity,
                effort,
                prefer,
                allow_fallback,
                max_per_task,
                daily_limit,
                bot,
                reset,
                json,
            )
            .await
        }
        Some(ConsultAction::Logs { limit, json }) => {
            run_logs(client, &headers, limit, json).await
        }
    }
}

async fn run_consult(
    client: &HubClient,
    args: &ConsultArgs,
    headers: &[(&str, &str)],
) -> Result<(), CliError> {
    if is_nested_consult_env() {
        return emit_nested_consult_skip(args.json);
    }

    let stdin_raw = if args.stdin {
        Some(read_stdin()?)
    } else if args.question.len() == 1 && args.question[0] == "-" {
        Some(read_stdin()?)
    } else {
        None
    };

    let effective_args = if !args.stdin && args.question.len() == 1 && args.question[0] == "-" {
        let mut cloned = args.clone();
        cloned.question.clear();
        cloned
    } else {
        args.clone()
    };

    let evidence_from_file = match effective_args.evidence_file.as_deref() {
        Some(path) => {
            let text = std::fs::read_to_string(path).map_err(|e| {
                CliError::Usage(format!("failed to read --evidence-file '{path}': {e}"))
            })?;
            Some(text)
        }
        None => None,
    };

    let cwd = current_cwd_string();
    let task_ref = env_non_empty("OFFDESK_EXTERNAL_REF");

    let payload = build_consult_request_payload(
        &effective_args,
        stdin_raw.as_deref(),
        evidence_from_file,
        cwd.as_deref(),
        task_ref.as_deref(),
    )?;

    let raw: Value = client
        .call_consult(
            Method::POST,
            "/consult",
            Some(&payload),
            headers,
            Some(CONSULT_HTTP_TIMEOUT),
        )
        .await?;

    let resp: ConsultApiResponse = from_value(raw.clone())?;

    if args.json {
        super::out_line(&super::json_pretty(&raw)?);
        return match resp.status {
            ConsultStatus::Completed | ConsultStatus::Skipped => Ok(()),
            ConsultStatus::Failed => {
                let err = resp
                    .error
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("consultation failed");
                Err(CliError::Protocol(format!("consult failed: {err}")))
            }
        };
    }

    match resp.status {
        ConsultStatus::Completed => {
            super::out_line(&format_consult_output(&resp));
            Ok(())
        }
        ConsultStatus::Skipped => {
            super::out_line(&format_skipped_line(resp.skip_reason.as_deref()));
            Ok(())
        }
        ConsultStatus::Failed => {
            let err = resp
                .error
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("consultation failed");
            Err(CliError::Protocol(format!("consult failed: {err}")))
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_config(
    client: &HubClient,
    headers: &[(&str, &str)],
    mode: Option<String>,
    sensitivity: Option<String>,
    effort: Option<String>,
    prefer: Option<String>,
    allow_fallback: Option<bool>,
    max_per_task: Option<u32>,
    daily_limit: Option<u32>,
    bot: Option<String>,
    reset: bool,
    json_out: bool,
) -> Result<(), CliError> {
    let path = config_path(bot.as_deref());
    let has_updates = mode.is_some()
        || sensitivity.is_some()
        || effort.is_some()
        || prefer.is_some()
        || allow_fallback.is_some()
        || max_per_task.is_some()
        || daily_limit.is_some();

    let raw: Value = if reset {
        let body = if bot.as_deref().map(str::trim).is_some_and(|s| !s.is_empty()) {
            json!({ "config": Value::Null })
        } else {
            json!({ "config": SecondBrainConfig::default() })
        };
        client
            .call_consult(Method::PUT, &path, Some(&body), headers, None)
            .await?
    } else if has_updates {
        let current_raw: Value = client
            .call_consult(Method::GET, &path, None, headers, None)
            .await?;
        let current: ConsultConfigResponse = from_value(current_raw)?;
        let mut cfg = current.config;
        if let Some(m) = mode.as_deref() {
            cfg.mode = validate_mode(m)?;
        }
        if let Some(s) = sensitivity.as_deref() {
            cfg.sensitivity = validate_sensitivity(s)?;
        }
        if let Some(e) = effort.as_deref() {
            cfg.effort = validate_effort(e)?;
        }
        if let Some(spec) = prefer.as_deref() {
            cfg.preferred = parse_prefer_spec(spec)?;
        }
        if let Some(fb) = allow_fallback {
            cfg.allow_fallback = fb;
        }
        if let Some(mpt) = max_per_task {
            cfg.max_per_task = mpt;
        }
        if let Some(dl) = daily_limit {
            cfg.daily_limit = dl;
        }
        let body = json!({ "config": cfg });
        client
            .call_consult(Method::PUT, &path, Some(&body), headers, None)
            .await?
    } else {
        client
            .call_consult(Method::GET, &path, None, headers, None)
            .await?
    };

    if json_out {
        super::out_line(&super::json_pretty(&raw)?);
    } else {
        let resp: ConsultConfigResponse = from_value(raw)?;
        for line in format_config_lines(&resp, bot.as_deref()) {
            super::out_line(&line);
        }
    }
    Ok(())
}

async fn run_logs(
    client: &HubClient,
    headers: &[(&str, &str)],
    limit: usize,
    json_out: bool,
) -> Result<(), CliError> {
    let path = format!("/consult/logs?limit={limit}");
    let raw: Value = client
        .call_consult(Method::GET, &path, None, headers, None)
        .await?;
    if json_out {
        super::out_line(&super::json_pretty(&raw)?);
    } else {
        let resp: ConsultLogsResponse = from_value(raw)?;
        for line in format_logs_lines(&resp) {
            super::out_line(&line);
        }
    }
    Ok(())
}

// --- tests ------------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use clap::{CommandFactory, Parser};

    #[derive(Parser, Debug)]
    #[command(name = "offdesk")]
    struct TestCli {
        #[command(subcommand)]
        command: TestCommands,
    }

    #[derive(Subcommand, Debug)]
    enum TestCommands {
        Consult(ConsultArgs),
    }

    fn parse(args: &[&str]) -> Result<ConsultArgs, clap::Error> {
        TestCli::try_parse_from(args).map(|cli| match cli.command {
            TestCommands::Consult(a) => a,
        })
    }

    #[test]
    fn clap_debug_assert_passes() {
        TestCli::command().debug_assert();
    }

    #[test]
    fn clap_parses_shorthand_with_facts_options_and_effort() {
        let parsed = parse(&[
            "offdesk",
            "consult",
            "Should we split the auth service?",
            "--reason",
            "architecture",
            "--constraint",
            "zero downtime",
            "--constraint",
            "single sqlite db",
            "--fact",
            "p99 is 12ms",
            "--fact",
            "team of 2",
            "--option",
            "keep monolith",
            "--option",
            "extract service",
            "--uncertainty",
            "migration rollback risk",
            "--evidence-file",
            "/tmp/trace.log",
            "--explicit",
            "--effort",
            "xhigh",
            "--engine",
            "codex",
            "--model",
            "gpt-6.3-astra",
            "--json",
        ])
        .expect("shorthand consult should parse");

        assert!(parsed.action.is_none());
        assert_eq!(parsed.question, vec!["Should we split the auth service?"]);
        assert_eq!(parsed.reason.as_deref(), Some("architecture"));
        assert_eq!(parsed.constraints, vec!["zero downtime", "single sqlite db"]);
        assert_eq!(parsed.facts, vec!["p99 is 12ms", "team of 2"]);
        assert_eq!(parsed.options, vec!["keep monolith", "extract service"]);
        assert_eq!(
            parsed.uncertainty.as_deref(),
            Some("migration rollback risk")
        );
        assert_eq!(parsed.evidence_file.as_deref(), Some("/tmp/trace.log"));
        assert!(parsed.explicit);
        assert_eq!(parsed.effort.as_deref(), Some("xhigh"));
        assert_eq!(parsed.engine.as_deref(), Some("codex"));
        assert_eq!(parsed.model.as_deref(), Some("gpt-6.3-astra"));
        assert!(parsed.json);
    }

    #[test]
    fn clap_parses_shorthand_flags_before_question_and_stdin() {
        let parsed = parse(&[
            "offdesk",
            "consult",
            "--reason",
            "tradeoff",
            "--fact",
            "uses postgres",
            "--option",
            "A",
            "--effort",
            "high",
            "Which index strategy?",
        ])
        .expect("flags before question should parse");
        assert!(parsed.action.is_none());
        assert_eq!(parsed.question, vec!["Which index strategy?"]);
        assert_eq!(parsed.reason.as_deref(), Some("tradeoff"));
        assert_eq!(parsed.facts, vec!["uses postgres"]);
        assert_eq!(parsed.options, vec!["A"]);
        assert_eq!(parsed.effort.as_deref(), Some("high"));

        let stdin_only = parse(&["offdesk", "consult", "--stdin", "--explicit"])
            .expect("stdin shorthand should parse");
        assert!(stdin_only.action.is_none());
        assert!(stdin_only.question.is_empty());
        assert!(stdin_only.stdin);
        assert!(stdin_only.explicit);
    }

    #[test]
    fn clap_parses_config_subcommand() {
        let parsed = parse(&[
            "offdesk",
            "consult",
            "config",
            "--mode",
            "manual",
            "--effort",
            "xhigh",
            "--prefer",
            "codex:gpt-6.3-astra,claude",
            "--allow-fallback",
            "false",
            "--max-per-task",
            "2",
            "--daily-limit",
            "15",
            "--bot",
            "bot-123",
            "--json",
        ])
        .expect("config subcommand should parse");

        match parsed.action {
            Some(ConsultAction::Config {
                mode,
                sensitivity,
                effort,
                prefer,
                allow_fallback,
                max_per_task,
                daily_limit,
                bot,
                reset,
                json,
            }) => {
                assert_eq!(mode.as_deref(), Some("manual"));
                assert_eq!(sensitivity, None);
                assert_eq!(effort.as_deref(), Some("xhigh"));
                assert_eq!(prefer.as_deref(), Some("codex:gpt-6.3-astra,claude"));
                assert_eq!(allow_fallback, Some(false));
                assert_eq!(max_per_task, Some(2));
                assert_eq!(daily_limit, Some(15));
                assert_eq!(bot.as_deref(), Some("bot-123"));
                assert!(!reset);
                assert!(json);
            }
            other => panic!("unexpected action: {other:?}"),
        }

        let reset_bot = parse(&["offdesk", "consult", "config", "--bot", "bot-123", "--reset"])
            .expect("config --reset with --bot should parse");
        assert!(matches!(
            reset_bot.action,
            Some(ConsultAction::Config {
                bot: Some(_),
                reset: true,
                ..
            })
        ));

        // --reset conflicts with mutating flags.
        assert!(parse(&[
            "offdesk",
            "consult",
            "config",
            "--reset",
            "--mode",
            "off"
        ])
        .is_err());
    }

    #[test]
    fn clap_parses_logs_subcommand() {
        let default_logs = parse(&["offdesk", "consult", "logs"]).expect("logs should parse");
        match default_logs.action {
            Some(ConsultAction::Logs { limit, json }) => {
                assert_eq!(limit, 30);
                assert!(!json);
            }
            other => panic!("unexpected action: {other:?}"),
        }

        let custom_logs =
            parse(&["offdesk", "consult", "logs", "--limit", "10", "--json"]).unwrap();
        match custom_logs.action {
            Some(ConsultAction::Logs { limit, json }) => {
                assert_eq!(limit, 10);
                assert!(json);
            }
            other => panic!("unexpected action: {other:?}"),
        }
    }

    #[test]
    fn reason_and_effort_validation_accepts_valid_and_rejects_invalid() {
        for r in VALID_REASONS {
            assert_eq!(validate_reason(r).unwrap(), *r);
            assert_eq!(validate_reason(&r.to_ascii_uppercase()).unwrap(), *r);
        }
        assert!(validate_reason("bogus").is_err());
        assert!(validate_reason("").is_err());
        assert!(parse(&["offdesk", "consult", "q", "--reason", "invalid"]).is_err());

        assert_eq!(validate_effort("medium").unwrap(), ConsultEffort::Medium);
        assert_eq!(validate_effort("HIGH").unwrap(), ConsultEffort::High);
        assert_eq!(validate_effort("xhigh").unwrap(), ConsultEffort::Xhigh);
        assert!(validate_effort("low").is_err());
        assert!(validate_effort("max").is_err());
        assert!(parse(&["offdesk", "consult", "q", "--effort", "low"]).is_err());
        assert!(parse(&["offdesk", "consult", "config", "--effort", "low"]).is_err());

        assert_eq!(validate_engine("codex").unwrap(), RunAgent::Codex);
        assert_eq!(validate_engine("Claude").unwrap(), RunAgent::Claude);
        assert_eq!(validate_engine("antigravity").unwrap(), RunAgent::Antigravity);
        assert!(validate_engine("unknown").is_err());
        assert!(parse(&["offdesk", "consult", "q", "--engine", "other"]).is_err());

        assert_eq!(validate_mode("auto").unwrap(), ConsultMode::Auto);
        assert_eq!(validate_mode("manual").unwrap(), ConsultMode::Manual);
        assert_eq!(validate_mode("off").unwrap(), ConsultMode::Off);
        assert!(validate_mode("always").is_err());
    }

    #[test]
    fn prefer_spec_parser_handles_models_auto_and_errors() {
        assert_eq!(parse_prefer_spec("auto").unwrap(), Vec::new());
        assert_eq!(parse_prefer_spec("AUTO").unwrap(), Vec::new());
        assert_eq!(parse_prefer_spec("none").unwrap(), Vec::new());
        assert_eq!(parse_prefer_spec("   ").unwrap(), Vec::new());

        let parsed = parse_prefer_spec("codex:gpt-6.3-astra, claude").unwrap();
        assert_eq!(
            parsed,
            vec![
                ConsultPreferredEntry {
                    engine: RunAgent::Codex,
                    model: Some("gpt-6.3-astra".to_string()),
                },
                ConsultPreferredEntry {
                    engine: RunAgent::Claude,
                    model: None,
                },
            ]
        );
        assert_eq!(
            format_prefer_list(&parsed),
            "codex:gpt-6.3-astra, claude"
        );
        assert_eq!(format_prefer_list(&[]), "auto (heterogeneous)");

        let multi_colon = parse_prefer_spec("claude:claude-opus-4-6,antigravity:gemini-3").unwrap();
        assert_eq!(multi_colon.len(), 2);
        assert_eq!(multi_colon[0].engine, RunAgent::Claude);
        assert_eq!(multi_colon[0].model.as_deref(), Some("claude-opus-4-6"));
        assert_eq!(multi_colon[1].engine, RunAgent::Antigravity);
        assert_eq!(multi_colon[1].model.as_deref(), Some("gemini-3"));

        assert!(parse_prefer_spec("codex:").is_err());
        assert!(parse_prefer_spec("bogus:model").is_err());
        assert!(parse_prefer_spec("codex,,claude").is_err());
        assert!(parse_prefer_spec(",claude").is_err());
    }

    #[test]
    fn output_formatting_matches_contract_for_completed_skipped_config_and_logs() {
        let resp = ConsultApiResponse {
            request_id: "req-1".into(),
            status: ConsultStatus::Completed,
            result: Some(ConsultOutput {
                recommendation: "Keep a single SQLite DB and add a read replica later".into(),
                reason: "Write volume is low and operational complexity is much lower".into(),
                blind_spots: vec![
                    "WAL checkpoint pauses under long read transactions".into(),
                    "Backup lock contention during nightly dumps".into(),
                ],
                counterargument: "If multi-region writes arrive in Q3, migration costs rise".into(),
                verification: "Run write-concurrency benchmark at 3x peak load".into(),
            }),
            skip_reason: None,
            error: None,
            engine: Some("codex".into()),
            model: Some("gpt-6.3-astra".into()),
            effort: Some("high".into()),
            duration_ms: 38_100,
        };
        let rendered = format_consult_output(&resp);
        assert_eq!(
            rendered,
            "[Second Brain · codex/gpt-6.3-astra · high · 38s]\n\
             建议: Keep a single SQLite DB and add a read replica later\n\
             理由: Write volume is low and operational complexity is much lower\n\
             盲点:\n\
             - WAL checkpoint pauses under long read transactions\n\
             - Backup lock contention during nightly dumps\n\
             反方: If multi-region writes arrive in Q3, migration costs rise\n\
             验证: Run write-concurrency benchmark at 3x peak load"
        );

        assert_eq!(format_duration(450), "450ms");
        assert_eq!(format_duration(38_100), "38s");
        assert_eq!(format_duration(125_000), "2m5s");
        assert_eq!(format_duration(120_000), "2m");

        assert_eq!(
            format_skipped_line(Some("nested consult disabled")),
            "Skipped: nested consult disabled"
        );
        assert_eq!(format_skipped_line(None), "Skipped: consult skipped");

        let cfg_resp = ConsultConfigResponse {
            config: SecondBrainConfig {
                mode: ConsultMode::Auto,
                sensitivity: ConsultSensitivity::Proactive,
                preferred: vec![ConsultPreferredEntry {
                    engine: RunAgent::Codex,
                    model: Some("gpt-6.3-astra".into()),
                }],
                effort: ConsultEffort::High,
                allow_fallback: true,
                max_per_task: 1,
                daily_limit: 20,
            },
            is_override: true,
            today_used: 3,
            daily_limit: 20,
        };
        let cfg_lines = format_config_lines(&cfg_resp, Some("bot-7"));
        assert!(cfg_lines[0].contains("bot bot-7 override"));
        assert!(cfg_lines.iter().any(|l| l.contains("sensitivity:    proactive")));
        assert!(cfg_lines.iter().any(|l| l.contains("codex:gpt-6.3-astra")));
        assert!(cfg_lines.iter().any(|l| l.contains("today used: 3 / 20")));
        assert_eq!(validate_reason("plan").unwrap(), "plan");
        assert_eq!(validate_reason("review").unwrap(), "review");
        assert_eq!(
            validate_sensitivity("proactive").unwrap(),
            ConsultSensitivity::Proactive
        );
        assert_eq!(
            validate_sensitivity("balanced").unwrap(),
            ConsultSensitivity::Balanced
        );
        assert_eq!(
            validate_sensitivity("conservative").unwrap(),
            ConsultSensitivity::Conservative
        );

        let logs_resp = ConsultLogsResponse {
            logs: vec![ConsultLogRow {
                id: "log-1".into(),
                bot_id: Some("bot-1".into()),
                task_ref: Some("ODK-42".into()),
                reason: "architecture".into(),
                question_preview: "Should we split auth?".into(),
                caller_engine: Some("claude".into()),
                consult_engine: Some("codex".into()),
                consult_model: Some("gpt-6.3-astra".into()),
                effort: "high".into(),
                status: "completed".into(),
                duration_ms: 38_000,
                recommendation: Some("Keep monolith".into()),
                blind_spots_count: 2,
                skip_reason: None,
                error: None,
                created_at: 1_700_000_000_000,
            }],
            today_used: 1,
        };
        let log_lines = format_logs_lines(&logs_resp);
        assert!(log_lines[0].contains("STATUS"));
        assert!(log_lines[1].contains("completed"));
        assert!(log_lines[1].contains("codex/gpt-6.3-astra"));
        assert!(log_lines[2].contains("today used: 1"));
    }

    #[test]
    fn build_consult_request_supports_stdin_json_and_plain_text() {
        let stdin_args = parse(&[
            "offdesk",
            "consult",
            "--stdin",
            "--explicit",
            "--fact",
            "cli fact",
        ])
        .unwrap();
        let json_stdin = r#"{
            "question": "Pick queue backend",
            "reason": "tradeoff",
            "facts": ["stdin fact"],
            "options": ["sqlite", "redis"],
            "effort": "high"
        }"#;
        let payload = build_consult_request_payload(
            &stdin_args,
            Some(json_stdin),
            None,
            Some("/repo"),
            Some("ODK-10"),
        )
        .unwrap();
        assert_eq!(payload["question"], "Pick queue backend");
        assert_eq!(payload["reason"], "tradeoff");
        assert_eq!(payload["facts"], json!(["stdin fact", "cli fact"]));
        assert_eq!(payload["options"], json!(["sqlite", "redis"]));
        assert_eq!(payload["effort"], "high");
        assert_eq!(payload["explicit"], true);
        assert_eq!(payload["cwd"], "/repo");
        assert_eq!(payload["task_ref"], "ODK-10");

        // Plain-text stdin becomes the question when no positional question is passed.
        let plain_args = parse(&["offdesk", "consult", "--stdin"]).unwrap();
        let plain_payload = build_consult_request_payload(
            &plain_args,
            Some("How should we structure retries?"),
            Some("stack trace...".into()),
            Some("/repo"),
            None,
        )
        .unwrap();
        assert_eq!(plain_payload["question"], "How should we structure retries?");
        assert_eq!(plain_payload["evidence"], "stack trace...");
        assert_eq!(plain_payload["cwd"], "/repo");
        assert!(plain_payload.get("task_ref").is_none());

        // Missing question returns usage error.
        let empty_args = parse(&["offdesk", "consult"]).unwrap();
        assert!(
            build_consult_request_payload(&empty_args, None, None, Some("/repo"), None).is_err()
        );
    }
}
