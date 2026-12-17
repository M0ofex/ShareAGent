import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import Peer, { type DataConnection } from "peerjs";
import type { ClientAction, RoomEvent, SessionSnapshot } from "../types";

export type ConnectionMode =
  | "local_host"
  | "ws_host"
  | "ws_guest"
  | "p2p_host"
  | "p2p_guest";

export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

export interface RoomTransport {
  readonly mode: ConnectionMode;
  connect(): Promise<string>;
  disconnect(): Promise<void>;
  sendAction(action: ClientAction): Promise<void>;
  onEvent(handler: (event: RoomEvent) => void): () => void;
  onStatus(
    handler: (status: ConnectionStatus, detail?: string) => void,
  ): () => void;
}

const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_PREFIX = "SA-";
const PEER_ID_PREFIX = "shareagent-room-";
const MAX_BACKOFF_MS = 10_000;

const PEER_CONFIG = {
  config: {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:global.stun.twilio.com:3478" },
    ],
  },
};

type TransportLogFn = (
  level: "info" | "warn" | "error",
  source: string,
  message: string,
) => void;

let transportLogger: TransportLogFn | null = null;

export function setTransportLogger(fn: TransportLogFn | null): void {
  transportLogger = fn;
}

function logTransport(
  level: "info" | "warn" | "error",
  source: string,
  message: string,
): void {
  transportLogger?.(level, source, message);
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function tauriInvoke<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error(`Tauri runtime unavailable for command '${command}'`);
  }
  return invoke<T>(command, args);
}

export async function tauriListenRoomEvent(
  handler: (event: RoomEvent) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<RoomEvent>("room-event", (ev) => {
    handler(ev.payload);
  });
}

export function computeBackoffMs(attempt: number): number {
  return Math.min(1000 * Math.pow(2, Math.max(0, attempt)), MAX_BACKOFF_MS);
}

export function generateRoomCode(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let suffix = "";
  for (let i = 0; i < 6; i += 1) {
    suffix += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return `${ROOM_CODE_PREFIX}${suffix}`;
}

export function normalizeRoomCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (!cleaned) {
    throw new Error("Room code cannot be empty");
  }
  const suffix = cleaned.startsWith(ROOM_CODE_PREFIX)
    ? cleaned.slice(ROOM_CODE_PREFIX.length)
    : cleaned;
  if (!/^[A-Z0-9]{4,12}$/.test(suffix)) {
    throw new Error("Invalid Room Code format (expected SA-XXXXXX)");
  }
  return `${ROOM_CODE_PREFIX}${suffix}`;
}

export function roomCodeToPeerId(roomCode: string): string {
  return `${PEER_ID_PREFIX}${normalizeRoomCode(roomCode)}`;
}

export function normalizeWsUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("WebSocket URL cannot be empty");
  }
  if (trimmed.startsWith("ws://") || trimmed.startsWith("wss://")) {
    return trimmed;
  }
  return `ws://${trimmed}`;
}

function parseJsonPayload<T>(raw: unknown): T | null {
  try {
    if (typeof raw === "string") {
      return JSON.parse(raw) as T;
    }
    if (raw && typeof raw === "object") {
      return raw as T;
    }
  } catch {
    return null;
  }
  return null;
}

abstract class BaseRoomTransport implements RoomTransport {
  abstract readonly mode: ConnectionMode;

  private readonly eventHandlers = new Set<(event: RoomEvent) => void>();
  private readonly statusHandlers = new Set<
    (status: ConnectionStatus, detail?: string) => void
  >();

  abstract connect(): Promise<string>;
  abstract disconnect(): Promise<void>;
  abstract sendAction(action: ClientAction): Promise<void>;

  onEvent(handler: (event: RoomEvent) => void): () => void {
    this.eventHandlers.add(handler);
    return () => {
      this.eventHandlers.delete(handler);
    };
  }

  onStatus(
    handler: (status: ConnectionStatus, detail?: string) => void,
  ): () => void {
    this.statusHandlers.add(handler);
    return () => {
      this.statusHandlers.delete(handler);
    };
  }

  protected emitEvent(event: RoomEvent): void {
    for (const handler of this.eventHandlers) {
      handler(event);
    }
  }

  protected emitStatus(status: ConnectionStatus, detail?: string): void {
    for (const handler of this.statusHandlers) {
      handler(status, detail);
    }
  }
}

export class LocalHostTransport extends BaseRoomTransport {
  readonly mode: ConnectionMode = "local_host";
  private unlisten: (() => void) | null = null;

