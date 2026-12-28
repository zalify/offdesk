use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::Json,
    routing::{get, patch, post, put},
    Router,
};
use serde::{Deserialize, Serialize};
use offdesk_protocol::{
    AgentKind, AgentSessionInfo, AgentSessionStatus, HubToMachine, MachineInfo, TerminalInfo,
};

use crate::auth::AuthUser;
use crate::db::agent_sessions::{self, row_to_info};
use crate::db::types::AgentSessionRow;
use crate::AppState;

#[derive(Deserialize)]
pub struct CreateAgentSessionRequest {
    pub agent_kind: AgentKind,
    pub cwd: String,
    /// Optional friendly Bot name / handle (e.g. `architect`, `backend`).
    /// Defaults to the last path segment of `cwd` when omitted.
    #[serde(default)]
    pub title: Option<String>,
    /// Defaults to `!machine.production` when omitted.
    #[serde(default)]
    pub auto_run: Option<bool>,
    #[serde(default)]
    pub workspace_group_id: Option<String>,
    /// Model to run on, applied via session/set_model once the session is
    /// ready (ACP session/new itself has no model param).
    #[serde(default)]
    pub model_id: Option<String>,
    #[serde(default)]
    pub device_id: Option<String>,
    #[serde(default)]
    pub space_id: Option<String>,
    #[serde(default)]
    pub handle: Option<String>,
    #[serde(default)]
    pub persistent: Option<bool>,
    #[serde(default)]
    pub soul_md: Option<String>,
    #[serde(default)]
    pub memory_md: Option<String>,
}

#[derive(Deserialize)]
pub struct PromptRequest {
    pub text: String,
    #[serde(default)]
    pub device_id: Option<String>,
}

#[derive(Deserialize)]
pub struct AnswerRequest {
    pub request_id: String,
    #[serde(default)]
    pub option_id: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub device_id: Option<String>,
}

#[derive(Deserialize)]
struct EventsQuery {
    from_seq: Option<u64>,
    limit: Option<u64>,
}

const EVENTS_DEFAULT_LIMIT: u64 = 500;
const EVENTS_MAX_LIMIT: u64 = 2000;

#[derive(Serialize)]
struct AgentEventEntry {
    seq: u64,
    event: serde_json::Value,
}

#[derive(Serialize)]
struct AgentEventsPage {
    events: Vec<AgentEventEntry>,
    last_seq: u64,
}

#[derive(Deserialize)]
pub struct SeenRequest {
    pub last_seen_seq: u64,
}

#[derive(Deserialize)]
pub struct SetModelRequest {
    pub model_id: String,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub device_id: Option<String>,
}

#[derive(Deserialize)]
pub struct PatchAgentSessionRequest {
    pub title: String,
    #[serde(default)]
    pub device_id: Option<String>,
}

#[derive(Deserialize, Default)]
pub struct OpenTerminalRequest {
    #[serde(default)]
    pub device_id: Option<String>,
    #[serde(default = "default_open_terminal_cols")]
    pub cols: u16,
    #[serde(default = "default_open_terminal_rows")]
    pub rows: u16,
}

fn default_open_terminal_cols() -> u16 {
    120
}

fn default_open_terminal_rows() -> u16 {
    36
}

#[derive(Serialize)]
pub struct OpenTerminalResponse {
    pub terminal_id: String,
    pub machine_id: String,
    pub agent_kind: AgentKind,
    pub terminal: TerminalInfo,
}

#[derive(Serialize)]
struct SeenResponse {
    last_seen_seq: u64,
}

#[derive(Deserialize)]
pub struct UpdateMachineRequest {
    pub production: bool,
    #[serde(default)]
    pub device_id: Option<String>,
}

fn db_error(e: impl std::fmt::Display) -> (StatusCode, String) {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        format!("DB error: {}", e),
    )
}

async fn db_blocking<T, F>(state: &AppState, f: F) -> Result<T, (StatusCode, String)>
where
    T: Send + 'static,
    F: FnOnce(&rusqlite::Connection) -> Result<T, (StatusCode, String)> + Send + 'static,
{
    let pool = state.db.clone();
    tokio::task::spawn_blocking(move || {
        let conn = pool.get().map_err(db_error)?;
        f(&conn)
    })
    .await
    .map_err(|e| db_error(format!("blocking task failed: {e}")))?
}

/// Mirror of the control-lease gate on mutating terminal routes.
fn ensure_control(
    state: &AppState,
    user_id: &str,
    machine_id: &str,
    device_id: Option<&str>,
) -> Result<(), (StatusCode, String)> {
    let controller_device_id = state.manager.get_controller(user_id, machine_id);
    if !crate::routes::terminals::control_action_allowed(controller_device_id.as_deref(), device_id) {
        return Err((StatusCode::FORBIDDEN, "Control required".to_string()));
    }
    Ok(())
}

/// Load a session row and verify the caller owns both it and the machine in
/// the path. Ownership failures are 404, never 403 (no existence leak).
fn load_owned_session_conn(
    conn: &rusqlite::Connection,
    user_id: &str,
    machine_id: &str,
    session_id: &str,
) -> Result<AgentSessionRow, (StatusCode, String)> {
    let row = agent_sessions::find_session(conn, session_id)
        .map_err(db_error)?
        .filter(|row| row.user_id == user_id && row.machine_id == machine_id)
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Agent session not found".to_string()))?;
    Ok(row)
}

async fn load_owned_session(
    state: &AppState,
    user_id: &str,
    machine_id: &str,
    session_id: &str,
) -> Result<AgentSessionRow, (StatusCode, String)> {
    let uid = user_id.to_string();
    let mid = machine_id.to_string();
    let sid = session_id.to_string();
    db_blocking(state, move |conn| {
        load_owned_session_conn(conn, &uid, &mid, &sid)
    })
    .await
}

/// Load a session row by `session_id` alone and verify ownership (404 on mismatch).
async fn load_owned_session_by_id(
    state: &AppState,
    user_id: &str,
    session_id: &str,
) -> Result<AgentSessionRow, (StatusCode, String)> {
    let uid = user_id.to_string();
    let sid = session_id.to_string();
    db_blocking(state, move |conn| {
        agent_sessions::find_session(conn, &sid)
            .map_err(db_error)?
            .filter(|row| row.user_id == uid)
            .ok_or_else(|| (StatusCode::NOT_FOUND, "Agent session not found".to_string()))
    })
    .await
}

/// Load a session row accessible to `user_id` as either Owner or Space Member
/// of a shared Space, verifying `machine_id` matches the path (404 on mismatch).
fn load_accessible_session_conn(
    conn: &rusqlite::Connection,
    user_id: &str,
    machine_id: &str,
    session_id: &str,
) -> Result<crate::db::space_members::AgentSessionAccess, (StatusCode, String)> {
    crate::db::space_members::resolve_agent_session_access(conn, user_id, session_id)
        .map_err(db_error)?
        .filter(|access| access.session.machine_id == machine_id)
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Agent session not found".to_string()))
}

async fn load_accessible_session(
    state: &AppState,
    user_id: &str,
    machine_id: &str,
    session_id: &str,
) -> Result<crate::db::space_members::AgentSessionAccess, (StatusCode, String)> {
    let uid = user_id.to_string();
    let mid = machine_id.to_string();
    let sid = session_id.to_string();
    db_blocking(state, move |conn| {
        load_accessible_session_conn(conn, &uid, &mid, &sid)
    })
    .await
}

async fn load_accessible_session_by_id(
    state: &AppState,
    user_id: &str,
    session_id: &str,
) -> Result<crate::db::space_members::AgentSessionAccess, (StatusCode, String)> {
    let uid = user_id.to_string();
    let sid = session_id.to_string();
    db_blocking(state, move |conn| {
        crate::db::space_members::resolve_agent_session_access(conn, &uid, &sid)
            .map_err(db_error)?
            .ok_or_else(|| (StatusCode::NOT_FOUND, "Agent session not found".to_string()))
    })
    .await
}

/// Session statuses indicating the underlying process is no longer live on the node
/// (idle release, exit, node disconnect, or runtime error) and should be transparently
/// auto-resumed on the next prompt.
fn is_session_inactive(status: &str) -> bool {
    matches!(status, "disconnected" | "error" | "exited")
}

/// Combine optional `effort` into `model_id` (`"<model_id>::<effort>"`) when not
/// already encoded so both Codex (`codex_app_server`) and Claude/Antigravity
/// drivers receive a single persisted `model_id`.
pub(crate) fn format_effective_model_id(model_id: &str, effort: Option<&str>) -> Option<String> {
    let clean_model = model_id.trim();
    if clean_model.is_empty() {
        return None;
    }
    let clean_effort = effort.map(str::trim).filter(|e| !e.is_empty());
    match clean_effort {
        Some(eff) if !clean_model.contains("::") => Some(format!("{clean_model}::{eff}")),
        _ => Some(clean_model.to_string()),
    }
}

fn shell_quote_arg(arg: &str) -> String {
    if !arg.is_empty()
        && arg
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-' | b':' | b'/' | b'@'))
    {
        return arg.to_string();
    }
    format!("'{}'", arg.replace('\'', "'\\''"))
}

/// Build the CLI startup command to pop a structured `agent_session` into a live
/// PTY terminal resuming the exact same conversation when `acp_session_id` is known.
pub(crate) fn build_open_terminal_command(
    agent_kind: AgentKind,
    acp_session_id: Option<&str>,
) -> String {
    let sid = acp_session_id.map(str::trim).filter(|s| !s.is_empty());
    match agent_kind {
        AgentKind::Claude => match sid {
            Some(id) => format!("claude --resume {}", shell_quote_arg(id)),
            None => "claude".to_string(),
        },
        AgentKind::Codex => match sid {
            Some(id) => format!("codex resume {}", shell_quote_arg(id)),
            None => "codex".to_string(),
        },
        AgentKind::Antigravity => match sid {
            Some(id) => format!("agy --conversation {}", shell_quote_arg(id)),
            None => "agy".to_string(),
        },
        AgentKind::Kimi => "kimi".to_string(),
        AgentKind::Grok => "grok".to_string(),
    }
}

/// Default title: the last path segment of the cwd (falling back to the cwd
/// itself for roots like "/").
fn title_from_cwd(cwd: &str) -> String {
    cwd.trim_end_matches('/')
        .rsplit('/')
        .next()
        .filter(|segment| !segment.is_empty())
        .unwrap_or(cwd)
        .to_string()
}

fn not_live_error() -> (StatusCode, String) {
    (
        StatusCode::CONFLICT,
        "Agent session is not running; resume it first".to_string(),
    )
}

