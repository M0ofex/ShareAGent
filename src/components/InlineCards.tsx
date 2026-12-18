import { For, Show } from "solid-js";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileCode2,
  FilePenLine,
  Loader2,
  ShieldAlert,
  Terminal,
  Wrench,
  X,
  XCircle,
} from "lucide-solid";
import type {
  ApprovalRequest,
  ChangeSource,
  DiffCard,
  TerminalCard,
  ToolCallCard,
} from "../types";
import { t } from "../i18n";

export function ChangeSourceBadge(props: { source: ChangeSource }) {
  const meta = () => {
    switch (props.source) {
      case "agent_prompt":
        return {
          label: t("cards.sourceAgent"),
          cls: "bg-violet-500/15 text-violet-300 border-violet-500/30",
          icon: "agent" as const,
        };
      case "auto_verify_fix":
        return {
          label: t("cards.sourceVerify"),
          cls: "bg-amber-500/15 text-amber-300 border-amber-500/30",
          icon: "verify" as const,
        };
      case "external_manual_edit":
        return {
          label: t("cards.sourceManual"),
          cls: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
          icon: "manual" as const,
        };
    }
  };

  return (
    <span
      class={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium border ${meta().cls}`}
    >
      <Show when={meta().icon === "agent"}>
        <Bot class="h-3 w-3 shrink-0" aria-hidden="true" />
      </Show>
      <Show when={meta().icon === "verify"}>
        <Wrench class="h-3 w-3 shrink-0" aria-hidden="true" />
      </Show>
      <Show when={meta().icon === "manual"}>
        <FilePenLine class="h-3 w-3 shrink-0" aria-hidden="true" />
      </Show>
      <span>{meta().label}</span>
    </span>
  );
}

function statusPillMeta(status: string) {
  const normalized = status.toLowerCase();
  if (
    normalized === "running" ||
    normalized === "in_progress" ||
    normalized === "pending" ||
    normalized === "streaming"
  ) {
    return {
      cls: "bg-sky-500/15 text-sky-300 border-sky-500/30",
      running: true,
      failed: false,
    };
  }
  if (
    normalized === "error" ||
    normalized === "failed" ||
    normalized === "rejected" ||
    normalized === "aborted"
  ) {
    return {
      cls: "bg-rose-500/15 text-rose-300 border-rose-500/30",
      running: false,
      failed: true,
    };
  }
  return {
    cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    running: false,
    failed: false,
  };
}

export function ToolCallInlineCard(props: { card: ToolCallCard }) {
  const pill = () => statusPillMeta(props.card.status);

  return (
    <details class="group rounded-md border border-zinc-800 bg-zinc-900/70 text-xs overflow-hidden">
      <summary class="flex cursor-pointer list-none items-center gap-2 px-3 py-2 select-none hover:bg-zinc-800/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-400">
        <ChevronRight
          class="h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform rtl:rotate-180 group-open:rotate-90 group-open:rtl:rotate-90"
          aria-hidden="true"
        />
        <Wrench class="h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
        <code class="font-mono font-semibold text-zinc-200">
          {props.card.tool_name}
        </code>
        <Show when={props.card.args_preview}>
          <span class="min-w-0 flex-1 truncate font-mono text-zinc-400">
            {props.card.args_preview}
          </span>
        </Show>
        <Show when={!props.card.args_preview}>
          <span class="flex-1" />
        </Show>
        <Show when={props.card.sensitive_warning}>
          <span class="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-300">
            <AlertTriangle class="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{t("cards.sensitiveFile")}</span>
          </span>
        </Show>
        <span
          class={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium ${pill().cls}`}
        >
          <Show when={pill().running}>
            <Loader2 class="h-3 w-3 animate-spin" aria-hidden="true" />
          </Show>
          <Show when={!pill().running && pill().failed}>
            <XCircle class="h-3 w-3" aria-hidden="true" />
          </Show>
          <Show when={!pill().running && !pill().failed}>
            <CheckCircle2 class="h-3 w-3" aria-hidden="true" />
          </Show>
          <span>{props.card.status}</span>
        </span>
      </summary>

      <div class="border-t border-zinc-800 bg-zinc-950/80 px-3 py-2.5 space-y-2">
        <Show when={props.card.sensitive_warning}>
          <div class="flex items-start gap-2 rounded border border-amber-500/30 bg-amber-950/40 px-2.5 py-1.5 text-amber-200">
            <AlertTriangle
              class="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400"
              aria-hidden="true"
            />
            <span>{props.card.sensitive_warning}</span>
          </div>
        </Show>

        <Show when={props.card.args_preview}>
          <div>
            <div class="mb-1 text-[11px] font-medium text-zinc-400">
              {t("cards.arguments")}
            </div>
            <pre class="max-h-36 overflow-auto rounded border border-zinc-800/80 bg-zinc-900/80 p-2 font-mono text-[11px] text-zinc-300 whitespace-pre-wrap break-all">
              {props.card.args_preview}
            </pre>
          </div>
        </Show>

        <Show
          when={props.card.result_preview}
          fallback={
            <div class="text-zinc-500 italic">{t("cards.waitingOutput")}</div>
          }
        >
          <div>
            <div class="mb-1 text-[11px] font-medium text-zinc-400">
              {t("cards.output")}
            </div>
            <pre class="max-h-56 overflow-auto rounded border border-zinc-800/80 bg-zinc-900/80 p-2 font-mono text-[11px] text-zinc-200 whitespace-pre-wrap break-words">
              {props.card.result_preview}
            </pre>
          </div>
        </Show>
      </div>
    </details>
  );
}

