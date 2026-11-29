/**
 * `codebase.benchmark` Statistics Tests
 *
 * These are the functions that decide `passSLO`, and a wrong statistic is worse
 * than a slow run: it reports a passing benchmark for a failing one. The inline
 * version had no tests, and four separate `Math.floor(times.length * n)`
 * expressions meant the percentile policy was stated four times and pinned
 * nowhere.
 *
 * The percentile policy is asserted explicitly here — `floor(n * fraction)`
 * against the ascending sample — because it is a choice, not a law, and a future
 * change to it should have to update this test.
 */

import { describe, expect, it } from "vitest";

import {
  buildBenchmarkResult,
  DEFAULT_SLOs,
  evaluateSLO,
  formatBenchmarkReport,
  getScenarioSLO,
  percentile,
  statsFromSortedTimes,
} from "../extensions/capability-system/plugins/codebase/capabilities/benchmark-stats.js";

const ascending = (count: number) => Array.from({ length: count }, (_, i) => (i + 1) * 10);

describe("percentile", () => {
  it("takes the element at floor(n * fraction)", () => {
    const sample = ascending(10); // 10,20,...,100
    expect(percentile(sample, 0.5)).toBe(60); // floor(5) = 5 -> element index 5
    expect(percentile(sample, 0.9)).toBe(100); // floor(9) = 9 -> element 100
    expect(percentile(sample, 0.99)).toBe(100); // floor(9.9) = 9
  });

  it("never walks off the end for a fraction at or above 1", () => {
    expect(percentile(ascending(4), 1)).toBe(40);
    expect(percentile(ascending(4), 1.5)).toBe(40);
  });

  it("returns 0 for an empty sample rather than undefined", () => {
    expect(percentile([], 0.5)).toBe(0);
  });
});

describe("statsFromSortedTimes", () => {
  it("computes avg, percentiles, min and max from an ascending sample", () => {
    const stats = statsFromSortedTimes(ascending(10));
    expect(stats.avgMs).toBe(55); // mean of 10..100
    expect(stats.minMs).toBe(10);
    expect(stats.maxMs).toBe(100);
    expect(stats.p50Ms).toBe(60); // floor(10 * 0.5) = 5
    expect(stats.p99Ms).toBe(100);
  });

  it("handles a single sample", () => {
    expect(statsFromSortedTimes([42])).toEqual({
      avgMs: 42, p50Ms: 42, p90Ms: 42, p99Ms: 42, minMs: 42, maxMs: 42,
    });
  });

  it("handles two samples", () => {
    const stats = statsFromSortedTimes([10, 30]);
    expect(stats.avgMs).toBe(20);
    expect(stats.minMs).toBe(10);
    expect(stats.maxMs).toBe(30);
    expect(stats.p50Ms).toBe(30); // floor(2*0.5)=1 -> element at index 1
  });

  it("returns zeros for no samples rather than NaN", () => {
    // NaN percentiles would compare false against every SLO and read as a pass.
    const stats = statsFromSortedTimes([]);
    expect(stats).toEqual({ avgMs: 0, p50Ms: 0, p90Ms: 0, p99Ms: 0, minMs: 0, maxMs: 0 });
    expect(Number.isNaN(stats.p50Ms)).toBe(false);
  });

  it("reports a slow outlier in max without hiding it in the percentiles", () => {
    const stats = statsFromSortedTimes([...Array(99).fill(1), 9_000]);
    expect(stats.maxMs).toBe(9000);
    expect(stats.p99Ms).toBe(9000);
  });
});

describe("getScenarioSLO", () => {
  it("returns the default budget for an ordinary scenario", () => {
    expect(getScenarioSLO("analyze_file")).toEqual({ p50: DEFAULT_SLOs.p50, p99: DEFAULT_SLOs.p99 });
  });

  it("returns a wider budget for the heavy dependency-tree scenario", () => {
    expect(getScenarioSLO("dependency_tree_deep")).toEqual({ p50: 500, p99: 1000 });
  });

  it("falls back to the default for an unknown scenario, never to zero", () => {
    // A zero budget would fail every run for a spelling the capability does not
    // know, which is a worse answer than the default budget.
    expect(getScenarioSLO("not_a_scenario")).toEqual({ p50: DEFAULT_SLOs.p50, p99: DEFAULT_SLOs.p99 });
  });

  it("uses the p50 and p99 UI latency targets as the default", () => {
    expect(DEFAULT_SLOs.p50).toBe(100);
    expect(DEFAULT_SLOs.p99).toBe(200);
  });
});

