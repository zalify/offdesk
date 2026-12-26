use axum::{
    extract::{DefaultBodyLimit, Path, Query, State},
    http::StatusCode,
    response::Json,
    routing::{get, post},
    Router,
};
use base64::Engine as _;
use offdesk_protocol::{ItemCommentInfo, TodoAttachmentInfo, TodoInfo};
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::db;
use crate::db::todos::{
    NewTodo, TodoCounts, TodoListFilter, TodoPatch, TodoView, TodoWriteError,
};
use crate::AppState;

fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

#[derive(Deserialize, Default)]
struct ListTodosQuery {
    view: Option<String>,
    today: Option<String>,
    space_id: Option<String>,
    #[serde(default)]
    include_unscoped: Option<bool>,
    project: Option<String>,
    draft_id: Option<String>,
    priority: Option<i64>,
    min_priority: Option<i64>,
    tag: Option<String>,
    untagged: Option<bool>,
    q: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
}

#[derive(Deserialize, Default)]
struct TodoCountsQuery {
    today: Option<String>,
    today_start_ms: Option<i64>,
    space_id: Option<String>,
    #[serde(default)]
    include_unscoped: Option<bool>,
    project: Option<String>,
}

#[derive(Deserialize)]
struct CreateTodoRequest {
    title: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    due_date: Option<String>,
    #[serde(default)]
    priority: i64,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    project_group: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    space_id: Option<Option<String>>,
    #[serde(default)]
    draft_id: Option<String>,
    #[serde(default)]
    source_terminal_id: Option<String>,
    /// One of the person's lists on Cloud (`GET /api/task-lists`). Theirs when there's none.
    #[serde(default)]
    list_id: Option<String>,
    /// Answer once Cloud has it, with its number there. Not for long: without Cloud, or when
    /// it can't be reached, the to-do is made all the same.
    #[serde(default)]
    wait_cloud: bool,
}

#[derive(Deserialize)]
struct UpdateTodoRequest {
    title: Option<String>,
    notes: Option<String>,
    status: Option<String>,
    priority: Option<i64>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    start_date: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    due_date: Option<Option<String>>,
    #[serde(default)]
    due_has_time: Option<bool>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    reminder_minutes: Option<Option<i64>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    recurrence: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    agent_id: Option<Option<String>>,
    #[serde(default)]
    tags: Option<Vec<String>>,
    project_group: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    space_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    draft_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    archived_at: Option<Option<i64>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    cloud_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    cloud_ref: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    cloud_synced_at: Option<Option<i64>>,
    /// Moves it to another of the person's lists on Cloud; null is their own.
    #[serde(default, deserialize_with = "deserialize_double_option")]
    list_id: Option<Option<String>>,
}

type ApiErr = (StatusCode, Json<serde_json::Value>);

fn db_err(e: impl std::fmt::Display) -> ApiErr {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(serde_json::json!({"error": format!("DB error: {e}")})),
    )
}

fn bad_req(msg: impl Into<String>) -> ApiErr {
    (
        StatusCode::BAD_REQUEST,
        Json(serde_json::json!({"error": msg.into()})),
    )
}

fn not_found() -> ApiErr {
    (
        StatusCode::NOT_FOUND,
        Json(serde_json::json!({"error": "todo not found"})),
    )
}

async fn db_blocking<T, F>(state: &AppState, f: F) -> Result<T, ApiErr>
where
    T: Send + 'static,
    F: FnOnce(&rusqlite::Connection) -> Result<T, ApiErr> + Send + 'static,
{
    let pool = state.db.clone();
    tokio::task::spawn_blocking(move || {
        let conn = pool.get().map_err(db_err)?;
        f(&conn)
    })
    .await
    .map_err(|e| db_err(format!("blocking task failed: {e}")))?
}

fn parse_view(raw: Option<&str>) -> Result<TodoView, ApiErr> {
    let Some(v) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(TodoView::Open);
    };
    match v.to_ascii_lowercase().as_str() {
        "inbox" => Ok(TodoView::Inbox),
        "today" => Ok(TodoView::Today),
        "upcoming" => Ok(TodoView::Upcoming),
        "open" => Ok(TodoView::Open),
        "done" => Ok(TodoView::Done),
        "canceled" => Ok(TodoView::Canceled),
        "all" => Ok(TodoView::All),
        other => Err(bad_req(format!(
            "invalid view '{other}' (expected inbox, today, upcoming, open, done, canceled, or all)"
        ))),
    }
}

fn parse_today(raw: Option<&str>) -> Result<String, ApiErr> {
    match raw.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => db::todos::validate_due_date(s).map_err(bad_req),
        None => Ok(db::todos::utc_today_str()),
    }
}

