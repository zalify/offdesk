//! What the 助理 page shows per Bot without opening its conversation: the latest message
//! preview (`bot_previews`, refreshed by a hub task from a transcript tail) and which
//! Bots the person has looked at since (`bot_seen`, per user, synced across devices).
//!
//! Both tables are additive. A preview is a cache: losing it only blanks the list line
//! until the next refresh.

use std::collections::HashMap;

use offdesk_protocol::{AgentMessage, AgentMessageRole};
use rusqlite::{params, Connection, OptionalExtension};

use super::bot_text;

/// The line the hub types in front of the user's text (see `routes::dispatcher`).
pub const OWNER_PREFIX: &str = "[Offdesk] 用户：";
const LEGACY_OWNER_PREFIX: &str = "[Offdesk] 主人：";

pub fn strip_user_prefix(text: &str) -> &str {
    text.strip_prefix(OWNER_PREFIX)
        .or_else(|| text.strip_prefix(LEGACY_OWNER_PREFIX))
        .unwrap_or(text)
}
/// Longest preview, in characters (an ellipsis counts).
pub const MAX_PREVIEW_CHARS: usize = 200;

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bot_previews (
            bot_id TEXT PRIMARY KEY REFERENCES terminal_bots(id) ON DELETE CASCADE,
            last_text TEXT NOT NULL DEFAULT '',
            last_role TEXT NOT NULL DEFAULT '', -- assistant | user | '' (none yet)
            last_at INTEGER,
            refreshed_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS bot_seen (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            bot_id TEXT NOT NULL REFERENCES terminal_bots(id) ON DELETE CASCADE,
            seen_at INTEGER NOT NULL,
            PRIMARY KEY (user_id, bot_id)
        );
        ",
    )
}

/// A Bot's latest message as the list shows it.
#[derive(Debug, Clone, PartialEq)]
pub struct Preview {
    pub text: String,
    /// `"assistant"` or `"user"`.
    pub role: &'static str,
    pub at_ms: Option<i64>,
}

fn one_line(text: &str) -> String {
    let cleaned = bot_text::clean_text(text, false);
    let line = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= MAX_PREVIEW_CHARS {
        return line;
    }
    let mut cut: String = line.chars().take(MAX_PREVIEW_CHARS - 1).collect();
    cut.push('…');
    cut
}

/// The newest assistant-or-user text in a transcript tail (oldest first). Tool lines and
/// empty texts are skipped; the user's 「[Offdesk] 用户：」 prefix is dropped.
pub fn extract_preview(messages: &[AgentMessage]) -> Option<Preview> {
    messages.iter().rev().find_map(|m| {
        let (role, raw) = match m.role {
            AgentMessageRole::Tool => return None,
            AgentMessageRole::Agent => ("assistant", m.text.as_str()),
            AgentMessageRole::User => {
                let t = m.text.trim_start();
                ("user", strip_user_prefix(t))
            }
        };
        let text = one_line(raw);
        (!text.is_empty()).then_some(Preview { text, role, at_ms: m.at_ms })
    })
}

#[derive(Debug, Clone, PartialEq)]
pub struct StoredPreview {
    pub text: String,
    pub role: String,
    pub at_ms: Option<i64>,
    pub refreshed_at: i64,
}

/// Store a refreshed preview. A message without a timestamp keeps the old `last_at` when
/// the text is unchanged, else takes `now`.
pub fn save_preview(conn: &Connection, bot_id: &str, preview: &Preview, now: i64) -> rusqlite::Result<()> {
    let at = match preview.at_ms {
        Some(at) => at,
        None => match get_preview(conn, bot_id)? {
            Some(old) if old.text == preview.text && old.role == preview.role => old.at_ms.unwrap_or(now),
            _ => now,
        },
    };
    conn.execute(
        "INSERT INTO bot_previews (bot_id, last_text, last_role, last_at, refreshed_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(bot_id) DO UPDATE SET
            last_text = excluded.last_text, last_role = excluded.last_role,
            last_at = excluded.last_at, refreshed_at = excluded.refreshed_at",
        params![bot_id, preview.text, preview.role, at, now],
    )?;
    Ok(())
}

