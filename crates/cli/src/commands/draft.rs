use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{IsTerminal, Read};

use serde::{Deserialize, Serialize};
use unicode_width::UnicodeWidthChar;

use crate::client::HubClient;
use crate::commands::spaces::resolve_space;
use crate::commands::tokens::ago;
use crate::commands::{json_pretty, out_line, share};
use crate::resolve::{resolve_prefix, short_id};
use crate::CliError;

const DAY_MS: i64 = 86_400_000;
const HOUR_MS: i64 = 3_600_000;
const TAG_PREFIX_CHARS: &str = "(（[【,，;；:：。";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DraftInfo {
    pub id: String,
    pub title: String,
    pub content: String,
    pub project_group: String,
    pub source_terminal_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_machine_id: Option<String>,
    pub pinned: bool,
    pub archived: bool,
    pub created_at: i64,
    pub updated_at: i64,
    /// `None` = the hub predates draft tags (field absent); `Some(vec![])` = no tags.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
    /// Tags that come only from the body (`#tag`); a subset of `tags`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inline_tags: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space_id: Option<String>,
}

#[derive(Serialize)]
pub struct UpsertDraftPayload<'a> {
    pub title: &'a str,
    pub content: &'a str,
    pub project_group: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_terminal_id: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_machine_id: Option<&'a str>,
    pub pinned: bool,
    pub force_new: bool,
    /// Absent = keep the draft's existing tags.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<&'a [String]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub space_id: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub present: Option<bool>,
}

#[derive(Serialize, Default)]
pub struct PatchDraftPayload<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_group: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pinned: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub archived: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<&'a [String]>,
    /// `None` = leave unchanged; `Some(None)` = clear (`null`); `Some(Some(id))` = set.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub space_id: Option<Option<&'a str>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub present: Option<bool>,
}

#[derive(Serialize)]
pub struct AppendDraftPayload<'a> {
    pub content: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub separator: Option<&'a str>,
}

#[derive(Debug, Default, Clone)]
pub struct ListDraftsQuery {
    pub project: Option<String>,
    pub space_id: Option<String>,
    pub include_unscoped: bool,
    pub include_archived: bool,
    pub archived: Option<String>,
    pub q: Option<String>,
    pub tags: Vec<String>,
    pub untagged: bool,
    pub pinned: Option<bool>,
    pub since: Option<i64>,
    pub until: Option<i64>,
    pub sort: Option<String>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}

impl ListDraftsQuery {
    pub fn to_query_pairs(&self) -> Vec<(String, String)> {
        let mut out = Vec::new();
        if let Some(p) = &self.project {
            out.push(("project".into(), p.clone()));
        }
        if let Some(s) = &self.space_id {
            out.push(("space_id".into(), s.clone()));
        }
        if self.include_unscoped {
            out.push(("include_unscoped".into(), "true".into()));
        }
        if self.include_archived {
            out.push(("include_archived".into(), "true".into()));
        }
        if let Some(a) = &self.archived {
            out.push(("archived".into(), a.clone()));
        }
        if let Some(q) = &self.q {
            out.push(("q".into(), q.clone()));
        }
        if !self.tags.is_empty() {
            out.push(("tag".into(), self.tags.join(",")));
        }
        if self.untagged {
            out.push(("untagged".into(), "true".into()));
        }
        if let Some(p) = self.pinned {
            out.push(("pinned".into(), if p { "true" } else { "false" }.into()));
        }
        if let Some(since) = self.since {
            out.push(("since".into(), since.to_string()));
        }
        if let Some(until) = self.until {
            out.push(("until".into(), until.to_string()));
        }
        if let Some(sort) = &self.sort {
            out.push(("sort".into(), sort.clone()));
        }
        if let Some(limit) = self.limit {
            out.push(("limit".into(), limit.to_string()));
        }
        if let Some(offset) = self.offset {
            out.push(("offset".into(), offset.to_string()));
        }
        out
    }
}

#[derive(Debug, Default, Clone)]
pub struct DraftStatsQuery {
    pub days: Option<u32>,
    pub space_id: Option<String>,
    pub include_unscoped: bool,
    pub project: Option<String>,
}

