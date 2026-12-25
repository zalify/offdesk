use axum::{
    extract::State,
    http::{header, HeaderMap, StatusCode},
    response::Json,
    routing::post,
    Router,
};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::auth::{self, EmbedAuthContext, EMBED_JWT_EXPIRY_SECS};
use crate::db;
use crate::AppState;

const SSO_CODE_TTL_SECS: i64 = 60;
const SSO_CODE_PREFIX: &str = "sso_";

const DEFAULT_EMBED_ALLOWED_ORIGINS: &[&str] = &[
    "https://kitik.yunzhua.cc",
    "https://kitik-cn.yunzhua.cc",
    "https://console.kitik.ai",
];

/// Returns allowed parent origins for embed iframes (defaults + `OFFDESK_EMBED_ALLOWED_ORIGINS`).
pub fn embed_allowed_origins() -> Vec<String> {
    let mut origins: Vec<String> = DEFAULT_EMBED_ALLOWED_ORIGINS
        .iter()
        .map(|s| s.to_string())
        .collect();
    if let Ok(extra) = std::env::var("OFFDESK_EMBED_ALLOWED_ORIGINS") {
        for raw in extra.split(',') {
            let trimmed = raw.trim();
            if !trimmed.is_empty() && !origins.iter().any(|o| o == trimmed) {
                origins.push(trimmed.to_string());
            }
        }
    }
    origins
}

/// Constant-time byte comparison to prevent timing side-channels on S2S keys.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let len_diff = a.len() ^ b.len();
    let max_len = a.len().max(b.len());
    let mut diff: u8 = 0;
    for i in 0..max_len {
        let ba = if i < a.len() { a[i] } else { 0 };
        let bb = if i < b.len() { b[i] } else { 0 };
        diff |= ba ^ bb;
    }
    len_diff == 0 && diff == 0
}

fn matches_s2s_key(bearer: &str) -> bool {
    for env_key in ["OFFDESK_PROVIDER_S2S_KEY", "OFFDESK_EMBED_S2S_KEY"] {
        if let Ok(expected) = std::env::var(env_key) {
            if !expected.is_empty() && constant_time_eq(bearer.as_bytes(), expected.as_bytes()) {
                return true;
            }
        }
    }
    false
}

