use axum::{
    extract::{
        ws::{Message, WebSocket},
        Query, State, WebSocketUpgrade,
    },
    response::Response,
};
use bytes::Bytes;
use futures::{SinkExt, StreamExt};
use offdesk_protocol::HubToMachine;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, oneshot, Semaphore};

use crate::attach_router::WsSender;
use crate::auth;
use crate::ws::{
    client_message_allowed, client_message_claims_control, upload_reply_value, ClientMessage,
    ATTACH_OUTPUT_QUEUE,
};
use crate::AppState;

const MAX_MUX_CHANNELS: usize = 64;
const MAX_COALESCE_CHUNKS: usize = 32;
const PING_INTERVAL: Duration = Duration::from_secs(25);

#[derive(Deserialize)]
#[serde(tag = "type")]
enum MuxClientMessage {
    #[serde(rename = "open")]
    Open {
        channel: u16,
        machine_id: String,
        terminal_id: String,
        #[serde(default)]
        compress: Option<String>,
    },
    #[serde(rename = "close")]
    Close { channel: u16 },
    #[serde(rename = "msg")]
    Msg {
        channel: u16,
        payload: ClientMessage,
    },
    #[serde(rename = "ping")]
    Ping {
        #[serde(default)]
        id: Option<String>,
    },
}