function diffLineClass(line: string): string {
  if (line.startsWith("+++") || line.startsWith("---")) {
    return "text-zinc-400 bg-zinc-900/60";
  }
  if (line.startsWith("@@")) {
    return "text-sky-300 bg-sky-950/40";
  }
  if (line.startsWith("+")) {
    return "text-emerald-300 bg-emerald-950/45";
  }
  if (line.startsWith("-")) {
    return "text-rose-300 bg-rose-950/45";
  }
  return "text-zinc-300";
}

export function UnifiedDiffInlineCard(props: {
  diff: DiffCard;
  defaultOpen?: boolean;
}) {
  const lines = () =>
    props.diff.unified_diff ? props.diff.unified_diff.split("\n") : [];

  return (
    <details
      open={props.defaultOpen}
      class="group rounded-md border border-zinc-800 bg-zinc-900/70 text-xs overflow-hidden"
    >
      <summary class="flex cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2 select-none hover:bg-zinc-800/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-400">
        <ChevronRight
          class="h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform rtl:rotate-180 group-open:rotate-90 group-open:rtl:rotate-90"
          aria-hidden="true"
        />
        <FileCode2
          class="h-3.5 w-3.5 shrink-0 text-zinc-400"
          aria-hidden="true"
        />
        <code class="min-w-0 flex-1 truncate font-mono font-medium text-zinc-100">
          {props.diff.file_path}
        </code>
        <ChangeSourceBadge source={props.diff.source} />
        <span class="inline-flex items-center gap-1.5 font-mono text-[11px]">
          <span class="text-emerald-400 font-semibold">
            +{props.diff.additions}
          </span>
          <span class="text-zinc-600">/</span>
          <span class="text-rose-400 font-semibold">
            -{props.diff.deletions}
          </span>
        </span>
      </summary>

      <div class="border-t border-zinc-800 bg-zinc-950 max-h-80 overflow-auto">
        <Show
          when={lines().length > 0}
          fallback={
            <div class="px-3 py-2 text-zinc-500 italic">
              {t("cards.noDiffLines")}
            </div>
          }
        >
          <pre class="font-mono text-[11px] leading-5 m-0 py-1">
            <For each={lines()}>
              {(line) => (
                <div class={`px-3 whitespace-pre ${diffLineClass(line)}`}>
                  {line || " "}
                </div>
              )}
            </For>
          </pre>
        </Show>
      </div>
    </details>
  );
}

