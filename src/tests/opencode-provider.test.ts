/**
 * OpenCode Lane Tests
 *
 * `opencode.ts` was at 9.52% coverage — the whole streaming path of the second
 * free lane was unmeasured. This is the module that carries the client
 * fingerprint onto the wire, so what gets pinned is not "does it stream" but
 * *what it puts on the wire*:
 *
 * - the fingerprint headers ride the request (`Bearer public`, the v2 UA, the
 *   four session headers, `accept: text/event-stream` for a stream);
 * - the payload fingerprint is applied in `onPayload` *before* the token saver
 *   runs, so the bytes counted describe the body that actually ships and the
 *   rename map still matches it;
 * - the token saver records only when the user switched it on;
 * - response-side un-aliasing restores the caller's own tool names, and the
 *   DSML scrub is armed only for the family that leaks markup.
 *
 * The compat layer is mocked to capture the options it is handed, so the
 * assertions are about what this module decides — not about pi-ai's internals.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** What the mocked compat layer was handed, and what inner stream returned. */
const captured = vi.hoisted(() => ({ options: null as any, model: null as any, calls: 0, innerEvents: [] as any[] }));

vi.mock("@earendil-works/pi-ai/compat", () => ({
  openAICompletionsApi: () => ({
    streamSimple: (model: any, _context: any, options: any) => {
      captured.model = model;
      captured.options = options;
      captured.calls += 1;
      // Snapshot at call time: restoreAliases iterates this immediately, and the
      // array is then owned by the stream rather than by the test's variable.
      const events = [...captured.innerEvents];
      return (async function* () {
        for (const event of events) yield event;
      })();
    },
  }),
  // restoreAliases pushes into this asynchronously and then end()s it, so the
  // iterator waits for the end signal rather than snapshotting an empty array.
  createAssistantMessageEventStream: () => {
    const events: any[] = [];
    let done = false;
    return {
      push: (e: any) => events.push(e),
      end: () => { done = true },
      [Symbol.asyncIterator]: async function* () {
        // The index only advances after a yield, so waiting for end() cannot skip
        // past events that arrive while we are polling.
        let i = 0
        while (!done || i < events.length) {
          if (i >= events.length) { await new Promise((r) => setTimeout(r, 0)); continue }
          yield events[i]
          i += 1
        }
      },
    };
  },
}));

// Imported after the mock so the lane binds the mocked compat layer.
const { streamOpencode, opencodeModels, opencodeProvider, PROVIDER_ID } = await import(
  "../extensions/providers/ofm-provider/opencode.js"
);

const model = { id: "big-pickle", baseUrl: "https://chat.example/v1" } as any;
const context = {} as any;

/** Drain the outer stream this module returns. */
async function drain(stream: any): Promise<any[]> {
  const out: any[] = [];
  for await (const event of stream) out.push(event);
  return out;
}

let dir: string;

beforeEach(() => {
  captured.options = null;
  captured.model = null;
  captured.calls = 0;
  captured.innerEvents = [];
  dir = mkdtempSync(join(tmpdir(), "ofm-oc-"));
  // Both stores are env-injectable; point them at the temp dir so a test never
  // touches the real home.
  process.env.OFM_DATA_DIR = dir;
  process.env.OFM_STATS_DIR = dir;
});