#[derive(Serialize)]
#[serde(tag = "type")]
enum MuxServerMessage {
    #[serde(rename = "opened")]
    Opened {
        channel: u16,
        #[serde(skip_serializing_if = "Option::is_none")]
        compression: Option<String>,
    },
    #[serde(rename = "closed")]
    Closed {
        channel: u16,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    #[serde(rename = "msg")]
    Msg {
        channel: u16,
        payload: serde_json::Value,
    },
    #[serde(rename = "pong")]
    Pong {
        #[serde(skip_serializing_if = "Option::is_none")]
        id: Option<String>,
    },
}

fn encode_mux_binary_frame(channel: u16, chunks: &[Bytes]) -> Bytes {
    let total: usize = chunks.iter().map(|c| c.len()).sum();
    let mut out = Vec::with_capacity(2 + total);
    out.extend_from_slice(&channel.to_be_bytes());
    for chunk in chunks {
        out.extend_from_slice(chunk);
    }
    Bytes::from(out)
}

fn mux_msg_frame(channel: u16, payload: serde_json::Value) -> String {
    serde_json::to_string(&MuxServerMessage::Msg { channel, payload }).unwrap()
}

fn mux_closed_frame(channel: u16, reason: Option<String>) -> String {
    serde_json::to_string(&MuxServerMessage::Closed { channel, reason }).unwrap()
}

enum MuxOutboundCmd {
    SendText(String),
    AddChannel {
        channel: u16,
        attach_id: String,
        rx: mpsc::Receiver<Bytes>,
        opened_frame: String,
        ack: oneshot::Sender<()>,
    },
    RemoveChannel {
        channel: u16,
        attach_id: String,
        closed_reason: Option<String>,
    },
}

struct OutboundChannel {
    channel: u16,
    attach_id: String,
    rx: mpsc::Receiver<Bytes>,
}

struct MuxChannel {
    attach_id: String,
    machine_id: String,
    terminal_id: String,
    composer_slots: Arc<Semaphore>,
}

/// Fair round-robin poll across all active channel receivers.
/// Returns `(index, first_item)` for the first ready channel starting at `*rr_cursor`,
/// advancing `*rr_cursor` past it so no single chatty channel can starve others.
async fn poll_next_channel(
    channels: &mut [OutboundChannel],
    rr_cursor: &mut usize,
) -> Option<(usize, Option<Bytes>)> {
    if channels.is_empty() {
        return std::future::pending().await;
    }
    std::future::poll_fn(|cx| {
        let len = channels.len();
        let start = *rr_cursor % len;
        for offset in 0..len {
            let idx = (start + offset) % len;
            match channels[idx].rx.poll_recv(cx) {
                std::task::Poll::Ready(item) => {
                    *rr_cursor = (idx + 1) % len;
                    return std::task::Poll::Ready(Some((idx, item)));
                }
                std::task::Poll::Pending => {}
            }
        }
        std::task::Poll::Pending
    })
    .await
}

pub async fn terminals_mux_ws_handler(
    ws: WebSocketUpgrade,
    Query(params): Query<HashMap<String, String>>,
    State(state): State<AppState>,
) -> Response {
    let token = params.get("token").map(|s| s.as_str());
    let user_id =
        token.and_then(|t| auth::verify_bearer_token(t, &state.db, &state.jwt_secret).ok());

    if user_id.is_none() && !state.dev_mode {
        return Response::builder()
            .status(401)
            .body(axum::body::Body::from("Unauthorized"))
            .unwrap();
    }

    let device_id = params.get("device_id").cloned().unwrap_or_default();
    ws.max_message_size(32 * 1024 * 1024)
        .max_frame_size(32 * 1024 * 1024)
        .on_upgrade(move |socket| handle_terminals_mux_ws(socket, device_id, user_id, state))
}

async fn handle_terminals_mux_ws(
    socket: WebSocket,
    device_id: String,
    user_id: Option<String>,
    state: AppState,
) {
    let (mut sender, mut receiver) = socket.split();
    let (cmd_tx, mut cmd_rx) = mpsc::channel::<MuxOutboundCmd>(256);
    let (closed_tx, mut closed_rx) = mpsc::unbounded_channel::<(u16, String)>();

    // Unified outbound task:
    // - Processes control commands (opened/closed/msg/add/remove) with priority so
    //   control frames and receipts are never starved by high-volume PTY output.
    // - Sends 25s server-side Ping frames to keep idle sockets alive across proxies.
    // - Drains active terminal channels in round-robin order, coalescing up to 32
    //   queued chunks per turn into a single `[u16 BE channel_id][bytes]` binary frame.
    let mut send_task = tokio::spawn(async move {
        let mut active: Vec<OutboundChannel> = Vec::new();
        let mut rr_cursor: usize = 0;
        let mut chunks: Vec<Bytes> = Vec::with_capacity(MAX_COALESCE_CHUNKS);
        let mut ping_interval = tokio::time::interval(PING_INTERVAL);
        ping_interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        ping_interval.tick().await;

        loop {
            tokio::select! {
                biased;
                cmd = cmd_rx.recv() => {
                    let Some(cmd) = cmd else { break; };
                    match cmd {
                        MuxOutboundCmd::SendText(text) => {
                            if sender.send(Message::Text(text.into())).await.is_err() {
                                break;
                            }
                        }
                        MuxOutboundCmd::AddChannel {
                            channel,
                            attach_id,
                            rx,
                            opened_frame,
                            ack,
                        } => {
                            if sender.send(Message::Text(opened_frame.into())).await.is_err() {
                                break;
                            }
                            active.push(OutboundChannel {
                                channel,
                                attach_id,
                                rx,
                            });
                            let _ = ack.send(());
                        }
                        MuxOutboundCmd::RemoveChannel {
                            channel,
                            attach_id,
                            closed_reason,
                        } => {
                            if let Some(pos) = active
                                .iter()
                                .position(|c| c.channel == channel && c.attach_id == attach_id)
                            {
                                active.remove(pos);
                                if active.is_empty() {
                                    rr_cursor = 0;
                                } else {
                                    rr_cursor %= active.len();
                                }
                                if let Some(reason) = closed_reason {
                                    let frame = mux_closed_frame(channel, Some(reason));
                                    if sender.send(Message::Text(frame.into())).await.is_err() {
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
                _ = ping_interval.tick() => {
                    if sender.send(Message::Ping(Bytes::new())).await.is_err() {
                        break;
                    }
                }
                Some((idx, first)) = poll_next_channel(&mut active, &mut rr_cursor) => {
                    match first {
                        Some(chunk) => {
                            chunks.clear();
                            chunks.push(chunk);
                            let mut disconnected = false;
                            while chunks.len() < MAX_COALESCE_CHUNKS {
                                match active[idx].rx.try_recv() {
                                    Ok(next_chunk) => chunks.push(next_chunk),
                                    Err(mpsc::error::TryRecvError::Empty) => break,
                                    Err(mpsc::error::TryRecvError::Disconnected) => {
                                        disconnected = true;
                                        break;
                                    }
                                }
                            }
                            let channel = active[idx].channel;
                            let frame = encode_mux_binary_frame(channel, &chunks);
                            chunks.clear();
                            if sender.send(Message::Binary(frame)).await.is_err() {
                                break;
                            }
                            if disconnected {
                                let removed = active.remove(idx);
                                if active.is_empty() {
                                    rr_cursor = 0;
                                } else {
                                    rr_cursor %= active.len();
                                }
                                let _ = closed_tx.send((removed.channel, removed.attach_id));
                                let closed = mux_closed_frame(
                                    removed.channel,
                                    Some("attach_closed".to_string()),
                                );
                                if sender.send(Message::Text(closed.into())).await.is_err() {
                                    break;
                                }
                            }
                        }
                        None => {
                            let removed = active.remove(idx);
                            if active.is_empty() {
                                rr_cursor = 0;
                            } else {
                                rr_cursor %= active.len();
                            }
                            let _ = closed_tx.send((removed.channel, removed.attach_id));
                            let closed = mux_closed_frame(
                                removed.channel,
                                Some("attach_closed".to_string()),
                            );
                            if sender.send(Message::Text(closed.into())).await.is_err() {
                                break;
                            }
                        }
                    }
                }
            }
        }
    });

    let mut channels: HashMap<u16, MuxChannel> = HashMap::new();

    loop {
        tokio::select! {
            _ = &mut send_task => {
                break;
            }
            Some((dead_ch, dead_attach_id)) = closed_rx.recv() => {
                if channels
                    .get(&dead_ch)
                    .is_some_and(|entry| entry.attach_id == dead_attach_id)
                {
                    channels.remove(&dead_ch);
                }
            }
            maybe_msg = receiver.next() => {
                let Some(Ok(msg)) = maybe_msg else {
                    break;
                };
                match msg {
                    Message::Text(text) => {
                        let mux_msg = match serde_json::from_str::<MuxClientMessage>(&text) {
                            Ok(m) => m,
                            Err(e) => {
                                tracing::warn!("Failed to parse mux client message: {}", e);
                                continue;
                            }
                        };
                        match mux_msg {
                            MuxClientMessage::Open {
                                channel,
                                machine_id,
                                terminal_id,
                                compress,
                            } => {
                                if channel == 0 {
                                    let _ = cmd_tx
                                        .send(MuxOutboundCmd::SendText(mux_closed_frame(
                                            channel,
                                            Some("Invalid channel id".to_string()),
                                        )))
                                        .await;
                                    continue;
                                }
                                if channels.contains_key(&channel) {
                                    let _ = cmd_tx
                                        .send(MuxOutboundCmd::SendText(mux_closed_frame(
                                            channel,
                                            Some("Duplicate channel id".to_string()),
                                        )))
                                        .await;
                                    continue;
                                }
                                if channels.len() >= MAX_MUX_CHANNELS {
                                    let _ = cmd_tx
                                        .send(MuxOutboundCmd::SendText(mux_closed_frame(
                                            channel,
                                            Some("Channel limit reached".to_string()),
                                        )))
                                        .await;
                                    continue;
                                }

                                if let Some(uid) = user_id.as_deref() {
                                    if !state
                                        .manager
                                        .user_can_access_terminal(uid, &machine_id, &terminal_id)
                                        .await
                                    {
                                        let _ = cmd_tx
                                            .send(MuxOutboundCmd::SendText(mux_closed_frame(
                                                channel,
                                                Some("Terminal not found".to_string()),
                                            )))
                                            .await;
                                        continue;
                                    }
                                }

                                let compress_requested = compress.as_deref()
                                    == Some(offdesk_protocol::compression::DEFLATE_RAW_V1);
                                let use_compress = compress_requested
                                    && state
                                        .manager
                                        .machine_supports(
                                            &machine_id,
                                            offdesk_protocol::compression::DEFLATE_RAW_V1,
                                        )
                                        .await;

                                let (cols, rows) = state
                                    .manager
                                    .terminal_dimensions(&machine_id, &terminal_id)
                                    .await
                                    .unwrap_or((120, 36));

                                let attach_id = uuid::Uuid::new_v4().to_string();
                                let (out_tx, out_rx) =
                                    mpsc::channel::<Bytes>(ATTACH_OUTPUT_QUEUE);
                                state.router.register_with_compression(
                                    attach_id.clone(),
                                    machine_id.clone(),
                                    terminal_id.clone(),
                                    WsSender(out_tx),
                                    use_compress,
                                );

                                let opened_frame = serde_json::to_string(&MuxServerMessage::Opened {
                                    channel,
                                    compression: use_compress.then(|| {
                                        offdesk_protocol::compression::DEFLATE_RAW_V1.to_string()
                                    }),
                                })
                                .unwrap();

                                // Ensure `opened` is written to the WebSocket and the channel's
                                // receiver is registered BEFORE dispatching `OpenAttach` to the
                                // machine, so no binary frame can ever precede `opened`.
                                let (ack_tx, ack_rx) = oneshot::channel();
                                if cmd_tx
                                    .send(MuxOutboundCmd::AddChannel {
                                        channel,
                                        attach_id: attach_id.clone(),
                                        rx: out_rx,
                                        opened_frame,
                                        ack: ack_tx,
                                    })
                                    .await
                                    .is_err()
                                {
                                    state.router.unregister(&attach_id);
                                    break;
                                }
                                if ack_rx.await.is_err() {
                                    state.router.unregister(&attach_id);
                                    break;
                                }

                                if let Err(err) = state
                                    .manager
                                    .send_to_machine(
                                        &machine_id,
                                        HubToMachine::OpenAttach {
                                            attach_id: attach_id.clone(),
                                            terminal_id: terminal_id.clone(),
                                            cols,
                                            rows,
                                            compress: use_compress,
                                        },
                                    )
                                    .await
                                {
                                    state.router.unregister(&attach_id);
                                    let _ = cmd_tx
                                        .send(MuxOutboundCmd::RemoveChannel {
                                            channel,
                                            attach_id,
                                            closed_reason: Some(err),
                                        })
                                        .await;
                                    continue;
                                }

                                channels.insert(
                                    channel,
                                    MuxChannel {
                                        attach_id,
                                        machine_id,
                                        terminal_id,
                                        composer_slots: Arc::new(Semaphore::new(1)),
                                    },
                                );
                            }
                            MuxClientMessage::Close { channel } => {
                                if let Some(entry) = channels.remove(&channel) {
                                    state.router.unregister(&entry.attach_id);
                                    let _ = state
                                        .manager
                                        .send_to_machine(
                                            &entry.machine_id,
                                            HubToMachine::CloseAttach {
                                                attach_id: entry.attach_id.clone(),
                                            },
                                        )
                                        .await;
                                    let _ = cmd_tx
                                        .send(MuxOutboundCmd::RemoveChannel {
                                            channel,
                                            attach_id: entry.attach_id,
                                            closed_reason: None,
                                        })
                                        .await;
                                }
                            }
                            MuxClientMessage::Msg { channel, payload } => {
                                let Some(entry) = channels.get(&channel) else {
                                    continue;
                                };
                                handle_channel_msg(
                                    channel,
                                    entry,
                                    payload,
                                    &device_id,
                                    user_id.as_deref(),
                                    &state,
                                    &cmd_tx,
                                )
                                .await;
                            }
                            MuxClientMessage::Ping { id } => {
                                let pong = serde_json::to_string(&MuxServerMessage::Pong { id })
                                    .unwrap();
                                let _ = cmd_tx.send(MuxOutboundCmd::SendText(pong)).await;
                            }
                        }
                    }
                    Message::Close(_) => break,
                    _ => {}
                }
            }
        }
    }

    send_task.abort();

    // Cleanup: unregister every open channel from the router and notify machines.
    for (_, entry) in channels.drain() {
        state.router.unregister(&entry.attach_id);
        let _ = state
            .manager
            .send_to_machine(
                &entry.machine_id,
                HubToMachine::CloseAttach {
                    attach_id: entry.attach_id,
                },
            )
            .await;
    }
}

async fn handle_channel_msg(
    channel: u16,
    entry: &MuxChannel,
    client_msg: ClientMessage,
    device_id: &str,
    user_id: Option<&str>,
    state: &AppState,
    cmd_tx: &mpsc::Sender<MuxOutboundCmd>,
) {
    let mid = &entry.machine_id;
    let tid = &entry.terminal_id;
    let aid = &entry.attach_id;

    let mut can_control = user_id
        .map(|uid| state.manager.is_controller(uid, mid, device_id))
        .unwrap_or(true);

    if let ClientMessage::Composer { message } = client_msg {
        let Ok(permit) = entry.composer_slots.clone().try_acquire_owned() else {
            let receipt = offdesk_protocol::ComposerReceipt {
                id: message.id,
                status: offdesk_protocol::ComposerStatus::Unknown,
                detail: "A send is still in progress. Check delivery again shortly.".into(),
            };
            let frame = mux_msg_frame(
                channel,
                serde_json::json!({"type":"composer_receipt","receipt":receipt}),
            );
            let _ = cmd_tx.send(MuxOutboundCmd::SendText(frame)).await;
            return;
        };
        let composer_state = state.clone();
        let user = user_id.map(str::to_string).unwrap_or_else(|| "dev".into());
        let machine = mid.clone();
        let terminal = tid.clone();
        let attach = aid.clone();
        let out = cmd_tx.clone();
        let allowed = can_control && (user_id.is_none() || !device_id.is_empty());
        tokio::spawn(async move {
            let receipt = crate::composer::submit(
                composer_state,
                user,
                machine,
                terminal,
                attach,
                message,
                allowed,
            )
            .await;
            drop(permit);
            let frame = mux_msg_frame(
                channel,
                serde_json::json!({"type":"composer_receipt","receipt":receipt}),
            );
            let _ = out.send(MuxOutboundCmd::SendText(frame)).await;
        });
        return;
    }

    if client_message_claims_control(&client_msg, device_id, can_control, user_id.is_some()) {
        state.manager.request_control(
            user_id.expect("authenticated sessions have a user id"),
            mid,
            device_id,
        );
        can_control = true;
    }

    if !client_message_allowed(&client_msg, device_id, can_control, user_id.is_some()) {
        return;
    }

    if matches!(
        client_msg,
        ClientMessage::UploadBegin { .. }
            | ClientMessage::UploadChunk { .. }
            | ClientMessage::UploadEnd { .. }
            | ClientMessage::UploadAbort { .. }
    ) {
        let (upload_id, request_id, msg) = match client_msg {
            ClientMessage::UploadBegin {
                upload_id,
                filename,
                mime,
                size,
            } => {
                if let Err(failure) = state.manager.supports_chunked_upload(mid).await {
                    let frame = mux_msg_frame(channel, upload_reply_value(&upload_id, Err(failure)));
                    let _ = cmd_tx.send(MuxOutboundCmd::SendText(frame)).await;
                    return;
                }
                let request_id = uuid::Uuid::new_v4().to_string();
                let msg = HubToMachine::AttachUploadBegin {
                    request_id: request_id.clone(),
                    attach_id: aid.clone(),
                    upload_id: upload_id.clone(),
                    filename,
                    mime,
                    size,
                };
                (upload_id, request_id, msg)
            }
            ClientMessage::UploadChunk {
                upload_id,
                index,
                data,
            } => {
                let request_id = uuid::Uuid::new_v4().to_string();
                let msg = HubToMachine::AttachUploadChunk {
                    request_id: request_id.clone(),
                    attach_id: aid.clone(),
                    upload_id: upload_id.clone(),
                    index,
                    data,
                };
                (upload_id, request_id, msg)
            }
            ClientMessage::UploadEnd { upload_id } => {
                let request_id = uuid::Uuid::new_v4().to_string();
                let msg = HubToMachine::AttachUploadEnd {
                    request_id: request_id.clone(),
                    attach_id: aid.clone(),
                    upload_id: upload_id.clone(),
                };
                (upload_id, request_id, msg)
            }
            ClientMessage::UploadAbort { upload_id } => {
                let _ = state
                    .manager
                    .send_to_machine(
                        mid,
                        HubToMachine::AttachUploadAbort {
                            attach_id: aid.clone(),
                            upload_id,
                        },
                    )
                    .await;
                return;
            }
            _ => unreachable!(),
        };
        match state.manager.upload_send(mid, &request_id, msg).await {
            Ok(rx) => {
                let manager = state.manager.clone();
                let out = cmd_tx.clone();
                tokio::spawn(async move {
                    let result = manager.upload_await(&request_id, rx).await;
                    let frame = mux_msg_frame(channel, upload_reply_value(&upload_id, result));
                    let _ = out.send(MuxOutboundCmd::SendText(frame)).await;
                });
            }
            Err(failure) => {
                let frame = mux_msg_frame(channel, upload_reply_value(&upload_id, Err(failure)));
                let _ = cmd_tx.send(MuxOutboundCmd::SendText(frame)).await;
            }
        }
        return;
    }

    let to_send = match client_msg {
        ClientMessage::Composer { .. }
        | ClientMessage::UploadBegin { .. }
        | ClientMessage::UploadChunk { .. }
        | ClientMessage::UploadEnd { .. }
        | ClientMessage::UploadAbort { .. } => unreachable!(),
        ClientMessage::Input { data } | ClientMessage::CommandInput { data } => {
            if crate::machine_manager::is_msg_wake_device_id(device_id) {
                if let Some(reason) = state.manager.msg_wake_suppression_reason(tid, None) {
                    tracing::info!(
                        terminal_id = %tid,
                        device_id = %device_id,
                        reason,
                        "Suppressing cli-msg-wake PTY injection over mux"
                    );
                    None
                } else {
                    Some(HubToMachine::AttachInput {
                        attach_id: aid.clone(),
                        data,
                    })
                }
            } else {
                if !crate::machine_manager::is_headless_device_id(device_id)
                    && !crate::machine_manager::is_sgr_mouse_report_only(&data)
                {
                    state.manager.record_human_input(tid);
                }
                Some(HubToMachine::AttachInput {
                    attach_id: aid.clone(),
                    data,
                })
            }
        }
        ClientMessage::TerminalResponse { data } => Some(HubToMachine::AttachInput {
            attach_id: aid.clone(),
            data,
        }),
        ClientMessage::Resize { cols, rows } => {
            let changed = state
                .manager
                .apply_optimistic_resize(mid, tid, cols, rows)
                .await;
            if !changed {
                None
            } else {
                for other in state.router.main_attaches_of(mid, tid) {
                    if other == *aid {
                        continue;
                    }
                    let _ = state
                        .manager
                        .send_to_machine(
                            mid,
                            HubToMachine::AttachResize {
                                attach_id: other,
                                cols,
                                rows,
                            },
                        )
                        .await;
                }
                Some(HubToMachine::AttachResize {
                    attach_id: aid.clone(),
                    cols,
                    rows,
                })
            }
        }
        ClientMessage::ImagePaste {
            data,
            mime,
            filename,
        } => Some(HubToMachine::AttachImagePaste {
            attach_id: aid.clone(),
            data,
            mime,
            filename,
        }),
    };

    if let Some(msg) = to_send {
        let _ = state.manager.send_to_machine(mid, msg).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::attach_router::HubRouter;
    use crate::db;
    use crate::machine_manager::MachineManager;
    use offdesk_protocol::{MachineInfo, MachineToHub, TerminalInfo};
    use tokio::net::TcpListener;
    use tokio_tungstenite::tungstenite::Message as WsMsg;

    struct TestHub {
        state: AppState,
        base_ws: String,
        server: tokio::task::JoinHandle<()>,
        _dir: std::path::PathBuf,
    }

    impl Drop for TestHub {
        fn drop(&mut self) {
            self.server.abort();
            let _ = std::fs::remove_dir_all(&self._dir);
        }
    }

    async fn start_test_hub(dev_mode: bool) -> TestHub {
        let dir = std::env::temp_dir().join(format!("offdesk-mux-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("hub.db");
        let pool = db::create_pool(db_path.to_str().unwrap()).unwrap();
        {
            let conn = pool.get().unwrap();
            db::init_db(&conn).unwrap();
            db::users::create_user(&conn, "user-1", "test", "user-1", "User One", None, "admin")
                .unwrap();
        }
        let state = AppState {
            manager: Arc::new(MachineManager::new(pool.clone())),
            router: Arc::new(HubRouter::new()),
            db: pool,
            jwt_secret: "test-mux-secret".to_string(),
            base_url: "http://localhost:4317".to_string(),
            dev_mode,
            github_client_id: None,
            github_client_secret: None,
            google_client_id: None,
            google_client_secret: None,
        };

        let app = crate::ws::router().with_state(state.clone());
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        TestHub {
            state,
            base_ws: format!("ws://{}", addr),
            server,
            _dir: dir,
        }
    }

    async fn register_mock_machine(
        state: &AppState,
        machine_id: &str,
        owner: Option<String>,
        capabilities: Vec<String>,
        terminal_ids: &[&str],
    ) -> mpsc::Receiver<HubToMachine> {
        let info = MachineInfo {
            id: machine_id.to_string(),
            name: machine_id.to_string(),
            os: "linux".to_string(),
            home_dir: "/tmp".to_string(),
            production: false,
        };
        let (_conn_id, cmd_rx) = state
            .manager
            .register_machine_with_capabilities(info, owner, capabilities)
            .await;
        let terminals = terminal_ids
            .iter()
            .map(|tid| {
                serde_json::from_value::<TerminalInfo>(serde_json::json!({
                    "id": tid,
                    "machine_id": machine_id,
                    "title": tid,
                    "cwd": "/tmp",
                    "cols": 120,
                    "rows": 36
                }))
                .unwrap()
            })
            .collect();
        state
            .manager
            .handle_machine_message(machine_id, MachineToHub::ExistingTerminals { terminals })
            .await;
        cmd_rx
    }

    async fn recv_json(
        ws: &mut tokio_tungstenite::WebSocketStream<
            tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
        >,
    ) -> serde_json::Value {
        let msg = tokio::time::timeout(Duration::from_secs(3), ws.next())
            .await
            .expect("timed out waiting for ws text frame")
            .expect("ws stream ended")
            .expect("ws error");
        match msg {
            WsMsg::Text(t) => serde_json::from_str(&t).unwrap(),
            other => panic!("expected Text frame, got {:?}", other),
        }
    }

    async fn recv_binary(
        ws: &mut tokio_tungstenite::WebSocketStream<
            tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
        >,
    ) -> (u16, Vec<u8>) {
        let msg = tokio::time::timeout(Duration::from_secs(3), ws.next())
            .await
            .expect("timed out waiting for ws binary frame")
            .expect("ws stream ended")
            .expect("ws error");
        match msg {
            WsMsg::Binary(b) => {
                assert!(b.len() >= 2, "mux binary frame must have 2-byte channel prefix");
                let ch = u16::from_be_bytes([b[0], b[1]]);
                (ch, b[2..].to_vec())
            }
            other => panic!("expected Binary frame, got {:?}", other),
        }
    }

    #[tokio::test]
    async fn multi_channel_open_binary_framing_and_close_cleanup() {
        let hub = start_test_hub(true).await;
        let mut cmd_rx = register_mock_machine(
            &hub.state,
            "m1",
            None,
            vec![offdesk_protocol::compression::DEFLATE_RAW_V1.to_string()],
            &["t1", "t2"],
        )
        .await;

        let (mut ws, _) =
            tokio_tungstenite::connect_async(format!("{}/ws/terminals-mux", hub.base_ws))
                .await
                .unwrap();

        // Open channel 1 (uncompressed) and channel 2 (deflate-raw-v1)
        ws.send(WsMsg::Text(
            serde_json::json!({
                "type": "open",
                "channel": 1,
                "machine_id": "m1",
                "terminal_id": "t1"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
        let opened1 = recv_json(&mut ws).await;
        assert_eq!(opened1, serde_json::json!({"type": "opened", "channel": 1}));

        let attach1 = match tokio::time::timeout(Duration::from_secs(2), cmd_rx.recv())
            .await
            .unwrap()
            .unwrap()
        {
            HubToMachine::OpenAttach {
                attach_id,
                terminal_id,
                compress,
                ..
            } => {
                assert_eq!(terminal_id, "t1");
                assert!(!compress);
                attach_id
            }
            other => panic!("expected OpenAttach, got {:?}", other),
        };

        ws.send(WsMsg::Text(
            serde_json::json!({
                "type": "open",
                "channel": 2,
                "machine_id": "m1",
                "terminal_id": "t2",
                "compress": "deflate-raw-v1"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
        let opened2 = recv_json(&mut ws).await;
        assert_eq!(
            opened2,
            serde_json::json!({"type": "opened", "channel": 2, "compression": "deflate-raw-v1"})
        );

        let attach2 = match tokio::time::timeout(Duration::from_secs(2), cmd_rx.recv())
            .await
            .unwrap()
            .unwrap()
        {
            HubToMachine::OpenAttach {
                attach_id,
                terminal_id,
                compress,
                ..
            } => {
                assert_eq!(terminal_id, "t2");
                assert!(compress);
                attach_id
            }
            other => panic!("expected OpenAttach, got {:?}", other),
        };

        // Route PTY bytes to both channels and verify `[u16 BE][bytes]` framing
        hub.state
            .router
            .lookup_sender(&attach1)
            .unwrap()
            .0
            .send(Bytes::from_static(b"hello-1"))
            .await
            .unwrap();
        hub.state
            .router
            .lookup_sender(&attach2)
            .unwrap()
            .0
            .send(Bytes::from_static(b"hello-2"))
            .await
            .unwrap();

        let f1 = recv_binary(&mut ws).await;
        let f2 = recv_binary(&mut ws).await;
        let mut received = HashMap::new();
        received.insert(f1.0, f1.1);
        received.insert(f2.0, f2.1);
        assert_eq!(received.get(&1).map(Vec::as_slice), Some(b"hello-1".as_slice()));
        assert_eq!(received.get(&2).map(Vec::as_slice), Some(b"hello-2".as_slice()));

        // Close channel 1 -> CloseAttach sent, router entry removed, channel 2 still alive
        ws.send(WsMsg::Text(
            serde_json::json!({"type": "close", "channel": 1})
                .to_string()
                .into(),
        ))
        .await
        .unwrap();

        match tokio::time::timeout(Duration::from_secs(2), cmd_rx.recv())
            .await
            .unwrap()
            .unwrap()
        {
            HubToMachine::CloseAttach { attach_id } => assert_eq!(attach_id, attach1),
            other => panic!("expected CloseAttach, got {:?}", other),
        }
        assert!(hub.state.router.lookup_sender(&attach1).is_none());
        assert!(hub.state.router.lookup_sender(&attach2).is_some());

        // Server-side attach death on channel 2 -> client receives `closed`
        hub.state.router.unregister(&attach2);
        let closed2 = recv_json(&mut ws).await;
        assert_eq!(closed2["type"], "closed");
        assert_eq!(closed2["channel"], 2);
        assert_eq!(closed2["reason"], "attach_closed");
    }

    #[tokio::test]
    async fn duplicate_zero_and_over_limit_channels_are_rejected() {
        let hub = start_test_hub(true).await;
        let _cmd_rx = register_mock_machine(&hub.state, "m1", None, vec![], &["t1"]).await;

        let (mut ws, _) =
            tokio_tungstenite::connect_async(format!("{}/ws/terminals-mux", hub.base_ws))
                .await
                .unwrap();

        // Channel 0 rejected
        ws.send(WsMsg::Text(
            serde_json::json!({
                "type": "open",
                "channel": 0,
                "machine_id": "m1",
                "terminal_id": "t1"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
        let resp = recv_json(&mut ws).await;
        assert_eq!(resp["type"], "closed");
        assert_eq!(resp["channel"], 0);

        // Open channels 1..=64
        for ch in 1..=(MAX_MUX_CHANNELS as u16) {
            ws.send(WsMsg::Text(
                serde_json::json!({
                    "type": "open",
                    "channel": ch,
                    "machine_id": "m1",
                    "terminal_id": "t1"
                })
                .to_string()
                .into(),
            ))
            .await
            .unwrap();
            let opened = recv_json(&mut ws).await;
            assert_eq!(opened["type"], "opened");
            assert_eq!(opened["channel"], ch);
        }

        // Duplicate channel 1 rejected
        ws.send(WsMsg::Text(
            serde_json::json!({
                "type": "open",
                "channel": 1,
                "machine_id": "m1",
                "terminal_id": "t1"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
        let dup = recv_json(&mut ws).await;
        assert_eq!(dup["type"], "closed");
        assert_eq!(dup["channel"], 1);

        // 65th channel rejected
        ws.send(WsMsg::Text(
            serde_json::json!({
                "type": "open",
                "channel": 65,
                "machine_id": "m1",
                "terminal_id": "t1"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
        let over = recv_json(&mut ws).await;
        assert_eq!(over["type"], "closed");
        assert_eq!(over["channel"], 65);
    }

    #[tokio::test]
    async fn control_lease_enforced_on_mux_msg() {
        let hub = start_test_hub(false).await;
        let mut cmd_rx = register_mock_machine(
            &hub.state,
            "m1",
            Some("user-1".to_string()),
            vec![],
            &["t1"],
        )
        .await;

        let token = auth::sign_jwt("user-1", &hub.state.jwt_secret);
        hub.state.manager.register_device("user-1", "controller-dev");
        hub.state.manager.register_device("user-1", "watcher-dev");
        hub.state.manager.request_control("user-1", "m1", "controller-dev");

        // Unauthenticated connection must be rejected with 401
        let unauth = tokio_tungstenite::connect_async(format!(
            "{}/ws/terminals-mux?device_id=watcher-dev",
            hub.base_ws
        ))
        .await;
        assert!(unauth.is_err());

        // Watcher connects
        let (mut ws, _) = tokio_tungstenite::connect_async(format!(
            "{}/ws/terminals-mux?token={}&device_id=watcher-dev",
            hub.base_ws, token
        ))
        .await
        .unwrap();

        ws.send(WsMsg::Text(
            serde_json::json!({
                "type": "open",
                "channel": 1,
                "machine_id": "m1",
                "terminal_id": "t1"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
        let opened = recv_json(&mut ws).await;
        assert_eq!(opened["type"], "opened");
        let attach1 = match cmd_rx.recv().await.unwrap() {
            HubToMachine::OpenAttach { attach_id, .. } => attach_id,
            other => panic!("expected OpenAttach, got {:?}", other),
        };

        // Watcher resize must be dropped (does not claim control)
        ws.send(WsMsg::Text(
            serde_json::json!({
                "type": "msg",
                "channel": 1,
                "payload": {"type": "resize", "cols": 80, "rows": 24}
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

        // Watcher terminal_response IS allowed without claiming control
        ws.send(WsMsg::Text(
            serde_json::json!({
                "type": "msg",
                "channel": 1,
                "payload": {"type": "terminal_response", "data": "\u{1b}[1;1R"}
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

        match tokio::time::timeout(Duration::from_secs(2), cmd_rx.recv())
            .await
            .unwrap()
            .unwrap()
        {
            HubToMachine::AttachInput { attach_id, data } => {
                assert_eq!(attach_id, attach1);
                assert_eq!(data, "\u{1b}[1;1R");
            }
            other => panic!("expected AttachInput from terminal_response, got {:?}", other),
        }
        assert!(hub.state.manager.is_controller("user-1", "m1", "controller-dev"));

        // Watcher input claims control and is forwarded
        ws.send(WsMsg::Text(
            serde_json::json!({
                "type": "msg",
                "channel": 1,
                "payload": {"type": "input", "data": "ls\r"}
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

        match tokio::time::timeout(Duration::from_secs(2), cmd_rx.recv())
            .await
            .unwrap()
            .unwrap()
        {
            HubToMachine::AttachInput { attach_id, data } => {
                assert_eq!(attach_id, attach1);
                assert_eq!(data, "ls\r");
            }
            other => panic!("expected AttachInput from input, got {:?}", other),
        }
        assert!(hub.state.manager.is_controller("user-1", "m1", "watcher-dev"));
    }

    #[tokio::test]
    async fn disconnect_closes_all_attaches_and_unregisters_router() {
        let hub = start_test_hub(true).await;
        let mut cmd_rx =
            register_mock_machine(&hub.state, "m1", None, vec![], &["t1", "t2", "t3"]).await;

        let (mut ws, _) =
            tokio_tungstenite::connect_async(format!("{}/ws/terminals-mux", hub.base_ws))
                .await
                .unwrap();

        let mut opened_attaches = std::collections::HashSet::new();
        for (idx, tid) in ["t1", "t2", "t3"].iter().enumerate() {
            let ch = (idx + 1) as u16;
            ws.send(WsMsg::Text(
                serde_json::json!({
                    "type": "open",
                    "channel": ch,
                    "machine_id": "m1",
                    "terminal_id": tid
                })
                .to_string()
                .into(),
            ))
            .await
            .unwrap();
            let opened = recv_json(&mut ws).await;
            assert_eq!(opened["type"], "opened");
            match cmd_rx.recv().await.unwrap() {
                HubToMachine::OpenAttach { attach_id, .. } => {
                    opened_attaches.insert(attach_id);
                }
                other => panic!("expected OpenAttach, got {:?}", other),
            }
        }
        assert_eq!(opened_attaches.len(), 3);

        // Close the mux WS
        ws.close(None).await.unwrap();
        drop(ws);

        let mut closed_attaches = std::collections::HashSet::new();
        for _ in 0..3 {
            match tokio::time::timeout(Duration::from_secs(2), cmd_rx.recv())
                .await
                .unwrap()
                .unwrap()
            {
                HubToMachine::CloseAttach { attach_id } => {
                    closed_attaches.insert(attach_id);
                }
                other => panic!("expected CloseAttach, got {:?}", other),
            }
        }
        assert_eq!(closed_attaches, opened_attaches);
        for aid in &opened_attaches {
            assert!(hub.state.router.lookup_sender(aid).is_none());
        }
    }
}
