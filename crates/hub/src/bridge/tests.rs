use std::sync::Arc;
use std::time::Duration;

use futures::{SinkExt, StreamExt};
use offdesk_protocol::{AgentRequestKind, AgentRunInfo, AgentRunStatus, ContentLevel, RunAgent, TokenAccess, TokenScope};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::{handshake::server::{Request, Response}, Message};

use super::*;
use crate::attach_router::HubRouter;
use crate::machine_manager::MachineManager;

type Server = tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>;

/// A bridge server on localhost: each connection comes out with its request headers.
async fn server() -> (String, tokio::sync::mpsc::UnboundedReceiver<(Vec<(String, String)>, Server)>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/bridge", listener.local_addr().unwrap());
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let headers = Arc::new(std::sync::Mutex::new(Vec::new()));
            let seen = headers.clone();
            let callback = move |request: &Request, response: Response| {
                *seen.lock().unwrap() = request
                    .headers()
                    .iter()
                    .map(|(k, v)| (k.to_string(), v.to_str().unwrap_or_default().to_string()))
                    .collect();
                Ok(response)
            };
            if let Ok(ws) = tokio_tungstenite::accept_hdr_async(stream, callback).await {
                let headers = headers.lock().unwrap().clone();
                let _ = tx.send((headers, ws));
            }
        }
    });
    (url, rx)
}

async fn next(ws: &mut Server) -> Value {
    loop {
        let message = tokio::time::timeout(Duration::from_secs(5), ws.next())
            .await
            .expect("a message from the hub")
            .expect("open")
            .expect("readable");
        if let Message::Text(text) = message {
            let value: Value = serde_json::from_str(&text).unwrap();
            // Pings, and the shared Bots (sent on connecting and whenever any share
            // changes, also from other tests: the version is the process's)
            if !["ping", "shares", "bots"].iter().any(|kind| value["type"] == *kind) {
                return value;
            }
        }
    }
}

fn header<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
}

fn run(id: &str, status: AgentRunStatus) -> AgentRunInfo {
    serde_json::from_value(json!({
        "id": id, "machine_id": "machine-a", "agent": "claude", "cwd": "/w",
        "status": status.as_str(), "started_at_ms": 1, "updated_at_ms": 1,
    }))
    .unwrap()
}

fn webhooks_on_run(pool: &db::DbPool, run: &AgentRunInfo) {
    crate::webhooks::on_run(&pool.get().unwrap(), "user-a", run).unwrap();
}

