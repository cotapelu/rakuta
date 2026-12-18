#!/usr/bin/env node
/**
 * system.audit file discovery.
 *
 * Extracted from audit.ts to satisfy quality gate
 * (max-lines-per-function: 20).
 */

import { promises as fsp } from "fs";
import { join } from "path";
import { EXCLUDE_DIRS, EXCLUDE_EXTS, SOURCE_EXTS } from "./audit-core.ts";

/** Recursively collect auditable source paths relative to the project root. */
async function walkDir(dir: string, relDir: string, out: string[]): Promise<void> {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (EXCLUDE_DIRS.has(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    const relPath = join(relDir, entry.name);
    if (entry.isDirectory()) {
      await walkDir(fullPath, relPath, out);
      continue;
    }
    const ext = entry.name.slice(entry.name.lastIndexOf('.'));
    if (!SOURCE_EXTS.includes(ext)) continue;
    if (EXCLUDE_EXTS.some(suffix => entry.name.endsWith(suffix))) continue;
    out.push(relPath);
  }
}

async function discoverSourceFiles(cwd: string): Promise<string[]> {
  const files: string[] = [];
  const srcDir = join(cwd, 'src');
  try {
    await fsp.access(srcDir);
    await walkDir(srcDir, 'src', files);
  } catch {
    // No src directory
  }
  return files;
}

/** The files to audit, or null when there is nothing to audit. */
export async function auditSources(cwd: string): Promise<string[] | null> {
  const files = await discoverSourceFiles(cwd);
  return files.length === 0 ? null : files;
}
