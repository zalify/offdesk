//! Bot asks: a terminal Bot puts a structured question to the owner.
//!
//! - `POST /api/bot-asks`                 a Bot asks (`X-Offdesk-Terminal-Id` of a Bot terminal)
//! - `GET  /api/bot-asks`                 list (`space_id` / `unscoped` / `status` / `limit`)
//! - `GET  /api/bot-asks/{id}`            one ask, with its delivery status
//! - `POST /api/bot-asks/{id}/answer`     the owner picks an option or writes text
//! - `POST /api/bot-asks/{id}/skip`       the owner skips
//! - `POST /api/bot-asks/{id}/fulfill-secret` the owner atomically saves an encrypted Vault secret and answers with a plaintext-free receipt
//!
//! Answering and skipping are owner-only: a request carrying a terminal id is never the
//! owner (see `terminal_bots::resolve_actor`). The UI answers through the same code via
//! `POST /api/needs-you/reply` (`kind: bot_ask`). Neither types anything itself: the
//! answer is queued and `bot_ask_delivery` types it when it is safe. Like the other Bot
//! routes these are not in `auth::scoped_route`: full access only.

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{get, post},
    Router,
};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::terminal_bots::{actor_from_headers, bot_err, db_blocking, db_err, err_resp, ApiErr};
use crate::auth::AuthUser;
use crate::db::bot_asks::{self, AnswerInput, BotAskRow, BotAskSecretSpec, NewAsk};
use crate::db::bot_text::clean_plain;
use crate::db::terminal_bots::{Actor, SpaceScope, TERMINAL_ID_HEADER};
use crate::db::vault::{self, NewVaultSecret, UpdateVaultSecret, VaultSecretSummary};
use crate::AppState;
use offdesk_protocol::BrowserEvent;

#[derive(Deserialize)]
struct CreateAskBody {
    question: String,
    #[serde(default)]
    options: Vec<String>,
    #[serde(default)]
    recommended: Option<String>,
    #[serde(default = "yes")]
    allow_free_text: bool,
    /// Ledger item number or id; it becomes `needs_you`.
    #[serde(default)]
    item: Option<String>,
    /// Optional encrypted secret request spec (`offdesk vault request`).
    #[serde(default)]
    secret_spec: Option<BotAskSecretSpec>,
}

#[derive(Deserialize)]
struct FulfillSecretBody {
    secret_value: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    env_var: Option<String>,
    #[serde(default)]
    project_group: Option<String>,
    #[serde(default)]
    username: Option<String>,
    #[serde(default)]
    notes: Option<String>,
    #[serde(default)]
    replace_existing_id: Option<String>,
    #[serde(default)]
    device_id: Option<String>,
}

#[derive(Serialize)]
struct FulfillSecretResponse {
    ask: BotAskRow,
    secret: VaultSecretSummary,
}

fn yes() -> bool {
    true
}

#[derive(Deserialize)]
struct ListQuery {
    space_id: Option<String>,
    #[serde(default)]
    unscoped: bool,
    status: Option<String>,
    limit: Option<i64>,
}

#[derive(Deserialize, Default)]
struct AnswerBody {
    #[serde(default)]
    option_id: Option<String>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    device_id: Option<String>,
}

async fn create_ask(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(body): Json<CreateAskBody>,
) -> Result<(StatusCode, Json<BotAskRow>), ApiErr> {
    let user_id = auth_user.user_id.clone();
    let ask = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        let ask = bot_asks::create_ask(
            conn,
            &user_id,
            &actor,
            &NewAsk {
                question: &body.question,
                options: &body.options,
                recommended: body.recommended.as_deref(),
                allow_free_text: body.allow_free_text,
                item: body.item.as_deref(),
                terminal: headers.get(TERMINAL_ID_HEADER).and_then(|v| v.to_str().ok()),
                secret_spec: body.secret_spec.as_ref(),
            },
        )
        .map_err(bot_err)?;
        if let Some(item_id) = ask.item_id.as_deref() {
            if let Ok(Some(item)) = crate::db::bot_work_items::find_item(conn, &user_id, item_id) {
                super::terminal_bots::link_terminal_to_item(conn, &actor, &headers, &item);
            }
        }
        Ok(ask)
    })
    .await?;
    announce(&state, &auth_user.user_id, &ask);
    Ok((StatusCode::CREATED, Json(ask)))
}

/// Tells the user's apps the open question cards changed, so a card shows (or goes)
/// without waiting for the app to refocus.
fn announce(state: &AppState, user_id: &str, ask: &BotAskRow) {
    state.manager.send_event(
        Some(user_id.to_string()),
        BrowserEvent::BotAskUpdated {
            ask_id: ask.id.clone(),
            terminal_id: ask.terminal_id.clone(),
            status: ask.status.clone(),
        },
    );
}

