#!/usr/bin/env node
/**
 * dev.build capability
 */

import { Type } from "typebox";
import { validateContext } from "../../../../utils/validate-context.js";

export const schema = Type.Object({}, { additionalProperties: false });

interface DevBuildCtx {
  cwd?: string;
  exec?: (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
  [key: string]: unknown;
}

interface DevBuildResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(_params: Record<string, never>, ctx: DevBuildCtx): Promise<DevBuildResult> {
  validateContext(ctx);
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- cwd nullish fallback intentional
  const cwd = ctx.cwd ?? process.cwd();

  try {
    const result = await ctx.exec("npm", ["run", "build"], { cwd });

    return {
      content: [{ type: "text" as const, text: result.stdout !== '' ? result.stdout : result.stderr !== '' ? result.stderr : "Build complete" }],
      details: { exitCode: result.code },
      isError: result.code !== 0
    };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return { content: [{ type: "text" as const, text: `❌ Error: ${msg}` }], isError: true, details: { error: msg } };
  }
}

export default { execute, schema };