#[tokio::test]
async fn a_bridge_pairs_resumes_refuses_and_hangs_up_when_revoked() {
    let path = std::env::temp_dir().join(format!("offdesk-bridge-{}.db", uuid::Uuid::new_v4()));
    let pool = db::create_pool(&path.to_string_lossy()).unwrap();
    {
        let conn = pool.get().unwrap();
        db::init_db(&conn).unwrap();
        db::users::create_user(&conn, "user-a", "test", "user-a", "user-a", None, "admin").unwrap();
        db::machines::ensure_machine_for_user(&conn, "machine-a", "user-a", "studio", Some("linux"), Some("/tmp")).unwrap();
        let waiting = db::agent_runs::insert(&conn, "machine-a", "t1", RunAgent::Claude, "/w", AgentRunStatus::Working).unwrap();
        db::agent_runs::insert_request(&conn, &waiting.id, AgentRequestKind::Question, Some("Which plan?"), &[], "hooks").unwrap();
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
    let (url, mut connections) = server().await;
    let bridge = Integration {
        id: "bridge-1".into(),
        user_id: "user-a".into(),
        kind: "bridge".into(),
        name: "phone".into(),
        url,
        secret: new_key(),
        events: vec![],
        access: TokenAccess { scopes: vec![TokenScope::RunsRead], content: ContentLevel::Requests, ..Default::default() },
        enabled: true,
        created_at: 0,
        last_delivery_at: None,
        last_error: None,
        pairing_code: Some("PAIR-1234".into()),
    };
    integrations::insert(&pool.get().unwrap(), &bridge).unwrap();
    start(state.clone());

    // Pairing: the key and the one-time code, then hello and what it may see
    let (headers, mut ws) = tokio::time::timeout(Duration::from_secs(5), connections.recv()).await.unwrap().unwrap();
    assert_eq!(header(&headers, "authorization"), Some(format!("Bearer {}", bridge.secret).as_str()));
    assert_eq!(header(&headers, "x-offdesk-pairing-code"), Some("PAIR-1234"));
    assert_eq!(header(&headers, "x-offdesk-bridge-protocol"), Some("1"));
    let hello = next(&mut ws).await;
    assert_eq!((hello["type"].as_str(), hello["protocol"].as_u64()), (Some("hello"), Some(1)));
    assert_eq!(hello["access"]["scopes"], json!(["runs:read"]));
    let snapshot = next(&mut ws).await;
    assert_eq!(snapshot["type"], "snapshot");
    assert_eq!(snapshot["machines"][0]["name"], "studio");
    assert!(snapshot["machines"][0].get("agents").is_none(), "not known while it's offline");
    let waiting = snapshot["runs"][0].clone();
    assert_eq!(waiting["request"]["prompt"], "Which plan?", "content level requests");
    assert!(status("bridge-1").unwrap().connected);

    // Events as runs change, each acknowledged
    webhooks_on_run(&pool, &run("run-new", AgentRunStatus::Working));
    let event = next(&mut ws).await;
    assert_eq!((event["type"].as_str(), event["event"]["type"].as_str()), (Some("event"), Some("run.started")));
    let first_seq = event["seq"].as_i64().unwrap();
    ws.send(Message::Text(json!({ "type": "ack", "seq": first_seq }).to_string().into())).await.unwrap();

    // The agents a machine found installed, so the server offers only those
    crate::webhooks::on_machine(&pool.get().unwrap(), "machine-a", true, Some(&[RunAgent::Claude, RunAgent::Antigravity])).unwrap();
    let event = next(&mut ws).await;
    assert_eq!(event["event"]["type"], "machine.online");
    assert_eq!(event["event"]["data"]["machine"], json!({ "id": "machine-a", "name": "studio", "online": true, "agents": ["claude", "antigravity"] }));
    ws.send(Message::Text(json!({ "type": "ack", "seq": event["seq"] }).to_string().into())).await.unwrap();
    crate::webhooks::on_machine(&pool.get().unwrap(), "machine-a", false, None).unwrap();
    let event = next(&mut ws).await;
    assert_eq!(event["event"]["data"]["machine"], json!({ "id": "machine-a", "name": "studio", "online": false }));
    ws.send(Message::Text(json!({ "type": "ack", "seq": event["seq"] }).to_string().into())).await.unwrap();

    // A command beyond its scopes: refused, recorded, and the same answer again on a repeat
    let request_id = waiting["request"]["id"].as_str().unwrap().to_string();
    let answer = json!({ "type": "answer", "command_id": "cmd-1", "run_id": waiting["id"], "request_id": request_id, "text": "Pro" });
    for _ in 0..2 {
        ws.send(Message::Text(answer.to_string().into())).await.unwrap();
        let result = next(&mut ws).await;
        assert_eq!((result["type"].as_str(), result["command_id"].as_str(), result["ok"].as_bool()), (Some("result"), Some("cmd-1"), Some(false)));
        assert_eq!(result["status"], 403);
    }
    let audit = db::tokens::list_audit(&pool.get().unwrap(), "user-a", Some("bridge-1"), 10).unwrap();
    assert_eq!(audit.len(), 1, "a repeated command isn't carried out twice");
    assert_eq!((audit[0].token_name.as_str(), audit[0].action.as_str()), ("bridge:phone", "answer"));
    // Something it can't read gets an answer too
    ws.send(Message::Text(json!({ "type": "start", "command_id": "cmd-2" }).to_string().into())).await.unwrap();
    assert_eq!(next(&mut ws).await["status"], 400);
    // A message needs runs:message, the conversation its content level
    let message = json!({ "type": "message", "command_id": "cmd-3", "run_id": waiting["id"], "text": "Go on" });
    ws.send(Message::Text(message.to_string().into()))
        .await
        .unwrap();
    let result = next(&mut ws).await;
    assert_eq!(
        (result["command_id"].as_str(), result["status"].as_u64()),
        (Some("cmd-3"), Some(403))
    );
    assert_eq!(
        result["error"],
        "This bridge can't send messages; it needs runs:message"
    );
    let messages = json!({ "type": "messages", "command_id": "cmd-4", "run_id": waiting["id"] });
    ws.send(Message::Text(messages.to_string().into()))
        .await
        .unwrap();
    let result = next(&mut ws).await;
    assert_eq!(
        (
            result["type"].as_str(),
            result["command_id"].as_str(),
            result["status"].as_u64()
        ),
        (Some("result"), Some("cmd-4"), Some(403))
    );
    assert!(
        integrations::command_result(&pool.get().unwrap(), "bridge-1", "cmd-4")
            .unwrap()
            .is_none(),
        "a read isn't kept for repeats"
    );
    // The person's own sessions need the conversation level as well
    let sessions = json!({ "type": "sessions", "command_id": "cmd-5" });
    ws.send(Message::Text(sessions.to_string().into()))
        .await
        .unwrap();
    let result = next(&mut ws).await;
    assert_eq!(
        (result["command_id"].as_str(), result["status"].as_u64()),
        (Some("cmd-5"), Some(403))
    );
    let one = json!({ "type": "session_messages", "command_id": "cmd-6", "machine_id": "machine-a", "agent": "claude", "session_id": "abc" });
    ws.send(Message::Text(one.to_string().into()))
        .await
        .unwrap();
    let result = next(&mut ws).await;
    assert_eq!(
        (result["command_id"].as_str(), result["status"].as_u64()),
        (Some("cmd-6"), Some(403))
    );

    // The server goes away; what happens meanwhile waits for it
    drop(ws);
    tokio::time::sleep(Duration::from_millis(300)).await;
    webhooks_on_run(&pool, &run("run-new", AgentRunStatus::Idle));
    let mut ended = run("run-new", AgentRunStatus::Done);
    ended.ended_at_ms = Some(9);
    webhooks_on_run(&pool, &ended);
    let (headers, mut ws) = tokio::time::timeout(Duration::from_secs(10), connections.recv()).await.unwrap().unwrap();
    assert_eq!(header(&headers, "x-offdesk-pairing-code"), None, "paired: the key alone now");
    assert_eq!(next(&mut ws).await["type"], "hello");
    assert_eq!(next(&mut ws).await["type"], "snapshot");
    let (a, b) = (next(&mut ws).await, next(&mut ws).await);
    assert_eq!(
        (a["event"]["type"].as_str(), b["event"]["type"].as_str()),
        (Some("run.status"), Some("run.ended")),
        "only what it hadn't acknowledged, in order"
    );
    assert!(a["seq"].as_i64().unwrap() > first_seq && b["seq"].as_i64() > a["seq"].as_i64());
    ws.send(Message::Text(json!({ "type": "ack", "seq": b["seq"] }).to_string().into())).await.unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(integrations::unacked(&pool.get().unwrap(), "bridge-1", 0, 10).unwrap().is_empty());

    // Revoked: the hub hangs up at once
    integrations::delete(&pool.get().unwrap(), "bridge-1", "user-a").unwrap();
    sync("bridge-1");
    let closed = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            match ws.next().await {
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                Some(Ok(_)) => {}
            }
        }
    })
    .await;
    assert!(closed.is_ok(), "the connection closed when the bridge was removed");
    assert_eq!(status("bridge-1"), None);
    let _ = std::fs::remove_file(&path);
}

