#!/usr/bin/env node
// eslint-disable max-lines

/**
 * ╔═══════════════════════════════════════════════════════════════════════════╗
 * ║                         MASTER TOOL                                      ║
 * ║              HỆ THỐNG HÀNG TRĂM COMMANDS TRONG 1 TOOL                    ║
 * ╚═══════════════════════════════════════════════════════════════════════════╝
 *
 * Tính năng:
 * - Auto-discover commands từ thư mục commands/
 * - Dynamic import + cache (LRU + TTL)
 * - Validation (TypeBox schema)
 * - Rate limiting (optional)
 * - Audit logging
 * - Security checks (prototype pollution, size limits)
 * - Per-command custom renderer
 * - Category organization
 * - Search & filter
 * - Metrics & monitoring
 * - Stateful command support (optional)
 *
 * USAGE:
 *   master_tool({ command: 'git.status', args: {} })
 *   master_tool({ command: 'dev.test', args: { files: ['src/'] } })
 */

import type {
  ExtensionAPI,
  ExtensionContext,
  ToolDefinition,
  Theme,
  AgentToolResult,
  AgentToolUpdateCallback
} from "@earendil-works/pi-coding-agent";

const KIB = 1024;
const BYTES_PER_MIB = KIB * KIB;
const MAX_OUTPUT_SIZE = BYTES_PER_MIB;
const PREVIEW_EXPANDED = 50;
const PREVIEW_COLLAPSED = 10;
const CMD_PAD_WIDTH = 30;
const CACHE_STATS_DISPLAY_LIMIT = 5;
import { Text } from "@earendil-works/pi-tui";
import { CommandRegistry } from "./command-registry.js";
import { DEFAULT_MASTER_TOOL_OPTIONS, type MasterToolOptions } from "./types/command-module.js";
import type { ExecutionContext } from "./command-executor.js";
import { logger } from "../utils/logger.js";

/** Arguments handed to a command by the meta-tool. */
type CommandArgs = Record<string, unknown>;

/** `details` on a rendered result: the host reads `error`/`command` off it. */
interface ResultDetails {
  command?: string;
  error?: string;
  code?: number;
  duration?: number;
}

/** One entry of `getCommandList()`, as the registry reports it. */
type CommandListEntry = ReturnType<CommandRegistry['getCommandList']>[number];


// ============================================================================
// 1. GLOBAL REGISTRY (singleton per extension instance)
// ============================================================================

let globalRegistry: CommandRegistry | null = null;

function getRegistry(options?: MasterToolOptions): CommandRegistry {
  if (!globalRegistry) {
    globalRegistry = new CommandRegistry(options);
  }
  return globalRegistry;
}

function resetRegistry(): void {
  globalRegistry = null;
}

export { getRegistry, resetRegistry };

// ============================================================================
// Constants (for function length compliance)
// ============================================================================

const MASTER_TOOL_PROMPT_GUIDELINES: string[] = [
  "Master tool provides access to specialized commands with caching, validation, audit.",
  "",
  "STRUCTURE:",
  "  master_tool({",
  "    command: 'category.action',  // e.g., 'git.status', 'dev.test'",
  "    args: { ... }               // command-specific arguments",
  "  })",
  "",
  "AVAILABLE COMMANDS (use 'list' to see all):",
  "",
  "  git (3):",
  "    - git.status        - Show git working tree status (staged/unstaged/untracked)",
  "    - git.diff          - Show diff of working tree or staged changes",
  "    - git.log           - Show commit history with filtering",
  "",
  "  dev (2):",
  "    - dev.test          - Run tests (Vitest/Jest) with coverage, filter, watch",
  "    - dev.build         - Build project (auto-detects build system)",
  "",
  "  system (1):",
  "    - system.info       - Display OS, CPU, memory, Node.js version",
  "",
  "  todo (1):",
  "    - todo.manage       - Manage todos (add, toggle, remove, list) - STATEFUL",
  "",
  "  demo (1):",
  "    - demo.counter      - Stateful counter demo (increment, reset, persist)",
  "",
  "  master_tool (1):",
  "    - master_tool.stats - Command registry statistics (executions, cache, errors)",
  "",
  "DISCOVERY:",
  "  master_tool({ command: 'list', args: {} })                    // All commands grouped by category",
  "  master_tool({ command: 'list.grep', args: { query: 'git' } }) // Search by name/description",
  "  master_tool({ command: 'list.grep', args: { category: 'dev' } }) // Filter by category",
  "  master_tool({ command: 'help', args: { command: 'git.status' } }) // Full help with schema",
  "",
  "EXAMPLES:",
  "  master_tool({ command: 'git.status', args: {} })",
  "  master_tool({ command: 'dev.test', args: { files: ['src/'], coverage: true } })",
  "  master_tool({ command: 'system.info', args: { detailed: true } })",
  "  master_tool({ command: 'todo.manage', args: { action: 'add', content: 'new task' } })",
  "",
  "META-COMMANDS:",
  "  master_tool({ command: 'stats', args: {} })    // Registry stats",
  "  master_tool({ command: 'reload', args: {} })   // Clear cache, rescan commands",
  "",
  "BEST FOR: Composed operations with caching/validation/audit (git, test, build, deploy)",
  "NOT FOR: Raw file ops (use read/find/grep/ls), arbitrary bash (use bash_action)",
  "TIP: Always run master_tool({ command: 'list', args: {} }) first to see what's available"
];

