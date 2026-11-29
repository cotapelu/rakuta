/**
 * OFM Token-Saver Stats Tests
 *
 * `saver-stats` is the module behind `/ofm saver stats` — the answer to "is the
 * saver actually saving anything right now". It had no tests, and the reason was
 * structural: the file path was resolved from `homedir()` at module scope, so it
 * could not be redirected at all. That is now a lazily-read environment variable,
 * and these tests set it before importing the module.
 *
 * The two functions that matter are pure and tested directly: `parseReadings`
 * (a hand-edited file is untrusted input) and `serializeReadings` (what round-trips).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A reading with the minimum shape the module accepts. */
const reading = (at: number, saved = 100) => ({
  at,
  stats: { enabled: true, bytesBefore: 500, bytesAfter: 400, saved, hits: [] },
});

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ofm-saver-stats-"));
  process.env.OFM_STATS_DIR = dir;
  // The readings map is a module singleton, so each test gets a fresh instance
  // of the module rather than inheriting what the previous test recorded.
  vi.resetModules();
});

afterEach(() => {
  delete process.env.OFM_STATS_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("statsFilePath", () => {
  it("points inside OFM_STATS_DIR under the fixed file name", async () => {
    const { statsFilePath } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    expect(statsFilePath()).toBe(join(dir, "saver-stats.json"));
  });

  it("is resolved per call rather than cached", async () => {
    const { statsFilePath } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    const first = statsFilePath();
    const other = mkdtempSync(join(tmpdir(), "ofm-saver-stats-2-"));
    process.env.OFM_STATS_DIR = other;
    expect(statsFilePath()).not.toBe(first);
    expect(statsFilePath()).toBe(join(other, "saver-stats.json"));
    rmSync(other, { recursive: true, force: true });
  });
});

describe("parseReadings", () => {
  it("accepts a well-formed file", async () => {
    const { parseReadings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    const out = parseReadings(JSON.stringify({ "ofm-kilo": reading(1000) }));
    expect(out["ofm-kilo"].at).toBe(1000);
    expect(out["ofm-kilo"].stats.saved).toBe(100);
  });

  it("keeps an unknown lane rather than dropping it", async () => {
    // A stale lane id from an older run still carries a real measurement.
    const { parseReadings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    expect(parseReadings(JSON.stringify({ retired_lane: reading(1) })).retired_lane.at).toBe(1);
  });

  it("returns an empty object for invalid JSON", async () => {
    const { parseReadings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    expect(parseReadings("{ broken")).toEqual({});
    expect(parseReadings("")).toEqual({});
  });

  it("returns an empty object for a non-object payload", async () => {
    const { parseReadings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    expect(parseReadings("[]")).toEqual({});
    expect(parseReadings("null")).toEqual({});
    expect(parseReadings('"a string"')).toEqual({});
    expect(parseReadings("42")).toEqual({});
  });

  it("drops a reading without a numeric `at`", async () => {
    const { parseReadings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    expect(parseReadings(JSON.stringify({ p: { stats: reading(1).stats } }))).toEqual({});
  });

  it("drops a reading whose `at` is not finite", async () => {
    const { parseReadings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    // JSON cannot express NaN/Infinity, but a string or null can appear.
    expect(parseReadings(JSON.stringify({ p: { at: "2026", stats: reading(1).stats } }))).toEqual({});
    expect(parseReadings(JSON.stringify({ p: { at: null, stats: reading(1).stats } }))).toEqual({});
  });

  it("drops a reading without a `stats` object", async () => {
    const { parseReadings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    expect(parseReadings(JSON.stringify({ p: { at: 1 } }))).toEqual({});
    expect(parseReadings(JSON.stringify({ p: { at: 1, stats: "nope" } }))).toEqual({});
  });

  it("keeps the good readings and drops the malformed ones", async () => {
    const { parseReadings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    const out = parseReadings(JSON.stringify({
      good: reading(10),
      no_at: { stats: reading(1).stats },
      no_stats: { at: 1 },
      null_entry: null,
    }));
    expect(Object.keys(out)).toEqual(["good"]);
  });
});

describe("serializeReadings", () => {
  it("round-trips through parseReadings", async () => {
    const { parseReadings, serializeReadings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    const source = new Map([["ofm-kilo", reading(1234, 42)], ["ofm-opencode", reading(5678, 7)]]);
    const back = parseReadings(serializeReadings(source));
    expect(back["ofm-kilo"]).toEqual(source.get("ofm-kilo"));
    expect(back["ofm-opencode"]).toEqual(source.get("ofm-opencode"));
  });

  it("writes an object rather than a Map", async () => {
    const { serializeReadings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    expect(JSON.parse(serializeReadings(new Map([["p", reading(1)]])))).toEqual({ p: reading(1) });
  });

  it("serializes an empty map as an empty object", async () => {
    const { serializeReadings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    expect(serializeReadings(new Map())).toBe("{}");
  });
});

describe("readings lifecycle", () => {
  it("records a reading and reads it back", async () => {
    const { recordSavings, lastSavings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    recordSavings("ofm-kilo", reading(1, 200).stats);
    expect(lastSavings("ofm-kilo")?.stats.saved).toBe(200);
  });

  it("overwrites the same lane rather than accumulating", async () => {
    const { recordSavings, lastSavings, allSavings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    recordSavings("ofm-kilo", reading(1, 10).stats);
    recordSavings("ofm-kilo", reading(2, 20).stats);
    expect(lastSavings("ofm-kilo")?.stats.saved).toBe(20);
    expect(allSavings().filter((r) => r.provider === "ofm-kilo")).toHaveLength(1);
  });

  it("returns undefined for a lane that never sent a request", async () => {
    const { lastSavings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    // The temp dir is empty, so nothing loaded from disk.
    expect(lastSavings("ofm-kilo")).toBeUndefined();
  });

  it("lists only the lanes this extension registers, in a stable order", async () => {
    const { recordSavings, allSavings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    recordSavings("ofm-kilo", reading(1).stats);
    recordSavings("ofm-opencode", reading(2).stats);
    recordSavings("retired_lane", reading(3).stats);
    const listed = allSavings().map((r) => r.provider);
    expect(listed).toEqual(["ofm-kilo", "ofm-opencode"]);
    expect(listed).not.toContain("retired_lane");
  });

  it("persists to OFM_STATS_DIR and reloads it on a fresh module", async () => {
    const first = await import("../extensions/providers/ofm-provider/saver-stats.js");
    first.recordSavings("ofm-kilo", reading(9, 300).stats);
    vi.resetModules();
    const second = await import("../extensions/providers/ofm-provider/saver-stats.js");
    expect(second.lastSavings("ofm-kilo")?.stats.saved).toBe(300);
  });

  it("starts empty for a fresh directory", async () => {
    const { allSavings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    expect(allSavings()).toEqual([]);
  });

  it("resets on request, which is what makes a fresh state observable", async () => {
    const mod = await import("../extensions/providers/ofm-provider/saver-stats.js");
    mod.recordSavings("ofm-kilo", reading(1).stats);
    expect(mod.allSavings()).toHaveLength(1);
    mod.resetReadings();
    expect(mod.allSavings()).toEqual([]);
  });
});