impl DraftStatsQuery {
    pub fn to_query_pairs(&self) -> Vec<(String, String)> {
        let mut out = Vec::new();
        if let Some(days) = self.days {
            out.push(("days".into(), days.to_string()));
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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DailyCount {
    pub date: String,
    pub count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DraftStats {
    pub total: u64,
    pub active: u64,
    pub archived: u64,
    pub pinned: u64,
    pub untagged: u64,
    pub tag_count: u64,
    pub active_days: u64,
    #[serde(default)]
    pub daily: Vec<DailyCount>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DraftSort {
    Updated,
    Created,
}

impl DraftSort {
    pub fn as_str(self) -> &'static str {
        match self {
            DraftSort::Updated => "updated",
            DraftSort::Created => "created",
        }
    }
}

/// Options for `offdesk draft add` / `offdesk memo`.
pub struct AddOptions {
    pub text: Vec<String>,
    pub title: Option<String>,
    pub tags: Vec<String>,
    pub project: Option<String>,
    pub space: Option<String>,
    pub pin: bool,
    pub file: Option<String>,
    pub json: bool,
}

/// Options for `offdesk draft list` / `ls`.
pub struct ListOptions {
    pub project: Option<String>,
    pub space: Option<String>,
    pub query: Option<String>,
    pub tags: Vec<String>,
    pub untagged: bool,
    pub pinned: bool,
    pub archived: bool,
    pub all: bool,
    pub since: Option<String>,
    pub until: Option<String>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
    pub sort: DraftSort,
    pub full: bool,
    pub json: bool,
}

/// Options for `offdesk draft edit` / `update`.
pub struct EditOptions {
    pub title: Option<String>,
    pub content: Option<String>,
    pub file: Option<String>,
    pub project: Option<String>,
    pub space: Option<String>,
    pub no_space: bool,
    pub pin: bool,
    pub unpin: bool,
    pub json: bool,
}

/// Options for `offdesk draft search` / `find`.
pub struct SearchOptions {
    pub query: Vec<String>,
    pub tags: Vec<String>,
    pub project: Option<String>,
    pub space: Option<String>,
    pub all: bool,
    pub limit: usize,
    pub json: bool,
}

// ---------------------------------------------------------------------------
// Pure helpers (date math, tag stripping, formatting, heatmap)
// ---------------------------------------------------------------------------

/// Strip whitespace and leading `#` from user-typed tags and drop empties.
pub fn clean_tags(raw: &[String]) -> Vec<String> {
    raw.iter()
        .map(|t| t.trim().trim_start_matches('#').trim().to_string())
        .filter(|t| !t.is_empty())
        .collect()
}

fn contains_tag(list: &[String], tag: &str) -> bool {
    list.iter().any(|t| t.to_lowercase() == tag.to_lowercase())
}

/// True when `tag` equals `filter` or is one of its descendants (case-insensitive).
#[cfg(test)]
pub fn tag_matches(tag: &str, filter: &str) -> bool {
    let tag = tag.to_lowercase();
    let filter = filter.to_lowercase();
    tag == filter || tag.starts_with(&format!("{filter}/"))
}

fn format_tags(tags: &[String]) -> String {
    tags.iter().map(|t| format!("#{t}")).collect::<Vec<_>>().join(" ")
}

fn warn_no_tag_support() {
    eprintln!(
        "warning: this hub does not support draft tags (no `tags` in the response); upgrade the hub"
    );
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Howard Hinnant's algorithm: days since 1970-01-01 from civil UTC date.
pub fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400) as u64;
    let m = month as u64;
    let d = day as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + (doe as i64) - 719_468
}

/// Inverse: UTC civil `(year, month, day)` from days since 1970-01-01.
pub fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    (year, m as u32, d as u32)
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

fn days_in_month(year: i64, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if is_leap_year(year) { 29 } else { 28 },
        _ => 0,
    }
}

pub(crate) fn parse_iso_date(raw: &str) -> Option<(i64, u32, u32)> {
    let bytes = raw.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let y: i64 = raw[0..4].parse().ok()?;
    let m: u32 = raw[5..7].parse().ok()?;
    let d: u32 = raw[8..10].parse().ok()?;
    if !(1970..=9999).contains(&y) || !(1..=12).contains(&m) {
        return None;
    }
    let max_d = days_in_month(y, m);
    if d < 1 || d > max_d {
        return None;
    }
    Some((y, m, d))
}

pub(crate) fn format_iso_date(days_since_epoch: i64) -> String {
    let (y, m, d) = civil_from_days(days_since_epoch);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Parse `--since` / `--until` specs: `today`, `yesterday`, `12h`, `7d`, `2w`, `1m`, or `YYYY-MM-DD`.
/// When `end_of_day` is true, date-only specs (`today`, `yesterday`, `YYYY-MM-DD`) resolve to 23:59:59.999 UTC.
pub fn parse_date_spec(raw: &str, now_ms: i64, end_of_day: bool) -> Result<i64, CliError> {
    let text = raw.trim();
    if text.is_empty() {
        return Err(CliError::Usage("date/duration cannot be empty".to_string()));
    }
    let lower = text.to_ascii_lowercase();
    let today_days = now_ms.div_euclid(DAY_MS);
    let day_offset = if end_of_day { DAY_MS - 1 } else { 0 };

    if lower == "today" {
        return Ok(today_days * DAY_MS + day_offset);
    }
    if lower == "yesterday" {
        return Ok((today_days - 1) * DAY_MS + day_offset);
    }
    if let Some((y, m, d)) = parse_iso_date(&lower) {
        return Ok(days_from_civil(y, m, d) * DAY_MS + day_offset);
    }
    if lower.len() >= 2 {
        let (num_part, unit) = lower.split_at(lower.len() - 1);
        if let Ok(n) = num_part.parse::<i64>() {
            if n > 0 {
                let delta = match unit {
                    "h" => Some(n.saturating_mul(HOUR_MS)),
                    "d" => Some(n.saturating_mul(DAY_MS)),
                    "w" => Some(n.saturating_mul(7 * DAY_MS)),
                    "m" => Some(n.saturating_mul(30 * DAY_MS)),
                    _ => None,
                };
                if let Some(delta) = delta {
                    return Ok(now_ms.saturating_sub(delta));
                }
            }
        }
    }
    Err(CliError::Usage(format!(
        "invalid date/duration '{raw}' (expected today, yesterday, 12h, 7d, 2w, 1m, or YYYY-MM-DD)"
    )))
}

/// Format `[YYYY-MM-DD HH:MM]` from epoch seconds and timezone offset in seconds.
pub fn format_ts_prefix(epoch_secs: i64, tz_offset_secs: i64) -> String {
    let local = epoch_secs + tz_offset_secs;
    let days = local.div_euclid(86_400);
    let secs_of_day = local.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    let hh = secs_of_day / 3600;
    let mm = (secs_of_day % 3600) / 60;
    format!("[{y:04}-{m:02}-{d:02} {hh:02}:{mm:02}]")
}

/// Best-effort local UTC offset in seconds via `date +%z` (falls back to 0 / UTC).
pub(crate) fn local_tz_offset_secs() -> i64 {
    let output = std::process::Command::new("date").arg("+%z").output().ok();
    let Some(output) = output.filter(|o| o.status.success()) else {
        return 0;
    };
    let s = String::from_utf8_lossy(&output.stdout);
    parse_tz_offset(s.trim()).unwrap_or(0)
}

pub fn parse_tz_offset(raw: &str) -> Option<i64> {
    let bytes = raw.as_bytes();
    if bytes.len() != 5 || (bytes[0] != b'+' && bytes[0] != b'-') {
        return None;
    }
    let sign = if bytes[0] == b'-' { -1 } else { 1 };
    let hh: i64 = raw[1..3].parse().ok()?;
    let mm: i64 = raw[3..5].parse().ok()?;
    Some(sign * (hh * 3600 + mm * 60))
}

pub fn apply_ts_prefix(text: &str, prefix: &str) -> String {
    if text.contains('\n') {
        format!("{prefix}\n{text}")
    } else {
        format!("{prefix} {text}")
    }
}

/// How `offdesk draft write` gets its content after resolving positional + flag args.
#[derive(Debug, PartialEq, Eq)]
pub enum WriteInput {
    Inline(String),
    File(String),
    Stdin,
}

/// Resolve `draft write`'s positional `[TITLE] [CONTENT]`, `--title`, and `--file`.
/// Supports both legacy `draft write "Title" ["Body"]` and `draft write --title "Title" ["Body"]`.
pub fn resolve_write_args(
    pos1: Option<String>,
    pos2: Option<String>,
    title_flag: Option<String>,
    file: Option<String>,
) -> Result<(String, WriteInput), CliError> {
    let (title, inline_content) = match (title_flag, pos1, pos2) {
        (Some(title), None, None) => (title, None),
        (Some(title), Some(content), None) => (title, Some(content)),
        (Some(_), Some(_), Some(extra)) => {
            return Err(CliError::Usage(format!(
                "unexpected extra argument '{extra}' when --title is already set"
            )));
        }
        (Some(title), None, Some(content)) => (title, Some(content)),
        (None, Some(title), content) => (title, content),
        (None, None, _) => {
            return Err(CliError::Usage(
                "missing draft title: pass <TITLE> or --title <TITLE> (or use `offdesk memo` for a titleless memo)"
                    .to_string(),
            ));
        }
    };
    if title.trim().is_empty() {
        return Err(CliError::Usage(
            "draft title must not be empty (use `offdesk memo` or `offdesk draft add` for a titleless memo)"
                .to_string(),
        ));
    }
    let input = match (inline_content, file) {
        (Some(_), Some(_)) => {
            return Err(CliError::Usage(
                "cannot specify both inline content and --file".to_string(),
            ));
        }
        (Some(text), None) => WriteInput::Inline(text),
        (None, Some(path)) => WriteInput::File(path),
        (None, None) => WriteInput::Stdin,
    };
    Ok((title, input))
}

fn is_tag_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '-' | '/')
}

fn fence_of(line: &str) -> Option<(char, usize)> {
    let t = line.trim_start();
    let c = t.chars().next()?;
    if c != '`' && c != '~' {
        return None;
    }
    let len = t.chars().take_while(|&x| x == c).count();
    if len >= 3 {
        Some((c, len))
    } else {
        None
    }
}

/// Mask regions where `#` must not start an inline tag (inline code, link dests, bare URLs).
fn mask_line(chars: &[char]) -> Vec<bool> {
    let n = chars.len();
    let mut masked = vec![false; n];

    let mut i = 0;
    while i < n {
        if chars[i] == '`' {
            let start = i;
            while i < n && chars[i] == '`' {
                i += 1;
            }
            let run = i - start;
            let mut j = i;
            let mut close = None;
            while j < n {
                if chars[j] == '`' {
                    let s = j;
                    while j < n && chars[j] == '`' {
                        j += 1;
                    }
                    if j - s == run {
                        close = Some(j);
                        break;
                    }
                } else {
                    j += 1;
                }
            }
            if let Some(end) = close {
                for m in masked.iter_mut().take(end).skip(start) {
                    *m = true;
                }
                i = end;
            }
        } else {
            i += 1;
        }
    }

    let mut i = 0;
    while i + 1 < n {
        if chars[i] == ']' && chars[i + 1] == '(' && !masked[i] {
            let mut j = i + 2;
            while j < n && chars[j] != ')' {
                j += 1;
            }
            let end = if j < n { j + 1 } else { n };
            for m in masked.iter_mut().take(end).skip(i) {
                *m = true;
            }
            i = end;
        } else {
            i += 1;
        }
    }

    let mut i = 0;
    while i + 2 < n {
        if chars[i] == ':' && chars[i + 1] == '/' && chars[i + 2] == '/' {
            let mut s = i;
            while s > 0
                && (chars[s - 1].is_ascii_alphanumeric()
                    || matches!(chars[s - 1], '+' | '.' | '-'))
            {
                s -= 1;
            }
            let mut e = i + 3;
            while e < n && !chars[e].is_whitespace() {
                e += 1;
            }
            for m in masked.iter_mut().take(e).skip(s) {
                *m = true;
            }
            i = e;
        } else {
            i += 1;
        }
    }
    masked
}

/// Remove inline `#tag` occurrences matching any target in `targets` (case-insensitive)
/// outside fenced code blocks, inline code, markdown link destinations, and bare URLs.
/// Returns `(updated_content, removed_occurrences)`.
pub fn strip_inline_tags(content: &str, targets: &[String]) -> (String, usize) {
    let target_set: HashSet<String> = targets.iter().map(|t| t.to_lowercase()).collect();
    if target_set.is_empty() {
        return (content.to_string(), 0);
    }

    let trailing_newline = content.ends_with('\n');
    let mut fence: Option<(char, usize)> = None;
    let mut out_lines: Vec<String> = Vec::new();
    let mut removed = 0usize;

    for line in content.lines() {
        if let Some((fc, flen)) = fence {
            if let Some((c, len)) = fence_of(line) {
                let rest = line.trim_start().trim_start_matches(c);
                if c == fc && len >= flen && rest.trim().is_empty() {
                    fence = None;
                }
            }
            out_lines.push(line.to_string());
            continue;
        }
        if let Some(f) = fence_of(line) {
            let info_has_tick =
                f.0 == '`' && line.trim_start().trim_start_matches('`').contains('`');
            if !info_has_tick {
                fence = Some(f);
                out_lines.push(line.to_string());
                continue;
            }
        }

        let chars: Vec<char> = line.chars().collect();
        let masked = mask_line(&chars);
        let mut ranges_to_drop: Vec<(usize, usize)> = Vec::new();
        let mut i = 0;
        while i < chars.len() {
            if chars[i] != '#' || masked[i] {
                i += 1;
                continue;
            }
            let allowed_prefix = i == 0
                || chars[i - 1].is_whitespace()
                || TAG_PREFIX_CHARS.contains(chars[i - 1]);
            let mut j = i + 1;
            while j < chars.len() && !masked[j] && is_tag_char(chars[j]) {
                j += 1;
            }
            if allowed_prefix && j > i + 1 {
                let raw: String = chars[i + 1..j].iter().collect();
                let normalized = raw.strip_suffix('/').unwrap_or(&raw).to_lowercase();
                if target_set.contains(&normalized) {
                    ranges_to_drop.push((i, j));
                    removed += 1;
                }
            }
            i = j.max(i + 1);
        }

        if ranges_to_drop.is_empty() {
            out_lines.push(line.to_string());
            continue;
        }

        // Rebuild the line without dropped tag spans, collapsing redundant spaces created by removal.
        let mut rebuilt = String::new();
        let mut cursor = 0;
        for (start, end) in ranges_to_drop {
            let before: String = chars[cursor..start].iter().collect();
            rebuilt.push_str(&before);
            // If both sides have a space, skip the space right after the removed tag.
            let next_is_space = end < chars.len() && chars[end] == ' ';
            let prev_is_space_or_start = rebuilt.is_empty() || rebuilt.ends_with(' ');
            cursor = if next_is_space && prev_is_space_or_start {
                end + 1
            } else {
                end
            };
        }
        let tail: String = chars[cursor..].iter().collect();
        rebuilt.push_str(&tail);
        out_lines.push(rebuilt.trim_end().to_string());
    }

    let mut result = out_lines.join("\n");
    if trailing_newline && !result.is_empty() {
        result.push('\n');
    }
    (result, removed)
}

/// Truncate a string to at most `max_cols` terminal display columns.
fn truncate_display(text: &str, max_cols: usize) -> String {
    let mut out = String::new();
    let mut width = 0usize;
    let mut truncated = false;
    for ch in text.chars() {
        let ch = if matches!(ch, '\n' | '\r' | '\t') { ' ' } else { ch };
        let w = ch.width().unwrap_or(0);
        if width + w > max_cols.saturating_sub(1) {
            truncated = true;
            break;
        }
        out.push(ch);
        width += w;
    }
    if truncated {
        out.trim_end().to_string() + "…"
    } else {
        out
    }
}

/// Human-friendly single-line label for a draft or titleless memo.
pub fn draft_display_title(draft: &DraftInfo, max_cols: usize) -> String {
    let title = draft.title.trim();
    if !title.is_empty() {
        return truncate_display(title, max_cols);
    }
    let first_line = draft
        .content
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("");
    let cleaned = first_line
        .trim_start_matches(|c| c == '#' && first_line.starts_with("# "))
        .trim_start_matches("- ")
        .trim_start_matches("* ")
        .trim();
    let collapsed: String = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        "(empty)".to_string()
    } else {
        truncate_display(&collapsed, max_cols)
    }
}

