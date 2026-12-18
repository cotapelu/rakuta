#!/usr/bin/env node
/**
 * Quality Gate error handling scoring.
 *
 * Extracted from quality_gate.ts to satisfy quality gate (max-lines: 300).
 */

import { measureExportCompliance, complianceScore } from "./gate-scoring.js";
import { hasErrorHandling } from "./gate-ast.js";
import type { CategoryScore } from "./gate-types.js";

/** Error handling scoring: ensure exported async functions have try/catch or error boundaries */
export async function computeErrorHandlingScore(
  cwd: string,
  files: string[],
): Promise<CategoryScore> {
  return complianceScore(
    await measureExportCompliance(cwd, files, true, hasErrorHandling),
    "public async functions",
    "public async functions missing error handling",
  );
}
