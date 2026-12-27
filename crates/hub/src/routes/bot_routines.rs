//! Bot routine routes: scheduled reminders, patrols and memory tidies for a Bot.
//!
//! Same actor model as `bot_dossier`: `X-Offdesk-Terminal-Id` from a non-archived Bot
//! terminal acts as that Bot, no header is the owner. The owner may manage any routine; a
//! Bot may read its own routines (`me` resolves to the calling Bot) and manage its own
//! `remind` routines (never other Bots' routines or headless `patrol`/`tidy`/`study` jobs).
//! Another user's Bot or routine is a 404. The rules live in `db::bot_routines`.

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{get, patch, post},
    Router,
};

use super::bot_dossier::ctx;
use super::terminal_bots::{actor_from_headers, bot_err, db_err, ApiErr};
use crate::auth::AuthUser;
use crate::db::bot_routines::{self, OverdueRoutine, RoutineInput, RoutinePatch, RoutineRow, RunRow};
use crate::db::now_ms;
use crate::db::terminal_bots::Actor;
use crate::AppState;

async fn list_routines(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Vec<RoutineRow>>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(bot_routines::list_routines(&conn, &auth_user.user_id, &actor, &bot_id).map_err(bot_err)?))
}

async fn create_routine(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<RoutineInput>,
) -> Result<(StatusCode, Json<RoutineRow>), ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    let routine = bot_routines::create_routine(&conn, &auth_user.user_id, &actor, &bot_id, &body).map_err(bot_err)?;
    Ok((StatusCode::CREATED, Json(routine)))
}

async fn patch_routine(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<RoutinePatch>,
) -> Result<Json<RoutineRow>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let actor = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    Ok(Json(bot_routines::update_routine(&conn, &auth_user.user_id, &actor, &id, &body).map_err(bot_err)?))
}

async fn delete_routine(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let actor = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    bot_routines::delete_routine(&conn, &auth_user.user_id, &actor, &id).map_err(bot_err)?;
    Ok(StatusCode::NO_CONTENT)
}

