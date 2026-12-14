#!/usr/bin/env node

/**
 * Bash Action - Minimal, powerful.
 * Two actions: shell (arbitrary bash) + glob (find files).
 */

import type {
  AgentToolUpdateCallback,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { createBashToolDefinition } from '@earendil-works/pi-coding-agent';
import crypto from 'crypto';
import type { BashAction, BashResult } from './bash-action-types.js';
import { SimpleLRUCache, TokenBucket, type Metrics } from './bash-data-structures.js';
import { checkValueType } from './bash-validation.js';

// The types stay importable from here: external code and tests import them
// from the entry module, and bash-action-types.ts is the single definition.
export type { BashAction, BashResult };

// ============================================================================
// BASH ACTION EXECUTOR (Class)
// ============================================================================

export class BashActionExecutor {
  private actions = new Map<string, BashAction>();
  private bashTool: any;
  private cache: SimpleLRUCache;
  private metrics = new Map<string, Metrics>();
  private rateLimiters = new Map<string, TokenBucket>();
  private ctx: ExtensionContext;
  private cacheHits = 0;
  private cacheMisses = 0;

  constructor(
    ctx: ExtensionContext,
    options: { cacheSize?: number; cacheDefaultTTL?: number } = {}
  ) {
    this.ctx = ctx;
    this.cache = new SimpleLRUCache(options.cacheSize || 1000, options.cacheDefaultTTL || 60000);
    const cwd = ctx.cwd || process.cwd();
    this.bashTool = createBashToolDefinition(cwd, { commandPrefix: '' });
  }

  registerAction(action: BashAction): void {
    if (this.actions.has(action.name)) {
      throw new Error(`Action "${action.name}" already registered`);
    }
    this.actions.set(action.name, action);
    this.metrics.set(action.name, { count: 0, totalDuration: 0, avgDuration: 0, errors: 0 });
    if (action.options?.rateLimit) {
      this.rateLimiters.set(
        action.name,
        new TokenBucket(
          action.options.rateLimit.max,
          action.options.rateLimit.max,
          action.options.rateLimit.windowMs
        )
      );
    }
  }

  /** The action of a name, with a readable error when it is unknown. */
  private requireAction(actionName: string): BashAction {
    const action = this.actions.get(actionName);
    if (!action) {
      const available = Array.from(this.actions.keys()).join(', ');
      throw new Error(`Unknown action: ${actionName}. Available: ${available}`);
    }
    return action;
  }

  /** Run the action and return its raw result. */
  private async runAction(
    action: BashAction,
    actionName: string,
    args: any,
    signal?: AbortSignal,
    onUpdate?: AgentToolUpdateCallback<any>
  ): Promise<any> {
    this.enforceRateLimit(actionName);
    this.validateArgsOrThrow(args, action.schema);
    const command = this.buildCommand(action, args);
    const timeoutMs = action.options?.timeout || 30000;
    return await this.executeCommand(actionName, command, signal, onUpdate, timeoutMs);
  }

  private async executeOrchestration(
    actionName: string,
    args: any,
    signal?: AbortSignal,
    onUpdate?: AgentToolUpdateCallback<any>
  ): Promise<BashResult> {
    const action = this.requireAction(actionName);
    const startTime = Date.now();
    const cacheKey = this.makeCacheKey(actionName, args);

    try {
      const cached = await this.checkCache(cacheKey, startTime, actionName);
      if (cached) return cached;

      const result = await this.runAction(action, actionName, args, signal, onUpdate);
      return this.handleResult(action, cacheKey, startTime, result);
    } catch (error: any) {
      this.updateMetrics(actionName, Date.now() - startTime, true, error.message);
      throw error;
    }
  }

  async execute(
    actionName: string,
    args: any,
    signal?: AbortSignal,
    onUpdate?: AgentToolUpdateCallback<any>
  ): Promise<BashResult> {
    return await this.executeOrchestration(actionName, args, signal, onUpdate);
  }

  private makeCacheKey(actionName: string, args: any): string {
    return `${actionName}:${crypto.createHash('md5').update(JSON.stringify(args)).digest('hex')}`;
  }

  private async checkCache(cacheKey: string, startTime: number, actionName: string): Promise<BashResult | null> {
    const cached = this.cache.get(cacheKey);
    if (cached) {
      this.cacheHits++;
      this.updateMetrics(actionName, Date.now() - startTime, false);
      return { ...cached, cached: true };
    }
    this.cacheMisses++;
    return null;
  }

  private enforceRateLimit(actionName: string): void {
    const action = this.actions.get(actionName);
    if (action?.options?.rateLimit) {
      const limiter = this.rateLimiters.get(actionName);
      if (limiter && !limiter.tryRemoveTokens(1)) {
        throw new Error(`Rate limit exceeded for action "${actionName}"`);
      }
    }
  }

  private validateArgsOrThrow(args: any, schema: any): void {
    const validationResult = this.validateArgs(args, schema);
    if (!validationResult.valid) {
      const errors = (validationResult.errors || [])
        .map((e: any) => `${e.path || ''}: ${e.message}`)
        .join('; ');
      throw new Error(`Validation failed: ${errors}`);
    }
  }

  private buildCommand(action: BashAction, args: any): string {
    const command = action.buildCommand(args);
    if (!command || typeof command !== 'string') {
      throw new Error(`Action "${action.name}" returned invalid command`);
    }
    return command;
  }

  /** The call id of one command execution. */
  private buildToolCallId(actionName: string): string {
    return `bash-${actionName}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  /** The timer that aborts a command that runs too long. */
  private startAbortTimer(signal?: AbortSignal, timeoutMs?: number): NodeJS.Timeout | null {
    if (!signal) return null;
    return setTimeout(() => signal.dispatchEvent(new Event('abort')), timeoutMs || 30000);
  }

  private async executeCommand(
    actionName: string,
    command: string,
    signal?: AbortSignal,
    onUpdate?: AgentToolUpdateCallback<any>,
    timeoutMs?: number
  ): Promise<any> {
    const timeoutId = this.startAbortTimer(signal, timeoutMs);
    try {
      return await this.bashTool.execute(
        this.buildToolCallId(actionName),
        { command },
        signal,
        onUpdate,
        this.ctx
      );
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  /** The bash result of a raw command result. */
  private buildBashResult(result: any, startTime: number): BashResult {
    return {
      stdout: result.content.map((c: any) => c.text).join('\n'),
      stderr: result.details?.stderr || '',
      code: result.details?.code || 0,
      duration: Date.now() - startTime,
    };
  }

  /** Store the result in the cache when the action allows it. */
  private cacheResult(action: BashAction, cacheKey: string, bashResult: BashResult): void {
    if (!action.options?.cache || bashResult.code !== 0) return;
    this.cache.set(cacheKey, bashResult, action.options.cache.ttl);
  }

  private handleResult(
    action: BashAction,
    cacheKey: string,
    startTime: number,
    result: any
  ): BashResult {
    if (result.isError) {
      throw new Error(
        result.content[0]?.text || `Command failed with exit code ${result.details?.code || 1}`
      );
    }

    const bashResult = this.buildBashResult(result, startTime);
    this.cacheResult(action, cacheKey, bashResult);
    this.updateMetrics(action.name, bashResult.duration, false);
    return bashResult;
  }

  private validateArgs(
    args: any,
    schema: any
  ): { valid: boolean; errors?: Array<{ path?: string; message: string }> } {
    if (!schema) return { valid: true };
    try {
      const errors = this.collectValidationErrors(args, schema);
      return { valid: errors.length === 0, errors };
    } catch (e) {
      return { valid: false, errors: [{ message: String(e) }] };
    }
  }

  private collectValidationErrors(
    args: any,
    schema: any
  ): Array<{ path?: string; message: string }> {
    const errors: Array<{ path?: string; message: string }> = [];
    errors.push(...this.checkRequiredFields(args, schema.required || []));
    errors.push(...this.checkFieldTypes(args, schema.properties || {}));
    return errors;
  }

  private checkRequiredFields(
    args: any,
    required: string[]
  ): Array<{ path: string; message: string }> {
    const errors: Array<{ path: string; message: string }> = [];
    for (const field of required) {
      if (args[field] === undefined) errors.push({ path: field, message: 'Required' });
    }
    return errors;
  }

  private checkFieldTypes(
    args: any,
    props: Record<string, any>
  ): Array<{ path?: string; message: string }> {
    const errors: Array<{ path?: string; message: string }> = [];
    for (const [key, typeDef] of Object.entries(props)) {
      if (args[key] === undefined) continue;
      const message = checkValueType(args[key], typeDef);
      if (message) errors.push({ path: key, message });
    }
    return errors;
  }

  private updateMetrics(
    actionName: string,
    duration: number,
    isError: boolean,
    errorMsg?: string
  ): void {
    const m = this.metrics.get(actionName);
    if (!m) return;
    m.count++;
    m.totalDuration += duration;
    m.avgDuration = m.count > 0 ? m.totalDuration / m.count : 0;
    if (isError) {
      m.errors++;
      m.lastError = errorMsg;
    }
    m.lastRun = Date.now();
  }

  getMetrics(actionName?: string): any {
    if (actionName) {
      const m = this.metrics.get(actionName);
      return m ? { ...m } : null;
    }
    const all: any = {};
    for (const [name, m] of this.metrics) {
      all[name] = { ...m };
    }
    return all;
  }

  getStats(): any {
    return {
      totalActions: this.actions.size,
      cacheSize: this.cache.size(),
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      cacheHitRate:
        this.cacheHits + this.cacheMisses > 0
          ? (this.cacheHits / (this.cacheHits + this.cacheMisses)) * 100
          : 0,
      actions: Array.from(this.actions.keys()),
      metrics: this.getMetrics(),
    };
  }

  listActions(): BashAction[] {
    return Array.from(this.actions.values());
  }

  getAction(name: string): BashAction | undefined {
    return this.actions.get(name);
  }

  removeAction(name: string): BashAction | undefined {
    this.metrics.delete(name);
    this.rateLimiters.delete(name);
    return this.actions.delete(name) ? this.actions.get(name) : undefined;
  }

  /** The argument lines of the help of one action. */
  private buildActionArguments(action: BashAction): string[] {
    if (!action.schema?.properties) return [];
    const props = action.schema.properties as Record<string, any>;
    const required = action.schema.required || [];
    const lines = ['\nArguments:'];
    for (const [key, prop] of Object.entries(props)) {
      const req = required.includes(key) ? '*' : '';
      lines.push(`  ${key}${req} (${prop.type || 'any'}): ${prop.description || ''}`);
    }
    return lines;
  }

  /** The metrics line of the help of one action. */
  private buildActionMetrics(actionName: string): string[] {
    const m = this.metrics.get(actionName);
    if (!m) return [];
    return [
      `\nMetrics: runs=${m.count}, avg=${Math.round(m.avgDuration)}ms, errors=${m.errors}`
    ];
  }

  /** The option lines of the help of one action. */
  private buildActionOptions(action: BashAction): string[] {
    if (!action.options) return [];
    const lines = ['\nOptions:'];
    if (action.options.cache) lines.push(`  Cache: TTL=${action.options.cache.ttl}ms`);
    if (action.options.rateLimit) {
      lines.push(
        `  Rate limit: ${action.options.rateLimit.max}/${action.options.rateLimit.windowMs}ms`
      );
    }
    if (action.options.timeout) lines.push(`  Timeout: ${action.options.timeout}ms`);
    return lines;
  }

  private buildSingleActionHelp(actionName: string, action: BashAction): string {
    const lines: string[] = [`=== ${actionName} ===`, `\nDescription: ${action.description}`];
    lines.push(...this.buildActionArguments(action));
    lines.push(...this.buildActionMetrics(actionName));
    lines.push(...this.buildActionOptions(action));
    return lines.join('\n');
  }

  private buildGeneralHelp(): string {
    let output = `Bash Action (${this.actions.size} actions):\n\n`;
    for (const action of this.actions.values()) {
      const m = this.metrics.get(action.name);
      output += `• ${action.name.padEnd(15)} ${action.description}`;
      if (m) output += ` [${m.count} runs]`;
      output += '\n';
    }
    output += '\nUse bash_action({ action: "<name>", args: {...} })';
    return output;
  }

  getHelp(actionName?: string): string {
    if (actionName) {
      const action = this.actions.get(actionName);
      if (!action) return `Action "${actionName}" not found`;
      return this.buildSingleActionHelp(actionName, action);
    }
    return this.buildGeneralHelp();
  }
}

// ============================================================================
// RE-EXPORTS (public API preserved)
// ============================================================================
// The tool layer — prompt contract, meta commands, renderers, built-in
// actions and registration — lives in bash-tool.ts (Cycle 32 extraction).

import {
  createBashActionTool,
  registerBashAction,
  serializeAction,
} from './bash-tool.js';

export { createBashActionTool, registerBashAction, serializeAction };

export default {
  registerBashAction,
  BashActionExecutor,
  createBashActionTool,
  serializeAction,
};
