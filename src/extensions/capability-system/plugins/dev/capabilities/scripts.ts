#!/usr/bin/env node
/**
 * dev.scripts capability
 */

import { Type } from "typebox";
import { validateContext } from "../../../../utils/validate-context.js";

export const schema = Type.Object({
  action: Type.Union([
    Type.Literal("list"),
    Type.Literal("run")
  ], { description: "Action: list or run" }),
  script: Type.Optional(Type.String({ description: "Script name to run (required for 'run')" }))
}, { additionalProperties: false });

type ScriptExec = (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;

type ScriptResult = {
  content: { type: string; text: string }[]
  details: Record<string, unknown>
  isError: boolean
}

interface ScriptsCtx {
  cwd?: string;
  exec?: ScriptExec;
  [key: string]: unknown;
}

async function listScripts(ctx: ScriptsCtx, cwd: string): Promise<ScriptResult> {
  const result = await ctx.exec?.("npm", ["run"], { cwd });
  if (!result) return { content: [{ type: "text" as const, text: "exec not available" }], details: { action: "list" }, isError: true };
  return {
    content: [{ type: "text" as const, text: result.stdout || "No scripts" }],
    details: { action: "list" },
    isError: result.code !== 0,
  };
}

async function runScript(ctx: ScriptsCtx, cwd: string, script: string): Promise<ScriptResult> {
  const result = await ctx.exec?.("npm", ["run", script], { cwd });
  if (!result) return { content: [{ type: "text" as const, text: "exec not available" }], details: { action: "run", script }, isError: true };
  return {
    content: [{ type: "text" as const, text: result.stdout || result.stderr || `Ran ${script}` }],
    details: { action: "run", script, exitCode: result.code },
    isError: result.code !== 0,
  };
}

function scriptRequiredError(): ScriptResult {
  return {
    content: [{ type: "text" as const, text: '❌ script required when action=\'run\'' }],
    isError: true,
    details: { error: "script required when action='run'" },
  }
}

function unexpectedError(error: unknown): ScriptResult {
  const msg = error instanceof Error ? error.message : String(error)
  return {
    content: [{ type: "text" as const, text: `❌ Error: ${msg}` }],
    isError: true,
    details: { error: msg },
  }
}

export async function execute(params: { action: string; script?: string }, ctx: ScriptsCtx): Promise<ScriptResult> {
  validateContext(ctx);
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- cwd nullish fallback intentional
  const cwd = ctx.cwd ?? process.cwd()

  try {
    if (params.action === 'list') {
      return await listScripts(ctx, cwd)
    }
    if (!params.script) {
      return scriptRequiredError()
    }
    return await runScript(ctx, cwd, params.script)
  } catch (error: unknown) {
    return unexpectedError(error)
  }
}

export default { execute, schema };
