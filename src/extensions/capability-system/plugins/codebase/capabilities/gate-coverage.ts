#!/usr/bin/env node
/**
 * Quality Gate coverage scoring logic.
 *
 * Extracted from quality_gate.ts to satisfy quality gate (max-lines: 300).
 */

import { promises as fs } from "fs";
import { join } from "path";
import type { CategoryScore } from "./gate-types.js";

type AnyJson = Record<string, unknown>;

const COVERAGE_THRESHOLD = 80;
const PERCENT_DECIMAL_PLACES = 1;
const PERCENT_BASE = 100;

type CoverageFile = {
  branchMap?: Record<string, { locations?: unknown[] }>;
  b?: Record<string, unknown>;
};

type CoverageSummary = Record<string, CoverageFile>;

/** Percent of branches covered, from `coverage-summary.json` if present. */
export async function coveragePercentFromSummary(cwd: string): Promise<number | null> {
  const summaryPath = join(cwd, "coverage", "coverage-summary.json");
  try {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JSON nullish fallbacks intentional
    const summary = (JSON.parse(await fs.readFile(summaryPath, "utf-8")) as AnyJson) ?? {};
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- total/branches nullish fallback intentional
    const total = (summary["total"] as AnyJson) ?? summary;
    const branches = total["branches"] !== undefined ? (total["branches"] as AnyJson) : total;
    const pctVal = branches["pct"] ?? branches["percent"];
    return typeof pctVal === "number"
      ? pctVal
      : typeof pctVal === "string"
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- pctVal nullish fallback intentional
        ? parseFloat(pctVal) ?? 0
        : 0;
  } catch {
    return null;
  }
}

/** Percent of branches covered in one file of the final coverage report. */
function fileBranchCoverage(file: CoverageFile): { total: number; covered: number } {
  const branchMap = file.branchMap ?? {};
  const b = file.b ?? {};
  let total = 0;
  let covered = 0;
  for (const key of Object.keys(branchMap)) {
    const locations = getLocations(branchMap, key);
    total += locations.length;
    covered += countHits(b[key], locations.length);
  }
  return { total, covered };
}

function getLocations(branchMap: Record<string, unknown>, key: string): unknown[] {
  const entry = (branchMap[key] as { locations?: unknown[] } | undefined);
  return entry?.locations ?? [];
}

function countHits(hits: unknown, length: number): number {
  if (!Array.isArray(hits)) return 0;
  let covered = 0;
  for (let i = 0; i < length; i++) {
    if ((hits[i] ?? 0) > 0) covered++;
  }
  return covered;
}

/** Percent of branches covered, aggregated from `coverage-final.json`. */
export async function coveragePercentFromFinal(cwd: string): Promise<number> {
  const covPath = join(cwd, "coverage", "coverage-final.json");
  try {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- cov nullish fallback intentional
    const cov = (JSON.parse(await fs.readFile(covPath, "utf-8")) as CoverageSummary) ?? {};
    let totalBranches = 0;
    let coveredBranches = 0;
    for (const file of Object.values(cov)) {
      const counted = fileBranchCoverage(file);
      totalBranches += counted.total;
      coveredBranches += counted.covered;
    }
    return totalBranches === 0 ? PERCENT_BASE : (coveredBranches / totalBranches) * PERCENT_BASE;
  } catch {
    return -1;
  }
}

/** Coverage category score on the 10-point scale (full marks at ≥80%). */
export function coverageCategory(percent: number): CategoryScore {
  const score = percent >= COVERAGE_THRESHOLD ? 10 : Math.round((percent / COVERAGE_THRESHOLD) * 10);
  return { score, max: 10, details: `Branch coverage: ${percent.toFixed(PERCENT_DECIMAL_PLACES)}%`, percent };
}

/** Coverage score from vitest coverage data */
export async function computeCoverageScore(cwd: string): Promise<CategoryScore> {
  try {
    const summaryPercent = await coveragePercentFromSummary(cwd);
    if (summaryPercent !== null) return coverageCategory(summaryPercent);
    const finalPercent = await coveragePercentFromFinal(cwd);
    if (finalPercent === -1) {
      return { score: 0, max: 10, details: "No coverage data found (run npm test)", percent: 0 };
    }
    return coverageCategory(finalPercent);
  } catch (e) {
    return { score: 0, max: 10, details: `Error reading coverage: ${(e as Error).message}`, percent: 0 };
  }
}

/** Testable architecture placeholder */
export function computeTestableArchitectureScore(_analysis: unknown[]): Promise<CategoryScore> {
  // Future: enforce layering, no direct DB/network in core business modules.
  return Promise.resolve({ score: 10, max: 10, details: "Testable architecture check not fully implemented (assumed pass)" });
}
