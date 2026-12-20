/**
 * codebase.analyze_ast import/export/symbol handlers.
 *
 * Extracted from analyze_ast.ts to satisfy quality gate
 * (max-lines-per-function: 20, max-depth: 3).
 */

import type { AnalysisResult, ImportInfo, SymbolDef } from "./analyze-ast-core.js";

/**
 * An ESTree-style node, as the analyser's parser hands it over.
 *
 * The walker dispatches on `type` and reads a handful of optional children
 * (`id`, `source`, `loc`, `declarations`, `specifiers`), so each is optional
 * rather than narrowed per node: the parser guarantees the shape a node *type*
 * implies, but this module only ever reads through these four fields.
 */

interface AstLocation {
  start?: { line?: number; column?: number }
}

/**
 * An ESTree-style node, as the analyser's parser hands it over.
 *
 * The walker dispatches on `type` and reads a handful of optional children,
 * each of which is itself a node (`id`, `source`, `loc`, `declarations`,
 * `specifiers`, `imported`, `local`, `exported`). They are typed as nodes so a
 * handler can recurse or re-dispatch without casting back and forth.
 */
export interface AstNode {
  type?: string
  name?: unknown
  /** Present on declarations; the walker reads `id.type` and `id.name` off it. */
  id?: AstNode | null
  source?: { value?: unknown }
  specifiers?: unknown[]
  declarations?: unknown[]
  declaration?: unknown
  importKind?: string
  local?: AstNode
  exported?: AstNode
  /** The imported binding of a specifier, when it names one rather than defaulting. */
  imported?: AstNode
  /** The object and property of a member expression, as access-control checks read them. */
  object?: AstNode | null
  property?: AstNode | null
  /** The `init` of a variable declarator, and the `key` of a property. */
  init?: AstNode | null
  key?: AstNode | null
  /** The `value` of a property or the literal text of a Literal node. */
  value?: unknown
  /** The `callee` of a call expression. */
  callee?: AstNode | null
  /** The arguments of a call expression, and the properties of an object. */
  arguments?: unknown[]
  properties?: unknown[]
  loc?: AstLocation
  /** Any further optional field a node kind carries; the walker reads through it. */
  [key: string]: unknown
}

/** A node that only ever carries a `name`, for the places that narrow to it. */
export function importSpecifierName(sp: AstNode): { named?: string; defaultImport?: string; namespace?: string } {
  const result: { named?: string; defaultImport?: string; namespace?: string } = {};
  if (sp.type === "ImportSpecifier") {
    const named = asName(sp.local?.name);
    if (named !== undefined) result.named = named;
  } else if (sp.type === "ImportDefaultSpecifier") {
    const defaultImport = asName(sp.local?.name);
    if (defaultImport !== undefined) result.defaultImport = defaultImport;
  } else if (sp.type === "ImportNamespaceSpecifier") {
    const namespace = asName(sp.local?.name);
    if (namespace !== undefined) result.namespace = namespace;
  }
  return result;
}

/** Read a field that must be a name, else 'undefined' for the union fields above. */
function asName(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined
}

export function handleImport(node: AstNode, result: AnalysisResult): void {
  const importInfo: ImportInfo = { moduleSpecifier: asName(node.source?.value) ?? "" };
  const named: string[] = [];
  for (const sp of node.specifiers ?? []) {
    const bound = importSpecifierName(sp as AstNode);
    if (bound.named) named.push(bound.named);
    if (bound.defaultImport) importInfo.importClause = bound.defaultImport;
    if (bound.namespace) importInfo.importClause = `* as ${String(bound.namespace)}`;
  }
  if (named.length) importInfo.namedImports = named;
  if (node.importKind === "type") importInfo.typeOnly = true;
  result.imports.push(importInfo);
}

// ============================================================
// Export handling — named
// ============================================================
export function extractVariableDeclarations(decl: AstNode, result: AnalysisResult): void {
  for (const d of decl.declarations ?? []) {
    result.exports.push({ type: "named", name: asName((d as AstNode).id?.name) ?? "" });
  }
}

function declName(decl: AstNode): string {
  return asName(decl.id?.name) ?? "<anonymous>"
}

function declLine(decl: AstNode): number {
  return decl.loc?.start?.line ?? 0
}

