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
