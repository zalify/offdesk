//! Terminal Bots: a long-lived terminal adopted as a named Bot.
//!
//! A Bot is keyed on a terminal id (stable across node restarts). Uniqueness is only
//! enforced among non-archived rows: one Bot per terminal, one handle per user.
//! Archiving a Bot never touches its terminal.

use std::collections::{HashMap, HashSet};

use offdesk_protocol::{AgentPermissionMode, BotSleepState, RunAgent};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::bot_text::{
    check_len, clean_plain, MAX_DUE_LABEL, MAX_GROUP, MAX_NAME, MAX_ROLE, MAX_STATUS_TEXT,
};
use super::{agent_runs, now_ms, spaces};

/// Header the CLI sends from inside a terminal (the value of `OFFDESK_TERMINAL_ID`).
/// If the terminal is a non-archived Bot of the caller, the request acts as that Bot.
pub const TERMINAL_ID_HEADER: &str = "x-offdesk-terminal-id";
/// There is deliberately no way to claim "owner" while sending a terminal id: an agent
/// inside a Bot terminal must never be able to impersonate the owner.
pub const MAX_HANDLE: usize = 32;

#[derive(Debug)]
pub enum BotError {
    /// 400
    Invalid(String),
    /// 403
    Forbidden(String),
    /// 404
    NotFound(String),
    /// 409
    Conflict(String),
    Db(rusqlite::Error),
}

impl From<rusqlite::Error> for BotError {
    fn from(e: rusqlite::Error) -> Self {
        BotError::Db(e)
    }
}

impl std::fmt::Display for BotError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            BotError::Invalid(m) | BotError::Forbidden(m) | BotError::NotFound(m) | BotError::Conflict(m) => {
                f.write_str(m)
            }
            BotError::Db(e) => write!(f, "DB error: {e}"),
        }
    }
}

/// Who is making a change. Timers are `System`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Actor {
    Bot(String),
    Owner,
    System,
}

impl Actor {
    pub fn kind(&self) -> &'static str {
        match self {
            Actor::Bot(_) => "bot",
            Actor::Owner => "owner",
            Actor::System => "system",
        }
    }

    pub fn actor_ref(&self) -> Option<&str> {
        match self {
            Actor::Bot(id) => Some(id),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct TerminalBotRow {
    pub id: String,
    pub user_id: String,
    /// `None` is the Default Space (the app treats a NULL `space_id` as Default).
    pub space_id: Option<String>,
    pub terminal_id: String,
    pub machine_id: String,
    pub name: String,
    pub handle: String,
    pub role: String,
    pub engine: Option<String>,
    pub agent_session_ref: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub archived_at: Option<i64>,
    /// The Space's manager Bot: at most one non-archived per Space (Default included).
    pub is_manager: bool,
    /// Bumped on any change to this Bot's SOUL, rules, team rules or memory.
    pub dossier_version: i64,
    /// Whether the hub types a dossier notice into this Bot's terminal (adopted terminals
    /// without hook injection). Offdesk-started Bots with hook injection turn it off.
    pub dossier_notices: bool,
    /// Hibernation lifecycle state (`active` | `hibernating` | `hibernated` | `waking` | `wake_failed`).
    pub sleep_state: BotSleepState,
    /// When the Bot was hibernated (unix ms), or `None` when active.
    pub hibernated_at: Option<i64>,
    /// Owner opt-out pin: never auto-hibernate while true.
    pub keep_awake: bool,
    /// Optional per-Bot idle TTL override in minutes (`None` = global/pressure default).
    pub idle_ttl_minutes: Option<i64>,
    /// Serialized `BotResumeSnapshot` captured on hibernation (hub-internal).
    #[serde(skip_serializing)]
    pub resume_json: Option<String>,
    /// Optional 1-level sidebar group name within the Bot's Space (e.g. "核心中台").
    #[serde(rename = "group")]
    pub group_name: Option<String>,
    /// Whether the dossier lists the Bot's pinned and related notes. The notes themselves
    /// stay, and the Bot can still look them up.
    pub inject_notes: bool,
    /// Owner-only: mute all system notifications for this Bot (unread dot still shows).
    pub notify_muted: bool,
    /// Owner-only: send notification when this Bot requests permission / confirmation.
    pub notify_on_permission: bool,
    /// Owner-only: send notification when this Bot finishes a task / turn.
    pub notify_on_done: bool,
    /// Owner-only: send notification when this Bot encounters an error or cannot complete.
    pub notify_on_error: bool,
    /// Optional calendar deadline (`YYYY-MM-DD`, interpreted in client local calendar days).
    pub due_at: Option<String>,
    /// Optional short countdown label (max 12 chars; UI defaults to "截止" / "Due" when null).
    pub due_label: Option<String>,
    /// Optional one-line progress/blocker note (max 40 chars).
    pub status_text: Option<String>,
    /// Runtime mode: `"pty"` (legacy PTY terminal) or `"structured"` (native Wave 2 driver).
    pub runtime_mode: String,
    /// Bound `agent_sessions.id` when `runtime_mode == "structured"`.
    pub structured_session_id: Option<String>,
}

/// Categories of system notifications a Bot can emit to the owner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BotNotifyEvent {
    Permission,
    Done,
    Error,
}

/// Snapshot persisted in `terminal_bots.resume_json` when a Bot hibernates so
/// `WakeTerminal` can recreate its PTY and resume (or fresh-launch) its coding agent.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BotResumeSnapshot {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<RunAgent>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub argv: Vec<String>,
    pub cwd: String,
    pub cols: u16,
    pub rows: u16,
    #[serde(default)]
    pub bot: bool,
    #[serde(default)]
    pub manager: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission_mode: Option<AgentPermissionMode>,
}

impl TerminalBotRow {
    pub fn parsed_resume(&self) -> Option<BotResumeSnapshot> {
        self.resume_json
            .as_deref()
            .and_then(|s| serde_json::from_str::<BotResumeSnapshot>(s).ok())
    }

    /// Whether a system notification should be dispatched for `event` given this Bot's
    /// per-Bot notification preferences (`notify_muted` overrides all event categories).
    pub fn should_notify(&self, event: BotNotifyEvent) -> bool {
        if self.notify_muted {
            return false;
        }
        match event {
            BotNotifyEvent::Permission => self.notify_on_permission,
            BotNotifyEvent::Done => self.notify_on_done,
            BotNotifyEvent::Error => self.notify_on_error,
        }
    }
}

const BOT_COLUMNS: &str = "id, user_id, space_id, terminal_id, machine_id, name, handle, role, engine, \
     agent_session_ref, created_at, updated_at, archived_at, is_manager, dossier_version, dossier_notices, \
     sleep_state, hibernated_at, keep_awake, idle_ttl_minutes, resume_json, group_name, inject_notes, \
     notify_muted, notify_on_permission, notify_on_done, notify_on_error, due_at, due_label, status_text, \
     runtime_mode, structured_session_id";

fn bot_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TerminalBotRow> {
    let sleep_state_str: String = row.get(16)?;
    Ok(TerminalBotRow {
        id: row.get(0)?,
        user_id: row.get(1)?,
        space_id: row.get(2)?,
        terminal_id: row.get(3)?,
        machine_id: row.get(4)?,
        name: row.get(5)?,
        handle: row.get(6)?,
        role: row.get(7)?,
        engine: row.get(8)?,
        agent_session_ref: row.get(9)?,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
        archived_at: row.get(12)?,
        is_manager: row.get::<_, i64>(13)? != 0,
        dossier_version: row.get(14)?,
        dossier_notices: row.get::<_, i64>(15)? != 0,
        sleep_state: BotSleepState::from_name(&sleep_state_str),
        hibernated_at: row.get(17)?,
        keep_awake: row.get::<_, i64>(18)? != 0,
        idle_ttl_minutes: row.get(19)?,
        resume_json: row.get(20)?,
        group_name: row.get(21)?,
        inject_notes: row.get::<_, i64>(22)? != 0,
        notify_muted: row.get::<_, i64>(23)? != 0,
        notify_on_permission: row.get::<_, i64>(24)? != 0,
        notify_on_done: row.get::<_, i64>(25)? != 0,
        notify_on_error: row.get::<_, i64>(26)? != 0,
        due_at: row.get(27)?,
        due_label: row.get(28)?,
        status_text: row.get(29)?,
        runtime_mode: row.get(30)?,
        structured_session_id: row.get(31)?,
    })
}

/// Idempotently create the three ledger tables. Legacy `bot_items` / `agent_sessions`
/// are untouched.
pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS terminal_bots (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            space_id TEXT, -- NULL = Default Space
            terminal_id TEXT NOT NULL,
            machine_id TEXT NOT NULL,
            name TEXT NOT NULL,
            handle TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT '',
            engine TEXT,
            agent_session_ref TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            archived_at INTEGER
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_terminal_bots_handle
            ON terminal_bots(user_id, handle) WHERE archived_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_terminal_bots_user_space
            ON terminal_bots(user_id, space_id) WHERE archived_at IS NULL;

        CREATE TABLE IF NOT EXISTS bot_work_items (
            id TEXT PRIMARY KEY,
            number INTEGER NOT NULL,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            space_id TEXT, -- NULL = Default Space
            bot_id TEXT NOT NULL REFERENCES terminal_bots(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            body TEXT NOT NULL DEFAULT '',
            done_means TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL,
            waiting_on TEXT NOT NULL DEFAULT '',
            close_note TEXT NOT NULL DEFAULT '',
            canceled_by_owner INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            closed_at INTEGER
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_work_items_number
            ON bot_work_items(user_id, number);
        CREATE INDEX IF NOT EXISTS idx_bot_work_items_space
            ON bot_work_items(user_id, space_id, status, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_bot_work_items_bot
            ON bot_work_items(bot_id, status, updated_at DESC);

        CREATE TABLE IF NOT EXISTS bot_work_item_events (
            id TEXT PRIMARY KEY,
            item_id TEXT NOT NULL REFERENCES bot_work_items(id) ON DELETE CASCADE,
            seq INTEGER NOT NULL,
            kind TEXT NOT NULL,
            actor_kind TEXT NOT NULL,
            actor_ref TEXT,
            payload_json TEXT NOT NULL DEFAULT '{}',
            at INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_work_item_events_seq
            ON bot_work_item_events(item_id, seq);

        CREATE TABLE IF NOT EXISTS terminal_bot_sessions (
            bot_id TEXT NOT NULL REFERENCES terminal_bots(id) ON DELETE CASCADE,
            terminal_id TEXT NOT NULL,
            task_ref TEXT,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (bot_id, terminal_id)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_terminal_bot_sessions_terminal
            ON terminal_bot_sessions(terminal_id);
        CREATE INDEX IF NOT EXISTS idx_terminal_bot_sessions_bot
            ON terminal_bot_sessions(bot_id, created_at DESC);
        ",
    )?;
    // Decouple Bot entity from terminal_id lifecycle: allow multiple active 0-session Bots
    // with terminal_id = '' while keeping non-empty terminal_id unique among active Bots.
    let existing_terminal_idx_sql: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_terminal_bots_terminal'",
            [],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(sql) = existing_terminal_idx_sql {
        if !sql.contains("terminal_id != ''") {
            conn.execute("DROP INDEX IF EXISTS idx_terminal_bots_terminal", [])?;
        }
    }
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_terminal_bots_terminal
            ON terminal_bots(terminal_id) WHERE archived_at IS NULL AND terminal_id != ''",
        [],
    )?;
    // Additive: a hub from before this column keeps working on the same database (its
    // inserts fall back to the default 0).
    if !super::column_exists(conn, "terminal_bots", "is_manager")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN is_manager INTEGER NOT NULL DEFAULT 0", [])?;
    }
    if !super::column_exists(conn, "terminal_bots", "dossier_version")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN dossier_version INTEGER NOT NULL DEFAULT 1", [])?;
    }
    // The last version changed by someone other than the Bot itself (see
    // `bot_dossier::bump_bot`). 0 on upgrade: nothing unseen yet.
    if !super::column_exists(conn, "terminal_bots", "dossier_others_version")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN dossier_others_version INTEGER NOT NULL DEFAULT 0", [])?;
    }
    if !super::column_exists(conn, "terminal_bots", "dossier_notices")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN dossier_notices INTEGER NOT NULL DEFAULT 1", [])?;
    }
    // Hibernation & on-demand wake (Phase 1): purely additive columns.
    if !super::column_exists(conn, "terminal_bots", "sleep_state")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN sleep_state TEXT NOT NULL DEFAULT 'active'", [])?;
    }
    if !super::column_exists(conn, "terminal_bots", "hibernated_at")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN hibernated_at INTEGER", [])?;
    }
    if !super::column_exists(conn, "terminal_bots", "keep_awake")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN keep_awake INTEGER NOT NULL DEFAULT 0", [])?;
    }
    if !super::column_exists(conn, "terminal_bots", "idle_ttl_minutes")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN idle_ttl_minutes INTEGER", [])?;
    }
    if !super::column_exists(conn, "terminal_bots", "resume_json")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN resume_json TEXT", [])?;
    }
    if !super::column_exists(conn, "terminal_bots", "group_name")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN group_name TEXT", [])?;
    }
    if !super::column_exists(conn, "terminal_bots", "inject_notes")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN inject_notes INTEGER NOT NULL DEFAULT 1", [])?;
    }
    // Per-Bot notification preferences: purely additive columns with backwards-compatible defaults.
    if !super::column_exists(conn, "terminal_bots", "notify_muted")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN notify_muted INTEGER NOT NULL DEFAULT 0", [])?;
    }
    if !super::column_exists(conn, "terminal_bots", "notify_on_permission")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN notify_on_permission INTEGER NOT NULL DEFAULT 1", [])?;
    }
    if !super::column_exists(conn, "terminal_bots", "notify_on_done")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN notify_on_done INTEGER NOT NULL DEFAULT 1", [])?;
    }
    if !super::column_exists(conn, "terminal_bots", "notify_on_error")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN notify_on_error INTEGER NOT NULL DEFAULT 1", [])?;
    }
    // Generic per-Bot countdown & one-line status note (all nullable, zero regression).
    if !super::column_exists(conn, "terminal_bots", "due_at")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN due_at TEXT", [])?;
    }
    if !super::column_exists(conn, "terminal_bots", "due_label")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN due_label TEXT", [])?;
    }
    if !super::column_exists(conn, "terminal_bots", "status_text")? {
        conn.execute("ALTER TABLE terminal_bots ADD COLUMN status_text TEXT", [])?;
    }
    // Wave 3: Structured runtime mode (`pty` | `structured`) and bound `agent_sessions.id`.
    if !super::column_exists(conn, "terminal_bots", "runtime_mode")? {
        conn.execute(
            "ALTER TABLE terminal_bots ADD COLUMN runtime_mode TEXT NOT NULL DEFAULT 'pty'",
            [],
        )?;
    }
    if !super::column_exists(conn, "terminal_bots", "structured_session_id")? {
        conn.execute(
            "ALTER TABLE terminal_bots ADD COLUMN structured_session_id TEXT",
            [],
        )?;
    }
    // Batch 4 (delegation): who handed an item over (NULL = owner/self) and what kind of
    // work it is (`general` | `code`; code items need a PR or diff to enter review).
    if !super::column_exists(conn, "bot_work_items", "requested_by_bot_id")? {
        conn.execute("ALTER TABLE bot_work_items ADD COLUMN requested_by_bot_id TEXT", [])?;
    }
    if !super::column_exists(conn, "bot_work_items", "kind")? {
        conn.execute("ALTER TABLE bot_work_items ADD COLUMN kind TEXT NOT NULL DEFAULT 'general'", [])?;
    }
    // OFF-216: an item is a task like any other, `ODK-<n>` until Cloud gives it a ref. Those
    // from before get theirs in the order they were made.
    if !super::column_exists(conn, "bot_work_items", "ref_seq")? {
        conn.execute("ALTER TABLE bot_work_items ADD COLUMN ref_seq INTEGER", [])?;
        // Apps used to start runs with a local task's place in the list as its reference, and
        // a resumed run keeps the one it had. From now on `ODK-1` names one task.
        if super::column_exists(conn, "agent_runs", "external_ref")? {
            conn.execute("UPDATE agent_runs SET external_ref = NULL WHERE external_ref LIKE 'ODK-%'", [])?;
        }
    }
    let unnumbered: Vec<String> = conn
        .prepare("SELECT id FROM bot_work_items WHERE ref_seq IS NULL ORDER BY created_at, number")?
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for id in unnumbered {
        let seq = super::local_task_refs::take_seq(conn)?;
        conn.execute("UPDATE bot_work_items SET ref_seq = ?1 WHERE id = ?2", params![seq, id])?;
    }
    // Agent Memory v2: per-session scope binding with optimistic binding_version.
    if !super::column_exists(conn, "terminal_bot_sessions", "scope_key")? {
        conn.execute("ALTER TABLE terminal_bot_sessions ADD COLUMN scope_key TEXT", [])?;
    }
    if !super::column_exists(conn, "terminal_bot_sessions", "binding_version")? {
        conn.execute(
            "ALTER TABLE terminal_bot_sessions ADD COLUMN binding_version INTEGER NOT NULL DEFAULT 1",
            [],
        )?;
    }
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_bot_work_items_requester
            ON bot_work_items(requested_by_bot_id) WHERE requested_by_bot_id IS NOT NULL;
         CREATE UNIQUE INDEX IF NOT EXISTS idx_terminal_bots_manager
            ON terminal_bots(user_id, COALESCE(space_id, ''))
            WHERE is_manager = 1 AND archived_at IS NULL;
         CREATE INDEX IF NOT EXISTS idx_terminal_bots_structured_session
            ON terminal_bots(structured_session_id)
            WHERE archived_at IS NULL AND structured_session_id IS NOT NULL;",
    )
}

// --- handles ---------------------------------------------------------------------------

/// Derive a handle from a name: lowercase ascii alphanumerics joined by `-`. Names with
/// no ascii-safe characters (for example CJK) fall back to `bot-<4 hex chars>` derived
/// from the name, so the result is stable.
pub fn derive_handle(name: &str) -> String {
    let mut slug = String::new();
    let mut pending_dash = false;
    for c in name.chars() {
        if c.is_ascii_alphanumeric() {
            if pending_dash && !slug.is_empty() {
                slug.push('-');
            }
            pending_dash = false;
            slug.push(c.to_ascii_lowercase());
        } else {
            pending_dash = true;
        }
    }
    if slug.is_empty() {
        // FNV-1a over the name bytes: deterministic, no extra dependency.
        let mut h: u32 = 0x811c_9dc5;
        for b in name.bytes() {
            h ^= u32::from(b);
            h = h.wrapping_mul(0x0100_0193);
        }
        return format!("bot-{:04x}", h & 0xffff);
    }
    slug.truncate(MAX_HANDLE);
    slug.trim_end_matches('-').to_string()
}

/// Validate an explicit handle: `[a-z0-9][a-z0-9-]{0,31}` after lowercasing.
pub fn normalize_explicit_handle(handle: &str) -> Result<String, BotError> {
    let h = handle.trim().trim_start_matches('@').to_ascii_lowercase();
    let ok = !h.is_empty()
        && h.chars().count() <= MAX_HANDLE
        && h.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
        && h.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if ok {
        Ok(h)
    } else {
        Err(BotError::Invalid(format!(
            "handle must be 1-{MAX_HANDLE} characters of a-z, 0-9 and '-', starting with a letter or digit"
        )))
    }
}

fn handle_taken(conn: &Connection, user_id: &str, handle: &str, except_bot: Option<&str>) -> rusqlite::Result<bool> {
    let n: i64 = conn.query_row(
        "SELECT COUNT(*) FROM terminal_bots
         WHERE user_id = ?1 AND handle = ?2 AND archived_at IS NULL AND id != ?3",
        params![user_id, handle, except_bot.unwrap_or("")],
        |r| r.get(0),
    )?;
    Ok(n > 0)
}

