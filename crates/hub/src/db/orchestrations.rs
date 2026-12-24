use offdesk_protocol::{
    AgentRunInfo, GoalSpec, OrchestrationInfo, OrchestrationMailInfo, OrchestrationMailKind,
    OrchestrationPhase, OrchestrationStatus,
};
use rusqlite::{params, Connection, OptionalExtension};

use super::{agent_runs, column_exists, now_ms};

#[derive(Debug)]
pub enum ConfirmError {
    NotFound,
    InvalidPhase(OrchestrationPhase),
    Db(rusqlite::Error),
}

impl From<rusqlite::Error> for ConfirmError {
    fn from(e: rusqlite::Error) -> Self {
        Self::Db(e)
    }
}

/// Idempotent schema initialization for multi-agent orchestrations & event-driven mail.
pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    for (col, ddl) in [
        (
            "parent_run_id",
            "ALTER TABLE agent_runs ADD COLUMN parent_run_id TEXT",
        ),
        (
            "orchestration_id",
            "ALTER TABLE agent_runs ADD COLUMN orchestration_id TEXT",
        ),
        ("role", "ALTER TABLE agent_runs ADD COLUMN role TEXT"),
    ] {
        if !column_exists(conn, "agent_runs", col)? {
            conn.execute(ddl, [])?;
        }
    }

    conn.execute_batch(
        "
        CREATE INDEX IF NOT EXISTS idx_agent_runs_orchestration
            ON agent_runs(orchestration_id, started_at ASC)
            WHERE orchestration_id IS NOT NULL;

        CREATE TABLE IF NOT EXISTS agent_orchestrations (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            root_run_id TEXT,
            space_id TEXT,
            status TEXT NOT NULL DEFAULT 'active',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_agent_orchestrations_user_updated
            ON agent_orchestrations(user_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS orchestration_mail (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            orchestration_id TEXT NOT NULL REFERENCES agent_orchestrations(id) ON DELETE CASCADE,
            thread_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            from_run_id TEXT,
            from_label TEXT NOT NULL,
            to_run_id TEXT,
            to_label TEXT,
            body TEXT NOT NULL,
            resolved_at INTEGER,
            created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_orchestration_mail_orch_created
            ON orchestration_mail(orchestration_id, created_at ASC);

        CREATE INDEX IF NOT EXISTS idx_orchestration_mail_user_open
            ON orchestration_mail(user_id, created_at ASC)
            WHERE resolved_at IS NULL AND to_run_id IS NULL;
        ",
    )?;

    for (col, ddl) in [
        (
            "phase",
            "ALTER TABLE agent_orchestrations ADD COLUMN phase TEXT NOT NULL DEFAULT 'running'",
        ),
        (
            "spec_json",
            "ALTER TABLE agent_orchestrations ADD COLUMN spec_json TEXT",
        ),
    ] {
        if !column_exists(conn, "agent_orchestrations", col)? {
            conn.execute(ddl, [])?;
        }
    }

    // Waking a mail's recipient is a delivery the hub keeps until it lands (see
    // `orchestration_mail_delivery`): NULL for mail that wakes no one.
    for (col, ddl) in [
        (
            "delivery_status",
            "ALTER TABLE orchestration_mail ADD COLUMN delivery_status TEXT",
        ),
        (
            "delivery_attempts",
            "ALTER TABLE orchestration_mail ADD COLUMN delivery_attempts INTEGER NOT NULL DEFAULT 0",
        ),
        (
            "delivery_terminal_id",
            "ALTER TABLE orchestration_mail ADD COLUMN delivery_terminal_id TEXT",
        ),
        (
            "delivery_updated_at",
            "ALTER TABLE orchestration_mail ADD COLUMN delivery_updated_at INTEGER",
        ),
        (
            "delivered_at",
            "ALTER TABLE orchestration_mail ADD COLUMN delivered_at INTEGER",
        ),
    ] {
        if !column_exists(conn, "orchestration_mail", col)? {
            conn.execute(ddl, [])?;
        }
    }
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_orchestration_mail_delivery
             ON orchestration_mail(delivery_status, created_at)
             WHERE delivery_status IN ('pending', 'held_busy', 'held_waiting', 'held_typing',
                                       'held_no_agent', 'held_confirmation', 'held_waking',
                                       'sending', 'sent');",
    )?;

    Ok(())
}

fn map_orchestration(row: &rusqlite::Row<'_>) -> rusqlite::Result<OrchestrationInfo> {
    let phase_str: String = row.get(7)?;
    let spec_json: Option<String> = row.get(8)?;
    let spec = spec_json
        .as_deref()
        .and_then(|s| serde_json::from_str::<GoalSpec>(s).ok());
    Ok(OrchestrationInfo {
        id: row.get(0)?,
        title: row.get(1)?,
        root_run_id: row.get(2)?,
        space_id: row.get(3)?,
        status: OrchestrationStatus::from_name(&row.get::<_, String>(4)?),
        phase: OrchestrationPhase::from_name_or_default(&phase_str),
        spec,
        created_at_ms: row.get(5)?,
        updated_at_ms: row.get(6)?,
    })
}

fn map_mail(row: &rusqlite::Row<'_>) -> rusqlite::Result<OrchestrationMailInfo> {
    let kind_str: String = row.get(3)?;
    Ok(OrchestrationMailInfo {
        id: row.get(0)?,
        orchestration_id: row.get(1)?,
        thread_id: row.get(2)?,
        kind: OrchestrationMailKind::from_name(&kind_str).unwrap_or(OrchestrationMailKind::Status),
        from_run_id: row.get(4)?,
        from_label: row.get(5)?,
        to_run_id: row.get(6)?,
        to_label: row.get(7)?,
        body: row.get(8)?,
        resolved_at_ms: row.get(9)?,
        created_at_ms: row.get(10)?,
        wake_suppressed_reason: None,
    })
}

pub fn create_orchestration(
    conn: &Connection,
    user_id: &str,
    title: &str,
    root_run_id: Option<&str>,
    space_id: Option<&str>,
) -> rusqlite::Result<OrchestrationInfo> {
    create_orchestration_with_spec(
        conn,
        user_id,
        title,
        root_run_id,
        space_id,
        OrchestrationPhase::Running,
        None,
    )
}

pub fn create_orchestration_with_spec(
    conn: &Connection,
    user_id: &str,
    title: &str,
    root_run_id: Option<&str>,
    space_id: Option<&str>,
    phase: OrchestrationPhase,
    spec: Option<&GoalSpec>,
) -> rusqlite::Result<OrchestrationInfo> {
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    let title = title.trim();
    let title = if title.is_empty() {
        "Untitled orchestration"
    } else {
        title
    };
    let spec_json = spec.and_then(|s| serde_json::to_string(s).ok());
    conn.execute(
        "INSERT INTO agent_orchestrations (
            id, user_id, title, root_run_id, space_id, status, phase, spec_json, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6, ?7, ?8, ?9)",
        params![
            id,
            user_id,
            title,
            root_run_id,
            space_id,
            phase.as_str(),
            spec_json,
            now,
            now
        ],
    )?;
    if let Some(root_id) = root_run_id.filter(|s| !s.trim().is_empty()) {
        let _ = link_run_to_orchestration(conn, user_id, root_id, &id, None, Some("root"));
    }
    Ok(OrchestrationInfo {
        id,
        title: title.to_string(),
        root_run_id: root_run_id.map(str::to_string),
        space_id: space_id.map(str::to_string),
        status: OrchestrationStatus::Active,
        phase,
        spec: spec.cloned(),
        created_at_ms: now,
        updated_at_ms: now,
    })
}

