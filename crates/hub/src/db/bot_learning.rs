//! Bot Autonomous Self-Learning Knowledge Base: structured lessons (`bot_lessons`)
//! and append-only audit/feedback events (`bot_lesson_events`), plus deterministic
//! scoring, dossier selection, and work-item outcome feedback matching.
//!
//! Design invariants:
//! - Provenance & Review Guard (Ch 04, 25): owner-authored lessons land as `status = 'active'`,
//!   while external web-scraped / `study` lessons created by a Bot MUST land as `status = 'pending'`
//!   review proposals until explicitly approved by the owner (`approve_lesson`).
//! - Score (`compute_lesson_score`) is a pure function of `(confidence, helpful_count,
//!   unhelpful_count)` clamped to `[0.0, 1.0]`. It NEVER depends on read/search count.
//! - `approve_lesson` and `restore_lesson` are Owner-only.
//! - All user/bot text passes through `bot_text::{clean_text, check_len}`; over-long
//!   input is refused, never truncated. `source_url` only accepts `http://`, `https://`,
//!   or `odk://`.

use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use super::bot_dossier::{bump_bot_by_itself, bump_bot_silent, estimate_tokens};
use super::bot_memory_search::{is_cjk, nfkc_lowercase};
use super::bot_text::{check_len, clean_text};
use super::now_ms;
use super::terminal_bots::{get_bot, Actor, BotError, TerminalBotRow};

pub const MAX_LESSON_TOPIC: usize = 80;
pub const MAX_LESSON_TITLE: usize = 160;
pub const MAX_LESSON_SUMMARY: usize = 2_000;
pub const MAX_SOURCE_URL: usize = 500;
pub const MAX_SOURCE_TITLE: usize = 200;
pub const MAX_DISMISS_REASON: usize = 500;
pub const MAX_EVENT_NOTE: usize = 500;
pub const MAX_EVENT_REF_ID: usize = 160;

/// Minimum score required for an active lesson to be eligible for dossier injection.
pub const DOSSIER_MIN_SCORE: f64 = 0.2;
/// Maximum number of active lessons credited/penalized by a single work item outcome.
pub const MAX_OUTCOME_MATCHED_LESSONS: usize = 3;
/// Max characters of a lesson summary shown in one dossier bullet line.
const DOSSIER_SUMMARY_GIST_CHARS: usize = 100;

pub const VALID_SOURCE_KINDS: &[&str] = &["study", "web", "feedback", "work_item", "owner"];
pub const VALID_LESSON_STATUSES: &[&str] = &["pending", "active", "dismissed", "superseded"];

const ASCII_STOP_WORDS: &[&str] = &[
    "the", "and", "for", "with", "from", "this", "that", "have", "will", "into", "your", "you",
    "are", "was", "were", "not", "but", "all", "can", "use", "via", "how", "why", "now", "new",
    "add", "fix", "bug", "set", "get", "run",
];
const CJK_STOP_CHARS: &str = "的了是在和与或把被让给到从对中这那有没不要也就都个为以及用后前时上下再又可并等";

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bot_lessons (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            bot_id TEXT NOT NULL REFERENCES terminal_bots(id) ON DELETE CASCADE,
            topic TEXT NOT NULL,
            title TEXT NOT NULL,
            summary TEXT NOT NULL,
            source_kind TEXT NOT NULL DEFAULT 'study',
            source_url TEXT,
            source_title TEXT,
            status TEXT NOT NULL DEFAULT 'active',
            confidence REAL NOT NULL DEFAULT 0.5,
            helpful_count INTEGER NOT NULL DEFAULT 0,
            unhelpful_count INTEGER NOT NULL DEFAULT 0,
            score REAL NOT NULL DEFAULT 0.5,
            superseded_by TEXT,
            dismiss_reason TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            dismissed_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_bot_lessons_bot_status_score
            ON bot_lessons(bot_id, status, score DESC, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_bot_lessons_bot_topic_updated
            ON bot_lessons(bot_id, topic, updated_at DESC);

        CREATE TABLE IF NOT EXISTS bot_lesson_events (
            id TEXT PRIMARY KEY,
            lesson_id TEXT NOT NULL REFERENCES bot_lessons(id) ON DELETE CASCADE,
            bot_id TEXT NOT NULL REFERENCES terminal_bots(id) ON DELETE CASCADE,
            actor TEXT NOT NULL,
            kind TEXT NOT NULL,
            note TEXT,
            ref_id TEXT,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_bot_lesson_events_lesson
            ON bot_lesson_events(lesson_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_bot_lesson_events_bot
            ON bot_lesson_events(bot_id, created_at DESC);
        ",
    )?;
    if !super::column_exists(conn, "bot_lessons", "pending_supersedes_id")? {
        conn.execute(
            "ALTER TABLE bot_lessons ADD COLUMN pending_supersedes_id TEXT",
            [],
        )?;
    }
    Ok(())
}

// --- rows & DTOs ------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LessonRow {
    pub id: String,
    pub user_id: String,
    pub bot_id: String,
    pub topic: String,
    pub title: String,
    pub summary: String,
    pub source_kind: String,
    pub source_url: Option<String>,
    pub source_title: Option<String>,
    pub status: String,
    pub confidence: f64,
    pub helpful_count: i64,
    pub unhelpful_count: i64,
    pub score: f64,
    pub superseded_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pending_supersedes_id: Option<String>,
    pub dismiss_reason: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub dismissed_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
pub struct LessonCounts {
    pub pending: i64,
    pub active: i64,
    pub dismissed: i64,
    pub superseded: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LessonsListResponse {
    pub lessons: Vec<LessonRow>,
    pub counts: LessonCounts,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LessonEventRow {
    pub id: String,
    pub lesson_id: String,
    pub bot_id: String,
    pub actor: String,
    pub kind: String,
    pub note: Option<String>,
    pub ref_id: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LessonDetail {
    pub lesson: LessonRow,
    pub events: Vec<LessonEventRow>,
}

#[derive(Debug, Clone, Default)]
pub struct LessonFilter<'a> {
    /// `"active"` (default when None), `"dismissed"`, `"superseded"`, or `"all"`.
    pub status: Option<&'a str>,
    pub topic: Option<&'a str>,
    pub q: Option<&'a str>,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone)]
pub struct NewLesson<'a> {
    pub topic: &'a str,
    pub title: &'a str,
    pub summary: &'a str,
    pub source_kind: Option<&'a str>,
    pub source_url: Option<&'a str>,
    pub source_title: Option<&'a str>,
    pub confidence: Option<f64>,
    pub supersedes_id: Option<&'a str>,
}

#[derive(Debug, Clone, Default)]
pub struct LessonPatch<'a> {
    pub topic: Option<&'a str>,
    pub title: Option<&'a str>,
    pub summary: Option<&'a str>,
    pub source_url: Option<&'a str>,
    pub source_title: Option<&'a str>,
}

const LESSON_COLUMNS: &str = "id, user_id, bot_id, topic, title, summary, source_kind, \
    source_url, source_title, status, confidence, helpful_count, unhelpful_count, score, \
    superseded_by, dismiss_reason, created_at, updated_at, dismissed_at, pending_supersedes_id";

fn lesson_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<LessonRow> {
    Ok(LessonRow {
        id: r.get(0)?,
        user_id: r.get(1)?,
        bot_id: r.get(2)?,
        topic: r.get(3)?,
        title: r.get(4)?,
        summary: r.get(5)?,
        source_kind: r.get(6)?,
        source_url: r.get(7)?,
        source_title: r.get(8)?,
        status: r.get(9)?,
        confidence: r.get(10)?,
        helpful_count: r.get(11)?,
        unhelpful_count: r.get(12)?,
        score: r.get(13)?,
        superseded_by: r.get(14)?,
        pending_supersedes_id: r.get(19)?,
        dismiss_reason: r.get(15)?,
        created_at: r.get(16)?,
        updated_at: r.get(17)?,
        dismissed_at: r.get(18)?,
    })
}

const EVENT_COLUMNS: &str = "id, lesson_id, bot_id, actor, kind, note, ref_id, created_at";

fn event_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<LessonEventRow> {
    Ok(LessonEventRow {
        id: r.get(0)?,
        lesson_id: r.get(1)?,
        bot_id: r.get(2)?,
        actor: r.get(3)?,
        kind: r.get(4)?,
        note: r.get(5)?,
        ref_id: r.get(6)?,
        created_at: r.get(7)?,
    })
}

// --- pure scoring, provenance & tokenization --------------------------------------------

/// Pure deterministic Bayesian-smoothed lesson score clamped to `[0.0, 1.0]`.
/// NEVER depends on read or search count.
pub fn compute_lesson_score(confidence: f64, helpful_count: i64, unhelpful_count: i64) -> f64 {
    let prior = if confidence.is_finite() {
        confidence.clamp(0.1, 0.9)
    } else {
        0.5
    };
    let h = helpful_count.max(0) as f64;
    let u = unhelpful_count.max(0) as f64;
    let raw = (prior * 2.0 + h) / (2.0 + h + u * 1.5);
    raw.clamp(0.0, 1.0)
}

/// Extract a concise provenance label for dossier rendering:
/// `source_title` if set, else host of `source_url` (or full `odk://` ref), else `source_kind`.
pub(crate) fn lesson_provenance(lesson: &LessonRow) -> String {
    if let Some(title) = lesson.source_title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        return title.to_string();
    }
    if let Some(url) = lesson.source_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(rest) = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://")) {
            let host = rest.split(['/', '?', '#']).next().unwrap_or(rest).trim();
            if !host.is_empty() {
                return host.to_string();
            }
        }
        return url.to_string();
    }
    lesson.source_kind.clone()
}

