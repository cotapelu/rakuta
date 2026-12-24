#!/usr/bin/env node
/**
 * git.log capability
 */

import { Type } from "typebox";
import { errorMessage, gitError, gitFailure, gitSuccess, runGit } from "./git-command.js";

export const schema = Type.Object({
  count: Type.Optional(Type.Number({ minimum: 1, maximum: 100, default: 10 }))
}, { additionalProperties: false });

const MIN_COMMIT_COUNT = 1;
const MAX_COMMIT_COUNT = 100;

/** The number of commits to show, clamped to the documented range. */
function resolveCount(count?: number): number {
  if (count === undefined || count === 0 || !Number.isFinite(count)) return 10;
  return Math.min(Math.max(Math.trunc(count), MIN_COMMIT_COUNT), MAX_COMMIT_COUNT);
}

interface GitLogCtx {
  cwd?: string;
  exec?: (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
  [key: string]: unknown;
}

interface GitLogResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(params: { count?: number } = {}, ctx: GitLogCtx): Promise<GitLogResult> {
  try {
    const count = resolveCount(params.count);
    const result = await runGit(ctx, ["log", `-${count}`, "--oneline", "--graph", "--decorate"]);
    if (result.code !== 0) return gitFailure("log", result.stderr, result.code);
    const listed = result.stdout.split("\n").filter(Boolean).length;
    return gitSuccess(result.stdout, { count: listed });
  } catch (error: unknown) {
    return gitError(errorMessage(error));
  }
}

export default { execute, schema };