#[test]
fn bridge_urls_are_wss_or_this_machine() {
    let allowed = |url: &str| url_allowed(&reqwest::Url::parse(url).unwrap());
    assert!(allowed("wss://bridge.example/hub"));
    assert!(allowed("ws://127.0.0.1:8790/"));
    assert!(allowed("ws://localhost:8790/"));
    assert!(!allowed("ws://bridge.example/hub"));
    assert!(!allowed("https://bridge.example/hub"));
    assert!(new_key().starts_with("obk_") && new_key() != new_key());
    assert!(backoff(0) >= Duration::from_millis(750) && backoff(20) <= Duration::from_secs(75));
}

/// A hub with one person, machine-a, an open run and an ended one.
fn upload_state() -> (AppState, std::path::PathBuf, String, String) {
    let path = std::env::temp_dir().join(format!("offdesk-bridge-{}.db", uuid::Uuid::new_v4()));
    let pool = db::create_pool(&path.to_string_lossy()).unwrap();
    let (open, ended) = {
        let conn = pool.get().unwrap();
        db::init_db(&conn).unwrap();
        db::users::create_user(&conn, "user-a", "test", "user-a", "user-a", None, "admin").unwrap();
        db::machines::ensure_machine_for_user(&conn, "machine-a", "user-a", "studio", Some("linux"), Some("/tmp")).unwrap();
        let open = db::agent_runs::insert(&conn, "machine-a", "t1", RunAgent::Claude, "/w", AgentRunStatus::Working).unwrap();
        let ended = db::agent_runs::insert(&conn, "machine-a", "t2", RunAgent::Claude, "/w", AgentRunStatus::Working).unwrap();
        db::agent_runs::set_status(&conn, &ended.id, AgentRunStatus::Done).unwrap();
        (open.id, ended.id)
    };
    let state = AppState {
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
    };
    (state, path, open, ended)
}

fn upload_bridge(id: &str, scopes: Vec<TokenScope>) -> Integration {
    Integration {
        id: id.into(),
        user_id: "user-a".into(),
        kind: "bridge".into(),
        name: id.into(),
        url: "ws://127.0.0.1:1/".into(),
        secret: new_key(),
        events: vec![],
        access: TokenAccess { scopes, content: ContentLevel::Requests, ..Default::default() },
        enabled: false,
        created_at: 0,
        last_delivery_at: None,
        last_error: None,
        pairing_code: None,
    }
}

async fn send(state: &AppState, bridge: &Integration, command: Value) -> Value {
    handle(state, bridge, &items::Outgoing::default(), &task_refs::Asking::default(), &mentions::Taken::default(), &command.to_string()).await.expect("a result")
}

