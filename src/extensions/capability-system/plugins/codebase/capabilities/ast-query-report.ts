/**
 * codebase.ast_query report builders.
 *
 * Extracted from ast_query.ts to satisfy quality gate (max-lines-per-function: 20).
 */

import { promises as fs } from "fs";
import { join } from "path";
import { parseInWorker } from "./parser-worker.js";

export interface AstQueryMatch {
  kind: string;
  name?: string;
  line: number;
  column?: number;
  parent?: string;
}

export interface AstQuery {
  kind: string;
  name?: string;
  parent?: string;
}

export interface AstQueryResult {
  content: { type: string; text: string }[];
  isError: boolean;
  details: { file: string; exists?: boolean; error?: string };
}

export function buildQuerySummary(query: AstQuery, file: string, matches: AstQueryMatch[]): string {
  return `
🔍 Query: ${query.kind} ${query.name ? `name="${query.name}"` : ''} ${query.parent ? `in "${query.parent}"` : ''}
📄 File: ${file}
✅ Matches: ${matches.length}

${matches.map((m, i) => `  ${i+1}. ${m.kind} ${m.name ?? ''} (line ${m.line}${m.column !== undefined ? `, col ${m.column}` : ''}${m.parent ? ` in ${m.parent}` : ''})`).join('\n')}
`.trim();
}

export function targetMissing(requested: string): AstQueryResult {
  return {
    content: [{ type: "text" as const, text: `File not found: ${requested}` }],
    isError: true,
    details: { file: requested, exists: false },
  };
}

export function parseFailed(requested: string, err: Error): AstQueryResult {
  return {
    content: [{ type: "text" as const, text: `Parse error: ${err.message}` }],
    isError: true,
    details: { file: requested, error: err.message },
  };
}

export async function parseQueryTarget(
  cwd: string,
  requested: string,
): Promise<{ ast: unknown } | { error: AstQueryResult }> {
  const filePath = join(cwd, requested);
  try { await fs.access(filePath); } catch { return { error: targetMissing(requested) }; }
  const content = await fs.readFile(filePath, "utf-8");
  try {
    return { ast: await parseAST(content) };
  } catch (err: unknown) {
    return { error: parseFailed(requested, err as Error) };
  }
}

async function parseAST(content: string): Promise<unknown> {
  return await parseInWorker(content);
}
