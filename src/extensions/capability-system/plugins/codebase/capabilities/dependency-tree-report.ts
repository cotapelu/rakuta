/**
 * Dependency tree report formatting.
 *
 * Extracted from dependency_tree.ts to satisfy quality gate
 * (max-lines: 300, max-lines-per-function: 20, max-depth: 3).
 */

import { relative } from "path";
import type { GraphResult } from "./dependency-tree-graph.js";

export function convertToRelative(cwd: string, absResult: GraphResult): GraphResult {
  return {
    nodes: absResult.nodes.map((n) => ({
      id: relative(cwd, n.id),
      file: relative(cwd, n.file),
      exports: n.exports,
      imports: n.imports.map((imp: string) => relative(cwd, imp)),
    })),
    edges: absResult.edges.map((e) => ({
      from: relative(cwd, e.from),
      to: relative(cwd, e.to),
      symbols: e.symbols,
    })),
    cycles: absResult.cycles.map((cycle) => cycle.map((p) => relative(cwd, p))),
    summary: absResult.summary,
  };
}

/** The summary block every report opens with. */
export function summarySection(summary: GraphResult["summary"]): string {
  return [`📊 Summary:`, `   Files: ${summary.totalFiles}`, `   Import edges: ${summary.totalEdges}`, `   Cycles detected: ${summary.cycleCount}`, ""].join("\n");
}

/** The entry-point block, or '' when the whole file set was analysed. */
export function entryPointsSection(entryPoints: string[]): string {
  if (entryPoints.length === 0) return "";
  const lines = [`🚪 Entry Points: ${entryPoints.length}`, ...entryPoints.map((ep) => `   - ${ep}`), ""];
  return lines.join("\n");
}

/** The detected-cycles block, or '' when the graph is acyclic. */
export function cyclesSection(cycles: string[][]): string {
  if (cycles.length === 0) return "";
  const lines = ["⚠️  Cycles:", ...cycles.map((cycle, i) => `   Cycle ${i + 1}: ${cycle.join(" → ")}`), ""];
  return lines.join("\n");
}

/** One node's exports and imports, as two indented lines. */
function nodeLines(node: GraphResult["nodes"][number]): string[] {
  const exports = node.exports.join(", ") !== '' ? node.exports.join(", ") : "(none)";
  const imports = node.imports.join(", ") !== '' ? node.imports.join(", ") : "(none)";
  return [`   ${node.file}`, `     Exports: ${exports}`, `     Imports from: ${imports}`];
}

/** The node block. */
export function nodesSection(nodes: GraphResult["nodes"]): string {
  return [`📋 Nodes (${nodes.length}):`, ...nodes.flatMap(nodeLines)].join("\n");
}

/** The edge block. */
export function edgesSection(edges: GraphResult["edges"]): string {
  const lines = [`\n🔗 Edges (${edges.length}):`];
  for (const edge of edges) lines.push(`   ${edge.from} → ${edge.to} [${edge.symbols.join(", ")}]`);
  return lines.join("\n");
}

export function formatOutput(g: GraphResult, entryPoints: string[]): string {
  return [
    "📦 Dependency Tree Analysis",
    "",
    summarySection(g.summary),
    entryPointsSection(entryPoints),
    cyclesSection(g.cycles),
    nodesSection(g.nodes),
    edgesSection(g.edges),
  ].join("\n");
}
