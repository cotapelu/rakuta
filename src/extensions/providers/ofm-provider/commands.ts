// eslint-disable max-lines
/**
 * The `/ofm` slash command.
 *
 * Extracted from the extension factory, which had grown a single ~270-line
 * handler with a complexity far past the quality budget. Each verb is now a
 * named function with one job, and the repeated "write the file, resync the
 * live list, re-register the chain" dance happens once in `applyChainEdit`
 * instead of five near-identical copies.
 *
 * Every message string is preserved verbatim from the original handler: they
 * are what a user reads after a typo, and a rewritten message is a silent
 * regression this module cannot test against.
 *
 * @module pi-extension/ofm/commands.js
 */

import {
  buildChainEdit,
  chainByName,
  chainId,
  evaluateAdd,
  parseChainAdd,
  parseChainSetLinks,
  parseLinkList,
} from './chains.js'
import { readChains, writeChains } from './chain-store.js'
import { readSaver, writeSaver } from './saver-store.js'
import { allSavings } from './saver-stats.js'
import { describeSavings } from './token-saver/index.js'
import { CAVEMAN_LEVELS, OFF, PONYTAIL_LEVELS } from './token-saver/prompts.js'
import { createLogger } from '../../utils/logger.js'

const log = createLogger('ofm-provider')
import { kiloModels, kiloProvider, PROVIDER_ID as KILO_ID } from './kilo.js'
import { opencodeModels, opencodeProvider, PROVIDER_ID as OPENECODE_ID } from './opencode.js'
import { describeChains, registerChain, registerChains, resolveLink, unregisterChain } from './runtime.js'

/** The sticky-limit range `/ofm chain set sticky` accepts. */
const MIN_STICKY_LIMIT = 1;
const MAX_STICKY_LIMIT = 16;

/** What every verb of the command works against. */
interface OfmCommandState {
  pi: any
  /** The live chain list, mutated in place so the factory's array stays current. */
  chains: any[]
  /** The command context, which doubles as the link resolver via its registry. */
  ctx: any
}

/** The state a command is registered with: the parts that outlive one turn. */
export interface OfmCommandBase {
  pi: any
  chains: any[]
}

/** The three ways `/ofm chain set` can be spelled, echoed back on a typo. */
const CHAIN_SET_USAGE =
  'usage: /ofm chain set <id|name> links <a> | <b>\n' +
  '       /ofm chain set <id|name> strategy fallback|round-robin[:sticky]\n' +
  '       /ofm chain set <id|name> sticky <n>'

/**
 * Whether a link resolves *right now*, the question `evaluateAdd` asks.
 *
 * Resolving is a registry lookup that can throw if a provider's own roster is
 * half-initialised, so it is behind the same guard `evaluateAdd` uses.
 */
const resolvesNow = (state: OfmCommandState) =>
  (address: string) => resolveLink(state.ctx, address) !== undefined

/** Replace the live list in place with what was just written to disk. */
function syncChains(state: OfmCommandState, stored: any[]) {
  state.chains.length = 0
  state.chains.push(...stored)
}

/**
 * Persist an edit to one chain, resync the live list, and re-register it.
 *
 * A disabled chain stays unregistered — re-registering it would put a model
 * back in the picker the user just switched off.
 *
 * @returns the stored chain, so callers can report what actually landed.
 */
function applyChainEdit(state: OfmCommandState, target: any, next: any) {
  const stored = writeChains(state.chains.map((chain: any) => (chain.id === target.id ? next : chain)))
  syncChains(state, stored)
  const updated = stored.find((chain: any) => chain.id === target.id)
  if (updated?.enabled !== false) registerChain(state.pi, updated, state.ctx)
  return updated
}

/** `live/hirtered + the dead ones named`, or empty when every link resolves. */
function deadSuffix(check: any) {
  return check.dead.length > 0 ? ` — not resolving right now: ${check.dead.join(', ')}` : ''
}

/** `links live`, for the confirmation a chain command prints. */
function liveSuffix(live: number, total: number, strategy: string, stickyLimit: number) {
  return `${live}/${total} links live (${strategy}${stickyLimit > 1 ? `:${stickyLimit}` : ''})`
}

/** Look a chain up, or tell the user which name missed and say we did nothing. */
function findChain(state: OfmCommandState, query: string, notify: (message: string) => void) {
  const target = chainByName(state.chains, query)
  if (target === undefined) {
    notify(`no chain named "${query}"`)
    return undefined
  }
  return target
}

