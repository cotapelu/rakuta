/**
 * Fallback chains ("combos" in the dsh plugin): one selectable model name that
 * is really an ordered list of physical models, where the first one that
 * answers wins.
 *
 * Ported from `src/combos.js`, translated to pi's virtual-model architecture.
 * The important difference is where the failover happens: dsh walks its chain
 * inside one turn, while pi routes once per request and leaves retrying to its
 * own policy — and its policy deliberately treats quota walls (`FreeUsageLimitError`)
 * as *non-retryable*, because retrying a spent quota spends it three times.
 *
 * Measured against pi 1.4.0, neither `request.failed` nor the transcript can
 * carry the failure: `request.failed` is unset on the automatic-retry path, and
 * pi *durably omits* a failed attempt from the projection it hands to `route()`.
 * So a chain tracks its own picks in router state and infers the failure from
 * what pi does report:
 *
 *   - `previous` names the last model that produced a successful answer. When
 *     the chain's own last pick is not that model, its pick died;
 *   - a `retry` therefore advances to the link after the pick that just failed;
 *   - the next `user` turn after such a failure (a quota wall, which pi will not
 *     retry) also starts past it;
 *   - a `continuation` stays on the model that answered, so the prompt cache and
 *     thinking signatures survive;
 *   - the walk is capped at `links - 1` links per streak, so a chain of dead
 *     links fails its turn instead of flapping between them forever.
 *
 * @module pi-extension/chains.js
 */
import { createHash } from 'node:crypto'

/** Prefix for a chain's id, deliberately not a valid provider id. */
export const CHAIN_PREFIX = 'chain:'
/** The provider id chains are listed under; no physical model uses it. */
export const CHAIN_PROVIDER = 'ofm-chain'
export const CHAIN_STRATEGIES = ['fallback', 'round-robin', 'smart', 'usage', 'pace']

/** pi's thinking levels, in the order the picker lists them. */
const PI_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const UNBOUNDED = Number.MAX_SAFE_INTEGER

// ============================================================
// Validation & normalization helpers
// ============================================================
const LINK_FIELD = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.:-]+$/
const STRATEGY_FIELD = /^(fallback|round-robin|smart|usage|pace)(?::([1-9][0-9]{0,3}))?$/i

/** Stable, URL-safe id: `My Chain` -> `chain:my-chain`. */
export function chainId(name: string) {
  const normalized = String(name ?? '').trim().toLowerCase()
  if (normalized === '') return ''
  const slug = normalized.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
  const identity = slug && !/[^\x20-\x7e]/.test(normalized)
    ? slug
    : `${slug || 'chain'}-${createHash('sha256').update(normalized).digest('hex').slice(0, 8)}`
  return `${CHAIN_PREFIX}${identity}`
}

function validateLink(link: string): boolean {
  return LINK_FIELD.test(link)
}

function validateStrategy(strategy: string): boolean {
  return CHAIN_STRATEGIES.includes(strategy)
}

function clampStickyLimit(limit: number): number {
  return Math.min(16, Math.trunc(limit))
}

/**
 * Coerce a stored value (user input that survived a JSON file) into chains.
 *
 * Every field is untrusted: a link that is not `provider/model` is dropped, an
 * empty chain disappears, an unknown strategy falls back to `fallback` rather
 * than being honoured as a typo, and a link pointing at the chain itself is
 * dropped so a chain can never route to itself.
 */
export function normalizeChains(raw: any) {
  const rows = Array.isArray(raw) ? raw : []
  const seen = new Set<string>()
  const out = []

  for (const row of rows) {
    if (!isValidChainRow(row)) continue

    const { id, name, links, strategy, stickyLimit, enabled } = extractChainRow(row, seen)
    if (id === '' || links.length === 0) continue
    if (seen.has(id)) continue

    seen.add(id)
    out.push({ id, name, models: links, strategy, stickyLimit, enabled })
  }
  return out
}

function isValidChainRow(row: any): boolean {
  return row !== null && typeof row === 'object'
}

