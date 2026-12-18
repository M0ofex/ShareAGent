use crate::persistence::{
    load_default_session, load_tabs_state, save_default_session, save_tabs_state, PersistedSession,
    PersistedTab, PersistedTabsState,
};
use crate::pool::{
    fetch_available_models, scrub_secret, test_slot_connectivity, ProviderPool, RemoteModelOption,
    DEFAULT_RATE_LIMIT_COOLDOWN_MS,
};
use crate::types::{
    AgentMode, ApprovalRequest, ChangeSource, ChatMessage, CheckpointView, DiffCard, FileNode,
    GitStatusView, MessageAuthor, PeerRole, PreviewState, ProviderSlotInput, ProviderSlotView,
    QueuedPrompt, RoomEvent, SessionSnapshot, TabSummary, TerminalCard, ToolCallCard, TurnState,
};
use crate::workspace::{
    check_tool_approval, configure_preview, execute_tool, fetch_preview_proxy,
    inspect_git_status, is_destructive_git_command, list_files, list_project_scripts,
    mark_agent_write, new_agent_write_tracker, now_millis, read_file, run_auto_verify,
    run_command_streaming, start_workspace_watcher, tool_definitions,
    undo_last_checkpoint as ws_undo_last_checkpoint, AgentWriteTracker, PreviewProxyResult,
    ReadFileOutput, ToolApprovalNeed,
};
use futures_util::StreamExt;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{broadcast, oneshot, watch, Mutex};
use tokio::task::AbortHandle;
use uuid::Uuid;

const AUTO_COMPACT_CHAR_THRESHOLD: usize = 48_000;
const COMPACT_KEEP_RECENT: usize = 6;
const MAX_TOOL_STEPS_PER_TURN: usize = 10;
const MAX_CONSECUTIVE_TOOL_ERRORS: usize = 3;

struct TabSession {
    id: String,
    title: String,
    session_id: String,
    workspace_root: Option<PathBuf>,
    mode: AgentMode,
    messages: Vec<ChatMessage>,
    queue: Vec<QueuedPrompt>,
    turn: TurnState,
    recent_diffs: Vec<DiffCard>,
    checkpoints: Vec<CheckpointView>,
    git_status: GitStatusView,
    preview: PreviewState,
    last_failed_prompt: Option<(PeerRole, String, String, Vec<String>)>,
    active_abort: Option<AbortHandle>,
    cancel_tx: Option<watch::Sender<bool>>,
    pending_approvals: HashMap<String, oneshot::Sender<bool>>,
    write_tracker: AgentWriteTracker,
    watcher: Option<notify::RecommendedWatcher>,
}

impl TabSession {
    fn new(title: Option<String>) -> Self {
        Self {
            id: format!("tab-{}", Uuid::new_v4()),
            title: title
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .unwrap_or_else(|| "New Chat".to_string()),
            session_id: format!("sess-{}", Uuid::new_v4()),
            workspace_root: None,
            mode: AgentMode::Build,
            messages: Vec::new(),
            queue: Vec::new(),
            turn: TurnState::default(),
            recent_diffs: Vec::new(),
            checkpoints: Vec::new(),
            git_status: GitStatusView::default(),
            preview: PreviewState::default(),
            last_failed_prompt: None,
            active_abort: None,
            cancel_tx: None,
            pending_approvals: HashMap::new(),
            write_tracker: new_agent_write_tracker(),
            watcher: None,
        }
    }

    fn derive_title_from_root(root: &Path) -> String {
        root.file_name()
            .and_then(|s| s.to_str())
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| root.display().to_string())
    }

    fn context_char_estimate(&self) -> usize {
        self.messages.iter().map(|m| m.content.len()).sum()
    }

    fn apply_persisted_session(&mut self, persisted: PersistedSession) {
        self.session_id = persisted.session_id;
        if let Some(root) = persisted.workspace_root {
            let pb = PathBuf::from(&root);
            if pb.exists() {
                self.git_status = inspect_git_status(&pb);
                self.title = Self::derive_title_from_root(&pb);
                self.workspace_root = Some(pb);
            }
        }
        self.mode = persisted.mode;
        self.messages = persisted.messages;
        self.checkpoints = persisted.checkpoints;
        self.recent_diffs = persisted.recent_diffs;
        self.preview = configure_preview(
            persisted.preview_port.or(Some(0)),
            persisted.auto_verify_cmd,
        );
    }

    fn summary(&self) -> TabSummary {
        TabSummary {
            id: self.id.clone(),
            title: self.title.clone(),
            workspace_root: self
                .workspace_root
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
            busy: self.turn.busy,
            mode: self.mode,
        }
    }
}

struct SessionInner {
    tabs: Vec<TabSession>,
    active_tab_id: String,
    pool: ProviderPool,
    connected_peers: Vec<String>,
}

impl std::ops::Deref for SessionInner {
    type Target = TabSession;
    fn deref(&self) -> &Self::Target {
        self.tabs
            .iter()
            .find(|t| t.id == self.active_tab_id)
            .unwrap_or(&self.tabs[0])
    }
}

impl std::ops::DerefMut for SessionInner {
    fn deref_mut(&mut self) -> &mut Self::Target {
        let active_id = self.active_tab_id.clone();
        let idx = self
            .tabs
            .iter()
            .position(|t| t.id == active_id)
            .unwrap_or(0);
        &mut self.tabs[idx]
    }
}

impl SessionInner {
    fn new() -> Self {
        let default_tab = TabSession::new(None);
        let default_id = default_tab.id.clone();
        let mut inner = Self {
            tabs: vec![default_tab],
            active_tab_id: default_id,
            pool: ProviderPool::new(),
            connected_peers: Vec::new(),
        };

        if let Ok(Some(tabs_state)) = load_tabs_state() {
            if !tabs_state.tabs.is_empty() {
                let mut restored_tabs = Vec::with_capacity(tabs_state.tabs.len());
                for pt in tabs_state.tabs {
                    let mut tab = TabSession::new(Some(pt.title));
                    tab.id = pt.id;
                    tab.apply_persisted_session(pt.session);
                    restored_tabs.push(tab);
                }
                inner.active_tab_id = if restored_tabs
                    .iter()
                    .any(|t| t.id == tabs_state.active_tab_id)
                {
                    tabs_state.active_tab_id
                } else {
                    restored_tabs[0].id.clone()
                };
                inner.tabs = restored_tabs;
                let restored_slots = tabs_state
                    .provider_slots
                    .into_iter()
                    .map(|ps| ps.into_slot())
                    .collect();
                inner.pool =
                    ProviderPool::from_restored(restored_slots, tabs_state.active_slot_id);
                return inner;
            }
        }

        if let Ok(Some(persisted)) = load_default_session(None) {
            inner.apply_persisted(persisted);
        }
        inner
    }

    fn tab_by_id_mut(&mut self, tab_id: &str) -> Option<&mut TabSession> {
        self.tabs.iter_mut().find(|t| t.id == tab_id)
    }

    fn tab_summaries(&self) -> Vec<TabSummary> {
        self.tabs.iter().map(TabSession::summary).collect()
    }

    fn apply_persisted(&mut self, persisted: PersistedSession) {
        let existing_keys: HashMap<String, String> = self
            .pool
            .slots()
            .iter()
            .filter(|s| !s.api_key.is_empty())
            .map(|s| (s.id.clone(), s.api_key.clone()))
            .collect();

        let restored_slots = persisted
            .provider_slots
            .iter()
            .cloned()
            .map(|ps| {
                let mut slot = ps.into_slot();
                if let Some(k) = existing_keys.get(&slot.id) {
                    slot.api_key = k.clone();
                }
                slot
            })
            .collect();
        self.pool = ProviderPool::from_restored(restored_slots, persisted.active_slot_id.clone());
        let idx = self
            .tabs
            .iter()
            .position(|t| t.id == self.active_tab_id)
            .unwrap_or(0);
        self.tabs[idx].apply_persisted_session(persisted);
    }

    fn snapshot(&mut self) -> SessionSnapshot {
        let providers = self.pool.views();
        let active_slot_id = self.pool.active_slot_id();
        let tab_summaries = self.tab_summaries();
        let active_tab_id = self.active_tab_id.clone();
        let connected_peers = self.connected_peers.clone();

        let idx = self
            .tabs
            .iter()
            .position(|t| t.id == active_tab_id)
            .unwrap_or(0);
        let tab = &mut self.tabs[idx];
        tab.turn.active_slot_id = active_slot_id.clone();
        let project_scripts = tab
            .workspace_root
            .as_deref()
            .map(list_project_scripts)
            .unwrap_or_default();

        SessionSnapshot {
            session_id: tab.session_id.clone(),
            active_tab_id,
            tabs: tab_summaries,
            workspace_root: tab
                .workspace_root
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
            mode: tab.mode,
            messages: tab.messages.clone(),
            queue: tab.queue.clone(),
            turn: tab.turn.clone(),
            providers,
            active_slot_id,
            recent_diffs: tab.recent_diffs.clone(),
            checkpoints: tab.checkpoints.clone(),
            git_status: tab.git_status.clone(),
            preview: tab.preview.clone(),
            project_scripts,
            connected_peers,
            context_char_estimate: tab.context_char_estimate(),
        }
    }

