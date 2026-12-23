use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::Json,
    routing::{get, post},
    Router,
};
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::db;
use crate::db::drafts::{
    ArchivedFilter, DraftListFilter, DraftPatch, DraftRow, DraftSort, DraftStats, DraftWriteError,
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
struct ListDraftsQuery {
    project: Option<String>,
    space_id: Option<String>,
    #[serde(default)]
    include_unscoped: Option<bool>,
    #[serde(default)]
    include_archived: Option<bool>,
    archived: Option<String>,
    q: Option<String>,
    tag: Option<String>,
    untagged: Option<bool>,
    since: Option<i64>,
    until: Option<i64>,
    sort: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
    summary_only: Option<String>,
}

#[derive(Deserialize, Default)]
struct DraftStatsQuery {
    days: Option<i64>,
    space_id: Option<String>,
    #[serde(default)]
    include_unscoped: Option<bool>,
    project: Option<String>,
}

#[derive(Deserialize)]
struct UpsertDraftRequest {
    #[serde(default)]
    title: String,
    #[serde(default)]
    content: String,
    #[serde(default)]
    project_group: Option<String>,
    #[serde(default)]
    source_terminal_id: Option<String>,
    #[serde(default)]
    source_machine_id: Option<String>,
    #[serde(default)]
    force_new: bool,
    #[serde(default)]
    tags: Option<Vec<String>>,
    #[serde(default)]
    space_id: Option<String>,
    #[serde(default)]
    present: bool,
}

#[derive(Deserialize)]
struct UpdateDraftRequest {
    title: Option<String>,
    content: Option<String>,
    project_group: Option<String>,
    archived: Option<bool>,
    #[serde(default)]
    tags: Option<Vec<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    space_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    cloud_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    cloud_ref: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    cloud_synced_at: Option<Option<i64>>,
    #[serde(default)]
    present: bool,
}

#[derive(Deserialize)]
struct AppendDraftRequest {
    content: String,
    #[serde(default)]
    separator: Option<String>,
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

fn parse_tags(tags: Option<&[String]>) -> Result<Option<Vec<String>>, ApiErr> {
    tags.map(db::draft_tags::normalize_tags)
        .transpose()
        .map_err(bad_req)
}

fn parse_archived_filter(
    archived: Option<&str>,
    include_archived: Option<bool>,
) -> Result<ArchivedFilter, ApiErr> {
    if let Some(raw) = archived.map(str::trim).filter(|s| !s.is_empty()) {
        return match raw.to_ascii_lowercase().as_str() {
            "active" => Ok(ArchivedFilter::Active),
            "archived" => Ok(ArchivedFilter::Archived),
            "all" => Ok(ArchivedFilter::All),
            other => Err(bad_req(format!(
                "invalid archived filter '{other}' (expected active, archived, or all)"
            ))),
        };
    }
    Ok(if include_archived.unwrap_or(false) {
        ArchivedFilter::All
    } else {
        ArchivedFilter::Active
    })
}

fn parse_sort(sort: Option<&str>) -> Result<DraftSort, ApiErr> {
    let Some(raw) = sort.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(DraftSort::Updated);
    };
    match raw.to_ascii_lowercase().as_str() {
        "updated" | "updated_at" => Ok(DraftSort::Updated),
        "created" | "created_at" => Ok(DraftSort::Created),
        other => Err(bad_req(format!(
            "invalid sort '{other}' (expected updated or created)"
        ))),
    }
}

fn parse_bool_flag(raw: Option<&str>, name: &str) -> Result<bool, ApiErr> {
    let Some(val) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(false);
    };
    match val.to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" => Ok(true),
        "0" | "false" | "no" => Ok(false),
        other => Err(bad_req(format!(
            "invalid {name} '{other}' (expected true, false, 1, or 0)"
        ))),
    }
}

