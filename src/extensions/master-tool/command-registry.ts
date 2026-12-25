#!/usr/bin/env node
// eslint-disable max-lines

/**
 * Command Registry
 *
 * Tự động scan thư mục commands/ và load command metadata.
 * Hỗ trợ lazy loading, category organization, command discovery.
 */

import { readdir, stat } from "fs/promises";
import type { Dirent } from "fs";
import { join, extname, basename, dirname } from "path";
import { fileURLToPath } from "url";
import {
  type CommandModule,
  type CommandMetadata,
  type CommandLoader,
  type CommandRegistryEntry,
  type MasterToolOptions,
  DEFAULT_MASTER_TOOL_OPTIONS,
} from "./types/command-module.js";
import { CommandExecutor, type ExecutionContext } from "./command-executor.js";
import { resolveRuntimeModulePath } from "../runtime-module.js";
import { firstDirWith } from "../../utils/asset-path.js";
import { logger } from "../utils/logger.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/** UI row for one command. */
interface CommandListEntry {
  name: string;
  category: string;
  description: string;
  tags: string[];
  experimental: boolean;
}

/** The execution scope handed to the command executor. */
function executionScope(execCtx: ExecutionContext): ExecutionContext {
  return {
    toolCallId: execCtx.toolCallId,
    signal: execCtx.signal,
    onUpdate: execCtx.onUpdate,
    ctx: execCtx.ctx,
    maxOutputSize: execCtx.maxOutputSize
  };
}

/** The examples block of a command's help text. */
function formatExamples(examples: string[]): string[] {
  const lines: string[] = ["\nExamples:"];
  for (const ex of examples) {
    lines.push(`  ${ex}`);
  }
  return lines;
}

/** The tool-result content blocks for one command result. */
function resultContent(result: { stdout?: string; stderr?: string }, isError: boolean): Array<{ type: "text"; text: string }> {
  const content: Array<{ type: "text"; text: string }> = [];
  if (result.stdout !== undefined && result.stdout !== "") content.push({ type: "text", text: result.stdout });
  if (result.stderr !== undefined && result.stderr.trim() !== "") content.push({ type: "text", text: result.stderr });
  if (content.length === 0) content.push({ type: "text", text: isError ? "Error occurred" : "Success" });
  return content;
}

/** The tool-result details block for one command result. */
function resultDetails(commandName: string, result: { code: number; data?: unknown; duration?: number; stderr?: string }, isError: boolean): unknown {
  return {
    command: commandName,
    code: result.code,
    data: result.data,
    duration: result.duration,
    ...(isError && { error: result.stderr })
  };
}

/** One command's UI row. */
function commandListEntry(name: string, category: string, meta: { description: string; tags?: string[]; experimental?: boolean }): CommandListEntry {
  return {
    name,
    category,
    description: meta.description,
    tags: meta.tags ?? [],
    experimental: meta.experimental ?? false
  };
}

/** The optional annotation lines a command's help carries. */
function helpAnnotations(meta: { longDescription?: string; examples?: string[]; dependsOn?: string[]; permissions?: string[]; experimental?: boolean }): string[] {
  const lines: string[] = [];
  if (meta.longDescription !== undefined && meta.longDescription !== "") lines.push(`\n${meta.longDescription}`);
  if (meta.examples !== undefined && meta.examples.length > 0) lines.push(...formatExamples(meta.examples));
  if (meta.dependsOn !== undefined && meta.dependsOn.length > 0) lines.push(`\nDepends on: ${meta.dependsOn.join(', ')}`);
  if (meta.permissions !== undefined && meta.permissions.length > 0) lines.push(`\nPermissions: ${meta.permissions.join(', ')}`);
  if (meta.experimental === true) lines.push("\n⚠️  EXPERIMENTAL - May change or be removed");
  return lines;
}

/**
 * Every directory the master-tool commands can live in, across build layouts.
 *
 * `vp pack` flattens this module into a chunk at the root of `dist/`, so the
 * commands that live at `src/extensions/master-tool/commands/` are emitted at
 * `dist/extensions/master-tool/commands/`, one segment deeper than
 * `join(__dirname, "commands")` computes.
 */