  async connect(): Promise<string> {
    this.emitStatus("connecting");
    this.unlisten?.();
    this.unlisten = await tauriListenRoomEvent((event) => {
      this.emitEvent(event);
    });
    this.emitStatus("connected", "Local Host");
    return "local";
  }

  async disconnect(): Promise<void> {
    this.unlisten?.();
    this.unlisten = null;
    this.emitStatus("disconnected");
  }

  async sendAction(action: ClientAction): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    const reply = await tauriInvoke<RoomEvent | null>("handle_guest_action", {
      action,
    });
    if (reply) {
      this.emitEvent(reply);
    }
  }
}

export class DirectWsHostTransport extends BaseRoomTransport {
  readonly mode: ConnectionMode = "ws_host";
  private unlisten: (() => void) | null = null;

  constructor(private readonly port = 4173) {
    super();
  }

  async connect(): Promise<string> {
    this.emitStatus("connecting", `Starting WebSocket server on port ${this.port}...`);
    this.unlisten?.();
    this.unlisten = await tauriListenRoomEvent((event) => {
      this.emitEvent(event);
    });

    if (!isTauriRuntime()) {
      const fallbackUrl = `ws://127.0.0.1:${this.port}`;
      this.emitStatus("connected", fallbackUrl);
      return fallbackUrl;
    }

    try {
      const shareUrl = await tauriInvoke<string>("start_ws_host", {
        port: this.port,
      });
      this.emitStatus("connected", shareUrl);
      return shareUrl;
    } catch (err) {
      this.unlisten?.();
      this.unlisten = null;
      const msg = err instanceof Error ? err.message : String(err);
      this.emitStatus("error", msg);
      throw new Error(msg);
    }
  }

  async disconnect(): Promise<void> {
    this.unlisten?.();
    this.unlisten = null;
    if (isTauriRuntime()) {
      try {
        await tauriInvoke<void>("stop_ws_host");
      } catch {
        // Ignore stop errors when server was not active.
      }
    }
    this.emitStatus("disconnected");
  }

  async sendAction(action: ClientAction): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    const reply = await tauriInvoke<RoomEvent | null>("handle_guest_action", {
      action,
    });
    if (reply) {
      this.emitEvent(reply);
    }
  }
}

export class DirectWsGuestTransport extends BaseRoomTransport {
  readonly mode: ConnectionMode = "ws_guest";
  private readonly url: string;
  private socket: WebSocket | null = null;
  private manualClose = false;
  private everConnected = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(rawUrl: string) {
    super();
    this.url = normalizeWsUrl(rawUrl);
  }

  connect(): Promise<string> {
    this.manualClose = false;
    this.clearReconnectTimer();
    this.emitStatus("connecting", this.url);

    return new Promise<string>((resolve, reject) => {
      let settled = false;
      this.openSocket(
        () => {
          if (!settled) {
            settled = true;
            resolve(this.url);
          }
        },
        (reason) => {
          if (!settled) {
            settled = true;
            reject(new Error(reason));
          }
        },
      );
    });
  }

