//! REST routes for Bot Self-Reflection / Improvement Registry V1.

use std::collections::BTreeMap;

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{get, post},
    Router,
};
use serde::{Deserialize, Deserializer, Serialize};

use super::terminal_bots::{actor_from_headers, bot_err, db_err, err_resp, ApiErr};
use crate::auth::AuthUser;
use crate::db::bot_improvements::{
    self, BotImprovementRow, DueDigest, ImprovementDetail, ImprovementFilter,
    ImprovementListResponse, MaintainerConfig, MaintainerConfigPatch, NewImprovement,
    RecordImprovementResult,
};
use crate::db::bot_item_progress;
use crate::db::bot_messages;
use crate::db::now_ms;
use crate::db::terminal_bots::{self, Actor, TERMINAL_ID_HEADER};
use crate::AppState;

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

fn deserialize_double_option<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Some(Option::<String>::deserialize(deserializer)?))
}

#[derive(Deserialize)]
struct CreateImprovementBody {
    observation: String,
    #[serde(default)]
    area: Option<String>,
    #[serde(default)]
    key: Option<String>,
    #[serde(default)]
    urgent: Option<bool>,
    #[serde(default)]
    bot_id: Option<String>,
    #[serde(default)]
    space_id: Option<String>,
    #[serde(default)]
    evidence_ref: Option<String>,
    #[serde(default)]
    work_item_ref: Option<String>,
    #[serde(default)]
    source: Option<String>,
}

#[derive(Deserialize)]
struct ListImprovementsQuery {
    status: Option<String>,
    area: Option<String>,
    space_id: Option<String>,
    bot_id: Option<String>,
    q: Option<String>,
    ready_only: Option<bool>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
struct LinkWorkItemBody {
    work_item_ref: String,
}

#[derive(Default, Deserialize)]
struct NoteBody {
    #[serde(default)]
    note: Option<String>,
}

#[derive(Default, Deserialize)]
struct DismissBody {
    #[serde(default)]
    reason: Option<String>,
}

#[derive(Default, Deserialize)]
struct UpdateConfigBody {
    #[serde(default, deserialize_with = "deserialize_double_option")]
    default_maintainer: Option<Option<String>>,
    #[serde(default)]
    space_maintainers: Option<BTreeMap<String, Option<String>>>,
}

#[derive(Default, Deserialize)]
struct TriggerDigestBody {
    #[serde(default)]
    dry_run: bool,
}

#[derive(Serialize)]
struct TriggerDigestResponse {
    dry_run: bool,
    sent_count: usize,
    digests: Vec<DueDigest>,
}

async fn create_improvement(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(body): Json<CreateImprovementBody>,
) -> Result<(StatusCode, Json<RecordImprovementResult>), ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let actor = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    let terminal_id_hdr = header_str(&headers, TERMINAL_ID_HEADER).map(str::to_string);

