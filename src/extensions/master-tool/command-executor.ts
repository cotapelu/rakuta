#!/usr/bin/env node

/**
 * Command Executor - với STATE SUPPORT
 *
 * Router: validate, execute (with state), audit, error handling.
 * Stateful commands: auto-restore, mutex, auto-save.
 */

import {
  type CommandModule,
  type CommandMetadata,
  type CommandResult,
  type CommandRegistryEntry,
  type MasterToolOptions,
  DEFAULT_MASTER_TOOL_OPTIONS,
} from "./types/command-module.js";
import { CommandCache } from "./utils/command-cache.js";
import { getValidator, type CommandValidator } from "./utils/command-validator.js";
// import { Text } from "@earendil-works/pi-tui"; // unused
import { StateManager, type CommandState } from "./state-manager.js";
import { logger } from "../../logger.js";
import type { ExtensionContext, AgentToolUpdateCallback } from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";

const MAX_AUDIT_LOGS = 1000;

/** JSON-object arguments accepted by a command. */
type CommandArgs = Record<string, unknown>;

/** Context passed to command hooks and execute functions. */
type CommandContext = ExtensionContext & { commandState?: CommandState };

export interface ExecutionContext {
  toolCallId: string;
  signal: AbortSignal | undefined;
  onUpdate: AgentToolUpdateCallback<unknown> | undefined;
  ctx: ExtensionContext;
  maxOutputSize: number;
}

export interface AuditLog {
  timestamp: number;
  toolCallId: string;
  command: string;
  userId?: string;
  success: boolean;
  durationMs?: number;
  error?: string;
  argsSize: number;
  outputSize: number;
}

/**
 * Command Executor
 */
export class CommandExecutor {
  private registry: Map<string, CommandRegistryEntry> = new Map();
  private cache: CommandCache;
  private validator: CommandValidator;
  private options: MasterToolOptions;
  private auditLogs: AuditLog[] = [];
  private enableAudit: boolean;
  private stateManager: StateManager;
  private commandStats: Map<string, { count: number; totalDuration: number }> = new Map();

  constructor(options: MasterToolOptions = {}) {
    this.options = { ...DEFAULT_MASTER_TOOL_OPTIONS, ...options };
    this.cache = new CommandCache({
      ttl: this.options.cacheTTL ?? 0,
      maxSize: 200
    });
    this.validator = getValidator({ rateLimitPerMinute: this.options.rateLimitPerMinute ?? 0 });
    this.enableAudit = this.options.enableAudit ?? false;
    this.stateManager = new StateManager();
    this.commandStats = new Map();
  }

  private updateCommandStats(commandName: string, duration: number): void {
    const stats = this.commandStats.get(commandName) ?? { count: 0, totalDuration: 0 };
    stats.count++;
    stats.totalDuration += duration;
    this.commandStats.set(commandName, stats);
  }

  /**
   * Register a command module (from dynamic import)
   */
  register(entry: CommandRegistryEntry): void {
    const name = entry.metadata.name;

    // Check exclude
    if (this.options.excludeCommands?.includes(name)) {
      return;
    }
    if (this.options.excludeCategories?.includes(entry.metadata.category)) {
      return;
    }

    this.registry.set(name, entry);
  }

  /**
   * Unregister a command
   */
  unregister(name: string): boolean {
    return this.registry.delete(name);
  }

  /**
   * Get all registered command names
   */
  listCommands(): string[] {
    return Array.from(this.registry.keys()).sort();
  }

  /**
   * Get commands by category
   */
  listCommandsByCategory(): Map<string, string[]> {
    const map = new Map<string, string[]>();
    for (const [name, entry] of this.registry) {
      const cat = entry.metadata.category;
      const list = map.get(cat) ?? [];
      list.push(name);
      map.set(cat, list.sort());
    }
    return map;
  }

  /**
   * Get metadata for a command
   */
  getMetadata(name: string): CommandMetadata | undefined {
    return this.registry.get(name)?.metadata;
  }

  /**
   * Get schema for a command
   */
  getSchema(name: string): TSchema | undefined {
    return this.registry.get(name)?.schema;
  }

  /**
   * Get the raw registry entry for a command (used by CommandRegistry).
   */
  getRegistryEntry(name: string): CommandRegistryEntry | undefined {
    return this.registry.get(name);
  }

  /**
   * Import a single command module and update its metadata in the registry.
   * Safe to call multiple times; returns early if already loaded.
   */
  async loadModuleAndUpdate(commandName: string): Promise<void> {
    const entry = this.registry.get(commandName);
    if (!entry || entry.module) return;
    try {
      const mod = await entry.loader();
      this.updateRegistryEntry(entry, mod);
    } catch (error) {
      logger.error(`[CommandExecutor] Failed to load module ${commandName}:`, error);
    }
  }

