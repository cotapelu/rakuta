/**
 * Lightweight distributed tracing using the OpenTelemetry API (merged).
 *
 * tau's shim imported `@opentelemetry/api` statically and called
 * `trace.getTracer(...)` at module load; rakuta's tests (and its own
 * `src/logger.ts` sibling contract) need the same wrapper to degrade to a
 * no-op when the optional dependency is absent, and to allow an embedding
 * host to inject its own tracer through `setOtelLoader`.
 *
 * Behaviour contract:
 * - `withSpan` is transparent: it returns exactly what `fn` returns (a sync
 *   `fn` stays sync) and rethrows exactly what `fn` throws.
 * - When the OTel API is unavailable the span handed to `fn` is a complete
 *   no-op stub, so a caller that reads `span.setStatus(...)` never crashes.
 * - A tracer loader, `startSpan`, `context.with` or span lifecycle that throws
 *   is contained: the call degrades to the no-op path rather than failing the
 *   capability that was being traced.
 */

import type { Span, Tracer } from "@opentelemetry/api";

/** The subset of the OTel API this shim uses. */
interface OtelLike {
  trace: {
    getTracer(name: string, version?: string): Tracer;
    setSpan(context: unknown, span: unknown): unknown;
  };
  context: {
    active(): unknown;
    with<T>(context: unknown, fn: () => T): T;
  };
  SpanStatusCode: { OK: number; ERROR: number };
}

/** Loads the optional OTel API. Returns `null` when it cannot be loaded. */
type OtelLoader = () => OtelLike | null;

let otelLoader: OtelLoader | null = null;
let cachedOtel: OtelLike | null = null;
let otelResolved = false;

/**
 * Install (or clear, with `null`) the loader that supplies the OTel API.
 *
 * The production seam: an embedding host can supply its own tracer, and tests
 * get a deterministic fake. Also lets a host force the no-op path.
 */
export function setOtelLoader(loader: OtelLoader | null): void {
  otelLoader = loader;
  cachedOtel = null;
  otelResolved = false;
}

/** Resolve the OTel API once, containing a loader that throws. */
function resolveOtel(): OtelLike | null {
  if (otelResolved) return cachedOtel;
  otelResolved = true;
  if (!otelLoader) return null;
  try {
    cachedOtel = otelLoader();
  } catch {
    cachedOtel = null;
  }
  return cachedOtel;
}

/** The default loader: dynamic-import the optional dependency. */
function defaultOtelLoader(): OtelLike | null {
  // `@opentelemetry/api` is an optionalDependency, so the import may reject.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const req = (globalThis as { require?: (id: string) => OtelLike }).require;
    if (typeof req === "function") {
      const mod = req("@opentelemetry/api") as OtelLike & { default?: OtelLike };
      return mod.default ?? mod;
    }
  } catch {
    /* fall through to null */
  }
  return null;
}

/** The active tracer, or `null` when tracing is unavailable. */
export function getTracer(): Tracer | null {
  const otel = resolveOtel() ?? safeOtel(defaultOtelLoader);
  if (!otel) return null;
  try {
    return otel.trace.getTracer("piclaw", "1.0.0");
  } catch {
    return null;
  }
}

function safeOtel(loader: OtelLoader): OtelLike | null {
  try {
    return loader();
  } catch {
    return null;
  }
}

/** A span whose every method is callable and does nothing. */
function noopSpan(): Span {
  return {
    setStatus: () => undefined,
    recordException: () => undefined,
    setAttribute: () => undefined,
    setAttributes: () => undefined,
    addEvent: () => undefined,
    updateName: () => undefined,
    end: () => undefined,
    isRecording: () => false,
    spanContext: () => ({}) as never,
  } as unknown as Span;
}

/**
 * Run `fn` on the no-op path: no tracer, but a fully callable span.
 *
 * Transparent in both directions: a sync `fn` returns sync, and a throwing
 * `fn` has its error rethrown. `span.end()` runs exactly once.
 */
function withNoopSpan<T>(
  _name: string,
  _attributes: Record<string, string | number | boolean>,
  fn: (span: Span) => Promise<T> | T,
): Promise<T> | T {
  const span = noopSpan();
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    span.end();
  };
  let result: Promise<T> | T;
  try {
    result = fn(span);
  } catch (err) {
    end();
    throw err;
  }
  if (result && typeof (result as Promise<T>).then === "function") {
    return (result as Promise<T>).then(
      (value) => {
        end();
        return value;
      },
      (err: unknown) => {
        end();
        throw err;
      },
    );
  }
  end();
  return result;
}

/**
 * Wrap `fn` in a span.
 *
 * Returns `fn`'s own value (a sync `fn` returns sync) and rethrows `fn`'s own
 * error. Any failure in the tracing machinery degrades to the no-op path.
 */
export function withSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean>,
  fn: (span: Span) => Promise<T> | T,
): Promise<T> | T {
  const otel = resolveOtel() ?? safeOtel(defaultOtelLoader);
  if (!otel) {
    return withNoopSpan(name, attributes, fn);
  }

  let span: Span;
  try {
    const t = otel.trace.getTracer("piclaw", "1.0.0");
    span = t.startSpan(name, { attributes });
  } catch {
    return withNoopSpan(name, attributes, fn);
  }

  const run = async (): Promise<T> => {
    try {
      const result = await fn(span);
      try {
        span.setStatus({ code: otel.SpanStatusCode.OK });
      } catch {
        /* contained */
      }
      return result;
    } catch (err: unknown) {
      try {
        span.setStatus({ code: otel.SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
        if (err instanceof Error) span.recordException(err);
      } catch {
        /* contained */
      }
      throw err;
    } finally {
      try {
        span.end();
      } catch {
        /* contained */
      }
    }
  };

  try {
    const activated = otel.context.with(otel.trace.setSpan(otel.context.active(), span), run);
    return activated;
  } catch {
    // The context machinery threw before `run` could start. Run anyway; `run`
    // owns `span.end()`, so the span is still ended exactly once.
    return run();
  }
}

/**
 * The OTel status codes, re-exported so callers that read them off the shim
 * keep working when the optional dependency is absent.
 */
export const SpanStatusCode = { OK: 1, ERROR: 2 } as const;