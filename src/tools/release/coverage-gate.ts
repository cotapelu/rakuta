#!/usr/bin/env node
/**
 * Makefile Gate 8: coverage floor.
 *
 * The thresholds are declared once, in vitest.config.ts, and read from there at
 * runtime. The previous implementation hardcoded 80 in two places (this gate and
 * the vitest config), with Config Gate 25 regex-matching a third copy -- so the
 * three could silently drift apart.
 *
 * Usage:
 *   npm run coverage-gate
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface CoverageGateFinding {
  metric: string;
  measured: number;
  required: number;
}

const SUMMARY_PATH = join(process.cwd(), "coverage", "coverage-summary.json");
const VITEST_CONFIG_PATH = join(process.cwd(), "vitest.config.ts");

const METRICS = ["statements", "branches", "functions", "lines"] as const;

/**
 * Pull the `metric: number` pairs out of the `global: { ... }` block of
 * vitest.config.ts. Deliberately regex-based rather than importing the config:
 * vitest's config loader pulls in the whole test graph at startup.
 *
 * Scoped to the `global` block, so `perFile` thresholds elsewhere in the file
 * are never mistaken for the gate's floor. Pair matching is line-break
 * agnostic: reformatting the block onto one line must not silently break the
 * gate.
 */
export function readThresholds(configSource: string): Record<string, number> {
  const globalBlock = /global:\s*\{([^}]*)\}/s.exec(configSource);
  if (!globalBlock) {
    throw new Error("could not find the `global: { ... }` thresholds block in vitest.config.ts");
  }
  const thresholds: Record<string, number> = {};
  for (const match of globalBlock[1].matchAll(/(\w+)\s*:\s*(\d+)/g)) {
    thresholds[match[1]] = Number(match[2]);
  }
  return thresholds;
}

/** Load and sanity-check the threshold floor declared in vitest.config.ts. */
function loadThresholds(configPath: string): Record<string, number> {
  if (!existsSync(configPath)) {
    throw new Error(`vitest.config.ts not found at ${configPath}`);
  }
  const thresholds = readThresholds(readFileSync(configPath, "utf8"));
  for (const metric of METRICS) {
    if (typeof thresholds[metric] !== "number") {
      throw new Error(`vitest.config.ts declares no threshold for \`${metric}\``);
    }
  }
  return thresholds;
}

/** Compare the four vitest metrics against the floor; report only the misses. */
function compare(
  summary: { total: Record<string, { pct: number }> },
  thresholds: Record<string, number>,
): CoverageGateFinding[] {
  return METRICS.filter((metric) => summary.total[metric].pct < thresholds[metric]).map((metric) => ({
    metric,
    measured: summary.total[metric].pct,
    required: thresholds[metric],
  }));
}

export function checkCoverage(root: string = process.cwd()): CoverageGateFinding[] {
  const summaryPath = join(root, "coverage", "coverage-summary.json");
  if (!existsSync(summaryPath)) {
    throw new Error(`coverage summary not found at ${summaryPath} (run \`npm run test:coverage\` first)`);
  }
  const thresholds = loadThresholds(join(root, "vitest.config.ts"));
  const summary = JSON.parse(readFileSync(summaryPath, "utf8")) as {
    total: Record<string, { pct: number }>;
  };
  return compare(summary, thresholds);
}

export async function main(): Promise<number> {
  const findings = checkCoverage();
  if (findings.length > 0) {
    process.stderr.write(`❌ ${findings.length} coverage metric(s) below threshold:\n`);
    for (const finding of findings) {
      process.stderr.write(`   ${finding.metric}: ${finding.measured}% < ${finding.required}%\n`);
    }
    return 1;
  }
  process.stdout.write("✓ Coverage thresholds respected\n");
  return 0;
}

const invokedDirectly = process.argv[1]?.endsWith("coverage-gate.ts") ?? false;
if (invokedDirectly) {
  process.exitCode = await main();
}

// Exported for the (unused-at-runtime) summary path constant.
export { SUMMARY_PATH, VITEST_CONFIG_PATH };