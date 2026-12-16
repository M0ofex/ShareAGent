import { createSignal, onMount, Show } from "solid-js";
import { AlertTriangle, X } from "lucide-solid";
import { ChatComposer } from "./components/ChatComposer";
import { ChatTimeline } from "./components/ChatTimeline";
import { ProviderDrawer } from "./components/ProviderDrawer";
import { RoomModal } from "./components/RoomModal";
import { SidePanel } from "./components/SidePanel";
import { TopBar } from "./components/TopBar";
import { TabBar } from "./components/TabBar";
import { SessionProvider, useSessionStore } from "./store/sessionStore";

export default function App() {
  const store = useSessionStore();
  const [composerDraft, setComposerDraft] = createSignal<string | undefined>(
    undefined,
  );

  onMount(() => {
    void store.initHostSession();
  });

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
          class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-indigo-600 focus:px-3 focus:py-1.5 focus:text-xs focus:font-semibold focus:text-white"
        >
          Skip to chat composer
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
                aria-label="Dismiss error alert"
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
              onSubmit={(text) => store.submitChatInput(text)}
              onEmergencyStop={() => store.emergencyStop()}
            />
          </main>

          <Show when={store.state.activeSideTab !== "none"}>
            <SidePanel
              activeTab={
                store.state.activeSideTab === "none"
                  ? "explorer"
                  : store.state.activeSideTab
              }
              role={store.state.role}
              fileTree={store.state.fileTree}
              selectedFile={store.state.selectedFile}
              storePendingSensitivePath={store.state.pendingSensitivePath}
              recentDiffs={store.state.snapshot.recent_diffs}
              checkpoints={store.state.snapshot.checkpoints}
              preview={store.state.snapshot.preview}
              guestPreviewHtml={store.state.guestPreviewHtml}
              logs={store.state.logs}
              logFilePath={store.state.logFilePath}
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
              onRefreshLogs={() => store.refreshLogs()}
              onClearLogs={() => store.clearLogs()}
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
      </div>
    </SessionProvider>
  );
}
