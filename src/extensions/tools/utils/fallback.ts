#!/usr/bin/env node
/**
 * Fallback Pattern
 *
 * Provides fallback strategies when a primary operation fails.
 * Follows Universal App Engine §12 Resilience patterns:
 *   - StaticFallback: Return a static default value
 *   - CachedFallback: Return a cached value
 *   - EmptyListFallback: Return a empty list/array
 *   - DefaultValueFallback: Return a configured default value
 *   - DegradedModeFallback: Return a degraded response indicating reduced functionality
 *
 * Usage:
 *   const fallback = new Fallback<string>({
 *     strategy: 'defaultValue',
 *     defaultValue: 'fallback-value',
 *   });
 *   const result = await fallback.execute(() => flakyOperation());
 */

export interface FallbackOptions<T> {
  /** Fallback strategy to use */
  strategy: 'static' | 'cached' | 'emptyList' | 'defaultValue' | 'degradedMode';
  /** Static value to return (for 'static' strategy) */
  staticValue?: T;
  /** Default value to return (for 'defaultValue' strategy) */
  defaultValue?: T;
  /** Cache to read from (for 'cached' strategy) */
  cache?: Map<string, T>;
  /** Cache key (for 'cached' strategy) */
  cacheKey?: string;
  /** Degraded mode message */
  degradedMessage?: string;
}

/** Result of a fallback operation */
export interface FallbackResult<T> {
  value: T;
  source: 'primary' | 'fallback';
  strategy: string;
}

/**
 * Fallback pattern implementation.
 * When a primary operation fails, returns a fallback value instead of throwing.
 */
export class Fallback<T> {
  private options: FallbackOptions<T>;
  private cache: Map<string, T>;

  constructor(options: FallbackOptions<T>) {
    this.options = options;
    this.cache = options.cache ?? new Map<string, T>();
  }

  /**
   * Execute a function with fallback. If the function throws, return a fallback value.
   */
  async execute(fn: () => Promise<T>, fallbackValue?: T): Promise<FallbackResult<T>> {
    try {
      const value = await fn();
      return { value, source: 'primary', strategy: 'primary' };
    } catch {
      const fallback = this.getFallbackValue(fallbackValue);
      return { value: fallback, source: 'fallback', strategy: this.options.strategy };
    }
  }

  /**
   * Execute synchronously with fallback.
   */
  executeSync(fn: () => T, fallbackValue?: T): FallbackResult<T> {
    try {
      const value = fn();
      return { value, source: 'primary', strategy: 'primary' };
    } catch {
      const fallback = this.getFallbackValue(fallbackValue);
      return { value: fallback, source: 'fallback', strategy: this.options.strategy };
    }
  }

  private getFallbackValue(fallbackValue?: T): T {
    switch (this.options.strategy) {
      case 'static':
        return this.options.staticValue as T;
      case 'defaultValue':
        return this.options.defaultValue as T;
      case 'emptyList':
        return [] as T;
      case 'degradedMode':
        return this.options.degradedMessage as T;
      case 'cached':
        if (this.options.cacheKey !== undefined && this.options.cacheKey !== '' && this.cache.has(this.options.cacheKey)) {
          return (this.cache.get(this.options.cacheKey) ?? fallbackValue) as T;
        }
        return fallbackValue as T;
      default:
        return fallbackValue as T;
    }
  }

  /**
   * Store a value in the cache for future fallback use.
   */
  setCache(key: string, value: T): void {
    this.cache.set(key, value);
  }

  /**
   * Get a value from the cache.
   */
  getFromCache(key: string): T | undefined {
    return this.cache.get(key);
  }
}

/**
 * Convenience function to create a fallback wrapper.
 */
export function createFallback<T>(options: FallbackOptions<T>): Fallback<T> {
  return new Fallback<T>(options);
}

export default { Fallback, createFallback };
