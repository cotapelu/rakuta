/**
 * Our Free Model — pi provider extension.
 *
 * Turns the two keyless upstream lanes this repository already documents and
 * drives into pi model providers, so `pi` can select them like any built-in
 * provider: no login, no sign-up, no API key.
 *
 *   ofm-opencode  OpenCode's public free tier (`opencode.ai`) — free models
 *                 behind a pooled public credential plus a client fingerprint.
 *   ofm-kilo      Kilo AI's public gateway free pool (`api.kilo.ai`) — free
 *                 models with no credential whatsoever.
 *   ofm-chain     fallback chains over both lanes: one selectable name whose
 *                 links are tried in order, the first one that answers wins.
 *
 * Both lanes fetch their roster live from the upstream listing on every load
 * (an offline snapshot keeps the models present before the first refresh), and
 * both stream through pi-ai's OpenAI-Completions implementation so tool calls,
 * thinking, usage and cancellation behave exactly like a built-in provider.
 *
 * This module is the wiring only: the chain runtime lives in `./runtime.js` and
 * the `/ofm` command in `./commands.js`, so neither has to be read to
 * understand the other.
 *
 * @module pi-extension/index.js
 */
import { intersectCapabilities, normalizeChains } from './chains.js'
import { readChains } from './chain-store.js'
import { readSaver } from './saver-store.js'
import { activePrompts } from './token-saver/prompts.js'
import { noticeText, shouldNotice, writeAck } from './disclaimer.js'
import { kiloModels, kiloProvider, PROVIDER_ID as KILO_ID } from './kilo.js'
import { opencodeModels, opencodeProvider, PROVIDER_ID as OPENECODE_ID } from './opencode.js'
import { clampLevel, registerChain, registerChains } from './runtime.js'
import { createOfmCommand } from './commands.js'

/**
 * Register the free lanes and the chains. Async on purpose: pi waits for the
 * factory, so the freshly fetched rosters are visible to `pi --list-models` and
 * startup model selection, and the offline snapshot covers a machine with no
 * route upstream.
 */
export default async function (pi: any) {
  const [kilo, opencode, chains] = await Promise.all([kiloModels(), opencodeModels(), Promise.resolve(readChains())])

  pi.registerProvider(KILO_ID, kiloProvider({ models: kilo }))
  pi.registerProvider(OPENECODE_ID, opencodeProvider({ models: opencode }))
  registerChains(pi, chains)

  // The first time these lanes appear on this machine, say what they cost. A
  // session_start handler rather than the factory: the factory cannot show UI,
  // and marking the notice seen without showing it would swallow it in print
  // mode — the next interactive session would stay silent about it.
  pi.on('session_start', (_event: any, ctx: any) => {
    if (ctx?.hasUI !== true || !shouldNotice()) return
    writeAck()
    ctx.ui.notify(noticeText(), 'warning')
  })

  // The prompt families shape how the model *writes*, so they ride the system
  // prompt itself — the one place every lane and every turn observes. Appending
  // rather than replacing is what keeps the user's own instructions intact.
  pi.on('before_agent_start', (event: any) => {
    const saver = readSaver()
    const prompts = activePrompts(saver)
    if (prompts.length === 0) return
    return { systemPrompt: `${event.systemPrompt}\n\n${prompts.map((entry) => entry.text).join('\n\n')}` }
  })

  pi.registerCommand('ofm', createOfmCommand({ pi, chains }))
}

/** Exported for the chain tests, which drive the same routing decision. */
export const internals = { registerChain, clampLevel, intersectCapabilities, normalizeChains }