#!/usr/bin/env node

/**
 * NVIDIA Provider Registration
 *
 * The NVIDIA provider is a pi-ai built-in (`providers/all.js` → `nvidiaProvider()`):
 * its 11 chat models, `https://integrate.api.nvidia.com/v1` and its own auth
 * (NVIDIA_API_KEY / interactive login) all come from the installed lib bundle.
 * This registration does not redefine any of that — it only *supplements* the
 * built-in roster with chat models NVIDIA published after the bundle was
 * generated, read from NVIDIA's public model listing during pi's refresh phase.
 *
 * Registration itself is network-free and instant: the roster starts as the
 * built-in one, and `refreshModels` (the same hook `kilo-provider.ts` uses)
 * fills in the newer models later. A listing that fails keeps the last roster —
 * it never shrinks the provider to nothing and never blocks startup.
 *
 * NVIDIA's /v1/models listing mixes chat models with embeddings, safety
 * classifiers, retrievers and calibration tools; only the chat-capable families
 * are merged, mirroring what the built-in catalog itself ships.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ProviderConfig } from "@earendil-works/pi-coding-agent";
import type { Model } from "@earendil-works/pi-ai";
import type { RefreshModelsContext } from "@earendil-works/pi-ai/models";
import { nvidiaProvider } from "@earendil-works/pi-ai/providers/nvidia";

/** Public listing — keyless; the API key is a request-time concern of the built-in auth. */
export const NVIDIA_MODELS_URL = "https://integrate.api.nvidia.com/v1/models";

/** How long a listing fetch may take before it is treated as a failure. */
const LISTING_TIMEOUT_MS = 15000;

/** pi's own fallbacks for model limits the listing does not report (provider-composer modelFromJson). */
const DEFAULT_CONTEXT_WINDOW = 128000;
const DEFAULT_MAX_TOKENS = 16384;

/** The header every built-in NVIDIA model carries. */
const NVIDIA_MODEL_HEADERS = { "NVCF-POLL-SECONDS": "3600" };

/** One row of NVIDIA's public listing — not a pi model config. */
interface NvidiaModelRow {
  id: string;
  object?: string;
  created?: number;
  owned_by?: string;
  context_window?: number;
  model_type?: string;
  supports_structured_output?: boolean;
  supports_thinking?: boolean;
  supports_tools?: boolean;
  supported_endpoints?: string[];
}

/**
 * Chat-capable families in the listing. Everything else — embed*, nvclip,
 * retrievers, *-safety-guard, nemoguard, content-safety, detectors, gliner2-pii,
 * pplx-decider, ising-calibration, starcoder — is not a chat model and must not
 * reach the model picker.
 */
const CHAT_MODEL_PATTERN =
  /^(?:google\/gemma|minimaxai\/|mistralai\/mistral-large|moonshotai\/|nvidia\/cosmos-reason|nvidia\/nemotron-3|poolside\/|stepfun-ai\/|thinkingmachines\/|z-ai\/glm)/;

/**
 * Non-chat markers. The allowlist above is a family match, so it also admits
 * non-chat members of a chat family (`nvidia/nemotron-3.5-embed-1b` is a
 * `nemotron-3` id); these markers exclude them again.
 */
const NON_CHAT_MODEL_PATTERN =
  /(?:embed|retriever|nvclip|guard|safety|detector|pii|decider|ising|calibration|starcoder)/i;

/** Whether a listing id belongs to a chat-capable family. */
export function isChatModelId(id: string): boolean {
  return CHAT_MODEL_PATTERN.test(id) && !NON_CHAT_MODEL_PATTERN.test(id);
}

/** "kimi-k3.1-pro" → "Kimi K3.1 Pro" — readable in the model picker. */
function displayName(id: string): string {
  return id
    .split("/")
    .pop()!
    .split("-")
    .map((part) => (part === "" ? part : part[0].toUpperCase() + part.slice(1)))
    .join(" ");
}

/** Map one listing row onto a pi model config, in the shape the built-in ones use. */
export function rowToModel(row: NvidiaModelRow): Model<"openai-completions"> {
  const contextWindow =
    typeof row.context_window === "number" && row.context_window > 0
      ? row.context_window
      : DEFAULT_CONTEXT_WINDOW;

  return {
    id: row.id,
    name: displayName(row.id),
    api: "openai-completions",
    provider: "nvidia",
    baseUrl: NVIDIA_MODELS_URL.replace(/\/models$/, ""),
    reasoning: row.supports_thinking === true,
    input: row.model_type === "vlm" ? ["text", "image"] : ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow,
    maxTokens: DEFAULT_MAX_TOKENS,
    headers: { ...NVIDIA_MODEL_HEADERS },
    type: "chat",
  };
}

/** Read NVIDIA's public listing. Throws on a non-2xx answer or a malformed body. */
async function fetchNvidiaListing(signal?: AbortSignal): Promise<NvidiaModelRow[]> {
  const response = await fetch(NVIDIA_MODELS_URL, {
    headers: { accept: "application/json" },
    signal: signal ?? AbortSignal.timeout(LISTING_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`listing answered HTTP ${response.status}`);

  const payload: unknown = await response.json();
  const rows = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(rows)) throw new Error("listing carried no data array");

  return rows.filter(
    (row): row is NvidiaModelRow =>
      typeof row === "object" && row !== null && typeof (row as { id?: unknown }).id === "string",
  );
}

/** One entry of a `ProviderConfig.models` roster. */
type RosterModel = NonNullable<ProviderConfig["models"]>[number];

/**
 * Register the built-in NVIDIA provider with its roster supplemented from the
 * live listing. No network happens here: the initial list is the lib's own.
 */
export async function registerNvidiaProvider(api: ExtensionAPI): Promise<void> {
  const base = nvidiaProvider();
  const baseModels = base.getModels();
  const baseIds = new Set(baseModels.map((model: Model<"openai-completions">) => model.id));

  // Last roster known good: the built-in one until a listing succeeds.
  let lastModels: RosterModel[] = [...baseModels];

  const config: ProviderConfig = {
    api: "openai-completions",
    // The header the lib puts on every NVIDIA model. Declared at provider
    // level, not per model: an extension model definition loses its `headers`
    // when the roster is composed (provider-composer's extensionModelFrom-
    // Definition returns `headers: undefined`), and the request-time lookup
    // only sees the models registered here — so per-model headers on a model
    // fetched later would never be sent. Provider-level headers apply to all
    // models of this provider, the lib's own ones included.
    headers: { ...NVIDIA_MODEL_HEADERS },
    models: [...baseModels],
    refreshModels: async (context: RefreshModelsContext): Promise<RosterModel[]> => {
      // Offline / cache-restore phase — keep the last roster without touching the network.
      if (!context?.allowNetwork) return lastModels;

      try {
        const rows = await fetchNvidiaListing(context?.signal);
        const fresh = rows
          .filter((row) => isChatModelId(row.id) && !baseIds.has(row.id))
          .map((row) => rowToModel(row));

        lastModels = [...baseModels, ...fresh];
        return lastModels;
      } catch {
        // A failed listing keeps the last roster (kilo-provider's contract).
        return lastModels;
      }
    },
  };

  api.registerProvider("nvidia", config);
}