async fn list_drafts(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<ListDraftsQuery>,
) -> Result<Json<Vec<DraftRow>>, ApiErr> {
    let archived = parse_archived_filter(query.archived.as_deref(), query.include_archived)?;
    let sort = parse_sort(query.sort.as_deref())?;
    let summary_only = parse_bool_flag(query.summary_only.as_deref(), "summary_only")?;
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

    let pool = state.db.clone();
    let user_id = auth_user.user_id;
    let project = query.project;
    let space_id = query.space_id;
    let include_unscoped = query.include_unscoped.unwrap_or(false);
    let q = query.q;
    let untagged = query.untagged.unwrap_or(false);
    let since = query.since;
    let until = query.until;
    let limit = query.limit;
    let offset = query.offset;

    let rows = tokio::task::spawn_blocking(move || -> Result<Vec<DraftRow>, String> {
        let conn = pool.get().map_err(|e| e.to_string())?;
        if let Some(ref sid) = space_id {
            let owner_id = db::space_members::effective_space_owner(&conn, &user_id, Some(sid))
                .map_err(|e| e.to_string())?;
            return db::drafts::list_drafts_filtered(
                &conn,
                &owner_id,
                &DraftListFilter {
                    project_group: project.as_deref(),
                    space_id: Some(sid.as_str()),
                    include_unscoped,
                    archived: Some(archived),
                    q: q.as_deref(),
                    tags,
                    untagged,
                    since,
                    until,
                    sort: Some(sort),
                    limit,
                    offset,
                    summary_only,
                },
            )
            .map_err(|e| e.to_string());
        }
        let mut out = db::drafts::list_drafts_filtered(
            &conn,
            &user_id,
            &DraftListFilter {
                project_group: project.as_deref(),
                space_id: None,
                include_unscoped,
                archived: Some(archived),
                q: q.as_deref(),
                tags: tags.clone(),
                untagged,
                since,
                until,
                sort: Some(sort),
                limit,
                offset,
                summary_only,
            },
        )
        .map_err(|e| e.to_string())?;
        let joined = db::space_members::list_joined_space_owners(&conn, &user_id)
            .map_err(|e| e.to_string())?;
        for (sid, owner_id) in joined {
            if owner_id == user_id {
                continue;
            }
            let extra = db::drafts::list_drafts_filtered(
                &conn,
                &owner_id,
                &DraftListFilter {
                    project_group: project.as_deref(),
                    space_id: Some(sid.as_str()),
                    include_unscoped: false,
                    archived: Some(archived),
                    q: q.as_deref(),
                    tags: tags.clone(),
                    untagged,
                    since,
                    until,
                    sort: Some(sort),
                    limit,
                    offset,
                    summary_only,
                },
            )
            .map_err(|e| e.to_string())?;
            out.extend(extra);
        }
        Ok(out)
    })
    .await
    .map_err(|e| db_err(format!("blocking task failed: {e}")))?
    .map_err(db_err)?;

    Ok(Json(rows))
}

async fn draft_stats(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<DraftStatsQuery>,
) -> Result<Json<DraftStats>, ApiErr> {
    let days = query.days.unwrap_or(90).clamp(1, 365);
    let pool = state.db.clone();
    let user_id = auth_user.user_id;
    let project = query.project;
    let space_id = query.space_id;
    let include_unscoped = query.include_unscoped.unwrap_or(false);

    let stats = tokio::task::spawn_blocking(move || -> Result<DraftStats, String> {
        let conn = pool.get().map_err(|e| e.to_string())?;
        db::drafts::draft_stats(
            &conn,
            &user_id,
            project.as_deref(),
            space_id.as_deref(),
            include_unscoped,
            days,
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| db_err(format!("blocking task failed: {e}")))?
    .map_err(db_err)?;

    Ok(Json(stats))
}

async fn create_or_upsert_draft(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<UpsertDraftRequest>,
) -> Result<Json<DraftRow>, ApiErr> {
    if req.title.trim().is_empty() && req.content.trim().is_empty() {
        return Err(bad_req("title and content must not both be empty"));
    }
    let tags = parse_tags(req.tags.as_deref())?;
    let conn = state.db.get().map_err(db_err)?;
    let effective_owner =
        db::space_members::effective_space_owner(&conn, &auth_user.user_id, req.space_id.as_deref())
            .map_err(db_err)?;
    let (row, created) = db::drafts::upsert_draft_with_tags_space_and_machine_ex(
        &conn,
        &effective_owner,
        &req.title,
        &req.content,
        req.project_group.as_deref().unwrap_or("~"),
        req.source_terminal_id.as_deref(),
        req.source_machine_id.as_deref(),
        false,
        req.force_new,
        tags.as_deref(),
        req.space_id.as_deref(),
    )
    .map_err(db_err)?;
    drop(conn);
    if created {
        state.manager.publish_draft_created_with_present(
            &effective_owner,
            row.to_info().into_summary(),
            req.present,
        );
    } else {
        state.manager.publish_draft_updated_with_present(
            &effective_owner,
            row.to_info().into_summary(),
            req.present,
        );
    }
    Ok(Json(row))
}

async fn get_draft(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(draft_id): Path<String>,
) -> Result<Json<DraftRow>, ApiErr> {
    let pool = state.db.clone();
    let user_id = auth_user.user_id;
    let row = tokio::task::spawn_blocking(move || -> Result<Option<DraftRow>, String> {
        let conn = pool.get().map_err(|e| e.to_string())?;
        let Some(owner_id) =
            db::space_members::resolve_space_scoped_item_owner(&conn, &user_id, "drafts", &draft_id)
                .map_err(|e| e.to_string())?
        else {
            return Ok(None);
        };
        db::drafts::get_draft(&conn, &owner_id, &draft_id).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| db_err(format!("blocking task failed: {e}")))?
    .map_err(db_err)?
    .ok_or_else(|| {
        (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "draft not found"})),
        )
    })?;
    Ok(Json(row))
}

