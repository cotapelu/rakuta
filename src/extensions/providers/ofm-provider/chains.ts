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

function toStringSafe(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value)
}
import { toText } from '../../../utils/to-text.js'

/**
 * How a chain rotates between its links.
 *
 * Mirrors `CHAIN_STRATEGIES` below; declared separately so callers can type
 * their handling instead of comparing bare strings.
 */
export type ChainStrategy = 'fallback' | 'round-robin' | 'smart' | 'usage' | 'pace'

/**
 * A normalized chain: the only shape the rest of this module hands around.
 * `models` lists the links in priority order, as `provider/model` addresses.
 */
export interface Chain {
  id: string
  name: string
  models: string[]
  strategy: ChainStrategy
  stickyLimit: number
  enabled: boolean
}

/** Prefix for a chain's id, deliberately not a valid provider id. */
export const CHAIN_PREFIX = 'chain:'
/** The provider id chains are listed under; no physical model uses it. */
export const CHAIN_PROVIDER = 'ofm-chain'
export const CHAIN_STRATEGIES: readonly ChainStrategy[] = ['fallback', 'round-robin', 'smart', 'usage', 'pace']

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

/** Slug a chain name: `My Chain` -> `my-chain`. */
function slugifyName(name: string): string {
  return String(name).trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, CHAIN_ID_SLUG_MAX)
}

/** Hash a chain name for the fallback identity: 8 hex chars of SHA-256. */
function hashForName(normalized: string): string {
  return createHash('sha256').update(normalized).digest('hex').slice(0, CHAIN_ID_HASH_SLICE)
}

/** Stable, URL-safe id: `My Chain` -> `chain:my-chain`. */
export function chainId(name: string): string {
  if (name === null || name === undefined) return ''
  const normalized = String(name).trim().toLowerCase()
  if (normalized === '') return ''
  const slug = slugifyName(normalized)
  const identity = slug && !/[^\x20-\x7e]/.test(normalized)
    ? slug
    : `${slug || 'chain'}-${hashForName(normalized)}`
  return `${CHAIN_PREFIX}${identity}`
}

function validateLink(link: string): boolean {
  return LINK_FIELD.test(link)
}

/** Narrow an untrusted value to a strategy, else null. */
function asStrategy(value: unknown): ChainStrategy | null {
  return typeof value === 'string' && (CHAIN_STRATEGIES as readonly string[]).includes(value)
    ? (value as ChainStrategy)
    : null
}

function clampStickyLimit(limit: number): number {
  return Math.max(1, Math.min(STICKY_LIMIT_MAX, Math.trunc(limit)))
}

/**
 * Coerce a stored value (user input that survived a JSON file) into chains.
 *
 * Every field is untrusted: a link that is not `provider/model` is dropped, an
 * empty chain disappears, an unknown strategy falls back to `fallback` rather
 * than being honoured as a typo, and a link pointing at the chain itself is
 * dropped so a chain can never route to itself.
 */
/** Find a chain by its id, its id-from-name, or its display name. */
export function chainByName(chains: Chain[], nameOrId: string): Chain | undefined {
  const wanted = String(nameOrId).trim()
  if (wanted === '') return undefined
  return chains.find((chain) => chain.id === wanted || chain.id === chainId(wanted) || chain.name === wanted)
}

/**
 * Parse a free-form link list from the editor: one link per line, or the same
 * `a | b` spelling the commands use, whichever the user typed.
 *
 * @param {string} text
 * @returns {{links:string[], bad?:string}}
 */
