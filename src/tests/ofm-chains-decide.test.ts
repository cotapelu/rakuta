/**
 * `chains.ts` — the decideLink state machine and the parser validation arms
 * the main suite leaves open (27 branch sites): transcript fallback, the
 * lastPick recovery reset, the walk budget, the retry/continuation guards, the
 * smart/usage/pace comparators, the round-robin window, the fallback failure
 * threshold, and the parse-time validations.
 */

import { describe, expect, it } from "vitest";
import {
  decideLink,
  isAdvanceable,
  parseChainAdd,
  parseChainSetLinks,
  parseLinkList,
  buildChainEdit,
  normalizeChains,
} from "../extensions/providers/ofm-provider/chains.js";

const member = (id: string, over: Record<string, unknown> = {}) => ({
  provider: "ofm-kilo",
  id,
  ...over,
});

const chain = (over: Record<string, unknown> = {}) => ({
  id: "chain:c",
  name: "c",
  strategy: "fallback",
  stickyLimit: 2,
  enabled: true,
  links: ["ofm-kilo/a", "ofm-kilo/b"],
  ...over,
});

const members = () => [member("a"), member("b")];

/** An assistant transcript entry that names a model. */
const assistant = (id: string, over: Record<string, unknown> = {}) => ({
  role: "assistant",
  provider: "ofm-kilo",
  model: id,
  ...over,
});

describe("decideLink — previous-address resolution", () => {
  it("falls back to the last non-error assistant message when previous is absent", () => {
    const out = decideLink({
      chain: chain(),
      members: members(),
      request: {
        reason: "continuation",
        messages: [assistant("a", { stopReason: "error" }), assistant("b")],
      },
    });
    expect(out.index).toBe(1);
  });

  it("ignores assistant messages that errored, aborted or lack a model", () => {
    const out = decideLink({
      chain: chain(),
      members: members(),
      request: {
        reason: "user",
        messages: [assistant("a", { stopReason: "aborted" }), { role: "assistant" }],
      },
    });
    // Nothing resolved -> no dead pick -> index unchanged.
    expect(out.index).toBe(0);
  });
});

describe("decideLink — recovery and walk budget", () => {
  it("resets the walk counter and clears the failure when the last pick answers", () => {
    const out = decideLink({
      chain: chain(),
      members: members(),
      request: {
        reason: "user",
        previous: { model: { provider: "ofm-kilo", id: "a" } },
        state: { index: 0, lastPick: "ofm-kilo/a", walks: 3, failures: { "ofm-kilo/a": 2 } },
      },
    });
    expect(out.state.walks).toBe(0);
    expect(out.state.failures["ofm-kilo/a"]).toBeUndefined();
  });

  it("stops advancing once the walk budget is spent", () => {
    // An explicit `failed` is authoritative and bypasses the walk budget;
    // the budget gates only the last-pick path, so this scenario omits it.
    const out = decideLink({
      chain: chain(),
      members: members(),
      request: {
        reason: "retry",
        state: { index: 0, lastPick: "ofm-kilo/a", walks: 5, failures: {} },
      },
    });
    expect(out.index).toBe(0);
  });

  it("does not advance for an abort the user chose", () => {
    const out = decideLink({
      chain: chain(),
      members: members(),
      request: {
        reason: "retry",
        failed: { model: { provider: "ofm-kilo", id: "a" }, message: { stopReason: "aborted" } },
        state: { index: 0, lastPick: "ofm-kilo/a", walks: 0, failures: {} },
      },
    });
    expect(out.index).toBe(0);
  });

  it("does not advance for a context-length overflow", () => {
    const out = decideLink({
      chain: chain(),
      members: members(),
      request: {
        reason: "retry",
        failed: { model: { provider: "ofm-kilo", id: "a" }, message: { errorMessage: "context length exceeded" } },
        state: { index: 0, lastPick: "ofm-kilo/a", walks: 0, failures: {} },
      },
    });
    expect(out.index).toBe(0);
  });
});

