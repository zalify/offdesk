//! Durable High-Risk Action Approval Gate (`bot_action_approvals`).
//!
//! Security & durability invariants:
//! - Bots can create pending approvals ONLY for themselves (`Actor::Bot(self_id)`).
//! - Approval (`approve`) and rejection (`reject`) are strictly OWNER ONLY.
//! - Execution revalidation (`consume`) runs atomically inside a single SQLite transaction:
//!   checks `status == 'approved'`, `now < expires_at`, exact `payload_hash` match,
//!   and optional `expected_revision` match, then transitions `approved -> executed`
//!   (single-use: any second consume fails with `409 already_executed`).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::bot_text::{check_len, clean_text};
use super::terminal_bots::{get_bot, Actor, BotError};

pub const DEFAULT_TTL_SECONDS: i64 = 3_600;
pub const MAX_TTL_SECONDS: i64 = 86_400;
pub const MAX_ACTION_KIND_CHARS: usize = 120;
pub const MAX_TARGET_SUMMARY_CHARS: usize = 500;
pub const MAX_PAYLOAD_HASH_CHARS: usize = 256;
pub const MAX_REASON_CHARS: usize = 1_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ActionApprovalView {
    pub id: String,
    pub space_id: Option<String>,
    pub bot_id: String,
    pub bot_name: String,
    pub bot_handle: String,
    pub action_kind: String,
    pub target_summary: String,
    pub payload_hash: String,
    pub expected_revision: Option<i64>,
    pub status: String,
    pub reason: Option<String>,
    pub created_at: i64,
    pub expires_at: i64,
    pub decided_at: Option<i64>,
    pub decided_by: Option<String>,
    pub executed_at: Option<i64>,
}

pub struct CreateApprovalInput<'a> {
    pub bot_id: &'a str,
    pub action_kind: &'a str,
    pub target_summary: &'a str,
    pub payload_hash: &'a str,
    pub expected_revision: Option<i64>,
    pub ttl_seconds: Option<i64>,
    pub reason: Option<&'a str>,
}

