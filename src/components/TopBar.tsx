import { createMemo, createSignal, Show } from "solid-js";
import {
  AlertTriangle,
  Check,
  Compass,
  Eye,
  FileDiff,
  FolderGit2,
  FolderOpen,
  GitBranch,
  Globe,
  Hammer,
  KeyRound,
  Radio,
  RotateCcw,
  Settings,
  Users,
  X,
} from "lucide-solid";
import type {
  AgentMode,
  GitStatusView,
  PeerRole,
  ProviderSlotView,
} from "../types";
import type { SideTab } from "../store/sessionStore";
import type {
  ConnectionMode,
  ConnectionStatus,
} from "../transport/roomTransport";

export type { SideTab };
export type UiConnectionMode = ConnectionMode;
export type UiConnectionStatus = ConnectionStatus;

export interface TopBarProps {
  role: PeerRole;
  workspaceRoot: string | null;
  gitStatus: GitStatusView;
  mode: AgentMode;
  providers: ProviderSlotView[];
  activeSlotId: string | null;
  connectionMode: UiConnectionMode;
  connectionStatus: UiConnectionStatus;
  shareEndpoint: string;
  connectedPeers: string[];
  checkpointsCount: number;
  recentDiffsCount: number;
  previewRunning: boolean;
  activeSideTab: SideTab;
  onBrowseWorkspace: () => Promise<boolean>;
  onSetWorkspace: (path: string) => void | Promise<void>;
  onSetMode: (mode: AgentMode) => void | Promise<void>;
  onOpenProviderDrawer: () => void;
  onOpenRoomModal: () => void;
  onResyncRoom: () => void | Promise<void>;
  onUndoCheckpoint: () => void | Promise<void>;
  onToggleSideTab: (tab: Exclude<SideTab, "none">) => void;
  onOpenSettings: () => void;
}

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function workspaceBasename(path: string | null): string {
  if (!path) return "No workspace selected";
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

export function TopBar(props: TopBarProps) {
  const [editingWorkspace, setEditingWorkspace] = createSignal(false);
  const [workspaceDraft, setWorkspaceDraft] = createSignal("");

  const activeSlot = createMemo<ProviderSlotView | null>(() => {
    if (props.activeSlotId) {
      const found = props.providers.find((s) => s.id === props.activeSlotId);
      if (found) return found;
    }
    return (
      props.providers.find((s) => s.status === "active") ??
      props.providers[0] ??
      null
    );
  });

  const roomLabel = createMemo(() => {
    switch (props.connectionMode) {
      case "ws_host":
        return props.shareEndpoint ? `WS LAN · ${props.shareEndpoint}` : "WS LAN";
      case "ws_guest":
        return props.shareEndpoint ? `WS Guest · ${props.shareEndpoint}` : "WS Guest";
      case "p2p_host":
      case "p2p_guest":
        return props.shareEndpoint
          ? `Room ${props.shareEndpoint}`
          : "Room Code";
      case "local_host":
      default:
        return "Host Local";
    }
  });

  const connectionDotClass = createMemo(() => {
    if (props.connectionMode === "local_host") return "bg-zinc-400";
    switch (props.connectionStatus) {
      case "connected":
        return "bg-emerald-400";
      case "connecting":
      case "reconnecting":
        return "bg-amber-400 animate-pulse";
      case "error":
        return "bg-rose-400";
      default:
        return "bg-zinc-500";
    }
  });

  const slotDotClass = createMemo(() => {
    const slot = activeSlot();
    if (!slot) return "bg-zinc-500";
    switch (slot.status) {
      case "active":
        return "bg-emerald-400";
      case "standby":
        return "bg-sky-400";
      case "rate_limited":
        return "bg-amber-400 animate-pulse";
      case "error":
        return "bg-rose-400";
      default:
        return "bg-zinc-500";
    }
  });

  const startWorkspaceEdit = async () => {
    if (props.role !== "host") return;
    const handledNatively = await props.onBrowseWorkspace();
    if (handledNatively) return;
    setWorkspaceDraft(props.workspaceRoot ?? "");
    setEditingWorkspace(true);
  };

  const handleWorkspaceSubmit = async (e: SubmitEvent) => {
    e.preventDefault();
    const trimmed = workspaceDraft().trim();
    if (!trimmed) return;
    await props.onSetWorkspace(trimmed);
    setEditingWorkspace(false);
  };

  return (
    <header class="shrink-0 border-b border-zinc-800 bg-zinc-950 px-3 py-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        {/* Left: Brand, Role, Workspace & Git Pill */}
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <div class="flex items-center gap-2 pr-1">
            <img
              src="/logo.png"
              alt=""
              width="20"
              height="20"
              class="h-5 w-5 rounded"
            />
            <h1 class="text-sm font-semibold tracking-tight text-zinc-100 m-0">
              ShareAGent
            </h1>
            <span
              class={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-semibold ${
                props.role === "host"
                  ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-300"
                  : "border-cyan-500/40 bg-cyan-500/15 text-cyan-300"
              }`}
            >
              {props.role === "host" ? "Host" : "Guest"}
            </span>
          </div>

          {/* Workspace selector (Host) or read-only badge (Guest) */}
          <Show
            when={props.role === "host" && editingWorkspace()}
            fallback={
              <Show
                when={props.role === "host"}
                fallback={
                  <div class="inline-flex max-w-56 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300">
                    <FolderOpen
                      class="h-3.5 w-3.5 shrink-0 text-zinc-400"
                      aria-hidden="true"
                    />
                    <span class="truncate font-mono">
                      {workspaceBasename(props.workspaceRoot)}
                    </span>
                  </div>
                }
              >
                <button
                  type="button"
                  onClick={startWorkspaceEdit}
                  class="inline-flex min-h-7 max-w-64 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                >
                  <FolderGit2
                    class="h-3.5 w-3.5 shrink-0 text-indigo-400"
                    aria-hidden="true"
                  />
                  <span class="truncate font-mono">
                    {props.workspaceRoot
                      ? workspaceBasename(props.workspaceRoot)
                      : "Set workspace path..."}
                  </span>
                </button>
              </Show>
            }
          >
            <form
              onSubmit={handleWorkspaceSubmit}
              class="flex items-center gap-1.5"
            >
              <label for="topbar-workspace-input" class="sr-only">
                Host workspace directory path
              </label>
              <input
                id="topbar-workspace-input"
                name="workspace_root"
                type="text"
                value={workspaceDraft()}
                onInput={(e) => setWorkspaceDraft(e.currentTarget.value)}
                placeholder="D:\path\to\repository"
                autocorrect="off"
                autocapitalize="none"
                spellcheck={false}
                autofocus
                class="h-7 w-56 rounded-md border border-zinc-700 bg-zinc-900 px-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
              />
              <button
                type="submit"
                aria-label="Apply workspace path"
                class="inline-flex h-7 items-center gap-1 rounded-md bg-indigo-600 px-2 text-xs font-medium text-white hover:bg-indigo-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                <Check class="h-3.5 w-3.5" aria-hidden="true" />
                <span>Set</span>
              </button>
              <button
                type="button"
                aria-label="Cancel workspace edit"
                onClick={() => setEditingWorkspace(false)}
                class="inline-flex h-7 items-center rounded-md border border-zinc-700 bg-zinc-900 px-1.5 text-zinc-400 hover:text-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                <X class="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </form>
          </Show>

          {/* Git Status Pill */}
          <Show when={props.gitStatus.is_repo}>
            <div class="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900/80 px-2 py-1 text-xs text-zinc-300">
              <GitBranch
                class="h-3.5 w-3.5 shrink-0 text-zinc-400"
                aria-hidden="true"
              />
              <span class="font-mono font-medium text-zinc-200">
                {props.gitStatus.branch || "HEAD"}
              </span>
              <Show
                when={props.gitStatus.dirty_files > 0}
                fallback={<span class="text-[11px] text-emerald-400">clean</span>}
              >
                <span class="rounded bg-amber-500/15 px-1 py-0.2 text-[11px] font-mono text-amber-300">
                  {props.gitStatus.dirty_files} dirty
                </span>
              </Show>
              <Show when={props.gitStatus.has_untracked_secrets}>
                <span class="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.2 text-[11px] font-medium text-rose-300">
                  <AlertTriangle class="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Secret Untracked</span>
                </span>
              </Show>
            </div>
          </Show>
        </div>

        {/* Center: Plan vs Build Segmented Toggle */}
        <div
          role="group"
          aria-label="Agent execution mode"
          class="inline-flex items-center rounded-md border border-zinc-800 bg-zinc-900 p-0.5"
        >
          <button
            type="button"
            aria-pressed={props.mode === "plan"}
            onClick={() => props.onSetMode("plan")}
            class={`inline-flex min-h-7 items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
              props.mode === "plan"
                ? "border border-amber-500/40 bg-amber-500/15 text-amber-200"
                : "border border-transparent text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Compass class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Plan</span>
            <span class="hidden text-[10px] opacity-80 xl:inline">
              Read-only
            </span>
          </button>
          <button
            type="button"
            aria-pressed={props.mode === "build"}
            onClick={() => props.onSetMode("build")}
            class={`inline-flex min-h-7 items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
              props.mode === "build"
                ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                : "border border-transparent text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Hammer class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Build</span>
            <span class="hidden text-[10px] opacity-80 xl:inline">Tools</span>
          </button>
        </div>

        {/* Right: Active Provider Slot, Room Connection, Host Undo & Panel Toggles */}
        <div class="flex flex-wrap items-center gap-1.5">
          {/* Active Provider Slot Pill */}
          <button
            type="button"
            onClick={props.onOpenProviderDrawer}
            class="inline-flex min-h-7 max-w-72 items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <span
              class={`h-2 w-2 shrink-0 rounded-full ${slotDotClass()}`}
              aria-hidden="true"
            />
            <KeyRound
              class="h-3.5 w-3.5 shrink-0 text-zinc-400"
              aria-hidden="true"
            />
            <Show
              when={activeSlot()}
              fallback={
                <span class="font-medium text-amber-300">Add API Key Slot</span>
              }
            >
              {(slot) => (
                <>
                  <span class="truncate font-medium">
                    {slot().label} ·{" "}
                    <span class="font-mono text-zinc-300">{slot().model}</span>
                  </span>
                  <span class="hidden shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 md:inline">
                    {formatCompactCount(slot().tokens_used)} tok ·{" "}
                    {slot().requests_count} req
                  </span>
                </>
              )}
            </Show>
          </button>

          {/* Room Connection Pill */}
          <button
            type="button"
            onClick={props.onOpenRoomModal}
            class="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <span
              class={`h-2 w-2 shrink-0 rounded-full ${connectionDotClass()}`}
              aria-hidden="true"
            />
            <Radio
              class="h-3.5 w-3.5 shrink-0 text-zinc-400"
              aria-hidden="true"
            />
            <span class="max-w-44 truncate font-mono text-[11px] font-medium">
              {roomLabel()}
            </span>
            <span class="inline-flex items-center gap-1 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">
              <Users class="h-2.5 w-2.5" aria-hidden="true" />
              <span>{props.connectedPeers.length}</span>
            </span>
          </button>

          <Show when={props.role === "guest"}>
            <button
              type="button"
              onClick={() => void props.onResyncRoom()}
              title="Resync latest state from Host"
              class="inline-flex min-h-7 items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100"
            >
              <span>Sync</span>
            </button>
          </Show>

          {/* Host Undo Checkpoint Button */}
          <Show when={props.role === "host"}>
            <button
              type="button"
              disabled={props.checkpointsCount === 0}
              onClick={() => props.onUndoCheckpoint()}
              class="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs font-medium text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800/80 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              <RotateCcw class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Undo</span>
              <span class="rounded bg-zinc-800 px-1.5 py-0.2 font-mono text-[10px] text-zinc-300">
                {props.checkpointsCount}
              </span>
            </button>
          </Show>

          {/* Right-Panel Toggles */}
          <div
            role="group"
            aria-label="Workspace side panels"
            class="inline-flex items-center rounded-md border border-zinc-800 bg-zinc-900 p-0.5"
          >
            <button
              type="button"
              aria-pressed={props.activeSideTab === "explorer"}
              onClick={() => props.onToggleSideTab("explorer")}
              class={`inline-flex min-h-6 items-center gap-1 rounded px-2 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
                props.activeSideTab === "explorer"
                  ? "bg-zinc-800 text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Eye class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span class="hidden sm:inline">Explorer</span>
            </button>

            <button
              type="button"
              aria-pressed={props.activeSideTab === "diffs"}
              onClick={() => props.onToggleSideTab("diffs")}
              class={`inline-flex min-h-6 items-center gap-1 rounded px-2 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
                props.activeSideTab === "diffs"
                  ? "bg-zinc-800 text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <FileDiff class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span class="hidden sm:inline">Diffs</span>
              <Show when={props.recentDiffsCount > 0}>
                <span class="rounded bg-zinc-700/80 px-1 font-mono text-[10px] text-zinc-200">
                  {props.recentDiffsCount}
                </span>
              </Show>
            </button>

            <button
              type="button"
              aria-pressed={props.activeSideTab === "preview"}
              onClick={() => props.onToggleSideTab("preview")}
              class={`inline-flex min-h-6 items-center gap-1 rounded px-2 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
                props.activeSideTab === "preview"
                  ? "bg-zinc-800 text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Globe class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span class="hidden sm:inline">Preview</span>
              <Show when={props.previewRunning}>
                <span
                  class="h-1.5 w-1.5 rounded-full bg-emerald-400"
                  aria-hidden="true"
                />
              </Show>
            </button>
          </div>

          <button
            type="button"
            aria-label="Open settings and diagnostic logs"
            title="Settings & Logs"
            onClick={props.onOpenSettings}
            class="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <Settings class="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
