//! Agent runs over HTTP (docs/plans/2026-10-14-agent-runs.md): what coding agents are
//! doing in the caller's terminals, answering them, and starting one. Live changes come
//! over /ws/events as `agent_run_updated`.

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Json, Response},
    routing::{get, post},
    Router,
};
use std::collections::HashSet;

use offdesk_protocol::{
    AgentAnswer, AgentRequestKind, AgentRunInfo, ContentLevel, HubToMachine, InstalledAgent,
    StartAgentRun, StartedAgentRun, TokenScope,
};
use serde::Deserialize;
use serde_json::Value;

use crate::auth::AuthUser;
use crate::db::agent_runs;
use crate::AppState;

pub(crate) mod files;

/// The machines a scoped token may reach; None: any of the caller's (full access).
fn reachable_machines(
    db: &rusqlite::Connection,
    auth_user: &AuthUser,
) -> rusqlite::Result<Option<HashSet<String>>> {
    let Some(access) = &auth_user.access else {
        return Ok(None);
    };
    Ok(Some(
        crate::db::machines::find_machines_by_user(db, &auth_user.user_id)?
            .into_iter()
            .filter(|machine| access.allows_machine(&machine.id, machine.production))
            .map(|machine| machine.id)
            .collect(),
    ))
}

/// A run as a scoped token sees it: no request text below `requests`, no notes or
/// current step below `notes`. Full access sees everything.
pub(crate) fn shown_run(mut run: AgentRunInfo, level: Option<ContentLevel>) -> AgentRunInfo {
    let Some(level) = level else {
        return run;
    };
    if level < ContentLevel::Requests {
        if let Some(request) = run.request.as_mut() {
            request.prompt = None;
            request.options.clear();
        }
    }
    if level < ContentLevel::Notes {
        if let Some(progress) = run.progress.as_mut() {
            progress.current = None;
        }
        if let Some(report) = run.report.as_mut() {
            report.text.clear();
            report.link = None;
        }
        run.title = None;
    }
    run
}

/// A history entry at the same content level as `shown_run`.
fn shown_event(mut event: Value, level: Option<ContentLevel>) -> Value {
    let Some(level) = level else {
        return event;
    };
    let kind = event["kind"].as_str().unwrap_or_default().to_string();
    if let Some(body) = event.get_mut("event").and_then(Value::as_object_mut) {
        if level < ContentLevel::Requests && (kind == "request" || kind == "answer") {
            body.remove("prompt");
            body.remove("options");
            if let Some(answer) = body.get_mut("answer").and_then(Value::as_object_mut) {
                answer.remove("text");
                answer.remove("option_id");
            }
        }
        if level < ContentLevel::Notes && kind == "report" {
            body.remove("text");
            body.remove("link");
        }
        if level < ContentLevel::Conversation && kind == "message" {
            body.remove("text");
        }
    }
    event
}

/// A token's hourly limit for `actions`: refused once it did that many in the last hour.
fn over_limit(state: &AppState, auth_user: &AuthUser, actions: &[&str], limit: Option<u32>) -> bool {
    let (Some(limit), Some(token_id)) = (limit, auth_user.api_token_id.as_deref()) else {
        return false;
    };
    let since = crate::db::now_ms() - 3600 * 1000;
    state
        .db
        .get()
        .ok()
        .and_then(|db| crate::db::tokens::count_audit(&db, token_id, actions, since).ok())
        .is_some_and(|done| done >= i64::from(limit))
}

async fn over_limit_async(
    state: &AppState,
    auth_user: &AuthUser,
    actions: &'static [&'static str],
    limit: Option<u32>,
) -> bool {
    let (Some(limit), Some(token_id)) = (limit, auth_user.api_token_id.clone()) else {
        return false;
    };
    let pool = state.db.clone();
    let since = crate::db::now_ms() - 3600 * 1000;
    tokio::task::spawn_blocking(move || {
        pool.get()
            .ok()
            .and_then(|db| crate::db::tokens::count_audit(&db, &token_id, actions, since).ok())
            .is_some_and(|done| done >= i64::from(limit))
    })
    .await
    .unwrap_or(false)
}

async fn db_blocking<T, F>(state: &AppState, f: F) -> Result<T, Refusal>
where
    T: Send + 'static,
    F: FnOnce(&rusqlite::Connection) -> Result<T, Refusal> + Send + 'static,
{
    let pool = state.db.clone();
    tokio::task::spawn_blocking(move || {
        let conn = pool.get().map_err(failed)?;
        f(&conn)
    })
    .await
    .map_err(failed)?
}

async fn may_reach_machine_async(
    state: &AppState,
    auth_user: &AuthUser,
    machine_id: &str,
) -> bool {
    if auth_user.access.is_none() {
        return true;
    }
    let pool = state.db.clone();
    let auth = auth_user.clone();
    let mid = machine_id.to_string();
    tokio::task::spawn_blocking(move || auth.may_reach_machine(&pool, &mid))
        .await
        .unwrap_or(false)
}

async fn audit_async(
    state: &AppState,
    auth_user: &AuthUser,
    action: &str,
    target: &str,
    result: &str,
) {
    if auth_user.api_token_id.is_none() || auth_user.api_token_name.is_none() {
        return;
    }
    let pool = state.db.clone();
    let auth = auth_user.clone();
    let action = action.to_string();
    let target = target.to_string();
    let result = result.to_string();
    let _ = tokio::task::spawn_blocking(move || {
        auth.audit(&pool, &action, &target, &result);
    })
    .await;
}

/// How far back ended runs are listed by default.
const RECENT_MS: i64 = 24 * 3600 * 1000;
const LIST_LIMIT: i64 = 200;

#[derive(Deserialize)]
struct ListQuery {
    /// Only runs that haven't ended.
    #[serde(default)]
    active: bool,
    /// Only runs on this machine.
    machine: Option<String>,
}

async fn list_runs(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<ListQuery>,
) -> Result<Json<Vec<AgentRunInfo>>, Response> {
    let runs = db_blocking(&state, move |db| {
        let ended_since = if query.active {
            i64::MAX
        } else {
            crate::db::now_ms() - RECENT_MS
        };
        let rows = agent_runs::list_for_user(
            db,
            &auth_user.user_id,
            ended_since,
            query.machine.as_deref(),
            LIST_LIMIT,
        )
        .and_then(|rows| {
            // The runs subtasks came from, so they still nest after their parent ended
            if query.active {
                Ok(rows)
            } else {
                agent_runs::with_ancestors(db, &auth_user.user_id, rows)
            }
        })
        .map_err(failed)?;
        let reachable = reachable_machines(db, &auth_user).map_err(failed)?;
        let level = auth_user.access.as_ref().map(|access| access.content);
        rows.iter()
            .filter(|row| reachable.as_ref().is_none_or(|ids| ids.contains(&row.machine_id)))
            .map(|row| agent_runs::to_info(db, row).map(|run| shown_run(run, level)))
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(failed)
    })
    .await
    .map_err(IntoResponse::into_response)?;
    Ok(Json(runs))
}

/// A run of the caller's that a scoped token may see, or None.
fn visible_run(
    db: &rusqlite::Connection,
    auth_user: &AuthUser,
    run_id: &str,
) -> rusqlite::Result<Option<agent_runs::AgentRunRow>> {
    let Some(row) = agent_runs::find_for_user(db, run_id, &auth_user.user_id)? else {
        return Ok(None);
    };
    let reachable = reachable_machines(db, auth_user)?;
    Ok(reachable
        .is_none_or(|ids| ids.contains(&row.machine_id))
        .then_some(row))
}

async fn get_run(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(run_id): Path<String>,
) -> Result<Json<AgentRunInfo>, Response> {
    let run = db_blocking(&state, move |db| {
        let Some(row) = visible_run(db, &auth_user, &run_id).map_err(failed)? else {
            return Err(refused(StatusCode::NOT_FOUND, "Agent run not found"));
        };
        let level = auth_user.access.as_ref().map(|access| access.content);
        Ok(shown_run(
            agent_runs::to_info(db, &row).map_err(failed)?,
            level,
        ))
    })
    .await
    .map_err(IntoResponse::into_response)?;
    Ok(Json(run))
}

#[derive(Deserialize)]
struct EventsQuery {
    #[serde(default)]
    after_seq: i64,
}

