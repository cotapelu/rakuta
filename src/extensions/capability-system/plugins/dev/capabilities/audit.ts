#!/usr/bin/env node
/**
 * dev.audit capability
 */

import { Type } from "typebox";
import { validateContext } from "../../../../utils/validate-context.js";

export const schema = Type.Object({
  fix: Type.Optional(Type.Boolean({ description: "Attempt to fix vulnerabilities" }))
}, { additionalProperties: false });

export async function execute(params: { fix?: boolean } = {}, ctx: any): Promise<any> {
  validateContext(ctx);
  const cwd = ctx.cwd || process.cwd();

  try {
    const result = await runAudit(ctx, cwd, params.fix);
    return buildAuditResult(result, params.fix);
  } catch (error: unknown) {
    return buildAuditError(error);
  }
}

async function runAudit(ctx: any, cwd: string, fix?: boolean): Promise<any> {
  const args = ["audit"];
  if (fix) {
    args.push("--", "fix");
  }
  return await ctx.exec("npm", args, { cwd });
}

function buildAuditResult(result: any, fix?: boolean): any {
  return {
    content: [{ type: "text" as const, text: result.stdout || result.stderr || "Audit complete" }],
    details: { fix, exitCode: result.code },
    isError: result.code !== 0
  };
}

function buildAuditError(error: unknown): any {
  const msg = error instanceof Error ? error.message : String(error);
  return { content: [{ type: "text" as const, text: `❌ Error: ${msg}` }], isError: true, details: { error: msg } };
}

export default { execute, schema };
