// eslint-disable max-lines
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
import { toText } from '../../../utils/to-text.js'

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

/**
 * How many non-retryable failures a link may take before fallback skips it.
 * Named because it used to be a bare `3` deep inside the fallback branch.
 */
const FAILURE_THRESHOLD = 3

const CHAIN_ID_SLUG_MAX = 48
const CHAIN_ID_HASH_SLICE = 8
const STICKY_LIMIT_MAX = 16

const QUOTA_STALE_MINUTES = 15
const QUOTA_STALE_MS = QUOTA_STALE_MINUTES * 60 * 1000
const QUOTA_FUTURE_TOLERANCE_MS = 60 * 1000

const SECONDS_PER_WEEK = 604_800
const MS_PER_HOUR = 3_600_000

/** Stable, URL-safe id: `My Chain` -> `chain:my-chain`. */
export function chainId(name: string) {
  const normalized = String(name ?? '').trim().toLowerCase()
  if (normalized === '') return ''
  const slug = normalized.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, CHAIN_ID_SLUG_MAX)
  const identity = slug && !/[^\x20-\x7e]/.test(normalized)
    ? slug
    : `${slug || 'chain'}-${createHash('sha256').update(normalized).digest('hex').slice(0, CHAIN_ID_HASH_SLICE)}`
  return `${CHAIN_PREFIX}${identity}`
}

function validateLink(link: string): boolean {
  return LINK_FIELD.test(link)
}

function validateStrategy(strategy: string): boolean {
  return CHAIN_STRATEGIES.includes(strategy)
}

