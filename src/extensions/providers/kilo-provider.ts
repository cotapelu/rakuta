#!/usr/bin/env node

/**
 * Kilo Provider Registration
 *
 * Registers Kilo Gateway as an API key provider.
 * Users can authenticate via /login → "Use an API key" → kilo.
 *
 * Environment variable: KILO_API_KEY
 * API endpoint: https://api.kilo.ai/v1
 *
 * Two sources are combined:
 *   1. Build-time generated roster from models.dev (KILO_MODELS_ALL) — always
 *      available, even offline.
 *   2. Live fetch from Kilo's own gateway listing (https://api.kilo.ai/api/gateway/models)
 *      at runtime, so models added after the last build are present and pricing /
 *      context limits stay current. Live rows are merged on top of the build-time
 *      roster (new ids added, existing ids updated).
 */

import type { ExtensionAPI, ProviderConfig, ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { KILO_MODELS_ALL } from "./models/index.js";

export const KILO_BASE_URL = "https://api.kilo.ai/api/gateway";
export const KILO_MODELS_URL = `${KILO_BASE_URL}/models`;

const DEFAULT_CONTEXT_WINDOW = 4096;
const DEFAULT_MAX_TOKENS = 4096;
const PER_MILLION = 1_000_000;
const FETCH_TIMEOUT_MS = 20000;
const KILO_ID = "kilo";
const LISTING_ERROR_PREVIEW_LENGTH = 200;

/**
 * One row of the gateway listing. The upstream API is untyped JSON, so only
 * the fields this mapper reads are named; everything else stays optional.
 */
interface KiloGatewayRow {
  id?: unknown;
  name?: unknown;
  isFree?: unknown;
  pricing?: Record<string, unknown>;
  architecture?: { input_modalities?: unknown };
  supported_parameters?: unknown;
  context_length?: unknown;
  top_provider?: { context_length?: unknown; max_completion_tokens?: unknown; max_tokens?: unknown };
}

/**
 * The mapped model config this provider hands to the model registry.
 *
 * `ProviderModelConfig` is a union of chat/image/classifier shapes, so a
 * mapping that only fills in the chat fields has to narrow: type it as the chat
 * variant so the extra chat fields stay known instead of collapsing to the
 * union's common denominator.
 */
type ChatModelConfig = Extract<ProviderModelConfig, { type?: string; reasoning: boolean }>;

type KiloModelConfig = Omit<ChatModelConfig, 'input' | 'cost'> & {
  /** Kilo advertises text and image inputs; the host wants that same union. */
  input: ("text" | "image")[];
  /** Per-1M figures, which is the host's cost convention. */
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
};

/** The listing envelope: rows live under `data`. */
interface KiloListingPayload {
  data?: unknown;
}

/** Convert a per-token pricing string (e.g. "0.000004") into a per-1M figure. */
function perMillion(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return n * PER_MILLION;
}

function getInputModalities(row: KiloGatewayRow): string[] {
  const mods = row.architecture?.input_modalities;
  return Array.isArray(mods) ? mods.filter((m): m is string => typeof m === 'string') : [];
}

function hasVision(inputMods: string[]): boolean {
  return inputMods.includes('image');
}

function getSupportedParameters(row: KiloGatewayRow): string[] {
  const params = row.supported_parameters;
  return Array.isArray(params) ? params.filter((p): p is string => typeof p === 'string') : [];
}

function hasReasoning(params: string[]): boolean {
  return params.includes('reasoning') || params.includes('reasoning_effort');
}

function getContextWindow(row: KiloGatewayRow): number {
  if (typeof row.context_length === 'number' && row.context_length !== 0) return row.context_length;
  const topWindow = row.top_provider?.context_length;
  return typeof topWindow === 'number' ? topWindow : DEFAULT_CONTEXT_WINDOW;
}

function getMaxTokens(row: KiloGatewayRow): number {
  const completion = row.top_provider?.max_completion_tokens;
  if (typeof completion === 'number' && completion !== 0) return completion;
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- top_provider nullish guard intentional
  const plain = row?.top_provider?.max_tokens;
  return typeof plain === 'number' ? plain : DEFAULT_MAX_TOKENS;
}

function buildCost(pricing: Record<string, unknown> | undefined): { input: number; output: number; cacheRead: number; cacheWrite: number } {
  return {
    input: perMillion(pricing?.["prompt"]),
    output: perMillion(pricing?.["completion"]),
    cacheRead: perMillion(pricing?.["input_cache_read"]),
    cacheWrite: perMillion(pricing?.["input_cache_write"]),
  };
}

/**
 * Map one Kilo gateway listing row onto pi's model config.
 *
 * Returns `null` for a row that carries no usable id and for the free pool,
 * which belongs to the `ofm-kilo` lane rather than the paid roster; callers
 * filter the nulls. The signature stays `any` because `any | null` is a
 * redundant union — the linter rejects it and it buys nothing over the
 * documented contract below.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function kiloRowToModel(row: KiloGatewayRow | null | undefined): KiloModelConfig | null {
  if (!row) return null
  const rowId = row.id
  if (typeof rowId !== 'string' || rowId.trim() === '') return null
  if (row.isFree === true) return null

  return buildKiloRowModel(rowId, row)
}

function buildKiloRowModel(rowId: string, row: KiloGatewayRow): KiloModelConfig {
  const props = buildKiloRowProps(row)

  return {
    id: rowId,
    baseUrl: KILO_BASE_URL,
    api: 'openai-completions',
    ...props,
  }
}

function buildKiloRowProps(row: KiloGatewayRow): {
  name: string;
  reasoning: boolean;
  input: ("image" | "text")[];
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
  contextWindow: number;
  maxTokens: number;
} {
  const inputMods = getInputModalities(row);
  const vision = hasVision(inputMods);
  const params = getSupportedParameters(row);
  const reasoning = hasReasoning(params);
  const pricing = row.pricing ?? {};
  const contextWindow = getContextWindow(row);
  const maxTokens = getMaxTokens(row);
  const id = row.id ?? '';
  const name = typeof row.name === 'string' && row.name ? row.name : (typeof id === "string" ? id : JSON.stringify(id));

  return buildKiloRowPropsResult(name, reasoning, visionInput(vision), buildCost(pricing), contextWindow, maxTokens);
}

function buildKiloRowPropsResult(
  name: string,
  reasoning: boolean,
  input: ("image" | "text")[],
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number },
  contextWindow: number,
  maxTokens: number,
): {
  name: string;
  reasoning: boolean;
  input: ("image" | "text")[];
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
  contextWindow: number;
  maxTokens: number;
} {
  return { name, reasoning, input, cost, contextWindow, maxTokens };
}

function visionInput(vision: boolean): ("image" | "text")[] {
  return vision ? ["text", "image"] : ["text"];
}

/** Fetch the paid roster live from Kilo's gateway. Throws on failure. */
export async function fetchKiloModels(signal?: AbortSignal): Promise<KiloModelConfig[]> {
  const response = await fetch(KILO_MODELS_URL, {
    headers: { accept: "application/json" },
    signal: signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const text = await response.text();
  // Status BEFORE parse: an error page is usually not JSON, and reporting
  // "listing was not JSON" for a 503 throws away the only useful field. The
  // JSON error below is still reachable — for a 200 whose body is not JSON.
  if (!response.ok) throw new Error(`listing answered HTTP ${response.status}: ${text.slice(0, LISTING_ERROR_PREVIEW_LENGTH)}`);
  let payload: KiloListingPayload;
  try {
    payload = JSON.parse(text) as KiloListingPayload;
  } catch {
    throw new Error(`listing was not JSON: ${text.slice(0, LISTING_ERROR_PREVIEW_LENGTH)}`);
  }
  const data = payload?.data
  const rows: KiloGatewayRow[] = Array.isArray(data) ? (data as KiloGatewayRow[]) : []
  return rows.map(kiloRowToModel).filter((model): model is KiloModelConfig => model !== null);
}

/** Merge build-time roster with live rows: add new ids, update existing ones. */
function mergeRosters(base: KiloModelConfig[], live: KiloModelConfig[]): ProviderModelConfig[] {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- cost nullish guard intentional
  const merged = base.map((m) => ({ ...m, ...(m.cost ? { cost: { ...m.cost } } : {}) }));
  const byId = new Map(merged.map((m) => [m.id, m]));
  for (const lm of live) {
    const existing = byId.get(lm.id);
    if (existing) {
      mergeExistingEntry(existing, lm);
      } else {
        const added = { ...lm };
        merged.push(added);
        byId.set(lm.id, added);
      }
  }
  return merged;
}

function mergeExistingEntry(existing: KiloModelConfig, lm: KiloModelConfig): void {
  Object.assign(existing, {
    name: lm.name,
    baseUrl: lm.baseUrl ?? existing.baseUrl,
    reasoning: lm.reasoning,
    input: lm.input,
    cost: lm.cost,
    contextWindow: lm.contextWindow,
    maxTokens: lm.maxTokens,
  });
}

export function registerKiloProvider(api: ExtensionAPI): Promise<void> {
  api.registerProvider(KILO_ID, buildKiloProviderConfig());
  return Promise.resolve();
}

function buildKiloProviderConfig(): ProviderConfig {
  const baseModels: KiloModelConfig[] = (KILO_MODELS_ALL as KiloModelConfig[]).map((m) => ({
    ...m,
    baseUrl: m.baseUrl ?? "https://api.kilo.ai/api/gateway",
  }));

  return {
    baseUrl: "https://api.kilo.ai/api/gateway",
    apiKey: "$KILO_API_KEY",
    api: "openai-completions",
    models: baseModels,
    refreshModels: buildKiloRefreshModels(baseModels),
  };
}

function buildKiloRefreshModels(baseModels: KiloModelConfig[]): NonNullable<ProviderConfig['refreshModels']> {
  return async (context: { signal?: AbortSignal }) => {
    try {
      const liveModels = await fetchKiloModels(context.signal);
      if (liveModels.length > 0) return mergeRosters(baseModels, liveModels);
    } catch {
      /* fall through */
    }
    return baseModels;
  };
}
