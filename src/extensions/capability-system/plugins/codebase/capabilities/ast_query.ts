#!/usr/bin/env node
/**
 * codebase.ast_query capability
 *
 * Query AST for specific nodes (functions, classes, calls, symbols) with filtering.
 */

import { Type } from "typebox";
import { promises as fs } from "fs";
import { join } from "path";
import { parseInWorker } from "./parser-worker.js";


export const schema = Type.Object({
  file: Type.String({ description: "File path to query (relative to cwd)" }),
  query: Type.Object({
    kind: Type.Union(["function", "class", "call", "symbol", "import", "export"], { description: "Node kind to find" }),
    name: Type.Optional(Type.String({ description: "Name filter (exact or regex pattern)" })),
    parent: Type.Optional(Type.String({ description: "Parent container name (e.g., class name)" })),
    limit: Type.Optional(Type.Number({ description: "Max results (default 50)" }))
  }, { required: ["kind"], additionalProperties: false })
}, { required: ["file", "query"], additionalProperties: false });

interface Match {
  kind: string;
  name?: string;
  line: number;
  column?: number;
  parent?: string;
}

// --- AST walking utility with parent pointer ---
function walk(node: any, visitor: (n: any, parent?: any) => void, parent?: any) {
  if (!node || typeof node !== 'object') return;
  // @ts-ignore
  node._parent = parent;
  visitor(node, parent);
  for (const key in node) {
    if (key === '_parent') continue;
    const child = node[key];
    if (child && typeof child === 'object') {
      if (Array.isArray(child)) {
        child.forEach((c: any) => walk(c, visitor, node));
      } else {
        walk(child, visitor, node);
      }
    }
  }
}

// --- name pattern matching ---
function nameMatches(name: string, pattern?: string): boolean {
  if (!pattern) return true;
  try {
    const regex = new RegExp(pattern);
    return regex.test(name);
  } catch {
    return name === pattern;
  }
}

// ============================================================
// Kind-specific handlers (each returns a match info or null)
// ============================================================
function handleFunction(node: any): { name?: string; kind: string } | null {
  if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
    return { name: node.id?.name || (node.type === 'ArrowFunctionExpression' ? '<arrow>' : '<anonymous>'), kind: 'function' };
  }
  if (node.type === 'MethodDefinition') {
    return { name: node.key?.name || node.key?.value, kind: 'function' };
  }
  return null;
}

function handleClass(node: any): { name?: string; kind: string } | null {
  if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
    return { name: node.id?.name || '<anonymous>', kind: 'class' };
  }
  return null;
}

function handleCall(node: any): { name?: string; kind: string } | null {
  if (node.type === 'CallExpression') {
    const callee = node.callee;
    let name: string | undefined;
    if (callee.type === 'Identifier') {
      name = callee.name;
    } else if (callee.type === 'MemberExpression') {
      name = callee.property?.name;
    }
    if (name) return { name, kind: 'call' };
  }
  return null;
}

function handleVariableDeclarator(node: any): { name?: string; kind: string } | null {
  if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') {
    return { name: node.id.name, kind: 'variable' };
  }
  return null;
}

function handleFunctionDeclaration(node: any): { name?: string; kind: string } | null {
  if (node.type === 'FunctionDeclaration' && node.id) {
    return { name: node.id.name, kind: 'function' };
  }
  return null;
}

function handleClassDeclaration(node: any): { name?: string; kind: string } | null {
  if (node.type === 'ClassDeclaration' && node.id) {
    return { name: node.id.name, kind: 'class' };
  }
  return null;
}

function handleTSTypeAlias(node: any): { name?: string; kind: string } | null {
  if (node.type === 'TSTypeAliasDeclaration' && node.id) {
    return { name: node.id.name, kind: 'type' };
  }
  return null;
}

function handleTSInterface(node: any): { name?: string; kind: string } | null {
  if (node.type === 'TSInterfaceDeclaration' && node.id) {
    return { name: node.id.name, kind: 'interface' };
  }
  return null;
}

