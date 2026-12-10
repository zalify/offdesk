//! Bot dossier routes: SOUL, rules, team rules, memory, journal and the rendered dossier.
//!
//! Same actor model as `terminal_bots`: `X-Offdesk-Terminal-Id` from a non-archived Bot
//! terminal acts as that Bot, no header is the owner. `{id}` may be `me` for a Bot actor
//! (it resolves to the calling Bot). The write rules live in `db::bot_dossier`; a Bot
//! only reaches its own dossier, and another user's Bot is a 404.

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{get, patch, post},
    Router,
};
use serde::Deserialize;

use super::terminal_bots::{actor_from_headers, bot_err, db_err, err_resp, ApiErr};
use crate::auth::AuthUser;
use crate::db::bot_dossier::{self, Dossier, JournalRow, MemoryRow, RuleRow, SoulRow, TeamRules};
use crate::db::terminal_bots::{self, Actor};
use crate::AppState;

/// Resolve `{id}`: `me` is the calling Bot.
pub(super) fn target(actor: &Actor, id: &str) -> Result<String, ApiErr> {
    if id == "me" {
        return match actor {
            Actor::Bot(bot_id) => Ok(bot_id.clone()),
            _ => Err(err_resp(StatusCode::BAD_REQUEST, "`me` is only available from a bot terminal")),
        };
    }
    Ok(id.to_string())
}

/// DB handle, actor and resolved Bot id in one step.
pub(super) fn ctx(
    state: &AppState,
    auth_user: &AuthUser,
    headers: &HeaderMap,
    id: &str,
) -> Result<(r2d2::PooledConnection<r2d2_sqlite::SqliteConnectionManager>, Actor, String), ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let actor = actor_from_headers(&conn, &auth_user.user_id, headers)?;
    let bot_id = target(&actor, id)?;
    Ok((conn, actor, bot_id))
}

#[derive(Deserialize)]
struct TextBody {
    text: String,
}

// --- SOUL -----------------------------------------------------------------------------------

async fn get_soul(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<SoulRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(bot_dossier::get_soul(&conn, &auth_user.user_id, &actor, &bot_id).map_err(bot_err)?))
}

async fn put_soul(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<TextBody>,
) -> Result<Json<SoulRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(bot_dossier::set_soul(&conn, &auth_user.user_id, &actor, &bot_id, &body.text).map_err(bot_err)?))
}

async fn propose_soul(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<TextBody>,
) -> Result<Json<SoulRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(bot_dossier::propose_soul(&conn, &auth_user.user_id, &actor, &bot_id, &body.text).map_err(bot_err)?))
}

async fn accept_soul(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<SoulRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(bot_dossier::accept_soul(&conn, &auth_user.user_id, &actor, &bot_id).map_err(bot_err)?))
}

async fn reject_soul(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<SoulRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(bot_dossier::reject_soul(&conn, &auth_user.user_id, &actor, &bot_id).map_err(bot_err)?))
}

// --- rules ----------------------------------------------------------------------------------

#[derive(Deserialize)]
struct RulesQuery {
    status: Option<String>,
}

async fn list_rules(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<RulesQuery>,
) -> Result<Json<Vec<RuleRow>>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    let status = query.status.as_deref().map(str::trim).filter(|s| !s.is_empty());
    Ok(Json(bot_dossier::list_rules(&conn, &auth_user.user_id, &actor, &bot_id, status).map_err(bot_err)?))
}

async fn create_rule(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<TextBody>,
) -> Result<(StatusCode, Json<RuleRow>), ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    let rule = bot_dossier::create_rule(&conn, &auth_user.user_id, &actor, &bot_id, &body.text).map_err(bot_err)?;
    Ok((StatusCode::CREATED, Json(rule)))
}

