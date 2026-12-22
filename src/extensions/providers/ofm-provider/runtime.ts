/**
 * The chain runtime: how a chain resolves its links, registers itself as a
 * virtual model, and describes itself to the user.
 *
 * Extracted from the extension factory so both the factory and the `/ofm`
 * command handlers drive the *same* registration path. When these lived inline
 * in the factory, the command had to re-register by re-implementing a slice of
 * the route, and the two paths drifted.
 *
 * @module pi-extension/ofm/runtime.js
 */

import type { ExtensionAPI, ExtensionContext, ModelRoute, ModelRouteRequest } from "@earendil-works/pi-coding-agent";

/** One routed request, as the chain's `route` receives it (its first argument). */
interface RoutedRequest {
  thinkingLevel?: unknown
  reason?: unknown
  state?: unknown
  previous?: { model?: RoutedModel }
  failed?: { model?: RoutedModel; message?: unknown }
  messages?: unknown
  quota?: Record<string, unknown>
  usage?: Record<string, unknown>
  [key: string]: unknown
}

/** The route context (its second argument): how links are resolved. */
interface RouteContext {
  modelRegistry?: { find: (provider: string, modelId: string) => unknown }
  request?: unknown
  [key: string]: unknown
}

/** A resolved chain model link. */
interface ChainLink {
  provider: string
  id: string
  thinkingLevelMap?: Record<string, unknown>
  [key: string]: unknown
}

type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

const LEVEL_ORDER: ThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

import {
  CHAIN_PREFIX,
  CHAIN_PROVIDER,
  decideLink,
  intersectCapabilities,
  type Chain,
  type RoutedModel,
  type RouterRequest,
} from './chains.js'

/** Resolve one `provider/model` address against the live registry. */
export function resolveLink(ctx: RouteContext, address: string): ChainLink | undefined {
  const slash = address.indexOf('/')
  if (slash <= 0 || slash === address.length - 1) return undefined
  const found = ctx.modelRegistry?.find(address.slice(0, slash), address.slice(slash + 1))
  if (found === undefined || found === null || typeof found !== 'object') return undefined
  return found as unknown as ChainLink
}

/** Check whether a level value is present and non-null in the model's level map. */
function levelIsHonored(map: Record<string, unknown>, level: ThinkingLevel): boolean {
  return map[level] !== undefined && map[level] !== null
}

/**
 * The highest level the picked model actually accepts; `off` always is.
 *
 * A model advertises a map of the levels it honours, and a request for a level
 * it does not list is moved to the nearest one it does — upward first, so a
 * request for `high` on a model that tops out at `medium` thinks more rather
 * than less. Without this, a level the fallback cannot honour would be sent
 * verbatim and the fallback would either ignore it or reject the request.
 */
export function clampLevel(level: unknown, model: ChainLink): ThinkingLevel {
  const map = model.thinkingLevelMap
  if (map === undefined) return 'off'
  const levelStr = typeof level === 'string' ? level : 'off'
  if (levelIsHonored(map, levelStr as ThinkingLevel)) return levelStr as ThinkingLevel
  const wanted = LEVEL_ORDER.indexOf(levelStr as ThinkingLevel)
  for (let step = wanted + 1; step < LEVEL_ORDER.length; step += 1) {
    const lvl = LEVEL_ORDER[step]
    if (lvl !== undefined && levelIsHonored(map, lvl)) return lvl
  }
  for (let step = wanted - 1; step >= 0; step -= 1) {
    const lvl = LEVEL_ORDER[step]
    if (lvl !== undefined && levelIsHonored(map, lvl)) return lvl
  }
  return 'off'
}

/**
 * Register (or re-register) one chain as a virtual model.
 *
 * Re-registering is how an edit takes effect: `pi.registerVirtualModel` with an
 * already-known provider/id replaces the entry, so there is no teardown to get
 * wrong. Links are resolved twice on purpose — once here for the advertised
 * limits and once inside `route` on the live request — because the roster moves
 * between refreshes, and pi replaces both with the dispatched model's own
 * values after the first response either way.
 */
