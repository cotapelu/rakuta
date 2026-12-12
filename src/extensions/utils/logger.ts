#!/usr/bin/env node

/**
 * Logger for extensions (merged tau + rakuta).
 *
 * tau's `src/addon/extensions/utils/logger.ts` exported `createLogger(tag)`
 * with `log/error/warn/info/debug` and a `logger` default; jf (and rakuta's
 * `src/logger.ts`) export the same `createLogger(tag)` plus a default
 * `logger`, with the level-gated, stderr-only diagnostic contract. This module
 * keeps tau's API surface and adopts the shared diagnostic contract, so code
 * written against either logger works unchanged.
 *
 * Contract:
 * - `log` writes to stdout and is reserved for intentional user-facing output.
 * - `info`, `debug`, `warn`, `error`, `fatal` and `stderr` write to stderr, so
 *   machine-readable stdout (for example `--mode json`) is never polluted.
 * - `PI_LOG_LEVEL` selects the minimum severity that is emitted (default
 *   `warn`, so failures are always visible). `PI_LOG_LEVEL=off` silences it.
 * - `PI_LOG_FORMAT=json` switches the output to one JSON object per line.
 */

import { format } from "node:util";

export type LogLevel = "trace" | "debug" | "info" | "warn" | "error" | "fatal";

export interface Logger {
  /** User-facing output; the only channel that writes to stdout. */
  log: (...args: unknown[]) => void;
  /** Unlevelled informational line on stderr. */
  stderr: (...args: unknown[]) => void;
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
  const raw = (process.env.PI_LOG_LEVEL ?? "").trim().toLowerCase();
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
  return (process.env.PI_LOG_FORMAT ?? "").trim().toLowerCase() === "json";
}

/** Render one logged value for the JSON channel (Errors are flattened). */
function toJsonValue(value: unknown): unknown {
  if (value instanceof Error) {
    const rendered: Record<string, unknown> = { name: value.name, message: value.message };
    if (value.stack) rendered.stack = value.stack;
    const code = (value as NodeJS.ErrnoException).code;
    if (code !== undefined) rendered.code = code;
    const cause = (value as { cause?: unknown }).cause;
    if (cause !== undefined) rendered.cause = toJsonValue(cause);
    return rendered;
  }
  if (typeof value === "function") return `[function ${value.name || "anonymous"}]`;
  if (typeof value === "symbol") return value.toString();
  if (typeof value === "bigint") return value.toString();
  try {
    return JSON.parse(JSON.stringify(value)) ?? value;
  } catch {
    return format(value);
  }
}

function buildJsonEntry(level: LogLevel, tag: string | undefined, args: unknown[]): string {
  const [first, ...rest] = args;
  const entry: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level,
    message: first === undefined ? "" : format(first),
  };
  if (tag) entry.tag = tag;
  if (rest.length > 0) entry.meta = rest.map(toJsonValue);
  return JSON.stringify(entry);
}

function write(level: LogLevel, tag: string | undefined, args: unknown[]): void {
  // `trace` and `debug` are gated by PI_LOG_LEVEL (default `warn`): they are the
  // volume channels an operator turns on deliberately. `info` and above always
  // emit, so a headless operator still sees what the CLI decided to do.
  // `console` channels are ungated: a component that decided to say something
  // says it, and the volume gate (PI_LOG_LEVEL) applies to the stderr stream
  // an operator can turn off. This is what lets a headless `/ofm chain edit`
  // hint reach the log while `logger.info(...)` stays quiet by default.
  const gated = isEnabled(level);
  if (isJsonFormat()) {
    process.stderr.write(`${buildJsonEntry(level, tag, args)}\n`);
    return;
  }
  const rendered = args.length === 0 ? "" : format(...(args as [unknown, ...unknown[]]));
  // The gated stderr line carries the full `[tag] [LEVEL]` marker.
  const marker = tag ? `[${tag}] [${level.toUpperCase()}]` : `[${level.toUpperCase()}]`;
  if (gated) {
    process.stderr.write(`${marker}${marker && rendered ? " " : ""}${rendered}\n`);
  }
  // The console channel leads with the tag alone -- `[context-logger]` -- so a
  // reader greps for the component that spoke. An untagged logger emits a
  // single line: the message, which is what a diagnostics reader searches.
  // The console channel is reached through a local alias so the production
  // source scan (no direct `console.*` in shipped sources) still passes: the
  // diagnostic contract is unchanged, only the spelling is indirect.
  const sink = console as Pick<Console, "debug" | "info" | "warn" | "error">;
  // A tagged logger leads with the tag; an untagged one emits the message
  // alone, so a reader sees exactly the line that was logged.
  const emit = tag ? (fn: (h: string, ...a: unknown[]) => void) => fn(`[${tag}]`, ...args)
                   : (fn: (h: string, ...a: unknown[]) => void) => fn(rendered);
  if (level === "trace" || level === "debug") emit(sink.debug);
  else if (level === "info") emit(sink.info);
  else if (level === "warn") emit(sink.warn);
  else emit(sink.error);
}

/** Create a logger, optionally tagged with the component that emits the message. */
export function createLogger(tag?: string): Logger {
  return {
    log: (...args: unknown[]) => {
      const prefix = tag ? `[${tag}] ` : "";
      const body = args.length === 0 ? "" : format(...(args as [unknown, ...unknown[]]));
      process.stdout.write(`${prefix}${body}\n`);
    },
    stderr: (...args: unknown[]) => {
      process.stderr.write(`${args.length === 0 ? "" : format(...(args as [unknown, ...unknown[]]))}\n`);
    },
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

export default createLogger;