/// One compact dossier bullet line for a learned lesson (shared between `select_dossier_lessons`
/// for exact token budgeting and `render_dossier`).
pub(crate) fn render_lesson_dossier_line(lesson: &LessonRow) -> String {
    let provenance = lesson_provenance(lesson);
    let flat = lesson.summary.split_whitespace().collect::<Vec<_>>().join(" ");
    let gist = if flat.chars().count() > DOSSIER_SUMMARY_GIST_CHARS {
        let cut: String = flat.chars().take(DOSSIER_SUMMARY_GIST_CHARS).collect();
        format!("{cut}…")
    } else {
        flat
    };
    format!(
        "- [{}] {}（来源：{}；有用 +{} / 无用 -{}）：{}",
        lesson.topic, lesson.title, provenance, lesson.helpful_count, lesson.unhelpful_count, gist
    )
}

/// Extract ASCII words (>= 3 chars, non-stop) and CJK bigrams from normalized text.
fn extract_match_tokens(text: &str) -> HashSet<String> {
    let normalized = nfkc_lowercase(text);
    let mut tokens = HashSet::new();
    let mut ascii_run = String::new();
    let mut last_cjk: Option<char> = None;

    for c in normalized.chars().chain(std::iter::once(' ')) {
        if is_cjk(c) {
            if let Some(prev) = last_cjk {
                if !CJK_STOP_CHARS.contains(prev) && !CJK_STOP_CHARS.contains(c) {
                    tokens.insert(format!("{prev}{c}"));
                }
            }
            last_cjk = Some(c);
        } else {
            last_cjk = None;
        }

        if !is_cjk(c) && c.is_ascii_alphanumeric() {
            ascii_run.push(c);
        } else if !ascii_run.is_empty() {
            let word = std::mem::take(&mut ascii_run);
            if word.len() >= 3
                && !word.bytes().all(|b| b.is_ascii_digit())
                && !ASCII_STOP_WORDS.contains(&word.as_str())
            {
                tokens.insert(word);
            }
        }
    }
    tokens
}

/// Count how many distinct tokens from `needle_text` appear in `haystack_norm` (and its token set).
fn keyword_overlap(needle_text: &str, haystack_norm: &str, haystack_tokens: &HashSet<String>) -> usize {
    if haystack_norm.trim().is_empty() {
        return 0;
    }
    let needle_tokens = extract_match_tokens(needle_text);
    needle_tokens
        .iter()
        .filter(|tok| haystack_tokens.contains(tok.as_str()) || haystack_norm.contains(tok.as_str()))
        .count()
}

// --- permissions & validation -----------------------------------------------------------

fn owner_only(actor: &Actor, what: &str) -> Result<(), BotError> {
    match actor {
        Actor::Owner => Ok(()),
        _ => Err(BotError::Forbidden(format!("only the owner can {what}"))),
    }
}

fn the_bot(conn: &Connection, user_id: &str, bot_id: &str) -> Result<TerminalBotRow, BotError> {
    get_bot(conn, user_id, bot_id)?
        .filter(|b| b.archived_at.is_none())
        .ok_or_else(|| BotError::NotFound("bot not found".into()))
}

fn self_or_owner(actor: &Actor, bot_id: &str) -> Result<(), BotError> {
    match actor {
        Actor::Bot(id) if id != bot_id => {
            Err(BotError::Forbidden("a bot can only access its own learning knowledge".into()))
        }
        Actor::System => Err(BotError::Forbidden("not allowed".into())),
        _ => Ok(()),
    }
}

fn actor_label(actor: &Actor) -> &'static str {
    match actor {
        Actor::Owner => "owner",
        Actor::Bot(_) => "bot",
        Actor::System => "system",
    }
}