export function registerChain(pi: ExtensionAPI, chain: Chain, ctx?: RouteContext | null): void {
  const members = (ctx === undefined || ctx === null ? [] : chain.models.map((address: string) => resolveLink(ctx, address)).filter(Boolean)) as RoutedModel[]
  const limits = intersectCapabilities(members)
  const thinkingLevels: readonly ThinkingLevel[] = (limits.thinkingLevels ?? ['off']) as readonly ThinkingLevel[]
  const contextWindow = limits.contextWindow === undefined ? undefined : limits.contextWindow
  const maxTokens = limits.maxTokens === undefined ? undefined : limits.maxTokens
  const input = limits.input === undefined ? undefined : [...limits.input] as ('text' | 'image')[]
  pi.registerVirtualModel({
    provider: CHAIN_PROVIDER,
    id: chain.id.slice(CHAIN_PREFIX.length),
    name: chain.name,
    thinkingLevels,
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(maxTokens === undefined ? {} : { maxTokens }),
    ...(input === undefined ? {} : { input }),
    route: (request: ModelRouteRequest<unknown>, routeCtx: ExtensionContext): ModelRoute<unknown> =>
      routeChain(chain, request as unknown as RoutedRequest, routeCtx as unknown as RouteContext, members) as unknown as ModelRoute<unknown>,
  })
}

function pickLink(chain: Chain, ctx: RouteContext): ChainLink[] {
  return chain.models
    .map((address: string) => resolveLink(ctx, address))
    .filter(Boolean) as ChainLink[]
}

function routeChain(
  chain: Chain,
  request: RoutedRequest,
  ctx: RouteContext,
  _members: RoutedModel[],
): { model: ChainLink; thinkingLevel: ThinkingLevel; state: unknown } {
  const links = pickLink(chain, ctx)
  if (links.length === 0) {
    throw new Error(`the chain "${chain.name}" has no link that exists right now: ${chain.models.join(', ')}`)
  }
  const { index, state } = decideLink({ chain, members: links, request: request as unknown as RouterRequest })
  const model = links[index]
  if (!model) throw new Error(`no chain link at index ${index}`)
  return {
    model,
    thinkingLevel: clampLevel(request.thinkingLevel ?? 'off', model),
    state,
  }
}

/** Register every enabled chain, after the lanes exist to resolve links against. */
export function registerChains(pi: ExtensionAPI, chains: Chain[], ctx?: RouteContext | null): void {
  for (const chain of chains) {
    if (chain.enabled === false) continue
    registerChain(pi, chain, ctx)
  }
}

/** Resolve a link or return undefined for display purposes. */
function resolveLinkOrUndefined(ctx: RouteContext | null | undefined, address: string): ChainLink | undefined {
  if (ctx === null || ctx === undefined) return undefined
  return resolveLink(ctx, address)
}

/** Describe the chains for the command's status output. */
export function describeChains(ctx: RouteContext | null | undefined, chains: Chain[]): string {
  if (chains.length === 0) return 'no chains yet — add one with /ofm chain add'
  return chains
    .map((chain) => {
      const live = chain.models.filter((address: string) => resolveLinkOrUndefined(ctx, address) !== undefined)
      const links = chain.models
        .map((address: string) => `${resolveLinkOrUndefined(ctx, address) ? '' : '⚠ '}${address}`)
        .join(' → ')
      const strategy = chain.strategy + (chain.stickyLimit > 1 ? `:${chain.stickyLimit}` : '')
      return `${chain.enabled === false ? '⏸ ' : '▶ '}${chain.id}  ${chain.name}  [${strategy}]  ${live.length}/${chain.models.length} live  ${links}`
    })
    .join('\n')
}

/** The id a chain is registered under, i.e. the stored id minus its prefix. */
export function chainLocalId(chain: Chain): string {
  return chain.id.slice(CHAIN_PREFIX.length)
}

/** Remove a chain's virtual model; the inverse of `registerChain`. */
export function unregisterChain(pi: ExtensionAPI, chain: Chain): void {
  pi.unregisterVirtualModel(CHAIN_PROVIDER, chainLocalId(chain))
}
