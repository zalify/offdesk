use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::Json,
    routing::get,
    Router,
};
use offdesk_protocol::{AgentKind, AgentSessionInfo, AgentSessionStatus, HubToMachine};
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::db::agent_sessions::{self, row_to_info};
use crate::db::bot_items;
use crate::db::space_coordinator::{
    self, SpaceBotDirectoryEntry, DEFAULT_COORDINATOR_HANDLE, DEFAULT_COORDINATOR_SOUL,
    DEFAULT_COORDINATOR_TITLE,
};
use crate::AppState;

type ApiErr = (StatusCode, Json<serde_json::Value>);

fn err_resp(status: StatusCode, msg: impl Into<String>) -> ApiErr {
    (status, Json(serde_json::json!({ "error": msg.into() })))
}

fn db_err(e: impl std::fmt::Display) -> ApiErr {
    err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}"))
}

#[derive(Serialize)]
struct SpaceCoordinatorResponse {
    space_id: String,
    coordinator: Option<AgentSessionInfo>,
    directory: Vec<SpaceBotDirectoryEntry>,
}

#[derive(Deserialize)]
struct PutSpaceCoordinatorRequest {
    /// Promote an existing Bot session owned by the caller to be the Space coordinator.
    #[serde(default)]
    session_id: Option<String>,
    /// Auto-provision a new default "Offdesk Bot" coordinator on this machine.
    #[serde(default)]
    machine_id: Option<String>,
    #[serde(default)]
    agent_kind: Option<AgentKind>,
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    handle: Option<String>,
    #[serde(default)]
    auto_run: Option<bool>,
    #[serde(default)]
    model_id: Option<String>,
    #[serde(default)]
    device_id: Option<String>,
}

fn title_from_cwd(cwd: &str) -> String {
    cwd.trim_end_matches('/')
        .rsplit('/')
        .next()
        .filter(|segment| !segment.is_empty())
        .unwrap_or(cwd)
        .to_string()
}

async fn get_coordinator(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(space_id): Path<String>,
) -> Result<Json<SpaceCoordinatorResponse>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let _space = crate::db::spaces::get_space(&conn, &auth_user.user_id, &space_id)
        .map_err(db_err)?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Space not found"))?;

    let coordinator = space_coordinator::find_space_coordinator(&conn, &auth_user.user_id, &space_id)
        .map_err(db_err)?
        .map(|row| row_to_info(&row));
    let directory =
        space_coordinator::list_space_bot_directory(&conn, &auth_user.user_id, &space_id)
            .map_err(db_err)?;

    Ok(Json(SpaceCoordinatorResponse {
        space_id,
        coordinator,
        directory,
    }))
}

