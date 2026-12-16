#!/usr/bin/env node
/**
 * benchmark.performance capability
 *
 * Measures performance of operations and tracks against SLOs.
 * Supports:
 * - Function timing (microbenchmark)
 * - End-to-end scenario benchmarking
 * - Memory usage tracking
 * - Throughput measurement
 *
 * Usage: { capability: 'benchmark.performance', params: { scenario: 'analyze_file', iterations: 100, warmup: 10 } }
 */

import { Type } from "typebox";
import { promises as fsp } from "fs";
import { dirname, join, relative } from "path";
import { fileURLToPath } from "url";
import { parseInWorker } from "./parser-worker.js";
import type { EditOperation } from "./safe_edit.ts";
import { performance } from "perf_hooks";
import { resolveSecurePath } from "../../../../tools/utils/path-security.js";

const KIB = 1024;
const BYTES_PER_MB = KIB * KIB;
const P50_PERCENTILE = 0.5;
const P90_PERCENTILE = 0.9;
const P99_PERCENTILE = 0.99;
const MS_PER_SECOND = 1000;
const DECIMAL_PLACES = 3;
const METRIC_DECIMAL_PLACES = 2;
const DEFAULT_ITERATIONS = 100;
const DEFAULT_WARMUP = 10;
const CALL_GRAPH_SMALL_DEPTH = 20;
const CALL_GRAPH_LARGE_DEPTH = 50;


export const schema = Type.Object({
  scenario: Type.Union([
    Type.Literal('analyze_file'),
    Type.Literal('safe_edit'),
    Type.Literal('call_graph_small'),
    Type.Literal('call_graph_large'),
    Type.Literal('dependency_tree_deep'),
    Type.Literal('custom')
  ], { description: "Benchmark scenario to run" }),
  iterations: Type.Number({ minimum: 1, maximum: 10000, description: "Number of measured iterations (default 100)" }),
  warmup: Type.Number({ minimum: 0, description: "Warm-up iterations (not measured, default 10)" }),
  customFile: Type.String({ description: "If scenario=custom, project-relative path of the file to parse (replaces the removed eval-based customCode)" }),
  // Deprecated: arbitrary code execution was a remote-code-execution vector.
  // Kept in the schema only so existing callers get a clear migration error
  // instead of a silent validation failure.
  customCode: Type.String({ description: "DEPRECATED — no longer executed. Use customFile instead." })
}, { additionalProperties: false });

interface BenchmarkResult {
  scenario: string;
  totalIterations: number;
  totalTimeMs: number;
  avgMs: number;
  p50Ms: number;
  p90Ms: number;
  p99Ms: number;
  minMs: number;
  maxMs: number;
  throughputOpsPerSec: number;
  memoryPeakMB: number;
  passSLO: boolean;
  sLOResults: Array<{ metric: string; target: number; actual: number; pass: boolean }>;
}

// SLO targets (from GOAL.md and AGENTS.md)
const SLOs = {
  p50: 100, // ms UI response
  p99: 200, // ms
  memoryOp: 50, // ms for memory operations
};

// Scenario-specific SLO overrides (certain scenarios have heavier workloads)
const scenarioSLOs: Record<string, { p50: number; p99: number }> = {
  dependency_tree_deep: { p50: 500, p99: 1000 }, // graph construction is heavyweight
};

function getScenarioSLO(scenario: string): { p50: number; p99: number } {
  return scenarioSLOs[scenario] || { p50: SLOs.p50, p99: SLOs.p99 };
}

interface IterationStats {
  times: number[];
  peakMem: number;
}

/**
 * Resolve a project-relative `customFile` to an absolute path inside `cwd`.
 *
 * Rejects traversal (`../`) and absolute paths that escape the workspace: the
 * capability is a code-analysis tool and must never read outside the project.
 */
function resolveCustomFile(cwd: string, customFile: string | undefined): string | undefined {
  if (!customFile) return undefined;
  return resolveSecurePath(cwd, customFile);
}

