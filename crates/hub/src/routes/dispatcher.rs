//! One dispatcher (调度) per Space (docs/plans/2026-12-05-bots-batches-3-6-plan.md, Batch 7).
//!
//! The dispatcher is the Space's manager Bot, created lazily by the owner's first message:
//! `POST /api/spaces/{space}/dispatcher/messages` starts a Claude as a manager and adopts
//! it, or, when the Space already has a manager, queues the text as a guarded line for its
//! terminal. `{space}` is a Space id or `default` for the Default Space (NULL). Owner only:
//! a request from a Bot's terminal gets 403.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::Json,
    routing::{get, post},
    Router,
};
use offdesk_protocol::{AgentPermissionMode, RunAgent, StartAgentRun};
use serde::{Deserialize, Serialize};

use super::terminal_bots::{
    actor_from_headers, bot_err, db_blocking, db_err, err_resp, view_one, ApiErr,
};
use crate::auth::AuthUser;
use crate::db::terminal_bots::{self, Actor, AdoptRequest, TerminalBotView};
use crate::db::{bot_messages, bot_text};
use crate::AppState;

pub const DISPATCHER_NAME: &str = "调度";
pub const DISPATCHER_ROLE: &str = "负责这个 Space 的规划和安排";
/// Longest message the owner can send, in characters (refused, never cut).
pub const MAX_TEXT_CHARS: usize = 2_000;
const NO_MACHINE: &str = "没有在线的机器，无法启动调度";

#[derive(Deserialize)]
struct SendBody {
    text: String,
    /// Where to start the dispatcher when the hub can't tell (several machines online).
    #[serde(default)]
    machine_id: Option<String>,
    /// The calling device, which must hold the machine's control lease to start there.
    #[serde(default)]
    device_id: Option<String>,
}

#[derive(Serialize)]
struct SendResponse {
    bot: TerminalBotView,
    /// The dispatcher was started by this message.
    created: bool,
    /// `"started"`: the dispatcher was just started with the text as its first prompt;
    /// `"queued"`: the text waits for the running dispatcher's terminal.
    delivery: &'static str,
}

#[derive(Serialize)]
struct DispatcherResponse {
    bot: Option<TerminalBotView>,
}

/// One lock per user, so two sends racing on a Space with no dispatcher create one.
fn create_lock(user_id: &str) -> Arc<tokio::sync::Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = OnceLock::new();
    let mut locks = LOCKS.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner());
    locks.entry(user_id.to_string()).or_default().clone()
}

/// `default` is the Default Space (None); anything else must be the caller's Space.
fn resolve_space_conn(
    conn: &rusqlite::Connection,
    user_id: &str,
    space: &str,
) -> Result<Option<String>, ApiErr> {
    if space == "default" {
        return Ok(None);
    }
    crate::db::spaces::get_space(conn, user_id, space)
        .map_err(db_err)?
        .map(|s| Some(s.id))
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Space not found"))
}

/// The owner's text as one clean line: control characters and secrets handled like any
/// text written into the ledger, whitespace collapsed. Empty or over-long is refused.
pub fn clean_message(text: &str) -> Result<String, String> {
    let cleaned = bot_text::clean_text(text, false);
    let line = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.is_empty() {
        return Err("消息不能为空".to_string());
    }
    let n = line.chars().count();
    if n > MAX_TEXT_CHARS {
        return Err(format!("消息太长（{n} 字，上限 {MAX_TEXT_CHARS} 字）"));
    }
    Ok(line)
}

/// Where to start a dispatcher: an online machine holding the Space's Bots' terminals,
/// else the only online machine, else the requested one if it is online.
pub fn pick_machine(online: &[String], space_machines: &[String], requested: Option<&str>) -> Option<String> {
    if let Some(machine) = space_machines.iter().find(|m| online.contains(m)) {
        return Some(machine.clone());
    }
    if let [only] = online {
        return Some(only.clone());
    }
    requested
        .map(str::trim)
        .filter(|m| !m.is_empty() && online.iter().any(|o| o == m))
        .map(str::to_string)
}

fn check_owner_conn(
    conn: &rusqlite::Connection,
    user_id: &str,
    headers: &HeaderMap,
    denied: &str,
) -> Result<(), ApiErr> {
    match actor_from_headers(conn, user_id, headers)? {
        Actor::Bot(_) => Err(err_resp(StatusCode::FORBIDDEN, denied)),
        _ => Ok(()),
    }
}

