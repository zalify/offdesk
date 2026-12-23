//! Progress a Bot reports (`offdesk run progress` / `offdesk report`) written into the log
//! of the work item its terminal is on, as `progress` events.
//!
//! A terminal is "on" an item when its session's `task_ref` names the item (`#51`), or
//! when the Bot last made, worked, asked about, commented on or handed back that item
//! from this terminal (`bot_item_terminals`). Only what the agent reports itself is
//! written, never terminal output. The same text is never written twice in a row, and
//! reports less than a minute apart are merged into one event.

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

use super::bot_text::clean_text;
use super::bot_work_items::{append_event, clip, find_item, is_open_status, WorkItemRow};
use super::terminal_bots::{find_bot_for_terminal, Actor};

/// Reports this close together become one event (the latest text, every PR link kept).
pub const PROGRESS_MERGE_MS: i64 = 60_000;
/// Longest progress text kept on an event.
pub const MAX_PROGRESS_TEXT: usize = 600;
/// At most this many PR links on one event.
const MAX_PR_LINKS: usize = 8;
/// The source of a report read off a command the agent ran (tests, a build, a PR), not
/// its own words.
pub const MILESTONE: &str = "milestone";
const MILESTONE_JOIN: &str = " → ";

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS bot_item_terminals (
            terminal_id TEXT PRIMARY KEY,
            item_id TEXT NOT NULL REFERENCES bot_work_items(id) ON DELETE CASCADE,
            linked_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_bot_item_terminals_item ON bot_item_terminals(item_id);
        ",
    )
}

/// Remember that `terminal_id` is working on `item_id` (the latest item wins).
pub fn link_terminal(
    conn: &Connection,
    terminal_id: &str,
    item_id: &str,
    now: i64,
) -> rusqlite::Result<()> {
    let terminal_id = terminal_id.trim();
    if terminal_id.is_empty() {
        return Ok(());
    }
    conn.execute(
        "INSERT INTO bot_item_terminals (terminal_id, item_id, linked_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(terminal_id) DO UPDATE SET item_id = excluded.item_id, linked_at = excluded.linked_at",
        params![terminal_id, item_id, now],
    )?;
    Ok(())
}

/// Link a Bot's terminal to an item it just touched. Owner and system actions, and
/// terminals that aren't the item's Bot, link nothing.
pub fn link_if_bot(
    conn: &Connection,
    actor: &Actor,
    terminal_id: Option<&str>,
    item: &WorkItemRow,
    now: i64,
) -> rusqlite::Result<()> {
    match (actor, terminal_id) {
        (Actor::Bot(bot_id), Some(terminal)) if *bot_id == item.bot_id => {
            link_terminal(conn, terminal, &item.id, now)
        }
        _ => Ok(()),
    }
}

/// The open item of `user_id` the terminal is working on, if any: its session's
/// `task_ref` when that names one of the Bot's items (`#51`, `51` or the item id),
/// otherwise the item it was last linked to.
pub fn item_for_terminal(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
) -> rusqlite::Result<Option<WorkItemRow>> {
    let Some(bot) = find_bot_for_terminal(conn, user_id, terminal_id)? else {
        return Ok(None);
    };
    let usable = |item: Option<WorkItemRow>| {
        item.filter(|it| it.bot_id == bot.id && is_open_status(&it.status))
    };
    let task_ref: Option<String> = conn
        .query_row(
            "SELECT task_ref FROM terminal_bot_sessions WHERE terminal_id = ?1",
            params![terminal_id],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    if let Some(key) = task_ref.as_deref().and_then(item_key_from_task_ref) {
        if let Some(item) = usable(find_item(conn, user_id, &key)?) {
            return Ok(Some(item));
        }
    }
    let linked: Option<String> = conn
        .query_row(
            "SELECT item_id FROM bot_item_terminals WHERE terminal_id = ?1",
            params![terminal_id],
            |r| r.get(0),
        )
        .optional()?;
    match linked {
        Some(id) => Ok(usable(find_item(conn, user_id, &id)?)),
        None => Ok(None),
    }
}

/// A session `task_ref` that may name a work item: its ref (`OFF-187`, `ODK-3`), its id, or
/// the number it had (`#51`, `51`).
pub fn item_key_from_task_ref(task_ref: &str) -> Option<String> {
    let key = task_ref.trim().trim_start_matches('#');
    if key.is_empty() {
        return None;
    }
    if key.bytes().all(|b| b.is_ascii_digit()) {
        return Some(key.to_string());
    }
    if offdesk_protocol::LocalTaskRef::parse_ref(key).is_some() {
        return Some(key.to_string());
    }
    // A uuid (what `find_item` also accepts): 36 chars of hex and dashes.
    if key.len() == 36 && key.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Some(key.to_string());
    }
    None
}

