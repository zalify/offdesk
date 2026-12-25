//! `offdesk improve ...`: Bot & owner improvement lead capture and triage CLI.
//!
//! Works BOTH inside a Bot terminal (`$OFFDESK_TERMINAL_ID` set, sent via
//! `X-Offdesk-Terminal-Id`) and from an owner terminal (no terminal header).
//! Addresses the hub's `/api/bot-improvements` endpoints.

use std::collections::BTreeMap;
use std::io::Read;

use chrono::{DateTime, Utc};
use clap::{Args, Subcommand};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::client::HubClient;
use crate::commands::terminal_bots::{terminal_id_from_env, urlencode};
use crate::resolve::short_id;
use crate::CliError;

pub const VALID_AREAS: &[&str] = &[
    "platform",
    "tool",
    "skill",
    "rule",
    "knowledge",
    "unknown",
];

pub const VALID_STATUSES: &[&str] = &[
    "open",
    "linked",
    "verifying",
    "resolved",
    "dismissed",
    "all",
];

/// Validate and normalize `--area` against the hub's allowed area taxonomy.
pub fn validate_area(raw: &str) -> Result<String, CliError> {
    let normalized = raw.trim().to_ascii_lowercase();
    if VALID_AREAS.contains(&normalized.as_str()) {
        Ok(normalized)
    } else {
        Err(CliError::Usage(format!(
            "invalid --area '{}': expected one of {}",
            raw.trim(),
            VALID_AREAS.join(", ")
        )))
    }
}

/// Validate and normalize `--status` for `offdesk improve list`.
pub fn validate_status(raw: &str) -> Result<String, CliError> {
    let normalized = raw.trim().to_ascii_lowercase();
    if VALID_STATUSES.contains(&normalized.as_str()) {
        Ok(normalized)
    } else {
        Err(CliError::Usage(format!(
            "invalid --status '{}': expected one of {}",
            raw.trim(),
            VALID_STATUSES.join(", ")
        )))
    }
}

fn parse_area_arg(raw: &str) -> Result<String, String> {
    validate_area(raw).map_err(|e| e.to_string())
}

fn parse_status_arg(raw: &str) -> Result<String, String> {
    validate_status(raw).map_err(|e| e.to_string())
}

/// `offdesk improve "<observation>" [--area ...] [--key ...] [--urgent]` or subcommands.
#[derive(Args, Debug, Clone)]
#[command(args_conflicts_with_subcommands = true)]
pub struct ImproveArgs {
    #[command(subcommand)]
    pub action: Option<ImproveAction>,

    /// Concise observation of a repeatable failure, missing tool, or friction (`-` reads stdin)
    #[arg(value_name = "OBSERVATION")]
    pub observation: Vec<String>,

    /// Area category: platform, tool, skill, rule, knowledge, or unknown
    #[arg(long, value_parser = parse_area_arg)]
    pub area: Option<String>,

    /// Optional grouping key, e.g. `quote.compare`
    #[arg(long)]
    pub key: Option<String>,

    /// Mark as urgent so it surfaces immediately to the maintainer
    #[arg(long)]
    pub urgent: bool,

    /// Machine-readable JSON on stdout
    #[arg(long)]
    pub json: bool,
}

