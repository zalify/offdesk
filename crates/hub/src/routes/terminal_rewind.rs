//! `POST /api/terminals/{terminal_id}/rewind`: recall (撤回) a message the person sent to
//! the agent in a terminal (`MachineManager::rewind_terminal_agent`).

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json, Response},
    routing::post,
    Router,
};
use offdesk_protocol::RunAgent;
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::machine_manager::RewindError;
use crate::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route(
        "/api/terminals/{terminal_id}/rewind",
        post(rewind_terminal_agent),
    )
}

#[derive(Debug, Deserialize)]
struct RewindRequest {
    /// The message's id in the transcript (`AgentMessage::id`).
    message_id: String,
    /// The message's text, as the transcript shows it.
    #[serde(default)]
    text: String,
    #[serde(default)]
    device_id: Option<String>,
    /// When `true`, also revert workspace file changes made at/after this message.
    #[serde(default)]
    revert_files: bool,
}

#[derive(Debug, Serialize)]
struct RewindResponse {
    terminal_id: String,
    agent: RunAgent,
    session_id: String,
}

async fn rewind_terminal_agent(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(terminal_id): Path<String>,
    Json(req): Json<RewindRequest>,
) -> Result<Json<RewindResponse>, Response> {
    if !auth_user.is_full() {
        return Err((
            StatusCode::FORBIDDEN,
            "撤回消息只能在你自己的 Offdesk 里操作",
        )
            .into_response());
    }
    if let Err((status, Json(body))) =
        super::dispatcher::require_owner(&state, &auth_user, &headers, "仅限用户本人撤回消息")
    {
        let message = body["error"].as_str().unwrap_or("Forbidden").to_string();
        return Err((status, message).into_response());
    }
    let outcome = state
        .manager
        .rewind_terminal_agent(
            &auth_user.user_id,
            &terminal_id,
            &req.message_id,
            &req.text,
            req.device_id.as_deref(),
            req.revert_files,
        )
        .await
        .map_err(rewind_error_response)?;
    Ok(Json(RewindResponse {
        terminal_id,
        agent: outcome.agent,
        session_id: outcome.session_id,
    }))
}