pub struct ConsumeApprovalInput<'a> {
    pub payload_hash: &'a str,
    pub expected_revision: Option<i64>,
}

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bot_action_approvals (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            space_id TEXT,
            bot_id TEXT NOT NULL REFERENCES terminal_bots(id) ON DELETE CASCADE,
            action_kind TEXT NOT NULL,
            target_summary TEXT NOT NULL,
            payload_hash TEXT NOT NULL,
            expected_revision INTEGER,
            status TEXT NOT NULL DEFAULT 'pending',
            reason TEXT,
            created_at INTEGER NOT NULL,
            expires_at INTEGER NOT NULL,
            decided_at INTEGER,
            decided_by TEXT,
            executed_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_bot_action_approvals_user_status
            ON bot_action_approvals(user_id, status, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_bot_action_approvals_bot_status
            ON bot_action_approvals(bot_id, status, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_bot_action_approvals_space_status
            ON bot_action_approvals(user_id, space_id, status, created_at DESC);
        ",
    )
}

const APPROVAL_SELECT: &str = "SELECT a.id, COALESCE(a.space_id, b.space_id), a.bot_id,
            COALESCE(b.name, ''), COALESCE(b.handle, ''),
            a.action_kind, a.target_summary, a.payload_hash, a.expected_revision,
            a.status, a.reason, a.created_at, a.expires_at, a.decided_at, a.decided_by, a.executed_at
     FROM bot_action_approvals a
     JOIN terminal_bots b ON b.id = a.bot_id";

fn map_approval_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ActionApprovalView> {
    Ok(ActionApprovalView {
        id: row.get(0)?,
        space_id: row.get(1)?,
        bot_id: row.get(2)?,
        bot_name: row.get(3)?,
        bot_handle: row.get(4)?,
        action_kind: row.get(5)?,
        target_summary: row.get(6)?,
        payload_hash: row.get(7)?,
        expected_revision: row.get(8)?,
        status: row.get(9)?,
        reason: row.get(10)?,
        created_at: row.get(11)?,
        expires_at: row.get(12)?,
        decided_at: row.get(13)?,
        decided_by: row.get(14)?,
        executed_at: row.get(15)?,
    })
}

fn find_approval_view(
    conn: &Connection,
    user_id: &str,
    id: &str,
) -> rusqlite::Result<Option<ActionApprovalView>> {
    conn.query_row(
        &format!("{APPROVAL_SELECT} WHERE a.id = ?1 AND a.user_id = ?2"),
        params![id, user_id],
        map_approval_row,
    )
    .optional()
}

/// Deterministically expire any `pending` or `approved` approvals whose `expires_at <= now`.
pub fn expire_due_approvals(
    conn: &Connection,
    user_id: &str,
    now: i64,
) -> rusqlite::Result<usize> {
    conn.execute(
        "UPDATE bot_action_approvals
         SET status = 'expired'
         WHERE user_id = ?1
           AND status IN ('pending', 'approved')
           AND expires_at <= ?2",
        params![user_id, now],
    )
}

/// Create a pending high-risk action approval.
/// Bots may only create approvals for themselves (`Actor::Bot(self_id)`).
pub fn create_approval(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    input: CreateApprovalInput<'_>,
    now: i64,
) -> Result<ActionApprovalView, BotError> {
    let resolved_bot_id = match actor {
        Actor::Bot(own_id) => {
            let requested = input.bot_id.trim();
            if requested.is_empty() || requested == "me" || requested == own_id {
                own_id.as_str()
            } else {
                return Err(BotError::Forbidden(
                    "a Bot can only create action approvals for itself".into(),
                ));
            }
        }
        Actor::Owner => {
            let requested = input.bot_id.trim();
            if requested.is_empty() {
                return Err(BotError::Invalid("bot_id must not be empty".into()));
            }
            requested
        }
        Actor::System => {
            return Err(BotError::Forbidden(
                "system actor cannot create action approvals".into(),
            ));
        }
    };

    let bot = get_bot(conn, user_id, resolved_bot_id)?
        .filter(|b| b.archived_at.is_none())
        .ok_or_else(|| BotError::NotFound("bot not found".into()))?;

    let action_kind = clean_text(input.action_kind, false);
    if action_kind.is_empty() {
        return Err(BotError::Invalid("action_kind must not be empty".into()));
    }
    check_len("action_kind", &action_kind, MAX_ACTION_KIND_CHARS).map_err(BotError::Invalid)?;

    let target_summary = clean_text(input.target_summary, false);
    if target_summary.is_empty() {
        return Err(BotError::Invalid("target_summary must not be empty".into()));
    }
    check_len("target_summary", &target_summary, MAX_TARGET_SUMMARY_CHARS)
        .map_err(BotError::Invalid)?;

    let payload_hash = input.payload_hash.trim();
    if payload_hash.is_empty() {
        return Err(BotError::Invalid("payload_hash must not be empty".into()));
    }
    check_len("payload_hash", payload_hash, MAX_PAYLOAD_HASH_CHARS).map_err(BotError::Invalid)?;

    let reason = match input.reason {
        Some(raw) => {
            let cleaned = clean_text(raw, true);
            if cleaned.is_empty() {
                None
            } else {
                check_len("reason", &cleaned, MAX_REASON_CHARS).map_err(BotError::Invalid)?;
                Some(cleaned)
            }
        }
        None => None,
    };

    let ttl_seconds = match input.ttl_seconds {
        Some(v) if v <= 0 => {
            return Err(BotError::Invalid(
                "ttl_seconds must be a positive integer".into(),
            ));
        }
        Some(v) => v.min(MAX_TTL_SECONDS),
        None => DEFAULT_TTL_SECONDS,
    };

    let id = uuid::Uuid::new_v4().to_string();
    let expires_at = now.saturating_add(ttl_seconds.saturating_mul(1_000));

    conn.execute(
        "INSERT INTO bot_action_approvals (
            id, user_id, space_id, bot_id, action_kind, target_summary, payload_hash,
            expected_revision, status, reason, created_at, expires_at, decided_at, decided_by, executed_at
        ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7,
            ?8, 'pending', ?9, ?10, ?11, NULL, NULL, NULL
        )",
        params![
            id,
            user_id,
            bot.space_id,
            bot.id,
            action_kind,
            target_summary,
            payload_hash,
            input.expected_revision,
            reason,
            now,
            expires_at,
        ],
    )?;

    find_approval_view(conn, user_id, &id)?
        .ok_or_else(|| BotError::NotFound("approval not found".into()))
}

