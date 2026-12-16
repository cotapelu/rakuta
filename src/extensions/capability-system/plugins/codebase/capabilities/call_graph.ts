#!/usr/bin/env node
/**
 * codebase.call_graph capability
 *
 * Build call graph from one or more entry files, optionally following imports.
 * Supports filtering by callee name, depth limit, and result limit.
 */

import { Type } from "typebox";
import { promises as fs } from "fs";
import { resolve, dirname } from "path";
// import { fileURLToPath } from "url"; // unused removed
import { parseInWorker } from "./parser-worker.js";


// __filename unused
// __dirname unused

export const schema = Type.Object({
  file: Type.String({ description: "Primary entry file path (relative to cwd)" }),
  entryPoints: Type.Optional(Type.Array(Type.String(), { description: "Additional entry file paths for combined call graph" })),
  query: Type.Object({
    kind: Type.Optional(Type.Union(["call"], { description: "Node kind; currently only 'call' supported" })),
    name: Type.Optional(Type.String({ description: "Filter calls by callee name (exact or regex)" })),
    depth: Type.Optional(Type.Integer({ description: "Max traversal depth (0 = unlimited, default 1)" })),
    includeCrossFile: Type.Optional(Type.Boolean({ description: "Follow imports to include cross-file calls (default false)" })),
    limit: Type.Optional(Type.Integer({ description: "Max edges to return (default 50)" }))
  }, { additionalProperties: false })
}, { required: ["file"], additionalProperties: false });

interface CallGraphNode {
  kind: "function";
  name: string;
  file: string;
  line: number;
}

interface CallGraphEdge {
  from: CallGraphNode;
  to: CallGraphNode;
}

interface ParsedFile {
  fileAbs: string;     // absolute path
  fileRel: string;     // relative to cwd
  funcs: Map<string, CallGraphNode>; // key = fileRel:name
  imports: Map<string, { source: string; original: string }>; // local name -> { source, original }
  calls: Array<{ callerKey: string; calleeLocal: string }>;
}

