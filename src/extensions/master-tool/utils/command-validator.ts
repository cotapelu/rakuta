#!/usr/bin/env node

/**
 * Command Validator
 *
 * Security & safety checks for command execution.
 * - Rate limiting
 * - Output size validation
 * - Prototype pollution detection
 * - Input size limits
 * - Schema validation using TypeBox
 */

import { Compile } from "typebox/compile";
import type { TSchema } from "typebox";
import type { CommandMetadata, CommandResult } from "../types/command-module.js";

const RATE_LIMIT_WINDOW_SECONDS = 60;
const MS_PER_SECOND = 1000;
const MAX_ARGS_SIZE_KIB = 100;
const BYTES_PER_KIB = 1024;

const RATE_LIMIT_WINDOW_MS = RATE_LIMIT_WINDOW_SECONDS * MS_PER_SECOND;
const MAX_ARGS_SIZE_BYTES = MAX_ARGS_SIZE_KIB * BYTES_PER_KIB;

export interface ValidationResult {
  valid: boolean;
  errors?: Array<{
    path: string[];
    message: string;
    schema?: unknown;
  }>;
}

export class CommandValidator {
  // Rate limiting: { commandName: { count: number, resetTime: number } }
  private rateLimits = new Map<string, { count: number; resetTime: number }>();
  private readonly rateLimitPerMinute: number;

  constructor(options: { rateLimitPerMinute?: number } = {}) {
    this.rateLimitPerMinute = options.rateLimitPerMinute ?? 0; // 0 = unlimited
  }

  /**
   * Check rate limit for command
   */
  checkRateLimit(commandName: string): { allowed: boolean; remaining?: number; resetIn?: number } {
    if (this.rateLimitPerMinute <= 0) {
      return { allowed: true };
    }

    const now = Date.now();
    const entry = this.getOrInitRateLimitEntry(commandName, now);

    if (entry.count >= this.rateLimitPerMinute) {
      return buildRateLimitExceeded(entry, now);
    }

    entry.count++;
    return buildRateLimitAllowed(this.rateLimitPerMinute, entry, now);
  }

  /** Lấy hoặc khởi tạo rate limit entry cho command. */
  private getOrInitRateLimitEntry(commandName: string, now: number): { count: number; resetTime: number } {
    const entry = this.rateLimits.get(commandName);
    if (!entry || now > entry.resetTime) {
      // count starts at 0: checkRateLimit gates on count >= limit and then
      // increments, so the first call must not be counted twice here.
      const newEntry = {
        count: 0,
        resetTime: now + RATE_LIMIT_WINDOW_MS
      };
      this.rateLimits.set(commandName, newEntry);
      return newEntry;
    }
    return entry;
  }

  /**
   * Validate args against TypeBox schema
   */
  validateWithSchema(args: unknown, schema: TSchema, _commandName?: string): ValidationResult {
    try {
      const validator = Compile(schema);
      const ok = validator.Check(args);
      if (ok) {
        return { valid: true };
      }
      const errors = validator.Errors(args) as { path?: string[]; message?: string; schema?: unknown }[];
      const formatted = errors.map(e => ({
        path: e.path || [],
        message: e.message,
        schema: e.schema
      }));
      return { valid: false, errors: formatted };
    } catch (error: unknown) {
      return { valid: false, errors: [{ path: [], message: (error as Error)?.message || "Validation error" }] };
    }
  }

  /**
   * Validate result (output size, etc.)
   */
  validateResult(result: CommandResult, maxSize: number): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    const totalSize = (result.stdout?.length ?? 0) + (result.stderr?.length ?? 0);
    if (totalSize > maxSize) {
      errors.push(`Output too large: ${totalSize} bytes (max ${maxSize})`);
    }

    return { valid: errors.length === 0, errors };
  }

  /**
   * Detect prototype pollution patterns
   */
  private hasPrototypePollution(obj: unknown): boolean {
    const visited = new WeakSet<object>();
    const check = (o: unknown): boolean => {
      if (typeof o !== 'object' || o === null) return false;
      if (visited.has(o as object)) return false;
      visited.add(o as object);
      if (Object.prototype.hasOwnProperty.call(o, '__proto__')) return true;
      if (Object.prototype.hasOwnProperty.call(o, 'constructor')) return true;
      if (Object.prototype.hasOwnProperty.call(o, 'prototype')) return true;
      for (const v of Object.values(o)) {
        if (check(v)) return true;
      }
      return false;
    };
    return check(obj);
  }

  /**
   * Detect potential command injection patterns in arguments.
   * Looks for shell metacharacters that could be used to chain commands.
   * This is a heuristic and may produce false positives; use with caution.
   */
  private hasCommandInjection(value: unknown): boolean {
    const visited = new WeakSet<object>();
    const check = (v: unknown): boolean => {
      if (typeof v === 'string') {
        // Dangerous shell metacharacters: semicolon, &&, ||, pipe, backticks, $(, newline
        return /[;&|`$()\n]/.test(v);
      }
      if (Array.isArray(v)) {
        return v.some(item => check(item));
      }
      if (v && typeof v === 'object') {
        if (visited.has(v)) return false;
        visited.add(v);
        return Object.values(v).some(val => check(val));
      }
      return false;
    };
    return check(value);
  }

  /**
   * Validate args security
   */
  validateSecurity(args: unknown, _metadata: CommandMetadata): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (this.hasPrototypePollution(args)) {
      errors.push("Potential prototype pollution detected");
    }

    if (this.hasCommandInjection(args)) {
      errors.push("Potential command injection pattern detected");
    }

    validateArgsSize(args, errors);

    return { valid: errors.length === 0, errors };
  }

  /**
   * Clear rate limits (for testing or admin)
   */
  clearRateLimits(): void {
    this.rateLimits.clear();
  }
}

function validateArgsSize(args: unknown, errors: string[]): void {
  try {
    const jsonStr = JSON.stringify(args);
    if (jsonStr.length > MAX_ARGS_SIZE_BYTES) {
      errors.push("Arguments too large (max 100KB)");
    }
  } catch {
    errors.push("Cannot serialize arguments");
  }
}

// Singleton per validator instance
let globalValidator: CommandValidator | null = null;

export function getValidator(options?: { rateLimitPerMinute?: number }): CommandValidator {
  if (!globalValidator) {
    globalValidator = new CommandValidator(options);
  }
  return globalValidator;
}

export function resetValidator(): void {
  globalValidator = null;
}

function buildRateLimitExceeded(entry: { resetTime: number }, now: number): { allowed: boolean; remaining: number; resetIn: number } {
  return {
    allowed: false,
    remaining: 0,
    resetIn: Math.ceil((entry.resetTime - now) / 1000)
  };
}

function buildRateLimitAllowed(rateLimitPerMinute: number, entry: { count: number; resetTime: number }, now: number): { allowed: boolean; remaining: number; resetIn: number } {
  return {
    allowed: true,
    remaining: rateLimitPerMinute - entry.count,
    resetIn: Math.ceil((entry.resetTime - now) / 1000)
  };
}
