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

/** Simple AST node type for walking. */
interface AstNode {
  type: string;
  [key: string]: unknown;
}

/** Simple AST walker. */
export function walk(node: unknown, visitor: (n: AstNode, parent?: AstNode) => void, parent?: AstNode): void {
  if (node === null || typeof node !== "object") return;
  visitor(node as AstNode, parent);
  walkChildren(node as Record<string, unknown>, visitor);
}

function walkChildren(obj: Record<string, unknown>, visitor: (n: AstNode, parent?: AstNode) => void): void {
  for (const key of Object.keys(obj)) {
    const child = obj[key];
    if (child !== null && typeof child === "object") {
      const entries = Array.isArray(child) ? child : [child];
      for (const entry of entries) {
        walk(entry as AstNode, visitor, obj as AstNode);
      }
    }
  }
}

/** Helper: add symbol if not duplicate. */
export function addSymbol(result: AnalysisResult, symbol: SymbolDef): void {
  const exists = result.symbols.some(s => s.name === symbol.name && s.kind === symbol.kind && s.line === symbol.line);
  if (!exists) result.symbols.push(symbol);
}