async fn create_agent_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(req): Json<CreateAgentSessionRequest>,
) -> Result<Json<AgentSessionInfo>, (StatusCode, String)> {
    // Resolve whether the caller owns `machine_id` directly or is a Space Member
    // opening a new thread for an active Bot inside a joined shared Space.
    let caller_owns_live = state
        .manager
        .machine_info_for_user(&auth_user.user_id, &machine_id)
        .await
        .is_some();
    let caller_uid = auth_user.user_id.clone();
    let mid_check = machine_id.clone();
    let req_space_id = req.space_id.clone();
    let (owner_user_id, is_owner) = if caller_owns_live {
        (auth_user.user_id.clone(), true)
    } else {
        db_blocking(&state, move |conn| {
            if crate::db::machines::find_machine_by_id(conn, &mid_check)
                .map_err(db_error)?
                .is_some_and(|m| m.user_id == caller_uid)
            {
                return Ok((caller_uid, true));
            }
            if let Some(ref sid) = req_space_id {
                if let Some(owner_uid) =
                    crate::db::space_members::resolve_shared_machine_owner_for_space(
                        conn, &caller_uid, &mid_check, sid,
                    )
                    .map_err(db_error)?
                {
                    return Ok((owner_uid, false));
                }
            }
            Err((StatusCode::NOT_FOUND, "Machine not found".to_string()))
        })
        .await?
    };

    // A machine can be connected before any terminal created its DB row.
    crate::routes::terminals::ensure_machine_row(&state, &owner_user_id, &machine_id).await?;
    let project_group = title_from_cwd(&req.cwd);
    let title = req
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| project_group.clone());
    let vault_key = crate::db::vault::derive_vault_key(&state.jwt_secret);
    let uid = owner_user_id.clone();
    let mid = machine_id.clone();
    let pg = project_group.clone();
    let (machine_production, env_vars) = db_blocking(&state, move |conn| {
        let machine = crate::db::machines::find_machine_by_id(conn, &mid)
            .map_err(db_error)?
            .filter(|machine| machine.user_id == uid)
            .ok_or_else(|| (StatusCode::NOT_FOUND, "Machine not found".to_string()))?;
        let env_vars = crate::db::vault::resolve_env_for_project(conn, &vault_key, &uid, &pg);
        Ok((machine.production, env_vars))
    })
    .await?;
    if is_owner {
        ensure_control(
            &state,
            &owner_user_id,
            &machine_id,
            req.device_id.as_deref(),
        )?;
    }

    let auto_run = req.auto_run.unwrap_or(!machine_production);
    let session_id = uuid::Uuid::new_v4().to_string();

    let effective_handle = req
        .handle
        .as_deref()
        .map(crate::bot_routing::bot_handle_slug)
        .filter(|s| !s.is_empty());
    let system_prompt_extra = crate::db::bot_items::build_bot_system_prompt_extra(
        req.soul_md.as_deref(),
        req.memory_md.as_deref(),
        &req.cwd,
        effective_handle.as_deref(),
    );

    // DB-before-send: persist the session row in `Starting` state BEFORE sending
    // `AgentSessionStart` so early inbound frames from the node never race with
    // row creation; delete the row if `send_to_machine` fails (machine offline).
    let uid = owner_user_id.clone();
    let mid = machine_id.clone();
    let sid = session_id.clone();
    let cwd_for_db = req.cwd.clone();
    let title_for_db = title.clone();
    let wgid_for_db = req.workspace_group_id.clone();
    let model_for_db = req.model_id.clone();
    let handle_for_db = effective_handle.clone();
    let space_for_db = req.space_id.clone();
    let persistent_for_db = req.persistent;
    let soul_for_db = req.soul_md.clone();
    let memory_for_db = req.memory_md.clone();
    let info = db_blocking(&state, move |conn| {
        agent_sessions::insert_session(
            conn,
            &sid,
            &uid,
            &mid,
            req.agent_kind,
            &cwd_for_db,
            &title_for_db,
            AgentSessionStatus::Starting,
            auto_run,
            wgid_for_db.as_deref(),
            model_for_db.as_deref(),
        )
        .map_err(db_error)?;
        agent_sessions::reset_machine_seq(conn, &sid).map_err(db_error)?;

        if handle_for_db.is_some()
            || space_for_db.is_some()
            || persistent_for_db.unwrap_or(false)
        {
            crate::db::bot_items::update_bot_profile(
                conn,
                &uid,
                &sid,
                crate::db::bot_items::BotProfilePatch {
                    handle: handle_for_db.as_deref().map(Some),
                    space_id: space_for_db.as_deref().map(Some),
                    persistent: persistent_for_db,
                },
            )
            .map_err(db_error)?;
        }
        if let Some(ref soul) = soul_for_db {
            crate::db::bot_items::set_bot_soul(conn, &uid, &sid, soul).map_err(db_error)?;
        }
        if let Some(ref memory) = memory_for_db {
            crate::db::bot_items::set_bot_memory(conn, &uid, &sid, memory).map_err(db_error)?;
        }

        let row = agent_sessions::find_session(conn, &sid)
            .map_err(db_error)?
            .expect("the session row was just inserted");
        Ok(row_to_info(&row))
    })
    .await?;

    // The machine must be online to host the session; roll back the newly inserted row otherwise.
    let lock = state.manager.structured_session_lock(&session_id);
    let _guard = lock.lock().await;
    if let Err(e) = state
        .manager
        .send_to_machine(
            &machine_id,
            HubToMachine::AgentSessionStart {
                session_id: session_id.clone(),
                agent_kind: req.agent_kind,
                cwd: req.cwd.clone(),
                auto_run,
                resume_acp_session_id: None,
                model_id: req.model_id.clone(),
                initial_seq: None,
                env_vars,
                system_prompt_extra,
                sandbox: None,
            },
        )
        .await
    {
        let sid_rollback = session_id.clone();
        let _ = db_blocking(&state, move |conn| {
            let _ = agent_sessions::delete_session(conn, &sid_rollback);
            Ok(())
        })
        .await;
        return Err((StatusCode::CONFLICT, e));
    }

    state
        .manager
        .publish_agent_session_created(&owner_user_id, info.clone());
    Ok(Json(info))
}

/// Single-flight structured session auto-resume / explicit resume:
/// 1. Acquires `structured_session_lock(session_id)` (never holding SQLite locks across `.await`).
/// 2. Re-reads the session row inside the lock so concurrent prompts never double-start.
/// 3. Applies DB-before-send (`Starting` + `reset_machine_seq` + lost-session recovery replay
///    watermark when `acp_session_id == None` with durable history) and rolls back status if
///    `send_to_machine` fails.
async fn dispatch_session_resume(
    state: &AppState,
    user_id: &str,
    machine_id: &str,
    session_id: &str,
    require_inactive: bool,
) -> Result<Option<AgentSessionInfo>, (StatusCode, String)> {
    let lock = state.manager.structured_session_lock(session_id);
    let _guard = lock.lock().await;

    let vault_key = crate::db::vault::derive_vault_key(&state.jwt_secret);
    let uid = user_id.to_string();
    let mid = machine_id.to_string();
    let sid = session_id.to_string();
    let prepared = db_blocking(state, move |conn| {
        let row = load_owned_session_conn(conn, &uid, &mid, &sid)?;
        if !is_session_inactive(&row.status) {
            if require_inactive {
                return Err((
                    StatusCode::CONFLICT,
                    "Agent session is still running".to_string(),
                ));
            }
            return Ok(None);
        }
        if row.cwd.trim().is_empty() {
            return Err((
                StatusCode::CONFLICT,
                "Agent session has no working directory to resume in".to_string(),
            ));
        }
        let prev_status = agent_sessions::status_from_name(&row.status);
        let prev_cursor_seq = row.provider_session_cursor_seq.max(0) as u64;
        let env_vars = crate::machine_manager::build_structured_session_env_vars(
            conn,
            &uid,
            &row.cwd,
            &row.id,
            Some(vault_key),
            None,
        );
        let base_prompt =
            crate::machine_manager::build_structured_session_system_prompt(conn, &uid, &row, None);
        let (system_prompt_extra, replay_watermark) =
            crate::machine_manager::MachineManager::prepend_lost_session_replay_if_needed(
                conn,
                &row,
                row.acp_session_id.as_deref(),
                base_prompt,
            );
        agent_sessions::set_status(conn, &row.id, AgentSessionStatus::Starting)
            .map_err(db_error)?;
        agent_sessions::reset_machine_seq(conn, &row.id).map_err(db_error)?;
        if let Some(sent_up_to_seq) = replay_watermark {
            let _ = agent_sessions::update_provider_session_cursor(
                conn,
                &row.id,
                None,
                sent_up_to_seq,
            );
        }
        let updated_info = agent_sessions::find_session(conn, &row.id)
            .map_err(db_error)?
            .map(|updated| row_to_info(&updated));
        Ok(Some((
            row,
            prev_status,
            prev_cursor_seq,
            replay_watermark,
            env_vars,
            system_prompt_extra,
            updated_info,
        )))
    })
    .await?;

    let Some((
        row,
        prev_status,
        prev_cursor_seq,
        replay_watermark,
        env_vars,
        system_prompt_extra,
        updated_info,
    )) = prepared
    else {
        return Ok(None);
    };

    let resume_model_id = row
        .current_model_id
        .clone()
        .or_else(|| row.requested_model_id.clone());

    if let Err(e) = state
        .manager
        .send_to_machine(
            machine_id,
            HubToMachine::AgentSessionStart {
                session_id: row.id.clone(),
                agent_kind: agent_sessions::kind_from_name(&row.agent_kind),
                cwd: row.cwd.clone(),
                auto_run: row.auto_run,
                resume_acp_session_id: row.acp_session_id.clone(),
                model_id: resume_model_id,
                initial_seq: Some(row.last_event_seq.max(0) as u64),
                env_vars,
                system_prompt_extra,
                sandbox: None,
            },
        )
        .await
    {
        let row_id = row.id.clone();
        let acp_id = row.acp_session_id.clone();
        let restore_cursor = replay_watermark.is_some();
        let _ = db_blocking(state, move |conn| {
            let _ = agent_sessions::set_status(conn, &row_id, prev_status);
            if restore_cursor {
                let _ = agent_sessions::update_provider_session_cursor(
                    conn,
                    &row_id,
                    acp_id.as_deref(),
                    prev_cursor_seq,
                );
            }
            Ok(())
        })
        .await;
        return Err((StatusCode::CONFLICT, e));
    }

    if let Some(ref info) = updated_info {
        state
            .manager
            .publish_agent_session_updated(user_id, info.clone());
    }
    Ok(updated_info)
}

async fn dispatch_prompt_for_session(
    state: &AppState,
    auth_user: &AuthUser,
    access: crate::db::space_members::AgentSessionAccess,
    req: PromptRequest,
) -> Result<StatusCode, (StatusCode, String)> {
    let row = access.session;
    let machine_id = row.machine_id.clone();
    let session_id = row.id.clone();
    if access.is_owner {
        ensure_control(
            state,
            &access.owner_user_id,
            &machine_id,
            req.device_id.as_deref(),
        )?;
    }
    let prompt_text = if access.is_shared_space {
        let caller_uid = auth_user.user_id.clone();
        let space_id = access.space_id.clone();
        let is_owner = access.is_owner;
        let raw = req.text;
        db_blocking(state, move |conn| {
            Ok(crate::db::space_members::format_shared_space_message(
                conn,
                &caller_uid,
                space_id.as_deref(),
                is_owner,
                &raw,
            ))
        })
        .await?
    } else {
        req.text
    };
    if is_session_inactive(&row.status) {
        dispatch_session_resume(state, &access.owner_user_id, &machine_id, &session_id, false)
            .await?;
    }
    let sid_for_cp = session_id.clone();
    let checkpoint_key = db_blocking(state, move |conn| {
        agent_sessions::next_turn_checkpoint_key(conn, &sid_for_cp).map_err(db_error)
    })
    .await
    .ok();
    state
        .manager
        .send_to_machine(
            &machine_id,
            HubToMachine::AgentSessionPrompt {
                session_id,
                text: prompt_text,
                system_prompt_delta: None,
                checkpoint_key,
            },
        )
        .await
        .map_err(|e| (StatusCode::CONFLICT, e))?;
    Ok(StatusCode::NO_CONTENT)
}