  async disconnect(): Promise<void> {
    this.manualClose = true;
    this.clearReconnectTimer();
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // Ignore close errors.
      }
      this.socket = null;
    }
    this.emitStatus("disconnected");
  }

  async sendAction(action: ClientAction): Promise<void> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error("WebSocket is not connected to Host");
    }
    this.socket.send(JSON.stringify(action));
  }

  private openSocket(
    onInitialOpen?: () => void,
    onInitialError?: (reason: string) => void,
  ): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.emitStatus("error", msg);
      onInitialError?.(msg);
      return;
    }

    this.socket = ws;

    ws.onopen = () => {
      this.everConnected = true;
      this.reconnectAttempt = 0;
      this.emitStatus("connected", this.url);
      ws.send(JSON.stringify({ type: "request_snapshot" } satisfies ClientAction));
      onInitialOpen?.();
    };

    ws.onmessage = (ev) => {
      const parsed = parseJsonPayload<RoomEvent>(ev.data);
      if (parsed && typeof parsed.type === "string") {
        this.emitEvent(parsed);
      }
    };

    ws.onerror = () => {
      if (!this.everConnected && !this.manualClose) {
        this.emitStatus("error", `Unable to connect to ${this.url}`);
      }
    };

    ws.onclose = () => {
      if (this.socket === ws) {
        this.socket = null;
      }
      if (this.manualClose) {
        return;
      }
      if (!this.everConnected) {
        onInitialError?.(`Unable to establish WebSocket connection to ${this.url}`);
        return;
      }
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.manualClose || this.reconnectTimer !== null) {
      return;
    }
    const delay = computeBackoffMs(this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.emitStatus(
      "reconnecting",
      `Connection dropped. Reconnecting in ${Math.round(delay / 1000)}s...`,
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualClose) {
        this.openSocket();
      }
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

export interface PeerHostFallbackHooks {
  getSnapshot?: () => SessionSnapshot;
  handleAction?: (action: ClientAction) => Promise<RoomEvent | null>;
}

export class PeerRoomHostTransport extends BaseRoomTransport {
  readonly mode: ConnectionMode = "p2p_host";
  private readonly roomCode: string;
  private peer: Peer | null = null;
  private readonly connections = new Set<DataConnection>();
  private unlisten: (() => void) | null = null;
  private manualClose = false;

  constructor(
    roomCode?: string,
    private readonly fallback?: PeerHostFallbackHooks,
  ) {
    super();
    this.roomCode = roomCode ? normalizeRoomCode(roomCode) : generateRoomCode();
  }

  async connect(): Promise<string> {
    this.manualClose = false;
    this.emitStatus("connecting", `Registering Room Code ${this.roomCode}...`);

    this.unlisten?.();
    this.unlisten = await tauriListenRoomEvent((event) => {
      const enriched = this.withPeerList(event);
      this.broadcastToPeers(enriched);
      this.emitEvent(enriched);
    });

    const peerId = roomCodeToPeerId(this.roomCode);

    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const peer = new Peer(peerId, PEER_CONFIG);
      this.peer = peer;

      peer.on("open", () => {
        logTransport("info", "p2p-host", `Room ${this.roomCode} registered on signaling server`);
        this.emitStatus("connected", this.roomCode);
        if (!settled) {
          settled = true;
          resolve(this.roomCode);
        }
      });

      peer.on("connection", (conn) => {
        logTransport("info", "p2p-host", `Incoming peer connection (${conn.peer})`);
        this.attachGuestConnection(conn);
      });

      peer.on("disconnected", () => {
        if (!this.manualClose && !peer.destroyed) {
          this.emitStatus("reconnecting", "Reconnecting signaling broker...");
          peer.reconnect();
        }
      });

      peer.on("error", (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (!settled) {
          settled = true;
          this.unlisten?.();
          this.unlisten = null;
          peer.destroy();
          this.peer = null;
          this.emitStatus("error", msg);
          reject(new Error(msg));
          return;
        }
        this.emitStatus("error", msg);
      });
    });
  }

  async disconnect(): Promise<void> {
    this.manualClose = true;
    this.unlisten?.();
    this.unlisten = null;

    for (const conn of this.connections) {
      try {
        conn.close();
      } catch {
        // Ignore DataConnection close errors.
      }
    }
    this.connections.clear();

    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore Peer destroy errors.
      }
      this.peer = null;
    }
    this.emitStatus("disconnected");
  }

  async sendAction(action: ClientAction): Promise<void> {
    const reply = await this.dispatchHostAction(action);
    if (reply) {
      this.emitEvent(this.withPeerList(reply));
    }
  }

  private attachGuestConnection(conn: DataConnection): void {
    conn.on("open", async () => {
      logTransport("info", "p2p-host", `Guest connected (${conn.peer})`);
      this.connections.add(conn);
      await this.syncPeersAndSendInitialSnapshot(conn);
    });

    conn.on("data", async (raw) => {
      if (!this.connections.has(conn)) {
        this.connections.add(conn);
      }
      if (
        raw &&
        typeof raw === "object" &&
        (raw as { type?: string }).type === "__sa_ping"
      ) {
        if (conn.open) {
          try {
            conn.send({ type: "__sa_pong" });
          } catch {
            // Ignore pong send failures
          }
        }
        return;
      }
      const action = parseJsonPayload<ClientAction>(raw);
      if (!action || typeof action.type !== "string") {
        return;
      }
      logTransport("info", "p2p-host", `Received guest action: ${action.type}`);
      try {
        const reply = await this.dispatchHostAction(action);
        if (reply && conn.open) {
          const enriched = this.withPeerList(reply);
          conn.send(conn.serialization === "json" ? enriched : JSON.stringify(enriched));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (conn.open) {
          const notice: RoomEvent = {
            type: "system_notice",
            payload: { text: msg, level: "error" },
          };
          conn.send(JSON.stringify(notice));
        }
      }
    });

    const cleanup = async () => {
      if (this.connections.delete(conn) && !this.manualClose) {
        await this.broadcastFreshSnapshot();
      }
    };

    conn.on("close", () => {
      void cleanup();
    });
    conn.on("error", () => {
      void cleanup();
    });

    const pc = (conn as unknown as { peerConnection?: RTCPeerConnection })
      .peerConnection;
    if (pc) {
      pc.addEventListener("iceconnectionstatechange", () => {
        if (
          pc.iceConnectionState === "failed" ||
          pc.iceConnectionState === "closed"
        ) {
          void cleanup();
        }
      });
    }
  }

  private async syncPeersAndSendInitialSnapshot(
    targetConn: DataConnection,
  ): Promise<void> {
    const snapshot = await this.fetchHostSnapshot();
    if (!snapshot) {
      return;
    }
    const event = this.withPeerList({ type: "snapshot", payload: snapshot });
    if (targetConn.open) {
      targetConn.send(
        targetConn.serialization === "json" ? event : JSON.stringify(event),
      );
      logTransport(
        "info",
        "p2p-host",
        `Sent initial snapshot (workspace=${snapshot.workspace_root ?? "none"}, msgs=${snapshot.messages.length})`,
      );
    }
    this.broadcastToPeers(event);
    this.emitEvent(event);
  }

  private async broadcastFreshSnapshot(): Promise<void> {
    const snapshot = await this.fetchHostSnapshot();
    if (!snapshot) {
      return;
    }
    const event = this.withPeerList({ type: "snapshot", payload: snapshot });
    this.broadcastToPeers(event);
    this.emitEvent(event);
  }

  private async fetchHostSnapshot(): Promise<SessionSnapshot | null> {
    if (isTauriRuntime()) {
      return tauriInvoke<SessionSnapshot>("get_snapshot");
    }
    return this.fallback?.getSnapshot?.() ?? null;
  }

  private async dispatchHostAction(
    action: ClientAction,
  ): Promise<RoomEvent | null> {
    if (isTauriRuntime()) {
      return tauriInvoke<RoomEvent | null>("handle_guest_action", { action });
    }
    if (this.fallback?.handleAction) {
      return this.fallback.handleAction(action);
    }
    return null;
  }

  private broadcastToPeers(event: RoomEvent): void {
    const serialized = JSON.stringify(event);
    for (const conn of Array.from(this.connections)) {
      if (!conn.open) continue;
      try {
        conn.send(conn.serialization === "json" ? event : serialized);
      } catch (err) {
        logTransport(
          "warn",
          "p2p-host",
          `Failed sending ${event.type} to guest: ${err instanceof Error ? err.message : String(err)}`,
        );
        this.connections.delete(conn);
      }
    }
  }

  private withPeerList(event: RoomEvent): RoomEvent {
    const p2pPeers = Array.from(this.connections).map((c) => {
      const meta = c.metadata as { guestName?: string } | undefined;
      return meta?.guestName?.trim() || c.label || c.peer;
    });
    if (event.type === "snapshot") {
      const merged = Array.from(
        new Set([...event.payload.connected_peers, ...p2pPeers]),
      );
      return {
        type: "snapshot",
        payload: { ...event.payload, connected_peers: merged },
      };
    }
    if (event.type === "state_meta") {
      const merged = Array.from(
        new Set([...event.payload.connected_peers, ...p2pPeers]),
      );
      return {
        type: "state_meta",
        payload: { ...event.payload, connected_peers: merged },
      };
    }
    return event;
  }
}

