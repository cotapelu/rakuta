/**
 * Call graph file reading and parsing.
 *
 * Extracted from call_graph.ts to satisfy quality gate
 * (max-lines: 300, max-lines-per-function: 20, max-depth: 3).
 */

import { promises as fs } from "fs";
import { resolve, dirname } from "path";
import { parseInWorker } from "./parser-worker.js";
import type { AnyNode } from "./call-graph-core.js";
import { collectFuncs, collectImports, collectCalls, importCandidates, type ParsedFile } from "./call-graph-core.js";

/** Read and parse one file, or null when it cannot be read or parsed. */
async function parseSource(fileAbs: string): Promise<AnyNode | null> {
  let content: string;
  try {
    content = await fs.readFile(fileAbs, "utf-8");
  } catch {
    return null;
  }
  try {
    return (await parseInWorker(content)) as AnyNode;
  } catch {
    return null;
  }
}

export async function parseFile(cwd: string, fileRel: string): Promise<ParsedFile | null> {
  const fileAbs = resolve(cwd, fileRel);
  try {
    await fs.access(fileAbs);
  } catch {
    return null;
  }

  const ast = await parseSource(fileAbs);
  if (!ast) return null;

  return {
    fileAbs,
    fileRel,
    funcs: collectFuncs(ast, fileRel),
    imports: collectImports(ast),
    calls: collectCalls(ast, fileRel),
  };
}

/** Follow every import of one parsed file, depth-bounded. */
export async function followImports(
  pf: ParsedFile,
  cwd: string,
  nextDepth: number,
  visit: (rel: string, depth: number) => Promise<void>
): Promise<void> {
  if (nextDepth < 0) return;
  const callerDir = dirname(pf.fileAbs);
  for (const imp of pf.imports.values()) {
    const found = await firstExisting(importCandidates(resolve(callerDir, imp.source)));
    if (!found) continue;
    await visit(relativeToCwd(cwd, found), nextDepth);
  }
}

/** The first candidate path that exists on disk, or undefined. */
export async function firstExisting(candidates: string[]): Promise<string | undefined> {
  for (const cand of candidates) {
    try {
      await fs.access(cand);
      return cand;
    } catch {
      // try the next
    }
  }
  return undefined;
}

/** A path under `cwd` expressed relative to it; unchanged when outside. */
export function relativeToCwd(cwd: string, absPath: string): string {
  return absPath.startsWith(cwd) ? absPath.slice(cwd.length + 1) : absPath;
}

export async function collectAllFiles(cwd: string, roots: string[], depth: number, includeCrossFile: boolean): Promise<ParsedFile[]> {
  const visited = new Set<string>();
  const allFiles: ParsedFile[] = [];

  async function visitFile(fileRel: string, currentDepth: number): Promise<void> {
    const pf = await parseFile(cwd, fileRel);
    if (!pf) return;
    if (visited.has(pf.fileAbs)) return;
    visited.add(pf.fileAbs);
    allFiles.push(pf);
    if (!includeCrossFile) return;
    await followImports(pf, cwd, currentDepth - 1, visitFile);
  }

  for (const root of roots) {
    await visitFile(root, depth);
  }

  return allFiles;
}
