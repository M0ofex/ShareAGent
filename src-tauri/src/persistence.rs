use crate::types::{
    AgentMode, ChatMessage, CheckpointView, DiffCard, PeerRole, ProviderSlot, ProviderType,
    SessionSnapshot, SlotStatus,
};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PersistedProviderSlot {
    pub id: String,
    pub label: String,
    pub owner: PeerRole,
    pub provider_type: ProviderType,
    pub base_url: String,
    pub model: String,
    pub status: SlotStatus,
    #[serde(default)]
    pub requests_count: u64,
    #[serde(default)]
    pub tokens_used: u64,
    #[serde(default)]
    pub persist_encrypted: bool,
}

impl PersistedProviderSlot {
    pub fn from_slot(slot: &ProviderSlot) -> Self {
        Self {
            id: slot.id.clone(),
            label: slot.label.clone(),
            owner: slot.owner,
            provider_type: slot.provider_type,
            base_url: slot.base_url.clone(),
            model: slot.model.clone(),
            status: match slot.status {
                SlotStatus::Disabled => SlotStatus::Disabled,
                _ => SlotStatus::Standby,
            },
            requests_count: slot.requests_count,
            tokens_used: slot.tokens_used,
            persist_encrypted: false,
        }
    }

    pub fn into_slot(self) -> ProviderSlot {
        ProviderSlot {
            id: self.id,
            label: self.label,
            owner: self.owner,
            provider_type: self.provider_type,
            base_url: self.base_url,
            api_key: String::new(),
            model: self.model,
            status: self.status,
            cooldown_until: None,
            requests_count: self.requests_count,
            tokens_used: self.tokens_used,
            persist_encrypted: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PersistedSession {
    pub session_id: String,
    #[serde(default)]
    pub workspace_root: Option<String>,
    pub mode: AgentMode,
    #[serde(default)]
    pub messages: Vec<ChatMessage>,
    #[serde(default)]
    pub checkpoints: Vec<CheckpointView>,
    #[serde(default)]
    pub recent_diffs: Vec<DiffCard>,
    #[serde(default)]
    pub provider_slots: Vec<PersistedProviderSlot>,
    #[serde(default)]
    pub active_slot_id: Option<String>,
    #[serde(default)]
    pub preview_port: Option<u16>,
    #[serde(default)]
    pub auto_verify_cmd: Option<String>,
}

impl PersistedSession {
    pub fn from_runtime(snapshot: &SessionSnapshot, slots: &[ProviderSlot]) -> Self {
        let messages = snapshot
            .messages
            .iter()
            .cloned()
            .map(|mut msg| {
                msg.streaming = false;
                msg
            })
            .collect();

        let provider_slots = slots
            .iter()
            .map(PersistedProviderSlot::from_slot)
            .collect();

        Self {
            session_id: snapshot.session_id.clone(),
            workspace_root: snapshot.workspace_root.clone(),
            mode: snapshot.mode,
            messages,
            checkpoints: snapshot.checkpoints.clone(),
            recent_diffs: snapshot.recent_diffs.clone(),
            provider_slots,
            active_slot_id: snapshot.active_slot_id.clone(),
            preview_port: snapshot.preview.local_port,
            auto_verify_cmd: snapshot.preview.auto_verify_cmd.clone(),
        }
    }
}

pub fn default_session_path(workspace_root: Option<&Path>) -> PathBuf {
    if let Some(root) = workspace_root {
        return root.join(".shareagent").join("session.json");
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        return PathBuf::from(appdata).join("ShareAGent").join("session.json");
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join(".shareagent").join("session.json");
    }
    std::env::temp_dir().join("shareagent").join("session.json")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersistedTab {
    pub id: String,
    pub title: String,
    pub session: PersistedSession,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersistedTabsState {
    pub active_tab_id: String,
    pub tabs: Vec<PersistedTab>,
    #[serde(default)]
    pub provider_slots: Vec<PersistedProviderSlot>,
    #[serde(default)]
    pub active_slot_id: Option<String>,
}

pub fn tabs_state_path() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        return PathBuf::from(appdata).join("ShareAGent").join("tabs.json");
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join(".shareagent").join("tabs.json");
    }
    std::env::temp_dir().join("shareagent").join("tabs.json")
}

fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "Invalid persistence path without parent directory".to_string())?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("Failed to create persistence directory {}: {e}", parent.display()))?;

    let payload = serde_json::to_vec_pretty(value)
        .map_err(|e| format!("Failed to serialize persisted state: {e}"))?;

    let tmp_name = format!(".state.{}.tmp", Uuid::new_v4());
    let tmp_path = parent.join(tmp_name);