function extractChainRow(row: any, _seen: Set<string>) {
  const rawName = String(row.name ?? '').trim()
  const explicitId = typeof row.id === 'string' && row.id.startsWith(CHAIN_PREFIX) ? row.id : null
  
  // If name is blank but we have an explicit id, derive name from id
  const name = rawName !== '' ? rawName : (explicitId ? explicitId.slice(CHAIN_PREFIX.length) : '')
  const id = explicitId || chainId(name)

  const links = [...new Set(
    (Array.isArray(row.models) ? row.models : [])
      .map((value: any) => String(value ?? '').trim())
      .filter((value: string) => validateLink(value) && value !== id)
  )]

  const strategy = validateStrategy(row.strategy) ? row.strategy : 'fallback'
  const stickyLimit = Number.isFinite(Number(row.stickyLimit)) && Number(row.stickyLimit) > 0
    ? clampStickyLimit(Number(row.stickyLimit))
    : 1
  const enabled = row.enabled !== false

  return { id, name, links, strategy, stickyLimit, enabled }
}

/** Find a chain by its id, its id-from-name, or its display name. */
export function chainByName(chains: any[], nameOrId: string) {
  const wanted = String(nameOrId ?? '').trim()
  if (wanted === '') return undefined
  return chains.find((chain: any) => chain.id === wanted || chain.id === chainId(wanted) || chain.name === wanted)
}

/**
 * Parse a free-form link list from the editor: one link per line, or the same
 * `a | b` spelling the commands use, whichever the user typed.
 *
 * @param {string} text
 * @returns {{links:string[], bad?:string}}
 */
export function parseLinkList(text: string) {
  const raw = String(text ?? '')
    .split(/[\n|]/)
    .map((field) => field.trim())
    .filter((field) => field !== '' && !field.startsWith('#'))
  const bad = raw.find((link) => !validateLink(link))
  const links = [...new Set(raw)]
  return bad === undefined ? { links } : { links, bad }
}

// ============================================================
// Chain editing helpers
// ============================================================
/**
 * Build the chain an editor turn produces, from the existing row and the
 * wizard's answers. Pure, so the wizard's validation is testable without a UI:
 * the id is preserved, the strategy falls back rather than honouring a typo,
 * and the sticky window is clamped to what the rotation can use.
 *
 * @returns {{chain:object}|{error:string}}
 */
export function buildChainEdit({ current, name, links, strategy, stickyLimit }: any) {
  if (current === undefined || current === null) return { error: 'no such chain' }

  const parsedLinks = Array.isArray(links) ? links : parseLinkList(links).links
  if (!Array.isArray(parsedLinks) || parsedLinks.length === 0) return { error: 'the chain needs at least one link' }

  const wantedStrategy = String(strategy ?? current.strategy ?? 'fallback').toLowerCase()
  const nextStrategy = validateStrategy(wantedStrategy) ? wantedStrategy : 'fallback'

  const wantedSticky = Number(stickyLimit)
  const nextSticky = Number.isInteger(wantedSticky) && wantedSticky > 0
    ? clampStickyLimit(wantedSticky)
    : current.stickyLimit ?? 1

  const nextName = typeof name === 'string' && name.trim() !== '' ? name.trim() : current.name

  return {
    chain: {
      ...current,
      name: nextName,
      models: parsedLinks,
      strategy: nextStrategy,
      stickyLimit: nextSticky,
    },
  }
}

/**
 * Parse one `/ofm chain set <id|name> links <a> | <b>` argument list.
 *
 * Replacing a chain's links is the edit the file was needed for; it uses the
 * same spelling rules as `add`, because the same mistakes are possible.
 *
 * @param {string} input the text after `set`
 * @returns {{target:string, models:string[]}|{error:string}}
 */
export function parseChainSetLinks(input: string) {
  const text = String(input ?? '').trim()
  const match = /^(\S+)\s+links\s+(.+)$/i.exec(text)
  if (match === null) {
    return { error: 'usage: /ofm chain set <id|name> links <provider/model> | <provider/model>' }
  }
  const models = [...new Set(match[2].split('|').map((field) => field.trim()).filter((field) => field !== ''))]
  const bad = models.find((link) => !validateLink(link))
  if (bad !== undefined) return { error: `"${bad}" is not a provider/model link` }
  if (models.length === 0) return { error: 'the chain needs at least one link' }
  return { target: match[1], models }
}

