#!/usr/bin/env node
import { existsSync, mkdirSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { type ExtensionAPI, getAgentDir, type BeforeProviderRequestEvent, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createLogger } from "./utils/logger.js";
import { homedir } from "node:os";

const AGENT_DIR = getAgentDir();
const CONFIG_DIR_NAME = dirname(AGENT_DIR).split(/[/\\]/).pop() ?? ".pi";

/**
 * Context Logger Extension
 *
 * Logs LLM context (system prompt, messages, tools) before each provider request.
 * Configure via flag: --contextLogFile <path>
 *
 * Output format: JSON lines (one JSON object per request)
 */

const log = createLogger('context-logger');

// User-config data belongs under the user's config directory, not whatever cwd
// the CLI happens to run in (finding N-93: the default was derived from the home
// directory's NAME, which put the log inside the working tree).
const DEFAULT_LOG_PATH = join(homedir(), CONFIG_DIR_NAME, "context", "context.log");

/**
 * Redact PII from an object before logging.
 * Replaces common PII patterns (emails, phone numbers, SSNs, tokens) with [REDACTED].
 */
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
const SSN_RE = /\b\d{3}[-.]?\d{2}[-.]?\d{4}\b/g
const PHONE_RE = /\b\d{10,}\b/g
const SECRET_RE = /(?:api[_-]?key|token|secret|password|passwd)\s*[:=]\s*(?:['"`][^'"`]{8,}['"`]|\S{8,})/gi

function redactString(value: string): string {
  return value
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(SSN_RE, '[REDACTED_SSN]')
    .replace(PHONE_RE, '[REDACTED_PHONE]')
    .replace(SECRET_RE, '[REDACTED_SECRET]')
}

function isPiiKey(key: string): boolean {
  const lowerKey = key.toLowerCase()
  return (
    lowerKey.includes('password') ||
    lowerKey.includes('secret') ||
    lowerKey.includes('token') ||
    lowerKey.includes('apikey') ||
    lowerKey.includes('api_key')
  )
}

function redactObject(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(obj)) {
    result[key] = isPiiKey(key) ? '[REDACTED]' : redactPII(value)
  }
  return result
}

function redactPII(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj
  if (typeof obj === 'string') return redactString(obj)
  if (Array.isArray(obj)) return obj.map(redactPII)
  if (typeof obj === 'object') return redactObject(obj as Record<string, unknown>)
  return obj
}

/** Resolve the effective log file path from flags or default. */
function resolveLogFile(pi: ExtensionAPI): string {
  const logFile = pi.getFlag("contextLogFile") as string | undefined;
  return logFile ?? DEFAULT_LOG_PATH;
}

/** True when logging is explicitly disabled via empty/"false" flag. */
function isLogFileDisabled(logFile: string): boolean {
  return !logFile || logFile === "false" || logFile === "";
}

/** Ensure the log directory exists. */
function ensureLogDir(logFile: string): void {
  const logDir = dirname(logFile);
  // eslint-disable-next-line node/no-sync -- sync fs used for log dir creation at startup
  if (!existsSync(logDir)) {
    // eslint-disable-next-line node/no-sync -- sync fs used for log dir creation at startup
    mkdirSync(logDir, { recursive: true });
  }
}

/** Extract the payload object from a provider request event. */
function extractPayload(event: Record<string, unknown> | undefined): Record<string, unknown> {
  return (event?.[ "payload" ] ?? {}) as Record<string, unknown>;
}

/** Build the log entry JSON string from the payload. */
function buildLogEntry(payload: Record<string, unknown>): string {
  const context = payload["context"] ?? payload;
  const entry = {
    timestamp: new Date().toISOString(),
    model: payload["model"],
    context: redactPII(context),
    options: redactPII(payload["options"]),
  };
  return JSON.stringify(entry) + "\n";
}

/** Write the log entry to the file with restricted permissions. */
async function writeLogEntry(logFile: string, entry: string): Promise<void> {
  await appendFile(logFile, entry, { mode: 0o600 });
}

function prepareLogFile(logFile: string): void {
  ensureLogDir(logFile);
}

function buildEntryFromEvent(event: Record<string, unknown>): string {
  const payload = extractPayload(event);
  return buildLogEntry(payload);
}

async function writeEntrySafely(logFile: string, entry: string): Promise<void> {
  try {
    await writeLogEntry(logFile, entry);
  } catch (err) {
    log.error("Failed to write log:", err);
  }
}

async function processProviderEvent(pi: ExtensionAPI, event: Record<string, unknown>): Promise<void> {
  const logFile = resolveLogFile(pi);
  if (isLogFileDisabled(logFile)) return;

  prepareLogFile(logFile);
  const entry = buildEntryFromEvent(event);
  await writeEntrySafely(logFile, entry);
}

/** Handle a single before_provider_request event. */
async function handleProviderRequest(pi: ExtensionAPI, event: BeforeProviderRequestEvent): Promise<void> {
  await processProviderEvent(pi, event as unknown as Record<string, unknown>);
}

function registerContextLogFlags(pi: ExtensionAPI): void {
  pi.registerFlag("contextLogFile", {
    description: "Path to file where LLM context will be logged (default: .piclaw/context/context.log)",
    type: "string",
  });

  pi.registerFlag("contextLogAppend", {
    description: "Append to context log (default: true)",
    type: "boolean",
    default: true,
  });
}

function hookProviderRequest(pi: ExtensionAPI): void {
  pi.on("before_provider_request", async (event: BeforeProviderRequestEvent, _ctx: ExtensionContext) => {
    await handleProviderRequest(pi, event);
  });
}

export default function (pi: ExtensionAPI): void {
  registerContextLogFlags(pi);
  hookProviderRequest(pi);
}