import { For, Show } from "solid-js";
import { FolderGit2, MessageSquare, Plus, X } from "lucide-solid";
import type { PeerRole, TabSummary } from "../types";
import { t } from "../i18n";

export interface TabBarProps {
  role: PeerRole;
  tabs: TabSummary[];
  activeTabId: string;
  onSwitchTab: (tabId: string) => void | Promise<void>;
  onCreateTab: () => void | Promise<void>;
  onCloseTab: (tabId: string) => void | Promise<void>;
}

export function TabBar(props: TabBarProps) {
  const isHost = () => props.role === "host";

  return (
    <nav
      aria-label={t("tabbar.navLabel")}
      class="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-zinc-800 bg-zinc-950/90 px-3 py-1.5"
    >
      <For each={props.tabs}>
        {(tab) => {
          const isActive = () => tab.id === props.activeTabId;
          return (
            <div
              class={`group inline-flex max-w-52 shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors ${
                isActive()
                  ? "border-indigo-500/50 bg-zinc-900 text-zinc-100"
                  : "border-zinc-800/80 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
              }`}
            >
              <button
                type="button"
                disabled={!isHost()}
                onClick={() => props.onSwitchTab(tab.id)}
                title={tab.workspace_root ?? tab.title}
                class="flex min-w-0 items-center gap-1.5 text-start focus-visible:outline-none disabled:cursor-default"
              >
                <Show
                  when={tab.workspace_root}
                  fallback={
                    <MessageSquare
                      class="h-3 w-3 shrink-0 text-zinc-500"
                      aria-hidden="true"
                    />
                  }
                >
                  <FolderGit2
                    class={`h-3 w-3 shrink-0 ${
                      isActive() ? "text-indigo-400" : "text-zinc-500"
                    }`}
                    aria-hidden="true"
                  />
                </Show>
                <span class="truncate font-medium">{tab.title}</span>
                <Show when={tab.busy}>
                  <span
                    class="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400 animate-pulse"
                    title={t("tabbar.generating")}
                  />
                </Show>
              </button>

              <Show when={isHost()}>
                <button
                  type="button"
                  aria-label={t("tabbar.closeTab", { title: tab.title })}
                  onClick={(e) => {
                    e.stopPropagation();
                    void props.onCloseTab(tab.id);
                  }}
                  class="ms-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                >
                  <X class="h-3 w-3" aria-hidden="true" />
                </button>
              </Show>
            </div>
          );
        }}
      </For>

      <Show when={isHost()}>
        <button
          type="button"
          onClick={() => props.onCreateTab()}
          aria-label={t("tabbar.newTabLabel")}
          class="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-dashed border-zinc-700 px-2 text-xs text-zinc-400 hover:border-zinc-500 hover:bg-zinc-900 hover:text-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
        >
          <Plus class="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t("tabbar.newTab")}</span>
        </button>
      </Show>
    </nav>
  );
}
