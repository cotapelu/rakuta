#!/usr/bin/env node

/**
 * Logger for extensions (merged tau + rakuta).
 *
 * tau's `src/addon/extensions/utils/logger.ts` exported `createLogger(tag)`
 * with `log/error/warn/info/debug` and a `logger` default; the upstream fork (and rakuta's
 * `src/logger.ts`) export the same `createLogger(tag)` plus a default
 * `logger`, with the level-gated, stderr-only diagnostic contract. This module
 * keeps tau's API surface and adopts the shared diagnostic contract, so code
 * written against either logger works unchanged.
 *
 * Contract:
 * - `log` writes to stdout and is reserved for intentional user-facing output.
 * - `info`, `debug`, `warn`, `error`, `fatal` and `stderr` write to stderr, so
 *   machine-readable stdout (for example `--mode json`) is never polluted.
 *   Cycle 38: this was violated by an ungated `console.*` echo inside the
 *   pretty path (`console.info`/`console.debug` write to STDOUT in Node); the
 *   echo is gone and the CLI contract gate plus `logger.test.ts` pin the
 *   channel split. Vitest cannot catch that class of bug alone: it replaces the
 *   global console, so the stdout spy never fires where plain Node would.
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

/** Render one logged value for the JSON channel (Errors are flattened). */
function renderErrorValue(value: Error): Record<string, unknown> {
  const rendered: Record<string, unknown> = { name: value.name, message: value.message };
  if (value.stack) rendered["stack"] = value.stack;
  const code = (value as NodeJS.ErrnoException)["code"];
  if (code !== undefined) rendered["code"] = code;
  const cause = (value as { cause?: unknown })["cause"];
  if (cause !== undefined) rendered["cause"] = toJsonValue(cause);
  return rendered;
}

function renderPrimitiveValue(value: unknown): unknown {
  if (typeof value === "function") return `[function ${value.name || "anonymous"}]`;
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

function buildJsonEntry(level: LogLevel, tag: string | undefined, args: unknown[]): string {
  const [first, ...rest] = args;
  const entry: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level,
    message: first === undefined ? "" : format(first),
  };
  if (tag) entry["tag"] = tag;
  if (rest.length > 0) entry["meta"] = rest.map(toJsonValue);
  return JSON.stringify(entry);
}

function formatLogMarker(tag: string | undefined, level: LogLevel): string {
  return tag ? `[${tag}] [${level.toUpperCase()}]` : `[${level.toUpperCase()}]`;
}

function formatPrettyLogLine(marker: string, rendered: string): string {
  return `${marker}${marker && rendered ? " " : ""}${rendered}\n`;
}

function writeJsonLogLine(level: LogLevel, tag: string | undefined, args: unknown[]): void {
  process.stderr.write(`${buildJsonEntry(level, tag, args)}\n`);
}

function writePrettyLogLine(
  level: LogLevel,
  tag: string | undefined,
  args: unknown[],
  gated: boolean,
): void {
  const rendered = args.length === 0 ? "" : format(...(args as [unknown, ...unknown[]]));
  const marker = formatLogMarker(tag, level);
  if (gated) {
    process.stderr.write(formatPrettyLogLine(marker, rendered));
  }
}

function write(level: LogLevel, tag: string | undefined, args: unknown[]): void {
  // One channel, one gate: every level goes to STDERR, gated by PI_LOG_LEVEL
  // (default `warn`, so failures are always visible). A message that must
  // ALWAYS reach the user is `warn`/`error` — exactly what the default surfaces.
  //
  // Cycle 38: this function also echoed through `console.debug/info/...`, which
  // in Node writes to STDOUT and polluted `--mode json`; the CLI contract gate
  // caught it (see docs/AGENT_PROFILE.md). Cycle 47: the JSON branch also
  // ignored the gate entirely, so `PI_LOG_LEVEL=off` was not off.
  const gated = isEnabled(level);
  if (!gated) return;
  if (isJsonFormat()) {
    writeJsonLogLine(level, tag, args);
    return;
  }
  writePrettyLogLine(level, tag, args, gated);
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