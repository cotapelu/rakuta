/**
 * codebase.call_graph capability
 *
 * Build call graph from one or more entry files, optionally following imports.
 * Supports filtering by callee name, depth limit, and result limit.
 *
 * Split from the original 408-line God Object into focused modules:
 *   call-graph-core.ts   - Types, schema, walker, function/import/call collection
 *   call-graph-parse.ts  - File reading/parsing, collectAllFiles, followImports
 *   call-graph-build.ts  - Resolution, edge building, node collection, result assembly
 *   call-graph-report.ts - formatSummary, determineRoots, defaults
 */

import { schema } from "./call-graph-core.js";
import { collectAllFiles } from "./call-graph-parse.js";
import { buildAbsToFuncs, buildEdges, collectUniqueNodes, buildResult } from "./call-graph-build.js";
import { determineRoots, formatSummary, DEFAULT_CALL_GRAPH_DEPTH, DEFAULT_CALL_GRAPH_LIMIT, type CallGraphQuery } from "./call-graph-report.js";

export { schema };
export { walk, nameMatches, importCandidates, functionLike, functionName, collectFuncs, collectImports, collectCalls } from "./call-graph-core.js";

interface CallGraphCtx {
  cwd?: string;
  [key: string]: unknown;
}

interface CallGraphResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(params: { file: string; entryPoints?: string[]; query: CallGraphQuery }, ctx: CallGraphCtx): Promise<CallGraphResult> {
  const cwd = ctx.cwd ?? process.cwd();
  const query = params.query;
  const depth = query.depth ?? DEFAULT_CALL_GRAPH_DEPTH;
  const includeCrossFile = query.includeCrossFile ?? false;
  const limit = query.limit ?? DEFAULT_CALL_GRAPH_LIMIT;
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
    isError: false,
  };
}

export default { execute, schema };
