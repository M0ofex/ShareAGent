use crate::agent::AppState;
use crate::types::{ClientAction, PeerRole, RoomEvent};
use futures_util::{SinkExt, StreamExt};
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{watch, Mutex};
use tokio::task::AbortHandle;
use tokio_tungstenite::tungstenite::Message;

struct WsServerHandle {
    shutdown_tx: watch::Sender<bool>,
    accept_abort: AbortHandle,
}

#[derive(Clone, Default)]
pub struct WsHub {
    running: Arc<Mutex<Option<WsServerHandle>>>,
}

impl WsHub {
    pub fn new() -> Self {
        Self {
            running: Arc::new(Mutex::new(None)),
        }
    }

    pub async fn start(&self, state: AppState, port: u16) -> Result<String, String> {
        self.stop(&state).await?;

        let bind_addr = format!("0.0.0.0:{port}");
        let listener = TcpListener::bind(&bind_addr)
            .await
            .map_err(|e| format!("Failed binding WebSocket server on {bind_addr}: {e}"))?;

        let actual_port = listener
            .local_addr()
            .map(|a| a.port())
            .unwrap_or(port);

        let local_ip = local_ip_address::local_ip()
            .map(|ip| ip.to_string())
            .unwrap_or_else(|_| "127.0.0.1".to_string());
        let ws_url = format!("ws://{local_ip}:{actual_port}");

        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let state_for_loop = state.clone();

        let join = tokio::spawn(async move {
            loop {
                tokio::select! {
                    changed = shutdown_rx.changed() => {
                        if changed.is_err() || *shutdown_rx.borrow() {
                            break;
                        }
                    }
                    accept_res = listener.accept() => {
                        match accept_res {
                            Ok((stream, addr)) => {
                                let conn_state = state_for_loop.clone();
                                let conn_shutdown = shutdown_rx.clone();
                                tokio::spawn(async move {
                                    handle_ws_connection(stream, addr, conn_state, conn_shutdown).await;
                                });
                            }
                            Err(_) => break,
                        }
                    }
                }
            }
        });

        let mut guard = self.running.lock().await;
        *guard = Some(WsServerHandle {
            shutdown_tx,
            accept_abort: join.abort_handle(),
        });

        state.emit_event(RoomEvent::SystemNotice {
            text: format!("WebSocket room host listening at {ws_url}"),
            level: "info".to_string(),
        });

        Ok(ws_url)
    }

    pub async fn stop(&self, state: &AppState) -> Result<(), String> {
        let handle = {
            let mut guard = self.running.lock().await;
            guard.take()
        };
        if let Some(h) = handle {
            let _ = h.shutdown_tx.send(true);
            h.accept_abort.abort();
            state.clear_connected_peers().await;
            state.emit_event(RoomEvent::SystemNotice {
                text: "WebSocket room host stopped.".to_string(),
                level: "info".to_string(),
            });
        }
        Ok(())
    }
}

