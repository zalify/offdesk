use std::collections::HashMap;

use chrono::{DateTime, NaiveDate, Utc};
use offdesk_protocol::{ItemCommentInfo, TodoAttachmentInfo, TodoInfo};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::draft_tags;
use super::now_ms;
use super::write_tx::WriteTx;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TodoView {
    Inbox,
    Today,
    Upcoming,
    Open,
    Done,
    Canceled,
    All,
}

#[derive(Default, Debug, Clone)]
pub struct TodoListFilter<'a> {
    pub view: Option<TodoView>,
    pub today: &'a str,
    pub space_id: Option<&'a str>,
    pub include_unscoped: bool,
    pub project_group: Option<&'a str>,
    pub draft_id: Option<&'a str>,
    pub priority: Option<u8>,
    pub min_priority: Option<u8>,
    pub tags: Vec<String>,
    pub untagged: bool,
    pub q: Option<&'a str>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TodoCounts {
    pub inbox: usize,
    pub today: usize,
    pub overdue: usize,
    pub upcoming: usize,
    pub open: usize,
    pub done_today: usize,
}

#[derive(Debug)]
pub enum TodoWriteError {
    BadRequest(String),
    Db(rusqlite::Error),
}

impl From<rusqlite::Error> for TodoWriteError {
    fn from(e: rusqlite::Error) -> Self {
        TodoWriteError::Db(e)
    }
}

pub fn utc_today_str() -> String {
    Utc::now().format("%Y-%m-%d").to_string()
}

/// Strict `YYYY-MM-DD` calendar date validation (rejects invalid dates like `2026-02-30`).
pub fn validate_due_date(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    let b = s.as_bytes();
    let shape_ok = b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b[0..4].iter().all(u8::is_ascii_digit)
        && b[5..7].iter().all(u8::is_ascii_digit)
        && b[8..10].iter().all(u8::is_ascii_digit);
    if !shape_ok || NaiveDate::parse_from_str(s, "%Y-%m-%d").is_err() {
        return Err(format!(
            "invalid date '{raw}' (expected valid YYYY-MM-DD)"
        ));
    }
    Ok(s.to_string())
}

pub fn validate_priority(p: i64) -> Result<u8, String> {
    if (0..=3).contains(&p) {
        Ok(p as u8)
    } else {
        Err(format!("invalid priority {p} (expected 0..=3)"))
    }
}

/// Still to do: neither done nor canceled.
pub fn is_open_status(status: &str) -> bool {
    !matches!(status, "done" | "canceled")
}

pub fn validate_status(raw: &str) -> Result<&'static str, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "open" => Ok("open"),
        "not-started" => Ok("not-started"),
        "in-progress" => Ok("in-progress"),
        "in-review" => Ok("in-review"),
        "done" => Ok("done"),
        "canceled" => Ok("canceled"),
        other => Err(format!(
            "invalid status '{other}' (expected open, not-started, in-progress, in-review, done, or canceled)"
        )),
    }
}

fn map_todo_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TodoInfo> {
    let title: String = row.get(2)?;
    let notes: String = row.get(3)?;
    let priority_i: i64 = row.get(5)?;
    let stored_tags: String = row.get(7)?;
    let combined = format!("{title}\n{notes}");
    let (tags, inline_tags) = draft_tags::merge(&draft_tags::parse_stored(&stored_tags), &combined);
    Ok(TodoInfo {
        id: row.get(0)?,
        task_ref: row.get(26)?,
        local_ref: row.get(28)?,
        list_id: row.get(29)?,
        item_id: row.get(27)?,
        user_id: row.get(1)?,
        title,
        notes,
        status: row.get(4)?,
        priority: priority_i.clamp(0, 3) as u8,
        version: row.get(20)?,
        start_date: row.get(15)?,
        due_date: row.get(6)?,
        due_has_time: row.get::<_, i64>(21)? != 0,
        reminder_minutes: row.get(22)?,
        recurrence: row.get(23)?,
        agent_id: row.get(24)?,
        comment_count: 0,
        tags,
        inline_tags,
        project_group: row.get(8)?,
        space_id: row.get(9)?,
        draft_id: row.get(10)?,
        source_terminal_id: row.get(11)?,
        attachments: Vec::new(),
        completed_at: row.get(12)?,
        canceled_at: row.get(25)?,
        archived_at: row.get(16)?,
        cloud_id: row.get(17)?,
        cloud_ref: row.get(18)?,
        cloud_synced_at: row.get(19)?,
        created_at: row.get(13)?,
        updated_at: row.get(14)?,
    })
}

fn map_attachment_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TodoAttachmentInfo> {
    Ok(TodoAttachmentInfo {
        id: row.get(0)?,
        todo_id: row.get(1)?,
        filename: row.get(2)?,
        mime: row.get(3)?,
        size_bytes: row.get(4)?,
        created_at: row.get(5)?,
        cloud_attachment_id: row.get(6)?,
    })
}

fn list_attachments_for_todo(
    conn: &Connection,
    user_id: &str,
    todo_id: &str,
) -> rusqlite::Result<Vec<TodoAttachmentInfo>> {
    let mut stmt = conn.prepare(
        "SELECT id, todo_id, filename, mime, size_bytes, created_at, cloud_attachment_id
         FROM todo_attachments
         WHERE todo_id = ?1 AND user_id = ?2
         ORDER BY created_at ASC, id ASC",
    )?;
    let iter = stmt.query_map(params![todo_id, user_id], map_attachment_row)?;
    iter.collect()
}

fn attach_todo_attachments(
    conn: &Connection,
    user_id: &str,
    todos: &mut [TodoInfo],
) -> rusqlite::Result<()> {
    if todos.is_empty() {
        return Ok(());
    }
    let mut stmt = conn.prepare(
        "SELECT id, todo_id, filename, mime, size_bytes, created_at, cloud_attachment_id
         FROM todo_attachments
         WHERE user_id = ?1
         ORDER BY created_at ASC, id ASC",
    )?;
    let mut by_todo: HashMap<String, Vec<TodoAttachmentInfo>> = HashMap::new();
    let iter = stmt.query_map(params![user_id], map_attachment_row)?;
    for row in iter {
        let att = row?;
        by_todo.entry(att.todo_id.clone()).or_default().push(att);
    }
    for todo in todos.iter_mut() {
        if let Some(atts) = by_todo.remove(&todo.id) {
            todo.attachments = atts;
        }
    }
    let mut cstmt = conn.prepare(
        "SELECT target_id, COUNT(*)
         FROM item_comments
         WHERE user_id = ?1 AND target_kind = 'todo'
         GROUP BY target_id",
    )?;
    let mut counts: HashMap<String, i64> = HashMap::new();
    let crows = cstmt.query_map(params![user_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
    })?;
    for row in crows {
        let (tid, cnt) = row?;
        counts.insert(tid, cnt);
    }
    for todo in todos.iter_mut() {
        todo.comment_count = counts.get(&todo.id).copied().unwrap_or(0);
    }
    Ok(())
}

