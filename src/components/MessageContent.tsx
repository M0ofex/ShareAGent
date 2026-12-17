import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { Check, ChevronRight, Copy, Sparkles } from "lucide-solid";
import {
  parseMessageContent,
  tokenizeInline,
  type ParsedSegment,
} from "../utils/messageFormat";

export interface MessageContentProps {
  content: string;
}

type TextBlock =
  | { kind: "h1" | "h2" | "h3"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[] }
  | { kind: "p"; lines: string[] };

function parseTextBlocks(raw: string): TextBlock[] {
  const lines = raw.split("\n");
  const blocks: TextBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const hMatch = /^(#{1,3})\s+(.+)$/.exec(line.trim());
    if (hMatch) {
      const level = hMatch[1].length;
      blocks.push({
        kind: level === 1 ? "h1" : level === 2 ? "h2" : "h3",
        text: hMatch[2],
      });
      i += 1;
      continue;
    }

    const ulMatch = /^\s*[-*]\s+(.+)$/.exec(line);
    if (ulMatch) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = /^\s*[-*]\s+(.+)$/.exec(lines[i]);
        if (!m) break;
        items.push(m[1]);
        i += 1;
      }
      blocks.push({ kind: "ul", items });
      continue;
    }

    const olMatch = /^\s*\d+\.\s+(.+)$/.exec(line);
    if (olMatch) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = /^\s*\d+\.\s+(.+)$/.exec(lines[i]);
        if (!m) break;
        items.push(m[1]);
        i += 1;
      }
      blocks.push({ kind: "ol", items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      if (
        !cur.trim() ||
        /^(#{1,3})\s+.+$/.test(cur.trim()) ||
        /^\s*[-*]\s+.+$/.test(cur) ||
        /^\s*\d+\.\s+.+$/.test(cur)
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ kind: "p", lines: paraLines });
    }
  }

  return blocks;
}

function InlineLine(props: { text: string }) {
  const tokens = createMemo(() => tokenizeInline(props.text));
  return (
    <For each={tokens()}>
      {(tok) => (
        <Show
          when={tok.kind !== "text"}
          fallback={<>{tok.text}</>}
        >
          <Show
            when={tok.kind === "code"}
            fallback={<strong class="font-semibold text-zinc-50">{tok.text}</strong>}
          >
            <code class="rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[12px] text-emerald-300">
              {tok.text}
            </code>
          </Show>
        </Show>
      )}
    </For>
  );
}

function CodeSegmentCard(props: { lang: string; code: string }) {
  const [copied, setCopied] = createSignal(false);
  let timer: number | undefined;

  onCleanup(() => {
    if (timer !== undefined) window.clearTimeout(timer);
  });

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(props.code);
      setCopied(true);
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failure in restricted contexts.
    }
  };

  return (
    <div class="overflow-hidden rounded-md border border-zinc-800 bg-zinc-950">
      <div class="flex items-center justify-between border-b border-zinc-800/90 bg-zinc-900/80 px-3 py-1.5 text-[11px]">
        <span class="font-mono text-zinc-400">{props.lang || "code"}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          class="inline-flex min-h-6 items-center gap-1 rounded border border-zinc-700/80 bg-zinc-900 px-2 py-0.5 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
        >
          <Show
            when={copied()}
            fallback={<Copy class="h-3 w-3" aria-hidden="true" />}
          >
            <Check class="h-3 w-3 text-emerald-400" aria-hidden="true" />
          </Show>
          <span>{copied() ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre class="m-0 overflow-x-auto p-3 font-mono text-xs leading-relaxed text-zinc-100">
        <code>{props.code}</code>
      </pre>
    </div>
  );
}

