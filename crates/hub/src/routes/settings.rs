use std::collections::HashMap;

use axum::{extract::State, http::StatusCode, response::Json, routing::get, Router};
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::db;
use crate::AppState;

#[derive(Serialize)]
struct SettingsResponse {
    settings: HashMap<String, String>,
}

#[derive(Deserialize)]
struct UpdateSettingsRequest {
    settings: HashMap<String, String>,
}

async fn get_settings(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<SettingsResponse>, (StatusCode, Json<serde_json::Value>)> {
    let conn = state.db.get().map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("DB error: {e}")})),
        )
    })?;

    let pairs =
        db::settings::get_all_effective_settings(&conn, &auth_user.user_id).map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": format!("DB error: {e}")})),
            )
        })?;

    let settings: HashMap<String, String> = pairs.into_iter().collect();

    Ok(Json(SettingsResponse { settings }))
}

async fn update_settings(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Json(req): Json<UpdateSettingsRequest>,
) -> Result<Json<SettingsResponse>, (StatusCode, Json<serde_json::Value>)> {
    let conn = state.db.get().map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("DB error: {e}")})),
        )
    })?;

    let mut settings = req.settings;
    // What agents call the person: one short line. A change rewrites every Bot's dossier.
    let mut name_changed = false;
    if let Some(raw) = settings.get_mut(db::settings::PREFERRED_NAME_KEY) {
        *raw = db::settings::clean_preferred_name(raw).map_err(|message| {
            (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": message })),
            )
        })?;
        let before = db::settings::preferred_name(&conn, &auth_user.user_id).map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": format!("DB error: {e}")})),
            )
        })?;
        name_changed = before.unwrap_or_default() != *raw;
    }

    // Upsert each setting; delete if value is empty string
    for (key, value) in &settings {
        if value.is_empty() {
            db::settings::delete_user_setting(&conn, &auth_user.user_id, key).map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({"error": format!("DB error: {e}")})),
                )
            })?;
        } else {
            db::settings::set_user_setting(&conn, &auth_user.user_id, key, value).map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({"error": format!("DB error: {e}")})),
                )
            })?;
        }
    }

    if name_changed {
        db::bot_dossier::bump_user_bots(&conn, &auth_user.user_id).map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": format!("DB error: {e}")})),
            )
        })?;
    }

    // Broadcast non-secret updated keys to the user's other connected devices so
    // cross-device settings (such as `pinned.threads`) converge immediately.
    // Never include `cloud.config` because it carries a Cloud bearer token and
    // browser events are retained in the in-memory replay buffer.
    let broadcast_settings: HashMap<String, String> = settings
        .into_iter()
        .filter(|(key, _)| key != "cloud.config")
        .collect();
    if !broadcast_settings.is_empty() {
        state
            .manager
            .publish_settings_updated(&auth_user.user_id, broadcast_settings);
    }

    // Return the updated full settings
    let pairs =
        db::settings::get_all_effective_settings(&conn, &auth_user.user_id).map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": format!("DB error: {e}")})),
            )
        })?;

    let settings: HashMap<String, String> = pairs.into_iter().collect();

    Ok(Json(SettingsResponse { settings }))
}

pub fn router() -> Router<AppState> {
    Router::new().route("/api/settings", get(get_settings).put(update_settings))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    use axum::{
        body::{to_bytes, Body},
        http::{header, Method, Request},
    };
    use offdesk_protocol::BrowserEvent;
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use crate::attach_router::HubRouter;
    use crate::auth::sign_jwt;
    use crate::machine_manager::MachineManager;

    fn test_state() -> AppState {
        let pool = Pool::builder()
            .max_size(1)
            .build(SqliteConnectionManager::memory())
            .unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        for user in ["user-a", "user-b"] {
            crate::db::users::create_user(&conn, user, "test", user, user, None, "admin").unwrap();
        }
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

    async fn put_settings(state: &AppState, user_id: &str, body: Value) -> (StatusCode, Value) {
        let token = sign_jwt(user_id, &state.jwt_secret);
        let req = Request::builder()
            .method(Method::PUT)
            .uri("/api/settings")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let response = router().with_state(state.clone()).oneshot(req).await.unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn update_settings_broadcasts_pinned_threads_to_owner_only() {
        let state = test_state();
        let mut events = state.manager.subscribe_events();

        let (status, resp) = put_settings(
            &state,
            "user-a",
            json!({
                "settings": {
                    "pinned.threads": "[\"t-1\",\"t-2\"]",
                    "cloud.config": "{\"token\":\"secret-token\"}"
                }
            }),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            resp["settings"]["pinned.threads"],
            json!("[\"t-1\",\"t-2\"]")
        );

        let envelope = events
            .try_recv()
            .expect("owner should receive settings_updated broadcast");
        assert_eq!(envelope.target_user_id.as_deref(), Some("user-a"));
        match envelope.event {
            BrowserEvent::SettingsUpdated { settings } => {
                assert_eq!(
                    settings.get("pinned.threads").map(String::as_str),
                    Some("[\"t-1\",\"t-2\"]")
                );
                assert!(
                    !settings.contains_key("cloud.config"),
                    "cloud.config must never be broadcast over browser events"
                );
            }
            other => panic!("expected SettingsUpdated, got {other:?}"),
        }

        assert!(
            events.try_recv().is_err(),
            "no extra broadcasts should be emitted for other users"
        );
    }

    #[tokio::test]
    async fn update_settings_only_cloud_config_skips_broadcast() {
        let state = test_state();
        let mut events = state.manager.subscribe_events();

        let (status, _) = put_settings(
            &state,
            "user-a",
            json!({
                "settings": {
                    "cloud.config": "{\"token\":\"secret-token\"}"
                }
            }),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert!(events.try_recv().is_err());
    }
}