/** `/ofm chain add <name> | <link> | ... [| strategy]` */
function addChain(state: OfmCommandState, rest: string, notify: (message: string) => void) {
  const parsed = parseChainAdd(rest.replace(/^add\s+/i, ''))
  if (parsed.error !== undefined) {
    notify(`${parsed.error}\ne.g. /ofm chain add My Chain | ofm-kilo/reflection-beam-free | ofm-opencode/beam-free | round-robin:2`)
    return
  }
  // Check the links against the live registry before storing: a dead one is
  // usually a typo, and the alternative is discovering it mid-turn.
  const check = evaluateAdd(parsed, resolvesNow(state))
  if (!check.ok) {
    notify(check.error ?? '')
    return
  }
  const id = chainId(parsed.name)
  const stored = writeChains([...state.chains, { id, name: parsed.name, models: parsed.models, strategy: parsed.strategy, stickyLimit: parsed.stickyLimit }])
  syncChains(state, stored)
  registerChains(state.pi, stored, state.ctx)
  notify(`chain ${id} added with ${liveSuffix(check.live.length, parsed.models.length, parsed.strategy, parsed.stickyLimit)}${deadSuffix(check)}`)
}

/** One editor turn: either the user backed out, a bad link, or the edit. */
type EditDraft =
  | { cancelled: true }
  | { error: string }
  | { name: string; links: string[]; strategy: string; stickyLimit: number }

/**
 * Walk the chain editor, collecting one field at a time.
 *
 * Split out of the edit verb so the wizard's five cancellation points do not
 * nest into an arrow. Any prompt answering `undefined` means the user backed
 * out, and every exit says so — silence would read as a failed edit.
 */
async function collectEdits(ctx: any, target: any): Promise<EditDraft> {
  const name = await ctx.ui.input('Chain name', target.name)
  if (name === undefined) return { cancelled: true } as const
  const linksText = await ctx.ui.editor('One link per line (provider/model)', target.models.join('\n'))
  if (linksText === undefined) return { cancelled: true } as const
  const parsedLinks = parseLinkList(linksText)
  if (parsedLinks.bad !== undefined) {
    return { error: `"${parsedLinks.bad}" is not a provider/model link — nothing changed` } as const
  }
  const strategy = await ctx.ui.select('Strategy for this chain', ['fallback', 'round-robin'])
  if (strategy === undefined) return { cancelled: true } as const
  let stickyLimit = target.stickyLimit
  if (strategy === 'round-robin') {
    const answer = await ctx.ui.input('Sticky turns per link (1-16)', String(stickyLimit))
    if (answer === undefined) return { cancelled: true } as const
    stickyLimit = Number(answer.trim())
  }
  return { name, links: parsedLinks.links, strategy, stickyLimit } as const
}

/** Run the wizard and build the next chain, or report why it stopped. */
/** Turn one wizard round into either a built chain edit or the reason it stopped. */
function buildFromWizard(
  state: OfmCommandState,
  target: any,
  collected: any,
  notify: (message: string) => void,
): { stop: true } | { built: any } {
  const stop = wizardStopReason(collected, notify)
  if (stop !== undefined) return { stop: true }
  const built = buildChainEdit({ current: target, name: collected.name, links: collected.links, strategy: collected.strategy, stickyLimit: collected.stickyLimit })
  if (built.error !== undefined) {
    notify(built.error)
    return { stop: true }
  }
  return { built }
}

/** The reason a wizard round produced no edit, or undefined when it did. */
function wizardStopReason(collected: any, notify: (message: string) => void): true | undefined {
  if ('error' in collected) {
    notify(collected.error)
    return true
  }
  if ('cancelled' in collected) {
    notify('edit cancelled — nothing changed')
    return true
  }
  return undefined
}

async function collectWizardEdits(
  state: OfmCommandState,
  target: any,
  notify: (message: string) => void,
): Promise<{ stop: true } | { built: any }> {
  const collected = await collectEdits(state.ctx, target)
  return buildFromWizard(state, target, collected, notify)
}

/**
 * Everything that can stop the wizard before it writes, as one guard.
 * @returns the validated edit, or { stop: true } after the explainer was sent.
 */
/** The headless hint, plus the log+nofify pair that makes sure it is seen. */
function refuseHeadlessChainEditor(state: OfmCommandState, notify: (message: string) => void): { stop: true } {
  const hint = 'the chain editor needs an interactive session; use /ofm chain set <id> links|strategy|sticky, or edit ~/.our-free-model/chains.json'
  // The hint goes to the log as well as the notify helper (which is gated on
  // hasUI): a headless session is exactly the one that would swallow it.
  // `warn`, not `info`: it is guidance the user must see, and `warn` is the
  // level the default PI_LOG_LEVEL surfaces. `info` is gated quiet by default
  // (Cycle 38 removed the ungated console echo that used to leak it to stdout).
  log.warn(hint)
  notify(hint)
  return { stop: true }
}

