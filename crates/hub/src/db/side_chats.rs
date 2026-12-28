//! Side chats (支线对话): a conversation branched off another one to handle something on
//! the side. The row ties the side chat's terminal to the conversation it came from and
//! keeps where it stands: `active` -> `review` (the agent says it's done) -> `done` (the
//! person confirmed; it folds away). The agent may only move its own side chat between
//! `active` and `review`; closing one is the person's call.

use offdesk_protocol::{SideChatInfo, SideChatState};
use rusqlite::{params, Connection, OptionalExtension};

use super::now_ms;

/// The longest summary an agent may leave when it hands a side chat back.
pub const MAX_SUMMARY: usize = 300;

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS side_chats (
            terminal_id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            parent_terminal_id TEXT NOT NULL,
            state TEXT NOT NULL DEFAULT 'active',
            summary TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_side_chats_user ON side_chats(user_id);
        CREATE INDEX IF NOT EXISTS idx_side_chats_parent ON side_chats(parent_terminal_id);
        ",
    )
}

fn row_to_info(row: &rusqlite::Row<'_>) -> rusqlite::Result<SideChatInfo> {
    let state: String = row.get(2)?;
    Ok(SideChatInfo {
        terminal_id: row.get(0)?,
        parent_terminal_id: row.get(1)?,
        state: SideChatState::parse(&state).unwrap_or_default(),
        summary: row.get(3)?,
        created_at_ms: row.get(4)?,
        updated_at_ms: row.get(5)?,
        title: row.get(6)?,
        machine_id: row.get(7)?,
    })
}

const COLUMNS: &str = "s.terminal_id, s.parent_terminal_id, s.state, s.summary, s.created_at, s.updated_at, \
     COALESCE(NULLIF(TRIM(t.custom_title), ''), NULLIF(TRIM(t.title), ''), NULLIF(TRIM(a.title), '')), \
     COALESCE(t.machine_id, a.machine_id)";

/// Record a side chat (again: a second register of the same terminal keeps its state).
pub fn register(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
    parent_terminal_id: &str,
) -> rusqlite::Result<SideChatInfo> {
    let now = now_ms();
    conn.execute(
        "INSERT INTO side_chats (terminal_id, user_id, parent_terminal_id, state, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'active', ?4, ?4)
         ON CONFLICT(terminal_id) DO UPDATE SET parent_terminal_id = excluded.parent_terminal_id",
        params![terminal_id, user_id, parent_terminal_id, now],
    )?;
    find(conn, user_id, terminal_id).map(|found| found.expect("just written"))
}

pub fn find(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
) -> rusqlite::Result<Option<SideChatInfo>> {
    conn.query_row(
        &format!(
            "SELECT {COLUMNS} FROM side_chats s
             LEFT JOIN terminal_sessions t ON t.id = s.terminal_id
             LEFT JOIN agent_sessions a ON a.id = s.terminal_id
             WHERE s.user_id = ?1 AND s.terminal_id = ?2"
        ),
        params![user_id, terminal_id],
        row_to_info,
    )
    .optional()
}

/// The user's side chats / clones whose backing terminal or structured session still exists.
pub fn list_for_user(conn: &Connection, user_id: &str) -> rusqlite::Result<Vec<SideChatInfo>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM side_chats s
         LEFT JOIN terminal_sessions t ON t.id = s.terminal_id
         LEFT JOIN agent_sessions a ON a.id = s.terminal_id
         WHERE s.user_id = ?1
           AND ((t.id IS NOT NULL AND t.destroyed_at IS NULL) OR a.id IS NOT NULL)
         ORDER BY s.created_at"
    ))?;
    let rows = stmt.query_map(params![user_id], row_to_info)?;
    rows.collect()
}

/// Side chats / clones of one conversation that are not done yet.
pub fn open_count(
    conn: &Connection,
    user_id: &str,
    parent_terminal_id: &str,
) -> rusqlite::Result<usize> {
    conn.query_row(
        "SELECT COUNT(*) FROM side_chats s
         WHERE s.user_id = ?1 AND s.parent_terminal_id = ?2 AND s.state != 'done'
           AND (
             EXISTS (SELECT 1 FROM terminal_sessions t
                     WHERE t.id = s.terminal_id AND t.destroyed_at IS NULL)
             OR EXISTS (SELECT 1 FROM agent_sessions a
                        WHERE a.id = s.terminal_id)
           )",
        params![user_id, parent_terminal_id],
        |r| r.get::<_, i64>(0),
    )
    .map(|n| n as usize)
}

/// Move a side chat to `state`. A summary is kept with `review`; `active` clears it.
pub fn set_state(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
    state: SideChatState,
    summary: Option<&str>,
) -> rusqlite::Result<Option<SideChatInfo>> {
    let summary = match state {
        SideChatState::Active => None,
        _ => summary.map(str::to_string),
    };
    let changed = conn.execute(
        "UPDATE side_chats
         SET state = ?3,
             summary = CASE WHEN ?3 = 'active' THEN NULL ELSE COALESCE(?4, summary) END,
             updated_at = ?5
         WHERE user_id = ?1 AND terminal_id = ?2",
        params![user_id, terminal_id, state.as_str(), summary, now_ms()],
    )?;
    if changed == 0 {
        return Ok(None);
    }
    find(conn, user_id, terminal_id)
}

