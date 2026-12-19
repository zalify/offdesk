use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Json, Response},
    routing::{delete, get, post},
    Router,
};
use offdesk_protocol::{
    EnqueuePromptRequest, QueueActionRequest, ReorderQueueRequest, SendTerminalKeysRequest,
    SteerPromptRequest, TerminalQueueSnapshot,
};

use crate::auth::AuthUser;
use crate::db::prompt_queue as db_queue;
use crate::machine_manager::AnswerError;
use crate::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/terminals/{terminal_id}/queue",
            get(get_queue).post(enqueue_prompt),
        )
        .route(
            "/api/terminals/{terminal_id}/queue/{item_id}",
            delete(remove_prompt),
        )
        .route(
            "/api/terminals/{terminal_id}/queue/reorder",
            post(reorder_queue),
        )
        .route(
            "/api/terminals/{terminal_id}/queue/steer",
            post(steer_prompt),
        )
        .route(
            "/api/terminals/{terminal_id}/queue/{item_id}/jump",
            post(jump_prompt),
        )
        .route(
            "/api/terminals/{terminal_id}/queue/resume",
            post(resume_queue),
        )
        .route(
            "/api/terminals/{terminal_id}/queue/discard",
            post(discard_queue),
        )
        .route(
            "/api/terminals/{terminal_id}/keys",
            post(send_terminal_keys),
        )
}

fn map_answer_error(err: AnswerError) -> Response {
    match err {
        AnswerError::NotFound => (StatusCode::NOT_FOUND, "Terminal or queue item not found").into_response(),
        AnswerError::BadRequest(msg) => (StatusCode::BAD_REQUEST, msg).into_response(),
        AnswerError::Conflict(msg) => (StatusCode::CONFLICT, msg).into_response(),
        AnswerError::Unavailable(msg) => (StatusCode::SERVICE_UNAVAILABLE, msg).into_response(),
        AnswerError::Internal => {
            (StatusCode::INTERNAL_SERVER_ERROR, "Internal error").into_response()
        }
    }
}

async fn get_queue(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(terminal_id): Path<String>,
) -> Result<Json<TerminalQueueSnapshot>, Response> {
    if state
        .manager
        .find_user_terminal(&auth_user.user_id, &terminal_id)
        .await
        .is_none()
    {
        return Err((StatusCode::NOT_FOUND, "Terminal not found").into_response());
    }
    let conn = state
        .db
        .get()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    let snapshot = db_queue::get_snapshot(&conn, &auth_user.user_id, &terminal_id)
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    Ok(Json(snapshot))
}

async fn enqueue_prompt(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(terminal_id): Path<String>,
    Json(req): Json<EnqueuePromptRequest>,
) -> Result<Json<TerminalQueueSnapshot>, Response> {
    let body = req.body.trim();
    if body.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "Prompt body cannot be empty").into_response());
    }
    if crate::prompt_queue::prompt_too_long(body) {
        return Err((
            StatusCode::PAYLOAD_TOO_LARGE,
            "The message is longer than 20,000 characters: send it as a file",
        )
            .into_response());
    }
    let Some(terminal) = state
        .manager
        .find_user_terminal(&auth_user.user_id, &terminal_id)
        .await
    else {
        return Err((StatusCode::NOT_FOUND, "Terminal not found").into_response());
    };
    let conn = state
        .db
        .get()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    db_queue::enqueue(
        &conn,
        &auth_user.user_id,
        &terminal.machine_id,
        &terminal_id,
        body,
    )
    .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    let snapshot = db_queue::get_snapshot(&conn, &auth_user.user_id, &terminal_id)
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    drop(conn);
    state
        .manager
        .broadcast_prompt_queue(&auth_user.user_id, &terminal_id);
    Ok(Json(snapshot))
}

async fn remove_prompt(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((terminal_id, item_id)): Path<(String, String)>,
) -> Result<Json<TerminalQueueSnapshot>, Response> {
    if state
        .manager
        .find_user_terminal(&auth_user.user_id, &terminal_id)
        .await
        .is_none()
    {
        return Err((StatusCode::NOT_FOUND, "Terminal not found").into_response());
    }
    let conn = state
        .db
        .get()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    let removed = db_queue::remove_item(&conn, &auth_user.user_id, &terminal_id, &item_id)
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    if !removed {
        return Err((StatusCode::NOT_FOUND, "Queue item not found").into_response());
    }
    let snapshot = db_queue::get_snapshot(&conn, &auth_user.user_id, &terminal_id)
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    drop(conn);
    state
        .manager
        .broadcast_prompt_queue(&auth_user.user_id, &terminal_id);
    Ok(Json(snapshot))
}