async fn list_asks(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Query(query): Query<ListQuery>,
) -> Result<Json<Vec<BotAskRow>>, ApiErr> {
    let user_id = auth_user.user_id;
    let asks = db_blocking(&state, move |conn| {
        let scope =
            SpaceScope::from_query(query.space_id.as_deref(), query.unscoped).map_err(bot_err)?;
        let status = query
            .status
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let limit = query.limit.unwrap_or(100).clamp(1, 500);
        if let SpaceScope::Space(sid) = scope {
            let owner_id =
                crate::db::space_members::effective_space_owner(conn, &user_id, Some(sid))
                    .map_err(db_err)?;
            return bot_asks::list_asks(conn, &owner_id, scope, status, limit).map_err(bot_err);
        }
        let mut out = bot_asks::list_asks(conn, &user_id, scope, status, limit).map_err(bot_err)?;
        if matches!(scope, SpaceScope::All) {
            let joined = crate::db::space_members::list_joined_space_owners(conn, &user_id)
                .map_err(db_err)?;
            for (sid, owner_id) in joined {
                if owner_id == user_id {
                    continue;
                }
                if let Ok(extra) =
                    bot_asks::list_asks(conn, &owner_id, SpaceScope::Space(&sid), status, limit)
                {
                    out.extend(extra);
                }
            }
        }
        Ok(out)
    })
    .await?;
    Ok(Json(asks))
}

async fn get_ask(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<BotAskRow>, ApiErr> {
    let user_id = auth_user.user_id;
    let ask = db_blocking(&state, move |conn| {
        let owner_id = crate::db::space_members::resolve_bot_ask_owner(conn, &user_id, &id)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "ask not found"))?;
        bot_asks::find_ask(conn, &owner_id, &id)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "ask not found"))
    })
    .await?;
    Ok(Json(ask))
}

/// Answer or skip an ask as the owner, then try to deliver it right away (the delivery
/// loop retries whatever holds). Shared by the dedicated routes and
/// `POST /api/needs-you/reply`.
pub(crate) async fn close_as_owner(
    state: &AppState,
    user_id: &str,
    actor: &Actor,
    ask_id: &str,
    skip: bool,
    input: &AnswerInput<'_>,
    device: Option<&str>,
) -> Result<BotAskRow, ApiErr> {
    let uid = user_id.to_string();
    let actor = actor.clone();
    let ask_id = ask_id.to_string();
    let option_id = input.option_id.map(str::to_string);
    let text = input.text.map(str::to_string);
    let device = device.map(str::to_string);
    let ask = db_blocking(state, move |conn| {
        let owned_input = AnswerInput {
            option_id: option_id.as_deref(),
            text: text.as_deref(),
        };
        if skip {
            bot_asks::skip_ask(conn, &uid, &actor, &ask_id, device.as_deref())
        } else {
            bot_asks::answer_ask(conn, &uid, &actor, &ask_id, &owned_input, device.as_deref())
        }
        .map_err(bot_err)
    })
    .await?;
    announce(state, user_id, &ask);
    let manager = state.manager.clone();
    let bot_id = ask.bot_id.clone();
    let terminal_id = ask.terminal_id.clone();
    tokio::spawn(async move {
        let _ = manager.ensure_bot_awake(&bot_id).await;
        manager.deliver_bot_asks_for_terminal(&terminal_id).await;
    });
    Ok(ask)
}

async fn answer_ask(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<AnswerBody>,
) -> Result<Json<BotAskRow>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let ask_id = id.clone();
    let (actor, owner_id) = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        let owner_id = crate::db::space_members::resolve_bot_ask_owner(conn, &user_id, &ask_id)
            .map_err(db_err)?
            .unwrap_or_else(|| user_id.clone());
        Ok((actor, owner_id))
    })
    .await?;
    let input = AnswerInput { option_id: body.option_id.as_deref(), text: body.text.as_deref() };
    let ask = close_as_owner(&state, &owner_id, &actor, &id, false, &input, body.device_id.as_deref()).await?;
    Ok(Json(ask))
}

async fn skip_ask(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    body: axum::body::Bytes,
) -> Result<Json<BotAskRow>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let ask_id = id.clone();
    let (actor, owner_id) = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        let owner_id = crate::db::space_members::resolve_bot_ask_owner(conn, &user_id, &ask_id)
            .map_err(db_err)?
            .unwrap_or_else(|| user_id.clone());
        Ok((actor, owner_id))
    })
    .await?;
    // The body is optional (`{"device_id": ...}`); a missing or unreadable one is fine
    let device = serde_json::from_slice::<AnswerBody>(&body).ok().and_then(|b| b.device_id);
    let ask = close_as_owner(&state, &owner_id, &actor, &id, true, &AnswerInput::default(), device.as_deref()).await?;
    Ok(Json(ask))
}

