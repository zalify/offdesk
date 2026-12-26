//! The person's to-dos and their list on Offdesk Cloud, kept the same both ways (ODK-297;
//! docs/agent-bridge-protocol.md, "To-dos"). Only for a hub that's connected to one: without
//! it nothing here does anything.
//!
//! Each to-do keeps what its task last looked like there (`base`). What differs from it now
//! was changed here and goes up, that field alone; what Cloud says otherwise was changed there
//! and is taken over. A field changed on both sides while they were apart goes by what's sent:
//! this hub's, except the notes, where Cloud keeps its own and puts ours under the task.
//!
//! The status of a to-do a Bot has isn't sent from here: its item says it (`bot_item_cloud`).

use std::collections::{HashMap, HashSet};

use offdesk_protocol::{LocalTaskRef, TodoInfo, DEFAULT_LOCAL_TASK_PREFIX};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::terminal_bots::Actor;
use super::todos::{self, TodoListFilter, TodoPatch, TodoView, TodoWriteError};
use super::write_tx::WriteTx;
use super::{draft_tags, local_task_refs, now_ms, settings, todo_items};

const CURSOR: &str = "cloud_todos_cursor";
const ACCOUNT: &str = "cloud_todos_account";
const LISTS: &str = "cloud_todos_lists";
/// When the sync first ran: what was closed before stays here.
const SINCE: &str = "cloud_todos_since";

/// One message's changes, and the ids it asks about; a server takes no more.
pub const MAX_CHANGES: usize = 100;
const MAX_IDS: usize = 500;
/// How long a to-do Cloud refused waits before it's sent again.
const RETRY_MS: i64 = 10 * 60_000;
/// A team's task closed longer ago than this isn't asked about any more.
const FOLLOW_MS: i64 = 14 * 24 * 60 * 60_000;
/// Set on a file that's on Cloud already, or that it won't take.
const NOT_SENT: &str = "-";

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS todo_cloud (
            todo_id TEXT PRIMARY KEY REFERENCES todos(id) ON DELETE CASCADE,
            base TEXT,                            -- its task as Cloud last had it (`CloudTask`)
            gone INTEGER NOT NULL DEFAULT 0,      -- no task of theirs any more: left alone
            error TEXT,
            retry_at INTEGER NOT NULL DEFAULT 0
        );
        -- Deleted here, and not yet there
        CREATE TABLE IF NOT EXISTS todo_cloud_deleted (
            task_id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
        );
        -- Comments on to-dos that Cloud has
        CREATE TABLE IF NOT EXISTS todo_cloud_comments (
            comment_id TEXT PRIMARY KEY REFERENCES item_comments(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_todos_cloud_id ON todos(cloud_id) WHERE cloud_id IS NOT NULL;
        ",
    )
}

/// A list on Cloud the person can put tasks on. Their own has no id.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct List {
    #[serde(default)]
    pub id: Option<String>,
    pub key: String,
    pub name: String,
    #[serde(default)]
    pub path: Option<String>,
}

/// Their lists, as Cloud last said. Empty on a hub that was never connected.
pub fn lists(conn: &Connection, user_id: &str) -> rusqlite::Result<Vec<List>> {
    Ok(settings::get_user_setting(conn, user_id, LISTS)?.and_then(|raw| serde_json::from_str(&raw).ok()).unwrap_or_default())
}

/// A task as Cloud sends it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CloudTask {
    pub id: String,
    #[serde(rename = "ref")]
    pub task_ref: String,
    #[serde(default)]
    pub list_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub version: i64,
    pub status: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub due_date: Option<String>,
    #[serde(default)]
    pub recurrence: Option<String>,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub archived_at: Option<i64>,
}

/// What both sides say of a task, in one form: Cloud has a `p1` tag where the hub has a
/// priority, and tags the hub can't hold (`Bug Fix`), which are left out and so left alone.
#[derive(Debug, Clone, PartialEq)]
pub struct Form {
    title: String,
    notes: String,
    status: String,
    priority: u8,
    tags: Vec<String>,
    start_date: Option<String>,
    due_date: Option<String>,
    list_id: Option<String>,
}

/// `p1` is the hub's highest, 3.
fn priority_of(tag: &str) -> Option<u8> {
    match tag.to_ascii_lowercase().as_str() {
        "p1" => Some(3),
        "p2" => Some(2),
        "p3" => Some(1),
        _ => None,
    }
}

fn split_priority(tags: Vec<String>) -> (Vec<String>, u8) {
    let priority = tags.iter().filter_map(|t| priority_of(t)).max().unwrap_or(0);
    (tags.into_iter().filter(|t| priority_of(t).is_none()).collect(), priority)
}

fn has(tags: &[String], tag: &str) -> bool {
    tags.iter().any(|t| t.to_lowercase() == tag.to_lowercase())
}

fn same_tags(a: &[String], b: &[String]) -> bool {
    a.iter().all(|t| has(b, t)) && b.iter().all(|t| has(a, t))
}

impl Form {
    pub fn of_todo(todo: &TodoInfo, lists: &[List]) -> Self {
        let (tags, tagged) = split_priority(todo.tags.clone());
        // One made for a team's list before the hub knew their ids has its key as its group
        let by_key = || lists.iter().find(|l| l.id.is_some() && l.key == todo.project_group).and_then(|l| l.id.clone());
        Self {
            title: todo.title.trim().to_string(),
            notes: todo.notes.trim().to_string(),
            status: if todo.status == "open" { "not-started".into() } else { todo.status.clone() },
            priority: if todo.priority > 0 { todo.priority } else { tagged },
            tags,
            start_date: todo.start_date.clone(),
            due_date: todo.due_date.clone(),
            list_id: todo.list_id.clone().or_else(|| if todo.cloud_id.is_none() { by_key() } else { None }),
        }
    }

