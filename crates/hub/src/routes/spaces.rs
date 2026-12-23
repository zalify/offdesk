use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::Json,
    routing::get,
    Router,
};
use offdesk_protocol::{SpaceInfo, WorkspaceGroupInfo};
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::db;
use crate::db::hot_cache;
use crate::db::spaces::SpacePatch;
use crate::db::types::SpaceRow;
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

fn not_found() -> ApiErr {
    (
        StatusCode::NOT_FOUND,
        Json(serde_json::json!({"error": "space not found"})),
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

pub(crate) fn space_info(row: SpaceRow) -> SpaceInfo {
    SpaceInfo {
        id: row.id,
        name: row.name,
        icon: row.icon,
        color: row.color,
        default_cwd: row.default_cwd,
        cloud_list_id: row.cloud_list_id,
        cloud_key: row.cloud_key,
        cloud_org_id: row.cloud_org_id,
        cloud_org_name: row.cloud_org_name,
        role: Some(db::space_members::ROLE_OWNER.to_string()),
        owner_name: None,
        member_count: None,
        bot_group_order: row.bot_group_order,
        sort_order: row.sort_order,
        created_at: row.created_at,
        updated_at: row.updated_at,
    }
}

/// List all Spaces accessible to `user_id`: owned Spaces (`role = "owner"`) followed by
/// invited Spaces (`role = "member"`).
pub(crate) fn list_accessible_spaces_for_user(
    conn: &rusqlite::Connection,
    user_id: &str,
) -> rusqlite::Result<Vec<SpaceInfo>> {
    let owned = db::spaces::list_spaces(conn, user_id)?;
    let counts = db::space_members::owned_space_member_counts(conn, user_id)?;
    let mut out: Vec<SpaceInfo> = owned
        .into_iter()
        .map(|row| {
            let member_count = counts.get(&row.id).copied().unwrap_or(0);
            let mut info = space_info(row);
            info.member_count = Some(member_count);
            info
        })
        .collect();
    let joined = db::space_members::list_joined_spaces(conn, user_id)?;
    for row in joined {
        let mut info = space_info(row.space);
        info.role = Some(db::space_members::ROLE_MEMBER.to_string());
        info.owner_name = Some(row.owner_name);
        info.member_count = Some(row.member_count);
        out.push(info);
    }
    Ok(out)
}

fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

#[derive(Deserialize)]
struct CreateSpaceRequest {
    name: String,
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    default_cwd: Option<String>,
    #[serde(default)]
    sort_order: Option<i64>,
}

#[derive(Deserialize, Default)]
struct UpdateSpaceRequest {
    #[serde(default)]
    name: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    icon: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    color: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    default_cwd: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    cloud_list_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    cloud_key: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    cloud_org_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    cloud_org_name: Option<Option<String>>,
    #[serde(default)]
    bot_group_order: Option<Vec<String>>,
    #[serde(default)]
    sort_order: Option<i64>,
}

async fn list_spaces(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<Vec<SpaceInfo>>, ApiErr> {
    if let Some(cached) = hot_cache::get_spaces(&state, &auth_user.user_id) {
        return Ok(Json(cached));
    }
    let user_id = auth_user.user_id.clone();
    let spaces = db_blocking(&state, move |conn| {
        list_accessible_spaces_for_user(conn, &user_id).map_err(db_err)
    })
    .await?;
    hot_cache::put_spaces(&state, &auth_user.user_id, spaces.clone());
    Ok(Json(spaces))
}

async fn create_space(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<CreateSpaceRequest>,
) -> Result<Json<SpaceInfo>, ApiErr> {
    if req.name.trim().is_empty() {
        return Err(bad_req("name must not be empty"));
    }
    let user_id = auth_user.user_id.clone();
    let info = db_blocking(&state, move |conn| {
        let name = req.name.trim();
        let sort_order = match req.sort_order {
            Some(order) => order,
            None => db::spaces::next_sort_order(conn, &user_id).map_err(db_err)?,
        };
        let id = uuid::Uuid::new_v4().to_string();
        let row = db::spaces::create_space(
            conn,
            &id,
            &user_id,
            name,
            req.icon.as_deref(),
            req.color.as_deref(),
            req.default_cwd.as_deref(),
            sort_order,
        )
        .map_err(db_err)?;
        Ok(space_info(row))
    })
    .await?;
    hot_cache::invalidate_spaces(&state, &auth_user.user_id);
    state
        .manager
        .publish_space_created(&auth_user.user_id, info.clone());
    Ok(Json(info))
}

async fn update_space(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(space_id): Path<String>,
    Json(req): Json<UpdateSpaceRequest>,
) -> Result<Json<SpaceInfo>, ApiErr> {
    if let Some(ref name) = req.name {
        if name.trim().is_empty() {
            return Err(bad_req("name must not be empty"));
        }
    }
    let user_id = auth_user.user_id.clone();
    let info = db_blocking(&state, move |conn| {
        let row = db::spaces::update_space(
            conn,
            &user_id,
            &space_id,
            SpacePatch {
                name: req.name.as_deref(),
                icon: req.icon.as_ref().map(|v| v.as_deref()),
                color: req.color.as_ref().map(|v| v.as_deref()),
                default_cwd: req.default_cwd.as_ref().map(|v| v.as_deref()),
                cloud_list_id: req.cloud_list_id.as_ref().map(|v| v.as_deref()),
                cloud_key: req.cloud_key.as_ref().map(|v| v.as_deref()),
                cloud_org_id: req.cloud_org_id.as_ref().map(|v| v.as_deref()),
                cloud_org_name: req.cloud_org_name.as_ref().map(|v| v.as_deref()),
                bot_group_order: req.bot_group_order.as_deref(),
                sort_order: req.sort_order,
            },
        )
        .map_err(db_err)?
        .ok_or_else(not_found)?;
        Ok(space_info(row))
    })
    .await?;
    hot_cache::invalidate_spaces(&state, &auth_user.user_id);
    state
        .manager
        .publish_space_updated(&auth_user.user_id, info.clone());
    Ok(Json(info))
}

async fn delete_space(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(space_id): Path<String>,
) -> Result<StatusCode, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let sid = space_id.clone();
    let affected_groups = db_blocking(&state, move |conn| {
        let affected_groups =
            db::workspace_groups::find_workspace_groups_by_space(conn, &user_id, &sid)
                .map_err(db_err)?;
        let deleted = db::spaces::delete_space(conn, &user_id, &sid).map_err(db_err)?;
        if !deleted {
            return Err(not_found());
        }
        Ok(affected_groups)
    })
    .await?;
    hot_cache::invalidate_spaces(&state, &auth_user.user_id);
    hot_cache::invalidate_terminal_bots(&state, &auth_user.user_id);
    for group in affected_groups {
        state.manager.publish_workspace_group_updated(
            &auth_user.user_id,
            WorkspaceGroupInfo {
                id: group.id,
                machine_id: group.machine_id,
                name: group.name,
                sort_order: group.sort_order,
                space_id: None,
            },
        );
    }
    state
        .manager
        .publish_space_deleted(&auth_user.user_id, &space_id);
    Ok(StatusCode::NO_CONTENT)
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/spaces", get(list_spaces).post(create_space))
        .route(
            "/api/spaces/{space_id}",
            axum::routing::patch(update_space).delete(delete_space),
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
        crate::db::users::create_user(&conn, "user-a", "test", "user-a", "A", None, "admin")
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
        method: Method,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let token = sign_jwt("user-a", &state.jwt_secret);
        let req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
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
    async fn spaces_hot_cache_serves_reads_and_invalidates_on_mutations() {
        let state_a = test_state();
        let state_b = test_state();

        // Warm empty cache for state_a.
        let (st, list) = call(&state_a, Method::GET, "/api/spaces", None).await;
        assert_eq!(st, StatusCode::OK);
        assert!(list.as_array().unwrap().is_empty());

        // Create invalidates cache immediately.
        let (st, created) = call(
            &state_a,
            Method::POST,
            "/api/spaces",
            Some(json!({"name": "Alpha"})),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let id = created["id"].as_str().unwrap().to_string();

        let (st, list) = call(&state_a, Method::GET, "/api/spaces", None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(list.as_array().unwrap().len(), 1);
        assert_eq!(list[0]["name"], "Alpha");

        // Isolated DB state_b with the same user_id sees its own empty list.
        let (st, list_b) = call(&state_b, Method::GET, "/api/spaces", None).await;
        assert_eq!(st, StatusCode::OK);
        assert!(list_b.as_array().unwrap().is_empty());

        // Patch invalidates cache immediately (including bot_group_order).
        let (st, updated) = call(
            &state_a,
            Method::PATCH,
            &format!("/api/spaces/{id}"),
            Some(json!({
                "name": "Beta",
                "bot_group_order": ["核心中台", "已上线运营", "核心中台", "  "]
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(updated["name"], "Beta");
        assert_eq!(updated["bot_group_order"], json!(["核心中台", "已上线运营"]));
        let (_, list) = call(&state_a, Method::GET, "/api/spaces", None).await;
        assert_eq!(list[0]["name"], "Beta");
        assert_eq!(list[0]["bot_group_order"], json!(["核心中台", "已上线运营"]));

        // Delete invalidates cache immediately.
        let (st, _) = call(&state_a, Method::DELETE, &format!("/api/spaces/{id}"), None).await;
        assert_eq!(st, StatusCode::NO_CONTENT);
        let (_, list) = call(&state_a, Method::GET, "/api/spaces", None).await;
        assert!(list.as_array().unwrap().is_empty());
    }
}