async fn list_todos(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<ListTodosQuery>,
) -> Result<Json<Vec<TodoInfo>>, ApiErr> {
    let view = parse_view(query.view.as_deref())?;
    let today = parse_today(query.today.as_deref())?;
    let priority = query
        .priority
        .map(db::todos::validate_priority)
        .transpose()
        .map_err(bad_req)?;
    let min_priority = query
        .min_priority
        .map(db::todos::validate_priority)
        .transpose()
        .map_err(bad_req)?;
    let tags: Vec<String> = query
        .tag
        .as_deref()
        .map(|raw| {
            raw.split(',')
                .map(|s| s.trim().trim_start_matches('#').trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();

    let user_id = auth_user.user_id;
    let rows = db_blocking(&state, move |conn| {
        if let Some(ref sid) = query.space_id {
            let owner_id = db::space_members::effective_space_owner(conn, &user_id, Some(sid))
                .map_err(db_err)?;
            return db::todos::list_todos(
                conn,
                &owner_id,
                &TodoListFilter {
                    view: Some(view),
                    today: &today,
                    space_id: Some(sid.as_str()),
                    include_unscoped: query.include_unscoped.unwrap_or(false),
                    project_group: query.project.as_deref(),
                    draft_id: query.draft_id.as_deref(),
                    priority,
                    min_priority,
                    tags,
                    untagged: query.untagged.unwrap_or(false),
                    q: query.q.as_deref(),
                    limit: query.limit,
                    offset: query.offset,
                },
            )
            .map_err(db_err);
        }
        let mut out = db::todos::list_todos(
            conn,
            &user_id,
            &TodoListFilter {
                view: Some(view),
                today: &today,
                space_id: None,
                include_unscoped: query.include_unscoped.unwrap_or(false),
                project_group: query.project.as_deref(),
                draft_id: query.draft_id.as_deref(),
                priority,
                min_priority,
                tags: tags.clone(),
                untagged: query.untagged.unwrap_or(false),
                q: query.q.as_deref(),
                limit: query.limit,
                offset: query.offset,
            },
        )
        .map_err(db_err)?;
        let joined = db::space_members::list_joined_space_owners(conn, &user_id).map_err(db_err)?;
        for (sid, owner_id) in joined {
            if owner_id == user_id {
                continue;
            }
            let extra = db::todos::list_todos(
                conn,
                &owner_id,
                &TodoListFilter {
                    view: Some(view),
                    today: &today,
                    space_id: Some(sid.as_str()),
                    include_unscoped: false,
                    project_group: query.project.as_deref(),
                    draft_id: query.draft_id.as_deref(),
                    priority,
                    min_priority,
                    tags: tags.clone(),
                    untagged: query.untagged.unwrap_or(false),
                    q: query.q.as_deref(),
                    limit: query.limit,
                    offset: query.offset,
                },
            )
            .map_err(db_err)?;
            out.extend(extra);
        }
        Ok(out)
    })
    .await?;
    Ok(Json(rows))
}

async fn todo_counts(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<TodoCountsQuery>,
) -> Result<Json<TodoCounts>, ApiErr> {
    let today = parse_today(query.today.as_deref())?;
    let user_id = auth_user.user_id;
    let out = db_blocking(&state, move |conn| {
        let owner_id = db::space_members::effective_space_owner(conn, &user_id, query.space_id.as_deref())
            .map_err(db_err)?;
        db::todos::counts(
            conn,
            &owner_id,
            &today,
            query.space_id.as_deref(),
            query.include_unscoped.unwrap_or(false),
            query.project.as_deref(),
            query.today_start_ms,
        )
        .map_err(db_err)
    })
    .await?;
    Ok(Json(out))
}

/// The list by its id, if it's one of theirs.
fn list_by_id(conn: &rusqlite::Connection, user_id: &str, id: Option<&str>) -> Result<Option<db::todo_cloud::List>, ApiErr> {
    let Some(id) = id else { return Ok(None) };
    let lists = db::todo_cloud::lists(conn, user_id).map_err(db_err)?;
    let found = lists.into_iter().find(|l| l.id.as_deref() == Some(id));
    found.map(Some).ok_or_else(|| bad_req("no such list; `GET /api/task-lists` has them"))
}

#[derive(Serialize)]
struct TaskLists {
    /// The to-dos here and their list on Cloud are kept the same right now.
    syncing: bool,
    lists: Vec<db::todo_cloud::List>,
}

/// The lists on Cloud the person can put a to-do on, as last heard.
async fn task_lists(State(state): State<AppState>, auth_user: AuthUser) -> Result<Json<TaskLists>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let lists = db_blocking(&state, move |conn| db::todo_cloud::lists(conn, &user_id).map_err(db_err)).await?;
    Ok(Json(TaskLists { syncing: crate::bridge::todos::is_syncing(&auth_user.user_id), lists }))
}

/// The to-do once Cloud heard of it, with its number there; as it is when Cloud doesn't answer.
async fn once_on_cloud(state: &AppState, owner: String, todo: TodoInfo) -> Result<TodoInfo, ApiErr> {
    if !crate::bridge::todos::is_syncing(&owner) {
        return Ok(todo);
    }
    crate::bridge::todos::now(&owner).await;
    let id = todo.id.clone();
    let there = db_blocking(state, move |conn| db::todos::get_todo(conn, &owner, &id).map_err(db_err)).await?;
    Ok(there.unwrap_or(todo))
}

#[derive(Deserialize)]
struct AlikeQuery {
    title: String,
}

/// Open tasks on the person's Cloud lists that may say the same as `title`.
async fn alike_tasks(auth_user: AuthUser, Query(query): Query<AlikeQuery>) -> Json<Vec<crate::bridge::todos::Alike>> {
    Json(crate::bridge::todos::alike(&auth_user.user_id, &query.title).await)
}

#[derive(Deserialize)]
struct FromCloudRequest {
    /// `APP-12`, `acme/APP-12` or the task's id.
    task: String,
}

/// A task that's only on Cloud (a team's) as a to-do here, to work on.
async fn todo_from_cloud(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<FromCloudRequest>,
) -> Result<Json<TodoInfo>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let task = crate::bridge::todos::task(&user_id, req.task.trim())
        .await
        .map_err(|(status, error)| (status, Json(serde_json::json!({ "error": error }))))?;
    let todo = db_blocking(&state, move |conn| db::todo_cloud::adopt(conn, &user_id, &task).map_err(db_err)?.ok_or_else(not_found)).await?;
    state.manager.publish_todo_created(&auth_user.user_id, todo.clone());
    Ok(Json(todo))
}

async fn create_todo(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<CreateTodoRequest>,
) -> Result<Json<TodoInfo>, ApiErr> {
    let priority = db::todos::validate_priority(req.priority).map_err(bad_req)?;
    let (user_id, wait_cloud) = (auth_user.user_id.clone(), req.wait_cloud);
    let (mut todo, effective_owner) = db_blocking(&state, move |conn| {
        let requested_space = req.space_id.as_ref().and_then(|v| v.as_deref());
        let owner_id = db::space_members::effective_space_owner(conn, &user_id, requested_space)
            .map_err(db_err)?;
        let list = list_by_id(conn, &owner_id, req.list_id.as_deref())?;
        let tx = db::write_tx::WriteTx::begin(conn).map_err(db_err)?;
        let mut todo = db::todos::create_todo(
            conn,
            &owner_id,
            NewTodo {
                title: &req.title,
                notes: &req.notes,
                due_date: req.due_date.as_deref(),
                priority,
                tags: &req.tags,
                project_group: req.project_group.as_deref().unwrap_or("~"),
                space_id: req.space_id.as_ref().map(|v| v.as_deref()),
                draft_id: req.draft_id.as_deref(),
                source_terminal_id: req.source_terminal_id.as_deref(),
            },
        )
        .map_err(|e| match e {
            TodoWriteError::BadRequest(msg) => bad_req(msg),
            TodoWriteError::Db(err) => db_err(err),
        })?;
        if list.is_some() {
            db::todos::set_list(conn, &owner_id, &todo.id, list.as_ref()).map_err(db_err)?;
            todo = db::todos::get_todo(conn, &owner_id, &todo.id).map_err(db_err)?.ok_or_else(not_found)?;
        }
        tx.commit().map_err(db_err)?;
        Ok((todo, owner_id))
    })
    .await?;
    state
        .manager
        .publish_todo_created(&effective_owner, todo.clone());
    if wait_cloud {
        todo = once_on_cloud(&state, effective_owner, todo).await?;
    }
    Ok(Json(todo))
}

async fn get_todo(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(todo_id): Path<String>,
) -> Result<Json<TodoInfo>, ApiErr> {
    let user_id = auth_user.user_id;
    let todo = db_blocking(&state, move |conn| {
        let owner_id =
            db::space_members::resolve_space_scoped_item_owner(conn, &user_id, "todos", &todo_id)
                .map_err(db_err)?
                .ok_or_else(not_found)?;
        db::todos::get_todo(conn, &owner_id, &todo_id)
            .map_err(db_err)?
            .ok_or_else(not_found)
    })
    .await?;
    Ok(Json(todo))
}

/// Takes a change to a to-do over to the item of the Bot that has it. The Bot to wake.
fn tell_item(conn: &rusqlite::Connection, user_id: &str, before: Option<&TodoInfo>, after: &TodoInfo) -> Option<String> {
    db::todo_items::follow(conn, user_id, &db::terminal_bots::Actor::Owner, before?, after).unwrap_or_else(|error| {
        tracing::warn!("could not update the item on todo {}: {error}", after.id);
        None
    })
}

/// Waking a Bot takes a while; the answer doesn't wait for it.
fn wake(state: &AppState, bot: Option<(String, String)>) {
    if let Some((user_id, bot_id)) = bot {
        let state = state.clone();
        tokio::spawn(async move { super::bot_messages::kick_delivery(&state, &user_id, &bot_id).await });
    }
}

#[derive(Deserialize)]
struct HandTodoRequest {
    bot_id: String,
}

/// The person gives a to-do to one of their Bots.
async fn hand_todo(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(todo_id): Path<String>,
    Json(req): Json<HandTodoRequest>,
) -> Result<Json<TodoInfo>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let (todo, stopped) = db_blocking(&state, move |conn| {
        let stopped = db::todo_items::hand_to(conn, &user_id, &todo_id, &req.bot_id)
            .map_err(super::terminal_bots::bot_err)?;
        let todo = db::todos::get_todo(conn, &user_id, &todo_id).map_err(db_err)?.ok_or_else(not_found)?;
        Ok((todo, stopped))
    })
    .await?;
    state.manager.publish_todo_updated(&auth_user.user_id, todo.clone());
    wake(&state, stopped.map(|bot| (auth_user.user_id, bot)));
    Ok(Json(todo))
}

