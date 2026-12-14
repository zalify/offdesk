use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Json, Response},
    routing::get,
    Router,
};
use offdesk_protocol::AgentConversation;
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::machine_manager::AnswerError;
use crate::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route(
        "/api/machines/{machine_id}/terminals/{terminal_id}/transcript",
        get(get_terminal_transcript),
    )
}

#[derive(Deserialize)]
struct TranscriptQuery {
    #[serde(default)]
    after: Option<String>,
    #[serde(default)]
    limit: Option<u32>,
}

/// Live structured conversation transcript for any terminal on a machine, read from
/// the coding agent's session file (Claude Code, Codex, or Antigravity).
/// Works even when no `agent_run` row exists or after `/resume`.
async fn get_terminal_transcript(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, terminal_id)): Path<(String, String)>,
    Query(query): Query<TranscriptQuery>,
) -> Result<Json<AgentConversation>, Response> {
    if !state
        .manager
        .user_can_access_machine(&auth_user.user_id, &machine_id)
        .await
    {
        return Err((StatusCode::NOT_FOUND, "Machine not found or offline").into_response());
    }

    let limit = query.limit.unwrap_or(100).clamp(1, 200);
    match state
        .manager
        .terminal_transcript(&auth_user.user_id, &machine_id, &terminal_id, query.after, limit)
        .await
    {
        Ok(conversation) => Ok(Json(conversation)),
        Err(AnswerError::NotFound) => {
            Err((StatusCode::NOT_FOUND, "Terminal not found").into_response())
        }
        Err(AnswerError::BadRequest(msg)) => Err((StatusCode::BAD_REQUEST, msg).into_response()),
        Err(AnswerError::Conflict(msg)) => Err((StatusCode::CONFLICT, msg).into_response()),
        Err(AnswerError::Unavailable(msg)) => {
            Err((StatusCode::SERVICE_UNAVAILABLE, msg).into_response())
        }
        Err(AnswerError::Internal) => {
            Err((StatusCode::INTERNAL_SERVER_ERROR, "Internal error").into_response())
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
        AgentMessage, AgentMessageRole, HubToMachine, MachineInfo, MachineToHub,
        TranscriptQuestion, TranscriptQuestionOption, AGENT_TRANSCRIPT_CAPABILITY,
    };
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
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
            crate::db::users::create_user(&conn, "user-1", "test", "alice", "alice", None, "admin")
                .unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-1",
                "user-1",
                "devbox",
                Some("linux"),
                Some("/home/alice"),
            )
            .unwrap();
        }
        let jwt_secret = "test-secret".to_string();
        let token = sign_jwt("user-1", &jwt_secret);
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

    #[tokio::test]
    async fn terminal_transcript_streams_messages_by_terminal_id() {
        let (state, token) = test_state();
        let (_, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "machine-1".into(),
                    name: "devbox".into(),
                    os: "linux".into(),
                    home_dir: "/home/alice".into(),
                    production: false,
                },
                Some("user-1".into()),
                vec![AGENT_TRANSCRIPT_CAPABILITY.to_string()],
            )
            .await;

        let app = router().with_state(state.clone());
        let manager = state.manager.clone();
        let responder = tokio::spawn(async move {
            let Some(HubToMachine::AgentTranscript {
                request_id,
                terminal_id,
                after,
                limit,
            }) = rx.recv().await
            else {
                panic!("expected AgentTranscript command");
            };
            assert_eq!(terminal_id, "term-42");
            assert_eq!(after.as_deref(), Some("10:0"));
            assert_eq!(limit, 50);
            manager
                .handle_machine_message(
                    "machine-1",
                    MachineToHub::AgentTranscriptResult {
                        request_id,
                        found: true,
                        usage: None,
                        messages: vec![AgentMessage {
                            id: "20:0".into(),
                            role: AgentMessageRole::Tool,
                            text: "AskUserQuestion: Ship it?".into(),
                            at_ms: Some(1700000000000),
                            tool_name: Some("AskUserQuestion".into()),
                            questions: Some(vec![TranscriptQuestion {
                                question: "Ship it?".into(),
                                header: Some("Release".into()),
                                multi_select: false,
                                options: vec![TranscriptQuestionOption {
                                    label: "Yes".into(),
                                    description: None,
                                }],
                            }]),
                            plan: None,
                        }],
                    },
                )
                .await;
        });

        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/machines/machine-1/terminals/term-42/transcript?after=10:0&limit=50")
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        responder.await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let conv: AgentConversation = serde_json::from_slice(&body).unwrap();
        assert!(conv.found);
        assert_eq!(conv.messages.len(), 1);
        assert_eq!(conv.messages[0].tool_name.as_deref(), Some("AskUserQuestion"));
        assert_eq!(
            conv.messages[0].questions.as_ref().unwrap()[0].question,
            "Ship it?"
        );
    }

    #[tokio::test]
    async fn terminal_transcript_rejects_unknown_machine() {
        let (state, token) = test_state();
        let app = router().with_state(state);
        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/machines/missing/terminals/term-1/transcript")
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn hibernated_bot_transcript_uses_local_session_transcript_with_zero_wake() {
        use offdesk_protocol::{
            BotSleepState, RunAgent, LOCAL_SESSIONS_CAPABILITY, TERMINAL_HIBERNATE_CAPABILITY,
        };

        let (state, token) = test_state();
        let (_, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "machine-1".into(),
                    name: "devbox".into(),
                    os: "linux".into(),
                    home_dir: "/home/alice".into(),
                    production: false,
                },
                Some("user-1".into()),
                vec![
                    LOCAL_SESSIONS_CAPABILITY.into(),
                    TERMINAL_HIBERNATE_CAPABILITY.into(),
                ],
            )
            .await;

        let bot_id = {
            let conn = state.db.get().unwrap();
            crate::db::terminal_sessions::insert(&conn, "term-hib", "machine-1", "t", "/work", 120, 36).unwrap();
            let bot = crate::db::terminal_bots::adopt_terminal(
                &conn,
                "user-1",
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
            crate::db::terminal_sessions::mark_hibernated(&conn, "term-hib", crate::db::now_ms(), "/work", 120, 36).unwrap();
            crate::db::terminal_bots::mark_hibernated(
                &conn,
                &bot.id,
                crate::db::now_ms(),
                r#"{"agent":"antigravity","argv":["agy","--conversation","conv-99"],"cwd":"/work","cols":120,"rows":36,"bot":true,"manager":false}"#,
                Some("conv-99"),
                Some("antigravity"),
            )
            .unwrap();
            bot.id
        };

        let app = router().with_state(state.clone());
        let manager = state.manager.clone();
        let responder = tokio::spawn(async move {
            let Some(HubToMachine::LocalSessionTranscript {
                request_id,
                agent,
                session_id,
                after,
                limit,
            }) = rx.recv().await
            else {
                panic!("expected LocalSessionTranscript (zero wake)");
            };
            assert_eq!(agent, RunAgent::Antigravity);
            assert_eq!(session_id, "conv-99");
            assert_eq!(after, None);
            assert_eq!(limit, 100);
            manager
                .handle_machine_message(
                    "machine-1",
                    MachineToHub::AgentTranscriptResult {
                        request_id,
                        found: true,
                        usage: None,
                        messages: vec![AgentMessage {
                            id: "1:0".into(),
                            role: AgentMessageRole::Agent,
                            text: "Sleeping history".into(),
                            at_ms: Some(1_700_000_000_000),
                            tool_name: None,
                            questions: None,
                            plan: None,
                        }],
                    },
                )
                .await;
            // Verify no WakeTerminal follows.
            assert!(rx.try_recv().is_err());
        });

        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/machines/machine-1/terminals/term-hib/transcript")
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        responder.await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let conv: AgentConversation = serde_json::from_slice(&body).unwrap();
        assert!(conv.found);
        assert_eq!(conv.messages.len(), 1);
        assert_eq!(conv.messages[0].text, "Sleeping history");

        // Bot stayed Hibernated!
        let conn = state.db.get().unwrap();
        let bot = crate::db::terminal_bots::find_bot_by_id(&conn, &bot_id).unwrap().unwrap();
        assert_eq!(bot.sleep_state, BotSleepState::Hibernated);
    }
}