/// 转为主对话: the conversation is no longer a side chat.
pub fn remove(conn: &Connection, user_id: &str, terminal_id: &str) -> rusqlite::Result<bool> {
    conn.execute(
        "DELETE FROM side_chats WHERE user_id = ?1 AND terminal_id = ?2",
        params![user_id, terminal_id],
    )
    .map(|n| n > 0)
}

/// Rewire any `side_chats` references from `old_id` to `new_id` (both when the upgraded
/// conversation itself is a side chat and when it is the parent of other side chats).
/// Returns `(rewired_self, rewired_children)` so callers can broadcast `SideChatUpdated`.
pub fn rewire_terminal_id(
    conn: &Connection,
    user_id: &str,
    old_id: &str,
    new_id: &str,
) -> rusqlite::Result<(Option<SideChatInfo>, Vec<SideChatInfo>)> {
    let old_clean = old_id.trim();
    let new_clean = new_id.trim();
    if old_clean.is_empty() || new_clean.is_empty() || old_clean == new_clean {
        return Ok((None, Vec::new()));
    }
    let now = now_ms();

    let self_changed = conn.execute(
        "UPDATE side_chats
         SET terminal_id = ?3, updated_at = ?4
         WHERE user_id = ?1 AND terminal_id = ?2",
        params![user_id, old_clean, new_clean, now],
    )?;
    let self_info = if self_changed > 0 {
        find(conn, user_id, new_clean)?
    } else {
        None
    };

    let mut child_ids = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT terminal_id FROM side_chats
             WHERE user_id = ?1 AND parent_terminal_id = ?2",
        )?;
        let rows = stmt.query_map(params![user_id, old_clean], |r| r.get::<_, String>(0))?;
        for row in rows {
            child_ids.push(row?);
        }
    }
    let mut children = Vec::new();
    if !child_ids.is_empty() {
        conn.execute(
            "UPDATE side_chats
             SET parent_terminal_id = ?3, updated_at = ?4
             WHERE user_id = ?1 AND parent_terminal_id = ?2",
            params![user_id, old_clean, new_clean, now],
        )?;
        for cid in child_ids {
            if let Some(info) = find(conn, user_id, &cid)? {
                children.push(info);
            }
        }
    }

    Ok((self_info, children))
}

/// A side chat's title: what it's for, at most `SIDE_CHAT_TITLE_MAX` characters, one line,
/// no quotes or emoji (a phone's list row has room for about that much). Refused, never cut.
pub fn check_title(raw: &str) -> Result<String, String> {
    let title = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.is_empty() {
        return Err("The title is empty".into());
    }
    let width = display_width(&title);
    let max = offdesk_protocol::SIDE_CHAT_TITLE_MAX;
    if width > max * 2 {
        return Err(format!(
            "The title is too long for a phone's list row: keep it to {max} Chinese characters or {} letters (what the side chat is for, e.g. 查 OTA 失败原因)",
            max * 2
        ));
    }
    let banned = |c: char| {
        matches!(c, '"' | '\'' | '“' | '”' | '‘' | '’' | '「' | '」' | '`')
            || c.is_control()
            || ('\u{1F000}'..='\u{1FAFF}').contains(&c)
            || ('\u{2600}'..='\u{27BF}').contains(&c)
            || c == '\u{FE0F}'
    };
    if title.chars().any(banned) {
        return Err("Leave quotes and emoji out of the title".into());
    }
    Ok(title)
}

