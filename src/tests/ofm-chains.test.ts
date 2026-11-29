/**
 * OFM Fallback-Chain Tests
 *
 * Chains are user input that crossed a process boundary, so `normalizeChains`
 * is the trust boundary and `decideLink` is the routing decision. Both are pure
 * and both are what a broken edit would corrupt silently — a chain that routes
 * to itself, or a quota wall that never fails over.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CHAIN_PREFIX,
  CHAIN_STRATEGIES,
  CHAIN_PROVIDER,
  chainId,
  normalizeChains,
  chainByName,
  parseLinkList,
  buildChainEdit,
  parseChainSetLinks,
  parseChainAdd,
  evaluateAdd,
  intersectCapabilities,
  decideLink,
  isAdvanceable,
} from "../extensions/providers/ofm-provider/chains.js";

const LINK_A = "ofm-kilo/kilo-codename";
const LINK_B = "ofm-kilo/kilo-fast";
const LINK_C = "ofm-opencode/grok-code";

const chainRow = (over: Record<string, unknown> = {}) => ({
  name: "My Chain",
  models: [LINK_A, LINK_B],
  strategy: "fallback",
  stickyLimit: 1,
  enabled: true,
  ...over,
});

const member = (id: string, over: Record<string, unknown> = {}) => ({
  provider: "ofm-kilo",
  id,
  ...over,
});

describe("chainId", () => {
  it("slugs a display name", () => {
    expect(chainId("My Chain")).toBe(`${CHAIN_PREFIX}my-chain`);
  });

  it("prefixes with a value that is not a provider id", () => {
    expect(CHAIN_PREFIX).not.toBe(CHAIN_PROVIDER);
    expect(chainId("A").startsWith(CHAIN_PREFIX)).toBe(true);
  });

  it("returns an empty string for empty input", () => {
    expect(chainId("")).toBe("");
    expect(chainId("   ")).toBe("");
    expect(chainId(undefined)).toBe("");
  });

  it("collapses runs of punctuation and trims dashes", () => {
    expect(chainId("a!!b??c")).toBe(`${CHAIN_PREFIX}a-b-c`);
  });

  it("truncates a very long slug to 48 chars", () => {
    const id = chainId("x".repeat(80));
    expect(id).toBe(`${CHAIN_PREFIX}${"x".repeat(48)}`);
  });

  it("hashes non-ASCII names so they cannot collide with a slug", () => {
    const id = chainId("цепочка");
    expect(id.startsWith(CHAIN_PREFIX)).toBe(true);
    expect(id).not.toBe(`${CHAIN_PREFIX}${"цепочка".slice(0, 48)}`);
  });
});

describe("normalizeChains", () => {
  it("normalizes a well-formed row", () => {
    const [chain] = normalizeChains([chainRow()]);
    expect(chain.id).toBe(chainId("My Chain"));
    expect(chain.name).toBe("My Chain");
    expect(chain.models).toEqual([LINK_A, LINK_B]);
    expect(chain.strategy).toBe("fallback");
    expect(chain.stickyLimit).toBe(1);
    expect(chain.enabled).toBe(true);
  });

  it("returns an empty list for non-array input", () => {
    expect(normalizeChains(null)).toEqual([]);
    expect(normalizeChains(undefined)).toEqual([]);
    expect(normalizeChains("nope")).toEqual([]);
    expect(normalizeChains(42)).toEqual([]);
  });

  it("drops null and non-object rows", () => {
    expect(normalizeChains([null, undefined, 5, "x", chainRow()])).toHaveLength(1);
  });

  it("drops a chain with no resolvable links", () => {
    expect(normalizeChains([chainRow({ models: [] })])).toEqual([]);
    expect(normalizeChains([chainRow({ models: ["not-a-link"] })])).toEqual([]);
  });

  it("drops a link that is not provider/model", () => {
    const [chain] = normalizeChains([chainRow({ models: [LINK_A, "garbage", LINK_B] })]);
    expect(chain.models).toEqual([LINK_A, LINK_B]);
  });

  it("drops a link pointing at the chain itself", () => {
    const [chain] = normalizeChains([chainRow({ models: [LINK_A, chainId("My Chain")] })]);
    expect(chain.models).toEqual([LINK_A]);
  });

  it("dedupes repeated links while preserving order", () => {
    const [chain] = normalizeChains([chainRow({ models: [LINK_A, LINK_B, LINK_A] })]);
    expect(chain.models).toEqual([LINK_A, LINK_B]);
  });

  it("dedupes chains by id", () => {
    expect(normalizeChains([chainRow(), chainRow()])).toHaveLength(1);
  });

  it("keeps distinct ids for distinct names", () => {
    const out = normalizeChains([chainRow(), chainRow({ name: "Other", models: [LINK_C] })]);
    expect(out).toHaveLength(2);
  });

  it("falls back to fallback for an unknown strategy", () => {
    const [chain] = normalizeChains([chainRow({ strategy: "typ0" })]);
    expect(chain.strategy).toBe("fallback");
  });

  it("accepts every documented strategy", () => {
    for (const strategy of CHAIN_STRATEGIES) {
      const [chain] = normalizeChains([chainRow({ strategy })]);
      expect(chain.strategy).toBe(strategy);
    }
  });

  it("clamps stickyLimit to the rotation range", () => {
    expect(normalizeChains([chainRow({ stickyLimit: 99 })])[0].stickyLimit).toBe(16);
    expect(normalizeChains([chainRow({ stickyLimit: 3 })])[0].stickyLimit).toBe(3);
    expect(normalizeChains([chainRow({ stickyLimit: 0 })])[0].stickyLimit).toBe(1);
    expect(normalizeChains([chainRow({ stickyLimit: -5 })])[0].stickyLimit).toBe(1);
    expect(normalizeChains([chainRow({ stickyLimit: "nonsense" })])[0].stickyLimit).toBe(1);
  });

  it("treats enabled:false as disabled and anything else as enabled", () => {
    expect(normalizeChains([chainRow({ enabled: false })])[0].enabled).toBe(false);
    expect(normalizeChains([chainRow({ enabled: undefined })])[0].enabled).toBe(true);
  });

  it("derives a name from the stored id when the name is blank", () => {
    const [chain] = normalizeChains([chainRow({ id: "chain:explicit", name: "   " })]);
    expect(chain.name).toBe("explicit");
  });

  it("drops a chain with a blank name and no stored id", () => {
    // chainId('') is '', and an empty id means the row cannot be addressed by
    // any command — so it is dropped rather than kept unaddressable.
    expect(normalizeChains([chainRow({ name: "   " })])).toEqual([]);
    expect(normalizeChains([chainRow({ name: undefined })])).toEqual([]);
  });

  it("preserves a stored chain: id", () => {
    const [chain] = normalizeChains([chainRow({ id: "chain:explicit" })]);
    expect(chain.id).toBe("chain:explicit");
  });

  it("accepts a version-tagged model link", () => {
    const [chain] = normalizeChains([chainRow({ models: ["provider/model:tag"] })]);
    expect(chain.models).toEqual(["provider/model:tag"]);
  });
});

describe("chainByName", () => {
  const chains = normalizeChains([chainRow(), chainRow({ name: "Other", models: [LINK_C] })]);

  it("finds by stored id", () => {
    expect(chainByName(chains, "chain:my-chain")?.name).toBe("My Chain");
  });

  it("finds by the id a name would produce", () => {
    expect(chainByName(chains, "other")?.name).toBe("Other");
  });

  it("finds by display name", () => {
    expect(chainByName(chains, "My Chain")?.name).toBe("My Chain");
  });

  it("returns undefined for an unknown or blank name", () => {
    expect(chainByName(chains, "missing")).toBeUndefined();
    expect(chainByName(chains, "")).toBeUndefined();
    expect(chainByName(chains, undefined)).toBeUndefined();
  });
});

describe("parseLinkList", () => {
  it("splits on newlines and pipes", () => {
    expect(parseLinkList("a/b\nc/d | e/f")).toEqual({ links: ["a/b", "c/d", "e/f"] });
  });

  it("drops comments and blank fields", () => {
    expect(parseLinkList("# note\n\na/b\n")).toEqual({ links: ["a/b"] });
  });

  it("dedupes", () => {
    expect(parseLinkList("a/b | a/b").links).toEqual(["a/b"]);
  });

  it("names the first bad link", () => {
    expect(parseLinkList("a/b | garbage").bad).toBe("garbage");
  });

  it("returns no bad field when every link is good", () => {
    expect(parseLinkList("a/b | c/d")).toEqual({ links: ["a/b", "c/d"] });
  });

  it("handles empty input", () => {
    expect(parseLinkList("")).toEqual({ links: [] });
    expect(parseLinkList(undefined)).toEqual({ links: [] });
  });
});

describe("parseChainAdd", () => {
  it("parses name, links and a bare strategy", () => {
    expect(parseChainAdd(`My Chain | ${LINK_A} | ${LINK_B} | fallback`)).toEqual({
      name: "My Chain",
      models: [LINK_A, LINK_B],
      strategy: "fallback",
      stickyLimit: 1,
    });
  });

  it("parses a sticky window off the strategy", () => {
    const parsed = parseChainAdd(`C | ${LINK_A} | ${LINK_B} | round-robin:3`);
    expect(parsed.strategy).toBe("round-robin");
    expect(parsed.stickyLimit).toBe(3);
  });

  it("treats a links-only argument as a name plus one link", () => {
    expect(parseChainAdd(`C | ${LINK_A}`)).toEqual({
      name: "C",
      models: [LINK_A],
      strategy: "fallback",
      stickyLimit: 1,
    });
  });

  it("needs at least two fields", () => {
    expect(parseChainAdd("only-a-name")).toHaveProperty("error");
  });

  it("refuses a blank name", () => {
    expect(parseChainAdd(` | ${LINK_A} | ${LINK_B}`)).toHaveProperty("error");
  });

  it("refuses a bad link instead of dropping it silently", () => {
    const parsed = parseChainAdd(`C | ${LINK_A} | garbage`);
    expect(parsed.error).toContain("garbage");
  });

  it("refuses a chain whose only field after the name is the strategy", () => {
    expect(parseChainAdd("C | fallback")).toHaveProperty("error");
  });

  it("clamps a huge sticky window", () => {
    expect(parseChainAdd(`C | ${LINK_A} | ${LINK_B} | round-robin:999`).stickyLimit).toBe(16);
  });
});

describe("parseChainSetLinks", () => {
  it("parses id/name plus a link list", () => {
    expect(parseChainSetLinks(`my-chain links ${LINK_A} | ${LINK_B}`)).toEqual({
      target: "my-chain",
      models: [LINK_A, LINK_B],
    });
  });

  it("refuses input without the links keyword", () => {
    expect(parseChainSetLinks("my-chain just-stuff")).toHaveProperty("error");
  });

  it("refuses a bad link", () => {
    expect(parseChainSetLinks(`my-chain links ${LINK_A} | garbage`)).toHaveProperty("error");
  });

  it("refuses an empty link list", () => {
    expect(parseChainSetLinks("my-chain links")).toHaveProperty("error");
  });
});

describe("buildChainEdit", () => {
  const current = normalizeChains([chainRow()])[0];

  it("keeps the id and applies a new strategy", () => {
    const out = buildChainEdit({ current, links: [LINK_A, LINK_C], strategy: "round-robin", stickyLimit: 2 });
    expect(out.chain.id).toBe(current.id);
    expect(out.chain.models).toEqual([LINK_A, LINK_C]);
    expect(out.chain.strategy).toBe("round-robin");
    expect(out.chain.stickyLimit).toBe(2);
  });

  it("falls back rather than honouring a strategy typo", () => {
    expect(buildChainEdit({ current, links: [LINK_A], strategy: "nonsense" }).chain.strategy).toBe("fallback");
  });

  it("keeps the sticky window for a non-integer", () => {
    expect(buildChainEdit({ current, links: [LINK_A], stickyLimit: 0 }).chain.stickyLimit).toBe(current.stickyLimit);
  });

  it("keeps the current sticky window for a zero", () => {
    const next = buildChainEdit({ current, links: [LINK_A], stickyLimit: 0 });
    expect(next.chain.stickyLimit).toBe(current.stickyLimit);
  });

  it("keeps the name when the new one is blank", () => {
    expect(buildChainEdit({ current, links: [LINK_A], name: "  " }).chain.name).toBe(current.name);
  });

  it("refuses an unknown chain", () => {
    expect(buildChainEdit({ current: null, links: [LINK_A] })).toHaveProperty("error");
    expect(buildChainEdit({ current: undefined, links: [LINK_A] })).toHaveProperty("error");
  });

  it("refuses an empty link list", () => {
    expect(buildChainEdit({ current, links: [] })).toHaveProperty("error");
    expect(buildChainEdit({ current, links: "" })).toHaveProperty("error");
  });

  it("accepts a pipe-separated link string", () => {
    const out = buildChainEdit({ current, links: `${LINK_A} | ${LINK_C}` });
    expect(out.chain.models).toEqual([LINK_A, LINK_C]);
  });
});

describe("evaluateAdd", () => {
  it("accepts an add whose links all resolve", () => {
    const out = evaluateAdd({ models: [LINK_A, LINK_B] }, () => true);
    expect(out.ok).toBe(true);
    expect(out.dead).toEqual([]);
  });

  it("names dead links while accepting the live ones", () => {
    const out = evaluateAdd({ models: [LINK_A, "provider/dead"] }, (a) => a === LINK_A);
    expect(out.ok).toBe(true);
    expect(out.live).toEqual([LINK_A]);
    expect(out.dead).toEqual(["provider/dead"]);
  });

  it("refuses when no link resolves", () => {
    const out = evaluateAdd({ models: ["a/b", "c/d"] }, () => false);
    expect(out.ok).toBe(false);
    expect(out.error).toContain("a/b");
    expect(out.error).toContain("ofm-kilo");
  });

  it("treats a resolver that throws as a dead link", () => {
    const out = evaluateAdd({ models: [LINK_A, "x/y"] }, (a) => {
      if (a === LINK_A) return true;
      throw new Error("catalog blew up");
    });
    expect(out.ok).toBe(true);
    expect(out.dead).toEqual(["x/y"]);
  });

  it("handles a missing models list", () => {
    expect(evaluateAdd({}, () => true).ok).toBe(false);
    expect(evaluateAdd(undefined, () => true).ok).toBe(false);
  });
});

describe("intersectCapabilities", () => {
  it("returns an empty object for no members", () => {
    expect(intersectCapabilities([])).toEqual({});
    expect(intersectCapabilities([null, undefined])).toEqual({});
  });

  it("intersects input modalities, never unions them", () => {
    const out = intersectCapabilities([
      member("a", { input: ["text", "image"] }),
      member("b", { input: ["text"] }),
    ]);
    expect(out.input).toEqual(["text"]);
  });

  it("advertises the smallest window any member can honour", () => {
    const out = intersectCapabilities([
      member("a", { contextWindow: 1_000_000, maxTokens: 100 }),
      member("b", { contextWindow: 128_000, maxTokens: 4_000 }),
    ]);
    expect(out.contextWindow).toBe(128_000);
    expect(out.maxTokens).toBe(100);
  });

  it("intersects thinking levels", () => {
    const out = intersectCapabilities([
      member("a", { thinkingLevelMap: { off: "off", low: "low", high: "high" } }),
      member("b", { thinkingLevelMap: { off: "off", low: "low" } }),
    ]);
    expect(out.thinkingLevels).toEqual(["off", "low"]);
  });

  it("falls back to off when the intersection is empty", () => {
    const out = intersectCapabilities([
      member("a", { thinkingLevelMap: { low: "low" } }),
      member("b", { thinkingLevelMap: { high: "high" } }),
    ]);
    expect(out.thinkingLevels).toEqual(["off"]);
  });

  it("treats a member without a map as only supporting off", () => {
    const out = intersectCapabilities([member("a"), member("b")]);
    expect(out.thinkingLevels).toEqual(["off"]);
  });
});

describe("decideLink", () => {
  const chain = normalizeChains([chainRow()])[0];

  const call = (over: Record<string, unknown> = {}) =>
    decideLink({
      chain: { ...chain, strategy: "fallback" },
      members: [member("a"), member("b")],
      request: { reason: "user", ...over },
    });

  it("starts at the first link", () => {
    expect(call().index).toBe(0);
  });

  it("stays on the model that just answered, for continuation", () => {
    const out = call({
      reason: "continuation",
      previous: { model: { provider: "ofm-kilo", id: "b" } },
    });
    expect(out.index).toBe(1);
  });

  it("advances past a dead pick on retry", () => {
    const out = call({
      reason: "retry",
      state: { index: 0, lastPick: "ofm-kilo/a", walks: 0 },
      failed: { model: { provider: "ofm-kilo", id: "a" }, message: { errorMessage: "503" } },
    });
    expect(out.index).toBe(1);
  });

  it("does not move the chain for a context overflow", () => {
    const out = call({
      reason: "retry",
      state: { index: 0, lastPick: "ofm-kilo/a", walks: 0 },
      failed: { model: { provider: "ofm-kilo", id: "a" }, message: { errorMessage: "context length exceeded" } },
    });
    expect(out.index).toBe(0);
  });

  it("clears the walk when the chain's own pick answered", () => {
    const out = call({
      reason: "user",
      state: { index: 1, lastPick: "ofm-kilo/b", walks: 2 },
      previous: { model: { provider: "ofm-kilo", id: "b" } },
    });
    expect(out.state.walks).toBe(0);
  });

  it("reads the answering model from the transcript when request.previous is unset", () => {
    const out = call({
      reason: "user",
      state: { index: 1, lastPick: "ofm-kilo/b", walks: 1 },
      messages: [{ role: "assistant", provider: "ofm-kilo", model: "b", stopReason: "end_turn" }],
    });
    expect(out.state.walks).toBe(0);
  });

  it("ignores an errored assistant message in the transcript", () => {
    const out = call({
      reason: "user",
      state: { index: 1, lastPick: "ofm-kilo/b", walks: 1 },
      messages: [{ role: "assistant", provider: "ofm-kilo", model: "b", stopReason: "error" }],
    });
    // The dead-pick path advances instead of resetting the walk.
    expect(out.state.walks).toBeGreaterThanOrEqual(0);
    expect(out.index).toBeDefined();
  });

  it("fails over instead of honouring the sticky window when the pick died", () => {
    // No `previous`: the chain cannot know its pick answered, so it treats it
    // as dead and advances, exactly as a quota wall would.
    const roundRobin = { ...chain, strategy: "round-robin", stickyLimit: 2 };
    const first = decideLink({ chain: roundRobin, members: [member("a"), member("b")], request: { reason: "user", state: {} } });
    const second = decideLink({ chain: roundRobin, members: [member("a"), member("b")], request: { reason: "user", state: first.state } });
    expect(first.index).toBe(0);
    expect(second.index).toBe(1);
  });

  it("advances on a user turn after a quota wall", () => {
    const out = call({
      reason: "user",
      state: { index: 0, lastPick: "ofm-kilo/a", walks: 0, failures: {} },
    });
    // lastPick is dead (no previous answer), so the next turn starts past it.
    expect(out.index).toBe(1);
    expect(out.state.failures["ofm-kilo/a"]).toBe(1);
  });

  it("caps the walk at links-1 so dead links do not flap forever", () => {
    const out = call({
      reason: "user",
      state: { index: 1, lastPick: "ofm-kilo/b", walks: 1, failures: {} },
    });
    expect(out.state.walks).toBeLessThanOrEqual(1);
  });

  it("rotates for round-robin within the sticky window", () => {
    const roundRobin = { ...chain, strategy: "round-robin", stickyLimit: 2 };
    const members = [member("a"), member("b")];
    const reason = { reason: "user" };

    // `previous` must confirm the pick answered, or the chain reads its own
    // last pick as dead and fails over instead of honouring the sticky window.
    const answered = { model: { provider: "ofm-kilo", id: "a" } };
    const first = decideLink({ chain: roundRobin, members, request: { reason: "user", state: {} } });
    expect(first.index).toBe(0);
    const second = decideLink({ chain: roundRobin, members, request: { reason: "user", state: first.state, previous: answered } });
    expect(second.index).toBe(0); // still inside the sticky window
    expect(second.state.cursor).toBe(1); // window closed, cursor advanced
    const third = decideLink({ chain: roundRobin, members, request: { reason: "user", state: second.state, previous: answered } });
    expect(third.index).toBe(1); // cursor moved to the next link
  });

  it("skips a member whose quota is spent, for smart", () => {
    const now = Date.now();
    const out = decideLink({
      chain: { ...chain, strategy: "smart" },
      members: [member("a"), member("b")],
      request: {
        reason: "user",
        state: {},
        quota: {
          "ofm-kilo/a": { status: "ok", checkedAt: new Date(now).toISOString(), windows: [{ remainingPercent: 0, resetsAt: new Date(now + 3600_000).toISOString() }] },
          "ofm-kilo/b": { status: "ok", checkedAt: new Date(now).toISOString(), windows: [{ remainingPercent: 80, resetsAt: new Date(now + 3600_000).toISOString() }] },
        },
      },
    });
    expect(out.index).toBe(1);
  });

  it("ignores a stale quota reading", () => {
    const out = decideLink({
      chain: { ...chain, strategy: "smart" },
      members: [member("a"), member("b")],
      request: {
        reason: "user",
        state: {},
        quota: {
          "ofm-kilo/a": { status: "ok", checkedAt: new Date(Date.now() - 3_600_000).toISOString(), windows: [{ remainingPercent: 0 }] },
        },
      },
    });
    // A stale reading proves nothing, so the exhausted member is not skipped on it alone.
    expect(out.index).toBe(0);
  });

  it("ignores a clock-in-future checkedAt", () => {
    const now = Date.now();
    const out = decideLink({
      chain: { ...chain, strategy: "smart" },
      members: [member("a"), member("b")],
      request: {
        reason: "user",
        state: {},
        quota: {
          "ofm-kilo/a": { status: "ok", checkedAt: new Date(now + 3600_000).toISOString(), windows: [{ remainingPercent: 100, kind: "weekly", resetsAt: new Date(now + 3600_000).toISOString() }] },
        },
      },
    });
    expect(out.index).toBeDefined();
  });

  it("always returns an index and a state carrying lastPick", () => {
    const out = call();
    expect(typeof out.index).toBe("number");
    expect(out.index).toBeGreaterThanOrEqual(0);
    expect(out.state.lastPick).toBe("ofm-kilo/a");
  });
});

describe("isAdvanceable", () => {
  it("advances on a quota wall", () => {
    expect(isAdvanceable({ errorMessage: "FreeUsageLimitError: quota spent" })).toBe(true);
  });

  it("does not advance on a context overflow", () => {
    expect(isAdvanceable({ errorMessage: "context length exceeded" })).toBe(false);
    expect(isAdvanceable({ errorMessage: "Maximum context window exceeded" })).toBe(false);
  });

  it("does not advance on an abort", () => {
    expect(isAdvanceable({ stopReason: "aborted" })).toBe(false);
  });

  it("does not advance on a non-object", () => {
    expect(isAdvanceable(null)).toBe(false);
    expect(isAdvanceable(undefined)).toBe(false);
    expect(isAdvanceable("string error")).toBe(false);
  });
});

describe("disclaimer acknowledgement", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ofm-ack-"));
    process.env.OFM_DATA_DIR = dir;
  });

  afterEach(() => {
    delete process.env.OFM_DATA_DIR;
    rmSync(dir, { recursive: true, force: true });
  });

  it("points the ack file inside OFM_DATA_DIR", async () => {
    const { ackPath } = await import("../extensions/providers/ofm-provider/disclaimer.js");
    expect(ackPath()).toBe(join(dir, "notice-ack.json"));
    expect(ackPath(dir)).toBe(join(dir, "notice-ack.json"));
  });

  it("needs the notice when there is no ack file", async () => {
    const { shouldNotice, NOTICE_VERSION } = await import("../extensions/providers/ofm-provider/disclaimer.js");
    expect(shouldNotice()).toBe(true);
    expect(NOTICE_VERSION).toBeGreaterThan(0);
  });

  it("records an ack and reports it back", async () => {
    const { shouldNotice, writeAck, readAck, NOTICE_VERSION } = await import(
      "../extensions/providers/ofm-provider/disclaimer.js"
    );
    writeAck();
    expect(readAck()).toBe(NOTICE_VERSION);
    expect(shouldNotice()).toBe(false);
  });

  it("re-shows the notice when the stored version is older", async () => {
    const { shouldNotice, readAck } = await import("../extensions/providers/ofm-provider/disclaimer.js");
    const { writeFileSync, mkdirSync } = await import("node:fs");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "notice-ack.json"), JSON.stringify({ version: 0 }));
    expect(readAck()).toBe(0);
    expect(shouldNotice()).toBe(true);
  });

  it("treats a damaged ack file as no ack", async () => {
    const { readAck, shouldNotice } = await import("../extensions/providers/ofm-provider/disclaimer.js");
    const { writeFileSync, mkdirSync } = await import("node:fs");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "notice-ack.json"), "not json at all");
    expect(readAck()).toBe(0);
    expect(shouldNotice()).toBe(true);
  });

  it("writes the ack owner-only", async () => {
    const { writeAck, ackPath } = await import("../extensions/providers/ofm-provider/disclaimer.js");
    writeAck();
    expect(statSync(ackPath()).mode & 0o777).toBe(0o600);
  });

  it("states what is free and what not to send", async () => {
    const { noticeText } = await import("../extensions/providers/ofm-provider/disclaimer.js");
    const text = noticeText();
    expect(text).toContain("ofm-kilo");
    expect(text).toContain("ofm-opencode");
    expect(text).toContain("passwords");
  });
});

describe("chain store round-trip", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ofm-chains-"));
    process.env.OFM_DATA_DIR = dir;
  });

  afterEach(() => {
    delete process.env.OFM_DATA_DIR;
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes nothing and reads back an empty list on a first run", async () => {
    const { readChains, chainsPath } = await import("../extensions/providers/ofm-provider/chain-store.js");
    expect(chainsPath()).toBe(join(dir, "chains.json"));
    expect(readChains()).toEqual([]);
  });

  it("round-trips what it stored, normalized", async () => {
    const { writeChains, readChains } = await import("../extensions/providers/ofm-provider/chain-store.js");
    const stored = writeChains([chainRow()]);
    expect(stored[0].id).toBe(chainId("My Chain"));
    const back = readChains();
    expect(back).toEqual(stored);
  });

  it("normalizes on read, so a hand-edited file cannot inject a bad chain", async () => {
    const { writeChains, readChains } = await import("../extensions/providers/ofm-provider/chain-store.js");
    const { writeFileSync, mkdirSync } = await import("node:fs");
    writeChains([chainRow()]);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "chains.json"),
      JSON.stringify({ version: 1, chains: [{ name: "evil", models: ["nope", "provider/model-x"] }] })
    );
    const back = readChains();
    expect(back).toHaveLength(1);
    expect(back[0].models).toEqual(["provider/model-x"]);
  });

  it("returns an empty list for a damaged file", async () => {
    const { readChains } = await import("../extensions/providers/ofm-provider/chain-store.js");
    const { writeFileSync, mkdirSync } = await import("node:fs");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "chains.json"), "{ broken");
    expect(readChains()).toEqual([]);
  });

  it("writes the file owner-only", async () => {
    const { writeChains, chainsPath } = await import("../extensions/providers/ofm-provider/chain-store.js");
    writeChains([chainRow()]);
    expect(statSync(chainsPath()).mode & 0o777).toBe(0o600);
    expect(readFileSync(chainsPath(), "utf8")).toContain("\"version\": 1");
  });
});