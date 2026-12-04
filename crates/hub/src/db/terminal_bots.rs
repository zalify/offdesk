//! Terminal Bots: a long-lived terminal adopted as a named Bot.
//!
//! A Bot is keyed on a terminal id (stable across node restarts). Uniqueness is only
//! enforced among non-archived rows: one Bot per terminal, one handle per user.
//! Archiving a Bot never touches its terminal.

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use super::bot_text::{check_len, clean_plain, MAX_NAME, MAX_ROLE};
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
}

const BOT_COLUMNS: &str = "id, user_id, space_id, terminal_id, machine_id, name, handle, role, engine, \
     agent_session_ref, created_at, updated_at, archived_at";

fn bot_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TerminalBotRow> {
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
        CREATE UNIQUE INDEX IF NOT EXISTS idx_terminal_bots_terminal
            ON terminal_bots(terminal_id) WHERE archived_at IS NULL;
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
        ",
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

/// A terminal row belonging to the user (through its machine): `(machine_id, destroyed)`.
pub fn terminal_for_user(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
) -> rusqlite::Result<Option<(String, bool)>> {
    conn.query_row(
        "SELECT ts.machine_id, ts.destroyed_at IS NOT NULL
         FROM terminal_sessions ts JOIN machines m ON m.id = ts.machine_id
         WHERE ts.id = ?1 AND m.user_id = ?2",
        params![terminal_id, user_id],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)),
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
    let (machine_id, destroyed) = terminal_for_user(conn, user_id, terminal_id)?
        .ok_or_else(|| BotError::NotFound("terminal not found".into()))?;
    if destroyed {
        return Err(BotError::Invalid("terminal is destroyed".into()));
    }
    if find_bot_for_terminal(conn, user_id, terminal_id)?.is_some()
        || terminal_has_active_bot(conn, terminal_id)?
    {
        return Err(BotError::Conflict("terminal is already a bot".into()));
    }
    let space_id = resolve_bot_space(conn, user_id, terminal_id, req.space_id)?;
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
    // Engine as last detected by the node; none until an agent has run in the terminal.
    let engine = agent_runs::latest_for_terminal(conn, terminal_id)?.map(|r| r.agent.as_str().to_string());
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    conn.execute(
        "INSERT INTO terminal_bots
            (id, user_id, space_id, terminal_id, machine_id, name, handle, role, engine,
             created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
        params![id, user_id, space_id, terminal_id, machine_id, name, handle, role, engine, now],
    )
    .map_err(|e| match e {
        rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::ConstraintViolation => {
            BotError::Conflict("terminal or handle is already in use".into())
        }
        other => BotError::Db(other),
    })?;
    get_bot(conn, user_id, &id)?.ok_or_else(|| BotError::NotFound("bot not found".into()))
}

fn terminal_has_active_bot(conn: &Connection, terminal_id: &str) -> rusqlite::Result<bool> {
    let n: i64 = conn.query_row(
        "SELECT COUNT(*) FROM terminal_bots WHERE terminal_id = ?1 AND archived_at IS NULL",
        params![terminal_id],
        |r| r.get(0),
    )?;
    Ok(n > 0)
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

/// The non-archived Bot on a terminal, if any.
pub fn find_bot_for_terminal(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
) -> rusqlite::Result<Option<TerminalBotRow>> {
    conn.query_row(
        &format!(
            "SELECT {BOT_COLUMNS} FROM terminal_bots
             WHERE user_id = ?1 AND terminal_id = ?2 AND archived_at IS NULL"
        ),
        params![user_id, terminal_id],
        bot_row,
    )
    .optional()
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

#[derive(Default)]
pub struct BotPatch<'a> {
    pub name: Option<&'a str>,
    pub role: Option<&'a str>,
    /// `None` leaves the Space alone; `Some(None)` moves the Bot to the Default Space;
    /// `Some(Some(id))` moves it to that Space (which must be the user's).
    pub space_id: Option<Option<&'a str>>,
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
    let role = match patch.role {
        Some(r) => clean_role(r)?,
        None => bot.role.clone(),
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
    let now = now_ms();
    conn.execute(
        "UPDATE terminal_bots SET name = ?1, role = ?2, space_id = ?3, updated_at = ?4
         WHERE id = ?5 AND user_id = ?6",
        params![name, role, space_id, now, id, user_id],
    )?;
    if space_id != bot.space_id {
        conn.execute(
            "UPDATE bot_work_items SET space_id = ?1 WHERE bot_id = ?2 AND user_id = ?3",
            params![space_id, id, user_id],
        )?;
        conn.execute(
            "UPDATE bot_asks SET space_id = ?1 WHERE bot_id = ?2 AND user_id = ?3",
            params![space_id, id, user_id],
        )?;
    }
    get_bot(conn, user_id, id)?.ok_or_else(|| BotError::NotFound("bot not found".into()))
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
    get_bot(conn, user_id, id)?.ok_or_else(|| BotError::NotFound("bot not found".into()))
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

    fn adopt(conn: &Connection, term: &str, name: &str) -> Result<TerminalBotRow, BotError> {
        adopt_terminal(
            conn,
            "u1",
            &AdoptRequest { terminal_id: term, name, role: None, handle: None, space_id: None },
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
            &AdoptRequest { terminal_id: "t3", name: "X", role: None, handle: Some("Probe"), space_id: None },
        );
        assert!(matches!(err, Err(BotError::Conflict(_))));
        // Archiving frees the handle.
        archive_bot(&conn, "u1", &a.id).unwrap();
        let c = adopt_terminal(
            &conn,
            "u1",
            &AdoptRequest { terminal_id: "t3", name: "X", role: None, handle: Some("probe"), space_id: None },
        )
        .unwrap();
        assert_eq!(c.handle, "probe");
        // Another user may use the same handle.
        add_terminal(&conn, "t-u2", "m2");
        let u2 = adopt_terminal(
            &conn,
            "u2",
            &AdoptRequest { terminal_id: "t-u2", name: "Probe", role: None, handle: Some("probe"), space_id: None },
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
            &AdoptRequest { terminal_id: "t1", name: "A", role: Some(&role), handle: None, space_id: None },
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
            &AdoptRequest { terminal_id: "t1", name: "InA", role: None, handle: None, space_id: Some("s-a") },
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
            &BotPatch { name: Some("Renamed"), role: Some("does things"), space_id: Some(Some("s-b")) },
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
}