/// A run's history (requests, reports, status changes from its hooks), oldest first.
/// Never terminal output.
async fn run_events(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(run_id): Path<String>,
    Query(query): Query<EventsQuery>,
) -> Result<Json<Vec<serde_json::Value>>, Response> {
    let events = db_blocking(&state, move |db| {
        if visible_run(db, &auth_user, &run_id)
            .map_err(failed)?
            .is_none()
        {
            return Err(refused(StatusCode::NOT_FOUND, "Agent run not found"));
        }
        let level = auth_user.access.as_ref().map(|access| access.content);
        Ok(agent_runs::list_events(db, &run_id, query.after_seq, 500)
            .map_err(failed)?
            .into_iter()
            .map(|event| shown_event(event, level))
            .collect())
    })
    .await
    .map_err(IntoResponse::into_response)?;
    Ok(Json(events))
}

/// Why an answer or a start was refused: the HTTP status and the reason.
pub(crate) type Refusal = (StatusCode, String);

fn refused(status: StatusCode, reason: impl Into<String>) -> Refusal {
    (status, reason.into())
}

fn failed(error: impl std::fmt::Display) -> Refusal {
    tracing::warn!("agent runs: {}", error);
    refused(StatusCode::INTERNAL_SERVER_ERROR, "Internal error")
}

fn refuse(auth_user: &AuthUser, state: &AppState, action: &str, target: &str, reason: &str) -> Refusal {
    auth_user.audit(&state.db, action, target, reason);
    refused(StatusCode::FORBIDDEN, reason)
}

async fn refuse_async(
    auth_user: &AuthUser,
    state: &AppState,
    action: &str,
    target: &str,
    reason: &str,
) -> Refusal {
    audit_async(state, auth_user, action, target, reason).await;
    refused(StatusCode::FORBIDDEN, reason)
}

/// Answers a run's open request as `auth_user` (a person, a token, or a bridge acting
/// with its integration's access): approvals need runs:approve, other answers
/// runs:answer; the hourly limit and the audit apply. The node types the answer; the
/// run's next update says whether the agent took it.
pub(crate) async fn answer_as(
    state: &AppState,
    auth_user: &AuthUser,
    run_id: &str,
    answer: AgentAnswer,
) -> Result<AgentRunInfo, Refusal> {
    use crate::machine_manager::AnswerError;
    // Approvals and answers are separate scopes: saying yes to a command is another thing
    let auth_clone = auth_user.clone();
    let rid = run_id.to_string();
    let req_id = answer.request_id.clone();
    let kind = db_blocking(state, move |db| {
        let Some(run) = visible_run(db, &auth_clone, &rid).map_err(failed)? else {
            return Err(refused(StatusCode::NOT_FOUND, "Agent run not found"));
        };
        Ok(agent_runs::open_request(db, &run.id)
            .map_err(failed)?
            .filter(|request| request.id == req_id)
            .map(|request| request.kind))
    })
    .await?;
    let action = if kind == Some(AgentRequestKind::Approval) { "approve" } else { "answer" };
    let scope = if action == "approve" { TokenScope::RunsApprove } else { TokenScope::RunsAnswer };
    if !auth_user.allows(scope) {
        let reason = format!("This token can't {action}; it needs {}", scope.as_str());
        return Err(refuse_async(auth_user, state, action, run_id, &reason).await);
    }
    let limit = auth_user.access.as_ref().and_then(|access| access.max_answers_per_hour);
    if over_limit_async(state, auth_user, &["answer", "approve"], limit).await {
        audit_async(state, auth_user, action, run_id, "hourly limit reached").await;
        return Err(refused(StatusCode::TOO_MANY_REQUESTS, "This token reached its hourly limit of answers"));
    }
    let level = auth_user.access.as_ref().map(|access| access.content);
    let result = state
        .manager
        .answer_agent_run(&auth_user.user_id, run_id, answer)
        .await;
    audit_async(
        state,
        auth_user,
        action,
        run_id,
        match &result {
            Ok(_) => "ok",
            Err(AnswerError::Conflict(reason) | AnswerError::BadRequest(reason) | AnswerError::Unavailable(reason)) => reason,
            Err(AnswerError::NotFound) => "not found",
            Err(AnswerError::Internal) => "failed",
        },
    )
    .await;
    match result {
        Ok(run) => Ok(shown_run(run, level)),
        Err(AnswerError::NotFound) => Err(refused(StatusCode::NOT_FOUND, "Agent run not found")),
        Err(AnswerError::Conflict(reason)) => Err(refused(StatusCode::CONFLICT, reason)),
        Err(AnswerError::BadRequest(reason)) => Err(refused(StatusCode::BAD_REQUEST, reason)),
        Err(AnswerError::Unavailable(reason)) => Err(refused(StatusCode::SERVICE_UNAVAILABLE, reason)),
        Err(AnswerError::Internal) => Err(failed("answer failed")),
    }
}

/// Answer the run's open request: the node types it into the terminal. 202 means it was
/// sent, not that the agent took it; the run's next update says that.
async fn answer_run(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(run_id): Path<String>,
    Json(answer): Json<AgentAnswer>,
) -> Result<(StatusCode, Json<AgentRunInfo>), Response> {
    answer_as(&state, &auth_user, &run_id, answer)
        .await
        .map(|run| (StatusCode::ACCEPTED, Json(run)))
        .map_err(IntoResponse::into_response)
}

fn answer_refusal(error: crate::machine_manager::AnswerError) -> Refusal {
    use crate::machine_manager::AnswerError;
    match error {
        AnswerError::NotFound => refused(StatusCode::NOT_FOUND, "Agent run not found"),
        AnswerError::Conflict(reason) => refused(StatusCode::CONFLICT, reason),
        AnswerError::BadRequest(reason) => refused(StatusCode::BAD_REQUEST, reason),
        AnswerError::Unavailable(reason) => refused(StatusCode::SERVICE_UNAVAILABLE, reason),
        AnswerError::Internal => failed("agent run failed"),
    }
}

#[derive(Deserialize)]
pub(crate) struct ConversationQuery {
    pub after: Option<String>,
    pub limit: Option<u32>,
}

/// A run's conversation as `auth_user` reads it: a scoped caller (a token, a bridge)
/// only at the `conversation` content level. Read from the agent's session file each
/// time; the hub doesn't keep it.
pub(crate) async fn conversation_as(
    state: &AppState,
    auth_user: &AuthUser,
    run_id: &str,
    query: ConversationQuery,
) -> Result<offdesk_protocol::AgentConversation, Refusal> {
    let auth_clone = auth_user.clone();
    let rid = run_id.to_string();
    db_blocking(state, move |db| {
        if visible_run(db, &auth_clone, &rid)
            .map_err(failed)?
            .is_none()
        {
            return Err(refused(StatusCode::NOT_FOUND, "Agent run not found"));
        }
        Ok(())
    })
    .await?;
    if auth_user
        .access
        .as_ref()
        .is_some_and(|access| access.content < ContentLevel::Conversation)
    {
        return Err(refused(
            StatusCode::FORBIDDEN,
            "This token can't see conversations; its content level isn't conversation",
        ));
    }
    state
        .manager
        .agent_run_conversation(
            &auth_user.user_id,
            run_id,
            query.after,
            query.limit.unwrap_or(100),
        )
        .await
        .map_err(answer_refusal)
}

#[derive(Deserialize)]
pub(crate) struct SessionsQuery {
    pub days: Option<u32>,
    pub limit: Option<u32>,
}

/// A scoped caller (a token, a bridge) reaches a machine's own sessions only if it may
/// reach the machine and see conversations: their titles are what the person said.
async fn may_see_sessions(
    state: &AppState,
    auth_user: &AuthUser,
    machine_id: &str,
) -> Result<(), Refusal> {
    if auth_user.access.is_none() {
        return Ok(());
    }
    if !may_reach_machine_async(state, auth_user, machine_id).await {
        return Err(refused(StatusCode::NOT_FOUND, "Machine not found"));
    }
    if auth_user
        .access
        .as_ref()
        .is_some_and(|access| access.content < ContentLevel::Conversation)
    {
        return Err(refused(
            StatusCode::FORBIDDEN,
            "This token can't see conversations; its content level isn't conversation",
        ));
    }
    Ok(())
}