async fn fulfill_secret(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<FulfillSecretBody>,
) -> Result<Json<FulfillSecretResponse>, ApiErr> {
    if body.secret_value.trim().is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "secret_value must not be empty"));
    }
    let user_id = auth_user.user_id.clone();
    let ask_id = id.clone();
    let jwt_secret = state.jwt_secret.clone();

    let (ask, secret) = db_blocking(&state, move |conn| {
        let actor = actor_from_headers(conn, &user_id, &headers)?;
        if !matches!(actor, Actor::Owner) {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "only the owner can fulfill a secret ask",
            ));
        }

        let ask_owner: Option<String> = conn
            .query_row(
                "SELECT user_id FROM bot_asks WHERE id = ?1",
                params![ask_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_err)?;
        match ask_owner {
            None => return Err(err_resp(StatusCode::NOT_FOUND, "ask not found")),
            Some(owner) if owner != user_id => {
                return Err(err_resp(
                    StatusCode::FORBIDDEN,
                    "only the owner can fulfill this secret ask",
                ));
            }
            Some(_) => {}
        }

        let ask = bot_asks::find_ask(conn, &user_id, &ask_id)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "ask not found"))?;
        if ask.status != "open" {
            return Err(err_resp(
                StatusCode::CONFLICT,
                format!("this ask was already closed ({})", ask.status),
            ));
        }

        let spec = ask.secret_spec.as_ref();
        let explicit_name = body
            .name
            .as_deref()
            .map(clean_plain)
            .filter(|s| !s.is_empty())
            .or_else(|| spec.map(|s| s.name.clone()));
        let resolved_name = explicit_name.clone().unwrap_or_else(|| {
            ask.question
                .chars()
                .take(bot_asks::MAX_SECRET_NAME)
                .collect::<String>()
        });

        let explicit_category = body
            .category
            .as_deref()
            .map(clean_plain)
            .filter(|s| !s.is_empty())
            .or_else(|| spec.map(|s| s.category.clone()));
        let resolved_category = explicit_category
            .clone()
            .unwrap_or_else(|| "api_key".to_string());

        let resolved_env_var = body
            .env_var
            .as_deref()
            .and_then(bot_asks::sanitize_env_var)
            .or_else(|| spec.and_then(|s| s.env_var.clone()));

        let explicit_project_group = body
            .project_group
            .as_deref()
            .map(clean_plain)
            .filter(|s| !s.is_empty())
            .or_else(|| spec.and_then(|s| s.project_group.clone()));
        let resolved_project_group = explicit_project_group
            .clone()
            .unwrap_or_else(|| "general".to_string());

        let resolved_username = body
            .username
            .as_deref()
            .map(clean_plain)
            .filter(|s| !s.is_empty())
            .or_else(|| spec.and_then(|s| s.username.clone()));

        let resolved_notes = body
            .notes
            .as_deref()
            .map(clean_plain)
            .filter(|s| !s.is_empty());

        let replace_existing_id = body
            .replace_existing_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let vault_key = vault::derive_vault_key(&jwt_secret);
        let tx = conn.unchecked_transaction().map_err(db_err)?;

        let secret = match replace_existing_id {
            Some(existing_id) => {
                let updated = vault::update_secret(
                    &tx,
                    &vault_key,
                    &user_id,
                    existing_id,
                    UpdateVaultSecret {
                        name: explicit_name.as_deref(),
                        category: explicit_category.as_deref(),
                        project_group: explicit_project_group.as_deref(),
                        env_var: resolved_env_var.as_deref().map(Some),
                        username: resolved_username.as_deref().map(Some),
                        secret_value: Some(&body.secret_value),
                        notes: resolved_notes.as_deref().map(Some),
                    },
                )
                .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
                match updated {
                    Some(summary) => summary,
                    None => vault::create_secret(
                        &tx,
                        &vault_key,
                        NewVaultSecret {
                            user_id: &user_id,
                            name: &resolved_name,
                            category: &resolved_category,
                            project_group: &resolved_project_group,
                            env_var: resolved_env_var.as_deref(),
                            username: resolved_username.as_deref(),
                            secret_value: &body.secret_value,
                            notes: resolved_notes.as_deref(),
                        },
                    )
                    .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?,
                }
            }
            None => vault::create_secret(
                &tx,
                &vault_key,
                NewVaultSecret {
                    user_id: &user_id,
                    name: &resolved_name,
                    category: &resolved_category,
                    project_group: &resolved_project_group,
                    env_var: resolved_env_var.as_deref(),
                    username: resolved_username.as_deref(),
                    secret_value: &body.secret_value,
                    notes: resolved_notes.as_deref(),
                },
            )
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?,
        };

        // SECURITY INVARIANT: `secret_value` MUST NEVER appear in `receipt`,
        // `bot_asks.answer_text`, work-item events, logs, or HTTP response bodies.
        let short_id: String = secret.id.chars().take(8).collect();
        let env_part = secret
            .env_var
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(|e| format!(" (${e})"))
            .unwrap_or_default();
        let exec_hint = if secret
            .env_var
            .as_deref()
            .is_some_and(|e| !e.trim().is_empty())
        {
            format!("offdesk vault exec --secret {short_id} -- <cmd>（或 --stdin {short_id}）")
        } else {
            format!("offdesk vault exec --stdin {short_id} -- <cmd>（或 --env VAR={short_id}）")
        };
        let receipt = format!(
            "已加密存入 Vault：\"{}\"{env_part} (id: {short_id}, {})。请使用 {exec_hint} 注入使用（不要打印明文）。",
            secret.name, secret.masked_preview
        );

        bot_asks::close_secret_ask_in_tx(&tx, &ask, &receipt, body.device_id.as_deref())
            .map_err(bot_err)?;
        tx.commit().map_err(db_err)?;
        crate::bot_ask_delivery::wake_delivery();

        let updated_ask = bot_asks::find_ask(conn, &user_id, &ask_id)
            .map_err(db_err)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "ask not found"))?;
        Ok((updated_ask, secret))
    })
    .await?;

    announce(&state, &auth_user.user_id, &ask);
    let manager = state.manager.clone();
    let bot_id = ask.bot_id.clone();
    let terminal_id = ask.terminal_id.clone();
    tokio::spawn(async move {
        let _ = manager.ensure_bot_awake(&bot_id).await;
        manager.deliver_bot_asks_for_terminal(&terminal_id).await;
    });

    Ok(Json(FulfillSecretResponse { ask, secret }))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/bot-asks", post(create_ask).get(list_asks))
        .route("/api/bot-asks/{id}", get(get_ask))
        .route("/api/bot-asks/{id}/answer", post(answer_ask))
        .route("/api/bot-asks/{id}/skip", post(skip_ask))
        .route("/api/bot-asks/{id}/fulfill-secret", post(fulfill_secret))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use offdesk_protocol::BrowserEvent;

    use axum::{
        body::{to_bytes, Body},
        http::{header, Method, Request, StatusCode},
    };
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use crate::db::terminal_bots::TERMINAL_ID_HEADER;
    use crate::{attach_router::HubRouter, auth::sign_jwt, machine_manager::MachineManager, AppState};

    fn test_state() -> AppState {
        let pool = Pool::builder().max_size(1).build(SqliteConnectionManager::memory()).unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        for (user, machine) in [("user-a", "m-a"), ("user-b", "m-b")] {
            crate::db::users::create_user(&conn, user, "test", user, user, None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(&conn, machine, user, machine, Some("linux"), Some("/tmp"))
                .unwrap();
        }
        for (term, machine) in [("t1", "m-a"), ("t2", "m-a"), ("t-plain", "m-a"), ("t-b", "m-b")] {
            crate::db::terminal_sessions::insert(&conn, term, machine, "t", "/tmp", 80, 24).unwrap();
        }
        crate::db::spaces::create_space(&conn, "s-a", "user-a", "A", None, None, None, 0).unwrap();
        crate::db::spaces::create_space(&conn, "s-b", "user-b", "Theirs", None, None, None, 0).unwrap();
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

    fn app(state: &AppState) -> Router {
        super::super::terminal_bots::router()
            .merge(super::router())
            .merge(super::super::orchestrations::router())
            .with_state(state.clone())
    }

    use axum::Router;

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
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(t) = terminal {
            req = req.header(TERMINAL_ID_HEADER, t);
        }
        let response = app(state)
            .oneshot(req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    async fn adopt(state: &AppState, term: &str, name: &str, space: Option<&str>) -> String {
        let mut body = json!({"terminal_id": term, "name": name});
        if let Some(s) = space {
            body["space_id"] = json!(s);
        }
        let (status, bot) = call(state, Method::POST, "/api/terminal-bots", None, Some(body)).await;
        assert_eq!(status, StatusCode::CREATED, "{bot}");
        bot["id"].as_str().unwrap().to_string()
    }

    fn ask_body() -> Value {
        json!({"question": "Ship it?", "options": ["Yes", "No"], "recommended": "Yes"})
    }

    #[tokio::test]
    async fn asking_and_answering_tell_the_apps() {
        let state = test_state();
        adopt(&state, "t1", "A", None).await;
        let mut events = state.manager.subscribe_events();
        let (status, ask) = call(&state, Method::POST, "/api/bot-asks", Some("t1"), Some(ask_body())).await;
        assert_eq!(status, StatusCode::CREATED);
        let id = ask["id"].as_str().unwrap().to_string();
        let mut seen = Vec::new();
        let (status, _) = call(&state, Method::POST, &format!("/api/bot-asks/{id}/skip"), None, None).await;
        assert_eq!(status, StatusCode::OK);
        while let Ok(envelope) = events.try_recv() {
            if let BrowserEvent::BotAskUpdated { ask_id, terminal_id, status } = envelope.event {
                assert_eq!((ask_id.as_str(), terminal_id.as_str()), (id.as_str(), "t1"));
                seen.push(status);
            }
        }
        assert_eq!(seen, ["open", "skipped"]);
    }

    #[tokio::test]
    async fn create_validates_actor_limits_and_item_ownership() {
        let state = test_state();
        adopt(&state, "t1", "A", None).await;
        adopt(&state, "t2", "B", None).await;
        call(&state, Method::POST, "/api/work-items", Some("t1"), Some(json!({"title": "mine"}))).await;

        // Not a bot terminal: 400. The UI (no header) is not a bot either: 403.
        let (status, body) = call(&state, Method::POST, "/api/bot-asks", Some("t-plain"), Some(ask_body())).await;
        assert_eq!((status, body["error"].as_str()), (StatusCode::BAD_REQUEST, Some("not a bot terminal")));
        let (status, _) = call(&state, Method::POST, "/api/bot-asks", None, Some(ask_body())).await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        let bad = |patch: Value| {
            let mut b = ask_body();
            for (k, v) in patch.as_object().unwrap() {
                b[k] = v.clone();
            }
            b
        };
        for body in [
            bad(json!({"question": "q".repeat(301)})),
            bad(json!({"options": []})),
            bad(json!({"options": ["1", "2", "3", "4", "5", "6", "7"]})),
            bad(json!({"options": ["o".repeat(81)]})),
            bad(json!({"recommended": "Maybe"})),
        ] {
            let (status, resp) = call(&state, Method::POST, "/api/bot-asks", Some("t1"), Some(body)).await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{resp}");
        }

        // Item ownership: B cannot attach to A's item; A can, and the item goes needs_you.
        let mut with_item = ask_body();
        with_item["item"] = json!("1");
        let (status, _) = call(&state, Method::POST, "/api/bot-asks", Some("t2"), Some(with_item.clone())).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, ask) = call(&state, Method::POST, "/api/bot-asks", Some("t1"), Some(with_item)).await;
        assert_eq!(status, StatusCode::CREATED, "{ask}");
        assert_eq!((ask["recommended"].as_str(), ask["item_number"].as_i64(), ask["status"].as_str()), (Some("1"), Some(1), Some("open")));
        let (_, item) = call(&state, Method::GET, "/api/work-items/1", None, None).await;
        assert_eq!(item["status"], "needs_you");
        let asked = item["events"].as_array().unwrap().last().unwrap().clone();
        assert_eq!(asked["kind"], "asked");
        // The detail carries who asked (by name, not id) and the ask itself, so the app can
        // show the question and its options and answer it in place.
        assert_eq!(asked["actor_name"], "A");
        assert_eq!(asked["ask"]["id"], ask["id"]);
        assert_eq!(asked["ask"]["question"], "Ship it?");
        assert_eq!(asked["ask"]["status"], "open");
        assert_eq!(asked["ask"]["options"].as_array().unwrap().len(), 2);
        assert_eq!(item["events"][0]["kind"], "made");
        assert!(item["events"][0].get("ask").is_none());
    }

    #[tokio::test]
    async fn answer_is_owner_only_second_answer_is_409_and_skip_works() {
        let state = test_state();
        adopt(&state, "t1", "A", None).await;
        call(&state, Method::POST, "/api/work-items", Some("t1"), Some(json!({"title": "mine"}))).await;
        let mut with_item = ask_body();
        with_item["item"] = json!("1");
        let (_, ask) = call(&state, Method::POST, "/api/bot-asks", Some("t1"), Some(with_item.clone())).await;
        let id = ask["id"].as_str().unwrap().to_string();
        let answer = format!("/api/bot-asks/{id}/answer");

        // The Bot's own terminal cannot answer; neither can a non-bot terminal.
        let (status, _) = call(&state, Method::POST, &answer, Some("t1"), Some(json!({"option_id": "1"}))).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _) = call(&state, Method::POST, &answer, Some("t-plain"), Some(json!({"option_id": "1"}))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _) = call(&state, Method::POST, &format!("/api/bot-asks/{id}/skip"), Some("t1"), None).await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        let (status, done) = call(&state, Method::POST, &answer, None, Some(json!({"option_id": "1", "device_id": "phone"}))).await;
        assert_eq!(status, StatusCode::OK, "{done}");
        assert_eq!((done["status"].as_str(), done["answer_text"].as_str(), done["answered_by_device"].as_str()), (Some("answered"), Some("Yes"), Some("phone")));
        assert!(done["delivery_status"].is_string());
        let (_, item) = call(&state, Method::GET, "/api/work-items/1", None, None).await;
        assert_eq!(item["status"], "working");

        // Second answer and a skip afterwards: 409.
        let (status, _) = call(&state, Method::POST, &answer, None, Some(json!({"text": "again"}))).await;
        assert_eq!(status, StatusCode::CONFLICT);
        let (status, _) = call(&state, Method::POST, &format!("/api/bot-asks/{id}/skip"), None, None).await;
        assert_eq!(status, StatusCode::CONFLICT);

        // A fresh ask can be skipped (body optional).
        let (_, again) = call(&state, Method::POST, "/api/bot-asks", Some("t1"), Some(with_item)).await;
        let (status, skipped) = call(&state, Method::POST, &format!("/api/bot-asks/{}/skip", again["id"].as_str().unwrap()), None, None).await;
        assert_eq!((status, skipped["status"].as_str()), (StatusCode::OK, Some("skipped")));
        let (status, _) = call(&state, Method::POST, "/api/bot-asks/nope/answer", None, Some(json!({"option_id": "1"}))).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn needs_you_lists_asks_items_and_stale_and_filters_by_space() {
        let state = test_state();
        adopt(&state, "t1", "InA", Some("s-a")).await;
        adopt(&state, "t2", "Dflt", None).await;
        // InA: an item with an ask (the card is the ask). Dflt: a needs_you item with no ask,
        // and a stale working item.
        call(&state, Method::POST, "/api/work-items", Some("t1"), Some(json!({"title": "asked"}))).await;
        let mut ask = ask_body();
        ask["item"] = json!("1");
        call(&state, Method::POST, "/api/bot-asks", Some("t1"), Some(ask)).await;
        call(&state, Method::POST, "/api/work-items", Some("t2"), Some(json!({"title": "blocked on you"}))).await;
        call(&state, Method::PATCH, "/api/work-items/2", Some("t2"), Some(json!({"status": "needs_you"}))).await;
        call(&state, Method::POST, "/api/work-items", Some("t2"), Some(json!({"title": "forgotten"}))).await;
        {
            let conn = state.db.get().unwrap();
            let old = crate::db::now_ms() - 5 * crate::db::bot_work_items::DAY_MS;
            conn.execute("UPDATE bot_work_items SET updated_at = ?1 WHERE number = 3", rusqlite::params![old]).unwrap();
            conn.execute("UPDATE bot_work_item_events SET at = ?1 WHERE item_id = (SELECT id FROM bot_work_items WHERE number = 3)", rusqlite::params![old]).unwrap();
        }

        let (status, all) = call(&state, Method::GET, "/api/needs-you", None, None).await;
        assert_eq!(status, StatusCode::OK, "{all}");
        let rows = all.as_array().unwrap();
        let kind_of = |k: &str| rows.iter().filter(|r| r["kind"] == k).collect::<Vec<_>>();
        assert_eq!(rows.len(), 3, "{all}");
        let asks = kind_of("bot_ask");
        assert_eq!(asks.len(), 1);
        let card = asks[0];
        assert_eq!((card["recommended"].as_str(), card["bot_name"].as_str(), card["item_number"].as_i64(), card["space_id"].as_str()), (Some("1"), Some("InA"), Some(1), Some("s-a")));
        assert_eq!(card["options"].as_array().unwrap().len(), 2);
        assert_eq!(card["prompt"], "Ship it?");
        assert_eq!(card["allow_free_text"], true);
        let items = kind_of("bot_item");
        assert_eq!(items.len(), 2);
        let stale = items.iter().find(|r| r["item_number"] == 3).unwrap();
        assert_eq!((stale["stale"].as_bool(), stale["waited_days"].as_i64()), (Some(true), Some(5)));
        let needs = items.iter().find(|r| r["item_number"] == 2).unwrap();
        assert!(needs.get("stale").is_none());

        // Space filter: only InA's card in s-a; only Default's items when unscoped.
        let (_, in_a) = call(&state, Method::GET, "/api/needs-you?space_id=s-a", None, None).await;
        assert_eq!(in_a.as_array().unwrap().len(), 1);
        assert_eq!(in_a[0]["kind"], "bot_ask");
        let (_, unscoped) = call(&state, Method::GET, "/api/needs-you?unscoped=true", None, None).await;
        assert_eq!(unscoped.as_array().unwrap().len(), 2);
        assert!(unscoped.as_array().unwrap().iter().all(|r| r["kind"] == "bot_item"));
        // A foreign Space is refused, and so are both filters at once.
        let (status, _) = call(&state, Method::GET, "/api/needs-you?space_id=s-b", None, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = call(&state, Method::GET, "/api/needs-you?space_id=s-a&unscoped=true", None, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        // Answer through the shared reply endpoint: the card leaves the queue.
        let ask_id = card["ask_id"].as_str().unwrap();
        let (status, resp) = call(&state, Method::POST, "/api/needs-you/reply", Some("t1"), Some(json!({"kind": "bot_ask", "ask_id": ask_id, "option_id": "1"}))).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "a Bot terminal cannot answer: {resp}");
        let (status, resp) = call(&state, Method::POST, "/api/needs-you/reply", None, Some(json!({"kind": "bot_ask", "ask_id": ask_id, "option_id": "1"}))).await;
        assert_eq!(status, StatusCode::OK, "{resp}");
        let (status, _) = call(&state, Method::POST, "/api/needs-you/reply", None, Some(json!({"kind": "bot_ask", "ask_id": ask_id, "text": "again"}))).await;
        assert_eq!(status, StatusCode::CONFLICT);
        let (_, after) = call(&state, Method::GET, "/api/needs-you", None, None).await;
        // The answered ask is undelivered (no machine here) but only `held_no_agent`/`failed`
        // stay on the queue; the item is working again, so only the two Dflt items remain.
        assert_eq!(after.as_array().unwrap().len(), 2, "{after}");
        // Skip through the reply endpoint, and a bot_item has nothing to answer.
        let (status, _) = call(&state, Method::POST, "/api/needs-you/reply", None, Some(json!({"kind": "bot_item"}))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn answered_asks_that_cannot_be_delivered_stay_visible() {
        let state = test_state();
        let bot = adopt(&state, "t1", "A", None).await;
        let (_, ask) = call(&state, Method::POST, "/api/bot-asks", Some("t1"), Some(ask_body())).await;
        let id = ask["id"].as_str().unwrap();
        call(&state, Method::POST, "/api/needs-you/reply", None, Some(json!({"kind": "bot_ask", "ask_id": id, "option_id": "2"}))).await;
        // Let the delivery attempt the answer kicked off finish before setting the state.
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        {
            let conn = state.db.get().unwrap();
            crate::db::bot_asks::set_delivery_status(&conn, id, "held_no_agent").unwrap();
        }
        let (_, queue) = call(&state, Method::GET, "/api/needs-you", None, None).await;
        let card = &queue.as_array().unwrap()[0];
        assert_eq!((card["kind"].as_str(), card["delivery_status"].as_str(), card["answer_text"].as_str()), (Some("bot_ask"), Some("held_no_agent"), Some("No")));
        assert_eq!(card["bot_id"], bot.as_str());
        let (_, listed) = call(&state, Method::GET, "/api/bot-asks?status=answered", None, None).await;
        assert_eq!(listed.as_array().unwrap().len(), 1);
        let (status, _) = call(&state, Method::GET, "/api/bot-asks?status=weird", None, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    async fn call_as(
        state: &AppState,
        user: &str,
        method: Method,
        uri: &str,
        terminal: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let token = sign_jwt(user, &state.jwt_secret);
        let mut req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(t) = terminal {
            req = req.header(TERMINAL_ID_HEADER, t);
        }
        let response = app(state)
            .oneshot(req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn secret_ask_creation_validates_spec_and_allows_empty_options() {
        let state = test_state();
        adopt(&state, "t1", "A", None).await;

        let (status, ask) = call(
            &state,
            Method::POST,
            "/api/bot-asks",
            Some("t1"),
            Some(json!({
                "question": "请加密存入密钥「Stripe Live Key」",
                "options": [],
                "allow_free_text": false,
                "secret_spec": {
                    "name": "Stripe Live Key",
                    "category": "api_key",
                    "env_var": "stripe_secret_key",
                    "project_group": "billing",
                    "url": "https://dashboard.stripe.com/apikeys",
                    "hint": "Paste your restricted key"
                }
            })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{ask}");
        assert_eq!(ask["options"].as_array().unwrap().len(), 0);
        assert_eq!(ask["secret_spec"]["name"], "Stripe Live Key");
        assert_eq!(ask["secret_spec"]["env_var"], "STRIPE_SECRET_KEY");
        assert_eq!(ask["secret_spec"]["url"], "https://dashboard.stripe.com/apikeys");

        // Reject javascript: URL and empty name with 400.
        let (status, resp) = call(
            &state,
            Method::POST,
            "/api/bot-asks",
            Some("t1"),
            Some(json!({
                "question": "Bad URL",
                "options": [],
                "allow_free_text": false,
                "secret_spec": {
                    "name": "Bad Key",
                    "url": "javascript:alert(1)"
                }
            })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{resp}");

        let (status, resp) = call(
            &state,
            Method::POST,
            "/api/bot-asks",
            Some("t1"),
            Some(json!({
                "question": "Empty Name",
                "options": [],
                "allow_free_text": false,
                "secret_spec": {
                    "name": "   "
                }
            })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{resp}");
    }

    #[tokio::test]
    async fn fulfill_secret_encrypts_in_vault_never_leaks_plaintext_and_supports_replace() {
        let state = test_state();
        adopt(&state, "t1", "A", None).await;
        call(&state, Method::POST, "/api/work-items", Some("t1"), Some(json!({"title": "deploy"}))).await;

        let (status, ask) = call(
            &state,
            Method::POST,
            "/api/bot-asks",
            Some("t1"),
            Some(json!({
                "question": "请加密存入密钥「OpenAI Prod」",
                "options": [],
                "allow_free_text": false,
                "item": "1",
                "secret_spec": {
                    "name": "OpenAI Prod",
                    "category": "api_key",
                    "env_var": "OPENAI_API_KEY",
                    "project_group": "webmux",
                    "url": "https://platform.openai.com/api-keys"
                }
            })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{ask}");
        let ask_id = ask["id"].as_str().unwrap().to_string();
        let fulfill_uri = format!("/api/bot-asks/{ask_id}/fulfill-secret");

        let raw_secret = "sk-proj-UltraSecretPlaintextValue987654321";

        // Terminal bot actor cannot call fulfill-secret -> 403.
        let (status, _) = call(
            &state,
            Method::POST,
            &fulfill_uri,
            Some("t1"),
            Some(json!({ "secret_value": raw_secret })),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        // Non-owner user cannot call fulfill-secret -> 403.
        let (status, _) = call_as(
            &state,
            "user-b",
            Method::POST,
            &fulfill_uri,
            None,
            Some(json!({ "secret_value": raw_secret })),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        // Empty secret_value -> 400.
        let (status, _) = call(
            &state,
            Method::POST,
            &fulfill_uri,
            None,
            Some(json!({ "secret_value": "   " })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        // Owner fulfills secret atomically.
        let (status, resp) = call(
            &state,
            Method::POST,
            &fulfill_uri,
            None,
            Some(json!({
                "secret_value": raw_secret,
                "device_id": "web-browser"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{resp}");

        // Response JSON must NEVER contain the plaintext secret!
        let resp_str = resp.to_string();
        assert!(!resp_str.contains(raw_secret), "plaintext leaked in response: {resp_str}");
        assert!(!resp_str.contains("UltraSecretPlaintext"), "plaintext leaked in response: {resp_str}");

        let secret_id = resp["secret"]["id"].as_str().unwrap().to_string();
        let short_id = &secret_id[..8];
        assert_eq!(resp["secret"]["name"], "OpenAI Prod");
        assert_eq!(resp["secret"]["category"], "api_key");
        assert_eq!(resp["secret"]["project_group"], "webmux");
        assert_eq!(resp["secret"]["env_var"], "OPENAI_API_KEY");
        assert_eq!(resp["ask"]["status"], "answered");
        assert_eq!(resp["ask"]["answered_by_device"], "web-browser");

        let answer_text = resp["ask"]["answer_text"].as_str().unwrap();
        assert!(!answer_text.contains(raw_secret));
        assert!(!answer_text.contains("UltraSecretPlaintext"));
        assert!(answer_text.contains(short_id), "{answer_text}");
        assert!(answer_text.contains("offdesk vault exec"), "{answer_text}");
        assert!(answer_text.contains("$OPENAI_API_KEY"), "{answer_text}");

        // Verify stored encrypted value in Vault decrypts accurately via reveal_secret.
        {
            let conn = state.db.get().unwrap();
            let key = crate::db::vault::derive_vault_key(&state.jwt_secret);
            let revealed = crate::db::vault::reveal_secret(&conn, &key, "user-a", &secret_id)
                .unwrap()
                .unwrap();
            assert_eq!(revealed, raw_secret);

            // Verify raw DB bot_asks.answer_text has zero plaintext.
            let db_answer: String = conn
                .query_row(
                    "SELECT answer_text FROM bot_asks WHERE id = ?1",
                    rusqlite::params![ask_id],
                    |r| r.get(0),
                )
                .unwrap();
            assert!(!db_answer.contains("UltraSecretPlaintext"));
        }

        // Work item moved back to working.
        let (_, item) = call(&state, Method::GET, "/api/work-items/1", None, None).await;
        assert_eq!(item["status"], "working");
        assert!(!item.to_string().contains("UltraSecretPlaintext"));

        // Second fulfill attempt returns 409 Conflict and does NOT duplicate the secret.
        let (status, _) = call(
            &state,
            Method::POST,
            &fulfill_uri,
            None,
            Some(json!({ "secret_value": "sk-proj-AnotherSecret11111111" })),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
        {
            let conn = state.db.get().unwrap();
            assert_eq!(
                crate::db::vault::list_secrets(&conn, "user-a", None, None).unwrap().len(),
                1
            );
        }

        // Now test replace_existing_id updates in place without duplicating!
        let (status, ask2) = call(
            &state,
            Method::POST,
            "/api/bot-asks",
            Some("t1"),
            Some(json!({
                "question": "Rotate OpenAI Prod key",
                "options": [],
                "allow_free_text": false,
                "secret_spec": {
                    "name": "OpenAI Prod",
                    "category": "api_key",
                    "env_var": "OPENAI_API_KEY"
                }
            })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{ask2}");
        let ask2_id = ask2["id"].as_str().unwrap();
        let rotated_secret = "sk-proj-RotatedSecretValue000000000";
        let (status, resp2) = call(
            &state,
            Method::POST,
            &format!("/api/bot-asks/{ask2_id}/fulfill-secret"),
            None,
            Some(json!({
                "secret_value": rotated_secret,
                "replace_existing_id": secret_id
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{resp2}");
        assert!(!resp2.to_string().contains(rotated_secret));
        assert_eq!(resp2["secret"]["id"], secret_id);
        assert_eq!(resp2["secret"]["project_group"], "webmux");
        {
            let conn = state.db.get().unwrap();
            let secrets = crate::db::vault::list_secrets(&conn, "user-a", None, None).unwrap();
            assert_eq!(secrets.len(), 1, "replace_existing_id must not create a duplicate");
            let key = crate::db::vault::derive_vault_key(&state.jwt_secret);
            let revealed = crate::db::vault::reveal_secret(&conn, &key, "user-a", &secret_id)
                .unwrap()
                .unwrap();
            assert_eq!(revealed, rotated_secret);
        }
    }
}
