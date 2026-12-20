/**
 * codebase.analyze_ast symbol collectors.
 *
 * Extracted from analyze_ast.ts to satisfy quality gate
 * (max-lines-per-function: 20, max-depth: 3).
 */

import type { AnalysisResult, SymbolDef } from "./analyze-ast-core.js";

interface ASTNodeLoc {
  start: { line: number; column: number }
  end: { line: number; column: number }
}

interface ASTIdentifier {
  type: string
  name: string
  loc: ASTNodeLoc
}

export interface ASTNode {
  id?: ASTIdentifier | null
  type: string
  kind?: "const" | "let" | "var"
  loc: ASTNodeLoc
  [key: string]: unknown
}

export function handleVariableDeclarator(node: ASTNode, parent: ASTNode | undefined, result: AnalysisResult): void {
  if (node.id === null || node.id === undefined || node.id.type !== "Identifier") return;
  const parentKind = parent?.kind;
  const kind = symbolKind(parentKind);
  addSymbolLocal(result, { name: node.id.name, kind, line: node.loc.start.line, column: node.loc.start.column });
}

function symbolKind(parentKind: "const" | "let" | "var" | undefined): SymbolDef["kind"] {
  if (parentKind === "const") return "const";
  if (parentKind === "let") return "let";
  return "variable";
}

export function handleFunctionDeclaration(node: ASTNode, result: AnalysisResult): void {
  if (node.id) addSymbolLocal(result, { name: node.id.name, kind: "function", line: node.loc.start.line });
}

export function handleClassDeclaration(node: ASTNode, result: AnalysisResult): void {
  if (node.id) addSymbolLocal(result, { name: node.id.name, kind: "class", line: node.loc.start.line });
}

export function handleTSTypeAlias(node: ASTNode, result: AnalysisResult): void {
  if (node.id) addSymbolLocal(result, { name: node.id.name, kind: "type", line: node.loc.start.line });
}

export function handleTSInterface(node: ASTNode, result: AnalysisResult): void {
  if (node.id) addSymbolLocal(result, { name: node.id.name, kind: "interface", line: node.loc.start.line });
}

export function handleTSEnum(node: ASTNode, result: AnalysisResult): void {
  if (node.id) addSymbolLocal(result, { name: node.id.name, kind: "enum", line: node.loc.start.line });
}

function addSymbolLocal(result: AnalysisResult, symbol: SymbolDef): void {
  const exists = result.symbols.some(s => s.name === symbol.name && s.kind === symbol.kind && s.line === symbol.line);
  if (!exists) result.symbols.push(symbol);
}
