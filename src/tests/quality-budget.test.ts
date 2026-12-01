/**
 * Quality budget gate tests — the native (oxc-analyser) measurement.
 *
 * The gate used to count ESLint rule messages; the migration to the vp
 * toolchain replaced that with the repository's own analyser
 * (`quality-gate-analysis.ts`), because oxlint does not implement
 * max-lines-per-function / complexity (positive-controlled).
 */

import { describe, expect, it, vi } from "vitest";
import { QUALITY_BUDGET, exceededBudgets, main, renderBudget, type QualityBudget } from "../tools/release/quality-budget.js";

const measurement = (functionLengthViolations: number, complexityViolations: number) => ({
  functionLengthViolations,
  complexityViolations,
});

describe("quality budget decision logic", () => {
  it("reports a clean run as within budget", async () => {
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    await main([], measurement(0, 0));
    expect(exceededBudgets(measurement(0, 0), QUALITY_BUDGET)).toEqual([]);
    out.mockRestore();
  });

  it("names each exceeded budget", () => {
    const budget: QualityBudget = { maxFunctionLengthViolations: 10, maxComplexityViolations: 5 };
    expect(exceededBudgets(measurement(11, 6), budget)).toEqual([
      "function length violations: 11 > 10",
      "complexity violations: 6 > 5",
    ]);
    expect(exceededBudgets(measurement(10, 5), budget)).toEqual([]);
  });

  it("accepts a measurement exactly at the budget", () => {
    const budget: QualityBudget = { maxFunctionLengthViolations: 10, maxComplexityViolations: 5 };
    expect(exceededBudgets(measurement(10, 5), budget)).toEqual([]);
  });

  it("renders the budget in the source-file format", () => {
    expect(renderBudget({ maxFunctionLengthViolations: 3, maxComplexityViolations: 4 })).toBe(
      [
        "export const QUALITY_BUDGET: QualityBudget = {",
        "  maxFunctionLengthViolations: 3,",
        "  maxComplexityViolations: 4,",
        "};",
      ].join("\n"),
    );
  });

  it("fails the entry point when a budget is exceeded", async () => {
    const error = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const previous = process.exitCode;
    await main([], measurement(999, 0));
    expect(error).toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    process.exitCode = previous;
    error.mockRestore();
  });

  it("prints the re-baseline suggestion for --update without failing", async () => {
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    await main(["--update"], measurement(7, 8));
    expect(out).toHaveBeenCalled();
    expect(process.exitCode).toBeUndefined();
    out.mockRestore();
  });
});