fn clean_req(field: &str, value: &str, multiline: bool, max: usize) -> Result<String, BotError> {
    let cleaned = clean_text(value, multiline);
    if cleaned.is_empty() {
        return Err(BotError::Invalid(format!("{field} must not be empty")));
    }
    check_len(field, &cleaned, max).map_err(BotError::Invalid)?;
    Ok(cleaned)
}

fn clean_opt(field: &str, value: Option<&str>, multiline: bool, max: usize) -> Result<Option<String>, BotError> {
    let Some(raw) = value else {
        return Ok(None);
    };
    let cleaned = clean_text(raw, multiline);
    if cleaned.is_empty() {
        return Ok(None);
    }
    check_len(field, &cleaned, max).map_err(BotError::Invalid)?;
    Ok(Some(cleaned))
}

fn clean_source_url(value: Option<&str>) -> Result<Option<String>, BotError> {
    let Some(url) = clean_opt("source_url", value, false, MAX_SOURCE_URL)? else {
        return Ok(None);
    };
    let ok = url.starts_with("http://") || url.starts_with("https://") || url.starts_with("odk://");
    if !ok {
        return Err(BotError::Invalid(
            "source_url must start with http://, https://, or odk://".into(),
        ));
    }
    Ok(Some(url))
}

fn validate_source_kind(value: Option<&str>) -> Result<String, BotError> {
    match value.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok("study".to_string()),
        Some(k) if VALID_SOURCE_KINDS.contains(&k) => Ok(k.to_string()),
        Some(other) => Err(BotError::Invalid(format!(
            "invalid source_kind '{other}'; expected one of {}",
            VALID_SOURCE_KINDS.join(", ")
        ))),
    }
}

fn validate_confidence(value: Option<f64>) -> Result<f64, BotError> {
    match value {
        None => Ok(0.5),
        Some(c) if c.is_finite() && (0.0..=1.0).contains(&c) => Ok(c),
        Some(_) => Err(BotError::Invalid("confidence must be a finite number between 0.0 and 1.0".into())),
    }
}

/// Bump `dossier_version` for any change to active lessons or study topics;
/// bump `dossier_others_version` ONLY when `actor` is `Actor::Owner`.
fn bump_learning_dossier(conn: &Connection, actor: &Actor, bot_id: &str) -> rusqlite::Result<()> {
    if matches!(actor, Actor::Owner) {
        bump_bot_silent(conn, bot_id)
    } else {
        bump_bot_by_itself(conn, bot_id)
    }
}

fn insert_event(
    conn: &Connection,
    lesson_id: &str,
    bot_id: &str,
    actor: &str,
    kind: &str,
    note: Option<&str>,
    ref_id: Option<&str>,
    created_at: i64,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO bot_lesson_events (id, lesson_id, bot_id, actor, kind, note, ref_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            uuid::Uuid::new_v4().to_string(),
            lesson_id,
            bot_id,
            actor,
            kind,
            note,
            ref_id,
            created_at
        ],
    )?;
    Ok(())
}

fn find_lesson(conn: &Connection, bot_id: &str, lesson_id: &str) -> Result<LessonRow, BotError> {
    conn.query_row(
        &format!("SELECT {LESSON_COLUMNS} FROM bot_lessons WHERE id = ?1 AND bot_id = ?2"),
        params![lesson_id, bot_id],
        lesson_row,
    )
    .optional()?
    .ok_or_else(|| BotError::NotFound("lesson not found".into()))
}

