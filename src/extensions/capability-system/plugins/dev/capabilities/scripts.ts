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

type ScriptResult = {
  content: any
  details: Record<string, any>
  isError: boolean
}

function listScripts(ctx: any, cwd: string): ScriptResult {
  return ctx.exec("npm", ["run"], { cwd }).then((result: any) => ({
    content: [{ type: "text" as const, text: result.stdout || "No scripts" }],
    details: { action: "list" },
    isError: result.code !== 0,
  }))
}

function runScript(ctx: any, cwd: string, script: string): ScriptResult {
  return ctx.exec("npm", ["run", script], { cwd }).then((result: any) => ({
    content: [{ type: "text" as const, text: result.stdout || result.stderr || `Ran ${script}` }],
    details: { action: "run", script, exitCode: result.code },
    isError: result.code !== 0,
  }))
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

export async function execute(params: { action: string; script?: string }, ctx: any): Promise<any> {
  validateContext(ctx);
  const cwd = ctx.cwd || process.cwd()

  try {
    if (params.action === 'list') {
      return listScripts(ctx, cwd)
    }
    if (!params.script) {
      return scriptRequiredError()
    }
    return runScript(ctx, cwd, params.script)
  } catch (error: unknown) {
    return unexpectedError(error)
  }
}

export default { execute, schema };
