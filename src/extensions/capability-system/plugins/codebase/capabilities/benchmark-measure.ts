/**
 * benchmark.performance measurement helpers (warmup, iterations, timing).
 *
 * Extracted from benchmark.ts to satisfy quality gate
 * (max-lines: 300).
 */

import { performance } from "perf_hooks";
import { resolveSecurePath } from "../../../../tools/utils/path-security.js";
import { BYTES_PER_MB } from "./benchmark-core.ts";

/** Resolve a project-relative `customFile` to an absolute path inside `cwd`. */
export function resolveCustomFile(cwd: string, customFile: string | undefined): Promise<string | undefined> {
  if (!customFile) return Promise.resolve(undefined);
  return Promise.resolve(resolveSecurePath(cwd, customFile));
}

/** Refuse the removed eval path with an actionable message. */
export function assertNoCustomCode(customCode: unknown): void {
  if (customCode) {
    throw new Error(
      "Parameter 'customCode' is no longer supported: it executed arbitrary code. " +
      "Use 'customFile' (a project-relative path to parse) with scenario='custom'."
    );
  }
}

export interface BenchCtx {
  exec?: (command: string, args: string[], options?: { cwd?: string; env?: Record<string, string>; signal?: AbortSignal }) => Promise<{ code: number; stdout: string; stderr: string; killed?: boolean }>;
}

export interface RunCtx {
  scenario: string;
  cwd: string;
  customFile: string | undefined;
  ctx: BenchCtx;
}

export async function runWarmup(
  warmup: number,
  runOne: (scenario: string, cwd: string, customFile: string | undefined, ctx: BenchCtx) => Promise<void>,
  scenario: string,
  cwd: string,
  customFile: string | undefined,
  ctx: BenchCtx,
): Promise<void> {
  for (let i = 0; i < warmup; i++) {
    await runOne(scenario, cwd, customFile, ctx);
  }
  if (global.gc) global.gc();
}

export async function runMeasuredLoop(
  iterations: number,
  runOne: (scenario: string, cwd: string, customFile: string | undefined, ctx: BenchCtx) => Promise<void>,
  scenario: string,
  cwd: string,
  customFile: string | undefined,
  ctx: BenchCtx,
): Promise<{ times: number[]; peakMem: number }> {
  const times: number[] = [];
  let peakMem = process.memoryUsage().heapUsed / BYTES_PER_MB;
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    await runOne(scenario, cwd, customFile, ctx);
    const t1 = performance.now();
    times.push(t1 - t0);
    const mem = process.memoryUsage().heapUsed / BYTES_PER_MB;
    peakMem = Math.max(peakMem, mem);
  }
  return { times, peakMem };
}

export function computeMeasurementResult(times: number[], total: number, peakMem: number): { times: number[]; total: number; peakMem: number } {
  return { times, total, peakMem };
}

/** Warm up, force GC if possible, then run the measured iterations. */
export async function measureScenario(
  scenario: string,
  iterations: number,
  warmup: number,
  runOne: (scenario: string, cwd: string, customFile: string | undefined, ctx: BenchCtx) => Promise<void>,
  cwd: string,
  customFile: string | undefined,
  ctx: BenchCtx,
): Promise<{ times: number[]; total: number; peakMem: number }> {
  await runWarmup(warmup, runOne, scenario, cwd, customFile, ctx);
  const start = performance.now();
  const { times, peakMem } = await runMeasuredLoop(iterations, runOne, scenario, cwd, customFile, ctx);
  return computeMeasurementResult(times, performance.now() - start, peakMem);
}
