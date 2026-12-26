//! Terminal Bots, the work-item ledger and asking the owner.
//!
//! A terminal Bot is an existing terminal the owner adopted as a long-lived worker. The
//! agent inside it keeps its commitments as ledger items (`offdesk item ...`) and asks
//! the owner for decisions with `offdesk ask`. Every request sends `X-Offdesk-Terminal-Id`
//! from `$OFFDESK_TERMINAL_ID`, which is how the hub tells that Bot apart from the owner.

use std::collections::HashMap;
use std::io::Read;

use clap::{Args, Subcommand};
use offdesk_protocol::{LocalTaskRef, SpaceInfo};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::client::HubClient;
use crate::commands::spaces::resolve_space;
use crate::resolve::short_id;
use crate::CliError;

const TERMINAL_ENV: &str = "OFFDESK_TERMINAL_ID";
const ITEM_STATUSES: &[&str] = &[
    "planned",
    "working",
    "waiting",
    "needs_you",
    "review",
    "done",
    "canceled",
];

// --- clap definitions -------------------------------------------------------------------

/// `offdesk item ...`: the ledger of this Bot's commitments.
#[derive(Subcommand)]
pub enum ItemAction {
    /// Add a commitment to your ledger and print `<ref> <title>`. In a conversation started on a
    /// task, the first one is that task: nothing new is made
    Add {
        /// Short title
        title: String,
        /// Details
        #[arg(long)]
        body: Option<String>,
        /// What "done" means (one line)
        #[arg(long)]
        done_means: Option<String>,
        /// Initial status
        #[arg(long, default_value = "planned", value_parser = ["planned", "working"])]
        status: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Change an item's status (`waiting` needs --waiting-on)
    Set {
        /// The task's ref (`OFF-187`, `ODK-12`)
        number: String,
        /// New status
        #[arg(long, value_parser = ITEM_STATUSES.to_vec())]
        status: String,
        /// What you are waiting for (required for `--status waiting`)
        #[arg(long)]
        waiting_on: Option<String>,
        /// Short note recorded with the change
        #[arg(long)]
        note: Option<String>,
    },
    /// Close an item as done; the note says what was delivered (attach PR/diff links)
    Done {
        /// The task's ref (`OFF-187`, `ODK-12`)
        number: String,
        /// What was delivered
        #[arg(long)]
        note: String,
    },
    /// Cancel an item
    Cancel {
        /// The task's ref (`OFF-187`, `ODK-12`)
        number: String,
        /// Why it was canceled
        #[arg(long)]
        reason: String,
    },
    /// Add a comment to an item's event log
    Comment {
        /// The task's ref (`OFF-187`, `ODK-12`)
        number: String,
        /// Comment text (`-` reads stdin)
        #[arg(long)]
        text: Option<String>,
        /// Read the comment from a file (`-` reads stdin)
        #[arg(long)]
        body_file: Option<String>,
    },
    /// Hand a finished item back for review with a PR or a diff; the Bot that handed it to you is told
    Review {
        /// The task's ref (`OFF-187`, `ODK-12`)
        number: String,
        /// Pull request URL
        #[arg(long, conflicts_with_all = ["diff_file", "diff"])]
        pr: Option<String>,
        /// Read the diff from this file
        #[arg(long, conflicts_with = "diff")]
        diff_file: Option<String>,
        /// `-` reads the diff from stdin (e.g. `git diff | offdesk item review 12 --diff -`)
        #[arg(long)]
        diff: Option<String>,
        /// What to look at
        #[arg(long)]
        note: Option<String>,
    },
    /// Accept an item you handed off (or as the owner): it becomes done
    Accept {
        /// The task's ref (`OFF-187`, `ODK-12`)
        number: String,
        /// Why it is accepted
        #[arg(long)]
        note: String,
    },
    /// Send an item back to its Bot to rework: it becomes working again
    Reject {
        /// The task's ref (`OFF-187`, `ODK-12`)
        number: String,
        /// What is missing
        #[arg(long)]
        note: String,
    },
    /// List items (default: this Bot's open items; elsewhere all open items)
    #[command(visible_alias = "ls")]
    List {
        /// Items you requested from other Bots (your handoffs)
        #[arg(long, conflicts_with = "bot")]
        requested: bool,
        /// Include closed items (done, canceled)
        #[arg(long)]
        all: bool,
        /// Only this status
        #[arg(long, value_parser = ITEM_STATUSES.to_vec())]
        status: Option<String>,
        /// Space name, id or prefix (`default` = the Default Space)
        #[arg(long)]
        space: Option<String>,
        /// Only this Bot's items (handle or id)
        #[arg(long)]
        bot: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show one item with its event log (actor, stale and waited days)
    Show {
        /// The task's ref (`OFF-187`, `ODK-12`)
        number: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

/// `offdesk ask "<question>" --option A --option B`
#[derive(Args)]
pub struct AskArgs {
    /// The question for the owner
    pub question: String,
    /// An answer the owner can pick (repeat for several, at least one)
    #[arg(long = "option", required = true)]
    pub options: Vec<String>,
    /// The option you recommend (must be one of the options)
    #[arg(long)]
    pub recommended: Option<String>,
    /// Ledger item this question blocks (`12` or `#12`); it becomes needs_you
    #[arg(long)]
    pub item: Option<String>,
    /// Do not let the owner type a free-text answer
    #[arg(long)]
    pub no_free_text: bool,
    /// Machine-readable JSON on stdout
    #[arg(long)]
    pub json: bool,
}

// --- hub shapes -------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
pub struct TerminalBot {
    pub id: String,
    #[serde(default)]
    pub space_id: Option<String>,
    #[serde(default)]
    pub terminal_id: String,
    #[serde(default)]
    pub machine_id: String,
    pub name: String,
    #[serde(default)]
    pub handle: String,
    #[serde(default)]
    pub role: String,
    #[serde(default)]
    pub group: Option<String>,
    /// Optional calendar due date (`YYYY-MM-DD`).
    #[serde(default)]
    pub due_at: Option<String>,
    /// Optional short countdown label (<=12 chars).
    #[serde(default)]
    pub due_label: Option<String>,
    /// Optional one-line status/blocker note (<=40 chars).
    #[serde(default)]
    pub status_text: Option<String>,
    /// Absent from older hubs.
    #[serde(default)]
    pub is_manager: bool,
    /// Optional stored default engine from the Hub (`claude`, `codex`, `antigravity`).
    #[serde(default)]
    pub engine: Option<String>,
    /// Runtime mode (`pty` or `structured`).
    #[serde(default)]
    pub runtime_mode: Option<String>,
    /// Bound `agent_sessions.id` when running in `structured` mode.
    #[serde(default)]
    pub structured_session_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct ByTerminal {
    bot: Option<TerminalBot>,
}

#[derive(Debug, Clone, Deserialize)]
struct WorkItem {
    #[serde(default)]
    id: String,
    /// Its task on Offdesk Cloud
    #[serde(default)]
    cloud_task_id: Option<String>,
    number: i64,
    /// Missing from a Hub before OFF-216
    #[serde(default, rename = "ref")]
    task_ref: Option<String>,
    bot_id: String,
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    done_means: String,
    status: String,
    #[serde(default)]
    waiting_on: String,
    #[serde(default)]
    close_note: String,
    #[serde(default)]
    updated_at: i64,
    #[serde(default)]
    stale: bool,
    #[serde(default)]
    waited_days: i64,
    #[serde(default)]
    requested_by_handle: Option<String>,
}

impl WorkItem {
    fn name(&self) -> String {
        self.task_ref.clone().unwrap_or_else(|| format!("#{}", self.number))
    }

    /// The link to it for a chat reply. It goes by the id: the number in front is only for
    /// reading, and changes when the task moves to another list.
    fn link(&self) -> String {
        let id = self.cloud_task_id.as_deref().filter(|id| !id.is_empty()).unwrap_or(&self.id);
        let title = self.title.replace('[', "(").replace(']', ")");
        format!("[{} {}](odk://task/{id})", self.name(), title.trim())
    }
}

#[derive(Debug, Clone, Deserialize)]
struct ItemEvent {
    seq: i64,
    kind: String,
    #[serde(default)]
    actor_kind: String,
    #[serde(default)]
    actor_ref: Option<String>,
    #[serde(default)]
    payload: Value,
    #[serde(default)]
    at: i64,
}

#[derive(Debug, Clone, Deserialize)]
struct ItemDetail {
    #[serde(flatten)]
    item: WorkItem,
    #[serde(default)]
    events: Vec<ItemEvent>,
}

// --- small pure helpers -----------------------------------------------------------------

/// The terminal this CLI runs in (`$OFFDESK_TERMINAL_ID`), if any.
pub fn terminal_id_from_env() -> Option<String> {
    // The tmux backend exports only OFFDESK_SESSION (the same id); the pty daemon sets both.
    std::env::var(TERMINAL_ENV)
        .or_else(|_| std::env::var("OFFDESK_SESSION"))
        .ok()
        .map(|id| id.trim().to_string())
        .filter(|id| !id.is_empty())
}

fn need_terminal(what: &str) -> Result<String, CliError> {
    terminal_id_from_env().ok_or_else(|| {
        CliError::Usage(format!(
            "{what} must run inside an Offdesk terminal (${TERMINAL_ENV} is not set)"
        ))
    })
}

/// A task as the Hub takes it: its id, its ref (`OFF-187`, `ODK-12`), or the number it had
/// (`12`, `#12`).
pub fn parse_item_key(raw: &str) -> Result<String, CliError> {
    let key = raw.trim().trim_start_matches("odk://task/");
    if let Ok(id) = uuid::Uuid::parse_str(key) {
        return Ok(id.to_string());
    }
    let key = key.trim_start_matches('#').to_ascii_uppercase();
    if LocalTaskRef::parse_ref(&key).is_some() || key.parse::<i64>().is_ok_and(|n| n > 0) {
        return Ok(key);
    }
    Err(CliError::Usage(format!("'{raw}' is not a task (use its ref, e.g. OFF-187 or ODK-12)")))
}

/// What a `--space` argument means: `default` is the Default Space (no Space row, `None`);
/// anything else must match a Space by id, unique prefix, or name.
pub fn resolve_space_choice(arg: &str, spaces: &[SpaceInfo]) -> Result<Option<String>, CliError> {
    let arg = arg.trim();
    if arg.eq_ignore_ascii_case("default") {
        return Ok(None);
    }
    resolve_space(arg, spaces).map(|space| Some(space.id.clone()))
}

async fn resolve_space_arg(client: &HubClient, arg: &str) -> Result<Option<String>, CliError> {
    if arg.trim().eq_ignore_ascii_case("default") {
        return Ok(None);
    }
    let spaces = client.spaces().await?;
    resolve_space_choice(arg, &spaces)
}

/// A Bot by exact id, `@handle` / handle, or unique id prefix.
pub fn resolve_terminal_bot<'a>(
    query: &str,
    bots: &'a [TerminalBot],
) -> Result<&'a TerminalBot, CliError> {
    let q = query.trim().trim_start_matches('@');
    if let Some(bot) = bots.iter().find(|b| b.id == q) {
        return Ok(bot);
    }
    if let Some(bot) = bots.iter().find(|b| b.handle.eq_ignore_ascii_case(q)) {
        return Ok(bot);
    }
    let matches: Vec<&TerminalBot> = bots.iter().filter(|b| !q.is_empty() && b.id.starts_with(q)).collect();
    match matches.len() {
        1 => Ok(matches[0]),
        0 => Err(CliError::Usage(format!("no Bot matching '{query}' (use its @handle or id)"))),
        _ => Err(CliError::Usage(format!("'{query}' is ambiguous — use the @handle or a longer id"))),
    }
}

fn ago(now_ms: i64, at_ms: i64) -> String {
    let secs = ((now_ms - at_ms) / 1000).max(0);
    match secs {
        0..=59 => "now".to_string(),
        60..=3599 => format!("{}m", secs / 60),
        3600..=86_399 => format!("{}h", secs / 3600),
        _ => format!("{}d", secs / 86_400),
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn query_string(pairs: &[(&str, String)]) -> String {
    if pairs.is_empty() {
        return String::new();
    }
    let encoded: Vec<String> = pairs
        .iter()
        .map(|(k, v)| format!("{k}={}", urlencode(v)))
        .collect();
    format!("?{}", encoded.join("&"))
}

pub(crate) fn urlencode(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for byte in raw.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(byte as char),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn read_stdin() -> Result<String, CliError> {
    let mut buf = String::new();
    std::io::stdin()
        .read_to_string(&mut buf)
        .map_err(|e| CliError::Usage(format!("failed to read stdin: {e}")))?;
    Ok(buf)
}

/// Text from `--text` or `--body-file`; `-` means stdin for either.
fn text_input(text: Option<String>, file: Option<String>) -> Result<String, CliError> {
    let value = match (text, file) {
        (Some(_), Some(_)) => {
            return Err(CliError::Usage("use either --text or --body-file, not both".into()))
        }
        (Some(t), None) if t == "-" => read_stdin()?,
        (Some(t), None) => t,
        (None, Some(f)) if f == "-" => read_stdin()?,
        (None, Some(f)) => std::fs::read_to_string(&f)
            .map_err(|e| CliError::Usage(format!("failed to read '{f}': {e}")))?,
        (None, None) => {
            return Err(CliError::Usage("give the comment with --text or --body-file".into()))
        }
    };
    let value = value.trim().to_string();
    if value.is_empty() {
        return Err(CliError::Usage("the comment is empty".into()));
    }
    Ok(value)
}

fn space_label(space_id: &Option<String>, spaces: &[SpaceInfo]) -> String {
    match space_id {
        None => "Default".to_string(),
        Some(id) => spaces
            .iter()
            .find(|s| &s.id == id)
            .map(|s| s.name.clone())
            .unwrap_or_else(|| short_id(id).to_string()),
    }
}

fn payload_summary(payload: &Value) -> String {
    match payload {
        Value::Null => String::new(),
        Value::Object(map) => map
            .iter()
            .filter_map(|(k, v)| {
                let text = match v {
                    Value::String(s) if s.is_empty() => return None,
                    Value::String(s) => s.clone(),
                    Value::Null => return None,
                    other => other.to_string(),
                };
                Some(format!("{k}={text}"))
            })
            .collect::<Vec<_>>()
            .join(" "),
        other => other.to_string(),
    }
}

fn item_line(item: &WorkItem, bots: &HashMap<String, String>, now: i64) -> String {
    let bot = bots
        .get(&item.bot_id)
        .map(|h| format!("@{h}"))
        .unwrap_or_else(|| short_id(&item.bot_id).to_string());
    let mut line = format!(
        "{:<8} {:<9} {:<14} {:>4}  {}",
        item.name(),
        item.status,
        bot,
        ago(now, item.updated_at),
        item.title
    );
    if !item.waiting_on.is_empty() {
        line.push_str(&format!("  (waiting on: {})", item.waiting_on));
    }
    if let Some(from) = &item.requested_by_handle {
        line.push_str(&format!("  (from @{from})"));
    }
    if item.stale {
        line.push_str("  [stale]");
    }
    line
}

// --- Bot management ---------------------------------------------------------------------

/// The Bot living in `terminal_id`, if any.
pub(crate) async fn bot_for_terminal(client: &HubClient, terminal_id: &str) -> Result<Option<TerminalBot>, CliError> {
    let path = format!("/terminal-bots/by-terminal/{}", urlencode(terminal_id));
    let resp: ByTerminal = client.call_bot(Method::GET, &path, None, None).await?;
    Ok(resp.bot)
}

pub async fn list_bots_raw(client: &HubClient, space: Option<&str>) -> Result<Vec<Value>, CliError> {
    let query = match space {
        None => String::new(),
        Some(arg) => match resolve_space_arg(client, arg).await? {
            None => query_string(&[("unscoped", "true".to_string())]),
            Some(id) => query_string(&[("space_id", id)]),
        },
    };
    client
        .call_bot(Method::GET, &format!("/terminal-bots{query}"), None, None)
        .await
}

pub async fn list_archived_bots_raw(client: &HubClient, space: Option<&str>) -> Result<Vec<Value>, CliError> {
    let query = match space {
        None => String::new(),
        Some(arg) => match resolve_space_arg(client, arg).await? {
            None => query_string(&[("unscoped", "true".to_string())]),
            Some(id) => query_string(&[("space_id", id)]),
        },
    };
    client
        .call_bot(
            Method::GET,
            &format!("/terminal-bots/archived{query}"),
            None,
            terminal_id_from_env().as_deref(),
        )
        .await
}

fn bot_due_status_summary(bot: &TerminalBot) -> String {
    let mut parts = Vec::new();
    if let Some(due) = bot.due_at.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let label = bot
            .due_label
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("截止");
        parts.push(format!("[{label} {due}]"));
    }
    if let Some(status) = bot.status_text.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        parts.push(status.to_string());
    }
    parts.join(" ")
}

fn bot_line(bot: &TerminalBot, spaces: &[SpaceInfo], show_group: bool, show_due_status: bool) -> String {
    let role = if bot.role.is_empty() { "-" } else { bot.role.as_str() };
    let status_col = if show_due_status {
        let s = bot_due_status_summary(bot);
        if s.is_empty() {
            role.to_string()
        } else {
            s
        }
    } else {
        role.to_string()
    };
    if show_group {
        let group = bot.group.as_deref().filter(|g| !g.is_empty()).unwrap_or("-");
        format!(
            "{:<10} {:<16} {:<18} {:<14} {:<14} {:<4} {}",
            short_id(&bot.id),
            format!("@{}", bot.handle),
            bot.name,
            space_label(&bot.space_id, spaces),
            group,
            if bot.is_manager { "★" } else { "" },
            status_col
        )
    } else {
        format!(
            "{:<10} {:<16} {:<18} {:<14} {:<4} {}",
            short_id(&bot.id),
            format!("@{}", bot.handle),
            bot.name,
            space_label(&bot.space_id, spaces),
            if bot.is_manager { "★" } else { "" },
            status_col
        )
    }
}

/// Print the Terminal Bots table (header + rows).
pub async fn print_terminal_bots(client: &HubClient, bots: &[Value]) {
    let spaces = client.spaces().await.unwrap_or_default();
    let parsed: Vec<TerminalBot> = bots
        .iter()
        .filter_map(|value| serde_json::from_value::<TerminalBot>(value.clone()).ok())
        .collect();
    let show_group = parsed
        .iter()
        .any(|b| b.group.as_deref().is_some_and(|g| !g.trim().is_empty()));
    let show_due_status = parsed.iter().any(|b| {
        b.due_at.as_deref().is_some_and(|s| !s.trim().is_empty())
            || b.status_text.as_deref().is_some_and(|s| !s.trim().is_empty())
    });
    let tail_header = if show_due_status { "DUE / STATUS / ROLE" } else { "ROLE" };
    super::out_line("Terminal Bots");
    if show_group {
        super::out_line(&format!(
            "{:<10} {:<16} {:<18} {:<14} {:<14} {:<4} {}",
            "ID", "HANDLE", "NAME", "SPACE", "GROUP", "MGR", tail_header
        ));
    } else {
        super::out_line(&format!(
            "{:<10} {:<16} {:<18} {:<14} {:<4} {}",
            "ID", "HANDLE", "NAME", "SPACE", "MGR", tail_header
        ));
    }
    for bot in &parsed {
        super::out_line(&bot_line(bot, &spaces, show_group, show_due_status));
    }
}

pub async fn show(client: &HubClient, bot: Option<String>, json_out: bool) -> Result<(), CliError> {
    let raw_list = list_bots_raw(client, None).await?;
    let parsed: Vec<(TerminalBot, Value)> = raw_list
        .into_iter()
        .filter_map(|v| from_value::<TerminalBot>(v.clone()).ok().map(|b| (b, v)))
        .collect();
    let (target, raw) = match bot.as_deref() {
        Some(q) => {
            let bots_only: Vec<TerminalBot> = parsed.iter().map(|(b, _)| b.clone()).collect();
            let matched = resolve_terminal_bot(q, &bots_only)?.id.clone();
            parsed
                .into_iter()
                .find(|(b, _)| b.id == matched)
                .ok_or_else(|| CliError::Usage(format!("no Bot matching '{q}'")))?
        }
        None => {
            let terminal_id = need_terminal("`offdesk bot show` without a <bot> argument")?;
            let current = bot_for_terminal(client, &terminal_id)
                .await?
                .ok_or_else(|| CliError::Usage("not a bot terminal — run `offdesk bot adopt` first".into()))?;
            parsed
                .into_iter()
                .find(|(b, _)| b.id == current.id)
                .unwrap_or_else(|| (current.clone(), json!({
                    "id": current.id,
                    "name": current.name,
                    "handle": current.handle,
                    "role": current.role,
                    "group": current.group,
                    "due_at": current.due_at,
                    "due_label": current.due_label,
                    "status_text": current.status_text,
                    "space_id": current.space_id,
                    "terminal_id": current.terminal_id,
                    "is_manager": current.is_manager,
                })))
        }
    };
    if json_out {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let spaces = client.spaces().await.unwrap_or_default();
    super::out_line(&format!(
        "{} (@{}){}",
        target.name,
        target.handle,
        if target.is_manager { " ★" } else { "" }
    ));
    super::out_line(&format!("  ID:          {}", target.id));
    super::out_line(&format!("  Space:       {}", space_label(&target.space_id, &spaces)));
    if let Some(g) = target.group.as_deref().filter(|s| !s.trim().is_empty()) {
        super::out_line(&format!("  Group:       {g}"));
    }
    if !target.role.trim().is_empty() {
        super::out_line(&format!("  Role:        {}", target.role));
    }
    if let Some(due) = target.due_at.as_deref().filter(|s| !s.trim().is_empty()) {
        let label = target.due_label.as_deref().filter(|s| !s.trim().is_empty()).unwrap_or("截止");
        super::out_line(&format!("  Due:         {due} ({label})"));
    } else if let Some(label) = target.due_label.as_deref().filter(|s| !s.trim().is_empty()) {
        super::out_line(&format!("  Due label:   {label}"));
    }
    if let Some(status) = target.status_text.as_deref().filter(|s| !s.trim().is_empty()) {
        super::out_line(&format!("  Status:      {status}"));
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub async fn adopt(
    client: &HubClient,
    terminal: Option<String>,
    name: String,
    role: Option<String>,
    handle: Option<String>,
    group: Option<String>,
    space: Option<String>,
    manager: bool,
    json: bool,
) -> Result<(), CliError> {
    let terminal_id = match terminal {
        Some(t) => resolve_terminal_arg(client, &t).await?,
        None => need_terminal("`offdesk bot adopt` without --terminal")?,
    };
    let mut body = json!({ "terminal_id": terminal_id, "name": name });
    if manager {
        body["is_manager"] = json!(true);
    }
    if let Some(role) = role {
        body["role"] = json!(role);
    }
    if let Some(handle) = handle {
        body["handle"] = json!(handle.trim().trim_start_matches('@'));
    }
    if let Some(group) = group {
        let trimmed = group.trim();
        if !trimmed.is_empty() {
            body["group"] = json!(trimmed);
        }
    }
    if let Some(space) = space {
        if let Some(id) = resolve_space_arg(client, &space).await? {
            body["space_id"] = json!(id);
        }
    }
    let raw: Value = client.call_bot(Method::POST, "/terminal-bots", Some(&body), None).await?;
    if json {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let bot: TerminalBot = from_value(raw)?;
    let spaces = client.spaces().await.unwrap_or_default();
    super::out_line(&format!(
        "Adopted terminal {} as {} {} (@{}) in {}.",
        short_id(&bot.terminal_id),
        if bot.is_manager { "manager Bot" } else { "Bot" },
        bot.name,
        bot.handle,
        space_label(&bot.space_id, &spaces)
    ));
    Ok(())
}

async fn resolve_terminal_arg(client: &HubClient, query: &str) -> Result<String, CliError> {
    // A prefix is resolved against the live terminal list; anything else goes to the hub
    // as given, which answers "terminal not found" for an unknown id.
    match super::resolve_terminal(client, query).await {
        Ok(terminal) => Ok(terminal.id),
        Err(CliError::Usage(message)) if message.contains("ambiguous") => Err(CliError::Usage(message)),
        Err(CliError::Usage(_)) => Ok(query.trim().to_string()),
        Err(other) => Err(other),
    }
}

fn from_value<T: for<'de> Deserialize<'de>>(value: Value) -> Result<T, CliError> {
    serde_json::from_value(value)
        .map_err(|e| CliError::Protocol(format!("unexpected hub response: {e}")))
}

pub async fn whoami(client: &HubClient, json: bool) -> Result<(), CliError> {
    let bot = match terminal_id_from_env() {
        Some(id) => bot_for_terminal(client, &id).await?,
        None => None,
    };
    let Some(bot) = bot else {
        if json {
            super::out_line(&super::json_pretty(&json!({ "bot": null }))?);
        } else {
            super::out_line("this terminal is not a Bot");
        }
        std::process::exit(1);
    };
    if json {
        super::out_line(&super::json_pretty(&json!({
            "bot": {
                "id": bot.id, "name": bot.name, "handle": bot.handle, "role": bot.role,
                "space_id": bot.space_id, "terminal_id": bot.terminal_id,
            }
        }))?);
        return Ok(());
    }
    let spaces = client.spaces().await.unwrap_or_default();
    super::out_line(&format!(
        "You are Bot {} (@{}) in Space {}",
        bot.name,
        bot.handle,
        space_label(&bot.space_id, &spaces)
    ));
    if !bot.role.is_empty() {
        super::out_line(&format!("Role: {}", bot.role));
    }
    Ok(())
}

/// The Bot a command targets: the named one, else this terminal's.
async fn target_bot(client: &HubClient, query: Option<&str>) -> Result<TerminalBot, CliError> {
    match query {
        Some(q) => {
            let raw: Vec<Value> = list_bots_raw(client, None).await?;
            let bots: Vec<TerminalBot> = raw.into_iter().filter_map(|v| from_value(v).ok()).collect();
            resolve_terminal_bot(q, &bots).cloned()
        }
        None => {
            let terminal_id = need_terminal("this command without a <bot> argument")?;
            bot_for_terminal(client, &terminal_id)
                .await?
                .ok_or_else(|| CliError::Usage("not a bot terminal — run `offdesk bot adopt` first".into()))
        }
    }
}

pub async fn archive(client: &HubClient, bot: Option<String>, force: bool) -> Result<(), CliError> {
    let target = target_bot(client, bot.as_deref()).await?;
    let path = if force {
        format!("/terminal-bots/{}?force=true", target.id)
    } else {
        format!("/terminal-bots/{}", target.id)
    };
    let _: Value = client
        .call_bot(Method::DELETE, &path, None, terminal_id_from_env().as_deref())
        .await?;
    super::out_line(&format!(
        "Archived Bot {} (@{}). The terminal itself is untouched.",
        target.name, target.handle
    ));
    Ok(())
}

pub async fn restore(client: &HubClient, bot: String, json_out: bool) -> Result<(), CliError> {
    let raw_archived = list_archived_bots_raw(client, None).await?;
    let archived: Vec<TerminalBot> = raw_archived
        .into_iter()
        .filter_map(|v| from_value(v).ok())
        .collect();
    let target = resolve_terminal_bot(&bot, &archived)?;
    let path = format!("/terminal-bots/{}/restore", target.id);
    let raw: Value = client
        .call_bot(Method::POST, &path, None, terminal_id_from_env().as_deref())
        .await?;
    if json_out {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let restored: TerminalBot = from_value(raw)?;
    let spaces = client.spaces().await.unwrap_or_default();
    super::out_line(&format!(
        "Restored Bot {} (@{}) in {}.",
        restored.name,
        restored.handle,
        space_label(&restored.space_id, &spaces)
    ));
    Ok(())
}

pub async fn restart(
    client: &HubClient,
    bot: String,
    force: bool,
    fresh: bool,
    json_out: bool,
) -> Result<(), CliError> {
    let target = target_bot(client, Some(&bot)).await?;
    let path = format!("/terminal-bots/{}/restart", target.id);
    let body = json!({
        "force": force,
        "fresh": fresh,
    });
    let raw: Value = client
        .call_bot(
            Method::POST,
            &path,
            Some(&body),
            terminal_id_from_env().as_deref(),
        )
        .await?;
    if json_out {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let updated = raw
        .get("bot")
        .cloned()
        .and_then(|v| from_value::<TerminalBot>(v).ok())
        .unwrap_or(target);
    let suffix = match (fresh, force) {
        (true, true) => " (fresh session, forced)",
        (true, false) => " (fresh session)",
        (false, true) => " (forced)",
        (false, false) => "",
    };
    super::out_line(&format!(
        "Restarted Bot {} (@{}) in place{}.",
        updated.name, updated.handle, suffix
    ));
    Ok(())
}

pub fn resolve_runtime_mode_args(
    bot: Option<String>,
    mode: Option<String>,
    all: bool,
) -> Result<(Option<String>, String), CliError> {
    if all {
        if bot.is_some() && mode.is_some() {
            return Err(CliError::Usage(
                "cannot pass both <BOT> and `--all`; use `offdesk bot runtime-mode --all <structured|pty>`"
                    .into(),
            ));
        }
        let target_mode = mode
            .or(bot)
            .ok_or_else(|| {
                CliError::Usage(
                    "missing target mode; use `offdesk bot runtime-mode --all <structured|pty>`"
                        .into(),
                )
            })?
            .trim()
            .to_ascii_lowercase();
        if target_mode != "structured" && target_mode != "pty" {
            return Err(CliError::Usage(format!(
                "invalid runtime mode '{target_mode}'; expected 'structured' or 'pty'"
            )));
        }
        return Ok((None, target_mode));
    }
    let bot = bot.ok_or_else(|| {
        CliError::Usage(
            "missing <BOT>; pass a Bot @handle/id or `--all <structured|pty>`".into(),
        )
    })?;
    let target_mode = mode
        .ok_or_else(|| {
            CliError::Usage(
                "missing <MODE>; expected `structured` or `pty` (e.g. `offdesk bot runtime-mode <bot> structured`)"
                    .into(),
            )
        })?
        .trim()
        .to_ascii_lowercase();
    if target_mode != "structured" && target_mode != "pty" {
        return Err(CliError::Usage(format!(
            "invalid runtime mode '{target_mode}'; expected 'structured' or 'pty'"
        )));
    }
    Ok((Some(bot), target_mode))
}

#[allow(clippy::too_many_arguments)]
pub async fn runtime_mode(
    client: &HubClient,
    bot: Option<String>,
    mode: Option<String>,
    all: bool,
    wake: Option<bool>,
    carry_context: bool,
    force: bool,
    json_out: bool,
) -> Result<(), CliError> {
    let (target_bot_arg, mode) = resolve_runtime_mode_args(bot, mode, all)?;
    if target_bot_arg.is_none() {
        return runtime_mode_all(client, &mode, wake, carry_context, force, json_out).await;
    }
    let bot = target_bot_arg.unwrap();
    let target = target_bot(client, Some(&bot)).await?;
    let path = format!("/terminal-bots/{}/runtime-mode", target.id);
    let mut body = json!({
        "mode": mode,
        "carry_context": carry_context,
        "force": force,
    });
    if let Some(w) = wake {
        body["wake"] = json!(w);
    }
    let raw: Value = client
        .call_bot(
            Method::POST,
            &path,
            Some(&body),
            terminal_id_from_env().as_deref(),
        )
        .await?;
    if json_out {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let updated = raw
        .get("bot")
        .cloned()
        .and_then(|v| from_value::<TerminalBot>(v).ok())
        .unwrap_or(target);
    let sid = raw
        .get("structured_session_id")
        .and_then(|v| v.as_str())
        .or(updated.structured_session_id.as_deref())
        .filter(|s| !s.is_empty());
    let effective_mode = updated.runtime_mode.as_deref().unwrap_or(&mode);
    let resumed = raw
        .get("resumed_session_ref")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty());
    let mut details = Vec::new();
    if let Some(sid) = sid {
        details.push(format!("session={}", short_id(sid)));
    }
    if let Some(r) = resumed {
        details.push(format!("resumed={}", short_id(r)));
    }
    let detail_str = if details.is_empty() {
        String::new()
    } else {
        format!(" ({})", details.join(", "))
    };
    super::out_line(&format!(
        "Switched Bot {} (@{}) runtime mode to {}{}.",
        updated.name, updated.handle, effective_mode, detail_str
    ));
    Ok(())
}

async fn runtime_mode_all(
    client: &HubClient,
    mode: &str,
    wake: Option<bool>,
    carry_context: bool,
    force: bool,
    json_out: bool,
) -> Result<(), CliError> {
    let raw_list = list_bots_raw(client, None).await?;
    let mut results: Vec<Value> = Vec::new();
    let mut switched = 0usize;
    let mut already = 0usize;
    let mut skipped_busy = 0usize;
    let mut failed = 0usize;
    let tid_env = terminal_id_from_env();

    for item in raw_list {
        let Some(id) = item.get("id").and_then(|v| v.as_str()) else {
            continue;
        };
        let handle = item.get("handle").and_then(|v| v.as_str()).unwrap_or("");
        let name = item.get("name").and_then(|v| v.as_str()).unwrap_or(handle);
        let cur_mode = item
            .get("runtime_mode")
            .and_then(|v| v.as_str())
            .unwrap_or("pty");
        let run_status = item
            .get("run_status")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let sleep_state = item
            .get("sleep_state")
            .and_then(|v| v.as_str())
            .unwrap_or("active");

        if cur_mode == mode {
            already += 1;
            results.push(json!({ "id": id, "handle": handle, "name": name, "status": "already" }));
            continue;
        }
        if !force && matches!(run_status, "working" | "waiting") {
            skipped_busy += 1;
            results.push(json!({ "id": id, "handle": handle, "name": name, "status": "skipped_busy", "run_status": run_status }));
            if !json_out {
                super::out_line(&format!(
                    "  [skip-busy] {name} (@{handle}) — currently {run_status} (pass --force to include)"
                ));
            }
            continue;
        }

        let path = format!("/terminal-bots/{id}/runtime-mode");
        let mut body = json!({
            "mode": mode,
            "carry_context": carry_context,
            "force": force,
        });
        if let Some(w) = wake {
            body["wake"] = json!(w);
        }
        match client
            .call_bot::<Value>(Method::POST, &path, Some(&body), tid_env.as_deref())
            .await
        {
            Ok(resp) => {
                switched += 1;
                let sid = resp
                    .get("structured_session_id")
                    .and_then(|v| v.as_str())
                    .map(short_id);
                let lazy = sleep_state == "hibernated" && wake != Some(true);
                results.push(json!({
                    "id": id,
                    "handle": handle,
                    "name": name,
                    "status": "switched",
                    "lazy": lazy,
                    "structured_session_id": resp.get("structured_session_id"),
                }));
                if !json_out {
                    let tag = if lazy { "lazy" } else { "live" };
                    let sid_part = sid.map(|s| format!(" session={s}")).unwrap_or_default();
                    super::out_line(&format!(
                        "  [ok/{tag}] {name} (@{handle}) -> {mode}{sid_part}"
                    ));
                }
            }
            Err(err) => {
                failed += 1;
                results.push(json!({
                    "id": id,
                    "handle": handle,
                    "name": name,
                    "status": "failed",
                    "error": err.to_string(),
                }));
                if !json_out {
                    super::out_line(&format!(
                        "  [fail] {name} (@{handle}): {err}"
                    ));
                }
            }
        }
    }

    if json_out {
        super::out_line(&super::json_pretty(&json!({
            "mode": mode,
            "switched": switched,
            "already": already,
            "skipped_busy": skipped_busy,
            "failed": failed,
            "results": results,
        }))?);
    } else {
        super::out_line(&format!(
            "Done: switched={switched}, already={already}, skipped_busy={skipped_busy}, failed={failed}."
        ));
    }
    if failed > 0 {
        return Err(CliError::Protocol(format!(
            "{failed} Bot(s) failed to switch to {mode}"
        )));
    }
    Ok(())
}

pub struct ForkBotArgs {
    pub terminal_id: String,
    pub name: String,
    pub handle: Option<String>,
    pub role: Option<String>,
    pub group: Option<String>,
    pub space: Option<String>,
    pub inherit_soul: bool,
    pub inherit_rules: bool,
    pub json: bool,
}

#[derive(Debug, Deserialize)]
struct ForkBotResult {
    bot: TerminalBot,
    #[serde(default)]
    source_bot: Option<TerminalBot>,
    #[serde(default)]
    copied_soul: bool,
    #[serde(default)]
    copied_rules: usize,
}

pub async fn fork(client: &HubClient, args: ForkBotArgs) -> Result<(), CliError> {
    let terminal_id = resolve_terminal_arg(client, &args.terminal_id).await?;
    let mut body = json!({
        "terminal_id": terminal_id,
        "name": args.name,
        "inherit_soul": args.inherit_soul,
        "inherit_rules": args.inherit_rules,
    });
    if let Some(handle) = args.handle {
        let trimmed = handle.trim().trim_start_matches('@');
        if !trimmed.is_empty() {
            body["handle"] = json!(trimmed);
        }
    }
    if let Some(role) = args.role {
        body["role"] = json!(role);
    }
    if let Some(group) = args.group {
        let trimmed = group.trim();
        if !trimmed.is_empty() {
            body["group"] = json!(trimmed);
        }
    }
    if let Some(space) = args.space {
        match resolve_space_arg(client, &space).await? {
            Some(id) => body["space_id"] = json!(id),
            None => body["space_id"] = json!(""),
        }
    }
    let raw: Value = client
        .call_bot(
            Method::POST,
            "/terminal-bots/fork-from-session",
            Some(&body),
            terminal_id_from_env().as_deref(),
        )
        .await?;
    if args.json {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let res: ForkBotResult = from_value(raw)?;
    let spaces = client.spaces().await.unwrap_or_default();
    let mut extras = Vec::new();
    if let Some(src) = res.source_bot {
        extras.push(format!("detached from @{}", src.handle));
    }
    if res.copied_soul {
        extras.push("copied SOUL".to_string());
    }
    if res.copied_rules > 0 {
        extras.push(format!("copied {} rules", res.copied_rules));
    }
    let suffix = if extras.is_empty() {
        String::new()
    } else {
        format!(" ({})", extras.join(", "))
    };
    super::out_line(&format!(
        "Forked session {} into Bot {} (@{}) in {}{}.",
        short_id(&res.bot.terminal_id),
        res.bot.name,
        res.bot.handle,
        space_label(&res.bot.space_id, &spaces),
        suffix
    ));
    Ok(())
}

const MAX_AVATAR_FILE_BYTES: usize = 512 * 1024;

pub const BUILTIN_AVATARS: &[(&str, &str, &str)] = &[
    ("product", "产品", "Product"),
    ("dev", "开发", "Engineering"),
    ("design", "设计", "Design"),
    ("growth", "增长", "Growth"),
    ("support", "客服", "Support"),
    ("writing", "写作", "Writing"),
    ("data", "数据", "Data"),
    ("qa", "测试", "QA"),
    ("ops", "运维", "Ops"),
    ("security", "安全", "Security"),
    ("finance", "财务", "Finance"),
    ("legal", "法务", "Legal"),
    ("translate", "翻译", "Translation"),
    ("research", "研究", "Research"),
    ("schedule", "日程", "Scheduling"),
    ("hr", "人事", "HR"),
    ("sales", "销售", "Sales"),
    ("marketing", "市场", "Marketing"),
    ("night", "值班", "On-call"),
    ("intern", "助理", "Assistant"),
];

pub const PRESET_AVATAR_COLORS: &[&str] = &[
    "#6EE7B7", "#FFD84D", "#FFA3A8", "#7DD3FC", "#C4B5FD", "#FDBA74",
    "#67E8F9", "#BEF264", "#F9A8D4", "#818CF8", "#F2D3B3", "#5EEAD4",
];

pub struct SetBotArgs {
    pub bot: Option<String>,
    pub name: Option<String>,
    pub handle: Option<String>,
    pub role: Option<String>,
    pub group: Option<String>,
    pub due: Option<String>,
    pub due_label: Option<String>,
    pub status_text: Option<String>,
    pub avatar: Option<String>,
    pub color: Option<String>,
    pub avatar_file: Option<String>,
    pub clear_avatar_image: bool,
    pub space: Option<String>,
    pub is_manager: Option<bool>,
}

fn is_auto_reset(raw: &str) -> bool {
    let v = raw.trim();
    v.is_empty() || v.eq_ignore_ascii_case("auto") || v.eq_ignore_ascii_case("none")
}

fn sniff_image_mime(path: &std::path::Path, bytes: &[u8]) -> Result<&'static str, CliError> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Ok("image/png");
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Ok("image/jpeg");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Ok("image/webp");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Ok("image/gif");
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("svg") => Ok("image/svg+xml"),
        Some("png") => Ok("image/png"),
        Some("jpg") | Some("jpeg") => Ok("image/jpeg"),
        Some("webp") => Ok("image/webp"),
        Some("gif") => Ok("image/gif"),
        _ => Err(CliError::Usage(format!(
            "unsupported image format for '{}'; use PNG, JPEG, WebP, GIF, or SVG",
            path.display()
        ))),
    }
}

fn encode_avatar_file(file_path: &str) -> Result<String, CliError> {
    use base64::Engine;
    let path = std::path::Path::new(file_path);
    let bytes = std::fs::read(path)
        .map_err(|e| CliError::Usage(format!("failed to read avatar file '{file_path}': {e}")))?;
    if bytes.is_empty() {
        return Err(CliError::Usage(format!("avatar file '{file_path}' is empty")));
    }
    if bytes.len() > MAX_AVATAR_FILE_BYTES {
        return Err(CliError::Usage(format!(
            "avatar file '{file_path}' is {} bytes (max {} bytes; resize to e.g. 256x256 PNG/WebP first)",
            bytes.len(),
            MAX_AVATAR_FILE_BYTES
        )));
    }
    let mime = sniff_image_mime(path, &bytes)?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:{mime};base64,{encoded}"))
}

pub fn list_avatars(json_out: bool) {
    if json_out {
        let payload = json!({
            "avatars": BUILTIN_AVATARS
                .iter()
                .map(|(id, zh, en)| json!({ "id": id, "label_zh": zh, "label_en": en }))
                .collect::<Vec<_>>(),
            "colors": PRESET_AVATAR_COLORS,
        });
        if let Ok(text) = super::json_pretty(&payload) {
            super::out_line(&text);
        }
        return;
    }
    super::out_line("Built-in Agent avatars (`offdesk bot set --avatar <id> --color <hex>`):");
    for (id, zh, en) in BUILTIN_AVATARS {
        super::out_line(&format!("  {id:<12} {zh} / {en}"));
    }
    super::out_line("");
    super::out_line(&format!("Preset colors: {}", PRESET_AVATAR_COLORS.join(" ")));
    super::out_line("Custom image:  offdesk bot set --avatar-file <path-to-png-or-webp>");
}

#[allow(clippy::too_many_arguments)]
fn build_set_patch_body(
    name: Option<String>,
    handle: Option<String>,
    role: Option<String>,
    group: Option<Option<String>>,
    due_at: Option<Option<String>>,
    due_label: Option<Option<String>>,
    status_text: Option<Option<String>>,
    space_id: Option<Option<String>>,
    is_manager: Option<bool>,
    avatar_id: Option<Option<String>>,
    avatar_bg: Option<Option<String>>,
    avatar_image: Option<Option<String>>,
) -> serde_json::Map<String, Value> {
    let mut body = serde_json::Map::new();
    if let Some(name) = name {
        body.insert("name".into(), json!(name));
    }
    if let Some(handle) = handle {
        body.insert("handle".into(), json!(handle.trim().trim_start_matches('@')));
    }
    if let Some(role) = role {
        body.insert("role".into(), json!(role));
    }
    if let Some(group) = group {
        // Empty string clears the group by sending explicit null
        body.insert("group".into(), json!(group));
    }
    if let Some(due_at) = due_at {
        body.insert("due_at".into(), json!(due_at));
    }
    if let Some(due_label) = due_label {
        body.insert("due_label".into(), json!(due_label));
    }
    if let Some(status_text) = status_text {
        body.insert("status_text".into(), json!(status_text));
    }
    if let Some(space_id) = space_id {
        // `default` sends an explicit null (move to the Default Space)
        body.insert("space_id".into(), json!(space_id));
    }
    if let Some(is_manager) = is_manager {
        body.insert("is_manager".into(), json!(is_manager));
    }
    if let Some(avatar_id) = avatar_id {
        body.insert("avatar_id".into(), json!(avatar_id));
    }
    if let Some(avatar_bg) = avatar_bg {
        body.insert("avatar_bg".into(), json!(avatar_bg));
    }
    if let Some(avatar_image) = avatar_image {
        body.insert("avatar_image".into(), json!(avatar_image));
    }
    body
}

pub async fn set(client: &HubClient, args: SetBotArgs) -> Result<(), CliError> {
    if args.name.is_none()
        && args.handle.is_none()
        && args.role.is_none()
        && args.group.is_none()
        && args.due.is_none()
        && args.due_label.is_none()
        && args.status_text.is_none()
        && args.space.is_none()
        && args.is_manager.is_none()
        && args.avatar.is_none()
        && args.color.is_none()
        && args.avatar_file.is_none()
        && !args.clear_avatar_image
    {
        return Err(CliError::Usage(
            "nothing to change — pass --name, --handle, --role, --group, --due, --due-label, --status-text, --avatar, --color, --avatar-file, --clear-avatar-image, --space, --manager or --no-manager".into(),
        ));
    }
    let avatar_id = args.avatar.map(|raw| {
        if is_auto_reset(&raw) {
            None
        } else {
            Some(raw.trim().to_ascii_lowercase())
        }
    });
    let avatar_bg = args.color.map(|raw| {
        if is_auto_reset(&raw) {
            None
        } else {
            Some(raw.trim().to_string())
        }
    });
    let avatar_image = if args.clear_avatar_image {
        Some(None)
    } else if let Some(ref file_path) = args.avatar_file {
        Some(Some(encode_avatar_file(file_path)?))
    } else {
        None
    };

    let opt_clearable = |opt: Option<String>| -> Option<Option<String>> {
        opt.map(|raw| {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        })
    };
    let group = opt_clearable(args.group);
    let due_at = opt_clearable(args.due);
    let due_label = opt_clearable(args.due_label);
    let status_text = opt_clearable(args.status_text);
    let target = target_bot(client, args.bot.as_deref()).await?;
    let space_id = match args.space {
        Some(ref s) => Some(resolve_space_arg(client, s).await?),
        None => None,
    };
    let body = build_set_patch_body(
        args.name,
        args.handle,
        args.role,
        group,
        due_at,
        due_label,
        status_text,
        space_id,
        args.is_manager,
        avatar_id,
        avatar_bg,
        avatar_image,
    );
    let path = format!("/terminal-bots/{}", target.id);
    let updated: TerminalBot = client
        .call_bot(Method::PATCH, &path, Some(&Value::Object(body)), terminal_id_from_env().as_deref())
        .await?;
    let spaces = client.spaces().await.unwrap_or_default();
    let group_suffix = match updated.group.as_deref().filter(|g| !g.is_empty()) {
        Some(g) => format!(" [group: {g}]"),
        None => String::new(),
    };
    let due_status = bot_due_status_summary(&updated);
    let due_suffix = if due_status.is_empty() {
        String::new()
    } else {
        format!(" {due_status}")
    };
    super::out_line(&format!(
        "Updated {} {} (@{}) in {}{}{}.",
        if updated.is_manager { "manager Bot" } else { "Bot" },
        updated.name,
        updated.handle,
        space_label(&updated.space_id, &spaces),
        group_suffix,
        due_suffix,
    ));
    Ok(())
}

// --- bot model / engine inspection & switching ------------------------------------------

#[derive(Debug, Clone, Deserialize)]
pub struct BotRuntimeInfoResp {
    #[serde(default)]
    pub engine: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub sleep_state: Option<String>,
    #[serde(default)]
    pub installed_agents: Vec<offdesk_protocol::InstalledAgent>,
}

#[derive(Debug, Clone, Deserialize)]
struct SwitchBotModelResp {
    #[serde(default)]
    status: String,
    #[serde(default)]
    previous_engine: Option<String>,
    #[serde(default)]
    target_engine: String,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    effort: Option<String>,
    #[serde(default)]
    cross_engine: bool,
    #[serde(default)]
    carried_messages: usize,
    #[serde(default)]
    message: String,
}

pub struct BotModelArgs {
    pub model: Option<String>,
    pub engine: Option<String>,
    pub effort: Option<String>,
    pub bot: Option<String>,
    pub list: bool,
    pub carry_context: bool,
    pub json: bool,
}

pub async fn fetch_bot_runtime_info(
    client: &HubClient,
    bot_id: &str,
    terminal_id: Option<&str>,
) -> Result<BotRuntimeInfoResp, CliError> {
    let path = format!("/terminal-bots/{bot_id}/model");
    client
        .call_bot(Method::GET, &path, None, terminal_id)
        .await
}

pub async fn model(client: &HubClient, args: BotModelArgs) -> Result<(), CliError> {
    let target = target_bot(client, args.bot.as_deref()).await?;
    let terminal = terminal_id_from_env();
    let inspect_only =
        args.list || (args.model.is_none() && args.engine.is_none() && args.effort.is_none());

    if inspect_only {
        let path = format!("/terminal-bots/{}/model", target.id);
        let raw: Value = client
            .call_bot(Method::GET, &path, None, terminal.as_deref())
            .await?;
        if args.json {
            super::out_line(&super::json_pretty(&raw)?);
            return Ok(());
        }
        let info: BotRuntimeInfoResp = from_value(raw)?;
        super::out_line(&format!("{} (@{})", target.name, target.handle));
        super::out_line(&format!(
            "  Engine:  {}",
            info.engine.as_deref().unwrap_or("(unknown)")
        ));
        super::out_line(&format!(
            "  Model:   {}",
            info.model.as_deref().unwrap_or("(unknown)")
        ));
        if let Some(state) = info.sleep_state.as_deref() {
            super::out_line(&format!("  State:   {state}"));
        }
        if info.installed_agents.is_empty() {
            super::out_line("  Available engines/models: (none reported by machine)");
        } else {
            super::out_line("  Available engines & models:");
            for ag in &info.installed_agents {
                let ver = ag
                    .version
                    .as_deref()
                    .map(|v| format!(" ({v})"))
                    .unwrap_or_default();
                super::out_line(&format!("    - {}{ver}", ag.agent.as_str()));
                for opt in &ag.models {
                    let eff = if opt.efforts.is_empty() {
                        String::new()
                    } else {
                        format!(" [effort: {}]", opt.efforts.join(", "))
                    };
                    super::out_line(&format!("        {}  ({}){eff}", opt.id, opt.label));
                }
            }
        }
        return Ok(());
    }

    let mut body = serde_json::Map::new();
    if let Some(ref eng) = args.engine {
        let normalized = match eng.trim().to_ascii_lowercase().as_str() {
            "agy" => "antigravity".to_string(),
            other => other.to_string(),
        };
        body.insert("engine".into(), json!(normalized));
    }
    if let Some(ref m) = args.model {
        body.insert("model".into(), json!(m.trim()));
    }
    if let Some(ref e) = args.effort {
        body.insert("effort".into(), json!(e.trim().to_ascii_lowercase()));
    }
    body.insert("carry_context".into(), json!(args.carry_context));

    let path = format!("/terminal-bots/{}/model", target.id);
    let raw: Value = client
        .call_bot(
            Method::POST,
            &path,
            Some(&Value::Object(body)),
            terminal.as_deref(),
        )
        .await?;
    if args.json {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let resp: SwitchBotModelResp = from_value(raw)?;
    if !resp.message.is_empty() {
        super::out_line(&resp.message);
    } else {
        let transition = if resp.cross_engine {
            format!(
                "{} -> {}",
                resp.previous_engine.as_deref().unwrap_or("unknown"),
                resp.target_engine
            )
        } else {
            resp.target_engine.clone()
        };
        let extra = match (&resp.model, &resp.effort) {
            (Some(m), Some(e)) => format!(" ({m}, effort={e})"),
            (Some(m), None) => format!(" ({m})"),
            (None, Some(e)) => format!(" (effort={e})"),
            (None, None) => String::new(),
        };
        let carried = if resp.carried_messages > 0 {
            format!(", carried {} messages", resp.carried_messages)
        } else {
            String::new()
        };
        super::out_line(&format!(
            "[{}] {transition}{extra}{carried}",
            resp.status
        ));
    }
    Ok(())
}

// --- ledger -----------------------------------------------------------------------------

async fn bot_names(client: &HubClient) -> HashMap<String, String> {
    match list_bots_raw(client, None).await {
        Ok(raw) => raw
            .into_iter()
            .filter_map(|v| from_value::<TerminalBot>(v).ok())
            .map(|b| (b.id, b.handle))
            .collect(),
        Err(_) => HashMap::new(),
    }
}

pub async fn run_item(client: &HubClient, action: ItemAction) -> Result<(), CliError> {
    let terminal = terminal_id_from_env();
    let terminal = terminal.as_deref();
    match action {
        ItemAction::Add { title, body, done_means, status, json } => {
            need_terminal("`offdesk item add`")?;
            let mut payload = json!({ "title": title, "status": status });
            if let Some(body) = body {
                payload["body"] = json!(body);
            }
            if let Some(done_means) = done_means {
                payload["done_means"] = json!(done_means);
            }
            let raw: Value = client.call_bot(Method::POST, "/work-items", Some(&payload), terminal).await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let item: WorkItem = from_value(raw)?;
                super::out_line(&format!("{} {}", item.name(), item.title));
                super::out_line(&format!("Link: {}", item.link()));
            }
            Ok(())
        }
        ItemAction::Set { number, status, waiting_on, note } => {
            let mut payload = json!({ "status": status });
            if let Some(w) = waiting_on {
                payload["waiting_on"] = json!(w);
            }
            if let Some(n) = note {
                payload["note"] = json!(n);
            }
            patch_item(client, &number, payload, terminal).await
        }
        ItemAction::Done { number, note } => {
            patch_item(client, &number, json!({ "status": "done", "note": note }), terminal).await
        }
        ItemAction::Cancel { number, reason } => {
            patch_item(client, &number, json!({ "status": "canceled", "note": reason }), terminal).await
        }
        ItemAction::Comment { number, text, body_file } => {
            let n = parse_item_key(&number)?;
            let text = text_input(text, body_file)?;
            let path = format!("/work-items/{n}/comments");
            let _: Value = client
                .call_bot(Method::POST, &path, Some(&json!({ "text": text })), terminal)
                .await?;
            super::out_line(&format!("Commented on {n}"));
            Ok(())
        }
        ItemAction::List { requested, all, status, space, bot, json } => {
            let mut pairs: Vec<(&str, String)> = Vec::new();
            if all {
                pairs.push(("include_closed", "true".into()));
            }
            if let Some(status) = status {
                pairs.push(("status", status));
            }
            if let Some(space) = space {
                match resolve_space_arg(client, &space).await? {
                    None => pairs.push(("unscoped", "true".into())),
                    Some(id) => pairs.push(("space_id", id)),
                }
            }
            // Default scope: inside a Bot terminal, this Bot's own items
            if requested {
                need_terminal("`offdesk item list --requested`")?;
                pairs.push(("requested_by", "me".into()));
            } else if let Some(query) = bot {
                let target = target_bot(client, Some(&query)).await?;
                pairs.push(("bot_id", target.id));
            } else if let Some(id) = terminal {
                if let Some(me) = bot_for_terminal(client, id).await? {
                    pairs.push(("bot_id", me.id));
                }
            }
            let path = format!("/work-items{}", query_string(&pairs));
            // `requested_by=me` is answered for the Bot behind the terminal header
            let raw: Vec<Value> = client.call_bot(Method::GET, &path, None, requested.then_some(terminal).flatten()).await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
                return Ok(());
            }
            if raw.is_empty() {
                super::out_line("(no items)");
                return Ok(());
            }
            let names = bot_names(client).await;
            let now = now_ms();
            for value in raw {
                let item: WorkItem = from_value(value)?;
                super::out_line(&item_line(&item, &names, now));
            }
            Ok(())
        }
        ItemAction::Review { number, pr, diff_file, diff, note } => {
            let payload = review_payload(pr, diff_file, diff, note)?;
            review_action(client, &number, "review", payload, terminal).await
        }
        ItemAction::Accept { number, note } => {
            review_action(client, &number, "accept", json!({ "note": note }), terminal).await
        }
        ItemAction::Reject { number, note } => {
            review_action(client, &number, "reject", json!({ "note": note }), terminal).await
        }
        ItemAction::Show { number, json } => {
            let n = parse_item_key(&number)?;
            let raw: Value = client
                .call_bot(Method::GET, &format!("/work-items/{n}"), None, None)
                .await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
                return Ok(());
            }
            let detail: ItemDetail = from_value(raw)?;
            let names = bot_names(client).await;
            let now = now_ms();
            let item = &detail.item;
            super::out_line(&item_line(item, &names, now));
            super::out_line(&format!("Link: {}", item.link()));
            if item.stale || item.waited_days > 0 {
                super::out_line(&format!(
                    "Waited {}d{}",
                    item.waited_days,
                    if item.stale { " (stale)" } else { "" }
                ));
            }
            for (label, value) in [
                ("Done means", &item.done_means),
                ("Body", &item.body),
                ("Close note", &item.close_note),
            ] {
                if !value.is_empty() {
                    super::out_line(&format!("{label}: {value}"));
                }
            }
            super::out_line("Events:");
            for event in &detail.events {
                let actor = match (event.actor_kind.as_str(), event.actor_ref.as_deref()) {
                    ("bot", Some(id)) => names
                        .get(id)
                        .map(|h| format!("@{h}"))
                        .unwrap_or_else(|| short_id(id).to_string()),
                    (kind, _) => kind.to_string(),
                };
                super::out_line(&format!(
                    "  {:>3}  {:>4}  {:<12} {:<10} {}",
                    event.seq,
                    ago(now, event.at),
                    event.kind,
                    actor,
                    payload_summary(&event.payload)
                ));
            }
            Ok(())
        }
    }
}

/// The body of `item review`: exactly one of a PR link or a diff (file, or stdin for `-`).
pub fn review_payload(
    pr: Option<String>,
    diff_file: Option<String>,
    diff: Option<String>,
    note: Option<String>,
) -> Result<Value, CliError> {
    let mut payload = json!({});
    match (pr, diff_file, diff) {
        (Some(pr), None, None) => payload["pr"] = json!(pr),
        (None, Some(path), None) => payload["diff"] = json!(read_text_file(&path)?),
        (None, None, Some(source)) if source == "-" => payload["diff"] = json!(read_stdin()?),
        (None, None, Some(_)) => {
            return Err(CliError::Usage("--diff takes `-` (stdin); use --diff-file for a file".into()))
        }
        _ => return Err(CliError::Usage("give one of --pr <url>, --diff-file <file> or --diff -".into())),
    }
    if let Some(note) = note {
        payload["note"] = json!(note);
    }
    Ok(payload)
}

fn read_text_file(path: &str) -> Result<String, CliError> {
    std::fs::read_to_string(path).map_err(|e| CliError::Usage(format!("can't read {path}: {e}")))
}

/// POST `/work-items/{n}/{review|accept|reject}` and print the item's new state.
async fn review_action(
    client: &HubClient,
    number: &str,
    action: &str,
    payload: Value,
    terminal: Option<&str>,
) -> Result<(), CliError> {
    let n = parse_item_key(number)?;
    let item: WorkItem = client
        .call_bot(Method::POST, &format!("/work-items/{n}/{action}"), Some(&payload), terminal)
        .await?;
    super::out_line(&format!("{} {} -> {}", item.name(), item.title, item.status));
    super::out_line(&format!("Link: {}", item.link()));
    Ok(())
}

async fn patch_item(
    client: &HubClient,
    number: &str,
    payload: Value,
    terminal: Option<&str>,
) -> Result<(), CliError> {
    let n = parse_item_key(number)?;
    let item: WorkItem = client
        .call_bot(Method::PATCH, &format!("/work-items/{n}"), Some(&payload), terminal)
        .await?;
    let mut line = format!("{} {} -> {}", item.name(), item.title, item.status);
    if !item.waiting_on.is_empty() {
        line.push_str(&format!(" (waiting on: {})", item.waiting_on));
    }
    super::out_line(&line);
    super::out_line(&format!("Link: {}", item.link()));
    Ok(())
}

// --- ask --------------------------------------------------------------------------------

pub fn ask_payload(args: &AskArgs) -> Result<Value, CliError> {
    let mut payload = json!({
        "question": args.question,
        "options": args.options,
        "allow_free_text": !args.no_free_text,
    });
    if let Some(rec) = &args.recommended {
        payload["recommended"] = json!(rec);
    }
    if let Some(item) = &args.item {
        payload["item"] = json!(parse_item_key(item)?);
    }
    Ok(payload)
}

pub async fn ask(client: &HubClient, args: AskArgs) -> Result<(), CliError> {
    let terminal = need_terminal("`offdesk ask`")?;
    let payload = ask_payload(&args)?;
    let raw: Value = client
        .call_bot(Method::POST, "/bot-asks", Some(&payload), Some(&terminal))
        .await?;
    if args.json {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let id = raw.get("id").and_then(Value::as_str).unwrap_or("?");
    super::out_line(&format!(
        "Asked the user (ask {}). The answer will be typed into this terminal as \"[Offdesk] 用户回答了你的问题…\"; keep working on other things meanwhile.",
        short_id(id)
    ));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::client::{bot_status_error, TERMINAL_ID_HEADER};
    use crate::config::ResolvedConfig;
    use reqwest::StatusCode;

    fn space(id: &str, name: &str) -> SpaceInfo {
        serde_json::from_value(json!({
            "id": id, "name": name, "icon": null, "color": null, "default_cwd": null,
            "sort_order": 0, "created_at": 0, "updated_at": 0
        }))
        .unwrap()
    }

    fn bot(id: &str, handle: &str) -> TerminalBot {
        TerminalBot {
            id: id.into(),
            space_id: None,
            terminal_id: "t".into(),
            machine_id: String::new(),
            name: handle.into(),
            handle: handle.into(),
            role: String::new(),
            group: None,
            due_at: None,
            due_label: None,
            status_text: None,
            is_manager: false,
            engine: None,
            runtime_mode: None,
            structured_session_id: None,
        }
    }

    #[test]
    fn set_patch_body_includes_is_manager_group_handle_due_status_and_avatar_fields_when_requested() {
        let promote = build_set_patch_body(None, None, None, None, None, None, None, None, Some(true), None, None, None);
        assert_eq!(Value::Object(promote), json!({ "is_manager": true }));

        let demote = build_set_patch_body(None, None, None, None, None, None, None, Some(None), Some(false), None, None, None);
        assert_eq!(Value::Object(demote), json!({ "space_id": null, "is_manager": false }));

        let rename_only = build_set_patch_body(Some("Atlas".into()), None, None, None, None, None, None, None, None, None, None, None);
        assert!(!rename_only.contains_key("is_manager"));
        assert_eq!(Value::Object(rename_only), json!({ "name": "Atlas" }));

        let group_and_handle = build_set_patch_body(
            None,
            Some("@boao-ops".into()),
            None,
            Some(Some("核心中台".into())),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        );
        assert_eq!(
            Value::Object(group_and_handle),
            json!({ "handle": "boao-ops", "group": "核心中台" })
        );

        let clear_group = build_set_patch_body(None, None, None, Some(None), None, None, None, None, None, None, None, None);
        assert_eq!(Value::Object(clear_group), json!({ "group": null }));

        let due_and_status = build_set_patch_body(
            None,
            None,
            None,
            None,
            Some(Some("2026-12-30".into())),
            Some(Some("交期".into())),
            Some(Some("等客户补素材".into())),
            None,
            None,
            None,
            None,
            None,
        );
        assert_eq!(
            Value::Object(due_and_status),
            json!({
                "due_at": "2026-12-30",
                "due_label": "交期",
                "status_text": "等客户补素材"
            })
        );

        let clear_due = build_set_patch_body(
            None,
            None,
            None,
            None,
            Some(None),
            Some(None),
            Some(None),
            None,
            None,
            None,
            None,
            None,
        );
        assert_eq!(
            Value::Object(clear_due),
            json!({ "due_at": null, "due_label": null, "status_text": null })
        );

        let avatar_update = build_set_patch_body(
            Some("Nova".into()),
            None,
            Some("Growth strategist".into()),
            None,
            None,
            None,
            None,
            None,
            None,
            Some(Some("growth".into())),
            Some(Some("#7DD3FC".into())),
            Some(Some("data:image/png;base64,AAAA".into())),
        );
        assert_eq!(
            Value::Object(avatar_update),
            json!({
                "name": "Nova",
                "role": "Growth strategist",
                "avatar_id": "growth",
                "avatar_bg": "#7DD3FC",
                "avatar_image": "data:image/png;base64,AAAA"
            })
        );

        let clear_img = build_set_patch_body(None, None, None, None, None, None, None, None, None, Some(None), None, Some(None));
        assert_eq!(Value::Object(clear_img), json!({ "avatar_id": null, "avatar_image": null }));
    }

    #[test]
    fn encode_avatar_file_sniffs_png_and_rejects_oversized() {
        let dir = std::env::temp_dir().join(format!("offdesk-cli-avatar-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let png_path = dir.join("avatar.png");
        let png_bytes = [0x89u8, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x01];
        std::fs::write(&png_path, &png_bytes).unwrap();
        let encoded = encode_avatar_file(png_path.to_str().unwrap()).unwrap();
        assert!(encoded.starts_with("data:image/png;base64,"));

        let big_path = dir.join("huge.png");
        std::fs::write(&big_path, vec![0x89u8; MAX_AVATAR_FILE_BYTES + 1]).unwrap();
        assert!(encode_avatar_file(big_path.to_str().unwrap()).is_err());

        let bad_path = dir.join("notes.txt");
        std::fs::write(&bad_path, b"hello").unwrap();
        assert!(encode_avatar_file(bad_path.to_str().unwrap()).is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ls_marks_the_manager_and_tolerates_older_hubs() {
        let mut manager = bot("abcdef123456", "boss");
        manager.is_manager = true;
        manager.group = Some("核心中台".into());
        manager.due_at = Some("2026-12-30".into());
        manager.due_label = Some("交期".into());
        manager.status_text = Some("等客户补素材".into());
        let line = bot_line(&manager, &[], true, true);
        assert!(line.contains('★'));
        assert!(line.contains("核心中台"));
        assert!(line.contains("[交期 2026-12-30] 等客户补素材"));
        assert!(!bot_line(&bot("abcdef123457", "worker"), &[], false, false).contains('★'));
        // An older hub's JSON has no is_manager, group, or due/status fields.
        let parsed: TerminalBot = serde_json::from_value(json!({ "id": "x", "name": "n" })).unwrap();
        assert!(!parsed.is_manager);
        assert_eq!(parsed.group, None);
        assert_eq!(parsed.due_at, None);
        assert_eq!(parsed.due_label, None);
        assert_eq!(parsed.status_text, None);
    }

    #[test]
    fn a_task_is_linked_by_its_id() {
        let item = |more: Value| -> WorkItem {
            let mut raw = json!({ "id": "i-1", "number": 9, "ref": "ODK-31", "bot_id": "b", "title": "Plan [draft]", "status": "working" });
            raw.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            from_value(raw).unwrap()
        };
        assert_eq!(item(json!({})).link(), "[ODK-31 Plan (draft)](odk://task/i-1)");
        assert_eq!(item(json!({ "cloud_task_id": "c-1" })).link(), "[ODK-31 Plan (draft)](odk://task/c-1)");
    }

    #[test]
    fn a_task_is_its_ref_or_the_number_it_had() {
        for (raw, key) in [("12", "12"), ("#7", "7"), ("off-187", "OFF-187"), ("ODK-3", "ODK-3")] {
            assert_eq!(parse_item_key(raw).unwrap(), key);
        }
        let id = "1a111111-2222-4333-8444-555555555555";
        assert_eq!(parse_item_key(id).unwrap(), id);
        assert_eq!(parse_item_key(&format!("odk://task/{id}")).unwrap(), id);
        for raw in ["0", "abc", "", "ODK-0"] {
            assert!(parse_item_key(raw).is_err(), "{raw}");
        }
    }

    #[test]
    fn space_default_means_no_space_and_names_resolve() {
        let spaces = vec![space("sp-aaaa1111", "Work"), space("sp-bbbb2222", "Home")];
        assert_eq!(resolve_space_choice("default", &spaces).unwrap(), None);
        assert_eq!(resolve_space_choice("Default", &spaces).unwrap(), None);
        assert_eq!(resolve_space_choice("work", &spaces).unwrap().as_deref(), Some("sp-aaaa1111"));
        assert_eq!(resolve_space_choice("sp-bbbb", &spaces).unwrap().as_deref(), Some("sp-bbbb2222"));
        assert!(resolve_space_choice("nope", &spaces).is_err());
    }

    #[test]
    fn bots_resolve_by_handle_id_and_prefix() {
        let bots = vec![bot("abc12345", "atlas"), bot("abd99999", "probe")];
        assert_eq!(resolve_terminal_bot("@atlas", &bots).unwrap().id, "abc12345");
        assert_eq!(resolve_terminal_bot("PROBE", &bots).unwrap().id, "abd99999");
        assert_eq!(resolve_terminal_bot("abc1", &bots).unwrap().id, "abc12345");
        assert!(resolve_terminal_bot("ab", &bots).is_err(), "ambiguous prefix");
        assert!(resolve_terminal_bot("zzz", &bots).is_err());
    }

    #[test]
    fn text_input_rules() {
        assert_eq!(text_input(Some(" hi ".into()), None).unwrap(), "hi");
        assert!(text_input(None, None).is_err());
        assert!(text_input(Some("a".into()), Some("b".into())).is_err());
        assert!(text_input(Some("   ".into()), None).is_err());
    }

    #[test]
    fn ask_payload_maps_flags() {
        let args = AskArgs {
            question: "Ship?".into(),
            options: vec!["A".into(), "B".into()],
            recommended: Some("A".into()),
            item: Some("#3".into()),
            no_free_text: true,
            json: false,
        };
        let p = ask_payload(&args).unwrap();
        assert_eq!(p["options"], json!(["A", "B"]));
        assert_eq!(p["recommended"], "A");
        assert_eq!(p["item"], "3");
        assert_eq!(p["allow_free_text"], false);
    }

    #[test]
    fn hub_errors_map_to_actionable_one_liners() {
        let msg = |status: u16, error: &str| {
            bot_status_error(StatusCode::from_u16(status).unwrap(), &json!({ "error": error }).to_string())
                .to_string()
        };
        assert_eq!(
            msg(400, "not a bot terminal"),
            "not a bot terminal — run `offdesk bot adopt` first"
        );
        assert!(msg(400, "waiting requires waiting_on (what are you waiting for?)").contains("--waiting-on"));
        assert!(msg(400, "marking an item done requires a close note").contains("--note"));
        assert!(msg(400, "canceling requires a reason").contains("--reason"));
        assert_eq!(
            msg(403, "only the bot that owns this item or the owner can change it"),
            "only the owning Bot or the owner can change this item"
        );
        assert!(msg(403, "only a bot can ask; use a Bot terminal").contains("offdesk bot adopt"));
        assert_eq!(msg(404, "item not found"), "item not found");
        assert_eq!(msg(400, "an ask needs 1 to 6 options"), "an ask needs 1 to 6 options");
        assert!(msg(500, "DB error: x").contains("500"));
    }

    #[test]
    fn terminal_id_header_is_sent_only_when_known() {
        let client = HubClient::new(&ResolvedConfig {
            url: "http://127.0.0.1:1".into(),
            token: "tok".into(),
        })
        .unwrap();
        let with = client
            .bot_request(Method::GET, "/work-items", None, Some(" term-1 "))
            .build()
            .unwrap();
        assert_eq!(with.headers().get(TERMINAL_ID_HEADER).unwrap(), "term-1");
        let without = client.bot_request(Method::GET, "/work-items", None, None).build().unwrap();
        assert!(without.headers().get(TERMINAL_ID_HEADER).is_none());
        let blank = client.bot_request(Method::GET, "/work-items", None, Some("  ")).build().unwrap();
        assert!(blank.headers().get(TERMINAL_ID_HEADER).is_none());
    }

    #[test]
    fn age_formatting() {
        assert_eq!(ago(100_000, 100_000), "now");
        assert_eq!(ago(10_000_000, 10_000_000 - 120_000), "2m");
        assert_eq!(ago(10_000_000_000, 10_000_000_000 - 3 * 86_400_000), "3d");
    }
}