export function extractFunctionDeclaration(decl: AstNode, result: AnalysisResult): void {
  const name = declName(decl);
  result.exports.push({ type: "named", name });
  addSymbolLocal(result, { name, kind: "function", line: declLine(decl) });
}

export function extractClassDeclaration(decl: AstNode, result: AnalysisResult): void {
  const name = declName(decl);
  result.exports.push({ type: "named", name });
  addSymbolLocal(result, { name, kind: "class", line: declLine(decl) });
}

export function extractTypeAlias(decl: AstNode, result: AnalysisResult): void {
  const name = asName(decl.id?.name) ?? "";
  result.exports.push({ type: "named", name });
  addSymbolLocal(result, { name, kind: "type", line: declLine(decl) });
}

export function extractInterface(decl: AstNode, result: AnalysisResult): void {
  const name = asName(decl.id?.name) ?? "";
  result.exports.push({ type: "named", name });
  addSymbolLocal(result, { name, kind: "interface", line: declLine(decl) });
}

export function extractSpecifiers(specifiers: unknown[], result: AnalysisResult): void {
  for (const sp of specifiers) {
    const spec = sp as AstNode;
    if (spec.type !== "ExportSpecifier") continue;
    const local = asName(spec.local?.name);
    const exportedName = asName(spec.exported?.name) ?? "";
    const aliases = local !== exportedName && local !== undefined ? [local] : undefined;
    const exportInfo: { type: "named"; name: string; aliases?: string[] } = { type: "named", name: exportedName };
    if (aliases !== undefined) exportInfo.aliases = aliases;
    result.exports.push(exportInfo);
  }
}

export function handleExportNamed(node: AstNode, result: AnalysisResult): void {
  const declaration = node.declaration as AstNode | undefined;
  if (declaration) {
    if (declaration.type === "VariableDeclaration") return extractVariableDeclarations(declaration, result);
    if (declaration.type === "FunctionDeclaration") return extractFunctionDeclaration(declaration, result);
    if (declaration.type === "ClassDeclaration") return extractClassDeclaration(declaration, result);
    if (declaration.type === "TSTypeAliasDeclaration") return extractTypeAlias(declaration, result);
    if (declaration.type === "TSInterfaceDeclaration") return extractInterface(declaration, result);
  } else if (node.specifiers) {
    extractSpecifiers(node.specifiers, result);
  }
}

// ============================================================
// Export handling — default
// ============================================================
export function extractDefaultFunction(decl: AstNode, result: AnalysisResult): void {
  const name = declName(decl);
  result.exports.push({ type: "default", name });
  addSymbolLocal(result, { name, kind: "function", line: declLine(decl) });
}

export function extractDefaultClass(decl: AstNode, result: AnalysisResult): void {
  const name = declName(decl);
  result.exports.push({ type: "default", name });
  addSymbolLocal(result, { name, kind: "class", line: declLine(decl) });
}

export function extractDefaultIdentifier(decl: AstNode, result: AnalysisResult): void {
  result.exports.push({ type: "default", name: asName(decl.name) ?? "" });
}

export function extractDefaultArrowOrCall(decl: AstNode, result: AnalysisResult): void {
  const name = "<default function>";
  result.exports.push({ type: "default", name });
  addSymbolLocal(result, { name, kind: "function", line: declLine(decl) });
}

export function handleExportDefault(node: AstNode, result: AnalysisResult): void {
  const dec = node.declaration as AstNode | undefined;
  if (!dec) {
    result.exports.push({ type: "default", name: "<<unknown>>" });
    return;
  }
  if (dec.type === "FunctionDeclaration") return extractDefaultFunction(dec, result);
  if (dec.type === "ClassDeclaration") return extractDefaultClass(dec, result);
  if (dec.type === "Identifier") return extractDefaultIdentifier(dec, result);
  if (dec.type === "CallExpression" || dec.type === "ArrowFunctionExpression") return extractDefaultArrowOrCall(dec, result);
  result.exports.push({ type: "default", name: asName(dec.name) ?? "<<unknown>>" });
}

export function handleExportAll(_node: AstNode, result: AnalysisResult): void {
  result.exports.push({ type: "all" });
}

function addSymbolLocal(result: AnalysisResult, symbol: SymbolDef): void {
  const exists = result.symbols.some(s => s.name === symbol.name && s.kind === symbol.kind && s.line === symbol.line);
  if (!exists) result.symbols.push(symbol);
}
