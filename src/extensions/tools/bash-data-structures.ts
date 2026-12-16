/**
 * The bash-action executor's data structures: the result cache and the rate
 * limiter. Extracted from bash-actions.ts (Cycle 32).
 *
 * Both are bounded on purpose (FULL-ORDER §4.11 Unbounded Cache / §4.12 Sync
 * Rate Limiting): the cache has a size cap and a TTL per entry, and the bucket
 * refills on read (non-blocking) instead of sleeping.
 */

import type { BashResult } from './bash-action-types.js';

const DEFAULT_CACHE_MAX_SIZE = 1000;
const DEFAULT_CACHE_TTL_MS = 60000;

/** Per-action execution metrics (the `/bash stats` view). */
export interface Metrics {
  count: number;
  totalDuration: number;
  avgDuration: number;
  errors: number;
  lastError?: string;
  lastRun?: number;
}

interface CacheEntry {
  result: BashResult;
  expires: number;
}

export class SimpleLRUCache {
  private cache = new Map<string, CacheEntry>();
  private maxSize: number;
  private defaultTTL: number;
  constructor(maxSize: number = DEFAULT_CACHE_MAX_SIZE, defaultTTL: number = DEFAULT_CACHE_TTL_MS) {
    this.maxSize = maxSize;
    this.defaultTTL = defaultTTL;
  }
  get(key: string): BashResult | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expires) {
      this.cache.delete(key);
      return null;
    }
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.result;
  }
  set(key: string, result: BashResult, ttl?: number): void {
    if (ttl === 0) return;
    const expires = Date.now() + (ttl ?? this.defaultTTL);
    const entry: CacheEntry = { result, expires };
    if (this.cache.has(key)) this.cache.delete(key);
    if (this.cache.size >= this.maxSize) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey) this.cache.delete(firstKey);
    }
    this.cache.set(key, entry);
  }
  size(): number {
    return this.cache.size;
  }
  clear(): void {
    this.cache.clear();
  }
}

export class TokenBucket {
  private tokens: number;
  private lastRefill: number;
  private readonly capacity: number;
  private readonly refillRate: number;
  private readonly intervalMs: number;
  constructor(capacity: number, tokensPerInterval: number, intervalMs: number) {
    this.capacity = capacity;
    this.tokens = capacity;
    this.lastRefill = Date.now();
    this.refillRate = tokensPerInterval / intervalMs;
    this.intervalMs = intervalMs;
  }
  private refill(): void {
    const now = Date.now();
    const timePassed = now - this.lastRefill;
    if (timePassed > 0) {
      const tokensToAdd = timePassed * this.refillRate;
      this.tokens = Math.min(this.capacity, this.tokens + tokensToAdd);
      this.lastRefill = now;
    }
  }
  tryRemoveTokens(amount: number = 1): boolean {
    this.refill();
    if (this.tokens >= amount) {
      this.tokens -= amount;
      return true;
    }
    return false;
  }
}