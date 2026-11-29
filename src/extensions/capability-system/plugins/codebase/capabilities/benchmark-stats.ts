/**
 * The statistics and reporting half of `codebase.benchmark`.
 *
 * Extracted from `benchmark.ts` (269 lines) so the capability file is the
 * scenario runner only. Everything here is a pure transform over the samples a
 * run collected — which is where the numbers an SLO decision is made from come
 * from, and where a silently wrong percentile reads as a passing run.
 *
 * Percentile policy is documented, not implicit: a percentile is the element at
 * `floor(n * fraction)` of the *sorted* sample, so a 100-iteration run reports
 * the 50th and 99th ordered sample rather than an interpolated value. That is a
 * coarse but predictable choice, and it is what the previous inline code did.
 *
 * @module pi-extension/capability-system/codebase/benchmark-stats.js
 */

/** The shape a benchmark run reports. Kept identical to the capability's. */
export interface BenchmarkResult {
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

/** The default latency SLOs, in milliseconds. */
export const DEFAULT_SLOs = {
  p50: 100, // ms UI response
  p99: 200, // ms
  memoryOp: 50, // ms for memory operations
} as const;

/**
 * Scenario-specific SLO overrides.
 *
 * Some scenarios are legitimately heavier: building a dependency tree works
 * across multiple files and does cycle detection, so holding it to the UI
 * latency budget would fail every run and tell the user nothing.
 */
const SCENARIO_SLO_OVERRIDES: Record<string, { p50: number; p99: number }> = {
  dependency_tree_deep: { p50: 500, p99: 1000 },
};

/**
 * The SLO for one scenario, falling back to the default.
 *
 * An unknown scenario gets the default rather than a zero budget — a zero budget
 * would fail every run for a spelling the capability does not know about.
 */
export function getScenarioSLO(scenario: string): { p50: number; p99: number } {
  return SCENARIO_SLO_OVERRIDES[scenario] ?? { p50: DEFAULT_SLOs.p50, p99: DEFAULT_SLOs.p99 };
}

/** The measured statistics of a sorted or unsorted sample. */
export interface TimingStats {
  avgMs: number;
  p50Ms: number;
  p90Ms: number;
  p99Ms: number;
  minMs: number;
  maxMs: number;
}

/**
 * Compute the percentile the benchmark reports from a sample.
 *
 * `fraction` of `n`, floored, into the ascending sample. Exported so the policy
 * above has one implementation rather than four inline expressions.
 */
export function percentile(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * fraction));
  return sorted[index];
}

/**
 * Reduce a list of per-iteration durations to the reported statistics.
 *
 * The sample is sorted in place by the caller's already-sorted array, so this
 * takes the sorted form directly — see `computeStats` in `benchmark.ts`, which
 * sorts before calling. Sorting here as well would be wasted work and would
 * make the caller's intent to sort ambiguous.
 */
export function statsFromSortedTimes(times: number[]): TimingStats {
  const count = times.length;
  if (count === 0) {
    return { avgMs: 0, p50Ms: 0, p90Ms: 0, p99Ms: 0, minMs: 0, maxMs: 0 };
  }
  const total = times.reduce((sum, value) => sum + value, 0);
  return {
    avgMs: total / count,
    p50Ms: percentile(times, 0.5),
    p90Ms: percentile(times, 0.9),
    p99Ms: percentile(times, 0.99),
    minMs: times[0],
    maxMs: times[count - 1],
  };
}

/** Whether each latency metric met its target, and the run overall. */
export function evaluateSLO(
  scenario: string,
  measured: { p50Ms: number; p99Ms: number }
): { passSLO: boolean; sLOResults: Array<{ metric: string; target: number; actual: number; pass: boolean }> } {
  const limits = getScenarioSLO(scenario);
  const sLOResults = [
    { metric: 'p50 latency (ms)', target: limits.p50, actual: measured.p50Ms, pass: measured.p50Ms <= limits.p50 },
    { metric: 'p99 latency (ms)', target: limits.p99, actual: measured.p99Ms, pass: measured.p99Ms <= limits.p99 },
  ];
  // Memory is reported but deliberately not part of the gate: it is a property
  // of the process, not of the operation, and engine variance would fail a run
  // that met every latency target.
  return { passSLO: sLOResults.every((r) => r.pass), sLOResults };
}

/** Assemble the whole report object the capability returns. */
export function buildBenchmarkResult(input: {
  scenario: string;
  iterations: number;
  totalTimeMs: number;
  times: number[];
  memoryPeakMB: number;
}): BenchmarkResult {
  const stats = statsFromSortedTimes(input.times);
  const { passSLO, sLOResults } = evaluateSLO(input.scenario, stats);
  return {
    scenario: input.scenario,
    totalIterations: input.iterations,
    totalTimeMs: input.totalTimeMs,
    avgMs: stats.avgMs,
    p50Ms: stats.p50Ms,
    p90Ms: stats.p90Ms,
    p99Ms: stats.p99Ms,
    minMs: stats.minMs,
    maxMs: stats.maxMs,
    throughputOpsPerSec: input.totalTimeMs === 0 ? 0 : (input.iterations / input.totalTimeMs) * 1000,
    memoryPeakMB: input.memoryPeakMB,
    passSLO,
    sLOResults,
  };
}

/** The human-readable report, as the capability renders it. */
export function formatBenchmarkReport(result: BenchmarkResult, warmup: number): string {
  const lines: string[] = [
    `📈 Benchmark: ${result.scenario}`,
    `Iterations: ${result.totalIterations} (warmup: ${warmup})`,
    `Total Time: ${result.totalTimeMs.toFixed(2)} ms`,
    `Throughput: ${result.throughputOpsPerSec.toFixed(2)} ops/sec`,
    '',
    'Latency (ms):',
    `  Avg:  ${result.avgMs.toFixed(3)}`,
    `  p50:  ${result.p50Ms.toFixed(3)}`,
    `  p90:  ${result.p90Ms.toFixed(3)}`,
    `  p99:  ${result.p99Ms.toFixed(3)}`,
    `  Min:  ${result.minMs.toFixed(3)}`,
    `  Max:  ${result.maxMs.toFixed(3)}`,
    `Memory: ${result.memoryPeakMB.toFixed(2)} MB`,
    '',
    'SLO Compliance:',
  ];

  for (const r of result.sLOResults) {
    const status = r.pass ? '✅' : '❌';
    lines.push(`  ${status} ${r.metric}: ${r.actual.toFixed(3)} (target ≤${r.target})`);
  }

  lines.push('');
  lines.push(result.passSLO ? '🎉 All SLOs met!' : '⚠️ Some SLOs failed. Review performance.');
  return lines.join('\n');
}