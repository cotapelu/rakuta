#!/usr/bin/env node
/**
 * Quality Gate scoring logic.
 *
 * Extracted from quality_gate.ts to satisfy quality gate (max-lines: 300).
 */

import { promises as fsp } from "fs";
import { join } from "path";
import { parseAST } from "./gate-parse.js";
import { collectFunctionStats, collectImports, exportedFunctions } from "./gate-ast.js";
import type { AnalysisFile, CategoryScore } from "./gate-types.js";
import { discoverSourceFiles, excludedFromSizeScoring, isScorableSource } from "./gate-discovery.js";
import { computeCoverageScore, computeTestableArchitectureScore } from "./gate-coverage.js";

export { computeCoverageScore, computeTestableArchitectureScore };

const MAX_FUNCTION_LINES = 20;
const COMPLIANCE_CATEGORY_MAX = 20;
const COVERAGE_THRESHOLD = 80;
const PERCENT_BASE = 100;

/** Functions over 20 lines in scored code (analysis infrastructure excluded). */
export function scoreFunctionSize(analysis: AnalysisFile[]): CategoryScore {
  const oversized: Array<{ file: string; name: string; size: number }> = [];
  for (const file of analysis) {
    if (excludedFromSizeScoring(file.path)) continue;
    for (const func of file.functions) {
      const size = func.endLine - func.startLine + 1;
      if (size > MAX_FUNCTION_LINES) oversized.push({ file: file.path, name: func.name, size });
    }
  }
  if (oversized.length === 0) return { score: 10, max: 10, details: `All functions ≤ ${MAX_FUNCTION_LINES} lines` };
  const first = oversized[0];
  return {
    score: 0,
    max: 10,
    details: `${oversized.length} function(s) exceed ${MAX_FUNCTION_LINES} lines (e.g., ${first.file}:${first.name}(${first.size} lines))`,
  };
}

/** Functions with cyclomatic complexity over 10 in scored code. */
export function scoreComplexity(analysis: AnalysisFile[]): CategoryScore {
  const complex: Array<{ file: string; name: string; cc: number }> = [];
  for (const file of analysis) {
    if (excludedFromSizeScoring(file.path)) continue;
    for (const func of file.functions) {
      if (func.complexity > 10) complex.push({ file: file.path, name: func.name, cc: func.complexity });
    }
  }
  if (complex.length === 0) return { score: 10, max: 10, details: "All functions have complexity ≤ 10" };
  const first = complex[0];
  return {
    score: 0,
    max: 10,
    details: `${complex.length} function(s) exceed CC ≤10 (e.g., ${first.file}:${first.name}=CC${first.cc})`,
  };
}

/** Read one file and measure its exported functions; an unreadable file counts nothing. */
export async function scoreFileExports(
  cwd: string,
  relPath: string,
  asyncOnly: boolean,
  satisfies: (node: unknown) => boolean,
): Promise<{ missing: number; total: number }> {
  try {
    const ast = await parseAST(await fsp.readFile(join(cwd, relPath), "utf-8"), relPath);
    let missing = 0;
    let total = 0;
    for (const fn of exportedFunctions(ast, asyncOnly)) {
      total += 1;
      if (!satisfies(fn)) missing += 1;
    }
    return { missing, total };
  } catch {
    return { missing: 0, total: 0 };
  }
}

/**
 * How many exported functions fail `satisfies`, and how many were examined.
 *
 * A file that cannot be read or parsed is skipped, so one bad path never aborts
 * the whole category.
 */
export async function measureExportCompliance(
  cwd: string,
  files: string[],
  asyncOnly: boolean,
  satisfies: (node: unknown) => boolean,
): Promise<{ missing: number; total: number }> {
  let missing = 0;
  let total = 0;
  for (const relPath of files) {
    if (!isScorableSource(relPath)) continue;
    const measured = await scoreFileExports(cwd, relPath, asyncOnly, satisfies);
    missing += measured.missing;
    total += measured.total;
  }
  return { missing, total };
}

/**
 * Score a compliance measurement on this gate's standard 20-point curve:
 * full marks only at complete coverage, 0.8 of the marks at 80%, and a rounded
 * proportion below that. A category with nothing to measure scores full marks.
 */
export function complianceScore(
  measured: { missing: number; total: number },
  vacuousSubject: string,
  missingDetails: string,
): CategoryScore {
  if (measured.total === 0) {
    return { score: COMPLIANCE_CATEGORY_MAX, max: COMPLIANCE_CATEGORY_MAX, details: `No ${vacuousSubject} (perfect vacuous)` };
  }
  const coverage = (measured.total - measured.missing) / measured.total;
  const score =
    coverage >= COVERAGE_THRESHOLD / PERCENT_BASE
      ? (coverage === 1 ? 1 : COVERAGE_THRESHOLD / PERCENT_BASE) * COMPLIANCE_CATEGORY_MAX
      : Math.round(coverage * COMPLIANCE_CATEGORY_MAX);
  return {
    score,
    max: COMPLIANCE_CATEGORY_MAX,
    details: `${measured.missing}/${measured.total} ${missingDetails}`,
  };
}

/** Analyze files to collect AST stats. */
export async function analyzeFiles(cwd: string, files: string[]): Promise<AnalysisFile[]> {
  const results: AnalysisFile[] = [];
  for (const relPath of files) {
    try {
      const ast = await parseAST(await fsp.readFile(join(cwd, relPath), "utf-8"), relPath);
      results.push({ path: relPath, functions: collectFunctionStats(ast), imports: collectImports(ast) });
    } catch (e: any) {
      process.stderr.write(`Skipping ${relPath}: ${String(e)}` + "\n");
    }
  }
  return results;
}

/** Load and analyze source files for the gate. */
export async function loadAnalysisForGate(
  cwd: string,
): Promise<{ files: string[]; analysis: AnalysisFile[] } | null> {
  const files = await discoverSourceFiles(cwd);
  if (files.length === 0) return null;
  return { files, analysis: await analyzeFiles(cwd, files) };
}

/** Score every category for one run against a discovered file set. */
export async function computeAllScores(
  cwd: string,
  analysis: AnalysisFile[],
  files: string[],
): Promise<Record<string, CategoryScore>> {
  const mods = await loadGateModules();
  return buildScores(mods, cwd, analysis, files);
}

async function loadGateModules(): Promise<{
  dup: any;
  sec: any;
  cov: any;
  err: any;
  val: any;
}> {
  const [dup, sec, cov, err, val] = await Promise.all([
    import("./gate-duplication.js"),
    import("./gate-secrets.js"),
    import("./gate-coverage.js"),
    import("./gate-error-handling.js"),
    import("./gate-input-validation.js"),
  ]);
  return { dup, sec, cov, err, val };
}

function buildScores(
  mods: { dup: any; sec: any; cov: any; err: any; val: any },
  cwd: string,
  analysis: AnalysisFile[],
  files: string[],
): Record<string, CategoryScore> {
  return {
    functionSize: scoreFunctionSize(analysis),
    complexity: scoreComplexity(analysis),
    duplication: mods.dup.computeDuplicationScore(cwd, files),
    secrets: mods.sec.computeSecretsScore(cwd, files),
    coverage: mods.cov.computeCoverageScore(cwd),
    testableArchitecture: mods.cov.computeTestableArchitectureScore(analysis),
    errorHandling: mods.err.computeErrorHandlingScore(cwd, files),
    inputValidation: mods.val.computeInputValidationScore(cwd, files),
  };
}
