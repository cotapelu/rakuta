/**
 * codebase.analyze_ast import/export/symbol handlers.
 *
 * Extracted from analyze_ast.ts to satisfy quality gate
 * (max-lines-per-function: 20, max-depth: 3).
 */

import type { AnalysisResult, ImportInfo, SymbolDef } from "./analyze-ast-core.js";

/** The import name one specifier binds, by its AST kind. */
export function importSpecifierName(sp: any): { named?: string; defaultImport?: string; namespace?: string } {
  if (sp.type === "ImportSpecifier") return { named: sp.local.name };
  if (sp.type === "ImportDefaultSpecifier") return { defaultImport: sp.local.name };
  if (sp.type === "ImportNamespaceSpecifier") return { namespace: sp.local.name };
  return {};
}

export function handleImport(node: any, result: AnalysisResult) {
  const importInfo: ImportInfo = { moduleSpecifier: node.source.value };
  const named: string[] = [];
  for (const sp of node.specifiers) {
    const bound = importSpecifierName(sp);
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
export function extractVariableDeclarations(decl: any, result: AnalysisResult) {
  decl.declarations.forEach((d: any) => {
    result.exports.push({ type: "named", name: d.id.name });
  });
}

export function extractFunctionDeclaration(decl: any, result: AnalysisResult) {
  const name = decl.id?.name || "<anonymous>";
  result.exports.push({ type: "named", name });
  addSymbolLocal(result, { name, kind: "function", line: decl.loc.start.line });
}

export function extractClassDeclaration(decl: any, result: AnalysisResult) {
  const name = decl.id?.name || "<anonymous>";
  result.exports.push({ type: "named", name });
  addSymbolLocal(result, { name, kind: "class", line: decl.loc.start.line });
}

export function extractTypeAlias(decl: any, result: AnalysisResult) {
  const name = decl.id.name;
  result.exports.push({ type: "named", name });
  addSymbolLocal(result, { name, kind: "type", line: decl.loc.start.line });
}

export function extractInterface(decl: any, result: AnalysisResult) {
  const name = decl.id.name;
  result.exports.push({ type: "named", name });
  addSymbolLocal(result, { name, kind: "interface", line: decl.loc.start.line });
}

export function extractSpecifiers(specifiers: any[], result: AnalysisResult) {
  for (const sp of specifiers) {
    if (sp.type === "ExportSpecifier") {
      const aliases = sp.local.name !== sp.exported.name ? [sp.local.name] : undefined;
      result.exports.push({ type: "named", name: sp.exported.name, aliases });
    }
  }
}

export function handleExportNamed(node: any, result: AnalysisResult) {
  if (node.declaration) {
    const decl = node.declaration;
    if (decl.type === "VariableDeclaration") return extractVariableDeclarations(decl, result);
    if (decl.type === "FunctionDeclaration") return extractFunctionDeclaration(decl, result);
    if (decl.type === "ClassDeclaration") return extractClassDeclaration(decl, result);
    if (decl.type === "TSTypeAliasDeclaration") return extractTypeAlias(decl, result);
    if (decl.type === "TSInterfaceDeclaration") return extractInterface(decl, result);
  } else if (node.specifiers) {
    extractSpecifiers(node.specifiers, result);
  }
}

// ============================================================
// Export handling — default
// ============================================================
export function extractDefaultFunction(decl: any, result: AnalysisResult) {
  const name = decl.id?.name || "<anonymous>";
  result.exports.push({ type: "default", name });
  addSymbolLocal(result, { name, kind: "function", line: decl.loc.start.line });
}

export function extractDefaultClass(decl: any, result: AnalysisResult) {
  const name = decl.id?.name || "<anonymous>";
  result.exports.push({ type: "default", name });
  addSymbolLocal(result, { name, kind: "class", line: decl.loc.start.line });
}

export function extractDefaultIdentifier(decl: any, result: AnalysisResult) {
  result.exports.push({ type: "default", name: decl.name });
}

export function extractDefaultArrowOrCall(_decl: any, result: AnalysisResult) {
  result.exports.push({ type: "default", name: "<default function>" });
  addSymbolLocal(result, { name: "<default function>", kind: "function", line: _decl.loc.start.line });
}

export function handleExportDefault(node: any, result: AnalysisResult) {
  if (!node.declaration) {
    result.exports.push({ type: "default", name: "<<unknown>>" });
    return;
  }
  const dec = node.declaration;
  if (dec.type === "FunctionDeclaration") return extractDefaultFunction(dec, result);
  if (dec.type === "ClassDeclaration") return extractDefaultClass(dec, result);
  if (dec.type === "Identifier") return extractDefaultIdentifier(dec, result);
  if (dec.type === "CallExpression" || dec.type === "ArrowFunctionExpression") return extractDefaultArrowOrCall(dec, result);
  result.exports.push({ type: "default", name: dec.name || "<<unknown>>" });
}

export function handleExportAll(_node: any, result: AnalysisResult) {
  result.exports.push({ type: "all" });
}

function addSymbolLocal(result: AnalysisResult, symbol: SymbolDef) {
  const exists = result.symbols.some(s => s.name === symbol.name && s.kind === symbol.kind && s.line === symbol.line);
  if (!exists) result.symbols.push(symbol);
}
