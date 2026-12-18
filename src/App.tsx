import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import { AlertTriangle, Download, X } from "lucide-solid";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isTauriRuntime } from "./transport/roomTransport";
import { ChatComposer } from "./components/ChatComposer";
import { ChatTimeline } from "./components/ChatTimeline";
import { ProviderDrawer } from "./components/ProviderDrawer";
import { RoomModal } from "./components/RoomModal";
import { SettingsModal } from "./components/SettingsModal";
import { SidePanel } from "./components/SidePanel";
import { TopBar } from "./components/TopBar";
import { TabBar } from "./components/TabBar";
import { SessionProvider, useSessionStore } from "./store/sessionStore";
import { t } from "./i18n";

export default function App() {
  const store = useSessionStore();
  const [composerDraft, setComposerDraft] = createSignal<string | undefined>(
    undefined,
  );
  const [availableUpdate, setAvailableUpdate] = createSignal<Update | null>(null);
  const [installingUpdate, setInstallingUpdate] = createSignal(false);
  const [sideWidth, setSideWidth] = createSignal<number>(448);

  const startSideResize = (e: PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sideWidth();
    const isRtl = document.documentElement.dir === "rtl";
    const onMove = (ev: PointerEvent) => {
      const delta = isRtl ? ev.clientX - startX : startX - ev.clientX;
      setSideWidth(Math.min(720, Math.max(280, startW + delta)));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", onUp);
  };

  let dismissedUpdateVersion: string | null = null;

  onMount(() => {
    void store.initHostSession();
    const onWinError = (e: ErrorEvent) => {
      store.appendClientLog("error", "app", e.message || "Unhandled UI error");
    };
    const onUnhandledRejection = (e: PromiseRejectionEvent) => {
      const reason =
        e.reason instanceof Error ? e.reason.message : String(e.reason);
      store.appendClientLog("error", "app", `Unhandled rejection: ${reason}`);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        const key = e.key.toLowerCase();
        if (key === "p") {
          e.preventDefault();
          store.setActiveSideTab("explorer");
          queueMicrotask(() => {
            const input = document.getElementById(
              "explorer-file-search",
            ) as HTMLInputElement | null;
            input?.focus();
            input?.select();
          });
        } else if (key === "t" && store.state.role === "host") {
          e.preventDefault();
          void store.createTab();
        } else if (
          key === "w" &&
          store.state.role === "host" &&
          store.state.snapshot.active_tab_id
        ) {
          e.preventDefault();
          void store.closeTab(store.state.snapshot.active_tab_id);
        }
      }
    };
    let checkingUpdate = false;
    const runSilentUpdateCheck = async () => {
      if (!isTauriRuntime() || availableUpdate() || checkingUpdate) return;
      checkingUpdate = true;
      try {
        const update = await check();
        if (update && update.version !== dismissedUpdateVersion) {
          setAvailableUpdate(update);
        }
      } catch {
        // Ignore silent update check failures when offline or before first release
      } finally {
        checkingUpdate = false;
      }
    };

    const onOnline = () => {
      void runSilentUpdateCheck();
    };
    const updateTimer = isTauriRuntime()
      ? window.setInterval(() => void runSilentUpdateCheck(), 30 * 60 * 1000)
      : undefined;

    window.addEventListener("error", onWinError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("online", onOnline);
    onCleanup(() => {
      window.removeEventListener("error", onWinError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("online", onOnline);
      if (updateTimer !== undefined) window.clearInterval(updateTimer);
    });
    void runSilentUpdateCheck();
  });

  createEffect(() => {
    const hasPendingApproval = store.state.snapshot.messages.some(
      (m) => m.approval !== null && m.approval.resolved === null,
    );
    const isBusy =
      store.state.snapshot.turn.busy ||
      (store.state.snapshot.tabs ?? []).some((t) => t.busy);

    if (hasPendingApproval) {
      document.title = `\u26A0 ${t("app.titleApproval")}`;
    } else if (isBusy) {
      document.title = t("app.titleWorking");
    } else {
      document.title = t("app.title");
    }
  });

  const handleInstallUpdate = async () => {
    const update = availableUpdate();
    if (!update || installingUpdate()) return;
    setInstallingUpdate(true);
    try {
      await update.downloadAndInstall();
      await relaunch();
    } catch (err) {
      setInstallingUpdate(false);
      store.setErrorBanner(
        err instanceof Error ? err.message : t("app.installUpdateFailed"),
      );
    }
  };

  const handleQuickPrompt = (text: string) => {
    if (text.startsWith("/")) {
      void store.submitChatInput(text);
      return;
    }
    setComposerDraft(text);
  };

  return (
    <SessionProvider>
      <div class="flex h-dvh w-full flex-col overflow-hidden bg-zinc-950 text-zinc-100">
        {/* Accessibility Skip Link */}
        <a
          href="#chat-composer-input"
          class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-50 focus:rounded-md focus:bg-indigo-600 focus:px-3 focus:py-1.5 focus:text-xs focus:font-semibold focus:text-white"
        >
          {t("app.skipToComposer")}
        </a>

        {/* Top Bar */}
        <TopBar
          role={store.state.role}
          workspaceRoot={store.state.snapshot.workspace_root}
          gitStatus={store.state.snapshot.git_status}
          mode={store.state.snapshot.mode}
          providers={store.state.snapshot.providers}
          activeSlotId={store.state.snapshot.active_slot_id}
          connectionMode={store.state.connectionMode}
          connectionStatus={store.state.connectionStatus}
          shareEndpoint={store.state.shareEndpoint ?? ""}
          connectedPeers={store.state.snapshot.connected_peers}
          checkpointsCount={store.state.snapshot.checkpoints.length}
          recentDiffsCount={store.state.snapshot.recent_diffs.length}
          previewRunning={store.state.snapshot.preview.running}
          activeSideTab={store.state.activeSideTab}
          onBrowseWorkspace={() => store.browseWorkspace()}
          onSetWorkspace={(path) => store.pickWorkspace(path)}
          onSetMode={(mode) => store.toggleMode(mode)}
          onOpenProviderDrawer={() => store.setProviderDrawerOpen(true)}
          onOpenRoomModal={() => store.setRoomModalOpen(true)}
          onResyncRoom={() => store.resyncRoom()}
          onUndoCheckpoint={() => store.undoLastStep()}
          onToggleSideTab={(tab) => store.toggleSideTab(tab)}
        />

        <TabBar
          role={store.state.role}
          tabs={store.state.snapshot.tabs ?? []}
          activeTabId={store.state.snapshot.active_tab_id ?? ""}
          onSwitchTab={(id) => store.switchTab(id)}
          onCreateTab={() => store.createTab()}
          onCloseTab={(id) => store.closeTab(id)}
        />

        {/* Auto-Update Banner */}
        <Show when={availableUpdate()}>
          {(upd) => (
            <div class="flex items-center justify-between gap-3 border-b border-emerald-500/40 bg-emerald-950/40 px-4 py-1.5 text-xs text-emerald-100">
              <div class="flex items-center gap-2">
                <Download class="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>
                  {t("app.updateReady", { version: `v${upd().version}` })}
                </span>
              </div>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => store.setSettingsModalOpen(true)}
                  class="rounded border border-emerald-500/40 bg-emerald-950/60 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-900/60"
                >
                  {t("app.viewChanges")}
                </button>
                <button
                  type="button"
                  disabled={installingUpdate()}
                  onClick={() => void handleInstallUpdate()}
                  class="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                >
                  {installingUpdate()
                    ? t("app.installing")
                    : t("app.updateAndRestart")}
                </button>
                <button
                  type="button"
                  aria-label={t("app.dismissUpdateBanner")}
                  onClick={() => {
                    dismissedUpdateVersion = upd().version;
                    setAvailableUpdate(null);
                  }}
                  class="inline-flex h-6 w-6 items-center justify-center rounded text-emerald-300 hover:bg-emerald-900/50"
                >
                  <X class="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </Show>

        {/* Global Error Banner */}
        <Show when={store.state.errorBanner}>
          {(errText) => (
            <div
              role="alert"
              class="flex items-center justify-between gap-3 border-b border-rose-500/40 bg-rose-950/45 px-4 py-2 text-xs text-rose-100"
            >
              <div class="flex min-w-0 items-center gap-2">
                <AlertTriangle
                  class="h-4 w-4 shrink-0 text-rose-400"
                  aria-hidden="true"
                />
                <span class="truncate">{errText()}</span>
              </div>
              <button
                type="button"
                aria-label={t("app.dismissErrorAlert")}
                onClick={() => store.clearErrorBanner()}
                class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-rose-300 hover:bg-rose-900/50 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-rose-300"
              >
                <X class="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </Show>

        {/* Center Workspace: Chat-First Main Stream + Collapsible Read-Only SidePanel */}
        <div class="flex min-h-0 flex-1 overflow-hidden">
          <main class="flex min-h-0 min-w-0 flex-1 flex-col">
            <ChatTimeline
              role={store.state.role}
              mode={store.state.snapshot.mode}
              workspaceRoot={store.state.snapshot.workspace_root}
              messages={store.state.snapshot.messages}
              queue={store.state.snapshot.queue}
              turn={store.state.snapshot.turn}
              providers={store.state.snapshot.providers}
              onRetryLastStep={() => store.retryLastStep()}
              onResolveApproval={(id, approved) =>
                store.resolveApproval(id, approved)
              }
              onOpenProviderDrawer={() => store.setProviderDrawerOpen(true)}
              onOpenRoomModal={() => store.setRoomModalOpen(true)}
              onQuickPrompt={handleQuickPrompt}
            />

            <ChatComposer
              role={store.state.role}
              authorLabel={store.state.authorLabel}
              mode={store.state.snapshot.mode}
              turn={store.state.snapshot.turn}
              contextCharEstimate={store.state.snapshot.context_char_estimate}
              draftSignal={composerDraft()}
              onConsumeDraftSignal={() => setComposerDraft(undefined)}
              onSubmit={(text, attachments) =>
                store.submitChatInput(text, attachments)
              }
              onEmergencyStop={() => store.emergencyStop()}
              onOpenSettings={() => store.setSettingsModalOpen(true)}
            />
          </main>

          <Show when={store.state.activeSideTab !== "none"}>
            <div
              role="separator"
              aria-orientation="vertical"
              onPointerDown={startSideResize}
              class="hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-indigo-500/60 sm:block"
            />
            <SidePanel
              activeTab={
                store.state.activeSideTab === "none"
                  ? "explorer"
                  : store.state.activeSideTab
              }
              widthPx={sideWidth()}
              role={store.state.role}
              fileTree={store.state.fileTree}
              selectedFile={store.state.selectedFile}
              storePendingSensitivePath={store.state.pendingSensitivePath}
              recentDiffs={store.state.snapshot.recent_diffs}
              checkpoints={store.state.snapshot.checkpoints}
              preview={store.state.snapshot.preview}
              guestPreviewHtml={store.state.guestPreviewHtml}
              projectScripts={store.state.snapshot.project_scripts ?? []}
              onSelectTab={(tab) => store.setActiveSideTab(tab)}
              onClose={() => store.setActiveSideTab("none")}
              onRefreshFiles={() => store.refreshFiles()}
              onOpenFileReadOnly={(path, ack) =>
                store.openFileReadOnly(path, ack)
              }
              onCancelSensitivePrompt={() => store.cancelSensitiveFilePrompt()}
              onCloseSelectedFile={() => store.closeSelectedFile()}
              onUndoCheckpoint={() => store.undoLastStep()}
              onUpdatePreviewConfig={(port, cmd) =>
                store.updatePreviewConfig(port, cmd)
              }
              onLoadGuestPreview={(path) => store.loadGuestPreview(path)}
              onRunQuickScript={(name, cmd) => store.runQuickScript(name, cmd)}
            />
          </Show>
        </div>

        {/* Native Top-Layer Modal Overlays */}
        <ProviderDrawer
          open={store.state.providerDrawerOpen}
          role={store.state.role}
          providers={store.state.snapshot.providers}
          activeSlotId={store.state.snapshot.active_slot_id}
          onClose={() => store.setProviderDrawerOpen(false)}
          onSaveSlot={(input) => store.saveProviderSlot(input)}
          onDeleteSlot={(id) => store.deleteProviderSlot(id)}
          onActivateSlot={(id) => store.activateSlot(id)}
          onTestSlot={(id) => store.testSlot(id)}
          onFetchModels={(baseUrl, apiKey, providerType, slotId) =>
            store.fetchProviderModels(baseUrl, apiKey, providerType, slotId)
          }
        />

        <RoomModal
          open={store.state.roomModalOpen}
          role={store.state.role}
          authorLabel={store.state.authorLabel}
          connectionMode={store.state.connectionMode}
          connectionStatus={store.state.connectionStatus}
          shareEndpoint={store.state.shareEndpoint ?? ""}
          connectedPeers={store.state.snapshot.connected_peers}
          onClose={() => store.setRoomModalOpen(false)}
          onStartHostingWs={(port) => store.startHostingWs(port)}
          onStartHostingRoomCode={() => store.startHostingRoomCode()}
          onJoinViaWs={(url, name) => store.joinViaWs(url, name)}
          onJoinViaRoomCode={(code, name) => store.joinViaRoomCode(code, name)}
          onDisconnectRoom={() => store.disconnectRoom()}
        />

        {/* App Settings, Version, Manual Update Check & Diagnostic Logs */}
        <SettingsModal
          open={store.state.settingsModalOpen}
          logs={store.state.logs}
          clientLogs={store.state.clientLogs}
          logFilePath={store.state.logFilePath}
          availableUpdate={availableUpdate()}
          onUpdateFound={(upd) => setAvailableUpdate(upd)}
          onRefreshLogs={() => store.refreshLogs()}
          onClearLogs={() => store.clearLogs()}
          onClose={() => store.setSettingsModalOpen(false)}
        />
      </div>
    </SessionProvider>
  );
}