async fn handle_ws_connection(
    stream: TcpStream,
    addr: SocketAddr,
    state: AppState,
    mut shutdown_rx: watch::Receiver<bool>,
) {
    let Ok(ws_stream) = tokio_tungstenite::accept_async(stream).await else {
        return;
    };

    let peer_id = format!("ws-{addr}");
    state.add_connected_peer(peer_id.clone()).await;

    let (mut ws_sender, mut ws_receiver) = ws_stream.split();
    let mut events_rx = state.subscribe_events();

    // Immediately sync full session snapshot on connect/reconnect
    let initial = RoomEvent::Snapshot(state.get_snapshot().await);
    if let Ok(json) = serde_json::to_string(&initial) {
        if ws_sender.send(Message::Text(json.into())).await.is_err() {
            state.remove_connected_peer(&peer_id).await;
            return;
        }
    }

    loop {
        tokio::select! {
            changed = shutdown_rx.changed() => {
                if changed.is_err() || *shutdown_rx.borrow() {
                    break;
                }
            }
            ev_res = events_rx.recv() => {
                match ev_res {
                    Ok(ev) => {
                        if let Ok(json) = serde_json::to_string(&ev) {
                            if ws_sender.send(Message::Text(json.into())).await.is_err() {
                                break;
                            }
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                        let resync = RoomEvent::Snapshot(state.get_snapshot().await);
                        if let Ok(json) = serde_json::to_string(&resync) {
                            let _ = ws_sender.send(Message::Text(json.into())).await;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
            msg_opt = ws_receiver.next() => {
                let Some(msg_res) = msg_opt else {
                    break;
                };
                let Ok(msg) = msg_res else {
                    break;
                };
                match msg {
                    Message::Text(text) => {
                        match serde_json::from_str::<ClientAction>(&text) {
                            Ok(action) => {
                                match dispatch_client_action(&state, action).await {
                                    Ok(Some(reply)) => {
                                        if let Ok(json) = serde_json::to_string(&reply) {
                                            if ws_sender.send(Message::Text(json.into())).await.is_err() {
                                                break;
                                            }
                                        }
                                    }
                                    Ok(None) => {}
                                    Err(err) => {
                                        let notice = RoomEvent::SystemNotice {
                                            text: err,
                                            level: "error".to_string(),
                                        };
                                        if let Ok(json) = serde_json::to_string(&notice) {
                                            let _ = ws_sender.send(Message::Text(json.into())).await;
                                        }
                                    }
                                }
                            }
                            Err(e) => {
                                let notice = RoomEvent::SystemNotice {
                                    text: format!("Invalid client action JSON: {e}"),
                                    level: "error".to_string(),
                                };
                                if let Ok(json) = serde_json::to_string(&notice) {
                                    let _ = ws_sender.send(Message::Text(json.into())).await;
                                }
                            }
                        }
                    }
                    Message::Close(_) => break,
                    Message::Ping(payload) => {
                        let _ = ws_sender.send(Message::Pong(payload)).await;
                    }
                    _ => {}
                }
            }
        }
    }

    state.remove_connected_peer(&peer_id).await;
}

pub async fn dispatch_client_action(
    state: &AppState,
    action: ClientAction,
) -> Result<Option<RoomEvent>, String> {
    crate::logger::log_info("transport", format!("Guest action: {:?}", std::mem::discriminant(&action)));
    match action {
        ClientAction::RequestSnapshot => {
            let snap = state.get_snapshot().await;
            Ok(Some(RoomEvent::Snapshot(snap)))
        }
        ClientAction::SendPrompt {
            author_label,
            content,
            attachments,
        } => {
            state
                .send_prompt(PeerRole::Guest, author_label, content, attachments)
                .await?;
            Ok(None)
        }
        ClientAction::SetMode { mode } => {
            state.set_mode(mode).await?;
            Ok(None)
        }
        ClientAction::StopGeneration => {
            state.stop_generation().await?;
            Ok(None)
        }
        ClientAction::RetryLastStep => {
            state.retry_last_step().await?;
            Ok(None)
        }
        ClientAction::CompactContext => {
            state.compact_context().await?;
            Ok(None)
        }
        ClientAction::UpsertGuestSlot(mut input) => {
            input.owner = PeerRole::Guest;
            state.upsert_provider_slot(input).await?;
            Ok(None)
        }
        ClientAction::SwitchSlot { slot_id } => {
            state.switch_provider_slot(slot_id).await?;
            Ok(None)
        }
        ClientAction::ListFiles { request_id } => {
            let tree = state.list_workspace_files().await?;
            Ok(Some(RoomEvent::FileTreeResult { request_id, tree }))
        }
        ClientAction::ReadFile { request_id, path } => {
            let out = state.read_workspace_file(path).await?;
            Ok(Some(RoomEvent::FileReadResult {
                request_id,
                path: out.path,
                content: out.content,
                sensitive_warning: out.sensitive_warning,
            }))
        }
        ClientAction::PreviewHttpRequest { request_id, path } => {
            let res = state.fetch_preview_proxy(path).await?;
            Ok(Some(RoomEvent::PreviewHttpResponse {
                request_id,
                status: res.status,
                content_type: res.content_type,
                body_base64: res.body_base64,
            }))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[tokio::test]
    async fn dispatches_snapshot_and_mode_actions_uniformly() {
        let sink: Arc<dyn Fn(RoomEvent) + Send + Sync> = Arc::new(|_| {});
        let state = AppState::new(sink);

        let snap_ev = dispatch_client_action(&state, ClientAction::RequestSnapshot)
            .await
            .unwrap()
            .expect("RequestSnapshot should return Snapshot event");

        match snap_ev {
            RoomEvent::Snapshot(snap) => assert!(!snap.session_id.is_empty()),
            other => panic!("Expected Snapshot, got {other:?}"),
        }
    }
}
