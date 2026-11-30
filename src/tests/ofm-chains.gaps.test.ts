/**
 * `chains.ts` — the branch gaps the round-2 chain tests left.
 *
 * The 105 existing tests cover the headline contract of every export: the trust
 * boundary (`normalizeChains`), the parsers, and the routing decision
 * (`decideLink`) for the `fallback`, `round-robin` and dead-pick paths. What is
 * left open is everything that needs *state* to reach:
 *
 * - `pickBestLink`'s scoring, which only runs for the `smart`/`usage`/`pace`
 *   strategies on a `user` turn — so its quota reading, weekly-pace arithmetic
 *   and every arm of the comparator were untouched;
 * - the failure-bookkeeping arm of `decideLink`, which needs a `failures` map
 *   already present in the carried state;
 * - `lastAnswerIn`'s skip arms, which need a transcript whose last entry is not
 *   a usable assistant message.
 *
 * The scoring arms matter more than their size suggests: `usage` and `pace` are
 * the two strategies that read a *number*, and both have a "the number is
 * missing" arm that must fall back rather than sort undefined to the top.
 */

import { describe, expect, it } from "vitest";

import {
  buildChainEdit,
  decideLink,
  isAdvanceable,
  parseChainAdd,
  parseChainSetLinks,
} from "../extensions/providers/ofm-provider/chains.js";

const LINK_A = "ofm-kilo/kilo-codename";
const LINK_B = "ofm-kilo/kilo-fast";
const LINK_C = "ofm-opencode/grok-code";

const member = (id: string, provider = "ofm-kilo", extra: Record<string, unknown> = {}) => ({
  id,
  provider,
  name: id,
  ...extra,
});

/** A chain row as `normalizeChains` would hand it to `decideLink`. */
const chain = (over: Record<string, unknown> = {}) => ({
  id: "chain:my-chain",
  name: "My Chain",
  models: [LINK_A, LINK_B, LINK_C],
  strategy: "fallback",
  stickyLimit: 1,
  ...over,
});

const NOW = 1_700_000_000_000;
/** The lane records `checkedAt`/`resetsAt` as ISO strings, not epoch numbers. */
const iso = (ms: number) => new Date(ms).toISOString();

/** A quota reading as the lane records it. */
const quota = (
  status: string,
  windows: Array<Record<string, unknown>>,
  checkedAt: number = NOW,
) => ({ status, checkedAt: iso(checkedAt), windows });

describe("parseChainAdd — trailing separators", () => {
  it("drops a trailing empty field left by a trailing pipe", () => {
    // `while (fields.length > 0 && last === '') fields.pop()` — the arm that
    // keeps `C | a | b |` from failing the two-link minimum.
    expect(parseChainAdd(`C | ${LINK_A} | ${LINK_B} |`)).toEqual({
      name: "C",
      models: [LINK_A, LINK_B],
      strategy: "fallback",
      stickyLimit: 1,
    });
  });

  it("drops several trailing empty fields", () => {
    expect(parseChainAdd(`C | ${LINK_A} | ${LINK_B} |  |  `).models).toEqual([LINK_A, LINK_B]);
  });

  it("still refuses an input that is only separators", () => {
    expect(parseChainAdd(" | | ")).toHaveProperty("error");
  });
});

describe("sticky-window validation (a guard neither caller can reach)", () => {
  const current = { name: "My Chain", models: [LINK_A, LINK_B], strategy: "fallback", stickyLimit: 1 };
  const edit = (stickyLimit: number, strategy = "round-robin") =>
    buildChainEdit({ current, name: "My Chain", links: [LINK_A, LINK_B], strategy, stickyLimit });

  it("clamps a zero sticky window to the current value, not to an error", () => {
    // Pinned as deliberate dead code: `parseChainAdd`'s STRATEGY_FIELD only
    // matches `[1-9][0-9]{0,3}`, and buildChainEdit replaces any non-positive
    // value with `current.stickyLimit`. So the `stickyLimit < 1` error inside
    // parseChainAdd cannot be produced by either entry point. It stays as a
    // guard on future callers, which is why it is not simply deleted.
    expect(edit(0).chain.stickyLimit).toBe(1);
    expect(edit(0).error).toBeUndefined();
  });

  it("clamps a fractional sticky window the same way", () => {
    expect(edit(2.5).chain.stickyLimit).toBe(1);
  });

  it("honours an explicit positive window", () => {
    expect(edit(3).chain.stickyLimit).toBe(3);
  });

  it("clamps an over-large window to sixteen", () => {
    expect(edit(999).chain.stickyLimit).toBe(16);
  });

  it("applies the same clamp to a fallback edit", () => {
    expect(edit(0, "fallback").chain.stickyLimit).toBe(1);
  });

  it("falls back to the current strategy for an unknown one", () => {
    expect(edit(1, "nonsense").chain.strategy).toBe("fallback");
  });
});

