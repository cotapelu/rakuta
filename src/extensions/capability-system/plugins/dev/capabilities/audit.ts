#!/usr/bin/env node
/**
 * dev.audit capability
 */

import { Type } from "typebox";
import { validateContext } from "../../../../utils/validate-context.js";

export const schema = Type.Object({
  fix: Type.Optional(Type.Boolean({ description: "Attempt to fix vulnerabilities" }))
}, { additionalProperties: false });

interface DevAuditCtx {
  cwd?: string;
  exec?: (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
  [key: string]: unknown;
}

interface DevAuditResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(params: { fix?: boolean } = {}, ctx: DevAuditCtx): Promise<DevAuditResult> {
  validateContext(ctx);
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- cwd nullish fallback intentional
  const cwd = ctx.cwd ?? process.cwd();

  try {
    const result = await runAudit(ctx, cwd, params.fix);
    return result;
  } catch (error: unknown) {
    return buildAuditError(error);
  }
}

async function runAudit(ctx: DevAuditCtx, cwd: string, fix?: boolean): Promise<DevAuditResult> {
  const args = ["audit"];
  if (fix) {
    args.push("--", "fix");
  }
  const result = await ctx.exec?.("npm", args, { cwd }) ?? { code: 1, stdout: '', stderr: 'exec not available' };
  return buildAuditResult(result, fix);
}

function buildAuditResult(result: { code: number; stdout: string; stderr: string }, fix?: boolean): DevAuditResult {
  return {
    content: [{ type: "text" as const, text: result.stdout || result.stderr || "✅ Audit complete" }],
    details: { fix, exitCode: result.code },
    isError: result.code !== 0
  };
}

function buildAuditError(error: unknown): DevAuditResult {
  const msg = error instanceof Error ? error.message : String(error);
  return { content: [{ type: "text" as const, text: `❌ Error: ${msg}` }], isError: true, details: { error: msg } };
}

export default { execute, schema };
