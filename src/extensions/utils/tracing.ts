/**
 * Lightweight distributed tracing using OpenTelemetry API.
 *
 * Tracing is enabled when PI_TRACE=1. By default a no-op tracer is used,
 * so production overhead is negligible.
 *
 * Note: This is a no-op implementation. Install @opentelemetry/api to enable actual tracing.
 */

let tracer: any = null;
let trace: any = null;
let context: any = null;
let SpanStatusCode: any = { OK: 0, ERROR: 1 };

// Initialize tracer lazily on first use
function initTracer(): void {
  if (tracer) return;
  // This package is a Node CLI/SDK. A `window` global means we have been loaded
  // into a DOM host (iframe/worker), where the Node-only OTel SDK must stay off.
  // Resolved through globalThis so it type-checks without a DOM lib.
  if (typeof (globalThis as { window?: unknown }).window !== "undefined") return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const otel = require("@opentelemetry/api");
    tracer = otel.trace.getTracer("piclaw", "1.0.0");
    trace = otel.trace;
    context = otel.context;
    SpanStatusCode = otel.SpanStatusCode;
  } catch {
    // @opentelemetry/api not installed - tracing disabled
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

  const span = tracer.startSpan(name, { attributes });
  return context.with(trace.setSpan(context.active(), span), async () => {
    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err: unknown) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
      if (err instanceof Error) span.recordException(err);
      throw err;
    } finally {
      span.end();
    }
  });
}

export { SpanStatusCode };