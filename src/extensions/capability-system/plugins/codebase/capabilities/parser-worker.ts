import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "worker_threads";
import * as fs from "fs/promises";

/** Timeout of a single parser worker. */
const PARSER_TIMEOUT_MS = 10_000;

/** Worker script name. */
export const WORKER_FILENAME = "parserWorker.js";

/**
 * Where the bundler puts this module relative to it.
 *
 * `scripts/copy-runtime-assets.ts` mirrors the source tree into `dist/`, so the
 * worker lands at
 * `dist/extensions/capability-system/plugins/codebase/capabilities/parserWorker.js`.
 * In the source tree it sits next to this file, plain and simple.
 *
 * The catch is that this module is both a build entry (the `plugins` glob that
 * picks up every `.ts` file below `plugins/`) and an import target, so the
 * bundler hoists its implementation into a shared chunk at the `dist/` root and
 * turns the co-located entry into a one-line re-export stub. `import.meta.url`
 * inside the chunk therefore resolves to `dist/`, not to the capabilities
 * directory, and the sibling path the previous implementation relied on
 * (`dist/parserWorker.js`) does not exist. Resolving against the dirname alone
 * silently broke every capability that parses — and because the failure
 * surfaces as a worker error, `analyze_file` in particular looked like it had
 * merely parsed nothing.
 */
export const CAPABILITY_WORKER_SUBPATH = "extensions/capability-system/plugins/codebase/capabilities";

/** First successful resolution per worker file. */
let resolvedWorkerPath: Map<string, string> | undefined;

/** State of a running parser worker. */
interface WorkerState {
  settled: boolean;
  timeout?: ReturnType<typeof setTimeout>;
}

export function workerCandidates(baseDir: string, workerFile: string = WORKER_FILENAME): string[] {
  const candidates = [path.join(baseDir, workerFile)];
  for (let dir = baseDir; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    candidates.push(path.join(dir, CAPABILITY_WORKER_SUBPATH, workerFile));
  }
  return candidates;
}

async function candidateExists(candidate: string): Promise<boolean> {
  try {
    await fs.access(candidate);
    return true;
  } catch {
    return false;
  }
}

export async function resolveWorkerPath(workerFile: string = WORKER_FILENAME): Promise<string> {
  if (resolvedWorkerPath?.has(workerFile) === true) {
    const cached = resolvedWorkerPath.get(workerFile);
    if (cached !== undefined) return cached;
  }

  const baseDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = workerCandidates(baseDir, workerFile);
  for (const candidate of candidates) {
    if (await candidateExists(candidate)) {
      resolvedWorkerPath ??= new Map();
      resolvedWorkerPath.set(workerFile, candidate);
      return candidate;
    }
  }
  throw new Error(
    `Parser worker not found (looked for ${workerFile}): ${candidates.join(", ")}. ` +
      "The worker is copied to dist/ by scripts/copy-runtime-assets.ts; run it, " +
      "or rebuild, before using the codebase capabilities."
  );
}

/** Settle the worker promise exactly once and stop the worker. */
function settle(state: WorkerState, worker: Worker, action: () => void): void {
  if (state.settled) return;
  state.settled = true;
  if (state.timeout !== undefined) clearTimeout(state.timeout);
  void worker.terminate();
  action();
}

function setupWorker(workerPath: string, content: string, state: WorkerState, resolve: (ast: unknown) => void, reject: (err: Error) => void): Worker {
  const worker = new Worker(workerPath, { workerData: { content } });
  state.timeout = setTimeout(() => {
    settle(state, worker, () => reject(new Error(`Parser timeout after ${PARSER_TIMEOUT_MS}ms`)));
  }, PARSER_TIMEOUT_MS);
  worker.on("message", (msg: Record<string, unknown>) => {
    settle(state, worker, () => {
      const msgError = msg["error"];
      if (msgError !== undefined && msgError !== null) {
        reject(new Error(`${typeof msgError === "string" ? msgError : JSON.stringify(msgError)} (content length ${content.length})`));
        return;
      }
      resolve(msg["ast"]);
    });
  });
  worker.on("error", (err) => settle(state, worker, () => reject(new Error(String(err)))));
  worker.on("exit", (code) => settle(state, worker, () => reject(new Error(`Parser worker exited with code ${code}`))));
  return worker;
}

export async function parseInWorker(content: string, workerFile?: string): Promise<unknown> {
  const workerPath = await resolveWorkerPath(workerFile);
  return await new Promise((resolve, reject) => {
    const state: WorkerState = { settled: false };
    setupWorker(workerPath, content, state, resolve, reject);
  });
}