pub fn get_orchestration(
    conn: &Connection,
    user_id: &str,
    id_or_prefix: &str,
) -> rusqlite::Result<Option<OrchestrationInfo>> {
    if let Some(exact) = conn
        .query_row(
            "SELECT id, title, root_run_id, space_id, status, created_at, updated_at, phase, spec_json
             FROM agent_orchestrations
             WHERE user_id = ?1 AND id = ?2",
            params![user_id, id_or_prefix],
            map_orchestration,
        )
        .optional()?
    {
        return Ok(Some(exact));
    }
    let pattern = format!("{id_or_prefix}%");
    let mut stmt = conn.prepare(
        "SELECT id, title, root_run_id, space_id, status, created_at, updated_at, phase, spec_json
         FROM agent_orchestrations
         WHERE user_id = ?1 AND id LIKE ?2
         ORDER BY updated_at DESC
         LIMIT 2",
    )?;
    let matches: Vec<OrchestrationInfo> = stmt
        .query_map(params![user_id, pattern], map_orchestration)?
        .collect::<rusqlite::Result<_>>()?;
    if matches.len() == 1 {
        Ok(matches.into_iter().next())
    } else {
        Ok(None)
    }
}

pub fn list_orchestrations(
    conn: &Connection,
    user_id: &str,
    status: Option<OrchestrationStatus>,
    limit: usize,
) -> rusqlite::Result<Vec<OrchestrationInfo>> {
    let limit = limit.clamp(1, 200) as i64;
    let status_str = status.map(OrchestrationStatus::as_str);
    let mut stmt = conn.prepare(
        "SELECT id, title, root_run_id, space_id, status, created_at, updated_at, phase, spec_json
         FROM agent_orchestrations
         WHERE user_id = ?1 AND (?2 IS NULL OR status = ?2)
         ORDER BY updated_at DESC
         LIMIT ?3",
    )?;
    let rows = stmt.query_map(params![user_id, status_str, limit], map_orchestration)?;
    rows.collect()
}

