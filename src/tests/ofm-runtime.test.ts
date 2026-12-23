/**
 * OFM Chain Runtime Tests
 *
 * `runtime.ts` is the extracted chain runtime — the module the factory and the
 * `/ofm` command both drive, so they cannot drift apart. Three of its functions
 * are pure and untested; two of them decide whether a *turn* works:
 *
 * - **`clampLevel`** — a request for a thinking level a fallback cannot honour
 *   must be moved to one it can, **upward first**, so a request for `high` on a
 *   model that tops out at `medium` thinks more rather than less. Sent verbatim,
 *   the level is either ignored or the request is rejected.
 * - **`resolveLink`** — the address→model lookup that every chain registration
 *   and every route depends on. A malformed address must resolve to `undefined`
 *   rather than half an address being looked up.
 * - **`registerChain`'s advertised limits** — the intersection of what every link
 *   can honour, never the union, so a chain with one vision link does not hand
 *   an image to a text-only fallback.
 */

import { describe, expect, it } from "vitest";

import {
  chainLocalId,
  clampLevel,
  describeChains,
  registerChain,
  registerChains,
  resolveLink,
  unregisterChain,
} from "../extensions/providers/ofm-provider/runtime.js";

/** A model advertising the levels it honours. */
const modelWith = (levels: Record<string, string | null>) => ({ thinkingLevelMap: levels } as any);