async fn put_coordinator(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(space_id): Path<String>,
    Json(req): Json<PutSpaceCoordinatorRequest>,
) -> Result<Json<SpaceCoordinatorResponse>, ApiErr> {
    let space = {
        let conn = state.db.get().map_err(db_err)?;
        crate::db::spaces::get_space(&conn, &auth_user.user_id, &space_id)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Space not found"))?
    };

    // Mode A: Promote an existing owned Bot session.
    if let Some(session_id) = req
        .session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let mut conn = state.db.get().map_err(db_err)?;
        let prev = space_coordinator::find_space_coordinator(&conn, &auth_user.user_id, &space_id)
            .map_err(db_err)?;
        let promoted = space_coordinator::set_space_coordinator(
            &mut conn,
            &auth_user.user_id,
            &space_id,
            session_id,
        )
        .map_err(db_err)?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot session not found"))?;

        if let Some(prev_row) = prev {
            if prev_row.id != promoted.id {
                if let Ok(Some(demoted)) = agent_sessions::find_session(&conn, &prev_row.id) {
                    state
                        .manager
                        .publish_agent_session_updated(&auth_user.user_id, row_to_info(&demoted));
                }
            }
        }
        let info = row_to_info(&promoted);
        state
            .manager
            .publish_agent_session_updated(&auth_user.user_id, info.clone());

        let directory =
            space_coordinator::list_space_bot_directory(&conn, &auth_user.user_id, &space_id)
                .map_err(db_err)?;
        return Ok(Json(SpaceCoordinatorResponse {
            space_id,
            coordinator: Some(info),
            directory,
        }));
    }

    // Mode B: Auto-provision a default "Offdesk Bot" coordinator on a machine.
    let machine_id = req
        .machine_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            err_resp(
                StatusCode::BAD_REQUEST,
                "Provide either session_id (to promote) or machine_id + cwd (to provision)",
            )
        })?
        .to_string();

    let cwd = req
        .cwd
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(space.default_cwd.as_deref())
        .ok_or_else(|| {
            err_resp(
                StatusCode::BAD_REQUEST,
                "cwd is required when Space has no default_cwd",
            )
        })?
        .to_string();

    let agent_kind = req.agent_kind.unwrap_or(AgentKind::Claude);
    let title = req
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_COORDINATOR_TITLE)
        .to_string();
    let handle = req
        .handle
        .as_deref()
        .map(crate::bot_routing::bot_handle_slug)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_COORDINATOR_HANDLE.to_string());

    // A machine can be connected before any terminal created its DB row, which would
    // otherwise surface as "Machine not found" for a brand-new user.
    crate::routes::terminals::ensure_machine_row(&state, &auth_user.user_id, &machine_id)
        .await
        .map_err(|(status, msg)| err_resp(status, msg))?;

    let (auto_run, env_vars, dir_entries, live_ctx) = {
        let conn = state.db.get().map_err(db_err)?;
        let machine = crate::db::machines::find_machine_by_id(&conn, &machine_id)
            .map_err(db_err)?
            .filter(|m| m.user_id == auth_user.user_id)
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Machine not found"))?;

        let controller_device_id = state.manager.get_controller(&auth_user.user_id, &machine_id);
        if !crate::routes::terminals::control_action_allowed(
            controller_device_id.as_deref(),
            req.device_id.as_deref(),
        ) {
            return Err(err_resp(StatusCode::FORBIDDEN, "Control required"));
        }

        let auto_run = req.auto_run.unwrap_or(!machine.production);
        let vault_key = crate::db::vault::derive_vault_key(&state.jwt_secret);
        let project_group = title_from_cwd(&cwd);
        let env_vars = crate::db::vault::resolve_env_for_project(
            &conn,
            &vault_key,
            &auth_user.user_id,
            &project_group,
        );
        let dir_entries =
            space_coordinator::list_space_bot_directory(&conn, &auth_user.user_id, &space_id)
                .map_err(db_err)?;
        let live_ctx = space_coordinator::build_space_live_context_block(
            &conn,
            &auth_user.user_id,
            &space_id,
            &space.name,
        );
        (auto_run, env_vars, dir_entries, live_ctx)
    };

    let session_id = uuid::Uuid::new_v4().to_string();
    let dir_block = space_coordinator::format_space_directory_block(&space.name, &dir_entries);
    let base_prompt = bot_items::build_bot_system_prompt_extra(
        Some(DEFAULT_COORDINATOR_SOUL),
        None,
        &cwd,
        Some(&handle),
    );
    let mut parts: Vec<String> = Vec::new();
    if let Some(base) = base_prompt {
        parts.push(base);
    }
    parts.push(dir_block);
    if !live_ctx.is_empty() {
        parts.push(live_ctx);
    }
    let system_prompt_extra = Some(parts.join("\n\n"));

    state
        .manager
        .send_to_machine(
            &machine_id,
            HubToMachine::AgentSessionStart {
                session_id: session_id.clone(),
                agent_kind,
                cwd: cwd.clone(),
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
        .map_err(|e| err_resp(StatusCode::CONFLICT, e))?;

    let mut conn = state.db.get().map_err(db_err)?;
    let prev = space_coordinator::find_space_coordinator(&conn, &auth_user.user_id, &space_id)
        .map_err(db_err)?;

    agent_sessions::insert_session(
        &conn,
        &session_id,
        &auth_user.user_id,
        &machine_id,
        agent_kind,
        &cwd,
        &title,
        AgentSessionStatus::Starting,
        auto_run,
        None,
        req.model_id.as_deref(),
    )
    .map_err(db_err)?;

    bot_items::update_bot_profile(
        &conn,
        &auth_user.user_id,
        &session_id,
        bot_items::BotProfilePatch {
            handle: Some(Some(&handle)),
            space_id: Some(Some(&space_id)),
            persistent: Some(true),
        },
    )
    .map_err(db_err)?;
    bot_items::set_bot_soul(&conn, &auth_user.user_id, &session_id, DEFAULT_COORDINATOR_SOUL)
        .map_err(db_err)?;

    let promoted = space_coordinator::set_space_coordinator(
        &mut conn,
        &auth_user.user_id,
        &space_id,
        &session_id,
    )
    .map_err(db_err)?
    .expect("newly inserted bot exists");

    if let Some(prev_row) = prev {
        if let Ok(Some(demoted)) = agent_sessions::find_session(&conn, &prev_row.id) {
            state
                .manager
                .publish_agent_session_updated(&auth_user.user_id, row_to_info(&demoted));
        }
    }

    let info = row_to_info(&promoted);
    state
        .manager
        .publish_agent_session_created(&auth_user.user_id, info.clone());

    let directory =
        space_coordinator::list_space_bot_directory(&conn, &auth_user.user_id, &space_id)
            .map_err(db_err)?;
    Ok(Json(SpaceCoordinatorResponse {
        space_id,
        coordinator: Some(info),
        directory,
    }))
}

async fn delete_coordinator(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(space_id): Path<String>,
) -> Result<Json<SpaceCoordinatorResponse>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let _space = crate::db::spaces::get_space(&conn, &auth_user.user_id, &space_id)
        .map_err(db_err)?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Space not found"))?;

    let prev = space_coordinator::find_space_coordinator(&conn, &auth_user.user_id, &space_id)
        .map_err(db_err)?;
    space_coordinator::unset_space_coordinator(&conn, &auth_user.user_id, &space_id)
        .map_err(db_err)?;

    if let Some(prev_row) = prev {
        if let Ok(Some(updated)) = agent_sessions::find_session(&conn, &prev_row.id) {
            state
                .manager
                .publish_agent_session_updated(&auth_user.user_id, row_to_info(&updated));
        }
    }

    let directory =
        space_coordinator::list_space_bot_directory(&conn, &auth_user.user_id, &space_id)
            .map_err(db_err)?;
    Ok(Json(SpaceCoordinatorResponse {
        space_id,
        coordinator: None,
        directory,
    }))
}