async fn update_draft(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(draft_id): Path<String>,
    Json(req): Json<UpdateDraftRequest>,
) -> Result<Json<DraftRow>, ApiErr> {
    let has_mutations = req.title.is_some()
        || req.content.is_some()
        || req.project_group.is_some()
        || req.archived.is_some()
        || req.tags.is_some()
        || req.space_id.is_some()
        || req.cloud_id.is_some()
        || req.cloud_ref.is_some()
        || req.cloud_synced_at.is_some();

    let conn = state.db.get().map_err(db_err)?;
    let effective_owner = db::space_members::resolve_space_scoped_item_owner(
        &conn,
        &auth_user.user_id,
        "drafts",
        &draft_id,
    )
    .map_err(db_err)?
    .ok_or_else(|| {
        (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "draft not found"})),
        )
    })?;

    // Present-only PATCH (e.g. `offdesk artifact open <id>`): fetch the
    // existing draft without mutating updated_at and broadcast DraftUpdated
    // with present: true.
    if req.present && !has_mutations {
        let Some(row) = db::drafts::get_draft(&conn, &effective_owner, &draft_id)
            .map_err(db_err)?
        else {
            return Err((
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({"error": "draft not found"})),
            ));
        };
        let is_db_row =
            db::drafts::is_database_row(&conn, &effective_owner, &draft_id).map_err(db_err)?;
        drop(conn);
        if !is_db_row {
            state.manager.publish_draft_updated_with_present(
                &effective_owner,
                row.to_info().into_summary(),
                true,
            );
        }
        return Ok(Json(row));
    }

    let tags = parse_tags(req.tags.as_deref())?;
    let updated = db::drafts::update_draft_checked(
        &conn,
        &effective_owner,
        &draft_id,
        DraftPatch {
            title: req.title.as_deref(),
            content: req.content.as_deref(),
            project_group: req.project_group.as_deref(),
            archived: req.archived,
            tags: tags.as_deref(),
            space_id: req.space_id.as_ref().map(|v| v.as_deref()),
            cloud_id: req.cloud_id.as_ref().map(|v| v.as_deref()),
            cloud_ref: req.cloud_ref.as_ref().map(|v| v.as_deref()),
            cloud_synced_at: req.cloud_synced_at,
        },
    )
    .map_err(|e| match e {
        DraftWriteError::EmptyDraft => bad_req("title and content must not both be empty"),
        DraftWriteError::Db(err) => db_err(err),
    })?;
    let Some((row, is_db_row)) = updated else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "draft not found"})),
        ));
    };
    drop(conn);
    if !is_db_row {
        state.manager.publish_draft_updated_with_present(
            &effective_owner,
            row.to_info().into_summary(),
            req.present,
        );
    }
    Ok(Json(row))
}

async fn append_draft(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(draft_id): Path<String>,
    Json(req): Json<AppendDraftRequest>,
) -> Result<Json<DraftRow>, ApiErr> {
    if req.content.trim().is_empty() {
        return Err(bad_req("content must not be empty"));
    }
    let separator = req.separator.as_deref().unwrap_or("\n\n");
    let conn = state.db.get().map_err(db_err)?;
    let updated = db::drafts::append_draft(
        &conn,
        &auth_user.user_id,
        &draft_id,
        &req.content,
        separator,
    )
    .map_err(db_err)?;
    let Some((row, is_db_row)) = updated else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "draft not found"})),
        ));
    };
    drop(conn);
    if !is_db_row {
        state
            .manager
            .publish_draft_updated(&auth_user.user_id, row.to_info().into_summary());
    }
    Ok(Json(row))
}

async fn delete_draft(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(draft_id): Path<String>,
) -> Result<StatusCode, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let deleted =
        db::drafts::delete_draft_ex(&conn, &auth_user.user_id, &draft_id).map_err(db_err)?;
    let Some(is_db_row) = deleted else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "draft not found"})),
        ));
    };
    if !is_db_row {
        state
            .manager
            .publish_draft_deleted(&auth_user.user_id, &draft_id);
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct CreateDraftCommentRequest {
    body: String,
    #[serde(default)]
    author_name: String,
    #[serde(default)]
    via: String,
}

async fn list_draft_comments(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(draft_id): Path<String>,
) -> Result<Json<Vec<offdesk_protocol::ItemCommentInfo>>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let comments =
        db::todos::list_item_comments(&conn, &auth_user.user_id, "draft", &draft_id)
            .map_err(db_err)?;
    Ok(Json(comments))
}