function walk(node: any, visitor: (n: any, parent?: any) => void, parent?: any) {
  if (!node || typeof node !== 'object') return;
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

function nameMatches(name: string, pattern?: string): boolean {
  if (!pattern) return true;
  try {
    const regex = new RegExp(pattern);
    return regex.test(name);
  } catch {
    return name === pattern;
  }
}

/**
 * Every path an import specifier may resolve to, extension-first.
 *
 * Shared by the two places that need it — resolving a callee to its definition
 * and following an import to the next file — so the two cannot drift. The
 * order matters: a concrete file wins over a directory index.
 */
function importCandidates(base: string): string[] {
  return [
    base,
    base + '.ts',
    base + '.tsx',
    base + '.js',
    base + '.jsx',
    resolve(base, 'index.ts'),
    resolve(base, 'index.js')
  ];
}

/** The named-function node kinds, whichever spelling arrived. */
function functionLike(node: any): boolean {
  return node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression' || node.type === 'MethodDefinition';
}

/** A function-like node's own name, or undefined when it has none. */
function functionName(node: any): string | undefined {
  if (node.type === 'MethodDefinition') return node.key?.name || node.key?.value;
  return node.id?.name;
}

/** Every named function in one file, keyed by `fileRel:name`. */
function collectFuncs(ast: any, fileRel: string): Map<string, CallGraphNode> {
  const funcs = new Map<string, CallGraphNode>();
  walk(ast, (node: any) => {
    if (!functionLike(node)) return;
    const name = functionName(node);
    if (!name) return;
    funcs.set(`${fileRel}:${name}`, {
      kind: 'function',
      name,
      file: fileRel,
      line: node.loc?.start?.line ?? 0
    });
  });
  return funcs;
}

/** Every import in one file: local name -> { source, original }. */
function collectImports(ast: any): Map<string, { source: string; original: string }> {
  const imports = new Map<string, { source: string; original: string }>();
  walk(ast, (node: any) => {
    if (node.type !== 'ImportDeclaration') return;
    for (const sp of node.specifiers) {
      imports.set(sp.local.name, {
        source: node.source.value,
        original: sp.imported?.name || sp.local.name
      });
    }
  });
  return imports;
}

/**
 * Every call in one file, with the function that made it.
 *
 * The stack is push-only: a name is pushed when its node opens and never popped,
 * so a call is attributed to the innermost function OPENING at or before it.
 * That is deliberately shallower than a true scope chain — it is what the
 * flat walk can see, and it has held for this capability's uses.
 */
function collectCalls(ast: any, fileRel: string): Array<{ callerKey: string; calleeLocal: string }> {
  const calls: Array<{ callerKey: string; calleeLocal: string }> = [];
  const funcStack: string[] = [];
  walk(ast, (node: any) => {
    if (functionLike(node)) {
      const name = functionName(node);
      if (name) funcStack.push(`${fileRel}:${name}`);
    }
    if (node.type === 'CallExpression' && funcStack.length > 0) {
      const callee = node.callee;
      if (callee.type === 'Identifier') {
        calls.push({ callerKey: funcStack[funcStack.length - 1], calleeLocal: callee.name });
      }
    }
  }, undefined);
  return calls;
}

/**
 * Read and parse one file, or null when it cannot be read or parsed.
 *
 * Off-thread on purpose: a syntax error or a very large file must not stall
 * the event loop (and the TUI with it) while the parser runs on it.
 */
async function parseSource(fileAbs: string): Promise<any> {
  let content: string;
  try {
    content = await fs.readFile(fileAbs, 'utf-8');
  } catch {
    return null;
  }
  try {
    return await parseInWorker(content);
  } catch {
    return null;
  }
}

async function parseFile(cwd: string, fileRel: string): Promise<ParsedFile | null> {
  const fileAbs = resolve(cwd, fileRel);
  try {
    await fs.access(fileAbs);
  } catch {
    return null;
  }

  const ast = await parseSource(fileAbs);
  if (!ast) return null;

  return {
    fileAbs,
    fileRel,
    funcs: collectFuncs(ast, fileRel),
    imports: collectImports(ast),
    calls: collectCalls(ast, fileRel)
  };
}

function resolveCallee(
  call: { callerKey: string; calleeLocal: string },
  callerPF: ParsedFile,
  imports: Map<string, { source: string; original: string }>,
  absToFuncs: Map<string, Map<string, CallGraphNode>>
): CallGraphNode | null {
  const imp = imports.get(call.calleeLocal);
  if (imp) {
    const callerDir = dirname(callerPF.fileAbs);
    const base = resolve(callerDir, imp.source);
    for (const cand of importCandidates(base)) {
      const funcs = absToFuncs.get(cand);
      if (funcs) {
        for (const node of funcs.values()) {
          if (node.name === imp.original) return node;
        }
      }
    }
    return null;
  } else {
    const lk = `${callerPF.fileRel}:${call.calleeLocal}`;
    return callerPF.funcs.get(lk) || null;
  }
}

/** The first candidate path that exists on disk, or undefined. */
async function firstExisting(candidates: string[]): Promise<string | undefined> {
  for (const cand of candidates) {
    try {
      await fs.access(cand);
      return cand;
    } catch {
      // try the next
    }
  }
  return undefined;
}

/** A path under `cwd` expressed relative to it; unchanged when outside. */
function relativeToCwd(cwd: string, absPath: string): string {
  return absPath.startsWith(cwd) ? absPath.slice(cwd.length + 1) : absPath;
}

/**
 * Follow every import of one parsed file, depth-bounded.
 *
 * `nextDepth` is the depth the IMPORTED files get, not this one. Only the
 * first candidate that exists is followed: it is the one module resolution
 * would pick, so later ones are dead ends.
 */
async function followImports(
  pf: ParsedFile,
  cwd: string,
  nextDepth: number,
  visit: (rel: string, depth: number) => Promise<void>
): Promise<void> {
  if (nextDepth < 0) return;
  const callerDir = dirname(pf.fileAbs);
  for (const imp of pf.imports.values()) {
    const found = await firstExisting(importCandidates(resolve(callerDir, imp.source)));
    if (!found) continue;
    await visit(relativeToCwd(cwd, found), nextDepth);
  }
}

async function collectAllFiles(cwd: string, roots: string[], depth: number, includeCrossFile: boolean): Promise<ParsedFile[]> {
  const visited = new Set<string>();
  const allFiles: ParsedFile[] = [];

  async function visitFile(fileRel: string, currentDepth: number): Promise<void> {
    const pf = await parseFile(cwd, fileRel);
    if (!pf) return;
    if (visited.has(pf.fileAbs)) return;
    visited.add(pf.fileAbs);
    allFiles.push(pf);
    if (!includeCrossFile) return;
    await followImports(pf, cwd, currentDepth - 1, visitFile);
  }

  for (const root of roots) {
    await visitFile(root, depth);
  }

  return allFiles;
}

function buildAbsToFuncs(allFiles: ParsedFile[]): Map<string, Map<string, CallGraphNode>> {
  const map = new Map<string, Map<string, CallGraphNode>>();
  for (const pf of allFiles) {
    map.set(pf.fileAbs, pf.funcs);
  }
  return map;
}

/** The one edge a resolved call contributes, or null when it is filtered out. */
function edgeFor(
  pf: ParsedFile,
  call: { callerKey: string; calleeLocal: string },
  absToFuncs: Map<string, Map<string, CallGraphNode>>,
  nameFilter?: string
): CallGraphEdge | null {
  const toNode = resolveCallee(call, pf, pf.imports, absToFuncs);
  if (!toNode) return null;
  const fromNode = pf.funcs.get(call.callerKey);
  if (!fromNode) return null;
  if (nameFilter && !nameMatches(toNode.name, nameFilter)) return null;
  return { from: fromNode, to: toNode };
}

function buildEdges(
  allFiles: ParsedFile[],
  absToFuncs: Map<string, Map<string, CallGraphNode>>,
  nameFilter?: string,
  limit?: number
): CallGraphEdge[] {
  const edges: CallGraphEdge[] = [];
  for (const pf of allFiles) {
    for (const call of pf.calls) {
      const edge = edgeFor(pf, call, absToFuncs, nameFilter);
      if (edge) edges.push(edge);
    }
  }
  if (limit && edges.length > limit) {
    edges.length = limit;
  }
  return edges;
}

function collectUniqueNodes(allFiles: ParsedFile[], edges: CallGraphEdge[]): Map<string, CallGraphNode> {
  const nodeSet = new Map<string, CallGraphNode>();
  for (const pf of allFiles) {
    for (const node of pf.funcs.values()) {
      const nk = `${node.file}:${node.name}`;
      if (!nodeSet.has(nk)) nodeSet.set(nk, node);
    }
  }
  for (const e of edges) {
    const k1 = `${e.from.file}:${e.from.name}`;
    const k2 = `${e.to.file}:${e.to.name}`;
    if (!nodeSet.has(k1)) nodeSet.set(k1, e.from);
    if (!nodeSet.has(k2)) nodeSet.set(k2, e.to);
  }
  return nodeSet;
}

function formatSummary(params: { file: string; entryPoints?: string[]; query: any }, result: { stats: { nodeCount: number; edgeCount: number } }, edges: CallGraphEdge[]): string {
  const { file, entryPoints, query } = params;
  const { depth = 1, includeCrossFile = false } = query;
  const name = query.name;
  const summary = `
📊 Call Graph: ${file}${entryPoints?.length ? ` + ${entryPoints.length} entryPoints` : ''}
🔍 Query: ${name ? `name="${name}"` : ''} ${depth !== undefined ? `depth=${depth}` : ''} ${includeCrossFile ? '+cross-file' : ''}
📈 Stats: ${result.stats.nodeCount} nodes, ${result.stats.edgeCount} edges

Edges (${edges.length}):
${edges.map((e, i) => `  ${i+1}. ${e.from.name} (${e.from.file}) → ${e.to.name} (${e.to.file})`).join('\n')}
`.trim();
  return summary;
}

function determineRoots(file: string, entryPoints?: string[]): string[] {
  const roots: string[] = [file];
  if (entryPoints && Array.isArray(entryPoints)) {
    for (const ep of entryPoints) {
      if (!roots.includes(ep)) roots.push(ep);
    }
  }
  return roots;
}

function buildResult(nodeSet: Map<string, CallGraphNode>, edges: CallGraphEdge[]): { nodes: CallGraphNode[]; edges: CallGraphEdge[]; stats: { nodeCount: number; edgeCount: number } } {
  return {
    nodes: Array.from(nodeSet.values()),
    edges,
    stats: { nodeCount: nodeSet.size, edgeCount: edges.length }
  };
}

const DEFAULT_CALL_GRAPH_DEPTH = 1;
const DEFAULT_CALL_GRAPH_LIMIT = 50;

export async function execute(params: { file: string; entryPoints?: string[]; query: any }, ctx: any): Promise<any> {
  const cwd = ctx.cwd || process.cwd();
  const { query = {} } = params;
  const { depth = DEFAULT_CALL_GRAPH_DEPTH, includeCrossFile = false, limit = DEFAULT_CALL_GRAPH_LIMIT } = query;
  const nameFilter = query.name;

  const roots = determineRoots(params.file, params.entryPoints);
  const allFiles = await collectAllFiles(cwd, roots, depth, includeCrossFile);
  const absToFuncs = buildAbsToFuncs(allFiles);
  const edges = buildEdges(allFiles, absToFuncs, nameFilter, limit);
  const nodeSet = collectUniqueNodes(allFiles, edges);
  const result = buildResult(nodeSet, edges);
  const summary = formatSummary(params, result, edges);

  return {
    content: [{ type: "text" as const, text: summary }],
    details: { file: params.file, entryPoints: params.entryPoints, query, result },
    isError: false
  };
}

export default { execute, schema };