#[tokio::test]
async fn a_bridge_saves_files_for_a_run_on_its_machine() {
    use base64::Engine;
    use offdesk_protocol::{FsOp, FsOpErrorCode, HubToMachine, MachineInfo, MachineToHub, OnConflict};
    let (state, path, open, ended) = upload_state();
    let reader = upload_bridge("bridge-r", vec![TokenScope::RunsRead]);
    let bridge = upload_bridge("bridge-m", vec![TokenScope::RunsRead, TokenScope::RunsMessage]);
    let other = upload_bridge("bridge-o", vec![TokenScope::RunsRead, TokenScope::RunsMessage]);
    for b in [&reader, &bridge, &other] {
        integrations::insert(&state.db.get().unwrap(), b).unwrap();
    }
    let begin = |command_id: &str, run_id: &str, name: &str, size: u64| {
        json!({ "type": "upload_begin", "command_id": command_id, "run_id": run_id, "name": name, "size": size })
    };

    // Refusals: scope, unknown run, ended run, too big, machine offline
    let result = send(&state, &reader, begin("c1", &open, "a.png", 3)).await;
    assert_eq!((result["type"].as_str(), result["command_id"].as_str(), result["status"].as_u64()), (Some("result"), Some("c1"), Some(403)));
    assert_eq!(result["error"], "This bridge can't attach files; it needs runs:message");
    assert_eq!(send(&state, &bridge, begin("c2", "nope", "a.png", 3)).await["status"], 404);
    assert_eq!(send(&state, &bridge, begin("c3", &ended, "a.png", 3)).await["status"], 409);
    assert_eq!(send(&state, &bridge, begin("c4", &open, "a.png", 100 * 1024 * 1024 + 1)).await["status"], 413);
    let result = send(&state, &bridge, begin("c5", &open, "a.png", 3)).await;
    assert_eq!((result["status"].as_u64(), result["error"].as_str()), (Some(503), Some("The machine is offline")));

    // A node without file operations
    let info = |id: &str| MachineInfo { id: id.into(), name: "studio".into(), os: "linux".into(), home_dir: "/home/me".into(), production: false };
    let (_, _old) = state.manager.register_machine_with_capabilities(info("machine-a"), Some("user-a".into()), vec![]).await;
    let result = send(&state, &bridge, begin("c6", &open, "a.png", 3)).await;
    assert_eq!(result["status"], 503);
    assert!(result["error"].as_str().unwrap().starts_with("Update Offdesk on that machine"));

    // A node that can: folders one level at a time ("exists" is fine), then the upload
    let (_, mut commands) = state
        .manager
        .register_machine_with_capabilities(info("machine-a"), Some("user-a".into()), vec![offdesk_protocol::FS_OPS_CAPABILITY.into()])
        .await;
    let dir = format!("~/.offdesk/attachments/{open}");
    let saved = format!("/home/me/.offdesk/attachments/{open}/passwd");
    let made = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let machine_side = {
        let (manager, dir, saved, made) = (state.manager.clone(), dir.clone(), saved.clone(), made.clone());
        tokio::spawn(async move {
            let mut received = 0u64;
            while let Some(command) = commands.recv().await {
                let reply = match command {
                    HubToMachine::FsOp { request_id, op: FsOp::Mkdir { path } } => {
                        let first = {
                            let mut made = made.lock().unwrap();
                            made.push(path.clone());
                            made.len() == 1
                        };
                        if first {
                            MachineToHub::FsOpError { request_id, code: FsOpErrorCode::Exists, message: "exists".into(), path: Some(path) }
                        } else {
                            MachineToHub::FsOpResult { request_id, paths: vec![path] }
                        }
                    }
                    HubToMachine::FsUploadBegin { request_id, dest_dir, filename, size, on_conflict, chunk_bytes, .. } => {
                        assert_eq!((dest_dir.as_str(), filename.as_str(), size, on_conflict, chunk_bytes), (dir.as_str(), "passwd", 5, OnConflict::KeepBoth, None));
                        MachineToHub::FsUploadAck { request_id, received: 0, parallel: false }
                    }
                    HubToMachine::FsUploadChunk { request_id, data, .. } => {
                        received += base64::engine::general_purpose::STANDARD.decode(data).unwrap().len() as u64;
                        MachineToHub::FsUploadAck { request_id, received, parallel: false }
                    }
                    HubToMachine::FsUploadEnd { request_id, .. } => {
                        MachineToHub::FsUploadDone { request_id, path: saved.clone(), size: received }
                    }
                    HubToMachine::FsUploadAbort { .. } => continue,
                    other => panic!("unexpected {other:?}"),
                };
                manager.handle_machine_message("machine-a", reply).await;
            }
        })
    };
    let result = send(&state, &bridge, begin("c7", &open, "../../etc/passwd", 5)).await;
    assert_eq!((result["ok"].as_bool(), result["chunk_bytes"].as_u64()), (Some(true), Some(1024 * 1024)));
    let upload_id = result["upload_id"].as_str().unwrap().to_string();
    let chunk = |command_id: &str, index: u32, bytes: &[u8]| {
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        json!({ "type": "upload_chunk", "command_id": command_id, "upload_id": upload_id, "index": index, "data": data })
    };
    // Only the bridge that began it goes on
    assert_eq!(send(&state, &other, chunk("o1", 0, b"abc")).await["status"], 404);
    let result = send(&state, &bridge, chunk("c8", 0, b"abc")).await;
    assert_eq!((result["ok"].as_bool(), result["received"].as_u64()), (Some(true), Some(3)));
    // A repeat gets the same result, not a second write
    assert_eq!(send(&state, &bridge, chunk("c8", 0, b"abc")).await["received"], 3);
    let kept = integrations::command_result(&state.db.get().unwrap(), "bridge-m", "c8").unwrap().unwrap();
    assert!(!kept.contains("YWJj"), "a chunk's data isn't kept");
    assert_eq!(send(&state, &bridge, chunk("c9", 1, b"de")).await["received"], 5);
    let end = |command_id: &str| json!({ "type": "upload_end", "command_id": command_id, "upload_id": upload_id });
    assert_eq!(send(&state, &other, end("o2")).await["status"], 404);
    let result = send(&state, &bridge, end("c10")).await;
    assert_eq!((result["ok"].as_bool(), result["path"].as_str(), result["size"].as_u64()), (Some(true), Some(saved.as_str()), Some(5)));
    // Done: the upload is gone
    assert_eq!(send(&state, &bridge, end("c11")).await["status"], 404);
    assert_eq!(*made.lock().unwrap(), ["~/.offdesk".to_string(), "~/.offdesk/attachments".into(), dir.clone()]);

    let audit = db::tokens::list_audit(&state.db.get().unwrap(), "user-a", Some("bridge-m"), 20).unwrap();
    let actions: Vec<(&str, &str, &str)> = audit.iter().map(|a| (a.action.as_str(), a.target.as_str(), a.result.as_str())).collect();
    assert!(actions.contains(&("upload_end", saved.as_str(), "ok, 5 bytes")), "{actions:?}");
    assert!(actions.contains(&("upload", open.as_str(), "ok")), "{actions:?}");
    drop(state);
    machine_side.abort();
    let _ = machine_side.await;
    let _ = std::fs::remove_file(&path);
}

