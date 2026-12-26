//! The person's to-dos and their list on the hub's own Offdesk Cloud, kept the same both ways
//! (ODK-297; docs/agent-bridge-protocol.md, "To-dos"). Requests next to the connection, with
//! the same key: a round sends what changed here and takes over what changed there (what,
//! exactly: `db::todo_cloud`). A round runs when a to-do changes here, when Cloud says the list
//! changed (`todos_changed`), and every minute. Never to another server.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use offdesk_protocol::{ContentLevel, ItemCommentInfo, TokenScope};
use reqwest::{Method, StatusCode, Url};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::{watch, Notify};

use super::items::{is_cloud, own_cloud};
use super::{bridge_caller, Integration, WAKE};
use crate::db::todo_cloud::{self, Answer, Change, CloudTask, Outgoing};
use crate::db::{now_ms, DbPool};
use crate::AppState;

const EVERY: Duration = Duration::from_secs(60);
/// A server from before this is tried again this often.
const TOO_OLD: Duration = Duration::from_secs(60 * 60);
/// Changes come in twos and threes (made, taken, commented): they go together.
const SETTLE: Duration = Duration::from_millis(if cfg!(test) { 50 } else { 700 });
const ROUND_TIMEOUT: Duration = Duration::from_secs(60);
/// Someone waits for these answers.
const ASK_TIMEOUT: Duration = Duration::from_secs(4);

struct Sync {
    url: Url,
    key: String,
    hub: String,
    /// The server is from before these requests.
    old: AtomicBool,
    /// A round went through on this connection.
    works: AtomicBool,
    nudged: AtomicBool,
    nudge: Notify,
    /// Rounds asked for (`now`), and the last one done.
    asked: AtomicU64,
    done: watch::Sender<u64>,
}

/// The connected syncs, by person.
fn syncs() -> &'static Mutex<HashMap<String, Arc<Sync>>> {
    static SYNCS: OnceLock<Mutex<HashMap<String, Arc<Sync>>>> = OnceLock::new();
    SYNCS.get_or_init(Default::default)
}

fn of(user_id: &str) -> Option<Arc<Sync>> {
    syncs().lock().unwrap().get(user_id).cloned()
}

/// Where the bridge's server takes requests: next to its socket.
fn http_url(bridge_url: &str) -> Option<Url> {
    let rest = bridge_url.strip_prefix("wss://").map(|r| ("https", r)).or_else(|| bridge_url.strip_prefix("ws://").map(|r| ("http", r)));
    let (scheme, rest) = rest?;
    let mut url = Url::parse(&format!("{scheme}://{rest}")).ok()?;
    url.set_query(None);
    url.set_fragment(None);
    let path = format!("{}/", url.path().trim_end_matches('/'));
    url.set_path(&path);
    Some(url)
}

/// To-dos are the person's own words, and Cloud changes them: the bridge has to be allowed both.
fn may_sync(bridge: &Integration) -> bool {
    bridge.access.content >= ContentLevel::Notes && bridge_caller(bridge).allows(TokenScope::RunsMessage) && is_cloud(&bridge.url, own_cloud())
}

