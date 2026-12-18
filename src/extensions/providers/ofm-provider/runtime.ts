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

import {
  CHAIN_PREFIX,
  CHAIN_PROVIDER,
  decideLink,
  intersectCapabilities,
} from './chains.js'

/** Resolve one `provider/model` address against the live registry. */
export function resolveLink(ctx: any, address: string) {
  const slash = address.indexOf('/')
  if (slash <= 0 || slash === address.length - 1) return undefined
  return ctx.modelRegistry.find(address.slice(0, slash), address.slice(slash + 1))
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
export function clampLevel(level: any, model: any) {
  const map = model.thinkingLevelMap
  if (map === undefined) return 'off'
  if (map[level] !== undefined && map[level] !== null) return level
  const order = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
  const wanted = order.indexOf(level)
  for (let step = wanted + 1; step < order.length; step += 1) {
    if (map[order[step]] !== undefined && map[order[step]] !== null) return order[step]
  }
  for (let step = wanted - 1; step >= 0; step -= 1) {
    if (map[order[step]] !== undefined && map[order[step]] !== null) return order[step]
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
export function registerChain(pi: any, chain: any, ctx?: any) {
  const members = ctx === undefined ? [] : chain.models.map((address: string) => resolveLink(ctx, address)).filter(Boolean)
  const limits = intersectCapabilities(members)
  pi.registerVirtualModel({
    provider: CHAIN_PROVIDER,
    id: chain.id.slice(CHAIN_PREFIX.length),
    name: chain.name,
    thinkingLevels: limits.thinkingLevels ?? ['off'],
    ...(limits.contextWindow === undefined ? {} : { contextWindow: limits.contextWindow }),
    ...(limits.maxTokens === undefined ? {} : { maxTokens: limits.maxTokens }),
    ...(limits.input === undefined ? {} : { input: limits.input }),
    route: (request: any, routeCtx: any) => routeChain(chain, routeCtx, members),
  })
}

function routeChain(chain: any, routeCtx: any, _members: any[]): { model: any; thinkingLevel: any; state: any } {
  const links = chain.models.map((address: string) => resolveLink(routeCtx, address)).filter(Boolean)
  if (links.length === 0) {
    throw new Error(`the chain "${chain.name}" has no link that exists right now: ${chain.models.join(', ')}`)
  }
  const { index, state } = decideLink({ chain, members: links, request: routeCtx.request })
  const model = links[index]
  return { model, thinkingLevel: clampLevel(routeCtx.request.thinkingLevel, model), state }
}

/** Register every enabled chain, after the lanes exist to resolve links against. */
export function registerChains(pi: any, chains: any[], ctx?: any) {
  for (const chain of chains) {
    if (chain.enabled === false) continue
    registerChain(pi, chain, ctx)
  }
}

/** Describe the chains for the command's status output. */
export function describeChains(ctx: any, chains: any[]) {
  if (chains.length === 0) return 'no chains yet — add one with /ofm chain add'
  return chains
    .map((chain) => {
      const live = chain.models.filter((address: string) => resolveLink(ctx, address) !== undefined)
      const links = chain.models
        .map((address: string) => `${resolveLink(ctx, address) ? '' : '⚠ '}${address}`)
        .join(' → ')
      const strategy = chain.strategy + (chain.stickyLimit > 1 ? `:${chain.stickyLimit}` : '')
      return `${chain.enabled === false ? '⏸ ' : '▶ '}${chain.id}  ${chain.name}  [${strategy}]  ${live.length}/${chain.models.length} live  ${links}`
    })
    .join('\n')
}

/** The id a chain is registered under, i.e. the stored id minus its prefix. */
export function chainLocalId(chain: any) {
  return chain.id.slice(CHAIN_PREFIX.length)
}

/** Remove a chain's virtual model; the inverse of `registerChain`. */
export function unregisterChain(pi: any, chain: any) {
  pi.unregisterVirtualModel(CHAIN_PROVIDER, chainLocalId(chain))
}