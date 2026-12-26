use std::collections::HashMap;
use std::io::{IsTerminal, Read};

use serde::{Deserialize, Serialize};

use crate::client::HubClient;
use crate::commands::draft::{
    clean_tags, days_from_civil, draft_display_title, format_iso_date, load_space_names,
    local_tz_offset_secs, open_in_editor, parse_iso_date, read_file_or_stdin, resolve_draft_full,
    resolve_space_id,
};
use crate::commands::{json_pretty, out_line};
use crate::resolve::{resolve_prefix, short_id};
use crate::CliError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TodoInfo {
    pub id: String,
    /// Missing from a Hub before ODK-288
    #[serde(default, rename = "ref", skip_serializing_if = "Option::is_none")]
    pub task_ref: Option<String>,
    /// The item of the Bot that took it on
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_id: Option<String>,
    /// The Hub's own number for it, when its Cloud task has another
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_id: Option<String>,
    /// Its list on Offdesk Cloud; none is the person's own
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list_id: Option<String>,
    #[serde(default)]
    pub user_id: String,
    pub title: String,
    #[serde(default)]
    pub notes: String,
    pub status: String,
    #[serde(default)]
    pub priority: u8,
    #[serde(default)]
    pub due_date: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub inline_tags: Vec<String>,
    #[serde(default)]
    pub project_group: String,
    #[serde(default)]
    pub space_id: Option<String>,
    #[serde(default)]
    pub draft_id: Option<String>,
    #[serde(default)]
    pub source_terminal_id: Option<String>,
    #[serde(default)]
    pub completed_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub canceled_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

impl TodoInfo {
    pub fn name(&self) -> String {
        self.task_ref.clone().unwrap_or_else(|| short_id(&self.id).to_string())
    }

    /// The link to it for a chat reply (see `WorkItem::link`).
    pub fn link(&self) -> String {
        super::terminal_bots::task_link(&self.name(), &self.title, self.cloud_id.as_deref().unwrap_or(&self.id))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TodoCounts {
    pub inbox: u64,
    pub today: u64,
    pub overdue: u64,
    pub upcoming: u64,
    pub open: u64,
    pub done_today: u64,
}

#[derive(Serialize)]
pub struct CreateTodoPayload<'a> {
    pub title: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due_date: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub priority: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<&'a [String]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_group: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub space_id: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub draft_id: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_terminal_id: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub list_id: Option<&'a str>,
    /// Answer with the number it has on Cloud, when there is one.
    pub wait_cloud: bool,
}

#[derive(Serialize, Default)]
pub struct PatchTodoPayload<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub priority: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due_date: Option<Option<&'a str>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<&'a [String]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_group: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub space_id: Option<Option<&'a str>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub draft_id: Option<Option<&'a str>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub list_id: Option<Option<&'a str>>,
}

#[derive(Debug, Default, Clone)]
pub struct ListTodosQuery {
    pub view: Option<String>,
    pub today: Option<String>,
    pub space_id: Option<String>,
    pub include_unscoped: bool,
    pub project: Option<String>,
    pub draft_id: Option<String>,
    pub priority: Option<u8>,
    pub min_priority: Option<u8>,
    pub tags: Vec<String>,
    pub untagged: bool,
    pub q: Option<String>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}

impl ListTodosQuery {
    pub fn to_query_pairs(&self) -> Vec<(String, String)> {
        let mut out = Vec::new();
        if let Some(v) = &self.view {
            out.push(("view".into(), v.clone()));
        }
        if let Some(t) = &self.today {
            out.push(("today".into(), t.clone()));
        }
        if let Some(s) = &self.space_id {
            out.push(("space_id".into(), s.clone()));
        }
        if self.include_unscoped {
            out.push(("include_unscoped".into(), "true".into()));
        }
        if let Some(p) = &self.project {
            out.push(("project".into(), p.clone()));
        }
        if let Some(d) = &self.draft_id {
            out.push(("draft_id".into(), d.clone()));
        }
        if let Some(p) = self.priority {
            out.push(("priority".into(), p.to_string()));
        }
        if let Some(mp) = self.min_priority {
            out.push(("min_priority".into(), mp.to_string()));
        }
        if !self.tags.is_empty() {
            out.push(("tag".into(), self.tags.join(",")));
        }
        if self.untagged {
            out.push(("untagged".into(), "true".into()));
        }
        if let Some(q) = &self.q {
            out.push(("q".into(), q.clone()));
        }
        if let Some(l) = self.limit {
            out.push(("limit".into(), l.to_string()));
        }
        if let Some(o) = self.offset {
            out.push(("offset".into(), o.to_string()));
        }
        out
    }
}

#[derive(Debug, Default, Clone)]
pub struct TodoCountsQuery {
    pub today: Option<String>,
    pub space_id: Option<String>,
    pub include_unscoped: bool,
    pub project: Option<String>,
}

impl TodoCountsQuery {
    pub fn to_query_pairs(&self) -> Vec<(String, String)> {
        let mut out = Vec::new();
        if let Some(t) = &self.today {
            out.push(("today".into(), t.clone()));
        }
        if let Some(s) = &self.space_id {
            out.push(("space_id".into(), s.clone()));
        }
        if self.include_unscoped {
            out.push(("include_unscoped".into(), "true".into()));
        }
        if let Some(p) = &self.project {
            out.push(("project".into(), p.clone()));
        }
        out
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TodoView {
    Inbox,
    Today,
    Upcoming,
    Open,
    Done,
    Canceled,
    All,
}

impl TodoView {
    pub fn as_str(self) -> &'static str {
        match self {
            TodoView::Inbox => "inbox",
            TodoView::Today => "today",
            TodoView::Upcoming => "upcoming",
            TodoView::Open => "open",
            TodoView::Done => "done",
            TodoView::Canceled => "canceled",
            TodoView::All => "all",
        }
    }
}

pub struct AddOptions {
    pub text: Vec<String>,
    pub due: Option<String>,
    pub priority: Option<u8>,
    pub tags: Vec<String>,
    pub space: Option<String>,
    pub no_space: bool,
    pub project: Option<String>,
    /// A list on Offdesk Cloud, by key or name.
    pub list: Option<String>,
    pub note: Option<String>,
    pub file: Option<String>,
    pub draft: Option<String>,
    pub raw: bool,
    pub json: bool,
    /// The Bot this runs in does it itself.
    pub mine: bool,
    pub done_means: Option<String>,
    pub status: Option<String>,
    /// Don't look for a task like it first.
    pub new: bool,
}

pub struct ListOptions {
    pub view: TodoView,
    pub space: Option<String>,
    pub tags: Vec<String>,
    pub priority: Option<u8>,
    pub query: Option<String>,
    pub limit: Option<usize>,
    pub json: bool,
}

pub struct EditOptions {
    pub title: Option<String>,
    pub note: Option<String>,
    pub file: Option<String>,
    pub due: Option<String>,
    pub clear_due: bool,
    pub priority: Option<u8>,
    pub space: Option<String>,
    pub no_space: bool,
    pub draft: Option<String>,
    pub list: Option<String>,
    pub add_tags: Vec<String>,
    pub rm_tags: Vec<String>,
    pub json: bool,
}

// ---------------------------------------------------------------------------
// Pure helpers (local date, due parser, inline quick-add parser, formatting)
// ---------------------------------------------------------------------------

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Client-local calendar day as days since 1970-01-01.
fn local_today_days() -> i64 {
    let local_secs = (now_ms() / 1000) + local_tz_offset_secs();
    local_secs.div_euclid(86_400)
}

/// Client-local `YYYY-MM-DD` date string.
pub fn local_today_str() -> String {
    format_iso_date(local_today_days())
}

/// Weekday index Mon=0..Sun=6 from days since 1970-01-01 (1970-01-01 was Thursday = 3).
fn weekday_mon0(days: i64) -> i64 {
    (days + 3).rem_euclid(7)
}

fn parse_weekday_mon0(lower: &str) -> Option<i64> {
    match lower {
        "mon" | "monday" => Some(0),
        "tue" | "tues" | "tuesday" => Some(1),
        "wed" | "wednesday" => Some(2),
        "thu" | "thur" | "thurs" | "thursday" => Some(3),
        "fri" | "friday" => Some(4),
        "sat" | "saturday" => Some(5),
        "sun" | "sunday" => Some(6),
        _ => None,
    }
}

/// Parse a due date token: `today`, `tmr`/`tomorrow`, `+Nd`/`Nd`, `+Nw`/`Nw`,
/// `mon..sun`, `YYYY-MM-DD`, and optionally `none`/`clear` (when `allow_none`).
pub fn parse_due_spec(
    raw: &str,
    today_days: i64,
    allow_none: bool,
) -> Result<Option<String>, CliError> {
    let text = raw.trim();
    if text.is_empty() {
        return Err(CliError::Usage("due date cannot be empty".to_string()));
    }
    let lower = text.to_ascii_lowercase();
    if allow_none && matches!(lower.as_str(), "none" | "clear") {
        return Ok(None);
    }
    if lower == "today" {
        return Ok(Some(format_iso_date(today_days)));
    }
    if matches!(lower.as_str(), "tmr" | "tomorrow") {
        return Ok(Some(format_iso_date(today_days + 1)));
    }
    if let Some(target_dow) = parse_weekday_mon0(&lower) {
        let cur_dow = weekday_mon0(today_days);
        let diff = (target_dow - cur_dow).rem_euclid(7);
        let delta = if diff == 0 { 7 } else { diff };
        return Ok(Some(format_iso_date(today_days + delta)));
    }
    if let Some((y, m, d)) = parse_iso_date(&lower) {
        return Ok(Some(format_iso_date(days_from_civil(y, m, d))));
    }
    let rel = lower.strip_prefix('+').unwrap_or(&lower);
    if rel.len() >= 2 {
        let (num_part, unit) = rel.split_at(rel.len() - 1);
        if let Ok(n) = num_part.parse::<i64>() {
            if n > 0 {
                match unit {
                    "d" => return Ok(Some(format_iso_date(today_days + n))),
                    "w" => return Ok(Some(format_iso_date(today_days + n * 7))),
                    _ => {}
                }
            }
        }
    }
    let extra = if allow_none { ", or none" } else { "" };
    Err(CliError::Usage(format!(
        "invalid due date '{raw}' (expected today, tmr, +Nd, +Nw, mon..sun, YYYY-MM-DD{extra})"
    )))
}

/// Parse an inline `@...` token for quick-add. Returns `None` if it is not a
/// recognized date shortcut (so `@alice` or emails stay untouched in the title).
fn parse_inline_at_date(token: &str, today_days: i64) -> Option<String> {
    let rest = token.strip_prefix('@')?;
    if rest.is_empty() {
        return None;
    }
    let lower = rest.to_ascii_lowercase();
    if lower == "today" {
        return Some(format_iso_date(today_days));
    }
    if matches!(lower.as_str(), "tmr" | "tomorrow") {
        return Some(format_iso_date(today_days + 1));
    }
    if let Some(target_dow) = parse_weekday_mon0(&lower) {
        let cur_dow = weekday_mon0(today_days);
        let diff = (target_dow - cur_dow).rem_euclid(7);
        let delta = if diff == 0 { 7 } else { diff };
        return Some(format_iso_date(today_days + delta));
    }
    if let Some((y, m, d)) = parse_iso_date(&lower) {
        return Some(format_iso_date(days_from_civil(y, m, d)));
    }
    if let Some(rel) = lower.strip_prefix('+') {
        if rel.len() >= 2 {
            let (num_part, unit) = rel.split_at(rel.len() - 1);
            if let Ok(n) = num_part.parse::<i64>() {
                if n > 0 {
                    match unit {
                        "d" => return Some(format_iso_date(today_days + n)),
                        "w" => return Some(format_iso_date(today_days + n * 7)),
                        _ => {}
                    }
                }
            }
        }
    }
    None
}

/// Result of parsing inline `@date` and `!1..!3` tokens from quick-add text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedQuickAdd {
    pub title: String,
    pub due_date: Option<String>,
    pub priority: Option<u8>,
}

/// Safe inline quick-add parser:
/// - `#tag/subtag` stays in the title (Hub extracts inline tags)
/// - `@today`, `@tmr`, `@tomorrow`, `@+Nd`, `@+Nw`, `@mon..@sun`, `@YYYY-MM-DD` -> stripped & sets `due_date`
/// - `!1` (priority 3/high), `!2` (priority 2/med), `!3` (priority 1/low) -> stripped & sets `priority`
/// - Unrecognized `@handle` or `!word` stays untouched in title.
pub fn parse_quick_add(raw: &str, today_days: i64) -> ParsedQuickAdd {
    let mut kept: Vec<&str> = Vec::new();
    let mut due_date: Option<String> = None;
    let mut priority: Option<u8> = None;

    for token in raw.split_whitespace() {
        match token {
            "!1" => {
                priority = Some(3);
                continue;
            }
            "!2" => {
                priority = Some(2);
                continue;
            }
            "!3" => {
                priority = Some(1);
                continue;
            }
            _ => {}
        }
        if let Some(date) = parse_inline_at_date(token, today_days) {
            due_date = Some(date);
            continue;
        }
        kept.push(token);
    }

    ParsedQuickAdd {
        title: kept.join(" "),
        due_date,
        priority,
    }
}

/// Split `offdesk task defer <ID...> [WHEN]` args. If there are at least 2 args
/// and the last arg parses as a due spec (including `none`), it is `[WHEN]`;
/// otherwise all args are IDs and `[WHEN]` defaults to tomorrow (`tmr`).
pub fn split_defer_args(
    args: &[String],
    today_days: i64,
) -> Result<(Vec<String>, Option<String>), CliError> {
    if args.is_empty() {
        return Err(CliError::Usage("at least one todo id is required".to_string()));
    }
    if args.len() >= 2 {
        if let Ok(due) = parse_due_spec(args.last().unwrap(), today_days, true) {
            return Ok((args[..args.len() - 1].to_vec(), due));
        }
    }
    Ok((args.to_vec(), Some(format_iso_date(today_days + 1))))
}

/// Split `$EDITOR` buffer into `(title, notes)`: first line is title, remainder
/// (skipping one optional separating blank line) is notes.
pub fn parse_editor_buffer(buf: &str) -> (String, String) {
    let mut lines = buf.lines();
    let title = lines.next().unwrap_or("").trim().to_string();
    let rest: Vec<&str> = lines.collect();
    let rest = if rest.first().is_some_and(|l| l.trim().is_empty()) {
        &rest[1..]
    } else {
        &rest[..]
    };
    let notes = rest.join("\n").trim_end().to_string();
    (title, notes)
}

fn format_editor_buffer(title: &str, notes: &str) -> String {
    if notes.is_empty() {
        format!("{title}\n")
    } else {
        format!("{title}\n\n{notes}\n")
    }
}

pub fn priority_label(priority: u8) -> Option<&'static str> {
    match priority {
        3 => Some("P1"),
        2 => Some("P2"),
        1 => Some("P3"),
        _ => None,
    }
}