/// Runs for as long as it's kept.
pub(super) struct Running {
    user_id: String,
    sync: Arc<Sync>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Running {
    fn drop(&mut self) {
        self.task.abort();
        let mut syncs = syncs().lock().unwrap();
        if syncs.get(&self.user_id).is_some_and(|s| Arc::ptr_eq(s, &self.sync)) {
            syncs.remove(&self.user_id);
        }
    }
}

/// Starts keeping the lists the same, for a connection that's open. One per person.
pub(super) fn start(state: &AppState, bridge: &Integration, hub: &str) -> Option<Running> {
    if !may_sync(bridge) {
        return None;
    }
    let sync = Arc::new(Sync {
        url: http_url(&bridge.url)?,
        key: bridge.secret.clone(),
        hub: hub.to_string(),
        old: AtomicBool::new(false),
        works: AtomicBool::new(false),
        nudged: AtomicBool::new(false),
        nudge: Notify::new(),
        asked: AtomicU64::new(0),
        done: watch::channel(0).0,
    });
    // The newest connection has it; one before it that's still around stops
    syncs().lock().unwrap().insert(bridge.user_id.clone(), sync.clone());
    let user_id = bridge.user_id.clone();
    let task = tokio::spawn(keep(state.clone(), user_id.clone(), sync.clone()));
    Some(Running { user_id, sync, task })
}

/// Cloud said the person's list changed.
pub(super) fn changed_there(user_id: &str) {
    if let Some(sync) = of(user_id) {
        sync.nudged.store(true, Ordering::SeqCst);
        sync.nudge.notify_one();
    }
}

async fn keep(state: AppState, user_id: String, sync: Arc<Sync>) {
    let mut due = Instant::now();
    let mut seen = String::new();
    loop {
        // Listening before looking, so nothing falls in between
        let woken = WAKE.notified();
        tokio::pin!(woken);
        woken.as_mut().enable();
        if !of(&user_id).is_some_and(|newest| Arc::ptr_eq(&newest, &sync)) {
            return;
        }
        let old = sync.old.load(Ordering::SeqCst);
        let asked_for = sync.asked.load(Ordering::SeqCst) > *sync.done.borrow();
        let mut run = asked_for || Instant::now() >= due || sync.nudged.load(Ordering::SeqCst);
        if !run && !old {
            run = has_news(&state.db, &user_id, &mut seen).await;
        }
        if !run {
            tokio::select! {
                _ = woken => {}
                _ = sync.nudge.notified() => {}
                _ = tokio::time::sleep(due.saturating_duration_since(Instant::now())) => {}
            }
            continue;
        }
        if !asked_for {
            tokio::select! {
                _ = tokio::time::sleep(SETTLE) => {}
                _ = sync.nudge.notified() => {}
            }
        }
        sync.nudged.store(false, Ordering::SeqCst);
        let asked = sync.asked.load(Ordering::SeqCst);
        let result = round(&state, &user_id, &sync).await;
        sync.old.store(matches!(result, Err(Failed::TooOld)), Ordering::SeqCst);
        let wait = match result {
            Ok(()) => {
                sync.works.store(true, Ordering::SeqCst);
                EVERY
            }
            Err(Failed::TooOld) => TOO_OLD,
            Err(Failed::Other(error)) => {
                tracing::warn!("todos on Cloud: {error}");
                EVERY
            }
        };
        due = Instant::now() + wait;
        sync.done.send_replace(asked);
    }
}

async fn in_db<T: Send + 'static>(db: &DbPool, work: impl FnOnce(&rusqlite::Connection) -> rusqlite::Result<T> + Send + 'static) -> Result<T, String> {
    let db = db.clone();
    tokio::task::spawn_blocking(move || {
        let conn = db.get().map_err(|e| e.to_string())?;
        work(&conn).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Whether there's something here to send that wasn't there at the last look.
async fn has_news(db: &DbPool, user_id: &str, seen: &mut String) -> bool {
    let (user, last) = (user_id.to_string(), seen.clone());
    let looked = in_db(db, move |conn| {
        let now = todo_cloud::signature(conn, &user)?;
        let news = now != last
            && (!todo_cloud::outgoing(conn, &user, now_ms())?.changes.is_empty() || !todo_cloud::unsent_files(conn, &user)?.is_empty());
        Ok((now, news))
    })
    .await;
    match looked {
        Ok((now, news)) => {
            *seen = now;
            news
        }
        Err(error) => {
            tracing::warn!("todos on Cloud: {error}");
            false
        }
    }
}

enum Failed {
    /// The server doesn't know these requests.
    TooOld,
    Other(String),
}

impl From<String> for Failed {
    fn from(error: String) -> Self {
        Self::Other(error)
    }
}

async fn round(state: &AppState, user_id: &str, sync: &Sync) -> Result<(), Failed> {
    // Again when there was more than one message holds, or when the account was another; not forever
    for _ in 0..20 {
        let user = user_id.to_string();
        let mut out = in_db(&state.db, move |conn| todo_cloud::outgoing(conn, &user, now_ms())).await?;
        let full = out.changes.len() >= todo_cloud::MAX_CHANGES;
        if exchange(state, user_id, sync, &mut out).await? && !full {
            break;
        }
    }
    send_files(state, user_id, sync).await?;
    Ok(())
}

/// A server without these requests doesn't know the address, or takes them for a web page's.
fn is_too_old(status: u16, error: &str) -> bool {
    status == 404 || (status == 403 && error == "origin_mismatch")
}

/// Sends the changes and takes all of what's new there. False: from the start again.
async fn exchange(state: &AppState, user_id: &str, sync: &Sync, out: &mut Outgoing) -> Result<bool, Failed> {
    let sent = Arc::new(std::mem::take(&mut out.sent));
    let mut changes = std::mem::take(&mut out.changes);
    loop {
        let user = user_id.to_string();
        let cursor = in_db(&state.db, move |conn| todo_cloud::cursor(conn, &user)).await?;
        let body = json!({ "cursor": cursor, "changes": changes, "follow": out.follow, "fetch": out.fetch });
        let answer: Answer = match sync.request(Method::POST, "todos", &[], Some(&body), ROUND_TIMEOUT).await {
            Err((status, error)) if is_too_old(status, &error) => return Err(Failed::TooOld),
            other => other.map_err(|(status, error)| format!("{error} ({status})"))?,
        };
        changes = Vec::new();
        let (user, sent, more) = (user_id.to_string(), sent.clone(), answer.more);
        let Some(applied) = in_db(&state.db, move |conn| todo_cloud::apply(conn, &user, &sent, &answer)).await? else {
            return Ok(false);
        };
        tell(state, user_id, applied);
        if !more {
            return Ok(true);
        }
    }
}

fn tell(state: &AppState, user_id: &str, changes: Vec<Change>) {
    for change in changes {
        match change {
            Change::Made(todo) => state.manager.publish_todo_created(user_id, *todo),
            Change::Changed(todo) => state.manager.publish_todo_updated(user_id, *todo),
            Change::Deleted(id) => state.manager.publish_todo_deleted(user_id, &id),
            Change::Wake(bot_id) => {
                let (state, user_id) = (state.clone(), user_id.to_string());
                tokio::spawn(async move { crate::routes::bot_messages::kick_delivery(&state, &user_id, &bot_id).await });
            }
        }
    }
}

async fn send_files(state: &AppState, user_id: &str, sync: &Sync) -> Result<(), String> {
    let user = user_id.to_string();
    for file in in_db(&state.db, move |conn| todo_cloud::unsent_files(conn, &user)).await? {
        let (user, todo_id, id) = (user_id.to_string(), file.todo_id.clone(), file.id.clone());
        let Some((_, bytes)) = in_db(&state.db, move |conn| crate::db::todos::get_todo_attachment(conn, &user, &todo_id, &id)).await? else {
            continue;
        };
        #[derive(Deserialize)]
        struct Sent {
            id: String,
        }
        let path = format!("tasks/{}/attachments", file.task_id);
        let request = sync.build(Method::POST, &path, &[("name", &file.name)]).body(bytes).timeout(ROUND_TIMEOUT);
        let cloud_id = match answered::<Sent>(request).await {
            Ok(sent) => Some(sent.id),
            // Too big, or the task has no room for it: again won't help
            Err((400 | 413, error)) => {
                tracing::warn!("file {} isn't on Cloud: {error}", file.id);
                None
            }
            Err((status, error)) => return Err(format!("{error} ({status})")),
        };
        in_db(&state.db, move |conn| todo_cloud::file_sent(conn, &file.id, cloud_id.as_deref())).await?;
    }
    Ok(())
}

// --- requests -------------------------------------------------------------------------------

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            // The key goes to this Cloud and nowhere else
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_default()
    })
}

