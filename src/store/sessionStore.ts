import { batch, type ParentComponent } from "solid-js";
import { createStore, reconcile, unwrap } from "solid-js/store";
import { open as openNativeDialog } from "@tauri-apps/plugin-dialog";
import {
  DirectWsGuestTransport,
  DirectWsHostTransport,
  LocalHostTransport,
  PeerRoomGuestTransport,
  PeerRoomHostTransport,
  isTauriRuntime,
  setTransportLogger,
  tauriInvoke,
  type ConnectionMode,
  type ConnectionStatus,
  type RoomTransport,
} from "../transport/roomTransport";
import type {
  AgentMode,
  ChatMessage,
  CheckpointView,
  ClientAction,
  FileNode,
  LogEntry,
  PeerRole,
  PreviewState,
  ProviderSlotInput,
  ProviderSlotView,
  ProviderType,
  RemoteModelOption,
  RoomEvent,
  SessionSnapshot,
} from "../types";
import { parseSlashCommand } from "../utils/slashCommands";

export type SideTab = "none" | "explorer" | "diffs" | "preview";

export interface SelectedFileView {
  path: string;
  content: string;
  sensitiveWarning: string | null;
}

export interface SessionStoreState {
  role: PeerRole;
  authorLabel: string;
  connectionMode: ConnectionMode;
  connectionStatus: ConnectionStatus;
  connectionDetail: string | null;
  shareEndpoint: string | null;
  snapshot: SessionSnapshot;
  fileTree: FileNode[];
  selectedFile: SelectedFileView | null;
  pendingSensitivePath: string | null;
  guestPreviewHtml: string | null;
  guestPreviewPath: string;
  activeSideTab: SideTab;
  providerDrawerOpen: boolean;
  roomModalOpen: boolean;
  settingsModalOpen: boolean;
  errorBanner: string | null;
  slotTestNotice: string | null;
  logs: LogEntry[];
  clientLogs: LogEntry[];
  logFilePath: string | null;
}

function createEmptySnapshot(): SessionSnapshot {
  return {
    session_id: "local-dev-session",
    active_tab_id: "tab-default",
    tabs: [
      {
        id: "tab-default",
        title: "New Chat",
        workspace_root: null,
        busy: false,
        mode: "build",
      },
    ],
    workspace_root: null,
    mode: "build",
    messages: [],
    queue: [],
    turn: {
      busy: false,
      active_prompt_id: null,
      active_author: null,
      active_slot_id: null,
      retry_available: false,
      loop_paused_reason: null,
    },
    providers: [],
    active_slot_id: null,
    recent_diffs: [],
    checkpoints: [],
    git_status: {
      is_repo: false,
      branch: "",
      dirty_files: 0,
      last_commit: "",
      has_untracked_secrets: false,
    },
    preview: {
      running: false,
      local_port: null,
      url: null,
      auto_verify_cmd: null,
    },
    connected_peers: [],
    context_char_estimate: 0,
    project_scripts: [],
  };
}

