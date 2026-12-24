#!/usr/bin/env node
/**
 * Bulkhead Pattern
 *
 * Isolates resource pools so that failure in one doesn't cascade to others.
 * Follows Universal App Engine §12 Resilience patterns:
 *   - Semaphore-based isolation
 *   - Max concurrent calls per resource pool
 *   - Queue with optional wait timeout
 *
 * Usage:
 *   const bulkhead = new Bulkhead({ maxConcurrency: 10, maxQueueSize: 100 });
 *   const result = await bulkhead.execute(() => db.query());
 */

export interface BulkheadOptions {
  /** Maximum concurrent executions (default: 10) */
  maxConcurrency?: number;
  /** Maximum queue size (default: 100). Set to 0 for no queue (reject immediately if at capacity) */
  maxQueueSize?: number;
  /** Timeout in ms for waiting in queue (default: 5000) */
  queueTimeoutMs?: number;
  /** Name for debugging/logging */
  name?: string;
}

const DEFAULT_MAX_CONCURRENCY = 10;
const DEFAULT_MAX_QUEUE_SIZE = 100;
const DEFAULT_QUEUE_TIMEOUT_MS = 5000;
const DEFAULT_BULKHEAD_NAME = 'bulkhead';

export interface BulkheadStats {
  name: string;
  maxConcurrency: number;
  maxQueueSize: number;
  currentConcurrency: number;
  currentQueueSize: number;
  totalExecutions: number;
  totalRejections: number;
  totalTimeouts: number;
}

type QueuedTask<T> = {
  fn: () => Promise<T>;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timeoutId: NodeJS.Timeout;
};

/**
 * Bulkhead pattern - isolates resource pools to prevent cascading failures.
 */
export class Bulkhead {
  private options: Required<BulkheadOptions>;
  private semaphore: number;
  private queue: QueuedTask<unknown>[];
  private stats: BulkheadStats;

  constructor(options: BulkheadOptions = {}) {
    this.options = {
      maxConcurrency: options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY,
      maxQueueSize: options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE,
      queueTimeoutMs: options.queueTimeoutMs ?? DEFAULT_QUEUE_TIMEOUT_MS,
      name: options.name ?? DEFAULT_BULKHEAD_NAME,
    };
    this.semaphore = 0;
    this.queue = [];
    this.stats = {
      name: this.options.name,
      maxConcurrency: this.options.maxConcurrency,
      maxQueueSize: this.options.maxQueueSize,
      currentConcurrency: 0,
      currentQueueSize: 0,
      totalExecutions: 0,
      totalRejections: 0,
      totalTimeouts: 0,
    };
  }

  /**
   * Execute a function within the bulkhead. If at capacity, either queue or reject.
   */
  async execute<T>(fn: () => Promise<T>): Promise<T> {
    // Fast path: have capacity
    if (this.semaphore < this.options.maxConcurrency) {
      return await this.runWithSlot(fn);
    }

    // At capacity - try to queue
    if (this.options.maxQueueSize === 0 || this.queue.length >= this.options.maxQueueSize) {
      this.stats.totalRejections++;
      this.stats.currentQueueSize = this.queue.length;
      throw new Error(
        `Bulkhead '${this.options.name}' at capacity: ${this.semaphore}/${this.options.maxConcurrency} concurrent, queue full`
      );
    }

    // Queue the request
    return await this.enqueue(fn);
  }

  /** Run under a slot, releasing it on both the success and failure paths. */
  private async runWithSlot<T>(fn: () => Promise<T>): Promise<T> {
    this.acquireSlot();
    try {
      const result = await fn();
      this.releaseSlot();
      return result;
    } catch (err) {
      this.releaseSlot();
      throw err;
    }
  }

  /** Queue the request with a timeout that unqueues and rejects on expiry. */
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const queueItem: QueuedTask<T> = {
        fn,
        resolve: resolve as (value: unknown) => void,
        reject,
        timeoutId: setTimeout(() => {
          const idx = this.queue.indexOf(queueItem);
          if (idx !== -1) {
            this.queue.splice(idx, 1);
            this.stats.currentQueueSize = this.queue.length;
            this.stats.totalTimeouts++;
            reject(new Error(`Bulkhead '${this.options.name}' queue timeout after ${this.options.queueTimeoutMs}ms`));
          }
        }, this.options.queueTimeoutMs),
      };
      this.queue.push(queueItem);
      this.stats.currentQueueSize = this.queue.length;
    });
  }

  /**
   * Acquire a slot synchronously (fast path - no queueing).
   */
  private acquireSlot(): void {
    this.semaphore++;
    this.stats.currentConcurrency = this.semaphore;
    this.stats.totalExecutions++;
  }

  /**
   * Release a slot in the semaphore.
   */
  private releaseSlot(): void {
    if (this.semaphore > 0) {
      this.semaphore--;
      this.stats.currentConcurrency = this.semaphore;
    }

    // Process next item in queue
    this.processQueue();
  }

  /**
   * Process the next item in the queue.
   */
  private processQueue(): void {
    if (this.queue.length === 0 || this.semaphore >= this.options.maxConcurrency) {
      return;
    }

    const next = this.queue.shift();
    if (next === undefined) return;
    this.stats.currentQueueSize = this.queue.length;

    this.semaphore++;
    this.stats.currentConcurrency = this.semaphore;
    this.stats.totalExecutions++;

    // Execute the queued function
    this.runQueued(next);
  }

  /** Run a dequeued task, releasing its slot whichever way it settles. */
  private runQueued<T>(task: QueuedTask<T>): void {
    task.fn().then(
      (value) => {
        this.releaseSlot();
        task.resolve(value);
      },
      (err: Error) => {
        this.releaseSlot();
        task.reject(err);
      },
    );
  }

  /**
   * Get current stats.
   */
  getStats(): BulkheadStats {
    return { ...this.stats };
  }

  /**
   * Reset stats.
   */
  resetStats(): void {
    this.stats = {
      name: this.options.name,
      maxConcurrency: this.options.maxConcurrency,
      maxQueueSize: this.options.maxQueueSize,
      currentConcurrency: this.semaphore,
      currentQueueSize: this.queue.length,
      totalExecutions: 0,
      totalRejections: 0,
      totalTimeouts: 0,
    };
  }
}

/**
 * Convenience function to create a bulkhead.
 */
export function createBulkhead(options: BulkheadOptions = {}): Bulkhead {
  return new Bulkhead(options);
}

export default { Bulkhead, createBulkhead };
