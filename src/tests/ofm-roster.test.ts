/**
 * OFM Roster & Listing Tests
 *
 * `createKiloRoster` is the state machine that decides what a free lane routes,
 * and its invariant is a safety property: **a refresh must never unlearn**. pi
 * aborts a superseded refresh behind a generation-scoped AbortController, and
 * that abort can land *after* a successful fetch — so a refresh delivering no
 * roster is routine, not a failure. Treating it as one is how a turn carries pi's
 * safe id (`reflection-beam-free`) where the gateway routes `reflection/beam-free`,
 * and a lane that is up answers "model not found".
 *
 * These are the tests the listing fetch needed but never had. The wire-id map is
 * asserted from the snapshot *before* any fetch, because that is what guarantees
 * a first turn works on a machine with no route upstream.
 */

import { describe, expect, it } from "vitest";

import {
  createKiloRoster,
  isOpencodeFreeId,
  safeId,
  staticUpstreamIds,
} from "../extensions/providers/ofm-provider/catalog.js";

/** A free Kilo row, in the gateway's own `vendor/name:free` spelling. */
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  isFree: true,
  context_length: 262144,
  top_provider: { max_completion_tokens: 65536 },
  supported_parameters: ["temperature"],
  ...over,
});

describe("createKiloRoster — before any listing answers", () => {
  it("serves the offline snapshot, so both lanes exist before the first fetch", () => {
    const roster = createKiloRoster();
    const ids = roster.models().map((m: any) => m.id);
    expect(ids.length).toBeGreaterThan(10);
    expect(ids).toContain("kilo-auto-free");
    expect(ids).toContain("reflection-beam-free");
  });

  it("knows the upstream spelling of every snapshot id before any listing", () => {
    const roster = createKiloRoster();
    // This is the invariant: the wire map is seeded from the snapshot, so a
    // first turn on a machine with no route still carries the right spelling.
    expect(roster.wireId("reflection-beam-free")).toBe("reflection/beam-free");
    expect(roster.wireId("kilo-auto-free")).toBe("kilo-auto/free");
  });

  it("passes an unknown id through unchanged rather than losing the turn", () => {
    const roster = createKiloRoster();
    // An id nobody has learned is sent as-is; inventing a spelling would be worse.
    expect(roster.wireId("brand-new-model")).toBe("brand-new-model");
  });

  it("agrees with the snapshot's own wire map", () => {
    const roster = createKiloRoster();
    const snapshot = staticUpstreamIds();
    roster.models().forEach((model: any) => {
      expect(roster.wireId(model.id)).toBe(snapshot.get(model.id));
    });
  });
});

describe("createKiloRoster — a live listing", () => {
  it("serves the listing's models and learns their wire ids", () => {
    const roster = createKiloRoster();
    const served = roster.accept([row("acme/new-model:free")]);
    expect(served).toHaveLength(1);
    expect(served[0].id).toBe(safeId("acme/new-model:free"));
    expect(roster.models()).toBe(served);
    expect(roster.wireId("acme-new-model-free")).toBe("acme/new-model:free");
  });

  it("drops non-free rows instead of registering them", () => {
    const roster = createKiloRoster();
    const served = roster.accept([row("acme/paid:free", { isFree: false }), row("acme/free", { isFree: true })]);
    expect(served).toHaveLength(1);
    expect(served[0].id).toBe("acme-free");
  });

  it("keeps learned wire ids after a later listing that omits them", () => {
    // The core invariant: pi's abort can land after a successful fetch, so a
    // refresh must never unlearn.
    const roster = createKiloRoster();
    roster.accept([row("acme/one:free")]);
    roster.accept([row("acme/two:free")]);
    expect(roster.wireId("acme-one-free")).toBe("acme/one:free");
    expect(roster.wireId("acme-two-free")).toBe("acme/two:free");
  });

  it("overwrites a wire id only by a listing that carries the same safe id", () => {
    const roster = createKiloRoster();
    roster.accept([row("acme/model:free")]);
    // A second listing carrying the same safe id is authoritative for it.
    roster.accept([row("acme/model:free")]);
    expect(roster.wireId("acme-model-free")).toBe("acme/model:free");
  });

  it("treats an empty free slice as authoritative, not as a failure", () => {
    // The gateway saying it serves nothing free right now withdraws the roster,
    // rather than resurrecting one the upstream just withdrew.
    const roster = createKiloRoster();
    roster.accept([row("acme/model:free")]);
    const served = roster.accept([]);
    expect(served.map((m: any) => m.id)).toContain("kilo-auto-free");
    expect(roster.models().map((m: any) => m.id)).not.toContain("acme-model-free");
  });

  it("still serves the learned wire ids after an empty slice withdraws the roster", () => {
    const roster = createKiloRoster();
    roster.accept([row("acme/model:free")]);
    roster.accept([]);
    // The withdrawal retracts the *models*, not the ids already learned.
    expect(roster.wireId("acme-model-free")).toBe("acme/model:free");
  });
});