/**
 * Check a parsed `add` against the live registry.
 *
 * A link that does not resolve right now is almost always a typo, and a chain
 * that silently carried it would spend its first failure on a model that never
 * existed — the exact case dsh refuses by dropping dead links from the catalog.
 * An add whose links all fail is therefore refused; an add with some dead links
 * is accepted but names them, because a lane's roster legitimately moves between
 * refreshes.
 *
 * @param {{models:string[]}} parsed from `parseChainAdd`
 * @param {(address:string) => boolean} resolves
 * @returns {{ok:boolean, live:string[], dead:string[], error?:string}}
 */
export function evaluateAdd(parsed: any, resolves: (address: string) => boolean) {
  const models = Array.isArray(parsed?.models) ? parsed.models : []
  const live: string[] = []
  const dead: string[] = []

  for (const address of models) {
    let ok = false
    try {
      ok = resolves(address) === true
    } catch {
      ok = false
    }
    ;(ok ? live : dead).push(address)
  }

  if (live.length === 0) {
    return { ok: false, live, dead, error: `no link resolves right now: ${dead.join(', ')} — check the provider/model spelling (this extension registers ofm-kilo and ofm-opencode)` }
  }
  return { ok: true, live, dead }
}

/**
 * Parse one `/ofm chain add` argument list.
 *
 * `My Chain | ofm-kilo/a | ofm-kilo/b | round-robin:3` — the last field is the
 * strategy when it spells one (`fallback` or `round-robin`, with an optional
 * `:stickyLimit`); everything between the name and that field is a link. A link
 * that is not `provider/model` is refused *here* rather than dropped silently by
 * `normalizeChains`, because a chain quietly missing the link the user typed is
 * worse than being told the spelling is wrong.
 *
 * @param {string} input the text after `chain add`
 * @returns {{name:string, models:string[], strategy:string, stickyLimit:number}|{error:string}}
 */
export function parseChainAdd(input: string) {
  const fields = String(input ?? '').split('|').map((field) => field.trim())
  while (fields.length > 0 && fields[fields.length - 1] === '') fields.pop()

  if (fields.length < 2) {
    return { error: 'usage: /ofm chain add <name> | <provider/model> | <provider/model> [| fallback|round-robin[:sticky]]' }
  }

  const name = fields[0]
  let strategy = 'fallback'
  let stickyLimit = 1
  let links = fields.slice(1)

  const last = links[links.length - 1]
  if (links.length >= 2 && STRATEGY_FIELD.test(last)) {
    const matched = STRATEGY_FIELD.exec(last)!
    strategy = matched[1].toLowerCase()
    if (matched[2] !== undefined) stickyLimit = clampStickyLimit(Number(matched[2]))
    links = links.slice(0, -1)
  }

  if (name === '') return { error: 'the chain needs a name' }
  if (links.length === 0) return { error: 'the chain needs at least one link' }

  const bad = links.find((link) => !validateLink(link))
  if (bad !== undefined) return { error: `"${bad}" is not a provider/model link` }

  return { name, models: [...new Set(links)], strategy, stickyLimit }
}

// ============================================================
// Capability intersection
// ============================================================
/**
 * The honest capacities of a chain: the intersection, never the union.
 *
 * A chain that advertised vision because its head supports it would hand a
 * text-only fallback an image it cannot read; a chain that advertised the head's
 * 1M window would overrun a 128K fallback. Only what every link can honour is
 * advertised, and a level any link refuses is not offered.
 */
export function intersectCapabilities(models: any[]) {
  const members = models.filter(Boolean)
  if (members.length === 0) return {}

  const input = ['text', 'image'].filter((kind) => members.every((model: any) => (model.input ?? []).includes(kind)))
  const levels = PI_LEVELS.filter((level) => members.every((model: any) => supportsLevel(model, level)))

  return {
    contextWindow: Math.min(...members.map((model: any) => model.contextWindow || UNBOUNDED)),
    maxTokens: Math.min(...members.map((model: any) => model.maxTokens || UNBOUNDED)),
    input,
    thinkingLevels: levels.length > 0 ? levels : ['off'],
  }
}

function supportsLevel(model: any, level: string) {
  const map = model.thinkingLevelMap
  if (map === undefined) return level === 'off'
  const mapped = map[level]
  return mapped !== null && mapped !== undefined
}

// ============================================================
// Chain decision helpers
// ============================================================
/**
 * The chain decision for one request, as `{ index, state }`.
 *
 * State carries `index` (current pick), `lastPick` (address most recently
 * dispatched), `walks` (failures since the last success, capped at
 * `links - 1`), and the round-robin cursor fields.
 */

