#!/usr/bin/env node
/**
 * dev.format capability
 */

import { Type } from "typebox";
import { validateContext } from "../../../../utils/validate-context.js";

export const schema = Type.Object({
  files: Type.Array(Type.String(), { description: "File paths to format (required)" })
}, { additionalProperties: false });

interface FormatCtx {
  cwd?: string;
  exec?: (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
  [key: string]: unknown;
}

interface FormatResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(params: { files: string[] }, ctx: FormatCtx): Promise<FormatResult> {
  validateContext(ctx);
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- cwd nullish fallback intentional
  const cwd = ctx.cwd ?? process.cwd();

  if (!params.files.length) {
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
function buildFormatError(message: string): FormatResult {
  return {
    content: [{ type: "text" as const, text: `❌ ${message}` }],
    isError: true,
    details: { error: message }
  };
}

/** Xây dựng response thành công sau khi format. */
function buildFormatResult(result: { stdout: string; stderr: string; code: number }, files: string[]): FormatResult {
  return {
    content: [{ type: "text" as const, text: result.stdout || result.stderr || "✅ Formatted" }],
    details: { files },
    isError: result.code !== 0
  };
}

export default { execute, schema };
