#!/usr/bin/env node
/**
 * Audit the LLM-facing contract of every capability.
 *
 * The prompt guidelines and descriptions are the ONLY instruction the model has.
 * Two failure classes are checked mechanically, because both produce a broken
 * tool call at runtime:
 *
 *   1. A guideline names a `capability: '<id>'` that is not registered — the
 *      model copies the example and the router rejects it.
 *   2. An example `params: { ... }` does not satisfy that capability's own
 *      inputSchema — a missing required field, an unknown property (manifests
 *      declare `additionalProperties: false`, so the router REJECTS it), or a
 *      value outside a declared enum.
 *
 * Usage: npx tsx scripts/audit-capability-contracts.ts   (exit 1 on any finding)
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const PLUGIN_ROOT = 'src/extensions/capability-system/plugins';

interface Schema {
  type?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean;
  enum?: unknown[];
}

interface Capability {
  id: string;
  pluginId: string;
  name?: string;
  description?: string;
  promptGuidelines?: string[];
  inputSchema?: Schema;
}

/** Read every capability from the six plugin manifests. */
function loadCapabilities(): Capability[] {
  const out: Capability[] = [];
  for (const plugin of readdirSync(PLUGIN_ROOT)) {
    const manifestPath = join(PLUGIN_ROOT, plugin, 'manifest.json');
    let manifest: { id: string; capabilities?: Array<Record<string, unknown>> };
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch {
      continue;
    }
    for (const cap of manifest.capabilities ?? []) {
      const localId = String(cap.id);
      out.push({
        // The router registers a capability under `<pluginId>.<capabilityId>`,
        // which is the id the guidelines must use.
        id: `${manifest.id}.${localId}`,
        pluginId: manifest.id,
        name: cap.name as string | undefined,
        description: cap.description as string | undefined,
        promptGuidelines: (cap.promptGuidelines as string[]) ?? [],
        inputSchema: cap.inputSchema as Schema | undefined,
      });
    }
  }
  return out;
}

/** `{ capability: 'x.y', params: { ... } }` occurrences inside a text. */
const EXAMPLE_RE = /\{\s*capability:\s*['"]([^'"]+)['"]\s*(?:,\s*params:\s*(\{[\s\S]*?\})\s*)?\}/g;

/** Extract the params object of an example, or null when it has none. */
function extractParams(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    // The examples are JS object literals with single quotes — normalise them.
    const normalized = raw.replace(/'/g, '"').replace(/(\{|,)\s*([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":');
    return JSON.parse(normalized) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Check one example's params against the capability's own schema. */
function findSchemaViolations(cap: Capability, params: Record<string, unknown>): string[] {
  const schema = cap.inputSchema;
  if (!schema?.properties) return ['the capability declares no inputSchema'];
  const problems: string[] = [];
  const declared = Object.keys(schema.properties);
  for (const required of schema.required ?? []) {
    if (!(required in params)) problems.push(`missing required "${required}"`);
  }
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(params)) {
      if (!declared.includes(key)) problems.push(`unknown property "${key}" (additionalProperties: false)`);
    }
  }
  for (const [key, value] of Object.entries(params)) {
    const spec = schema.properties[key];
    if (!spec?.enum) continue;
    if (!spec.enum.includes(value)) {
      problems.push(`"${key}" value ${JSON.stringify(value)} is outside enum [${spec.enum.join('|')}]`);
    }
  }
  return problems;
}

const capabilities = loadCapabilities();
const byId = new Map(capabilities.map((c) => [c.id, c]));
/** The bare capability id is accepted as an alias by the router's lookup. */
const bySuffix = new Map(capabilities.map((c) => [c.id.split('.').slice(1).join('.'), c]));

/** Resolve an example's capability reference to a registered capability. */
function resolve(reference: string): { cap?: Capability; exact: boolean } {
  const exact = byId.get(reference);
  if (exact) return { cap: exact, exact: true };
  const suffixed = bySuffix.get(reference);
  if (suffixed) return { cap: suffixed, exact: false };
  return { exact: false };
}

const findings: string[] = [];

for (const cap of capabilities) {
  const texts = [
    ...(cap.promptGuidelines ?? []),
    ...(cap.description ? [cap.description] : []),
    ...(cap.name ? [cap.name] : []),
  ];

  for (const text of texts) {
    for (const match of text.matchAll(EXAMPLE_RE)) {
      const reference = match[1];
      const resolved = resolve(reference);
      const qualified = cap.id;

      if (!resolved.cap) {
        findings.push(
          `${qualified}: the example calls capability '${reference}', which is not registered — ` +
          `the model would copy it and the router would reject the call`,
        );
        continue;
      }
      if (!resolved.exact) {
        findings.push(
          `${qualified}: the example calls '${reference}' instead of the registered ` +
          `'${resolved.cap.id}' — an unqualified id works by luck, not by contract`,
        );
      }
      const params = extractParams(match[2]);
      if (params) {
        for (const problem of findSchemaViolations(resolved.cap, params)) {
          findings.push(`${qualified}: example params for '${reference}' — ${problem}`);
        }
      }
    }
  }
}

// A capability whose guidelines exist must advertise its OWN id, otherwise the
// model has no example that reaches it.
for (const cap of capabilities) {
  const guidelines = (cap.promptGuidelines ?? []).join('\n');
  const references = [...guidelines.matchAll(/capability:\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const ownId = cap.id.split('.').slice(1).join('.');
  if (references.length > 0 && !references.some((r) => r === cap.id || r === ownId)) {
    findings.push(`${cap.id}: its guidelines show only ${references.join(', ')} — never its own id`);
  }
}

if (findings.length === 0) {
  process.stdout.write(`✓ ${capabilities.length} capabilities: every example names a registered capability and satisfies its schema\n`);
  process.exit(0);
}

process.stderr.write(`[ERROR] ${findings.length} LLM-contract finding(s):\n`);
for (const finding of findings) process.stderr.write(`  - ${finding}\n`);
process.exit(1);