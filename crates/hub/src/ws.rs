use axum::{
    extract::{
        ws::{Message, WebSocket},
        Path, Query, State, WebSocketUpgrade,
    },
    response::Response,
    routing::get,
    Router,
};
use bytes::Bytes;
use futures::{SinkExt, StreamExt};
use offdesk_protocol::{
    decode_agent_browser_frame, decode_attach_output_frame, encode_terminal_preview_output_frame,
    AGENT_BROWSER_FRAME_MAGIC, BrowserEventEnvelope,
    BrowserEventsClientMessage, BrowserEventsPong, HubToMachine, MachineToHub,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::agent_browser_stream::{
    Frame, Params, ViewerMsg, DEFAULT_HEIGHT, DEFAULT_QUALITY, DEFAULT_WIDTH,
};
use crate::attach_router::WsSender;
use crate::auth;
use crate::db;
use crate::AppState;

const DEVICE_DISCONNECT_GRACE_PERIOD: Duration = Duration::from_secs(45);

fn schedule_device_disconnect_cleanup(
    state: &AppState,
    session_user_id: Option<&str>,
    device_id: &str,
) {
    if let (Some(user_id), false) = (session_user_id, device_id.is_empty()) {
        state.manager.schedule_unregister_device(
            user_id.to_string(),
            device_id.to_string(),
            DEVICE_DISCONNECT_GRACE_PERIOD,
        );
    }
}

// ── Browser ↔ Hub terminal WebSocket ──

#[derive(Deserialize)]
#[serde(tag = "type")]
pub(crate) enum ClientMessage {
    #[serde(rename = "composer")]
    Composer {
        message: offdesk_protocol::ComposerMessage,
    },
    #[serde(rename = "input")]
    Input { data: String },
    #[serde(rename = "command_input")]
    CommandInput { data: String },
    #[serde(rename = "terminal_response")]
    TerminalResponse { data: String },
    #[serde(rename = "resize")]
    Resize { cols: u16, rows: u16 },
    #[serde(rename = "image_paste")]
    ImagePaste {
        data: String,
        mime: String,
        filename: String,
    },
    /// Chunked upload (large files): begin, then ordered chunks, then end.
    #[serde(rename = "upload_begin")]
    UploadBegin {
        upload_id: String,
        filename: String,
        mime: String,
        size: u64,
    },
    #[serde(rename = "upload_chunk")]
    UploadChunk {
        upload_id: String,
        index: u32,
        data: String,
    },
    #[serde(rename = "upload_end")]
    UploadEnd { upload_id: String },
    #[serde(rename = "upload_abort")]
    UploadAbort { upload_id: String },
}

/// The JSON payload the browser gets for a finished upload step.
pub(crate) fn upload_reply_value(
    upload_id: &str,
    result: Result<crate::machine_manager::UploadReply, crate::machine_manager::UploadFailure>,
) -> serde_json::Value {
    use crate::machine_manager::{UploadFailure, UploadReply};
    let (code, message) = match result {
        Ok(UploadReply::Ack {
            upload_id,
            received,
        }) => {
            return serde_json::json!({"type":"upload_progress","upload_id":upload_id,"received":received});
        }
        Ok(UploadReply::Done {
            upload_id,
            path,
            size,
        }) => {
            return serde_json::json!({"type":"upload_result","upload_id":upload_id,"path":path,"size":size});
        }
        Err(UploadFailure::Machine {
            upload_id,
            code,
            message,
        }) => {
            return serde_json::json!({"type":"upload_error","upload_id":upload_id,"code":code,"message":message});
        }
        Err(UploadFailure::Outdated) => (
            "outdated",
            "This machine needs an update to receive large uploads.",
        ),
        Err(UploadFailure::NoMachine) => ("no_machine", "The machine is not connected."),
        Err(UploadFailure::Disconnected) => (
            "disconnected",
            "The machine disconnected during the upload.",
        ),
        Err(UploadFailure::Timeout) => ("timeout", "The machine did not answer in time."),
    };
    serde_json::json!({"type":"upload_error","upload_id":upload_id,"code":code,"message":message})
}

/// The text frame the browser gets for a finished upload step.
fn upload_reply_frame(
    upload_id: &str,
    result: Result<crate::machine_manager::UploadReply, crate::machine_manager::UploadFailure>,
) -> String {
    upload_reply_value(upload_id, result).to_string()
}

#[derive(Serialize)]
#[serde(tag = "type")]
enum ServerMessage {
    #[serde(rename = "error")]
    Error { message: String },
    /// Ack for deflate-raw-v1 negotiation: sent before any output byte can
    /// reach the socket, telling the browser to inflate all subsequent binary
    /// frames for this attach. Without this ack, binary frames are raw PTY
    /// bytes exactly as before.
    #[serde(rename = "compression_enabled")]
    CompressionEnabled { algo: String },
}

#[derive(Deserialize)]
#[serde(tag = "type")]
enum PreviewClientMessage {
    #[serde(rename = "subscribe")]
    Subscribe {
        machine_id: String,
        terminal_id: String,
        cols: u16,
        rows: u16,
    },
    #[serde(rename = "unsubscribe")]
    Unsubscribe { terminal_id: String },
}

struct PreviewAttach {
    attach_id: String,
    machine_id: String,
    task: JoinHandle<()>,
}

pub(crate) fn client_message_allowed(
    message: &ClientMessage,
    device_id: &str,
    is_controller: bool,
    is_authenticated: bool,
) -> bool {
    if !is_authenticated {
        return true;
    }

    if device_id.is_empty() {
        return false;
    }

    match message {
        ClientMessage::TerminalResponse { .. } => true,
        ClientMessage::Input { .. }
        | ClientMessage::CommandInput { .. }
        | ClientMessage::Resize { .. }
        | ClientMessage::ImagePaste { .. }
        | ClientMessage::UploadBegin { .. }
        | ClientMessage::UploadChunk { .. }
        | ClientMessage::UploadEnd { .. }
        | ClientMessage::UploadAbort { .. }
        | ClientMessage::Composer { .. } => is_controller,
    }
}

pub(crate) fn client_message_claims_control(
    message: &ClientMessage,
    device_id: &str,
    is_controller: bool,
    is_authenticated: bool,
) -> bool {
    !is_controller
        && is_authenticated
        && !device_id.is_empty()
        && matches!(
            message,
            ClientMessage::Input { .. }
                | ClientMessage::CommandInput { .. }
                | ClientMessage::ImagePaste { .. }
                | ClientMessage::UploadBegin { .. }
                | ClientMessage::UploadChunk { .. }
                | ClientMessage::UploadEnd { .. }
                | ClientMessage::UploadAbort { .. }
        )
}

async fn terminal_ws_handler(
    ws: WebSocketUpgrade,
    Path((machine_id, terminal_id)): Path<(String, String)>,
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

    if let Some(user_id) = user_id.as_deref() {
        if !state
            .manager
            .user_can_access_terminal(user_id, &machine_id, &terminal_id)
            .await
        {
            return Response::builder()
                .status(404)
                .body(axum::body::Body::from("Terminal not found"))
                .unwrap();
        }
    }

    let device_id = params.get("device_id").cloned().unwrap_or_default();
    let compress_requested = params.get("compress").map(String::as_str)
        == Some(offdesk_protocol::compression::DEFLATE_RAW_V1);
    ws.max_message_size(32 * 1024 * 1024)
        .max_frame_size(32 * 1024 * 1024)
        .on_upgrade(move |socket| {
            handle_terminal_ws(
                socket,
                machine_id,
                terminal_id,
                device_id,
                user_id,
                compress_requested,
                state,
            )
        })
}

async fn handle_terminal_ws(
    socket: WebSocket,
    machine_id: String,
    terminal_id: String,
    device_id: String,
    user_id: Option<String>,
    compress_requested: bool,
    state: AppState,
) {
    let (mut sender, mut receiver) = socket.split();
    let attach_id = uuid::Uuid::new_v4().to_string();

    // Look up the terminal's intended dimensions so the new tmux attach
    // opens at the right size from the start.
    let (cols, rows) = state
        .manager
        .terminal_dimensions(&machine_id, &terminal_id)
        .await
        .unwrap_or((120, 36));

    // Register the attach in the router BEFORE asking the machine to open
    // it, so any AttachOutput that arrives can be routed immediately.
    // deflate-raw-v1 negotiation: compress only when the browser asked AND
    // the machine declared the capability. Old peers on either side simply
    // never opt in and the stream stays uncompressed. The ack goes out before
    // OpenAttach is dispatched (and before send_task, which owns `sender`
    // from here on, exists), so no binary frame can precede it on this
    // socket: the browser starts inflating exactly at the stream boundary.
    let compress = compress_requested
        && state
            .manager
            .machine_supports(&machine_id, offdesk_protocol::compression::DEFLATE_RAW_V1)
            .await;

    // Room for a burst: the send task drains this 32 chunks at a time into
    // one WS write, so it only fills when the socket itself has stopped
    // taking bytes. What happens then depends on the stream — see the
    // machine recv loop: an uncompressed one is thinned and redrawn, a
    // compressed one is reset, because a hole in it is not survivable.
    let (out_tx, mut out_rx) = mpsc::channel::<Bytes>(ATTACH_OUTPUT_QUEUE);
    state.router.register_with_compression(
        attach_id.clone(),
        machine_id.clone(),
        terminal_id.clone(),
        WsSender(out_tx),
        compress,
    );
    if compress {
        let ack = serde_json::to_string(&ServerMessage::CompressionEnabled {
            algo: offdesk_protocol::compression::DEFLATE_RAW_V1.to_string(),
        })
        .unwrap();
        if sender.send(Message::Text(ack.into())).await.is_err() {
            state.router.unregister(&attach_id);
            return;
        }
    }

    if let Err(e) = state
        .manager
        .send_to_machine(
            &machine_id,
            HubToMachine::OpenAttach {
                attach_id: attach_id.clone(),
                terminal_id: terminal_id.clone(),
                cols,
                rows,
                compress,
            },
        )
        .await
    {
        let msg = serde_json::to_string(&ServerMessage::Error { message: e }).unwrap();
        let _ = sender.send(Message::Text(msg.into())).await;
        state.router.unregister(&attach_id);
        return;
    }

    let (receipt_tx, mut receipt_rx) = mpsc::channel::<String>(8);

    // Outbound: forward bytes from out_rx to the WS as binary frames.
    // Chunks that queued up while the socket was busy are merged into one
    // message: a single WS write (and a single onmessage on the browser)
    // instead of one per PTY read. A lone chunk is forwarded zero-copy.
    // A 25s server-side Ping keeps idle terminal sockets alive across
    // intermediate proxies / NATs with 60s idle timeouts (e.g. Nginx/CLB)
    // and reaps genuinely dead peers promptly.
    let mut send_task = tokio::spawn(async move {
        let mut chunks: Vec<Bytes> = Vec::with_capacity(32);
        let mut ping_interval = tokio::time::interval(std::time::Duration::from_secs(25));
        ping_interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        ping_interval.tick().await;
        loop {
            let received = tokio::select! {
                _ = ping_interval.tick() => {
                    if sender.send(Message::Ping(Bytes::new())).await.is_err() {
                        break;
                    }
                    continue;
                }
                Some(receipt) = receipt_rx.recv() => {
                    if sender.send(Message::Text(receipt.into())).await.is_err() { break; }
                    continue;
                }
                count = out_rx.recv_many(&mut chunks, 32) => count,
            };
            if received == 0 {
                break; // channel closed
            }
            let message = if chunks.len() == 1 {
                chunks.pop().unwrap()
            } else {
                let total = chunks.iter().map(|chunk| chunk.len()).sum();
                let mut merged = Vec::with_capacity(total);
                for chunk in chunks.drain(..) {
                    merged.extend_from_slice(&chunk);
                }
                Bytes::from(merged)
            };
            chunks.clear();
            if sender.send(Message::Binary(message)).await.is_err() {
                break;
            }
        }
    });

    // Inbound: forward browser input to the machine, routed by attach_id.
    let manager = state.manager.clone();
    let mid = machine_id.clone();
    let tid_for_in = terminal_id.clone();
    let did = device_id.clone();
    let uid = user_id.clone();
    let aid_for_in = attach_id.clone();
    let router_for_in = state.router.clone();
    let composer_state = state.clone();
    let composer_slots = std::sync::Arc::new(tokio::sync::Semaphore::new(1));
    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            match msg {
                Message::Text(text) => match serde_json::from_str::<ClientMessage>(&text) {
                    Ok(client_msg) => {
                        let mut can_control = uid
                            .as_deref()
                            .map(|user_id| manager.is_controller(user_id, &mid, &did))
                            .unwrap_or(true);

                        if let ClientMessage::Composer { message } = client_msg {
                            let Ok(permit) = composer_slots.clone().try_acquire_owned() else {
                                let receipt = offdesk_protocol::ComposerReceipt {
                                    id: message.id,
                                    status: offdesk_protocol::ComposerStatus::Unknown,
                                    detail:
                                        "A send is still in progress. Check delivery again shortly."
                                            .into(),
                                };
                                let _ = receipt_tx.send(serde_json::json!({"type":"composer_receipt","receipt":receipt}).to_string()).await;
                                continue;
                            };
                            let state = composer_state.clone();
                            let user = uid.clone().unwrap_or_else(|| "dev".into());
                            let machine = mid.clone();
                            let terminal = tid_for_in.clone();
                            let attach = aid_for_in.clone();
                            let receipts = receipt_tx.clone();
                            let allowed = can_control && (uid.is_none() || !did.is_empty());
                            // Finish/persist the result even if the browser disconnects.
                            tokio::spawn(async move {
                                let receipt = crate::composer::submit(
                                    state, user, machine, terminal, attach, message, allowed,
                                )
                                .await;
                                drop(permit);
                                let _ = receipts.send(serde_json::json!({"type":"composer_receipt","receipt":receipt}).to_string()).await;
                            });
                            continue;
                        }

                        if client_message_claims_control(
                            &client_msg,
                            &did,
                            can_control,
                            uid.is_some(),
                        ) {
                            manager.request_control(
                                uid.as_deref()
                                    .expect("authenticated sessions have a user id"),
                                &mid,
                                &did,
                            );
                            can_control = true;
                        }

                        if !client_message_allowed(&client_msg, &did, can_control, uid.is_some()) {
                            continue;
                        }

                        // Chunked uploads. The command is queued to the machine
                        // here, in arrival order; only the wait for its reply
                        // runs in a spawned task, so a slow machine never
                        // stalls keystrokes and chunks cannot be reordered.
                        // Nothing is buffered: each chunk is relayed and dropped.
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
                                    if let Err(failure) =
                                        manager.supports_chunked_upload(&mid).await
                                    {
                                        let frame = upload_reply_frame(&upload_id, Err(failure));
                                        let _ = receipt_tx.send(frame).await;
                                        continue;
                                    }
                                    let request_id = uuid::Uuid::new_v4().to_string();
                                    let msg = HubToMachine::AttachUploadBegin {
                                        request_id: request_id.clone(),
                                        attach_id: aid_for_in.clone(),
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
                                        attach_id: aid_for_in.clone(),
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
                                        attach_id: aid_for_in.clone(),
                                        upload_id: upload_id.clone(),
                                    };
                                    (upload_id, request_id, msg)
                                }
                                ClientMessage::UploadAbort { upload_id } => {
                                    let _ = manager
                                        .send_to_machine(
                                            &mid,
                                            HubToMachine::AttachUploadAbort {
                                                attach_id: aid_for_in.clone(),
                                                upload_id,
                                            },
                                        )
                                        .await;
                                    continue;
                                }
                                _ => unreachable!(),
                            };
                            match manager.upload_send(&mid, &request_id, msg).await {
                                Ok(rx) => {
                                    let manager = manager.clone();
                                    let receipts = receipt_tx.clone();
                                    tokio::spawn(async move {
                                        let result = manager.upload_await(&request_id, rx).await;
                                        let _ = receipts
                                            .send(upload_reply_frame(&upload_id, result))
                                            .await;
                                    });
                                }
                                Err(failure) => {
                                    let _ = receipt_tx
                                        .send(upload_reply_frame(&upload_id, Err(failure)))
                                        .await;
                                }
                            }
                            continue;
                        }

                        let to_send = match client_msg {
                            ClientMessage::Composer { .. } => unreachable!(),
                            ClientMessage::UploadBegin { .. }
                            | ClientMessage::UploadChunk { .. }
                            | ClientMessage::UploadEnd { .. }
                            | ClientMessage::UploadAbort { .. } => unreachable!(),
                            ClientMessage::Input { data }
                            | ClientMessage::CommandInput { data } => {
                                if crate::machine_manager::is_msg_wake_device_id(&did) {
                                    if let Some(reason) =
                                        manager.msg_wake_suppression_reason(&tid_for_in, None)
                                    {
                                        tracing::info!(
                                            terminal_id = %tid_for_in,
                                            device_id = %did,
                                            reason,
                                            "Suppressing cli-msg-wake PTY injection"
                                        );
                                        None
                                    } else {
                                        Some(HubToMachine::AttachInput {
                                            attach_id: aid_for_in.clone(),
                                            data,
                                        })
                                    }
                                } else {
                                    if !crate::machine_manager::is_headless_device_id(&did)
                                        && !crate::machine_manager::is_sgr_mouse_report_only(&data)
                                    {
                                        manager.record_human_input(&tid_for_in);
                                        if data.contains('\x03') {
                                            if let Some(uid_str) = uid.as_deref() {
                                                manager.pause_prompt_queue_if_non_empty(
                                                    uid_str,
                                                    &tid_for_in,
                                                    "Interrupted by Ctrl+C",
                                                );
                                            }
                                        }
                                    }
                                    Some(HubToMachine::AttachInput {
                                        attach_id: aid_for_in.clone(),
                                        data,
                                    })
                                }
                            }
                            ClientMessage::TerminalResponse { data } => {
                                Some(HubToMachine::AttachInput {
                                    attach_id: aid_for_in.clone(),
                                    data,
                                })
                            }
                            ClientMessage::Resize { cols, rows } => {
                                // Skip no-op same-size resizes: forwarding them to the machine
                                // triggers spurious SIGWINCH in pty-daemon / Ink TUIs (causing
                                // duplicated lines and torn status bars during streaming).
                                let changed = manager
                                    .apply_optimistic_resize(&mid, &tid_for_in, cols, rows)
                                    .await;
                                if !changed {
                                    None
                                } else {
                                    // The window follows this client; every other
                                    // full view of the terminal follows the window.
                                    // Their own resizes are dropped (they are not
                                    // the controller), and a client left at its
                                    // old size is painted the window in one corner
                                    // and dots everywhere else — which a view set
                                    // to the window's size sees as only dots.
                                    for other in router_for_in.main_attaches_of(&mid, &tid_for_in) {
                                        if other == aid_for_in {
                                            continue;
                                        }
                                        let _ = manager
                                            .send_to_machine(
                                                &mid,
                                                HubToMachine::AttachResize {
                                                    attach_id: other,
                                                    cols,
                                                    rows,
                                                },
                                            )
                                            .await;
                                    }
                                    Some(HubToMachine::AttachResize {
                                        attach_id: aid_for_in.clone(),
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
                                attach_id: aid_for_in.clone(),
                                data,
                                mime,
                                filename,
                            }),
                        };
                        if let Some(msg) = to_send {
                            let _ = manager.send_to_machine(&mid, msg).await;
                        }
                    }
                    Err(e) => {
                        tracing::warn!("Failed to parse client message: {}", e);
                    }
                },
                Message::Close(_) => break,
                _ => {}
            }
        }
    });

    tokio::select! {
        _ = &mut send_task => {},
        _ = &mut recv_task => {},
    }
    // Dropping a JoinHandle does NOT cancel the spawned task. Abort the
    // loser so it can't keep the WS half it owns alive after cleanup.
    send_task.abort();
    recv_task.abort();

    // Cleanup: tell the machine to close the attach + drop our routing entry.
    let _ = state
        .manager
        .send_to_machine(
            &machine_id,
            HubToMachine::CloseAttach {
                attach_id: attach_id.clone(),
            },
        )
        .await;
    state.router.unregister(&attach_id);
}