async function collectChainEdit(
  state: OfmCommandState,
  words: string[],
  notify: (message: string) => void,
): Promise<{ stop: true } | { target: any; built: any; check: any }> {
  const query = words.slice(2).join(' ')
  const target = findChain(state, query, notify)
  if (target === undefined) return { stop: true }
  if (!state.ctx.hasUI) return refuseHeadlessChainEditor(state, notify)
  const wizard = await collectWizardEdits(state, target, notify)
  if ('stop' in wizard) return { stop: true }
  const check = evaluateAdd({ models: wizard.built.chain.models }, resolvesNow(state))
  if (!check.ok) {
    notify(check.error ?? '')
    return { stop: true }
  }
  return { target, built: wizard.built, check }
}

/** `/ofm chain edit <id|name>` — the guided wizard over one chain. */
async function editChain(state: OfmCommandState, words: string[], notify: (message: string) => void) {
  const outcome = await collectChainEdit(state, words, notify)
  if ('stop' in outcome) return
  const { target, built, check } = outcome
  applyChainEdit(state, target, built.chain)
  notify(`chain ${target.id} updated: ${liveSuffix(check.live.length, built.chain.models.length, built.chain.strategy, built.chain.stickyLimit)}${deadSuffix(check)}`)
}

/** `/ofm chain set <id|name> links <a> | <b>` */
function setChainLinks(setInput: string, state: OfmCommandState, notify: (message: string) => void) {
  const parsed = parseChainSetLinks(setInput)
  if (parsed.error !== undefined) return false
  const named = chainByName(state.chains, parsed.target)
  if (named === undefined) return false
  const check = evaluateAdd(parsed, resolvesNow(state))
  if (!check.ok) {
    notify(check.error ?? '')
    return true
  }
  applyChainEdit(state, named, { ...named, models: parsed.models })
  notify(`chain ${named.id} now links ${check.live.length}/${parsed.models.length} live${deadSuffix(check)}`)
  return true
}

type ChainFieldPatch = { strategy?: string; stickyLimit?: number }

function parseStrategyValue(value: string): { strategy: string; stickyLimit?: number } | null {
  const parsed = /^(fallback|round-robin)(?::([1-9][0-9]{0,3}))?$/i.exec(value.trim())
  if (parsed === null) return null
  return {
    strategy: parsed[1].toLowerCase(),
    stickyLimit: parsed[2] === undefined ? undefined : Math.min(MAX_STICKY_LIMIT, Number(parsed[2])),
  }
}

function parseStickyValue(value: string): { stickyLimit: number } | null {
  const sticky = Number(value.trim())
  if (!Number.isInteger(sticky) || sticky < MIN_STICKY_LIMIT || sticky > MAX_STICKY_LIMIT) return null
  return { stickyLimit: sticky }
}

function buildChainFieldPatch(
  field: string,
  value: string,
  named: any,
): ChainFieldPatch | null {
  if (field.toLowerCase() === 'strategy') {
    const parsed = parseStrategyValue(value)
    if (parsed === null) return null
    return { strategy: parsed.strategy, stickyLimit: parsed.stickyLimit ?? named.stickyLimit }
  }
  const parsed = parseStickyValue(value)
  if (parsed === null) return null
  return parsed
}

function resolveChainFieldState(
  named: any,
  patch: ChainFieldPatch | null,
): { shown: string; sticky: number } {
  if (!patch) return { shown: named.strategy, sticky: named.stickyLimit }
  const shown = patch.strategy ?? named.strategy
  const sticky = patch.stickyLimit ?? named.stickyLimit
  return { shown, sticky }
}

/** `/ofm chain set <id|name> strategy <…>` and `… sticky <n>` */
const CHAIN_SET_GROUP_TARGET = 1;
const CHAIN_SET_GROUP_FIELD = 2;
const CHAIN_SET_GROUP_VALUE = 3;

