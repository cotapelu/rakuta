#!/usr/bin/env node
/**
 * codebase.analyze I/O layer.
 *
 * Extracted from analyze.ts to satisfy quality gate
 * (max-lines-per-function: 20).
 */

import { promises as fs } from "fs";
import type { AnalysisResult } from "./analyze-core.js";
import { analyzeContent } from "./analyze-content.js";
import { buildSummary } from "./analyze-summary.js";

type CodeLanguage = "json" | "unknown" | "ts" | "tsx" | "js" | "jsx";

function isCodeExtension(ext: string): boolean {
  return ["ts", "tsx", "js", "jsx", "json"].includes(ext);
}

export async function analyzeFile(filePath: string, file: string): Promise<{ result: AnalysisResult; summary: string }> {
  const content = await fs.readFile(filePath, "utf-8");
  const lines = content.split('\n').length;
  const ext = file.split('.').pop()?.toLowerCase() ?? '';
  const language = (isCodeExtension(ext) ? ext : 'unknown') as CodeLanguage;
  const { imports, exports, symbols } = analyzeContent(content);
  const result: AnalysisResult = {
    file,
    exists: true,
    language,
    lines,
    imports,
    exports,
    symbols
  };
  const summary = buildSummary(file, lines, language, imports, exports, symbols);
  return { result, summary };
}
