/**
 * codebase.ast_query report builders.
 *
 * Extracted from ast_query.ts to satisfy quality gate (max-lines-per-function: 20).
 */

export function buildQuerySummary(query: any, file: string, matches: any[]): string {
  return `
🔍 Query: ${query.kind} ${query.name ? `name="${query.name}"` : ''} ${query.parent ? `in "${query.parent}"` : ''}
📄 File: ${file}
✅ Matches: ${matches.length}

${matches.map((m, i) => `  ${i+1}. ${m.kind} ${m.name || ''} (line ${m.line}${m.column !== undefined ? `, col ${m.column}` : ''}${m.parent ? ` in ${m.parent}` : ''})`).join('\n')}
`.trim();
}

/** The envelope for a query target that is not readable. */
export function targetMissing(requested: string): any {
  return {
    content: [{ type: "text" as const, text: `File not found: ${requested}` }],
    isError: true,
    details: { file: requested, exists: false },
  };
}

/** The envelope for a query target the parser rejected. */
export function parseFailed(requested: string, err: any): any {
  return {
    content: [{ type: "text" as const, text: `Parse error: ${err.message}` }],
    isError: true,
    details: { file: requested, error: err.message },
  };
}

/** Parse the target file, or return the failure envelope. */
export async function parseQueryTarget(
  cwd: string,
  requested: string,
): Promise<{ ast: any } | { error: any }> {
  const filePath = join(cwd, requested);
  try { await fs.access(filePath); } catch { return { error: targetMissing(requested) }; }
  const content = await fs.readFile(filePath, "utf-8");
  try {
    return { ast: await parseAST(content) };
  } catch (err: any) {
    return { error: parseFailed(requested, err) };
  }
}

import { promises as fs } from "fs";
import { join } from "path";
import { parseInWorker } from "./parser-worker.js";

async function parseAST(content: string): Promise<any> {
  // Off-thread: a syntax error or a very large file must not stall the event
  // loop (and the TUI with it) while the parser runs on it.
  return parseInWorker(content);
}