#[tokio::test]
async fn a_member_talks_to_a_shared_bot_only_within_the_share() {
    use offdesk_protocol::{FsOp, HubToMachine, MachineInfo, MachineToHub};
    let (state, _path, mine, _) = upload_state();
    // The bridge's own access is read-only: a member's commands go by the share instead
    let bridge = upload_bridge("bridge-s", vec![TokenScope::RunsRead]);
    {
        let conn = state.db.get().unwrap();
        integrations::insert(&conn, &bridge).unwrap();
        conn.execute(
            "INSERT INTO terminal_bots (id, user_id, space_id, terminal_id, machine_id, name, handle, role, engine, created_at, updated_at)
             VALUES ('bot-1', 'user-a', NULL, 't-bot', 'machine-a', '剪辑', 'editor', 'Cuts videos', 'claude', 1, 1)",
            [],
        )
        .unwrap();
        let key = db::vault::derive_vault_key(&state.jwt_secret);
        db::vault::create_secret(&conn, &key, db::vault::NewVaultSecret {
            user_id: "user-a", name: "SHOP_TOKEN", category: "api_key", project_group: "*",
            env_var: None, username: None, secret_value: "shpat_1", notes: None,
        })
        .unwrap();
    }
    let share = db::bot_shares::create(&state.db.get().unwrap(), "user-a", "bot-1", db::bot_shares::ShareInput {
        member_id: Some("cloud-dad".into()),
        member_name: Some("Dad".into()),
        tools: Some(vec!["Bash".into()]),
        mcp_servers: Some(serde_json::from_value(json!({ "shop": { "type": "http", "url": "https://x/mcp", "headers": { "Authorization": "Bearer {{vault:SHOP_TOKEN}}" } } })).unwrap()),
        ..Default::default()
    })
    .unwrap();
    let start = |command_id: &str, member: &str| json!({ "type": "member_start", "command_id": command_id, "share_id": share.id, "member_id": member, "prompt": "Cut the trip video" });

    // Someone else, or the right member while the computer is offline
    assert_eq!(send(&state, &bridge, start("s1", "cloud-mum")).await["status"], 404);
    assert_eq!(send(&state, &bridge, start("s2", "cloud-dad")).await["status"], 503);

    let caps = vec![
        offdesk_protocol::FS_OPS_CAPABILITY.into(),
        offdesk_protocol::AGENT_START_CAPABILITY.into(),
        offdesk_protocol::AGENT_START_DIRS_CAPABILITY.into(),
        offdesk_protocol::AGENT_SANDBOX_CAPABILITY.into(),
        offdesk_protocol::LOCAL_SESSIONS_CAPABILITY.into(),
    ];
    let info = MachineInfo { id: "machine-a".into(), name: "studio".into(), os: "macos".into(), home_dir: "/Users/me".into(), production: false };
    let (_, mut commands) = state.manager.register_machine_with_capabilities(info, Some("user-a".into()), caps).await;
    let seen = Arc::new(std::sync::Mutex::new((Vec::<String>::new(), None::<offdesk_protocol::AgentStart>, String::new())));
    {
        let (manager, seen) = (state.manager.clone(), seen.clone());
        tokio::spawn(async move {
            while let Some(command) = commands.recv().await {
                let reply = match command {
                    HubToMachine::FsOp { request_id, op: FsOp::Mkdir { path } } => {
                        seen.lock().unwrap().0.push(path.clone());
                        MachineToHub::FsOpResult { request_id, paths: vec![path] }
                    }
                    HubToMachine::CreateTerminal { request_id, cwd, agent_start, .. } => {
                        let mut seen = seen.lock().unwrap();
                        seen.1 = agent_start;
                        seen.2 = cwd.clone();
                        MachineToHub::TerminalCreated { request_id, terminal_id: "term-dad".into(), title: "t".into(), cwd, cols: 120, rows: 36 }
                    }
                    // What the computer kept of a conversation that is asleep
                    HubToMachine::LocalSessionTranscript { request_id, session_id, .. } => MachineToHub::AgentTranscriptResult {
                        request_id,
                        messages: vec![offdesk_protocol::AgentMessage {
                            id: "1:0".into(),
                            role: offdesk_protocol::AgentMessageRole::Agent,
                            text: format!("Cut, from {session_id}"),
                            at_ms: None,
                            tool_name: None,
                            questions: None,
                            plan: None,
                        }],
                        found: true,
                        usage: None,
                        reset: false,
                        has_earlier: None,
                        swarm_members: Vec::new(),
                        swarm_overview: None,
                    },
                    _ => continue,
                };
                manager.handle_machine_message("machine-a", reply).await;
            }
        });
    }
    let result = send(&state, &bridge, start("s3", "cloud-dad")).await;
    assert_eq!(result["ok"], true, "{result}");
    let run_id = result["run"]["id"].as_str().unwrap().to_string();
    {
        let seen = seen.lock().unwrap();
        assert_eq!(seen.2, "~/Offdesk/shared/editor/dad-cloud-da");
        assert!(seen.0.contains(&"~/Offdesk/shared/editor/dad-cloud-da/uploads".to_string()), "{:?}", seen.0);
        let agent_start = seen.1.clone().expect("an agent start");
        assert_eq!(agent_start.permission_mode, Some(offdesk_protocol::AgentPermissionMode::AcceptEdits));
        assert_eq!(agent_start.allowed_dirs, Some(vec!["~/Offdesk/shared/editor/dad-cloud-da".to_string()]));
        let sandbox = agent_start.sandbox.expect("locked down");
        assert_eq!(sandbox.tools, vec!["Bash"]);
        assert_eq!(sandbox.mcp_servers["shop"]["headers"]["Authorization"], "Bearer shpat_1");
        assert!(sandbox.instructions.unwrap().contains("Dad"));
    }
    // The secret never went back to Cloud, nor into the share as listed
    assert!(!result.to_string().contains("shpat_1"));
    assert!(!json!(crate::shared_bots::shares_for_bridge(&state, "user-a")).to_string().contains("shpat"));

    // Only their own conversation: not the person's own runs, not as someone else
    let message = |command_id: &str, member: &str, run: &str| json!({ "type": "member_message", "command_id": command_id, "share_id": share.id, "member_id": member, "run_id": run, "text": "Shorter please" });
    assert_eq!(send(&state, &bridge, message("m1", "cloud-dad", &mine)).await["status"], 404);
    assert_eq!(send(&state, &bridge, message("m2", "cloud-mum", &run_id)).await["status"], 404);
    let read = json!({ "type": "member_messages", "command_id": "r1", "share_id": share.id, "member_id": "cloud-mum", "run_id": run_id });
    assert_eq!(send(&state, &bridge, read).await["status"], 404);

    // An earlier conversation of theirs that ended, as one does after sitting idle and being
    // put to sleep: what was said in it is still read, from the computer. One that left
    // nothing behind reads as empty.
    let (asleep, gone) = {
        let conn = state.db.get().unwrap();
        let ended = |terminal: &str, session: Option<&str>| {
            let run = db::agent_runs::insert(&conn, "machine-a", terminal, RunAgent::Claude, "/w", AgentRunStatus::Working).unwrap();
            db::terminal_sessions::insert(&conn, terminal, "machine-a", "t", "/w", 120, 36).unwrap();
            db::terminal_sessions::mark_hibernated_with_resume(&conn, terminal, 5, "/w", 120, 36, None, session).unwrap();
            db::agent_runs::set_status(&conn, &run.id, AgentRunStatus::Done).unwrap();
            conn.execute("UPDATE agent_runs SET share_id = ?1, member_id = 'cloud-dad' WHERE id = ?2", rusqlite::params![share.id, run.id]).unwrap();
            run.id
        };
        (ended("term-asleep", Some("sess-1")), ended("term-gone", None))
    };
    let read = |command_id: &str, run: &str| json!({ "type": "member_messages", "command_id": command_id, "share_id": share.id, "member_id": "cloud-dad", "run_id": run });
    let result = send(&state, &bridge, read("r2", &asleep)).await;
    assert_eq!(result["messages"][0]["text"], "Cut, from sess-1", "{result}");
    let result = send(&state, &bridge, read("r3", &gone)).await;
    assert_eq!((result["ok"].as_bool(), result["messages"].as_array().map(Vec::len)), (Some(true), Some(0)), "{result}");

    // Paused: nothing new starts
    db::bot_shares::update(&state.db.get().unwrap(), "user-a", &share.id, db::bot_shares::ShareInput {
        state: Some(db::bot_shares::ShareState::Paused),
        ..Default::default()
    })
    .unwrap();
    let result = send(&state, &bridge, start("s4", "cloud-dad")).await;
    assert_eq!((result["status"].as_u64(), result["error"].as_str()), (Some(403), Some("This Bot is paused for now")));
}