pub fn update_orchestration_status(
    conn: &Connection,
    user_id: &str,
    id: &str,
    status: OrchestrationStatus,
) -> rusqlite::Result<bool> {
    let phase_override = match status {
        OrchestrationStatus::Cancelled => Some(OrchestrationPhase::Cancelled.as_str()),
        OrchestrationStatus::Completed => Some(OrchestrationPhase::Done.as_str()),
        _ => None,
    };
    let changed = conn.execute(
        "UPDATE agent_orchestrations
         SET status = ?1, phase = COALESCE(?2, phase), updated_at = ?3
         WHERE id = ?4 AND user_id = ?5",
        params![status.as_str(), phase_override, now_ms(), id, user_id],
    )?;
    Ok(changed > 0)
}

pub fn update_spec(
    conn: &Connection,
    user_id: &str,
    id_or_prefix: &str,
    spec: &GoalSpec,
    phase: Option<OrchestrationPhase>,
) -> rusqlite::Result<Option<OrchestrationInfo>> {
    let Some(existing) = get_orchestration(conn, user_id, id_or_prefix)? else {
        return Ok(None);
    };
    let next_phase = phase.unwrap_or(existing.phase);
    let spec_json = serde_json::to_string(spec).unwrap_or_else(|_| "{}".to_string());
    let now = now_ms();
    conn.execute(
        "UPDATE agent_orchestrations
         SET spec_json = ?1, phase = ?2, updated_at = ?3
         WHERE id = ?4 AND user_id = ?5",
        params![spec_json, next_phase.as_str(), now, existing.id, user_id],
    )?;
    get_orchestration(conn, user_id, &existing.id)
}

pub fn confirm_orchestration(
    conn: &Connection,
    user_id: &str,
    id_or_prefix: &str,
) -> Result<OrchestrationInfo, ConfirmError> {
    let Some(existing) = get_orchestration(conn, user_id, id_or_prefix)? else {
        return Err(ConfirmError::NotFound);
    };
    if !existing.phase.can_confirm() {
        return Err(ConfirmError::InvalidPhase(existing.phase));
    }
    let now = now_ms();
    conn.execute(
        "UPDATE agent_orchestrations
         SET phase = 'running', status = 'active', updated_at = ?1
         WHERE id = ?2 AND user_id = ?3",
        params![now, existing.id, user_id],
    )?;
    get_orchestration(conn, user_id, &existing.id)?.ok_or(ConfirmError::NotFound)
}

pub fn link_run_to_orchestration(
    conn: &Connection,
    user_id: &str,
    run_id: &str,
    orchestration_id: &str,
    parent_run_id: Option<&str>,
    role: Option<&str>,
) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "UPDATE agent_runs
         SET orchestration_id = ?1, parent_run_id = COALESCE(?2, parent_run_id), role = COALESCE(?3, role)
         WHERE id = ?4
           AND machine_id IN (SELECT id FROM machines WHERE user_id = ?5)",
        params![orchestration_id, parent_run_id, role, run_id, user_id],
    )?;
    if changed > 0 {
        let _ = conn.execute(
            "UPDATE agent_orchestrations SET updated_at = ?1 WHERE id = ?2 AND user_id = ?3",
            params![now_ms(), orchestration_id, user_id],
        );
    }
    Ok(changed > 0)
}

