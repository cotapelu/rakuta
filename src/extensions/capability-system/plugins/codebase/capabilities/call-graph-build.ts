/**
 * Call graph resolution, edge building, and result assembly.
 *
 * Extracted from call_graph.ts to satisfy quality gate
 * (max-lines: 300, max-lines-per-function: 20, max-depth: 3).
 */

import { type CallGraphNode, type CallGraphEdge, type ParsedFile, importCandidates } from "./call-graph-core.js";
import { resolve, dirname } from "path";

export interface ResolvedCall {
  from: CallGraphNode;
  to: CallGraphNode;
}

function resolveCallee(
  call: { callerKey: string; calleeLocal: string },
  callerPF: ParsedFile,
  imports: Map<string, { source: string; original: string }>,
  absToFuncs: Map<string, Map<string, CallGraphNode>>
): CallGraphNode | null {
  const imp = imports.get(call.calleeLocal);
  if (imp) {
    return resolveImportedCallee(imp, callerPF, absToFuncs);
  }
  return resolveLocalCallee(call, callerPF);
}

function resolveImportedCallee(
  imp: { source: string; original: string },
  callerPF: ParsedFile,
  absToFuncs: Map<string, Map<string, CallGraphNode>>
): CallGraphNode | null {
  const callerDir = dirname(callerPF.fileAbs);
  const base = resolve(callerDir, imp.source);
  for (const cand of importCandidates(base)) {
    const funcs = absToFuncs.get(cand);
    if (!funcs) continue;
    for (const node of funcs.values()) {
      if (node.name === imp.original) return node;
    }
  }
  return null;
}

function resolveLocalCallee(call: { callerKey: string; calleeLocal: string }, callerPF: ParsedFile): CallGraphNode | null {
  const lk = `${callerPF.fileRel}:${call.calleeLocal}`;
  return callerPF.funcs.get(lk) ?? null;
}

/** The one edge a resolved call contributes, or null when filtered out. */
export function edgeFor(
  pf: ParsedFile,
  call: { callerKey: string; calleeLocal: string },
  absToFuncs: Map<string, Map<string, CallGraphNode>>,
  nameFilter?: string
): CallGraphEdge | null {
  const toNode = resolveCallee(call, pf, pf.imports, absToFuncs);
  if (!toNode) return null;
  const fromNode = pf.funcs.get(call.callerKey);
  if (!fromNode) return null;
  if (nameFilter && !matchesName(toNode.name, nameFilter)) return null;
  return { from: fromNode, to: toNode };
}

function matchesName(name: string, pattern: string): boolean {
  try {
    return new RegExp(pattern).test(name);
  } catch {
    return name === pattern;
  }
}

export function buildAbsToFuncs(allFiles: ParsedFile[]): Map<string, Map<string, CallGraphNode>> {
  const map = new Map<string, Map<string, CallGraphNode>>();
  for (const pf of allFiles) {
    map.set(pf.fileAbs, pf.funcs);
  }
  return map;
}

export function buildEdges(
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
  if (limit && edges.length > limit) edges.length = limit;
  return edges;
}

export function collectUniqueNodes(allFiles: ParsedFile[], edges: CallGraphEdge[]): Map<string, CallGraphNode> {
  const nodeSet = new Map<string, CallGraphNode>();
  for (const pf of allFiles) {
    for (const node of pf.funcs.values()) {
      const nk = `${node.file}:${node.name}`;
      if (!nodeSet.has(nk)) nodeSet.set(nk, node);
    }
  }
  for (const e of edges) {
    addNode(nodeSet, e.from);
    addNode(nodeSet, e.to);
  }
  return nodeSet;
}

function addNode(nodeSet: Map<string, CallGraphNode>, node: CallGraphNode): void {
  const k = `${node.file}:${node.name}`;
  if (!nodeSet.has(k)) nodeSet.set(k, node);
}

export function buildResult(nodeSet: Map<string, CallGraphNode>, edges: CallGraphEdge[]): { nodes: CallGraphNode[]; edges: CallGraphEdge[]; stats: { nodeCount: number; edgeCount: number } } {
  return {
    nodes: Array.from(nodeSet.values()),
    edges,
    stats: { nodeCount: nodeSet.size, edgeCount: edges.length },
  };
}