/// A status (0: none came) and what was said.
type Refused = (u16, String);

async fn answered<T: DeserializeOwned>(request: reqwest::RequestBuilder) -> Result<T, Refused> {
    // Never the error itself: it names the address, with what was asked
    let response = request.send().await.map_err(|e| (0, if e.is_timeout() { "Cloud took too long" } else { "Cloud can't be reached" }.to_string()))?;
    let status = response.status();
    if status.is_success() {
        return response.json().await.map_err(|_| (status.as_u16(), "Cloud's answer can't be read".to_string()));
    }
    let said: Value = response.json().await.unwrap_or_default();
    let said = said["error"].as_str().map(|s| s.chars().take(200).collect()).unwrap_or_else(|| "Cloud refused".to_string());
    Err((status.as_u16(), said))
}

impl Sync {
    fn build(&self, method: Method, path: &str, query: &[(&str, &str)]) -> reqwest::RequestBuilder {
        let mut url = self.url.clone();
        if let Ok(mut segments) = url.path_segments_mut() {
            segments.pop_if_empty().extend(path.split('/'));
        }
        client().request(method, url).query(query).bearer_auth(&self.key).header("x-offdesk-hub", &self.hub)
    }

    async fn request<T: DeserializeOwned>(&self, method: Method, path: &str, query: &[(&str, &str)], body: Option<&Value>, timeout: Duration) -> Result<T, Refused> {
        let mut request = self.build(method, path, query).timeout(timeout);
        if let Some(body) = body {
            request = request.json(body);
        }
        answered(request).await
    }
}

