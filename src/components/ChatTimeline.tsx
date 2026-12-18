import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Compass,
  Copy,
  Hammer,
  Info,
  KeyRound,
  Layers,
  Radio,
  RefreshCw,
  Search,
  User,
  Users,
  X,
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
import { formatLocalizedTime, localizeAuthorLabel, t } from "../i18n";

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

function CopyMessageButton(props: { text: string; compact?: boolean }) {
  const [copied, setCopied] = createSignal(false);
  let timer: number | undefined;

  onCleanup(() => {
    if (timer !== undefined) window.clearTimeout(timer);
  });

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(props.text);
      setCopied(true);
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failure in restricted contexts.
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={copied() ? t("common.copied") : t("common.copy")}
      title={copied() ? t("common.copied") : t("common.copy")}
      class={
        props.compact
          ? "inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-800 bg-zinc-900/90 text-zinc-400 transition-colors hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
          : "inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900/70 px-1.5 py-0.5 text-[10px] font-medium text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
      }
    >
      <Show when={copied()} fallback={<Copy class="h-3.5 w-3.5" aria-hidden="true" />}>
        <Check class="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
      </Show>
      <Show when={!props.compact}>
        <span>{copied() ? t("common.copied") : t("common.copy")}</span>
      </Show>
    </button>
  );
}

export function ImageLightbox(props: { src: string | null; onClose: () => void }) {
  createEffect(() => {
    if (!props.src) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });

  return (
    <Show when={props.src}>
      {(src) => (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => props.onClose()}
          class="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-xs"
        >
          <button
            type="button"
            onClick={() => props.onClose()}
            aria-label={t("timeline.closeImagePreview")}
            class="absolute top-4 end-4 inline-flex h-8 w-8 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900/90 text-zinc-200 hover:bg-zinc-800"
          >
            <X class="h-4 w-4" aria-hidden="true" />
          </button>
          <img
            src={src()}
            alt={t("timeline.attachmentPreview")}
            onClick={(e) => e.stopPropagation()}
            class="max-h-[90vh] max-w-[90vw] rounded-lg border border-zinc-800 bg-zinc-950 object-contain shadow-2xl"
          />
        </div>
      )}
    </Show>
  );
}

