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

export async function execute(params: { files?: string[]; watch?: boolean } = {}, ctx: any): Promise<any> {
  validateContext(ctx);
  const cwd = ctx.cwd || process.cwd();

  try {
    const result = await runTest(ctx, cwd, params);
    return buildTestResult(result, params);
  } catch (error: unknown) {
    return buildTestError(error);
  }
}

async function runTest(ctx: any, cwd: string, params: { files?: string[]; watch?: boolean }): Promise<any> {
  const args = ["test"];
  if (params.files?.length) {
    args.push("--", ...params.files);
  }
  if (params.watch) {
    args.push("--", "--watch");
  }
  return await ctx.exec("npm", args, { cwd });
}

function buildTestResult(result: any, params: { files?: string[]; watch?: boolean }): any {
  return {
    content: [{ type: "text" as const, text: result.stdout || (result.stderr || "No output") }],
    details: { files: params.files, watch: params.watch, exitCode: result.code },
    isError: result.code !== 0
  };
}

function buildTestError(error: unknown): any {
  const msg = error instanceof Error ? error.message : String(error);
  return { content: [{ type: "text" as const, text: `❌ Error: ${msg}` }], isError: true, details: { error: msg } };
}

export default { execute, schema };