/// List comments on a local `todo` or `draft` (mirrors Offdesk Cloud `task_comments`).
pub fn list_item_comments(
    conn: &Connection,
    user_id: &str,
    target_kind: &str,
    target_id: &str,
) -> rusqlite::Result<Vec<ItemCommentInfo>> {
    let mut stmt = conn.prepare(
        "SELECT id, target_kind, target_id, body, author_name, via, created_at
         FROM item_comments
         WHERE user_id = ?1 AND target_kind = ?2 AND target_id = ?3
         ORDER BY created_at ASC, id ASC",
    )?;
    let rows = stmt.query_map(params![user_id, target_kind, target_id], |r| {
        Ok(ItemCommentInfo {
            id: r.get(0)?,
            target_kind: r.get(1)?,
            target_id: r.get(2)?,
            body: r.get(3)?,
            author_name: r.get(4)?,
            via: r.get(5)?,
            created_at: r.get(6)?,
        })
    })?;
    rows.collect()
}

pub fn add_item_comment(
    conn: &Connection,
    user_id: &str,
    target_kind: &str,
    target_id: &str,
    body: &str,
    author_name: &str,
    via: &str,
) -> Result<ItemCommentInfo, TodoWriteError> {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return Err(TodoWriteError::BadRequest(
            "comment body must not be empty".to_string(),
        ));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    let clean_via = match via {
        "mcp" | "ai" => via,
        _ => "app",
    };
    conn.execute(
        "INSERT INTO item_comments (id, user_id, target_kind, target_id, body, author_name, via, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![id, user_id, target_kind, target_id, trimmed, author_name.trim(), clean_via, now],
    )?;
    Ok(ItemCommentInfo {
        id,
        target_kind: target_kind.to_string(),
        target_id: target_id.to_string(),
        body: trimmed.to_string(),
        author_name: author_name.trim().to_string(),
        via: clean_via.to_string(),
        created_at: now,
    })
}

pub fn delete_item_comment(
    conn: &Connection,
    user_id: &str,
    target_kind: &str,
    target_id: &str,
    comment_id: &str,
) -> rusqlite::Result<bool> {
    let n = conn.execute(
        "DELETE FROM item_comments
         WHERE id = ?1 AND user_id = ?2 AND target_kind = ?3 AND target_id = ?4",
        params![comment_id, user_id, target_kind, target_id],
    )?;
    Ok(n > 0)
}

/// Puts a to-do on a list of the person's on Cloud (`None`: their own). Its group is the
/// list's key, unless it had one of its own.
pub fn set_list(conn: &Connection, user_id: &str, todo_id: &str, list: Option<&super::todo_cloud::List>) -> rusqlite::Result<bool> {
    let keys: Vec<String> = super::todo_cloud::lists(conn, user_id)?.into_iter().map(|l| l.key).collect();
    let key = list.filter(|l| l.id.is_some()).map_or("~", |l| l.key.as_str());
    let changed = conn.execute(
        "UPDATE todos SET cloud_list_id = ?3, updated_at = ?4, version = version + 1,
                project_group = CASE WHEN project_group = '~' OR project_group IN (SELECT value FROM json_each(?5)) THEN ?6 ELSE project_group END
         WHERE id = ?1 AND user_id = ?2",
        params![todo_id, user_id, list.and_then(|l| l.id.as_deref()), now_ms(), serde_json::json!(keys).to_string(), key],
    )?;
    Ok(changed > 0)
}

/// Maximum characters of `notes` returned per row when `summary_only = true`.
#[allow(dead_code)]
pub const SUMMARY_NOTES_MAX_CHARS: usize = 240;

const TODO_SELECT: &str = "id, user_id, title, notes, status, priority, due_date, tags,
    project_group, space_id, draft_id, source_terminal_id, completed_at, created_at, updated_at,
    start_date, archived_at, cloud_id, cloud_ref, cloud_synced_at,
    version, due_has_time, reminder_minutes, recurrence, agent_id, canceled_at,
    COALESCE(NULLIF(cloud_ref, ''), 'ODK-' || ref_seq),
    (SELECT i.id FROM bot_work_items i WHERE i.todo_id = todos.id),
    CASE WHEN NULLIF(cloud_ref, '') IS NOT NULL THEN 'ODK-' || ref_seq END, cloud_list_id";

const TODO_SELECT_SUMMARY: &str = "id, user_id, title, substr(notes, 1, 240), status, priority, due_date, tags,
    project_group, space_id, draft_id, source_terminal_id, completed_at, created_at, updated_at,
    start_date, archived_at, cloud_id, cloud_ref, cloud_synced_at,
    version, due_has_time, reminder_minutes, recurrence, agent_id, canceled_at,
    COALESCE(NULLIF(cloud_ref, ''), 'ODK-' || ref_seq),
    (SELECT i.id FROM bot_work_items i WHERE i.todo_id = todos.id),
    CASE WHEN NULLIF(cloud_ref, '') IS NOT NULL THEN 'ODK-' || ref_seq END, cloud_list_id";

pub fn get_todo(
    conn: &Connection,
    user_id: &str,
    todo_id: &str,
) -> rusqlite::Result<Option<TodoInfo>> {
    let Some(mut todo) = conn
        .query_row(
            &format!("SELECT {TODO_SELECT} FROM todos WHERE id = ?1 AND user_id = ?2"),
            params![todo_id, user_id],
            map_todo_row,
        )
        .optional()?
    else {
        return Ok(None);
    };
    todo.attachments = list_attachments_for_todo(conn, user_id, &todo.id)?;
    Ok(Some(todo))
}