fn rewind_error_response(error: RewindError) -> Response {
    match error {
        RewindError::NotFound => (StatusCode::NOT_FOUND, "Terminal not found").into_response(),
        RewindError::BadRequest(msg) => (StatusCode::BAD_REQUEST, msg).into_response(),
        RewindError::Conflict(msg) => (StatusCode::CONFLICT, msg).into_response(),
        RewindError::Unavailable(msg) => (StatusCode::SERVICE_UNAVAILABLE, msg).into_response(),
        RewindError::Refused(msg) => (StatusCode::UNPROCESSABLE_ENTITY, msg).into_response(),
        RewindError::Internal => {
            (StatusCode::INTERNAL_SERVER_ERROR, "Internal error").into_response()
        }
    }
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
        HubToMachine, MachineInfo, MachineToHub, TerminalInfo, TerminalTitleSource,
        AGENT_REWIND_CAPABILITY,
    };
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::json;
    use std::sync::Arc;
    use tower::ServiceExt;

    fn test_state() -> (AppState, String) {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            crate::db::users::create_user(&conn, "user-a", "test", "a", "a", None, "admin")
                .unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-a",
                "user-a",
                "machine-a",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
        let jwt_secret = "test-secret".to_string();
        let token = sign_jwt("user-a", &jwt_secret);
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
        (state, token)
    }

    /// Machine `machine-a` online with live terminal `term-1`; device-1 holds control.
    async fn connect(
        state: &AppState,
        capabilities: Vec<String>,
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
                capabilities,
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
        state
            .manager
            .request_control("user-a", "machine-a", "device-1");
        rx
    }

    async fn post_rewind(
        state: &AppState,
        token: &str,
        terminal_id: &str,
        body: serde_json::Value,
        bot_terminal: Option<&str>,
    ) -> (StatusCode, String) {
        let mut builder = Request::builder()
            .method("POST")
            .uri(format!("/api/terminals/{terminal_id}/rewind"))
            .header("authorization", format!("Bearer {token}"))
            .header("content-type", "application/json");
        if let Some(terminal) = bot_terminal {
            builder = builder.header(crate::db::terminal_bots::TERMINAL_ID_HEADER, terminal);
        }
        let req = builder.body(Body::from(body.to_string())).unwrap();
        let resp = router()
            .with_state(state.clone())
            .oneshot(req)
            .await
            .unwrap();
        let status = resp.status();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        (status, String::from_utf8_lossy(&bytes).to_string())
    }

    /// Answer the next `RewindAgent` the node gets with `reply`.
    fn answer_rewind(
        state: &AppState,
        mut rx: tokio::sync::mpsc::Receiver<HubToMachine>,
        reply: impl FnOnce(String) -> MachineToHub + Send + 'static,
    ) -> tokio::task::JoinHandle<(String, String, String)> {
        let manager = state.manager.clone();
        tokio::spawn(async move {
            loop {
                let Some(command) = rx.recv().await else {
                    panic!("the node got no RewindAgent");
                };
                if let HubToMachine::RewindAgent {
                    request_id,
                    terminal_id,
                    message_id,
                    text,
                    ..
                } = command
                {
                    manager
                        .handle_machine_message("machine-a", reply(request_id))
                        .await;
                    return (terminal_id, message_id, text);
                }
            }
        })
    }

    #[tokio::test]
    async fn recall_restarts_the_agent_and_returns_its_new_session() {
        let (state, token) = test_state();
        let rx = connect(&state, vec![AGENT_REWIND_CAPABILITY.into()]).await;
        let node = answer_rewind(&state, rx, |request_id| MachineToHub::AgentRewound {
            request_id,
            terminal_id: "term-1".into(),
            agent: RunAgent::Claude,
            session_id: "0b5f3c1e-1111-4222-8333-944455556666".into(),
            resume_argv: vec![
                "claude".into(),
                "--resume".into(),
                "0b5f3c1e-1111-4222-8333-944455556666".into(),
            ],
        });
        let (status, body) = post_rewind(
            &state,
            &token,
            "term-1",
            json!({ "message_id": "1200:0", "text": "fix the login", "device_id": "device-1" }),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let body: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(body["session_id"], "0b5f3c1e-1111-4222-8333-944455556666");
        assert_eq!(body["agent"], "claude");
        let (terminal_id, message_id, text) = node.await.unwrap();
        assert_eq!(terminal_id, "term-1");
        assert_eq!(message_id, "1200:0");
        assert_eq!(text, "fix the login");
    }

    #[tokio::test]
    async fn recall_needs_the_control_lease() {
        let (state, token) = test_state();
        let _rx = connect(&state, vec![AGENT_REWIND_CAPABILITY.into()]).await;
        for device in [json!("device-2"), json!(null)] {
            let (status, body) = post_rewind(
                &state,
                &token,
                "term-1",
                json!({ "message_id": "1200:0", "text": "hi", "device_id": device }),
                None,
            )
            .await;
            assert_eq!(status, StatusCode::CONFLICT);
            assert_eq!(body, "Take control of the machine first");
        }
    }

    #[tokio::test]
    async fn an_old_node_is_asked_to_update_and_gets_no_command() {
        let (state, token) = test_state();
        let mut rx = connect(&state, Vec::new()).await;
        let (status, body) = post_rewind(
            &state,
            &token,
            "term-1",
            json!({ "message_id": "1200:0", "text": "hi", "device_id": "device-1" }),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body, "这台电脑的 Offdesk 版本太旧，更新后才能撤回");
        while let Ok(command) = rx.try_recv() {
            assert!(!matches!(command, HubToMachine::RewindAgent { .. }));
        }
    }

    #[tokio::test]
    async fn the_nodes_refusal_reaches_the_person() {
        let (state, token) = test_state();
        let rx = connect(&state, vec![AGENT_REWIND_CAPABILITY.into()]).await;
        let node = answer_rewind(&state, rx, |request_id| MachineToHub::AgentRewindError {
            request_id,
            error: "会话里找不到这条消息，没有撤回".into(),
        });
        let (status, body) = post_rewind(
            &state,
            &token,
            "term-1",
            json!({ "message_id": "1200:0", "text": "hi", "device_id": "device-1" }),
            None,
        )
        .await;
        node.await.unwrap();
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(body, "会话里找不到这条消息，没有撤回");
    }

    #[tokio::test]
    async fn unknown_terminals_and_scoped_tokens_are_refused() {
        let (state, token) = test_state();
        let _rx = connect(&state, vec![AGENT_REWIND_CAPABILITY.into()]).await;
        let (status, _) = post_rewind(
            &state,
            &token,
            "term-missing",
            json!({ "message_id": "1200:0", "device_id": "device-1" }),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        {
            let db = state.db.get().unwrap();
            crate::db::tokens::create_scoped_api_token(
                &db,
                "odk_scoped",
                "user-a",
                "odk_scoped",
                &crate::auth::hash_token("odk_scoped"),
                None,
                Some(&offdesk_protocol::TokenAccess {
                    scopes: vec![offdesk_protocol::TokenScope::RunsAnswer],
                    ..Default::default()
                }),
            )
            .unwrap();
        }
        let (status, _) = post_rewind(
            &state,
            "odk_scoped",
            "term-1",
            json!({ "message_id": "1200:0", "device_id": "device-1" }),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }

    fn hibernated_bot(state: &AppState) -> String {
        let conn = state.db.get().unwrap();
        crate::db::terminal_sessions::insert(&conn, "term-hib", "machine-a", "t", "/work", 120, 36)
            .unwrap();
        let bot = crate::db::terminal_bots::adopt_terminal(
            &conn,
            "user-a",
            &crate::db::terminal_bots::AdoptRequest {
                terminal_id: "term-hib",
                name: "Sleeper",
                role: None,
                handle: None,
                space_id: None,
                is_manager: false,
            },
        )
        .unwrap();
        crate::db::terminal_sessions::mark_hibernated(
            &conn,
            "term-hib",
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
            r#"{"agent":"codex","argv":["codex","--yolo","resume","old-session"],"cwd":"/work","cols":120,"rows":36,"bot":true,"manager":false}"#,
            Some("old-session"),
            Some("codex"),
        )
        .unwrap();
        bot.id
    }

    #[tokio::test]
    async fn a_hibernated_bot_wakes_on_the_recalled_session() {
        let (state, token) = test_state();
        let rx = connect(&state, vec![AGENT_REWIND_CAPABILITY.into()]).await;
        let bot_id = hibernated_bot(&state);

        // A Bot can't recall its own owner's messages
        let (status, _) = post_rewind(
            &state,
            &token,
            "term-hib",
            json!({ "message_id": "800:0", "text": "hi", "device_id": "device-1" }),
            Some("term-hib"),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        let node = answer_rewind(&state, rx, |request_id| MachineToHub::AgentRewound {
            request_id,
            terminal_id: "term-hib".into(),
            agent: RunAgent::Codex,
            session_id: "new-session".into(),
            resume_argv: vec![
                "codex".into(),
                "--yolo".into(),
                "resume".into(),
                "new-session".into(),
            ],
        });
        let (status, body) = post_rewind(
            &state,
            &token,
            "term-hib",
            json!({ "message_id": "800:0", "text": "hi", "device_id": "device-1" }),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        node.await.unwrap();

        let conn = state.db.get().unwrap();
        let bot = crate::db::terminal_bots::find_bot_by_id(&conn, &bot_id)
            .unwrap()
            .unwrap();
        assert_eq!(bot.agent_session_ref.as_deref(), Some("new-session"));
        let snapshot = bot.parsed_resume().unwrap();
        assert_eq!(snapshot.argv, ["codex", "--yolo", "resume", "new-session"]);
        assert_eq!(snapshot.cwd, "/work");
        assert_eq!(bot.sleep_state, offdesk_protocol::BotSleepState::Hibernated);
    }

    #[tokio::test]
    async fn recalling_the_first_message_wakes_the_bot_as_a_new_conversation() {
        let (state, token) = test_state();
        let rx = connect(&state, vec![AGENT_REWIND_CAPABILITY.into()]).await;
        let bot_id = hibernated_bot(&state);
        let node = answer_rewind(&state, rx, |request_id| MachineToHub::AgentRewound {
            request_id,
            terminal_id: "term-hib".into(),
            agent: RunAgent::Codex,
            session_id: "unused-session".into(),
            resume_argv: Vec::new(),
        });
        let (status, body) = post_rewind(
            &state,
            &token,
            "term-hib",
            json!({ "message_id": "10:0", "text": "first", "device_id": "device-1" }),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        node.await.unwrap();

        let conn = state.db.get().unwrap();
        let bot = crate::db::terminal_bots::find_bot_by_id(&conn, &bot_id)
            .unwrap()
            .unwrap();
        assert_eq!(bot.agent_session_ref, None);
        let snapshot = bot.parsed_resume().unwrap();
        assert!(snapshot.argv.is_empty());
        assert_eq!(snapshot.agent, Some(RunAgent::Codex));
    }

    #[tokio::test]
    async fn revert_files_flag_is_forwarded_to_node_and_defaults_to_false() {
        let (state, token) = test_state();
        let mut rx = connect(&state, vec![AGENT_REWIND_CAPABILITY.into()]).await;
        let state_bg = state.clone();
        let node = tokio::spawn(async move {
            let mut seen = Vec::new();
            while seen.len() < 2 {
                let cmd = rx.recv().await.expect("expected RewindAgent");
                if let HubToMachine::RewindAgent {
                    request_id,
                    terminal_id,
                    revert_files,
                    ..
                } = cmd
                {
                    seen.push(revert_files);
                    state_bg
                        .manager
                        .handle_machine_message(
                            "machine-a",
                            MachineToHub::AgentRewound {
                                request_id,
                                terminal_id,
                                agent: RunAgent::Antigravity,
                                session_id: "conv-123".into(),
                                resume_argv: Vec::new(),
                            },
                        )
                        .await;
                }
            }
            seen
        });

        let (s1, _) = post_rewind(
            &state,
            &token,
            "term-1",
            json!({ "message_id": "10:0", "text": "hello", "device_id": "device-1" }),
            None,
        )
        .await;
        assert_eq!(s1, StatusCode::OK);

        let (s2, b2) = post_rewind(
            &state,
            &token,
            "term-1",
            json!({
                "message_id": "20:0",
                "text": "edit file",
                "device_id": "device-1",
                "revert_files": true
            }),
            None,
        )
        .await;
        assert_eq!(s2, StatusCode::OK, "{b2}");
        let parsed: serde_json::Value = serde_json::from_str(&b2).unwrap();
        assert_eq!(parsed["agent"], "antigravity");

        assert_eq!(node.await.unwrap(), vec![false, true]);
    }
}