async function runWarmup(warmup: number, scenario: string, cwd: string, customFile: string | undefined, ctx: any): Promise<void> {
  for (let i = 0; i < warmup; i++) {
    await runIteration(scenario, cwd, customFile, ctx);
  }
}

async function runMeasuredIterations(iterations: number, scenario: string, cwd: string, customFile: string | undefined, ctx: any): Promise<IterationStats> {
  const times: number[] = [];
  let peakMem = process.memoryUsage().heapUsed / BYTES_PER_MB;

  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    await runIteration(scenario, cwd, customFile, ctx);
    const t1 = performance.now();
    times.push(t1 - t0);
    const mem = process.memoryUsage().heapUsed / BYTES_PER_MB;
    peakMem = Math.max(peakMem, mem);
  }

  return { times, peakMem };
}

function computeStatistics(times: number[], totalTime: number, iterations: number): {
  avg: number; p50: number; p90: number; p99: number; min: number; max: number; throughput: number
} {
  times.sort((a, b) => a - b);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const p50 = times[Math.floor(times.length * P50_PERCENTILE)];
  const p90 = times[Math.floor(times.length * P90_PERCENTILE)];
  const p99 = times[Math.floor(times.length * P99_PERCENTILE)];
  const min = times[0];
  const max = times[times.length - 1];
  const throughput = (iterations / totalTime) * MS_PER_SECOND; // ops per second
  return { avg, p50, p90, p99, min, max, throughput };
}

function checkSLOs(p50: number, p99: number, scenario: string): {
  sLOResults: Array<{ metric: string; target: number; actual: number; pass: boolean }>;
  passSLO: boolean;
} {
  const sloLimits = getScenarioSLO(scenario);
  const sLOResults = [
    { metric: 'p50 latency (ms)', target: sloLimits.p50, actual: p50, pass: p50 <= sloLimits.p50 },
    { metric: 'p99 latency (ms)', target: sloLimits.p99, actual: p99, pass: p99 <= sloLimits.p99 },
  ];
  const passSLO = sLOResults.every(r => r.pass);
  return { sLOResults, passSLO };
}

/** The latency, throughput and memory block. */
function timingLines(r: BenchmarkResult): string[] {
  const num = (v: number) => v.toFixed(DECIMAL_PLACES);
  return [
    "Latency (ms):",
    `  Avg:  ${num(r.avgMs)}`,
    `  p50:  ${num(r.p50Ms)}`,
    `  p90:  ${num(r.p90Ms)}`,
    `  p99:  ${num(r.p99Ms)}`,
    `  Min:  ${num(r.minMs)}`,
    `  Max:  ${num(r.maxMs)}`,
    `Memory: ${r.memoryPeakMB.toFixed(METRIC_DECIMAL_PLACES)} MB`,
  ];
}

/** One SLO row, with its pass marker. */
function sloLine(r: { metric: string; actual: number; target: number; pass: boolean }): string {
  const status = r.pass ? '✅' : '❌';
  return `  ${status} ${r.metric}: ${r.actual.toFixed(DECIMAL_PLACES)} (target ≤${r.target})`;
}

function formatOutput(result: BenchmarkResult & { totalTimeMs: number }, iterations: number): string {
  const lines: string[] = [
    `📈 Benchmark: ${result.scenario}`,
    `Iterations: ${iterations}`,
    `Total Time: ${result.totalTimeMs.toFixed(METRIC_DECIMAL_PLACES)} ms`,
    `Throughput: ${result.throughputOpsPerSec.toFixed(METRIC_DECIMAL_PLACES)} ops/sec`,
    "",
    ...timingLines(result),
    "",
    "SLO Compliance:",
    ...result.sLOResults.map(sloLine),
    "",
  ];

  lines.push(result.passSLO ? "🎉 All SLOs met!" : "⚠️ Some SLOs failed. Review performance.");
  return lines.join("\n");
}

