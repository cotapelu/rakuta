#!/usr/bin/env node

/**
 * Dev Test Command
 *
 * Run tests with optional coverage, filtering, and reporting.
 * Category: dev
 */

import type { ExtensionToolContext, Theme } from "@earendil-works/pi-coding-agent";
import type { CapabilityContext } from "../../../capability-system/types.js";
import { Type } from "typebox";
import { Text } from "@earendil-works/pi-tui";

const STDERR_PREVIEW_LENGTH = 500;

export const metadata = {
  name: "dev.test",
  category: "dev",
  description: "Run project tests (Vitest/Jest) with optional coverage and filtering",
  longDescription: `
Run the project's test suite using the configured test runner (Vitest/Jest).

Supports:
- File/pattern filtering
- Coverage collection
- Watch mode (continuous)
- Specific test name matching
- Concurrent execution control
  `.trim(),
  examples: [
    "master_tool({ command: 'dev.test', args: {} })",
    "master_tool({ command: 'dev.test', args: { files: ['src/utils/'], coverage: true } })",
    "master_tool({ command: 'dev.test', args: { name: 'should handle errors' } })"
  ],
  tags: ["dev", "testing", "ci"],
  permissions: ["exec:npm", "fs:read"],
  dependsOn: [] // Could depend on 'dev.build' if needed
};

export const schema = Type.Object({
  files: Type.Optional(Type.Array(Type.String(), { description: "Files or directories to test (relative to cwd)" })),
  pattern: Type.Optional(Type.String({ description: "Test file pattern (e.g., '**/*.test.ts')" })),
  name: Type.Optional(Type.String({ description: "Run only tests matching this name" })),
  coverage: Type.Optional(Type.Boolean({ description: "Generate coverage report (default false)" })),
  watch: Type.Optional(Type.Boolean({ description: "Run in watch mode (default false)" })),
  threads: Type.Optional(Type.Integer({ description: "Number of worker threads (default auto)" })),
  silent: Type.Optional(Type.Boolean({ description: "Silent output (default false)" }))
}, { additionalProperties: false });

interface TestResult {
  passed: number;
  failed: number;
  skipped: number;
  duration: number;
  coverage?: {
    lines: number;
    functions: number;
    statements: number;
    branches: number;
  };
}

export async function execute(
  args: {
    files?: string[];
    pattern?: string;
    name?: string;
    coverage?: boolean;
    watch?: boolean;
    threads?: number;
    silent?: boolean;
  },
  cwd: string,
  signal?: AbortSignal,
  ctx?: ExtensionToolContext
): Promise<{ code: number; stdout: string; stderr: string; data?: TestResult }> {
  try {
    const cmdArgs = buildTestCmdArgs(args);
    const exec = (ctx as unknown as { exec?: unknown }).exec;
    if (!exec) {
      return { code: 0, stdout: "", stderr: "" };
    }
    const result = await runTestCommand(ctx as unknown as CapabilityContext, cwd, signal, cmdArgs);
    const stats = parseTestOutput(result.stdout);
    return buildTestResult(result, stats);
  } catch (error: unknown) {
    return buildTestExecutionError(error instanceof Error ? error.message : String(error));
  }
}

function buildTestResult(result: { code: number; stdout: string; stderr: string }, stats: TestResult): { code: number; stdout: string; stderr: string; data: TestResult } {
  return { code: result.code, stdout: result.stdout, stderr: result.stderr, data: stats };
}

function buildTestExecutionError(message: string): { code: number; stdout: string; stderr: string } {
  return { code: 1, stdout: "", stderr: `Test execution error: ${message}` };
}