fn count_lessons_by_status(conn: &Connection, bot_id: &str) -> rusqlite::Result<LessonCounts> {
    let mut stmt = conn.prepare(
        "SELECT status, COUNT(*) FROM bot_lessons WHERE bot_id = ?1 GROUP BY status",
    )?;
    let rows = stmt.query_map(params![bot_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
    let mut counts = LessonCounts::default();
    for row in rows {
        let (status, n) = row?;
        match status.as_str() {
            "pending" => counts.pending = n,
            "active" => counts.active = n,
            "dismissed" => counts.dismissed = n,
            "superseded" => counts.superseded = n,
            _ => {}
        }
    }
    Ok(counts)
}

// --- lessons CRUD & lifecycle -----------------------------------------------------------

/// List lessons for a Bot with status/topic/search filters plus total status counts.
/// Never modifies `score` or any feedback counter.
pub fn list_lessons(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    bot_id: &str,
    filter: &LessonFilter<'_>,
) -> Result<LessonsListResponse, BotError> {
    the_bot(conn, user_id, bot_id)?;
    self_or_owner(actor, bot_id)?;

    let status_param: Option<&str> = match filter.status.map(str::trim).filter(|s| !s.is_empty()) {
        None => Some("active"),
        Some("all") => None,
        Some(s) if VALID_LESSON_STATUSES.contains(&s) => Some(s),
        Some(other) => {
            return Err(BotError::Invalid(format!(
                "invalid lesson status '{other}'; expected pending, active, dismissed, superseded, or all"
            )));
        }
    };
    let topic_param = filter.topic.map(str::trim).filter(|s| !s.is_empty());
    let limit = filter.limit.unwrap_or(100).clamp(1, 500);
    let q_terms: Vec<String> = filter
        .q
        .map(nfkc_lowercase)
        .map(|q| q.split_whitespace().map(str::to_string).collect())
        .unwrap_or_default();

    let mut stmt = conn.prepare(&format!(
        "SELECT {LESSON_COLUMNS} FROM bot_lessons
         WHERE bot_id = ?1
           AND (?2 IS NULL OR status = ?2)
           AND (?3 IS NULL OR LOWER(topic) = LOWER(?3))
         ORDER BY score DESC, updated_at DESC, rowid DESC"
    ))?;
    let rows = stmt
        .query_map(params![bot_id, status_param, topic_param], lesson_row)?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let lessons: Vec<LessonRow> = rows
        .into_iter()
        .filter(|l| {
            if q_terms.is_empty() {
                return true;
            }
            let hay = nfkc_lowercase(&format!(
                "{}\n{}\n{}\n{}",
                l.topic,
                l.title,
                l.summary,
                l.source_title.as_deref().unwrap_or("")
            ));
            q_terms.iter().all(|t| hay.contains(t.as_str()))
        })
        .take(limit)
        .collect();

    let counts = count_lessons_by_status(conn, bot_id)?;
    Ok(LessonsListResponse { lessons, counts })
}

/// Fetch one lesson and its audit/feedback events (newest first). Never modifies `score`.
pub fn get_lesson(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    bot_id: &str,
    lesson_id: &str,
) -> Result<LessonDetail, BotError> {
    the_bot(conn, user_id, bot_id)?;
    self_or_owner(actor, bot_id)?;
    let lesson = find_lesson(conn, bot_id, lesson_id)?;
    let events = {
        let mut stmt = conn.prepare(&format!(
            "SELECT {EVENT_COLUMNS} FROM bot_lesson_events
             WHERE lesson_id = ?1 ORDER BY created_at DESC, rowid DESC"
        ))?;
        let rows = stmt.query_map(params![lesson.id], event_row)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    Ok(LessonDetail { lesson, events })
}

/// Create a lesson. Owner-created lessons land as `active`; external web-scraped or `study`
/// lessons created by a Bot MUST land as `pending` review proposals (and never inject into
/// the dossier or supersede existing active lessons until the owner approves via
/// `approve_lesson`).
pub fn create_lesson(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    bot_id: &str,
    input: &NewLesson<'_>,
) -> Result<LessonRow, BotError> {
    the_bot(conn, user_id, bot_id)?;
    self_or_owner(actor, bot_id)?;

    let topic = clean_req("topic", input.topic, false, MAX_LESSON_TOPIC)?;
    let title = clean_req("title", input.title, false, MAX_LESSON_TITLE)?;
    let summary = clean_req("summary", input.summary, true, MAX_LESSON_SUMMARY)?;
    let source_kind = validate_source_kind(input.source_kind)?;
    if !matches!(actor, Actor::Owner) && source_kind == "owner" {
        return Err(BotError::Forbidden(
            "only the owner can create lessons with source_kind 'owner'".into(),
        ));
    }
    let source_url = clean_source_url(input.source_url)?;
    let source_title = clean_opt("source_title", input.source_title, false, MAX_SOURCE_TITLE)?;
    let confidence = validate_confidence(input.confidence)?;
    let score = compute_lesson_score(confidence, 0, 0);

    let supersedes_id = input.supersedes_id.map(str::trim).filter(|s| !s.is_empty());
    if let Some(old_id) = supersedes_id {
        find_lesson(conn, bot_id, old_id)
            .map_err(|_| BotError::NotFound("superseded lesson not found".into()))?;
    }

    let is_external_url = source_url
        .as_deref()
        .is_some_and(|u| u.starts_with("http://") || u.starts_with("https://"));
    let requires_owner_review = !matches!(actor, Actor::Owner)
        && (matches!(source_kind.as_str(), "study" | "web") || is_external_url);
    let initial_status = if requires_owner_review {
        "pending"
    } else {
        "active"
    };
    let pending_supersedes = if requires_owner_review {
        supersedes_id
    } else {
        None
    };

    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    let actor_str = actor_label(actor);

    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO bot_lessons
            (id, user_id, bot_id, topic, title, summary, source_kind, source_url, source_title,
             status, confidence, helpful_count, unhelpful_count, score, pending_supersedes_id,
             created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, 0, ?12, ?13, ?14, ?14)",
        params![
            id,
            user_id,
            bot_id,
            topic,
            title,
            summary,
            source_kind,
            source_url,
            source_title,
            initial_status,
            confidence,
            score,
            pending_supersedes,
            now
        ],
    )?;
    insert_event(&tx, &id, bot_id, actor_str, "created", None, supersedes_id, now)?;

    if !requires_owner_review {
        if let Some(old_id) = supersedes_id {
            tx.execute(
                "UPDATE bot_lessons
                 SET status = 'superseded', superseded_by = ?1, updated_at = ?2
                 WHERE id = ?3 AND bot_id = ?4",
                params![id, now, old_id, bot_id],
            )?;
            insert_event(&tx, old_id, bot_id, actor_str, "superseded", None, Some(&id), now)?;
        }
        bump_learning_dossier(&tx, actor, bot_id)?;
    }

    tx.commit()?;
    find_lesson(conn, bot_id, &id)
}

/// Approve a `pending` lesson proposal and promote it to `active`. Owner-only.
/// If the pending lesson declared `pending_supersedes_id`, the old lesson is marked
/// `superseded` atomically in the same transaction.
pub fn approve_lesson(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    bot_id: &str,
    lesson_id: &str,
) -> Result<LessonRow, BotError> {
    the_bot(conn, user_id, bot_id)?;
    owner_only(actor, "approve a lesson")?;
    let lesson = find_lesson(conn, bot_id, lesson_id)?;
    if lesson.status != "pending" {
        return Err(BotError::Conflict(
            "only a pending lesson can be approved".into(),
        ));
    }

    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE bot_lessons
         SET status = 'active', pending_supersedes_id = NULL, dismiss_reason = NULL,
             dismissed_at = NULL, superseded_by = NULL, updated_at = ?1
         WHERE id = ?2 AND bot_id = ?3",
        params![now, lesson.id, bot_id],
    )?;
    insert_event(
        &tx,
        &lesson.id,
        bot_id,
        actor_label(actor),
        "approved",
        None,
        lesson.pending_supersedes_id.as_deref(),
        now,
    )?;

    if let Some(old_id) = lesson.pending_supersedes_id.as_deref() {
        let changed = tx.execute(
            "UPDATE bot_lessons
             SET status = 'superseded', superseded_by = ?1, updated_at = ?2
             WHERE id = ?3 AND bot_id = ?4 AND status = 'active'",
            params![lesson.id, now, old_id, bot_id],
        )?;
        if changed > 0 {
            insert_event(
                &tx,
                old_id,
                bot_id,
                actor_label(actor),
                "superseded",
                None,
                Some(&lesson.id),
                now,
            )?;
        }
    }

    bump_learning_dossier(&tx, actor, bot_id)?;
    tx.commit()?;
    find_lesson(conn, bot_id, &lesson.id)
}

/// Update editable fields of a lesson.
pub fn update_lesson(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    bot_id: &str,
    lesson_id: &str,
    patch: &LessonPatch<'_>,
) -> Result<LessonRow, BotError> {
    the_bot(conn, user_id, bot_id)?;
    self_or_owner(actor, bot_id)?;
    let lesson = find_lesson(conn, bot_id, lesson_id)?;

    let topic = match patch.topic {
        Some(t) => clean_req("topic", t, false, MAX_LESSON_TOPIC)?,
        None => lesson.topic.clone(),
    };
    let title = match patch.title {
        Some(t) => clean_req("title", t, false, MAX_LESSON_TITLE)?,
        None => lesson.title.clone(),
    };
    let summary = match patch.summary {
        Some(s) => clean_req("summary", s, true, MAX_LESSON_SUMMARY)?,
        None => lesson.summary.clone(),
    };
    let source_url = match patch.source_url {
        Some(u) => clean_source_url(Some(u))?,
        None => lesson.source_url.clone(),
    };
    let source_title = match patch.source_title {
        Some(t) => clean_opt("source_title", Some(t), false, MAX_SOURCE_TITLE)?,
        None => lesson.source_title.clone(),
    };

    if topic == lesson.topic
        && title == lesson.title
        && summary == lesson.summary
        && source_url == lesson.source_url
        && source_title == lesson.source_title
    {
        return Ok(lesson);
    }

    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE bot_lessons
         SET topic = ?1, title = ?2, summary = ?3, source_url = ?4, source_title = ?5, updated_at = ?6
         WHERE id = ?7 AND bot_id = ?8",
        params![topic, title, summary, source_url, source_title, now, lesson.id, bot_id],
    )?;
    insert_event(&tx, &lesson.id, bot_id, actor_label(actor), "edited", None, None, now)?;
    if lesson.status == "active" {
        bump_learning_dossier(&tx, actor, bot_id)?;
    }
    tx.commit()?;
    find_lesson(conn, bot_id, &lesson.id)
}