describe("decideLink — state carried from a previous turn", () => {
  const request = (over: Record<string, unknown> = {}) => ({
    reason: "user",
    messages: [],
    state: {},
    ...over,
  });

  it("clears the failure counter for the link that answered", () => {
    // `if (failures[state.lastPick]) delete failures[state.lastPick]` — the arm
    // that only runs when lastPick is also the answering model.
    const members = [member("kilo-codename"), member("kilo-fast")];
    const out = decideLink({
      chain: chain({ models: [LINK_A, LINK_B] }),
      members,
      request: request({
        previous: { model: members[0] },
        state: { index: 0, lastPick: LINK_A, walks: 2, failures: { [LINK_A]: 2, [LINK_B]: 1 } },
      }),
    });
    expect(out.state.failures[LINK_A]).toBeUndefined();
    expect(out.state.failures[LINK_B]).toBe(1);
    expect(out.state.walks).toBe(0);
  });

  it("increments a counter for a pick that did not answer", () => {
    // kilo-fast is what answered, so the chain's own pick kilo-codename is dead:
    // the user-turn arm counts the failure and advances past it. Only the pick
    // that *did* answer has its counter cleared.
    const members = [member("kilo-codename"), member("kilo-fast")];
    const out = decideLink({
      chain: chain({ models: [LINK_A, LINK_B] }),
      members,
      request: request({
        previous: { model: members[1] },
        state: { index: 0, lastPick: LINK_A, failures: { [LINK_A]: 2 } },
      }),
    });
    expect(out.state.failures[LINK_A]).toBe(3);
    expect(out.index).toBe(1);
  });

  it("takes `previous` from the transcript when the request does not carry it", () => {
    // The transcript says kilo-fast answered while the chain's own last pick was
    // kilo-codename -- so that pick is dead and the chain advances to the next
    // link, which is exactly the model that answered.
    const members = [member("kilo-codename"), member("kilo-fast")];
    const out = decideLink({
      chain: chain({ models: [LINK_A, LINK_B] }),
      members,
      request: request({
        messages: [
          { role: "assistant", provider: "ofm-kilo", model: "kilo-fast", stopReason: "stop" },
        ],
        state: { index: 0, lastPick: LINK_A },
      }),
    });
    expect(out.index).toBe(1);
    expect(out.state.failures[LINK_A]).toBe(1);
    expect(out.state.lastPick).toBe(LINK_B);
  });

  it("skips a transcript entry that is not an assistant message", () => {
    // The `message?.role !== 'assistant'` arm: a leading user turn must not be
    // mistaken for the last answer, so the walk continues past it.
    const members = [member("kilo-codename"), member("kilo-fast")];
    const out = decideLink({
      chain: chain({ models: [LINK_A, LINK_B] }),
      members,
      request: request({
        messages: [
          { role: "user", content: "hi" },
          { role: "assistant", provider: "ofm-kilo", model: "kilo-fast", stopReason: "stop" },
        ],
        state: { index: 0, lastPick: LINK_A },
      }),
    });
    expect(out.index).toBe(1);
  });

  it("ignores a transcript that carries no usable message at all", () => {
    // Nothing usable: previousAddress stays undefined, so lastPickDead is true
    // and the failure-streak bookkeeping still runs.
    const members = [member("kilo-codename"), member("kilo-fast")];
    const out = decideLink({
      chain: chain({ models: [LINK_A, LINK_B] }),
      members,
      request: request({ messages: [{ role: "user" }], state: { index: 0, lastPick: LINK_A, walks: 0 } }),
    });
    expect(out.state.failures[LINK_A]).toBe(1);
  });

  it("skips an assistant message with no provider or model", () => {
    // The `typeof ... !== 'string'` arm: a partial transcript entry must be
    // ignored rather than turned into the address "undefined/undefined".
    const members = [member("kilo-codename"), member("kilo-fast")];
    const out = decideLink({
      chain: chain({ models: [LINK_A, LINK_B] }),
      members,
      request: request({
        messages: [
          { role: "assistant", stopReason: "stop" },
          { role: "assistant", provider: "ofm-kilo", model: "kilo-fast", stopReason: "stop" },
        ],
        state: { index: 0, lastPick: LINK_A },
      }),
    });
    expect(out.index).toBe(1);
  });

  it("skips an errored and an aborted assistant message", () => {
    const members = [member("kilo-codename"), member("kilo-fast")];
    const out = decideLink({
      chain: chain({ models: [LINK_A, LINK_B] }),
      members,
      request: request({
        messages: [
          { role: "assistant", provider: "ofm-opencode", model: "grok-code", stopReason: "aborted" },
          { role: "assistant", provider: "ofm-kilo", model: "kilo-fast", stopReason: "error" },
          { role: "assistant", provider: "ofm-kilo", model: "kilo-codename", stopReason: "stop" },
        ],
        state: { index: 0, lastPick: LINK_A },
      }),
    });
    // The only usable answer is kilo-codename, which is the chain's own last
    // pick: the failure streak is over, not advanced.
    expect(out.index).toBe(0);
    expect(out.state.walks).toBe(0);
  });

  it("counts a failure against the dead link on a user turn", () => {
    // Two links means the walk cap `Math.max(1, total - 1)` is 1, so the walk
    // stays put with walks=1; a third link is what actually advances.
    const two = [member("kilo-codename"), member("kilo-fast")];
    const capped = decideLink({
      chain: chain({ models: [LINK_A, LINK_B] }),
      members: two,
      request: request({ state: { index: 0, lastPick: LINK_A, walks: 1, failures: {} } }),
    });
    expect(capped.index).toBe(0);
    expect(capped.state.walks).toBe(1);

    const three = [member("kilo-codename"), member("kilo-fast"), member("grok-code", "ofm-opencode")];
    const advanced = decideLink({
      chain: chain({ models: [LINK_A, LINK_B, LINK_C] }),
      members: three,
      request: request({ state: { index: 0, lastPick: LINK_A, walks: 1, failures: {} } }),
    });
    expect(advanced.index).toBe(1);
    expect(advanced.state.failures[LINK_A]).toBe(1);
  });
});