/// Note a refresh that found nothing new (empty transcript): keeps the old preview but
/// stops the Bot from looking stale.
pub fn touch_refreshed(conn: &Connection, bot_id: &str, now: i64) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO bot_previews (bot_id, refreshed_at) VALUES (?1, ?2)
         ON CONFLICT(bot_id) DO UPDATE SET refreshed_at = excluded.refreshed_at",
        params![bot_id, now],
    )?;
    Ok(())
}

pub fn get_preview(conn: &Connection, bot_id: &str) -> rusqlite::Result<Option<StoredPreview>> {
    conn.query_row(
        "SELECT last_text, last_role, last_at, refreshed_at FROM bot_previews WHERE bot_id = ?1",
        params![bot_id],
        |r| Ok(StoredPreview { text: r.get(0)?, role: r.get(1)?, at_ms: r.get(2)?, refreshed_at: r.get(3)? }),
    )
    .optional()
}

/// Previews of all of a user's Bots, by Bot id.
pub fn previews_for_user(conn: &Connection, user_id: &str) -> rusqlite::Result<HashMap<String, StoredPreview>> {
    let mut stmt = conn.prepare(
        "SELECT p.bot_id, p.last_text, p.last_role, p.last_at, p.refreshed_at
         FROM bot_previews p JOIN terminal_bots b ON b.id = p.bot_id WHERE b.user_id = ?1",
    )?;
    let rows = stmt.query_map(params![user_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            StoredPreview { text: r.get(1)?, role: r.get(2)?, at_ms: r.get(3)?, refreshed_at: r.get(4)? },
        ))
    })?;
    rows.collect()
}

/// Non-archived Bots with no preview yet or one refreshed before `cutoff`:
/// `(bot id, user id, machine id, terminal id)`.
pub fn stale_bots(conn: &Connection, cutoff: i64) -> rusqlite::Result<Vec<(String, String, String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT b.id, b.user_id, b.machine_id, b.terminal_id FROM terminal_bots b
         LEFT JOIN bot_previews p ON p.bot_id = b.id
         WHERE b.archived_at IS NULL
           AND b.sleep_state NOT IN ('hibernating', 'waking')
           AND (p.bot_id IS NULL OR p.refreshed_at < ?1)",
    )?;
    let rows = stmt.query_map(params![cutoff], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
    rows.collect()
}

/// Non-archived Bots whose terminal's latest agent run is starting or working:
/// `(bot id, user id, machine id, terminal id)`.
pub fn working_bots(conn: &Connection) -> rusqlite::Result<Vec<(String, String, String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT b.id, b.user_id, b.machine_id, b.terminal_id FROM terminal_bots b
         WHERE b.archived_at IS NULL AND (
            SELECT r.status FROM agent_runs r WHERE r.terminal_id = b.terminal_id
            ORDER BY r.started_at DESC, r.rowid DESC LIMIT 1
         ) IN ('starting', 'working')",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
    rows.collect()
}

