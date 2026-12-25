import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Bulkhead, createBulkhead } from '../bulkhead.js';

describe('Bulkhead', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('basic execution', () => {
    it('executes function when under capacity', async () => {
      const bh = new Bulkhead({ maxConcurrency: 5, maxQueueSize: 10, name: 'test' });
      const fn = vi.fn().mockResolvedValue('success');
      const result = await bh.execute(fn);
      expect(result).toBe('success');
      expect(fn).toHaveBeenCalledTimes(1);
      expect(bh.getStats().currentConcurrency).toBe(0);
    });

    it('tracks concurrency during execution', async () => {
      const bh = new Bulkhead({ maxConcurrency: 5, maxQueueSize: 10, name: 'test' });
      let resolveFn: (() => void) | null = null;
      const promise = new Promise<void>((resolve) => { resolveFn = resolve; });
      const fn = vi.fn().mockReturnValue(promise);

      // Start execution (will block on promise)
      const execPromise = bh.execute(fn);

      // Wait a tick for semaphore to be acquired
      await new Promise((r) => setTimeout(r, 10));
      expect(bh.getStats().currentConcurrency).toBe(1);

      resolveFn!();
      await execPromise;
      expect(bh.getStats().currentConcurrency).toBe(0);
    });
  });

  describe('queue behavior', () => {
    it('rejects when at capacity and queue full', async () => {
      const bh = new Bulkhead({ maxConcurrency: 1, maxQueueSize: 1, name: 'test' });

      // Fill the semaphore
      let resolveFn: (() => void) | null = null;
      const blockingPromise = new Promise<void>((resolve) => { resolveFn = resolve; });
      bh.execute(() => blockingPromise);

      await new Promise((r) => setTimeout(r, 10));
      expect(bh.getStats().currentConcurrency).toBe(1);

      // Try to execute another - should queue
      const queuedPromise = bh.execute(() => Promise.resolve('queued'));

      // Try a third - should reject (queue full)
      await expect(bh.execute(() => Promise.reject(new Error('boom')))).rejects.toThrow('at capacity');
      expect(bh.getStats().totalRejections).toBe(1);

      resolveFn!();
      await blockingPromise;
      await queuedPromise;
    });

    it('queues when at capacity but queue has space', async () => {
      const bh = new Bulkhead({ maxConcurrency: 1, maxQueueSize: 5, name: 'test' });

      let resolveFn: (() => void) | null = null;
      const blockingPromise = new Promise<void>((resolve) => { resolveFn = resolve; });
      bh.execute(() => blockingPromise);

      await new Promise((r) => setTimeout(r, 10));

      // Queue a second execution
      const queued = bh.execute(() => Promise.resolve('queued-result'));

      await new Promise((r) => setTimeout(r, 10));
      expect(bh.getStats().currentQueueSize).toBe(1);

      resolveFn!();
      await blockingPromise;
      const result = await queued;
      expect(result).toBe('queued-result');
    });
  });

  describe('stats', () => {
    it('tracks total executions', async () => {
      const bh = new Bulkhead({ maxConcurrency: 5, maxQueueSize: 10, name: 'stats-test' });
      await bh.execute(() => Promise.resolve('a'));
      await bh.execute(() => Promise.resolve('b'));
      await bh.execute(() => Promise.resolve('c'));
      expect(bh.getStats().totalExecutions).toBe(3);
    });

    it('tracks rejections', async () => {
      const bh = new Bulkhead({ maxConcurrency: 1, maxQueueSize: 0, name: 'stats-test' });

      let resolveFn: (() => void) | null = null;
      const blockingPromise = new Promise<void>((resolve) => { resolveFn = resolve; });
      bh.execute(() => blockingPromise);

      await new Promise((r) => setTimeout(r, 10));

      await expect(bh.execute(() => Promise.reject(new Error('boom')))).rejects.toThrow();
      expect(bh.getStats().totalRejections).toBe(1);

      resolveFn!();
      await blockingPromise;
    });
  });

  describe('createBulkhead convenience', () => {
    it('creates a bulkhead instance', () => {
      const bh = createBulkhead({ maxConcurrency: 3, maxQueueSize: 5 });
      expect(bh).toBeInstanceOf(Bulkhead);
      expect(bh.getStats().maxConcurrency).toBe(3);
      expect(bh.getStats().maxQueueSize).toBe(5);
    });
  });

  describe('queue timeout', () => {
    it('rejects queued task after queueTimeoutMs', async () => {
      const bh = new Bulkhead({ maxConcurrency: 1, maxQueueSize: 5, queueTimeoutMs: 50, name: 'timeout-test' });

      let resolveFn: (() => void) | null = null;
      const blockingPromise = new Promise<void>((resolve) => { resolveFn = resolve; });
      bh.execute(() => blockingPromise);

      await new Promise((r) => setTimeout(r, 10));

      // Queue a task that will time out
      await expect(bh.execute(() => Promise.resolve('never'))).rejects.toThrow('queue timeout');
      expect(bh.getStats().totalTimeouts).toBe(1);

      resolveFn!();
      await blockingPromise;
    });
  });

  describe('maxQueueSize zero', () => {
    it('rejects immediately when maxQueueSize is 0 and at capacity', async () => {
      const bh = new Bulkhead({ maxConcurrency: 1, maxQueueSize: 0, name: 'no-queue' });

      let resolveFn: (() => void) | null = null;
      const blockingPromise = new Promise<void>((resolve) => { resolveFn = resolve; });
      bh.execute(() => blockingPromise);

      await new Promise((r) => setTimeout(r, 10));

      await expect(bh.execute(() => Promise.resolve('queued'))).rejects.toThrow('at capacity');
      expect(bh.getStats().totalRejections).toBe(1);

      resolveFn!();
      await blockingPromise;
    });
  });

  describe('queued task error path', () => {
    it('rejects when queued function throws', async () => {
      const bh = new Bulkhead({ maxConcurrency: 1, maxQueueSize: 5, name: 'error-queue' });

      let resolveFn: (() => void) | null = null;
      const blockingPromise = new Promise<void>((resolve) => { resolveFn = resolve; });
      bh.execute(() => blockingPromise);

      await new Promise((r) => setTimeout(r, 10));

      const queued = bh.execute(() => Promise.reject(new Error('queued error')));

      // Release the blocker so the queued task can run
      resolveFn!();
      await blockingPromise;

      await expect(queued).rejects.toThrow('queued error');
    });
  });
});