fn free_derived_handle(conn: &Connection, user_id: &str, name: &str) -> rusqlite::Result<String> {
    let base = derive_handle(name);
    if !handle_taken(conn, user_id, &base, None)? {
        return Ok(base);
    }
    for n in 2..1000 {
        let suffix = format!("-{n}");
        let mut stem = base.clone();
        stem.truncate(MAX_HANDLE - suffix.len());
        let candidate = format!("{}{suffix}", stem.trim_end_matches('-'));
        if !handle_taken(conn, user_id, &candidate, None)? {
            return Ok(candidate);
        }
    }
    Ok(format!("{base}-{}", &uuid::Uuid::new_v4().simple().to_string()[..6]))
}

// --- name / role validation -----------------------------------------------------------

fn clean_name(name: &str) -> Result<String, BotError> {
    let name = clean_plain(name);
    if name.is_empty() {
        return Err(BotError::Invalid("name must not be empty".into()));
    }
    check_len("name", &name, MAX_NAME).map_err(BotError::Invalid)?;
    Ok(name)
}

fn clean_role(role: &str) -> Result<String, BotError> {
    let role = clean_plain(role);
    check_len("role", &role, MAX_ROLE).map_err(BotError::Invalid)?;
    Ok(role)
}

fn clean_group(group: &str) -> Result<Option<String>, BotError> {
    let group = clean_plain(group);
    if group.is_empty() {
        return Ok(None);
    }
    check_len("group", &group, MAX_GROUP).map_err(BotError::Invalid)?;
    Ok(Some(group))
}

// --- space ----------------------------------------------------------------------------

/// Verify an explicit Space belongs to the user.
pub fn require_space(conn: &Connection, user_id: &str, space_id: &str) -> Result<(), BotError> {
    if spaces::space_belongs_to_user(conn, user_id, space_id)? {
        Ok(())
    } else {
        Err(BotError::NotFound("space not found".into()))
    }
}

/// Which Bots / items a list route returns. Mirrors drafts: `space_id=<id>` is that Space
/// only, `unscoped=true` is the Default Space (NULL) only, neither is everything.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SpaceScope<'a> {
    #[default]
    All,
    Space(&'a str),
    Unscoped,
}

impl<'a> SpaceScope<'a> {
    /// Build from query values. `space_id` and `unscoped=true` together are refused.
    pub fn from_query(space_id: Option<&'a str>, unscoped: bool) -> Result<Self, BotError> {
        let space_id = space_id.map(str::trim).filter(|s| !s.is_empty());
        match (space_id, unscoped) {
            (Some(_), true) => Err(BotError::Invalid("use either space_id or unscoped, not both".into())),
            (Some(id), false) => Ok(SpaceScope::Space(id)),
            (None, true) => Ok(SpaceScope::Unscoped),
            (None, false) => Ok(SpaceScope::All),
        }
    }

    /// A named Space must belong to the user.
    pub fn verify(&self, conn: &Connection, user_id: &str) -> Result<(), BotError> {
        match self {
            SpaceScope::Space(id) => require_space(conn, user_id, id),
            _ => Ok(()),
        }
    }

    /// SQL parameters: `(space_id, unscoped_flag)` for
    /// `(?a IS NULL OR space_id = ?a) AND (?b = 0 OR space_id IS NULL)`.
    pub fn sql_params(&self) -> (Option<&'a str>, i64) {
        match self {
            SpaceScope::All => (None, 0),
            SpaceScope::Space(id) => (Some(id), 0),
            SpaceScope::Unscoped => (None, 1),
        }
    }
}

/// Space for a newly adopted Bot: explicit (must be the user's) > the terminal's own
/// group Space > `None` (the Default Space). No Space row is ever created.
pub fn resolve_bot_space(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
    explicit: Option<&str>,
) -> Result<Option<String>, BotError> {
    if let Some(space_id) = explicit.map(str::trim).filter(|s| !s.is_empty()) {
        require_space(conn, user_id, space_id)?;
        return Ok(Some(space_id.to_string()));
    }
    if let Some(space_id) = spaces::resolve_space_id_for_terminal(conn, user_id, terminal_id)? {
        if spaces::space_belongs_to_user(conn, user_id, &space_id)? {
            return Ok(Some(space_id));
        }
    }
    Ok(None)
}

// --- terminals -------------------------------------------------------------------------

/// A terminal row belonging to the user (through its machine): `(machine_id, destroyed, hibernated)`.
pub fn terminal_for_user(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
) -> rusqlite::Result<Option<(String, bool, bool)>> {
    conn.query_row(
        "SELECT ts.machine_id, ts.destroyed_at IS NOT NULL, ts.hibernated_at IS NOT NULL
         FROM terminal_sessions ts JOIN machines m ON m.id = ts.machine_id
         WHERE ts.id = ?1 AND m.user_id = ?2",
        params![terminal_id, user_id],
        |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, bool>(1)?,
                r.get::<_, bool>(2)?,
            ))
        },
    )
    .optional()
}

// --- bots -----------------------------------------------------------------------------

pub struct AdoptRequest<'a> {
    pub terminal_id: &'a str,
    pub name: &'a str,
    pub role: Option<&'a str>,
    pub handle: Option<&'a str>,
    pub space_id: Option<&'a str>,
    /// Make it the Space's manager (clears the flag on the current one). Owner only; the
    /// route refuses a Bot actor before this is reached.
    pub is_manager: bool,
}

/// Manager flags are the owner's to set or clear: a Bot actor never may.
pub fn check_manager_actor(actor: &Actor) -> Result<(), BotError> {
    match actor {
        Actor::Bot(_) => Err(BotError::Forbidden("a bot cannot set or clear manager flags".into())),
        _ => Ok(()),
    }
}

/// A Bot may start and adopt workers only as the manager of its Space, into that Space.
/// `requested_space` None means its own. Returns the Space the new Bot goes into (None:
/// the Default Space).
pub fn check_spawn_actor(
    conn: &Connection,
    user_id: &str,
    bot_id: &str,
    requested_space: Option<&str>,
) -> Result<Option<String>, BotError> {
    let bot = get_bot(conn, user_id, bot_id)?.ok_or_else(|| BotError::NotFound("bot not found".into()))?;
    if !bot.is_manager {
        return Err(BotError::Forbidden("only the Space's manager Bot can start other Bots".into()));
    }
    let requested = requested_space.map(str::trim).filter(|s| !s.is_empty());
    if requested.is_some_and(|space| Some(space) != bot.space_id.as_deref()) {
        return Err(BotError::Forbidden("a manager Bot can only start Bots in its own Space".into()));
    }
    Ok(bot.space_id)
}

/// Clear the manager flag on the Space's current manager (other than `except`).
fn clear_manager(conn: &Connection, user_id: &str, space_id: Option<&str>, except: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE terminal_bots SET is_manager = 0, updated_at = ?1
         WHERE user_id = ?2 AND is_manager = 1 AND archived_at IS NULL
           AND COALESCE(space_id, '') = COALESCE(?3, '') AND id != ?4",
        params![now_ms(), user_id, space_id, except],
    )?;
    Ok(())
}

fn space_has_manager(conn: &Connection, user_id: &str, space_id: Option<&str>, except: &str) -> rusqlite::Result<bool> {
    let n: i64 = conn.query_row(
        "SELECT COUNT(*) FROM terminal_bots
         WHERE user_id = ?1 AND is_manager = 1 AND archived_at IS NULL
           AND COALESCE(space_id, '') = COALESCE(?2, '') AND id != ?3",
        params![user_id, space_id, except],
        |r| r.get(0),
    )?;
    Ok(n > 0)
}

/// Adopt a terminal as a Bot. The terminal must belong to the user and not be destroyed.
pub fn adopt_terminal(
    conn: &Connection,
    user_id: &str,
    req: &AdoptRequest<'_>,
) -> Result<TerminalBotRow, BotError> {
    let terminal_id = req.terminal_id.trim();
    if terminal_id.is_empty() {
        return Err(BotError::Invalid("terminal_id is required".into()));
    }
    let name = clean_name(req.name)?;
    let role = clean_role(req.role.unwrap_or(""))?;
    let structured_sess = match terminal_for_user(conn, user_id, terminal_id)? {
        Some((machine_id, destroyed, hibernated)) => {
            if destroyed {
                return Err(BotError::Invalid("terminal is destroyed".into()));
            }
            if hibernated {
                return Err(BotError::Conflict(
                    "terminal is hibernated; start or use a live terminal instead".into(),
                ));
            }
            if find_bot_for_terminal(conn, user_id, terminal_id)?.is_some()
                || terminal_has_active_bot(conn, terminal_id)?
            {
                return Err(BotError::Conflict("terminal is already a bot".into()));
            }
            Err(machine_id)
        }
        None => {
            let sess = super::agent_sessions::find_session(conn, terminal_id)?
                .filter(|s| s.user_id == user_id)
                .ok_or_else(|| BotError::NotFound("terminal not found".into()))?;
            if find_active_bot_by_structured_session(conn, &sess.id)?.is_some()
                || find_active_bot_by_terminal(conn, &sess.id)?.is_some()
            {
                return Err(BotError::Conflict("terminal is already a bot".into()));
            }
            Ok(sess)
        }
    };

    let (machine_id, structured_session_id, runtime_mode, engine, stored_terminal_id, default_space_id) =
        match structured_sess {
            Ok(sess) => {
                let eng = (!sess.agent_kind.trim().is_empty()).then(|| sess.agent_kind.clone());
                let space = sess.space_id.clone();
                (
                    sess.machine_id,
                    Some(sess.id),
                    "structured",
                    eng,
                    String::new(),
                    space,
                )
            }
            Err(mid) => {
                let eng = agent_runs::latest_for_terminal(conn, terminal_id)?
                    .map(|r| r.agent.as_str().to_string());
                (mid, None, "pty", eng, terminal_id.to_string(), None)
            }
        };

    let space_id = if structured_session_id.is_some() {
        match req.space_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(sid) => {
                if super::spaces::get_space(conn, user_id, sid)?.is_none() {
                    return Err(BotError::NotFound("space not found".into()));
                }
                Some(sid.to_string())
            }
            None => default_space_id,
        }
    } else {
        resolve_bot_space(conn, user_id, terminal_id, req.space_id)?
    };
    let handle = match req.handle.map(str::trim).filter(|h| !h.is_empty()) {
        Some(h) => {
            let h = normalize_explicit_handle(h)?;
            if handle_taken(conn, user_id, &h, None)? {
                return Err(BotError::Conflict(format!("handle @{h} is already in use")));
            }
            h
        }
        None => free_derived_handle(conn, user_id, &name)?,
    };
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    if req.is_manager {
        clear_manager(&tx, user_id, space_id.as_deref(), &id)?;
    }
    tx.execute(
        "INSERT INTO terminal_bots
            (id, user_id, space_id, terminal_id, machine_id, name, handle, role, engine,
             runtime_mode, structured_session_id, created_at, updated_at, is_manager)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12, ?13)",
        params![
            id,
            user_id,
            space_id,
            stored_terminal_id,
            machine_id,
            name,
            handle,
            role,
            engine,
            runtime_mode,
            structured_session_id,
            now,
            req.is_manager
        ],
    )
    .map_err(|e| match e {
        rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::ConstraintViolation => {
            BotError::Conflict("terminal or handle is already in use".into())
        }
        other => BotError::Db(other),
    })?;
    tx.commit()?;
    if let Some(ref sid) = structured_session_id {
        let _ = super::bot_items::update_bot_profile(
            conn,
            user_id,
            sid,
            super::bot_items::BotProfilePatch {
                handle: Some(Some(handle.as_str())),
                space_id: space_id.as_deref().map(Some),
                persistent: Some(true),
            },
        );
        conn.execute(
            "UPDATE terminal_bots SET dossier_notices = 0 WHERE id = ?1",
            params![id],
        )?;
    } else if agent_runs::latest_is_hooked_claude_bot(conn, terminal_id)? {
        // A Claude started for a Bot (agent run with `bot: true`) has the dossier through its
        // own hooks: no typed notice for it.
        conn.execute("UPDATE terminal_bots SET dossier_notices = 0 WHERE id = ?1", params![id])?;
    }
    let bot = get_bot(conn, user_id, &id)?.ok_or_else(|| BotError::NotFound("bot not found".into()))?;
    // Any other adopted terminal gets no hook injection: queue the one-line dossier notice.
    if structured_session_id.is_none() {
        super::bot_dossier::ensure_notice(conn, &bot)?;
    }
    Ok(bot)
}

fn terminal_has_active_bot(conn: &Connection, terminal_id: &str) -> rusqlite::Result<bool> {
    let tid = terminal_id.trim();
    if tid.is_empty() {
        return Ok(false);
    }
    let n: i64 = conn.query_row(
        "SELECT COUNT(*) FROM terminal_bots WHERE terminal_id = ?1 AND archived_at IS NULL",
        params![tid],
        |r| r.get(0),
    )?;
    Ok(n > 0)
}

fn terminal_owned_by_other_active_bot(
    conn: &Connection,
    terminal_id: &str,
    except_bot_id: &str,
) -> rusqlite::Result<bool> {
    let tid = terminal_id.trim();
    if tid.is_empty() {
        return Ok(false);
    }
    let n: i64 = conn.query_row(
        "SELECT COUNT(*) FROM terminal_bots
         WHERE archived_at IS NULL AND id != ?2
           AND (
             terminal_id = ?1
             OR EXISTS (
               SELECT 1 FROM terminal_bot_sessions s
               WHERE s.bot_id = terminal_bots.id AND s.terminal_id = ?1
             )
           )",
        params![tid, except_bot_id],
        |r| r.get(0),
    )?;
    Ok(n > 0)
}

/// Any Bot (archived or not) by id, regardless of owner (for hub-internal tasks).
pub fn find_bot_by_id(conn: &Connection, id: &str) -> rusqlite::Result<Option<TerminalBotRow>> {
    conn.query_row(
        &format!("SELECT {BOT_COLUMNS} FROM terminal_bots WHERE id = ?1"),
        params![id],
        bot_row,
    )
    .optional()
}

/// Own chats of a machine's Bots that count as awake though their terminal was destroyed.
pub fn orphaned_primary_terminals(
    conn: &Connection,
    machine_id: &str,
) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT b.terminal_id FROM terminal_bots b
         JOIN terminal_sessions t ON t.id = b.terminal_id
         WHERE t.machine_id = ?1 AND t.destroyed_at IS NOT NULL
           AND b.archived_at IS NULL AND b.sleep_state = 'active'
           AND b.runtime_mode != 'structured'",
    )?;
    let ids = stmt.query_map(params![machine_id], |r| r.get(0))?.collect();
    ids
}

/// The non-archived Bot on a terminal, regardless of owner (for hub-internal machine handlers).
/// Matches either the Bot's primary `terminal_id` or any additional 1:N session attached to it.
pub fn find_active_bot_by_terminal(
    conn: &Connection,
    terminal_id: &str,
) -> rusqlite::Result<Option<TerminalBotRow>> {
    let tid = terminal_id.trim();
    if tid.is_empty() {
        return Ok(None);
    }
    conn.query_row(
        &format!(
            "SELECT {BOT_COLUMNS} FROM terminal_bots
             WHERE archived_at IS NULL
               AND (
                 terminal_id = ?1
                 OR EXISTS (
                   SELECT 1 FROM terminal_bot_sessions s
                   WHERE s.bot_id = terminal_bots.id AND s.terminal_id = ?1
                 )
               )
             LIMIT 1"
        ),
        params![tid],
        bot_row,
    )
    .optional()
}

/// All non-archived Bots hosted on `machine_id`.
pub fn list_active_bots_on_machine(
    conn: &Connection,
    machine_id: &str,
) -> rusqlite::Result<Vec<TerminalBotRow>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {BOT_COLUMNS} FROM terminal_bots
         WHERE machine_id = ?1 AND archived_at IS NULL
         ORDER BY created_at ASC, rowid ASC"
    ))?;
    let rows = stmt.query_map(params![machine_id], bot_row)?;
    rows.collect()
}

/// Active (non-hibernated, non-destroyed) secondary session belonging to a non-archived Bot.
#[derive(Debug, Clone)]
pub struct ActiveBotSubSession {
    pub bot: TerminalBotRow,
    pub terminal_id: String,
    pub created_at: i64,
}

/// List non-hibernated, non-destroyed secondary Bot sessions (`terminal_bot_sessions`) on
/// `machine_id` so the idle reaper can hibernate idle sub-sessions independently of the Bot's
/// primary session (even when the Bot's primary session is busy or pinned `keep_awake`).
pub fn list_active_bot_sub_sessions_on_machine(
    conn: &Connection,
    machine_id: &str,
) -> rusqlite::Result<Vec<ActiveBotSubSession>> {
    let bot_cols = BOT_COLUMNS
        .split(',')
        .map(|c| format!("b.{}", c.trim()))
        .collect::<Vec<_>>()
        .join(", ");
    let mut stmt = conn.prepare(&format!(
        "SELECT {bot_cols}, s.terminal_id AS session_terminal_id, s.created_at AS session_created_at
         FROM terminal_bot_sessions s
         INNER JOIN terminal_bots b ON b.id = s.bot_id
         INNER JOIN terminal_sessions ts ON ts.id = s.terminal_id
         WHERE b.machine_id = ?1
           AND b.archived_at IS NULL
           AND s.terminal_id != b.terminal_id
           AND ts.destroyed_at IS NULL
           AND ts.hibernated_at IS NULL
         ORDER BY s.created_at ASC, s.rowid ASC"
    ))?;
    let rows = stmt.query_map(params![machine_id], |r| {
        Ok(ActiveBotSubSession {
            bot: bot_row(r)?,
            terminal_id: r.get("session_terminal_id")?,
            created_at: r.get("session_created_at")?,
        })
    })?;
    rows.collect()
}

/// Whether a specific terminal has pending prompts, asks, or Bot messages waiting to be typed.
pub fn has_pending_deliveries_for_terminal(
    conn: &Connection,
    terminal_id: &str,
) -> rusqlite::Result<bool> {
    let queued: i64 = conn.query_row(
        "SELECT COUNT(*) FROM terminal_prompt_queue
         WHERE terminal_id = ?1 AND status = 'queued'",
        params![terminal_id],
        |r| r.get(0),
    )?;
    if queued > 0 {
        return Ok(true);
    }
    let asks: i64 = conn.query_row(
        "SELECT COUNT(*) FROM bot_asks
         WHERE terminal_id = ?1 AND status IN ('answered', 'skipped')
           AND delivery_status IN ('pending', 'held_waking', 'held_typing', 'held_confirmation', 'held_no_agent')",
        params![terminal_id],
        |r| r.get(0),
    )?;
    if asks > 0 {
        return Ok(true);
    }
    let msgs: i64 = conn.query_row(
        "SELECT COUNT(*) FROM bot_messages
         WHERE chat = ?1
           AND delivery_status IN ('pending', 'held_waking', 'held_typing', 'held_confirmation', 'held_no_agent', 'sending')",
        params![terminal_id],
        |r| r.get(0),
    )?;
    Ok(msgs > 0)
}

/// Clear `dossier_notices` on a Bot (e.g. after a Claude Bot wakes with hook-based dossier
/// injection) and cancel any pending typed notices so it does not receive duplicate delivery.
pub fn disable_dossier_notices_for_hooked_bot(
    conn: &Connection,
    bot_id: &str,
) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "UPDATE terminal_bots SET dossier_notices = 0, updated_at = ?1
         WHERE id = ?2 AND archived_at IS NULL AND dossier_notices != 0",
        params![now_ms(), bot_id],
    )?;
    if changed > 0 {
        super::bot_dossier::close_notices_for_bot(conn, bot_id)?;
    }
    Ok(changed > 0)
}