/// Record helpful or unhelpful feedback on a lesson, recompute its deterministic score,
/// and append a feedback event.
#[allow(clippy::too_many_arguments)]
pub fn feedback_lesson(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    bot_id: &str,
    lesson_id: &str,
    helpful: bool,
    note: Option<&str>,
    ref_id: Option<&str>,
) -> Result<LessonRow, BotError> {
    the_bot(conn, user_id, bot_id)?;
    self_or_owner(actor, bot_id)?;
    let lesson = find_lesson(conn, bot_id, lesson_id)?;
    let note = clean_opt("note", note, true, MAX_EVENT_NOTE)?;
    let ref_id = clean_opt("ref_id", ref_id, false, MAX_EVENT_REF_ID)?;

    let (new_helpful, new_unhelpful) = if helpful {
        (lesson.helpful_count + 1, lesson.unhelpful_count)
    } else {
        (lesson.helpful_count, lesson.unhelpful_count + 1)
    };
    let new_score = compute_lesson_score(lesson.confidence, new_helpful, new_unhelpful);
    let now = now_ms();
    let kind = if helpful { "helpful" } else { "unhelpful" };

    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE bot_lessons
         SET helpful_count = ?1, unhelpful_count = ?2, score = ?3, updated_at = ?4
         WHERE id = ?5 AND bot_id = ?6",
        params![new_helpful, new_unhelpful, new_score, now, lesson.id, bot_id],
    )?;
    insert_event(
        &tx,
        &lesson.id,
        bot_id,
        actor_label(actor),
        kind,
        note.as_deref(),
        ref_id.as_deref(),
        now,
    )?;
    if lesson.status == "active" {
        bump_learning_dossier(&tx, actor, bot_id)?;
    }
    tx.commit()?;
    find_lesson(conn, bot_id, &lesson.id)
}

/// Dismiss a lesson (both Bot and Owner may dismiss).
pub fn dismiss_lesson(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    bot_id: &str,
    lesson_id: &str,
    reason: Option<&str>,
) -> Result<LessonRow, BotError> {
    the_bot(conn, user_id, bot_id)?;
    self_or_owner(actor, bot_id)?;
    let lesson = find_lesson(conn, bot_id, lesson_id)?;
    let reason = clean_opt("dismiss_reason", reason, true, MAX_DISMISS_REASON)?;

    if lesson.status == "dismissed" && (reason.is_none() || reason == lesson.dismiss_reason) {
        return Ok(lesson);
    }

    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE bot_lessons
         SET status = 'dismissed', dismiss_reason = ?1, dismissed_at = ?2, updated_at = ?2
         WHERE id = ?3 AND bot_id = ?4",
        params![reason, now, lesson.id, bot_id],
    )?;
    insert_event(
        &tx,
        &lesson.id,
        bot_id,
        actor_label(actor),
        "dismissed",
        reason.as_deref(),
        None,
        now,
    )?;
    if lesson.status == "active" {
        bump_learning_dossier(&tx, actor, bot_id)?;
    }
    tx.commit()?;
    find_lesson(conn, bot_id, &lesson.id)
}

/// Restore a dismissed or superseded lesson back to `active`. Owner-only.
pub fn restore_lesson(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    bot_id: &str,
    lesson_id: &str,
) -> Result<LessonRow, BotError> {
    the_bot(conn, user_id, bot_id)?;
    owner_only(actor, "restore a lesson")?;
    let lesson = find_lesson(conn, bot_id, lesson_id)?;
    if lesson.status == "active" {
        return Ok(lesson);
    }
    if lesson.status == "pending" {
        return approve_lesson(conn, user_id, actor, bot_id, lesson_id);
    }

    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE bot_lessons
         SET status = 'active', dismiss_reason = NULL, dismissed_at = NULL, superseded_by = NULL, updated_at = ?1
         WHERE id = ?2 AND bot_id = ?3",
        params![now, lesson.id, bot_id],
    )?;
    insert_event(&tx, &lesson.id, bot_id, actor_label(actor), "restored", None, None, now)?;
    bump_learning_dossier(&tx, actor, bot_id)?;
    tx.commit()?;
    find_lesson(conn, bot_id, &lesson.id)
}

// --- study topics CRUD ------------------------------------------------------------------

// --- dossier selection & work item outcome hook -----------------------------------------

/// Select active lessons (`score >= 0.2`) for dossier injection, ranked by keyword overlap
/// with `about`, then `score DESC`, then `updated_at DESC`, strictly capped by `max_items`
/// and `budget_tokens`.
pub fn select_dossier_lessons(
    conn: &Connection,
    bot_id: &str,
    about: &str,
    max_items: usize,
    budget_tokens: usize,
) -> rusqlite::Result<Vec<LessonRow>> {
    if max_items == 0 || budget_tokens == 0 {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare(&format!(
        "SELECT {LESSON_COLUMNS} FROM bot_lessons
         WHERE bot_id = ?1 AND status = 'active' AND score >= ?2
         ORDER BY score DESC, updated_at DESC, rowid DESC"
    ))?;
    let candidates: Vec<LessonRow> = stmt
        .query_map(params![bot_id, DOSSIER_MIN_SCORE], lesson_row)?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    if candidates.is_empty() {
        return Ok(Vec::new());
    }

    let about_norm = nfkc_lowercase(about);
    let about_tokens = extract_match_tokens(about);

    let mut ranked: Vec<(usize, LessonRow)> = candidates
        .into_iter()
        .map(|l| {
            let needle = format!("{}\n{}\n{}", l.topic, l.title, l.summary);
            let overlap = keyword_overlap(&needle, &about_norm, &about_tokens);
            (overlap, l)
        })
        .collect();

    ranked.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| b.1.score.total_cmp(&a.1.score))
            .then_with(|| b.1.updated_at.cmp(&a.1.updated_at))
            .then_with(|| b.1.id.cmp(&a.1.id))
    });

    let mut selected = Vec::with_capacity(max_items.min(ranked.len()));
    let mut used_tokens = 0usize;
    for (_, lesson) in ranked {
        if selected.len() >= max_items {
            break;
        }
        let line = render_lesson_dossier_line(&lesson);
        let cost = estimate_tokens(&line);
        if used_tokens + cost > budget_tokens {
            continue;
        }
        used_tokens += cost;
        selected.push(lesson);
    }
    Ok(selected)
}

