//! Bridges (docs/plans/2026-10-14-agent-runs-external-access.md, B3;
//! docs/agent-bridge-protocol.md): the hub keeps a WebSocket open to a server the
//! person paired, so the server sees agent runs and, within what the person allowed on
//! this hub, answers them and starts agents. The hub always dials out: nothing has to
//! reach it.
//!
//! Events are the same as webhooks', from the same outbox: an event's `seq` is its
//! outbox id, and the server's `ack {seq}` marks everything up to it delivered. Each
//! connection sends `hello`, a `snapshot`, then every event not yet acknowledged, so a
//! long disconnect loses nothing and the server drops repeats by seq. Commands go
//! through the same code as the HTTP API (`answer_as`, `start_as`): the bridge acts as a
//! scoped caller named `bridge:<name>`, with its integration's access, limits and audit.
//! Terminal output never goes over a bridge.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use futures::{SinkExt, StreamExt};
use offdesk_protocol::{AgentAnswer, AgentPermissionMode, RunAgent, StartAgentRun, TokenScope};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::{self, client::IntoClientRequest, http::HeaderValue, Message};
use tokio_util::sync::CancellationToken;

use crate::auth::AuthUser;
use crate::db::{self, integrations::{self, Integration}};
use crate::routes::agent_runs::files;
use crate::AppState;

/// The protocol version this hub speaks (`hello.protocol`).
pub const PROTOCOL: u32 = 1;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const PING_EVERY: Duration = Duration::from_secs(30);
/// Nothing from the server for this long: the connection is dead.
const SILENT_FOR: Duration = Duration::from_secs(90);
/// Events are also looked for this often, besides being woken.
/// Fallback poll interval for bridge outbox; `wake()` triggers immediate delivery on enqueue.
const POLL_EVERY: Duration = Duration::from_secs(15);
/// While Cloud waits to hear what became of a mention: nothing wakes the bridge for that.
const MENTION_POLL_EVERY: Duration = Duration::from_secs(2);
const MAX_BACKOFF: Duration = Duration::from_secs(60);
/// The run history a snapshot carries.
const SNAPSHOT_RECENT_MS: i64 = 24 * 3600 * 1000;

/// Wakes connected bridges when events are queued.
static WAKE: tokio::sync::Notify = tokio::sync::Notify::const_new();

pub fn wake() {
    WAKE.notify_waiters();
}

/// Bumped when the person shares a Bot, changes a share or stops one: each connection
/// sends Cloud the shares again (`shares`), so a member gains or loses a Bot at once.
static SHARES_VERSION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

pub fn shares_changed() {
    SHARES_VERSION.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    wake();
}

/// The person's shared Bots, all of them, for Cloud to know who may use which: they're
/// commands Cloud passes on for a member, not this bridge's own access.
fn shares_message(state: &AppState, bridge: &Integration) -> Value {
    json!({ "type": "shares", "shares": crate::shared_bots::shares_for_bridge(state, &bridge.user_id) })
}

mod items;
mod mentions;
mod task_refs;
pub mod todos;

/// How a bridge's connection is doing, for its listing.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Status {
    pub connected: bool,
    /// When the current connection opened.
    pub since_ms: Option<i64>,
    pub last_error: Option<String>,
}

struct Handle {
    cancel: CancellationToken,
    status: Arc<Mutex<Status>>,
}

static STATE: OnceLock<AppState> = OnceLock::new();
static BRIDGES: OnceLock<Mutex<HashMap<String, Handle>>> = OnceLock::new();

fn bridges() -> &'static Mutex<HashMap<String, Handle>> {
    BRIDGES.get_or_init(Default::default)
}

/// Connects every enabled bridge, and keeps `sync` able to start more.
pub fn start(state: AppState) {
    let enabled = state
        .db
        .get()
        .ok()
        .and_then(|conn| integrations::enabled_bridges(&conn).ok())
        .unwrap_or_default();
    let _ = STATE.set(state);
    for bridge in enabled {
        sync(&bridge.id);
    }
}

/// After a bridge was added, turned on or off, or removed: drops its connection at once
/// and opens a new one if it's (still) enabled.
pub fn sync(id: &str) {
    if let Some(old) = bridges().lock().unwrap().remove(id) {
        old.cancel.cancel();
    }
    let Some(state) = STATE.get().cloned() else {
        return;
    };
    let enabled = state
        .db
        .get()
        .ok()
        .and_then(|conn| integrations::find(&conn, id).ok().flatten())
        .is_some_and(|i| i.kind == "bridge" && i.enabled);
    if !enabled {
        return;
    }
    let handle = Handle {
        cancel: CancellationToken::new(),
        status: Arc::new(Mutex::new(Status::default())),
    };
    let (cancel, status) = (handle.cancel.clone(), handle.status.clone());
    bridges().lock().unwrap().insert(id.to_string(), handle);
    let id = id.to_string();
    tokio::spawn(async move { keep_connected(state, id, cancel, status).await });
}

