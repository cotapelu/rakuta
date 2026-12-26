// eslint-disable max-lines
/**
 * The bash_action tool layer: prompt contract, meta commands, result
 * rendering and the built-in actions.
 *
 * Design principle for LLM-friendliness:
 * - One tool: bash_action
 * - Each action is a self-contained mini-tool with a clear name and schema.
 * - No hidden rules (args: {} no longer secretly means help).
 * - Output shape is consistent across all actions.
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

import { BashActionExecutor } from './bash-executor.js';
import type { BashAction, BashResult } from './bash-action-types.js';
import {
  schema as globSchema,
  buildCommand as globBuildCommand,
  render as globRender,
} from './bash-actions/glob-action.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_SERIALIZATION_DEPTH = 4;

function toStringSafe(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

const BASH_TOOL_DESCRIPTION: string = [
  "bash_action - Một tool, năm hành động: run, find, list, stats, help.",
  "Mỗi action nhận args khác nhau. Xem promptGuidelines để biết schema chi tiết.",
  "Dùng khi không có tool khác phù hợp.",
].join(' ');

const BASH_TOOL_SNIPPET: string = [
  '# Bash Action - 5 actions, args MUST be object (not JSON string)',
  "bash_action({ action: 'run', args: { command: 'ls -la' } })",
  "bash_action({ action: 'run', args: { command: 'ls -la', timeoutMs: 5000 } })",
  "bash_action({ action: 'find', args: { pattern: '**/*.ts' } })",
  "bash_action({ action: 'list', args: {} })",
  "bash_action({ action: 'stats', args: {} })",
  "bash_action({ action: 'help', args: { action: 'run' } })",
  '',
  '# SAI (args là string):',
  "bash_action({ action: 'run', args: '{\"command\": \"ls\"}' })   // <-- LỖI: args phải là object",
  '',
  '# ĐÚNG (args là object):',
  "bash_action({ action: 'run', args: { command: 'ls' } })        // <-- ĐÚNG",
  '# CŨNG ĐÚNG (args là string JSON, tự parse):',
  "bash_action({ action: 'run', args: '{\"command\": \"ls\"}' })   // <-- CŨNG ĐÚNG",
].join('\n');

const BASH_TOOL_PROMPT_GUIDELINES: string[] = [
  "LAST RESORT: Execute arbitrary bash. Rate limited 5/min, NO cache, can run ANY command.",
  "",
  "USE bash_action ONLY WHEN NO OTHER TOOL WORKS.",
  "",
  "ACTIONS (mỗi action có schema args riêng):",
  "",
  "1) run - Chạy lệnh bash",
  "   bash_action({ action: 'run', args: { command: 'ls -la', timeoutMs?: 30000 } })",
  "   - command (bắt buộc): lệnh bash cần chạy",
  "   - timeoutMs (tùy chọn): milliseconds, mặc định 30000",
  "   - Rate limit: 5 lần/phút, không cache",
  "",
  "2) find - Tìm file theo glob",
  "   bash_action({ action: 'find', args: { pattern: '**/*.ts', path?: '.' } })",
  "   - pattern (bắt buộc): ví dụ '**/*.ts'",
  "   - path (tùy chọn): thư mục gốc, mặc định '.'",
  "   - Cache 10s, timeout 15s",
  "",
  "3) list - Liệt kê tất cả action",
  "   bash_action({ action: 'list', args: {} })",
  "",
  "4) stats - Xem thống kê sử dụng",
  "   bash_action({ action: 'stats', args: {} })",
  "",
  "5) help - Xem hướng dẫn 1 action",
  "   bash_action({ action: 'help', args: { action: 'run' } })",
  "   - action (bắt buộc): tên action muốn xem help ('run'|'find'|'list'|'stats'|'help')",
  "",
  "QUAN TRỌNG: args: {} KHÔNG ngầm nghĩa là help. Phải gọi rõ ràng action: 'help'.",
  "",
  "QUAN TRỌNG 2: args có thể là object HOÀN string JSON (tự động parse).",
  "",
  "   ĐÚNG (object):",
  "     bash_action({ action: 'run', args: { command: 'ls' } })",
  "",
  "   CŨNG ĐÚNG (string JSON, tự parse):",
  "     bash_action({ action: 'run', args: '{\"command\": \"ls\"}' })",
  "",
  "PREFER THESE INSTEAD (safe, validated, cached):",
  "  - read() / write() / edit() - file operations",
  "  - find() - glob patterns",
  "  - grep() - text search",
  "  - ls() - directory listing",
  "",
  "NEVER run shell commands from untrusted sources."
];