/// OFF-187: a Bot's item goes up as a task, once; what the person does to
/// its task comes back into the ledger, once, and to the Bot.
#[tokio::test]
async fn work_items_go_up_and_changes_come_back() {
    use crate::db::terminal_bots::{adopt_terminal, Actor, AdoptRequest};
    use crate::db::{bot_asks, bot_work_items as ledger, spaces};
    let (state, path, _, _) = upload_state();
    let conn = state.db.get().unwrap();
    spaces::create_space(&conn, "s1", "user-a", "App", None, None, None, 0).unwrap();
    db::terminal_sessions::insert(&conn, "t1", "machine-a", "t", "/tmp", 80, 24).unwrap();
    let adopt = AdoptRequest { terminal_id: "t1", name: "app", role: None, handle: None, space_id: Some("s1"), is_manager: false };
    let bot = Actor::Bot(adopt_terminal(&conn, "user-a", &adopt).unwrap().id);
    let new = ledger::NewItem { title: "Christmas pack", body: "", done_means: "", status: None };
    let item = ledger::create_item(&conn, "user-a", &bot, None, &new).unwrap();
    let options = vec!["+20%".to_string(), "Buy one get one".to_string()];
    let new = bot_asks::NewAsk { question: "How much?", options: &options, recommended: None, allow_free_text: true, item: Some(&item.id), terminal: Some("t1"), secret_spec: None };
    let ask = bot_asks::create_ask(&conn, "user-a", &bot, &new).unwrap().id;

    let mut bridge = upload_bridge("bridge-i", vec![TokenScope::RunsRead, TokenScope::RunsAnswer]);
    bridge.access.content = ContentLevel::Conversation;
    integrations::insert(&conn, &bridge).unwrap();
    let out = items::Outgoing::default();
    let mut elsewhere = bridge.clone();
    elsewhere.url = "wss://example.com/bridge".into();
    assert!(out.next(&state, &elsewhere).await.is_none(), "another server never gets them");
    let mut quiet = bridge.clone();
    quiet.access.content = ContentLevel::Requests;
    assert!(out.next(&state, &quiet).await.is_none(), "its content level doesn't cover notes");

    let sent = out.next(&state, &bridge).await.expect("the item");
    assert_eq!((sent["type"].as_str(), sent["items"][0]["number"].as_i64()), (Some("items"), Some(1)));
    assert_eq!(sent["items"][0]["events"][1]["ask"]["options"][1]["label"], "Buy one get one");
    assert!(out.next(&state, &bridge).await.is_none(), "one at a time");
    let ack = json!({ "type": "items_ack", "items": [{ "id": item.id, "seq": 2, "task_id": "task-1", "ref": "APP-1" }] });
    assert!(handle(&state, &bridge, &out, &task_refs::Asking::default(), &mentions::Taken::default(), &ack.to_string()).await.is_none());
    assert!(out.next(&state, &bridge).await.is_none(), "Cloud has it all");

    // Answered on the phone; a repeat of it does nothing
    let change = json!({ "type": "item_change", "change_id": 4, "item_id": item.id, "change": { "kind": "answer", "askId": ask, "option": 1, "text": null } });
    for _ in 0..2 {
        let reply = send(&state, &bridge, change.clone()).await;
        assert_eq!((reply["type"].as_str(), reply["change_id"].as_i64(), reply["ok"].as_bool()), (Some("item_change_ack"), Some(4), Some(true)), "{reply}");
    }
    let answered = bot_asks::find_ask(&conn, "user-a", &ask).unwrap().unwrap();
    assert_eq!((answered.status.as_str(), answered.answer_text.as_deref()), ("answered", Some("Buy one get one")));

    // A status needs runs:message; then it's written as Cloud's, and the Bot is told
    let done = |id: i64| json!({ "type": "item_change", "change_id": id, "item_id": item.id, "change": { "kind": "status", "status": "done", "byOwner": true } });
    assert_eq!(send(&state, &bridge, done(5)).await["ok"], false);
    bridge.access.scopes.push(TokenScope::RunsMessage);
    assert_eq!(send(&state, &bridge, done(6)).await["ok"], true);
    let now = ledger::find_item(&conn, "user-a", &item.id).unwrap().unwrap();
    assert_eq!(now.status, "done");
    let events = ledger::list_events(&conn, &item.id).unwrap();
    let last = events.last().unwrap();
    assert_eq!((last.kind.as_str(), last.payload["via"].as_str()), ("status", Some("cloud")));
    let notices: i64 = conn
        .query_row("SELECT COUNT(*) FROM bot_messages WHERE item_id = ?1 AND kind = 'notice'", [&item.id], |r| r.get(0))
        .unwrap();
    assert_eq!(notices, 1);
    // A teammate reopening it is written down; nothing is typed to the Bot
    let reopen = json!({ "type": "item_change", "change_id": 7, "item_id": item.id, "change": { "kind": "status", "status": "in-progress" } });
    assert_eq!(send(&state, &bridge, reopen).await["ok"], true);
    assert_eq!(ledger::find_item(&conn, "user-a", &item.id).unwrap().unwrap().status, "working");
    let after: i64 = conn
        .query_row("SELECT COUNT(*) FROM bot_messages WHERE item_id = ?1 AND kind = 'notice'", [&item.id], |r| r.get(0))
        .unwrap();
    assert_eq!(after, 1);
    drop(conn);
    let _ = std::fs::remove_file(path);
}