/** The measured run's result, from the timings it collected. */
function benchmarkResultOf(scenario: string, iterations: number, times: number[], total: number, peakMem: number): BenchmarkResult {
  const { avg, p50, p90, p99, min, max, throughput } = computeStatistics(times, total, iterations);
  const { sLOResults, passSLO } = checkSLOs(p50, p99, scenario);
  return {
    scenario,
    totalIterations: iterations,
    totalTimeMs: total,
    avgMs: avg,
    p50Ms: p50,
    p90Ms: p90,
    p99Ms: p99,
    minMs: min,
    maxMs: max,
    throughputOpsPerSec: throughput,
    memoryPeakMB: peakMem,
    passSLO,
    sLOResults
  };
}

/** Refuse the removed eval path with an actionable message. */
function assertNoCustomCode(customCode: unknown): void {
  if (customCode) {
    throw new Error(
      "Parameter 'customCode' is no longer supported: it executed arbitrary code. " +
      "Use 'customFile' (a project-relative path to parse) with scenario='custom'."
    );
  }
}

/** Warm up, force GC if possible, then run the measured iterations. */
async function measureScenario(
  scenario: string,
  iterations: number,
  warmup: number,
  cwd: string,
  customFile: string | undefined,
  ctx: any,
): Promise<{ times: number[]; total: number; peakMem: number }> {
  await runWarmup(warmup, scenario, cwd, customFile, ctx);
  if (global.gc) global.gc();
  const start = performance.now();
  const { times, peakMem } = await runMeasuredIterations(iterations, scenario, cwd, customFile, ctx);
  return { times, total: performance.now() - start, peakMem };
}

export async function execute(params: { scenario: string; iterations?: number; warmup?: number; customCode?: string; customFile?: string }, ctx: any): Promise<any> {
  const cwd = ctx.cwd || process.cwd();
  const iterations = params.iterations || DEFAULT_ITERATIONS;
  const scenario = params.scenario;

  assertNoCustomCode(params.customCode);

  // Guard once, before the warm-up loop: a bad path must not surface only after
  // 10 discarded iterations.
  const customFile = resolveCustomFile(cwd, params.customFile);

  const { times, total, peakMem } = await measureScenario(scenario, iterations, params.warmup || DEFAULT_WARMUP, cwd, customFile, ctx);
  const result = benchmarkResultOf(scenario, iterations, times, total, peakMem);

  return {
    content: [{ type: "text" as const, text: formatOutput(result, iterations) }],
    result,
    isError: false
  };
}

/**
 * Every directory this module's capabilities can live in, across layouts.
 *
 * `vp pack` flattens this module into a chunk at the root of `dist/`, so
 * `import.meta.url` resolves to `dist/` and the sibling `.ts` sources the
 * benchmark parses sit one segment deeper. The source layout is tried first so a
 * checked-out tree (and its tests) behave exactly as before.
 */
function capabilitiesDirCandidates(): string[] {
  const selfDir = dirname(fileURLToPath(import.meta.url));
  return [
    selfDir,
    join(selfDir, 'extensions', 'capability-system', 'plugins', 'codebase', 'capabilities'),
  ];
}

/** The first capabilities directory that actually holds `.ts` sources. */
async function capabilitiesDir(): Promise<string> {
  for (const dir of capabilitiesDirCandidates()) {
    try {
      const entries = await fsp.readdir(dir);
      if (entries.some(f => f.endsWith('.ts'))) return dir;
    } catch {
 // absent — try the next layout
    }
  }
  return capabilitiesDirCandidates()[0];
}

/** Benchmark the parser on one of this module's own capability sources. */
async function benchAnalyzeFile(): Promise<void> {
  // The benchmark lives next to the code it measures, so the capabilities
  // directory is resolved relative to this module rather than to a fixed
  // `src/addon/...` layout that only exists in the upstream repo.
  const dir = await capabilitiesDir();
  const targetFile = (await fsp.readdir(dir)).find(f => f.endsWith('.ts') && !f.includes('test'));
  if (!targetFile) return;
  await parseInWorker(await fsp.readFile(join(dir, targetFile), 'utf-8'));
}