// --- for the hub's own API ------------------------------------------------------------------

/// Whether this person's to-dos are kept the same with their Cloud right now. Not before a
/// round went through: until then the apps still send them.
pub fn is_syncing(user_id: &str) -> bool {
    of(user_id).is_some_and(|sync| sync.works.load(Ordering::SeqCst) && !sync.old.load(Ordering::SeqCst))
}

/// Runs a round and waits for it, though not long. What was written before is there then,
/// with its number on Cloud.
pub async fn now(user_id: &str) {
    let Some(sync) = of(user_id).filter(|sync| !sync.old.load(Ordering::SeqCst)) else { return };
    let mut done = sync.done.subscribe();
    let mine = sync.asked.fetch_add(1, Ordering::SeqCst) + 1;
    sync.nudge.notify_one();
    let _ = tokio::time::timeout(ASK_TIMEOUT, done.wait_for(|n| *n >= mine)).await;
}

/// An open task on one of the person's lists there.
#[derive(Debug, Clone, Deserialize, serde::Serialize)]
pub struct Alike {
    pub id: String,
    #[serde(rename = "ref")]
    pub task_ref: String,
    pub title: String,
    pub status: String,
    /// The team whose list it's on; none is their own.
    #[serde(default)]
    pub list: Option<String>,
}

/// Open tasks there that may say the same. None when Cloud can't say.
pub async fn alike(user_id: &str, title: &str) -> Vec<Alike> {
    #[derive(Deserialize)]
    struct Found {
        tasks: Vec<Alike>,
    }
    let Some(sync) = of(user_id) else { return Vec::new() };
    let found: Result<Found, _> = sync.request(Method::GET, "tasks/alike", &[("title", title)], None, ASK_TIMEOUT).await;
    found.map(|f| f.tasks).unwrap_or_default()
}

