//! Bot Self-Reflection / Improvement Registry V1 (`bot_improvements` and
//! `bot_improvement_events`).
//!
//! Captures actionable friction signals from Bots, users, and zero-token Hub hooks
//! (work-item rejections, message delivery failures, routine failures), deduplicates
//! them cleanly into per-user improvement items (`I-1`, `I-2`, ...), gates maintainer
//! notifications on threshold / urgency, and builds zero-LLM digest summaries.

use std::collections::BTreeMap;

use chrono::DateTime;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use super::bot_text::clean_text;
use super::now_ms;
use super::settings::{delete_user_setting, get_user_setting, set_user_setting};
use super::terminal_bots::{find_active_bot_by_handle, get_bot, BotError, TerminalBotRow};

pub const AREAS: &[&str] = &["platform", "tool", "skill", "rule", "knowledge", "unknown"];
pub const STATUSES: &[&str] = &["open", "linked", "verifying", "resolved", "dismissed"];
pub const SOURCES: &[&str] = &[
    "bot",
    "hub_reject",
    "hub_delivery_fail",
    "hub_routine_fail",
    "user",
];

pub const MAX_TEXT_CHARS: usize = 1_200;
pub const MAX_KEY_SLUG_CHARS: usize = 64;
pub const MAX_REF_CHARS: usize = 128;
pub const DEFAULT_LIST_LIMIT: usize = 100;
pub const MAX_LIST_LIMIT: usize = 500;
pub const URGENT_COOLDOWN_MS: i64 = 10 * 60 * 1_000;
pub const MAX_DIGEST_ITEMS_IN_TEXT: usize = 12;

pub const DEFAULT_MAINTAINER_SETTING_KEY: &str = "improvements.default_maintainer_bot";
pub const SPACE_MAINTAINER_PREFIX: &str = "improvements.space_maintainer.";
pub const LAST_DIGEST_DAY_PREFIX: &str = "improvements.last_digest_day.";
pub const LAST_URGENT_AT_PREFIX: &str = "improvements.last_urgent_at.";
pub const FALLBACK_MAINTAINER_HANDLE: &str = "webmux";

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bot_improvements (
            id TEXT PRIMARY KEY,
            seq INTEGER NOT NULL,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            space_id TEXT,
            area TEXT NOT NULL,
            dedupe_key TEXT NOT NULL,
            key_label TEXT,
            observation TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'open',
            severity TEXT NOT NULL DEFAULT 'normal',
            occurrence_count INTEGER NOT NULL DEFAULT 1,
            distinct_bots_count INTEGER NOT NULL DEFAULT 1,
            distinct_tasks_count INTEGER NOT NULL DEFAULT 0,
            linked_work_item_ref TEXT,
            maintainer_bot_id TEXT,
            resolution_note TEXT,
            last_notified_at INTEGER,
            notified_occurrence_count INTEGER NOT NULL DEFAULT 0,
            first_seen_at INTEGER NOT NULL,
            last_seen_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            UNIQUE(user_id, seq)
        );
        CREATE INDEX IF NOT EXISTS idx_bot_improvements_user_dedupe
            ON bot_improvements(user_id, dedupe_key);
        CREATE INDEX IF NOT EXISTS idx_bot_improvements_user_status_seen
            ON bot_improvements(user_id, status, last_seen_at DESC);

        CREATE TABLE IF NOT EXISTS bot_improvement_events (
            id TEXT PRIMARY KEY,
            improvement_id TEXT NOT NULL REFERENCES bot_improvements(id) ON DELETE CASCADE,
            source TEXT NOT NULL,
            bot_id TEXT,
            bot_handle TEXT,
            space_id TEXT,
            terminal_id TEXT,
            work_item_ref TEXT,
            evidence_ref TEXT,
            note TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_bot_improvement_events_improvement
            ON bot_improvement_events(improvement_id, created_at DESC);
        ",
    )
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct BotImprovementRow {
    pub id: String,
    pub seq: i64,
    pub ref_code: String,
    pub user_id: String,
    pub space_id: Option<String>,
    pub area: String,
    pub dedupe_key: String,
    pub key_label: Option<String>,
    pub observation: String,
    pub status: String,
    pub severity: String,
    pub occurrence_count: i64,
    pub distinct_bots_count: i64,
    pub distinct_tasks_count: i64,
    pub linked_work_item_ref: Option<String>,
    pub maintainer_bot_id: Option<String>,
    pub resolution_note: Option<String>,
    pub last_notified_at: Option<i64>,
    pub notified_occurrence_count: i64,
    pub first_seen_at: i64,
    pub last_seen_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct BotImprovementEventRow {
    pub id: String,
    pub improvement_id: String,
    pub source: String,
    pub bot_id: Option<String>,
    pub bot_handle: Option<String>,
    pub space_id: Option<String>,
    pub terminal_id: Option<String>,
    pub work_item_ref: Option<String>,
    pub evidence_ref: Option<String>,
    pub note: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct RecordImprovementResult {
    pub improvement: BotImprovementRow,
    pub created: bool,
    pub reopened: bool,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct ImprovementCounts {
    pub open: i64,
    pub linked: i64,
    pub verifying: i64,
    pub resolved: i64,
    pub dismissed: i64,
    pub ready: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ImprovementListResponse {
    pub improvements: Vec<BotImprovementRow>,
    pub counts: ImprovementCounts,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ImprovementDetail {
    pub improvement: BotImprovementRow,
    pub events: Vec<BotImprovementEventRow>,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct MaintainerConfig {
    pub default_maintainer: Option<String>,
    pub space_maintainers: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Default)]
pub struct MaintainerConfigPatch {
    /// `None` = leave unchanged; `Some(None)` = clear; `Some(Some(v))` = set.
    pub default_maintainer: Option<Option<String>>,
    /// Map of `space_id -> None` (clear) or `Some(v)` (set).
    pub space_maintainers: Option<BTreeMap<String, Option<String>>>,
}

#[derive(Debug, Clone, Default)]
pub struct NewImprovement<'a> {
    pub observation: &'a str,
    pub area: Option<&'a str>,
    pub key: Option<&'a str>,
    pub explicit_dedupe_key: Option<&'a str>,
    pub key_label: Option<&'a str>,
    pub urgent: bool,
    pub source: Option<&'a str>,
    pub bot_id: Option<&'a str>,
    pub bot_handle: Option<&'a str>,
    pub space_id: Option<&'a str>,
    pub terminal_id: Option<&'a str>,
    pub work_item_ref: Option<&'a str>,
    pub evidence_ref: Option<&'a str>,
}

#[derive(Debug, Clone, Default)]
pub struct ImprovementFilter<'a> {
    pub status: Option<&'a str>,
    pub area: Option<&'a str>,
    pub space_id: Option<&'a str>,
    pub bot_id: Option<&'a str>,
    pub q: Option<&'a str>,
    pub ready_only: bool,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DueDigest {
    pub user_id: String,
    pub maintainer_bot_id: String,
    pub urgent: bool,
    pub daily: bool,
    pub improvement_ids: Vec<String>,
    pub ref_codes: Vec<String>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RefOrId<'a> {
    Seq(i64),
    Id(&'a str),
}

// --- helpers ----------------------------------------------------------------------------

pub fn ref_code(seq: i64) -> String {
    format!("I-{seq}")
}

pub fn parse_ref_or_id(raw: &str) -> Option<RefOrId<'_>> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    if let Some(rest) = s.strip_prefix("I-").or_else(|| s.strip_prefix("i-")) {
        if !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()) {
            if let Ok(seq) = rest.parse::<i64>() {
                if seq > 0 {
                    return Some(RefOrId::Seq(seq));
                }
            }
        }
    }
    if s.bytes().all(|b| b.is_ascii_digit()) {
        if let Ok(seq) = s.parse::<i64>() {
            if seq > 0 {
                return Some(RefOrId::Seq(seq));
            }
        }
    }
    Some(RefOrId::Id(s))
}

pub fn sanitize_and_clip(input: &str, max_chars: usize) -> String {
    let cleaned = clean_text(input, true);
    clip_chars(&cleaned, max_chars)
}

fn clip_chars(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        return s.to_string();
    }
    s.chars().take(max_chars).collect()
}

fn clip_single_line(s: &str, max_chars: usize) -> String {
    let flat = s
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if flat.chars().count() <= max_chars {
        return flat;
    }
    let prefix: String = flat.chars().take(max_chars.saturating_sub(1)).collect();
    format!("{prefix}…")
}

/// Slugify a caller-supplied dedupe key to lowercase `[a-z0-9._-]`, max 64 chars.
pub fn slugify_key(raw: &str) -> Option<String> {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in raw.trim().chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_lowercase()
            || lower.is_ascii_digit()
            || lower == '.'
            || lower == '_'
            || lower == '-'
        {
            if lower == '-' {
                if prev_dash || out.is_empty() {
                    continue;
                }
                prev_dash = true;
            } else {
                prev_dash = false;
            }
            out.push(lower);
        } else if (ch.is_whitespace() || matches!(ch, '/' | ':' | '\\')) && !out.is_empty() && !prev_dash {
            out.push('-');
            prev_dash = true;
        }
        if out.len() >= MAX_KEY_SLUG_CHARS {
            break;
        }
    }
    let trimmed = out.trim_matches(|c| c == '-' || c == '.').to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

fn clean_opt(s: Option<&str>, max_chars: usize) -> Option<String> {
    s.map(|v| sanitize_and_clip(v, max_chars))
        .filter(|v| !v.is_empty())
}

fn validate_area(area: Option<&str>) -> Result<&'static str, BotError> {
    let raw = area.map(str::trim).filter(|s| !s.is_empty()).unwrap_or("unknown");
    AREAS
        .iter()
        .copied()
        .find(|&a| a.eq_ignore_ascii_case(raw))
        .ok_or_else(|| {
            BotError::Invalid(format!(
                "invalid area '{raw}'; expected one of: {}",
                AREAS.join(", ")
            ))
        })
}