/** Benchmark one structural edit through the safe-edit capability. */
async function benchSafeEdit(cwd: string, ctx?: any): Promise<void> {
  const tmpDir = await fsp.mkdtemp(join(cwd, 'benchmark-safe-edit-'));
  try {
    const tmpFileAbs = join(tmpDir, 'test.ts');
    await fsp.writeFile(tmpFileAbs, `function add(a: number, b: number): number {\n  return a + b;\n}\n`, 'utf-8');
    const operations: EditOperation[] = [{
      file: relative(cwd, tmpFileAbs),
      editType: 'replace',
      range: { start: 0, end: 3 },
      newCode: `function add(a: number, b: number): number {\n  // optimized\n  return a + b;\n}`
    }];
    const safeEdit = await import('./safe_edit.js');
    await safeEdit.execute({ operations }, { cwd, exec: ctx?.exec });
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
}

/** Benchmark the call-graph capability on one file, at a given result limit. */
async function benchCallGraph(cwd: string, ctx: any, fileRel: string, limit: number): Promise<void> {
  const callGraph = await import('./call_graph.js');
  await callGraph.execute({
    file: fileRel,
    entryPoints: undefined,
    query: { kind: 'call', depth: 0, includeCrossFile: false, limit }
  }, { cwd, exec: ctx?.exec });
}

/** Benchmark the dependency-tree capability across the capability files. */
async function benchDependencyTree(cwd: string, ctx?: any): Promise<void> {
  const files = [
    'extensions/capability-system/plugins/codebase/capabilities/safe_edit.ts',
    'extensions/capability-system/plugins/codebase/capabilities/call_graph.ts',
    'extensions/capability-system/plugins/codebase/capabilities/benchmark.ts',
  ];
  const depTree = await import('./dependency_tree.js');
  await depTree.execute({ files, entryPoints: undefined }, { cwd, exec: ctx?.exec });
}

/** Benchmark the parser on a caller-named project file. */
async function benchCustom(customFile: string): Promise<void> {
  // The previous implementation ran `new Function(customCode)`, i.e. arbitrary
  // code supplied through the tool schema — that is remote code execution, not
  // a benchmark, so it is gone. Parsing keeps the scenario useful (time the
  // parser on any file in the repo) without an execution sink.
  if (!customFile) {
    throw new Error("Scenario 'custom' requires 'customFile' (a project-relative path to parse).");
  }
  await parseInWorker(await fsp.readFile(customFile, 'utf-8'));
}

/** Every benchmark scenario, keyed by its declared name. */
function benchmarkScenarios(
  cwd: string,
  customFile: string | undefined,
  ctx: any,
): Record<string, () => Promise<void>> {
  return {
    analyze_file: () => benchAnalyzeFile(),
    safe_edit: () => benchSafeEdit(cwd, ctx),
    call_graph_small: () => benchCallGraph(cwd, ctx, 'extensions/capability-system/plugins/codebase/capabilities/safe_edit.ts', CALL_GRAPH_SMALL_DEPTH),
    call_graph_large: () => benchCallGraph(cwd, ctx, 'extensions/capability-system/plugins/codebase/capabilities/benchmark.ts', CALL_GRAPH_LARGE_DEPTH),
    dependency_tree_deep: () => benchDependencyTree(cwd, ctx),
    custom: () => benchCustom(customFile!),
  };
}

async function runIteration(scenario: string, cwd: string, customFile?: string, ctx?: any): Promise<void> {
  const run = benchmarkScenarios(cwd, customFile, ctx)[scenario];
  if (!run) throw new Error(`Unknown scenario: ${scenario}`);
  await run();
}