/// List approvals for `user_id` after deterministically expiring due rows.
/// If caller is a Bot, results are strictly restricted to that Bot's own approvals.
pub fn list_approvals(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    status: Option<&str>,
    bot_id: Option<&str>,
    space_id: Option<&str>,
    now: i64,
) -> Result<Vec<ActionApprovalView>, BotError> {
    expire_due_approvals(conn, user_id, now)?;

    let effective_bot_id: Option<&str> = match actor {
        Actor::Bot(own_id) => {
            if let Some(req_bot) = bot_id.map(str::trim).filter(|s| !s.is_empty()) {
                if req_bot != "me" && req_bot != own_id {
                    return Err(BotError::Forbidden(
                        "a Bot can only list its own action approvals".into(),
                    ));
                }
            }
            Some(own_id.as_str())
        }
        _ => bot_id.map(str::trim).filter(|s| !s.is_empty()),
    };

    let status_filter = status.map(str::trim).filter(|s| !s.is_empty());
    let space_filter_raw = space_id.map(str::trim).filter(|s| !s.is_empty());
    let filter_default_space = space_filter_raw == Some("default");
    let specific_space_id = if filter_default_space {
        None
    } else {
        space_filter_raw
    };

    let mut stmt = conn.prepare(&format!(
        "{APPROVAL_SELECT}
         WHERE a.user_id = ?1
           AND b.archived_at IS NULL
           AND (?2 IS NULL OR a.status = ?2)
           AND (?3 IS NULL OR a.bot_id = ?3)
           AND (
               (?4 = 0 AND ?5 IS NULL)
               OR (?4 = 1 AND COALESCE(a.space_id, b.space_id) IS NULL)
               OR (?4 = 0 AND ?5 IS NOT NULL AND COALESCE(a.space_id, b.space_id) = ?5)
           )
         ORDER BY a.created_at DESC, a.id ASC
         LIMIT 100"
    ))?;
    let rows = stmt.query_map(
        params![
            user_id,
            status_filter,
            effective_bot_id,
            filter_default_space as i64,
            specific_space_id,
        ],
        map_approval_row,
    )?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// List pending approvals strictly scoped to `(owner_user_id, space_id)` (`None` = Default Space).
pub fn list_pending_approvals_for_space(
    conn: &Connection,
    owner_user_id: &str,
    space_id: Option<&str>,
    now: i64,
    limit: usize,
) -> rusqlite::Result<Vec<ActionApprovalView>> {
    expire_due_approvals(conn, owner_user_id, now)?;
    let mut stmt = conn.prepare(&format!(
        "{APPROVAL_SELECT}
         WHERE a.user_id = ?1
           AND a.status = 'pending'
           AND b.archived_at IS NULL
           AND ((?2 IS NULL AND COALESCE(a.space_id, b.space_id) IS NULL)
                OR COALESCE(a.space_id, b.space_id) = ?2)
         ORDER BY a.created_at DESC, a.id ASC
         LIMIT ?3"
    ))?;
    let rows = stmt.query_map(
        params![owner_user_id, space_id, limit as i64],
        map_approval_row,
    )?;
    rows.collect()
}

/// Owner-only approve transition: `pending -> approved`.
pub fn approve_approval(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id: &str,
    now: i64,
) -> Result<ActionApprovalView, BotError> {
    if !matches!(actor, Actor::Owner) {
        return Err(BotError::Forbidden(
            "only the human Owner can approve high-risk actions".into(),
        ));
    }

    let tx = conn.unchecked_transaction()?;
    let row: Option<(String, i64)> = tx
        .query_row(
            "SELECT status, expires_at FROM bot_action_approvals WHERE id = ?1 AND user_id = ?2",
            params![id, user_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((status, expires_at)) = row else {
        return Err(BotError::NotFound("approval not found".into()));
    };

    if status == "expired" || (status == "pending" && now >= expires_at) {
        if status == "pending" {
            tx.execute(
                "UPDATE bot_action_approvals SET status = 'expired' WHERE id = ?1 AND status = 'pending'",
                params![id],
            )?;
            tx.commit()?;
        }
        return Err(BotError::Conflict("approval_expired".into()));
    }

    if status != "pending" {
        return Err(BotError::Conflict(format!(
            "approval_not_pending: current status is '{status}'"
        )));
    }

    let changed = tx.execute(
        "UPDATE bot_action_approvals
         SET status = 'approved', decided_at = ?1, decided_by = ?2
         WHERE id = ?3 AND user_id = ?4 AND status = 'pending'",
        params![now, user_id, id, user_id],
    )?;
    if changed == 0 {
        return Err(BotError::Conflict("approval_not_pending".into()));
    }
    tx.commit()?;

    find_approval_view(conn, user_id, id)?
        .ok_or_else(|| BotError::NotFound("approval not found".into()))
}

/// Owner-only reject transition: `pending -> rejected`.
pub fn reject_approval(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id: &str,
    reason: Option<&str>,
    now: i64,
) -> Result<ActionApprovalView, BotError> {
    if !matches!(actor, Actor::Owner) {
        return Err(BotError::Forbidden(
            "only the human Owner can reject high-risk actions".into(),
        ));
    }

    let cleaned_reason = match reason {
        Some(raw) => {
            let c = clean_text(raw, true);
            if c.is_empty() {
                None
            } else {
                check_len("reason", &c, MAX_REASON_CHARS).map_err(BotError::Invalid)?;
                Some(c)
            }
        }
        None => None,
    };

    let tx = conn.unchecked_transaction()?;
    let row: Option<(String, i64)> = tx
        .query_row(
            "SELECT status, expires_at FROM bot_action_approvals WHERE id = ?1 AND user_id = ?2",
            params![id, user_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((status, expires_at)) = row else {
        return Err(BotError::NotFound("approval not found".into()));
    };

    if status == "expired" || (status == "pending" && now >= expires_at) {
        if status == "pending" {
            tx.execute(
                "UPDATE bot_action_approvals SET status = 'expired' WHERE id = ?1 AND status = 'pending'",
                params![id],
            )?;
            tx.commit()?;
        }
        return Err(BotError::Conflict("approval_expired".into()));
    }

    if status != "pending" {
        return Err(BotError::Conflict(format!(
            "approval_not_pending: current status is '{status}'"
        )));
    }

    let changed = tx.execute(
        "UPDATE bot_action_approvals
         SET status = 'rejected',
             decided_at = ?1,
             decided_by = ?2,
             reason = COALESCE(?3, reason)
         WHERE id = ?4 AND user_id = ?5 AND status = 'pending'",
        params![now, user_id, cleaned_reason, id, user_id],
    )?;
    if changed == 0 {
        return Err(BotError::Conflict("approval_not_pending".into()));
    }
    tx.commit()?;

    find_approval_view(conn, user_id, id)?
        .ok_or_else(|| BotError::NotFound("approval not found".into()))
}

/// Execution-time revalidation and atomic single-use consumption (`approved -> executed`).
pub fn consume_approval(
    conn: &Connection,
    user_id: &str,
    actor: &Actor,
    id: &str,
    input: ConsumeApprovalInput<'_>,
    now: i64,
) -> Result<ActionApprovalView, BotError> {
    let payload_hash = input.payload_hash.trim();
    if payload_hash.is_empty() {
        return Err(BotError::Invalid("payload_hash must not be empty".into()));
    }

    let tx = conn.unchecked_transaction()?;
    let row: Option<(String, String, String, Option<i64>, i64)> = tx
        .query_row(
            "SELECT bot_id, status, payload_hash, expected_revision, expires_at
             FROM bot_action_approvals
             WHERE id = ?1 AND user_id = ?2",
            params![id, user_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let Some((bot_id, status, stored_hash, stored_rev, expires_at)) = row else {
        return Err(BotError::NotFound("approval not found".into()));
    };

    if let Actor::Bot(own_id) = actor {
        if own_id != &bot_id {
            return Err(BotError::Forbidden(
                "a Bot can only consume its own action approvals".into(),
            ));
        }
    }

    if status == "executed" {
        return Err(BotError::Conflict("already_executed".into()));
    }

    if status == "expired" || ((status == "approved" || status == "pending") && now >= expires_at) {
        if status == "approved" || status == "pending" {
            tx.execute(
                "UPDATE bot_action_approvals SET status = 'expired' WHERE id = ?1 AND status IN ('pending', 'approved')",
                params![id],
            )?;
            tx.commit()?;
        }
        return Err(BotError::Conflict("approval_expired".into()));
    }

    if status != "approved" {
        return Err(BotError::Conflict(format!(
            "approval_not_approved: current status is '{status}'"
        )));
    }

    if stored_hash != payload_hash {
        return Err(BotError::Conflict("payload_hash_mismatch".into()));
    }

    if let Some(expected) = stored_rev {
        if input.expected_revision != Some(expected) {
            return Err(BotError::Conflict(format!(
                "revision_mismatch: expected {expected}, got {:?}",
                input.expected_revision
            )));
        }
    }

    let changed = tx.execute(
        "UPDATE bot_action_approvals
         SET status = 'executed', executed_at = ?1
         WHERE id = ?2 AND user_id = ?3 AND status = 'approved'",
        params![now, id, user_id],
    )?;
    if changed == 0 {
        return Err(BotError::Conflict("already_executed".into()));
    }
    tx.commit()?;

    find_approval_view(conn, user_id, id)?
        .ok_or_else(|| BotError::NotFound("approval not found".into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, AdoptRequest};

    fn seed_bot(conn: &Connection, tid: &str, name: &str) -> String {
        add_terminal(conn, tid, "m1");
        adopt_terminal(
            conn,
            "u1",
            &AdoptRequest {
                terminal_id: tid,
                name,
                role: Some("ops"),
                handle: None,
                space_id: None,
                is_manager: false,
            },
        )
        .unwrap()
        .id
    }

    #[test]
    fn bot_cannot_self_approve_and_consume_is_single_use_with_hash_and_revision_checks() {
        let conn = test_conn();
        let bot_id = seed_bot(&conn, "t1", "DeployBot");
        let other_bot_id = seed_bot(&conn, "t2", "OtherBot");

        // Bot cannot create approval for another bot
        let err = create_approval(
            &conn,
            "u1",
            &Actor::Bot(bot_id.clone()),
            CreateApprovalInput {
                bot_id: &other_bot_id,
                action_kind: "deploy_prod",
                target_summary: "Deploy v2",
                payload_hash: "sha256:abc123",
                expected_revision: Some(5),
                ttl_seconds: Some(600),
                reason: Some("release"),
            },
            1_000,
        )
        .unwrap_err();
        assert!(matches!(err, BotError::Forbidden(_)));

        // Bot creates approval for itself (with secret redacted in target_summary)
        let created = create_approval(
            &conn,
            "u1",
            &Actor::Bot(bot_id.clone()),
            CreateApprovalInput {
                bot_id: &bot_id,
                action_kind: "deploy_prod",
                target_summary: "Deploy using key sk-abcdefghijklmnop1234",
                payload_hash: "sha256:abc123",
                expected_revision: Some(5),
                ttl_seconds: Some(200_000), // capped at 86400
                reason: Some("urgent fix"),
            },
            1_000,
        )
        .unwrap();
        assert_eq!(created.status, "pending");
        assert_eq!(created.expires_at, 1_000 + MAX_TTL_SECONDS * 1_000);
        assert!(!created.target_summary.contains("sk-abcdefghijklmnop1234"));
        assert!(created.target_summary.contains("[redacted]"));

        // Bot cannot self-approve or reject
        assert!(matches!(
            approve_approval(&conn, "u1", &Actor::Bot(bot_id.clone()), &created.id, 2_000),
            Err(BotError::Forbidden(_))
        ));
        assert!(matches!(
            reject_approval(&conn, "u1", &Actor::Bot(bot_id.clone()), &created.id, None, 2_000),
            Err(BotError::Forbidden(_))
        ));

        // Owner approves
        let approved = approve_approval(&conn, "u1", &Actor::Owner, &created.id, 2_000).unwrap();
        assert_eq!(approved.status, "approved");
        assert_eq!(approved.decided_by.as_deref(), Some("u1"));

        // Consume with mismatched payload_hash -> 409 Conflict
        let hash_err = consume_approval(
            &conn,
            "u1",
            &Actor::Bot(bot_id.clone()),
            &created.id,
            ConsumeApprovalInput {
                payload_hash: "sha256:wrong",
                expected_revision: Some(5),
            },
            3_000,
        )
        .unwrap_err();
        assert!(matches!(hash_err, BotError::Conflict(ref m) if m.contains("payload_hash_mismatch")));

        // Consume with mismatched expected_revision -> 409 Conflict
        let rev_err = consume_approval(
            &conn,
            "u1",
            &Actor::Bot(bot_id.clone()),
            &created.id,
            ConsumeApprovalInput {
                payload_hash: "sha256:abc123",
                expected_revision: Some(6),
            },
            3_000,
        )
        .unwrap_err();
        assert!(matches!(rev_err, BotError::Conflict(ref m) if m.contains("revision_mismatch")));

        // Consume with matching hash & revision -> executed
        let executed = consume_approval(
            &conn,
            "u1",
            &Actor::Bot(bot_id.clone()),
            &created.id,
            ConsumeApprovalInput {
                payload_hash: "sha256:abc123",
                expected_revision: Some(5),
            },
            3_000,
        )
        .unwrap();
        assert_eq!(executed.status, "executed");
        assert_eq!(executed.executed_at, Some(3_000));

        // Second consume -> 409 already_executed
        let replay_err = consume_approval(
            &conn,
            "u1",
            &Actor::Bot(bot_id.clone()),
            &created.id,
            ConsumeApprovalInput {
                payload_hash: "sha256:abc123",
                expected_revision: Some(5),
            },
            4_000,
        )
        .unwrap_err();
        assert!(matches!(replay_err, BotError::Conflict(ref m) if m.contains("already_executed")));
    }

    #[test]
    fn expired_approval_cannot_be_approved_or_consumed() {
        let conn = test_conn();
        let bot_id = seed_bot(&conn, "t1", "ExpiryBot");

        let a1 = create_approval(
            &conn,
            "u1",
            &Actor::Bot(bot_id.clone()),
            CreateApprovalInput {
                bot_id: &bot_id,
                action_kind: "drop_table",
                target_summary: "Drop legacy table",
                payload_hash: "sha256:111",
                expected_revision: None,
                ttl_seconds: Some(10),
                reason: None,
            },
            10_000,
        )
        .unwrap();

        // Approving after expires_at (20_000) -> 409 approval_expired & status updated to expired
        let err = approve_approval(&conn, "u1", &Actor::Owner, &a1.id, 25_000).unwrap_err();
        assert!(matches!(err, BotError::Conflict(ref m) if m.contains("approval_expired")));
        let list = list_approvals(&conn, "u1", &Actor::Owner, Some("expired"), None, None, 25_000).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, a1.id);

        // Approved before expiry, then consumed after expiry -> 409 approval_expired
        let a2 = create_approval(
            &conn,
            "u1",
            &Actor::Owner,
            CreateApprovalInput {
                bot_id: &bot_id,
                action_kind: "delete_branch",
                target_summary: "Delete release branch",
                payload_hash: "sha256:222",
                expected_revision: None,
                ttl_seconds: Some(10),
                reason: None,
            },
            10_000,
        )
        .unwrap();
        approve_approval(&conn, "u1", &Actor::Owner, &a2.id, 15_000).unwrap();
        let cerr = consume_approval(
            &conn,
            "u1",
            &Actor::Owner,
            &a2.id,
            ConsumeApprovalInput {
                payload_hash: "sha256:222",
                expected_revision: None,
            },
            25_000,
        )
        .unwrap_err();
        assert!(matches!(cerr, BotError::Conflict(ref m) if m.contains("approval_expired")));
    }
}