    fn of_task(task: &CloudTask) -> Self {
        let (title, notes) = (task.title.trim().to_string(), task.notes.trim().to_string());
        let (tags, priority) = split_priority(task.tags.clone());
        let mut kept: Vec<String> = tags.iter().filter_map(|t| draft_tags::normalize_tags(std::slice::from_ref(t)).ok()).flatten().collect();
        kept.truncate(draft_tags::MAX_EXPLICIT_TAGS);
        let (tags, _) = draft_tags::merge(&kept, &format!("{title}\n{notes}"));
        let (tags, _) = split_priority(tags);
        Self {
            title,
            notes,
            status: task.status.clone(),
            priority,
            tags,
            start_date: task.start_date.clone(),
            due_date: task.due_date.clone(),
            list_id: task.list_id.clone(),
        }
    }

    /// Its tags as Cloud has them.
    fn cloud_tags(&self) -> Vec<String> {
        let mut tags = self.tags.clone();
        if (1..=3).contains(&self.priority) {
            tags.push(format!("p{}", 4 - self.priority));
        }
        tags
    }

    fn as_new(&self) -> Map<String, Value> {
        let value = json!({
            "title": self.title, "notes": self.notes, "status": self.status, "tags": self.cloud_tags(),
            "start_date": self.start_date, "due_date": self.due_date, "list_id": self.list_id,
        });
        value.as_object().cloned().unwrap_or_default()
    }

    /// What was changed here since `base`, for Cloud to change too.
    fn since(&self, base: &Self, version: i64, status_too: bool) -> Map<String, Value> {
        let mut set = Map::new();
        let mut put = |key: &str, changed: bool, value: Value| {
            if changed {
                set.insert(key.into(), value);
            }
        };
        put("title", self.title != base.title, json!(self.title));
        put("notes", self.notes != base.notes, json!(self.notes));
        put("base_version", self.notes != base.notes, json!(version));
        put("status", status_too && self.status != base.status, json!(self.status));
        put("start_date", self.start_date != base.start_date, json!(self.start_date));
        put("due_date", self.due_date != base.due_date, json!(self.due_date));
        put("list_id", self.list_id != base.list_id, json!(self.list_id));
        let (now, before) = (self.cloud_tags(), base.cloud_tags());
        let added: Vec<&String> = now.iter().filter(|t| !has(&before, t)).collect();
        let removed: Vec<&String> = before.iter().filter(|t| !has(&now, t)).collect();
        put("tags_added", !added.is_empty(), json!(added));
        put("tags_removed", !removed.is_empty(), json!(removed));
        set
    }
}

struct Kept {
    base: Option<CloudTask>,
    gone: bool,
    retry_at: i64,
}

fn kept(conn: &Connection, todo_id: &str) -> rusqlite::Result<Option<Kept>> {
    conn.query_row("SELECT base, gone, retry_at FROM todo_cloud WHERE todo_id = ?1", params![todo_id], |r| {
        Ok(Kept {
            base: r.get::<_, Option<String>>(0)?.and_then(|raw| serde_json::from_str(&raw).ok()),
            gone: r.get(1)?,
            retry_at: r.get(2)?,
        })
    })
    .optional()
}

fn all_kept(conn: &Connection, user_id: &str) -> rusqlite::Result<HashMap<String, Kept>> {
    let mut stmt = conn.prepare_cached(
        "SELECT c.base, c.gone, c.retry_at, c.todo_id FROM todo_cloud c JOIN todos t ON t.id = c.todo_id WHERE t.user_id = ?1",
    )?;
    let rows = stmt.query_map(params![user_id], |r| {
        let base = r.get::<_, Option<String>>(0)?.and_then(|raw| serde_json::from_str(&raw).ok());
        Ok((r.get(3)?, Kept { base, gone: r.get(1)?, retry_at: r.get(2)? }))
    })?;
    rows.collect()
}

fn keep_base(conn: &Connection, todo_id: &str, task: &CloudTask) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO todo_cloud (todo_id, base) VALUES (?1, ?2)
         ON CONFLICT(todo_id) DO UPDATE SET base = excluded.base, gone = 0, error = NULL, retry_at = 0",
        params![todo_id, serde_json::to_string(task).unwrap_or_default()],
    )?;
    Ok(())
}

// --- what goes up ---------------------------------------------------------------------------

/// Changes when any to-do, comment on one or deletion does: a cheap look before `outgoing`.
pub fn signature(conn: &Connection, user_id: &str) -> rusqlite::Result<String> {
    conn.query_row(
        "SELECT (SELECT COUNT(*) || '.' || COALESCE(MAX(updated_at), 0) || '.' || COALESCE(SUM(version), 0) FROM todos WHERE user_id = ?1)
            || '/' || (SELECT COUNT(*) || '.' || COALESCE(MAX(created_at), 0) FROM item_comments WHERE user_id = ?1 AND target_kind = 'todo')
            || '/' || (SELECT COUNT(*) FROM todo_cloud_deleted WHERE user_id = ?1)",
        params![user_id],
        |r| r.get(0),
    )
}

/// What to send now, and what to ask about.
#[derive(Default)]
pub struct Outgoing {
    pub changes: Vec<Value>,
    /// Each to-do as it was sent: what differs from this afterwards was changed meanwhile.
    pub sent: HashMap<String, Form>,
    /// Tasks on a team's list, whose changes Cloud only tells when asked.
    pub follow: Vec<String>,
    /// Tasks whose state here isn't known yet.
    pub fetch: Vec<String>,
}

fn unsaid(conn: &Connection, user_id: &str) -> rusqlite::Result<HashMap<String, Vec<Value>>> {
    let mut stmt = conn.prepare_cached(
        "SELECT target_id, id, body FROM item_comments
         WHERE user_id = ?1 AND target_kind = 'todo' AND id NOT IN (SELECT comment_id FROM todo_cloud_comments)
         ORDER BY created_at, id",
    )?;
    let mut out: HashMap<String, Vec<Value>> = HashMap::new();
    let rows = stmt.query_map(params![user_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))?;
    for row in rows {
        let (todo_id, id, body) = row?;
        let comments = out.entry(todo_id).or_default();
        if comments.len() < 50 {
            comments.push(json!({ "id": id, "body": body }));
        }
    }
    Ok(out)
}

