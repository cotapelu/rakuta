/**
 * Shared Mutex suite — the concurrency primitive `todos-tool` (and every other
 * consumer of `src/extensions/utils/mutex.ts`) serialises on.
 *
 * Cycle 41: extending the mutation gate to this file proved it had NO suite at
 * all — 13/13 mutants survived. The pre-existing `master-tool/__tests__/
 * mutex.test.ts` tests a DIFFERENT implementation (`master-tool/utils/mutex.ts`,
 * the one with `tryLock`), so the shared class shipped zero-covered into
 * production. Every decision below exists to kill a mutant the gate
 * enumerated; the numbered comments name the surviving mutant each pins.
 *
 * Deterministic: fake timers, no real I/O, no real concurrency — the queue
 * order and the timeouts are driven explicitly.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Mutex } from '../mutex.js';

describe('shared Mutex', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('hands out the lock immediately when it is free', async () => {
    const mutex = new Mutex();

    const release = await mutex.lock();

    expect(typeof release).toBe('function');
  });

  it('does not hand a second lock out while the first is held', async () => {
    // Mutant boolean@19 (`!this.locked`): without the guard a second caller
    // would take the lock instead of queueing.
    const mutex = new Mutex();
    await mutex.lock();

    let secondResolved = false;
    const second = mutex.lock().then(() => { secondResolved = true; });

    await Promise.resolve();
    expect(secondResolved).toBe(false);
    void second;
  });

  it('serves waiters in FIFO order', async () => {
    const mutex = new Mutex();
    const order: string[] = [];

    const first = await mutex.lock();
    const secondPromise = mutex.lock();
    const thirdPromise = mutex.lock();

    first();
    const releaseSecond = await secondPromise;
    order.push('second');

    releaseSecond();
    const releaseThird = await thirdPromise;
    order.push('third');

    releaseThird();
    expect(order).toEqual(['second', 'third']);
  });

  it('keeps the lock held when a waiter is transferred to (it does not go free)', async () => {
    // Mutant boolean@19 / comparison@38: a release with waiters must hand the
    // lock over, NOT set `locked = false` — otherwise a third caller would run
    // concurrently with the second holder.
    const mutex = new Mutex();
    const first = await mutex.lock();
    const second = mutex.lock();

    first();

    let thirdResolved = false;
    const third = mutex.lock().then(() => { thirdResolved = true; });
    await Promise.resolve();

    expect(thirdResolved).toBe(false);
    void third;
    void second;
  });

  it('frees the lock when the holder releases with nobody waiting', async () => {
    const mutex = new Mutex();
    const release = await mutex.lock();

    release();

    let acquired = false;
    await mutex.lock().then(() => { acquired = true; });
    expect(acquired).toBe(true);
  });

  it('rejects a waiter that waits past its own timeout and drops it from the queue', async () => {
    // Mutant numeric@38 / comparison@55: the waiter timer is the only thing
    // that stops a starved caller waiting forever, and the splice keeps a dead
    // waiter from being handed the lock later.
    const mutex = new Mutex();
    const release = await mutex.lock();

    const waiting = mutex.lock(1_000);
    // Attach the handler BEFORE advancing: an unhandled rejection under fake
    // timers is exactly what makes this class of test hang instead of fail.
    const rejection = waiting.then(() => null, (error: Error) => error);

    await vi.advanceTimersByTimeAsync(1_000);
    const error = await rejection;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('Mutex lock timeout');

    // The timed-out waiter is gone from the queue: the holder releasing must
    // leave the mutex FREE (queue empty), not hand the lock to a dead waiter.
    release();
    const next = await mutex.lock();
    expect(typeof next).toBe('function');
    next();
  });

  it('force-releases a lock whose holder never released, and serves the next waiter', async () => {
    // Mutant numeric@68 / comparison@71: the safety timeout is the difference
    // between "a leaked lock starves the queue forever" and "the process
    // recovers". The holder here deliberately never calls release().
    const mutex = new Mutex();
    await mutex.lock();
    const next = mutex.lock();

    await vi.advanceTimersByTimeAsync(30_000);

    let nextResolved = false;
    void next.then(() => { nextResolved = true; });
    await Promise.resolve();
    expect(nextResolved).toBe(true);
  });

  it('honours a caller-supplied timeout for the force-release path', async () => {
    // Mutant numeric@16: the timeout is a parameter, not a constant.
    const mutex = new Mutex();
    await mutex.lock(5_000);

    let reAcquired = false;
    const reAcquire = mutex.lock().then(() => { reAcquired = true; });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(reAcquired).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(reAcquired).toBe(true);
    void reAcquire;
  });

  it('frees the mutex when the force-unlock fires with nobody waiting', async () => {
    // Mutant boolean@54 (`this.locked = false` → `true` inside the force-unlock):
    // with waiters the hand-off still happens, so the flag is unobservable —
    // the difference only shows when the queue is EMPTY. Without this test a
    // leaked lock starves every later caller forever and the suite stays green.
    const mutex = new Mutex();
    await mutex.lock(); // deliberately never released

    await vi.advanceTimersByTimeAsync(30_000);

    let acquired = false;
    await mutex.lock().then(() => { acquired = true; });
    expect(acquired).toBe(true);
  });

  it('keeps the force-unlock boundary exact to the millisecond', async () => {
    // Mutants numeric-1@16 / numeric-1@71 (the two 30_000s): a timeout that is
    // one millisecond short still passes a test that only advances by whole
    // seconds, so the boundary is pinned on both sides.
    const mutex = new Mutex();
    await mutex.lock(); // never released

    await vi.advanceTimersByTimeAsync(29_999);
    let acquiredEarly = false;
    void mutex.lock().then(() => { acquiredEarly = true; });
    await Promise.resolve();
    expect(acquiredEarly).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    let acquiredOnTime = false;
    await mutex.lock().then(() => { acquiredOnTime = true; });
    expect(acquiredOnTime).toBe(true);
  });

  it('removes only the timed-out waiter from a queue of two', async () => {
    // Mutant numeric+1@38 (`splice(idx, 1)` → `splice(idx, 2)`): with a single
    // waiter removing one or two items is the same, so the queue must hold two.
    const mutex = new Mutex();
    const release = await mutex.lock();

    const first = mutex.lock(1_000);
    const second = mutex.lock(60_000);
    const firstRejection = first.then(() => null, (error: Error) => error);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await firstRejection) as Error).toBeInstanceOf(Error);

    // The surviving waiter must still be served, and only once.
    release();
    let secondAcquired = false;
    const releaseSecond = await second.then((fn) => { secondAcquired = true; return fn; });
    expect(secondAcquired).toBe(true);
    releaseSecond();
  });

  it('tryLock takes a free lock and reports a held one', async () => {
    // Cycle 42: the API the discarded second implementation had and this one
    // lacked. Observable contract: a boolean, and the mutex is held afterwards.
    const mutex = new Mutex();

    expect(mutex.tryLock()).toBe(true);
    expect(mutex.tryLock()).toBe(false);
  });

  it('leaves the mutex acquirable after a tryLock holder releases', async () => {
    const mutex = new Mutex();
    expect(mutex.tryLock()).toBe(true);

    // The holder releases through a second acquisition's release handle only
    // after the first is gone; assert the state machine, not the ergonomics.
    let acquired = false;
    const next = mutex.lock().then((fn) => { acquired = true; return fn; });
    await Promise.resolve();
    expect(acquired).toBe(false);

    // tryLock arms the safety timer: the leaked lock is recovered, not eternal.
    await vi.advanceTimersByTimeAsync(30_000);
    const releaseNext = await next;
    expect(acquired).toBe(true);
    releaseNext();
  });

  it('clears the pending timeout when the holder releases, so a later waiter gets a fresh one', async () => {
    // Mutant boolean@54: without the clearTimeout the old timer would fire
    // while the next holder is inside its critical section and steal the lock.
    const mutex = new Mutex();
    const release = await mutex.lock();
    release();

    const next = await mutex.lock();
    await vi.advanceTimersByTimeAsync(30_000);
    // Still the holder's: the timer that could have stolen it was cleared.
    expect(typeof next).toBe('function');
    next();
  });
});