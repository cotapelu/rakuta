#!/usr/bin/env node
/**
 * Retry Pattern with Exponential Backoff + Jitter
 *
 * Provides retry logic for async operations that may fail transiently.
 * Follows Universal App Engine §12 Resilience patterns:
 *   - Exponential backoff + jitter
 *   - Max 3-5 attempts
 *   - Only retry retryable error codes
 *
 * Usage:
 *   const result = await retryWithBackoff(() => flakyOperation(), {
 *     maxAttempts: 5,
 *     baseDelayMs: 100,
 *     maxDelayMs: 5000,
 *     retryableErrors: ['ECONNREFUSED', 'ETIMEDOUT'],
 *   });
 */

export interface RetryOptions {
  /** Maximum number of attempts (default: 5) */
  maxAttempts?: number;
  /** Base delay in milliseconds (default: 100) */
  baseDelayMs?: number;
  /** Maximum delay in milliseconds (default: 5000) */
  maxDelayMs?: number;
  /** Error codes/messages that are retryable (default: common transient errors) */
  retryableErrors?: string[];
  /** Called on each retry attempt with attempt number and error */
  onRetry?: (attempt: number, error: Error) => void;
  /** Called when all attempts are exhausted */
  onExhausted?: (lastError: Error) => void;
}

const DEFAULT_RETRYABLE_ERRORS = [
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENETUNREACH',
  'EAI_AGAIN',
  '503',
  '429',
];

/**
 * Checks if an error is retryable based on its code or message.
 */
function isRetryableError(error: unknown, retryableErrors: string[]): boolean {
  const errorStr = error instanceof Error ? error.message : String(error);
  const errorCode = (error as any)?.code || '';
  return retryableErrors.some((pattern) =>
    errorStr.includes(pattern) || errorCode === pattern || errorCode.includes(pattern)
  );
}

/**
 * Calculates exponential backoff delay with jitter.
 *
 * Formula: delay = min(baseDelayMs * 2^attempt, maxDelayMs) + jitter(0, baseDelayMs)
 */
function calculateBackoffDelay(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number
): number {
  const exponentialDelay = baseDelayMs * Math.pow(2, attempt);
  const cappedDelay = Math.min(exponentialDelay, maxDelayMs);
  // Add jitter: random value between 0 and baseDelayMs
  const jitter = Math.floor(Math.random() * baseDelayMs);
  return cappedDelay + jitter;
}

async function waitAsyncMs(delay: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, delay));
}

function isRetryable(error: Error, options: RetryOptions): boolean {
  return isRetryableError(error, options.retryableErrors ?? DEFAULT_RETRYABLE_ERRORS);
}

/**
 * What a failed attempt decided: wait this long and try again, or stop.
 * One place decides the gate and the delay, so both loops stay identical.
 */
function retryDecision(
  attempt: number,
  maxAttempts: number,
  error: Error,
  options: RetryOptions,
): { retry: true; delayMs: number } | { retry: false } {
  if (!shouldRetryOn(attempt, maxAttempts, error, options)) {
    return { retry: false };
  }
  return {
    retry: true,
    delayMs: calculateBackoffDelay(attempt, options.baseDelayMs ?? 100, options.maxDelayMs ?? 5000),
  };
}

/**
 * Retry an async function with exponential backoff + jitter.
 *
 * @param fn - The async function to retry
 * @param options - Retry options
 * @returns The result of the function
 * @throws The last error if all attempts are exhausted
 */
async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const { maxAttempts = 5, onRetry, onExhausted } = options;

  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error: unknown) {
      lastError = error instanceof Error ? error : new Error(String(error));

      const decision = retryDecision(attempt, maxAttempts, lastError, options);
      if (!decision.retry) {
        if (onExhausted) onExhausted(lastError);
        throw lastError;
      }

      if (onRetry) onRetry(attempt + 1, lastError);
      await waitAsyncMs(decision.delayMs);
    }
  }

  throw lastError ?? new Error('Retry exhausted without error');
}

/**
 * Blocking wait for sync retry (delay between attempts).
 * Sync retry cannot use async timers; this is a bounded spin-wait.
 */
function waitSyncMs(delay: number): void {
  const start = Date.now();
  while (Date.now() - start < delay) {
    /* bounded spin-wait for sync retry delay */
  }
}

function shouldRetryOn(
  attempt: number,
  maxAttempts: number,
  error: Error,
  options: RetryOptions
): boolean {
  const isLast = attempt === maxAttempts - 1;
  return !isLast && isRetryable(error, options);
}

/**
 * Retry a sync function with exponential backoff + jitter.
 */
function retrySyncWithBackoff<T>(
  fn: () => T,
  options: RetryOptions = {}
): T {
  const { maxAttempts = 5, onRetry, onExhausted } = options;

  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return fn();
    } catch (error: unknown) {
      lastError = error instanceof Error ? error : new Error(String(error));

      const decision = retryDecision(attempt, maxAttempts, lastError, options);
      if (!decision.retry) {
        if (onExhausted) onExhausted(lastError);
        throw lastError;
      }

      if (onRetry) onRetry(attempt + 1, lastError);
      waitSyncMs(decision.delayMs);
    }
  }

  throw lastError ?? new Error('Retry exhausted without error');
}

export { retryWithBackoff, retrySyncWithBackoff, isRetryableError, calculateBackoffDelay };