fn format_due_badge(due: &str, is_done: bool, today: &str, tomorrow: &str) -> String {
    if !is_done && due < today {
        format!("[Overdue {due}]")
    } else if due == today {
        "[Today]".to_string()
    } else if due == tomorrow {
        "[Tomorrow]".to_string()
    } else {
        format!("[{due}]")
    }
}

fn format_tags(tags: &[String]) -> String {
    tags.iter().map(|t| format!("#{t}")).collect::<Vec<_>>().join(" ")
}

fn contains_tag(list: &[String], tag: &str) -> bool {
    list.iter().any(|t| t.eq_ignore_ascii_case(tag))
}

fn relative_time(ms: i64, now_ms: i64) -> String {
    let s = ((now_ms - ms) / 1000).max(0);
    match s {
        s if s < 60 => format!("{s}s ago"),
        s if s < 3600 => format!("{}m ago", s / 60),
        s if s < 86_400 => format!("{}h ago", s / 3600),
        s => format!("{}d ago", s / 86_400),
    }
}

/// Format one scannable todo line:
/// `[ ] ODK-12  [P1] Title  [Today]  #tag` (`[x]` done, `[-]` canceled)
pub fn format_todo_row(todo: &TodoInfo, today: &str, tomorrow: &str) -> String {
    let (check, ended) = match todo.status.as_str() {
        "done" => ("[x]", true),
        "canceled" => ("[-]", true),
        _ => ("[ ]", false),
    };
    let mut parts = vec![format!("{check} {}", todo.name())];
    if let Some(p) = priority_label(todo.priority) {
        parts.push(format!("[{p}]"));
    }
    parts.push(todo.title.clone());
    if let Some(due) = todo.due_date.as_deref() {
        parts.push(format_due_badge(due, ended, today, tomorrow));
    }
    if !todo.tags.is_empty() {
        parts.push(format_tags(&todo.tags));
    }
    parts.join("  ")
}