async fn update_todo(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(todo_id): Path<String>,
    Json(req): Json<UpdateTodoRequest>,
) -> Result<Json<TodoInfo>, ApiErr> {
    let (user_id, moved) = (auth_user.user_id.clone(), req.list_id.is_some());
    let (mut updated, bot) = db_blocking(&state, move |conn| {
        let owner_id =
            db::space_members::resolve_space_scoped_item_owner(conn, &user_id, "todos", &todo_id)
                .map_err(db_err)?
                .ok_or_else(not_found)?;
        let before = db::todos::get_todo(conn, &owner_id, &todo_id).map_err(db_err)?;
        if let Some(list_id) = &req.list_id {
            let list = list_by_id(conn, &owner_id, list_id.as_deref())?;
            db::todos::set_list(conn, &owner_id, &todo_id, list.as_ref()).map_err(db_err)?;
        }
        let after = db::todos::update_todo(
            conn,
            &owner_id,
            &todo_id,
            TodoPatch {
                title: req.title.as_deref(),
                notes: req.notes.as_deref(),
                status: req.status.as_deref(),
                priority: req.priority,
                start_date: req.start_date.as_ref().map(|v| v.as_deref()),
                due_date: req.due_date.as_ref().map(|v| v.as_deref()),
                due_has_time: req.due_has_time,
                reminder_minutes: req.reminder_minutes,
                recurrence: req.recurrence.as_ref().map(|v| v.as_deref()),
                agent_id: req.agent_id.as_ref().map(|v| v.as_deref()),
                tags: req.tags.as_deref(),
                project_group: req.project_group.as_deref(),
                space_id: req.space_id.as_ref().map(|v| v.as_deref()),
                draft_id: req.draft_id.as_ref().map(|v| v.as_deref()),
                archived_at: req.archived_at,
                cloud_id: req.cloud_id.as_ref().map(|v| v.as_deref()),
                cloud_ref: req.cloud_ref.as_ref().map(|v| v.as_deref()),
                cloud_synced_at: req.cloud_synced_at,
            },
        )
        .map_err(|e| match e {
            TodoWriteError::BadRequest(msg) => bad_req(msg),
            TodoWriteError::Db(err) => db_err(err),
        })?
        .ok_or_else(not_found)?;
        let bot = tell_item(conn, &owner_id, before.as_ref(), &after);
        Ok((after, bot.map(|bot| (owner_id, bot))))
    })
    .await?;
    wake(&state, bot);
    state
        .manager
        .publish_todo_updated(&auth_user.user_id, updated.clone());
    if moved {
        // Another list, another number
        updated = once_on_cloud(&state, updated.user_id.clone(), updated).await?;
    }
    Ok(Json(updated))
}

async fn complete_todo(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(todo_id): Path<String>,
) -> Result<Json<TodoInfo>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let (updated, bot) = db_blocking(&state, move |conn| {
        let before = db::todos::get_todo(conn, &user_id, &todo_id).map_err(db_err)?;
        let after = db::todos::complete_todo(conn, &user_id, &todo_id)
            .map_err(db_err)?
            .ok_or_else(not_found)?;
        let bot = tell_item(conn, &user_id, before.as_ref(), &after);
        Ok((after, bot.map(|bot| (user_id, bot))))
    })
    .await?;
    wake(&state, bot);
    state
        .manager
        .publish_todo_updated(&auth_user.user_id, updated.clone());
    Ok(Json(updated))
}

async fn reopen_todo(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(todo_id): Path<String>,
) -> Result<Json<TodoInfo>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let (updated, bot) = db_blocking(&state, move |conn| {
        let before = db::todos::get_todo(conn, &user_id, &todo_id).map_err(db_err)?;
        let after = db::todos::reopen_todo(conn, &user_id, &todo_id)
            .map_err(db_err)?
            .ok_or_else(not_found)?;
        let bot = tell_item(conn, &user_id, before.as_ref(), &after);
        Ok((after, bot.map(|bot| (user_id, bot))))
    })
    .await?;
    wake(&state, bot);
    state
        .manager
        .publish_todo_updated(&auth_user.user_id, updated.clone());
    Ok(Json(updated))
}

async fn delete_todo(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(todo_id): Path<String>,
) -> Result<StatusCode, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let tid = todo_id.clone();
    let (deleted, bot) = db_blocking(&state, move |conn| {
        let bot = db::todo_items::let_go(conn, &user_id, &tid).unwrap_or_else(|error| {
            tracing::warn!("could not stop the Bot on deleted todo {tid}: {error}");
            None
        });
        let deleted = db::todos::delete_todo(conn, &user_id, &tid).map_err(db_err)?;
        Ok((deleted, bot.map(|bot| (user_id, bot))))
    })
    .await?;
    wake(&state, bot);
    if !deleted {
        return Err(not_found());
    }
    state
        .manager
        .publish_todo_deleted(&auth_user.user_id, &todo_id);
    Ok(StatusCode::NO_CONTENT)
}

const MAX_ATTACHMENT_BYTES: usize = 10 * 1024 * 1024;
const MAX_ATTACHMENT_BODY_BYTES: usize = 16 * 1024 * 1024;

#[derive(Deserialize)]
struct UploadTodoAttachmentRequest {
    #[serde(default)]
    filename: String,
    #[serde(default)]
    #[allow(dead_code)]
    mime: Option<String>,
    data_base64: String,
}

#[derive(Serialize)]
struct TodoAttachmentDataResponse {
    id: String,
    todo_id: String,
    filename: String,
    mime: String,
    size_bytes: i64,
    created_at: i64,
    data_base64: String,
}

fn sniff_raster_image(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

async fn upload_todo_attachment(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(todo_id): Path<String>,
    Json(req): Json<UploadTodoAttachmentRequest>,
) -> Result<(StatusCode, Json<TodoAttachmentInfo>), ApiErr> {
    let user_id = auth_user.user_id.clone();
    let (attachment, updated_todo) = db_blocking(&state, move |conn| {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(req.data_base64.trim().as_bytes())
            .map_err(|_| bad_req("invalid base64 image payload"))?;
        if bytes.is_empty() {
            return Err(bad_req("image payload must not be empty"));
        }
        if bytes.len() > MAX_ATTACHMENT_BYTES {
            return Err((
                StatusCode::PAYLOAD_TOO_LARGE,
                Json(serde_json::json!({
                    "error": format!("image exceeds maximum size of {} bytes", MAX_ATTACHMENT_BYTES)
                })),
            ));
        }
        let Some(mime) = sniff_raster_image(&bytes) else {
            return Err(bad_req(
                "unsupported image format (expected PNG, JPEG, GIF, or WebP)",
            ));
        };

        db::todos::create_todo_attachment(conn, &user_id, &todo_id, &req.filename, mime, &bytes)
            .map_err(db_err)?
            .ok_or_else(not_found)
    })
    .await?;
    state
        .manager
        .publish_todo_updated(&auth_user.user_id, updated_todo);
    Ok((StatusCode::CREATED, Json(attachment)))
}

async fn get_todo_attachment(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((todo_id, attachment_id)): Path<(String, String)>,
) -> Result<Json<TodoAttachmentDataResponse>, ApiErr> {
    let user_id = auth_user.user_id;
    let resp = db_blocking(&state, move |conn| {
        let Some((info, bytes)) =
            db::todos::get_todo_attachment(conn, &user_id, &todo_id, &attachment_id)
                .map_err(db_err)?
        else {
            return Err((
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({"error": "attachment not found"})),
            ));
        };
        let data_base64 = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(TodoAttachmentDataResponse {
            id: info.id,
            todo_id: info.todo_id,
            filename: info.filename,
            mime: info.mime,
            size_bytes: info.size_bytes,
            created_at: info.created_at,
            data_base64,
        })
    })
    .await?;
    Ok(Json(resp))
}

async fn delete_todo_attachment(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((todo_id, attachment_id)): Path<(String, String)>,
) -> Result<StatusCode, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let updated_todo = db_blocking(&state, move |conn| {
        db::todos::delete_todo_attachment(conn, &user_id, &todo_id, &attachment_id)
            .map_err(db_err)?
            .ok_or_else(|| {
                (
                    StatusCode::NOT_FOUND,
                    Json(serde_json::json!({"error": "attachment not found"})),
                )
            })
    })
    .await?;
    state
        .manager
        .publish_todo_updated(&auth_user.user_id, updated_todo);
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct CreateCommentRequest {
    body: String,
    #[serde(default)]
    author_name: String,
    #[serde(default)]
    via: String,
}

