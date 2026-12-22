#!/usr/bin/env node
/**
 * Quality Gate scoring logic.
 *
 * Extracted from quality_gate.ts to satisfy quality gate (max-lines: 300).
 * Provides:
 * - analyzeFiles: parse AST and collect function stats/imports
 * - computeAllScores: compute all 8 category scores
 * - measureExportCompliance: check async functions for error handling / input validation
 * - complianceScore: compute 10-point category score from compliance count
 */

import { promises as fsp } from "fs";
import { join } from "path";
import { parseAST } from "./gate-parse.js";
import {
  collectFunctionStats,
  collectImports,
  exportedFunctions,
  hasErrorHandling,
  hasInputValidation,
} from "./gate-ast.js";
import {
  computeCoverageScore,
  computeTestableArchitectureScore,
} from "./gate-coverage.js";
import { computeDuplicationScore } from "./gate-duplication.js";
import { computeSecretsScore } from "./gate-secrets.js";
import type { AnalysisFile, CategoryScore, FunctionStat } from "./gate-types.js";

const FUNCTION_SIZE_LIMIT = 20;
const COMPLEXITY_LIMIT = 10;
const COMPLEXITY_SCORE_THRESHOLD = 2;
const SIZE_SCORE_THRESHOLD = 5;
const MAX_FAIL_DETAILS = 3;

interface ExportComplianceResult {
  compliant: number;
  total: number;
  failDetails: string[];
}

/** Parse one file and collect its analysis. */
export async function analyzeFile(cwd: string, relPath: string): Promise<AnalysisFile> {
  const content = await fsp.readFile(join(cwd, relPath), "utf-8");
  const ast = await parseAST(content, relPath);
  const functions = collectFunctionStats(ast);
  const imports = collectImports(ast);
  return { path: relPath, functions, imports };
}

/** Parse and analyze multiple files. */
export async function analyzeFiles(cwd: string, files: string[]): Promise<AnalysisFile[]> {
  const results: AnalysisFile[] = [];
  for (const relPath of files) {
    try {
      results.push(await analyzeFile(cwd, relPath));
    } catch {
      // skip unparseable files
    }
  }
  return results;
}

/** Compute function size score (≤20 lines = 10 pts). */
function functionSizeScore(functions: FunctionStat[]): CategoryScore {
  if (functions.length === 0) return { score: 10, max: 10, details: "No functions found" };
  const oversized = functions.filter((f) => f.endLine - f.startLine + 1 > FUNCTION_SIZE_LIMIT);
  const score = Math.max(0, 10 - oversized.length * SIZE_SCORE_THRESHOLD);
  return {
    score,
    max: 10,
    details:
      oversized.length === 0
        ? "All functions ≤20 lines"
        : `${oversized.length} function(s) exceed 20 lines`,
  };
}

/** Compute complexity score (≤10 = 10 pts). */
function complexityScore(functions: FunctionStat[]): CategoryScore {
  if (functions.length === 0) return { score: 10, max: 10, details: "No functions found" };
  const overComplex = functions.filter((f) => f.complexity > COMPLEXITY_LIMIT);
  const score = Math.max(0, 10 - overComplex.length * COMPLEXITY_SCORE_THRESHOLD);
  return {
    score,
    max: 10,
    details:
      overComplex.length === 0
        ? "All functions ≤10 complexity"
        : `${overComplex.length} function(s) exceed complexity 10`,
  };
}

/** Compute duplication score using shared logic. */
export { computeDuplicationScore } from "./gate-duplication.js";

/** Compute secrets score using shared logic. */
export { computeSecretsScore } from "./gate-secrets.js";

/** Compute coverage score using shared logic. */
export { computeCoverageScore, computeTestableArchitectureScore } from "./gate-coverage.js";

/** Collect compliance stats from one file's exported functions. */
function checkFileExports(
  relPath: string,
  ast: unknown,
  asyncOnly: boolean,
  checkFn: (ast: unknown) => boolean,
): { total: number; compliant: number; failDetails: string[] } {
  const failDetails: string[] = [];
  let total = 0;
  let compliant = 0;
  const exported = exportedFunctions(ast, asyncOnly);
  for (const fn of exported) {
    total++;
    if (checkFn(fn)) {
      compliant++;
    } else {
      failDetails.push(`${relPath} - exported function missing ${checkFn.name.replace(/^has/, "").toLowerCase()}`);
    }
  }
  return { total, compliant, failDetails };
}