async fn reorder_queue(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(terminal_id): Path<String>,
    Json(req): Json<ReorderQueueRequest>,
) -> Result<Json<TerminalQueueSnapshot>, Response> {
    if state
        .manager
        .find_user_terminal(&auth_user.user_id, &terminal_id)
        .await
        .is_none()
    {
        return Err((StatusCode::NOT_FOUND, "Terminal not found").into_response());
    }
    let conn = state
        .db
        .get()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    let snapshot = db_queue::reorder(&conn, &auth_user.user_id, &terminal_id, &req.item_ids)
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    drop(conn);
    state
        .manager
        .broadcast_prompt_queue(&auth_user.user_id, &terminal_id);
    Ok(Json(snapshot))
}

async fn steer_prompt(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(terminal_id): Path<String>,
    Json(req): Json<SteerPromptRequest>,
) -> Result<Json<TerminalQueueSnapshot>, Response> {
    state
        .manager
        .steer_terminal_prompt(
            &auth_user.user_id,
            &terminal_id,
            &req.body,
            req.device_id.as_deref(),
        )
        .await
        .map(Json)
        .map_err(map_answer_error)
}

async fn send_terminal_keys(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(terminal_id): Path<String>,
    Json(req): Json<SendTerminalKeysRequest>,
) -> Result<StatusCode, Response> {
    state
        .manager
        .send_terminal_keys(
            &auth_user.user_id,
            &terminal_id,
            req.keys,
            req.device_id.as_deref(),
        )
        .await
        .map(|()| StatusCode::NO_CONTENT)
        .map_err(map_answer_error)
}

async fn jump_prompt(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((terminal_id, item_id)): Path<(String, String)>,
    body: Option<Json<QueueActionRequest>>,
) -> Result<Json<TerminalQueueSnapshot>, Response> {
    let device_id = body.and_then(|Json(req)| req.device_id);
    state
        .manager
        .jump_queued_prompt(
            &auth_user.user_id,
            &terminal_id,
            &item_id,
            device_id.as_deref(),
        )
        .await
        .map(Json)
        .map_err(map_answer_error)
}

async fn resume_queue(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(terminal_id): Path<String>,
    body: Option<Json<QueueActionRequest>>,
) -> Result<Json<TerminalQueueSnapshot>, Response> {
    let device_id = body.and_then(|Json(req)| req.device_id);
    state
        .manager
        .resume_prompt_queue(&auth_user.user_id, &terminal_id, device_id.as_deref())
        .await
        .map(Json)
        .map_err(map_answer_error)
}

