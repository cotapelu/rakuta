/**
 * codebase.analyze_ast core types, schema, and AST walker.
 *
 * Extracted from analyze_ast.ts (364 lines) to satisfy quality gate
 * (max-lines: 300, max-lines-per-function: 20).
 */

import { Type } from "typebox";

export const schema = Type.Object({
  file: Type.String({ description: "File path to analyze (relative to cwd)" }),
}, { required: ["file"], additionalProperties: false });

export interface ImportInfo {
  moduleSpecifier: string;
  importClause?: string;
  namedImports?: string[];
  typeOnly?: boolean;
}

export interface ExportInfo {
  type: "named" | "default" | "type" | "all";
  name?: string;
  aliases?: string[];
}

export interface SymbolDef {
  name: string;
  kind: "function" | "class" | "interface" | "type" | "variable" | "enum" | "const" | "let";
  line: number;
  column?: number;
}

export interface AnalysisResult {
  file: string;
  exists: boolean;
  language: "ts" | "tsx" | "js" | "jsx" | "unknown";
  lines: number;
  imports: ImportInfo[];
  exports: ExportInfo[];
  symbols: SymbolDef[];
  error?: string;
}

/** Simple AST walker. */
export function walk(node: any, visitor: (n: any, parent?: any) => void, parent?: any) {
  if (!node || typeof node !== "object") return;
  visitor(node, parent);
  for (const key in node) {
    if (node[key] && typeof node[key] === "object") {
      if (Array.isArray(node[key])) {
        node[key].forEach((child: any) => walk(child, visitor, node));
      } else {
        walk(node[key], visitor, node);
      }
    }
  }
}

/** Helper: add symbol if not duplicate. */
export function addSymbol(result: AnalysisResult, symbol: SymbolDef) {
  const exists = result.symbols.some(s => s.name === symbol.name && s.kind === symbol.kind && s.line === symbol.line);
  if (!exists) result.symbols.push(symbol);
}