#[derive(Subcommand, Debug, Clone)]
pub enum ImproveAction {
    /// Record an improvement observation (same as `offdesk improve "<observation>"`)
    Report {
        /// Concise observation (`-` reads stdin)
        #[arg(required = true, num_args = 1..)]
        observation: Vec<String>,
        /// Area category: platform, tool, skill, rule, knowledge, or unknown
        #[arg(long, value_parser = parse_area_arg)]
        area: Option<String>,
        /// Optional grouping key, e.g. `quote.compare`
        #[arg(long)]
        key: Option<String>,
        /// Mark as urgent so it surfaces immediately to the maintainer
        #[arg(long)]
        urgent: bool,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// List improvement leads (default: open)
    #[command(visible_alias = "ls")]
    List {
        /// Filter by status: open, linked, verifying, resolved, dismissed, or all
        #[arg(long, value_parser = parse_status_arg)]
        status: Option<String>,
        /// Filter by area: platform, tool, skill, rule, knowledge, or unknown
        #[arg(long, value_parser = parse_area_arg)]
        area: Option<String>,
        /// Filter by Space id
        #[arg(long)]
        space: Option<String>,
        /// Filter by Bot id
        #[arg(long)]
        bot: Option<String>,
        /// Only show improvements ready for maintainer triage
        #[arg(long)]
        ready: bool,
        /// Filter by keyword query
        #[arg(long, short = 'q')]
        q: Option<String>,
        /// Max results to show
        #[arg(long)]
        limit: Option<usize>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show full detail and event history for an improvement by ref (e.g. `I-42`) or id
    Show {
        /// Improvement ref (e.g. `I-42`) or id
        id: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Link an improvement lead to a work item ref (e.g. `ODK-123`)
    Link {
        /// Improvement ref (e.g. `I-42`) or id
        id: String,
        /// Work item ref (e.g. `ODK-123`)
        work_item_ref: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Mark an improvement as verifying
    Verify {
        /// Improvement ref (e.g. `I-42`) or id
        id: String,
        /// Optional verification note
        #[arg(long)]
        note: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Resolve an improvement
    Resolve {
        /// Improvement ref (e.g. `I-42`) or id
        id: String,
        /// Optional resolution note
        #[arg(long)]
        note: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Dismiss an improvement
    Dismiss {
        /// Improvement ref (e.g. `I-42`) or id
        id: String,
        /// Optional reason for dismissing
        #[arg(long)]
        reason: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// View or update the default / per-Space improvement maintainer Bot
    Maintainer {
        /// Set maintainer (`@handle` or `none` to clear)
        #[arg(long, value_name = "HANDLE_OR_NONE")]
        set: Option<String>,
        /// Target a specific Space id instead of the global default
        #[arg(long, value_name = "SPACE_ID")]
        space: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

// --- hub response shapes ----------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
struct ImprovementRow {
    id: String,
    #[serde(default)]
    seq: i64,
    #[serde(default)]
    ref_code: String,
    #[serde(default)]
    area: String,
    #[serde(default)]
    key_label: Option<String>,
    #[serde(default)]
    observation: String,
    #[serde(default)]
    status: String,
    #[serde(default)]
    severity: String,
    #[serde(default)]
    occurrence_count: i64,
    #[serde(default)]
    distinct_bots_count: i64,
    #[serde(default)]
    distinct_tasks_count: i64,
    #[serde(default)]
    linked_work_item_ref: Option<String>,
    #[serde(default)]
    maintainer_bot_id: Option<String>,
    #[serde(default)]
    resolution_note: Option<String>,
    #[serde(default)]
    first_seen_at: i64,
    #[serde(default)]
    last_seen_at: i64,
}

impl ImprovementRow {
    fn display_ref(&self) -> String {
        let trimmed = self.ref_code.trim();
        if !trimmed.is_empty() {
            trimmed.to_string()
        } else if self.seq > 0 {
            format!("I-{}", self.seq)
        } else {
            short_id(&self.id).to_string()
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
struct ReportImprovementResponse {
    improvement: ImprovementRow,
    #[serde(default)]
    created: bool,
    #[serde(default)]
    reopened: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
struct ImprovementCounts {
    #[serde(default)]
    open: i64,
    #[serde(default)]
    linked: i64,
    #[serde(default)]
    verifying: i64,
    #[serde(default)]
    resolved: i64,
    #[serde(default)]
    dismissed: i64,
    #[serde(default)]
    ready: i64,
}

#[derive(Debug, Clone, Deserialize)]
struct ImprovementsListEnvelope {
    improvements: Vec<ImprovementRow>,
    #[serde(default)]
    counts: ImprovementCounts,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
struct ImprovementEventRow {
    #[serde(default)]
    id: String,
    #[serde(default)]
    source: String,
    #[serde(default)]
    bot_id: Option<String>,
    #[serde(default)]
    bot_handle: Option<String>,
    #[serde(default)]
    space_id: Option<String>,
    #[serde(default)]
    terminal_id: Option<String>,
    #[serde(default)]
    work_item_ref: Option<String>,
    #[serde(default)]
    evidence_ref: Option<String>,
    #[serde(default)]
    note: String,
    #[serde(default)]
    created_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
struct ImprovementDetailEnvelope {
    improvement: ImprovementRow,
    #[serde(default)]
    events: Vec<ImprovementEventRow>,
}

#[derive(Debug, Clone, Deserialize, Default)]
struct MaintainerConfig {
    #[serde(default)]
    default_maintainer: Option<String>,
    #[serde(default)]
    space_maintainers: BTreeMap<String, String>,
}

// --- helpers ----------------------------------------------------------------------------

fn from_value<T: for<'de> Deserialize<'de>>(value: Value) -> Result<T, CliError> {
    serde_json::from_value(value)
        .map_err(|e| CliError::Protocol(format!("unexpected hub response: {e}")))
}

fn extract_improvement(raw: &Value) -> Result<ImprovementRow, CliError> {
    if let Some(inner) = raw.get("improvement") {
        from_value(inner.clone())
    } else {
        from_value(raw.clone())
    }
}

fn read_stdin() -> Result<String, CliError> {
    let mut buf = String::new();
    std::io::stdin()
        .read_to_string(&mut buf)
        .map_err(|e| CliError::Usage(format!("failed to read stdin: {e}")))?;
    Ok(buf)
}

fn joined_text(words: Vec<String>) -> Result<String, CliError> {
    let text = if words.len() == 1 && words[0] == "-" {
        read_stdin()?
    } else {
        words.join(" ")
    };
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err(CliError::Usage("observation cannot be empty".into()));
    }
    Ok(text)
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
        Some(dt) => dt.format("%Y-%m-%d %H:%M UTC").to_string(),
        None => ts.to_string(),
    }
}

fn external_ref_from_env() -> Option<String> {
    std::env::var("OFFDESK_EXTERNAL_REF")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn build_report_payload(
    observation: &str,
    area: Option<&str>,
    key: Option<&str>,
    urgent: bool,
    work_item_ref: Option<&str>,
) -> Result<Value, CliError> {
    let obs = observation.trim();
    if obs.is_empty() {
        return Err(CliError::Usage("observation cannot be empty".into()));
    }
    let mut body = serde_json::Map::new();
    body.insert("observation".into(), json!(obs));
    if let Some(area) = area.map(str::trim).filter(|s| !s.is_empty()) {
        let validated = validate_area(area)?;
        body.insert("area".into(), json!(validated));
    }
    if let Some(key) = key.map(str::trim).filter(|s| !s.is_empty()) {
        body.insert("key".into(), json!(key));
    }
    if urgent {
        body.insert("urgent".into(), json!(true));
    }
    if let Some(work_item) = work_item_ref.map(str::trim).filter(|s| !s.is_empty()) {
        body.insert("work_item_ref".into(), json!(work_item));
    }
    Ok(Value::Object(body))
}

fn format_report_line(resp: &ReportImprovementResponse) -> String {
    let verb = if resp.reopened { "Reopened" } else { "Recorded" };
    let count = resp.improvement.occurrence_count;
    let noun = if count == 1 {
        "occurrence"
    } else {
        "occurrences"
    };
    format!("{verb} {} · {count} {noun}", resp.improvement.display_ref())
}

#[allow(clippy::too_many_arguments)]
fn build_list_path(
    status: Option<&str>,
    area: Option<&str>,
    space_id: Option<&str>,
    bot_id: Option<&str>,
    ready_only: bool,
    q: Option<&str>,
    limit: Option<usize>,
) -> Result<String, CliError> {
    let mut query = Vec::new();
    if let Some(s) = status.map(str::trim).filter(|s| !s.is_empty()) {
        let validated = validate_status(s)?;
        query.push(format!("status={}", urlencode(&validated)));
    }
    if let Some(a) = area.map(str::trim).filter(|s| !s.is_empty()) {
        let validated = validate_area(a)?;
        query.push(format!("area={}", urlencode(&validated)));
    }
    if let Some(sp) = space_id.map(str::trim).filter(|s| !s.is_empty()) {
        query.push(format!("space_id={}", urlencode(sp)));
    }
    if let Some(b) = bot_id.map(str::trim).filter(|s| !s.is_empty()) {
        query.push(format!("bot_id={}", urlencode(b)));
    }
    if ready_only {
        query.push("ready_only=true".to_string());
    }
    if let Some(q) = q.map(str::trim).filter(|s| !s.is_empty()) {
        query.push(format!("q={}", urlencode(q)));
    }
    if let Some(limit) = limit {
        query.push(format!("limit={limit}"));
    }
    if query.is_empty() {
        Ok("/bot-improvements".to_string())
    } else {
        Ok(format!("/bot-improvements?{}", query.join("&")))
    }
}

fn format_list_lines(env: &ImprovementsListEnvelope) -> Vec<String> {
    if env.improvements.is_empty() {
        return vec![format!(
            "(no improvements; open: {}, linked: {}, verifying: {}, resolved: {}, dismissed: {}, ready: {})",
            env.counts.open,
            env.counts.linked,
            env.counts.verifying,
            env.counts.resolved,
            env.counts.dismissed,
            env.counts.ready
        )];
    }

    let mut lines = Vec::with_capacity(env.improvements.len() + 2);
    lines.push(format!(
        "{:<6} {:<10} {:<10} {:<7} {:<5} {:<5} {:<10} {}",
        "REF", "STATUS", "AREA", "SEV", "OCC", "BOTS", "LINK", "OBSERVATION"
    ));
    for item in &env.improvements {
        let sev = if item.severity.eq_ignore_ascii_case("urgent") {
            "urgent"
        } else {
            "-"
        };
        let occ = format!("{}x", item.occurrence_count);
        let link = item
            .linked_work_item_ref
            .as_deref()
            .filter(|s| !s.is_empty())
            .unwrap_or("-");
        let obs = match item.key_label.as_deref().filter(|s| !s.is_empty()) {
            Some(key) => format!("[{key}] {}", one_line(&item.observation, 72)),
            None => one_line(&item.observation, 80),
        };
        lines.push(format!(
            "{:<6} {:<10} {:<10} {:<7} {:<5} {:<5} {:<10} {}",
            item.display_ref(),
            item.status,
            item.area,
            sev,
            occ,
            item.distinct_bots_count,
            link,
            obs
        ));
    }
    lines.push(format!(
        "open: {} · linked: {} · verifying: {} · resolved: {} · dismissed: {} · ready: {}",
        env.counts.open,
        env.counts.linked,
        env.counts.verifying,
        env.counts.resolved,
        env.counts.dismissed,
        env.counts.ready
    ));
    lines
}

fn format_show_lines(detail: &ImprovementDetailEnvelope) -> Vec<String> {
    let item = &detail.improvement;
    let mut lines = Vec::new();
    let area_tag = match item.key_label.as_deref().filter(|s| !s.is_empty()) {
        Some(key) => format!("{} · {key}", item.area),
        None => item.area.clone(),
    };
    let sev = if item.severity.is_empty() {
        "normal"
    } else {
        item.severity.as_str()
    };
    lines.push(format!(
        "{}  [{}] (status: {}, severity: {})",
        item.display_ref(),
        area_tag,
        item.status,
        sev
    ));
    lines.push(format!(
        "occurrences: {} (bots: {}, tasks: {})",
        item.occurrence_count, item.distinct_bots_count, item.distinct_tasks_count
    ));
    if let Some(link) = item
        .linked_work_item_ref
        .as_deref()
        .filter(|s| !s.is_empty())
    {
        lines.push(format!("linked_work_item: {link}"));
    }
    if let Some(maintainer) = item
        .maintainer_bot_id
        .as_deref()
        .filter(|s| !s.is_empty())
    {
        lines.push(format!("maintainer: {maintainer}"));
    }
    if let Some(note) = item
        .resolution_note
        .as_deref()
        .filter(|s| !s.is_empty())
    {
        lines.push(format!("resolution_note: {note}"));
    }
    if item.first_seen_at > 0 || item.last_seen_at > 0 {
        lines.push(format!(
            "first_seen: {}  last_seen: {}",
            format_timestamp(item.first_seen_at),
            format_timestamp(item.last_seen_at)
        ));
    }
    lines.push(String::new());
    lines.push(item.observation.clone());

    if !detail.events.is_empty() {
        lines.push(String::new());
        lines.push(format!("events ({}):", detail.events.len()));
        for ev in &detail.events {
            let actor = match ev.bot_handle.as_deref().filter(|s| !s.is_empty()) {
                Some(h) if h.starts_with('@') => format!("{} {h}", ev.source),
                Some(h) => format!("{} @{h}", ev.source),
                None => ev.source.clone(),
            };
            let mut line = format!("  - {} [{}]", format_timestamp(ev.created_at), actor);
            if let Some(wi) = ev.work_item_ref.as_deref().filter(|s| !s.is_empty()) {
                line.push_str(&format!(" [work_item: {wi}]"));
            }
            if let Some(ev_ref) = ev.evidence_ref.as_deref().filter(|s| !s.is_empty()) {
                line.push_str(&format!(" [evidence: {ev_ref}]"));
            }
            if !ev.note.trim().is_empty() {
                line.push_str(&format!(": {}", one_line(&ev.note, 120)));
            }
            lines.push(line);
        }
    }
    lines
}

fn build_maintainer_put_payload(set_raw: &str, space: Option<&str>) -> Result<Value, CliError> {
    let trimmed = set_raw.trim();
    if trimmed.is_empty() {
        return Err(CliError::Usage(
            "--set requires a maintainer @handle or `none`".into(),
        ));
    }
    let value = if trimmed.eq_ignore_ascii_case("none") {
        Value::Null
    } else {
        Value::String(trimmed.to_string())
    };
    if let Some(space_id) = space.map(str::trim).filter(|s| !s.is_empty()) {
        let mut map = serde_json::Map::new();
        map.insert(space_id.to_string(), value);
        Ok(json!({ "space_maintainers": Value::Object(map) }))
    } else {
        Ok(json!({ "default_maintainer": value }))
    }
}

fn format_maintainer_lines(cfg: &MaintainerConfig, space_filter: Option<&str>) -> Vec<String> {
    let default_label = cfg
        .default_maintainer
        .as_deref()
        .filter(|s| !s.is_empty())
        .unwrap_or("(none)");
    if let Some(space_id) = space_filter.map(str::trim).filter(|s| !s.is_empty()) {
        return match cfg.space_maintainers.get(space_id) {
            Some(m) if !m.is_empty() => vec![format!("space {space_id} maintainer: {m}")],
            _ => vec![format!(
                "space {space_id} maintainer: (inherits default: {default_label})"
            )],
        };
    }
    let mut lines = vec![format!("default maintainer: {default_label}")];
    if !cfg.space_maintainers.is_empty() {
        lines.push("space maintainers:".to_string());
        for (space_id, handle) in &cfg.space_maintainers {
            lines.push(format!("  {space_id}: {handle}"));
        }
    }
    lines
}

// --- command execution ------------------------------------------------------------------

async fn run_report(
    client: &HubClient,
    terminal: Option<&str>,
    observation: Vec<String>,
    area: Option<String>,
    key: Option<String>,
    urgent: bool,
    json_out: bool,
) -> Result<(), CliError> {
    let observation = joined_text(observation)?;
    let work_item_ref = external_ref_from_env();
    let payload = build_report_payload(
        &observation,
        area.as_deref(),
        key.as_deref(),
        urgent,
        work_item_ref.as_deref(),
    )?;
    let raw: Value = client
        .call_bot(Method::POST, "/bot-improvements", Some(&payload), terminal)
        .await?;
    if json_out {
        super::out_line(&super::json_pretty(&raw)?);
    } else {
        let resp: ReportImprovementResponse = from_value(raw)?;
        super::out_line(&format_report_line(&resp));
    }
    Ok(())
}

pub async fn run(client: &HubClient, args: ImproveArgs) -> Result<(), CliError> {
    // Optional: works in both Bot terminals ($OFFDESK_TERMINAL_ID set) and owner terminals (unset).
    let terminal_id = terminal_id_from_env();
    let terminal = terminal_id.as_deref();

    match args.action {
        None => {
            if args.observation.is_empty() {
                return Err(CliError::Usage(
                    "provide an observation or a subcommand (run `offdesk improve --help`)"
                        .into(),
                ));
            }
            run_report(
                client,
                terminal,
                args.observation,
                args.area,
                args.key,
                args.urgent,
                args.json,
            )
            .await
        }
        Some(ImproveAction::Report {
            observation,
            area,
            key,
            urgent,
            json,
        }) => run_report(client, terminal, observation, area, key, urgent, json).await,
        Some(ImproveAction::List {
            status,
            area,
            space,
            bot,
            ready,
            q,
            limit,
            json,
        }) => {
            let path = build_list_path(
                status.as_deref(),
                area.as_deref(),
                space.as_deref(),
                bot.as_deref(),
                ready,
                q.as_deref(),
                limit,
            )?;
            let raw: Value = client.call_bot(Method::GET, &path, None, terminal).await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let env: ImprovementsListEnvelope = from_value(raw)?;
                for line in format_list_lines(&env) {
                    super::out_line(&line);
                }
            }
            Ok(())
        }
        Some(ImproveAction::Show { id, json }) => {
            let id = id.trim();
            if id.is_empty() {
                return Err(CliError::Usage("give an improvement ref or id".into()));
            }
            let path = format!("/bot-improvements/{}", urlencode(id));
            let raw: Value = client.call_bot(Method::GET, &path, None, terminal).await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let detail: ImprovementDetailEnvelope = from_value(raw)?;
                for line in format_show_lines(&detail) {
                    super::out_line(&line);
                }
            }
            Ok(())
        }
        Some(ImproveAction::Link {
            id,
            work_item_ref,
            json,
        }) => {
            let id = id.trim();
            let work_item_ref = work_item_ref.trim();
            if id.is_empty() || work_item_ref.is_empty() {
                return Err(CliError::Usage(
                    "usage: `offdesk improve link <I-42> <ODK-123>`".into(),
                ));
            }
            let path = format!("/bot-improvements/{}/link", urlencode(id));
            let body = json!({ "work_item_ref": work_item_ref });
            let raw: Value = client
                .call_bot(Method::POST, &path, Some(&body), terminal)
                .await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let item = extract_improvement(&raw)?;
                let target = item
                    .linked_work_item_ref
                    .as_deref()
                    .unwrap_or(work_item_ref);
                super::out_line(&format!("Linked {} → {target}", item.display_ref()));
            }
            Ok(())
        }
        Some(ImproveAction::Verify { id, note, json }) => {
            let id = id.trim();
            if id.is_empty() {
                return Err(CliError::Usage("give an improvement ref or id".into()));
            }
            let path = format!("/bot-improvements/{}/verify", urlencode(id));
            let body = match note.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                Some(n) => json!({ "note": n }),
                None => json!({}),
            };
            let raw: Value = client
                .call_bot(Method::POST, &path, Some(&body), terminal)
                .await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let item = extract_improvement(&raw)?;
                super::out_line(&format!("Verifying {}", item.display_ref()));
            }
            Ok(())
        }
        Some(ImproveAction::Resolve { id, note, json }) => {
            let id = id.trim();
            if id.is_empty() {
                return Err(CliError::Usage("give an improvement ref or id".into()));
            }
            let path = format!("/bot-improvements/{}/resolve", urlencode(id));
            let body = match note.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                Some(n) => json!({ "note": n }),
                None => json!({}),
            };
            let raw: Value = client
                .call_bot(Method::POST, &path, Some(&body), terminal)
                .await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let item = extract_improvement(&raw)?;
                super::out_line(&format!("Resolved {}", item.display_ref()));
            }
            Ok(())
        }
        Some(ImproveAction::Dismiss { id, reason, json }) => {
            let id = id.trim();
            if id.is_empty() {
                return Err(CliError::Usage("give an improvement ref or id".into()));
            }
            let path = format!("/bot-improvements/{}/dismiss", urlencode(id));
            let body = match reason.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                Some(r) => json!({ "reason": r }),
                None => json!({}),
            };
            let raw: Value = client
                .call_bot(Method::POST, &path, Some(&body), terminal)
                .await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let item = extract_improvement(&raw)?;
                super::out_line(&format!("Dismissed {}", item.display_ref()));
            }
            Ok(())
        }
        Some(ImproveAction::Maintainer { set, space, json }) => {
            let raw: Value = if let Some(set_val) = set {
                let payload = build_maintainer_put_payload(&set_val, space.as_deref())?;
                client
                    .call_bot(
                        Method::PUT,
                        "/bot-improvements/config",
                        Some(&payload),
                        terminal,
                    )
                    .await?
            } else {
                client
                    .call_bot(Method::GET, "/bot-improvements/config", None, terminal)
                    .await?
            };
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let cfg: MaintainerConfig = from_value(raw)?;
                for line in format_maintainer_lines(&cfg, space.as_deref()) {
                    super::out_line(&line);
                }
            }
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::Parser;

    #[derive(Parser, Debug)]
    #[command(name = "offdesk")]
    struct TestCli {
        #[command(subcommand)]
        command: TestCommands,
    }

    #[derive(Subcommand, Debug)]
    enum TestCommands {
        Improve(ImproveArgs),
    }

    fn parse(args: &[&str]) -> Result<ImproveArgs, clap::Error> {
        TestCli::try_parse_from(args).map(|cli| match cli.command {
            TestCommands::Improve(a) => a,
        })
    }

    fn sample_row(ref_code: &str, occurrences: i64) -> ImprovementRow {
        ImprovementRow {
            id: "imp-0001-abcd".into(),
            seq: 42,
            ref_code: ref_code.into(),
            area: "tool".into(),
            key_label: Some("quote.compare".into()),
            observation: "CSV export drops UTF-8 BOM on Windows Excel".into(),
            status: "open".into(),
            severity: "normal".into(),
            occurrence_count: occurrences,
            distinct_bots_count: 2,
            distinct_tasks_count: 2,
            linked_work_item_ref: None,
            maintainer_bot_id: None,
            resolution_note: None,
            first_seen_at: 1_700_000_000_000,
            last_seen_at: 1_700_000_060_000,
        }
    }

    #[test]
    fn clap_parses_shorthand_with_flags() {
        let parsed = parse(&[
            "offdesk",
            "improve",
            "text",
            "--area",
            "tool",
            "--key",
            "foo",
            "--urgent",
        ])
        .expect("shorthand should parse");
        assert!(parsed.action.is_none());
        assert_eq!(parsed.observation, vec!["text"]);
        assert_eq!(parsed.area.as_deref(), Some("tool"));
        assert_eq!(parsed.key.as_deref(), Some("foo"));
        assert!(parsed.urgent);
    }

    #[test]
    fn clap_parses_shorthand_flags_before_observation() {
        let parsed = parse(&[
            "offdesk",
            "improve",
            "--area",
            "skill",
            "--key",
            "quote.compare",
            "观察到的问题",
        ])
        .expect("flags before observation should parse");
        assert!(parsed.action.is_none());
        assert_eq!(parsed.observation, vec!["观察到的问题"]);
        assert_eq!(parsed.area.as_deref(), Some("skill"));
        assert_eq!(parsed.key.as_deref(), Some("quote.compare"));
        assert!(!parsed.urgent);
    }

    #[test]
    fn clap_parses_report_subcommand() {
        let parsed = parse(&[
            "offdesk",
            "improve",
            "report",
            "观察到的问题",
            "--area",
            "platform",
            "--key",
            "pty.resize",
            "--urgent",
        ])
        .expect("report subcommand should parse");
        match parsed.action {
            Some(ImproveAction::Report {
                observation,
                area,
                key,
                urgent,
                json,
            }) => {
                assert_eq!(observation, vec!["观察到的问题"]);
                assert_eq!(area.as_deref(), Some("platform"));
                assert_eq!(key.as_deref(), Some("pty.resize"));
                assert!(urgent);
                assert!(!json);
            }
            other => panic!("unexpected action: {other:?}"),
        }
    }

    #[test]
    fn clap_parses_list_and_ls_subcommand() {
        let parsed = parse(&[
            "offdesk",
            "improve",
            "list",
            "--status",
            "open",
            "--area",
            "rule",
            "--ready",
            "--q",
            "bom",
            "--limit",
            "25",
            "--json",
        ])
        .expect("list subcommand should parse");
        match parsed.action {
            Some(ImproveAction::List {
                status,
                area,
                ready,
                q,
                limit,
                json,
                ..
            }) => {
                assert_eq!(status.as_deref(), Some("open"));
                assert_eq!(area.as_deref(), Some("rule"));
                assert!(ready);
                assert_eq!(q.as_deref(), Some("bom"));
                assert_eq!(limit, Some(25));
                assert!(json);
            }
            other => panic!("unexpected action: {other:?}"),
        }

        let alias = parse(&["offdesk", "improve", "ls"]).expect("ls alias should parse");
        assert!(matches!(alias.action, Some(ImproveAction::List { .. })));
    }

    #[test]
    fn clap_parses_show_link_verify_resolve_dismiss_maintainer() {
        match parse(&["offdesk", "improve", "show", "I-42", "--json"])
            .unwrap()
            .action
        {
            Some(ImproveAction::Show { id, json }) => {
                assert_eq!(id, "I-42");
                assert!(json);
            }
            other => panic!("unexpected: {other:?}"),
        }

        match parse(&["offdesk", "improve", "link", "I-42", "ODK-123"])
            .unwrap()
            .action
        {
            Some(ImproveAction::Link {
                id,
                work_item_ref,
                ..
            }) => {
                assert_eq!(id, "I-42");
                assert_eq!(work_item_ref, "ODK-123");
            }
            other => panic!("unexpected: {other:?}"),
        }

        match parse(&[
            "offdesk",
            "improve",
            "verify",
            "I-42",
            "--note",
            "staging ok",
        ])
        .unwrap()
        .action
        {
            Some(ImproveAction::Verify { id, note, .. }) => {
                assert_eq!(id, "I-42");
                assert_eq!(note.as_deref(), Some("staging ok"));
            }
            other => panic!("unexpected: {other:?}"),
        }

        match parse(&[
            "offdesk",
            "improve",
            "resolve",
            "I-42",
            "--note",
            "fixed in PR #88",
        ])
        .unwrap()
        .action
        {
            Some(ImproveAction::Resolve { id, note, .. }) => {
                assert_eq!(id, "I-42");
                assert_eq!(note.as_deref(), Some("fixed in PR #88"));
            }
            other => panic!("unexpected: {other:?}"),
        }

        match parse(&[
            "offdesk",
            "improve",
            "dismiss",
            "I-42",
            "--reason",
            "one-off flake",
        ])
        .unwrap()
        .action
        {
            Some(ImproveAction::Dismiss { id, reason, .. }) => {
                assert_eq!(id, "I-42");
                assert_eq!(reason.as_deref(), Some("one-off flake"));
            }
            other => panic!("unexpected: {other:?}"),
        }

        match parse(&[
            "offdesk",
            "improve",
            "maintainer",
            "--set",
            "@webmux",
            "--space",
            "sp-1",
            "--json",
        ])
        .unwrap()
        .action
        {
            Some(ImproveAction::Maintainer { set, space, json }) => {
                assert_eq!(set.as_deref(), Some("@webmux"));
                assert_eq!(space.as_deref(), Some("sp-1"));
                assert!(json);
            }
            other => panic!("unexpected: {other:?}"),
        }

        match parse(&["offdesk", "improve", "maintainer", "--set", "none"])
            .unwrap()
            .action
        {
            Some(ImproveAction::Maintainer { set, space, json }) => {
                assert_eq!(set.as_deref(), Some("none"));
                assert!(space.is_none());
                assert!(!json);
            }
            other => panic!("unexpected: {other:?}"),
        }
    }

    #[test]
    fn area_validation_accepts_valid_and_rejects_invalid() {
        for area in VALID_AREAS {
            assert_eq!(validate_area(area).unwrap(), *area);
            assert_eq!(validate_area(&area.to_ascii_uppercase()).unwrap(), *area);
        }
        assert!(validate_area("bogus").is_err());
        assert!(validate_area("").is_err());

        // Clap rejects invalid --area in shorthand and subcommands too.
        assert!(parse(&["offdesk", "improve", "text", "--area", "invalid"]).is_err());
        assert!(parse(&["offdesk", "improve", "report", "text", "--area", "invalid"]).is_err());
        assert!(parse(&["offdesk", "improve", "list", "--area", "invalid"]).is_err());
    }

    #[test]
    fn report_line_formatting_is_crisp_one_line() {
        let single = ReportImprovementResponse {
            improvement: sample_row("I-42", 1),
            created: true,
            reopened: false,
        };
        assert_eq!(format_report_line(&single), "Recorded I-42 · 1 occurrence");

        let repeated = ReportImprovementResponse {
            improvement: sample_row("I-42", 3),
            created: false,
            reopened: false,
        };
        assert_eq!(
            format_report_line(&repeated),
            "Recorded I-42 · 3 occurrences"
        );

        let reopened = ReportImprovementResponse {
            improvement: sample_row("I-42", 4),
            created: false,
            reopened: true,
        };
        assert_eq!(
            format_report_line(&reopened),
            "Reopened I-42 · 4 occurrences"
        );
    }

    #[test]
    fn build_list_path_and_maintainer_payload() {
        assert_eq!(
            build_list_path(None, None, None, None, false, None, None).unwrap(),
            "/bot-improvements"
        );
        assert_eq!(
            build_list_path(
                Some("open"),
                Some("tool"),
                Some("sp-1"),
                Some("bot-2"),
                true,
                Some("csv bom"),
                Some(20)
            )
            .unwrap(),
            "/bot-improvements?status=open&area=tool&space_id=sp-1&bot_id=bot-2&ready_only=true&q=csv%20bom&limit=20"
        );

        assert_eq!(
            build_maintainer_put_payload("@webmux", None).unwrap(),
            json!({ "default_maintainer": "@webmux" })
        );
        assert_eq!(
            build_maintainer_put_payload("none", None).unwrap(),
            json!({ "default_maintainer": null })
        );
        assert_eq!(
            build_maintainer_put_payload("@ops", Some("sp-1")).unwrap(),
            json!({ "space_maintainers": { "sp-1": "@ops" } })
        );
        assert_eq!(
            build_maintainer_put_payload("none", Some("sp-1")).unwrap(),
            json!({ "space_maintainers": { "sp-1": null } })
        );
    }

    #[test]
    fn clap_debug_assert_and_formatting_helpers() {
        use clap::CommandFactory;
        TestCli::command().debug_assert();

        let payload = build_report_payload(
            "Tool timed out",
            Some("Tool"),
            Some("quote.compare"),
            true,
            Some("ODK-99"),
        )
        .unwrap();
        assert_eq!(
            payload,
            json!({
                "observation": "Tool timed out",
                "area": "tool",
                "key": "quote.compare",
                "urgent": true,
                "work_item_ref": "ODK-99"
            })
        );

        let wrapped = json!({
            "improvement": {
                "id": "imp-1",
                "seq": 42,
                "ref_code": "I-42",
                "area": "tool",
                "observation": "obs",
                "status": "linked",
                "severity": "normal",
                "occurrence_count": 2,
                "linked_work_item_ref": "ODK-123"
            }
        });
        assert_eq!(extract_improvement(&wrapped).unwrap().display_ref(), "I-42");
        let bare = wrapped.get("improvement").unwrap().clone();
        assert_eq!(extract_improvement(&bare).unwrap().display_ref(), "I-42");

        let list = ImprovementsListEnvelope {
            improvements: vec![sample_row("I-42", 3)],
            counts: ImprovementCounts {
                open: 1,
                linked: 0,
                verifying: 0,
                resolved: 0,
                dismissed: 0,
                ready: 1,
            },
        };
        let list_lines = format_list_lines(&list);
        assert!(list_lines[0].contains("REF"));
        assert!(list_lines[1].contains("I-42"));
        assert!(list_lines[1].contains("[quote.compare]"));
        assert!(list_lines[2].contains("open: 1"));

        let detail = ImprovementDetailEnvelope {
            improvement: sample_row("I-42", 3),
            events: vec![ImprovementEventRow {
                id: "ev-1".into(),
                source: "bot".into(),
                bot_id: Some("bot-1".into()),
                bot_handle: Some("dev".into()),
                space_id: None,
                terminal_id: Some("t-1".into()),
                work_item_ref: Some("ODK-12".into()),
                evidence_ref: None,
                note: "seen again".into(),
                created_at: 1_700_000_060_000,
            }],
        };
        let show_lines = format_show_lines(&detail);
        assert!(show_lines[0].contains("I-42"));
        assert!(show_lines.iter().any(|l| l.contains("[bot @dev]")));

        let mut space_maintainers = BTreeMap::new();
        space_maintainers.insert("sp-1".to_string(), "@ops".to_string());
        let cfg = MaintainerConfig {
            default_maintainer: Some("@webmux".into()),
            space_maintainers,
        };
        let cfg_lines = format_maintainer_lines(&cfg, None);
        assert_eq!(cfg_lines[0], "default maintainer: @webmux");
        assert!(cfg_lines.iter().any(|l| l.contains("sp-1: @ops")));
        assert_eq!(
            format_maintainer_lines(&cfg, Some("sp-1")),
            vec!["space sp-1 maintainer: @ops"]
        );
        assert_eq!(
            format_maintainer_lines(&cfg, Some("sp-2")),
            vec!["space sp-2 maintainer: (inherits default: @webmux)"]
        );
    }
}