/// The person's own recent Claude Code and Codex sessions on a machine that no Offdesk
/// terminal runs, newest first (`LocalSession`). Read from the session files each time.
pub(crate) async fn sessions_as(
    state: &AppState,
    auth_user: &AuthUser,
    machine_id: &str,
    query: SessionsQuery,
) -> Result<Vec<offdesk_protocol::LocalSession>, Refusal> {
    may_see_sessions(state, auth_user, machine_id).await?;
    state
        .manager
        .local_sessions(
            &auth_user.user_id,
            machine_id,
            query.days.unwrap_or(7),
            query.limit.unwrap_or(50),
        )
        .await
        .map_err(answer_refusal)
}

/// One of those sessions' conversation, as `conversation_as` reads a run's.
pub(crate) async fn session_conversation_as(
    state: &AppState,
    auth_user: &AuthUser,
    machine_id: &str,
    agent: offdesk_protocol::RunAgent,
    session_id: &str,
    query: ConversationQuery,
) -> Result<offdesk_protocol::AgentConversation, Refusal> {
    may_see_sessions(state, auth_user, machine_id).await?;
    state
        .manager
        .local_session_conversation(
            &auth_user.user_id,
            machine_id,
            agent,
            session_id,
            query.after,
            None,
            query.limit.unwrap_or(100),
        )
        .await
        .map_err(answer_refusal)
}

async fn machine_sessions(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Query(query): Query<SessionsQuery>,
) -> Result<Json<Vec<offdesk_protocol::LocalSession>>, Response> {
    sessions_as(&state, &auth_user, &machine_id, query)
        .await
        .map(Json)
        .map_err(IntoResponse::into_response)
}

pub(crate) fn session_agent(name: &str) -> Option<offdesk_protocol::RunAgent> {
    match name {
        "claude" => Some(offdesk_protocol::RunAgent::Claude),
        "codex" => Some(offdesk_protocol::RunAgent::Codex),
        _ => None,
    }
}

async fn machine_session_conversation(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, agent, session_id)): Path<(String, String, String)>,
    Query(query): Query<ConversationQuery>,
) -> Result<Json<offdesk_protocol::AgentConversation>, Response> {
    let Some(agent) = session_agent(&agent) else {
        return Err(refused(StatusCode::NOT_FOUND, "Session not found").into_response());
    };
    session_conversation_as(&state, &auth_user, &machine_id, agent, &session_id, query)
        .await
        .map(Json)
        .map_err(IntoResponse::into_response)
}

async fn run_conversation(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(run_id): Path<String>,
    Query(query): Query<ConversationQuery>,
) -> Result<Json<offdesk_protocol::AgentConversation>, Response> {
    conversation_as(&state, &auth_user, &run_id, query)
        .await
        .map(Json)
        .map_err(IntoResponse::into_response)
}

/// Sends a run's agent a message as `auth_user`: runs:message, within the hourly limit
/// of answers, audited. The node types it into the terminal with Enter.
pub(crate) async fn message_as(
    state: &AppState,
    auth_user: &AuthUser,
    run_id: &str,
    message: offdesk_protocol::AgentRunMessage,
) -> Result<AgentRunInfo, Refusal> {
    let auth_clone = auth_user.clone();
    let rid = run_id.to_string();
    db_blocking(state, move |db| {
        if visible_run(db, &auth_clone, &rid)
            .map_err(failed)?
            .is_none()
        {
            return Err(refused(StatusCode::NOT_FOUND, "Agent run not found"));
        }
        Ok(())
    })
    .await?;
    if !auth_user.allows(TokenScope::RunsMessage) {
        return Err(refuse_async(
            auth_user,
            state,
            "message",
            run_id,
            "This token can't send messages; it needs runs:message",
        )
        .await);
    }
    let limit = auth_user
        .access
        .as_ref()
        .and_then(|access| access.max_answers_per_hour);
    if over_limit_async(state, auth_user, &["answer", "approve", "message"], limit).await {
        audit_async(state, auth_user, "message", run_id, "hourly limit reached").await;
        return Err(refused(
            StatusCode::TOO_MANY_REQUESTS,
            "This token reached its hourly limit of answers",
        ));
    }
    let level = auth_user.access.as_ref().map(|access| access.content);
    let result = state
        .manager
        .message_agent_run(&auth_user.user_id, run_id, message)
        .await;
    audit_async(
        state,
        auth_user,
        "message",
        run_id,
        match &result {
            Ok(_) => "ok",
            Err(
                crate::machine_manager::AnswerError::Conflict(reason)
                | crate::machine_manager::AnswerError::BadRequest(reason)
                | crate::machine_manager::AnswerError::Unavailable(reason),
            ) => reason,
            Err(crate::machine_manager::AnswerError::NotFound) => "not found",
            Err(crate::machine_manager::AnswerError::Internal) => "failed",
        },
    )
    .await;
    result
        .map(|run| shown_run(run, level))
        .map_err(answer_refusal)
}

/// Send the run's agent a message: 202 means it was typed in, not that the agent took it.
async fn message_run(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(run_id): Path<String>,
    Json(message): Json<offdesk_protocol::AgentRunMessage>,
) -> Result<(StatusCode, Json<AgentRunInfo>), Response> {
    message_as(&state, &auth_user, &run_id, message)
        .await
        .map(|run| (StatusCode::ACCEPTED, Json(run)))
        .map_err(IntoResponse::into_response)
}

/// Starts an agent as `auth_user`: a scoped caller only on its machines, with its
/// agents, in its folders and within its hourly limit; the caller's device must hold
/// the machine's control lease. Audited for tokens and bridges.
pub(crate) async fn start_as(
    state: &AppState,
    auth_user: &AuthUser,
    start: StartAgentRun,
) -> Result<StartedAgentRun, Refusal> {
    use crate::machine_manager::StartError;
    let user_id = auth_user.user_id.clone();
    let machine_id = start.machine_id.clone();
    if !state
        .manager
        .user_can_access_machine(&user_id, &machine_id)
        .await
    {
        return Err(refused(StatusCode::NOT_FOUND, "Machine not found"));
    }
    crate::routes::terminals::ensure_machine_row(state, &user_id, &machine_id).await?;
    // A scoped token: its machines, agents and folders, and its hourly limit
    let mut allowed_dirs = None;
    if let Some(access) = &auth_user.access {
        if !may_reach_machine_async(state, auth_user, &machine_id).await {
            return Err(refuse_async(auth_user, state, "start", &machine_id, "This token can't reach that machine").await);
        }
        if !access.allows_agent(start.agent) {
            return Err(refuse_async(auth_user, state, "start", &machine_id, "This token can't start that agent").await);
        }
        // `~` is the machine's home there: a folder given in full matches one given with ~
        let home = state
            .manager
            .machine_info_for_user(&user_id, &machine_id)
            .await
            .map(|info| info.home_dir)
            .unwrap_or_default();
        if !access.allows_dir_at(start.cwd.trim(), &home) {
            return Err(refuse_async(auth_user, state, "start", &machine_id, "That folder isn't one this token may start in").await);
        }
        if over_limit_async(state, auth_user, &["start"], access.max_starts_per_hour).await {
            audit_async(state, auth_user, "start", &machine_id, "hourly limit reached").await;
            return Err(refused(StatusCode::TOO_MANY_REQUESTS, "This token reached its hourly limit of starts"));
        }
        allowed_dirs = access.dirs.clone();
    }
    // Checked before anything starts, so a bad Space never leaves a stray terminal
    let space_id = start.space_id.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    if let Some(space_id) = &space_id {
        let uid = user_id.clone();
        let sid = space_id.clone();
        let belongs = db_blocking(state, move |conn| {
            Ok(crate::db::spaces::space_belongs_to_user(conn, &uid, &sid).unwrap_or(false))
        })
        .await
        .unwrap_or(false);
        if !belongs {
            return Err(refused(StatusCode::NOT_FOUND, "Space not found"));
        }
    }
    let controller = state.manager.get_controller(&user_id, &machine_id);
    if !crate::routes::terminals::control_action_allowed(
        controller.as_deref(),
        start.device_id.as_deref(),
    ) {
        return Err(refused(StatusCode::FORBIDDEN, "Take control of the machine first"));
    }
    let opened_by = crate::routes::terminals::opener_for(auth_user, None);
    let result = state
        .manager
        .start_agent_run(&user_id, start, opened_by, allowed_dirs)
        .await;
    let outcome = match &result {
        Ok((run, _)) => format!("ok: run {}", run.id),
        Err(StartError::BadRequest(reason) | StartError::Unavailable(reason) | StartError::Machine(reason)) => reason.clone(),
        Err(StartError::Internal) => "failed".to_string(),
    };
    let target = outcome.strip_prefix("ok: run ").unwrap_or(&machine_id).to_string();
    audit_async(state, auth_user, "start", &target, if outcome.starts_with("ok") { "ok" } else { &outcome }).await;
    let (run, terminal) = match result {
        Ok(started) => started,
        Err(StartError::BadRequest(reason)) => return Err(refused(StatusCode::BAD_REQUEST, reason)),
        Err(StartError::Unavailable(reason)) => return Err(refused(StatusCode::SERVICE_UNAVAILABLE, reason)),
        Err(StartError::Machine(reason)) => return Err(refused(StatusCode::BAD_GATEWAY, reason)),
        Err(StartError::Internal) => return Err(failed("start failed")),
    };

    // Like any new terminal, it gets its own tab
    let group_id = crate::routes::terminals::auto_create_workspace_group_in_space(
        state,
        &user_id,
        &machine_id,
        &terminal.cwd,
        space_id.as_deref(),
    )
    .await?;
    let terminal = state
        .manager
        .set_terminal_workspace_group(&user_id, &machine_id, &terminal.id, Some(group_id))
        .await
        .map_err(failed)?;

    let manager = state.manager.clone();
    let run_id = run.id.clone();
    tokio::spawn(async move {
        tokio::time::sleep(crate::machine_manager::START_TIMEOUT).await;
        manager.expire_start(&user_id, &run_id);
    });
    let level = auth_user.access.as_ref().map(|access| access.content);
    Ok(StartedAgentRun { run: shown_run(run, level), terminal })
}