pub fn list_runs_for_orchestration(
    conn: &Connection,
    user_id: &str,
    orchestration_id: &str,
) -> rusqlite::Result<Vec<AgentRunInfo>> {
    let mut stmt = conn.prepare(
        "SELECT r.id
         FROM agent_runs r
         JOIN machines m ON m.id = r.machine_id
         WHERE m.user_id = ?1 AND r.orchestration_id = ?2
         ORDER BY r.started_at ASC, r.rowid ASC",
    )?;
    let run_ids: Vec<String> = stmt
        .query_map(params![user_id, orchestration_id], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    let mut out = Vec::with_capacity(run_ids.len());
    for id in run_ids {
        if let Some(row) = agent_runs::find(conn, &id)? {
            out.push(agent_runs::to_info(conn, &row)?);
        }
    }
    Ok(out)
}

pub struct NewOrchestrationMail<'a> {
    pub user_id: &'a str,
    pub orchestration_id: &'a str,
    pub thread_id: Option<&'a str>,
    pub kind: OrchestrationMailKind,
    pub from_run_id: Option<&'a str>,
    pub from_label: &'a str,
    pub to_run_id: Option<&'a str>,
    pub to_label: Option<&'a str>,
    pub body: &'a str,
}

pub fn post_mail(
    conn: &Connection,
    mail: NewOrchestrationMail<'_>,
) -> rusqlite::Result<OrchestrationMailInfo> {
    let id = uuid::Uuid::new_v4().to_string();
    let thread_id = mail
        .thread_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&id)
        .to_string();
    let now = now_ms();
    let from_label = if mail.from_label.trim().is_empty() {
        "agent"
    } else {
        mail.from_label.trim()
    };
    // Mail that wakes a run is delivered until it lands, across Hub restarts
    let delivery_status =
        (mail.kind.should_wake() && mail.to_run_id.is_some()).then_some("pending");
    conn.execute(
        "INSERT INTO orchestration_mail (
            id, user_id, orchestration_id, thread_id, kind,
            from_run_id, from_label, to_run_id, to_label, body, resolved_at, created_at,
            delivery_status, delivery_updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, ?11, ?12, ?11)",
        params![
            id,
            mail.user_id,
            mail.orchestration_id,
            thread_id,
            mail.kind.as_str(),
            mail.from_run_id,
            from_label,
            mail.to_run_id,
            mail.to_label,
            mail.body,
            now,
            delivery_status
        ],
    )?;
    let _ = conn.execute(
        "UPDATE agent_orchestrations SET updated_at = ?1 WHERE id = ?2",
        params![now, mail.orchestration_id],
    );
    if delivery_status.is_some() {
        crate::bot_ask_delivery::wake_delivery();
    }
    Ok(OrchestrationMailInfo {
        id,
        orchestration_id: mail.orchestration_id.to_string(),
        thread_id,
        kind: mail.kind,
        from_run_id: mail.from_run_id.map(str::to_string),
        from_label: from_label.to_string(),
        to_run_id: mail.to_run_id.map(str::to_string),
        to_label: mail.to_label.map(str::to_string),
        body: mail.body.to_string(),
        resolved_at_ms: None,
        created_at_ms: now,
        wake_suppressed_reason: None,
    })
}

pub fn list_mail(
    conn: &Connection,
    user_id: &str,
    orchestration_id: &str,
    to_run_id: Option<&str>,
    thread_id: Option<&str>,
    unresolved_only: bool,
    limit: usize,
) -> rusqlite::Result<Vec<OrchestrationMailInfo>> {
    let limit = limit.clamp(1, 200) as i64;
    let mut stmt = conn.prepare(
        "SELECT id, orchestration_id, thread_id, kind,
                from_run_id, from_label, to_run_id, to_label, body, resolved_at, created_at
         FROM orchestration_mail
         WHERE user_id = ?1
           AND orchestration_id = ?2
           AND (?3 IS NULL OR to_run_id = ?3)
           AND (?4 IS NULL OR thread_id = ?4)
           AND (?5 = 0 OR resolved_at IS NULL)
         ORDER BY created_at ASC
         LIMIT ?6",
    )?;
    let rows = stmt.query_map(
        params![
            user_id,
            orchestration_id,
            to_run_id,
            thread_id,
            if unresolved_only { 1 } else { 0 },
            limit
        ],
        map_mail,
    )?;
    rows.collect()
}

pub fn get_mail(
    conn: &Connection,
    user_id: &str,
    mail_id: &str,
) -> rusqlite::Result<Option<OrchestrationMailInfo>> {
    conn.query_row(
        "SELECT id, orchestration_id, thread_id, kind,
                from_run_id, from_label, to_run_id, to_label, body, resolved_at, created_at
         FROM orchestration_mail
         WHERE user_id = ?1 AND id = ?2",
        params![user_id, mail_id],
        map_mail,
    )
    .optional()
}

