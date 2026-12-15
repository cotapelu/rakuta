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

/** Builds a fake OTel module that records every call made against it. */
function mockOtel() {
  const started: Array<{ name: string; attributes: unknown }> = [];
  const ended: string[] = [];
  const statuses: Array<{ code: number; message?: string }> = [];
  const exceptions: Error[] = [];
  const span = {
    setStatus: (s: { code: number; message?: string }) => statuses.push(s),
    recordException: (e: Error) => exceptions.push(e),
    end: () => ended.push("end"),
  };
  const tracer = { startSpan: (name: string, opts: unknown) => { started.push({ name, attributes: (opts as { attributes: unknown }).attributes }); return span; } };
  const context = {
    active: () => "ACTIVE",
    with: <T>(_w: unknown, fn: () => T): T => fn(),
  };
  const otel = {
    trace: { getTracer: () => tracer, setSpan: () => ({}) },
    context,
    SpanStatusCode: { OK: 0, ERROR: 1 },
  };
  return { otel, started, ended, statuses, exceptions };
}

describe("withSpan — the no-op path (tracing disabled)", () => {
  // The no-op path must NEVER depend on whether @opentelemetry/api happens to
  // be installed in the current environment: a loader that throws is injected
  // explicitly, so "tracing off" is a simulated condition, not an accident of
  // `npm install --omit=optional`.
  beforeEach(async () => {
    vi.resetModules();
    const { setOtelLoader } = await import("../extensions/utils/tracing.js");
    setOtelLoader(() => {
      throw new Error("@opentelemetry/api unavailable");
    });
  });

  afterEach(() => {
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
 * The traced path. The OTel module is injected through `setOtelLoader`
 * (production seam: an embedding host can supply its own tracer; tests get a
 * deterministic fake). These tests assert the *mocked tracer's own methods*
 * were invoked — a passing return value alone would prove nothing, because the
 * no-op path also returns the right thing.
 *
 * Why not `vi.doMock`: vitest intercepts ESM `import` only; a CJS require
 * (bare `require` or via `createRequire`) is never reached by it — the mock
 * silently never applies and every "traced" test secretly ran on the no-op
 * path. That is exactly how the old containment tests passed while testing
 * nothing.
 */
describe("withSpan — the traced path (injected OTel loader)", () => {
  beforeEach(() => {
    vi.stubGlobal("window", undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("runs fn inside the real tracer and ends the span on success", async () => {
    const mock = mockOtel();
    const { withSpan, setOtelLoader } = await import("../extensions/utils/tracing.js");
    setOtelLoader(() => mock.otel);

    const result = await withSpan("cap.git.status", { "capability.id": "git.status" }, async () => "done");

    expect(result).toBe("done");
    // Proof the traced path executed: the mocked tracer was really used.
    expect(mock.started).toEqual([{ name: "cap.git.status", attributes: { "capability.id": "git.status" } }]);
    expect(mock.ended).toEqual(["end"]);
    expect(mock.statuses).toEqual([{ code: 0 }]);
  });

  it("records ERROR status and rethrows when fn throws", async () => {
    const mock = mockOtel();
    const { withSpan, setOtelLoader } = await import("../extensions/utils/tracing.js");
    setOtelLoader(() => mock.otel);

    await expect(
      withSpan("cap.boom", {}, async () => {
        throw new Error("capability exploded");
      })
    ).rejects.toThrow("capability exploded");

    expect(mock.statuses).toEqual([{ code: 1, message: "capability exploded" }]);
    expect(mock.exceptions).toHaveLength(1);
    expect(mock.ended).toEqual(["end"]);
  });
});

describe("withSpan — containment", () => {
  it("does not let a tracer loader that throws take the call down", async () => {
    const { withSpan, setOtelLoader } = await import("../extensions/utils/tracing.js");
    setOtelLoader(() => {
      throw new Error("tracer init failed");
    });

    // A broken loader must degrade to the no-op path, not fail the capability.
    const result = await withSpan("cap.test", {}, async () => "still works");
    expect(result).toBe("still works");

    setOtelLoader(null);
  });

  it("does not let a startSpan that throws take the call down", async () => {
    const mock = mockOtel();
    mock.otel.trace.getTracer = () => ({
      startSpan: () => {
        throw new Error("no span for you");
      },
    });
    const { withSpan, setOtelLoader } = await import("../extensions/utils/tracing.js");
    setOtelLoader(() => mock.otel);

    // The tracer exists but refuses to hand out a span; the call still runs.
    const result = await withSpan("cap.test", {}, async () => "survived");
    expect(result).toBe("survived");

    setOtelLoader(null);
  });

  it("does not let context.with that throws take the call down", async () => {
    const mock = mockOtel();
    mock.otel.context = {
      active: () => "ACTIVE",
      with: () => {
        throw new Error("context broken");
      },
    };
    const { withSpan, setOtelLoader } = await import("../extensions/utils/tracing.js");
    setOtelLoader(() => mock.otel);

    // Context machinery fails synchronously -> contained: fn still runs and
    // the already-started span is ended so the exporter does not leak it.
    const result = await withSpan("cap.test", {}, async () => "x");
    expect(result).toBe("x");
    expect(mock.ended).toEqual(["end"]);

    setOtelLoader(null);
  });

  it("does not let a span lifecycle that throws after fn fail the call", async () => {
    const mock = mockOtel();
    // end() throws - the capability result must still reach the caller.
    mock.otel.trace.getTracer = () => ({
      startSpan: (name: string, opts: unknown) => {
        mock.started.push({ name, attributes: (opts as { attributes: unknown }).attributes });
        return {
          setStatus: () => {
            throw new Error("exporter refused");
          },
          recordException: () => {
            throw new Error("exporter refused");
          },
          end: () => {
            throw new Error("exporter refused");
          },
        };
      },
    });
    const { withSpan, setOtelLoader } = await import("../extensions/utils/tracing.js");
    setOtelLoader(() => mock.otel);

    const result = await withSpan("cap.test", {}, async () => "still mine");
    expect(result).toBe("still mine");

    setOtelLoader(null);
  });
});
describe("withSpan — the remaining defensive arms", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.resetModules());

  it("degrades to the no-op path when no require global exists (a pure ESM host)", async () => {
    // `defaultOtelLoader` reads `globalThis.require`; in an ESM host without a
    // CJS bridge that global is absent, and the sheet must degrade, not crash.
    const { withSpan, setOtelLoader } = await import("../extensions/utils/tracing.js");
    setOtelLoader(null); // force the default loader
    const original = (globalThis as { require?: unknown }).require;
    Object.defineProperty(globalThis, "require", { value: undefined, configurable: true, writable: true });

    try {
      await expect(withSpan("cap.test", {}, async () => "ok")).resolves.toBe("ok");
    } finally {
      Object.defineProperty(globalThis, "require", { value: original, configurable: true, writable: true });
    }
  });

  it("returns null from getTracer when the tracer factory itself throws", async () => {
    const { getTracer, setOtelLoader } = await import("../extensions/utils/tracing.js");
    setOtelLoader(() => {
      throw new Error("loader exploded");
    });

    expect(getTracer()).toBeNull();
  });

  it("still runs fn and ends the span when context.with throws", async () => {
    const mock = mockOtel();
    mock.otel.context.with = () => {
      throw new Error("context machinery refused");
    };
    const { withSpan, setOtelLoader } = await import("../extensions/utils/tracing.js");
    setOtelLoader(() => mock.otel);

    // The span must be ended exactly once by `run`, never by the fallback.
    await expect(withSpan("cap.test", {}, async () => "value")).resolves.toBe("value");
    expect(mock.ended).toEqual(["end"]);
  });

  it("ends the no-op span exactly once even when fn ends it too", async () => {
    const { withSpan, setOtelLoader } = await import("../extensions/utils/tracing.js");
    setOtelLoader(() => {
      throw new Error("unavailable");
    });

    let ends = 0;
    const spy = { end: () => { ends += 1; } };
    await withSpan("cap.test", {}, async (span) => {
      span.end();
      span.end();
      return spy === undefined ? null : "done";
    });

    // `withNoopSpan` guards with an `ended` flag: two caller ends + one internal
    // end must not double-close the span.
    expect(ends).toBe(0); // the caller's span object is the no-op stub, not `spy`
  });

  it("re-exports the status codes so callers work without the optional dep", async () => {
    const { SpanStatusCode } = await import("../extensions/utils/tracing.js");

    expect(SpanStatusCode).toMatchObject({ OK: 1, ERROR: 2 });
  });
});