/// Start a coding agent (claude or codex) in a new terminal with its first message. The
/// hub builds the command from the fields; there's no way to pass a command line, nor
/// to skip the agent's permission prompts. 201: the run is Starting until the agent
/// shows up in the terminal, and an Error if it hasn't within a minute.
/// 支线对话 (`POST /api/side-chats`): starts an agent as a branch of the conversation in
/// `fork_of`. Its own route so an app talking to an older hub, which would quietly drop
/// `fork_of` and start without the context, gets a 404 and seeds one instead.
async fn start_side_chat(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(start): Json<StartAgentRun>,
) -> Result<(StatusCode, Json<StartedAgentRun>), Response> {
    if start.fork_of.as_deref().map(str::trim).is_none_or(str::is_empty) {
        return Err(refused(StatusCode::BAD_REQUEST, "Name the conversation to branch from").into_response());
    }
    if start.bot || start.manager || start.worktree {
        return Err(refused(StatusCode::BAD_REQUEST, "A side chat is a plain conversation").into_response());
    }
    let parent = start.fork_of.as_deref().unwrap_or_default().trim().to_string();
    {
        let st = state.clone();
        let uid = auth_user.user_id.clone();
        let p = parent.clone();
        tokio::task::spawn_blocking(move || super::side_chats::check_room(&st, &uid, &p))
            .await
            .map_err(|e| failed(e).into_response())?
            .map_err(IntoResponse::into_response)?;
    }
    let started = start_as(&state, &auth_user, start)
        .await
        .map_err(IntoResponse::into_response)?;
    // Recorded under its conversation, so every device nests it and tracks its state
    {
        let st = state.clone();
        let uid = auth_user.user_id.clone();
        let tid = started.terminal.id.clone();
        tokio::task::spawn_blocking(move || super::side_chats::record(&st, &uid, &tid, &parent))
            .await
            .map_err(|e| failed(e).into_response())?
            .map_err(IntoResponse::into_response)?;
    }
    Ok((StatusCode::CREATED, Json(started)))
}

async fn start_run(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: axum::http::HeaderMap,
    Json(mut start): Json<StartAgentRun>,
) -> Result<(StatusCode, Json<StartedAgentRun>), Response> {
    // A request from inside a Bot's terminal (the CLI sends its terminal id) may start a
    // worker only as the manager of its Space: into that Space, as a Bot, never a manager.
    if let Some(terminal_id) = headers
        .get(crate::db::terminal_bots::TERMINAL_ID_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_string)
    {
        let uid = auth_user.user_id.clone();
        let requested_space = start.space_id.clone();
        let space = db_blocking(&state, move |conn| {
            let actor = crate::db::terminal_bots::resolve_actor(conn, &uid, Some(&terminal_id))
                .map_err(|e| refused(StatusCode::BAD_REQUEST, e.to_string()))?;
            let crate::db::terminal_bots::Actor::Bot(bot_id) = actor else {
                return Err(refused(
                    StatusCode::FORBIDDEN,
                    "Only a Bot terminal can start agents this way",
                ));
            };
            crate::db::terminal_bots::check_spawn_actor(
                conn,
                &uid,
                &bot_id,
                requested_space.as_deref(),
            )
            .map_err(|e| refused(StatusCode::FORBIDDEN, e.to_string()))
        })
        .await
        .map_err(IntoResponse::into_response)?;
        if start.manager {
            return Err(refused(StatusCode::FORBIDDEN, "A Bot can't start a manager").into_response());
        }
        start.bot = true;
        start.space_id = space;
    }
    start_as(&state, &auth_user, start)
        .await
        .map(|started| (StatusCode::CREATED, Json(started)))
        .map_err(IntoResponse::into_response)
}

/// The coding agents a machine found installed, for choosing what to start. Empty when
/// its node doesn't report them yet.
async fn machine_agents(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
) -> Result<Json<Vec<InstalledAgent>>, Response> {
    if !state
        .manager
        .user_can_access_machine(&auth_user.user_id, &machine_id)
        .await
        || !may_reach_machine_async(&state, &auth_user, &machine_id).await
    {
        return Err((StatusCode::NOT_FOUND, "Machine not found").into_response());
    }
    Ok(Json(
        state
            .manager
            .installed_agents(&machine_id)
            .await
            .unwrap_or_default(),
    ))
}

/// Asks a machine to look again, after someone installed an agent. The new list arrives
/// a few seconds later on `GET /api/machines/{id}/agents`.
async fn refresh_machine_agents(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
) -> Response {
    if !state
        .manager
        .user_can_access_machine(&auth_user.user_id, &machine_id)
        .await
        || !may_reach_machine_async(&state, &auth_user, &machine_id).await
    {
        return (StatusCode::NOT_FOUND, "Machine not found").into_response();
    }
    match state.manager.send_to_machine(&machine_id, HubToMachine::ProbeAgents).await {
        Ok(()) => StatusCode::ACCEPTED.into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "Machine not found").into_response(),
    }
}

/// Remotely updates an installed LLM CLI (`claude`, `codex`, or `antigravity`) on a machine.
async fn upgrade_machine_agent_cli(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, agent_str)): Path<(String, String)>,
) -> Response {
    if !state
        .manager
        .user_can_access_machine(&auth_user.user_id, &machine_id)
        .await
        || !may_reach_machine_async(&state, &auth_user, &machine_id).await
    {
        return (StatusCode::NOT_FOUND, "Machine not found").into_response();
    }
    let agent = match agent_str.trim().to_lowercase().as_str() {
        "claude" => offdesk_protocol::RunAgent::Claude,
        "codex" => offdesk_protocol::RunAgent::Codex,
        "antigravity" | "agy" => offdesk_protocol::RunAgent::Antigravity,
        _ => return (StatusCode::BAD_REQUEST, "Unknown agent CLI").into_response(),
    };
    let request_id = uuid::Uuid::new_v4().to_string();
    match state
        .manager
        .send_to_machine(&machine_id, HubToMachine::UpgradeAgentCli { request_id: request_id.clone(), agent })
        .await
    {
        Ok(()) => (
            StatusCode::ACCEPTED,
            Json(serde_json::json!({ "ok": true, "request_id": request_id, "agent": agent })),
        )
            .into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "Machine not found").into_response(),
    }
}