function setChainField(setInput: string, state: OfmCommandState, notify: (message: string) => void) {
  const match = /^([^\s]+)\s+(strategy|sticky)\s+(.+)$/i.exec(setInput)
  const named = match !== null ? chainByName(state.chains, match[CHAIN_SET_GROUP_TARGET]) : undefined
  if (match === null || named === undefined) {
    notify(CHAIN_SET_USAGE)
    return
  }

  const patch = buildChainFieldPatch(match[CHAIN_SET_GROUP_FIELD], match[CHAIN_SET_GROUP_VALUE], named)
  if (patch === null) {
    notifyRejectedField(match[CHAIN_SET_GROUP_FIELD], notify)
    return
  }

  const updated = applyChainEdit(state, named, { ...named, ...patch })
  const state2 = resolveChainFieldState(updated ?? named, patch)
  notify(`chain ${named.id} updated (${state2.shown}${state2.sticky > 1 ? `:${state2.sticky}` : ''})`)
}

/** Why a `strategy`/`sticky` patch was refused — the field decides the message. */
function notifyRejectedField(field: string, notify: (message: string) => void): void {
  if (field.toLowerCase() === 'strategy') {
    notify('strategy must be fallback or round-robin, optionally round-robin:<sticky>')
  } else {
    notify('sticky must be 1..16')
  }
}

/** `/ofm chain set …`, whichever of the three shapes the user typed. */
function setChain(setInput: string, state: OfmCommandState, notify: (message: string) => void) {
  if (/^\S+\s+links\s+/i.test(setInput) && setChainLinks(setInput, state, notify)) return
  setChainField(setInput, state, notify)
}

/** `/ofm chain remove <id|name>` */
function removeChain(words: string[], state: OfmCommandState, notify: (message: string) => void) {
  const target = findChain(state, words.slice(2).join(' '), notify)
  if (target === undefined) return
  syncChains(state, writeChains(state.chains.filter((chain: any) => chain.id !== target.id)))
  unregisterChain(state.pi, target)
  notify(`chain ${target.id} removed`)
}

/** `/ofm chain enable|disable <id|name>` */
function toggleChain(words: string[], state: OfmCommandState, notify: (message: string) => void) {
  const enable = words[1].toLowerCase() === 'enable'
  const target = findChain(state, words.slice(2).join(' '), notify)
  if (target === undefined) return
  const stored = writeChains(state.chains.map((chain: any) => (chain.id === target.id ? { ...chain, enabled: enable } : chain)))
  syncChains(state, stored)
  const updated = stored.find((chain: any) => chain.id === target.id)
  if (enable) registerChain(state.pi, updated, state.ctx)
  else unregisterChain(state.pi, target)
  notify(`chain ${target.id} ${enable ? 'enabled' : 'disabled'}`)
}

/** Every verb under `chain`, dispatched on the second word. */
async function runChainCommand(state: OfmCommandState, words: string[], rest: string, notify: (message: string) => void) {
  const verb = (words[1] ?? 'list').toLowerCase()
  if (verb === 'add') return addChain(state, rest, notify)
  if (verb === 'edit') return editChain(state, words, notify)
  if (verb === 'set') return setChain(rest.replace(/^set\s+/i, '').trim(), state, notify)
  if (verb === 'remove') return removeChain(words, state, notify)
  if (verb === 'enable' || verb === 'disable') return toggleChain(words, state, notify)
  notify(describeChains(state.ctx, state.chains))
}

/** `/ofm refresh` — re-read both rosters from upstream. */
async function refreshLanes(state: OfmCommandState, notify: (message: string) => void) {
  const [nextKilo, nextOpencode] = await Promise.all([kiloModels(), opencodeModels()])
  state.pi.unregisterProvider(KILO_ID)
  state.pi.unregisterProvider(OPENECODE_ID)
  state.pi.registerProvider(KILO_ID, kiloProvider({ models: nextKilo }))
  state.pi.registerProvider(OPENECODE_ID, opencodeProvider({ models: nextOpencode }))
  notify(`refreshed: ofm-kilo ${nextKilo.length} models · ofm-opencode ${nextOpencode.length} models`)
}

/** `/ofm saver` with no verb: every switch plus the last reading, so "is it
 *  doing anything" does not need a second command. */
function showSaver(state: OfmCommandState, notify: (message: string) => void) {
  const saver = readSaver()
  const readings = allSavings()
  const measured = readings.length === 0
    ? 'no request measured yet'
    : readings.map(({ provider, reading }) => `${provider}: ${describeSavings(reading.stats) ?? 'switched off'}`).join('\n')
  notify(`token saver: ${saver.rtk ? 'ON' : 'OFF'} · caveman: ${saver.caveman} · ponytail: ${saver.ponytail}\n${measured}`)
}

/** `/ofm saver on|off` — the compaction switch. */
function setSaverSwitch(verb: string, notify: (message: string) => void) {
  const stored = writeSaver({ rtk: verb === 'on' })
  notify(stored.rtk
    ? 'token saver on — tool output (ls / grep / git diff / logs / find / tree) is compacted before it leaves this machine. The transcript keeps the full result; only the request changes.'
    : 'token saver off — every request ships the tool output as it was returned')
}

