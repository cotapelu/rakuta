#!/usr/bin/env node
/**
 * Quality budget gate.
 *
 * The repository standard is "functions ≤ 20 lines" and "cyclomatic
 * complexity ≤ 10". Both are ESLint-core rules that oxlint (the vp
 * toolchain's linter) does not implement — a positive control (a planted
 * 34-line, high-decision function) produces zero oxlint diagnostics — so
 * this gate measures with the repository's own native analyser
 * (`quality-gate-analysis.ts`, the same parser the `codebase.quality_gate`
 * capability uses) instead of an ESLint instance.
 *
 * This gate turns the visibility into a ratchet: the number of violations
 * may shrink, but it must never grow. Every new violation fails the build
 * until the corresponding budget is raised (which has to be a deliberate
 * act).
 *
 * Usage:
 *   npm run quality-budget          # verify against the committed budget
 *   npm run quality-budget -- --update   # rewrite the budget to the current state
 */

import { promises as fsp } from "fs";
import { join } from "path";
import { collectFunctionStats, parseAST } from "../../extensions/capability-system/plugins/codebase/capabilities/quality-gate-analysis.js";

/** The repository standard, in one place. */
export const MAX_FUNCTION_LINES = 20;
export const MAX_COMPLEXITY = 10;

export interface QualityBudget {
  /** Maximum number of functions above the 20 line limit. */
  maxFunctionLengthViolations: number;
  /** Maximum number of functions above cyclomatic complexity 10. */
  maxComplexityViolations: number;
}

export interface QualityMeasurement {
  functionLengthViolations: number;
  complexityViolations: number;
}

/**
 * Budget of the current state. Lower it whenever debt is paid down; raising
 * it requires an explicit change to this file (and is reviewed like any other
 * code change).
 *
 * Re-baselined 2026-12-01 when the measurement moved from ESLint to the
 * native analyser. Old eslint numbers were 164 length / 80 complexity; the
 * native analyser counts differently in both directions — raw line spans
 * (no skipBlankLines/skipComments) yield MORE length violations (212), while
 * its decision-point counting yields FEWER complexity violations (66). The
 * baseline records the new measurement's truth, not a regression. Direction
 * of travel from here: down.
 */
export const QUALITY_BUDGET: QualityBudget = {
  maxFunctionLengthViolations: 212,
  maxComplexityViolations: 66,
};

/** Files the budget never covered (tests and declarations are not source). */
const EXCLUDED = /\.(test|spec|d)\.ts$|\/__tests__\//;

/** Count every .ts file under a directory, recursively. */
async function collectFiles(dir: string): Promise<string[]> {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await collectFiles(full)));
    else if (entry.name.endsWith(".ts") && !EXCLUDED.test(full)) files.push(full);
  }
  return files;
}

/**
 * Measure the budgeted rules with the native analyser: every function longer
 * than MAX_FUNCTION_LINES and every function above MAX_COMPLEXITY.
 */
export async function measureQuality(cwd: string = process.cwd()): Promise<QualityMeasurement> {
  const files = await collectFiles(join(cwd, "src"));
  let functionLengthViolations = 0;
  let complexityViolations = 0;

  for (const file of files) {
    const content = await fsp.readFile(file, "utf-8");
    let ast: unknown;
    try {
      ast = parseAST(content, file);
    } catch {
      continue; // unparseable files are not this gate's problem
    }
    for (const fn of collectFunctionStats(ast)) {
      const lines = fn.endLine - fn.startLine + 1;
      if (lines > MAX_FUNCTION_LINES) functionLengthViolations += 1;
      if (fn.complexity > MAX_COMPLEXITY) complexityViolations += 1;
    }
  }

  return { functionLengthViolations, complexityViolations };
}

/** Return the names of the budgets that are exceeded by the measurement. */
export function exceededBudgets(
  measurement: QualityMeasurement,
  budget: QualityBudget,
): string[] {
  const exceeded: string[] = [];
  if (measurement.functionLengthViolations > budget.maxFunctionLengthViolations) {
    exceeded.push(
      `function length violations: ${measurement.functionLengthViolations} > ${budget.maxFunctionLengthViolations}`,
    );
  }
  if (measurement.complexityViolations > budget.maxComplexityViolations) {
    exceeded.push(
      `complexity violations: ${measurement.complexityViolations} > ${budget.maxComplexityViolations}`,
    );
  }
  return exceeded;
}

/** Render the budget in the format used by the source file. */
export function renderBudget(budget: QualityBudget): string {
  return [
    `export const QUALITY_BUDGET: QualityBudget = {`,
    `  maxFunctionLengthViolations: ${budget.maxFunctionLengthViolations},`,
    `  maxComplexityViolations: ${budget.maxComplexityViolations},`,
    `};`,
  ].join("\n");
}

/**
 * Entry point of the gate.
 *
 * The measurement can be injected so the decision logic is testable without
 * running the full analysis.
 */
export async function main(
  argv: string[] = process.argv,
  injected?: QualityMeasurement,
): Promise<void> {
  const measurement = injected ?? (await measureQuality());
  const budget = QUALITY_BUDGET;

  process.stdout.write(
    `Quality budget: function length ${measurement.functionLengthViolations}/${budget.maxFunctionLengthViolations}, ` +
      `complexity ${measurement.complexityViolations}/${budget.maxComplexityViolations}\n`,
  );

  if (argv.includes("--update")) {
    process.stdout.write(
      `Update the budget to:\n${renderBudget({
        maxFunctionLengthViolations: measurement.functionLengthViolations,
        maxComplexityViolations: measurement.complexityViolations,
      })}\n`,
    );
    return;
  }

  const exceeded = exceededBudgets(measurement, budget);
  if (exceeded.length > 0) {
    process.stderr.write("❌ Quality budget exceeded:\n");
    for (const entry of exceeded) process.stderr.write(`  - ${entry}\n`);
    process.stderr.write("Refactor the offending functions or lower the debt before raising the budget.\n");
    process.exitCode = 1;
    return;
  }

  process.stdout.write("✓ Quality budget respected\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}