pub fn router() -> Router<AppState> {
    Router::new().route(
        "/api/spaces/{space_id}/coordinator",
        get(get_coordinator)
            .put(put_coordinator)
            .delete(delete_coordinator),
    )
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::{
        body::{to_bytes, Body},
        http::{header, Method, Request, StatusCode},
    };
    use offdesk_protocol::{AgentKind, AgentSessionStatus, HubToMachine, MachineInfo};
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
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
        crate::db::users::create_user(&conn, "user-b", "test", "user-b", "User B", None, "user")
            .unwrap();
        conn.execute(
            "INSERT INTO machines (id, user_id, name, machine_secret_hash, created_at)
             VALUES ('m1', 'user-a', 'mac', 'hash', 0)",
            [],
        )
        .unwrap();
        crate::db::spaces::create_space(
            &conn,
            "sp-1",
            "user-a",
            "Orca",
            None,
            None,
            Some("/work/orca"),
            0,
        )
        .unwrap();
        crate::db::agent_sessions::insert_session(
            &conn,
            "bot-1",
            "user-a",
            "m1",
            AgentKind::Claude,
            "/work/orca",
            "Architect",
            AgentSessionStatus::Idle,
            true,
            None,
            None,
        )
        .unwrap();
        crate::db::agent_sessions::insert_session(
            &conn,
            "bot-2",
            "user-a",
            "m1",
            AgentKind::Codex,
            "/work/orca",
            "Reviewer",
            AgentSessionStatus::Idle,
            true,
            None,
            None,
        )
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

    async fn send_req(
        state: &AppState,
        user_id: &str,
        method: Method,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let jwt = sign_jwt(user_id, &state.jwt_secret);
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {jwt}"));
        let req_body = if let Some(val) = body {
            builder = builder.header(header::CONTENT_TYPE, "application/json");
            Body::from(val.to_string())
        } else {
            Body::empty()
        };
        let app = super::router().with_state(state.clone());
        let resp = app.oneshot(builder.body(req_body).unwrap()).await.unwrap();
        let status = resp.status();
        let bytes = to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        let parsed = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap_or(Value::Null)
        };
        (status, parsed)
    }

    #[tokio::test]
    async fn coordinator_promote_provision_unset_and_isolation() {
        let state = test_state();

        // GET empty coordinator
        let (st, resp) =
            send_req(&state, "user-a", Method::GET, "/api/spaces/sp-1/coordinator", None).await;
        assert_eq!(st, StatusCode::OK);
        assert!(resp["coordinator"].is_null());

        // Cross-user GET gets 404
        let (st, _) =
            send_req(&state, "user-b", Method::GET, "/api/spaces/sp-1/coordinator", None).await;
        assert_eq!(st, StatusCode::NOT_FOUND);

        // Invalid PUT with empty body gets 400
        let (st, _) = send_req(
            &state,
            "user-a",
            Method::PUT,
            "/api/spaces/sp-1/coordinator",
            Some(json!({})),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // Promote bot-1
        let (st, resp) = send_req(
            &state,
            "user-a",
            Method::PUT,
            "/api/spaces/sp-1/coordinator",
            Some(json!({ "session_id": "bot-1" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(resp["coordinator"]["id"], "bot-1");
        assert_eq!(resp["coordinator"]["is_coordinator"], true);
        assert_eq!(resp["directory"].as_array().unwrap().len(), 1);

        // Promote bot-2 atomically demotes bot-1
        let (st, resp) = send_req(
            &state,
            "user-a",
            Method::PUT,
            "/api/spaces/sp-1/coordinator",
            Some(json!({ "session_id": "bot-2" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(resp["coordinator"]["id"], "bot-2");
        assert_eq!(resp["directory"].as_array().unwrap().len(), 2);

        // DELETE unsets coordinator without deleting bots
        let (st, resp) = send_req(
            &state,
            "user-a",
            Method::DELETE,
            "/api/spaces/sp-1/coordinator",
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!(resp["coordinator"].is_null());
        assert_eq!(resp["directory"].as_array().unwrap().len(), 2);

        // Auto-provision default "Offdesk Bot" with fake online machine
        let (_conn_id, mut cmd_rx) = state
            .manager
            .register_machine(
                MachineInfo {
                    id: "m1".to_string(),
                    name: "mac".to_string(),
                    os: "linux".to_string(),
                    home_dir: "/home/dev".to_string(),
                    production: false,
                },
                Some("user-a".to_string()),
            )
            .await;

        state.manager.request_control("user-a", "m1", "dev-1");

        let (st, resp) = send_req(
            &state,
            "user-a",
            Method::PUT,
            "/api/spaces/sp-1/coordinator",
            Some(json!({ "machine_id": "m1", "agent_kind": "claude", "device_id": "dev-1" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(resp["coordinator"]["title"], "Offdesk Bot");
        assert_eq!(resp["coordinator"]["handle"], "offdesk-bot");
        assert_eq!(resp["coordinator"]["is_coordinator"], true);
        assert_eq!(resp["coordinator"]["persistent"], true);

        // Verify AgentSessionStart received SOUL + Space Bot Directory
        let cmd = cmd_rx.recv().await.expect("AgentSessionStart sent");
        match cmd {
            HubToMachine::AgentSessionStart {
                system_prompt_extra,
                ..
            } => {
                let extra = system_prompt_extra.expect("system_prompt_extra populated");
                assert!(extra.contains("Offdesk Bot"));
                assert!(extra.contains("Space Bot Directory (Orca)"));
            }
            other => panic!("unexpected command: {other:?}"),
        }
    }
}