fn generate_sso_code() -> Result<String, (StatusCode, Json<serde_json::Value>)> {
    let mut buf = [0u8; 16];
    getrandom::fill(&mut buf).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": format!("RNG error: {e}") })),
        )
    })?;
    Ok(format!("{SSO_CODE_PREFIX}{}", hex::encode(buf)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SsoKitikCredentials {
    server: String,
    #[serde(default)]
    tenant_id: Option<String>,
    access_token: String,
    refresh_token: String,
    #[serde(default)]
    access_expires_at: Option<String>,
    #[serde(default)]
    scopes: Vec<String>,
    #[serde(default)]
    context_name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SsoMintRequest {
    tenant_id: String,
    external_user_id: String,
    #[serde(default)]
    display_name: String,
    bot_handle: String,
    #[serde(default)]
    kitik_credentials: Option<SsoKitikCredentials>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SsoMintResponse {
    code: String,
    expires_in: i64,
    embed_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    kitik_provisioned: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    needs_kitik_credentials: Option<bool>,
}

#[derive(Deserialize)]
struct SsoRedeemRequest {
    code: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SsoRedeemUser {
    pub id: String,
    pub display_name: String,
    pub external_user_id: String,
    pub tenant_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SsoRedeemResponse {
    pub token: String,
    pub expires_in: i64,
    pub user: SsoRedeemUser,
    pub bot_handle: String,
    pub allowed_origins: Vec<String>,
}

fn err_json(status: StatusCode, msg: impl Into<String>) -> (StatusCode, Json<serde_json::Value>) {
    (status, Json(serde_json::json!({ "error": msg.into() })))
}

/// Authenticate S2S embed endpoints (`POST /api/auth/sso/mint`, `POST /api/embed/customer-access/grant`, etc.)
/// and resolve the owner user_id.
pub(crate) fn authorize_sso_mint(
    headers: &HeaderMap,
    state: &AppState,
) -> Result<String, (StatusCode, Json<serde_json::Value>)> {
    let bearer = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| err_json(StatusCode::UNAUTHORIZED, "Missing or invalid authorization"))?;

    if matches_s2s_key(bearer) {
        let conn = state
            .db
            .get()
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
        let admin = db::users::find_first_admin_user(&conn)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
            .ok_or_else(|| err_json(StatusCode::NOT_FOUND, "No admin user configured"))?;
        return Ok(admin.id);
    }

    if bearer.starts_with(auth::API_TOKEN_PREFIX) || bearer.starts_with("wmx_") {
        let owner_user_id = auth::verify_bearer_token(bearer, &state.db, &state.jwt_secret)
            .map_err(|_| err_json(StatusCode::UNAUTHORIZED, "Invalid API token"))?;
        return Ok(owner_user_id);
    }

    Err(err_json(
        StatusCode::UNAUTHORIZED,
        "Invalid S2S key or API token",
    ))
}

async fn sso_mint(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<SsoMintRequest>,
) -> Result<Json<SsoMintResponse>, (StatusCode, Json<serde_json::Value>)> {
    let tenant_id = req.tenant_id.trim();
    let external_user_id = req.external_user_id.trim();
    let raw_handle = req.bot_handle.trim().trim_start_matches('@');
    if tenant_id.is_empty() || external_user_id.is_empty() || raw_handle.is_empty() {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "tenantId, externalUserId, and botHandle are required",
        ));
    }
    let display_name = {
        let trimmed = req.display_name.trim();
        if trimmed.is_empty() {
            external_user_id
        } else {
            trimmed
        }
    };

    let owner_user_id = authorize_sso_mint(&headers, &state)?;

    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    let bot = db::terminal_bots::find_active_bot_by_handle(&conn, &owner_user_id, raw_handle)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
        .ok_or_else(|| {
            err_json(
                StatusCode::NOT_FOUND,
                format!("Bot @{raw_handle} not found"),
            )
        })?;

    let embed_user = db::users::upsert_embed_user(&conn, tenant_id, external_user_id, display_name)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;

    let code = generate_sso_code()?;
    let code_hash = auth::hash_token(&code);
    let code_id = uuid::Uuid::new_v4().to_string();
    let expires_at = db::now_ms() + SSO_CODE_TTL_SECS * 1000;

    db::embed_sessions::insert_sso_code(
        &conn,
        &db::embed_sessions::NewEmbedSsoCode {
            id: &code_id,
            code_hash: &code_hash,
            user_id: &embed_user.id,
            owner_user_id: &owner_user_id,
            tenant_id,
            external_user_id,
            display_name,
            bot_id: &bot.id,
            bot_handle: &bot.handle,
            expires_at,
        },
    )
    .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    drop(conn);

    // Optional zero-click Kitik CLI credential provisioning into the member's
    // isolated `KITIK_CONFIG_DIR` on the Bot's machine (never exposed to browser).
    // When `kitikCredentials` is omitted, probe the node so Kitik backend learns
    // whether to silently mint & re-call `sso/mint` without overwriting an active
    // rotating refresh token.
    let member_root = crate::routes::embed::compute_member_root(tenant_id, external_user_id);
    let kitik_config_dir = format!("{member_root}/.kitik");
    let (kitik_provisioned, needs_kitik_credentials) = if let Some(creds) = req.kitik_credentials {
        let cred_tenant = creds
            .tenant_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(tenant_id);
        let expires_at_iso = creds
            .access_expires_at
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| {
                (chrono::Utc::now() + chrono::Duration::minutes(15))
                    .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
            });
        match state
            .manager
            .embed_kitik_auth_provision(
                &bot.machine_id,
                &kitik_config_dir,
                &creds.server,
                cred_tenant,
                &creds.access_token,
                &creds.refresh_token,
                &expires_at_iso,
                creds.scopes,
                creds.context_name,
            )
            .await
        {
            Ok(reply) if reply.ok && reply.authenticated => (Some(true), Some(false)),
            Ok(reply) => {
                tracing::warn!(
                    machine_id = %bot.machine_id,
                    external_user_id = %external_user_id,
                    error = ?reply.error,
                    "sso/mint kitikCredentials provisioning returned non-ok"
                );
                (Some(false), Some(true))
            }
            Err(err) => {
                tracing::warn!(
                    machine_id = %bot.machine_id,
                    external_user_id = %external_user_id,
                    error = %err,
                    "sso/mint kitikCredentials provisioning failed (falling back to device banner)"
                );
                (Some(false), Some(true))
            }
        }
    } else {
        let needs = match tokio::time::timeout(
            std::time::Duration::from_secs(2),
            state
                .manager
                .embed_kitik_auth_status(&bot.machine_id, &kitik_config_dir),
        )
        .await
        {
            Ok(Ok(reply)) => Some(!reply.authenticated),
            _ => None,
        };
        (None, needs)
    };

    Ok(Json(SsoMintResponse {
        code,
        expires_in: SSO_CODE_TTL_SECS,
        embed_path: format!("/?embed=chat&bot={}", bot.handle),
        kitik_provisioned,
        needs_kitik_credentials,
    }))
}

pub(crate) fn redeem_embed_sso_code_conn(
    conn: &Connection,
    raw_code: &str,
    jwt_secret: &str,
) -> Result<SsoRedeemResponse, (StatusCode, Json<serde_json::Value>)> {
    let trimmed = raw_code.trim();
    if trimmed.len() <= SSO_CODE_PREFIX.len()
        || !trimmed[..SSO_CODE_PREFIX.len()].eq_ignore_ascii_case(SSO_CODE_PREFIX)
    {
        return Err(err_json(StatusCode::UNAUTHORIZED, "Invalid SSO code"));
    }
    let normalized = trimmed.to_ascii_lowercase();
    let code_hash = auth::hash_token(&normalized);

    let row = db::embed_sessions::find_sso_code_by_hash(conn, &code_hash)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?
        .ok_or_else(|| err_json(StatusCode::UNAUTHORIZED, "Invalid SSO code"))?;

    if row.used || row.expires_at < db::now_ms() {
        return Err(err_json(
            StatusCode::UNAUTHORIZED,
            "SSO code has expired or already been used",
        ));
    }

    let consumed = db::embed_sessions::consume_sso_code(conn, &row.id)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    if !consumed {
        return Err(err_json(
            StatusCode::UNAUTHORIZED,
            "SSO code has expired or already been used",
        ));
    }

    let ctx = EmbedAuthContext {
        tenant_id: row.tenant_id.clone(),
        external_user_id: row.external_user_id.clone(),
        owner_user_id: row.owner_user_id.clone(),
        bot_id: row.bot_id.clone(),
        bot_handle: row.bot_handle.clone(),
    };
    let token = auth::sign_embed_jwt(&row.user_id, &ctx, jwt_secret);

    Ok(SsoRedeemResponse {
        token,
        expires_in: EMBED_JWT_EXPIRY_SECS,
        user: SsoRedeemUser {
            id: row.user_id,
            display_name: row.display_name,
            external_user_id: row.external_user_id,
            tenant_id: row.tenant_id,
        },
        bot_handle: row.bot_handle,
        allowed_origins: embed_allowed_origins(),
    })
}

async fn sso_redeem(
    State(state): State<AppState>,
    Json(req): Json<SsoRedeemRequest>,
) -> Result<Json<SsoRedeemResponse>, (StatusCode, Json<serde_json::Value>)> {
    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let resp = redeem_embed_sso_code_conn(&conn, &req.code, &state.jwt_secret)?;
    Ok(Json(resp))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SsoRevokeCustomerRequest {
    tenant_id: String,
    external_user_id: String,
    customer_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SsoRevokeCustomerResponse {
    ok: bool,
    archived_sessions: usize,
}

async fn sso_revoke_customer(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<SsoRevokeCustomerRequest>,
) -> Result<Json<SsoRevokeCustomerResponse>, (StatusCode, Json<serde_json::Value>)> {
    let _owner_user_id = authorize_sso_mint(&headers, &state)?;
    let tenant_id = req.tenant_id.trim();
    let external_user_id = req.external_user_id.trim();
    let customer_id = req.customer_id.trim();
    if tenant_id.is_empty() || external_user_id.is_empty() || customer_id.is_empty() {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "tenantId, externalUserId, and customerId are required",
        ));
    }
    let conn = state
        .db
        .get()
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    let archived_sessions =
        db::embed_sessions::revoke_customer_access(&conn, tenant_id, external_user_id, customer_id)
            .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, format!("DB error: {e}")))?;
    Ok(Json(SsoRevokeCustomerResponse {
        ok: true,
        archived_sessions,
    }))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/auth/sso/mint", post(sso_mint))
        .route("/api/auth/sso/redeem", post(sso_redeem))
        .route("/api/auth/sso/revoke-customer", post(sso_revoke_customer))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::body::{to_bytes, Body};
    use axum::http::{header, Method, Request, StatusCode};
    use offdesk_protocol::{HubToMachine, MachineInfo, MachineToHub};
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use crate::attach_router::HubRouter;
    use crate::machine_manager::MachineManager;
    use crate::AppState;

    fn test_state() -> (AppState, String) {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "owner-1", "test", "owner-1", "Owner", None, "admin")
            .unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "m-1",
            "owner-1",
            "9950",
            Some("linux"),
            Some("/home/u"),
        )
        .unwrap();
        conn.execute(
            "INSERT INTO terminal_bots (id, user_id, space_id, terminal_id, machine_id, name, handle, role, engine, created_at, updated_at)
             VALUES ('bot-1', 'owner-1', NULL, 't-1', 'm-1', '嘉顺业务回复', 'bot-6867', 'sales', 'agy', 1, 1)",
            [],
        )
        .unwrap();
        let raw_token = format!("odk_{}", uuid::Uuid::new_v4().simple());
        crate::db::tokens::create_api_token(
            &conn,
            "tok-1",
            "owner-1",
            "s2s",
            &crate::auth::hash_token(&raw_token),
            None,
        )
        .unwrap();
        drop(conn);
        let state = AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool,
            jwt_secret: "test-secret".to_string(),
            base_url: "https://webmux.nas.chareice.site".to_string(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        };
        (state, raw_token)
    }

    #[tokio::test]
    async fn sso_mint_probes_needs_credentials_and_provisions_when_supplied() {
        let (state, api_token) = test_state();
        let (_conn_id, mut rx) = state
            .manager
            .register_machine(
                MachineInfo {
                    id: "m-1".to_string(),
                    name: "9950".to_string(),
                    os: "linux".to_string(),
                    home_dir: "/home/u".to_string(),
                    production: false,
                },
                Some("owner-1".to_string()),
            )
            .await;

        let manager = state.manager.clone();
        let mock_node = tokio::spawn(async move {
            // 1st call: EmbedKitikAuthStatus -> authenticated = false
            let msg1 = rx.recv().await.expect("status rpc");
            match msg1 {
                HubToMachine::EmbedKitikAuthStatus {
                    request_id,
                    kitik_config_dir,
                } => {
                    assert!(kitik_config_dir.ends_with("/jiashun/mary/.kitik"));
                    manager
                        .handle_machine_message(
                            "m-1",
                            MachineToHub::EmbedKitikAuthResult {
                                request_id,
                                ok: true,
                                authenticated: false,
                                user_code: None,
                                verification_url: None,
                                error: None,
                            },
                        )
                        .await;
                }
                other => panic!("unexpected msg1: {other:?}"),
            }
            // 2nd call: EmbedKitikAuthProvision -> authenticated = true
            let msg2 = rx.recv().await.expect("provision rpc");
            match msg2 {
                HubToMachine::EmbedKitikAuthProvision {
                    request_id,
                    kitik_config_dir,
                    server,
                    tenant_id,
                    access_token,
                    refresh_token,
                    scopes,
                    ..
                } => {
                    assert!(kitik_config_dir.ends_with("/jiashun/mary/.kitik"));
                    assert_eq!(server, "https://kitik.yunzhua.cc");
                    assert_eq!(tenant_id, "01KXA0DVQZDDVEB198ZWEZ1V8B");
                    assert_eq!(access_token, "tenonat_123");
                    assert_eq!(refresh_token, "tenonrt_456");
                    assert_eq!(scopes, vec!["messages.read".to_string()]);
                    manager
                        .handle_machine_message(
                            "m-1",
                            MachineToHub::EmbedKitikAuthResult {
                                request_id,
                                ok: true,
                                authenticated: true,
                                user_code: None,
                                verification_url: None,
                                error: None,
                            },
                        )
                        .await;
                }
                other => panic!("unexpected msg2: {other:?}"),
            }
        });

        let app = crate::routes::router().with_state(state.clone());

        // 1) Without kitikCredentials -> needsKitikCredentials: true
        let req1 = Request::builder()
            .method(Method::POST)
            .uri("/api/auth/sso/mint")
            .header(header::AUTHORIZATION, format!("Bearer {api_token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "tenantId": "01KXA0DVQZDDVEB198ZWEZ1V8B",
                    "externalUserId": "mary",
                    "displayName": "Mary",
                    "botHandle": "@bot-6867"
                })
                .to_string(),
            ))
            .unwrap();
        let resp1 = app.clone().oneshot(req1).await.unwrap();
        assert_eq!(resp1.status(), StatusCode::OK);
        let body1: Value = serde_json::from_slice(
            &to_bytes(resp1.into_body(), usize::MAX).await.unwrap(),
        )
        .unwrap();
        assert_eq!(body1["needsKitikCredentials"], json!(true));
        assert!(body1.get("kitikProvisioned").is_none());

        // 2) With kitikCredentials -> provisions on node & returns kitikProvisioned: true
        let req2 = Request::builder()
            .method(Method::POST)
            .uri("/api/auth/sso/mint")
            .header(header::AUTHORIZATION, format!("Bearer {api_token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "tenantId": "01KXA0DVQZDDVEB198ZWEZ1V8B",
                    "externalUserId": "mary",
                    "displayName": "Mary",
                    "botHandle": "@bot-6867",
                    "kitikCredentials": {
                        "server": "https://kitik.yunzhua.cc",
                        "tenantId": "01KXA0DVQZDDVEB198ZWEZ1V8B",
                        "accessToken": "tenonat_123",
                        "refreshToken": "tenonrt_456",
                        "accessExpiresAt": "2026-12-24T01:00:00.000Z",
                        "scopes": ["messages.read"]
                    }
                })
                .to_string(),
            ))
            .unwrap();
        let resp2 = app.oneshot(req2).await.unwrap();
        assert_eq!(resp2.status(), StatusCode::OK);
        let body2: Value = serde_json::from_slice(
            &to_bytes(resp2.into_body(), usize::MAX).await.unwrap(),
        )
        .unwrap();
        assert_eq!(body2["kitikProvisioned"], json!(true));
        assert_eq!(body2["needsKitikCredentials"], json!(false));

        mock_node.await.unwrap();
    }
}