const MASTER_TOOL_PARAMETERS: CommandArgs = {
  type: "object",
  properties: {
    command: {
      type: "string",
      description: "Command name (e.g., 'git.status', 'dev.test'). Use 'list' to see all."
    },
    args: {
      type: "object",
      description: "Command-specific arguments. See command help for details."
    }
  },
  required: ["command", "args"]
};

// ============================================================================
// Extracted functions (for length compliance)
// ============================================================================

function isMetaCommand(command: string): boolean {
  return command === "list" || command === "list.grep" || command === "help" || command === "stats" || command === "reload";
}

async function ensureRegistryInitialized(registry: CommandRegistry): Promise<AgentToolResult<unknown> | null> {
  try {
    await registry.ensureInitialized();
    return null;
  } catch (error) {
    return {
      content: [{ type: "text", text: `❌ Failed to initialize command registry: ${String(error)}` }],
      details: { error: "registry_init_failed" },
      isError: true
    };
  }
}

function validateMasterParams(params: CommandArgs): { command: string; args: CommandArgs } | null {
  if (!params || typeof params !== 'object') return null;
  const command = params["command"];
  const _args = params["args"];
  if (typeof command !== "string" || !command) return null;
  return { command, args: asCommandArgs(_args) };
}

/** Coerce an unvalidated `args` payload into the shape a command accepts. */
function asCommandArgs(value: unknown): CommandArgs {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as CommandArgs) : {};
}

function buildExecuteOptions(_args: CommandArgs, signal: AbortSignal | undefined, _onUpdate: AgentToolUpdateCallback<unknown> | undefined, ctx: ExtensionContext, options: MasterToolOptions): ExecutionContext {
  const result: ExecutionContext = {
    toolCallId: '',
    signal,
    onUpdate: _onUpdate,
    ctx,
    maxOutputSize: options.maxOutputSize ?? MAX_OUTPUT_SIZE
  };
  void result.toolCallId;
  return result;
}

async function executeRegularCommand(
  _toolCallId: string,
  command: string,
  args: CommandArgs,
  signal: AbortSignal | undefined,
  _onUpdate: AgentToolUpdateCallback<unknown> | undefined,
  ctx: ExtensionContext,
  registry: CommandRegistry,
  options: MasterToolOptions
): Promise<AgentToolResult<unknown>> {
  const result = await registry.execute(command, args, buildExecuteOptions(args, signal, _onUpdate, ctx, options));
  return {
    content: result.content,
    details: result.details,
    isError: result.isError
  };
}

function buildMissingCommandResult(): AgentToolResult<unknown> {
  return {
    content: [{ type: 'text' as const, text: 'No command specified. Use: master_tool({ command: "<name>", args: {...} })' }],
    isError: true,
    details: {},
  };
}

