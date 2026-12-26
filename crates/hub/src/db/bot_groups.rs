//! Shared Bot Group Chat Rooms (`bot_groups`, `bot_group_members`, `bot_group_threads`,
//! `bot_group_thread_members`, `bot_group_messages`).
//!
//! A group room holds 1+ live Bots of the same user (optionally scoped to a Space) and can
//! host both a main room (`thread_id IS NULL`) and multiple Orca-style topic threads
//! (`bot_group_threads`). Each `(room/thread, bot)` tracks its own `last_seen_seq`, optional
//! isolated `session_terminal_id`, and per-member `stopped_through_seq` circuit-breaker.

use std::collections::HashSet;

use offdesk_protocol::AgentQuestionOption;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use super::bot_messages;
use super::bot_text::{check_len, clean_plain, clean_text};
use super::now_ms;
use super::terminal_bots::{get_bot, require_space, BotError};

pub const MAX_GROUP_NAME: usize = 80;
pub const MAX_GROUP_TOPIC: usize = 500;
pub const MAX_THREAD_TITLE: usize = 80;
pub const DEFAULT_THREAD_TITLE: &str = "新话题";
pub const MAX_AUTO_THREAD_TITLE_CHARS: usize = 36;
pub const MAX_GROUP_MESSAGE_TEXT: usize = 16_000;
pub const DEFAULT_MESSAGE_LIMIT: i64 = 200;
pub const MAX_MESSAGE_LIMIT: i64 = 500;

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bot_groups (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            space_id TEXT,
            name TEXT NOT NULL,
            reply_mode TEXT NOT NULL DEFAULT 'all',
            topic TEXT NOT NULL DEFAULT '',
            isolate_sessions INTEGER NOT NULL DEFAULT 1,
            stopped_through_seq INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            archived_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_bot_groups_user_space
            ON bot_groups(user_id, space_id) WHERE archived_at IS NULL;

        CREATE TABLE IF NOT EXISTS bot_group_members (
            group_id TEXT NOT NULL REFERENCES bot_groups(id) ON DELETE CASCADE,
            bot_id TEXT NOT NULL REFERENCES terminal_bots(id) ON DELETE CASCADE,
            session_terminal_id TEXT,
            last_seen_seq INTEGER NOT NULL DEFAULT 0,
            stopped_through_seq INTEGER NOT NULL DEFAULT 0,
            added_at INTEGER NOT NULL,
            PRIMARY KEY (group_id, bot_id)
        );
        CREATE INDEX IF NOT EXISTS idx_bot_group_members_bot
            ON bot_group_members(bot_id);

        CREATE TABLE IF NOT EXISTS bot_group_threads (
            id TEXT PRIMARY KEY,
            group_id TEXT NOT NULL REFERENCES bot_groups(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            stopped_through_seq INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            archived_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_bot_group_threads_group_updated
            ON bot_group_threads(group_id, updated_at DESC) WHERE archived_at IS NULL;

        CREATE TABLE IF NOT EXISTS bot_group_thread_members (
            thread_id TEXT NOT NULL REFERENCES bot_group_threads(id) ON DELETE CASCADE,
            bot_id TEXT NOT NULL REFERENCES terminal_bots(id) ON DELETE CASCADE,
            session_terminal_id TEXT,
            last_seen_seq INTEGER NOT NULL DEFAULT 0,
            stopped_through_seq INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (thread_id, bot_id)
        );

        CREATE TABLE IF NOT EXISTS bot_group_messages (
            id TEXT PRIMARY KEY,
            group_id TEXT NOT NULL REFERENCES bot_groups(id) ON DELETE CASCADE,
            thread_id TEXT,
            seq INTEGER NOT NULL,
            author_kind TEXT NOT NULL,
            author_bot_id TEXT,
            author_name TEXT NOT NULL,
            text TEXT NOT NULL,
            root_message_id TEXT,
            mentioned_bot_ids TEXT NOT NULL DEFAULT '[]',
            hop_depth INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'posted',
            created_at INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_group_messages_group_seq
            ON bot_group_messages(group_id, seq);
        ",
    )?;

    // Backwards-compatible additive column migrations for existing databases.
    if !super::column_exists(conn, "bot_groups", "reply_mode")? {
        conn.execute(
            "ALTER TABLE bot_groups ADD COLUMN reply_mode TEXT NOT NULL DEFAULT 'all'",
            [],
        )?;
    }
    if !super::column_exists(conn, "bot_groups", "topic")? {
        conn.execute(
            "ALTER TABLE bot_groups ADD COLUMN topic TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    if !super::column_exists(conn, "bot_groups", "isolate_sessions")? {
        conn.execute(
            "ALTER TABLE bot_groups ADD COLUMN isolate_sessions INTEGER NOT NULL DEFAULT 1",
            [],
        )?;
    }
    if !super::column_exists(conn, "bot_group_members", "session_terminal_id")? {
        conn.execute(
            "ALTER TABLE bot_group_members ADD COLUMN session_terminal_id TEXT",
            [],
        )?;
    }
    if !super::column_exists(conn, "bot_group_members", "stopped_through_seq")? {
        conn.execute(
            "ALTER TABLE bot_group_members ADD COLUMN stopped_through_seq INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    if !super::column_exists(conn, "bot_group_messages", "thread_id")? {
        conn.execute(
            "ALTER TABLE bot_group_messages ADD COLUMN thread_id TEXT",
            [],
        )?;
    }
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_bot_group_messages_group_thread_seq
            ON bot_group_messages(group_id, thread_id, seq)",
        [],
    )?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct BotGroupMemberView {
    pub group_id: String,
    pub bot_id: String,
    pub bot_name: String,
    pub bot_handle: String,
    pub bot_role: String,
    pub sleep_state: String,
    pub last_seen_seq: i64,
    pub added_at: i64,
    pub session_terminal_id: Option<String>,
    pub stopped_through_seq: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct BotGroupMessageRow {
    pub id: String,
    pub group_id: String,
    pub thread_id: Option<String>,
    pub seq: i64,
    pub author_kind: String,
    pub author_bot_id: Option<String>,
    pub author_name: String,
    pub text: String,
    pub root_message_id: Option<String>,
    pub mentioned_bot_ids: Vec<String>,
    pub hop_depth: i64,
    pub status: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct BotGroupThreadSummary {
    pub id: String,
    pub group_id: String,
    pub title: String,
    pub stopped_through_seq: i64,
    pub latest_seq: i64,
    pub message_count: i64,
    pub last_message: Option<BotGroupMessageRow>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct BotGroupPendingAsk {
    pub id: String,
    pub bot_id: String,
    pub bot_name: String,
    pub bot_handle: String,
    pub terminal_id: String,
    pub kind: String,
    pub question: String,
    pub options: Vec<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct BotGroupSummary {
    pub id: String,
    pub user_id: String,
    pub space_id: Option<String>,
    pub name: String,
    pub reply_mode: String,
    pub topic: String,
    pub isolate_sessions: bool,
    pub thread_count: i64,
    pub stopped_through_seq: i64,
    pub latest_seq: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub members: Vec<BotGroupMemberView>,
    pub last_message: Option<BotGroupMessageRow>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct BotGroupDetail {
    pub id: String,
    pub user_id: String,
    pub space_id: Option<String>,
    pub name: String,
    pub reply_mode: String,
    pub topic: String,
    pub isolate_sessions: bool,
    pub active_thread_id: Option<String>,
    pub stopped_through_seq: i64,
    pub latest_seq: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub members: Vec<BotGroupMemberView>,
    pub messages: Vec<BotGroupMessageRow>,
    pub threads: Vec<BotGroupThreadSummary>,
    pub pending_asks: Vec<BotGroupPendingAsk>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct StopGroupResult {
    pub stopped_through_seq: i64,
    pub canceled_deliveries: usize,
    pub stopped_bot_id: Option<String>,
    pub thread_id: Option<String>,
}

#[derive(Default)]
pub struct CreateGroupOptions<'a> {
    pub reply_mode: Option<&'a str>,
    pub topic: Option<&'a str>,
    pub isolate_sessions: Option<bool>,
}

#[derive(Default)]
pub struct UpdateGroupOptions<'a> {
    pub name: Option<&'a str>,
    pub reply_mode: Option<&'a str>,
    pub topic: Option<&'a str>,
    pub isolate_sessions: Option<bool>,
    pub add_bot_ids: &'a [String],
    pub remove_bot_ids: &'a [String],
}

pub struct NewGroupMessage<'a> {
    pub group_id: &'a str,
    pub thread_id: Option<&'a str>,
    pub author_kind: &'a str,
    pub author_bot_id: Option<&'a str>,
    pub author_name: &'a str,
    pub text: &'a str,
    pub root_message_id: Option<&'a str>,
    pub mentioned_bot_ids: &'a [String],
    pub hop_depth: i64,
    pub status: &'a str,
}

#[derive(Debug, Clone)]
struct GroupHeader {
    id: String,
    user_id: String,
    space_id: Option<String>,
    name: String,
    reply_mode: String,
    topic: String,
    isolate_sessions: bool,
    stopped_through_seq: i64,
    created_at: i64,
    updated_at: i64,
}

#[derive(Debug, Clone)]
struct ThreadHeader {
    id: String,
    group_id: String,
    title: String,
    stopped_through_seq: i64,
    created_at: i64,
    updated_at: i64,
}

fn clean_group_name(name: &str) -> Result<String, BotError> {
    let cleaned = clean_plain(name);
    if cleaned.is_empty() {
        return Err(BotError::Invalid("group name must not be empty".into()));
    }
    check_len("name", &cleaned, MAX_GROUP_NAME).map_err(BotError::Invalid)?;
    Ok(cleaned)
}

fn clean_group_topic(topic: &str) -> Result<String, BotError> {
    let cleaned = clean_text(topic, true);
    check_len("topic", &cleaned, MAX_GROUP_TOPIC).map_err(BotError::Invalid)?;
    Ok(cleaned)
}

fn clean_thread_title_or_default(title: Option<&str>) -> Result<String, BotError> {
    match title {
        None => Ok(DEFAULT_THREAD_TITLE.to_string()),
        Some(raw) => {
            let cleaned = clean_plain(raw);
            if cleaned.is_empty() {
                Ok(DEFAULT_THREAD_TITLE.to_string())
            } else {
                check_len("title", &cleaned, MAX_THREAD_TITLE).map_err(BotError::Invalid)?;
                Ok(cleaned)
            }
        }
    }
}

fn clean_thread_title_non_empty(title: &str) -> Result<String, BotError> {
    let cleaned = clean_plain(title);
    if cleaned.is_empty() {
        return Err(BotError::Invalid("thread title must not be empty".into()));
    }
    check_len("title", &cleaned, MAX_THREAD_TITLE).map_err(BotError::Invalid)?;
    Ok(cleaned)
}

pub fn validate_reply_mode(
    raw: &str,
    member_bot_ids: &HashSet<String>,
) -> Result<String, BotError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "all" {
        return Ok("all".to_string());
    }
    if trimmed == "mentions" {
        return Ok("mentions".to_string());
    }
    if let Some(target_id) = trimmed.strip_prefix("bot:") {
        let target_id = target_id.trim();
        if target_id.is_empty() {
            return Err(BotError::Invalid(
                "reply_mode 'bot:<bot_id>' must specify a Bot id".into(),
            ));
        }
        if !member_bot_ids.contains(target_id) {
            return Err(BotError::Invalid(format!(
                "reply_mode target bot '{target_id}' is not a member of this group"
            )));
        }
        return Ok(format!("bot:{target_id}"));
    }
    Err(BotError::Invalid(
        "reply_mode must be 'all', 'mentions', or 'bot:<bot_id>'".into(),
    ))
}

fn parse_mentioned_ids(raw: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(raw).unwrap_or_default()
}

const MESSAGE_SELECT: &str = "SELECT id, group_id, thread_id, seq, author_kind, author_bot_id,
    author_name, text, root_message_id, mentioned_bot_ids, hop_depth, status, created_at
    FROM bot_group_messages";

fn message_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BotGroupMessageRow> {
    let mentioned_raw: String = row.get(9)?;
    Ok(BotGroupMessageRow {
        id: row.get(0)?,
        group_id: row.get(1)?,
        thread_id: row.get(2)?,
        seq: row.get(3)?,
        author_kind: row.get(4)?,
        author_bot_id: row.get(5)?,
        author_name: row.get(6)?,
        text: row.get(7)?,
        root_message_id: row.get(8)?,
        mentioned_bot_ids: parse_mentioned_ids(&mentioned_raw),
        hop_depth: row.get(10)?,
        status: row.get(11)?,
        created_at: row.get(12)?,
    })
}

fn member_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BotGroupMemberView> {
    Ok(BotGroupMemberView {
        group_id: row.get(0)?,
        bot_id: row.get(1)?,
        bot_name: row.get(2)?,
        bot_handle: row.get(3)?,
        bot_role: row.get(4)?,
        sleep_state: row.get(5)?,
        last_seen_seq: row.get(6)?,
        added_at: row.get(7)?,
        session_terminal_id: row.get(8)?,
        stopped_through_seq: row.get(9)?,
    })
}

fn group_header_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<GroupHeader> {
    let isolate_int: i64 = row.get(6)?;
    Ok(GroupHeader {
        id: row.get(0)?,
        user_id: row.get(1)?,
        space_id: row.get(2)?,
        name: row.get(3)?,
        reply_mode: row.get(4)?,
        topic: row.get(5)?,
        isolate_sessions: isolate_int != 0,
        stopped_through_seq: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

fn thread_header_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ThreadHeader> {
    Ok(ThreadHeader {
        id: row.get(0)?,
        group_id: row.get(1)?,
        title: row.get(2)?,
        stopped_through_seq: row.get(3)?,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
    })
}

fn load_header(
    conn: &Connection,
    user_id: &str,
    group_id: &str,
) -> rusqlite::Result<Option<GroupHeader>> {
    conn.query_row(
        "SELECT id, user_id, space_id, name, reply_mode, topic, isolate_sessions,
                stopped_through_seq, created_at, updated_at
         FROM bot_groups
         WHERE id = ?1 AND user_id = ?2 AND archived_at IS NULL",
        params![group_id, user_id],
        group_header_row,
    )
    .optional()
}

fn load_thread_header(
    conn: &Connection,
    group_id: &str,
    thread_id: &str,
) -> rusqlite::Result<Option<ThreadHeader>> {
    conn.query_row(
        "SELECT id, group_id, title, stopped_through_seq, created_at, updated_at
         FROM bot_group_threads
         WHERE id = ?1 AND group_id = ?2 AND archived_at IS NULL",
        params![thread_id, group_id],
        thread_header_row,
    )
    .optional()
}

pub fn is_live_terminal(conn: &Connection, terminal_id: &str) -> rusqlite::Result<bool> {
    let tid = terminal_id.trim();
    if tid.is_empty() {
        return Ok(false);
    }
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM terminal_sessions WHERE id = ?1 AND destroyed_at IS NULL)",
        params![tid],
        |r| r.get(0),
    )
}

/// Active members of the group's main room (`thread_id = None`).
pub fn list_members(
    conn: &Connection,
    group_id: &str,
) -> rusqlite::Result<Vec<BotGroupMemberView>> {
    list_members_for_room(conn, group_id, None)
}

/// Active members of the group scoped to either the main room (`None`) or a specific topic
/// thread (`Some(tid)`). `session_terminal_id` is returned only when the bound terminal still
/// exists and is not destroyed.
pub fn list_members_for_room(
    conn: &Connection,
    group_id: &str,
    thread_id: Option<&str>,
) -> rusqlite::Result<Vec<BotGroupMemberView>> {
    let tid = thread_id.map(str::trim).filter(|s| !s.is_empty());
    match tid {
        None => {
            let mut stmt = conn.prepare(
                "SELECT m.group_id, m.bot_id, b.name, b.handle, b.role, b.sleep_state,
                        m.last_seen_seq, m.added_at,
                        (SELECT ts.id FROM terminal_sessions ts
                         WHERE ts.id = m.session_terminal_id AND ts.destroyed_at IS NULL),
                        m.stopped_through_seq
                 FROM bot_group_members m
                 JOIN terminal_bots b ON b.id = m.bot_id
                 WHERE m.group_id = ?1 AND b.archived_at IS NULL
                 ORDER BY m.added_at ASC, b.name ASC",
            )?;
            let rows = stmt.query_map(params![group_id], member_row)?;
            rows.collect()
        }
        Some(thread_id) => {
            let mut stmt = conn.prepare(
                "SELECT m.group_id, m.bot_id, b.name, b.handle, b.role, b.sleep_state,
                        COALESCE(tm.last_seen_seq, 0), m.added_at,
                        (SELECT ts.id FROM terminal_sessions ts
                         WHERE ts.id = tm.session_terminal_id AND ts.destroyed_at IS NULL),
                        COALESCE(tm.stopped_through_seq, 0)
                 FROM bot_group_members m
                 JOIN terminal_bots b ON b.id = m.bot_id
                 LEFT JOIN bot_group_thread_members tm
                   ON tm.thread_id = ?2 AND tm.bot_id = m.bot_id
                 WHERE m.group_id = ?1 AND b.archived_at IS NULL
                 ORDER BY m.added_at ASC, b.name ASC",
            )?;
            let rows = stmt.query_map(params![group_id, thread_id], member_row)?;
            rows.collect()
        }
    }
}

/// Return the live bound sub-session terminal id for `(group_id, thread_id, bot_id)`, if any.
pub fn member_session_terminal_id(
    conn: &Connection,
    group_id: &str,
    thread_id: Option<&str>,
    bot_id: &str,
) -> rusqlite::Result<Option<String>> {
    let tid = thread_id.map(str::trim).filter(|s| !s.is_empty());
    match tid {
        None => conn
            .query_row(
                "SELECT ts.id
                 FROM bot_group_members m
                 JOIN terminal_sessions ts ON ts.id = m.session_terminal_id
                 WHERE m.group_id = ?1 AND m.bot_id = ?2 AND ts.destroyed_at IS NULL",
                params![group_id, bot_id],
                |r| r.get(0),
            )
            .optional(),
        Some(thread_id) => conn
            .query_row(
                "SELECT ts.id
                 FROM bot_group_thread_members tm
                 JOIN terminal_sessions ts ON ts.id = tm.session_terminal_id
                 WHERE tm.thread_id = ?1 AND tm.bot_id = ?2 AND ts.destroyed_at IS NULL",
                params![thread_id, bot_id],
                |r| r.get(0),
            )
            .optional(),
    }
}

/// Bind a newly spawned isolated sub-session terminal to `(group_id, thread_id, bot_id)`.
pub fn bind_member_session(
    conn: &Connection,
    group_id: &str,
    thread_id: Option<&str>,
    bot_id: &str,
    terminal_id: &str,
) -> rusqlite::Result<()> {
    let tid = thread_id.map(str::trim).filter(|s| !s.is_empty());
    match tid {
        None => {
            conn.execute(
                "UPDATE bot_group_members
                 SET session_terminal_id = ?1
                 WHERE group_id = ?2 AND bot_id = ?3",
                params![terminal_id, group_id, bot_id],
            )?;
        }
        Some(thread_id) => {
            conn.execute(
                "INSERT INTO bot_group_thread_members (thread_id, bot_id, session_terminal_id, last_seen_seq, stopped_through_seq)
                 VALUES (?1, ?2, ?3, 0, 0)
                 ON CONFLICT(thread_id, bot_id) DO UPDATE SET session_terminal_id = excluded.session_terminal_id",
                params![thread_id, bot_id, terminal_id],
            )?;
        }
    }
    Ok(())
}

/// Clean human-readable label for a dedicated group/thread sub-session terminal:
/// `Group: <group_name>` or `Group: <group_name> · <thread_title>`.
pub fn group_session_label(
    conn: &Connection,
    group_id: &str,
    thread_id: Option<&str>,
) -> rusqlite::Result<Option<String>> {
    let group_name: Option<String> = conn
        .query_row(
            "SELECT name FROM bot_groups WHERE id = ?1",
            params![group_id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(group_name) = group_name else {
        return Ok(None);
    };
    let tid = thread_id.map(str::trim).filter(|s| !s.is_empty());
    if let Some(thread_id) = tid {
        let thread_title: Option<String> = conn
            .query_row(
                "SELECT title FROM bot_group_threads WHERE id = ?1 AND group_id = ?2",
                params![thread_id, group_id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(title) = thread_title.filter(|t| !t.trim().is_empty()) {
            return Ok(Some(format!("Group: {group_name} · {title}")));
        }
    }
    Ok(Some(format!("Group: {group_name}")))
}

pub fn latest_seq(conn: &Connection, group_id: &str) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT COALESCE(MAX(seq), 0) FROM bot_group_messages WHERE group_id = ?1",
        params![group_id],
        |r| r.get(0),
    )
}

pub fn latest_seq_in_room(
    conn: &Connection,
    group_id: &str,
    thread_id: Option<&str>,
) -> rusqlite::Result<i64> {
    let tid = thread_id.map(str::trim).filter(|s| !s.is_empty());
    conn.query_row(
        "SELECT COALESCE(MAX(seq), 0) FROM bot_group_messages
         WHERE group_id = ?1 AND ((?2 IS NULL AND thread_id IS NULL) OR thread_id = ?2)",
        params![group_id, tid],
        |r| r.get(0),
    )
}

pub fn message_count_in_room(
    conn: &Connection,
    group_id: &str,
    thread_id: Option<&str>,
) -> rusqlite::Result<i64> {
    let tid = thread_id.map(str::trim).filter(|s| !s.is_empty());
    conn.query_row(
        "SELECT COUNT(*) FROM bot_group_messages
         WHERE group_id = ?1 AND ((?2 IS NULL AND thread_id IS NULL) OR thread_id = ?2)",
        params![group_id, tid],
        |r| r.get(0),
    )
}

pub fn latest_message(
    conn: &Connection,
    group_id: &str,
) -> rusqlite::Result<Option<BotGroupMessageRow>> {
    conn.query_row(
        &format!("{MESSAGE_SELECT} WHERE group_id = ?1 ORDER BY seq DESC LIMIT 1"),
        params![group_id],
        message_row,
    )
    .optional()
}

pub fn latest_message_in_room(
    conn: &Connection,
    group_id: &str,
    thread_id: Option<&str>,
) -> rusqlite::Result<Option<BotGroupMessageRow>> {
    let tid = thread_id.map(str::trim).filter(|s| !s.is_empty());
    conn.query_row(
        &format!(
            "{MESSAGE_SELECT}
             WHERE group_id = ?1 AND ((?2 IS NULL AND thread_id IS NULL) OR thread_id = ?2)
             ORDER BY seq DESC LIMIT 1"
        ),
        params![group_id, tid],
        message_row,
    )
    .optional()
}

pub fn find_message_by_id(
    conn: &Connection,
    group_id: &str,
    message_id: &str,
) -> rusqlite::Result<Option<BotGroupMessageRow>> {
    conn.query_row(
        &format!("{MESSAGE_SELECT} WHERE group_id = ?1 AND id = ?2"),
        params![group_id, message_id],
        message_row,
    )
    .optional()
}

/// Room/thread-scoped messages strictly after `after_seq`, ordered oldest first (`seq ASC`),
/// excluding `/compact` command messages (`status = 'command'`).
pub fn messages_after_seq(
    conn: &Connection,
    group_id: &str,
    thread_id: Option<&str>,
    after_seq: i64,
    exclude_message_id: Option<&str>,
) -> rusqlite::Result<Vec<BotGroupMessageRow>> {
    let tid = thread_id.map(str::trim).filter(|s| !s.is_empty());
    let mut stmt = conn.prepare(&format!(
        "{MESSAGE_SELECT}
         WHERE group_id = ?1
           AND ((?2 IS NULL AND thread_id IS NULL) OR thread_id = ?2)
           AND seq > ?3
           AND (?4 IS NULL OR id != ?4)
           AND status != 'command'
         ORDER BY seq ASC"
    ))?;
    let rows = stmt.query_map(
        params![group_id, tid, after_seq, exclude_message_id],
        message_row,
    )?;
    rows.collect()
}

/// All messages belonging to a root post chain (the root itself plus any replies referencing it).
pub fn messages_in_root_chain(
    conn: &Connection,
    group_id: &str,
    root_message_id: &str,
) -> rusqlite::Result<Vec<BotGroupMessageRow>> {
    let mut stmt = conn.prepare(&format!(
        "{MESSAGE_SELECT}
         WHERE group_id = ?1 AND (id = ?2 OR root_message_id = ?2)
         ORDER BY seq ASC"
    ))?;
    let rows = stmt.query_map(params![group_id, root_message_id], message_row)?;
    rows.collect()
}

pub fn room_stopped_through_seq(
    conn: &Connection,
    group_id: &str,
    thread_id: Option<&str>,
) -> rusqlite::Result<i64> {
    let tid = thread_id.map(str::trim).filter(|s| !s.is_empty());
    match tid {
        None => conn
            .query_row(
                "SELECT stopped_through_seq FROM bot_groups WHERE id = ?1",
                params![group_id],
                |r| r.get(0),
            )
            .optional()
            .map(|v| v.unwrap_or(0)),
        Some(thread_id) => conn
            .query_row(
                "SELECT stopped_through_seq FROM bot_group_threads
                 WHERE id = ?1 AND group_id = ?2 AND archived_at IS NULL",
                params![thread_id, group_id],
                |r| r.get(0),
            )
            .optional()
            .map(|v| v.unwrap_or(0)),
    }
}

fn build_thread_summary(
    conn: &Connection,
    header: ThreadHeader,
) -> rusqlite::Result<BotGroupThreadSummary> {
    let last_message = latest_message_in_room(conn, &header.group_id, Some(&header.id))?;
    let latest = last_message.as_ref().map(|m| m.seq).unwrap_or(0);
    let message_count = message_count_in_room(conn, &header.group_id, Some(&header.id))?;
    Ok(BotGroupThreadSummary {
        id: header.id,
        group_id: header.group_id,
        title: header.title,
        stopped_through_seq: header.stopped_through_seq,
        latest_seq: latest,
        message_count,
        last_message,
        created_at: header.created_at,
        updated_at: header.updated_at,
    })
}

pub fn list_threads(
    conn: &Connection,
    group_id: &str,
) -> rusqlite::Result<Vec<BotGroupThreadSummary>> {
    let headers: Vec<ThreadHeader> = {
        let mut stmt = conn.prepare(
            "SELECT id, group_id, title, stopped_through_seq, created_at, updated_at
             FROM bot_group_threads
             WHERE group_id = ?1 AND archived_at IS NULL
             ORDER BY updated_at DESC, created_at DESC",
        )?;
        let rows = stmt.query_map(params![group_id], thread_header_row)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let mut out = Vec::with_capacity(headers.len());
    for header in headers {
        out.push(build_thread_summary(conn, header)?);
    }
    Ok(out)
}

pub fn find_thread(
    conn: &Connection,
    group_id: &str,
    thread_id: &str,
) -> rusqlite::Result<Option<BotGroupThreadSummary>> {
    let Some(header) = load_thread_header(conn, group_id, thread_id)? else {
        return Ok(None);
    };
    Ok(Some(build_thread_summary(conn, header)?))
}

pub fn count_active_threads(conn: &Connection, group_id: &str) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM bot_group_threads WHERE group_id = ?1 AND archived_at IS NULL",
        params![group_id],
        |r| r.get(0),
    )
}

pub fn create_thread(
    conn: &Connection,
    user_id: &str,
    group_id: &str,
    title: Option<&str>,
) -> Result<BotGroupThreadSummary, BotError> {
    let header = load_header(conn, user_id, group_id)?
        .ok_or_else(|| BotError::NotFound("group not found".into()))?;
    let clean_title = clean_thread_title_or_default(title)?;
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO bot_group_threads (id, group_id, title, stopped_through_seq, created_at, updated_at)
         VALUES (?1, ?2, ?3, 0, ?4, ?4)",
        params![id, header.id, clean_title, now],
    )?;
    tx.execute(
        "UPDATE bot_groups SET updated_at = ?1 WHERE id = ?2",
        params![now, header.id],
    )?;
    tx.commit()?;

    find_thread(conn, &header.id, &id)?
        .ok_or_else(|| BotError::NotFound("thread not found".into()))
}

pub fn update_thread(
    conn: &Connection,
    user_id: &str,
    group_id: &str,
    thread_id: &str,
    title: Option<&str>,
) -> Result<BotGroupThreadSummary, BotError> {
    let header = load_header(conn, user_id, group_id)?
        .ok_or_else(|| BotError::NotFound("group not found".into()))?;
    let existing = load_thread_header(conn, &header.id, thread_id)?
        .ok_or_else(|| BotError::NotFound("thread not found".into()))?;
    if let Some(raw_title) = title {
        let next_title = clean_thread_title_non_empty(raw_title)?;
        let now = now_ms();
        conn.execute(
            "UPDATE bot_group_threads SET title = ?1, updated_at = ?2 WHERE id = ?3",
            params![next_title, now, existing.id],
        )?;
    }
    find_thread(conn, &header.id, &existing.id)?
        .ok_or_else(|| BotError::NotFound("thread not found".into()))
}

pub fn archive_thread(
    conn: &Connection,
    user_id: &str,
    group_id: &str,
    thread_id: &str,
) -> Result<bool, BotError> {
    let header = load_header(conn, user_id, group_id)?
        .ok_or_else(|| BotError::NotFound("group not found".into()))?;
    let now = now_ms();
    let updated = conn.execute(
        "UPDATE bot_group_threads SET archived_at = ?1, updated_at = ?1
         WHERE id = ?2 AND group_id = ?3 AND archived_at IS NULL",
        params![now, thread_id, header.id],
    )?;
    if updated > 0 {
        let _ = bot_messages::cancel_for_group(conn, &header.id, Some(thread_id), None)?;
    }
    Ok(updated > 0)
}

fn is_default_thread_title(title: &str) -> bool {
    let trimmed = title.trim();
    trimmed.is_empty()
        || trimmed == DEFAULT_THREAD_TITLE
        || trimmed.eq_ignore_ascii_case("new topic")
}

/// Strip leading `@mentions`, collapse newlines/whitespace, and clip to ~36 chars.
pub fn derive_auto_thread_title(text: &str) -> String {
    let mut rest = text.trim();
    loop {
        let Some(first) = rest.chars().next() else {
            break;
        };
        if first != '@' && first != '＠' {
            break;
        }
        let after_at = &rest[first.len_utf8()..];
        let token_bytes = after_at
            .find(|c: char| c.is_whitespace() || matches!(c, ',' | '，' | ':' | '：' | ';' | '；'))
            .unwrap_or(after_at.len());
        if token_bytes == 0 {
            break;
        }
        let after_tok = &after_at[token_bytes..];
        rest = after_tok
            .trim_start_matches(|c: char| {
                c.is_whitespace() || matches!(c, ',' | '，' | ':' | '：' | ';' | '；')
            });
    }
    let normalized = rest.split_whitespace().collect::<Vec<_>>().join(" ");
    let source = if normalized.is_empty() {
        text.split_whitespace().collect::<Vec<_>>().join(" ")
    } else {
        normalized
    };
    let clean = clean_plain(&source);
    let char_count = clean.chars().count();
    if char_count <= MAX_AUTO_THREAD_TITLE_CHARS {
        clean
    } else {
        let clipped: String = clean
            .chars()
            .take(MAX_AUTO_THREAD_TITLE_CHARS.saturating_sub(1))
            .collect();
        format!("{}…", clipped.trim_end())
    }
}

/// Auto-title a thread from the first owner message when its title is empty or default
/// (`"新话题"` / `"New topic"`).
pub fn maybe_auto_title_thread(
    conn: &Connection,
    group_id: &str,
    thread_id: &str,
    owner_text: &str,
) -> rusqlite::Result<Option<String>> {
    let Some(header) = load_thread_header(conn, group_id, thread_id)? else {
        return Ok(None);
    };
    if !is_default_thread_title(&header.title) {
        return Ok(None);
    }
    let derived = derive_auto_thread_title(owner_text);
    if derived.is_empty() {
        return Ok(None);
    }
    let now = now_ms();
    conn.execute(
        "UPDATE bot_group_threads SET title = ?1, updated_at = ?2 WHERE id = ?3",
        params![derived, now, header.id],
    )?;
    Ok(Some(derived))
}

/// Open/pending `bot_asks` belonging to active members of this group.
pub fn list_pending_asks(
    conn: &Connection,
    user_id: &str,
    group_id: &str,
) -> rusqlite::Result<Vec<BotGroupPendingAsk>> {
    let mut stmt = conn.prepare(
        "SELECT a.id, a.bot_id, b.name, b.handle, a.terminal_id, a.question, a.options_json, a.created_at
         FROM bot_asks a
         JOIN bot_group_members m ON m.bot_id = a.bot_id AND m.group_id = ?1
         JOIN terminal_bots b ON b.id = a.bot_id
         WHERE a.user_id = ?2 AND a.status = 'open' AND b.archived_at IS NULL
         ORDER BY a.created_at ASC, a.rowid ASC",
    )?;
    let rows = stmt.query_map(params![group_id, user_id], |row| {
        let options_raw: String = row.get(6)?;
        let parsed_options: Vec<String> =
            serde_json::from_str::<Vec<AgentQuestionOption>>(&options_raw)
                .map(|opts| opts.into_iter().map(|o| o.label).collect())
                .unwrap_or_default();
        Ok(BotGroupPendingAsk {
            id: row.get(0)?,
            bot_id: row.get(1)?,
            bot_name: row.get(2)?,
            bot_handle: row.get(3)?,
            terminal_id: row.get(4)?,
            kind: "bot_ask".to_string(),
            question: row.get(5)?,
            options: parsed_options,
            created_at: row.get(7)?,
        })
    })?;
    rows.collect()
}

fn build_summary(conn: &Connection, header: GroupHeader) -> rusqlite::Result<BotGroupSummary> {
    let members = list_members(conn, &header.id)?;
    let last_message = latest_message(conn, &header.id)?;
    let latest = last_message.as_ref().map(|m| m.seq).unwrap_or(0);
    let thread_count = count_active_threads(conn, &header.id)?;
    Ok(BotGroupSummary {
        id: header.id,
        user_id: header.user_id,
        space_id: header.space_id,
        name: header.name,
        reply_mode: header.reply_mode,
        topic: header.topic,
        isolate_sessions: header.isolate_sessions,
        thread_count,
        stopped_through_seq: header.stopped_through_seq,
        latest_seq: latest,
        created_at: header.created_at,
        updated_at: header.updated_at,
        members,
        last_message,
    })
}

fn validate_member_bots(
    conn: &Connection,
    user_id: &str,
    bot_ids: &[String],
) -> Result<Vec<String>, BotError> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for raw in bot_ids {
        let id = raw.trim();
        if id.is_empty() || !seen.insert(id.to_string()) {
            continue;
        }
        let bot = get_bot(conn, user_id, id)?
            .filter(|b| b.archived_at.is_none())
            .ok_or_else(|| BotError::NotFound(format!("bot '{id}' not found")))?;
        out.push(bot.id);
    }
    Ok(out)
}

/// Create a new Bot group room with at least 1 live Bot member.
pub fn create_group(
    conn: &Connection,
    user_id: &str,
    name: &str,
    space_id: Option<&str>,
    member_bot_ids: &[String],
    opts: &CreateGroupOptions<'_>,
) -> Result<BotGroupSummary, BotError> {
    let name = clean_group_name(name)?;
    let space_id = space_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(ref sid) = space_id {
        require_space(conn, user_id, sid)?;
    }
    let validated_bots = validate_member_bots(conn, user_id, member_bot_ids)?;
    if validated_bots.is_empty() {
        return Err(BotError::Invalid(
            "member_bot_ids must include at least one active Bot".into(),
        ));
    }
    let member_set: HashSet<String> = validated_bots.iter().cloned().collect();
    let reply_mode = match opts.reply_mode {
        Some(rm) => validate_reply_mode(rm, &member_set)?,
        None => "all".to_string(),
    };
    let topic = match opts.topic {
        Some(t) => clean_group_topic(t)?,
        None => String::new(),
    };
    let isolate_sessions = opts.isolate_sessions.unwrap_or(true);

    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO bot_groups
            (id, user_id, space_id, name, reply_mode, topic, isolate_sessions, stopped_through_seq, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?8)",
        params![
            id,
            user_id,
            space_id,
            name,
            reply_mode,
            topic,
            if isolate_sessions { 1i64 } else { 0i64 },
            now
        ],
    )?;
    for bot_id in &validated_bots {
        tx.execute(
            "INSERT INTO bot_group_members (group_id, bot_id, last_seen_seq, stopped_through_seq, added_at)
             VALUES (?1, ?2, 0, 0, ?3)",
            params![id, bot_id, now],
        )?;
    }
    tx.commit()?;

    find_group(conn, user_id, &id)?
        .ok_or_else(|| BotError::NotFound("group not found".into()))
}

/// List active groups for `user_id`, optionally filtered by `space_id`.
pub fn list_groups(
    conn: &Connection,
    user_id: &str,
    space_id: Option<&str>,
) -> Result<Vec<BotGroupSummary>, BotError> {
    let space_filter = space_id.map(str::trim).filter(|s| !s.is_empty());
    if let Some(sid) = space_filter {
        require_space(conn, user_id, sid)?;
    }
    let headers: Vec<GroupHeader> = {
        let mut stmt = conn.prepare(
            "SELECT id, user_id, space_id, name, reply_mode, topic, isolate_sessions,
                    stopped_through_seq, created_at, updated_at
             FROM bot_groups
             WHERE user_id = ?1 AND archived_at IS NULL
               AND (?2 IS NULL OR space_id = ?2)
             ORDER BY updated_at DESC, created_at DESC",
        )?;
        let rows = stmt.query_map(params![user_id, space_filter], group_header_row)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let mut out = Vec::with_capacity(headers.len());
    for header in headers {
        out.push(build_summary(conn, header)?);
    }
    Ok(out)
}

/// Resolve a full group id or unique prefix among active groups belonging to `user_id`.
pub fn resolve_group_id(
    conn: &Connection,
    user_id: &str,
    id_or_prefix: &str,
) -> Result<String, BotError> {
    let key = id_or_prefix.trim();
    if key.is_empty() {
        return Err(BotError::Invalid("group id is required".into()));
    }
    if let Some(exact) = load_header(conn, user_id, key)? {
        return Ok(exact.id);
    }
    let mut stmt = conn.prepare(
        "SELECT id FROM bot_groups
         WHERE user_id = ?1 AND archived_at IS NULL AND id LIKE ?2 || '%'
         LIMIT 2",
    )?;
    let mut matches = stmt
        .query_map(params![user_id, key], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    match matches.len() {
        0 => Err(BotError::NotFound(format!("bot group '{key}' not found"))),
        1 => Ok(matches.remove(0)),
        _ => Err(BotError::Invalid(format!(
            "group prefix '{key}' matches multiple groups; use more characters"
        ))),
    }
}

pub fn find_group(
    conn: &Connection,
    user_id: &str,
    group_id: &str,
) -> Result<Option<BotGroupSummary>, BotError> {
    let Some(header) = load_header(conn, user_id, group_id)? else {
        return Ok(None);
    };
    Ok(Some(build_summary(conn, header)?))
}

pub fn get_group_detail(
    conn: &Connection,
    user_id: &str,
    group_id: &str,
    limit: Option<i64>,
    thread_id: Option<&str>,
) -> Result<Option<BotGroupDetail>, BotError> {
    let Some(header) = load_header(conn, user_id, group_id)? else {
        return Ok(None);
    };
    let active_thread_id = thread_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let active_thread = match active_thread_id.as_deref() {
        Some(tid) => Some(
            load_thread_header(conn, &header.id, tid)?
                .ok_or_else(|| BotError::NotFound("thread not found".into()))?,
        ),
        None => None,
    };

    let members = list_members_for_room(conn, &header.id, active_thread_id.as_deref())?;
    let lim = limit
        .unwrap_or(DEFAULT_MESSAGE_LIMIT)
        .clamp(1, MAX_MESSAGE_LIMIT);
    let mut messages = {
        let mut stmt = conn.prepare(&format!(
            "{MESSAGE_SELECT}
             WHERE group_id = ?1
               AND ((?2 IS NULL AND thread_id IS NULL) OR thread_id = ?2)
             ORDER BY seq DESC
             LIMIT ?3"
        ))?;
        let rows = stmt.query_map(
            params![header.id, active_thread_id.as_deref(), lim],
            message_row,
        )?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    messages.reverse();

    let latest = latest_seq_in_room(conn, &header.id, active_thread_id.as_deref())?;
    let stopped_through_seq = active_thread
        .as_ref()
        .map(|t| t.stopped_through_seq)
        .unwrap_or(header.stopped_through_seq);
    let threads = list_threads(conn, &header.id)?;
    let pending_asks = list_pending_asks(conn, user_id, &header.id)?;

    Ok(Some(BotGroupDetail {
        id: header.id,
        user_id: header.user_id,
        space_id: header.space_id,
        name: header.name,
        reply_mode: header.reply_mode,
        topic: header.topic,
        isolate_sessions: header.isolate_sessions,
        active_thread_id,
        stopped_through_seq,
        latest_seq: latest,
        created_at: header.created_at,
        updated_at: header.updated_at,
        members,
        messages,
        threads,
        pending_asks,
    }))
}

pub fn update_group(
    conn: &Connection,
    user_id: &str,
    group_id: &str,
    opts: &UpdateGroupOptions<'_>,
) -> Result<BotGroupSummary, BotError> {
    let header = load_header(conn, user_id, group_id)?
        .ok_or_else(|| BotError::NotFound("group not found".into()))?;
    let next_name = match opts.name {
        Some(n) => Some(clean_group_name(n)?),
        None => None,
    };
    let next_topic = match opts.topic {
        Some(t) => Some(clean_group_topic(t)?),
        None => None,
    };
    let to_add = validate_member_bots(conn, user_id, opts.add_bot_ids)?;
    let to_remove: HashSet<String> = opts
        .remove_bot_ids
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    let current_members = list_members(conn, &header.id)?;
    let mut final_ids: HashSet<String> = current_members.into_iter().map(|m| m.bot_id).collect();
    for id in &to_add {
        final_ids.insert(id.clone());
    }
    for id in &to_remove {
        final_ids.remove(id);
    }
    if final_ids.is_empty() {
        return Err(BotError::Invalid(
            "a group must keep at least one active Bot member".into(),
        ));
    }

    // Validate explicit reply_mode against final members, or auto-reset to "all" if the
    // current reply_mode targeted a member that is being removed.
    let next_reply_mode = match opts.reply_mode {
        Some(rm) => Some(validate_reply_mode(rm, &final_ids)?),
        None => match header.reply_mode.strip_prefix("bot:") {
            Some(target_id) if !final_ids.contains(target_id.trim()) => Some("all".to_string()),
            _ => None,
        },
    };

    let now = now_ms();
    let changed_header = next_name.is_some()
        || next_reply_mode.is_some()
        || next_topic.is_some()
        || opts.isolate_sessions.is_some()
        || !to_add.is_empty()
        || !to_remove.is_empty();

    let tx = conn.unchecked_transaction()?;
    if changed_header {
        let final_name = next_name.as_deref().unwrap_or(&header.name);
        let final_reply_mode = next_reply_mode.as_deref().unwrap_or(&header.reply_mode);
        let final_topic = next_topic.as_deref().unwrap_or(&header.topic);
        let final_isolate = opts.isolate_sessions.unwrap_or(header.isolate_sessions);
        tx.execute(
            "UPDATE bot_groups
             SET name = ?1, reply_mode = ?2, topic = ?3, isolate_sessions = ?4, updated_at = ?5
             WHERE id = ?6",
            params![
                final_name,
                final_reply_mode,
                final_topic,
                if final_isolate { 1i64 } else { 0i64 },
                now,
                header.id
            ],
        )?;
    }
    for bot_id in &to_add {
        tx.execute(
            "INSERT OR IGNORE INTO bot_group_members (group_id, bot_id, last_seen_seq, stopped_through_seq, added_at)
             VALUES (?1, ?2, 0, 0, ?3)",
            params![header.id, bot_id, now],
        )?;
    }
    for bot_id in &to_remove {
        tx.execute(
            "DELETE FROM bot_group_members WHERE group_id = ?1 AND bot_id = ?2",
            params![header.id, bot_id],
        )?;
        tx.execute(
            "DELETE FROM bot_group_thread_members
             WHERE bot_id = ?1
               AND thread_id IN (SELECT id FROM bot_group_threads WHERE group_id = ?2)",
            params![bot_id, header.id],
        )?;
    }
    tx.commit()?;

    find_group(conn, user_id, &header.id)?
        .ok_or_else(|| BotError::NotFound("group not found".into()))
}

pub fn archive_group(
    conn: &Connection,
    user_id: &str,
    group_id: &str,
) -> Result<bool, BotError> {
    let now = now_ms();
    let updated = conn.execute(
        "UPDATE bot_groups SET archived_at = ?1, updated_at = ?1
         WHERE id = ?2 AND user_id = ?3 AND archived_at IS NULL",
        params![now, group_id, user_id],
    )?;
    if updated > 0 {
        let _ = bot_messages::cancel_all_for_group(conn, group_id)?;
    }
    Ok(updated > 0)
}

pub fn insert_message(
    conn: &Connection,
    input: NewGroupMessage<'_>,
) -> Result<BotGroupMessageRow, BotError> {
    let text = clean_text(input.text, true);
    if text.is_empty() {
        return Err(BotError::Invalid("message text must not be empty".into()));
    }
    check_len("text", &text, MAX_GROUP_MESSAGE_TEXT).map_err(BotError::Invalid)?;

    let tid = input.thread_id.map(str::trim).filter(|s| !s.is_empty());
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    let mentioned_json =
        serde_json::to_string(input.mentioned_bot_ids).unwrap_or_else(|_| "[]".to_string());

    let tx = conn.unchecked_transaction()?;
    let next_seq: i64 = tx.query_row(
        "SELECT COALESCE(MAX(seq), 0) + 1 FROM bot_group_messages WHERE group_id = ?1",
        params![input.group_id],
        |r| r.get(0),
    )?;
    tx.execute(
        "INSERT INTO bot_group_messages
            (id, group_id, thread_id, seq, author_kind, author_bot_id, author_name, text,
             root_message_id, mentioned_bot_ids, hop_depth, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            id,
            input.group_id,
            tid,
            next_seq,
            input.author_kind,
            input.author_bot_id,
            input.author_name,
            text,
            input.root_message_id,
            mentioned_json,
            input.hop_depth,
            input.status,
            now
        ],
    )?;
    tx.execute(
        "UPDATE bot_groups SET updated_at = ?1 WHERE id = ?2",
        params![now, input.group_id],
    )?;
    if let Some(thread_id) = tid {
        tx.execute(
            "UPDATE bot_group_threads SET updated_at = ?1 WHERE id = ?2",
            params![now, thread_id],
        )?;
    }
    tx.commit()?;

    Ok(BotGroupMessageRow {
        id,
        group_id: input.group_id.to_string(),
        thread_id: tid.map(str::to_string),
        seq: next_seq,
        author_kind: input.author_kind.to_string(),
        author_bot_id: input.author_bot_id.map(str::to_string),
        author_name: input.author_name.to_string(),
        text,
        root_message_id: input.root_message_id.map(str::to_string),
        mentioned_bot_ids: input.mentioned_bot_ids.to_vec(),
        hop_depth: input.hop_depth,
        status: input.status.to_string(),
        created_at: now,
    })
}

pub fn advance_member_last_seen_seq(
    conn: &Connection,
    group_id: &str,
    thread_id: Option<&str>,
    bot_id: &str,
    seq: i64,
) -> rusqlite::Result<()> {
    let tid = thread_id.map(str::trim).filter(|s| !s.is_empty());
    match tid {
        None => {
            conn.execute(
                "UPDATE bot_group_members
                 SET last_seen_seq = MAX(last_seen_seq, ?1)
                 WHERE group_id = ?2 AND bot_id = ?3",
                params![seq, group_id, bot_id],
            )?;
        }
        Some(thread_id) => {
            conn.execute(
                "INSERT INTO bot_group_thread_members (thread_id, bot_id, last_seen_seq, stopped_through_seq)
                 VALUES (?1, ?2, ?3, 0)
                 ON CONFLICT(thread_id, bot_id) DO UPDATE
                 SET last_seen_seq = MAX(bot_group_thread_members.last_seen_seq, excluded.last_seen_seq)",
                params![thread_id, bot_id, seq],
            )?;
        }
    }
    Ok(())
}

/// Human One-Click Stop Circuit-Breaker (room-level, thread-level, or per-Bot):
/// - If `bot_id` is `Some(bid)`: cancels pending `bot_messages` ONLY for `(group_id, thread_id, bid)`
///   and advances `stopped_through_seq` ONLY for that member in that room/thread.
/// - If `bot_id` is `None`: cancels pending `bot_messages` for `(group_id, thread_id)` and
///   advances `stopped_through_seq` on the room/thread and all active members in it.
pub fn stop_group(
    conn: &Connection,
    user_id: &str,
    group_id: &str,
    bot_id: Option<&str>,
    thread_id: Option<&str>,
) -> Result<StopGroupResult, BotError> {
    let header = load_header(conn, user_id, group_id)?
        .ok_or_else(|| BotError::NotFound("group not found".into()))?;
    let tid = thread_id.map(str::trim).filter(|s| !s.is_empty());
    let bid = bot_id.map(str::trim).filter(|s| !s.is_empty());

    let thread_header = match tid {
        Some(t) => Some(
            load_thread_header(conn, &header.id, t)?
                .ok_or_else(|| BotError::NotFound("thread not found".into()))?,
        ),
        None => None,
    };

    let members = list_members_for_room(conn, &header.id, tid)?;
    if let Some(target_bot_id) = bid {
        if !members.iter().any(|m| m.bot_id == target_bot_id) {
            return Err(BotError::NotFound(format!(
                "bot '{target_bot_id}' is not a member of this group"
            )));
        }
    }

    let latest = latest_seq_in_room(conn, &header.id, tid)?;
    let now = now_ms();
    let tx = conn.unchecked_transaction()?;

    let stopped = match (tid, bid) {
        (None, Some(target_bot_id)) => {
            let prev = members
                .iter()
                .find(|m| m.bot_id == target_bot_id)
                .map(|m| m.stopped_through_seq)
                .unwrap_or(0);
            let next = prev.max(latest);
            tx.execute(
                "UPDATE bot_group_members
                 SET stopped_through_seq = MAX(stopped_through_seq, ?1)
                 WHERE group_id = ?2 AND bot_id = ?3",
                params![next, header.id, target_bot_id],
            )?;
            next
        }
        (None, None) => {
            let next = header.stopped_through_seq.max(latest);
            tx.execute(
                "UPDATE bot_groups SET stopped_through_seq = ?1, updated_at = ?2 WHERE id = ?3",
                params![next, now, header.id],
            )?;
            tx.execute(
                "UPDATE bot_group_members
                 SET stopped_through_seq = MAX(stopped_through_seq, ?1)
                 WHERE group_id = ?2",
                params![next, header.id],
            )?;
            next
        }
        (Some(thread_id), Some(target_bot_id)) => {
            let prev = members
                .iter()
                .find(|m| m.bot_id == target_bot_id)
                .map(|m| m.stopped_through_seq)
                .unwrap_or(0);
            let next = prev.max(latest);
            tx.execute(
                "INSERT INTO bot_group_thread_members (thread_id, bot_id, last_seen_seq, stopped_through_seq)
                 VALUES (?1, ?2, 0, ?3)
                 ON CONFLICT(thread_id, bot_id) DO UPDATE
                 SET stopped_through_seq = MAX(bot_group_thread_members.stopped_through_seq, excluded.stopped_through_seq)",
                params![thread_id, target_bot_id, next],
            )?;
            next
        }
        (Some(thread_id), None) => {
            let prev = thread_header
                .as_ref()
                .map(|t| t.stopped_through_seq)
                .unwrap_or(0);
            let next = prev.max(latest);
            tx.execute(
                "UPDATE bot_group_threads SET stopped_through_seq = ?1, updated_at = ?2 WHERE id = ?3",
                params![next, now, thread_id],
            )?;
            for m in &members {
                tx.execute(
                    "INSERT INTO bot_group_thread_members (thread_id, bot_id, last_seen_seq, stopped_through_seq)
                     VALUES (?1, ?2, 0, ?3)
                     ON CONFLICT(thread_id, bot_id) DO UPDATE
                     SET stopped_through_seq = MAX(bot_group_thread_members.stopped_through_seq, excluded.stopped_through_seq)",
                    params![thread_id, m.bot_id, next],
                )?;
            }
            next
        }
    };

    let canceled = bot_messages::cancel_for_group(&tx, &header.id, tid, bid)?;
    tx.commit()?;

    Ok(StopGroupResult {
        stopped_through_seq: stopped,
        canceled_deliveries: canceled,
        stopped_bot_id: bid.map(str::to_string),
        thread_id: tid.map(str::to_string),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bot_asks::{create_ask, NewAsk};
    use crate::db::spaces;
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, Actor, AdoptRequest, TerminalBotRow};

    fn make_bot(conn: &Connection, term: &str, name: &str, space: Option<&str>) -> TerminalBotRow {
        add_terminal(conn, term, "m1");
        adopt_terminal(
            conn,
            "u1",
            &AdoptRequest {
                terminal_id: term,
                name,
                role: Some("Engineer"),
                handle: None,
                space_id: space,
                is_manager: false,
            },
        )
        .unwrap()
    }

    #[test]
    fn bot_groups_crud_and_space_filtering() {
        let conn = test_conn();
        spaces::create_space(&conn, "sp-1", "u1", "Alpha Space", None, None, None, 0).unwrap();
        let b1 = make_bot(&conn, "t1", "Alice", Some("sp-1"));
        let b2 = make_bot(&conn, "t2", "Bob", Some("sp-1"));
        let b3 = make_bot(&conn, "t3", "Charlie", None);

        // Creating with 0 members is rejected
        assert!(matches!(
            create_group(&conn, "u1", "Empty", None, &[], &CreateGroupOptions::default()),
            Err(BotError::Invalid(_))
        ));

        // Create two groups (one in sp-1, one unscoped)
        let g1 = create_group(
            &conn,
            "u1",
            "Release War Room",
            Some("sp-1"),
            &[b1.id.clone(), b2.id.clone()],
            &CreateGroupOptions {
                reply_mode: Some("mentions"),
                topic: Some("Coordinate v2 release"),
                isolate_sessions: Some(true),
            },
        )
        .unwrap();
        assert_eq!(g1.name, "Release War Room");
        assert_eq!(g1.space_id.as_deref(), Some("sp-1"));
        assert_eq!(g1.reply_mode, "mentions");
        assert_eq!(g1.topic, "Coordinate v2 release");
        assert!(g1.isolate_sessions);
        assert_eq!(g1.thread_count, 0);
        assert_eq!(g1.members.len(), 2);

        let g2 = create_group(
            &conn,
            "u1",
            "General",
            None,
            &[b3.id.clone()],
            &CreateGroupOptions::default(),
        )
        .unwrap();
        assert_eq!(g2.members.len(), 1);
        assert_eq!(g2.reply_mode, "all");
        assert!(g2.isolate_sessions);

        // List all vs filtered by space
        assert_eq!(list_groups(&conn, "u1", None).unwrap().len(), 2);
        let sp1 = list_groups(&conn, "u1", Some("sp-1")).unwrap();
        assert_eq!(sp1.len(), 1);
        assert_eq!(sp1[0].id, g1.id);

        // Patch rename + add + remove member + topic + isolate_sessions
        let updated = update_group(
            &conn,
            "u1",
            &g1.id,
            &UpdateGroupOptions {
                name: Some("Launch Room"),
                topic: Some("Ship cleanly"),
                isolate_sessions: Some(false),
                add_bot_ids: &[b3.id.clone()],
                remove_bot_ids: &[b2.id.clone()],
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(updated.name, "Launch Room");
        assert_eq!(updated.topic, "Ship cleanly");
        assert!(!updated.isolate_sessions);
        let member_ids: Vec<&str> = updated.members.iter().map(|m| m.bot_id.as_str()).collect();
        assert_eq!(member_ids.len(), 2);
        assert!(member_ids.contains(&b1.id.as_str()));
        assert!(member_ids.contains(&b3.id.as_str()));

        // Removing all members is refused
        assert!(matches!(
            update_group(
                &conn,
                "u1",
                &g1.id,
                &UpdateGroupOptions {
                    remove_bot_ids: &[b1.id.clone(), b3.id.clone()],
                    ..Default::default()
                }
            ),
            Err(BotError::Invalid(_))
        ));

        // Detail returns messages in seq ASC order
        insert_message(
            &conn,
            NewGroupMessage {
                group_id: &g1.id,
                thread_id: None,
                author_kind: "owner",
                author_bot_id: None,
                author_name: "Owner",
                text: "First",
                root_message_id: None,
                mentioned_bot_ids: &[],
                hop_depth: 0,
                status: "posted",
            },
        )
        .unwrap();
        insert_message(
            &conn,
            NewGroupMessage {
                group_id: &g1.id,
                thread_id: None,
                author_kind: "bot",
                author_bot_id: Some(&b1.id),
                author_name: "Alice",
                text: "Second",
                root_message_id: None,
                mentioned_bot_ids: &[],
                hop_depth: 1,
                status: "posted",
            },
        )
        .unwrap();
        let detail = get_group_detail(&conn, "u1", &g1.id, None, None)
            .unwrap()
            .unwrap();
        assert_eq!(detail.messages.len(), 2);
        assert_eq!(detail.messages[0].seq, 1);
        assert_eq!(detail.messages[1].seq, 2);
        assert_eq!(detail.latest_seq, 2);
        assert_eq!(detail.active_thread_id, None);

        // Archive hides group from list & detail
        assert!(archive_group(&conn, "u1", &g1.id).unwrap());
        assert!(get_group_detail(&conn, "u1", &g1.id, None, None)
            .unwrap()
            .is_none());
        assert_eq!(list_groups(&conn, "u1", None).unwrap().len(), 1);
    }

    #[test]
    fn bot_groups_reply_mode_validation_and_member_removal_reset() {
        let conn = test_conn();
        let b1 = make_bot(&conn, "t1", "Alice", None);
        let b2 = make_bot(&conn, "t2", "Bob", None);
        let outsider = make_bot(&conn, "t3", "Outsider", None);

        // Reject invalid reply_mode string
        assert!(matches!(
            create_group(
                &conn,
                "u1",
                "Bad Mode",
                None,
                &[b1.id.clone()],
                &CreateGroupOptions {
                    reply_mode: Some("random"),
                    ..Default::default()
                }
            ),
            Err(BotError::Invalid(_))
        ));

        // Reject bot:<outsider> who is not a group member
        let outsider_mode = format!("bot:{}", outsider.id);
        assert!(matches!(
            create_group(
                &conn,
                "u1",
                "Bad Target",
                None,
                &[b1.id.clone()],
                &CreateGroupOptions {
                    reply_mode: Some(&outsider_mode),
                    ..Default::default()
                }
            ),
            Err(BotError::Invalid(_))
        ));

        // Valid bot:<b2> reply_mode
        let b2_mode = format!("bot:{}", b2.id);
        let g = create_group(
            &conn,
            "u1",
            "Design Group",
            None,
            &[b1.id.clone(), b2.id.clone()],
            &CreateGroupOptions {
                reply_mode: Some(&b2_mode),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(g.reply_mode, b2_mode);

        // Removing b2 automatically resets reply_mode back to "all"!
        let after_remove = update_group(
            &conn,
            "u1",
            &g.id,
            &UpdateGroupOptions {
                remove_bot_ids: &[b2.id.clone()],
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(after_remove.reply_mode, "all");
    }

    #[test]
    fn bot_groups_threads_crud_and_scoping() {
        let conn = test_conn();
        let b1 = make_bot(&conn, "t1", "Alice", None);
        let g = create_group(
            &conn,
            "u1",
            "Eng Room",
            None,
            &[b1.id.clone()],
            &CreateGroupOptions::default(),
        )
        .unwrap();

        // Create default-titled thread and custom-titled thread
        let t1 = create_thread(&conn, "u1", &g.id, None).unwrap();
        assert_eq!(t1.title, DEFAULT_THREAD_TITLE);
        assert_eq!(t1.message_count, 0);

        let t2 = create_thread(&conn, "u1", &g.id, Some("Database Migration")).unwrap();
        assert_eq!(t2.title, "Database Migration");

        // Summary reflects thread_count = 2
        let summary = find_group(&conn, "u1", &g.id).unwrap().unwrap();
        assert_eq!(summary.thread_count, 2);

        // Post one message in main room and one in t1
        insert_message(
            &conn,
            NewGroupMessage {
                group_id: &g.id,
                thread_id: None,
                author_kind: "owner",
                author_bot_id: None,
                author_name: "Owner",
                text: "Main room msg",
                root_message_id: None,
                mentioned_bot_ids: &[],
                hop_depth: 0,
                status: "posted",
            },
        )
        .unwrap();
        insert_message(
            &conn,
            NewGroupMessage {
                group_id: &g.id,
                thread_id: Some(&t1.id),
                author_kind: "owner",
                author_bot_id: None,
                author_name: "Owner",
                text: "Thread 1 msg",
                root_message_id: None,
                mentioned_bot_ids: &[],
                hop_depth: 0,
                status: "posted",
            },
        )
        .unwrap();

        // Main room detail sees only main room message
        let main_detail = get_group_detail(&conn, "u1", &g.id, None, None)
            .unwrap()
            .unwrap();
        assert_eq!(main_detail.active_thread_id, None);
        assert_eq!(main_detail.messages.len(), 1);
        assert_eq!(main_detail.messages[0].text, "Main room msg");
        assert_eq!(main_detail.threads.len(), 2);

        // Thread 1 detail sees only thread 1 message
        let t1_detail = get_group_detail(&conn, "u1", &g.id, None, Some(&t1.id))
            .unwrap()
            .unwrap();
        assert_eq!(t1_detail.active_thread_id.as_deref(), Some(t1.id.as_str()));
        assert_eq!(t1_detail.messages.len(), 1);
        assert_eq!(t1_detail.messages[0].text, "Thread 1 msg");
        assert_eq!(t1_detail.messages[0].thread_id.as_deref(), Some(t1.id.as_str()));

        // Rename thread
        let renamed = update_thread(&conn, "u1", &g.id, &t1.id, Some("Latency Spike")).unwrap();
        assert_eq!(renamed.title, "Latency Spike");
        assert_eq!(renamed.message_count, 1);

        // Archive thread
        assert!(archive_thread(&conn, "u1", &g.id, &t1.id).unwrap());
        assert!(matches!(
            get_group_detail(&conn, "u1", &g.id, None, Some(&t1.id)),
            Err(BotError::NotFound(_))
        ));
        let summary_after = find_group(&conn, "u1", &g.id).unwrap().unwrap();
        assert_eq!(summary_after.thread_count, 1);
    }

    #[test]
    fn bot_groups_detail_aggregates_pending_asks_for_active_members() {
        let conn = test_conn();
        let b1 = make_bot(&conn, "t1", "Alice", None);
        let b2 = make_bot(&conn, "t2", "Bob", None);
        let outsider = make_bot(&conn, "t3", "Outsider", None);

        let g = create_group(
            &conn,
            "u1",
            "Approval Room",
            None,
            &[b1.id.clone(), b2.id.clone()],
            &CreateGroupOptions::default(),
        )
        .unwrap();

        let opts = vec!["Approve".to_string(), "Reject".to_string()];
        let ask1 = create_ask(
            &conn,
            "u1",
            &Actor::Bot(b1.id.clone()),
            &NewAsk {
                question: "Deploy migration to staging?",
                options: &opts,
                recommended: Some("Approve"),
                allow_free_text: true,
                item: None,
                terminal: Some("t1"),
                secret_spec: None,
            },
        )
        .unwrap();
        // Outsider's ask must NOT appear in this group's pending_asks
        let _outsider_ask = create_ask(
            &conn,
            "u1",
            &Actor::Bot(outsider.id.clone()),
            &NewAsk {
                question: "Unrelated question",
                options: &opts,
                recommended: None,
                allow_free_text: true,
                item: None,
                terminal: Some("t3"),
                secret_spec: None,
            },
        )
        .unwrap();

        let detail = get_group_detail(&conn, "u1", &g.id, None, None)
            .unwrap()
            .unwrap();
        assert_eq!(detail.pending_asks.len(), 1);
        let pa = &detail.pending_asks[0];
        assert_eq!(pa.id, ask1.id);
        assert_eq!(pa.bot_id, b1.id);
        assert_eq!(pa.bot_name, "Alice");
        assert_eq!(pa.bot_handle, "alice");
        assert_eq!(pa.terminal_id, "t1");
        assert_eq!(pa.kind, "bot_ask");
        assert_eq!(pa.question, "Deploy migration to staging?");
        assert_eq!(pa.options, vec!["Approve".to_string(), "Reject".to_string()]);
    }
}