/// Atomically transition a non-archived Bot's `sleep_state` if its current state is in
/// `from_states`. When `hibernated_at` is `Some(val)`, updates `hibernated_at` to `val`
/// (`Some(None)` clears it to `NULL`); `None` leaves `hibernated_at` unchanged.
/// Returns `true` iff the row was updated.
pub fn compare_and_set_sleep_state(
    conn: &Connection,
    bot_id: &str,
    from_states: &[BotSleepState],
    to_state: BotSleepState,
    hibernated_at: Option<Option<i64>>,
) -> rusqlite::Result<bool> {
    if from_states.is_empty() {
        return Ok(false);
    }
    let allowed = from_states
        .iter()
        .map(|s| format!("'{}'", s.as_str()))
        .collect::<Vec<_>>()
        .join(", ");
    let now = now_ms();
    let changed = match hibernated_at {
        Some(ts) => conn.execute(
            &format!(
                "UPDATE terminal_bots
                 SET sleep_state = ?1, hibernated_at = ?2, updated_at = ?3
                 WHERE id = ?4 AND archived_at IS NULL AND sleep_state IN ({allowed})"
            ),
            params![to_state.as_str(), ts, now, bot_id],
        )?,
        None => conn.execute(
            &format!(
                "UPDATE terminal_bots
                 SET sleep_state = ?1, updated_at = ?2
                 WHERE id = ?3 AND archived_at IS NULL AND sleep_state IN ({allowed})"
            ),
            params![to_state.as_str(), now, bot_id],
        )?,
    };
    Ok(changed > 0)
}

/// Persist full hibernation metadata when the node confirms `TerminalHibernated`.
pub fn mark_hibernated(
    conn: &Connection,
    bot_id: &str,
    hibernated_at: i64,
    resume_json: &str,
    agent_session_ref: Option<&str>,
    engine: Option<&str>,
) -> rusqlite::Result<bool> {
    let now = now_ms();
    let changed = conn.execute(
        "UPDATE terminal_bots
         SET sleep_state = 'hibernated',
             hibernated_at = ?1,
             resume_json = ?2,
             agent_session_ref = COALESCE(?3, agent_session_ref),
             engine = COALESCE(?4, engine),
             updated_at = ?5
         WHERE id = ?6 AND archived_at IS NULL",
        params![hibernated_at, resume_json, agent_session_ref, engine, now, bot_id],
    )?;
    Ok(changed > 0)
}

/// Point a Bot at the session a recall (撤回) left its agent on: `agent_session_ref`
/// (`None` when nothing was left, so it wakes as a new conversation) and, when it has a
/// hibernation snapshot, that snapshot with its resume command swapped.
pub fn set_rewound_session(
    conn: &Connection,
    bot_id: &str,
    agent_session_ref: Option<&str>,
    engine: RunAgent,
    resume_json: Option<&str>,
) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "UPDATE terminal_bots
         SET agent_session_ref = ?1,
             engine = ?2,
             resume_json = COALESCE(?3, resume_json),
             updated_at = ?4
         WHERE id = ?5 AND archived_at IS NULL",
        params![
            agent_session_ref,
            engine.as_str(),
            resume_json,
            now_ms(),
            bot_id
        ],
    )?;
    Ok(changed > 0)
}

/// Update a Bot's saved `resume_json` and clear `agent_session_ref` on both
/// `terminal_bots` and its primary `terminal_sessions` row so the next wake
/// starts a fresh conversation while preserving `cwd`, `engine`, model/effort
/// flags, dossier, memory, group memberships, and `terminal_id`.
pub fn clear_resume_session(
    conn: &Connection,
    bot_id: &str,
    terminal_id: &str,
    resume_json: &str,
) -> rusqlite::Result<bool> {
    let now = now_ms();
    let changed = conn.execute(
        "UPDATE terminal_bots
         SET resume_json = ?1,
             agent_session_ref = NULL,
             updated_at = ?2
         WHERE id = ?3 AND archived_at IS NULL",
        params![resume_json, now, bot_id],
    )?;
    if !terminal_id.trim().is_empty() {
        let _ = conn.execute(
            "UPDATE terminal_sessions
             SET resume_json = ?1,
                 agent_session_ref = NULL
             WHERE id = ?2 AND destroyed_at IS NULL",
            params![resume_json, terminal_id],
        );
    }
    Ok(changed > 0)
}

/// Persist updated runtime target when switching a Bot to a different coding agent.
/// Updates `engine` and `resume_json` (clearing `resume_argv`), clears `agent_session_ref`
/// so the old engine's session id is never reused for offline transcript reading, and sets
/// `dossier_notices` (`false` for hooked Claude, `true` for Codex/Antigravity).
pub fn set_runtime_target(
    conn: &Connection,
    bot_id: &str,
    target_agent: RunAgent,
    resume_json: &str,
    dossier_notices: bool,
) -> rusqlite::Result<bool> {
    let now = now_ms();
    let changed = conn.execute(
        "UPDATE terminal_bots
         SET engine = ?1,
             resume_json = ?2,
             agent_session_ref = NULL,
             dossier_notices = ?3,
             updated_at = ?4
         WHERE id = ?5 AND archived_at IS NULL",
        params![
            target_agent.as_str(),
            resume_json,
            dossier_notices as i64,
            now,
            bot_id
        ],
    )?;
    if changed > 0 {
        if !dossier_notices {
            super::bot_dossier::close_notices_for_bot(conn, bot_id)?;
        } else if let Some(bot) = find_bot_by_id(conn, bot_id)? {
            super::bot_dossier::ensure_notice(conn, &bot)?;
        }
    }
    Ok(changed > 0)
}

/// Update a non-archived Bot's `runtime_mode` (`"pty"` or `"structured"`) and bound
/// `structured_session_id`.
pub fn update_bot_runtime_mode(
    conn: &Connection,
    bot_id: &str,
    runtime_mode: &str,
    structured_session_id: Option<&str>,
) -> rusqlite::Result<bool> {
    let now = now_ms();
    let changed = conn.execute(
        "UPDATE terminal_bots
         SET runtime_mode = ?1,
             structured_session_id = ?2,
             updated_at = ?3
         WHERE id = ?4 AND archived_at IS NULL",
        params![runtime_mode, structured_session_id, now, bot_id],
    )?;
    Ok(changed > 0)
}

/// Look up the active (non-archived) Terminal Bot bound to a structured `agent_sessions.id`.
pub fn find_active_bot_by_structured_session(
    conn: &Connection,
    session_id: &str,
) -> rusqlite::Result<Option<TerminalBotRow>> {
    let sid = session_id.trim();
    if sid.is_empty() {
        return Ok(None);
    }
    conn.query_row(
        &format!(
            "SELECT {BOT_COLUMNS} FROM terminal_bots
             WHERE structured_session_id = ?1 AND archived_at IS NULL
             LIMIT 1"
        ),
        params![sid],
        bot_row,
    )
    .optional()
}

/// Persist a structured Bot's mode, bound session, engine, and Active sleep state.
pub fn set_structured_runtime(
    conn: &Connection,
    bot_id: &str,
    engine: &str,
    structured_session_id: &str,
    clear_agent_session_ref: bool,
) -> rusqlite::Result<bool> {
    let now = now_ms();
    let changed = if clear_agent_session_ref {
        conn.execute(
            "UPDATE terminal_bots
             SET runtime_mode = 'structured',
                 structured_session_id = ?1,
                 engine = ?2,
                 sleep_state = 'active',
                 hibernated_at = NULL,
                 agent_session_ref = NULL,
                 updated_at = ?3
             WHERE id = ?4 AND archived_at IS NULL",
            params![structured_session_id, engine, now, bot_id],
        )?
    } else {
        conn.execute(
            "UPDATE terminal_bots
             SET runtime_mode = 'structured',
                 structured_session_id = ?1,
                 engine = ?2,
                 sleep_state = 'active',
                 hibernated_at = NULL,
                 updated_at = ?3
             WHERE id = ?4 AND archived_at IS NULL",
            params![structured_session_id, engine, now, bot_id],
        )?
    };
    Ok(changed > 0)
}

/// Bind a new structured `agent_sessions.id` to a Bot without modifying its persisted
/// default `engine` preference (used by temporary conversation-scoped engine switches).
pub fn set_structured_session_preserving_engine(
    conn: &Connection,
    bot_id: &str,
    structured_session_id: &str,
    clear_agent_session_ref: bool,
) -> rusqlite::Result<bool> {
    let now = now_ms();
    let changed = if clear_agent_session_ref {
        conn.execute(
            "UPDATE terminal_bots
             SET runtime_mode = 'structured',
                 structured_session_id = ?1,
                 sleep_state = 'active',
                 hibernated_at = NULL,
                 agent_session_ref = NULL,
                 updated_at = ?2
             WHERE id = ?3 AND archived_at IS NULL",
            params![structured_session_id, now, bot_id],
        )?
    } else {
        conn.execute(
            "UPDATE terminal_bots
             SET runtime_mode = 'structured',
                 structured_session_id = ?1,
                 sleep_state = 'active',
                 hibernated_at = NULL,
                 updated_at = ?2
             WHERE id = ?3 AND archived_at IS NULL",
            params![structured_session_id, now, bot_id],
        )?
    };
    Ok(changed > 0)
}

/// Transition a structured Bot back to PTY mode, persisting optional carried-over
/// `agent_session_ref` + `resume_json` and marking the PTY `hibernated` so the caller
/// can immediately wake it via `ensure_bot_awake`.
pub fn restore_pty_from_structured(
    conn: &Connection,
    bot_id: &str,
    terminal_id: &str,
    engine: Option<&str>,
    agent_session_ref: Option<&str>,
    resume_json: &str,
    hibernated_at: i64,
) -> rusqlite::Result<bool> {
    let now = now_ms();
    let changed = conn.execute(
        "UPDATE terminal_bots
         SET runtime_mode = 'pty',
             structured_session_id = NULL,
             engine = COALESCE(?1, engine),
             agent_session_ref = ?2,
             resume_json = ?3,
             sleep_state = 'hibernated',
             hibernated_at = ?4,
             updated_at = ?5
         WHERE id = ?6 AND archived_at IS NULL",
        params![
            engine,
            agent_session_ref,
            resume_json,
            hibernated_at,
            now,
            bot_id
        ],
    )?;
    if !terminal_id.trim().is_empty() {
        let _ = conn.execute(
            "UPDATE terminal_sessions
             SET resume_json = ?1,
                 agent_session_ref = ?2,
                 hibernated_at = COALESCE(hibernated_at, ?3)
             WHERE id = ?4 AND destroyed_at IS NULL",
            params![resume_json, agent_session_ref, hibernated_at, terminal_id],
        );
    }
    Ok(changed > 0)
}

/// Whether this Bot has any pending/in-flight outbound delivery (message, ask answer,
/// dossier notice) or a currently running routine. Used by the idle reaper to avoid
/// hibernating a Bot that has work waiting to be delivered or in flight.
pub fn has_pending_deliveries_or_running_routines(
    conn: &Connection,
    bot_id: &str,
) -> rusqlite::Result<bool> {
    let msg_retryable = super::bot_messages::RETRYABLE
        .iter()
        .map(|s| format!("'{s}'"))
        .collect::<Vec<_>>()
        .join(", ");
    let ask_retryable = super::bot_asks::RETRYABLE
        .iter()
        .map(|s| format!("'{s}'"))
        .collect::<Vec<_>>()
        .join(", ");
    let has_msg: bool = conn.query_row(
        &format!(
            "SELECT EXISTS(SELECT 1 FROM bot_messages
             WHERE to_bot_id = ?1 AND delivery_status IN ({msg_retryable}, 'sending'))"
        ),
        params![bot_id],
        |r| r.get(0),
    )?;
    if has_msg {
        return Ok(true);
    }
    let has_ask: bool = conn.query_row(
        &format!(
            "SELECT EXISTS(SELECT 1 FROM bot_asks
             WHERE bot_id = ?1 AND delivery_status IN ({ask_retryable}, 'sending'))"
        ),
        params![bot_id],
        |r| r.get(0),
    )?;
    if has_ask {
        return Ok(true);
    }
    let has_dossier: bool = conn.query_row(
        &format!(
            "SELECT EXISTS(SELECT 1 FROM bot_dossier_notices
             WHERE bot_id = ?1 AND status IN ({ask_retryable}, 'sending'))"
        ),
        params![bot_id],
        |r| r.get(0),
    )?;
    if has_dossier {
        return Ok(true);
    }
    let has_routine: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM bot_routine_runs rr
         JOIN bot_routines r ON r.id = rr.routine_id
         WHERE r.bot_id = ?1 AND rr.status = 'running')",
        params![bot_id],
        |r| r.get(0),
    )?;
    Ok(has_routine)
}

/// Any Bot (archived or not) by id.
pub fn get_bot(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<Option<TerminalBotRow>> {
    conn.query_row(
        &format!("SELECT {BOT_COLUMNS} FROM terminal_bots WHERE id = ?1 AND user_id = ?2"),
        params![id, user_id],
        bot_row,
    )
    .optional()
}

/// Non-archived Bot owned by `user_id` matching `handle` (case-insensitive).
pub fn find_active_bot_by_handle(
    conn: &Connection,
    user_id: &str,
    handle: &str,
) -> rusqlite::Result<Option<TerminalBotRow>> {
    let clean = handle.trim().trim_start_matches('@');
    if clean.is_empty() {
        return Ok(None);
    }
    conn.query_row(
        &format!(
            "SELECT {BOT_COLUMNS} FROM terminal_bots
             WHERE user_id = ?1 AND LOWER(handle) = LOWER(?2) AND archived_at IS NULL
             LIMIT 1"
        ),
        params![user_id, clean],
        bot_row,
    )
    .optional()
}

/// The non-archived Bot on a terminal or structured session, if any (primary, structured, or attached 1:N session).
pub fn find_bot_for_terminal(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
) -> rusqlite::Result<Option<TerminalBotRow>> {
    let tid = terminal_id.trim();
    if tid.is_empty() {
        return Ok(None);
    }
    conn.query_row(
        &format!(
            "SELECT {BOT_COLUMNS} FROM terminal_bots
             WHERE user_id = ?1 AND archived_at IS NULL
               AND (
                 terminal_id = ?2
                 OR structured_session_id = ?2
                 OR EXISTS (
                   SELECT 1 FROM terminal_bot_sessions s
                   WHERE s.bot_id = terminal_bots.id AND s.terminal_id = ?2
                 )
               )
             LIMIT 1"
        ),
        params![user_id, tid],
        bot_row,
    )
    .optional()
}

/// An additional 1:N terminal session linked to a Bot (AI Member).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BotSessionLink {
    pub terminal_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_ref: Option<String>,
    /// The id of that task (`task_ids`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    pub created_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hibernated_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sleep_state: Option<BotSleepState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_message_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope_label: Option<String>,
}

/// Read `(scope_key, binding_version)` for a `(bot_id, terminal_id)` row in `terminal_bot_sessions`.
pub fn get_session_binding(
    conn: &Connection,
    bot_id: &str,
    terminal_id: &str,
) -> rusqlite::Result<Option<(Option<String>, i64)>> {
    conn.query_row(
        "SELECT scope_key, binding_version FROM terminal_bot_sessions
         WHERE bot_id = ?1 AND terminal_id = ?2",
        params![bot_id, terminal_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
}

/// Whether `terminal_id` is either the Bot's primary terminal or an attached 1:N session.
pub fn terminal_belongs_to_bot(
    conn: &Connection,
    bot: &TerminalBotRow,
    terminal_id: &str,
) -> rusqlite::Result<bool> {
    let tid = terminal_id.trim();
    if tid.is_empty() {
        return Ok(false);
    }
    if !bot.terminal_id.is_empty() && bot.terminal_id == tid {
        return Ok(true);
    }
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM terminal_bot_sessions WHERE bot_id = ?1 AND terminal_id = ?2)",
        params![bot.id, tid],
        |r| r.get(0),
    )?;
    Ok(exists)
}

/// Attach a terminal session to a non-archived Bot so a single AI Member can own
/// multiple parallel or historical conversations (0..N equal clone sessions).
/// If the Bot currently has `terminal_id == ""`, promotes the attached session to
/// `terminal_bots.terminal_id` seamlessly.
pub fn attach_session(
    conn: &Connection,
    user_id: &str,
    bot_id: &str,
    terminal_id: &str,
    task_ref: Option<&str>,
) -> Result<BotSessionLink, BotError> {
    let tid = terminal_id.trim();
    if tid.is_empty() {
        return Err(BotError::Invalid("terminal_id is required".to_string()));
    }
    let bot = get_bot(conn, user_id, bot_id)?
        .ok_or_else(|| BotError::NotFound("bot not found".to_string()))?;
    if bot.archived_at.is_some() {
        return Err(BotError::Conflict("cannot attach session to archived bot".to_string()));
    }
    let clean_task_ref = task_ref.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    let now = now_ms();
    conn.execute(
        "INSERT INTO terminal_bot_sessions (bot_id, terminal_id, task_ref, created_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(terminal_id) DO UPDATE SET
           bot_id = excluded.bot_id,
           task_ref = COALESCE(excluded.task_ref, terminal_bot_sessions.task_ref)",
        params![bot.id, tid, clean_task_ref, now],
    )?;
    let has_structured_primary = bot.runtime_mode.eq_ignore_ascii_case("structured")
        && bot
            .structured_session_id
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty());
    if bot.terminal_id.trim().is_empty() && !has_structured_primary {
        let hibernated_at: Option<i64> = conn
            .query_row(
                "SELECT hibernated_at FROM terminal_sessions WHERE id = ?1",
                params![tid],
                |r| r.get(0),
            )
            .optional()?
            .flatten();
        let sleep_state = if hibernated_at.is_some() { "hibernated" } else { "active" };
        conn.execute(
            "UPDATE terminal_bots
             SET terminal_id = ?1, sleep_state = ?2, hibernated_at = ?3, updated_at = ?4
             WHERE id = ?5 AND archived_at IS NULL AND terminal_id = ''",
            params![tid, sleep_state, hibernated_at, now, bot.id],
        )
        .map_err(|e| match e {
            rusqlite::Error::SqliteFailure(f, _)
                if f.code == rusqlite::ErrorCode::ConstraintViolation =>
            {
                BotError::Conflict("terminal is already attached to another bot".into())
            }
            other => BotError::Db(other),
        })?;
    }
    let (scope_key, scope_label): (Option<String>, Option<String>) = conn
        .query_row(
            "SELECT s.scope_key, ms.label
             FROM terminal_bot_sessions s
             LEFT JOIN bot_memory_scopes ms ON ms.bot_id = s.bot_id AND ms.scope_key = s.scope_key
             WHERE s.bot_id = ?1 AND s.terminal_id = ?2",
            params![bot.id, tid],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .unwrap_or((None, None));
    let task_id = conn.query_row("SELECT task_id FROM terminal_bot_sessions WHERE terminal_id = ?1", params![tid], |r| r.get(0))?;
    Ok(BotSessionLink {
        terminal_id: tid.to_string(),
        task_ref: clean_task_ref,
        task_id,
        created_at: now,
        hibernated_at: None,
        sleep_state: None,
        title: None,
        last_message_at: None,
        scope_key,
        scope_label,
    })
}

