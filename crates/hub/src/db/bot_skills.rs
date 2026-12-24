//! Per-Bot independent skills configuration stored in SQLite (`bot_skills`).
//!
//! Each row binds a `skill_name` (and its machine `source_path`) to a `terminal_bots`
//! row (`ON DELETE CASCADE`).

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use super::now_ms;

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bot_skills (
            bot_id TEXT NOT NULL REFERENCES terminal_bots(id) ON DELETE CASCADE,
            skill_name TEXT NOT NULL,
            source_path TEXT NOT NULL DEFAULT '',
            enabled INTEGER NOT NULL DEFAULT 1,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (bot_id, skill_name)
        );
        CREATE INDEX IF NOT EXISTS idx_bot_skills_bot ON bot_skills(bot_id);
        ",
    )
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BotSkillRow {
    pub bot_id: String,
    pub skill_name: String,
    pub source_path: String,
    pub enabled: bool,
    pub updated_at: i64,
}

fn default_enabled() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BotSkillInput {
    pub skill_name: String,
    #[serde(default)]
    pub source_path: String,
    #[serde(default = "default_enabled")]
    pub enabled: bool,
}

pub fn list_for_bot(conn: &Connection, bot_id: &str) -> rusqlite::Result<Vec<BotSkillRow>> {
    let mut stmt = conn.prepare(
        "SELECT bot_id, skill_name, source_path, enabled, updated_at
         FROM bot_skills
         WHERE bot_id = ?1
         ORDER BY LOWER(skill_name) ASC, skill_name ASC",
    )?;
    let rows = stmt
        .query_map(params![bot_id], |row| {
            Ok(BotSkillRow {
                bot_id: row.get(0)?,
                skill_name: row.get(1)?,
                source_path: row.get(2)?,
                enabled: row.get::<_, i64>(3)? != 0,
                updated_at: row.get(4)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// Replaces the Bot's configured skill entries atomically.
pub fn replace_for_bot(
    conn: &Connection,
    bot_id: &str,
    skills: &[BotSkillInput],
) -> rusqlite::Result<Vec<BotSkillRow>> {
    let ts = now_ms();
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM bot_skills WHERE bot_id = ?1", params![bot_id])?;
    {
        let mut insert = tx.prepare(
            "INSERT INTO bot_skills (bot_id, skill_name, source_path, enabled, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(bot_id, skill_name) DO UPDATE SET
                 source_path = excluded.source_path,
                 enabled = excluded.enabled,
                 updated_at = excluded.updated_at",
        )?;
        for skill in skills {
            insert.execute(params![
                bot_id,
                skill.skill_name.trim(),
                skill.source_path.trim(),
                if skill.enabled { 1i64 } else { 0i64 },
                ts,
            ])?;
        }
    }
    tx.commit()?;
    list_for_bot(conn, bot_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{init_db, machines, terminal_sessions, users};

    fn setup_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        init_db(&conn).unwrap();
        users::create_user(&conn, "u1", "test", "u1", "u1", None, "admin").unwrap();
        machines::ensure_machine_for_user(&conn, "m1", "u1", "mac", Some("linux"), Some("/tmp"))
            .unwrap();
        terminal_sessions::insert(&conn, "t1", "m1", "term", "/work/bot1", 80, 24).unwrap();
        conn.execute(
            "INSERT INTO terminal_bots (id, user_id, space_id, terminal_id, machine_id, name, handle, role, engine, created_at, updated_at)
             VALUES ('bot-1', 'u1', NULL, 't1', 'm1', 'Worker', 'worker', 'Helper', 'claude', 1, 1)",
            [],
        )
        .unwrap();
        conn
    }

    #[test]
    fn crud_and_cascade_delete() {
        let conn = setup_db();
        assert!(list_for_bot(&conn, "bot-1").unwrap().is_empty());

        let saved = replace_for_bot(
            &conn,
            "bot-1",
            &[
                BotSkillInput {
                    skill_name: "zeta".into(),
                    source_path: "/home/u/.agents/skills/zeta".into(),
                    enabled: true,
                },
                BotSkillInput {
                    skill_name: "alpha".into(),
                    source_path: "/home/u/.claude/skills/alpha".into(),
                    enabled: false,
                },
            ],
        )
        .unwrap();
        assert_eq!(saved.len(), 2);
        assert_eq!(saved[0].skill_name, "alpha");
        assert!(!saved[0].enabled);
        assert_eq!(saved[1].skill_name, "zeta");
        assert!(saved[1].enabled);

        // Replacing removes omitted skills and updates existing ones
        let updated = replace_for_bot(
            &conn,
            "bot-1",
            &[BotSkillInput {
                skill_name: "alpha".into(),
                source_path: "/home/u/.agents/skills/alpha".into(),
                enabled: true,
            }],
        )
        .unwrap();
        assert_eq!(updated.len(), 1);
        assert_eq!(updated[0].skill_name, "alpha");
        assert_eq!(updated[0].source_path, "/home/u/.agents/skills/alpha");
        assert!(updated[0].enabled);

        // Deleting the Bot cascades to bot_skills
        conn.execute("DELETE FROM terminal_bots WHERE id = 'bot-1'", [])
            .unwrap();
        assert!(list_for_bot(&conn, "bot-1").unwrap().is_empty());
    }
}
