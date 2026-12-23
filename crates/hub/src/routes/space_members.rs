use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::Json,
    routing::{delete, get, post},
    Router,
};
use serde::{Deserialize, Serialize};

use crate::auth::{self, AuthUser};
use crate::db::{self, hot_cache, space_members};
use crate::AppState;

type ApiErr = (StatusCode, Json<serde_json::Value>);

fn db_err(e: impl std::fmt::Display) -> ApiErr {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(serde_json::json!({"error": format!("DB error: {e}")})),
    )
}

fn bad_req(msg: impl Into<String>) -> ApiErr {
    (
        StatusCode::BAD_REQUEST,
        Json(serde_json::json!({"error": msg.into()})),
    )
}

fn forbidden(msg: impl Into<String>) -> ApiErr {
    (
        StatusCode::FORBIDDEN,
        Json(serde_json::json!({"error": msg.into()})),
    )
}

fn not_found(msg: impl Into<String>) -> ApiErr {
    (
        StatusCode::NOT_FOUND,
        Json(serde_json::json!({"error": msg.into()})),
    )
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

#[derive(Serialize)]
struct SpaceMembersResponse {
    space_id: String,
    is_owner: bool,
    owner: space_members::SpaceMemberInfo,
    members: Vec<space_members::SpaceMemberInfo>,
}

async fn list_members(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(space_id): Path<String>,
) -> Result<Json<SpaceMembersResponse>, ApiErr> {
    let caller_id = auth_user.user_id.clone();
    let resp = db_blocking(&state, move |conn| {
        let access = space_members::resolve_space_access(conn, &caller_id, &space_id)
            .map_err(db_err)?
            .ok_or_else(|| not_found("space not found"))?;
        let owner_user = db::users::find_user_by_id(conn, &access.owner_user_id)
            .map_err(db_err)?
            .ok_or_else(|| not_found("space owner not found"))?;
        let members = space_members::list_members(conn, &space_id).map_err(db_err)?;
        Ok(SpaceMembersResponse {
            space_id,
            is_owner: access.is_owner,
            owner: space_members::SpaceMemberInfo {
                user_id: owner_user.id,
                display_name: owner_user.display_name,
                avatar_url: owner_user.avatar_url,
                role: space_members::ROLE_OWNER.to_string(),
                joined_at: owner_user.created_at,
            },
            members,
        })
    })
    .await?;
    Ok(Json(resp))
}

async fn remove_member(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((space_id, target_user_id)): Path<(String, String)>,
) -> Result<StatusCode, ApiErr> {
    let caller_id = auth_user.user_id.clone();
    let target_id = target_user_id.clone();
    let owner_id = db_blocking(&state, move |conn| {
        let access = space_members::resolve_space_access(conn, &caller_id, &space_id)
            .map_err(db_err)?
            .ok_or_else(|| not_found("space not found"))?;
        if !access.is_owner && caller_id != target_id {
            return Err(forbidden("只有 Space 创建者可以移除其他成员"));
        }
        if target_id == access.owner_user_id {
            return Err(bad_req("不能移除 Space 创建者"));
        }
        let removed = space_members::remove_member(conn, &space_id, &target_id).map_err(db_err)?;
        if !removed {
            return Err(not_found("member not found"));
        }
        Ok(access.owner_user_id)
    })
    .await?;

    hot_cache::invalidate_spaces(&state, &owner_id);
    hot_cache::invalidate_spaces(&state, &target_user_id);
    hot_cache::invalidate_terminal_bots(&state, &owner_id);
    hot_cache::invalidate_terminal_bots(&state, &target_user_id);
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, Default)]
struct CreateInviteRequest {
    /// Optional expiry in hours (default: 720h = 30 days; 0 or null = never expires).
    #[serde(default)]
    expires_in_hours: Option<i64>,
}

#[derive(Serialize)]
struct CreateInviteResponse {
    id: String,
    space_id: String,
    token: String,
    url: String,
    created_at: i64,
    expires_at: Option<i64>,
}

async fn list_invites(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(space_id): Path<String>,
) -> Result<Json<Vec<space_members::SpaceInviteSummary>>, ApiErr> {
    let caller_id = auth_user.user_id.clone();
    let invites = db_blocking(&state, move |conn| {
        let access = space_members::resolve_space_access(conn, &caller_id, &space_id)
            .map_err(db_err)?
            .ok_or_else(|| not_found("space not found"))?;
        if !access.is_owner {
            return Err(forbidden("只有 Space 创建者可以查看邀请链接"));
        }
        space_members::list_active_invites(conn, &space_id).map_err(db_err)
    })
    .await?;
    Ok(Json(invites))
}

