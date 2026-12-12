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
  let peakMem = process.memoryUsage().heapUsed / 1024 / 1024;

  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    await runIteration(scenario, cwd, customFile, ctx);
    const t1 = performance.now();
    times.push(t1 - t0);
    const mem = process.memoryUsage().heapUsed / 1024 / 1024;
    peakMem = Math.max(peakMem, mem);
  }

  return { times, peakMem };
}

function computeStatistics(times: number[], totalTime: number, iterations: number): {
  avg: number; p50: number; p90: number; p99: number; min: number; max: number; throughput: number
} {
  times.sort((a, b) => a - b);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const p50 = times[Math.floor(times.length * 0.5)];
  const p90 = times[Math.floor(times.length * 0.9)];
  const p99 = times[Math.floor(times.length * 0.99)];
  const min = times[0];
  const max = times[times.length - 1];
  const throughput = (iterations / totalTime) * 1000; // ops per second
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

function formatOutput(result: BenchmarkResult & { totalTimeMs: number }, iterations: number): string {
  const { scenario, totalTimeMs, avgMs, p50Ms, p90Ms, p99Ms, minMs, maxMs, throughputOpsPerSec, memoryPeakMB, passSLO, sLOResults } = result;

  const lines: string[] = [
    `📈 Benchmark: ${scenario}`,
    `Iterations: ${iterations}`,
    `Total Time: ${totalTimeMs.toFixed(2)} ms`,
    `Throughput: ${throughputOpsPerSec.toFixed(2)} ops/sec`,
    "",
    "Latency (ms):",
    `  Avg:  ${avgMs.toFixed(3)}`,
    `  p50:  ${p50Ms.toFixed(3)}`,
    `  p90:  ${p90Ms.toFixed(3)}`,
    `  p99:  ${p99Ms.toFixed(3)}`,
    `  Min:  ${minMs.toFixed(3)}`,
    `  Max:  ${maxMs.toFixed(3)}`,
    `Memory: ${memoryPeakMB.toFixed(2)} MB`,
    "",
    "SLO Compliance:",
  ];

  for (const r of sLOResults) {
    const status = r.pass ? '✅' : '❌';
    lines.push(`  ${status} ${r.metric}: ${r.actual.toFixed(3)} (target ≤${r.target})`);
  }

  lines.push("");
  if (passSLO) {
    lines.push("🎉 All SLOs met!");
  } else {
    lines.push("⚠️ Some SLOs failed. Review performance.");
  }

  return lines.join("\n");
}

export async function execute(params: { scenario: string; iterations?: number; warmup?: number; customCode?: string; customFile?: string }, ctx: any): Promise<any> {
  const cwd = ctx.cwd || process.cwd();
  const iterations = params.iterations || 100;
  const warmup = params.warmup || 10;
  const scenario = params.scenario;

  // Deprecation guard: refuse the removed eval path with an actionable message
  // rather than silently ignoring it.
  if (params.customCode) {
    throw new Error(
      "Parameter 'customCode' is no longer supported: it executed arbitrary code. " +
      "Use 'customFile' (a project-relative path to parse) with scenario='custom'."
    );
  }

  // Guard once, before the warm-up loop: a bad path must not surface only after
  // 10 discarded iterations.
  const customFile = resolveCustomFile(cwd, params.customFile);

  // Warmup
  await runWarmup(warmup, scenario, cwd, customFile, ctx);

  // Force GC if possible (node --expose-gc)
  if (global.gc) {
    global.gc();
  }

  // Measured iterations
  const start = performance.now();
  const { times, peakMem } = await runMeasuredIterations(iterations, scenario, cwd, customFile, ctx);
  const total = performance.now() - start;

  // Compute statistics
  const { avg, p50, p90, p99, min, max, throughput } = computeStatistics(times, total, iterations);

  // Check SLO compliance
  const { sLOResults, passSLO } = checkSLOs(p50, p99, scenario);

  const result: BenchmarkResult = {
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

  const content = [{ type: "text" as const, text: formatOutput(result, iterations) }];

  return {
    content,
    result,
    isError: false
  };
}

async function runIteration(scenario: string, cwd: string, customFile?: string, ctx?: any): Promise<void> {
  switch (scenario) {
    case 'analyze_file': {
      // The benchmark lives next to the code it measures, so the capabilities
      // directory is resolved relative to this module rather than to a fixed
      // `src/addon/...` layout that only exists in the upstream repo.
      const selfDir = dirname(fileURLToPath(import.meta.url));
      const targetFile = (await fsp.readdir(selfDir)).find(f => f.endsWith('.ts') && !f.includes('test'));
      if (targetFile) {
        const content = await fsp.readFile(join(selfDir, targetFile), 'utf-8');
        await parseInWorker(content);
      }
      break;
    }
    case 'safe_edit': {
      const tmpDir = await fsp.mkdtemp(join(cwd, 'benchmark-safe-edit-'));
      const tmpFileAbs = join(tmpDir, 'test.ts');
      const initialCode = `function add(a: number, b: number): number {\n  return a + b;\n}\n`;
      await fsp.writeFile(tmpFileAbs, initialCode, 'utf-8');
      const fileRel = relative(cwd, tmpFileAbs);
      const operations: EditOperation[] = [{
        file: fileRel,
        editType: 'replace',
        range: { start: 0, end: 3 },
        newCode: `function add(a: number, b: number): number {\n  // optimized\n  return a + b;\n}`
      }];
      const safeEdit = await import('./safe_edit.js');
      await safeEdit.execute({ operations }, { cwd, exec: ctx?.exec });
      await fsp.rm(tmpDir, { recursive: true, force: true });
      break;
    }
    case 'call_graph_small': {
      const fileRel = 'extensions/capability-system/plugins/codebase/capabilities/safe_edit.ts';
      const callGraph = await import('./call_graph.js');
      await callGraph.execute({
        file: fileRel,
        entryPoints: undefined,
        query: { kind: 'call', depth: 0, includeCrossFile: false, limit: 20 }
      }, { cwd, exec: ctx?.exec });
      break;
    }
    case 'call_graph_large': {
      const fileRel = 'extensions/capability-system/plugins/codebase/capabilities/benchmark.ts';
      const callGraph = await import('./call_graph.js');
      await callGraph.execute({
        file: fileRel,
        entryPoints: undefined,
        query: { kind: 'call', depth: 0, includeCrossFile: false, limit: 50 }
      }, { cwd, exec: ctx?.exec });
      break;
    }
    case 'dependency_tree_deep': {
      const allFiles: string[] = [
        'extensions/capability-system/plugins/codebase/capabilities/safe_edit.ts',
        'extensions/capability-system/plugins/codebase/capabilities/call_graph.ts',
        'extensions/capability-system/plugins/codebase/capabilities/benchmark.ts'
      ];
      const depTree = await import('./dependency_tree.js');
      await depTree.execute({
        files: allFiles,
        entryPoints: undefined
      }, { cwd, exec: ctx?.exec });
      break;
    }
    case 'custom': {
      // A custom benchmark parses a caller-named project file. The previous
      // implementation ran `new Function(customCode)`, i.e. arbitrary code
      // supplied through the tool schema — that is remote code execution, not
      // a benchmark, so it is gone. Parsing keeps the scenario useful (time the
      // parser on any file in the repo) without an execution sink.
      if (!customFile) {
        throw new Error(
          "Scenario 'custom' requires 'customFile' (a project-relative path to parse)."
        );
      }
      const content = await fsp.readFile(customFile, 'utf-8');
      await parseInWorker(content);
      break;
    }
    default:
      throw new Error(`Unknown scenario: ${scenario}`);
  }
}