export class PeerRoomGuestTransport extends BaseRoomTransport {
  readonly mode: ConnectionMode = "p2p_guest";
  private readonly roomCode: string;
  private readonly guestName: string;
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private manualClose = false;
  private everConnected = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private lastPongAt = 0;

  constructor(rawCode: string, guestName = "Guest") {
    super();
    this.roomCode = normalizeRoomCode(rawCode);
    this.guestName = guestName.trim() || "Guest";
  }

  connect(): Promise<string> {
    this.manualClose = false;
    this.clearReconnectTimer();
    this.emitStatus("connecting", `Joining room ${this.roomCode}...`);

    return new Promise<string>((resolve, reject) => {
      let settled = false;
      this.establishPeerConnection(
        () => {
          if (!settled) {
            settled = true;
            resolve(this.roomCode);
          }
        },
        (reason) => {
          if (!settled) {
            settled = true;
            reject(new Error(reason));
          }
        },
      );
    });
  }

  async disconnect(): Promise<void> {
    this.manualClose = true;
    this.clearReconnectTimer();
    this.clearKeepalive();
    this.teardownActivePeer();
    this.emitStatus("disconnected");
  }

  async sendAction(action: ClientAction): Promise<void> {
    if (!this.conn || !this.conn.open) {
      throw new Error(`Room ${this.roomCode} DataChannel is not connected`);
    }
    this.conn.send(JSON.stringify(action));
  }