async fn create_invite(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(space_id): Path<String>,
    body: axum::body::Bytes,
) -> Result<Json<CreateInviteResponse>, ApiErr> {
    let req: CreateInviteRequest = if body.is_empty() {
        CreateInviteRequest::default()
    } else {
        serde_json::from_slice(&body).map_err(|e| bad_req(format!("invalid JSON: {e}")))?
    };
    let expires_in_hours = req.expires_in_hours.or(Some(24 * 30));
    let caller_id = auth_user.user_id.clone();
    let sid = space_id.clone();
    let (summary, token) = db_blocking(&state, move |conn| {
        let access = space_members::resolve_space_access(conn, &caller_id, &sid)
            .map_err(db_err)?
            .ok_or_else(|| not_found("space not found"))?;
        if !access.is_owner {
            return Err(forbidden("只有 Space 创建者可以生成邀请链接"));
        }
        space_members::create_invite(conn, &sid, &caller_id, expires_in_hours).map_err(db_err)
    })
    .await?;
    let base = state.base_url.trim_end_matches('/');
    let url = format!("{base}/?space_invite={token}");
    Ok(Json(CreateInviteResponse {
        id: summary.id,
        space_id: summary.space_id,
        token,
        url,
        created_at: summary.created_at,
        expires_at: summary.expires_at,
    }))
}