/// GitHub pull request links in `text`, in order, each once.
pub fn pr_links(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for raw in text.split(|c: char| {
        c.is_whitespace()
            || matches!(
                c,
                '(' | ')'
                    | '<'
                    | '>'
                    | '['
                    | ']'
                    | '"'
                    | '\''
                    | '`'
                    | '，'
                    | '。'
                    | '、'
                    | '）'
                    | '（'
            )
    }) {
        let start = match raw
            .find("https://github.com/")
            .or_else(|| raw.find("http://github.com/"))
        {
            Some(i) => i,
            None => continue,
        };
        let candidate = &raw[start..];
        if let Some(url) = normalize_pr_url(candidate) {
            if !out.contains(&url) && out.len() < MAX_PR_LINKS {
                out.push(url);
            }
        }
    }
    out
}

/// `https://github.com/<owner>/<repo>/pull/<n>` (anything after the number dropped), or
/// `None` when the link isn't a pull request.
fn normalize_pr_url(candidate: &str) -> Option<String> {
    let rest = candidate
        .strip_prefix("https://github.com/")
        .or_else(|| candidate.strip_prefix("http://github.com/"))?;
    let mut parts = rest.split('/');
    let owner = parts.next().filter(|s| valid_slug(s))?;
    let repo = parts.next().filter(|s| valid_slug(s))?;
    if parts.next()? != "pull" {
        return None;
    }
    let number: String = parts
        .next()?
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect();
    if number.is_empty() {
        return None;
    }
    Some(format!("https://github.com/{owner}/{repo}/pull/{number}"))
}

fn valid_slug(s: &str) -> bool {
    !s.is_empty()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

/// What to do with a new report, given the item's latest event. Pure, so the rules are
/// unit tested without a database.
#[derive(Debug, PartialEq)]
pub enum ProgressAction {
    /// Same text as the latest progress: nothing to write.
    Skip,
    /// The latest event is progress less than a minute old: fold the report into it.
    Merge,
    /// Write a new `progress` event.
    Append,
}

/// `last` is the item's latest event as `(kind, payload, at)`; `last_progress_text` the
/// text of its latest `progress` event anywhere in the log.
pub fn progress_action(
    last: Option<(&str, &Value, i64)>,
    last_progress_text: Option<&str>,
    text: &str,
    now: i64,
) -> ProgressAction {
    if last_progress_text == Some(text) {
        return ProgressAction::Skip;
    }
    match last {
        Some(("progress", _, at)) if now - at < PROGRESS_MERGE_MS => ProgressAction::Merge,
        _ => ProgressAction::Append,
    }
}

/// One report from the agent: its text, an optional link it gave, and where it came
/// from (`progress`, `note`, `blocked`, `finished`).
pub struct ProgressReport<'a> {
    pub text: &'a str,
    pub link: Option<&'a str>,
    pub source: &'a str,
}

