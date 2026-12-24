#!/usr/bin/env node
/**
 * The bash_action executor: registration, validation, rate limiting, caching,
 * metrics and help for the actions a caller registers.
 *
 * Extracted from bash-actions.ts (Cycle 35) to break the module cycle:
 * bash-tool.ts (the tool layer) needs the executor, while bash-actions.ts (the
 * public facade) re-exports the tool layer — so the executor cannot live in
 * either of them. It imports nothing from the team… nothing from bash-actions
 * or bash-tool, and the facade keeps the public API unchanged.
 */

import { type AgentToolUpdateCallback, type ExtensionContext, createBashToolDefinition } from '@earendil-works/pi-coding-agent';
import crypto from 'crypto';
import type { BashAction, BashResult } from './bash-action-types.js';
import { SimpleLRUCache, TokenBucket, type Metrics } from './bash-data-structures.js';
import { validateArgs } from './bash-validation.js';
import {
  buildGeneralHelp,
  buildSingleActionHelp,
} from './bash-help.js';

// The types stay importable from here: external code and tests import them
// from the entry module, and bash-action-types.ts is the single definition.
export type { BashAction, BashResult };

const DEFAULT_CACHE_SIZE = 1000;
const DEFAULT_CACHE_TTL_MS = 60000;
const DEFAULT_TIMEOUT_MS = 30000;
const TOOL_CALL_ID_RANDOM_SLICE_START = 2;
const BASE_36 = 36;

/** The JSON-object arguments an action receives. */
type ActionArgs = Record<string, unknown>;

/** The shape the underlying bash tool resolves with, as this executor reads it. */
interface BashToolOutcome {
  content: Array<{ type: string; text?: string }>;
  details?: { stderr?: string; code?: number };
  isError?: boolean;
  output?: string;
}

/** The tool definition the executor delegates command execution to. */
type BashToolDefinitionLike = {
  execute(
    toolCallId: string,
    args: unknown,
    signal?: AbortSignal,
    onUpdate?: AgentToolUpdateCallback<unknown>,
    ctx?: ExtensionContext,
  ): Promise<BashToolOutcome>;
};

/** Validation error as `validateArgs` reports it. */

// ============================================================================
// BASH ACTION EXECUTOR (Class)
// ============================================================================

export class BashActionExecutor {
  private actions = new Map<string, BashAction>();
  private bashTool: BashToolDefinitionLike;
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
    this.cache = new SimpleLRUCache(options.cacheSize ?? DEFAULT_CACHE_SIZE, options.cacheDefaultTTL ?? DEFAULT_CACHE_TTL_MS);
    const cwd = ctx.cwd;
    this.bashTool = createBashToolDefinition(cwd, { commandPrefix: '' }) as unknown as BashToolDefinitionLike;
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
  /** @internal Part of the run sequence driven by {@link executeOrchestrationAction}. */
  async runAction(
    action: BashAction,
    actionName: string,
    args: ActionArgs,
    signal?: AbortSignal,
    onUpdate?: AgentToolUpdateCallback<unknown>
  ): Promise<unknown> {
    this.enforceRateLimit(actionName);
    this.validateArgsOrThrow(args, action.schema as ActionArgs);
    const command = this.buildCommand(action, args);
    const timeoutMs = action.options?.timeout ?? DEFAULT_TIMEOUT_MS;
    return await this.executeCommand(actionName, command, signal, onUpdate, timeoutMs);
  }

