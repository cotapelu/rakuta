import { describe, it, expect, vi, beforeEach } from 'vitest';
import { retryWithBackoff, retrySyncWithBackoff, isRetryableError, calculateBackoffDelay } from '../retry.js';

describe('retry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('isRetryableError', () => {
    it('returns true for ECONNREFUSED', () => {
      const err = new Error('connect ECONNREFUSED 127.0.0.1:3000');
      (err as any).code = 'ECONNREFUSED';
      expect(isRetryableError(err, ['ECONNREFUSED'])).toBe(true);
    });

    it('returns true for ETIMEDOUT', () => {
      const err = new Error('connect ETIMEDOUT 127.0.0.1:3000');
      (err as any).code = 'ETIMEDOUT';
      expect(isRetryableError(err, ['ETIMEDOUT'])).toBe(true);
    });

    it('returns true for 503 status code', () => {
      const err = new Error('Server returned 503 Service Unavailable');
      expect(isRetryableError(err, ['503'])).toBe(true);
    });

    it('returns true for 429 rate limit', () => {
      const err = new Error('Rate limited: 429 Too Many Requests');
      expect(isRetryableError(err, ['429'])).toBe(true);
    });

    it('returns false for non-retryable errors', () => {
      const err = new Error('Something went wrong');
      expect(isRetryableError(err, ['ECONNREFUSED', 'ETIMEDOUT'])).toBe(false);
    });

    it('returns false for EACCES', () => {
      const err = new Error('EACCES: permission denied');
      (err as any).code = 'EACCES';
      expect(isRetryableError(err, ['ECONNREFUSED', 'ETIMEDOUT'])).toBe(false);
    });
  });

  describe('calculateBackoffDelay', () => {
    it('returns base delay for attempt 0', () => {
      const delay = calculateBackoffDelay(0, 100, 5000);
      expect(delay).toBeGreaterThanOrEqual(100);
      expect(delay).toBeLessThanOrEqual(200); // 100 + jitter(0-100)
    });

    it('exponentially increases with attempt number', () => {
      const delay0 = calculateBackoffDelay(0, 100, 5000);
      const delay1 = calculateBackoffDelay(1, 100, 5000);
      const delay2 = calculateBackoffDelay(2, 100, 5000);
      expect(delay1).toBeGreaterThan(delay0);
      expect(delay2).toBeGreaterThan(delay1);
    });

    it('caps at maxDelayMs', () => {
      const delay = calculateBackoffDelay(10, 100, 1000);
      expect(delay).toBeLessThanOrEqual(2000); // 1000 + jitter(0-100)
    });
  });

  describe('retryWithBackoff', () => {
    it('succeeds on first attempt', async () => {
      const fn = vi.fn().mockResolvedValue('success');
      const result = await retryWithBackoff(fn, { maxAttempts: 3 });
      expect(result).toBe('success');
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('retries on failure and eventually succeeds', async () => {
      const fn = vi.fn()
        .mockRejectedValueOnce(new Error('ECONNREFUSED'))
        .mockResolvedValue('success');
      const result = await retryWithBackoff(fn, {
        maxAttempts: 3,
        baseDelayMs: 0,
        maxDelayMs: 100,
        retryableErrors: ['ECONNREFUSED'],
      });
      expect(result).toBe('success');
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it('throws when all attempts exhausted', async () => {
      const err = new Error('ECONNREFUSED');
      (err as any).code = 'ECONNREFUSED';
      const fn = vi.fn().mockRejectedValue(err);

      await expect(retryWithBackoff(fn, {
        maxAttempts: 3,
        baseDelayMs: 0,
        maxDelayMs: 100,
        retryableErrors: ['ECONNREFUSED'],
      })).rejects.toThrow('ECONNREFUSED');

      expect(fn).toHaveBeenCalledTimes(3);
    });

    it('does not retry non-retryable errors', async () => {
      const err = new Error('EACCES: permission denied');
      (err as any).code = 'EACCES';
      const fn = vi.fn().mockRejectedValue(err);

      await expect(retryWithBackoff(fn, {
        maxAttempts: 5,
        baseDelayMs: 0,
        maxDelayMs: 100,
        retryableErrors: ['ECONNREFUSED'],
      })).rejects.toThrow('EACCES');

      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('calls onRetry callback', async () => {
      const onRetry = vi.fn();
      const fn = vi.fn()
        .mockRejectedValueOnce(new Error('ECONNREFUSED'))
        .mockResolvedValue('success');

      await retryWithBackoff(fn, {
        maxAttempts: 3,
        baseDelayMs: 0,
        maxDelayMs: 100,
        retryableErrors: ['ECONNREFUSED'],
        onRetry,
      });

      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(onRetry).toHaveBeenCalledWith(1, expect.any(Error));
    });

    it('calls onExhausted when all attempts fail', async () => {
      const onExhausted = vi.fn();
      const err = new Error('ECONNREFUSED');
      (err as any).code = 'ECONNREFUSED';
      const fn = vi.fn().mockRejectedValue(err);

      await expect(retryWithBackoff(fn, {
        maxAttempts: 3,
        baseDelayMs: 0,
        maxDelayMs: 100,
        retryableErrors: ['ECONNREFUSED'],
        onExhausted,
      })).rejects.toThrow('ECONNREFUSED');

      expect(onExhausted).toHaveBeenCalledTimes(1);
      expect(onExhausted).toHaveBeenCalledWith(expect.any(Error));
    });

    it('uses default options when none provided', async () => {
      const fn = vi.fn()
        .mockRejectedValueOnce(new Error('ECONNREFUSED'))
        .mockResolvedValue('success');

      const result = await retryWithBackoff(fn);
      expect(result).toBe('success');
      expect(fn).toHaveBeenCalledTimes(2);
    });
  });

  describe('retrySyncWithBackoff', () => {
    it('succeeds on first attempt', () => {
      const fn = vi.fn().mockReturnValue('success');
      const result = retrySyncWithBackoff(fn, { maxAttempts: 3 });
      expect(result).toBe('success');
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('retries on failure and eventually succeeds', () => {
      const fn = vi.fn()
        .mockImplementationOnce(() => { throw new Error('ECONNREFUSED'); })
        .mockReturnValue('success');

      const result = retrySyncWithBackoff(fn, {
        maxAttempts: 3,
        baseDelayMs: 0,
        maxDelayMs: 100,
        retryableErrors: ['ECONNREFUSED'],
      });
      expect(result).toBe('success');
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it('throws when all attempts exhausted', () => {
      const err = new Error('ECONNREFUSED');
      (err as any).code = 'ECONNREFUSED';
      const fn = vi.fn().mockImplementation(() => { throw err; });

      expect(() => retrySyncWithBackoff(fn, {
        maxAttempts: 3,
        baseDelayMs: 0,
        maxDelayMs: 100,
        retryableErrors: ['ECONNREFUSED'],
      })).toThrow('ECONNREFUSED');

      expect(fn).toHaveBeenCalledTimes(3);
    });
  });
});
