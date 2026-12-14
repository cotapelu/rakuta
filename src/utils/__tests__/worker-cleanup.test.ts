/**
 * worker-cleanup tests: every place a worker is terminated from inside a
 * synchronous event callback ends up here, so the swallow-and-resolve
 * contract is what keeps Node from exiting on an unhandled rejection.
 *
 * Mock doubles drive every branch; one REAL worker_threads integration test
 * proves the helper works against Node's actual Worker (its typing is the
 * reason the helper exists).
 */
import { describe, it, expect, vi } from 'vitest';
import { shutdownWorker } from '../worker-cleanup.js';

describe('shutdownWorker', () => {
  it('resolves without terminating when there is no worker', async () => {
    await expect(shutdownWorker(null)).resolves.toBeUndefined();
    await expect(shutdownWorker(undefined)).resolves.toBeUndefined();
  });

  it('resolves after a terminate() that returns a promise', async () => {
    const terminate = vi.fn(async () => 0);
    await expect(shutdownWorker({ terminate })).resolves.toBeUndefined();
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  it('swallows a terminate() rejection (the Node-exit case)', async () => {
    const terminate = vi.fn(async () => {
      throw new Error('terminate failed');
    });
    await expect(shutdownWorker({ terminate })).resolves.toBeUndefined();
  });

  it('handles a terminate() that returns void (test doubles, embedded workers)', async () => {
    const terminate = vi.fn(() => undefined);
    await expect(shutdownWorker({ terminate })).resolves.toBeUndefined();
  });

  it('swallows a synchronous throw from terminate()', async () => {
    const terminate = vi.fn(() => {
      throw new Error('sync boom');
    });
    await expect(shutdownWorker({ terminate })).resolves.toBeUndefined();
  });

  it('is safe to call twice (the double-terminate race pattern)', async () => {
    const terminate = vi.fn(async () => 0);
    const worker = { terminate };
    await Promise.all([shutdownWorker(worker), shutdownWorker(worker)]);
    expect(terminate).toHaveBeenCalledTimes(2);
  });
});

describe('shutdownWorker against a real Worker', () => {
  it('terminates a live worker and resolves', async () => {
    const { Worker } = await import('node:worker_threads');
    // A worker that would outlive the test (and keep the event loop alive)
    // if the helper failed to terminate it.
    const worker = new Worker('setTimeout(() => {}, 60000);', { eval: true });
    const exited = new Promise((resolve) => worker.once('exit', resolve));

    await expect(shutdownWorker(worker)).resolves.toBeUndefined();

    // The real assertion: the worker actually exited.
    await expect(exited).resolves.toBeDefined();
  });
});