/** Read one file, parse AST, and collect export compliance stats. */
async function readAndCheckFile(
  cwd: string,
  relPath: string,
  asyncOnly: boolean,
  checkFn: (ast: unknown) => boolean,
): Promise<{ total: number; compliant: number; failDetails: string[] }> {
  try {
    const content = await fsp.readFile(join(cwd, relPath), "utf-8");
    const ast = await parseAST(content, relPath);
    return checkFileExports(relPath, ast, asyncOnly, checkFn);
  } catch {
    return { total: 0, compliant: 0, failDetails: [] };
  }
}

/** Check compliance of exported async functions for error handling / input validation. */
export async function measureExportCompliance(
  cwd: string,
  files: string[],
  asyncOnly: boolean,
  checkFn: (ast: unknown) => boolean,
): Promise<ExportComplianceResult> {
  const results = await Promise.all(files.map((relPath) => readAndCheckFile(cwd, relPath, asyncOnly, checkFn)));
  const total = results.reduce((sum, r) => sum + r.total, 0);
  const compliant = results.reduce((sum, r) => sum + r.compliant, 0);
  const failDetails = results.flatMap((r) => r.failDetails);
  return { compliant, total, failDetails };
}

/** Compute 10-point category score from compliance count. */
export function complianceScore(
  result: ExportComplianceResult,
  totalLabel: string,
  failLabel: string,
): CategoryScore {
  if (result.total === 0) {
    return { score: 10, max: 10, details: `No ${totalLabel} to check` };
  }
  const pct = result.compliant / result.total;
  const score = Math.round(pct * 10);
  return {
    score,
    max: 10,
    details:
      score === 10
        ? `All ${result.total} ${totalLabel} compliant`
        : `${result.total - result.compliant} ${failLabel}: ${result.failDetails.slice(0, MAX_FAIL_DETAILS).join("; ")}`,
  };
}

/** Build the async Promise.all entries for measureExportCompliance calls. */
function buildCompliancePromises(
  cwd: string,
  files: string[],
): Promise<CategoryScore>[] {
  return [
    measureExportCompliance(cwd, files, true, hasErrorHandling).then((r) =>
      complianceScore(r, "public async functions", "public async functions missing error handling"),
    ),
    measureExportCompliance(cwd, files, false, hasInputValidation).then((r) =>
      complianceScore(r, "public functions with parameters", "public functions missing input validation"),
    ),
  ];
}

/** Build the basic (non-compliance) Promise.all entries for score computation. */
function buildBasicPromises(
  cwd: string,
  analysis: AnalysisFile[],
  files: string[],
): Promise<CategoryScore>[] {
  const allFunctions = analysis.flatMap((a) => a.functions);
  return [
    Promise.resolve(functionSizeScore(allFunctions)),
    Promise.resolve(complexityScore(allFunctions)),
    computeDuplicationScore(cwd, files),
    computeSecretsScore(cwd, files),
    computeCoverageScore(cwd),
    computeTestableArchitectureScore(analysis),
  ];
}

/** Compute all 8 category scores. */
export async function computeAllScores(
  cwd: string,
  analysis: AnalysisFile[],
  files: string[],
): Promise<Record<string, CategoryScore>> {
  const [size, complexity, duplication, secrets, coverage, testableArch, errorHandling, inputValidation] =
    await Promise.all([...buildBasicPromises(cwd, analysis, files), ...buildCompliancePromises(cwd, files)]);

  return {
    functionSize: size as CategoryScore,
    complexity: complexity as CategoryScore,
    duplication: duplication as CategoryScore,
    secrets: secrets as CategoryScore,
    coverage: coverage as CategoryScore,
    testableArchitecture: testableArch as CategoryScore,
    errorHandling: errorHandling as CategoryScore,
    inputValidation: inputValidation as CategoryScore,
  };
}