/// The non-archived Bot on a terminal, whoever owns it: `(bot id, user id, machine id)`.
pub fn bot_on_terminal(conn: &Connection, terminal_id: &str) -> rusqlite::Result<Option<(String, String, String)>> {
    conn.query_row(
        "SELECT id, user_id, machine_id FROM terminal_bots WHERE terminal_id = ?1 AND archived_at IS NULL",
        params![terminal_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
    .optional()
}

// --- seen ----------------------------------------------------------------------------------

/// The person has looked at the Bot's conversation: `seen_at` only moves forward.
pub fn mark_seen(conn: &Connection, user_id: &str, bot_id: &str, now: i64) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO bot_seen (user_id, bot_id, seen_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(user_id, bot_id) DO UPDATE SET seen_at = MAX(seen_at, excluded.seen_at)",
        params![user_id, bot_id, now],
    )?;
    conn.query_row(
        "SELECT seen_at FROM bot_seen WHERE user_id = ?1 AND bot_id = ?2",
        params![user_id, bot_id],
        |r| r.get(0),
    )
}

pub fn seen_for_user(conn: &Connection, user_id: &str) -> rusqlite::Result<HashMap<String, i64>> {
    let mut stmt = conn.prepare("SELECT bot_id, seen_at FROM bot_seen WHERE user_id = ?1")?;
    let rows = stmt.query_map(params![user_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
    rows.collect()
}

/// Unread: the Bot spoke last, after the person last looked (or they never did).
pub fn is_unread(last_role: &str, last_at: Option<i64>, seen_at: Option<i64>) -> bool {
    last_role == "assistant"
        && match (last_at, seen_at) {
            (Some(at), Some(seen)) => at > seen,
            (Some(_), None) => true,
            (None, _) => false,
        }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn msg(role: AgentMessageRole, text: &str, at: Option<i64>) -> AgentMessage {
        AgentMessage { id: "1:0".into(), role, text: text.into(), at_ms: at, tool_name: None, questions: None, plan: None }
    }

    #[test]
    fn preview_is_the_newest_assistant_or_user_text_and_skips_tools() {
        let tail = [
            msg(AgentMessageRole::Agent, "older reply", Some(1)),
            msg(AgentMessageRole::Tool, "Bash: ls", Some(2)),
            msg(AgentMessageRole::Agent, "  done:\n\n  all   green  ", Some(3)),
            msg(AgentMessageRole::Tool, "Read: a.rs", Some(4)),
        ];
        assert_eq!(
            extract_preview(&tail),
            Some(Preview { text: "done: all green".into(), role: "assistant", at_ms: Some(3) })
        );
        assert_eq!(extract_preview(&[msg(AgentMessageRole::Tool, "Bash: ls", None)]), None);
        assert_eq!(extract_preview(&[]), None);
        // An empty reply falls through to the one before
        let tail = [msg(AgentMessageRole::User, "hi", Some(1)), msg(AgentMessageRole::Agent, "  \n ", Some(2))];
        assert_eq!(extract_preview(&tail).unwrap().role, "user");
    }

    #[test]
    fn the_owner_prefix_is_dropped_and_the_role_is_user() {
        let tail = [msg(AgentMessageRole::User, "[Offdesk] 用户：帮我   查一下\n日志", Some(9))];
        assert_eq!(
            extract_preview(&tail),
            Some(Preview { text: "帮我 查一下 日志".into(), role: "user", at_ms: Some(9) })
        );
        // Other user lines keep their text
        let tail = [msg(AgentMessageRole::User, "[Offdesk] 档案已更新", None)];
        assert_eq!(extract_preview(&tail).unwrap().text, "[Offdesk] 档案已更新");
    }

    #[test]
    fn long_previews_are_capped_at_200_characters() {
        let long = "字".repeat(500);
        let p = extract_preview(&[msg(AgentMessageRole::Agent, &long, None)]).unwrap();
        assert_eq!(p.text.chars().count(), MAX_PREVIEW_CHARS);
        assert!(p.text.ends_with('…'));
        let exact = "a".repeat(MAX_PREVIEW_CHARS);
        assert_eq!(extract_preview(&[msg(AgentMessageRole::Agent, &exact, None)]).unwrap().text, exact);
    }

    #[test]
    fn unread_means_the_bot_spoke_last_after_the_person_looked() {
        assert!(is_unread("assistant", Some(10), None), "never seen");
        assert!(is_unread("assistant", Some(10), Some(9)));
        assert!(!is_unread("assistant", Some(10), Some(10)));
        assert!(!is_unread("assistant", Some(10), Some(11)));
        assert!(!is_unread("user", Some(10), None), "the owner's own line is never unread");
        assert!(!is_unread("", None, None));
        assert!(!is_unread("assistant", None, None));
    }
}
