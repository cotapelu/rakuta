#!/usr/bin/env node
/**
 * codebase.metrics capability
 *
 * Computes basic code metrics (lines, functions, classes, imports, exports) for TypeScript/JavaScript files.
 */

import { Type } from "typebox";
import { promises as fs } from "fs";
import { join } from "path";
import { parseInWorker } from "./parser-worker.js";
import type { AstNode } from "./analyze-ast-handlers.js";

export const schema = Type.Object({
  files: Type.Array(Type.String(), { description: "List of file paths (relative to cwd)" })
}, { required: ["files"], additionalProperties: false });

const REPORT_DIVIDER_LENGTH = 40;

interface MetricResult {
  file: string;
  lines: number;
  functions: number;
  classes: number;
  imports: number;
  exports: number;
  error?: string;
}

interface Result {
  results: MetricResult[];
  stats: {
    totalFiles: number;
    totalLines: number;
    totalFunctions: number;
    totalClasses: number;
    totalImports: number;
    totalExports: number;
  };
}

interface ParseSuccess {
  source: string;
  ast: unknown;
}
interface ParseFailure {
  error: string;
}
type ParseResult = ParseSuccess | ParseFailure;

interface MetricsCtx {
  cwd?: string;
  [key: string]: unknown;
}

interface MetricsResult {
  content: { type: string; text: string }[];
  results?: MetricResult[];
  stats?: Result['stats'];
  isError?: boolean;
}

// Generic AST walker
function walk(node: AstNode | null, visitor: (n: AstNode, parent?: AstNode) => void, parent?: AstNode): void {
  if (!node || typeof node !== "object") return;
  visitor(node, parent);
  for (const key in node) {
    const value = (node as Record<string, unknown>)[key];
    if (value && typeof value === "object") walkChildValue(value, visitor, node);
  }
}

function walkChildValue(value: unknown, visitor: (n: AstNode, parent?: AstNode) => void, parent: AstNode): void {
  if (Array.isArray(value)) {
    for (const child of value) walk(child as AstNode, visitor, parent);
  } else {
    walk(value as AstNode, visitor, parent);
  }
}

async function parseFile(cwd: string, fileRel: string): Promise<ParseResult> {
  const fileAbs = join(cwd, fileRel);
  try {
    const source = await fs.readFile(fileAbs, "utf8");
    const ast = await parseInWorker(source);
    return { source, ast };
  } catch (e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

async function analyzeFile(cwd: string, fileRel: string): Promise<MetricResult> {
  const parsed = await parseFile(cwd, fileRel);
  if ('error' in parsed) {
    return { file: fileRel, lines: 0, functions: 0, classes: 0, imports: 0, exports: 0, error: parsed.error };
  }
  const { source, ast } = parsed;
  const lines = source.split('\n').length;
  let functions = 0, classes = 0, imports = 0, exports = 0;
  walk(ast as AstNode | null, (node: AstNode) => {
    switch (node.type) {
      case 'FunctionDeclaration': functions++; break;
      case 'ClassDeclaration': classes++; break;
      case 'ImportDeclaration': imports++; break;
      case 'ExportNamedDeclaration':
      case 'ExportDefaultDeclaration':
      case 'ExportAllDeclaration': exports++; break;
      case undefined: break;
    }
  });
  return { file: fileRel, lines, functions, classes, imports, exports };
}

function initStats() {
  return { totalLines: 0, totalFunctions: 0, totalClasses: 0, totalImports: 0, totalExports: 0 };
}

function accumulateStats(stats: ReturnType<typeof initStats>, res: MetricResult): void {
  if (!res.error) {
    stats.totalLines += res.lines;
    stats.totalFunctions += res.functions;
    stats.totalClasses += res.classes;
    stats.totalImports += res.imports;
    stats.totalExports += res.exports;
  }
}

function buildStats(results: MetricResult[], stats: ReturnType<typeof initStats>): Result['stats'] {
  return {
    totalFiles: results.length,
    totalLines: stats.totalLines,
    totalFunctions: stats.totalFunctions,
    totalClasses: stats.totalClasses,
    totalImports: stats.totalImports,
    totalExports: stats.totalExports
  };
}

async function computeMetrics(cwd: string, files: string[]): Promise<{ results: MetricResult[]; stats: Result['stats'] }> {
  const results: MetricResult[] = [];
  const stats = initStats();
  for (const fileRel of files) {
    const res = await analyzeFile(cwd, fileRel);
    results.push(res);
    accumulateStats(stats, res);
  }
  return { results, stats: buildStats(results, stats) };
}

function formatResultsAsText(results: MetricResult[], stats: Result['stats']): string {
  const lines: string[] = [];
  lines.push("📊 Code Metrics");
  lines.push("=".repeat(REPORT_DIVIDER_LENGTH));
  lines.push(`Total Files: ${stats.totalFiles}`);
  lines.push(`Total Lines: ${stats.totalLines}`);
  lines.push(`Total Functions: ${stats.totalFunctions}`);
  lines.push(`Total Classes: ${stats.totalClasses}`);
  lines.push(`Total Imports: ${stats.totalImports}`);
  lines.push(`Total Exports: ${stats.totalExports}`);
  lines.push("\nPer File:");
  lines.push("-".repeat(REPORT_DIVIDER_LENGTH));
  lines.push(...results.map(formatMetricResult).flat());
  return lines.join("\n");
}

function formatMetricResult(r: MetricResult): string[] {
  if (r.error) return [`❌ ${r.file}: ${r.error}`];
  return [
    `${r.file}:`,
    `  Lines: ${r.lines}, Functions: ${r.functions}, Classes: ${r.classes}`,
    `  Imports: ${r.imports}, Exports: ${r.exports}`,
  ];
}

export async function execute(params: { files: string[] }, ctx: MetricsCtx): Promise<MetricsResult> {
  const cwd = ctx.cwd || process.cwd();
  const { results, stats } = await computeMetrics(cwd, params.files);

  const content = [
    {
      type: "text" as const,
      text: formatResultsAsText(results, stats)
    }
  ];

  return {
    content,
    results,
    stats,
    isError: false
  };
}