async fn list_todo_comments(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(todo_id): Path<String>,
) -> Result<Json<Vec<ItemCommentInfo>>, ApiErr> {
    let user_id = auth_user.user_id;
    let (user, id) = (user_id.clone(), todo_id.clone());
    let (mut here, said, task_id) = db_blocking(&state, move |conn| {
        let here = db::todos::list_item_comments(conn, &user, "todo", &id).map_err(db_err)?;
        let said = db::todo_cloud::said(conn, &user, &id).map_err(db_err)?;
        let task_id = db::todos::get_todo(conn, &user, &id).map_err(db_err)?.and_then(|t| t.cloud_id);
        Ok((here, said, task_id))
    })
    .await?;
    // On Cloud others write there too: all of those, and what's still on its way
    if let Some(task_id) = task_id {
        if let Some(mut there) = crate::bridge::todos::comments(&user_id, &todo_id, &task_id).await {
            here.retain(|c| !said.contains(&c.id));
            there.append(&mut here);
            return Ok(Json(there));
        }
    }
    Ok(Json(here))
}

async fn add_todo_comment(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(todo_id): Path<String>,
    Json(req): Json<CreateCommentRequest>,
) -> Result<(StatusCode, Json<ItemCommentInfo>), ApiErr> {
    let user_id = auth_user.user_id;
    let comment = db_blocking(&state, move |conn| {
        db::todos::add_item_comment(
            conn,
            &user_id,
            "todo",
            &todo_id,
            &req.body,
            &req.author_name,
            &req.via,
        )
        .map_err(|e| match e {
            TodoWriteError::BadRequest(msg) => bad_req(msg),
            TodoWriteError::Db(err) => db_err(err),
        })
    })
    .await?;
    crate::bridge::wake();
    Ok((StatusCode::CREATED, Json(comment)))
}

async fn delete_todo_comment(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((todo_id, comment_id)): Path<(String, String)>,
) -> Result<StatusCode, ApiErr> {
    let user_id = auth_user.user_id;
    let deleted = db_blocking(&state, move |conn| {
        db::todos::delete_item_comment(conn, &user_id, "todo", &todo_id, &comment_id)
            .map_err(db_err)
    })
    .await?;
    if !deleted {
        return Err(not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize)]
struct AiDraftTaskRequest {
    #[serde(default)]
    machine_id: Option<String>,
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    prompt: String,
    #[serde(default)]
    image_paths: Vec<String>,
    #[serde(default)]
    #[allow(dead_code)]
    context_mode: Option<offdesk_protocol::TaskDraftContextMode>,
    #[serde(default)]
    pm_bot_id: Option<String>,
    #[serde(default)]
    space_name: Option<String>,
    #[serde(default)]
    recent_task_titles: Vec<String>,
    #[serde(default)]
    available_bots: Vec<offdesk_protocol::TaskDraftBotHint>,
    #[serde(default)]
    locale: Option<String>,
    /// Save the draft to this Cloud task from the Hub (OFF-191), with the phone's token.
    #[serde(default)]
    cloud_write_back: Option<crate::task_ai_writeback::CloudWriteBackRequest>,
}

fn parse_engine_str(raw: Option<&str>) -> Option<offdesk_protocol::RunAgent> {
    match raw?.trim().to_lowercase().as_str() {
        "claude" | "claude-code" => Some(offdesk_protocol::RunAgent::Claude),
        "codex" => Some(offdesk_protocol::RunAgent::Codex),
        "antigravity" | "agy" => Some(offdesk_protocol::RunAgent::Antigravity),
        _ => None,
    }
}

#[derive(Clone)]
struct AiDraftJobRecord {
    user_id: String,
    status: &'static str, // "running" | "done" | "error"
    ok: bool,
    result: Option<offdesk_protocol::TaskDraftOutput>,
    error: Option<String>,
    engine: Option<offdesk_protocol::RunAgent>,
    duration_ms: u64,
    machine_id: String,
    pm_bot_id: Option<String>,
    created_at: std::time::Instant,
    /// Present when the Hub saves the draft to Cloud itself. Holds no token.
    cloud_write_back: Option<crate::task_ai_writeback::WriteBackState>,
}

static AI_DRAFT_JOBS: std::sync::LazyLock<
    std::sync::Mutex<std::collections::HashMap<String, AiDraftJobRecord>>,
> = std::sync::LazyLock::new(|| std::sync::Mutex::new(std::collections::HashMap::new()));

struct PreparedAiDraft {
    machine_id: String,
    pm_bot_id: Option<String>,
    payload: offdesk_protocol::TaskDraftPayload,
}

async fn prepare_ai_draft(
    state: &AppState,
    user_id: &str,
    body: AiDraftTaskRequest,
) -> Result<PreparedAiDraft, ApiErr> {
    let snapshot = state.manager.snapshot_for_user(user_id).await;

    let uid = user_id.to_string();
    let req_pm_bot_id = body
        .pm_bot_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let (effective_pm_bot_id, bot_machine_id, bot_terminal_id, bot_engine, bot_soul) =
        db_blocking(state, move |conn| {
            let saved_pm_bot_id =
                crate::db::settings::get_user_setting(conn, &uid, "tasks.ai_pm_bot_id")
                    .ok()
                    .flatten()
                    .or_else(|| {
                        crate::db::settings::get_setting(conn, "tasks.ai_pm_bot_id")
                            .ok()
                            .flatten()
                    })
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
            let _saved_context_mode =
                crate::db::settings::get_user_setting(conn, &uid, "tasks.ai_context_mode")
                    .ok()
                    .flatten()
                    .or_else(|| {
                        crate::db::settings::get_setting(conn, "tasks.ai_context_mode")
                            .ok()
                            .flatten()
                    });

            let effective_pm_bot_id = req_pm_bot_id.or(saved_pm_bot_id);

            let mut bot_machine_id: Option<String> = None;
            let mut bot_terminal_id: Option<String> = None;
            let mut bot_engine: Option<offdesk_protocol::RunAgent> = None;
            let mut bot_soul: Option<String> = None;

            if let Some(ref bot_id) = effective_pm_bot_id {
                if let Ok(Some(bot)) = crate::db::terminal_bots::get_bot(conn, &uid, bot_id) {
                    bot_machine_id = Some(bot.machine_id.clone());
                    bot_terminal_id = Some(bot.terminal_id.clone());
                    bot_engine = parse_engine_str(bot.engine.as_deref());
                    if let Ok(soul_row) = crate::db::bot_dossier::get_soul(
                        conn,
                        &uid,
                        &crate::db::terminal_bots::Actor::Owner,
                        &bot.id,
                    ) {
                        if !soul_row.text.trim().is_empty() {
                            bot_soul = Some(soul_row.text);
                        }
                    }
                }
            }

            Ok((
                effective_pm_bot_id,
                bot_machine_id,
                bot_terminal_id,
                bot_engine,
                bot_soul,
            ))
        })
        .await?;

    // Always run fast lightweight mode (no repo crawling) for crisp turnaround.
    let effective_context_mode = offdesk_protocol::TaskDraftContextMode::Light;

    let bot_cwd = bot_terminal_id.as_deref().and_then(|tid| {
        snapshot
            .terminals
            .iter()
            .find(|t| t.id == tid)
            .filter(|t| !t.cwd.trim().is_empty())
            .map(|t| t.cwd.clone())
    });

    // When no local screenshots were pre-uploaded to a specific machine, prefer
    // the configured PM bot's online machine over a generic primary machine hint.
    let target_machine = if body.image_paths.is_empty() {
        bot_machine_id
            .as_deref()
            .filter(|id| snapshot.machines.iter().any(|m| m.id == *id))
            .map(ToOwned::to_owned)
            .or_else(|| {
                body.machine_id
                    .as_deref()
                    .filter(|id| snapshot.machines.iter().any(|m| m.id == *id))
                    .map(ToOwned::to_owned)
            })
            .or_else(|| snapshot.machines.first().map(|m| m.id.clone()))
    } else {
        body.machine_id
            .as_deref()
            .filter(|id| snapshot.machines.iter().any(|m| m.id == *id))
            .map(ToOwned::to_owned)
            .or_else(|| {
                bot_machine_id
                    .as_deref()
                    .filter(|id| snapshot.machines.iter().any(|m| m.id == *id))
                    .map(ToOwned::to_owned)
            })
            .or_else(|| snapshot.machines.first().map(|m| m.id.clone()))
    };

    let Some(machine_id) = target_machine else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "ok": false,
                "error": "No online machine available for local AI task analysis"
            })),
        ));
    };

    let default_home = snapshot
        .machines
        .iter()
        .find(|m| m.id == machine_id)
        .map(|m| m.home_dir.clone())
        .filter(|h| !h.trim().is_empty())
        .unwrap_or_else(|| "~".to_string());

    let effective_cwd = body
        .cwd
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .or(bot_cwd)
        .unwrap_or(default_home);

    let payload = offdesk_protocol::TaskDraftPayload {
        cwd: effective_cwd,
        prompt: body.prompt,
        image_paths: body.image_paths,
        context_mode: effective_context_mode,
        preferred_agent: bot_engine,
        preferred_model: None,
        bot_soul,
        space_name: body.space_name,
        recent_task_titles: body.recent_task_titles,
        available_bots: body.available_bots,
        locale: body.locale,
    };

    Ok(PreparedAiDraft {
        machine_id,
        pm_bot_id: effective_pm_bot_id,
        payload,
    })
}

