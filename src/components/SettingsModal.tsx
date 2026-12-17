import { createEffect, createSignal, For, onMount, Show } from "solid-js";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import {
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  RefreshCw,
  ScrollText,
  Settings,
  Trash2,
  X,
} from "lucide-solid";
import type { LogEntry } from "../types";
import { isTauriRuntime } from "../transport/roomTransport";

export interface SettingsModalProps {
  open: boolean;
  logs: LogEntry[];
  clientLogs: LogEntry[];
  logFilePath: string | null;
  availableUpdate: Update | null;
  onUpdateFound: (update: Update | null) => void;
  onRefreshLogs: () => void | Promise<void>;
  onClearLogs: () => void | Promise<void>;
  onClose: () => void;
}

export function SettingsModal(props: SettingsModalProps) {
  let dialogRef: HTMLDialogElement | undefined;

  const [appVersion, setAppVersion] = createSignal("0.1.4");
  const [checking, setChecking] = createSignal(false);
  const [installing, setInstalling] = createSignal(false);
  const [updateMessage, setUpdateMessage] = createSignal<string | null>(null);
  const [updateError, setUpdateError] = createSignal<string | null>(null);
  const [copiedLogs, setCopiedLogs] = createSignal(false);

  onMount(() => {
    if (isTauriRuntime()) {
      void getVersion()
        .then((v) => setAppVersion(v))
        .catch(() => {});
    }
  });

  createEffect(() => {
    if (!dialogRef) return;
    if (props.open) {
      if (!dialogRef.open) {
        dialogRef.showModal();
      }
      void props.onRefreshLogs();
    } else if (dialogRef.open) {
      dialogRef.close();
    }
  });

  const mergedLogs = () => {
    const all = [...props.logs, ...props.clientLogs];
    all.sort((a, b) => b.timestamp - a.timestamp);
    return all;
  };

  const handleCheckUpdates = async () => {
    if (checking()) return;
    setChecking(true);
    setUpdateMessage(null);
    setUpdateError(null);
    if (!isTauriRuntime()) {
      setChecking(false);
      setUpdateMessage("Update checks run inside the desktop app.");
      return;
    }
    try {
      const found = await check();
      props.onUpdateFound(found ?? null);
      if (found) {
        setUpdateMessage(`New version v${found.version} is available!`);
      } else {
        setUpdateMessage(`You are on the latest version (v${appVersion()}).`);
      }
    } catch (err) {
      setUpdateError(
        err instanceof Error ? err.message : "Failed to check for updates.",
      );
    } finally {
      setChecking(false);
    }
  };

  const handleInstallUpdate = async () => {
    const upd = props.availableUpdate;
    if (!upd || installing()) return;
    setInstalling(true);
    setUpdateError(null);
    try {
      await upd.downloadAndInstall();
      await relaunch();
    } catch (err) {
      setInstalling(false);
      setUpdateError(
        err instanceof Error ? err.message : "Failed to install update.",
      );
    }
  };

  const handleCopyLogs = async () => {
    const text = mergedLogs()
      .map(
        (e) =>
          `[${new Date(e.timestamp).toISOString()}] [${e.level.toUpperCase()}] [${e.source}] ${e.message}`,
      )
      .join("\n");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLogs(true);
      window.setTimeout(() => setCopiedLogs(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="settings-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef) {
          props.onClose();
        }
      }}
      class="m-auto w-full max-w-2xl rounded-xl border border-zinc-800 bg-zinc-900 p-0 text-zinc-100 shadow-2xl backdrop:bg-black/70"
    >
      <div class="flex max-h-[85dvh] flex-col">
        {/* Header */}
        <div class="flex items-center justify-between border-b border-zinc-800 bg-zinc-950 px-4 py-3">
          <div class="flex items-center gap-2">
            <Settings class="h-4 w-4 text-indigo-400" aria-hidden="true" />
            <h2
              id="settings-modal-title"
              class="m-0 text-sm font-semibold text-zinc-100"
            >
              App Settings & Diagnostics
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close settings"
            onClick={props.onClose}
            class="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <X class="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {/* Version & Updates */}
          <section class="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3.5 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div class="text-xs font-semibold text-zinc-200">
                  ShareAGent Version{" "}
                  <span class="ml-1 rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono text-[11px] text-indigo-300">
                    v{appVersion()}
                  </span>
                </div>
                <p class="m-0 mt-1 text-[11px] text-zinc-400">
                  Updates are pulled directly from{" "}
                  <span class="font-mono text-zinc-300">
                    M0ofex/ShareAGent
                  </span>{" "}
                  GitHub Releases.
                </p>
              </div>

              <div class="flex items-center gap-2">
                <button
                  type="button"
                  disabled={checking() || installing()}
                  onClick={() => void handleCheckUpdates()}
                  class="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-700 disabled:opacity-60"
                >
                  <Show
                    when={checking()}
                    fallback={
                      <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                    }
                  >
                    <Loader2
                      class="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  </Show>
                  <span>
                    {checking() ? "Checking..." : "Check for Updates"}
                  </span>
                </button>

                <Show when={props.availableUpdate}>
                  {(upd) => (
                    <button
                      type="button"
                      disabled={installing()}
                      onClick={() => void handleInstallUpdate()}
                      class="inline-flex min-h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                    >
                      <Download class="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {installing()
                          ? "Installing..."
                          : `Update to v${upd().version}`}
                      </span>
                    </button>
                  )}
                </Show>
              </div>
            </div>

            <Show when={updateMessage()}>
              {(msg) => (
                <div class="flex items-center gap-2 rounded border border-emerald-500/35 bg-emerald-950/30 px-2.5 py-1.5 text-xs text-emerald-200">
                  <CheckCircle2
                    class="h-3.5 w-3.5 shrink-0 text-emerald-400"
                    aria-hidden="true"
                  />
                  <span>{msg()}</span>
                </div>
              )}
            </Show>

            <Show when={updateError()}>
              {(err) => (
                <div class="rounded border border-rose-500/35 bg-rose-950/30 px-2.5 py-1.5 text-xs text-rose-200">
                  {err()}
                </div>
              )}
            </Show>
          </section>

          {/* App Diagnostic Logs */}
          <section class="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3.5 space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <ScrollText
                  class="h-4 w-4 text-zinc-400"
                  aria-hidden="true"
                />
                <span class="text-xs font-semibold text-zinc-200">
                  Application Logs ({mergedLogs().length})
                </span>
              </div>

              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void props.onRefreshLogs()}
                  class="inline-flex h-7 items-center gap-1 rounded border border-zinc-700 bg-zinc-800 px-2 text-[11px] text-zinc-200 hover:bg-zinc-700"
                >
                  <RefreshCw class="h-3 w-3" aria-hidden="true" />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  disabled={mergedLogs().length === 0}
                  onClick={() => void handleCopyLogs()}
                  class="inline-flex h-7 items-center gap-1 rounded border border-zinc-700 bg-zinc-800 px-2 text-[11px] text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
                >
                  <Copy class="h-3 w-3" aria-hidden="true" />
                  <span>{copiedLogs() ? "Copied" : "Copy"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void props.onClearLogs()}
                  class="inline-flex h-7 items-center gap-1 rounded border border-zinc-700 bg-zinc-800 px-2 text-[11px] text-zinc-300 hover:bg-zinc-700"
                >
                  <Trash2 class="h-3 w-3" aria-hidden="true" />
                  <span>Clear</span>
                </button>
              </div>
            </div>

            <Show when={props.logFilePath}>
              {(path) => (
                <div
                  class="truncate rounded border border-zinc-800/80 bg-zinc-900/60 px-2 py-1 font-mono text-[10px] text-zinc-400"
                  title={path()}
                >
                  Log file: {path()}
                </div>
              )}
            </Show>

            <div class="max-h-64 overflow-y-auto space-y-1.5 font-mono text-[11px]">
              <Show
                when={mergedLogs().length > 0}
                fallback={
                  <div class="py-6 text-center font-sans text-xs text-zinc-500">
                    No errors or diagnostic logs recorded yet.
                  </div>
                }
              >
                <For each={mergedLogs()}>
                  {(entry) => (
                    <div
                      class={`rounded border px-2.5 py-1.5 ${
                        entry.level === "error"
                          ? "border-rose-500/35 bg-rose-950/30 text-rose-200"
                          : entry.level === "warn"
                            ? "border-amber-500/35 bg-amber-950/25 text-amber-200"
                            : "border-zinc-800 bg-zinc-900/70 text-zinc-300"
                      }`}
                    >
                      <div class="flex items-center justify-between gap-2 text-[10px] opacity-75">
                        <span>
                          [{entry.level.toUpperCase()}] {entry.source}
                        </span>
                        <span>
                          {new Date(entry.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <div class="mt-0.5 whitespace-pre-wrap break-words">
                        {entry.message}
                      </div>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </section>
        </div>
      </div>
    </dialog>
  );
}
