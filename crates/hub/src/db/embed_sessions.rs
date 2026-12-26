use rusqlite::{params, Connection, OptionalExtension};

use super::now_ms;

#[derive(Debug, Clone)]
pub struct EmbedSsoCodeRow {
    pub id: String,
    pub code_hash: String,
    pub user_id: String,
    pub owner_user_id: String,
    pub tenant_id: String,
    pub external_user_id: String,
    pub display_name: String,
    pub bot_id: String,
    pub bot_handle: String,
    pub expires_at: i64,
    pub used: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct NewEmbedSsoCode<'a> {
    pub id: &'a str,
    pub code_hash: &'a str,
    pub user_id: &'a str,
    pub owner_user_id: &'a str,
    pub tenant_id: &'a str,
    pub external_user_id: &'a str,
    pub display_name: &'a str,
    pub bot_id: &'a str,
    pub bot_handle: &'a str,
    pub expires_at: i64,
}

#[derive(Debug, Clone)]
pub struct EmbedSessionRow {
    pub id: String,
    pub owner_user_id: String,
    pub embed_user_id: String,
    pub tenant_id: String,
    pub external_user_id: String,
    pub customer_id: String,
    pub customer_name: String,
    pub thread_id: Option<String>,
    pub channel: Option<String>,
    pub bot_id: String,
    pub machine_id: String,
    pub member_root: String,
    pub last_dossier_version: i64,
    pub last_context_hash: String,
    pub archived: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub turn_count: i64,
    pub last_turn_at: Option<i64>,
    pub is_debug: bool,
    pub debug_context: Option<String>,
    pub scope_type: String,
    pub entity_type: String,
    pub partition_key: String,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbedWorkspaceRunRow {
    pub id: String,
    pub owner_user_id: String,
    pub tenant_id: String,
    pub external_user_id: String,
    pub bot_id: String,
    pub session_id: String,
    pub kind: String,
    pub business_date: String,
    pub status: String,
    pub summary_text: String,
    pub watermark_at: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct NewWorkspaceRun<'a> {
    pub id: &'a str,
    pub owner_user_id: &'a str,
    pub tenant_id: &'a str,
    pub external_user_id: &'a str,
    pub bot_id: &'a str,
    pub session_id: &'a str,
    pub kind: &'a str,
    pub business_date: &'a str,
    pub status: &'a str,
    pub summary_text: &'a str,
    pub watermark_at: Option<&'a str>,
}

#[derive(Debug, Clone)]
pub struct EmbedWorkspaceHistoryRow {
    pub session_id: String,
    pub partition_key: String,
    pub title: String,
    pub has_morning_briefing: bool,
    pub has_evening_summary: bool,
    pub morning_status: Option<String>,
    pub evening_status: Option<String>,
    pub watermark_at: Option<String>,
    pub turn_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct EmbedConsultationRow {
    pub id: String,
    pub owner_user_id: String,
    pub space_id: Option<String>,
    pub session_id: String,
    pub tenant_id: String,
    pub external_user_id: String,
    pub display_name: String,
    pub customer_id: String,
    pub customer_name: String,
    pub mother_bot_id: String,
    pub target_bot_id: String,
    pub target_bot_handle: String,
    pub question_message_id: String,
    pub reply_message_id: Option<String>,
    pub question_text: String,
    pub reply_text: Option<String>,
    pub status: String,
    pub created_at: i64,
    pub replied_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct NewEmbedConsultation<'a> {
    pub id: &'a str,
    pub owner_user_id: &'a str,
    pub space_id: Option<&'a str>,
    pub session_id: &'a str,
    pub tenant_id: &'a str,
    pub external_user_id: &'a str,
    pub display_name: &'a str,
    pub customer_id: &'a str,
    pub customer_name: &'a str,
    pub mother_bot_id: &'a str,
    pub target_bot_id: &'a str,
    pub target_bot_handle: &'a str,
    pub question_message_id: &'a str,
    pub question_text: &'a str,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbedGapActionRow {
    pub id: String,
    pub action_type: String,
    pub target_ref: String,
    pub summary: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbedAutoReplyEventRow {
    pub id: String,
    pub owner_user_id: String,
    pub space_id: String,
    pub bot_id: String,
    pub bot_handle: String,
    pub customer_id: String,
    pub customer_name: String,
    pub outcome: String,
    pub summary: String,
    pub memory_id: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct NewEmbedAutoReplyEvent<'a> {
    pub owner_user_id: &'a str,
    pub space_id: Option<&'a str>,
    pub bot_id: &'a str,
    pub bot_handle: &'a str,
    pub customer_id: &'a str,
    pub customer_name: &'a str,
    pub outcome: &'a str,
    pub summary: &'a str,
    pub memory_id: Option<&'a str>,
}

#[derive(Debug, Clone)]
pub struct NewEmbedSession<'a> {
    pub id: &'a str,
    pub owner_user_id: &'a str,
    pub embed_user_id: &'a str,
    pub tenant_id: &'a str,
    pub external_user_id: &'a str,
    pub customer_id: &'a str,
    pub customer_name: &'a str,
    pub thread_id: Option<&'a str>,
    pub channel: Option<&'a str>,
    pub bot_id: &'a str,
    pub machine_id: &'a str,
    pub member_root: &'a str,
}

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS embed_sso_codes (
            id TEXT PRIMARY KEY,
            code_hash TEXT NOT NULL UNIQUE,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            tenant_id TEXT NOT NULL,
            external_user_id TEXT NOT NULL,
            display_name TEXT NOT NULL,
            bot_id TEXT NOT NULL,
            bot_handle TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            used INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS embed_sessions (
            id TEXT PRIMARY KEY REFERENCES agent_sessions(id) ON DELETE CASCADE,
            owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            embed_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            tenant_id TEXT NOT NULL,
            external_user_id TEXT NOT NULL,
            customer_id TEXT NOT NULL,
            customer_name TEXT NOT NULL DEFAULT '',
            thread_id TEXT,
            channel TEXT,
            bot_id TEXT NOT NULL,
            machine_id TEXT NOT NULL,
            member_root TEXT NOT NULL,
            last_dossier_version INTEGER NOT NULL DEFAULT -1,
            last_context_hash TEXT NOT NULL DEFAULT '',
            archived INTEGER NOT NULL DEFAULT 0,
            is_debug INTEGER NOT NULL DEFAULT 0,
            debug_context TEXT,
            scope_type TEXT NOT NULL DEFAULT 'entity',
            entity_type TEXT NOT NULL DEFAULT 'customer',
            partition_key TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_embed_sessions_lookup
            ON embed_sessions(tenant_id, external_user_id, bot_id, customer_id, archived);

        CREATE TABLE IF NOT EXISTS embed_workspace_runs (
            id TEXT PRIMARY KEY,
            owner_user_id TEXT NOT NULL,
            tenant_id TEXT NOT NULL,
            external_user_id TEXT NOT NULL,
            bot_id TEXT NOT NULL,
            session_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            business_date TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'running',
            summary_text TEXT NOT NULL DEFAULT '',
            watermark_at TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            UNIQUE(tenant_id, external_user_id, bot_id, kind, business_date)
        );
        CREATE INDEX IF NOT EXISTS idx_embed_workspace_runs_lookup
            ON embed_workspace_runs(tenant_id, external_user_id, bot_id, business_date DESC, created_at DESC);

        CREATE TABLE IF NOT EXISTS embed_consult_whitelist (
            owner_user_id TEXT NOT NULL,
            space_id TEXT NOT NULL DEFAULT '',
            target_bot_id TEXT NOT NULL REFERENCES terminal_bots(id) ON DELETE CASCADE,
            enabled INTEGER NOT NULL DEFAULT 1,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (owner_user_id, space_id, target_bot_id)
        );

        CREATE TABLE IF NOT EXISTS embed_consultations (
            id TEXT PRIMARY KEY,
            owner_user_id TEXT NOT NULL,
            space_id TEXT,
            session_id TEXT NOT NULL,
            tenant_id TEXT NOT NULL,
            external_user_id TEXT NOT NULL,
            display_name TEXT NOT NULL DEFAULT '',
            customer_id TEXT NOT NULL,
            customer_name TEXT NOT NULL DEFAULT '',
            mother_bot_id TEXT NOT NULL,
            target_bot_id TEXT NOT NULL,
            target_bot_handle TEXT NOT NULL,
            question_message_id TEXT NOT NULL UNIQUE,
            reply_message_id TEXT,
            question_text TEXT NOT NULL,
            reply_text TEXT,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at INTEGER NOT NULL,
            replied_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_embed_consultations_session
            ON embed_consultations(session_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_embed_consultations_owner
            ON embed_consultations(owner_user_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS embed_gap_actions (
            id TEXT PRIMARY KEY,
            owner_user_id TEXT NOT NULL,
            space_id TEXT NOT NULL DEFAULT '',
            fingerprint TEXT NOT NULL,
            action_type TEXT NOT NULL,
            target_ref TEXT NOT NULL,
            summary TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_embed_gap_actions_lookup
            ON embed_gap_actions(owner_user_id, space_id, fingerprint, created_at DESC);

        CREATE TABLE IF NOT EXISTS embed_active_contexts (
            embed_user_id TEXT NOT NULL,
            tenant_id TEXT NOT NULL,
            bot_id TEXT NOT NULL,
            active_session_id TEXT NOT NULL,
            active_customer_id TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (embed_user_id, tenant_id, bot_id)
        );

        CREATE TABLE IF NOT EXISTS embed_customer_revocations (
            tenant_id TEXT NOT NULL,
            external_user_id TEXT NOT NULL,
            customer_id TEXT NOT NULL,
            revoked_at INTEGER NOT NULL,
            PRIMARY KEY (tenant_id, external_user_id, customer_id)
        );

        CREATE TABLE IF NOT EXISTS embed_auto_reply_events (
            id TEXT PRIMARY KEY,
            owner_user_id TEXT NOT NULL,
            space_id TEXT NOT NULL DEFAULT '',
            bot_id TEXT NOT NULL,
            bot_handle TEXT NOT NULL,
            customer_id TEXT NOT NULL,
            customer_name TEXT NOT NULL DEFAULT '',
            outcome TEXT NOT NULL DEFAULT 'handoff',
            summary TEXT NOT NULL,
            memory_id TEXT,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_embed_auto_reply_events_lookup
            ON embed_auto_reply_events(owner_user_id, space_id, created_at DESC);
        ",
    )?;

    if !super::column_exists(conn, "embed_sessions", "turn_count")? {
        conn.execute(
            "ALTER TABLE embed_sessions ADD COLUMN turn_count INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    if !super::column_exists(conn, "embed_sessions", "last_turn_at")? {
        conn.execute(
            "ALTER TABLE embed_sessions ADD COLUMN last_turn_at INTEGER",
            [],
        )?;
    }
    if !super::column_exists(conn, "embed_sessions", "last_user_preview")? {
        conn.execute(
            "ALTER TABLE embed_sessions ADD COLUMN last_user_preview TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    if !super::column_exists(conn, "embed_sessions", "is_debug")? {
        conn.execute(
            "ALTER TABLE embed_sessions ADD COLUMN is_debug INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    if !super::column_exists(conn, "embed_sessions", "debug_context")? {
        conn.execute(
            "ALTER TABLE embed_sessions ADD COLUMN debug_context TEXT",
            [],
        )?;
    }
    if !super::column_exists(conn, "embed_sessions", "scope_type")? {
        conn.execute(
            "ALTER TABLE embed_sessions ADD COLUMN scope_type TEXT NOT NULL DEFAULT 'entity'",
            [],
        )?;
    }
    if !super::column_exists(conn, "embed_sessions", "entity_type")? {
        conn.execute(
            "ALTER TABLE embed_sessions ADD COLUMN entity_type TEXT NOT NULL DEFAULT 'customer'",
            [],
        )?;
    }
    if !super::column_exists(conn, "embed_sessions", "partition_key")? {
        conn.execute(
            "ALTER TABLE embed_sessions ADD COLUMN partition_key TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }

    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_embed_sessions_customer_peers
            ON embed_sessions(tenant_id, bot_id, customer_id, last_turn_at DESC)",
        [],
    )?;
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_embed_sessions_scope_lookup
            ON embed_sessions(tenant_id, external_user_id, bot_id, scope_type, entity_type, customer_id, partition_key, archived)",
        [],
    )?;

    Ok(())
}

pub fn insert_sso_code(conn: &Connection, code: &NewEmbedSsoCode<'_>) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute(
        "INSERT INTO embed_sso_codes
            (id, code_hash, user_id, owner_user_id, tenant_id, external_user_id,
             display_name, bot_id, bot_handle, expires_at, used, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11)",
        params![
            code.id,
            code.code_hash,
            code.user_id,
            code.owner_user_id,
            code.tenant_id,
            code.external_user_id,
            code.display_name,
            code.bot_id,
            code.bot_handle,
            code.expires_at,
            now
        ],
    )?;
    Ok(())
}

pub fn find_sso_code_by_hash(
    conn: &Connection,
    code_hash: &str,
) -> rusqlite::Result<Option<EmbedSsoCodeRow>> {
    conn.query_row(
        "SELECT id, code_hash, user_id, owner_user_id, tenant_id, external_user_id,
                display_name, bot_id, bot_handle, expires_at, used, created_at
         FROM embed_sso_codes WHERE code_hash = ?1",
        params![code_hash],
        |row| {
            Ok(EmbedSsoCodeRow {
                id: row.get(0)?,
                code_hash: row.get(1)?,
                user_id: row.get(2)?,
                owner_user_id: row.get(3)?,
                tenant_id: row.get(4)?,
                external_user_id: row.get(5)?,
                display_name: row.get(6)?,
                bot_id: row.get(7)?,
                bot_handle: row.get(8)?,
                expires_at: row.get(9)?,
                used: row.get::<_, i64>(10)? != 0,
                created_at: row.get(11)?,
            })
        },
    )
    .optional()
}

/// Atomically consume a single-use SSO code if not yet used and not expired.
pub fn consume_sso_code(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    let now = now_ms();
    let changed = conn.execute(
        "UPDATE embed_sso_codes SET used = 1 WHERE id = ?1 AND used = 0 AND expires_at >= ?2",
        params![id, now],
    )?;
    Ok(changed == 1)
}

const SESSION_COLUMNS: &str = "id, owner_user_id, embed_user_id, tenant_id, external_user_id, \
     customer_id, customer_name, thread_id, channel, bot_id, machine_id, member_root, \
     last_dossier_version, last_context_hash, archived, created_at, updated_at, turn_count, last_turn_at, \
     is_debug, debug_context, scope_type, entity_type, partition_key";

fn map_session_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<EmbedSessionRow> {
    Ok(EmbedSessionRow {
        id: row.get(0)?,
        owner_user_id: row.get(1)?,
        embed_user_id: row.get(2)?,
        tenant_id: row.get(3)?,
        external_user_id: row.get(4)?,
        customer_id: row.get(5)?,
        customer_name: row.get(6)?,
        thread_id: row.get(7)?,
        channel: row.get(8)?,
        bot_id: row.get(9)?,
        machine_id: row.get(10)?,
        member_root: row.get(11)?,
        last_dossier_version: row.get(12)?,
        last_context_hash: row.get(13)?,
        archived: row.get::<_, i64>(14)? != 0,
        created_at: row.get(15)?,
        updated_at: row.get(16)?,
        turn_count: row.get(17)?,
        last_turn_at: row.get(18)?,
        is_debug: row.get::<_, i64>(19)? != 0,
        debug_context: row.get(20)?,
        scope_type: row.get(21)?,
        entity_type: row.get(22)?,
        partition_key: row.get(23)?,
    })
}

pub fn find_session_by_id(
    conn: &Connection,
    session_id: &str,
) -> rusqlite::Result<Option<EmbedSessionRow>> {
    conn.query_row(
        &format!("SELECT {SESSION_COLUMNS} FROM embed_sessions WHERE id = ?1"),
        params![session_id],
        map_session_row,
    )
    .optional()
}

pub fn find_debug_session_for_owner(
    conn: &Connection,
    session_id: &str,
    owner_user_id: &str,
) -> rusqlite::Result<Option<EmbedSessionRow>> {
    conn.query_row(
        &format!(
            "SELECT {SESSION_COLUMNS} FROM embed_sessions
             WHERE id = ?1 AND owner_user_id = ?2 AND is_debug = 1"
        ),
        params![session_id, owner_user_id],
        map_session_row,
    )
    .optional()
}

pub fn find_active_session(
    conn: &Connection,
    tenant_id: &str,
    external_user_id: &str,
    bot_id: &str,
    customer_id: &str,
) -> rusqlite::Result<Option<EmbedSessionRow>> {
    conn.query_row(
        &format!(
            "SELECT {SESSION_COLUMNS} FROM embed_sessions
             WHERE tenant_id = ?1 AND external_user_id = ?2 AND bot_id = ?3
               AND scope_type = 'entity' AND customer_id = ?4 AND archived = 0 AND is_debug = 0
             ORDER BY updated_at DESC, rowid DESC LIMIT 1"
        ),
        params![tenant_id, external_user_id, bot_id, customer_id],
        map_session_row,
    )
    .optional()
}

#[allow(clippy::too_many_arguments)]
pub fn find_active_session_by_scope(
    conn: &Connection,
    tenant_id: &str,
    external_user_id: &str,
    bot_id: &str,
    scope_type: &str,
    entity_type: &str,
    customer_id: &str,
    partition_key: &str,
) -> rusqlite::Result<Option<EmbedSessionRow>> {
    conn.query_row(
        &format!(
            "SELECT {SESSION_COLUMNS} FROM embed_sessions
             WHERE tenant_id = ?1 AND external_user_id = ?2 AND bot_id = ?3
               AND scope_type = ?4 AND entity_type = ?5 AND customer_id = ?6
               AND partition_key = ?7 AND archived = 0 AND is_debug = 0
             ORDER BY updated_at DESC, rowid DESC LIMIT 1"
        ),
        params![
            tenant_id,
            external_user_id,
            bot_id,
            scope_type,
            entity_type,
            customer_id,
            partition_key
        ],
        map_session_row,
    )
    .optional()
}

pub fn find_session_for_member(
    conn: &Connection,
    session_id: &str,
    embed_user_id: &str,
    tenant_id: &str,
) -> rusqlite::Result<Option<EmbedSessionRow>> {
    conn.query_row(
        &format!(
            "SELECT {SESSION_COLUMNS} FROM embed_sessions
             WHERE id = ?1 AND embed_user_id = ?2 AND tenant_id = ?3"
        ),
        params![session_id, embed_user_id, tenant_id],
        map_session_row,
    )
    .optional()
}

pub fn archive_active_sessions(
    conn: &Connection,
    tenant_id: &str,
    external_user_id: &str,
    bot_id: &str,
    customer_id: &str,
) -> rusqlite::Result<usize> {
    let now = now_ms();
    conn.execute(
        "UPDATE embed_sessions SET archived = 1, updated_at = ?1
         WHERE tenant_id = ?2 AND external_user_id = ?3 AND bot_id = ?4
           AND scope_type = 'entity' AND customer_id = ?5 AND archived = 0 AND is_debug = 0",
        params![now, tenant_id, external_user_id, bot_id, customer_id],
    )
}

#[allow(clippy::too_many_arguments)]
pub fn archive_active_sessions_by_scope(
    conn: &Connection,
    tenant_id: &str,
    external_user_id: &str,
    bot_id: &str,
    scope_type: &str,
    entity_type: &str,
    customer_id: &str,
    partition_key: &str,
) -> rusqlite::Result<usize> {
    let now = now_ms();
    conn.execute(
        "UPDATE embed_sessions SET archived = 1, updated_at = ?1
         WHERE tenant_id = ?2 AND external_user_id = ?3 AND bot_id = ?4
           AND scope_type = ?5 AND entity_type = ?6 AND customer_id = ?7
           AND partition_key = ?8 AND archived = 0 AND is_debug = 0",
        params![
            now,
            tenant_id,
            external_user_id,
            bot_id,
            scope_type,
            entity_type,
            customer_id,
            partition_key
        ],
    )
}

#[allow(clippy::too_many_arguments)]
fn insert_embed_session_inner(
    conn: &Connection,
    session: &NewEmbedSession<'_>,
    is_debug: bool,
    debug_context: Option<&str>,
    scope_type: &str,
    entity_type: &str,
    partition_key: &str,
) -> rusqlite::Result<EmbedSessionRow> {
    let now = now_ms();
    conn.execute(
        "INSERT INTO embed_sessions
            (id, owner_user_id, embed_user_id, tenant_id, external_user_id,
             customer_id, customer_name, thread_id, channel, bot_id, machine_id,
             member_root, last_dossier_version, last_context_hash, archived,
             is_debug, debug_context, scope_type, entity_type, partition_key,
             created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, -1, '', 0, ?13, ?14, ?15, ?16, ?17, ?18, ?18)",
        params![
            session.id,
            session.owner_user_id,
            session.embed_user_id,
            session.tenant_id,
            session.external_user_id,
            session.customer_id,
            session.customer_name,
            session.thread_id,
            session.channel,
            session.bot_id,
            session.machine_id,
            session.member_root,
            is_debug as i64,
            debug_context,
            scope_type,
            entity_type,
            partition_key,
            now
        ],
    )?;
    Ok(EmbedSessionRow {
        id: session.id.to_string(),
        owner_user_id: session.owner_user_id.to_string(),
        embed_user_id: session.embed_user_id.to_string(),
        tenant_id: session.tenant_id.to_string(),
        external_user_id: session.external_user_id.to_string(),
        customer_id: session.customer_id.to_string(),
        customer_name: session.customer_name.to_string(),
        thread_id: session.thread_id.map(str::to_string),
        channel: session.channel.map(str::to_string),
        bot_id: session.bot_id.to_string(),
        machine_id: session.machine_id.to_string(),
        member_root: session.member_root.to_string(),
        last_dossier_version: -1,
        last_context_hash: String::new(),
        archived: false,
        created_at: now,
        updated_at: now,
        turn_count: 0,
        last_turn_at: None,
        is_debug,
        debug_context: debug_context.map(str::to_string),
        scope_type: scope_type.to_string(),
        entity_type: entity_type.to_string(),
        partition_key: partition_key.to_string(),
    })
}

pub fn insert_embed_session(
    conn: &Connection,
    session: &NewEmbedSession<'_>,
) -> rusqlite::Result<EmbedSessionRow> {
    insert_embed_session_inner(conn, session, false, None, "entity", "customer", "")
}

pub fn insert_scoped_embed_session(
    conn: &Connection,
    session: &NewEmbedSession<'_>,
    scope_type: &str,
    entity_type: &str,
    partition_key: &str,
) -> rusqlite::Result<EmbedSessionRow> {
    insert_embed_session_inner(
        conn,
        session,
        false,
        None,
        scope_type,
        entity_type,
        partition_key,
    )
}

pub fn insert_debug_embed_session(
    conn: &Connection,
    session: &NewEmbedSession<'_>,
    debug_context: Option<&str>,
) -> rusqlite::Result<EmbedSessionRow> {
    insert_embed_session_inner(conn, session, true, debug_context, "entity", "customer", "")
}

pub fn update_session_context(
    conn: &Connection,
    session_id: &str,
    customer_name: Option<&str>,
    thread_id: Option<&str>,
    channel: Option<&str>,
) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute(
        "UPDATE embed_sessions
         SET customer_name = COALESCE(?1, customer_name),
             thread_id = COALESCE(?2, thread_id),
             channel = COALESCE(?3, channel),
             updated_at = ?4
         WHERE id = ?5",
        params![customer_name, thread_id, channel, now, session_id],
    )?;
    Ok(())
}

pub fn update_session_sync_state(
    conn: &Connection,
    session_id: &str,
    dossier_version: i64,
    context_hash: &str,
) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute(
        "UPDATE embed_sessions
         SET last_dossier_version = ?1, last_context_hash = ?2, updated_at = ?3
         WHERE id = ?4",
        params![dossier_version, context_hash, now, session_id],
    )?;
    Ok(())
}

pub fn record_embed_turn(conn: &Connection, session_id: &str) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute(
        "UPDATE embed_sessions
         SET turn_count = turn_count + 1, last_turn_at = ?1, updated_at = ?1
         WHERE id = ?2",
        params![now, session_id],
    )?;
    Ok(())
}

fn compact_preview(raw: &str, max_chars: usize) -> String {
    let mut normalized = String::new();
    for piece in raw.split_whitespace() {
        if !normalized.is_empty() {
            normalized.push(' ');
        }
        normalized.push_str(piece);
    }
    let mut chars = normalized.chars();
    let taken: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() && max_chars > 1 {
        let mut out: String = taken.chars().take(max_chars - 1).collect();
        out.push('…');
        out
    } else {
        taken
    }
}

pub fn record_embed_turn_with_preview(
    conn: &Connection,
    session_id: &str,
    user_text: &str,
) -> rusqlite::Result<()> {
    let now = now_ms();
    let preview = compact_preview(user_text, 160);
    conn.execute(
        "UPDATE embed_sessions
         SET turn_count = turn_count + 1,
             last_turn_at = ?1,
             last_user_preview = ?2,
             updated_at = ?1
         WHERE id = ?3",
        params![now, preview, session_id],
    )?;
    Ok(())
}

#[derive(Debug, Clone)]
pub struct PeerSessionSummaryRow {
    pub session_id: String,
    pub external_user_id: String,
    pub display_name: String,
    pub status: String,
    pub turn_count: i64,
    pub last_turn_at: Option<i64>,
    pub last_user_preview: Option<String>,
}

/// List colleague sessions for the exact same `(tenant_id, bot_id, customer_id)` excluding the
/// caller (`external_user_id != exclude_external_user_id`), only including sessions with real
/// conversation turns (`turn_count > 0`), ordered by `last_turn_at DESC`.
/// Uses a single indexed query (no N+1).
pub fn list_peer_sessions(
    conn: &Connection,
    tenant_id: &str,
    bot_id: &str,
    customer_id: &str,
    exclude_external_user_id: &str,
    limit: usize,
) -> rusqlite::Result<Vec<PeerSessionSummaryRow>> {
    let mut stmt = conn.prepare(
        "SELECT
            e.id,
            e.external_user_id,
            COALESCE(NULLIF(TRIM(u.display_name), ''), e.external_user_id) AS display_name,
            COALESCE(a.status, 'disconnected') AS status,
            e.turn_count,
            e.last_turn_at,
            COALESCE(
                NULLIF(TRIM(e.last_user_preview), ''),
                (
                    SELECT json_extract(ev.event_json, '$.text')
                    FROM agent_session_events ev
                    WHERE ev.session_id = e.id
                      AND json_extract(ev.event_json, '$.type') = 'user_message'
                    ORDER BY ev.seq DESC
                    LIMIT 1
                )
            ) AS last_user_preview
         FROM embed_sessions e
         LEFT JOIN users u ON u.id = e.embed_user_id
         LEFT JOIN agent_sessions a ON a.id = e.id
         WHERE e.tenant_id = ?1
           AND e.bot_id = ?2
           AND e.scope_type = 'entity'
           AND e.customer_id = ?3
           AND e.external_user_id != ?4
           AND e.turn_count > 0
           AND e.is_debug = 0
         ORDER BY COALESCE(e.last_turn_at, e.updated_at) DESC, e.updated_at DESC, e.rowid DESC
         LIMIT ?5",
    )?;
    let rows = stmt.query_map(
        params![
            tenant_id,
            bot_id,
            customer_id,
            exclude_external_user_id,
            limit as i64
        ],
        |row| {
            let raw_preview: Option<String> = row.get(6)?;
            let last_user_preview = raw_preview
                .map(|s| compact_preview(&s, 160))
                .filter(|s| !s.is_empty());
            Ok(PeerSessionSummaryRow {
                session_id: row.get(0)?,
                external_user_id: row.get(1)?,
                display_name: row.get(2)?,
                status: row.get(3)?,
                turn_count: row.get(4)?,
                last_turn_at: row.get(5)?,
                last_user_preview,
            })
        },
    )?;
    rows.collect()
}

// --- Active context binding & revocation guardrails ----------------------------------------

pub fn set_active_context(
    conn: &Connection,
    embed_user_id: &str,
    tenant_id: &str,
    bot_id: &str,
    session_id: &str,
    customer_id: &str,
) -> rusqlite::Result<()> {
    let now = now_ms();
    conn.execute(
        "INSERT INTO embed_active_contexts
            (embed_user_id, tenant_id, bot_id, active_session_id, active_customer_id, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(embed_user_id, tenant_id, bot_id) DO UPDATE SET
            active_session_id = excluded.active_session_id,
            active_customer_id = excluded.active_customer_id,
            updated_at = excluded.updated_at",
        params![embed_user_id, tenant_id, bot_id, session_id, customer_id, now],
    )?;
    Ok(())
}

/// Verify that `(session_id, customer_id)` is live (`archived == 0`) and is STILL the
/// salesperson's currently bound active context for `(embed_user_id, tenant_id, bot_id)`.
pub fn verify_active_customer_binding(
    conn: &Connection,
    embed_user_id: &str,
    tenant_id: &str,
    bot_id: &str,
    session_id: &str,
    customer_id: &str,
) -> rusqlite::Result<bool> {
    let Some(session) = find_session_by_id(conn, session_id)? else {
        return Ok(false);
    };
    if session.archived
        || session.embed_user_id != embed_user_id
        || session.tenant_id != tenant_id
        || session.bot_id != bot_id
        || session.customer_id != customer_id
    {
        return Ok(false);
    }
    if session.is_debug {
        return Ok(true);
    }
    if session.scope_type == "workspace" {
        return Ok(customer_id.is_empty());
    }
    let active: Option<(String, String)> = conn
        .query_row(
            "SELECT active_session_id, active_customer_id
             FROM embed_active_contexts
             WHERE embed_user_id = ?1 AND tenant_id = ?2 AND bot_id = ?3",
            params![embed_user_id, tenant_id, bot_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    match active {
        Some((active_sid, active_cid)) => Ok(active_sid == session_id && active_cid == customer_id),
        None => Ok(false),
    }
}

/// Whether `(tenant_id, external_user_id)` was revoked for `customer_id` more recently than
/// their latest SSO mint.
pub fn is_customer_revoked(
    conn: &Connection,
    tenant_id: &str,
    external_user_id: &str,
    customer_id: &str,
) -> rusqlite::Result<bool> {
    let revoked_at: Option<i64> = conn
        .query_row(
            "SELECT revoked_at FROM embed_customer_revocations
             WHERE tenant_id = ?1 AND external_user_id = ?2 AND customer_id = ?3",
            params![tenant_id, external_user_id, customer_id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(revoked_at) = revoked_at else {
        return Ok(false);
    };
    let latest_sso: i64 = conn.query_row(
        "SELECT COALESCE(MAX(created_at), 0) FROM embed_sso_codes
         WHERE tenant_id = ?1 AND external_user_id = ?2",
        params![tenant_id, external_user_id],
        |r| r.get(0),
    )?;
    Ok(latest_sso <= revoked_at)
}

/// Revoke a salesperson's access to `customer_id`: archives all active `embed_sessions` for
/// `(tenant_id, external_user_id, customer_id)`, clears matching `embed_active_contexts`, and
/// records the revocation timestamp.
pub fn revoke_customer_access(
    conn: &Connection,
    tenant_id: &str,
    external_user_id: &str,
    customer_id: &str,
) -> rusqlite::Result<usize> {
    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    let archived = tx.execute(
        "UPDATE embed_sessions SET archived = 1, updated_at = ?1
         WHERE tenant_id = ?2 AND external_user_id = ?3 AND customer_id = ?4
           AND scope_type = 'entity' AND archived = 0 AND is_debug = 0",
        params![now, tenant_id, external_user_id, customer_id],
    )?;
    let provider_id = format!("{tenant_id}:{external_user_id}");
    tx.execute(
        "DELETE FROM embed_active_contexts
         WHERE tenant_id = ?1 AND active_customer_id = ?2
           AND (
             embed_user_id IN (SELECT id FROM users WHERE provider = 'embed' AND provider_id = ?3)
             OR active_session_id IN (
               SELECT id FROM embed_sessions
               WHERE tenant_id = ?1 AND external_user_id = ?4 AND customer_id = ?2
             )
           )",
        params![tenant_id, customer_id, provider_id, external_user_id],
    )?;
    tx.execute(
        "INSERT INTO embed_customer_revocations (tenant_id, external_user_id, customer_id, revoked_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(tenant_id, external_user_id, customer_id) DO UPDATE SET
            revoked_at = excluded.revoked_at",
        params![tenant_id, external_user_id, customer_id, now],
    )?;
    tx.commit()?;
    Ok(archived)
}

// --- Consult whitelist ---------------------------------------------------------------------

pub fn list_consult_whitelist(
    conn: &Connection,
    owner_user_id: &str,
    space_id: Option<&str>,
) -> rusqlite::Result<Vec<(String, bool)>> {
    let sid = space_id.map(str::trim).unwrap_or("");
    let mut stmt = conn.prepare(
        "SELECT target_bot_id, enabled FROM embed_consult_whitelist
         WHERE owner_user_id = ?1 AND space_id = ?2",
    )?;
    let rows = stmt.query_map(params![owner_user_id, sid], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? != 0))
    })?;
    rows.collect()
}

pub fn replace_consult_whitelist(
    conn: &Connection,
    owner_user_id: &str,
    space_id: Option<&str>,
    entries: &[(String, bool)],
) -> rusqlite::Result<()> {
    let sid = space_id.map(str::trim).unwrap_or("");
    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "DELETE FROM embed_consult_whitelist WHERE owner_user_id = ?1 AND space_id = ?2",
        params![owner_user_id, sid],
    )?;
    for (bot_id, enabled) in entries {
        tx.execute(
            "INSERT INTO embed_consult_whitelist (owner_user_id, space_id, target_bot_id, enabled, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![owner_user_id, sid, bot_id, *enabled as i64, now],
        )?;
    }
    tx.commit()
}

// --- Consultations -------------------------------------------------------------------------

const CONSULT_COLUMNS: &str = "id, owner_user_id, space_id, session_id, tenant_id, external_user_id, \
     display_name, customer_id, customer_name, mother_bot_id, target_bot_id, target_bot_handle, \
     question_message_id, reply_message_id, question_text, reply_text, status, created_at, replied_at";

fn map_consult_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<EmbedConsultationRow> {
    Ok(EmbedConsultationRow {
        id: r.get(0)?,
        owner_user_id: r.get(1)?,
        space_id: r.get(2)?,
        session_id: r.get(3)?,
        tenant_id: r.get(4)?,
        external_user_id: r.get(5)?,
        display_name: r.get(6)?,
        customer_id: r.get(7)?,
        customer_name: r.get(8)?,
        mother_bot_id: r.get(9)?,
        target_bot_id: r.get(10)?,
        target_bot_handle: r.get(11)?,
        question_message_id: r.get(12)?,
        reply_message_id: r.get(13)?,
        question_text: r.get(14)?,
        reply_text: r.get(15)?,
        status: r.get(16)?,
        created_at: r.get(17)?,
        replied_at: r.get(18)?,
    })
}

pub fn insert_consultation(
    conn: &Connection,
    c: &NewEmbedConsultation<'_>,
) -> rusqlite::Result<EmbedConsultationRow> {
    let now = now_ms();
    conn.execute(
        "INSERT INTO embed_consultations
            (id, owner_user_id, space_id, session_id, tenant_id, external_user_id, display_name,
             customer_id, customer_name, mother_bot_id, target_bot_id, target_bot_handle,
             question_message_id, reply_message_id, question_text, reply_text, status, created_at, replied_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, NULL, ?14, NULL, 'pending', ?15, NULL)",
        params![
            c.id,
            c.owner_user_id,
            c.space_id,
            c.session_id,
            c.tenant_id,
            c.external_user_id,
            c.display_name,
            c.customer_id,
            c.customer_name,
            c.mother_bot_id,
            c.target_bot_id,
            c.target_bot_handle,
            c.question_message_id,
            c.question_text,
            now
        ],
    )?;
    Ok(EmbedConsultationRow {
        id: c.id.to_string(),
        owner_user_id: c.owner_user_id.to_string(),
        space_id: c.space_id.map(str::to_string),
        session_id: c.session_id.to_string(),
        tenant_id: c.tenant_id.to_string(),
        external_user_id: c.external_user_id.to_string(),
        display_name: c.display_name.to_string(),
        customer_id: c.customer_id.to_string(),
        customer_name: c.customer_name.to_string(),
        mother_bot_id: c.mother_bot_id.to_string(),
        target_bot_id: c.target_bot_id.to_string(),
        target_bot_handle: c.target_bot_handle.to_string(),
        question_message_id: c.question_message_id.to_string(),
        reply_message_id: None,
        question_text: c.question_text.to_string(),
        reply_text: None,
        status: "pending".to_string(),
        created_at: now,
        replied_at: None,
    })
}

pub fn find_consultation(
    conn: &Connection,
    consult_id: &str,
) -> rusqlite::Result<Option<EmbedConsultationRow>> {
    conn.query_row(
        &format!("SELECT {CONSULT_COLUMNS} FROM embed_consultations WHERE id = ?1"),
        params![consult_id],
        map_consult_row,
    )
    .optional()
}

pub fn find_consultation_by_question_msg_id(
    conn: &Connection,
    question_message_id: &str,
) -> rusqlite::Result<Option<EmbedConsultationRow>> {
    conn.query_row(
        &format!(
            "SELECT {CONSULT_COLUMNS} FROM embed_consultations WHERE question_message_id = ?1"
        ),
        params![question_message_id],
        map_consult_row,
    )
    .optional()
}

pub fn list_consultations_for_session(
    conn: &Connection,
    session_id: &str,
) -> rusqlite::Result<Vec<EmbedConsultationRow>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {CONSULT_COLUMNS} FROM embed_consultations
         WHERE session_id = ?1 ORDER BY created_at DESC, rowid DESC"
    ))?;
    let rows = stmt.query_map(params![session_id], map_consult_row)?;
    rows.collect()
}

// --- Gap actions ---------------------------------------------------------------------------

pub fn insert_gap_action(
    conn: &Connection,
    owner_user_id: &str,
    space_id: Option<&str>,
    fingerprint: &str,
    action_type: &str,
    target_ref: &str,
    summary: &str,
) -> rusqlite::Result<EmbedGapActionRow> {
    let id = uuid::Uuid::new_v4().to_string();
    let sid = space_id.map(str::trim).unwrap_or("");
    let now = now_ms();
    conn.execute(
        "INSERT INTO embed_gap_actions
            (id, owner_user_id, space_id, fingerprint, action_type, target_ref, summary, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![id, owner_user_id, sid, fingerprint, action_type, target_ref, summary, now],
    )?;
    Ok(EmbedGapActionRow {
        id,
        action_type: action_type.to_string(),
        target_ref: target_ref.to_string(),
        summary: summary.to_string(),
        created_at: now,
    })
}

pub fn list_gap_actions_by_fingerprint(
    conn: &Connection,
    owner_user_id: &str,
    space_id: Option<&str>,
) -> rusqlite::Result<std::collections::HashMap<String, Vec<EmbedGapActionRow>>> {
    let mut map: std::collections::HashMap<String, Vec<EmbedGapActionRow>> =
        std::collections::HashMap::new();
    let sid = space_id.map(str::trim).filter(|s| !s.is_empty());
    let mut stmt = match sid {
        Some(_) => conn.prepare(
            "SELECT fingerprint, id, action_type, target_ref, summary, created_at
             FROM embed_gap_actions
             WHERE owner_user_id = ?1 AND (space_id = ?2 OR space_id = '')
             ORDER BY created_at DESC, rowid DESC",
        )?,
        None => conn.prepare(
            "SELECT fingerprint, id, action_type, target_ref, summary, created_at
             FROM embed_gap_actions
             WHERE owner_user_id = ?1
             ORDER BY created_at DESC, rowid DESC",
        )?,
    };
    let rows = match sid {
        Some(s) => stmt
            .query_map(params![owner_user_id, s], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    EmbedGapActionRow {
                        id: r.get(1)?,
                        action_type: r.get(2)?,
                        target_ref: r.get(3)?,
                        summary: r.get(4)?,
                        created_at: r.get(5)?,
                    },
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?,
        None => stmt
            .query_map(params![owner_user_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    EmbedGapActionRow {
                        id: r.get(1)?,
                        action_type: r.get(2)?,
                        target_ref: r.get(3)?,
                        summary: r.get(4)?,
                        created_at: r.get(5)?,
                    },
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?,
    };
    for (fp, row) in rows {
        map.entry(fp).or_default().push(row);
    }
    Ok(map)
}

// --- Auto-reply handoff events -------------------------------------------------------------

pub fn insert_auto_reply_event(
    conn: &Connection,
    ev: &NewEmbedAutoReplyEvent<'_>,
) -> rusqlite::Result<EmbedAutoReplyEventRow> {
    let id = uuid::Uuid::new_v4().to_string();
    let sid = ev.space_id.map(str::trim).unwrap_or("");
    let now = now_ms();
    conn.execute(
        "INSERT INTO embed_auto_reply_events
            (id, owner_user_id, space_id, bot_id, bot_handle, customer_id, customer_name,
             outcome, summary, memory_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            id,
            ev.owner_user_id,
            sid,
            ev.bot_id,
            ev.bot_handle,
            ev.customer_id,
            ev.customer_name,
            ev.outcome,
            ev.summary,
            ev.memory_id,
            now
        ],
    )?;
    Ok(EmbedAutoReplyEventRow {
        id,
        owner_user_id: ev.owner_user_id.to_string(),
        space_id: sid.to_string(),
        bot_id: ev.bot_id.to_string(),
        bot_handle: ev.bot_handle.to_string(),
        customer_id: ev.customer_id.to_string(),
        customer_name: ev.customer_name.to_string(),
        outcome: ev.outcome.to_string(),
        summary: ev.summary.to_string(),
        memory_id: ev.memory_id.map(str::to_string),
        created_at: now,
    })
}

pub fn list_auto_reply_events(
    conn: &Connection,
    owner_user_id: &str,
    space_id: Option<&str>,
) -> rusqlite::Result<Vec<EmbedAutoReplyEventRow>> {
    let sid = space_id.map(str::trim).filter(|s| !s.is_empty());
    let map_row = |r: &rusqlite::Row<'_>| {
        Ok(EmbedAutoReplyEventRow {
            id: r.get(0)?,
            owner_user_id: r.get(1)?,
            space_id: r.get(2)?,
            bot_id: r.get(3)?,
            bot_handle: r.get(4)?,
            customer_id: r.get(5)?,
            customer_name: r.get(6)?,
            outcome: r.get(7)?,
            summary: r.get(8)?,
            memory_id: r.get(9)?,
            created_at: r.get(10)?,
        })
    };
    match sid {
        Some(s) => {
            let mut stmt = conn.prepare(
                "SELECT id, owner_user_id, space_id, bot_id, bot_handle, customer_id,
                        customer_name, outcome, summary, memory_id, created_at
                 FROM embed_auto_reply_events
                 WHERE owner_user_id = ?1 AND space_id = ?2
                 ORDER BY created_at DESC, rowid DESC",
            )?;
            let rows = stmt.query_map(params![owner_user_id, s], map_row)?;
            rows.collect()
        }
        None => {
            let mut stmt = conn.prepare(
                "SELECT id, owner_user_id, space_id, bot_id, bot_handle, customer_id,
                        customer_name, outcome, summary, memory_id, created_at
                 FROM embed_auto_reply_events
                 WHERE owner_user_id = ?1
                 ORDER BY created_at DESC, rowid DESC",
            )?;
            let rows = stmt.query_map(params![owner_user_id], map_row)?;
            rows.collect()
        }
    }
}

// --- Workspace history & daily runs --------------------------------------------------------

const WORKSPACE_RUN_COLUMNS: &str = "id, owner_user_id, tenant_id, external_user_id, bot_id, \
     session_id, kind, business_date, status, summary_text, watermark_at, created_at, updated_at";

fn map_workspace_run_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<EmbedWorkspaceRunRow> {
    Ok(EmbedWorkspaceRunRow {
        id: r.get(0)?,
        owner_user_id: r.get(1)?,
        tenant_id: r.get(2)?,
        external_user_id: r.get(3)?,
        bot_id: r.get(4)?,
        session_id: r.get(5)?,
        kind: r.get(6)?,
        business_date: r.get(7)?,
        status: r.get(8)?,
        summary_text: r.get(9)?,
        watermark_at: r.get(10)?,
        created_at: r.get(11)?,
        updated_at: r.get(12)?,
    })
}

pub fn list_workspace_history(
    conn: &Connection,
    tenant_id: &str,
    external_user_id: &str,
    bot_id: &str,
    limit: usize,
) -> rusqlite::Result<Vec<EmbedWorkspaceHistoryRow>> {
    let mut stmt = conn.prepare(
        "SELECT
            e.id,
            e.partition_key,
            COALESCE(NULLIF(TRIM(a.title), ''), e.partition_key) AS title,
            mr.status AS morning_status,
            er.status AS evening_status,
            COALESCE(er.watermark_at, mr.watermark_at) AS watermark_at,
            e.turn_count,
            e.created_at,
            e.updated_at
         FROM embed_sessions e
         LEFT JOIN agent_sessions a ON a.id = e.id
         LEFT JOIN embed_workspace_runs mr
             ON mr.tenant_id = e.tenant_id
            AND mr.external_user_id = e.external_user_id
            AND mr.bot_id = e.bot_id
            AND mr.business_date = e.partition_key
            AND mr.kind = 'morning_briefing'
         LEFT JOIN embed_workspace_runs er
             ON er.tenant_id = e.tenant_id
            AND er.external_user_id = e.external_user_id
            AND er.bot_id = e.bot_id
            AND er.business_date = e.partition_key
            AND er.kind = 'evening_summary'
         WHERE e.tenant_id = ?1
           AND e.external_user_id = ?2
           AND e.bot_id = ?3
           AND e.scope_type = 'workspace'
           AND e.archived = 0
           AND e.is_debug = 0
         ORDER BY e.partition_key DESC, e.updated_at DESC, e.rowid DESC
         LIMIT ?4",
    )?;
    let rows = stmt.query_map(
        params![tenant_id, external_user_id, bot_id, limit as i64],
        |r| {
            let morning_status: Option<String> = r.get(3)?;
            let evening_status: Option<String> = r.get(4)?;
            let has_morning_briefing = morning_status
                .as_deref()
                .is_some_and(|s| s != "failed" && s != "fallback");
            let has_evening_summary = evening_status
                .as_deref()
                .is_some_and(|s| s != "failed" && s != "fallback");
            Ok(EmbedWorkspaceHistoryRow {
                session_id: r.get(0)?,
                partition_key: r.get(1)?,
                title: r.get(2)?,
                has_morning_briefing,
                has_evening_summary,
                morning_status,
                evening_status,
                watermark_at: r.get(5)?,
                turn_count: r.get(6)?,
                created_at: r.get(7)?,
                updated_at: r.get(8)?,
            })
        },
    )?;
    rows.collect()
}

pub fn claim_workspace_run(
    conn: &Connection,
    run: &NewWorkspaceRun<'_>,
    allow_retry_failed: bool,
) -> rusqlite::Result<(EmbedWorkspaceRunRow, bool)> {
    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    let inserted = tx.execute(
        "INSERT OR IGNORE INTO embed_workspace_runs
            (id, owner_user_id, tenant_id, external_user_id, bot_id, session_id,
             kind, business_date, status, summary_text, watermark_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
        params![
            run.id,
            run.owner_user_id,
            run.tenant_id,
            run.external_user_id,
            run.bot_id,
            run.session_id,
            run.kind,
            run.business_date,
            run.status,
            run.summary_text,
            run.watermark_at,
            now
        ],
    )?;

    if inserted == 1 {
        tx.commit()?;
        return Ok((
            EmbedWorkspaceRunRow {
                id: run.id.to_string(),
                owner_user_id: run.owner_user_id.to_string(),
                tenant_id: run.tenant_id.to_string(),
                external_user_id: run.external_user_id.to_string(),
                bot_id: run.bot_id.to_string(),
                session_id: run.session_id.to_string(),
                kind: run.kind.to_string(),
                business_date: run.business_date.to_string(),
                status: run.status.to_string(),
                summary_text: run.summary_text.to_string(),
                watermark_at: run.watermark_at.map(str::to_string),
                created_at: now,
                updated_at: now,
            },
            true,
        ));
    }

    let mut existing = tx.query_row(
        &format!(
            "SELECT {WORKSPACE_RUN_COLUMNS} FROM embed_workspace_runs
             WHERE tenant_id = ?1 AND external_user_id = ?2 AND bot_id = ?3
               AND kind = ?4 AND business_date = ?5"
        ),
        params![
            run.tenant_id,
            run.external_user_id,
            run.bot_id,
            run.kind,
            run.business_date
        ],
        map_workspace_run_row,
    )?;

    if allow_retry_failed && (existing.status == "failed" || existing.status == "fallback") {
        let updated = tx.execute(
            "UPDATE embed_workspace_runs
             SET session_id = ?1, status = ?2, summary_text = ?3,
                 watermark_at = COALESCE(?4, watermark_at), updated_at = ?5
             WHERE id = ?6 AND status IN ('failed', 'fallback')",
            params![
                run.session_id,
                run.status,
                run.summary_text,
                run.watermark_at,
                now,
                existing.id
            ],
        )?;
        if updated == 1 {
            existing.session_id = run.session_id.to_string();
            existing.status = run.status.to_string();
            existing.summary_text = run.summary_text.to_string();
            if let Some(wm) = run.watermark_at {
                existing.watermark_at = Some(wm.to_string());
            }
            existing.updated_at = now;
            tx.commit()?;
            return Ok((existing, true));
        }
    }

    tx.commit()?;
    Ok((existing, false))
}

pub fn update_workspace_run_status(
    conn: &Connection,
    run_id: &str,
    status: &str,
    summary_text: Option<&str>,
    watermark_at: Option<&str>,
) -> rusqlite::Result<Option<EmbedWorkspaceRunRow>> {
    let now = now_ms();
    let changed = conn.execute(
        "UPDATE embed_workspace_runs
         SET status = ?1,
             summary_text = COALESCE(?2, summary_text),
             watermark_at = COALESCE(?3, watermark_at),
             updated_at = ?4
         WHERE id = ?5",
        params![status, summary_text, watermark_at, now, run_id],
    )?;
    if changed == 0 {
        return Ok(None);
    }
    conn.query_row(
        &format!("SELECT {WORKSPACE_RUN_COLUMNS} FROM embed_workspace_runs WHERE id = ?1"),
        params![run_id],
        map_workspace_run_row,
    )
    .optional()
}

pub fn list_workspace_runs_for_date(
    conn: &Connection,
    tenant_id: &str,
    external_user_id: &str,
    bot_id: &str,
    business_date: &str,
) -> rusqlite::Result<Vec<EmbedWorkspaceRunRow>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {WORKSPACE_RUN_COLUMNS} FROM embed_workspace_runs
         WHERE tenant_id = ?1 AND external_user_id = ?2 AND bot_id = ?3
           AND business_date = ?4
         ORDER BY created_at ASC, rowid ASC"
    ))?;
    let rows = stmt.query_map(
        params![tenant_id, external_user_id, bot_id, business_date],
        map_workspace_run_row,
    )?;
    rows.collect()
}

pub fn find_latest_prior_workspace_run(
    conn: &Connection,
    tenant_id: &str,
    external_user_id: &str,
    bot_id: &str,
    before_business_date: &str,
) -> rusqlite::Result<Option<EmbedWorkspaceRunRow>> {
    conn.query_row(
        &format!(
            "SELECT {WORKSPACE_RUN_COLUMNS} FROM embed_workspace_runs
             WHERE tenant_id = ?1 AND external_user_id = ?2 AND bot_id = ?3
               AND business_date < ?4
               AND status NOT IN ('failed', 'fallback')
               AND (watermark_at IS NOT NULL OR TRIM(summary_text) != '')
             ORDER BY business_date DESC,
                      CASE WHEN watermark_at IS NOT NULL THEN 0 ELSE 1 END ASC,
                      CASE WHEN kind = 'evening_summary' THEN 0 ELSE 1 END ASC,
                      updated_at DESC, rowid DESC
             LIMIT 1"
        ),
        params![tenant_id, external_user_id, bot_id, before_business_date],
        map_workspace_run_row,
    )
    .optional()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup_minimal_schema() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE users (id TEXT PRIMARY KEY, display_name TEXT NOT NULL DEFAULT '');
             CREATE TABLE agent_sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'disconnected');
             CREATE TABLE terminal_bots (id TEXT PRIMARY KEY);
             INSERT INTO users (id, display_name) VALUES ('owner-1', 'Owner'), ('member-u1', 'Member One');",
        )
        .unwrap();
        init_schema(&conn).unwrap();
        conn
    }

    #[test]
    fn init_schema_idempotently_migrates_legacy_embed_sessions_with_is_debug() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE users (id TEXT PRIMARY KEY);
             CREATE TABLE agent_sessions (id TEXT PRIMARY KEY);
             CREATE TABLE terminal_bots (id TEXT PRIMARY KEY);
             CREATE TABLE embed_sessions (
                id TEXT PRIMARY KEY,
                owner_user_id TEXT NOT NULL,
                embed_user_id TEXT NOT NULL,
                tenant_id TEXT NOT NULL,
                external_user_id TEXT NOT NULL,
                customer_id TEXT NOT NULL,
                customer_name TEXT NOT NULL DEFAULT '',
                thread_id TEXT,
                channel TEXT,
                bot_id TEXT NOT NULL,
                machine_id TEXT NOT NULL,
                member_root TEXT NOT NULL,
                last_dossier_version INTEGER NOT NULL DEFAULT -1,
                last_context_hash TEXT NOT NULL DEFAULT '',
                archived INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
             );
             INSERT INTO embed_sessions
                (id, owner_user_id, embed_user_id, tenant_id, external_user_id,
                 customer_id, bot_id, machine_id, member_root, created_at, updated_at)
             VALUES ('legacy-1', 'u1', 'u2', 't1', 'mary', 'c1', 'b1', 'm1', '/root', 1, 1);",
        )
        .unwrap();