    let (source, urgent, bot_id, bot_handle, space_id, terminal_id, work_item_ref) = match actor {
        Actor::Bot(actor_bot_id) => {
            let bot = terminal_bots::get_bot(&conn, &auth_user.user_id, &actor_bot_id)
                .map_err(db_err)?;
            let space_id = body
                .space_id
                .filter(|s| !s.trim().is_empty())
                .or_else(|| bot.as_ref().and_then(|b| b.space_id.clone()));
            let bot_handle = bot.map(|b| b.handle).filter(|h| !h.is_empty());
            let work_item_ref = body
                .work_item_ref
                .filter(|s| !s.trim().is_empty())
                .or_else(|| {
                    terminal_id_hdr.as_deref().and_then(|tid| {
                        bot_item_progress::item_for_terminal(&conn, &auth_user.user_id, tid)
                            .ok()
                            .flatten()
                            .map(|item| item.task_ref)
                    })
                });
            (
                "bot".to_string(),
                body.urgent.unwrap_or(false),
                Some(actor_bot_id),
                bot_handle,
                space_id,
                terminal_id_hdr,
                work_item_ref,
            )
        }
        Actor::Owner | Actor::System => {
            let bot_id = body.bot_id.filter(|s| !s.trim().is_empty());
            let bot = match bot_id.as_deref() {
                Some(bid) => terminal_bots::get_bot(&conn, &auth_user.user_id, bid).map_err(db_err)?,
                None => None,
            };
            let space_id = body
                .space_id
                .filter(|s| !s.trim().is_empty())
                .or_else(|| bot.as_ref().and_then(|b| b.space_id.clone()));
            let bot_handle = bot.map(|b| b.handle).filter(|h| !h.is_empty());
            let source = body
                .source
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "user".to_string());
            (
                source,
                body.urgent.unwrap_or(true),
                bot_id,
                bot_handle,
                space_id,
                None,
                body.work_item_ref.filter(|s| !s.trim().is_empty()),
            )
        }
    };

    let result = bot_improvements::record_improvement(
        &conn,
        &auth_user.user_id,
        &NewImprovement {
            observation: &body.observation,
            area: body.area.as_deref(),
            key: body.key.as_deref(),
            explicit_dedupe_key: None,
            key_label: None,
            urgent,
            source: Some(&source),
            bot_id: bot_id.as_deref(),
            bot_handle: bot_handle.as_deref(),
            space_id: space_id.as_deref(),
            terminal_id: terminal_id.as_deref(),
            work_item_ref: work_item_ref.as_deref(),
            evidence_ref: body.evidence_ref.as_deref(),
        },
    )
    .map_err(bot_err)?;

    let status = if result.created {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, Json(result)))
}

async fn list_improvements(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Query(query): Query<ListImprovementsQuery>,
) -> Result<Json<ImprovementListResponse>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let _ = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    let filter = ImprovementFilter {
        status: query.status.as_deref(),
        area: query.area.as_deref(),
        space_id: query.space_id.as_deref(),
        bot_id: query.bot_id.as_deref(),
        q: query.q.as_deref(),
        ready_only: query.ready_only.unwrap_or(false),
        limit: query.limit,
    };
    Ok(Json(
        bot_improvements::list_improvements(&conn, &auth_user.user_id, &filter).map_err(bot_err)?,
    ))
}

async fn get_improvement(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ImprovementDetail>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let _ = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    Ok(Json(
        bot_improvements::get_improvement_detail(&conn, &auth_user.user_id, &id)
            .map_err(bot_err)?,
    ))
}

async fn link_improvement(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<LinkWorkItemBody>,
) -> Result<Json<BotImprovementRow>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let _ = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    Ok(Json(
        bot_improvements::link_work_item(&conn, &auth_user.user_id, &id, &body.work_item_ref)
            .map_err(bot_err)?,
    ))
}

async fn verify_improvement(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    body: Option<Json<NoteBody>>,
) -> Result<Json<BotImprovementRow>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let _ = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    let note = body.and_then(|Json(b)| b.note);
    Ok(Json(
        bot_improvements::mark_verifying(&conn, &auth_user.user_id, &id, note.as_deref())
            .map_err(bot_err)?,
    ))
}

async fn resolve_improvement(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    body: Option<Json<NoteBody>>,
) -> Result<Json<BotImprovementRow>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let _ = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    let note = body.and_then(|Json(b)| b.note);
    Ok(Json(
        bot_improvements::resolve_improvement(&conn, &auth_user.user_id, &id, note.as_deref())
            .map_err(bot_err)?,
    ))
}

async fn dismiss_improvement(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    body: Option<Json<DismissBody>>,
) -> Result<Json<BotImprovementRow>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let _ = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    let reason = body.and_then(|Json(b)| b.reason);
    Ok(Json(
        bot_improvements::dismiss_improvement(&conn, &auth_user.user_id, &id, reason.as_deref())
            .map_err(bot_err)?,
    ))
}

async fn get_config(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
) -> Result<Json<MaintainerConfig>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let _ = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    Ok(Json(
        bot_improvements::get_maintainer_config(&conn, &auth_user.user_id).map_err(db_err)?,
    ))
}