pub struct NewTodo<'a> {
    pub title: &'a str,
    pub notes: &'a str,
    pub due_date: Option<&'a str>,
    pub priority: u8,
    pub tags: &'a [String],
    pub project_group: &'a str,
    /// `None` = omitted (auto-resolve from `source_terminal_id`);
    /// `Some(None)` = explicitly unscoped; `Some(Some(id))` = explicit space.
    pub space_id: Option<Option<&'a str>>,
    pub draft_id: Option<&'a str>,
    pub source_terminal_id: Option<&'a str>,
}

pub fn create_todo(
    conn: &Connection,
    user_id: &str,
    input: NewTodo<'_>,
) -> Result<TodoInfo, TodoWriteError> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err(TodoWriteError::BadRequest(
            "title must not be empty".to_string(),
        ));
    }
    let due_date = match input.due_date.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => Some(validate_due_date(raw).map_err(TodoWriteError::BadRequest)?),
        None => None,
    };
    let priority = validate_priority(i64::from(input.priority))
        .map_err(TodoWriteError::BadRequest)?;
    let normalized_tags =
        draft_tags::normalize_tags(input.tags).map_err(TodoWriteError::BadRequest)?;
    let project_group = if input.project_group.trim().is_empty() {
        "~"
    } else {
        input.project_group.trim()
    };
    let draft_id = input.draft_id.map(str::trim).filter(|s| !s.is_empty());
    let source_terminal_id = input
        .source_terminal_id
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let tx = WriteTx::begin(conn)?;
    let conn: &Connection = &tx;
    let resolved_space_id: Option<String> = match input.space_id {
        Some(explicit) => explicit
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        None => match source_terminal_id {
            Some(tid) => super::spaces::resolve_space_id_for_terminal(conn, user_id, tid)?,
            None => None,
        },
    };

    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    conn.execute(
        "INSERT INTO todos (
            id, user_id, title, notes, status, priority, due_date, tags,
            project_group, space_id, draft_id, source_terminal_id,
            completed_at, created_at, updated_at, ref_seq
         ) VALUES (?1, ?2, ?3, ?4, 'open', ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL, ?12, ?13, ?14)",
        params![
            id,
            user_id,
            title,
            input.notes,
            i64::from(priority),
            due_date,
            draft_tags::to_stored(&normalized_tags),
            project_group,
            resolved_space_id,
            draft_id,
            source_terminal_id,
            now,
            now,
            super::local_task_refs::take_seq(conn)?,
        ],
    )?;
    let out = get_todo(conn, user_id, &id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    tx.commit()?;
    Ok(out)
}

#[derive(Default)]
pub struct TodoPatch<'a> {
    pub title: Option<&'a str>,
    pub notes: Option<&'a str>,
    pub status: Option<&'a str>,
    pub priority: Option<i64>,
    pub start_date: Option<Option<&'a str>>,
    pub due_date: Option<Option<&'a str>>,
    pub due_has_time: Option<bool>,
    pub reminder_minutes: Option<Option<i64>>,
    pub recurrence: Option<Option<&'a str>>,
    pub agent_id: Option<Option<&'a str>>,
    pub tags: Option<&'a [String]>,
    pub project_group: Option<&'a str>,
    pub space_id: Option<Option<&'a str>>,
    pub draft_id: Option<Option<&'a str>>,
    pub archived_at: Option<Option<i64>>,
    pub cloud_id: Option<Option<&'a str>>,
    pub cloud_ref: Option<Option<&'a str>>,
    pub cloud_synced_at: Option<Option<i64>>,
}

pub fn update_todo(
    conn: &Connection,
    user_id: &str,
    todo_id: &str,
    patch: TodoPatch<'_>,
) -> Result<Option<TodoInfo>, TodoWriteError> {
    let tx = WriteTx::begin(conn)?;
    let conn: &Connection = &tx;
    let Some(existing) = get_todo(conn, user_id, todo_id)? else {
        return Ok(None);
    };

    let next_title = match patch.title {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Err(TodoWriteError::BadRequest(
                    "title must not be empty".to_string(),
                ));
            }
            trimmed.to_string()
        }
        None => existing.title.clone(),
    };
    let next_notes = patch.notes.unwrap_or(&existing.notes);
    let next_status = match patch.status {
        Some(raw) => validate_status(raw).map_err(TodoWriteError::BadRequest)?,
        None => existing.status.as_str(),
    };
    let next_priority = match patch.priority {
        Some(p) => validate_priority(p).map_err(TodoWriteError::BadRequest)?,
        None => existing.priority,
    };
    let next_start_date: Option<String> = match patch.start_date {
        Some(Some(raw)) if !raw.trim().is_empty() => {
            Some(validate_due_date(raw).map_err(TodoWriteError::BadRequest)?)
        }
        Some(_) => None,
        None => existing.start_date.clone(),
    };
    let next_due_date: Option<String> = match patch.due_date {
        Some(Some(raw)) if !raw.trim().is_empty() => {
            Some(validate_due_date(raw).map_err(TodoWriteError::BadRequest)?)
        }
        Some(_) => None,
        None => existing.due_date.clone(),
    };
    let next_tags_json: Option<String> = match patch.tags {
        Some(tags) => Some(draft_tags::to_stored(
            &draft_tags::normalize_tags(tags).map_err(TodoWriteError::BadRequest)?,
        )),
        None => None,
    };
    let next_project_group = patch
        .project_group
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&existing.project_group);
    let next_space_id: Option<String> = match patch.space_id {
        Some(v) => v.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
        None => existing.space_id.clone(),
    };
    let next_draft_id: Option<String> = match patch.draft_id {
        Some(v) => v.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
        None => existing.draft_id.clone(),
    };
    let next_archived_at: Option<i64> = match patch.archived_at {
        Some(v) => v,
        None => existing.archived_at,
    };
    let next_cloud_id: Option<String> = match patch.cloud_id {
        Some(v) => v.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
        None => existing.cloud_id.clone(),
    };
    let next_cloud_ref: Option<String> = match patch.cloud_ref {
        Some(v) => v.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
        None => existing.cloud_ref.clone(),
    };
    let next_cloud_synced_at: Option<i64> = match patch.cloud_synced_at {
        Some(v) => v,
        None => existing.cloud_synced_at,
    };
    let next_due_has_time = patch.due_has_time.unwrap_or(existing.due_has_time);
    let next_reminder_minutes: Option<i64> = match patch.reminder_minutes {
        Some(v) => v,
        None => existing.reminder_minutes,
    };
    let next_recurrence: Option<String> = match patch.recurrence {
        Some(v) => v.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
        None => existing.recurrence.clone(),
    };
    let next_agent_id: Option<String> = match patch.agent_id {
        Some(v) => v.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
        None => existing.agent_id.clone(),
    };

    let now = now_ms();
    // Each time belongs to its own status: done and canceled can change into each other.
    let since = |status: &str, at: Option<i64>| match (next_status == status, existing.status == status) {
        (true, true) => at,
        (true, false) => Some(now),
        (false, _) => None,
    };
    let next_completed_at = since("done", existing.completed_at);
    let next_canceled_at = since("canceled", existing.canceled_at);

    conn.execute(
        "UPDATE todos
         SET title = ?1, notes = ?2, status = ?3, priority = ?4, due_date = ?5,
             tags = COALESCE(?6, tags), project_group = ?7, space_id = ?8,
             draft_id = ?9, completed_at = ?10, updated_at = ?11,
             start_date = ?12, archived_at = ?13, cloud_id = ?14,
             cloud_ref = ?15, cloud_synced_at = ?16,
             version = version + 1, due_has_time = ?17, reminder_minutes = ?18,
             recurrence = ?19, agent_id = ?20, canceled_at = ?21
         WHERE id = ?22 AND user_id = ?23",
        params![
            next_title,
            next_notes,
            next_status,
            i64::from(next_priority),
            next_due_date,
            next_tags_json,
            next_project_group,
            next_space_id,
            next_draft_id,
            next_completed_at,
            now,
            next_start_date,
            next_archived_at,
            next_cloud_id,
            next_cloud_ref,
            next_cloud_synced_at,
            if next_due_has_time { 1_i64 } else { 0_i64 },
            next_reminder_minutes,
            next_recurrence,
            next_agent_id,
            next_canceled_at,
            todo_id,
            user_id,
        ],
    )?;
    let out = get_todo(conn, user_id, todo_id)?;
    if let Some(todo) = out.as_ref().filter(|t| t.cloud_id != existing.cloud_id || t.cloud_ref != existing.cloud_ref) {
        super::todo_items::bind_to_cloud(conn, todo)?;
    }
    tx.commit()?;
    Ok(out)
}

