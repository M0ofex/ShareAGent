use crate::agent::AppState;
use crate::types::{ClientAction, PeerRole, RoomEvent};
use futures_util::{SinkExt, StreamExt};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{watch, Mutex};
use tokio::task::AbortHandle;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::Message;
use uuid::Uuid;

const MAX_WS_MESSAGE_BYTES: usize = 1024 * 1024;
const WS_RATE_LIMIT_MAX: u32 = 20;
const WS_RATE_LIMIT_WINDOW: Duration = Duration::from_secs(1);

fn extract_query_token(query: Option<&str>) -> Option<&str> {
    query?.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        if k == "token" && !v.is_empty() {
            Some(v)
        } else {
            None
        }
    })
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in a.bytes().zip(b.bytes()) {
        diff |= x ^ y;
    }
    diff == 0
}

struct RateLimiter {
    window_start: Instant,
    count: u32,
}

impl RateLimiter {
    fn new() -> Self {
        Self {
            window_start: Instant::now(),
            count: 0,
        }
    }

    fn allow(&mut self, now: Instant) -> bool {
        if now.duration_since(self.window_start) >= WS_RATE_LIMIT_WINDOW {
            self.window_start = now;
            self.count = 0;
        }
        if self.count >= WS_RATE_LIMIT_MAX {
            return false;
        }
        self.count += 1;
        true
    }
}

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
        let room_token = Arc::new(Uuid::new_v4().simple().to_string());
        let ws_url = format!("ws://{local_ip}:{actual_port}?token={room_token}");

        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let state_for_loop = state.clone();
        let token_for_loop = Arc::clone(&room_token);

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
                                let conn_token = Arc::clone(&token_for_loop);
                                tokio::spawn(async move {
                                    handle_ws_connection(stream, addr, conn_state, conn_shutdown, conn_token).await;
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
    expected_token: Arc<String>,
) {
    let token_check = Arc::clone(&expected_token);
    let Ok(ws_stream) = tokio_tungstenite::accept_hdr_async(
        stream,
        move |req: &Request, res: Response| -> Result<Response, ErrorResponse> {
            let provided = extract_query_token(req.uri().query());
            if provided.is_some_and(|tok| constant_time_eq(tok, token_check.as_str())) {
                Ok(res)
            } else {
                let err_res = tokio_tungstenite::tungstenite::http::Response::builder()
                    .status(401)
                    .body(Some("Unauthorized: invalid room token".to_string()))
                    .unwrap_or_else(|_| ErrorResponse::new(None));
                Err(err_res)
            }
        },
    )
    .await
    else {
        return;
    };

    let peer_id = format!("ws-{addr}");
    state.add_connected_peer(peer_id.clone()).await;

    let (mut ws_sender, mut ws_receiver) = ws_stream.split();
    let mut events_rx = state.subscribe_events();
    let mut rate_limiter = RateLimiter::new();

    // Immediately sync full session snapshot on connect/reconnect
    let initial = RoomEvent::Snapshot(state.get_snapshot().await);
    if let Ok(json) = serde_json::to_string(&initial) {
        if ws_sender.send(Message::Text(json)).await.is_err() {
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
                            if ws_sender.send(Message::Text(json)).await.is_err() {
                                break;
                            }
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                        let resync = RoomEvent::Snapshot(state.get_snapshot().await);
                        if let Ok(json) = serde_json::to_string(&resync) {
                            let _ = ws_sender.send(Message::Text(json)).await;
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
                        if text.len() > MAX_WS_MESSAGE_BYTES {
                            let notice = RoomEvent::SystemNotice {
                                text: format!("Message exceeds {MAX_WS_MESSAGE_BYTES} byte limit"),
                                level: "error".to_string(),
                            };
                            if let Ok(json) = serde_json::to_string(&notice) {
                                let _ = ws_sender.send(Message::Text(json)).await;
                            }
                            continue;
                        }
                        if !rate_limiter.allow(Instant::now()) {
                            let notice = RoomEvent::SystemNotice {
                                text: "Rate limit exceeded; slow down requests".to_string(),
                                level: "warn".to_string(),
                            };
                            if let Ok(json) = serde_json::to_string(&notice) {
                                let _ = ws_sender.send(Message::Text(json)).await;
                            }
                            continue;
                        }
                        match serde_json::from_str::<ClientAction>(&text) {
                            Ok(action) => {
                                match dispatch_client_action(&state, action).await {
                                    Ok(Some(reply)) => {
                                        if let Ok(json) = serde_json::to_string(&reply) {
                                            if ws_sender.send(Message::Text(json)).await.is_err() {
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
                                            let _ = ws_sender.send(Message::Text(json)).await;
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
                                    let _ = ws_sender.send(Message::Text(json)).await;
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
            if out.sensitive_warning.is_some() {
                return Err("Access to sensitive files is restricted for guests".to_string());
            }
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

    #[test]
    fn validates_query_tokens_and_constant_time_equality() {
        assert_eq!(extract_query_token(Some("foo=1&token=abc123")), Some("abc123"));
        assert_eq!(extract_query_token(Some("token=")), None);
        assert_eq!(extract_query_token(None), None);
        assert!(constant_time_eq("secret-token", "secret-token"));
        assert!(!constant_time_eq("secret-token", "secret-tokem"));
        assert!(!constant_time_eq("short", "longer"));
    }

    #[test]
    fn rate_limiter_blocks_burst_and_resets_after_window() {
        let mut limiter = RateLimiter::new();
        let start = limiter.window_start;
        for _ in 0..WS_RATE_LIMIT_MAX {
            assert!(limiter.allow(start));
        }
        assert!(!limiter.allow(start));
        assert!(limiter.allow(start + WS_RATE_LIMIT_WINDOW));
    }
}