pub fn resolve_mail(conn: &Connection, user_id: &str, mail_id: &str) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "UPDATE orchestration_mail SET resolved_at = ?1
         WHERE id = ?2 AND user_id = ?3 AND resolved_at IS NULL",
        params![now_ms(), mail_id, user_id],
    )?;
    Ok(changed > 0)
}

/// A full run id from what a sender wrote: the id itself, or the short prefix that
/// `offdesk orchestrate tree` prints (unique among the orchestration's runs).
pub fn resolve_run_ref(
    conn: &Connection,
    user_id: &str,
    orchestration_id: &str,
    run_ref: &str,
) -> rusqlite::Result<Option<String>> {
    let run_ref = run_ref.trim();
    if run_ref.is_empty() {
        return Ok(None);
    }
    if let Some(run) = agent_runs::find_for_user(conn, run_ref, user_id)? {
        return Ok(Some(run.id));
    }
    if run_ref.len() < 4 || !run_ref.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
        return Ok(None);
    }
    let mut stmt = conn.prepare(
        "SELECT r.id FROM agent_runs r JOIN machines m ON m.id = r.machine_id
         WHERE m.user_id = ?1 AND r.orchestration_id = ?2 AND substr(r.id, 1, length(?3)) = ?3
         LIMIT 2",
    )?;
    let ids: Vec<String> = stmt
        .query_map(
            params![user_id, orchestration_id, run_ref.to_ascii_lowercase()],
            |r| r.get(0),
        )?
        .collect::<rusqlite::Result<_>>()?;
    Ok(match ids.as_slice() {
        [only] => Some(only.clone()),
        _ => None,
    })
}

/// Who a `worker_done` without a recipient is for: the run that spawned the sender, or
/// else the orchestration's root run (never the sender itself).
pub fn default_worker_done_recipient(
    conn: &Connection,
    user_id: &str,
    orchestration: &OrchestrationInfo,
    from_run_id: Option<&str>,
) -> rusqlite::Result<Option<String>> {
    let from = match from_run_id {
        Some(id) => agent_runs::find_for_user(conn, id, user_id)?,
        None => None,
    };
    let parent = from.as_ref().and_then(|run| run.parent_run_id.clone());
    let candidate = parent.or_else(|| orchestration.root_run_id.clone());
    Ok(candidate.filter(|id| Some(id.as_str()) != from.as_ref().map(|r| r.id.as_str())))
}

// --- waking the recipient -------------------------------------------------------------------

/// Delivery states a pass still works on.
pub const RETRYABLE_DELIVERY: &[&str] = &[
    "pending",
    "held_busy",
    "held_waiting",
    "held_typing",
    "held_no_agent",
    "held_confirmation",
    "held_waking",
];
/// Mail still not woken a day later is given up on.
pub const DELIVERY_GIVE_UP_MS: i64 = 24 * 3600 * 1000;
/// A claim that never finished (the hub stopped mid-send) is tried again after this.
pub const SENDING_STALE_MS: i64 = 30 * 1000;
/// How long a typed line has to show up as a new turn before it is typed again.
pub const CONFIRM_MS: i64 = 90 * 1000;
/// How many times one mail is typed before the hub stops trying.
pub const MAX_DELIVERY_ATTEMPTS: i64 = 3;

fn retryable_list() -> String {
    RETRYABLE_DELIVERY
        .iter()
        .map(|s| format!("'{s}'"))
        .collect::<Vec<_>>()
        .join(", ")
}

/// One mail whose recipient is still to be woken.
#[derive(Debug, Clone)]
pub struct MailDelivery {
    pub mail: OrchestrationMailInfo,
    pub user_id: String,
    pub to_run_id: String,
    pub status: String,
    pub attempts: i64,
}