pub fn complete_todo(
    conn: &Connection,
    user_id: &str,
    todo_id: &str,
) -> rusqlite::Result<Option<TodoInfo>> {
    let tx = WriteTx::begin(conn)?;
    let conn: &Connection = &tx;
    let Some(existing) = get_todo(conn, user_id, todo_id)? else {
        return Ok(None);
    };
    let now = now_ms();
    let completed_at = existing.completed_at.unwrap_or(now);
    conn.execute(
        "UPDATE todos SET status = 'done', completed_at = ?1, canceled_at = NULL, updated_at = ?2
         WHERE id = ?3 AND user_id = ?4",
        params![completed_at, now, todo_id, user_id],
    )?;
    let out = get_todo(conn, user_id, todo_id)?;
    tx.commit()?;
    Ok(out)
}

pub fn reopen_todo(
    conn: &Connection,
    user_id: &str,
    todo_id: &str,
) -> rusqlite::Result<Option<TodoInfo>> {
    let tx = WriteTx::begin(conn)?;
    let conn: &Connection = &tx;
    if get_todo(conn, user_id, todo_id)?.is_none() {
        return Ok(None);
    }
    let now = now_ms();
    conn.execute(
        "UPDATE todos SET status = 'open', completed_at = NULL, canceled_at = NULL, updated_at = ?1
         WHERE id = ?2 AND user_id = ?3",
        params![now, todo_id, user_id],
    )?;
    let out = get_todo(conn, user_id, todo_id)?;
    tx.commit()?;
    Ok(out)
}

pub fn delete_todo(
    conn: &Connection,
    user_id: &str,
    todo_id: &str,
) -> rusqlite::Result<bool> {
    let tx = WriteTx::begin(conn)?;
    let conn: &Connection = &tx;
    super::todo_cloud::before_delete(conn, user_id, todo_id)?;
    conn.execute(
        "DELETE FROM todo_attachments WHERE todo_id = ?1 AND user_id = ?2",
        params![todo_id, user_id],
    )?;
    let affected = conn.execute(
        "DELETE FROM todos WHERE id = ?1 AND user_id = ?2",
        params![todo_id, user_id],
    )?;
    tx.commit()?;
    Ok(affected > 0)
}

pub fn create_todo_attachment(
    conn: &Connection,
    user_id: &str,
    todo_id: &str,
    filename: &str,
    mime: &str,
    bytes: &[u8],
) -> rusqlite::Result<Option<(TodoAttachmentInfo, TodoInfo)>> {
    let tx = WriteTx::begin(conn)?;
    let conn: &Connection = &tx;
    let exists: Option<String> = conn
        .query_row(
            "SELECT id FROM todos WHERE id = ?1 AND user_id = ?2",
            params![todo_id, user_id],
            |r| r.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Ok(None);
    }

    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    let clean_name = filename.trim();
    let safe_name = if clean_name.is_empty() {
        "pasted-image"
    } else {
        clean_name
    };
    let size_bytes = bytes.len() as i64;
    conn.execute(
        "INSERT INTO todo_attachments (
            id, todo_id, user_id, filename, mime, size_bytes, bytes, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![id, todo_id, user_id, safe_name, mime, size_bytes, bytes, now],
    )?;
    conn.execute(
        "UPDATE todos SET updated_at = ?1 WHERE id = ?2 AND user_id = ?3",
        params![now, todo_id, user_id],
    )?;
    let attachment = TodoAttachmentInfo {
        id,
        todo_id: todo_id.to_string(),
        filename: safe_name.to_string(),
        mime: mime.to_string(),
        size_bytes,
        created_at: now,
        cloud_attachment_id: None,
    };
    let Some(todo) = get_todo(conn, user_id, todo_id)? else {
        return Ok(None);
    };
    tx.commit()?;
    Ok(Some((attachment, todo)))
}