async fn discard_queue(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(terminal_id): Path<String>,
) -> Result<Json<TerminalQueueSnapshot>, Response> {
    if state
        .manager
        .find_user_terminal(&auth_user.user_id, &terminal_id)
        .await
        .is_none()
    {
        return Err((StatusCode::NOT_FOUND, "Terminal not found").into_response());
    }
    let conn = state
        .db
        .get()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    db_queue::discard_all(&conn, &auth_user.user_id, &terminal_id)
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    let snapshot = db_queue::get_snapshot(&conn, &auth_user.user_id, &terminal_id)
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    drop(conn);
    state
        .manager
        .broadcast_prompt_queue(&auth_user.user_id, &terminal_id);
    Ok(Json(snapshot))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::attach_router::HubRouter;
    use crate::auth::sign_jwt;
    use crate::machine_manager::MachineManager;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use offdesk_protocol::{
        AgentKey, AgentReportKind, AgentSignal, HubToMachine, MachineInfo, MachineToHub,
        TerminalInfo, TerminalTitleSource, AGENT_KEYS_CAPABILITY,
    };
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use std::sync::Arc;
    use tower::ServiceExt;

    fn test_state() -> (AppState, String, String) {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            for (uid, mid) in [("user-a", "machine-a"), ("user-b", "machine-b")] {
                crate::db::users::create_user(&conn, uid, "test", uid, uid, None, "admin").unwrap();
                crate::db::machines::ensure_machine_for_user(
                    &conn,
                    mid,
                    uid,
                    mid,
                    Some("linux"),
                    Some("/tmp"),
                )
                .unwrap();
            }
        }
        let jwt_secret = "test-secret".to_string();
        let token_a = sign_jwt("user-a", &jwt_secret);
        let token_b = sign_jwt("user-b", &jwt_secret);
        let state = AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool,
            jwt_secret,
            base_url: "http://localhost:4317".to_string(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        };
        (state, token_a, token_b)
    }

    async fn register_terminal(
        state: &AppState,
    ) -> tokio::sync::mpsc::Receiver<HubToMachine> {
        let (_, rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "machine-a".into(),
                    name: "machine-a".into(),
                    os: "linux".into(),
                    home_dir: "/tmp".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![AGENT_KEYS_CAPABILITY.to_string()],
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![TerminalInfo {
                        id: "term-1".into(),
                        machine_id: "machine-a".into(),
                        title: "claude".into(),
                        cwd: "/tmp".into(),
                        title_source: TerminalTitleSource::None,
                        workspace_group_id: None,
                        cols: 120,
                        rows: 36,
                        reachable: true,
                        attention: None,
                        opened_by: None,
                        last_activity_ms: None,
                        custom_title: None,
                    }],
                },
            )
            .await;
        rx
    }

    async fn call(
        state: &AppState,
        token: &str,
        method: &str,
        uri: &str,
        body: Option<serde_json::Value>,
    ) -> (StatusCode, String) {
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header("authorization", format!("Bearer {token}"));
        let req = match body {
            Some(v) => builder
                .header("content-type", "application/json")
                .body(Body::from(v.to_string()))
                .unwrap(),
            None => {
                builder = builder.header("content-type", "application/json");
                builder.body(Body::empty()).unwrap()
            }
        };
        let resp = router().with_state(state.clone()).oneshot(req).await.unwrap();
        let status = resp.status();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        (status, String::from_utf8_lossy(&bytes).to_string())
    }

    #[tokio::test]
    async fn prompt_queue_routes_cover_happy_paths_validation_and_cross_user_isolation() {
        let (state, token_a, token_b) = test_state();
        let mut rx = register_terminal(&state).await;

        // Cross-user isolation: user-b gets 404 on every route
        let (status, _) = call(&state, &token_b, "GET", "/api/terminals/term-1/queue", None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = call(
            &state,
            &token_b,
            "POST",
            "/api/terminals/term-1/queue",
            Some(serde_json::json!({ "body": "hijack" })),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // 400 validation on empty body
        let (status, _) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/queue",
            Some(serde_json::json!({ "body": "   " })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/queue/steer",
            Some(serde_json::json!({ "body": "" })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        // Enqueue two prompts
        let (status, body) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/queue",
            Some(serde_json::json!({ "body": "First prompt" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let snap1: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert_eq!(snap1.items.len(), 1);
        let id1 = snap1.items[0].id.clone();

        let (status, body) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/queue",
            Some(serde_json::json!({ "body": "Second prompt" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let snap2: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert_eq!(snap2.items.len(), 2);
        let id2 = snap2.items[1].id.clone();

        // Reorder: put second before first
        let (status, body) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/queue/reorder",
            Some(serde_json::json!({ "item_ids": [id2, id1] })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let reordered: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert_eq!(reordered.items[0].body, "Second prompt");
        assert_eq!(reordered.items[1].body, "First prompt");

        // Steer without a controlling device_id is refused with 409 Conflict
        let (status, _) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/queue/steer",
            Some(serde_json::json!({ "body": "No lease" })),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);

        // Steer with controlling/headless device_id injects immediately without mutating queue
        let (status, body) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/queue/steer",
            Some(serde_json::json!({ "body": "Urgent steer", "device_id": "cli-test" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let after_steer: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert_eq!(after_steer.items.len(), 2);
        let Some(HubToMachine::SendAgentKeys { terminal_id, keys }) = rx.recv().await else {
            panic!("expected SendAgentKeys for steer");
        };
        assert_eq!(terminal_id, "term-1");
        assert_eq!(
            keys,
            vec![AgentKey::Text("Urgent steer".into()), AgentKey::Enter]
        );

        // Jump ("Stop & run") sends CtrlC then dispatches targeted item
        let (status, body) = call(
            &state,
            &token_a,
            "POST",
            &format!("/api/terminals/term-1/queue/{id1}/jump"),
            Some(serde_json::json!({ "device_id": "cli-test" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let after_jump: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert_eq!(after_jump.items.len(), 1);
        assert_eq!(after_jump.items[0].id, id2);
        let Some(HubToMachine::SendAgentKeys { keys: k1, .. }) = rx.recv().await else {
            panic!("expected CtrlC key");
        };
        assert_eq!(k1, vec![AgentKey::CtrlC]);
        let Some(HubToMachine::SendAgentKeys { keys: k2, .. }) = rx.recv().await else {
            panic!("expected jumped prompt keys");
        };
        assert_eq!(
            k2,
            vec![AgentKey::Text("First prompt".into()), AgentKey::Enter]
        );

        // Auto-pause on Blocked signal, then resume dispatches remaining item
        state
            .manager
            .pause_prompt_queue_if_non_empty("user-a", "term-1", "Agent blocked");
        let (status, body) = call(&state, &token_a, "GET", "/api/terminals/term-1/queue", None).await;
        assert_eq!(status, StatusCode::OK);
        let paused_snap: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert!(paused_snap.paused);
        assert_eq!(paused_snap.pause_reason.as_deref(), Some("Agent blocked"));

        // Resume clears pause and dispatches id2
        let (status, body) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/queue/resume",
            Some(serde_json::json!({ "device_id": "cli-test" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let resumed: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert!(!resumed.paused);
        assert!(resumed.items.is_empty());
        let Some(HubToMachine::SendAgentKeys { keys: k3, .. }) = rx.recv().await else {
            panic!("expected resumed prompt keys");
        };
        assert_eq!(
            k3,
            vec![AgentKey::Text("Second prompt".into()), AgentKey::Enter]
        );

        // Enqueue + Discard clears everything
        let _ = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/queue",
            Some(serde_json::json!({ "body": "Discard me" })),
        )
        .await;
        let (status, body) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/queue/discard",
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let discarded: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert!(discarded.items.is_empty());

        // Suppress unused import warning while exercising AgentSignal/AgentReportKind
        let _ = (AgentSignal::Idle, AgentReportKind::Blocked);
    }

    #[tokio::test]
    async fn send_terminal_keys_enforces_capability_and_dispatches_send_agent_keys() {
        let (state, token_a, token_b) = test_state();
        let mut rx = register_terminal(&state).await;

        // Cross-user isolation
        let (status, _) = call(
            &state,
            &token_b,
            "POST",
            "/api/terminals/term-1/keys",
            Some(serde_json::json!({ "keys": [{ "key": "enter" }], "device_id": "cli-test" })),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // Missing control lease -> 409 Conflict
        let (status, _) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/keys",
            Some(serde_json::json!({ "keys": [{ "key": "enter" }] })),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);

        // Old node without AGENT_TUI_KEYS_CAPABILITY still accepts bare Enter
        let (status, _) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/keys",
            Some(serde_json::json!({ "keys": [{ "key": "enter" }], "device_id": "cli-test" })),
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        let Some(HubToMachine::SendAgentKeys { terminal_id, keys }) = rx.recv().await else {
            panic!("expected SendAgentKeys for bare Enter");
        };
        assert_eq!(terminal_id, "term-1");
        assert_eq!(keys, vec![AgentKey::Enter]);

        // Old node without AGENT_TUI_KEYS_CAPABILITY rejects Down/PauseMs with 503 so client falls back to WS
        let (status, _) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/keys",
            Some(serde_json::json!({
                "keys": [{ "key": "down" }, { "key": "pause_ms", "value": 70 }, { "key": "enter" }],
                "device_id": "cli-test"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);

        // Re-register machine advertising AGENT_TUI_KEYS_CAPABILITY
        let (_, mut rx2) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "machine-a".into(),
                    name: "machine-a".into(),
                    os: "macos".into(),
                    home_dir: "/tmp".into(),
                    production: false,
                },
                Some("user-a".into()),
                vec![
                    AGENT_KEYS_CAPABILITY.to_string(),
                    offdesk_protocol::AGENT_TUI_KEYS_CAPABILITY.to_string(),
                ],
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::ExistingTerminals {
                    terminals: vec![TerminalInfo {
                        id: "term-1".into(),
                        machine_id: "machine-a".into(),
                        title: "agy".into(),
                        cwd: "/tmp".into(),
                        title_source: TerminalTitleSource::None,
                        workspace_group_id: None,
                        cols: 120,
                        rows: 36,
                        reachable: true,
                        attention: None,
                        opened_by: None,
                        last_activity_ms: None,
                        custom_title: None,
                    }],
                },
            )
            .await;

        let (status, _) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-1/keys",
            Some(serde_json::json!({
                "keys": [
                    { "key": "down" },
                    { "key": "pause_ms", "value": 70 },
                    { "key": "down" },
                    { "key": "pause_ms", "value": 70 },
                    { "key": "enter" }
                ],
                "device_id": "cli-test"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        let Some(HubToMachine::SendAgentKeys { terminal_id, keys }) = rx2.recv().await else {
            panic!("expected SendAgentKeys for TUI keys");
        };
        assert_eq!(terminal_id, "term-1");
        assert_eq!(
            keys,
            vec![
                AgentKey::Down,
                AgentKey::PauseMs(70),
                AgentKey::Down,
                AgentKey::PauseMs(70),
                AgentKey::Enter,
            ]
        );
    }
}