describe("evaluateSLO", () => {
  it("passes when both percentiles are within budget", () => {
    const out = evaluateSLO("analyze_file", { p50Ms: 80, p99Ms: 150 });
    expect(out.passSLO).toBe(true);
    expect(out.sLOResults.every((r) => r.pass)).toBe(true);
  });

  it("fails when p99 exceeds its target even though p50 passes", () => {
    const out = evaluateSLO("analyze_file", { p50Ms: 80, p99Ms: 250 });
    expect(out.passSLO).toBe(false);
    expect(out.sLOResults.find((r) => r.metric.startsWith("p99"))?.pass).toBe(false);
  });

  it("fails when p50 exceeds its target", () => {
    expect(evaluateSLO("analyze_file", { p50Ms: 120, p99Ms: 150 }).passSLO).toBe(false);
  });

  it("treats the target as inclusive", () => {
    expect(evaluateSLO("analyze_file", { p50Ms: 100, p99Ms: 200 }).passSLO).toBe(true);
  });

  it("applies the wider budget to the heavy scenario", () => {
    const out = evaluateSLO("dependency_tree_deep", { p50Ms: 400, p99Ms: 950 });
    expect(out.passSLO).toBe(true);
    expect(out.sLOResults[0].target).toBe(500);
  });

  it("does not count memory against the gate", () => {
    // Memory is reported, not gated: the result has exactly the two latency rows.
    expect(evaluateSLO("analyze_file", { p50Ms: 1, p99Ms: 1 }).sLOResults).toHaveLength(2);
  });
});

describe("buildBenchmarkResult", () => {
  const input = {
    scenario: "analyze_file",
    iterations: 10,
    totalTimeMs: 1000,
    times: ascending(10),
    memoryPeakMB: 12.5,
  };

  it("assembles every reported field", () => {
    const result = buildBenchmarkResult(input);
    expect(result.scenario).toBe("analyze_file");
    expect(result.totalIterations).toBe(10);
    expect(result.totalTimeMs).toBe(1000);
    expect(result.minMs).toBe(10);
    expect(result.maxMs).toBe(100);
    expect(result.memoryPeakMB).toBe(12.5);
  });

  it("reports throughput as operations per second", () => {
    expect(buildBenchmarkResult(input).throughputOpsPerSec).toBe(10); // 10 ops in 1000 ms
  });

  it("reports zero throughput rather than Infinity for a zero-duration run", () => {
    const result = buildBenchmarkResult({ ...input, totalTimeMs: 0 });
    expect(result.throughputOpsPerSec).toBe(0);
    expect(Number.isFinite(result.throughputOpsPerSec)).toBe(true);
  });

  it("gates the result on the SLO evaluation", () => {
    expect(buildBenchmarkResult(input).passSLO).toBe(true);
    expect(buildBenchmarkResult({ ...input, times: ascending(10).map((v) => v * 10) }).passSLO).toBe(false);
  });
});

describe("formatBenchmarkReport", () => {
  const result = buildBenchmarkResult({
    scenario: "analyze_file",
    iterations: 10,
    totalTimeMs: 1000,
    times: ascending(10),
    memoryPeakMB: 12.5,
  });

  it("names the scenario and the warmup count", () => {
    const text = formatBenchmarkReport(result, 5);
    expect(text).toContain("📈 Benchmark: analyze_file");
    expect(text).toContain("Iterations: 10 (warmup: 5)");
  });

  it("renders every latency statistic", () => {
    const text = formatBenchmarkReport(result, 0);
    expect(text).toContain("Avg:");
    expect(text).toContain("p50:");
    expect(text).toContain("p90:");
    expect(text).toContain("p99:");
    expect(text).toContain("Min:");
    expect(text).toContain("Max:");
  });

  it("renders the memory peak", () => {
    expect(formatBenchmarkReport(result, 0)).toContain("Memory: 12.50 MB");
  });

  it("marks a passing run", () => {
    expect(formatBenchmarkReport(result, 0)).toContain("🎉 All SLOs met!");
  });

  it("marks a failing run and shows which metric missed", () => {
    const slow = buildBenchmarkResult({ scenario: "analyze_file", iterations: 10, totalTimeMs: 1000, times: ascending(10).map((v) => v * 5), memoryPeakMB: 1 });
    const text = formatBenchmarkReport(slow, 0);
    expect(text).toContain("⚠️ Some SLOs failed");
    expect(text).toContain("❌");
  });

  it("shows the target a metric was measured against", () => {
    expect(formatBenchmarkReport(result, 0)).toContain("target ≤100");
  });
});