pub fn get_todo_attachment(
    conn: &Connection,
    user_id: &str,
    todo_id: &str,
    attachment_id: &str,
) -> rusqlite::Result<Option<(TodoAttachmentInfo, Vec<u8>)>> {
    conn.query_row(
        "SELECT id, todo_id, filename, mime, size_bytes, created_at, cloud_attachment_id, bytes
         FROM todo_attachments
         WHERE id = ?1 AND todo_id = ?2 AND user_id = ?3",
        params![attachment_id, todo_id, user_id],
        |row| {
            let info = map_attachment_row(row)?;
            let bytes: Vec<u8> = row.get(7)?;
            Ok((info, bytes))
        },
    )
    .optional()
}

pub fn delete_todo_attachment(
    conn: &Connection,
    user_id: &str,
    todo_id: &str,
    attachment_id: &str,
) -> rusqlite::Result<Option<TodoInfo>> {
    let tx = WriteTx::begin(conn)?;
    let conn: &Connection = &tx;
    let affected = conn.execute(
        "DELETE FROM todo_attachments WHERE id = ?1 AND todo_id = ?2 AND user_id = ?3",
        params![attachment_id, todo_id, user_id],
    )?;
    if affected == 0 {
        return Ok(None);
    }
    let now = now_ms();
    conn.execute(
        "UPDATE todos SET updated_at = ?1 WHERE id = ?2 AND user_id = ?3",
        params![now, todo_id, user_id],
    )?;
    let out = get_todo(conn, user_id, todo_id)?;
    tx.commit()?;
    Ok(out)
}

fn matches_query_token(todo: &TodoInfo, token: &str) -> bool {
    if let Some(tag_part) = token.strip_prefix('#') {
        if !tag_part.is_empty() {
            return todo
                .tags
                .iter()
                .any(|t| draft_tags::tag_matches(t, tag_part));
        }
    }
    let needle = token.to_lowercase();
    todo.title.to_lowercase().contains(&needle)
        || todo.notes.to_lowercase().contains(&needle)
        || todo.project_group.to_lowercase().contains(&needle)
        || todo
            .tags
            .iter()
            .any(|t| t.to_lowercase().contains(&needle))
        || todo
            .inline_tags
            .iter()
            .any(|t| t.to_lowercase().contains(&needle))
}

fn fetch_scoped_todos(
    conn: &Connection,
    user_id: &str,
    project_group: Option<&str>,
    space_id: Option<&str>,
    include_unscoped: bool,
    draft_id: Option<&str>,
    summary_only: bool,
) -> rusqlite::Result<Vec<TodoInfo>> {
    let proj = project_group.map(str::trim).filter(|p| !p.is_empty());
    let space = space_id.map(str::trim).filter(|s| !s.is_empty());
    let draft = draft_id.map(str::trim).filter(|d| !d.is_empty());
    let space_clause = if include_unscoped {
        "(?3 IS NULL OR space_id = ?3 OR space_id IS NULL)"
    } else {
        "(?3 IS NULL OR space_id = ?3)"
    };
    let select_cols = if summary_only {
        TODO_SELECT_SUMMARY
    } else {
        TODO_SELECT
    };
    let sql = format!(
        "SELECT {select_cols}
         FROM todos
         WHERE user_id = ?1
           AND (?2 IS NULL OR project_group = ?2)
           AND {space_clause}
           AND (?4 IS NULL OR draft_id = ?4)"
    );
    let mut stmt = conn.prepare(&sql)?;
    let iter = stmt.query_map(params![user_id, proj, space, draft], map_todo_row)?;
    iter.collect()
}

pub fn list_todos(
    conn: &Connection,
    user_id: &str,
    filter: &TodoListFilter<'_>,
) -> rusqlite::Result<Vec<TodoInfo>> {
    list_todos_filtered(conn, user_id, filter, false)
}

/// List todos with optional `summary_only` SQL projection.
///
/// When `summary_only` is `true`, `notes` is truncated in SQL via `substr(notes, 1, 240)`
/// so list views avoid transferring multi-KB note bodies while preserving all metadata.
/// When `summary_only` is `false`, full `notes` are returned (identical to [`list_todos`]).
pub fn list_todos_filtered(
    conn: &Connection,
    user_id: &str,
    filter: &TodoListFilter<'_>,
    summary_only: bool,
) -> rusqlite::Result<Vec<TodoInfo>> {
    let mut rows = fetch_scoped_todos(
        conn,
        user_id,
        filter.project_group,
        filter.space_id,
        filter.include_unscoped,
        filter.draft_id,
        summary_only,
    )?;

    let view = filter.view.unwrap_or(TodoView::Open);
    let today = filter.today;
    match view {
        TodoView::Inbox => rows.retain(|t| is_open_status(&t.status) && t.archived_at.is_none() && t.due_date.is_none()),
        TodoView::Today => {
            rows.retain(|t| is_open_status(&t.status) && t.archived_at.is_none() && t.due_date.as_deref().is_some_and(|d| d <= today))
        }
        TodoView::Upcoming => {
            rows.retain(|t| is_open_status(&t.status) && t.archived_at.is_none() && t.due_date.as_deref().is_some_and(|d| d > today))
        }
        TodoView::Open => rows.retain(|t| is_open_status(&t.status) && t.archived_at.is_none()),
        TodoView::Done => rows.retain(|t| t.status == "done"),
        TodoView::Canceled => rows.retain(|t| t.status == "canceled"),
        TodoView::All => {}
    }

    if let Some(p) = filter.priority {
        rows.retain(|t| t.priority == p);
    }
    if let Some(min_p) = filter.min_priority {
        rows.retain(|t| t.priority >= min_p);
    }
    if filter.untagged {
        rows.retain(|t| t.tags.is_empty() && t.inline_tags.is_empty());
    }

    let required_tags: Vec<String> = filter
        .tags
        .iter()
        .map(|t| t.trim().trim_start_matches('#').trim().to_string())
        .filter(|t| !t.is_empty())
        .collect();
    if !required_tags.is_empty() {
        rows.retain(|t| {
            required_tags
                .iter()
                .all(|req| t.tags.iter().any(|tag| draft_tags::tag_matches(tag, req)))
        });
    }

    if let Some(q) = filter.q.map(str::trim).filter(|q| !q.is_empty()) {
        let tokens: Vec<&str> = q.split_whitespace().collect();
        rows.retain(|t| tokens.iter().all(|tok| matches_query_token(t, tok)));
    }

    match view {
        TodoView::Done | TodoView::Canceled => {
            rows.sort_by(|a, b| {
                let ended = |t: &TodoInfo| t.completed_at.or(t.canceled_at).unwrap_or(i64::MIN);
                ended(b)
                    .cmp(&ended(a))
                    .then_with(|| b.updated_at.cmp(&a.updated_at))
                    .then_with(|| b.created_at.cmp(&a.created_at))
            });
        }
        TodoView::Upcoming => {
            rows.sort_by(|a, b| {
                a.due_date
                    .as_deref()
                    .cmp(&b.due_date.as_deref())
                    .then_with(|| b.priority.cmp(&a.priority))
                    .then_with(|| b.created_at.cmp(&a.created_at))
            });
        }
        TodoView::Inbox | TodoView::Today | TodoView::Open | TodoView::All => {
            rows.sort_by(|a, b| {
                let status_rank = |t: &TodoInfo| match t.status.as_str() {
                    "done" => 1u8,
                    "canceled" => 2u8,
                    _ => 0u8,
                };
                let overdue_rank = |t: &TodoInfo| {
                    if is_open_status(&t.status) && t.due_date.as_deref().is_some_and(|d| d < today) {
                        0u8
                    } else {
                        1u8
                    }
                };
                fn due_key(t: &TodoInfo) -> (u8, &str) {
                    match t.due_date.as_deref() {
                        Some(d) => (0u8, d),
                        None => (1u8, ""),
                    }
                }
                status_rank(a)
                    .cmp(&status_rank(b))
                    .then_with(|| overdue_rank(a).cmp(&overdue_rank(b)))
                    .then_with(|| due_key(a).cmp(&due_key(b)))
                    .then_with(|| b.priority.cmp(&a.priority))
                    .then_with(|| b.created_at.cmp(&a.created_at))
            });
        }
    }

    if let Some(offset) = filter.offset {
        if offset >= rows.len() {
            rows.clear();
        } else if offset > 0 {
            rows.drain(..offset);
        }
    }
    if let Some(limit) = filter.limit {
        rows.truncate(limit);
    }

    attach_todo_attachments(conn, user_id, &mut rows)?;
    Ok(rows)
}