  /**
   * Import every registered command module so their real metadata
   * (description, promptSnippet, promptGuidelines, ...) is available
   * for list/help/prompt building.
   */
  async loadAllModules(): Promise<void> {
    const names = this.listCommands();
    await Promise.all(names.map((name) => this.loadModuleAndUpdate(name)));
  }

  /**
   * Execute a command
   */
  async execute(
    commandName: string,
    args: CommandArgs,
    execCtx: ExecutionContext
  ): Promise<CommandResult> {
    const entry = this.registry.get(commandName);
    if (!entry) {
      return this.makeErrorResult(`Command not found: ${commandName}`, "command_not_found");
    }
    const startTime = Date.now();
    try {
      return await this.executeCommandFlow(commandName, args, execCtx, entry, startTime);
    } catch (err) {
      return await this.handleExecutionError(err, entry, commandName, execCtx, startTime);
    } finally {
      this.updateCommandStats(commandName, Date.now() - startTime);
    }
  }

  /** Execute the main command flow: load, validate, run with state. */
  private async executeCommandFlow(
    commandName: string,
    args: CommandArgs,
    execCtx: ExecutionContext,
    entry: CommandRegistryEntry,
    startTime: number
  ): Promise<CommandResult> {
    const module = await this.loadModuleWithErrorHandling(commandName, entry);
    const validationErr = this.validateAll(commandName, args, module);
    if (validationErr) return validationErr;
    return await this.runWithState(module, args, execCtx, entry, startTime);
  }

  private async runWithState(
    module: CommandModule,
    args: CommandArgs,
    execCtx: ExecutionContext,
    entry: CommandRegistryEntry,
    startTime: number
  ): Promise<CommandResult> {
    const stateRelease = await this.ensureStatePrepared(module, execCtx);
    try {
      return await this.runCommandPhases(module, args, execCtx, stateRelease.state, startTime);
    } finally {
      stateRelease.releaseMutex?.();
      this.updateEntryMetadata(entry);
    }
  }

  private updateEntryMetadata(entry: CommandRegistryEntry): void {
    entry.loadCount++;
    entry.lastLoaded = Date.now();
  }

  private async loadModuleWithErrorHandling(commandName: string, entry: CommandRegistryEntry): Promise<CommandModule> {
    try {
      return await this.loadModule(commandName, entry);
    } catch (e) {
      entry.errorCount++;
      entry.lastError = e instanceof Error ? e.message : String(e);
      this.cache.markError(commandName, entry.lastError);
      throw e;
    }
  }

  /**
   * Load module from cache or dynamic import
   */
  private tryLoadFromCache(commandName: string): CommandModule | null {
    const cached = this.cache.get(commandName);
    return cached ?? null;
  }

  private async loadAndCache(commandName: string, entry: CommandRegistryEntry): Promise<CommandModule> {
    const mod = await entry.loader();
    this.cache.set(commandName, mod, mod.metadata);
    return mod;
  }

  private updateRegistryEntry(entry: CommandRegistryEntry, mod: CommandModule): void {
    entry.module = mod;
    if (mod.StateClass) entry.StateClass = mod.StateClass;
    if (mod.getPersistencePath) entry.getPersistencePath = mod.getPersistencePath;
    entry.lastLoaded = Date.now();
    entry.metadata = mod.metadata;
  }