async fn add_draft_comment(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(draft_id): Path<String>,
    Json(req): Json<CreateDraftCommentRequest>,
) -> Result<(StatusCode, Json<offdesk_protocol::ItemCommentInfo>), ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let comment = db::todos::add_item_comment(
        &conn,
        &auth_user.user_id,
        "draft",
        &draft_id,
        &req.body,
        &req.author_name,
        &req.via,
    )
    .map_err(|e| match e {
        db::todos::TodoWriteError::BadRequest(msg) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": msg })),
        ),
        db::todos::TodoWriteError::Db(err) => db_err(err),
    })?;
    Ok((StatusCode::CREATED, Json(comment)))
}

async fn delete_draft_comment(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((draft_id, comment_id)): Path<(String, String)>,
) -> Result<StatusCode, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let deleted = db::todos::delete_item_comment(
        &conn,
        &auth_user.user_id,
        "draft",
        &draft_id,
        &comment_id,
    )
    .map_err(db_err)?;
    if !deleted {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "comment not found" })),
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/drafts", get(list_drafts).post(create_or_upsert_draft))
        .route("/api/drafts/stats", get(draft_stats))
        .route(
            "/api/drafts/{draft_id}",
            get(get_draft).patch(update_draft).delete(delete_draft),
        )
        .route("/api/drafts/{draft_id}/append", post(append_draft))
        .route(
            "/api/drafts/{draft_id}/comments",
            get(list_draft_comments).post(add_draft_comment),
        )
        .route(
            "/api/drafts/{draft_id}/comments/{comment_id}",
            axum::routing::delete(delete_draft_comment),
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
    async fn titleless_memo_append_patch_validation_and_ws_events() {
        let state = test_state();
        let mut events = state.manager.subscribe_events();

        // Both title and content empty -> 400.
        let (st, _) = call(&state, "u1", "POST", "/api/drafts", Some(json!({"title": "  ", "content": " "}))).await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // Empty title with non-empty content -> 200, never upserts previous empty-title memo.
        let (st, m1) = call(&state, "u1", "POST", "/api/drafts", Some(json!({"content": "first #cafe"}))).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(m1["title"], "");
        assert_eq!(m1["tags"], json!(["cafe"]));
        let ev1 = events.recv().await.unwrap();
        assert_eq!(ev1.target_user_id.as_deref(), Some("u1"));
        assert!(matches!(ev1.event, BrowserEvent::DraftCreated { ref draft, present: false } if draft.id == m1["id"].as_str().unwrap()));

        let (st, m2) = call(&state, "u1", "POST", "/api/drafts", Some(json!({"title": "", "content": "second #work/api"}))).await;
        assert_eq!(st, StatusCode::OK);
        assert_ne!(m1["id"], m2["id"]);
        let ev2 = events.recv().await.unwrap();
        assert!(matches!(ev2.event, BrowserEvent::DraftCreated { ref draft, present: false } if draft.id == m2["id"].as_str().unwrap()));

        // Append rejects whitespace-only content with 400.
        let id1 = m1["id"].as_str().unwrap();
        let (st, _) = call(&state, "u1", "POST", &format!("/api/drafts/{id1}/append"), Some(json!({"content": "   "}))).await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // Append succeeds, records version, uses default separator "\n\n", broadcasts draft_updated.
        let (st, appended) = call(&state, "u1", "POST", &format!("/api/drafts/{id1}/append"), Some(json!({"content": "addendum #more"}))).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(appended["content"], "first #cafe\n\naddendum #more");
        assert_eq!(appended["tags"], json!(["cafe", "more"]));
        let ev3 = events.recv().await.unwrap();
        assert!(matches!(
            ev3.event,
            BrowserEvent::DraftUpdated { ref draft, present: false }
                if draft.id == id1
                    && draft.content.is_empty()
                    && draft.summary_only == Some(true)
                    && draft.content_bytes == Some("first #cafe\n\naddendum #more".len())
                    && draft.content_preview.as_deref() == Some("first #cafe\n\naddendum #more")
        ));

        // Custom separator works and version was saved.
        let (st, appended2) = call(&state, "u1", "POST", &format!("/api/drafts/{id1}/append"), Some(json!({"content": "end", "separator": "\n---\n"}))).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(appended2["content"], "first #cafe\n\naddendum #more\n---\nend");
        let _ = events.recv().await.unwrap();
        let (st, versions) = call(&state, "u1", "GET", &format!("/api/drafts/{id1}/versions"), None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(versions.as_array().unwrap().len(), 2);

        // PATCH cannot make both title and content empty.
        let (st, _) = call(&state, "u1", "PATCH", &format!("/api/drafts/{id1}"), Some(json!({"content": "  "}))).await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // PATCH can clear title when content is non-empty.
        let (st, titled) = call(&state, "u1", "POST", "/api/drafts", Some(json!({"title": "Doc", "content": "body"}))).await;
        assert_eq!(st, StatusCode::OK);
        let doc_id = titled["id"].as_str().unwrap();
        let _ = events.recv().await.unwrap();
        // Upserting same title emits DraftUpdated.
        let (st, _) = call(&state, "u1", "POST", "/api/drafts", Some(json!({"title": "Doc", "content": "body2"}))).await;
        assert_eq!(st, StatusCode::OK);
        let ev_upsert = events.recv().await.unwrap();
        assert!(matches!(ev_upsert.event, BrowserEvent::DraftUpdated { ref draft, present: false } if draft.id == doc_id));

        let (st, cleared) = call(&state, "u1", "PATCH", &format!("/api/drafts/{doc_id}"), Some(json!({"title": ""}))).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(cleared["title"], "");
        let _ = events.recv().await.unwrap();

        // DELETE broadcasts DraftDeleted.
        let (st, _) = call(&state, "u1", "DELETE", &format!("/api/drafts/{doc_id}"), None).await;
        assert_eq!(st, StatusCode::NO_CONTENT);
        let ev_del = events.recv().await.unwrap();
        assert!(matches!(ev_del.event, BrowserEvent::DraftDeleted { ref draft_id } if draft_id == doc_id));
    }

    #[tokio::test]
    async fn server_side_query_filters_and_stats_endpoint() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::spaces::create_space(&conn, "sp1", "u1", "Work", None, None, None, 0).unwrap();
        }
        let (_, d1) = call(&state, "u1", "POST", "/api/drafts", Some(json!({
            "title": "API Plan", "content": "design #work/api #rust", "project_group": "webmux", "pinned": true, "space_id": "sp1"
        }))).await;
        let (_, d2) = call(&state, "u1", "POST", "/api/drafts", Some(json!({
            "title": "", "content": "unscoped quick memo #work/ops", "project_group": "webmux"
        }))).await;
        let (_, d3) = call(&state, "u1", "POST", "/api/drafts", Some(json!({
            "title": "", "content": "plain untagged thought", "project_group": "other"
        }))).await;
        let (_, d4) = call(&state, "u1", "POST", "/api/drafts", Some(json!({
            "title": "Old", "content": "archived body #work", "project_group": "webmux"
        }))).await;
        call(&state, "u1", "PATCH", &format!("/api/drafts/{}", d4["id"].as_str().unwrap()), Some(json!({"archived": true}))).await;

        // include_unscoped with space_id.
        let (_, scoped_only) = call(&state, "u1", "GET", "/api/drafts?space_id=sp1", None).await;
        assert_eq!(scoped_only.as_array().unwrap().len(), 1);
        let (_, with_unscoped) = call(&state, "u1", "GET", "/api/drafts?space_id=sp1&include_unscoped=true", None).await;
        assert_eq!(with_unscoped.as_array().unwrap().len(), 3);

        // archived=archived / archived=all overrides include_archived.
        let (_, only_arch) = call(&state, "u1", "GET", "/api/drafts?archived=archived", None).await;
        assert_eq!(only_arch.as_array().unwrap().len(), 1);
        assert_eq!(only_arch[0]["id"], d4["id"]);
        let (_, all_drafts) = call(&state, "u1", "GET", "/api/drafts?archived=all", None).await;
        assert_eq!(all_drafts.as_array().unwrap().len(), 4);

        // tag filter: comma-separated AND + descendant match.
        let (_, by_work) = call(&state, "u1", "GET", "/api/drafts?tag=work", None).await;
        assert_eq!(by_work.as_array().unwrap().len(), 2);
        let (_, by_work_rust) = call(&state, "u1", "GET", "/api/drafts?tag=work,rust", None).await;
        assert_eq!(by_work_rust.as_array().unwrap().len(), 1);
        assert_eq!(by_work_rust[0]["id"], d1["id"]);

        // untagged filter.
        let (_, untagged) = call(&state, "u1", "GET", "/api/drafts?untagged=true", None).await;
        assert_eq!(untagged.as_array().unwrap().len(), 1);
        assert_eq!(untagged[0]["id"], d3["id"]);

        // q multi-token AND + #tag descendant token.
        let (_, q_res) = call(&state, "u1", "GET", "/api/drafts?q=webmux%20%23work", None).await;
        assert_eq!(q_res.as_array().unwrap().len(), 2);
        let (_, q_res2) = call(&state, "u1", "GET", "/api/drafts?q=quick%20%23work/ops", None).await;
        assert_eq!(q_res2.as_array().unwrap().len(), 1);
        assert_eq!(q_res2[0]["id"], d2["id"]);

        // limit & offset.
        let (_, page) = call(&state, "u1", "GET", "/api/drafts?limit=1&offset=1", None).await;
        assert_eq!(page.as_array().unwrap().len(), 1);

        // Invalid sort / archived -> 400.
        let (st, _) = call(&state, "u1", "GET", "/api/drafts?sort=bogus", None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST);
        let (st, _) = call(&state, "u1", "GET", "/api/drafts?archived=bogus", None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // Stats endpoint.
        let (st, stats) = call(&state, "u1", "GET", "/api/drafts/stats?days=30", None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(stats["total"], 4);
        assert_eq!(stats["active"], 3);
        assert_eq!(stats["archived"], 1);
        assert_eq!(stats["pinned"], 0);
        assert_eq!(stats["untagged"], 1);
        assert_eq!(stats["tag_count"], 3); // work/api, rust, work/ops
        assert_eq!(stats["active_days"], 1);
        assert_eq!(stats["daily"].as_array().unwrap().len(), 1);
        assert_eq!(stats["daily"][0]["count"], 4);
    }

    #[tokio::test]
    async fn post_drafts_accepts_and_auto_resolves_source_machine_id() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            conn.execute(
                "INSERT INTO machines (id, user_id, name, machine_secret_hash, status, created_at)
                 VALUES ('mach-1', 'u1', 'DevBox', 'hash', 'online', 100)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO terminal_sessions (id, machine_id, title, cwd, cols, rows, created_at)
                 VALUES ('term-1', 'mach-1', 'zsh', '/tmp', 80, 24, 100)",
                [],
            )
            .unwrap();
        }
        let mut events = state.manager.subscribe_events();

        // Explicit source_machine_id
        let (st, explicit) = call(
            &state,
            "u1",
            "POST",
            "/api/drafts",
            Some(json!({
                "title": "Explicit",
                "content": "![img](/tmp/a.png)",
                "source_machine_id": "mach-1"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(explicit["source_machine_id"], "mach-1");
        let ev1 = events.recv().await.unwrap();
        assert!(matches!(
            ev1.event,
            BrowserEvent::DraftCreated { ref draft, present: false } if draft.source_machine_id.as_deref() == Some("mach-1")
        ));

        // Auto-resolved from source_terminal_id
        let (st, auto) = call(
            &state,
            "u1",
            "POST",
            "/api/drafts",
            Some(json!({
                "title": "From Terminal",
                "content": "![img](file:///tmp/b.png)",
                "source_terminal_id": "term-1"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(auto["source_machine_id"], "mach-1");

        // Legacy row with NULL source_machine_id still gets resolved on GET
        let auto_id = auto["id"].as_str().unwrap();
        {
            let conn = state.db.get().unwrap();
            conn.execute(
                "UPDATE drafts SET source_machine_id = NULL WHERE id = ?1",
                [auto_id],
            )
            .unwrap();
        }
        let (st, fetched) = call(&state, "u1", "GET", &format!("/api/drafts/{auto_id}"), None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(fetched["source_machine_id"], "mach-1");
    }

    #[tokio::test]
    async fn artifact_present_flag_and_patch_version_history() {
        let state = test_state();
        let mut events = state.manager.subscribe_events();

        // 1. POST /api/drafts with present: true emits DraftCreated { present: true }.
        let (st, created) = call(
            &state,
            "u1",
            "POST",
            "/api/drafts",
            Some(json!({
                "title": "Checkout Wireframe",
                "content": "```html\n<h1>v1</h1>\n```",
                "tags": ["artifact", "artifact/html"],
                "present": true
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let id = created["id"].as_str().unwrap().to_string();
        let ev1 = events.recv().await.unwrap();
        assert!(matches!(
            ev1.event,
            BrowserEvent::DraftCreated { ref draft, present: true } if draft.id == id
        ));

        // 2. Upserting the same title with present: true emits DraftUpdated { present: true }
        //    and records v1 in draft_versions.
        let (st, _) = call(
            &state,
            "u1",
            "POST",
            "/api/drafts",
            Some(json!({
                "title": "Checkout Wireframe",
                "content": "```html\n<h1>v2</h1>\n```",
                "present": true
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let ev2 = events.recv().await.unwrap();
        assert!(matches!(
            ev2.event,
            BrowserEvent::DraftUpdated { ref draft, present: true }
                if draft.id == id
                    && draft.content.is_empty()
                    && draft.summary_only == Some(true)
                    && draft.content_preview.as_deref().is_some_and(|p| p.contains("v2"))
        ));

        // 3. PATCH with updated content + present: true records another version and broadcasts present: true.
        let (st, patched) = call(
            &state,
            "u1",
            "PATCH",
            &format!("/api/drafts/{id}"),
            Some(json!({
                "content": "```html\n<h1>v3</h1>\n```",
                "present": true
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!(patched["content"].as_str().unwrap().contains("v3"));
        let ev3 = events.recv().await.unwrap();
        assert!(matches!(
            ev3.event,
            BrowserEvent::DraftUpdated { ref draft, present: true }
                if draft.id == id
                    && draft.content.is_empty()
                    && draft.summary_only == Some(true)
                    && draft.content_preview.as_deref().is_some_and(|p| p.contains("v3"))
        ));

        let (st, versions) = call(&state, "u1", "GET", &format!("/api/drafts/{id}/versions"), None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(versions.as_array().unwrap().len(), 2);

        // 4. Present-only PATCH ({ "present": true }) broadcasts DraftUpdated { present: true }
        //    without returning 400 and without creating a spurious version.
        let prev_updated_at = patched["updated_at"].as_i64().unwrap();
        let (st, re_presented) = call(
            &state,
            "u1",
            "PATCH",
            &format!("/api/drafts/{id}"),
            Some(json!({"present": true})),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(re_presented["id"], id);
        assert_eq!(re_presented["updated_at"].as_i64().unwrap(), prev_updated_at);
        let ev4 = events.recv().await.unwrap();
        assert!(matches!(
            ev4.event,
            BrowserEvent::DraftUpdated { ref draft, present: true } if draft.id == id
        ));

        let (st, versions_after) =
            call(&state, "u1", "GET", &format!("/api/drafts/{id}/versions"), None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(versions_after.as_array().unwrap().len(), 2);

        // 5. Present-only PATCH on missing draft returns 404.
        let (st, _) = call(
            &state,
            "u1",
            "PATCH",
            "/api/drafts/does-not-exist",
            Some(json!({"present": true})),
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn summary_only_query_param_omits_body_and_supports_search() {
        let state = test_state();
        let big_body = format!(
            "# Performance Design\n\nLead paragraph.\n\n{}\n\nMAGIC_TAIL_TOKEN_42\n",
            "x".repeat(16 * 1024)
        );
        let (st, created) = call(
            &state,
            "u1",
            "POST",
            "/api/drafts",
            Some(json!({
                "title": "Perf Doc",
                "content": big_body,
                "project_group": "webmux",
                "tags": ["perf", "db"]
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let id = created["id"].as_str().unwrap();

        // Both summary_only=1 and summary_only=true omit body and include summary metadata.
        for qs in ["summary_only=1", "summary_only=true"] {
            let (st, rows) = call(&state, "u1", "GET", &format!("/api/drafts?{qs}"), None).await;
            assert_eq!(st, StatusCode::OK);
            let arr = rows.as_array().unwrap();
            assert_eq!(arr.len(), 1);
            assert_eq!(arr[0]["id"], id);
            assert_eq!(arr[0]["title"], "Perf Doc");
            assert_eq!(arr[0]["content"], "");
            assert_eq!(arr[0]["summary_only"], true);
            assert_eq!(arr[0]["content_bytes"], big_body.len());
            assert_eq!(
                arr[0]["content_preview"].as_str().unwrap().chars().count(),
                240
            );
            assert_eq!(arr[0]["tags"], json!(["perf", "db"]));
        }

        // Default and summary_only=0 return full content and omit summary_only fields.
        for uri in ["/api/drafts", "/api/drafts?summary_only=0", "/api/drafts?summary_only=false"] {
            let (st, rows) = call(&state, "u1", "GET", uri, None).await;
            assert_eq!(st, StatusCode::OK);
            let arr = rows.as_array().unwrap();
            assert_eq!(arr.len(), 1);
            assert_eq!(arr[0]["content"], big_body);
            assert!(arr[0].get("summary_only").is_none());
            assert!(arr[0].get("content_bytes").is_none());
        }

        // Full-content search `q` combined with summary_only=1 matches deep body and returns summary.
        let (st, searched) = call(
            &state,
            "u1",
            "GET",
            "/api/drafts?summary_only=1&q=MAGIC_TAIL_TOKEN_42",
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let arr = searched.as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["id"], id);
        assert_eq!(arr[0]["content"], "");
        assert_eq!(arr[0]["summary_only"], true);
        assert_eq!(arr[0]["content_bytes"], big_body.len());

        // GET /api/drafts/{id} hydrates full content on demand.
        let (st, full) = call(&state, "u1", "GET", &format!("/api/drafts/{id}"), None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(full["content"], big_body);
        assert!(full.get("summary_only").is_none());

        // Invalid summary_only -> 400.
        let (st, _) = call(&state, "u1", "GET", "/api/drafts?summary_only=maybe", None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn ws_draft_delta_events_are_summary_only_and_never_leak_large_bodies() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::spaces::create_space(&conn, "sp-ws", "u1", "WS Space", None, None, None, 0)
                .unwrap();
        }
        let mut events = state.manager.subscribe_events();

        let big_body = format!(
            "# Architecture Spec\n\n{}\nNEVER_LEAK_ON_WS_CREATE",
            "x".repeat(32 * 1024)
        );
        let (st, created) = call(
            &state,
            "u1",
            "POST",
            "/api/drafts",
            Some(json!({
                "title": "Architecture Spec",
                "content": big_body,
                "space_id": "sp-ws",
                "tags": ["perf", "ws"]
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let id = created["id"].as_str().unwrap().to_string();

        // 1. draft_created WS payload carries summary-only metadata and never leaks the 32KB body.
        let ev_created = events.recv().await.unwrap();
        let raw_created = serde_json::to_string(&ev_created.event).unwrap();
        assert!(raw_created.len() < 2048, "draft_created WS frame too large: {}", raw_created.len());
        assert!(!raw_created.contains("NEVER_LEAK_ON_WS_CREATE"));
        let val_created: Value = serde_json::from_str(&raw_created).unwrap();
        assert_eq!(val_created["type"], "draft_created");
        assert_eq!(val_created["draft"]["id"], id);
        assert_eq!(val_created["draft"]["title"], "Architecture Spec");
        assert_eq!(val_created["draft"]["space_id"], "sp-ws");
        assert_eq!(val_created["draft"]["tags"], json!(["perf", "ws"]));
        assert_eq!(val_created["draft"]["content"], "");
        assert_eq!(val_created["draft"]["summary_only"], true);
        assert_eq!(val_created["draft"]["content_bytes"], big_body.len());
        assert_eq!(
            val_created["draft"]["content_preview"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            240
        );

        // 2. PATCH emits summary-only draft_updated without leaking updated large body.
        let patched_body = format!(
            "# Architecture Spec v2\n\n{}\nNEVER_LEAK_ON_WS_PATCH",
            "y".repeat(24 * 1024)
        );
        let (st, patched) = call(
            &state,
            "u1",
            "PATCH",
            &format!("/api/drafts/{id}"),
            Some(json!({ "title": "Architecture Spec v2", "content": patched_body })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let ev_patched = events.recv().await.unwrap();
        let raw_patched = serde_json::to_string(&ev_patched.event).unwrap();
        assert!(raw_patched.len() < 2048);
        assert!(!raw_patched.contains("NEVER_LEAK_ON_WS_PATCH"));
        let val_patched: Value = serde_json::from_str(&raw_patched).unwrap();
        assert_eq!(val_patched["type"], "draft_updated");
        assert_eq!(val_patched["draft"]["title"], "Architecture Spec v2");
        assert_eq!(val_patched["draft"]["content"], "");
        assert_eq!(val_patched["draft"]["summary_only"], true);
        assert_eq!(val_patched["draft"]["content_bytes"], patched_body.len());
        assert_eq!(val_patched["draft"]["updated_at"], patched["updated_at"]);

        // 3. APPEND emits summary-only draft_updated with bumped content_bytes and no leaked tail.
        let (st, appended) = call(
            &state,
            "u1",
            "POST",
            &format!("/api/drafts/{id}/append"),
            Some(json!({ "content": "NEVER_LEAK_ON_WS_APPEND" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let ev_appended = events.recv().await.unwrap();
        let raw_appended = serde_json::to_string(&ev_appended.event).unwrap();
        assert!(raw_appended.len() < 2048);
        assert!(!raw_appended.contains("NEVER_LEAK_ON_WS_APPEND"));
        let val_appended: Value = serde_json::from_str(&raw_appended).unwrap();
        assert_eq!(val_appended["type"], "draft_updated");
        assert_eq!(val_appended["draft"]["summary_only"], true);
        assert_eq!(
            val_appended["draft"]["content_bytes"],
            appended["content"].as_str().unwrap().len()
        );

        // 4. DELETE emits draft_deleted with draft_id for 0-RTT cache removal.
        let (st, _) = call(&state, "u1", "DELETE", &format!("/api/drafts/{id}"), None).await;
        assert_eq!(st, StatusCode::NO_CONTENT);
        let ev_deleted = events.recv().await.unwrap();
        let val_deleted = serde_json::to_value(&ev_deleted.event).unwrap();
        assert_eq!(val_deleted, json!({ "type": "draft_deleted", "draft_id": id }));
    }
}
