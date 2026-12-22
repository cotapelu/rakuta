import { randomUUID } from "node:crypto";
import { format } from "node:util";

/**
 * Shared structured logger.
 *
 * Contract:
 * - Every diagnostic channel writes to **stderr**, so machine-readable stdout
 *   (for example `rakuta --mode json`) is never polluted.
 * - `PI_LOG_LEVEL` selects the minimum severity that is emitted. A level also
 *   enables every more severe level (`PI_LOG_LEVEL=info` shows info, warn,
 *   error and fatal). The default is `warn`, so failures are always visible.
 * - `PI_LOG_LEVEL=off` (or `none`/`silent`) silences the logger completely.
 * - `PI_LOG_FORMAT=json` switches the output to one JSON object per line with
 *   `timestamp`, `level`, `message`, a `runId` correlation field, an optional
 *   `tag` and an optional `meta` array; the default is the human readable
 *   `[LEVEL] message` format.
 * - Every process invocation carries one `runId` (FULL.md §11.2 correlation for
 *   a CLI: no inbound request header exists, so the run id is minted at first
 *   use). `PI_RUN_ID` lets an embedding host inject its own correlation id so
 *   logs stitch into the host's trace.
 */

export type LogLevel = "trace" | "debug" | "info" | "warn" | "error" | "fatal";

export interface Logger {
  trace: (...args: unknown[]) => void;
  debug: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  fatal: (...args: unknown[]) => void;
}

const SEVERITY: Record<LogLevel, number> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  fatal: 60,
};

const DEFAULT_LEVEL: LogLevel = "warn";
const SILENT_LEVELS = new Set(["off", "none", "silent", "disabled"]);

/** Resolve the configured minimum severity, or `null` when logging is disabled. */
function configuredLevel(): LogLevel | null {
  const raw = (process.env["PI_LOG_LEVEL"] ?? "").trim().toLowerCase();
  if (!raw) return DEFAULT_LEVEL;
  if (SILENT_LEVELS.has(raw)) return null;
  return raw in SEVERITY ? (raw as LogLevel) : DEFAULT_LEVEL;
}

function isEnabled(level: LogLevel): boolean {
  const configured = configuredLevel();
  if (!configured) return false;
  return SEVERITY[level] >= SEVERITY[configured];
}

function isJsonFormat(): boolean {
  return (process.env["PI_LOG_FORMAT"] ?? "").trim().toLowerCase() === "json";
}

/**
 * Render one logged value for the JSON channel.
 *
 * `JSON.stringify` cannot serialise an `Error`: `message` and `stack` live on
 * the prototype and are non-enumerable, so an Error becomes `{}` and the
 * structured log — the one an operator greps at 3am — carries no diagnostic
 * information at all. Errors are flattened into their fields instead, and any
 * other value that JSON cannot represent falls back to its string form rather
 * than silently disappearing.
 */
function renderErrorValue(value: Error): Record<string, unknown> {
  const rendered: Record<string, unknown> = {
    name: value.name,
    message: value.message,
  };
  if (value.stack) rendered["stack"] = value.stack;
  const code = (value as NodeJS.ErrnoException)["code"];
  if (code !== undefined) rendered["code"] = code;
  const cause = (value as { cause?: unknown })["cause"];
  if (cause !== undefined) rendered["cause"] = toJsonValue(cause);
  return rendered;
}

function renderPrimitiveValue(value: unknown): unknown {
  if (typeof value === "function") return `[function ${value.name ?? "anonymous"}]`;
  if (typeof value === "symbol") return value.toString();
  if (typeof value === "bigint") return value.toString();
  return value;
}

function stringifyJsonValue(value: unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(value)) ?? value;
  } catch {
    return format(value);
  }
}

function toJsonValue(value: unknown): unknown {
  if (value instanceof Error) return renderErrorValue(value);
  const rendered = renderPrimitiveValue(value);
  if (rendered !== value) return rendered;
  return stringifyJsonValue(value);
}

let cachedRunId: string | null = null;

/**
 * The correlation id of this process invocation.
 *
 * A CLI has no inbound request to inherit a request id from, so one is minted
 * lazily (keeps `--help`/`--version` allocation-free) and then stable for the
 * whole process. A host embedding this package can override it with
 * `PI_RUN_ID` so its own trace and these logs share one id.
 */
export function getRunId(): string {
  if (cachedRunId === null) {
    const injected = (process.env["PI_RUN_ID"] ?? "").trim();
    cachedRunId = injected.length > 0 ? injected : randomUUID();
  }
  return cachedRunId;
}

function buildJsonEntry(level: LogLevel, tag: string | undefined, args: unknown[]): string {
  const [first, ...rest] = args;
  const message = typeof first === "string" || first === undefined ? first : format(first);
  const entry: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level,
    message,
    runId: getRunId(),
  };
  if (tag) entry["tag"] = tag;
  if (rest.length > 0) entry["meta"] = rest.map(toJsonValue);
  return JSON.stringify(entry);
}

function buildPrettyLine(level: LogLevel, tag: string | undefined, args: unknown[]): string {
  const prefix = tag ? `[${tag}] ` : "";
  return `${prefix}[${level.toUpperCase()}] ${format(...args)}\n`;
}

function write(level: LogLevel, tag: string | undefined, args: unknown[]): void {
  if (!isEnabled(level)) return;
  const line = isJsonFormat()
    ? `${buildJsonEntry(level, tag, args)}\n`
    : buildPrettyLine(level, tag, args);
  process.stderr.write(line);
}

/** Create a logger, optionally tagged with the component that emits the message. */
export function createLogger(tag?: string): Logger {
  return {
    trace: (...args: unknown[]) => write("trace", tag, args),
    debug: (...args: unknown[]) => write("debug", tag, args),
    info: (...args: unknown[]) => write("info", tag, args),
    warn: (...args: unknown[]) => write("warn", tag, args),
    error: (...args: unknown[]) => write("error", tag, args),
    fatal: (...args: unknown[]) => write("fatal", tag, args),
  };
}

/** Default, untagged logger instance. */
export const logger = createLogger();