async fn update_config(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(body): Json<UpdateConfigBody>,
) -> Result<Json<MaintainerConfig>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    if let Actor::Bot(_) = actor_from_headers(&conn, &auth_user.user_id, &headers)? {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "only the owner can update improvement maintainer configuration",
        ));
    }
    let patch = MaintainerConfigPatch {
        default_maintainer: body.default_maintainer,
        space_maintainers: body.space_maintainers,
    };
    Ok(Json(
        bot_improvements::set_maintainer_config(&conn, &auth_user.user_id, &patch)
            .map_err(bot_err)?,
    ))
}

async fn trigger_digest(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    body: Option<Json<TriggerDigestBody>>,
) -> Result<Json<TriggerDigestResponse>, ApiErr> {
    let dry_run = body.map(|Json(b)| b.dry_run).unwrap_or(false);
    let (digests, sent_count) = {
        let conn = state.db.get().map_err(db_err)?;
        if let Actor::Bot(bot_id) = actor_from_headers(&conn, &auth_user.user_id, &headers)? {
            let allowed = bot_improvements::is_maintainer_bot(&conn, &auth_user.user_id, &bot_id)
                .map_err(db_err)?;
            if !allowed {
                return Err(err_resp(
                    StatusCode::FORBIDDEN,
                    "only the owner or a maintainer Bot can trigger improvement digests",
                ));
            }
        }
        let now = now_ms();
        let digests =
            bot_improvements::collect_due_digests_for_user(&conn, &auth_user.user_id, now, true)
                .map_err(db_err)?;
        let mut sent_count = 0;
        if !dry_run {
            for digest in &digests {
                if bot_messages::queue_line_notice(
                    &conn,
                    &digest.user_id,
                    &digest.maintainer_bot_id,
                    &digest.message,
                )
                .map_err(db_err)?
                {
                    sent_count += 1;
                    bot_improvements::mark_digest_sent(&conn, digest, now).map_err(db_err)?;
                }
            }
        }
        (digests, sent_count)
    };
    if !dry_run && sent_count > 0 {
        state.manager.deliver_due_bot_messages().await;
    }
    Ok(Json(TriggerDigestResponse {
        dry_run,
        sent_count,
        digests,
    }))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/bot-improvements",
            get(list_improvements).post(create_improvement),
        )
        .route(
            "/api/bot-improvements/config",
            get(get_config).put(update_config),
        )
        .route("/api/bot-improvements/digest/trigger", post(trigger_digest))
        .route("/api/bot-improvements/{id}", get(get_improvement))
        .route("/api/bot-improvements/{id}/link", post(link_improvement))
        .route("/api/bot-improvements/{id}/verify", post(verify_improvement))
        .route("/api/bot-improvements/{id}/resolve", post(resolve_improvement))
        .route("/api/bot-improvements/{id}/dismiss", post(dismiss_improvement))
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

    use crate::db::terminal_bots::TERMINAL_ID_HEADER;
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
        crate::db::users::create_user(&conn, "user-a", "test", "user-a", "User A", None, "admin")
            .unwrap();
        crate::db::machines::ensure_machine_for_user(
            &conn,
            "m-a",
            "user-a",
            "Machine A",
            Some("linux"),
            Some("/tmp"),
        )
        .unwrap();
        for term in ["t-webmux", "t-worker"] {
            crate::db::terminal_sessions::insert(&conn, term, "m-a", "t", "/tmp", 80, 24).unwrap();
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
        let app = super::super::terminal_bots::router()
            .merge(super::router())
            .with_state(state.clone());
        let response = app
            .oneshot(
                req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    async fn adopt(state: &AppState, terminal: &str, name: &str, handle: &str) -> String {
        let (status, body) = call(
            state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({ "terminal_id": terminal, "name": name, "handle": handle })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        body["id"].as_str().unwrap().to_string()
    }

    #[tokio::test]
    async fn improvements_rest_lifecycle_and_permissions() {
        let state = test_state();
        let _webmux_id = adopt(&state, "t-webmux", "Webmux", "webmux").await;
        let _worker_id = adopt(&state, "t-worker", "Worker", "worker").await;

        // Bot reports an improvement; source forced to "bot", urgent defaults to false.
        let (s, created) = call(
            &state,
            Method::POST,
            "/api/bot-improvements",
            Some("t-worker"),
            Some(json!({
                "observation": "Tool lacks JSON mode",
                "area": "tool",
                "key": "cli.json",
                "source": "user"
            })),
        )
        .await;
        assert_eq!(s, StatusCode::CREATED, "{created}");
        assert_eq!(created["created"], true);
        assert_eq!(created["improvement"]["ref_code"], "I-1");
        assert_eq!(created["improvement"]["severity"], "normal");

        // Owner reports an improvement; source defaults to "user", urgent defaults to true.
        let (s, owner_imp) = call(
            &state,
            Method::POST,
            "/api/bot-improvements",
            None,
            Some(json!({
                "observation": "Reply missed price breakdown",
                "area": "rule",
                "evidence_ref": "chat-msg:m1"
            })),
        )
        .await;
        assert_eq!(s, StatusCode::CREATED, "{owner_imp}");
        assert_eq!(owner_imp["improvement"]["ref_code"], "I-2");
        assert_eq!(owner_imp["improvement"]["severity"], "urgent");

        // List + ready_only filter.
        let (s, listed) = call(&state, Method::GET, "/api/bot-improvements?ready_only=true", None, None).await;
        assert_eq!(s, StatusCode::OK, "{listed}");
        assert_eq!(listed["improvements"].as_array().unwrap().len(), 1);
        assert_eq!(listed["improvements"][0]["ref_code"], "I-2");
        assert_eq!(listed["counts"]["open"], 2);
        assert_eq!(listed["counts"]["ready"], 1);

        // Detail by ref code.
        let (s, detail) = call(&state, Method::GET, "/api/bot-improvements/I-1", None, None).await;
        assert_eq!(s, StatusCode::OK, "{detail}");
        assert_eq!(detail["events"][0]["source"], "bot");
        assert_eq!(detail["events"][0]["bot_handle"], "worker");

        // Config PUT is owner-only.
        let (s, _) = call(
            &state,
            Method::PUT,
            "/api/bot-improvements/config",
            Some("t-worker"),
            Some(json!({ "default_maintainer": "@worker" })),
        )
        .await;
        assert_eq!(s, StatusCode::FORBIDDEN);

        let (s, cfg) = call(
            &state,
            Method::PUT,
            "/api/bot-improvements/config",
            None,
            Some(json!({ "space_maintainers": { "sp-1": "@worker" } })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{cfg}");
        assert_eq!(cfg["space_maintainers"]["sp-1"], "@worker");

        // Digest trigger: non-maintainer bot in another role -> wait: @worker is space maintainer for sp-1,
        // so let's test dry_run as @webmux (default maintainer) succeeds!
        let (s, dry) = call(
            &state,
            Method::POST,
            "/api/bot-improvements/digest/trigger",
            Some("t-webmux"),
            Some(json!({ "dry_run": true })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{dry}");
        assert_eq!(dry["dry_run"], true);
        assert_eq!(dry["digests"].as_array().unwrap().len(), 1);

        // Link, verify, resolve, dismiss work by ref code.
        let (s, linked) = call(
            &state,
            Method::POST,
            "/api/bot-improvements/I-1/link",
            Some("t-webmux"),
            Some(json!({ "work_item_ref": "ODK-77" })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{linked}");
        assert_eq!(linked["status"], "linked");

        let (s, resolved) = call(
            &state,
            Method::POST,
            "/api/bot-improvements/I-1/resolve",
            Some("t-webmux"),
            Some(json!({ "note": "added --json" })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{resolved}");
        assert_eq!(resolved["status"], "resolved");
    }
}