pub fn status(id: &str) -> Option<Status> {
    bridges()
        .lock()
        .unwrap()
        .get(id)
        .map(|handle| handle.status.lock().unwrap().clone())
}

/// `wss://`, or `ws://` to this machine (a server you run next to the hub).
pub fn url_allowed(url: &reqwest::Url) -> bool {
    match url.scheme() {
        "wss" => url.host_str().is_some(),
        "ws" => matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]" | "::1")),
        _ => false,
    }
}

/// This hub's id for bridge servers, made once.
fn hub_id(conn: &rusqlite::Connection) -> rusqlite::Result<String> {
    if let Some(id) = db::hub_state::get(conn, "bridge_hub_id")? {
        return Ok(id);
    }
    let id = uuid::Uuid::new_v4().to_string();
    db::hub_state::set(conn, "bridge_hub_id", &id)?;
    Ok(id)
}

/// A bridge key: 32 random bytes, base64url.
pub fn new_key() -> String {
    use base64::Engine;
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("random bytes");
    format!(
        "obk_{}",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
    )
}

fn backoff(attempt: u32) -> Duration {
    let base = Duration::from_secs(1u64 << attempt.min(6)).min(MAX_BACKOFF);
    let mut byte = [0u8; 1];
    let _ = getrandom::fill(&mut byte);
    // ±25 % jitter
    base.mul_f64(0.75 + f64::from(byte[0]) / 255.0 * 0.5)
}

async fn keep_connected(state: AppState, id: String, cancel: CancellationToken, status: Arc<Mutex<Status>>) {
    let mut attempt = 0u32;
    loop {
        let bridge = match state.db.get().map(|conn| integrations::find(&conn, &id)) {
            Ok(Ok(Some(bridge))) if bridge.enabled => bridge,
            _ => return,
        };
        let opened = Instant::now();
        let error = tokio::select! {
            _ = cancel.cancelled() => return,
            result = connect_and_serve(&state, &bridge, &cancel, &status) => match result {
                Ok(()) => return,
                Err(error) => error,
            },
        };
        {
            let mut status = status.lock().unwrap();
            status.connected = false;
            status.since_ms = None;
            status.last_error = Some(error.clone());
        }
        if let Ok(conn) = state.db.get() {
            let _ = integrations::record_bridge_error(&conn, &id, Some(&error));
        }
        tracing::info!("bridge {} disconnected: {}", bridge.name, error);
        // A connection that held for a while starts the backoff over
        if opened.elapsed() > Duration::from_secs(60) {
            attempt = 0;
        }
        let wait = backoff(attempt);
        attempt = attempt.saturating_add(1);
        tokio::select! {
            _ = cancel.cancelled() => return,
            _ = tokio::time::sleep(wait) => {}
        }
    }
}