const FULL = modelWith({ off: "off", minimal: "minimal", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" });

describe("resolveLink", () => {
  const ctx = {
    modelRegistry: {
      find: (provider: string, id: string) =>
        provider === "ofm-kilo" && id.startsWith("good-") ? { provider, id } : undefined,
    },
  } as any;

  it("resolves a well-formed provider/model address", () => {
    expect(resolveLink(ctx, "ofm-kilo/good-a")).toEqual({ provider: "ofm-kilo", id: "good-a" });
  });

  it("returns undefined for an address with no separator", () => {
    expect(resolveLink(ctx, "ofm-kilo")).toBeUndefined();
  });

  it("returns undefined for an address that starts with the separator", () => {
    // A leading slash is not a provider name.
    expect(resolveLink(ctx, "/model")).toBeUndefined();
  });

  it("returns undefined for an address that ends with the separator", () => {
    expect(resolveLink(ctx, "provider/")).toBeUndefined();
  });

  it("splits on the FIRST separator, so a model id containing one survives", () => {
    const nested = {
      modelRegistry: { find: (p: string, id: string) => ({ provider: p, id }) },
    } as any;
    expect(resolveLink(nested, "provider/model:tag")).toEqual({ provider: "provider", id: "model:tag" });
  });

  it("returns undefined when the registry has no such model", () => {
    expect(resolveLink(ctx, "ofm-kilo/nope")).toBeUndefined();
    expect(resolveLink(ctx, "other-provider/good-a")).toBeUndefined();
  });
});

describe("clampLevel", () => {
  it("returns off for a model with no thinking map", () => {
    // No map means the model supports no level but off.
    expect(clampLevel("high", { thinkingLevelMap: undefined })).toBe("off");
    expect(clampLevel("high", {})).toBe("off");
  });

  it("returns the level itself when the model honours it", () => {
    for (const level of ["off", "low", "medium", "high", "max"]) {
      expect(clampLevel(level, FULL)).toBe(level);
    }
  });

  it("moves an unsupported level UP first, so a capped request thinks more", () => {
    // The model tops out at medium; a request for high becomes medium rather
    // than dropping to low.
    const capped = modelWith({ off: "off", low: "low", medium: "medium" });
    expect(clampLevel("high", capped)).toBe("medium");
    expect(clampLevel("xhigh", capped)).toBe("medium");
  });

  it("moves DOWN when nothing above is supported", () => {
    const lowly = modelWith({ off: "off", minimal: "minimal" });
    expect(clampLevel("high", lowly)).toBe("minimal");
  });

  it("moves up past an explicitly-null rung to the next supported one", () => {
    // `null` means "this level is not on this model", so it is skipped, not honoured.
    const withHoles = modelWith({ off: "off", low: null, medium: "medium", high: "high" });
    expect(clampLevel("low", withHoles)).toBe("medium");
  });

  it("returns off for an unrecognised level rather than sending it verbatim", () => {
    // Sending a level the model never listed is the bug this prevents.
    expect(clampLevel("bogus", FULL)).toBe("off");
    expect(clampLevel("", FULL)).toBe("off");
    expect(clampLevel(undefined, FULL)).toBe("off");
  });

  it("returns off when the model supports nothing at all", () => {
    expect(clampLevel("low", modelWith({ off: null }))).toBe("off");
  });

  it("prefers the nearest level upward over an equal distance downward", () => {
    const both = modelWith({ off: "off", minimal: "minimal", low: "low", medium: "medium" });
    // `high` is absent; `medium` is nearer above and `low` below — upward wins.
    expect(clampLevel("high", both)).toBe("medium");
  });
});

/** A fake `pi` that records the virtual models registered on it. */
function fakePi() {
  const registered: any[] = [];
  const unregistered: string[] = [];
  return {
    registered,
    unregistered,
    registerVirtualModel: (model: any) => registered.push(model),
    unregisterVirtualModel: (_provider: string, id: string) => unregistered.push(id),
  };
}

const chain = (over: Record<string, unknown> = {}) => ({
  id: "chain:my-chain",
  name: "My Chain",
  models: ["ofm-kilo/good-a", "ofm-kilo/good-b"],
  strategy: "fallback",
  stickyLimit: 1,
  enabled: true,
  ...over,
});

const ctxWith = (models: Record<string, any> = {}) => ({
  modelRegistry: { find: (p: string, id: string) => models[`${p}/${id}`] },
});

describe("registerChain — the advertised limits", () => {
  it("registers under the chain's own local id, not the prefixed one", () => {
    const pi = fakePi();
    registerChain(pi, chain());
    expect(pi.registered[0].id).toBe("my-chain");
  });

  it("advertises the INTERSECTION of what every link can honour", () => {
    // One vision link must not make the chain hand an image to a text-only link.
    const pi = fakePi();
    const ctx = ctxWith({
      "ofm-kilo/good-a": { id: "good-a", input: ["text", "image"], contextWindow: 1_000_000, maxTokens: 100 },
      "ofm-kilo/good-b": { id: "good-b", input: ["text"], contextWindow: 128_000, maxTokens: 4000 },
    });
    registerChain(pi, chain(), ctx);
    expect(pi.registered[0].input).toEqual(["text"]);
    expect(pi.registered[0].contextWindow).toBe(128_000);
    expect(pi.registered[0].maxTokens).toBe(100);
  });

  it("advertises the levels every link supports", () => {
    const pi = fakePi();
    const ctx = ctxWith({
      "ofm-kilo/good-a": { id: "good-a", thinkingLevelMap: FULL.thinkingLevelMap },
      "ofm-kilo/good-b": { id: "good-b", thinkingLevelMap: { off: "off", low: "low" } },
    });
    registerChain(pi, chain(), ctx);
    expect(pi.registered[0].thinkingLevels).toEqual(["off", "low"]);
  });

  it("falls back to off when no link advertises a thinking map", () => {
    const pi = fakePi();
    registerChain(pi, chain(), ctxWith({ "ofm-kilo/good-a": { id: "good-a" } }));
    expect(pi.registered[0].thinkingLevels).toEqual(["off"]);
  });

  it("omits the limits entirely when no link resolves at registration time", () => {
    // A chain registered before the lanes exist must still register, just without
    // limits it cannot know; pi fills in the dispatched model's own afterwards.
    const pi = fakePi();
    registerChain(pi, chain(), ctxWith({}));
    expect(pi.registered[0].contextWindow).toBeUndefined();
    expect(pi.registered[0].maxTokens).toBeUndefined();
    expect(pi.registered[0].input).toBeUndefined();
  });

  it("registers with no context at all, so the lanes can be registered later", () => {
    const pi = fakePi();
    registerChain(pi, chain());
    expect(pi.registered[0].id).toBe("my-chain");
    expect(pi.registered[0].contextWindow).toBeUndefined();
  });
});

describe("registerChain — the route it carries", () => {
  /** Register a chain with resolvable links and return its route function. */
  const routeFor = (chainValue = chain()) => {
    const pi = fakePi();
    const ctx = ctxWith({
      "ofm-kilo/good-a": { id: "good-a", provider: "ofm-kilo", thinkingLevelMap: { off: "off", low: "low" } },
      "ofm-kilo/good-b": { id: "good-b", provider: "ofm-kilo", thinkingLevelMap: FULL.thinkingLevelMap },
    });
    registerChain(pi, chainValue, ctx);
    return { route: pi.registered[0].route, ctx };
  };

  it("dispatches to the link decideLink picked", () => {
    const { route, ctx } = routeFor();
    const out = route({ reason: "user", state: {} }, ctx);
    expect(out.model.id).toBe("good-a");
  });

  it("clamps the requested level to the picked model", () => {
    const { route, ctx } = routeFor();
    const out = route({ reason: "user", state: {}, thinkingLevel: "high" }, ctx);
    // good-a supports off and low only, so `high` is clamped down.
    expect(out.thinkingLevel).toBe("low");
  });

  it("returns the router state the next turn needs", () => {
    const { route, ctx } = routeFor();
    const out = route({ reason: "user", state: {} }, ctx);
    expect(out.state).toBeTruthy();
  });

  it("names the chain when no link exists right now", () => {
    const pi = fakePi();
    registerChain(pi, chain(), ctxWith({}));
    expect(() => pi.registered[0].route({ reason: "user", state: {} }, ctxWith({}))).toThrow(
      /the chain \"My Chain\" has no link that exists right now/
    );
  });

  it("resolves links against the ROUTE context, not the registration context", () => {
    // The roster moves between refreshes, so the live request re-resolves.
    const pi = fakePi();
    registerChain(pi, chain(), ctxWith({}));
    const liveCtx = ctxWith({ "ofm-kilo/good-b": { id: "good-b", provider: "ofm-kilo" } });
    const out = pi.registered[0].route({ reason: "user", state: {} }, liveCtx);
    expect(out.model.id).toBe("good-b");
  });
});

describe("registerChains", () => {
  it("registers every enabled chain", () => {
    const pi = fakePi();
    registerChains(pi, [chain(), chain({ id: "chain:second", name: "Second" })], ctxWith({}));
    expect(pi.registered.map((m) => m.id)).toEqual(["my-chain", "second"]);
  });

  it("skips a disabled chain rather than registering an unusable model", () => {
    const pi = fakePi();
    registerChains(pi, [chain(), chain({ id: "chain:off", name: "Off", enabled: false })], ctxWith({}));
    expect(pi.registered).toHaveLength(1);
    expect(pi.registered[0].id).toBe("my-chain");
  });
});

describe("describeChains", () => {
  it("says so when there are no chains", () => {
    expect(describeChains(ctxWith({}), [])).toBe("no chains yet — add one with /ofm chain add");
  });

  it("marks a live link and warns on a dead one", () => {
    const ctx = ctxWith({ "ofm-kilo/good-a": { id: "good-a" } });
    const out = describeChains(ctx, [chain()]);
    expect(out).toContain(`${"ofm-kilo/good-a"} → ⚠ ofm-kilo/good-b`);
    expect(out).toContain("1/2 live");
  });

  it("names the strategy, with the sticky window only above 1", () => {
    expect(describeChains(ctxWith({}), [chain({ strategy: "fallback" })])).toContain("[fallback]");
    expect(describeChains(ctxWith({}), [chain({ strategy: "round-robin", stickyLimit: 3 })])).toContain("[round-robin:3]");
  });

  it("marks a disabled chain distinctly", () => {
    expect(describeChains(ctxWith({}), [chain({ enabled: false })])).toContain("⏸");
    expect(describeChains(ctxWith({}), [chain()])).toContain("▶");
  });

  it("describes several chains, one line each", () => {
    const out = describeChains(ctxWith({}), [chain(), chain({ id: "chain:second", name: "Second" })]);
    expect(out.split("\n")).toHaveLength(2);
  });
});

describe("chainLocalId and unregisterChain", () => {
  it("strips the chain prefix from the stored id", () => {
    expect(chainLocalId(chain())).toBe("my-chain");
  });

  it("unregisters under the provider the chain was registered with", () => {
    const pi = fakePi();
    unregisterChain(pi, chain());
    expect(pi.unregistered).toEqual(["my-chain"]);
  });

  it("round-trips register and unregister to the same id", () => {
    const pi = fakePi();
    registerChain(pi, chain());
    unregisterChain(pi, chain());
    expect(pi.unregistered).toEqual([pi.registered[0].id]);
  });
});