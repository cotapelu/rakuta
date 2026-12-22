#!/usr/bin/env node
/**
 * dev.test capability
 */

import { Type } from "typebox";
import { validateContext } from "../../../../utils/validate-context.js";

export const schema = Type.Object({
  files: Type.Optional(Type.Array(Type.String(), { description: "Test file paths" })),
  watch: Type.Optional(Type.Boolean({ description: "Watch mode" }))
}, { additionalProperties: false });

interface TestCtx {
  cwd?: string;
  exec?: (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
  [key: string]: unknown;
}

interface TestResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(params: { files?: string[]; watch?: boolean } = {}, ctx: TestCtx): Promise<TestResult> {
  validateContext(ctx);
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- cwd nullish fallback intentional
  const cwd = ctx.cwd ?? process.cwd();

  try {
    const result = await runTest(ctx, cwd, params);
    return result;
  } catch (error: unknown) {
    return buildTestError(error);
  }
}

async function runTest(ctx: TestCtx, cwd: string, params: { files?: string[]; watch?: boolean }): Promise<TestResult> {
  const args = ["test"];
  if (params.files?.length) {
    args.push("--", ...params.files);
  }
  if (params.watch) {
    args.push("--", "--watch");
  }
  const result = await ctx.exec?.("npm", args, { cwd }) ?? { code: 1, stdout: '', stderr: 'exec not available' };
  return buildTestResult(result, params);
}

function buildTestResult(result: { code: number; stdout: string; stderr: string }, params: { files?: string[]; watch?: boolean }): TestResult {
  return {
    content: [{ type: "text" as const, text: result.stdout || (result.stderr || "No output") }],
    details: { files: params.files, watch: params.watch, exitCode: result.code },
    isError: result.code !== 0
  };
}

function buildTestError(error: unknown): TestResult {
  const msg = error instanceof Error ? error.message : String(error);
  return { content: [{ type: "text" as const, text: `❌ Error: ${msg}` }], isError: true, details: { error: msg } };
}

export default { execute, schema };