/// Only the owner (the UI, no terminal id) passes; a Bot's terminal gets 403 with `denied`.
pub(super) fn require_owner(state: &AppState, auth_user: &AuthUser, headers: &HeaderMap, denied: &str) -> Result<(), ApiErr> {
    let has_terminal_header = headers
        .get(terminal_bots::TERMINAL_ID_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .is_some_and(|t| !t.is_empty());
    if !has_terminal_header {
        return Ok(());
    }
    let conn = state.db.get().map_err(db_err)?;
    check_owner_conn(&conn, &auth_user.user_id, headers, denied)
}

/// Queue the owner's (already cleaned) text as a guarded line for a Bot's terminal, typed
/// in once an agent is there and nobody is typing. Returns the queued message's id, or
/// `None` when the Bot is archived or gone.
pub(super) async fn queue_owner_line(state: &AppState, user_id: &str, bot_id: &str, text: &str) -> Result<Option<String>, ApiErr> {
    let uid = user_id.to_string();
    let bid = bot_id.to_string();
    let line = format!("{}{text}", crate::db::bot_previews::OWNER_PREFIX);
    let id = db_blocking(state, move |conn| {
        bot_messages::queue_line_notice_id(conn, &uid, &bid, &line).map_err(db_err)
    })
    .await?;
    if id.is_some() {
        // Wake the target Bot if it is hibernated or previously failed to wake.
        let _ = state.manager.ensure_bot_awake(bot_id).await;
        super::bot_messages::kick_delivery(state, user_id, bot_id).await;
    }
    Ok(id)
}

async fn get_dispatcher(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(space): Path<String>,
) -> Result<Json<DispatcherResponse>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let manager = db_blocking(&state, move |conn| {
        check_owner_conn(conn, &user_id, &headers, "仅限用户本人对调度说话")?;
        let space_id = resolve_space_conn(conn, &user_id, &space)?;
        terminal_bots::find_manager(conn, &user_id, space_id.as_deref()).map_err(db_err)
    })
    .await?;
    let bot = match manager {
        Some(row) => Some(view_one(&state, &auth_user.user_id, row).await?),
        None => None,
    };
    Ok(Json(DispatcherResponse { bot }))
}

