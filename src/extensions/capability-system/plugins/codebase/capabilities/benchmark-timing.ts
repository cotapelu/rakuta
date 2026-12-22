/**
 * benchmark.performance timing, statistics, and SLO check helpers.
 *
 * Extracted from benchmark.ts to satisfy quality gate (max-lines: 300).
 */

import { type BenchmarkResult, DECIMAL_PLACES, METRIC_DECIMAL_PLACES, MS_PER_SECOND, P50_PERCENTILE, P90_PERCENTILE, P99_PERCENTILE, getScenarioSLO } from "./benchmark-core.ts";

function computeStatistics(times: number[], totalTime: number, iterations: number): {
  avg: number; p50: number; p90: number; p99: number; min: number; max: number; throughput: number
} {
  times.sort((a, b) => a - b);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const p50 = times[Math.floor(times.length * P50_PERCENTILE)] ?? 0;
  const p90 = times[Math.floor(times.length * P90_PERCENTILE)] ?? 0;
  const p99 = times[Math.floor(times.length * P99_PERCENTILE)] ?? 0;
  const min = times[0] ?? 0;
  const max = times[times.length - 1] ?? 0;
  const throughput = (iterations / totalTime) * MS_PER_SECOND;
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

export { computeStatistics, checkSLOs, timingLines, sloLine, formatOutput, benchmarkResultOf };