pub fn format_counts_summary(counts: &TodoCounts) -> String {
    format!(
        "Inbox: {} · Overdue: {} · Upcoming: {} · Done today: {}",
        counts.inbox, counts.overdue, counts.upcoming, counts.done_today
    )
}

pub fn format_todo_detail(
    todo: &TodoInfo,
    space_name: Option<&str>,
    now_ms: i64,
) -> String {
    let mut lines = vec![
        format!("task: {}", todo.name()),
        format!("id: {}", todo.id),
        format!("status: {}", todo.status),
        format!("title: {}", todo.title),
    ];
    if let Some(p) = priority_label(todo.priority) {
        lines.push(format!("priority: {p}"));
    }
    if let Some(due) = &todo.due_date {
        lines.push(format!("due: {due}"));
    }
    if !todo.tags.is_empty() {
        lines.push(format!("tags: {}", format_tags(&todo.tags)));
    }
    if let Some(space) = space_name {
        lines.push(format!("space: {space}"));
    } else if let Some(sid) = &todo.space_id {
        lines.push(format!("space_id: {sid}"));
    }
    if !todo.project_group.is_empty() && todo.project_group != "~" {
        lines.push(format!("project: {}", todo.project_group));
    }
    if let Some(did) = &todo.draft_id {
        lines.push(format!("draft: {did}"));
    }
    if let Some(tid) = &todo.source_terminal_id {
        lines.push(format!("terminal: {tid}"));
    }
    lines.push(format!("created: {}", relative_time(todo.created_at, now_ms)));
    lines.push(format!("updated: {}", relative_time(todo.updated_at, now_ms)));
    if let Some(done_at) = todo.completed_at {
        lines.push(format!("completed: {}", relative_time(done_at, now_ms)));
    }
    if let Some(canceled_at) = todo.canceled_at {
        lines.push(format!("canceled: {}", relative_time(canceled_at, now_ms)));
    }
    if !todo.notes.trim().is_empty() {
        lines.push("---".to_string());
        lines.push(todo.notes.trim_end().to_string());
    }
    lines.join("\n")
}

