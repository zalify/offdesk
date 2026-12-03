use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::now_ms;

pub const VALID_ITEM_STATUSES: &[&str] = &["open", "working", "needs_you", "done", "failed"];

pub fn is_valid_item_status(status: &str) -> bool {
    VALID_ITEM_STATUSES.contains(&status)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BotItemRow {
    pub id: String,
    pub user_id: String,
    pub space_id: Option<String>,
    pub bot_session_id: String,
    pub kind: String,
    pub title: String,
    pub body: String,
    pub status: String,
    pub metadata_json: String,
    pub draft_id: Option<String>,
    pub todo_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BotProfile {
    pub session_id: String,
    pub title: String,
    pub handle: Option<String>,
    pub space_id: Option<String>,
    pub persistent: bool,
    pub soul_md: String,
    pub memory_md: String,
}

#[derive(Default)]
pub struct NewBotItem<'a> {
    pub user_id: &'a str,
    pub space_id: Option<&'a str>,
    pub bot_session_id: &'a str,
    pub kind: &'a str,
    pub title: &'a str,
    pub body: &'a str,
    pub status: &'a str,
    pub metadata_json: &'a str,
    pub draft_id: Option<&'a str>,
    pub todo_id: Option<&'a str>,
}

#[derive(Default)]
pub struct BotItemPatch<'a> {
    pub title: Option<&'a str>,
    pub body: Option<&'a str>,
    pub status: Option<&'a str>,
    pub kind: Option<&'a str>,
    pub space_id: Option<Option<&'a str>>,
    pub metadata_json: Option<&'a str>,
    pub draft_id: Option<Option<&'a str>>,
    pub todo_id: Option<Option<&'a str>>,
}

#[derive(Default)]
pub struct BotProfilePatch<'a> {
    pub handle: Option<Option<&'a str>>,
    pub space_id: Option<Option<&'a str>>,
    pub persistent: Option<bool>,
}

/// Idempotently migrate `agent_sessions` with persistent-bot columns and create `bot_items`.
pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    let mut stmt = conn.prepare("PRAGMA table_info(agent_sessions)")?;
    let existing_cols: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    let add_col = |name: &str, sql: &str| -> rusqlite::Result<()> {
        if !existing_cols.iter().any(|c| c == name) {
            conn.execute_batch(sql)?;
        }
        Ok(())
    };

    add_col("space_id", "ALTER TABLE agent_sessions ADD COLUMN space_id TEXT;")?;
    add_col("handle", "ALTER TABLE agent_sessions ADD COLUMN handle TEXT;")?;
    add_col("soul_md", "ALTER TABLE agent_sessions ADD COLUMN soul_md TEXT;")?;
    add_col("memory_md", "ALTER TABLE agent_sessions ADD COLUMN memory_md TEXT;")?;
    add_col(
        "persistent",
        "ALTER TABLE agent_sessions ADD COLUMN persistent INTEGER NOT NULL DEFAULT 0;",
    )?;

    conn.execute_batch(
        "
        CREATE INDEX IF NOT EXISTS idx_agent_sessions_user_space
            ON agent_sessions(user_id, space_id);

        CREATE TABLE IF NOT EXISTS bot_items (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            space_id TEXT,
            bot_session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
            kind TEXT NOT NULL DEFAULT 'task',
            title TEXT NOT NULL,
            body TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'open',
            metadata_json TEXT NOT NULL DEFAULT '{}',
            draft_id TEXT,
            todo_id TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_bot_items_bot
            ON bot_items(bot_session_id, status, updated_at DESC);

        CREATE INDEX IF NOT EXISTS idx_bot_items_user_status
            ON bot_items(user_id, status, updated_at DESC);
        ",
    )?;

    Ok(())
}