#[tokio::test]
async fn a_mentioned_bot_takes_the_task_once_and_later_comments_join_its_conversation() {
    use crate::db::bot_messages::find_message;
    use crate::db::terminal_bots::{adopt_terminal, AdoptRequest};
    use offdesk_protocol::{HubToMachine, MachineInfo, MachineToHub, AGENT_START_CAPABILITY};
    let (state, path, _, _) = upload_state();
    let bot = {
        let conn = state.db.get().unwrap();
        db::terminal_sessions::insert(&conn, "t-bot", "machine-a", "t", "/work/app", 80, 24).unwrap();
        let adopt = AdoptRequest { terminal_id: "t-bot", name: "Odk", role: None, handle: None, space_id: None, is_manager: false };
        adopt_terminal(&conn, "user-a", &adopt).unwrap()
    };
    let mut bridge = upload_bridge("bridge-m", vec![TokenScope::RunsRead, TokenScope::RunsMessage]);
    integrations::insert(&state.db.get().unwrap(), &bridge).unwrap();
    let taken = mentions::Taken::default();
    let tell = async |bridge: &Integration, message: Value| handle(&state, bridge, &items::Outgoing::default(), &task_refs::Asking::default(), &taken, &message.to_string()).await;
    let mention = |id: &str, bot_id: &str, text: &str| {
        json!({ "type": "mention", "mention_id": id, "bot_id": bot_id, "comment": { "text": text, "files": 1 },
            "task": { "ref": "APP-7", "title": "Fix the cart", "description": "- [ ] totals" } })
    };

    // Only the Bots it may start, in its folders, and only on the hub's own Cloud
    let listed = |bridge: &Integration| mentions::bots_message(&state, bridge).map(|m| m["bots"].as_array().unwrap().len());
    assert_eq!(listed(&bridge), Some(0), "it can't start agents");
    assert_eq!(tell(&bridge, mention("m0", &bot.id, "@odk go")).await.unwrap()["ok"], false);
    bridge.access.scopes.push(TokenScope::RunsStart);
    bridge.access.dirs = Some(vec!["/elsewhere".into()]);
    assert_eq!(listed(&bridge), Some(0), "not in that folder");
    bridge.access.dirs = Some(vec!["/work".into()]);
    assert_eq!(listed(&bridge), Some(1));
    let mut elsewhere = bridge.clone();
    elsewhere.url = "wss://example.com/bridge".into();
    assert_eq!(listed(&elsewhere), None);
    assert_eq!(tell(&elsewhere, mention("m0", &bot.id, "@odk go")).await.unwrap()["ok"], false);
    assert_eq!(tell(&bridge, mention("m0", "gone", "@odk go")).await.unwrap()["ok"], false);

    // Its computer is off: nothing is taken, Cloud keeps it
    let first = mention("m1", &bot.id, "@odk go\nand add a test");
    assert!(tell(&bridge, first.clone()).await.is_none());
    assert!(find_message(&state.db.get().unwrap(), "user-a", "mention:m1").unwrap().is_none());

    let machine = MachineInfo { id: "machine-a".into(), name: "studio".into(), os: "linux".into(), home_dir: "/tmp".into(), production: false };
    let (_, mut commands) = state
        .manager
        .register_machine_with_capabilities(machine, Some("user-a".into()), vec![AGENT_START_CAPABILITY.into(), offdesk_protocol::AGENT_KEYS_CAPABILITY.into()])
        .await;
    let started = Arc::new(std::sync::Mutex::new(Vec::new()));
    let (manager, log) = (state.manager.clone(), started.clone());
    tokio::spawn(async move {
        while let Some(command) = commands.recv().await {
            if let HubToMachine::CreateTerminal { request_id, cwd, agent_start, .. } = command {
                // Slow enough for the next comment to come meanwhile
                tokio::time::sleep(Duration::from_millis(100)).await;
                let n = {
                    let mut log = log.lock().unwrap();
                    log.push(agent_start.unwrap());
                    log.len()
                };
                let created = MachineToHub::TerminalCreated { request_id, terminal_id: format!("chat-{n}"), title: "t".into(), cwd, cols: 120, rows: 36 };
                manager.handle_machine_message("machine-a", created).await;
            }
        }
    });
    let second = mention("m2", &bot.id, "@odk discounts too");
    assert!(tell(&bridge, first.clone()).await.is_none(), "on its way");
    assert!(tell(&bridge, first.clone()).await.is_none(), "a repeat meanwhile changes nothing");
    assert!(tell(&bridge, second.clone()).await.is_none());
    assert!(find_message(&state.db.get().unwrap(), "user-a", "mention:m2").unwrap().is_none(), "it waits for the first one's conversation");

    let mut acks = Vec::new();
    for _ in 0..50 {
        acks = mentions::settled(&state, &bridge, &taken);
        if !acks.is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let run = db::agent_runs::latest_for_terminal(&state.db.get().unwrap(), "chat-1").unwrap().unwrap();
    assert_eq!(acks, vec![json!({ "type": "mention_ack", "mention_id": "m1", "ok": true, "run_id": run.id })]);
    assert_eq!(run.external_ref.as_deref(), Some("APP-7"), "Cloud links the run to its task by it");
    {
        let started = started.lock().unwrap();
        let prompt = started[0].prompt.clone().unwrap();
        assert_eq!((started[0].bot, started[0].label.as_deref()), (true, Some("APP-7 Fix the cart")));
        for part in ["> @odk go\n> and add a test", "- [ ] totals", "offdesk run check", "offdesk run done"] {
            assert!(prompt.contains(part), "{part} in {prompt}");
        }
    }
    assert_eq!(tell(&bridge, first).await.unwrap()["ok"], true, "a repeat of one that's done says so again");

    // The next one goes where the task's work is
    assert!(tell(&bridge, second).await.is_none());
    tokio::time::sleep(Duration::from_millis(300)).await;
    let conn = state.db.get().unwrap();
    let msg = find_message(&conn, "user-a", "mention:m2").unwrap().unwrap();
    assert_eq!((msg.chat.as_deref(), msg.to_terminal_id.as_str()), (Some("chat-1"), "chat-1"));
    let line = db::bot_messages::delivery_text(&msg);
    assert!(line.contains("APP-7") && line.contains("discounts too"), "{line}");
    assert_eq!(started.lock().unwrap().len(), 1, "no second conversation");
    drop(conn);

    // It handed the task over and is still there: a comment goes on with it, on a run of the task
    let agent = MachineToHub::TerminalAgent { terminal_id: "chat-1".into(), agent: Some(offdesk_protocol::RunAgent::Claude) };
    state.manager.handle_machine_message("machine-a", agent).await;
    state.manager.deliver_due_bot_messages().await;
    assert_eq!(find_message(&state.db.get().unwrap(), "user-a", "mention:m2").unwrap().unwrap().delivery_status, "delivered");
    let done = offdesk_protocol::AgentSignal::Report { kind: offdesk_protocol::AgentReportKind::Finished, text: "Shipped".into(), link: None };
    let report = MachineToHub::AgentSignal { terminal_id: "chat-1".into(), agent: None, source: "report".into(), signal: done };
    state.manager.handle_machine_message("machine-a", report).await;
    let latest = || db::agent_runs::latest_for_terminal(&state.db.get().unwrap(), "chat-1").unwrap().unwrap();
    assert_eq!((latest().id, latest().ended_at.is_some()), (run.id.clone(), true));
    let third = mention("m3", &bot.id, "@odk one more thing");
    assert!(tell(&bridge, third.clone()).await.is_none());
    // Its delivery was tried within the gap after the last one
    tokio::time::sleep(Duration::from_millis(200)).await;
    state.manager.clear_delivery_slot("chat-1");
    state.manager.deliver_due_bot_messages().await;
    let again = latest();
    assert_eq!((again.external_ref.as_deref(), again.ended_at, again.id != run.id), (Some("APP-7"), None, true));
    let ack = tell(&bridge, third).await.unwrap();
    assert_eq!((&ack["ok"], &ack["run_id"]), (&json!(true), &json!(again.id)));
    assert_eq!(started.lock().unwrap().len(), 1, "still the one conversation");
    let _ = std::fs::remove_file(path);
}

#[tokio::test]
async fn numbers_without_a_task_id_are_asked_of_the_hubs_own_cloud_only() {
    let (state, path, open, _) = upload_state();
    let bridge = upload_bridge("bridge-a", vec![TokenScope::RunsRead]);
    let mut elsewhere = bridge.clone();
    elsewhere.url = "wss://example.com/bridge".into();
    let id_of = |run: &str| db::agent_runs::find(&state.db.get().unwrap(), run).unwrap().unwrap().task_id;
    let asking = task_refs::Asking::default();
    assert!(asking.next(&state, &bridge).await.is_none(), "nothing to ask");
    db::agent_runs::set_origin(&state.db.get().unwrap(), &open, None, Some("OLD-7")).unwrap();
    let answer = json!({ "type": "refs", "refs": [{ "ref": "OLD-7", "task_id": "task-7", "list_id": "list-1" }] }).to_string();
    let hear = async |from: &Integration, asking: &task_refs::Asking| {
        handle(&state, from, &items::Outgoing::default(), asking, &mentions::Taken::default(), &answer).await
    };
    assert!(asking.next(&state, &elsewhere).await.is_none(), "another server isn't told");
    assert!(hear(&bridge, &asking).await.is_none());
    assert_eq!(id_of(&open), None, "an answer nobody asked for");

    assert_eq!(asking.next(&state, &bridge).await, Some(json!({ "type": "resolve_refs", "refs": ["OLD-7"] })));
    assert!(asking.next(&state, &bridge).await.is_none(), "one at a time");
    hear(&elsewhere, &asking).await;
    assert_eq!(id_of(&open), None, "nor another server's word");
    hear(&bridge, &asking).await;
    assert_eq!(id_of(&open).as_deref(), Some("task-7"));
    assert!(asking.next(&state, &bridge).await.is_none(), "all placed");
    let _ = std::fs::remove_file(path);
}
