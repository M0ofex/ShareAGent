import { createEffect, createSignal, For, Show } from "solid-js";
import {
  AlertTriangle,
  Check,
  Copy,
  Globe,
  Loader2,
  LogOut,
  Network,
  Radio,
  Users,
  X,
} from "lucide-solid";
import type { PeerRole } from "../types";
import type { UiConnectionMode, UiConnectionStatus } from "./TopBar";

export interface RoomModalProps {
  open: boolean;
  role: PeerRole;
  authorLabel: string;
  connectionMode: UiConnectionMode;
  connectionStatus: UiConnectionStatus;
  shareEndpoint: string;
  connectedPeers: string[];
  onClose: () => void;
  onStartHostingWs: (port: number) => unknown | Promise<unknown>;
  onStartHostingRoomCode: () => unknown | Promise<unknown>;
  onJoinViaWs: (url: string, guestName: string) => unknown | Promise<unknown>;
  onJoinViaRoomCode: (
    code: string,
    guestName: string,
  ) => unknown | Promise<unknown>;
  onDisconnectRoom: () => unknown | Promise<unknown>;
}

export function RoomModal(props: RoomModalProps) {
  let dialogRef: HTMLDialogElement | undefined;

  const [tab, setTab] = createSignal<"host" | "join">("host");
  const [wsPort, setWsPort] = createSignal("9477");
  const [guestName, setGuestName] = createSignal("Guest");
  const [joinRoomCode, setJoinRoomCode] = createSignal("");
  const [joinWsUrl, setJoinWsUrl] = createSignal("");
  const [busyAction, setBusyAction] = createSignal<string | null>(null);
  const [localError, setLocalError] = createSignal<string | null>(null);
  const [copied, setCopied] = createSignal(false);

  createEffect(() => {
    if (props.open) {
      setTab(props.role === "guest" ? "join" : "host");
      if (props.role === "guest" && props.authorLabel) {
        setGuestName(props.authorLabel);
      }
      setLocalError(null);
    }
  });

  createEffect(() => {
    if (!dialogRef) return;
    if (props.open) {
      if (!dialogRef.open) {
        dialogRef.showModal();
      }
    } else if (dialogRef.open) {
      dialogRef.close();
    }
  });

  // Modern Web Guidance fallback for browsers/WebViews without native <dialog closedby="any">
  const handleBackdropClick = (event: MouseEvent) => {
    if (!dialogRef) return;
    if ("closedBy" in HTMLDialogElement.prototype) return;
    if (event.target !== dialogRef) return;
    const rect = dialogRef.getBoundingClientRect();
    const inside =
      rect.top <= event.clientY &&
      event.clientY <= rect.top + rect.height &&
      rect.left <= event.clientX &&
      event.clientX <= rect.left + rect.width;
    if (!inside) {
      dialogRef.close();
    }
  };

  const copyShareEndpoint = async () => {
    if (!props.shareEndpoint) return;
    try {
      await navigator.clipboard.writeText(props.shareEndpoint);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setLocalError("Clipboard copy unavailable — select and copy manually.");
    }
  };

  const handleStartRoomCode = async () => {
    setLocalError(null);
    setBusyAction("p2p_host");
    try {
      await props.onStartHostingRoomCode();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartWs = async (e: SubmitEvent) => {
    e.preventDefault();
    const parsedPort = Number.parseInt(wsPort().trim(), 10);
    if (!Number.isFinite(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
      setLocalError("Enter a valid TCP port between 1024 and 65535.");
      return;
    }
    setLocalError(null);
    setBusyAction("ws_host");
    try {
      await props.onStartHostingWs(parsedPort);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleJoinCode = async (e: SubmitEvent) => {
    e.preventDefault();
    const code = joinRoomCode().trim().toUpperCase();
    const name = guestName().trim() || "Guest";
    if (!code) {
      setLocalError("Enter a Room Code such as SA-7K9P2M.");
      return;
    }
    setLocalError(null);
    setBusyAction("p2p_guest");
    try {
      await props.onJoinViaRoomCode(code, name);
      dialogRef?.close();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleJoinWs = async (e: SubmitEvent) => {
    e.preventDefault();
    const url = joinWsUrl().trim();
    const name = guestName().trim() || "Guest";
    if (!url) {
      setLocalError("Enter a Host WebSocket URL such as ws://192.168.1.42:9477.");
      return;
    }
    setLocalError(null);
    setBusyAction("ws_guest");
    try {
      await props.onJoinViaWs(url, name);
      dialogRef?.close();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const isActiveRoom = () => props.connectionMode !== "local_host";

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby="room-modal-title"
      onClose={() => props.onClose()}
      onClick={handleBackdropClick}
      class="m-auto w-full max-w-xl rounded-xl border border-zinc-800 bg-zinc-950 p-0 text-zinc-100 shadow-2xl overscroll-contain backdrop:bg-black/65 backdrop:backdrop-blur-xs"
    >
      <div class="flex flex-col">
        {/* Header */}
        <div class="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div class="flex items-center gap-2.5">
            <Radio
              class="h-4 w-4 shrink-0 text-cyan-400"
              aria-hidden="true"
            />
            <div>
              <h1
                id="room-modal-title"
                class="text-sm font-semibold text-zinc-100 m-0"
              >
                Shared Coding Room Connection
              </h1>
              <p class="mt-0.5 text-xs text-zinc-400 m-0">
                Host via 1-click Room Code or LAN WebSocket, or join a peer's
                session.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close room connection dialog"
            onClick={() => dialogRef?.close()}
            class="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <X class="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Active Connection Status Banner */}
        <Show when={isActiveRoom()}>
          <div class="border-b border-zinc-800 bg-zinc-900/80 px-5 py-3 text-xs">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="space-y-0.5">
                <div class="flex items-center gap-2">
                  <span
                    class={`h-2 w-2 rounded-full ${
                      props.connectionStatus === "connected"
                        ? "bg-emerald-400"
                        : props.connectionStatus === "error"
                          ? "bg-rose-400"
                          : "bg-amber-400 animate-pulse"
                    }`}
                    aria-hidden="true"
                  />
                  <span class="font-semibold text-zinc-100">
                    {props.connectionMode === "p2p_host"
                      ? "Hosting Room Code (WebRTC P2P)"
                      : props.connectionMode === "ws_host"
                        ? "Hosting Direct WebSocket (LAN/VPN)"
                        : props.connectionMode === "p2p_guest"
                          ? "Connected as Guest (Room Code)"
                          : "Connected as Guest (WebSocket)"}
                  </span>
                  <span class="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    {props.connectionStatus}
                  </span>
                </div>

                <Show when={props.shareEndpoint}>
                  <div class="flex items-center gap-2 pt-1">
                    <code class="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1 font-mono text-sm font-semibold text-emerald-300">
                      {props.shareEndpoint}
                    </code>
                    <button
                      type="button"
                      onClick={copyShareEndpoint}
                      class="inline-flex min-h-7 items-center gap-1 rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                    >
                      <Show
                        when={copied()}
                        fallback={<Copy class="h-3.5 w-3.5" aria-hidden="true" />}
                      >
                        <Check
                          class="h-3.5 w-3.5 text-emerald-400"
                          aria-hidden="true"
                        />
                      </Show>
                      <span>{copied() ? "Copied" : "Copy"}</span>
                    </button>
                  </div>
                </Show>
              </div>

              <button
                type="button"
                onClick={() => props.onDisconnectRoom()}
                class="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
              >
                <LogOut class="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {props.role === "guest" ? "Leave Room" : "Stop Sharing"}
                </span>
              </button>
            </div>

            <Show when={props.connectedPeers.length > 0}>
              <div class="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-zinc-800 pt-2 text-[11px] text-zinc-400">
                <Users class="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                <span>Connected peers:</span>
                <For each={props.connectedPeers}>
                  {(peer) => (
                    <span class="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-cyan-200">
                      {peer}
                    </span>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </Show>

        {/* Accessible Tabs: Host a Room vs Join as Guest */}
        <div
          role="tablist"
          aria-label="Room connection mode"
          class="grid grid-cols-2 border-b border-zinc-800 bg-zinc-900/40 px-5 pt-3"
        >
          <button
            type="button"
            role="tab"
            id="room-tab-host"
            aria-selected={tab() === "host"}
            aria-controls="room-panel-host"
            onClick={() => {
              setTab("host");
              setLocalError(null);
            }}
            class={`border-b-2 pb-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
              tab() === "host"
                ? "border-indigo-400 text-indigo-300"
                : "border-transparent text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Host a Room
          </button>
          <button
            type="button"
            role="tab"
            id="room-tab-join"
            aria-selected={tab() === "join"}
            aria-controls="room-panel-join"
            onClick={() => {
              setTab("join");
              setLocalError(null);
            }}
            class={`border-b-2 pb-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
              tab() === "join"
                ? "border-cyan-400 text-cyan-300"
                : "border-transparent text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Join as Guest
          </button>
        </div>

        {/* Panel Content */}
        <div class="p-5 space-y-4 text-xs">
          <Show when={localError()}>
            <div
              role="alert"
              class="flex items-center gap-2 rounded-md border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-rose-200"
            >
              <AlertTriangle
                class="h-4 w-4 shrink-0 text-rose-400"
                aria-hidden="true"
              />
              <span>{localError()}</span>
            </div>
          </Show>

          {/* TAB 1: HOST A ROOM */}
          <Show when={tab() === "host"}>
            <div
              role="tabpanel"
              id="room-panel-host"
              aria-labelledby="room-tab-host"
              class="space-y-4"
            >
              {/* Mode B: 1-Click Shareable Room Code */}
              <div class="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-2.5">
                <div class="flex items-start justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <Globe
                      class="h-4 w-4 shrink-0 text-indigo-400"
                      aria-hidden="true"
                    />
                    <h2 class="text-xs font-semibold text-zinc-100 m-0">
                      Mode B · 1-Click Shareable Room Code (Internet P2P)
                    </h2>
                  </div>
                  <span class="rounded border border-indigo-500/35 bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                    Zero Port-Forwarding
                  </span>
                </div>
                <p class="text-zinc-400 leading-relaxed m-0">
                  Generates a short <code class="font-mono text-zinc-200">SA-XXXXXX</code>{" "}
                  code over WebRTC DataChannels so a remote teammate can join
                  immediately.
                </p>
                <div class="pt-1">
                  <button
                    type="button"
                    disabled={busyAction() !== null}
                    onClick={handleStartRoomCode}
                    class="inline-flex min-h-9 items-center gap-2 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
                  >
                    <Show
                      when={busyAction() === "p2p_host"}
                      fallback={<Radio class="h-3.5 w-3.5" aria-hidden="true" />}
                    >
                      <Loader2
                        class="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    </Show>
                    <span>Generate Shareable Room Code</span>
                  </button>
                </div>
              </div>

              {/* Mode A: Direct WebSocket LAN / VPN */}
              <form
                onSubmit={handleStartWs}
                class="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-2.5"
              >
                <div class="flex items-center gap-2">
                  <Network
                    class="h-4 w-4 shrink-0 text-emerald-400"
                    aria-hidden="true"
                  />
                  <h2 class="text-xs font-semibold text-zinc-100 m-0">
                    Mode A · Direct WebSocket Server (LAN / Tailscale / VPN)
                  </h2>
                </div>
                <p class="text-zinc-400 leading-relaxed m-0">
                  Binds a local Rust WebSocket server on your machine for
                  zero-external-dependency LAN or mesh VPN sessions.
                </p>
                <div class="flex flex-wrap items-end gap-2 pt-1">
                  <div class="space-y-1">
                    <label
                      for="host-ws-port-input"
                      class="block text-[11px] font-medium text-zinc-300"
                    >
                      Listen Port
                    </label>
                    <input
                      id="host-ws-port-input"
                      name="port"
                      type="text"
                      inputmode="numeric"
                      value={wsPort()}
                      onInput={(e) => setWsPort(e.currentTarget.value)}
                      autocorrect="off"
                      autocapitalize="none"
                      spellcheck={false}
                      class="h-9 w-28 rounded-md border border-zinc-700 bg-zinc-950 px-3 font-mono text-xs text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction() !== null}
                    class="inline-flex min-h-9 items-center gap-2 rounded-md border border-zinc-700 bg-zinc-800 px-4 py-2 text-xs font-semibold text-zinc-100 hover:bg-zinc-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                  >
                    <Show when={busyAction() === "ws_host"}>
                      <Loader2
                        class="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    </Show>
                    <span>Start Direct WS Host</span>
                  </button>
                </div>
              </form>
            </div>
          </Show>

          {/* TAB 2: JOIN AS GUEST */}
          <Show when={tab() === "join"}>
            <div
              role="tabpanel"
              id="room-panel-join"
              aria-labelledby="room-tab-join"
              class="space-y-4"
            >
              <div class="space-y-1">
                <label
                  for="guest-display-name-input"
                  class="block font-medium text-zinc-300"
                >
                  Your Display Name in Chat <span aria-hidden="true">*</span>
                </label>
                <input
                  id="guest-display-name-input"
                  name="guest_name"
                  type="text"
                  required
                  value={guestName()}
                  onInput={(e) => setGuestName(e.currentTarget.value)}
                  placeholder="Alex (Guest)"
                  class="h-9 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                />
              </div>

              {/* Join via Room Code */}
              <form
                onSubmit={handleJoinCode}
                class="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-2.5"
              >
                <h2 class="text-xs font-semibold text-zinc-100 m-0">
                  Mode B · Join with Room Code
                </h2>
                <div class="flex flex-wrap items-end gap-2">
                  <div class="min-w-48 flex-1 space-y-1">
                    <label
                      for="join-room-code-input"
                      class="block text-[11px] font-medium text-zinc-400"
                    >
                      Shareable Room Code
                    </label>
                    <input
                      id="join-room-code-input"
                      name="room_code"
                      type="text"
                      value={joinRoomCode()}
                      onInput={(e) => setJoinRoomCode(e.currentTarget.value)}
                      autocorrect="off"
                      autocapitalize="characters"
                      spellcheck={false}
                      placeholder="SA-7K9P2M"
                      class="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 font-mono text-xs uppercase text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction() !== null}
                    class="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
                  >
                    <Show when={busyAction() === "p2p_guest"}>
                      <Loader2
                        class="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    </Show>
                    <span>Join Room Code</span>
                  </button>
                </div>
              </form>

              {/* Join via Direct WebSocket */}
              <form
                onSubmit={handleJoinWs}
                class="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-2.5"
              >
                <h2 class="text-xs font-semibold text-zinc-100 m-0">
                  Mode A · Join via Direct WebSocket URL
                </h2>
                <div class="flex flex-wrap items-end gap-2">
                  <div class="min-w-48 flex-1 space-y-1">
                    <label
                      for="join-ws-url-input"
                      class="block text-[11px] font-medium text-zinc-400"
                    >
                      Host WebSocket Address
                    </label>
                    <input
                      id="join-ws-url-input"
                      name="ws_url"
                      type="text"
                      value={joinWsUrl()}
                      onInput={(e) => setJoinWsUrl(e.currentTarget.value)}
                      autocorrect="off"
                      autocapitalize="none"
                      spellcheck={false}
                      placeholder="ws://192.168.1.42:9477"
                      class="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction() !== null}
                    class="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-4 py-2 text-xs font-semibold text-zinc-100 hover:bg-zinc-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                  >
                    <Show when={busyAction() === "ws_guest"}>
                      <Loader2
                        class="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    </Show>
                    <span>Join WebSocket</span>
                  </button>
                </div>
              </form>
            </div>
          </Show>
        </div>
      </div>
    </dialog>
  );
}
