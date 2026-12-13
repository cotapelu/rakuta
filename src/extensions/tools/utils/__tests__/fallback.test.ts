import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Fallback, createFallback } from '../fallback.js';

describe('Fallback', () => {
  describe('static strategy', () => {
    it('returns static fallback value on failure', async () => {
      const fb = new Fallback<string>({ strategy: 'static', staticValue: 'fallback' });
      const fn = vi.fn().mockRejectedValue(new Error('fail'));
      const result = await fb.execute(fn);
      expect(result.source).toBe('fallback');
      expect(result.strategy).toBe('static');
      expect(result.value).toBe('fallback');
    });

    it('returns primary value on success', async () => {
      const fb = new Fallback<string>({ strategy: 'static', staticValue: 'fallback' });
      const fn = vi.fn().mockResolvedValue('primary');
      const result = await fb.execute(fn);
      expect(result.source).toBe('primary');
      expect(result.value).toBe('primary');
    });
  });

  describe('defaultValue strategy', () => {
    it('returns default value on failure', async () => {
      const fb = new Fallback<number>({ strategy: 'defaultValue', defaultValue: 42 });
      const fn = vi.fn().mockRejectedValue(new Error('fail'));
      const result = await fb.execute(fn);
      expect(result.value).toBe(42);
      expect(result.source).toBe('fallback');
    });
  });

  describe('emptyList strategy', () => {
    it('returns empty array on failure', async () => {
      const fb = new Fallback<string[]>({ strategy: 'emptyList' });
      const fn = vi.fn().mockRejectedValue(new Error('fail'));
      const result = await fb.execute(fn);
      expect(result.value).toEqual([]);
      expect(result.source).toBe('fallback');
    });
  });

  describe('cached strategy', () => {
    it('returns cached value on failure', async () => {
      const cache = new Map<string, string>([['key1', 'cached-value']]);
      const fb = new Fallback<string>({ strategy: 'cached', cache, cacheKey: 'key1' });
      const fn = vi.fn().mockRejectedValue(new Error('fail'));
      const result = await fb.execute(fn);
      expect(result.value).toBe('cached-value');
      expect(result.source).toBe('fallback');
    });

    it('returns fallbackValue when cache miss', async () => {
      const cache = new Map<string, string>();
      const fb = new Fallback<string>({ strategy: 'cached', cache, cacheKey: 'missing' });
      const fn = vi.fn().mockRejectedValue(new Error('fail'));
      const result = await fb.execute(fn, 'fallback-value');
      expect(result.value).toBe('fallback-value');
    });
  });

  describe('degradedMode strategy', () => {
    it('returns degraded message on failure', async () => {
      const fb = new Fallback<string>({ strategy: 'degradedMode', degradedMessage: 'Service degraded' });
      const fn = vi.fn().mockRejectedValue(new Error('fail'));
      const result = await fb.execute(fn);
      expect(result.value).toBe('Service degraded');
      expect(result.source).toBe('fallback');
    });
  });

  describe('createFallback convenience', () => {
    it('creates a fallback instance', () => {
      const fb = createFallback<string>({ strategy: 'static', staticValue: 'x' });
      expect(fb).toBeInstanceOf(Fallback);
    });
  });
});