/** Xây dựng danh sách arguments cho lệnh test. */
function buildTestCmdArgs(args: {
  files?: string[];
  pattern?: string;
  name?: string;
  coverage?: boolean;
  watch?: boolean;
  threads?: number;
  silent?: boolean;
}): string[] {
  const cmdArgs: string[] = ['test'];
  if (args.coverage) cmdArgs.push('--coverage');
  if (args.watch) cmdArgs.push('--watch');
  if (args.silent) cmdArgs.push('--silent');
  if (args.threads) cmdArgs.push(`--threads=${args.threads}`);
  if (args.name) cmdArgs.push('--testNamePattern', args.name);
  if (args.files?.length) cmdArgs.push(...args.files);
  return cmdArgs;
}

/** Chạy lệnh test qua npm exec. */
async function runTestCommand(ctx: CapabilityContext, cwd: string, signal: AbortSignal | undefined, cmdArgs: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return await ctx.exec('npm', cmdArgs, { cwd, ...(signal !== undefined ? { signal } : {}) });
}

// Simple parser for test output (customize based on your test runner)
export function parseTestOutput(stdout: string): TestResult {
  const result: TestResult = {
    passed: countTestMatches(stdout, /✓|PASS|passed/gi),
    failed: countTestMatches(stdout, /✗|FAIL|failed/gi),
    skipped: countTestMatches(stdout, /⊘|pending|skipped/gi),
    duration: extractDuration(stdout),
  };
  return result;
}

/** Đếm số lần pattern xuất hiện trong stdout. */
function countTestMatches(stdout: string, pattern: RegExp): number {
  return stdout.match(pattern)?.length ?? 0;
}

/** Trích xuất thời gian chạy từ stdout. */
function extractDuration(stdout: string): number {
  const durationMatch = stdout.match(/\(\s*(\d+)\s*(ms|s)\s*\)/);
  if (!durationMatch) return 0;
  const value = parseInt(durationMatch[1] ?? '0', 10);
  return durationMatch[2] === 's' ? value * 1000 : value;
}
function buildTestResultLines(data: TestResult, theme: Theme): string[] {
  const lines: string[] = [];
  lines.push(theme.fg("accent", "🧪 Test Results").bold());
  lines.push("");
  lines.push(...formatTestCounts(data, theme));
  if (data.duration > 0) {
    lines.push(`Duration: ${theme.fg("text", `${(data.duration / 1000).toFixed(2)}s`)}`);
  }
  if (data.coverage) {
    lines.push("", theme.fg("accent", "Coverage:"));
    lines.push(`  Lines: ${data.coverage.lines}%`);
    lines.push(`  Functions: ${data.coverage.functions}%`);
  }
  const total = data.passed + data.failed + data.skipped;
  if (total > 0) {
    lines.push("", ...formatSummaryLines(data, theme));
  }
  return lines;
}

function formatSummaryLines(data: TestResult, theme: Theme): string[] {
  return [
    theme.fg("accent", "Summary:"),
    `  Pass rate: ${theme.fg("text", `${((data.passed / total(data)) * 100).toFixed(1)}%`)}`
  ];
}

function total(data: TestResult): number {
  return data.passed + data.failed + data.skipped;
}

function formatTestCounts(data: TestResult, theme: Theme): string[] {
  return [
    `Passed: ${theme.fg("success", data.passed.toString())}`,
    `Failed: ${theme.fg(data.failed > 0 ? "error" : "text", data.failed.toString())}`,
    `Skipped: ${theme.fg("muted", data.skipped.toString())}`
  ];
}

// Optional custom renderer
export function renderResult(result: { code: number; stdout: string; stderr: string; data?: TestResult }, _options: unknown, theme: Theme): unknown {
  if (result.code !== 0) {
    return new Text(theme.fg("error", `❌ Tests failed\n\n${result.stderr.slice(0, STDERR_PREVIEW_LENGTH)}`));
  }
  const data = result.data;
  if (!data) {
    return new Text(theme.fg("text", result.stdout));
  }
  return new Text(buildTestResultLines(data, theme).join("\n"));
}

export default { metadata, schema, execute, renderResult };