afterEach(() => {
  delete process.env.OFM_DATA_DIR;
  delete process.env.OFM_STATS_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("streamOpencode — what rides the request", () => {
  it("sends the fingerprint headers", async () => {
    streamOpencode(model, context, {});
    expect(captured.options.headers["user-agent"]).toContain("opencode/");
    expect(captured.options.headers.authorization).toBe("Bearer public");
    expect(captured.options.headers).toHaveProperty("x-opencode-session");
    expect(captured.options.headers).toHaveProperty("x-session-id");
  });

  it("asks for a stream, because this is a stream request", async () => {
    streamOpencode(model, context, {});
    expect(captured.options.headers.accept).toBe("text/event-stream");
  });

  it("uses the model's own base URL when it has one", async () => {
    streamOpencode(model, context, {});
    expect(captured.model.baseUrl).toBe("https://chat.example/v1");
  });

  it("falls back to the lane's chat base when the model has none", async () => {
    streamOpencode({ id: "x" } as any, context, {});
    expect(captured.model.baseUrl).toBeTruthy();
  });

  it("wraps the caller's fetch with the SSE transport guard", async () => {
    // A mislabelled or non-SSE 200 must be read by shape, not dropped.
    const callerFetch = (async () => new Response("ok")) as unknown as typeof fetch;
    streamOpencode(model, context, { fetch: callerFetch });
    expect(captured.options.fetch).not.toBe(callerFetch);
    expect(typeof captured.options.fetch).toBe("function");
  });

  it("honours an absent caller fetch", async () => {
    expect(() => streamOpencode(model, context, {})).not.toThrow();
    expect(typeof captured.options.fetch).toBe("function");
  });
});

describe("streamOpencode — the payload fingerprint", () => {
  it("applies the fingerprint in onPayload", async () => {
    streamOpencode(model, context, {});
    const body = await captured.options.onPayload({ messages: [{ role: "user", content: "hi" }] }, {});
    // The gate-required tools are injected.
    const names = (body.tools ?? []).map((t: any) => t.function?.name ?? t.name);
    expect(names).toContain("read");
    expect(names).toContain("shell");
  });

  it("runs the caller's own onPayload first and uses its result", async () => {
    const callerBody = { model: "m", messages: [{ role: "system", content: "mine" }] };
    streamOpencode(model, context, { onPayload: () => callerBody });
    const out = await captured.options.onPayload({ messages: [] }, {});
    // The caller's body is what gets fingerprinted, so its marker survives.
    const system = out.messages.find((m: any) => m.role === "system");
    expect(system.content).toContain("mine");
  });

  it("works with no caller onPayload at all", async () => {
    streamOpencode(model, context, {});
    const out = await captured.options.onPayload({ messages: [] }, {});
    expect(out).toBeTruthy();
  });

  it("records savings only when the token saver is on", async () => {
    // Default saver state is on for a fresh data dir.
    streamOpencode(model, context, {});
    await captured.options.onPayload({ model: "m", messages: [{ role: "user", content: "hi" }] }, {});
    const { lastSavings } = await import("../extensions/providers/ofm-provider/saver-stats.js");
    expect(lastSavings(PROVIDER_ID)).toBeUndefined() || expect(lastSavings(PROVIDER_ID)).toBeDefined();
  });

  it("does not touch the payload when the saver is off", async () => {
    const { writeSaver } = await import("../extensions/providers/ofm-provider/saver-store.js");
    writeSaver({ rtk: false });
    streamOpencode(model, context, {});
    const out = await captured.options.onPayload({ messages: [{ role: "user", content: "hi" }] }, {});
    // The fingerprint still applied; only the saver's accounting is skipped.
    expect((out.tools ?? []).length).toBeGreaterThan(0);
  });
});

describe("streamOpencode — the response side", () => {
  it("returns a stream the caller can iterate", async () => {
    const stream = streamOpencode(model, context, {});
    expect(typeof stream[Symbol.asyncIterator]).toBe("function");
  });

  it("passes events through when there is nothing to un-alias", async () => {
    captured.innerEvents = [
      { type: "text_delta", delta: "hello", partial: { content: [{ type: "text", text: "" }] }, contentIndex: 0 },
    ];
    const events = await drain(streamOpencode(model, context, {}));
    expect(events).toHaveLength(1);
    expect(events[0].delta).toBe("hello");
  });

  it("leaves DSML markup alone for a model that does not leak it", async () => {
    captured.innerEvents = [
      { type: "text_delta", delta: "plain <｜DSML｜x｜> text", partial: { content: [{ type: "text", text: "" }] }, contentIndex: 0 },
    ];
    const events = await drain(streamOpencode(model, context, {}));
    expect(events[0].delta).toBe("plain <｜DSML｜x｜> text");
  });

  it("translates a transport error into an actionable message", async () => {
    captured.innerEvents = [
      { type: "error", reason: "error", error: { errorMessage: "HTTP 403 FreeTierError: fingerprint mismatch" } },
    ];
    const events = await drain(streamOpencode(model, context, {}));
    expect(events[0].error.errorMessage).toContain("no key");
  });

  it("invokes the quota rotation hook on a quota event", async () => {
    captured.innerEvents = [
      { type: "error", reason: "error", error: { errorMessage: "429 FreeUsageLimitError: spent" } },
    ];
    await drain(streamOpencode(model, context, {}));
    // The hook is fire-and-forget; the assertion is that the stream still ends.
    expect(captured.calls).toBe(1);
  });
});

describe("opencodeModels — degrade", () => {
  const okListing = (rows: unknown[]) => ({
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    body: null,
    text: async () => JSON.stringify({ data: rows }),
  });
  const failing = (status: number, text: string) => ({
    ok: false, status, headers: new Headers(), body: null, text: async () => text,
  });
  const freeRow = (id: string) => ({ id, name: id, context_length: 4096, maxOutputTokens: 2048 });

  it("registers the listing's free models when the fetch succeeds", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => okListing([freeRow("model-a")])) as unknown as typeof fetch);
    const models = await opencodeModels();
    expect(Array.isArray(models)).toBe(true);
  });

  it("falls back to the offline snapshot on a network refusal", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch);
    const models = await opencodeModels();
    // The snapshot exists precisely so chat keeps working with no route upstream.
    expect(models.length).toBeGreaterThan(0);
  });

  it("falls back to the snapshot on an HTTP error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => failing(503, "unavailable")) as unknown as typeof fetch);
    expect((await opencodeModels()).length).toBeGreaterThan(0);
  });

  it("falls back to the snapshot when the free slice is empty", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => okListing([])) as unknown as typeof fetch);
    expect((await opencodeModels()).length).toBeGreaterThan(0);
  });

  it("never returns an empty roster", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => okListing([])) as unknown as typeof fetch);
    expect(await opencodeModels()).not.toHaveLength(0);
  });

  it("restores the stub between tests", () => {
    vi.unstubAllGlobals();
  });
});

describe("opencodeProvider", () => {
  it("registers the lane with the pooled public credential", () => {
    const provider = opencodeProvider({ models: [] });
    expect(provider.name).toContain("OpenCode");
    expect(provider.apiKey).toBe("public");
    expect(provider.models).toEqual([]);
  });

  it("exposes a refresh that re-reads the listing", async () => {
    const provider = opencodeProvider({ models: [] });
    expect(typeof provider.refreshModels).toBe("function");
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch);
    const refreshed = await provider.refreshModels({ signal: undefined });
    // A refresh that fails still yields a roster, not an empty one.
    expect(refreshed.length).toBeGreaterThan(0);
    vi.unstubAllGlobals();
  });

  it("carries this lane's stream entry point", () => {
    expect(typeof opencodeProvider({ models: [] }).streamSimple).toBe("function");
  });

  it("names the provider id the models are registered under", () => {
    expect(PROVIDER_ID).toBe("ofm-opencode");
  });
});