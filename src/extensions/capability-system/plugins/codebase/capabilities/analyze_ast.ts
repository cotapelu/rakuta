#!/usr/bin/env node
/**
 * codebase.analyze_ast capability
 *
 * Deep analysis using @typescript-eslint/parser to extract accurate symbols,
 * imports, exports, and type information from TypeScript/JavaScript.
 *
 * More accurate than regex-based analyze but slower.
 */

import { Type } from "typebox";
import { promises as fs } from "fs";
import { resolveSecurePath } from "../../../../tools/utils/path-security.js";
import { parseInWorker } from "./parser-worker.js";


export const schema = Type.Object({
  file: Type.String({ description: "File path to analyze (relative to cwd)" })
}, { required: ["file"], additionalProperties: false });

interface ImportInfo {
  moduleSpecifier: string;
  importClause?: string;
  namedImports?: string[];
  typeOnly?: boolean;
}

interface ExportInfo {
  type: "named" | "default" | "type" | "all";
  name?: string;
  aliases?: string[];
}

interface SymbolDef {
  name: string;
  kind: "function" | "class" | "interface" | "type" | "variable" | "enum" | "const" | "let";
  line: number;
  column?: number;
}

interface AnalysisResult {
  file: string;
  exists: boolean;
  language: "ts" | "tsx" | "js" | "jsx" | "unknown";
  lines: number;
  imports: ImportInfo[];
  exports: ExportInfo[];
  symbols: SymbolDef[];
  error?: string;
}

// Simple AST walker
function walk(node: any, visitor: (n: any, parent?: any) => void, parent?: any) {
  if (!node || typeof node !== 'object') return;
  visitor(node, parent);
  for (const key in node) {
    if (node[key] && typeof node[key] === 'object') {
      if (Array.isArray(node[key])) {
        node[key].forEach((child: any) => walk(child, visitor, node));
      } else {
        walk(node[key], visitor, node);
      }
    }
  }
}

// Helper: add symbol if not duplicate
function addSymbol(result: AnalysisResult, symbol: SymbolDef) {
  const exists = result.symbols.some(s => s.name === symbol.name && s.kind === symbol.kind && s.line === symbol.line);
  if (!exists) result.symbols.push(symbol);
}

// ============================================================
// Import handling
// ============================================================
/** The import name one specifier binds, by its AST kind. */
function importSpecifierName(sp: any): { named?: string; defaultImport?: string; namespace?: string } {
  if (sp.type === 'ImportSpecifier') return { named: sp.local.name };
  if (sp.type === 'ImportDefaultSpecifier') return { defaultImport: sp.local.name };
  if (sp.type === 'ImportNamespaceSpecifier') return { namespace: sp.local.name };
  return {};
}

function handleImport(node: any, result: AnalysisResult) {
  const importInfo: ImportInfo = { moduleSpecifier: node.source.value };
  const named: string[] = [];
  for (const sp of node.specifiers) {
    const bound = importSpecifierName(sp);
    if (bound.named) named.push(bound.named);
    if (bound.defaultImport) importInfo.importClause = bound.defaultImport;
    if (bound.namespace) importInfo.importClause = `* as ${String(bound.namespace)}`;
  }
  if (named.length) importInfo.namedImports = named;
  if (node.importKind === 'type') importInfo.typeOnly = true;
  result.imports.push(importInfo);
}

// ============================================================
// Export handling — named
// ============================================================
function extractVariableDeclarations(decl: any, result: AnalysisResult) {
  // The EXPORTS list is this path's job. The SYMBOL itself is recorded by the
  // `VariableDeclarator` handler with its precise kind (const/let/variable) and
  // column; adding a generic "variable" entry here produced a second, coarser
  // record of the same declaration — `addSymbol` dedupes on name+kind+line, so
  // the differing kind let both survive and every exported const appeared twice
  // in the user-facing summary.
  decl.declarations.forEach((d: any) => {
    result.exports.push({ type: "named", name: d.id.name });
  });
}

function extractFunctionDeclaration(decl: any, result: AnalysisResult) {
  const name = decl.id?.name || '<anonymous>';
  result.exports.push({ type: "named", name });
  addSymbol(result, { name, kind: "function", line: decl.loc.start.line });
}

function extractClassDeclaration(decl: any, result: AnalysisResult) {
  const name = decl.id?.name || '<anonymous>';
  result.exports.push({ type: "named", name });
  addSymbol(result, { name, kind: "class", line: decl.loc.start.line });
}

function extractTypeAlias(decl: any, result: AnalysisResult) {
  const name = decl.id.name;
  result.exports.push({ type: "named", name });
  addSymbol(result, { name, kind: "type", line: decl.loc.start.line });
}

