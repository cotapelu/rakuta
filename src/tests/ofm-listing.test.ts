/**
 * OFM Listing-Fetch Tests
 *
 * These are the tests that genuinely need a mocked `fetch`. The behaviour that
 * matters is the *degrade* path: a listing can fail (rate-limited, 5xx, pi
 * aborting a superseded refresh) while chat still works, and a turn dispatched
 * from the last roster keeps its upstream spelling instead of carrying pi's safe
 * id — so the gateway never answers "model not found" on a lane that is up.
 *
 * Also pinned: `getJson`'s two error shapes, which decide whether the failure
 * reads as "listing was not JSON" or "listing answered HTTP n" — a distinction
 * the degrade path collapses but a user should still see in a log.
 *
 * The 30-second TTL cache is asserted from the outside (a second call issues no
 * fetch), because it is the reason a refresh that appears to succeed can still
 * return the previous roster.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A free Kilo listing row. */
const freeRow = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  isFree: true,
  context_length: 262144,
  top_provider: { max_completion_tokens: 65536 },
  supported_parameters: ["temperature"],
  ...over,
});

const okListing = (rows: unknown[]) => ({
  ok: true,
  status: 200,
  headers: new Headers({ "content-type": "application/json" }),
  body: null,
  text: async () => JSON.stringify({ data: rows }),
});

const failing = (status: number, text: string) => ({
  ok: false,
  status,
  headers: new Headers(),
  body: null,
  text: async () => text,
});

/**
 * A fresh set of modules per test.
 *
 * Two pieces of module state outlive a single call: `listingCache` (a 30s TTL map)
 * and the Kilo roster singleton in `kilo.ts`. Importing statically at the top of
 * the file would hand the first test's roster to every later one, which defeats
 * the degrade tests entirely — so both are re-imported per test.
 */
async function fresh() {
  vi.resetModules();
  const catalog = await import("../extensions/providers/ofm-provider/catalog.js");
  const kilo = await import("../extensions/providers/ofm-provider/kilo.js");
  catalog.resetListingCache();
  return { catalog, kilo };
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("catalog.fetchKiloListing — success", () => {
  it("fetches the public listing with no credential", async () => {
    const { catalog, kilo } = await fresh();
    globalThis.fetch = vi.fn(async () => okListing([freeRow("acme/m:free")])) as unknown as typeof fetch;
    const listing = await catalog.fetchKiloListing();
    expect((listing as any).data).toHaveLength(1);
    const [url, init] = (globalThis.fetch as any).mock.calls[0];
    expect(url).toBe(catalog.KILO_LISTING);
    // The lane is anonymous: no Authorization is sent, and redirects are refused
    // outright rather than followed to a credential-gated endpoint.
    expect(init.redirect).toBe("error");
    expect(new Headers(init.headers).get("authorization")).toBeNull();
    expect(new Headers(init.headers).get("accept")).toBe("application/json");
  });

  it("serves a cached listing without issuing a second fetch", async () => {
    const { catalog, kilo } = await fresh();
    const spy = vi.fn(async () => okListing([freeRow("acme/m:free")]));
    globalThis.fetch = spy as unknown as typeof fetch;
    await catalog.fetchKiloListing();
    await catalog.fetchKiloListing();
    // 30-second TTL: a refresh inside the window returns the previous roster,
    // which is why a refresh that looks successful can still serve old data.
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("catalog.fetchKiloListing — failure shapes", () => {
  it("refuses a non-JSON body", async () => {
    const { catalog, kilo } = await fresh();
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      body: null,
      text: async () => "<html>nope</html>",
    })) as unknown as typeof fetch;
    await expect(catalog.fetchKiloListing()).rejects.toThrow(/listing was not JSON/);
  });

  it("reports an HTTP error status with its body", async () => {
    const { catalog, kilo } = await fresh();
    globalThis.fetch = vi.fn(async () => failing(429, "rate limited")) as unknown as typeof fetch;
    await expect(catalog.fetchKiloListing()).rejects.toThrow(/listing answered HTTP 429/);
  });

  it("propagates a network refusal rather than inventing an empty roster", async () => {
    const { catalog, kilo } = await fresh();
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(catalog.fetchKiloListing()).rejects.toThrow(/fetch failed/);
  });
});

describe("kilo.kiloModels — degrade", () => {
  it("registers the listing's models when the fetch succeeds", async () => {
    const { catalog, kilo } = await fresh();
    globalThis.fetch = vi.fn(async () => okListing([freeRow("acme/m:free"), freeRow("acme/paid", { isFree: false })])) as unknown as typeof fetch;
    const models = await kilo.kiloModels();
    expect(models).toHaveLength(1);
    expect(models[0].id).toBe("acme-m-free");
  });

  it("falls back to the offline snapshot when the fetch fails", async () => {
    const { catalog, kilo } = await fresh();
    // This is the property the lane exists for: chat keeps working.
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const models = await kilo.kiloModels();
    expect(models.map((m: any) => m.id)).toEqual(catalog.STATIC_KILO_MODELS.map((m) => m.id));
  });

  it("falls back to the snapshot when the listing answers an HTTP error", async () => {
    const { catalog, kilo } = await fresh();
    globalThis.fetch = vi.fn(async () => failing(503, "unavailable")) as unknown as typeof fetch;
    const models = await kilo.kiloModels();
    expect(models.map((m: any) => m.id)).toContain("kilo-auto-free");
  });

  it("falls back to the snapshot when the free slice is empty", async () => {
    const { catalog, kilo } = await fresh();
    // The gateway saying it serves nothing free is authoritative, so it degrades
    // the same way a failure does rather than resurrecting a withdrawn roster.
    globalThis.fetch = vi.fn(async () => okListing([])) as unknown as typeof fetch;
    const models = await kilo.kiloModels();
    expect(models.map((m: any) => m.id)).toEqual(catalog.STATIC_KILO_MODELS.map((m) => m.id));
  });

  it("never returns an empty roster", async () => {
    const { catalog, kilo } = await fresh();
    globalThis.fetch = vi.fn(async () => okListing([])) as unknown as typeof fetch;
    expect(await kilo.kiloModels()).not.toHaveLength(0);
  });
});

describe("kilo.kiloProvider", () => {
  it("registers the lane with a placeholder key and no login", async () => {
    const { catalog, kilo } = await fresh();
    const provider = kilo.kiloProvider({ models: catalog.STATIC_KILO_MODELS as any });
    expect(provider.name).toContain("Kilo");
    expect(provider.apiKey).toBe("public");
    expect(provider.models).toHaveLength(catalog.STATIC_KILO_MODELS.length);
  });

  it("exposes a refresh that re-reads the listing", async () => {
    const { catalog, kilo } = await fresh();
    const provider = kilo.kiloProvider({ models: [] });
    expect(typeof provider.refreshModels).toBe("function");
    globalThis.fetch = vi.fn(async () => okListing([freeRow("acme/m:free")])) as unknown as typeof fetch;
    const refreshed = await provider.refreshModels({ signal: undefined });
    expect(refreshed[0].id).toBe("acme-m-free");
  });

  it("carries the stream entry point", async () => {
    const { kilo } = await fresh();
    expect(typeof kilo.kiloProvider({ models: [] }).streamSimple).toBe("function");
  });

  it("names the provider id the models are registered under", async () => {
    const { kilo } = await fresh();
    expect(kilo.PROVIDER_ID).toBe("ofm-kilo");
  });
});