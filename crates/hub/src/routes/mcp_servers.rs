//! A machine's coding agents' own MCP servers (Claude Code's user scope, Codex's
//! config.toml), for the apps' MCP 服务 page:
//!
//! - `GET /api/machines/{machine_id}/mcp-servers[?check=1]`: every agent's servers;
//!   `check` also asks Claude Code which of them connect (takes seconds).
//! - `POST /api/machines/{machine_id}/mcp-servers`: add one (`{agent, name, server}`).
//! - `DELETE /api/machines/{machine_id}/mcp-servers/{agent}/{name}`: remove one.
//!
//! Only with full access (the person's own app): a stdio server is a command the agents
//! run, so a scoped token or a bridge never reads or changes them.

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::Json,
    routing::{delete, get},
    Router,
};
use offdesk_protocol::{
    is_mcp_server_name, McpServerSpec, McpServersOp, McpServersSnapshot, RunAgent,
};
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::machine_manager::McpServersError;
use crate::AppState;

type ApiErr = (StatusCode, String);

fn full_access(auth_user: &AuthUser) -> Result<(), ApiErr> {
    if auth_user.is_full() {
        Ok(())
    } else {
        Err((
            StatusCode::FORBIDDEN,
            "MCP servers are managed from your own Offdesk app".into(),
        ))
    }
}

fn agent_named(name: &str) -> Result<RunAgent, ApiErr> {
    match name {
        "claude" => Ok(RunAgent::Claude),
        "codex" => Ok(RunAgent::Codex),
        _ => Err((
            StatusCode::BAD_REQUEST,
            "Only Claude Code and Codex servers can be managed here".into(),
        )),
    }
}

async fn ask(
    state: &AppState,
    auth_user: &AuthUser,
    machine_id: &str,
    op: McpServersOp,
) -> Result<Json<McpServersSnapshot>, ApiErr> {
    state
        .manager
        .mcp_servers(&auth_user.user_id, machine_id, op)
        .await
        .map(Json)
        .map_err(|error| match error {
            McpServersError::Unavailable(reason) => {
                (StatusCode::SERVICE_UNAVAILABLE, reason.to_string())
            }
            McpServersError::Refused(reason) => (StatusCode::UNPROCESSABLE_ENTITY, reason),
        })
}

#[derive(Deserialize)]
struct ListQuery {
    check: Option<String>,
}

async fn list(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Query(query): Query<ListQuery>,
) -> Result<Json<McpServersSnapshot>, ApiErr> {
    full_access(&auth_user)?;
    let check = matches!(query.check.as_deref(), Some("1" | "true"));
    let op = if check {
        McpServersOp::Check
    } else {
        McpServersOp::List
    };
    ask(&state, &auth_user, &machine_id, op).await
}

#[derive(Deserialize)]
struct AddBody {
    agent: String,
    name: String,
    server: McpServerSpec,
}

async fn add(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(machine_id): Path<String>,
    Json(body): Json<AddBody>,
) -> Result<Json<McpServersSnapshot>, ApiErr> {
    full_access(&auth_user)?;
    let agent = agent_named(&body.agent)?;
    let name = body.name.trim().to_string();
    if !is_mcp_server_name(&name) {
        return Err((
            StatusCode::BAD_REQUEST,
            "A server's name is letters, digits, - and _".into(),
        ));
    }
    body.server
        .validate(agent)
        .map_err(|reason| (StatusCode::BAD_REQUEST, reason.to_string()))?;
    let op = McpServersOp::Add {
        agent,
        name,
        server: body.server,
    };
    ask(&state, &auth_user, &machine_id, op).await
}

async fn remove(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, agent, name)): Path<(String, String, String)>,
) -> Result<Json<McpServersSnapshot>, ApiErr> {
    full_access(&auth_user)?;
    let agent = agent_named(&agent)?;
    if !is_mcp_server_name(&name) {
        return Err((StatusCode::NOT_FOUND, "No such server".into()));
    }
    ask(
        &state,
        &auth_user,
        &machine_id,
        McpServersOp::Remove { agent, name },
    )
    .await
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/machines/{machine_id}/mcp-servers",
            get(list).post(add),
        )
        .route(
            "/api/machines/{machine_id}/mcp-servers/{agent}/{name}",
            delete(remove),
        )
}