        // Calling init_schema twice must succeed idempotently and default legacy rows to entity/customer/empty partition.
        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let row = find_session_by_id(&conn, "legacy-1").unwrap().unwrap();
        assert!(!row.is_debug);
        assert!(row.debug_context.is_none());
        assert_eq!(row.scope_type, "entity");
        assert_eq!(row.entity_type, "customer");
        assert_eq!(row.partition_key, "");
    }

    #[test]
    fn scope_lookup_isolation_and_workspace_coexistence_with_entity_sessions() {
        let conn = setup_minimal_schema();
        conn.execute_batch(
            "INSERT INTO agent_sessions (id, title) VALUES ('sess-ent', 'Entity Cust A'), ('sess-ws-1', 'Workspace 2026-12-25'), ('sess-ws-2', 'Workspace 2026-12-26');",
        )
        .unwrap();

        let ent = insert_scoped_embed_session(
            &conn,
            &NewEmbedSession {
                id: "sess-ent",
                owner_user_id: "owner-1",
                embed_user_id: "member-u1",
                tenant_id: "t1",
                external_user_id: "ext-1",
                customer_id: "cust-a",
                customer_name: "Acme",
                thread_id: None,
                channel: None,
                bot_id: "bot-1",
                machine_id: "m1",
                member_root: "/root/t1/ext-1",
            },
            "entity",
            "customer",
            "",
        )
        .unwrap();
        set_active_context(&conn, "member-u1", "t1", "bot-1", &ent.id, "cust-a").unwrap();

        let ws1 = insert_scoped_embed_session(
            &conn,
            &NewEmbedSession {
                id: "sess-ws-1",
                owner_user_id: "owner-1",
                embed_user_id: "member-u1",
                tenant_id: "t1",
                external_user_id: "ext-1",
                customer_id: "",
                customer_name: "",
                thread_id: None,
                channel: None,
                bot_id: "bot-1",
                machine_id: "m1",
                member_root: "/root/t1/ext-1",
            },
            "workspace",
            "workspace",
            "2026-12-25",
        )
        .unwrap();

        let ws2 = insert_scoped_embed_session(
            &conn,
            &NewEmbedSession {
                id: "sess-ws-2",
                owner_user_id: "owner-1",
                embed_user_id: "member-u1",
                tenant_id: "t1",
                external_user_id: "ext-1",
                customer_id: "",
                customer_name: "",
                thread_id: None,
                channel: None,
                bot_id: "bot-1",
                machine_id: "m1",
                member_root: "/root/t1/ext-1",
            },
            "workspace",
            "workspace",
            "2026-12-26",
        )
        .unwrap();

        assert_eq!(
            find_active_session_by_scope(&conn, "t1", "ext-1", "bot-1", "entity", "customer", "cust-a", "")
                .unwrap()
                .unwrap()
                .id,
            ent.id
        );
        assert_eq!(
            find_active_session_by_scope(&conn, "t1", "ext-1", "bot-1", "workspace", "workspace", "", "2026-12-25")
                .unwrap()
                .unwrap()
                .id,
            ws1.id
        );
        assert_eq!(
            find_active_session_by_scope(&conn, "t1", "ext-1", "bot-1", "workspace", "workspace", "", "2026-12-26")
                .unwrap()
                .unwrap()
                .id,
            ws2.id
        );
        // Workspace lookup never returns entity session and vice versa.
        assert!(find_active_session_by_scope(&conn, "t1", "ext-1", "bot-1", "entity", "customer", "", "")
            .unwrap()
            .is_none());

        // Both entity and workspace active bindings validate simultaneously without clobbering.
        assert!(verify_active_customer_binding(&conn, "member-u1", "t1", "bot-1", &ent.id, "cust-a").unwrap());
        assert!(verify_active_customer_binding(&conn, "member-u1", "t1", "bot-1", &ws2.id, "").unwrap());
        assert!(!verify_active_customer_binding(&conn, "member-u1", "t1", "bot-1", &ws2.id, "cust-a").unwrap());

        // Archiving one workspace partition leaves other partitions and entity sessions untouched.
        let archived = archive_active_sessions_by_scope(
            &conn,
            "t1",
            "ext-1",
            "bot-1",
            "workspace",
            "workspace",
            "",
            "2026-12-25",
        )
        .unwrap();
        assert_eq!(archived, 1);
        assert!(find_active_session_by_scope(&conn, "t1", "ext-1", "bot-1", "workspace", "workspace", "", "2026-12-25")
            .unwrap()
            .is_none());
        assert!(find_active_session_by_scope(&conn, "t1", "ext-1", "bot-1", "workspace", "workspace", "", "2026-12-26")
            .unwrap()
            .is_some());
        assert!(find_active_session_by_scope(&conn, "t1", "ext-1", "bot-1", "entity", "customer", "cust-a", "")
            .unwrap()
            .is_some());
    }

