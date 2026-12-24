//! Per-Bot independent skills management and workspace sync routes:
//!
//! - `GET /api/machines/{machine_id}/skills`: lists available skills on the machine via
//!   `HubToMachine::ListMachineSkills`.
//! - `GET /api/bots/{bot_id}/skills`: returns the Bot's configured skills plus available
//!   machine skills (best-effort when the machine is offline).
//! - `PUT /api/bots/{bot_id}/skills`: saves the Bot's skill selection in SQLite and
//!   immediately triggers `HubToMachine::SyncBotSkills` on the Bot's machine using the
//!   Bot's terminal `cwd`.

use std::collections::HashMap;

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::get,
    Router,
};
use offdesk_protocol::{is_safe_skill_name, BotSkillSyncEntry, MachineSkillInfo};
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::db::bot_skills::{self, BotSkillInput, BotSkillRow};
use crate::db::terminal_bots::{self, TerminalBotRow, TERMINAL_ID_HEADER};
use crate::db::terminal_sessions;
use crate::machine_manager::BotSkillsRpcError;
use crate::AppState;

type ApiErr = (StatusCode, Json<serde_json::Value>);

fn err_resp(status: StatusCode, msg: impl Into<String>) -> ApiErr {
    (status, Json(serde_json::json!({ "error": msg.into() })))
}

fn db_err(e: impl std::fmt::Display) -> ApiErr {
    err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}"))
}

fn full_access(auth_user: &AuthUser, headers: &HeaderMap) -> Result<(), ApiErr> {
    if !auth_user.is_full() {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "Bot skills are managed from your own Offdesk app",
        ));
    }
    if headers.contains_key(TERMINAL_ID_HEADER) {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "Only the owner can manage Bot skills, not an agent terminal",
        ));
    }
    Ok(())
}

async fn db_blocking<T, F>(state: &AppState, f: F) -> Result<T, ApiErr>
where
    T: Send + 'static,
    F: FnOnce(&rusqlite::Connection) -> Result<T, ApiErr> + Send + 'static,
{
    let pool = state.db.clone();
    tokio::task::spawn_blocking(move || {
        let conn = pool.get().map_err(db_err)?;
        f(&conn)
    })
    .await
    .map_err(|e| db_err(format!("blocking task failed: {e}")))?
}

async fn resolve_bot_cwd(
    state: &AppState,
    user_id: &str,
    bot: &TerminalBotRow,
    db_cwd: Option<String>,
) -> Option<String> {
    let live_cwd = state
        .manager
        .list_terminals_for_user(user_id, Some(&bot.machine_id))
        .await
        .into_iter()
        .find(|t| t.id == bot.terminal_id && !t.cwd.trim().is_empty())
        .map(|t| t.cwd);
    live_cwd.or_else(|| db_cwd.filter(|c| !c.trim().is_empty()))
}

#[derive(Debug, Serialize)]
pub struct MachineSkillsResponse {
    pub machine_id: String,
    pub skills: Vec<MachineSkillInfo>,
}

