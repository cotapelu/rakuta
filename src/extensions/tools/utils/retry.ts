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

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_BASE_DELAY_MS = 100;
const DEFAULT_MAX_DELAY_MS = 5000;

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
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- code nullish fallback intentional
  const errorCode = (error as Record<string, unknown>)["code"] as string | undefined ?? '';
  return retryableErrors.some((pattern) =>
    errorStr.includes(pattern) || errorCode === pattern || (errorCode !== '' && errorCode.includes(pattern))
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

/**
 * Blocking wait for sync retry (delay between attempts).
 *
 * SYNC-ONLY: This is a bounded spin-wait. It must NEVER be called from an
 * async context (inside an async function or atop a Promise chain) because it
 * blocks the Node.js event loop for the entire delay duration. Use
 * `waitAsyncMs` (async, timer-based) whenever the caller is async.
 */
function waitSyncMs(delay: number): void {
  const start = Date.now();
  while (Date.now() - start < delay) {
    /* bounded spin-wait for sync retry delay */
  }
}

function isRetryable(error: Error, options: RetryOptions): boolean {
  return isRetryableError(error, options.retryableErrors ?? DEFAULT_RETRYABLE_ERRORS);
}

/**
 * Decides whether to retry based on attempt count and retryability.
 */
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
 * A failed attempt's outcome: the delay to wait before the next try, or null
 * when the loop must stop (callbacks already fired). One decision point, so
 * both loops stay identical.
 */
function attemptOutcome(
  attempt: number,
  maxAttempts: number,
  error: Error,
  options: RetryOptions,
): { delayMs: number } | null {
  if (!shouldRetryOn(attempt, maxAttempts, error, options)) {
    options.onExhausted?.(error);
    return null;
  }
  options.onRetry?.(attempt + 1, error);
  return {
    delayMs: calculateBackoffDelay(attempt, options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS, options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS),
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
/** Normalise whatever was thrown into an Error. */
function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

interface RetryLoop<T> {
  attempt: () => Promise<T>;
  delay: (ms: number) => Promise<void>;
  onError: (error: unknown) => Error;
}

async function runRetryLoop<T>(loop: RetryLoop<T>, options: RetryOptions): Promise<T> {
  let lastError: Error | null = null;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await loop.attempt();
    } catch (error: unknown) {
      lastError = loop.onError(error);

      const next = attemptOutcome(attempt, maxAttempts, lastError, options);
      if (next === null) throw lastError;

      await loop.delay(next.delayMs);
    }
  }

  throw lastError ?? new Error('Retry exhausted without error');
}

async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  return await runRetryLoop(
    {
      attempt: fn,
      delay: waitAsyncMs,
      onError: toError,
    },
    options
  );
}

function runSyncRetryLoop<T>(fn: () => T, options: RetryOptions): T {
  let lastError: Error | null = null;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return fn();
    } catch (error: unknown) {
      lastError = toError(error);

      const next = attemptOutcome(attempt, maxAttempts, lastError, options);
      if (next === null) throw lastError;

      waitSyncMs(next.delayMs);
    }
  }

  throw lastError ?? new Error('Retry exhausted without error');
}

function retrySyncWithBackoff<T>(
  fn: () => T,
  options: RetryOptions = {}
): T {
  return runSyncRetryLoop(fn, options);
}

export { retryWithBackoff, retrySyncWithBackoff, isRetryableError, calculateBackoffDelay };