function extractInterface(decl: any, result: AnalysisResult) {
  const name = decl.id.name;
  result.exports.push({ type: "named", name });
  addSymbol(result, { name, kind: "interface", line: decl.loc.start.line });
}

function extractSpecifiers(specifiers: any[], result: AnalysisResult) {
  specifiers.forEach((sp: any) => {
    if (sp.type === 'ExportSpecifier') {
      result.exports.push({ type: "named", name: sp.exported.name, aliases: sp.local.name !== sp.exported.name ? [sp.local.name] : undefined });
    }
  });
}

function handleExportNamed(node: any, result: AnalysisResult) {
  if (node.declaration) {
    const decl = node.declaration;
    if (decl.type === 'VariableDeclaration') return extractVariableDeclarations(decl, result);
    if (decl.type === 'FunctionDeclaration') return extractFunctionDeclaration(decl, result);
    if (decl.type === 'ClassDeclaration') return extractClassDeclaration(decl, result);
    if (decl.type === 'TSTypeAliasDeclaration') return extractTypeAlias(decl, result);
    if (decl.type === 'TSInterfaceDeclaration') return extractInterface(decl, result);
  } else if (node.specifiers) {
    extractSpecifiers(node.specifiers, result);
  }
}

// ============================================================
// Export handling — default
// ============================================================
function extractDefaultFunction(decl: any, result: AnalysisResult) {
  const name = decl.id?.name || '<anonymous>';
  result.exports.push({ type: "default", name });
  addSymbol(result, { name, kind: "function", line: decl.loc.start.line });
}

function extractDefaultClass(decl: any, result: AnalysisResult) {
  const name = decl.id?.name || '<anonymous>';
  result.exports.push({ type: "default", name });
  addSymbol(result, { name, kind: "class", line: decl.loc.start.line });
}

function extractDefaultIdentifier(decl: any, result: AnalysisResult) {
  result.exports.push({ type: "default", name: decl.name });
}

function extractDefaultArrowOrCall(_decl: any, result: AnalysisResult) {
  result.exports.push({ type: "default", name: '<default function>' });
  addSymbol(result, { name: '<default function>', kind: "function", line: _decl.loc.start.line });
}

function handleExportDefault(node: any, result: AnalysisResult) {
  if (!node.declaration) {
    result.exports.push({ type: "default", name: '<<unknown>>' });
    return;
  }
  const dec = node.declaration;
  if (dec.type === 'FunctionDeclaration') return extractDefaultFunction(dec, result);
  if (dec.type === 'ClassDeclaration') return extractDefaultClass(dec, result);
  if (dec.type === 'Identifier') return extractDefaultIdentifier(dec, result);
  if (dec.type === 'CallExpression' || dec.type === 'ArrowFunctionExpression') return extractDefaultArrowOrCall(dec, result);
  result.exports.push({ type: "default", name: dec.name || '<<unknown>>' });
}

// ============================================================
// Export handling — all
// ============================================================
function handleExportAll(_node: any, result: AnalysisResult) {
  result.exports.push({ type: "all" });
}

// ============================================================
// Symbol collectors
// ============================================================
function handleVariableDeclarator(node: any, parent: any, result: AnalysisResult) {
  if (node.id.type !== 'Identifier') return;
  const parentKind = parent?.kind as 'const' | 'let' | 'var' | undefined;
  let kind: SymbolDef['kind'] = 'variable';
  if (parentKind === 'const') kind = 'const';
  else if (parentKind === 'let') kind = 'let';
  else if (parentKind === 'var') kind = 'variable';
  addSymbol(result, { name: node.id.name, kind, line: node.loc.start.line, column: node.loc.start.column });
}

function handleFunctionDeclaration(node: any, result: AnalysisResult) {
  if (node.id) addSymbol(result, { name: node.id.name, kind: "function", line: node.loc.start.line });
}

function handleClassDeclaration(node: any, result: AnalysisResult) {
  if (node.id) addSymbol(result, { name: node.id.name, kind: "class", line: node.loc.start.line });
}

function handleTSTypeAlias(node: any, result: AnalysisResult) {
  if (node.id) addSymbol(result, { name: node.id.name, kind: "type", line: node.loc.start.line });
}

function handleTSInterface(node: any, result: AnalysisResult) {
  if (node.id) addSymbol(result, { name: node.id.name, kind: "interface", line: node.loc.start.line });
}

function handleTSEnum(node: any, result: AnalysisResult) {
  if (node.id) addSymbol(result, { name: node.id.name, kind: "enum", line: node.loc.start.line });
}