describe("decideLink — quota-aware strategies", () => {
  const members = [
    member("kilo-codename", "ofm-kilo", { contextWindow: 200_000, maxTokens: 8_000 }),
    member("kilo-fast", "ofm-kilo", { contextWindow: 100_000, maxTokens: 4_000 }),
    member("grok-code", "ofm-opencode", { contextWindow: 128_000, maxTokens: 4_000 }),
  ];
  const three = chain({ models: [LINK_A, LINK_B, LINK_C] });

  /** Freeze Date.now so the clock-based arms are deterministic. */
  const withFrozenClock = <T,>(fn: () => T): T => {
    const real = Date.now;
    Date.now = () => NOW;
    try {
      return fn();
    } finally {
      Date.now = real;
    }
  };

  const run = (strategy: string, request: Record<string, unknown>, chainOver: Record<string, unknown> = {}) =>
    withFrozenClock(() =>
      decideLink({
        chain: chain({ ...chainOver, strategy }),
        members,
        request: { reason: "user", messages: [], state: {}, ...request },
      }),
    );

  it("prefers a link whose quota reading is fresh over one with no reading", () => {
    const out = run("smart", {
      quota: {
        [LINK_B]: quota("available", [{ remainingPercent: 40, resetsAt: iso(NOW + 3_600_000) }], NOW),
      },
    });
    expect(out.index).toBe(1);
  });

  it("ignores a stale, an unknown-status and a clock-skewed reading", () => {
    // Every guard in `readings` must return [] rather than a usable window.
    const out = run("smart", {
      quota: {
        [LINK_A]: quota("available", [{ remainingPercent: 90, resetsAt: iso(NOW + 3_600_000) }], NOW - 16 * 60_000),
        [LINK_B]: quota("exhausted", [{ remainingPercent: 90, resetsAt: iso(NOW + 3_600_000) }], NOW),
        [LINK_C]: quota("available", [{ remainingPercent: 90, resetsAt: iso(NOW + 3_600_000) }], NOW + 5 * 60_000),
      },
    });
    // Nothing is usable, so the comparator falls through to index order.
    expect(out.index).toBe(0);
  });

  it("drops a window whose remainingPercent is malformed or out of range", () => {
    const out = run("smart", {
      quota: {
        [LINK_A]: quota(
          "available",
          [
            { remainingPercent: "lots" },
            { remainingPercent: -1 },
            { remainingPercent: 101 },
          ],
          NOW,
        ),
      },
    });
    expect(out.index).toBe(0);
  });

  it("prefers the link that resets sooner when everything else is equal", () => {
    const out = run("smart", {
      quota: {
        [LINK_A]: quota("available", [{ remainingPercent: 50, resetsAt: iso(NOW + 10 * 3_600_000) }], NOW),
        [LINK_B]: quota("available", [{ remainingPercent: 50, resetsAt: iso(NOW + 1 * 3_600_000) }], NOW),
      },
    });
    expect(out.index).toBe(1);
  });

  it("treats an exhausted link as last regardless of reset order", () => {
    const out = run("smart", {
      quota: {
        [LINK_A]: quota("available", [{ remainingPercent: 0, resetsAt: iso(NOW + 60_000) }], NOW),
        [LINK_B]: quota("available", [{ remainingPercent: 30, resetsAt: iso(NOW + 10 * 3_600_000) }], NOW),
      },
    });
    expect(out.index).toBe(1);
  });

  it("ignores a window that resets with no parseable date when computing reset", () => {
    const out = run("smart", {
      quota: {
        [LINK_A]: quota("available", [
          { remainingPercent: 50, resetsAt: "not-a-date" },
          { remainingPercent: 50, resetsAt: iso(NOW + 3_600_000) },
        ], NOW),
        [LINK_B]: quota("available", [{ remainingPercent: 50, resetsAt: iso(NOW) + 9 * 3_600_000 }], NOW),
      },
    });
    expect(out.index).toBe(0);
  });

  it("sorts by usage for the usage strategy", () => {
    const out = run(
      "usage",
      { usage: { [LINK_A]: 90, [LINK_B]: 10, [LINK_C]: 40 } },
    );
    expect(out.index).toBe(1);
  });

  it("prefers a link with a usage reading over one without", () => {
    const out = run("usage", { usage: { [LINK_A]: 5 } });
    expect(out.index).toBe(0);
  });

  it("ignores a non-numeric or negative usage reading", () => {
    const out = run("usage", { usage: { [LINK_A]: "five", [LINK_B]: -3, [LINK_C]: Number.NaN } });
    // Every reading is unusable, so the strategy cannot rank and falls back.
    expect(out.index).toBe(0);
  });

  it("sorts by weekly pace for the pace strategy", () => {
    // Pace is remainingPercent per hour until the weekly window resets: link A
    // has 20% for 10 more hours (pace 2), link B has 20% for 2 (pace 10), so B
    // is the one that can still spend its budget fastest and must be picked.
    const out = run(
      "pace",
      {
        quota: {
          [LINK_A]: quota("available", [
            { remainingPercent: 20, kind: "weekly", windowSeconds: 604800, resetsAt: iso(NOW + 10 * 3_600_000) },
          ], NOW),
          [LINK_B]: quota("available", [
            { remainingPercent: 20, kind: "weekly", resetsAt: iso(NOW + 2 * 3_600_000) },
          ], NOW),
        },
      },
    );
    expect(out.index).toBe(1);
  });

  it("treats a missing pace as worse than any real pace", () => {
    const out = run(
      "pace",
      {
        quota: {
          [LINK_A]: quota("available", [
            { remainingPercent: 1, kind: "weekly", windowSeconds: 604800, resetsAt: iso(NOW + 600_000_000) },
          ], NOW),
        },
      },
    );
    // LINK_A has a (tiny) pace, B and C have none.
    expect(out.index).toBe(0);
  });

  it("ignores a weekly window that has already reset", () => {
    const out = run(
      "pace",
      {
        quota: {
          [LINK_A]: quota("available", [
            { remainingPercent: 99, kind: "weekly", resetsAt: iso(NOW - 3_600_000) },
          ], NOW),
        },
      },
    );
    expect(out.index).toBe(0);
  });

  it("recognises a weekly window by its windowSeconds as well as its kind", () => {
    const out = run(
      "pace",
      {
        quota: {
          [LINK_A]: quota("available", [
            { remainingPercent: 50, windowSeconds: 604800, resetsAt: iso(NOW + 4 * 3_600_000) },
          ], NOW),
          [LINK_B]: quota("available", [
            { remainingPercent: 50, kind: "weekly", resetsAt: iso(NOW + 20 * 3_600_000) },
          ], NOW),
        },
      },
    );
    expect(out.index).toBe(0);
  });

  it("keeps every link when no strategy applies", () => {
    const out = run("fallback", { quota: { [LINK_A]: quota("available", [{ remainingPercent: 0 }], NOW) } });
    expect(out.index).toBe(0);
  });
});

