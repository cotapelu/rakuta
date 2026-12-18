#!/usr/bin/env node
/**
 * Quality Gate input validation scoring.
 *
 * Extracted from quality_gate.ts to satisfy quality gate (max-lines: 300).
 */

import { measureExportCompliance, complianceScore } from "./gate-scoring.js";
import { hasInputValidation } from "./gate-ast.js";
import type { CategoryScore } from "./gate-types.js";

/** Input validation scoring: check that external inputs are validated */
export async function computeInputValidationScore(
  cwd: string,
  files: string[],
): Promise<CategoryScore> {
  return complianceScore(
    await measureExportCompliance(cwd, files, false, hasInputValidation),
    "public functions with parameters",
    "public functions missing input validation",
  );
}