pub fn outgoing(conn: &Connection, user_id: &str, now: i64) -> rusqlite::Result<Outgoing> {
    let since = match settings::get_user_setting(conn, user_id, SINCE)?.and_then(|at| at.parse::<i64>().ok()) {
        Some(at) => at,
        None => {
            settings::set_user_setting(conn, user_id, SINCE, &now.to_string())?;
            now
        }
    };
    let (lists, mut kept, mut comments) = (lists(conn, user_id)?, all_kept(conn, user_id)?, unsaid(conn, user_id)?);
    let mut out = Outgoing::default();
    let deleted: Vec<String> = conn
        .prepare_cached("SELECT task_id FROM todo_cloud_deleted WHERE user_id = ?1 LIMIT ?2")?
        .query_map(params![user_id, MAX_CHANGES as i64], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    out.changes.extend(deleted.iter().map(|id| json!({ "id": id, "deleted": true })));

    let filter = TodoListFilter { view: Some(TodoView::All), ..Default::default() };
    for todo in todos::list_todos(conn, user_id, &filter)? {
        let kept = kept.remove(&todo.id).unwrap_or(Kept { base: None, gone: false, retry_at: 0 });
        if kept.gone {
            continue;
        }
        let form = Form::of_todo(&todo, &lists);
        let mut change = json!({ "id": todo.id });
        match (&todo.cloud_id, &kept.base) {
            (None, _) => {
                let ended = todo.completed_at.or(todo.canceled_at);
                if todo.archived_at.is_some() || ended.is_some_and(|at| at < since) {
                    continue;
                }
                let mut new = form.as_new();
                let number = todo.task_ref.as_deref().and_then(LocalTaskRef::parse_ref).filter(|(prefix, _)| prefix == DEFAULT_LOCAL_TASK_PREFIX);
                if let Some((_, number)) = number {
                    new.insert("number".into(), json!(number));
                }
                if let Some(source) = cloud_note(conn, user_id, todo.draft_id.as_deref())? {
                    new.insert("source_id".into(), json!(source));
                }
                change["new"] = Value::Object(new);
            }
            (Some(task_id), None) => {
                out.fetch.push(task_id.clone());
                continue;
            }
            (Some(task_id), Some(base)) => {
                let ended = todo.completed_at.or(todo.canceled_at);
                if base.list_id.is_some() && ended.is_none_or(|at| now - at < FOLLOW_MS) {
                    out.follow.push(task_id.clone());
                }
                let set = form.since(&Form::of_task(base), base.version, todo.item_id.is_none());
                if set.is_empty() && !comments.contains_key(&todo.id) {
                    continue;
                }
                change["task_id"] = json!(task_id);
                if !set.is_empty() {
                    change["set"] = Value::Object(set);
                }
            }
        }
        if kept.retry_at > now || out.changes.len() >= MAX_CHANGES {
            continue;
        }
        if let Some(comments) = comments.remove(&todo.id) {
            change["comments"] = json!(comments);
        }
        out.changes.push(change);
        out.sent.insert(todo.id, form);
    }
    out.follow.truncate(MAX_IDS);
    out.fetch.truncate(MAX_IDS);
    Ok(out)
}

/// The doc on Cloud a to-do's note is, once it's there.
fn cloud_note(conn: &Connection, user_id: &str, draft_id: Option<&str>) -> rusqlite::Result<Option<String>> {
    let Some(id) = draft_id else { return Ok(None) };
    let found: Option<Option<String>> = conn
        .query_row("SELECT cloud_id FROM drafts WHERE id = ?1 AND user_id = ?2", params![id, user_id], |r| r.get(0))
        .optional()?;
    Ok(found.flatten())
}

/// Before a to-do is deleted here: its task goes to the trash there. A team's stays.
pub(super) fn before_delete(conn: &Connection, user_id: &str, todo_id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO todo_cloud_deleted (task_id, user_id)
         SELECT t.cloud_id, t.user_id FROM todos t JOIN todo_cloud c ON c.todo_id = t.id
         WHERE t.id = ?1 AND t.user_id = ?2 AND t.cloud_id IS NOT NULL AND c.gone = 0 AND c.base IS NOT NULL
           AND json_extract(c.base, '$.list_id') IS NULL",
        params![todo_id, user_id],
    )?;
    Ok(())
}

// --- what comes down ------------------------------------------------------------------------

/// Cloud's answer to one message.
#[derive(Debug, Deserialize)]
pub struct Answer {
    pub account: String,
    #[serde(default)]
    pub lists: Vec<List>,
    #[serde(default)]
    pub results: Vec<Outcome>,
    #[serde(default)]
    pub tasks: Vec<CloudTask>,
    #[serde(default)]
    pub gone: Vec<String>,
    pub cursor: String,
    #[serde(default)]
    pub more: bool,
}

/// What became of one change.
#[derive(Debug, Deserialize)]
pub struct Outcome {
    pub id: String,
    #[serde(default)]
    pub task: Option<CloudTask>,
    /// The comments it has now.
    #[serde(default)]
    pub said: Vec<String>,
    #[serde(default)]
    pub gone: bool,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Debug)]
pub enum Change {
    Made(Box<TodoInfo>),
    Changed(Box<TodoInfo>),
    Deleted(String),
    /// A Bot's task was deleted there: it's told.
    Wake(String),
}

pub fn cursor(conn: &Connection, user_id: &str) -> rusqlite::Result<Option<String>> {
    settings::get_user_setting(conn, user_id, CURSOR)
}

