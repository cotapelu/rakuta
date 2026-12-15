#!/usr/bin/env node
/**
 * dev.format capability
 */

import { Type } from "typebox";
import { validateContext } from "../../../../utils/validate-context.js";

export const schema = Type.Object({
  files: Type.Array(Type.String(), { description: "File paths to format (required)" })
}, { additionalProperties: false });

export async function execute(params: { files: string[] }, ctx: any): Promise<any> {
  validateContext(ctx);
  const cwd = ctx.cwd || process.cwd();

  if (!params.files?.length) {
    return buildFormatError("files array required");
  }

  try {
    const result = await ctx.exec("npx", ["prettier", "--write", ...params.files], { cwd });
    return buildFormatResult(result, params.files);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return { content: [{ type: "text" as const, text: `❌ Error: ${msg}` }], isError: true, details: { error: msg } };
  }
}

/** Xây dựng response lỗi khi files array không hợp lệ. */
function buildFormatError(message: string): any {
  return {
    content: [{ type: "text" as const, text: `❌ ${message}` }],
    isError: true,
    details: { error: message }
  };
}

/** Xây dựng response thành công sau khi format. */
function buildFormatResult(result: { stdout: string; stderr: string; code: number }, files: string[]): any {
  return {
    content: [{ type: "text" as const, text: result.stdout || result.stderr || "✅ Formatted" }],
    details: { files },
    isError: result.code !== 0
  };
}

export default { execute, schema };