describe("decideLink — strategies", () => {
  const pick = (strategy: string, over: Record<string, unknown> = {}) =>
    decideLink({
      chain: chain({ strategy }),
      members: members(),
      request: { reason: "user", state: {}, ...over },
    });

  it("advances the round-robin cursor when the sticky window fills", () => {
    const first = pick("round-robin", { state: { cursor: 0, windowTurn: 1 } });
    expect(first.index).toBe(0);
    const second = pick("round-robin", { state: first.state });
    expect(second.index).toBe(1);
    expect(second.state.cursor).toBe(1);
  });

  it("skips links that reached the failure threshold under fallback", () => {
    const out = pick("fallback", { state: { failures: { "ofm-kilo/a": 3 } } });
    expect(out.index).toBe(1);
  });

  it("keeps index 0 when every link is past the threshold", () => {
    const out = pick("fallback", { state: { failures: { "ofm-kilo/a": 3, "ofm-kilo/b": 3 } } });
    expect(out.index).toBe(0);
  });

  it("uses the smart scorer for smart, usage and pace", () => {
    for (const strategy of ["smart", "usage", "pace"]) {
      const out = pick(strategy, { quota: {}, usage: {} });
      expect(out.index).toBeTypeOf("number");
    }
  });
});

describe("isAdvanceable", () => {
  it("rejects non-objects, aborts and context-overflow messages", () => {
    expect(isAdvanceable(undefined)).toBe(false);
    expect(isAdvanceable("stop")).toBe(false);
    expect(isAdvanceable({ stopReason: "aborted" })).toBe(false);
    expect(isAdvanceable({ errorMessage: "context window exceeded" })).toBe(false);
    expect(isAdvanceable({ errorMessage: "quota" })).toBe(true);
  });
});

describe("parse validations", () => {
  it("returns no links for blank input and flags a malformed one", () => {
    // parseLinkList reports malformed links via `bad`; empty input is simply
    // an empty list (the "needs at least one link" error is buildChainEdit's).
    expect(parseLinkList("   ").links).toEqual([]);
    expect(parseLinkList("ofm-kilo/a | not a link").bad).toBe("not a link");
  });

  it("rejects an empty links argument and a round-robin sticky limit below one", () => {
    expect(parseChainSetLinks("").error).toBeDefined();
    expect(parseChainSetLinks("a/b --strategy round-robin --sticky 0").error).toBeDefined();
  });

  it("rejects a chain-add with no models", () => {
    expect(parseChainAdd("name").error).toBeDefined();
  });

  it("falls back through current strategy to fallback when building an edit", () => {
    const edit = buildChainEdit({ current: { strategy: "usage" }, name: "x", links: ["a/b"], strategy: undefined });
    expect(edit.chain.strategy).toBe("usage");
    const bare = buildChainEdit({ current: {}, name: "x", links: ["a/b"], strategy: undefined });
    expect(bare.chain.strategy).toBe("fallback");
    const typo = buildChainEdit({ current: {}, name: "x", links: ["a/b"], strategy: "round-robim" });
    expect(typo.chain.strategy).toBe("fallback");
  });

  it("keeps the current sticky limit for a non-integer one", () => {
    const edit = buildChainEdit({ current: { stickyLimit: 4 }, name: "x", links: ["a/b"], strategy: "round-robin", stickyLimit: 2.5 });
    expect(edit.chain.stickyLimit).toBe(4);
    const clamped = buildChainEdit({ current: {}, name: "x", links: ["a/b"], strategy: "round-robin", stickyLimit: 99 });
    expect(clamped.chain.stickyLimit).toBe(16);
  });

  it("coerces non-string model entries while normalizing", () => {
    const rows = normalizeChains([{ id: "chain:x", name: "x", strategy: "fallback", models: [null, 42, { provider: "p", id: "m" }] }]);
    expect(rows).toHaveLength(0);
  });
});