function handleTSEnum(node: any): { name?: string; kind: string } | null {
  if (node.type === 'TSEnumDeclaration' && node.id) {
    return { name: node.id.name, kind: 'enum' };
  }
  return null;
}

function handleSymbol(node: any): { name?: string; kind: string } | null {
  if (node.type === 'VariableDeclarator') return handleVariableDeclarator(node);
  if (node.type === 'FunctionDeclaration') return handleFunctionDeclaration(node);
  if (node.type === 'ClassDeclaration') return handleClassDeclaration(node);
  if (node.type === 'TSTypeAliasDeclaration') return handleTSTypeAlias(node);
  if (node.type === 'TSInterfaceDeclaration') return handleTSInterface(node);
  if (node.type === 'TSEnumDeclaration') return handleTSEnum(node);
  return null;
}

function handleImport(node: any): { name?: string; kind: string } | null {
  if (node.type === 'ImportDeclaration') {
    return { name: node.source.value, kind: 'import' };
  }
  return null;
}

// --- Export handling ---
function extractExportFromSpecifiers(specifiers: any[]): string {
  return specifiers
    .map((sp: any) => sp.exported?.name || sp.local?.name)
    .join(', ');
}

function extractExportFromVariableDeclaration(decl: any): string {
  return decl.declarations
    .map((d: any) => d.id?.name)
    .filter(Boolean)
    .join(', ') || '<export>';
}

function extractExportFromDeclaration(decl: any): string {
  if (decl.id) return decl.id.name;
  if (decl.type === 'TSTypeAliasDeclaration' && decl.id) return decl.id.name;
  if (decl.type === 'TSInterfaceDeclaration' && decl.id) return decl.id.name;
  if (decl.type === 'TSEnumDeclaration' && decl.id) return decl.id.name;
  return '<export>';
}

function extractNamedExportName(node: any): string {
  if (node.specifiers && node.specifiers.length > 0) {
    return extractExportFromSpecifiers(node.specifiers);
  }
  if (node.declaration) {
    const dec = node.declaration;
    if (dec.type === 'VariableDeclaration') {
      return extractExportFromVariableDeclaration(dec);
    }
    return extractExportFromDeclaration(dec);
  }
  return '<export>';
}

function handleExport(node: any): { name?: string; kind: string } | null {
  if (node.type === 'ExportNamedDeclaration') {
    return { name: extractNamedExportName(node), kind: 'export' };
  }
  if (node.type === 'ExportDefaultDeclaration') {
    return { name: node.declaration?.id?.name || 'default', kind: 'export' };
  }
  if (node.type === 'ExportAllDeclaration') {
    return { name: '*', kind: 'export' };
  }
  return null;
}

const kindHandlers: Record<string, (node: any) => { name?: string; kind: string } | null> = {
  function: handleFunction,
  class: handleClass,
  call: handleCall,
  symbol: handleSymbol,
  import: handleImport,
  export: handleExport,
};

function getMatchInfo(node: any, kind: string): { name?: string; kind: string } | null {
  const handler = kindHandlers[kind];
  return handler ? handler(node) : null;
}

// --- Parent container resolution ---
function getParentContainer(node: any, directParent: any): any {
  if (node.type === 'MethodDefinition' && directParent?.type === 'ClassBody') {
    return directParent._parent; // climb to ClassDeclaration
  }
  return directParent;
}

function parentMatches(container: any, parentName: string): boolean {
  if (!container) return false;
  if (container.type === 'ClassDeclaration' || container.type === 'ClassExpression') {
    return container.id?.name === parentName;
  }
  if (container.type === 'FunctionDeclaration' || container.type === 'FunctionExpression' || container.type === 'ArrowFunctionExpression') {
    return container.id?.name === parentName;
  }
  return false;
}