const BASH_TOOL_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['run', 'find', 'list', 'stats', 'help'],
      description: "Action name: 'run', 'find', 'list', 'stats', or 'help'.",
    },
    args: {
      type: 'object',
      description:
        'Action arguments. Can be a JavaScript object OR a JSON string (auto-parsed). Each action has its own fields (see prompt guidelines). Example: { command: "ls -la" } or \'{"command": "ls -la"}\'',
    },
  },
  required: ['action', 'args'],
};

// ---------------------------------------------------------------------------
// Action schemas (each action declares its own args shape)
// ---------------------------------------------------------------------------

type ActionSchemaName = 'run' | 'find' | 'list' | 'stats' | 'help';

const ACTION_SCHEMAS: Record<ActionSchemaName, unknown> = {
  run: Type.Object({
    command: Type.String({ description: 'The bash command to run' }),
    timeoutMs: Type.Optional(
      Type.Number({ description: 'Override timeout in ms (default 30000)', default: 30000 })
    ),
  }),
  find: globSchema,
  list: Type.Object({}),
  stats: Type.Object({}),
  help: Type.Object({
    action: Type.String({
      description: "Name of the action to show help for: 'run', 'find', 'list', 'stats', 'help'",
    }),
  }),
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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
  const schema = action.schema as { properties?: Record<string, unknown> } | undefined;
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
  const stats = executor.getStats() as {
    totalActions: number;
    cacheSize: number;
    cacheHits: number;
    cacheMisses: number;
    cacheHitRate: number;
  };
  const text = [
    `Bash Action Stats`,
    `Actions: ${stats['totalActions']}`,
    `Cache: ${stats['cacheSize']} (hits ${stats['cacheHits']}, miss ${stats['cacheMisses']}, rate ${(stats['cacheHitRate']).toFixed(1)}%)`,
  ].join('\n');
  // Sanitize defensively: stats must survive structuredClone even if metrics grow.
  return { content: [{ type: 'text', text }], details: toSerializable(stats), isError: false };
}

