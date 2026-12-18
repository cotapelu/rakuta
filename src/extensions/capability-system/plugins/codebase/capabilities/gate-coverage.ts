#!/usr/bin/env node
/**
 * Quality Gate coverage scoring logic.
 *
 * Extracted from quality_gate.ts to satisfy quality gate (max-lines: 300).
 */

import { existsSync, readFileSync } from "fs";
import { join } from "path";
import type { CategoryScore } from "./gate-types.js";

type AnyJson = Record<string, unknown>;

const COVERAGE_THRESHOLD = 80;
const PERCENT_DECIMAL_PLACES = 1;
const PERCENT_BASE = 100;

/** Percent of branches covered, from `coverage-summary.json` if present. */
export function coveragePercentFromSummary(cwd: string): number | null {
  const summaryPath = join(cwd, "coverage", "coverage-summary.json");
  if (!existsSync(summaryPath)) return null;
  const summary = JSON.parse(readFileSync(summaryPath, "utf-8")) as AnyJson;
  const total = ((summary as AnyJson).total as unknown) as AnyJson || summary;
  const branches = ((total as AnyJson).branches as unknown) as AnyJson || total;
  const pct = ((branches as AnyJson).pct as number | undefined)
    || ((branches as AnyJson).percent as number | undefined)
    || 0;
  return typeof pct === "number" ? pct : parseFloat(pct) || 0;
}

/** Percent of branches covered in one file of the final coverage report. */
export function fileBranchCoverage(file: unknown): { total: number; covered: number } {
  const fileJson = file as AnyJson;
  const branchMap = (fileJson.branchMap as AnyJson) ?? {};
  const b = (fileJson.b as AnyJson) ?? {};
  let total = 0;
  let covered = 0;
  for (const key of Object.keys(branchMap)) {
    const locations = getLocations(branchMap, key);
    total += locations.length;
    covered += countHits(b[key], locations.length);
  }
  return { total, covered };
}

function getLocations(branchMap: AnyJson, key: string): unknown[] {
  return ((branchMap as Record<string, unknown>)[key] as
    | { locations?: unknown[] }
    | undefined)?.locations || [];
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
export function coveragePercentFromFinal(cwd: string): number {
  const covPath = join(cwd, "coverage", "coverage-final.json");
  if (!existsSync(covPath)) return -1; // no data at all
  const cov = JSON.parse(readFileSync(covPath, "utf-8")) as Record<string, AnyJson>;
  let totalBranches = 0;
  let coveredBranches = 0;
  for (const file of Object.values(cov)) {
    const counted = fileBranchCoverage(file);
    totalBranches += counted.total;
    coveredBranches += counted.covered;
  }
  return totalBranches === 0 ? PERCENT_BASE : (coveredBranches / totalBranches) * PERCENT_BASE;
}

/** Coverage category score on the 10-point scale (full marks at ≥80%). */
export function coverageCategory(percent: number): CategoryScore {
  const score = percent >= COVERAGE_THRESHOLD ? 10 : Math.round((percent / COVERAGE_THRESHOLD) * 10);
  return { score, max: 10, details: `Branch coverage: ${percent.toFixed(PERCENT_DECIMAL_PLACES)}%`, percent };
}

/** Coverage score from vitest coverage data */
export function computeCoverageScore(cwd: string): CategoryScore {
  try {
    const summaryPercent = coveragePercentFromSummary(cwd);
    if (summaryPercent !== null) return coverageCategory(summaryPercent);
    const finalPercent = coveragePercentFromFinal(cwd);
    if (finalPercent === -1) {
      return { score: 0, max: 10, details: "No coverage data found (run npm test)", percent: 0 };
    }
    return coverageCategory(finalPercent);
  } catch (e) {
    return { score: 0, max: 10, details: `Error reading coverage: ${(e as Error).message}`, percent: 0 };
  }
}

/** Testable architecture placeholder */
export async function computeTestableArchitectureScore(_analysis: unknown[]): Promise<CategoryScore> {
  // Future: enforce layering, no direct DB/network in core business modules.
  return { score: 10, max: 10, details: "Testable architecture check not fully implemented (assumed pass)" };
}