/// Output chunks a browser attach may have waiting for its socket.
pub(crate) const ATTACH_OUTPUT_QUEUE: usize = 256;

async fn terminal_previews_ws_handler(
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

    ws.on_upgrade(move |socket| handle_terminal_previews_ws(socket, user_id, state))
}

async fn handle_terminal_previews_ws(socket: WebSocket, user_id: Option<String>, state: AppState) {
    let (mut sender, mut receiver) = socket.split();
    let (out_tx, mut out_rx) = mpsc::channel::<Vec<u8>>(128);

    let mut send_task = tokio::spawn(async move {
        let mut ping_interval = tokio::time::interval(std::time::Duration::from_secs(25));
        ping_interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        ping_interval.tick().await;
        loop {
            tokio::select! {
                _ = ping_interval.tick() => {
                    if sender.send(Message::Ping(Bytes::new())).await.is_err() {
                        break;
                    }
                }
                maybe_frame = out_rx.recv() => {
                    let Some(frame) = maybe_frame else { break; };
                    if sender.send(Message::Binary(frame.into())).await.is_err() {
                        break;
                    }
                }
            }
        }
    });

    let mut attaches: HashMap<String, PreviewAttach> = HashMap::new();

    loop {
        tokio::select! {
            _ = &mut send_task => {
                break;
            }
            maybe_msg = receiver.next() => {
                let Some(Ok(msg)) = maybe_msg else {
                    break;
                };
                match msg {
                    Message::Text(text) => {
                        let Ok(client_msg) = serde_json::from_str::<PreviewClientMessage>(&text) else {
                            tracing::warn!("Failed to parse preview client message");
                            continue;
                        };
                        match client_msg {
                            PreviewClientMessage::Subscribe {
                                machine_id,
                                terminal_id,
                                cols,
                                rows,
                            } => {
                                if attaches.contains_key(&terminal_id) {
                                    continue;
                                }

                                if let Some(user_id) = user_id.as_deref() {
                                    if !state
                                        .manager
                                        .user_can_access_terminal(user_id, &machine_id, &terminal_id)
                                        .await
                                    {
                                        continue;
                                    }
                                }

                                let attach_id = uuid::Uuid::new_v4().to_string();
                                let (attach_tx, mut attach_rx) = mpsc::channel::<Bytes>(64);
                                state.router.register_preview(
                                    attach_id.clone(),
                                    machine_id.clone(),
                                    terminal_id.clone(),
                                    WsSender(attach_tx),
                                );

                                let (attach_cols, attach_rows) = state
                                    .manager
                                    .terminal_dimensions(&machine_id, &terminal_id)
                                    .await
                                    .unwrap_or((cols, rows));

                                if state
                                    .manager
                                    .send_to_machine(
                                        &machine_id,
                                        HubToMachine::OpenAttach {
                                            attach_id: attach_id.clone(),
                                            terminal_id: terminal_id.clone(),
                                            cols: attach_cols,
                                            rows: attach_rows,
                                            // Preview clients never negotiate
                                            // compression.
                                            compress: false,
                                        },
                                    )
                                    .await
                                    .is_err()
                                {
                                    state.router.unregister(&attach_id);
                                    continue;
                                }

                                let mux_tx = out_tx.clone();
                                let terminal_id_for_task = terminal_id.clone();
                                let task = tokio::spawn(async move {
                                    while let Some(chunk) = attach_rx.recv().await {
                                        let frame = encode_terminal_preview_output_frame(
                                            &terminal_id_for_task,
                                            &chunk,
                                        );
                                        if mux_tx.send(frame).await.is_err() {
                                            break;
                                        }
                                    }
                                });

                                attaches.insert(
                                    terminal_id,
                                    PreviewAttach {
                                        attach_id,
                                        machine_id,
                                        task,
                                    },
                                );
                            }
                            PreviewClientMessage::Unsubscribe { terminal_id } => {
                                if let Some(attach) = attaches.remove(&terminal_id) {
                                    attach.task.abort();
                                    let _ = state
                                        .manager
                                        .send_to_machine(
                                            &attach.machine_id,
                                            HubToMachine::CloseAttach {
                                                attach_id: attach.attach_id.clone(),
                                            },
                                        )
                                        .await;
                                    state.router.unregister(&attach.attach_id);
                                }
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
    for (_, attach) in attaches {
        attach.task.abort();
        let _ = state
            .manager
            .send_to_machine(
                &attach.machine_id,
                HubToMachine::CloseAttach {
                    attach_id: attach.attach_id.clone(),
                },
            )
            .await;
        state.router.unregister(&attach.attach_id);
    }
}

// ── Browser ↔ Hub agent browser screencast WebSocket ──

#[derive(Deserialize)]
#[serde(tag = "type")]
enum AgentBrowserViewerMessage {
    /// The viewer drew the last frame; the next may be sent.
    #[serde(rename = "ack")]
    Ack,
    #[serde(rename = "params")]
    Params {
        max_width: Option<u32>,
        max_height: Option<u32>,
        quality: Option<u32>,
    },
    /// A person's input. Applied only when this viewer's device controls the
    /// browser; dropped otherwise.
    #[serde(rename = "input")]
    Input {
        event: offdesk_protocol::AgentBrowserInputEvent,
    },
}

fn viewer_params(max_width: Option<u32>, max_height: Option<u32>, quality: Option<u32>) -> Params {
    Params::clamped(
        max_width.unwrap_or(DEFAULT_WIDTH),
        max_height.unwrap_or(DEFAULT_HEIGHT),
        quality.unwrap_or(DEFAULT_QUALITY),
    )
}

/// Viewer wire format: binary `[u16 meta_len][meta JSON][jpeg]`.
fn viewer_frame_bytes(frame: &Frame) -> Vec<u8> {
    let mut out = Vec::with_capacity(2 + frame.meta.len() + frame.jpeg.len());
    out.extend_from_slice(&(frame.meta.len() as u16).to_be_bytes());
    out.extend_from_slice(&frame.meta);
    out.extend_from_slice(&frame.jpeg);
    out
}

async fn agent_browser_ws_handler(
    ws: WebSocketUpgrade,
    Path((machine_id, browser_id)): Path<(String, String)>,
    Query(params): Query<HashMap<String, String>>,
    State(state): State<AppState>,
) -> Response {
    let token = params.get("token").map(|s| s.as_str());
    let user_id =
        token.and_then(|t| auth::verify_bearer_token(t, &state.db, &state.jwt_secret).ok());
    let reply = |status: u16, message: String| {
        Response::builder()
            .status(status)
            .body(axum::body::Body::from(message))
            .unwrap()
    };
    if user_id.is_none() && !state.dev_mode {
        return reply(401, "Unauthorized".to_string());
    }
    if let Some(user_id) = user_id.as_deref() {
        if !state
            .manager
            .user_can_access_machine(user_id, &machine_id)
            .await
        {
            return match state.manager.offline_machine_name(user_id, &machine_id) {
                Some(name) => reply(503, format!("machine {name} is offline")),
                None => reply(404, "Machine not found".to_string()),
            };
        }
    }
    if !state
        .manager
        .agent_browser_exists(&machine_id, &browser_id)
        .await
    {
        return reply(404, "Agent browser not found".to_string());
    }
    // Without a device id the viewer can watch but never control.
    let device_id = params
        .get("device_id")
        .filter(|d| !d.is_empty() && d.len() <= 128)
        .cloned();
    ws.on_upgrade(move |socket| {
        handle_agent_browser_ws(socket, state, machine_id, browser_id, device_id)
    })
}

async fn handle_agent_browser_ws(
    socket: WebSocket,
    state: AppState,
    machine_id: String,
    browser_id: String,
    device_id: Option<String>,
) {
    let (mut sender, mut receiver) = socket.split();
    // The handle's Drop detaches the viewer (and stops the node's screencast
    // when it was the last), whichever way this future ends — including
    // being aborted by the secure channel.
    let (viewer, mut frames) = state
        .manager
        .attach_agent_browser_viewer(
            &machine_id,
            &browser_id,
            Params::default(),
            device_id.as_deref(),
        )
        .await;
    // The browser may have closed between the check and the attach.
    if !state
        .manager
        .agent_browser_exists(&machine_id, &browser_id)
        .await
    {
        let _ = sender
            .send(Message::Text(r#"{"type":"destroyed"}"#.into()))
            .await;
        let _ = sender.send(Message::Close(None)).await;
        return;
    }
    loop {
        tokio::select! {
            outgoing = frames.recv() => match outgoing {
                Some(ViewerMsg::Frame(frame)) => {
                    if sender
                        .send(Message::Binary(viewer_frame_bytes(&frame).into()))
                        .await
                        .is_err()
                    {
                        break;
                    }
                }
                Some(ViewerMsg::Destroyed) => {
                    let _ = sender
                        .send(Message::Text(r#"{"type":"destroyed"}"#.into()))
                        .await;
                    let _ = sender.send(Message::Close(None)).await;
                    break;
                }
                None => break,
            },
            incoming = receiver.next() => match incoming {
                Some(Ok(Message::Text(text))) => {
                    match serde_json::from_str::<AgentBrowserViewerMessage>(&text) {
                        Ok(AgentBrowserViewerMessage::Ack) => viewer.ack().await,
                        Ok(AgentBrowserViewerMessage::Params { max_width, max_height, quality }) => {
                            viewer.set_params(viewer_params(max_width, max_height, quality)).await;
                        }
                        Ok(AgentBrowserViewerMessage::Input { event }) => {
                            if let Some(device_id) = device_id.as_deref() {
                                state
                                    .manager
                                    .agent_browser_input(&machine_id, &browser_id, device_id, event)
                                    .await;
                            }
                        }
                        Err(_) => {}
                    }
                }
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                Some(Ok(_)) => {}
            },
        }
    }
    drop(viewer);
}

// ── Machine → Hub registration WebSocket ──

async fn machine_ws_handler(ws: WebSocketUpgrade, State(state): State<AppState>) -> Response {
    // axum's default frame cap is 16 MiB; a 20 MiB file read arrives as one
    // ~26.7 MiB base64 text frame.
    ws.max_message_size(32 * 1024 * 1024)
        .max_frame_size(32 * 1024 * 1024)
        .on_upgrade(move |socket| handle_machine_ws(socket, state))
}

async fn handle_machine_ws(socket: WebSocket, state: AppState) {
    let (mut sender, mut receiver) = socket.split();

    // First message must be Register
    let (machine_id, conn_id) = match receiver.next().await {
        Some(Ok(Message::Text(text))) => {
            match serde_json::from_str::<MachineToHub>(&text) {
                Ok(MachineToHub::Register {
                    machine_id,
                    machine_secret,
                    name,
                    os,
                    home_dir,
                    capabilities,
                    version,
                }) => {
                    let machine_owner =
                        match authenticate_machine(&state, &machine_id, &machine_secret).await {
                            Ok(user_id) => user_id,
                            Err(()) => {
                                // Send auth failure and close
                                let auth_result = HubToMachine::AuthResult {
                                    ok: false,
                                    message: Some("Invalid machine credentials".to_string()),
                                };
                                let msg = serde_json::to_string(&auth_result).unwrap();
                                let _ = sender.send(Message::Text(msg.into())).await;
                                let _ = sender.send(Message::Close(None)).await;
                                return;
                            }
                        };

                    // Send auth success
                    let auth_result = HubToMachine::AuthResult {
                        ok: true,
                        message: None,
                    };
                    let msg = serde_json::to_string(&auth_result).unwrap();
                    let _ = sender.send(Message::Text(msg.into())).await;

                    // Update machine info in DB
                    let mut production = false;
                    if let Ok(conn) = state.db.get() {
                        let _ = db::machines::update_machine_status(&conn, &machine_id, "online");
                        let _ = db::machines::update_machine_info(
                            &conn,
                            &machine_id,
                            Some(&os),
                            Some(&home_dir),
                        );
                        production = db::machines::find_machine_by_id(&conn, &machine_id)
                            .ok()
                            .flatten()
                            .map(|row| row.production)
                            .unwrap_or(false);
                    }

                    let info = offdesk_protocol::MachineInfo {
                        id: machine_id.clone(),
                        name,
                        os,
                        home_dir,
                        production,
                    };
                    // deflate-raw-v1 capability is recorded per machine and
                    // only ever gates terminal-output compression for
                    // browser attaches that explicitly opted in.
                    //
                    // Security: a compressed stream that mixes secrets with
                    // attacker-influenced bytes is a CRIME-class oracle.
                    // offdesk sessions are single-tenant per user today, so
                    // the practical risk is low — but if a shared-session /
                    // multi-tenant mode ever appears, compression MUST be
                    // disabled for it (never ack CompressionEnabled there).
                    let (conn_id, mut cmd_rx) = state
                        .manager
                        .register_machine_with_capabilities(info, machine_owner, capabilities)
                        .await;
                    state.manager.set_machine_version(&machine_id, version).await;
                    tracing::info!("Machine {} registered (conn={})", machine_id, &conn_id[..8]);

                    // Spawn task to forward commands from Hub to Machine
                    let mut send_task = tokio::spawn(async move {
                        while let Some(cmd) = cmd_rx.recv().await {
                            let text = serde_json::to_string(&cmd).unwrap();
                            if sender.send(Message::Text(text.into())).await.is_err() {
                                break;
                            }
                        }
                    });

                    // Control messages (Text) are handled on their own task:
                    // handle_machine_message does synchronous SQLite work
                    // (title/cwd/resize updates), and processing it inline
                    // would stall binary output forwarding for every
                    // terminal on this machine. Ordering among control
                    // messages is preserved (single consumer); ordering
                    // between control and output frames is not load-bearing
                    // — they already travel to browsers over different
                    // WebSockets.
                    let ctrl_manager = state.manager.clone();
                    let ctrl_router = state.router.clone();
                    let ctrl_mid = machine_id.clone();
                    let (ctrl_tx, mut ctrl_rx) = mpsc::channel::<MachineToHub>(256);
                    let control_task = tokio::spawn(async move {
                        while let Some(machine_msg) = ctrl_rx.recv().await {
                            // For AttachDied, also drop the per-attach
                            // route here — MachineManager has no
                            // access to the router, so without this
                            // step the browser WS would stay open
                            // with no more bytes flowing into it.
                            if let MachineToHub::AttachDied { attach_id, .. } = &machine_msg {
                                ctrl_router.unregister(attach_id);
                            }
                            ctrl_manager
                                .handle_machine_message(&ctrl_mid, machine_msg)
                                .await;
                        }
                    });

                    // Slow-browser resync. The hub is byte-stateless: when
                    // the recv loop below has to drop output frames because
                    // a browser channel is full, those bytes are gone and
                    // that client's screen is corrupt until something
                    // repaints it. This task absorbs drop notices until a
                    // burst goes quiet, then asks the machine to have tmux
                    // fully redraw the affected clients (RefreshAttach).
                    let resync_manager = state.manager.clone();
                    let resync_mid = machine_id.clone();
                    let (resync_tx, mut resync_rx) = mpsc::channel::<String>(64);
                    let resync_task = tokio::spawn(async move {
                        // Wait for the drop burst to settle so the redraw
                        // lands after the last dropped frame; cap the wait
                        // so an endless burst still repairs periodically.
                        const SETTLE: Duration = Duration::from_millis(300);
                        const MAX_WAIT: Duration = Duration::from_secs(5);
                        while let Some(first) = resync_rx.recv().await {
                            let mut pending: std::collections::HashSet<String> =
                                std::collections::HashSet::from([first]);
                            let deadline = tokio::time::Instant::now() + MAX_WAIT;
                            loop {
                                if tokio::time::Instant::now() >= deadline {
                                    break;
                                }
                                match tokio::time::timeout(SETTLE, resync_rx.recv()).await {
                                    Ok(Some(attach_id)) => {
                                        pending.insert(attach_id);
                                    }
                                    Ok(None) => return,
                                    Err(_) => break, // quiet — burst is over
                                }
                            }
                            for attach_id in pending {
                                let _ = resync_manager
                                    .send_to_machine(
                                        &resync_mid,
                                        HubToMachine::RefreshAttach { attach_id },
                                    )
                                    .await;
                            }
                        }
                    });

                    // Handle incoming messages from machine
                    let router = state.router.clone();
                    let frame_manager = state.manager.clone();
                    let frame_machine_id = machine_id.clone();
                    let mut recv_task = tokio::spawn(async move {
                        while let Some(Ok(msg)) = receiver.next().await {
                            match msg {
                                Message::Text(text) => {
                                    let Ok(machine_msg) =
                                        serde_json::from_str::<MachineToHub>(&text)
                                    else {
                                        continue;
                                    };
                                    if ctrl_tx.send(machine_msg).await.is_err() {
                                        break;
                                    }
                                }
                                Message::Binary(data) if data.first() == Some(&AGENT_BROWSER_FRAME_MAGIC) => {
                                    match decode_agent_browser_frame(&data) {
                                        Ok((browser_id, meta, jpeg)) => {
                                            frame_manager
                                                .agent_browser_frame(
                                                    &frame_machine_id,
                                                    &browser_id,
                                                    meta,
                                                    jpeg,
                                                )
                                                .await;
                                        }
                                        Err(error) => {
                                            tracing::warn!(
                                                "Failed to decode agent browser frame: {}",
                                                error
                                            );
                                        }
                                    }
                                }
                                Message::Binary(data) => {
                                    match decode_attach_output_frame(&data) {
                                        Ok((attach_id, payload)) => {
                                            if let Some(sender) = router.lookup_sender(&attach_id) {
                                                // Never let a single slow browser
                                                // backpressure the entire machine→hub
                                                // recv loop. Drop on Full; treat
                                                // Closed as "browser is gone, the
                                                // upcoming CloseAttach will reach
                                                // the machine."
                                                use tokio::sync::mpsc::error::TrySendError;
                                                match sender.0.try_send(payload) {
                                                    Ok(()) => {}
                                                    Err(TrySendError::Full(_))
                                                        if router.is_compressed(&attach_id) =>
                                                    {
                                                        // A compressed stream cannot lose a
                                                        // frame: every later one would inflate
                                                        // against the wrong window, and the
                                                        // browser would show garbage until it
                                                        // reconnected on its own — if ever.
                                                        // Cut it now. Dropping the sender ends
                                                        // that browser's send task, its socket
                                                        // closes, and the reconnect it makes
                                                        // starts a fresh stream and a full
                                                        // redraw.
                                                        tracing::warn!(
                                                            attach_id = %attach_id,
                                                            "resetting attach: browser too slow for its compressed stream"
                                                        );
                                                        router.unregister(&attach_id);
                                                    }
                                                    Err(TrySendError::Full(_)) => {
                                                        tracing::warn!(
                                                            attach_id = %attach_id,
                                                            "dropping attach output: browser channel full"
                                                        );
                                                        // Schedule a tmux redraw for this
                                                        // client once the burst settles —
                                                        // dropped bytes can't be replayed.
                                                        let _ =
                                                            resync_tx.try_send(attach_id.clone());
                                                    }
                                                    Err(TrySendError::Closed(_)) => {
                                                        tracing::debug!(
                                                            attach_id = %attach_id,
                                                            "dropping attach output: browser channel closed"
                                                        );
                                                    }
                                                }
                                            }
                                        }
                                        Err(error) => {
                                            tracing::warn!(
                                                "Failed to decode attach output frame: {}",
                                                error
                                            );
                                        }
                                    }
                                }
                                Message::Close(_) => break,
                                _ => {}
                            }
                        }
                    });

                    tokio::select! {
                        _ = &mut send_task => {},
                        _ = &mut recv_task => {},
                    }
                    // JoinHandle drop doesn't cancel; abort the loser so it
                    // doesn't keep half the WS alive after the other side
                    // already gave up. Aborting recv_task drops ctrl_tx,
                    // which lets control_task drain and exit on its own;
                    // abort it anyway so a wedged handler can't outlive the
                    // connection.
                    send_task.abort();
                    recv_task.abort();
                    control_task.abort();
                    resync_task.abort();

                    (machine_id, conn_id)
                }
                _ => return,
            }
        }
        _ => return,
    };

    // Machine disconnected — cleanup ONLY if this connection is still current
    // (a fast reconnect may already have replaced it with a newer conn_id).
    let was_current = state
        .manager
        .unregister_machine(&machine_id, &conn_id)
        .await;
    if was_current {
        if let Ok(conn) = state.db.get() {
            let _ = db::machines::update_machine_status(&conn, &machine_id, "offline");
        }
        let dropped = state.router.drop_machine(&machine_id);
        if !dropped.is_empty() {
            tracing::info!(
                "dropped {} attach routing entries for offline machine {}",
                dropped.len(),
                machine_id
            );
        }
    }
    tracing::info!(
        "Machine {} disconnected (conn={})",
        machine_id,
        &conn_id[..8]
    );
}

/// Authenticate a machine by checking its secret against the DB hash.
/// In dev mode, allows empty secrets or machines not in DB.
async fn authenticate_machine(
    state: &AppState,
    machine_id: &str,
    machine_secret: &str,
) -> Result<Option<String>, ()> {
    // In dev mode, allow unauthenticated machines
    if state.dev_mode && machine_secret.is_empty() {
        return Ok(None);
    }

    let conn = match state.db.get() {
        Ok(c) => c,
        Err(_) => return if state.dev_mode { Ok(None) } else { Err(()) },
    };

    match db::machines::find_machine_by_id(&conn, machine_id) {
        Ok(Some(machine)) => {
            if auth::verify_password(machine_secret, &machine.machine_secret_hash).unwrap_or(false)
            {
                Ok(Some(machine.user_id))
            } else {
                Err(())
            }
        }
        Ok(None) => {
            // Machine not in DB — allow in dev mode
            if state.dev_mode {
                Ok(None)
            } else {
                Err(())
            }
        }
        Err(_) => {
            if state.dev_mode {
                Ok(None)
            } else {
                Err(())
            }
        }
    }
}

// ── Browser events WebSocket ──

async fn events_handler(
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
    let after_seq = params
        .get("after_seq")
        .and_then(|value| value.parse::<u64>().ok())
        .filter(|&seq| seq > 0);
    ws.on_upgrade(move |socket| handle_events(socket, user_id, device_id, after_seq, state))
}

async fn handle_events(
    socket: WebSocket,
    user_id: Option<String>,
    device_id: String,
    after_seq: Option<u64>,
    state: AppState,
) {
    let session_user_id = user_id.clone();

    if let (Some(user_id), false) = (session_user_id.as_deref(), device_id.is_empty()) {
        state.manager.register_device(user_id, &device_id);
    }

    let (mut sender, mut receiver) = socket.split();
    let subscription = match (session_user_id.as_deref(), after_seq) {
        (Some(user_id), Some(seq)) => state.manager.subscribe_events_after(user_id, seq),
        (Some(user_id), None) => state.manager.subscribe_events_live(user_id),
        (None, Some(seq)) => state.manager.subscribe_public_events_after(seq),
        (None, None) => state.manager.subscribe_public_events_live(),
    };
    if subscription.requires_resync {
        schedule_device_disconnect_cleanup(&state, session_user_id.as_deref(), &device_id);
        return;
    }
    let replay = subscription.replay;
    let mut rx = subscription.receiver;
    let event_user_id = session_user_id.clone();
    let lag_device_id = device_id.clone();
    let (event_out_tx, mut event_out_rx) = mpsc::channel::<Message>(64);
    let (pong_out_tx, mut pong_out_rx) = mpsc::channel::<Message>(16);
    let (transcript_out_tx, mut transcript_out_rx) = mpsc::channel::<String>(32);

    let mut writer_task = tokio::spawn(async move {
        let mut events_open = true;
        let mut pongs_open = true;
        let mut transcripts_open = true;
        while events_open || pongs_open || transcripts_open {
            let next = tokio::select! {
                biased;
                msg = pong_out_rx.recv(), if pongs_open => match msg {
                    Some(message) => Some(message),
                    None => {
                        pongs_open = false;
                        None
                    }
                },
                msg = transcript_out_rx.recv(), if transcripts_open => match msg {
                    Some(json) => Some(Message::Text(json.into())),
                    None => {
                        transcripts_open = false;
                        None
                    }
                },
                msg = event_out_rx.recv(), if events_open => match msg {
                    Some(message) => Some(message),
                    None => {
                        events_open = false;
                        None
                    }
                },
            };
            if let Some(message) = next {
                if sender.send(message).await.is_err() {
                    break;
                }
            }
        }
    });

    // Task: forward events to browser
    let mut send_task = tokio::spawn(async move {
        for envelope in replay {
            let msg = serde_json::to_string(&envelope).unwrap();
            if event_out_tx.send(Message::Text(msg.into())).await.is_err() {
                return;
            }
        }

        loop {
            match rx.recv().await {
                Ok(envelope) => {
                    if let Some(target_user_id) = envelope.target_user_id.as_deref() {
                        if event_user_id.as_deref() != Some(target_user_id) {
                            continue;
                        }
                    }
                    let msg = serde_json::to_string(&BrowserEventEnvelope {
                        seq: envelope.seq,
                        event: envelope.event,
                    })
                    .unwrap();
                    if event_out_tx.send(Message::Text(msg.into())).await.is_err() {
                        break;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                Err(tokio::sync::broadcast::error::RecvError::Lagged(skipped)) => {
                    tracing::warn!(
                        "Events stream lagged by {} messages for device {}, forcing resync",
                        skipped,
                        if lag_device_id.is_empty() {
                            "<unknown>"
                        } else {
                            &lag_device_id
                        }
                    );
                    break;
                }
            }
        }
    });

    // Task: respond to per-connection pings, handle transcript subscriptions, and detect client disconnect.
    let active_transcript_subs: std::sync::Arc<tokio::sync::Mutex<Vec<(String, String, u64)>>> =
        std::sync::Arc::new(tokio::sync::Mutex::new(Vec::new()));
    let recv_subs = active_transcript_subs.clone();
    let recv_manager = state.manager.clone();
    let recv_user_id = session_user_id.clone();
    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            match msg {
                Message::Text(text) => {
                    let Ok(client_msg) =
                        serde_json::from_str::<BrowserEventsClientMessage>(&text)
                    else {
                        continue;
                    };
                    match client_msg {
                        BrowserEventsClientMessage::Ping { t } => {
                            let pong = serde_json::to_string(&BrowserEventsPong { t }).unwrap();
                            if pong_out_tx.send(Message::Text(pong.into())).await.is_err() {
                                break;
                            }
                        }
                        BrowserEventsClientMessage::SubscribeTranscript {
                            machine_id,
                            terminal_id,
                            after,
                        } => {
                            // Replace any existing subscription for this exact (machine_id, terminal_id)
                            let prev_ids: Vec<u64> = {
                                let mut subs = recv_subs.lock().await;
                                let mut removed = Vec::new();
                                subs.retain(|(m, t, id)| {
                                    if m == &machine_id && t == &terminal_id {
                                        removed.push(*id);
                                        false
                                    } else {
                                        true
                                    }
                                });
                                removed
                            };
                            for old_id in prev_ids {
                                recv_manager
                                    .unsubscribe_transcript(&machine_id, &terminal_id, old_id)
                                    .await;
                            }
                            if let Some(sub_id) = recv_manager
                                .subscribe_transcript(
                                    recv_user_id.as_deref(),
                                    &machine_id,
                                    &terminal_id,
                                    after,
                                    transcript_out_tx.clone(),
                                )
                                .await
                            {
                                recv_subs
                                    .lock()
                                    .await
                                    .push((machine_id, terminal_id, sub_id));
                            }
                        }
                        BrowserEventsClientMessage::UnsubscribeTranscript {
                            machine_id,
                            terminal_id,
                        } => {
                            let removed: Vec<u64> = {
                                let mut subs = recv_subs.lock().await;
                                let mut ids = Vec::new();
                                subs.retain(|(m, t, id)| {
                                    if m == &machine_id && t == &terminal_id {
                                        ids.push(*id);
                                        false
                                    } else {
                                        true
                                    }
                                });
                                ids
                            };
                            for id in removed {
                                recv_manager
                                    .unsubscribe_transcript(&machine_id, &terminal_id, id)
                                    .await;
                            }
                        }
                    }
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
    });

    tokio::select! {
        _ = &mut writer_task => {},
        _ = &mut send_task => {},
        _ = &mut recv_task => {},
    }
    writer_task.abort();
    send_task.abort();
    recv_task.abort();

    for (machine_id, terminal_id, sub_id) in active_transcript_subs.lock().await.drain(..) {
        state
            .manager
            .unsubscribe_transcript(&machine_id, &terminal_id, sub_id)
            .await;
    }

    schedule_device_disconnect_cleanup(&state, session_user_id.as_deref(), &device_id);
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/ws/machine", get(machine_ws_handler))
        .route(
            "/ws/terminal/{machine_id}/{terminal_id}",
            get(terminal_ws_handler),
        )
        .route(
            "/ws/terminals-mux",
            get(crate::ws_mux::terminals_mux_ws_handler),
        )
        .route("/ws/terminal-previews", get(terminal_previews_ws_handler))
        .route(
            "/ws/agent-browser/{machine_id}/{browser_id}",
            get(agent_browser_ws_handler),
        )
        .route("/ws/events", get(events_handler))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn binary_frames_dispatch_on_their_magic_byte() {
        let agent = Bytes::from(offdesk_protocol::encode_agent_browser_frame(
            "b1",
            b"{}",
            &[0xFF, 0xD8],
        ));
        let attach = Bytes::from(offdesk_protocol::encode_attach_output_frame("a1", b"hi"));
        assert_eq!(agent.first(), Some(&AGENT_BROWSER_FRAME_MAGIC));
        assert_ne!(attach.first(), Some(&AGENT_BROWSER_FRAME_MAGIC));
        assert!(decode_agent_browser_frame(&agent).is_ok());
        assert!(decode_agent_browser_frame(&attach).is_err());
        assert!(decode_attach_output_frame(&agent).is_err());
    }

    #[test]
    fn viewer_wire_format_and_params() {
        let frame = Frame {
            meta: Bytes::from_static(b"{\"a\":1}"),
            jpeg: Bytes::from_static(&[0xFF, 0xD8]),
        };
        let bytes = viewer_frame_bytes(&frame);
        assert_eq!(&bytes[..2], &[0, 7]);
        assert_eq!(&bytes[2..9], b"{\"a\":1}");
        assert_eq!(&bytes[9..], &[0xFF, 0xD8]);
        assert_eq!(viewer_params(None, None, None), Params::default());
        let p = viewer_params(Some(640), Some(9000), Some(5));
        assert_eq!((p.max_width, p.max_height, p.quality), (640, 1920, 20));
        assert!(matches!(
            serde_json::from_str::<AgentBrowserViewerMessage>(r#"{"type":"ack"}"#),
            Ok(AgentBrowserViewerMessage::Ack)
        ));
        assert!(matches!(
            serde_json::from_str::<AgentBrowserViewerMessage>(
                r#"{"type":"params","max_width":640,"max_height":400,"quality":50}"#
            ),
            Ok(AgentBrowserViewerMessage::Params { max_width: Some(640), .. })
        ));
        assert!(matches!(
            serde_json::from_str::<AgentBrowserViewerMessage>(
                r#"{"type":"input","event":{"kind":"text","text":"hi"}}"#
            ),
            Ok(AgentBrowserViewerMessage::Input {
                event: offdesk_protocol::AgentBrowserInputEvent::Text { .. }
            })
        ));
        // The toolbar and dialog answers travel as input too.
        assert!(matches!(
            serde_json::from_str::<AgentBrowserViewerMessage>(
                r#"{"type":"input","event":{"kind":"navigate","action":"back"}}"#
            ),
            Ok(AgentBrowserViewerMessage::Input {
                event: offdesk_protocol::AgentBrowserInputEvent::Navigate { .. }
            })
        ));
        assert!(matches!(
            serde_json::from_str::<AgentBrowserViewerMessage>(
                r#"{"type":"input","event":{"kind":"dialog","accept":false}}"#
            ),
            Ok(AgentBrowserViewerMessage::Input {
                event: offdesk_protocol::AgentBrowserInputEvent::Dialog { .. }
            })
        ));
        // Unknown event kinds are ignored, not fatal.
        assert!(serde_json::from_str::<AgentBrowserViewerMessage>(
            r#"{"type":"input","event":{"kind":"gamepad"}}"#
        )
        .is_err());
    }

    #[test]
    fn watcher_cannot_send_command_input() {
        assert!(!client_message_allowed(
            &ClientMessage::CommandInput {
                data: "echo nope\r".to_string(),
            },
            "watcher-device",
            false,
            true,
        ));
    }

    #[test]
    fn controller_can_send_command_input() {
        assert!(client_message_allowed(
            &ClientMessage::CommandInput {
                data: "echo ok\r".to_string(),
            },
            "controller-device",
            true,
            true,
        ));
    }

    #[test]
    fn authenticated_sessions_without_device_id_cannot_send_terminal_input() {
        assert!(!client_message_allowed(
            &ClientMessage::Input {
                data: "ls\r".to_string(),
            },
            "",
            false,
            true,
        ));
    }

    #[test]
    fn unauthenticated_dev_sessions_can_still_send_terminal_input() {
        assert!(client_message_allowed(
            &ClientMessage::Input {
                data: "ls\r".to_string(),
            },
            "",
            false,
            false,
        ));
    }

    #[test]
    fn authenticated_input_from_a_non_controller_claims_control() {
        assert!(client_message_claims_control(
            &ClientMessage::Input {
                data: "ls\r".to_string(),
            },
            "watcher-device",
            false,
            true,
        ));
    }

    #[test]
    fn resize_from_a_non_controller_does_not_claim_control() {
        assert!(!client_message_claims_control(
            &ClientMessage::Resize {
                cols: 120,
                rows: 40
            },
            "watcher-device",
            false,
            true,
        ));
    }

    #[test]
    fn terminal_response_from_a_non_controller_is_forwarded_without_claiming_control() {
        let message = ClientMessage::TerminalResponse {
            data: "\u{1b}]10;rgb:ffff/ffff/ffff\u{1b}\\".to_string(),
        };

        assert!(client_message_allowed(
            &message,
            "watcher-device",
            false,
            true,
        ));
        assert!(!client_message_claims_control(
            &message,
            "watcher-device",
            false,
            true,
        ));
    }

    #[test]
    fn authenticated_input_without_a_device_id_does_not_claim_control() {
        assert!(!client_message_claims_control(
            &ClientMessage::Input {
                data: "ls\r".to_string(),
            },
            "",
            false,
            true,
        ));
    }

    #[test]
    fn upload_messages_are_controller_only_and_claim_control() {
        let messages = [
            ClientMessage::UploadBegin {
                upload_id: "u".into(),
                filename: "a.bin".into(),
                mime: "application/octet-stream".into(),
                size: 1,
            },
            ClientMessage::UploadChunk {
                upload_id: "u".into(),
                index: 0,
                data: "AA==".into(),
            },
            ClientMessage::UploadEnd {
                upload_id: "u".into(),
            },
            ClientMessage::UploadAbort {
                upload_id: "u".into(),
            },
        ];
        for message in &messages {
            assert!(!client_message_allowed(message, "watcher", false, true));
            assert!(client_message_allowed(message, "controller", true, true));
            assert!(client_message_claims_control(
                message, "watcher", false, true
            ));
            assert!(!client_message_claims_control(message, "", false, true));
        }
    }

    #[test]
    fn upload_client_messages_parse_and_replies_use_the_wire_names() {
        use crate::machine_manager::{UploadFailure, UploadReply};
        let parsed: ClientMessage = serde_json::from_str(
            r#"{"type":"upload_chunk","upload_id":"u","index":2,"data":"AA=="}"#,
        )
        .unwrap();
        assert!(matches!(
            parsed,
            ClientMessage::UploadChunk { index: 2, .. }
        ));

        let ack = upload_reply_frame(
            "u",
            Ok(UploadReply::Ack {
                upload_id: "u".into(),
                received: 5,
            }),
        );
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&ack).unwrap(),
            serde_json::json!({"type":"upload_progress","upload_id":"u","received":5})
        );
        let err = upload_reply_frame(
            "u",
            Err(UploadFailure::Machine {
                upload_id: "u".into(),
                code: offdesk_protocol::UploadErrorCode::NoSpace,
                message: "full".into(),
            }),
        );
        assert!(err.contains(r#""code":"no_space""#));
        let timeout = upload_reply_frame("u", Err(UploadFailure::Timeout));
        assert!(timeout.contains(r#""code":"timeout""#) && timeout.contains(r#""upload_id":"u""#));
    }

    #[tokio::test]
    async fn agent_transcript_delta_is_relayed_to_owner_events_ws_and_not_other_users() {
        let pool = crate::db::create_pool(":memory:").unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
        }
        let manager = crate::machine_manager::MachineManager::new(pool);

        let info = offdesk_protocol::MachineInfo {
            id: "m-1".into(),
            name: "workstation".into(),
            os: "linux".into(),
            home_dir: "/home/dev".into(),
            production: false,
        };
        let (_conn_id, _cmd_rx) = manager
            .register_machine_with_capabilities(info, Some("user-a".into()), vec![])
            .await;

        let mut owner_sub = manager.subscribe_events_after("user-a", 0);
        let mut other_sub = manager.subscribe_events_after("user-b", 0);

        // Also subscribe via explicit `subscribe_transcript` to verify backward-compat delivery.
        let (tx_sub, mut rx_sub) = mpsc::channel::<String>(8);
        let sub_id = manager
            .subscribe_transcript(Some("user-a"), "m-1", "term-1", None, tx_sub)
            .await
            .expect("owner can subscribe");

        let msg = offdesk_protocol::AgentMessage {
            id: "64:0".into(),
            role: offdesk_protocol::AgentMessageRole::Agent,
            text: "Delta push works".into(),
            at_ms: Some(1_735_000_000_000),
            tool_name: None,
            questions: None,
            plan: None,
        };
        let usage = offdesk_protocol::SessionUsageSummary {
            model: Some("claude-sonnet-4-6".into()),
            context_tokens: Some(12_000),
            context_window: Some(1_000_000),
            context_percent: Some(1.2),
            ..Default::default()
        };

        manager
            .handle_machine_message(
                "m-1",
                MachineToHub::AgentTranscriptDelta {
                    terminal_id: "term-1".into(),
                    messages: vec![msg.clone()],
                    found: true,
                    reset: false,
                    usage: Some(usage.clone()),
                    swarm_members: vec![],
                    swarm_overview: None,
                },
            )
            .await;

        // Owning user receives the event envelope that `/ws/events` serializes directly.
        let envelope = tokio::time::timeout(Duration::from_secs(1), owner_sub.receiver.recv())
            .await
            .expect("owner receives event")
            .expect("channel open");
        assert_eq!(envelope.target_user_id.as_deref(), Some("user-a"));
        let wire = serde_json::to_value(&BrowserEventEnvelope {
            seq: envelope.seq,
            event: envelope.event,
        })
        .unwrap();
        assert_eq!(wire["event"]["type"], "agent_transcript_delta");
        assert_eq!(wire["event"]["machine_id"], "m-1");
        assert_eq!(wire["event"]["terminal_id"], "term-1");
        assert_eq!(wire["event"]["reset"], false);
        assert_eq!(wire["event"]["messages"][0]["text"], "Delta push works");
        assert_eq!(wire["event"]["usage"]["model"], "claude-sonnet-4-6");

        // Explicit `subscribe_transcript` channel also receives the backward-compatible delta.
        let sub_json = tokio::time::timeout(Duration::from_secs(1), rx_sub.recv())
            .await
            .expect("sub receives delta")
            .expect("sub channel open");
        let sub_val: serde_json::Value = serde_json::from_str(&sub_json).unwrap();
        assert_eq!(sub_val["type"], "transcript_delta");
        assert_eq!(sub_val["terminal_id"], "term-1");
        assert_eq!(sub_val["messages"][0]["text"], "Delta push works");

        // Other user's `/ws/events` loop filters out envelopes whose target_user_id != user-b.
        let other_env = tokio::time::timeout(Duration::from_secs(1), other_sub.receiver.recv())
            .await
            .expect("broadcast delivers envelope")
            .expect("channel open");
        assert_ne!(other_env.target_user_id.as_deref(), Some("user-b"));

        manager.unsubscribe_transcript("m-1", "term-1", sub_id).await;
    }

    #[tokio::test]
    async fn live_subscription_omits_stale_history_while_after_seq_replays_deltas() {
        let pool = r2d2::Pool::builder()
            .max_size(1)
            .build(r2d2_sqlite::SqliteConnectionManager::memory())
            .unwrap();
        {
            let conn = pool.get().unwrap();
            crate::db::init_db(&conn).unwrap();
        }
        let manager = crate::machine_manager::MachineManager::new(pool);

        // Push a historical AgentSessionEvent before a browser opens `/ws/events`.
        manager.send_event(
            Some("user-a".into()),
            offdesk_protocol::BrowserEvent::AgentSessionEvent {
                session_id: "sess-1".into(),
                seq: 1,
                event: offdesk_protocol::AgentEvent::AgentMessageChunk {
                    text: "stale chunk".into(),
                },
            },
        );

        // Fresh `/ws/events` without `after_seq` uses `subscribe_events_live`: 0 replay frames.
        let mut live = manager.subscribe_events_live("user-a");
        assert!(live.replay.is_empty(), "live subscription must not replay stale history");
        assert!(!live.requires_resync);

        // New events published AFTER subscribing still stream immediately.
        manager.send_event(
            Some("user-a".into()),
            offdesk_protocol::BrowserEvent::AgentSessionEvent {
                session_id: "sess-1".into(),
                seq: 2,
                event: offdesk_protocol::AgentEvent::AgentMessageChunk {
                    text: "live chunk".into(),
                },
            },
        );
        let received = live.receiver.recv().await.expect("live event delivered");
        match received.event {
            offdesk_protocol::BrowserEvent::AgentSessionEvent { seq, .. } => assert_eq!(seq, 2),
            other => panic!("unexpected live event: {other:?}"),
        }

        // Explicit `after_seq > 0` still replays only strictly newer events.
        let delta = manager.subscribe_events_after("user-a", 1);
        assert_eq!(delta.replay.len(), 1);
        assert_eq!(delta.replay[0].seq, 2);
    }
}
