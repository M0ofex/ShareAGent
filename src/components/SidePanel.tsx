import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Eye,
  FileCode2,
  FileDiff,
  Folder,
  FolderOpen,
  Globe,
  History,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Terminal,
  X,
} from "lucide-solid";
import type {
  ChangeSource,
  CheckpointView,
  DiffCard,
  FileNode,
  PeerRole,
  PreviewState,
  ProjectScript,
} from "../types";
import { ChangeSourceBadge, UnifiedDiffInlineCard } from "./InlineCards";
import type { SideTab } from "./TopBar";
import { t } from "../i18n";

export interface SelectedReadOnlyFile {
  path: string;
  content: string;
  sensitiveWarning: string | null;
}

export interface SidePanelProps {
  activeTab: Exclude<SideTab, "none">;
  widthPx?: number;
  role: PeerRole;
  fileTree: FileNode[];
  selectedFile: SelectedReadOnlyFile | null;
  storePendingSensitivePath?: string | null;
  recentDiffs: DiffCard[];
  checkpoints: CheckpointView[];
  preview: PreviewState;
  guestPreviewHtml: string | null;
  projectScripts?: ProjectScript[];
  onSelectTab: (tab: Exclude<SideTab, "none">) => void;
  onClose: () => void;
  onRefreshFiles: () => void | Promise<void>;
  onOpenFileReadOnly: (path: string, ackSensitive?: boolean) => void | Promise<void>;
  onCancelSensitivePrompt?: () => void;
  onCloseSelectedFile?: () => void;
  onUndoCheckpoint: () => void | Promise<void>;
  onUpdatePreviewConfig: (
    port?: number,
    autoVerifyCmd?: string,
  ) => void | Promise<void>;
  onLoadGuestPreview: (path?: string) => void | Promise<void>;
  onRunQuickScript?: (name: string, command: string) => void | Promise<void>;
}

function isSensitiveFile(node: FileNode): boolean {
  if (node.sensitive) return true;
  const lower = node.name.toLowerCase();
  return (
    lower === ".env" ||
    lower.startsWith(".env.") ||
    lower.endsWith(".pem") ||
    lower.endsWith(".key") ||
    lower.startsWith("id_rsa") ||
    lower.startsWith("id_ed25519") ||
    lower.includes("secret") ||
    lower.includes("credentials")
  );
}

function FileTreeItem(props: {
  node: FileNode;
  depth: number;
  selectedPath: string | null;
  onPickFile: (node: FileNode) => void;
}) {
  const [expanded, setExpanded] = createSignal(props.depth < 1);
  const sensitive = () => isSensitiveFile(props.node);

  return (
    <li role="treeitem" aria-expanded={props.node.is_dir ? expanded() : undefined}>
      <button
        type="button"
        onClick={() => {
          if (props.node.is_dir) {
            setExpanded((v) => !v);
          } else {
            props.onPickFile(props.node);
          }
        }}
        style={{ "padding-inline-start": `${props.depth * 12 + 8}px` }}
        class={`flex w-full items-center gap-1.5 rounded px-2 py-1 text-start text-xs transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-400 ${
          props.selectedPath === props.node.path
            ? "bg-zinc-800 text-zinc-100"
            : "text-zinc-300 hover:bg-zinc-800/60"
        }`}
      >
        <Show
          when={props.node.is_dir}
          fallback={
            <>
              <span class="w-3.5 shrink-0" aria-hidden="true" />
              <Show
                when={sensitive()}
                fallback={
                  <FileCode2
                    class="h-3.5 w-3.5 shrink-0 text-zinc-400"
                    aria-hidden="true"
                  />
                }
              >
                <Lock
                  class="h-3.5 w-3.5 shrink-0 text-amber-400"
                  aria-hidden="true"
                />
              </Show>
            </>
          }
        >
          <Show
            when={expanded()}
            fallback={
              <ChevronRight
                class="h-3.5 w-3.5 shrink-0 text-zinc-500 rtl:rotate-180"
                aria-hidden="true"
              />
            }
          >
            <ChevronDown
              class="h-3.5 w-3.5 shrink-0 text-zinc-500"
              aria-hidden="true"
            />
          </Show>
          <Show
            when={expanded()}
            fallback={
              <Folder
                class="h-3.5 w-3.5 shrink-0 text-indigo-400"
                aria-hidden="true"
              />
            }
          >
            <FolderOpen
              class="h-3.5 w-3.5 shrink-0 text-indigo-400"
              aria-hidden="true"
            />
          </Show>
        </Show>

        <span class="min-w-0 flex-1 truncate font-mono text-[11px]">
          {props.node.name}
        </span>

        <Show when={!props.node.is_dir && sensitive()}>
          <span class="rounded border border-amber-500/40 bg-amber-500/15 px-1 py-0.2 text-[9px] font-medium text-amber-300">
            sensitive
          </span>
        </Show>
      </button>

      <Show when={props.node.is_dir && expanded() && props.node.children}>
        <ul role="group" class="m-0 list-none p-0">
          <For each={props.node.children ?? []}>
            {(child) => (
              <FileTreeItem
                node={child}
                depth={props.depth + 1}
                selectedPath={props.selectedPath}
                onPickFile={props.onPickFile}
              />
            )}
          </For>
        </ul>
      </Show>
    </li>
  );
}

