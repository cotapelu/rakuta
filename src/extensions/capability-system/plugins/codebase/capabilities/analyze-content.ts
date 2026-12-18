#!/usr/bin/env node
/**
 * codebase.analyze content analysis.
 *
 * Extracted from analyze.ts to satisfy quality gate
 * (max-lines-per-function: 20).
 */

import type { ImportInfo, ExportInfo, SymbolDef } from "./analyze-core.js";
import { tryParseImport, tryParseExport, tryParseSymbol } from "./analyze-parsing.js";

export function analyzeContent(content: string): { imports: ImportInfo[]; exports: ExportInfo[]; symbols: SymbolDef[] } {
  const lines = content.split('\n');
  const imports: ImportInfo[] = [];
  const exports: ExportInfo[] = [];
  const symbols: SymbolDef[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    if (tryParseImport(line, lineNum, imports)) continue;
    if (tryParseExport(line, lineNum, exports, symbols)) continue;
    if (tryParseSymbol(line, lineNum, symbols)) continue;
  }

  return { imports, exports, symbols };
}
