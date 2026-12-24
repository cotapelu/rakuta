#!/usr/bin/env node
/**
 * security.scan capability
 */

import { Type } from "typebox";
import { validateContext } from "../../../../utils/validate-context.js";

export const schema = Type.Object({
  path: Type.Optional(Type.String({ description: "Path to scan (default: cwd)" }))
}, { additionalProperties: false });

interface ScanCtx {
  cwd?: string;
  exec?: (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
  [key: string]: unknown;
}

interface ScanResult {
  content: { type: string; text: string }[];
  details?: unknown;
  isError?: boolean;
}

export async function execute(params: { path?: string }, ctx: ScanCtx): Promise<ScanResult> {
  validateContext(ctx);
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- cwd nullish fallback intentional
  const cwd = ctx.cwd ?? process.cwd();

  try {
    const scanPath = params.path ?? cwd;
    const result = await ctx.exec("npx", ["secret-scanner", "--path", scanPath], { cwd });

    return {
      content: [{ type: "text" as const, text: result.stdout !== '' ? result.stdout : result.stderr !== '' ? result.stderr : "Scan complete" }],
      details: { path: scanPath, exitCode: result.code },
      isError: result.code !== 0
    };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return { content: [{ type: "text" as const, text: `❌ Error: ${msg}` }], isError: true, details: { error: msg } };
  }
}

export default { execute, schema };