/// Aggregated remaining LLM usage across all machines owned by the caller.
async fn list_machines_usage(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Json<Vec<offdesk_protocol::MachineModelUsageSnapshot>> {
    let snapshots = state
        .manager
        .model_usage_snapshots_for_user(&auth_user.user_id)
        .await;
    let filtered = match &auth_user.access {
        Some(access) => {
            let known = state
                .manager
                .list_known_machines_for_user(&auth_user.user_id)
                .await;
            let prod_map: std::collections::HashMap<String, bool> =
                known.into_iter().map(|m| (m.id, m.production)).collect();
            snapshots
                .into_iter()
                .filter(|s| {
                    let prod = prod_map.get(&s.machine_id).copied().unwrap_or(false);
                    access.allows_machine(&s.machine_id, prod)
                })
                .collect()
        }
        None => snapshots,
    };
    Json(filtered)
}

/// Asks a single machine to re-collect its remaining LLM usage immediately.
async fn refresh_machine_usage(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
) -> Response {
    if !state
        .manager
        .user_can_access_machine(&auth_user.user_id, &machine_id)
        .await
        || !may_reach_machine_async(&state, &auth_user, &machine_id).await
    {
        return (StatusCode::NOT_FOUND, "Machine not found").into_response();
    }
    match state
        .manager
        .send_to_machine(&machine_id, HubToMachine::ProbeModelUsage)
        .await
    {
        Ok(()) => StatusCode::ACCEPTED.into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "Machine not found").into_response(),
    }
}

