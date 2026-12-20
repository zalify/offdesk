//! A machine's coding agents' own MCP servers (Claude Code's user scope, Codex's
//! config.toml), for the apps' MCP 服务 page:
//!
//! - `GET /api/machines/{machine_id}/mcp-servers[?check=1]`: every agent's servers;
//!   `check` also asks Claude Code which of them connect (takes seconds).
//! - `POST /api/machines/{machine_id}/mcp-servers`: add one (`{agent, name, server}`).
//! - `DELETE /api/machines/{machine_id}/mcp-servers/{agent}/{name}`: remove one.
//! - `PATCH /api/machines/{machine_id}/mcp-servers/{agent}/{name}`: change its address
//!   or command (`{url}` / `{command, args}`), or turn it off and on (`{enabled}`).
//! - `POST /api/machines/{machine_id}/mcp-servers/{agent}/{name}/login`: start signing
//!   the agent in to an OAuth server (`{fresh: true}` forgets the old sign-in first);
//!   the answer's `login` has the page to open.
//! - `POST /api/machines/{machine_id}/mcp-logins/{login_id}`: finish it with the address
//!   the browser came back to (`{callback_url}`), from whichever device it was opened on.
//!
//! Only with full access (the person's own app): a stdio server is a command the agents
//! run, so a scoped token or a bridge never reads or changes them.

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::Json,
    routing::{delete, get, post},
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

#[derive(Deserialize)]
struct UpdateBody {
    url: Option<String>,
    command: Option<String>,
    args: Option<Vec<String>>,
    enabled: Option<bool>,
}

/// Turning on or off, or changing where the server is: one at a time.
fn update_op(agent: RunAgent, name: String, body: UpdateBody) -> Result<McpServersOp, ApiErr> {
    let edits = body.url.is_some() || body.command.is_some() || body.args.is_some();
    match (body.enabled, edits) {
        (Some(enabled), false) => Ok(McpServersOp::SetEnabled {
            agent,
            name,
            enabled,
        }),
        (None, true) => {
            if body.url.as_ref().is_some_and(|u| u.len() > 4096)
                || body.command.as_ref().is_some_and(|c| c.len() > 4096)
                || body
                    .args
                    .as_ref()
                    .is_some_and(|a| a.len() > 256 || a.iter().any(|x| x.len() > 4096))
            {
                return Err((StatusCode::BAD_REQUEST, "That is too long".into()));
            }
            Ok(McpServersOp::Edit {
                agent,
                name,
                url: body.url,
                command: body.command,
                args: body.args,
            })
        }
        (Some(_), true) => Err((
            StatusCode::BAD_REQUEST,
            "Turn a server on or off, or change it: not both at once".into(),
        )),
        (None, false) => Err((StatusCode::BAD_REQUEST, "Nothing to change".into())),
    }
}

async fn update(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, agent, name)): Path<(String, String, String)>,
    Json(body): Json<UpdateBody>,
) -> Result<Json<McpServersSnapshot>, ApiErr> {
    full_access(&auth_user)?;
    let agent = agent_named(&agent)?;
    if !is_mcp_server_name(&name) {
        return Err((StatusCode::NOT_FOUND, "No such server".into()));
    }
    let op = update_op(agent, name, body)?;
    ask(&state, &auth_user, &machine_id, op).await
}

#[derive(Deserialize, Default)]
struct LoginStartBody {
    #[serde(default)]
    fresh: bool,
}

async fn login_start(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, agent, name)): Path<(String, String, String)>,
    body: Option<Json<LoginStartBody>>,
) -> Result<Json<McpServersSnapshot>, ApiErr> {
    full_access(&auth_user)?;
    let agent = agent_named(&agent)?;
    if !is_mcp_server_name(&name) {
        return Err((StatusCode::NOT_FOUND, "No such server".into()));
    }
    let fresh = body.map(|Json(b)| b.fresh).unwrap_or_default();
    ask(
        &state,
        &auth_user,
        &machine_id,
        McpServersOp::LoginStart { agent, name, fresh },
    )
    .await
}

#[derive(Deserialize)]
struct LoginFinishBody {
    callback_url: String,
}

async fn login_finish(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((machine_id, login_id)): Path<(String, String)>,
    Json(body): Json<LoginFinishBody>,
) -> Result<Json<McpServersSnapshot>, ApiErr> {
    full_access(&auth_user)?;
    if login_id.len() > 64 || body.callback_url.len() > 8192 {
        return Err((StatusCode::BAD_REQUEST, "That isn't a sign-in".into()));
    }
    ask(
        &state,
        &auth_user,
        &machine_id,
        McpServersOp::LoginFinish {
            login_id,
            callback_url: body.callback_url,
        },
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
            delete(remove).patch(update),
        )
        .route(
            "/api/machines/{machine_id}/mcp-servers/{agent}/{name}/login",
            post(login_start),
        )
        .route(
            "/api/machines/{machine_id}/mcp-logins/{login_id}",
            post(login_finish),
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(url: Option<&str>, enabled: Option<bool>) -> UpdateBody {
        UpdateBody {
            url: url.map(str::to_string),
            command: None,
            args: None,
            enabled,
        }
    }

    #[test]
    fn an_update_is_one_change() {
        let name = || "offdesk".to_string();
        assert!(matches!(
            update_op(RunAgent::Claude, name(), body(None, Some(false))),
            Ok(McpServersOp::SetEnabled { enabled: false, .. })
        ));
        assert!(matches!(
            update_op(
                RunAgent::Claude,
                name(),
                body(Some("https://app.offdesk.so/api/mcp"), None)
            ),
            Ok(McpServersOp::Edit { url: Some(_), .. })
        ));
        assert!(update_op(
            RunAgent::Claude,
            name(),
            body(Some("https://x"), Some(true))
        )
        .is_err());
        assert!(update_op(RunAgent::Claude, name(), body(None, None)).is_err());
    }
}
