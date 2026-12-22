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
import { loadAnalysisInput, analyzeComplexity, formatOutput, type AnyNode } from "./complexity-metrics.js";

interface ComplexityCtx {
  cwd?: string;
  [key: string]: unknown;
}

interface ComplexityResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

async function parseAST(content: string): Promise<unknown> {
  return await parseInWorker(content);
}

export async function execute(params: { file: string }, ctx: ComplexityCtx): Promise<ComplexityResult> {
  const input = await loadAnalysisInput(ctx.cwd ?? process.cwd(), params.file);
  if ("error" in input) return input.error as ComplexityResult;

  let ast: unknown;
  try {
    ast = await parseAST(input.content);
  } catch (err: unknown) {
    return { content: [{ type: "text" as const, text: `Parse error: ${(err as Error).message}` }], isError: true, details: { file: params.file, error: (err as Error).message } };
  }

  const result = analyzeComplexity(params.file, input.language, input.lines, ast as AnyNode);
  return { content: [{ type: "text" as const, text: formatOutput(result) }], isError: false, details: result };
}

import { schema } from "./complexity-core.js";
export { schema };
export type { ComplexityResult } from "./complexity-core.js";
export { complexityRating, miRating } from "./complexity-metrics.js";

export default { execute, schema };
