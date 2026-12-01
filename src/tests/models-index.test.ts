/**
 * `providers/models/index.ts` — the provider-model lookup and its generated/
 * hardcoded split.
 *
 * From the same-basename audit queue (Cycle 171): this index sat at 72.72%
 * behind same-named siblings. Uncovered: the generated-file import failure
 * fallback, the hardcoded "kilo" arm (only reachable when the generated
 * roster lacks kilo), and the unknown-provider arm.
 *
 * The generated module is re-mocked per case with `vi.doMock` (resetModules
 * would clear a hoisted factory mock and silently fall back to the real
 * models.dev roster — the tests would pass for the wrong reason).
 */

import { afterEach, describe, expect, it, vi } from "vitest";

const GENERATED = "../extensions/providers/models/custom-models.generated.js";
const INDEX = "../extensions/providers/models/index.js";

afterEach(() => {
  vi.doUnmock(GENERATED);
  vi.resetModules();
});

/** Import the index with the generated module mocked (or made to throw). */
async function importWith(generated: Record<string, Record<string, unknown>> | undefined) {
  vi.doMock(GENERATED, () =>
    generated === undefined ? (() => { throw new Error("module not found"); })() : { CUSTOM_MODELS: generated },
  );
  return import(INDEX);
}

describe("getProviderModels", () => {
  it("returns the generated roster when the provider is listed", async () => {
    const mod = await importWith({ kilo: { m1: { id: "m1" }, m2: { id: "m2" } } });
    expect(mod.getProviderModels("kilo")).toEqual([{ id: "m1" }, { id: "m2" }]);
  });

  it("falls back to the hardcoded kilo models when generated lacks kilo", async () => {
    const mod = await importWith({});
    const models = mod.getProviderModels("kilo");
    expect(Array.isArray(models)).toBe(true);
    expect(models.length).toBeGreaterThan(0);
    // The fallback is the hardcoded module's export, not the generated one.
    expect(models).toBe(mod.KILO_MODELS);
  });

  it("returns an empty array for an unknown provider", async () => {
    const mod = await importWith({});
    expect(mod.getProviderModels("nope")).toEqual([]);
  });

  it("survives a missing generated module and still serves the fallback", async () => {
    const mod = await importWith(undefined);
    expect(mod.getProviderModels("kilo").length).toBeGreaterThan(0);
    expect(mod.getProviderModels("nope")).toEqual([]);
  });

  it("exposes the convenience constant over the same lookup", async () => {
    const mod = await importWith({});
    expect(mod.KILO_MODELS_ALL).toBe(mod.getProviderModels("kilo"));
  });
});