async fn propose_rule(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<TextBody>,
) -> Result<(StatusCode, Json<RuleRow>), ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    let rule = bot_dossier::propose_rule(&conn, &auth_user.user_id, &actor, &bot_id, &body.text).map_err(bot_err)?;
    Ok((StatusCode::CREATED, Json(rule)))
}

async fn patch_rule(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, rule_id)): Path<(String, String)>,
    Json(body): Json<TextBody>,
) -> Result<Json<RuleRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(
        bot_dossier::update_rule(&conn, &auth_user.user_id, &actor, &bot_id, &rule_id, &body.text).map_err(bot_err)?,
    ))
}

async fn delete_rule(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, rule_id)): Path<(String, String)>,
) -> Result<Json<RuleRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(bot_dossier::remove_rule(&conn, &auth_user.user_id, &actor, &bot_id, &rule_id).map_err(bot_err)?))
}

async fn confirm_rule(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, rule_id)): Path<(String, String)>,
) -> Result<Json<RuleRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(bot_dossier::confirm_rule(&conn, &auth_user.user_id, &actor, &bot_id, &rule_id).map_err(bot_err)?))
}

async fn reject_rule(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, rule_id)): Path<(String, String)>,
) -> Result<Json<RuleRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(bot_dossier::reject_rule(&conn, &auth_user.user_id, &actor, &bot_id, &rule_id).map_err(bot_err)?))
}

// --- team rules -----------------------------------------------------------------------------

async fn get_team_rules(State(state): State<AppState>, auth_user: AuthUser) -> Result<Json<TeamRules>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    Ok(Json(bot_dossier::get_team_rules(&conn, &auth_user.user_id).map_err(db_err)?))
}

async fn put_team_rules(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Json(body): Json<TextBody>,
) -> Result<Json<TeamRules>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let actor = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    Ok(Json(bot_dossier::set_team_rules(&conn, &auth_user.user_id, &actor, &body.text).map_err(bot_err)?))
}

// --- memory ---------------------------------------------------------------------------------

#[derive(Deserialize)]
struct MemoriesQuery {
    #[serde(default)]
    include_forgotten: bool,
    topic: Option<String>,
}

#[derive(Deserialize)]
struct AddMemoryBody {
    topic: String,
    text: String,
}

#[derive(Deserialize)]
struct PatchMemoryBody {
    #[serde(default)]
    topic: Option<String>,
    #[serde(default)]
    text: Option<String>,
}

async fn list_memories(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<MemoriesQuery>,
) -> Result<Json<Vec<MemoryRow>>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    let topic = query.topic.as_deref().map(str::trim).filter(|t| !t.is_empty());
    Ok(Json(
        bot_dossier::list_memories(&conn, &auth_user.user_id, &actor, &bot_id, query.include_forgotten, topic)
            .map_err(bot_err)?,
    ))
}

async fn add_memory(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<AddMemoryBody>,
) -> Result<(StatusCode, Json<MemoryRow>), ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    let memory = bot_dossier::add_memory(&conn, &auth_user.user_id, &actor, &bot_id, &body.topic, &body.text)
        .map_err(bot_err)?;
    Ok((StatusCode::CREATED, Json(memory)))
}

async fn patch_memory(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, memory_id)): Path<(String, String)>,
    Json(body): Json<PatchMemoryBody>,
) -> Result<Json<MemoryRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(
        bot_dossier::update_memory(
            &conn,
            &auth_user.user_id,
            &actor,
            &bot_id,
            &memory_id,
            body.topic.as_deref(),
            body.text.as_deref(),
        )
        .map_err(bot_err)?,
    ))
}

async fn forget_memory(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, memory_id)): Path<(String, String)>,
) -> Result<Json<MemoryRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(bot_dossier::forget_memory(&conn, &auth_user.user_id, &actor, &bot_id, &memory_id).map_err(bot_err)?))
}

async fn restore_memory(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path((id, memory_id)): Path<(String, String)>,
) -> Result<Json<MemoryRow>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(bot_dossier::restore_memory(&conn, &auth_user.user_id, &actor, &bot_id, &memory_id).map_err(bot_err)?))
}