function commandsDirCandidates(): string[] {
  return [
    join(__dirname, "commands"),
    join(__dirname, "master-tool", "commands"),
    join(__dirname, "extensions", "master-tool", "commands"),
  ];
}

/** The commands directory that actually holds command modules. */
function defaultCommandsDir(): string {
  return firstDirWith(commandsDirCandidates(), (entries) => entries.length > 0) ?? commandsDirCandidates()[0] ?? "";
}

/** Metadata for a caller-supplied command, which carries no static analysis. */
function customCommandMetadata(name: string): CommandMetadata {
  return { name, category: "custom", description: "Custom command (no metadata provided)" };
}

/**
 * The registration envelope every command shares.
 *
 * Scanned and caller-supplied commands register the same way, so the shape
 * lives here once rather than being spelled twice (and a third time in
 * `loadCommandMetadata`).
 */
function commandRegistration(
  loader: CommandLoader,
  metadata: CommandMetadata,
): CommandRegistryEntry {
  return {
    loader,
    metadata,
    schema: {},
    lastLoaded: Date.now(),
    loadCount: 0,
    errorCount: 0
  };
}

export class CommandRegistry {
  private executor: CommandExecutor;
  private commandsDir: string;
  private options: MasterToolOptions;
  private customCommands?: Map<string, CommandLoader>;
  private loadedCommandFiles: Map<string, { path: string; metadata: CommandMetadata }> = new Map();
  private isInitialized = false;
  private initPromise: Promise<void> | null = null;

  constructor(
    options: MasterToolOptions = {},
    customCommands?: Map<string, CommandLoader> // Pre-registered custom commands
  ) {
    this.options = { ...DEFAULT_MASTER_TOOL_OPTIONS, ...options };
    this.customCommands = customCommands ?? new Map<string, CommandLoader>();
    this.executor = new CommandExecutor(this.options);
    this.commandsDir = this.options.commandsDir ?? defaultCommandsDir();
  }

  /**
   * Initialize registry - scan commands directory
   */
  private async initializeOnce(): Promise<void> {
    try {
      await this.scanCommands();
      if (this.customCommands !== undefined) {
        for (const [name, loader] of this.customCommands.entries()) {
          this.executor.register(commandRegistration(loader, customCommandMetadata(name)));
        }
      }
      this.isInitialized = true;
      logger.info(`Loaded ${this.executor.listCommands().length} commands`);
    } catch (error) {
      logger.error("[CommandRegistry] Failed to initialize:", error);
      throw error;
    }
  }

  async initialize(): Promise<void> {
    if (this.isInitialized) return;
    if (this.initPromise) return await this.initPromise;
    this.initPromise = this.initializeOnce().catch(err => {
      logger.error("[CommandRegistry] Failed to initialize:", err);
      throw err;
    });
    return await this.initPromise;
  }

  /**
   * Scan commands directory and load metadata (parallelized)
   */
  private async scanCommands(): Promise<void> {
    try {
      const entries = await readdir(this.commandsDir, { withFileTypes: true });
      await Promise.all(
        entries.map(entry => this.processScanEntry(entry).catch(err => {
          logger.error(`[CommandRegistry] Error processing ${entry.name}:`, err);
        }))
      );
    } catch (error) {
      logger.warn(`[CommandRegistry] Could not scan commands directory: ${String(error)}`);
    }
  }

  private async processScanEntry(entry: Dirent): Promise<void> {
    if (entry.isDirectory()) {
      const category = entry.name;
      const categoryDir = join(this.commandsDir, category);
      await this.scanCategory(category, categoryDir);
    } else if (entry.isFile()) {
      await this.processDirectCommandFile(entry);
    }
  }

  private async processDirectCommandFile(entry: Dirent): Promise<void> {
    const ext = extname(entry.name).toLowerCase();
    if (['.ts', '.js', '.mjs'].includes(ext)) {
      const commandName = basename(entry.name, ext);
      const fullPath = join(this.commandsDir, entry.name);
      await this.loadCommandMetadata(commandName, "uncategorized", fullPath);
    }
  }

  /**
   * Scan a category directory
   */
  private async scanCategory(category: string, categoryDir: string): Promise<void> {
    try {
      const files = await readdir(categoryDir);
      for (const file of files) {
        await this.processCategoryFile(category, categoryDir, file);
      }
    } catch (error) {
      logger.warn(`[CommandRegistry] Could not scan category ${category}: ${String(error)}`);
    }
  }