/// Compose extra system prompt text for a persistent bot from its SOUL.md,
/// MEMORY.md, and workspace bot-file path conventions.
pub fn build_bot_system_prompt_extra(
    soul_md: Option<&str>,
    memory_md: Option<&str>,
    cwd: &str,
    handle: Option<&str>,
) -> Option<String> {
    let soul = soul_md.map(str::trim).filter(|s| !s.is_empty());
    let memory = memory_md.map(str::trim).filter(|s| !s.is_empty());
    let clean_handle = handle
        .map(str::trim)
        .map(|s| s.trim_start_matches('@'))
        .filter(|s| !s.is_empty());

    if soul.is_none() && memory.is_none() && clean_handle.is_none() {
        return None;
    }

    let mut sections: Vec<String> = Vec::new();
    if let Some(h) = clean_handle {
        let base = cwd.trim_end_matches('/');
        sections.push(format!(
            "Your persistent Bot handle is `@{h}`.\n\
             Workspace bot files convention: `{base}/.offdesk/bots/{h}/SOUL.md` and `{base}/.offdesk/bots/{h}/MEMORY.md`.\n\
             Persist durable learnings with `offdesk bot memory {h} --append \"...\"` and track work items with `offdesk bot item add {h} \"...\"` \
             (use `--status needs_you` when you need a human decision)."
        ));
    }
    if let Some(s) = soul {
        sections.push(format!("## SOUL.md (Identity & Operating Principles)\n{s}"));
    }
    if let Some(m) = memory {
        sections.push(format!("## MEMORY.md (Persistent Memory)\n{m}"));
    }
    Some(sections.join("\n\n"))
}

pub fn get_bot_profile(
    conn: &Connection,
    user_id: &str,
    session_id: &str,
) -> rusqlite::Result<Option<BotProfile>> {
    conn.query_row(
        "SELECT id, title, handle, space_id, persistent, soul_md, memory_md
         FROM agent_sessions
         WHERE id = ?1 AND user_id = ?2",
        params![session_id, user_id],
        |row| {
            Ok(BotProfile {
                session_id: row.get(0)?,
                title: row.get(1)?,
                handle: row.get(2)?,
                space_id: row.get(3)?,
                persistent: row.get::<_, i64>(4)? != 0,
                soul_md: row.get::<_, Option<String>>(5)?.unwrap_or_default(),
                memory_md: row.get::<_, Option<String>>(6)?.unwrap_or_default(),
            })
        },
    )
    .optional()
}

pub fn update_bot_profile(
    conn: &Connection,
    user_id: &str,
    session_id: &str,
    patch: BotProfilePatch<'_>,
) -> rusqlite::Result<Option<BotProfile>> {
    let Some(mut profile) = get_bot_profile(conn, user_id, session_id)? else {
        return Ok(None);
    };
    if let Some(handle_opt) = patch.handle {
        profile.handle = handle_opt
            .map(str::trim)
            .map(|s| s.trim_start_matches('@'))
            .filter(|s| !s.is_empty())
            .map(|s| s.to_ascii_lowercase());
    }
    if let Some(space_opt) = patch.space_id {
        profile.space_id = space_opt
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
    }
    if let Some(persistent) = patch.persistent {
        profile.persistent = persistent;
    }
    let now = now_ms();
    conn.execute(
        "UPDATE agent_sessions
         SET handle = ?1, space_id = ?2, persistent = ?3, updated_at = ?4
         WHERE id = ?5 AND user_id = ?6",
        params![
            profile.handle,
            profile.space_id,
            if profile.persistent { 1i64 } else { 0i64 },
            now,
            session_id,
            user_id,
        ],
    )?;
    Ok(Some(profile))
}

pub fn get_bot_soul(
    conn: &Connection,
    user_id: &str,
    session_id: &str,
) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT COALESCE(soul_md, '') FROM agent_sessions WHERE id = ?1 AND user_id = ?2",
        params![session_id, user_id],
        |row| row.get(0),
    )
    .optional()
}

pub fn set_bot_soul(
    conn: &Connection,
    user_id: &str,
    session_id: &str,
    content: &str,
) -> rusqlite::Result<bool> {
    let updated = conn.execute(
        "UPDATE agent_sessions SET soul_md = ?1, updated_at = ?2 WHERE id = ?3 AND user_id = ?4",
        params![content, now_ms(), session_id, user_id],
    )?;
    Ok(updated > 0)
}

