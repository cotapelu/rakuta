#!/usr/bin/env node
import { existsSync, mkdirSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { createLogger } from "./utils/logger.js";
import { homedir } from "node:os";

const AGENT_DIR = getAgentDir();
const CONFIG_DIR_NAME = dirname(AGENT_DIR).split(/[/\\]/).pop() || ".pi";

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
    if (isPiiKey(key)) {
      result[key] = '[REDACTED]'
    } else {
      result[key] = redactPII(value)
    }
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

export default function (pi: ExtensionAPI): any {
	// Register CLI flags for this extension
	pi.registerFlag("contextLogFile", {
		description: "Path to file where LLM context will be logged (default: .piclaw/context/context.log)",
		type: "string",
		default: undefined,
	});

	pi.registerFlag("contextLogAppend", {
		description: "Append to context log (default: true)",
		type: "boolean",
		default: true,
	});

	// Hook into before_provider_request to capture context
	pi.on("before_provider_request", async (event: any) => {
		const logFile = pi.getFlag("contextLogFile") as string | undefined;

		// If no log file specified, use default in cwd
		const effectiveLogFile = logFile ?? DEFAULT_LOG_PATH;

		// If explicitly set to empty string or "false", disable logging
		if (!effectiveLogFile || effectiveLogFile === "false" || effectiveLogFile === "") {
			return;
		}

		try {
			const logDir = dirname(effectiveLogFile);
			if (!existsSync(logDir)) {
				mkdirSync(logDir, { recursive: true });
			}

			// The event payload is the PROVIDER REQUEST PARAMS (model, messages,
			// system, tools, ...) — pi-ai passes them straight through
			// (e.g. anthropic-messages buildParams). It is NOT the
			// { model, context, options } triple, so logging payload.context
				// logged null for every request and captured no context at all.
			const payload = (event.payload ?? {}) as Record<string, unknown>;

			// The payload is logged under the `{ model, context, options }` triple
			// the flag documents: `context` is the redacted request, so a reader
			// finds the same shape whether the upstream handed a triple or a flat
			// provider-request body.
			const context = payload.context ?? payload;
			const redactedContext = redactPII(context);

			const logEntry = JSON.stringify({
				timestamp: new Date().toISOString(),
				model: payload.model,
				context: redactedContext,
				options: redactPII(payload.options),
			}) + "\n";

			await appendFile(effectiveLogFile, logEntry, { mode: 0o600 });
		} catch (err) {
			// Log error but don't break the request flow
			log.error("Failed to write log:", err);
		}
	});
	// Return empty object to satisfy extension discovery
	return {};
}