fn validate_source(source: Option<&str>) -> Result<&'static str, BotError> {
    let raw = source.map(str::trim).filter(|s| !s.is_empty()).unwrap_or("bot");
    SOURCES
        .iter()
        .copied()
        .find(|&s| s.eq_ignore_ascii_case(raw))
        .ok_or_else(|| {
            BotError::Invalid(format!(
                "invalid source '{raw}'; expected one of: {}",
                SOURCES.join(", ")
            ))
        })
}

fn validate_status(status: &str) -> Result<&'static str, BotError> {
    STATUSES
        .iter()
        .copied()
        .find(|&s| s.eq_ignore_ascii_case(status.trim()))
        .ok_or_else(|| {
            BotError::Invalid(format!(
                "invalid status '{status}'; expected one of: {}",
                STATUSES.join(", ")
            ))
        })
}

pub fn is_global_area(area: &str) -> bool {
    area == "platform" || area == "tool"
}

/// Whether an improvement qualifies to be included in a maintainer notification digest.
pub fn is_ready_for_notification(row: &BotImprovementRow) -> bool {
    row.status == "open"
        && (row.last_notified_at.is_none() || row.occurrence_count > row.notified_occurrence_count)
        && (row.severity == "urgent"
            || row.distinct_bots_count >= 2
            || row.distinct_tasks_count >= 3
            || row.occurrence_count >= 3)
}

fn utc_day_string(now_ms: i64) -> String {
    DateTime::from_timestamp_millis(now_ms)
        .unwrap_or_default()
        .format("%Y-%m-%d")
        .to_string()
}

// --- row mapping ------------------------------------------------------------------------

const IMPROVEMENT_COLUMNS: &str = "\
    id, seq, user_id, space_id, area, dedupe_key, key_label, observation, \
    status, severity, occurrence_count, distinct_bots_count, distinct_tasks_count, \
    linked_work_item_ref, maintainer_bot_id, resolution_note, last_notified_at, \
    notified_occurrence_count, first_seen_at, last_seen_at, updated_at";

fn improvement_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BotImprovementRow> {
    let seq: i64 = row.get(1)?;
    Ok(BotImprovementRow {
        id: row.get(0)?,
        seq,
        ref_code: ref_code(seq),
        user_id: row.get(2)?,
        space_id: row.get(3)?,
        area: row.get(4)?,
        dedupe_key: row.get(5)?,
        key_label: row.get(6)?,
        observation: row.get(7)?,
        status: row.get(8)?,
        severity: row.get(9)?,
        occurrence_count: row.get(10)?,
        distinct_bots_count: row.get(11)?,
        distinct_tasks_count: row.get(12)?,
        linked_work_item_ref: row.get(13)?,
        maintainer_bot_id: row.get(14)?,
        resolution_note: row.get(15)?,
        last_notified_at: row.get(16)?,
        notified_occurrence_count: row.get(17)?,
        first_seen_at: row.get(18)?,
        last_seen_at: row.get(19)?,
        updated_at: row.get(20)?,
    })
}

fn event_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BotImprovementEventRow> {
    Ok(BotImprovementEventRow {
        id: row.get(0)?,
        improvement_id: row.get(1)?,
        source: row.get(2)?,
        bot_id: row.get(3)?,
        bot_handle: row.get(4)?,
        space_id: row.get(5)?,
        terminal_id: row.get(6)?,
        work_item_ref: row.get(7)?,
        evidence_ref: row.get(8)?,
        note: row.get(9)?,
        created_at: row.get(10)?,
    })
}

fn find_by_id_or_ref(
    conn: &Connection,
    user_id: &str,
    id_or_ref: &str,
) -> Result<BotImprovementRow, BotError> {
    let parsed = parse_ref_or_id(id_or_ref)
        .ok_or_else(|| BotError::Invalid("improvement id or ref cannot be empty".into()))?;
    let found = match parsed {
        RefOrId::Seq(seq) => conn
            .query_row(
                &format!(
                    "SELECT {IMPROVEMENT_COLUMNS} FROM bot_improvements
                     WHERE user_id = ?1 AND seq = ?2"
                ),
                params![user_id, seq],
                improvement_row,
            )
            .optional()?,
        RefOrId::Id(id) => conn
            .query_row(
                &format!(
                    "SELECT {IMPROVEMENT_COLUMNS} FROM bot_improvements
                     WHERE user_id = ?1 AND id = ?2"
                ),
                params![user_id, id],
                improvement_row,
            )
            .optional()?,
    };
    found.ok_or_else(|| BotError::NotFound(format!("improvement '{id_or_ref}' not found")))
}

// --- maintainer configuration -----------------------------------------------------------

fn normalize_maintainer_value(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("none") {
        None
    } else {
        Some(trimmed.to_string())
    }
}

