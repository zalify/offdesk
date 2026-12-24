//! Shared Bot Group Chat Rooms (`bot_groups`, `bot_group_members`, `bot_group_messages`).
//!
//! A group room holds 1+ live Bots of the same user (optionally scoped to a Space).
//! Each member tracks `last_seen_seq` so turns carry only incremental `<quoted_room_history>`.
//! `stopped_through_seq` implements the Human One-Click Stop Circuit-Breaker: any Bot handoff
//! whose triggering `root_message_id` has `seq <= stopped_through_seq` is immediately halted.

use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use super::bot_messages;
use super::bot_text::{check_len, clean_plain, clean_text};
use super::now_ms;
use super::terminal_bots::{get_bot, require_space, BotError};

pub const MAX_GROUP_NAME: usize = 80;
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
            last_seen_seq INTEGER NOT NULL DEFAULT 0,
            added_at INTEGER NOT NULL,
            PRIMARY KEY (group_id, bot_id)
        );
        CREATE INDEX IF NOT EXISTS idx_bot_group_members_bot
            ON bot_group_members(bot_id);

        CREATE TABLE IF NOT EXISTS bot_group_messages (
            id TEXT PRIMARY KEY,
            group_id TEXT NOT NULL REFERENCES bot_groups(id) ON DELETE CASCADE,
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
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct BotGroupMessageRow {
    pub id: String,
    pub group_id: String,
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
pub struct BotGroupSummary {
    pub id: String,
    pub user_id: String,
    pub space_id: Option<String>,
    pub name: String,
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
    pub stopped_through_seq: i64,
    pub latest_seq: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub members: Vec<BotGroupMemberView>,
    pub messages: Vec<BotGroupMessageRow>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct StopGroupResult {
    pub stopped_through_seq: i64,
    pub canceled_deliveries: usize,
}

pub struct NewGroupMessage<'a> {
    pub group_id: &'a str,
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

fn parse_mentioned_ids(raw: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(raw).unwrap_or_default()
}

fn message_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BotGroupMessageRow> {
    let mentioned_raw: String = row.get(8)?;
    Ok(BotGroupMessageRow {
        id: row.get(0)?,
        group_id: row.get(1)?,
        seq: row.get(2)?,
        author_kind: row.get(3)?,
        author_bot_id: row.get(4)?,
        author_name: row.get(5)?,
        text: row.get(6)?,
        root_message_id: row.get(7)?,
        mentioned_bot_ids: parse_mentioned_ids(&mentioned_raw),
        hop_depth: row.get(9)?,
        status: row.get(10)?,
        created_at: row.get(11)?,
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
    })
}

fn group_header_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<GroupHeader> {
    Ok(GroupHeader {
        id: row.get(0)?,
        user_id: row.get(1)?,
        space_id: row.get(2)?,
        name: row.get(3)?,
        stopped_through_seq: row.get(4)?,
        created_at: row.get(5)?,
        updated_at: row.get(6)?,
    })
}

fn load_header(
    conn: &Connection,
    user_id: &str,
    group_id: &str,
) -> rusqlite::Result<Option<GroupHeader>> {
    conn.query_row(
        "SELECT id, user_id, space_id, name, stopped_through_seq, created_at, updated_at
         FROM bot_groups
         WHERE id = ?1 AND user_id = ?2 AND archived_at IS NULL",
        params![group_id, user_id],
        group_header_row,
    )
    .optional()
}

pub fn list_members(
    conn: &Connection,
    group_id: &str,
) -> rusqlite::Result<Vec<BotGroupMemberView>> {
    let mut stmt = conn.prepare(
        "SELECT m.group_id, m.bot_id, b.name, b.handle, b.role, b.sleep_state, m.last_seen_seq, m.added_at
         FROM bot_group_members m
         JOIN terminal_bots b ON b.id = m.bot_id
         WHERE m.group_id = ?1 AND b.archived_at IS NULL
         ORDER BY m.added_at ASC, b.name ASC",
    )?;
    let rows = stmt.query_map(params![group_id], member_row)?;
    rows.collect()
}

pub fn latest_seq(conn: &Connection, group_id: &str) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT COALESCE(MAX(seq), 0) FROM bot_group_messages WHERE group_id = ?1",
        params![group_id],
        |r| r.get(0),
    )
}

pub fn latest_message(
    conn: &Connection,
    group_id: &str,
) -> rusqlite::Result<Option<BotGroupMessageRow>> {
    conn.query_row(
        "SELECT id, group_id, seq, author_kind, author_bot_id, author_name, text,
                root_message_id, mentioned_bot_ids, hop_depth, status, created_at
         FROM bot_group_messages
         WHERE group_id = ?1
         ORDER BY seq DESC
         LIMIT 1",
        params![group_id],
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
        "SELECT id, group_id, seq, author_kind, author_bot_id, author_name, text,
                root_message_id, mentioned_bot_ids, hop_depth, status, created_at
         FROM bot_group_messages
         WHERE group_id = ?1 AND id = ?2",
        params![group_id, message_id],
        message_row,
    )
    .optional()
}

/// Messages strictly after `after_seq`, ordered oldest first (`seq ASC`).
pub fn messages_after_seq(
    conn: &Connection,
    group_id: &str,
    after_seq: i64,
    exclude_message_id: Option<&str>,
) -> rusqlite::Result<Vec<BotGroupMessageRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, group_id, seq, author_kind, author_bot_id, author_name, text,
                root_message_id, mentioned_bot_ids, hop_depth, status, created_at
         FROM bot_group_messages
         WHERE group_id = ?1 AND seq > ?2 AND (?3 IS NULL OR id != ?3)
         ORDER BY seq ASC",
    )?;
    let rows = stmt.query_map(params![group_id, after_seq, exclude_message_id], message_row)?;
    rows.collect()
}