/// A task there by its number or id.
pub async fn task(user_id: &str, name: &str) -> Result<CloudTask, (StatusCode, String)> {
    let sync = of(user_id).ok_or((StatusCode::NOT_FOUND, "task not found".to_string()))?;
    sync.request(Method::GET, "tasks", &[("task", name)], None, ASK_TIMEOUT)
        .await
        .map_err(|(status, error)| match status {
            404 => (StatusCode::NOT_FOUND, "task not found".into()),
            409 => (StatusCode::CONFLICT, error),
            _ => (StatusCode::BAD_GATEWAY, error),
        })
}

/// What was said on a task there, by anyone. `None` when Cloud can't say.
pub async fn comments(user_id: &str, todo_id: &str, task_id: &str) -> Option<Vec<ItemCommentInfo>> {
    #[derive(Deserialize)]
    struct Said {
        id: String,
        body: String,
        author: String,
        via: String,
        created_at: i64,
    }
    #[derive(Deserialize)]
    struct All {
        comments: Vec<Said>,
    }
    let sync = of(user_id)?;
    let all: All = sync.request(Method::GET, &format!("tasks/{task_id}/comments"), &[], None, ASK_TIMEOUT).await.ok()?;
    let shown = |c: Said| ItemCommentInfo {
        id: c.id,
        target_kind: "todo".into(),
        target_id: todo_id.to_string(),
        body: c.body,
        author_name: c.author,
        via: c.via,
        created_at: c.created_at,
    };
    Some(all.comments.into_iter().map(shown).collect())
}

#[cfg(test)]
mod tests {
    use axum::extract::State as Shared;
    use axum::http::HeaderMap;
    use axum::routing::{get, post};
    use axum::{Json, Router};
    use offdesk_protocol::TokenAccess;

    use super::*;
    use crate::attach_router::HubRouter;
    use crate::machine_manager::MachineManager;

    #[test]
    fn requests_go_next_to_the_socket() {
        let url = |bridge: &str| http_url(bridge).map(|u| u.to_string());
        assert_eq!(url("wss://app.offdesk.so/api/bridge").as_deref(), Some("https://app.offdesk.so/api/bridge/"));
        assert_eq!(url("ws://127.0.0.1:9/api/bridge?x=1").as_deref(), Some("http://127.0.0.1:9/api/bridge/"));
        assert_eq!(url("https://app.offdesk.so/api/bridge"), None);
    }

    #[test]
    fn a_cloud_from_before_this_is_left_alone() {
        assert!(is_too_old(404, "not_found") && is_too_old(403, "origin_mismatch"));
        assert!(!is_too_old(403, "You're not a member of that list") && !is_too_old(0, "Cloud can't be reached"));
    }

    /// A Cloud that has the tasks it's sent, and a list of its own.
    #[derive(Clone, Default)]
    struct Fake {
        heard: Arc<Mutex<Vec<Value>>>,
        tasks: Arc<Mutex<Vec<Value>>>,
    }

    async fn todos(Shared(fake): Shared<Fake>, headers: HeaderMap, Json(body): Json<Value>) -> Json<Value> {
        assert_eq!((headers["authorization"].to_str().unwrap(), headers["x-offdesk-hub"].to_str().unwrap()), ("Bearer obk_test", "hub-1"));
        let mut tasks = fake.tasks.lock().unwrap();
        let mut results = Vec::new();
        for change in body["changes"].as_array().unwrap() {
            if let Some(new) = change.get("new") {
                let number = format!("ADA-{}", tasks.len() + 1);
                tasks.push(json!({ "id": change["id"], "ref": number, "title": new["title"], "status": new["status"] }));
            }
            results.push(json!({ "id": change["id"], "task": tasks.iter().find(|t| t["id"] == change["id"]) }));
        }
        fake.heard.lock().unwrap().push(body);
        Json(json!({ "account": "ada", "lists": [{ "id": null, "key": "ADA", "name": "Personal" }], "results": results, "tasks": *tasks, "gone": [], "cursor": "c", "more": false }))
    }

