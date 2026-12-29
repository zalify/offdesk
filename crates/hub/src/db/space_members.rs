use std::collections::HashMap;

use base64::Engine as _;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use sha2::{Digest, Sha256};

use super::now_ms;
use super::types::SpaceRow;

pub const ROLE_OWNER: &str = "owner";
pub const ROLE_MEMBER: &str = "member";
pub const SENDER_PREFIX_START: &str = "[来自:";

/// Initialize the `space_members` and `space_invites` tables (idempotent).
pub fn init(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS space_members (
            space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            role TEXT NOT NULL DEFAULT 'member',
            joined_at INTEGER NOT NULL,
            PRIMARY KEY (space_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS idx_space_members_user
            ON space_members(user_id);

        CREATE TABLE IF NOT EXISTS space_invites (
            id TEXT PRIMARY KEY,
            space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
            token_hash TEXT NOT NULL UNIQUE,
            created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at INTEGER,
            revoked_at INTEGER,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_space_invites_space
            ON space_invites(space_id, created_at DESC);
        ",
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpaceAccess {
    pub space_id: String,
    pub owner_user_id: String,
    pub is_owner: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TerminalSpaceAccess {
    pub owner_user_id: String,
    pub machine_id: String,
    pub bot_id: Option<String>,
    pub space_id: Option<String>,
    pub is_owner: bool,
    pub is_shared_space: bool,
}

#[derive(Clone)]
pub struct AgentSessionAccess {
    pub session: super::types::AgentSessionRow,
    pub owner_user_id: String,
    pub space_id: Option<String>,
    pub is_owner: bool,
    pub is_shared_space: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct SpaceMemberInfo {
    pub user_id: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub role: String,
    pub joined_at: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct SpaceInviteSummary {
    pub id: String,
    pub space_id: String,
    pub created_at: i64,
    pub expires_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SpaceInvitePreview {
    pub valid: bool,
    pub expired: bool,
    pub revoked: bool,
    pub space_id: String,
    pub space_name: String,
    pub owner_user_id: String,
    pub owner_name: String,
}

pub struct JoinedSpaceRow {
    pub space: SpaceRow,
    pub owner_name: String,
    pub member_count: u32,
}

pub fn hash_invite_token(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    hex::encode(hasher.finalize())
}

pub fn generate_invite_token() -> String {
    let mut bytes = [0u8; 32];
    bytes[..16].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
    bytes[16..].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
    format!(
        "sp_{}",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
    )
}

/// Resolve whether `caller_user_id` can access `space_id` as either Owner or Member.
pub fn resolve_space_access(
    conn: &Connection,
    caller_user_id: &str,
    space_id: &str,
) -> rusqlite::Result<Option<SpaceAccess>> {
    let owner_user_id: Option<String> = conn
        .query_row(
            "SELECT user_id FROM spaces WHERE id = ?1",
            params![space_id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(owner_user_id) = owner_user_id else {
        return Ok(None);
    };
    if owner_user_id == caller_user_id {
        return Ok(Some(SpaceAccess {
            space_id: space_id.to_string(),
            owner_user_id,
            is_owner: true,
        }));
    }
    let is_member: bool = conn
        .query_row(
            "SELECT 1 FROM space_members WHERE space_id = ?1 AND user_id = ?2",
            params![space_id, caller_user_id],
            |_| Ok(true),
        )
        .optional()?
        .unwrap_or(false);
    if is_member {
        Ok(Some(SpaceAccess {
            space_id: space_id.to_string(),
            owner_user_id,
            is_owner: false,
        }))
    } else {
        Ok(None)
    }
}

/// Returns `true` when `space_id` has at least one invited member in `space_members`.
pub fn is_shared_space(conn: &Connection, space_id: &str) -> rusqlite::Result<bool> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM space_members WHERE space_id = ?1",
        params![space_id],
        |row| row.get(0),
    )?;
    Ok(count > 0)
}

/// List all invited member `user_id`s for a Space (excluding the Owner).
pub fn list_space_member_user_ids(
    conn: &Connection,
    space_id: &str,
) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT user_id FROM space_members WHERE space_id = ?1 ORDER BY joined_at ASC",
    )?;
    let rows = stmt.query_map(params![space_id], |row| row.get(0))?;
    rows.collect()
}

/// List all Space IDs joined by `user_id` as a member, paired with each Space's owner_user_id.
pub fn list_joined_space_owners(
    conn: &Connection,
    user_id: &str,
) -> rusqlite::Result<Vec<(String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT sm.space_id, s.user_id
         FROM space_members sm
         JOIN spaces s ON s.id = sm.space_id
         WHERE sm.user_id = ?1
         ORDER BY sm.joined_at ASC",
    )?;
    let rows = stmt.query_map(params![user_id], |row| Ok((row.get(0)?, row.get(1)?)))?;
    rows.collect()
}

/// Map `space_id -> member_count` for all Spaces owned by `owner_user_id`.
pub fn owned_space_member_counts(
    conn: &Connection,
    owner_user_id: &str,
) -> rusqlite::Result<HashMap<String, u32>> {
    let mut stmt = conn.prepare(
        "SELECT sm.space_id, COUNT(*)
         FROM space_members sm
         JOIN spaces s ON s.id = sm.space_id
         WHERE s.user_id = ?1
         GROUP BY sm.space_id",
    )?;
    let rows = stmt.query_map(params![owner_user_id], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? as u32))
    })?;
    let mut map = HashMap::new();
    for item in rows {
        let (sid, count) = item?;
        map.insert(sid, count);
    }
    Ok(map)
}

/// List all Spaces that `user_id` has joined as a member (excluding Spaces they own).
pub fn list_joined_spaces(conn: &Connection, user_id: &str) -> rusqlite::Result<Vec<JoinedSpaceRow>> {
    let mut stmt = conn.prepare(
        "SELECT s.id, s.user_id, s.name, s.icon, s.color, s.default_cwd, s.sort_order,
                s.created_at, s.updated_at, s.cloud_list_id, s.cloud_key, s.cloud_org_id,
                s.cloud_org_name, s.bot_group_order_json, u.display_name,
                (SELECT COUNT(*) FROM space_members sm2 WHERE sm2.space_id = s.id)
         FROM space_members sm
         JOIN spaces s ON s.id = sm.space_id
         JOIN users u ON u.id = s.user_id
         WHERE sm.user_id = ?1 AND s.user_id != ?1
         ORDER BY sm.joined_at ASC, s.name ASC",
    )?;
    let rows = stmt.query_map(params![user_id], |row| {
        Ok(JoinedSpaceRow {
            space: SpaceRow {
                id: row.get(0)?,
                user_id: row.get(1)?,
                name: row.get(2)?,
                icon: row.get(3)?,
                color: row.get(4)?,
                default_cwd: row.get(5)?,
                sort_order: row.get(6)?,
                created_at: row.get(7)?,
                updated_at: row.get(8)?,
                cloud_list_id: row.get(9)?,
                cloud_key: row.get(10)?,
                cloud_org_id: row.get(11)?,
                cloud_org_name: row.get(12)?,
                bot_group_order: super::spaces::parse_bot_group_order(row.get(13)?),
            },
            owner_name: row.get(14)?,
            member_count: row.get::<_, i64>(15)? as u32,
        })
    })?;
    rows.collect()
}

/// Resolve whether `caller_user_id` can access `terminal_id` via an active Bot in a Space.
/// - Returns `Some(TerminalSpaceAccess { is_owner: true, .. })` if the Bot belongs to `caller_user_id`.
/// - Returns `Some(TerminalSpaceAccess { is_owner: false, is_shared_space: true, .. })` if the Bot
///   lives in a Space where `caller_user_id` is in `space_members`.
/// - Returns `None` if no active Bot matches or the caller has no access.
pub fn resolve_terminal_access(
    conn: &Connection,
    caller_user_id: &str,
    terminal_id: &str,
) -> rusqlite::Result<Option<TerminalSpaceAccess>> {
    let bot = match super::terminal_bots::find_active_bot_by_terminal(conn, terminal_id)? {
        Some(bot) => Some(bot),
        None => super::terminal_bots::find_active_bot_by_structured_session(conn, terminal_id)?,
    };
    let Some(bot) = bot else {
        return Ok(None);
    };
    if bot.user_id == caller_user_id {
        let shared = match bot.space_id.as_deref() {
            Some(sid) => is_shared_space(conn, sid)?,
            None => false,
        };
        return Ok(Some(TerminalSpaceAccess {
            owner_user_id: bot.user_id,
            machine_id: bot.machine_id,
            bot_id: Some(bot.id),
            space_id: bot.space_id,
            is_owner: true,
            is_shared_space: shared,
        }));
    }
    let Some(ref space_id) = bot.space_id else {
        return Ok(None);
    };
    let is_member: bool = conn
        .query_row(
            "SELECT 1 FROM space_members WHERE space_id = ?1 AND user_id = ?2",
            params![space_id, caller_user_id],
            |_| Ok(true),
        )
        .optional()?
        .unwrap_or(false);
    if is_member {
        Ok(Some(TerminalSpaceAccess {
            owner_user_id: bot.user_id,
            machine_id: bot.machine_id,
            bot_id: Some(bot.id),
            space_id: Some(space_id.clone()),
            is_owner: false,
            is_shared_space: true,
        }))
    } else {
        Ok(None)
    }
}

/// List `(terminal_id, machine_id, owner_user_id)` for all active (non-archived) Bots
/// in Spaces where `user_id` is an invited member.
pub fn list_shared_bot_terminals_for_user(
    conn: &Connection,
    user_id: &str,
) -> rusqlite::Result<Vec<(String, String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT tb.terminal_id, tb.machine_id, tb.user_id
         FROM terminal_bots tb
         JOIN space_members sm ON sm.space_id = tb.space_id
         WHERE sm.user_id = ?1 AND tb.archived_at IS NULL AND tb.user_id != ?1",
    )?;
    let rows = stmt.query_map(params![user_id], |row| {
        Ok((row.get(0)?, row.get(1)?, row.get(2)?))
    })?;
    rows.collect()
}

/// Resolve member user_ids who should receive live events for `terminal_id`
/// (matches primary `terminal_id`, `structured_session_id`, or any attached `terminal_bot_sessions`).
pub fn list_member_user_ids_for_terminal(
    conn: &Connection,
    terminal_id: &str,
) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT DISTINCT sm.user_id
         FROM terminal_bots tb
         JOIN space_members sm ON sm.space_id = tb.space_id
         WHERE tb.archived_at IS NULL
           AND sm.user_id != tb.user_id
           AND (
               tb.terminal_id = ?1
               OR tb.structured_session_id = ?1
               OR EXISTS (
                   SELECT 1
                   FROM terminal_bot_sessions tbs
                   WHERE tbs.bot_id = tb.id AND tbs.terminal_id = ?1
               )
           )",
    )?;
    let rows = stmt.query_map(params![terminal_id], |row| row.get(0))?;
    rows.collect()
}

