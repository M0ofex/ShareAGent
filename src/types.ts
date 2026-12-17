export type PeerRole = "host" | "guest";

export type AgentMode = "plan" | "build";

export type MessageAuthor = "host" | "guest" | "agent" | "system";

export type ChangeSource =
  | "agent_prompt"
  | "auto_verify_fix"
  | "external_manual_edit";

export type SlotStatus =
  | "active"
  | "standby"
  | "rate_limited"
  | "error"
  | "disabled";

export type ProviderType = "openrouter" | "openai_compatible";

export interface ProviderSlotView {
  id: string;
  label: string;
  owner: PeerRole;
  provider_type: ProviderType;
  base_url: string;
  model: string;
  status: SlotStatus;
  cooldown_until: number | null;
  requests_count: number;
  tokens_used: number;
  masked_key: string;
  has_key: boolean;
  persist_encrypted: boolean;
}

export interface ProviderSlotInput {
  id: string | null;
  label: string;
  owner: PeerRole;
  provider_type: ProviderType;
  base_url: string;
  api_key: string | null;
  model: string;
  persist_encrypted: boolean;
}

export interface ToolCallCard {
  id: string;
  tool_name: string;
  args_preview: string;
  status: string;
  result_preview: string;
  sensitive_warning: string | null;
}

export interface DiffCard {
  id: string;
  file_path: string;
  unified_diff: string;
  source: ChangeSource;
  additions: number;
  deletions: number;
  timestamp: number;
}

export interface TerminalCard {
  id: string;
  command: string;
  output: string;
  exit_code: number | null;
  status: string;
  is_git_destructive: boolean;
}

export interface ApprovalRequest {
  id: string;
  kind: string;
  title: string;
  detail: string;
  command_or_path: string;
  requested_by: PeerRole;
  resolved: boolean | null;
}

export interface ChatMessage {
  id: string;
  author: MessageAuthor;
  author_label: string;
  content: string;
  timestamp: number;
  slot_id: string | null;
  model_badge: string | null;
  streaming: boolean;
  tool_calls: ToolCallCard[];
  diffs: DiffCard[];
  terminals: TerminalCard[];
  approval: ApprovalRequest | null;
  attachments?: string[];
}

export interface CheckpointView {
  id: string;
  step_label: string;
  files_touched: string[];
  timestamp: number;
  source: ChangeSource;
}

export interface GitStatusView {
  is_repo: boolean;
  branch: string;
  dirty_files: number;
  last_commit: string;
  has_untracked_secrets: boolean;
}

export interface PreviewState {
  running: boolean;
  local_port: number | null;
  url: string | null;
  auto_verify_cmd: string | null;
}

export interface QueuedPrompt {
  id: string;
  author: PeerRole;
  author_label: string;
  content: string;
  timestamp: number;
  attachments?: string[];
}

export interface TurnState {
  busy: boolean;
  active_prompt_id: string | null;
  active_author: PeerRole | null;
  active_slot_id: string | null;
  retry_available: boolean;
  loop_paused_reason: string | null;
}

export interface FileNode {
  name: string;
  path: string;
  is_dir: boolean;
  children: FileNode[] | null;
  sensitive: boolean;
}

export interface ProjectScript {
  name: string;
  command: string;
}

export interface TabSummary {
  id: string;
  title: string;
  workspace_root: string | null;
  busy: boolean;
  mode: AgentMode;
}

export interface SessionSnapshot {
  session_id: string;
  active_tab_id?: string;
  tabs?: TabSummary[];
  workspace_root: string | null;
  mode: AgentMode;
  messages: ChatMessage[];
  queue: QueuedPrompt[];
  turn: TurnState;
  providers: ProviderSlotView[];
  active_slot_id: string | null;
  recent_diffs: DiffCard[];
  checkpoints: CheckpointView[];
  git_status: GitStatusView;
  preview: PreviewState;
  connected_peers: string[];
  context_char_estimate: number;
  project_scripts?: ProjectScript[];
}

export interface StateMetaPayload {
  mode: AgentMode;
  turn: TurnState;
  queue: QueuedPrompt[];
  providers: ProviderSlotView[];
  active_slot_id: string | null;
  checkpoints: CheckpointView[];
  git_status: GitStatusView;
  preview: PreviewState;
  connected_peers: string[];
  active_tab_id?: string;
  tabs?: TabSummary[];
}

export type RoomEvent =
  | { type: "snapshot"; payload: SessionSnapshot }
  | { type: "message_upsert"; payload: ChatMessage }
  | { type: "stream_delta"; payload: { message_id: string; delta: string } }
  | { type: "stream_end"; payload: { message_id: string } }
  | { type: "diff_added"; payload: DiffCard }
  | {
      type: "terminal_output";
      payload: {
        terminal_id: string;
        message_id: string;
        chunk: string;
        exit_code: number | null;
        status: string;
      };
    }
  | {
      type: "approval_updated";
      payload: {
        message_id: string;
        approval: ApprovalRequest;
      };
    }
  | { type: "state_meta"; payload: StateMetaPayload }
  | {
      type: "file_tree_result";
      payload: {
        request_id: string;
        tree: FileNode[];
      };
    }
  | {
      type: "file_read_result";
      payload: {
        request_id: string;
        path: string;
        content: string;
        sensitive_warning: string | null;
      };
    }
  | {
      type: "preview_http_response";
      payload: {
        request_id: string;
        status: number;
        content_type: string;
        body_base64: string;
      };
    }
  | {
      type: "system_notice";
      payload: {
        text: string;
        level: string;
      };
    };

export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
  id: number;
  timestamp: number;
  level: LogLevel;
  source: string;
  message: string;
}

export interface RemoteModelOption {
  id: string;
  label: string;
  is_free: boolean;
}

export type ClientAction =
  | { type: "request_snapshot" }
  | {
      type: "send_prompt";
      payload: {
        author_label: string;
        content: string;
        attachments?: string[];
      };
    }
  | { type: "set_mode"; payload: { mode: AgentMode } }
  | { type: "stop_generation" }
  | { type: "retry_last_step" }
  | { type: "compact_context" }
  | { type: "upsert_guest_slot"; payload: ProviderSlotInput }
  | { type: "switch_slot"; payload: { slot_id: string } }
  | { type: "list_files"; payload: { request_id: string } }
  | { type: "read_file"; payload: { request_id: string; path: string } }
  | {
      type: "preview_http_request";
      payload: { request_id: string; path: string };
    };