/// Rewire a secondary Bot session link (`terminal_bot_sessions.terminal_id`) from
/// `old_terminal_id` to `new_terminal_id` when upgrading a legacy PTY clone to a Native
/// Structured `agent_sessions` row, preserving `bot_id`, `task_ref`, `scope_key`,
/// `binding_version`, and `created_at`. Returns the owning `bot_id` if a row was updated.
pub fn rewire_session_terminal_id(
    conn: &Connection,
    old_terminal_id: &str,
    new_terminal_id: &str,
) -> rusqlite::Result<Option<String>> {
    let old_tid = old_terminal_id.trim();
    let new_tid = new_terminal_id.trim();
    if old_tid.is_empty() || new_tid.is_empty() || old_tid == new_tid {
        return Ok(None);
    }
    let bot_id: Option<String> = conn
        .query_row(
            "SELECT bot_id FROM terminal_bot_sessions WHERE terminal_id = ?1",
            params![old_tid],
            |r| r.get(0),
        )
        .optional()?;
    let Some(bot_id) = bot_id else {
        return Ok(None);
    };
    conn.execute(
        "UPDATE terminal_bot_sessions
         SET terminal_id = ?2
         WHERE terminal_id = ?1",
        params![old_tid, new_tid],
    )?;
    Ok(Some(bot_id))
}

/// Detach a session from `terminal_bot_sessions` AND decouple `terminal_bots.terminal_id`
/// if it was a Bot's primary session: promotes the most recent remaining non-destroyed
/// session in `terminal_bot_sessions` (ordered by `created_at DESC`) or sets `terminal_id = ''`
/// when 0 sessions remain. NEVER sets `archived_at`.
/// Returns the affected `bot_id` (if any) so callers can invalidate cache & broadcast updates.
pub fn detach_session(conn: &Connection, terminal_id: &str) -> rusqlite::Result<Option<String>> {
    let tid = terminal_id.trim();
    if tid.is_empty() {
        return Ok(None);
    }
    let session_bot_id: Option<String> = conn
        .query_row(
            "SELECT bot_id FROM terminal_bot_sessions WHERE terminal_id = ?1",
            params![tid],
            |r| r.get(0),
        )
        .optional()?;
    conn.execute(
        "DELETE FROM terminal_bot_sessions WHERE terminal_id = ?1",
        params![tid],
    )?;

    let primary_bot_id: Option<String> = conn
        .query_row(
            "SELECT id FROM terminal_bots WHERE terminal_id = ?1 AND archived_at IS NULL LIMIT 1",
            params![tid],
            |r| r.get(0),
        )
        .optional()?;

    if let Some(bot_id) = primary_bot_id {
        let next_session: Option<(String, Option<i64>)> = conn
            .query_row(
                "SELECT s.terminal_id, ts.hibernated_at
                 FROM terminal_bot_sessions s
                 LEFT JOIN terminal_sessions ts ON ts.id = s.terminal_id
                 WHERE s.bot_id = ?1
                   AND s.terminal_id != ''
                   AND (ts.id IS NULL OR ts.destroyed_at IS NULL)
                 ORDER BY s.created_at DESC, s.rowid DESC
                 LIMIT 1",
                params![bot_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let now = now_ms();
        match next_session {
            Some((next_tid, next_hibernated_at)) => {
                let next_sleep = if next_hibernated_at.is_some() {
                    "hibernated"
                } else {
                    "active"
                };
                conn.execute(
                    "UPDATE terminal_bots
                     SET terminal_id = ?1, sleep_state = ?2, hibernated_at = ?3, updated_at = ?4
                     WHERE id = ?5",
                    params![next_tid, next_sleep, next_hibernated_at, now, bot_id],
                )?;
            }
            None => {
                conn.execute(
                    "UPDATE terminal_bots
                     SET terminal_id = '', sleep_state = 'active', hibernated_at = NULL, updated_at = ?1
                     WHERE id = ?2",
                    params![now, bot_id],
                )?;
            }
        }
        return Ok(Some(bot_id));
    }

    Ok(session_bot_id)
}

pub(crate) fn list_sessions_by_bot(
    conn: &Connection,
    user_id: &str,
) -> rusqlite::Result<HashMap<String, Vec<BotSessionLink>>> {
    let mut stmt = conn.prepare(
        "SELECT s.bot_id, s.terminal_id,
                -- An item's task as it's numbered now
                COALESCE((SELECT c.task_ref FROM bot_item_cloud c WHERE c.task_id = s.task_id AND c.gone = 0 AND c.task_ref IS NOT NULL LIMIT 1), s.task_ref),
                s.created_at,
                ts.hibernated_at,
                COALESCE(
                    NULLIF(TRIM(ts.custom_title), ''),
                    NULLIF(TRIM(ts.title), ''),
                    NULLIF(TRIM(ags.title), '')
                ),
                COALESCE(ts.last_message_at, ags.updated_at),
                s.scope_key,
                ms.label,
                s.task_id
         FROM terminal_bot_sessions s
         INNER JOIN terminal_bots b ON b.id = s.bot_id
         LEFT JOIN terminal_sessions ts ON ts.id = s.terminal_id
         LEFT JOIN agent_sessions ags ON ags.id = s.terminal_id
         LEFT JOIN bot_memory_scopes ms ON ms.bot_id = s.bot_id AND ms.scope_key = s.scope_key
         WHERE b.user_id = ?1
           AND b.archived_at IS NULL
           AND (ts.id IS NULL OR ts.destroyed_at IS NULL)
         ORDER BY s.created_at DESC",
    )?;
    let mut map: HashMap<String, Vec<BotSessionLink>> = HashMap::new();
    let rows = stmt.query_map(params![user_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            BotSessionLink {
                terminal_id: r.get(1)?,
                task_ref: r.get(2)?,
                task_id: r.get(9)?,
                created_at: r.get(3)?,
                hibernated_at: r.get(4)?,
                sleep_state: None,
                title: r.get(5)?,
                last_message_at: r.get(6)?,
                scope_key: r.get(7)?,
                scope_label: r.get(8)?,
            },
        ))
    })?;
    for row in rows {
        let (bot_id, link) = row?;
        map.entry(bot_id).or_default().push(link);
    }
    Ok(map)
}

/// The Space's non-archived manager (`None` space: the Default Space), if it has one.
pub fn find_manager(
    conn: &Connection,
    user_id: &str,
    space_id: Option<&str>,
) -> rusqlite::Result<Option<TerminalBotRow>> {
    conn.query_row(
        &format!(
            "SELECT {BOT_COLUMNS} FROM terminal_bots
             WHERE user_id = ?1 AND is_manager = 1 AND archived_at IS NULL
               AND COALESCE(space_id, '') = COALESCE(?2, '')
             ORDER BY created_at ASC, rowid ASC LIMIT 1"
        ),
        params![user_id, space_id],
        bot_row,
    )
    .optional()
}

/// Machines holding the terminals of the Space's non-archived Bots, oldest Bot first.
pub fn space_bot_machines(
    conn: &Connection,
    user_id: &str,
    space_id: Option<&str>,
) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT machine_id FROM terminal_bots
         WHERE user_id = ?1 AND archived_at IS NULL
           AND COALESCE(space_id, '') = COALESCE(?2, '')
         ORDER BY created_at ASC, rowid ASC",
    )?;
    let rows = stmt.query_map(params![user_id, space_id], |r| r.get::<_, String>(0))?;
    let mut machines = Vec::new();
    for machine in rows {
        let machine = machine?;
        if !machines.contains(&machine) {
            machines.push(machine);
        }
    }
    Ok(machines)
}

pub fn list_bots(
    conn: &Connection,
    user_id: &str,
    scope: SpaceScope<'_>,
) -> Result<Vec<TerminalBotRow>, BotError> {
    scope.verify(conn, user_id)?;
    let (space_id, unscoped) = scope.sql_params();
    let mut stmt = conn.prepare(&format!(
        "SELECT {BOT_COLUMNS} FROM terminal_bots
         WHERE user_id = ?1 AND archived_at IS NULL AND (?2 IS NULL OR space_id = ?2) AND (?3 = 0 OR space_id IS NULL)
         ORDER BY created_at ASC, rowid ASC"
    ))?;
    let rows = stmt.query_map(params![user_id, space_id, unscoped], bot_row)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// List non-archived Bots in Spaces where `user_id` is an invited member.
pub fn list_shared_bots_for_user(
    conn: &Connection,
    user_id: &str,
    scope: SpaceScope<'_>,
) -> rusqlite::Result<Vec<TerminalBotRow>> {
    match scope {
        SpaceScope::Unscoped => Ok(Vec::new()),
        SpaceScope::Space(sid) => {
            let mut stmt = conn.prepare(&format!(
                "SELECT {} FROM terminal_bots tb
                 JOIN space_members sm ON sm.space_id = tb.space_id
                 WHERE sm.user_id = ?1 AND tb.space_id = ?2 AND tb.user_id != ?1 AND tb.archived_at IS NULL
                 ORDER BY tb.created_at ASC, tb.rowid ASC",
                BOT_COLUMNS
                    .split(',')
                    .map(|c| format!("tb.{}", c.trim()))
                    .collect::<Vec<_>>()
                    .join(", ")
            ))?;
            let rows = stmt.query_map(params![user_id, sid], bot_row)?;
            rows.collect()
        }
        SpaceScope::All => {
            let mut stmt = conn.prepare(&format!(
                "SELECT {} FROM terminal_bots tb
                 JOIN space_members sm ON sm.space_id = tb.space_id
                 WHERE sm.user_id = ?1 AND tb.user_id != ?1 AND tb.archived_at IS NULL
                 ORDER BY tb.created_at ASC, tb.rowid ASC",
                BOT_COLUMNS
                    .split(',')
                    .map(|c| format!("tb.{}", c.trim()))
                    .collect::<Vec<_>>()
                    .join(", ")
            ))?;
            let rows = stmt.query_map(params![user_id], bot_row)?;
            rows.collect()
        }
    }
}

#[derive(Default)]
pub struct BotPatch<'a> {
    pub name: Option<&'a str>,
    pub handle: Option<&'a str>,
    pub role: Option<&'a str>,
    /// `None` leaves the group alone; `Some(None)` or `Some(Some(""))` clears it;
    /// `Some(Some(name))` assigns the Bot to that group within its Space.
    pub group: Option<Option<&'a str>>,
    /// `None` leaves the Space alone; `Some(None)` moves the Bot to the Default Space;
    /// `Some(Some(id))` moves it to that Space (which must be the user's).
    pub space_id: Option<Option<&'a str>>,
    /// `None` leaves the flag alone. `Some(true)` makes this Bot its Space's manager (the
    /// old one loses the flag); `Some(false)` clears it.
    pub is_manager: Option<bool>,
    /// `None` leaves the flag alone. Owner only (the route enforces it).
    pub dossier_notices: Option<bool>,
    /// `None` leaves the flag alone. Owner only (the route enforces it).
    pub keep_awake: Option<bool>,
    /// `None` leaves the override alone; `Some(None)` clears it back to global default;
    /// `Some(Some(minutes))` sets a per-Bot idle TTL override. Owner only.
    pub idle_ttl_minutes: Option<Option<i64>>,
    /// `None` leaves the flag alone. Owner only (the route enforces it).
    pub inject_notes: Option<bool>,
    /// `None` leaves the flag alone. Owner only (the route enforces it).
    pub notify_muted: Option<bool>,
    /// `None` leaves the flag alone. Owner only (the route enforces it).
    pub notify_on_permission: Option<bool>,
    /// `None` leaves the flag alone. Owner only (the route enforces it).
    pub notify_on_done: Option<bool>,
    /// `None` leaves the flag alone. Owner only (the route enforces it).
    pub notify_on_error: Option<bool>,
    /// `None` leaves `due_at` alone; `Some(None)` or `Some(Some(""))` clears it;
    /// `Some(Some("YYYY-MM-DD"))` validates and stores the calendar date.
    pub due_at: Option<Option<&'a str>>,
    /// `None` leaves `due_label` alone; `Some(None)` or `Some(Some(""))` clears it;
    /// `Some(Some(label))` stores up to 12 chars.
    pub due_label: Option<Option<&'a str>>,
    /// `None` leaves `status_text` alone; `Some(None)` or `Some(Some(""))` clears it;
    /// `Some(Some(text))` stores up to 40 chars.
    pub status_text: Option<Option<&'a str>>,
}

fn clean_due_at(raw: &str) -> Result<Option<String>, BotError> {
    let s = raw.trim();
    if s.is_empty() {
        return Ok(None);
    }
    let bytes = s.as_bytes();
    let strict_ymd_shape = bytes.len() == 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes[0..4].iter().all(|b| b.is_ascii_digit())
        && bytes[5..7].iter().all(|b| b.is_ascii_digit())
        && bytes[8..10].iter().all(|b| b.is_ascii_digit());
    if !strict_ymd_shape || chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_err() {
        return Err(BotError::Invalid(
            "due_at must be a valid YYYY-MM-DD date (or empty to clear)".into(),
        ));
    }
    Ok(Some(s.to_string()))
}

fn clean_due_label(raw: &str) -> Result<Option<String>, BotError> {
    let s = clean_plain(raw);
    if s.is_empty() {
        return Ok(None);
    }
    check_len("due_label", &s, MAX_DUE_LABEL).map_err(BotError::Invalid)?;
    Ok(Some(s))
}

fn clean_status_text(raw: &str) -> Result<Option<String>, BotError> {
    let s = clean_plain(raw);
    if s.is_empty() {
        return Ok(None);
    }
    check_len("status_text", &s, MAX_STATUS_TEXT).map_err(BotError::Invalid)?;
    Ok(Some(s))
}

/// Rename / re-role / move a Bot. Moving it re-stamps the Space on its items.
pub fn update_bot(
    conn: &Connection,
    user_id: &str,
    id: &str,
    patch: &BotPatch<'_>,
) -> Result<TerminalBotRow, BotError> {
    let bot = get_bot(conn, user_id, id)?
        .filter(|b| b.archived_at.is_none())
        .ok_or_else(|| BotError::NotFound("bot not found".into()))?;
    let name = match patch.name {
        Some(n) => clean_name(n)?,
        None => bot.name.clone(),
    };
    let handle = match patch.handle {
        Some(raw) => {
            let h = normalize_explicit_handle(raw)?;
            if h != bot.handle && handle_taken(conn, user_id, &h, Some(id))? {
                return Err(BotError::Conflict(format!("handle @{h} is already in use")));
            }
            h
        }
        None => bot.handle.clone(),
    };
    let role = match patch.role {
        Some(r) => clean_role(r)?,
        None => bot.role.clone(),
    };
    let group_name = match patch.group {
        Some(Some(raw)) => clean_group(raw)?,
        Some(None) => None,
        None => bot.group_name.clone(),
    };
    let space_id = match patch.space_id {
        Some(requested) => match requested.map(str::trim).filter(|s| !s.is_empty()) {
            Some(s) => {
                require_space(conn, user_id, s)?;
                Some(s.to_string())
            }
            None => None,
        },
        None => bot.space_id.clone(),
    };
    let is_manager = patch.is_manager.unwrap_or(bot.is_manager);
    let dossier_notices = patch.dossier_notices.unwrap_or(bot.dossier_notices);
    let keep_awake = patch.keep_awake.unwrap_or(bot.keep_awake);
    let inject_notes = patch.inject_notes.unwrap_or(bot.inject_notes);
    let notify_muted = patch.notify_muted.unwrap_or(bot.notify_muted);
    let notify_on_permission = patch.notify_on_permission.unwrap_or(bot.notify_on_permission);
    let notify_on_done = patch.notify_on_done.unwrap_or(bot.notify_on_done);
    let notify_on_error = patch.notify_on_error.unwrap_or(bot.notify_on_error);
    let due_at = match patch.due_at {
        Some(Some(raw)) => clean_due_at(raw)?,
        Some(None) => None,
        None => bot.due_at.clone(),
    };
    let due_label = match patch.due_label {
        Some(Some(raw)) => clean_due_label(raw)?,
        Some(None) => None,
        None => bot.due_label.clone(),
    };
    let status_text = match patch.status_text {
        Some(Some(raw)) => clean_status_text(raw)?,
        Some(None) => None,
        None => bot.status_text.clone(),
    };
    let idle_ttl_minutes = match patch.idle_ttl_minutes {
        Some(Some(m)) => {
            if !(1..=10_080).contains(&m) {
                return Err(BotError::Invalid(
                    "idle_ttl_minutes must be between 1 and 10080".into(),
                ));
            }
            Some(m)
        }
        Some(None) => None,
        None => bot.idle_ttl_minutes,
    };
    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    if is_manager {
        if patch.is_manager == Some(true) {
            // Explicitly the manager: whoever held the flag in that Space loses it.
            clear_manager(&tx, user_id, space_id.as_deref(), id)?;
        } else if space_id != bot.space_id && space_has_manager(&tx, user_id, space_id.as_deref(), id)? {
            // A manager that only moves keeps the flag only into a Space without one.
            return Err(BotError::Conflict(
                "that Space already has a manager; make this Bot a regular Bot or change the manager first".into(),
            ));
        }
    }
    tx.execute(
        "UPDATE terminal_bots SET name = ?1, role = ?2, space_id = ?3, is_manager = ?4, updated_at = ?5,
                dossier_notices = ?8, keep_awake = ?9, idle_ttl_minutes = ?10, handle = ?11, group_name = ?12,
                inject_notes = ?13, notify_muted = ?14, notify_on_permission = ?15, notify_on_done = ?16,
                notify_on_error = ?17, due_at = ?18, due_label = ?19, status_text = ?20
         WHERE id = ?6 AND user_id = ?7",
        params![
            name,
            role,
            space_id,
            is_manager,
            now,
            id,
            user_id,
            dossier_notices,
            keep_awake,
            idle_ttl_minutes,
            handle,
            group_name,
            inject_notes,
            notify_muted,
            notify_on_permission,
            notify_on_done,
            notify_on_error,
            due_at,
            due_label,
            status_text,
        ],
    )
    .map_err(|e| match e {
        rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::ConstraintViolation => {
            BotError::Conflict("handle is already in use".into())
        }
        other => BotError::Db(other),
    })?;
    if space_id != bot.space_id {
        tx.execute(
            "UPDATE bot_work_items SET space_id = ?1 WHERE bot_id = ?2 AND user_id = ?3",
            params![space_id, id, user_id],
        )?;
        tx.execute(
            "UPDATE bot_asks SET space_id = ?1 WHERE bot_id = ?2 AND user_id = ?3",
            params![space_id, id, user_id],
        )?;
        tx.execute(
            "UPDATE bot_journal SET space_id = ?1 WHERE bot_id = ?2 AND user_id = ?3",
            params![space_id, id, user_id],
        )?;
        // Pick up the new Space's team_rules immediately on next dossier check/render.
        super::bot_dossier::bump_bot(&tx, id)?;
    }
    tx.commit()?;
    let bot = get_bot(conn, user_id, id)?.ok_or_else(|| BotError::NotFound("bot not found".into()))?;
    if patch.dossier_notices == Some(true) {
        // Turned back on: the current version may not have been delivered yet.
        super::bot_dossier::ensure_notice(conn, &bot)?;
    }
    Ok(bot)
}

/// Archive a Bot (sets `archived_at`; its terminal is never touched). Frees its handle
/// and terminal for a later adoption.
pub fn archive_bot(conn: &Connection, user_id: &str, id: &str) -> Result<TerminalBotRow, BotError> {
    let now = now_ms();
    let n = conn.execute(
        "UPDATE terminal_bots SET archived_at = ?1, updated_at = ?1
         WHERE id = ?2 AND user_id = ?3 AND archived_at IS NULL",
        params![now, id, user_id],
    )?;
    if n == 0 {
        return Err(BotError::NotFound("bot not found".into()));
    }
    // Nobody is left to answer to: close its asks (an undelivered answer is given up).
    super::bot_asks::close_for_bot(conn, id)?;
    super::bot_dossier::close_notices_for_bot(conn, id)?;
    super::bot_messages::close_for_bot(conn, id)?;
    get_bot(conn, user_id, id)?.ok_or_else(|| BotError::NotFound("bot not found".into()))
}