describe("decideLink — fallback failure-threshold arm", () => {
  it("skips a link that has already failed three times", () => {
    const out = decideLink({
      chain: chain({ models: [LINK_A, LINK_B, LINK_C], strategy: "fallback" }),
      members: [member("kilo-codename"), member("kilo-fast"), member("grok-code", "ofm-opencode")],
      request: {
        reason: "user",
        messages: [],
        state: { failures: { [LINK_A]: 3, [LINK_B]: 3 } },
      },
    });
    expect(out.index).toBe(2);
  });

  it("stays on the first link once every link has passed the threshold", () => {
    const out = decideLink({
      chain: chain({ models: [LINK_A, LINK_B], strategy: "fallback" }),
      members: [member("kilo-codename"), member("kilo-fast")],
      request: { reason: "user", messages: [], state: { failures: { [LINK_A]: 9, [LINK_B]: 9 } } },
    });
    expect(out.index).toBe(0);
  });
});

describe("decideLink — the failure pi reports itself", () => {
  it("does not move the chain for a context overflow", () => {
    const out = decideLink({
      chain: chain({ models: [LINK_A, LINK_B] }),
      members: [member("kilo-codename"), member("kilo-fast")],
      request: {
        reason: "retry",
        messages: [],
        previous: { model: { provider: "ofm-kilo", id: "kilo-codename" } },
        failed: { model: { provider: "ofm-kilo", id: "kilo-codename" }, message: { errorMessage: "context length exceeded" } },
        state: { index: 0, lastPick: LINK_A },
      },
    });
    expect(out.index).toBe(0);
  });

  it("advances for a failure pi reports as retryable", () => {
    const out = decideLink({
      chain: chain({ models: [LINK_A, LINK_B] }),
      members: [member("kilo-codename"), member("kilo-fast")],
      request: {
        reason: "retry",
        messages: [],
        failed: { model: { provider: "ofm-kilo", id: "kilo-codename" }, message: { errorMessage: "503 upstream" } },
        state: { index: 0, lastPick: LINK_A },
      },
    });
    expect(out.index).toBe(1);
  });

  it("advances past an unknown address on a retry", () => {
    // `positionOf` returns -1 for a link that is not in the chain any more, and
    // the walk must continue from the current index rather than restart.
    const out = decideLink({
      chain: chain({ models: [LINK_A, LINK_B] }),
      members: [member("kilo-codename"), member("kilo-fast")],
      request: {
        reason: "retry",
        messages: [],
        failed: { model: { provider: "ofm-kilo", id: "gone" }, message: { errorMessage: "503 upstream" } },
        state: { index: 1, lastPick: "ofm-kilo/gone", walks: 0 },
      },
    });
    expect(out.index).toBe(0);
  });
});

