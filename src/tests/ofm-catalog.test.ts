/**
 * OFM Kilo Roster Mapping Tests
 *
 * `catalog.ts` turns an upstream listing row into a pi model config, and it is
 * the boundary where a free lane either routes correctly or does not route at
 * all. Three things are load-bearing and were untested:
 *
 * 1. `safeId` — `/` and `:` are pi's provider separator, so a row whose id
 *    contains them must be rewritten or the model is unaddressable.
 * 2. `kiloEffortMap` — Kilo speaks OpenRouter's `reasoning` object where "off"
 *    is `{enabled:false}`, and the off rung is withheld from families that
 *    cannot actually disable thinking.
 * 3. `kiloModel` — a row that is not free is dropped, and a row that is free
 *    without a declared `reasoning` parameter carries no thinking map at all.
 *
 * Also covered: the offline snapshot and its wire-id map, which is what keeps a
 * machine with no route upstream from losing a model the lane serves.
 */

import { describe, expect, it } from "vitest";

import {
  kiloEffortMap,
  kiloModel,
  safeId,
  staticUpstreamIds,
  STATIC_KILO_MODELS,
} from "../extensions/providers/ofm-provider/catalog.js";

/** A free Kilo listing row with reasoning support. */
const freeRow = (over: Record<string, unknown> = {}) => ({
  id: "vendor/model:free",
  name: "Model",
  isFree: true,
  context_length: 262144,
  top_provider: { max_completion_tokens: 65536 },
  architecture: { input_modalities: ["text", "image"] },
  supported_parameters: ["reasoning", "temperature", "max_tokens"],
  ...over,
});

describe("safeId", () => {
  it("replaces the provider separator and the colon", () => {
    expect(safeId("kilo-auto/free")).toBe("kilo-auto-free");
    expect(safeId("nvidia/nemotron-3.5-super-vl:free")).toBe("nvidia-nemotron-3.5-super-vl-free");
  });

  it("leaves an already-safe id untouched", () => {
    expect(safeId("reflection-beam-free")).toBe("reflection-beam-free");
  });

  it("keeps dots and dashes, which pi's model id allows", () => {
    expect(safeId("a.b-c_d")).toBe("a.b-c_d");
  });

  it("handles a non-string by coercing, since listing rows are untyped", () => {
    expect(safeId(42 as unknown as string)).toBe("42");
  });

  it("replaces every occurrence, not just the first", () => {
    expect(safeId("a/b:c/d")).toBe("a-b-c-d");
  });
});

describe("kiloEffortMap", () => {
  it("returns undefined when the row declares no reasoning parameter", () => {
    expect(kiloEffortMap(freeRow({ supported_parameters: ["temperature"] }))).toBeUndefined();
    expect(kiloEffortMap(freeRow({ supported_parameters: undefined }))).toBeUndefined();
    expect(kiloEffortMap({ id: "x" })).toBeUndefined();
  });

  it("offers an off rung for a row that can disable thinking", () => {
    const map = kiloEffortMap(freeRow());
    expect(map).toBeDefined();
    expect(map!.off).toBe("off");
  });

  it("withholds the off rung from a router row, which has no thinking to turn off", () => {
    // `kilo-auto/free` is the gateway's own router: it must always reason, or it
    // cannot pick a model at all.
    const map = kiloEffortMap(freeRow({ id: "kilo-auto/free" }));
    expect(map!.off).toBeNull();
  });

  it("withholds the off rung from a mandatory-thinking family", () => {
    for (const id of ["thinkingmachines/inkling:free", "thinkingmachines/inkling-small:free"]) {
      expect(kiloEffortMap(freeRow({ id }))!.off).toBeNull();
    }
  });

  it("maps only the rungs the gateway actually speaks", () => {
    const map = kiloEffortMap(freeRow());
    expect(map!.low).toBe("low");
    expect(map!.medium).toBe("medium");
    expect(map!.high).toBe("high");
    // minimal, xhigh and max are not in the gateway's vocabulary, so a request
    // for them must not be honoured as passthrough.
    expect(map!.minimal).toBeNull();
    expect(map!.xhigh).toBeNull();
    expect(map!.max).toBeNull();
  });
});

