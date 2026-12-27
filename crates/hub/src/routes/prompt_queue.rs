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
    let (owner_user_id, _, _) = state
        .manager
        .resolve_prompt_space_access(&auth_user.user_id, &terminal_id);
    if state
        .manager
        .find_user_prompt_target(&owner_user_id, &terminal_id)
        .await
        .is_none()
    {
        return Err((StatusCode::NOT_FOUND, "Terminal not found").into_response());
    }
    let conn = state
        .db
        .get()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error").into_response())?;
    let snapshot = db_queue::get_snapshot(&conn, &owner_user_id, &terminal_id)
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
    state
        .manager
        .enqueue_terminal_prompt(&auth_user.user_id, &terminal_id, body)
        .await
        .map(Json)
        .map_err(map_answer_error)
}

async fn remove_prompt(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((terminal_id, item_id)): Path<(String, String)>,
) -> Result<Json<TerminalQueueSnapshot>, Response> {
    if state
        .manager
        .find_user_prompt_target(&auth_user.user_id, &terminal_id)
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
        .find_user_prompt_target(&auth_user.user_id, &terminal_id)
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
    let is_interrupt = req
        .keys
        .iter()
        .any(|k| matches!(k, offdesk_protocol::AgentKey::CtrlC | offdesk_protocol::AgentKey::Escape));
    state
        .manager
        .send_terminal_keys(
            &auth_user.user_id,
            &terminal_id,
            req.keys,
            req.device_id.as_deref(),
        )
        .await
        .map_err(map_answer_error)?;
    if is_interrupt {
        let (owner_user_id, _, _) = state
            .manager
            .resolve_prompt_space_access(&auth_user.user_id, &terminal_id);
        if let Ok(conn) = state.db.get() {
            if let Ok(Some(bot)) = crate::db::terminal_bots::find_bot_for_terminal(
                &conn,
                &owner_user_id,
                &terminal_id,
            ) {
                let _ = crate::db::bot_messages::cancel_active_chains_for_bot(
                    &conn,
                    &owner_user_id,
                    &bot.id,
                );
            }
        }
    }
    Ok(StatusCode::NO_CONTENT)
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
        .find_user_prompt_target(&auth_user.user_id, &terminal_id)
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
    if let Ok(Some(bot)) = crate::db::terminal_bots::find_bot_for_terminal(
        &conn,
        &auth_user.user_id,
        &terminal_id,
    ) {
        let _ = crate::db::bot_messages::cancel_active_chains_for_bot(
            &conn,
            &auth_user.user_id,
            &bot.id,
        );
    }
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
                        last_message_ms: None,
                        last_said: None,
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
                        last_message_ms: None,
                        last_said: None,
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

    #[tokio::test]
    async fn steer_and_queue_wake_hibernated_bot_and_flush_on_prompt_ready() {
        use offdesk_protocol::{BotSleepState, TERMINAL_HIBERNATE_CAPABILITY};

        let (state, token_a, token_b) = test_state();
        let (_, mut rx) = state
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
                vec![
                    AGENT_KEYS_CAPABILITY.to_string(),
                    offdesk_protocol::AGENT_PASTE_CAPABILITY.to_string(),
                    TERMINAL_HIBERNATE_CAPABILITY.to_string(),
                ],
            )
            .await;

        // Create a hibernated Bot (terminal is NOT in live `conn.terminals`).
        let bot_id = {
            let conn = state.db.get().unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-hib",
                "machine-a",
                "agy",
                "/work/site",
                120,
                36,
            )
            .unwrap();
            let bot = crate::db::terminal_bots::adopt_terminal(
                &conn,
                "user-a",
                &crate::db::terminal_bots::AdoptRequest {
                    terminal_id: "term-hib",
                    name: "Wowei",
                    role: None,
                    handle: Some("wowei"),
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            crate::db::terminal_sessions::mark_hibernated(
                &conn,
                "term-hib",
                crate::db::now_ms(),
                "/work/site",
                120,
                36,
            )
            .unwrap();
            crate::db::terminal_bots::mark_hibernated(
                &conn,
                &bot.id,
                crate::db::now_ms(),
                r#"{"agent":"antigravity","argv":["agy","--conversation","c1"],"cwd":"/work/site","cols":120,"rows":36,"bot":true,"manager":false}"#,
                Some("c1"),
                Some("antigravity"),
            )
            .unwrap();
            // Even a stale pause on the queue must not block an explicit wake-on-send.
            db_queue::set_paused(&conn, "user-a", "term-hib", true, Some("Old pause")).unwrap();
            bot.id
        };

        // Cross-user isolation still holds for hibernated Bots.
        let (status, _) = call(
            &state,
            &token_b,
            "POST",
            "/api/terminals/term-hib/queue/steer",
            Some(serde_json::json!({ "body": "hijack", "device_id": "cli-test" })),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // Steer on a hibernated Bot must queue the prompt, unpause, and send WakeTerminal!
        let (status, body) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-hib/queue/steer",
            Some(serde_json::json!({
                "body": "wowei 现在是什么情况了",
                "device_id": "cli-test"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "unexpected steer response: {body}");
        let snap: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert!(!snap.paused);
        assert_eq!(snap.items.len(), 1);
        assert_eq!(snap.items[0].body, "wowei 现在是什么情况了");

        let wake_request_id = match rx.try_recv().expect("expected WakeTerminal") {
            HubToMachine::WakeTerminal {
                request_id,
                terminal_id,
                ..
            } => {
                assert_eq!(terminal_id, "term-hib");
                request_id
            }
            other => panic!("expected WakeTerminal, got {other:?}"),
        };

        // Simulate node sending TerminalWoke (inserts into live conn.terminals) BEFORE prompt is ready.
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalWoke {
                    request_id: wake_request_id,
                    terminal_id: "term-hib".into(),
                },
            )
            .await;

        // Simulate `agy`'s early `SessionStart` hook emitting `AgentSignal::Idle` while the
        // terminal is still `waking` (before `TerminalPromptReady`). Hub MUST NOT pop or
        // dispatch the queued prompt prematurely into the booting TUI!
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSignal {
                    terminal_id: "term-hib".into(),
                    agent: Some(offdesk_protocol::RunAgent::Antigravity),
                    source: "hooks".into(),
                    signal: AgentSignal::Idle,
                },
            )
            .await;
        assert!(
            rx.try_recv().is_err(),
            "SessionStart AgentSignal::Idle while waking must NOT send SendAgentKeys before TerminalPromptReady"
        );

        // A second steer while still `waking` MUST queue instead of typing into the booting shell!
        let (status, body) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-hib/queue/steer",
            Some(serde_json::json!({
                "body": "顺便发下最新状态",
                "device_id": "cli-test"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "unexpected waking steer response: {body}");
        let snap2: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert_eq!(snap2.items.len(), 2);
        assert!(
            rx.try_recv().is_err(),
            "must NOT send SendAgentKeys before TerminalPromptReady"
        );

        // Queue GET / DELETE also work while waking.
        let (status, body) = call(&state, &token_a, "GET", "/api/terminals/term-hib/queue", None).await;
        assert_eq!(status, StatusCode::OK);
        let listed: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert_eq!(listed.items.len(), 2);
        let second_id = listed.items[1].id.clone();
        let (status, _) = call(
            &state,
            &token_a,
            "DELETE",
            &format!("/api/terminals/term-hib/queue/{second_id}"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);

        // Once TerminalPromptReady arrives, Hub transitions Bot to Active AND dispatches the queued prompt!
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalPromptReady {
                    terminal_id: "term-hib".into(),
                },
            )
            .await;

        let Some(HubToMachine::SendAgentKeys { terminal_id, keys }) = rx.recv().await else {
            panic!("expected SendAgentKeys flushed on TerminalPromptReady");
        };
        assert_eq!(terminal_id, "term-hib");
        assert_eq!(
            keys,
            vec![
                AgentKey::Text("wowei 现在是什么情况了".into()),
                AgentKey::Enter
            ]
        );
        let conn = state.db.get().unwrap();
        let refreshed = crate::db::terminal_bots::find_bot_by_id(&conn, &bot_id)
            .unwrap()
            .unwrap();
        assert_eq!(refreshed.sleep_state, BotSleepState::Active);
    }

    #[tokio::test]
    async fn steer_to_hibernated_bot_on_offline_machine_returns_503_not_404_or_409() {
        let (state, token_a, _) = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-off",
                "machine-a",
                "agy",
                "/work",
                120,
                36,
            )
            .unwrap();
            let bot = crate::db::terminal_bots::adopt_terminal(
                &conn,
                "user-a",
                &crate::db::terminal_bots::AdoptRequest {
                    terminal_id: "term-off",
                    name: "OfflineBot",
                    role: None,
                    handle: None,
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            crate::db::terminal_sessions::mark_hibernated(
                &conn,
                "term-off",
                crate::db::now_ms(),
                "/work",
                120,
                36,
            )
            .unwrap();
            crate::db::terminal_bots::mark_hibernated(
                &conn,
                &bot.id,
                crate::db::now_ms(),
                r#"{"agent":"antigravity","argv":[],"cwd":"/work","cols":120,"rows":36,"bot":true,"manager":false}"#,
                None,
                Some("antigravity"),
            )
            .unwrap();
        }

        // Machine-a is NOT connected -> must return 503 Unavailable, NOT 404 or 409!
        let (status, body) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-off/queue/steer",
            Some(serde_json::json!({ "body": "hello", "device_id": "browser-dev" })),
        )
        .await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "got body: {body}");
    }

    #[tokio::test]
    async fn steer_while_hibernating_queues_and_wakes_immediately_after_hibernated() {
        use offdesk_protocol::{BotSleepState, RunAgent, TERMINAL_HIBERNATE_CAPABILITY};

        let (state, token_a, _) = test_state();
        let (_, mut rx) = state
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
                vec![
                    AGENT_KEYS_CAPABILITY.to_string(),
                    TERMINAL_HIBERNATE_CAPABILITY.to_string(),
                ],
            )
            .await;

        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-sleep",
                "machine-a",
                "agy",
                "/work",
                120,
                36,
            )
            .unwrap();
            let bot = crate::db::terminal_bots::adopt_terminal(
                &conn,
                "user-a",
                &crate::db::terminal_bots::AdoptRequest {
                    terminal_id: "term-sleep",
                    name: "Sleeper",
                    role: None,
                    handle: None,
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            crate::db::terminal_bots::compare_and_set_sleep_state(
                &conn,
                &bot.id,
                &[BotSleepState::Active],
                BotSleepState::Hibernating,
                None,
            )
            .unwrap();
        }

        // User sends while Bot is in mid-hibernation -> queues cleanly without failing.
        let (status, body) = call(
            &state,
            &token_a,
            "POST",
            "/api/terminals/term-sleep/queue/steer",
            Some(serde_json::json!({ "body": "别睡了，看下状态", "device_id": "cli-test" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "got body: {body}");
        let snap: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert_eq!(snap.items.len(), 1);
        assert!(rx.try_recv().is_err(), "no premature WakeTerminal while still hibernating");

        // Node finishes hibernation -> Hub immediately wakes the Bot because a prompt is queued!
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalHibernated {
                    request_id: "hib-1".into(),
                    terminal_id: "term-sleep".into(),
                    resume_argv: vec!["agy".into()],
                    agent: Some(RunAgent::Antigravity),
                    session_id: Some("sess-1".into()),
                    cwd: "/work".into(),
                    cols: 120,
                    rows: 36,
                    freed_bytes: 1024,
                },
            )
            .await;

        let wake_req_id = match rx.try_recv().expect("expected auto WakeTerminal after hibernation")
        {
            HubToMachine::WakeTerminal {
                request_id,
                terminal_id,
                ..
            } => {
                assert_eq!(terminal_id, "term-sleep");
                request_id
            }
            other => panic!("expected WakeTerminal, got {other:?}"),
        };

        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalWoke {
                    request_id: wake_req_id,
                    terminal_id: "term-sleep".into(),
                },
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::TerminalPromptReady {
                    terminal_id: "term-sleep".into(),
                },
            )
            .await;

        let Some(HubToMachine::SendAgentKeys { terminal_id, keys }) = rx.recv().await else {
            panic!("expected SendAgentKeys flushed on TerminalPromptReady");
        };
        assert_eq!(terminal_id, "term-sleep");
        assert_eq!(
            keys,
            vec![AgentKey::Text("别睡了，看下状态".into()), AgentKey::Enter]
        );
    }

    #[tokio::test]
    async fn structured_session_queues_while_working_flushes_on_idle_and_steers_with_cancel() {
        let (state, token_a, _token_b) = test_state();
        let (_, mut rx) = state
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

        let sess_id = "sess-structured-q";
        {
            let conn = state.db.get().unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                sess_id,
                "user-a",
                "machine-a",
                offdesk_protocol::AgentKind::Antigravity,
                "/work",
                "Worker",
                offdesk_protocol::AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
        }

        // 1. Enqueue while `working` -> stays in Hub prompt queue (NO premature AgentSessionPrompt).
        let (status, body) = call(
            &state,
            &token_a,
            "POST",
            &format!("/api/terminals/{sess_id}/queue"),
            Some(serde_json::json!({ "body": "等会帮我看一下卡点" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "got body: {body}");
        let snap: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert_eq!(snap.items.len(), 1);
        assert_eq!(snap.items[0].body, "等会帮我看一下卡点");
        assert!(
            rx.try_recv().is_err(),
            "busy structured session must queue in Hub rather than firing blindly into node"
        );

        // 2. User stops the turn -> queue is paused and preserves the item (never dropped).
        state
            .manager
            .pause_prompt_queue_if_non_empty("user-a", sess_id, "Interrupted by user");
        let (status, body) = call(
            &state,
            &token_a,
            "GET",
            &format!("/api/terminals/{sess_id}/queue"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let paused_snap: TerminalQueueSnapshot = serde_json::from_str(&body).unwrap();
        assert!(paused_snap.paused);
        assert_eq!(paused_snap.items.len(), 1);

        // 3. Explicit mid-turn steer ("立即发送 / 插队") while `working`:
        //    must send `AgentSessionCancel` FIRST, followed immediately by `AgentSessionPrompt`!
        let (status, body) = call(
            &state,
            &token_a,
            "POST",
            &format!("/api/terminals/{sess_id}/queue/steer"),
            Some(serde_json::json!({ "body": "立即插队看卡点", "device_id": "cli-test" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "got body: {body}");
        match rx.try_recv().expect("expected AgentSessionCancel first") {
            HubToMachine::AgentSessionCancel { session_id } => {
                assert_eq!(session_id, sess_id);
            }
            other => panic!("expected AgentSessionCancel before steer prompt, got {other:?}"),
        }
        match rx.try_recv().expect("expected AgentSessionPrompt second") {
            HubToMachine::AgentSessionPrompt {
                session_id, text, ..
            } => {
                assert_eq!(session_id, sess_id);
                assert_eq!(text, "立即插队看卡点");
            }
            other => panic!("expected AgentSessionPrompt after cancel, got {other:?}"),
        }

        // 4. Unpause queue and transition session to `Idle` -> Hub automatically flushes the queued item!
        {
            let conn = state.db.get().unwrap();
            crate::db::prompt_queue::set_paused(&conn, "user-a", sess_id, false, None).unwrap();
        }
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSessionUpdate {
                    session_id: sess_id.into(),
                    status: Some(offdesk_protocol::AgentSessionStatus::Idle),
                    title: None,
                    acp_session_id: None,
                    available_models: None,
                    current_model_id: None,
                },
            )
            .await;
        match rx.try_recv().expect("expected auto-flushed AgentSessionPrompt on Idle") {
            HubToMachine::AgentSessionPrompt {
                session_id, text, ..
            } => {
                assert_eq!(session_id, sess_id);
                assert_eq!(text, "等会帮我看一下卡点");
            }
            other => panic!("expected queued prompt flushed on Idle, got {other:?}"),
        }
    }
}
