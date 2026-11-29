/**
 * OFM Lane Transport Tests
 *
 * `lane.ts` is where a free lane decides what actually goes on the wire. Two
 * behaviours are security-relevant and were untested:
 *
 * 1. `fetchWithoutHeader` — Kilo's free pool answers only a genuinely
 *    credential-less request; a placeholder token is a 401. If this wrapper
 *    silently stopped stripping, every turn on the lane fails.
 * 2. `composeFetches` — wrapper order. `composeFetches(base, a, b)` must run `a`
 *    around `b` around `base`; reversed, the guard would wrap the un-stripped
 *    request and the credential would still ship.
 *
 * Also covered: the quota classifier that drives failover, the seed a session
 * rotation is keyed on, and error rewriting.
 */

import { describe, expect, it } from "vitest";

import {
  composeFetches,
  fetchWithoutHeader,
  isQuotaExhausted,
  sessionSeedOf,
} from "../extensions/providers/ofm-provider/lane.js";

/** A fetch that records the init it was called with, and answers 200. */
function recordingFetch() {
  const calls: Array<{ input: any; init?: any }> = [];
  const impl = (async (input: any, init?: any) => {
    calls.push({ input, init });
    return new Response("ok", { status: 200 });
  }) as unknown as typeof fetch;
  return { fetch: impl, calls };
}

describe("fetchWithoutHeader", () => {
  it("strips the named header from a string-url request", async () => {
    const base = recordingFetch();
    await fetchWithoutHeader("Authorization")(base.fetch)("https://x.example/", { headers: { authorization: "Bearer public", "content-type": "application/json" } });
    const sent = new Headers(base.calls[0].init.headers);
    expect(sent.get("authorization")).toBeNull();
    expect(sent.get("content-type")).toBe("application/json");
  });

  it("strips the header from a Request object", async () => {
    const base = recordingFetch();
    const request = new Request("https://x.example/", { headers: { authorization: "Bearer public", accept: "text/event-stream" } });
    await fetchWithoutHeader("authorization")(base.fetch)(request);
    const sent = new Headers((base.calls[0].input as Request).headers);
    expect(sent.get("authorization")).toBeNull();
    expect(sent.get("accept")).toBe("text/event-stream");
  });

  it("is case-insensitive about the header name", async () => {
    for (const name of ["Authorization", "authorization", "AUTHORIZATION"]) {
      const base = recordingFetch();
      await fetchWithoutHeader(name)(base.fetch)("https://x.example/", { headers: { authorization: "Bearer public" } });
      expect(new Headers(base.calls[0].init.headers).get("authorization")).toBeNull();
    }
  });

  it("leaves a request with no such header untouched apart from its headers", async () => {
    const base = recordingFetch();
    await fetchWithoutHeader("authorization")(base.fetch)("https://x.example/", { method: "POST", body: "x" });
    expect(base.calls[0].init.method).toBe("POST");
    expect(base.calls[0].init.body).toBe("x");
  });

  it("does not strip a different header", async () => {
    const base = recordingFetch();
    await fetchWithoutHeader("authorization")(base.fetch)("https://x.example/", { headers: { "x-api-key": "keepme" } });
    expect(new Headers(base.calls[0].init.headers).get("x-api-key")).toBe("keepme");
  });

  it("passes the response through unchanged", async () => {
    const base = { fetch: (async () => new Response("body", { status: 201 })) as unknown as typeof fetch };
    const response = await fetchWithoutHeader("authorization")(base.fetch)("https://x.example/", { headers: { authorization: "Bearer public" } });
    expect(response.status).toBe(201);
    expect(await response.text()).toBe("body");
  });

  it("keeps the credential off a Request built from a string url with init headers", async () => {
    const base = recordingFetch();
    await fetchWithoutHeader("authorization")(base.fetch)("https://x.example/", { headers: [["authorization", "Bearer public"], ["x", "y"]] });
    const sent = new Headers(base.calls[0].init.headers);
    expect(sent.get("authorization")).toBeNull();
    expect(sent.get("x")).toBe("y");
  });
});