describe("createKiloRoster — a refresh that delivered nothing", () => {
  it("keeps the last live roster when degrade follows an accepted listing", () => {
    const roster = createKiloRoster();
    const live = roster.accept([row("acme/model:free")]);
    const degraded = roster.degrade();
    expect(degraded).toBe(live);
  });

  it("falls back to the snapshot when nothing was ever accepted", () => {
    const roster = createKiloRoster();
    expect(roster.degrade().map((m: any) => m.id)).toEqual(roster.models().map((m: any) => m.id));
    expect(roster.degrade().map((m: any) => m.id)).toContain("kilo-auto-free");
  });

  it("keeps every wire id learned before the failure", () => {
    const roster = createKiloRoster();
    roster.accept([row("acme/one:free"), row("acme/two:free")]);
    roster.degrade();
    expect(roster.wireId("acme-one-free")).toBe("acme/one:free");
    expect(roster.wireId("acme-two-free")).toBe("acme/two:free");
  });

  it("recovers when a later listing answers after a failure", () => {
    const roster = createKiloRoster();
    roster.accept([row("acme/one:free")]);
    roster.degrade();
    const served = roster.accept([row("acme/three:free")]);
    expect(served[0].id).toBe("acme-three-free");
    // Still no forgetting across the failure.
    expect(roster.wireId("acme-one-free")).toBe("acme/one:free");
  });

  it("does not resurrect the snapshot over a live roster after one failure", () => {
    const roster = createKiloRoster();
    const live = roster.accept([row("acme/model:free")]);
    expect(roster.degrade()).toBe(live);
  });
});

describe("isOpencodeFreeId", () => {
  it("accepts an id carrying the free marker", () => {
    expect(isOpencodeFreeId("beam-free")).toBe(true);
    expect(isOpencodeFreeId("some_free")).toBe(true);
    expect(isOpencodeFreeId("free-model")).toBe(true);
  });

  it("accepts the free marker at either end and in the middle", () => {
    expect(isOpencodeFreeId("free")).toBe(true);
    expect(isOpencodeFreeId("x-free")).toBe(true);
    expect(isOpencodeFreeId("free-x")).toBe(true);
    expect(isOpencodeFreeId("x-free-y")).toBe(true);
  });

  it("rejects an id with no free marker", () => {
    // `stealth-glyph-cluster` is a real Kilo id with no `free` marker and no
    // ALWAYS_FREE entry, so it is the paid half of the table.
    expect(isOpencodeFreeId("stealth-glyph-cluster")).toBe(false);
    expect(isOpencodeFreeId("acme-model")).toBe(false);
  });

  it("rejects a paid id that merely contains the word", () => {
    // `freelance` is not `free`: the marker must sit at a separator boundary.
    expect(isOpencodeFreeId("freelance-1")).toBe(false);
    expect(isOpencodeFreeId("unfree-x")).toBe(false);
  });

  it("accepts the always-free ids, which carry no `free` marker at all", () => {
    // `big-pickle` is the lane's long-standing anonymous id: no `-free` suffix,
    // and it is in ALWAYS_FREE. Without that set the boundary rule below would
    // reject it, which is exactly why the set exists.
    expect(isOpencodeFreeId("big-pickle")).toBe(true);
    expect(isOpencodeFreeId("union-alpha")).toBe(true);
    expect(isOpencodeFreeId("space-bunny-free")).toBe(true);
  });

  it("handles a non-string by coercing, since listing rows are untyped", () => {
    expect(() => isOpencodeFreeId(42 as unknown as string)).not.toThrow();
    expect(isOpencodeFreeId(42 as unknown as string)).toBe(false);
  });
});