/// Match up to top 3 active lessons of `bot_id` against a work item's `title + body` by
/// keyword overlap (ASCII words >= 3 chars or CJK bigrams from lesson `topic`/`title`),
/// increment `helpful_count` (when `accepted`) or `unhelpful_count` (when rejected),
/// recompute `score`, and append `work_item_accepted` / `work_item_rejected` events.
pub fn record_work_item_outcome(
    conn: &Connection,
    bot_id: &str,
    task_ref: &str,
    title: &str,
    body: &str,
    accepted: bool,
    note: &str,
) -> rusqlite::Result<usize> {
    let haystack_raw = format!("{title}\n{body}");
    let haystack_norm = nfkc_lowercase(&haystack_raw);
    if haystack_norm.trim().is_empty() {
        return Ok(0);
    }
    let haystack_tokens = extract_match_tokens(&haystack_raw);

    let active_lessons: Vec<LessonRow> = {
        let mut stmt = conn.prepare(&format!(
            "SELECT {LESSON_COLUMNS} FROM bot_lessons
             WHERE bot_id = ?1 AND status = 'active'
             ORDER BY score DESC, updated_at DESC, rowid DESC"
        ))?;
        let rows = stmt.query_map(params![bot_id], lesson_row)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let mut matched: Vec<(usize, LessonRow)> = active_lessons
        .into_iter()
        .filter_map(|lesson| {
            let needle = format!("{}\n{}", lesson.topic, lesson.title);
            let overlap = keyword_overlap(&needle, &haystack_norm, &haystack_tokens);
            (overlap > 0).then_some((overlap, lesson))
        })
        .collect();

    if matched.is_empty() {
        return Ok(0);
    }

    matched.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| b.1.score.total_cmp(&a.1.score))
            .then_with(|| b.1.updated_at.cmp(&a.1.updated_at))
            .then_with(|| b.1.id.cmp(&a.1.id))
    });
    matched.truncate(MAX_OUTCOME_MATCHED_LESSONS);

    let cleaned_note = {
        let s = clean_text(note, true);
        if s.is_empty() {
            None
        } else if s.chars().count() > MAX_EVENT_NOTE {
            Some(s.chars().take(MAX_EVENT_NOTE).collect::<String>())
        } else {
            Some(s)
        }
    };
    let kind = if accepted {
        "work_item_accepted"
    } else {
        "work_item_rejected"
    };
    let now = now_ms();

    let tx = conn.unchecked_transaction()?;
    for (_, lesson) in &matched {
        let (new_helpful, new_unhelpful) = if accepted {
            (lesson.helpful_count + 1, lesson.unhelpful_count)
        } else {
            (lesson.helpful_count, lesson.unhelpful_count + 1)
        };
        let new_score = compute_lesson_score(lesson.confidence, new_helpful, new_unhelpful);
        tx.execute(
            "UPDATE bot_lessons
             SET helpful_count = ?1, unhelpful_count = ?2, score = ?3, updated_at = ?4
             WHERE id = ?5",
            params![new_helpful, new_unhelpful, new_score, now, lesson.id],
        )?;
        insert_event(
            &tx,
            &lesson.id,
            bot_id,
            "system",
            kind,
            cleaned_note.as_deref(),
            Some(task_ref),
            now,
        )?;
    }
    // System outcome updates bump `dossier_version` only (never `dossier_others_version`).
    bump_bot_by_itself(&tx, bot_id)?;
    tx.commit()?;
    Ok(matched.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, AdoptRequest};

    fn make_bot(conn: &Connection, term: &str, name: &str) -> String {
        add_terminal(conn, term, "m1");
        adopt_terminal(
            conn,
            "u1",
            &AdoptRequest {
                terminal_id: term,
                name,
                role: None,
                handle: None,
                space_id: None,
                is_manager: false,
            },
        )
        .unwrap()
        .id
    }

    fn versions(conn: &Connection, bot_id: &str) -> (i64, i64) {
        conn.query_row(
            "SELECT dossier_version, dossier_others_version FROM terminal_bots WHERE id = ?1",
            params![bot_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    }

    fn sample_lesson<'a>(topic: &'a str, title: &'a str, summary: &'a str) -> NewLesson<'a> {
        NewLesson {
            topic,
            title,
            summary,
            source_kind: None,
            source_url: None,
            source_title: None,
            confidence: None,
            supersedes_id: None,
        }
    }

    #[test]
    fn score_formula_is_deterministic_monotonic_and_clamped() {
        let base = compute_lesson_score(0.5, 0, 0);
        assert!((base - 0.5).abs() < 1e-9);
        assert!(compute_lesson_score(0.5, 3, 0) > base);
        assert!(compute_lesson_score(0.5, 0, 1) < base);
        assert!(compute_lesson_score(0.5, 0, 5) < DOSSIER_MIN_SCORE);
        // Extreme confidence and counts stay strictly inside [0.0, 1.0].
        assert!((0.0..=1.0).contains(&compute_lesson_score(-5.0, 0, 1000)));
        assert!((0.0..=1.0).contains(&compute_lesson_score(9.0, 1000, 0)));
        assert!((compute_lesson_score(f64::NAN, 0, 0) - 0.5).abs() < 1e-9);
    }

    #[test]
    fn create_list_update_feedback_dismiss_restore_and_permissions() {
        let conn = test_conn();
        let a = make_bot(&conn, "t1", "Alpha");
        let b = make_bot(&conn, "t2", "Beta");
        let bot_a = Actor::Bot(a.clone());
        let bot_b = Actor::Bot(b.clone());

        let (v0, ov0) = versions(&conn, &a);
        // External web-scraped / study lessons created by a Bot MUST land as `pending`
        // and MUST NOT bump dossier versions until explicitly approved by the owner!
        let l1 = create_lesson(
            &conn,
            "u1",
            &bot_a,
            &a,
            &NewLesson {
                topic: "sqlite",
                title: "Use WAL mode for concurrent reads",
                summary: "Enable PRAGMA journal_mode=WAL with sk-abcdefghijklmnop1234",
                source_kind: Some("web"),
                source_url: Some("https://sqlite.org/wal.html"),
                source_title: Some("SQLite WAL Docs"),
                confidence: Some(0.6),
                supersedes_id: None,
            },
        )
        .unwrap();
        assert_eq!(l1.status, "pending");
        assert_eq!(l1.source_kind, "web");
        assert_eq!(l1.summary, "Enable PRAGMA journal_mode=WAL with [redacted]");
        let (v_pending, ov_pending) = versions(&conn, &a);
        assert_eq!((v_pending, ov_pending), (v0, ov0), "pending lesson must not bump dossier");

        // Bot cannot spoof source_kind = 'owner' or approve its own pending lesson.
        assert!(matches!(
            create_lesson(
                &conn,
                "u1",
                &bot_a,
                &a,
                &NewLesson { source_kind: Some("owner"), ..sample_lesson("sec", "Spoof", "nope") }
            ),
            Err(BotError::Forbidden(_))
        ));
        assert!(matches!(
            approve_lesson(&conn, "u1", &bot_a, &a, &l1.id),
            Err(BotError::Forbidden(_))
        ));
        // Pending lesson is excluded from dossier selection until owner approves.
        assert!(select_dossier_lessons(&conn, &a, "sqlite WAL", 5, 350).unwrap().is_empty());

        // Owner approves -> becomes active and bumps both dossier versions.
        let l1 = approve_lesson(&conn, "u1", &Actor::Owner, &a, &l1.id).unwrap();
        assert_eq!(l1.status, "active");
        let (v1, ov1) = versions(&conn, &a);
        assert!(v1 > v0 && ov1 == v1, "owner approval bumps dossier versions");

        // Cross-bot access is forbidden; cross-user is 404.
        assert!(matches!(
            list_lessons(&conn, "u1", &bot_b, &a, &LessonFilter::default()),
            Err(BotError::Forbidden(_))
        ));
        assert!(matches!(
            list_lessons(&conn, "u2", &Actor::Owner, &a, &LessonFilter::default()),
            Err(BotError::NotFound(_))
        ));

        // Reading / listing NEVER modifies score.
        let score_before = l1.score;
        let detail = get_lesson(&conn, "u1", &bot_a, &a, &l1.id).unwrap();
        assert_eq!(detail.lesson.score, score_before);
        assert_eq!(detail.events.len(), 2);
        assert_eq!(detail.events[0].kind, "approved");
        assert_eq!(detail.events[1].kind, "created");

        // Feedback updates counts, score, and events.
        let after_fb = feedback_lesson(
            &conn,
            "u1",
            &Actor::Owner,
            &a,
            &l1.id,
            true,
            Some("saved us from lock errors"),
            Some("ODK-42"),
        )
        .unwrap();
        assert_eq!(after_fb.helpful_count, 1);
        assert_eq!(after_fb.unhelpful_count, 0);
        assert!(after_fb.score > score_before);
        let (v2, ov2) = versions(&conn, &a);
        assert!(v2 > v1 && ov2 == v2, "owner write bumps both dossier_version and dossier_others_version");

        // Update lesson fields (bot edit bumps dossier_version only).
        let updated = update_lesson(
            &conn,
            "u1",
            &bot_a,
            &a,
            &l1.id,
            &LessonPatch {
                title: Some("Use WAL + busy_timeout"),
                source_url: Some("odk://draft/abc123"),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(updated.title, "Use WAL + busy_timeout");
        assert_eq!(updated.source_url.as_deref(), Some("odk://draft/abc123"));
        let (v3, ov3) = versions(&conn, &a);
        assert!(v3 > v2 && ov3 == ov2, "bot write must not bump dossier_others_version");

        // Dismiss by Bot, then restore: Bot is forbidden, Owner succeeds.
        let dismissed = dismiss_lesson(&conn, "u1", &bot_a, &a, &l1.id, Some("outdated")).unwrap();
        assert_eq!(dismissed.status, "dismissed");
        assert_eq!(dismissed.dismiss_reason.as_deref(), Some("outdated"));
        assert!(dismissed.dismissed_at.is_some());

        assert!(matches!(
            restore_lesson(&conn, "u1", &bot_a, &a, &l1.id),
            Err(BotError::Forbidden(_))
        ));
        let restored = restore_lesson(&conn, "u1", &Actor::Owner, &a, &l1.id).unwrap();
        assert_eq!(restored.status, "active");
        assert_eq!(restored.dismiss_reason, None);
        assert_eq!(restored.dismissed_at, None);
    }

    #[test]
    fn supersedes_marks_old_lesson_on_owner_approval_and_rejects_other_bot() {
        let conn = test_conn();
        let a = make_bot(&conn, "t1", "Alpha");
        let b = make_bot(&conn, "t2", "Beta");
        let bot_a = Actor::Bot(a.clone());
        let bot_b = Actor::Bot(b.clone());

        let old = create_lesson(&conn, "u1", &Actor::Owner, &a, &sample_lesson("deploy", "Old step", "run v1")).unwrap();
        // Bot B cannot supersede Bot A's lesson.
        assert!(matches!(
            create_lesson(
                &conn,
                "u1",
                &bot_b,
                &b,
                &NewLesson { supersedes_id: Some(&old.id), ..sample_lesson("deploy", "New", "v2") }
            ),
            Err(BotError::NotFound(_))
        ));

        // Bot-proposed study replacement stays pending and leaves `old` active until owner approves.
        let replacement = create_lesson(
            &conn,
            "u1",
            &bot_a,
            &a,
            &NewLesson { supersedes_id: Some(&old.id), ..sample_lesson("deploy", "New step", "run v2") },
        )
        .unwrap();
        assert_eq!(replacement.status, "pending");
        assert_eq!(replacement.pending_supersedes_id.as_deref(), Some(old.id.as_str()));
        assert_eq!(get_lesson(&conn, "u1", &bot_a, &a, &old.id).unwrap().lesson.status, "active");

        let approved = approve_lesson(&conn, "u1", &Actor::Owner, &a, &replacement.id).unwrap();
        assert_eq!(approved.status, "active");
        assert_eq!(approved.pending_supersedes_id, None);

        let old_detail = get_lesson(&conn, "u1", &bot_a, &a, &old.id).unwrap();
        assert_eq!(old_detail.lesson.status, "superseded");
        assert_eq!(old_detail.lesson.superseded_by.as_deref(), Some(replacement.id.as_str()));
        assert!(old_detail.events.iter().any(|e| e.kind == "superseded" && e.ref_id.as_deref() == Some(replacement.id.as_str())));

        let list = list_lessons(&conn, "u1", &bot_a, &a, &LessonFilter::default()).unwrap();
        assert_eq!(list.lessons.len(), 1);
        assert_eq!(list.lessons[0].id, replacement.id);
        assert_eq!(list.counts, LessonCounts { pending: 0, active: 1, dismissed: 0, superseded: 1 });
    }

    #[test]
    fn validation_refuses_bad_urls_and_overlong_fields() {
        let conn = test_conn();
        let a = make_bot(&conn, "t1", "Alpha");
        let bot_a = Actor::Bot(a.clone());

        for bad_url in ["javascript:alert(1)", "file:///etc/passwd", "ftp://example.com/a"] {
            let err = create_lesson(
                &conn,
                "u1",
                &bot_a,
                &a,
                &NewLesson { source_url: Some(bad_url), ..sample_lesson("sec", "T", "S") },
            );
            assert!(matches!(err, Err(BotError::Invalid(_))), "expected reject for {bad_url}");
        }

        // Over-long fields are refused, never truncated.
        assert!(matches!(
            create_lesson(&conn, "u1", &bot_a, &a, &sample_lesson(&"t".repeat(MAX_LESSON_TOPIC + 1), "T", "S")),
            Err(BotError::Invalid(_))
        ));
        assert!(matches!(
            create_lesson(&conn, "u1", &bot_a, &a, &sample_lesson("t", &"T".repeat(MAX_LESSON_TITLE + 1), "S")),
            Err(BotError::Invalid(_))
        ));
        assert!(matches!(
            create_lesson(&conn, "u1", &bot_a, &a, &sample_lesson("t", "T", &"S".repeat(MAX_LESSON_SUMMARY + 1))),
            Err(BotError::Invalid(_))
        ));
        assert!(matches!(
            create_lesson(
                &conn,
                "u1",
                &bot_a,
                &a,
                &NewLesson { source_kind: Some("bogus"), ..sample_lesson("t", "T", "S") }
            ),
            Err(BotError::Invalid(_))
        ));
    }

    #[test]
    fn select_dossier_lessons_filters_ranks_and_caps_by_count_and_budget() {
        let conn = test_conn();
        let a = make_bot(&conn, "t1", "Alpha");
        let bot_a = Actor::Bot(a.clone());

        let low = create_lesson(&conn, "u1", &Actor::Owner, &a, &sample_lesson("cache", "Low scored", "Should be excluded")).unwrap();
        // Drive score below 0.2 via unhelpful feedback.
        for _ in 0..4 {
            feedback_lesson(&conn, "u1", &Actor::Owner, &a, &low.id, false, None, None).unwrap();
        }
        let high = create_lesson(&conn, "u1", &Actor::Owner, &a, &sample_lesson("deploy", "High score deploy", "Run cargo test")).unwrap();
        feedback_lesson(&conn, "u1", &Actor::Owner, &a, &high.id, true, None, None).unwrap();

        let relevant = create_lesson(
            &conn,
            "u1",
            &Actor::Owner,
            &a,
            &sample_lesson("支付退款", "退款接口幂等校验", "所有退款回调都先检查幂等键"),
        )
        .unwrap();

        let dismissed = create_lesson(&conn, "u1", &Actor::Owner, &a, &sample_lesson("支付退款", "旧退款经验", "已废弃")).unwrap();
        dismiss_lesson(&conn, "u1", &Actor::Owner, &a, &dismissed.id, None).unwrap();
        // Pending study lesson must also be excluded from dossier selection!
        let pending = create_lesson(&conn, "u1", &bot_a, &a, &sample_lesson("支付退款", "未审核经验", "不应该注入")).unwrap();
        assert_eq!(pending.status, "pending");

        let picked = select_dossier_lessons(&conn, &a, "排查支付退款幂等超时", 5, 350).unwrap();
        let ids: Vec<&str> = picked.iter().map(|l| l.id.as_str()).collect();
        assert_eq!(ids, vec![relevant.id.as_str(), high.id.as_str()]);
        assert!(!ids.contains(&low.id.as_str()));
        assert!(!ids.contains(&dismissed.id.as_str()));
        assert!(!ids.contains(&pending.id.as_str()));

        // Strict max_items and tiny budget caps.
        assert_eq!(select_dossier_lessons(&conn, &a, "", 1, 350).unwrap().len(), 1);
        assert!(select_dossier_lessons(&conn, &a, "", 5, 5).unwrap().is_empty());
    }

    #[test]
    fn record_work_item_outcome_matches_top_3_ascii_and_cjk_lessons() {
        let conn = test_conn();
        let a = make_bot(&conn, "t1", "Alpha");
        let bot_a = Actor::Bot(a.clone());

        let l1 = create_lesson(&conn, "u1", &Actor::Owner, &a, &sample_lesson("sqlite", "SQLite migration safety", "Always check columns")).unwrap();
        let l2 = create_lesson(&conn, "u1", &Actor::Owner, &a, &sample_lesson("sqlite", "SQLite busy timeout", "Set 5000ms")).unwrap();
        let l3 = create_lesson(&conn, "u1", &Actor::Owner, &a, &sample_lesson("迁移", "数据库迁移加索引", "避免全表扫描")).unwrap();
        let l4 = create_lesson(&conn, "u1", &Actor::Owner, &a, &sample_lesson("sqlite", "SQLite WAL checkpoint", "Keep wal bounded")).unwrap();
        let unrelated = create_lesson(&conn, "u1", &Actor::Owner, &a, &sample_lesson("css", "Button border radius", "Use 8px")).unwrap();

        // Matches 4 lessons (l1..l4), must cap at top 3.
        let hit_count = record_work_item_outcome(
            &conn,
            &a,
            "ODK-99",
            "Fix SQLite 数据库迁移 lock timeout",
            "Verify sqlite migration safety and busy timeout",
            true,
            "merged cleanly",
        )
        .unwrap();
        assert_eq!(hit_count, 3);

        let d_unrel = get_lesson(&conn, "u1", &bot_a, &a, &unrelated.id).unwrap();
        assert_eq!(d_unrel.lesson.helpful_count, 0);
        assert_eq!(d_unrel.lesson.unhelpful_count, 0);

        let d1 = get_lesson(&conn, "u1", &bot_a, &a, &l1.id).unwrap();
        assert_eq!(d1.lesson.helpful_count, 1);
        assert!(d1.events.iter().any(|e| e.kind == "work_item_accepted" && e.ref_id.as_deref() == Some("ODK-99")));

        // Rejection increments unhelpful_count and logs work_item_rejected.
        let rej = record_work_item_outcome(
            &conn,
            &a,
            "ODK-100",
            "数据库迁移漏了索引",
            "",
            false,
            "missing index on bot_id",
        )
        .unwrap();
        assert_eq!(rej, 1);
        let d3 = get_lesson(&conn, "u1", &bot_a, &a, &l3.id).unwrap();
        assert_eq!(d3.lesson.unhelpful_count, 1);
        assert!(d3.events.iter().any(|e| e.kind == "work_item_rejected" && e.ref_id.as_deref() == Some("ODK-100")));
        let _ = (l2, l4);
    }
}
