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
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_embed_sessions_lookup
            ON embed_sessions(tenant_id, external_user_id, bot_id, customer_id, archived);
        ",
    )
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
     last_dossier_version, last_context_hash, archived, created_at, updated_at";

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
    })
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
               AND customer_id = ?4 AND archived = 0
             ORDER BY updated_at DESC, rowid DESC LIMIT 1"
        ),
        params![tenant_id, external_user_id, bot_id, customer_id],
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
           AND customer_id = ?5 AND archived = 0",
        params![now, tenant_id, external_user_id, bot_id, customer_id],
    )
}

pub fn insert_embed_session(
    conn: &Connection,
    session: &NewEmbedSession<'_>,
) -> rusqlite::Result<EmbedSessionRow> {
    let now = now_ms();
    conn.execute(
        "INSERT INTO embed_sessions
            (id, owner_user_id, embed_user_id, tenant_id, external_user_id,
             customer_id, customer_name, thread_id, channel, bot_id, machine_id,
             member_root, last_dossier_version, last_context_hash, archived, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, -1, '', 0, ?13, ?13)",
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
    })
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