async fn ai_draft_task(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(body): Json<AiDraftTaskRequest>,
) -> Result<Json<serde_json::Value>, ApiErr> {
    let prepared = prepare_ai_draft(&state, &auth_user.user_id, body).await?;
    let reply = state
        .manager
        .draft_task(&auth_user.user_id, &prepared.machine_id, prepared.payload)
        .await
        .map_err(|msg| {
            tracing::warn!(machine_id = %prepared.machine_id, error = %msg, "ai_draft_task failed");
            (
                StatusCode::BAD_GATEWAY,
                Json(serde_json::json!({ "ok": false, "error": msg })),
            )
        })?;

    Ok(Json(serde_json::json!({
        "ok": reply.ok,
        "result": reply.result,
        "error": reply.error,
        "engine": reply.engine,
        "duration_ms": reply.duration_ms,
        "machine_id": prepared.machine_id,
        "pm_bot_id": prepared.pm_bot_id,
    })))
}

async fn start_ai_draft_job(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(mut body): Json<AiDraftTaskRequest>,
) -> Result<Json<serde_json::Value>, ApiErr> {
    // Taken out first: the token stays in this handler and the job's own task, never in
    // the job record that polls read.
    let write_back = body.cloud_write_back.take();
    let write_back_requested = write_back.is_some();
    let write_back_refusal = write_back
        .as_ref()
        .and_then(|wb| wb.refusal(crate::cloud::cloud_api()));
    let write_back = write_back.filter(|_| write_back_refusal.is_none());
    let prepared = prepare_ai_draft(&state, &auth_user.user_id, body).await?;
    let job_id = format!("aidraft-{}", uuid::Uuid::new_v4());
    let machine_id = prepared.machine_id.clone();
    let pm_bot_id = prepared.pm_bot_id.clone();

    tracing::info!(
        job_id = %job_id,
        machine_id = %machine_id,
        images = prepared.payload.image_paths.len(),
        mode = ?prepared.payload.context_mode,
        cloud_write_back = write_back.is_some(),
        cloud_write_back_refused = ?write_back_refusal,
        "ai_draft_job started"
    );

    {
        let mut jobs = AI_DRAFT_JOBS.lock().unwrap_or_else(|e| e.into_inner());
        let now = std::time::Instant::now();
        jobs.retain(|_, v| now.duration_since(v.created_at).as_secs() < 900);
        jobs.insert(
            job_id.clone(),
            AiDraftJobRecord {
                user_id: auth_user.user_id.clone(),
                status: "running",
                ok: false,
                result: None,
                error: None,
                engine: None,
                duration_ms: 0,
                machine_id: machine_id.clone(),
                pm_bot_id: pm_bot_id.clone(),
                created_at: now,
                cloud_write_back: write_back
                    .as_ref()
                    .map(|_| crate::task_ai_writeback::WriteBackState::pending()),
            },
        );
    }

    let manager = state.manager.clone();
    let user_id = auth_user.user_id.clone();
    let job_id_bg = job_id.clone();
    let machine_id_bg = machine_id.clone();
    tokio::spawn(async move {
        let res = manager
            .draft_task(&user_id, &machine_id_bg, prepared.payload)
            .await;
        let draft = {
            let mut jobs = AI_DRAFT_JOBS.lock().unwrap_or_else(|e| e.into_inner());
            let Some(rec) = jobs.get_mut(&job_id_bg) else {
                return;
            };
            match res {
                Ok(reply) if reply.ok => {
                    tracing::info!(job_id = %job_id_bg, duration_ms = reply.duration_ms, "ai_draft_job completed");
                    rec.status = "done";
                    rec.ok = true;
                    rec.result = reply.result;
                    rec.error = reply.error;
                    rec.engine = reply.engine;
                    rec.duration_ms = reply.duration_ms;
                }
                Ok(reply) => {
                    tracing::warn!(job_id = %job_id_bg, error = ?reply.error, "ai_draft_job returned error");
                    rec.status = "error";
                    rec.ok = false;
                    rec.error = reply
                        .error
                        .or_else(|| Some("Local AI failed to draft task".into()));
                    rec.engine = reply.engine;
                    rec.duration_ms = reply.duration_ms;
                }
                Err(err) => {
                    tracing::warn!(job_id = %job_id_bg, error = %err, "ai_draft_job transport error");
                    rec.status = "error";
                    rec.ok = false;
                    rec.error = Some(err);
                }
            }
            rec.result
                .clone()
                .filter(|d| rec.ok && !d.title.trim().is_empty())
        };
        if let Some(spec) = write_back {
            run_cloud_write_back(
                &job_id_bg,
                spec,
                draft.as_ref(),
                crate::cloud::cloud_api(),
                &crate::task_ai_writeback::RetryPolicy::default(),
            )
            .await;
        }
    });

    Ok(Json(serde_json::json!({
        "job_id": job_id,
        "status": "running",
        "machine_id": machine_id,
        "pm_bot_id": pm_bot_id,
        "cloud_write_back": match (write_back_requested, write_back_refusal) {
            (false, _) => serde_json::Value::Null,
            (true, None) => serde_json::json!({ "accepted": true }),
            (true, Some(reason)) => serde_json::json!({ "accepted": false, "reason": reason }),
        },
    })))
}

fn set_write_back(job_id: &str, state: crate::task_ai_writeback::WriteBackState) {
    let mut jobs = AI_DRAFT_JOBS.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(rec) = jobs.get_mut(job_id) {
        rec.cloud_write_back = Some(state);
    }
}