async fn prompt_agent_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, session_id)): Path<(String, String)>,
    Json(req): Json<PromptRequest>,
) -> Result<StatusCode, (StatusCode, String)> {
    let access =
        load_accessible_session(&state, &auth_user.user_id, &machine_id, &session_id).await?;
    dispatch_prompt_for_session(&state, &auth_user, access, req).await
}

async fn prompt_agent_session_by_id(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Json(req): Json<PromptRequest>,
) -> Result<StatusCode, (StatusCode, String)> {
    let access = load_accessible_session_by_id(&state, &auth_user.user_id, &session_id).await?;
    dispatch_prompt_for_session(&state, &auth_user, access, req).await
}

async fn answer_agent_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, session_id)): Path<(String, String)>,
    Json(req): Json<AnswerRequest>,
) -> Result<StatusCode, (StatusCode, String)> {
    let access =
        load_accessible_session(&state, &auth_user.user_id, &machine_id, &session_id).await?;
    let row = access.session;
    if access.is_owner {
        ensure_control(
            &state,
            &access.owner_user_id,
            &machine_id,
            req.device_id.as_deref(),
        )?;
    }
    if matches!(row.status.as_str(), "disconnected" | "error") {
        return Err(not_live_error());
    }
    state
        .manager
        .send_to_machine(
            &machine_id,
            HubToMachine::AgentSessionAnswer {
                session_id,
                request_id: req.request_id,
                option_id: req.option_id,
                text: req.text,
            },
        )
        .await
        .map_err(|e| (StatusCode::CONFLICT, e))?;
    Ok(StatusCode::NO_CONTENT)
}

/// Switch the session's model (and optional effort); persists the chosen model
/// in SQLite so auto-resume after idle release/restart preserves it, and relays
/// `AgentSessionSetModel` immediately when the session is live on the node.
async fn dispatch_set_model_for_session(
    state: &AppState,
    auth_user: &AuthUser,
    row: AgentSessionRow,
    req: SetModelRequest,
) -> Result<StatusCode, (StatusCode, String)> {
    let machine_id = row.machine_id.clone();
    let session_id = row.id.clone();
    ensure_control(
        state,
        &auth_user.user_id,
        &machine_id,
        req.device_id.as_deref(),
    )?;
    let Some(effective_model_id) =
        format_effective_model_id(&req.model_id, req.effort.as_deref())
    else {
        return Err((StatusCode::BAD_REQUEST, "model_id is required".to_string()));
    };

    if !is_session_inactive(&row.status) {
        state
            .manager
            .send_to_machine(
                &machine_id,
                HubToMachine::AgentSessionSetModel {
                    session_id: session_id.clone(),
                    model_id: effective_model_id.clone(),
                },
            )
            .await
            .map_err(|e| (StatusCode::CONFLICT, e))?;
    }

    let sid = session_id.clone();
    let persisted_model = effective_model_id.clone();
    let updated_info = db_blocking(state, move |conn| {
        agent_sessions::set_model(conn, &sid, &persisted_model).map_err(db_error)?;
        Ok(agent_sessions::find_session(conn, &sid)
            .ok()
            .flatten()
            .map(|updated| row_to_info(&updated)))
    })
    .await?;
    if let Some(info) = updated_info {
        state
            .manager
            .publish_agent_session_updated(&auth_user.user_id, info);
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn set_agent_session_model(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, session_id)): Path<(String, String)>,
    Json(req): Json<SetModelRequest>,
) -> Result<StatusCode, (StatusCode, String)> {
    let row = load_owned_session(&state, &auth_user.user_id, &machine_id, &session_id).await?;
    dispatch_set_model_for_session(&state, &auth_user, row, req).await
}

async fn set_agent_session_model_by_id(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Json(req): Json<SetModelRequest>,
) -> Result<StatusCode, (StatusCode, String)> {
    let row = load_owned_session_by_id(&state, &auth_user.user_id, &session_id).await?;
    dispatch_set_model_for_session(&state, &auth_user, row, req).await
}

/// Chat -> Terminal takeover bridge: spawns a real PTY terminal on the session's
/// machine in its `cwd`, resuming the exact same engine conversation when
/// `acp_session_id` is available.
async fn dispatch_open_terminal_for_session(
    state: &AppState,
    auth_user: &AuthUser,
    row: AgentSessionRow,
    req: OpenTerminalRequest,
) -> Result<Json<OpenTerminalResponse>, (StatusCode, String)> {
    let machine_id = row.machine_id.clone();
    ensure_control(
        state,
        &auth_user.user_id,
        &machine_id,
        req.device_id.as_deref(),
    )?;
    if row.cwd.trim().is_empty() {
        return Err((
            StatusCode::CONFLICT,
            "Agent session has no working directory".to_string(),
        ));
    }
    crate::routes::terminals::ensure_machine_row(state, &auth_user.user_id, &machine_id).await?;

    let agent_kind = agent_sessions::kind_from_name(&row.agent_kind);
    let startup_command = build_open_terminal_command(agent_kind, row.acp_session_id.as_deref());
    let opened_by = crate::routes::terminals::opener_for(auth_user, None);
    let cols = if req.cols == 0 {
        default_open_terminal_cols()
    } else {
        req.cols
    };
    let rows = if req.rows == 0 {
        default_open_terminal_rows()
    } else {
        req.rows
    };

    let terminal = state
        .manager
        .create_terminal(
            &machine_id,
            &row.cwd,
            cols,
            rows,
            Some(startup_command),
            opened_by,
        )
        .await
        .map_err(|e| (StatusCode::CONFLICT, e))?;

    let group_id = match row.workspace_group_id.clone() {
        Some(gid) => {
            let uid = auth_user.user_id.clone();
            let mid = machine_id.clone();
            let check_gid = gid.clone();
            let valid = db_blocking(state, move |conn| {
                crate::db::workspace_groups::workspace_group_belongs_to_machine(
                    conn, &uid, &mid, &check_gid,
                )
                .map_err(db_error)
            })
            .await?;
            if valid {
                gid
            } else {
                crate::routes::terminals::auto_create_workspace_group_in_space(
                    state,
                    &auth_user.user_id,
                    &machine_id,
                    &terminal.cwd,
                    row.space_id.as_deref(),
                )
                .await?
            }
        }
        None => {
            crate::routes::terminals::auto_create_workspace_group_in_space(
                state,
                &auth_user.user_id,
                &machine_id,
                &terminal.cwd,
                row.space_id.as_deref(),
            )
            .await?
        }
    };

    let terminal = state
        .manager
        .set_terminal_workspace_group(&auth_user.user_id, &machine_id, &terminal.id, Some(group_id))
        .await
        .unwrap_or(terminal);

    Ok(Json(OpenTerminalResponse {
        terminal_id: terminal.id.clone(),
        machine_id,
        agent_kind,
        terminal,
    }))
}

async fn open_agent_session_terminal(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, session_id)): Path<(String, String)>,
    body: Option<Json<OpenTerminalRequest>>,
) -> Result<Json<OpenTerminalResponse>, (StatusCode, String)> {
    let row = load_owned_session(&state, &auth_user.user_id, &machine_id, &session_id).await?;
    dispatch_open_terminal_for_session(&state, &auth_user, row, body.map(|b| b.0).unwrap_or_default())
        .await
}

async fn open_agent_session_terminal_by_id(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    body: Option<Json<OpenTerminalRequest>>,
) -> Result<Json<OpenTerminalResponse>, (StatusCode, String)> {
    let row = load_owned_session_by_id(&state, &auth_user.user_id, &session_id).await?;
    dispatch_open_terminal_for_session(&state, &auth_user, row, body.map(|b| b.0).unwrap_or_default())
        .await
}

async fn cancel_agent_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, session_id)): Path<(String, String)>,
    Query(params): Query<std::collections::HashMap<String, String>>,
) -> Result<StatusCode, (StatusCode, String)> {
    let access =
        load_accessible_session(&state, &auth_user.user_id, &machine_id, &session_id).await?;
    let row = access.session;
    if access.is_owner {
        ensure_control(
            &state,
            &access.owner_user_id,
            &machine_id,
            params.get("device_id").map(String::as_str),
        )?;
    }
    if matches!(row.status.as_str(), "disconnected" | "error") {
        return Err(not_live_error());
    }
    if let Ok(conn) = state.db.get() {
        if let Ok(Some(bot)) = crate::db::terminal_bots::find_bot_for_terminal(
            &conn,
            &access.owner_user_id,
            &session_id,
        ) {
            let _ = crate::db::bot_messages::cancel_active_chains_for_bot(
                &conn,
                &access.owner_user_id,
                &bot.id,
            );
        }
    }
    // Preserve any user-queued prompts in the Queue Strip (paused so they don't
    // fire behind the user's back after an explicit Stop, and never silently dropped).
    state.manager.pause_prompt_queue_if_non_empty(
        &access.owner_user_id,
        &session_id,
        "Interrupted by user",
    );
    state
        .manager
        .send_to_machine(&machine_id, HubToMachine::AgentSessionCancel { session_id })
        .await
        .map_err(|e| (StatusCode::CONFLICT, e))?;
    Ok(StatusCode::NO_CONTENT)
}

async fn resume_agent_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, session_id)): Path<(String, String)>,
    Query(params): Query<std::collections::HashMap<String, String>>,
) -> Result<Json<AgentSessionInfo>, (StatusCode, String)> {
    let access =
        load_accessible_session(&state, &auth_user.user_id, &machine_id, &session_id).await?;
    let row = access.session;
    if access.is_owner {
        ensure_control(
            &state,
            &access.owner_user_id,
            &machine_id,
            params.get("device_id").map(String::as_str),
        )?;
    }
    if !is_session_inactive(&row.status) {
        return Err((
            StatusCode::CONFLICT,
            "Agent session is still running".to_string(),
        ));
    }

    let info = match dispatch_session_resume(
        &state,
        &access.owner_user_id,
        &machine_id,
        &session_id,
        true,
    )
    .await?
    {
        Some(info) => info,
        None => {
            let sid = session_id.clone();
            db_blocking(&state, move |conn| {
                let row = agent_sessions::find_session(conn, &sid)
                    .map_err(db_error)?
                    .expect("the session row exists");
                Ok(row_to_info(&row))
            })
            .await?
        }
    };
    Ok(Json(info))
}

async fn dispatch_patch_agent_session(
    state: &AppState,
    access: crate::db::space_members::AgentSessionAccess,
    req: PatchAgentSessionRequest,
) -> Result<Json<AgentSessionInfo>, (StatusCode, String)> {
    let row = access.session;
    if access.is_owner {
        ensure_control(
            state,
            &access.owner_user_id,
            &row.machine_id,
            req.device_id.as_deref(),
        )?;
    }
    let trimmed = req.title.trim();
    if trimmed.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "title is required".to_string()));
    }
    let sid = row.id.clone();
    let title = trimmed.to_string();
    let info = db_blocking(state, move |conn| {
        agent_sessions::set_title(conn, &sid, &title).map_err(db_error)?;
        let updated = agent_sessions::find_session(conn, &sid)
            .map_err(db_error)?
            .ok_or_else(|| (StatusCode::NOT_FOUND, "Agent session not found".to_string()))?;
        Ok(row_to_info(&updated))
    })
    .await?;
    state
        .manager
        .publish_agent_session_updated(&access.owner_user_id, info.clone());
    Ok(Json(info))
}