/// Count `(embed_session_count, active_routine_count)` bound to a Bot.
pub fn bot_binding_counts(conn: &Connection, bot_id: &str) -> rusqlite::Result<(i64, i64)> {
    let embed_session_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM embed_sessions WHERE bot_id = ?1 AND is_debug = 0",
        params![bot_id],
        |r| r.get(0),
    )?;
    let active_routine_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM bot_routines WHERE bot_id = ?1 AND enabled = 1",
        params![bot_id],
        |r| r.get(0),
    )?;
    Ok((embed_session_count, active_routine_count))
}

/// List archived Bots (recycle bin) owned by `user_id`, ordered by `archived_at DESC`.
pub fn list_archived_bots(
    conn: &Connection,
    user_id: &str,
    scope: SpaceScope<'_>,
) -> Result<Vec<TerminalBotRow>, BotError> {
    scope.verify(conn, user_id)?;
    let (space_id, unscoped) = scope.sql_params();
    let mut stmt = conn.prepare(&format!(
        "SELECT {BOT_COLUMNS} FROM terminal_bots
         WHERE user_id = ?1 AND archived_at IS NOT NULL AND (?2 IS NULL OR space_id = ?2) AND (?3 = 0 OR space_id IS NULL)
         ORDER BY archived_at DESC, rowid DESC"
    ))?;
    let rows = stmt.query_map(params![user_id, space_id, unscoped], bot_row)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// Restore an archived Bot from the recycle bin.
/// - Idempotent when already active.
/// - Returns `409 Conflict` if another active Bot of the user owns the same handle.
/// - Resets `terminal_id = ""` if its previous `terminal_id` is now owned by another active Bot.
/// - Clears `is_manager` if another active manager already exists in its Space.
pub fn restore_bot(conn: &Connection, user_id: &str, id: &str) -> Result<TerminalBotRow, BotError> {
    let bot = get_bot(conn, user_id, id)?
        .ok_or_else(|| BotError::NotFound("bot not found".into()))?;
    if bot.archived_at.is_none() {
        return Ok(bot);
    }
    if handle_taken(conn, user_id, &bot.handle, Some(&bot.id))? {
        return Err(BotError::Conflict(format!(
            "Handle @{} 已被其他活跃智能体占用",
            bot.handle
        )));
    }
    let (restored_terminal_id, restored_sleep_state, restored_hibernated_at) =
        if !bot.terminal_id.trim().is_empty()
            && terminal_owned_by_other_active_bot(conn, &bot.terminal_id, &bot.id)?
        {
            (String::new(), "active", None)
        } else {
            (
                bot.terminal_id.clone(),
                bot.sleep_state.as_str(),
                bot.hibernated_at,
            )
        };
    let restored_is_manager = if bot.is_manager
        && space_has_manager(conn, user_id, bot.space_id.as_deref(), &bot.id)?
    {
        false
    } else {
        bot.is_manager
    };
    let now = now_ms();
    conn.execute(
        "UPDATE terminal_bots
         SET archived_at = NULL,
             terminal_id = ?1,
             is_manager = ?2,
             sleep_state = ?3,
             hibernated_at = ?4,
             updated_at = ?5
         WHERE id = ?6 AND user_id = ?7",
        params![
            restored_terminal_id,
            restored_is_manager,
            restored_sleep_state,
            restored_hibernated_at,
            now,
            bot.id,
            user_id,
        ],
    )
    .map_err(|e| match e {
        rusqlite::Error::SqliteFailure(f, _)
            if f.code == rusqlite::ErrorCode::ConstraintViolation =>
        {
            BotError::Conflict(format!(
                "Handle @{} 已被其他活跃智能体占用",
                bot.handle
            ))
        }
        other => BotError::Db(other),
    })?;
    get_bot(conn, user_id, id)?.ok_or_else(|| BotError::NotFound("bot not found".into()))
}

pub struct ForkFromSessionRequest<'a> {
    pub terminal_id: &'a str,
    pub name: &'a str,
    pub handle: Option<&'a str>,
    pub role: Option<&'a str>,
    pub group: Option<&'a str>,
    pub space_id: Option<&'a str>,
    pub inherit_soul: bool,
    pub inherit_rules: bool,
    /// Live machine_id from in-memory MachineManager if the terminal is live.
    pub live_machine_id: Option<&'a str>,
}

pub struct ForkBotOutcome {
    pub bot: TerminalBotRow,
    pub source_bot: Option<TerminalBotRow>,
    pub copied_soul: bool,
    pub copied_rules: usize,
}

/// Atomically fork an existing terminal session (either a Bot's primary session, a Bot's
/// sub-session, or a standalone unattached terminal) into a new independent Bot.
/// - When the session belonged to a source Bot, detaches it from the source Bot (promoting
///   the next remaining session or setting `terminal_id = ""`, keeping source Bot 100% alive).
/// - Optionally copies active SOUL and active rules from the source Bot.
/// - NEVER copies `bot_memories`, `bot_lessons`, `bot_work_items`, `bot_routines`, or `embed_sessions`.
pub fn fork_bot_from_session(
    conn: &Connection,
    user_id: &str,
    req: &ForkFromSessionRequest<'_>,
) -> Result<ForkBotOutcome, BotError> {
    let terminal_id = req.terminal_id.trim();
    if terminal_id.is_empty() {
        return Err(BotError::Invalid("terminal_id is required".into()));
    }
    let name = clean_name(req.name)?;
    let role = clean_role(req.role.unwrap_or(""))?;
    let group_name = match req.group {
        Some(raw) => clean_group(raw)?,
        None => None,
    };

    let tx = conn.unchecked_transaction()?;

    // Ensure the terminal doesn't belong to another user's active Bot.
    if let Some(other) = find_active_bot_by_terminal(&tx, terminal_id)? {
        if other.user_id != user_id {
            return Err(BotError::NotFound("terminal not found".into()));
        }
    }

    let source_bot = find_bot_for_terminal(&tx, user_id, terminal_id)?;
    let term_session = super::terminal_sessions::find_by_id(&tx, terminal_id)?;
    if term_session.as_ref().is_some_and(|ts| ts.destroyed_at.is_some()) {
        return Err(BotError::Invalid("terminal is destroyed".into()));
    }
    let structured_session = super::agent_sessions::find_session(&tx, terminal_id)?
        .filter(|s| s.user_id == user_id);

    let machine_id = if let Some(ref src) = source_bot {
        term_session
            .as_ref()
            .map(|ts| ts.machine_id.clone())
            .filter(|m| !m.trim().is_empty())
            .or_else(|| {
                structured_session
                    .as_ref()
                    .map(|s| s.machine_id.clone())
                    .filter(|m| !m.trim().is_empty())
            })
            .or_else(|| req.live_machine_id.map(str::to_string).filter(|m| !m.trim().is_empty()))
            .unwrap_or_else(|| src.machine_id.clone())
    } else {
        // Standalone session: must belong to the user (via terminal_sessions, agent_sessions, or live terminal).
        let owned_machine = terminal_for_user(&tx, user_id, terminal_id)?
            .map(|(m, _, _)| m)
            .or_else(|| structured_session.as_ref().map(|s| s.machine_id.clone()));
        match owned_machine.or_else(|| req.live_machine_id.map(str::to_string).filter(|m| !m.trim().is_empty())) {
            Some(mid) => mid,
            None => return Err(BotError::NotFound("terminal not found".into())),
        }
    };

    let space_id = match req.space_id {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                None
            } else {
                require_space(&tx, user_id, trimmed)?;
                Some(trimmed.to_string())
            }
        }
        None => match &source_bot {
            Some(src) => src.space_id.clone(),
            None => resolve_bot_space(&tx, user_id, terminal_id, None)?,
        },
    };

    let handle = match req.handle.map(str::trim).filter(|h| !h.is_empty()) {
        Some(h) => {
            let h = normalize_explicit_handle(h)?;
            if handle_taken(&tx, user_id, &h, None)? {
                return Err(BotError::Conflict(format!("handle @{h} is already in use")));
            }
            h
        }
        None => free_derived_handle(&tx, user_id, &name)?,
    };

    let engine = agent_runs::latest_for_terminal(&tx, terminal_id)?
        .map(|r| r.agent.as_str().to_string())
        .or_else(|| structured_session.as_ref().map(|s| s.agent_kind.clone()))
        .or_else(|| source_bot.as_ref().and_then(|s| s.engine.clone()));

    let source_was_primary = source_bot
        .as_ref()
        .is_some_and(|s| s.terminal_id == terminal_id);

    let agent_session_ref = term_session
        .as_ref()
        .and_then(|ts| ts.agent_session_ref.clone())
        .or_else(|| structured_session.as_ref().and_then(|s| s.acp_session_id.clone()))
        .or_else(|| {
            if source_was_primary {
                source_bot.as_ref().and_then(|s| s.agent_session_ref.clone())
            } else {
                None
            }
        });

    let (sleep_state, hibernated_at, resume_json) = if let Some(ref ts) = term_session {
        if ts.hibernated_at.is_some() {
            (
                "hibernated",
                ts.hibernated_at,
                ts.resume_json.clone().or_else(|| {
                    if source_was_primary {
                        source_bot.as_ref().and_then(|s| s.resume_json.clone())
                    } else {
                        None
                    }
                }),
            )
        } else if source_was_primary {
            let src = source_bot.as_ref().unwrap();
            (src.sleep_state.as_str(), src.hibernated_at, src.resume_json.clone())
        } else {
            ("active", None, None)
        }
    } else if source_was_primary {
        let src = source_bot.as_ref().unwrap();
        (src.sleep_state.as_str(), src.hibernated_at, src.resume_json.clone())
    } else {
        ("active", None, None)
    };

    // Detach session from source Bot first (frees unique terminal_id constraint, promotes
    // next remaining session or sets terminal_id = '', keeping source Bot 100% alive).
    let updated_source_bot = if let Some(ref src) = source_bot {
        detach_session(&tx, terminal_id)?;
        get_bot(&tx, user_id, &src.id)?
    } else {
        None
    };

    let new_id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    let dossier_notices = !agent_runs::latest_is_hooked_claude_bot(&tx, terminal_id)?;
    let (runtime_mode, structured_session_id) = match structured_session.as_ref() {
        Some(s) => ("structured", Some(s.id.as_str())),
        None => ("pty", None),
    };
    let _ = super::side_chats::remove(&tx, user_id, terminal_id);

    tx.execute(
        "INSERT INTO terminal_bots
            (id, user_id, space_id, terminal_id, machine_id, name, handle, role, engine,
             agent_session_ref, created_at, updated_at, is_manager, dossier_notices,
             sleep_state, hibernated_at, resume_json, group_name,
             runtime_mode, structured_session_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11, 0, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
        params![
            new_id,
            user_id,
            space_id,
            terminal_id,
            machine_id,
            name,
            handle,
            role,
            engine,
            agent_session_ref,
            now,
            dossier_notices,
            sleep_state,
            hibernated_at,
            resume_json,
            group_name,
            runtime_mode,
            structured_session_id,
        ],
    )
    .map_err(|e| match e {
        rusqlite::Error::SqliteFailure(f, _)
            if f.code == rusqlite::ErrorCode::ConstraintViolation =>
        {
            BotError::Conflict("terminal or handle is already in use".into())
        }
        other => BotError::Db(other),
    })?;

    tx.execute(
        "INSERT INTO terminal_bot_sessions (bot_id, terminal_id, task_ref, created_at)
         VALUES (?1, ?2, NULL, ?3)
         ON CONFLICT(terminal_id) DO UPDATE SET bot_id = excluded.bot_id",
        params![new_id, terminal_id, now],
    )?;

    let mut copied_soul = false;
    let mut copied_rules: usize = 0;

    if let Some(ref src) = source_bot {
        if req.inherit_soul {
            let soul_text: Option<String> = tx
                .query_row(
                    "SELECT text FROM bot_souls WHERE bot_id = ?1",
                    params![src.id],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(text) = soul_text.filter(|t| !t.trim().is_empty()) {
                tx.execute(
                    "INSERT INTO bot_souls (bot_id, text, version, updated_at)
                     VALUES (?1, ?2, 1, ?3)",
                    params![new_id, text, now],
                )?;
                copied_soul = true;
            }
        }
        if req.inherit_rules {
            let rules: Vec<(String, String)> = {
                let mut stmt = tx.prepare(
                    "SELECT text, source FROM bot_rules
                     WHERE bot_id = ?1 AND status = 'active'
                     ORDER BY created_at ASC, rowid ASC",
                )?;
                let rows = stmt.query_map(params![src.id], |r| Ok((r.get(0)?, r.get(1)?)))?;
                rows.collect::<rusqlite::Result<Vec<_>>>()?
            };
            for (rule_text, rule_source) in rules {
                let rule_id = uuid::Uuid::new_v4().to_string();
                tx.execute(
                    "INSERT INTO bot_rules (id, user_id, bot_id, text, status, source, created_at, decided_at)
                     VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?6, ?6)",
                    params![rule_id, user_id, new_id, rule_text, rule_source, now],
                )?;
                copied_rules += 1;
            }
        }
    }

    tx.commit()?;

    let bot = get_bot(conn, user_id, &new_id)?
        .ok_or_else(|| BotError::NotFound("bot not found".into()))?;
    super::bot_dossier::ensure_notice(conn, &bot)?;

    Ok(ForkBotOutcome {
        bot,
        source_bot: updated_source_bot,
        copied_soul,
        copied_rules,
    })
}

// --- list state --------------------------------------------------------------------------

/// What the hub's live terminal list says about a Bot's terminal.
#[derive(Debug, Clone, Default)]
pub struct LiveTerminal {
    pub title: String,
    pub cwd: String,
    pub reachable: bool,
    /// The machine the terminal lives on.
    pub machine_id: String,
}

/// A Bot plus the state the UI derives its status from. The hub does not compute a UI
/// status string; it only reports the facts.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct TerminalBotView {
    #[serde(flatten)]
    pub bot: TerminalBotRow,
    /// Items in planned / working / waiting / needs_you / review.
    pub open_items: i64,
    pub open_asks: i64,
    /// Items this Bot handed to others that are back in `review`, waiting for it to accept or reject.
    pub open_reviews: i64,
    pub terminal_title: Option<String>,
    pub cwd: Option<String>,
    /// The terminal is live and its machine is online.
    pub reachable: bool,
    /// The Bot's machine is connected to the hub right now. `reachable == false` with this
    /// true means the terminal itself is gone (离线); false means the machine dropped (断线).
    pub machine_online: bool,
    /// Why the Bot looks stuck: `"stale_item"` (an item in working/waiting has not been
    /// touched for 24 h) or `"run_error"` (its latest agent run ended in error).
    pub stuck_reason: Option<String>,
    /// A coding agent is in the terminal's foreground right now.
    pub agent_present: bool,
    /// Status of the terminal's latest agent run, if it ever had one.
    pub run_status: Option<String>,
    /// That run has received hook signals, so its status can be trusted (see
    /// `agent_runs::has_hook_signal`).
    pub run_reporting: bool,
    /// Latest assistant-or-user message of the Bot's conversation (hub cache, may lag a
    /// few seconds; empty/None until the first refresh).
    pub last_text: Option<String>,
    /// `"assistant"` or `"user"`.
    pub last_role: Option<String>,
    pub last_at: Option<i64>,
    /// The Bot spoke last, after this user last looked (`bot_seen`).
    pub unread: bool,
    /// All terminal sessions belonging to this Bot (0..N equal clone sessions).
    #[serde(default)]
    pub sessions: Vec<BotSessionLink>,
    /// Populated with `"member"` when viewed by an invited Space Member.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shared_role: Option<String>,
    /// Number of external embed sessions bound to this Bot.
    #[serde(default)]
    pub embed_session_count: i64,
    /// Number of enabled scheduled routines belonging to this Bot.
    #[serde(default)]
    pub active_routine_count: i64,
}

/// An item in working/waiting with no update for this long marks its Bot as stuck.
pub const STALE_ITEM_MS: i64 = 24 * 60 * 60 * 1000;

fn count_by_bot(conn: &Connection, sql: &str, user_id: &str) -> rusqlite::Result<HashMap<String, i64>> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params![user_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
    rows.collect()
}