function makeRequestId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function maskKeyForFallback(raw: string | null): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.length <= 4) return "****";
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}...${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, Math.min(6, trimmed.length - 4))}...${trimmed.slice(-4)}`;
}

function decodePreviewPayload(
  status: number,
  contentType: string,
  bodyBase64: string,
): string {
  const normalizedType = contentType.toLowerCase();
  if (normalizedType.startsWith("image/")) {
    return `<!doctype html><html><body style="margin:0;background:#09090b;display:grid;place-items:center;min-height:100vh;"><img src="data:${contentType};base64,${bodyBase64}" alt="Preview" style="max-width:100%;height:auto;" /></body></html>`;
  }
  try {
    const binary = atob(bodyBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decoded = new TextDecoder("utf-8").decode(bytes);
    if (decoded.trim()) {
      return decoded;
    }
  } catch {
    // Fall back to status summary below.
  }
  return `<!doctype html><html><body style="font-family:sans-serif;background:#09090b;color:#e4e4e7;padding:1.5rem;">Preview HTTP ${status} (${contentType || "empty response"})</body></html>`;
}

function findMessageIndexFromEnd(
  messages: readonly { id: string }[],
  messageId: string,
): number {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].id === messageId) {
      return i;
    }
  }
  return -1;
}

function isNodeMarkedSensitive(nodes: readonly FileNode[], targetPath: string): boolean {
  for (const node of nodes) {
    if (node.path === targetPath) {
      return node.sensitive;
    }
    if (node.children && isNodeMarkedSensitive(node.children, targetPath)) {
      return true;
    }
  }
  return false;
}

function isLikelySensitivePath(targetPath: string, tree: readonly FileNode[]): boolean {
  if (isNodeMarkedSensitive(tree, targetPath)) {
    return true;
  }
  const baseName = targetPath.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  return (
    baseName === ".env" ||
    baseName.startsWith(".env.") ||
    baseName.endsWith(".pem") ||
    baseName.endsWith(".key") ||
    baseName.startsWith("id_rsa") ||
    baseName.startsWith("id_ed25519") ||
    baseName.includes("credentials") ||
    baseName.includes("secret")
  );
}

const [state, setState] = createStore<SessionStoreState>({
  role: "host",
  authorLabel: "Host",
  connectionMode: "local_host",
  connectionStatus: "disconnected",
  connectionDetail: null,
  shareEndpoint: null,
  snapshot: createEmptySnapshot(),
  fileTree: [],
  selectedFile: null,
  pendingSensitivePath: null,
  guestPreviewHtml: null,
  guestPreviewPath: "/",
  activeSideTab: "none",
  providerDrawerOpen: false,
  roomModalOpen: false,
  settingsModalOpen: false,
  errorBanner: null,
  slotTestNotice: null,
  logs: [],
  clientLogs: [],
  logFilePath: null,
});

let activeTransport: RoomTransport | null = null;
let unsubEvents: (() => void) | null = null;
let unsubStatus: (() => void) | null = null;

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function applyRoomEvent(event: RoomEvent): void {
  switch (event.type) {
    case "snapshot": {
      setState("snapshot", reconcile(event.payload));
      return;
    }

    case "message_upsert": {
      const incoming = event.payload;
      const idx = findMessageIndexFromEnd(state.snapshot.messages, incoming.id);
      if (idx === -1) {
        batch(() => {
          setState("snapshot", "messages", (msgs) => [...msgs, incoming]);
          setState(
            "snapshot",
            "context_char_estimate",
            (n) => n + incoming.content.length,
          );
        });
      } else {
        setState("snapshot", "messages", idx, incoming);
      }
      return;
    }

    case "stream_delta": {
      const { message_id, delta } = event.payload;
      if (!delta) return;
      const idx = findMessageIndexFromEnd(state.snapshot.messages, message_id);
      if (idx !== -1) {
        batch(() => {
          setState("snapshot", "messages", idx, "content", (prev) => prev + delta);
          setState("snapshot", "messages", idx, "streaming", true);
          setState("snapshot", "context_char_estimate", (n) => n + delta.length);
        });
      } else {
        const placeholder: ChatMessage = {
          id: message_id,
          author: "agent",
          author_label: "Agent",
          content: delta,
          timestamp: Date.now(),
          slot_id: state.snapshot.active_slot_id,
          model_badge: null,
          streaming: true,
          tool_calls: [],
          diffs: [],
          terminals: [],
          approval: null,
        };
        setState("snapshot", "messages", (msgs) => [...msgs, placeholder]);
      }
      return;
    }

    case "stream_end": {
      const idx = findMessageIndexFromEnd(
        state.snapshot.messages,
        event.payload.message_id,
      );
      if (idx !== -1) {
        setState("snapshot", "messages", idx, "streaming", false);
      }
      return;
    }

    case "diff_added": {
      const diff = event.payload;
      setState("snapshot", "recent_diffs", (diffs) => {
        const filtered = diffs.filter((d) => d.id !== diff.id);
        const next = [...filtered, diff];
        return next.length > 100 ? next.slice(next.length - 100) : next;
      });
      return;
    }

    case "terminal_output": {
      const { terminal_id, message_id, chunk, exit_code, status } = event.payload;
      const msgIdx = findMessageIndexFromEnd(state.snapshot.messages, message_id);
      if (msgIdx === -1) return;

      const termIdx = state.snapshot.messages[msgIdx].terminals.findIndex(
        (t) => t.id === terminal_id,
      );
      if (termIdx === -1) {
        setState("snapshot", "messages", msgIdx, "terminals", (terms) => [
          ...terms,
          {
            id: terminal_id,
            command: "",
            output: chunk,
            exit_code,
            status,
            is_git_destructive: false,
          },
        ]);
      } else {
        batch(() => {
          if (chunk) {
            setState(
              "snapshot",
              "messages",
              msgIdx,
              "terminals",
              termIdx,
              "output",
              (prev) => prev + chunk,
            );
          }
          setState(
            "snapshot",
            "messages",
            msgIdx,
            "terminals",
            termIdx,
            "exit_code",
            exit_code,
          );
          setState(
            "snapshot",
            "messages",
            msgIdx,
            "terminals",
            termIdx,
            "status",
            status,
          );
        });
      }
      return;
    }

    case "approval_updated": {
      const { message_id, approval } = event.payload;
      let msgIdx = findMessageIndexFromEnd(state.snapshot.messages, message_id);
      if (msgIdx === -1) {
        msgIdx = state.snapshot.messages.findIndex(
          (m) => m.approval?.id === approval.id,
        );
      }
      if (msgIdx !== -1) {
        setState("snapshot", "messages", msgIdx, "approval", approval);
      }
      return;
    }

    case "state_meta": {
      const meta = event.payload;
      batch(() => {
        setState("snapshot", "mode", meta.mode);
        setState("snapshot", "turn", meta.turn);
        setState("snapshot", "queue", meta.queue);
        setState("snapshot", "providers", reconcile(meta.providers));
        setState("snapshot", "active_slot_id", meta.active_slot_id);
        setState("snapshot", "checkpoints", meta.checkpoints);
        setState("snapshot", "git_status", meta.git_status);
        setState("snapshot", "preview", meta.preview);
        setState("snapshot", "connected_peers", meta.connected_peers);
        if (meta.active_tab_id) {
          setState("snapshot", "active_tab_id", meta.active_tab_id);
        }
        if (meta.tabs) {
          setState("snapshot", "tabs", reconcile(meta.tabs));
        }
      });
      return;
    }

    case "file_tree_result": {
      setState("fileTree", event.payload.tree);
      return;
    }

    case "file_read_result": {
      setState("selectedFile", {
        path: event.payload.path,
        content: event.payload.content,
        sensitiveWarning: event.payload.sensitive_warning,
      });
      return;
    }

    case "preview_http_response": {
      const { status, content_type, body_base64 } = event.payload;
      setState(
        "guestPreviewHtml",
        decodePreviewPayload(status, content_type, body_base64),
      );
      return;
    }

    case "system_notice": {
      const { text, level } = event.payload;
      if (level === "error") {
        setState("errorBanner", text);
      } else {
        setState("connectionDetail", text);
      }
      return;
    }
  }
}

async function teardownTransport(): Promise<void> {
  unsubEvents?.();
  unsubEvents = null;
  unsubStatus?.();
  unsubStatus = null;
  if (activeTransport) {
    const prev = activeTransport;
    activeTransport = null;
    await prev.disconnect();
  }
}

async function activateTransport(transport: RoomTransport): Promise<string> {
  await teardownTransport();
  activeTransport = transport;
  setState("connectionMode", transport.mode);

  unsubEvents = transport.onEvent((ev) => {
    applyRoomEvent(ev);
  });
  unsubStatus = transport.onStatus((status, detail) => {
    batch(() => {
      setState("connectionStatus", status);
      if (detail !== undefined) {
        setState("connectionDetail", detail);
      }
    });
  });

  return transport.connect();
}

async function sendGuestAction(action: ClientAction): Promise<void> {
  if (!activeTransport) {
    throw new Error("Not connected to a Host room");
  }
  await activeTransport.sendAction(action);
}

async function handleFallbackGuestAction(
  action: ClientAction,
): Promise<RoomEvent | null> {
  if (action.type === "request_snapshot") {
    return { type: "snapshot", payload: structuredClone(unwrap(state.snapshot)) };
  }
  if (action.type === "list_files") {
    return {
      type: "file_tree_result",
      payload: {
        request_id: action.payload.request_id,
        tree: structuredClone(unwrap(state.fileTree)),
      },
    };
  }
  return null;
}

async function initHostSession(): Promise<void> {
  setTransportLogger((level, source, message) => {
    appendClientLog(level, source, message);
  });
  setState("errorBanner", null);
  try {
    if (!activeTransport) {
      setState("role", "host");
      setState("shareEndpoint", null);
      await activateTransport(new LocalHostTransport());
    }
    if (isTauriRuntime()) {
      const snap = await tauriInvoke<SessionSnapshot>("get_snapshot");
      applyRoomEvent({ type: "snapshot", payload: snap });
      if (snap.workspace_root) {
        await refreshFiles();
      }
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

function preserveP2pPeers(snap: SessionSnapshot): SessionSnapshot {
  if (
    state.connectionMode === "p2p_host" &&
    snap.connected_peers.length === 0 &&
    state.snapshot.connected_peers.length > 0
  ) {
    return {
      ...snap,
      connected_peers: [...state.snapshot.connected_peers],
    };
  }
  return snap;
}

async function createTab(title?: string): Promise<void> {
  if (state.role !== "host") return;
  setState("errorBanner", null);
  try {
    if (isTauriRuntime()) {
      const snap = await tauriInvoke<SessionSnapshot>("create_tab", {
        title: title ?? null,
      });
      batch(() => {
        applyRoomEvent({
          type: "snapshot",
          payload: preserveP2pPeers(snap),
        });
        setState("selectedFile", null);
        setState("pendingSensitivePath", null);
        setState("fileTree", []);
      });
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function switchTab(tabId: string): Promise<void> {
  if (state.role !== "host") return;
  if (state.snapshot.active_tab_id === tabId) return;
  setState("errorBanner", null);
  try {
    if (isTauriRuntime()) {
      const snap = await tauriInvoke<SessionSnapshot>("switch_tab", {
        tabId,
      });
      batch(() => {
        applyRoomEvent({
          type: "snapshot",
          payload: preserveP2pPeers(snap),
        });
        setState("selectedFile", null);
        setState("pendingSensitivePath", null);
        setState("fileTree", []);
      });
      if (snap.workspace_root) {
        await refreshFiles();
      }
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function closeTab(tabId: string): Promise<void> {
  if (state.role !== "host") return;
  setState("errorBanner", null);
  try {
    if (isTauriRuntime()) {
      const snap = await tauriInvoke<SessionSnapshot>("close_tab", {
        tabId,
      });
      batch(() => {
        applyRoomEvent({
          type: "snapshot",
          payload: preserveP2pPeers(snap),
        });
        setState("selectedFile", null);
        setState("pendingSensitivePath", null);
        setState("fileTree", []);
      });
      if (snap.workspace_root) {
        await refreshFiles();
      }
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function browseWorkspace(): Promise<boolean> {
  if (state.role !== "host") {
    setState("errorBanner", "Only the Host can change the workspace folder.");
    return false;
  }
  if (!isTauriRuntime()) {
    return false;
  }
  setState("errorBanner", null);
  try {
    const selected = await openNativeDialog({
      directory: true,
      multiple: false,
      defaultPath: state.snapshot.workspace_root ?? undefined,
      title: "Select Project Workspace Folder",
    });
    if (typeof selected === "string" && selected.trim()) {
      await pickWorkspace(selected);
      return true;
    }
    return true;
  } catch (err) {
    setState("errorBanner", formatError(err));
    return false;
  }
}

async function pickWorkspace(path: string): Promise<void> {
  const trimmed = path.trim();
  if (!trimmed) return;
  if (state.role !== "host") {
    setState("errorBanner", "Only the Host can change the workspace folder.");
    return;
  }
  setState("errorBanner", null);
  try {
    if (isTauriRuntime()) {
      const snap = await tauriInvoke<SessionSnapshot>("set_workspace", {
        path: trimmed,
      });
      batch(() => {
        applyRoomEvent({
          type: "snapshot",
          payload: preserveP2pPeers(snap),
        });
        setState("selectedFile", null);
        setState("pendingSensitivePath", null);
      });
      await refreshFiles();
    } else {
      setState("snapshot", "workspace_root", trimmed);
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function startHostingWs(port = 4173): Promise<string> {
  setState("errorBanner", null);
  try {
    setState("role", "host");
    if (!state.authorLabel.trim() || state.authorLabel === "Guest") {
      setState("authorLabel", "Host");
    }
    const endpoint = await activateTransport(new DirectWsHostTransport(port));
    setState("shareEndpoint", endpoint);
    if (isTauriRuntime()) {
      const snap = await tauriInvoke<SessionSnapshot>("get_snapshot");
      applyRoomEvent({ type: "snapshot", payload: snap });
    }
    return endpoint;
  } catch (err) {
    const msg = formatError(err);
    setState("errorBanner", msg);
    throw err;
  }
}

async function startHostingRoomCode(): Promise<string> {
  setState("errorBanner", null);
  try {
    setState("role", "host");
    if (!state.authorLabel.trim() || state.authorLabel === "Guest") {
      setState("authorLabel", "Host");
    }
    const transport = new PeerRoomHostTransport(undefined, {
      getSnapshot: () => structuredClone(unwrap(state.snapshot)),
      handleAction: handleFallbackGuestAction,
    });
    const roomCode = await activateTransport(transport);
    setState("shareEndpoint", roomCode);
    if (isTauriRuntime()) {
      const snap = await tauriInvoke<SessionSnapshot>("get_snapshot");
      applyRoomEvent({ type: "snapshot", payload: snap });
    }
    return roomCode;
  } catch (err) {
    const msg = formatError(err);
    setState("errorBanner", msg);
    throw err;
  }
}

async function joinViaWs(url: string, guestName = "Guest"): Promise<string> {
  setState("errorBanner", null);
  const cleanName = guestName.trim() || "Guest";
  try {
    batch(() => {
      setState("role", "guest");
      setState("authorLabel", cleanName);
      setState("fileTree", []);
      setState("selectedFile", null);
      setState("pendingSensitivePath", null);
      setState("guestPreviewHtml", null);
    });
    const endpoint = await activateTransport(new DirectWsGuestTransport(url));
    batch(() => {
      setState("shareEndpoint", endpoint);
      setState("roomModalOpen", false);
    });
    return endpoint;
  } catch (err) {
    const msg = formatError(err);
    setState("errorBanner", msg);
    throw err;
  }
}

async function joinViaRoomCode(
  code: string,
  guestName = "Guest",
): Promise<string> {
  setState("errorBanner", null);
  const cleanName = guestName.trim() || "Guest";
  try {
    batch(() => {
      setState("role", "guest");
      setState("authorLabel", cleanName);
      setState("fileTree", []);
      setState("selectedFile", null);
      setState("pendingSensitivePath", null);
      setState("guestPreviewHtml", null);
    });
    const roomCode = await activateTransport(
      new PeerRoomGuestTransport(code, cleanName),
    );
    batch(() => {
      setState("shareEndpoint", roomCode);
      setState("roomModalOpen", false);
    });
    return roomCode;
  } catch (err) {
    const msg = formatError(err);
    setState("errorBanner", msg);
    throw err;
  }
}

async function resyncRoom(): Promise<void> {
  if (state.role !== "guest") return;
  try {
    await sendGuestAction({ type: "request_snapshot" });
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function disconnectRoom(): Promise<void> {
  setState("errorBanner", null);
  try {
    await teardownTransport();
    batch(() => {
      setState("role", "host");
      setState("authorLabel", "Host");
      setState("shareEndpoint", null);
      setState("guestPreviewHtml", null);
      setState("selectedFile", null);
      setState("pendingSensitivePath", null);
    });
    await activateTransport(new LocalHostTransport());
    if (isTauriRuntime()) {
      const snap = await tauriInvoke<SessionSnapshot>("get_snapshot");
      applyRoomEvent({ type: "snapshot", payload: snap });
      if (snap.workspace_root) {
        await refreshFiles();
      }
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function toggleMode(mode?: AgentMode): Promise<void> {
  const nextMode: AgentMode =
    mode ?? (state.snapshot.mode === "plan" ? "build" : "plan");
  setState("errorBanner", null);
  try {
    if (state.role === "guest") {
      await sendGuestAction({ type: "set_mode", payload: { mode: nextMode } });
    } else if (isTauriRuntime()) {
      await tauriInvoke<void>("set_mode", { mode: nextMode });
    } else {
      setState("snapshot", "mode", nextMode);
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function emergencyStop(): Promise<void> {
  try {
    if (state.role === "guest") {
      await sendGuestAction({ type: "stop_generation" });
    } else if (isTauriRuntime()) {
      await tauriInvoke<void>("stop_generation");
    } else {
      setState("snapshot", "turn", "busy", false);
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function retryLastStep(): Promise<void> {
  setState("errorBanner", null);
  try {
    if (state.role === "guest") {
      await sendGuestAction({ type: "retry_last_step" });
    } else if (isTauriRuntime()) {
      await tauriInvoke<void>("retry_last_step");
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function undoLastStep(): Promise<void> {
  if (state.role !== "host") {
    setState(
      "errorBanner",
      "Only the Host can roll back workspace checkpoints (/undo).",
    );
    return;
  }
  setState("errorBanner", null);
  try {
    if (isTauriRuntime()) {
      await tauriInvoke<CheckpointView | null>("undo_last_checkpoint");
      await refreshFiles();
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function compactNow(): Promise<void> {
  setState("errorBanner", null);
  try {
    if (state.role === "guest") {
      await sendGuestAction({ type: "compact_context" });
    } else if (isTauriRuntime()) {
      await tauriInvoke<void>("compact_context");
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function resolveApproval(
  approvalId: string,
  approved: boolean,
): Promise<void> {
  if (state.role !== "host") {
    setState("errorBanner", "Only the Host can resolve tool execution approvals.");
    return;
  }
  setState("errorBanner", null);
  try {
    if (isTauriRuntime()) {
      await tauriInvoke<void>("resolve_approval", { approvalId, approved });
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function saveProviderSlot(input: ProviderSlotInput): Promise<void> {
  setState("errorBanner", null);
  const normalized: ProviderSlotInput = {
    ...input,
    owner: state.role === "guest" ? "guest" : input.owner,
  };
  try {
    if (state.role === "guest") {
      await sendGuestAction({
        type: "upsert_guest_slot",
        payload: normalized,
      });
      return;
    }

    if (isTauriRuntime()) {
      const view = await tauriInvoke<ProviderSlotView>("upsert_provider_slot", {
        input: normalized,
      });
      setState("snapshot", "providers", (slots) => {
        const idx = slots.findIndex((s) => s.id === view.id);
        if (idx === -1) return [...slots, view];
        const copy = slots.slice();
        copy[idx] = view;
        return copy;
      });
      if (!state.snapshot.active_slot_id) {
        setState("snapshot", "active_slot_id", view.id);
      }
      return;
    }

    const fallbackId = normalized.id ?? makeRequestId("slot");
    const fallbackView: ProviderSlotView = {
      id: fallbackId,
      label: normalized.label,
      owner: normalized.owner,
      provider_type: normalized.provider_type,
      base_url: normalized.base_url,
      model: normalized.model,
      status: state.snapshot.active_slot_id ? "standby" : "active",
      cooldown_until: null,
      requests_count: 0,
      tokens_used: 0,
      masked_key: maskKeyForFallback(normalized.api_key),
      has_key: Boolean(normalized.api_key?.trim()),
      persist_encrypted: false,
    };
    batch(() => {
      setState("snapshot", "providers", (slots) => {
        const idx = slots.findIndex((s) => s.id === fallbackId);
        if (idx === -1) return [...slots, fallbackView];
        const copy = slots.slice();
        copy[idx] = fallbackView;
        return copy;
      });
      if (!state.snapshot.active_slot_id) {
        setState("snapshot", "active_slot_id", fallbackId);
      }
    });
  } catch (err) {
    setState("errorBanner", formatError(err));
    throw err;
  }
}

async function deleteProviderSlot(slotId: string): Promise<void> {
  if (state.role !== "host") {
    setState(
      "errorBanner",
      "Only the Host can delete provider slots from the session pool.",
    );
    return;
  }
  setState("errorBanner", null);
  try {
    if (isTauriRuntime()) {
      await tauriInvoke<void>("remove_provider_slot", { slotId });
    } else {
      setState("snapshot", "providers", (slots) =>
        slots.filter((s) => s.id !== slotId),
      );
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function activateSlot(slotId: string): Promise<void> {
  setState("errorBanner", null);
  try {
    if (state.role === "guest") {
      await sendGuestAction({
        type: "switch_slot",
        payload: { slot_id: slotId },
      });
    } else if (isTauriRuntime()) {
      await tauriInvoke<void>("switch_provider_slot", { slotId });
    } else {
      setState("snapshot", "active_slot_id", slotId);
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function fetchProviderModels(
  baseUrl: string,
  apiKey: string,
  providerType: ProviderType,
  slotId?: string,
): Promise<RemoteModelOption[]> {
  if (isTauriRuntime()) {
    return tauriInvoke<RemoteModelOption[]>("list_provider_models", {
      baseUrl,
      apiKey,
      providerType,
      slotId: slotId ?? null,
    });
  }
  const cleanBase = baseUrl.trim().replace(/\/+$/, "");
  const headers: Record<string, string> = {};
  if (apiKey.trim()) {
    headers["Authorization"] = `Bearer ${apiKey.trim()}`;
  }
  const res = await fetch(`${cleanBase}/models`, { headers });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    data?: Array<{ id?: string; name?: string }>;
  };
  return (data.data ?? [])
    .filter((m): m is { id: string; name?: string } => Boolean(m.id))
    .map((m) => ({
      id: m.id.replace(/^models\//, ""),
      label: m.name || m.id,
      is_free: m.id.endsWith(":free"),
    }));
}

async function testSlot(slotId: string): Promise<string> {
  setState("errorBanner", null);
  setState("slotTestNotice", null);
  if (state.role !== "host") {
    const notice = "Slot connectivity tests execute on the Host.";
    setState("slotTestNotice", notice);
    return notice;
  }
  try {
    if (isTauriRuntime()) {
      const msg = await tauriInvoke<string>("test_provider_slot", { slotId });
      setState("slotTestNotice", msg);
      return msg;
    }
    const fallbackMsg = "Browser preview mode: slot configuration syntax valid.";
    setState("slotTestNotice", fallbackMsg);
    return fallbackMsg;
  } catch (err) {
    const msg = formatError(err);
    setState("errorBanner", msg);
    throw err;
  }
}

function resolveSwitchSlotTarget(query: string): ProviderSlotView | undefined {
  const slots = state.snapshot.providers.filter((s) => s.status !== "disabled");
  const needle = query.trim().toLowerCase();
  if (!needle) {
    if (slots.length === 0) return undefined;
    const currentIdx = slots.findIndex(
      (s) => s.id === state.snapshot.active_slot_id,
    );
    if (currentIdx === -1) return slots[0];
    return slots[(currentIdx + 1) % slots.length];
  }
  return (
    slots.find((s) => s.id.toLowerCase() === needle) ??
    slots.find((s) => s.label.toLowerCase() === needle) ??
    slots.find(
      (s) =>
        s.label.toLowerCase().includes(needle) ||
        s.model.toLowerCase().includes(needle) ||
        s.id.toLowerCase().includes(needle),
    )
  );
}

async function submitChatInput(
  rawText: string,
  attachments?: string[],
): Promise<void> {
  const trimmed = rawText.trim();
  const cleanAttachments = (attachments ?? []).filter(
    (item) => item.trim().length > 0,
  );
  if (!trimmed && cleanAttachments.length === 0) return;

  const slash =
    cleanAttachments.length === 0 ? parseSlashCommand(trimmed) : null;
  if (slash) {
    switch (slash.name) {
      case "plan":
        await toggleMode("plan");
        return;
      case "build":
        await toggleMode("build");
        return;
      case "compact":
        await compactNow();
        return;
      case "switch": {
        const target = resolveSwitchSlotTarget(slash.args);
        if (!target) {
          setState(
            "errorBanner",
            slash.args
              ? `No provider slot matches '${slash.args}'.`
              : "No alternate provider slot available to switch to.",
          );
          return;
        }
        await activateSlot(target.id);
        return;
      }
      case "undo":
        await undoLastStep();
        return;
      case "retry":
        await retryLastStep();
        return;
      case "stop":
        await emergencyStop();
        return;
      case "clear":
        batch(() => {
          setState("errorBanner", null);
          setState("slotTestNotice", null);
          setState("pendingSensitivePath", null);
        });
        return;
    }
  }

  setState("errorBanner", null);
  try {
    if (state.role === "guest") {
      await sendGuestAction({
        type: "send_prompt",
        payload: {
          author_label: state.authorLabel,
          content: trimmed,
          attachments: cleanAttachments,
        },
      });
      return;
    }

    if (isTauriRuntime()) {
      await tauriInvoke<void>("send_prompt", {
        content: trimmed,
        authorLabel: state.authorLabel,
        attachments: cleanAttachments,
      });
      return;
    }

    // Browser-dev fallback outside Tauri runtime.
    applyRoomEvent({
      type: "message_upsert",
      payload: {
        id: makeRequestId("msg"),
        author: "host",
        author_label: state.authorLabel,
        content: trimmed,
        timestamp: Date.now(),
        slot_id: null,
        model_badge: null,
        streaming: false,
        tool_calls: [],
        diffs: [],
        terminals: [],
        approval: null,
        attachments: cleanAttachments,
      },
    });
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function runQuickScript(name: string, command: string): Promise<void> {
  if (state.role !== "host") {
    setState("errorBanner", "Only the Host can run workspace scripts.");
    return;
  }
  setState("errorBanner", null);
  try {
    if (isTauriRuntime()) {
      await tauriInvoke<void>("run_quick_script", { name, command });
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function refreshFiles(): Promise<void> {
  try {
    if (state.role === "guest") {
      await sendGuestAction({
        type: "list_files",
        payload: { request_id: makeRequestId("tree") },
      });
      return;
    }
    if (isTauriRuntime()) {
      const tree = await tauriInvoke<FileNode[]>("list_workspace_files");
      setState("fileTree", tree);
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function openFileReadOnly(
  path: string,
  ackSensitive = false,
): Promise<void> {
  if (isLikelySensitivePath(path, state.fileTree) && !ackSensitive) {
    setState("pendingSensitivePath", path);
    return;
  }

  setState("pendingSensitivePath", null);
  setState("errorBanner", null);

  try {
    if (state.role === "guest") {
      await sendGuestAction({
        type: "read_file",
        payload: { request_id: makeRequestId("file"), path },
      });
      return;
    }
    if (isTauriRuntime()) {
      const res = await tauriInvoke<{
        path: string;
        content: string;
        sensitive_warning: string | null;
      }>("read_workspace_file", { path });
      setState("selectedFile", {
        path: res.path,
        content: res.content,
        sensitiveWarning: res.sensitive_warning,
      });
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function updatePreviewConfig(
  port?: number | null,
  autoVerifyCmd?: string | null,
): Promise<void> {
  if (state.role !== "host") {
    setState(
      "errorBanner",
      "Only the Host can configure local preview settings.",
    );
    return;
  }
  setState("errorBanner", null);
  try {
    if (isTauriRuntime()) {
      const preview = await tauriInvoke<PreviewState>("configure_preview", {
        localPort: port ?? null,
        autoVerifyCmd: autoVerifyCmd ?? null,
      });
      setState("snapshot", "preview", preview);
    } else {
      setState("snapshot", "preview", {
        running: Boolean(port),
        local_port: port ?? null,
        url: port ? `http://127.0.0.1:${port}` : null,
        auto_verify_cmd: autoVerifyCmd ?? null,
      });
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function loadGuestPreview(path = "/"): Promise<void> {
  const trimmed = path.trim();
  const normalizedPath = !trimmed
    ? "/"
    : trimmed.startsWith("/")
      ? trimmed
      : `/${trimmed}`;

  setState("guestPreviewPath", normalizedPath);
  setState("errorBanner", null);

  try {
    if (state.role === "guest") {
      await sendGuestAction({
        type: "preview_http_request",
        payload: {
          request_id: makeRequestId("preview"),
          path: normalizedPath,
        },
      });
      return;
    }
    if (isTauriRuntime()) {
      const res = await tauriInvoke<{
        status: number;
        content_type: string;
        body_base64: string;
      }>("fetch_preview_proxy", { path: normalizedPath });
      setState(
        "guestPreviewHtml",
        decodePreviewPayload(res.status, res.content_type, res.body_base64),
      );
    }
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function refreshLogs(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const [entries, filePath] = await Promise.all([
      tauriInvoke<LogEntry[]>("get_app_logs"),
      tauriInvoke<string>("get_log_file_path"),
    ]);
    batch(() => {
      setState("logs", entries);
      setState("logFilePath", filePath || null);
    });
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

async function clearLogs(): Promise<void> {
  setState("clientLogs", []);
  if (!isTauriRuntime()) {
    setState("logs", []);
    return;
  }
  try {
    await tauriInvoke<void>("clear_app_logs");
    setState("logs", []);
  } catch (err) {
    setState("errorBanner", formatError(err));
  }
}

function appendClientLog(
  level: LogEntry["level"],
  source: string,
  message: string,
): void {
  const entry: LogEntry = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    timestamp: Date.now(),
    level,
    source,
    message,
  };
  setState("clientLogs", (prev) => [...prev.slice(-199), entry]);
}

function setActiveSideTab(tab: SideTab): void {
  setState("activeSideTab", tab);
  if (tab === "explorer" && state.fileTree.length === 0) {
    void refreshFiles();
  }
}

function toggleSideTab(tab: Exclude<SideTab, "none">): void {
  setActiveSideTab(state.activeSideTab === tab ? "none" : tab);
}

function setProviderDrawerOpen(open: boolean): void {
  setState("providerDrawerOpen", open);
  if (!open) {
    setState("slotTestNotice", null);
  }
}

function setRoomModalOpen(open: boolean): void {
  setState("roomModalOpen", open);
}

function setSettingsModalOpen(open: boolean): void {
  setState("settingsModalOpen", open);
  if (open) {
    void refreshLogs();
  }
}

function setErrorBanner(message: string | null): void {
  setState("errorBanner", message);
  if (message) {
    appendClientLog("error", "ui", message);
  }
}

function clearErrorBanner(): void {
  setState("errorBanner", null);
}

function setAuthorLabel(label: string): void {
  setState("authorLabel", label);
}

function closeSelectedFile(): void {
  setState("selectedFile", null);
  setState("pendingSensitivePath", null);
}

function cancelSensitiveFilePrompt(): void {
  setState("pendingSensitivePath", null);
}

export const sessionActions = {
  initHostSession,
  createTab,
  switchTab,
  closeTab,
  browseWorkspace,
  pickWorkspace,
  startHostingWs,
  startHostingRoomCode,
  joinViaWs,
  joinViaRoomCode,
  resyncRoom,
  disconnectRoom,
  submitChatInput,
  runQuickScript,
  toggleMode,
  emergencyStop,
  retryLastStep,
  undoLastStep,
  compactNow,
  resolveApproval,
  saveProviderSlot,
  deleteProviderSlot,
  activateSlot,
  testSlot,
  fetchProviderModels,
  refreshFiles,
  openFileReadOnly,
  updatePreviewConfig,
  loadGuestPreview,
  refreshLogs,
  clearLogs,
  setActiveSideTab,
  toggleSideTab,
  setProviderDrawerOpen,
  setRoomModalOpen,
  setSettingsModalOpen,
  appendClientLog,
  setErrorBanner,
  clearErrorBanner,
  setAuthorLabel,
  closeSelectedFile,
  cancelSensitiveFilePrompt,
  applyRoomEvent,
} as const;

export type SessionStoreApi = {
  readonly state: SessionStoreState;
  readonly actions: typeof sessionActions;
} & typeof sessionActions;

export const sessionStore: SessionStoreApi = {
  state,
  actions: sessionActions,
  ...sessionActions,
};

export function useSessionStore(): SessionStoreApi {
  return sessionStore;
}

export const SessionProvider: ParentComponent = (props) => props.children;