  private async executeOrchestration(
    actionName: string,
    args: ActionArgs,
    signal?: AbortSignal,
    onUpdate?: AgentToolUpdateCallback<unknown>
  ): Promise<BashResult> {
    const action = this.requireAction(actionName);
    const startTime = Date.now();
    const cacheKey = this.makeCacheKey(actionName, args);

    try {
      return await executeOrchestrationAction(this, action, actionName, args, signal, onUpdate, cacheKey, startTime);
    } catch (error: unknown) {
      this.updateMetrics(actionName, Date.now() - startTime, true, error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  async execute(
    actionName: string,
    args: ActionArgs,
    signal?: AbortSignal,
    onUpdate?: AgentToolUpdateCallback<unknown>
  ): Promise<BashResult> {
    return await this.executeOrchestration(actionName, args, signal, onUpdate);
  }

  private makeCacheKey(actionName: string, args: ActionArgs): string {
    return `${actionName}:${crypto.createHash('md5').update(JSON.stringify(args)).digest('hex')}`;
  }

  /**
   * Cache probe. Not part of the tool's own API: the module-level
   * {@link executeOrchestrationAction} helper drives the run sequence, so it
   * has to reach these steps from outside the class.
   */
  async checkCache(cacheKey: string, startTime: number, actionName: string): Promise<BashResult | null> {
    await Promise.resolve();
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

  private buildCommand(action: BashAction, args: ActionArgs): string {
    const command = action.buildCommand(args);
    if (!command || typeof command !== 'string') {
      throw new Error(`Action "${action.name}" returned invalid command`);
    }
    return command;
  }

  /** The call id of one command execution. */
  private buildToolCallId(actionName: string): string {
    return `bash-${actionName}-${Date.now()}-${Math.random().toString(BASE_36).slice(TOOL_CALL_ID_RANDOM_SLICE_START)}`;
  }

  /** The timer that aborts a command that runs too long. */
  private startAbortTimer(signal?: AbortSignal, timeoutMs?: number): NodeJS.Timeout | null {
    if (!signal) return null;
    return setTimeout(() => signal.dispatchEvent(new Event('abort')), timeoutMs ?? DEFAULT_TIMEOUT_MS);
  }

  private async executeCommand(
    actionName: string,
    command: string,
    signal?: AbortSignal,
    onUpdate?: AgentToolUpdateCallback<unknown>,
    timeoutMs?: number
  ): Promise<BashToolOutcome> {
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
  private buildBashResult(result: BashToolOutcome, startTime: number): BashResult {
    return {
      stdout: result.content.map((c) => (c.type === 'text' ? c.text ?? '' : '')).join('\n'),
      stderr: result.details?.stderr ?? '',
      code: result.details?.code ?? 0,
      duration: Date.now() - startTime,
    };
  }

  /** Store the result in the cache when the action allows it. */
  private cacheResult(action: BashAction, cacheKey: string, bashResult: BashResult): void {
    if (!action.options?.cache || bashResult.code !== 0) return;
    this.cache.set(cacheKey, bashResult, action.options.cache.ttl);
  }

  /** @internal Part of the run sequence driven by {@link executeOrchestrationAction}. */
  handleResult(
    action: BashAction,
    cacheKey: string,
    startTime: number,
    result: BashToolOutcome
  ): BashResult {
    const firstText = result.content.find((c) => c.type === 'text');
    if (result.isError) {
      throw new Error(
        (firstText && firstText.type === 'text' ? firstText.text : undefined)
          ?? `Command failed with exit code ${result.details?.code ?? 1}`
      );
    }

    const bashResult = this.buildBashResult(result, startTime);
    this.cacheResult(action, cacheKey, bashResult);
    this.updateMetrics(action.name, bashResult.duration, false);
    return bashResult;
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
      if (errorMsg !== undefined) m.lastError = errorMsg;
    }
    m.lastRun = Date.now();
  }

  getMetrics(actionName?: string): Record<string, unknown> | null {
    if (actionName) {
      const m = this.metrics.get(actionName);
      return m ? { ...m } : null;
    }
    const all: Record<string, unknown> = {};
    for (const [name, m] of this.metrics) {
      all[name] = { ...m };
    }
    return all;
  }

  getStats(): Record<string, unknown> {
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

  /** The validation verdict; kept as a method because tests exercise it directly. */
  private validateArgsOrThrow(args: ActionArgs, schema: ActionArgs): void {
    if ((schema as unknown) === null || (schema as unknown) === undefined) return;
    const validationResult = validateArgs(args, schema);
    if (!validationResult.valid) {
      const errors = (validationResult.errors ?? [])
        .map((e: { path?: string; message: string }) => `${e.path ?? ''}: ${e.message}`)
        .join('; ');
      throw new Error(`Validation failed: ${errors}`);
    }
  }

  /** Public validation entry point used by tests. Delegates to bash-validation. */
  validateArgs(args: ActionArgs, schema: ActionArgs): { valid: boolean; errors?: Array<{ path?: string; message: string }> } {
    return validateArgs(args, schema);
  }

  getHelp(actionName?: string): string {
    if (actionName) {
      const action = this.actions.get(actionName);
      if (!action) return `Action "${actionName}" not found`;
      return buildSingleActionHelp(actionName, action, this.metrics.get(actionName));
    }
    return buildGeneralHelp(this.listActions(), this.metrics);
  }
}

async function executeOrchestrationAction(
  self: BashActionExecutor,
  action: BashAction,
  actionName: string,
  args: ActionArgs,
  signal?: AbortSignal,
  onUpdate?: AgentToolUpdateCallback<unknown>,
  cacheKey?: string,
  startTime?: number
): Promise<BashResult> {
  const cached = await self.checkCache(cacheKey ?? '', startTime ?? 0, actionName);
  if (cached) return cached;

  const result = await self.runAction(action, actionName, args, signal, onUpdate);
  return self.handleResult(action, cacheKey ?? '', startTime ?? 0, result as BashToolOutcome);
}