pub fn get_bot_memory(
    conn: &Connection,
    user_id: &str,
    session_id: &str,
) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT COALESCE(memory_md, '') FROM agent_sessions WHERE id = ?1 AND user_id = ?2",
        params![session_id, user_id],
        |row| row.get(0),
    )
    .optional()
}

pub fn set_bot_memory(
    conn: &Connection,
    user_id: &str,
    session_id: &str,
    content: &str,
) -> rusqlite::Result<bool> {
    let updated = conn.execute(
        "UPDATE agent_sessions SET memory_md = ?1, updated_at = ?2 WHERE id = ?3 AND user_id = ?4",
        params![content, now_ms(), session_id, user_id],
    )?;
    Ok(updated > 0)
}

const ITEM_COLUMNS: &str = "id, user_id, space_id, bot_session_id, kind, title, body, status, \
     metadata_json, draft_id, todo_id, created_at, updated_at";

fn map_item_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BotItemRow> {
    Ok(BotItemRow {
        id: row.get(0)?,
        user_id: row.get(1)?,
        space_id: row.get(2)?,
        bot_session_id: row.get(3)?,
        kind: row.get(4)?,
        title: row.get(5)?,
        body: row.get(6)?,
        status: row.get(7)?,
        metadata_json: row.get(8)?,
        draft_id: row.get(9)?,
        todo_id: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

pub fn create_item(conn: &Connection, input: NewBotItem<'_>) -> rusqlite::Result<BotItemRow> {
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    let kind = if input.kind.trim().is_empty() {
        "task"
    } else {
        input.kind.trim()
    };
    let status = if input.status.trim().is_empty() {
        "open"
    } else {
        input.status.trim()
    };
    let metadata_json = if input.metadata_json.trim().is_empty() {
        "{}"
    } else {
        input.metadata_json
    };
    let title = input.title.trim();
    let space_id = input.space_id.map(str::trim).filter(|s| !s.is_empty());
    let draft_id = input.draft_id.map(str::trim).filter(|s| !s.is_empty());
    let todo_id = input.todo_id.map(str::trim).filter(|s| !s.is_empty());

    conn.execute(
        "INSERT INTO bot_items
             (id, user_id, space_id, bot_session_id, kind, title, body, status, metadata_json, draft_id, todo_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            &id,
            input.user_id,
            space_id,
            input.bot_session_id,
            kind,
            title,
            input.body,
            status,
            metadata_json,
            draft_id,
            todo_id,
            now,
            now,
        ],
    )?;

    Ok(BotItemRow {
        id,
        user_id: input.user_id.to_string(),
        space_id: space_id.map(str::to_string),
        bot_session_id: input.bot_session_id.to_string(),
        kind: kind.to_string(),
        title: title.to_string(),
        body: input.body.to_string(),
        status: status.to_string(),
        metadata_json: metadata_json.to_string(),
        draft_id: draft_id.map(str::to_string),
        todo_id: todo_id.map(str::to_string),
        created_at: now,
        updated_at: now,
    })
}

pub fn get_item(
    conn: &Connection,
    user_id: &str,
    item_id: &str,
) -> rusqlite::Result<Option<BotItemRow>> {
    conn.query_row(
        &format!("SELECT {ITEM_COLUMNS} FROM bot_items WHERE id = ?1 AND user_id = ?2"),
        params![item_id, user_id],
        map_item_row,
    )
    .optional()
}

pub fn list_items_for_bot(
    conn: &Connection,
    user_id: &str,
    bot_session_id: &str,
    status: Option<&str>,
) -> rusqlite::Result<Vec<BotItemRow>> {
    if let Some(status) = status.map(str::trim).filter(|s| !s.is_empty()) {
        let mut stmt = conn.prepare(&format!(
            "SELECT {ITEM_COLUMNS} FROM bot_items
             WHERE user_id = ?1 AND bot_session_id = ?2 AND status = ?3
             ORDER BY CASE status WHEN 'needs_you' THEN 0 WHEN 'working' THEN 1 WHEN 'open' THEN 2 WHEN 'failed' THEN 3 ELSE 4 END, updated_at DESC"
        ))?;
        let rows = stmt.query_map(params![user_id, bot_session_id, status], map_item_row)?;
        rows.collect()
    } else {
        let mut stmt = conn.prepare(&format!(
            "SELECT {ITEM_COLUMNS} FROM bot_items
             WHERE user_id = ?1 AND bot_session_id = ?2
             ORDER BY CASE status WHEN 'needs_you' THEN 0 WHEN 'working' THEN 1 WHEN 'open' THEN 2 WHEN 'failed' THEN 3 ELSE 4 END, updated_at DESC"
        ))?;
        let rows = stmt.query_map(params![user_id, bot_session_id], map_item_row)?;
        rows.collect()
    }
}

pub fn list_items_for_user(
    conn: &Connection,
    user_id: &str,
    status: Option<&str>,
    space_id: Option<&str>,
) -> rusqlite::Result<Vec<BotItemRow>> {
    let status = status.map(str::trim).filter(|s| !s.is_empty());
    let space_id = space_id.map(str::trim).filter(|s| !s.is_empty());

    match (status, space_id) {
        (Some(st), Some(sp)) => {
            let mut stmt = conn.prepare(&format!(
                "SELECT {ITEM_COLUMNS} FROM bot_items
                 WHERE user_id = ?1 AND status = ?2 AND space_id = ?3
                 ORDER BY updated_at DESC"
            ))?;
            let rows = stmt.query_map(params![user_id, st, sp], map_item_row)?;
            rows.collect()
        }
        (Some(st), None) => {
            let mut stmt = conn.prepare(&format!(
                "SELECT {ITEM_COLUMNS} FROM bot_items
                 WHERE user_id = ?1 AND status = ?2
                 ORDER BY updated_at DESC"
            ))?;
            let rows = stmt.query_map(params![user_id, st], map_item_row)?;
            rows.collect()
        }
        (None, Some(sp)) => {
            let mut stmt = conn.prepare(&format!(
                "SELECT {ITEM_COLUMNS} FROM bot_items
                 WHERE user_id = ?1 AND space_id = ?2
                 ORDER BY CASE status WHEN 'needs_you' THEN 0 WHEN 'working' THEN 1 WHEN 'open' THEN 2 WHEN 'failed' THEN 3 ELSE 4 END, updated_at DESC"
            ))?;
            let rows = stmt.query_map(params![user_id, sp], map_item_row)?;
            rows.collect()
        }
        (None, None) => {
            let mut stmt = conn.prepare(&format!(
                "SELECT {ITEM_COLUMNS} FROM bot_items
                 WHERE user_id = ?1
                 ORDER BY CASE status WHEN 'needs_you' THEN 0 WHEN 'working' THEN 1 WHEN 'open' THEN 2 WHEN 'failed' THEN 3 ELSE 4 END, updated_at DESC"
            ))?;
            let rows = stmt.query_map(params![user_id], map_item_row)?;
            rows.collect()
        }
    }
}

pub fn update_item(
    conn: &Connection,
    user_id: &str,
    item_id: &str,
    patch: BotItemPatch<'_>,
) -> rusqlite::Result<Option<BotItemRow>> {
    let Some(mut item) = get_item(conn, user_id, item_id)? else {
        return Ok(None);
    };
    if let Some(title) = patch.title {
        let trimmed = title.trim();
        if !trimmed.is_empty() {
            item.title = trimmed.to_string();
        }
    }
    if let Some(body) = patch.body {
        item.body = body.to_string();
    }
    if let Some(status) = patch.status {
        item.status = status.trim().to_string();
    }
    if let Some(kind) = patch.kind {
        let trimmed = kind.trim();
        if !trimmed.is_empty() {
            item.kind = trimmed.to_string();
        }
    }
    if let Some(space_opt) = patch.space_id {
        item.space_id = space_opt
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
    }
    if let Some(meta) = patch.metadata_json {
        item.metadata_json = meta.to_string();
    }
    if let Some(draft_opt) = patch.draft_id {
        item.draft_id = draft_opt
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
    }
    if let Some(todo_opt) = patch.todo_id {
        item.todo_id = todo_opt
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
    }
    item.updated_at = now_ms();

    conn.execute(
        "UPDATE bot_items
         SET title = ?1, body = ?2, status = ?3, kind = ?4, space_id = ?5,
             metadata_json = ?6, draft_id = ?7, todo_id = ?8, updated_at = ?9
         WHERE id = ?10 AND user_id = ?11",
        params![
            &item.title,
            &item.body,
            &item.status,
            &item.kind,
            &item.space_id,
            &item.metadata_json,
            &item.draft_id,
            &item.todo_id,
            item.updated_at,
            item_id,
            user_id,
        ],
    )?;
    Ok(Some(item))
}

pub fn delete_item(conn: &Connection, user_id: &str, item_id: &str) -> rusqlite::Result<bool> {
    let deleted = conn.execute(
        "DELETE FROM bot_items WHERE id = ?1 AND user_id = ?2",
        params![item_id, user_id],
    )?;
    Ok(deleted > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{agent_sessions, init_db};
    use offdesk_protocol::{AgentKind, AgentSessionStatus};

    fn setup_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        init_db(&conn).unwrap();
        conn.execute(
            "INSERT INTO users (id, provider, provider_id, display_name, created_at)
             VALUES ('u1', 'github', 'gh1', 'Alice', 0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO machines (id, user_id, name, machine_secret_hash, created_at)
             VALUES ('m1', 'u1', 'mac', 'hash', 0)",
            [],
        )
        .unwrap();
        agent_sessions::insert_session(
            &conn,
            "s1",
            "u1",
            "m1",
            AgentKind::Claude,
            "/work/app",
            "Atlas",
            AgentSessionStatus::Idle,
            true,
            None,
            None,
        )
        .unwrap();
        conn
    }

    #[test]
    fn soul_memory_and_profile_round_trip() {
        let conn = setup_db();
        // Idempotent re-init
        init_schema(&conn).unwrap();

        assert_eq!(get_bot_soul(&conn, "u1", "s1").unwrap().as_deref(), Some(""));
        assert!(set_bot_soul(&conn, "u1", "s1", "# Identity\nI am Atlas.").unwrap());
        assert_eq!(
            get_bot_soul(&conn, "u1", "s1").unwrap().as_deref(),
            Some("# Identity\nI am Atlas.")
        );

        assert!(set_bot_memory(&conn, "u1", "s1", "- Uses Rust 2021").unwrap());
        assert_eq!(
            get_bot_memory(&conn, "u1", "s1").unwrap().as_deref(),
            Some("- Uses Rust 2021")
        );

        let updated = update_bot_profile(
            &conn,
            "u1",
            "s1",
            BotProfilePatch {
                handle: Some(Some("@Atlas-Bot")),
                space_id: Some(Some("space-1")),
                persistent: Some(true),
            },
        )
        .unwrap()
        .expect("profile exists");
        assert_eq!(updated.handle.as_deref(), Some("atlas-bot"));
        assert_eq!(updated.space_id.as_deref(), Some("space-1"));
        assert!(updated.persistent);
        assert_eq!(updated.soul_md, "# Identity\nI am Atlas.");
        assert_eq!(updated.memory_md, "- Uses Rust 2021");

        // Wrong user gets None
        assert!(get_bot_profile(&conn, "u2", "s1").unwrap().is_none());
    }

    #[test]
    fn bot_items_crud_and_needs_you_ordering() {
        let conn = setup_db();
        let i1 = create_item(
            &conn,
            NewBotItem {
                user_id: "u1",
                space_id: Some("sp1"),
                bot_session_id: "s1",
                kind: "task",
                title: "Refactor parser",
                body: "Split lexer",
                status: "open",
                metadata_json: "{}",
                draft_id: Some("d1"),
                todo_id: None,
            },
        )
        .unwrap();
        let i2 = create_item(
            &conn,
            NewBotItem {
                user_id: "u1",
                space_id: Some("sp1"),
                bot_session_id: "s1",
                kind: "question",
                title: "Approve schema migration?",
                body: "Needs human OK",
                status: "needs_you",
                metadata_json: r#"{"pr":42}"#,
                draft_id: None,
                todo_id: None,
            },
        )
        .unwrap();

        let all = list_items_for_bot(&conn, "u1", "s1", None).unwrap();
        assert_eq!(all.len(), 2);
        // needs_you sorts ahead of open
        assert_eq!(all[0].id, i2.id);
        assert_eq!(all[1].id, i1.id);

        let needs = list_items_for_user(&conn, "u1", Some("needs_you"), Some("sp1")).unwrap();
        assert_eq!(needs.len(), 1);
        assert_eq!(needs[0].title, "Approve schema migration?");

        let patched = update_item(
            &conn,
            "u1",
            &i2.id,
            BotItemPatch {
                status: Some("done"),
                ..Default::default()
            },
        )
        .unwrap()
        .unwrap();
        assert_eq!(patched.status, "done");

        assert!(delete_item(&conn, "u1", &i1.id).unwrap());
        assert!(get_item(&conn, "u1", &i1.id).unwrap().is_none());
    }

    #[test]
    fn build_system_prompt_extra_combines_soul_and_memory() {
        assert!(build_bot_system_prompt_extra(None, None, "/work", None).is_none());
        let prompt = build_bot_system_prompt_extra(
            Some("Be concise."),
            Some("Repo uses pnpm."),
            "/work/webmux",
            Some("@atlas"),
        )
        .unwrap();
        assert!(prompt.contains("@atlas"));
        assert!(prompt.contains("/work/webmux/.offdesk/bots/atlas/SOUL.md"));
        assert!(prompt.contains("## SOUL.md"));
        assert!(prompt.contains("Be concise."));
        assert!(prompt.contains("## MEMORY.md"));
        assert!(prompt.contains("Repo uses pnpm."));
    }

    #[test]
    fn init_schema_migrates_legacy_agent_sessions_idempotently() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE users (
                 id TEXT PRIMARY KEY,
                 provider TEXT NOT NULL,
                 provider_id TEXT NOT NULL,
                 display_name TEXT NOT NULL,
                 created_at INTEGER NOT NULL
             );
             CREATE TABLE machines (
                 id TEXT PRIMARY KEY,
                 user_id TEXT NOT NULL REFERENCES users(id),
                 name TEXT NOT NULL,
                 machine_secret_hash TEXT NOT NULL,
                 created_at INTEGER NOT NULL
             );
             CREATE TABLE agent_sessions (
                 id TEXT PRIMARY KEY,
                 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                 machine_id TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
                 agent_kind TEXT NOT NULL,
                 cwd TEXT NOT NULL,
                 title TEXT NOT NULL,
                 status TEXT NOT NULL,
                 auto_run INTEGER NOT NULL DEFAULT 0,
                 acp_session_id TEXT,
                 workspace_group_id TEXT,
                 available_models TEXT NOT NULL DEFAULT '[]',
                 current_model_id TEXT,
                 requested_model_id TEXT,
                 last_event_seq INTEGER NOT NULL DEFAULT 0,
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL
             );
             INSERT INTO users VALUES ('u1', 'github', 'gh1', 'Alice', 0);
             INSERT INTO machines VALUES ('m1', 'u1', 'mac', 'hash', 0);
             INSERT INTO agent_sessions (id, user_id, machine_id, agent_kind, cwd, title, status, created_at, updated_at)
             VALUES ('legacy-s1', 'u1', 'm1', 'claude', '/work', 'LegacyBot', 'idle', 1, 1);",
        )
        .unwrap();

        // Run init_schema twice against pre-existing legacy table
        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let profile = get_bot_profile(&conn, "u1", "legacy-s1")
            .unwrap()
            .expect("legacy row preserved");
        assert_eq!(profile.title, "LegacyBot");
        assert!(!profile.persistent);
        assert!(profile.handle.is_none());
    }
}