    #[test]
    fn workspace_runs_claim_idempotency_retry_history_and_prior_watermark() {
        let conn = setup_minimal_schema();
        conn.execute_batch(
            "INSERT INTO agent_sessions (id, title) VALUES ('ws-d1', 'Day 1'), ('ws-d2', 'Day 2');",
        )
        .unwrap();

        for (sid, date) in [("ws-d1", "2026-12-25"), ("ws-d2", "2026-12-26")] {
            insert_scoped_embed_session(
                &conn,
                &NewEmbedSession {
                    id: sid,
                    owner_user_id: "owner-1",
                    embed_user_id: "member-u1",
                    tenant_id: "t1",
                    external_user_id: "ext-1",
                    customer_id: "",
                    customer_name: "",
                    thread_id: None,
                    channel: None,
                    bot_id: "bot-1",
                    machine_id: "m1",
                    member_root: "/root/t1/ext-1",
                },
                "workspace",
                "workspace",
                date,
            )
            .unwrap();
        }

        // 1. First claim succeeds; duplicate claim returns claimed=false with same run id.
        let (run1, claimed1) = claim_workspace_run(
            &conn,
            &NewWorkspaceRun {
                id: "run-d1-morning",
                owner_user_id: "owner-1",
                tenant_id: "t1",
                external_user_id: "ext-1",
                bot_id: "bot-1",
                session_id: "ws-d1",
                kind: "morning_briefing",
                business_date: "2026-12-25",
                status: "running",
                summary_text: "",
                watermark_at: Some("2026-12-25T09:00:00+08:00"),
            },
            false,
        )
        .unwrap();
        assert!(claimed1);
        assert_eq!(run1.id, "run-d1-morning");

        let (dup, claimed_dup) = claim_workspace_run(
            &conn,
            &NewWorkspaceRun {
                id: "run-d1-morning-dup",
                owner_user_id: "owner-1",
                tenant_id: "t1",
                external_user_id: "ext-1",
                bot_id: "bot-1",
                session_id: "ws-d1",
                kind: "morning_briefing",
                business_date: "2026-12-25",
                status: "running",
                summary_text: "",
                watermark_at: None,
            },
            true,
        )
        .unwrap();
        assert!(!claimed_dup);
        assert_eq!(dup.id, "run-d1-morning");

        // 2. Failed run is NOT retried when allow_retry_failed=false, IS retried when true.
        let (ev_run, ev_claimed) = claim_workspace_run(
            &conn,
            &NewWorkspaceRun {
                id: "run-d1-evening",
                owner_user_id: "owner-1",
                tenant_id: "t1",
                external_user_id: "ext-1",
                bot_id: "bot-1",
                session_id: "ws-d1",
                kind: "evening_summary",
                business_date: "2026-12-25",
                status: "running",
                summary_text: "",
                watermark_at: None,
            },
            false,
        )
        .unwrap();
        assert!(ev_claimed);
        update_workspace_run_status(&conn, &ev_run.id, "failed", Some("timeout"), None).unwrap();

        let (no_retry, claimed_no_retry) = claim_workspace_run(
            &conn,
            &NewWorkspaceRun {
                id: "run-d1-evening-2",
                owner_user_id: "owner-1",
                tenant_id: "t1",
                external_user_id: "ext-1",
                bot_id: "bot-1",
                session_id: "ws-d1",
                kind: "evening_summary",
                business_date: "2026-12-25",
                status: "running",
                summary_text: "",
                watermark_at: None,
            },
            false,
        )
        .unwrap();
        assert!(!claimed_no_retry);
        assert_eq!(no_retry.status, "failed");

        let (retried, claimed_retry) = claim_workspace_run(
            &conn,
            &NewWorkspaceRun {
                id: "run-d1-evening-3",
                owner_user_id: "owner-1",
                tenant_id: "t1",
                external_user_id: "ext-1",
                bot_id: "bot-1",
                session_id: "ws-d1",
                kind: "evening_summary",
                business_date: "2026-12-25",
                status: "running",
                summary_text: "",
                watermark_at: None,
            },
            true,
        )
        .unwrap();
        assert!(claimed_retry);
        assert_eq!(retried.id, "run-d1-evening");
        assert_eq!(retried.status, "running");

        update_workspace_run_status(
            &conn,
            &retried.id,
            "completed",
            Some("Closed 4 items; 2 follow-ups pending."),
            Some("2026-12-25T18:30:00+08:00"),
        )
        .unwrap();

        // 3. Prior-day watermark lookup prefers evening_summary watermark over morning_briefing.
        let prior = find_latest_prior_workspace_run(&conn, "t1", "ext-1", "bot-1", "2026-12-26")
            .unwrap()
            .unwrap();
        assert_eq!(prior.id, "run-d1-evening");
        assert_eq!(prior.watermark_at.as_deref(), Some("2026-12-25T18:30:00+08:00"));
        assert_eq!(prior.summary_text, "Closed 4 items; 2 follow-ups pending.");

        // 4. List runs for date and workspace history ordering (partition_key DESC).
        let d1_runs = list_workspace_runs_for_date(&conn, "t1", "ext-1", "bot-1", "2026-12-25").unwrap();
        assert_eq!(d1_runs.len(), 2);

        let history = list_workspace_history(&conn, "t1", "ext-1", "bot-1", 14).unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(history[0].partition_key, "2026-12-26");
        assert!(!history[0].has_morning_briefing);
        assert!(!history[0].has_evening_summary);
        assert_eq!(history[1].partition_key, "2026-12-25");
        assert!(history[1].has_morning_briefing);
        assert!(history[1].has_evening_summary);
        assert_eq!(history[1].morning_status.as_deref(), Some("running"));
        assert_eq!(history[1].evening_status.as_deref(), Some("completed"));
        assert_eq!(history[1].watermark_at.as_deref(), Some("2026-12-25T18:30:00+08:00"));
    }
}
