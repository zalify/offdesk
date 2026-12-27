//! REST routes for Bot Autonomous Self-Learning Knowledge Base (`bot_lessons`
//! and `bot_lesson_events`).
//!
//! Uses `super::bot_dossier::ctx` so `{id}` resolves `me` for Bot terminal actors,
//! enforcing the same actor & ownership boundaries as dossier routes.

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{get, post},
    Router,
};
use serde::Deserialize;

use super::bot_dossier::ctx;
use super::terminal_bots::{bot_err, ApiErr};
use crate::auth::AuthUser;
use crate::db::bot_learning::{
    self, LessonDetail, LessonFilter, LessonPatch, LessonRow, LessonsListResponse, NewLesson,
};
use crate::AppState;

// --- lessons ----------------------------------------------------------------------------

#[derive(Deserialize)]
struct ListLessonsQuery {
    status: Option<String>,
    topic: Option<String>,
    q: Option<String>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
struct CreateLessonBody {
    topic: String,
    title: String,
    summary: String,
    #[serde(default)]
    source_kind: Option<String>,
    #[serde(default)]
    source_url: Option<String>,
    #[serde(default)]
    source_title: Option<String>,
    #[serde(default)]
    confidence: Option<f64>,
    #[serde(default)]
    supersedes_id: Option<String>,
}

#[derive(Deserialize)]
struct PatchLessonBody {
    #[serde(default)]
    topic: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    summary: Option<String>,
    #[serde(default)]
    source_url: Option<String>,
    #[serde(default)]
    source_title: Option<String>,
}

#[derive(Deserialize)]
struct FeedbackBody {
    helpful: bool,
    #[serde(default)]
    note: Option<String>,
    #[serde(default)]
    ref_id: Option<String>,
}

#[derive(Default, Deserialize)]
struct DismissBody {
    #[serde(default)]
    reason: Option<String>,
}

async fn list_lessons(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<ListLessonsQuery>,
) -> Result<Json<LessonsListResponse>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    let filter = LessonFilter {
        status: query.status.as_deref(),
        topic: query.topic.as_deref(),
        q: query.q.as_deref(),
        limit: query.limit,
    };
    Ok(Json(
        bot_learning::list_lessons(&conn, &auth_user.user_id, &actor, &bot_id, &filter)
            .map_err(bot_err)?,
    ))
}

async fn create_lesson(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<CreateLessonBody>,
) -> Result<(StatusCode, Json<LessonRow>), ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    let input = NewLesson {
        topic: &body.topic,
        title: &body.title,
        summary: &body.summary,
        source_kind: body.source_kind.as_deref(),
        source_url: body.source_url.as_deref(),
        source_title: body.source_title.as_deref(),
        confidence: body.confidence,
        supersedes_id: body.supersedes_id.as_deref(),
    };
    let lesson = bot_learning::create_lesson(&conn, &auth_user.user_id, &actor, &bot_id, &input)
        .map_err(bot_err)?;
    Ok((StatusCode::CREATED, Json(lesson)))
}

async fn get_lesson(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, lesson_id)): Path<(String, String)>,
) -> Result<Json<LessonDetail>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(
        bot_learning::get_lesson(&conn, &auth_user.user_id, &actor, &bot_id, &lesson_id)
            .map_err(bot_err)?,
    ))
}

async fn patch_lesson(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, lesson_id)): Path<(String, String)>,
    Json(body): Json<PatchLessonBody>,
) -> Result<Json<LessonRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    let patch = LessonPatch {
        topic: body.topic.as_deref(),
        title: body.title.as_deref(),
        summary: body.summary.as_deref(),
        source_url: body.source_url.as_deref(),
        source_title: body.source_title.as_deref(),
    };
    Ok(Json(
        bot_learning::update_lesson(&conn, &auth_user.user_id, &actor, &bot_id, &lesson_id, &patch)
            .map_err(bot_err)?,
    ))
}

async fn feedback_lesson(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, lesson_id)): Path<(String, String)>,
    Json(body): Json<FeedbackBody>,
) -> Result<Json<LessonRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(
        bot_learning::feedback_lesson(
            &conn,
            &auth_user.user_id,
            &actor,
            &bot_id,
            &lesson_id,
            body.helpful,
            body.note.as_deref(),
            body.ref_id.as_deref(),
        )
        .map_err(bot_err)?,
    ))
}

