//! Bot asks: a terminal Bot puts a structured question to the owner.
//!
//! - `POST /api/bot-asks`            a Bot asks (`X-Offdesk-Terminal-Id` of a Bot terminal)
//! - `GET  /api/bot-asks`            list (`space_id` / `unscoped` / `status` / `limit`)
//! - `GET  /api/bot-asks/{id}`       one ask, with its delivery status
//! - `POST /api/bot-asks/{id}/answer`  the owner picks an option or writes text
//! - `POST /api/bot-asks/{id}/skip`    the owner skips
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
use serde::Deserialize;

use super::terminal_bots::{actor_from_headers, bot_err, db_blocking, db_err, err_resp, ApiErr};
use crate::auth::AuthUser;
use crate::db::bot_asks::{self, AnswerInput, BotAskRow, NewAsk};
use crate::db::terminal_bots::{Actor, SpaceScope, TERMINAL_ID_HEADER};
use crate::AppState;
use offdesk_protocol::BrowserEvent;

#[derive(Deserialize)]
struct CreateAskBody {
    question: String,
    options: Vec<String>,
    #[serde(default)]
    recommended: Option<String>,
    #[serde(default = "yes")]
    allow_free_text: bool,
    /// Ledger item number or id; it becomes `needs_you`.
    #[serde(default)]
    item: Option<String>,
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

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/bot-asks", post(create_ask).get(list_asks))
        .route("/api/bot-asks/{id}", get(get_ask))
        .route("/api/bot-asks/{id}/answer", post(answer_ask))
        .route("/api/bot-asks/{id}/skip", post(skip_ask))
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
}
