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

  describe('executeSync', () => {
    it('returns primary value on success', async () => {
      const fb = new Fallback<string>({ strategy: 'static', staticValue: 'fallback' });
      const fn = vi.fn().mockReturnValue('primary');
      const result = fb.executeSync(fn);
      expect(result.source).toBe('primary');
      expect(result.value).toBe('primary');
      expect(result.strategy).toBe('primary');
    });

    it('returns static fallback value on failure', async () => {
      const fb = new Fallback<string>({ strategy: 'static', staticValue: 'fallback' });
      const fn = vi.fn().mockImplementation(() => { throw new Error('fail'); });
      const result = fb.executeSync(fn);
      expect(result.source).toBe('fallback');
      expect(result.strategy).toBe('static');
      expect(result.value).toBe('fallback');
    });

    it('returns defaultValue on failure', async () => {
      const fb = new Fallback<number>({ strategy: 'defaultValue', defaultValue: 42 });
      const fn = vi.fn().mockImplementation(() => { throw new Error('fail'); });
      const result = fb.executeSync(fn);
      expect(result.value).toBe(42);
      expect(result.source).toBe('fallback');
    });

    it('returns empty array on failure (emptyList)', async () => {
      const fb = new Fallback<string[]>({ strategy: 'emptyList' });
      const fn = vi.fn().mockImplementation(() => { throw new Error('fail'); });
      const result = fb.executeSync(fn);
      expect(result.value).toEqual([]);
      expect(result.source).toBe('fallback');
    });

    it('returns fallbackValue argument on cache miss (cached)', async () => {
      const cache = new Map<string, string>();
      const fb = new Fallback<string>({ strategy: 'cached', cache, cacheKey: 'missing' });
      const fn = vi.fn().mockImplementation(() => { throw new Error('fail'); });
      const result = fb.executeSync(fn, 'fallback-value');
      expect(result.value).toBe('fallback-value');
    });

    it('returns cached value on failure (cached)', async () => {
      const cache = new Map<string, string>([['key1', 'cached-value']]);
      const fb = new Fallback<string>({ strategy: 'cached', cache, cacheKey: 'key1' });
      const fn = vi.fn().mockImplementation(() => { throw new Error('fail'); });
      const result = fb.executeSync(fn);
      expect(result.value).toBe('cached-value');
      expect(result.source).toBe('fallback');
    });

    it('returns degradedMessage on failure (degradedMode)', async () => {
      const fb = new Fallback<string>({ strategy: 'degradedMode', degradedMessage: 'Service degraded' });
      const fn = vi.fn().mockImplementation(() => { throw new Error('fail'); });
      const result = fb.executeSync(fn);
      expect(result.value).toBe('Service degraded');
      expect(result.source).toBe('fallback');
    });
  });

  describe('setCache / getFromCache', () => {
    it('stores and retrieves a value', async () => {
      const fb = new Fallback<string>({ strategy: 'static', staticValue: 'x' });
      fb.setCache('key', 'value');
      expect(fb.getFromCache('key')).toBe('value');
      expect(fb.getFromCache('missing')).toBeUndefined();
    });
  });

  describe('getFallbackValue edge cases', () => {
    it('returns fallbackValue when cacheKey is empty string', async () => {
      const cache = new Map<string, string>([['key1', 'cached-value']]);
      const fb = new Fallback<string>({ strategy: 'cached', cache, cacheKey: '' });
      const fn = vi.fn().mockRejectedValue(new Error('fail'));
      const result = await fb.execute(fn, 'fallback-value');
      expect(result.value).toBe('fallback-value');
    });

    it('returns fallbackValue for unknown strategy', async () => {
      const fb = new Fallback<string>({ strategy: 'unknown' as any });
      const fn = vi.fn().mockRejectedValue(new Error('fail'));
      const result = await fb.execute(fn, 'fallback-value');
      expect(result.value).toBe('fallback-value');
    });
  });
});