/// Columns on screen: CJK and fullwidth characters take two, everything else one.
fn display_width(text: &str) -> usize {
    text.chars()
        .map(|c| {
            let wide = matches!(c as u32,
                0x1100..=0x115F | 0x2E80..=0x303E | 0x3041..=0x33FF | 0x3400..=0x4DBF
                | 0x4E00..=0x9FFF | 0xA000..=0xA4CF | 0xAC00..=0xD7A3 | 0xF900..=0xFAFF
                | 0xFE30..=0xFE4F | 0xFF00..=0xFF60 | 0xFFE0..=0xFFE6);
            if wide {
                2
            } else {
                1
            }
        })
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE terminal_sessions (
                 id TEXT PRIMARY KEY,
                 machine_id TEXT NOT NULL DEFAULT 'm1',
                 title TEXT NOT NULL DEFAULT '',
                 custom_title TEXT,
                 destroyed_at INTEGER
             );
             CREATE TABLE agent_sessions (
                 id TEXT PRIMARY KEY,
                 machine_id TEXT NOT NULL DEFAULT 'm1',
                 title TEXT NOT NULL DEFAULT ''
             );
             INSERT INTO terminal_sessions (id, title) VALUES ('main', 'Main'), ('side', 'Side'), ('side2', 'Side 2');",
        )
        .unwrap();
        init_schema(&conn).unwrap();
        conn
    }

    #[test]
    fn a_side_chat_goes_from_active_to_review_to_done() {
        let conn = db();
        let info = register(&conn, "u", "side", "main").unwrap();
        assert_eq!(
            (info.parent_terminal_id.as_str(), info.state),
            ("main", SideChatState::Active)
        );
        assert_eq!(open_count(&conn, "u", "main").unwrap(), 1);

        let review = set_state(
            &conn,
            "u",
            "side",
            SideChatState::Review,
            Some("Found it: the token expired"),
        )
        .unwrap()
        .unwrap();
        assert_eq!(review.state, SideChatState::Review);
        assert_eq!(
            review.summary.as_deref(),
            Some("Found it: the token expired")
        );
        // Done keeps what it delivered; it no longer counts as open
        let done = set_state(&conn, "u", "side", SideChatState::Done, None)
            .unwrap()
            .unwrap();
        assert_eq!(done.summary.as_deref(), Some("Found it: the token expired"));
        assert_eq!(open_count(&conn, "u", "main").unwrap(), 0);
        // Sent back: active again, summary gone
        let back = set_state(&conn, "u", "side", SideChatState::Active, None)
            .unwrap()
            .unwrap();
        assert_eq!((back.state, back.summary), (SideChatState::Active, None));

        // Another user's, or a terminal that isn't one: nothing
        assert!(set_state(&conn, "v", "side", SideChatState::Done, None)
            .unwrap()
            .is_none());
        assert!(find(&conn, "v", "side").unwrap().is_none());
        // A second register keeps the state
        set_state(&conn, "u", "side", SideChatState::Review, None).unwrap();
        assert_eq!(
            register(&conn, "u", "side", "main").unwrap().state,
            SideChatState::Review
        );
    }

    #[test]
    fn closed_terminals_drop_out_and_removing_unnests() {
        let conn = db();
        register(&conn, "u", "side", "main").unwrap();
        register(&conn, "u", "side2", "main").unwrap();
        conn.execute(
            "UPDATE terminal_sessions SET destroyed_at = 1 WHERE id = 'side2'",
            [],
        )
        .unwrap();
        let listed = list_for_user(&conn, "u").unwrap();
        assert_eq!(
            listed
                .iter()
                .map(|s| s.terminal_id.as_str())
                .collect::<Vec<_>>(),
            ["side"]
        );
        assert_eq!(open_count(&conn, "u", "main").unwrap(), 1);
        assert!(remove(&conn, "u", "side").unwrap());
        assert!(!remove(&conn, "u", "side").unwrap());
        assert!(list_for_user(&conn, "u").unwrap().is_empty());
    }

    #[test]
    fn titles_are_short_plain_and_never_cut() {
        assert_eq!(
            check_title("  查 OTA   失败原因 ").unwrap(),
            "查 OTA 失败原因"
        );
        assert_eq!(check_title("本周更新汇总").unwrap(), "本周更新汇总");
        assert!(check_title("").is_err());
        assert!(check_title("这是一个明显超过十二个字的支线标题").is_err());
        assert!(check_title("十二个字的支线标题刚刚好").is_ok());
        assert!(
            check_title("Fix the OTA update bug").is_ok(),
            "22 letters fit"
        );
        assert!(check_title("Fix the flaky OTA update bug").is_err());
        assert!(check_title("「发布图」").is_err());
        assert!(check_title("发布图 🎉").is_err());
        assert!(
            check_title("a\nb").is_ok(),
            "whitespace collapses to one line"
        );
    }

    #[test]
    fn rewire_terminal_id_updates_self_and_children_atomically() {
        let conn = db();
        register(&conn, "u", "side", "main").unwrap();
        set_state(&conn, "u", "side", SideChatState::Review, Some("Ready")).unwrap();
        conn.execute(
            "INSERT INTO agent_sessions (id, title) VALUES ('sess-main', 'Main S'), ('sess-side', 'Side S')",
            [],
        )
        .unwrap();

        let (rewired_self, rewired_children) =
            rewire_terminal_id(&conn, "u", "side", "sess-side").unwrap();
        let self_info = rewired_self.expect("rewired self");
        assert_eq!(self_info.terminal_id, "sess-side");
        assert_eq!(self_info.state, SideChatState::Review);
        assert_eq!(self_info.summary.as_deref(), Some("Ready"));
        assert!(rewired_children.is_empty());

        let (parent_self, children) =
            rewire_terminal_id(&conn, "u", "main", "sess-main").unwrap();
        assert!(parent_self.is_none());
        assert_eq!(children.len(), 1);
        assert_eq!(children[0].terminal_id, "sess-side");
        assert_eq!(children[0].parent_terminal_id, "sess-main");
    }
}