/** `/ofm saver caveman|ponytail <level>` — the prompt families take a level,
 *  not a switch, and an unrecognised level is refused rather than coerced so a
 *  typo never silently becomes "no prompt". */
function setSaverLevel(verb: string, level: string, notify: (message: string) => void) {
  const levels = verb === 'caveman' ? CAVEMAN_LEVELS : PONYTAIL_LEVELS
  if (!levels.includes(level as any)) {
    notify(`usage: /ofm saver ${verb} ${levels.join('|')}`)
    return
  }
  writeSaver({ [verb]: level })
  notify(level === OFF
    ? `${verb} off — the prompt family is no longer added to the system prompt`
    : `${verb} ${level} — its prompt is added to the system prompt from the next turn. It changes how the model writes; your own instructions are left intact.`)
}

/** `/ofm saver stats` — the savings for the lanes that answered since load. */
function showSaverStats(notify: (message: string) => void) {
  const readings = allSavings()
  if (readings.length === 0) {
    notify('no request measured yet — run a turn with the saver on')
    return
  }
  notify(readings.map(({ provider, reading }) => `${provider}: ${describeSavings(reading.stats) ?? 'nothing compacted'}`).join('\n'))
}

/** Every verb under `saver`, dispatched on the second word. */
function runSaverCommand(state: OfmCommandState, words: string[], notify: (message: string) => void) {
  const verb = (words[1] ?? '').toLowerCase()
  if (verb === '') return showSaver(state, notify)
  if (verb === 'on' || verb === 'off') return setSaverSwitch(verb, notify)
  if (verb === 'caveman' || verb === 'ponytail') return setSaverLevel(verb, (words[2] ?? '').toLowerCase(), notify)
  if (verb === 'stats') return showSaverStats(notify)
  notify('usage: /ofm saver on|off\n       /ofm saver caveman off|lite|full|ultra|wenyan-lite|wenyan|wenyan-ultra\n       /ofm saver ponytail off|lite|full|ultra\n       /ofm saver stats')
}

/** `/ofm` with no recognised verb: what the lanes are carrying right now. */
function reportStatus(state: OfmCommandState, notify: (message: string) => void) {
  notify(`ofm-kilo: ${state.ctx.modelRegistry.getModelsOfType('chat', KILO_ID).length} free models · ofm-opencode: ${state.ctx.modelRegistry.getModelsOfType('chat', OPENECODE_ID).length} free models · chains: ${state.chains.length}`)
}

/**
 * Build the `/ofm` command bound to one session's state.
 *
 * The state is passed rather than captured so the factory — which owns the
 * chain array — keeps the single source of truth, and a verb that writes the
 * chain file resyncs that array in place.
 */
/** The words of one `/ofm` invocation, with the verb and the rest split out. */
function readOfmWords(arg: string): { words: string[]; head: string; rest: string } {
  const words = String(arg ?? '').trim().split(/\s+/).filter(Boolean)
  return { words, head: (words[0] ?? 'status').toLowerCase(), rest: words.slice(1).join(' ') }
}

/** Run the verb the user typed; anything unrecognised reports status. */
async function dispatchOfmVerb(state: OfmCommandState, parsed: ReturnType<typeof readOfmWords>, notify: (message: string) => void): Promise<void> {
  if (parsed.head === 'chain') {
    await runChainCommand(state, parsed.words, parsed.rest, notify)
    return
  }
  if (parsed.head === 'refresh') {
    await refreshLanes(state, notify)
    return
  }
  if (parsed.head === 'saver') {
    runSaverCommand(state, parsed.words, notify)
    return
  }
  reportStatus(state, notify)
}

export function createOfmCommand(base: OfmCommandBase) {
  return {
    description: 'Our Free Model: status | refresh | saver [on|off|stats] | chain [add|set|remove|enable|disable]',
    handler: async (arg: string, ctx: any) => {
      // The state is rebuilt per invocation, because the command context —
      // which carries `hasUI`, `ui` and the model registry links resolve
      // against — arrives with the call, not with the registration.
      const state: OfmCommandState = { pi: base.pi, chains: base.chains, ctx }
      const notify = (message: string) => { if (state.ctx.hasUI) state.ctx.ui.notify(message, 'info') }
      await dispatchOfmVerb(state, readOfmWords(arg), notify)
    },
  }
}

/** Re-exported so callers can re-read the store without reaching into the path. */
export { readChains }