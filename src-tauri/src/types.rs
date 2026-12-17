use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PeerRole {
    Host,
    Guest,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum AgentMode {
    Plan,
    #[default]
    Build,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MessageAuthor {
    Host,
    Guest,
    Agent,
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChangeSource {
    AgentPrompt,
    AutoVerifyFix,
    ExternalManualEdit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SlotStatus {
    Active,
    Standby,
    RateLimited,
    Error,
    Disabled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderType {
    Openrouter,
    OpenaiCompatible,
}

pub fn mask_api_key(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    let len = chars.len();
    if len <= 4 {
        return "****".to_string();
    }
    if len <= 8 {
        let prefix: String = chars[..2].iter().collect();
        let suffix: String = chars[len - 2..].iter().collect();
        return format!("{prefix}...{suffix}");
    }
    let prefix_len = 6.min(len - 4);
    let prefix: String = chars[..prefix_len].iter().collect();
    let suffix: String = chars[len - 4..].iter().collect();
    format!("{prefix}...{suffix}")
}

#[derive(Clone)]
pub struct ProviderSlot {
    pub id: String,
    pub label: String,
    pub owner: PeerRole,
    pub provider_type: ProviderType,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub status: SlotStatus,
    pub cooldown_until: Option<u64>,
    pub requests_count: u64,
    pub tokens_used: u64,
    pub persist_encrypted: bool,
}

impl fmt::Debug for ProviderSlot {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ProviderSlot")
            .field("id", &self.id)
            .field("label", &self.label)
            .field("owner", &self.owner)
            .field("provider_type", &self.provider_type)
            .field("base_url", &self.base_url)
            .field("api_key", &"[REDACTED]")
            .field("model", &self.model)
            .field("status", &self.status)
            .field("cooldown_until", &self.cooldown_until)
            .field("requests_count", &self.requests_count)
            .field("tokens_used", &self.tokens_used)
            .field("persist_encrypted", &self.persist_encrypted)
            .finish()
    }
}

impl ProviderSlot {
    pub fn to_view(&self) -> ProviderSlotView {
        let has_key = !self.api_key.trim().is_empty();
        ProviderSlotView {
            id: self.id.clone(),
            label: self.label.clone(),
            owner: self.owner,
            provider_type: self.provider_type,
            base_url: self.base_url.clone(),
            model: self.model.clone(),
            status: self.status,
            cooldown_until: self.cooldown_until,
            requests_count: self.requests_count,
            tokens_used: self.tokens_used,
            masked_key: mask_api_key(&self.api_key),
            has_key,
            persist_encrypted: self.persist_encrypted,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderSlotView {
    pub id: String,
    pub label: String,
    pub owner: PeerRole,
    pub provider_type: ProviderType,
    pub base_url: String,
    pub model: String,
    pub status: SlotStatus,
    #[serde(default)]
    pub cooldown_until: Option<u64>,
    #[serde(default)]
    pub requests_count: u64,
    #[serde(default)]
    pub tokens_used: u64,
    pub masked_key: String,
    pub has_key: bool,
    #[serde(default)]
    pub persist_encrypted: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderSlotInput {
    #[serde(default)]
    pub id: Option<String>,
    pub label: String,
    pub owner: PeerRole,
    pub provider_type: ProviderType,
    pub base_url: String,
    #[serde(default)]
    pub api_key: Option<String>,
    pub model: String,
    #[serde(default)]
    pub persist_encrypted: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToolCallCard {
    pub id: String,
    pub tool_name: String,
    pub args_preview: String,
    pub status: String,
    pub result_preview: String,
    #[serde(default)]
    pub sensitive_warning: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiffCard {
    pub id: String,
    pub file_path: String,
    pub unified_diff: String,
    pub source: ChangeSource,
    pub additions: usize,
    pub deletions: usize,
    pub timestamp: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TerminalCard {
    pub id: String,
    pub command: String,
    pub output: String,
    #[serde(default)]
    pub exit_code: Option<i32>,
    pub status: String,
    #[serde(default)]
    pub is_git_destructive: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApprovalRequest {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub detail: String,
    pub command_or_path: String,
    pub requested_by: PeerRole,
    #[serde(default)]
    pub resolved: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatMessage {
    pub id: String,
    pub author: MessageAuthor,
    pub author_label: String,
    pub content: String,
    pub timestamp: u64,
    #[serde(default)]
    pub slot_id: Option<String>,
    #[serde(default)]
    pub model_badge: Option<String>,
    #[serde(default)]
    pub streaming: bool,
    #[serde(default)]
    pub tool_calls: Vec<ToolCallCard>,
    #[serde(default)]
    pub diffs: Vec<DiffCard>,
    #[serde(default)]
    pub terminals: Vec<TerminalCard>,
    #[serde(default)]
    pub approval: Option<ApprovalRequest>,
    #[serde(default)]
    pub attachments: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CheckpointView {
    pub id: String,
    pub step_label: String,
    #[serde(default)]
    pub files_touched: Vec<String>,
    pub timestamp: u64,
    pub source: ChangeSource,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct GitStatusView {
    pub is_repo: bool,
    pub branch: String,
    pub dirty_files: usize,
    pub last_commit: String,
    pub has_untracked_secrets: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct PreviewState {
    pub running: bool,
    #[serde(default)]
    pub local_port: Option<u16>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub auto_verify_cmd: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QueuedPrompt {
    pub id: String,
    pub author: PeerRole,
    pub author_label: String,
    pub content: String,
    pub timestamp: u64,
    #[serde(default)]
    pub attachments: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct TurnState {
    pub busy: bool,
    #[serde(default)]
    pub active_prompt_id: Option<String>,
    #[serde(default)]
    pub active_author: Option<PeerRole>,
    #[serde(default)]
    pub active_slot_id: Option<String>,
    #[serde(default)]
    pub retry_available: bool,
    #[serde(default)]
    pub loop_paused_reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    #[serde(default)]
    pub children: Option<Vec<FileNode>>,
    #[serde(default)]
    pub sensitive: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProjectScript {
    pub name: String,
    pub command: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TabSummary {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub workspace_root: Option<String>,
    #[serde(default)]
    pub busy: bool,
    pub mode: AgentMode,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionSnapshot {
    pub session_id: String,
    #[serde(default)]
    pub active_tab_id: String,
    #[serde(default)]
    pub tabs: Vec<TabSummary>,
    #[serde(default)]
    pub workspace_root: Option<String>,
    pub mode: AgentMode,
    #[serde(default)]
    pub messages: Vec<ChatMessage>,
    #[serde(default)]
    pub queue: Vec<QueuedPrompt>,
    pub turn: TurnState,
    #[serde(default)]
    pub providers: Vec<ProviderSlotView>,
    #[serde(default)]
    pub active_slot_id: Option<String>,
    #[serde(default)]
    pub recent_diffs: Vec<DiffCard>,
    #[serde(default)]
    pub checkpoints: Vec<CheckpointView>,
    pub git_status: GitStatusView,
    pub preview: PreviewState,
    #[serde(default)]
    pub connected_peers: Vec<String>,
    #[serde(default)]
    pub context_char_estimate: usize,
    #[serde(default)]
    pub project_scripts: Vec<ProjectScript>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", content = "payload", rename_all = "snake_case")]
pub enum RoomEvent {
    Snapshot(SessionSnapshot),
    MessageUpsert(ChatMessage),
    StreamDelta {
        message_id: String,
        delta: String,
    },
    StreamEnd {
        message_id: String,
    },
    DiffAdded(DiffCard),
    TerminalOutput {
        terminal_id: String,
        message_id: String,
        chunk: String,
        exit_code: Option<i32>,
        status: String,
    },
    ApprovalUpdated {
        message_id: String,
        approval: ApprovalRequest,
    },
    StateMeta {
        mode: AgentMode,
        turn: TurnState,
        queue: Vec<QueuedPrompt>,
        providers: Vec<ProviderSlotView>,
        active_slot_id: Option<String>,
        checkpoints: Vec<CheckpointView>,
        git_status: GitStatusView,
        preview: PreviewState,
        connected_peers: Vec<String>,
        #[serde(default)]
        active_tab_id: String,
        #[serde(default)]
        tabs: Vec<TabSummary>,
    },
    FileTreeResult {
        request_id: String,
        tree: Vec<FileNode>,
    },
    FileReadResult {
        request_id: String,
        path: String,
        content: String,
        sensitive_warning: Option<String>,
    },
    PreviewHttpResponse {
        request_id: String,
        status: u16,
        content_type: String,
        body_base64: String,
    },
    SystemNotice {
        text: String,
        level: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", content = "payload", rename_all = "snake_case")]
pub enum ClientAction {
    RequestSnapshot,
    SendPrompt {
        author_label: String,
        content: String,
        #[serde(default)]
        attachments: Vec<String>,
    },
    SetMode {
        mode: AgentMode,
    },
    StopGeneration,
    RetryLastStep,
    CompactContext,
    UpsertGuestSlot(ProviderSlotInput),
    SwitchSlot {
        slot_id: String,
    },
    ListFiles {
        request_id: String,
    },
    ReadFile {
        request_id: String,
        path: String,
    },
    PreviewHttpRequest {
        request_id: String,
        path: String,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_api_keys_never_exposing_raw_secret() {
        assert_eq!(mask_api_key(""), "");
        assert_eq!(mask_api_key("abc"), "****");
        assert_eq!(mask_api_key("12345678"), "12...78");
        assert_eq!(mask_api_key("sk-or-v1-abcdef1234569a12"), "sk-or-...9a12");

        let slot = ProviderSlot {
            id: "s1".to_string(),
            label: "Host OpenRouter".to_string(),
            owner: PeerRole::Host,
            provider_type: ProviderType::Openrouter,
            base_url: "https://openrouter.ai/api/v1".to_string(),
            api_key: "sk-or-v1-supersecret9a12".to_string(),
            model: "anthropic/claude-3.7-sonnet".to_string(),
            status: SlotStatus::Active,
            cooldown_until: None,
            requests_count: 3,
            tokens_used: 420,
            persist_encrypted: false,
        };
        let view = slot.to_view();
        assert!(view.has_key);
        assert_eq!(view.masked_key, "sk-or-...9a12");
        assert!(!format!("{slot:?}").contains("supersecret"));
    }

    #[test]
    fn serializes_client_actions_and_room_events_with_snake_case_tags() {
        let req: ClientAction = serde_json::from_str(r#"{"type":"request_snapshot"}"#).unwrap();
        assert_eq!(req, ClientAction::RequestSnapshot);

        let send = ClientAction::SendPrompt {
            author_label: "Alice".to_string(),
            content: "Build login form".to_string(),
            attachments: vec![],
        };
        let json = serde_json::to_string(&send).unwrap();
        assert!(json.contains(r#""type":"send_prompt""#));
        assert!(json.contains(r#""payload":"#));

        let ev = RoomEvent::StreamDelta {
            message_id: "m1".to_string(),
            delta: "hello".to_string(),
        };
        let ev_json = serde_json::to_string(&ev).unwrap();
        assert_eq!(
            ev_json,
            r#"{"type":"stream_delta","payload":{"message_id":"m1","delta":"hello"}}"#
        );
    }
}