    {
        let mut file = File::create(&tmp_path)
            .map_err(|e| format!("Failed to create temp persistence file: {e}"))?;
        file.write_all(&payload)
            .map_err(|e| format!("Failed to write temp persistence file: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("Failed to sync temp persistence file: {e}"))?;
    }

    if let Err(e) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Failed to atomically rename session file: {e}"));
    }

    Ok(())
}

pub fn save_session_atomic(path: &Path, session: &PersistedSession) -> Result<(), String> {
    write_json_atomic(path, session)
}

pub fn save_tabs_state(state: &PersistedTabsState) -> Result<PathBuf, String> {
    let path = tabs_state_path();
    write_json_atomic(&path, state)?;
    Ok(path)
}

pub fn load_tabs_state() -> Result<Option<PersistedTabsState>, String> {
    let path = tabs_state_path();
    if !path.exists() {
        return Ok(None);
    }
    let bytes = fs::read(&path)
        .map_err(|e| format!("Failed to read persisted tabs {}: {e}", path.display()))?;
    let parsed: PersistedTabsState = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Failed to parse persisted tabs JSON: {e}"))?;
    Ok(Some(parsed))
}

pub fn save_default_session(
    workspace_root: Option<&Path>,
    session: &PersistedSession,
) -> Result<PathBuf, String> {
    let path = default_session_path(workspace_root);
    save_session_atomic(&path, session)?;
    Ok(path)
}

pub fn load_session(path: &Path) -> Result<Option<PersistedSession>, String> {
    if !path.exists() {
        return Ok(None);
    }
    let bytes = fs::read(path)
        .map_err(|e| format!("Failed to read persisted session {}: {e}", path.display()))?;
    let parsed: PersistedSession = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Failed to parse persisted session JSON: {e}"))?;
    Ok(Some(parsed))
}

pub fn load_default_session(
    workspace_root: Option<&Path>,
) -> Result<Option<PersistedSession>, String> {
    let path = default_session_path(workspace_root);
    load_session(&path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{
        ChangeSource, GitStatusView, MessageAuthor, PreviewState, TurnState,
    };

    #[test]
    fn strips_raw_api_keys_before_disk_persistence_and_roundtrips_metadata() {
        let temp_dir = std::env::temp_dir().join(format!("shareagent_persist_test_{}", Uuid::new_v4()));
        let session_file = temp_dir.join(".shareagent").join("session.json");

        let raw_secret = "sk-or-v1-ULTRA_SECRET_KEY_DO_NOT_PERSIST_7788";
        let slot = ProviderSlot {
            id: "slot-host-1".to_string(),
            label: "Host OpenRouter".to_string(),
            owner: PeerRole::Host,
            provider_type: ProviderType::Openrouter,
            base_url: "https://openrouter.ai/api/v1".to_string(),
            api_key: raw_secret.to_string(),
            model: "anthropic/claude-3.7-sonnet".to_string(),
            status: SlotStatus::Active,
            cooldown_until: None,
            requests_count: 12,
            tokens_used: 3450,
            persist_encrypted: true,
        };

        let snapshot = SessionSnapshot {
            session_id: "sess-1".to_string(),
            active_tab_id: "tab-1".to_string(),
            tabs: vec![],
            workspace_root: Some("D:/demo".to_string()),
            mode: AgentMode::Build,
            messages: vec![ChatMessage {
                id: "msg-1".to_string(),
                author: MessageAuthor::Guest,
                author_label: "Sami".to_string(),
                content: "Refactor auth helper".to_string(),
                timestamp: 1700000000,
                slot_id: Some("slot-host-1".to_string()),
                model_badge: Some("Host OpenRouter · anthropic/claude-3.7-sonnet".to_string()),
                streaming: true,
                tool_calls: vec![],
                diffs: vec![],
                terminals: vec![],
                approval: None,
                attachments: vec![],
            }],
            queue: vec![],
            turn: TurnState::default(),
            providers: vec![slot.to_view()],
            active_slot_id: Some("slot-host-1".to_string()),
            recent_diffs: vec![DiffCard {
                id: "diff-1".to_string(),
                file_path: "src/auth.ts".to_string(),
                unified_diff: "@@ -1 +1 @@\n-old\n+new\n".to_string(),
                source: ChangeSource::AgentPrompt,
                additions: 1,
                deletions: 1,
                timestamp: 1700000005,
            }],
            checkpoints: vec![CheckpointView {
                id: "cp-1".to_string(),
                step_label: "Update src/auth.ts".to_string(),
                files_touched: vec!["src/auth.ts".to_string()],
                timestamp: 1700000005,
                source: ChangeSource::AgentPrompt,
            }],
            git_status: GitStatusView::default(),
            preview: PreviewState {
                running: true,
                local_port: Some(5173),
                url: Some("http://127.0.0.1:5173".to_string()),
                auto_verify_cmd: Some("npm run test".to_string()),
            },
            connected_peers: vec![],
            context_char_estimate: 21,
            project_scripts: vec![],
        };

        let persisted = PersistedSession::from_runtime(&snapshot, &[slot]);
        save_session_atomic(&session_file, &persisted).expect("atomic save failed");

        let raw_disk_text = fs::read_to_string(&session_file).expect("read raw json failed");
        assert!(
            !raw_disk_text.contains("ULTRA_SECRET_KEY"),
            "Raw API key leaked to disk!"
        );
        assert!(
            !raw_disk_text.contains("api_key"),
            "api_key field must not exist in persisted JSON"
        );

        let loaded = load_session(&session_file)
            .expect("load failed")
            .expect("session missing");
        assert_eq!(loaded.session_id, "sess-1");
        assert_eq!(loaded.messages.len(), 1);
        assert!(!loaded.messages[0].streaming);
        assert_eq!(loaded.messages[0].author, MessageAuthor::Guest);
        assert_eq!(loaded.recent_diffs[0].source, ChangeSource::AgentPrompt);
        assert_eq!(loaded.checkpoints[0].files_touched, vec!["src/auth.ts"]);
        assert_eq!(loaded.provider_slots.len(), 1);

        let restored_slot = loaded.provider_slots[0].clone().into_slot();
        assert!(restored_slot.api_key.is_empty());
        assert_eq!(restored_slot.tokens_used, 3450);

        let _ = fs::remove_dir_all(&temp_dir);
    }
}