  private establishPeerConnection(
    onInitialOpen?: () => void,
    onInitialError?: (reason: string) => void,
  ): void {
    this.teardownActivePeer();

    const peer = new Peer(PEER_CONFIG);
    this.peer = peer;
    const hostPeerId = roomCodeToPeerId(this.roomCode);

    peer.on("open", () => {
      if (this.manualClose || this.peer !== peer) {
        return;
      }
      logTransport("info", "p2p-guest", `Connecting to room ${this.roomCode}...`);
      const conn = peer.connect(hostPeerId, {
        reliable: true,
        serialization: "json",
        metadata: { guestName: this.guestName },
      });
      this.conn = conn;

      conn.on("open", () => {
        this.everConnected = true;
        this.reconnectAttempt = 0;
        this.lastPongAt = Date.now();
        this.startKeepalive(conn);
        logTransport("info", "p2p-guest", `Connected to room ${this.roomCode}`);
        this.emitStatus("connected", this.roomCode);
        conn.send({ type: "request_snapshot" } satisfies ClientAction);
        onInitialOpen?.();
      });

      conn.on("data", (raw) => {
        this.lastPongAt = Date.now();
        if (
          raw &&
          typeof raw === "object" &&
          (raw as { type?: string }).type === "__sa_pong"
        ) {
          return;
        }
        const event = parseJsonPayload<RoomEvent>(raw);
        if (event && typeof event.type === "string") {
          if (event.type === "snapshot") {
            logTransport(
              "info",
              "p2p-guest",
              `Snapshot synced (workspace=${event.payload.workspace_root ?? "none"}, msgs=${event.payload.messages.length})`,
            );
          }
          this.emitEvent(event);
        }
      });

      conn.on("close", () => {
        if (this.conn === conn) {
          this.conn = null;
        }
        if (!this.manualClose) {
          if (this.everConnected) {
            this.scheduleReconnect();
          } else {
            onInitialError?.(`Room ${this.roomCode} closed before handshake`);
          }
        }
      });

      conn.on("error", (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (!this.everConnected && !this.manualClose) {
          this.emitStatus("error", msg);
          onInitialError?.(msg);
        } else if (!this.manualClose) {
          this.scheduleReconnect();
        }
      });

      const pc = (conn as unknown as { peerConnection?: RTCPeerConnection })
        .peerConnection;
      if (pc) {
        pc.addEventListener("iceconnectionstatechange", () => {
          if (
            !this.manualClose &&
            (pc.iceConnectionState === "failed" ||
              pc.iceConnectionState === "disconnected" ||
              pc.iceConnectionState === "closed")
          ) {
            this.scheduleReconnect();
          }
        });
      }
    });

    peer.on("disconnected", () => {
      if (!this.manualClose && this.everConnected) {
        this.scheduleReconnect();
      }
    });

    peer.on("error", (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (!this.everConnected && !this.manualClose) {
        this.teardownActivePeer();
        this.emitStatus("error", msg);
        onInitialError?.(msg);
        return;
      }
      if (!this.manualClose) {
        this.scheduleReconnect();
      }
    });
  }

  private scheduleReconnect(): void {
    if (this.manualClose || this.reconnectTimer !== null) {
      return;
    }
    const delay = computeBackoffMs(this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.emitStatus(
      "reconnecting",
      `DataChannel dropped. Reconnecting to ${this.roomCode} in ${Math.round(delay / 1000)}s...`,
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualClose) {
        this.establishPeerConnection();
      }
    }, delay);
  }

  private teardownActivePeer(): void {
    const prevConn = this.conn;
    this.conn = null;
    if (prevConn) {
      try {
        prevConn.close();
      } catch {
        // Ignore close errors.
      }
    }
    const prevPeer = this.peer;
    this.peer = null;
    if (prevPeer) {
      try {
        prevPeer.destroy();
      } catch {
        // Ignore destroy errors.
      }
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearKeepalive(): void {
    if (this.keepaliveTimer !== null) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }

  private startKeepalive(conn: DataConnection): void {
    this.clearKeepalive();
    this.keepaliveTimer = setInterval(() => {
      if (this.manualClose || this.conn !== conn) {
        this.clearKeepalive();
        return;
      }
      if (Date.now() - this.lastPongAt > 12_000) {
        logTransport(
          "warn",
          "p2p-guest",
          "Channel timed out waiting for Host pong; reconnecting...",
        );
        this.clearKeepalive();
        this.scheduleReconnect();
        return;
      }
      if (conn.open) {
        try {
          conn.send({ type: "__sa_ping" });
        } catch {
          this.clearKeepalive();
          this.scheduleReconnect();
        }
      }
    }, 5_000);
  }
}
