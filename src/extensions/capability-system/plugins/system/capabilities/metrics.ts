#!/usr/bin/env node
/**
 * system.metrics capability
 *
 * Collects codebase metrics: file counts, lines, functions, etc.
 */

import { Type } from "typebox";
import { promises as fs } from "fs";
import { join } from "path";

export const schema = Type.Object({}, { additionalProperties: false });

async function collectFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'coverage' || entry.name === '.git') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await collectFiles(full));
    else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.js'))) out.push(full);
  }
  return out;
}

interface SysMetricsCtx {
  cwd?: string;
  [key: string]: unknown;
}

interface SysMetricsResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(_params: Record<string, never>, ctx: SysMetricsCtx): Promise<SysMetricsResult> {
  const cwd = ctx.cwd ?? process.cwd();
  const srcDir = join(cwd, 'src');
  try {
    const result = await collectMetrics(srcDir);
    return buildMetricsResponse(result);
  } catch {
    // src may not exist
    return buildMetricsResponse({ srcFiles: 0, totalLines: 0 });
  }
}

/** Thu thập metrics từ thư mục src. */
async function collectMetrics(srcDir: string): Promise<{ srcFiles: number; totalLines: number }> {
  const files = await collectFiles(srcDir);
  let fileCount = 0;
  let totalLines = 0;
  for (const file of files) {
    fileCount++;
    const content = await fs.readFile(file, 'utf-8');
    totalLines += content.split('\n').length;
  }
  return { srcFiles: fileCount, totalLines };
}

/** Xây dựng response metrics. */
function buildMetricsResponse(result: { srcFiles: number; totalLines: number }): SysMetricsResult {
  const metrics = {
    srcFiles: result.srcFiles,
    totalLines: result.totalLines,
    memory: process.memoryUsage(),
    uptime: process.uptime(),
  };
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(metrics, null, 2) }],
    details: metrics,
    isError: false,
  };
}

export default { execute, schema };
