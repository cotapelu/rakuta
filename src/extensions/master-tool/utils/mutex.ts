#!/usr/bin/env node

/**
 * Compatibility re-export (Cycle 42).
 *
 * This module used to hold a SECOND implementation of the async Mutex — 49
 * lines, no safety timeout, no waiter timeout, and no recovery from a lock
 * whose holder never released it (the queue would starve forever). The shared
 * implementation in `src/extensions/utils/mutex.ts` is a superset: everything
 * this one did, plus the waiter timeout, queue self-removal and the
 * force-unlock, plus `tryLock` which only this copy had.
 *
 * The import paths (`./utils/mutex.js` from state-manager, counter and
 * todo/manage) stay valid; every consumer now gets the one implementation.
 *
 * Measured before consolidating (§14 read → understand → isolate → test →
 * verify): no consumer holds the lock across anything longer than a small JSON
 * write, so the 30s safety timeout is three orders of magnitude above the real
 * critical-section duration; and no test depends on the absent-timeout
 * behaviour.
 */

import { Mutex } from "../../utils/mutex.js";

export { Mutex };