// ============================================================
// Visitor factory
// ============================================================
/** Every node type this analyser reacts to, and the handler it dispatches to. */
function astHandlers(
  result: AnalysisResult,
): Map<string, (node: any, parent?: any) => void> {
  return new Map<string, (node: any, parent?: any) => void>([
    ['ImportDeclaration', (node) => handleImport(node, result)],
    ['ExportNamedDeclaration', (node) => handleExportNamed(node, result)],
    ['ExportDefaultDeclaration', (node) => handleExportDefault(node, result)],
    ['ExportAllDeclaration', (node) => handleExportAll(node, result)],
    ['FunctionDeclaration', (node) => handleFunctionDeclaration(node, result)],
    ['ClassDeclaration', (node) => handleClassDeclaration(node, result)],
    ['VariableDeclarator', (node, parent) => handleVariableDeclarator(node, parent, result)],
    ['TSTypeAliasDeclaration', (node) => handleTSTypeAlias(node, result)],
    ['TSInterfaceDeclaration', (node) => handleTSInterface(node, result)],
    ['TSEnumDeclaration', (node) => handleTSEnum(node, result)],
  ]);
}

function createVisitor(result: AnalysisResult) {
  const handlers = astHandlers(result);
  return (node: any, parent?: any) => {
    handlers.get(node.type)?.(node, parent);
  };
}

// ============================================================
// Language detection & summary
// ============================================================
function detectLanguage(fileName: string): "ts" | "tsx" | "js" | "jsx" | "unknown" {
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (ext === 'ts') return 'ts';
  if (ext === 'tsx') return 'tsx';
  if (ext === 'js') return 'js';
  if (ext === 'jsx') return 'jsx';
  return "unknown";
}

function buildSummary(params: { file: string }, lines: number, language: string, result: AnalysisResult): string {
  return `
📄 File: ${params.file}
📏 Lines: ${lines}
🔤 Language: ${language}

📥 Imports (${result.imports.length}):
${result.imports.map((imp, i) => `  ${i+1}. ${imp.importClause ? imp.importClause + ' ' : ''}from "${imp.moduleSpecifier}"`).join('\n')}

📤 Exports (${result.exports.length}):
${result.exports.map((exp, i) => `  ${i+1}. ${exp.type} ${exp.name || ''}${exp.aliases ? ' as ' + exp.aliases.join(', ') : ''}`).join('\n')}

🔧 Symbols (${result.symbols.length}):
${result.symbols.map((sym, i) => `  ${i+1}. ${sym.kind} ${sym.name} (line ${sym.line})`).join('\n')}
`.trim();
}

async function parseAST(content: string): Promise<any> {
  // Off-thread: a syntax error or a very large file must not stall the event
  // loop (and the TUI with it) while the parser runs on it.
  return parseInWorker(content);
}

async function executeInternal(filePath: string, file: string, language: "ts" | "tsx" | "js" | "jsx" | "unknown"): Promise<{ result: AnalysisResult; summary: string }> {
  const content = await fs.readFile(filePath, "utf-8");
  const lines = content.split('\n').length;
  const result: AnalysisResult = {
    file,
    exists: true,
    language,
    lines,
    imports: [],
    exports: [],
    symbols: []
  };
  const ast = await parseAST(content);
  walk(ast, createVisitor(result));
  const summary = buildSummary({ file }, lines, language, result);
  return { result, summary };
}

/** Resolve the requested file inside `cwd`, or report the refusal. */
function resolveAnalysisTarget(
  cwd: string,
  requested: string,
): { filePath: string } | { error: any } {
  try {
    return { filePath: resolveSecurePath(cwd, requested) };
  } catch (err) {
    return {
      error: {
        content: [{ type: "text" as const, text: `Access denied: ${String(err)}` }],
        isError: true,
        details: { file: requested, error: 'path_traversal' },
      },
    };
  }
}

/** True when the resolved path is readable. */
async function targetExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function execute(params: { file: string }, ctx: any): Promise<any> {
  const cwd = ctx.cwd || process.cwd();

  // Path traversal protection
  const target = resolveAnalysisTarget(cwd, params.file);
  if ('error' in target) return target.error;
  if (!(await targetExists(target.filePath))) {
    return { content: [{ type: "text" as const, text: `File not found: ${params.file}` }], isError: true, details: { file: params.file, exists: false } };
  }

  const language = detectLanguage(params.file);

  try {
    const { result, summary } = await executeInternal(target.filePath, params.file, language);
    return { content: [{ type: "text" as const, text: summary }], details: result, isError: false };
  } catch (err: any) {
    return { content: [{ type: "text" as const, text: `Parse error: ${err.message}` }], isError: true, details: { file: params.file, error: err.message } };
  }
}

export default { execute, schema };