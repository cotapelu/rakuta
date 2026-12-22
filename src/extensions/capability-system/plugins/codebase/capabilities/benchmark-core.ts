/**
 * benchmark.performance core types, constants, and SLO definitions.
 *
 * Extracted from benchmark.ts to satisfy quality gate (max-lines: 300).
 */

import { Type } from "typebox";

export const KIB = 1024;
export const BYTES_PER_MB = KIB * KIB;
export const P50_PERCENTILE = 0.5;
export const P90_PERCENTILE = 0.9;
export const P99_PERCENTILE = 0.99;
export const MS_PER_SECOND = 1000;
export const DECIMAL_PLACES = 3;
export const METRIC_DECIMAL_PLACES = 2;
export const DEFAULT_ITERATIONS = 100;
export const DEFAULT_WARMUP = 10;
export const CALL_GRAPH_SMALL_DEPTH = 20;
export const CALL_GRAPH_LARGE_DEPTH = 50;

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

// SLO targets (from GOAL.md and AGENTS.md)
export const SLOs = {
  p50: 100, // ms UI response
  p99: 200, // ms
  memoryOp: 50, // ms for memory operations
};

// Scenario-specific SLO overrides
export const scenarioSLOs: Record<string, { p50: number; p99: number }> = {
  dependency_tree_deep: { p50: 500, p99: 1000 }, // graph construction is heavyweight
};

export function getScenarioSLO(scenario: string): { p50: number; p99: number } {
  return scenarioSLOs[scenario] ?? { p50: SLOs.p50, p99: SLOs.p99 };
}
