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
import { kiloProvider, PROVIDER_ID as KILO_ID, staticKiloModels, kiloModels } from './kilo.js'
import { opencodeProvider, PROVIDER_ID as OPENECODE_ID, staticOpencodeModels, opencodeModels } from './opencode.js'
import { clampLevel, registerChain, registerChains } from './runtime.js'
import { createOfmCommand } from './commands.js'
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import type { LaneChatModelConfig } from './model-config.ts'

/**
 * The live roster of one lane, or the offline snapshot when the listing does
 * not answer. The factory waits on this (pi waits for the factory), so both
 * `pi --list-models` and startup model selection see the fresh roster.
 */
async function liveOrStatic(live: () => Promise<any[]>, fallback: () => any[]): Promise<any[]> {
  try {
    const models = await live()
    return models.length > 0 ? models : fallback()
  } catch {
    return fallback()
  }
}

/**
 * Register the free lanes and the chains. The rosters are fetched live (the
 * offline snapshot covers a machine with no route upstream), then the chains
 * are registered against them.
 */
export default async function (pi: ExtensionAPI): Promise<void> {
  const [kilo, opencode] = (await Promise.all([
    liveOrStatic(kiloModels, staticKiloModels),
    liveOrStatic(opencodeModels, staticOpencodeModels),
  ])) as [LaneChatModelConfig[], LaneChatModelConfig[]]
  pi.registerProvider(KILO_ID, kiloProvider({ models: kilo }))
  pi.registerProvider(OPENECODE_ID, opencodeProvider({ models: opencode }))
  registerChains(pi, readChains())
  registerSessionStartHandler(pi as { on: (event: string, handler: (_event: any, ctx: SessionStartCtx) => void) => void })
  registerBeforeAgentStartHandler(pi as { on: (event: string, handler: (event: BeforeAgentStartEvent) => any) => void })
  pi.registerCommand('ofm', createOfmCommand({ pi, chains: readChains() }))
}

type SessionStartCtx = { ui?: { notify: (text: string, type: string) => void } }

function registerSessionStartHandler(pi: { on: (event: string, handler: (_event: any, ctx: SessionStartCtx) => void) => void }): void {
  pi.on('session_start', (_event: any, ctx: SessionStartCtx) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ctx.ui nullish guard intentional
    if (!ctx.ui?.notify || !shouldNotice()) return
    writeAck()
    ctx.ui.notify(noticeText(), 'warning')
  })
}

type BeforeAgentStartEvent = { systemPrompt: string }

function registerBeforeAgentStartHandler(pi: { on: (event: string, handler: (event: BeforeAgentStartEvent) => any) => void }): void {
  pi.on('before_agent_start', (event: BeforeAgentStartEvent) => {
    const saver = readSaver()
    const prompts = activePrompts(saver)
    if (prompts.length === 0) return
    return { systemPrompt: `${event.systemPrompt}\n\n${prompts.map((entry: { text: string }) => entry.text).join('\n\n')}` }
  })
}

/** Exported for the chain tests, which drive the same routing decision. */
export const internals = { registerChain, clampLevel, intersectCapabilities, normalizeChains }