pub fn counts(
    conn: &Connection,
    user_id: &str,
    today: &str,
    space_id: Option<&str>,
    include_unscoped: bool,
    project_group: Option<&str>,
    today_start_ms: Option<i64>,
) -> rusqlite::Result<TodoCounts> {
    let rows = fetch_scoped_todos(conn, user_id, project_group, space_id, include_unscoped, None, true)?;
    let mut out = TodoCounts {
        inbox: 0,
        today: 0,
        overdue: 0,
        upcoming: 0,
        open: 0,
        done_today: 0,
    };

    for t in &rows {
        if is_open_status(&t.status) && t.archived_at.is_none() {
            out.open += 1;
            match t.due_date.as_deref() {
                None => out.inbox += 1,
                Some(d) if d < today => {
                    out.overdue += 1;
                    out.today += 1;
                }
                Some(d) if d == today => {
                    out.today += 1;
                }
                Some(_) => {
                    out.upcoming += 1;
                }
            }
        } else if t.status == "done" {
            if let Some(ts) = t.completed_at {
                let is_today = match today_start_ms {
                    Some(start) => ts >= start && ts < start.saturating_add(86_400_000),
                    None => DateTime::from_timestamp_millis(ts)
                        .is_some_and(|dt| dt.format("%Y-%m-%d").to_string() == today),
                };
                if is_today {
                    out.done_today += 1;
                }
            }
        }
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{init_db, machines, spaces, users, workspace_groups};

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        users::create_user(&conn, "u1", "local", "u1", "Test", None, "admin").unwrap();
        machines::ensure_machine_for_user(&conn, "m1", "u1", "Mac", Some("macos"), Some("/Users/t")).unwrap();
        conn
    }

    fn mk<'a>(title: &'a str) -> NewTodo<'a> {
        NewTodo {
            title,
            notes: "",
            due_date: None,
            priority: 0,
            tags: &[],
            project_group: "~",
            space_id: None,
            draft_id: None,
            source_terminal_id: None,
        }
    }

    #[test]
    fn crud_validation_and_inline_tags_from_title_and_notes() {
        let conn = test_conn();

        assert!(matches!(create_todo(&conn, "u1", mk("   ")), Err(TodoWriteError::BadRequest(_))));
        assert!(matches!(
            create_todo(&conn, "u1", NewTodo { due_date: Some("2026-02-30"), ..mk("Bad date") }),
            Err(TodoWriteError::BadRequest(_))
        ));
        assert!(matches!(
            create_todo(&conn, "u1", NewTodo { priority: 4, ..mk("Bad prio") }),
            Err(TodoWriteError::BadRequest(_))
        ));

        let explicit = vec!["Work".to_string()];
        let created = create_todo(
            &conn,
            "u1",
            NewTodo {
                title: "Fix login #auth/oauth",
                notes: "Check #work and #cafe #1a2b3c",
                due_date: Some("2026-12-01"),
                priority: 3,
                tags: &explicit,
                project_group: "webmux",
                space_id: None,
                draft_id: Some("draft-1"),
                source_terminal_id: None,
            },
        )
        .unwrap();

        assert_eq!(created.status, "open");
        assert_eq!(created.priority, 3);
        assert_eq!(created.due_date.as_deref(), Some("2026-12-01"));
        assert_eq!(created.tags, vec!["Work", "auth/oauth", "cafe"]);
        assert_eq!(created.inline_tags, vec!["auth/oauth", "cafe"]);
        assert_eq!(created.draft_id.as_deref(), Some("draft-1"));
        assert!(created.completed_at.is_none());

        // Complete & reopen update completed_at cleanly.
        let done = complete_todo(&conn, "u1", &created.id).unwrap().unwrap();
        assert_eq!(done.status, "done");
        assert!(done.completed_at.is_some());

        let reopened = reopen_todo(&conn, "u1", &created.id).unwrap().unwrap();
        assert_eq!(reopened.status, "open");
        assert!(reopened.completed_at.is_none());

        // Patch status to done sets completed_at; clearing due_date & draft_id works.
        let patched = update_todo(
            &conn,
            "u1",
            &created.id,
            TodoPatch {
                status: Some("done"),
                due_date: Some(None),
                draft_id: Some(None),
                ..Default::default()
            },
        )
        .unwrap()
        .unwrap();
        assert_eq!(patched.status, "done");
        assert!(patched.completed_at.is_some());
        assert!(patched.due_date.is_none());
        assert!(patched.draft_id.is_none());

        assert!(delete_todo(&conn, "u1", &created.id).unwrap());
        assert!(get_todo(&conn, "u1", &created.id).unwrap().is_none());
    }

    #[test]
    fn canceled_is_over_but_not_done() {
        let conn = test_conn();
        let today = "2026-12-05";
        let set = |id: &str, status: &str| {
            let patch = TodoPatch { status: Some(status), ..Default::default() };
            update_todo(&conn, "u1", id, patch).unwrap().unwrap()
        };
        let late = create_todo(&conn, "u1", NewTodo { due_date: Some("2026-12-01"), ..mk("Late") }).unwrap();
        let open = create_todo(&conn, "u1", mk("Open")).unwrap();
        let done = create_todo(&conn, "u1", mk("Done")).unwrap();
        complete_todo(&conn, "u1", &done.id).unwrap();

        let canceled = set(&late.id, "canceled");
        assert_eq!(canceled.status, "canceled");
        assert!(canceled.canceled_at.is_some() && canceled.completed_at.is_none());
        // Said again, it keeps the time it was canceled at.
        conn.execute("UPDATE todos SET canceled_at = 5 WHERE id = ?1", params![late.id]).unwrap();
        assert_eq!(set(&late.id, "canceled").canceled_at, Some(5));

        // In no open view or count, nor among the done; last where everything is listed.
        let c = counts(&conn, "u1", today, None, true, None, None).unwrap();
        assert_eq!((c.open, c.inbox, c.today, c.overdue), (1, 1, 0, 0));
        let titles = |view| {
            let filter = TodoListFilter { view: Some(view), today, include_unscoped: true, ..Default::default() };
            list_todos(&conn, "u1", &filter).unwrap().into_iter().map(|t| t.title).collect::<Vec<_>>()
        };
        assert_eq!(titles(TodoView::Open), ["Open"]);
        assert!(titles(TodoView::Today).is_empty());
        assert_eq!(titles(TodoView::Done), ["Done"]);
        assert_eq!(titles(TodoView::Canceled), ["Late"]);
        assert_eq!(titles(TodoView::All), ["Open", "Done", "Late"]);

        // Done and canceled change into each other, with the time of the one it is.
        let now_done = set(&late.id, "done");
        assert!(now_done.completed_at.is_some() && now_done.canceled_at.is_none());
        let again = set(&late.id, "canceled");
        assert!(again.completed_at.is_none() && again.canceled_at.is_some());
        let completed = complete_todo(&conn, "u1", &late.id).unwrap().unwrap();
        assert!(completed.completed_at.is_some() && completed.canceled_at.is_none());
        set(&late.id, "canceled");
        let reopened = reopen_todo(&conn, "u1", &late.id).unwrap().unwrap();
        assert_eq!((reopened.status.as_str(), reopened.canceled_at), ("open", None));
        assert!(matches!(
            update_todo(&conn, "u1", &open.id, TodoPatch { status: Some("cancelled"), ..Default::default() }),
            Err(TodoWriteError::BadRequest(_))
        ));
    }

    #[test]
    fn smart_views_overdue_ordering_and_counts() {
        let conn = test_conn();
        let today = "2026-12-05";

        let inbox_low = create_todo(&conn, "u1", NewTodo { priority: 1, ..mk("Inbox low") }).unwrap();
        let inbox_hi = create_todo(&conn, "u1", NewTodo { priority: 3, ..mk("Inbox high") }).unwrap();
        let overdue_old = create_todo(&conn, "u1", NewTodo { due_date: Some("2026-12-01"), priority: 1, ..mk("Overdue old") }).unwrap();
        let overdue_new = create_todo(&conn, "u1", NewTodo { due_date: Some("2026-12-04"), priority: 3, ..mk("Overdue new") }).unwrap();
        let due_today_lo = create_todo(&conn, "u1", NewTodo { due_date: Some("2026-12-05"), priority: 1, ..mk("Today low") }).unwrap();
        let due_today_hi = create_todo(&conn, "u1", NewTodo { due_date: Some("2026-12-05"), priority: 3, ..mk("Today high") }).unwrap();
        let upcoming_1 = create_todo(&conn, "u1", NewTodo { due_date: Some("2026-12-06"), priority: 1, ..mk("Tomorrow") }).unwrap();
        let upcoming_2 = create_todo(&conn, "u1", NewTodo { due_date: Some("2026-12-10"), priority: 3, ..mk("Next week") }).unwrap();
        let done_item = create_todo(&conn, "u1", mk("Finished")).unwrap();
        complete_todo(&conn, "u1", &done_item.id).unwrap();
        // Force completed_at to 2026-12-05T12:00:00Z so done_today matches `today`.
        let done_ts = NaiveDate::from_ymd_opt(2026, 12, 5)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap()
            .and_utc()
            .timestamp_millis();
        conn.execute("UPDATE todos SET completed_at = ?1 WHERE id = ?2", params![done_ts, done_item.id]).unwrap();

        let ids = |view: TodoView| -> Vec<String> {
            list_todos(&conn, "u1", &TodoListFilter { view: Some(view), today, ..Default::default() })
                .unwrap()
                .into_iter()
                .map(|t| t.id)
                .collect()
        };

        assert_eq!(ids(TodoView::Inbox), vec![inbox_hi.id.clone(), inbox_low.id.clone()]);
        // Today includes overdue first (oldest due_date first), then today by priority DESC.
        assert_eq!(
            ids(TodoView::Today),
            vec![overdue_old.id.clone(), overdue_new.id.clone(), due_today_hi.id.clone(), due_today_lo.id.clone()]
        );
        assert_eq!(ids(TodoView::Upcoming), vec![upcoming_1.id.clone(), upcoming_2.id.clone()]);
        assert_eq!(ids(TodoView::Done), vec![done_item.id.clone()]);

        let all_ids = ids(TodoView::All);
        assert_eq!(all_ids.len(), 9);
        assert_eq!(all_ids.last().unwrap(), &done_item.id);
        assert_eq!(all_ids[0], overdue_old.id);

        let c = counts(&conn, "u1", today, None, false, None, None).unwrap();
        assert_eq!(
            c,
            TodoCounts {
                inbox: 2,
                today: 4,
                overdue: 2,
                upcoming: 2,
                open: 8,
                done_today: 1,
            }
        );
    }

    #[test]
    fn space_auto_resolution_and_space_delete_unassigns_todos() {
        let conn = test_conn();
        let sp = spaces::create_space(&conn, "sp-1", "u1", "Work", None, None, None, 0).unwrap();
        let grp = workspace_groups::create_workspace_group_in_space(
            &conn, "grp-1", "u1", "m1", "Backend", 0, Some(&sp.id),
        )
        .unwrap();
        conn.execute(
            "INSERT INTO terminal_sessions (id, machine_id, title, title_source, cwd, workspace_group_id, cols, rows, created_at)
             VALUES ('term-1', 'm1', 'bash', 'none', '/work', ?1, 80, 24, 1)",
            params![grp.id],
        )
        .unwrap();

        // Auto-resolves space from source_terminal_id.
        let t_auto = create_todo(
            &conn,
            "u1",
            NewTodo { source_terminal_id: Some("term-1"), ..mk("Auto space") },
        )
        .unwrap();
        assert_eq!(t_auto.space_id.as_deref(), Some("sp-1"));

        // Explicitly cleared space_id stays None even with source_terminal_id.
        let t_unscoped = create_todo(
            &conn,
            "u1",
            NewTodo { space_id: Some(None), source_terminal_id: Some("term-1"), ..mk("No space") },
        )
        .unwrap();
        assert!(t_unscoped.space_id.is_none());

        // include_unscoped includes both.
        let scoped = list_todos(
            &conn,
            "u1",
            &TodoListFilter { today: "2026-12-01", space_id: Some("sp-1"), include_unscoped: false, ..Default::default() },
        )
        .unwrap();
        assert_eq!(scoped.len(), 1);
        let with_unscoped = list_todos(
            &conn,
            "u1",
            &TodoListFilter { today: "2026-12-01", space_id: Some("sp-1"), include_unscoped: true, ..Default::default() },
        )
        .unwrap();
        assert_eq!(with_unscoped.len(), 2);

        // Deleting the space unassigns todo space_id without deleting the todo.
        assert!(spaces::delete_space(&conn, "u1", "sp-1").unwrap());
        let after = get_todo(&conn, "u1", &t_auto.id).unwrap().unwrap();
        assert!(after.space_id.is_none());
    }

    #[test]
    fn summary_only_truncates_long_notes_while_preserving_metadata_and_default_returns_full() {
        let conn = test_conn();
        let sp = spaces::create_space(&conn, "sp-sum", "u1", "Docs", None, None, None, 0).unwrap();

        let long_notes = format!("Intro: {}", "a".repeat(8 * 1024));
        let unicode_notes = "你好世界".repeat(100); // 400 UTF-8 chars (> 240)
        let short_notes = "short note";

        let explicit_tags = vec!["backend".to_string(), "perf".to_string()];
        let long_todo = create_todo(
            &conn,
            "u1",
            NewTodo {
                title: "Optimize queries #sql",
                notes: &long_notes,
                due_date: Some("2026-12-20"),
                priority: 3,
                tags: &explicit_tags,
                project_group: "hub",
                space_id: Some(Some(&sp.id)),
                draft_id: Some("draft-9"),
                source_terminal_id: Some("term-9"),
            },
        )
        .unwrap();
        let unicode_todo = create_todo(
            &conn,
            "u1",
            NewTodo {
                title: "CJK summary",
                notes: &unicode_notes,
                priority: 2,
                ..mk("CJK summary")
            },
        )
        .unwrap();
        let short_todo = create_todo(
            &conn,
            "u1",
            NewTodo {
                title: "Short note",
                notes: short_notes,
                priority: 1,
                ..mk("Short note")
            },
        )
        .unwrap();

        let filter = TodoListFilter {
            view: Some(TodoView::All),
            today: "2026-12-05",
            ..Default::default()
        };

        // summary_only = true truncates multi-KB & multi-byte notes to 240 chars while preserving metadata.
        let summary_rows = list_todos_filtered(&conn, "u1", &filter, true).unwrap();
        let by_id = |rows: &[TodoInfo], id: &str| rows.iter().find(|t| t.id == id).unwrap().clone();

        let s_long = by_id(&summary_rows, &long_todo.id);
        assert_eq!(s_long.notes.chars().count(), SUMMARY_NOTES_MAX_CHARS);
        assert_eq!(s_long.notes, long_notes.chars().take(SUMMARY_NOTES_MAX_CHARS).collect::<String>());
        assert_eq!(s_long.title, "Optimize queries #sql");
        assert_eq!(s_long.status, "open");
        assert_eq!(s_long.priority, 3);
        assert_eq!(s_long.due_date.as_deref(), Some("2026-12-20"));
        assert_eq!(s_long.project_group, "hub");
        assert_eq!(s_long.space_id.as_deref(), Some("sp-sum"));
        assert_eq!(s_long.draft_id.as_deref(), Some("draft-9"));
        assert_eq!(s_long.source_terminal_id.as_deref(), Some("term-9"));
        assert!(s_long.tags.contains(&"backend".to_string()));
        assert!(s_long.tags.contains(&"perf".to_string()));
        assert!(s_long.tags.contains(&"sql".to_string()));

        let s_unicode = by_id(&summary_rows, &unicode_todo.id);
        assert_eq!(s_unicode.notes.chars().count(), SUMMARY_NOTES_MAX_CHARS);
        assert_eq!(
            s_unicode.notes,
            unicode_notes.chars().take(SUMMARY_NOTES_MAX_CHARS).collect::<String>()
        );

        let s_short = by_id(&summary_rows, &short_todo.id);
        assert_eq!(s_short.notes, short_notes);

        // summary_only = false (and default `list_todos`) returns full multi-KB notes untouched.
        let full_rows = list_todos_filtered(&conn, "u1", &filter, false).unwrap();
        assert_eq!(by_id(&full_rows, &long_todo.id).notes, long_notes);
        assert_eq!(by_id(&full_rows, &unicode_todo.id).notes, unicode_notes);
        assert_eq!(by_id(&full_rows, &short_todo.id).notes, short_notes);

        let default_rows = list_todos(&conn, "u1", &filter).unwrap();
        assert_eq!(by_id(&default_rows, &long_todo.id).notes, long_notes);
    }
}
