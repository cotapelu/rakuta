/**
 * Dependency tree graph building, cycle detection, and reachability analysis.
 *
 * Extracted from dependency_tree.ts to satisfy quality gate
 * (max-lines: 300, max-lines-per-function: 20, max-depth: 3).
 */

import type { FileModuleInfo } from "./dependency-tree-core.js";
import { resolveInAllFiles } from "./dependency-tree-resolve.js";

const MAX_CYCLES = 100; // Limit cycle detection to prevent exponential blowup

export interface NodeInfo {
  id: string;
  file: string;
  exports: Set<string>;
  imports: Map<string, string[]>; // resolved target file -> symbols
  incoming: Set<string>; // set of file IDs that depend on this
}

export interface GraphResult {
  nodes: Array<{ id: string; file: string; exports: string[]; imports: string[] }>;
  edges: Array<{ from: string; to: string; symbols: string[] }>;
  cycles: string[][];
  summary: {
    totalFiles: number;
    totalEdges: number;
    cycleCount: number;
  };
}

export function createNodes(fileInfos: FileModuleInfo[]): Map<string, NodeInfo> {
  const nodes = new Map<string, NodeInfo>();
  for (const info of fileInfos) {
    const id = info.file;
    nodes.set(id, {
      id,
      file: info.file,
      exports: new Set(info.exports),
      imports: new Map(),
      incoming: new Set(),
    });
  }
  return nodes;
}

function processFileImports(info: FileModuleInfo, nodes: Map<string, NodeInfo>, allFiles: Set<string>): void {
  const fromId = info.file;
  const fromNode = nodes.get(fromId);
  if (!fromNode) return;

  for (const [srcSpecifier, symbols] of info.imports) {
    let targetId: string | null = null;
    if (srcSpecifier.startsWith(".") || srcSpecifier.startsWith("/")) {
      const resolved = resolveInAllFiles(srcSpecifier, info.file, allFiles);
      if (resolved) targetId = resolved;
    } else {
      continue;
    }
    if (targetId && nodes.has(targetId)) {
      fromNode.imports.set(targetId, symbols);
      const toNode = nodes.get(targetId);
      if (!toNode) continue;
      toNode.incoming.add(fromId);
    }
  }
}

export function resolveImports(nodes: Map<string, NodeInfo>, fileInfos: FileModuleInfo[], allFiles: Set<string>): void {
  for (const info of fileInfos) {
    processFileImports(info, nodes, allFiles);
  }
}

export function buildEdgesArray(nodes: Map<string, NodeInfo>): Array<{ from: string; to: string; symbols: string[] }> {
  const edges: Array<{ from: string; to: string; symbols: string[] }> = [];
  for (const [fromId, node] of nodes) {
    for (const [toId, symbols] of node.imports) {
      edges.push({ from: fromId, to: toId, symbols });
    }
  }
  return edges;
}

export function detectCycles(nodes: Map<string, NodeInfo>): string[][] {
  const cycles: string[][] = [];
  const visited = new Set<string>();
  const stack: string[] = [];
  const onStack = new Set<string>();

  for (const nodeId of nodes.keys()) {
    if (cycles.length >= MAX_CYCLES) break;
    if (!visited.has(nodeId)) {
      dfsDetectCycle(nodeId, nodes, visited, stack, onStack, cycles);
    }
  }
  return cycles;
}

/** Record one back-edge as a cycle, if the stack still holds its start. */
function recordCycle(toId: string, stack: string[], cycles: string[][]): void {
  const start = stack.indexOf(toId);
  if (start === -1) return;
  cycles.push(stack.slice(start).concat(toId));
}

function dfsDetectCycle(nodeId: string, nodes: Map<string, NodeInfo>, visited: Set<string>, stack: string[], onStack: Set<string>, cycles: string[][]): void {
  if (cycles.length >= MAX_CYCLES) return;
  visited.add(nodeId);
  stack.push(nodeId);
  onStack.add(nodeId);

  const node = nodes.get(nodeId);
  if (!node) return;
  exploreImports(node, nodes, visited, stack, onStack, cycles);

  stack.pop();
  onStack.delete(nodeId);
}

