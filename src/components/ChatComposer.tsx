import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  Compass,
  Hammer,
  ImagePlus,
  ListPlus,
  SendHorizontal,
  Slash,
  Square,
  X,
} from "lucide-solid";
import type { AgentMode, PeerRole, TurnState } from "../types";
import {
  filterSlashCommands,
  type SlashCommandSpec,
} from "../utils/slashCommands";

export interface ChatComposerProps {
  role: PeerRole;
  authorLabel: string;
  mode: AgentMode;
  turn: TurnState;
  contextCharEstimate: number;
  draftSignal?: string;
  onConsumeDraftSignal?: () => void;
  onSubmit: (text: string, attachments?: string[]) => void | Promise<void>;
  onEmergencyStop: () => void | Promise<void>;
}

const MAX_ATTACHMENTS = 2;
const MAX_IMAGE_DIM = 1280;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to read image"));
      }
    };
    reader.onerror = () => reject(new Error("Failed to read image"));
    reader.readAsDataURL(file);
  });
}

async function compressImageFile(file: File): Promise<string> {
  const rawDataUrl = await readFileAsDataUrl(file);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { width, height } = img;
      if (
        width <= MAX_IMAGE_DIM &&
        height <= MAX_IMAGE_DIM &&
        rawDataUrl.length <= 350_000
      ) {
        resolve(rawDataUrl);
        return;
      }
      const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(width, height));
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      resolve(canvas.toDataURL("image/jpeg", 0.84));
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

