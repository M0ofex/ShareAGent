import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { Check, ChevronRight, Copy, Sparkles } from "lucide-solid";
import {
  parseMessageContent,
  parseTextBlocks,
  tokenizeCode,
  tokenizeInline,
  type ParsedSegment,
} from "../utils/messageFormat";
import { t } from "../i18n";

export interface MessageContentProps {
  content: string;
}

function InlineLine(props: { text: string }) {
  const tokens = createMemo(() => tokenizeInline(props.text));
  return (
    <For each={tokens()}>
      {(tok) => (
        <Show when={tok.kind !== "text"} fallback={<>{tok.text}</>}>
          <Show when={tok.kind === "code"}>
            <code class="rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[12px] text-emerald-300">
              {tok.text}
            </code>
          </Show>
          <Show when={tok.kind === "bold"}>
            <strong class="font-semibold text-zinc-50">{tok.text}</strong>
          </Show>
          <Show when={tok.kind === "italic"}>
            <em class="italic text-zinc-200">{tok.text}</em>
          </Show>
          <Show when={tok.kind === "link" && tok}>
            {(linkTok) => {
              const l = () => linkTok() as { kind: "link"; text: string; href: string };
              return (
                <a
                  href={l().href}
                  target="_blank"
                  rel="noreferrer noopener"
                  class="text-sky-400 underline decoration-sky-400/40 underline-offset-2 hover:text-sky-300 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                >
                  {l().text}
                </a>
              );
            }}
          </Show>
        </Show>
      )}
    </For>
  );
}

function langDotColor(lang: string): string {
  const l = lang.trim().toLowerCase();
  if (["ts", "tsx", "typescript"].includes(l)) return "bg-sky-400";
  if (["js", "jsx", "javascript"].includes(l)) return "bg-amber-400";
  if (["rs", "rust"].includes(l)) return "bg-orange-400";
  if (["py", "python"].includes(l)) return "bg-yellow-300";
  if (["json", "jsonc"].includes(l)) return "bg-emerald-400";
  if (["css", "scss", "html", "xml"].includes(l)) return "bg-pink-400";
  return "bg-zinc-500";
}

function CodeSegmentCard(props: { lang: string; code: string }) {
  const [copied, setCopied] = createSignal(false);
  let timer: number | undefined;
  const tokens = createMemo(() => tokenizeCode(props.code, props.lang));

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
        <span class="inline-flex items-center gap-1.5 font-mono text-zinc-300">
          <span
            class={`h-2 w-2 rounded-full ${langDotColor(props.lang)}`}
            aria-hidden="true"
          />
          <span>{props.lang || "code"}</span>
        </span>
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
          <span>{copied() ? t("common.copied") : t("common.copy")}</span>
        </button>
      </div>
      <pre class="m-0 overflow-x-auto p-3 font-mono text-xs leading-relaxed text-zinc-100">
        <code>
          <For each={tokens()}>
            {(tok) => (
              <Show when={tok.kind !== "plain"} fallback={<>{tok.text}</>}>
                <span
                  class={
                    tok.kind === "comment"
                      ? "text-zinc-500 italic"
                      : tok.kind === "string"
                        ? "text-emerald-300"
                        : tok.kind === "keyword"
                          ? "text-violet-400 font-medium"
                          : tok.kind === "type"
                            ? "text-cyan-300"
                            : tok.kind === "function"
                              ? "text-sky-300"
                              : tok.kind === "tag"
                                ? "text-rose-400"
                                : tok.kind === "property"
                                  ? "text-sky-200"
                                  : "text-amber-300"
                  }
                >
                  {tok.text}
                </span>
              </Show>
            )}
          </For>
        </code>
      </pre>
    </div>
  );
}

function TextSegmentView(props: { text: string }) {
  const blocks = createMemo(() => parseTextBlocks(props.text));

  return (
    <div class="prose-text space-y-2 text-sm leading-relaxed text-zinc-100 break-words">
      <For each={blocks()}>
        {(block) => (
          <>
            <Show when={block.kind === "h1" && block}>
              {(b) => (
                <h3
                  dir="auto"
                  class="mt-2.5 mb-1 border-b border-zinc-800/70 pb-1 text-base font-semibold text-zinc-50"
                >
                  <InlineLine text={(b() as { text: string }).text} />
                </h3>
              )}
            </Show>

            <Show when={block.kind === "h2" && block}>
              {(b) => (
                <h4
                  dir="auto"
                  class="mt-2 mb-0.5 text-sm font-semibold text-zinc-50"
                >
                  <InlineLine text={(b() as { text: string }).text} />
                </h4>
              )}
            </Show>

            <Show when={block.kind === "h3" && block}>
              {(b) => (
                <h5
                  dir="auto"
                  class="mt-1.5 mb-0.5 text-xs font-semibold tracking-wide text-zinc-200"
                >
                  <InlineLine text={(b() as { text: string }).text} />
                </h5>
              )}
            </Show>

            <Show when={block.kind === "hr"}>
              <hr class="my-2 border-zinc-800/80" />
            </Show>

            <Show when={block.kind === "blockquote" && block}>
              {(b) => (
                <blockquote
                  dir="auto"
                  class="my-1.5 rounded-e-md border-s-2 border-violet-500/50 bg-zinc-950/55 px-3 py-1.5 text-xs leading-relaxed text-zinc-300"
                >
                  <For each={(b() as { lines: string[] }).lines}>
                    {(ln, idx) => (
                      <>
                        <Show when={idx() > 0}>{"\n"}</Show>
                        <InlineLine text={ln} />
                      </>
                    )}
                  </For>
                </blockquote>
              )}
            </Show>

            <Show when={block.kind === "table" && block}>
              {(b) => {
                const tbl = () =>
                  b() as { kind: "table"; headers: string[]; rows: string[][] };
                return (
                  <div class="my-1.5 overflow-x-auto rounded-md border border-zinc-800 bg-zinc-950/70">
                    <table dir="auto" class="w-full border-collapse text-xs">
                      <thead>
                        <tr class="border-b border-zinc-800 bg-zinc-900/80 text-zinc-200">
                          <For each={tbl().headers}>
                            {(h) => (
                              <th class="px-3 py-1.5 text-start font-semibold">
                                <InlineLine text={h} />
                              </th>
                            )}
                          </For>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-zinc-800/70 text-zinc-300">
                        <For each={tbl().rows}>
                          {(row) => (
                            <tr class="hover:bg-zinc-900/40">
                              <For each={tbl().headers}>
                                {(_, colIdx) => (
                                  <td class="px-3 py-1.5 align-top">
                                    <InlineLine text={row[colIdx()] ?? ""} />
                                  </td>
                                )}
                              </For>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  </div>
                );
              }}
            </Show>

            <Show when={block.kind === "ul" && block}>
              {(b) => (
                <ul dir="auto" class="my-1 list-disc space-y-1 ps-5">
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
                <ol dir="auto" class="my-1 list-decimal space-y-1 ps-5">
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
                <p dir="auto" class="m-0 whitespace-pre-wrap">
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
                        class="h-3.5 w-3.5 shrink-0 transition-transform rtl:rotate-180 group-open:rotate-90 group-open:rtl:rotate-90"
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
                        {s().streaming
                          ? t("message.thinking")
                          : t("message.reasoning")}
                      </span>
                    </summary>
                    <Show when={s().text}>
                      <div
                        dir="auto"
                        class="border-t border-zinc-800/80 px-3 py-2 text-xs leading-relaxed text-zinc-400 whitespace-pre-wrap break-words"
                      >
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
