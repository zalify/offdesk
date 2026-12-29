//! Bot routines: scheduled work for a Bot (`remind`, `patrol`, `tidy`, `study`).
//!
//! Schedules are `daily` at HH:MM local (optionally only on some weekdays) or `every_hours` N
//! (anchored at local midnight, restarting every local day). "Local" is a fixed UTC offset
//! stored with the routine (`utc_offset_minutes`); the hub has no timezone database, so
//! daylight-saving changes are not followed in V1 (edit the routine to move it).
//!
//! A *slot* is the scheduled minute as unix seconds (UTC). `bot_routine_runs` has
//! `UNIQUE(routine_id, slot)`, so inserting the row is the claim: a lost race means somebody
//! else already ran (or missed) that slot. Each tick looks only at the latest due slot of a
//! routine: within the grace window it is run, older it is recorded `missed`; older slots are
//! never back-filled. A routine only considers slots at or after `armed_at`, which is reset
//! on create, schedule changes and re-enable, so editing or resuming a routine never fires a
//! catch-up for a time that passed while it was off.
//!
//! Only the owner writes routines; a Bot may read its own. Weekday bit 0 is Monday.

use offdesk_protocol::RoutineMode;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::bot_dossier::build_dossier_about;
use super::bot_messages;
use super::bot_study;
use super::bot_tidy;
use super::bot_text::{check_len, clean_text};
use super::failure_taxonomy::{self, FailureScope};
use super::now_ms;
use super::terminal_bots::{get_bot, Actor, BotError, TerminalBotRow};
use super::terminal_sessions;

pub const KINDS: &[&str] = &["remind", "patrol", "tidy", "study"];
pub const MAX_NAME: usize = 60;
pub const MAX_PROMPT: usize = 4_000;
/// Reminder prompts can be multi-line structured prompts (same cap as `MAX_PROMPT`).
pub const MAX_REMIND_PROMPT: usize = 4_000;
pub const MAX_ROUTINES_PER_BOT: i64 = 20;
pub const DEFAULT_GRACE_MINUTES: i64 = 120;
pub const MAX_GRACE_MINUTES: i64 = 24 * 60;
pub const ALL_WEEKDAYS: i64 = 0b111_1111;
/// Runs listed for a routine.
pub const RUN_HISTORY: i64 = 20;
const MAX_UTC_OFFSET_MINUTES: i64 = 14 * 60;
/// A patrol or tidy run the node has not answered within this long (its own limit is 10
/// minutes) is failed by the hub, so a node that never replies cannot leave a run `running`.
pub const STALE_RUN_MS: i64 = 11 * 60 * 1000;
/// `last_result` keeps only the start of a long patrol answer; the run row has all of it.
const LAST_RESULT_CHARS: usize = 300;
/// Default consecutive failed runs before the circuit breaker auto-pauses a routine (Ch 30).
pub const DEFAULT_FAILURE_TRIP: i64 = 3;
/// Default rolling-24h cap on unattended LLM runs (`patrol`/`study`/`tidy`) per Bot (Ch 30).
pub const DEFAULT_MAX_UNATTENDED_RUNS_24H: i64 = 48;
/// Environment variable overriding `DEFAULT_FAILURE_TRIP`.
pub const ENV_ROUTINE_FAILURE_TRIP: &str = "OFFDESK_ROUTINE_FAILURE_TRIP";
/// Environment variable overriding `DEFAULT_MAX_UNATTENDED_RUNS_24H`.
pub const ENV_ROUTINE_MAX_RUNS_24H: &str = "OFFDESK_ROUTINE_MAX_RUNS_24H";
const ROLLING_24H_MS: i64 = 86_400_000;

/// Runtime safety limits for unattended routines (circuit breaker + rolling-24h budget).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RoutineGuardConfig {
    pub failure_trip: i64,
    pub max_unattended_runs_24h: i64,
}

impl Default for RoutineGuardConfig {
    fn default() -> Self {
        Self {
            failure_trip: DEFAULT_FAILURE_TRIP,
            max_unattended_runs_24h: DEFAULT_MAX_UNATTENDED_RUNS_24H,
        }
    }
}

/// Parse a positive `i64` env override, falling back to `default` when unset, non-numeric, or <= 0.
pub fn parse_positive_i64_env(raw: Option<&str>, default: i64) -> i64 {
    raw.and_then(|s| s.trim().parse::<i64>().ok())
        .filter(|&v| v > 0)
        .unwrap_or(default)
}