export function ChatComposer(props: ChatComposerProps) {
  let formRef: HTMLFormElement | undefined;
  let textareaRef: HTMLTextAreaElement | undefined;
  let fileInputRef: HTMLInputElement | undefined;
  let lastCompositionEndAt: number | null = null;

  const [text, setText] = createSignal("");
  const [attachments, setAttachments] = createSignal<string[]>([]);
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [dismissedSlashForText, setDismissedSlashForText] = createSignal<
    string | null
  >(null);

  const isHost = () => props.role === "host";
  const canSend = () => Boolean(text().trim() || attachments().length > 0);

  // Allow quick-start prompts from empty state to populate or submit cleanly
  createEffect(() => {
    const incoming = props.draftSignal;
    if (incoming) {
      setText(incoming);
      props.onConsumeDraftSignal?.();
      queueMicrotask(() => {
        resizeTextarea();
        textareaRef?.focus();
      });
    }
  });

  const slashSuggestions = createMemo<SlashCommandSpec[]>(() => {
    const current = text();
    if (dismissedSlashForText() === current) return [];
    return filterSlashCommands(current, isHost());
  });

  createEffect(() => {
    const count = slashSuggestions().length;
    if (selectedIdx() >= count) {
      setSelectedIdx(0);
    }
  });

  const resizeTextarea = () => {
    if (!textareaRef) return;
    textareaRef.style.height = "auto";
    const nextHeight = Math.min(Math.max(textareaRef.scrollHeight, 44), 200);
    textareaRef.style.height = `${nextHeight}px`;
  };

  const ingestImageFiles = async (files: File[]) => {
    const imageFiles = files.filter((f) => f.type.startsWith("image/"));
    if (imageFiles.length === 0) return;
    const remaining = MAX_ATTACHMENTS - attachments().length;
    if (remaining <= 0) return;

    const picked = imageFiles.slice(0, remaining);
    const encoded = await Promise.all(picked.map((f) => compressImageFile(f)));
    setAttachments((prev) => [...prev, ...encoded].slice(0, MAX_ATTACHMENTS));
  };

  const handlePaste = (e: ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void ingestImageFiles(imageFiles);
    }
  };

  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const applySlashCommand = (spec: SlashCommandSpec) => {
    const nextValue = spec.name === "switch" ? "/switch " : spec.command;
    setText(nextValue);
    setDismissedSlashForText(null);
    queueMicrotask(() => {
      resizeTextarea();
      textareaRef?.focus();
    });
  };

  const handleSubmit = async (e: SubmitEvent) => {
    e.preventDefault();
    const raw = text().trim();
    const currentAttachments = attachments();
    if (!raw && currentAttachments.length === 0) return;
    setText("");
    setAttachments([]);
    setDismissedSlashForText(null);
    queueMicrotask(resizeTextarea);
    await props.onSubmit(raw, currentAttachments);
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    const suggestions = slashSuggestions();

    if (suggestions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => (i + 1) % suggestions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissedSlashForText(text());
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        const chosen = suggestions[selectedIdx()] ?? suggestions[0];
        if (chosen) applySlashCommand(chosen);
        return;
      }
    }

    // Modern Web Guidance IME-safe Enter-to-submit pattern
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();

      if (e.isComposing || e.keyCode === 229) {
        return;
      }
      if (
        lastCompositionEndAt !== null &&
        Math.abs(e.timeStamp - lastCompositionEndAt) < 50
      ) {
        return;
      }

      if (suggestions.length > 0) {
        const chosen = suggestions[selectedIdx()] ?? suggestions[0];
        const trimmed = text().trim().toLowerCase();
        if (chosen && trimmed !== chosen.command) {
          applySlashCommand(chosen);
          return;
        }
      }

      formRef?.requestSubmit();
    }
  };

  const isSlashInput = () =>
    attachments().length === 0 && text().trim().startsWith("/");

  return (
    <div class="shrink-0 border-t border-zinc-800 bg-zinc-950 px-3 py-3 sm:px-6">
      <div class="relative mx-auto w-full max-w-4xl">
        {/* Interactive Slash Command Popover Menu */}
        <Show when={slashSuggestions().length > 0}>
          <div
            id="slash-command-listbox"
            role="listbox"
            aria-label="Slash commands"
            class="absolute right-0 bottom-full left-0 z-20 mb-2 overflow-hidden rounded-lg border border-zinc-700 bg-zinc-900 shadow-xl"
          >
            <div class="flex items-center justify-between border-b border-zinc-800 px-3 py-1.5 text-[11px] text-zinc-400">
              <span class="inline-flex items-center gap-1 font-medium">
                <Slash class="h-3 w-3 text-emerald-400" aria-hidden="true" />
                <span>Slash Commands</span>
              </span>
              <span>Up/Down to select · Tab or Enter to complete</span>
            </div>
            <div class="max-h-56 overflow-y-auto p-1">
              <For each={slashSuggestions()}>
                {(spec, idx) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={selectedIdx() === idx()}
                    onMouseEnter={() => setSelectedIdx(idx())}
                    onClick={() => applySlashCommand(spec)}
                    class={`flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-xs transition-colors ${
                      selectedIdx() === idx()
                        ? "bg-zinc-800 text-zinc-100"
                        : "text-zinc-300 hover:bg-zinc-800/60"
                    }`}
                  >
                    <div class="flex items-center gap-2">
                      <code class="rounded bg-zinc-950 px-1.5 py-0.5 font-mono text-xs font-semibold text-emerald-300">
                        {spec.usage}
                      </code>
                      <Show when={spec.hostOnly}>
                        <span class="rounded border border-indigo-500/30 bg-indigo-500/15 px-1 py-0.2 text-[10px] font-medium text-indigo-300">
                          Host
                        </span>
                      </Show>
                    </div>
                    <span class="truncate text-zinc-400">
                      {spec.description}
                    </span>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <form
          ref={formRef}
          onSubmit={handleSubmit}
          aria-label="Send prompt or slash command"
          class="rounded-lg border border-zinc-800 bg-zinc-900/90 p-2 focus-within:border-zinc-600"
        >
          {/* Removable Image Attachment Thumbnail Chips */}
          <Show when={attachments().length > 0}>
            <div class="mb-2 flex flex-wrap items-center gap-2 border-b border-zinc-800/80 px-1 pb-2">
              <For each={attachments()}>
                {(src, idx) => (
                  <div class="relative inline-flex items-center gap-2 rounded-md border border-zinc-700 bg-zinc-950 p-1 pr-2">
                    <img
                      src={src}
                      alt={`Attached image ${idx() + 1}`}
                      class="h-11 w-11 rounded object-cover"
                    />
                    <span class="font-mono text-[11px] text-zinc-300">
                      Image #{idx() + 1}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove attached image ${idx() + 1}`}
                      onClick={() => removeAttachment(idx())}
                      class="inline-flex h-5 w-5 items-center justify-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                    >
                      <X class="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </For>
              <span class="text-[11px] text-zinc-500">
                {attachments().length}/{MAX_ATTACHMENTS} images
              </span>
            </div>
          </Show>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              const list = e.currentTarget.files;
              if (list && list.length > 0) {
                void ingestImageFiles(Array.from(list));
              }
              e.currentTarget.value = "";
            }}
          />

          <label for="chat-composer-input" class="sr-only">
            Message or slash command as {props.authorLabel}
          </label>
          <textarea
            ref={textareaRef}
            id="chat-composer-input"
            name="prompt"
            rows={1}
            value={text()}
            onInput={(e) => {
              setText(e.currentTarget.value);
              setDismissedSlashForText(null);
              resizeTextarea();
            }}
            onPaste={handlePaste}
            onCompositionEnd={(e) => {
              lastCompositionEndAt = e.timeStamp;
            }}
            onKeyDown={handleKeyDown}
            aria-expanded={slashSuggestions().length > 0}
            aria-controls={
              slashSuggestions().length > 0
                ? "slash-command-listbox"
                : undefined
            }
            placeholder={
              props.mode === "plan"
                ? `Ask in Plan mode as ${props.authorLabel} (paste screenshot or type / for commands)...`
                : `Prompt in Build mode as ${props.authorLabel} (paste screenshot or type / for commands)...`
            }
            class="block w-full resize-none border-0 bg-transparent px-2 py-1.5 text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />

          <div class="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 px-1 pt-2">
            <div class="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
              <span
                class={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium ${
                  props.mode === "plan"
                    ? "bg-amber-500/15 text-amber-300"
                    : "bg-emerald-500/15 text-emerald-300"
                }`}
              >
                <Show
                  when={props.mode === "plan"}
                  fallback={<Hammer class="h-3 w-3" aria-hidden="true" />}
                >
                  <Compass class="h-3 w-3" aria-hidden="true" />
                </Show>
                <span>{props.mode === "plan" ? "Plan" : "Build"}</span>
              </span>

              <button
                type="button"
                disabled={attachments().length >= MAX_ATTACHMENTS}
                aria-label="Attach screenshot or image"
                onClick={() => fileInputRef?.click()}
                class="inline-flex min-h-6 items-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-300 hover:border-zinc-700 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
              >
                <ImagePlus class="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                <span>Attach Image</span>
              </button>

              <span class="hidden md:inline">
                Enter to send · Shift+Enter newline · Paste screenshot ·{" "}
                <code class="font-mono text-zinc-300">/</code> commands
              </span>

              <span class="font-mono text-zinc-500">
                ~{Math.max(1, Math.round(props.contextCharEstimate / 1000))}k
                chars
              </span>
            </div>

            <div class="flex items-center gap-2">
              {/* Prominent Emergency Stop / Abort Button whenever turn.busy is true */}
              <Show when={props.turn.busy}>
                <button
                  type="button"
                  onClick={() => props.onEmergencyStop()}
                  class="inline-flex min-h-8 items-center gap-1.5 rounded-md bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
                >
                  <Square class="h-3 w-3 fill-current" aria-hidden="true" />
                  <span>Stop / Abort</span>
                </button>
              </Show>

              {/* Send vs Queue Prompt Submit Button */}
              <button
                type="submit"
                aria-disabled={!canSend()}
                onClick={(e) => {
                  if (!canSend()) e.preventDefault();
                }}
                class={`inline-flex min-h-8 items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
                  !canSend()
                    ? "cursor-not-allowed bg-zinc-800 text-zinc-500"
                    : props.turn.busy && !isSlashInput()
                      ? "border border-amber-500/40 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30"
                      : "bg-indigo-600 text-white hover:bg-indigo-500"
                }`}
              >
                <Show
                  when={props.turn.busy && !isSlashInput()}
                  fallback={
                    <>
                      <SendHorizontal class="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Send</span>
                    </>
                  }
                >
                  <ListPlus class="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Queue Prompt</span>
                </Show>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
