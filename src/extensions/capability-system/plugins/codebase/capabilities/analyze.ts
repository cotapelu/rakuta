#!/usr/bin/env node
/**
 * codebase.analyze capability
 *
 * Analyzes a TypeScript/JavaScript file to extract:
 * - Imports (external and internal)
 * - Exports (named, default, type)
 * - Defined symbols (functions, classes, interfaces, types, variables)
 * - File statistics (lines, language)
 *
 * Returns structured data for LLM consumption.
 *
 * Split from the original 359-line God Object into focused modules:
 *   analyze-core.ts     - Types, schema, constants
 *   analyze-parsing.ts  - Import/export/symbol parsing helpers
 *   analyze-content.ts  - analyzeContent function
 *   analyze-summary.ts  - buildSummary function
 */

import { promises as fs } from "fs";
import { join } from "path";
import { analyzeFile } from "./analyze-io.js";

import { schema } from "./analyze-core.js";
export { schema };
export type { AnalysisResult, ImportInfo, ExportInfo, SymbolDef } from "./analyze-core.js";

interface AnalyzeCtx {
  cwd?: string;
  [key: string]: unknown;
}

interface AnalyzeResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(params: { file: string }, ctx: AnalyzeCtx): Promise<AnalyzeResult> {
  const cwd = ctx.cwd || process.cwd();
  const filePath = join(cwd, params.file);

  try { await fs.access(filePath); } catch {
    return { content: [{ type: "text" as const, text: `File not found: ${params.file}` }], isError: true, details: { file: params.file, exists: false } };
  }

  try {
    const { result, summary } = await analyzeFile(filePath, params.file);
    return { content: [{ type: "text" as const, text: summary }], details: result, isError: false };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { content: [{ type: "text" as const, text: `❌ Error: ${msg}` }], isError: true, details: { file: params.file, error: msg } };
  }
}

export default { execute, schema };