export function TerminalStreamInlineCard(props: {
  terminal: TerminalCard;
  defaultOpen?: boolean;
}) {
  const isRunning = () =>
    props.terminal.exit_code === null &&
    props.terminal.status.toLowerCase() === "running";

  return (
    <details
      open={props.defaultOpen ?? true}
      class="group rounded-md border border-zinc-800 bg-zinc-900/70 text-xs overflow-hidden"
    >
      <summary class="flex cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2 select-none hover:bg-zinc-800/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-400">
        <ChevronRight
          class="h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform rtl:rotate-180 group-open:rotate-90 group-open:rtl:rotate-90"
          aria-hidden="true"
        />
        <Terminal
          class="h-3.5 w-3.5 shrink-0 text-emerald-400"
          aria-hidden="true"
        />
        <code class="min-w-0 flex-1 truncate font-mono text-zinc-100">
          $ {props.terminal.command}
        </code>

        <Show when={props.terminal.is_git_destructive}>
          <span class="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-medium text-rose-300">
            <ShieldAlert class="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{t("cards.destructiveGit")}</span>
          </span>
        </Show>

        <Show
          when={props.terminal.exit_code !== null}
          fallback={
            <span class="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-medium text-sky-300">
              <Show when={isRunning()}>
                <Loader2 class="h-3 w-3 animate-spin" aria-hidden="true" />
              </Show>
              <span>{props.terminal.status}</span>
            </span>
          }
        >
          <span
            class={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium ${
              props.terminal.exit_code === 0
                ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                : "border-rose-500/40 bg-rose-500/15 text-rose-300"
            }`}
          >
            <Show
              when={props.terminal.exit_code === 0}
              fallback={<XCircle class="h-3 w-3" aria-hidden="true" />}
            >
              <CheckCircle2 class="h-3 w-3" aria-hidden="true" />
            </Show>
            <span>
              {t("cards.exitCode", { code: props.terminal.exit_code ?? 0 })}
            </span>
          </span>
        </Show>
      </summary>

      <div class="border-t border-zinc-800 bg-zinc-950 p-3">
        <pre class="max-h-64 overflow-auto font-mono text-[11px] leading-relaxed text-zinc-200 whitespace-pre-wrap break-words m-0">
          {props.terminal.output ||
            (isRunning() ? t("cards.streamingOutput") : t("cards.noOutput"))}
        </pre>
      </div>
    </details>
  );
}

function approvalKindLabel(kind: string): string {
  const k = kind.toLowerCase();
  if (k.includes("git")) return t("cards.guardGit");
  if (k.includes("sensitive") || k.includes("secret") || k.includes("env")) {
    return t("cards.guardSensitive");
  }
  if (k.includes("command") || k.includes("terminal") || k.includes("shell")) {
    return t("cards.guardTerminal");
  }
  return kind.replace(/_/g, " ");
}

export function HostApprovalInlineCard(props: {
  approval: ApprovalRequest;
  isHost: boolean;
  onResolve: (approvalId: string, approved: boolean) => void;
}) {
  const isPending = () => props.approval.resolved === null;
  const isDestructiveOrSensitive = () => {
    const k = props.approval.kind.toLowerCase();
    return k.includes("git") || k.includes("sensitive") || k.includes("secret");
  };

  return (
    <div
      role={isPending() ? "alert" : undefined}
      class={`rounded-md border p-3.5 text-xs space-y-2.5 ${
        isPending()
          ? isDestructiveOrSensitive()
            ? "border-rose-500/50 bg-rose-950/30"
            : "border-amber-500/50 bg-amber-950/25"
          : props.approval.resolved
            ? "border-emerald-500/30 bg-emerald-950/20"
            : "border-zinc-700 bg-zinc-900/60"
      }`}
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <ShieldAlert
            class={`h-4 w-4 shrink-0 ${
              isPending()
                ? isDestructiveOrSensitive()
                  ? "text-rose-400"
                  : "text-amber-400"
                : props.approval.resolved
                  ? "text-emerald-400"
                  : "text-zinc-400"
            }`}
            aria-hidden="true"
          />
          <span class="font-semibold text-zinc-100">{props.approval.title}</span>
          <span class="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">
            {approvalKindLabel(props.approval.kind)}
          </span>
        </div>

        <span
          class={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${
            props.approval.requested_by === "host"
              ? "border-indigo-500/30 bg-indigo-500/15 text-indigo-300"
              : "border-cyan-500/30 bg-cyan-500/15 text-cyan-300"
          }`}
        >
          {t("cards.requestedBy", {
            role:
              props.approval.requested_by === "host"
                ? t("role.host")
                : t("role.guest"),
          })}
        </span>
      </div>

      <Show when={props.approval.detail}>
        <p class="text-zinc-300 leading-relaxed m-0">{props.approval.detail}</p>
      </Show>

      <Show when={props.approval.command_or_path}>
        <pre class="overflow-x-auto rounded border border-zinc-800 bg-zinc-950 px-2.5 py-2 font-mono text-[11px] text-zinc-100 m-0">
          {props.approval.command_or_path}
        </pre>
      </Show>

      <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
        <Show
          when={isPending()}
          fallback={
            <span
              class={`inline-flex items-center gap-1.5 font-medium ${
                props.approval.resolved ? "text-emerald-300" : "text-rose-300"
              }`}
            >
              <Show
                when={props.approval.resolved}
                fallback={<XCircle class="h-3.5 w-3.5" aria-hidden="true" />}
              >
                <CheckCircle2 class="h-3.5 w-3.5" aria-hidden="true" />
              </Show>
              <span>
                {props.approval.resolved
                  ? t("cards.approvedByHost")
                  : t("cards.rejectedByHost")}
              </span>
            </span>
          }
        >
          <Show
            when={props.isHost}
            fallback={
              <div class="inline-flex items-center gap-2 text-amber-300 font-medium">
                <Clock class="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
                <span>{t("cards.waitingApproval")}</span>
              </div>
            }
          >
            <span class="text-zinc-400">
              {t("cards.hostReviewRequired")}
            </span>
            <div class="flex items-center gap-2">
              <button
                type="button"
                onClick={() => props.onResolve(props.approval.id, false)}
                class="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
              >
                <X class="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("cards.reject")}</span>
              </button>
              <button
                type="button"
                onClick={() => props.onResolve(props.approval.id, true)}
                class="inline-flex min-h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
              >
                <Check class="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("cards.approve")}</span>
              </button>
            </div>
          </Show>
        </Show>
      </div>
    </div>
  );
}
