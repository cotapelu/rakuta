/**
 * Call graph report formatting and root determination.
 *
 * Extracted from call_graph.ts to satisfy quality gate
 * (max-lines: 300, max-lines-per-function: 20, max-depth: 3).
 */

import type { CallGraphEdge } from "./call-graph-core.js";

const DEFAULT_CALL_GRAPH_DEPTH = 1;
const DEFAULT_CALL_GRAPH_LIMIT = 50;

export interface CallGraphQuery {
  depth?: number;
  includeCrossFile?: boolean;
  name?: string;
  limit?: number;
}

export function determineRoots(file: string, entryPoints?: string[]): string[] {
  const roots: string[] = [file];
  if (entryPoints && Array.isArray(entryPoints)) {
    for (const ep of entryPoints) {
      if (!roots.includes(ep)) roots.push(ep);
    }
  }
  return roots;
}

export function formatSummary(
  params: { file: string; entryPoints?: string[]; query: CallGraphQuery },
  result: { stats: { nodeCount: number; edgeCount: number } },
  edges: CallGraphEdge[]
): string {
  const { file, entryPoints, query } = params;
  const { depth = DEFAULT_CALL_GRAPH_DEPTH, includeCrossFile = false } = query;
  const name = query.name;
  const summary = `
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- entryPoints nullish guard intentional
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- entryPoints nullish guard intentional
📊 Call Graph: ${file}${entryPoints?.length ? ` + ${entryPoints?.length} entryPoints` : ''}
🔍 Query: ${name ? `name="${name}"` : ''} depth=${depth} ${includeCrossFile ? '+cross-file' : ''}
📈 Stats: ${result.stats.nodeCount} nodes, ${result.stats.edgeCount} edges

Edges (${edges.length}):
${edges.map((e, i) => `  ${i + 1}. ${e.from.name} (${e.from.file}) → ${e.to.name} (${e.to.file})`).join('\n')}
`.trim();
  return summary;
}

export { DEFAULT_CALL_GRAPH_DEPTH, DEFAULT_CALL_GRAPH_LIMIT };
