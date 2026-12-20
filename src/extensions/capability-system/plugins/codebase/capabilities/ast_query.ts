/**
 * codebase.ast_query capability
 *
 * Query AST for specific nodes (functions, classes, calls, symbols) with filtering.
 *
 * Split from the original 398-line God Object into focused modules:
 *   ast-query-core.ts   - Types, schema, walk function, nameMatches
 *   ast-query-match.ts  - Match collection helpers (recordMatch, createCollectMatchesVisitor, collectMatches, isMethodBodyExpression)
 *   ast-query-report.ts - Report builders (buildQuerySummary, targetMissing, parseFailed, parseQueryTarget)
 */

import { schema } from "./ast-query-core.ts";
import { parseQueryTarget, buildQuerySummary, type AstQuery } from "./ast-query-report.ts";
import { collectMatches } from "./ast-query-match.ts";

export type { Match } from "./ast-query-core.ts";

interface AstCtx {
  cwd?: string;
  [key: string]: unknown;
}

interface AstQueryResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(params: { file: string; query: AstQuery }, ctx: AstCtx): Promise<AstQueryResult> {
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