/// Takes an answer over. `None`: the hub is with another account now. What it had is that
/// other one's: it's left as it is, and the sync begins anew.
pub fn apply(conn: &Connection, user_id: &str, sent: &HashMap<String, Form>, answer: &Answer) -> rusqlite::Result<Option<Vec<Change>>> {
    match settings::get_user_setting(conn, user_id, ACCOUNT)? {
        Some(account) if account != answer.account => {
            start_over(conn, user_id, &answer.account)?;
            return Ok(None);
        }
        Some(_) => {}
        None => settings::set_user_setting(conn, user_id, ACCOUNT, &answer.account)?,
    }
    let known = serde_json::to_string(&answer.lists).unwrap_or_default();
    if settings::get_user_setting(conn, user_id, LISTS)?.as_deref() != Some(known.as_str()) {
        settings::set_user_setting(conn, user_id, LISTS, &known)?;
    }
    let mut changes = Vec::new();
    for outcome in &answer.results {
        let id = &outcome.id;
        if let Some(error) = &outcome.error {
            tracing::warn!("todo {id} isn't on Cloud as it is here: {error}");
            conn.execute(
                "INSERT INTO todo_cloud (todo_id, error, retry_at) SELECT id, ?2, ?3 FROM todos WHERE id = ?1
                 ON CONFLICT(todo_id) DO UPDATE SET error = excluded.error, retry_at = excluded.retry_at",
                params![id, error, now_ms() + RETRY_MS],
            )?;
            continue;
        }
        for comment in &outcome.said {
            conn.execute(
                "INSERT OR IGNORE INTO todo_cloud_comments (comment_id) SELECT id FROM item_comments WHERE id = ?1 AND user_id = ?2",
                params![comment, user_id],
            )?;
        }
        match (&outcome.task, sent.get(id)) {
            (Some(task), Some(sent)) => {
                if todos::get_todo(conn, user_id, id)?.is_some() {
                    changes.extend(settle(conn, user_id, task, Some((id, sent)), false)?);
                } else if task.list_id.is_none() {
                    // Deleted here while it was on its way
                    conn.execute("INSERT OR IGNORE INTO todo_cloud_deleted (task_id, user_id) VALUES (?1, ?2)", params![task.id, user_id])?;
                }
            }
            _ if outcome.gone => {
                conn.execute("DELETE FROM todo_cloud_deleted WHERE task_id = ?1 AND user_id = ?2", params![id, user_id])?;
                changes.extend(lose(conn, user_id, id)?);
            }
            _ => {}
        }
    }
    for task in &answer.tasks {
        changes.extend(settle(conn, user_id, task, None, false)?);
    }
    for id in &answer.gone {
        changes.extend(lose(conn, user_id, id)?);
    }
    settings::set_user_setting(conn, user_id, CURSOR, &answer.cursor)?;
    Ok(Some(changes))
}

fn start_over(conn: &Connection, user_id: &str, account: &str) -> rusqlite::Result<()> {
    let tx = WriteTx::begin(conn)?;
    tx.execute("DELETE FROM todo_cloud WHERE todo_id IN (SELECT id FROM todos WHERE user_id = ?1)", params![user_id])?;
    tx.execute("INSERT INTO todo_cloud (todo_id, gone) SELECT id, 1 FROM todos WHERE user_id = ?1 AND cloud_id IS NOT NULL", params![user_id])?;
    tx.execute("DELETE FROM todo_cloud_deleted WHERE user_id = ?1", params![user_id])?;
    for key in [CURSOR, LISTS] {
        settings::delete_user_setting(conn, user_id, key)?;
    }
    settings::set_user_setting(conn, user_id, ACCOUNT, account)?;
    tx.commit()
}

/// A task someone asked for by name (`task take APP-12`) becomes a to-do here.
pub fn adopt(conn: &Connection, user_id: &str, task: &CloudTask) -> rusqlite::Result<Option<TodoInfo>> {
    settle(conn, user_id, task, None, true)?;
    match local_id(conn, user_id, &task.id)? {
        Some(id) => todos::get_todo(conn, user_id, &id),
        None => Ok(None),
    }
}

fn local_id(conn: &Connection, user_id: &str, task_id: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT id FROM todos WHERE user_id = ?1 AND (cloud_id = ?2 OR (id = ?2 AND cloud_id IS NULL)) ORDER BY cloud_id IS NULL LIMIT 1",
        params![user_id, task_id],
        |r| r.get(0),
    )
    .optional()
}

/// Whether a task there gets a to-do here: the open ones of the person's own list, but not
/// what a Bot's item here is already, nor what was deleted here a moment ago.
fn is_wanted(conn: &Connection, task: &CloudTask) -> rusqlite::Result<bool> {
    if task.list_id.is_some() || task.archived_at.is_some() || !todos::is_open_status(&task.status) {
        return Ok(false);
    }
    conn.query_row(
        "SELECT NOT EXISTS (SELECT 1 FROM bot_item_cloud WHERE COALESCE(task_id, on_id) = ?1 AND gone = 0)
            AND NOT EXISTS (SELECT 1 FROM todo_cloud_deleted WHERE task_id = ?1)",
        params![task.id],
        |r| r.get(0),
    )
}

fn make(conn: &Connection, user_id: &str, task: &CloudTask) -> rusqlite::Result<String> {
    let taken: bool = conn.query_row("SELECT EXISTS (SELECT 1 FROM todos WHERE id = ?1)", params![task.id], |r| r.get(0))?;
    // Two people of one hub can have the same task of a team
    let id = if taken { uuid::Uuid::new_v4().to_string() } else { task.id.clone() };
    let now = now_ms();
    conn.execute(
        "INSERT INTO todos (id, user_id, title, status, created_at, updated_at, ref_seq) VALUES (?1, ?2, ?3, 'open', ?4, ?5, ?6)",
        params![id, user_id, task.title.trim(), if task.created_at > 0 { task.created_at } else { now }, now, local_task_refs::take_seq(conn)?],
    )?;
    Ok(id)
}