// ---------------------------------------------------------------------------
// Resolution helpers
// ---------------------------------------------------------------------------

/// A to-do by its number, its id (or its task's on Cloud, or the link), or the start of its id.
fn pick_todo<'a>(query: &str, all: &'a [TodoInfo]) -> Result<&'a TodoInfo, CliError> {
    let query = query.trim().trim_start_matches("odk://task/");
    // Nothing is the start of every id
    if query.is_empty() {
        return Err(CliError::Usage("which task? Its number, link or id is empty".into()));
    }
    if let Some(number) = super::task::ref_of(query) {
        if let Some(found) = all.iter().find(|t| t.task_ref.as_deref() == Some(number.as_str())) {
            return Ok(found);
        }
        // The number it had here before its task on Cloud got one
        if let Some(found) = all.iter().find(|t| t.local_ref.as_deref() == Some(number.as_str())) {
            return Ok(found);
        }
    }
    let by_other_id = |t: &&TodoInfo| t.cloud_id.as_deref() == Some(query) || t.item_id.as_deref() == Some(query);
    if let Some(found) = all.iter().find(by_other_id) {
        return Ok(found);
    }
    resolve_prefix(query, all, |t| t.id.as_str()).map_err(|error| match error {
        CliError::Usage(msg) if msg.starts_with("no id matching") => CliError::Usage(format!("no task matching '{query}'")),
        other => other,
    })
}

async fn all_todos(client: &HubClient) -> Result<Vec<TodoInfo>, CliError> {
    client
        .list_todos(&ListTodosQuery { view: Some("all".into()), today: Some(local_today_str()), ..Default::default() })
        .await
}

pub async fn resolve_todo(client: &HubClient, query: &str) -> Result<TodoInfo, CliError> {
    pick_todo(query, &all_todos(client).await?).cloned()
}

async fn resolve_many_todos(client: &HubClient, queries: &[String]) -> Result<Vec<TodoInfo>, CliError> {
    let all = all_todos(client).await?;
    let mut out: Vec<TodoInfo> = Vec::with_capacity(queries.len());
    for q in queries {
        let found = match pick_todo(q, &all) {
            Ok(todo) => todo,
            Err(error) => {
                // A Bot's own task has none of what these commands change
                if let Ok(super::task::Found::Item(item)) = super::task::find(client, q).await {
                    return Err(CliError::Usage(format!(
                        "{} is a Bot's own task: it has no due date, and it's canceled rather than deleted",
                        item.name()
                    )));
                }
                return Err(error);
            }
        };
        if !out.iter().any(|t| t.id == found.id) {
            out.push(found.clone());
        }
    }
    Ok(out)
}