/// Saves the job's draft to its Cloud task (OFF-191) and records how it went on the job,
/// for the phone's polls. `spec`, and the token in it, is dropped when this returns.
async fn run_cloud_write_back(
    job_id: &str,
    spec: crate::task_ai_writeback::CloudWriteBackRequest,
    draft: Option<&offdesk_protocol::TaskDraftOutput>,
    cloud: &str,
    policy: &crate::task_ai_writeback::RetryPolicy,
) {
    use crate::task_ai_writeback::{build_patch, write_back, WriteBackState};
    let Some(draft) = draft else {
        set_write_back(
            job_id,
            WriteBackState {
                status: "skipped",
                ..WriteBackState::pending()
            },
        );
        return;
    };
    let body = build_patch(draft, &spec);
    set_write_back(
        job_id,
        WriteBackState {
            status: "saving",
            ..WriteBackState::pending()
        },
    );
    let (outcome, attempts) = write_back(cloud, &spec.token, &body, policy, |n| {
        set_write_back(
            job_id,
            WriteBackState {
                status: "saving",
                attempts: n,
                ..WriteBackState::pending()
            },
        );
    })
    .await;
    let state = outcome.into_state(attempts);
    // Never the token, nor the text: only where the write ended up.
    tracing::info!(
        job_id = %job_id,
        task_id = %spec.task_id,
        attempts,
        outcome = state.status,
        http_status = ?state.http_status,
        "ai_draft_job cloud write-back finished"
    );
    set_write_back(job_id, state);
}