pub fn get_maintainer_config(
    conn: &Connection,
    user_id: &str,
) -> rusqlite::Result<MaintainerConfig> {
    let default_maintainer = get_user_setting(conn, user_id, DEFAULT_MAINTAINER_SETTING_KEY)?
        .and_then(|v| normalize_maintainer_value(&v));
    let mut space_maintainers = BTreeMap::new();
    let like_pattern = format!("{SPACE_MAINTAINER_PREFIX}%");
    let mut stmt = conn.prepare(
        "SELECT key, value FROM user_settings
         WHERE user_id = ?1 AND key LIKE ?2
         ORDER BY key ASC",
    )?;
    let rows = stmt.query_map(params![user_id, like_pattern], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (key, value) = row?;
        if let Some(space_id) = key.strip_prefix(SPACE_MAINTAINER_PREFIX) {
            if !space_id.is_empty() {
                if let Some(clean) = normalize_maintainer_value(&value) {
                    space_maintainers.insert(space_id.to_string(), clean);
                }
            }
        }
    }
    Ok(MaintainerConfig {
        default_maintainer,
        space_maintainers,
    })
}

pub fn set_maintainer_config(
    conn: &Connection,
    user_id: &str,
    patch: &MaintainerConfigPatch,
) -> Result<MaintainerConfig, BotError> {
    if let Some(default_opt) = &patch.default_maintainer {
        match default_opt.as_deref().and_then(normalize_maintainer_value) {
            Some(val) => set_user_setting(conn, user_id, DEFAULT_MAINTAINER_SETTING_KEY, &val)?,
            None => delete_user_setting(conn, user_id, DEFAULT_MAINTAINER_SETTING_KEY)?,
        }
    }
    if let Some(spaces) = &patch.space_maintainers {
        for (space_id, val_opt) in spaces {
            let sid = space_id.trim();
            if sid.is_empty() {
                continue;
            }
            let key = format!("{SPACE_MAINTAINER_PREFIX}{sid}");
            match val_opt.as_deref().and_then(normalize_maintainer_value) {
                Some(val) => set_user_setting(conn, user_id, &key, &val)?,
                None => delete_user_setting(conn, user_id, &key)?,
            }
        }
    }
    Ok(get_maintainer_config(conn, user_id)?)
}

fn resolve_bot_ref(
    conn: &Connection,
    user_id: &str,
    handle_or_id: &str,
) -> rusqlite::Result<Option<TerminalBotRow>> {
    let trimmed = handle_or_id.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if let Some(bot) = get_bot(conn, user_id, trimmed)?.filter(|b| b.archived_at.is_none()) {
        return Ok(Some(bot));
    }
    find_active_bot_by_handle(conn, user_id, trimmed)
}

/// Resolve the active maintainer Bot for a `(user_id, space_id, area)`:
/// - `platform` and `tool` ALWAYS route to the default maintainer (ignoring space overrides).
/// - Other areas check `improvements.space_maintainer.{space_id}` first, then fall back to default.
/// - Default maintainer reads `improvements.default_maintainer_bot` (by id or handle); if unset,
///   falls back to an active Bot with handle `webmux` for that user, else `None`.
pub fn resolve_maintainer_bot(
    conn: &Connection,
    user_id: &str,
    space_id: Option<&str>,
    area: &str,
) -> rusqlite::Result<Option<TerminalBotRow>> {
    if !is_global_area(area) {
        if let Some(sid) = space_id.map(str::trim).filter(|s| !s.is_empty()) {
            let key = format!("{SPACE_MAINTAINER_PREFIX}{sid}");
            if let Some(val) =
                get_user_setting(conn, user_id, &key)?.and_then(|v| normalize_maintainer_value(&v))
            {
                if let Some(bot) = resolve_bot_ref(conn, user_id, &val)? {
                    return Ok(Some(bot));
                }
            }
        }
    }
    if let Some(val) = get_user_setting(conn, user_id, DEFAULT_MAINTAINER_SETTING_KEY)?
        .and_then(|v| normalize_maintainer_value(&v))
    {
        return resolve_bot_ref(conn, user_id, &val);
    }
    find_active_bot_by_handle(conn, user_id, FALLBACK_MAINTAINER_HANDLE)
}

