// eslint-disable max-lines
/**
 * The bash_action tool layer: prompt contract, meta commands, result
 * rendering and the built-in actions. Extracted from bash-actions.ts
 * (Cycle 32, P0 God Object burn-down step 2).
 *
 * The executor class stays in bash-actions.ts; this module owns everything
 * a *caller* of the tool sees, and re-exports the entry points so the public
 * API (`registerBashAction`, `createBashActionTool`) is unchanged.
 */

import type {
  ExtensionAPI,
  ToolDefinition,
  Theme,
  AgentToolResult,
  AgentToolUpdateCallback,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { Text } from '@earendil-works/pi-tui';
import { Type } from 'typebox';

const MAX_SERIALIZATION_DEPTH = 4;

function toStringSafe(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value)
}

import { BashActionExecutor } from './bash-executor.js';
import type { BashAction, BashResult } from './bash-action-types.js';

// Prompts and parameters as constants
const BASH_TOOL_PROMPT_GUIDELINES: string[] = [
  "LAST RESORT: Execute arbitrary bash. Rate limited 5/min, NO cache, can run ANY command.",
  "",
  "USE bash_action ONLY WHEN NO OTHER TOOL WORKS:",
  "  - Shell pipes/chains: cmd1 | cmd2 | cmd3",
  "  - Complex sed/awk/jq transforms",
  "  - curl with custom headers/auth/cookies",
  "  - sudo, docker, systemctl, kernel commands",
  "  - Legacy scripts with no alternative",
  "",
  "PREFER THESE INSTEAD (safe, validated, cached):",
  "  - read() / write() / edit() - file operations",
  "  - find() - glob patterns (cached 10s)",
  "  - grep() - text search (regex, context lines)",
  "  - ls() - directory listing",
  "  - subtool_loader({ subtool: 'http' }) - HTTP requests",
  "  - master_tool({ command: 'git.status' }) - git operations",
  "",
  "ACTIONS:",
  "🔹 shell - Execute any bash command",
  "   bash_action({ action: 'shell', args: { command: 'docker logs container | grep ERROR', timeout?: 30000 } })",
  "   Rate limited 5/min. Timeout default 30s.",
  "",
  "🔹 glob - Find files by glob pattern",
  "   bash_action({ action: 'glob', args: { pattern: 'src/**/*.ts', path?: '/project' } })",
  "   Safe, cached 10s, timeout 15s.",
  "   PREFER find() tool instead (better rendering, validation)",
  "",
  "🔹 list - List available actions",
  "   bash_action({ action: 'list', args: {} })",
  "",
  "🔹 stats - Show framework metrics",
  "   bash_action({ action: 'stats', args: {} })",
  "",
  "🔹 help - Help for action",
  "   bash_action({ action: 'shell', args: {} })",
  "",
  "OUTPUT FORMAT:",
  "  Success: { content: [{type:'text', text: stdout}], details: {action, duration, code, cached?}, isError: false }",
  "  Error:   { content: [{type:'text', text: '❌ ...'}], details: {action, error}, isError: true }",
  "",
  "NEVER run shell commands from untrusted sources. Design for rate limit!"
];

const BASH_TOOL_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: {
    action: { type: 'string', description: "Action name: 'shell', 'glob', 'list', 'stats'." },
    args: { type: 'object', description: 'Action arguments.' },
  },
  required: ['action', 'args'],
};

// ============================================================================
// Extracted helpers (for length compliance)
// ============================================================================
function ensureExecutor(ctx: ExtensionContext): BashActionExecutor {
  if (!actionExecutor) {
    actionExecutor = new BashActionExecutor(ctx, { cacheSize: 1000, cacheDefaultTTL: 60000 });
    registerBuiltinActions(actionExecutor);
  }
  return actionExecutor;
}

/**
 * Strip functions (buildCommand, render) and other non-cloneable values so a
 * tool result crossing the worker boundary survives structuredClone.
 * Custom actions may carry arbitrary fields; drop functions defensively.
 */