async fn get_ai_draft_job(
    auth_user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiErr> {
    let rec = {
        let jobs = AI_DRAFT_JOBS.lock().unwrap_or_else(|e| e.into_inner());
        jobs.get(&id).cloned()
    };
    let Some(rec) = rec.filter(|r| r.user_id == auth_user.user_id) else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "ok": false, "error": "AI draft job not found" })),
        ));
    };
    Ok(Json(serde_json::json!({
        "job_id": id,
        "status": rec.status,
        "ok": rec.ok,
        "result": rec.result,
        "error": rec.error,
        "engine": rec.engine,
        "duration_ms": rec.duration_ms,
        "machine_id": rec.machine_id,
        "pm_bot_id": rec.pm_bot_id,
        "cloud_write_back": rec.cloud_write_back,
    })))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/tasks/ai-draft", post(ai_draft_task))
        .route("/api/tasks/ai-draft/jobs", post(start_ai_draft_job))
        .route("/api/tasks/ai-draft/jobs/{id}", get(get_ai_draft_job))
        .route("/api/todos", get(list_todos).post(create_todo))
        .route("/api/todos/counts", get(todo_counts))
        .route("/api/todos/from-cloud", post(todo_from_cloud))
        .route("/api/task-lists", get(task_lists))
        .route("/api/tasks-alike", get(alike_tasks))
        .route(
            "/api/todos/{todo_id}",
            get(get_todo).patch(update_todo).delete(delete_todo),
        )
        .route("/api/todos/{todo_id}/complete", post(complete_todo))
        .route("/api/todos/{todo_id}/reopen", post(reopen_todo))
        .route("/api/todos/{todo_id}/hand", post(hand_todo))
        .route(
            "/api/todos/{todo_id}/comments",
            get(list_todo_comments).post(add_todo_comment),
        )
        .route(
            "/api/todos/{todo_id}/comments/{comment_id}",
            axum::routing::delete(delete_todo_comment),
        )
        .route(
            "/api/todos/{todo_id}/attachments",
            post(upload_todo_attachment).layer(DefaultBodyLimit::max(MAX_ATTACHMENT_BODY_BYTES)),
        )
        .route(
            "/api/todos/{todo_id}/attachments/{attachment_id}",
            get(get_todo_attachment).delete(delete_todo_attachment),
        )
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::body::{to_bytes, Body};
    use axum::http::{header, Request, StatusCode};
    use offdesk_protocol::BrowserEvent;
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use crate::attach_router::HubRouter;
    use crate::auth::sign_jwt;
    use crate::machine_manager::MachineManager;
    use crate::AppState;

    fn test_state() -> AppState {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        for u in ["u1", "u2"] {
            crate::db::users::create_user(&conn, u, "test", u, u, None, "admin").unwrap();
        }
        drop(conn);
        AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool,
            jwt_secret: "test-secret".to_string(),
            base_url: "https://hub.example.com".to_string(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        }
    }

    async fn call(
        state: &AppState,
        user: &str,
        method: &str,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let token = sign_jwt(user, &state.jwt_secret);
        let mut req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"));
        let body = match body {
            Some(v) => {
                req = req.header(header::CONTENT_TYPE, "application/json");
                Body::from(v.to_string())
            }
            None => Body::empty(),
        };
        let res = crate::routes::router()
            .with_state(state.clone())
            .oneshot(req.body(body).unwrap())
            .await
            .unwrap();
        let status = res.status();
        let bytes = to_bytes(res.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn todo_crud_complete_reopen_validation_and_ws_events() {
        let state = test_state();
        let mut events = state.manager.subscribe_events();

        // Reject empty title & invalid due_date & invalid priority.
        assert_eq!(
            call(&state, "u1", "POST", "/api/todos", Some(json!({"title": "  "}))).await.0,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            call(&state, "u1", "POST", "/api/todos", Some(json!({"title": "x", "due_date": "2026-13-01"}))).await.0,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            call(&state, "u1", "POST", "/api/todos", Some(json!({"title": "x", "priority": 9}))).await.0,
            StatusCode::BAD_REQUEST
        );

        // Create broadcasts todo_created.
        let (st, created) = call(
            &state,
            "u1",
            "POST",
            "/api/todos",
            Some(json!({
                "title": "Review PR #work/review",
                "notes": "Focus on #rust",
                "due_date": "2026-12-01",
                "priority": 3,
                "tags": ["Urgent"],
                "draft_id": "d-42"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let id = created["id"].as_str().unwrap();
        assert_eq!(created["tags"], json!(["Urgent", "work/review", "rust"]));
        assert_eq!(created["inline_tags"], json!(["work/review", "rust"]));
        assert_eq!(created["draft_id"], "d-42");

        let ev = events.recv().await.unwrap();
        assert_eq!(ev.target_user_id.as_deref(), Some("u1"));
        assert!(matches!(ev.event, BrowserEvent::TodoCreated { ref todo } if todo.id == id));

        // Per-user isolation: u2 cannot read or mutate u1's todo.
        assert_eq!(call(&state, "u2", "GET", &format!("/api/todos/{id}"), None).await.0, StatusCode::NOT_FOUND);
        assert_eq!(call(&state, "u2", "DELETE", &format!("/api/todos/{id}"), None).await.0, StatusCode::NOT_FOUND);

        // PATCH updates nullable fields and broadcasts todo_updated.
        let (st, patched) = call(
            &state,
            "u1",
            "PATCH",
            &format!("/api/todos/{id}"),
            Some(json!({"due_date": null, "priority": 2})),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!(patched["due_date"].is_null());
        assert_eq!(patched["priority"], 2);
        let ev = events.recv().await.unwrap();
        assert!(matches!(ev.event, BrowserEvent::TodoUpdated { ref todo } if todo.id == id && todo.priority == 2));

        // Complete & reopen broadcast todo_updated.
        let (st, completed) = call(&state, "u1", "POST", &format!("/api/todos/{id}/complete"), None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(completed["status"], "done");
        assert!(completed["completed_at"].as_i64().is_some());
        let ev = events.recv().await.unwrap();
        assert!(matches!(ev.event, BrowserEvent::TodoUpdated { ref todo } if todo.status == "done"));

        let (st, reopened) = call(&state, "u1", "POST", &format!("/api/todos/{id}/reopen"), None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(reopened["status"], "open");
        assert!(reopened["completed_at"].is_null());
        let ev = events.recv().await.unwrap();
        assert!(matches!(ev.event, BrowserEvent::TodoUpdated { ref todo } if todo.status == "open"));

        // Delete returns 204 and broadcasts todo_deleted.
        let (st, _) = call(&state, "u1", "DELETE", &format!("/api/todos/{id}"), None).await;
        assert_eq!(st, StatusCode::NO_CONTENT);
        let ev = events.recv().await.unwrap();
        assert!(matches!(ev.event, BrowserEvent::TodoDeleted { ref todo_id } if todo_id == id));
    }

    #[tokio::test]
    async fn views_filters_tag_matching_and_counts_endpoints() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::spaces::create_space(&conn, "sp1", "u1", "Work", None, None, None, 0).unwrap();
        }
        let (_, t1) = call(&state, "u1", "POST", "/api/todos", Some(json!({
            "title": "Overdue fix #work/api", "due_date": "2026-11-30", "priority": 2, "space_id": "sp1", "draft_id": "d1"
        }))).await;
        let (_, t2) = call(&state, "u1", "POST", "/api/todos", Some(json!({
            "title": "Today ship #work/ui", "due_date": "2026-12-01", "priority": 3
        }))).await;
        let (_, t3) = call(&state, "u1", "POST", "/api/todos", Some(json!({
            "title": "Inbox untagged"
        }))).await;
        let (_, t4) = call(&state, "u1", "POST", "/api/todos", Some(json!({
            "title": "Upcoming #personal", "due_date": "2026-12-05", "priority": 1
        }))).await;

        // Today view puts overdue before today.
        let (st, today_rows) = call(&state, "u1", "GET", "/api/todos?view=today&today=2026-12-01", None).await;
        assert_eq!(st, StatusCode::OK);
        let today_ids: Vec<&str> = today_rows.as_array().unwrap().iter().map(|r| r["id"].as_str().unwrap()).collect();
        assert_eq!(today_ids, vec![t1["id"].as_str().unwrap(), t2["id"].as_str().unwrap()]);

        // Tag descendant filter + q multi-token #tag filter.
        let (_, by_work) = call(&state, "u1", "GET", "/api/todos?tag=work", None).await;
        assert_eq!(by_work.as_array().unwrap().len(), 2);
        let (_, by_q) = call(&state, "u1", "GET", "/api/todos?q=ship%20%23work", None).await;
        assert_eq!(by_q.as_array().unwrap().len(), 1);
        assert_eq!(by_q[0]["id"], t2["id"]);

        // Untagged, min_priority, draft_id, space_id + include_unscoped.
        let (_, untagged) = call(&state, "u1", "GET", "/api/todos?untagged=true", None).await;
        assert_eq!(untagged.as_array().unwrap().len(), 1);
        assert_eq!(untagged[0]["id"], t3["id"]);

        let (_, hi) = call(&state, "u1", "GET", "/api/todos?min_priority=2", None).await;
        assert_eq!(hi.as_array().unwrap().len(), 2);

        let (_, by_draft) = call(&state, "u1", "GET", "/api/todos?draft_id=d1", None).await;
        assert_eq!(by_draft.as_array().unwrap().len(), 1);
        assert_eq!(by_draft[0]["id"], t1["id"]);

        let (_, sp_only) = call(&state, "u1", "GET", "/api/todos?space_id=sp1", None).await;
        assert_eq!(sp_only.as_array().unwrap().len(), 1);
        let (_, sp_plus) = call(&state, "u1", "GET", "/api/todos?space_id=sp1&include_unscoped=true", None).await;
        assert_eq!(sp_plus.as_array().unwrap().len(), 4);

        // Counts endpoint.
        let (st, counts) = call(&state, "u1", "GET", "/api/todos/counts?today=2026-12-01", None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(
            counts,
            json!({
                "inbox": 1,
                "today": 2,
                "overdue": 1,
                "upcoming": 1,
                "open": 4,
                "done_today": 0
            })
        );
        let _ = t4;

        // Invalid view / today -> 400.
        assert_eq!(call(&state, "u1", "GET", "/api/todos?view=bogus", None).await.0, StatusCode::BAD_REQUEST);
        assert_eq!(call(&state, "u1", "GET", "/api/todos?today=nope", None).await.0, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn todo_attachments_upload_fetch_list_delete_and_isolation() {
        use base64::Engine as _;
        let state = test_state();
        let (st, created) = call(
            &state,
            "u1",
            "POST",
            "/api/todos",
            Some(json!({ "title": "Inspect screenshot" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let todo_id = created["id"].as_str().unwrap().to_string();

        // Valid PNG magic header + tiny payload.
        let png_bytes: Vec<u8> = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4];
        let png_b64 = base64::engine::general_purpose::STANDARD.encode(&png_bytes);

        // Non-image rejected with 400.
        let text_b64 = base64::engine::general_purpose::STANDARD.encode(b"not an image");
        let (st, _) = call(
            &state,
            "u1",
            "POST",
            &format!("/api/todos/{todo_id}/attachments"),
            Some(json!({ "filename": "note.txt", "data_base64": text_b64 })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // Upload valid PNG.
        let (st, att) = call(
            &state,
            "u1",
            "POST",
            &format!("/api/todos/{todo_id}/attachments"),
            Some(json!({
                "filename": "pasted-image.png",
                "mime": "image/png",
                "data_base64": png_b64
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        let att_id = att["id"].as_str().unwrap().to_string();
        assert_eq!(att["todo_id"], todo_id);
        assert_eq!(att["filename"], "pasted-image.png");
        assert_eq!(att["mime"], "image/png");
        assert_eq!(att["size_bytes"], png_bytes.len() as i64);

        // Todo list and get_todo include the attachment metadata.
        let (st, fetched) = call(&state, "u1", "GET", &format!("/api/todos/{todo_id}"), None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(fetched["attachments"].as_array().unwrap().len(), 1);
        assert_eq!(fetched["attachments"][0]["id"], att_id);

        let (st, list) = call(&state, "u1", "GET", "/api/todos?view=all", None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(list[0]["attachments"].as_array().unwrap().len(), 1);

        // Fetch attachment bytes as base64.
        let (st, data) = call(
            &state,
            "u1",
            "GET",
            &format!("/api/todos/{todo_id}/attachments/{att_id}"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(data["data_base64"], png_b64);
        assert_eq!(data["mime"], "image/png");

        // Cross-user isolation: u2 cannot upload, fetch, or delete u1's attachment.
        assert_eq!(
            call(
                &state,
                "u2",
                "GET",
                &format!("/api/todos/{todo_id}/attachments/{att_id}"),
                None
            )
            .await
            .0,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            call(
                &state,
                "u2",
                "DELETE",
                &format!("/api/todos/{todo_id}/attachments/{att_id}"),
                None
            )
            .await
            .0,
            StatusCode::NOT_FOUND
        );

        // Delete attachment.
        let (st, _) = call(
            &state,
            "u1",
            "DELETE",
            &format!("/api/todos/{todo_id}/attachments/{att_id}"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::NO_CONTENT);

        let (_, fetched_after) = call(&state, "u1", "GET", &format!("/api/todos/{todo_id}"), None).await;
        assert!(fetched_after["attachments"].as_array().unwrap().is_empty());
    }

    fn insert_job(job_id: &str, user: &str, with_write_back: bool) {
        let mut jobs = super::AI_DRAFT_JOBS.lock().unwrap();
        jobs.insert(
            job_id.to_string(),
            super::AiDraftJobRecord {
                user_id: user.to_string(),
                status: "done",
                ok: true,
                result: Some(crate::task_ai_writeback::tests::draft()),
                error: None,
                engine: None,
                duration_ms: 1,
                machine_id: "m1".into(),
                pm_bot_id: None,
                created_at: std::time::Instant::now(),
                cloud_write_back: with_write_back
                    .then(crate::task_ai_writeback::WriteBackState::pending),
            },
        );
    }

    #[tokio::test]
    async fn each_job_saves_to_cloud_as_the_person_who_started_it() {
        use crate::task_ai_writeback::tests::{fast, request, serve, FakeCloud};
        let state = test_state();
        let cloud = Arc::new(std::sync::Mutex::new(FakeCloud::default()));
        let url = serve(cloud.clone()).await;

        // Two people on one shared Hub, each with their own Cloud token and task.
        let job_a = format!("aidraft-test-{}", uuid::Uuid::new_v4());
        let job_b = format!("aidraft-test-{}", uuid::Uuid::new_v4());
        insert_job(&job_a, "u1", true);
        insert_job(&job_b, "u2", true);
        let mut spec_a = request(&url, "token-of-u1");
        spec_a.task_id = "task-a".into();
        let mut spec_b = request(&url, "token-of-u2");
        spec_b.task_id = "task-b".into();
        let draft = crate::task_ai_writeback::tests::draft();
        let policy = fast();
        tokio::join!(
            super::run_cloud_write_back(&job_a, spec_a, Some(&draft), &url, &policy),
            super::run_cloud_write_back(&job_b, spec_b, Some(&draft), &url, &policy),
        );

        let seen = cloud.lock().unwrap().seen.clone();
        assert_eq!(seen.len(), 2);
        for (auth, body) in &seen {
            match body["id"].as_str().unwrap() {
                "task-a" => assert_eq!(auth, "Bearer token-of-u1"),
                "task-b" => assert_eq!(auth, "Bearer token-of-u2"),
                other => panic!("unexpected task {other}"),
            }
        }

        let (status, polled) = call(
            &state,
            "u1",
            "GET",
            &format!("/api/tasks/ai-draft/jobs/{job_a}"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(polled["cloud_write_back"]["status"], "saved");
        assert_eq!(polled["cloud_write_back"]["attempts"], 1);
        assert_eq!(polled["cloud_write_back"]["version"], 2);
        assert_eq!(polled["result"]["title"], "Fix the login timeout");
        let text = polled.to_string();
        assert!(
            !text.contains("token-of-u1"),
            "a poll never returns the token: {text}"
        );

        // The other person can't read it.
        let (status, _) = call(
            &state,
            "u2",
            "GET",
            &format!("/api/tasks/ai-draft/jobs/{job_a}"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn a_conflict_and_a_missing_draft_are_reported_on_the_job() {
        use crate::task_ai_writeback::tests::{fast, request, serve, FakeCloud};
        let state = test_state();
        let cloud = Arc::new(std::sync::Mutex::new(FakeCloud {
            seen: vec![],
            script: vec![(
                409,
                json!({ "error": "The text changed since version 1" }),
                std::time::Duration::ZERO,
            )],
        }));
        let url = serve(cloud.clone()).await;

        let conflicted = format!("aidraft-test-{}", uuid::Uuid::new_v4());
        insert_job(&conflicted, "u1", true);
        let draft = crate::task_ai_writeback::tests::draft();
        super::run_cloud_write_back(&conflicted, request(&url, "t"), Some(&draft), &url, &fast())
            .await;
        let (_, polled) = call(
            &state,
            "u1",
            "GET",
            &format!("/api/tasks/ai-draft/jobs/{conflicted}"),
            None,
        )
        .await;
        assert_eq!(polled["cloud_write_back"]["status"], "conflict");
        assert_eq!(polled["cloud_write_back"]["http_status"], 409);
        assert_eq!(
            cloud.lock().unwrap().seen.len(),
            1,
            "a conflict is not retried"
        );

        let no_draft = format!("aidraft-test-{}", uuid::Uuid::new_v4());
        insert_job(&no_draft, "u1", true);
        super::run_cloud_write_back(&no_draft, request(&url, "t"), None, &url, &fast()).await;
        let (_, polled) = call(
            &state,
            "u1",
            "GET",
            &format!("/api/tasks/ai-draft/jobs/{no_draft}"),
            None,
        )
        .await;
        assert_eq!(polled["cloud_write_back"]["status"], "skipped");
        assert_eq!(
            cloud.lock().unwrap().seen.len(),
            1,
            "nothing sent without a draft"
        );

        // A job started without write-back says nothing about it.
        let plain = format!("aidraft-test-{}", uuid::Uuid::new_v4());
        insert_job(&plain, "u1", false);
        let (_, polled) = call(
            &state,
            "u1",
            "GET",
            &format!("/api/tasks/ai-draft/jobs/{plain}"),
            None,
        )
        .await;
        assert!(polled["cloud_write_back"].is_null());
    }

    #[tokio::test]
    async fn the_version_endpoint_lists_the_write_back_capability() {
        let state = test_state();
        let (status, body) = call(&state, "u1", "GET", "/api/version", None).await;
        assert_eq!(status, StatusCode::OK);
        assert!(body["capabilities"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c == crate::task_ai_writeback::CAPABILITY));
    }

    #[tokio::test]
    async fn ws_todo_delta_events_serialize_inline_payloads_for_zero_rtt_patching() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::spaces::create_space(&conn, "sp-td", "u1", "Todos Space", None, None, None, 0)
                .unwrap();
        }
        let mut events = state.manager.subscribe_events();

        // Create -> todo_created carries full serialized TodoInfo inline.
        let (st, created) = call(
            &state,
            "u1",
            "POST",
            "/api/todos",
            Some(json!({
                "title": "Ship WS delta #perf",
                "notes": "Patch TanStack Query cache in-place",
                "priority": 3,
                "due_date": "2026-12-30",
                "space_id": "sp-td",
                "tags": ["wave3"]
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let id = created["id"].as_str().unwrap().to_string();
        let ev_created = serde_json::to_value(&events.recv().await.unwrap().event).unwrap();
        assert_eq!(ev_created["type"], "todo_created");
        assert_eq!(ev_created["todo"]["id"], id);
        assert_eq!(ev_created["todo"]["title"], "Ship WS delta #perf");
        assert_eq!(ev_created["todo"]["notes"], "Patch TanStack Query cache in-place");
        assert_eq!(ev_created["todo"]["status"], "open");
        assert_eq!(ev_created["todo"]["priority"], 3);
        assert_eq!(ev_created["todo"]["space_id"], "sp-td");

        // Update -> todo_updated carries updated TodoInfo inline.
        let (st, patched) = call(
            &state,
            "u1",
            "PATCH",
            &format!("/api/todos/{id}"),
            Some(json!({ "title": "Ship WS delta v2", "priority": 2 })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let ev_updated = serde_json::to_value(&events.recv().await.unwrap().event).unwrap();
        assert_eq!(ev_updated["type"], "todo_updated");
        assert_eq!(ev_updated["todo"]["id"], id);
        assert_eq!(ev_updated["todo"]["title"], "Ship WS delta v2");
        assert_eq!(ev_updated["todo"]["priority"], 2);
        assert_eq!(ev_updated["todo"]["updated_at"], patched["updated_at"]);

        // Complete -> todo_updated carries status="done" and completed_at.
        let (st, completed) = call(&state, "u1", "POST", &format!("/api/todos/{id}/complete"), None).await;
        assert_eq!(st, StatusCode::OK);
        let ev_done = serde_json::to_value(&events.recv().await.unwrap().event).unwrap();
        assert_eq!(ev_done["type"], "todo_updated");
        assert_eq!(ev_done["todo"]["status"], "done");
        assert_eq!(ev_done["todo"]["completed_at"], completed["completed_at"]);

        // Reopen -> todo_updated carries status="open" and completed_at=null.
        let (st, _) = call(&state, "u1", "POST", &format!("/api/todos/{id}/reopen"), None).await;
        assert_eq!(st, StatusCode::OK);
        let ev_reopen = serde_json::to_value(&events.recv().await.unwrap().event).unwrap();
        assert_eq!(ev_reopen["type"], "todo_updated");
        assert_eq!(ev_reopen["todo"]["status"], "open");
        assert!(ev_reopen["todo"]["completed_at"].is_null());

        // Delete -> todo_deleted carries todo_id for 0-RTT removal.
        let (st, _) = call(&state, "u1", "DELETE", &format!("/api/todos/{id}"), None).await;
        assert_eq!(st, StatusCode::NO_CONTENT);
        let ev_del = serde_json::to_value(&events.recv().await.unwrap().event).unwrap();
        assert_eq!(ev_del, json!({ "type": "todo_deleted", "todo_id": id }));
    }
}