function address(model: any) {
  return `${model?.provider}/${model?.id}`
}

function wrap(index: number, total: number) {
  return ((index % total) + total) % total
}

function currentIndex(state: any, total: number) {
  return wrap(Number.isFinite(state.index) ? state.index : 0, total)
}

function positionOf(members: any[], wanted: string) {
  return members.findIndex((model: any) => address(model) === wanted)
}

function advanceFrom(wanted: string, state: any, members: any[]) {
  const position = positionOf(members, wanted)
  const next = wrap((position >= 0 ? position : currentIndex(state, members.length)) + 1, members.length)
  return { ...state, index: next, walks: (state.walks ?? 0) + 1 }
}

function isWalkLeft(state: any, total: number) {
  return (state.walks ?? 0) < Math.max(1, total - 1)
}

function lastAnswerIn(messages: any[]) {
  const list = Array.isArray(messages) ? messages : []
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const message = list[index]
    if (message?.role !== 'assistant') continue
    if (message.stopReason === 'error' || message.stopReason === 'aborted') continue
    if (typeof message.provider !== 'string' || typeof message.model !== 'string') continue
    return `${message.provider}/${message.model}`
  }
  return undefined
}

function getPreviousAddress(request: any) {
  if (request.previous?.model) {
    return address(request.previous.model)
  }
  const fromTranscript = lastAnswerIn(request.messages)
  return fromTranscript
}

function getFailedAddress(request: any) {
  return request.failed?.model ? address(request.failed.model) : undefined
}

export function isAdvanceable(message: any) {
  if (!message || typeof message !== 'object') return false
  if (message.stopReason === 'aborted') return false
  const text = String(message.errorMessage ?? '')
  if (/context[\s\w]{0,20}(length|window)[\s\w]{0,20}(exceed|overflow)/i.test(text)) return false
  if (/context[\s\w]{0,10}length[\s\w]{0,10}exceeded/i.test(text)) return false
  return true
}

function getQuotaReadings(row: any, quotaMap: Record<string, any>, now: number) {
  const addr = address(row)
  const quota = quotaMap[addr]
  const checked = Date.parse(quota?.checkedAt ?? '')
  if (!quota || !['ok', 'available'].includes(quota.status) || !Number.isFinite(checked) || now - checked > 15 * 60_000 || checked > now + 60_000) return []
  return (quota.windows ?? []).filter((w: any) => typeof w?.remainingPercent === 'number' && w.remainingPercent >= 0 && w.remainingPercent <= 100)
}

function getUsage(usageMap: Record<string, any>, row: any) {
  const use = usageMap[address(row)]
  return typeof use === 'number' && Number.isFinite(use) && use >= 0 ? use : null
}

function buildScored(members: any[], request: any, now: number) {
  const quotaMap = (request?.quota ?? {}) as Record<string, any>
  const usageMap = (request?.usage ?? {}) as Record<string, any>

  return members.map((row, index) => {
    const windows = getQuotaReadings(row, quotaMap, now)
    const exhausted = windows.some((w: any) => w.remainingPercent <= 0)
    const reset = Math.min(...windows.filter((w: any) => w.remainingPercent > 0).map((w: any) => Date.parse(w.resetsAt ?? '')).filter(Number.isFinite))
    const weekly = windows.find((w: any) => w.kind === 'weekly' || w.windowSeconds === 604_800)
    const pace = getPace(weekly, now)
    const usage = getUsage(usageMap, row)
    const known = windows.length > 0
    return { row, index, exhausted, known, reset, pace, usage }
  })
}

function getPace(weekly: any, now: number) {
  if (!weekly || !Number.isFinite(Date.parse(weekly.resetsAt ?? ''))) return null
  const hours = (Date.parse(weekly.resetsAt ?? '') - now) / 3_600_000
  return hours > 0 ? weekly.remainingPercent / Math.max(hours, 1 / 60) : null
}

