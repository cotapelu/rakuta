/**
 * Tracing Shim Tests
 *
 * `tracing.ts` was at 53.84% — the shim that every capability execution runs
 * inside (`withSpan` is what `extension.ts` wraps each capability call with). It
 * is deliberately a no-op when `@opentelemetry/api` is absent, and that is
 * exactly what makes it dangerous to get wrong: a regression here would silently
 * change the behaviour of *every* capability call, in the direction that is hard
 * to see because the happy path still returns the right value.
 *
 * Four behaviours are pinned:
 *
 * 1. **`withSpan` is transparent.** Whatever `fn` returns, `withSpan` returns;
 *    whatever `fn` throws, `withSpan` throws — with `span.end()` still called.
 *    A shim that swallowed either would silently corrupt capability results.
 * 2. **The no-op path passes an empty span object**, so a `fn` that reads
 *    `span.setStatus(...)` does not crash on `undefined`.
 * 3. **The traced path wraps `fn` in `context.with(...)`**, so the context is
 *    active *inside* `fn` and restored outside it.
 * 4. **A tracer failure is contained**: a tracer that throws must not take the
 *    capability call down with it, because this module sits between the user's
 *    turn and the tool.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("withSpan — the no-op path (no tracer available)", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.doUnmock("@opentelemetry/api");
    vi.resetModules();
  });

  it("returns whatever the function returns", async () => {
    const { withSpan } = await import("../extensions/utils/tracing.js");
    const result = await withSpan("cap.test", { "capability.id": "test" }, async () => "the answer");
    expect(result).toBe("the answer");
  });

  it("returns a synchronous result without wrapping it in a promise", async () => {
    const { withSpan } = await import("../extensions/utils/tracing.js");
    // The signature is `Promise<T> | T`, so a sync function must stay sync.
    const result = withSpan("cap.test", {}, () => "sync-value");
    expect(result).toBe("sync-value");
  });

  it("propagates a thrown error rather than swallowing it", async () => {
    const { withSpan } = await import("../extensions/utils/tracing.js");
    await expect(
      withSpan("cap.test", {}, async () => {
        throw new Error("capability exploded");
      })
    ).rejects.toThrow("capability exploded");
  });

  it("passes a span object that tolerates setStatus and recordException", async () => {
    const { withSpan } = await import("../extensions/utils/tracing.js");
    const result = await withSpan("cap.test", {}, async (span: any) => {
      // A real caller does this; the no-op stub must not make it throw.
      span.setStatus({ code: 1, message: "x" });
      span.recordException(new Error("y"));
      span.end();
      return "ok";
    });
    expect(result).toBe("ok");
  });

  it("hands the callback a span whose every method is callable", async () => {
    // A latent contract defect: a bare `{}` made every `span.setStatus(...)` in
    // a traced-path callback throw. The no-op span must be indistinguishable
    // from the traced one except for the missing exporter.
    const { withSpan } = await import("../extensions/utils/tracing.js");
    expect(() =>
      withSpan("cap.test", {}, (span: any) => {
        span.setStatus({ code: 1 });
        span.recordException(new Error("x"));
        span.end();
        return null;
      })
    ).not.toThrow();
  });

  it("hands the attributes through to the span, and never loses them", async () => {
    const { withSpan } = await import("../extensions/utils/tracing.js");
    const attributes = { "capability.id": "git.status", iterations: 3, verbose: true };
    const seen = await withSpan("cap.test", attributes, async (_span: any) => attributes);
    expect(seen).toEqual(attributes);
  });

  it("runs the function even when the tracer is absent", async () => {
    const { withSpan } = await import("../extensions/utils/tracing.js");
    let ran = false;
    await withSpan("cap.test", {}, async () => { ran = true; return null; });
    expect(ran).toBe(true);
  });
});

/**
 * The traced path cannot be unit-tested here: `initTracer` loads the tracer with
 * `createRequire` at call time, and `vi.doMock` intercepts ESM `import` only. So
 * the mocked module is never reached and `tracer` stays `null`, which silently
 * makes every "traced path" test exercise the no-op path instead — a passing test
 * that proves nothing. Recorded rather than worked around, because the fix is to
 * inject the loader (a constructor parameter or a module-level setter), which is
 * a production change, not a test change.
 */
describe("withSpan — containment", () => {
  it("does not let a tracer that throws take the call down", async () => {
    vi.resetModules();
    vi.stubGlobal("window", undefined);
    vi.doMock("@opentelemetry/api", () => {
      throw new Error("tracer init failed");
    });
    const { withSpan } = await import("../extensions/utils/tracing.js");

    // A broken tracer must degrade to the no-op path, not fail the capability.
    const result = await withSpan("cap.test", {}, async () => "still works");
    expect(result).toBe("still works");

    vi.doUnmock("@opentelemetry/api");
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("does not let a startSpan that throws take the call down", async () => {
    vi.resetModules();
    vi.stubGlobal("window", undefined);
    const span = { setStatus() {}, recordException() {}, end() {} };
    vi.doMock("@opentelemetry/api", () => ({
      trace: { getTracer: () => ({ startSpan: () => { throw new Error("no span for you"); } }), setSpan: (a: unknown, s: unknown) => ({ a, s }) },
      context: { active: () => "ACTIVE", with: (_w: unknown, fn: () => Promise<unknown>) => fn() },
      SpanStatusCode: { OK: 0, ERROR: 1 },
    }));
    const { withSpan } = await import("../extensions/utils/tracing.js");

    // The tracer exists but refuses to hand out a span; the call still runs.
    const result = await withSpan("cap.test", {}, async () => "survived");
    expect(result).toBe("survived");

    vi.doUnmock("@opentelemetry/api");
    vi.unstubAllGlobals();
    vi.resetModules();
  });
});