/// Write `report` into the log of the item the terminal is on. Returns the item when an
/// event was written or merged, `None` when there's no item or nothing new to say.
pub fn record_progress(
    conn: &Connection,
    user_id: &str,
    terminal_id: &str,
    report: &ProgressReport<'_>,
    now: i64,
) -> rusqlite::Result<Option<WorkItemRow>> {
    let text = clip(clean_text(report.text, false).trim(), MAX_PROGRESS_TEXT);
    if text.is_empty() {
        return Ok(None);
    }
    let Some(item) = item_for_terminal(conn, user_id, terminal_id)? else {
        return Ok(None);
    };
    let mut links = pr_links(&text);
    if let Some(link) = report.link {
        for url in pr_links(link) {
            if !links.contains(&url) {
                links.push(url);
            }
        }
    }

    let last: Option<(String, String, String, i64)> = conn
        .query_row(
            "SELECT id, kind, payload_json, at FROM bot_work_item_events WHERE item_id = ?1 ORDER BY seq DESC LIMIT 1",
            params![item.id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let last_payload: Option<Value> = last
        .as_ref()
        .map(|(_, _, p, _)| serde_json::from_str(p).unwrap_or(Value::Null));
    // Milestones and the agent's own words are compared and merged each with their own
    // kind: a test run must not replace what the agent just wrote
    let milestone = report.source == MILESTONE;
    let last_progress_text: Option<String> = conn
        .query_row(
            "SELECT payload_json FROM bot_work_item_events WHERE item_id = ?1 AND kind = 'progress'
               AND (COALESCE(json_extract(payload_json, '$.source'), '') = ?2) = ?3
             ORDER BY seq DESC LIMIT 1",
            params![item.id, MILESTONE, milestone],
            |r| r.get::<_, String>(0),
        )
        .optional()?
        .and_then(|p| serde_json::from_str::<Value>(&p).ok())
        .and_then(|p| p.get("text").and_then(Value::as_str).map(str::to_string));

    // Of milestones merged into one line, the latest is what a repeat is compared with
    let last_said = last_progress_text.as_deref().map(|said| match milestone {
        true => said.rsplit(MILESTONE_JOIN).next().unwrap_or(said),
        false => said,
    });
    let same_kind = last_payload
        .as_ref()
        .is_some_and(|p| (p["source"] == MILESTONE) == milestone);
    let action = progress_action(
        last.as_ref()
            .zip(last_payload.as_ref())
            .filter(|_| same_kind)
            .map(|((_, kind, _, at), payload)| (kind.as_str(), payload, *at)),
        last_said,
        &text,
        now,
    );
    // Tests and then a PR within a minute are both worth keeping
    let text = match (&action, last_progress_text) {
        (ProgressAction::Merge, Some(said)) if milestone => {
            clip(&format!("{said}{MILESTONE_JOIN}{text}"), MAX_PROGRESS_TEXT)
        }
        _ => text,
    };
    let tx = conn.unchecked_transaction()?;
    match action {
        ProgressAction::Skip => return Ok(None),
        ProgressAction::Merge => {
            let (event_id, _, _, _) = last.as_ref().expect("merge needs a last event");
            let mut merged = links.clone();
            if let Some(previous) = last_payload
                .as_ref()
                .and_then(|p| p.get("links"))
                .and_then(Value::as_array)
            {
                for url in previous.iter().filter_map(Value::as_str).rev() {
                    if !merged.iter().any(|u| u == url) {
                        merged.insert(0, url.to_string());
                    }
                }
            }
            merged.truncate(MAX_PR_LINKS);
            let payload = json!({ "text": text, "links": merged, "source": report.source });
            tx.execute(
                "UPDATE bot_work_item_events SET payload_json = ?1, at = ?2 WHERE id = ?3",
                params![payload.to_string(), now, event_id],
            )?;
        }
        ProgressAction::Append => {
            let payload = json!({ "text": text, "links": links, "source": report.source });
            append_event(
                &tx,
                &item.id,
                "progress",
                &Actor::Bot(item.bot_id.clone()),
                payload,
                now,
            )?;
        }
    }
    tx.execute(
        "UPDATE bot_work_items SET updated_at = ?1 WHERE id = ?2",
        params![now, item.id],
    )?;
    tx.commit()?;
    Ok(Some(item))
}

/// The line written for an `offdesk run progress` step: `3/7 · current step`.
pub fn progress_step_text(done: u32, total: u32, current: Option<&str>) -> String {
    match current.map(str::trim).filter(|c| !c.is_empty()) {
        Some(current) if total > 0 => format!("{done}/{total} · {current}"),
        Some(current) => current.to_string(),
        None if total > 0 => format!("{done}/{total}"),
        None => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bot_work_items::{create_item, list_events, update_item, ItemPatch, NewItem};
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, attach_session, AdoptRequest};

    fn bot(conn: &Connection, term: &str, name: &str) -> String {
        add_terminal(conn, term, "m1");
        adopt_terminal(
            conn,
            "u1",
            &AdoptRequest {
                terminal_id: term,
                name,
                role: None,
                handle: None,
                space_id: None,
                is_manager: false,
            },
        )
        .unwrap()
        .id
    }

    fn make(conn: &Connection, bot_id: &str, title: &str) -> WorkItemRow {
        let new = NewItem {
            title,
            body: "",
            done_means: "",
            status: None,
        };
        create_item(conn, "u1", &Actor::Bot(bot_id.into()), None, &new).unwrap()
    }

    fn note<'a>(text: &'a str) -> ProgressReport<'a> {
        ProgressReport {
            text,
            link: None,
            source: "note",
        }
    }

    fn progress_events(conn: &Connection, item: &WorkItemRow) -> Vec<Value> {
        list_events(conn, &item.id)
            .unwrap()
            .into_iter()
            .filter(|e| e.kind == "progress")
            .map(|e| e.payload)
            .collect()
    }

    #[test]
    fn pr_links_are_found_normalized_and_deduplicated() {
        let text = "PR https://github.com/zalify/Offdesk/pull/1196 opened (see https://github.com/zalify/Offdesk/pull/1196/files)，\
                    issue https://github.com/zalify/Offdesk/issues/3, other <https://github.com/a/b/pull/7>";
        assert_eq!(
            pr_links(text),
            [
                "https://github.com/zalify/Offdesk/pull/1196",
                "https://github.com/a/b/pull/7"
            ]
        );
        assert!(pr_links("no links here").is_empty());
        assert!(pr_links("https://github.com/zalify/Offdesk/pull/").is_empty());
    }

    #[test]
    fn task_refs_that_name_local_items() {
        assert_eq!(item_key_from_task_ref("#51").as_deref(), Some("51"));
        assert_eq!(item_key_from_task_ref(" 7 ").as_deref(), Some("7"));
        assert_eq!(item_key_from_task_ref("OFF-187").as_deref(), Some("OFF-187"));
        assert_eq!(item_key_from_task_ref("todo:abc"), None);
        assert_eq!(item_key_from_task_ref(""), None);
        let id = "ad45ab29-1111-4222-8333-944455556666";
        assert_eq!(item_key_from_task_ref(id).as_deref(), Some(id));
    }

    #[test]
    fn pure_progress_action_rules() {
        let p = json!({ "text": "a" });
        assert_eq!(progress_action(None, None, "a", 0), ProgressAction::Append);
        assert_eq!(
            progress_action(Some(("progress", &p, 0)), Some("a"), "a", 1_000),
            ProgressAction::Skip
        );
        assert_eq!(
            progress_action(Some(("progress", &p, 0)), Some("a"), "b", 59_999),
            ProgressAction::Merge
        );
        assert_eq!(
            progress_action(Some(("progress", &p, 0)), Some("a"), "b", 60_000),
            ProgressAction::Append
        );
        // Something else happened in between: a new event, even within the minute.
        assert_eq!(
            progress_action(Some(("commented", &p, 0)), Some("a"), "b", 1_000),
            ProgressAction::Append
        );
        // The same text as the last progress is skipped even after other events.
        assert_eq!(
            progress_action(Some(("commented", &p, 0)), Some("a"), "a", 999_999),
            ProgressAction::Skip
        );
    }

    #[test]
    fn step_text() {
        assert_eq!(
            progress_step_text(3, 7, Some("pnpm build")),
            "3/7 · pnpm build"
        );
        assert_eq!(progress_step_text(0, 0, Some("截图")), "截图");
        assert_eq!(progress_step_text(2, 5, None), "2/5");
        assert_eq!(progress_step_text(0, 0, None), "");
    }

    #[test]
    fn progress_goes_to_the_linked_item_once_and_merges_within_a_minute() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "Alpha");
        let item = make(&conn, &a, "圣诞充值包买一送一");
        // Not linked yet: nothing written.
        assert_eq!(
            record_progress(&conn, "u1", "t1", &note("全量测试 6,881/6,881 全过"), 1_000).unwrap(),
            None
        );

        link_terminal(&conn, "t1", &item.id, 1_000).unwrap();
        assert!(record_progress(
            &conn,
            "u1",
            "t1",
            &note("全量测试 6,881/6,881 全过"),
            10_000
        )
        .unwrap()
        .is_some());
        // Same text again: skipped.
        assert_eq!(
            record_progress(
                &conn,
                "u1",
                "t1",
                &note("全量测试 6,881/6,881 全过"),
                20_000
            )
            .unwrap(),
            None
        );
        // A new line inside the minute is folded into the same event, PR links kept.
        let pr = ProgressReport {
            text: "PR 已开",
            link: Some("https://github.com/zalify/Offdesk/pull/1196"),
            source: "note",
        };
        record_progress(&conn, "u1", "t1", &pr, 30_000).unwrap();
        record_progress(&conn, "u1", "t1", &note("正在跑 pnpm build"), 40_000).unwrap();
        let events = progress_events(&conn, &item);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["text"], "正在跑 pnpm build");
        assert_eq!(
            events[0]["links"],
            json!(["https://github.com/zalify/Offdesk/pull/1196"])
        );

        // More than a minute later: a new event.
        record_progress(&conn, "u1", "t1", &note("截 7 张实机图"), 200_000).unwrap();
        let events = progress_events(&conn, &item);
        assert_eq!(events.len(), 2);
        assert_eq!(events[1]["text"], "截 7 张实机图");
        let all = list_events(&conn, &item.id).unwrap();
        let last = all.last().unwrap();
        assert_eq!(
            (last.actor_kind.as_str(), last.actor_ref.as_deref()),
            ("bot", Some(a.as_str()))
        );
        assert_eq!(last.actor_name.as_deref(), Some("Alpha"));
    }

    #[test]
    fn task_ref_wins_and_closed_or_foreign_items_get_nothing() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "Alpha");
        let b = bot(&conn, "t2", "Beta");
        let first = make(&conn, &a, "first");
        let second = make(&conn, &a, "second");
        let theirs = make(&conn, &b, "theirs");
        add_terminal(&conn, "t1b", "m1");
        attach_session(&conn, "u1", &a, "t1b", Some(&format!("#{}", second.number))).unwrap();
        link_terminal(&conn, "t1b", &first.id, 0).unwrap();
        assert_eq!(
            item_for_terminal(&conn, "u1", "t1b").unwrap().map(|i| i.id),
            Some(second.id.clone())
        );

        // A link to another Bot's item is ignored.
        link_terminal(&conn, "t1", &theirs.id, 0).unwrap();
        assert_eq!(item_for_terminal(&conn, "u1", "t1").unwrap(), None);

        // Closed items take no progress.
        link_terminal(&conn, "t1", &first.id, 0).unwrap();
        update_item(
            &conn,
            "u1",
            &Actor::Owner,
            &first.id,
            &ItemPatch {
                status: Some("canceled"),
                note: Some("dropped"),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(
            record_progress(&conn, "u1", "t1", &note("still going"), 0).unwrap(),
            None
        );
        // Unknown terminals and other users get nothing.
        assert_eq!(item_for_terminal(&conn, "u1", "nope").unwrap(), None);
        assert_eq!(item_for_terminal(&conn, "u2", "t1b").unwrap(), None);
    }

    #[test]
    fn link_if_bot_only_links_the_items_own_bot() {
        let conn = test_conn();
        let a = bot(&conn, "t1", "Alpha");
        let b = bot(&conn, "t2", "Beta");
        let item = make(&conn, &a, "x");
        link_if_bot(&conn, &Actor::Owner, Some("t1"), &item, 0).unwrap();
        link_if_bot(&conn, &Actor::Bot(b.clone()), Some("t2"), &item, 0).unwrap();
        assert_eq!(item_for_terminal(&conn, "u1", "t1").unwrap(), None);
        link_if_bot(&conn, &Actor::Bot(a.clone()), Some("t1"), &item, 0).unwrap();
        assert_eq!(
            item_for_terminal(&conn, "u1", "t1").unwrap().map(|i| i.id),
            Some(item.id)
        );
    }

    #[test]
    fn milestones_join_up_and_leave_the_agents_words_alone() {
        let conn = test_conn();
        let bot_id = bot(&conn, "t1", "Alpha");
        let new = NewItem { title: "x", body: "", done_means: "", status: None };
        let item = create_item(&conn, "u1", &Actor::Bot(bot_id), None, &new).unwrap();
        link_terminal(&conn, "t1", &item.id, 0).unwrap();
        let say = |text: &str, source: &str, at: i64| {
            record_progress(&conn, "u1", "t1", &ProgressReport { text, link: None, source }, at).unwrap();
        };
        say("found the cause", "note", 1_000);
        say("✗ cargo test", MILESTONE, 2_000);
        say("✓ cargo test", MILESTONE, 3_000);
        say("✓ cargo test", MILESTONE, 4_000);
        say("PR #9", MILESTONE, 5_000);
        say("ready", "note", 6_000);
        let said: Vec<String> = list_events(&conn, &item.id)
            .unwrap()
            .iter()
            .filter(|e| e.kind == "progress")
            .map(|e| e.payload["text"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(said, ["found the cause", "✗ cargo test → ✓ cargo test → PR #9", "ready"]);
    }
}