fn emit_batch_json<T: Serialize>(items: &[T]) -> Result<(), CliError> {
    if items.len() == 1 {
        out_line(&json_pretty(&items[0])?);
    } else {
        out_line(&json_pretty(&items)?);
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// Bare `offdesk task`: Today view + compact counts summary.
pub async fn overview(
    client: &HubClient,
    space: Option<String>,
    json: bool,
) -> Result<(), CliError> {
    let today_days = local_today_days();
    let today = format_iso_date(today_days);
    let tomorrow = format_iso_date(today_days + 1);
    let space_id = match space.as_deref() {
        Some(q) => Some(resolve_space_id(client, q).await?),
        None => None,
    };

    let todos = client
        .list_todos(&ListTodosQuery {
            view: Some("today".into()),
            today: Some(today.clone()),
            space_id: space_id.clone(),
            ..Default::default()
        })
        .await?;
    let counts = client
        .todo_counts(&TodoCountsQuery {
            today: Some(today.clone()),
            space_id,
            ..Default::default()
        })
        .await?;

    if json {
        out_line(&json_pretty(&serde_json::json!({
            "today": todos,
            "counts": counts,
        }))?);
        return Ok(());
    }

    if todos.is_empty() {
        out_line("nothing due today");
    } else {
        for t in &todos {
            out_line(&format_todo_row(t, &today, &tomorrow));
        }
    }
    out_line(&format_counts_summary(&counts));
    Ok(())
}

pub async fn add(client: &HubClient, opts: AddOptions) -> Result<(), CliError> {
    let today_days = local_today_days();
    let raw_input = if !opts.text.is_empty() {
        opts.text.join(" ")
    } else if opts.file.is_none() && !std::io::stdin().is_terminal() {
        let mut buf = String::new();
        std::io::stdin()
            .read_to_string(&mut buf)
            .map_err(|e| CliError::Usage(format!("failed to read stdin: {e}")))?;
        buf.trim().to_string()
    } else {
        return Err(CliError::Usage(
            "missing title (e.g. `offdesk task add \"Ship v1 @today !1 #work\"`)".to_string(),
        ));
    };

    let parsed = if opts.raw {
        ParsedQuickAdd {
            title: raw_input.trim().to_string(),
            due_date: None,
            priority: None,
        }
    } else {
        parse_quick_add(&raw_input, today_days)
    };

    if parsed.title.trim().is_empty() {
        return Err(CliError::Usage("the title must not be empty".to_string()));
    }

    let due_date = match opts.due.as_deref() {
        Some(spec) => parse_due_spec(spec, today_days, false)?,
        None => parsed.due_date,
    };
    let priority = opts.priority.or(parsed.priority);
    let tags = clean_tags(&opts.tags);

    let notes = if let Some(path) = &opts.file {
        Some(read_file_or_stdin(path)?)
    } else {
        opts.note
    };

    let list = match opts.list.as_deref() {
        Some(name) => Some(super::task::find_list(client, name).await?),
        None => None,
    };
    if !opts.new {
        super::task::check_new(client, &parsed.title).await?;
    }
    let mine = opts.mine || opts.done_means.is_some() || opts.status.is_some();
    // What only the person's list keeps (a date, a priority, …) makes it a to-do the Bot has
    let listed = due_date.is_some()
        || priority.is_some()
        || !tags.is_empty()
        || opts.space.is_some()
        || opts.project.is_some()
        || list.is_some()
        || opts.draft.is_some();
    if mine && !listed {
        let action = super::terminal_bots::ItemAction::Add {
            title: parsed.title,
            body: notes,
            done_means: opts.done_means,
            status: opts.status.unwrap_or_else(|| "planned".into()),
            new: true,
            json: opts.json,
        };
        return super::terminal_bots::run_item(client, action).await;
    }

    let space_id = match opts.space.as_deref() {
        Some(q) => Some(resolve_space_id(client, q).await?),
        None => None,
    };
    let source_terminal_id = if opts.no_space {
        None
    } else {
        std::env::var("OFFDESK_TERMINAL_ID")
            .or_else(|_| std::env::var("OFFDESK_SESSION"))
            .ok()
            .filter(|s| !s.trim().is_empty())
    };
    let draft_id = match opts.draft.as_deref() {
        Some(q) => Some(resolve_draft_full(client, q).await?.id),
        None => None,
    };
    // Personal todos default to "~" (never auto-infer git cwd).
    let project_group = opts.project.unwrap_or_else(|| "~".to_string());

    let todo = client
        .create_todo(&CreateTodoPayload {
            title: &parsed.title,
            notes: notes.as_deref(),
            due_date: due_date.as_deref(),
            priority,
            tags: if tags.is_empty() { None } else { Some(&tags) },
            project_group: Some(&project_group),
            space_id: space_id.as_deref(),
            draft_id: draft_id.as_deref(),
            source_terminal_id: source_terminal_id.as_deref(),
            list_id: list.as_ref().and_then(|l| l.id.as_deref()),
            wait_cloud: true,
        })
        .await?;

    if mine {
        let status = opts.status.as_deref().unwrap_or("planned");
        super::task::take(client, &todo.id, true, opts.done_means.as_deref(), status).await?;
    }
    if opts.json {
        out_line(&json_pretty(&todo)?);
    } else {
        let today = format_iso_date(today_days);
        let tomorrow = format_iso_date(today_days + 1);
        out_line(&format!("added {}", format_todo_row(&todo, &today, &tomorrow)));
        out_line(&format!("Link: {}", todo.link()));
        if let Some(list) = list.filter(|l| l.id.is_some() && todo.cloud_id.is_none()) {
            out_line(&format!("Offdesk Cloud can't be reached right now: it goes on {}'s list, and gets its number there, once it can", list.name));
        }
    }
    Ok(())
}

pub async fn list(client: &HubClient, opts: ListOptions) -> Result<(), CliError> {
    let today_days = local_today_days();
    let today = format_iso_date(today_days);
    let tomorrow = format_iso_date(today_days + 1);
    let space_id = match opts.space.as_deref() {
        Some(q) => Some(resolve_space_id(client, q).await?),
        None => None,
    };
    let tags = clean_tags(&opts.tags);
    let plain = tags.is_empty()
        && opts.priority.is_none()
        && matches!(opts.view, TodoView::Open | TodoView::Done | TodoView::Canceled | TodoView::All);
    let wanted = super::task::Wanted { space_id: space_id.clone(), query: opts.query.clone(), limit: opts.limit };

    let todos = client
        .list_todos(&ListTodosQuery {
            view: Some(opts.view.as_str().to_string()),
            today: Some(today.clone()),
            space_id,
            tags,
            priority: opts.priority,
            q: opts.query,
            limit: opts.limit,
            ..Default::default()
        })
        .await?;

    // What Bots took on is on the list too. It has no date or priority, so it isn't in views
    // that go by those.
    let items = if plain { super::task::items(client, opts.view, &wanted).await? } else { Vec::new() };

    if opts.json {
        let mut all: Vec<serde_json::Value> = Vec::with_capacity(todos.len() + items.len());
        for t in &todos {
            all.push(serde_json::to_value(t).map_err(|e| CliError::Protocol(e.to_string()))?);
        }
        all.extend(items.into_iter().filter(|(item, _)| item.todo_id.is_none()).map(|(_, raw)| raw));
        out_line(&json_pretty(&all)?);
        return Ok(());
    }
    super::task::print_list(client, &todos, &items, |t| format_todo_row(t, &today, &tomorrow)).await
}

/// What only a to-do says, under the Bot's task it is: when it's due, its tags, …
pub async fn show_more(client: &HubClient, todo_id: &str) {
    let Ok(todo) = client.get_todo(todo_id).await else { return };
    for (label, value) in [
        ("Due", todo.due_date.clone()),
        ("Priority", priority_label(todo.priority).map(str::to_string)),
        ("Tags", (!todo.tags.is_empty()).then(|| format_tags(&todo.tags))),
        ("Note", todo.draft_id.clone()),
    ] {
        if let Some(value) = value {
            out_line(&format!("{label}: {value}"));
        }
    }
}

pub async fn show(client: &HubClient, todo: &TodoInfo, json: bool) -> Result<(), CliError> {
    if json {
        out_line(&json_pretty(todo)?);
        return Ok(());
    }
    let space_names: HashMap<String, String> = load_space_names(client).await;
    let space_name = todo
        .space_id
        .as_deref()
        .and_then(|id| space_names.get(id))
        .map(String::as_str);
    out_line(&format_todo_detail(todo, space_name, now_ms()));
    out_line(&format!("Link: {}", todo.link()));
    Ok(())
}

/// A hub from before todos could be canceled answers "invalid status 'canceled' (expected …)".
pub fn explain_cancel_error(error: CliError) -> CliError {
    match error {
        CliError::Protocol(message) if message.contains("invalid status 'canceled'") => {
            CliError::Protocol("this hub can't cancel todos yet — update the hub".to_string())
        }
        other => other,
    }
}

pub async fn edit(
    client: &HubClient,
    id_or_prefix: &str,
    opts: EditOptions,
) -> Result<(), CliError> {
    let todo = match super::task::find(client, id_or_prefix).await? {
        super::task::Found::Todo(todo) => *todo,
        super::task::Found::Item(item) => match &item.todo_id {
            Some(todo_id) => client.get_todo(todo_id).await?,
            None => return super::task::edit(client, &item, opts).await,
        },
    };
    let today_days = local_today_days();
    let add_tags = clean_tags(&opts.add_tags);
    let rm_tags = clean_tags(&opts.rm_tags);

    let has_flags = opts.title.is_some()
        || opts.note.is_some()
        || opts.file.is_some()
        || opts.due.is_some()
        || opts.clear_due
        || opts.priority.is_some()
        || opts.space.is_some()
        || opts.no_space
        || opts.draft.is_some()
        || opts.list.is_some()
        || !add_tags.is_empty()
        || !rm_tags.is_empty();

    let (title_patch, notes_patch) = if !has_flags {
        if !std::io::stdin().is_terminal() {
            return Err(CliError::Usage(
                "nothing to update: pass --title, --note, --file, --due, --priority, --space, --add-tag, or --rm-tag"
                    .to_string(),
            ));
        }
        let initial = format_editor_buffer(&todo.title, &todo.notes);
        let edited = open_in_editor(&initial)?;
        let (next_title, next_notes) = parse_editor_buffer(&edited);
        if next_title.is_empty() {
            return Err(CliError::Usage("aborted: todo title cannot be empty".to_string()));
        }
        if next_title == todo.title && next_notes == todo.notes {
            if opts.json {
                out_line(&json_pretty(&todo)?);
            } else {
                out_line("no changes");
            }
            return Ok(());
        }
        (Some(next_title), Some(next_notes))
    } else {
        let notes = if let Some(path) = &opts.file {
            Some(read_file_or_stdin(path)?)
        } else {
            opts.note
        };
        (opts.title, notes)
    };

    let due_patch: Option<Option<String>> = if opts.clear_due {
        Some(None)
    } else if let Some(spec) = opts.due.as_deref() {
        Some(parse_due_spec(spec, today_days, true)?)
    } else {
        None
    };

    let space_patch: Option<Option<String>> = if opts.no_space {
        Some(None)
    } else if let Some(q) = opts.space.as_deref() {
        Some(Some(resolve_space_id(client, q).await?))
    } else {
        None
    };

    let tags_patch: Option<Vec<String>> = if !add_tags.is_empty() || !rm_tags.is_empty() {
        let mut working: Vec<String> = todo
            .tags
            .iter()
            .filter(|t| !contains_tag(&todo.inline_tags, t))
            .cloned()
            .collect();
        for t in &add_tags {
            if !contains_tag(&working, t) {
                working.push(t.clone());
            }
        }
        for t in &rm_tags {
            if contains_tag(&working, t) {
                working.retain(|w| !w.eq_ignore_ascii_case(t));
            } else if contains_tag(&todo.inline_tags, t) {
                return Err(CliError::Usage(format!(
                    "tag '{t}' comes from #{t} in the title/notes; edit the text to remove it"
                )));
            } else {
                return Err(CliError::Usage(format!("tag '{t}' is not on this todo")));
            }
        }
        Some(working)
    } else {
        None
    };

    let draft_patch: Option<Option<String>> = match opts.draft.as_deref() {
        Some(q) if q.trim().is_empty() || q.eq_ignore_ascii_case("none") => Some(None),
        Some(q) => Some(Some(resolve_draft_full(client, q).await?.id)),
        None => None,
    };

    let list = match opts.list.as_deref() {
        Some(name) => Some(super::task::find_list(client, name).await?),
        None => None,
    };

    let updated = client
        .patch_todo(
            &todo.id,
            &PatchTodoPayload {
                title: title_patch.as_deref(),
                notes: notes_patch.as_deref(),
                status: None,
                priority: opts.priority,
                due_date: due_patch.as_ref().map(|o| o.as_deref()),
                tags: tags_patch.as_deref(),
                project_group: None,
                space_id: space_patch.as_ref().map(|o| o.as_deref()),
                draft_id: draft_patch.as_ref().map(|o| o.as_deref()),
                list_id: list.as_ref().map(|l| l.id.as_deref()),
            },
        )
        .await?;

    if opts.json {
        out_line(&json_pretty(&updated)?);
    } else {
        let today = format_iso_date(today_days);
        let tomorrow = format_iso_date(today_days + 1);
        out_line(&format!("updated {}", format_todo_row(&updated, &today, &tomorrow)));
    }
    Ok(())
}

pub async fn defer(client: &HubClient, args: &[String], json: bool) -> Result<(), CliError> {
    let today_days = local_today_days();
    let (ids, target_due) = split_defer_args(args, today_days)?;
    let targets = resolve_many_todos(client, &ids).await?;
    let mut updated = Vec::with_capacity(targets.len());
    for t in targets {
        let res = client
            .patch_todo(
                &t.id,
                &PatchTodoPayload {
                    due_date: Some(target_due.as_deref()),
                    ..Default::default()
                },
            )
            .await?;
        updated.push(res);
    }
    if json {
        return emit_batch_json(&updated);
    }
    let label = target_due.as_deref().unwrap_or("inbox (no due date)");
    for t in &updated {
        out_line(&format!("deferred {} \"{}\" -> {label}", t.name(), t.title));
    }
    Ok(())
}

pub async fn rm(client: &HubClient, ids: &[String], json: bool) -> Result<(), CliError> {
    let targets = resolve_many_todos(client, ids).await?;
    let mut removed = Vec::with_capacity(targets.len());
    for t in targets {
        client.delete_todo(&t.id).await?;
        removed.push(serde_json::json!({
            "deleted": true,
            "id": t.id,
            "ref": t.task_ref,
            "title": t.title,
        }));
    }
    if json {
        return emit_batch_json(&removed);
    }
    for item in &removed {
        let id = item["ref"].as_str().or(item["id"].as_str()).unwrap_or("");
        let title = item.get("title").and_then(|v| v.as_str()).unwrap_or("");
        out_line(&format!("deleted {id} \"{title}\""));
    }
    Ok(())
}

pub async fn from_draft(
    client: &HubClient,
    draft_query: &str,
    due: Option<String>,
    priority: Option<u8>,
    json: bool,
) -> Result<(), CliError> {
    let today_days = local_today_days();
    let due_date = match due.as_deref() {
        Some(spec) => parse_due_spec(spec, today_days, false)?,
        None => None,
    };
    let draft = resolve_draft_full(client, draft_query).await?;
    let title = draft_display_title(&draft, 120);
    if title == "(empty)" || title.trim().is_empty() {
        return Err(CliError::Usage("draft has no title or content to promote".to_string()));
    }
    let inline = draft.inline_tags.as_deref().unwrap_or_default();
    let explicit_tags: Vec<String> = draft
        .tags
        .as_deref()
        .unwrap_or_default()
        .iter()
        .filter(|t| !contains_tag(inline, t))
        .cloned()
        .collect();
    let project_group = if draft.project_group.trim().is_empty() {
        "~"
    } else {
        draft.project_group.as_str()
    };

    let todo = client
        .create_todo(&CreateTodoPayload {
            title: &title,
            notes: None,
            due_date: due_date.as_deref(),
            priority,
            tags: if explicit_tags.is_empty() {
                None
            } else {
                Some(&explicit_tags)
            },
            project_group: Some(project_group),
            space_id: draft.space_id.as_deref(),
            draft_id: Some(&draft.id),
            source_terminal_id: std::env::var("OFFDESK_TERMINAL_ID")
                .or_else(|_| std::env::var("OFFDESK_SESSION"))
                .ok()
                .filter(|s| !s.trim().is_empty())
                .as_deref(),
            list_id: None,
            wait_cloud: true,
        })
        .await?;

    if json {
        out_line(&json_pretty(&todo)?);
    } else {
        let today = format_iso_date(today_days);
        let tomorrow = format_iso_date(today_days + 1);
        out_line(&format!(
            "promoted draft {} -> {}",
            short_id(&draft.id),
            format_todo_row(&todo, &today, &tomorrow)
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_todo() -> TodoInfo {
        TodoInfo {
            id: "a1b2c3d4-1111-2222-3333-444444444444".into(),
            task_ref: None,
            item_id: None,
            local_ref: None,
            cloud_id: None,
            list_id: None,
            user_id: "u1".into(),
            title: "Ship Todo v1".into(),
            notes: "Keep it simple.".into(),
            status: "open".into(),
            priority: 3,
            due_date: Some("2026-12-01".into()),
            tags: vec!["work/offdesk".into()],
            inline_tags: vec![],
            project_group: "~".into(),
            space_id: Some("sp-1".into()),
            draft_id: Some("d9999999-aaaa".into()),
            source_terminal_id: Some("t1111111".into()),
            completed_at: None,
            canceled_at: None,
            created_at: 1_700_000_000_000,
            updated_at: 1_700_000_000_000,
        }
    }

    #[test]
    fn quick_add_parses_dates_priorities_and_preserves_tags_and_handles() {
        // 2026-12-01 is Tuesday (Mon=0, Tue=1).
        let today = days_from_civil(2026, 12, 1);

        let p = parse_quick_add("Fix auth bug #work/auth @today !1", today);
        assert_eq!(p.title, "Fix auth bug #work/auth");
        assert_eq!(p.due_date.as_deref(), Some("2026-12-01"));
        assert_eq!(p.priority, Some(3));

        let p = parse_quick_add("Ping @alice about PR @tmr !2", today);
        assert_eq!(p.title, "Ping @alice about PR");
        assert_eq!(p.due_date.as_deref(), Some("2026-12-02"));
        assert_eq!(p.priority, Some(2));

        let p = parse_quick_add("Check user@example.com @+3d !3 !important", today);
        assert_eq!(p.title, "Check user@example.com !important");
        assert_eq!(p.due_date.as_deref(), Some("2026-12-04"));
        assert_eq!(p.priority, Some(1));

        let p = parse_quick_add("Weekly sync @+2w", today);
        assert_eq!(p.title, "Weekly sync");
        assert_eq!(p.due_date.as_deref(), Some("2026-12-15"));

        // Tuesday -> @fri is +3 days (2026-12-04); @tue is next Tuesday (+7 -> 2026-12-08).
        assert_eq!(parse_quick_add("Demo @fri", today).due_date.as_deref(), Some("2026-12-04"));
        assert_eq!(parse_quick_add("Standup @tue", today).due_date.as_deref(), Some("2026-12-08"));

        // Exact ISO date
        let p = parse_quick_add("Renew cert @2026-12-20", today);
        assert_eq!(p.title, "Renew cert");
        assert_eq!(p.due_date.as_deref(), Some("2026-12-20"));

        // Invalid ISO date stays in title
        let p = parse_quick_add("Bad date @2026-02-29", today);
        assert_eq!(p.title, "Bad date @2026-02-29");
        assert_eq!(p.due_date, None);
    }

    #[test]
    fn due_spec_resolution() {
        let today = days_from_civil(2026, 12, 1); // Tuesday
        assert_eq!(parse_due_spec("today", today, false).unwrap().as_deref(), Some("2026-12-01"));
        assert_eq!(parse_due_spec("tmr", today, false).unwrap().as_deref(), Some("2026-12-02"));
        assert_eq!(parse_due_spec("tomorrow", today, false).unwrap().as_deref(), Some("2026-12-02"));
        assert_eq!(parse_due_spec("+3d", today, false).unwrap().as_deref(), Some("2026-12-04"));
        assert_eq!(parse_due_spec("2w", today, false).unwrap().as_deref(), Some("2026-12-15"));
        assert_eq!(parse_due_spec("mon", today, false).unwrap().as_deref(), Some("2026-12-07"));
        assert_eq!(parse_due_spec("sun", today, false).unwrap().as_deref(), Some("2026-12-06"));
        assert_eq!(parse_due_spec("2024-02-29", today, false).unwrap().as_deref(), Some("2024-02-29"));
        assert_eq!(parse_due_spec("none", today, true).unwrap(), None);
        assert!(parse_due_spec("none", today, false).is_err());
        assert!(parse_due_spec("2026-02-29", today, false).is_err());
        assert!(parse_due_spec("0d", today, false).is_err());
        assert!(parse_due_spec("nope", today, false).is_err());
    }

    #[test]
    fn defer_args_splitting() {
        let today = days_from_civil(2026, 12, 1);
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();

        let (ids, due) = split_defer_args(&s(&["a1b2"]), today).unwrap();
        assert_eq!(ids, s(&["a1b2"]));
        assert_eq!(due.as_deref(), Some("2026-12-02"));

        let (ids, due) = split_defer_args(&s(&["a1b2", "c3d4"]), today).unwrap();
        assert_eq!(ids, s(&["a1b2", "c3d4"]));
        assert_eq!(due.as_deref(), Some("2026-12-02"));

        let (ids, due) = split_defer_args(&s(&["a1b2", "c3d4", "+3d"]), today).unwrap();
        assert_eq!(ids, s(&["a1b2", "c3d4"]));
        assert_eq!(due.as_deref(), Some("2026-12-04"));

        let (ids, due) = split_defer_args(&s(&["a1b2", "none"]), today).unwrap();
        assert_eq!(ids, s(&["a1b2"]));
        assert_eq!(due, None);
    }

    #[test]
    fn an_older_hub_that_cannot_cancel_says_to_update_it() {
        let old = CliError::Protocol(
            "hub returned 400 Bad Request: invalid status 'canceled' (expected open, not-started, in-progress, in-review, or done)".into(),
        );
        assert_eq!(explain_cancel_error(old).to_string(), "this hub can't cancel todos yet — update the hub");
        let other = CliError::Protocol("todo not found".into());
        assert_eq!(explain_cancel_error(other).to_string(), "todo not found");
    }

    #[test]
    fn row_detail_counts_and_editor_formatting() {
        let mut t = sample_todo();
        let row = format_todo_row(&t, "2026-12-01", "2026-12-02");
        assert_eq!(row, "[ ] a1b2c3d4  [P1]  Ship Todo v1  [Today]  #work/offdesk");

        t.due_date = Some("2026-11-29".into());
        assert!(format_todo_row(&t, "2026-12-01", "2026-12-02").contains("[Overdue 2026-11-29]"));

        t.status = "done".into();
        let done_row = format_todo_row(&t, "2026-12-01", "2026-12-02");
        assert!(done_row.starts_with("[x] a1b2c3d4"));
        assert!(done_row.contains("[2026-11-29]"));

        t.status = "canceled".into();
        let canceled_row = format_todo_row(&t, "2026-12-01", "2026-12-02");
        assert!(canceled_row.starts_with("[-] a1b2c3d4"));
        assert!(canceled_row.contains("[2026-11-29]"));
        t.canceled_at = Some(1_700_000_000_000);
        assert!(format_todo_detail(&t, None, 1_700_000_060_000).contains("canceled: 1m ago"));

        let counts = TodoCounts {
            inbox: 3,
            today: 2,
            overdue: 1,
            upcoming: 4,
            open: 9,
            done_today: 2,
        };
        assert_eq!(
            format_counts_summary(&counts),
            "Inbox: 3 · Overdue: 1 · Upcoming: 4 · Done today: 2"
        );

        let detail = format_todo_detail(&sample_todo(), Some("Work"), 1_700_000_060_000);
        assert!(detail.contains("priority: P1"));
        assert!(detail.contains("space: Work"));
        assert!(detail.contains("draft: d9999999-aaaa"));
        assert!(detail.contains("Keep it simple."));

        assert_eq!(
            parse_editor_buffer("New Title\n\nLine 1\nLine 2\n"),
            ("New Title".into(), "Line 1\nLine 2".into())
        );
        assert_eq!(
            parse_editor_buffer("Only Title\n"),
            ("Only Title".into(), "".into())
        );
    }
}