    async fn cloud() -> (Fake, String) {
        let fake = Fake::default();
        let app = Router::new()
            .route("/bridge/todos", post(todos))
            .route("/bridge/tasks/alike", get(|| async { Json(json!({ "tasks": [{ "id": "t", "ref": "APP-1", "title": "Like it", "status": "not-started", "list": "App" }] })) }))
            .with_state(fake.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/bridge", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (fake, url)
    }

    #[tokio::test]
    async fn the_lists_are_kept_the_same_while_connected() {
        let user = "todo-sync-user";
        let path = std::env::temp_dir().join(format!("offdesk-todos-{}.db", uuid::Uuid::new_v4()));
        let pool = crate::db::create_pool(&path.to_string_lossy()).unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
            crate::db::users::create_user(&conn, user, "test", user, user, None, "admin").unwrap();
        }
        let state = AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool.clone(),
            jwt_secret: "test-secret".to_string(),
            base_url: "http://localhost:4317".to_string(),
            dev_mode: false,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        };
        let (fake, url) = cloud().await;
        let mut bridge = Integration {
            id: "bridge-todos".into(),
            user_id: user.into(),
            kind: "bridge".into(),
            name: "cloud".into(),
            url,
            secret: "obk_test".into(),
            events: vec![],
            access: TokenAccess { scopes: vec![TokenScope::RunsMessage], content: ContentLevel::Requests, ..Default::default() },
            enabled: true,
            created_at: 0,
            last_delivery_at: None,
            last_error: None,
            pairing_code: None,
        };
        // Not what the person didn't allow, nor to another server
        assert!(start(&state, &bridge, "hub-1").is_none());
        bridge.access.content = ContentLevel::Notes;
        let elsewhere = Integration { url: "wss://example.com/bridge".into(), ..bridge.clone() };
        assert!(start(&state, &elsewhere, "hub-1").is_none());
        assert!(!is_syncing(user) && alike(user, "x").await.is_empty());

        let running = start(&state, &bridge, "hub-1").unwrap();
        let titled = |title: &str| {
            let conn = pool.get().unwrap();
            let filter = crate::db::todos::TodoListFilter::default();
            crate::db::todos::list_todos(&conn, user, &filter).unwrap().into_iter().find(|t| t.title == title)
        };
        let new = |title: &'static str| {
            let conn = pool.get().unwrap();
            conn.execute("INSERT INTO todos (id, user_id, title, created_at, updated_at, ref_seq) VALUES (?1, ?2, ?1, ?3, ?3, 5)", rusqlite::params![title, user, now_ms()]).unwrap();
        };
        // Waited for, it has its number there at once
        new("made-here-1");
        now(user).await;
        assert!(is_syncing(user));
        assert_eq!(titled("made-here-1").unwrap().task_ref.as_deref(), Some("ADA-1"));
        assert_eq!(alike(user, "x").await[0].task_ref, "APP-1");

        // By itself, when something changes on either side
        let eventually = |title: &'static str, number: &'static str| async move {
            for _ in 0..100 {
                if titled(title).is_some_and(|t| t.task_ref.as_deref() == Some(number)) {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            panic!("{title} never got to be {number}");
        };
        new("made-here-2");
        super::super::wake();
        eventually("made-here-2", "ADA-2").await;
        fake.tasks.lock().unwrap().push(json!({ "id": "made-there-1", "ref": "ADA-3", "title": "From the phone", "status": "not-started" }));
        changed_there(user);
        eventually("From the phone", "ADA-3").await;
        // And then it's quiet: what came down isn't news to send
        tokio::time::sleep(Duration::from_millis(400)).await;
        let heard = fake.heard.lock().unwrap().len();
        super::super::wake();
        tokio::time::sleep(Duration::from_millis(400)).await;
        assert_eq!(fake.heard.lock().unwrap().len(), heard);

        drop(running);
        assert!(!is_syncing(user));
        std::fs::remove_file(&path).ok();
    }
}
