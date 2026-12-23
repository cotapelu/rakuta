/**
 * The Kilo AI public gateway's free pool, as a pi provider.
 *
 * Kilo publishes an OpenAI-compatible gateway whose `isFree` slice answers with
 * no credential at all — no key, no login, no fingerprint gate. That makes this
 * the simplest lane: the adaptations are that the request must carry NO
 * Authorization header (a placeholder token is a 401 here), that the payload is
 * normalised onto the gateway's own parameter vocabulary (`reasoning` rather than
 * `reasoning_effort`, `max_tokens` rather than `max_completion_tokens`), and the
 * same body-shape transport guard the other lane uses.
 *
 * The trade is the gateway's own, and it is stated on the model cards: free-pool
 * prompts may be logged by the upstream provider and used to improve its
 * services. That is a property of the free models, not of this provider.
 *
 * @module pi-extension/kilo.js
 */
import type { LaneChatModelConfig } from "./model-config.ts"
import type { GatewayRow } from "./model-config.ts"
import { openAICompletionsApi, type Api, type AssistantMessageEventStream, type Model, type SimpleStreamOptions, type TranscriptContext } from '@earendil-works/pi-ai/compat'
import type { ProviderConfig, ProviderModelConfig } from '@earendil-works/pi-coding-agent'
import { KILO_BASE, createKiloRoster, fetchKiloListing, staticKiloModels } from './catalog.js'
import { composeFetches, fetchWithoutHeader, restoreAliases, sseGuard } from './lane.js'
import { compressRequest } from './token-saver/index.js'
import { readSaver } from './saver-store.js'
import { recordSavings } from './saver-stats.js'
import { KILO_PROVIDER_ID } from './provider-ids.js'

/** Provider id, also the pi model prefix: `ofm-kilo/<model>`.
 * Single source of truth: provider-ids.ts (keeps kilo ↔ saver-stats acyclic). */
export const PROVIDER_ID = KILO_PROVIDER_ID
export { staticKiloModels }

/**
 * The gateway's roster and its wire-id map.
 *
 * One instance per process, because pi aborts a refresh when the next one
 * starts and the ids already learned must survive that (see
 * `createKiloRoster`).
 */
const roster = createKiloRoster()

/**
 * Normalise one payload onto the gateway's parameter set.
 *
 * pi-ai sends OpenAI's `reasoning_effort`; this gateway's rows declare
 * OpenRouter's `reasoning` object, where the off rung is `{enabled:false}` rather
 * than an absent field — the `'off'` sentinel comes from the model's
 * `thinkingLevelMap` (see catalog.kiloEffortMap). The gateway is listed as
 * OpenAI-compatible but is not OpenAI-complete, so the rename happens here
 * rather than through compat flags, which would apply to a provider pi shares
 * with other lanes.
 */
export function normalizeKiloPayload(params: unknown, model: Model<Api>): unknown {
  const p = params as Record<string, unknown>
  const effort = p['reasoning_effort']
  delete p['reasoning_effort']
  const supported = model.reasoning === true
  if (effort === 'off' && supported) {
    p['reasoning'] = { enabled: false }
    return p
  }
  if (supported && typeof effort === 'string' && effort !== '') {
    p['reasoning'] = { effort }
    p['include_reasoning'] = true
  }
  // The gateway ignores unknown OpenAI fields; drop the ones no row declares so
  // a strict validation on its side can never 400 the turn.
  delete p['store']
  delete p['stream_options']
  delete p['prompt_cache_key']
  delete p['prompt_cache_retention']
  return p
}

/**
 * One turn on the free pool, with the Authorization header stripped on the wire.
 *
 * The token saver runs last, after the gateway's own payload normalisation and
 * after the wire id is stamped, so the bytes it counts describe the body that
 * actually ships.
 */
export function streamKilo(model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions): AssistantMessageEventStream {
  const wireId = roster.wireId(model.id)
  const inner = openAICompletionsApi().streamSimple(
    { ...model, baseUrl: KILO_BASE, api: 'openai-completions' },
    context,
    {
      ...options,
      headers: { authorization: 'Bearer public' },
      fetch: composeFetches(options?.fetch ?? fetch, fetchWithoutHeader('authorization'), sseGuard),
      onPayload: buildKiloOnPayloadHandler(options, wireId) as unknown as (payload: unknown, model: Model<Api>) => unknown,
    },
  )
  return restoreAliases(inner, null) as unknown as AssistantMessageEventStream
}

function buildKiloOnPayloadHandler(options: SimpleStreamOptions | undefined, wireId: string): (params: Record<string, unknown>, current: Record<string, unknown>) => any {
  return async (params: Record<string, unknown>, current: Record<string, unknown>) => {
    const replaced = await options?.onPayload?.(params, current as unknown as Model<Api>)
    const payload: Record<string, unknown> = (replaced ?? params) as Record<string, unknown>
    payload['model'] = wireId
    const saver = readSaver() as { rtk?: boolean }
    if (saver.rtk) recordSavings(PROVIDER_ID, compressRequest(payload, 'chat', { enabled: true }).stats)
    return normalizeKiloPayload(payload, wireId as unknown as Model<Api>);
  }
}

/**
 * Free models the gateway currently serves.
 *
 * The listing can fail (rate-limited, 5xx, or pi aborting a superseded
 * refresh) while chat still works; a turn dispatched from the last roster it
 * served keeps its upstream spelling instead of carrying pi's safe id, so the
 * gateway never answers "model not found" on a lane that is up. Only a listing
 * that answers with an empty free slice falls back to the offline snapshot.
 */
export async function kiloModels({ signal }: { signal?: AbortSignal } = {}): Promise<LaneChatModelConfig[]> {
  try {
    const listing = await fetchKiloListing(signal)
    const rows = Array.isArray(listing) ? listing : (listing !== null && typeof listing === 'object' && Array.isArray((listing as { data?: unknown }).data) ? (listing as { data: unknown }).data as unknown[] : [])
    return roster.accept(rows as unknown as GatewayRow[])
  } catch {
    return roster.degrade()
  }
}

/** Registration payload for `pi.registerProvider`. */
export function kiloProvider({ models }: { models: LaneChatModelConfig[] }): ProviderConfig {
  return {
    name: 'Our Free Model · Kilo',
    baseUrl: KILO_BASE,
    api: 'ofm-free-api',
    apiKey: 'public',
    models: models as unknown as ProviderModelConfig[],
    refreshModels: ((_context: { signal?: AbortSignal }) => kiloModels(_context)) as unknown as (context: any) => Promise<ProviderModelConfig[]>,
    streamSimple: streamKilo,
  }
}
