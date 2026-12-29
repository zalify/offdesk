//! Durable High-Risk Action Approval Gate REST routes (`/api/action-approvals`).
//!
//! Security invariants:
//! - `POST /api/action-approvals`: Owner or Bot (Bots may ONLY create approvals for themselves).
//! - `GET  /api/action-approvals`: Auto-expires due rows; Bots see only their own approvals.
//! - `POST /api/action-approvals/{id}/approve`: STRICTLY OWNER ONLY (`403` for Bot callers).
//! - `POST /api/action-approvals/{id}/reject`: STRICTLY OWNER ONLY (`403` for Bot callers).
//! - `POST /api/action-approvals/{id}/consume`: Execution revalidation (atomic single-use
//!   `approved -> executed` verifying `payload_hash`, `expected_revision`, and expiry).

use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{get, post},
    Router,
};
use serde::{Deserialize, Serialize};

use super::terminal_bots::{actor_from_headers, bot_err, db_blocking, err_resp, ApiErr};
use crate::auth::AuthUser;
use crate::db::action_approvals::{
    self, ActionApprovalView, ConsumeApprovalInput, CreateApprovalInput,
};
use crate::db::now_ms;
use crate::AppState;

#[derive(Deserialize)]
struct CreateApprovalBody {
    #[serde(default)]
    bot_id: String,
    action_kind: String,
    target_summary: String,
    payload_hash: String,
    #[serde(default)]
    expected_revision: Option<i64>,
    #[serde(default)]
    ttl_seconds: Option<i64>,
    #[serde(default)]
    reason: Option<String>,
}

#[derive(Deserialize, Default)]
struct ListApprovalsQuery {
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    bot_id: Option<String>,
    #[serde(default)]
    space_id: Option<String>,
}

#[derive(Serialize)]
struct ListApprovalsResponse {
    approvals: Vec<ActionApprovalView>,
}

#[derive(Deserialize, Default)]
struct RejectApprovalBody {
    #[serde(default)]
    reason: Option<String>,
}

#[derive(Deserialize)]
struct ConsumeApprovalBody {
    payload_hash: String,
    #[serde(default)]
    expected_revision: Option<i64>,
}

async fn create_approval(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(body): Json<CreateApprovalBody>,
) -> Result<(StatusCode, Json<ActionApprovalView>), ApiErr> {
    let uid = auth_user.user_id.clone();
    let created = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &uid, &headers)?;
        action_approvals::create_approval(
            conn,
            &uid,
            &actor,
            CreateApprovalInput {
                bot_id: &body.bot_id,
                action_kind: &body.action_kind,
                target_summary: &body.target_summary,
                payload_hash: &body.payload_hash,
                expected_revision: body.expected_revision,
                ttl_seconds: body.ttl_seconds,
                reason: body.reason.as_deref(),
            },
            now_ms(),
        )
        .map_err(bot_err)
    })
    .await?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn list_approvals(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Query(query): Query<ListApprovalsQuery>,
) -> Result<Json<ListApprovalsResponse>, ApiErr> {
    let uid = auth_user.user_id.clone();
    let approvals = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &uid, &headers)?;
        action_approvals::list_approvals(
            conn,
            &uid,
            &actor,
            query.status.as_deref(),
            query.bot_id.as_deref(),
            query.space_id.as_deref(),
            now_ms(),
        )
        .map_err(bot_err)
    })
    .await?;
    Ok(Json(ListApprovalsResponse { approvals }))
}

async fn approve_approval(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ActionApprovalView>, ApiErr> {
    super::dispatcher::require_owner(
        &state,
        &auth_user,
        &headers,
        "only the human Owner can approve high-risk actions",
    )?;
    let uid = auth_user.user_id.clone();
    let updated = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &uid, &headers)?;
        action_approvals::approve_approval(conn, &uid, &actor, &id, now_ms()).map_err(bot_err)
    })
    .await?;
    Ok(Json(updated))
}

async fn reject_approval(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    body: Bytes,
) -> Result<Json<ActionApprovalView>, ApiErr> {
    super::dispatcher::require_owner(
        &state,
        &auth_user,
        &headers,
        "only the human Owner can reject high-risk actions",
    )?;
    let parsed: RejectApprovalBody = if body.iter().all(|b| b.is_ascii_whitespace()) {
        RejectApprovalBody::default()
    } else {
        serde_json::from_slice(&body)
            .map_err(|e| err_resp(StatusCode::BAD_REQUEST, format!("invalid json body: {e}")))?
    };
    let uid = auth_user.user_id.clone();
    let updated = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &uid, &headers)?;
        action_approvals::reject_approval(
            conn,
            &uid,
            &actor,
            &id,
            parsed.reason.as_deref(),
            now_ms(),
        )
        .map_err(bot_err)
    })
    .await?;
    Ok(Json(updated))
}