fn scope_badge(project_group: &str, space_name: Option<&str>) -> String {
    match space_name {
        Some(space) if project_group == "~" || project_group.is_empty() => format!("[{space}]"),
        Some(space) => format!("[{space}/{project_group}]"),
        None => format!("[{project_group}]"),
    }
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

pub fn format_list_compact(draft: &DraftInfo, space_name: Option<&str>, now_ms: i64) -> String {
    let pin = if draft.pinned { "📌 " } else { "" };
    let arch = if draft.archived { " [archived]" } else { "" };
    let tags = match draft.tags.as_deref() {
        Some(t) if !t.is_empty() => format!("  {}", format_tags(t)),
        _ => String::new(),
    };
    let label = draft_display_title(draft, 56);
    let when = relative_time(draft.updated_at, now_ms);
    let scope = scope_badge(&draft.project_group, space_name);
    format!(
        "{}  {:>7}  {}{}{}  {}{}",
        short_id(&draft.id),
        when,
        pin,
        label,
        tags,
        scope,
        arch
    )
}

pub fn format_list_card(draft: &DraftInfo, space_name: Option<&str>, now_ms: i64) -> String {
    let mut lines = Vec::new();
    lines.push("────────────────────────────────────────".to_string());
    let pin = if draft.pinned { "  📌" } else { "" };
    let arch = if draft.archived { "  [archived]" } else { "" };
    let tags = match draft.tags.as_deref() {
        Some(t) if !t.is_empty() => format!("  {}", format_tags(t)),
        _ => String::new(),
    };
    let scope = scope_badge(&draft.project_group, space_name);
    let when = relative_time(draft.updated_at, now_ms);
    lines.push(format!(
        "{} · {} · {}{}{}{}",
        short_id(&draft.id),
        when,
        scope,
        pin,
        arch,
        tags
    ));
    if !draft.title.trim().is_empty() {
        lines.push(draft.title.trim().to_string());
    }
    let body = draft.content.trim_end();
    if !body.is_empty() {
        lines.push(String::new());
        lines.push(body.to_string());
    }
    lines.join("\n")
}

pub fn format_search_hit(
    draft: &DraftInfo,
    query: &str,
    space_name: Option<&str>,
    now_ms: i64,
) -> String {
    let mut out = vec![format_list_compact(draft, space_name, now_ms)];
    let terms: Vec<String> = query
        .split_whitespace()
        .filter(|t| !t.starts_with('#') && !t.is_empty())
        .map(|t| t.to_lowercase())
        .collect();
    if !terms.is_empty() {
        let mut shown = 0usize;
        for line in draft.content.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let lower = trimmed.to_lowercase();
            if terms.iter().any(|t| lower.contains(t)) {
                out.push(format!("  > {}", truncate_display(trimmed, 76)));
                shown += 1;
                if shown >= 2 {
                    break;
                }
            }
        }
    }
    out.join("\n")
}

pub fn format_meta_header(draft: &DraftInfo, space_name: Option<&str>, now_ms: i64) -> String {
    let mut lines = vec![format!("id: {}", draft.id)];
    if !draft.title.trim().is_empty() {
        lines.push(format!("title: {}", draft.title.trim()));
    }
    lines.push(format!("project: {}", draft.project_group));
    if let Some(space) = space_name {
        lines.push(format!("space: {space}"));
    } else if let Some(sid) = &draft.space_id {
        lines.push(format!("space_id: {sid}"));
    }
    if let Some(tags) = draft.tags.as_deref() {
        if !tags.is_empty() {
            lines.push(format!("tags: {}", format_tags(tags)));
        }
    }
    let mut flags = Vec::new();
    if draft.pinned {
        flags.push("pinned");
    }
    if draft.archived {
        flags.push("archived");
    }
    if !flags.is_empty() {
        lines.push(format!("flags: {}", flags.join(", ")));
    }
    lines.push(format!("created: {}", relative_time(draft.created_at, now_ms)));
    lines.push(format!("updated: {}", relative_time(draft.updated_at, now_ms)));
    lines.push("---".to_string());
    lines.join("\n")
}

fn heatmap_cell(count: u64, max_count: u64) -> char {
    if count == 0 {
        return '░';
    }
    if max_count <= 3 {
        return match count {
            1 => '▒',
            2 => '▓',
            _ => '█',
        };
    }
    let ratio = (count as f64) / (max_count as f64);
    if ratio <= 0.33 {
        '▒'
    } else if ratio <= 0.66 {
        '▓'
    } else {
        '█'
    }
}