async fn run_routine(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<RunRow>, ApiErr> {
    let (run, queued, job) = {
        let conn = state.db.get().map_err(db_err)?;
        let actor = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
        bot_routines::run_now(&conn, &auth_user.user_id, &actor, &id, now_ms()).map_err(bot_err)?
    };
    // The connection is released before awaiting: try to type a queued reminder at once,
    // or send a patrol/tidy to the node. The run comes back as it was claimed (`running`
    // for a patrol or tidy, or `failed` when it could not be sent); the list shows the end.
    if queued {
        state.manager.deliver_due_bot_messages().await;
    }
    if let Some(job) = job {
        state.manager.dispatch_routine_job(&job).await;
        let conn = state.db.get().map_err(db_err)?;
        if let Some(current) = bot_routines::get_run(&conn, &run.id).map_err(|e| bot_err(e.into()))? {
            return Ok(Json(current));
        }
    }
    Ok(Json(run))
}

async fn list_runs(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Vec<RunRow>>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let actor = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    Ok(Json(bot_routines::list_runs(&conn, &auth_user.user_id, &actor, &id).map_err(bot_err)?))
}

async fn list_overdue_routines(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
) -> Result<Json<Vec<OverdueRoutine>>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let actor = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    let mut overdue =
        bot_routines::find_overdue_enabled_routines(&conn, Some(&auth_user.user_id), now_ms())
            .map_err(db_err)?;
    if let Actor::Bot(own_bot_id) = actor {
        overdue.retain(|o| o.bot_id == own_bot_id);
    }
    Ok(Json(overdue))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/terminal-bots/{id}/routines", get(list_routines).post(create_routine))
        .route("/api/bot-routines/overdue", get(list_overdue_routines))
        .route("/api/bot-routines/{id}", patch(patch_routine).delete(delete_routine))
        .route("/api/bot-routines/{id}/run", post(run_routine))
        .route("/api/bot-routines/{id}/runs", get(list_runs))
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
        let pool = Pool::builder().max_size(1).build(SqliteConnectionManager::memory()).unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        for (user, machine) in [("user-a", "m-a"), ("user-b", "m-b")] {
            crate::db::users::create_user(&conn, user, "test", user, user, None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(&conn, machine, user, machine, Some("linux"), Some("/tmp"))
                .unwrap();
        }
        for (term, machine) in [("t1", "m-a"), ("t2", "m-a"), ("t-plain", "m-a"), ("t-b", "m-b")] {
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
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(t) = terminal {
            req = req.header(TERMINAL_ID_HEADER, t);
        }
        let app = super::super::terminal_bots::router().merge(super::router()).with_state(state.clone());
        let response = app
            .oneshot(req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    async fn call(state: &AppState, method: Method, uri: &str, terminal: Option<&str>, body: Option<Value>) -> (StatusCode, Value) {
        call_as(state, "user-a", method, uri, terminal, body).await
    }

    async fn adopt(state: &AppState, terminal: &str, name: &str) -> String {
        let (status, body) =
            call(state, Method::POST, "/api/terminal-bots", None, Some(json!({ "terminal_id": terminal, "name": name }))).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        body["id"].as_str().unwrap().to_string()
    }

    fn remind_body() -> Value {
        json!({
            "name": "Standup", "kind": "remind", "schedule_kind": "daily", "at": "09:00",
            "weekdays": [0, 1, 2, 3, 4], "utc_offset_minutes": 480, "prompt": "stand up"
        })
    }

    #[tokio::test]
    async fn owner_manages_routines_and_validation_errors_are_clear() {
        let state = test_state();
        let a = adopt(&state, "t1", "Probe").await;
        let (s, r) = call(&state, Method::POST, &format!("/api/terminal-bots/{a}/routines"), None, Some(remind_body())).await;
        assert_eq!(s, StatusCode::CREATED, "{r}");
        assert_eq!((r["at_minute"].as_i64(), r["weekdays"].clone(), r["utc_offset_minutes"].as_i64()), (Some(540), json!([0, 1, 2, 3, 4]), Some(480)));
        assert_eq!((r["enabled"].clone(), r["grace_minutes"].as_i64(), r["missed_count"].as_i64()), (json!(true), Some(120), Some(0)));
        let id = r["id"].as_str().unwrap().to_string();

        let (s, e) = call(&state, Method::POST, &format!("/api/terminal-bots/{a}/routines"), None, Some(json!({ "name": "x", "kind": "remind", "schedule_kind": "daily", "at": "24:00", "prompt": "p" }))).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
        assert!(e["error"].as_str().unwrap().contains("HH:MM"), "{e}");
        let (s, e) = call(&state, Method::POST, &format!("/api/terminal-bots/{a}/routines"), None, Some(json!({ "name": "x", "kind": "remind", "schedule_kind": "every_hours", "every_hours": 30, "prompt": "p" }))).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
        assert!(e["error"].as_str().unwrap().contains("between 1 and 24"), "{e}");

        let (s, p) = call(&state, Method::PATCH, &format!("/api/bot-routines/{id}"), None, Some(json!({ "schedule_kind": "every_hours", "every_hours": 4, "enabled": false }))).await;
        assert_eq!(s, StatusCode::OK, "{p}");
        assert_eq!((p["schedule_kind"].as_str(), p["every_hours"].as_i64(), p["enabled"].clone()), (Some("every_hours"), Some(4), json!(false)));
        let (_, list) = call(&state, Method::GET, &format!("/api/terminal-bots/{a}/routines"), None, None).await;
        assert_eq!(list.as_array().unwrap().len(), 1);

        // Run now: the first call runs, the second in the same minute is a 409.
        let (s, run) = call(&state, Method::POST, &format!("/api/bot-routines/{id}/run"), None, None).await;
        assert_eq!((s, run["status"].as_str(), run["result"].as_str()), (StatusCode::OK, Some("done"), Some("queued")), "{run}");
        let (s, e) = call(&state, Method::POST, &format!("/api/bot-routines/{id}/run"), None, None).await;
        assert_eq!(s, StatusCode::CONFLICT, "{e}");
        let (_, runs) = call(&state, Method::GET, &format!("/api/bot-routines/{id}/runs"), None, None).await;
        assert_eq!(runs.as_array().unwrap().len(), 1);

        let (s, _) = call(&state, Method::DELETE, &format!("/api/bot-routines/{id}"), None, None).await;
        assert_eq!(s, StatusCode::NO_CONTENT);
        let (s, _) = call(&state, Method::DELETE, &format!("/api/bot-routines/{id}"), None, None).await;
        assert_eq!(s, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn a_bot_reads_its_own_routines_but_never_writes_and_other_users_get_404() {
        let state = test_state();
        let a = adopt(&state, "t1", "Probe").await;
        let b = adopt(&state, "t2", "Mate").await;
        let (_, r) = call(&state, Method::POST, &format!("/api/terminal-bots/{a}/routines"), None, Some(remind_body())).await;
        let id = r["id"].as_str().unwrap().to_string();

        // Bot t1 lists its own via `me` and by id; another Bot's list is refused.
        let (s, mine) = call(&state, Method::GET, "/api/terminal-bots/me/routines", Some("t1"), None).await;
        assert_eq!((s, mine.as_array().map(Vec::len)), (StatusCode::OK, Some(1)));
        let (s, _) = call(&state, Method::GET, &format!("/api/terminal-bots/{a}/routines"), Some("t1"), None).await;
        assert_eq!(s, StatusCode::OK);
        let (s, _) = call(&state, Method::GET, &format!("/api/terminal-bots/{b}/routines"), Some("t1"), None).await;
        assert_eq!(s, StatusCode::FORBIDDEN);
        let (s, _) = call(&state, Method::GET, &format!("/api/bot-routines/{id}/runs"), Some("t2"), None).await;
        assert_eq!(s, StatusCode::FORBIDDEN);
        let (s, _) = call(&state, Method::GET, &format!("/api/bot-routines/{id}/runs"), Some("t1"), None).await;
        assert_eq!(s, StatusCode::OK);

        // Bot t1 CAN manage its own `remind` routines via `me` or its id.
        let (s, self_r) = call(&state, Method::POST, "/api/terminal-bots/me/routines", Some("t1"), Some(remind_body())).await;
        assert_eq!(s, StatusCode::CREATED, "{self_r}");
        let self_id = self_r["id"].as_str().unwrap().to_string();
        let (s, _) = call(&state, Method::PATCH, &format!("/api/bot-routines/{self_id}"), Some("t1"), Some(json!({ "enabled": false }))).await;
        assert_eq!(s, StatusCode::OK);
        let (s, _) = call(&state, Method::POST, &format!("/api/bot-routines/{self_id}/run"), Some("t1"), None).await;
        assert_eq!(s, StatusCode::OK);
        let (s, _) = call(&state, Method::DELETE, &format!("/api/bot-routines/{self_id}"), Some("t1"), None).await;
        assert_eq!(s, StatusCode::NO_CONTENT);

        // Bot t1 CANNOT create non-remind routines (e.g. patrol) or write Bot t2's routines.
        let mut patrol = remind_body();
        patrol["kind"] = json!("patrol");
        let (s, _) = call(&state, Method::POST, "/api/terminal-bots/me/routines", Some("t1"), Some(patrol)).await;
        assert_eq!(s, StatusCode::FORBIDDEN);
        for (method, uri, body) in [
            (Method::POST, format!("/api/terminal-bots/{a}/routines"), Some(remind_body())),
            (Method::PATCH, format!("/api/bot-routines/{id}"), Some(json!({ "enabled": false }))),
            (Method::DELETE, format!("/api/bot-routines/{id}"), None),
            (Method::POST, format!("/api/bot-routines/{id}/run"), None),
        ] {
            let (s, _) = call(&state, method, &uri, Some("t2"), body).await;
            assert_eq!(s, StatusCode::FORBIDDEN, "{uri}");
        }
        let (s, _) = call(&state, Method::GET, "/api/terminal-bots/me/routines", Some("t-plain"), None).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
        // `me` without a terminal is a 400 for the owner.
        let (s, _) = call(&state, Method::GET, "/api/terminal-bots/me/routines", None, None).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);

        // Another user cannot see or touch any of it.
        for (method, uri) in [
            (Method::GET, format!("/api/terminal-bots/{a}/routines")),
            (Method::PATCH, format!("/api/bot-routines/{id}")),
            (Method::DELETE, format!("/api/bot-routines/{id}")),
            (Method::POST, format!("/api/bot-routines/{id}/run")),
            (Method::GET, format!("/api/bot-routines/{id}/runs")),
        ] {
            let body = (method == Method::PATCH).then(|| json!({ "enabled": false }));
            let (s, _) = call_as(&state, "user-b", method, &uri, None, body).await;
            assert_eq!(s, StatusCode::NOT_FOUND, "{uri}");
        }
        let (s, _) = call_as(&state, "user-b", Method::POST, &format!("/api/terminal-bots/{a}/routines"), None, Some(remind_body())).await;
        assert_eq!(s, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn overdue_routines_endpoint_returns_scoped_stale_routines() {
        let state = test_state();
        let a = adopt(&state, "t1", "Probe").await;
        let b = adopt(&state, "t2", "Mate").await;
        let (_, r_a) = call(&state, Method::POST, &format!("/api/terminal-bots/{a}/routines"), None, Some(remind_body())).await;
        let (_, r_b) = call(&state, Method::POST, &format!("/api/terminal-bots/{b}/routines"), None, Some(remind_body())).await;
        let id_a = r_a["id"].as_str().unwrap().to_string();
        let id_b = r_b["id"].as_str().unwrap().to_string();

        // Backdate `armed_at` on r_a by > 7 days so it is clearly overdue (> 2x cadence).
        {
            let conn = state.db.get().unwrap();
            let old = crate::db::now_ms() - 8 * 86_400_000;
            conn.execute("UPDATE bot_routines SET armed_at = ?2 WHERE id = ?1", rusqlite::params![id_a, old]).unwrap();
        }

        // Owner sees r_a as overdue (r_b is fresh).
        let (s, list) = call(&state, Method::GET, "/api/bot-routines/overdue", None, None).await;
        assert_eq!(s, StatusCode::OK, "{list}");
        let arr = list.as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["routine_id"], id_a);

        // Bot t1 sees its own overdue routine; Bot t2 sees empty; user-b sees empty.
        let (s, t1_list) = call(&state, Method::GET, "/api/bot-routines/overdue", Some("t1"), None).await;
        assert_eq!((s, t1_list.as_array().map(Vec::len)), (StatusCode::OK, Some(1)));
        let (s, t2_list) = call(&state, Method::GET, "/api/bot-routines/overdue", Some("t2"), None).await;
        assert_eq!((s, t2_list.as_array().map(Vec::len)), (StatusCode::OK, Some(0)));
        let (s, u2_list) = call_as(&state, "user-b", Method::GET, "/api/bot-routines/overdue", None, None).await;
        assert_eq!((s, u2_list.as_array().map(Vec::len)), (StatusCode::OK, Some(0)));
        let _ = id_b;
    }
}
