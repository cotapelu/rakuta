/**
 * codebase.analyze_ast path security helpers.
 *
 * Extracted from analyze_ast.ts to satisfy quality gate
 * (max-lines-per-function: 20, max-depth: 3).
 */

import { promises as fs } from "fs";
import { resolveSecurePath } from "../../../../tools/utils/path-security.js";

export function resolveAnalysisTarget(cwd: string, requested: string): { filePath: string } | { error: any } {
  try {
    return { filePath: resolveSecurePath(cwd, requested) };
  } catch (err) {
    return {
      error: {
        content: [{ type: "text" as const, text: `Access denied: ${String(err)}` }],
        isError: true,
        details: { file: requested, error: "path_traversal" },
      },
    };
  }
}

export async function targetExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}