// --- Main collection ---
/** One AST match, in the shape the query reports it. */
function toMatch(node: any, nodeKind: string, nodeName: string | undefined, container: any): Match {
  return {
    kind: nodeKind,
    name: nodeName,
    line: node.loc?.start?.line ?? 0,
    column: node.loc?.start?.column,
    parent: container?.id?.name,
  };
}

/** Record one node when it survives the query's filters. */
function recordMatch(
  node: any,
  query: { kind: string; name?: string; parent?: string },
  directParent: any,
  matches: Match[],
): void {
  const matchInfo = getMatchInfo(node, query.kind);
  if (!matchInfo) return;

  const container = getParentContainer(node, directParent);

  // Apply parent filter
  if (query.parent && !parentMatches(container, query.parent)) return;

  // Apply name filter
  if (matchInfo.name && query.name && !nameMatches(matchInfo.name, query.name)) return;

  matches.push(toMatch(node, matchInfo.kind, matchInfo.name, container));
}

function createCollectMatchesVisitor(
  matches: Match[],
  kind: string,
  name: string | undefined,
  parentName: string | undefined,
  maxResults: number,
  abortRef: { value: boolean }
): (node: any, directParent?: any) => void {
  return (node: any, directParent?: any) => {
    if (abortRef.value) return;

    recordMatch(node, { kind, name, parent: parentName }, directParent, matches);

    if (matches.length >= maxResults) abortRef.value = true;
  };
}

function collectMatches(ast: any, query: any): Match[] {
  const { kind, name, parent: parentName, limit } = query;
  const maxResults = limit || 50;
  const matches: Match[] = [];
  const abortRef = { value: false };

  const visitor = createCollectMatchesVisitor(matches, kind, name, parentName, maxResults, abortRef);
  walk(ast, visitor);
  return matches;
}

// --- Execute capability ---
async function parseAST(content: string): Promise<any> {
  // Off-thread: a syntax error or a very large file must not stall the event
  // loop (and the TUI with it) while the parser runs on it.
  return parseInWorker(content);
}

function buildQuerySummary(query: any, file: string, matches: any[]): string {
  return `
🔍 Query: ${query.kind} ${query.name ? `name="${query.name}"` : ''} ${query.parent ? `in "${query.parent}"` : ''}
📄 File: ${file}
✅ Matches: ${matches.length}

${matches.map((m, i) => `  ${i+1}. ${m.kind} ${m.name || ''} (line ${m.line}${m.column !== undefined ? `, col ${m.column}` : ''}${m.parent ? ` in ${m.parent}` : ''})`).join('\n')}
`.trim();
}

/** The envelope for a query target that is not readable. */
function targetMissing(requested: string): any {
  return {
    content: [{ type: "text" as const, text: `File not found: ${requested}` }],
    isError: true,
    details: { file: requested, exists: false },
  };
}

/** The envelope for a query target the parser rejected. */
function parseFailed(requested: string, err: any): any {
  return {
    content: [{ type: "text" as const, text: `Parse error: ${err.message}` }],
    isError: true,
    details: { file: requested, error: err.message },
  };
}

/** Parse the target file, or return the failure envelope. */
async function parseQueryTarget(
  cwd: string,
  requested: string,
): Promise<{ ast: any } | { error: any }> {
  const filePath = join(cwd, requested);
  try { await fs.access(filePath); } catch { return { error: targetMissing(requested) }; }
  const content = await fs.readFile(filePath, "utf-8");
  try {
    return { ast: await parseAST(content) };
  } catch (err: any) {
    return { error: parseFailed(requested, err) };
  }
}

export async function execute(params: { file: string; query: any }, ctx: any): Promise<any> {
  const parsed = await parseQueryTarget(ctx.cwd || process.cwd(), params.file);
  if ('error' in parsed) return parsed.error;

  const matches = collectMatches(parsed.ast, params.query);

  return {
    content: [{ type: "text" as const, text: buildQuerySummary(params.query, params.file, matches) }],
    details: { file: params.file, query: params.query, matches },
    isError: false
  };
}

export default { execute, schema };