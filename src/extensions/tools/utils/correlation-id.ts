/**
 * Correlation ID propagation for outgoing requests.
 *
 * A correlation ID is what makes a failure diagnosable after the fact: the
 * same ID appears in the request the tool sent, in the metrics/log line for
 * that call, and in the error the caller sees, so the three can be joined
 * without guessing.
 *
 * Two rules encoded here:
 *
 * 1. **Propagate, never overwrite.** If the caller already supplied an
 *    `X-Request-ID` it came from an upstream caller and must be forwarded
 *    unchanged, otherwise the chain breaks and the ID is useless for tracing.
 * 2. **Treat an incoming header as hostile input.** A request ID is
 *    attacker-controlled data that ends up in a header and in log lines, so it
 *    is length- and charset-restricted. Anything else is discarded and a fresh
 *    ID generated rather than being forwarded verbatim — that is what stops
 *    both header injection and log-line injection.
 */

/** The canonical correlation header name. */
export const REQUEST_ID_HEADER = "X-Request-ID";

/** Maximum accepted length for an incoming correlation ID. */
export const MAX_REQUEST_ID_LENGTH = 128;

/** The safe alphabet for an incoming correlation ID. */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]+$/;

/**
 * Validate an externally supplied correlation ID.
 *
 * Returns the ID when it is safe to forward, or `null` when it must be
 * rejected. Rejection covers every shape that could smuggle a header break or
 * a control sequence: too long, empty, non-string, wrong alphabet, or
 * containing newline/carriage-return characters.
 */
export function sanitizeRequestId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length === 0 || raw.length > MAX_REQUEST_ID_LENGTH) return null;
  if (!REQUEST_ID_PATTERN.test(raw)) return null;
  return raw;
}

/** Generate a fresh correlation ID (UUIDv4). */
export function generateRequestId(): string {
  return crypto.randomUUID();
}

/** Case-insensitive lookup of a header value. */
function lookupHeader(
  headers: Record<string, string>,
  name: string,
): string | undefined {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

/**
 * Resolve the correlation ID for an outgoing request.
 *
 * Reuses the caller-supplied ID when it is present and safe; otherwise
 * generates a new one. The two are indistinguishable in the returned headers,
 * which is the point — every outgoing request carries exactly one.
 */
export function resolveRequestId(
  headers: Record<string, string>,
  generate: () => string = generateRequestId,
): string {
  const existing = lookupHeader(headers, REQUEST_ID_HEADER);
  const sanitized = sanitizeRequestId(existing);
  return sanitized ?? generate();
}

/**
 * Headers decorated with the correlation ID, without clobbering a caller
 * value that is already safe to forward.
 */
export function withRequestIdHeader(
  headers: Record<string, string>,
  requestId: string = generateRequestId(),
): Record<string, string> {
  return { ...headers, [REQUEST_ID_HEADER]: requestId };
}

/**
 * The correlation headers for an outgoing request: a resolved ID plus the
 * header entry that carries it.
 */
export function correlationHeaders(
  headers: Record<string, string>,
  generate: () => string = generateRequestId,
): { requestId: string; headers: Record<string, string> } {
  const requestId = resolveRequestId(headers, generate);
  return { requestId, headers: withRequestIdHeader(headers, requestId) };
}