  private async loadModule(commandName: string, entry: CommandRegistryEntry): Promise<CommandModule> {
    const cached = this.tryLoadFromCache(commandName);
    if (cached) return cached;
    try {
      const mod = await this.loadAndCache(commandName, entry);
      this.updateRegistryEntry(entry, mod);
      return mod;
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to load command '${commandName}': ${msg}`);
    }
  }

  /**
   * Create standardized error result
   */
  private makeErrorResult(
    message: string,
    errorCode: string,
    extra?: Record<string, unknown>
  ): CommandResult {
    return {
      code: 1,
      stdout: "",
      stderr: `❌ ${message}`,
      data: { error: errorCode, ...extra }
    };
  }

  /**
   * Audit logging
   */
  private logAudit(log: AuditLog): void {
    this.auditLogs.push(log);
    // Keep only last MAX_AUDIT_LOGS logs
    if (this.auditLogs.length > MAX_AUDIT_LOGS) {
      this.auditLogs = this.auditLogs.slice(-MAX_AUDIT_LOGS);
    }
  }

  /**
   * Get audit logs (for debugging/monitoring)
   */
  getAuditLogs(since?: number): AuditLog[] {
    if (since) {
      return this.auditLogs.filter(log => log.timestamp >= since);
    }
    return [...this.auditLogs];
  }

  /**
   * Clear audit logs
   */
  clearAuditLogs(): void {
    this.auditLogs = [];
  }

  /**
   * Get statistics
   */
  getStats(): {
    registeredCommands: number;
    cacheStats: Record<string, unknown>;
    recentErrors: Array<{ command: string; error: string; count: number }>;
    totalExecutions: number;
    successRate: number;
    commandStats: Array<{ command: string; count: number; avgDuration: number }>;
  } {
    const totalExecutions = this.auditLogs.length;
    const errorMap = this.groupErrorsByCommand();
    const commandStatsArray = this.formatCommandStats();

    return this.buildStatsResult(totalExecutions, errorMap, commandStatsArray);
  }

  private buildStatsResult(
    totalExecutions: number,
    errorMap: Map<string, { count: number; lastError: string }>,
    commandStatsArray: Array<{ command: string; count: number; avgDuration: number }>
  ): {
    registeredCommands: number;
    cacheStats: Record<string, unknown>;
    recentErrors: Array<{ command: string; error: string; count: number }>;
    totalExecutions: number;
    successRate: number;
    commandStats: Array<{ command: string; count: number; avgDuration: number }>;
  } {
    return {
      registeredCommands: this.registry.size,
      cacheStats: this.cache.getStats(),
      recentErrors: this.formatRecentErrors(errorMap),
      totalExecutions,
      successRate: this.computeSuccessRate(totalExecutions),
      commandStats: commandStatsArray,
    };
  }

  private computeSuccessRate(totalExecutions: number): number {
    if (totalExecutions === 0) return 0;
    const successCount = this.auditLogs.filter(log => log.success).length;
    return Math.round((successCount / totalExecutions) * 100);
  }

  private groupErrorsByCommand(): Map<string, { count: number; lastError: string }> {
    const errorMap = new Map<string, { count: number; lastError: string }>();
    for (const log of this.auditLogs) {
      if (!log.success && log.error) {
        const existing = errorMap.get(log.command) ?? { count: 0, lastError: "" };
        errorMap.set(log.command, {
          count: existing.count + 1,
          lastError: log.error
        });
      }
    }
    return errorMap;
  }

  private formatCommandStats(): Array<{ command: string; count: number; avgDuration: number }> {
    return Array.from(this.commandStats.entries()).map(([command, stats]) => ({
      command,
      count: stats.count,
      avgDuration: stats.totalDuration / stats.count
    }));
  }

  private formatRecentErrors(errorMap: Map<string, { count: number; lastError: string }>): Array<{ command: string; error: string; count: number }> {
    return Array.from(errorMap.entries())
      .map(([command, data]) => ({ command, error: data.lastError, count: data.count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
  }

  /**
   * Clear cache (for reloading)
   */
  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Invalidate command cache (force reload next time)
   */
  invalidateCommand(commandName: string): boolean {
    return this.cache.invalidate(commandName);
  }

  /**
   * Invalidate all commands in a category
   */
  invalidateCategory(category: string): void {
    this.cache.invalidateCategory(category);
  }

  // --- Refactored helpers for execute ---
  private checkRateLimit(commandName: string): CommandResult | null {
    const rate = this.validator.checkRateLimit(commandName);
    if (!rate.allowed) return this.makeErrorResult(`Rate limit exceeded. Reset in ${rate.resetIn}s`, "rate_limit_exceeded");
    return null;
  }

  private validateCommandSchema(commandName: string, args: CommandArgs, module: CommandModule): CommandResult | null {
    const schema = this.validator.validateWithSchema(args, module.schema, commandName);
    if (!schema.valid) {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- errors is optional property
      const errors = schema.errors?.map(e => `${e.path?.join('.') ?? ''}: ${e.message}`).join('; ') ?? 'Invalid arguments';
      return this.makeErrorResult(`Validation failed: ${errors}`, "validation_failed", { validationErrors: schema.errors });
    }
    return null;
  }

  private validateCommandSecurity(_args: CommandArgs, module: CommandModule): CommandResult | null {
    const sec = this.validator.validateSecurity(_args, module.metadata);
    if (!sec.valid) return this.makeErrorResult(`Security: ${sec.errors.join(', ')}`, "security_error");
    return null;
  }

  private validateAll(commandName: string, args: CommandArgs, module: CommandModule): CommandResult | null {
    const rateErr = this.checkRateLimit(commandName);
    if (rateErr) return rateErr;
    const schemaErr = this.validateCommandSchema(commandName, args, module);
    if (schemaErr) return schemaErr;
    return this.validateCommandSecurity(args, module);
  }

  private async restoreStateIfNeeded(module: CommandModule, execCtx: ExecutionContext): Promise<void> {
    const cmdName = module.metadata.name;
    if (!this.stateManager.hasState(cmdName, execCtx.ctx)) {
      await this.stateManager.restoreState(cmdName, execCtx.ctx, module.StateClass as new () => CommandState, module.getPersistencePath);
    }
  }

  private async lockMutex(state: CommandState): Promise<(()=>void) | null> {
    if (state.mutex) {
      return await state.mutex.lock();
    }
    return null;
  }

  private async ensureStatePrepared(module: CommandModule, execCtx: ExecutionContext): Promise<{state: CommandState | null, releaseMutex: (()=>void) | null}> {
    let state: CommandState | null = null;
    let releaseMutex: (()=>void) | null = null;
    if (module.StateClass) {
      state = this.stateManager.getOrCreateState(module.metadata.name, execCtx.ctx, module.StateClass as new () => CommandState, module.getPersistencePath);
      await this.restoreStateIfNeeded(module, execCtx);
      releaseMutex = await this.lockMutex(state);
    }
    return { state, releaseMutex };
  }

  private async runCommandPhases(module: CommandModule, args: CommandArgs, execCtx: ExecutionContext, state: CommandState | null, startTime: number): Promise<CommandResult> {
    const ctx = this.prepareContext(state, execCtx);
    await this.runBefore(module, args, ctx);
    const result = await this.invokeExecute(module, args, execCtx, ctx);
    await this.runAfter(module, result, ctx);
    this.postExecuteActions(module, args, state, execCtx, result, startTime);
    return result;
  }

  private prepareContext(state: CommandState | null, execCtx: ExecutionContext): CommandContext {
    return state ? { ...execCtx.ctx, commandState: state } : execCtx.ctx;
  }

  private async runBefore(module: CommandModule, args: CommandArgs, ctx: CommandContext): Promise<void> {
    if (module.beforeExecute) await module.beforeExecute(args, ctx);
  }

  private async invokeExecute(module: CommandModule, args: CommandArgs, execCtx: ExecutionContext, ctx: CommandContext): Promise<CommandResult> {
    try {
      return await module.execute(args, execCtx.ctx.cwd, execCtx.signal, ctx);
    } catch (err) {
      return { code: 1, stdout: "", stderr: err instanceof Error ? err.message : String(err), data: undefined };
    }
  }

  private async runAfter(module: CommandModule, result: CommandResult, ctx: CommandContext): Promise<void> {
    if (module.afterExecute) {
      try { await module.afterExecute(result, ctx); } catch (e) { logger.error(`afterExecute hook failed for ${module.metadata.name}:`, e); }
    }
  }

  private postExecuteActions(module: CommandModule, args: CommandArgs, state: CommandState | null, execCtx: ExecutionContext, result: CommandResult, startTime: number): void {
    if (state && state.isDirty && module.StateClass) {
      this.stateManager
        .saveStateIfDirty(module.metadata.name, execCtx.ctx)
        .catch((error) => logger.error('Failed to persist command state:', error));
    }
    this.enforceOutputLimits(result, execCtx.maxOutputSize);
    if (this.enableAudit) {
      this.logAudit({
        timestamp: Date.now(),
        toolCallId: execCtx.toolCallId,
        command: module.metadata.name,
        success: result.code === 0,
        durationMs: Date.now() - startTime,
        error: result.code !== 0 ? result.stderr : "",
        argsSize: JSON.stringify(args).length,
        outputSize: result.stdout.length + result.stderr.length
      });
    }
  }

  private enforceOutputLimits(result: CommandResult, maxSize: number): void {
    const validation = this.validator.validateResult(result, maxSize);
    if (!validation.valid) {
      result.stderr = (result.stderr ? result.stderr + "\n" : "") + `Warning: ${validation.errors.join(', ')}`;
      if (result.stdout.length > maxSize) result.stdout = result.stdout.substring(0, maxSize) + "\n... (truncated)";
      if (result.stderr.length > maxSize) result.stderr = result.stderr.substring(0, maxSize) + "\n... (truncated)";
    }
  }


  private handleExecutionError(error: unknown, _entry: CommandRegistryEntry, commandName: string, execCtx: ExecutionContext, startTime: number): Promise<CommandResult> {
    const msg = error instanceof Error ? error.message : String(error);
    if (this.enableAudit) {
      this.logAudit({
        timestamp: Date.now(),
        toolCallId: execCtx.toolCallId,
        command: commandName,
        success: false,
        durationMs: Date.now() - startTime,
        error: msg,
        argsSize: 0,
        outputSize: 0
      });
    }
    return Promise.resolve(this.makeErrorResult(msg, "execution_error", { stack: error instanceof Error ? error.stack : undefined }));
  }
}
