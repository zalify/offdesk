use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Json, Response},
    routing::get,
    Router,
};
use offdesk_protocol::{
    AgentConversation, AgentMessage, AgentMessageRole, AgentRunInfo, AgentRunStatus,
    QueuedPromptInfo, SessionUsageSummary,
};
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::machine_manager::AnswerError;
use crate::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/machines/{machine_id}/terminals/{terminal_id}/transcript",
            get(get_terminal_transcript),
        )
        .route(
            "/api/machines/{machine_id}/terminals/{terminal_id}/session-view",
            get(get_terminal_session_view),
        )
}

#[derive(Deserialize)]
struct TranscriptQuery {
    #[serde(default)]
    after: Option<String>,
    /// Messages before this one, for reading back through a conversation
    #[serde(default)]
    before: Option<String>,
    #[serde(default)]
    limit: Option<u32>,
}

/// Resolve effective machine-owner `user_id` for transcript access.
/// Returns `(owner_user_id, is_owner)`: either the caller owns the machine,
/// `terminal_id` is a structured `agent_sessions` row accessible to the caller
/// (allowed even when the machine is currently offline so SQLite history remains
/// readable), or `terminal_id` belongs to an active Bot in a Space the caller is
/// a member of.
async fn resolve_transcript_access(
    state: &AppState,
    caller_user_id: &str,
    machine_id: &str,
    terminal_id: &str,
) -> Option<(String, bool)> {
    if state
        .manager
        .user_can_access_machine(caller_user_id, machine_id)
        .await
    {
        return Some((caller_user_id.to_string(), true));
    }
    let pool = state.db.clone();
    let uid = caller_user_id.to_string();
    let tid = terminal_id.to_string();
    let mid = machine_id.to_string();
    let (structured_access, terminal_access) = tokio::task::spawn_blocking(move || {
        let Ok(conn) = pool.get() else {
            return (None, None);
        };
        let structured = crate::db::space_members::resolve_agent_session_access(&conn, &uid, &tid)
            .ok()
            .flatten()
            .filter(|a| a.session.machine_id == mid)
            .map(|a| (a.owner_user_id, a.is_owner));
        if structured.is_some() {
            return (structured, None);
        }
        let term = crate::db::space_members::resolve_terminal_access(&conn, &uid, &tid)
            .ok()
            .flatten();
        (None, term)
    })
    .await
    .ok()?;
    if let Some(access) = structured_access {
        return Some(access);
    }
    let access = terminal_access?;
    if access.machine_id != machine_id && !access.machine_id.is_empty() {
        return None;
    }
    if state
        .manager
        .user_can_access_machine(&access.owner_user_id, machine_id)
        .await
    {
        Some((access.owner_user_id, access.is_owner))
    } else {
        None
    }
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
    let Some((owner_user_id, is_owner)) =
        resolve_transcript_access(&state, &auth_user.user_id, &machine_id, &terminal_id).await
    else {
        return Err((StatusCode::NOT_FOUND, "Machine not found or offline").into_response());
    };

    let limit = query.limit.unwrap_or(100).clamp(1, 200);
    match state
        .manager
        .terminal_transcript(&owner_user_id, &machine_id, &terminal_id, query.after, query.before, limit)
        .await
    {
        Ok(conversation) => {
            if !is_owner {
                super::terminals::grant_member_attachment_paths(
                    &auth_user.user_id,
                    &machine_id,
                    conversation.messages.iter().map(|m| m.text.as_str()),
                );
            }
            Ok(Json(conversation))
        }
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

#[derive(Debug, Serialize)]
pub struct SessionViewResponse {
    pub terminal_id: String,
    pub machine_id: String,
    pub found: bool,
    pub messages: Vec<AgentMessage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub usage: Option<SessionUsageSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_run: Option<AgentRunInfo>,
    pub queued_prompts: Vec<QueuedPromptInfo>,
    pub activity: &'static str,
    pub revision_ms: i64,
    /// Whether the person's messages here can be recalled (撤回): the machine's node
    /// supports it (structured rewind or PTY rewind) and the caller is the owner with full access.
    pub can_rewind: bool,
    /// `true` when the caller's `after` cursor was stale (e.g. file switch / large backlog)
    /// and `messages` is a fresh tail that should replace prior cached messages.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub reset: bool,
    /// See `AgentConversation::has_earlier`; `/transcript?before=` reads them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub has_earlier: Option<bool>,
    /// Active / observed Antigravity Swarm workers for this session, if any.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub swarm_members: Vec<offdesk_protocol::SwarmMemberInfo>,
    /// Swarm-level overview (title, goal, recent board posts), if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub swarm_overview: Option<offdesk_protocol::SwarmOverview>,
    /// Latest active/recent background work items (subagents, bg tasks, crons,
    /// timers, child threads) persisted for a structured session.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub background_work: Vec<offdesk_protocol::BackgroundWorkItem>,
}

pub fn derive_session_activity(
    active_run: Option<&AgentRunInfo>,
    messages: &[AgentMessage],
) -> &'static str {
    if let Some(run) = active_run {
        if run.ended_at_ms.is_none() {
            let has_open_request = run
                .request
                .as_ref()
                .is_some_and(|req| req.answer_sent_at_ms.is_none());
            if matches!(run.status, AgentRunStatus::Waiting) || has_open_request {
                return "waiting_user";
            }
            if matches!(
                run.status,
                AgentRunStatus::Working | AgentRunStatus::Starting
            ) {
                if messages
                    .last()
                    .is_some_and(|m| matches!(m.role, AgentMessageRole::Tool))
                {
                    return "tooling";
                }
                return "thinking";
            }
        }
    }
    if let Some(last) = messages.last() {
        if matches!(last.role, AgentMessageRole::Tool)
            && last.questions.as_ref().is_some_and(|q| !q.is_empty())
        {
            return "waiting_user";
        }
    }
    "idle"
}

/// Unified single-session projection combining live transcript messages, active
/// agent run (including open user-question/approval requests), queued prompts,
/// and authoritative activity phase in one atomic Hub response.
async fn get_terminal_session_view(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, terminal_id)): Path<(String, String)>,
    Query(query): Query<TranscriptQuery>,
) -> Result<Json<SessionViewResponse>, Response> {
    let Some((owner_user_id, is_owner)) =
        resolve_transcript_access(&state, &auth_user.user_id, &machine_id, &terminal_id).await
    else {
        return Err((StatusCode::NOT_FOUND, "Machine not found or offline").into_response());
    };

    let limit = query.limit.unwrap_or(100).clamp(1, 200);
    let conversation = match state
        .manager
        .terminal_transcript(
            &owner_user_id,
            &machine_id,
            &terminal_id,
            query.after,
            query.before,
            limit,
        )
        .await
    {
        Ok(conv) => conv,
        Err(AnswerError::NotFound) => AgentConversation {
            found: false,
            messages: Vec::new(),
            usage: None,
            reset: false,
            has_earlier: None,
            swarm_members: Vec::new(),
            swarm_overview: None,
        },
        Err(AnswerError::BadRequest(msg)) => return Err((StatusCode::BAD_REQUEST, msg).into_response()),
        Err(AnswerError::Conflict(msg)) => return Err((StatusCode::CONFLICT, msg).into_response()),
        Err(AnswerError::Unavailable(msg)) => {
            return Err((StatusCode::SERVICE_UNAVAILABLE, msg).into_response())
        }
        Err(AnswerError::Internal) => {
            return Err((StatusCode::INTERNAL_SERVER_ERROR, "Internal error").into_response())
        }
    };

    let (active_run, queued_prompts, structured_session, background_work) = {
        let pool = state.db.clone();
        let tid = terminal_id.clone();
        let mid = machine_id.clone();
        let uid = owner_user_id.clone();
        tokio::task::spawn_blocking(move || match pool.get() {
            Ok(conn) => {
                let run = crate::db::agent_runs::latest_for_terminal(&conn, &tid)
                    .ok()
                    .flatten()
                    .filter(|r| r.machine_id == mid)
                    .and_then(|r| crate::db::agent_runs::to_info(&conn, &r).ok());
                let queued =
                    crate::db::prompt_queue::list_queued(&conn, &uid, &tid).unwrap_or_default();
                let sess = crate::db::agent_sessions::find_session(&conn, &tid)
                    .ok()
                    .flatten()
                    .filter(|s| s.user_id == uid && s.machine_id == mid);
                let bg = if sess.is_some() {
                    crate::db::agent_sessions::latest_background_work(&conn, &tid)
                        .unwrap_or_default()
                } else {
                    Vec::new()
                };
                (run, queued, sess, bg)
            }
            Err(_) => (None, Vec::new(), None, Vec::new()),
        })
        .await
        .unwrap_or_else(|_| (None, Vec::new(), None, Vec::new()))
    };

    let mut usage = conversation.usage;
    let activity = if let Some(ref sess) = structured_session {
        if usage.as_ref().and_then(|u| u.model.as_deref()).is_none() {
            if let Some(model) = sess
                .current_model_id
                .clone()
                .or_else(|| sess.requested_model_id.clone())
                .filter(|m| !m.trim().is_empty())
            {
                let mut u = usage.unwrap_or_default();
                u.model = Some(model);
                usage = Some(u);
            }
        }
        match sess.status.as_str() {
            "starting" => "thinking",
            "working" => {
                if conversation
                    .messages
                    .last()
                    .is_some_and(|m| matches!(m.role, AgentMessageRole::Tool))
                {
                    "tooling"
                } else {
                    "thinking"
                }
            }
            "asked" => "waiting_user",
            _ => "idle",
        }
    } else {
        derive_session_activity(active_run.as_ref(), &conversation.messages)
    };
    let revision_ms = chrono::Utc::now().timestamp_millis();
    let can_rewind = is_owner
        && auth_user.is_full()
        && if structured_session.is_some() {
            state
                .manager
                .machine_supports(&machine_id, offdesk_protocol::STRUCTURED_REWIND_CAPABILITY)
                .await
        } else {
            state
                .manager
                .machine_supports(&machine_id, offdesk_protocol::AGENT_REWIND_CAPABILITY)
                .await
        };

    if !is_owner {
        super::terminals::grant_member_attachment_paths(
            &auth_user.user_id,
            &machine_id,
            conversation
                .messages
                .iter()
                .map(|m| m.text.as_str())
                .chain(queued_prompts.iter().map(|q| q.body.as_str())),
        );
    }

    Ok(Json(SessionViewResponse {
        terminal_id,
        machine_id,
        found: conversation.found,
        messages: conversation.messages,
        usage,
        active_run,
        queued_prompts,
        activity,
        revision_ms,
        can_rewind,
        reset: conversation.reset,
        has_earlier: conversation.has_earlier,
        swarm_members: conversation.swarm_members,
        swarm_overview: conversation.swarm_overview,
        background_work,
    }))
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
                before: _,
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
                        reset: false,
                        has_earlier: None,
                        swarm_members: vec![],
                        swarm_overview: None,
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
    async fn older_messages_are_read_from_the_node() {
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
            let Some(HubToMachine::AgentTranscript { request_id, after, before, .. }) =
                rx.recv().await
            else {
                panic!("expected AgentTranscript command");
            };
            assert_eq!((after, before.as_deref()), (None, Some("900:1")));
            manager
                .handle_machine_message(
                    "machine-1",
                    MachineToHub::AgentTranscriptResult {
                        request_id,
                        found: true,
                        usage: None,
                        reset: false,
                        has_earlier: Some(false),
                        swarm_members: vec![],
                        swarm_overview: None,
                        messages: Vec::new(),
                    },
                )
                .await;
        });
        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/machines/machine-1/terminals/term-42/transcript?before=900:1&limit=50")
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
        assert_eq!(conv.has_earlier, Some(false));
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
                before: _,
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
                        reset: false,
                        has_earlier: None,
                        swarm_members: vec![],
                        swarm_overview: None,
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

    #[tokio::test]
    async fn terminal_session_view_returns_unified_projection() {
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

        {
            let conn = state.db.get().unwrap();
            crate::db::prompt_queue::enqueue(
                &conn,
                "user-1",
                "machine-1",
                "term-99",
                "follow-up check",
            )
            .unwrap();
        }

        let app = router().with_state(state.clone());
        let manager = state.manager.clone();
        let responder = tokio::spawn(async move {
            let Some(HubToMachine::AgentTranscript {
                request_id,
                terminal_id,
                ..
            }) = rx.recv().await
            else {
                panic!("expected AgentTranscript command");
            };
            assert_eq!(terminal_id, "term-99");
            manager
                .handle_machine_message(
                    "machine-1",
                    MachineToHub::AgentTranscriptResult {
                        request_id,
                        found: true,
                        usage: None,
                        reset: false,
                        has_earlier: None,
                        swarm_members: vec![],
                        swarm_overview: None,
                        messages: vec![AgentMessage {
                            id: "30:0".into(),
                            role: AgentMessageRole::Tool,
                            text: "AskUserQuestion: Deploy?".into(),
                            at_ms: Some(1700000000000),
                            tool_name: Some("AskUserQuestion".into()),
                            questions: Some(vec![TranscriptQuestion {
                                question: "Deploy?".into(),
                                header: None,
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
                    .uri("/api/machines/machine-1/terminals/term-99/session-view")
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        responder.await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["terminal_id"], "term-99");
        assert_eq!(json["found"], true);
        assert_eq!(json["activity"], "waiting_user");
        assert_eq!(json["messages"].as_array().unwrap().len(), 1);
        assert_eq!(json["queued_prompts"].as_array().unwrap().len(), 1);
        assert!(json["revision_ms"].as_i64().unwrap() > 0);
        // This node can't recall messages
        assert_eq!(json["can_rewind"], false);
    }

    #[tokio::test]
    async fn session_view_says_when_messages_can_be_recalled() {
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
                    AGENT_TRANSCRIPT_CAPABILITY.to_string(),
                    offdesk_protocol::AGENT_REWIND_CAPABILITY.to_string(),
                ],
            )
            .await;
        let manager = state.manager.clone();
        let responder = tokio::spawn(async move {
            let Some(HubToMachine::AgentTranscript { request_id, .. }) = rx.recv().await else {
                panic!("expected AgentTranscript command");
            };
            manager
                .handle_machine_message(
                    "machine-1",
                    MachineToHub::AgentTranscriptResult {
                        request_id,
                        found: true,
                        usage: None,
                        reset: false,
                        has_earlier: None,
                        swarm_members: vec![],
                        swarm_overview: None,
                        messages: Vec::new(),
                    },
                )
                .await;
        });
        let response = router()
            .with_state(state.clone())
            .oneshot(
                Request::builder()
                    .uri("/api/machines/machine-1/terminals/term-1/session-view")
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        responder.await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["can_rewind"], true);
    }

    #[tokio::test]
    async fn dead_bot_subsession_never_serves_primary_hibernated_bot_transcript() {
        use offdesk_protocol::{LOCAL_SESSIONS_CAPABILITY, TERMINAL_HIBERNATE_CAPABILITY};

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
                    AGENT_TRANSCRIPT_CAPABILITY.into(),
                    LOCAL_SESSIONS_CAPABILITY.into(),
                    TERMINAL_HIBERNATE_CAPABILITY.into(),
                ],
            )
            .await;

        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_sessions::insert(&conn, "term-hib", "machine-1", "t", "/work", 120, 36).unwrap();
            crate::db::terminal_sessions::insert(&conn, "term-sub", "machine-1", "t", "/work", 120, 36).unwrap();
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
            crate::db::terminal_bots::attach_session(&conn, "user-1", &bot.id, "term-sub", None).unwrap();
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
        }

        let app = router().with_state(state.clone());
        let manager = state.manager.clone();
        let responder = tokio::spawn(async move {
            match rx.recv().await {
                Some(HubToMachine::AgentTranscript {
                    request_id,
                    terminal_id,
                    ..
                }) => {
                    assert_eq!(terminal_id, "term-sub");
                    manager
                        .handle_machine_message(
                            "machine-1",
                            MachineToHub::AgentTranscriptResult {
                                request_id,
                                found: false,
                                usage: None,
                                reset: false,
                                has_earlier: None,
                                swarm_members: vec![],
                                swarm_overview: None,
                                messages: Vec::new(),
                            },
                        )
                        .await;
                }
                Some(HubToMachine::LocalSessionTranscript { session_id, .. }) => {
                    panic!(
                        "sub-session must NEVER fall back to primary Bot's LocalSessionTranscript ({session_id})"
                    );
                }
                other => panic!("unexpected command: {other:?}"),
            }
        });

        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/machines/machine-1/terminals/term-sub/transcript")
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
        assert!(!conv.found);
        assert!(conv.messages.is_empty());
    }

    #[tokio::test]
    async fn structured_session_serves_native_transcript_and_routes_steer_prompt() {
        let (state, token) = test_state();
        let (_conn_id, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "machine-1".to_string(),
                    name: "devbox".to_string(),
                    os: "linux".to_string(),
                    home_dir: "/home/alice".to_string(),
                    production: false,
                },
                Some("user-1".to_string()),
                vec![
                    AGENT_TRANSCRIPT_CAPABILITY.to_string(),
                    offdesk_protocol::LOCAL_SESSIONS_CAPABILITY.to_string(),
                ],
            )
            .await;

        let sess_id = "sess-structured-geo";
        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-geo",
                "machine-1",
                "GEO",
                "/work/geo",
                120,
                36,
            )
            .unwrap();
            let bot = crate::db::terminal_bots::adopt_terminal(
                &conn,
                "user-1",
                &crate::db::terminal_bots::AdoptRequest {
                    terminal_id: "term-geo",
                    name: "GEO Lab",
                    role: None,
                    handle: Some("geo-lab"),
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                sess_id,
                "user-1",
                "machine-1",
                offdesk_protocol::AgentKind::Codex,
                "/work/geo",
                "GEO Lab",
                offdesk_protocol::AgentSessionStatus::Idle,
                true,
                None,
                Some("gpt-5.4"),
            )
            .unwrap();
            crate::db::agent_sessions::apply_update(
                &conn,
                sess_id,
                None,
                None,
                Some("01a2b0ea-7eeb-7903-a6f9-bd3db4c6991e"),
                None,
                Some("gpt-5.4"),
            )
            .unwrap();
            crate::db::terminal_bots::set_structured_runtime(
                &conn, &bot.id, "codex", sess_id, false,
            )
            .unwrap();
        }

        // 1. `session-view` resolves the structured session's native JSONL transcript via
        //    `LocalSessionTranscript` and maps status/model cleanly.
        let app = router().with_state(state.clone());
        let manager = state.manager.clone();
        let responder = tokio::spawn(async move {
            match rx.recv().await {
                Some(HubToMachine::LocalSessionTranscript {
                    request_id,
                    agent,
                    session_id,
                    ..
                }) => {
                    assert_eq!(agent, offdesk_protocol::RunAgent::Codex);
                    assert_eq!(session_id, "01a2b0ea-7eeb-7903-a6f9-bd3db4c6991e");
                    manager
                        .handle_machine_message(
                            "machine-1",
                            MachineToHub::AgentTranscriptResult {
                                request_id,
                                found: true,
                                usage: None,
                                reset: false,
                                has_earlier: Some(false),
                                swarm_members: vec![],
                                swarm_overview: None,
                                messages: vec![
                                    AgentMessage {
                                        id: "10:0".to_string(),
                                        role: AgentMessageRole::User,
                                        text: "Summarize Wave 1-3".to_string(),
                                        at_ms: Some(1_700_000_000_000),
                                        tool_name: None,
                                        questions: None,
                                        plan: None,
                                    },
                                    AgentMessage {
                                        id: "20:0".to_string(),
                                        role: AgentMessageRole::Agent,
                                        text: "Here are the 5 key findings.".to_string(),
                                        at_ms: Some(1_700_000_005_000),
                                        tool_name: None,
                                        questions: None,
                                        plan: None,
                                    },
                                ],
                            },
                        )
                        .await;
                }
                other => panic!("expected LocalSessionTranscript, got {other:?}"),
            }
            rx
        });

        let response = app
            .oneshot(
                Request::builder()
                    .uri(format!(
                        "/api/machines/machine-1/terminals/{sess_id}/session-view"
                    ))
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let mut rx = responder.await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let view: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(view["found"], true);
        assert_eq!(view["activity"], "idle");
        assert_eq!(view["can_rewind"], false);
        assert_eq!(view["usage"]["model"], "gpt-5.4");
        assert_eq!(view["messages"].as_array().unwrap().len(), 2);
        assert_eq!(view["messages"][0]["text"], "Summarize Wave 1-3");

        // 2. `steer_terminal_prompt` enforces the control lease, then routes directly to
        //    `HubToMachine::AgentSessionPrompt` instead of failing with "terminal not found".
        assert!(matches!(
            state
                .manager
                .steer_terminal_prompt("user-1", sess_id, "Follow-up question", Some("dev-1"))
                .await,
            Err(AnswerError::Conflict(_))
        ));
        state
            .manager
            .request_control("user-1", "machine-1", "dev-1");
        let snap = state
            .manager
            .steer_terminal_prompt("user-1", sess_id, "Follow-up question", Some("dev-1"))
            .await
            .expect("steer_terminal_prompt should route to structured session");
        assert_eq!(snap.terminal_id, sess_id);
        match rx.recv().await {
            Some(HubToMachine::AgentSessionPrompt {
                session_id, text, ..
            }) => {
                assert_eq!(session_id, sess_id);
                assert_eq!(text, "Follow-up question");
            }
            other => panic!("expected AgentSessionPrompt, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn structured_session_transcript_appends_hub_interrupted_error_over_disk_transcript() {
        let (state, token) = test_state();
        let (_conn_id, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                MachineInfo {
                    id: "machine-1".into(),
                    name: "dev".into(),
                    os: "linux".into(),
                    home_dir: "/home/dev".into(),
                    production: false,
                },
                Some("user-1".into()),
                vec![
                    AGENT_TRANSCRIPT_CAPABILITY.to_string(),
                    offdesk_protocol::LOCAL_SESSIONS_CAPABILITY.to_string(),
                ],
            )
            .await;

        let sess_id = "sess-interrupted-disk";
        let native_ref = "92645e56-350b-4eeb-97be-5d7ba64be57b";
        {
            let conn = state.db.get().unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                sess_id,
                "user-1",
                "machine-1",
                offdesk_protocol::AgentKind::Antigravity,
                "/work/repo",
                "Worker",
                offdesk_protocol::AgentSessionStatus::Working,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::agent_sessions::apply_update(
                &conn,
                sess_id,
                None,
                None,
                Some(native_ref),
                None,
                None,
            )
            .unwrap();
            // Simulate disconnect recording the Hub interrupted-turn error event.
            let outcomes =
                crate::db::agent_sessions::mark_machine_sessions_disconnected_with_interruption(
                    &conn,
                    "machine-1",
                )
                .unwrap();
            assert_eq!(outcomes.len(), 1);
            assert!(outcomes[0].interrupted_event.is_some());
        }

        let manager = state.manager.clone();
        let responder = tokio::spawn(async move {
            match rx.recv().await {
                Some(HubToMachine::LocalSessionTranscript { request_id, .. }) => {
                    manager
                        .handle_machine_message(
                            "machine-1",
                            MachineToHub::AgentTranscriptResult {
                                request_id,
                                found: true,
                                usage: None,
                                reset: false,
                                has_earlier: Some(false),
                                swarm_members: vec![],
                                swarm_overview: None,
                                messages: vec![AgentMessage {
                                    id: "m1".into(),
                                    role: AgentMessageRole::Tool,
                                    text: "swarm_wait".into(),
                                    at_ms: Some(1_000),
                                    tool_name: Some("swarm_wait".into()),
                                    questions: None,
                                    plan: None,
                                }],
                            },
                        )
                        .await;
                }
                other => panic!("expected LocalSessionTranscript, got {other:?}"),
            }
        });

        let app = router().with_state(state.clone());
        let response = app
            .oneshot(
                Request::builder()
                    .uri(format!(
                        "/api/machines/machine-1/terminals/{sess_id}/session-view"
                    ))
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        responder.await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let view: serde_json::Value = serde_json::from_slice(&body).unwrap();
        let msgs = view["messages"].as_array().unwrap();
        assert_eq!(
            msgs.len(),
            2,
            "must include trailing Hub interrupted error: {msgs:?}"
        );
        assert_eq!(msgs[1]["id"], "hub-error-1");
        assert!(
            msgs[1]["text"]
                .as_str()
                .unwrap()
                .contains("本轮生成被中断"),
            "got {:?}",
            msgs[1]
        );
    }

    #[tokio::test]
    async fn structured_session_transcript_and_session_view_work_offline_with_before_pagination() {
        // Deliberately do NOT register `machine-1` online: machine WS is disconnected.
        let (state, token) = test_state();
        let sess_id = "sess-offline-read";
        {
            let conn = state.db.get().unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                sess_id,
                "user-1",
                "machine-1",
                offdesk_protocol::AgentKind::Claude,
                "/work/repo",
                "Offline Bot",
                offdesk_protocol::AgentSessionStatus::Disconnected,
                true,
                None,
                Some("claude-sonnet-4-5"),
            )
            .unwrap();
            for (ty, ev) in [
                (
                    "user_message",
                    offdesk_protocol::AgentEvent::UserMessage {
                        text: "Turn 1 user".into(),
                    },
                ),
                (
                    "tool_call",
                    offdesk_protocol::AgentEvent::ToolCall {
                        tool_call_id: "t1".into(),
                        title: "Read: src/main.rs".into(),
                        kind: Some("Read".into()),
                        status: "completed".into(),
                    },
                ),
                (
                    "agent_message_chunk",
                    offdesk_protocol::AgentEvent::AgentMessageChunk {
                        text: "Turn 1 reply".into(),
                    },
                ),
                (
                    "turn_ended",
                    offdesk_protocol::AgentEvent::TurnEnded {
                        stop_reason: "end_turn".into(),
                    },
                ),
                (
                    "user_message",
                    offdesk_protocol::AgentEvent::UserMessage {
                        text: "Turn 2 user".into(),
                    },
                ),
                (
                    "error",
                    offdesk_protocol::AgentEvent::Error {
                        message: "Machine disconnected".into(),
                    },
                ),
            ] {
                let raw = serde_json::to_string(&ev).unwrap();
                crate::db::agent_sessions::append_event_tx(&conn, sess_id, None, ty, &raw, None)
                    .unwrap();
            }
        }

        let app = router().with_state(state.clone());

        // 1. Offline `/transcript?limit=2` returns newest 2 messages with `has_earlier: true`.
        let resp1 = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!(
                        "/api/machines/machine-1/terminals/{sess_id}/transcript?limit=2"
                    ))
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp1.status(), StatusCode::OK);
        let conv1: AgentConversation =
            serde_json::from_slice(&resp1.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert!(conv1.found);
        assert_eq!(conv1.has_earlier, Some(true));
        assert_eq!(conv1.messages.len(), 2);
        assert_eq!(conv1.messages[0].text, "Turn 2 user");
        assert!(conv1.messages[1].text.contains("Machine disconnected"));

        // 2. Offline `/session-view?before=<first_id>&limit=2` forwards `before` and returns earlier turns.
        let before_cursor = &conv1.messages[0].id;
        let resp2 = app
            .oneshot(
                Request::builder()
                    .uri(format!(
                        "/api/machines/machine-1/terminals/{sess_id}/session-view?before={before_cursor}&limit=2"
                    ))
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp2.status(), StatusCode::OK);
        let view2: serde_json::Value =
            serde_json::from_slice(&resp2.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(view2["found"], true);
        assert_eq!(view2["has_earlier"], true);
        let msgs2 = view2["messages"].as_array().unwrap();
        assert_eq!(msgs2.len(), 2);
        assert_eq!(msgs2[0]["tool_name"], "Read");
        assert_eq!(msgs2[1]["text"], "Turn 1 reply");
    }

    #[tokio::test]
    async fn structured_session_can_rewind_requires_structured_rewind_capability() {
        let (state, token) = test_state();
        let sess_id = "sess-cap-check";
        {
            let conn = state.db.get().unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                sess_id,
                "user-1",
                "machine-1",
                offdesk_protocol::AgentKind::Claude,
                "/work/repo",
                "Cap Check",
                offdesk_protocol::AgentSessionStatus::Idle,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::agent_sessions::append_event_tx(
                &conn,
                sess_id,
                None,
                "user_message",
                r#"{"type":"user_message","text":"hello"}"#,
                None,
            )
            .unwrap();
        }

        // 1. Machine with only legacy AGENT_REWIND_CAPABILITY -> can_rewind is false for structured session.
        let (_conn1, _rx1) = state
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
                    AGENT_TRANSCRIPT_CAPABILITY.to_string(),
                    offdesk_protocol::AGENT_REWIND_CAPABILITY.to_string(),
                ],
            )
            .await;
        let resp1 = router()
            .with_state(state.clone())
            .oneshot(
                Request::builder()
                    .uri(format!(
                        "/api/machines/machine-1/terminals/{sess_id}/session-view"
                    ))
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp1.status(), StatusCode::OK);
        let view1: serde_json::Value =
            serde_json::from_slice(&resp1.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(view1["can_rewind"], false);

        // 2. Machine advertising STRUCTURED_REWIND_CAPABILITY -> can_rewind is true for owner.
        let (_conn2, _rx2) = state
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
                    AGENT_TRANSCRIPT_CAPABILITY.to_string(),
                    offdesk_protocol::STRUCTURED_REWIND_CAPABILITY.to_string(),
                ],
            )
            .await;
        let resp2 = router()
            .with_state(state.clone())
            .oneshot(
                Request::builder()
                    .uri(format!(
                        "/api/machines/machine-1/terminals/{sess_id}/session-view"
                    ))
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp2.status(), StatusCode::OK);
        let view2: serde_json::Value =
            serde_json::from_slice(&resp2.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(view2["can_rewind"], true);
    }
}
