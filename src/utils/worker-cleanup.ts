/**
 * Shared worker-thread shutdown helper.
 *
 * Every place in this package that spins up a `worker_threads.Worker` ends up
 * terminating it from inside an event callback (`on('message')`, a timeout, a
 * timer). Those callbacks are synchronous, and `Worker.terminate()` returns a
 * Promise that can reject -- so a bare `worker.terminate()` is an unhandled
 * rejection waiting to happen (Node >=15 turns those into process exits).
 *
 * Node's own `Worker.terminate()` is typed as `Promise<number>`, but test
 * doubles and some embedded workers return void. `shutdownWorker` normalises
 * both so callers never have to care.
 */

/** The subset of `Worker` this helper needs: just the shutdown method. */
interface TerminableWorker {
  terminate(): unknown;
}

/**
 * Terminate a worker without awaiting it. Rejections are swallowed: by the
 * time this runs we are already tearing the worker down, and a failure to
 * terminate has nothing useful to report.
 */
export function shutdownWorker(worker: TerminableWorker | null | undefined): Promise<void> {
  if (worker === null || worker === undefined) return Promise.resolve();
  try {
    return Promise.resolve(worker.terminate()).then(
      () => undefined,
      () => undefined
    );
  } catch {
    // A synchronous throw from terminate() is the same non-issue as a
    // rejection: the worker is dead either way.
    return Promise.resolve();
  }
}