    fn state_meta_event(&mut self) -> RoomEvent {
        let providers = self.pool.views();
        let active_slot_id = self.pool.active_slot_id();
        let tab_summaries = self.tab_summaries();
        let active_tab_id = self.active_tab_id.clone();
        let connected_peers = self.connected_peers.clone();

        let idx = self
            .tabs
            .iter()
            .position(|t| t.id == active_tab_id)
            .unwrap_or(0);
        let tab = &mut self.tabs[idx];
        tab.turn.active_slot_id = active_slot_id.clone();
        RoomEvent::StateMeta {
            mode: tab.mode,
            turn: tab.turn.clone(),
            queue: tab.queue.clone(),
            providers,
            active_slot_id,
            checkpoints: tab.checkpoints.clone(),
            git_status: tab.git_status.clone(),
            preview: tab.preview.clone(),
            connected_peers,
            active_tab_id,
            tabs: tab_summaries,
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    inner: Arc<Mutex<SessionInner>>,
    broadcast_tx: broadcast::Sender<RoomEvent>,
    event_sink: Arc<dyn Fn(RoomEvent) + Send + Sync>,
    http_client: reqwest::Client,
}

impl AppState {
    pub fn new(event_sink: Arc<dyn Fn(RoomEvent) + Send + Sync>) -> Self {
        let (broadcast_tx, _) = broadcast::channel(256);
        let http_client = reqwest::Client::builder()
            .timeout(Duration::from_secs(120))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        let state = Self {
            inner: Arc::new(Mutex::new(SessionInner::new())),
            broadcast_tx,
            event_sink,
            http_client,
        };
        if let Ok(rt) = tokio::runtime::Handle::try_current() {
            if let Ok(mut guard) = state.inner.try_lock() {
                let roots: Vec<(String, PathBuf)> = guard
                    .tabs
                    .iter()
                    .filter_map(|t| {
                        t.workspace_root
                            .as_ref()
                            .filter(|_| t.watcher.is_none())
                            .and_then(|p| std::fs::canonicalize(p).ok())
                            .map(|c| (t.id.clone(), c))
                    })
                    .collect();
                for (tab_id, canon) in roots {
                    if let Some(tab) = guard.tab_by_id_mut(&tab_id) {
                        state.attach_watcher_for_tab(tab, &canon, &rt);
                    }
                }
            }
        }
        state
    }

    fn attach_watcher_for_tab(
        &self,
        tab: &mut TabSession,
        canon: &Path,
        rt: &tokio::runtime::Handle,
    ) {
        let watch_tab_id = tab.id.clone();
        let tracker = tab.write_tracker.clone();
        let state_for_watch = self.clone();
        let rt_clone = rt.clone();
        tab.watcher = None;

        let on_external = Arc::new(move |diff: DiffCard, git_status: GitStatusView| {
            let st = state_for_watch.clone();
            let target_tab_id = watch_tab_id.clone();
            rt_clone.spawn(async move {
                let (emit_diff, meta) = {
                    let mut inner = st.inner.lock().await;
                    let is_active = inner.active_tab_id == target_tab_id;
                    if let Some(tab) = inner.tab_by_id_mut(&target_tab_id) {
                        tab.recent_diffs.push(diff.clone());
                        if tab.recent_diffs.len() > 100 {
                            tab.recent_diffs.remove(0);
                        }
                        tab.git_status = git_status;
                    }
                    (is_active, inner.state_meta_event())
                };
                if emit_diff {
                    st.emit_event(RoomEvent::DiffAdded(diff));
                }
                st.emit_event(meta);
            });
        });

        if let Ok(w) = start_workspace_watcher(canon.to_path_buf(), tracker, on_external) {
            tab.watcher = Some(w);
        }
    }

    async fn ensure_watchers_attached(&self) {
        let Ok(rt) = tokio::runtime::Handle::try_current() else {
            return;
        };
        let mut guard = self.inner.lock().await;
        let roots: Vec<(String, PathBuf)> = guard
            .tabs
            .iter()
            .filter_map(|t| {
                t.workspace_root
                    .as_ref()
                    .filter(|_| t.watcher.is_none())
                    .and_then(|p| std::fs::canonicalize(p).ok())
                    .map(|c| (t.id.clone(), c))
            })
            .collect();
        for (tab_id, canon) in roots {
            if let Some(tab) = guard.tab_by_id_mut(&tab_id) {
                self.attach_watcher_for_tab(tab, &canon, &rt);
            }
        }
    }

    pub fn subscribe_events(&self) -> broadcast::Receiver<RoomEvent> {
        self.broadcast_tx.subscribe()
    }

    pub fn emit_event(&self, event: RoomEvent) {
        let _ = self.broadcast_tx.send(event.clone());
        (self.event_sink)(event);
    }

    async fn persist_current(&self) {
        let (snapshot, slots, root, tabs_state) = {
            let mut guard = self.inner.lock().await;
            let snap = guard.snapshot();
            let slots = guard.pool.slots().to_vec();
            let root = guard.workspace_root.clone();
            let persisted_tabs = guard
                .tabs
                .iter()
                .map(|t| {
                    let tab_snap = SessionSnapshot {
                        session_id: t.session_id.clone(),
                        active_tab_id: t.id.clone(),
                        tabs: Vec::new(),
                        workspace_root: t
                            .workspace_root
                            .as_ref()
                            .map(|p| p.to_string_lossy().into_owned()),
                        mode: t.mode,
                        messages: t.messages.clone(),
                        queue: t.queue.clone(),
                        turn: t.turn.clone(),
                        providers: Vec::new(),
                        active_slot_id: guard.pool.active_slot_id(),
                        recent_diffs: t.recent_diffs.clone(),
                        checkpoints: t.checkpoints.clone(),
                        git_status: t.git_status.clone(),
                        preview: t.preview.clone(),
                        project_scripts: Vec::new(),
                        connected_peers: Vec::new(),
                        context_char_estimate: 0,
                    };
                    PersistedTab {
                        id: t.id.clone(),
                        title: t.title.clone(),
                        session: PersistedSession::from_runtime(&tab_snap, &[]),
                    }
                })
                .collect();
            let tabs_state = PersistedTabsState {
                active_tab_id: guard.active_tab_id.clone(),
                tabs: persisted_tabs,
                provider_slots: slots
                    .iter()
                    .map(crate::persistence::PersistedProviderSlot::from_slot)
                    .collect(),
                active_slot_id: guard.pool.active_slot_id(),
            };
            (snap, slots, root, tabs_state)
        };
        if let Some(ws_root) = root.as_deref() {
            let persisted = PersistedSession::from_runtime(&snapshot, &slots);
            let _ = save_default_session(Some(ws_root), &persisted);
        }
        let _ = save_tabs_state(&tabs_state);
    }

    pub async fn get_snapshot(&self) -> SessionSnapshot {
        self.ensure_watchers_attached().await;
        let mut guard = self.inner.lock().await;
        guard.snapshot()
    }

    pub async fn create_tab(&self, title: Option<String>) -> Result<SessionSnapshot, String> {
        let snap = {
            let mut guard = self.inner.lock().await;
            let tab = TabSession::new(title);
            let new_id = tab.id.clone();
            guard.tabs.push(tab);
            guard.active_tab_id = new_id;
            guard.snapshot()
        };
        self.emit_event(RoomEvent::Snapshot(snap.clone()));
        self.persist_current().await;
        crate::logger::log_info("tabs", format!("Created tab '{}'", snap.active_tab_id));
        Ok(snap)
    }

    pub async fn switch_tab(&self, tab_id: String) -> Result<SessionSnapshot, String> {
        let snap = {
            let mut guard = self.inner.lock().await;
            if !guard.tabs.iter().any(|t| t.id == tab_id) {
                return Err(format!("Tab '{tab_id}' not found"));
            }
            guard.active_tab_id = tab_id;
            guard.snapshot()
        };
        self.emit_event(RoomEvent::Snapshot(snap.clone()));
        self.persist_current().await;
        crate::logger::log_info("tabs", format!("Switched to tab '{}'", snap.active_tab_id));
        Ok(snap)
    }

    pub async fn close_tab(&self, tab_id: String) -> Result<SessionSnapshot, String> {
        let snap = {
            let mut guard = self.inner.lock().await;
            let Some(pos) = guard.tabs.iter().position(|t| t.id == tab_id) else {
                return Err(format!("Tab '{tab_id}' not found"));
            };
            {
                let tab = &mut guard.tabs[pos];
                if let Some(tx) = tab.cancel_tx.take() {
                    let _ = tx.send(true);
                }
                if let Some(handle) = tab.active_abort.take() {
                    handle.abort();
                }
                tab.watcher = None;
                for (_, tx) in tab.pending_approvals.drain() {
                    let _ = tx.send(false);
                }
            }
            if guard.tabs.len() == 1 {
                let fresh = TabSession::new(None);
                guard.active_tab_id = fresh.id.clone();
                guard.tabs[0] = fresh;
            } else {
                guard.tabs.remove(pos);
                if guard.active_tab_id == tab_id {
                    let next_idx = pos.min(guard.tabs.len().saturating_sub(1));
                    guard.active_tab_id = guard.tabs[next_idx].id.clone();
                }
            }
            guard.snapshot()
        };
        self.emit_event(RoomEvent::Snapshot(snap.clone()));
        self.persist_current().await;
        Ok(snap)
    }

    pub async fn add_connected_peer(&self, peer_id: String) {
        let meta = {
            let mut guard = self.inner.lock().await;
            if !guard.connected_peers.contains(&peer_id) {
                guard.connected_peers.push(peer_id.clone());
            }
            guard.state_meta_event()
        };
        self.emit_event(meta);
    }

    pub async fn remove_connected_peer(&self, peer_id: &str) {
        let meta = {
            let mut guard = self.inner.lock().await;
            guard.connected_peers.retain(|p| p != peer_id);
            guard.state_meta_event()
        };
        self.emit_event(meta);
    }

    pub async fn clear_connected_peers(&self) {
        let meta = {
            let mut guard = self.inner.lock().await;
            guard.connected_peers.clear();
            guard.state_meta_event()
        };
        self.emit_event(meta);
    }

    pub async fn set_workspace(&self, path: String) -> Result<SessionSnapshot, String> {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return Err("Workspace path cannot be empty".to_string());
        }
        let pb = PathBuf::from(trimmed);
        if !pb.exists() || !pb.is_dir() {
            return Err(format!(
                "Workspace directory does not exist: {}",
                pb.display()
            ));
        }

        let canon = std::fs::canonicalize(&pb)
            .map_err(|e| format!("Failed resolving workspace path: {e}"))?;
        crate::logger::log_info("workspace", format!("Set workspace to {}", canon.display()));

        let rt_handle = tokio::runtime::Handle::try_current().ok();

        let snapshot = {
            let mut guard = self.inner.lock().await;
            let switching_folder = guard
                .workspace_root
                .as_ref()
                .is_some_and(|old| old != &canon);
            if switching_folder {
                let old_snap = guard.snapshot();
                let old_persisted =
                    crate::persistence::PersistedSession::from_runtime(&old_snap, guard.pool.slots());
                let _ = crate::persistence::save_default_session(
                    guard.workspace_root.as_deref(),
                    &old_persisted,
                );
                if let Some(tx) = guard.cancel_tx.take() {
                    let _ = tx.send(true);
                }
                if let Some(handle) = guard.active_abort.take() {
                    handle.abort();
                }
                for (_, tx) in guard.pending_approvals.drain() {
                    let _ = tx.send(false);
                }
            }
            guard.workspace_root = Some(canon.clone());
            guard.title = TabSession::derive_title_from_root(&canon);
            if let Ok(Some(persisted)) = load_default_session(Some(&canon)) {
                guard.apply_persisted(persisted);
                guard.workspace_root = Some(canon.clone());
                guard.title = TabSession::derive_title_from_root(&canon);
            } else if switching_folder {
                guard.session_id = format!("sess-{}", Uuid::new_v4());
                guard.messages.clear();
                guard.queue.clear();
                guard.recent_diffs.clear();
                guard.checkpoints.clear();
                guard.last_failed_prompt = None;
                guard.turn = TurnState::default();
            }
            guard.git_status = inspect_git_status(&canon);
            if let Some(rt) = rt_handle.as_ref() {
                self.attach_watcher_for_tab(&mut guard, &canon, rt);
            } else {
                guard.watcher = None;
            }
            guard.snapshot()
        };

        self.emit_event(RoomEvent::Snapshot(snapshot.clone()));
        self.persist_current().await;
        Ok(snapshot)
    }

    pub async fn set_mode(&self, mode: AgentMode) -> Result<(), String> {
        let meta = {
            let mut guard = self.inner.lock().await;
            guard.mode = mode;
            guard.state_meta_event()
        };
        self.emit_event(meta);
        self.emit_event(RoomEvent::SystemNotice {
            text: format!(
                "Switched to {} mode.",
                match mode {
                    AgentMode::Plan => "Plan (read-only)",
                    AgentMode::Build => "Build (tools enabled)",
                }
            ),
            level: "info".to_string(),
        });
        self.persist_current().await;
        Ok(())
    }

    pub async fn send_prompt(
        &self,
        author: PeerRole,
        author_label: String,
        content: String,
        attachments: Vec<String>,
    ) -> Result<(), String> {
        let trimmed = content.trim();
        if trimmed.is_empty() && attachments.is_empty() {
            return Err("Prompt cannot be empty".to_string());
        }
        if attachments.len() > 4 {
            return Err("Too many attachments (max 4)".to_string());
        }

        // Handle backend slash commands directly
        if attachments.is_empty()
            && self
                .try_handle_slash_command(author, trimmed)
                .await?
                .is_some()
        {
            return Ok(());
        }

        let clean_label = if author_label.trim().is_empty() {
            match author {
                PeerRole::Host => "Host".to_string(),
                PeerRole::Guest => "Guest".to_string(),
            }
        } else {
            author_label.trim().to_string()
        };
        crate::logger::log_info(
            "chat",
            format!(
                "Prompt from {:?} ({}) [{} chars, {} attachments]",
                author,
                clean_label,
                trimmed.len(),
                attachments.len()
            ),
        );

        let should_start_now = {
            let mut guard = self.inner.lock().await;
            if guard.turn.busy {
                if guard.queue.len() >= 16 {
                    return Err("Turn queue is full (max 16)".to_string());
                }
                guard.queue.push(QueuedPrompt {
                    id: format!("q-{}", Uuid::new_v4()),
                    author,
                    author_label: clean_label.clone(),
                    content: trimmed.to_string(),
                    timestamp: now_millis(),
                    attachments: attachments.clone(),
                });
                let meta = guard.state_meta_event();
                drop(guard);
                self.emit_event(meta);
                false
            } else {
                true
            }
        };

        if should_start_now {
            self.start_turn(author, clean_label, trimmed.to_string(), attachments)
                .await;
        }
        Ok(())
    }

    async fn try_handle_slash_command(
        &self,
        author: PeerRole,
        trimmed: &str,
    ) -> Result<Option<()>, String> {
        if !trimmed.starts_with('/') {
            return Ok(None);
        }
        let mut parts = trimmed.splitn(2, char::is_whitespace);
        let cmd = parts.next().unwrap_or("");
        let arg = parts.next().unwrap_or("").trim();

        match cmd {
            "/plan" => {
                self.set_mode(AgentMode::Plan).await?;
                Ok(Some(()))
            }
            "/build" => {
                self.set_mode(AgentMode::Build).await?;
                Ok(Some(()))
            }
            "/compact" => {
                self.compact_context().await?;
                Ok(Some(()))
            }
            "/switch" => {
                if arg.is_empty() {
                    return Err("Usage: /switch <slot_label_or_id>".to_string());
                }
                self.switch_provider_slot(arg.to_string()).await?;
                Ok(Some(()))
            }
            "/undo" => {
                if author != PeerRole::Host {
                    return Err("Only the Host can undo checkpoints".to_string());
                }
                self.undo_last_checkpoint().await?;
                Ok(Some(()))
            }
            _ => Ok(None),
        }
    }

    async fn prepare_turn(
        &self,
        target_tab_id: Option<&str>,
        author: PeerRole,
        author_label: String,
        content: String,
        attachments: Vec<String>,
    ) -> (String, watch::Receiver<bool>) {
        let prompt_id = format!("msg-{}", Uuid::new_v4());
        let user_msg = ChatMessage {
            id: prompt_id.clone(),
            author: match author {
                PeerRole::Host => MessageAuthor::Host,
                PeerRole::Guest => MessageAuthor::Guest,
            },
            author_label: author_label.clone(),
            content: content.clone(),
            timestamp: now_millis(),
            slot_id: None,
            model_badge: None,
            streaming: false,
            attachments: attachments.clone(),
            tool_calls: Vec::new(),
            diffs: Vec::new(),
            terminals: Vec::new(),
            approval: None,
        };

        let (cancel_tx, cancel_rx) = watch::channel(false);
        let (tab_id, is_active, meta) = {
            let mut guard = self.inner.lock().await;
            let resolved_id = target_tab_id
                .map(|s| s.to_string())
                .unwrap_or_else(|| guard.active_tab_id.clone());
            let is_active = guard.active_tab_id == resolved_id;
            if let Some(tab) = guard.tab_by_id_mut(&resolved_id) {
                tab.messages.push(user_msg.clone());
                tab.turn.busy = true;
                tab.turn.active_prompt_id = Some(prompt_id);
                tab.turn.active_author = Some(author);
                tab.turn.retry_available = false;
                tab.turn.loop_paused_reason = None;
                tab.last_failed_prompt = Some((author, author_label, content, attachments));
                tab.cancel_tx = Some(cancel_tx);
            }
            let meta = guard.state_meta_event();
            (resolved_id, is_active, meta)
        };

        if is_active {
            self.emit_event(RoomEvent::MessageUpsert(user_msg));
        }
        self.emit_event(meta);
        (tab_id, cancel_rx)
    }

    async fn start_turn(
        &self,
        author: PeerRole,
        author_label: String,
        content: String,
        attachments: Vec<String>,
    ) {
        let (tab_id, cancel_rx) = self
            .prepare_turn(None, author, author_label, content, attachments)
            .await;
        let state = self.clone();
        let loop_tab_id = tab_id.clone();
        let join = tokio::spawn(async move {
            let mut rx = cancel_rx;
            while let Some(q) = state.run_turn_loop(&loop_tab_id, rx).await {
                rx = state
                    .prepare_turn(
                        Some(&loop_tab_id),
                        q.author,
                        q.author_label,
                        q.content,
                        q.attachments,
                    )
                    .await
                    .1;
            }
        });

        let mut guard = self.inner.lock().await;
        if let Some(tab) = guard.tab_by_id_mut(&tab_id) {
            tab.active_abort = Some(join.abort_handle());
        }
    }

    pub async fn stop_generation(&self) -> Result<(), String> {
        let (abort, cancel_tx, pending) = {
            let mut guard = self.inner.lock().await;
            let abort = guard.active_abort.take();
            let cancel = guard.cancel_tx.take();
            let pending: Vec<oneshot::Sender<bool>> =
                guard.pending_approvals.drain().map(|(_, tx)| tx).collect();
            (abort, cancel, pending)
        };

        if let Some(tx) = cancel_tx {
            let _ = tx.send(true);
        }
        for tx in pending {
            let _ = tx.send(false);
        }
        if let Some(handle) = abort {
            handle.abort();
        }

        let (ended_ids, meta) = {
            let mut guard = self.inner.lock().await;
            let mut ended = Vec::new();
            for msg in &mut guard.messages {
                if msg.streaming {
                    msg.streaming = false;
                    ended.push(msg.id.clone());
                }
            }
            guard.turn.busy = false;
            guard.turn.active_prompt_id = None;
            guard.turn.active_author = None;
            guard.turn.retry_available = guard.last_failed_prompt.is_some();
            guard.turn.loop_paused_reason = Some("Stopped by user".to_string());
            (ended, guard.state_meta_event())
        };

        for id in ended_ids {
            self.emit_event(RoomEvent::StreamEnd { message_id: id });
        }
        self.emit_event(RoomEvent::SystemNotice {
            text: "Generation stopped.".to_string(),
            level: "warn".to_string(),
        });
        self.emit_event(meta);
        self.persist_current().await;
        Ok(())
    }

    pub async fn retry_last_step(&self) -> Result<(), String> {
        let last = {
            let guard = self.inner.lock().await;
            if guard.turn.busy {
                return Err("Cannot retry while a turn is currently running".to_string());
            }
            guard.last_failed_prompt.clone()
        };

        let Some((author, label, content, attachments)) = last else {
            return Err("No previous step available to retry".to_string());
        };
        self.start_turn(author, label, content, attachments).await;
        Ok(())
    }

    pub async fn run_quick_script(&self, name: String, command: String) -> Result<(), String> {
        let cmd = command.trim().to_string();
        if cmd.is_empty() {
            return Err("Script command cannot be empty".to_string());
        }
        let (tab_id, ws_root) = {
            let guard = self.inner.lock().await;
            let root = guard
                .workspace_root
                .clone()
                .ok_or_else(|| "Workspace root is not set".to_string())?;
            (guard.active_tab_id.clone(), root)
        };

        let msg_id = format!("script-{}", Uuid::new_v4());
        let term_id = format!("term-{}", Uuid::new_v4());
        let label = if name.trim().is_empty() {
            cmd.clone()
        } else {
            name.trim().to_string()
        };
        crate::logger::log_info("quick_run", format!("Running quick script '{label}' ({cmd})"));

        let term_card = TerminalCard {
            id: term_id.clone(),
            command: cmd.clone(),
            output: String::new(),
            exit_code: None,
            status: "running".to_string(),
            is_git_destructive: is_destructive_git_command(&cmd),
        };

        let sys_msg = ChatMessage {
            id: msg_id.clone(),
            author: MessageAuthor::System,
            author_label: "Quick Run".to_string(),
            content: format!("Running script `{label}` (`{cmd}`)..."),
            timestamp: now_millis(),
            slot_id: None,
            model_badge: None,
            streaming: false,
            attachments: Vec::new(),
            tool_calls: Vec::new(),
            diffs: Vec::new(),
            terminals: vec![term_card],
            approval: None,
        };

        {
            let mut guard = self.inner.lock().await;
            if let Some(tab) = guard.tab_by_id_mut(&tab_id) {
                tab.messages.push(sys_msg.clone());
            }
        }
        self.emit_event(RoomEvent::MessageUpsert(sys_msg));

        let state = self.clone();
        tokio::spawn(async move {
            let stream_state = state.clone();
            let stream_tab_id = tab_id.clone();
            let stream_msg_id = msg_id.clone();
            let stream_term_id = term_id.clone();
            let res = run_command_streaming(
                &ws_root,
                &cmd,
                Some(term_id.clone()),
                |chunk, exit_code, status| {
                    let ev = RoomEvent::TerminalOutput {
                        terminal_id: stream_term_id.clone(),
                        message_id: stream_msg_id.clone(),
                        chunk: chunk.to_string(),
                        exit_code,
                        status: status.to_string(),
                    };
                    let should_emit = stream_state
                        .inner
                        .try_lock()
                        .map(|g| g.active_tab_id == stream_tab_id)
                        .unwrap_or(true);
                    if should_emit {
                        stream_state.emit_event(ev);
                    }
                },
            )
            .await;

            match res {
                Ok(completed_term) => {
                    let (is_active, updated) = {
                        let mut guard = state.inner.lock().await;
                        let is_active = guard.active_tab_id == tab_id;
                        let updated = guard.tab_by_id_mut(&tab_id).and_then(|tab| {
                            tab.messages
                                .iter_mut()
                                .find(|m| m.id == msg_id)
                                .map(|m| {
                                    if let Some(t) =
                                        m.terminals.iter_mut().find(|t| t.id == term_id)
                                    {
                                        *t = completed_term.clone();
                                    } else {
                                        m.terminals.push(completed_term.clone());
                                    }
                                    m.clone()
                                })
                        });
                        (is_active, updated)
                    };
                    if is_active {
                        if let Some(m) = updated {
                            state.emit_event(RoomEvent::MessageUpsert(m));
                        }
                    }
                    state.persist_current().await;
                }
                Err(err) => {
                    state
                        .post_system_message_to_tab(
                            &tab_id,
                            &format!("Script `{label}` failed: {err}"),
                            "error",
                        )
                        .await;
                }
            }
        });

        Ok(())
    }

    pub async fn compact_context(&self) -> Result<(), String> {
        let snapshot_opt = {
            let mut guard = self.inner.lock().await;
            let workspace_str = guard
                .workspace_root
                .as_ref()
                .map(|p| p.display().to_string())
                .unwrap_or_else(|| "Not set".to_string());
            let files: Vec<String> = guard
                .recent_diffs
                .iter()
                .map(|d| d.file_path.clone())
                .collect();

            if compact_messages_vec(&mut guard.messages, &workspace_str, &files, COMPACT_KEEP_RECENT)
            {
                Some(guard.snapshot())
            } else {
                None
            }
        };

        if let Some(snap) = snapshot_opt {
            self.emit_event(RoomEvent::SystemNotice {
                text: "Compacted older conversation context into a structured summary.".to_string(),
                level: "info".to_string(),
            });
            self.emit_event(RoomEvent::Snapshot(snap));
            self.persist_current().await;
        } else {
            self.emit_event(RoomEvent::SystemNotice {
                text: "Context is already compact.".to_string(),
                level: "info".to_string(),
            });
        }
        Ok(())
    }

    pub async fn undo_last_checkpoint(&self) -> Result<Option<CheckpointView>, String> {
        let outcome = {
            let mut guard = self.inner.lock().await;
            let root = guard
                .workspace_root
                .clone()
                .ok_or_else(|| "Workspace root is not set".to_string())?;
            if let Some(last) = guard.checkpoints.last() {
                for f in &last.files_touched {
                    mark_agent_write(&guard.write_tracker, f);
                }
            }
            let res = ws_undo_last_checkpoint(&root, &mut guard.checkpoints)?;
            if let Some((cp, diffs)) = res {
                for d in &diffs {
                    guard.recent_diffs.push(d.clone());
                }
                guard.git_status = inspect_git_status(&root);
                let meta = guard.state_meta_event();
                Some((cp, diffs, meta))
            } else {
                None
            }
        };

        if let Some((cp, diffs, meta)) = outcome {
            for d in diffs {
                self.emit_event(RoomEvent::DiffAdded(d));
            }
            self.emit_event(RoomEvent::SystemNotice {
                text: format!("Rolled back checkpoint '{}'.", cp.step_label),
                level: "info".to_string(),
            });
            self.emit_event(meta);
            self.persist_current().await;
            Ok(Some(cp))
        } else {
            Ok(None)
        }
    }

    pub async fn resolve_approval(&self, approval_id: String, approved: bool) -> Result<(), String> {
        let tx = {
            let mut guard = self.inner.lock().await;
            guard.pending_approvals.remove(&approval_id)
        };
        let Some(sender) = tx else {
            return Err(format!(
                "Approval request '{approval_id}' is no longer pending"
            ));
        };
        let _ = sender.send(approved);
        Ok(())
    }

    pub async fn upsert_provider_slot(
        &self,
        input: ProviderSlotInput,
    ) -> Result<ProviderSlotView, String> {
        let (view, meta) = {
            let mut guard = self.inner.lock().await;
            let view = guard.pool.upsert_slot(input)?;
            let meta = guard.state_meta_event();
            (view, meta)
        };
        self.emit_event(meta);
        self.persist_current().await;
        Ok(view)
    }

    pub async fn remove_provider_slot(&self, slot_id: String) -> Result<(), String> {
        let meta = {
            let mut guard = self.inner.lock().await;
            guard.pool.remove_slot(&slot_id)?;
            guard.state_meta_event()
        };
        self.emit_event(meta);
        self.persist_current().await;
        Ok(())
    }

    pub async fn switch_provider_slot(&self, slot_id: String) -> Result<(), String> {
        let (switched, meta) = {
            let mut guard = self.inner.lock().await;
            let view = guard.pool.switch_slot(&slot_id)?;
            let meta = guard.state_meta_event();
            (view, meta)
        };
        self.emit_event(RoomEvent::SystemNotice {
            text: format!(
                "Switched active provider to '{}' ({}).",
                switched.label, switched.model
            ),
            level: "info".to_string(),
        });
        self.emit_event(meta);
        self.persist_current().await;
        Ok(())
    }

    pub async fn test_provider_slot(&self, slot_id: String) -> Result<String, String> {
        let slot = {
            let guard = self.inner.lock().await;
            guard
                .pool
                .get_slot(&slot_id)
                .cloned()
                .ok_or_else(|| format!("Provider slot '{slot_id}' not found"))?
        };
        test_slot_connectivity(&self.http_client, &slot).await
    }

    pub async fn list_provider_models(
        &self,
        base_url: String,
        api_key: String,
        provider_type: crate::types::ProviderType,
        slot_id: Option<String>,
    ) -> Result<Vec<RemoteModelOption>, String> {
        let effective_key = if api_key.trim().is_empty() {
            if let Some(id) = slot_id.as_deref() {
                let guard = self.inner.lock().await;
                guard
                    .pool
                    .get_slot(id)
                    .map(|s| s.api_key.clone())
                    .unwrap_or_default()
            } else {
                String::new()
            }
        } else {
            api_key
        };
        fetch_available_models(&self.http_client, &base_url, &effective_key, provider_type).await
    }

    pub async fn list_workspace_files(&self) -> Result<Vec<FileNode>, String> {
        let root = {
            let guard = self.inner.lock().await;
            guard
                .workspace_root
                .clone()
                .ok_or_else(|| "Workspace root is not set".to_string())?
        };
        list_files(&root, 4)
    }

    pub async fn read_workspace_file(&self, path: String) -> Result<ReadFileOutput, String> {
        let root = {
            let guard = self.inner.lock().await;
            guard
                .workspace_root
                .clone()
                .ok_or_else(|| "Workspace root is not set".to_string())?
        };
        read_file(&root, &path)
    }

    pub async fn configure_preview(
        &self,
        local_port: Option<u16>,
        auto_verify_cmd: Option<String>,
    ) -> Result<PreviewState, String> {
        let (preview, meta) = {
            let mut guard = self.inner.lock().await;
            let preview = configure_preview(local_port, auto_verify_cmd);
            guard.preview = preview.clone();
            let meta = guard.state_meta_event();
            (preview, meta)
        };
        self.emit_event(meta);
        self.persist_current().await;
        Ok(preview)
    }

    pub async fn fetch_preview_proxy(&self, path: String) -> Result<PreviewProxyResult, String> {
        let port = {
            let guard = self.inner.lock().await;
            guard
                .preview
                .local_port
                .ok_or_else(|| "Preview local port is not configured".to_string())?
        };
        fetch_preview_proxy(port, &path).await
    }

    async fn run_turn_loop(
        &self,
        tab_id: &str,
        cancel_rx: watch::Receiver<bool>,
    ) -> Option<QueuedPrompt> {
        // Auto-compact if context exceeds threshold before starting LLM calls
        {
            let snap_opt = {
                let mut guard = self.inner.lock().await;
                let is_active = guard.active_tab_id == tab_id;
                let should_compact = guard
                    .tab_by_id_mut(tab_id)
                    .map(|t| t.context_char_estimate() > AUTO_COMPACT_CHAR_THRESHOLD)
                    .unwrap_or(false);
                if should_compact {
                    let compacted = if let Some(tab) = guard.tab_by_id_mut(tab_id) {
                        let ws = tab
                            .workspace_root
                            .as_ref()
                            .map(|p| p.display().to_string())
                            .unwrap_or_else(|| "Not set".to_string());
                        let files: Vec<String> =
                            tab.recent_diffs.iter().map(|d| d.file_path.clone()).collect();
                        compact_messages_vec(&mut tab.messages, &ws, &files, COMPACT_KEEP_RECENT)
                    } else {
                        false
                    };
                    if compacted && is_active {
                        Some(guard.snapshot())
                    } else {
                        None
                    }
                } else {
                    None
                }
            };
            if let Some(snap) = snap_opt {
                self.emit_event(RoomEvent::SystemNotice {
                    text: "Compacted older conversation context into a structured summary."
                        .to_string(),
                    level: "info".to_string(),
                });
                self.emit_event(RoomEvent::Snapshot(snap));
            }
        }

        let base_msg_len = {
            let guard = self.inner.lock().await;
            guard
                .tabs
                .iter()
                .find(|t| t.id == tab_id)
                .map(|t| t.messages.len())
                .unwrap_or(0)
        };
        let mut llm_extra_messages: Vec<serde_json::Value> = Vec::new();
        let mut consecutive_tool_errors = 0usize;
        let mut steps_taken = 0usize;
        let mut transient_stream_retries = 0usize;
        let mut current_change_source = ChangeSource::AgentPrompt;

        loop {
            if *cancel_rx.borrow() {
                break;
            }

            if steps_taken >= MAX_TOOL_STEPS_PER_TURN {
                self.pause_with_reason_for_tab(
                    tab_id,
                    "Reached maximum tool steps (10) for this turn.",
                )
                .await;
                break;
            }
            steps_taken += 1;

            let (slot_opt, mode, workspace_root, api_messages) = {
                let mut guard = self.inner.lock().await;
                let slot_opt = guard.pool.active_slot();
                let Some(tab) = guard.tab_by_id_mut(tab_id) else {
                    break;
                };
                let mode = tab.mode;
                let ws = tab.workspace_root.clone();
                let slice_end = base_msg_len.min(tab.messages.len());
                let mut msgs =
                    build_llm_messages(&tab.messages[..slice_end], mode, ws.as_deref());
                msgs.extend(llm_extra_messages.iter().cloned());
                (slot_opt, mode, ws, msgs)
            };

            let Some(slot) = slot_opt else {
                self.post_system_message_to_tab(
                    tab_id,
                    "No active provider slot with an API key is available. Add or enable a Host/Guest key in Providers, then click Retry Last Step.",
                    "warn",
                )
                .await;
                self.pause_with_reason_for_tab(tab_id, "No active provider slot available.")
                    .await;
                break;
            };

            let assistant_id = format!("msg-{}", Uuid::new_v4());
            let model_badge = format!("{} · {}", slot.label, slot.model);
            let assistant_msg = ChatMessage {
                id: assistant_id.clone(),
                author: MessageAuthor::Agent,
                author_label: "Agent".to_string(),
                content: String::new(),
                timestamp: now_millis(),
                slot_id: Some(slot.id.clone()),
                model_badge: Some(model_badge),
                streaming: true,
                attachments: Vec::new(),
                tool_calls: Vec::new(),
                diffs: Vec::new(),
                terminals: Vec::new(),
                approval: None,
            };

            let is_active = {
                let mut guard = self.inner.lock().await;
                let active = guard.active_tab_id == tab_id;
                if let Some(tab) = guard.tab_by_id_mut(tab_id) {
                    tab.messages.push(assistant_msg.clone());
                }
                active
            };
            if is_active {
                self.emit_event(RoomEvent::MessageUpsert(assistant_msg));
            }

            let stream_res = self
                .stream_chat_completion(
                    tab_id,
                    &slot.base_url,
                    &slot.api_key,
                    slot.provider_type,
                    &slot.model,
                    &api_messages,
                    mode,
                    &assistant_id,
                    cancel_rx.clone(),
                )
                .await;

            // Mark streaming finished on this assistant message
            let is_active = {
                let mut guard = self.inner.lock().await;
                let active = guard.active_tab_id == tab_id;
                if let Some(tab) = guard.tab_by_id_mut(tab_id) {
                    if let Some(m) = tab.messages.iter_mut().find(|m| m.id == assistant_id) {
                        m.streaming = false;
                    }
                }
                active
            };
            if is_active {
                self.emit_event(RoomEvent::StreamEnd {
                    message_id: assistant_id.clone(),
                });
            }

            match stream_res {
                StreamOutcome::Cancelled => {
                    break;
                }
                StreamOutcome::FailoverError {
                    status_code,
                    reason,
                } => {
                    // Remove empty failed assistant placeholder
                    {
                        let mut guard = self.inner.lock().await;
                        if let Some(tab) = guard.tab_by_id_mut(tab_id) {
                            if let Some(pos) =
                                tab.messages.iter().position(|m| m.id == assistant_id)
                            {
                                if tab.messages[pos].content.trim().is_empty()
                                    && tab.messages[pos].tool_calls.is_empty()
                                {
                                    tab.messages.remove(pos);
                                }
                            }
                        }
                    }

                    let cooldown_ms = if matches!(status_code, 401 | 403) {
                        0
                    } else {
                        DEFAULT_RATE_LIMIT_COOLDOWN_MS
                    };

                    let next_opt = {
                        let mut guard = self.inner.lock().await;
                        let next = guard.pool.mark_rate_limited_and_failover(
                            &slot.id,
                            &reason,
                            cooldown_ms,
                        );
                        let meta = guard.state_meta_event();
                        (next, meta)
                    };

                    self.emit_event(next_opt.1);

                    if let Some(next_slot) = next_opt.0 {
                        let owner_name = match next_slot.owner {
                            PeerRole::Host => "Host",
                            PeerRole::Guest => "Guest",
                        };
                        let notice = format!(
                            "Slot '{}' hit limit/error ({}). Failing over to '{}' ({}) and continuing seamlessly...",
                            slot.label, reason, next_slot.label, owner_name
                        );
                        self.post_system_message_to_tab(tab_id, &notice, "warn")
                            .await;
                        continue;
                    } else {
                        let notice = format!(
                            "Slot '{}' failed ({}) and no standby slots are available. Add a key or wait for cooldown, then click Retry Last Step.",
                            slot.label, reason
                        );
                        self.post_system_message_to_tab(tab_id, &notice, "error")
                            .await;
                        self.pause_with_reason_for_tab(tab_id, &notice).await;
                        break;
                    }
                }
                StreamOutcome::FatalError(err) => {
                    let is_transient = err.starts_with("Stream read error:")
                        || err.starts_with("Request failed:")
                        || err.contains("timed out");
                    if is_transient && transient_stream_retries < 1 {
                        transient_stream_retries += 1;
                        crate::logger::log_warn(
                            "llm",
                            format!("Transient stream drop ({err}); retrying step automatically"),
                        );
                        let is_active = {
                            let mut guard = self.inner.lock().await;
                            let active = guard.active_tab_id == tab_id;
                            if let Some(tab) = guard.tab_by_id_mut(tab_id) {
                                if let Some(pos) =
                                    tab.messages.iter().position(|m| m.id == assistant_id)
                                {
                                    if tab.messages[pos].tool_calls.is_empty() {
                                        tab.messages.remove(pos);
                                    }
                                }
                            }
                            active
                        };
                        if is_active {
                            self.emit_event(RoomEvent::SystemNotice {
                                text: "Stream interrupted; retrying step automatically..."
                                    .to_string(),
                                level: "warn".to_string(),
                            });
                        }
                        tokio::time::sleep(Duration::from_millis(500)).await;
                        continue;
                    }
                    self.post_system_message_to_tab(
                        tab_id,
                        &format!("Agent error: {err}"),
                        "error",
                    )
                    .await;
                    self.pause_with_reason_for_tab(tab_id, &err).await;
                    break;
                }
                StreamOutcome::Completed {
                    text,
                    tool_calls,
                    tokens_used,
                } => {
                    transient_stream_retries = 0;
                    let est_tokens = tokens_used.max(((text.len() / 4) as u64).max(1));
                    {
                        let mut guard = self.inner.lock().await;
                        guard.pool.record_usage(&slot.id, est_tokens);
                    }

                    if tool_calls.is_empty() {
                        if text.trim().is_empty() {
                            self.post_system_message_to_tab(
                                tab_id,
                                "Provider returned an empty response. Check model name or retry.",
                                "warn",
                            )
                            .await;
                        }
                        break;
                    }

                    // Append assistant tool_calls turn to extra LLM history
                    let raw_tool_calls: Vec<serde_json::Value> = tool_calls
                        .iter()
                        .map(|tc| {
                            let mut obj = serde_json::json!({
                                "id": tc.id,
                                "type": "function",
                                "function": {
                                    "name": tc.name,
                                    "arguments": tc.arguments
                                }
                            });
                            if let Some(extra) = &tc.extra_content {
                                obj["extra_content"] = extra.clone();
                            }
                            obj
                        })
                        .collect();
                    llm_extra_messages.push(serde_json::json!({
                        "role": "assistant",
                        "content": if text.is_empty() { serde_json::Value::Null } else { serde_json::Value::String(text) },
                        "tool_calls": raw_tool_calls
                    }));

                    let Some(ws_root) = workspace_root else {
                        let err_msg = "Workspace root is not set. Host must select a workspace folder first.".to_string();
                        self.post_system_message_to_tab(tab_id, &err_msg, "warn").await;
                        self.pause_with_reason_for_tab(tab_id, &err_msg).await;
                        break;
                    };

                    let mut any_edits_in_step = false;
                    let write_tracker = {
                        let guard = self.inner.lock().await;
                        guard
                            .tabs
                            .iter()
                            .find(|t| t.id == tab_id)
                            .map(|t| t.write_tracker.clone())
                            .unwrap_or_else(new_agent_write_tracker)
                    };

                    for tc in tool_calls {
                        if *cancel_rx.borrow() {
                            break;
                        }

                        let parsed_args: serde_json::Value =
                            match serde_json::from_str(if tc.arguments.trim().is_empty() {
                                "{}"
                            } else {
                                &tc.arguments
                            }) {
                                Ok(v) => v,
                                Err(e) => {
                                    consecutive_tool_errors += 1;
                                    let err_txt = format!("Invalid JSON arguments for '{}': {e}", tc.name);
                                    self.attach_tool_card(
                                        tab_id,
                                        &assistant_id,
                                        ToolCallCard {
                                            id: tc.id.clone(),
                                            tool_name: tc.name.clone(),
                                            args_preview: tc.arguments.chars().take(120).collect(),
                                            status: "error".to_string(),
                                            result_preview: err_txt.clone(),
                                            sensitive_warning: None,
                                        },
                                    )
                                    .await;
                                    llm_extra_messages.push(serde_json::json!({
                                        "role": "tool",
                                        "tool_call_id": tc.id,
                                        "content": err_txt
                                    }));
                                    continue;
                                }
                            };

                        // Check approval if needed
                        let approval_need = match check_tool_approval(mode, &tc.name, &parsed_args) {
                            Ok(need) => need,
                            Err(e) => {
                                consecutive_tool_errors += 1;
                                self.attach_tool_card(
                                    tab_id,
                                    &assistant_id,
                                    ToolCallCard {
                                        id: tc.id.clone(),
                                        tool_name: tc.name.clone(),
                                        args_preview: parsed_args.to_string().chars().take(120).collect(),
                                        status: "blocked".to_string(),
                                        result_preview: e.clone(),
                                        sensitive_warning: None,
                                    },
                                )
                                .await;
                                llm_extra_messages.push(serde_json::json!({
                                    "role": "tool",
                                    "tool_call_id": tc.id,
                                    "content": e
                                }));
                                continue;
                            }
                        };

                        if let ToolApprovalNeed::Required {
                            kind,
                            title,
                            detail,
                            command_or_path,
                            ..
                        } = approval_need
                        {
                            let approved = self
                                .await_host_approval(
                                    tab_id,
                                    &assistant_id,
                                    kind,
                                    title,
                                    detail,
                                    command_or_path,
                                )
                                .await;
                            if !approved {
                                let denied = "Action denied by Host.".to_string();
                                self.attach_tool_card(
                                    tab_id,
                                    &assistant_id,
                                    ToolCallCard {
                                        id: tc.id.clone(),
                                        tool_name: tc.name.clone(),
                                        args_preview: parsed_args.to_string().chars().take(120).collect(),
                                        status: "denied".to_string(),
                                        result_preview: denied.clone(),
                                        sensitive_warning: None,
                                    },
                                )
                                .await;
                                llm_extra_messages.push(serde_json::json!({
                                    "role": "tool",
                                    "tool_call_id": tc.id,
                                    "content": denied
                                }));
                                continue;
                            }
                        }

                        if matches!(tc.name.as_str(), "write_file" | "patch_file") {
                            if let Some(p) = parsed_args.get("path").and_then(|v| v.as_str()) {
                                mark_agent_write(&write_tracker, p);
                            }
                        }

                        let exec_res = if tc.name == "run_command" {
                            let cmd_str = parsed_args
                                .get("command")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .trim()
                                .to_string();
                            let term_id = format!("term-{}", Uuid::new_v4());
                            let placeholder = TerminalCard {
                                id: term_id.clone(),
                                command: cmd_str.clone(),
                                output: String::new(),
                                exit_code: None,
                                status: "running".to_string(),
                                is_git_destructive: is_destructive_git_command(&cmd_str),
                            };
                            let (is_active, msg_opt) = {
                                let mut guard = self.inner.lock().await;
                                let active = guard.active_tab_id == tab_id;
                                let msg = guard.tab_by_id_mut(tab_id).and_then(|tab| {
                                    tab.messages
                                        .iter_mut()
                                        .find(|m| m.id == assistant_id)
                                        .map(|m| {
                                            m.terminals.push(placeholder);
                                            m.clone()
                                        })
                                });
                                (active, msg)
                            };
                            if is_active {
                                if let Some(cloned) = msg_opt {
                                    self.emit_event(RoomEvent::MessageUpsert(cloned));
                                }
                            }
                            let stream_state = self.clone();
                            let stream_tab_id = tab_id.to_string();
                            let stream_msg_id = assistant_id.clone();
                            let stream_term_id = term_id.clone();
                            run_command_streaming(
                                &ws_root,
                                &cmd_str,
                                Some(term_id.clone()),
                                |chunk, exit_code, status| {
                                    let ev = RoomEvent::TerminalOutput {
                                        terminal_id: stream_term_id.clone(),
                                        message_id: stream_msg_id.clone(),
                                        chunk: chunk.to_string(),
                                        exit_code,
                                        status: status.to_string(),
                                    };
                                    if let Ok(guard) = stream_state.inner.try_lock() {
                                        if guard.active_tab_id == stream_tab_id {
                                            drop(guard);
                                            stream_state.emit_event(ev);
                                        }
                                    } else {
                                        stream_state.emit_event(ev);
                                    }
                                },
                            )
                            .await
                            .map(|term| crate::workspace::ToolExecutionOutput {
                                content: format!(
                                    "Exit code: {}\n{}",
                                    term.exit_code
                                        .map(|c| c.to_string())
                                        .unwrap_or_else(|| "terminated".to_string()),
                                    term.output
                                ),
                                diff: None,
                                checkpoint: None,
                                terminal: Some(term),
                                sensitive_warning: None,
                            })
                        } else {
                            execute_tool(
                                &ws_root,
                                mode,
                                &tc.name,
                                &parsed_args,
                                current_change_source,
                            )
                            .await
                        };

                        match exec_res
                        {
                            Ok(out) => {
                                consecutive_tool_errors = 0;
                                if matches!(tc.name.as_str(), "write_file" | "patch_file") {
                                    any_edits_in_step = true;
                                }
                                let preview: String = out.content.chars().take(300).collect();
                                self.attach_tool_card(
                                    tab_id,
                                    &assistant_id,
                                    ToolCallCard {
                                        id: tc.id.clone(),
                                        tool_name: tc.name.clone(),
                                        args_preview: parsed_args.to_string().chars().take(120).collect(),
                                        status: "completed".to_string(),
                                        result_preview: preview,
                                        sensitive_warning: out.sensitive_warning.clone(),
                                    },
                                )
                                .await;

                                if let Some(diff) = out.diff {
                                    let (is_active, meta) = {
                                        let mut guard = self.inner.lock().await;
                                        let active = guard.active_tab_id == tab_id;
                                        if let Some(tab) = guard.tab_by_id_mut(tab_id) {
                                            tab.recent_diffs.push(diff.clone());
                                            if tab.recent_diffs.len() > 100 {
                                                tab.recent_diffs.remove(0);
                                            }
                                            if let Some(m) =
                                                tab.messages.iter_mut().find(|m| m.id == assistant_id)
                                            {
                                                m.diffs.push(diff.clone());
                                            }
                                            tab.git_status = inspect_git_status(&ws_root);
                                        }
                                        (active, guard.state_meta_event())
                                    };
                                    if is_active {
                                        self.emit_event(RoomEvent::DiffAdded(diff));
                                    }
                                    self.emit_event(meta);
                                }

                                if let Some(cp) = out.checkpoint {
                                    let meta = {
                                        let mut guard = self.inner.lock().await;
                                        if let Some(tab) = guard.tab_by_id_mut(tab_id) {
                                            tab.checkpoints.push(cp);
                                        }
                                        guard.state_meta_event()
                                    };
                                    self.emit_event(meta);
                                }

                                if let Some(term) = out.terminal {
                                    let is_new_card = tc.name != "run_command";
                                    let term_ev = if is_new_card {
                                        Some(RoomEvent::TerminalOutput {
                                            terminal_id: term.id.clone(),
                                            message_id: assistant_id.clone(),
                                            chunk: term.output.clone(),
                                            exit_code: term.exit_code,
                                            status: term.status.clone(),
                                        })
                                    } else {
                                        None
                                    };
                                    let (is_active, msg_copy) = {
                                        let mut guard = self.inner.lock().await;
                                        let active = guard.active_tab_id == tab_id;
                                        let msg = guard.tab_by_id_mut(tab_id).and_then(|tab| {
                                            tab.messages
                                                .iter_mut()
                                                .find(|m| m.id == assistant_id)
                                                .map(|m| {
                                                    if let Some(existing) =
                                                        m.terminals.iter_mut().find(|t| t.id == term.id)
                                                    {
                                                        *existing = term;
                                                    } else {
                                                        m.terminals.push(term);
                                                    }
                                                    m.clone()
                                                })
                                        });
                                        (active, msg)
                                    };
                                    if is_active {
                                        if let Some(m) = msg_copy {
                                            self.emit_event(RoomEvent::MessageUpsert(m));
                                        }
                                        if let Some(ev) = term_ev {
                                            self.emit_event(ev);
                                        }
                                    }
                                }

                                let truncated_tool_output: String =
                                    out.content.chars().take(12_000).collect();
                                llm_extra_messages.push(serde_json::json!({
                                    "role": "tool",
                                    "tool_call_id": tc.id,
                                    "content": truncated_tool_output
                                }));
                            }
                            Err(err) => {
                                consecutive_tool_errors += 1;
                                self.attach_tool_card(
                                    tab_id,
                                    &assistant_id,
                                    ToolCallCard {
                                        id: tc.id.clone(),
                                        tool_name: tc.name.clone(),
                                        args_preview: parsed_args.to_string().chars().take(120).collect(),
                                        status: "error".to_string(),
                                        result_preview: err.clone(),
                                        sensitive_warning: None,
                                    },
                                )
                                .await;
                                llm_extra_messages.push(serde_json::json!({
                                    "role": "tool",
                                    "tool_call_id": tc.id,
                                    "content": format!("Tool error: {err}")
                                }));
                            }
                        }

                        if consecutive_tool_errors >= MAX_CONSECUTIVE_TOOL_ERRORS {
                            self.pause_with_reason_for_tab(
                                tab_id,
                                "Loop guard triggered after 3 consecutive tool errors.",
                            )
                            .await;
                            break;
                        }
                    }

                    if consecutive_tool_errors >= MAX_CONSECUTIVE_TOOL_ERRORS {
                        break;
                    }

                    if mode == AgentMode::Build && any_edits_in_step && !*cancel_rx.borrow() {
                        let verify_cmd_opt = {
                            let guard = self.inner.lock().await;
                            guard
                                .tabs
                                .iter()
                                .find(|t| t.id == tab_id)
                                .and_then(|t| t.preview.auto_verify_cmd.clone())
                        };
                        if let Some(verify_cmd) = verify_cmd_opt {
                            match run_auto_verify(&ws_root, &verify_cmd).await {
                                Ok(outcome) => {
                                    let term = outcome.terminal;
                                    let term_ev = RoomEvent::TerminalOutput {
                                        terminal_id: term.id.clone(),
                                        message_id: assistant_id.clone(),
                                        chunk: term.output.clone(),
                                        exit_code: term.exit_code,
                                        status: term.status.clone(),
                                    };
                                    let (is_active, msg_copy) = {
                                        let mut guard = self.inner.lock().await;
                                        let active = guard.active_tab_id == tab_id;
                                        let msg = guard.tab_by_id_mut(tab_id).and_then(|tab| {
                                            tab.messages
                                                .iter_mut()
                                                .find(|m| m.id == assistant_id)
                                                .map(|m| {
                                                    m.terminals.push(term);
                                                    m.clone()
                                                })
                                        });
                                        (active, msg)
                                    };
                                    if is_active {
                                        if let Some(m) = msg_copy {
                                            self.emit_event(RoomEvent::MessageUpsert(m));
                                        }
                                        self.emit_event(term_ev);
                                    }

                                    if outcome.passed {
                                        if is_active {
                                            self.emit_event(RoomEvent::SystemNotice {
                                                text: format!("Auto-verify passed: {verify_cmd}"),
                                                level: "info".to_string(),
                                            });
                                        }
                                    } else {
                                        current_change_source = ChangeSource::AutoVerifyFix;
                                        let truncated: String =
                                            outcome.output.chars().take(6_000).collect();
                                        self.post_system_message_to_tab(
                                            tab_id,
                                            &format!(
                                                "Auto-verify `{verify_cmd}` failed (exit {:?}). Asking agent to fix...",
                                                outcome.exit_code
                                            ),
                                            "warn",
                                        )
                                        .await;
                                        llm_extra_messages.push(serde_json::json!({
                                            "role": "user",
                                            "content": format!(
                                                "Auto-verify command `{verify_cmd}` failed with exit code {:?}:\n{truncated}\nPlease diagnose and fix the issue.",
                                                outcome.exit_code
                                            )
                                        }));
                                    }
                                }
                                Err(err) => {
                                    let is_active =
                                        self.inner.lock().await.active_tab_id == tab_id;
                                    if is_active {
                                        self.emit_event(RoomEvent::SystemNotice {
                                            text: format!("Auto-verify failed to launch: {err}"),
                                            level: "warn".to_string(),
                                        });
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Turn cleanup & drain next queued prompt while keeping turn.busy = true
        let next_queued = {
            let mut guard = self.inner.lock().await;
            let next = if let Some(tab) = guard.tab_by_id_mut(tab_id) {
                tab.turn.active_prompt_id = None;
                tab.turn.active_author = None;
                tab.active_abort = None;
                tab.cancel_tx = None;
                if !*cancel_rx.borrow()
                    && tab.turn.loop_paused_reason.is_none()
                    && !tab.queue.is_empty()
                {
                    Some(tab.queue.remove(0))
                } else {
                    tab.turn.busy = false;
                    None
                }
            } else {
                None
            };
            let meta = guard.state_meta_event();
            (next, meta)
        };

        self.emit_event(next_queued.1);
        self.persist_current().await;

        next_queued.0
    }

    async fn await_host_approval(
        &self,
        tab_id: &str,
        message_id: &str,
        kind: String,
        title: String,
        detail: String,
        command_or_path: String,
    ) -> bool {
        let approval_id = format!("appr-{}", Uuid::new_v4());
        let (tx, rx) = oneshot::channel();
        let (is_active, req) = {
            let mut guard = self.inner.lock().await;
            let active = guard.active_tab_id == tab_id;
            let req = if let Some(tab) = guard.tab_by_id_mut(tab_id) {
                let requested_by = tab.turn.active_author.unwrap_or(PeerRole::Host);
                let req = ApprovalRequest {
                    id: approval_id.clone(),
                    kind,
                    title,
                    detail,
                    command_or_path,
                    requested_by,
                    resolved: None,
                };
                tab.pending_approvals.insert(approval_id.clone(), tx);
                if let Some(m) = tab.messages.iter_mut().find(|m| m.id == message_id) {
                    m.approval = Some(req.clone());
                }
                req
            } else {
                ApprovalRequest {
                    id: approval_id.clone(),
                    kind,
                    title,
                    detail,
                    command_or_path,
                    requested_by: PeerRole::Host,
                    resolved: None,
                }
            };
            (active, req)
        };

        if is_active {
            self.emit_event(RoomEvent::ApprovalUpdated {
                message_id: message_id.to_string(),
                approval: req.clone(),
            });
        }

        let approved = rx.await.unwrap_or(false);

        let is_active = {
            let mut guard = self.inner.lock().await;
            let active = guard.active_tab_id == tab_id;
            if let Some(tab) = guard.tab_by_id_mut(tab_id) {
                if let Some(m) = tab.messages.iter_mut().find(|m| m.id == message_id) {
                    if let Some(ap) = &mut m.approval {
                        ap.resolved = Some(approved);
                    }
                }
            }
            active
        };

        if is_active {
            let mut resolved_req = req;
            resolved_req.resolved = Some(approved);
            self.emit_event(RoomEvent::ApprovalUpdated {
                message_id: message_id.to_string(),
                approval: resolved_req,
            });
        }

        approved
    }

    async fn attach_tool_card(&self, tab_id: &str, message_id: &str, card: ToolCallCard) {
        let (is_active, updated) = {
            let mut guard = self.inner.lock().await;
            let active = guard.active_tab_id == tab_id;
            let msg = guard.tab_by_id_mut(tab_id).and_then(|tab| {
                tab.messages
                    .iter_mut()
                    .find(|m| m.id == message_id)
                    .map(|m| {
                        m.tool_calls.push(card);
                        m.clone()
                    })
            });
            (active, msg)
        };
        if is_active {
            if let Some(msg) = updated {
                self.emit_event(RoomEvent::MessageUpsert(msg));
            }
        }
    }

    async fn post_system_message_to_tab(&self, tab_id: &str, text: &str, level: &str) {
        match level {
            "error" => crate::logger::log_error("agent", text),
            "warn" => crate::logger::log_warn("agent", text),
            _ => crate::logger::log_info("agent", text),
        }
        let msg = ChatMessage {
            id: format!("sys-{}", Uuid::new_v4()),
            author: MessageAuthor::System,
            author_label: "System".to_string(),
            content: text.to_string(),
            timestamp: now_millis(),
            slot_id: None,
            model_badge: None,
            streaming: false,
            attachments: Vec::new(),
            tool_calls: Vec::new(),
            diffs: Vec::new(),
            terminals: Vec::new(),
            approval: None,
        };
        let is_active = {
            let mut guard = self.inner.lock().await;
            let active = guard.active_tab_id == tab_id;
            if let Some(tab) = guard.tab_by_id_mut(tab_id) {
                tab.messages.push(msg.clone());
            }
            active
        };
        if is_active {
            self.emit_event(RoomEvent::MessageUpsert(msg));
            self.emit_event(RoomEvent::SystemNotice {
                text: text.to_string(),
                level: level.to_string(),
            });
        }
    }

    async fn pause_with_reason_for_tab(&self, tab_id: &str, reason: &str) {
        let meta = {
            let mut guard = self.inner.lock().await;
            if let Some(tab) = guard.tab_by_id_mut(tab_id) {
                tab.turn.retry_available = tab.last_failed_prompt.is_some();
                tab.turn.loop_paused_reason = Some(reason.to_string());
            }
            guard.state_meta_event()
        };
        self.emit_event(meta);
    }

    #[allow(clippy::too_many_arguments)]
    async fn stream_chat_completion(
        &self,
        tab_id: &str,
        base_url: &str,
        api_key: &str,
        provider_type: crate::types::ProviderType,
        model: &str,
        messages: &[serde_json::Value],
        mode: AgentMode,
        assistant_id: &str,
        cancel_rx: watch::Receiver<bool>,
    ) -> StreamOutcome {
        let url = format!("{}/chat/completions", base_url.trim_end_matches('/'));
        crate::logger::log_info("llm", format!("Starting stream request to {url} (model={model})"));
        let body = serde_json::json!({
            "model": model,
            "messages": messages,
            "tools": tool_definitions(mode),
            "stream": true,
        });

        let mut req = self.http_client.post(&url).bearer_auth(api_key).json(&body);
        if provider_type == crate::types::ProviderType::Openrouter
            || base_url.contains("openrouter.ai")
        {
            req = req
                .header("HTTP-Referer", "https://shareagent.app")
                .header("X-Title", "ShareAGent");
        }

        let resp = match tokio::time::timeout(std::time::Duration::from_secs(60), req.send()).await
        {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => {
                return StreamOutcome::FatalError(format!(
                    "Request failed: {}",
                    scrub_secret(&e.to_string(), api_key)
                ))
            }
            Err(_) => {
                return StreamOutcome::FatalError(
                    "Provider request timed out after 60s.".to_string(),
                )
            }
        };

        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            let err_body = resp.text().await.unwrap_or_default();
            let clean_body = scrub_secret(&err_body, api_key);
            let snippet: String = clean_body.chars().take(240).collect();
            if matches!(status, 401 | 402 | 403 | 429)
                || clean_body.to_ascii_lowercase().contains("rate limit")
            {
                return StreamOutcome::FailoverError {
                    status_code: status,
                    reason: format!("HTTP {status}: {snippet}"),
                };
            }
            return StreamOutcome::FatalError(format!("HTTP {status}: {snippet}"));
        }

        let mut full_text = String::new();
        let mut tokens_used = 0u64;
        let mut tool_acc: HashMap<usize, AccumulatedToolCall> = HashMap::new();
        let mut buffer = String::new();
        let mut byte_stream = resp.bytes_stream();

        loop {
            let next_chunk =
                tokio::time::timeout(std::time::Duration::from_secs(60), byte_stream.next()).await;
            let chunk_res = match next_chunk {
                Ok(Some(res)) => res,
                Ok(None) => break,
                Err(_) => {
                    return StreamOutcome::FatalError(
                        "Provider stream timed out after 60s without data.".to_string(),
                    )
                }
            };
            if *cancel_rx.borrow() {
                return StreamOutcome::Cancelled;
            }
            let bytes = match chunk_res {
                Ok(b) => b,
                Err(e) => {
                    return StreamOutcome::FatalError(format!(
                        "Stream read error: {}",
                        scrub_secret(&e.to_string(), api_key)
                    ))
                }
            };
            buffer.push_str(&String::from_utf8_lossy(&bytes));

            while let Some(newline_idx) = buffer.find('\n') {
                let line = buffer[..newline_idx].trim().to_string();
                buffer.drain(..=newline_idx);

                if line.is_empty() || line.starts_with(':') {
                    continue;
                }
                let Some(data) = line.strip_prefix("data:") else {
                    continue;
                };
                let payload = data.trim();
                if payload == "[DONE]" {
                    let mut calls: Vec<(usize, AccumulatedToolCall)> =
                        tool_acc.into_iter().collect();
                    calls.sort_by_key(|(idx, _)| *idx);
                    return StreamOutcome::Completed {
                        text: full_text,
                        tool_calls: calls.into_iter().map(|(_, c)| c).collect(),
                        tokens_used,
                    };
                }

                let Ok(val) = serde_json::from_str::<serde_json::Value>(payload) else {
                    continue;
                };

                let err_obj_opt = val
                    .get("error")
                    .or_else(|| val.as_array().and_then(|arr| arr.first()).and_then(|item| item.get("error")));
                if let Some(err_obj) = err_obj_opt {
                    let code = err_obj.get("code").and_then(|v| v.as_u64()).unwrap_or(429) as u16;
                    let raw_msg = err_obj
                        .get("message")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Provider stream error");
                    let msg = scrub_secret(raw_msg, api_key);
                    if matches!(code, 401 | 402 | 403 | 429)
                        || msg.to_ascii_lowercase().contains("rate limit")
                    {
                        return StreamOutcome::FailoverError {
                            status_code: code,
                            reason: msg,
                        };
                    }
                    return StreamOutcome::FatalError(msg);
                }

                if let Some(total) = val
                    .get("usage")
                    .and_then(|u| u.get("total_tokens"))
                    .and_then(|v| v.as_u64())
                {
                    tokens_used = total;
                }

                let Some(choice) = val.get("choices").and_then(|c| c.get(0)) else {
                    continue;
                };
                let Some(delta) = choice.get("delta") else {
                    continue;
                };

                if let Some(text_piece) = delta.get("content").and_then(|v| v.as_str()) {
                    if !text_piece.is_empty() {
                        full_text.push_str(text_piece);
                        let is_active = {
                            let mut guard = self.inner.lock().await;
                            let active = guard.active_tab_id == tab_id;
                            if let Some(tab) = guard.tab_by_id_mut(tab_id) {
                                if let Some(m) =
                                    tab.messages.iter_mut().find(|m| m.id == assistant_id)
                                {
                                    m.content.push_str(text_piece);
                                }
                            }
                            active
                        };
                        if is_active {
                            self.emit_event(RoomEvent::StreamDelta {
                                message_id: assistant_id.to_string(),
                                delta: text_piece.to_string(),
                            });
                        }
                    }
                }

                if let Some(tc_arr) = delta.get("tool_calls").and_then(|v| v.as_array()) {
                    for tc in tc_arr {
                        let idx = tc.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                        let entry = tool_acc.entry(idx).or_insert_with(|| AccumulatedToolCall {
                            id: format!("call-{}", Uuid::new_v4()),
                            name: String::new(),
                            arguments: String::new(),
                            extra_content: None,
                        });
                        if let Some(id) = tc.get("id").and_then(|v| v.as_str()) {
                            if !id.is_empty() {
                                entry.id = id.to_string();
                            }
                        }
                        if let Some(extra) = tc.get("extra_content") {
                            if !extra.is_null() {
                                entry.extra_content = Some(extra.clone());
                            }
                        }
                        if let Some(func) = tc.get("function") {
                            if let Some(name) = func.get("name").and_then(|v| v.as_str()) {
                                entry.name.push_str(name);
                            }
                            if let Some(args) = func.get("arguments").and_then(|v| v.as_str()) {
                                entry.arguments.push_str(args);
                            }
                        }
                    }
                }
            }
        }

        let mut calls: Vec<(usize, AccumulatedToolCall)> = tool_acc.into_iter().collect();
        calls.sort_by_key(|(idx, _)| *idx);
        StreamOutcome::Completed {
            text: full_text,
            tool_calls: calls.into_iter().map(|(_, c)| c).collect(),
            tokens_used,
        }
    }
}

#[derive(Debug, Clone)]
struct AccumulatedToolCall {
    id: String,
    name: String,
    arguments: String,
    extra_content: Option<serde_json::Value>,
}

enum StreamOutcome {
    Completed {
        text: String,
        tool_calls: Vec<AccumulatedToolCall>,
        tokens_used: u64,
    },
    FailoverError {
        status_code: u16,
        reason: String,
    },
    FatalError(String),
    Cancelled,
}

pub fn compact_messages_vec(
    messages: &mut Vec<ChatMessage>,
    workspace_label: &str,
    modified_files: &[String],
    keep_recent: usize,
) -> bool {
    if messages.len() <= keep_recent {
        return false;
    }

    let split_idx = messages.len().saturating_sub(keep_recent);
    let older = messages.drain(..split_idx).collect::<Vec<_>>();

    let mut unique_files = Vec::new();
    for f in modified_files {
        if !unique_files.contains(f) {
            unique_files.push(f.clone());
        }
    }

    let mut summary_lines = Vec::new();
    summary_lines.push("[Compacted Session Summary]".to_string());
    summary_lines.push(format!("Workspace: {workspace_label}"));
    if !unique_files.is_empty() {
        summary_lines.push(format!("Files touched: {}", unique_files.join(", ")));
    }
    summary_lines.push(format!("Condensed {} earlier messages:", older.len()));

    for msg in older.iter().take(16) {
        let role = match msg.author {
            MessageAuthor::Host => "Host",
            MessageAuthor::Guest => "Guest",
            MessageAuthor::Agent => "Agent",
            MessageAuthor::System => "System",
        };
        let snippet: String = msg
            .content
            .replace('\n', " ")
            .chars()
            .take(140)
            .collect();
        if !snippet.is_empty() {
            summary_lines.push(format!("- {role} ({}): {snippet}", msg.author_label));
        }
    }

    let summary_msg = ChatMessage {
        id: format!("compact-{}", Uuid::new_v4()),
        author: MessageAuthor::System,
        author_label: "Context Compactor".to_string(),
        content: summary_lines.join("\n"),
        timestamp: now_millis(),
        slot_id: None,
        model_badge: None,
        streaming: false,
        attachments: Vec::new(),
        tool_calls: Vec::new(),
        diffs: Vec::new(),
        terminals: Vec::new(),
        approval: None,
    };

    messages.insert(0, summary_msg);
    true
}

fn build_llm_messages(
    messages: &[ChatMessage],
    mode: AgentMode,
    workspace_root: Option<&Path>,
) -> Vec<serde_json::Value> {
    let ws_display = workspace_root
        .map(|p| p.display().to_string())
        .unwrap_or_else(|| "None selected".to_string());

    let mode_instructions = match mode {
        AgentMode::Plan => {
            "You are in PLAN MODE (inspect-only). Only `list_files` and `read_file` are allowed. Do NOT attempt to write files or run commands. Inspect relevant files and present a clear, step-by-step implementation plan."
        }
        AgentMode::Build => {
            "You are in BUILD MODE. You may use `list_files`, `read_file`, `write_file`, `patch_file`, and `run_command` (which requires Host approval). Keep edits focused, clean, and verified."
        }
    };

    let mut system_prompt = format!(
        "You are ShareAGent, a collaborative AI coding assistant shared by a Host and Guest.\nWorkspace root: {ws_display}\n{mode_instructions}"
    );

    let mut out = Vec::new();
    for msg in messages {
        if msg.content.trim().is_empty() && msg.attachments.is_empty() {
            continue;
        }
        if msg.author == MessageAuthor::System {
            if msg.content.starts_with("[Compacted Session Summary]") {
                system_prompt.push_str("\n\n");
                system_prompt.push_str(&msg.content);
            }
            continue;
        }
        let role = match msg.author {
            MessageAuthor::Agent => "assistant",
            MessageAuthor::Host | MessageAuthor::Guest => "user",
            MessageAuthor::System => continue,
        };
        let text = match msg.author {
            MessageAuthor::Host | MessageAuthor::Guest => {
                if msg.content.trim().is_empty() {
                    format!("[{}]: (attached image)", msg.author_label)
                } else {
                    format!("[{}]: {}", msg.author_label, msg.content)
                }
            }
            _ => msg.content.clone(),
        };
        if msg.attachments.is_empty() {
            out.push(serde_json::json!({
                "role": role,
                "content": text
            }));
        } else {
            let mut parts = vec![serde_json::json!({
                "type": "text",
                "text": text
            })];
            for url in &msg.attachments {
                parts.push(serde_json::json!({
                    "type": "image_url",
                    "image_url": { "url": url }
                }));
            }
            out.push(serde_json::json!({
                "role": role,
                "content": parts
            }));
        }
    }

    out.insert(
        0,
        serde_json::json!({
            "role": "system",
            "content": system_prompt
        }),
    );

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_msg(author: MessageAuthor, text: &str) -> ChatMessage {
        ChatMessage {
            id: Uuid::new_v4().to_string(),
            author,
            author_label: "User".to_string(),
            content: text.to_string(),
            timestamp: 1,
            slot_id: None,
            model_badge: None,
            streaming: false,
            attachments: vec![],
            tool_calls: vec![],
            diffs: vec![],
            terminals: vec![],
            approval: None,
        }
    }

    #[test]
    fn auto_compact_reduces_older_messages_and_keeps_recent_six() {
        let mut msgs: Vec<ChatMessage> = (0..12)
            .map(|i| sample_msg(MessageAuthor::Host, &format!("Message number {i} {}", "x".repeat(50))))
            .collect();

        let compacted = compact_messages_vec(
            &mut msgs,
            "D:/demo/app",
            &["src/main.ts".to_string(), "src/main.ts".to_string()],
            COMPACT_KEEP_RECENT,
        );

        assert!(compacted);
        // 1 summary block + 6 kept recent messages = 7
        assert_eq!(msgs.len(), 7);
        assert_eq!(msgs[0].author, MessageAuthor::System);
        assert!(msgs[0].content.contains("[Compacted Session Summary]"));
        assert!(msgs[0].content.contains("D:/demo/app"));
        assert!(msgs[0].content.contains("src/main.ts"));
        assert!(msgs[1].content.contains("Message number 6"));
        assert!(msgs[6].content.contains("Message number 11"));
    }

    #[tokio::test]
    async fn turn_queue_and_mode_gating_work() {
        let sink: Arc<dyn Fn(RoomEvent) + Send + Sync> = Arc::new(|_| {});
        let state = AppState::new(sink);

        state.set_mode(AgentMode::Plan).await.unwrap();
        let snap = state.get_snapshot().await;
        assert_eq!(snap.mode, AgentMode::Plan);

        // Simulate active turn lock and verify incoming prompts queue cleanly
        {
            let mut guard = state.inner.lock().await;
            guard.turn.busy = true;
        }

        state
            .send_prompt(
                PeerRole::Guest,
                "Alice".to_string(),
                "Check auth".to_string(),
                vec![],
            )
            .await
            .unwrap();
        let snap_queued = state.get_snapshot().await;
        assert_eq!(snap_queued.queue.len(), 1);
        assert_eq!(snap_queued.queue[0].author, PeerRole::Guest);
        assert_eq!(snap_queued.queue[0].author_label, "Alice");
    }
}