async function executeMaster(
  toolCallId: string,
  params: CommandArgs,
  signal: AbortSignal | undefined,
  _onUpdate: AgentToolUpdateCallback<unknown> | undefined,
  ctx: ExtensionContext,
  registry: CommandRegistry,
  options: MasterToolOptions
): Promise<AgentToolResult<unknown>> {
  const initResult = await ensureRegistryInitialized(registry);
  if (initResult) return initResult;

  const validation = validateMasterParams(params);
  if (!validation) return buildMissingCommandResult();

  const { command, args } = validation;
  if (isMetaCommand(command)) return handleMetaCommand(command, args, ctx);
  return await executeRegularCommand(toolCallId, command, args, signal, _onUpdate, ctx, registry, options);
}

function renderMasterResultPartial(theme: Theme, command: string): Text {
  return new Text(theme.fg("warning", `⏳ Executing ${command}...`));
}

function renderMasterResultError(theme: Theme, command: string, details: ResultDetails): Text {
  const lines = [
    theme.fg("error", `❌ ${command} failed`),
    details.error ? theme.fg("muted", details.error) : ""
  ].filter(Boolean);
  return new Text(lines.join("\n"));
}

function formatStdoutPreview(stdoutText: string, maxPreview: number, theme: Theme): string {
  const linesArr = stdoutText.split('\n');
  if (linesArr.length > maxPreview) {
    const preview = linesArr.slice(0, maxPreview).join('\n');
    return `${preview}\n${theme.fg("dim", `... and ${linesArr.length - maxPreview} more lines`)}`;
  }
  return theme.fg("text", stdoutText);
}

function buildCommandStatusLine(theme: Theme, command: string, details: ResultDetails): string | undefined {
  if (details.code === undefined) return undefined;
  const status = details.code === 0 ? "success" : "warning";
  return theme.fg(status, `✓ ${command} completed (exit ${details.code})`);
}

function buildDurationLine(theme: Theme, details: ResultDetails): string | undefined {
  if (details.duration === undefined) return undefined;
  return theme.fg("dim", `Duration: ${details.duration}ms`);
}

function extractStdoutText(result: AgentToolResult<unknown>): string {
  return result.content
    .filter((c) => c.type === "text")
    .map((c) => (c.type === "text" ? c.text : ""))
    .filter((text): text is string => typeof text === "string")
    .join("\n")
    .trim();
}

function addStdoutPreview(lines: string[], stdoutText: string, expanded: boolean, theme: Theme): void {
  if (!stdoutText) return;
  const maxPreview = expanded ? PREVIEW_EXPANDED : PREVIEW_COLLAPSED;
  lines.push(formatStdoutPreview(stdoutText, maxPreview, theme));
}

function renderMasterResultSuccess(theme: Theme, command: string, details: ResultDetails, result: AgentToolResult<unknown>, expanded: boolean): Text {
  const lines: string[] = [];

  const statusLine = buildCommandStatusLine(theme, command, details);
  if (statusLine) lines.push(statusLine);

  const durationLine = buildDurationLine(theme, details);
  if (durationLine) lines.push(durationLine);

  const stdoutText = extractStdoutText(result);
  addStdoutPreview(lines, stdoutText, expanded, theme);

  return new Text(lines.join("\n"));
}

function renderMasterResult(
  result: AgentToolResult<unknown>,
  options: { expanded: boolean; isPartial: boolean },
  theme: Theme,
  _context?: unknown
): Text {
  const details = (result.details || {}) as ResultDetails;
  const isError = result.isError;
  const command = details.command || "unknown";

  if (options.isPartial) {
    return renderMasterResultPartial(theme, command);
  }

  if (isError) {
    return renderMasterResultError(theme, command, details);
  }

  return renderMasterResultSuccess(theme, command, details, result, options.expanded);
}

function renderMasterCall(args: unknown, theme: Theme): Text {
  const params = asCommandArgs(args);
  const command = typeof params["command"] === "string" && params["command"] ? params["command"] : "master_tool";
  const commandPart = theme.fg("accent", command);
  const callArgs = asCommandArgs(params["args"]);
  const argCount = Object.keys(callArgs).length;
  const argsPreview = argCount > 0 ? theme.fg("dim", `(${argCount} args)`) : "";

  return new Text(
    `${theme.fg("toolTitle", theme.bold("master_tool"))} ${commandPart} ${argsPreview}`,
    0,
    0
  );
}

