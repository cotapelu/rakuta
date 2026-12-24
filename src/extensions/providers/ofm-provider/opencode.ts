/**
 * The OpenCode anonymous free lane, as a pi provider.
 *
 * Upstream serves a free tier behind a *pooled public* credential
 * (`Authorization: Bearer public`) and a client fingerprint (see
 * ./fingerprint.js). No account, no key, no login — the secret is public and the
 * gate is the fingerprint. This module borrows pi's own OpenAI-Completions
 * implementation (message conversion, tool-call assembly, usage accounting,
 * cancellation) and only rewrites what the gate fingerprints: headers, the
 * outgoing payload, and the response-side un-aliasing of the caller's tools the
 * fingerprint had to rename out of the gate slots.
 *
 * @module pi-extension/opencode.js
 */
import type { LaneChatModelConfig } from "./model-config.ts"
import { openAICompletionsApi, type Api, type AssistantMessageEventStream, type Model, type SimpleStreamOptions, type TranscriptContext } from '@earendil-works/pi-ai/compat'
import type { ProviderConfig, ProviderModelConfig } from '@earendil-works/pi-coding-agent'
import { applyFingerprint, gatewayHeaders, sessionFor } from './fingerprint.js'
import {
  OPENECODE_CHAT_BASE,
  fetchOpencodeListing,
  opencodeModel,
  staticOpencodeModels,
} from './catalog.js'
import { composeFetches, restoreAliases, rotateOnQuota, sessionSeedOf, sseGuard } from './lane.js'
import { compressRequest } from './token-saver/index.js'
import { readSaver } from './saver-store.js'
import { recordSavings } from './saver-stats.js'
import { OPENCODE_PROVIDER_ID } from './provider-ids.js'

/** Provider id, also the pi model prefix: `ofm-opencode/<model>`.
 * Single source of truth: provider-ids.ts (keeps opencode ↔ saver-stats acyclic). */
export const PROVIDER_ID = OPENCODE_PROVIDER_ID
export { staticOpencodeModels }

/** DeepSeek v4 sometimes leaks DSML control markup into visible text. */
const DSML_FAMILY = /deepseek/i

/**
 * One turn on the free lane.
 *
 * Four adaptations, all upstream-mandated:
 *  - the fingerprint headers (v2 UA, four session headers, `Bearer public`);
 *  - the payload fingerprint (verbatim `read`/`shell` tools, the `<env>` block,
 *    the identity-metered tool renames, no `tool_choice: 'none'`);
 *  - the response-side un-aliasing (and the DSML scrub for DeepSeek v4);
 *  - the transport guard that reads a mislabelled or non-SSE 200 body by shape
 *    instead of dropping the turn;
 *  - the token saver, when the user switched it on: tool results are compacted
 *    *after* the fingerprint, so the bytes counted describe the body that
 *    actually ships (and the fingerprint's rename map still matches it).
 */
export function streamOpencode(model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions): AssistantMessageEventStream {
  const seed = sessionSeedOf(options)
  const aliases = new Map<string, string>()
  const headers = gatewayHeaders({ session: sessionFor(seed), stream: true })
  const inner = openAICompletionsApi().streamSimple(
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- baseUrl nullish fallback intentional
    { ...model, baseUrl: model.baseUrl ?? OPENECODE_CHAT_BASE, api: 'openai-completions' },
    context,
    { ...options, headers, fetch: composeFetches(options?.fetch ?? fetch, sseGuard), onPayload: buildOnPayloadHandler(options, aliases) },
  )
  return restoreAliases(inner, aliases, {
    onEvent: (event) => rotateOnQuota(event, seed),
    scrubDsml: DSML_FAMILY.test(String(model.id)),
  }) as unknown as AssistantMessageEventStream
}

function buildOnPayloadHandler(options: SimpleStreamOptions | undefined, aliases: Map<string, string>): (params: any, current: any) => any {
  return async (params: any, current: any) => {
    const replaced = await options?.onPayload?.(params, current as Model<Api>)
    const body = applyFingerprint((replaced ?? params) as Record<string, unknown>, { aliases })
    if (!readSaver().rtk) return body as unknown
    recordSavings(PROVIDER_ID, compressRequest(body, 'chat', { enabled: true }).stats)
    return body as unknown
  }
}

/** Free models the gateway currently serves, or the offline snapshot on failure. */
export async function opencodeModels({ signal }: { signal?: AbortSignal } = {}): Promise<LaneChatModelConfig[]> {
  try {
    const listing = await fetchOpencodeListing(signal)
    const rows = listing ?? []
    const models = rows.map(opencodeModel).filter(Boolean) as LaneChatModelConfig[]
    return models.length > 0 ? models : staticOpencodeModels()
  } catch {
    return staticOpencodeModels()
  }
}

/** Registration payload for `pi.registerProvider`. */
export function opencodeProvider({ models }: { models: LaneChatModelConfig[] }): ProviderConfig {
  return {
    name: 'Our Free Model · OpenCode',
    baseUrl: OPENECODE_CHAT_BASE,
    api: 'ofm-free-api',
    // The pooled public credential this lane publishes; not a per-user secret.
    apiKey: 'public',
    models: models as unknown as ProviderModelConfig[],
    refreshModels: ((_context: { signal?: AbortSignal }) => {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- signal nullish guard intentional
      const signal = _context.signal
      return opencodeModels(signal !== undefined ? { signal } : {})
    }) as unknown as (context: any) => Promise<ProviderModelConfig[]>,
    streamSimple: streamOpencode,
  }
}