function toSerializable(value: unknown, depth = 0): unknown {
  if (typeof value === 'function') return undefined;
  if (value === null || typeof value !== 'object') return value;
  if (depth > MAX_SERIALIZATION_DEPTH) return undefined;
  if (Array.isArray(value)) return value.map((v) => toSerializable(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    const cleaned = toSerializable(val, depth + 1);
    if (cleaned !== undefined) out[key] = cleaned;
  }
  return out;
}

/** A clone-safe summary of one action, suitable for tool result `details`. */
export function serializeAction(action: BashAction): Record<string, unknown> {
  const schema = action.schema as { properties?: Record<string, unknown> } | undefined
  const props = schema?.properties ?? {};
  return toSerializable({
    name: action.name,
    description: action.description,
    schema: action.schema,
    options: action.options,
    argNames: Object.keys(props),
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- required nullish fallback intentional
    required: (schema as { required?: string[] }).required ?? [],
  }) as Record<string, unknown>;
}

/** The result of the `list` meta command. */
function listActionsResult(executor: BashActionExecutor): AgentToolResult<unknown> {
  return {
    content: [{ type: 'text', text: executor.getHelp() }],
    details: { actions: executor.listActions().map(serializeAction) },
    isError: false,
  };
}

/** The result of the `stats` meta command. */
function statsResult(executor: BashActionExecutor): AgentToolResult<unknown> {
  const stats = (executor.getStats() as { totalActions: number; cacheSize: number; cacheHits: number; cacheMisses: number; cacheHitRate: number }) || {};
  const text = [
    `Bash Action Stats`,
    `Actions: ${stats['totalActions']}`,
    `Cache: ${stats['cacheSize']} (hits ${stats['cacheHits']}, miss ${stats['cacheMisses']}, rate ${(stats['cacheHitRate']).toFixed(1)}%)`,
  ].join('\n');
  // Sanitize defensively: stats must survive structuredClone even if metrics grow.
  return { content: [{ type: 'text', text }], details: toSerializable(stats), isError: false };
}

/** The result of the help meta command. */
function helpResult(executor: BashActionExecutor, action: string): AgentToolResult<unknown> {
  return {
    content: [{ type: 'text', text: executor.getHelp(action) }],
    details: { action },
    isError: false,
  };
}

function handleBashMetaCommands(
  executor: BashActionExecutor,
  action: string,
  args: Record<string, unknown>
): AgentToolResult<unknown> | null {
  if (action === 'list') return listActionsResult(executor);
  if (action === 'stats') return statsResult(executor);
  if (Object.keys(args).length === 0 && executor.getAction(action)) {
    return helpResult(executor, action);
  }
  return null;
}

/** Assert every tool result crossing the worker boundary is structuredClone-safe. */
function assertCloneSafe(result: AgentToolResult<unknown> | null, label: string): void {
  if (!result) return;
  try {
    structuredClone(result);
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`[ERROR] bash_action ${label} - Tool result not cloneable - ${reason}`);
  }
}

/** The result of a finished bash action. */
function bashActionResult(action: string, result: BashResult): AgentToolResult<unknown> {
  return {
    content: [{ type: 'text', text: result.stdout }],
    details: {
      action,
      duration: result.duration,
      code: result.code,
      cached: result.cached,
      stderr: result.stderr,
    },
    isError: result.code !== 0,
  };
}

/** The result of a failed bash action. */
function bashActionError(action: string, error: unknown): AgentToolResult<unknown> {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: 'text', text: `❌ ${message}` }],
    details: { action, error: message },
    isError: true,
  };
}

/** Run a meta command, asserting its result survives structuredClone. */
function runMetaCommand(
  executor: BashActionExecutor,
  action: string,
  args: Record<string, unknown>
): AgentToolResult<unknown> | null {
  const metaResult = handleBashMetaCommands(executor, action, args);
  if (metaResult) assertCloneSafe(metaResult, `meta:${action}`);
  return metaResult;
}