/// Whether `bot_id` is currently configured (or resolved by fallback) as a default or space
/// maintainer for `user_id`.
pub fn is_maintainer_bot(
    conn: &Connection,
    user_id: &str,
    bot_id: &str,
) -> rusqlite::Result<bool> {
    if let Some(default_bot) = resolve_maintainer_bot(conn, user_id, None, "platform")? {
        if default_bot.id == bot_id {
            return Ok(true);
        }
    }
    let cfg = get_maintainer_config(conn, user_id)?;
    for val in cfg.space_maintainers.values() {
        if let Some(bot) = resolve_bot_ref(conn, user_id, val)? {
            if bot.id == bot_id {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

// --- recording & dedupe -----------------------------------------------------------------

pub fn record_improvement(
    conn: &Connection,
    user_id: &str,
    input: &NewImprovement<'_>,
) -> Result<RecordImprovementResult, BotError> {
    record_improvement_at(conn, user_id, input, now_ms())
}

pub fn record_improvement_at(
    conn: &Connection,
    user_id: &str,
    input: &NewImprovement<'_>,
    now: i64,
) -> Result<RecordImprovementResult, BotError> {
    let observation = sanitize_and_clip(input.observation, MAX_TEXT_CHARS);
    if observation.is_empty() {
        return Err(BotError::Invalid("observation cannot be empty".into()));
    }
    let area = validate_area(input.area)?;
    let source = validate_source(input.source)?;
    let space_id = input.space_id.map(str::trim).filter(|s| !s.is_empty());
    let bot_id = input.bot_id.map(str::trim).filter(|s| !s.is_empty());
    let terminal_id = input.terminal_id.map(str::trim).filter(|s| !s.is_empty());
    let work_item_ref = clean_opt(input.work_item_ref, MAX_REF_CHARS);
    let evidence_ref = clean_opt(input.evidence_ref, MAX_REF_CHARS);

    let bot_handle: Option<String> = match input.bot_handle.map(str::trim).filter(|s| !s.is_empty()) {
        Some(h) => Some(h.to_string()),
        None => match bot_id {
            Some(bid) => get_bot(conn, user_id, bid)?
                .map(|b| b.handle)
                .filter(|h| !h.is_empty()),
            None => None,
        },
    };

    let new_id = uuid::Uuid::new_v4().to_string();
    let (dedupe_key, key_label) = if let Some(explicit) =
        input.explicit_dedupe_key.map(str::trim).filter(|s| !s.is_empty())
    {
        let label = input
            .key_label
            .or(input.key)
            .and_then(|k| clean_opt(Some(k), MAX_KEY_SLUG_CHARS));
        (clip_chars(explicit, 200), label)
    } else if let Some(slug) = input.key.and_then(slugify_key) {
        let dk = if is_global_area(area) {
            format!("global:{area}:{slug}")
        } else {
            format!("space:{}:{area}:{slug}", space_id.unwrap_or("none"))
        };
        let label = input
            .key_label
            .and_then(|k| clean_opt(Some(k), MAX_KEY_SLUG_CHARS))
            .unwrap_or(slug);
        (dk, Some(label))
    } else {
        (format!("free:{new_id}"), None)
    };

    let exec = |c: &Connection| -> Result<RecordImprovementResult, BotError> {
        let existing: Option<BotImprovementRow> = c
            .query_row(
                &format!(
                    "SELECT {IMPROVEMENT_COLUMNS} FROM bot_improvements
                     WHERE user_id = ?1 AND dedupe_key = ?2
                     ORDER BY last_seen_at DESC, rowid DESC LIMIT 1"
                ),
                params![user_id, dedupe_key],
                improvement_row,
            )
            .optional()?;

        if let Some(existing) = existing {
            let event_id = uuid::Uuid::new_v4().to_string();
            c.execute(
                "INSERT INTO bot_improvement_events
                    (id, improvement_id, source, bot_id, bot_handle, space_id, terminal_id,
                     work_item_ref, evidence_ref, note, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    event_id,
                    existing.id,
                    source,
                    bot_id,
                    bot_handle,
                    space_id,
                    terminal_id,
                    work_item_ref,
                    evidence_ref,
                    observation,
                    now,
                ],
            )?;

            let (occurrence_count, distinct_bots_count, distinct_tasks_count): (i64, i64, i64) = c
                .query_row(
                    "SELECT
                        COUNT(*),
                        COUNT(DISTINCT CASE WHEN bot_id IS NOT NULL AND bot_id != '' THEN bot_id END),
                        COUNT(DISTINCT CASE WHEN work_item_ref IS NOT NULL AND work_item_ref != '' THEN work_item_ref END)
                     FROM bot_improvement_events
                     WHERE improvement_id = ?1",
                    params![existing.id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )?;

            let (new_status, new_severity, reopened) = match existing.status.as_str() {
                "resolved" => ("open", "urgent", true),
                "dismissed" => {
                    if source == "user" || input.urgent {
                        let sev = if input.urgent {
                            "urgent"
                        } else {
                            existing.severity.as_str()
                        };
                        ("open", sev, true)
                    } else {
                        ("dismissed", existing.severity.as_str(), false)
                    }
                }
                _ => {
                    let sev = if input.urgent {
                        "urgent"
                    } else {
                        existing.severity.as_str()
                    };
                    (existing.status.as_str(), sev, false)
                }
            };

            let maintainer_bot_id = match existing.maintainer_bot_id {
                Some(ref m) if !m.is_empty() => Some(m.clone()),
                _ => resolve_maintainer_bot(
                    c,
                    user_id,
                    existing.space_id.as_deref().or(space_id),
                    &existing.area,
                )?
                .map(|b| b.id),
            };

            c.execute(
                "UPDATE bot_improvements
                 SET status = ?2,
                     severity = ?3,
                     occurrence_count = ?4,
                     distinct_bots_count = ?5,
                     distinct_tasks_count = ?6,
                     maintainer_bot_id = ?7,
                     last_seen_at = ?8,
                     updated_at = ?8
                 WHERE id = ?1",
                params![
                    existing.id,
                    new_status,
                    new_severity,
                    occurrence_count,
                    distinct_bots_count,
                    distinct_tasks_count,
                    maintainer_bot_id,
                    now,
                ],
            )?;

            let updated = c.query_row(
                &format!("SELECT {IMPROVEMENT_COLUMNS} FROM bot_improvements WHERE id = ?1"),
                params![existing.id],
                improvement_row,
            )?;
            return Ok(RecordImprovementResult {
                improvement: updated,
                created: false,
                reopened,
            });
        }

        // Fresh improvement row.
        let seq: i64 = c.query_row(
            "SELECT COALESCE(MAX(seq), 0) + 1 FROM bot_improvements WHERE user_id = ?1",
            params![user_id],
            |r| r.get(0),
        )?;
        let severity = if input.urgent { "urgent" } else { "normal" };
        let distinct_bots_count: i64 = if bot_id.is_some() { 1 } else { 0 };
        let distinct_tasks_count: i64 = if work_item_ref.is_some() { 1 } else { 0 };
        let maintainer_bot_id =
            resolve_maintainer_bot(c, user_id, space_id, area)?.map(|b| b.id);

        c.execute(
            "INSERT INTO bot_improvements (
                id, seq, user_id, space_id, area, dedupe_key, key_label, observation,
                status, severity, occurrence_count, distinct_bots_count, distinct_tasks_count,
                linked_work_item_ref, maintainer_bot_id, resolution_note, last_notified_at,
                notified_occurrence_count, first_seen_at, last_seen_at, updated_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
                'open', ?9, 1, ?10, ?11,
                NULL, ?12, NULL, NULL,
                0, ?13, ?13, ?13
            )",
            params![
                new_id,
                seq,
                user_id,
                space_id,
                area,
                dedupe_key,
                key_label,
                observation,
                severity,
                distinct_bots_count,
                distinct_tasks_count,
                maintainer_bot_id,
                now,
            ],
        )?;

        let event_id = uuid::Uuid::new_v4().to_string();
        c.execute(
            "INSERT INTO bot_improvement_events
                (id, improvement_id, source, bot_id, bot_handle, space_id, terminal_id,
                 work_item_ref, evidence_ref, note, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                event_id,
                new_id,
                source,
                bot_id,
                bot_handle,
                space_id,
                terminal_id,
                work_item_ref,
                evidence_ref,
                observation,
                now,
            ],
        )?;

        let created_row = c.query_row(
            &format!("SELECT {IMPROVEMENT_COLUMNS} FROM bot_improvements WHERE id = ?1"),
            params![new_id],
            improvement_row,
        )?;
        Ok(RecordImprovementResult {
            improvement: created_row,
            created: true,
            reopened: false,
        })
    };

    if conn.is_autocommit() {
        let tx = conn.unchecked_transaction()?;
        let res = exec(&tx)?;
        tx.commit()?;
        Ok(res)
    } else {
        exec(conn)
    }
}

// --- queries & status transitions -------------------------------------------------------

pub fn list_improvements(
    conn: &Connection,
    user_id: &str,
    filter: &ImprovementFilter<'_>,
) -> Result<ImprovementListResponse, BotError> {
    let status_filter = match filter.status.map(str::trim).filter(|s| !s.is_empty()) {
        None => None,
        Some(s) if s.eq_ignore_ascii_case("all") => None,
        Some(s) => Some(validate_status(s)?),
    };
    let area_filter = match filter.area.map(str::trim).filter(|s| !s.is_empty()) {
        None => None,
        Some(a) if a.eq_ignore_ascii_case("all") => None,
        Some(a) => Some(validate_area(Some(a))?),
    };
    let space_filter = filter.space_id.map(str::trim).filter(|s| !s.is_empty());
    let bot_filter = filter.bot_id.map(str::trim).filter(|s| !s.is_empty());
    let q_filter = filter
        .q
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());
    let limit = filter
        .limit
        .unwrap_or(DEFAULT_LIST_LIMIT)
        .clamp(1, MAX_LIST_LIMIT);

    // Fetch candidate rows scoped to user (+ optional space/bot) so counts stay accurate.
    let mut stmt = conn.prepare(&format!(
        "SELECT {IMPROVEMENT_COLUMNS} FROM bot_improvements bi
         WHERE bi.user_id = ?1
           AND (?2 IS NULL OR bi.space_id = ?2)
           AND (?3 IS NULL OR bi.maintainer_bot_id = ?3 OR EXISTS (
                SELECT 1 FROM bot_improvement_events e
                WHERE e.improvement_id = bi.id AND e.bot_id = ?3
           ))
         ORDER BY
           CASE WHEN bi.severity = 'urgent' THEN 0 ELSE 1 END,
           bi.last_seen_at DESC,
           bi.seq DESC"
    ))?;
    let all_rows = stmt
        .query_map(params![user_id, space_filter, bot_filter], improvement_row)?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut counts = ImprovementCounts::default();
    for row in &all_rows {
        match row.status.as_str() {
            "open" => counts.open += 1,
            "linked" => counts.linked += 1,
            "verifying" => counts.verifying += 1,
            "resolved" => counts.resolved += 1,
            "dismissed" => counts.dismissed += 1,
            _ => {}
        }
        if is_ready_for_notification(row) {
            counts.ready += 1;
        }
    }

    let improvements: Vec<BotImprovementRow> = all_rows
        .into_iter()
        .filter(|row| status_filter.is_none_or(|s| row.status == s))
        .filter(|row| area_filter.is_none_or(|a| row.area == a))
        .filter(|row| !filter.ready_only || is_ready_for_notification(row))
        .filter(|row| {
            q_filter.as_ref().is_none_or(|q| {
                row.observation.to_lowercase().contains(q)
                    || row.ref_code.to_lowercase().contains(q)
                    || row
                        .key_label
                        .as_deref()
                        .is_some_and(|k| k.to_lowercase().contains(q))
                    || row.dedupe_key.to_lowercase().contains(q)
                    || row
                        .linked_work_item_ref
                        .as_deref()
                        .is_some_and(|w| w.to_lowercase().contains(q))
            })
        })
        .take(limit)
        .collect();

    Ok(ImprovementListResponse {
        improvements,
        counts,
    })
}

pub fn get_improvement_detail(
    conn: &Connection,
    user_id: &str,
    id_or_ref: &str,
) -> Result<ImprovementDetail, BotError> {
    let improvement = find_by_id_or_ref(conn, user_id, id_or_ref)?;
    let mut stmt = conn.prepare(
        "SELECT id, improvement_id, source, bot_id, bot_handle, space_id, terminal_id,
                work_item_ref, evidence_ref, note, created_at
         FROM bot_improvement_events
         WHERE improvement_id = ?1
         ORDER BY created_at DESC, rowid DESC",
    )?;
    let events = stmt
        .query_map(params![improvement.id], event_row)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(ImprovementDetail {
        improvement,
        events,
    })
}

pub fn link_work_item(
    conn: &Connection,
    user_id: &str,
    id_or_ref: &str,
    work_item_ref: &str,
) -> Result<BotImprovementRow, BotError> {
    let clean_ref = sanitize_and_clip(work_item_ref, MAX_REF_CHARS);
    if clean_ref.is_empty() {
        return Err(BotError::Invalid("work_item_ref cannot be empty".into()));
    }
    let existing = find_by_id_or_ref(conn, user_id, id_or_ref)?;
    let now = now_ms();
    conn.execute(
        "UPDATE bot_improvements
         SET status = 'linked', linked_work_item_ref = ?2, updated_at = ?3
         WHERE id = ?1",
        params![existing.id, clean_ref, now],
    )?;
    find_by_id_or_ref(conn, user_id, &existing.id)
}

pub fn mark_verifying(
    conn: &Connection,
    user_id: &str,
    id_or_ref: &str,
    note: Option<&str>,
) -> Result<BotImprovementRow, BotError> {
    transition_status(conn, user_id, id_or_ref, "verifying", note)
}

pub fn resolve_improvement(
    conn: &Connection,
    user_id: &str,
    id_or_ref: &str,
    note: Option<&str>,
) -> Result<BotImprovementRow, BotError> {
    transition_status(conn, user_id, id_or_ref, "resolved", note)
}

pub fn dismiss_improvement(
    conn: &Connection,
    user_id: &str,
    id_or_ref: &str,
    reason: Option<&str>,
) -> Result<BotImprovementRow, BotError> {
    transition_status(conn, user_id, id_or_ref, "dismissed", reason)
}

fn transition_status(
    conn: &Connection,
    user_id: &str,
    id_or_ref: &str,
    new_status: &str,
    note: Option<&str>,
) -> Result<BotImprovementRow, BotError> {
    let existing = find_by_id_or_ref(conn, user_id, id_or_ref)?;
    let clean_note = clean_opt(note, MAX_TEXT_CHARS);
    let now = now_ms();
    if let Some(n) = clean_note {
        conn.execute(
            "UPDATE bot_improvements
             SET status = ?2, resolution_note = ?3, updated_at = ?4
             WHERE id = ?1",
            params![existing.id, new_status, n, now],
        )?;
    } else {
        conn.execute(
            "UPDATE bot_improvements
             SET status = ?2, updated_at = ?3
             WHERE id = ?1",
            params![existing.id, new_status, now],
        )?;
    }
    find_by_id_or_ref(conn, user_id, &existing.id)
}

// --- zero-LLM digest builder ------------------------------------------------------------

pub fn format_digest_message(items: &[BotImprovementRow]) -> String {
    let mut lines = Vec::with_capacity(items.len().min(MAX_DIGEST_ITEMS_IN_TEXT) + 2);
    lines.push(format!(
        "[Offdesk] 能力改进摘要（{} 项待查看）：",
        items.len()
    ));
    for item in items.iter().take(MAX_DIGEST_ITEMS_IN_TEXT) {
        let snippet = clip_single_line(&item.observation, 80);
        let urgent_tag = if item.severity == "urgent" {
            "[紧急]"
        } else {
            ""
        };
        let bots_suffix = if item.distinct_bots_count > 0 {
            format!(" / {} 个 Bot", item.distinct_bots_count)
        } else {
            String::new()
        };
        lines.push(format!(
            "- {} [{}]{} {}（{} 次{}）",
            item.ref_code, item.area, urgent_tag, snippet, item.occurrence_count, bots_suffix
        ));
    }
    if items.len() > MAX_DIGEST_ITEMS_IN_TEXT {
        lines.push(format!(
            "- 另有 {} 项未展开",
            items.len() - MAX_DIGEST_ITEMS_IN_TEXT
        ));
    }
    lines.push("运行 offdesk improve list 查看详情。".to_string());
    lines.join("\n")
}

/// Collect due digests across all users at `now_ms`. Zero LLM, fast no-op when no items qualify.
pub fn collect_due_digests(conn: &Connection, now_ms: i64) -> rusqlite::Result<Vec<DueDigest>> {
    collect_due_digests_inner(conn, None, now_ms, false)
}

/// Collect digests for a single user (used by manual `/digest/trigger`).
/// When `force` is true, bypasses the urgent 10-minute cooldown and daily cap.
pub fn collect_due_digests_for_user(
    conn: &Connection,
    user_id: &str,
    now_ms: i64,
    force: bool,
) -> rusqlite::Result<Vec<DueDigest>> {
    collect_due_digests_inner(conn, Some(user_id), now_ms, force)
}

fn collect_due_digests_inner(
    conn: &Connection,
    only_user_id: Option<&str>,
    now_ms: i64,
    force: bool,
) -> rusqlite::Result<Vec<DueDigest>> {
    let candidates: Vec<BotImprovementRow> = {
        let mut stmt = conn.prepare(&format!(
            "SELECT {IMPROVEMENT_COLUMNS} FROM bot_improvements
             WHERE status = 'open'
               AND (last_notified_at IS NULL OR occurrence_count > notified_occurrence_count)
               AND (severity = 'urgent'
                    OR distinct_bots_count >= 2
                    OR distinct_tasks_count >= 3
                    OR occurrence_count >= 3)
               AND (?1 IS NULL OR user_id = ?1)
             ORDER BY
               CASE WHEN severity = 'urgent' THEN 0 ELSE 1 END,
               occurrence_count DESC,
               last_seen_at DESC"
        ))?;
        let rows = stmt.query_map(params![only_user_id], improvement_row)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    if candidates.is_empty() {
        return Ok(Vec::new());
    }

    let mut grouped: BTreeMap<(String, String), Vec<BotImprovementRow>> = BTreeMap::new();
    for item in candidates {
        let Some(maintainer) =
            resolve_maintainer_bot(conn, &item.user_id, item.space_id.as_deref(), &item.area)?
        else {
            continue;
        };
        grouped
            .entry((item.user_id.clone(), maintainer.id))
            .or_default()
            .push(item);
    }

    let today = utc_day_string(now_ms);
    let mut digests = Vec::new();
    for ((user_id, maintainer_bot_id), items) in grouped {
        let has_urgent = items.iter().any(|r| r.severity == "urgent");
        let last_urgent_key = format!("{LAST_URGENT_AT_PREFIX}{maintainer_bot_id}");
        let last_urgent_at = get_user_setting(conn, &user_id, &last_urgent_key)?
            .and_then(|v| v.trim().parse::<i64>().ok());
        let urgent_due = has_urgent
            && (force || last_urgent_at.is_none_or(|ts| now_ms - ts >= URGENT_COOLDOWN_MS));

        let last_day_key = format!("{LAST_DIGEST_DAY_PREFIX}{maintainer_bot_id}");
        let last_day = get_user_setting(conn, &user_id, &last_day_key)?;
        let daily_due = force || last_day.as_deref() != Some(today.as_str());

        if !urgent_due && !daily_due {
            continue;
        }

        let selected: Vec<BotImprovementRow> = if daily_due {
            items
        } else {
            items
                .into_iter()
                .filter(|r| r.severity == "urgent")
                .collect()
        };
        if selected.is_empty() {
            continue;
        }

        let urgent = selected.iter().any(|r| r.severity == "urgent");
        let improvement_ids = selected.iter().map(|r| r.id.clone()).collect();
        let ref_codes = selected.iter().map(|r| r.ref_code.clone()).collect();
        let message = format_digest_message(&selected);
        digests.push(DueDigest {
            user_id,
            maintainer_bot_id,
            urgent,
            daily: daily_due,
            improvement_ids,
            ref_codes,
            message,
        });
    }

    Ok(digests)
}

/// Mark improvement IDs as notified at `now_ms`.
pub fn mark_notified(conn: &Connection, ids: &[String], now_ms: i64) -> rusqlite::Result<()> {
    for id in ids {
        conn.execute(
            "UPDATE bot_improvements
             SET last_notified_at = ?2,
                 notified_occurrence_count = occurrence_count,
                 updated_at = ?2
             WHERE id = ?1",
            params![id, now_ms],
        )?;
    }
    Ok(())
}

/// Mark a delivered `DueDigest` as notified and update the maintainer's daily/urgent watermarks.
pub fn mark_digest_sent(
    conn: &Connection,
    digest: &DueDigest,
    now_ms: i64,
) -> rusqlite::Result<()> {
    mark_notified(conn, &digest.improvement_ids, now_ms)?;
    if digest.daily {
        let day_key = format!("{LAST_DIGEST_DAY_PREFIX}{}", digest.maintainer_bot_id);
        set_user_setting(conn, &digest.user_id, &day_key, &utc_day_string(now_ms))?;
    }
    if digest.urgent {
        let urgent_key = format!("{LAST_URGENT_AT_PREFIX}{}", digest.maintainer_bot_id);
        set_user_setting(conn, &digest.user_id, &urgent_key, &now_ms.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bot_work_items::{self, NewItem};
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, Actor, AdoptRequest};

    fn make_bot(
        conn: &Connection,
        term: &str,
        name: &str,
        handle: &str,
        space_id: Option<&str>,
    ) -> TerminalBotRow {
        if let Some(sid) = space_id {
            if crate::db::spaces::get_space(conn, "u1", sid).unwrap().is_none() {
                crate::db::spaces::create_space(conn, sid, "u1", sid, None, None, None, 0).unwrap();
            }
        }
        add_terminal(conn, term, "m1");
        adopt_terminal(
            conn,
            "u1",
            &AdoptRequest {
                terminal_id: term,
                name,
                role: None,
                handle: Some(handle),
                space_id,
                is_manager: false,
            },
        )
        .unwrap()
    }

    #[test]
    fn dedupe_global_vs_space_vs_free_and_sanitization() {
        let conn = test_conn();
        let b1 = make_bot(&conn, "t1", "Bot One", "bot1", Some("space-a"));
        let b2 = make_bot(&conn, "t2", "Bot Two", "bot2", Some("space-b"));

        // Platform / tool keys dedupe globally across spaces for the same user.
        let r1 = record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "\u{1b}[31mTool failed with sk-abcdefghijklmnop1234\u{1b}[0m",
                area: Some("tool"),
                key: Some("Quote Compare!"),
                bot_id: Some(&b1.id),
                space_id: Some("space-a"),
                work_item_ref: Some("ODK-1"),
                ..Default::default()
            },
            1_000,
        )
        .unwrap();
        assert!(r1.created);
        assert!(!r1.reopened);
        assert_eq!(r1.improvement.ref_code, "I-1");
        assert_eq!(r1.improvement.dedupe_key, "global:tool:quote-compare");
        assert_eq!(r1.improvement.observation, "Tool failed with [redacted]");
        assert_eq!(r1.improvement.occurrence_count, 1);
        assert_eq!(r1.improvement.distinct_bots_count, 1);
        assert_eq!(r1.improvement.distinct_tasks_count, 1);

        let r2 = record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "Same tool failed in another space",
                area: Some("tool"),
                key: Some("quote-compare"),
                bot_id: Some(&b2.id),
                space_id: Some("space-b"),
                work_item_ref: Some("ODK-2"),
                ..Default::default()
            },
            2_000,
        )
        .unwrap();
        assert!(!r2.created);
        assert_eq!(r2.improvement.id, r1.improvement.id);
        assert_eq!(r2.improvement.occurrence_count, 2);
        assert_eq!(r2.improvement.distinct_bots_count, 2);
        assert_eq!(r2.improvement.distinct_tasks_count, 2);

        // Non-platform/tool keys (e.g. rule) are scoped per space.
        let s1 = record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "Rule conflict in space A",
                area: Some("rule"),
                key: Some("pricing-format"),
                bot_id: Some(&b1.id),
                space_id: Some("space-a"),
                ..Default::default()
            },
            3_000,
        )
        .unwrap();
        let s2 = record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "Rule conflict in space B",
                area: Some("rule"),
                key: Some("pricing-format"),
                bot_id: Some(&b2.id),
                space_id: Some("space-b"),
                ..Default::default()
            },
            4_000,
        )
        .unwrap();
        assert_ne!(s1.improvement.id, s2.improvement.id);
        assert_eq!(s1.improvement.dedupe_key, "space:space-a:rule:pricing-format");
        assert_eq!(s2.improvement.dedupe_key, "space:space-b:rule:pricing-format");

        // Free-form (no key) never accidentally merges.
        let f1 = record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "Random friction",
                area: Some("unknown"),
                bot_id: Some(&b1.id),
                ..Default::default()
            },
            5_000,
        )
        .unwrap();
        let f2 = record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "Random friction",
                area: Some("unknown"),
                bot_id: Some(&b1.id),
                ..Default::default()
            },
            6_000,
        )
        .unwrap();
        assert_ne!(f1.improvement.id, f2.improvement.id);
        assert!(f1.improvement.dedupe_key.starts_with("free:"));
        assert!(f2.improvement.dedupe_key.starts_with("free:"));
    }

    #[test]
    fn regression_reopen_and_dismissed_noise_suppression() {
        let conn = test_conn();
        let b1 = make_bot(&conn, "t1", "Worker", "worker", None);

        let r1 = record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "PDF parser drops tables",
                area: Some("tool"),
                key: Some("pdf.tables"),
                bot_id: Some(&b1.id),
                ..Default::default()
            },
            1_000,
        )
        .unwrap();

        let linked = link_work_item(&conn, "u1", "I-1", "ODK-42").unwrap();
        assert_eq!(linked.status, "linked");
        assert_eq!(linked.linked_work_item_ref.as_deref(), Some("ODK-42"));

        let verifying = mark_verifying(&conn, "u1", "i-1", Some("shipped patch")).unwrap();
        assert_eq!(verifying.status, "verifying");

        let resolved = resolve_improvement(&conn, "u1", "1", Some("verified in prod")).unwrap();
        assert_eq!(resolved.status, "resolved");

        // Regression on resolved item reopens as urgent!
        let regressed = record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "PDF parser dropped tables again",
                area: Some("tool"),
                key: Some("pdf.tables"),
                bot_id: Some(&b1.id),
                ..Default::default()
            },
            2_000,
        )
        .unwrap();
        assert!(!regressed.created);
        assert!(regressed.reopened);
        assert_eq!(regressed.improvement.id, r1.improvement.id);
        assert_eq!(regressed.improvement.status, "open");
        assert_eq!(regressed.improvement.severity, "urgent");
        assert_eq!(regressed.improvement.occurrence_count, 2);

        // Dismissed item stays dismissed on non-urgent bot noise...
        dismiss_improvement(&conn, "u1", "I-1", Some("wontfix")).unwrap();
        let noise = record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "Same minor bot noise",
                area: Some("tool"),
                key: Some("pdf.tables"),
                bot_id: Some(&b1.id),
                urgent: false,
                source: Some("bot"),
                ..Default::default()
            },
            3_000,
        )
        .unwrap();
        assert!(!noise.reopened);
        assert_eq!(noise.improvement.status, "dismissed");
        assert!(!is_ready_for_notification(&noise.improvement));

        // ...but reopens when user explicitly reports it!
        let user_reopen = record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "Actually we DO need this fixed",
                area: Some("tool"),
                key: Some("pdf.tables"),
                source: Some("user"),
                urgent: true,
                ..Default::default()
            },
            4_000,
        )
        .unwrap();
        assert!(user_reopen.reopened);
        assert_eq!(user_reopen.improvement.status, "open");
        assert_eq!(user_reopen.improvement.severity, "urgent");
    }

    #[test]
    fn threshold_gating_3_tasks_or_2_bots_or_urgent() {
        let conn = test_conn();
        let b1 = make_bot(&conn, "t1", "B1", "b1", None);
        let b2 = make_bot(&conn, "t2", "B2", "b2", None);

        // 1) Urgent is ready immediately at occurrence 1.
        let urgent = record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "User flagged issue",
                area: Some("rule"),
                key: Some("urgent.case"),
                source: Some("user"),
                urgent: true,
                ..Default::default()
            },
            1_000,
        )
        .unwrap();
        assert!(is_ready_for_notification(&urgent.improvement));

        // 2) Two distinct bots => ready at 2 occurrences.
        let m1 = record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "Bot 1 saw friction",
                area: Some("tool"),
                key: Some("two.bots"),
                bot_id: Some(&b1.id),
                ..Default::default()
            },
            1_000,
        )
        .unwrap();
        assert!(!is_ready_for_notification(&m1.improvement));
        let m2 = record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "Bot 2 saw same friction",
                area: Some("tool"),
                key: Some("two.bots"),
                bot_id: Some(&b2.id),
                ..Default::default()
            },
            2_000,
        )
        .unwrap();
        assert!(is_ready_for_notification(&m2.improvement));

        // 3) Same bot across 3 tasks => ready at 3rd task.
        for (i, task) in ["ODK-1", "ODK-2", "ODK-3"].iter().enumerate() {
            let r = record_improvement_at(
                &conn,
                "u1",
                &NewImprovement {
                    observation: "Repeated across tasks",
                    area: Some("skill"),
                    key: Some("three.tasks"),
                    bot_id: Some(&b1.id),
                    work_item_ref: Some(task),
                    ..Default::default()
                },
                (i as i64 + 1) * 1_000,
            )
            .unwrap();
            assert_eq!(is_ready_for_notification(&r.improvement), i == 2);
        }
    }

    #[test]
    fn maintainer_resolution_fallback_webmux_and_space_override_rules() {
        let conn = test_conn();
        let webmux = make_bot(&conn, "t-webmux", "Webmux", "webmux", None);
        let ops_bot = make_bot(&conn, "t-ops", "Ops", "ops", Some("space-1"));
        let custom_default = make_bot(&conn, "t-def", "Maintainer", "chief", None);

        // Unset default falls back to active @webmux.
        let resolved = resolve_maintainer_bot(&conn, "u1", Some("space-1"), "platform")
            .unwrap()
            .expect("falls back to webmux");
        assert_eq!(resolved.id, webmux.id);

        // Configure space override for space-1 -> @ops.
        let mut space_map = BTreeMap::new();
        space_map.insert("space-1".to_string(), Some("@ops".to_string()));
        set_maintainer_config(
            &conn,
            "u1",
            &MaintainerConfigPatch {
                default_maintainer: None,
                space_maintainers: Some(space_map),
            },
        )
        .unwrap();

        // Non-platform/tool areas in space-1 route to @ops.
        for area in ["skill", "rule", "knowledge", "unknown"] {
            let r = resolve_maintainer_bot(&conn, "u1", Some("space-1"), area)
                .unwrap()
                .unwrap();
            assert_eq!(r.id, ops_bot.id, "area={area}");
        }
        // Platform & tool ALWAYS route to default maintainer (@webmux), ignoring space override!
        for area in ["platform", "tool"] {
            let r = resolve_maintainer_bot(&conn, "u1", Some("space-1"), area)
                .unwrap()
                .unwrap();
            assert_eq!(r.id, webmux.id, "area={area}");
        }

        // Setting explicit default maintainer overrides fallback @webmux.
        set_maintainer_config(
            &conn,
            "u1",
            &MaintainerConfigPatch {
                default_maintainer: Some(Some(custom_default.id.clone())),
                space_maintainers: None,
            },
        )
        .unwrap();
        let r = resolve_maintainer_bot(&conn, "u1", Some("space-1"), "tool")
            .unwrap()
            .unwrap();
        assert_eq!(r.id, custom_default.id);
    }

    #[test]
    fn digest_daily_cap_and_urgent_cooldown() {
        let conn = test_conn();
        let webmux = make_bot(&conn, "t-w", "Webmux", "webmux", None);
        let b1 = make_bot(&conn, "t1", "B1", "b1", None);
        let b2 = make_bot(&conn, "t2", "B2", "b2", None);

        // Day 1: 2026-12-26 08:00:00 UTC
        let day1_t1 = 1_798_272_000_000_i64;
        for (bot, ts) in [(&b1, day1_t1), (&b2, day1_t1 + 1_000)] {
            record_improvement_at(
                &conn,
                "u1",
                &NewImprovement {
                    observation: "CLI missing --format flag",
                    area: Some("tool"),
                    key: Some("cli.format"),
                    bot_id: Some(&bot.id),
                    ..Default::default()
                },
                ts,
            )
            .unwrap();
        }

        let digests = collect_due_digests(&conn, day1_t1 + 5_000).unwrap();
        assert_eq!(digests.len(), 1);
        assert_eq!(digests[0].maintainer_bot_id, webmux.id);
        assert!(digests[0].daily);
        assert!(!digests[0].urgent);
        assert!(digests[0]
            .message
            .contains("[Offdesk] 能力改进摘要（1 项待查看）："));
        assert!(digests[0].message.contains("I-1 [tool]"));
        assert!(digests[0].message.contains("2 次 / 2 个 Bot"));
        assert!(digests[0]
            .message
            .contains("运行 offdesk improve list 查看详情。"));

        mark_digest_sent(&conn, &digests[0], day1_t1 + 5_000).unwrap();

        // Another normal ready item on the SAME UTC day must NOT fire a 2nd daily digest!
        for (bot, ts) in [(&b1, day1_t1 + 60_000), (&b2, day1_t1 + 61_000)] {
            record_improvement_at(
                &conn,
                "u1",
                &NewImprovement {
                    observation: "Second normal item same day",
                    area: Some("tool"),
                    key: Some("cli.second"),
                    bot_id: Some(&bot.id),
                    ..Default::default()
                },
                ts,
            )
            .unwrap();
        }
        let same_day = collect_due_digests(&conn, day1_t1 + 120_000).unwrap();
        assert!(same_day.is_empty(), "normal digest capped at 1 per UTC day");

        // An urgent item DOES bypass the daily cap, carrying only urgent items...
        record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "Urgent user complaint",
                area: Some("tool"),
                key: Some("urgent.complaint"),
                source: Some("user"),
                urgent: true,
                ..Default::default()
            },
            day1_t1 + 180_000,
        )
        .unwrap();
        let urgent_batch = collect_due_digests(&conn, day1_t1 + 181_000).unwrap();
        assert_eq!(urgent_batch.len(), 1);
        assert!(urgent_batch[0].urgent);
        assert!(!urgent_batch[0].daily);
        assert_eq!(urgent_batch[0].ref_codes, vec!["I-3"]);
        mark_digest_sent(&conn, &urgent_batch[0], day1_t1 + 181_000).unwrap();

        // ...but a second urgent item within 10 minutes waits for the cooldown!
        record_improvement_at(
            &conn,
            "u1",
            &NewImprovement {
                observation: "Another urgent complaint 2 min later",
                area: Some("tool"),
                key: Some("urgent.two"),
                source: Some("user"),
                urgent: true,
                ..Default::default()
            },
            day1_t1 + 300_000,
        )
        .unwrap();
        assert!(collect_due_digests(&conn, day1_t1 + 301_000)
            .unwrap()
            .is_empty());

        // After 10 minutes, urgent fires.
        let after_cooldown =
            collect_due_digests(&conn, day1_t1 + 181_000 + URGENT_COOLDOWN_MS + 1).unwrap();
        assert_eq!(after_cooldown.len(), 1);
        assert_eq!(after_cooldown[0].ref_codes, vec!["I-4"]);
        mark_digest_sent(
            &conn,
            &after_cooldown[0],
            day1_t1 + 181_000 + URGENT_COOLDOWN_MS + 1,
        )
        .unwrap();

        // Next UTC day: the pending normal item I-2 is picked up!
        let day2 = day1_t1 + 24 * 3_600_000;
        let next_day = collect_due_digests(&conn, day2).unwrap();
        assert_eq!(next_day.len(), 1);
        assert!(next_day[0].daily);
        assert_eq!(next_day[0].ref_codes, vec!["I-2"]);
    }

    #[test]
    fn reject_item_hook_records_improvement_and_accumulates() {
        let conn = test_conn();
        let worker = make_bot(&conn, "t-work", "Worker", "worker", None);
        let item = bot_work_items::create_item(
            &conn,
            "u1",
            &Actor::Owner,
            Some(&worker.id),
            &NewItem {
                title: "Build report",
                body: "Summarize Q4",
                done_means: "Includes chart",
                status: None,
            },
        )
        .unwrap();
        bot_work_items::review_item(
            &conn,
            "u1",
            &Actor::Bot(worker.id.clone()),
            &item.id,
            &bot_work_items::ReviewInput {
                note: Some("done"),
                ..Default::default()
            },
        )
        .unwrap();
        bot_work_items::reject_item(
            &conn,
            "u1",
            &Actor::Owner,
            &item.id,
            "Missing chart numbers",
        )
        .unwrap();

        let listed = list_improvements(&conn, "u1", &ImprovementFilter::default()).unwrap();
        assert_eq!(listed.improvements.len(), 1);
        let imp = &listed.improvements[0];
        assert_eq!(imp.area, "unknown");
        assert_eq!(imp.dedupe_key, format!("auto:reject:{}", worker.id));
        assert_eq!(imp.occurrence_count, 1);
        assert_eq!(imp.distinct_bots_count, 1);
        assert_eq!(imp.distinct_tasks_count, 1);

        let detail = get_improvement_detail(&conn, "u1", &imp.ref_code).unwrap();
        assert_eq!(detail.events.len(), 1);
        assert_eq!(detail.events[0].source, "hub_reject");
        assert_eq!(detail.events[0].bot_id.as_deref(), Some(worker.id.as_str()));
        assert_eq!(detail.events[0].bot_handle.as_deref(), Some("worker"));
        assert_eq!(
            detail.events[0].work_item_ref.as_deref(),
            Some(item.task_ref.as_str())
        );
        assert_eq!(
            detail.events[0].evidence_ref.as_deref(),
            Some(format!("work-item:{}", item.task_ref).as_str())
        );
    }

    #[test]
    fn delivery_fail_and_routine_fail_hooks_record_improvements() {
        let conn = test_conn();
        let worker = make_bot(&conn, "t-hook", "Worker", "worker", None);

        // 1) Message delivery failure hook (fail_message)
        let msg_id = crate::db::bot_messages::queue_line_notice_id(
            &conn,
            "u1",
            &worker.id,
            "[Offdesk] ping",
        )
        .unwrap()
        .unwrap();
        assert!(crate::db::bot_messages::claim_message(&conn, &msg_id));
        crate::db::bot_messages::fail_message(&conn, &msg_id).unwrap();

        let listed = list_improvements(&conn, "u1", &ImprovementFilter::default()).unwrap();
        assert_eq!(listed.improvements.len(), 1);
        assert_eq!(
            listed.improvements[0].dedupe_key,
            "global:platform:bot_message_delivery_failed"
        );
        assert_eq!(listed.improvements[0].area, "platform");

        // 2) Routine failure hook (complete_run with ok=false)
        let routine = crate::db::bot_routines::create_routine(
            &conn,
            "u1",
            &Actor::Owner,
            &worker.id,
            &crate::db::bot_routines::RoutineInput {
                name: "Nightly check".into(),
                kind: "patrol".into(),
                schedule_kind: "daily".into(),
                at: Some("09:00".into()),
                every_hours: None,
                every_minutes: None,
                weekdays: None,
                utc_offset_minutes: 0,
                grace_minutes: None,
                prompt: "Check logs".into(),
            },
        )
        .unwrap();
        let run_id = "run-fail-1";
        conn.execute(
            "INSERT INTO bot_routine_runs (id, routine_id, slot, status, started_at)
             VALUES (?1, ?2, 100, 'running', 1000)",
            params![run_id, routine.id],
        )
        .unwrap();
        crate::db::bot_routines::complete_run(&conn, run_id, None, false, "node offline", 2000)
            .unwrap();

        let listed2 = list_improvements(&conn, "u1", &ImprovementFilter::default()).unwrap();
        assert_eq!(listed2.improvements.len(), 2);
        let routine_imp = listed2
            .improvements
            .iter()
            .find(|i| i.dedupe_key == format!("auto:routine_fail:{}", routine.id))
            .expect("routine fail improvement recorded");
        assert_eq!(routine_imp.area, "platform");
        let detail = get_improvement_detail(&conn, "u1", &routine_imp.id).unwrap();
        assert_eq!(detail.events[0].source, "hub_routine_fail");
    }
}