/// Makes the to-do here say what its task does, except what was changed here since `sent`
/// (or since the last time): that's sent next.
fn settle(conn: &Connection, user_id: &str, task: &CloudTask, sent: Option<(&str, &Form)>, wanted: bool) -> rusqlite::Result<Option<Change>> {
    let tx = WriteTx::begin(conn)?;
    let found = match sent {
        Some((id, _)) => Some(id.to_string()),
        None => local_id(conn, user_id, &task.id)?,
    };
    let (id, made) = match found {
        Some(id) => (id, false),
        None if wanted || is_wanted(conn, task)? => (make(conn, user_id, task)?, true),
        None => return Ok(None),
    };
    let Some(before) = todos::get_todo(conn, user_id, &id)? else { return Ok(None) };
    let lists = lists(conn, user_id)?;
    let base = kept(conn, &id)?.and_then(|k| k.base);
    let (now, there) = (Form::of_todo(&before, &lists), Form::of_task(task));
    let mut since = match (sent, &base) {
        (Some((_, sent)), _) => sent.clone(),
        (None, Some(base)) => Form::of_task(base),
        (None, None) => now.clone(),
    };
    if base.is_none() && sent.is_none() && !made && (1..=3).contains(&now.priority) && there.priority == 4 - now.priority {
        // The apps used to upload the highest priority as `p3`: ours is the right one
        since.priority = there.priority;
    }

    let (mut patch, mut changed) = (TodoPatch::default(), false);
    macro_rules! take {
        ($field:ident, $set:expr) => {
            if now.$field == since.$field && now.$field != there.$field {
                $set;
                changed = true;
            }
        };
    }
    take!(title, patch.title = Some(&there.title));
    take!(notes, patch.notes = Some(&there.notes));
    take!(priority, patch.priority = Some(i64::from(there.priority)));
    take!(start_date, patch.start_date = Some(there.start_date.as_deref()));
    take!(due_date, patch.due_date = Some(there.due_date.as_deref()));
    if before.item_id.is_none() {
        take!(status, patch.status = Some(if there.status == "not-started" { "open" } else { &there.status }));
    }
    if same_tags(&now.tags, &since.tags) && !same_tags(&now.tags, &there.tags) {
        patch.tags = Some(&there.tags);
        changed = true;
    }
    // Only Cloud has a say in these
    if before.archived_at != task.archived_at && base.as_ref().map(|b| b.archived_at) != Some(task.archived_at) {
        patch.archived_at = Some(task.archived_at);
        changed = true;
    }
    if before.recurrence != task.recurrence && base.as_ref().map(|b| &b.recurrence) != Some(&task.recurrence) {
        patch.recurrence = Some(task.recurrence.as_deref());
        changed = true;
    }
    if before.cloud_id.as_ref() != Some(&task.id) || before.cloud_ref.as_ref() != Some(&task.task_ref) {
        patch.cloud_id = Some(Some(&task.id));
        patch.cloud_ref = Some(Some(&task.task_ref));
        changed = true;
    }
    let moved = before.list_id != task.list_id && now.list_id == since.list_id;
    if moved {
        let list = lists.iter().find(|l| l.id == task.list_id).cloned();
        let list = list.unwrap_or_else(|| List { id: task.list_id.clone(), key: "~".into(), name: String::new(), path: None });
        todos::set_list(conn, user_id, &id, Some(&list))?;
    }
    if changed {
        patch.cloud_synced_at = Some(Some(now_ms()));
        let title = patch.title.map(str::to_string);
        match todos::update_todo(conn, user_id, &id, patch) {
            Ok(Some(after)) => {
                if let Err(error) = todo_items::follow(conn, user_id, &Actor::Owner, &before, &after) {
                    tracing::warn!("could not update the item on todo {id}: {error}");
                }
                if let Some(title) = title {
                    // The Bot's item may hold a shorter one, which the to-do follows
                    conn.execute("UPDATE todos SET title = ?1 WHERE id = ?2 AND title <> ?1", params![title, id])?;
                }
            }
            Ok(None) => return Ok(None),
            Err(TodoWriteError::Db(error)) => return Err(error),
            Err(TodoWriteError::BadRequest(reason)) => {
                tracing::warn!("todo {id} can't be as it is on Cloud: {reason}");
                return Ok(None);
            }
        }
    }
    if base.is_none() && sent.is_none() && !made {
        // The apps brought it over before, with its files
        conn.execute("UPDATE todo_attachments SET cloud_attachment_id = ?2 WHERE todo_id = ?1 AND cloud_attachment_id IS NULL", params![id, NOT_SENT])?;
    }
    if base.as_ref() != Some(task) {
        keep_base(conn, &id, task)?;
    }
    let after = if changed || moved || made { todos::get_todo(conn, user_id, &id)? } else { None };
    tx.commit()?;
    Ok(after.map(Box::new).map(if made { Change::Made } else { Change::Changed }))
}