function sortScored(scored: any[], strategy: string) {
  return scored
    .filter(v => !v.exhausted)
    .sort((left: any, right: any) => {
      if (left.exhausted !== right.exhausted) return left.exhausted ? 1 : -1

      if (strategy === 'usage') {
        if ((left.usage !== null) !== (right.usage !== null)) return left.usage !== null ? -1 : 1
        if (left.usage !== null && right.usage !== null && left.usage !== right.usage) return left.usage - right.usage
      } else if (strategy === 'pace') {
        if ((left.pace !== null) !== (right.pace !== null)) return left.pace !== null ? -1 : 1
        if (left.pace !== null && right.pace !== null && left.pace !== right.pace) return right.pace - left.pace
      } else {
        if (left.known !== right.known) return left.known ? -1 : 1
        if (left.reset !== right.reset) return left.reset - right.reset
      }
      return left.index - right.index
    })
}

/** Pick the best member index for smart/usage/pace strategies. */
function pickBestLink(chain: any, members: any[], request: any): number {
  const now = Date.now()
  const scored = buildScored(members, request, now)
  const sorted = sortScored(scored, chain.strategy)
  return sorted[0]?.index ?? 0
}

// ============================================================
// Main chain decision
// ============================================================
/**
 * The chain decision for one request, as `{ index, state }`.
 */
export function decideLink({ chain, members, request }: any) {
  const total = members.length
  const bare = { index: 0, cursor: 0, windowTurn: 0, turn: 0, walks: 0, failures: {} as Record<string, number> }
  let state = { ...bare, ...request.state }

  const previousAddress = getPreviousAddress(request)
  const failedAddress = getFailedAddress(request)

  const lastPickDead = typeof state.lastPick === 'string' && state.lastPick !== ''
    && state.lastPick !== previousAddress

  const walkLeft = () => isWalkLeft(state, total)
  const dead = failedAddress !== undefined
    ? (isAdvanceable(request.failed?.message) ? failedAddress : undefined)
    : (lastPickDead && walkLeft() ? state.lastPick : undefined)

  // Chain's own last pick answered — failure streak is over
  if (typeof state.lastPick === 'string' && state.lastPick !== '' && previousAddress === state.lastPick) {
    state = { ...state, walks: 0 }
    const failures = { ...state.failures }
    if (failures[state.lastPick]) delete failures[state.lastPick]
    state = { ...state, failures }
  }

  // Continuation: stay on the model that answered
  if (request.reason === 'continuation' && previousAddress !== undefined) {
    const position = positionOf(members, previousAddress)
    if (position >= 0) return { index: position, state: { ...state, index: position, lastPick: previousAddress } }
  }

  // Retry: advance past the failed link
  if (request.reason === 'retry' && dead !== undefined) {
    state = advanceFrom(dead, state, members)
  }

  let userTurnHandled = false

  // User turn with a failure pi won't retry (quota, region)
  if (request.reason === 'user' && dead !== undefined) {
    const failures = { ...state.failures }
    failures[dead] = (failures[dead] || 0) + 1
    state = { ...advanceFrom(dead, state, members), turn: 0, failures }
    userTurnHandled = true
  }

  // User turn with smart/usage/pace strategy
  if (!userTurnHandled && request.reason === 'user' && ['smart', 'usage', 'pace'].includes(chain.strategy)) {
    const best = pickBestLink(chain, members, request)
    state = { ...state, index: best, turn: 0 }
    userTurnHandled = true
  }
  // User turn with round-robin strategy
  else if (!userTurnHandled && request.reason === 'user' && chain.strategy === 'round-robin') {
    const cursor = Number.isFinite(state.cursor) ? state.cursor : 0
    const windowTurn = (Number.isFinite(state.windowTurn) ? state.windowTurn : 0) + 1
    const full = windowTurn >= chain.stickyLimit
    state = {
      ...state,
      index: wrap(cursor, total),
      windowTurn: full ? 0 : windowTurn,
      cursor: full ? cursor + 1 : cursor,
      turn: (Number.isFinite(state.turn) ? state.turn : 0) + 1,
    }
    userTurnHandled = true
  }
  // User turn with fallback strategy
  else if (!userTurnHandled && request.reason === 'user') {
    const failures = state.failures || {}
    const threshold = 3
    let idx = 0
    for (let i = 0; i < total; i++) {
      const addr = address(members[i])
      if ((failures[addr] || 0) < threshold) { idx = i; break }
    }
    state = { ...state, index: idx, turn: 0 }
    userTurnHandled = true
  }

  const chosenAddress = address(members[currentIndex(state, total)])
  return { index: currentIndex(state, total), state: { ...state, lastPick: chosenAddress } }
}