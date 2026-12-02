/**
 * `chains.ts` — the smart scorer's comparator arms and the decideLink state
 * fallbacks (the last 23 branch sites).
 *
 * The main suite pins the strategies' happy paths; what is left open is the
 * ASYMMETRIC data the comparators were written for: one link carrying usage
 * while the other does not, one carrying a weekly reset window while the
 * other does not, quota rows missing `windows`, and decideLink states whose
 * optional fields are absent or non-finite. Those arms are the difference
 * between "scored" and "scored wrong by a default" — the exact class of bug
 * the chain strategy exists to avoid.
 */

import { describe, expect, it } from "vitest";
import { decideLink, normalizeChains, parseChainAdd, parseLinkList, parseChainSetLinks } from "../extensions/providers/ofm-provider/chains.js";

const member = (id: string) => ({ provider: "ofm-kilo", id });
const members = () => [member("a"), member("b")];
const chain = (strategy: string) => ({ id: "chain:c", name: "c", strategy, stickyLimit: 2, links: ["ofm-kilo/a", "ofm-kilo/b"] });

/** A fresh quota row (checkedAt must be within the staleness window). */
const quota = (over: Record<string, unknown> = {}) => ({
  status: "ok",
  checkedAt: new Date().toISOString(),
  ...over,
});

/** A window with remaining percentage and a reset time. */
const window = (remainingPercent: number, kind = "hourly", resetsAt = new Date(Date.now() + 3600_000).toISOString()) => ({
  remainingPercent,
  kind,
  resetsAt,
});

/** Run the scorer through decideLink's `user` reason and return the index. */
function scored(strategy: string, request: Record<string, unknown>, state: Record<string, unknown> = {}) {
  return decideLink({ chain: chain(strategy), members: members(), request: { reason: "user", state, ...request } }).index;
}

describe("usage strategy — asymmetric usage data", () => {
  it("prefers the link whose usage is known over the unknown one", () => {
    const index = scored("usage", { usage: { "ofm-kilo/a": 5 } });
    expect(index).toBe(0);
  });

  it("prefers the lower usage when both are known", () => {
    const index = scored("usage", { usage: { "ofm-kilo/a": 90, "ofm-kilo/b": 10 } });
    expect(index).toBe(1);
  });
});

describe("pace strategy — asymmetric reset windows", () => {
  it("prefers the link with a known pace over the unknown one", () => {
    const index = scored("pace", { quota: { "ofm-kilo/a": quota({ windows: [window(50, "weekly")] }) } });
    expect(index).toBe(0);
  });

  it("prefers the slower burn when both have weekly windows", () => {
    const index = scored("pace", { quota: {
      "ofm-kilo/a": quota({ windows: [window(10, "weekly")] }),
      "ofm-kilo/b": quota({ windows: [window(90, "weekly")] }),
    } });
    expect(index).toBe(1);
  });
});

describe("smart strategy — asymmetric quota knowledge", () => {
  it("prefers the link with readings over the unknown one", () => {
    const index = scored("smart", { quota: { "ofm-kilo/b": quota({ windows: [window(50)] }) } });
    expect(index).toBe(1);
  });

  it("filters an exhausted link out of the rotation", () => {
    const index = scored("smart", { quota: {
      "ofm-kilo/a": quota({ windows: [window(0)] }),
      "ofm-kilo/b": quota({ windows: [window(50)] }),
    } });
    expect(index).toBe(1);
  });

  it("orders by the soonest reset when both are known", () => {
    const soon = new Date(Date.now() + 600_000).toISOString();
    const later = new Date(Date.now() + 7200_000).toISOString();
    const index = scored("smart", { quota: {
      "ofm-kilo/a": quota({ windows: [window(50, "hourly", later)] }),
      "ofm-kilo/b": quota({ windows: [window(50, "hourly", soon)] }),
    } });
    expect(index).toBe(1);
  });
});

describe("quota readings — malformed rows", () => {
  it("treats a row with no windows as unknown", () => {
    // Neither link has readings -> the fallback comparator's known/unknown
    // arm stays even and the index decides.
    expect(scored("smart", { quota: { "ofm-kilo/a": quota() } })).toBe(0);
  });

  it("treats a stale or badly-typed row as unknown", () => {
    const stale = quota({ checkedAt: new Date(Date.now() - 20 * 60_000).toISOString() });
    const bad = quota({ status: "error" });
    expect(scored("smart", { quota: { "ofm-kilo/a": stale, "ofm-kilo/b": bad } })).toBe(0);
  });

  it("ignores windows whose remainingPercent is not a number", () => {
    const weird = quota({ windows: [{ kind: "hourly", resetsAt: new Date().toISOString() }] });
    expect(scored("smart", { quota: { "ofm-kilo/a": weird } })).toBe(0);
  });
});

describe("decideLink — state fallbacks", () => {
  it("treats absent or non-finite state fields as their defaults", () => {
    const out = decideLink({
      chain: chain("round-robin"),
      members: members(),
      request: { reason: "user", state: { cursor: "x", windowTurn: null, turn: undefined, walks: undefined, failures: undefined } },
    });
    expect(out.index).toBe(0);
    expect(out.state.cursor).toBe(0);
    expect(out.state.turn).toBe(1);
  });

  it("stays on position for a continuation whose address is not a member", () => {
    const out = decideLink({
      chain: chain("fallback"),
      members: members(),
      request: { reason: "continuation", previous: { model: { provider: "ofm-kilo", id: "ghost" } }, state: { index: 1 } },
    });
    expect(out.index).toBe(1);
  });
});

describe("parsers — non-string inputs", () => {
  it("treats a non-string link list as empty", () => {
    expect(parseLinkList(null as unknown as string).links).toEqual([]);
    expect(parseChainSetLinks(null as unknown as string).error).toBeDefined();
    expect(parseChainAdd(null as unknown as string).error).toBeDefined();
  });

  it("treats non-array model rows as no links", () => {
    const rows = normalizeChains([
      { id: "chain:x", name: "x", strategy: "fallback", models: "not-an-array" },
      { id: "chain:y", name: "y", strategy: "fallback", models: ["p/m"] },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].models).toEqual(["p/m"]);
  });

  it("cannot spell a zero sticky window: the strategy regex excludes it", () => {
    // round-robin:0 is not a strategy field at all (sticky is [1-9]...), so it
    // is read as a link and rejected as one — a zero sticky window has no
    // spelling, which is why the old guard below was dead code (Cycle 173).
    expect(parseChainAdd("n | a/b | round-robin:0").error).toBe('"round-robin:0" is not a provider/model link');
    expect(parseChainAdd("n | a/b | round-robin:2").stickyLimit).toBe(2);
  });
});