function clampStickyLimit(limit: number): number {
  return Math.min(STICKY_LIMIT_MAX, Math.trunc(limit))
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

/** The deduplicated, validated links a row declares. */
function extractChainLinks(row: any, id: string): string[] {
  const raw: unknown[] = Array.isArray(row.models) ? row.models : []
  return [...new Set(
    raw
      .map((value: unknown) => toText(value).trim())
      .filter((value: string) => validateLink(value) && value !== id)
  )]
}

function extractChainRow(row: any, _seen: Set<string>) {
  const rawName = String(row.name ?? '').trim()
  const explicitId = typeof row.id === 'string' && row.id.startsWith(CHAIN_PREFIX) ? row.id : null

  // If name is blank but we have an explicit id, derive name from id
  const name = rawName !== '' ? rawName : (explicitId ? explicitId.slice(CHAIN_PREFIX.length) : '')
  const id = explicitId || chainId(name)

  const links = extractChainLinks(row, id)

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
/** The links an edit carries, as an array or as a pipe-delimited list. */
function resolveEditLinks(links: any): string[] {
  return Array.isArray(links) ? links : parseLinkList(links).links
}

function resolveChainName(name: any, current: any): string {
  if (typeof name === 'string' && name.trim() !== '') return name.trim()
  return current.name
}

function resolveChainStrategy(strategy: any, current: any): string {
  const wanted = String(strategy ?? current.strategy ?? 'fallback').toLowerCase()
  return validateStrategy(wanted) ? wanted : 'fallback'
}

function resolveChainSticky(stickyLimit: any, current: any): number {
  const wanted = Number(stickyLimit)
  if (Number.isInteger(wanted) && wanted > 0) return clampStickyLimit(wanted)
  return current.stickyLimit ?? 1
}

export function buildChainEdit({ current, name, links, strategy, stickyLimit }: any) {
  if (current === undefined || current === null) return { error: 'no such chain' }

  const parsedLinks = resolveEditLinks(links)
  if (!Array.isArray(parsedLinks) || parsedLinks.length === 0) return { error: 'the chain needs at least one link' }

  return {
    chain: {
      ...current,
      name: resolveChainName(name, current),
      models: parsedLinks,
      strategy: resolveChainStrategy(strategy, current),
      stickyLimit: resolveChainSticky(stickyLimit, current),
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
/** Split the trailing strategy field off a `/ofm chain add` argument list. */
function splitStrategyField(links: string[]): { links: string[]; strategy: string; stickyLimit: number } {
  const last = links[links.length - 1]
  if (links.length < 2 || !STRATEGY_FIELD.test(last)) {
    return { links, strategy: 'fallback', stickyLimit: 1 }
  }
  const matched = STRATEGY_FIELD.exec(last)!
  return {
    links: links.slice(0, -1),
    strategy: matched[1].toLowerCase(),
    stickyLimit: matched[2] !== undefined ? clampStickyLimit(Number(matched[2])) : 1,
  };
}

export function parseChainAdd(input: string) {
  const fields = String(input ?? '').split('|').map((field) => field.trim())
  while (fields.length > 0 && fields[fields.length - 1] === '') fields.pop()

  if (fields.length < 2) {
    return { error: 'usage: /ofm chain add <name> | <provider/model> | <provider/model> [| fallback|round-robin[:sticky]]' }
  }

  const name = fields[0]
  const { links: rawLinks, strategy, stickyLimit } = splitStrategyField(fields.slice(1))

  if (name === '') return { error: 'the chain needs a name' }
  if (rawLinks.length === 0) return { error: 'the chain needs at least one link' }

  const bad = rawLinks.find((link) => !validateLink(link))
  if (bad !== undefined) return { error: `"${bad}" is not a provider/model link` }

  return { name, models: [...new Set(rawLinks)], strategy, stickyLimit }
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
  if (!quota || !['ok', 'available'].includes(quota.status) || !Number.isFinite(checked) || now - checked > QUOTA_STALE_MS || checked > now + QUOTA_FUTURE_TOLERANCE_MS) return []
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
    const weekly = windows.find((w: any) => w.kind === 'weekly' || w.windowSeconds === SECONDS_PER_WEEK)
    const pace = getPace(weekly, now)
    const usage = getUsage(usageMap, row)
    const known = windows.length > 0
    return { row, index, exhausted, known, reset, pace, usage }
  })
}

function getPace(weekly: any, now: number) {
  if (!weekly || !Number.isFinite(Date.parse(weekly.resetsAt ?? ''))) return null
  const hours = (Date.parse(weekly.resetsAt ?? '') - now) / MS_PER_HOUR
  return hours > 0 ? weekly.remainingPercent / Math.max(hours, 1 / 60) : null
}

/** Compare two readings where one may be unknown; known beats unknown. */
function compareKnown(left: any, right: any, key: string, descending = false): number {
  const leftHas = left[key] !== null && left[key] !== undefined
  const rightHas = right[key] !== null && right[key] !== undefined
  if (leftHas !== rightHas) return leftHas ? -1 : 1
  if (!leftHas || left[key] === right[key]) return 0
  return descending ? right[key] - left[key] : left[key] - right[key]
}

/** The strategy's own ordering, before the index tie-break. */
function strategyComparator(strategy: string): (left: any, right: any) => number {
  if (strategy === 'usage') return (left, right) => compareKnown(left, right, 'usage')
  if (strategy === 'pace') return (left, right) => compareKnown(left, right, 'pace', true)
  return (left, right) => {
    if (left.known !== right.known) return left.known ? -1 : 1
    return left.reset - right.reset
  };
}

function sortScored(scored: any[], strategy: string) {
  const compareStrategy = strategyComparator(strategy)
  return scored
    .filter(v => !v.exhausted)
    .sort((left: any, right: any) => {
      if (left.exhausted !== right.exhausted) return left.exhausted ? 1 : -1
      const byStrategy = compareStrategy(left, right)
      return byStrategy !== 0 ? byStrategy : left.index - right.index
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
/** The chain's seed state, with any persisted state layered on. */
function initialState(request: any): any {
  const bare = { index: 0, cursor: 0, windowTurn: 0, turn: 0, walks: 0, failures: {} as Record<string, number> }
  return { ...bare, ...request.state }
}

/** The address the chain should move away from, if any. */
function resolveDeadAddress(
  state: any,
  previousAddress: string | undefined,
  failedAddress: string | undefined,
  request: any,
  total: number,
): string | undefined {
  const lastPickDead = typeof state.lastPick === 'string' && state.lastPick !== ''
    && state.lastPick !== previousAddress
  if (failedAddress !== undefined) {
    return isAdvanceable(request.failed?.message) ? failedAddress : undefined
  }
  return lastPickDead && isWalkLeft(state, total) ? state.lastPick : undefined
}

/** Clear the failure streak on the address that answered. */
function clearFailureStreak(state: any, previousAddress: string | undefined): any {
  if (typeof state.lastPick !== 'string' || state.lastPick === '' || previousAddress !== state.lastPick) return state
  const failures = { ...state.failures }
  if (failures[state.lastPick]) delete failures[state.lastPick]
  return { ...state, walks: 0, failures }
}

/**
 * Continuation: stay on the model that answered, when it is still a member.
 *
 * Only a continuation request may stay put. A user turn that merely names a
 * previous answer must still take its strategy's own rule — counting the dead
 * pick, or advancing the round-robin cursor — so the reason guard is load
 * bearing, not decoration.
 */
function continuationPick(
  members: any[],
  request: any,
  previousAddress: string | undefined,
  state: any,
): { index: number; state: any } | null {
  if (request.reason !== 'continuation' || previousAddress === undefined) return null
  const position = positionOf(members, previousAddress)
  if (position < 0) return null
  return { index: position, state: { ...state, index: position, lastPick: previousAddress } }
}

/** Round-robin: advance the cursor one member per full sticky window. */
function roundRobinTurn(chain: any, state: any, total: number): any {
  const cursor = Number.isFinite(state.cursor) ? state.cursor : 0
  const windowTurn = (Number.isFinite(state.windowTurn) ? state.windowTurn : 0) + 1
  const full = windowTurn >= chain.stickyLimit
  return {
    ...state,
    index: wrap(cursor, total),
    windowTurn: full ? 0 : windowTurn,
    cursor: full ? cursor + 1 : cursor,
    turn: (Number.isFinite(state.turn) ? state.turn : 0) + 1,
  }
}

/** Fallback: the first member under the failure threshold. */
function fallbackTurn(state: any, total: number, members: any[]): any {
  const failures = state.failures || {}
  let idx = 0
  for (let i = 0; i < total; i++) {
    const addr = address(members[i])
    if ((failures[addr] || 0) < FAILURE_THRESHOLD) { idx = i; break }
  }
  return { ...state, index: idx, turn: 0 }
}

/** Count a non-retryable failure against the address and move past it. */
function recordDeadFailure(dead: string, state: any, members: any[]): any {
  const failures = { ...state.failures }
  failures[dead] = (failures[dead] || 0) + 1
  return { ...advanceFrom(dead, state, members), turn: 0, failures }
}

/** Where a user turn lands, per the chain's strategy. */
function userTurnPick(
  chain: any,
  members: any[],
  request: any,
  state: any,
  dead: string | undefined,
): { state: any } {
  const total = members.length

  // A failure pi won't retry (quota, region) counts against the address.
  if (dead !== undefined) return { state: recordDeadFailure(dead, state, members) }

  if (['smart', 'usage', 'pace'].includes(chain.strategy)) {
    return { state: { ...state, index: pickBestLink(chain, members, request), turn: 0 } }
  }
  if (chain.strategy === 'round-robin') return { state: roundRobinTurn(chain, state, total) }
  return { state: fallbackTurn(state, total, members) }
}

/** Apply the retry and user-turn transitions that follow the continuation check. */
function applyRequestTransitions(
  chain: any,
  members: any[],
  request: any,
  state: any,
  dead: string | undefined,
): any {
  // Retry: advance past the failed link
  if (request.reason === 'retry' && dead !== undefined) state = advanceFrom(dead, state, members)
  // User turn: apply the strategy's own rule
  if (request.reason === 'user') state = userTurnPick(chain, members, request, state, dead).state
  return state
}

/** The decision, stamping the chosen address as the chain's last pick. */
function finalPick(state: any, total: number, members: any[]): { index: number; state: any } {
  const index = currentIndex(state, total)
  return { index, state: { ...state, lastPick: address(members[index]) } }
}

/**
 * The chain decision for one request, as `{ index, state }`.
 */
export function decideLink({ chain, members, request }: any) {
  const total = members.length
  let state = initialState(request)

  const previousAddress = getPreviousAddress(request)
  const failedAddress = getFailedAddress(request)
  const dead = resolveDeadAddress(state, previousAddress, failedAddress, request, total)

  // Chain's own last pick answered — failure streak is over
  state = clearFailureStreak(state, previousAddress)

  // Continuation: stay on the model that answered
  const continuation = continuationPick(members, request, previousAddress, state)
  if (continuation) return continuation

  state = applyRequestTransitions(chain, members, request, state, dead)
  return finalPick(state, total, members)
}