describe("kiloModel", () => {
  it("drops a row that is not free", () => {
    expect(kiloModel(freeRow({ isFree: false }))).toBeNull();
    expect(kiloModel(freeRow({ isFree: undefined }))).toBeNull();
  });

  it("drops a row with no id", () => {
    expect(kiloModel(freeRow({ id: "" }))).toBeNull();
    expect(kiloModel(freeRow({ id: "   " }))).toBeNull();
    expect(kiloModel(freeRow({ id: undefined }))).toBeNull();
  });

  it("drops a null or non-object row", () => {
    expect(kiloModel(null)).toBeNull();
    expect(kiloModel(undefined)).toBeNull();
    expect(kiloModel("a string")).toBeNull();
  });

  it("registers the safe id, not the upstream spelling", () => {
    const model = kiloModel(freeRow());
    expect(model!.id).toBe("vendor-model-free");
    expect(model!.id).not.toContain("/");
    expect(model!.id).not.toContain(":");
  });

  it("prefers the declared name and falls back to the id", () => {
    expect(kiloModel(freeRow({ name: "Pretty Name" }))!.name).toBe("Pretty Name");
    expect(kiloModel(freeRow({ name: "" }))!.name).toBe("vendor/model:free");
    expect(kiloModel(freeRow({ name: undefined }))!.name).toBe("vendor/model:free");
  });

  it("is free at every cost position", () => {
    const cost = kiloModel(freeRow())!.cost;
    expect(cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  });

  it("declares vision only when the row lists image input", () => {
    expect(kiloModel(freeRow())!.input).toEqual(["text", "image"]);
    expect(kiloModel(freeRow({ architecture: { input_modalities: ["text"] } }))!.input).toEqual(["text"]);
    // A missing architecture is not a claim of vision.
    expect(kiloModel(freeRow({ architecture: undefined }))!.input).toEqual(["text"]);
  });

  it("fills the limits a row omits with the lane's own defaults", () => {
    const model = kiloModel(freeRow({ context_length: undefined, top_provider: undefined }));
    expect(model!.contextWindow).toBe(200000);
    expect(model!.maxTokens).toBe(32000);
  });

  it("carries a thinking map only when the row declares reasoning", () => {
    expect(kiloModel(freeRow())!.thinkingLevelMap).toBeDefined();
    expect(kiloModel(freeRow())!.reasoning).toBe(true);
    // Without the parameter the gateway will not honour a thinking level, so
    // advertising one would make pi send a field the gateway ignores.
    expect(kiloModel(freeRow({ supported_parameters: ["temperature"] }))!.thinkingLevelMap).toBeUndefined();
    expect(kiloModel(freeRow({ supported_parameters: ["temperature"] }))!.reasoning).toBe(false);
  });

  it("marks the compat fields the gateway rejects", () => {
    // The gateway is OpenAI-shaped but rejects `store`, and most free rows only
    // take `max_tokens` rather than `max_completion_tokens`.
    const compat = kiloModel(freeRow())!.compat;
    expect(compat.supportsStore).toBe(false);
    expect(compat.maxTokensField).toBe("max_tokens");
  });
});

describe("offline snapshot", () => {
  it("marks every snapshot model free-shaped and keeps a wire id", () => {
    for (const row of STATIC_KILO_MODELS) {
      expect(row.id).toBeTruthy();
      expect(row.wire).toBeTruthy();
      // The wire id is the upstream's own spelling, so it must differ from the
      // safe registered id unless the id happened to be safe already.
      expect(row.wire).toContain("/");
    }
  });

  it("gives every snapshot model a positive context window and max tokens", () => {
    for (const row of STATIC_KILO_MODELS) {
      expect(row.contextWindow).toBeGreaterThan(0);
      expect(row.maxTokens).toBeGreaterThan(0);
    }
  });

  it("keeps the gateway's own router in the snapshot", () => {
    // Without it a machine with no route loses the router row entirely.
    expect(STATIC_KILO_MODELS.some((row) => row.wire === "kilo-auto/free")).toBe(true);
  });

  it("marks the mandatory-thinking families canDisable:false", () => {
    const inkling = STATIC_KILO_MODELS.find((row) => row.wire.startsWith("thinkingmachines/inkling:free"))!;
    expect(inkling.canDisable).toBe(false);
  });

  it("builds a wire map from the snapshot keyed by safe id", () => {
    const map = staticUpstreamIds();
    expect(map.get("kilo-auto-free")).toBe("kilo-auto/free");
    expect(map.get("reflection-beam-free")).toBe("reflection/beam-free");
    expect(map.size).toBe(STATIC_KILO_MODELS.length);
  });

  it("produces a map whose keys are all safe ids", () => {
    for (const key of staticUpstreamIds().keys()) {
      expect(key).not.toContain("/");
      expect(key).not.toContain(":");
    }
  });
});