function TextSegmentView(props: { text: string }) {
  const blocks = createMemo(() => parseTextBlocks(props.text));

  return (
    <div class="space-y-2 text-sm leading-relaxed text-zinc-100 break-words">
      <For each={blocks()}>
        {(block) => (
          <>
            <Show when={block.kind === "h1" && block}>
              {(b) => (
                <h3 class="mt-2 mb-0.5 text-base font-semibold text-zinc-50">
                  <InlineLine text={(b() as { text: string }).text} />
                </h3>
              )}
            </Show>

            <Show when={block.kind === "h2" && block}>
              {(b) => (
                <h4 class="mt-2 mb-0.5 text-sm font-semibold text-zinc-50">
                  <InlineLine text={(b() as { text: string }).text} />
                </h4>
              )}
            </Show>

            <Show when={block.kind === "h3" && block}>
              {(b) => (
                <h5 class="mt-1.5 mb-0.5 text-xs font-semibold tracking-wide text-zinc-200">
                  <InlineLine text={(b() as { text: string }).text} />
                </h5>
              )}
            </Show>

            <Show when={block.kind === "ul" && block}>
              {(b) => (
                <ul class="my-1 list-disc space-y-1 pl-5">
                  <For each={(b() as { items: string[] }).items}>
                    {(item) => (
                      <li>
                        <InlineLine text={item} />
                      </li>
                    )}
                  </For>
                </ul>
              )}
            </Show>

            <Show when={block.kind === "ol" && block}>
              {(b) => (
                <ol class="my-1 list-decimal space-y-1 pl-5">
                  <For each={(b() as { items: string[] }).items}>
                    {(item) => (
                      <li>
                        <InlineLine text={item} />
                      </li>
                    )}
                  </For>
                </ol>
              )}
            </Show>

            <Show when={block.kind === "p" && block}>
              {(b) => (
                <p class="m-0 whitespace-pre-wrap">
                  <For each={(b() as { lines: string[] }).lines}>
                    {(ln, idx) => (
                      <>
                        <Show when={idx() > 0}>{"\n"}</Show>
                        <InlineLine text={ln} />
                      </>
                    )}
                  </For>
                </p>
              )}
            </Show>
          </>
        )}
      </For>
    </div>
  );
}

export function MessageContent(props: MessageContentProps) {
  const segments = createMemo<ParsedSegment[]>(() =>
    parseMessageContent(props.content),
  );

  return (
    <div class="space-y-2.5">
      <For each={segments()}>
        {(seg) => (
          <>
            <Show when={seg.kind === "think" && seg}>
              {(thinkSeg) => {
                const s = () =>
                  thinkSeg() as Extract<ParsedSegment, { kind: "think" }>;
                return (
                  <details
                    open={s().streaming}
                    class="group rounded-md border border-zinc-800/90 bg-zinc-950/65 text-xs overflow-hidden"
                  >
                    <summary class="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-zinc-400 select-none hover:bg-zinc-900 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-400">
                      <ChevronRight
                        class="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-90"
                        aria-hidden="true"
                      />
                      <Sparkles
                        class={`h-3.5 w-3.5 shrink-0 ${
                          s().streaming
                            ? "text-violet-400 animate-pulse"
                            : "text-zinc-500"
                        }`}
                        aria-hidden="true"
                      />
                      <span
                        class={
                          s().streaming
                            ? "font-medium text-violet-300 animate-pulse"
                            : "font-medium text-zinc-400"
                        }
                      >
                        {s().streaming ? "Thinking..." : "Reasoning"}
                      </span>
                    </summary>
                    <Show when={s().text}>
                      <div class="border-t border-zinc-800/80 px-3 py-2 text-xs leading-relaxed text-zinc-400 whitespace-pre-wrap break-words">
                        {s().text}
                      </div>
                    </Show>
                  </details>
                );
              }}
            </Show>

            <Show when={seg.kind === "code" && seg}>
              {(codeSeg) => {
                const s = () =>
                  codeSeg() as Extract<ParsedSegment, { kind: "code" }>;
                return <CodeSegmentCard lang={s().lang} code={s().code} />;
              }}
            </Show>

            <Show when={seg.kind === "text" && seg}>
              {(textSeg) => {
                const s = () =>
                  textSeg() as Extract<ParsedSegment, { kind: "text" }>;
                return <TextSegmentView text={s().text} />;
              }}
            </Show>
          </>
        )}
      </For>
    </div>
  );
}
