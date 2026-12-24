/**
 * codebase.dependency_tree capability
 *
 * Builds a module dependency graph for TypeScript/JavaScript files.
 * Detects cycles, computes per-file exports/imports, and provides reachable analysis from entry points.
 *
 * Split from the original 535-line God Object into focused modules:
 *   dependency-tree-core.ts    - Types, AST walker, parseModule, readAndParseFiles, parseFailure
 *   dependency-tree-resolve.ts - resolveInAllFiles, resolveTypedCounterpart, TYPED_EXTENSIONS
 *   dependency-tree-graph.ts   - Graph building, cycle detection, reachability, filtering
 *   dependency-tree-report.ts  - Report formatting (summary, nodes, edges, cycles)
 */

import { Type } from "typebox";
import { join } from "path";
import { readAndParseFiles, parseFailure, type FileModuleInfo } from "./dependency-tree-core.js";
import { buildGraph } from "./dependency-tree-graph.js";
import { convertToRelative, formatOutput } from "./dependency-tree-report.js";

export const schema = Type.Object({
  files: Type.Array(Type.String(), { description: "List of file paths to analyze (relative to cwd)" }),
  entryPoints: Type.Array(Type.String(), { description: "Optional subset of files to treat as entry points. If omitted, files with no incoming imports are considered entries.", optional: true }),
});

interface DepTreeCtx {
  cwd?: string;
  [key: string]: unknown;
}

interface DepTreeResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(params: { files: string[]; entryPoints?: string[] }, ctx: DepTreeCtx): Promise<DepTreeResult> {
  const cwd = ctx.cwd ?? process.cwd();

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- files nullish guard intentional
  if (params.files === undefined || params.files === null || params.files.length === 0) {
    return { content: [{ type: "text" as const, text: "No files provided" }], isError: true, details: { error: "files required" } };
  }

  let fileInfos: FileModuleInfo[];
  let allFiles: Set<string>;
  try {
    ({ fileInfos, allFiles } = await readAndParseFiles(cwd, params.files));
  } catch (err) {
    return parseFailure(err, params.files);
  }

  const absResult = buildGraph(fileInfos, allFiles, params.entryPoints?.map((p) => join(cwd, p)));
  const relResult = convertToRelative(cwd, absResult);
  return { content: [{ type: "text" as const, text: formatOutput(relResult, params.entryPoints ?? []) }], isError: false, details: relResult };
}