// --- journal and dossier ------------------------------------------------------------------------

#[derive(Deserialize)]
struct JournalQuery {
    limit: Option<i64>,
}

async fn list_journal(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<JournalQuery>,
) -> Result<Json<Vec<JournalRow>>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(
        bot_dossier::list_journal(&conn, &auth_user.user_id, &actor, &bot_id, query.limit.unwrap_or(100))
            .map_err(bot_err)?,
    ))
}

/// `GET /api/terminal-bots/{id}/dossier`, with `me` for a Bot actor.
async fn get_dossier(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Dossier>, ApiErr> {
    let (conn, actor, bot_id) = ctx(&state, &auth_user, &headers, &id)?;
    Ok(Json(bot_dossier::dossier_for(&conn, &auth_user.user_id, &actor, &bot_id).map_err(bot_err)?))
}

/// What the CLI fetches from inside a terminal: 404 when the terminal is not a live Bot.
async fn dossier_by_terminal(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(terminal_id): Path<String>,
) -> Result<Json<Dossier>, ApiErr> {
    let conn = state.db.get().map_err(db_err)?;
    let actor = actor_from_headers(&conn, &auth_user.user_id, &headers)?;
    let bot = terminal_bots::find_bot_for_terminal(&conn, &auth_user.user_id, &terminal_id)
        .map_err(db_err)?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "this terminal is not a bot"))?;
    Ok(Json(bot_dossier::dossier_for(&conn, &auth_user.user_id, &actor, &bot.id).map_err(bot_err)?))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/terminal-bots/by-terminal/{terminal_id}/dossier", get(dossier_by_terminal))
        .route("/api/terminal-bots/{id}/dossier", get(get_dossier))
        .route("/api/terminal-bots/{id}/soul", get(get_soul).put(put_soul))
        .route("/api/terminal-bots/{id}/soul/propose", post(propose_soul))
        .route("/api/terminal-bots/{id}/soul/accept", post(accept_soul))
        .route("/api/terminal-bots/{id}/soul/reject", post(reject_soul))
        .route("/api/terminal-bots/{id}/rules", get(list_rules).post(create_rule))
        .route("/api/terminal-bots/{id}/rules/propose", post(propose_rule))
        .route("/api/terminal-bots/{id}/rules/{rule_id}", patch(patch_rule).delete(delete_rule))
        .route("/api/terminal-bots/{id}/rules/{rule_id}/confirm", post(confirm_rule))
        .route("/api/terminal-bots/{id}/rules/{rule_id}/reject", post(reject_rule))
        .route("/api/team-rules", get(get_team_rules).put(put_team_rules))
        .route("/api/terminal-bots/{id}/memories", get(list_memories).post(add_memory))
        .route("/api/terminal-bots/{id}/memories/{memory_id}", patch(patch_memory))
        .route("/api/terminal-bots/{id}/memories/{memory_id}/forget", post(forget_memory))
        .route("/api/terminal-bots/{id}/memories/{memory_id}/restore", post(restore_memory))
        .route("/api/terminal-bots/{id}/journal", get(list_journal))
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
        let app = super::super::terminal_bots::router().merge(super::router()).with_state(state.clone());
        let response = app
            .oneshot(req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    async fn call(state: &AppState, method: Method, uri: &str, terminal: Option<&str>, body: Option<Value>) -> (StatusCode, Value) {
        call_as(state, "user-a", method, uri, terminal, body).await
    }

    async fn adopt(state: &AppState, terminal: &str, name: &str) -> String {
        let (status, body) = call(
            state,
            Method::POST,
            "/api/terminal-bots",
            None,
            Some(json!({ "terminal_id": terminal, "name": name })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        body["id"].as_str().unwrap().to_string()
    }

    #[tokio::test]
    async fn bot_proposes_apply_immediately_and_the_dossier_follows() {
        let state = test_state();
        let a = adopt(&state, "t1", "Probe").await;
        let _b = adopt(&state, "t2", "Mate").await;

        // The Bot adds a rule through `me/rules/propose`: active immediately; it still cannot
        // call owner-only endpoints (PUT soul, POST rules, confirm, team-rules).
        let (s, rule) = call(&state, Method::POST, "/api/terminal-bots/me/rules/propose", Some("t1"), Some(json!({ "text": "run tests" }))).await;
        assert_eq!(s, StatusCode::CREATED, "{rule}");
        assert_eq!(rule["status"], "active");
        let rule_id = rule["id"].as_str().unwrap().to_string();
        let (s, _) = call(&state, Method::PUT, "/api/terminal-bots/me/soul", Some("t1"), Some(json!({ "text": "x" }))).await;
        assert_eq!(s, StatusCode::FORBIDDEN);
        let (s, _) = call(&state, Method::POST, &format!("/api/terminal-bots/me/rules/{rule_id}/confirm"), Some("t1"), None).await;
        assert_eq!(s, StatusCode::FORBIDDEN);
        let (s, _) = call(&state, Method::POST, "/api/terminal-bots/me/rules", Some("t1"), Some(json!({ "text": "sneaky" }))).await;
        assert_eq!(s, StatusCode::FORBIDDEN);
        let (s, _) = call(&state, Method::PUT, "/api/team-rules", Some("t1"), Some(json!({ "text": "x" }))).await;
        assert_eq!(s, StatusCode::FORBIDDEN);
        // `me` needs a Bot; a Bot cannot reach another Bot's dossier.
        let (s, _) = call(&state, Method::GET, "/api/terminal-bots/me/dossier", None, None).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
        let (s, _) = call(&state, Method::GET, &format!("/api/terminal-bots/{a}/dossier"), Some("t2"), None).await;
        assert_eq!(s, StatusCode::FORBIDDEN);
        // A non-Bot terminal is refused.
        let (s, _) = call(&state, Method::POST, "/api/terminal-bots/me/rules/propose", Some("t-plain"), Some(json!({ "text": "x" }))).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);

        // The dossier (by terminal and by `me`) already includes the rule without owner confirmation.
        let (s, d) = call(&state, Method::GET, "/api/terminal-bots/by-terminal/t1/dossier", Some("t1"), None).await;
        assert_eq!(s, StatusCode::OK, "{d}");
        assert_eq!(d["bot_id"], a);
        assert!(d["text"].as_str().unwrap().contains("1. run tests"));
        assert!(d["version"].as_i64().unwrap() >= 2);
        let (_, me) = call(&state, Method::GET, "/api/terminal-bots/me/dossier", Some("t1"), None).await;
        assert_eq!(me, d);
        let (s, _) = call(&state, Method::GET, "/api/terminal-bots/by-terminal/t-plain/dossier", None, None).await;
        assert_eq!(s, StatusCode::NOT_FOUND);

        // SOUL: Bot updates directly via propose; takes effect immediately without accept.
        let (s, soul) = call(&state, Method::POST, "/api/terminal-bots/me/soul/propose", Some("t1"), Some(json!({ "text": "I am Probe" }))).await;
        assert_eq!((s, soul["text"].as_str(), soul["version"].as_i64()), (StatusCode::OK, Some("I am Probe"), Some(1)));
        assert!(soul["proposed_text"].is_null());
        let (s, _) = call(&state, Method::POST, &format!("/api/terminal-bots/{a}/soul/accept"), None, None).await;
        assert_eq!(s, StatusCode::CONFLICT, "nothing pending to accept");
        // Over-long text is refused with the limit in the message.
        let (s, err) = call(&state, Method::PUT, &format!("/api/terminal-bots/{a}/soul"), None, Some(json!({ "text": "x".repeat(9000) }))).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
        assert!(err["error"].as_str().unwrap().contains("too long"));
    }

    #[tokio::test]
    async fn memory_forget_restore_and_hidden_from_other_users() {
        let state = test_state();
        let a = adopt(&state, "t1", "Probe").await;
        let (s, m) = call(&state, Method::POST, "/api/terminal-bots/me/memories", Some("t1"), Some(json!({ "topic": "deploy", "text": "use pnpm" }))).await;
        assert_eq!(s, StatusCode::CREATED, "{m}");
        let mid = m["id"].as_str().unwrap().to_string();
        let (s, _) = call(&state, Method::POST, &format!("/api/terminal-bots/me/memories/{mid}/forget"), Some("t1"), None).await;
        assert_eq!(s, StatusCode::OK);
        let (_, list) = call(&state, Method::GET, "/api/terminal-bots/me/memories", Some("t1"), None).await;
        assert_eq!(list.as_array().unwrap().len(), 0);
        let (_, list) = call(&state, Method::GET, "/api/terminal-bots/me/memories?include_forgotten=true", Some("t1"), None).await;
        assert_eq!(list.as_array().unwrap().len(), 1);
        let (s, _) = call(&state, Method::POST, &format!("/api/terminal-bots/me/memories/{mid}/restore"), Some("t1"), None).await;
        assert_eq!(s, StatusCode::FORBIDDEN);
        let (s, restored) = call(&state, Method::POST, &format!("/api/terminal-bots/{a}/memories/{mid}/restore"), None, None).await;
        assert_eq!(s, StatusCode::OK);
        assert!(restored["forgotten_at"].is_null());
        // Another user sees a 404 for every route that names the Bot.
        for (method, uri) in [
            (Method::GET, format!("/api/terminal-bots/{a}/soul")),
            (Method::GET, format!("/api/terminal-bots/{a}/rules")),
            (Method::GET, format!("/api/terminal-bots/{a}/memories")),
            (Method::GET, format!("/api/terminal-bots/{a}/journal")),
            (Method::GET, format!("/api/terminal-bots/{a}/dossier")),
        ] {
            let (s, _) = call_as(&state, "user-b", method, &uri, None, None).await;
            assert_eq!(s, StatusCode::NOT_FOUND, "{uri}");
        }
        let (s, _) = call_as(&state, "user-b", Method::PUT, &format!("/api/terminal-bots/{a}/soul"), None, Some(json!({ "text": "x" }))).await;
        assert_eq!(s, StatusCode::NOT_FOUND);
        // Team rules are per user and owner-only; the journal starts empty.
        let (s, t) = call(&state, Method::PUT, "/api/team-rules", None, Some(json!({ "text": "be kind" }))).await;
        assert_eq!((s, t["text"].as_str()), (StatusCode::OK, Some("be kind")));
        let (_, theirs) = call_as(&state, "user-b", Method::GET, "/api/team-rules", None, None).await;
        assert_eq!(theirs["text"], "");
        let (s, j) = call(&state, Method::GET, "/api/terminal-bots/me/journal", Some("t1"), None).await;
        assert_eq!((s, j.as_array().map(Vec::len)), (StatusCode::OK, Some(0)));
    }

    #[tokio::test]
    async fn dossier_notices_flag_is_patchable_by_the_owner_only() {
        let state = test_state();
        let a = adopt(&state, "t1", "Probe").await;
        let (s, bot) = call(&state, Method::PATCH, &format!("/api/terminal-bots/{a}"), None, Some(json!({ "dossier_notices": false }))).await;
        assert_eq!(s, StatusCode::OK, "{bot}");
        assert_eq!(bot["dossier_notices"], false);
        let (s, _) = call(&state, Method::PATCH, &format!("/api/terminal-bots/{a}"), Some("t1"), Some(json!({ "dossier_notices": true }))).await;
        assert_eq!(s, StatusCode::FORBIDDEN);
    }
}