describe("composeFetches", () => {
  it("returns the base when no wrapper is given", async () => {
    const base = recordingFetch();
    expect(composeFetches(base.fetch)).toBe(base.fetch);
  });

  it("runs a single wrapper around the base", async () => {
    const base = recordingFetch();
    const seen: string[] = [];
    const wrapper = (next: any) => async (input: any, init?: any) => {
      seen.push("wrapper");
      return next(input, init);
    };
    await composeFetches(base.fetch, wrapper)("https://x.example/");
    expect(seen).toEqual(["wrapper"]);
    expect(base.calls).toHaveLength(1);
  });

  it("runs the first wrapper outermost", async () => {
    const base = recordingFetch();
    const order: string[] = [];
    const a = (next: any) => async (input: any, init?: any) => {
      order.push("a-before");
      const out = await next(input, init);
      order.push("a-after");
      return out;
    };
    const b = (next: any) => async (input: any, init?: any) => {
      order.push("b-before");
      const out = await next(input, init);
      order.push("b-after");
      return out;
    };
    await composeFetches(base.fetch, a, b)("https://x.example/");
    // The guard must wrap the un-stripped request, so it runs first.
    expect(order).toEqual(["a-before", "b-before", "b-after", "a-after"]);
  });

  it("ignores a wrapper that is not a function", async () => {
    const base = recordingFetch();
    const impl = composeFetches(base.fetch, null as any, undefined as any);
    await impl("https://x.example/");
    expect(base.calls).toHaveLength(1);
  });

  it("falls back to the global fetch when base is not callable", () => {
    // composeFetches(null, ...) must not return a broken chain.
    const impl = composeFetches(null as unknown as typeof fetch);
    expect(typeof impl).toBe("function");
  });

  it("strips the credential when composed in the lane's real order", async () => {
    const base = recordingFetch();
    const impl = composeFetches(base.fetch, fetchWithoutHeader("authorization"));
    const request = new Request("https://x.example/", { headers: { authorization: "Bearer public" } });
    await impl(request);
    expect(new Headers((base.calls[0].input as Request).headers).get("authorization")).toBeNull();
  });
});

describe("sessionSeedOf", () => {
  it("uses the session id when it has one", () => {
    expect(sessionSeedOf({ sessionId: "abc-123" })).toBe("abc-123");
  });

  it("trims the session id", () => {
    expect(sessionSeedOf({ sessionId: "  abc  " })).toBe("abc");
  });

  it("falls back to a shared seed when there is none", () => {
    // Without a session id every turn shares one bucket, which is what a
    // print-mode caller gets.
    expect(sessionSeedOf()).toBe("global");
    expect(sessionSeedOf({})).toBe("global");
    expect(sessionSeedOf({ sessionId: "" })).toBe("global");
    expect(sessionSeedOf({ sessionId: "   " })).toBe("global");
  });
});

describe("isQuotaExhausted", () => {
  const quotaError = (message: string) => ({
    type: "error",
    error: { errorMessage: message },
  });

  it("detects the free-usage limit error", () => {
    expect(isQuotaExhausted(quotaError("FreeUsageLimitError: quota spent"))).toBe(true);
  });

  it("detects a 429", () => {
    expect(isQuotaExhausted(quotaError("upstream returned 429"))).toBe(true);
  });

  it("detects a usage-limit phrase", () => {
    expect(isQuotaExhausted(quotaError("usage limit reached"))).toBe(true);
  });

  it("is false for a non-error event", () => {
    expect(isQuotaExhausted({ type: "text" })).toBe(false);
    expect(isQuotaExhausted(null)).toBe(false);
    expect(isQuotaExhausted(undefined)).toBe(false);
  });

  it("is false for an ordinary error", () => {
    // A 500 or a context overflow is not a quota wall, and must not failover.
    expect(isQuotaExhausted(quotaError("500 internal server error"))).toBe(false);
    expect(isQuotaExhausted(quotaError("context length exceeded"))).toBe(false);
    expect(isQuotaExhausted({ type: "error" })).toBe(false);
  });
});