/// One connection: open it, say hello, then serve until it ends (Err: why) or the
/// bridge is turned off (Ok).
async fn connect_and_serve(
    state: &AppState,
    bridge: &Integration,
    cancel: &CancellationToken,
    status: &Arc<Mutex<Status>>,
) -> Result<(), String> {
    let hub = state
        .db
        .get()
        .map_err(|e| e.to_string())
        .and_then(|conn| hub_id(&conn).map_err(|e| e.to_string()))?;
    let mut request = bridge
        .url
        .as_str()
        .into_client_request()
        .map_err(|_| "the bridge URL is invalid".to_string())?;
    let headers = request.headers_mut();
    let header = |value: &str| HeaderValue::from_str(value).map_err(|_| "a header can't be sent".to_string());
    headers.insert("authorization", header(&format!("Bearer {}", bridge.secret))?);
    headers.insert("x-offdesk-hub", header(&hub)?);
    headers.insert("x-offdesk-bridge-protocol", header(&PROTOCOL.to_string())?);
    if let Some(code) = &bridge.pairing_code {
        headers.insert("x-offdesk-pairing-code", header(code)?);
    }
    let connected = tokio::time::timeout(CONNECT_TIMEOUT, tokio_tungstenite::connect_async(request))
        .await
        .map_err(|_| "timed out connecting".to_string())?;
    let (mut ws, _) = connected.map_err(|error| match error {
        tungstenite::Error::Http(response) if matches!(response.status().as_u16(), 401 | 403) => {
            "the server refused this hub: the pairing code was used or expired, or the key isn't registered".to_string()
        }
        tungstenite::Error::Http(response) => format!("the server answered HTTP {}", response.status().as_u16()),
        _ => "couldn't connect".to_string(),
    })?;
    if bridge.pairing_code.is_some() {
        if let Ok(conn) = state.db.get() {
            let _ = integrations::paired(&conn, &bridge.id);
        }
    }
    {
        let mut status = status.lock().unwrap();
        status.connected = true;
        status.since_ms = Some(db::now_ms());
        status.last_error = None;
    }
    if let Ok(conn) = state.db.get() {
        let _ = integrations::record_bridge_error(&conn, &bridge.id, None);
    }
    tracing::info!("bridge {} connected", bridge.name);

    let send = |value: Value| Message::Text(value.to_string().into());
    ws.send(send(json!({
        "type": "hello",
        "hub_id": hub,
        "hub_version": env!("CARGO_PKG_VERSION"),
        "protocol": PROTOCOL,
        "integration": bridge.name,
        "access": bridge.access,
    })))
    .await
    .map_err(|_| "the connection dropped".to_string())?;
    ws.send(send(snapshot(state, bridge).await?))
        .await
        .map_err(|_| "the connection dropped".to_string())?;

    let mut shares_sent = SHARES_VERSION.load(std::sync::atomic::Ordering::SeqCst);
    ws.send(send(shares_message(state, bridge)))
        .await
        .map_err(|_| "the connection dropped".to_string())?;

    // One `items` at a time: the next goes once the server answered what became of the last
    let items_out = items::Outgoing::default();
    let asking = task_refs::Asking::default();
    // The Bots a comment can mention, again whenever they change
    let mut bots_sent: Option<Value> = None;
    let taken = mentions::Taken::default();
    // Next to the connection, for as long as it's open
    let _todos = todos::start(state, bridge, &hub);
    let mut last_sent = 0i64;
    let mut heard = Instant::now();
    let mut ping = tokio::time::interval(PING_EVERY);
    let mut poll = tokio::time::interval(POLL_EVERY);
    loop {
        let shares_now = SHARES_VERSION.load(std::sync::atomic::Ordering::SeqCst);
        if shares_now != shares_sent {
            shares_sent = shares_now;
            ws.send(send(shares_message(state, bridge)))
                .await
                .map_err(|_| "the connection dropped".to_string())?;
        }
        if let Some(bots) = mentions::bots_message(state, bridge).filter(|bots| bots_sent.as_ref() != Some(bots)) {
            ws.send(send(bots.clone())).await.map_err(|_| "the connection dropped".to_string())?;
            bots_sent = Some(bots);
        }
        // What's queued and not sent on this connection yet
        loop {
            let db = state.db.clone();
            let bridge_id = bridge.id.clone();
            let pending = tokio::task::spawn_blocking(move || {
                db.get()
                    .map_err(|e| e.to_string())
                    .and_then(|conn| {
                        integrations::unacked(&conn, &bridge_id, last_sent, 100)
                            .map_err(|e| e.to_string())
                    })
            })
            .await
            .map_err(|e| e.to_string())??;
            if pending.is_empty() {
                break;
            }
            for delivery in pending {
                let event: Value = serde_json::from_str(&delivery.body).unwrap_or(Value::Null);
                ws.send(send(json!({ "type": "event", "seq": delivery.id, "event": event })))
                    .await
                    .map_err(|_| "the connection dropped".to_string())?;
                last_sent = delivery.id;
            }
        }
        if let Some(message) = items_out.next(state, bridge).await {
            ws.send(send(message)).await.map_err(|_| "the connection dropped".to_string())?;
        }
        if let Some(message) = asking.next(state, bridge).await {
            ws.send(send(message)).await.map_err(|_| "the connection dropped".to_string())?;
        }
        // After the run's own events, which say what task it's on
        for ack in mentions::settled(state, bridge, &taken) {
            ws.send(send(ack)).await.map_err(|_| "the connection dropped".to_string())?;
        }
        tokio::select! {
            _ = cancel.cancelled() => {
                let _ = ws.close(None).await;
                return Ok(());
            }
            _ = WAKE.notified() => {}
            _ = poll.tick() => {}
            _ = tokio::time::sleep(MENTION_POLL_EVERY), if taken.any() => {}
            _ = ping.tick() => {
                if heard.elapsed() > SILENT_FOR {
                    return Err("the server stopped answering".to_string());
                }
                ws.send(send(json!({ "type": "ping" })))
                    .await
                    .map_err(|_| "the connection dropped".to_string())?;
            }
            message = ws.next() => {
                heard = Instant::now();
                match message {
                    Some(Ok(Message::Text(text))) => {
                        if let Some(reply) = handle(state, bridge, &items_out, &asking, &taken, &text).await {
                            ws.send(send(reply)).await.map_err(|_| "the connection dropped".to_string())?;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => return Err("the server closed the connection".to_string()),
                    Some(Ok(_)) => {}
                    Some(Err(_)) => return Err("the connection dropped".to_string()),
                }
            }
        }
    }
}

/// Machines and runs as the bridge may see them: its machines (with who's online) and
/// the runs on them, open or ended in the last day, at its content level.
async fn snapshot(state: &AppState, bridge: &Integration) -> Result<Value, String> {
    let online: Vec<String> = state
        .manager
        .list_machines_for_user(&bridge.user_id)
        .await
        .into_iter()
        .map(|m| m.id)
        .collect();
    // Known machines, connected or not (a connected one may have no row yet)
    let machines: Vec<offdesk_protocol::MachineInfo> = state
        .manager
        .list_known_machines_for_user(&bridge.user_id)
        .await
        .into_iter()
        .filter(|m| bridge.access.allows_machine(&m.id, m.production))
        .collect();
    let conn = state.db.get().map_err(|e| e.to_string())?;
    let ids: std::collections::HashSet<&str> = machines.iter().map(|m| m.id.as_str()).collect();
    let runs = db::agent_runs::list_for_user(&conn, &bridge.user_id, db::now_ms() - SNAPSHOT_RECENT_MS, None, 200)
        .and_then(|rows| db::agent_runs::with_ancestors(&conn, &bridge.user_id, rows))
        .map_err(|e| e.to_string())?
        .iter()
        .filter(|row| ids.contains(row.machine_id.as_str()))
        .map(|row| {
            db::agent_runs::to_info(&conn, row)
                .map(|run| crate::routes::agent_runs::shown_run(run, Some(bridge.access.content)))
        })
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    // The agents each connected machine found installed, once it reported them
    let mut shown = Vec::with_capacity(machines.len());
    for m in &machines {
        let is_online = online.contains(&m.id);
        let agents: Option<Vec<offdesk_protocol::RunAgent>> = match is_online {
            true => state
                .manager
                .installed_agents(&m.id)
                .await
                .map(|installed| installed.iter().map(|a| a.agent).collect()),
            false => None,
        };
        let mut machine = crate::webhooks::machine_json(&m.id, &m.name, is_online, agents.as_deref());
        machine["os"] = json!(m.os);
        machine["production"] = json!(m.production);
        shown.push(machine);
    }
    Ok(json!({
        "type": "snapshot",
        "machines": shown,
        "runs": runs,
    }))
}

/// What a server may send.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ServerMessage {
    /// It has stored everything up to `seq`.
    Ack { seq: i64 },
    Answer {
        command_id: String,
        run_id: String,
        request_id: String,
        #[serde(default)]
        approve: Option<bool>,
        #[serde(default)]
        option_id: Option<String>,
        #[serde(default)]
        text: Option<String>,
    },
    Start {
        command_id: String,
        machine_id: String,
        agent: RunAgent,
        cwd: String,
        #[serde(default)]
        prompt: Option<String>,
        #[serde(default)]
        label: Option<String>,
        #[serde(default)]
        external_ref: Option<String>,
        /// The id of the task `external_ref` names, from servers that say it.
        #[serde(default)]
        task_id: Option<String>,
        #[serde(default)]
        permission_mode: Option<AgentPermissionMode>,
        /// Continue one of the person's sessions (`sessions`) instead of starting anew
        #[serde(default)]
        resume: Option<String>,
    },
    Message {
        command_id: String,
        run_id: String,
        #[serde(default)]
        text: String,
    },
    /// A run's conversation (content level `conversation`). A read: its result isn't
    /// kept for repeats.
    Messages {
        command_id: String,
        run_id: String,
        #[serde(default)]
        after: Option<String>,
        #[serde(default)]
        limit: Option<u32>,
    },
    /// The person's own recent sessions on its machines that no Offdesk terminal runs
    /// (content level `conversation`). A read.
    Sessions {
        command_id: String,
        #[serde(default)]
        days: Option<u32>,
        #[serde(default)]
        limit: Option<u32>,
    },
    /// One of those sessions' conversation. A read.
    SessionMessages {
        command_id: String,
        machine_id: String,
        agent: String,
        session_id: String,
        #[serde(default)]
        after: Option<String>,
        #[serde(default)]
        limit: Option<u32>,
    },
    Cancel { command_id: String, run_id: String },
    /// Starts saving a file for a run's agent on its machine (runs:message).
    UploadBegin {
        command_id: String,
        run_id: String,
        name: String,
        size: u64,
    },
    /// The next chunk of an upload. `data` is never logged or kept.
    UploadChunk {
        command_id: String,
        upload_id: String,
        index: u32,
        data: String,
    },
    UploadEnd { command_id: String, upload_id: String },
    /// A member of the Space talking to a Bot shared with them (shared_bots.rs): Cloud
    /// says who they are; the share decides what they may do, not this bridge's access.
    MemberStart {
        command_id: String,
        share_id: String,
        member_id: String,
        #[serde(default)]
        prompt: Option<String>,
    },
    MemberMessage {
        command_id: String,
        share_id: String,
        member_id: String,
        run_id: String,
        #[serde(default)]
        text: String,
    },
    /// A read: its result isn't kept for repeats.
    MemberMessages {
        command_id: String,
        share_id: String,
        member_id: String,
        run_id: String,
        #[serde(default)]
        after: Option<String>,
        #[serde(default)]
        limit: Option<u32>,
    },
    MemberAnswer {
        command_id: String,
        share_id: String,
        member_id: String,
        run_id: String,
        request_id: String,
        #[serde(default)]
        approve: Option<bool>,
        #[serde(default)]
        option_id: Option<String>,
        #[serde(default)]
        text: Option<String>,
    },
    MemberUploadBegin {
        command_id: String,
        share_id: String,
        member_id: String,
        run_id: String,
        name: String,
        size: u64,
    },
    MemberUploadChunk {
        command_id: String,
        share_id: String,
        member_id: String,
        upload_id: String,
        index: u32,
        data: String,
    },
    MemberUploadEnd {
        command_id: String,
        share_id: String,
        member_id: String,
        upload_id: String,
    },
    /// What became of the work items sent (`items`).
    ItemsAck { items: Vec<db::bot_item_cloud::ItemAck> },
    /// Which tasks the numbers asked about name (`resolve_refs`).
    Refs { refs: Vec<db::task_ids::Meaning> },
    /// What a person did on the server to a work item's task. Sent again until it's
    /// answered with `item_change_ack`.
    ItemChange { change_id: i64, item_id: String, change: items::Change },
    /// The person mentioned one of their Bots in a task's comment. Sent again until it's
    /// answered with `mention_ack`.
    Mention { mention_id: String, bot_id: String, task: mentions::Task, comment: mentions::Comment },
    /// Something on the person's own list changed there (`todos`).
    TodosChanged,
    Pong,
    #[serde(other)]
    Other,
}

/// Handles one message from the server; the reply to send, if any.
async fn handle(state: &AppState, bridge: &Integration, items_out: &items::Outgoing, asking: &task_refs::Asking, taken: &mentions::Taken, text: &str) -> Option<Value> {
    let message = match serde_json::from_str::<ServerMessage>(text) {
        Ok(message) => message,
        Err(_) => {
            // A command we can't read still gets an answer, when it says which one
            let command_id = serde_json::from_str::<Value>(text).ok()?.get("command_id")?.as_str()?.to_string();
            return Some(json!({ "type": "result", "command_id": command_id, "ok": false, "status": 400, "error": "This hub can't read that command" }));
        }
    };
    let command_id = match &message {
        ServerMessage::Ack { seq } => {
            let db = state.db.clone();
            let bridge_id = bridge.id.clone();
            let seq = *seq;
            match tokio::task::spawn_blocking(move || {
                db.get()
                    .map_err(|e| e.to_string())
                    .and_then(|conn| integrations::ack(&conn, &bridge_id, seq).map_err(|e| e.to_string()))
            })
            .await
            {
                Ok(Ok(_)) => {}
                Ok(Err(error)) => tracing::warn!("bridge ack: {}", error),
                Err(error) => tracing::warn!("bridge ack task: {}", error),
            }
            return None;
        }
        ServerMessage::TodosChanged => {
            todos::changed_there(&bridge.user_id);
            return None;
        }
        ServerMessage::Pong | ServerMessage::Other => return None,
        ServerMessage::ItemsAck { items } => {
            items_out.acknowledged(state, bridge, items);
            return None;
        }
        ServerMessage::Refs { refs } => {
            asking.answered(state, bridge, refs.clone()).await;
            return None;
        }
        ServerMessage::ItemChange { change_id, item_id, change } => {
            let applied = items::apply(state, bridge, *change_id, item_id, change).await;
            return Some(json!({ "type": "item_change_ack", "change_id": change_id, "ok": applied.is_ok(), "error": applied.err() }));
        }
        ServerMessage::Mention { mention_id, bot_id, task, comment } => {
            return mentions::take(state, bridge, taken, mention_id, bot_id, task, comment).await;
        }
        ServerMessage::Messages { command_id, run_id, after, limit } => {
            let caller = bridge_caller(bridge);
            let query = crate::routes::agent_runs::ConversationQuery { after: after.clone(), limit: *limit };
            let mut result = match crate::routes::agent_runs::conversation_as(state, &caller, run_id, query).await {
                Ok(conversation) => json!({ "ok": true, "messages": conversation.messages, "found": conversation.found }),
                Err(refused) => refusal(refused),
            };
            result["type"] = "result".into();
            result["command_id"] = command_id.clone().into();
            return Some(result);
        }
        ServerMessage::MemberMessages { command_id, share_id, member_id, run_id, after, limit } => {
            let query = crate::routes::agent_runs::ConversationQuery { after: after.clone(), limit: *limit };
            let mut result = match crate::shared_bots::conversation(state, &bridge.user_id, share_id, member_id, run_id, query).await {
                Ok(conversation) => json!({ "ok": true, "messages": conversation.messages, "found": conversation.found }),
                Err(refused) => refusal(refused),
            };
            result["type"] = "result".into();
            result["command_id"] = command_id.clone().into();
            return Some(result);
        }
        ServerMessage::Sessions { command_id, days, limit } => {
            let mut result = sessions(state, bridge, *days, *limit).await;
            result["type"] = "result".into();
            result["command_id"] = command_id.clone().into();
            return Some(result);
        }
        ServerMessage::SessionMessages { command_id, machine_id, agent, session_id, after, limit } => {
            let caller = bridge_caller(bridge);
            let query = crate::routes::agent_runs::ConversationQuery { after: after.clone(), limit: *limit };
            let mut result = match crate::routes::agent_runs::session_agent(agent) {
                None => json!({ "ok": false, "status": 404, "error": "Session not found" }),
                Some(agent) => match crate::routes::agent_runs::session_conversation_as(state, &caller, machine_id, agent, session_id, query).await {
                    Ok(conversation) => json!({ "ok": true, "messages": conversation.messages, "found": conversation.found }),
                    Err(refused) => refusal(refused),
                },
            };
            result["type"] = "result".into();
            result["command_id"] = command_id.clone().into();
            return Some(result);
        }
        ServerMessage::Answer { command_id, .. }
        | ServerMessage::Start { command_id, .. }
        | ServerMessage::Message { command_id, .. }
        | ServerMessage::Cancel { command_id, .. }
        | ServerMessage::UploadBegin { command_id, .. }
        | ServerMessage::UploadChunk { command_id, .. }
        | ServerMessage::UploadEnd { command_id, .. }
        | ServerMessage::MemberStart { command_id, .. }
        | ServerMessage::MemberMessage { command_id, .. }
        | ServerMessage::MemberAnswer { command_id, .. }
        | ServerMessage::MemberUploadBegin { command_id, .. }
        | ServerMessage::MemberUploadChunk { command_id, .. }
        | ServerMessage::MemberUploadEnd { command_id, .. } => command_id.clone(),
    };
    // A command seen before gets the same result, not a second go
    if let Some(previous) = state
        .db
        .get()
        .ok()
        .and_then(|conn| integrations::command_result(&conn, &bridge.id, &command_id).ok().flatten())
    {
        return serde_json::from_str(&previous).ok();
    }
    let mut result = command(state, bridge, message).await;
    result["type"] = "result".into();
    result["command_id"] = command_id.clone().into();
    if let Ok(conn) = state.db.get() {
        let _ = integrations::save_command_result(&conn, &bridge.id, &command_id, &result.to_string());
    }
    Some(result)
}

fn refusal((status, reason): (axum::http::StatusCode, String)) -> Value {
    json!({ "ok": false, "status": status.as_u16(), "error": reason })
}

/// The sessions of every machine the bridge may reach that's online and can list them,
/// each with its machine. A machine that can't answer is left out, not an error.
async fn sessions(state: &AppState, bridge: &Integration, days: Option<u32>, limit: Option<u32>) -> Value {
    let caller = bridge_caller(bridge);
    if bridge.access.content < offdesk_protocol::ContentLevel::Conversation {
        return json!({ "ok": false, "status": 403, "error": "This bridge can't see conversations; its content level isn't conversation" });
    }
    let machines: Vec<offdesk_protocol::MachineInfo> = state
        .manager
        .list_machines_for_user(&bridge.user_id)
        .await
        .into_iter()
        .filter(|m| caller.may_reach_machine(&state.db, &m.id))
        .collect();
    let mut found = Vec::new();
    let mut tasks = tokio::task::JoinSet::new();
    for machine in machines {
        let (state, caller) = (state.clone(), caller.clone());
        tasks.spawn(async move {
            let query = crate::routes::agent_runs::SessionsQuery { days, limit };
            let listed = crate::routes::agent_runs::sessions_as(&state, &caller, &machine.id, query).await;
            (machine.id, listed)
        });
    }
    while let Some(Ok((machine_id, listed))) = tasks.join_next().await {
        if let Ok(sessions) = listed {
            for session in sessions {
                let mut session = serde_json::to_value(session).unwrap_or(Value::Null);
                session["machine_id"] = machine_id.clone().into();
                found.push(session);
            }
        }
    }
    json!({ "ok": true, "sessions": found })
}

/// The bridge as a caller: its integration's access, audited as `bridge:<name>`.
fn bridge_caller(bridge: &Integration) -> AuthUser {
    AuthUser {
        user_id: bridge.user_id.clone(),
        api_token_name: Some(format!("bridge:{}", bridge.name)),
        api_token_id: Some(bridge.id.clone()),
        access: Some(bridge.access.clone()),
        embed: None,
        sandbox: None,
    }
}

const UPLOAD_SCOPE: &str = "This bridge can't attach files; it needs runs:message";

/// Carries out a command as the bridge: its access decides, and it's audited.
async fn command(state: &AppState, bridge: &Integration, message: ServerMessage) -> Value {
    let caller = bridge_caller(bridge);
    // The bridge acts as a headless device (`bridge-*`): it is authorized via
    // scoped tokens/access rules and does not claim the interactive control lease.
    let device = format!("bridge-{}", bridge.id.get(..8).unwrap_or(&bridge.id));
    match message {
        ServerMessage::Answer { run_id, request_id, approve, option_id, text, .. } => {
            if !caller.allows(TokenScope::RunsAnswer) && !caller.allows(TokenScope::RunsApprove) {
                let reason = "This bridge can't answer; it needs runs:answer or runs:approve";
                caller.audit(&state.db, "answer", &run_id, reason);
                return json!({ "ok": false, "status": 403, "error": reason });
            }
            let answer = AgentAnswer { request_id, approve, option_id, text, device_id: Some(device) };
            match crate::routes::agent_runs::answer_as(state, &caller, &run_id, answer).await {
                Ok(run) => json!({ "ok": true, "run": run }),
                Err(refused) => refusal(refused),
            }
        }
        ServerMessage::Start { machine_id, agent, cwd, prompt, label, external_ref, task_id, permission_mode, resume, .. } => {
            if !caller.allows(TokenScope::RunsStart) {
                let reason = "This bridge can't start agents; it needs runs:start";
                caller.audit(&state.db, "start", &machine_id, reason);
                return json!({ "ok": false, "status": 403, "error": reason });
            }
            let start = StartAgentRun {
                fork_of: None,
                machine_id,
                agent,
                cwd,
                prompt,
                label,
                external_ref,
                task_id,
                permission_mode,
                resume,
                device_id: Some(device),
                space_id: None,
                bot: false,
                worktree: false,
                manager: false,
                model: None,
                effort: None,
                sandbox: None,
            };
            match crate::routes::agent_runs::start_as(state, &caller, start).await {
                Ok(started) => json!({ "ok": true, "run": started.run, "terminal_id": started.terminal.id }),
                Err(refused) => refusal(refused),
            }
        }
        ServerMessage::Message { run_id, text, .. } => {
            if !caller.allows(TokenScope::RunsMessage) {
                let reason = "This bridge can't send messages; it needs runs:message";
                caller.audit(&state.db, "message", &run_id, reason);
                return json!({ "ok": false, "status": 403, "error": reason });
            }
            let message = offdesk_protocol::AgentRunMessage { text, device_id: Some(device) };
            match crate::routes::agent_runs::message_as(state, &caller, &run_id, message).await {
                Ok(run) => json!({ "ok": true, "run": run }),
                Err(refused) => refusal(refused),
            }
        }
        ServerMessage::UploadBegin { run_id, name, size, .. } => {
            if !caller.allows(TokenScope::RunsMessage) {
                let reason = UPLOAD_SCOPE;
                caller.audit(&state.db, "upload", &run_id, reason);
                return json!({ "ok": false, "status": 403, "error": reason });
            }
            match files::upload_begin_as(state, &caller, &run_id, &name, size).await {
                Ok(begun) => json!({ "ok": true, "upload_id": begun.upload_id, "chunk_bytes": begun.chunk_bytes }),
                Err(refused) => refusal(refused),
            }
        }
        ServerMessage::UploadChunk { upload_id, index, data, .. } => {
            if !caller.allows(TokenScope::RunsMessage) {
                return json!({ "ok": false, "status": 403, "error": UPLOAD_SCOPE });
            }
            match files::upload_chunk_as(state, &caller, None, &upload_id, index, data).await {
                Ok(received) => json!({ "ok": true, "received": received }),
                Err(refused) => refusal(refused),
            }
        }
        ServerMessage::UploadEnd { upload_id, .. } => {
            if !caller.allows(TokenScope::RunsMessage) {
                return json!({ "ok": false, "status": 403, "error": UPLOAD_SCOPE });
            }
            match files::upload_end_as(state, &caller, None, &upload_id).await {
                Ok((path, size)) => json!({ "ok": true, "path": path, "size": size }),
                Err(refused) => refusal(refused),
            }
        }
        ServerMessage::MemberStart { share_id, member_id, prompt, .. } => {
            match crate::shared_bots::start(state, &bridge.user_id, &share_id, &member_id, prompt, device).await {
                Ok(started) => json!({ "ok": true, "run": started.run, "terminal_id": started.terminal.id }),
                Err(refused) => refusal(refused),
            }
        }
        ServerMessage::MemberMessage { share_id, member_id, run_id, text, .. } => {
            match crate::shared_bots::message(state, &bridge.user_id, &share_id, &member_id, &run_id, text, device).await {
                Ok(run) => json!({ "ok": true, "run": run }),
                Err(refused) => refusal(refused),
            }
        }
        ServerMessage::MemberAnswer { share_id, member_id, run_id, request_id, approve, option_id, text, .. } => {
            let answer = AgentAnswer { request_id, approve, option_id, text, device_id: Some(device) };
            match crate::shared_bots::answer(state, &bridge.user_id, &share_id, &member_id, &run_id, answer).await {
                Ok(run) => json!({ "ok": true, "run": run }),
                Err(refused) => refusal(refused),
            }
        }
        ServerMessage::MemberUploadBegin { share_id, member_id, run_id, name, size, .. } => {
            match crate::shared_bots::upload_begin(state, &bridge.user_id, &share_id, &member_id, &run_id, &name, size).await {
                Ok(begun) => json!({ "ok": true, "upload_id": begun.upload_id, "chunk_bytes": begun.chunk_bytes }),
                Err(refused) => refusal(refused),
            }
        }
        ServerMessage::MemberUploadChunk { share_id, member_id, upload_id, index, data, .. } => {
            match crate::shared_bots::upload_chunk(state, &bridge.user_id, &share_id, &member_id, &upload_id, index, data).await {
                Ok(received) => json!({ "ok": true, "received": received }),
                Err(refused) => refusal(refused),
            }
        }
        ServerMessage::MemberUploadEnd { share_id, member_id, upload_id, .. } => {
            match crate::shared_bots::upload_end(state, &bridge.user_id, &share_id, &member_id, &upload_id).await {
                Ok((path, size)) => json!({ "ok": true, "path": path, "size": size }),
                Err(refused) => refusal(refused),
            }
        }
        ServerMessage::Cancel { run_id, .. } => {
            let reason = "This hub can't do that yet";
            caller.audit(&state.db, "denied", &run_id, reason);
            json!({ "ok": false, "status": 501, "error": reason })
        }
        ServerMessage::Ack { .. }
        | ServerMessage::TodosChanged
        | ServerMessage::Pong
        | ServerMessage::Other
        | ServerMessage::ItemsAck { .. }
        | ServerMessage::Refs { .. }
        | ServerMessage::ItemChange { .. }
        | ServerMessage::Mention { .. }
        | ServerMessage::Messages { .. }
        | ServerMessage::MemberMessages { .. }
        | ServerMessage::Sessions { .. }
        | ServerMessage::SessionMessages { .. } => Value::Null,
    }
}

#[cfg(test)]
mod tests;