/// Render a flomo-style stats summary + 7-row Unicode activity heatmap (`░▒▓█`).
pub fn render_stats(stats: &DraftStats, days: u32, today_days: i64) -> String {
    let span = i64::from(days.clamp(7, 365));
    let mut counts: HashMap<&str, u64> = HashMap::new();
    let mut max_count = 0u64;
    let mut end_day = today_days;
    for d in &stats.daily {
        counts.insert(d.date.as_str(), d.count);
        max_count = max_count.max(d.count);
        if let Some((y, m, day)) = parse_iso_date(&d.date) {
            let ds = days_from_civil(y, m, day);
            if ds > end_day {
                end_day = ds;
            }
        }
    }

    let start_day = end_day - span + 1;
    // Align to Monday (1970-01-01 was Thursday = 3 when Mon=0..Sun=6).
    let weekday = |day: i64| -> usize { (day + 3).rem_euclid(7) as usize };
    let grid_start = start_day - (weekday(start_day) as i64);
    let total_grid_days = end_day - grid_start + 1;
    let weeks = ((total_grid_days + 6) / 7) as usize;

    let mut rows: [String; 7] = Default::default();
    for w in 0..weeks {
        for dow in 0..7 {
            let day = grid_start + (w as i64) * 7 + (dow as i64);
            if day < start_day || day > end_day {
                rows[dow].push(' ');
            } else {
                let key = format_iso_date(day);
                let c = counts.get(key.as_str()).copied().unwrap_or(0);
                rows[dow].push(heatmap_cell(c, max_count));
            }
        }
    }

    let labels = ["Mon", "   ", "Wed", "   ", "Fri", "   ", "Sun"];
    let mut out = Vec::new();
    out.push(format!(
        "Memos: {} active ({} pinned, {} archived, {} untagged) · {} total",
        stats.active, stats.pinned, stats.archived, stats.untagged, stats.total
    ));
    out.push(format!(
        "Tags: {} · Active days: {} (last {} days)",
        stats.tag_count, stats.active_days, days
    ));
    out.push(String::new());
    for (label, row) in labels.iter().zip(rows.iter()) {
        out.push(format!("{label}  {row}"));
    }
    out.push("     Less ░▒▓█ More".to_string());
    out.join("\n")
}

pub(crate) fn infer_project_group() -> String {
    let cwd = std::env::current_dir()
        .ok()
        .and_then(|p| p.to_str().map(str::to_string))
        .unwrap_or_default();
    let raw = cwd.trim().trim_end_matches('/');
    if raw.is_empty() || raw == "~" || raw == "/" {
        return "~".to_string();
    }
    let segments: Vec<&str> = raw.split('/').filter(|s| !s.is_empty()).collect();
    if segments.len() == 2 && matches!(segments[0], "home" | "Users") {
        return "~".to_string();
    }
    for (i, seg) in segments.iter().enumerate() {
        if matches!(
            seg.to_ascii_lowercase().as_str(),
            "projects"
                | "project"
                | "repos"
                | "repo"
                | "code"
                | "workspace"
                | "workspaces"
                | "work"
                | "dev"
                | "github"
        ) {
            if let Some(project) = segments.get(i + 1) {
                return (*project).to_string();
            }
        }
    }
    segments.last().copied().unwrap_or("~").to_string()
}

// ---------------------------------------------------------------------------
// I/O helpers (stdin, file, $EDITOR, spaces, draft resolution)
// ---------------------------------------------------------------------------

pub(crate) fn read_stdin_string() -> Result<String, CliError> {
    let mut buf = String::new();
    std::io::stdin()
        .read_to_string(&mut buf)
        .map_err(|e| CliError::Usage(format!("failed to read stdin: {e}")))?;
    Ok(buf)
}

pub(crate) fn read_file_or_stdin(path: &str) -> Result<String, CliError> {
    if path == "-" {
        read_stdin_string()
    } else {
        std::fs::read_to_string(path)
            .map_err(|e| CliError::Usage(format!("failed to read '{path}': {e}")))
    }
}

