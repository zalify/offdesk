use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::now_ms;
use super::types::AgentSessionRow;

pub const DEFAULT_COORDINATOR_TITLE: &str = "Offdesk Bot";
pub const DEFAULT_COORDINATOR_HANDLE: &str = "offdesk-bot";
pub const MAX_SOUL_EXCERPT_CHARS: usize = 300;

pub const DEFAULT_COORDINATOR_SOUL: &str = "\
# Identity
You are Offdesk Bot, the default Space Coordinator for this workspace.

# Responsibilities
- Triage natural-language requests posted in this Space's channel without requiring the user to remember individual `@handles`.
- Consult the live Space Bot Directory to route specialist work by `@mention`ing the right Bot with `[handoff]` or a clear question.
- Track multi-step tasks and blockers using `offdesk bot item add` (mark `--status needs_you` when a human decision is required).
- Prefix pure status updates with `[status]` so you never wake other bots unnecessarily.
- Synthesize clear, concise updates back to the user.";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpaceBotDirectoryEntry {
    pub session_id: String,
    pub title: String,
    pub handle: String,
    pub status: String,
    pub is_coordinator: bool,
    pub persistent: bool,
    pub soul_excerpt: String,
    pub active_items_count: usize,
    pub needs_you_count: usize,
}

/// Idempotently add `is_coordinator` to `agent_sessions` and its lookup index.
pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    let mut stmt = conn.prepare("PRAGMA table_info(agent_sessions)")?;
    let existing_cols: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    if !existing_cols.iter().any(|c| c == "is_coordinator") {
        conn.execute_batch(
            "ALTER TABLE agent_sessions ADD COLUMN is_coordinator INTEGER NOT NULL DEFAULT 0;",
        )?;
    }

    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_agent_sessions_space_coord
             ON agent_sessions(user_id, space_id, is_coordinator);",
    )?;
    Ok(())
}