function flattenMatchingFiles(
  nodes: readonly FileNode[],
  needle: string,
  acc: FileNode[] = [],
): FileNode[] {
  for (const node of nodes) {
    if (node.is_dir) {
      if (node.children) {
        flattenMatchingFiles(node.children, needle, acc);
      }
    } else if (
      node.path.toLowerCase().includes(needle) ||
      node.name.toLowerCase().includes(needle)
    ) {
      acc.push(node);
    }
  }
  return acc;
}

export function SidePanel(props: SidePanelProps) {
  const [fileFilter, setFileFilter] = createSignal("");
  const [pendingSensitivePath, setPendingSensitivePath] = createSignal<
    string | null
  >(null);
  const [diffFilter, setDiffFilter] = createSignal<"all" | ChangeSource>("all");
  const [portInput, setPortInput] = createSignal("");
  const [verifyCmdInput, setVerifyCmdInput] = createSignal("");
  const [guestPathInput, setGuestPathInput] = createSignal("/");
  const [iframeReloadNonce, setIframeReloadNonce] = createSignal(0);

  // Sync Host preview inputs from snapshot state
  createEffect(() => {
    setPortInput(
      props.preview.local_port !== null ? String(props.preview.local_port) : "",
    );
    setVerifyCmdInput(props.preview.auto_verify_cmd ?? "");
  });

  // Auto-load tree when Explorer opens empty
  createEffect(() => {
    if (props.activeTab === "explorer" && props.fileTree.length === 0) {
      void props.onRefreshFiles();
    }
  });

  // Auto-fetch forwarded preview when Guest opens Preview tab
  createEffect(() => {
    if (
      props.activeTab === "preview" &&
      props.role === "guest" &&
      props.preview.running &&
      props.guestPreviewHtml === null
    ) {
      void props.onLoadGuestPreview(guestPathInput() || "/");
    }
  });

  const activeSensitivePath = () =>
    pendingSensitivePath() ?? props.storePendingSensitivePath ?? null;

  const handlePickFile = (node: FileNode) => {
    if (isSensitiveFile(node)) {
      setPendingSensitivePath(node.path);
      return;
    }
    setPendingSensitivePath(null);
    props.onCancelSensitivePrompt?.();
    void props.onOpenFileReadOnly(node.path, false);
  };

  const confirmSensitiveRead = () => {
    const path = activeSensitivePath();
    if (!path) return;
    setPendingSensitivePath(null);
    props.onCancelSensitivePrompt?.();
    void props.onOpenFileReadOnly(path, true);
  };

  const dismissSensitivePrompt = () => {
    setPendingSensitivePath(null);
    props.onCancelSensitivePrompt?.();
  };

  const normalizedFileQuery = createMemo(() =>
    fileFilter().trim().toLowerCase(),
  );

  const flatMatchedFiles = createMemo(() => {
    const q = normalizedFileQuery();
    if (!q) return [];
    return flattenMatchingFiles(props.fileTree, q);
  });

  const filteredDiffs = createMemo(() => {
    const f = diffFilter();
    if (f === "all") return props.recentDiffs;
    return props.recentDiffs.filter((d) => d.source === f);
  });

  const fileLines = createMemo(() =>
    props.selectedFile ? props.selectedFile.content.split("\n") : [],
  );

  const hostIframeUrl = createMemo(() => {
    const base =
      props.preview.url ||
      (props.preview.local_port
        ? `http://127.0.0.1:${props.preview.local_port}`
        : null);
    if (!base) return null;
    const nonce = iframeReloadNonce();
    if (nonce === 0) return base;
    const sep = base.includes("?") ? "&" : "?";
    return `${base}${sep}_sa_reload=${nonce}`;
  });

  const handleApplyPreviewConfig = async (e: SubmitEvent) => {
    e.preventDefault();
    const rawPort = portInput().trim();
    const parsedPort = rawPort ? Number.parseInt(rawPort, 10) : undefined;
    const cleanPort =
      parsedPort !== undefined && Number.isFinite(parsedPort)
        ? parsedPort
        : undefined;
    const cleanCmd = verifyCmdInput().trim() || undefined;
    await props.onUpdatePreviewConfig(cleanPort, cleanCmd);
  };

  const handleGuestFetchPreview = async (e: SubmitEvent) => {
    e.preventDefault();
    const path = guestPathInput().trim() || "/";
    await props.onLoadGuestPreview(path.startsWith("/") ? path : `/${path}`);
  };

  return (
    <aside
      aria-label={t("side.asideLabel")}
      style={props.widthPx ? { width: `${props.widthPx}px` } : undefined}
      class={`flex min-h-0 max-w-full shrink-0 flex-col border-s border-zinc-800 bg-zinc-900/75 ${
        props.widthPx ? "w-full sm:w-auto" : "w-full sm:w-96 lg:w-[28rem] xl:w-[32rem]"
      }`}
    >
      {/* SidePanel Header Tabs */}
      <div class="flex items-center justify-between border-b border-zinc-800 bg-zinc-950 px-3 py-2">
        <div
          role="tablist"
          aria-label={t("side.tabsLabel")}
          class="flex items-center gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={props.activeTab === "explorer"}
            onClick={() => props.onSelectTab("explorer")}
            class={`inline-flex min-h-7 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
              props.activeTab === "explorer"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Eye class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("topbar.explorer")}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={props.activeTab === "diffs"}
            onClick={() => props.onSelectTab("diffs")}
            class={`inline-flex min-h-7 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
              props.activeTab === "diffs"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <FileDiff class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("topbar.diffs")}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={props.activeTab === "preview"}
            onClick={() => props.onSelectTab("preview")}
            class={`inline-flex min-h-7 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
              props.activeTab === "preview"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Globe class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("topbar.preview")}</span>
          </button>
        </div>

        <button
          type="button"
          aria-label={t("side.close")}
          onClick={props.onClose}
          class="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
        >
          <X class="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* TAB 1: READ-ONLY FILE EXPLORER */}
      <Show when={props.activeTab === "explorer"}>
        <div class="flex min-h-0 flex-1 flex-col">
          <div class="flex items-center justify-between border-b border-zinc-800 px-3 py-2 text-xs">
            <span class="font-medium text-zinc-300">
              {t("side.readOnlyFiles")}
            </span>
            <button
              type="button"
              onClick={() => props.onRefreshFiles()}
              class="inline-flex min-h-6 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              <RefreshCw class="h-3 w-3" aria-hidden="true" />
              <span>{t("common.refresh")}</span>
            </button>
          </div>

          <search class="border-b border-zinc-800 bg-zinc-950/60 px-3 py-2">
            <label for="explorer-file-search" class="sr-only">
              {t("side.filterFiles")}
            </label>
            <div class="relative flex items-center">
              <Search
                class="pointer-events-none absolute start-2.5 h-3.5 w-3.5 text-zinc-500"
                aria-hidden="true"
              />
              <input
                id="explorer-file-search"
                type="search"
                value={fileFilter()}
                onInput={(e) => setFileFilter(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.isComposing &&
                    e.keyCode !== 229
                  ) {
                    const first = flatMatchedFiles()[0];
                    if (first) {
                      e.preventDefault();
                      handlePickFile(first);
                    }
                  }
                }}
                placeholder={t("side.filterPlaceholder")}
                autocorrect="off"
                autocapitalize="none"
                spellcheck={false}
                class="h-8 w-full rounded-md border border-zinc-700/80 bg-zinc-900 ps-8 pe-2.5 font-mono text-xs text-zinc-100 placeholder:font-sans placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
              />
            </div>
          </search>

          {/* Sensitive File Confirmation Gate */}
          <Show when={activeSensitivePath()}>
            {(path) => (
              <div
                role="alert"
                class="m-3 rounded-md border border-amber-500/45 bg-amber-950/35 p-3 text-xs space-y-2"
              >
                <div class="flex items-start gap-2 text-amber-200">
                  <AlertTriangle
                    class="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                    aria-hidden="true"
                  />
                  <div>
                    <div class="font-semibold">
                      {t("side.sensitiveWarningTitle")}
                    </div>
                    <p class="mt-0.5 text-amber-100/90 leading-relaxed m-0">
                      <code class="font-mono">{path()}</code>{" "}
                      {t("side.sensitiveWarningBody")}
                    </p>
                  </div>
                </div>
                <div class="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={dismissSensitivePrompt}
                    class="rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                  >
                    {t("common.cancel")}
                  </button>
                  <button
                    type="button"
                    onClick={confirmSensitiveRead}
                    class="rounded bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
                  >
                    {t("side.confirmReadOnly")}
                  </button>
                </div>
              </div>
            )}
          </Show>

          {/* File Tree */}
          <div
            class={`overflow-y-auto p-2 ${
              props.selectedFile
                ? "max-h-56 shrink-0 border-b border-zinc-800"
                : "min-h-0 flex-1"
            }`}
          >
            <Show
              when={props.fileTree.length > 0}
              fallback={
                <div class="px-3 py-6 text-center text-xs text-zinc-500">
                  {t("side.noFilesLoaded")}
                </div>
              }
            >
              <Show
                when={!normalizedFileQuery()}
                fallback={
                  <Show
                    when={flatMatchedFiles().length > 0}
                    fallback={
                      <div class="px-3 py-5 text-center text-xs text-zinc-500">
                        {t("side.noFilesMatching", {
                          query: fileFilter().trim(),
                        })}
                      </div>
                    }
                  >
                    <ul
                      aria-label={t("side.filteredFilesLabel")}
                      class="m-0 list-none p-0 space-y-0.5"
                    >
                      <For each={flatMatchedFiles()}>
                        {(node) => {
                          const sensitive = () => isSensitiveFile(node);
                          return (
                            <li>
                              <button
                                type="button"
                                onClick={() => handlePickFile(node)}
                                class={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-start text-xs transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-400 ${
                                  props.selectedFile?.path === node.path
                                    ? "bg-zinc-800 text-zinc-100"
                                    : "text-zinc-300 hover:bg-zinc-800/60"
                                }`}
                              >
                                <Show
                                  when={sensitive()}
                                  fallback={
                                    <FileCode2
                                      class="h-3.5 w-3.5 shrink-0 text-zinc-400"
                                      aria-hidden="true"
                                    />
                                  }
                                >
                                  <Lock
                                    class="h-3.5 w-3.5 shrink-0 text-amber-400"
                                    aria-hidden="true"
                                  />
                                </Show>
                                <div class="min-w-0 flex-1">
                                  <div class="truncate font-mono text-[11px] font-medium text-zinc-100">
                                    {node.name}
                                  </div>
                                  <div class="truncate font-mono text-[10px] text-zinc-500">
                                    {node.path}
                                  </div>
                                </div>
                                <Show when={sensitive()}>
                                  <span class="rounded border border-amber-500/40 bg-amber-500/15 px-1 py-0.2 text-[9px] font-medium text-amber-300">
                                    {t("side.sensitiveBadge")}
                                  </span>
                                </Show>
                              </button>
                            </li>
                          );
                        }}
                      </For>
                    </ul>
                  </Show>
                }
              >
                <ul
                  role="tree"
                  aria-label={t("side.workspaceFilesLabel")}
                  class="m-0 list-none p-0 space-y-0.5"
                >
                  <For each={props.fileTree}>
                    {(node) => (
                      <FileTreeItem
                        node={node}
                        depth={0}
                        selectedPath={props.selectedFile?.path ?? null}
                        onPickFile={handlePickFile}
                      />
                    )}
                  </For>
                </ul>
              </Show>
            </Show>
          </div>

          {/* Strictly Read-Only File Content Viewer (NO editor) */}
          <Show when={props.selectedFile}>
            {(file) => (
              <div class="flex min-h-0 flex-1 flex-col bg-zinc-950">
                <div class="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900/90 px-3 py-1.5 text-xs">
                  <code class="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-200">
                    {file().path}
                  </code>
                  <span class="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.2 text-[10px] font-medium text-zinc-300">
                    {t("side.readOnlyBadge")}
                  </span>
                  <Show when={props.onCloseSelectedFile}>
                    {(closeFn) => (
                      <button
                        type="button"
                        aria-label={t("side.closeFileViewer")}
                        onClick={() => closeFn()()}
                        class="rounded p-0.5 text-zinc-400 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                      >
                        <X class="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </Show>
                </div>

                <Show when={file().sensitiveWarning}>
                  <div class="border-b border-amber-500/30 bg-amber-950/35 px-3 py-1.5 text-[11px] text-amber-200">
                    {file().sensitiveWarning}
                  </div>
                </Show>

                <div class="min-h-0 flex-1 overflow-auto p-2">
                  <pre class="m-0 font-mono text-[11px] leading-5 text-zinc-200">
                    <For each={fileLines()}>
                      {(line, idx) => (
                        <div class="flex">
                          <span
                            class="w-10 shrink-0 pr-3 text-right text-zinc-600 select-none"
                            aria-hidden="true"
                          >
                            {idx() + 1}
                          </span>
                          <span class="whitespace-pre">{line || " "}</span>
                        </div>
                      )}
                    </For>
                  </pre>
                </div>
              </div>
            )}
          </Show>
        </div>
      </Show>

      {/* TAB 2: LIVE DIFF FEED & CHECKPOINTS */}
      <Show when={props.activeTab === "diffs"}>
        <div class="min-h-0 flex-1 overflow-y-auto p-3 space-y-4">
          {/* Checkpoints & Rollback Section */}
          <section
            aria-labelledby="checkpoints-section-title"
            class="rounded-lg border border-zinc-800 bg-zinc-950/80 p-3 space-y-2.5"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-1.5">
                <History
                  class="h-3.5 w-3.5 text-indigo-400"
                  aria-hidden="true"
                />
                <h2
                  id="checkpoints-section-title"
                  class="text-xs font-semibold text-zinc-100 m-0"
                >
                  {t("side.checkpointsTitle", {
                    count: props.checkpoints.length,
                  })}
                </h2>
              </div>

              <Show
                when={props.role === "host"}
                fallback={
                  <span class="text-[11px] text-zinc-500">
                    {t("side.hostCanRollback")}
                  </span>
                }
              >
                <button
                  type="button"
                  disabled={props.checkpoints.length === 0}
                  onClick={() => props.onUndoCheckpoint()}
                  class="inline-flex min-h-7 items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-semibold text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                >
                  <RotateCcw class="h-3 w-3" aria-hidden="true" />
                  <span>{t("side.rollbackLatest")}</span>
                </button>
              </Show>
            </div>

            <Show
              when={props.checkpoints.length > 0}
              fallback={
                <p class="text-xs text-zinc-500 m-0">
                  {t("side.checkpointsEmpty")}
                </p>
              }
            >
              <div class="max-h-44 space-y-1.5 overflow-y-auto">
                <For each={[...props.checkpoints].reverse()}>
                  {(cp) => (
                    <div class="flex flex-wrap items-center justify-between gap-2 rounded border border-zinc-800/90 bg-zinc-900/70 px-2.5 py-1.5 text-[11px]">
                      <div class="min-w-0 flex-1">
                        <div class="truncate font-medium text-zinc-200">
                          {cp.step_label}
                        </div>
                        <div class="truncate font-mono text-[10px] text-zinc-500">
                          {cp.files_touched.join(", ") || "workspace"}
                        </div>
                      </div>
                      <ChangeSourceBadge source={cp.source} />
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </section>

          {/* Chronological Diff Feed with Attribution Filter */}
          <section aria-labelledby="live-diffs-title" class="space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="live-diffs-title"
                class="text-xs font-semibold text-zinc-100 m-0"
              >
                {t("side.liveDiffFeed", { count: filteredDiffs().length })}
              </h2>
            </div>

            <div
              role="group"
              aria-label={t("side.filterDiffsLabel")}
              class="flex flex-wrap gap-1"
            >
              {(
                [
                  { id: "all", label: t("side.filterAll") },
                  { id: "agent_prompt", label: t("side.filterAgent") },
                  { id: "auto_verify_fix", label: t("side.filterVerify") },
                  { id: "external_manual_edit", label: t("side.filterManual") },
                ] as const
              ).map((item) => (
                <button
                  type="button"
                  aria-pressed={diffFilter() === item.id}
                  onClick={() => setDiffFilter(item.id)}
                  class={`rounded border px-2 py-0.5 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400 ${
                    diffFilter() === item.id
                      ? "border-zinc-600 bg-zinc-800 text-zinc-100"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <Show
              when={filteredDiffs().length > 0}
              fallback={
                <div class="rounded-md border border-dashed border-zinc-800 px-3 py-6 text-center text-xs text-zinc-500">
                  {t("side.noDiffsFilter")}
                </div>
              }
            >
              <div class="space-y-2">
                <For each={[...filteredDiffs()].reverse()}>
                  {(diff, idx) => (
                    <UnifiedDiffInlineCard
                      diff={diff}
                      defaultOpen={idx() === 0}
                    />
                  )}
                </For>
              </div>
            </Show>
          </section>
        </div>
      </Show>

      {/* TAB 3: SHARED APP PREVIEW & GUEST PREVIEW FORWARDING */}
      <Show when={props.activeTab === "preview"}>
        <div class="flex min-h-0 flex-1 flex-col p-3 gap-3 text-xs">
          {/* Quick Run Scripts Section */}
          <Show when={(props.projectScripts?.length ?? 0) > 0}>
            <section
              aria-label={t("side.quickRunScripts")}
              class="rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 space-y-2"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="inline-flex items-center gap-1.5 font-semibold text-zinc-200">
                  <Terminal
                    class="h-3.5 w-3.5 text-emerald-400"
                    aria-hidden="true"
                  />
                  <span>{t("side.quickRunScripts")}</span>
                </span>
                <span class="text-[10px] text-zinc-500">
                  {props.role === "host"
                    ? t("side.streamsToChat")
                    : t("side.hostScripts")}
                </span>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <For each={props.projectScripts ?? []}>
                  {(script) => (
                    <Show
                      when={props.role === "host" && props.onRunQuickScript}
                      fallback={
                        <span class="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-[11px] text-zinc-400">
                          {script.name}
                        </span>
                      }
                    >
                      <button
                        type="button"
                        onClick={() =>
                          void props.onRunQuickScript?.(
                            script.name,
                            script.command,
                          )
                        }
                        class="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-zinc-700/80 bg-zinc-900 px-2.5 py-1 font-mono text-[11px] font-medium text-zinc-200 hover:border-emerald-500/50 hover:bg-zinc-800 hover:text-emerald-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                      >
                        <Play
                          class="h-2.5 w-2.5 fill-current text-emerald-400"
                          aria-hidden="true"
                        />
                        <span>{script.name}</span>
                      </button>
                    </Show>
                  )}
                </For>
              </div>
            </section>
          </Show>

          {/* Host Preview + Auto-Verify Configuration */}
          <Show
            when={props.role === "host"}
            fallback={
              <div class="rounded-lg border border-zinc-800 bg-zinc-950 p-3 space-y-2">
                <div class="flex items-center justify-between">
                  <span class="font-semibold text-zinc-100">
                    {t("side.forwardedPreview")}
                  </span>
                  <span
                    class={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      props.preview.running
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-zinc-800 text-zinc-400"
                    }`}
                  >
                    {props.preview.running
                      ? t("side.hostPort", {
                          port:
                            props.preview.local_port ??
                            t("side.hostPortActive"),
                        })
                      : t("side.hostPreviewIdle")}
                  </span>
                </div>
                <Show when={props.preview.auto_verify_cmd}>
                  <div class="font-mono text-[11px] text-zinc-400">
                    {t("side.autoVerifyPrefix", {
                      cmd: props.preview.auto_verify_cmd ?? "",
                    })}
                  </div>
                </Show>

                <form
                  onSubmit={handleGuestFetchPreview}
                  class="flex items-center gap-1.5 pt-1"
                >
                  <label for="guest-preview-path" class="sr-only">
                    {t("side.previewRouteLabel")}
                  </label>
                  <input
                    id="guest-preview-path"
                    name="preview_path"
                    type="text"
                    dir="ltr"
                    value={guestPathInput()}
                    onInput={(e) => setGuestPathInput(e.currentTarget.value)}
                    autocorrect="off"
                    autocapitalize="none"
                    spellcheck={false}
                    placeholder="/"
                    class="h-8 min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 font-mono text-xs text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                  />
                  <button
                    type="submit"
                    class="inline-flex h-8 items-center gap-1 rounded-md bg-cyan-600 px-3 text-xs font-semibold text-white hover:bg-cyan-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
                  >
                    <RefreshCw class="h-3 w-3" aria-hidden="true" />
                    <span>{t("side.loadPreview")}</span>
                  </button>
                </form>
              </div>
            }
          >
            <form
              onSubmit={handleApplyPreviewConfig}
              class="rounded-lg border border-zinc-800 bg-zinc-950 p-3 space-y-2.5"
            >
              <div class="flex items-center justify-between">
                <span class="font-semibold text-zinc-100">
                  {t("side.sharedPreviewTitle")}
                </span>
                <Show when={props.preview.running}>
                  <button
                    type="button"
                    onClick={() => setIframeReloadNonce((n) => n + 1)}
                    class="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-300 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                  >
                    <RefreshCw class="h-3 w-3" aria-hidden="true" />
                    <span>{t("common.reload")}</span>
                  </button>
                </Show>
              </div>

              <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div class="space-y-1">
                  <label
                    for="preview-port-input"
                    class="block text-[11px] font-medium text-zinc-400"
                  >
                    {t("side.localPortLabel")}
                  </label>
                  <input
                    id="preview-port-input"
                    name="local_port"
                    type="text"
                    dir="ltr"
                    inputmode="numeric"
                    value={portInput()}
                    onInput={(e) => setPortInput(e.currentTarget.value)}
                    autocorrect="off"
                    autocapitalize="none"
                    spellcheck={false}
                    placeholder="5173"
                    class="h-8 w-full rounded-md border border-zinc-700 bg-zinc-900 px-2.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                  />
                </div>

                <div class="space-y-1 sm:col-span-2">
                  <label
                    for="preview-verify-cmd-input"
                    class="block text-[11px] font-medium text-zinc-400"
                  >
                    {t("side.autoVerifyLabel")}
                  </label>
                  <input
                    id="preview-verify-cmd-input"
                    name="auto_verify_cmd"
                    type="text"
                    dir="ltr"
                    value={verifyCmdInput()}
                    onInput={(e) => setVerifyCmdInput(e.currentTarget.value)}
                    autocorrect="off"
                    autocapitalize="none"
                    spellcheck={false}
                    placeholder="npm run check"
                    class="h-8 w-full rounded-md border border-zinc-700 bg-zinc-900 px-2.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                  />
                </div>
              </div>

              <div class="flex items-center justify-between gap-2 pt-0.5">
                <span class="truncate font-mono text-[11px] text-zinc-400">
                  {hostIframeUrl() ?? t("side.notConfigured")}
                </span>
                <button
                  type="submit"
                  class="inline-flex min-h-7 items-center rounded-md bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                >
                  {t("side.applyPreview")}
                </button>
              </div>
            </form>
          </Show>

          {/* Preview Iframe Viewport (Host Direct URL vs Guest Forwarded srcdoc) */}
          <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
            <Show
              when={props.role === "host"}
              fallback={
                <Show
                  when={props.guestPreviewHtml !== null}
                  fallback={
                    <div class="flex flex-1 flex-col items-center justify-center p-6 text-center text-zinc-400">
                      <Globe
                        class="mb-2 h-6 w-6 text-zinc-600"
                        aria-hidden="true"
                      />
                      <p class="m-0 text-xs">{t("side.guestPreviewEmpty")}</p>
                    </div>
                  }
                >
                  <iframe
                    title={t("side.forwardedIframeTitle")}
                    sandbox="allow-scripts allow-forms"
                    srcdoc={props.guestPreviewHtml ?? ""}
                    class="h-full w-full flex-1 border-0 bg-white"
                  />
                </Show>
              }
            >
              <Show
                when={props.preview.running && hostIframeUrl()}
                fallback={
                  <div class="flex flex-1 flex-col items-center justify-center p-6 text-center text-zinc-400">
                    <Globe
                      class="mb-2 h-6 w-6 text-zinc-600"
                      aria-hidden="true"
                    />
                    <p class="m-0 text-xs">{t("side.hostPreviewEmpty")}</p>
                  </div>
                }
              >
                {(url) => (
                  <iframe
                    title={t("side.sharedIframeTitle")}
                    src={url()}
                    class="h-full w-full flex-1 border-0 bg-white"
                  />
                )}
              </Show>
            </Show>
          </div>
        </div>
      </Show>
    </aside>
  );
}