pub(crate) fn open_in_editor(initial: &str) -> Result<String, CliError> {
    let editor_cmd = std::env::var("VISUAL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| std::env::var("EDITOR").ok().filter(|s| !s.trim().is_empty()))
        .unwrap_or_else(|| "vi".to_string());
    let mut parts = editor_cmd.split_whitespace();
    let program = parts
        .next()
        .ok_or_else(|| CliError::Usage("EDITOR is empty".to_string()))?;
    let args: Vec<&str> = parts.collect();

    let path = std::env::temp_dir().join(format!("offdesk-memo-{}.md", uuid::Uuid::new_v4()));
    std::fs::write(&path, initial)
        .map_err(|e| CliError::Usage(format!("failed to create temp file for editor: {e}")))?;

    let status = std::process::Command::new(program)
        .args(&args)
        .arg(&path)
        .status()
        .map_err(|e| {
            let _ = std::fs::remove_file(&path);
            CliError::Usage(format!("failed to launch editor '{editor_cmd}': {e}"))
        })?;

    let content = std::fs::read_to_string(&path)
        .map_err(|e| CliError::Usage(format!("failed to read edited file: {e}")));
    let _ = std::fs::remove_file(&path);

    if !status.success() {
        return Err(CliError::Usage(format!(
            "editor '{editor_cmd}' exited with status {status}"
        )));
    }
    content
}

pub(crate) async fn resolve_space_id(client: &HubClient, query: &str) -> Result<String, CliError> {
    let spaces = client.spaces().await?;
    Ok(resolve_space(query, &spaces)?.id.clone())
}

pub(crate) async fn load_space_names(client: &HubClient) -> HashMap<String, String> {
    client
        .spaces_optional()
        .await
        .ok()
        .flatten()
        .unwrap_or_default()
        .into_iter()
        .map(|s| (s.id, s.name))
        .collect()
}

async fn resolve_draft(client: &HubClient, query: &str) -> Result<DraftInfo, CliError> {
    let drafts = client.list_drafts(None, true).await?;
    resolve_prefix(query, &drafts, |d| d.id.as_str()).cloned()
}

/// Resolve a draft id or unique prefix; falls back to `GET /api/drafts/{id}` so
/// database rows (which `GET /api/drafts` omits) still work by full id.
pub(crate) async fn resolve_draft_full(client: &HubClient, query: &str) -> Result<DraftInfo, CliError> {
    let drafts = client.list_drafts(None, true).await?;
    match resolve_prefix(query, &drafts, |d| d.id.as_str()) {
        Ok(d) => Ok(d.clone()),
        Err(CliError::Usage(message)) if message.starts_with("no id matching") => {
            client.get_draft_info(query).await.map_err(|_| {
                CliError::Usage(format!(
                    "no draft matching '{query}' (database rows need their full id)"
                ))
            })
        }
        Err(error) => Err(error),
    }
}

/// A draft (or database row) reduced to what the version/share commands need.
struct DraftRef {
    id: String,
    title: String,
}

async fn resolve_draft_ref(client: &HubClient, query: &str) -> Result<DraftRef, CliError> {
    let drafts = client.list_drafts(None, true).await?;
    match resolve_prefix(query, &drafts, |d| d.id.as_str()) {
        Ok(d) => Ok(DraftRef {
            id: d.id.clone(),
            title: d.title.clone(),
        }),
        Err(CliError::Usage(message)) if message.starts_with("no id matching") => {
            match client.draft_get(query).await {
                Ok(row) => Ok(DraftRef {
                    id: row
                        .get("id")
                        .and_then(|v| v.as_str())
                        .unwrap_or(query)
                        .to_string(),
                    title: row
                        .get("title")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                }),
                Err(_) => Err(CliError::Usage(format!(
                    "no draft matching '{query}' (database rows need their full id)"
                ))),
            }
        }
        Err(error) => Err(error),
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// `offdesk memo [text...]` / `offdesk draft add [text...]`
pub async fn add(client: &HubClient, opts: AddOptions) -> Result<(), CliError> {
    let tags = clean_tags(&opts.tags);
    let content = if let Some(path) = &opts.file {
        read_file_or_stdin(path)?
    } else if !opts.text.is_empty() {
        opts.text.join(" ")
    } else if !std::io::stdin().is_terminal() {
        read_stdin_string()?
    } else {
        let edited = open_in_editor("")?;
        if edited.trim().is_empty() && opts.title.as_deref().unwrap_or("").trim().is_empty() {
            return Err(CliError::Usage("aborted: empty memo".to_string()));
        }
        edited
    };

    let title = opts.title.as_deref().unwrap_or("").trim();
    if title.is_empty() && content.trim().is_empty() {
        return Err(CliError::Usage("memo content must not be empty".to_string()));
    }

    let project_group = opts.project.unwrap_or_else(infer_project_group);
    let space_id = match opts.space.as_deref() {
        Some(q) => Some(resolve_space_id(client, q).await?),
        None => None,
    };
    let source_terminal_id = std::env::var("OFFDESK_TERMINAL_ID").ok();
    let source_machine_id = crate::local_machine::read_local_machine(
        &crate::local_machine::local_machine_path(),
    )
    .map(|m| m.machine_id);

    let draft = client
        .upsert_draft(&UpsertDraftPayload {
            title,
            content: &content,
            project_group: &project_group,
            source_terminal_id: source_terminal_id.as_deref(),
            source_machine_id: source_machine_id.as_deref(),
            pinned: opts.pin,
            force_new: true,
            tags: if tags.is_empty() { None } else { Some(&tags) },
            space_id: space_id.as_deref(),
            present: None,
        })
        .await?;

    if !tags.is_empty() && draft.tags.is_none() {
        warn_no_tag_support();
    }

    if opts.json {
        out_line(&json_pretty(&draft)?);
    } else {
        let label = draft_display_title(&draft, 56);
        let tag_str = match draft.tags.as_deref() {
            Some(t) if !t.is_empty() => format!("  {}", format_tags(t)),
            _ => String::new(),
        };
        out_line(&format!(
            "saved memo {} [{}] \"{}\"{}",
            short_id(&draft.id),
            draft.project_group,
            label,
            tag_str
        ));
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub async fn write(
    client: &HubClient,
    pos1: Option<String>,
    pos2: Option<String>,
    title_flag: Option<String>,
    file: Option<String>,
    project: Option<String>,
    space: Option<String>,
    pin: bool,
    force_new: bool,
    tags: Vec<String>,
    json: bool,
) -> Result<(), CliError> {
    let (title, input) = resolve_write_args(pos1, pos2, title_flag, file)?;
    let tags = clean_tags(&tags);
    let content = match input {
        WriteInput::Inline(text) => text,
        WriteInput::File(path) => read_file_or_stdin(&path)?,
        WriteInput::Stdin => {
            if std::io::stdin().is_terminal() {
                return Err(CliError::Usage(
                    "no content provided: pass inline content, --file <path>, or pipe via stdin (for quick memos use `offdesk memo`)"
                        .to_string(),
                ));
            }
            read_stdin_string()?
        }
    };
    let project_group = project.unwrap_or_else(infer_project_group);
    let space_id = match space.as_deref() {
        Some(q) => Some(resolve_space_id(client, q).await?),
        None => None,
    };
    let source_terminal_id = std::env::var("OFFDESK_TERMINAL_ID").ok();
    let source_machine_id = crate::local_machine::read_local_machine(
        &crate::local_machine::local_machine_path(),
    )
    .map(|m| m.machine_id);
    let draft = client
        .upsert_draft(&UpsertDraftPayload {
            title: &title,
            content: &content,
            project_group: &project_group,
            source_terminal_id: source_terminal_id.as_deref(),
            source_machine_id: source_machine_id.as_deref(),
            pinned: pin,
            force_new,
            tags: if tags.is_empty() { None } else { Some(&tags) },
            space_id: space_id.as_deref(),
            present: None,
        })
        .await?;
    if !tags.is_empty() && draft.tags.is_none() {
        warn_no_tag_support();
    }

    if json {
        out_line(&json_pretty(&draft)?);
    } else {
        out_line(&format!(
            "saved draft {} [{}] \"{}\"",
            short_id(&draft.id),
            draft.project_group,
            draft.title
        ));
    }
    Ok(())
}

pub async fn append(
    client: &HubClient,
    id_or_prefix: &str,
    text: Vec<String>,
    file: Option<String>,
    sep: String,
    ts: bool,
    json: bool,
) -> Result<(), CliError> {
    let raw = if let Some(path) = &file {
        read_file_or_stdin(path)?
    } else if !text.is_empty() {
        text.join(" ")
    } else if !std::io::stdin().is_terminal() {
        read_stdin_string()?
    } else {
        return Err(CliError::Usage(
            "nothing to append: pass text, --file <path>, or pipe via stdin".to_string(),
        ));
    };
    if raw.trim().is_empty() {
        return Err(CliError::Usage("append content must not be empty".to_string()));
    }
    let content = if ts {
        let prefix = format_ts_prefix(now_ms() / 1000, local_tz_offset_secs());
        apply_ts_prefix(&raw, &prefix)
    } else {
        raw
    };
    let draft = resolve_draft(client, id_or_prefix).await?;
    let updated = client
        .append_draft(
            &draft.id,
            &AppendDraftPayload {
                content: &content,
                separator: Some(&sep),
            },
        )
        .await?;
    if json {
        out_line(&json_pretty(&updated)?);
    } else {
        out_line(&format!(
            "appended to {} \"{}\"",
            short_id(&updated.id),
            draft_display_title(&updated, 56)
        ));
    }
    Ok(())
}

pub async fn edit(
    client: &HubClient,
    id_or_prefix: &str,
    opts: EditOptions,
) -> Result<(), CliError> {
    let draft = resolve_draft(client, id_or_prefix).await?;

    let has_flags = opts.title.is_some()
        || opts.content.is_some()
        || opts.file.is_some()
        || opts.project.is_some()
        || opts.space.is_some()
        || opts.no_space
        || opts.pin
        || opts.unpin;

    let content_from_input = if let Some(path) = &opts.file {
        Some(read_file_or_stdin(path)?)
    } else if let Some(c) = opts.content {
        Some(c)
    } else if !has_flags {
        if !std::io::stdin().is_terminal() {
            Some(read_stdin_string()?)
        } else {
            let edited = open_in_editor(&draft.content)?;
            if edited == draft.content {
                if opts.json {
                    out_line(&json_pretty(&draft)?);
                } else {
                    out_line("no changes");
                }
                return Ok(());
            }
            Some(edited)
        }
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

    let pinned = if opts.pin {
        Some(true)
    } else if opts.unpin {
        Some(false)
    } else {
        None
    };

    let updated = client
        .patch_draft(
            &draft.id,
            &PatchDraftPayload {
                title: opts.title.as_deref(),
                content: content_from_input.as_deref(),
                project_group: opts.project.as_deref(),
                pinned,
                archived: None,
                tags: None,
                space_id: space_patch.as_ref().map(|o| o.as_deref()),
                present: None,
            },
        )
        .await?;

    if opts.json {
        out_line(&json_pretty(&updated)?);
    } else {
        out_line(&format!(
            "updated draft {} \"{}\"",
            short_id(&updated.id),
            draft_display_title(&updated, 56)
        ));
    }
    Ok(())
}

pub async fn pin(
    client: &HubClient,
    id_or_prefix: &str,
    pinned: bool,
    json: bool,
) -> Result<(), CliError> {
    let draft = resolve_draft(client, id_or_prefix).await?;
    let updated = client
        .patch_draft(
            &draft.id,
            &PatchDraftPayload {
                pinned: Some(pinned),
                ..Default::default()
            },
        )
        .await?;
    if json {
        out_line(&json_pretty(&updated)?);
    } else {
        out_line(&format!(
            "{} draft {} \"{}\"",
            if pinned { "pinned" } else { "unpinned" },
            short_id(&updated.id),
            draft_display_title(&updated, 56)
        ));
    }
    Ok(())
}

pub async fn list(client: &HubClient, opts: ListOptions) -> Result<(), CliError> {
    let now = now_ms();
    let space_id = match opts.space.as_deref() {
        Some(q) => Some(resolve_space_id(client, q).await?),
        None => None,
    };
    let since = opts
        .since
        .as_deref()
        .map(|s| parse_date_spec(s, now, false))
        .transpose()?;
    let until = opts
        .until
        .as_deref()
        .map(|s| parse_date_spec(s, now, true))
        .transpose()?;
    let tags = clean_tags(&opts.tags);
    let archived = if opts.all {
        Some("all".to_string())
    } else if opts.archived {
        Some("archived".to_string())
    } else {
        Some("active".to_string())
    };

    let query = ListDraftsQuery {
        project: opts.project,
        space_id,
        include_unscoped: false,
        include_archived: opts.all || opts.archived,
        archived,
        q: opts.query,
        tags: tags.clone(),
        untagged: opts.untagged,
        pinned: if opts.pinned { Some(true) } else { None },
        since,
        until,
        sort: Some(opts.sort.as_str().to_string()),
        limit: opts.limit,
        offset: opts.offset,
    };

    let drafts = client.list_drafts_query(&query).await?;
    if !tags.is_empty() && !drafts.is_empty() && drafts.iter().all(|d| d.tags.is_none()) {
        warn_no_tag_support();
    }
    if opts.json {
        out_line(&json_pretty(&drafts)?);
        return Ok(());
    }
    if drafts.is_empty() {
        out_line("no drafts");
        return Ok(());
    }
    let space_names = load_space_names(client).await;
    for d in &drafts {
        let sname = d.space_id.as_deref().and_then(|id| space_names.get(id)).map(String::as_str);
        if opts.full {
            out_line(&format_list_card(d, sname, now));
        } else {
            out_line(&format_list_compact(d, sname, now));
        }
    }
    Ok(())
}

pub async fn search(client: &HubClient, opts: SearchOptions) -> Result<(), CliError> {
    let q = opts.query.join(" ");
    if q.trim().is_empty() {
        return Err(CliError::Usage("search query must not be empty".to_string()));
    }
    let space_id = match opts.space.as_deref() {
        Some(s) => Some(resolve_space_id(client, s).await?),
        None => None,
    };
    let tags = clean_tags(&opts.tags);
    let query = ListDraftsQuery {
        project: opts.project,
        space_id,
        include_unscoped: false,
        include_archived: opts.all,
        archived: Some(if opts.all { "all" } else { "active" }.to_string()),
        q: Some(q.clone()),
        tags,
        limit: Some(opts.limit),
        ..Default::default()
    };
    let drafts = client.list_drafts_query(&query).await?;
    if opts.json {
        out_line(&json_pretty(&drafts)?);
        return Ok(());
    }
    if drafts.is_empty() {
        out_line("no matching drafts");
        return Ok(());
    }
    let now = now_ms();
    let space_names = load_space_names(client).await;
    for d in &drafts {
        let sname = d.space_id.as_deref().and_then(|id| space_names.get(id)).map(String::as_str);
        out_line(&format_search_hit(d, &q, sname, now));
    }
    Ok(())
}

/// Compute the new explicit tag set for `draft tag`. Pure for testability.
fn apply_tag_edits(
    current_tags: &[String],
    inline_tags: &[String],
    add: &[String],
    rm: &[String],
    set: &[String],
    clear: bool,
    strip_inline: bool,
) -> Result<(Vec<String>, Vec<String>), CliError> {
    let mut working: Vec<String> = if clear || !set.is_empty() {
        Vec::new()
    } else {
        current_tags
            .iter()
            .filter(|t| !contains_tag(inline_tags, t))
            .cloned()
            .collect()
    };
    for t in set.iter().chain(add.iter()) {
        if !contains_tag(&working, t) {
            working.push(t.clone());
        }
    }
    let mut inline_to_strip: Vec<String> = if clear && strip_inline {
        inline_tags.to_vec()
    } else {
        Vec::new()
    };
    for t in rm {
        if contains_tag(&working, t) {
            working.retain(|w| !w.to_lowercase().eq(&t.to_lowercase()));
            if strip_inline && contains_tag(inline_tags, t) && !contains_tag(&inline_to_strip, t) {
                inline_to_strip.push(t.clone());
            }
        } else if contains_tag(inline_tags, t) {
            if strip_inline {
                if !contains_tag(&inline_to_strip, t) {
                    inline_to_strip.push(t.clone());
                }
            } else {
                return Err(CliError::Usage(format!(
                    "tag '{t}' comes from #{t} in the draft body; pass --strip-inline or edit the body to remove it"
                )));
            }
        } else {
            return Err(CliError::Usage(format!("tag '{t}' is not on this draft")));
        }
    }
    Ok((working, inline_to_strip))
}

#[allow(clippy::too_many_arguments)]
pub async fn tag(
    client: &HubClient,
    id_or_prefix: &str,
    add: Vec<String>,
    rm: Vec<String>,
    set: Vec<String>,
    clear: bool,
    strip_inline: bool,
    json: bool,
) -> Result<(), CliError> {
    let (add, rm, set) = (clean_tags(&add), clean_tags(&rm), clean_tags(&set));
    let draft = resolve_draft(client, id_or_prefix).await?;
    let Some(current) = draft.tags.as_deref() else {
        return Err(CliError::Usage(
            "this hub does not support draft tags; upgrade the hub".to_string(),
        ));
    };
    let inline = draft.inline_tags.as_deref().unwrap_or_default();

    // No mutation flags: inspect this draft's explicit + inline tags.
    if add.is_empty() && rm.is_empty() && set.is_empty() && !clear {
        let explicit: Vec<String> = current
            .iter()
            .filter(|t| !contains_tag(inline, t))
            .cloned()
            .collect();
        if json {
            out_line(&json_pretty(&serde_json::json!({
                "id": draft.id,
                "title": draft.title,
                "tags": current,
                "explicit_tags": explicit,
                "inline_tags": inline,
            }))?);
        } else if current.is_empty() {
            out_line(&format!(
                "{} \"{}\": no tags",
                short_id(&draft.id),
                draft_display_title(&draft, 56)
            ));
        } else {
            let mut parts = Vec::new();
            if !explicit.is_empty() {
                parts.push(format!("explicit: {}", format_tags(&explicit)));
            }
            if !inline.is_empty() {
                parts.push(format!("inline: {}", format_tags(inline)));
            }
            out_line(&format!(
                "{} \"{}\": {}",
                short_id(&draft.id),
                draft_display_title(&draft, 56),
                parts.join("  |  ")
            ));
        }
        return Ok(());
    }

    let (next_explicit, inline_to_strip) =
        apply_tag_edits(current, inline, &add, &rm, &set, clear, strip_inline)?;
    let next_content = if inline_to_strip.is_empty() {
        None
    } else {
        let (stripped, _) = strip_inline_tags(&draft.content, &inline_to_strip);
        Some(stripped)
    };

    let updated = client
        .patch_draft(
            &draft.id,
            &PatchDraftPayload {
                content: next_content.as_deref(),
                tags: Some(&next_explicit),
                ..Default::default()
            },
        )
        .await?;
    if json {
        out_line(&json_pretty(&updated)?);
    } else {
        let all = updated.tags.as_deref().unwrap_or_default();
        out_line(&format!(
            "{} \"{}\": {}",
            short_id(&updated.id),
            draft_display_title(&updated, 56),
            if all.is_empty() {
                "no tags".to_string()
            } else {
                format_tags(all)
            }
        ));
    }
    Ok(())
}

/// Tag tree over drafts: each node counts the drafts carrying it or a
/// descendant. Keys are lowercase path segments; the first spelling is kept.
fn tag_tree(drafts: &[DraftInfo]) -> Vec<(Vec<String>, u64)> {
    let mut nodes: BTreeMap<Vec<String>, (Vec<String>, u64)> = BTreeMap::new();
    for d in drafts {
        let mut seen: HashSet<Vec<String>> = HashSet::new();
        for tag in d.tags.as_deref().unwrap_or_default() {
            let segs: Vec<String> = tag.split('/').map(str::to_string).collect();
            for n in 1..=segs.len() {
                let display = segs[..n].to_vec();
                let key: Vec<String> = display.iter().map(|s| s.to_lowercase()).collect();
                if seen.insert(key.clone()) {
                    nodes.entry(key).or_insert_with(|| (display, 0)).1 += 1;
                }
            }
        }
    }
    nodes.into_values().collect()
}

pub async fn tags(
    client: &HubClient,
    project: Option<String>,
    space: Option<String>,
    all: bool,
    flat: bool,
    json: bool,
) -> Result<(), CliError> {
    let space_id = match space.as_deref() {
        Some(q) => Some(resolve_space_id(client, q).await?),
        None => None,
    };
    let drafts = client
        .list_drafts_query(&ListDraftsQuery {
            project,
            space_id,
            include_archived: all,
            archived: Some(if all { "all" } else { "active" }.to_string()),
            ..Default::default()
        })
        .await?;
    if !drafts.is_empty() && drafts.iter().all(|d| d.tags.is_none()) {
        warn_no_tag_support();
    }
    let tree = tag_tree(&drafts);
    if json {
        let items: Vec<serde_json::Value> = tree
            .iter()
            .map(|(path, count)| serde_json::json!({"tag": path.join("/"), "count": count}))
            .collect();
        out_line(&json_pretty(&items)?);
        return Ok(());
    }
    if tree.is_empty() {
        out_line("no tags");
        return Ok(());
    }
    for (path, count) in tree {
        if flat {
            out_line(&format!("#{} ({})", path.join("/"), count));
        } else {
            out_line(&format!(
                "{}{} ({})",
                "  ".repeat(path.len() - 1),
                path.last().map(String::as_str).unwrap_or(""),
                count
            ));
        }
    }
    Ok(())
}

pub async fn read(
    client: &HubClient,
    id_or_prefix: &str,
    version: Option<&str>,
    meta: bool,
    json: bool,
) -> Result<(), CliError> {
    if let Some(version) = version {
        let draft = resolve_draft_ref(client, id_or_prefix).await?;
        let version = resolve_version(client, &draft.id, version).await?;
        let full = client.draft_version(&draft.id, &str_of(&version, "id")).await?;
        if json {
            out_line(&json_pretty(&full)?);
        } else {
            if meta {
                out_line(&format!("id: {}", str_of(&full, "id")));
                out_line(&format!("draft_id: {}", str_of(&full, "draft_id")));
                let title = str_of(&full, "title");
                if !title.trim().is_empty() {
                    out_line(&format!("title: {title}"));
                }
                let created = full.get("created_at").and_then(|t| t.as_i64()).unwrap_or(0);
                out_line(&format!("saved: {}", ago(Some(created))));
                out_line("---");
            }
            out_line(full.get("content").and_then(|v| v.as_str()).unwrap_or(""));
        }
        return Ok(());
    }
    let draft = resolve_draft_full(client, id_or_prefix).await?;
    if json {
        out_line(&json_pretty(&draft)?);
    } else {
        if meta {
            let space_names = load_space_names(client).await;
            let sname = draft
                .space_id
                .as_deref()
                .and_then(|id| space_names.get(id))
                .map(String::as_str);
            out_line(&format_meta_header(&draft, sname, now_ms()));
        }
        out_line(&draft.content);
    }
    Ok(())
}

fn str_of(value: &serde_json::Value, key: &str) -> String {
    value
        .get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

async fn resolve_version(
    client: &HubClient,
    draft_id: &str,
    query: &str,
) -> Result<serde_json::Value, CliError> {
    let versions = client.draft_versions(draft_id).await?;
    let versions = versions.as_array().cloned().unwrap_or_default();
    resolve_prefix(query, &versions, |v| {
        v.get("id").and_then(|id| id.as_str()).unwrap_or("")
    })
    .cloned()
    .map_err(|e| match e {
        CliError::Usage(m) if m.starts_with("no id matching") => {
            CliError::Usage(format!(
                "no version matching '{query}'; see `offdesk draft history`"
            ))
        }
        other => other,
    })
}

pub async fn history(client: &HubClient, id_or_prefix: &str, json: bool) -> Result<(), CliError> {
    let draft = resolve_draft_ref(client, id_or_prefix).await?;
    let versions = client.draft_versions(&draft.id).await?;
    if json {
        out_line(&json_pretty(&versions)?);
        return Ok(());
    }
    let versions = versions.as_array().cloned().unwrap_or_default();
    if versions.is_empty() {
        out_line("no saved versions");
        return Ok(());
    }
    for v in &versions {
        out_line(&format!(
            "{}  {}  {} B  {}",
            short_id(&str_of(v, "id")),
            share::when(v.get("created_at").and_then(|t| t.as_i64()).unwrap_or(0)),
            v.get("size").and_then(|s| s.as_u64()).unwrap_or(0),
            str_of(v, "title")
        ));
    }
    Ok(())
}

pub async fn restore(
    client: &HubClient,
    id_or_prefix: &str,
    version: &str,
    json: bool,
) -> Result<(), CliError> {
    let draft = resolve_draft_ref(client, id_or_prefix).await?;
    let version = resolve_version(client, &draft.id, version).await?;
    let version_id = str_of(&version, "id");
    let restored = client.draft_version_restore(&draft.id, &version_id).await?;
    if json {
        out_line(&json_pretty(&restored)?);
    } else {
        out_line(&format!(
            "restored \"{}\" to version {} (previous state saved as a new version)",
            str_of(&restored, "title"),
            short_id(&version_id)
        ));
    }
    Ok(())
}

pub async fn share(
    client: &HubClient,
    id_or_prefix: &str,
    live: bool,
    expires: Option<&str>,
    json: bool,
) -> Result<(), CliError> {
    let days = expires.map(share::parse_expires).transpose()?;
    let draft = resolve_draft_ref(client, id_or_prefix).await?;
    let mode = if live { "live" } else { "snapshot" };
    let body = share::build_create_body("draft", &draft.id, mode, None, days);
    share::create(client, &body, json).await
}

pub async fn shares(client: &HubClient, draft: Option<&str>, json: bool) -> Result<(), CliError> {
    let target = match draft {
        Some(query) => Some(resolve_draft_ref(client, query).await?.id),
        None => None,
    };
    share::list(client, "draft", target.as_deref(), json).await
}

pub async fn unshare(client: &HubClient, query: &str, json: bool) -> Result<(), CliError> {
    share::unshare(client, "draft", query, json, || async {
        let draft = resolve_draft_ref(client, query).await?;
        Ok((draft.id, draft.title))
    })
    .await
}

pub async fn archive(
    client: &HubClient,
    id_or_prefix: &str,
    restore: bool,
    json: bool,
) -> Result<(), CliError> {
    let draft = resolve_draft(client, id_or_prefix).await?;
    let updated = client
        .patch_draft(
            &draft.id,
            &PatchDraftPayload {
                archived: Some(!restore),
                ..Default::default()
            },
        )
        .await?;
    if json {
        out_line(&json_pretty(&updated)?);
    } else {
        out_line(&format!(
            "{} draft {} \"{}\"",
            if restore { "unarchived" } else { "archived" },
            short_id(&updated.id),
            draft_display_title(&updated, 56)
        ));
    }
    Ok(())
}

pub async fn rm(client: &HubClient, id_or_prefix: &str, json: bool) -> Result<(), CliError> {
    let draft = resolve_draft(client, id_or_prefix).await?;
    client.delete_draft(&draft.id).await?;
    if json {
        out_line(&json_pretty(&serde_json::json!({
            "deleted": true,
            "id": draft.id,
            "title": draft.title,
        }))?);
    } else {
        out_line(&format!(
            "deleted draft {} \"{}\"",
            short_id(&draft.id),
            draft_display_title(&draft, 56)
        ));
    }
    Ok(())
}

pub async fn stats(
    client: &HubClient,
    days: u32,
    project: Option<String>,
    space: Option<String>,
    json: bool,
) -> Result<(), CliError> {
    let space_id = match space.as_deref() {
        Some(q) => Some(resolve_space_id(client, q).await?),
        None => None,
    };
    let data = client
        .draft_stats(&DraftStatsQuery {
            days: Some(days),
            space_id,
            include_unscoped: false,
            project,
        })
        .await?;
    if json {
        out_line(&json_pretty(&data)?);
    } else {
        let today_days = now_ms().div_euclid(DAY_MS);
        out_line(&render_stats(&data, days, today_days));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    fn sample_draft(title: &str, content: &str, tags: Option<&[&str]>) -> DraftInfo {
        DraftInfo {
            id: "a1b2c3d4-5678-90ab-cdef-111111111111".into(),
            title: title.into(),
            content: content.into(),
            project_group: "webmux".into(),
            source_terminal_id: None,
            source_machine_id: None,
            pinned: false,
            archived: false,
            created_at: 1_700_000_000_000,
            updated_at: 1_700_000_000_000,
            tags: tags.map(v),
            inline_tags: None,
            space_id: None,
        }
    }

    #[test]
    fn match_includes_descendants_only() {
        assert!(tag_matches("research", "research"));
        assert!(tag_matches("Research/Competitors", "research"));
        assert!(!tag_matches("researchers", "research"));
        assert!(!tag_matches("research", "research/competitors"));
    }

    #[test]
    fn tag_edits_with_and_without_strip_inline() {
        let cur = v(&["a", "b", "inl"]);
        let inline = v(&["inl"]);
        assert_eq!(
            apply_tag_edits(&cur, &inline, &v(&["c"]), &[], &[], false, false).unwrap(),
            (v(&["a", "b", "c"]), vec![])
        );
        assert_eq!(
            apply_tag_edits(&cur, &inline, &[], &v(&["A"]), &[], false, false).unwrap(),
            (v(&["b"]), vec![])
        );
        assert_eq!(
            apply_tag_edits(&cur, &inline, &[], &[], &v(&["x"]), false, false).unwrap(),
            (v(&["x"]), vec![])
        );
        assert_eq!(
            apply_tag_edits(&cur, &inline, &[], &[], &[], true, false).unwrap(),
            (vec![], vec![])
        );
        assert_eq!(
            apply_tag_edits(&cur, &inline, &[], &[], &[], true, true).unwrap(),
            (vec![], v(&["inl"]))
        );
        assert_eq!(
            apply_tag_edits(&cur, &inline, &v(&["z"]), &[], &[], true, false).unwrap(),
            (v(&["z"]), vec![])
        );
        let err = apply_tag_edits(&cur, &inline, &[], &v(&["inl"]), &[], false, false).unwrap_err();
        assert!(format!("{err:?}").contains("--strip-inline"));
        assert_eq!(
            apply_tag_edits(&cur, &inline, &[], &v(&["INL"]), &[], false, true).unwrap(),
            (v(&["a", "b"]), v(&["INL"]))
        );
        assert!(apply_tag_edits(&cur, &inline, &[], &v(&["nope"]), &[], false, false).is_err());
    }

    #[test]
    fn strip_inline_respects_code_links_urls_and_cjk() {
        let src = "Idea about #Research/AI and #todo\n```sh\n#Research/AI\n```\n`#Research/AI` [x](http://a/#Research/AI) https://a.com/#Research/AI\n记录 #调研/竞品。\n";
        let (out, count) = strip_inline_tags(src, &v(&["research/ai", "调研/竞品"]));
        assert_eq!(count, 2);
        assert!(out.contains("Idea about and #todo"));
        assert!(out.contains("```sh\n#Research/AI\n```"));
        assert!(out.contains("`#Research/AI`"));
        assert!(out.contains("[x](http://a/#Research/AI)"));
        assert!(out.contains("https://a.com/#Research/AI"));
        assert!(out.contains("记录 。"));
    }

    #[test]
    fn tree_counts_include_descendants_once_per_draft() {
        let drafts = vec![
            sample_draft("t", "", Some(&["a/b", "a/c"])),
            sample_draft("t", "", Some(&["a"])),
            sample_draft("t", "", Some(&["A/B", "z"])),
            sample_draft("t", "", None),
        ];
        let tree = tag_tree(&drafts);
        let flat: Vec<(String, u64)> = tree.iter().map(|(p, c)| (p.join("/"), *c)).collect();
        assert_eq!(
            flat,
            vec![
                ("a".to_string(), 3),
                ("a/b".to_string(), 2),
                ("a/c".to_string(), 1),
                ("z".to_string(), 1)
            ]
        );
    }

    #[test]
    fn absent_tags_and_space_id_deserialize_as_none() {
        let d: DraftInfo = serde_json::from_str(
            r#"{"id":"1","title":"","content":"hi","project_group":"p","source_terminal_id":null,"pinned":false,"archived":false,"created_at":1,"updated_at":2}"#,
        )
        .unwrap();
        assert!(d.tags.is_none());
        assert!(d.space_id.is_none());
        let d: DraftInfo = serde_json::from_str(
            r#"{"id":"1","title":"t","content":"","project_group":"p","source_terminal_id":null,"pinned":false,"archived":false,"created_at":1,"updated_at":2,"tags":[],"space_id":"sp-1"}"#,
        )
        .unwrap();
        assert_eq!(d.tags, Some(vec![]));
        assert_eq!(d.space_id.as_deref(), Some("sp-1"));
    }

    #[test]
    fn write_arg_resolution_supports_positional_and_flag_titles() {
        assert_eq!(
            resolve_write_args(Some("T".into()), Some("B".into()), None, None).unwrap(),
            ("T".into(), WriteInput::Inline("B".into()))
        );
        assert_eq!(
            resolve_write_args(Some("T".into()), None, None, None).unwrap(),
            ("T".into(), WriteInput::Stdin)
        );
        assert_eq!(
            resolve_write_args(None, None, Some("T".into()), None).unwrap(),
            ("T".into(), WriteInput::Stdin)
        );
        assert_eq!(
            resolve_write_args(Some("Body".into()), None, Some("T".into()), None).unwrap(),
            ("T".into(), WriteInput::Inline("Body".into()))
        );
        assert_eq!(
            resolve_write_args(None, None, Some("T".into()), Some("a.md".into())).unwrap(),
            ("T".into(), WriteInput::File("a.md".into()))
        );
        assert!(resolve_write_args(None, None, None, None).is_err());
        assert!(resolve_write_args(Some("  ".into()), None, None, None).is_err());
        assert!(resolve_write_args(Some("T".into()), Some("B".into()), None, Some("f".into())).is_err());
        assert!(resolve_write_args(Some("B".into()), Some("Extra".into()), Some("T".into()), None).is_err());
    }

    #[test]
    fn date_and_duration_parsing() {
        // 2026-03-15 12:00:00 UTC
        let day = days_from_civil(2026, 3, 15);
        assert_eq!(civil_from_days(day), (2026, 3, 15));
        let now = day * DAY_MS + 12 * HOUR_MS;

        assert_eq!(parse_date_spec("today", now, false).unwrap(), day * DAY_MS);
        assert_eq!(parse_date_spec("today", now, true).unwrap(), day * DAY_MS + DAY_MS - 1);
        assert_eq!(parse_date_spec("yesterday", now, false).unwrap(), (day - 1) * DAY_MS);
        assert_eq!(parse_date_spec("7d", now, false).unwrap(), now - 7 * DAY_MS);
        assert_eq!(parse_date_spec("2w", now, false).unwrap(), now - 14 * DAY_MS);
        assert_eq!(parse_date_spec("1m", now, false).unwrap(), now - 30 * DAY_MS);
        assert_eq!(parse_date_spec("6h", now, false).unwrap(), now - 6 * HOUR_MS);
        assert_eq!(
            parse_date_spec("2024-02-29", now, false).unwrap(),
            days_from_civil(2024, 2, 29) * DAY_MS
        );
        assert_eq!(
            parse_date_spec("2026-03-01", now, true).unwrap(),
            days_from_civil(2026, 3, 1) * DAY_MS + DAY_MS - 1
        );
        // Non-leap year Feb 29 rejected.
        assert!(parse_date_spec("2026-02-29", now, false).is_err());
        assert!(parse_date_spec("0d", now, false).is_err());
        assert!(parse_date_spec("bogus", now, false).is_err());
    }

    #[test]
    fn timestamp_prefix_and_tz_parsing() {
        assert_eq!(parse_tz_offset("+0800"), Some(8 * 3600));
        assert_eq!(parse_tz_offset("-0530"), Some(-(5 * 3600 + 1800)));
        assert_eq!(parse_tz_offset("bad"), None);

        let epoch = days_from_civil(2026, 11, 28) * 86_400 + 6 * 3600 + 15 * 60;
        assert_eq!(format_ts_prefix(epoch, 0), "[2026-11-28 06:15]");
        assert_eq!(format_ts_prefix(epoch, 8 * 3600), "[2026-11-28 14:15]");
        assert_eq!(apply_ts_prefix("hello", "[2026-11-28 14:15]"), "[2026-11-28 14:15] hello");
        assert_eq!(
            apply_ts_prefix("line1\nline2", "[2026-11-28 14:15]"),
            "[2026-11-28 14:15]\nline1\nline2"
        );
    }

    #[test]
    fn display_title_and_list_formatting_for_titleless_memos() {
        let now = 1_700_000_000_000 + 2 * HOUR_MS;
        let mut memo = sample_draft("", "\n  - Quick thought about #flomo  \nsecond line", Some(&["flomo"]));
        memo.pinned = true;
        assert_eq!(draft_display_title(&memo, 56), "Quick thought about #flomo");

        let compact = format_list_compact(&memo, Some("Work"), now);
        assert!(compact.contains("a1b2c3d4"));
        assert!(compact.contains("2h ago"));
        assert!(compact.contains("📌 Quick thought about #flomo"));
        assert!(compact.contains("#flomo"));
        assert!(compact.contains("[Work/webmux]"));

        let card = format_list_card(&memo, None, now);
        assert!(card.contains("a1b2c3d4 · 2h ago · [webmux]  📌  #flomo"));
        assert!(card.contains("second line"));

        let hit = format_search_hit(&memo, "second #flomo", None, now);
        assert!(hit.contains("  > second line"));
    }

    #[test]
    fn heatmap_rendering_includes_summary_and_unicode_blocks() {
        let today = days_from_civil(2026, 11, 28);
        let stats = DraftStats {
            total: 15,
            active: 12,
            archived: 3,
            pinned: 2,
            untagged: 1,
            tag_count: 5,
            active_days: 4,
            daily: vec![
                DailyCount { date: "2026-11-25".into(), count: 1 },
                DailyCount { date: "2026-11-26".into(), count: 2 },
                DailyCount { date: "2026-11-27".into(), count: 4 },
                DailyCount { date: "2026-11-28".into(), count: 6 },
            ],
        };
        let rendered = render_stats(&stats, 30, today);
        assert!(rendered.contains("Memos: 12 active (2 pinned, 3 archived, 1 untagged) · 15 total"));
        assert!(rendered.contains("Tags: 5 · Active days: 4 (last 30 days)"));
        assert!(rendered.contains("Mon  "));
        assert!(rendered.contains("Less ░▒▓█ More"));
        assert!(rendered.contains('░'));
        assert!(rendered.contains('▒'));
        assert!(rendered.contains('▓'));
        assert!(rendered.contains('█'));
    }
}
