//! Human-only 1Password Service Account integration management endpoints.
//!
//! - `GET /api/integrations/1password` — returns connection status & metadata (never plaintext token)
//! - `POST /api/integrations/1password` — save/rotate encrypted token & access policy (optionally verifies on a node)
//! - `POST /api/integrations/1password/test` — verify saved token on a chosen online node & refresh vault list
//! - `DELETE /api/integrations/1password` — revoke & wipe encrypted token
//!
//! Security boundary: ALL endpoints strictly require a human app session
//! (`api_token_name.is_none() && is_full()`). Bot/API tokens are always rejected
//! with 403 Forbidden.

use std::time::Duration;

use axum::{
    extract::State,
    http::StatusCode,
    response::Json,
    routing::{get, post},
    Router,
};
use offdesk_protocol::{AgentBrowserCommand, Secret};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::AuthUser;
use crate::db::onepassword::{self, CachedOnePasswordVault, OnePasswordConfigStatus};
use crate::db::vault::derive_vault_key;
use crate::machine_manager::AgentBrowserError;
use crate::AppState;

const VERIFY_TIMEOUT: Duration = Duration::from_secs(60);

type ApiErr = (StatusCode, Json<Value>);

fn err_resp(status: StatusCode, msg: impl Into<String>) -> ApiErr {
    (status, Json(json!({ "error": msg.into() })))
}

fn require_human_session(auth_user: &AuthUser) -> Result<(), ApiErr> {
    if auth_user.api_token_name.is_some() || !auth_user.is_full() {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "1Password settings can only be managed from a signed-in human app session",
        ));
    }
    Ok(())
}

#[derive(Deserialize)]
struct SaveOnePasswordRequest {
    #[serde(default)]
    service_account_token: Option<String>,
    #[serde(default)]
    allowed_vaults: Option<Vec<String>>,
    #[serde(default)]
    allowed_machine_ids: Option<Vec<String>>,
    /// Optional online machine ID to live-verify the token before saving.
    #[serde(default)]
    verify_machine_id: Option<String>,
}

#[derive(Deserialize)]
struct TestOnePasswordRequest {
    machine_id: String,
}

async fn verify_on_machine(
    state: &AppState,
    user_id: &str,
    machine_id: &str,
    token: Secret,
) -> Result<Vec<CachedOnePasswordVault>, ApiErr> {
    if !state
        .manager
        .user_can_access_machine(user_id, machine_id)
        .await
    {
        return Err(err_resp(
            StatusCode::SERVICE_UNAVAILABLE,
            "Selected machine is offline or inaccessible",
        ));
    }
    let data = state
        .manager
        .agent_browser(
            machine_id,
            AgentBrowserCommand::OnePasswordVerify { token: Some(token) },
            VERIFY_TIMEOUT,
        )
        .await
        .map_err(|e| match e {
            AgentBrowserError::Offline(msg) => err_resp(StatusCode::SERVICE_UNAVAILABLE, msg),
            AgentBrowserError::Node(msg) => err_resp(StatusCode::UNPROCESSABLE_ENTITY, msg),
            AgentBrowserError::Timeout => err_resp(
                StatusCode::GATEWAY_TIMEOUT,
                "Timed out verifying 1Password token on the machine",
            ),
        })?;
    let vaults: Vec<CachedOnePasswordVault> = data
        .get("vaults")
        .cloned()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    Ok(vaults)
}

async fn get_config(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<OnePasswordConfigStatus>, ApiErr> {
    require_human_session(&auth_user)?;
    let conn = state
        .db
        .get()
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let status = onepassword::get_status(&conn, &auth_user.user_id)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(status))
}

async fn save_config(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<SaveOnePasswordRequest>,
) -> Result<Json<OnePasswordConfigStatus>, ApiErr> {
    require_human_session(&auth_user)?;
    let key = derive_vault_key(&state.jwt_secret);

    // Reject accidental write-back of masked placeholder preview.
    if let Some(tok) = req.service_account_token.as_deref() {
        let trimmed = tok.trim();
        if trimmed.contains("••••") || trimmed.eq_ignore_ascii_case("[redacted]") {
            return Err(err_resp(
                StatusCode::CONFLICT,
                "Refusing to save a masked token placeholder; paste the full Service Account token",
            ));
        }
    }

    let mut verified_vaults: Option<Vec<CachedOnePasswordVault>> = None;
    if let Some(machine_id) = req
        .verify_machine_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let token_to_test = match req
            .service_account_token
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(raw) => Secret::new(raw),
            None => {
                let conn = state.db.get().map_err(|e| {
                    err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}"))
                })?;
                onepassword::load_runtime_config(&conn, &key, &auth_user.user_id)
                    .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?
                    .ok_or_else(|| {
                        err_resp(
                            StatusCode::BAD_REQUEST,
                            "service_account_token is required",
                        )
                    })?
                    .token
            }
        };
        verified_vaults = Some(
            verify_on_machine(&state, &auth_user.user_id, machine_id, token_to_test).await?,
        );
    }

    let conn = state
        .db
        .get()
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let status = onepassword::upsert_config(
        &conn,
        &key,
        &auth_user.user_id,
        req.service_account_token.as_deref(),
        req.allowed_vaults.as_deref(),
        req.allowed_machine_ids.as_deref(),
        verified_vaults.as_deref(),
    )
    .map_err(|e| {
        if e.contains("required") {
            err_resp(StatusCode::BAD_REQUEST, e)
        } else {
            err_resp(StatusCode::INTERNAL_SERVER_ERROR, e)
        }
    })?;
    Ok(Json(status))
}

async fn test_config(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<TestOnePasswordRequest>,
) -> Result<Json<Value>, ApiErr> {
    require_human_session(&auth_user)?;
    let machine_id = req.machine_id.trim();
    if machine_id.is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "machine_id is required"));
    }
    let key = derive_vault_key(&state.jwt_secret);
    let runtime = {
        let conn = state
            .db
            .get()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        onepassword::load_runtime_config(&conn, &key, &auth_user.user_id)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?
            .ok_or_else(|| err_resp(StatusCode::BAD_REQUEST, "1Password is not connected"))?
    };

    let vaults = verify_on_machine(&state, &auth_user.user_id, machine_id, runtime.token).await?;
    {
        let conn = state
            .db
            .get()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        let _ = onepassword::update_cached_vaults(&conn, &auth_user.user_id, &vaults);
    }
    Ok(Json(json!({ "ok": true, "vaults": vaults })))
}

async fn delete_config(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<StatusCode, ApiErr> {
    require_human_session(&auth_user)?;
    let conn = state
        .db
        .get()
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    onepassword::delete_config(&conn, &auth_user.user_id)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(StatusCode::NO_CONTENT)
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/integrations/1password",
            get(get_config).post(save_config).delete(delete_config),
        )
        .route("/api/integrations/1password/test", post(test_config))
}
