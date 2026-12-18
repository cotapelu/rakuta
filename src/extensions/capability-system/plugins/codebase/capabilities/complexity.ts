/**
 * codebase.complexity capability
 *
 * Computes code complexity metrics: cyclomatic complexity, Halstead metrics,
 * maintainability index, and other quality indicators for a file.
 *
 * Split from the original 335-line God Object into focused modules:
 *   complexity-core.ts    - Types, schema, constants
 *   complexity-walker.ts  - AST walker, decision counting
 *   complexity-halstead.ts - Halstead metrics collection and computation
 *   complexity-metrics.ts - Analysis orchestration, formatting, ratings
 */

import { parseInWorker } from "./parser-worker.js";
import { loadAnalysisInput, analyzeComplexity, formatOutput } from "./complexity-metrics.js";

async function parseAST(content: string): Promise<any> {
  return parseInWorker(content);
}

export async function execute(params: { file: string }, ctx: any): Promise<any> {
  const input = await loadAnalysisInput(ctx.cwd || process.cwd(), params.file);
  if ("error" in input) return input.error;

  let ast;
  try {
    ast = await parseAST(input.content);
  } catch (err: any) {
    return { content: [{ type: "text" as const, text: `Parse error: ${err.message}` }], isError: true, details: { file: params.file, error: err.message } };
  }

  const result = analyzeComplexity(params.file, input.language, input.lines, ast);
  return { content: [{ type: "text" as const, text: formatOutput(result) }], isError: false, details: result };
}

import { schema } from "./complexity-core.js";
export { schema };
export type { ComplexityResult } from "./complexity-core.js";
export { complexityRating, miRating } from "./complexity-metrics.js";

export default { execute, schema };