  private async processCategoryFile(category: string, categoryDir: string, file: string): Promise<void> {
    const fullPath = join(categoryDir, file);
    const fileStat = await stat(fullPath);
    if (!fileStat.isFile()) return;
    const ext = extname(file).toLowerCase();
    if (['.ts', '.js', '.mjs'].includes(ext)) {
      const commandName = `${category}.${basename(file, ext)}`;
      await this.loadCommandMetadata(commandName, category, fullPath);
    }
  }

  /**
   * Load command metadata WITHOUT loading the full module
   * Uses static analysis to extract metadata quickly
   */
  private createCommandMetadata(commandName: string, category: string, _filePath: string): CommandMetadata {
    return {
      name: commandName,
      category,
      description: "Loading...",
      examples: [`master_tool({ command: '${commandName}', args: {} })`],
      tags: [category],
      experimental: false
    };
  }

  private createCommandLoader(filePath: string, commandName: string): CommandLoader {
    return async () => {
      const fileUrl = `file://${await resolveRuntimeModulePath(filePath)}`;
        const mod = await import(fileUrl) as unknown as { default?: Record<string, unknown>; metadata?: unknown; schema?: unknown; execute?: unknown };
        const module = (mod.default ?? mod) as unknown as CommandModule;
        if (module.metadata === undefined || module.schema === undefined || module.execute === undefined) {
          throw new Error(`Invalid command module: ${commandName}. Must export metadata, schema, execute`);
        }
        if (!module.metadata.name) module.metadata.name = commandName;
        if (!module.metadata.category) module.metadata.category = commandName.split('.')[0] ?? "custom";
        if (!module.metadata.examples && module.metadata.description) {
          module.metadata.examples = [`master_tool({ command: '${commandName}', args: {...} })`];
        }
        return module;
    };
  }

  private async loadCommandMetadata(
    commandName: string,
    category: string,
    filePath: string
  ): Promise<void> {
    await Promise.resolve();
    try {
      const metadata = this.createCommandMetadata(commandName, category, filePath);
      this.loadedCommandFiles.set(commandName, { path: filePath, metadata });
      this.executor.register(commandRegistration(this.createCommandLoader(filePath, commandName), metadata));
    } catch (error) {
      logger.error(`[CommandRegistry] Failed to load metadata for ${commandName}:`, error);
    }
  }

  /**
   * Ensure registry is initialized
   */
  async ensureInitialized(): Promise<void> {
    if (!this.isInitialized) {
      await this.initialize();
    }
  }

  /**
   * Execute a command
   */
  async execute(
    commandName: string,
    args: unknown,
    execCtx: ExecutionContext
  ): Promise<{
    content: Array<{ type: "text"; text: string }>;
    details: unknown;
    isError: boolean;
  }> {
    await this.ensureInitialized();
    const result = await this.executor.execute(commandName, args as never, executionScope(execCtx));
    // Convert CommandResult to tool result format
    const isError = result.code !== 0;
    return { content: resultContent(result, isError), details: resultDetails(commandName, result, isError), isError };
  }

