/**
 * Lightweight distributed tracing using OpenTelemetry API.
 *
 * Tracing is enabled when PI_TRACE=1. By default a no-op tracer is used,
 * so production overhead is negligible.
 *
 * Note: This is a no-op implementation. Install @opentelemetry/api to enable actual tracing.
 */

import { createRequire } from 'node:module';

// ESM-safe CJS require for the optional OTel dependency. A bare `require` is
// not defined in an ESM module (this package is "type": "module"), so the
// earlier bare-`require` attempt threw ReferenceError on every call and the
// whole traced path was dead code — silently no-op even with the package
// installed.
const require = createRequire(import.meta.url);

let tracer: any = null;
let trace: any = null;
let context: any = null;
let SpanStatusCode: any = { OK: 0, ERROR: 1 };

/**
 * Overrides how the OTel module is obtained. Defaults to loading the optional
 * `@opentelemetry/api` dependency through an ESM-safe CJS require.
 *
 * Purpose: (1) an embedding host that already wires OpenTelemetry can supply
 * its own tracer module instead of depending on the optional package;
 * (2) tests can inject a fake without relying on module-registry mocking,
 * which does not reach CJS requires (vi.doMock intercepts ESM only).
 *
 * The loader must throw when no tracer is available; `initTracer` treats any
 * throw as "tracing off" and falls back to the no-op span.
 */
export type OtelLoader = () => any;
let otelLoaderOverride: OtelLoader | null = null;

export function setOtelLoader(loader: OtelLoader | null): void {
  otelLoaderOverride = loader;
  // Drop the cached tracer so the next call picks up the new loader.
  tracer = null;
  trace = null;
  context = null;
  SpanStatusCode = { OK: 0, ERROR: 1 };
}

// Initialize tracer lazily on first use
function initTracer(): void {
  if (tracer) return;
  // This package is a Node CLI/SDK. A `window` global means we have been loaded
  // into a DOM host (iframe/worker), where the Node-only OTel SDK must stay off.
  // Resolved through globalThis so it type-checks without a DOM lib.
  if (typeof (globalThis as { window?: unknown }).window !== "undefined") return;
  try {
    const otel = otelLoaderOverride ? otelLoaderOverride() : require("@opentelemetry/api");
    tracer = otel.trace.getTracer("piclaw", "1.0.0");
    trace = otel.trace;
    context = otel.context;
    SpanStatusCode = otel.SpanStatusCode;
  } catch {
    // tracer unavailable (loader threw or optional package not installed) -
    // tracing disabled, capability calls still run through the no-op span.
  }
}

export function getTracer(): any {
  initTracer();
  return tracer;
}

/** The span the no-op path hands a callback: every method tolerates being called. */
const NOOP_SPAN = {
  setStatus: () => {},
  recordException: () => {},
  end: () => {},
};

/** Runs a side-effectful span lifecycle step; never doubles as a failure source. */
function safeSpanCall(step: () => void): void {
  try {
    step();
  } catch {
    // Span bookkeeping (setStatus/recordException/end) belongs to the tracer;
    // a broken exporter must never fail or hang the capability call itself.
  }
}

export function withSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean>,
  fn: (span: any) => Promise<T> | T,
): Promise<T> | T {
  initTracer();
  if (!tracer) {
    // No-op: just run the function without tracing. The stub is a real object,
    // not a bare `{}`, because the callback's contract is a span — a caller that
    // calls `span.setStatus(...)` (which any traced-path code does) would throw
    // on `undefined`. The no-op path must be indistinguishable from the traced
    // one except for the absence of the exporter.
    return fn(NOOP_SPAN as any);
  }

  let span: any;
  try {
    span = tracer.startSpan(name, { attributes });
  } catch {
    // A tracer that refuses to start a span degrades to the no-op path instead
    // of taking the capability call down (containment contract).
    return fn(NOOP_SPAN as any);
  }

  try {
    return context.with(trace.setSpan(context.active(), span), async () => {
      try {
        const result = await fn(span);
        safeSpanCall(() => span.setStatus({ code: SpanStatusCode.OK }));
        return result;
      } catch (err: unknown) {
        safeSpanCall(() => span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) }));
        if (err instanceof Error) safeSpanCall(() => span.recordException(err));
        throw err;
      } finally {
        safeSpanCall(() => span.end());
      }
    });
  } catch {
    // Context propagation machinery failed synchronously; the recorded span is
    // still ended so the exporter does not leak it, and fn runs untraced.
    safeSpanCall(() => span.end());
    return fn(NOOP_SPAN as any);
  }
}

export { SpanStatusCode };