async function executeBashAction(
  _toolCallId: string,
  params: { action: string; args: Record<string, unknown> },
  signal: AbortSignal | undefined,
  onUpdate: AgentToolUpdateCallback<unknown> | undefined,
  ctx: ExtensionContext
): Promise<AgentToolResult<unknown>> {
  const { action, args } = params;
  const executor = ensureExecutor(ctx);
  const metaResult = runMetaCommand(executor, action, args);
  if (metaResult) return metaResult;
  try {
    const result = await executor.execute(action, args, signal, onUpdate);
    return bashActionResult(action, result);
  } catch (error: unknown) {
    return bashActionError(action, error);
  }
}

/** The header lines of a rendered bash result. */
/** The details a rendered bash result carries. */
interface BashResultDetails {
  cached?: unknown
  duration?: unknown
  action?: unknown
  stderr?: unknown
  code?: unknown
  error?: unknown
}

function renderBashHeader(result: AgentToolResult<unknown>, theme: Theme): string[] {
  const details = (result.details ?? {}) as BashResultDetails;
  const lines: string[] = [];
  if (details.cached) lines.push(theme.fg('dim', '[CACHED]'));
  if (details.duration !== undefined) lines.push(theme.fg('dim', `${toStringSafe(details.duration)}ms`));
  return lines;
}

function renderBashResult(
  result: AgentToolResult<unknown>,
  options: { expanded: boolean; isPartial: boolean },
  theme: Theme,
  _context?: unknown
): Text {
  const details = (result.details ?? {}) as BashResultDetails;
  const action = typeof details.action === 'string' ? details.action : '';
  if (options.isPartial) return new Text(`Executing ${action ?? '...'}`);
  if (result.isError) return new Text(`❌ ${action ?? 'Error'}: ${toStringSafe(details.error ?? '')}`);
  const lines = renderBashHeader(result, theme);
  const first = result.content[0];
  if (first && first.type === 'text' && first.text) lines.push(first.text);
  return new Text(lines.join('\n'));
}

let actionExecutor: BashActionExecutor | null = null;

export function createBashActionTool(): ToolDefinition {
  return {
    name: 'bash_action',
    label: 'Bash Action',
    description:
      "LAST RESORT: Execute arbitrary bash commands and find files. Two actions: shell (rate limited 5/min, NO cache, can run ANY command) + glob (find files by pattern, cached 10s). Also meta-commands: list, stats, help. Use ONLY when no other tool works.",
    promptSnippet: `# Bash Action - Minimal bash executor\nbash_action({ action: 'shell', args: { command: 'ls -la' } })\nbash_action({ action: 'glob', args: { pattern: '**/*.ts' } })`,
    promptGuidelines: BASH_TOOL_PROMPT_GUIDELINES,
    parameters: BASH_TOOL_PARAMETERS,
    execute: executeBashAction,
    renderResult: renderBashResult,
  };
}

// ============================================================================
// BUILTIN ACTIONS
// ============================================================================

// Import glob action
import {
  schema as globSchema,
  buildCommand as globBuildCommand,
  render as globRender,
} from './bash-actions/glob-action.js';

function registerBuiltinActions(executor: BashActionExecutor): void {
  executor.registerAction({
    name: 'shell',
    description: '⚠️ DANGEROUS: Execute arbitrary bash command. Rate limited 5/min, timeout 30s.',
    schema: Type.Object({
      command: Type.String({ description: 'Any bash command' }),
      timeout: Type.Optional(Type.Number({ description: 'Override timeout (ms)' })),
    }),
    buildCommand: (args: unknown) => {
      const a = args as { command?: string };
      return a.command as string;
    },
    options: { cache: { ttl: 0 }, rateLimit: { max: 5, windowMs: 60000 }, timeout: 30000 },
  });
  executor.registerAction({
    name: 'glob',
    description: 'Find files by glob pattern (supports **). Cached 10s, timeout 15s.',
    schema: globSchema,
    buildCommand: globBuildCommand as (args: unknown) => string,
    render: globRender,
    options: { cache: { ttl: 10000 }, timeout: 15000 },
  });
}

// ============================================================================
// REGISTRATION
// ============================================================================

export function registerBashAction(api: ExtensionAPI): void {
  const tool = createBashActionTool();
  api.registerTool(tool);
}