/**
 * Async Mutex - Simple reentrancy-safe lock for async operations
 *
 * Provides a clean way to serialize async operations and prevent race conditions.
 * Usage:
 *   const mutex = new Mutex();
 *   const release = await mutex.lock();
 *   try {
 *     // critical section
 *   } finally {
 *     release();
 *   }
 */

/** Default safety timeout: a lock nobody releases cannot starve the queue forever. */
const LOCK_TIMEOUT_MS = 30_000;

export class Mutex {
  private locked = false;
  private queue: Array<() => void> = [];
  private lockTimeout: ReturnType<typeof setTimeout> | null = null;

  /**
   * Acquire the lock.
   * If available, returns release function immediately.
   * If locked, returns a promise that resolves when lock becomes available.
   * Includes a safety timeout to prevent permanent lock starvation.
   */
  async lock(timeoutMs: number = LOCK_TIMEOUT_MS): Promise<() => void> {
    if (!this.locked) {
      this.locked = true;
      this.armTimeout(timeoutMs);
      return () => this.unlock();
    }
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.queue.indexOf(wrapped);
        if (idx >= 0) this.queue.splice(idx, 1);
        reject(new Error('Mutex lock timeout'));
      }, timeoutMs);
      const wrapped = () => {
        clearTimeout(timer);
        resolve(() => this.unlock());
      };
      this.queue.push(wrapped);
    });
  }

/**
   * Non-blocking attempt: takes the lock when free, reports `false` otherwise.
   *
   * Cycle 42: added when the two Mutex implementations were consolidated — this
   * was the only API the discarded copy had that this one did not, and two test
   * files exercise it. It keeps the original observable contract (a boolean, no
   * release handle) because that is what those callers assert.
   *
   * Unlike `lock()` it arms the safety timer too, so a caller that takes the
   * lock this way and never releases it is still recovered by the force-unlock
   * instead of starving the queue forever — the discarded implementation had no
   * such recovery at all.
   */
  tryLock(): boolean {
    if (this.locked) return false;
    this.locked = true;
    this.armTimeout(LOCK_TIMEOUT_MS);
    return true;
  }

  private armTimeout(ms: number): void {
    if (this.lockTimeout) clearTimeout(this.lockTimeout);
    this.lockTimeout = setTimeout(() => {
      // Force unlock if holder never released
      if (this.locked) {
        this.locked = false;
        if (this.queue.length > 0) {
          const next = this.queue.shift();
          if (next) next();
        }
      }
    }, ms);
  }

  private unlock(): void {
    if (this.lockTimeout) {
      clearTimeout(this.lockTimeout);
      this.lockTimeout = null;
    }
    if (this.queue.length > 0) {
      const next = this.queue.shift();
      if (next) next();
      // The named constant, not a second copy of the number (Cycle 41: the
      // duplicated literal is what the mutation gate flagged as an undefended
      // decision — one source of truth means one decision to defend).
      this.armTimeout(LOCK_TIMEOUT_MS);
    } else {
      this.locked = false;
    }
  }
}

