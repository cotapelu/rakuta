/**
 * Input Validation Helpers
 *
 * Centralized validation for ExtensionContext and other common inputs.
 * Following Universal App Engine §14.3 - centralized validation.
 */

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

type SafeExec = (cmd: string, args: string[], opts: unknown) => Promise<unknown>;

/**
 * Validates ExtensionContext has required methods.
 * Throws descriptive error if invalid.
 */
export function validateContext(ctx: unknown): asserts ctx is ExtensionContext & { exec: SafeExec } {
  if (ctx === null || ctx === undefined) {
    throw new Error('ExtensionContext is required but was not provided');
  }
  if (typeof ctx !== 'object') {
    throw new Error('ExtensionContext must be an object');
  }
  const c = ctx as Record<string, unknown>;
  if (typeof c["exec"] !== 'function') {
    throw new Error('ExtensionContext.exec is required but not a function');
  }
}

/**
 * Validates that a required parameter is present and non-empty.
 */
export function requireParam<T>(value: T | undefined | null, paramName: string): T {
  if (value === undefined || value === null || value === '') {
    throw new Error(`Required parameter '${paramName}' is missing`);
  }
  return value;
}

/**
 * Validates a string parameter against a regex pattern.
 */
export function validatePattern(value: string, pattern: RegExp, paramName: string): void {
  if (!pattern.test(value)) {
    throw new Error(`Parameter '${paramName}' has invalid format`);
  }
}

/**
 * Validates a numeric parameter is within range.
 */
export function validateRange(value: number, min: number, max: number, paramName: string): void {
  if (value < min || value > max) {
    throw new Error(`Parameter '${paramName}' must be between ${min} and ${max}`);
  }
}

/**
 * Sanitizes a string for safe use in shell commands.
 * Prevents command injection by rejecting dangerous characters.
 */
export function sanitizeForShell(value: string, paramName: string): string {
  // Reject shell metacharacters
  if (/[;&|$`(){}<>]/.test(value)) {
    throw new Error(`Parameter '${paramName}' contains shell metacharacters`);
  }
  return value;
}

/**
 * Validates file path - prevents directory traversal.
 */
export function validateSafePath(path: string, paramName: string): void {
  if (path.includes('..') || path.startsWith('/') || path.includes('\0')) {
    throw new Error(`Parameter '${paramName}' contains unsafe path`);
  }
}

interface CapabilityErrorResult {
  content: { type: string; text: string }[];
  details: { error: string; capabilityId: string };
  isError: true;
}

/**
 * Creates a standardized error result for capabilities.
 */
export function capabilityError(capabilityId: string, error: unknown): CapabilityErrorResult {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: "text" as const, text: `❌ ${capabilityId} error: ${message}` }],
    details: { error: message, capabilityId },
    isError: true
  };
}

/**
 * Wraps an async execute function with standard error handling and context validation.
 */
export function withContextValidation<TArgs extends Record<string, unknown>, TResult>(
  _capabilityId: string,
  executeFn: (args: TArgs, ctx: unknown) => Promise<TResult>
) {
  return async (args: TArgs, ctx: unknown): Promise<TResult> => {
    validateContext(ctx);
    return await executeFn(args, ctx);
  };
}

export default { validateContext, requireParam, validatePattern: validatePattern, validateRange, sanitizeForShell, validateSafePath, capabilityError, withContextValidation };
