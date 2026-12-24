#!/usr/bin/env node
/**
 * git.branch capability
 */

import { Type } from "typebox";
import {
  assertGitIdentifier,
  errorMessage,
  gitError,
  gitFailure,
  gitSuccess,
  runGit,
} from "./git-command.js";

export const schema = Type.Object({
  action: Type.Union([
    Type.Literal("list"),
    Type.Literal("create"),
    Type.Literal("delete")
  ], { description: "Branch action" }),
  name: Type.Optional(Type.String({ description: "Branch name (required for create/delete)" }))
}, { additionalProperties: false });

/** The argument vector of a branch action. */
function buildBranchArgs(action: string, name?: string): string[] {
  if (action === "create") {
    if (name === undefined || name === '') throw new Error("name required for create");
    // Reject names git would read as an option (`-D`, `--all`, "-f", ...):
    // "create branch -D" deletes and "branch -f" force-resets instead.
    assertGitIdentifier("branch name", name);
    return ["branch", name];
  }
  if (action === "delete") {
    if (name === undefined || name === '') throw new Error("name required for delete");
    assertGitIdentifier("branch name", name);
    return ["branch", "-d", name];
  }
  return ["branch", "-a"];
}

interface GitBranchCtx {
  cwd?: string;
  exec?: (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
  [key: string]: unknown;
}

interface GitBranchResult {
  content: { type: string; text: string }[];
  details?: unknown;
  isError?: boolean;
}

export async function execute(params: { action: string; name?: string }, ctx: GitBranchCtx): Promise<GitBranchResult> {
  const { action, name } = params;
  try {
    const result = await runGit(ctx, buildBranchArgs(action, name));
    if (result.code !== 0) return gitFailure("branch", result.stderr, result.code);
    return gitSuccess(result.stdout.trim(), { action, branch: name });
  } catch (error: unknown) {
    return gitError(errorMessage(error));
  }
}

export default { execute, schema };