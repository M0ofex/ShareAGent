// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyRoomEvent, useSessionStore } from "../store/sessionStore";
import {
  DirectWsGuestTransport,
  computeBackoffMs,
  generateRoomCode,
  normalizeRoomCode,
  normalizeWsUrl,
  roomCodeToPeerId,
} from "../transport/roomTransport";
import {
  SLASH_COMMANDS,
  filterSlashCommands,
  parseSlashCommand,
} from "./slashCommands";

describe("slashCommands", () => {
  it("exposes all expected commands with metadata", () => {
    expect(SLASH_COMMANDS.map((c) => c.command)).toEqual([
      "/plan",
      "/build",
      "/compact",
      "/switch",
      "/undo",
      "/retry",
      "/stop",
      "/clear",
    ]);
    expect(SLASH_COMMANDS.find((c) => c.name === "undo")?.hostOnly).toBe(true);
    expect(SLASH_COMMANDS.find((c) => c.name === "plan")?.hostOnly).toBe(false);
  });

  it("parses exact slash commands and optional arguments", () => {
    expect(parseSlashCommand("/plan")).toEqual({
      name: "plan",
      command: "/plan",
      args: "",
      hostOnly: false,
    });

    expect(parseSlashCommand("  /SWITCH   guest-openrouter  ")).toEqual({
      name: "switch",
      command: "/switch",
      args: "guest-openrouter",
      hostOnly: false,
    });

    expect(parseSlashCommand("/undo")).toEqual({
      name: "undo",
      command: "/undo",
      args: "",
      hostOnly: true,
    });
  });

  it("returns null for regular prompts, file paths, and comments", () => {
    expect(parseSlashCommand("explain /src/index.tsx")).toBeNull();
    expect(parseSlashCommand("/src/components/App.tsx")).toBeNull();
    expect(parseSlashCommand("// comment line")).toBeNull();
    expect(parseSlashCommand("")).toBeNull();
  });

  it("filters autocomplete suggestions by prefix and role", () => {
    expect(filterSlashCommands("/", true)).toHaveLength(SLASH_COMMANDS.length);
    expect(filterSlashCommands("/", false).some((c) => c.name === "undo")).toBe(
      false,
    );
    expect(filterSlashCommands("/s", true).map((c) => c.command)).toEqual([
      "/switch",
      "/stop",
    ]);
    expect(filterSlashCommands("/switch openrouter", true)).toEqual([]);
    expect(filterSlashCommands("hello /plan", true)).toEqual([]);
  });
});

describe("roomTransport helpers & WebSocket reconnect sync", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("generates and normalizes SA-XXXXXX room codes and PeerJS IDs", () => {
    const code = generateRoomCode();
    expect(code).toMatch(/^SA-[A-Z0-9]{6}$/);
    expect(normalizeRoomCode("  sa-7k9p2m ")).toBe("SA-7K9P2M");
    expect(normalizeRoomCode("7k9p2m")).toBe("SA-7K9P2M");
    expect(roomCodeToPeerId("sa-7k9p2m")).toBe("shareagent-room-SA-7K9P2M");
    expect(normalizeWsUrl("192.168.1.25:4173")).toBe("ws://192.168.1.25:4173");
  });

  it("computes exponential backoff capped at 10s", () => {
    expect(computeBackoffMs(0)).toBe(1000);
    expect(computeBackoffMs(1)).toBe(2000);
    expect(computeBackoffMs(2)).toBe(4000);
    expect(computeBackoffMs(3)).toBe(8000);
    expect(computeBackoffMs(4)).toBe(10000);
    expect(computeBackoffMs(9)).toBe(10000);
  });

  it("requests snapshot on connect and auto-reconnects with fresh request_snapshot", async () => {
    vi.useFakeTimers();

    class FakeWebSocket {
      static readonly OPEN = 1;
      static instances: FakeWebSocket[] = [];

      readyState = FakeWebSocket.OPEN;
      sent: string[] = [];
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;

      constructor(public readonly url: string) {
        FakeWebSocket.instances.push(this);
      }

      send(payload: string): void {
        this.sent.push(payload);
      }

      close(): void {
        this.onclose?.();
      }
    }

    vi.stubGlobal("WebSocket", FakeWebSocket);

    const transport = new DirectWsGuestTransport("127.0.0.1:4173");
    const statuses: string[] = [];
    const events: string[] = [];
    transport.onStatus((s) => statuses.push(s));
    transport.onEvent((e) => events.push(e.type));

    const connectPromise = transport.connect();
    expect(FakeWebSocket.instances).toHaveLength(1);

    FakeWebSocket.instances[0].onopen?.();
    const url = await connectPromise;
    expect(url).toBe("ws://127.0.0.1:4173");
    expect(FakeWebSocket.instances[0].sent).toEqual([
      JSON.stringify({ type: "request_snapshot" }),
    ]);

    FakeWebSocket.instances[0].onmessage?.({
      data: JSON.stringify({
        type: "system_notice",
        payload: { text: "Connected", level: "info" },
      }),
    });
    expect(events).toEqual(["system_notice"]);

    // Simulate unexpected drop -> 1s backoff -> reconnect + fresh request_snapshot
    FakeWebSocket.instances[0].onclose?.();
    expect(statuses.at(-1)).toBe("reconnecting");

    vi.advanceTimersByTime(1000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    FakeWebSocket.instances[1].onopen?.();
    expect(FakeWebSocket.instances[1].sent).toEqual([
      JSON.stringify({ type: "request_snapshot" }),
    ]);

    await transport.disconnect();
  });
});

describe("sessionStore RoomEvent application", () => {
  it("streams tokens and updates message cards smoothly", () => {
    const store = useSessionStore();

    applyRoomEvent({
      type: "message_upsert",
      payload: {
        id: "m-stream-1",
        author: "agent",
        author_label: "Agent",
        content: "Hello",
        timestamp: 1000,
        slot_id: "slot-1",
        model_badge: "Guest OpenRouter · claude-3.7-sonnet",
        streaming: true,
        tool_calls: [],
        diffs: [],
        terminals: [],
        approval: null,
      },
    });

    applyRoomEvent({
      type: "stream_delta",
      payload: { message_id: "m-stream-1", delta: " world!" },
    });

    applyRoomEvent({
      type: "stream_end",
      payload: { message_id: "m-stream-1" },
    });

    const msg = store.state.snapshot.messages.find((m) => m.id === "m-stream-1");
    expect(msg?.content).toBe("Hello world!");
    expect(msg?.streaming).toBe(false);
    expect(msg?.model_badge).toBe("Guest OpenRouter · claude-3.7-sonnet");
  });
});