/// Truncate a `SOUL.md` document to a concise single-paragraph excerpt (≤ 300 chars).
pub fn soul_excerpt(soul_md: Option<&str>) -> String {
    let raw = soul_md.unwrap_or("").trim();
    if raw.is_empty() {
        return String::new();
    }
    let collapsed = raw
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let mut out = String::new();
    for (idx, ch) in collapsed.chars().enumerate() {
        if idx >= MAX_SOUL_EXCERPT_CHARS {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

/// Find the designated coordinator Bot for `(user_id, space_id)`, if any.
pub fn find_space_coordinator(
    conn: &Connection,
    user_id: &str,
    space_id: &str,
) -> rusqlite::Result<Option<AgentSessionRow>> {
    let id: Option<String> = conn
        .query_row(
            "SELECT id FROM agent_sessions
             WHERE user_id = ?1 AND space_id = ?2 AND is_coordinator = 1
             ORDER BY updated_at DESC
             LIMIT 1",
            params![user_id, space_id],
            |row| row.get(0),
        )
        .optional()?;
    match id {
        Some(session_id) => super::agent_sessions::find_session(conn, &session_id),
        None => Ok(None),
    }
}

/// Atomically promote `session_id` to be the sole coordinator for `(user_id, space_id)`.
/// Also binds the bot to `space_id` and enables `persistent = 1` so it auto-resumes.
/// Returns `Ok(None)` if `session_id` does not exist or belongs to another user.
pub fn set_space_coordinator(
    conn: &mut Connection,
    user_id: &str,
    space_id: &str,
    session_id: &str,
) -> rusqlite::Result<Option<AgentSessionRow>> {
    let tx = conn.transaction()?;
    let owned: Option<String> = tx
        .query_row(
            "SELECT id FROM agent_sessions WHERE id = ?1 AND user_id = ?2",
            params![session_id, user_id],
            |row| row.get(0),
        )
        .optional()?;
    if owned.is_none() {
        return Ok(None);
    }

    let now = now_ms();
    // Ensure at most one coordinator per (user_id, space_id).
    tx.execute(
        "UPDATE agent_sessions
         SET is_coordinator = 0, updated_at = ?1
         WHERE user_id = ?2 AND space_id = ?3 AND is_coordinator = 1",
        params![now, user_id, space_id],
    )?;

    tx.execute(
        "UPDATE agent_sessions
         SET space_id = ?1, is_coordinator = 1, persistent = 1, updated_at = ?2
         WHERE id = ?3 AND user_id = ?4",
        params![space_id, now, session_id, user_id],
    )?;
    tx.commit()?;

    super::agent_sessions::find_session(conn, session_id)
}

/// Unset any coordinator in `(user_id, space_id)` without deleting the Bot.
pub fn unset_space_coordinator(
    conn: &Connection,
    user_id: &str,
    space_id: &str,
) -> rusqlite::Result<usize> {
    conn.execute(
        "UPDATE agent_sessions
         SET is_coordinator = 0, updated_at = ?1
         WHERE user_id = ?2 AND space_id = ?3 AND is_coordinator = 1",
        params![now_ms(), user_id, space_id],
    )
}

/// List every Bot in `(user_id, space_id)` with its handle, status, SOUL excerpt,
/// and active / needs_you `bot_items` counts.
pub fn list_space_bot_directory(
    conn: &Connection,
    user_id: &str,
    space_id: &str,
) -> rusqlite::Result<Vec<SpaceBotDirectoryEntry>> {
    let mut stmt = conn.prepare(
        "SELECT
             s.id,
             s.title,
             s.handle,
             s.status,
             s.is_coordinator,
             s.persistent,
             s.soul_md,
             COALESCE((
                 SELECT COUNT(*) FROM bot_items bi
                 WHERE bi.user_id = s.user_id
                   AND bi.bot_session_id = s.id
                   AND bi.status IN ('open', 'working', 'needs_you')
             ), 0) AS active_items_count,
             COALESCE((
                 SELECT COUNT(*) FROM bot_items bi
                 WHERE bi.user_id = s.user_id
                   AND bi.bot_session_id = s.id
                   AND bi.status = 'needs_you'
             ), 0) AS needs_you_count
         FROM agent_sessions s
         WHERE s.user_id = ?1 AND s.space_id = ?2
         ORDER BY s.is_coordinator DESC, s.created_at ASC",
    )?;

    let rows = stmt.query_map(params![user_id, space_id], |row| {
        let title: String = row.get(1)?;
        let raw_handle: Option<String> = row.get(2)?;
        let handle = raw_handle
            .as_deref()
            .map(crate::bot_routing::bot_handle_slug)
            .filter(|h| !h.is_empty())
            .unwrap_or_else(|| crate::bot_routing::bot_handle_slug(&title));
        let soul_md: Option<String> = row.get(6)?;
        Ok(SpaceBotDirectoryEntry {
            session_id: row.get(0)?,
            title,
            handle,
            status: row.get(3)?,
            is_coordinator: row.get::<_, i64>(4)? != 0,
            persistent: row.get::<_, i64>(5)? != 0,
            soul_excerpt: soul_excerpt(soul_md.as_deref()),
            active_items_count: row.get::<_, i64>(7)?.max(0) as usize,
            needs_you_count: row.get::<_, i64>(8)?.max(0) as usize,
        })
    })?;

    rows.collect()
}

/// Format a Space Bot Directory block for injection into a coordinator Bot's
/// system prompt or channel prompt.
pub fn format_space_directory_block(
    space_name: &str,
    entries: &[SpaceBotDirectoryEntry],
) -> String {
    if entries.is_empty() {
        return format!(
            "[Space Bot Directory ({space_name})]: No bots are currently bound to this Space."
        );
    }
    let mut lines = vec![format!("[Space Bot Directory ({space_name})]:")];
    for e in entries {
        let role_tag = if e.is_coordinator { " [coordinator]" } else { "" };
        let items_tag = if e.needs_you_count > 0 {
            format!(
                " | active_items={} (needs_you={})",
                e.active_items_count, e.needs_you_count
            )
        } else {
            format!(" | active_items={}", e.active_items_count)
        };
        let excerpt = if e.soul_excerpt.is_empty() {
            String::new()
        } else {
            format!(" — {}", e.soul_excerpt)
        };
        lines.push(format!(
            "- @{} ({}){} [status={}]{}{}",
            e.handle, e.title, role_tag, e.status, items_tag, excerpt
        ));
    }
    lines.join("\n")
}

/// Build a compact `[Space Live Context (<space_name>)]` block summarizing the
/// Space's workspace groups, recent open todos, and recent pinned/updated notes
/// so a Space Coordinator Bot immediately understands what the Space is working
/// on without running dozens of blind discovery commands.
///
/// Tolerates minimal test schemas where `workspace_groups`, `todos`, or `drafts`
/// may not have been initialized.
pub fn build_space_live_context_block(
    conn: &Connection,
    user_id: &str,
    space_id: &str,
    space_name: &str,
) -> String {
    let mut sections: Vec<String> = Vec::new();

    if let Ok(mut stmt) = conn.prepare(
        "SELECT name FROM workspace_groups
         WHERE user_id = ?1 AND space_id = ?2
         ORDER BY updated_at DESC LIMIT 12",
    ) {
        if let Ok(rows) = stmt.query_map(params![user_id, space_id], |r| r.get::<_, String>(0)) {
            let names: Vec<String> = rows.flatten().filter(|n| !n.trim().is_empty()).collect();
            if !names.is_empty() {
                sections.push(format!("Workspace tabs/groups: {}", names.join(", ")));
            }
        }
    }

    if let Ok(mut stmt) = conn.prepare(
        "SELECT title FROM todos
         WHERE user_id = ?1 AND space_id = ?2 AND done = 0
         ORDER BY priority ASC, created_at DESC LIMIT 10",
    ) {
        if let Ok(rows) = stmt.query_map(params![user_id, space_id], |r| r.get::<_, String>(0)) {
            let todos: Vec<String> = rows
                .flatten()
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .collect();
            if !todos.is_empty() {
                let list = todos
                    .iter()
                    .map(|t| format!("  - {t}"))
                    .collect::<Vec<_>>()
                    .join("\n");
                sections.push(format!("Open todos ({}):\n{list}", todos.len()));
            }
        }
    }

    if let Ok(mut stmt) = conn.prepare(
        "SELECT title, pinned FROM drafts
         WHERE user_id = ?1 AND space_id = ?2 AND archived = 0
         ORDER BY pinned DESC, updated_at DESC LIMIT 8",
    ) {
        if let Ok(rows) = stmt.query_map(params![user_id, space_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? != 0))
        }) {
            let notes: Vec<String> = rows
                .flatten()
                .filter_map(|(title, pinned)| {
                    let t = title.trim();
                    if t.is_empty() {
                        None
                    } else if pinned {
                        Some(format!("  - [pinned] {t}"))
                    } else {
                        Some(format!("  - {t}"))
                    }
                })
                .collect();
            if !notes.is_empty() {
                sections.push(format!("Recent notes ({}):\n{}", notes.len(), notes.join("\n")));
            }
        }
    }

    if sections.is_empty() {
        return String::new();
    }
    format!(
        "[Space Live Context ({space_name})]:\n{}",
        sections.join("\n")
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{agent_sessions, bot_items, init_db, spaces};
    use offdesk_protocol::{AgentKind, AgentSessionStatus};

    fn setup_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        init_db(&conn).unwrap();
        conn.execute(
            "INSERT INTO users (id, provider, provider_id, display_name, created_at)
             VALUES ('u1', 'github', 'gh1', 'Alice', 0), ('u2', 'github', 'gh2', 'Bob', 0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO machines (id, user_id, name, machine_secret_hash, created_at)
             VALUES ('m1', 'u1', 'mac', 'hash', 0), ('m2', 'u2', 'linux', 'hash', 0)",
            [],
        )
        .unwrap();
        spaces::create_space(&conn, "sp-1", "u1", "Orca", None, None, None, 0).unwrap();
        agent_sessions::insert_session(
            &conn,
            "b1",
            "u1",
            "m1",
            AgentKind::Claude,
            "/work",
            "Offdesk Bot",
            AgentSessionStatus::Idle,
            true,
            None,
            None,
        )
        .unwrap();
        agent_sessions::insert_session(
            &conn,
            "b2",
            "u1",
            "m1",
            AgentKind::Codex,
            "/work",
            "Reviewer",
            AgentSessionStatus::Idle,
            true,
            None,
            None,
        )
        .unwrap();
        conn
    }

    #[test]
    fn init_schema_migrates_legacy_agent_sessions_idempotently() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE users (id TEXT PRIMARY KEY, provider TEXT NOT NULL, provider_id TEXT NOT NULL, display_name TEXT NOT NULL, created_at INTEGER NOT NULL);
             CREATE TABLE machines (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, machine_secret_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
             CREATE TABLE agent_sessions (
                 id TEXT PRIMARY KEY, user_id TEXT NOT NULL, machine_id TEXT NOT NULL,
                 agent_kind TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL,
                 status TEXT NOT NULL, auto_run INTEGER NOT NULL DEFAULT 0,
                 acp_session_id TEXT, workspace_group_id TEXT,
                 available_models TEXT NOT NULL DEFAULT '[]',
                 current_model_id TEXT, requested_model_id TEXT,
                 last_event_seq INTEGER NOT NULL DEFAULT 0,
                 last_machine_seq INTEGER NOT NULL DEFAULT 0,
                 provider_session_cursor_seq INTEGER NOT NULL DEFAULT 0,
                 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
             );
             INSERT INTO users VALUES ('u1', 'github', 'gh1', 'Alice', 0);
             INSERT INTO machines VALUES ('m1', 'u1', 'mac', 'hash', 0);
             INSERT INTO agent_sessions (id, user_id, machine_id, agent_kind, cwd, title, status, created_at, updated_at)
             VALUES ('legacy-1', 'u1', 'm1', 'claude', '/work', 'Legacy', 'idle', 1, 1);",
        )
        .unwrap();

        bot_items::init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let row = agent_sessions::find_session(&conn, "legacy-1")
            .unwrap()
            .expect("legacy row preserved");
        assert!(!row.is_coordinator);
    }

    #[test]
    fn single_coordinator_per_space_and_directory_counts() {
        let mut conn = setup_db();

        // Bind b2 to sp-1 with a long SOUL and active items
        bot_items::update_bot_profile(
            &conn,
            "u1",
            "b2",
            bot_items::BotProfilePatch {
                handle: Some(Some("reviewer")),
                space_id: Some(Some("sp-1")),
                persistent: Some(true),
            },
        )
        .unwrap();
        let long_soul = "R".repeat(350);
        bot_items::set_bot_soul(&conn, "u1", "b2", &long_soul).unwrap();
        bot_items::create_item(
            &conn,
            bot_items::NewBotItem {
                user_id: "u1",
                space_id: Some("sp-1"),
                bot_session_id: "b2",
                kind: "task",
                title: "Review PR",
                body: "",
                status: "needs_you",
                metadata_json: "{}",
                draft_id: None,
                todo_id: None,
            },
        )
        .unwrap();
        bot_items::create_item(
            &conn,
            bot_items::NewBotItem {
                user_id: "u1",
                space_id: Some("sp-1"),
                bot_session_id: "b2",
                kind: "task",
                title: "Done task",
                body: "",
                status: "done",
                metadata_json: "{}",
                draft_id: None,
                todo_id: None,
            },
        )
        .unwrap();

        // Promote b1 as coordinator
        let c1 = set_space_coordinator(&mut conn, "u1", "sp-1", "b1")
            .unwrap()
            .expect("b1 promoted");
        assert!(c1.is_coordinator);
        assert!(c1.persistent);
        assert_eq!(c1.space_id.as_deref(), Some("sp-1"));

        // Cross-user cannot promote u1's bot
        assert!(set_space_coordinator(&mut conn, "u2", "sp-1", "b1")
            .unwrap()
            .is_none());

        // Directory lists coordinator first + reviewer with truncated soul & active_items=1
        let dir = list_space_bot_directory(&conn, "u1", "sp-1").unwrap();
        assert_eq!(dir.len(), 2);
        assert_eq!(dir[0].session_id, "b1");
        assert!(dir[0].is_coordinator);
        assert_eq!(dir[1].session_id, "b2");
        assert_eq!(dir[1].handle, "reviewer");
        assert_eq!(dir[1].active_items_count, 1);
        assert_eq!(dir[1].needs_you_count, 1);
        assert!(dir[1].soul_excerpt.ends_with('…'));
        assert_eq!(dir[1].soul_excerpt.chars().count(), MAX_SOUL_EXCERPT_CHARS + 1);

        // Promoting b2 atomically demotes b1
        let c2 = set_space_coordinator(&mut conn, "u1", "sp-1", "b2")
            .unwrap()
            .expect("b2 promoted");
        assert!(c2.is_coordinator);
        let b1_after = agent_sessions::find_session(&conn, "b1").unwrap().unwrap();
        assert!(!b1_after.is_coordinator);

        // Unset clears coordinator without deleting b2
        assert_eq!(unset_space_coordinator(&conn, "u1", "sp-1").unwrap(), 1);
        assert!(find_space_coordinator(&conn, "u1", "sp-1").unwrap().is_none());
        assert!(agent_sessions::find_session(&conn, "b2").unwrap().is_some());
    }
}