  /**
   * Get command list for UI
   */
  getCommandList(): CommandListEntry[] {
    const commands: CommandListEntry[] = [];

    for (const [category, names] of this.executor.listCommandsByCategory()) {
      for (const name of names) {
        const meta = this.executor.getMetadata(name);
        if (meta !== undefined) commands.push(commandListEntry(name, category, meta));
      }
    }

    return commands.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Get all registered command names
   */
  listCommands(): string[] {
    return this.executor.listCommands();
  }

  /**
   * Get commands by category
   */
  listCommandsByCategory(): Map<string, string[]> {
    return this.executor.listCommandsByCategory();
  }

  /**
   * Get metadata for a command
   */
  getMetadata(commandName: string): CommandMetadata | undefined {
    return this.executor.getMetadata(commandName);
  }

  /**
   * Get command help text
   */
  getCommandHelp(commandName: string): string | null {
    const meta = this.executor.getMetadata(commandName);
    if (!meta) return null;

    const lines: string[] = this.buildHelpHeader(meta);

    const schemaRaw = this.executor.getSchema(commandName);
    if (schemaRaw && typeof schemaRaw === 'object' && 'properties' in schemaRaw) {
      const schema = schemaRaw as { properties?: Record<string, unknown>; required?: string[] };
      lines.push("\nParameters:");
      lines.push(...this.formatParameters(schema));
    }

    return lines.join("\n");
  }

  private buildHelpHeader(meta: CommandMetadata): string[] {
    return [
      `Command: ${meta.name}`,
      `Category: ${meta.category}`,
      `Description: ${meta.description}`,
      ...helpAnnotations(meta)
    ];
  }

  private formatParameters(schema: { properties?: Record<string, unknown>; required?: string[] }): string[] {
    const props = schema.properties as Record<string, unknown>;
    const required = schema.required ?? [];
    const lines: string[] = [];
    for (const [key, prop] of Object.entries(props)) {
      const req = required.includes(key) ? "(required)" : "(optional)";
      const propObj = prop as Record<string, unknown>;
      const typeVal: string = typeof propObj["type"] === 'string' ? propObj["type"] : propObj["type"] === undefined ? 'any' : JSON.stringify(propObj["type"]);
      const descVal: string = typeof propObj["description"] === 'string' ? propObj["description"] : propObj["description"] !== undefined ? JSON.stringify(propObj["description"]) : '';
      lines.push(`  ${key}: ${typeVal} ${req}${descVal ? ` - ${descVal}` : ""}`);
    }
    return lines;
  }

  /**
   * Import every registered command module so their real metadata
   * (description, promptSnippet, promptGuidelines, ...) is available
   * for list/help/prompt building.
   */
  async loadAllCommandMetadata(): Promise<void> {
    await this.ensureInitialized();
    await this.executor.loadAllModules();
  }

  /**
   * Collect promptSnippet from every command that declares one.
   * Used to build the master_tool promptSnippet dynamically.
   */
  getAggregatePromptSnippets(): string[] {
    const snippets: string[] = [];
    for (const name of this.executor.listCommands()) {
      const meta = this.executor.getMetadata(name);
      const snippet = meta?.promptSnippet;
      if (snippet) {
        snippets.push(`  • ${name}: ${snippet}`);
      }
    }
    return snippets.sort();
  }

  /**
   * Collect promptGuidelines from every command that declares them.
   * Used to build the master_tool promptGuidelines dynamically.
   */
  getAggregatePromptGuidelines(): string[] {
    const guidelines: string[] = [];
    for (const name of this.executor.listCommands()) {
      const meta = this.executor.getMetadata(name);
      const lines = meta?.promptGuidelines;
      if (lines && lines.length > 0) {
        guidelines.push(`# ${name} (${meta.category})`);
        for (const line of lines) {
          guidelines.push(`  ${line}`);
        }
        guidelines.push(""); // blank line separator
      }
    }
    return guidelines;
  }

  /**
   * Build the master_tool.description from the actual registry content.
   */
  buildMasterDescription(commandCount: number): string {
    const categories = this.executor.listCommandsByCategory();
    const catSummary = Array.from(categories.entries())
      .map(([cat, cmds]) => `${cat} (${cmds.length})`)
      .join(", ");
    return `Unified access to ${commandCount} specialized commands across categories: ${catSummary}. ` +
      "Commands are auto-discovered from the commands/ directory. " +
      "Use 'list' to see all available commands.";
  }

  /**
   * Get statistics
   */
  getStats(): unknown {
    return this.executor.getStats();
  }

  /**
   * Clear all caches
   */
  clearCache(): void {
    this.executor.clearCache();
  }

  /**
   * Force re-scan commands directory and reset initialization state.
   * Used by the reload meta-command to pick up new/changed command files.
   */
  async reload(): Promise<void> {
    this.isInitialized = false;
    this.initPromise = null;
    this.loadedCommandFiles.clear();
    this.executor.clearCache();
    await this.initialize();
  }

  /**
   * Get executor for advanced operations
   */
  getExecutor(): CommandExecutor {
    return this.executor;
  }
}

/**
 * Create CommandRegistry with default options
 */
export function createCommandRegistry(
  options: MasterToolOptions = {},
  customCommands?: Map<string, CommandLoader>
): CommandRegistry {
  return new CommandRegistry(options, customCommands);
}
