#!/usr/bin/env node
/**
 * codebase.analyze summary building.
 *
 * Extracted from analyze.ts to satisfy quality gate
 * (max-lines-per-function: 20).
 */

import type { ImportInfo, ExportInfo, SymbolDef } from "./analyze-core.js";

export function buildSummary(file: string, lines: number, language: string, imports: ImportInfo[], exports: ExportInfo[], symbols: SymbolDef[]): string {
  return [
    `📄 File: ${file}`,
    `📏 Lines: ${lines}`,
    `🔤 Language: ${language}`,
    ``,
    `📥 Imports (${imports.length}):`,
    ...imports.map((imp, i) => `  ${i + 1}. ${(imp.importClause ?? '') !== '' ? (imp.importClause ?? '') + ' ' : ''}from "${imp.moduleSpecifier}"`),
    ``,
    `📤 Exports (${exports.length}):`,
    ...exports.map((exp, i) => `  ${i + 1}. ${exp.type} ${exp.name}${exp.aliases !== undefined ? ' as ' + exp.aliases.join(', ') : ''}`),
    ``,
    `🔧 Symbols (${symbols.length}):`,
    ...symbols.map((sym, i) => `  ${i + 1}. ${sym.kind} ${sym.name} (line ${sym.line})`),
  ].join('\n');
}