async fn patch_agent_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, session_id)): Path<(String, String)>,
    Json(req): Json<PatchAgentSessionRequest>,
) -> Result<Json<AgentSessionInfo>, (StatusCode, String)> {
    let access =
        load_accessible_session(&state, &auth_user.user_id, &machine_id, &session_id).await?;
    dispatch_patch_agent_session(&state, access, req).await
}

async fn patch_agent_session_by_id(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Json(req): Json<PatchAgentSessionRequest>,
) -> Result<Json<AgentSessionInfo>, (StatusCode, String)> {
    let access = load_accessible_session_by_id(&state, &auth_user.user_id, &session_id).await?;
    dispatch_patch_agent_session(&state, access, req).await
}

async fn delete_agent_session(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, session_id)): Path<(String, String)>,
    Query(params): Query<std::collections::HashMap<String, String>>,
) -> Result<StatusCode, (StatusCode, String)> {
    load_owned_session(&state, &auth_user.user_id, &machine_id, &session_id).await?;
    ensure_control(
        &state,
        &auth_user.user_id,
        &machine_id,
        params.get("device_id").map(String::as_str),
    )?;

    // Best-effort kill: an offline machine makes the row cleanup no less valid.
    let _ = state
        .manager
        .send_to_machine(
            &machine_id,
            HubToMachine::AgentSessionKill {
                session_id: session_id.clone(),
            },
        )
        .await;

    let sid = session_id.clone();
    let uid = auth_user.user_id.clone();
    let (detached_bot_id, side_chat_removed, shared_member_uids) = db_blocking(&state, move |conn| {
        let shared_member_uids =
            crate::db::space_members::list_member_user_ids_for_agent_session(conn, &sid, None)
                .unwrap_or_default();
        let detached_bot_id =
            crate::db::terminal_bots::detach_session(conn, &sid).map_err(db_error)?;
        let side_chat_removed =
            crate::db::side_chats::remove(conn, &uid, &sid).map_err(db_error)?;
        agent_sessions::delete_session(conn, &sid).map_err(db_error)?;
        Ok((detached_bot_id, side_chat_removed, shared_member_uids))
    })
    .await?;
    if let Some(bot_id) = detached_bot_id {
        crate::db::hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
        state.manager.send_event(
            Some(auth_user.user_id.clone()),
            offdesk_protocol::BrowserEvent::TerminalBotsChanged {
                bot_id,
                action: "session_detached".to_string(),
            },
        );
    }
    if side_chat_removed {
        state.manager.send_event(
            Some(auth_user.user_id.clone()),
            offdesk_protocol::BrowserEvent::SideChatUpdated {
                terminal_id: session_id.clone(),
                side_chat: None,
            },
        );
    }
    state
        .manager
        .publish_agent_session_destroyed(&auth_user.user_id, &session_id);
    for member_uid in shared_member_uids {
        if member_uid != auth_user.user_id {
            state
                .manager
                .publish_agent_session_destroyed(&member_uid, &session_id);
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

/// The browser's backfill path: ordered event pages out of the persisted log.
async fn get_agent_session_events(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, session_id)): Path<(String, String)>,
    Query(query): Query<EventsQuery>,
) -> Result<Json<AgentEventsPage>, (StatusCode, String)> {
    let limit = query
        .limit
        .unwrap_or(EVENTS_DEFAULT_LIMIT)
        .clamp(1, EVENTS_MAX_LIMIT);
    let from_seq = query.from_seq.unwrap_or(0);
    let uid = auth_user.user_id;
    let page = db_blocking(&state, move |conn| {
        let access = load_accessible_session_conn(conn, &uid, &machine_id, &session_id)?;
        let row = access.session;
        let events = agent_sessions::events_page(conn, &session_id, from_seq, limit)
            .map_err(db_error)?
            .into_iter()
            .map(|(seq, event_json)| AgentEventEntry {
                seq,
                // Stored by the hub itself from validated AgentEvents; fall back to
                // null rather than failing the page if a row is somehow malformed.
                event: serde_json::from_str(&event_json).unwrap_or(serde_json::Value::Null),
            })
            .collect();
        Ok(AgentEventsPage {
            events,
            last_seq: row.last_event_seq.max(0) as u64,
        })
    })
    .await?;
    Ok(Json(page))
}

async fn mark_agent_session_seen(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(session_id): Path<String>,
    Json(req): Json<SeenRequest>,
) -> Result<Json<SeenResponse>, (StatusCode, String)> {
    let uid = auth_user.user_id.clone();
    let sid = session_id.clone();
    let last_seen_seq = db_blocking(&state, move |conn| {
        crate::db::space_members::resolve_agent_session_access(conn, &uid, &sid)
            .map_err(db_error)?
            .ok_or_else(|| (StatusCode::NOT_FOUND, "Agent session not found".to_string()))?;
        agent_sessions::upsert_seen(conn, &uid, &sid, req.last_seen_seq).map_err(db_error)
    })
    .await?;
    state
        .manager
        .publish_agent_session_seen(&auth_user.user_id, &session_id, last_seen_seq);
    Ok(Json(SeenResponse { last_seen_seq }))
}

async fn update_machine(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(req): Json<UpdateMachineRequest>,
) -> Result<Json<MachineInfo>, (StatusCode, String)> {
    let control_check = ensure_control(
        &state,
        &auth_user.user_id,
        &machine_id,
        req.device_id.as_deref(),
    );
    let uid = auth_user.user_id;
    let mid = machine_id.clone();
    let production = req.production;
    let machine = db_blocking(&state, move |conn| {
        let machine = crate::db::machines::find_machine_by_id(conn, &mid)
            .map_err(db_error)?
            .filter(|machine| machine.user_id == uid)
            .ok_or_else(|| (StatusCode::NOT_FOUND, "Machine not found".to_string()))?;
        control_check?;
        crate::db::machines::set_machine_production(conn, &mid, production).map_err(db_error)?;
        Ok(machine)
    })
    .await?;
    state
        .manager
        .set_machine_production(&machine_id, req.production)
        .await;

    // There is no machine-updated browser event; the flag reaches browsers
    // via the next bootstrap snapshot.
    let info = MachineInfo {
        id: machine.id,
        name: machine.name,
        os: machine.os.unwrap_or_default(),
        home_dir: machine.home_dir.unwrap_or_default(),
        production: req.production,
    };
    Ok(Json(info))
}

async fn delete_machine(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
) -> Result<StatusCode, (StatusCode, String)> {
    let removed = state
        .manager
        .remove_machine(&auth_user.user_id, &machine_id)
        .await
        .map_err(|error| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("DB error: {error}"),
            )
        })?;
    if !removed {
        return Err((StatusCode::NOT_FOUND, "Machine not found".to_string()));
    }
    state.router.drop_machine(&machine_id);
    Ok(StatusCode::NO_CONTENT)
}