async fn send_message(
    State(state): State<AppState>,
    auth_user: AuthUser,
    headers: HeaderMap,
    Path(space): Path<String>,
    Json(body): Json<SendBody>,
) -> Result<Json<SendResponse>, ApiErr> {
    let user_id = auth_user.user_id.clone();
    let uid = user_id.clone();
    let space_id = db_blocking(&state, move |conn| {
        check_owner_conn(conn, &uid, &headers, "仅限用户本人对调度说话")?;
        resolve_space_conn(conn, &uid, &space)
    })
    .await?;
    let text = clean_message(&body.text).map_err(|m| err_resp(StatusCode::BAD_REQUEST, m))?;

    let lock = create_lock(&user_id);
    let _guard = lock.lock().await;

    let uid = user_id.clone();
    let sid = space_id.clone();
    let existing = db_blocking(&state, move |conn| {
        terminal_bots::find_manager(conn, &uid, sid.as_deref()).map_err(db_err)
    })
    .await?;
    if let Some(manager) = existing {
        queue_owner_line(&state, &user_id, &manager.id, &text).await?;
        let uid = user_id.clone();
        let mid = manager.id.clone();
        let refreshed = db_blocking(&state, move |conn| {
            terminal_bots::get_bot(conn, &uid, &mid).map_err(db_err)
        })
        .await?
        .unwrap_or(manager);
        let bot = view_one(&state, &user_id, refreshed).await?;
        return Ok(Json(SendResponse { bot, created: false, delivery: "queued" }));
    }

    // No dispatcher yet: choose a machine and a folder, start it, adopt it.
    let online = state.manager.list_machines_for_user(&user_id).await;
    let online_ids: Vec<String> = online.iter().map(|m| m.id.clone()).collect();
    let uid = user_id.clone();
    let sid = space_id.clone();
    let (space_machines, default_cwd) = db_blocking(&state, move |conn| {
        let machines = terminal_bots::space_bot_machines(conn, &uid, sid.as_deref()).map_err(db_err)?;
        let cwd = match &sid {
            Some(id) => crate::db::spaces::get_space(conn, &uid, id)
                .map_err(db_err)?
                .and_then(|s| s.default_cwd)
                .filter(|c| !c.trim().is_empty()),
            None => None,
        };
        Ok((machines, cwd))
    })
    .await?;
    let machine_id = pick_machine(&online_ids, &space_machines, body.machine_id.as_deref())
        .ok_or_else(|| err_resp(StatusCode::CONFLICT, NO_MACHINE))?;
    // The machine's home folder is what `~` means there
    let cwd = default_cwd.unwrap_or_else(|| {
        online
            .iter()
            .find(|m| m.id == machine_id)
            .map(|m| m.home_dir.clone())
            .filter(|h| !h.trim().is_empty())
            .unwrap_or_else(|| "~".to_string())
    });
    // A prompt can't start with '-' (it would read as a flag)
    let prompt = if text.starts_with('-') { format!("用户：{text}") } else { text };
    let start = StartAgentRun {
        fork_of: None,
        machine_id,
        agent: RunAgent::Claude,
        cwd,
        prompt: Some(prompt),
        label: Some(DISPATCHER_NAME.to_string()),
        external_ref: None,
        task_id: None,
        permission_mode: Some(AgentPermissionMode::Auto),
        resume: None,
        device_id: body.device_id.clone(),
        space_id: space_id.clone(),
        bot: true,
        worktree: false,
        manager: true,
        model: None,
        effort: None,
        sandbox: None,
    };
    let started = super::agent_runs::start_as(&state, &auth_user, start)
        .await
        .map_err(|(status, reason)| err_resp(status, reason))?;
    let terminal_id = started.terminal.id.clone();

    let uid = user_id.clone();
    let tid = terminal_id.clone();
    let sid = space_id.clone();
    let adopted = db_blocking(&state, move |conn| {
        Ok(terminal_bots::adopt_terminal(
            conn,
            &uid,
            &AdoptRequest {
                terminal_id: &tid,
                name: DISPATCHER_NAME,
                role: Some(DISPATCHER_ROLE),
                handle: None,
                space_id: sid.as_deref(),
                is_manager: true,
            },
        ))
    })
    .await?;
    match adopted {
        Ok(row) => {
            let bot = view_one(&state, &user_id, row).await?;
            Ok(Json(SendResponse { bot, created: true, delivery: "started" }))
        }
        Err(error) => {
            // The agent is running with the owner's first message: never kill it.
            let (status, detail) = bot_err(error);
            let reason = detail.0.get("error").and_then(|v| v.as_str()).unwrap_or("").to_string();
            Err((
                status,
                Json(serde_json::json!({
                    "error": format!(
                        "调度已启动（终端 {terminal_id}），但登记为调度失败：{reason}。终端已保留，可在终端列表里把它采纳为这个 Space 的经理。"
                    ),
                    "terminal_id": terminal_id,
                })),
            ))
        }
    }
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/spaces/{space}/dispatcher", get(get_dispatcher))
        .route("/api/spaces/{space}/dispatcher/messages", post(send_message))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::{
        body::{to_bytes, Body},
        http::{header, Method, Request, StatusCode},
    };
    use offdesk_protocol::{AgentStart, HubToMachine, MachineInfo, MachineToHub, AGENT_START_CAPABILITY};
    use r2d2::Pool;
    use r2d2_sqlite::SqliteConnectionManager;
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use super::*;
    use crate::{attach_router::HubRouter, auth::sign_jwt, machine_manager::MachineManager};

    fn test_state() -> AppState {
        let pool = Pool::builder().max_size(1).build(SqliteConnectionManager::memory()).unwrap();
        let conn = pool.get().unwrap();
        crate::db::init_db(&conn).unwrap();
        for (user, machine) in [("user-a", "machine-a"), ("user-b", "machine-b")] {
            crate::db::users::create_user(&conn, user, "test", user, user, None, "admin").unwrap();
            crate::db::machines::ensure_machine_for_user(&conn, machine, user, machine, Some("linux"), Some("/home/a"))
                .unwrap();
        }
        crate::db::spaces::create_space(&conn, "s-a", "user-a", "Work", None, None, Some("/work/site"), 0).unwrap();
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

    async fn call(state: &AppState, method: Method, uri: &str, terminal: Option<&str>, body: Option<Value>) -> (StatusCode, Value) {
        let token = sign_jwt("user-a", &state.jwt_secret);
        let mut req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(t) = terminal {
            req = req.header(terminal_bots::TERMINAL_ID_HEADER, t);
        }
        let response = router()
            .with_state(state.clone())
            .oneshot(req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    fn say(text: &str) -> Value {
        json!({ "text": text, "device_id": "cli-test" })
    }

    /// A node that answers every CreateTerminal and records the agent it was asked to start.
    async fn online_node(state: &AppState, machine_id: &str) -> Arc<Mutex<Vec<(String, AgentStart)>>> {
        let machine = MachineInfo {
            id: machine_id.into(),
            name: machine_id.into(),
            os: "linux".into(),
            home_dir: "/home/a".into(),
            production: false,
        };
        let (_, mut commands) = state
            .manager
            .register_machine_with_capabilities(machine, Some("user-a".into()), vec![AGENT_START_CAPABILITY.into()])
            .await;
        let started = Arc::new(Mutex::new(Vec::new()));
        let (manager, log, machine_id) = (state.manager.clone(), started.clone(), machine_id.to_string());
        tokio::spawn(async move {
            let mut n = 0;
            while let Some(command) = commands.recv().await {
                if let HubToMachine::CreateTerminal { request_id, cwd, agent_start, .. } = command {
                    n += 1;
                    log.lock().unwrap().push((cwd.clone(), agent_start.unwrap()));
                    manager
                        .handle_machine_message(
                            &machine_id,
                            MachineToHub::TerminalCreated {
                                request_id,
                                terminal_id: format!("term-{n}"),
                                title: "t".into(),
                                cwd,
                                cols: 120,
                                rows: 36,
                            },
                        )
                        .await;
                }
            }
        });
        started
    }

    fn pending_lines(state: &AppState) -> Vec<String> {
        let conn = state.db.get().unwrap();
        let mut stmt = conn.prepare("SELECT text FROM bot_messages WHERE delivery_status = 'pending' ORDER BY created_at").unwrap();
        stmt.query_map([], |r| r.get::<_, String>(0)).unwrap().map(Result::unwrap).collect()
    }

    #[tokio::test]
    async fn the_first_message_starts_and_adopts_a_dispatcher_and_the_second_is_queued() {
        let state = test_state();
        let started = online_node(&state, "machine-a").await;
        let (status, none) = call(&state, Method::GET, "/api/spaces/s-a/dispatcher", None, None).await;
        assert_eq!((status, none), (StatusCode::OK, json!({ "bot": null })));

        let (status, first) = call(&state, Method::POST, "/api/spaces/s-a/dispatcher/messages", None, Some(say("帮我整理一下\n本周待办"))).await;
        assert_eq!(status, StatusCode::OK, "{first}");
        assert_eq!((first["created"].clone(), first["delivery"].clone()), (json!(true), json!("started")));
        assert_eq!(first["bot"]["name"], "调度");
        assert_eq!(first["bot"]["role"], DISPATCHER_ROLE);
        assert_eq!(first["bot"]["is_manager"], true);
        assert_eq!(first["bot"]["space_id"], "s-a");
        {
            let log = started.lock().unwrap();
            assert_eq!(log.len(), 1);
            let (cwd, agent) = &log[0];
            assert_eq!(cwd, "/work/site", "the Space's default folder");
            assert_eq!(agent.agent, RunAgent::Claude);
            assert_eq!(agent.permission_mode, Some(AgentPermissionMode::Auto));
            assert!(agent.bot && agent.manager && !agent.worktree);
            assert_eq!(agent.label.as_deref(), Some("调度"));
            assert_eq!(agent.prompt.as_deref(), Some("帮我整理一下 本周待办"), "one line");
        }

        let (status, second) = call(&state, Method::POST, "/api/spaces/s-a/dispatcher/messages", None, Some(say("再加一条"))).await;
        assert_eq!(status, StatusCode::OK, "{second}");
        assert_eq!((second["created"].clone(), second["delivery"].clone()), (json!(false), json!("queued")));
        assert_eq!(second["bot"]["id"], first["bot"]["id"]);
        assert_eq!(started.lock().unwrap().len(), 1, "no second dispatcher");
        assert_eq!(pending_lines(&state), vec!["[Offdesk] 用户：再加一条".to_string()]);

        let (_, got) = call(&state, Method::GET, "/api/spaces/s-a/dispatcher", None, None).await;
        assert_eq!(got["bot"]["id"], first["bot"]["id"]);
    }

    #[tokio::test]
    async fn two_sends_at_once_create_one_dispatcher() {
        let state = test_state();
        let started = online_node(&state, "machine-a").await;
        let uri = "/api/spaces/s-a/dispatcher/messages";
        let (a, b) = tokio::join!(
            call(&state, Method::POST, uri, None, Some(say("one"))),
            call(&state, Method::POST, uri, None, Some(say("two"))),
        );
        assert_eq!((a.0, b.0), (StatusCode::OK, StatusCode::OK), "{a:?} {b:?}");
        let created = [&a.1, &b.1].iter().filter(|r| r["created"] == true).count();
        assert_eq!(created, 1);
        assert_eq!(started.lock().unwrap().len(), 1);
        assert_eq!(pending_lines(&state).len(), 1, "the loser is queued to the winner");
        assert_eq!(a.1["bot"]["id"], b.1["bot"]["id"]);
    }

    #[tokio::test]
    async fn no_online_machine_is_a_clear_error_and_starts_nothing() {
        let state = test_state();
        let (status, body) = call(&state, Method::POST, "/api/spaces/s-a/dispatcher/messages", None, Some(say("hi"))).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"], "没有在线的机器，无法启动调度");
        let (_, got) = call(&state, Method::GET, "/api/spaces/s-a/dispatcher", None, None).await;
        assert_eq!(got["bot"], Value::Null);
    }

    #[tokio::test]
    async fn a_bot_terminal_cannot_talk_to_the_dispatcher() {
        let state = test_state();
        let _ = online_node(&state, "machine-a").await;
        {
            let conn = state.db.get().unwrap();
            crate::db::terminal_sessions::insert(&conn, "t-bot", "machine-a", "t", "/tmp", 80, 24).unwrap();
            terminal_bots::adopt_terminal(
                &conn,
                "user-a",
                &AdoptRequest { terminal_id: "t-bot", name: "W", role: None, handle: None, space_id: Some("s-a"), is_manager: false },
            )
            .unwrap();
        }
        for (method, uri, body) in [
            (Method::POST, "/api/spaces/s-a/dispatcher/messages", Some(say("hi"))),
            (Method::GET, "/api/spaces/s-a/dispatcher", None),
        ] {
            let (status, _) = call(&state, method, uri, Some("t-bot"), body).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{uri}");
        }
        assert!(pending_lines(&state).is_empty());
    }

    #[tokio::test]
    async fn the_default_space_has_its_own_dispatcher_in_the_machines_home() {
        let state = test_state();
        let started = online_node(&state, "machine-a").await;
        let uri = "/api/spaces/default/dispatcher/messages";
        // A manager in another Space is not the Default Space's dispatcher
        let (status, other) = call(&state, Method::POST, "/api/spaces/s-a/dispatcher/messages", None, Some(say("a"))).await;
        assert_eq!(status, StatusCode::OK, "{other}");
        let (status, default) = call(&state, Method::POST, uri, None, Some(say("-b first"))).await;
        assert_eq!(status, StatusCode::OK, "{default}");
        assert_eq!(default["created"], true);
        assert_eq!(default["bot"]["space_id"], Value::Null);
        assert_ne!(default["bot"]["id"], other["bot"]["id"]);
        let log = started.lock().unwrap();
        assert_eq!(log[1].0, "/home/a", "no default folder: the machine's home");
        assert_eq!(log[1].1.prompt.as_deref(), Some("用户：-b first"), "never starts with '-'");
        drop(log);
        let (_, got) = call(&state, Method::GET, "/api/spaces/default/dispatcher", None, None).await;
        assert_eq!(got["bot"]["id"], default["bot"]["id"]);
    }

    #[tokio::test]
    async fn bad_input_and_foreign_spaces_are_refused_before_anything_starts() {
        let state = test_state();
        let started = online_node(&state, "machine-a").await;
        for (space, text, want) in [
            ("s-b", "hi", StatusCode::NOT_FOUND),
            ("nope", "hi", StatusCode::NOT_FOUND),
            ("s-a", "   ", StatusCode::BAD_REQUEST),
            ("s-a", &"x".repeat(MAX_TEXT_CHARS + 1), StatusCode::BAD_REQUEST),
        ] {
            let (status, _) = call(&state, Method::POST, &format!("/api/spaces/{space}/dispatcher/messages"), None, Some(say(text))).await;
            assert_eq!(status, want, "{space} {}", text.len());
        }
        assert!(started.lock().unwrap().is_empty());
    }

    #[test]
    fn machine_choice_prefers_the_spaces_machine_then_the_only_one_then_the_request() {
        let on = |ids: &[&str]| ids.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        // The Space's Bots live on m2, which is online
        assert_eq!(pick_machine(&on(&["m1", "m2"]), &on(&["m3", "m2"]), None).as_deref(), Some("m2"));
        // Offline machines holding its Bots don't count; the only online one does
        assert_eq!(pick_machine(&on(&["m1"]), &on(&["m3"]), None).as_deref(), Some("m1"));
        // Several online and nothing to go on: the request decides, if it is online
        assert_eq!(pick_machine(&on(&["m1", "m2"]), &[], Some("m2")).as_deref(), Some("m2"));
        assert_eq!(pick_machine(&on(&["m1", "m2"]), &[], Some("m9")), None);
        assert_eq!(pick_machine(&on(&["m1", "m2"]), &[], None), None);
        assert_eq!(pick_machine(&[], &on(&["m1"]), Some("m1")), None);
    }

    #[test]
    fn messages_become_one_clean_line() {
        assert_eq!(clean_message("  a\n\tb \u{1b}[31mc ").unwrap(), "a b c");
        assert!(clean_message("\n ").is_err());
        assert!(clean_message(&"字".repeat(MAX_TEXT_CHARS)).is_ok());
        assert!(clean_message(&"字".repeat(MAX_TEXT_CHARS + 1)).is_err());
    }

    #[tokio::test]
    async fn sending_to_hibernated_dispatcher_wakes_it_without_spawning_duplicate() {
        use offdesk_protocol::{BotSleepState, TERMINAL_HIBERNATE_CAPABILITY};

        let state = test_state();
        let machine = MachineInfo {
            id: "machine-a".into(),
            name: "machine-a".into(),
            os: "linux".into(),
            home_dir: "/home/a".into(),
            production: false,
        };
        let (_, mut rx) = state
            .manager
            .register_machine_with_capabilities(
                machine,
                Some("user-a".into()),
                vec![
                    AGENT_START_CAPABILITY.into(),
                    TERMINAL_HIBERNATE_CAPABILITY.into(),
                ],
            )
            .await;

        let mgr_bot = {
            let conn = state.db.get().unwrap();
            crate::db::terminal_sessions::insert(&conn, "t-mgr", "machine-a", "调度", "/work/site", 120, 36).unwrap();
            let b = terminal_bots::adopt_terminal(
                &conn,
                "user-a",
                &AdoptRequest {
                    terminal_id: "t-mgr",
                    name: DISPATCHER_NAME,
                    role: Some(DISPATCHER_ROLE),
                    handle: None,
                    space_id: Some("s-a"),
                    is_manager: true,
                },
            )
            .unwrap();
            crate::db::terminal_sessions::mark_hibernated(&conn, "t-mgr", crate::db::now_ms(), "/work/site", 120, 36).unwrap();
            terminal_bots::mark_hibernated(
                &conn,
                &b.id,
                crate::db::now_ms(),
                r#"{"agent":"claude","argv":["claude","--resume","disp-1"],"cwd":"/work/site","cols":120,"rows":36,"bot":true,"manager":true}"#,
                Some("disp-1"),
                Some("claude"),
            )
            .unwrap();
            b
        };

        let (status, resp) = call(&state, Method::POST, "/api/spaces/s-a/dispatcher/messages", None, Some(say("开始干活"))).await;
        assert_eq!(status, StatusCode::OK, "{resp}");
        assert_eq!(resp["created"], false, "must never spawn a duplicate dispatcher");
        assert_eq!(resp["delivery"], "queued");
        assert_eq!(resp["bot"]["id"], mgr_bot.id);
        assert_eq!(resp["bot"]["sleep_state"], BotSleepState::Waking.as_str());

        // Verify WakeTerminal was sent (and NO CreateTerminal).
        match rx.try_recv().expect("WakeTerminal") {
            HubToMachine::WakeTerminal { terminal_id, manager, .. } => {
                assert_eq!(terminal_id, "t-mgr");
                assert!(manager);
            }
            other => panic!("expected WakeTerminal, got {other:?}"),
        }
        assert!(rx.try_recv().is_err());
    }
}