function exploreImports(node: NodeInfo, nodes: Map<string, NodeInfo>, visited: Set<string>, stack: string[], onStack: Set<string>, cycles: string[][]): void {
  for (const [toId] of node.imports) {
    if (cycles.length >= MAX_CYCLES) break;
    visitNode(toId, nodes, visited, stack, onStack, cycles);
  }
}

function visitNode(toId: string, nodes: Map<string, NodeInfo>, visited: Set<string>, stack: string[], onStack: Set<string>, cycles: string[][]): void {
  if (!visited.has(toId)) {
    dfsDetectCycle(toId, nodes, visited, stack, onStack, cycles);
  } else if (onStack.has(toId)) {
    recordCycle(toId, stack, cycles);
  }
}

export function deduplicateCycles(cycles: string[][]): string[][] {
  const uniqueCycles: string[][] = [];
  const cycleKeys = new Set<string>();
  for (const cycle of cycles) {
    const sorted = cycle.slice(0, -1).sort();
    const key = sorted.join("|");
    if (!cycleKeys.has(key)) {
      cycleKeys.add(key);
      uniqueCycles.push(cycle);
    }
  }
  return uniqueCycles;
}

export function bfs(startNodes: Set<string>, nodes: Map<string, NodeInfo>): Set<string> {
  const reachable = new Set<string>();
  const queue: string[] = Array.from(startNodes);
  for (const node of startNodes) reachable.add(node);
  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur) continue;
    enqueueImports(cur, nodes, reachable, queue);
  }
  return reachable;
}

function enqueueImports(cur: string, nodes: Map<string, NodeInfo>, reachable: Set<string>, queue: string[]): void {
  const curNode = nodes.get(cur);
  if (!curNode) return;
  for (const [next] of curNode.imports) {
    if (reachable.has(next)) continue;
    reachable.add(next);
    queue.push(next);
  }
}

export function computeReachable(nodes: Map<string, NodeInfo>, entryPoints?: string[]): Set<string> {
  if (entryPoints && entryPoints.length > 0) {
    const entrySet = new Set(entryPoints.filter((p) => nodes.has(p)));
    return bfs(entrySet, nodes);
  }
  return new Set(nodes.keys());
}

export function filterNodes(nodes: Map<string, NodeInfo>, reachable: Set<string>): Map<string, NodeInfo> {
  const filtered = new Map<string, NodeInfo>();
  for (const [id, node] of nodes) {
    if (reachable.has(id)) filtered.set(id, node);
  }
  return filtered;
}

export function filterEdges(
  edges: Array<{ from: string; to: string; symbols: string[] }>,
  reachable: Set<string>,
): Array<{ from: string; to: string; symbols: string[] }> {
  return edges.filter((e) => reachable.has(e.from) && reachable.has(e.to));
}

export function filterCycles(cycles: string[][], reachable: Set<string>): string[][] {
  return cycles.filter((cycle) => cycle.slice(0, -1).every((n) => reachable.has(n)));
}

export function toReportNode(node: NodeInfo): { id: string; file: string; exports: string[]; imports: string[] } {
  return {
    id: node.id,
    file: node.file,
    exports: Array.from(node.exports),
    imports: Array.from(node.imports.keys()),
  };
}

export function buildGraph(fileInfos: FileModuleInfo[], allFiles: Set<string>, entryPoints?: string[]): GraphResult {
  const nodes = createNodes(fileInfos);
  resolveImports(nodes, fileInfos, allFiles);
  const edges = buildEdgesArray(nodes);
  const cycles = deduplicateCycles(detectCycles(nodes));
  const reachable = computeReachable(nodes, entryPoints);
  const filteredNodes = filterNodes(nodes, reachable);
  const filteredEdges = filterEdges(edges, reachable);
  const filteredCycles = filterCycles(cycles, reachable);
  return {
    nodes: Array.from(filteredNodes.values()).map(toReportNode),
    edges: filteredEdges,
    cycles: filteredCycles,
    summary: { totalFiles: filteredNodes.size, totalEdges: filteredEdges.length, cycleCount: filteredCycles.length },
  };
}