export function ChatTimeline(props: ChatTimelineProps) {
  let scrollRef: HTMLDivElement | undefined;
  let searchInputRef: HTMLInputElement | undefined;
  const [pinnedToBottom, setPinnedToBottom] = createSignal(true);
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [searchQuery, setSearchQuery] = createSignal("");
  const [searchMatchIdx, setSearchMatchIdx] = createSignal(0);
  const [lightboxSrc, setLightboxSrc] = createSignal<string | null>(null);
  const [collapsedIds, setCollapsedIds] = createSignal<Set<string>>(new Set());
  const [hoveredTurnId, setHoveredTurnId] = createSignal<string | null>(null);
  const [activeTurnId, setActiveTurnId] = createSignal<string | null>(null);
  const [scrollHint, setScrollHint] = createSignal<"up" | "down" | null>(null);
  let lastScrollTop = 0;
  let accumDelta = 0;
  let hintTimer: number | undefined;

  onCleanup(() => {
    if (hintTimer !== undefined) window.clearTimeout(hintTimer);
  });

  const userTurns = createMemo(() =>
    props.messages.filter((m) => m.author === "host" || m.author === "guest"),
  );

  const isCollapsed = (id: string) => collapsedIds().has(id);
  const toggleCollapsed = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const lastAgentMessageId = createMemo(() => {
    for (let i = props.messages.length - 1; i >= 0; i -= 1) {
      if (props.messages[i].author === "agent") return props.messages[i].id;
    }
    return null;
  });

  const matchingMessageIds = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    if (!q) return [];
    const ids: string[] = [];
    for (const m of props.messages) {
      const hit =
        m.content.toLowerCase().includes(q) ||
        m.tool_calls.some(
          (tc) =>
            tc.tool_name.toLowerCase().includes(q) ||
            tc.args_preview.toLowerCase().includes(q),
        ) ||
        m.terminals.some(
          (term) =>
            term.command.toLowerCase().includes(q) ||
            term.output.toLowerCase().includes(q),
        );
      if (hit) ids.push(m.id);
    }
    return ids;
  });

  const activeMatchId = createMemo(() => {
    const ids = matchingMessageIds();
    if (ids.length === 0) return null;
    const idx = ((searchMatchIdx() % ids.length) + ids.length) % ids.length;
    return ids[idx];
  });

  const scrollToMessage = (id: string | null) => {
    if (!id || !scrollRef) return;
    const el = scrollRef.querySelector(`[data-msg-id="${id}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const stepSearch = (delta: number) => {
    const ids = matchingMessageIds();
    if (ids.length === 0) return;
    const next = (((searchMatchIdx() + delta) % ids.length) + ids.length) % ids.length;
    setSearchMatchIdx(next);
    scrollToMessage(ids[next]);
  };

  onMount(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
        queueMicrotask(() => {
          searchInputRef?.focus();
          searchInputRef?.select();
        });
      } else if (e.key === "Escape") {
        if (lightboxSrc()) {
          setLightboxSrc(null);
        } else if (searchOpen()) {
          setSearchOpen(false);
          setSearchQuery("");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown));
  });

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
        ? t("role.host")
        : t("role.guest")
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

  const showHintTemporarily = (dir: "up" | "down") => {
    setScrollHint(dir);
    if (hintTimer !== undefined) window.clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => setScrollHint(null), 3000);
  };

  const syncActiveTurnFromScroll = () => {
    if (!scrollRef) return;
    const turns = userTurns().slice(-24);
    if (turns.length === 0) return;
    const maxScroll = scrollRef.scrollHeight - scrollRef.clientHeight;
    if (maxScroll - scrollRef.scrollTop <= 72) {
      setActiveTurnId(turns[turns.length - 1].id);
      return;
    }
    const viewProbe = scrollRef.scrollTop + scrollRef.clientHeight * 0.35;
    let currentId = turns[0].id;
    for (const turn of turns) {
      const el = scrollRef.querySelector(
        `[data-msg-id="${turn.id}"]`,
      ) as HTMLElement | null;
      if (el && el.offsetTop <= viewProbe) {
        currentId = turn.id;
      }
    }
    setActiveTurnId(currentId);
  };

  const handleScroll = () => {
    if (!scrollRef) return;
    const top = scrollRef.scrollTop;
    const maxScroll = scrollRef.scrollHeight - scrollRef.clientHeight;
    const distance = maxScroll - top;
    const delta = top - lastScrollTop;
    lastScrollTop = top;
    setPinnedToBottom(distance <= 72);
    syncActiveTurnFromScroll();

    if (delta === 0) return;
    accumDelta = (accumDelta > 0 && delta < 0) || (accumDelta < 0 && delta > 0)
      ? delta
      : accumDelta + delta;

    if (top <= 24 || distance <= 72) {
      if (distance <= 72 && accumDelta <= -48 && top > 240) {
        accumDelta = 0;
        showHintTemporarily("up");
      } else if (top <= 24 && accumDelta >= 48 && distance > 180) {
        accumDelta = 0;
        showHintTemporarily("down");
      } else if (
        (top <= 24 && scrollHint() === "up") ||
        (distance <= 72 && scrollHint() === "down")
      ) {
        setScrollHint(null);
      }
      return;
    }

    if (accumDelta <= -48 && top > 240 && top >= maxScroll * 0.5) {
      accumDelta = 0;
      showHintTemporarily("up");
    } else if (accumDelta >= 48 && distance > 180) {
      accumDelta = 0;
      showHintTemporarily("down");
    }
  };

  const scrollToTop = () => {
    if (!scrollRef) return;
    scrollRef.scrollTo({ top: 0, behavior: "smooth" });
    setScrollHint(null);
  };

  const scrollToBottom = () => {
    if (!scrollRef) return;
    scrollRef.scrollTo({ top: scrollRef.scrollHeight, behavior: "smooth" });
    setPinnedToBottom(true);
    setScrollHint(null);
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
          syncActiveTurnFromScroll();
        }
      });
    }
  });

  return (
    <div class="relative flex min-h-0 flex-1 flex-col">
      {/* In-Chat Search Bar (Ctrl/Cmd+F) */}
      <Show when={searchOpen()}>
        <div class="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950/95 px-4 py-1.5 text-xs">
          <div class="flex min-w-0 flex-1 items-center gap-2">
            <Search class="h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery()}
              onInput={(e) => {
                setSearchQuery(e.currentTarget.value);
                setSearchMatchIdx(0);
                queueMicrotask(() => scrollToMessage(matchingMessageIds()[0] ?? null));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  stepSearch(e.shiftKey ? -1 : 1);
                }
              }}
              placeholder={t("timeline.searchPlaceholder")}
              class="w-full max-w-sm rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-sky-500 focus:outline-none"
            />
            <Show when={searchQuery().trim().length > 0}>
              <span class="font-mono text-[11px] text-zinc-400">
                {matchingMessageIds().length > 0
                  ? `${((searchMatchIdx() % matchingMessageIds().length) + matchingMessageIds().length) % matchingMessageIds().length + 1} / ${matchingMessageIds().length}`
                  : "0 / 0"}
              </span>
            </Show>
          </div>
          <div class="flex items-center gap-1">
            <button
              type="button"
              disabled={matchingMessageIds().length === 0}
              onClick={() => stepSearch(-1)}
              aria-label={t("timeline.prevMatch")}
              class="inline-flex h-6 w-6 items-center justify-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-40"
            >
              <ChevronUp class="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={matchingMessageIds().length === 0}
              onClick={() => stepSearch(1)}
              aria-label={t("timeline.nextMatch")}
              class="inline-flex h-6 w-6 items-center justify-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-40"
            >
              <ChevronDown class="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchOpen(false);
                setSearchQuery("");
              }}
              aria-label={t("timeline.closeSearch")}
              class="inline-flex h-6 w-6 items-center justify-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            >
              <X class="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </Show>

      {/* Main Conversational Stream */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        class="scrollbar-main min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6"
      >
        <div class="mx-auto flex w-full max-w-4xl flex-col gap-3">
          <Show
            when={props.messages.length > 0}
            fallback={
              <div class="my-8 rounded-lg border border-zinc-800/90 bg-zinc-900/50 p-6 text-sm text-zinc-300">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-4">
                  <div>
                    <h2 class="text-base font-semibold text-zinc-100 m-0">
                      {t("timeline.emptyTitle")}
                    </h2>
                    <p class="mt-1 text-xs text-zinc-400 m-0">
                      {t("timeline.emptyDesc")}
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
                        ? t("timeline.planBadge")
                        : t("timeline.buildBadge")}
                    </span>
                  </span>
                </div>

                <div class="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={props.onOpenProviderDrawer}
                    class="flex items-start gap-3 rounded-md border border-zinc-800 bg-zinc-950/70 p-3.5 text-start hover:border-zinc-700 hover:bg-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                  >
                    <KeyRound
                      class="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
                      aria-hidden="true"
                    />
                    <div>
                      <div class="text-xs font-semibold text-zinc-100">
                        {t("timeline.step1Title")}
                      </div>
                      <div class="mt-0.5 text-xs text-zinc-400">
                        {props.providers.length > 0
                          ? t("timeline.step1Ready", {
                              count: props.providers.length,
                            })
                          : t("timeline.step1Empty")}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={props.onOpenRoomModal}
                    class="flex items-start gap-3 rounded-md border border-zinc-800 bg-zinc-950/70 p-3.5 text-start hover:border-zinc-700 hover:bg-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                  >
                    <Radio
                      class="mt-0.5 h-4 w-4 shrink-0 text-cyan-400"
                      aria-hidden="true"
                    />
                    <div>
                      <div class="text-xs font-semibold text-zinc-100">
                        {t("timeline.step2Title")}
                      </div>
                      <div class="mt-0.5 text-xs text-zinc-400">
                        {t("timeline.step2Desc")}
                      </div>
                    </div>
                  </button>
                </div>

                <Show when={props.onQuickPrompt}>
                  {(quick) => (
                    <div class="mt-4 flex flex-wrap items-center gap-2 pt-1 text-xs">
                      <span class="text-zinc-500">
                        {t("timeline.quickStart")}
                      </span>
                      <button
                        type="button"
                        onClick={() => quick()(t("timeline.quickPromptText"))}
                        class="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                      >
                        {t("timeline.quickSummarize")}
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
                          when={msg.author_label.trim().toLowerCase() === "quick run"}
                          fallback={
                            <Show
                              when={isFailoverOrWarningNotice(msg.content)}
                              fallback={
                                <Info
                                  class="mt-0.5 h-4 w-4 shrink-0 text-cyan-400"
                                  aria-hidden="true"
                                />
                              }
                            >
                              <AlertTriangle
                                class="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                                aria-hidden="true"
                              />
                            </Show>
                          }
                        >
                          <Zap
                            class="mt-0.5 h-4 w-4 shrink-0 text-cyan-400"
                            aria-hidden="true"
                          />
                        </Show>
                        <div class="min-w-0 flex-1 leading-relaxed whitespace-pre-wrap break-words">
                          <bdi dir="auto" class="me-1.5 font-semibold">
                            {localizeAuthorLabel("system", msg.author_label)}:
                          </bdi>
                          <bdi dir="auto">{msg.content}</bdi>
                        </div>
                        <span class="shrink-0 font-mono text-[10px] opacity-70">
                          {formatLocalizedTime(msg.timestamp)}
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
                    data-msg-id={msg.id}
                    class={`rounded-lg border px-4 py-3 ${
                      msg.author === "host"
                        ? "border-indigo-500/25 bg-zinc-900/75"
                        : msg.author === "guest"
                          ? "border-cyan-500/25 bg-zinc-900/75"
                          : "border-zinc-800 border-s-2 border-s-violet-500/50 bg-zinc-900/45"
                    } ${activeMatchId() === msg.id ? "ring-1 ring-sky-400/75" : ""}`}
                  >
                    {/* Author & Model Attribution Header */}
                    <div
                      class={`flex flex-wrap items-center justify-between gap-2 ${
                        msg.author === "agent" && isCollapsed(msg.id)
                          ? "mb-0"
                          : "mb-2"
                      }`}
                    >
                      <div class="flex flex-wrap items-center gap-2">
                        {/* Author Role Badge */}
                        <Show when={msg.author === "host"}>
                          <span class="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-xs font-semibold text-indigo-300">
                            <User class="h-3 w-3" aria-hidden="true" />
                            <span>{localizeAuthorLabel("host", msg.author_label)}</span>
                          </span>
                        </Show>

                        <Show when={msg.author === "guest"}>
                          <span class="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-xs font-semibold text-cyan-300">
                            <Users class="h-3 w-3" aria-hidden="true" />
                            <span>{localizeAuthorLabel("guest", msg.author_label)}</span>
                          </span>
                        </Show>

                        <Show when={msg.author === "agent"}>
                          <span class="inline-flex items-center gap-1 rounded border border-violet-500/40 bg-violet-500/15 px-2 py-0.5 text-xs font-semibold text-violet-300">
                            <Bot class="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{localizeAuthorLabel("agent", msg.author_label)}</span>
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
                              <span>{t("timeline.streaming")}</span>
                            </span>
                          </Show>
                        </Show>
                      </div>

                      <div class="flex items-center gap-2">
                        <span class="font-mono text-[11px] text-zinc-500">
                          {formatLocalizedTime(msg.timestamp)}
                        </span>
                        <Show when={msg.author === "agent"}>
                          <button
                            type="button"
                            onClick={() => toggleCollapsed(msg.id)}
                            aria-expanded={!isCollapsed(msg.id)}
                            aria-label={
                              isCollapsed(msg.id)
                                ? t("timeline.expandResponse")
                                : t("timeline.collapseResponse")
                            }
                            title={
                              isCollapsed(msg.id)
                                ? t("timeline.expandResponse")
                                : t("timeline.collapseResponse")
                            }
                            class="inline-flex h-6 w-6 items-center justify-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                          >
                            <Show
                              when={isCollapsed(msg.id)}
                              fallback={<ChevronDown class="h-3.5 w-3.5" aria-hidden="true" />}
                            >
                              <ChevronRight
                                class="h-3.5 w-3.5 rtl:rotate-180"
                                aria-hidden="true"
                              />
                            </Show>
                          </button>
                        </Show>
                      </div>
                    </div>

                    <Show when={!(msg.author === "agent" && isCollapsed(msg.id))}>
                    <div
                      class={
                        msg.author === "agent" &&
                        !msg.streaming &&
                        (msg.content ||
                          (msg.id === lastAgentMessageId() && !props.turn.busy))
                          ? "flex items-stretch gap-3"
                          : ""
                      }
                    >
                      <div class="min-w-0 flex-1">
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
                              <div
                                dir="auto"
                                class="text-sm leading-relaxed text-zinc-100 whitespace-pre-wrap break-words"
                              >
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
                                    <button
                                      type="button"
                                      onClick={() => setLightboxSrc(src)}
                                      class="block overflow-hidden rounded-md border border-zinc-700/80 bg-zinc-950 transition-colors hover:border-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                                    >
                                      <img
                                        src={src}
                                        alt={t("timeline.attachedScreenshot", {
                                          index: idx() + 1,
                                          author:
                                            msg.author_label || msg.author,
                                        })}
                                        class="max-h-48 max-w-xs object-contain"
                                      />
                                    </button>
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

                        <Show
                          when={msg.tool_calls.length > 2}
                          fallback={
                            <For each={msg.tool_calls}>
                              {(tc) => <ToolCallInlineCard card={tc} />}
                            </For>
                          }
                        >
                          <details class="group rounded-md border border-zinc-800/80 bg-zinc-950/50">
                            <summary class="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-xs text-zinc-400 select-none hover:bg-zinc-900/70 hover:text-zinc-200">
                              <ChevronRight
                                class="h-3.5 w-3.5 shrink-0 transition-transform rtl:rotate-180 group-open:rotate-90 group-open:rtl:rotate-90"
                                aria-hidden="true"
                              />
                              <span>
                                {t("timeline.earlierToolCalls", {
                                  count: msg.tool_calls.length - 1,
                                })}
                              </span>
                            </summary>
                            <div class="space-y-1.5 border-t border-zinc-800/70 p-2">
                              <For each={msg.tool_calls.slice(0, -1)}>
                                {(tc) => <ToolCallInlineCard card={tc} />}
                              </For>
                            </div>
                          </details>
                          <ToolCallInlineCard
                            card={msg.tool_calls[msg.tool_calls.length - 1]}
                          />
                        </Show>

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
                      </div>

                      {/* Dedicated Sticky Action Rail (never overlaps message text) */}
                      <Show
                        when={
                          msg.author === "agent" &&
                          !msg.streaming &&
                          (msg.content ||
                            (msg.id === lastAgentMessageId() && !props.turn.busy))
                        }
                      >
                        <div class="shrink-0">
                          <div class="sticky top-2 flex flex-col gap-1.5">
                            <Show when={msg.content}>
                              <CopyMessageButton text={msg.content} compact />
                            </Show>
                            <Show
                              when={
                                msg.id === lastAgentMessageId() &&
                                !props.turn.busy
                              }
                            >
                              <button
                                type="button"
                                aria-label={t("timeline.retryLastStep")}
                                title={t("timeline.retryLastStep")}
                                onClick={() => void props.onRetryLastStep()}
                                class="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-800 bg-zinc-900/90 text-zinc-400 transition-colors hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                              >
                                <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </Show>
                          </div>
                        </div>
                      </Show>
                    </div>
                    </Show>
                  </article>
                </Show>
              )}
            </For>
          </Show>
        </div>
      </div>

      {/* Multi-User Turn Minimap Dots Rail */}
      <Show when={userTurns().length >= 2}>
        <nav
          aria-label={t("timeline.turnsNav")}
          onMouseLeave={() => setHoveredTurnId(null)}
          class="absolute start-2 top-1/2 z-20 hidden -translate-y-1/2 flex-col items-center gap-1.5 rounded-full border border-zinc-800/70 bg-zinc-950/75 px-1 py-2 backdrop-blur-xs sm:flex"
        >
          <For each={userTurns().slice(-24)}>
            {(turn) => {
              const isHost = () => turn.author === "host";
              const isFocused = () =>
                hoveredTurnId() === turn.id || activeTurnId() === turn.id;
              return (
                <button
                  type="button"
                  onMouseEnter={() => setHoveredTurnId(turn.id)}
                  onFocus={() => setHoveredTurnId(turn.id)}
                  onClick={() => {
                    setActiveTurnId(turn.id);
                    scrollToMessage(turn.id);
                  }}
                  aria-label={`${localizeAuthorLabel(
                    isHost() ? "host" : "guest",
                    turn.author_label,
                  )}: ${turn.content.slice(0, 40)}`}
                  class={`w-1.5 rounded-full transition-all ${
                    isFocused() ? "h-3.5" : "h-1.5"
                  } ${
                    isHost()
                      ? isFocused()
                        ? "bg-indigo-400"
                        : "bg-indigo-400/45 hover:bg-indigo-400/80"
                      : isFocused()
                        ? "bg-cyan-400"
                        : "bg-cyan-400/45 hover:bg-cyan-400/80"
                  }`}
                />
              );
            }}
          </For>

          <Show when={hoveredTurnId() !== null}>
            <div class="absolute start-full top-1/2 -translate-y-1/2 ps-2">
              <div class="max-h-72 w-80 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-950/95 p-1.5 shadow-2xl backdrop-blur-md">
              <div class="flex flex-col gap-0.5">
                <For each={userTurns().slice(-24)}>
                  {(turn) => {
                    const isHost = () => turn.author === "host";
                    const isCurrent = () => hoveredTurnId() === turn.id;
                    return (
                      <button
                        type="button"
                        onMouseEnter={() => setHoveredTurnId(turn.id)}
                        onClick={() => {
                          setActiveTurnId(turn.id);
                          scrollToMessage(turn.id);
                          setHoveredTurnId(null);
                        }}
                        class={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-xs transition-colors ${
                          isCurrent()
                            ? "bg-zinc-800/90 text-zinc-50"
                            : "text-zinc-300 hover:bg-zinc-900"
                        }`}
                      >
                        <span class="shrink-0 font-mono text-[10px] text-zinc-500">
                          {formatLocalizedTime(turn.timestamp)}
                        </span>
                        <span
                          class={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            isHost()
                              ? "bg-indigo-500/20 text-indigo-300"
                              : "bg-cyan-500/20 text-cyan-300"
                          }`}
                        >
                          {localizeAuthorLabel(
                            isHost() ? "host" : "guest",
                            turn.author_label,
                          )}
                        </span>
                        <span dir="auto" class="min-w-0 flex-1 truncate">
                          {turn.content ||
                            (turn.attachments?.length
                              ? t("timeline.imageCount", {
                                  count: turn.attachments.length,
                                })
                              : "...")}
                        </span>
                      </button>
                    );
                  }}
                </For>
              </div>
              </div>
            </div>
          </Show>
        </nav>
      </Show>

      {/* Directional Floating Jump-to-Top / Jump-to-Latest Buttons */}
      <Show when={scrollHint() === "up"}>
        <div class="pointer-events-none absolute end-6 bottom-20 z-10 flex justify-end">
          <button
            type="button"
            onClick={scrollToTop}
            class="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900/95 px-3 py-1.5 text-xs font-medium text-zinc-100 shadow-lg hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <ArrowUp class="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
            <span>{t("timeline.jumpToTop")}</span>
          </button>
        </div>
      </Show>

      <Show when={scrollHint() === "down" && !pinnedToBottom()}>
        <div class="pointer-events-none absolute end-6 bottom-20 z-10 flex justify-end">
          <button
            type="button"
            onClick={scrollToBottom}
            class="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900/95 px-3 py-1.5 text-xs font-medium text-zinc-100 shadow-lg hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <ArrowDown class="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>{t("timeline.jumpToLatest")}</span>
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
                {props.turn.loop_paused_reason || t("timeline.pausedFallback")}
              </span>
            </div>
            <button
              type="button"
              onClick={() => props.onRetryLastStep()}
              class="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-amber-400/50 bg-amber-500/20 px-3 py-1 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
            >
              <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t("timeline.retryLastStep")}</span>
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
              <span>
                {t("timeline.turnQueue", { count: props.queue.length })}
              </span>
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
                          ? t("timeline.imageCount", {
                              count: item.attachments.length,
                            })
                          : "")}
                    </span>
                  </span>
                )}
              </For>
            </div>
          </div>
        </div>
      </Show>

      {/* Image Attachment Lightbox */}
      <ImageLightbox src={lightboxSrc()} onClose={() => setLightboxSrc(null)} />
    </div>
  );
}