/// Attach live state to Bots. `live` maps terminal id to the hub's in-memory terminal;
/// a Bot whose terminal is missing from it is unreachable, and its title/cwd come from
/// the stored terminal row. `online_machines` holds the ids of machines connected now.
pub fn bot_views(
    conn: &Connection,
    user_id: &str,
    bots: Vec<TerminalBotRow>,
    live: &HashMap<String, LiveTerminal>,
    online_machines: &HashSet<String>,
) -> rusqlite::Result<Vec<TerminalBotView>> {
    if bots.is_empty() {
        return Ok(Vec::new());
    }
    let items = count_by_bot(
        conn,
        "SELECT bot_id, COUNT(*) FROM bot_work_items
         WHERE user_id = ?1 AND status IN ('planned', 'working', 'waiting', 'needs_you', 'review')
         GROUP BY bot_id",
        user_id,
    )?;
    let asks = count_by_bot(
        conn,
        "SELECT bot_id, COUNT(*) FROM bot_asks WHERE user_id = ?1 AND status = 'open' GROUP BY bot_id",
        user_id,
    )?;
    let reviews = count_by_bot(
        conn,
        "SELECT requested_by_bot_id, COUNT(*) FROM bot_work_items
         WHERE user_id = ?1 AND status = 'review' AND requested_by_bot_id IS NOT NULL
         GROUP BY requested_by_bot_id",
        user_id,
    )?;
    let embed_sessions = count_by_bot(
        conn,
        "SELECT bot_id, COUNT(*) FROM embed_sessions
         WHERE is_debug = 0
           AND bot_id IN (SELECT id FROM terminal_bots WHERE user_id = ?1)
         GROUP BY bot_id",
        user_id,
    )?;
    let active_routines = count_by_bot(
        conn,
        "SELECT bot_id, COUNT(*) FROM bot_routines
         WHERE user_id = ?1 AND enabled = 1
         GROUP BY bot_id",
        user_id,
    )?;
    let stale_cutoff = now_ms() - STALE_ITEM_MS;
    let stale: HashSet<String> = {
        let mut stmt = conn.prepare(
            "SELECT DISTINCT bot_id FROM bot_work_items
             WHERE user_id = ?1 AND status IN ('working', 'waiting') AND updated_at < ?2",
        )?;
        let rows = stmt.query_map(params![user_id, stale_cutoff], |r| r.get::<_, String>(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let previews = super::bot_previews::previews_for_user(conn, user_id)?;
    let seen = super::bot_previews::seen_for_user(conn, user_id)?;
    let mut sessions_by_bot = list_sessions_by_bot(conn, user_id)?;
    let mut views = Vec::with_capacity(bots.len());
    for mut bot in bots {
        let preview = previews.get(&bot.id).filter(|p| !p.role.is_empty());
        let unread = preview
            .map(|p| super::bot_previews::is_unread(&p.role, p.at_ms, seen.get(&bot.id).copied()))
            .unwrap_or(false);
        let (title, cwd, reachable, machine_id, primary_destroyed) = if bot.terminal_id.trim().is_empty() {
            (None, None, false, bot.machine_id.clone(), false)
        } else {
            match live.get(&bot.terminal_id) {
                Some(t) => (
                    Some(t.title.clone()),
                    Some(t.cwd.clone()),
                    t.reachable,
                    t.machine_id.clone(),
                    false,
                ),
                None => {
                    let row = super::terminal_sessions::find_by_id(conn, &bot.terminal_id)?;
                    let destroyed = row.as_ref().is_some_and(|r| r.destroyed_at.is_some())
                        && bot.sleep_state == BotSleepState::Active;
                    (
                        row.as_ref().map(|r| r.custom_title.clone().unwrap_or_else(|| r.title.clone())),
                        row.as_ref().map(|r| r.cwd.clone()),
                        false,
                        row.as_ref()
                            .map(|r| r.machine_id.clone())
                            .unwrap_or_else(|| bot.machine_id.clone()),
                        destroyed,
                    )
                }
            }
        };
        let machine_online = online_machines.contains(&machine_id);
        let structured_session = if bot.runtime_mode == "structured" {
            bot.structured_session_id
                .as_deref()
                .and_then(|sid| super::agent_sessions::find_session(conn, sid).ok().flatten())
        } else {
            None
        };
        let run = if bot.terminal_id.trim().is_empty() {
            None
        } else {
            agent_runs::latest_for_terminal(conn, &bot.terminal_id)?
        };
        // Keep `engine` accurate across structured sessions, runtime switches, and live runs.
        if let Some(ref ss) = structured_session {
            bot.engine = Some(ss.agent_kind.clone());
        } else if matches!(
            bot.sleep_state,
            BotSleepState::Hibernated | BotSleepState::Waking | BotSleepState::WakeFailed
        ) {
            if let Some(snap_agent) = bot.parsed_resume().and_then(|s| s.agent) {
                bot.engine = Some(snap_agent.as_str().to_string());
            }
        } else if let Some(live_run) =
            run.as_ref().filter(|r| r.ended_at.is_none() && r.agent != RunAgent::Other)
        {
            bot.engine = Some(live_run.agent.as_str().to_string());
        } else if bot.engine.is_none() {
            bot.engine = bot
                .parsed_resume()
                .and_then(|s| s.agent)
                .or_else(|| run.as_ref().map(|r| r.agent))
                .map(|a| a.as_str().to_string());
        }
        let (effective_cwd, effective_reachable, agent_present, run_status, run_reporting, stuck_reason) =
            if let Some(ref ss) = structured_session {
                let effective_cwd = cwd.or_else(|| {
                    let c = ss.cwd.trim();
                    (!c.is_empty()).then(|| c.to_string())
                });
                let live_driver = matches!(
                    ss.status.as_str(),
                    "starting" | "working" | "asked" | "idle"
                );
                let mapped_status = match ss.status.as_str() {
                    "starting" => Some("starting".to_string()),
                    "working" => Some("working".to_string()),
                    "asked" => Some("waiting".to_string()),
                    "idle" => Some("idle".to_string()),
                    "error" => Some("error".to_string()),
                    "disconnected" => Some("idle".to_string()),
                    _ => None,
                };
                let stuck = if stale.contains(&bot.id) {
                    Some("stale_item".to_string())
                } else if ss.status == "error" {
                    Some("run_error".to_string())
                } else {
                    None
                };
                (
                    effective_cwd,
                    machine_online,
                    live_driver,
                    mapped_status,
                    true,
                    stuck,
                )
            } else {
                let run_reporting = match &run {
                    Some(run) => agent_runs::has_hook_signal(conn, &run.id)?,
                    None => false,
                };
                let stuck_reason = if stale.contains(&bot.id) {
                    Some("stale_item".to_string())
                } else if run
                    .as_ref()
                    .is_some_and(|r| r.status == offdesk_protocol::AgentRunStatus::Error)
                {
                    Some("run_error".to_string())
                } else {
                    None
                };
                (
                    cwd,
                    reachable,
                    run.as_ref().is_some_and(agent_runs::agent_present),
                    run.as_ref().map(|r| r.status.as_str().to_string()),
                    run_reporting,
                    stuck_reason,
                )
            };
        let mut sessions = sessions_by_bot.remove(&bot.id).unwrap_or_default();
        if !bot.terminal_id.is_empty()
            && !primary_destroyed
            && !sessions.iter().any(|s| s.terminal_id == bot.terminal_id)
        {
            sessions.push(BotSessionLink {
                terminal_id: bot.terminal_id.clone(),
                task_ref: None,
                task_id: None,
                created_at: bot.created_at,
                hibernated_at: None,
                sleep_state: Some(bot.sleep_state),
                title: None,
                last_message_at: None,
                scope_key: None,
                scope_label: None,
            });
        }
        views.push(TerminalBotView {
            open_items: items.get(&bot.id).copied().unwrap_or(0),
            open_asks: asks.get(&bot.id).copied().unwrap_or(0),
            open_reviews: reviews.get(&bot.id).copied().unwrap_or(0),
            terminal_title: title,
            cwd: effective_cwd,
            reachable: effective_reachable,
            machine_online,
            stuck_reason,
            agent_present,
            run_status,
            run_reporting,
            last_text: preview.map(|p| p.text.clone()),
            last_role: preview.map(|p| p.role.clone()),
            last_at: preview.and_then(|p| p.at_ms),
            unread,
            sessions,
            shared_role: None,
            embed_session_count: embed_sessions.get(&bot.id).copied().unwrap_or(0),
            active_routine_count: active_routines.get(&bot.id).copied().unwrap_or(0),
            bot,
        });
    }
    Ok(views)
}

// --- actor ------------------------------------------------------------------------------

/// Resolve who is acting. `terminal_id` comes from `TERMINAL_ID_HEADER`.
/// - no terminal id (the UI) -> owner
/// - terminal id of a non-archived Bot of this user -> that Bot
/// - any other terminal id -> 400 `not a bot terminal`
///
/// A request carrying a terminal id can never act as the owner.
pub fn resolve_actor(
    conn: &Connection,
    user_id: &str,
    terminal_id: Option<&str>,
) -> Result<Actor, BotError> {
    let Some(terminal_id) = terminal_id.map(str::trim).filter(|t| !t.is_empty()) else {
        return Ok(Actor::Owner);
    };
    match find_bot_for_terminal(conn, user_id, terminal_id)? {
        Some(bot) => Ok(Actor::Bot(bot.id)),
        None => Err(BotError::Invalid("not a bot terminal".into())),
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::db::{init_db, machines, terminal_sessions, users};

    pub(crate) fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        users::create_user(&conn, "u1", "local", "u1", "U1", None, "admin").unwrap();
        users::create_user(&conn, "u2", "local", "u2", "U2", None, "admin").unwrap();
        machines::ensure_machine_for_user(&conn, "m1", "u1", "M1", Some("linux"), Some("/tmp")).unwrap();
        machines::ensure_machine_for_user(&conn, "m2", "u2", "M2", Some("linux"), Some("/tmp")).unwrap();
        conn
    }

    pub(crate) fn add_terminal(conn: &Connection, id: &str, machine: &str) {
        terminal_sessions::insert(conn, id, machine, "t", "/tmp", 80, 24).unwrap();
    }

    #[test]
    fn runs_from_before_items_had_refs_lose_their_place_in_the_list() {
        let conn = test_conn();
        add_terminal(&conn, "t1", "m1");
        for (id, on) in [("r1", "ODK-1"), ("r2", "OFF-216"), ("r3", "todo:abc")] {
            conn.execute(
                "INSERT INTO agent_runs (id, machine_id, terminal_id, agent, status, started_at, updated_at, external_ref)
                 VALUES (?1, 'm1', 't1', 'claude', 'done', 1, 1, ?2)",
                params![id, on],
            )
            .unwrap();
        }
        let refs = || -> Vec<Option<String>> {
            conn.prepare("SELECT external_ref FROM agent_runs ORDER BY id").unwrap().query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect()
        };
        crate::db::task_ids::drop_triggers(&conn).unwrap();
        conn.execute("ALTER TABLE bot_work_items DROP COLUMN ref_seq", []).unwrap();
        init_schema(&conn).unwrap();
        assert_eq!(refs(), [None, Some("OFF-216".into()), Some("todo:abc".into())]);
        // Only then: an ODK ref from now on is a task's
        conn.execute("UPDATE agent_runs SET external_ref = 'ODK-7' WHERE id = 'r1'", []).unwrap();
        init_schema(&conn).unwrap();
        assert_eq!(refs()[0].as_deref(), Some("ODK-7"));
    }

    fn adopt(conn: &Connection, term: &str, name: &str) -> Result<TerminalBotRow, BotError> {
        adopt_terminal(
            conn,
            "u1",
            &AdoptRequest { terminal_id: term, name, role: None, handle: None, space_id: None, is_manager: false },
        )
    }

    #[test]
    fn schema_is_idempotent() {
        let conn = test_conn();
        init_schema(&conn).unwrap();
        init_db(&conn).unwrap();
    }

    #[test]
    fn handle_derivation_is_ascii_safe_with_cjk_fallback() {
        assert_eq!(derive_handle("Probe Bot!"), "probe-bot");
        assert_eq!(derive_handle("  A__B  "), "a-b");
        let cjk = derive_handle("探针机器人");
        assert!(cjk.starts_with("bot-") && cjk.len() == 8, "{cjk}");
        assert_eq!(cjk, derive_handle("探针机器人"));
        assert!(derive_handle(&"x".repeat(100)).len() <= MAX_HANDLE);
        assert!(normalize_explicit_handle("@Probe-1").is_ok());
        assert!(normalize_explicit_handle("bad handle").is_err());
        assert!(normalize_explicit_handle("-x").is_err());
    }

    #[test]
    fn adopt_requires_own_live_terminal() {
        let conn = test_conn();
        add_terminal(&conn, "t1", "m1");
        add_terminal(&conn, "t-other", "m2");
        add_terminal(&conn, "t-dead", "m1");
        terminal_sessions::mark_destroyed(&conn, "t-dead").unwrap();
        assert!(matches!(adopt(&conn, "nope", "A"), Err(BotError::NotFound(_))));
        assert!(matches!(adopt(&conn, "t-other", "A"), Err(BotError::NotFound(_))));
        assert!(matches!(adopt(&conn, "t-dead", "A"), Err(BotError::Invalid(m)) if m.contains("destroyed")));
        let bot = adopt(&conn, "t1", "Probe").unwrap();
        assert_eq!(bot.handle, "probe");
        assert_eq!(bot.machine_id, "m1");
        assert!(bot.archived_at.is_none());
    }

    #[test]
    fn adopt_rejects_hibernated_terminal_including_re_adopt_after_archive() {
        let conn = test_conn();
        add_terminal(&conn, "t-hib", "m1");
        terminal_sessions::mark_hibernated(&conn, "t-hib", 1_700_000_000_000, "/tmp", 80, 24)
            .unwrap();
        assert!(matches!(
            adopt(&conn, "t-hib", "Hibernated"),
            Err(BotError::Conflict(m)) if m.contains("hibernated")
        ));

        // Archiving a hibernated Bot must not allow re-adopting it into a zombie active Bot.
        add_terminal(&conn, "t-re", "m1");
        let bot = adopt(&conn, "t-re", "Sleeper").unwrap();
        terminal_sessions::mark_hibernated(&conn, "t-re", 1_700_000_000_000, "/tmp", 80, 24)
            .unwrap();
        archive_bot(&conn, "u1", &bot.id).unwrap();
        assert!(matches!(
            adopt(&conn, "t-re", "Zombie"),
            Err(BotError::Conflict(m)) if m.contains("hibernated")
        ));

        // Once the terminal wakes (hibernated_at cleared), adopting succeeds again.
        terminal_sessions::clear_hibernated(&conn, "t-re").unwrap();
        let revived = adopt(&conn, "t-re", "Revived").unwrap();
        assert_eq!(revived.terminal_id, "t-re");
    }

    #[test]
    fn adopting_a_hooked_claude_bot_run_turns_the_typed_notice_off() {
        use offdesk_protocol::RunAgent;
        let conn = test_conn();
        for (term, agent, bot, expect_notices) in [
            ("t-claude-bot", RunAgent::Claude, true, false),
            ("t-claude-plain", RunAgent::Claude, false, true),
            ("t-codex-bot", RunAgent::Codex, true, true),
            ("t-no-run", RunAgent::Claude, false, true),
        ] {
            add_terminal(&conn, term, "m1");
            if term != "t-no-run" {
                let run = agent_runs::insert_started(&conn, &format!("run-{term}"), "m1", term, agent, "/tmp", None, None).unwrap();
                if bot {
                    agent_runs::mark_bot(&conn, &run.id).unwrap();
                }
            }
            let adopted = adopt(&conn, term, &format!("B {term}")).unwrap();
            assert_eq!(adopted.dossier_notices, expect_notices, "{term}");
            let stored = get_bot(&conn, "u1", &adopted.id).unwrap().unwrap();
            assert_eq!(stored.dossier_notices, expect_notices, "{term}");
        }
    }

    #[test]
    fn one_bot_per_terminal_among_non_archived() {
        let conn = test_conn();
        add_terminal(&conn, "t1", "m1");
        let first = adopt(&conn, "t1", "One").unwrap();
        assert!(matches!(adopt(&conn, "t1", "Two"), Err(BotError::Conflict(_))));
        // The partial unique index backs the check up.
        let dup = conn.execute(
            "INSERT INTO terminal_bots (id, user_id, space_id, terminal_id, machine_id, name, handle, created_at, updated_at)
             VALUES ('x', 'u1', 's', 't1', 'm1', 'n', 'zzz', 1, 1)",
            [],
        );
        assert!(dup.is_err());
        archive_bot(&conn, "u1", &first.id).unwrap();
        let again = adopt(&conn, "t1", "Two").unwrap();
        assert_ne!(again.id, first.id);
    }

    #[test]
    fn handle_is_unique_among_non_archived_per_user() {
        let conn = test_conn();
        for t in ["t1", "t2", "t3"] {
            add_terminal(&conn, t, "m1");
        }
        let a = adopt(&conn, "t1", "Probe").unwrap();
        // Derived handle that collides gets a numeric suffix.
        let b = adopt(&conn, "t2", "Probe").unwrap();
        assert_eq!(a.handle, "probe");
        assert_eq!(b.handle, "probe-2");
        // An explicit handle that collides is refused.
        let err = adopt_terminal(
            &conn,
            "u1",
            &AdoptRequest { terminal_id: "t3", name: "X", role: None, handle: Some("Probe"), space_id: None, is_manager: false },
        );
        assert!(matches!(err, Err(BotError::Conflict(_))));
        // Archiving frees the handle.
        archive_bot(&conn, "u1", &a.id).unwrap();
        let c = adopt_terminal(
            &conn,
            "u1",
            &AdoptRequest { terminal_id: "t3", name: "X", role: None, handle: Some("probe"), space_id: None, is_manager: false },
        )
        .unwrap();
        assert_eq!(c.handle, "probe");
        // Another user may use the same handle.
        add_terminal(&conn, "t-u2", "m2");
        let u2 = adopt_terminal(
            &conn,
            "u2",
            &AdoptRequest { terminal_id: "t-u2", name: "Probe", role: None, handle: Some("probe"), space_id: None, is_manager: false },
        )
        .unwrap();
        assert_eq!(u2.handle, "probe");
    }

    #[test]
    fn name_and_role_limits_refuse() {
        let conn = test_conn();
        add_terminal(&conn, "t1", "m1");
        assert!(matches!(adopt(&conn, "t1", &"n".repeat(MAX_NAME + 1)), Err(BotError::Invalid(_))));
        assert!(matches!(adopt(&conn, "t1", "  "), Err(BotError::Invalid(_))));
        let role = "r".repeat(MAX_ROLE + 1);
        let r = adopt_terminal(
            &conn,
            "u1",
            &AdoptRequest { terminal_id: "t1", name: "A", role: Some(&role), handle: None, space_id: None, is_manager: false },
        );
        assert!(matches!(r, Err(BotError::Invalid(m)) if m.contains("role is too long")));
    }

    #[test]
    fn space_resolution_prefers_explicit_then_terminal_group_then_null_default() {
        let conn = test_conn();
        spaces::create_space(&conn, "s-a", "u1", "A", None, None, None, 0).unwrap();
        spaces::create_space(&conn, "s-b", "u1", "B", None, None, None, 1).unwrap();
        spaces::create_space(&conn, "s-u2", "u2", "Theirs", None, None, None, 0).unwrap();
        for t in ["t1", "t2", "t3"] {
            add_terminal(&conn, t, "m1");
        }
        // Terminal in a group that lives in Space B.
        conn.execute(
            "INSERT INTO workspace_groups (id, user_id, machine_id, name, sort_order, created_at, space_id)
             VALUES ('g1', 'u1', 'm1', 'grp', 0, 1, 's-b')",
            [],
        )
        .unwrap();
        terminal_sessions::assign_workspace_group(&conn, "t2", Some("g1")).unwrap();
        // No group: the Default Space, which is NULL (never a created row).
        assert_eq!(resolve_bot_space(&conn, "u1", "t1", None).unwrap(), None);
        assert_eq!(resolve_bot_space(&conn, "u1", "t2", None).unwrap().as_deref(), Some("s-b"));
        // Explicit wins, but must belong to the user.
        assert_eq!(resolve_bot_space(&conn, "u1", "t1", Some("s-a")).unwrap().as_deref(), Some("s-a"));
        assert_eq!(resolve_bot_space(&conn, "u1", "t2", Some("s-a")).unwrap().as_deref(), Some("s-a"));
        assert!(matches!(
            resolve_bot_space(&conn, "u1", "t1", Some("s-u2")),
            Err(BotError::NotFound(_))
        ));
        assert!(matches!(
            resolve_bot_space(&conn, "u1", "t1", Some("missing")),
            Err(BotError::NotFound(_))
        ));
    }

    #[test]
    fn adopting_without_any_space_uses_null_default_and_creates_no_space() {
        let conn = test_conn();
        add_terminal(&conn, "t1", "m1");
        let bot = adopt(&conn, "t1", "A").unwrap();
        assert_eq!(bot.space_id, None);
        assert!(spaces::list_spaces(&conn, "u1").unwrap().is_empty());
    }

    #[test]
    fn list_scopes_mirror_drafts_all_one_space_or_default_only() {
        let conn = test_conn();
        spaces::create_space(&conn, "s-a", "u1", "A", None, None, None, 0).unwrap();
        spaces::create_space(&conn, "s-u2", "u2", "Theirs", None, None, None, 0).unwrap();
        for t in ["t1", "t2"] {
            add_terminal(&conn, t, "m1");
        }
        let in_a = adopt_terminal(
            &conn,
            "u1",
            &AdoptRequest { terminal_id: "t1", name: "InA", role: None, handle: None, space_id: Some("s-a"), is_manager: false },
        )
        .unwrap();
        let default = adopt(&conn, "t2", "Dflt").unwrap();
        let ids = |scope| list_bots(&conn, "u1", scope).unwrap().into_iter().map(|b| b.id).collect::<Vec<_>>();
        assert_eq!(ids(SpaceScope::All), [in_a.id.clone(), default.id.clone()]);
        assert_eq!(ids(SpaceScope::Space("s-a")), std::slice::from_ref(&in_a.id));
        assert_eq!(ids(SpaceScope::Unscoped), std::slice::from_ref(&default.id));
        // A foreign or unknown Space is refused.
        assert!(matches!(list_bots(&conn, "u1", SpaceScope::Space("s-u2")), Err(BotError::NotFound(_))));
        assert!(matches!(list_bots(&conn, "u1", SpaceScope::Space("nope")), Err(BotError::NotFound(_))));
        // Query parsing: both at once is refused, blank space_id is ignored.
        assert!(SpaceScope::from_query(Some("s-a"), true).is_err());
        assert_eq!(SpaceScope::from_query(Some(" "), false).unwrap(), SpaceScope::All);
        assert_eq!(SpaceScope::from_query(None, true).unwrap(), SpaceScope::Unscoped);
    }

    #[test]
    fn update_and_archive_respect_ownership_and_never_touch_the_terminal() {
        let conn = test_conn();
        spaces::create_space(&conn, "s-a", "u1", "A", None, None, None, 0).unwrap();
        spaces::create_space(&conn, "s-b", "u1", "B", None, None, None, 1).unwrap();
        add_terminal(&conn, "t1", "m1");
        let bot = adopt(&conn, "t1", "Probe").unwrap();
        let moved = update_bot(
            &conn,
            "u1",
            &bot.id,
            &BotPatch { name: Some("Renamed"), role: Some("does things"), space_id: Some(Some("s-b")), ..Default::default() },
        )
        .unwrap();
        assert_eq!(
            (moved.name.as_str(), moved.role.as_str(), moved.space_id.as_deref()),
            ("Renamed", "does things", Some("s-b"))
        );
        // Moving back to Default (NULL) works, and a blank id means Default too.
        let dflt = update_bot(&conn, "u1", &bot.id, &BotPatch { space_id: Some(None), ..Default::default() }).unwrap();
        assert_eq!(dflt.space_id, None);
        update_bot(&conn, "u1", &bot.id, &BotPatch { space_id: Some(Some("s-a")), ..Default::default() }).unwrap();
        let blank = update_bot(&conn, "u1", &bot.id, &BotPatch { space_id: Some(Some(" ")), ..Default::default() }).unwrap();
        assert_eq!(blank.space_id, None);
        // Omitted leaves it alone.
        let kept = update_bot(&conn, "u1", &bot.id, &BotPatch { name: Some("Again"), ..Default::default() }).unwrap();
        assert_eq!(kept.space_id, None);
        assert!(matches!(
            update_bot(&conn, "u2", &bot.id, &BotPatch::default()),
            Err(BotError::NotFound(_))
        ));
        assert!(matches!(
            update_bot(&conn, "u1", &bot.id, &BotPatch { space_id: Some(Some("nope")), ..Default::default() }),
            Err(BotError::NotFound(_))
        ));
        let archived = archive_bot(&conn, "u1", &bot.id).unwrap();
        assert!(archived.archived_at.is_some());
        assert!(matches!(archive_bot(&conn, "u1", &bot.id), Err(BotError::NotFound(_))));
        // The terminal row is untouched.
        let t = terminal_sessions::find_by_id(&conn, "t1").unwrap().unwrap();
        assert!(t.destroyed_at.is_none());
        assert!(list_bots(&conn, "u1", SpaceScope::All).unwrap().is_empty());
        assert!(find_bot_for_terminal(&conn, "u1", "t1").unwrap().is_none());
    }

    #[test]
    fn actor_resolution() {
        let conn = test_conn();
        add_terminal(&conn, "t1", "m1");
        add_terminal(&conn, "t-plain", "m1");
        let bot = adopt(&conn, "t1", "Probe").unwrap();
        assert_eq!(resolve_actor(&conn, "u1", None).unwrap(), Actor::Owner);
        assert_eq!(resolve_actor(&conn, "u1", Some("")).unwrap(), Actor::Owner);
        assert_eq!(resolve_actor(&conn, "u1", Some("t1")).unwrap(), Actor::Bot(bot.id.clone()));
        assert!(matches!(
            resolve_actor(&conn, "u1", Some("t-plain")),
            Err(BotError::Invalid(m)) if m == "not a bot terminal"
        ));
        // Someone else's terminal id is not a Bot terminal for this user.
        assert!(matches!(resolve_actor(&conn, "u2", Some("t1")), Err(BotError::Invalid(_))));
        archive_bot(&conn, "u1", &bot.id).unwrap();
        assert!(matches!(resolve_actor(&conn, "u1", Some("t1")), Err(BotError::Invalid(_))));
    }

    fn adopt_in(conn: &Connection, term: &str, name: &str, space: Option<&str>, manager: bool) -> Result<TerminalBotRow, BotError> {
        adopt_terminal(
            conn,
            "u1",
            &AdoptRequest { terminal_id: term, name, role: None, handle: None, space_id: space, is_manager: manager },
        )
    }

    fn managers(conn: &Connection, scope: SpaceScope<'_>) -> Vec<String> {
        list_bots(conn, "u1", scope).unwrap().into_iter().filter(|b| b.is_manager).map(|b| b.name).collect()
    }

    #[test]
    fn one_manager_per_space_including_default_and_adopting_a_new_one_switches() {
        let conn = test_conn();
        spaces::create_space(&conn, "s-a", "u1", "A", None, None, None, 0).unwrap();
        for t in ["t1", "t2", "t3", "t4"] {
            add_terminal(&conn, t, "m1");
        }
        // Default Space (NULL) has its own manager, independent of Space A's.
        let d1 = adopt_in(&conn, "t1", "D1", None, true).unwrap();
        let a1 = adopt_in(&conn, "t2", "A1", Some("s-a"), true).unwrap();
        assert!(d1.is_manager && a1.is_manager);
        assert_eq!(managers(&conn, SpaceScope::Unscoped), ["D1"]);
        assert_eq!(managers(&conn, SpaceScope::Space("s-a")), ["A1"]);
        // A non-manager Bot is the default.
        let d2 = adopt_in(&conn, "t3", "D2", None, false).unwrap();
        assert!(!d2.is_manager);
        // Adopting a new manager in Default clears the old one (same transaction).
        adopt_in(&conn, "t4", "D3", None, true).unwrap();
        assert_eq!(managers(&conn, SpaceScope::Unscoped), ["D3"]);
        assert_eq!(managers(&conn, SpaceScope::Space("s-a")), ["A1"]);
        // PATCH is_manager=true switches too; false clears.
        let patched = update_bot(&conn, "u1", &d2.id, &BotPatch { is_manager: Some(true), ..Default::default() }).unwrap();
        assert!(patched.is_manager);
        assert_eq!(managers(&conn, SpaceScope::Unscoped), ["D2"]);
        update_bot(&conn, "u1", &d2.id, &BotPatch { is_manager: Some(false), ..Default::default() }).unwrap();
        assert!(managers(&conn, SpaceScope::Unscoped).is_empty());
        // Omitted leaves the flag alone.
        update_bot(&conn, "u1", &a1.id, &BotPatch { name: Some("A1b"), ..Default::default() }).unwrap();
        assert_eq!(managers(&conn, SpaceScope::Space("s-a")), ["A1b"]);
        // The partial unique index backs the rule up.
        let dup = conn.execute("UPDATE terminal_bots SET is_manager = 1 WHERE name = 'D1'", []);
        assert!(dup.is_ok(), "D1 was cleared, so flagging it is allowed once");
        let dup = conn.execute("UPDATE terminal_bots SET is_manager = 1 WHERE name = 'D3'", []);
        assert!(dup.is_err(), "two managers in the Default Space violate the index");
    }

    #[test]
    fn moving_a_manager_keeps_the_flag_only_into_a_space_without_one() {
        let conn = test_conn();
        spaces::create_space(&conn, "s-a", "u1", "A", None, None, None, 0).unwrap();
        spaces::create_space(&conn, "s-b", "u1", "B", None, None, None, 1).unwrap();
        for t in ["t1", "t2"] {
            add_terminal(&conn, t, "m1");
        }
        let a = adopt_in(&conn, "t1", "A", Some("s-a"), true).unwrap();
        let b = adopt_in(&conn, "t2", "B", Some("s-b"), true).unwrap();
        // Into a Space that already has a manager: refused, nothing changes.
        let err = update_bot(&conn, "u1", &a.id, &BotPatch { space_id: Some(Some("s-b")), ..Default::default() });
        assert!(matches!(err, Err(BotError::Conflict(m)) if m.contains("already has a manager")));
        let still = get_bot(&conn, "u1", &a.id).unwrap().unwrap();
        assert_eq!((still.space_id.as_deref(), still.is_manager), (Some("s-a"), true));
        // Same for Default (NULL) once it has one.
        add_terminal(&conn, "t3", "m1");
        adopt_in(&conn, "t3", "D", None, true).unwrap();
        let err = update_bot(&conn, "u1", &a.id, &BotPatch { space_id: Some(None), ..Default::default() });
        assert!(matches!(err, Err(BotError::Conflict(_))));
        // Into a Space without a manager: the flag moves along.
        spaces::create_space(&conn, "s-c", "u1", "C", None, None, None, 2).unwrap();
        let moved = update_bot(&conn, "u1", &a.id, &BotPatch { space_id: Some(Some("s-c")), ..Default::default() }).unwrap();
        assert_eq!((moved.space_id.as_deref(), moved.is_manager), (Some("s-c"), true));
        // A regular Bot moves freely, even into a Space with a manager.
        let reg = update_bot(&conn, "u1", &b.id, &BotPatch { is_manager: Some(false), ..Default::default() }).unwrap();
        assert!(!reg.is_manager);
        let moved = update_bot(&conn, "u1", &b.id, &BotPatch { space_id: Some(Some("s-c")), ..Default::default() }).unwrap();
        assert_eq!((moved.space_id.as_deref(), moved.is_manager), (Some("s-c"), false));
        // Moving and asking to be manager at once takes over the target Space.
        let took = update_bot(
            &conn,
            "u1",
            &b.id,
            &BotPatch { space_id: Some(Some("s-c")), is_manager: Some(true), ..Default::default() },
        )
        .unwrap();
        assert!(took.is_manager);
        assert_eq!(managers(&conn, SpaceScope::Space("s-c")), ["B"]);
    }

    #[test]
    fn an_archived_manager_does_not_block_a_new_one() {
        let conn = test_conn();
        for t in ["t1", "t2", "t3"] {
            add_terminal(&conn, t, "m1");
        }
        let old = adopt_in(&conn, "t1", "Old", None, true).unwrap();
        archive_bot(&conn, "u1", &old.id).unwrap();
        // Archiving clears nothing: the row keeps its flag, but the index ignores it.
        assert!(get_bot(&conn, "u1", &old.id).unwrap().unwrap().is_manager);
        let new = adopt_in(&conn, "t2", "New", None, true).unwrap();
        assert!(new.is_manager);
        assert_eq!(managers(&conn, SpaceScope::Unscoped), ["New"]);
        // Another user's manager in the same (NULL) Space is independent.
        add_terminal(&conn, "t-u2", "m2");
        let theirs = adopt_terminal(
            &conn,
            "u2",
            &AdoptRequest { terminal_id: "t-u2", name: "Theirs", role: None, handle: None, space_id: None, is_manager: true },
        )
        .unwrap();
        assert!(theirs.is_manager);
        assert!(get_bot(&conn, "u1", &new.id).unwrap().unwrap().is_manager);
    }

    #[test]
    fn only_the_owner_may_set_manager_flags() {
        assert!(check_manager_actor(&Actor::Owner).is_ok());
        assert!(check_manager_actor(&Actor::System).is_ok());
        assert!(matches!(check_manager_actor(&Actor::Bot("b".into())), Err(BotError::Forbidden(_))));
    }

    #[test]
    fn migration_is_additive_on_an_existing_database() {
        // A database from before the column: terminal_bots without is_manager.
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        conn.execute_batch(
            "DROP INDEX idx_terminal_bots_manager;
             ALTER TABLE terminal_bots DROP COLUMN is_manager;",
        )
        .unwrap();
        users::create_user(&conn, "u1", "local", "u1", "U1", None, "admin").unwrap();
        machines::ensure_machine_for_user(&conn, "m1", "u1", "M1", Some("linux"), Some("/tmp")).unwrap();
        add_terminal(&conn, "t1", "m1");
        conn.execute(
            "INSERT INTO terminal_bots (id, user_id, space_id, terminal_id, machine_id, name, handle, created_at, updated_at)
             VALUES ('old', 'u1', NULL, 't1', 'm1', 'Old', 'old', 1, 1)",
            [],
        )
        .unwrap();
        init_db(&conn).unwrap();
        let bot = get_bot(&conn, "u1", "old").unwrap().unwrap();
        assert!(!bot.is_manager, "existing Bots are not managers");
        // An old hub's insert (no is_manager column named) still works on the new schema.
        add_terminal(&conn, "t2", "m1");
        conn.execute(
            "INSERT INTO terminal_bots (id, user_id, space_id, terminal_id, machine_id, name, handle, created_at, updated_at)
             VALUES ('old2', 'u1', NULL, 't2', 'm1', 'Old2', 'old2', 1, 1)",
            [],
        )
        .unwrap();
    }

    #[test]
    fn list_state_counts_items_and_asks_and_reads_run_signals() {
        use offdesk_protocol::{AgentRunStatus, RunAgent};
        let conn = test_conn();
        for t in ["t1", "t2", "t-gone"] {
            add_terminal(&conn, t, "m1");
        }
        let a = adopt_in(&conn, "t1", "A", None, false).unwrap();
        let b = adopt_in(&conn, "t2", "B", None, false).unwrap();
        let c = adopt_in(&conn, "t-gone", "C", None, false).unwrap();
        // Items: two open, one closed for A; none for B.
        for (n, status) in [(1, "planned"), (2, "review"), (3, "done")] {
            conn.execute(
                "INSERT INTO bot_work_items (id, number, user_id, space_id, bot_id, title, status, created_at, updated_at)
                 VALUES (?1, ?2, 'u1', NULL, ?3, 'x', ?4, 1, 1)",
                params![format!("i{n}"), n, a.id, status],
            )
            .unwrap();
        }
        // B handed A two items: one back in review, one done. Only the review counts, for B.
        for (n, status) in [(4, "review"), (5, "done")] {
            conn.execute(
                "INSERT INTO bot_work_items (id, number, user_id, space_id, bot_id, title, status, created_at, updated_at, requested_by_bot_id)
                 VALUES (?1, ?2, 'u1', NULL, ?3, 'x', ?4, 1, 1, ?5)",
                params![format!("i{n}"), n, a.id, status, b.id],
            )
            .unwrap();
        }
        // Asks: one open and one answered for A.
        for (id, status) in [("k1", "open"), ("k2", "answered")] {
            conn.execute(
                "INSERT INTO bot_asks (id, user_id, space_id, bot_id, terminal_id, question, status, created_at)
                 VALUES (?1, 'u1', NULL, ?2, 't1', 'q?', ?3, 1)",
                params![id, a.id, status],
            )
            .unwrap();
        }
        // A: a run that started via /api/agent-runs and has since been driven by hooks.
        let run = agent_runs::insert(&conn, "m1", "t1", RunAgent::Claude, "/tmp", AgentRunStatus::Working).unwrap();
        // B: a run seen only by process detection (no hook events).
        let run_b = agent_runs::insert(&conn, "m1", "t2", RunAgent::Codex, "/tmp", AgentRunStatus::Idle).unwrap();
        agent_runs::insert_event(&conn, &run_b.id, "status", &serde_json::json!({ "status": "idle", "source": "answer" })).unwrap();
        agent_runs::insert_event(&conn, &run.id, "start", &serde_json::json!({})).unwrap();
        assert!(!agent_runs::has_hook_signal(&conn, &run.id).unwrap(), "a start event is not a hook signal");
        agent_runs::insert_event(&conn, &run.id, "status", &serde_json::json!({ "status": "working", "source": "hooks" })).unwrap();
        assert!(agent_runs::has_hook_signal(&conn, &run.id).unwrap());
        assert!(!agent_runs::has_hook_signal(&conn, &run_b.id).unwrap(), "hub-synthesized events are not hook signals");

        let mut live = HashMap::new();
        live.insert("t1".to_string(), LiveTerminal { title: "claude".into(), cwd: "/work".into(), reachable: true, machine_id: "m1".into() });
        live.insert("t2".to_string(), LiveTerminal { title: "codex".into(), cwd: "/work2".into(), reachable: false, machine_id: "m1".into() });
        let online: HashSet<String> = ["m1".to_string()].into();
        let views = bot_views(&conn, "u1", list_bots(&conn, "u1", SpaceScope::All).unwrap(), &live, &online).unwrap();
        let by = |id: &str| views.iter().find(|v| v.bot.id == id).unwrap();

        let va = by(&a.id);
        assert_eq!((va.open_items, va.open_asks, va.open_reviews), (3, 1, 0));
        assert_eq!((va.terminal_title.as_deref(), va.cwd.as_deref(), va.reachable), (Some("claude"), Some("/work"), true));
        assert_eq!((va.agent_present, va.run_status.as_deref(), va.run_reporting), (true, Some("working"), true));

        let vb = by(&b.id);
        assert_eq!((vb.open_items, vb.open_asks, vb.open_reviews), (0, 0, 1));
        assert!(!vb.reachable);
        assert_eq!((vb.agent_present, vb.run_status.as_deref(), vb.run_reporting), (true, Some("idle"), false));

        // No run and no live terminal: stored title/cwd, unreachable, nothing present.
        let vc = by(&c.id);
        assert_eq!((vc.agent_present, vc.run_status.as_deref(), vc.run_reporting, vc.reachable), (false, None, false, false));
        assert_eq!((vc.terminal_title.as_deref(), vc.cwd.as_deref()), (Some("t"), Some("/tmp")));

        // An ended run is not an agent present.
        agent_runs::set_status(&conn, &run.id, AgentRunStatus::Done).unwrap();
        let again = bot_views(&conn, "u1", vec![get_bot(&conn, "u1", &a.id).unwrap().unwrap()], &live, &online).unwrap();
        assert_eq!((again[0].agent_present, again[0].run_status.as_deref()), (false, Some("done")));
        // JSON carries the flattened Bot plus the state fields.
        let json = serde_json::to_value(&again[0]).unwrap();
        assert_eq!(json["id"], a.id);
        assert_eq!(json["is_manager"], false);
        assert_eq!(json["open_items"], 3);
        assert_eq!(json["open_reviews"], 0);
    }

    fn view_of(conn: &Connection, bot_id: &str, live: &HashMap<String, LiveTerminal>, online: &[&str]) -> TerminalBotView {
        let online: HashSet<String> = online.iter().map(|m| m.to_string()).collect();
        let bot = get_bot(conn, "u1", bot_id).unwrap().unwrap();
        bot_views(conn, "u1", vec![bot], live, &online).unwrap().remove(0)
    }

    fn insert_item_at(conn: &Connection, bot_id: &str, n: i64, status: &str, updated_at: i64) {
        conn.execute(
            "INSERT INTO bot_work_items (id, number, user_id, space_id, bot_id, title, status, created_at, updated_at)
             VALUES (?1, ?2, 'u1', NULL, ?3, 'x', ?4, 1, ?5)",
            params![format!("si{n}"), n, bot_id, status, updated_at],
        )
        .unwrap();
    }

    #[test]
    fn machine_online_separates_gone_terminal_from_dropped_machine() {
        let conn = test_conn();
        add_terminal(&conn, "t1", "m1");
        let bot = adopt(&conn, "t1", "A").unwrap();
        let mut live = HashMap::new();
        // Live and reachable, machine connected.
        live.insert("t1".to_string(), LiveTerminal { title: "x".into(), cwd: "/".into(), reachable: true, machine_id: "m1".into() });
        let v = view_of(&conn, &bot.id, &live, &["m1"]);
        assert!(v.reachable && v.machine_online);
        // Machine dropped: the hub keeps the terminal as unreachable.
        live.insert("t1".to_string(), LiveTerminal { title: "x".into(), cwd: "/".into(), reachable: false, machine_id: "m1".into() });
        let v = view_of(&conn, &bot.id, &live, &[]);
        assert!(!v.reachable && !v.machine_online);
        // Terminal missing from the live list but its machine is online: 离线, not 断线.
        let v = view_of(&conn, &bot.id, &HashMap::new(), &["m1"]);
        assert!(!v.reachable && v.machine_online);
        // Missing and the machine is down too.
        let v = view_of(&conn, &bot.id, &HashMap::new(), &[]);
        assert!(!v.reachable && !v.machine_online);
        // JSON carries both new fields.
        let json = serde_json::to_value(&v).unwrap();
        assert_eq!(json["machine_online"], false);
        assert!(json["stuck_reason"].is_null());
    }

    #[test]
    fn stale_item_marks_the_bot_stuck_only_when_working_or_waiting_for_over_a_day() {
        let conn = test_conn();
        add_terminal(&conn, "t1", "m1");
        add_terminal(&conn, "t2", "m1");
        let a = adopt(&conn, "t1", "A").unwrap();
        let b = adopt(&conn, "t2", "B").unwrap();
        let live = HashMap::new();
        let old = now_ms() - STALE_ITEM_MS - 60_000;
        let fresh = now_ms() - 60_000;
        // A: a working item that is 24 h+ old. B: a fresh working item plus stale planned/review/done items.
        insert_item_at(&conn, &a.id, 1, "working", old);
        insert_item_at(&conn, &b.id, 2, "working", fresh);
        insert_item_at(&conn, &b.id, 3, "planned", old);
        insert_item_at(&conn, &b.id, 4, "review", old);
        insert_item_at(&conn, &b.id, 5, "done", old);
        assert_eq!(view_of(&conn, &a.id, &live, &["m1"]).stuck_reason.as_deref(), Some("stale_item"));
        assert_eq!(view_of(&conn, &b.id, &live, &["m1"]).stuck_reason, None);
        // A stale waiting item counts too.
        insert_item_at(&conn, &b.id, 6, "waiting", old);
        assert_eq!(view_of(&conn, &b.id, &live, &["m1"]).stuck_reason.as_deref(), Some("stale_item"));
    }

    #[test]
    fn errored_latest_run_marks_the_bot_stuck() {
        use offdesk_protocol::{AgentRunStatus, RunAgent};
        let conn = test_conn();
        add_terminal(&conn, "t1", "m1");
        let bot = adopt(&conn, "t1", "A").unwrap();
        let live = HashMap::new();
        let run = agent_runs::insert(&conn, "m1", "t1", RunAgent::Claude, "/tmp", AgentRunStatus::Working).unwrap();
        assert_eq!(view_of(&conn, &bot.id, &live, &["m1"]).stuck_reason, None);
        agent_runs::set_status(&conn, &run.id, AgentRunStatus::Error).unwrap();
        assert_eq!(view_of(&conn, &bot.id, &live, &["m1"]).stuck_reason.as_deref(), Some("run_error"));
        // Only the latest run counts: a newer healthy run clears it.
        std::thread::sleep(std::time::Duration::from_millis(2));
        agent_runs::insert(&conn, "m1", "t1", RunAgent::Claude, "/tmp", AgentRunStatus::Working).unwrap();
        assert_eq!(view_of(&conn, &bot.id, &live, &["m1"]).stuck_reason, None);
        // A stale item wins over a run error.
        insert_item_at(&conn, &bot.id, 1, "working", 1);
        assert_eq!(view_of(&conn, &bot.id, &live, &["m1"]).stuck_reason.as_deref(), Some("stale_item"));
    }

    #[test]
    fn hibernation_migration_adds_columns_and_exposes_view_fields() {
        let conn = Connection::open_in_memory().unwrap();
        // Simulate a legacy DB created before hibernation columns existed.
        conn.execute_batch(
            "
            CREATE TABLE users (id TEXT PRIMARY KEY, provider TEXT NOT NULL, provider_id TEXT NOT NULL, display_name TEXT NOT NULL, avatar_url TEXT, role TEXT NOT NULL DEFAULT 'user', created_at INTEGER NOT NULL);
            CREATE TABLE machines (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, machine_secret_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'offline', os TEXT, home_dir TEXT, last_seen_at INTEGER, created_at INTEGER NOT NULL);
            CREATE TABLE terminal_sessions (id TEXT PRIMARY KEY, machine_id TEXT NOT NULL, title TEXT NOT NULL, cwd TEXT NOT NULL, cols INTEGER NOT NULL, rows INTEGER NOT NULL, created_at INTEGER NOT NULL, destroyed_at INTEGER);
            CREATE TABLE terminal_bots (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, space_id TEXT, terminal_id TEXT NOT NULL, machine_id TEXT NOT NULL, name TEXT NOT NULL, handle TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', engine TEXT, agent_session_ref TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER);
            INSERT INTO users VALUES ('u1', 'local', 'u1', 'U1', NULL, 'admin', 1);
            INSERT INTO machines VALUES ('m1', 'u1', 'M1', 'h', 'online', 'linux', '/tmp', 1, 1);
            INSERT INTO terminal_sessions VALUES ('t1', 'm1', 't', '/tmp', 80, 24, 1, NULL);
            INSERT INTO terminal_bots VALUES ('b1', 'u1', NULL, 't1', 'm1', 'Legacy', 'legacy', '', 'claude', NULL, 1, 1, NULL);
            ",
        )
        .unwrap();

        init_db(&conn).unwrap();
        // Idempotent second run.
        init_db(&conn).unwrap();

        let bot = get_bot(&conn, "u1", "b1").unwrap().unwrap();
        assert_eq!(bot.sleep_state, BotSleepState::Active);
        assert_eq!(bot.hibernated_at, None);
        assert!(!bot.keep_awake);
        assert_eq!(bot.idle_ttl_minutes, None);

        // Update keep_awake and idle_ttl_minutes, and validate bounds.
        assert!(matches!(
            update_bot(&conn, "u1", "b1", &BotPatch { idle_ttl_minutes: Some(Some(0)), ..Default::default() }),
            Err(BotError::Invalid(_))
        ));
        let updated = update_bot(
            &conn,
            "u1",
            "b1",
            &BotPatch { keep_awake: Some(true), idle_ttl_minutes: Some(Some(45)), ..Default::default() },
        )
        .unwrap();
        assert!(updated.keep_awake);
        assert_eq!(updated.idle_ttl_minutes, Some(45));

        // Explicit None clears idle_ttl_minutes.
        let cleared = update_bot(
            &conn,
            "u1",
            "b1",
            &BotPatch { idle_ttl_minutes: Some(None), ..Default::default() },
        )
        .unwrap();
        assert_eq!(cleared.idle_ttl_minutes, None);

        // Mark hibernated and verify serialized view fields (and resume_json hidden).
        assert!(mark_hibernated(&conn, "b1", 12345, r#"{"cwd":"/tmp","cols":80,"rows":24}"#, Some("sess-1"), Some("claude")).unwrap());
        let view = view_of(&conn, "b1", &HashMap::new(), &["m1"]);
        let json = serde_json::to_value(&view).unwrap();
        assert_eq!(json["sleep_state"], "hibernated");
        assert_eq!(json["hibernated_at"], 12345);
        assert_eq!(json["keep_awake"], true);
        assert!(json["idle_ttl_minutes"].is_null());
        assert!(json.get("resume_json").is_none(), "resume_json must stay internal");
        assert_eq!(json["agent_session_ref"], "sess-1");
    }

    #[test]
    fn bot_views_excludes_destroyed_subsessions_and_destroyed_primary_while_keeping_hibernated() {
        let conn = test_conn();
        for t in ["t-prim", "t-sub-live", "t-sub-dead", "t-dead-prim"] {
            add_terminal(&conn, t, "m1");
        }
        let sleeper = adopt_in(&conn, "t-prim", "Sleeper", None, false).unwrap();
        attach_session(&conn, "u1", &sleeper.id, "t-sub-live", None).unwrap();
        attach_session(&conn, "u1", &sleeper.id, "t-sub-dead", None).unwrap();
        terminal_sessions::mark_destroyed(&conn, "t-sub-dead").unwrap();
        terminal_sessions::mark_hibernated(&conn, "t-prim", 1_700_000_000_000, "/tmp", 120, 36).unwrap();
        mark_hibernated(
            &conn,
            &sleeper.id,
            1_700_000_000_000,
            r#"{"agent":"antigravity","argv":[],"cwd":"/tmp","cols":120,"rows":36,"bot":true,"manager":false}"#,
            Some("conv-1"),
            Some("antigravity"),
        )
        .unwrap();

        let dead = adopt_in(&conn, "t-dead-prim", "DeadPrimary", None, false).unwrap();
        terminal_sessions::mark_destroyed(&conn, "t-dead-prim").unwrap();

        let mut live = HashMap::new();
        live.insert(
            "t-sub-live".to_string(),
            LiveTerminal {
                title: "agy".into(),
                cwd: "/tmp".into(),
                reachable: true,
                machine_id: "m1".into(),
            },
        );

        let sleeper_view = view_of(&conn, &sleeper.id, &live, &["m1"]);
        let sleeper_ids: Vec<&str> = sleeper_view
            .sessions
            .iter()
            .map(|s| s.terminal_id.as_str())
            .collect();
        assert!(sleeper_ids.contains(&"t-sub-live"), "live sub-session kept");
        assert!(sleeper_ids.contains(&"t-prim"), "hibernated primary kept");
        assert!(
            !sleeper_ids.contains(&"t-sub-dead"),
            "destroyed sub-session must be filtered out: {sleeper_ids:?}"
        );

        let dead_view = view_of(&conn, &dead.id, &live, &["m1"]);
        assert!(
            dead_view.sessions.is_empty(),
            "destroyed active primary terminal must not appear in sessions: {:?}",
            dead_view.sessions
        );
    }

    #[test]
    fn notification_prefs_migration_defaults_patch_and_gating() {
        let conn = Connection::open_in_memory().unwrap();
        // Legacy terminal_bots table without notify_* columns.
        conn.execute_batch(
            "
            CREATE TABLE users (id TEXT PRIMARY KEY, provider TEXT NOT NULL, provider_id TEXT NOT NULL, display_name TEXT NOT NULL, avatar_url TEXT, role TEXT NOT NULL DEFAULT 'user', created_at INTEGER NOT NULL);
            CREATE TABLE machines (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, machine_secret_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'offline', os TEXT, home_dir TEXT, last_seen_at INTEGER, created_at INTEGER NOT NULL);
            CREATE TABLE terminal_sessions (id TEXT PRIMARY KEY, machine_id TEXT NOT NULL, title TEXT NOT NULL, cwd TEXT NOT NULL, cols INTEGER NOT NULL, rows INTEGER NOT NULL, created_at INTEGER NOT NULL, destroyed_at INTEGER);
            CREATE TABLE terminal_bots (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, space_id TEXT, terminal_id TEXT NOT NULL, machine_id TEXT NOT NULL, name TEXT NOT NULL, handle TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', engine TEXT, agent_session_ref TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER);
            INSERT INTO users VALUES ('u1', 'local', 'u1', 'U1', NULL, 'admin', 1);
            INSERT INTO machines VALUES ('m1', 'u1', 'M1', 'h', 'online', 'linux', '/tmp', 1, 1);
            INSERT INTO terminal_sessions VALUES ('t1', 'm1', 't', '/tmp', 80, 24, 1, NULL);
            INSERT INTO terminal_bots VALUES ('b1', 'u1', NULL, 't1', 'm1', 'Legacy', 'legacy', '', 'claude', NULL, 1, 1, NULL);
            ",
        )
        .unwrap();

        init_db(&conn).unwrap();
        init_db(&conn).unwrap();

        let bot = get_bot(&conn, "u1", "b1").unwrap().unwrap();
        assert!(!bot.notify_muted);
        assert!(bot.notify_on_permission);
        assert!(bot.notify_on_done);
        assert!(bot.notify_on_error);
        assert!(bot.should_notify(BotNotifyEvent::Permission));
        assert!(bot.should_notify(BotNotifyEvent::Done));
        assert!(bot.should_notify(BotNotifyEvent::Error));

        // Partial update disables only notify_on_done, preserving other flags.
        let updated = update_bot(
            &conn,
            "u1",
            "b1",
            &BotPatch {
                notify_on_done: Some(false),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(!updated.notify_muted);
        assert!(updated.notify_on_permission);
        assert!(!updated.notify_on_done);
        assert!(updated.notify_on_error);
        assert!(updated.should_notify(BotNotifyEvent::Permission));
        assert!(!updated.should_notify(BotNotifyEvent::Done));
        assert!(updated.should_notify(BotNotifyEvent::Error));

        // Muting overrides all categories without clobbering individual preferences.
        let muted = update_bot(
            &conn,
            "u1",
            "b1",
            &BotPatch {
                notify_muted: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(muted.notify_muted);
        assert!(muted.notify_on_permission);
        assert!(!muted.notify_on_done);
        assert!(muted.notify_on_error);
        assert!(!muted.should_notify(BotNotifyEvent::Permission));
        assert!(!muted.should_notify(BotNotifyEvent::Done));
        assert!(!muted.should_notify(BotNotifyEvent::Error));

        // Serialized view exposes all 4 fields at top level.
        let view = view_of(&conn, "b1", &HashMap::new(), &["m1"]);
        let json = serde_json::to_value(&view).unwrap();
        assert_eq!(json["notify_muted"], true);
        assert_eq!(json["notify_on_permission"], true);
        assert_eq!(json["notify_on_done"], false);
        assert_eq!(json["notify_on_error"], true);
    }

    #[test]
    fn detach_primary_promotes_next_session_or_leaves_bot_alive_with_empty_terminal_id() {
        let conn = test_conn();
        for t in ["t1", "t2", "t3", "t4"] {
            add_terminal(&conn, t, "m1");
        }
        let bot = adopt(&conn, "t1", "Alpha").unwrap();
        attach_session(&conn, "u1", &bot.id, "t2", None).unwrap();
        // Ensure t3 has a strictly newer created_at so ordering is deterministic.
        conn.execute(
            "INSERT INTO terminal_bot_sessions (bot_id, terminal_id, task_ref, created_at)
             VALUES (?1, 't3', NULL, ?2)",
            params![bot.id, now_ms() + 10_000],
        )
        .unwrap();

        // Detaching primary t1 promotes most-recent remaining session t3; Bot stays unarchived.
        let affected = detach_session(&conn, "t1").unwrap();
        assert_eq!(affected.as_deref(), Some(bot.id.as_str()));
        let after_first = get_bot(&conn, "u1", &bot.id).unwrap().unwrap();
        assert!(after_first.archived_at.is_none());
        assert_eq!(after_first.terminal_id, "t3");

        // Detaching t3 promotes t2.
        let affected = detach_session(&conn, "t3").unwrap();
        assert_eq!(affected.as_deref(), Some(bot.id.as_str()));
        let after_second = get_bot(&conn, "u1", &bot.id).unwrap().unwrap();
        assert!(after_second.archived_at.is_none());
        assert_eq!(after_second.terminal_id, "t2");

        // Detaching last remaining session t2 sets terminal_id = "" and NEVER archives Bot.
        let affected = detach_session(&conn, "t2").unwrap();
        assert_eq!(affected.as_deref(), Some(bot.id.as_str()));
        let zero_sessions = get_bot(&conn, "u1", &bot.id).unwrap().unwrap();
        assert!(zero_sessions.archived_at.is_none());
        assert_eq!(zero_sessions.terminal_id, "");

        // Empty terminal_id never matches any Bot.
        assert!(find_bot_for_terminal(&conn, "u1", "").unwrap().is_none());
        assert!(find_bot_for_terminal(&conn, "u1", "   ").unwrap().is_none());
        assert!(find_active_bot_by_terminal(&conn, "").unwrap().is_none());
        assert!(!terminal_belongs_to_bot(&conn, &zero_sessions, "").unwrap());

        // A second active Bot can ALSO have terminal_id = "" (partial unique index allows it!).
        let bot2 = adopt(&conn, "t4", "Beta").unwrap();
        detach_session(&conn, "t4").unwrap();
        let zero2 = get_bot(&conn, "u1", &bot2.id).unwrap().unwrap();
        assert!(zero2.archived_at.is_none());
        assert_eq!(zero2.terminal_id, "");

        // bot_views handles 0-session Bots cleanly and still reports machine_online.
        let view = view_of(&conn, &bot.id, &HashMap::new(), &["m1"]);
        assert!(view.machine_online);
        assert!(!view.reachable);
        assert!(view.sessions.is_empty());

        // Re-attaching a session seamlessly populates terminal_bots.terminal_id.
        attach_session(&conn, "u1", &bot.id, "t1", None).unwrap();
        let reattached = get_bot(&conn, "u1", &bot.id).unwrap().unwrap();
        assert_eq!(reattached.terminal_id, "t1");
    }

    #[test]
    fn legacy_unique_terminal_index_is_upgraded_idempotently() {
        let conn = test_conn();
        // Simulate an older DB whose idx_terminal_bots_terminal lacks `terminal_id != ''`.
        conn.execute_batch(
            "DROP INDEX IF EXISTS idx_terminal_bots_terminal;
             CREATE UNIQUE INDEX idx_terminal_bots_terminal
                 ON terminal_bots(terminal_id) WHERE archived_at IS NULL;",
        )
        .unwrap();

        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let idx_sql: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_terminal_bots_terminal'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(idx_sql.contains("terminal_id != ''"), "unexpected index sql: {idx_sql}");

        // Multiple active Bots with empty terminal_id are now allowed.
        for (id, handle) in [("b-empty-1", "e1"), ("b-empty-2", "e2")] {
            conn.execute(
                "INSERT INTO terminal_bots (id, user_id, space_id, terminal_id, machine_id, name, handle, created_at, updated_at)
                 VALUES (?1, 'u1', NULL, '', 'm1', ?2, ?2, 1, 1)",
                params![id, handle],
            )
            .unwrap();
        }
    }

    #[test]
    fn runtime_mode_migration_helpers_and_structured_bot_view() {
        let conn = test_conn();
        add_terminal(&conn, "t1", "m1");
        // Idempotent re-init keeps schema healthy.
        init_schema(&conn).unwrap();
        assert!(crate::db::column_exists(&conn, "terminal_bots", "runtime_mode").unwrap());
        assert!(crate::db::column_exists(&conn, "terminal_bots", "structured_session_id").unwrap());

        let bot = adopt(&conn, "t1", "StructBot").unwrap();
        assert_eq!(bot.runtime_mode, "pty");
        assert_eq!(bot.structured_session_id, None);
        assert!(find_active_bot_by_structured_session(&conn, "s-struct-1")
            .unwrap()
            .is_none());

        // Insert a structured agent_session and link it via update_bot_runtime_mode.
        crate::db::agent_sessions::insert_session(
            &conn,
            "s-struct-1",
            "u1",
            "m1",
            offdesk_protocol::AgentKind::Claude,
            "/work/project",
            "StructBot",
            offdesk_protocol::AgentSessionStatus::Idle,
            true,
            None,
            Some("claude-opus-4-6"),
        )
        .unwrap();
        assert!(update_bot_runtime_mode(&conn, &bot.id, "structured", Some("s-struct-1")).unwrap());

        let found = find_active_bot_by_structured_session(&conn, "s-struct-1")
            .unwrap()
            .expect("active bot found by structured_session_id");
        assert_eq!(found.id, bot.id);
        assert_eq!(found.runtime_mode, "structured");
        assert_eq!(found.structured_session_id.as_deref(), Some("s-struct-1"));

        // `find_bot_for_terminal` also resolves structured Bots by their active `structured_session_id`.
        let found_via_terminal = find_bot_for_terminal(&conn, "u1", "s-struct-1")
            .unwrap()
            .expect("find_bot_for_terminal matches structured_session_id");
        assert_eq!(found_via_terminal.id, bot.id);

        // Blank session id never matches.
        assert!(find_active_bot_by_structured_session(&conn, "   ")
            .unwrap()
            .is_none());

        // bot_views surfaces runtime_mode, structured_session_id, cwd, reachable, agent_present, run_status.
        let view = view_of(&conn, &bot.id, &HashMap::new(), &["m1"]);
        let json = serde_json::to_value(&view).unwrap();
        assert_eq!(json["runtime_mode"], "structured");
        assert_eq!(json["structured_session_id"], "s-struct-1");
        assert_eq!(view.bot.engine.as_deref(), Some("claude"));
        assert!(view.reachable);
        assert!(view.agent_present);
        assert_eq!(view.run_status.as_deref(), Some("idle"));

        // Archived bot is excluded from find_active_bot_by_structured_session.
        archive_bot(&conn, "u1", &bot.id).unwrap();
        assert!(find_active_bot_by_structured_session(&conn, "s-struct-1")
            .unwrap()
            .is_none());
    }
}