async fn list_agent_sessions(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<Vec<AgentSessionInfo>>, (StatusCode, String)> {
    let uid = auth_user.user_id;
    let infos = db_blocking(&state, move |conn| {
        let rows = agent_sessions::find_sessions_visible_to_user(conn, &uid).map_err(db_error)?;
        Ok(rows.iter().map(row_to_info).collect())
    })
    .await?;
    Ok(Json(infos))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/agent-sessions", get(list_agent_sessions))
        .route(
            "/api/agent-sessions/{session_id}",
            patch(patch_agent_session_by_id),
        )
        .route(
            "/api/agent-sessions/{session_id}/prompt",
            post(prompt_agent_session_by_id),
        )
        .route(
            "/api/agent-sessions/{session_id}/model",
            post(set_agent_session_model_by_id),
        )
        .route(
            "/api/agent-sessions/{session_id}/open-terminal",
            post(open_agent_session_terminal_by_id),
        )
        .route(
            "/api/machines/{machine_id}/agent-sessions",
            post(create_agent_session),
        )
        .route(
            "/api/machines/{machine_id}/agent-sessions/{session_id}/prompt",
            post(prompt_agent_session),
        )
        .route(
            "/api/machines/{machine_id}/agent-sessions/{session_id}/answer",
            post(answer_agent_session),
        )
        .route(
            "/api/machines/{machine_id}/agent-sessions/{session_id}/cancel",
            post(cancel_agent_session),
        )
        .route(
            "/api/machines/{machine_id}/agent-sessions/{session_id}/model",
            post(set_agent_session_model),
        )
        .route(
            "/api/machines/{machine_id}/agent-sessions/{session_id}/open-terminal",
            post(open_agent_session_terminal),
        )
        .route(
            "/api/machines/{machine_id}/agent-sessions/{session_id}/resume",
            post(resume_agent_session),
        )
        .route(
            "/api/machines/{machine_id}/agent-sessions/{session_id}",
            patch(patch_agent_session).delete(delete_agent_session),
        )
        .route(
            "/api/machines/{machine_id}/agent-sessions/{session_id}/events",
            get(get_agent_session_events),
        )
        .route(
            "/api/agent-sessions/{session_id}/seen",
            put(mark_agent_session_seen),
        )
        .route(
            "/api/machines/{machine_id}",
            patch(update_machine).delete(delete_machine),
        )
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
    use offdesk_protocol::{AgentEvent, HubToMachine, MachineInfo, MachineToHub};
    use tokio::sync::mpsc;
    use tower::ServiceExt;

    use crate::{
        attach_router::HubRouter, auth::sign_jwt, machine_manager::MachineManager, AppState,
    };

    fn test_state() -> AppState {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "user-a", "test", "user-a", "User A", None, "admin")
            .unwrap();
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

    fn machine(id: &str) -> MachineInfo {
        MachineInfo {
            id: id.to_string(),
            name: format!("machine-{id}"),
            os: "linux".to_string(),
            home_dir: "/tmp".to_string(),
            production: false,
        }
    }

    /// A state with user-a, machine-a registered (online) and the control
    /// lease held by device-a.
    async fn state_with_machine() -> (AppState, mpsc::Receiver<HubToMachine>) {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-a",
                "user-a",
                "Machine A",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
        let (_conn_id, cmd_rx) = state
            .manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        state
            .manager
            .request_control("user-a", "machine-a", "device-a");
        (state, cmd_rx)
    }

    async fn request(
        state: &AppState,
        method: Method,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let token = sign_jwt("user-a", &state.jwt_secret);
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"));
        let body = match body {
            Some(value) => {
                builder = builder.header(header::CONTENT_TYPE, "application/json");
                Body::from(value.to_string())
            }
            None => Body::empty(),
        };
        let response = super::router()
            .with_state(state.clone())
            .oneshot(builder.body(body).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let body = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes)
                .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).to_string()))
        };
        (status, body)
    }

    async fn create_session(
        state: &AppState,
        cmd_rx: &mut mpsc::Receiver<HubToMachine>,
        extra: Value,
    ) -> (Value, HubToMachine) {
        let mut payload = json!({
            "agent_kind": "kimi",
            "cwd": "/work/repo",
            "device_id": "device-a",
        });
        payload
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        let (status, body) = request(
            state,
            Method::POST,
            "/api/machines/machine-a/agent-sessions",
            Some(payload),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "create failed: {body}");
        let cmd = cmd_rx.recv().await.expect("AgentSessionStart command");
        (body, cmd)
    }

    #[tokio::test]
    async fn create_starts_the_session_on_the_machine_and_broadcasts() {
        let (state, mut cmd_rx) = state_with_machine().await;
        let mut events = state.manager.subscribe_events();

        let (body, cmd) = create_session(&state, &mut cmd_rx, json!({})).await;
        let session_id = body["id"].as_str().unwrap().to_string();
        assert_eq!(body["status"], "starting");
        assert_eq!(body["title"], "repo", "title defaults to the cwd basename");
        assert_eq!(body["auto_run"], true, "non-production machines auto-run");
        assert_eq!(body["last_event_seq"], 0);

        match cmd {
            HubToMachine::AgentSessionStart {
                session_id: cmd_session_id,
                agent_kind,
                cwd,
                auto_run,
                resume_acp_session_id,
                model_id,
                ..
            } => {
                assert_eq!(cmd_session_id, session_id);
                assert_eq!(agent_kind, offdesk_protocol::AgentKind::Kimi);
                assert_eq!(cwd, "/work/repo");
                assert!(auto_run);
                assert_eq!(resume_acp_session_id, None);
                assert_eq!(model_id, None);
            }
            other => panic!("unexpected machine command: {other:?}"),
        }

        let broadcast = tokio::time::timeout(std::time::Duration::from_secs(1), events.recv())
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(
            broadcast.event,
            offdesk_protocol::BrowserEvent::AgentSessionCreated { ref session }
                if session.id == session_id
        ));

        let conn = state.db.get().unwrap();
        let row = crate::db::agent_sessions::find_session(&conn, &session_id)
            .unwrap()
            .unwrap();
        assert_eq!(row.user_id, "user-a");
        assert_eq!(row.status, "starting");
    }

    #[tokio::test]
    async fn production_machine_defaults_auto_run_to_false() {
        let (state, mut cmd_rx) = state_with_machine().await;

        let (status, body) = request(
            &state,
            Method::PATCH,
            "/api/machines/machine-a",
            Some(json!({"production": true, "device_id": "device-a"})),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["production"], true);

        let (body, cmd) = create_session(&state, &mut cmd_rx, json!({})).await;
        assert_eq!(body["auto_run"], false);
        match cmd {
            HubToMachine::AgentSessionStart { auto_run, .. } => assert!(!auto_run),
            other => panic!("unexpected machine command: {other:?}"),
        }

        // An explicit auto_run still wins over the machine default.
        let (body, _) = create_session(&state, &mut cmd_rx, json!({"auto_run": true})).await;
        assert_eq!(body["auto_run"], true);
    }

    #[tokio::test]
    async fn delete_machine_returns_204_and_forgets_the_row() {
        let (state, mut cmd_rx) = state_with_machine().await;
        let mut events = state.manager.subscribe_events();

        let (status, body) = request(&state, Method::DELETE, "/api/machines/machine-a", None).await;
        assert_eq!(status, StatusCode::NO_CONTENT, "delete failed: {body}");
        assert!(cmd_rx.recv().await.is_none());

        let broadcast = tokio::time::timeout(std::time::Duration::from_secs(1), events.recv())
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(
            broadcast.event,
            offdesk_protocol::BrowserEvent::MachineRemoved { ref machine_id }
                if machine_id == "machine-a"
        ));

        {
            let conn = state.db.get().unwrap();
            assert!(crate::db::machines::find_machine_by_id(&conn, "machine-a")
                .unwrap()
                .is_none());
        }

        let (status, _) = request(&state, Method::DELETE, "/api/machines/machine-a", None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn delete_machine_is_404_for_another_users_host() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::users::create_user(
                &conn, "user-b", "test", "user-b", "User B", None, "user",
            )
            .unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-b",
                "user-b",
                "Machine B",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }

        let (status, _) = request(&state, Method::DELETE, "/api/machines/machine-b", None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let conn = state.db.get().unwrap();
        assert!(crate::db::machines::find_machine_by_id(&conn, "machine-b")
            .unwrap()
            .is_some());
    }

    #[tokio::test]
    async fn machine_events_are_persisted_and_page_correctly() {
        let (state, mut cmd_rx) = state_with_machine().await;
        let (body, _) = create_session(&state, &mut cmd_rx, json!({})).await;
        let session_id = body["id"].as_str().unwrap().to_string();

        for seq in 1..=3 {
            state
                .manager
                .handle_machine_message(
                    "machine-a",
                    MachineToHub::AgentSessionEvent {
                        session_id: session_id.clone(),
                        seq,
                        event: AgentEvent::AgentMessageChunk {
                            text: format!("chunk {seq}"),
                        },
                    },
                )
                .await;
        }
        // Stale seqs (e.g. a resumed session replaying) are ignored.
        for seq in 1..=2 {
            state
                .manager
                .handle_machine_message(
                    "machine-a",
                    MachineToHub::AgentSessionEvent {
                        session_id: session_id.clone(),
                        seq,
                        event: AgentEvent::AgentMessageChunk {
                            text: "stale".to_string(),
                        },
                    },
                )
                .await;
        }

        let uri = format!("/api/machines/machine-a/agent-sessions/{session_id}/events");
        let (status, body) = request(&state, Method::GET, &uri, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["last_seq"], 3);
        let events = body["events"].as_array().unwrap();
        assert_eq!(events.len(), 3);
        assert_eq!(events[0]["seq"], 1);
        assert_eq!(events[0]["event"]["type"], "agent_message_chunk");
        assert_eq!(events[0]["event"]["text"], "chunk 1");

        let (status, body) = request(
            &state,
            Method::GET,
            &format!("{uri}?from_seq=2&limit=10"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let events = body["events"].as_array().unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["seq"], 3);

        let (status, body) = request(&state, Method::GET, &format!("{uri}?limit=2"), None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["events"].as_array().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn seen_is_monotonic_and_reaches_the_bootstrap_snapshot() {
        let (state, mut cmd_rx) = state_with_machine().await;
        let (body, _) = create_session(&state, &mut cmd_rx, json!({})).await;
        let session_id = body["id"].as_str().unwrap().to_string();

        let uri = format!("/api/agent-sessions/{session_id}/seen");
        let (status, body) =
            request(&state, Method::PUT, &uri, Some(json!({"last_seen_seq": 5}))).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["last_seen_seq"], 5);

        let (status, body) =
            request(&state, Method::PUT, &uri, Some(json!({"last_seen_seq": 2}))).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["last_seen_seq"], 5, "the cursor never regresses");

        let snapshot = state.manager.snapshot_for_user("user-a").await;
        assert_eq!(snapshot.agent_session_seen.get(&session_id), Some(&5));
        assert!(snapshot
            .agent_sessions
            .iter()
            .any(|session| session.id == session_id));
    }

    #[tokio::test]
    async fn resume_only_when_down_and_passes_the_stored_acp_session_id() {
        let (state, mut cmd_rx) = state_with_machine().await;
        let (body, _) = create_session(&state, &mut cmd_rx, json!({})).await;
        let session_id = body["id"].as_str().unwrap().to_string();
        let uri = format!(
            "/api/machines/machine-a/agent-sessions/{session_id}/resume?device_id=device-a"
        );

        // Still running: resume is a conflict.
        let (status, _) = request(&state, Method::POST, &uri, None).await;
        assert_eq!(status, StatusCode::CONFLICT);

        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSessionUpdate {
                    session_id: session_id.clone(),
                    status: None,
                    title: None,
                    acp_session_id: Some("acp-9".to_string()),
                    available_models: None,
                    current_model_id: None,
                },
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSessionExited {
                    session_id: session_id.clone(),
                    reason: "process died".to_string(),
                },
            )
            .await;

        let (status, body) = request(&state, Method::POST, &uri, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["status"], "starting");
        match cmd_rx.recv().await.unwrap() {
            HubToMachine::AgentSessionStart {
                resume_acp_session_id,
                ..
            } => assert_eq!(resume_acp_session_id.as_deref(), Some("acp-9")),
            other => panic!("unexpected machine command: {other:?}"),
        }
    }

    #[tokio::test]
    async fn machine_disconnect_marks_live_sessions_disconnected() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-a",
                "user-a",
                "Machine A",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
        let (conn_id, mut cmd_rx) = state
            .manager
            .register_machine(machine("machine-a"), Some("user-a".to_string()))
            .await;
        state
            .manager
            .request_control("user-a", "machine-a", "device-a");

        let (body, _) = create_session(&state, &mut cmd_rx, json!({})).await;
        let session_id = body["id"].as_str().unwrap().to_string();

        state
            .manager
            .unregister_machine("machine-a", &conn_id)
            .await;

        let conn = state.db.get().unwrap();
        let row = crate::db::agent_sessions::find_session(&conn, &session_id)
            .unwrap()
            .unwrap();
        assert_eq!(row.status, "disconnected");
    }

    #[tokio::test]
    async fn mutating_routes_require_the_control_lease() {
        let (state, mut cmd_rx) = state_with_machine().await;
        let (body, _) = create_session(&state, &mut cmd_rx, json!({})).await;
        let session_id = body["id"].as_str().unwrap().to_string();

        let (status, _) = request(
            &state,
            Method::POST,
            &format!("/api/machines/machine-a/agent-sessions/{session_id}/prompt"),
            Some(json!({"text": "hi"})),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        // A stranger's session is a 404, not a 403.
        let (status, _) = request(
            &state,
            Method::POST,
            "/api/machines/machine-a/agent-sessions/nope/prompt?device_id=device-a",
            Some(json!({"text": "hi", "device_id": "device-a"})),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn delete_kills_the_agent_and_removes_all_rows() {
        let (state, mut cmd_rx) = state_with_machine().await;
        let (body, _) = create_session(&state, &mut cmd_rx, json!({})).await;
        let session_id = body["id"].as_str().unwrap().to_string();
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSessionEvent {
                    session_id: session_id.clone(),
                    seq: 1,
                    event: AgentEvent::UserMessage {
                        text: "hi".to_string(),
                    },
                },
            )
            .await;
        request(
            &state,
            Method::PUT,
            &format!("/api/agent-sessions/{session_id}/seen"),
            Some(json!({"last_seen_seq": 1})),
        )
        .await;

        let (status, _) = request(
            &state,
            Method::DELETE,
            &format!("/api/machines/machine-a/agent-sessions/{session_id}?device_id=device-a"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        assert!(matches!(
            cmd_rx.recv().await.unwrap(),
            HubToMachine::AgentSessionKill { session_id: id } if id == session_id
        ));

        let conn = state.db.get().unwrap();
        assert!(crate::db::agent_sessions::find_session(&conn, &session_id)
            .unwrap()
            .is_none());
        assert!(
            crate::db::agent_sessions::events_page(&conn, &session_id, 0, 10)
                .unwrap()
                .is_empty()
        );
        assert!(crate::db::agent_sessions::seen_by_user(&conn, "user-a")
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn create_with_model_forwards_it_and_stores_it_as_requested() {
        let (state, mut cmd_rx) = state_with_machine().await;

        let (body, cmd) =
            create_session(&state, &mut cmd_rx, json!({"model_id": "kimi-code/k3"})).await;
        let session_id = body["id"].as_str().unwrap().to_string();
        match cmd {
            HubToMachine::AgentSessionStart { model_id, .. } => {
                assert_eq!(model_id.as_deref(), Some("kimi-code/k3"))
            }
            other => panic!("unexpected machine command: {other:?}"),
        }

        let conn = state.db.get().unwrap();
        let row = crate::db::agent_sessions::find_session(&conn, &session_id)
            .unwrap()
            .unwrap();
        assert_eq!(row.requested_model_id.as_deref(), Some("kimi-code/k3"));
        // The requested model is not the current one until the machine
        // confirms it.
        assert_eq!(row.current_model_id, None);
    }

    #[tokio::test]
    async fn model_route_is_lease_gated_and_relays_set_model() {
        let (state, mut cmd_rx) = state_with_machine().await;
        let (body, _) = create_session(&state, &mut cmd_rx, json!({})).await;
        let session_id = body["id"].as_str().unwrap().to_string();
        let uri = format!("/api/machines/machine-a/agent-sessions/{session_id}/model");

        // No lease → 403.
        let (status, _) = request(
            &state,
            Method::POST,
            &uri,
            Some(json!({"model_id": "fake-model-b"})),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        let (status, _) = request(
            &state,
            Method::POST,
            &uri,
            Some(json!({"model_id": "fake-model-b", "device_id": "device-a"})),
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        assert!(matches!(
            cmd_rx.recv().await.unwrap(),
            HubToMachine::AgentSessionSetModel { session_id: id, model_id }
                if id == session_id && model_id == "fake-model-b"
        ));

        // A disconnected/exited session still persists the chosen model in DB so
        // the next auto-resume starts with it (serverless style, zero wasted spawn).
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSessionExited {
                    session_id: session_id.clone(),
                    reason: "gone".to_string(),
                },
            )
            .await;
        let (status, _) = request(
            &state,
            Method::POST,
            &uri,
            Some(json!({"model_id": "fake-model-c", "device_id": "device-a"})),
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        assert!(
            cmd_rx.try_recv().is_err(),
            "inactive session should persist model without sending SetModel to a dead process"
        );
        let conn = state.db.get().unwrap();
        let row = crate::db::agent_sessions::find_session(&conn, &session_id)
            .unwrap()
            .unwrap();
        assert_eq!(row.requested_model_id.as_deref(), Some("fake-model-c"));
        assert_eq!(row.current_model_id.as_deref(), Some("fake-model-c"));
    }

    #[tokio::test]
    async fn machine_model_updates_persist_and_reach_the_bootstrap_snapshot() {
        let (state, mut cmd_rx) = state_with_machine().await;
        let (body, _) = create_session(&state, &mut cmd_rx, json!({})).await;
        let session_id = body["id"].as_str().unwrap().to_string();

        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSessionUpdate {
                    session_id: session_id.clone(),
                    status: Some(offdesk_protocol::AgentSessionStatus::Idle),
                    title: None,
                    acp_session_id: Some("acp-1".to_string()),
                    available_models: Some(vec![
                        offdesk_protocol::AgentModelInfo {
                            model_id: "fake-model-a".to_string(),
                            name: "Fake Model A".to_string(),
                            description: None,
                        },
                        offdesk_protocol::AgentModelInfo {
                            model_id: "fake-model-b".to_string(),
                            name: "Fake Model B".to_string(),
                            description: Some("the other one".to_string()),
                        },
                    ]),
                    current_model_id: Some("fake-model-a".to_string()),
                },
            )
            .await;

        let snapshot = state.manager.snapshot_for_user("user-a").await;
        let session = snapshot
            .agent_sessions
            .iter()
            .find(|session| session.id == session_id)
            .expect("the session is in the snapshot");
        assert_eq!(session.current_model_id.as_deref(), Some("fake-model-a"));
        assert_eq!(session.available_models.len(), 2);
        assert_eq!(session.available_models[1].model_id, "fake-model-b");

        // A model-only update (no status) changes just the current model.
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSessionUpdate {
                    session_id: session_id.clone(),
                    status: None,
                    title: None,
                    acp_session_id: None,
                    available_models: None,
                    current_model_id: Some("fake-model-b".to_string()),
                },
            )
            .await;
        let snapshot = state.manager.snapshot_for_user("user-a").await;
        let session = snapshot
            .agent_sessions
            .iter()
            .find(|session| session.id == session_id)
            .unwrap();
        assert_eq!(session.current_model_id.as_deref(), Some("fake-model-b"));
        assert_eq!(session.available_models.len(), 2, "list untouched by None");
        assert_eq!(session.status, offdesk_protocol::AgentSessionStatus::Idle);
    }

    #[tokio::test]
    async fn prompt_auto_resumes_exited_session_with_acp_id_model_and_seq() {
        let (state, mut cmd_rx) = state_with_machine().await;
        let (body, _) = create_session(
            &state,
            &mut cmd_rx,
            json!({"agent_kind": "claude", "model_id": "claude-opus-5-5"}),
        )
        .await;
        let session_id = body["id"].as_str().unwrap().to_string();

        // Simulate prior conversation history and an explicit "exited" row status.
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSessionUpdate {
                    session_id: session_id.clone(),
                    status: Some(offdesk_protocol::AgentSessionStatus::Idle),
                    title: None,
                    acp_session_id: Some("claude-sess-77".to_string()),
                    available_models: None,
                    current_model_id: Some("claude-opus-5-5".to_string()),
                },
            )
            .await;
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSessionEvent {
                    session_id: session_id.clone(),
                    seq: 12,
                    event: AgentEvent::AgentMessageChunk {
                        text: "previous reply".to_string(),
                    },
                },
            )
            .await;
        {
            let conn = state.db.get().unwrap();
            conn.execute(
                "UPDATE agent_sessions SET status = 'exited' WHERE id = ?1",
                rusqlite::params![&session_id],
            )
            .unwrap();
        }

        // Sending a prompt via the session-id route auto-resumes + forwards prompt.
        let (status, body) = request(
            &state,
            Method::POST,
            &format!("/api/agent-sessions/{session_id}/prompt"),
            Some(json!({"text": "continue where we left off", "device_id": "device-a"})),
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT, "auto-resume prompt failed: {body}");

        match cmd_rx.recv().await.unwrap() {
            HubToMachine::AgentSessionStart {
                session_id: start_sid,
                agent_kind,
                cwd,
                resume_acp_session_id,
                model_id,
                initial_seq,
                ..
            } => {
                assert_eq!(start_sid, session_id);
                assert_eq!(agent_kind, offdesk_protocol::AgentKind::Claude);
                assert_eq!(cwd, "/work/repo");
                assert_eq!(resume_acp_session_id.as_deref(), Some("claude-sess-77"));
                assert_eq!(model_id.as_deref(), Some("claude-opus-5-5"));
                // Hub allocates monotonic seq=1 independently of machine seq=12.
                assert_eq!(initial_seq, Some(1));
            }
            other => panic!("expected AgentSessionStart first, got {other:?}"),
        }

        match cmd_rx.recv().await.unwrap() {
            HubToMachine::AgentSessionPrompt {
                session_id: prompt_sid,
                text,
                ..
            } => {
                assert_eq!(prompt_sid, session_id);
                assert_eq!(text, "continue where we left off");
            }
            other => panic!("expected AgentSessionPrompt second, got {other:?}"),
        }

        let conn = state.db.get().unwrap();
        let row = crate::db::agent_sessions::find_session(&conn, &session_id)
            .unwrap()
            .unwrap();
        assert_eq!(row.status, "starting");
    }

    #[tokio::test]
    async fn set_model_by_id_persists_model_with_effort_and_survives_resume() {
        let (state, mut cmd_rx) = state_with_machine().await;
        let (body, _) = create_session(
            &state,
            &mut cmd_rx,
            json!({"agent_kind": "codex"}),
        )
        .await;
        let session_id = body["id"].as_str().unwrap().to_string();

        let (status, body) = request(
            &state,
            Method::POST,
            &format!("/api/agent-sessions/{session_id}/model"),
            Some(json!({
                "model_id": "gpt-6.3-astra",
                "effort": "high",
                "device_id": "device-a"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT, "set model failed: {body}");

        match cmd_rx.recv().await.unwrap() {
            HubToMachine::AgentSessionSetModel {
                session_id: sid,
                model_id,
            } => {
                assert_eq!(sid, session_id);
                assert_eq!(model_id, "gpt-6.3-astra::high");
            }
            other => panic!("expected AgentSessionSetModel, got {other:?}"),
        }

        {
            let conn = state.db.get().unwrap();
            let row = crate::db::agent_sessions::find_session(&conn, &session_id)
                .unwrap()
                .unwrap();
            assert_eq!(row.requested_model_id.as_deref(), Some("gpt-6.3-astra::high"));
            assert_eq!(row.current_model_id.as_deref(), Some("gpt-6.3-astra::high"));
        }

        // After idle exit, auto-resume sends the persisted model+effort back to the node.
        state
            .manager
            .handle_machine_message(
                "machine-a",
                MachineToHub::AgentSessionExited {
                    session_id: session_id.clone(),
                    reason: "idle release".to_string(),
                },
            )
            .await;
        let (status, _) = request(
            &state,
            Method::POST,
            &format!("/api/agent-sessions/{session_id}/prompt"),
            Some(json!({"text": "next turn", "device_id": "device-a"})),
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT);

        match cmd_rx.recv().await.unwrap() {
            HubToMachine::AgentSessionStart { model_id, .. } => {
                assert_eq!(model_id.as_deref(), Some("gpt-6.3-astra::high"));
            }
            other => panic!("expected AgentSessionStart with persisted model, got {other:?}"),
        }
        assert!(matches!(
            cmd_rx.recv().await.unwrap(),
            HubToMachine::AgentSessionPrompt { text, .. } if text == "next turn"
        ));
    }

    #[tokio::test]
    async fn open_terminal_builds_resume_commands_for_claude_codex_and_antigravity() {
        assert_eq!(
            super::build_open_terminal_command(
                offdesk_protocol::AgentKind::Claude,
                Some("sess-claude-1"),
            ),
            "claude --resume sess-claude-1"
        );
        assert_eq!(
            super::build_open_terminal_command(offdesk_protocol::AgentKind::Claude, None),
            "claude"
        );
        assert_eq!(
            super::build_open_terminal_command(
                offdesk_protocol::AgentKind::Codex,
                Some("thread-codex-2"),
            ),
            "codex resume thread-codex-2"
        );
        assert_eq!(
            super::build_open_terminal_command(offdesk_protocol::AgentKind::Codex, Some("   ")),
            "codex"
        );
        assert_eq!(
            super::build_open_terminal_command(
                offdesk_protocol::AgentKind::Antigravity,
                Some("conv-agy-3"),
            ),
            "agy --conversation conv-agy-3"
        );
        assert_eq!(
            super::build_open_terminal_command(offdesk_protocol::AgentKind::Antigravity, None),
            "agy"
        );

        let (state, mut cmd_rx) = state_with_machine().await;

        let cases = [
            ("claude", Some("sess-claude-1"), "claude --resume sess-claude-1"),
            ("codex", Some("thread-codex-2"), "codex resume thread-codex-2"),
            ("antigravity", Some("conv-agy-3"), "agy --conversation conv-agy-3"),
            ("claude", None, "claude"),
        ];

        for (idx, (kind, acp_id, expected_cmd)) in cases.iter().enumerate() {
            let (body, _) =
                create_session(&state, &mut cmd_rx, json!({"agent_kind": kind})).await;
            let session_id = body["id"].as_str().unwrap().to_string();
            if let Some(acp) = acp_id {
                state
                    .manager
                    .handle_machine_message(
                        "machine-a",
                        MachineToHub::AgentSessionUpdate {
                            session_id: session_id.clone(),
                            status: Some(offdesk_protocol::AgentSessionStatus::Idle),
                            title: None,
                            acp_session_id: Some((*acp).to_string()),
                            available_models: None,
                            current_model_id: None,
                        },
                    )
                    .await;
            }

            // Lease check: missing device_id is 403.
            let (status, _) = request(
                &state,
                Method::POST,
                &format!("/api/agent-sessions/{session_id}/open-terminal"),
                Some(json!({})),
            )
            .await;
            assert_eq!(status, StatusCode::FORBIDDEN);

            // Spawn fake machine responder for CreateTerminal.
            let mgr = state.manager.clone();
            let expected_term_id = format!("term-open-{idx}");
            let term_id_for_task = expected_term_id.clone();
            let expected_cmd_owned = (*expected_cmd).to_string();
            let responder = tokio::spawn(async move {
                let cmd = cmd_rx.recv().await.expect("CreateTerminal command");
                match cmd {
                    HubToMachine::CreateTerminal {
                        request_id,
                        cwd,
                        startup_command,
                        ..
                    } => {
                        assert_eq!(cwd, "/work/repo");
                        assert_eq!(startup_command.as_deref(), Some(expected_cmd_owned.as_str()));
                        mgr.handle_machine_message(
                            "machine-a",
                            MachineToHub::TerminalCreated {
                                request_id,
                                terminal_id: term_id_for_task,
                                title: "resumed".to_string(),
                                cwd,
                                cols: 120,
                                rows: 36,
                            },
                        )
                        .await;
                    }
                    other => panic!("expected CreateTerminal, got {other:?}"),
                }
                cmd_rx
            });

            let (status, body) = request(
                &state,
                Method::POST,
                &format!("/api/agent-sessions/{session_id}/open-terminal"),
                Some(json!({"device_id": "device-a"})),
            )
            .await;
            cmd_rx = responder.await.unwrap();

            assert_eq!(status, StatusCode::OK, "open-terminal failed for {kind}: {body}");
            assert_eq!(body["terminal_id"], expected_term_id);
            assert_eq!(body["machine_id"], "machine-a");
            assert_eq!(body["agent_kind"], *kind);
        }
    }

    #[tokio::test]
    async fn prompt_auto_resume_injects_offdesk_terminal_id_for_linked_terminal_bot() {
        let (state, mut cmd_rx) = state_with_machine().await;

        let (status, created) = request(
            &state,
            Method::POST,
            "/api/machines/machine-a/agent-sessions",
            Some(json!({
                "agent_kind": "claude",
                "cwd": "/work/repo",
                "device_id": "device-a"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let session_id = created["id"].as_str().unwrap().to_string();
        let _ = cmd_rx.recv().await.unwrap();

        // Bind this structured session to a Terminal Bot with terminal_id = "term-bot-7"
        // and mark the session disconnected so POST /prompt triggers auto-resume.
        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-bot-7",
                "machine-a",
                "bot",
                "/work/repo",
                120,
                36,
            )
            .unwrap();
            let bot = crate::db::terminal_bots::adopt_terminal(
                &conn,
                "user-a",
                &crate::db::terminal_bots::AdoptRequest {
                    terminal_id: "term-bot-7",
                    name: "BotSeven",
                    role: None,
                    handle: Some("bot-seven"),
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            crate::db::terminal_bots::update_bot_runtime_mode(
                &conn,
                &bot.id,
                "structured",
                Some(&session_id),
            )
            .unwrap();
            crate::db::agent_sessions::apply_update(
                &conn,
                &session_id,
                Some(offdesk_protocol::AgentSessionStatus::Disconnected),
                None,
                Some("claude-conv-7"),
                None,
                None,
            )
            .unwrap();
        }

        let (status, _) = request(
            &state,
            Method::POST,
            &format!("/api/agent-sessions/{session_id}/prompt"),
            Some(json!({
                "text": "check status",
                "device_id": "device-a"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT);

        match cmd_rx.recv().await.unwrap() {
            HubToMachine::AgentSessionStart {
                session_id: sid,
                env_vars,
                resume_acp_session_id,
                ..
            } => {
                assert_eq!(sid, session_id);
                assert_eq!(resume_acp_session_id.as_deref(), Some("claude-conv-7"));
                assert_eq!(
                    env_vars.get("OFFDESK_TERMINAL_ID").map(String::as_str),
                    Some("term-bot-7")
                );
            }
            other => panic!("expected AgentSessionStart with OFFDESK_TERMINAL_ID, got {other:?}"),
        }
        assert!(matches!(
            cmd_rx.recv().await.unwrap(),
            HubToMachine::AgentSessionPrompt { text, .. } if text == "check status"
        ));
    }

    #[tokio::test]
    async fn patch_renames_and_delete_detaches_bot_clone_and_side_chat() {
        let (state, mut cmd_rx) = state_with_machine().await;
        let (status, created) = request(
            &state,
            Method::POST,
            "/api/machines/machine-a/agent-sessions",
            Some(json!({
                "agent_kind": "antigravity",
                "cwd": "/work",
                "title": "Bot Clone",
                "device_id": "device-a"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{created}");
        let clone_id = created["id"].as_str().unwrap().to_string();
        let _ = cmd_rx.recv().await.unwrap();

        // Attach to a structured Bot AND register as a side_chat
        let bot_id = {
            let conn = state.db.get().unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-primary",
                "machine-a",
                "primary",
                "/work",
                120,
                36,
            )
            .unwrap();
            let bot = crate::db::terminal_bots::adopt_terminal(
                &conn,
                "user-a",
                &crate::db::terminal_bots::AdoptRequest {
                    terminal_id: "term-primary",
                    name: "CloneOwner",
                    role: None,
                    handle: Some("clone-owner"),
                    space_id: None,
                    is_manager: false,
                },
            )
            .unwrap();
            crate::db::terminal_bots::update_bot_runtime_mode(
                &conn,
                &bot.id,
                "structured",
                Some("sess-primary"),
            )
            .unwrap();
            crate::db::terminal_bots::attach_session(
                &conn,
                "user-a",
                &bot.id,
                &clone_id,
                Some("ODK-99"),
            )
            .unwrap();
            crate::db::side_chats::register(&conn, "user-a", &clone_id, "sess-primary").unwrap();
            bot.id
        };

        // PATCH renames the structured session
        let (status, renamed) = request(
            &state,
            Method::PATCH,
            &format!("/api/machines/machine-a/agent-sessions/{clone_id}"),
            Some(json!({
                "title": "Renamed Clone",
                "device_id": "device-a"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{renamed}");
        assert_eq!(renamed["title"].as_str(), Some("Renamed Clone"));

        // Verify list_sessions_by_bot picks up the structured session title
        {
            let conn = state.db.get().unwrap();
            let sessions_map =
                crate::db::terminal_bots::list_sessions_by_bot(&conn, "user-a").unwrap();
            let bot_sessions = sessions_map.get(&bot_id).unwrap();
            let link = bot_sessions
                .iter()
                .find(|s| s.terminal_id == clone_id)
                .unwrap();
            assert_eq!(link.title.as_deref(), Some("Renamed Clone"));
        }

        // DELETE cleans up both terminal_bot_sessions and side_chats without archiving the Bot
        let (status, body) = request(
            &state,
            Method::DELETE,
            &format!("/api/machines/machine-a/agent-sessions/{clone_id}?device_id=device-a"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT, "{body}");

        {
            let conn = state.db.get().unwrap();
            let sessions_map =
                crate::db::terminal_bots::list_sessions_by_bot(&conn, "user-a").unwrap();
            assert!(
                !sessions_map
                    .get(&bot_id)
                    .is_some_and(|list| list.iter().any(|s| s.terminal_id == clone_id)),
                "deleted structured clone must be detached from terminal_bot_sessions"
            );
            assert!(
                crate::db::side_chats::find(&conn, "user-a", &clone_id)
                    .unwrap()
                    .is_none(),
                "deleted structured clone must be removed from side_chats"
            );
            let bot = crate::db::terminal_bots::get_bot(&conn, "user-a", &bot_id)
                .unwrap()
                .unwrap();
            assert!(bot.archived_at.is_none(), "Bot must stay active");
            assert_eq!(bot.structured_session_id.as_deref(), Some("sess-primary"));
        }
    }

    async fn request_full_as(
        state: &AppState,
        user_id: &str,
        method: Method,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let token = sign_jwt(user_id, &state.jwt_secret);
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"));
        let body = match body {
            Some(value) => {
                builder = builder.header(header::CONTENT_TYPE, "application/json");
                Body::from(value.to_string())
            }
            None => Body::empty(),
        };
        let app = super::router()
            .merge(crate::routes::terminal_bots::router())
            .merge(crate::routes::bot_dossier::router())
            .with_state(state.clone());
        let response = app.oneshot(builder.body(body).unwrap()).await.unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let body = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes)
                .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()))
        };
        (status, body)
    }

    #[tokio::test]
    async fn shared_space_member_structured_agent_sessions_end_to_end() {
        use crate::db::agent_sessions;
        use offdesk_protocol::{AgentKind, AgentSessionStatus};
        let (state, mut cmd_rx) = state_with_machine().await;

        // Seed owner (user-a), Space member (user-member), outsider (user-outsider),
        // shared Space ("sp-shared"), private Space ("sp-private"), and Bots in each.
        let (shared_bot_id, shared_primary_sid, private_sid, archived_sid) = {
            let conn = state.db.get().unwrap();
            for (uid, name) in [
                ("user-member", "Colleague Bob"),
                ("user-outsider", "Outsider Eve"),
            ] {
                crate::db::users::create_user(&conn, uid, "test", uid, name, None, "user")
                    .unwrap();
            }
            crate::db::spaces::create_space(
                &conn,
                "sp-shared",
                "user-a",
                "Team Space",
                None,
                None,
                None,
                0,
            )
            .unwrap();
            crate::db::spaces::create_space(
                &conn,
                "sp-private",
                "user-a",
                "Private Space",
                None,
                None,
                None,
                1,
            )
            .unwrap();
            crate::db::space_members::add_member(&conn, "sp-shared", "user-member").unwrap();

            // Shared structured Bot with an existing structured session
            crate::db::terminal_sessions::insert(
                &conn,
                "term-shared-dormant",
                "machine-a",
                "dormant",
                "/work/project",
                120,
                36,
            )
            .unwrap();
            let shared_bot = crate::db::terminal_bots::adopt_terminal(
                &conn,
                "user-a",
                &crate::db::terminal_bots::AdoptRequest {
                    terminal_id: "term-shared-dormant",
                    name: "AlphaBot",
                    role: Some("Project assistant"),
                    handle: Some("alpha-bot"),
                    space_id: Some("sp-shared"),
                    is_manager: false,
                },
            )
            .unwrap();
            let shared_sid = "sess-alpha-main".to_string();
            agent_sessions::insert_session(
                &conn,
                &shared_sid,
                "user-a",
                "machine-a",
                AgentKind::Antigravity,
                "/work/project",
                "AlphaBot",
                AgentSessionStatus::Disconnected,
                true,
                None,
                None,
            )
            .unwrap();
            agent_sessions::apply_update(
                &conn,
                &shared_sid,
                None,
                None,
                Some("acp-alpha-1"),
                None,
                None,
            )
            .unwrap();
            agent_sessions::insert_event(
                &conn,
                &shared_sid,
                1,
                &serde_json::to_string(&offdesk_protocol::AgentEvent::AgentMessageChunk {
                    text: "Initial update".into(),
                })
                .unwrap(),
            )
            .unwrap();
            agent_sessions::bump_last_event_seq(&conn, &shared_sid, 1).unwrap();
            crate::db::terminal_bots::update_bot_runtime_mode(
                &conn,
                &shared_bot.id,
                "structured",
                Some(&shared_sid),
            )
            .unwrap();

            // Private Space structured session (must NEVER be visible to user-member)
            let priv_sid = "sess-private-1".to_string();
            agent_sessions::insert_session(
                &conn,
                &priv_sid,
                "user-a",
                "machine-a",
                AgentKind::Claude,
                "/work/private",
                "Private Bot",
                AgentSessionStatus::Idle,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::bot_items::update_bot_profile(
                &conn,
                "user-a",
                &priv_sid,
                crate::db::bot_items::BotProfilePatch {
                    handle: None,
                    space_id: Some(Some("sp-private")),
                    persistent: Some(true),
                },
            )
            .unwrap();

            // Archived Bot inside sp-shared (must NEVER be visible to user-member)
            let arch_sid = "sess-archived-1".to_string();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-archived",
                "machine-a",
                "old",
                "/work/old",
                120,
                36,
            )
            .unwrap();
            let arch_bot = crate::db::terminal_bots::adopt_terminal(
                &conn,
                "user-a",
                &crate::db::terminal_bots::AdoptRequest {
                    terminal_id: "term-archived",
                    name: "Archived Bot",
                    role: None,
                    handle: Some("archived-bot"),
                    space_id: Some("sp-shared"),
                    is_manager: false,
                },
            )
            .unwrap();
            agent_sessions::insert_session(
                &conn,
                &arch_sid,
                "user-a",
                "machine-a",
                AgentKind::Antigravity,
                "/work/old",
                "Archived Bot",
                AgentSessionStatus::Disconnected,
                true,
                None,
                None,
            )
            .unwrap();
            crate::db::bot_items::update_bot_profile(
                &conn,
                "user-a",
                &arch_sid,
                crate::db::bot_items::BotProfilePatch {
                    handle: None,
                    space_id: Some(Some("sp-shared")),
                    persistent: Some(true),
                },
            )
            .unwrap();
            crate::db::terminal_bots::update_bot_runtime_mode(
                &conn,
                &arch_bot.id,
                "structured",
                Some(&arch_sid),
            )
            .unwrap();
            crate::db::terminal_bots::archive_bot(&conn, "user-a", &arch_bot.id).unwrap();

            (shared_bot.id, shared_sid, priv_sid, arch_sid)
        };

        // 1. Space Member sees ONLY the shared Bot's structured session in list & bootstrap
        //    (and gets machine-a in bootstrap even without live PTY terminals).
        let (status, list) =
            request_full_as(&state, "user-member", Method::GET, "/api/agent-sessions", None).await;
        assert_eq!(status, StatusCode::OK, "{list}");
        let ids: Vec<&str> = list
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|s| s["id"].as_str())
            .collect();
        assert_eq!(ids, vec![shared_primary_sid.as_str()]);

        let snap = state.manager.snapshot_for_user("user-member").await;
        let snap_ids: Vec<&str> = snap.agent_sessions.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(snap_ids, vec![shared_primary_sid.as_str()]);
        assert!(
            snap.machines.iter().any(|m| m.id == "machine-a"),
            "shared structured Bot's machine must appear in Space Member bootstrap"
        );

        // Outsider sees nothing
        let (status, outsider_list) =
            request_full_as(&state, "user-outsider", Method::GET, "/api/agent-sessions", None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(outsider_list.as_array().unwrap().len(), 0);

        // 2. Space Member can read events & mark seen on shared session, NOT private/archived
        let (status, ev_page) = request_full_as(
            &state,
            "user-member",
            Method::GET,
            &format!("/api/machines/machine-a/agent-sessions/{shared_primary_sid}/events"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{ev_page}");
        assert_eq!(ev_page["events"].as_array().unwrap().len(), 1);

        let (status, _) = request_full_as(
            &state,
            "user-member",
            Method::GET,
            &format!("/api/machines/machine-a/agent-sessions/{private_sid}/events"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let (status, _) = request_full_as(
            &state,
            "user-member",
            Method::GET,
            &format!("/api/machines/machine-a/agent-sessions/{archived_sid}/events"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let (status, seen_body) = request_full_as(
            &state,
            "user-member",
            Method::PUT,
            &format!("/api/agent-sessions/{shared_primary_sid}/seen"),
            Some(json!({ "last_seen_seq": 1 })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{seen_body}");
        assert_eq!(seen_body["last_seen_seq"], 1);

        // 3. Space Member prompts disconnected shared session -> auto-resumes + prepends [来自: Colleague Bob]
        //    without needing Owner's control lease!
        let (status, body) = request_full_as(
            &state,
            "user-member",
            Method::POST,
            &format!("/api/machines/machine-a/agent-sessions/{shared_primary_sid}/prompt"),
            Some(json!({ "text": "现在项目什么情况？" })),
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT, "{body}");

        match cmd_rx.recv().await.unwrap() {
            HubToMachine::AgentSessionStart {
                session_id,
                resume_acp_session_id,
                ..
            } => {
                assert_eq!(session_id, shared_primary_sid);
                assert_eq!(resume_acp_session_id.as_deref(), Some("acp-alpha-1"));
            }
            other => panic!("expected auto-resume AgentSessionStart, got {other:?}"),
        }
        match cmd_rx.recv().await.unwrap() {
            HubToMachine::AgentSessionPrompt { session_id, text, .. } => {
                assert_eq!(session_id, shared_primary_sid);
                assert_eq!(text, "[来自: Colleague Bob] 现在项目什么情况？");
            }
            other => panic!("expected AgentSessionPrompt, got {other:?}"),
        }

        // 4. Space Member can open a new thread in sp-shared and attach it to shared Bot,
        //    AND both Member & Owner receive WS fanout for shared session events.
        let mut ws_rx = state.manager.subscribe_events_live("user-member");

        // Missing or wrong space_id is strictly rejected (404 Machine not found)
        let (status, _) = request_full_as(
            &state,
            "user-member",
            Method::POST,
            "/api/machines/machine-a/agent-sessions",
            Some(json!({
                "agent_kind": "antigravity",
                "cwd": "/work/project",
                "title": "No space"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let (status, _) = request_full_as(
            &state,
            "user-member",
            Method::POST,
            "/api/machines/machine-a/agent-sessions",
            Some(json!({
                "agent_kind": "antigravity",
                "cwd": "/work/project",
                "title": "Wrong space",
                "space_id": "sp-private"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let (status, created) = request_full_as(
            &state,
            "user-member",
            Method::POST,
            "/api/machines/machine-a/agent-sessions",
            Some(json!({
                "agent_kind": "antigravity",
                "cwd": "/work/project",
                "title": "Member new topic",
                "space_id": "sp-shared",
                "bot": true
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{created}");
        let new_sid = created["id"].as_str().unwrap().to_string();
        let _ = cmd_rx.recv().await.unwrap();

        // Attach new session to shared Bot as Space Member
        let (status, attached) = request_full_as(
            &state,
            "user-member",
            Method::POST,
            &format!("/api/terminal-bots/{shared_bot_id}/sessions"),
            Some(json!({ "terminal_id": new_sid })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{attached}");
        assert_eq!(attached["shared_role"].as_str(), Some("member"));

        // Verify WS fanout delivered AgentSessionCreated to BOTH owner and member
        let mut saw_owner_created = false;
        let mut saw_member_created = false;
        while let Ok(env) = ws_rx.receiver.try_recv() {
            if let offdesk_protocol::BrowserEvent::AgentSessionCreated { session } = env.event {
                if session.id == new_sid {
                    if env.target_user_id.as_deref() == Some("user-a") {
                        saw_owner_created = true;
                    } else if env.target_user_id.as_deref() == Some("user-member") {
                        saw_member_created = true;
                    }
                }
            }
        }
        assert!(saw_owner_created, "owner must receive AgentSessionCreated");
        assert!(saw_member_created, "Space Member must receive AgentSessionCreated");

        // 5. Space Member has read-only access to Bot dossier, but cannot mutate dossier
        let (status, dossier) = request_full_as(
            &state,
            "user-member",
            Method::GET,
            &format!("/api/terminal-bots/{shared_bot_id}/dossier"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{dossier}");

        let (status, _) = request_full_as(
            &state,
            "user-member",
            Method::PUT,
            &format!("/api/terminal-bots/{shared_bot_id}/soul"),
            Some(json!({ "text": "hijacked" })),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // 6. Owner-only destructive / shell-escape routes stay strictly blocked for Space Member
        let (status, _) = request_full_as(
            &state,
            "user-member",
            Method::DELETE,
            &format!("/api/machines/machine-a/agent-sessions/{shared_primary_sid}"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let (status, _) = request_full_as(
            &state,
            "user-member",
            Method::POST,
            &format!("/api/machines/machine-a/agent-sessions/{shared_primary_sid}/open-terminal"),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let (status, _) = request_full_as(
            &state,
            "user-member",
            Method::POST,
            &format!("/api/machines/machine-a/agent-sessions/{shared_primary_sid}/model"),
            Some(json!({ "model_id": "expensive-model" })),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn concurrent_prompts_single_flight_auto_resume_and_create_rolls_back_offline() {
        let (state, mut cmd_rx) = state_with_machine().await;

        // 1. Create on offline machine rolls back inserted row cleanly.
        {
            let conn = state.db.get().unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "machine-offline",
                "user-a",
                "Offline Box",
                Some("linux"),
                Some("/tmp"),
            )
            .unwrap();
        }
        state
            .manager
            .request_control("user-a", "machine-offline", "device-a");
        let (status, _) = request(
            &state,
            Method::POST,
            "/api/machines/machine-offline/agent-sessions",
            Some(json!({
                "agent_kind": "claude",
                "cwd": "/work/repo",
                "device_id": "device-a"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
        {
            let conn = state.db.get().unwrap();
            let sessions = crate::db::agent_sessions::find_sessions_by_user(&conn, "user-a")
                .unwrap();
            assert!(
                sessions.is_empty(),
                "failed AgentSessionStart must roll back DB insert"
            );
        }

        // 2. Concurrent prompts on a disconnected session only emit ONE AgentSessionStart.
        let sid = "sess-concurrent-resume";
        {
            let conn = state.db.get().unwrap();
            crate::db::agent_sessions::insert_session(
                &conn,
                sid,
                "user-a",
                "machine-a",
                offdesk_protocol::AgentKind::Claude,
                "/work/repo",
                "Concurrent",
                offdesk_protocol::AgentSessionStatus::Disconnected,
                true,
                None,
                Some("claude-sonnet-4-5"),
            )
            .unwrap();
        }

        let uri = format!("/api/machines/machine-a/agent-sessions/{sid}/prompt");
        let (r1, r2) = tokio::join!(
            request(
                &state,
                Method::POST,
                &uri,
                Some(json!({ "text": "first prompt", "device_id": "device-a" }))
            ),
            request(
                &state,
                Method::POST,
                &uri,
                Some(json!({ "text": "second prompt", "device_id": "device-a" }))
            ),
        );
        assert_eq!(r1.0, StatusCode::NO_CONTENT);
        assert_eq!(r2.0, StatusCode::NO_CONTENT);

        let mut start_count = 0usize;
        let mut prompts = Vec::new();
        while let Ok(cmd) = cmd_rx.try_recv() {
            match cmd {
                HubToMachine::AgentSessionStart { session_id, .. } => {
                    assert_eq!(session_id, sid);
                    start_count += 1;
                }
                HubToMachine::AgentSessionPrompt { session_id, text, .. } => {
                    assert_eq!(session_id, sid);
                    prompts.push(text);
                }
                other => panic!("unexpected command: {other:?}"),
            }
        }
        assert_eq!(
            start_count, 1,
            "single-flight lock must send exactly one AgentSessionStart"
        );
        prompts.sort();
        assert_eq!(prompts, vec!["first prompt", "second prompt"]);
    }
}
