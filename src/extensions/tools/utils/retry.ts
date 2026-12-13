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
  const {
    maxAttempts = 5,
    baseDelayMs = 100,
    maxDelayMs = 5000,
    retryableErrors = DEFAULT_RETRYABLE_ERRORS,
    onRetry,
    onExhausted,
  } = options;

  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error: unknown) {
      lastError = error instanceof Error ? error : new Error(String(error));

      const isLastAttempt = attempt === maxAttempts - 1;

      if (!isLastAttempt && isRetryableError(lastError, retryableErrors)) {
        const delay = calculateBackoffDelay(attempt, baseDelayMs, maxDelayMs);
        if (onRetry) {
          onRetry(attempt + 1, lastError);
        }

        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }

      // Not retryable or last attempt - throw
      if (onExhausted) {
        onExhausted(lastError);
      }
      throw lastError;
    }
  }

  // Should not reach here, but TypeScript needs a return
  throw lastError ?? new Error('Retry exhausted without error');
}

/**
 * Retry a sync function with exponential backoff + jitter.
 */
function retrySyncWithBackoff<T>(
  fn: () => T,
  options: RetryOptions = {}
): T {
  const {
    maxAttempts = 5,
    baseDelayMs = 100,
    maxDelayMs = 5000,
    retryableErrors = DEFAULT_RETRYABLE_ERRORS,
    onRetry,
    onExhausted,
  } = options;

  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return fn();
    } catch (error: unknown) {
      lastError = error instanceof Error ? error : new Error(String(error));

      const isLastAttempt = attempt === maxAttempts - 1;

      if (!isLastAttempt && isRetryableError(lastError, retryableErrors)) {
        const delay = calculateBackoffDelay(attempt, baseDelayMs, maxDelayMs);
        if (onRetry) {
          onRetry(attempt + 1, lastError);
        }

        // For sync retry, we still wait (blocking)
        const start = Date.now();
        while (Date.now() - start < delay) {
          /* busy wait - acceptable for sync retry pattern */
        }
        continue;
      }

      if (onExhausted) {
        onExhausted(lastError);
      }
      throw lastError;
    }
  }

  throw lastError ?? new Error('Retry exhausted without error');
}

export { retryWithBackoff, retrySyncWithBackoff, isRetryableError, calculateBackoffDelay };
