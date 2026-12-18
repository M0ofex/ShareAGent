import {
  createEffect,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js";
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-solid";
import type {
  PeerRole,
  ProviderSlotInput,
  ProviderSlotView,
  ProviderType,
  RemoteModelOption,
  SlotStatus,
} from "../types";
import { t } from "../i18n";

export interface ProviderDrawerProps {
  open: boolean;
  role: PeerRole;
  providers: ProviderSlotView[];
  activeSlotId: string | null;
  onClose: () => void;
  onSaveSlot: (input: ProviderSlotInput) => void | Promise<void>;
  onDeleteSlot: (slotId: string) => void | Promise<void>;
  onActivateSlot: (slotId: string) => void | Promise<void>;
  onTestSlot: (slotId: string) => Promise<string | void> | void;
  onFetchModels: (
    baseUrl: string,
    apiKey: string,
    providerType: ProviderType,
    slotId?: string,
  ) => Promise<RemoteModelOption[]>;
}

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const BASE_URL_PRESETS: Array<{ label: string; type: ProviderType; url: string }> = [
  { label: "OpenRouter", type: "openrouter", url: OPENROUTER_BASE_URL },
  {
    label: "Google AI Studio",
    type: "openai_compatible",
    url: "https://generativelanguage.googleapis.com/v1beta/openai",
  },
  {
    label: "Groq",
    type: "openai_compatible",
    url: "https://api.groq.com/openai/v1",
  },
];

const MODEL_PRESETS = [
  "anthropic/claude-3.7-sonnet",
  "openai/gpt-4.1-mini",
  "google/gemini-2.5-flash",
  "deepseek/deepseek-chat:free",
] as const;

function statusBadgeMeta(status: SlotStatus) {
  switch (status) {
    case "active":
      return {
        label: t("provider.statusActive"),
        cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
      };
    case "standby":
      return {
        label: t("provider.statusStandby"),
        cls: "border-sky-500/35 bg-sky-500/15 text-sky-300",
      };
    case "rate_limited":
      return {
        label: t("provider.statusRateLimited"),
        cls: "border-amber-500/45 bg-amber-500/15 text-amber-300",
      };
    case "error":
      return {
        label: t("provider.statusError"),
        cls: "border-rose-500/45 bg-rose-500/15 text-rose-300",
      };
    case "disabled":
    default:
      return {
        label: t("provider.statusDisabled"),
        cls: "border-zinc-700 bg-zinc-800 text-zinc-400",
      };
  }
}

export function ProviderDrawer(props: ProviderDrawerProps) {
  let dialogRef: HTMLDialogElement | undefined;

  const [nowMs, setNowMs] = createSignal(Date.now());
  const [editingId, setEditingId] = createSignal<string | null>(null);
  const [editingOwner, setEditingOwner] = createSignal<PeerRole | null>(null);
  const [label, setLabel] = createSignal("");
  const [providerType, setProviderType] =
    createSignal<ProviderType>("openrouter");
  const [baseUrl, setBaseUrl] = createSignal(OPENROUTER_BASE_URL);
  const [model, setModel] = createSignal("anthropic/claude-3.7-sonnet");
  const [apiKey, setApiKey] = createSignal("");
  const [showKey, setShowKey] = createSignal(false);
  const [persistEncrypted, setPersistEncrypted] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [testingSlotId, setTestingSlotId] = createSignal<string | null>(null);
  const [testResults, setTestResults] = createSignal<Record<string, string>>(
    {},
  );
  const [fetchedModels, setFetchedModels] = createSignal<RemoteModelOption[]>([]);
  const [fetchingModels, setFetchingModels] = createSignal(false);
  const [fetchModelsError, setFetchModelsError] = createSignal<string | null>(null);
  const [freeOnlyFilter, setFreeOnlyFilter] = createSignal(false);
  const [formError, setFormError] = createSignal<string | null>(null);

  const filteredFetchedModels = () => {
    const q = model().trim().toLowerCase();
    return fetchedModels().filter((m) => {
      if (freeOnlyFilter() && !m.is_free) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q)
      );
    });
  };

  const handleFetchModels = async () => {
    if (fetchingModels()) return;
    setFetchingModels(true);
    setFetchModelsError(null);
    try {
      const list = await props.onFetchModels(
        baseUrl(),
        apiKey(),
        providerType(),
        editingId() ?? undefined,
      );
      setFetchedModels(list);
    } catch (err) {
      setFetchModelsError(
        err instanceof Error ? err.message : "Failed to fetch models",
      );
    } finally {
      setFetchingModels(false);
    }
  };

  // Sync native <dialog> modal top-layer state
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

  // Live 1-second cooldown timer while drawer is open
  createEffect(() => {
    if (!props.open) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    onCleanup(() => window.clearInterval(timer));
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

  const resetForm = () => {
    setEditingId(null);
    setEditingOwner(null);
    setLabel(props.role === "host" ? "Host OpenRouter" : "Guest OpenRouter");
    setProviderType("openrouter");
    setBaseUrl(OPENROUTER_BASE_URL);
    setModel("anthropic/claude-3.7-sonnet");
    setApiKey("");
    setShowKey(false);
    setPersistEncrypted(false);
    setFormError(null);
  };

  const startEditingSlot = (slot: ProviderSlotView) => {
    setEditingId(slot.id);
    setEditingOwner(slot.owner);
    setLabel(slot.label);
    setProviderType(slot.provider_type);
    setBaseUrl(slot.base_url);
    setModel(slot.model);
    setApiKey("");
    setShowKey(false);
    setPersistEncrypted(slot.persist_encrypted);
    setFormError(null);
  };

  const handleProviderTypeChange = (next: ProviderType) => {
    setProviderType(next);
    if (next === "openrouter" && (!baseUrl().trim() || baseUrl().includes("openai.com"))) {
      setBaseUrl(OPENROUTER_BASE_URL);
    }
  };

  const handleSave = async (e: SubmitEvent) => {
    e.preventDefault();
    const cleanLabel = label().trim();
    const cleanUrl = baseUrl().trim();
    const cleanModel = model().trim();
    const cleanKey = apiKey().trim();

    if (!cleanLabel) {
      setFormError("Enter a slot label (for example, Host OpenRouter).");
      return;
    }
    if (!cleanUrl) {
      setFormError("Enter an API base URL.");
      return;
    }
    if (!cleanModel) {
      setFormError("Enter a model identifier.");
      return;
    }
    if (!editingId() && !cleanKey) {
      setFormError("Enter an API key for the new provider slot.");
      return;
    }

    setFormError(null);
    setSaving(true);
    try {
      await props.onSaveSlot({
        id: editingId(),
        label: cleanLabel,
        owner: editingOwner() ?? props.role,
        provider_type: providerType(),
        base_url: cleanUrl,
        api_key: cleanKey ? cleanKey : null,
        model: cleanModel,
        persist_encrypted: persistEncrypted(),
      });
      resetForm();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (slotId: string) => {
    setTestingSlotId(slotId);
    try {
      const res = await props.onTestSlot(slotId);
      setTestResults((prev) => ({
        ...prev,
        [slotId]: typeof res === "string" && res ? res : "Connection verified",
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [slotId]: `Test failed: ${err instanceof Error ? err.message : String(err)}`,
      }));
    } finally {
      setTestingSlotId(null);
    }
  };

  const cooldownSecondsLeft = (cooldownUntil: number | null): number => {
    if (!cooldownUntil) return 0;
    return Math.max(0, Math.ceil((cooldownUntil - nowMs()) / 1000));
  };

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby="provider-drawer-title"
      onClose={() => props.onClose()}
      onClick={handleBackdropClick}
      class="m-0 ms-auto h-dvh max-h-none w-full max-w-lg border-s border-zinc-800 bg-zinc-950 p-0 text-zinc-100 shadow-2xl overscroll-contain backdrop:bg-black/65 backdrop:backdrop-blur-xs"
    >
      <div class="flex h-full flex-col">
        {/* Header */}
        <div class="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div class="flex items-center gap-2.5">
            <KeyRound
              class="h-4 w-4 shrink-0 text-emerald-400"
              aria-hidden="true"
            />
            <div>
              <h1
                id="provider-drawer-title"
                class="text-sm font-semibold text-zinc-100 m-0"
              >
                {t("provider.title")}
              </h1>
              <p class="mt-0.5 text-xs text-zinc-400 m-0">
                {t("provider.subtitle")}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label={t("provider.close")}
            onClick={() => dialogRef?.close()}
            class="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <X class="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Session Memory Security Banner */}
          <div class="flex items-start gap-2.5 rounded-md border border-emerald-500/30 bg-emerald-950/20 px-3 py-2.5 text-xs text-emerald-100">
            <ShieldCheck
              class="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
              aria-hidden="true"
            />
            <div class="leading-relaxed">
              <strong>{t("provider.privacyStrong")}</strong>{" "}
              {t("provider.privacyBody")} (
              <code class="font-mono">sk-or-...9a12</code>).
            </div>
          </div>

          {/* Configured Slots List */}
          <section aria-labelledby="configured-slots-heading" class="space-y-2.5">
            <div class="flex items-center justify-between">
              <h2
                id="configured-slots-heading"
                class="text-xs font-semibold text-zinc-300 m-0"
              >
                {t("provider.configuredSlots", {
                  count: props.providers.length,
                })}
              </h2>
              <Show when={editingId()}>
                <button
                  type="button"
                  onClick={resetForm}
                  class="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                >
                  <Plus class="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("provider.newSlotInstead")}</span>
                </button>
              </Show>
            </div>

            <Show
              when={props.providers.length > 0}
              fallback={
                <div class="rounded-md border border-dashed border-zinc-800 bg-zinc-900/40 px-4 py-5 text-center text-xs text-zinc-400">
                  {t("provider.emptySlots")}
                </div>
              }
            >
              <div class="space-y-2">
                <For each={props.providers}>
                  {(slot) => {
                    const isCurrentActive = () =>
                      props.activeSlotId === slot.id ||
                      (!props.activeSlotId && slot.status === "active");
                    const badge = () => statusBadgeMeta(slot.status);
                    const cooldownSec = () =>
                      cooldownSecondsLeft(slot.cooldown_until);

                    return (
                      <div
                        class={`rounded-lg border p-3 text-xs space-y-2 ${
                          isCurrentActive()
                            ? "border-emerald-500/45 bg-zinc-900/90"
                            : "border-zinc-800 bg-zinc-900/50"
                        }`}
                      >
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <div class="flex flex-wrap items-center gap-1.5">
                            <span class="font-semibold text-zinc-100">
                              {slot.label}
                            </span>
                            <span
                              class={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                slot.owner === "host"
                                  ? "border-indigo-500/35 bg-indigo-500/15 text-indigo-300"
                                  : "border-cyan-500/35 bg-cyan-500/15 text-cyan-300"
                              }`}
                            >
                              {slot.owner === "host" ? t("role.host") : t("role.guest")}
                            </span>
                            <span
                              class={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${badge().cls}`}
                            >
                              <Show when={slot.status === "active"}>
                                <CheckCircle2
                                  class="h-2.5 w-2.5"
                                  aria-hidden="true"
                                />
                              </Show>
                              <Show when={slot.status === "rate_limited"}>
                                <Clock class="h-2.5 w-2.5" aria-hidden="true" />
                              </Show>
                              <Show when={slot.status === "error"}>
                                <AlertTriangle
                                  class="h-2.5 w-2.5"
                                  aria-hidden="true"
                                />
                              </Show>
                              <span>
                                {badge().label}
                                <Show when={cooldownSec() > 0}>
                                  {` (${cooldownSec()}s)`}
                                </Show>
                              </span>
                            </span>
                          </div>

                          <code class="rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[11px] text-zinc-400">
                            {slot.masked_key ||
                              (slot.has_key
                                ? t("provider.masked")
                                : t("provider.noKey"))}
                          </code>
                        </div>

                        <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                          <span class="truncate font-mono text-zinc-200">
                            {slot.model}
                          </span>
                          <span class="font-mono">
                            {t("provider.reqTok", {
                              requests: slot.requests_count,
                              tokens: slot.tokens_used.toLocaleString(),
                            })}
                          </span>
                        </div>

                        <Show when={testResults()[slot.id]}>
                          <div class="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px] text-zinc-300">
                            {testResults()[slot.id]}
                          </div>
                        </Show>

                        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-2">
                          <span class="truncate font-mono text-[10px] text-zinc-500">
                            {slot.base_url}
                          </span>

                          <div class="flex items-center gap-1.5">
                            <Show when={!isCurrentActive()}>
                              <button
                                type="button"
                                onClick={() => props.onActivateSlot(slot.id)}
                                class="inline-flex min-h-7 items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                              >
                                <Check class="h-3 w-3" aria-hidden="true" />
                                <span>{t("provider.useSlot")}</span>
                              </button>
                            </Show>

                            <Show when={props.role === "host"}>
                              <button
                                type="button"
                                disabled={testingSlotId() === slot.id}
                                onClick={() => handleTest(slot.id)}
                                class="inline-flex min-h-7 items-center gap-1 rounded border border-zinc-700 bg-zinc-800 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                              >
                                <Show
                                  when={testingSlotId() === slot.id}
                                  fallback={
                                    <Activity
                                      class="h-3 w-3"
                                      aria-hidden="true"
                                    />
                                  }
                                >
                                  <Loader2
                                    class="h-3 w-3 animate-spin"
                                    aria-hidden="true"
                                  />
                                </Show>
                                <span>{t("provider.test")}</span>
                              </button>
                            </Show>

                            <Show
                              when={
                                props.role === "host" ||
                                slot.owner === props.role
                              }
                            >
                              <button
                                type="button"
                                aria-label={t("provider.editSlotAria", {
                                  label: slot.label,
                                })}
                                onClick={() => startEditingSlot(slot)}
                                class="inline-flex min-h-7 items-center gap-1 rounded border border-zinc-700 bg-zinc-800 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                              >
                                <Pencil class="h-3 w-3" aria-hidden="true" />
                                <span>{t("common.edit")}</span>
                              </button>
                            </Show>

                            <Show when={props.role === "host"}>
                              <button
                                type="button"
                                aria-label={t("provider.removeSlotAria", {
                                  label: slot.label,
                                })}
                                onClick={() => props.onDeleteSlot(slot.id)}
                                class="inline-flex min-h-7 items-center rounded border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
                              >
                                <Trash2 class="h-3 w-3" aria-hidden="true" />
                              </button>
                            </Show>
                          </div>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </section>

          {/* Add / Edit Slot Form */}
          <form
            onSubmit={handleSave}
            aria-labelledby="slot-form-heading"
            class="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-3.5 text-xs"
          >
            <h2
              id="slot-form-heading"
              class="text-xs font-semibold text-zinc-100 m-0"
            >
              {editingId()
                ? t("provider.editSlotTitle")
                : t("provider.addSlotTitle", {
                    role:
                      props.role === "host" ? t("role.host") : t("role.guest"),
                  })}
            </h2>

            <Show when={formError()}>
              <div
                role="alert"
                class="flex items-center gap-2 rounded border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-rose-200"
              >
                <AlertTriangle
                  class="h-3.5 w-3.5 shrink-0 text-rose-400"
                  aria-hidden="true"
                />
                <span>{formError()}</span>
              </div>
            </Show>

            {/* Provider Type Radio Group (2 options -> visible radios per Modern Web Guidance Forms matrix) */}
            <fieldset class="m-0 border-0 p-0">
              <legend class="mb-1.5 font-medium text-zinc-300">
                {t("provider.endpointType")}
              </legend>
              <div class="grid grid-cols-2 gap-2">
                <div class="flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2">
                  <input
                    type="radio"
                    id="ptype-openrouter"
                    name="provider_type"
                    value="openrouter"
                    checked={providerType() === "openrouter"}
                    onChange={() => handleProviderTypeChange("openrouter")}
                    class="accent-emerald-500"
                  />
                  <label
                    for="ptype-openrouter"
                    class="cursor-pointer font-medium text-zinc-200"
                  >
                    {t("provider.openRouter")}
                  </label>
                </div>
                <div class="flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2">
                  <input
                    type="radio"
                    id="ptype-openai"
                    name="provider_type"
                    value="openai_compatible"
                    checked={providerType() === "openai_compatible"}
                    onChange={() =>
                      handleProviderTypeChange("openai_compatible")
                    }
                    class="accent-emerald-500"
                  />
                  <label
                    for="ptype-openai"
                    class="cursor-pointer font-medium text-zinc-200"
                  >
                    {t("provider.openAiCompatible")}
                  </label>
                </div>
              </div>
            </fieldset>

            <div class="space-y-1">
              <label for="slot-label-input" class="block font-medium text-zinc-300">
                {t("provider.slotLabel")} <span aria-hidden="true">*</span>
              </label>
              <input
                id="slot-label-input"
                name="label"
                type="text"
                required
                value={label()}
                onInput={(e) => {
                  setLabel(e.currentTarget.value);
                  setFormError(null);
                }}
                placeholder={
                  props.role === "host"
                    ? t("provider.slotPlaceholderHost")
                    : t("provider.slotPlaceholderGuest")
                }
                class="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
              />
            </div>

            <div class="space-y-1">
              <label
                for="slot-baseurl-input"
                class="block font-medium text-zinc-300"
              >
                {t("provider.baseUrl")} <span aria-hidden="true">*</span>
              </label>
              <input
                id="slot-baseurl-input"
                name="base_url"
                type="url"
                dir="ltr"
                required
                value={baseUrl()}
                onInput={(e) => {
                  setBaseUrl(e.currentTarget.value);
                  setFormError(null);
                }}
                autocorrect="off"
                autocapitalize="none"
                spellcheck={false}
                placeholder="https://openrouter.ai/api/v1"
                class="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
              />
              <div class="flex flex-wrap gap-1 pt-1">
                <For each={BASE_URL_PRESETS}>
                  {(preset) => (
                    <button
                      type="button"
                      onClick={() => {
                        setProviderType(preset.type);
                        setBaseUrl(preset.url);
                        setFetchedModels([]);
                        setFetchModelsError(null);
                      }}
                      class="rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 text-[10px] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                    >
                      {preset.label}
                    </button>
                  )}
                </For>
              </div>
            </div>

            <div class="space-y-1">
              <div class="flex items-center justify-between gap-2">
                <label for="slot-model-input" class="block font-medium text-zinc-300">
                  {t("provider.modelId")} <span aria-hidden="true">*</span>
                </label>
                <button
                  type="button"
                  disabled={fetchingModels()}
                  onClick={() => void handleFetchModels()}
                  class="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-60"
                >
                  <Show
                    when={fetchingModels()}
                    fallback={<span>{t("provider.fetchModels")}</span>}
                  >
                    <Loader2 class="h-3 w-3 animate-spin" aria-hidden="true" />
                    <span>{t("provider.fetching")}</span>
                  </Show>
                </button>
              </div>
              <input
                id="slot-model-input"
                name="model"
                type="text"
                dir="ltr"
                required
                value={model()}
                onInput={(e) => {
                  setModel(e.currentTarget.value);
                  setFormError(null);
                }}
                autocorrect="off"
                autocapitalize="none"
                spellcheck={false}
                placeholder="anthropic/claude-3.7-sonnet"
                class="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
              />
              <Show when={fetchModelsError()}>
                {(err) => (
                  <p class="m-0 text-[11px] text-rose-300">{err()}</p>
                )}
              </Show>
              <Show when={fetchedModels().length > 0}>
                <div class="mt-1.5 rounded-md border border-zinc-800 bg-zinc-950 p-2 space-y-1.5">
                  <div class="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <span>
                      {t("provider.availableModels", {
                        filtered: filteredFetchedModels().length,
                        total: fetchedModels().length,
                      })}
                    </span>
                    <label class="inline-flex cursor-pointer items-center gap-1 text-zinc-300">
                      <input
                        type="checkbox"
                        checked={freeOnlyFilter()}
                        onChange={(e) => setFreeOnlyFilter(e.currentTarget.checked)}
                        class="accent-emerald-500"
                      />
                      <span>{t("provider.freeOnly")}</span>
                    </label>
                  </div>
                  <div class="max-h-36 overflow-y-auto space-y-1 pe-1">
                    <For each={filteredFetchedModels().slice(0, 80)}>
                      {(item) => (
                        <button
                          type="button"
                          dir="ltr"
                          onClick={() => setModel(item.id)}
                          class={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left font-mono text-[11px] hover:bg-zinc-800 ${
                            model() === item.id
                              ? "bg-indigo-600/25 text-indigo-200"
                              : "text-zinc-300"
                          }`}
                        >
                          <span class="truncate">{item.id}</span>
                          <Show when={item.is_free}>
                            <span class="shrink-0 rounded bg-emerald-500/20 px-1 py-0.5 text-[9px] font-semibold text-emerald-300">
                              {t("provider.freeBadge")}
                            </span>
                          </Show>
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
              <div class="flex flex-wrap gap-1 pt-1">
                <For each={MODEL_PRESETS}>
                  {(preset) => (
                    <button
                      type="button"
                      onClick={() => setModel(preset)}
                      class="rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
                    >
                      {preset}
                    </button>
                  )}
                </For>
              </div>
            </div>

            <div class="space-y-1">
              <div class="flex items-center justify-between">
                <label
                  for="slot-apikey-input"
                  class="block font-medium text-zinc-300"
                >
                  {t("provider.apiKey")}{" "}
                  <Show when={!editingId()}>
                    <span aria-hidden="true">*</span>
                  </Show>
                </label>
                <button
                  type="button"
                  aria-pressed={showKey()}
                  aria-label={
                    showKey()
                      ? t("provider.hideKeyAria")
                      : t("provider.showKeyAria")
                  }
                  onClick={() => setShowKey((v) => !v)}
                  class="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                >
                  <Show
                    when={showKey()}
                    fallback={<Eye class="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    <EyeOff class="h-3.5 w-3.5" aria-hidden="true" />
                  </Show>
                  <span>
                    {showKey() ? t("provider.hide") : t("provider.show")}
                  </span>
                </button>
              </div>
              <input
                id="slot-apikey-input"
                name="api_key"
                type={showKey() ? "text" : "password"}
                dir="ltr"
                required={!editingId()}
                value={apiKey()}
                onInput={(e) => {
                  setApiKey(e.currentTarget.value);
                  setFormError(null);
                }}
                autocomplete="off"
                autocorrect="off"
                autocapitalize="none"
                spellcheck={false}
                placeholder={
                  editingId()
                    ? t("provider.apiKeyEditPlaceholder")
                    : "sk-or-v1-..."
                }
                class="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
              />
            </div>

            <div class="flex items-start gap-2 rounded border border-zinc-800 bg-zinc-950/70 px-3 py-2">
              <input
                type="checkbox"
                id="slot-session-only"
                name="session_only"
                checked={!persistEncrypted()}
                onChange={(e) => setPersistEncrypted(!e.currentTarget.checked)}
                class="mt-0.5 accent-emerald-500"
              />
              <label
                for="slot-session-only"
                class="cursor-pointer text-[11px] leading-relaxed text-zinc-300"
              >
                {t("provider.sessionOnlyLabel")}
              </label>
            </div>

            <div class="flex items-center justify-end gap-2 pt-1">
              <Show when={editingId()}>
                <button
                  type="button"
                  onClick={resetForm}
                  class="inline-flex min-h-8 items-center rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                >
                  {t("provider.cancelEdit")}
                </button>
              </Show>
              <button
                type="submit"
                disabled={saving()}
                class="inline-flex min-h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
              >
                <Show
                  when={saving()}
                  fallback={<Plus class="h-3.5 w-3.5" aria-hidden="true" />}
                >
                  <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                </Show>
                <span>
                  {editingId()
                    ? t("provider.updateSlot")
                    : t("provider.addSlotBtn")}
                </span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </dialog>
  );
}
