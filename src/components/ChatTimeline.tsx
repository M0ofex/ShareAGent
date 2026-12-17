import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  AlertTriangle,
  ArrowDown,
  Bot,
  Clock,
  Compass,
  Hammer,
  Info,
  KeyRound,
  Layers,
  Radio,
  RefreshCw,
  User,
  Users,
  Zap,
} from "lucide-solid";
import type {
  AgentMode,
  ChatMessage,
  PeerRole,
  ProviderSlotView,
  QueuedPrompt,
  TurnState,
} from "../types";
import {
  HostApprovalInlineCard,
  TerminalStreamInlineCard,
  ToolCallInlineCard,
  UnifiedDiffInlineCard,
} from "./InlineCards";
import { MessageContent } from "./MessageContent";

export interface ChatTimelineProps {
  role: PeerRole;
  mode: AgentMode;
  workspaceRoot: string | null;
  messages: ChatMessage[];
  queue: QueuedPrompt[];
  turn: TurnState;
  providers: ProviderSlotView[];
  onRetryLastStep: () => void | Promise<void>;
  onResolveApproval: (approvalId: string, approved: boolean) => void | Promise<void>;
  onOpenProviderDrawer: () => void;
  onOpenRoomModal: () => void;
  onQuickPrompt?: (text: string) => void;
}

function formatTime(ts: number): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function isFailoverOrWarningNotice(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("429") ||
    lower.includes("rate limit") ||
    lower.includes("failover") ||
    lower.includes("failing over") ||
    lower.includes("quota") ||
    lower.includes("loop") ||
    lower.includes("paused") ||
    lower.includes("cooldown") ||
    lower.includes("error") ||
    lower.includes("failed")
  );
}