/// Resolve member user_ids who should receive live events for a structured `agent_sessions.id`.
/// Combines active Bots linked to `session_id` (primary or secondary clone) and `space_id`
/// scoped on the session row (excluding sessions tied to an archived Bot).
pub fn list_member_user_ids_for_agent_session(
    conn: &Connection,
    session_id: &str,
    space_id_hint: Option<&str>,
) -> rusqlite::Result<Vec<String>> {
    let mut recipients = list_member_user_ids_for_terminal(conn, session_id)?;
    let resolved_space_id: Option<(String, String)> = match space_id_hint.map(str::trim).filter(|s| !s.is_empty()) {
        Some(sid) => conn
            .query_row(
                "SELECT s.id, s.user_id FROM spaces s WHERE s.id = ?1",
                params![sid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?,
        None => conn
            .query_row(
                "SELECT a.space_id, a.user_id
                 FROM agent_sessions a
                 WHERE a.id = ?1 AND a.space_id IS NOT NULL",
                params![session_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?,
    };
    if let Some((sid, owner_uid)) = resolved_space_id {
        let archived_bot_owns: bool = conn
            .query_row(
                "SELECT 1 FROM terminal_bots
                 WHERE archived_at IS NOT NULL
                   AND user_id = ?1
                   AND (structured_session_id = ?2 OR terminal_id = ?2)
                 LIMIT 1",
                params![owner_uid, session_id],
                |_| Ok(true),
            )
            .optional()?
            .unwrap_or(false);
        if !archived_bot_owns {
            for member_uid in list_space_member_user_ids(conn, &sid)? {
                if member_uid != owner_uid && !recipients.contains(&member_uid) {
                    recipients.push(member_uid);
                }
            }
        }
    }
    Ok(recipients)
}

/// Resolve whether `caller_user_id` can access a structured `agent_sessions` row
/// as either its Owner or an invited Space Member of the session's / Bot's Space.
pub fn resolve_agent_session_access(
    conn: &Connection,
    caller_user_id: &str,
    session_id: &str,
) -> rusqlite::Result<Option<AgentSessionAccess>> {
    let Some(session) = super::agent_sessions::find_session(conn, session_id)? else {
        return Ok(None);
    };
    let active_bot = match super::terminal_bots::find_active_bot_by_structured_session(conn, session_id)? {
        Some(bot) => Some(bot),
        None => super::terminal_bots::find_active_bot_by_terminal(conn, session_id)?,
    };
    let effective_space_id = active_bot
        .as_ref()
        .and_then(|b| b.space_id.clone())
        .or_else(|| session.space_id.clone());

    if session.user_id == caller_user_id {
        let shared = match effective_space_id.as_deref() {
            Some(sid) => is_shared_space(conn, sid)?,
            None => false,
        };
        return Ok(Some(AgentSessionAccess {
            owner_user_id: session.user_id.clone(),
            space_id: effective_space_id,
            is_owner: true,
            is_shared_space: shared,
            session,
        }));
    }

    // Space Member access via active Bot in a joined Space.
    if let Some(ref bot) = active_bot {
        if bot.user_id == session.user_id {
            if let Some(ref sid) = bot.space_id {
                if resolve_space_access(conn, caller_user_id, sid)?.is_some() {
                    return Ok(Some(AgentSessionAccess {
                        owner_user_id: session.user_id.clone(),
                        space_id: Some(sid.clone()),
                        is_owner: false,
                        is_shared_space: true,
                        session,
                    }));
                }
            }
        }
    }

    // Space Member access via `agent_sessions.space_id` (e.g., newly created thread in a
    // shared Space before `attach_bot_session` runs), excluding archived Bots.
    if let Some(ref sid) = session.space_id {
        if let Some(space_access) = resolve_space_access(conn, caller_user_id, sid)? {
            if space_access.owner_user_id == session.user_id {
                let archived_bot_owns: bool = conn
                    .query_row(
                        "SELECT 1 FROM terminal_bots
                         WHERE archived_at IS NOT NULL
                           AND user_id = ?1
                           AND (structured_session_id = ?2 OR terminal_id = ?2)
                         LIMIT 1",
                        params![session.user_id, session_id],
                        |_| Ok(true),
                    )
                    .optional()?
                    .unwrap_or(false);
                if !archived_bot_owns {
                    return Ok(Some(AgentSessionAccess {
                        owner_user_id: session.user_id.clone(),
                        space_id: Some(sid.clone()),
                        is_owner: false,
                        is_shared_space: true,
                        session,
                    }));
                }
            }
        }
    }

    Ok(None)
}

/// Resolve `(owner_user_id, is_owner)` for an active (non-archived) Bot when `caller_user_id`
/// is either the Bot's owner or a Space Member of the Bot's Space.
pub fn resolve_bot_space_owner(
    conn: &Connection,
    caller_user_id: &str,
    bot_id: &str,
) -> rusqlite::Result<Option<(String, bool)>> {
    let Some(bot) = super::terminal_bots::find_bot_by_id(conn, bot_id)? else {
        return Ok(None);
    };
    if bot.archived_at.is_some() {
        return Ok(None);
    }
    if bot.user_id == caller_user_id {
        return Ok(Some((bot.user_id, true)));
    }
    if let Some(ref sid) = bot.space_id {
        if let Some(access) = resolve_space_access(conn, caller_user_id, sid)? {
            if access.owner_user_id == bot.user_id {
                return Ok(Some((bot.user_id, false)));
            }
        }
    }
    Ok(None)
}

/// Resolve the Space Owner `user_id` when `caller_user_id` is an invited member of `space_id`
/// AND that Space hosts at least one active Bot on `machine_id`.
/// Prevents a member of Space A from spawning sessions on machines outside Space A.
pub fn resolve_shared_machine_owner_for_space(
    conn: &Connection,
    caller_user_id: &str,
    machine_id: &str,
    space_id: &str,
) -> rusqlite::Result<Option<String>> {
    let sid = space_id.trim();
    if sid.is_empty() {
        return Ok(None);
    }
    conn.query_row(
        "SELECT s.user_id
         FROM space_members sm
         JOIN spaces s ON s.id = sm.space_id
         JOIN terminal_bots tb ON tb.space_id = sm.space_id
         WHERE sm.user_id = ?1
           AND sm.space_id = ?2
           AND tb.machine_id = ?3
           AND tb.user_id = s.user_id
           AND tb.archived_at IS NULL
         LIMIT 1",
        params![caller_user_id, sid, machine_id],
        |r| r.get(0),
    )
    .optional()
}

/// Prepend `[来自: <display_name>] ` to a message sent into a shared Space so both the
/// Agent and every participant in the transcript know who sent it.
/// - Solo Spaces (no members in `space_members`): returned verbatim.
/// - Slash commands typed by the Space Owner (e.g. `/compact`): returned verbatim.
/// - Already-prefixed messages: never double-prefixed.
pub fn format_shared_space_message(
    conn: &Connection,
    caller_user_id: &str,
    space_id: Option<&str>,
    is_owner: bool,
    text: &str,
) -> String {
    let Some(sid) = space_id else {
        return text.to_string();
    };
    let shared = is_shared_space(conn, sid).unwrap_or(false);
    if !shared {
        return text.to_string();
    }
    let trimmed = text.trim_start();
    if trimmed.starts_with(SENDER_PREFIX_START) {
        return text.to_string();
    }
    if is_owner && trimmed.starts_with('/') {
        return text.to_string();
    }
    let display_name = super::users::find_user_by_id(conn, caller_user_id)
        .ok()
        .flatten()
        .map(|u| u.display_name.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "成员".to_string());
    // Strip brackets/newlines from display name so the prefix parser is always unambiguous.
    let safe_name: String = display_name
        .chars()
        .filter(|c| !matches!(c, '[' | ']' | '\r' | '\n'))
        .take(40)
        .collect();
    let safe_name = safe_name.trim();
    let label = if safe_name.is_empty() {
        "成员"
    } else {
        safe_name
    };
    format!("[来自: {label}] {text}")
}

pub fn create_invite(
    conn: &Connection,
    space_id: &str,
    created_by: &str,
    expires_in_hours: Option<i64>,
) -> rusqlite::Result<(SpaceInviteSummary, String)> {
    let id = uuid::Uuid::new_v4().to_string();
    let token = generate_invite_token();
    let token_hash = hash_invite_token(&token);
    let now = now_ms();
    let expires_at = expires_in_hours
        .filter(|&h| h > 0)
        .map(|h| now + h.saturating_mul(3_600_000));
    conn.execute(
        "INSERT INTO space_invites (id, space_id, token_hash, created_by, expires_at, revoked_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6)",
        params![id, space_id, token_hash, created_by, expires_at, now],
    )?;
    Ok((
        SpaceInviteSummary {
            id,
            space_id: space_id.to_string(),
            created_at: now,
            expires_at,
        },
        token,
    ))
}

pub fn list_active_invites(
    conn: &Connection,
    space_id: &str,
) -> rusqlite::Result<Vec<SpaceInviteSummary>> {
    let now = now_ms();
    let mut stmt = conn.prepare(
        "SELECT id, space_id, created_at, expires_at
         FROM space_invites
         WHERE space_id = ?1
           AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?2)
         ORDER BY created_at DESC",
    )?;
    let rows = stmt.query_map(params![space_id, now], |row| {
        Ok(SpaceInviteSummary {
            id: row.get(0)?,
            space_id: row.get(1)?,
            created_at: row.get(2)?,
            expires_at: row.get(3)?,
        })
    })?;
    rows.collect()
}

pub fn revoke_invite(
    conn: &Connection,
    space_id: &str,
    invite_id: &str,
) -> rusqlite::Result<bool> {
    let now = now_ms();
    let affected = conn.execute(
        "UPDATE space_invites
         SET revoked_at = ?1
         WHERE id = ?2 AND space_id = ?3 AND revoked_at IS NULL",
        params![now, invite_id, space_id],
    )?;
    Ok(affected > 0)
}

pub fn get_invite_preview_by_token(
    conn: &Connection,
    token: &str,
) -> rusqlite::Result<Option<SpaceInvitePreview>> {
    let token_hash = hash_invite_token(token.trim());
    let now = now_ms();
    conn.query_row(
        "SELECT si.space_id, s.name, s.user_id, u.display_name, si.expires_at, si.revoked_at
         FROM space_invites si
         JOIN spaces s ON s.id = si.space_id
         JOIN users u ON u.id = s.user_id
         WHERE si.token_hash = ?1",
        params![token_hash],
        |row| {
            let expires_at: Option<i64> = row.get(4)?;
            let revoked_at: Option<i64> = row.get(5)?;
            let revoked = revoked_at.is_some();
            let expired = expires_at.is_some_and(|exp| exp <= now);
            Ok(SpaceInvitePreview {
                valid: !revoked && !expired,
                expired,
                revoked,
                space_id: row.get(0)?,
                space_name: row.get(1)?,
                owner_user_id: row.get(2)?,
                owner_name: row.get(3)?,
            })
        },
    )
    .optional()
}

pub fn add_member(
    conn: &Connection,
    space_id: &str,
    user_id: &str,
) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute(
        "INSERT OR IGNORE INTO space_members (space_id, user_id, role, joined_at)
         VALUES (?1, ?2, ?3, ?4)",
        params![space_id, user_id, ROLE_MEMBER, now],
    )?;
    Ok(())
}

pub fn list_members(
    conn: &Connection,
    space_id: &str,
) -> rusqlite::Result<Vec<SpaceMemberInfo>> {
    let mut stmt = conn.prepare(
        "SELECT sm.user_id, u.display_name, u.avatar_url, sm.role, sm.joined_at
         FROM space_members sm
         JOIN users u ON u.id = sm.user_id
         WHERE sm.space_id = ?1
         ORDER BY sm.joined_at ASC",
    )?;
    let rows = stmt.query_map(params![space_id], |row| {
        Ok(SpaceMemberInfo {
            user_id: row.get(0)?,
            display_name: row.get(1)?,
            avatar_url: row.get(2)?,
            role: row.get(3)?,
            joined_at: row.get(4)?,
        })
    })?;
    rows.collect()
}

pub fn remove_member(
    conn: &Connection,
    space_id: &str,
    user_id: &str,
) -> rusqlite::Result<bool> {
    let affected = conn.execute(
        "DELETE FROM space_members WHERE space_id = ?1 AND user_id = ?2",
        params![space_id, user_id],
    )?;
    Ok(affected > 0)
}

/// Resolve the effective `user_id` that owns data in `space_id`:
/// - If `space_id` is `Some(sid)` and `caller_user_id` has Owner or Member access to `sid`,
///   returns the Space's owner `user_id`.
/// - Otherwise returns `caller_user_id`.
pub fn effective_space_owner(
    conn: &Connection,
    caller_user_id: &str,
    space_id: Option<&str>,
) -> rusqlite::Result<String> {
    if let Some(sid) = space_id.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(access) = resolve_space_access(conn, caller_user_id, sid)? {
            return Ok(access.owner_user_id);
        }
    }
    Ok(caller_user_id.to_string())
}

/// Resolve the effective owner `user_id` of an existing Space-scoped record (`drafts`,
/// `draft_databases`, `open_artifacts`, `todos`) when `caller_user_id` is either its owner
/// or a member of the Space it belongs to.
pub fn resolve_space_scoped_item_owner(
    conn: &Connection,
    caller_user_id: &str,
    table: &str,
    item_id: &str,
) -> rusqlite::Result<Option<String>> {
    let sql = match table {
        "drafts" => "SELECT user_id, space_id FROM drafts WHERE id = ?1",
        "draft_databases" => "SELECT user_id, space_id FROM draft_databases WHERE id = ?1",
        "open_artifacts" => "SELECT user_id, space_id FROM open_artifacts WHERE id = ?1",
        "todos" => "SELECT user_id, space_id FROM todos WHERE id = ?1",
        _ => return Ok(None),
    };
    let row: Option<(String, Option<String>)> = conn
        .query_row(sql, params![item_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let Some((owner_id, space_id)) = row else {
        return Ok(None);
    };
    if owner_id == caller_user_id {
        return Ok(Some(owner_id));
    }
    if let Some(sid) = space_id.as_deref() {
        if resolve_space_access(conn, caller_user_id, sid)?.is_some() {
            return Ok(Some(owner_id));
        }
    }
    Ok(None)
}

/// Resolve the effective owner `user_id` of a `bot_asks` row when `caller_user_id` is either
/// its owner or a member of the Bot's Space.
pub fn resolve_bot_ask_owner(
    conn: &Connection,
    caller_user_id: &str,
    ask_id: &str,
) -> rusqlite::Result<Option<String>> {
    let row: Option<(String, Option<String>)> = conn
        .query_row(
            "SELECT ba.user_id, tb.space_id
             FROM bot_asks ba
             LEFT JOIN terminal_bots tb ON tb.id = ba.bot_id
             WHERE ba.id = ?1",
            params![ask_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((owner_id, space_id)) = row else {
        return Ok(None);
    };
    if owner_id == caller_user_id {
        return Ok(Some(owner_id));
    }
    if let Some(sid) = space_id.as_deref() {
        if resolve_space_access(conn, caller_user_id, sid)?.is_some() {
            return Ok(Some(owner_id));
        }
    }
    Ok(None)
}

/// What a Space Member may open on `machine_id`: the terminals and structured sessions of
/// the active Bots in the Spaces they joined (`terminal_ids`), and the folders recorded for
/// those Spaces and sessions (`dirs`). The caller adds the live folder of each terminal.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct MemberFileScope {
    pub terminal_ids: Vec<String>,
    pub dirs: Vec<String>,
}

pub fn member_file_scope(
    conn: &Connection,
    user_id: &str,
    machine_id: &str,
) -> rusqlite::Result<MemberFileScope> {
    let mut scope = MemberFileScope::default();
    let push = |list: &mut Vec<String>, value: Option<String>| {
        if let Some(v) = value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
            if !list.contains(&v) {
                list.push(v);
            }
        }
    };
    let mut stmt = conn.prepare(
        "SELECT tb.id, tb.terminal_id, tb.structured_session_id, s.default_cwd,
                (SELECT a.cwd FROM agent_sessions a
                  WHERE a.id = tb.structured_session_id AND a.machine_id = ?2)
         FROM space_members sm
         JOIN terminal_bots tb ON tb.space_id = sm.space_id
         JOIN spaces s ON s.id = sm.space_id
         WHERE sm.user_id = ?1
           AND tb.machine_id = ?2
           AND tb.user_id = s.user_id
           AND tb.archived_at IS NULL",
    )?;
    let rows = stmt.query_map(params![user_id, machine_id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<String>>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, Option<String>>(3)?,
            row.get::<_, Option<String>>(4)?,
        ))
    })?;
    let mut bot_ids = Vec::new();
    for row in rows {
        let (bot_id, terminal_id, session_id, space_dir, session_dir) = row?;
        bot_ids.push(bot_id);
        push(&mut scope.terminal_ids, terminal_id);
        push(&mut scope.terminal_ids, session_id);
        push(&mut scope.dirs, space_dir);
        push(&mut scope.dirs, session_dir);
    }
    let mut extra = conn.prepare(
        "SELECT tbs.terminal_id,
                (SELECT a.cwd FROM agent_sessions a
                  WHERE a.id = tbs.terminal_id AND a.machine_id = ?2)
         FROM terminal_bot_sessions tbs WHERE tbs.bot_id = ?1",
    )?;
    for bot_id in bot_ids {
        let rows = extra.query_map(params![bot_id, machine_id], |row| {
            Ok((row.get::<_, Option<String>>(0)?, row.get::<_, Option<String>>(1)?))
        })?;
        for row in rows {
            let (terminal_id, session_dir) = row?;
            push(&mut scope.terminal_ids, terminal_id);
            push(&mut scope.dirs, session_dir);
        }
    }
    Ok(scope)
}

fn shared_session_ids(
    conn: &Connection,
    user_id: &str,
    machine_id: &str,
) -> rusqlite::Result<Vec<String>> {
    // Collect every session/terminal ID on `machine_id` visible to `user_id` via joined Spaces:
    // both active Bots (and their secondary/clone sessions) and Space-scoped `agent_sessions`.
    let mut session_ids = member_file_scope(conn, user_id, machine_id)?.terminal_ids;
    let mut space_sess_stmt = conn.prepare(
        "SELECT a.id
         FROM agent_sessions a
         JOIN space_members sm ON sm.space_id = a.space_id
         JOIN spaces s ON s.id = a.space_id
         WHERE sm.user_id = ?1
           AND a.machine_id = ?2
           AND a.user_id = s.user_id
           AND NOT EXISTS (
               SELECT 1 FROM terminal_bots tb
               WHERE tb.archived_at IS NOT NULL
                 AND tb.user_id = a.user_id
                 AND (tb.structured_session_id = a.id OR tb.terminal_id = a.id)
           )",
    )?;
    for row in space_sess_stmt.query_map(params![user_id, machine_id], |r| r.get::<_, String>(0))? {
        let sid = row?;
        if !session_ids.contains(&sid) {
            session_ids.push(sid);
        }
    }
    Ok(session_ids)
}

fn percent_encode_path_for_search(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for byte in path.bytes() {
        let unreserved = byte.is_ascii_alphanumeric()
            || matches!(byte, b'-' | b'_' | b'.' | b'~' | b'/');
        if unreserved {
            out.push(byte as char);
        } else {
            use std::fmt::Write;
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

/// Returns true when `clean_path` is a direct child of `/tmp/` and appears as an
/// `[Attached image: ...]` or `[Attached file: ...]` reference in a chat/session,
/// bot group, or queued prompt belonging to a Space that `user_id` is a member of.
///
/// This allows Space Members (colleagues) to preview and download attachments posted
/// by the Space owner or other members in shared chats — persistently across Hub
/// restarts — while still denying unposted `/tmp` uploads and attachments belonging
/// to other Spaces.
pub fn member_shared_attachment_visible(
    conn: &Connection,
    user_id: &str,
    machine_id: &str,
    clean_path: &str,
) -> rusqlite::Result<bool> {
    let Some(name) = clean_path.strip_prefix("/tmp/") else {
        return Ok(false);
    };
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.contains(['/', '\\', '\0'])
    {
        return Ok(false);
    }

    let img_marker = format!("[Attached image: {clean_path}]");
    let file_marker = format!("[Attached file: {clean_path}]");
    let session_ids = shared_session_ids(conn, user_id, machine_id)?;

    // 1. Check durable `agent_session_events` for any of those shared sessions.
    let mut event_stmt = conn.prepare(
        "SELECT 1
         FROM agent_session_events
         WHERE session_id = ?1
           AND (INSTR(event_json, ?2) > 0 OR INSTR(event_json, ?3) > 0)
         LIMIT 1",
    )?;
    for sid in &session_ids {
        let found: Option<i64> = event_stmt
            .query_row(params![sid, &img_marker, &file_marker], |r| r.get(0))
            .optional()?;
        if found.is_some() {
            return Ok(true);
        }
    }

    // 2. Check queued prompts for those shared sessions.
    let mut queue_stmt = conn.prepare(
        "SELECT 1
         FROM terminal_prompt_queue
         WHERE terminal_id = ?1
           AND machine_id = ?2
           AND (INSTR(body, ?3) > 0 OR INSTR(body, ?4) > 0)
         LIMIT 1",
    )?;
    for sid in &session_ids {
        let found: Option<i64> = queue_stmt
            .query_row(params![sid, machine_id, &img_marker, &file_marker], |r| {
                r.get(0)
            })
            .optional()?;
        if found.is_some() {
            return Ok(true);
        }
    }

    // 3. Check `bot_group_messages` in any active Bot Group belonging to a Space `user_id` joined
    //    (whose Bots run on `machine_id`, already verified by `user_shares_machine`).
    let group_found: Option<i64> = conn
        .query_row(
            "SELECT 1
             FROM bot_group_messages bgm
             JOIN bot_groups bg ON bg.id = bgm.group_id
             JOIN space_members sm ON sm.space_id = bg.space_id
             WHERE sm.user_id = ?1
               AND bg.archived_at IS NULL
               AND (INSTR(bgm.text, ?2) > 0 OR INSTR(bgm.text, ?3) > 0)
             LIMIT 1",
            params![user_id, &img_marker, &file_marker],
            |r| r.get(0),
        )
        .optional()?;
    Ok(group_found.is_some())
}

/// Returns true when `clean_path` is strictly inside `<home>/Offdesk/outputs/` and either
/// that exact deliverable or an ancestor topic folder strictly inside `<home>/Offdesk/outputs/`
/// was explicitly referenced in a chat/session, bot group, queued prompt, or Space Note (`drafts`)
/// belonging to a Space that `user_id` is a member of.
///
/// Offdesk's built-in skill instructs Bots to save deliverables in `~/Offdesk/outputs/<topic>/`.
/// Requiring both the dedicated `Offdesk/outputs/` prefix AND a reference inside a Space the
/// member joined keeps private folders (`~/.ssh`, other Spaces' outputs, etc.) strictly isolated.
pub fn member_shared_output_visible(
    conn: &Connection,
    user_id: &str,
    machine_id: &str,
    home: &str,
    clean_path: &str,
) -> rusqlite::Result<bool> {
    let home = home.trim().trim_end_matches('/');
    if home.is_empty() || !home.starts_with('/') {
        return Ok(false);
    }
    let outputs_prefix = format!("{home}/Offdesk/outputs/");
    let Some(rel) = clean_path.strip_prefix(&outputs_prefix) else {
        return Ok(false);
    };
    if rel.is_empty()
        || rel.contains(['\\', '\0'])
        || rel.split('/').any(|seg| seg.is_empty() || seg == "." || seg == "..")
    {
        return Ok(false);
    }

    let mut needles: Vec<String> = Vec::new();
    let mut push_needle = |s: String| {
        if !s.is_empty() && !needles.contains(&s) {
            needles.push(s);
        }
    };
    // Exact path (absolute, tilde, and URL percent-encoded forms).
    push_needle(clean_path.to_string());
    push_needle(format!("~/Offdesk/outputs/{rel}"));
    let encoded_exact = percent_encode_path_for_search(clean_path);
    push_needle(encoded_exact);
    // Also match directory references with trailing slash for this path itself and every
    // ancestor folder strictly inside `Offdesk/outputs/` (never `Offdesk/outputs/` itself).
    let segments: Vec<&str> = rel.split('/').collect();
    for depth in 1..=segments.len() {
        let sub = segments[..depth].join("/");
        let abs_dir = format!("{outputs_prefix}{sub}/");
        let encoded_dir = percent_encode_path_for_search(&abs_dir);
        push_needle(abs_dir);
        push_needle(format!("~/Offdesk/outputs/{sub}/"));
        push_needle(encoded_dir);
    }

    let session_ids = shared_session_ids(conn, user_id, machine_id)?;

    // 1. Check durable `agent_session_events` for shared sessions on `machine_id`.
    let mut event_stmt = conn.prepare(
        "SELECT 1
         FROM agent_session_events
         WHERE session_id = ?1
           AND INSTR(event_json, ?2) > 0
         LIMIT 1",
    )?;
    for sid in &session_ids {
        for needle in &needles {
            let found: Option<i64> = event_stmt
                .query_row(params![sid, needle], |r| r.get(0))
                .optional()?;
            if found.is_some() {
                return Ok(true);
            }
        }
    }

    // 2. Check queued prompts for those shared sessions.
    let mut queue_stmt = conn.prepare(
        "SELECT 1
         FROM terminal_prompt_queue
         WHERE terminal_id = ?1
           AND machine_id = ?2
           AND INSTR(body, ?3) > 0
         LIMIT 1",
    )?;
    for sid in &session_ids {
        for needle in &needles {
            let found: Option<i64> = queue_stmt
                .query_row(params![sid, machine_id, needle], |r| r.get(0))
                .optional()?;
            if found.is_some() {
                return Ok(true);
            }
        }
    }

    // 3. Check `bot_group_messages` in active Bot Groups belonging to Spaces `user_id` joined.
    let mut group_stmt = conn.prepare(
        "SELECT 1
         FROM bot_group_messages bgm
         JOIN bot_groups bg ON bg.id = bgm.group_id
         JOIN space_members sm ON sm.space_id = bg.space_id
         WHERE sm.user_id = ?1
           AND bg.archived_at IS NULL
           AND INSTR(bgm.text, ?2) > 0
         LIMIT 1",
    )?;
    for needle in &needles {
        let found: Option<i64> = group_stmt
            .query_row(params![user_id, needle], |r| r.get(0))
            .optional()?;
        if found.is_some() {
            return Ok(true);
        }
    }

    // 4. Check shared Space Notes (`drafts`) belonging to Spaces `user_id` joined.
    let mut draft_stmt = conn.prepare(
        "SELECT 1
         FROM drafts d
         JOIN space_members sm ON sm.space_id = d.space_id
         WHERE sm.user_id = ?1
           AND d.archived = 0
           AND INSTR(d.content, ?2) > 0
         LIMIT 1",
    )?;
    for needle in &needles {
        let found: Option<i64> = draft_stmt
            .query_row(params![user_id, needle], |r| r.get(0))
            .optional()?;
        if found.is_some() {
            return Ok(true);
        }
    }

    Ok(false)
}

/// Returns true when `user_id` is a Space Member of at least one Space whose
/// active Bots run on `machine_id`, allowing the member to preview/download
/// deliverables and upload chat attachments on that shared Space's machine.
pub fn user_shares_machine(
    conn: &Connection,
    user_id: &str,
    machine_id: &str,
) -> rusqlite::Result<bool> {
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1
             FROM space_members sm
             JOIN terminal_bots tb ON tb.space_id = sm.space_id
             WHERE sm.user_id = ?1
               AND tb.machine_id = ?2
               AND tb.archived_at IS NULL
             LIMIT 1",
            params![user_id, machine_id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(exists.is_some())
}