// ============================================================================
// 2. TOOL DEFINITION
// ============================================================================

function buildMasterToolExecute(registry: CommandRegistry, options: MasterToolOptions): ToolDefinition['execute'] {
  return (toolCallId: string, params: unknown, signal: AbortSignal | undefined, _onUpdate: AgentToolUpdateCallback<unknown> | undefined, ctx: ExtensionContext) =>
    executeMaster(toolCallId, asCommandArgs(params), signal, _onUpdate, ctx, registry, options);
}

function buildMasterToolDefinition(registry: CommandRegistry, options: MasterToolOptions): ToolDefinition {
  return {
    name: "master_tool",
    label: "Master Tool",
    description:
      "Unified access to hundreds of specialized commands. " +
      "Commands are auto-discovered from the commands/ directory. " +
      "Supports git operations, dev workflows, system info, and more. " +
      "Use 'list' command to see all available.",
    promptSnippet: "master_tool({ command: '<name>', args: {...} })",
    promptGuidelines: MASTER_TOOL_PROMPT_GUIDELINES,
    parameters: MASTER_TOOL_PARAMETERS,
    execute: buildMasterToolExecute(registry, options),
    renderCall: renderMasterCall,
    renderResult: renderMasterResult
  };
}

export function createMasterTool(options: MasterToolOptions = {}): ToolDefinition {
  const registry = getRegistry(options);
  return buildMasterToolDefinition(registry, options);
}

// ============================================================================
// 3. META-COMMAND HANDLERS
// ============================================================================
function handleListCommand(registry: CommandRegistry, _args: CommandArgs): AgentToolResult<unknown> {
  const commands = registry.getCommandList();
  const categories = registry.getExecutor().listCommandsByCategory();
  const output = `📋 Available Commands (${commands.length} total)

` +
    Array.from(categories.entries()).map(([category, cmds]) =>
      `${category} (${cmds.length}):
` +
      cmds.map(cmd => {
        const cmdInfo = commands.find(c => c.name === cmd);
        return `  • ${cmd.padEnd(CMD_PAD_WIDTH)} ${cmdInfo?.description || "No description"}`;
      }).join("\n") + "\n"
    ).join("\n") +
    "Usage: master_tool({ command: 'category.action', args: {...} })\n" +
    "Help: master_tool({ command: 'help', args: { command: 'name' } })";
  return { content: [{ type: "text", text: output }], details: { commands, categories: Object.fromEntries(categories) }, isError: false };
}

function matchQuery(cmd: CommandListEntry, query: string): boolean {
  const q = query.toLowerCase();
  return cmd.name.toLowerCase().includes(q) || cmd.description.toLowerCase().includes(q);
}

function buildGrepOutput(filtered: CommandListEntry[], query?: string, category?: string): string {
  let output = `🔍 Found ${filtered.length} commands`;
  if (query) output += ` matching "${query}"`;
  if (category) output += ` in category "${category}"`;
  output += ":\n\n";
  for (const cmd of filtered) {
    output += `  • ${cmd.name}\n    ${cmd.description}\n\n`;
  }
  return output;
}

function handleGrepCommand(registry: CommandRegistry, args: CommandArgs): AgentToolResult<unknown> {
  const query = typeof args["query"] === "string" ? args["query"] : undefined;
  const category = typeof args["category"] === "string" ? args["category"] : undefined;
  const commands = registry.getCommandList();
  const filtered = commands.filter(cmd => {
    const matchesQuery = query ? matchQuery(cmd, query) : true;
    const matchesCategory = category ? cmd.category === category : true;
    return matchesQuery && matchesCategory;
  });
  const output = buildGrepOutput(filtered, query, category);
  return {
    content: [{ type: "text", text: output }],
    details: { query, category, count: filtered.length, commands: filtered },
    isError: false
  };
}
function handleHelpCommand(registry: CommandRegistry, args: CommandArgs): AgentToolResult<unknown> {
  const command = typeof args["command"] === "string" ? args["command"] : "";
  if (!command) return { content: [{ type: "text", text: "❌ Missing command parameter. Usage: master_tool({ command: 'help', args: { command: 'name' } })" }], details: { error: "missing_command" }, isError: true };
  const helpText = registry.getCommandHelp(command);
  if (!helpText) return { content: [{ type: "text", text: `❌ Command not found: ${command}` }], details: { error: "command_not_found" }, isError: true };
  return { content: [{ type: "text", text: helpText }], details: { command }, isError: false };
}