describe("isAdvanceable — the arms the chain tests never reached", () => {
  it("rejects a non-object message", () => {
    expect(isAdvanceable(null)).toBe(false);
    expect(isAdvanceable(undefined)).toBe(false);
    expect(isAdvanceable("aborted")).toBe(false);
  });

  it("rejects an abort", () => {
    expect(isAdvanceable({ stopReason: "aborted" })).toBe(false);
  });

  it("rejects a context overflow in either spelling", () => {
    expect(isAdvanceable({ errorMessage: "context length exceeded" })).toBe(false);
    expect(isAdvanceable({ errorMessage: "context window exceeded for this model" })).toBe(false);
    expect(isAdvanceable({ errorMessage: "the context length would overflow" })).toBe(false);
  });

  it("accepts a quota wall and a transport failure", () => {
    expect(isAdvanceable({ errorMessage: "FreeUsageLimitError: usage limit reached" })).toBe(true);
    expect(isAdvanceable({ errorMessage: "503 from upstream" })).toBe(true);
  });

  it("accepts a message with no text at all", () => {
    expect(isAdvanceable({ stopReason: "stop" })).toBe(true);
  });
});

describe("parseChainSetLinks — the shared link grammar", () => {
  it("accepts several separators in a row", () => {
    const out = parseChainSetLinks(`my-chain links ${LINK_A} || ${LINK_B}`);
    expect(out.models).toEqual([LINK_A, LINK_B]);
  });

  it("refuses a link with an empty model part", () => {
    expect(parseChainSetLinks("my-chain links ofm-kilo/")).toHaveProperty("error");
  });

  it("treats a missing target as a usage error, not a crash", () => {
    expect(parseChainSetLinks("  links ")).toHaveProperty("error");
  });
});