async fn revoke_invite(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path((space_id, invite_id)): Path<(String, String)>,
) -> Result<StatusCode, ApiErr> {
    let caller_id = auth_user.user_id.clone();
    db_blocking(&state, move |conn| {
        let access = space_members::resolve_space_access(conn, &caller_id, &space_id)
            .map_err(db_err)?
            .ok_or_else(|| not_found("space not found"))?;
        if !access.is_owner {
            return Err(forbidden("只有 Space 创建者可以撤销邀请链接"));
        }
        let revoked = space_members::revoke_invite(conn, &space_id, &invite_id).map_err(db_err)?;
        if !revoked {
            return Err(not_found("invite not found"));
        }
        Ok(())
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Public: preview an invite token before signing in.
async fn preview_invite(
    State(state): State<AppState>,
    Path(token): Path<String>,
) -> Result<Json<space_members::SpaceInvitePreview>, ApiErr> {
    let preview = db_blocking(&state, move |conn| {
        space_members::get_invite_preview_by_token(conn, &token)
            .map_err(db_err)?
            .ok_or_else(|| not_found("邀请链接无效或不存在"))
    })
    .await?;
    Ok(Json(preview))
}

#[derive(Deserialize)]
struct AcceptInviteRequest {
    token: String,
    #[serde(default)]
    display_name: Option<String>,
}

#[derive(Serialize)]
struct AcceptInviteUser {
    id: String,
    display_name: String,
    avatar_url: Option<String>,
    role: String,
    provider: String,
}

#[derive(Serialize)]
struct AcceptInviteResponse {
    token: String,
    user: AcceptInviteUser,
    space_id: String,
    space_name: String,
    role: String,
}

fn optional_jwt_user_id(headers: &HeaderMap, jwt_secret: &str) -> Option<String> {
    let raw = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())?;
    let token = raw.strip_prefix("Bearer ").map(str::trim)?;
    if token.is_empty() {
        return None;
    }
    auth::verify_jwt(token, jwt_secret).ok()
}

/// Public or authenticated: accept a Space invite link.
/// - If already authenticated with a valid JWT, joins the existing user into the Space.
/// - Otherwise creates a dedicated colleague account (`provider = "space_invite"`) with the
///   provided `display_name`, joins the Space, and returns a fresh session JWT.
async fn accept_invite(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<AcceptInviteRequest>,
) -> Result<Json<AcceptInviteResponse>, ApiErr> {
    let invite_token = req.token.trim().to_string();
    if invite_token.is_empty() {
        return Err(bad_req("缺少邀请码"));
    }
    let existing_user_id = optional_jwt_user_id(&headers, &state.jwt_secret);
    let requested_name = req
        .display_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let jwt_secret = state.jwt_secret.clone();
    let (resp, owner_id, member_id) = db_blocking(&state, move |conn| {
        let preview = space_members::get_invite_preview_by_token(conn, &invite_token)
            .map_err(db_err)?
            .ok_or_else(|| not_found("邀请链接无效或不存在"))?;
        if preview.revoked {
            return Err((
                StatusCode::GONE,
                Json(serde_json::json!({"error": "该邀请链接已被撤销"})),
            ));
        }
        if preview.expired {
            return Err((
                StatusCode::GONE,
                Json(serde_json::json!({"error": "该邀请链接已过期"})),
            ));
        }

        let user = if let Some(uid) = existing_user_id {
            match db::users::find_user_by_id(conn, &uid).map_err(db_err)? {
                Some(u) => u,
                None => create_invited_user(conn, requested_name.as_deref())?,
            }
        } else {
            create_invited_user(conn, requested_name.as_deref())?
        };

        let role = if user.id == preview.owner_user_id {
            space_members::ROLE_OWNER.to_string()
        } else {
            space_members::add_member(conn, &preview.space_id, &user.id).map_err(db_err)?;
            space_members::ROLE_MEMBER.to_string()
        };

        let jwt = auth::sign_jwt(&user.id, &jwt_secret);
        let member_id = user.id.clone();
        Ok((
            AcceptInviteResponse {
                token: jwt,
                user: AcceptInviteUser {
                    id: user.id,
                    display_name: user.display_name,
                    avatar_url: user.avatar_url,
                    role: user.role,
                    provider: user.provider,
                },
                space_id: preview.space_id,
                space_name: preview.space_name,
                role,
            },
            preview.owner_user_id,
            member_id,
        ))
    })
    .await?;

    hot_cache::invalidate_spaces(&state, &owner_id);
    hot_cache::invalidate_spaces(&state, &member_id);
    hot_cache::invalidate_terminal_bots(&state, &owner_id);
    hot_cache::invalidate_terminal_bots(&state, &member_id);
    Ok(Json(resp))
}

fn create_invited_user(
    conn: &rusqlite::Connection,
    requested_name: Option<&str>,
) -> Result<db::types::UserRow, ApiErr> {
    let name = requested_name
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| bad_req("请填写你的名字"))?;
    if name.chars().count() > 40 {
        return Err(bad_req("名字最多 40 个字符"));
    }
    let user_id = uuid::Uuid::new_v4().to_string();
    let provider_id = uuid::Uuid::new_v4().to_string();
    db::users::create_user(
        conn,
        &user_id,
        "space_invite",
        &provider_id,
        name,
        None,
        "user",
    )
    .map_err(db_err)
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/spaces/{space_id}/members", get(list_members))
        .route(
            "/api/spaces/{space_id}/members/{target_user_id}",
            delete(remove_member),
        )
        .route(
            "/api/spaces/{space_id}/invites",
            get(list_invites).post(create_invite),
        )
        .route(
            "/api/spaces/{space_id}/invites/{invite_id}",
            delete(revoke_invite),
        )
        .route("/api/space-invites/{token}", get(preview_invite))
        .route("/api/space-invites/accept", post(accept_invite))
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
        crate::db::users::create_user(&conn, "owner-1", "test", "owner-1", "老板", None, "admin")
            .unwrap();
        crate::db::spaces::create_space(&conn, "sp-sales", "owner-1", "外贸部", None, None, None, 0)
            .unwrap();
        drop(conn);
        AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool,
            jwt_secret: "test-secret".to_string(),
            base_url: "https://hub.example.com".to_string(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        }
    }

    async fn call(
        state: &AppState,
        bearer: Option<&str>,
        method: Method,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(tok) = bearer {
            builder = builder.header(header::AUTHORIZATION, format!("Bearer {tok}"));
        }
        let req = builder
            .body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
            .unwrap();
        let response = super::router()
            .with_state(state.clone())
            .oneshot(req)
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn invite_preview_accept_list_remove_and_revoke_lifecycle() {
        let state = test_state();
        let owner_jwt = sign_jwt("owner-1", &state.jwt_secret);

        // 1. Owner creates an invite link.
        let (st, created) = call(
            &state,
            Some(&owner_jwt),
            Method::POST,
            "/api/spaces/sp-sales/invites",
            Some(json!({})),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let invite_id = created["id"].as_str().unwrap().to_string();
        let invite_token = created["token"].as_str().unwrap().to_string();
        assert!(created["url"]
            .as_str()
            .unwrap()
            .starts_with("https://hub.example.com/?space_invite=sp_"));

        // 2. Public preview works without auth.
        let (st, preview) = call(
            &state,
            None,
            Method::GET,
            &format!("/api/space-invites/{invite_token}"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(preview["valid"], true);
        assert_eq!(preview["space_name"], "外贸部");
        assert_eq!(preview["owner_name"], "老板");

        // 3. New colleague accepts without existing account.
        let (st, accepted) = call(
            &state,
            None,
            Method::POST,
            "/api/space-invites/accept",
            Some(json!({ "token": invite_token, "display_name": "小王" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(accepted["space_id"], "sp-sales");
        assert_eq!(accepted["role"], "member");
        assert_eq!(accepted["user"]["display_name"], "小王");
        let member_jwt = accepted["token"].as_str().unwrap().to_string();
        let member_id = accepted["user"]["id"].as_str().unwrap().to_string();

        // 4. Both Owner and Member can list members; Member cannot create invites.
        let (st, list) = call(
            &state,
            Some(&member_jwt),
            Method::GET,
            "/api/spaces/sp-sales/members",
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(list["is_owner"], false);
        assert_eq!(list["members"].as_array().unwrap().len(), 1);
        assert_eq!(list["members"][0]["display_name"], "小王");

        let (st, _) = call(
            &state,
            Some(&member_jwt),
            Method::POST,
            "/api/spaces/sp-sales/invites",
            Some(json!({})),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // 5. Owner removes Member -> Member loses access immediately.
        let (st, _) = call(
            &state,
            Some(&owner_jwt),
            Method::DELETE,
            &format!("/api/spaces/sp-sales/members/{member_id}"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::NO_CONTENT);

        let (st, _) = call(
            &state,
            Some(&member_jwt),
            Method::GET,
            "/api/spaces/sp-sales/members",
            None,
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND);

        // 6. Owner revokes invite -> accept returns 410 GONE.
        let (st, _) = call(
            &state,
            Some(&owner_jwt),
            Method::DELETE,
            &format!("/api/spaces/sp-sales/invites/{invite_id}"),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::NO_CONTENT);

        let (st, _) = call(
            &state,
            None,
            Method::POST,
            "/api/space-invites/accept",
            Some(json!({ "token": invite_token, "display_name": "小李" })),
        )
        .await;
        assert_eq!(st, StatusCode::GONE);
    }

    async fn call_full(
        state: &AppState,
        bearer: Option<&str>,
        method: Method,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(tok) = bearer {
            builder = builder.header(header::AUTHORIZATION, format!("Bearer {tok}"));
        }
        let req = builder
            .body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
            .unwrap();
        let response = crate::routes::router()
            .with_state(state.clone())
            .oneshot(req)
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn space_member_isolation_shared_data_and_sender_attribution() {
        let state = test_state();
        {
            let conn = state.db.get().unwrap();
            crate::db::spaces::create_space(
                &conn,
                "sp-private",
                "owner-1",
                "私人空间",
                None,
                None,
                None,
                1,
            )
            .unwrap();
            crate::db::machines::ensure_machine_for_user(
                &conn,
                "m-1",
                "owner-1",
                "Mac",
                Some("macos"),
                Some("/tmp"),
            )
            .unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-sales",
                "m-1",
                "外贸 Bot",
                "/tmp",
                80,
                24,
            )
            .unwrap();
            crate::db::terminal_sessions::insert(
                &conn,
                "term-private",
                "m-1",
                "私人 Bot",
                "/tmp",
                80,
                24,
            )
            .unwrap();
            crate::db::terminal_bots::adopt_terminal(
                &conn,
                "owner-1",
                &crate::db::terminal_bots::AdoptRequest {
                    terminal_id: "term-sales",
                    name: "外贸客服",
                    role: Some("外贸跟单"),
                    handle: Some("sales"),
                    space_id: Some("sp-sales"),
                    is_manager: false,
                },
            )
            .unwrap();
            crate::db::terminal_bots::adopt_terminal(
                &conn,
                "owner-1",
                &crate::db::terminal_bots::AdoptRequest {
                    terminal_id: "term-private",
                    name: "财务助手",
                    role: Some("私人财务"),
                    handle: Some("finance"),
                    space_id: Some("sp-private"),
                    is_manager: false,
                },
            )
            .unwrap();
            crate::db::drafts::upsert_draft_with_tags_space_and_machine_ex(
                &conn,
                "owner-1",
                "报价单",
                "共享报价内容",
                "~",
                None,
                None,
                false,
                true,
                None,
                Some("sp-sales"),
            )
            .unwrap();
            crate::db::drafts::upsert_draft_with_tags_space_and_machine_ex(
                &conn,
                "owner-1",
                "私人笔记",
                "不能给成员看",
                "~",
                None,
                None,
                false,
                true,
                None,
                Some("sp-private"),
            )
            .unwrap();
        }

        let owner_jwt = sign_jwt("owner-1", &state.jwt_secret);
        let (_, inv) = call_full(
            &state,
            Some(&owner_jwt),
            Method::POST,
            "/api/spaces/sp-sales/invites",
            Some(json!({})),
        )
        .await;
        let inv_token = inv["token"].as_str().unwrap().to_string();

        let (st, accepted) = call_full(
            &state,
            None,
            Method::POST,
            "/api/space-invites/accept",
            Some(json!({ "token": inv_token, "display_name": "小王" })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let member_jwt = accepted["token"].as_str().unwrap().to_string();
        let member_id = accepted["user"]["id"].as_str().unwrap().to_string();

        // Member sees ONLY sp-sales (with role=member, owner_name=老板), never sp-private.
        let (st, spaces) = call_full(&state, Some(&member_jwt), Method::GET, "/api/spaces", None).await;
        assert_eq!(st, StatusCode::OK);
        let arr = spaces.as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["id"], "sp-sales");
        assert_eq!(arr[0]["role"], "member");
        assert_eq!(arr[0]["owner_name"], "老板");

        // Member sees ONLY 外贸客服 bot (shared_role=member), never 财务助手.
        let (st, bots) =
            call_full(&state, Some(&member_jwt), Method::GET, "/api/terminal-bots", None).await;
        assert_eq!(st, StatusCode::OK);
        let bots_arr = bots.as_array().unwrap();
        assert_eq!(bots_arr.len(), 1);
        assert_eq!(bots_arr[0]["name"], "外贸客服");
        assert_eq!(bots_arr[0]["shared_role"], "member");

        // Member sees ONLY sp-sales drafts, never sp-private drafts.
        let (st, drafts) =
            call_full(&state, Some(&member_jwt), Method::GET, "/api/drafts?space_id=sp-sales", None)
                .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(drafts.as_array().unwrap().len(), 1);
        assert_eq!(drafts[0]["title"], "报价单");

        let (st, private_drafts) = call_full(
            &state,
            Some(&member_jwt),
            Method::GET,
            "/api/drafts?space_id=sp-private",
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!(private_drafts.as_array().unwrap().is_empty());

        // Sender attribution helper: shared space prefixes both Member & Owner; solo space untouched;
        // Owner slash commands untouched; no double prefix.
        let conn = state.db.get().unwrap();
        assert_eq!(
            crate::db::space_members::format_shared_space_message(
                &conn,
                &member_id,
                Some("sp-sales"),
                false,
                "发给美国客户一份新报价"
            ),
            "[来自: 小王] 发给美国客户一份新报价"
        );
        assert_eq!(
            crate::db::space_members::format_shared_space_message(
                &conn,
                "owner-1",
                Some("sp-sales"),
                true,
                "我来确认下价格"
            ),
            "[来自: 老板] 我来确认下价格"
        );
        assert_eq!(
            crate::db::space_members::format_shared_space_message(
                &conn,
                "owner-1",
                Some("sp-sales"),
                true,
                "/compact"
            ),
            "/compact"
        );
        assert_eq!(
            crate::db::space_members::format_shared_space_message(
                &conn,
                "owner-1",
                Some("sp-private"),
                true,
                "私人消息不加前缀"
            ),
            "私人消息不加前缀"
        );
        assert_eq!(
            crate::db::space_members::format_shared_space_message(
                &conn,
                &member_id,
                Some("sp-sales"),
                false,
                "[来自: 小王] 已加过前缀"
            ),
            "[来自: 小王] 已加过前缀"
        );
    }
}