/// Its task was deleted there, or is on a list the person left: the to-do goes too, and a Bot
/// on it stops. One whose task this hub never saw stays as it is, only here from now on.
fn lose(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<Vec<Change>> {
    let tx = WriteTx::begin(conn)?;
    let Some(id) = local_id(conn, user_id, id)? else { return Ok(Vec::new()) };
    let seen = kept(conn, &id)?.is_some_and(|k| k.base.is_some() && !k.gone);
    conn.execute(
        "INSERT INTO todo_cloud (todo_id, gone) VALUES (?1, 1) ON CONFLICT(todo_id) DO UPDATE SET gone = 1",
        params![id],
    )?;
    let mut changes = Vec::new();
    if seen {
        match todo_items::let_go(conn, user_id, &id) {
            Ok(bot) => changes.extend(bot.map(Change::Wake)),
            Err(error) => tracing::warn!("could not stop the Bot on deleted todo {id}: {error}"),
        }
        todos::delete_todo(conn, user_id, &id)?;
        changes.push(Change::Deleted(id));
    }
    tx.commit()?;
    Ok(changes)
}

// --- files ----------------------------------------------------------------------------------

pub struct File {
    pub id: String,
    pub todo_id: String,
    pub task_id: String,
    pub name: String,
}

/// Files on to-dos that Cloud doesn't have, of tasks it does.
pub fn unsent_files(conn: &Connection, user_id: &str) -> rusqlite::Result<Vec<File>> {
    conn.prepare_cached(
        "SELECT a.id, a.todo_id, t.cloud_id, a.filename FROM todo_attachments a
         JOIN todos t ON t.id = a.todo_id JOIN todo_cloud c ON c.todo_id = t.id
         WHERE a.user_id = ?1 AND a.cloud_attachment_id IS NULL AND t.cloud_id IS NOT NULL AND c.gone = 0 AND c.base IS NOT NULL
         ORDER BY a.created_at LIMIT 20",
    )?
    .query_map(params![user_id], |r| Ok(File { id: r.get(0)?, todo_id: r.get(1)?, task_id: r.get(2)?, name: r.get(3)? }))?
    .collect()
}

/// It's there under this id. `None`: Cloud won't take it.
pub fn file_sent(conn: &Connection, id: &str, cloud_id: Option<&str>) -> rusqlite::Result<()> {
    conn.execute("UPDATE todo_attachments SET cloud_attachment_id = ?2 WHERE id = ?1", params![id, cloud_id.unwrap_or(NOT_SENT)])?;
    Ok(())
}

/// The comments Cloud has, among those written here.
pub fn said(conn: &Connection, user_id: &str, todo_id: &str) -> rusqlite::Result<HashSet<String>> {
    conn.prepare_cached(
        "SELECT c.comment_id FROM todo_cloud_comments c JOIN item_comments i ON i.id = c.comment_id
         WHERE i.user_id = ?1 AND i.target_kind = 'todo' AND i.target_id = ?2",
    )?
    .query_map(params![user_id, todo_id], |r| r.get(0))?
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bot_work_items::{find_item, update_item, ItemPatch};
    use crate::db::terminal_bots::tests::{add_terminal, test_conn};
    use crate::db::terminal_bots::{adopt_terminal, AdoptRequest};
    use crate::db::todo_items::{take, Take};
    use crate::db::todos::{add_item_comment, create_todo, create_todo_attachment, delete_todo, get_todo, set_list, update_todo, NewTodo};

    const LISTS: &str = r#"[{"id":null,"key":"ADA","name":"Personal"},{"id":"team-1","key":"APP","name":"App"}]"#;

    fn todo(conn: &Connection, title: &str, group: &str) -> TodoInfo {
        let new = NewTodo { title, notes: "", due_date: None, priority: 0, tags: &[], project_group: group, space_id: None, draft_id: None, source_terminal_id: None };
        create_todo(conn, "u1", new).unwrap()
    }

    fn change(conn: &Connection, id: &str, patch: TodoPatch<'_>) -> TodoInfo {
        update_todo(conn, "u1", id, patch).unwrap().unwrap()
    }

    fn task(id: &str, title: &str) -> CloudTask {
        serde_json::from_value(json!({ "id": id, "ref": "ADA-1", "title": title, "status": "not-started" })).unwrap()
    }

    fn answer(tasks: Vec<CloudTask>) -> Answer {
        Answer { account: "ada".into(), lists: serde_json::from_str(LISTS).unwrap(), results: vec![], tasks, gone: vec![], cursor: "c1".into(), more: false }
    }

    /// Cloud answers what it was sent the way it does: the task as it is then.
    fn answered(conn: &Connection, out: &Outgoing, tasks: Vec<CloudTask>) -> Vec<Change> {
        let results = tasks.into_iter().zip(&out.changes).map(|(task, change)| {
            let said = change["comments"].as_array().into_iter().flatten().map(|c| c["id"].as_str().unwrap().into()).collect();
            Outcome { id: change["id"].as_str().unwrap().into(), task: Some(task), said, gone: false, error: None }
        });
        let answer = Answer { results: results.collect(), ..answer(vec![]) };
        apply(conn, "u1", &out.sent, &answer).unwrap().unwrap()
    }

    fn receive(conn: &Connection, tasks: Vec<CloudTask>) -> Vec<Change> {
        apply(conn, "u1", &HashMap::new(), &answer(tasks)).unwrap().unwrap()
    }

    fn out(conn: &Connection) -> Outgoing {
        outgoing(conn, "u1", now_ms()).unwrap()
    }

    fn all(conn: &Connection) -> Vec<TodoInfo> {
        todos::list_todos(conn, "u1", &TodoListFilter { view: Some(TodoView::All), ..Default::default() }).unwrap()
    }

    #[test]
    fn a_new_todo_goes_up_once_to_the_list_it_was_made_for() {
        let conn = test_conn();
        receive(&conn, vec![]);
        let old = todo(&conn, "Closed long ago", "~");
        conn.execute("UPDATE todos SET status = 'done', completed_at = 5 WHERE id = ?1", [&old.id]).unwrap();
        out(&conn);
        let made = todo(&conn, "Fix the menu #ui", "~");
        change(&conn, &made.id, TodoPatch { priority: Some(3), notes: Some("Too wide"), ..Default::default() });
        let list = lists(&conn, "u1").unwrap().remove(1);
        set_list(&conn, "u1", &made.id, Some(&list)).unwrap();
        assert_eq!(get_todo(&conn, "u1", &made.id).unwrap().unwrap().project_group, "APP");
        let said = add_item_comment(&conn, "u1", "todo", &made.id, "See the shot", "", "app").unwrap();

        let first = out(&conn);
        let new = json!({ "title": "Fix the menu #ui", "notes": "Too wide", "status": "not-started", "tags": ["ui", "p1"],
            "start_date": null, "due_date": null, "list_id": "team-1", "number": 2 });
        assert_eq!(first.changes, [json!({ "id": made.id, "new": new, "comments": [{ "id": said.id, "body": "See the shot" }] })]);

        // Changed again before the answer: that change isn't lost, and goes next
        change(&conn, &made.id, TodoPatch { title: Some("Fix the menus"), ..Default::default() });
        let there = CloudTask { task_ref: "APP-7".into(), list_id: Some("team-1".into()), notes: "Too wide".into(), tags: vec!["ui".into(), "p1".into()], ..task(&made.id, "Fix the menu #ui") };
        answered(&conn, &first, vec![there.clone()]);
        let now = get_todo(&conn, "u1", &made.id).unwrap().unwrap();
        assert_eq!((now.task_ref.as_deref(), now.local_ref.as_deref(), now.title.as_str()), (Some("APP-7"), Some("ODK-2"), "Fix the menus"));
        let next = out(&conn);
        assert_eq!(next.changes, [json!({ "id": made.id, "task_id": made.id, "set": { "title": "Fix the menus", "tags_removed": ["ui"] } })]);
        assert_eq!(next.follow, [made.id.clone()]);
        answered(&conn, &next, vec![CloudTask { title: "Fix the menus".into(), tags: vec!["p1".into()], ..there }]);
        assert!(out(&conn).changes.is_empty());

        // By its group alone, as the apps make them
        let grouped = todo(&conn, "Another", "APP");
        assert_eq!(out(&conn).changes[0]["new"]["list_id"], "team-1");
        delete_todo(&conn, "u1", &grouped.id).unwrap();
        assert!(out(&conn).changes.is_empty(), "never got there");
    }

    #[test]
    fn what_changed_there_comes_down_and_what_the_hub_cant_hold_is_left_alone() {
        let conn = test_conn();
        let there = CloudTask {
            notes: "Notes".into(), tags: vec!["Bug Fix".into(), "p2".into(), "ui".into()], due_date: Some("2027-01-02".into()), ..task("cloud-task-1", "Plan")
        };
        let ended = CloudTask { status: "done".into(), ..task("cloud-task-2", "Done there") };
        let team = CloudTask { list_id: Some("team-1".into()), ..task("cloud-task-3", "A team's") };
        assert!(matches!(receive(&conn, vec![there.clone(), ended, team.clone()])[..], [Change::Made(_)]));
        let now = &all(&conn)[0];
        assert_eq!((now.id.as_str(), now.title.as_str(), now.notes.as_str(), now.priority), ("cloud-task-1", "Plan", "Notes", 2));
        assert_eq!((now.tags.clone(), now.due_date.as_deref(), now.task_ref.as_deref()), (vec!["ui".to_string()], Some("2027-01-02"), Some("ADA-1")));
        assert!(out(&conn).changes.is_empty());
        assert!(receive(&conn, vec![there.clone()]).is_empty(), "the same again is no change");

        // Changed on both sides: each keeps what it alone changed
        change(&conn, "cloud-task-1", TodoPatch { priority: Some(3), ..Default::default() });
        let there = CloudTask { title: "Plan B".into(), status: "in-progress".into(), ..there };
        assert!(matches!(receive(&conn, vec![there.clone()])[..], [Change::Changed(_)]));
        let now = &all(&conn)[0];
        assert_eq!((now.title.as_str(), now.status.as_str(), now.priority), ("Plan B", "in-progress", 3));
        assert_eq!(out(&conn).changes[0]["set"], json!({ "tags_added": ["p1"], "tags_removed": ["p2"] }));

        // Asked for by name, a team's is a to-do here too; moved to it, a list's key is its group
        assert_eq!(adopt(&conn, "u1", &team).unwrap().unwrap().list_id.as_deref(), Some("team-1"));
        assert_eq!(adopt(&conn, "u1", &team).unwrap().unwrap().id, "cloud-task-3");
        assert_eq!(all(&conn).len(), 2);
        receive(&conn, vec![CloudTask { list_id: Some("team-1".into()), task_ref: "APP-9".into(), ..there }]);
        let now = get_todo(&conn, "u1", "cloud-task-1").unwrap().unwrap();
        assert_eq!((now.project_group.as_str(), now.task_ref.as_deref()), ("APP", Some("APP-9")));
    }

    #[test]
    fn deleted_on_either_side_is_deleted_on_both_but_never_what_was_only_here() {
        let conn = test_conn();
        let team = CloudTask { list_id: Some("team-1".into()), ..task("cloud-task-3", "A team's") };
        receive(&conn, vec![task("cloud-task-1", "One"), task("cloud-task-2", "Two")]);
        adopt(&conn, "u1", &team).unwrap();
        delete_todo(&conn, "u1", "cloud-task-1").unwrap();
        delete_todo(&conn, "u1", "cloud-task-3").unwrap();
        let sent = out(&conn);
        assert_eq!(sent.changes, [json!({ "id": "cloud-task-1", "deleted": true })], "a team's is the team's");
        assert!(receive(&conn, vec![task("cloud-task-1", "One")]).is_empty(), "not back while that's on its way");

        // One the apps linked before this, whose task is gone since: it stays
        let linked = todo(&conn, "Linked", "~");
        change(&conn, &linked.id, TodoPatch { cloud_id: Some(Some("old-task-1")), cloud_ref: Some(Some("ADA-9")), ..Default::default() });
        assert_eq!(out(&conn).fetch, ["old-task-1"]);
        let gone = Outcome { id: "cloud-task-1".into(), task: None, said: vec![], gone: true, error: None };
        let answer = Answer { results: vec![gone], gone: vec!["cloud-task-2".into(), "old-task-1".into()], ..answer(vec![]) };
        assert!(matches!(&apply(&conn, "u1", &sent.sent, &answer).unwrap().unwrap()[..], [Change::Deleted(id)] if id == "cloud-task-2"));
        assert_eq!(all(&conn).iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), ["Linked"]);
        let after = out(&conn);
        assert!(after.changes.is_empty() && after.fetch.is_empty());
    }

    #[test]
    fn another_account_gets_nothing_of_the_last_ones_and_deletes_nothing() {
        let conn = test_conn();
        receive(&conn, vec![task("cloud-task-1", "One")]);
        let other = Answer { account: "bob".into(), gone: vec!["cloud-task-1".into()], ..answer(vec![]) };
        assert!(apply(&conn, "u1", &HashMap::new(), &other).unwrap().is_none());
        assert_eq!((all(&conn).len(), cursor(&conn, "u1").unwrap()), (1, None));
        change(&conn, "cloud-task-1", TodoPatch { title: Some("Ada's words"), ..Default::default() });
        let next = out(&conn);
        assert!(next.changes.is_empty() && next.fetch.is_empty() && next.follow.is_empty());
        delete_todo(&conn, "u1", "cloud-task-1").unwrap();
        assert!(out(&conn).changes.is_empty());
    }

    #[test]
    fn a_todo_linked_before_takes_what_cloud_says_except_the_priority_the_apps_got_wrong() {
        let conn = test_conn();
        let linked = todo(&conn, "Old name", "~");
        create_todo_attachment(&conn, "u1", &linked.id, "shot.png", "image/png", b"x").unwrap();
        change(&conn, &linked.id, TodoPatch { priority: Some(3), cloud_id: Some(Some("old-task-1")), cloud_ref: Some(Some("ADA-1")), ..Default::default() });
        receive(&conn, vec![CloudTask { tags: vec!["p3".into()], status: "in-review".into(), ..task("old-task-1", "New name") }]);
        let now = &all(&conn)[0];
        assert_eq!((now.id.as_str(), now.title.as_str(), now.status.as_str(), now.priority), (linked.id.as_str(), "New name", "in-review", 3));
        assert_eq!(out(&conn).changes[0]["set"], json!({ "tags_added": ["p1"], "tags_removed": ["p3"] }));
        assert!(unsent_files(&conn, "u1").unwrap().is_empty(), "the apps sent it");
        create_todo_attachment(&conn, "u1", &linked.id, "two.png", "image/png", b"x").unwrap();
        let files = unsent_files(&conn, "u1").unwrap();
        assert_eq!((files.len(), files[0].name.as_str(), files[0].task_id.as_str()), (1, "two.png", "old-task-1"));
        file_sent(&conn, &files[0].id, Some("file-1")).unwrap();
        assert!(unsent_files(&conn, "u1").unwrap().is_empty());
    }

    #[test]
    fn a_bots_task_says_its_status_itself_and_stops_when_its_deleted_there() {
        let conn = test_conn();
        add_terminal(&conn, "t1", "m1");
        let req = AdoptRequest { terminal_id: "t1", name: "Dev", role: None, handle: None, space_id: None, is_manager: false };
        let bot = Actor::Bot(adopt_terminal(&conn, "u1", &req).unwrap().id);
        receive(&conn, vec![task("cloud-task-1", "Fix it")]);
        let item = take(&conn, "u1", &bot, "cloud-task-1", &Take::default()).unwrap();
        assert_eq!(item.task_ref, "ADA-1");
        assert!(out(&conn).changes.is_empty());
        let events = crate::db::bot_item_cloud::pending(&conn, "u1", now_ms(), 0, |_| true).unwrap();
        assert_eq!((&events[0]["todo"], &events[0]["on_id"]), (&json!(true), &json!("cloud-task-1")));

        // A title longer than an item's stays whole
        let long = "很长的标题".repeat(120);
        receive(&conn, vec![CloudTask { status: "done".into(), ..task("cloud-task-1", &long) }]);
        assert_eq!((all(&conn)[0].title.as_str(), all(&conn)[0].status.as_str()), (long.as_str(), "in-progress"));
        assert!(out(&conn).changes.is_empty());

        let lost = Answer { gone: vec!["cloud-task-1".into()], ..answer(vec![]) };
        assert!(matches!(apply(&conn, "u1", &HashMap::new(), &lost).unwrap().unwrap()[..], [Change::Wake(_), Change::Deleted(_)]));
        assert_eq!(find_item(&conn, "u1", &item.id).unwrap().unwrap().status, "canceled");
        assert!(out(&conn).changes.is_empty());

        // What a Bot's own item is on Cloud isn't also a to-do
        let own = crate::db::bot_work_items::create_item(&conn, "u1", &bot, None, &crate::db::bot_work_items::NewItem { title: "Own", body: "", done_means: "", status: None }).unwrap();
        crate::db::bot_item_cloud::bind(&conn, &own.id, &crate::db::task_ids::OnTask { number: "ADA-5".into(), id: Some("cloud-task-5".into()) }, None).unwrap();
        assert!(receive(&conn, vec![task("cloud-task-5", "Own")]).is_empty());
        update_item(&conn, "u1", &bot, &own.id, &ItemPatch { status: Some("working"), ..Default::default() }).unwrap();
        assert!(all(&conn).is_empty());
    }

    #[test]
    fn one_that_cloud_refuses_waits_and_holds_up_nothing() {
        let conn = test_conn();
        let bad = todo(&conn, "Refused", "~");
        let refused = Outcome { id: bad.id.clone(), task: None, said: vec![], gone: false, error: Some("too long".into()) };
        apply(&conn, "u1", &out(&conn).sent, &Answer { results: vec![refused], ..answer(vec![]) }).unwrap();
        let good = todo(&conn, "Fine", "~");
        let ids: Vec<String> = out(&conn).changes.iter().map(|c| c["id"].as_str().unwrap().into()).collect();
        assert_eq!(ids, [good.id]);
        assert_eq!(outgoing(&conn, "u1", now_ms() + RETRY_MS + 1).unwrap().changes.len(), 2);
    }
}