export function ChatTimeline(props: ChatTimelineProps) {
  let scrollRef: HTMLDivElement | undefined;
  const [pinnedToBottom, setPinnedToBottom] = createSignal(true);

  const slotById = createMemo(() => {
    const map = new Map<string, ProviderSlotView>();
    for (const s of props.providers) {
      map.set(s.id, s);
    }
    return map;
  });

  const resolveAgentModelLabel = (msg: ChatMessage) => {
    const slot = msg.slot_id ? slotById().get(msg.slot_id) : undefined;
    const ownerPrefix = slot
      ? slot.owner === "host"
        ? "Host"
        : "Guest"
      : null;

    if (msg.model_badge) {
      if (
        ownerPrefix &&
        !msg.model_badge.toLowerCase().startsWith(ownerPrefix.toLowerCase())
      ) {
        return {
          owner: slot?.owner ?? null,
          text: `${ownerPrefix} · ${msg.model_badge}`,
        };
      }
      return {
        owner: slot?.owner ?? null,
        text: msg.model_badge,
      };
    }

    if (slot) {
      return {
        owner: slot.owner,
        text: `${ownerPrefix} ${slot.label} · ${slot.model}`,
      };
    }

    return null;
  };

  const handleScroll = () => {
    if (!scrollRef) return;
    const distance =
      scrollRef.scrollHeight - scrollRef.scrollTop - scrollRef.clientHeight;
    setPinnedToBottom(distance <= 72);
  };

  const scrollToBottom = () => {
    if (!scrollRef) return;
    scrollRef.scrollTop = scrollRef.scrollHeight;
    setPinnedToBottom(true);
  };

  // Reactive fingerprint that updates on new messages, StreamDelta chunks, tool calls, diffs, and terminal output
  const streamFingerprint = createMemo(() => {
    const count = props.messages.length;
    if (count === 0) return "0";
    const last = props.messages[count - 1];
    const lastTermLen =
      last.terminals.length > 0
        ? last.terminals[last.terminals.length - 1].output.length
        : 0;
    return `${count}:${last.id}:${last.content.length}:${last.streaming}:${last.tool_calls.length}:${last.diffs.length}:${last.terminals.length}:${lastTermLen}:${last.approval?.resolved}`;
  });

  createEffect(() => {
    // Track streamFingerprint so auto-scroll runs on every StreamDelta while user is pinned near bottom
    void streamFingerprint();
    if (pinnedToBottom() && scrollRef) {
      queueMicrotask(() => {
        if (scrollRef && pinnedToBottom()) {
          scrollRef.scrollTop = scrollRef.scrollHeight;
        }
      });
    }
  });

  return (
    <div class="relative flex min-h-0 flex-1 flex-col">
      {/* Main Conversational Stream */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        class="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6"
      >
        <div class="mx-auto flex w-full max-w-4xl flex-col gap-3">
          <Show
            when={props.messages.length > 0}
            fallback={
              <div class="my-8 rounded-lg border border-zinc-800/90 bg-zinc-900/50 p-6 text-sm text-zinc-300">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-4">
                  <div>
                    <h2 class="text-base font-semibold text-zinc-100 m-0">
                      Collaborative AI Coding Room
                    </h2>
                    <p class="mt-1 text-xs text-zinc-400 m-0">
                      Host and Guest share one live agent conversation, pool API
                      keys with automatic 429 failover, and inspect every diff
                      together.
                    </p>
                  </div>
                  <span
                    class={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                      props.mode === "plan"
                        ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                        : "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                    }`}
                  >
                    <Show
                      when={props.mode === "plan"}
                      fallback={
                        <Hammer class="h-3.5 w-3.5" aria-hidden="true" />
                      }
                    >
                      <Compass class="h-3.5 w-3.5" aria-hidden="true" />
                    </Show>
                    <span>
                      {props.mode === "plan"
                        ? "Plan Mode (Read-Only)"
                        : "Build Mode (Tools Active)"}
                    </span>
                  </span>
                </div>

                <div class="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={props.onOpenProviderDrawer}
                    class="flex items-start gap-3 rounded-md border border-zinc-800 bg-zinc-950/70 p-3.5 text-left hover:border-zinc-700 hover:bg-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                  >
                    <KeyRound
                      class="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
                      aria-hidden="true"
                    />
                    <div>
                      <div class="text-xs font-semibold text-zinc-100">
                        1. Configure Provider Key Pool
                      </div>
                      <div class="mt-0.5 text-xs text-zinc-400">
                        {props.providers.length > 0
                          ? `${props.providers.length} slot(s) ready in session memory.`
                          : "Add Host or Guest OpenRouter / OpenAI-compatible API keys."}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={props.onOpenRoomModal}
                    class="flex items-start gap-3 rounded-md border border-zinc-800 bg-zinc-950/70 p-3.5 text-left hover:border-zinc-700 hover:bg-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                  >
                    <Radio
                      class="mt-0.5 h-4 w-4 shrink-0 text-cyan-400"
                      aria-hidden="true"
                    />
                    <div>
                      <div class="text-xs font-semibold text-zinc-100">
                        2. Host or Join a Shared Room
                      </div>
                      <div class="mt-0.5 text-xs text-zinc-400">
                        Share a 1-click Room Code (SA-XXXXXX) or Direct
                        WebSocket LAN URL.
                      </div>
                    </div>
                  </button>
                </div>

                <Show when={props.onQuickPrompt}>
                  {(quick) => (
                    <div class="mt-4 flex flex-wrap items-center gap-2 pt-1 text-xs">
                      <span class="text-zinc-500">Quick start:</span>
                      <button
                        type="button"
                        onClick={() =>
                          quick()(
                            "Inspect the project structure and summarize the architecture before making changes.",
                          )
                        }
                        class="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                      >
                        Summarize project structure
                      </button>
                      <button
                        type="button"
                        onClick={() => quick()("/plan")}
                        class="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 font-mono text-amber-300 hover:border-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                      >
                        /plan
                      </button>
                      <button
                        type="button"
                        onClick={() => quick()("/build")}
                        class="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 font-mono text-emerald-300 hover:border-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                      >
                        /build
                      </button>
                    </div>
                  )}
                </Show>
              </div>
            }
          >
            <For each={props.messages}>
              {(msg) => (
                <Show
                  when={msg.author !== "system"}
                  fallback={
                    /* System Notice Banner (429 Failover Handoff, Auto-Compaction, Loop-Guard, Peer Join/Reconnect, Quick Run) */
                    <div
                      role="status"
                      class={`rounded-md border px-3.5 py-2.5 text-xs ${
                        isFailoverOrWarningNotice(msg.content)
                          ? "border-amber-500/40 bg-amber-950/30 text-amber-100"
                          : "border-cyan-500/35 bg-cyan-950/25 text-cyan-100"
                      }`}
                    >
                      <div class="flex items-start gap-2.5">
                        <Show
                          when={isFailoverOrWarningNotice(msg.content)}
                          fallback={
                            <Info
                              class="mt-0.5 h-4 w-4 shrink-0 text-cyan-400"
                              aria-hidden="true"
                            />
                          }
                        >
                          <Zap
                            class="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                            aria-hidden="true"
                          />
                        </Show>
                        <div class="min-w-0 flex-1 leading-relaxed whitespace-pre-wrap break-words">
                          <span class="mr-1.5 font-semibold">
                            {msg.author_label || "System"}:
                          </span>
                          <span>{msg.content}</span>
                        </div>
                        <span class="shrink-0 font-mono text-[10px] opacity-70">
                          {formatTime(msg.timestamp)}
                        </span>
                      </div>
                      <Show when={msg.terminals.length > 0}>
                        <div class="mt-2 space-y-2">
                          <For each={msg.terminals}>
                            {(term) => <TerminalStreamInlineCard terminal={term} />}
                          </For>
                        </div>
                      </Show>
                    </div>
                  }
                >
                  {/* Host, Guest, or Agent Conversational Message Card */}
                  <article
                    class={`rounded-lg border px-4 py-3 ${
                      msg.author === "host"
                        ? "border-indigo-500/25 bg-zinc-900/75"
                        : msg.author === "guest"
                          ? "border-cyan-500/25 bg-zinc-900/75"
                          : "border-zinc-800 bg-zinc-900/40"
                    }`}
                  >
                    {/* Author & Model Attribution Header */}
                    <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div class="flex flex-wrap items-center gap-2">
                        {/* Author Role Badge */}
                        <Show when={msg.author === "host"}>
                          <span class="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-xs font-semibold text-indigo-300">
                            <User class="h-3 w-3" aria-hidden="true" />
                            <span>{msg.author_label || "Host"}</span>
                          </span>
                        </Show>

                        <Show when={msg.author === "guest"}>
                          <span class="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-xs font-semibold text-cyan-300">
                            <Users class="h-3 w-3" aria-hidden="true" />
                            <span>{msg.author_label || "Guest"}</span>
                          </span>
                        </Show>

                        <Show when={msg.author === "agent"}>
                          <span class="inline-flex items-center gap-1 rounded border border-violet-500/40 bg-violet-500/15 px-2 py-0.5 text-xs font-semibold text-violet-300">
                            <Bot class="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{msg.author_label || "Agent"}</span>
                          </span>

                          {/* Explicit Active Model & Slot Owner Badge */}
                          <Show when={resolveAgentModelLabel(msg)}>
                            {(badge) => (
                              <span
                                class={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${
                                  badge().owner === "guest"
                                    ? "border-cyan-500/35 bg-zinc-950 text-cyan-300"
                                    : "border-emerald-500/35 bg-zinc-950 text-emerald-300"
                                }`}
                              >
                                <KeyRound
                                  class="h-2.5 w-2.5 shrink-0 opacity-80"
                                  aria-hidden="true"
                                />
                                <span>{badge().text}</span>
                              </span>
                            )}
                          </Show>

                          <Show when={msg.streaming}>
                            <span class="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                              <span
                                class="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse"
                                aria-hidden="true"
                              />
                              <span>streaming</span>
                            </span>
                          </Show>
                        </Show>
                      </div>

                      <span class="font-mono text-[11px] text-zinc-500">
                        {formatTime(msg.timestamp)}
                      </span>
                    </div>

                    {/* Message Body, Attachments + Streaming Cursor */}
                    <Show
                      when={
                        msg.content ||
                        msg.streaming ||
                        (msg.attachments && msg.attachments.length > 0)
                      }
                    >
                      <Show
                        when={msg.author === "agent"}
                        fallback={
                          <div class="space-y-2">
                            <Show when={msg.content}>
                              <div class="text-sm leading-relaxed text-zinc-100 whitespace-pre-wrap break-words">
                                {msg.content}
                              </div>
                            </Show>
                            <Show
                              when={
                                msg.attachments && msg.attachments.length > 0
                              }
                            >
                              <div class="flex flex-wrap gap-2 pt-0.5">
                                <For
                                  each={(msg.attachments ?? []).filter((u) =>
                                    u.startsWith("data:image/"),
                                  )}
                                >
                                  {(src, idx) => (
                                    <a
                                      href={src}
                                      target="_blank"
                                      rel="noreferrer"
                                      class="block overflow-hidden rounded-md border border-zinc-700/80 bg-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                                    >
                                      <img
                                        src={src}
                                        alt={`Attached screenshot ${idx() + 1} from ${msg.author_label || msg.author}`}
                                        class="max-h-48 max-w-xs object-contain"
                                      />
                                    </a>
                                  )}
                                </For>
                              </div>
                            </Show>
                          </div>
                        }
                      >
                        <div class="text-sm leading-relaxed text-zinc-100 break-words">
                          <Show when={msg.content}>
                            <MessageContent content={msg.content} />
                          </Show>
                          <Show when={msg.streaming}>
                            <span
                              class="mt-1 inline-block h-4 w-2 rounded-xs bg-emerald-400 animate-pulse"
                              aria-hidden="true"
                            />
                          </Show>
                        </div>
                      </Show>
                    </Show>

                    {/* Collapsible Inline Tool Calls, Diffs, Terminals & Host Approval Cards */}
                    <Show
                      when={
                        msg.tool_calls.length > 0 ||
                        msg.diffs.length > 0 ||
                        msg.terminals.length > 0 ||
                        msg.approval !== null
                      }
                    >
                      <div class="mt-3 flex flex-col gap-2">
                        <Show when={msg.approval}>
                          {(approval) => (
                            <HostApprovalInlineCard
                              approval={approval()}
                              isHost={props.role === "host"}
                              onResolve={(id, approved) =>
                                props.onResolveApproval(id, approved)
                              }
                            />
                          )}
                        </Show>

                        <For each={msg.tool_calls}>
                          {(tc) => <ToolCallInlineCard card={tc} />}
                        </For>

                        <For each={msg.diffs}>
                          {(diff) => <UnifiedDiffInlineCard diff={diff} />}
                        </For>

                        <For each={msg.terminals}>
                          {(term) => (
                            <TerminalStreamInlineCard terminal={term} />
                          )}
                        </For>
                      </div>
                    </Show>
                  </article>
                </Show>
              )}
            </For>
          </Show>
        </div>
      </div>

      {/* Floating Jump-to-Latest Button when user scrolled up */}
      <Show when={!pinnedToBottom()}>
        <div class="pointer-events-none absolute right-6 bottom-20 z-10 flex justify-end">
          <button
            type="button"
            onClick={scrollToBottom}
            class="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900/95 px-3 py-1.5 text-xs font-medium text-zinc-100 shadow-lg hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <ArrowDown class="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>Jump to latest</span>
          </button>
        </div>
      </Show>

      {/* Recovery Bar: Loop-Guard Pause or Retry Available */}
      <Show
        when={
          props.turn.retry_available || Boolean(props.turn.loop_paused_reason)
        }
      >
        <div
          role="status"
          aria-live="polite"
          class="border-t border-amber-500/40 bg-amber-950/35 px-4 py-2"
        >
          <div class="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2 text-amber-200">
              <AlertTriangle
                class="h-4 w-4 shrink-0 text-amber-400"
                aria-hidden="true"
              />
              <span>
                {props.turn.loop_paused_reason ||
                  "Last turn paused or encountered an error. You can retry the step safely."}
              </span>
            </div>
            <button
              type="button"
              onClick={() => props.onRetryLastStep()}
              class="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-amber-400/50 bg-amber-500/20 px-3 py-1 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
            >
              <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry Last Step</span>
            </button>
          </div>
        </div>
      </Show>

      {/* Queued Prompts Pill Bar (Turn Lock Queue) */}
      <Show when={props.queue.length > 0}>
        <div class="border-t border-zinc-800 bg-zinc-900/85 px-4 py-2">
          <div class="mx-auto flex w-full max-w-4xl flex-wrap items-center gap-2 text-xs">
            <span class="inline-flex items-center gap-1.5 font-medium text-zinc-300">
              <Layers
                class="h-3.5 w-3.5 text-indigo-400"
                aria-hidden="true"
              />
              <span>Turn Queue ({props.queue.length}):</span>
            </span>
            <div class="flex flex-1 flex-wrap items-center gap-1.5 overflow-hidden">
              <For each={props.queue}>
                {(item, idx) => (
                  <span class="inline-flex max-w-64 items-center gap-1.5 rounded-md border border-zinc-700/80 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-200">
                    <Clock
                      class="h-2.5 w-2.5 shrink-0 text-zinc-400"
                      aria-hidden="true"
                    />
                    <span class="font-mono text-[10px] text-zinc-400">
                      #{idx() + 1}
                    </span>
                    <span
                      class={
                        item.author === "host"
                          ? "font-semibold text-indigo-300"
                          : "font-semibold text-cyan-300"
                      }
                    >
                      {item.author_label}:
                    </span>
                    <span class="truncate text-zinc-300">
                      {item.content ||
                        (item.attachments?.length
                          ? `[${item.attachments.length} image(s)]`
                          : "")}
                    </span>
                  </span>
                )}
              </For>
            </div>
          </div>
        </div>
      </Show>
    </div>
  );
}
