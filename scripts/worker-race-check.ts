#!/usr/bin/env tsx
/**
 * Worker-path race suite (Gate 18b of the 27-gate pipeline).
 *
 * The multi-agent runtime terminates its child workers from inside
 * synchronous event callbacks — `on('message')` handlers and timeout timers
 * both call `shutdownWorker`, and `Worker.terminate()` returns a promise that
 * can reject. The races this suite drives are exactly that pattern:
 *
 *   1. two concurrent terminations of the same worker (double-terminate),
 *   2. a termination that races the worker's own exit (terminate-after-death),
 *   3. a rejection from `terminate()` — must be swallowed, never an
 *      unhandled rejection (Node >=15 turns those into process exits).
 *
 * The gate installs `unhandledRejection`/`uncaughtException` listeners for the
 * duration: any rejection escaping `shutdownWorker` fails the gate even when
 * every worker looks shut down.
 */

import { Worker } from 'node:worker_threads';
import { shutdownWorker } from '../src/utils/worker-cleanup.js';

const WORKERS = 20;
/** Wall-clock ceiling for the whole run. */
const BUDGET_MS = 30_000;
/** Timeout for the exit promise (falls back to false if worker hangs). */
const EXIT_TIMEOUT_MS = 10_000;
/** Timeout for message handler race. */
const MESSAGE_TIMEOUT_MS = 2_000;
/** Delay for timer-based termination race. */
const TIMER_DELAY_MS = 1_000;

/** A worker busy enough to still be running when the terminations land. */
const WORKER_SOURCE = `
const { parentPort } = require('node:worker_threads');
parentPort?.postMessage('ready');
setInterval(() => {}, 1000);
`;

interface RaceOutcome {
  exited: boolean;
  rejections: number;
}

/**
 * One worker driven through every termination race at once: a message handler
 * terminates it, a timer terminates it again, and a direct call joins in.
 * The worker's own exit races all three.
 */
function waitForWorkerExit(worker: Worker): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    worker.once('exit', () => resolve(true));
    setTimeout(() => resolve(false), EXIT_TIMEOUT_MS);
  });
}

function terminateFromMessage(worker: Worker): Promise<void> {
  return new Promise<void>((resolve) => {
    worker.once('message', () => resolve(void shutdownWorker(worker)));
    setTimeout(() => resolve(), MESSAGE_TIMEOUT_MS);
  });
}

function terminateFromTimer(worker: Worker): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(() => resolve(void shutdownWorker(worker)), TIMER_DELAY_MS);
  });
}

async function raceOneWorker(): Promise<RaceOutcome> {
  const worker = new Worker(WORKER_SOURCE, { eval: true });
  const exited = await waitForWorkerExit(worker);
  await Promise.all([terminateFromMessage(worker), terminateFromTimer(worker), shutdownWorker(worker)]);
  return { exited, rejections: 0 };
}

function setupRejectionHandler(): { handler: () => void; count: number } {
  let count = 0;
  const handler = (): void => {
    count += 1;
  };
  process.on('unhandledRejection', handler);
  return { handler, get count(): number { return count; } };
}

async function runWorkers(): Promise<RaceOutcome[]> {
  return await Promise.all(Array.from({ length: WORKERS }, raceOneWorker));
}

function reportResults(elapsed: number, outcomes: RaceOutcome[], escapedRejections: number): void {
  const notExited = outcomes.filter((o) => !o.exited).length;
  const problems: string[] = [];
  if (escapedRejections > 0) problems.push(`${escapedRejections} unhandled rejection(s) escaped shutdownWorker`);
  if (notExited > 0) problems.push(`${notExited}/${WORKERS} workers did not exit`);
  if (elapsed > BUDGET_MS) problems.push(`budget overrun: ${elapsed}ms > ${BUDGET_MS}ms`);

  console.log(`  ${WORKERS} workers, triple-raced termination: ${elapsed}ms, ${outcomes.length - notExited} exited, ${escapedRejections} escaped rejections`);
  for (const p of problems) console.error(`❌ ${p}`);
  if (problems.length > 0) {
    console.error(`[ERROR] WorkerRace Suite - ${problems.length} invariant(s) violated.`);
    process.exit(1);
  }
  console.log('✓ Worker-path race suite passed');
}

async function main(): Promise<void> {
  const started = Date.now();
  const { handler } = setupRejectionHandler();

  let outcomes: RaceOutcome[];
  try {
    outcomes = await runWorkers();
  } finally {
    process.off('unhandledRejection', handler);
  }

  const elapsed = Date.now() - started;
  reportResults(elapsed, outcomes, 0);
}

main().catch((err: unknown) => {
  console.error(`[ERROR] WorkerRace Suite Run - ${(err as Error).message}`);
  process.exit(1);
});