/// Mail whose recipient is still to be woken (oldest first), after housekeeping: a typed
/// line that started a turn in its terminal is delivered, one that didn't is typed again
/// (up to `MAX_DELIVERY_ATTEMPTS`), a claim the hub never finished (it stopped mid-send)
/// is retried, and mail a day old is given up on. Everything is in the database, so a
/// Hub restart picks up where it left off.
pub fn due_mail_deliveries(conn: &Connection, now: i64) -> rusqlite::Result<Vec<MailDelivery>> {
    let retryable = retryable_list();
    confirm_sent_mail(conn, now)?;
    conn.execute(
        "UPDATE orchestration_mail
         SET delivery_status = CASE WHEN delivery_attempts >= ?2 THEN 'unconfirmed' ELSE 'pending' END,
             delivery_updated_at = ?1
         WHERE delivery_status = 'sent' AND delivery_updated_at < ?1 - ?3",
        params![now, MAX_DELIVERY_ATTEMPTS, CONFIRM_MS],
    )?;
    conn.execute(
        "UPDATE orchestration_mail SET delivery_status = 'pending', delivery_updated_at = ?1
         WHERE delivery_status = 'sending' AND delivery_updated_at < ?1 - ?2",
        params![now, SENDING_STALE_MS],
    )?;
    conn.execute(
        &format!(
            "UPDATE orchestration_mail SET delivery_status = 'failed', delivery_updated_at = ?1
             WHERE delivery_status IN ({retryable}) AND created_at < ?1 - ?2"
        ),
        params![now, DELIVERY_GIVE_UP_MS],
    )?;
    let mut stmt = conn.prepare(&format!(
        "SELECT id, orchestration_id, thread_id, kind,
                from_run_id, from_label, to_run_id, to_label, body, resolved_at, created_at,
                user_id, delivery_status, delivery_attempts
         FROM orchestration_mail
         WHERE delivery_status IN ({retryable}) AND to_run_id IS NOT NULL
         ORDER BY created_at ASC, rowid ASC"
    ))?;
    let rows = stmt.query_map([], |row| {
        let mail = map_mail(row)?;
        Ok(MailDelivery {
            to_run_id: mail.to_run_id.clone().unwrap_or_default(),
            mail,
            user_id: row.get(11)?,
            status: row.get(12)?,
            attempts: row.get(13)?,
        })
    })?;
    rows.collect()
}

/// A typed line landed when its terminal started a turn after it: a run there went
/// working, or a new run opened.
fn confirm_sent_mail(conn: &Connection, now: i64) -> rusqlite::Result<usize> {
    conn.execute(
        "UPDATE orchestration_mail
         SET delivery_status = 'delivered', delivered_at = ?1, delivery_updated_at = ?1
         WHERE delivery_status = 'sent' AND (
            EXISTS (
                SELECT 1 FROM agent_runs r JOIN agent_run_events e ON e.run_id = r.id
                WHERE r.terminal_id = orchestration_mail.delivery_terminal_id
                  AND e.created_at >= orchestration_mail.delivery_updated_at
                  AND e.kind = 'status'
                  AND json_extract(e.event_json, '$.status') = 'working')
            OR EXISTS (
                SELECT 1 FROM agent_runs r
                WHERE r.terminal_id = orchestration_mail.delivery_terminal_id
                  AND r.started_at >= orchestration_mail.delivery_updated_at))",
        params![now],
    )
}

/// Record why a mail is waiting. Only touches one that is still retryable.
pub fn set_mail_delivery_status(conn: &Connection, id: &str, status: &str) -> rusqlite::Result<()> {
    conn.execute(
        &format!(
            "UPDATE orchestration_mail SET delivery_status = ?1, delivery_updated_at = ?2
             WHERE id = ?3 AND delivery_status IN ({}) AND delivery_status != ?1",
            retryable_list()
        ),
        params![status, now_ms(), id],
    )?;
    Ok(())
}

/// Claim a mail for typing into `terminal_id`: false if another attempt has it.
pub fn claim_mail_delivery(
    conn: &Connection,
    id: &str,
    terminal_id: &str,
) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        &format!(
            "UPDATE orchestration_mail
             SET delivery_status = 'sending', delivery_attempts = delivery_attempts + 1,
                 delivery_terminal_id = ?1, delivery_updated_at = ?2
             WHERE id = ?3 AND delivery_status IN ({})",
            retryable_list()
        ),
        params![terminal_id, now_ms(), id],
    )?;
    Ok(changed > 0)
}

