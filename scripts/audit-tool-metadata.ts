#!/usr/bin/env node
/**
 * Dump the LLM-facing metadata of every tool the CLI registers.
 *
 * The `description` / `promptSnippet` / `promptGuidelines` / parameter
 * `description`s are the ONLY contract the model has with a tool: a wrong word
 * there is a wrong tool call at runtime. This script prints exactly what the
 * model sees, so the audit is done against the real artifact rather than against
 * a grep of the sources.
 *
 * Usage: npx tsx scripts/audit-tool-metadata.ts [--json]
 */
import { registerAllAddon } from '../src/index.js';

interface ToolLike {
  name?: string;
  label?: string;
  description?: string;
  promptSnippet?: string;
  promptGuidelines?: string[];
  parameters?: Record<string, unknown>;
}

/** A capturing ExtensionAPI: every registerTool call is recorded. */
function createCapturingApi(tools: ToolLike[]) {
  return {
    registerTool: (tool: ToolLike) => tools.push(tool),
    registerCommand: () => undefined,
    registerProvider: () => undefined,
    registerVirtualModel: () => undefined,
    on: () => undefined,
    sendMessage: () => undefined,
    log: () => undefined,
    ui: { notify: () => undefined, custom: () => undefined },
  } as never;
}

const asJson = process.argv.includes('--json');

const tools: ToolLike[] = [];
const { extensions } = registerAllAddon(process.cwd());
for (const factory of extensions) {
  try {
    // Factories are sync; the void keeps the "promises must be handled" rule
    // satisfied if one ever returns a promise (a mis-declared factory).
    void factory(createCapturingApi(tools));
  } catch {
    // A factory that needs a live context is skipped here; its tools are still
    // registered at runtime and covered by the artifact-verify gate.
  }
}

const sorted = tools
  .filter((t) => typeof t?.name === 'string')
  .sort((a, b) => String(a.name).localeCompare(String(b.name)));

if (asJson) {
  process.stdout.write(`${JSON.stringify(sorted, null, 2)}\n`);
} else {
  for (const tool of sorted) {
    const params = (tool.parameters ?? {}) as {
      properties?: Record<string, { type?: string; enum?: string[]; description?: string }>;
      required?: string[];
      additionalProperties?: boolean;
    };
    process.stdout.write(`\n=== ${tool.name}${tool.label ? ` (${tool.label})` : ''} ===\n`);
    process.stdout.write(`description: ${tool.description ?? '(NONE)'}\n`);
    process.stdout.write(`promptSnippet: ${tool.promptSnippet ?? '(NONE)'}\n`);
    const guidelines = tool.promptGuidelines ?? [];
    process.stdout.write(`promptGuidelines (${guidelines.length}):\n`);
    for (const line of guidelines) process.stdout.write(`  | ${line}\n`);
    process.stdout.write(`parameters:\n`);
    for (const [key, spec] of Object.entries(params.properties ?? {})) {
      const required = (params.required ?? []).includes(key) ? ' (required)' : '';
      const allowed = spec.enum ? ` enum=[${spec.enum.join('|')}]` : '';
      process.stdout.write(`  - ${key}: ${spec.type ?? '?'}${allowed}${required} — ${spec.description ?? '(NO DESCRIPTION)'}\n`);
    }
    if (params.additionalProperties !== undefined) {
      process.stdout.write(`  additionalProperties: ${params.additionalProperties}\n`);
    }
  }
  process.stdout.write(`\nTOTAL TOOLS: ${sorted.length}\n`);
}