/// All messages belonging to a root post thread (the root itself plus any replies referencing it).
pub fn messages_in_thread(
    conn: &Connection,
    group_id: &str,
    root_message_id: &str,
) -> rusqlite::Result<Vec<BotGroupMessageRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, group_id, seq, author_kind, author_bot_id, author_name, text,
                root_message_id, mentioned_bot_ids, hop_depth, status, created_at
         FROM bot_group_messages
         WHERE group_id = ?1 AND (id = ?2 OR root_message_id = ?2)
         ORDER BY seq ASC",
    )?;
    let rows = stmt.query_map(params![group_id, root_message_id], message_row)?;
    rows.collect()
}

fn build_summary(conn: &Connection, header: GroupHeader) -> rusqlite::Result<BotGroupSummary> {
    let members = list_members(conn, &header.id)?;
    let last_message = latest_message(conn, &header.id)?;
    let latest = last_message.as_ref().map(|m| m.seq).unwrap_or(0);
    Ok(BotGroupSummary {
        id: header.id,
        user_id: header.user_id,
        space_id: header.space_id,
        name: header.name,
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

    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO bot_groups (id, user_id, space_id, name, stopped_through_seq, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5)",
        params![id, user_id, space_id, name, now],
    )?;
    for bot_id in &validated_bots {
        tx.execute(
            "INSERT INTO bot_group_members (group_id, bot_id, last_seen_seq, added_at)
             VALUES (?1, ?2, 0, ?3)",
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
            "SELECT id, user_id, space_id, name, stopped_through_seq, created_at, updated_at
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
) -> Result<Option<BotGroupDetail>, BotError> {
    let Some(header) = load_header(conn, user_id, group_id)? else {
        return Ok(None);
    };
    let members = list_members(conn, &header.id)?;
    let lim = limit
        .unwrap_or(DEFAULT_MESSAGE_LIMIT)
        .clamp(1, MAX_MESSAGE_LIMIT);
    let mut messages = {
        let mut stmt = conn.prepare(
            "SELECT id, group_id, seq, author_kind, author_bot_id, author_name, text,
                    root_message_id, mentioned_bot_ids, hop_depth, status, created_at
             FROM bot_group_messages
             WHERE group_id = ?1
             ORDER BY seq DESC
             LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![header.id, lim], message_row)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    messages.reverse();
    let latest = latest_seq(conn, &header.id)?;
    Ok(Some(BotGroupDetail {
        id: header.id,
        user_id: header.user_id,
        space_id: header.space_id,
        name: header.name,
        stopped_through_seq: header.stopped_through_seq,
        latest_seq: latest,
        created_at: header.created_at,
        updated_at: header.updated_at,
        members,
        messages,
    }))
}

pub fn update_group(
    conn: &Connection,
    user_id: &str,
    group_id: &str,
    name: Option<&str>,
    add_bot_ids: &[String],
    remove_bot_ids: &[String],
) -> Result<BotGroupSummary, BotError> {
    let header = load_header(conn, user_id, group_id)?
        .ok_or_else(|| BotError::NotFound("group not found".into()))?;
    let next_name = match name {
        Some(n) => Some(clean_group_name(n)?),
        None => None,
    };
    let to_add = validate_member_bots(conn, user_id, add_bot_ids)?;
    let to_remove: HashSet<String> = remove_bot_ids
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

    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    if let Some(ref renamed) = next_name {
        tx.execute(
            "UPDATE bot_groups SET name = ?1, updated_at = ?2 WHERE id = ?3",
            params![renamed, now, header.id],
        )?;
    } else if !to_add.is_empty() || !to_remove.is_empty() {
        tx.execute(
            "UPDATE bot_groups SET updated_at = ?1 WHERE id = ?2",
            params![now, header.id],
        )?;
    }
    for bot_id in &to_add {
        tx.execute(
            "INSERT OR IGNORE INTO bot_group_members (group_id, bot_id, last_seen_seq, added_at)
             VALUES (?1, ?2, 0, ?3)",
            params![header.id, bot_id, now],
        )?;
    }
    for bot_id in &to_remove {
        tx.execute(
            "DELETE FROM bot_group_members WHERE group_id = ?1 AND bot_id = ?2",
            params![header.id, bot_id],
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
        let _ = bot_messages::cancel_for_group(conn, group_id)?;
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
            (id, group_id, seq, author_kind, author_bot_id, author_name, text,
             root_message_id, mentioned_bot_ids, hop_depth, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            id,
            input.group_id,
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
    tx.commit()?;

    Ok(BotGroupMessageRow {
        id,
        group_id: input.group_id.to_string(),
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
    bot_id: &str,
    seq: i64,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE bot_group_members
         SET last_seen_seq = MAX(last_seen_seq, ?1)
         WHERE group_id = ?2 AND bot_id = ?3",
        params![seq, group_id, bot_id],
    )?;
    Ok(())
}

/// Human One-Click Stop Circuit-Breaker:
/// - Sets `stopped_through_seq = MAX(stopped_through_seq, latest_seq)`
/// - Cancels any pending/held `bot_messages` queued for this group
pub fn stop_group(
    conn: &Connection,
    user_id: &str,
    group_id: &str,
) -> Result<StopGroupResult, BotError> {
    let header = load_header(conn, user_id, group_id)?
        .ok_or_else(|| BotError::NotFound("group not found".into()))?;
    let latest = latest_seq(conn, &header.id)?;
    let stopped = header.stopped_through_seq.max(latest);
    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE bot_groups SET stopped_through_seq = ?1, updated_at = ?2 WHERE id = ?3",
        params![stopped, now, header.id],
    )?;
    let canceled = bot_messages::cancel_for_group(&tx, &header.id)?;
    tx.commit()?;
    Ok(StopGroupResult {
        stopped_through_seq: stopped,
        canceled_deliveries: canceled,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::spaces;
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, AdoptRequest, TerminalBotRow};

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
            create_group(&conn, "u1", "Empty", None, &[]),
            Err(BotError::Invalid(_))
        ));

        // Create two groups (one in sp-1, one unscoped)
        let g1 = create_group(
            &conn,
            "u1",
            "Release War Room",
            Some("sp-1"),
            &[b1.id.clone(), b2.id.clone()],
        )
        .unwrap();
        assert_eq!(g1.name, "Release War Room");
        assert_eq!(g1.space_id.as_deref(), Some("sp-1"));
        assert_eq!(g1.members.len(), 2);

        let g2 = create_group(&conn, "u1", "General", None, &[b3.id.clone()]).unwrap();
        assert_eq!(g2.members.len(), 1);

        // List all vs filtered by space
        assert_eq!(list_groups(&conn, "u1", None).unwrap().len(), 2);
        let sp1 = list_groups(&conn, "u1", Some("sp-1")).unwrap();
        assert_eq!(sp1.len(), 1);
        assert_eq!(sp1[0].id, g1.id);

        // Patch rename + add + remove member
        let updated = update_group(
            &conn,
            "u1",
            &g1.id,
            Some("Launch Room"),
            &[b3.id.clone()],
            &[b2.id.clone()],
        )
        .unwrap();
        assert_eq!(updated.name, "Launch Room");
        let member_ids: Vec<&str> = updated.members.iter().map(|m| m.bot_id.as_str()).collect();
        assert_eq!(member_ids.len(), 2);
        assert!(member_ids.contains(&b1.id.as_str()));
        assert!(member_ids.contains(&b3.id.as_str()));

        // Removing all members is refused
        assert!(matches!(
            update_group(&conn, "u1", &g1.id, None, &[], &[b1.id.clone(), b3.id.clone()]),
            Err(BotError::Invalid(_))
        ));

        // Detail returns messages in seq ASC order
        insert_message(
            &conn,
            NewGroupMessage {
                group_id: &g1.id,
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
        let detail = get_group_detail(&conn, "u1", &g1.id, None).unwrap().unwrap();
        assert_eq!(detail.messages.len(), 2);
        assert_eq!(detail.messages[0].seq, 1);
        assert_eq!(detail.messages[1].seq, 2);
        assert_eq!(detail.latest_seq, 2);

        // Archive hides group from list & detail
        assert!(archive_group(&conn, "u1", &g1.id).unwrap());
        assert!(get_group_detail(&conn, "u1", &g1.id, None).unwrap().is_none());
        assert_eq!(list_groups(&conn, "u1", None).unwrap().len(), 1);
    }
}