export function parseLinkList(text: string): { links: string[]; bad?: string } {
  if (text === null || text === undefined) return { links: [] }
  const raw = String(text)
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
function resolveEditLinks(links: unknown): string[] {
  return Array.isArray(links) ? links.map((value: unknown) => toText(value)) : parseLinkList(toText(links)).links
}

function resolveChainName(name: unknown, current: Chain): string {
  if (typeof name === 'string' && name.trim() !== '') return name.trim()
  return current.name
}

function resolveChainStrategy(strategy: unknown, current: Chain): ChainStrategy {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- strategy nullish fallback intentional
  const wanted = toStringSafe(strategy ?? current.strategy ?? 'fallback').toLowerCase()
  return asStrategy(wanted) ?? 'fallback'
}

function resolveChainSticky(stickyLimit: unknown, current: Chain): number {
  const wanted = Number(stickyLimit)
  if (Number.isInteger(wanted) && wanted > 0) return clampStickyLimit(wanted)
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- stickyLimit nullish fallback intentional
  return current.stickyLimit ?? 1
}

/** The wizard's answers, before any of them is trusted. */
interface ChainEditInput {
  current?: unknown
  name?: unknown
  links?: unknown
  strategy?: unknown
  stickyLimit?: unknown
}

export function buildChainEdit({ current, name, links, strategy, stickyLimit }: ChainEditInput): { chain: Chain } | { error: string } {
  if (!isChain(current)) return { error: 'no such chain' }

  const parsedLinks = resolveEditLinks(links)
  if (parsedLinks.length === 0) return { error: 'the chain needs at least one link' }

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

/** Narrow a stored row to a chain the editor can start from. */
function isChain(value: unknown): value is Chain {
  return value !== null && typeof value === 'object'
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
function parseLinkModels(text: string): string[] {
  return [...new Set(text.split('|').map((field) => field.trim()).filter((field) => field !== ''))]
}

function validateChainLinkModels(models: string[]): { models: string[] } | { error: string } {
  const bad = models.find((link) => !validateLink(link))
  if (bad !== undefined) return { error: `"${bad}" is not a provider/model link` }
  if (models.length === 0) return { error: 'the chain needs at least one link' }
  return { models }
}

export function parseChainSetLinks(input: string): { target: string; models: string[] } | { error: string } {
  const text = String(input).trim()
  const match = /^(\S+)\s+links\s+(.+)$/i.exec(text)
  if (match === null) {
    return { error: 'usage: /ofm chain set <id|name> links <provider/model> | <provider/model>' }
  }
  const models = parseLinkModels(match[2] ?? '')
  const validated = validateChainLinkModels(models)
  if ('error' in validated) return validated
  return { target: match[1] ?? '', models: validated.models }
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
export interface AddVerdict {
  ok: boolean
  live: string[]
  dead: string[]
  error?: string
}

/** Classify model addresses into live and dead lists using the resolver. */
function classifyModels(
  models: unknown[],
  resolves: (address: string) => boolean,
): { live: string[]; dead: string[] } {
  const live: string[] = []
  const dead: string[] = []
  for (const address of models) {
    if (typeof address !== 'string') continue
    let ok = false
    try {
      ok = resolves(address) === true
    } catch {
      ok = false
    }
    ;(ok ? live : dead).push(address)
  }
  return { live, dead }
}

export function evaluateAdd(parsed: { models?: unknown }, resolves: (address: string) => boolean): AddVerdict {
  const models: unknown[] = parsed && typeof parsed === 'object' && Array.isArray(parsed.models) ? parsed.models : []
  const { live, dead } = classifyModels(models, resolves)

  if (live.length === 0) {
    return { ok: false, live, dead, error: `no link resolves right now: ${dead.join(', ')} — check the provider/model spelling (this extension registers ofm-kilo and ofm-opencode)` }
  }
  return { ok: true, live, dead }
}

/**
 * Normalize raw chain data (from JSON storage or user input) into valid Chain[].
 * Drops entries with invalid models, applies defaults for missing fields.
 */
export function normalizeChains(raw: unknown): Chain[] {
  if (!Array.isArray(raw)) return []
  return dedupeById(
    raw
      .filter(isValidChainEntry)
      .map(normalizeChainEntry)
      .filter((chain): chain is Chain => chain !== null && chain.models.length > 0)
  )
}

/** Guard: an entry is an object with a non-empty models array. */
function isValidChainEntry(entry: unknown): entry is { id?: unknown; name?: unknown; models?: unknown; strategy?: unknown; stickyLimit?: unknown; enabled?: unknown } {
  const e = entry as { models?: unknown }
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- e nullish guard intentional
  return e !== null && typeof e === 'object' && Array.isArray(e.models)
}

/** Normalize one raw chain entry into a Chain, or null if unaddressable. */
function normalizeChainEntry(entry: { id?: unknown; name?: unknown; models?: unknown; strategy?: unknown; stickyLimit?: unknown; enabled?: unknown }): Chain | null {
  const rawName = typeof entry.name === 'string' ? entry.name.trim() : ''
  const rawId = typeof entry.id === 'string' ? entry.id.trim() : ''
  if (!rawName && !rawId) return null
  const { name, id } = resolveChainIdentity(rawName, rawId)
  const models = [...new Set((Array.isArray(entry.models) ? entry.models : []).filter((m): m is string => typeof m === 'string' && validateLink(m)))]
  const strategy = asStrategy(entry.strategy) ?? 'fallback'
  const stickyLimit = clampStickyLimit(typeof entry.stickyLimit === 'number' ? entry.stickyLimit : 1)
  const enabled = entry.enabled !== false
  return { id, name, models, strategy, stickyLimit, enabled }
}

/** Derive a chain's name and id from stored raw values, preferring stored id. */
function resolveChainIdentity(rawName: string, rawId: string): { name: string; id: string } {
  if (rawName !== '') return { name: rawName, id: rawId !== '' ? rawId : chainId(rawName) }
  const fromId = rawId.slice(CHAIN_PREFIX.length) || 'unnamed chain'
  return { name: fromId, id: rawId }
}

/** Remove duplicate chains by id, keeping the first occurrence. */
function dedupeById(chains: Chain[]): Chain[] {
  return chains.filter((chain, index, self) => index === self.findIndex((c) => c.id === chain.id))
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
function splitStrategyField(links: string[]): { links: string[]; strategy: ChainStrategy; stickyLimit: number } {
  const last = links[links.length - 1]
  if (!last || links.length < 2 || !STRATEGY_FIELD.test(last)) {
    return { links, strategy: 'fallback', stickyLimit: 1 }
  }
  const matched = STRATEGY_FIELD.exec(last)
  if (!matched) return { links, strategy: 'fallback', stickyLimit: 1 };
  return {
    links: links.slice(0, -1),
    strategy: asStrategy(matched[1]?.toLowerCase()) ?? 'fallback',
    stickyLimit: matched[2] !== undefined ? clampStickyLimit(Number(matched[2])) : 1,
  };
}

function validateChainAddFields(name: string, rawLinks: string[]): { error: string } | null {
  if (name === '') return { error: 'the chain needs a name' }
  if (rawLinks.length === 0) return { error: 'the chain needs at least one link' }
  const bad = rawLinks.find((link) => !validateLink(link))
  if (bad !== undefined) return { error: `"${bad}" is not a provider/model link` }
  return null
}

export function parseChainAdd(input: string): { name: string; models: string[]; strategy: ChainStrategy; stickyLimit: number } | { error: string } {
  const fields = String(input).split('|').map((field) => field.trim())
  while (fields.length > 0 && fields[fields.length - 1] === '') fields.pop()

  if (fields.length < 2) {
    return { error: 'usage: /ofm chain add <name> | <provider/model> | <provider/model> [| fallback|round-robin[:sticky]]' }
  }

  const name = fields[0] ?? ''
  const { links: rawLinks, strategy, stickyLimit } = splitStrategyField(fields.slice(1))

  const fieldError = validateChainAddFields(name, rawLinks)
  if (fieldError !== null) return fieldError

  return { name, models: [...new Set(rawLinks)], strategy, stickyLimit }
}

// ============================================================
// Capability intersection
// ============================================================
/** Input kinds every member supports. */
function commonInputs(models: RoutedModel[]): string[] {
  return ['text', 'image'].filter((kind) =>
    models.every((model) => (model.input ?? []).includes(kind)),
  )
}

/** Thinking levels every member supports. */
function commonLevels(models: RoutedModel[]): string[] {
  return PI_LEVELS.filter((level) => models.every((model) => supportsLevel(model, level)))
}

/** Smallest context window across members. */
function minContextWindow(models: RoutedModel[]): number {
  return Math.min(...models.map((model) => model.contextWindow ?? UNBOUNDED))
}

/** Smallest maxTokens across members. */
function minMaxTokens(models: RoutedModel[]): number {
  return Math.min(...models.map((model) => model.maxTokens ?? UNBOUNDED))
}

/**
 * The honest capacities of a chain: the intersection, never the union.
 *
 * A chain that advertised vision because its head supports it would hand a
 * text-only fallback an image it cannot read; a chain that advertised the head's
 * 1M window would overrun a 128K fallback. Only what every link can honour is
 * advertised, and a level any link refuses is not offered.
 */
function emptyIntersection(): {
  contextWindow?: number
  maxTokens?: number
  input?: string[]
  thinkingLevels?: string[]
} {
  return {}
}

function chainThinkingLevels(models: RoutedModel[]): string[] {
  const levels = commonLevels(models)
  return levels.length > 0 ? levels : ['off']
}

export function intersectCapabilities(
  models: ReadonlyArray<RoutedModel>,
): {
  contextWindow?: number
  maxTokens?: number
  input?: string[]
  thinkingLevels?: string[]
} {
  const members = models.filter((model): model is RoutedModel => Boolean(model))
  // No members means no intersection, which is an empty object: the caller
  // treats a missing dimension as "not advertised" rather than "empty".
  if (members.length === 0) return emptyIntersection()

  return {
    contextWindow: minContextWindow(members),
    maxTokens: minMaxTokens(members),
    input: commonInputs(members),
    thinkingLevels: chainThinkingLevels(members),
  }
}

function supportsLevel(model: RoutedModel, level: string): boolean {
  const map = model.thinkingLevelMap
  if (map === undefined || map === null) return level === 'off'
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

/**
 * The provider/model pair the router hands each link as, plus the dimensions a
 * chain intersects across its links. `resolveLink` returns the host's own model
 * object, which carries all of these.
 */
export interface RoutedModel {
  provider?: string
  id?: string
  input?: unknown[]
  contextWindow?: number
  maxTokens?: number
  thinkingLevelMap?: Record<string, unknown> | null
  [key: string]: unknown
}

function address(model: RoutedModel | undefined | null): string {
  return `${model?.provider ?? ''}/${model?.id ?? ''}`
}

/**
 * The router state a chain carries between turns.
 *
 * `index`/`cursor`/`windowTurn`/`turn` drive rotation, `walks` counts failures
 * since the last success, `failures` tallies them per address, and `lastPick`
 * records the address most recently dispatched.
 */
export interface ChainState {
  index?: number
  cursor?: number
  windowTurn?: number
  turn?: number
  walks?: number
  failures?: Record<string, number>
  lastPick?: string
}

export type MutableChainState = ChainState & Record<string, unknown>

function wrap(index: number, total: number): number {
  return ((index % total) + total) % total
}

function currentIndex(state: ChainState, total: number): number {
  return wrap(Number.isFinite(state.index) ? Number(state.index) : 0, total)
}

function positionOf(members: RoutedModel[], wanted: string): number {
  return members.findIndex((model) => address(model) === wanted)
}

function advanceFrom(wanted: string, state: ChainState, members: RoutedModel[]): MutableChainState {
  const position = positionOf(members, wanted)
  const next = wrap((position >= 0 ? position : currentIndex(state, members.length)) + 1, members.length)
  return { ...state, index: next, walks: (state.walks ?? 0) + 1 }
}

function isWalkLeft(state: ChainState, total: number): boolean {
  return (state.walks ?? 0) < Math.max(1, total - 1)
}

/** One assistant message, as the address reader needs it. */
interface AssistantMessageLike {
  role?: string
  stopReason?: string
  provider?: unknown
  model?: unknown
}

function lastAnswerIn(messages: unknown): string | undefined {
  const list: unknown[] = Array.isArray(messages) ? messages : []
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const message = list[index] as AssistantMessageLike | undefined
    if (message?.role !== 'assistant') continue
    if (message.stopReason === 'error' || message.stopReason === 'aborted') continue
    if (typeof message.provider !== 'string' || typeof message.model !== 'string') continue
    return `${message.provider}/${message.model}`
  }
  return undefined
}

/** One router request, as the chain decision reads it. */
export interface RouterRequest {
  previous?: { model?: RoutedModel }
  failed?: { model?: RoutedModel; message?: unknown }
  messages?: unknown
  reason?: string
  state?: ChainState
  quota?: Record<string, unknown>
  usage?: Record<string, unknown>
}

function getPreviousAddress(request: RouterRequest): string | undefined {
  if (request.previous?.model) {
    return address(request.previous.model)
  }
  const fromTranscript = lastAnswerIn(request.messages)
  return fromTranscript
}

function getFailedAddress(request: RouterRequest): string | undefined {
  return request.failed?.model ? address(request.failed.model) : undefined
}

export function isAdvanceable(message: unknown): boolean {
  const candidate = message as { stopReason?: string; errorMessage?: unknown } | undefined | null
  if (!candidate || typeof candidate !== 'object') return false
  if (candidate.stopReason === 'aborted') return false
  const text = toStringSafe(candidate.errorMessage ?? '')
  if (/context[\s\w]{0,20}(length|window)[\s\w]{0,20}(exceed|overflow)/i.test(text)) return false
  if (/context[\s\w]{0,10}length[\s\w]{0,10}exceeded/i.test(text)) return false
  return true
}

/** One quota window as the router reports it. */
interface QuotaWindow {
  kind?: string
  windowSeconds?: number
  remainingPercent?: number
  resetsAt?: unknown
}

/** One quota reading, either ok+windows or not usable at all. */
interface QuotaReading {
  status?: string
  checkedAt?: unknown
  windows?: unknown
}

function isQuotaUsable(quota: QuotaReading | undefined): quota is QuotaReading {
  const checked = Date.parse(toStringSafe(quota?.checkedAt ?? ''))
  return !!quota
    && ['ok', 'available'].includes(String(quota.status ?? ''))
    && Number.isFinite(checked)
}

function isValidQuotaWindow(w: unknown): w is QuotaWindow {
  const window = w as QuotaWindow
  return typeof window.remainingPercent === 'number' && window.remainingPercent >= 0 && window.remainingPercent <= 100
}

function getQuotaReadings(row: RoutedModel, quotaMap: Record<string, QuotaReading | undefined>, now: number): QuotaWindow[] {
  const addr = address(row)
  const quota = quotaMap[addr]
  if (!isQuotaUsable(quota)) return []
  const checked = Date.parse(toStringSafe(quota.checkedAt ?? ''))
  if (!Number.isFinite(checked) || now - checked > QUOTA_STALE_MS || checked > now + QUOTA_FUTURE_TOLERANCE_MS) return []
  const windows: unknown[] = Array.isArray(quota.windows) ? quota.windows : []
  return windows.filter(isValidQuotaWindow)
}

function getUsage(usageMap: Record<string, unknown>, row: RoutedModel): number | null {
  const use = usageMap[address(row)]
  return typeof use === 'number' && Number.isFinite(use) && use >= 0 ? use : null
}

/** One link's standing, as the strategy comparators rank it. */
interface ScoredLink {
  row: RoutedModel
  index: number
  exhausted: boolean
  known: boolean
  reset: number
  pace: number | null
  usage: number | null
}

function linkExhausted(windows: QuotaWindow[]): boolean {
  return windows.some((w) => (w.remainingPercent ?? 1) <= 0)
}

function liveWindows(windows: QuotaWindow[]): QuotaWindow[] {
  return windows.filter((w) => (w.remainingPercent ?? 0) > 0)
}

function earliestReset(live: QuotaWindow[]): number {
  const resets = live.map((w) => Date.parse(toStringSafe(w.resetsAt ?? ''))).filter(Number.isFinite)
  return resets.length > 0 ? Math.min(...resets) : UNBOUNDED
}

/** Score one chain link against quota/usage/known state. */
function scoreLink(row: RoutedModel, index: number, request: RouterRequest, now: number): ScoredLink {
  const quotaMap = (request.quota ?? {}) as Record<string, QuotaReading | undefined>
  const usageMap = (request.usage ?? {})
  const windows = getQuotaReadings(row, quotaMap, now)
  const exhausted = linkExhausted(windows)
  const live = liveWindows(windows)
  const reset = live.length > 0 ? earliestReset(live) : UNBOUNDED
  const weekly = windows.find((w) => w.kind === 'weekly' || w.windowSeconds === SECONDS_PER_WEEK)
  const pace = getPace(weekly, now)
  const usage = getUsage(usageMap, row)
  const known = windows.length > 0
  return { row, index, exhausted, known, reset, pace, usage }
}

function buildScored(members: RoutedModel[], request: RouterRequest, now: number): ScoredLink[] {
  return members.map((row, index) => scoreLink(row, index, request, now))
}

function getPace(weekly: QuotaWindow | undefined, now: number): number | null {
  const resetsAt = weekly === undefined ? '' : toStringSafe(weekly.resetsAt ?? '')
  if (!weekly || !Number.isFinite(Date.parse(resetsAt))) return null
  const hours = (Date.parse(resetsAt) - now) / MS_PER_HOUR
  const remaining = weekly.remainingPercent ?? 0
  return hours > 0 ? remaining / Math.max(hours, 1 / 60) : null
}

/** Compare two readings where one may be unknown; known beats unknown. */
function compareKnown(left: ScoredLink, right: ScoredLink, key: 'pace' | 'usage', descending = false): number {
  const leftValue = left[key]
  const rightValue = right[key]
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- value nullish guards intentional
  const leftHas = leftValue !== null && leftValue !== undefined
  const rightHas = rightValue !== null && rightValue !== undefined
  if (leftHas !== rightHas) return leftHas ? -1 : 1
  if (!leftHas || !rightHas || leftValue === rightValue) return 0
  return descending ? rightValue - leftValue : leftValue - rightValue
}

/** The strategy's own ordering, before the index tie-break. */
function strategyComparator(strategy: ChainStrategy): (left: ScoredLink, right: ScoredLink) => number {
  if (strategy === 'usage') return (left, right) => compareKnown(left, right, 'usage')
  if (strategy === 'pace') return (left, right) => compareKnown(left, right, 'pace', true)
  return (left, right) => {
    if (left.known !== right.known) return left.known ? -1 : 1
    return left.reset - right.reset
  };
}

function sortScored(scored: ScoredLink[], strategy: ChainStrategy): ScoredLink[] {
  const compareStrategy = strategyComparator(strategy)
  return scored
    .filter((v) => !v.exhausted)
    .sort((left, right) => {
      if (left.exhausted !== right.exhausted) return left.exhausted ? 1 : -1
      const byStrategy = compareStrategy(left, right)
      return byStrategy !== 0 ? byStrategy : left.index - right.index
    })
}

/** Pick the best member index for smart/usage/pace strategies. */
function pickBestLink(chain: Chain, members: RoutedModel[], request: RouterRequest): number {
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
function initialState(request: RouterRequest): MutableChainState {
  const bare: MutableChainState = { index: 0, cursor: 0, windowTurn: 0, turn: 0, walks: 0, failures: {} }
  // A first turn carries no persisted state, so the seed stands alone.
  return request.state ? { ...bare, ...request.state } : bare
}

function isLastPickDead(state: ChainState, previousAddress: string | undefined): boolean {
  return typeof state.lastPick === 'string' && state.lastPick !== ''
    && state.lastPick !== previousAddress
}

/** The address the chain should move away from, if any. */
function resolveDeadAddress(
  state: ChainState,
  previousAddress: string | undefined,
  failedAddress: string | undefined,
  request: RouterRequest,
  total: number,
): string | undefined {
  if (failedAddress !== undefined) {
    return isAdvanceable(request.failed?.message) ? failedAddress : undefined
  }
  return isLastPickDead(state, previousAddress) && isWalkLeft(state, total) ? state.lastPick : undefined
}

/** Clear the failure streak on the address that answered. */
function clearFailureStreak(state: MutableChainState, previousAddress: string | undefined): MutableChainState {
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
/** Round-robin: advance the cursor one member per full sticky window. */
function roundRobinTurn(chain: Chain, state: MutableChainState, total: number): MutableChainState {
  const cursor = typeof state.cursor === 'number' && Number.isFinite(state.cursor) ? state.cursor : 0
  const windowTurn = (typeof state.windowTurn === 'number' && Number.isFinite(state.windowTurn) ? state.windowTurn : 0) + 1
  const full = windowTurn >= chain.stickyLimit
  return {
    ...state,
    index: wrap(cursor, total),
    windowTurn: full ? 0 : windowTurn,
    cursor: full ? cursor + 1 : cursor,
    turn: (typeof state.turn === 'number' && Number.isFinite(state.turn) ? state.turn : 0) + 1,
  }
}

/** Fallback: the first member under the failure threshold. */
function fallbackTurn(state: MutableChainState, total: number, members: RoutedModel[]): MutableChainState {
  const failures = state.failures ?? {}
  let idx = 0
  for (let i = 0; i < total; i++) {
    const addr = address(members[i])
    if ((failures[addr] ?? 0) < FAILURE_THRESHOLD) { idx = i; break }
  }
  return { ...state, index: idx, turn: 0 }
}

/** Count a non-retryable failure against the address and move past it. */
function recordDeadFailure(dead: string, state: MutableChainState, members: RoutedModel[]): MutableChainState {
  const failures = { ...state.failures }
  failures[dead] = (failures[dead] ?? 0) + 1
  return { ...advanceFrom(dead, state, members), turn: 0, failures }
}

function isScoredStrategy(strategy: ChainStrategy): boolean {
  return ['smart', 'usage', 'pace'].includes(strategy)
}

function scoredTurn(
  chain: Chain,
  members: RoutedModel[],
  request: RouterRequest,
  state: MutableChainState,
): { state: MutableChainState } {
  return { state: { ...state, index: pickBestLink(chain, members, request), turn: 0 } }
}

function roundRobinPick(
  chain: Chain,
  state: MutableChainState,
  total: number,
): { state: MutableChainState } {
  return { state: roundRobinTurn(chain, state, total) }
}

function fallbackPick(
  state: MutableChainState,
  total: number,
  members: RoutedModel[],
): { state: MutableChainState } {
  return { state: fallbackTurn(state, total, members) }
}

/** Where a user turn lands, per the chain's strategy. */
function userTurnPick(
  chain: Chain,
  members: RoutedModel[],
  request: RouterRequest,
  state: MutableChainState,
  dead: string | undefined,
): { state: MutableChainState } {
  const total = members.length

  // A failure pi won't retry (quota, region) counts against the address.
  if (dead !== undefined) return { state: recordDeadFailure(dead, state, members) }

  if (isScoredStrategy(chain.strategy)) return scoredTurn(chain, members, request, state)
  if (chain.strategy === 'round-robin') return roundRobinPick(chain, state, total)
  return fallbackPick(state, total, members)
}

/** Apply the retry and user-turn transitions that follow the continuation check. */
function applyRequestTransitions(
  chain: Chain,
  members: RoutedModel[],
  request: RouterRequest,
  state: MutableChainState,
  dead: string | undefined,
): MutableChainState {
  // Retry: advance past the failed link
  if (request.reason === 'retry' && dead !== undefined) state = advanceFrom(dead, state, members)
  // User turn: apply the strategy's own rule
  if (request.reason === 'user') state = userTurnPick(chain, members, request, state, dead).state
  return state
}

/** The decision, stamping the chosen address as the chain's last pick. */
function finalPick(state: MutableChainState, total: number, members: RoutedModel[]): { index: number; state: MutableChainState } {
  const index = currentIndex(state, total)
  return { index, state: { ...state, lastPick: address(members[index]) } }
}

/** Prepare the initial chain state from the request turn. */
function prepareLinkState(
  turn: RouterRequest,
): { state: MutableChainState; previousAddress: string | undefined; failedAddress: string | undefined } {
  const state = initialState(turn)
  const previousAddress = getPreviousAddress(turn)
  const failedAddress = getFailedAddress(turn)
  return { state, previousAddress, failedAddress }
}

/**
 * The chain decision for one request, as `{ index, state }`.
 */
export function decideLink({
  chain,
  members,
  request,
}: {
  chain: Chain
  members: RoutedModel[]
  /** A first turn may carry no request at all: the chain then seeds and picks. */
  request?: RouterRequest
}): { index: number; state: MutableChainState } {
  const turn: RouterRequest = request ?? {}
  const { state: initialState, previousAddress, failedAddress } = prepareLinkState(turn)
  const dead = resolveDeadAddress(initialState, previousAddress, failedAddress, turn, members.length)
  let state = clearFailureStreak(initialState, previousAddress)
  const continuation = continuationPick(members, turn, previousAddress, state)
  if (continuation) return continuation
  state = applyRequestTransitions(chain, members, turn, state, dead)
  return finalPick(state, members.length, members)
}

/** Decide continuation when the previous model answered. */
function continuationPick(
  members: RoutedModel[],
  turn: RouterRequest,
  previousAddress: string | undefined,
  state: MutableChainState,
): { index: number; state: MutableChainState } | null {
  // Only a genuine continuation may stay put; a user turn names a previous
  // answer but must still take its strategy's own rule (counting the dead pick,
  // or advancing the round-robin cursor).
  if (turn.reason !== 'continuation') return null
  if (!previousAddress) return null
  const index = members.findIndex((m) => address(m) === previousAddress)
  return index >= 0 ? { index, state } : null
}