impl RoutineGuardConfig {
    pub fn from_env() -> Self {
        Self {
            failure_trip: parse_positive_i64_env(
                std::env::var(ENV_ROUTINE_FAILURE_TRIP).ok().as_deref(),
                DEFAULT_FAILURE_TRIP,
            ),
            max_unattended_runs_24h: parse_positive_i64_env(
                std::env::var(ENV_ROUTINE_MAX_RUNS_24H).ok().as_deref(),
                DEFAULT_MAX_UNATTENDED_RUNS_24H,
            ),
        }
    }
}

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bot_routines (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            bot_id TEXT NOT NULL REFERENCES terminal_bots(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            schedule_kind TEXT NOT NULL, -- daily|every_hours|every_minutes
            at_minute INTEGER NOT NULL DEFAULT 0, -- daily: minutes after local midnight (0..1439)
            weekdays INTEGER NOT NULL DEFAULT 127, -- daily: bit 0 = Monday .. bit 6 = Sunday
            every_hours INTEGER NOT NULL DEFAULT 0, -- every_hours: 1..=24
            every_minutes INTEGER NOT NULL DEFAULT 0, -- every_minutes: 1..=1440
            utc_offset_minutes INTEGER NOT NULL DEFAULT 0,
            kind TEXT NOT NULL, -- remind|patrol|tidy
            prompt TEXT NOT NULL DEFAULT '',
            enabled INTEGER NOT NULL DEFAULT 1,
            grace_minutes INTEGER NOT NULL DEFAULT 120,
            armed_at INTEGER NOT NULL, -- ms; slots before this never run
            last_run_at INTEGER,
            last_result TEXT,
            missed_count INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_bot_routines_bot ON bot_routines(bot_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_bot_routines_due ON bot_routines(enabled) WHERE enabled = 1;

        CREATE TABLE IF NOT EXISTS bot_routine_runs (
            id TEXT PRIMARY KEY,
            routine_id TEXT NOT NULL REFERENCES bot_routines(id) ON DELETE CASCADE,
            slot INTEGER NOT NULL, -- unix seconds of the scheduled UTC minute
            status TEXT NOT NULL, -- running|done|failed|missed|skipped
            started_at INTEGER NOT NULL,
            finished_at INTEGER,
            result TEXT,
            UNIQUE(routine_id, slot)
        );
        CREATE INDEX IF NOT EXISTS idx_bot_routine_runs_routine ON bot_routine_runs(routine_id, slot DESC);
        ",
    )?;
    if !super::column_exists(conn, "bot_routines", "every_minutes")? {
        conn.execute(
            "ALTER TABLE bot_routines ADD COLUMN every_minutes INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    if !super::column_exists(conn, "bot_routines", "consecutive_failures")? {
        conn.execute(
            "ALTER TABLE bot_routines ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    if !super::column_exists(conn, "bot_routines", "paused_reason")? {
        conn.execute(
            "ALTER TABLE bot_routines ADD COLUMN paused_reason TEXT",
            [],
        )?;
    }
    for col in [
        "failure_origin",
        "failure_scope",
        "failure_recoverability",
        "failure_code",
    ] {
        if !super::column_exists(conn, "bot_routine_runs", col)? {
            conn.execute(
                &format!("ALTER TABLE bot_routine_runs ADD COLUMN {col} TEXT"),
                [],
            )?;
        }
    }
    failure_taxonomy::init_schema(conn)?;
    Ok(())
}

// --- schedule ----------------------------------------------------------------------------

/// What `latest_due_slot` needs to know about a routine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Schedule {
    pub every_hours: bool,
    /// `every_minutes`: the interval, 1..=1440 (when > 0, takes precedence over daily/every_hours).
    pub every_minutes: i64,
    /// Daily: minutes after local midnight.
    pub at_minute: i64,
    /// Daily: bit 0 = Monday .. bit 6 = Sunday.
    pub weekdays: i64,
    /// `every_hours`: the interval, 1..=24.
    pub hours: i64,
    pub utc_offset_minutes: i64,
    /// Slots before this (unix seconds) are never returned.
    pub anchor_secs: i64,
}

/// The most recent scheduled time at or before `now_secs` (unix seconds) that is not before
/// the routine's anchor. `None` when there is none yet.
pub fn latest_due_slot(s: &Schedule, now_secs: i64) -> Option<i64> {
    let offset = s.utc_offset_minutes * 60;
    let local_now = now_secs + offset;
    let local_day = local_now.div_euclid(86_400);
    let slot_local = if s.every_minutes > 0 {
        let step = s.every_minutes.clamp(1, 1_440) * 60;
        let second_of_day = local_now.rem_euclid(86_400);
        local_day * 86_400 + second_of_day / step * step
    } else if s.every_hours {
        let step = s.hours.clamp(1, 24) * 3_600;
        let second_of_day = local_now.rem_euclid(86_400);
        local_day * 86_400 + second_of_day / step * step
    } else {
        // 1970-01-01 was a Thursday, so Monday-based weekday = (day + 3) mod 7.
        (0..=7).find_map(|back| {
            let day = local_day - back;
            let weekday = (day + 3).rem_euclid(7);
            if s.weekdays & (1 << weekday) == 0 {
                return None;
            }
            let at = day * 86_400 + s.at_minute * 60;
            (at <= local_now).then_some(at)
        })?
    };
    let slot = slot_local - offset;
    (slot >= s.anchor_secs).then_some(slot)
}

/// `HH:MM` to minutes after midnight.
pub fn parse_at(text: &str) -> Result<i64, String> {
    let bad = || format!("`{}` is not a time of day, use HH:MM (00:00 to 23:59)", text.trim());
    let (h, m) = text.trim().split_once(':').ok_or_else(bad)?;
    let digits = |s: &str| !s.is_empty() && s.len() <= 2 && s.chars().all(|c| c.is_ascii_digit());
    if !digits(h) || m.len() != 2 || !digits(m) {
        return Err(bad());
    }
    let (h, m): (i64, i64) = (h.parse().map_err(|_| bad())?, m.parse().map_err(|_| bad())?);
    if h > 23 || m > 59 {
        return Err(bad());
    }
    Ok(h * 60 + m)
}

fn weekday_mask(days: &[i64]) -> Result<i64, String> {
    if days.is_empty() {
        return Err("weekdays must not be empty (omit it for every day)".into());
    }
    let mut mask = 0;
    for &d in days {
        if !(0..=6).contains(&d) {
            return Err(format!("weekday {d} is out of range (0 = Monday .. 6 = Sunday)"));
        }
        mask |= 1 << d;
    }
    Ok(mask)
}

fn mask_days(mask: i64) -> Vec<i64> {
    (0..7).filter(|d| mask & (1 << d) != 0).collect()
}

// --- rows --------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct RoutineRow {
    pub id: String,
    #[serde(skip)]
    pub user_id: String,
    pub bot_id: String,
    pub name: String,
    /// `daily`, `every_hours`, or `every_minutes`.
    pub schedule_kind: String,
    /// Daily: minutes after local midnight.
    pub at_minute: i64,
    /// Daily: weekday numbers, 0 = Monday .. 6 = Sunday (all seven when every day).
    pub weekdays: Vec<i64>,
    #[serde(skip)]
    pub weekday_mask: i64,
    pub every_hours: i64,
    pub every_minutes: i64,
    pub utc_offset_minutes: i64,
    pub kind: String,
    pub prompt: String,
    pub enabled: bool,
    pub grace_minutes: i64,
    #[serde(skip)]
    pub armed_at: i64,
    pub last_run_at: Option<i64>,
    pub last_result: Option<String>,
    pub missed_count: i64,
    pub consecutive_failures: i64,
    pub paused_reason: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

impl RoutineRow {
    pub fn schedule(&self) -> Schedule {
        Schedule {
            every_hours: self.schedule_kind == "every_hours",
            every_minutes: if self.schedule_kind == "every_minutes" {
                self.every_minutes
            } else {
                0
            },
            at_minute: self.at_minute,
            weekdays: self.weekday_mask,
            hours: self.every_hours,
            utc_offset_minutes: self.utc_offset_minutes,
            anchor_secs: self.armed_at.div_euclid(1000),
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct RunRow {
    pub id: String,
    pub routine_id: String,
    pub slot: i64,
    pub status: String,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub result: Option<String>,
    pub failure_origin: Option<String>,
    pub failure_scope: Option<String>,
    pub failure_recoverability: Option<String>,
    pub failure_code: Option<String>,
}

/// Alias matching the canonical taxonomy / mise terminology.
pub type RoutineRunRow = RunRow;

const RUN_COLUMNS: &str = "id, routine_id, slot, status, started_at, finished_at, result, \
     failure_origin, failure_scope, failure_recoverability, failure_code";

const COLUMNS: &str = "id, user_id, bot_id, name, schedule_kind, at_minute, weekdays, every_hours, utc_offset_minutes, \
     kind, prompt, enabled, grace_minutes, armed_at, last_run_at, last_result, missed_count, created_at, updated_at, every_minutes, \
     consecutive_failures, paused_reason";

fn routine_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<RoutineRow> {
    let mask: i64 = row.get(6)?;
    Ok(RoutineRow {
        id: row.get(0)?,
        user_id: row.get(1)?,
        bot_id: row.get(2)?,
        name: row.get(3)?,
        schedule_kind: row.get(4)?,
        at_minute: row.get(5)?,
        weekdays: mask_days(mask),
        weekday_mask: mask,
        every_hours: row.get(7)?,
        every_minutes: row.get(19)?,
        utc_offset_minutes: row.get(8)?,
        kind: row.get(9)?,
        prompt: row.get(10)?,
        enabled: row.get::<_, i64>(11)? != 0,
        grace_minutes: row.get(12)?,
        armed_at: row.get(13)?,
        last_run_at: row.get(14)?,
        last_result: row.get(15)?,
        missed_count: row.get(16)?,
        consecutive_failures: row.get(20)?,
        paused_reason: row.get(21)?,
        created_at: row.get(17)?,
        updated_at: row.get(18)?,
    })
}

fn run_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<RunRow> {
    Ok(RunRow {
        id: row.get(0)?,
        routine_id: row.get(1)?,
        slot: row.get(2)?,
        status: row.get(3)?,
        started_at: row.get(4)?,
        finished_at: row.get(5)?,
        result: row.get(6)?,
        failure_origin: row.get(7)?,
        failure_scope: row.get(8)?,
        failure_recoverability: row.get(9)?,
        failure_code: row.get(10)?,
    })
}

fn find_routine(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<Option<RoutineRow>> {
    conn.query_row(
        &format!("SELECT {COLUMNS} FROM bot_routines WHERE id = ?1 AND user_id = ?2"),
        params![id, user_id],
        routine_row,
    )
    .optional()
}

fn require_routine(conn: &Connection, user_id: &str, id: &str) -> Result<RoutineRow, BotError> {
    find_routine(conn, user_id, id)?.ok_or_else(|| BotError::NotFound("routine not found".into()))
}

/// Owner: any routine of any kind. Bot: only its own `remind` routines (never another
/// Bot's, and never headless `patrol`/`tidy`/`study` jobs).
fn require_manage(actor: &Actor, bot_id: &str, kind: &str) -> Result<(), BotError> {
    match actor {
        Actor::Owner => Ok(()),
        Actor::Bot(own) if own == bot_id && kind == "remind" => Ok(()),
        Actor::Bot(own) if own != bot_id => {
            Err(BotError::Forbidden("a Bot can only manage its own routines".into()))
        }
        Actor::Bot(_) => {
            Err(BotError::Forbidden("a Bot can only manage its own `remind` routines".into()))
        }
        Actor::System => Err(BotError::Forbidden("only the owner can change routines".into())),
    }
}

/// Owner: any routine of theirs. Bot: only its own Bot's.
fn require_read(actor: &Actor, bot_id: &str) -> Result<(), BotError> {
    match actor {
        Actor::Bot(own) if own != bot_id => Err(BotError::Forbidden("a Bot can only read its own routines".into())),
        _ => Ok(()),
    }
}

// --- input -------------------------------------------------------------------------------

#[derive(Debug, Clone, Default, Deserialize)]
pub struct RoutineInput {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub kind: String,
    /// `daily`, `every_hours`, or `every_minutes`.
    #[serde(default)]
    pub schedule_kind: String,
    /// Daily: `HH:MM` local time.
    #[serde(default)]
    pub at: Option<String>,
    /// Daily: 0 = Monday .. 6 = Sunday; omit for every day.
    #[serde(default)]
    pub weekdays: Option<Vec<i64>>,
    #[serde(default)]
    pub every_hours: Option<i64>,
    #[serde(default)]
    pub every_minutes: Option<i64>,
    #[serde(default)]
    pub utc_offset_minutes: i64,
    #[serde(default)]
    pub prompt: String,
    #[serde(default)]
    pub grace_minutes: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct RoutinePatch {
    pub name: Option<String>,
    pub kind: Option<String>,
    pub schedule_kind: Option<String>,
    pub at: Option<String>,
    pub weekdays: Option<Vec<i64>>,
    pub every_hours: Option<i64>,
    pub every_minutes: Option<i64>,
    pub utc_offset_minutes: Option<i64>,
    pub prompt: Option<String>,
    pub grace_minutes: Option<i64>,
    pub enabled: Option<bool>,
}

/// The validated, storable shape of a routine's editable fields.
struct Fields {
    name: String,
    kind: String,
    schedule_kind: String,
    at_minute: i64,
    weekday_mask: i64,
    every_hours: i64,
    every_minutes: i64,
    utc_offset_minutes: i64,
    prompt: String,
    grace_minutes: i64,
}

fn invalid<T>(msg: impl Into<String>) -> Result<T, BotError> {
    Err(BotError::Invalid(msg.into()))
}

fn validate(input: &RoutineInput) -> Result<Fields, BotError> {
    let name = clean_text(&input.name, false);
    if name.is_empty() {
        return invalid("name must not be empty");
    }
    check_len("name", &name, MAX_NAME).map_err(BotError::Invalid)?;
    let kind = input.kind.trim().to_string();
    if !KINDS.contains(&kind.as_str()) {
        return invalid(format!("kind must be one of {}", KINDS.join(", ")));
    }
    let prompt = clean_text(&input.prompt, true);
    if kind != "tidy" && prompt.is_empty() {
        return invalid(format!("a {kind} routine needs a prompt"));
    }
    let max_prompt = if kind == "remind" { MAX_REMIND_PROMPT } else { MAX_PROMPT };
    check_len("prompt", &prompt, max_prompt).map_err(BotError::Invalid)?;
    if !(-MAX_UTC_OFFSET_MINUTES..=MAX_UTC_OFFSET_MINUTES).contains(&input.utc_offset_minutes) {
        return invalid("utc_offset_minutes must be between -840 and 840");
    }
    let grace_minutes = input.grace_minutes.unwrap_or(DEFAULT_GRACE_MINUTES);
    if !(1..=MAX_GRACE_MINUTES).contains(&grace_minutes) {
        return invalid(format!("grace_minutes must be between 1 and {MAX_GRACE_MINUTES}"));
    }
    let (mut at_minute, mut weekday_mask, mut every_hours, mut every_minutes) = (0, ALL_WEEKDAYS, 0, 0);
    match input.schedule_kind.trim() {
        "daily" => {
            let at = input.at.as_deref().ok_or_else(|| BotError::Invalid("a daily routine needs `at` (HH:MM)".into()))?;
            at_minute = parse_at(at).map_err(BotError::Invalid)?;
            if let Some(days) = &input.weekdays {
                weekday_mask = weekday_mask_of(days)?;
            }
        }
        "every_hours" => {
            let n = input.every_hours.ok_or_else(|| BotError::Invalid("an every_hours routine needs `every_hours`".into()))?;
            if !(1..=24).contains(&n) {
                return invalid("every_hours must be between 1 and 24");
            }
            every_hours = n;
        }
        "every_minutes" => {
            let n = input.every_minutes.ok_or_else(|| BotError::Invalid("an every_minutes routine needs `every_minutes`".into()))?;
            if !(1..=1_440).contains(&n) {
                return invalid("every_minutes must be between 1 and 1440");
            }
            every_minutes = n;
        }
        _ => return invalid("schedule_kind must be `daily`, `every_hours`, or `every_minutes`"),
    }
    Ok(Fields {
        name,
        kind,
        schedule_kind: input.schedule_kind.trim().to_string(),
        at_minute,
        weekday_mask,
        every_hours,
        every_minutes,
        utc_offset_minutes: input.utc_offset_minutes,
        prompt,
        grace_minutes,
    })
}

fn weekday_mask_of(days: &[i64]) -> Result<i64, BotError> {
    weekday_mask(days).map_err(BotError::Invalid)
}

fn fmt_at(minute: i64) -> String {
    format!("{:02}:{:02}", minute / 60, minute % 60)
}

/// The routine as an input again (so a patch is validated by the same rules as a create).
fn input_of(r: &RoutineRow) -> RoutineInput {
    RoutineInput {
        name: r.name.clone(),
        kind: r.kind.clone(),
        schedule_kind: r.schedule_kind.clone(),
        at: (r.schedule_kind == "daily").then(|| fmt_at(r.at_minute)),
        weekdays: (r.schedule_kind == "daily").then(|| r.weekdays.clone()),
        every_hours: (r.schedule_kind == "every_hours").then_some(r.every_hours),
        every_minutes: (r.schedule_kind == "every_minutes").then_some(r.every_minutes),
        utc_offset_minutes: r.utc_offset_minutes,
        prompt: r.prompt.clone(),
        grace_minutes: Some(r.grace_minutes),
    }
}

// --- owner / Bot operations --------------------------------------------------------------

fn require_bot(conn: &Connection, user_id: &str, bot_id: &str) -> Result<(), BotError> {
    get_bot(conn, user_id, bot_id)?.map(|_| ()).ok_or_else(|| BotError::NotFound("bot not found".into()))
}

pub fn list_routines(conn: &Connection, user_id: &str, actor: &Actor, bot_id: &str) -> Result<Vec<RoutineRow>, BotError> {
    require_bot(conn, user_id, bot_id)?;
    require_read(actor, bot_id)?;
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM bot_routines WHERE user_id = ?1 AND bot_id = ?2 ORDER BY created_at, id"
    ))?;
    let rows = stmt.query_map(params![user_id, bot_id], routine_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn create_routine(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    bot_id: &str,
    input: &RoutineInput,
) -> Result<RoutineRow, BotError> {
    let Some(bot) = get_bot(conn, user_id, bot_id)? else {
        return Err(BotError::NotFound("bot not found".into()));
    };
    require_manage(actor, bot_id, input.kind.trim())?;
    if bot.archived_at.is_some() {
        return invalid("that Bot is archived");
    }
    let f = validate(input)?;
    let count: i64 =
        conn.query_row("SELECT COUNT(*) FROM bot_routines WHERE bot_id = ?1", params![bot_id], |r| r.get(0))?;
    if count >= MAX_ROUTINES_PER_BOT {
        return Err(BotError::Conflict(format!("a Bot can have at most {MAX_ROUTINES_PER_BOT} routines")));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    conn.execute(
        "INSERT INTO bot_routines
            (id, user_id, bot_id, name, schedule_kind, at_minute, weekdays, every_hours, every_minutes, utc_offset_minutes,
             kind, prompt, enabled, grace_minutes, armed_at, missed_count, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 1, ?13, ?14, 0, ?14, ?14)",
        params![
            id,
            user_id,
            bot_id,
            f.name,
            f.schedule_kind,
            f.at_minute,
            f.weekday_mask,
            f.every_hours,
            f.every_minutes,
            f.utc_offset_minutes,
            f.kind,
            f.prompt,
            f.grace_minutes,
            now
        ],
    )?;
    require_routine(conn, user_id, &id)
}

pub fn get_routine(conn: &Connection, user_id: &str, actor: &Actor, id: &str) -> Result<RoutineRow, BotError> {
    let routine = require_routine(conn, user_id, id)?;
    require_read(actor, &routine.bot_id)?;
    Ok(routine)
}

pub fn update_routine(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id: &str,
    patch: &RoutinePatch,
) -> Result<RoutineRow, BotError> {
    let current = require_routine(conn, user_id, id)?;
    require_manage(actor, &current.bot_id, &current.kind)?;
    let mut input = input_of(&current);
    if let Some(v) = &patch.name {
        input.name = v.clone();
    }
    if let Some(v) = &patch.kind {
        input.kind = v.clone();
    }
    require_manage(actor, &current.bot_id, input.kind.trim())?;
    if let Some(v) = &patch.schedule_kind {
        input.schedule_kind = v.clone();
    }
    if let Some(v) = &patch.at {
        input.at = Some(v.clone());
    }
    if let Some(v) = &patch.weekdays {
        input.weekdays = Some(v.clone());
    }
    if let Some(v) = patch.every_hours {
        input.every_hours = Some(v);
    }
    if let Some(v) = patch.every_minutes {
        input.every_minutes = Some(v);
    }
    if let Some(v) = patch.utc_offset_minutes {
        input.utc_offset_minutes = v;
    }
    if let Some(v) = &patch.prompt {
        input.prompt = v.clone();
    }
    if let Some(v) = patch.grace_minutes {
        input.grace_minutes = Some(v);
    }
    let f = validate(&input)?;
    let enabled = patch.enabled.unwrap_or(current.enabled);
    let schedule_changed = f.schedule_kind != current.schedule_kind
        || f.at_minute != current.at_minute
        || f.weekday_mask != current.weekday_mask
        || f.every_hours != current.every_hours
        || f.every_minutes != current.every_minutes
        || f.utc_offset_minutes != current.utc_offset_minutes;
    let rearm = schedule_changed || (enabled && !current.enabled);
    let reset_breaker = enabled && !current.enabled;
    let now = now_ms();
    conn.execute(
        "UPDATE bot_routines SET name = ?2, schedule_kind = ?3, at_minute = ?4, weekdays = ?5, every_hours = ?6,
                every_minutes = ?7, utc_offset_minutes = ?8, kind = ?9, prompt = ?10, grace_minutes = ?11, enabled = ?12,
                armed_at = CASE WHEN ?13 THEN ?14 ELSE armed_at END,
                consecutive_failures = CASE WHEN ?15 THEN 0 ELSE consecutive_failures END,
                paused_reason = CASE WHEN ?15 THEN NULL ELSE paused_reason END,
                updated_at = ?14
         WHERE id = ?1",
        params![
            id,
            f.name,
            f.schedule_kind,
            f.at_minute,
            f.weekday_mask,
            f.every_hours,
            f.every_minutes,
            f.utc_offset_minutes,
            f.kind,
            f.prompt,
            f.grace_minutes,
            enabled as i64,
            rearm,
            now,
            reset_breaker
        ],
    )?;
    require_routine(conn, user_id, id)
}

pub fn delete_routine(conn: &Connection, user_id: &str, actor: &Actor, id: &str) -> Result<(), BotError> {
    let current = require_routine(conn, user_id, id)?;
    require_manage(actor, &current.bot_id, &current.kind)?;
    conn.execute("DELETE FROM bot_routines WHERE id = ?1", params![id])?;
    Ok(())
}

/// One run by id (no actor check: the caller just created it).
pub fn get_run(conn: &Connection, run_id: &str) -> rusqlite::Result<Option<RunRow>> {
    conn.query_row(
        &format!("SELECT {RUN_COLUMNS} FROM bot_routine_runs WHERE id = ?1"),
        params![run_id],
        run_row,
    )
    .optional()
}

/// The latest runs of a routine, newest slot first.
pub fn list_runs(conn: &Connection, user_id: &str, actor: &Actor, id: &str) -> Result<Vec<RunRow>, BotError> {
    get_routine(conn, user_id, actor, id)?;
    let mut stmt = conn.prepare(&format!(
        "SELECT {RUN_COLUMNS}
         FROM bot_routine_runs WHERE routine_id = ?1 ORDER BY slot DESC LIMIT ?2"
    ))?;
    let rows = stmt.query_map(params![id, RUN_HISTORY], run_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

// --- scheduler ---------------------------------------------------------------------------

/// What one tick (or a "run now") did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct TickReport {
    pub done: usize,
    pub failed: usize,
    pub missed: usize,
    /// Reminder lines queued for delivery (the caller may try to deliver them at once).
    pub queued_notices: usize,
    /// Patrol and tidy runs that were claimed and still have to be sent to their node.
    pub jobs: Vec<RoutineJob>,
}

/// A patrol, tidy, or study run to send to the Bot's machine. The run row is already
/// `running`; the caller sends this, and fails the run (`complete_run`) when it cannot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoutineJob {
    pub run_id: String,
    pub machine_id: String,
    pub terminal_id: String,
    pub cwd: String,
    pub prompt: String,
    pub mode: RoutineMode,
}

/// What `execute` did with a claimed slot.
enum Outcome {
    /// Finished at once: `(status, result, whether a reminder line was queued)`.
    Finished(&'static str, String, bool),
    /// Waiting for the node's answer.
    Dispatched(RoutineJob),
}

/// Count unattended LLM routine runs (`patrol`, `study`, `tidy`) for `bot_id` in the
/// rolling 24h window ending at `now`, optionally excluding one `run_id`.
pub fn unattended_runs_in_24h(
    conn: &Connection,
    bot_id: &str,
    now: i64,
) -> rusqlite::Result<i64> {
    unattended_runs_in_24h_excluding(conn, bot_id, now, "")
}

fn unattended_runs_in_24h_excluding(
    conn: &Connection,
    bot_id: &str,
    now: i64,
    exclude_run_id: &str,
) -> rusqlite::Result<i64> {
    let since = now - ROLLING_24H_MS;
    conn.query_row(
        "SELECT COUNT(*) FROM bot_routine_runs rr
         JOIN bot_routines r ON r.id = rr.routine_id
         WHERE r.bot_id = ?1
           AND r.kind IN ('patrol', 'study', 'tidy')
           AND rr.status IN ('running', 'done', 'failed')
           AND rr.started_at >= ?2
           AND rr.id != ?3",
        params![bot_id, since, exclude_run_id],
        |r| r.get(0),
    )
}

/// Run one claimed slot. `remind` queues a line and is done; `patrol`, `tidy`, and `study`
/// are handed to the node (`Outcome::Dispatched`) and finish in `complete_run` when its
/// answer comes back. Atomic rolling-24h unattended budget and deterministic tidy expiry
/// are enforced here inside the claim transaction.
fn execute(
    conn: &Connection,
    routine: &RoutineRow,
    run_id: &str,
    now: i64,
    config: RoutineGuardConfig,
) -> rusqlite::Result<Outcome> {
    match routine.kind.as_str() {
        "remind" => {
            let prefix = format!("[Offdesk] 定时提醒「{}」：", routine.name);
            if routine.schedule_kind == "every_minutes"
                && bot_messages::has_pending_notice_with_prefix(conn, &routine.bot_id, &prefix)?
            {
                return Ok(Outcome::Finished(
                    "skipped",
                    "上一次提醒尚未送达，跳过重复排队".into(),
                    false,
                ));
            }
            let line = format!("{prefix}{}", routine.prompt);
            if bot_messages::queue_line_notice(conn, &routine.user_id, &routine.bot_id, &line)? {
                Ok(Outcome::Finished("done", "queued".into(), true))
            } else {
                Ok(Outcome::Finished("failed", "the Bot is archived or gone, nothing was queued".into(), false))
            }
        }
        kind => {
            let failed = |why: &str| Ok(Outcome::Finished("failed", why.to_string(), false));
            let Some(bot) = get_bot(conn, &routine.user_id, &routine.bot_id)?.filter(|b| b.archived_at.is_none()) else {
                return failed("the Bot is archived or gone, nothing was run");
            };
            let cwd = match terminal_sessions::find_by_id(conn, &bot.terminal_id)? {
                // Headless patrol/tidy/study runs on the node using cwd; accept hibernated
                // terminals (`hibernated_at IS NOT NULL`) without waking their PTY.
                Some(t) if t.destroyed_at.is_none() || t.hibernated_at.is_some() => t.cwd,
                _ => match bot
                    .structured_session_id
                    .as_deref()
                    .filter(|_| bot.runtime_mode == "structured")
                    .and_then(|sid| {
                        crate::db::agent_sessions::find_session(conn, sid)
                            .ok()
                            .flatten()
                    })
                    .filter(|s| !s.cwd.trim().is_empty())
                {
                    Some(s) => s.cwd,
                    None => {
                        return failed(
                            "the Bot's terminal is gone, so there is no directory to run in",
                        );
                    }
                },
            };

            // For `tidy`, always execute deterministic expiry (`valid_until < now`) safely in
            // pure code first (0 tokens) before deciding whether an LLM proposal pass is needed.
            let mut expired_note: Option<String> = None;
            let (mode, prompt) = match kind {
                "tidy" => {
                    let expiry = bot_tidy::expire_due_memories_in_tx(conn, &bot.id, now)?;
                    if expiry.expired_count > 0 {
                        expired_note = Some(format!("已自动清理 {} 条到期记忆", expiry.expired_count));
                    }
                    match bot_tidy::tidy_prompt_at(conn, &bot, now)? {
                        Some(prompt) => (RoutineMode::Tidy, prompt),
                        None => {
                            let msg = match expired_note {
                                Some(note) => format!("{note}；其余记忆无需整理"),
                                None => "没有记忆，无需整理".to_string(),
                            };
                            return Ok(Outcome::Finished("done", msg, false));
                        }
                    }
                }
                "study" => {
                    let since = now - ROLLING_24H_MS;
                    let count: i64 = conn.query_row(
                        "SELECT COUNT(*) FROM bot_routine_runs rr
                         JOIN bot_routines r ON r.id = rr.routine_id
                         WHERE r.bot_id = ?1
                           AND r.kind = 'study'
                           AND rr.status IN ('running', 'done', 'failed')
                           AND rr.started_at >= ?2
                           AND rr.id != ?3",
                        params![routine.bot_id, since, run_id],
                        |r| r.get(0),
                    )?;
                    if count >= bot_study::MAX_STUDY_RUNS_PER_DAY {
                        return Ok(Outcome::Finished(
                            "skipped",
                            format!(
                                "今日自主学习次数已达上限（{} 次/24h）",
                                bot_study::MAX_STUDY_RUNS_PER_DAY
                            ),
                            false,
                        ));
                    }
                    (RoutineMode::Study, bot_study::study_prompt(conn, &bot, routine)?)
                }
                _ => (RoutineMode::Patrol, patrol_prompt(conn, &bot, routine)?),
            };

            // Unified rolling-24h unattended LLM budget gate (atomic inside claim transaction).
            let used_24h = unattended_runs_in_24h_excluding(conn, &routine.bot_id, now, run_id)?;
            if used_24h >= config.max_unattended_runs_24h {
                let budget_msg = format!(
                    "24小时无人值守执行次数已达上限（{}/{} 次/24h），本次跳过",
                    used_24h, config.max_unattended_runs_24h
                );
                let msg = match expired_note {
                    Some(note) => format!("{note}；{budget_msg}"),
                    None => budget_msg,
                };
                return Ok(Outcome::Finished("skipped", msg, false));
            }

            Ok(Outcome::Dispatched(RoutineJob {
                run_id: run_id.to_string(),
                machine_id: bot.machine_id,
                terminal_id: bot.terminal_id,
                cwd,
                prompt,
                mode,
            }))
        }
    }
}

/// The patrol prompt: the Bot's dossier, then the routine's own instructions.
fn patrol_prompt(conn: &Connection, bot: &TerminalBotRow, routine: &RoutineRow) -> rusqlite::Result<String> {
    let about = format!("{}\n{}", routine.name, routine.prompt);
    let dossier = build_dossier_about(conn, bot, Some(&bot.terminal_id), &about)?;
    Ok(format!(
        "{}\n\n定时巡查「{}」：\n{}\n\n这是一次无人值守的只读巡查：只读文件、不改任何东西。\
         需要人决定的事用 `offdesk ask` 提问，值得登记的事项用 `offdesk task` 记录；\
         后台巡查/整理任务中不要调用 offdesk consult。\
         最后的回答保持简短（几句话，说明查了什么、发现了什么）。",
        dossier.text, routine.name, routine.prompt
    ))
}

/// Claim `slot` for the routine (the INSERT is the lock) and run it, all in one transaction.
/// `Ok(None)` when the slot already has a run. A patrol or tidy stays `running` and comes
/// back as a job to send to the node.
fn claim_and_run(
    conn: &Connection,
    routine: &RoutineRow,
    slot: i64,
    now: i64,
    config: RoutineGuardConfig,
) -> rusqlite::Result<Option<(RunRow, bool, Option<RoutineJob>)>> {
    let tx = conn.unchecked_transaction()?;
    let run_id = uuid::Uuid::new_v4().to_string();
    let claimed = tx.execute(
        "INSERT OR IGNORE INTO bot_routine_runs (id, routine_id, slot, status, started_at)
         VALUES (?1, ?2, ?3, 'running', ?4)",
        params![run_id, routine.id, slot, now],
    )?;
    if claimed == 0 {
        return Ok(None);
    }
    let (queued, job, failed_result) = match execute(&tx, routine, &run_id, now, config)? {
        Outcome::Finished(status, result, queued) => {
            finish_run_row(&tx, &run_id, &routine.id, status, &result, now, config)?;
            let failed = if status == "failed" { Some(result) } else { None };
            (queued, None, failed)
        }
        Outcome::Dispatched(job) => {
            tx.execute("UPDATE bot_routines SET last_run_at = ?2, last_result = 'running' WHERE id = ?1", params![routine.id, now])?;
            (false, Some(job), None)
        }
    };
    let run = tx.query_row(
        &format!("SELECT {RUN_COLUMNS} FROM bot_routine_runs WHERE id = ?1"),
        params![run_id],
        run_row,
    )?;
    tx.commit()?;
    if let Some(reason) = failed_result {
        record_routine_failure_improvement(conn, routine, &run_id, &reason);
    }
    Ok(Some((run, queued, job)))
}

/// Store a run's final status, result, and canonical failure taxonomy (when failed), mirror
/// it on the routine, update consecutive-failure deduplicated incidents, and enforce the
/// consecutive-failure circuit breaker (auto-pausing when consecutive failures hit threshold).
fn finish_run_row(
    conn: &Connection,
    run_id: &str,
    routine_id: &str,
    status: &str,
    result: &str,
    now: i64,
    config: RoutineGuardConfig,
) -> rusqlite::Result<()> {
    let classification = if status == "failed" {
        Some(failure_taxonomy::classify_routine_failure(
            result,
            FailureScope::Routine,
        ))
    } else {
        None
    };

    conn.execute(
        "UPDATE bot_routine_runs
         SET status = ?2,
             finished_at = ?3,
             result = ?4,
             failure_origin = ?5,
             failure_scope = ?6,
             failure_recoverability = ?7,
             failure_code = ?8
         WHERE id = ?1",
        params![
            run_id,
            status,
            now,
            result,
            classification.as_ref().map(|c| c.origin.as_str()),
            classification.as_ref().map(|c| c.scope.as_str()),
            classification.as_ref().map(|c| c.recoverability.as_str()),
            classification.as_ref().map(|c| c.code.as_str()),
        ],
    )?;
    let first_line = result.lines().next().unwrap_or("");
    let short: String = if first_line.chars().count() > LAST_RESULT_CHARS {
        format!("{}…", first_line.chars().take(LAST_RESULT_CHARS).collect::<String>())
    } else {
        first_line.to_string()
    };
    conn.execute(
        "UPDATE bot_routines SET last_run_at = ?2, last_result = ?3 WHERE id = ?1",
        params![routine_id, now, format!("{status}: {short}")],
    )?;
    if status == "done" || status == "failed" {
        failure_taxonomy::record_routine_run_outcome(
            conn,
            routine_id,
            run_id,
            status,
            result,
            classification.as_ref(),
            now,
        )?;
    }
    if status == "done" {
        conn.execute(
            "UPDATE bot_routines SET consecutive_failures = 0 WHERE id = ?1",
            params![routine_id],
        )?;
    } else if status == "failed" {
        let prev: i64 = conn
            .query_row(
                "SELECT consecutive_failures FROM bot_routines WHERE id = ?1",
                params![routine_id],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or(0);
        let next = prev + 1;
        let threshold = config.failure_trip.max(1);
        if next >= threshold {
            let reason = format!(
                "连续失败 {next} 次达到熔断阈值（{threshold}），已自动暂停；最近错误：{short}"
            );
            conn.execute(
                "UPDATE bot_routines
                 SET consecutive_failures = ?2, enabled = 0, paused_reason = ?3, updated_at = ?4
                 WHERE id = ?1",
                params![routine_id, next, reason, now],
            )?;
        } else {
            conn.execute(
                "UPDATE bot_routines SET consecutive_failures = ?2 WHERE id = ?1",
                params![routine_id, next],
            )?;
        }
    }
    Ok(())
}

/// The node's answer for a patrol, tidy, or study run (or the hub giving up on sending it):
/// patrol stores the output, tidy converts LLM suggestions into bounded pending review
/// proposals, and study persists pending lesson proposals. `Ok(None)` when the run is unknown
/// or no longer `running`. When `from_machine` is set, the run's Bot must live on that machine.
pub fn complete_run(
    conn: &Connection,
    run_id: &str,
    from_machine: Option<&str>,
    ok: bool,
    output: &str,
    now: i64,
) -> rusqlite::Result<Option<RunRow>> {
    complete_run_with_config(
        conn,
        run_id,
        from_machine,
        ok,
        output,
        now,
        RoutineGuardConfig::from_env(),
    )
}

pub fn complete_run_with_config(
    conn: &Connection,
    run_id: &str,
    from_machine: Option<&str>,
    ok: bool,
    output: &str,
    now: i64,
    config: RoutineGuardConfig,
) -> rusqlite::Result<Option<RunRow>> {
    let found: Option<(String, String)> = conn
        .query_row(
            "SELECT routine_id, status FROM bot_routine_runs WHERE id = ?1",
            params![run_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((routine_id, status)) = found else { return Ok(None) };
    if status != "running" {
        return Ok(None);
    }
    let routine: Option<RoutineRow> = conn
        .query_row(&format!("SELECT {COLUMNS} FROM bot_routines WHERE id = ?1"), params![routine_id], routine_row)
        .optional()?;
    let Some(routine) = routine else { return Ok(None) };
    let bot = get_bot(conn, &routine.user_id, &routine.bot_id)?;
    if let (Some(machine), Some(bot)) = (from_machine, &bot) {
        if bot.machine_id != machine {
            return Ok(None);
        }
    }
    let (status, result) = if !ok {
        ("failed", output.trim().to_string())
    } else if routine.kind == "tidy" {
        match &bot {
            Some(bot) => match bot_tidy::propose_answer(conn, bot, Some(run_id), output) {
                Ok(summary) => ("done", summary),
                Err(error) => ("failed", error),
            },
            None => ("failed", "the Bot is gone, nothing was changed".to_string()),
        }
    } else if routine.kind == "study" {
        match &bot {
            Some(bot) => match bot_study::apply_answer(conn, bot, output) {
                Ok(summary) => ("done", summary),
                Err(error) => ("failed", error),
            },
            None => ("failed", "the Bot is gone, nothing was changed".to_string()),
        }
    } else if output.trim().is_empty() {
        ("done", "(no output)".to_string())
    } else {
        ("done", output.trim().to_string())
    };
    let result = if result.is_empty() { "(no message)".to_string() } else { result };
    let tx = conn.unchecked_transaction()?;
    // The status check again, inside the transaction, so two answers never both apply.
    let changed = tx.execute(
        "UPDATE bot_routine_runs SET status = ?2, finished_at = ?3, result = ?4 WHERE id = ?1 AND status = 'running'",
        params![run_id, status, now, result],
    )?;
    if changed == 0 {
        return Ok(None);
    }
    finish_run_row(&tx, run_id, &routine.id, status, &result, now, config)?;
    tx.commit()?;
    if status == "failed" {
        record_routine_failure_improvement(conn, &routine, run_id, &result);
    }
    conn.query_row(
        &format!("SELECT {RUN_COLUMNS} FROM bot_routine_runs WHERE id = ?1"),
        params![run_id],
        run_row,
    )
    .optional()
}

fn record_routine_failure_improvement(
    conn: &Connection,
    routine: &RoutineRow,
    run_id: &str,
    result: &str,
) {
    let space_id = get_bot(conn, &routine.user_id, &routine.bot_id)
        .ok()
        .flatten()
        .and_then(|b| b.space_id);
    if let Err(error) = super::bot_improvements::record_improvement(
        conn,
        &routine.user_id,
        &super::bot_improvements::NewImprovement {
            observation: &format!(
                "定时任务「{}」（{}）执行失败：{}",
                routine.name, routine.kind, result
            ),
            area: Some("platform"),
            explicit_dedupe_key: Some(&format!("auto:routine_fail:{}", routine.id)),
            key_label: Some(&format!("routine_fail:{}", routine.id)),
            source: Some("hub_routine_fail"),
            bot_id: Some(&routine.bot_id),
            space_id: space_id.as_deref(),
            evidence_ref: Some(&format!("routine-run:{run_id}")),
            ..Default::default()
        },
    ) {
        tracing::warn!(
            "bot_improvements hook (routine_fail) for {}: {error}",
            routine.id
        );
    }
}

/// Fail the patrol and tidy runs the node never answered. Returns how many.
pub fn fail_stale_runs(conn: &Connection, now: i64) -> rusqlite::Result<usize> {
    fail_stale_runs_with_config(conn, now, RoutineGuardConfig::from_env())
}

fn fail_stale_runs_with_config(
    conn: &Connection,
    now: i64,
    config: RoutineGuardConfig,
) -> rusqlite::Result<usize> {
    let stale: Vec<String> = {
        let mut stmt = conn.prepare(
            "SELECT id FROM bot_routine_runs WHERE status = 'running' AND started_at <= ?1",
        )?;
        let rows = stmt.query_map(params![now - STALE_RUN_MS], |r| r.get::<_, String>(0))?;
        rows.collect::<Result<_, _>>()?
    };
    let mut failed = 0;
    for id in stale {
        let why = "no answer from the Bot's machine within 11 minutes (offline, or its node is too old for patrol/tidy)";
        if complete_run_with_config(conn, &id, None, false, why, now, config)?.is_some() {
            failed += 1;
        }
    }
    Ok(failed)
}

/// Record a slot that was too old to run.
fn record_missed(conn: &Connection, routine: &RoutineRow, slot: i64, now: i64) -> rusqlite::Result<bool> {
    let tx = conn.unchecked_transaction()?;
    let inserted = tx.execute(
        "INSERT OR IGNORE INTO bot_routine_runs (id, routine_id, slot, status, started_at, finished_at, result)
         VALUES (?1, ?2, ?3, 'missed', ?4, ?4, 'the hub or the machine was down past the grace window')",
        params![uuid::Uuid::new_v4().to_string(), routine.id, slot, now],
    )?;
    if inserted == 1 {
        tx.execute(
            "UPDATE bot_routines SET missed_count = missed_count + 1, last_result = 'missed' WHERE id = ?1",
            params![routine.id],
        )?;
    }
    tx.commit()?;
    Ok(inserted == 1)
}

/// One scheduler pass at `now` (ms): for each enabled routine of a live Bot, handle the
/// latest due slot if it has no run row yet. Never back-fills older slots.
pub fn tick(conn: &Connection, now: i64) -> rusqlite::Result<TickReport> {
    tick_with_config(conn, now, RoutineGuardConfig::from_env())
}

pub fn tick_with_config(
    conn: &Connection,
    now: i64,
    config: RoutineGuardConfig,
) -> rusqlite::Result<TickReport> {
    let now_secs = now.div_euclid(1000);
    let _ = super::bot_memory_extract::fail_stale_jobs(conn, now);
    let mut report = TickReport {
        failed: fail_stale_runs_with_config(conn, now, config)?,
        ..Default::default()
    };
    let routines = {
        let mut stmt = conn.prepare(&format!(
            "SELECT {} FROM bot_routines r
             WHERE r.enabled = 1 AND r.bot_id IN (SELECT id FROM terminal_bots WHERE archived_at IS NULL)",
            COLUMNS.split(", ").map(|c| format!("r.{c}")).collect::<Vec<_>>().join(", ")
        ))?;
        let rows = stmt.query_map([], routine_row)?.collect::<Result<Vec<_>, _>>()?;
        rows
    };
    for routine in routines {
        let Some(slot) = latest_due_slot(&routine.schedule(), now_secs) else { continue };
        let exists: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM bot_routine_runs WHERE routine_id = ?1 AND slot = ?2)",
            params![routine.id, slot],
            |r| r.get(0),
        )?;
        if exists {
            continue;
        }
        let effective_grace_minutes = if routine.schedule_kind == "every_minutes" && routine.every_minutes > 0 {
            routine.grace_minutes.min(routine.every_minutes)
        } else {
            routine.grace_minutes
        };
        if now_secs - slot <= effective_grace_minutes * 60 {
            if let Some((run, queued, job)) = claim_and_run(conn, &routine, slot, now, config)? {
                match run.status.as_str() {
                    "done" => report.done += 1,
                    "failed" => report.failed += 1,
                    _ => {}
                }
                report.queued_notices += queued as usize;
                report.jobs.extend(job);
            }
        } else if record_missed(conn, &routine, slot, now)? {
            report.missed += 1;
        }
    }
    Ok(report)
}

/// "Run now": the same path as a scheduled run, with the current minute as the slot.
/// Returns the run, whether a reminder line was queued, and the job to send to the node for
/// a patrol or tidy.
pub fn run_now(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id: &str,
    now: i64,
) -> Result<(RunRow, bool, Option<RoutineJob>), BotError> {
    run_now_with_config(conn, user_id, actor, id, now, RoutineGuardConfig::from_env())
}

pub fn run_now_with_config(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id: &str,
    now: i64,
    config: RoutineGuardConfig,
) -> Result<(RunRow, bool, Option<RoutineJob>), BotError> {
    let routine = require_routine(conn, user_id, id)?;
    require_manage(actor, &routine.bot_id, &routine.kind)?;
    let slot = now.div_euclid(60_000) * 60;
    claim_and_run(conn, &routine, slot, now, config)?
        .ok_or_else(|| BotError::Conflict("this routine already ran in the current minute".into()))
}

// --- Dead Man's Switch stale-check helper (Ch 29) ----------------------------------------

/// An enabled routine that has gone more than 2x its expected cadence without a grounded
/// completion (`status = 'done'` with non-empty grounded result).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct OverdueRoutine {
    pub routine_id: String,
    pub user_id: String,
    pub bot_id: String,
    pub name: String,
    pub kind: String,
    pub schedule_kind: String,
    pub expected_cadence_ms: i64,
    pub last_grounded_at: Option<i64>,
    pub elapsed_ms: i64,
    pub missed_cadences: i64,
}

/// Compute the maximum expected interval (in ms) between consecutive scheduled runs of a
/// routine. For weekday-subset `daily` schedules, returns the longest gap between allowed days
/// (e.g., 3 days for Mon-Fri, 7 days for Sunday-only) so quiet weekends never false-alarm.
pub fn expected_cadence_ms(routine: &RoutineRow) -> i64 {
    match routine.schedule_kind.as_str() {
        "every_minutes" if routine.every_minutes > 0 => {
            routine.every_minutes.clamp(1, 1_440) * 60_000
        }
        "every_hours" if routine.every_hours > 0 => {
            routine.every_hours.clamp(1, 24) * 3_600_000
        }
        _ => {
            let days = mask_days(routine.weekday_mask);
            let max_gap_days = if days.is_empty() || days.len() == 7 {
                1
            } else {
                let mut max_gap = 1i64;
                for w in days.windows(2) {
                    max_gap = max_gap.max(w[1] - w[0]);
                }
                // Wrap around end of week (last allowed day -> first allowed day next week).
                let wrap = (7 - days[days.len() - 1]) + days[0];
                max_gap.max(wrap)
            };
            max_gap_days * ROLLING_24H_MS
        }
    }
}

/// Dead Man's Switch stale-check helper (Ch 29): identify enabled routines (on non-archived
/// Bots) that have gone strictly more than `2 * expected_cadence_ms` without a grounded
/// completion (`status = 'done'` with non-empty, non-`"(no output)"` result), ready to
/// surface in Hub status or alert channels. Pass `user_id = Some(uid)` to scope to one user
/// or `None` for a Hub-wide sweep.
pub fn find_overdue_enabled_routines(
    conn: &Connection,
    user_id: Option<&str>,
    now: i64,
) -> rusqlite::Result<Vec<OverdueRoutine>> {
    let routines = {
        let mut stmt = conn.prepare(&format!(
            "SELECT {} FROM bot_routines r
             WHERE r.enabled = 1
               AND (?1 IS NULL OR r.user_id = ?1)
               AND r.bot_id IN (SELECT id FROM terminal_bots WHERE archived_at IS NULL)
             ORDER BY r.created_at ASC, r.id ASC",
            COLUMNS
                .split(", ")
                .map(|c| format!("r.{c}"))
                .collect::<Vec<_>>()
                .join(", ")
        ))?;
        let rows = stmt
            .query_map(params![user_id], routine_row)?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    let mut overdue = Vec::new();
    for routine in routines {
        let cadence_ms = expected_cadence_ms(&routine).max(60_000);
        let last_grounded_at: Option<i64> = conn.query_row(
            "SELECT MAX(finished_at) FROM bot_routine_runs
             WHERE routine_id = ?1
               AND status = 'done'
               AND finished_at IS NOT NULL
               AND COALESCE(TRIM(result), '') NOT IN ('', '(no output)')",
            params![routine.id],
            |r| r.get(0),
        )?;
        let baseline_ms = last_grounded_at
            .unwrap_or(routine.armed_at)
            .max(routine.armed_at);
        let elapsed_ms = now.saturating_sub(baseline_ms);
        if elapsed_ms > cadence_ms.saturating_mul(2) {
            overdue.push(OverdueRoutine {
                routine_id: routine.id,
                user_id: routine.user_id,
                bot_id: routine.bot_id,
                name: routine.name,
                kind: routine.kind,
                schedule_kind: routine.schedule_kind,
                expected_cadence_ms: cadence_ms,
                last_grounded_at,
                elapsed_ms,
                missed_cadences: elapsed_ms / cadence_ms,
            });
        }
    }
    Ok(overdue)
}

// --- tests -------------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, archive_bot, AdoptRequest};
    use chrono::{TimeZone, Utc};

    fn utc(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> i64 {
        Utc.with_ymd_and_hms(y, mo, d, h, mi, 0).unwrap().timestamp()
    }

    fn daily(at: &str, weekdays: i64, offset: i64) -> Schedule {
        Schedule {
            every_hours: false,
            every_minutes: 0,
            at_minute: parse_at(at).unwrap(),
            weekdays,
            hours: 0,
            utc_offset_minutes: offset,
            anchor_secs: 0,
        }
    }

    fn every(hours: i64, offset: i64) -> Schedule {
        Schedule { every_hours: true, every_minutes: 0, at_minute: 0, weekdays: ALL_WEEKDAYS, hours, utc_offset_minutes: offset, anchor_secs: 0 }
    }

    fn every_mins(minutes: i64, offset: i64) -> Schedule {
        Schedule { every_hours: false, every_minutes: minutes, at_minute: 0, weekdays: ALL_WEEKDAYS, hours: 0, utc_offset_minutes: offset, anchor_secs: 0 }
    }

    #[test]
    fn every_minutes_schedule_and_remind_dedup_work() {
        // 5-minute slots anchored at local midnight (UTC+8 = 480)
        let s = every_mins(5, 480);
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 1, 7)), Some(utc(2026, 12, 5, 1, 5)));
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 1, 10)), Some(utc(2026, 12, 5, 1, 10)));

        let conn = test_conn();
        let bot = adopt(&conn, "t1", "PatrolBot");
        let r = create_routine(
            &conn,
            "u1",
            &Actor::Owner,
            &bot,
            &RoutineInput {
                name: "5分钟巡检".into(),
                kind: "remind".into(),
                schedule_kind: "every_minutes".into(),
                every_minutes: Some(5),
                prompt: "检查未回复队列".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(r.schedule_kind, "every_minutes");
        assert_eq!(r.every_minutes, 5);
        conn.execute("UPDATE bot_routines SET armed_at = 0 WHERE id = ?1", params![r.id]).unwrap();

        // First slot at 09:00 queues 1 reminder notice.
        let r1 = tick(&conn, ms(utc(2026, 12, 5, 9, 0))).unwrap();
        assert_eq!((r1.done, r1.queued_notices), (1, 1));

        // Second slot at 09:05 while first notice is STILL undelivered skips duplicate queuing!
        let r2 = tick(&conn, ms(utc(2026, 12, 5, 9, 5))).unwrap();
        assert_eq!((r2.done, r2.queued_notices), (0, 0));
        let all_runs = runs(&conn, &r.id);
        assert_eq!(all_runs[0].status, "skipped");
        assert_eq!(queued_lines(&conn).len(), 1);
    }

    #[test]
    fn daily_slot_in_utc_and_across_day_boundaries() {
        let s = daily("09:00", ALL_WEEKDAYS, 0);
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 9, 0)), Some(utc(2026, 12, 5, 9, 0)));
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 9, 1)), Some(utc(2026, 12, 5, 9, 0)));
        // Before today's time the latest slot is yesterday's.
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 8, 59)), Some(utc(2026, 12, 4, 9, 0)));
        // Midnight and month/year boundaries.
        assert_eq!(latest_due_slot(&s, utc(2027, 1, 1, 0, 0)), Some(utc(2026, 12, 31, 9, 0)));
        assert_eq!(latest_due_slot(&daily("00:00", ALL_WEEKDAYS, 0), utc(2027, 1, 1, 0, 0)), Some(utc(2027, 1, 1, 0, 0)));
        assert_eq!(latest_due_slot(&daily("23:59", ALL_WEEKDAYS, 0), utc(2026, 12, 5, 0, 0)), Some(utc(2026, 12, 4, 23, 59)));
    }

    #[test]
    fn daily_slot_with_positive_offset() {
        // 09:00 at UTC+8 is 01:00 UTC the same calendar day.
        let s = daily("09:00", ALL_WEEKDAYS, 480);
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 1, 0)), Some(utc(2026, 12, 5, 1, 0)));
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 0, 59)), Some(utc(2026, 12, 4, 1, 0)));
        // 07:00 at UTC+8 is 23:00 UTC the day before: that local day's slot is the previous UTC day.
        let early = daily("07:00", ALL_WEEKDAYS, 480);
        assert_eq!(latest_due_slot(&early, utc(2026, 12, 4, 23, 0)), Some(utc(2026, 12, 4, 23, 0)));
        assert_eq!(latest_due_slot(&early, utc(2026, 12, 4, 22, 59)), Some(utc(2026, 12, 3, 23, 0)));
    }

    #[test]
    fn daily_slot_with_negative_offset() {
        // 09:00 at UTC-5 is 14:00 UTC.
        let s = daily("09:00", ALL_WEEKDAYS, -300);
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 14, 0)), Some(utc(2026, 12, 5, 14, 0)));
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 13, 59)), Some(utc(2026, 12, 4, 14, 0)));
        // 22:00 at UTC-5 is 03:00 UTC the next day.
        let late = daily("22:00", ALL_WEEKDAYS, -300);
        assert_eq!(latest_due_slot(&late, utc(2026, 12, 5, 3, 0)), Some(utc(2026, 12, 5, 3, 0)));
        assert_eq!(latest_due_slot(&late, utc(2026, 12, 5, 2, 59)), Some(utc(2026, 12, 4, 3, 0)));
        // Local time before 1970 UTC midnight still works (negative local day numbers).
        let unanchored = Schedule { anchor_secs: i64::MIN, ..late };
        assert_eq!(latest_due_slot(&unanchored, 0), Some(utc(1969, 12, 31, 3, 0)));
    }

    #[test]
    fn weekday_masks_pick_the_latest_allowed_day() {
        // 2026-12-05 is a Saturday (bit 5). Weekdays only: the latest slot is Friday 12-04.
        let weekdays = weekday_mask(&[0, 1, 2, 3, 4]).unwrap();
        let s = daily("09:00", weekdays, 0);
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 12, 0)), Some(utc(2026, 12, 4, 9, 0)));
        // Monday 12-07 before 09:00: still Friday's.
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 7, 8, 0)), Some(utc(2026, 12, 4, 9, 0)));
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 7, 9, 0)), Some(utc(2026, 12, 7, 9, 0)));
        // Sunday only (bit 6).
        let sunday = daily("09:00", weekday_mask(&[6]).unwrap(), 0);
        assert_eq!(latest_due_slot(&sunday, utc(2026, 12, 5, 12, 0)), Some(utc(2026, 11, 29, 9, 0)));
        assert_eq!(latest_due_slot(&sunday, utc(2026, 12, 6, 9, 30)), Some(utc(2026, 12, 6, 9, 0)));
        // Monday only (bit 0), exactly at its time.
        let monday = daily("09:00", 1, 0);
        assert_eq!(latest_due_slot(&monday, utc(2026, 12, 7, 9, 0)), Some(utc(2026, 12, 7, 9, 0)));
        // The weekday follows the *local* date: 01:00 UTC Saturday is 09:00 Saturday at +8, but
        // 23:00 UTC Friday is already Saturday 07:00 there.
        let local = daily("07:00", weekday_mask(&[5]).unwrap(), 480);
        assert_eq!(latest_due_slot(&local, utc(2026, 12, 4, 23, 0)), Some(utc(2026, 12, 4, 23, 0)));
        assert_eq!(latest_due_slot(&local, utc(2026, 12, 4, 22, 0)), Some(utc(2026, 11, 27, 23, 0)));
    }

    #[test]
    fn every_hours_is_anchored_at_local_midnight() {
        let s = every(4, 0);
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 0, 0)), Some(utc(2026, 12, 5, 0, 0)));
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 3, 59)), Some(utc(2026, 12, 5, 0, 0)));
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 4, 0)), Some(utc(2026, 12, 5, 4, 0)));
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 23, 59)), Some(utc(2026, 12, 5, 20, 0)));
        // 5 does not divide 24: the last slot of the day is 20:00 and the next day restarts at 00:00.
        let five = every(5, 0);
        assert_eq!(latest_due_slot(&five, utc(2026, 12, 5, 23, 59)), Some(utc(2026, 12, 5, 20, 0)));
        assert_eq!(latest_due_slot(&five, utc(2026, 12, 6, 0, 0)), Some(utc(2026, 12, 6, 0, 0)));
        // Every 24 hours is once a day at local midnight; every hour is every hour.
        assert_eq!(latest_due_slot(&every(24, 0), utc(2026, 12, 5, 23, 0)), Some(utc(2026, 12, 5, 0, 0)));
        assert_eq!(latest_due_slot(&every(1, 0), utc(2026, 12, 5, 7, 30)), Some(utc(2026, 12, 5, 7, 0)));
        // Local midnight at UTC+8 is 16:00 UTC; at UTC-5 it is 05:00 UTC.
        let plus8 = every(6, 480);
        assert_eq!(latest_due_slot(&plus8, utc(2026, 12, 5, 15, 59)), Some(utc(2026, 12, 5, 10, 0)));
        assert_eq!(latest_due_slot(&plus8, utc(2026, 12, 5, 16, 0)), Some(utc(2026, 12, 5, 16, 0)));
        let minus5 = every(6, -300);
        assert_eq!(latest_due_slot(&minus5, utc(2026, 12, 5, 4, 59)), Some(utc(2026, 12, 4, 23, 0)));
        assert_eq!(latest_due_slot(&minus5, utc(2026, 12, 5, 5, 0)), Some(utc(2026, 12, 5, 5, 0)));
    }

    #[test]
    fn slots_before_the_anchor_are_never_returned() {
        let mut s = daily("09:00", ALL_WEEKDAYS, 0);
        s.anchor_secs = utc(2026, 12, 5, 9, 30);
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 5, 10, 0)), None);
        assert_eq!(latest_due_slot(&s, utc(2026, 12, 6, 9, 0)), Some(utc(2026, 12, 6, 9, 0)));
        let mut e = every(4, 0);
        e.anchor_secs = utc(2026, 12, 5, 1, 0);
        assert_eq!(latest_due_slot(&e, utc(2026, 12, 5, 2, 0)), None);
        assert_eq!(latest_due_slot(&e, utc(2026, 12, 5, 4, 0)), Some(utc(2026, 12, 5, 4, 0)));
    }

    #[test]
    fn parse_at_accepts_only_real_times() {
        assert_eq!(parse_at("09:00"), Ok(540));
        assert_eq!(parse_at("9:05"), Ok(545));
        assert_eq!(parse_at("23:59"), Ok(1439));
        assert_eq!(parse_at("00:00"), Ok(0));
        for bad in ["24:00", "12:60", "9", "09:5", "ab:cd", "", "09:00:00", "-1:00", "123:00"] {
            assert!(parse_at(bad).is_err(), "{bad}");
        }
    }

    // --- database ---

    fn adopt(conn: &Connection, term: &str, name: &str) -> String {
        add_terminal(conn, term, "m1");
        adopt_terminal(
            conn,
            "u1",
            &AdoptRequest { terminal_id: term, name, role: None, handle: None, space_id: None, is_manager: false },
        )
        .unwrap()
        .id
    }

    fn remind_input(name: &str) -> RoutineInput {
        RoutineInput {
            name: name.into(),
            kind: "remind".into(),
            schedule_kind: "daily".into(),
            at: Some("09:00".into()),
            prompt: "stand up".into(),
            ..Default::default()
        }
    }

    fn ms(secs: i64) -> i64 {
        secs * 1000
    }

    /// Create a UTC remind routine and move its anchor so slots before `armed` are ignored.
    fn routine_armed_at(conn: &Connection, bot: &str, armed: i64) -> RoutineRow {
        let r = create_routine(conn, "u1", &Actor::Owner, bot, &remind_input("Standup")).unwrap();
        conn.execute("UPDATE bot_routines SET armed_at = ?2 WHERE id = ?1", params![r.id, ms(armed)]).unwrap();
        find_routine(conn, "u1", &r.id).unwrap().unwrap()
    }

    fn runs(conn: &Connection, id: &str) -> Vec<RunRow> {
        list_runs(conn, "u1", &Actor::Owner, id).unwrap()
    }

    fn queued_lines(conn: &Connection) -> Vec<String> {
        let mut stmt = conn.prepare("SELECT text FROM bot_messages WHERE kind = 'notice' ORDER BY created_at, id").unwrap();
        let rows = stmt.query_map([], |r| r.get::<_, String>(0)).unwrap().collect::<Result<Vec<_>, _>>().unwrap();
        rows
    }

    #[test]
    fn validation_rejects_bad_input_with_clear_messages() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let create = |mutate: &dyn Fn(&mut RoutineInput)| {
            let mut input = remind_input("Standup");
            mutate(&mut input);
            create_routine(&conn, "u1", &Actor::Owner, &bot, &input)
        };
        let msg = |r: Result<RoutineRow, BotError>| match r {
            Err(BotError::Invalid(m)) => m,
            other => panic!("expected Invalid, got {other:?}"),
        };
        assert!(msg(create(&|i| i.at = Some("25:00".into()))).contains("HH:MM"));
        assert!(msg(create(&|i| i.at = None)).contains("needs `at`"));
        assert!(msg(create(&|i| i.weekdays = Some(vec![]))).contains("weekdays must not be empty"));
        assert!(msg(create(&|i| i.weekdays = Some(vec![7]))).contains("out of range"));
        assert!(msg(create(&|i| {
            i.schedule_kind = "every_hours".into();
            i.every_hours = Some(0);
        }))
        .contains("every_hours must be between 1 and 24"));
        assert!(msg(create(&|i| {
            i.schedule_kind = "every_hours".into();
            i.every_hours = Some(25);
        }))
        .contains("between 1 and 24"));
        assert!(msg(create(&|i| i.schedule_kind = "weekly".into())).contains("schedule_kind"));
        assert!(msg(create(&|i| i.prompt = "  ".into())).contains("needs a prompt"));
        assert!(msg(create(&|i| {
            i.kind = "patrol".into();
            i.prompt = String::new();
        }))
        .contains("needs a prompt"));
        assert!(msg(create(&|i| i.name = "x".repeat(61))).contains("too long"));
        assert!(msg(create(&|i| i.name = " ".into())).contains("name must not be empty"));
        assert!(msg(create(&|i| i.kind = "spy".into())).contains("kind must be one of"));
        assert!(msg(create(&|i| i.grace_minutes = Some(0))).contains("grace_minutes"));
        assert!(msg(create(&|i| i.utc_offset_minutes = 900)).contains("utc_offset_minutes"));
        assert!(msg(create(&|i| i.prompt = "y".repeat(MAX_REMIND_PROMPT + 1))).contains("too long"));
        // Structured reminder prompts up to MAX_REMIND_PROMPT (4000 chars) are accepted.
        assert!(create(&|i| {
            i.prompt = "r".repeat(2_600);
        })
        .is_ok());
        // A tidy routine needs no prompt; a patrol may be long.
        assert!(create(&|i| {
            i.kind = "tidy".into();
            i.prompt = String::new();
        })
        .is_ok());
        assert!(create(&|i| {
            i.kind = "patrol".into();
            i.prompt = "z".repeat(MAX_PROMPT);
        })
        .is_ok());
    }

    #[test]
    fn bot_manages_own_remind_routines_only_and_owner_manages_all() {
        let conn = test_conn();
        let a = adopt(&conn, "t1", "Alpha");
        let b = adopt(&conn, "t2", "Beta");
        let owner = Actor::Owner;
        let r = create_routine(&conn, "u1", &owner, &a, &remind_input("Standup")).unwrap();
        assert_eq!((r.at_minute, r.weekdays.clone(), r.enabled, r.grace_minutes), (540, vec![0, 1, 2, 3, 4, 5, 6], true, 120));

        let mut patrol_in = remind_input("Patrol");
        patrol_in.kind = "patrol".into();
        let patrol = create_routine(&conn, "u1", &owner, &a, &patrol_in).unwrap();

        let as_a = Actor::Bot(a.clone());
        let as_b = Actor::Bot(b.clone());

        // A Bot can create, update, run, and delete its OWN `remind` routines.
        let own = create_routine(&conn, "u1", &as_a, &a, &remind_input("SelfCheck")).unwrap();
        let updated_own = update_routine(
            &conn,
            "u1",
            &as_a,
            &own.id,
            &RoutinePatch { name: Some("SelfCheck2".into()), ..Default::default() },
        )
        .unwrap();
        assert_eq!(updated_own.name, "SelfCheck2");
        let (run, queued, job) = run_now(&conn, "u1", &as_a, &own.id, ms(1_000_000)).unwrap();
        assert_eq!(run.status, "done");
        assert!(queued && job.is_none());
        // Cannot escalate its own remind routine to patrol.
        assert!(matches!(
            update_routine(&conn, "u1", &as_a, &own.id, &RoutinePatch { kind: Some("patrol".into()), ..Default::default() }),
            Err(BotError::Forbidden(_))
        ));
        delete_routine(&conn, "u1", &as_a, &own.id).unwrap();

        // A Bot CANNOT create/edit/run/delete `patrol` (or other non-remind) routines, even its own.
        assert!(matches!(create_routine(&conn, "u1", &as_a, &a, &patrol_in), Err(BotError::Forbidden(_))));
        let patch = RoutinePatch { enabled: Some(false), ..Default::default() };
        assert!(matches!(update_routine(&conn, "u1", &as_a, &patrol.id, &patch), Err(BotError::Forbidden(_))));
        assert!(matches!(delete_routine(&conn, "u1", &as_a, &patrol.id), Err(BotError::Forbidden(_))));
        assert!(matches!(run_now(&conn, "u1", &as_a, &patrol.id, ms(1_000_000)), Err(BotError::Forbidden(_))));

        // A Bot CANNOT touch another Bot's routines (even `remind`).
        assert!(matches!(create_routine(&conn, "u1", &as_b, &a, &remind_input("x")), Err(BotError::Forbidden(_))));
        assert!(matches!(update_routine(&conn, "u1", &as_b, &r.id, &patch), Err(BotError::Forbidden(_))));
        assert!(matches!(delete_routine(&conn, "u1", &as_b, &r.id), Err(BotError::Forbidden(_))));
        assert!(matches!(run_now(&conn, "u1", &as_b, &r.id, ms(1_000_000)), Err(BotError::Forbidden(_))));

        // Reading: own yes, another Bot's no.
        assert_eq!(list_routines(&conn, "u1", &as_a, &a).unwrap().len(), 2);
        assert!(runs(&conn, &r.id).is_empty());
        assert!(list_runs(&conn, "u1", &as_a, &r.id).unwrap().is_empty());
        assert!(matches!(list_routines(&conn, "u1", &as_a, &b), Err(BotError::Forbidden(_))));
        assert!(matches!(list_runs(&conn, "u1", &as_b, &r.id), Err(BotError::Forbidden(_))));
        // Another user sees nothing.
        assert!(matches!(get_routine(&conn, "u2", &owner, &r.id), Err(BotError::NotFound(_))));
        assert!(matches!(list_routines(&conn, "u2", &owner, &a), Err(BotError::NotFound(_))));
        // The owner edits and deletes.
        let updated = update_routine(&conn, "u1", &owner, &r.id, &RoutinePatch { name: Some("Daily".into()), ..Default::default() }).unwrap();
        assert_eq!(updated.name, "Daily");
        delete_routine(&conn, "u1", &owner, &r.id).unwrap();
        delete_routine(&conn, "u1", &owner, &patrol.id).unwrap();
        assert!(list_routines(&conn, "u1", &owner, &a).unwrap().is_empty());
    }

    #[test]
    fn a_due_remind_is_claimed_once_and_queues_one_notice() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let r = routine_armed_at(&conn, &bot, utc(2026, 12, 1, 0, 0));
        let report = tick(&conn, ms(utc(2026, 12, 5, 9, 1))).unwrap();
        assert_eq!(report, TickReport { done: 1, queued_notices: 1, ..Default::default() });
        // The same slot is not run again, however many ticks happen.
        assert_eq!(tick(&conn, ms(utc(2026, 12, 5, 9, 1) + 30)).unwrap(), TickReport::default());
        assert_eq!(tick(&conn, ms(utc(2026, 12, 5, 11, 0))).unwrap(), TickReport::default());

        assert_eq!(queued_lines(&conn), vec!["[Offdesk] 定时提醒「Standup」：stand up".to_string()]);
        let all = runs(&conn, &r.id);
        assert_eq!(all.len(), 1);
        assert_eq!((all[0].status.as_str(), all[0].result.as_deref(), all[0].slot), ("done", Some("queued"), utc(2026, 12, 5, 9, 0)));
        let after = find_routine(&conn, "u1", &r.id).unwrap().unwrap();
        assert_eq!(after.last_result.as_deref(), Some("done: queued"));
        assert!(after.last_run_at.is_some());
        assert_eq!(after.missed_count, 0);
        // Tomorrow's slot runs again.
        assert_eq!(tick(&conn, ms(utc(2026, 12, 6, 9, 0))).unwrap().done, 1);
        assert_eq!(queued_lines(&conn).len(), 2);
    }

    #[test]
    fn unique_slot_makes_a_second_claim_lose() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let r = routine_armed_at(&conn, &bot, 0);
        let slot = utc(2026, 12, 5, 9, 0);
        assert!(claim_and_run(&conn, &r, slot, ms(slot), RoutineGuardConfig::default()).unwrap().is_some());
        assert!(claim_and_run(&conn, &r, slot, ms(slot) + 5, RoutineGuardConfig::default()).unwrap().is_none());
        assert_eq!(queued_lines(&conn).len(), 1);
    }

    #[test]
    fn catch_up_within_grace_runs_once_and_older_slots_are_missed_not_backfilled() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let r = routine_armed_at(&conn, &bot, utc(2026, 12, 1, 0, 0));
        // The hub was down for days; it wakes up 90 minutes after today's 09:00 (grace 120).
        let report = tick(&conn, ms(utc(2026, 12, 5, 10, 30))).unwrap();
        assert_eq!((report.done, report.missed), (1, 0));
        assert_eq!(runs(&conn, &r.id).len(), 1, "yesterday and before are not back-filled");

        // Next day it wakes up 3 hours late: the slot is missed, nothing queued.
        let report = tick(&conn, ms(utc(2026, 12, 6, 12, 0))).unwrap();
        assert_eq!((report.done, report.missed, report.queued_notices), (0, 1, 0));
        let all = runs(&conn, &r.id);
        assert_eq!(all[0].status, "missed");
        assert_eq!(all[0].slot, utc(2026, 12, 6, 9, 0));
        let after = find_routine(&conn, "u1", &r.id).unwrap().unwrap();
        assert_eq!((after.missed_count, after.last_result.as_deref()), (1, Some("missed")));
        // Ticking again does not count the same miss twice.
        assert_eq!(tick(&conn, ms(utc(2026, 12, 6, 12, 1))).unwrap(), TickReport::default());
        assert_eq!(find_routine(&conn, "u1", &r.id).unwrap().unwrap().missed_count, 1);
        assert_eq!(queued_lines(&conn).len(), 1);
    }

    #[test]
    fn grace_boundary_is_inclusive() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        routine_armed_at(&conn, &bot, 0);
        assert_eq!(tick(&conn, ms(utc(2026, 12, 5, 11, 0))).unwrap().done, 1); // exactly 120 min late
        let conn2 = test_conn();
        let bot2 = adopt(&conn2, "t1", "Probe");
        routine_armed_at(&conn2, &bot2, 0);
        assert_eq!(tick(&conn2, ms(utc(2026, 12, 5, 11, 1))).unwrap().missed, 1);
    }

    #[test]
    fn creating_re_enabling_and_rescheduling_never_fire_a_catch_up() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        // Created now: 09:00 of the current day already passed, but it belongs to the time before creation.
        let r = create_routine(&conn, "u1", &Actor::Owner, &bot, &remind_input("Standup")).unwrap();
        assert_eq!(tick(&conn, now_ms()).unwrap(), TickReport::default());
        assert!(runs(&conn, &r.id).is_empty());

        // Disable, wait a long time, enable: the slots that passed meanwhile are not run or missed.
        let owner = Actor::Owner;
        update_routine(&conn, "u1", &owner, &r.id, &RoutinePatch { enabled: Some(false), ..Default::default() }).unwrap();
        conn.execute("UPDATE bot_routines SET armed_at = ?2 WHERE id = ?1", params![r.id, ms(utc(2026, 12, 1, 0, 0))]).unwrap();
        let before = find_routine(&conn, "u1", &r.id).unwrap().unwrap().armed_at;
        update_routine(&conn, "u1", &owner, &r.id, &RoutinePatch { enabled: Some(true), ..Default::default() }).unwrap();
        let after = find_routine(&conn, "u1", &r.id).unwrap().unwrap().armed_at;
        assert!(after > before, "re-enabling re-arms");
        assert_eq!(tick(&conn, now_ms()).unwrap(), TickReport::default());

        // A name edit does not re-arm; a schedule edit does.
        update_routine(&conn, "u1", &owner, &r.id, &RoutinePatch { name: Some("N".into()), ..Default::default() }).unwrap();
        assert_eq!(find_routine(&conn, "u1", &r.id).unwrap().unwrap().armed_at, after);
        conn.execute("UPDATE bot_routines SET armed_at = 1 WHERE id = ?1", params![r.id]).unwrap();
        update_routine(&conn, "u1", &owner, &r.id, &RoutinePatch { at: Some("10:30".into()), ..Default::default() }).unwrap();
        assert!(find_routine(&conn, "u1", &r.id).unwrap().unwrap().armed_at > 1);
        assert_eq!(find_routine(&conn, "u1", &r.id).unwrap().unwrap().at_minute, 630);
    }

    #[test]
    fn disabled_routines_and_archived_bots_are_skipped() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let r = routine_armed_at(&conn, &bot, 0);
        update_routine(&conn, "u1", &Actor::Owner, &r.id, &RoutinePatch { enabled: Some(false), ..Default::default() }).unwrap();
        conn.execute("UPDATE bot_routines SET armed_at = 0 WHERE id = ?1", params![r.id]).unwrap();
        assert_eq!(tick(&conn, ms(utc(2026, 12, 5, 9, 0))).unwrap(), TickReport::default());
        update_routine(&conn, "u1", &Actor::Owner, &r.id, &RoutinePatch { enabled: Some(true), ..Default::default() }).unwrap();
        conn.execute("UPDATE bot_routines SET armed_at = 0 WHERE id = ?1", params![r.id]).unwrap();
        archive_bot(&conn, "u1", &bot).unwrap();
        assert_eq!(tick(&conn, ms(utc(2026, 12, 5, 9, 0))).unwrap(), TickReport::default());
        assert!(queued_lines(&conn).is_empty());
    }

    fn kind_routine(conn: &Connection, bot: &str, kind: &str, prompt: &str) -> RoutineRow {
        let mut input = remind_input(&format!("{kind} routine"));
        input.kind = kind.into();
        input.prompt = prompt.into();
        let r = create_routine(conn, "u1", &Actor::Owner, bot, &input).unwrap();
        conn.execute("UPDATE bot_routines SET armed_at = 0 WHERE id = ?1", params![r.id]).unwrap();
        r
    }

    fn only_job(report: &TickReport) -> RoutineJob {
        assert_eq!(report.jobs.len(), 1, "{report:?}");
        report.jobs[0].clone()
    }

    #[test]
    fn a_due_patrol_is_claimed_as_running_and_handed_out_once() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let r = kind_routine(&conn, &bot, "patrol", "check the build");
        let report = tick(&conn, ms(utc(2026, 12, 5, 9, 0))).unwrap();
        assert_eq!((report.done, report.failed, report.queued_notices), (0, 0, 0));
        let job = only_job(&report);
        assert_eq!(job.mode, RoutineMode::Patrol);
        assert_eq!((job.machine_id.as_str(), job.terminal_id.as_str(), job.cwd.as_str()), ("m1", "t1", "/tmp"));
        assert!(job.prompt.contains("定时巡查「patrol routine」：\ncheck the build"), "{}", job.prompt);
        assert!(job.prompt.contains("Probe"), "the dossier comes first: {}", job.prompt);
        assert!(job.prompt.contains("offdesk ask") && job.prompt.contains("offdesk task"));
        let all = runs(&conn, &r.id);
        assert_eq!((all[0].status.as_str(), all[0].result.clone(), all[0].finished_at), ("running", None, None));
        assert_eq!(find_routine(&conn, "u1", &r.id).unwrap().unwrap().last_result.as_deref(), Some("running"));
    }

    #[test]
    fn patrol_uses_structured_agent_session_cwd_when_terminal_row_destroyed() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "StructProbe");
        // Simulate a structured Bot whose legacy PTY terminal row was destroyed.
        conn.execute(
            "UPDATE terminal_sessions SET destroyed_at = 1, hibernated_at = NULL WHERE id = 't1'",
            [],
        )
        .unwrap();
        crate::db::agent_sessions::insert_session(
            &conn,
            "s-struct-patrol",
            "u1",
            "m1",
            offdesk_protocol::AgentKind::Antigravity,
            "/workspace/struct-bot",
            "StructProbe",
            offdesk_protocol::AgentSessionStatus::Idle,
            true,
            None,
            None,
        )
        .unwrap();
        crate::db::terminal_bots::update_bot_runtime_mode(
            &conn,
            &bot,
            "structured",
            Some("s-struct-patrol"),
        )
        .unwrap();

        let _r = kind_routine(&conn, &bot, "patrol", "check structured bot");
        let report = tick(&conn, ms(utc(2026, 12, 5, 9, 0))).unwrap();
        assert_eq!((report.done, report.failed), (0, 0));
        let job = only_job(&report);
        assert_eq!(job.cwd, "/workspace/struct-bot");
        assert_eq!(job.terminal_id, "t1");
        // The same slot never hands out a second job.
        assert!(tick(&conn, ms(utc(2026, 12, 5, 9, 0) + 30)).unwrap().jobs.is_empty());
        assert!(queued_lines(&conn).is_empty());
    }

    #[test]
    fn a_patrol_result_is_stored_as_the_run_result() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let r = kind_routine(&conn, &bot, "patrol", "look");
        let job = only_job(&tick(&conn, ms(utc(2026, 12, 5, 9, 0))).unwrap());
        let now = ms(utc(2026, 12, 5, 9, 2));
        // A result from another machine is ignored.
        assert_eq!(complete_run(&conn, &job.run_id, Some("m2"), true, "spoofed", now).unwrap(), None);
        let done = complete_run(&conn, &job.run_id, Some("m1"), true, "all quiet\nnothing to report\n", now).unwrap().unwrap();
        assert_eq!((done.status.as_str(), done.result.as_deref(), done.finished_at), ("done", Some("all quiet\nnothing to report"), Some(now)));
        let after = find_routine(&conn, "u1", &r.id).unwrap().unwrap();
        assert_eq!((after.last_result.as_deref(), after.last_run_at), (Some("done: all quiet"), Some(now)));
        // A duplicate or late answer changes nothing.
        assert_eq!(complete_run(&conn, &job.run_id, Some("m1"), false, "late", now + 1).unwrap(), None);
        assert_eq!(runs(&conn, &r.id)[0].status, "done");
        // An unknown run is ignored.
        assert_eq!(complete_run(&conn, "nope", None, true, "x", now).unwrap(), None);
    }

    #[test]
    fn a_failed_or_empty_node_answer_is_recorded() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let r = kind_routine(&conn, &bot, "patrol", "look");
        let job = only_job(&tick(&conn, ms(utc(2026, 12, 5, 9, 0))).unwrap());
        let failed = complete_run(&conn, &job.run_id, None, false, "claude is not installed on this machine", ms(1)).unwrap().unwrap();
        assert_eq!((failed.status.as_str(), failed.result.as_deref()), ("failed", Some("claude is not installed on this machine")));
        assert_eq!(find_routine(&conn, "u1", &r.id).unwrap().unwrap().last_result.as_deref(), Some("failed: claude is not installed on this machine"));
        // A successful run with no output still says something.
        let job = only_job(&tick(&conn, ms(utc(2026, 12, 6, 9, 0))).unwrap());
        let quiet = complete_run(&conn, &job.run_id, None, true, "  \n", ms(2)).unwrap().unwrap();
        assert_eq!((quiet.status.as_str(), quiet.result.as_deref()), ("done", Some("(no output)")));
    }

    #[test]
    fn runs_the_node_never_answered_fail_after_eleven_minutes() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let r = kind_routine(&conn, &bot, "patrol", "look");
        let start = ms(utc(2026, 12, 5, 9, 0));
        only_job(&tick(&conn, start).unwrap());
        // Just under the limit it still runs.
        assert_eq!(tick(&conn, start + STALE_RUN_MS - 1).unwrap(), TickReport::default());
        assert_eq!(runs(&conn, &r.id)[0].status, "running");
        // At the limit it fails and the routine says so.
        let report = tick(&conn, start + STALE_RUN_MS).unwrap();
        assert_eq!((report.failed, report.jobs.len()), (1, 0));
        let run = &runs(&conn, &r.id)[0];
        assert_eq!(run.status, "failed");
        assert!(run.result.as_deref().unwrap().contains("no answer from the Bot's machine within 11 minutes"));
        assert!(find_routine(&conn, "u1", &r.id).unwrap().unwrap().last_result.unwrap().starts_with("failed: no answer"));
        // A late answer after that is ignored, and it is not failed twice.
        assert_eq!(complete_run(&conn, &run.id, None, true, "too late", start + STALE_RUN_MS + 5).unwrap(), None);
        assert_eq!(tick(&conn, start + STALE_RUN_MS + 30_000).unwrap(), TickReport::default());
    }

    #[test]
    fn patrol_and_tidy_fail_when_the_bot_or_its_terminal_is_gone() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let r = kind_routine(&conn, &bot, "patrol", "look");
        conn.execute("UPDATE terminal_sessions SET destroyed_at = 1 WHERE id = 't1'", []).unwrap();
        let report = tick(&conn, ms(utc(2026, 12, 5, 9, 0))).unwrap();
        assert_eq!((report.failed, report.jobs.len()), (1, 0));
        let run = &runs(&conn, &r.id)[0];
        assert_eq!(run.status, "failed");
        assert!(run.result.as_deref().unwrap().contains("terminal is gone"));
        // Archived: run now still records a failed run and sends nothing.
        archive_bot(&conn, "u1", &bot).unwrap();
        let (run, _, job) = run_now(&conn, "u1", &Actor::Owner, &r.id, ms(utc(2026, 12, 5, 10, 0))).unwrap();
        assert_eq!((run.status.as_str(), job), ("failed", None));
    }

    #[test]
    fn a_tidy_without_memories_is_done_without_a_run() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let r = kind_routine(&conn, &bot, "tidy", "");
        let report = tick(&conn, ms(utc(2026, 12, 5, 9, 0))).unwrap();
        assert_eq!((report.done, report.jobs.len()), (1, 0));
        assert_eq!(runs(&conn, &r.id)[0].result.as_deref(), Some("没有记忆，无需整理"));
    }

    #[test]
    fn a_tidy_result_emits_bounded_review_proposals_without_mutating_active_memories() {
        use crate::db::bot_dossier::{add_memory, list_memories};
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let bot_actor = Actor::Bot(bot.clone());
        let a = add_memory(&conn, "u1", &bot_actor, &bot, "deploy", "use build server").unwrap().id;
        let b = add_memory(&conn, "u1", &bot_actor, &bot, "deploy", "build server is build.example.internal").unwrap().id;
        let r = kind_routine(&conn, &bot, "tidy", "");
        let job = only_job(&tick(&conn, ms(utc(2026, 12, 5, 9, 0))).unwrap());
        assert_eq!(job.mode, RoutineMode::Tidy);
        assert!(job.prompt.contains(&a) && job.prompt.contains(&b), "{}", job.prompt);
        let answer = format!("{{\"ops\":[{{\"op\":\"merge\",\"ids\":[\"{a}\",\"{b}\"],\"topic\":\"deploy\",\"text\":\"deploy via build.example.internal\"}},{{\"op\":\"forget\",\"id\":\"ghost\"}}]}}");
        let run = complete_run(&conn, &job.run_id, Some("m1"), true, &answer, ms(9)).unwrap().unwrap();
        assert_eq!(run.status, "done");
        let result = run.result.unwrap();
        assert!(result.contains("整理提议已生成：待审核 1 条") && result.contains("未知的记忆 id ghost"), "{result}");
        // Active memories stay untouched until owner approves the pending tidy proposal!
        let live = list_memories(&conn, "u1", &Actor::Owner, &bot, false, None).unwrap();
        assert_eq!(live.len(), 2);
        let proposals = bot_tidy::list_proposals(&conn, "u1", &Actor::Owner, &bot, Some("pending")).unwrap();
        assert_eq!(proposals.len(), 1);
        assert_eq!(proposals[0].run_id.as_deref(), Some(job.run_id.as_str()));
        let last = find_routine(&conn, "u1", &r.id).unwrap().unwrap().last_result.unwrap();
        assert!(last.starts_with("done: 整理提议已生成"), "{last}");
    }

    #[test]
    fn tidy_runs_deterministic_expiry_in_code_before_dispatching_llm() {
        use crate::db::bot_dossier::{add_memory_v2, list_memories, AddMemoryOptions};
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let now = ms(utc(2026, 12, 5, 9, 0));
        add_memory_v2(
            &conn,
            "u1",
            &Actor::Bot(bot.clone()),
            &bot,
            None,
            "ooo",
            "away until yesterday",
            &AddMemoryOptions {
                valid_until: Some(now - 60_000),
                ..Default::default()
            },
        )
        .unwrap();
        let r = kind_routine(&conn, &bot, "tidy", "");
        let report = tick(&conn, now).unwrap();
        // Expired deterministically in code with 0 LLM jobs dispatched!
        assert_eq!((report.done, report.jobs.len()), (1, 0));
        assert!(runs(&conn, &r.id)[0].result.as_deref().unwrap().contains("已自动清理 1 条到期记忆"));
        assert!(list_memories(&conn, "u1", &Actor::Owner, &bot, false, None).unwrap().is_empty());
    }

    #[test]
    fn a_malformed_tidy_answer_fails_the_run_and_changes_nothing() {
        use crate::db::bot_dossier::{add_memory, list_memories};
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        add_memory(&conn, "u1", &Actor::Bot(bot.clone()), &bot, "deploy", "use the NAS").unwrap();
        kind_routine(&conn, &bot, "tidy", "");
        let job = only_job(&tick(&conn, ms(utc(2026, 12, 5, 9, 0))).unwrap());
        let run = complete_run(&conn, &job.run_id, None, true, "I merged everything, trust me", ms(9)).unwrap().unwrap();
        assert_eq!(run.status, "failed");
        assert!(run.result.unwrap().contains("ops"));
        assert_eq!(list_memories(&conn, "u1", &Actor::Owner, &bot, false, None).unwrap().len(), 1);
    }

    #[test]
    fn study_routine_dispatches_in_study_mode_and_persists_lessons_on_completion() {
        use crate::db::bot_learning::{list_lessons, LessonFilter};

        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Scholar");
        let r = kind_routine(&conn, &bot, "study", "调研 Rust 异步取消安全");
        let job = only_job(&tick(&conn, ms(utc(2026, 12, 5, 9, 0))).unwrap());
        assert_eq!(job.mode, RoutineMode::Study);
        assert!(job.prompt.contains(bot_study::STUDY_MARKER), "{}", job.prompt);
        assert!(job.prompt.contains("调研 Rust 异步取消安全"), "{}", job.prompt);

        let answer = r#"{"brief":"整理了 tokio::select! 取消安全要点。","lessons":[{"topic":"rust","title":"select 分支需保证取消安全","summary":"避免在 select! 中直接 await 非取消安全的有状态 future","source_kind":"web","source_url":"https://tokio.rs/tokio/tutorial/select","source_title":"Tokio Select","confidence":0.7}]}"#;
        let run = complete_run(&conn, &job.run_id, Some("m1"), true, answer, ms(utc(2026, 12, 5, 9, 3)))
            .unwrap()
            .unwrap();
        assert_eq!(run.status, "done", "{:?}", run.result);
        assert!(run.result.as_deref().unwrap().contains("新增 1 条待审核经验"), "{:?}", run.result);

        // Study lessons land as `pending` review proposals with `source_kind = "study"`.
        let active = list_lessons(&conn, "u1", &Actor::Owner, &bot, &LessonFilter::default()).unwrap();
        assert!(active.lessons.is_empty());
        assert_eq!(active.counts.pending, 1);

        let pending = list_lessons(
            &conn,
            "u1",
            &Actor::Owner,
            &bot,
            &LessonFilter { status: Some("pending"), ..Default::default() },
        )
        .unwrap();
        assert_eq!(pending.lessons.len(), 1);
        assert_eq!(pending.lessons[0].topic, "rust");
        assert_eq!(pending.lessons[0].title, "select 分支需保证取消安全");
        assert_eq!(pending.lessons[0].status, "pending");
        assert_eq!(pending.lessons[0].source_kind, "study");
        let last = find_routine(&conn, "u1", &r.id).unwrap().unwrap().last_result.unwrap();
        assert!(last.starts_with("done: 自主学习完成"), "{last}");
    }

    #[test]
    fn study_daily_budget_enforces_five_runs_per_24h_including_failed_runs() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Scholar");
        let r1 = kind_routine(&conn, &bot, "study", "topic 1");
        let r2 = kind_routine(&conn, &bot, "study", "topic 2");
        let base = ms(utc(2026, 12, 5, 10, 0));

        // Run 5 study executions across both routines of the same Bot:
        // 2 done, 2 failed, 1 still running -> total 5 counted towards the 24h budget.
        for i in 0..bot_study::MAX_STUDY_RUNS_PER_DAY {
            let target = if i % 2 == 0 { &r1.id } else { &r2.id };
            let (run, _, job) = run_now(&conn, "u1", &Actor::Owner, target, base + i * 60_000).unwrap();
            assert_eq!(run.status, "running");
            let job = job.expect("within budget should dispatch");
            assert_eq!(job.mode, RoutineMode::Study);
            if i < 2 {
                complete_run(&conn, &job.run_id, Some("m1"), true, r#"{"brief":"ok","lessons":[]}"#, base + i * 60_000 + 5_000).unwrap();
            } else if i < 4 {
                complete_run(&conn, &job.run_id, Some("m1"), false, "network error", base + i * 60_000 + 5_000).unwrap();
            }
            // i == 4 stays `running`
        }

        // 6th attempt within 24h must be skipped cleanly with no job dispatched.
        let (skipped, queued, job) = run_now(&conn, "u1", &Actor::Owner, &r1.id, base + 10 * 60_000).unwrap();
        assert!(!queued);
        assert!(job.is_none());
        assert_eq!(skipped.status, "skipped");
        assert!(
            skipped.result.as_deref().unwrap().contains("今日自主学习次数已达上限（5 次/24h）"),
            "{:?}",
            skipped.result
        );

        // After 24h has elapsed past the first run, budget frees up again.
        let (next_day, _, next_job) =
            run_now(&conn, "u1", &Actor::Owner, &r1.id, base + 86_400_000 + 60_000).unwrap();
        assert_eq!(next_day.status, "running");
        assert!(next_job.is_some());
    }

    #[test]
    fn run_now_uses_the_current_minute_and_is_unique_guarded() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let r = create_routine(&conn, "u1", &Actor::Owner, &bot, &remind_input("Standup")).unwrap();
        let now = ms(utc(2026, 12, 5, 14, 7)) + 12_345;
        let (run, queued, _) = run_now(&conn, "u1", &Actor::Owner, &r.id, now).unwrap();
        assert!(queued);
        assert_eq!((run.status.as_str(), run.slot), ("done", utc(2026, 12, 5, 14, 7)));
        assert!(matches!(run_now(&conn, "u1", &Actor::Owner, &r.id, now + 1000), Err(BotError::Conflict(_))));
        assert_eq!(queued_lines(&conn).len(), 1);
        // The next minute is a new slot.
        assert!(run_now(&conn, "u1", &Actor::Owner, &r.id, now + 60_000).is_ok());
        // A disabled routine can still be run by hand.
        update_routine(&conn, "u1", &Actor::Owner, &r.id, &RoutinePatch { enabled: Some(false), ..Default::default() }).unwrap();
        assert!(run_now(&conn, "u1", &Actor::Owner, &r.id, now + 120_000).is_ok());
        assert_eq!(runs(&conn, &r.id).len(), 3);
    }

    #[test]
    fn run_now_for_an_archived_bot_fails_without_queueing() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let r = create_routine(&conn, "u1", &Actor::Owner, &bot, &remind_input("Standup")).unwrap();
        archive_bot(&conn, "u1", &bot).unwrap();
        let (run, queued, _) = run_now(&conn, "u1", &Actor::Owner, &r.id, ms(1_000_000)).unwrap();
        assert_eq!((run.status.as_str(), queued), ("failed", false));
        assert!(queued_lines(&conn).is_empty());
        assert!(matches!(
            create_routine(&conn, "u1", &Actor::Owner, &bot, &remind_input("again")),
            Err(BotError::Invalid(_))
        ));
    }

    #[test]
    fn at_most_twenty_routines_per_bot_and_runs_are_capped_at_twenty() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        for n in 0..MAX_ROUTINES_PER_BOT {
            create_routine(&conn, "u1", &Actor::Owner, &bot, &remind_input(&format!("r{n}"))).unwrap();
        }
        assert!(matches!(
            create_routine(&conn, "u1", &Actor::Owner, &bot, &remind_input("one too many")),
            Err(BotError::Conflict(_))
        ));
        let first = list_routines(&conn, "u1", &Actor::Owner, &bot).unwrap().remove(0);
        for n in 0..25 {
            run_now(&conn, "u1", &Actor::Owner, &first.id, ms(1_000_000) + n * 60_000).unwrap();
        }
        let listed = runs(&conn, &first.id);
        assert_eq!(listed.len(), RUN_HISTORY as usize);
        assert!(listed[0].slot > listed[19].slot, "newest first");
    }

    #[test]
    fn deleting_a_routine_removes_its_runs() {
        let conn = test_conn();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        let bot = adopt(&conn, "t1", "Probe");
        let r = create_routine(&conn, "u1", &Actor::Owner, &bot, &remind_input("Standup")).unwrap();
        run_now(&conn, "u1", &Actor::Owner, &r.id, ms(1_000_000)).unwrap();
        delete_routine(&conn, "u1", &Actor::Owner, &r.id).unwrap();
        let n: i64 = conn.query_row("SELECT COUNT(*) FROM bot_routine_runs", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn consecutive_failure_circuit_breaker_trips_at_three_and_resets_on_reenable_or_success() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        let r = kind_routine(&conn, &bot, "patrol", "check health");
        let base = ms(utc(2026, 12, 5, 9, 0));

        // 2 consecutive failures -> still enabled (below default threshold 3), then 1 success resets counter!
        for i in 0..2 {
            let (_, _, job) = run_now(&conn, "u1", &Actor::Owner, &r.id, base + i * 60_000).unwrap();
            complete_run(&conn, &job.unwrap().run_id, Some("m1"), false, "transient timeout", base + i * 60_000 + 5_000).unwrap();
        }
        let after_2 = find_routine(&conn, "u1", &r.id).unwrap().unwrap();
        assert!(after_2.enabled);
        assert_eq!(after_2.consecutive_failures, 2);
        assert!(after_2.paused_reason.is_none());

        let (_, _, ok_job) = run_now(&conn, "u1", &Actor::Owner, &r.id, base + 2 * 60_000).unwrap();
        complete_run(&conn, &ok_job.unwrap().run_id, Some("m1"), true, "all services healthy", base + 2 * 60_000 + 5_000).unwrap();
        let after_ok = find_routine(&conn, "u1", &r.id).unwrap().unwrap();
        assert_eq!(after_ok.consecutive_failures, 0);
        assert!(after_ok.enabled);

        // Now fail 3 times in a row -> circuit breaker trips and auto-pauses with a clear reason!
        for i in 3..6 {
            let (_, _, job) = run_now(&conn, "u1", &Actor::Owner, &r.id, base + i * 60_000).unwrap();
            complete_run(&conn, &job.unwrap().run_id, Some("m1"), false, "exit code 1: broken cron", base + i * 60_000 + 5_000).unwrap();
        }
        let tripped = find_routine(&conn, "u1", &r.id).unwrap().unwrap();
        assert!(!tripped.enabled, "routine must auto-pause after 3 consecutive failures");
        assert_eq!(tripped.consecutive_failures, DEFAULT_FAILURE_TRIP);
        let reason = tripped.paused_reason.as_deref().unwrap();
        assert!(reason.contains("连续失败 3 次") && reason.contains("broken cron"), "{reason}");

        // Subsequent scheduler ticks do NOT run the auto-paused routine.
        assert_eq!(tick(&conn, ms(utc(2026, 12, 6, 9, 0))).unwrap(), TickReport::default());

        // Owner re-enabling resets consecutive_failures and clears paused_reason.
        let resumed = update_routine(
            &conn,
            "u1",
            &Actor::Owner,
            &r.id,
            &RoutinePatch { enabled: Some(true), ..Default::default() },
        )
        .unwrap();
        assert!(resumed.enabled);
        assert_eq!(resumed.consecutive_failures, 0);
        assert!(resumed.paused_reason.is_none());

        // Env parser handles valid positive overrides and rejects zero/negative/garbage safely.
        assert_eq!(parse_positive_i64_env(Some("5"), DEFAULT_FAILURE_TRIP), 5);
        assert_eq!(parse_positive_i64_env(Some("0"), DEFAULT_FAILURE_TRIP), DEFAULT_FAILURE_TRIP);
        assert_eq!(parse_positive_i64_env(Some("-2"), DEFAULT_FAILURE_TRIP), DEFAULT_FAILURE_TRIP);
        assert_eq!(parse_positive_i64_env(Some("abc"), DEFAULT_FAILURE_TRIP), DEFAULT_FAILURE_TRIP);
        assert_eq!(parse_positive_i64_env(None, DEFAULT_FAILURE_TRIP), DEFAULT_FAILURE_TRIP);
    }

    #[test]
    fn rolling_24h_unattended_budget_caps_patrol_study_and_tidy_across_bot() {
        use crate::db::bot_dossier::add_memory;

        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Probe");
        add_memory(&conn, "u1", &Actor::Bot(bot.clone()), &bot, "notes", "some note").unwrap();
        let patrol = kind_routine(&conn, &bot, "patrol", "check status");
        let study = kind_routine(&conn, &bot, "study", "check docs");
        let tidy = kind_routine(&conn, &bot, "tidy", "");
        let remind = kind_routine(&conn, &bot, "remind", "standup");

        let cfg = RoutineGuardConfig {
            failure_trip: 10,
            max_unattended_runs_24h: 3,
        };
        let base = ms(utc(2026, 12, 5, 10, 0));

        // 1 patrol + 1 study + 1 tidy = 3 unattended LLM runs (reaches cap of 3).
        let (r1, _, j1) = run_now_with_config(&conn, "u1", &Actor::Owner, &patrol.id, base, cfg).unwrap();
        assert_eq!(r1.status, "running");
        assert!(j1.is_some());
        complete_run_with_config(&conn, &j1.unwrap().run_id, Some("m1"), true, "ok", base + 5_000, cfg).unwrap();

        let (r2, _, j2) = run_now_with_config(&conn, "u1", &Actor::Owner, &study.id, base + 60_000, cfg).unwrap();
        assert_eq!(r2.status, "running");
        assert!(j2.is_some());
        complete_run_with_config(&conn, &j2.unwrap().run_id, Some("m1"), false, "err", base + 65_000, cfg).unwrap();

        let (r3, _, j3) = run_now_with_config(&conn, "u1", &Actor::Owner, &tidy.id, base + 120_000, cfg).unwrap();
        assert_eq!(r3.status, "running");
        assert!(j3.is_some());
        // Still running (counts toward rolling-24h budget!)

        assert_eq!(unattended_runs_in_24h(&conn, &bot, base + 180_000).unwrap(), 3);

        // 4th unattended run (patrol) within 24h is hard-capped and skipped cleanly!
        let (skipped, _, j4) = run_now_with_config(&conn, "u1", &Actor::Owner, &patrol.id, base + 180_000, cfg).unwrap();
        assert_eq!(skipped.status, "skipped");
        assert!(j4.is_none());
        assert!(skipped.result.as_deref().unwrap().contains("3/3 次/24h"), "{:?}", skipped.result);

        // `remind` (0-token local notice) is NOT blocked by the LLM unattended budget!
        let (rem_run, queued, _) = run_now_with_config(&conn, "u1", &Actor::Owner, &remind.id, base + 180_000, cfg).unwrap();
        assert_eq!(rem_run.status, "done");
        assert!(queued);

        // Once 24h elapses past the oldest run, budget frees up again.
        let (after_24h, _, j5) = run_now_with_config(&conn, "u1", &Actor::Owner, &patrol.id, base + ROLLING_24H_MS + 1_000, cfg).unwrap();
        assert_eq!(after_24h.status, "running");
        assert!(j5.is_some());
    }

    #[test]
    fn find_overdue_enabled_routines_detects_missing_grounded_completions_beyond_2x_cadence() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "Watchdog");
        let archived_bot = adopt(&conn, "t2", "Archived");

        let start = utc(2026, 12, 1, 0, 0);
        // 1. Daily routine (cadence 24h -> overdue > 48h).
        let daily_r = routine_armed_at(&conn, &bot, start);
        // 2. Every-4h patrol routine (cadence 4h -> overdue > 8h).
        let hourly_r = create_routine(
            &conn,
            "u1",
            &Actor::Owner,
            &bot,
            &RoutineInput {
                name: "Hourly Patrol".into(),
                kind: "patrol".into(),
                schedule_kind: "every_hours".into(),
                every_hours: Some(4),
                prompt: "check logs".into(),
                ..Default::default()
            },
        )
        .unwrap();
        conn.execute("UPDATE bot_routines SET armed_at = ?2 WHERE id = ?1", params![hourly_r.id, ms(start)]).unwrap();
        // 3. Disabled routine -> must NEVER appear as overdue.
        let disabled_r = routine_armed_at(&conn, &bot, start);
        update_routine(&conn, "u1", &Actor::Owner, &disabled_r.id, &RoutinePatch { enabled: Some(false), ..Default::default() }).unwrap();
        // 4. Archived bot routine -> must NEVER appear as overdue.
        let _archived_r = routine_armed_at(&conn, &archived_bot, start);
        archive_bot(&conn, "u1", &archived_bot).unwrap();

        // At +7h: neither daily (>48h) nor every-4h (>8h) is overdue yet.
        assert!(find_overdue_enabled_routines(&conn, Some("u1"), ms(start + 7 * 3_600)).unwrap().is_empty());

        // Record an UNGROUNDED "(no output)" completion for hourly_r at +4h -> MUST NOT clear overdue!
        let (_, _, job) = run_now(&conn, "u1", &Actor::Owner, &hourly_r.id, ms(start + 4 * 3_600)).unwrap();
        complete_run(&conn, &job.unwrap().run_id, Some("m1"), true, "   ", ms(start + 4 * 3_600 + 60)).unwrap();

        // At +9h (> 2 * 4h): hourly_r IS overdue; daily_r is not yet (> 48h).
        let at_9h = find_overdue_enabled_routines(&conn, Some("u1"), ms(start + 9 * 3_600)).unwrap();
        assert_eq!(at_9h.len(), 1);
        assert_eq!(at_9h[0].routine_id, hourly_r.id);
        assert_eq!(at_9h[0].expected_cadence_ms, 4 * 3_600_000);
        assert_eq!(at_9h[0].last_grounded_at, None);
        assert_eq!(at_9h[0].missed_cadences, 2);

        // A grounded completion on hourly_r at +9h clears it!
        let (_, _, job2) = run_now(&conn, "u1", &Actor::Owner, &hourly_r.id, ms(start + 9 * 3_600)).unwrap();
        complete_run(&conn, &job2.unwrap().run_id, Some("m1"), true, "checked 12 files, 0 errors", ms(start + 9 * 3_600 + 60)).unwrap();
        assert!(find_overdue_enabled_routines(&conn, Some("u1"), ms(start + 10 * 3_600)).unwrap().is_empty());

        // At +49h (> 2 * 24h): daily_r and hourly_r (last grounded at +9h, elapsed 40h > 8h) are both overdue.
        let at_49h = find_overdue_enabled_routines(&conn, None, ms(start + 49 * 3_600)).unwrap();
        let mut overdue_ids: Vec<&str> = at_49h.iter().map(|o| o.routine_id.as_str()).collect();
        overdue_ids.sort_unstable();
        let mut expected_ids = vec![daily_r.id.as_str(), hourly_r.id.as_str()];
        expected_ids.sort_unstable();
        assert_eq!(overdue_ids, expected_ids);
        // Other user sees empty.
        assert!(find_overdue_enabled_routines(&conn, Some("u2"), ms(start + 49 * 3_600)).unwrap().is_empty());
    }

    #[test]
    fn replay_20_runs_deduplicates_incidents_persists_taxonomy_and_auto_resolves() {
        let conn = test_conn();
        let bot = adopt(&conn, "t1", "PatrolBot");
        let routine = create_routine(
            &conn,
            "u1",
            &Actor::Owner,
            &bot,
            &RoutineInput {
                name: "Health Check".into(),
                kind: "patrol".into(),
                schedule_kind: "every_minutes".into(),
                every_minutes: Some(5),
                prompt: "check health".into(),
                ..Default::default()
            },
        )
        .unwrap();

        let cfg = RoutineGuardConfig {
            failure_trip: 50,
            max_unattended_runs_24h: 100,
        };
        let base_ms = ms(utc(2026, 12, 10, 0, 0));

        let outcomes: Vec<(bool, &str)> = vec![
            (true, "all green"),
            (false, "node offline"),
            (true, "recovered"),
            (false, "connection reset"),
            (false, "HTTP 429 rate limit exceeded"),
            (false, "unknown model key MODEL_PLACEHOLDER_M532: model not found"),
            (false, "bot returned invalid json"),
            (false, "totally unrecognized cosmic crash"),
            (true, "recovered after streak 1"),
            (false, "rate limit hit"),
            (false, "ServerUnavailable"),
            (false, "timeout waiting for peer"),
            (false, "empty answer"),
            (false, "api key missing"),
            (false, "node offline again"),
            (true, "recovered after streak 2"),
            (false, "stale run timeout"),
            (false, "timed out"),
            (false, "permission denied"),
            (false, "mystery kernel panic XYZ"),
        ];
        assert_eq!(outcomes.len(), 20);

        let mut incident1_notified_at: Option<i64> = None;
        let mut incident2_notified_at: Option<i64> = None;

        for (idx, (ok, msg)) in outcomes.iter().enumerate() {
            let run_now_ms = base_ms + (idx as i64) * 60_000;
            let finish_ms = run_now_ms + 5_000;
            let (_, _, job) =
                run_now_with_config(&conn, "u1", &Actor::Owner, &routine.id, run_now_ms, cfg)
                    .unwrap();
            let job = job.expect("patrol dispatches job");
            let finished = complete_run_with_config(
                &conn,
                &job.run_id,
                Some("m1"),
                *ok,
                msg,
                finish_ms,
                cfg,
            )
            .unwrap()
            .unwrap();

            if *ok {
                assert_eq!(finished.failure_origin, None);
                assert_eq!(finished.failure_code, None);
            } else {
                assert!(finished.failure_origin.is_some());
                assert_eq!(finished.failure_scope.as_deref(), Some("routine"));
                assert!(finished.failure_recoverability.is_some());
                assert!(finished.failure_code.is_some());
            }

            let step = idx + 1;
            let open = failure_taxonomy::list_open_incidents_for_user(&conn, "u1", 20).unwrap();
            match step {
                1..=4 => assert_eq!(open.len(), 0, "step={step}"),
                5 => {
                    assert_eq!(open.len(), 1);
                    assert_eq!(open[0].consecutive_failures, 2);
                    assert_eq!(open[0].failure_origin, failure_taxonomy::FailureOrigin::Engine);
                    assert_eq!(
                        open[0].failure_recoverability,
                        failure_taxonomy::FailureRecoverability::Recoverable
                    );
                    incident1_notified_at = open[0].notified_at;
                    assert_eq!(incident1_notified_at, Some(finish_ms));
                }
                6..=8 => {
                    assert_eq!(open.len(), 1, "step={step}");
                    assert_eq!(open[0].consecutive_failures, (step - 3) as i64);
                    assert_eq!(
                        open[0].notified_at, incident1_notified_at,
                        "no duplicate alert at step={step}"
                    );
                }
                9 | 10 => assert_eq!(open.len(), 0, "auto-resolved at step={step}"),
                11 => {
                    assert_eq!(open.len(), 1);
                    assert_eq!(open[0].consecutive_failures, 2);
                    incident2_notified_at = open[0].notified_at;
                    assert_eq!(incident2_notified_at, Some(finish_ms));
                }
                12..=15 => {
                    assert_eq!(open.len(), 1, "step={step}");
                    assert_eq!(open[0].consecutive_failures, (step - 9) as i64);
                    assert_eq!(
                        open[0].notified_at, incident2_notified_at,
                        "no duplicate alert at step={step}"
                    );
                }
                16 | 17 => assert_eq!(open.len(), 0, "step={step}"),
                18..=20 => {
                    assert_eq!(open.len(), 1, "step={step}");
                    assert_eq!(open[0].consecutive_failures, (step - 16) as i64);
                }
                _ => unreachable!(),
            }
        }

        let all_incidents = failure_taxonomy::list_incidents_for_routine(&conn, &routine.id).unwrap();
        assert_eq!(all_incidents.len(), 3);
        let open_count = all_incidents.iter().filter(|i| i.status == "open").count();
        let resolved_count = all_incidents.iter().filter(|i| i.status == "resolved").count();
        assert_eq!((open_count, resolved_count), (1, 2));

        let latest_open = all_incidents.iter().find(|i| i.status == "open").unwrap();
        assert_eq!(latest_open.consecutive_failures, 4);
        assert_eq!(latest_open.failure_origin, failure_taxonomy::FailureOrigin::Unknown);
        assert_eq!(
            latest_open.failure_recoverability,
            failure_taxonomy::FailureRecoverability::Hard
        );
        assert_eq!(latest_open.failure_code, "unknown_failure");

        let (_, _, stale_job) = run_now_with_config(
            &conn,
            "u1",
            &Actor::Owner,
            &routine.id,
            base_ms + 30 * 60_000,
            cfg,
        )
        .unwrap();
        let stale_id = stale_job.unwrap().run_id;
        let stale_count = fail_stale_runs_with_config(
            &conn,
            base_ms + 30 * 60_000 + STALE_RUN_MS + 1_000,
            cfg,
        )
        .unwrap();
        assert_eq!(stale_count, 1);
        let stale_run = get_run(&conn, &stale_id).unwrap().unwrap();
        assert_eq!(stale_run.status, "failed");
        assert_eq!(stale_run.failure_origin.as_deref(), Some("infrastructure"));
        assert_eq!(stale_run.failure_recoverability.as_deref(), Some("recoverable"));
        assert_eq!(stale_run.failure_code.as_deref(), Some("infra_stale_run"));
    }
}