/// The end of one attempt: typed and waiting for its turn to show (`confirm`), typed and
/// taken as delivered (an agent without hooks can't confirm), or not typed after all.
pub fn finish_mail_delivery(
    conn: &Connection,
    id: &str,
    sent: bool,
    confirm: bool,
) -> rusqlite::Result<()> {
    let now = now_ms();
    let (status, delivered_at) = match (sent, confirm) {
        (true, true) => ("sent", None),
        (true, false) => ("delivered", Some(now)),
        (false, _) => ("pending", None),
    };
    conn.execute(
        "UPDATE orchestration_mail
         SET delivery_status = ?1, delivered_at = COALESCE(?2, delivered_at), delivery_updated_at = ?3
         WHERE id = ?4 AND delivery_status = 'sending'",
        params![status, delivered_at, now, id],
    )?;
    Ok(())
}

/// A mail's delivery state: (status, attempts).
pub fn mail_delivery_status(
    conn: &Connection,
    id: &str,
) -> rusqlite::Result<Option<(Option<String>, i64)>> {
    conn.query_row(
        "SELECT delivery_status, delivery_attempts FROM orchestration_mail WHERE id = ?1",
        params![id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
}

/// Unresolved human-targeted questions/escalations for `GET /api/needs-you`, oldest first.
pub fn list_unresolved_human_mail(
    conn: &Connection,
    user_id: &str,
) -> rusqlite::Result<Vec<OrchestrationMailInfo>> {
    let mut stmt = conn.prepare(
        "SELECT id, orchestration_id, thread_id, kind,
                from_run_id, from_label, to_run_id, to_label, body, resolved_at, created_at
         FROM orchestration_mail
         WHERE user_id = ?1
           AND resolved_at IS NULL
           AND to_run_id IS NULL
           AND kind IN ('question', 'escalation')
         ORDER BY created_at ASC
         LIMIT 100",
    )?;
    let rows = stmt.query_map(params![user_id], map_mail)?;
    rows.collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{init_db, machines, users};
    use offdesk_protocol::{AgentRunStatus, RunAgent};

    fn test_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        users::create_user(&conn, "u1", "test", "u1", "Test", None, "admin").unwrap();
        machines::ensure_machine_for_user(&conn, "m1", "u1", "studio", Some("linux"), Some("/tmp"))
            .unwrap();
        conn
    }

    #[test]
    fn schema_init_is_idempotent_and_links_run_tree() {
        let conn = test_db();
        init_schema(&conn).unwrap();

        let root = agent_runs::insert(
            &conn,
            "m1",
            "t-root",
            RunAgent::Claude,
            "/repo",
            AgentRunStatus::Working,
        )
        .unwrap();
        let orch = create_orchestration(&conn, "u1", "Ship Track 2", Some(&root.id), None).unwrap();

        let child = agent_runs::insert(
            &conn,
            "m1",
            "t-child",
            RunAgent::Codex,
            "/repo/wt",
            AgentRunStatus::Working,
        )
        .unwrap();
        assert!(link_run_to_orchestration(
            &conn,
            "u1",
            &child.id,
            &orch.id,
            Some(&root.id),
            Some("implementer"),
        )
        .unwrap());

        // Cross-user link must be rejected
        users::create_user(&conn, "u2", "test", "u2", "Other", None, "user").unwrap();
        assert!(
            !link_run_to_orchestration(&conn, "u2", &child.id, &orch.id, None, Some("hijack"),)
                .unwrap()
        );

        let runs = list_runs_for_orchestration(&conn, "u1", &orch.id).unwrap();
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].id, root.id);
        assert_eq!(runs[0].role.as_deref(), Some("root"));
        assert_eq!(runs[1].id, child.id);
        assert_eq!(runs[1].parent_run_id.as_deref(), Some(root.id.as_str()));
        assert_eq!(runs[1].orchestration_id.as_deref(), Some(orch.id.as_str()));
        assert_eq!(runs[1].role.as_deref(), Some("implementer"));

        // Prefix lookup works
        let by_prefix = get_orchestration(&conn, "u1", &orch.id[..8]).unwrap();
        assert_eq!(by_prefix.map(|o| o.id), Some(orch.id.clone()));

        assert!(
            update_orchestration_status(&conn, "u1", &orch.id, OrchestrationStatus::Cancelled)
                .unwrap()
        );
        let updated = get_orchestration(&conn, "u1", &orch.id).unwrap().unwrap();
        assert_eq!(updated.status, OrchestrationStatus::Cancelled);
    }

    #[test]
    fn orchestration_mail_surfaces_only_open_human_questions_and_escalations() {
        let conn = test_db();
        let orch = create_orchestration(&conn, "u1", "Deploy", None, None).unwrap();

        // Status mail never surfaces in needs-you
        post_mail(
            &conn,
            NewOrchestrationMail {
                user_id: "u1",
                orchestration_id: &orch.id,
                thread_id: None,
                kind: OrchestrationMailKind::Status,
                from_run_id: Some("r1"),
                from_label: "worker-1",
                to_run_id: None,
                to_label: None,
                body: "Compiling crates...",
            },
        )
        .unwrap();

        // Agent-to-agent question doesn't surface in human needs-you
        post_mail(
            &conn,
            NewOrchestrationMail {
                user_id: "u1",
                orchestration_id: &orch.id,
                thread_id: None,
                kind: OrchestrationMailKind::Question,
                from_run_id: Some("r1"),
                from_label: "worker-1",
                to_run_id: Some("r2"),
                to_label: Some("worker-2"),
                body: "Did you update protocol?",
            },
        )
        .unwrap();

        // Human-directed question DOES surface
        let q = post_mail(
            &conn,
            NewOrchestrationMail {
                user_id: "u1",
                orchestration_id: &orch.id,
                thread_id: None,
                kind: OrchestrationMailKind::Question,
                from_run_id: Some("r1"),
                from_label: "worker-1",
                to_run_id: None,
                to_label: Some("human"),
                body: "Should we drop legacy columns?",
            },
        )
        .unwrap();

        let open = list_unresolved_human_mail(&conn, "u1").unwrap();
        assert_eq!(open.len(), 1);
        assert_eq!(open[0].id, q.id);

        assert!(resolve_mail(&conn, "u1", &q.id).unwrap());
        assert!(list_unresolved_human_mail(&conn, "u1").unwrap().is_empty());
    }

    #[test]
    fn migrates_legacy_agent_orchestrations_idempotently_and_enforces_confirm_gate() {
        let conn = test_db();
        // Simulate a legacy pre-Goal-Room `agent_orchestrations` table without `phase`/`spec_json`.
        conn.execute_batch(
            "DROP TABLE orchestration_mail;
             DROP TABLE agent_orchestrations;
             CREATE TABLE agent_orchestrations (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                root_run_id TEXT,
                space_id TEXT,
                status TEXT NOT NULL DEFAULT 'active',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
             );
             INSERT INTO agent_orchestrations (id, user_id, title, status, created_at, updated_at)
             VALUES ('legacy-orch', 'u1', 'Legacy Orch', 'active', 100, 200);",
        )
        .unwrap();

        // Running init_schema twice must succeed and preserve legacy rows with phase='running'
        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let legacy = get_orchestration(&conn, "u1", "legacy-orch")
            .unwrap()
            .expect("legacy row preserved");
        assert_eq!(legacy.phase, OrchestrationPhase::Running);
        assert_eq!(legacy.spec, None);
        assert!(matches!(
            confirm_orchestration(&conn, "u1", "legacy-orch"),
            Err(ConfirmError::InvalidPhase(OrchestrationPhase::Running))
        ));

        // Create an aligning Goal Room orchestration, update spec to review, then confirm -> running
        let goal = create_orchestration_with_spec(
            &conn,
            "u1",
            "Goal Room Feature",
            None,
            None,
            OrchestrationPhase::Aligning,
            None,
        )
        .unwrap();
        assert_eq!(goal.phase, OrchestrationPhase::Aligning);

        let spec = GoalSpec {
            outcome: "Deliver dual-pane Goal Room".into(),
            acceptance_criteria: vec!["Confirm button transitions to running".into()],
            scope: vec!["Hub + CLI + Web".into()],
            boundaries: vec!["Backwards compatible".into()],
            non_goals: vec!["Mobile redesign".into()],
            decisions: vec!["Store spec_json on agent_orchestrations".into()],
            open_questions: vec![],
        };
        let reviewed = update_spec(
            &conn,
            "u1",
            &goal.id,
            &spec,
            Some(OrchestrationPhase::Review),
        )
        .unwrap()
        .unwrap();
        assert_eq!(reviewed.phase, OrchestrationPhase::Review);
        assert_eq!(reviewed.spec.as_ref(), Some(&spec));

        let confirmed = confirm_orchestration(&conn, "u1", &goal.id).unwrap();
        assert_eq!(confirmed.phase, OrchestrationPhase::Running);

        // Confirming again must fail with InvalidPhase(Running)
        assert!(matches!(
            confirm_orchestration(&conn, "u1", &goal.id),
            Err(ConfirmError::InvalidPhase(OrchestrationPhase::Running))
        ));
    }
}