async fn dismiss_lesson(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, lesson_id)): Path<(String, String)>,
    body: Option<Json<DismissBody>>,
) -> Result<Json<LessonRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    let reason = body.and_then(|Json(b)| b.reason);
    Ok(Json(
        bot_learning::dismiss_lesson(
            &conn,
            &auth_user.user_id,
            &actor,
            &bot_id,
            &lesson_id,
            reason.as_deref(),
        )
        .map_err(bot_err)?,
    ))
}

async fn approve_lesson(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, lesson_id)): Path<(String, String)>,
) -> Result<Json<LessonRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(
        bot_learning::approve_lesson(&conn, &auth_user.user_id, &actor, &bot_id, &lesson_id)
            .map_err(bot_err)?,
    ))
}

async fn restore_lesson(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, lesson_id)): Path<(String, String)>,
) -> Result<Json<LessonRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(
        bot_learning::restore_lesson(&conn, &auth_user.user_id, &actor, &bot_id, &lesson_id)
            .map_err(bot_err)?,
    ))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/terminal-bots/{id}/lessons", get(list_lessons).post(create_lesson))
        .route("/api/terminal-bots/{id}/lessons/{lesson_id}", get(get_lesson).patch(patch_lesson))
        .route("/api/terminal-bots/{id}/lessons/{lesson_id}/approve", post(approve_lesson))
        .route("/api/terminal-bots/{id}/lessons/{lesson_id}/feedback", post(feedback_lesson))
        .route("/api/terminal-bots/{id}/lessons/{lesson_id}/dismiss", post(dismiss_lesson))
        .route("/api/terminal-bots/{id}/lessons/{lesson_id}/restore", post(restore_lesson))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::{
        body::{to_bytes, Body},
        http::{header, Method, Request, StatusCode},
    };
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use crate::db::terminal_bots::TERMINAL_ID_HEADER;
    use crate::{attach_router::HubRouter, auth::sign_jwt, machine_manager::MachineManager, AppState};

    fn test_state() -> AppState {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        for (user, machine) in [("user-a", "m-a"), ("user-b", "m-b")] {
            crate::db::users::create_user(&conn, user, "test", user, user, None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                machine,
                user,
                machine,
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
        for (term, machine) in [("t1", "m-a"), ("t2", "m-a"), ("t-b", "m-b")] {
            crate::db::terminal_sessions::insert(&conn, term, machine, "t", "/tmp", 80, 24).unwrap();
        }
        drop(conn);
        AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool,
            jwt_secret: "test-secret".to_string(),
            base_url: "http://localhost:4317".to_string(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        }
    }

    async fn call_as(
        state: &AppState,
        user: &str,
        method: Method,
        uri: &str,
        terminal: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let token = sign_jwt(user, &state.jwt_secret);
        let mut req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"));
        if body.is_some() {
            req = req.header(header::CONTENT_TYPE, "application/json");
        }
        if let Some(t) = terminal {
            req = req.header(TERMINAL_ID_HEADER, t);
        }
        let app = super::super::terminal_bots::router()
            .merge(super::super::bot_dossier::router())
            .merge(super::router())
            .with_state(state.clone());
        let response = app
            .oneshot(req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    async fn call(
        state: &AppState,
        method: Method,
        uri: &str,
        terminal: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        call_as(state, "user-a", method, uri, terminal, body).await
    }

    async fn adopt(state: &AppState, terminal: &str, name: &str) -> String {
        let (status, body) = call(
            state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({ "terminal_id": terminal, "name": name })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        body["id"].as_str().unwrap().to_string()
    }

    #[tokio::test]
    async fn lessons_full_rest_lifecycle_and_auth() {
        let state = test_state();
        let bot_a = adopt(&state, "t1", "Learner").await;
        let _bot_b = adopt(&state, "t2", "Peer").await;

        // Bot creates a web lesson via `me`: MUST land as `pending` until owner approves!
        let (s, created) = call(
            &state,
            Method::POST,
            "/api/terminal-bots/me/lessons",
            Some("t1"),
            Some(json!({
                "topic": "rust",
                "title": "Prefer borrowing over cloning",
                "summary": "Pass &str slices where ownership is unnecessary",
                "source_kind": "web",
                "source_url": "https://doc.rust-lang.org/book/",
                "source_title": "The Rust Book",
                "confidence": 0.7
            })),
        )
        .await;
        assert_eq!(s, StatusCode::CREATED, "{created}");
        assert_eq!(created["status"], "pending");
        let lesson_id = created["id"].as_str().unwrap().to_string();

        // Pending lesson does NOT enter dossier before owner approval, and Bot cannot self-approve.
        let (s, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/me/lessons/{lesson_id}/approve"),
            Some("t1"),
            None,
        )
        .await;
        assert_eq!(s, StatusCode::FORBIDDEN);
        let (s, dossier_before) = call(&state, Method::GET, "/api/terminal-bots/me/dossier", Some("t1"), None).await;
        assert_eq!(s, StatusCode::OK, "{dossier_before}");
        assert!(!dossier_before["text"].as_str().unwrap().contains("Prefer borrowing over cloning"));

        // Owner approves -> now active!
        let (s, approved) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_a}/lessons/{lesson_id}/approve"),
            None,
            None,
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{approved}");
        assert_eq!(approved["status"], "active");

        // Peer bot cannot read Bot A's lessons; another user gets 404.
        let (s, _) = call(&state, Method::GET, &format!("/api/terminal-bots/{bot_a}/lessons"), Some("t2"), None).await;
        assert_eq!(s, StatusCode::FORBIDDEN);
        let (s, _) = call_as(&state, "user-b", Method::GET, &format!("/api/terminal-bots/{bot_a}/lessons"), None, None).await;
        assert_eq!(s, StatusCode::NOT_FOUND);

        // List with query filters.
        let (s, listed) = call(
            &state,
            Method::GET,
            &format!("/api/terminal-bots/{bot_a}/lessons?status=active&topic=rust&q=borrowing"),
            None,
            None,
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{listed}");
        assert_eq!(listed["lessons"].as_array().unwrap().len(), 1);
        assert_eq!(listed["counts"]["active"], 1);

        // Detail returns lesson + events (created + approved).
        let (s, detail) = call(
            &state,
            Method::GET,
            &format!("/api/terminal-bots/me/lessons/{lesson_id}"),
            Some("t1"),
            None,
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{detail}");
        assert_eq!(detail["lesson"]["id"], lesson_id);
        assert_eq!(detail["events"].as_array().unwrap().len(), 2);

        // Patch lesson.
        let (s, patched) = call(
            &state,
            Method::PATCH,
            &format!("/api/terminal-bots/me/lessons/{lesson_id}"),
            Some("t1"),
            Some(json!({ "title": "Prefer &str over String" })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{patched}");
        assert_eq!(patched["title"], "Prefer &str over String");

        // Feedback.
        let (s, fb) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_a}/lessons/{lesson_id}/feedback"),
            None,
            Some(json!({ "helpful": true, "note": "clean refactor" })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{fb}");
        assert_eq!(fb["helpful_count"], 1);

        // Dismiss (with body), then restore: Bot 403, Owner 200.
        let (s, dismissed) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/me/lessons/{lesson_id}/dismiss"),
            Some("t1"),
            Some(json!({ "reason": "no longer relevant" })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{dismissed}");
        assert_eq!(dismissed["status"], "dismissed");

        let (s, _) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/me/lessons/{lesson_id}/restore"),
            Some("t1"),
            None,
        )
        .await;
        assert_eq!(s, StatusCode::FORBIDDEN);

        let (s, restored) = call(
            &state,
            Method::POST,
            &format!("/api/terminal-bots/{bot_a}/lessons/{lesson_id}/restore"),
            None,
            None,
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{restored}");
        assert_eq!(restored["status"], "active");

        // Dossier reflects the active lesson.
        let (s, dossier) = call(&state, Method::GET, "/api/terminal-bots/me/dossier", Some("t1"), None).await;
        assert_eq!(s, StatusCode::OK, "{dossier}");
        let text = dossier["text"].as_str().unwrap();
        assert!(text.contains("## 近期自学经验（参考，不覆盖用户规矩）"), "{text}");
        assert!(text.contains("Prefer &str over String"), "{text}");
    }
}