#[derive(Debug, Serialize)]
pub struct BotSkillsResponse {
    pub bot_id: String,
    pub machine_id: String,
    pub cwd: Option<String>,
    pub configured_skills: Vec<BotSkillRow>,
    pub available_skills: Vec<MachineSkillInfo>,
    pub machine_online: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub machine_error: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PutBotSkillsRequest {
    pub skills: Vec<BotSkillInput>,
}

#[derive(Debug, Serialize)]
pub struct PutBotSkillsResponse {
    pub bot_id: String,
    pub machine_id: String,
    pub cwd: Option<String>,
    pub configured_skills: Vec<BotSkillRow>,
    pub synced: bool,
    pub synced_count: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sync_error: Option<String>,
}

async fn list_machine_skills(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(machine_id): Path<String>,
) -> Result<Json<MachineSkillsResponse>, ApiErr> {
    full_access(&auth_user, &headers)?;
    let skills = state
        .manager
        .list_machine_skills(&auth_user.user_id, &machine_id)
        .await
        .map_err(|error| match error {
            BotSkillsRpcError::Unavailable(reason) => {
                err_resp(StatusCode::SERVICE_UNAVAILABLE, reason)
            }
            BotSkillsRpcError::Refused(reason) => {
                err_resp(StatusCode::UNPROCESSABLE_ENTITY, reason)
            }
        })?;
    Ok(Json(MachineSkillsResponse { machine_id, skills }))
}

async fn get_bot_skills(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(bot_id): Path<String>,
) -> Result<Json<BotSkillsResponse>, ApiErr> {
    full_access(&auth_user, &headers)?;
    let user_id = auth_user.user_id.clone();
    let bot_id_lookup = bot_id.clone();
    let (bot, configured_skills, db_cwd) = db_blocking(&state, move |conn| {
        let bot = terminal_bots::get_bot(conn, &user_id, &bot_id_lookup)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot not found"))?;
        let configured = bot_skills::list_for_bot(conn, &bot.id).map_err(db_err)?;
        let db_cwd = terminal_sessions::find_by_id(conn, &bot.terminal_id)
            .map_err(db_err)?
            .map(|t| t.cwd);
        Ok((bot, configured, db_cwd))
    })
    .await?;

    let cwd = resolve_bot_cwd(&state, &auth_user.user_id, &bot, db_cwd).await;
    let (available_skills, machine_online, machine_error) = match state
        .manager
        .list_machine_skills(&auth_user.user_id, &bot.machine_id)
        .await
    {
        Ok(skills) => (skills, true, None),
        Err(err) => {
            let online = state
                .manager
                .user_can_access_machine(&auth_user.user_id, &bot.machine_id)
                .await;
            (Vec::new(), online, Some(err.to_string()))
        }
    };

    Ok(Json(BotSkillsResponse {
        bot_id: bot.id,
        machine_id: bot.machine_id,
        cwd,
        configured_skills,
        available_skills,
        machine_online,
        machine_error,
    }))
}

async fn put_bot_skills(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(bot_id): Path<String>,
    Json(body): Json<PutBotSkillsRequest>,
) -> Result<Json<PutBotSkillsResponse>, ApiErr> {
    full_access(&auth_user, &headers)?;
    for skill in &body.skills {
        let trimmed = skill.skill_name.trim();
        if !is_safe_skill_name(trimmed) {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                format!("Invalid skill name: {:?}", skill.skill_name),
            ));
        }
    }

    let user_id = auth_user.user_id.clone();
    let bot_id_lookup = bot_id.clone();
    let skills_to_save = body.skills;
    let (bot, mut configured_skills, db_cwd) = db_blocking(&state, move |conn| {
        let bot = terminal_bots::get_bot(conn, &user_id, &bot_id_lookup)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Bot not found"))?;
        let saved = bot_skills::replace_for_bot(conn, &bot.id, &skills_to_save).map_err(db_err)?;
        let db_cwd = terminal_sessions::find_by_id(conn, &bot.terminal_id)
            .map_err(db_err)?
            .map(|t| t.cwd);
        Ok((bot, saved, db_cwd))
    })
    .await?;

    // If any enabled skill was saved without a `source_path`, attempt to resolve it
    // from the machine's live skill list before syncing.
    let needs_path_resolution = configured_skills
        .iter()
        .any(|s| s.enabled && s.source_path.trim().is_empty());
    if needs_path_resolution {
        if let Ok(available) = state
            .manager
            .list_machine_skills(&auth_user.user_id, &bot.machine_id)
            .await
        {
            let path_map: HashMap<String, String> = available
                .into_iter()
                .map(|s| (s.name, s.source_path))
                .collect();
            let mut changed = false;
            for row in &mut configured_skills {
                if row.enabled && row.source_path.trim().is_empty() {
                    if let Some(resolved) = path_map.get(&row.skill_name) {
                        row.source_path = resolved.clone();
                        changed = true;
                    }
                }
            }
            if changed {
                let bot_id_update = bot.id.clone();
                let updated_inputs: Vec<BotSkillInput> = configured_skills
                    .iter()
                    .map(|r| BotSkillInput {
                        skill_name: r.skill_name.clone(),
                        source_path: r.source_path.clone(),
                        enabled: r.enabled,
                    })
                    .collect();
                configured_skills = db_blocking(&state, move |conn| {
                    bot_skills::replace_for_bot(conn, &bot_id_update, &updated_inputs)
                        .map_err(db_err)
                })
                .await?;
            }
        }
    }

    let cwd = resolve_bot_cwd(&state, &auth_user.user_id, &bot, db_cwd).await;
    let enabled_entries: Vec<BotSkillSyncEntry> = configured_skills
        .iter()
        .filter(|s| s.enabled && !s.source_path.trim().is_empty())
        .map(|s| BotSkillSyncEntry {
            name: s.skill_name.clone(),
            source_path: s.source_path.clone(),
        })
        .collect();

    let (synced, synced_count, sync_error) = match cwd.as_deref() {
        Some(bot_cwd) => match state
            .manager
            .sync_bot_skills(
                &auth_user.user_id,
                &bot.machine_id,
                bot_cwd.to_string(),
                enabled_entries,
            )
            .await
        {
            Ok(count) => (true, count, None),
            Err(err) => (false, 0, Some(err.to_string())),
        },
        None => (
            false,
            0,
            Some("Bot terminal working directory is unknown".to_string()),
        ),
    };

    Ok(Json(PutBotSkillsResponse {
        bot_id: bot.id,
        machine_id: bot.machine_id,
        cwd,
        configured_skills,
        synced,
        synced_count,
        sync_error,
    }))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/machines/{machine_id}/skills", get(list_machine_skills))
        .route("/api/bots/{session_id}/skills", get(get_bot_skills).put(put_bot_skills))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::body::{to_bytes, Body};
    use axum::http::{header, Method, Request, StatusCode};
    use offdesk_protocol::{
        HubToMachine, MachineInfo, MachineSkillInfo, MachineToHub, BOT_SKILLS_CAPABILITY,
    };
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use crate::{
        attach_router::HubRouter, auth::sign_jwt, db::terminal_bots::TERMINAL_ID_HEADER,
        machine_manager::MachineManager, AppState,
    };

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
                Some("/home/u"),
            )
            .unwrap();
        }
        crate::db::terminal_sessions::insert(&conn, "t1", "m-a", "bot", "/work/bot-1", 80, 24)
            .unwrap();
        conn.execute(
            "INSERT INTO terminal_bots (id, user_id, space_id, terminal_id, machine_id, name, handle, role, engine, created_at, updated_at)
             VALUES ('bot-1', 'user-a', NULL, 't1', 'm-a', 'Code Bot', 'code', 'Codes', 'claude', 1, 1)",
            [],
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

    async fn call(
        state: &AppState,
        user_id: &str,
        method: Method,
        uri: &str,
        terminal: bool,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let mut req = Request::builder()
            .method(method)
            .uri(uri)
            .header(
                header::AUTHORIZATION,
                format!("Bearer {}", sign_jwt(user_id, &state.jwt_secret)),
            )
            .header(header::CONTENT_TYPE, "application/json");
        if terminal {
            req = req.header(TERMINAL_ID_HEADER, "t1");
        }
        // Build the full API router so any path collision fails immediately.
        let app = crate::routes::router().with_state(state.clone());
        let response = app
            .oneshot(
                req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn offline_machine_still_saves_and_reads_bot_skills() {
        let state = test_state();

        // Machine skills endpoint returns 503 when offline
        let (st, _) = call(
            &state,
            "user-a",
            Method::GET,
            "/api/machines/m-a/skills",
            false,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::SERVICE_UNAVAILABLE);

        // Agent terminal cannot access bot skills
        let (st, _) = call(
            &state,
            "user-a",
            Method::GET,
            "/api/bots/bot-1/skills",
            true,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // Another user gets 404
        let (st, _) = call(
            &state,
            "user-b",
            Method::GET,
            "/api/bots/bot-1/skills",
            false,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND);

        // Invalid skill name rejected with 400
        let (st, _) = call(
            &state,
            "user-a",
            Method::PUT,
            "/api/bots/bot-1/skills",
            false,
            Some(json!({
                "skills": [{ "skill_name": "../evil", "source_path": "/tmp/x", "enabled": true }]
            })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // Save while machine is offline -> persisted in DB, synced = false
        let (st, put_res) = call(
            &state,
            "user-a",
            Method::PUT,
            "/api/bots/bot-1/skills",
            false,
            Some(json!({
                "skills": [{
                    "skill_name": "code-review",
                    "source_path": "/home/u/.agents/skills/code-review",
                    "enabled": true
                }]
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{put_res}");
        assert_eq!(put_res["synced"], false);
        assert_eq!(put_res["cwd"], "/work/bot-1");
        assert_eq!(put_res["configured_skills"].as_array().unwrap().len(), 1);
        assert_eq!(put_res["configured_skills"][0]["skill_name"], "code-review");

        // GET returns configured skills + best-effort offline state
        let (st, get_res) = call(
            &state,
            "user-a",
            Method::GET,
            "/api/bots/bot-1/skills",
            false,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{get_res}");
        assert_eq!(get_res["machine_online"], false);
        assert_eq!(get_res["configured_skills"].as_array().unwrap().len(), 1);
        assert_eq!(get_res["available_skills"], json!([]));
    }

    #[tokio::test]
    async fn online_machine_lists_and_syncs_bot_skills_over_rpc() {
        let state = test_state();
        let machine_info = MachineInfo {
            id: "m-a".into(),
            name: "m-a".into(),
            os: "linux".into(),
            home_dir: "/home/u".into(),
            production: false,
        };
        let (_conn_id, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                machine_info,
                Some("user-a".into()),
                vec![BOT_SKILLS_CAPABILITY.to_string()],
            )
            .await;

        let manager_clone = state.manager.clone();
        let node_sim = tokio::spawn(async move {
            while let Some(msg) = rx.recv().await {
                match msg {
                    HubToMachine::ListMachineSkills { request_id } => {
                        manager_clone
                            .handle_machine_message(
                                "m-a",
                                MachineToHub::MachineSkillsResult {
                                    request_id,
                                    skills: vec![
                                        MachineSkillInfo {
                                            name: "code-review".into(),
                                            description: "Review PRs".into(),
                                            source_path: "/home/u/.agents/skills/code-review".into(),
                                            scope: "agents".into(),
                                        },
                                        MachineSkillInfo {
                                            name: "tdd".into(),
                                            description: "Test driven development".into(),
                                            source_path: "/home/u/.claude/skills/tdd".into(),
                                            scope: "claude".into(),
                                        },
                                    ],
                                },
                            )
                            .await;
                    }
                    HubToMachine::SyncBotSkills {
                        request_id,
                        cwd,
                        skills,
                    } => {
                        assert_eq!(cwd, "/work/bot-1");
                        let count = skills.len() as u32;
                        manager_clone
                            .handle_machine_message(
                                "m-a",
                                MachineToHub::BotSkillsSynced {
                                    request_id,
                                    synced_count: count,
                                },
                            )
                            .await;
                    }
                    _ => {}
                }
            }
        });

        // 1. GET /api/machines/m-a/skills
        let (st, machine_res) = call(
            &state,
            "user-a",
            Method::GET,
            "/api/machines/m-a/skills",
            false,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{machine_res}");
        assert_eq!(machine_res["skills"].as_array().unwrap().len(), 2);

        // 2. PUT /api/bots/bot-1/skills -> saves + syncs immediately
        let (st, put_res) = call(
            &state,
            "user-a",
            Method::PUT,
            "/api/bots/bot-1/skills",
            false,
            Some(json!({
                "skills": [
                    {
                        "skill_name": "code-review",
                        "source_path": "/home/u/.agents/skills/code-review",
                        "enabled": true
                    },
                    {
                        "skill_name": "tdd",
                        "source_path": "/home/u/.claude/skills/tdd",
                        "enabled": false
                    }
                ]
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{put_res}");
        assert_eq!(put_res["synced"], true);
        assert_eq!(put_res["synced_count"], 1);
        assert_eq!(put_res["configured_skills"].as_array().unwrap().len(), 2);

        // 3. GET /api/bots/bot-1/skills returns both configured and available skills
        let (st, get_res) = call(
            &state,
            "user-a",
            Method::GET,
            "/api/bots/bot-1/skills",
            false,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{get_res}");
        assert_eq!(get_res["machine_online"], true);
        assert_eq!(get_res["available_skills"].as_array().unwrap().len(), 2);
        assert_eq!(get_res["configured_skills"].as_array().unwrap().len(), 2);

        node_sim.abort();
    }
}