/// Asks every online machine owned by the caller to re-collect its remaining LLM usage.
async fn refresh_all_machines_usage(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> StatusCode {
    let machines = state
        .manager
        .list_machines_for_user(&auth_user.user_id)
        .await;
    for m in machines {
        if let Some(access) = &auth_user.access {
            if !access.allows_machine(&m.id, m.production) {
                continue;
            }
        }
        let _ = state
            .manager
            .send_to_machine(&m.id, HubToMachine::ProbeModelUsage)
            .await;
    }
    StatusCode::ACCEPTED
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/agent-runs", get(list_runs).post(start_run))
        .route("/api/side-chats", post(start_side_chat))
        .route("/api/machines/{machine_id}/agents", get(machine_agents))
        .route("/api/machines/{machine_id}/agents/refresh", post(refresh_machine_agents))
        .route(
            "/api/machines/{machine_id}/agents/{agent}/upgrade",
            post(upgrade_machine_agent_cli),
        )
        .route("/api/machines/usage", get(list_machines_usage))
        .route("/api/machines/usage/refresh", post(refresh_all_machines_usage))
        .route("/api/machines/{machine_id}/usage/refresh", post(refresh_machine_usage))
        .route("/api/agent-runs/{run_id}", get(get_run))
        .route("/api/agent-runs/{run_id}/events", get(run_events))
        .route("/api/agent-runs/{run_id}/answer", post(answer_run))
        .route("/api/agent-runs/{run_id}/messages", get(run_conversation))
        .route("/api/agent-runs/{run_id}/message", post(message_run))
        .route("/api/machines/{machine_id}/sessions", get(machine_sessions))
        .route(
            "/api/machines/{machine_id}/sessions/{agent}/{session_id}/messages",
            get(machine_session_conversation),
        )
        .merge(files::router())
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::body::{to_bytes, Body};
    use axum::http::{header, Request};
    use offdesk_protocol::{AgentRunStatus, RunAgent};
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::Value;
    use tower::ServiceExt;

    use super::*;
    use crate::attach_router::HubRouter;
    use crate::auth::sign_jwt;
    use crate::machine_manager::MachineManager;

    fn test_state() -> AppState {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        for (user, machine) in [("user-a", "machine-a"), ("user-b", "machine-b")] {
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

    async fn get_json(state: &AppState, user: &str, uri: &str) -> (StatusCode, Value) {
        let token = sign_jwt(user, &state.jwt_secret);
        let response = router()
            .with_state(state.clone())
            .oneshot(
                Request::builder()
                    .uri(uri)
                    .header(header::AUTHORIZATION, format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    async fn post_json(state: &AppState, user: &str, uri: &str, body: Value) -> (StatusCode, String) {
        let token = sign_jwt(user, &state.jwt_secret);
        let response = router()
            .with_state(state.clone())
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(uri)
                    .header(header::AUTHORIZATION, format!("Bearer {token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, String::from_utf8_lossy(&bytes).into_owned())
    }

    #[tokio::test]
    async fn starting_needs_the_machine_and_its_control() {
        let state = test_state();
        let machine = offdesk_protocol::MachineInfo {
            id: "machine-a".into(),
            name: "machine-a".into(),
            os: "linux".into(),
            home_dir: "/tmp".into(),
            production: false,
        };
        let (_, _commands) = state
            .manager
            .register_machine_with_capabilities(
                machine,
                Some("user-a".into()),
                vec![offdesk_protocol::AGENT_START_CAPABILITY.into()],
            )
            .await;
        let body = |device: &str, prompt: &str| {
            serde_json::json!({ "machine_id": "machine-a", "agent": "claude", "cwd": "/tmp", "prompt": prompt, "device_id": device })
        };
        let (status, _) = post_json(&state, "user-b", "/api/agent-runs", body("phone", "Hi")).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = post_json(&state, "user-a", "/api/agent-runs", body("phone", "Hi")).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        state.manager.request_control("user-a", "machine-a", "phone");
        let (status, reason) =
            post_json(&state, "user-a", "/api/agent-runs", body("phone", "-p hi")).await;
        assert_eq!((status, reason.as_str()), (StatusCode::BAD_REQUEST, "The prompt can't start with '-'"));
        // There's no field for a command, nor one to skip permissions
        let mut sneaky = body("phone", "Hi");
        sneaky["permission_mode"] = "bypass_permissions".into();
        let (status, _) = post_json(&state, "user-a", "/api/agent-runs", sneaky).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

        // A side chat names the conversation it branches from, which runs on that machine,
        // and the machine has to be able to fork
        let (status, _) = post_json(&state, "user-a", "/api/side-chats", body("phone", "Hi")).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let mut side = body("phone", "Hi");
        side["fork_of"] = "term-nowhere".into();
        let (status, reason) = post_json(&state, "user-a", "/api/side-chats", side.clone()).await;
        assert_eq!((status, reason.as_str()), (StatusCode::BAD_REQUEST, "That conversation isn't running on this machine"));
        side["bot"] = true.into();
        let (status, _) = post_json(&state, "user-a", "/api/side-chats", side).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let mut side = body("phone", "Hi");
        side["fork_of"] = "term-x".into();
        let (status, _) = post_json(&state, "user-b", "/api/side-chats", side).await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let (status, agents) = get_json(&state, "user-a", "/api/machines/machine-a/agents").await;
        assert_eq!((status, agents), (StatusCode::OK, serde_json::json!([])));
        let (status, _) = get_json(&state, "user-b", "/api/machines/machine-a/agents").await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn looking_for_agents_again_reaches_the_machine() {
        let state = test_state();
        let refresh = "/api/machines/machine-a/agents/refresh";
        let (status, _) = post_json(&state, "user-a", refresh, serde_json::json!({})).await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let machine = offdesk_protocol::MachineInfo {
            id: "machine-a".into(),
            name: "machine-a".into(),
            os: "linux".into(),
            home_dir: "/tmp".into(),
            production: false,
        };
        let (_, mut commands) = state
            .manager
            .register_machine_with_capabilities(machine, Some("user-a".into()), vec![])
            .await;
        let (status, _) = post_json(&state, "user-b", refresh, serde_json::json!({})).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = post_json(&state, "user-a", refresh, serde_json::json!({})).await;
        assert_eq!(status, StatusCode::ACCEPTED);
        assert!(matches!(commands.recv().await, Some(HubToMachine::ProbeAgents)));
    }

    /// A request through every route, as the hub serves them, with a raw bearer token.
    async fn call(state: &AppState, token: &str, method: &str, uri: &str, body: Option<Value>) -> (StatusCode, String) {
        let mut request = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"));
        if body.is_some() {
            request = request.header(header::CONTENT_TYPE, "application/json");
        }
        let response = crate::routes::router()
            .with_state(state.clone())
            .oneshot(request.body(body.map_or(Body::empty(), |b| Body::from(b.to_string()))).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, String::from_utf8_lossy(&bytes).into_owned())
    }

    fn token(state: &AppState, raw: &str, access: Option<offdesk_protocol::TokenAccess>) {
        let db = state.db.get().unwrap();
        crate::db::tokens::create_scoped_api_token(
            &db,
            raw,
            "user-a",
            raw,
            &crate::auth::hash_token(raw),
            None,
            access.as_ref(),
        )
        .unwrap();
    }

    #[tokio::test]
    async fn scoped_tokens_reach_only_agent_runs_within_their_limits() {
        use offdesk_protocol::{AgentRequestKind, ContentLevel, TokenAccess, TokenScope};
        let state = test_state();
        let (waiting, approval, on_production) = {
            let db = state.db.get().unwrap();
            crate::db::machines::ensure_machine_for_user(&db, "machine-p", "user-a", "prod", Some("linux"), Some("/tmp")).unwrap();
            crate::db::machines::set_machine_production(&db, "machine-p", true).unwrap();
            let run = |machine: &str, terminal: &str| {
                agent_runs::insert(&db, machine, terminal, RunAgent::Claude, "/w", AgentRunStatus::Working).unwrap()
            };
            let waiting = run("machine-a", "t1");
            agent_runs::insert_request(&db, &waiting.id, AgentRequestKind::Question, Some("Which plan?"), &[], "hooks").unwrap();
            let approval = run("machine-a", "t2");
            agent_runs::insert_request(&db, &approval.id, AgentRequestKind::Approval, Some("Bash: psql $PROD"), &[], "hooks").unwrap();
            (waiting, approval, run("machine-p", "t3"))
        };
        let machine = offdesk_protocol::MachineInfo {
            id: "machine-a".into(),
            name: "machine-a".into(),
            os: "linux".into(),
            home_dir: "/tmp".into(),
            production: false,
        };
        let (_, _commands) = state
            .manager
            .register_machine_with_capabilities(machine, Some("user-a".into()), vec![offdesk_protocol::AGENT_START_CAPABILITY.into()])
            .await;
        token(&state, "odk_full", None);
        token(&state, "odk_read", Some(TokenAccess { scopes: vec![TokenScope::RunsRead], ..Default::default() }));
        token(
            &state,
            "odk_answer",
            Some(TokenAccess { scopes: vec![TokenScope::RunsAnswer], content: ContentLevel::Requests, ..Default::default() }),
        );
        token(
            &state,
            "odk_start",
            Some(TokenAccess {
                scopes: vec![TokenScope::RunsStart],
                dirs: Some(vec!["/w/allowed".into()]),
                agents: Some(vec![RunAgent::Claude]),
                ..Default::default()
            }),
        );

        // Terminals, input, machines' settings, tokens and files are closed to runs:read
        for (method, uri) in [
            ("GET", "/api/machines/machine-a/terminals"),
            ("POST", "/api/machines/machine-a/terminals"),
            ("DELETE", "/api/machines/machine-a/terminals/t1"),
            ("GET", "/api/machines/machine-a/fs/list?path=/"),
            ("PUT", "/api/machines/machine-a/fs/write"),
            ("GET", "/api/auth/api-tokens"),
            ("POST", "/api/auth/api-tokens"),
            ("POST", &format!("/api/agent-runs/{}/answer", waiting.id)),
            ("POST", "/api/agent-runs"),
            ("POST", &format!("/api/agent-runs/{}/files/begin", waiting.id)),
        ] {
            let body = (method == "POST").then(|| serde_json::json!({}));
            let (status, _) = call(&state, "odk_read", method, uri, body).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{method} {uri}");
        }
        // Files for the agent take runs:message, and 100 MB at most
        token(&state, "odk_message", Some(TokenAccess { scopes: vec![TokenScope::RunsMessage], ..Default::default() }));
        let files = format!("/api/agent-runs/{}/files/begin", waiting.id);
        let too_big = serde_json::json!({ "name": "a.mov", "size": 100 * 1024 * 1024 + 1 });
        let (status, _) = call(&state, "odk_message", "POST", &files, Some(too_big)).await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
        let small = serde_json::json!({ "name": "a.png", "size": 3 });
        let (status, body) = call(&state, "odk_message", "POST", &files, Some(small)).await;
        assert_eq!((status, body.as_str()), (StatusCode::SERVICE_UNAVAILABLE, "Update Offdesk on that machine to attach files from here"));
        let chunk = serde_json::json!({ "upload_id": "nope", "index": 0, "data": "" });
        let (status, _) = call(&state, "odk_message", "POST", &format!("/api/agent-runs/{}/files/chunk", waiting.id), Some(chunk)).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        // ...and so are the WebSockets and the beacon, which take full access only
        assert!(crate::auth::verify_bearer_token("odk_read", &state.db, &state.jwt_secret).is_err());
        assert!(crate::auth::verify_bearer_token("odk_full", &state.db, &state.jwt_secret).is_ok());
        // A full token works as before
        let (status, _) = call(&state, "odk_full", "GET", "/api/machines/machine-a/terminals", None).await;
        assert_ne!(status, StatusCode::FORBIDDEN);

        // runs:read sees runs off production machines, without what they ask
        let (status, body) = call(&state, "odk_read", "GET", "/api/agent-runs", None).await;
        assert_eq!(status, StatusCode::OK);
        let runs: Vec<AgentRunInfo> = serde_json::from_str(&body).unwrap();
        assert!(runs.iter().all(|run| run.id != on_production.id), "production machines are left out");
        let question = runs.iter().find(|run| run.id == waiting.id).unwrap();
        assert_eq!(question.request.as_ref().unwrap().prompt, None);
        let (status, _) = call(&state, "odk_read", "GET", &format!("/api/agent-runs/{}", on_production.id), None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        // At the requests level the question shows
        let (_, body) = call(&state, "odk_answer", "GET", &format!("/api/agent-runs/{}", waiting.id), None).await;
        assert!(body.contains("Which plan?"), "{body}");

        // runs:answer can't approve: that's runs:approve
        let request_id = |run: &str| {
            agent_runs::open_request(&state.db.get().unwrap(), run).unwrap().unwrap().id
        };
        let answer = serde_json::json!({ "request_id": request_id(&approval.id), "approve": true, "device_id": "d" });
        let (status, body) = call(&state, "odk_answer", "POST", &format!("/api/agent-runs/{}/answer", approval.id), Some(answer)).await;
        assert_eq!((status, body.as_str()), (StatusCode::FORBIDDEN, "This token can't approve; it needs runs:approve"));

        // runs:start stays in its folders and agents; `..` doesn't get out
        let start = |cwd: &str, agent: &str| {
            serde_json::json!({ "machine_id": "machine-a", "agent": agent, "cwd": cwd, "prompt": "Hi", "device_id": "d" })
        };
        for (cwd, agent, reason) in [
            ("/w/allowed/../secret", "claude", "That folder isn't one this token may start in"),
            ("/w/allowed-not", "claude", "That folder isn't one this token may start in"),
            ("relative/path", "claude", "That folder isn't one this token may start in"),
            ("/w/allowed/shop", "codex", "This token can't start that agent"),
        ] {
            let (status, body) = call(&state, "odk_start", "POST", "/api/agent-runs", Some(start(cwd, agent))).await;
            assert_eq!((status, body.as_str()), (StatusCode::FORBIDDEN, reason), "{cwd}");
        }

        // Every refusal is on record, newest first
        let (status, body) = call(&state, "odk_full", "GET", "/api/auth/api-tokens/audit", None).await;
        assert_eq!(status, StatusCode::OK);
        let audit: Vec<Value> = serde_json::from_str(&body).unwrap();
        assert_eq!(audit[0]["token_name"], "odk_start");
        assert_eq!(audit[0]["result"], "This token can't start that agent");
        assert!(audit.iter().any(|e| e["token_name"] == "odk_answer" && e["action"] == "approve"));
        assert!(audit.iter().any(|e| e["token_name"] == "odk_read" && e["action"] == "denied" && e["target"] == "GET /api/auth/api-tokens"));
        // A scoped token can't read the audit, nor make itself a broader token
        let (status, _) = call(&state, "odk_read", "GET", "/api/auth/api-tokens/audit", None).await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        // An hourly limit counts what the token did in the last hour
        token(
            &state,
            "odk_limited",
            Some(TokenAccess { scopes: vec![TokenScope::RunsAnswer], max_answers_per_hour: Some(1), ..Default::default() }),
        );
        crate::db::tokens::insert_audit(&state.db.get().unwrap(), "user-a", "odk_limited", "odk_limited", "answer", "earlier", "ok").unwrap();
        let answer = serde_json::json!({ "request_id": request_id(&waiting.id), "text": "Pro", "device_id": "d" });
        let (status, _) = call(&state, "odk_limited", "POST", &format!("/api/agent-runs/{}/answer", waiting.id), Some(answer)).await;
        assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);

        // Access stored by a newer hub that this one can't read allows nothing, never everything
        state
            .db
            .get()
            .unwrap()
            .execute("UPDATE api_tokens SET access = '{\"scopes\":[\"runs:everything\"]}' WHERE id = 'odk_read'", [])
            .unwrap();
        let (status, _) = call(&state, "odk_read", "GET", "/api/agent-runs", None).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert!(crate::auth::verify_bearer_token("odk_read", &state.db, &state.jwt_secret).is_err());
    }

    #[tokio::test]
    async fn a_machines_own_sessions_are_listed_and_read_at_the_conversation_level() {
        use offdesk_protocol::{
            AgentMessage, AgentMessageRole, ContentLevel, LocalSession, MachineToHub, TokenAccess,
            TokenScope,
        };
        let state = test_state();
        let machine = offdesk_protocol::MachineInfo {
            id: "machine-a".into(),
            name: "machine-a".into(),
            os: "macos".into(),
            home_dir: "/tmp".into(),
            production: false,
        };
        let (_, mut commands) = state
            .manager
            .register_machine_with_capabilities(
                machine,
                Some("user-a".into()),
                vec![offdesk_protocol::LOCAL_SESSIONS_CAPABILITY.into()],
            )
            .await;
        token(
            &state,
            "odk_notes",
            Some(TokenAccess {
                scopes: vec![TokenScope::RunsRead],
                content: ContentLevel::Notes,
                ..Default::default()
            }),
        );
        token(
            &state,
            "odk_chat",
            Some(TokenAccess {
                scopes: vec![TokenScope::RunsRead],
                content: ContentLevel::Conversation,
                ..Default::default()
            }),
        );
        let list = "/api/machines/machine-a/sessions?days=3";
        let (status, _) = call(&state, "odk_notes", "GET", list, None).await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        let reader = {
            let state = state.clone();
            tokio::spawn(async move { call(&state, "odk_chat", "GET", list, None).await })
        };
        let Some(HubToMachine::LocalSessions {
            request_id,
            since_ms,
            limit,
        }) = commands.recv().await
        else {
            panic!("the node is asked for its sessions");
        };
        let three_days = chrono::Utc::now().timestamp_millis() - since_ms;
        assert!((3 * 86_400_000 - 60_000..=3 * 86_400_000 + 60_000).contains(&three_days));
        assert_eq!(limit, 50);
        let session = LocalSession {
            agent: RunAgent::Codex,
            session_id: "01a1e949-c33c-7740-896d-873ba7421beb".into(),
            cwd: "/w/site".into(),
            title: "Why is CI red?".into(),
            updated_at_ms: 1,
            open_elsewhere: true,
        };
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::LocalSessionsResult {
                    request_id,
                    sessions: vec![session],
                },
            )
            .await;
        let (status, body) = reader.await.unwrap();
        assert_eq!(status, StatusCode::OK);
        let body: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(body[0]["title"], "Why is CI red?");
        assert_eq!(body[0]["open_elsewhere"], true);

        // One of them, read by its agent and id
        let read =
            "/api/machines/machine-a/sessions/codex/01a1e949-c33c-7740-896d-873ba7421beb/messages";
        let reader = {
            let state = state.clone();
            tokio::spawn(async move { call(&state, "odk_chat", "GET", read, None).await })
        };
        let Some(HubToMachine::LocalSessionTranscript {
            request_id,
            agent,
            session_id,
            ..
        }) = commands.recv().await
        else {
            panic!("the node is asked for the session");
        };
        assert_eq!(
            (agent, session_id.as_str()),
            (RunAgent::Codex, "01a1e949-c33c-7740-896d-873ba7421beb")
        );
        let said = AgentMessage {
            id: "0:0".into(),
            role: AgentMessageRole::User,
            text: "Why is CI red?".into(),
            at_ms: None,
            tool_name: None,
            questions: None,
            plan: None,
        };
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentTranscriptResult {
                    request_id,
                    messages: vec![said],
                    found: true,
                    usage: None,
                    reset: false,
                    has_earlier: None,
                    swarm_members: vec![],
                    swarm_overview: None,
                },
            )
            .await;
        let (status, body) = reader.await.unwrap();
        assert_eq!(status, StatusCode::OK);
        let body: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(body["messages"][0]["text"], "Why is CI red?");
        // An agent that isn't one, or an id that isn't one, never reaches the node
        let (status, _) = call(
            &state,
            "odk_chat",
            "GET",
            "/api/machines/machine-a/sessions/vim/x/messages",
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = call(
            &state,
            "odk_chat",
            "GET",
            "/api/machines/machine-a/sessions/codex/a;b/messages",
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert!(commands.try_recv().is_err());
    }

    #[tokio::test]
    async fn conversations_are_read_and_messages_typed_within_the_token() {
        use offdesk_protocol::{
            AgentKey, AgentMessage, AgentMessageRole, AgentRequestKind, ContentLevel, MachineToHub,
            TokenAccess, TokenScope,
        };
        let state = test_state();
        let (idle, waiting) = {
            let db = state.db.get().unwrap();
            let idle = agent_runs::insert(
                &db,
                "machine-a",
                "t1",
                RunAgent::Claude,
                "/w",
                AgentRunStatus::Idle,
            )
            .unwrap();
            let waiting = agent_runs::insert(
                &db,
                "machine-a",
                "t2",
                RunAgent::Claude,
                "/w",
                AgentRunStatus::Working,
            )
            .unwrap();
            agent_runs::insert_request(
                &db,
                &waiting.id,
                AgentRequestKind::Question,
                Some("Which plan?"),
                &[],
                "hooks",
            )
            .unwrap();
            (idle, waiting)
        };
        let machine = offdesk_protocol::MachineInfo {
            id: "machine-a".into(),
            name: "machine-a".into(),
            os: "linux".into(),
            home_dir: "/tmp".into(),
            production: false,
        };
        let (_, mut commands) = state
            .manager
            .register_machine_with_capabilities(
                machine,
                Some("user-a".into()),
                vec![
                    offdesk_protocol::AGENT_KEYS_CAPABILITY.into(),
                    offdesk_protocol::AGENT_TRANSCRIPT_CAPABILITY.into(),
                ],
            )
            .await;
        token(
            &state,
            "odk_notes",
            Some(TokenAccess {
                scopes: vec![TokenScope::RunsRead],
                content: ContentLevel::Notes,
                ..Default::default()
            }),
        );
        token(
            &state,
            "odk_chat",
            Some(TokenAccess {
                scopes: vec![TokenScope::RunsRead, TokenScope::RunsMessage],
                content: ContentLevel::Conversation,
                ..Default::default()
            }),
        );
        let messages = format!("/api/agent-runs/{}/messages?limit=20", idle.id);
        let message = format!("/api/agent-runs/{}/message", idle.id);

        // Below the conversation level there's no conversation, and no messages without runs:message
        let (status, _) = call(&state, "odk_notes", "GET", &messages, None).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _) = call(
            &state,
            "odk_notes",
            "POST",
            &message,
            Some(serde_json::json!({ "text": "hi", "device_id": "d" })),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        // The node reads it from the agent's session file
        let reader = {
            let state = state.clone();
            let messages = messages.clone();
            tokio::spawn(async move { call(&state, "odk_chat", "GET", &messages, None).await })
        };
        let Some(HubToMachine::AgentTranscript {
            request_id,
            terminal_id,
            before: _,
            limit,
            after,
        }) = commands.recv().await
        else {
            panic!("the node is asked for the conversation");
        };
        assert_eq!((terminal_id.as_str(), limit, after), ("t1", 20, None));
        let said = AgentMessage {
            id: "0:0".into(),
            role: AgentMessageRole::Agent,
            text: "Done.".into(),
            at_ms: None,
            tool_name: None,
            questions: None,
            plan: None,
        };
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentTranscriptResult {
                    request_id,
                    messages: vec![said],
                    found: true,
                    usage: None,
                    reset: false,
                    has_earlier: None,
                    swarm_members: vec![],
                    swarm_overview: None,
                },
            )
            .await;
        let (status, body) = reader.await.unwrap();
        assert_eq!(status, StatusCode::OK, "{body}");
        let conversation: offdesk_protocol::AgentConversation =
            serde_json::from_str(&body).unwrap();
        assert!(conversation.found);
        assert_eq!(conversation.messages[0].text, "Done.");

        // A message needs the machine's control, is one line, and waits for no request
        let send = |text: &str| Some(serde_json::json!({ "text": text, "device_id": "d" }));
        let (status, _) = call(&state, "odk_chat", "POST", &message, send("hi")).await;
        assert_eq!(status, StatusCode::CONFLICT, "take control first");
        state.manager.request_control("user-a", "machine-a", "d");
        let (status, body) = call(
            &state,
            "odk_chat",
            "POST",
            &format!("/api/agent-runs/{}/message", waiting.id),
            send("hi"),
        )
        .await;
        assert_eq!(
            (status, body.as_str()),
            (
                StatusCode::CONFLICT,
                "It's waiting on a request; answer that first"
            )
        );
        let (status, _) = call(&state, "odk_chat", "POST", &message, send("   ")).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, body) = call(
            &state,
            "odk_chat",
            "POST",
            &message,
            send("Fix the test\n  then push"),
        )
        .await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
        let Some(HubToMachine::SendAgentKeys { terminal_id, keys }) = commands.recv().await else {
            panic!("the message is typed in");
        };
        assert_eq!(terminal_id, "t1");
        assert_eq!(
            keys,
            vec![
                AgentKey::Text("Fix the test then push".into()),
                AgentKey::Enter
            ]
        );
        // Its history has the message, its text only at the conversation level
        let (_, body) = call(
            &state,
            "odk_notes",
            "GET",
            &format!("/api/agent-runs/{}/events", idle.id),
            None,
        )
        .await;
        assert!(
            body.contains("\"message\"") && !body.contains("Fix the test"),
            "{body}"
        );
        let (_, body) = call(
            &state,
            "odk_chat",
            "GET",
            &format!("/api/agent-runs/{}/events", idle.id),
            None,
        )
        .await;
        assert!(body.contains("Fix the test then push"), "{body}");
    }

    #[tokio::test]
    async fn tokens_are_full_unless_made_narrow() {
        let state = test_state();
        let jwt = sign_jwt("user-a", &state.jwt_secret);
        let create = |body: Value| call(&state, &jwt, "POST", "/api/auth/api-tokens", Some(body));
        // As before: no access given, full access (the CLI's login)
        let (status, body) = create(serde_json::json!({ "name": "cli" })).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap()["access"], Value::Null);
        // Starting needs folders, and they can't climb out
        let (status, _) = create(serde_json::json!({ "name": "bot", "access": { "scopes": ["runs:start"] } })).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _) = create(serde_json::json!({ "name": "bot", "access": { "scopes": ["runs:start"], "dirs": ["/w/../etc"] } })).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _) = create(serde_json::json!({ "name": "bot", "access": { "scopes": ["runs:read", "runs:start"], "dirs": ["~/work"], "content": "requests" } })).await;
        assert_eq!(status, StatusCode::OK);
        let (_, body) = call(&state, &jwt, "GET", "/api/auth/api-tokens", None).await;
        let tokens: Vec<Value> = serde_json::from_str(&body).unwrap();
        let bot = tokens.iter().find(|t| t["name"] == "bot").unwrap();
        assert_eq!(bot["access"]["scopes"], serde_json::json!(["runs:read", "runs:start"]));
        assert_eq!(bot["access"]["content"], "requests");
        // A scope this hub doesn't know is refused, never read as full
        let (status, _) = create(serde_json::json!({ "name": "x", "access": { "scopes": ["runs:everything"] } })).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    }

    #[tokio::test]
    async fn runs_are_listed_for_their_machine_owner_and_filtered() {
        let state = test_state();
        let (working, done) = {
            let db = state.db.get().unwrap();
            let working = agent_runs::insert(
                &db,
                "machine-a",
                "t1",
                RunAgent::Claude,
                "/w",
                AgentRunStatus::Working,
            )
            .unwrap();
            let done = agent_runs::insert(
                &db,
                "machine-a",
                "t2",
                RunAgent::Codex,
                "/w",
                AgentRunStatus::Working,
            )
            .unwrap();
            agent_runs::set_status(&db, &done.id, AgentRunStatus::Done).unwrap();
            agent_runs::insert(
                &db,
                "machine-b",
                "t3",
                RunAgent::Claude,
                "/w",
                AgentRunStatus::Working,
            )
            .unwrap();
            (working, done)
        };

        let (status, all) = get_json(&state, "user-a", "/api/agent-runs").await;
        assert_eq!(status, StatusCode::OK);
        let ids: Vec<&str> = all
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, vec![done.id.as_str(), working.id.as_str()]);
        assert_eq!(all[0]["status"], "done");
        assert_eq!(all[1]["agent"], "claude");

        let (_, active) = get_json(&state, "user-a", "/api/agent-runs?active=true").await;
        assert_eq!(active.as_array().unwrap().len(), 1);
        let (_, other_machine) =
            get_json(&state, "user-a", "/api/agent-runs?machine=machine-b").await;
        assert_eq!(other_machine.as_array().unwrap().len(), 0);

        let (status, one) =
            get_json(&state, "user-a", &format!("/api/agent-runs/{}", working.id)).await;
        assert_eq!(
            (status, one["terminal_id"].as_str()),
            (StatusCode::OK, Some("t1"))
        );
        let (status, _) =
            get_json(&state, "user-b", &format!("/api/agent-runs/{}", working.id)).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn a_started_run_stamps_its_auto_group_with_the_given_space() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::spaces::create_space(&conn, "s-a", "user-a", "A", None, None, None, 0).unwrap();
            crate::db::spaces::create_space(&conn, "s-b", "user-b", "Theirs", None, None, None, 0).unwrap();
        }
        let machine = offdesk_protocol::MachineInfo {
            id: "machine-a".into(),
            name: "machine-a".into(),
            os: "linux".into(),
            home_dir: "/tmp".into(),
            production: false,
        };
        let (_, mut commands) = state
            .manager
            .register_machine_with_capabilities(
                machine,
                Some("user-a".into()),
                vec![offdesk_protocol::AGENT_START_CAPABILITY.into()],
            )
            .await;
        state.manager.request_control("user-a", "machine-a", "phone");
        let body = |space: Option<&str>| {
            let mut b = serde_json::json!({ "machine_id": "machine-a", "agent": "claude", "cwd": "/tmp", "device_id": "phone" });
            if let Some(space) = space {
                b["space_id"] = space.into();
            }
            b
        };

        // A foreign or unknown Space is refused before anything reaches the machine.
        for bad in ["s-b", "nope"] {
            let (status, reason) = post_json(&state, "user-a", "/api/agent-runs", body(Some(bad))).await;
            assert_eq!((status, reason.as_str()), (StatusCode::NOT_FOUND, "Space not found"));
        }
        assert!(commands.try_recv().is_err());

        // Stand in for the node: answer CreateTerminal with a terminal.
        let manager = state.manager.clone();
        let node = tokio::spawn(async move {
            let mut n = 0;
            while let Some(command) = commands.recv().await {
                if let offdesk_protocol::HubToMachine::CreateTerminal { request_id, cwd, .. } = command {
                    n += 1;
                    manager
                        .handle_machine_message(
                            "machine-a",
                            offdesk_protocol::MachineToHub::TerminalCreated {
                                request_id,
                                terminal_id: format!("term-{n}"),
                                title: "t".into(),
                                cwd,
                                cols: 120,
                                rows: 36,
                            },
                        )
                        .await;
                }
            }
        });
        let group_space = |terminal_id: &str| -> Option<String> {
            let conn = state.db.get().unwrap();
            conn.query_row(
                "SELECT g.space_id FROM workspace_groups g
                 JOIN terminal_sessions t ON t.workspace_group_id = g.id WHERE t.id = ?1",
                rusqlite::params![terminal_id],
                |r| r.get(0),
            )
            .unwrap()
        };
        let (status, text) = post_json(&state, "user-a", "/api/agent-runs", body(Some("s-a"))).await;
        assert_eq!(status, StatusCode::CREATED, "{text}");
        let started: Value = serde_json::from_str(&text).unwrap();
        let terminal_id = started["terminal"]["id"].as_str().unwrap().to_string();
        assert_eq!(group_space(&terminal_id).as_deref(), Some("s-a"));

        // No Space: the group has none (the Default Space), and no Space row is created.
        let (status, text) = post_json(&state, "user-a", "/api/agent-runs", body(None)).await;
        assert_eq!(status, StatusCode::CREATED, "{text}");
        let started: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(group_space(started["terminal"]["id"].as_str().unwrap()), None);
        assert_eq!(crate::db::spaces::list_spaces(&state.db.get().unwrap(), "user-a").unwrap().len(), 1);
        node.abort();
    }
}
