#!/usr/bin/env node
/**
 * Quality Gate AST parsing abstraction.
 *
 * Extracted from quality_gate.ts to satisfy quality gate (max-lines: 300).
 */

import { parseInWorker } from "./parser-worker.js";

/** Parse AST — off-thread: a syntax error or a very large file must not stall
 * the event loop (and the TUI with it) while the parser runs on it. */
export async function parseAST(content: string, _filename: string): Promise<unknown> {
  return await parseInWorker(content);
}
