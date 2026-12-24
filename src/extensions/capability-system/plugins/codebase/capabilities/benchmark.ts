/**
 * benchmark.performance capability
 *
 * Measures performance of operations and tracks against SLOs.
 *
 * Split from the original 398-line God Object into focused modules:
 *   benchmark-core.ts     - Types, constants, SLO definitions, schema
 *   benchmark-timing.ts   - Statistics, SLO checks, output formatting
 *   benchmark-measure.ts  - Warmup, iteration timing, measurement loop
 *   benchmark-scenarios.ts - Scenario implementations (analyze_file, safe_edit, call_graph, dependency_tree, custom)
 */

import { schema, DEFAULT_ITERATIONS, DEFAULT_WARMUP } from "./benchmark-core.ts";
import { benchmarkResultOf, formatOutput } from "./benchmark-timing.ts";
import { assertNoCustomCode, resolveCustomFile, measureScenario } from "./benchmark-measure.ts";
import { runIteration, type BenchCtx } from "./benchmark-scenarios.ts";

export { schema } from "./benchmark-core.ts";

interface BenchResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
  result?: unknown;
}

export async function execute(params: { scenario: string; iterations?: number; warmup?: number; customCode?: string; customFile?: string }, ctx: BenchCtx): Promise<BenchResult> {
  const cwd = ctx.cwd ?? process.cwd();
  const iterations = params.iterations ?? DEFAULT_ITERATIONS;
  const scenario = params.scenario;

  assertNoCustomCode(params.customCode);

  // Guard once, before the warm-up loop: a bad path must not surface only after
  // 10 discarded iterations.
  const customFile = await resolveCustomFile(cwd, params.customFile);

  const { times, total, peakMem } = await measureScenario(scenario, iterations, params.warmup ?? DEFAULT_WARMUP, runIteration, cwd, customFile, ctx);
  const result = benchmarkResultOf(scenario, iterations, times, total, peakMem);

  return {
    content: [{ type: "text" as const, text: formatOutput(result, iterations) }],
    details: result,
    isError: false,
    result,
  };
}

export default { execute, schema };