interface CacheStatsShape {
  size: number;
  entries: Array<{ name: string; loadCount: number; ageMs: number }>;
}

interface MasterToolStatsShape {
  registeredCommands: number;
  totalExecutions: number;
  successRate: number;
  cacheStats: CacheStatsShape;
  recentErrors: Array<{ command: string; error: string; count: number }>;
}

function handleStatsCommand(registry: CommandRegistry): AgentToolResult<unknown> {
  const stats = registry.getStats() as MasterToolStatsShape;
  const cacheStats = stats.cacheStats;
  const lines = [`📊 Master Tool Statistics`, ``, `Registered commands: ${stats.registeredCommands}`, `Total executions: ${stats.totalExecutions}`, `Success rate: ${stats.successRate}%`, ``, `Cache:`, `  Size: ${cacheStats.size} entries`, `  Entries:`];
  for (const e of cacheStats.entries.slice(0, CACHE_STATS_DISPLAY_LIMIT)) lines.push(`    - ${e.name} (hits: ${e.loadCount}, age: ${Math.round(e.ageMs/1000)}s)`);
  if (stats.recentErrors.length > 0) {
    lines.push(`⚠️  Recent Errors:`);
    for (const err of stats.recentErrors.slice(0, CACHE_STATS_DISPLAY_LIMIT)) lines.push(`  • ${err.command}: ${err.error} (${err.count}x)`);
  }
  return { content: [{ type: "text", text: lines.join("\n") }], details: stats, isError: false };
}

function handleReloadCommand(registry: CommandRegistry): AgentToolResult<unknown> {
  registry.clearCache();
  // Re-scan commands. The reload is intentionally fire-and-forget here: the
  // user-facing result below is already correct, and a failure to rescan only
  // means the old cache survives. Swallow the rejection so it cannot surface as
  // an unhandled rejection and take the host down.
  void registry.ensureInitialized()
    .then(() => {
      logger.info("Commands reloaded");
    })
    .catch((err) => {
      logger.warn(`Command reload failed: ${err instanceof Error ? err.message : String(err)}`);
    });

  return {
    content: [{ type: "text", text: "✅ Command cache cleared. New commands will be loaded on next execution." }],
    details: { reloaded: true },
    isError: false
  };
}

function handleMetaCommand(command: string, args: CommandArgs, _ctx: ExtensionContext): AgentToolResult<unknown> {
  const registry = getRegistry();
  switch (command) {
    case 'list': return handleListCommand(registry, args);
    case 'list.grep': return handleGrepCommand(registry, args);
    case 'help': return handleHelpCommand(registry, args);
    case 'stats': return handleStatsCommand(registry);
    case 'reload': return handleReloadCommand(registry);
    default: return { content: [{ type: 'text', text: `❌ Unknown meta-command: ${command}. Use 'list', 'help', 'stats', 'reload'` }], details: { error: 'unknown_meta_command' }, isError: true };
  }
}

// ============================================================================
// 4. REGISTRATION
// ============================================================================

export function registerMasterTool(api: ExtensionAPI, customOptions?: MasterToolOptions): void {
  const options = { ...DEFAULT_MASTER_TOOL_OPTIONS, ...customOptions };
  const tool = createMasterTool(options);
  api.registerTool(tool);
}

// ============================================================================
// 5. EXPORT FOR COMMAND MODULES
// ============================================================================

// Re-export commonly used types for command developers
export type {
  CommandModule,
  CommandMetadata,
  CommandResult,
  CommandLoader,
  MasterToolOptions
} from "./types/command-module.js";

// Export createCommandRegistry for external use (if needed)
export { createCommandRegistry } from "./command-registry.js";

// Export utilities
export { CommandCache } from "./utils/command-cache.js";
export { CommandValidator, getValidator } from "./utils/command-validator.js";

export default {
  registerMasterTool,
  createMasterTool,
  getRegistry: (): typeof globalRegistry => globalRegistry
};