async fn consume_approval(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<ConsumeApprovalBody>,
) -> Result<Json<ActionApprovalView>, ApiErr> {
    let uid = auth_user.user_id.clone();
    let updated = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &uid, &headers)?;
        action_approvals::consume_approval(
            conn,
            &uid,
            &actor,
            &id,
            ConsumeApprovalInput {
                payload_hash: &body.payload_hash,
                expected_revision: body.expected_revision,
            },
            now_ms(),
        )
        .map_err(bot_err)
    })
    .await?;
    Ok(Json(updated))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/action-approvals",
            get(list_approvals).post(create_approval),
        )
        .route("/api/action-approvals/{id}/approve", post(approve_approval))
        .route("/api/action-approvals/{id}/reject", post(reject_approval))
        .route("/api/action-approvals/{id}/consume", post(consume_approval))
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
    use tower::ServiceExt;

    use super::*;
    use crate::attach_router::HubRouter;
    use crate::auth::sign_jwt;
    use crate::db::terminal_bots::{self, AdoptRequest, TERMINAL_ID_HEADER};
    use crate::machine_manager::MachineManager;

    fn test_state() -> AppState {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        crate::db::users::create_user(&conn, "user-a", "test", "user-a", "User A", None, "admin")
            .unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "m-a",
            "user-a",
            "m-a",
            Some("linux"),
            Some("/tmp"),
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

    fn seed_bot(state: &AppState, tid: &str, name: &str) -> String {
        let conn = state.db.get().unwrap();
        crate::db::terminal_sessions::insert(&conn, tid, "m-a", name, "/tmp", 80, 24).unwrap();
        terminal_bots::adopt_terminal(
            &conn,
            "user-a",
            &AdoptRequest {
                terminal_id: tid,
                name,
                role: Some("ops"),
                handle: None,
                space_id: None,
                is_manager: false,
            },
        )
        .unwrap()
        .id
    }

    async fn call(
        state: &AppState,
        method: Method,
        uri: &str,
        terminal: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let token = sign_jwt("user-a", &state.jwt_secret);
        let mut req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"));
        if body.is_some() {
            req = req.header(header::CONTENT_TYPE, "application/json");
        }
        if let Some(t) = terminal {
            req = req.header(TERMINAL_ID_HEADER, t);
        }
        let resp = router()
            .with_state(state.clone())
            .oneshot(
                req.body(Body::from(
                    body.map(|b| b.to_string()).unwrap_or_default(),
                ))
                .unwrap(),
            )
            .await
            .unwrap();
        let status = resp.status();
        let bytes = to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn http_lifecycle_blocks_bot_self_approval_and_enforces_single_use_consume() {
        let state = test_state();
        let bot_id = seed_bot(&state, "t-bot-1", "DeployBot");
        let bot2_id = seed_bot(&state, "t-bot-2", "PeerBot");

        // 1. Bot cannot create approval for another bot -> 403
        let (s, _) = call(
            &state,
            Method::POST,
            "/api/action-approvals",
            Some("t-bot-1"),
            Some(json!({
                "bot_id": bot2_id,
                "action_kind": "prod_deploy",
                "target_summary": "Deploy prod",
                "payload_hash": "sha256:deadbeef"
            })),
        )
        .await;
        assert_eq!(s, StatusCode::FORBIDDEN);

        // 2. Bot creates pending approval for itself -> 201
        let (s, created) = call(
            &state,
            Method::POST,
            "/api/action-approvals",
            Some("t-bot-1"),
            Some(json!({
                "bot_id": bot_id,
                "action_kind": "prod_deploy",
                "target_summary": "Deploy v3.2 to production",
                "payload_hash": "sha256:deadbeef",
                "expected_revision": 42,
                "ttl_seconds": 600,
                "reason": "hotfix"
            })),
        )
        .await;
        assert_eq!(s, StatusCode::CREATED, "{created}");
        let id = created["id"].as_str().unwrap().to_string();
        assert_eq!(created["status"], "pending");

        // 3. Bot attempts to self-approve -> 403 Forbidden!
        let (s, _) = call(
            &state,
            Method::POST,
            &format!("/api/action-approvals/{id}/approve"),
            Some("t-bot-1"),
            None,
        )
        .await;
        assert_eq!(s, StatusCode::FORBIDDEN);

        // 4. Bot attempts to self-reject -> 403 Forbidden!
        let (s, _) = call(
            &state,
            Method::POST,
            &format!("/api/action-approvals/{id}/reject"),
            Some("t-bot-1"),
            None,
        )
        .await;
        assert_eq!(s, StatusCode::FORBIDDEN);

        // 5. List pending approvals returns { approvals: [...] }
        let (s, list) = call(
            &state,
            Method::GET,
            "/api/action-approvals?status=pending",
            None,
            None,
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{list}");
        assert_eq!(list["approvals"].as_array().unwrap().len(), 1);

        // 6. Owner approves -> 200 approved
        let (s, approved) = call(
            &state,
            Method::POST,
            &format!("/api/action-approvals/{id}/approve"),
            None,
            None,
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{approved}");
        assert_eq!(approved["status"], "approved");

        // 7. Consume with wrong payload_hash -> 409 Conflict
        let (s, err) = call(
            &state,
            Method::POST,
            &format!("/api/action-approvals/{id}/consume"),
            Some("t-bot-1"),
            Some(json!({ "payload_hash": "sha256:tampered", "expected_revision": 42 })),
        )
        .await;
        assert_eq!(s, StatusCode::CONFLICT, "{err}");
        assert!(err["error"].as_str().unwrap().contains("payload_hash_mismatch"));

        // 8. Consume with matching hash & revision -> 200 executed
        let (s, executed) = call(
            &state,
            Method::POST,
            &format!("/api/action-approvals/{id}/consume"),
            Some("t-bot-1"),
            Some(json!({ "payload_hash": "sha256:deadbeef", "expected_revision": 42 })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{executed}");
        assert_eq!(executed["status"], "executed");

        // 9. Second consume -> 409 already_executed (strict single-use)
        let (s, err2) = call(
            &state,
            Method::POST,
            &format!("/api/action-approvals/{id}/consume"),
            Some("t-bot-1"),
            Some(json!({ "payload_hash": "sha256:deadbeef", "expected_revision": 42 })),
        )
        .await;
        assert_eq!(s, StatusCode::CONFLICT, "{err2}");
        assert!(err2["error"].as_str().unwrap().contains("already_executed"));
    }

    #[tokio::test]
    async fn http_reject_with_empty_body_and_expired_approval_conflict() {
        let state = test_state();
        let bot_id = seed_bot(&state, "t-bot-rej", "GuardBot");

        let (s, created) = call(
            &state,
            Method::POST,
            "/api/action-approvals",
            None,
            Some(json!({
                "bot_id": bot_id,
                "action_kind": "drop_db",
                "target_summary": "Drop staging",
                "payload_hash": "sha256:111"
            })),
        )
        .await;
        assert_eq!(s, StatusCode::CREATED);
        let id = created["id"].as_str().unwrap();

        let (s, rej) = call(
            &state,
            Method::POST,
            &format!("/api/action-approvals/{id}/reject"),
            None,
            None,
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{rej}");
        assert_eq!(rej["status"], "rejected");

        // Expired approval returns 409 approval_expired on approve
        let (s, exp_created) = call(
            &state,
            Method::POST,
            "/api/action-approvals",
            None,
            Some(json!({
                "bot_id": bot_id,
                "action_kind": "force_push",
                "target_summary": "Force push main",
                "payload_hash": "sha256:222",
                "ttl_seconds": 60
            })),
        )
        .await;
        assert_eq!(s, StatusCode::CREATED);
        let exp_id = exp_created["id"].as_str().unwrap();
        {
            let conn = state.db.get().unwrap();
            conn.execute(
                "UPDATE bot_action_approvals SET expires_at = 1 WHERE id = ?1",
                rusqlite::params![exp_id],
            )
            .unwrap();
        }
        let (s, err) = call(
            &state,
            Method::POST,
            &format!("/api/action-approvals/{exp_id}/approve"),
            None,
            None,
        )
        .await;
        assert_eq!(s, StatusCode::CONFLICT, "{err}");
        assert!(err["error"].as_str().unwrap().contains("approval_expired"));
    }
}
