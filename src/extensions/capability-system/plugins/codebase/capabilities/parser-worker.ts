import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { Worker } from "worker_threads";

/** Timeout of a single parser worker. */
const PARSER_TIMEOUT_MS = 10_000;

/**
 * Worker script name, and where the bundler puts this module relative to it.
 *
 * `scripts/copy-runtime-assets.ts` mirrors the source tree into `dist/`, so the
 * worker lands at
 * `dist/extensions/capability-system/plugins/codebase/capabilities/parserWorker.js`.
 * In the source tree it sits next to this file, plain and simple.
 *
 * The catch is that this module is both a build entry (the `plugins` glob that
 * picks up every `.ts` file below `plugins/`) and
 * an import target, so the bundler hoists its implementation into a shared
 * chunk at the `dist/` root and turns the co-located entry into a one-line
 * re-export stub. `import.meta.url` inside the chunk therefore resolves to
 * `dist/`, not to the capabilities directory, and the sibling path the previous
 * implementation relied on (`dist/parserWorker.js`) does not exist. Resolving
 * against the dirname alone silently broke every capability that parses — and
 * because the failure surfaces as a worker error, `analyze_file` in particular
 * looked like it had merely parsed nothing.
 */
export const WORKER_FILENAME = "parserWorker.js";
export const CAPABILITY_WORKER_SUBPATH = "extensions/capability-system/plugins/codebase/capabilities";

/** First successful resolution, so the candidate scan runs at most once. */
let resolvedWorkerPath: string | undefined;

/** Resolve the parsed AST or reject with the parser error. */
function resolveOrReject(
  msg: any,
  content: string,
  resolve: (value: any) => void,
  reject: (reason: Error) => void,
): void {
  if (msg.error) {
    // The content length tells an empty or truncated source file apart from a
    // genuine syntax error.
    reject(new Error(`${msg.error} (content length ${content.length})`));
    return;
  }
  resolve(msg.ast);
}

/** State of a running parser worker. */
interface WorkerState {
  settled: boolean;
  timeout?: ReturnType<typeof setTimeout>;
}

/** Settle the worker promise exactly once and stop the worker. */
function settle(state: WorkerState, worker: Worker, action: () => void): void {
  if (state.settled) return;
  state.settled = true;
  if (state.timeout) clearTimeout(state.timeout);
  void worker.terminate();
  action();
}

/**
 * Parse source code in a worker thread.
 *
 * The promise settles exactly once: on the parser message, on a worker error,
 * on an early worker exit or on the timeout. A worker that dies without a
 * message used to leave the caller waiting for the full timeout.
 */
/**
 * Every place the worker script may live, nearest first.
 *
 * Two build outputs have to keep working:
 *
 * - source layout — the worker sits next to this module;
 * - `vp pack` — this entry is hoisted into a shared chunk at the dist/ root,
 *   so the worker lives at `<module dir>` + CAPABILITY_WORKER_SUBPATH, i.e. the
 *   module's OWN directory plus the subpath.
 *
 * The module directory itself must therefore be part of the upward walk. When
 * the walk started at the parent, only paths ABOVE dist/ were ever tried, and a
 * built package threw "Parser worker not found" for every capability that
 * parses — while the source tree, where the sibling always exists, worked fine.
 *
 * Pure so the layout rules can be tested without touching the filesystem or the
 * resolution cache.
 */
export function workerCandidates(
  moduleDir: string,
  workerFile: string = WORKER_FILENAME,
): string[] {
  const candidates = [path.join(moduleDir, workerFile)];
  for (let dir = moduleDir; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    candidates.push(path.join(dir, CAPABILITY_WORKER_SUBPATH, workerFile));
  }
  return candidates;
}

/**
 * Resolve the worker script to an absolute path that exists.
 *
 * Exported for tests: the bug this guards against is invisible in the source
 * tree, where the sibling path always works.
 */
export function resolveWorkerPath(workerFile: string = WORKER_FILENAME): string {
  if (resolvedWorkerPath && existsSync(resolvedWorkerPath)) return resolvedWorkerPath;

  const candidates = workerCandidates(path.dirname(fileURLToPath(import.meta.url)), workerFile);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error(
      `Parser worker not found (looked for ${workerFile}): ${candidates.join(", ")}. ` +
      "The worker is copied to dist/ by scripts/copy-runtime-assets.ts; run it, " +
      "or rebuild, before using the codebase capabilities."
    );
  }

  resolvedWorkerPath = found;
  return found;
}

export function parseInWorker(content: string, workerFile?: string): Promise<any> {
  const workerPath = resolveWorkerPath(workerFile);
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerPath, { workerData: { content } });
    const state: WorkerState = { settled: false };
    state.timeout = setTimeout(() => {
      settle(state, worker, () => reject(new Error(`Parser timeout after ${PARSER_TIMEOUT_MS}ms`)));
    }, PARSER_TIMEOUT_MS);
    worker.on("message", (msg: any) => {
      settle(state, worker, () => resolveOrReject(msg, content, resolve, reject));
    });
    worker.on("error", (err) => settle(state, worker, () => reject(new Error(String(err)))));
    worker.on("exit", (code) => {
      settle(state, worker, () => reject(new Error(`Parser worker exited with code ${code}`)));
    });
  });
}