/** The result of the `help` meta command. */
function helpResult(executor: BashActionExecutor, actionName: string): AgentToolResult<unknown> {
  return {
    content: [{ type: 'text', text: executor.getHelp(actionName) }],
    details: { action: actionName },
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
  if (action === 'help') {
    const target = (args as { action?: string }).action;
    if (!target) {
      return bashActionError('help', 'Missing required argument: action');
    }
    return helpResult(executor, target);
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
  const normalized = normalizeArgs(action, args);
  if (!normalized.ok) return normalized.error;

  const executor = ensureExecutor(ctx);
  const metaResult = runMetaCommand(executor, action, normalized.args);
  if (metaResult) return metaResult;
  try {
    const result = await executor.execute(action, normalized.args, signal, onUpdate);
    return bashActionResult(action, result);
  } catch (error: unknown) {
    return bashActionError(action, error);
  }
}

/** Normalize args: accept object or JSON string. Returns ok+args or ok+error. */
function normalizeArgs(
  action: string,
  args: unknown
): { ok: true; args: Record<string, unknown> } | { ok: false; error: AgentToolResult<unknown> } {
  if (args === null || Array.isArray(args)) {
    return {
      ok: false,
      error: bashActionError(
        action,
        `args MUST be an object or a JSON string, not ${typeof args}. Example: bash_action({ action: '${action}', args: { command: 'ls' } })`
      ),
    };
  }
  if (typeof args === 'string') {
    return normalizeStringArgs(action, args);
  }
  return { ok: true, args: args as Record<string, unknown> };
}

/** Normalize a JSON-string args value. */
function normalizeStringArgs(
  action: string,
  args: string
): { ok: true; args: Record<string, unknown> } | { ok: false; error: AgentToolResult<unknown> } {
  try {
    const parsed = JSON.parse(args) as Record<string, unknown>;
    return validateParsedArgs(action, parsed);
  } catch (e) {
    return {
      ok: false,
      error: bashActionError(
        action,
        `args is a string but failed to JSON.parse: ${e instanceof Error ? e.message : String(e)}. Example: bash_action({ action: '${action}', args: { command: 'ls' } })`
      ),
    };
  }
}

/** Validate that a parsed value is a non-null, non-array object. */
function validateParsedArgs(
  action: string,
  parsed: unknown
): { ok: true; args: Record<string, unknown> } | { ok: false; error: AgentToolResult<unknown> } {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      error: bashActionError(
        action,
        `args JSON string must parse to an object, got ${typeof parsed}. Example: bash_action({ action: '${action}', args: { command: 'ls' } })`
      ),
    };
  }
  return { ok: true, args: parsed as Record<string, unknown> };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

interface BashResultDetails {
  cached?: unknown;
  duration?: unknown;
  action?: unknown;
  stderr?: unknown;
  code?: unknown;
  error?: unknown;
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
  const action = getActionName(details);
  if (options.isPartial) return renderPartialText(action);
  if (result.isError) return renderErrorText(action, details);
  return renderSuccessText(result, theme);
}

/** Extract the action name from result details, defaulting to empty string. */
function getActionName(details: BashResultDetails): string {
  return typeof details.action === 'string' ? details.action : '';
}

/** Render a partial (in-progress) result text. */
function renderPartialText(action: string): Text {
  return new Text(`Executing ${action ?? '...'}`);
}

/** Render an error result text. */
function renderErrorText(action: string, details: BashResultDetails): Text {
  return new Text(`❌ ${action || 'Error'}: ${toStringSafe(details.error ?? '')}`);
}

/** Render a successful result text. */
function renderSuccessText(result: AgentToolResult<unknown>, theme: Theme): Text {
  const lines = renderBashHeader(result, theme);
  const first = result.content[0];
  if (first && first.type === 'text' && first.text) lines.push(first.text);
  return new Text(lines.join('\n'));
}

// ---------------------------------------------------------------------------
// Executor singleton
// ---------------------------------------------------------------------------

let actionExecutor: BashActionExecutor | null = null;

export function createBashActionTool(): ToolDefinition {
  return {
    name: 'bash_action',
    label: 'Bash Action',
    description: BASH_TOOL_DESCRIPTION,
    promptSnippet: BASH_TOOL_SNIPPET,
    promptGuidelines: BASH_TOOL_PROMPT_GUIDELINES,
    parameters: BASH_TOOL_PARAMETERS,
    execute: executeBashAction,
    renderResult: renderBashResult,
  };
}

// ---------------------------------------------------------------------------
// BUILTIN ACTIONS
// ---------------------------------------------------------------------------

function registerBuiltinActions(executor: BashActionExecutor): void {
  registerRunAction(executor);
  registerFindAction(executor);
  registerListAction(executor);
  registerStatsAction(executor);
  registerHelpAction(executor);
}

function registerRunAction(executor: BashActionExecutor): void {
  executor.registerAction({
    name: 'run',
    description: '⚠️ DANGEROUS: Execute arbitrary bash command. Rate limited 5/min, timeout 30s.',
    schema: ACTION_SCHEMAS.run,
    buildCommand: (args: unknown) => {
      const a = args as { command?: string };
      return a.command as string;
    },
    options: {
      cache: { ttl: 0 },
      rateLimit: { max: 5, windowMs: 60000 },
      timeout: 30000,
    },
  });
}

function registerFindAction(executor: BashActionExecutor): void {
  executor.registerAction({
    name: 'find',
    description: 'Find files by glob pattern (supports **). Cached 10s, timeout 15s.',
    schema: globSchema,
    buildCommand: globBuildCommand as (args: unknown) => string,
    render: globRender,
    options: { cache: { ttl: 10000 }, timeout: 15000 },
  });
}

function registerListAction(executor: BashActionExecutor): void {
  executor.registerAction({
    name: 'list',
    description: 'List all available bash actions.',
    schema: ACTION_SCHEMAS.list,
    buildCommand: () => '',
    options: {},
  });
}

function registerStatsAction(executor: BashActionExecutor): void {
  executor.registerAction({
    name: 'stats',
    description: 'Show bash action usage statistics.',
    schema: ACTION_SCHEMAS.stats,
    buildCommand: () => '',
    options: {},
  });
}

function registerHelpAction(executor: BashActionExecutor): void {
  executor.registerAction({
    name: 'help',
    description: 'Show help for a specific bash action.',
    schema: ACTION_SCHEMAS.help,
    buildCommand: () => '',
    options: {},
  });
}

// ---------------------------------------------------------------------------
// REGISTRATION
// ---------------------------------------------------------------------------

export function registerBashAction(api: ExtensionAPI): void {
  const tool = createBashActionTool();
  api.registerTool(tool);
}
