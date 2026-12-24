#!/usr/bin/env node
/**
 * git.checkout capability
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
  branch: Type.String({ description: "Branch name to checkout" }),
  create: Type.Optional(Type.Boolean({ description: "Create new branch if not exists" }))
}, { additionalProperties: false });

/** The argument vector of a checkout. */
function buildCheckoutArgs(params: { branch: string; create?: boolean }): string[] {
  // "checkout -f" silently discards every uncommitted change in the working
  // tree, so a branch name that starts with "-" is rejected outright.
  assertGitIdentifier("branch", params.branch);
  const args = ["checkout"];
  if (params.create === true) args.push("-b");
  args.push(params.branch);
  return args;
}

interface GitCheckoutCtx {
  cwd?: string;
  exec?: (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
  [key: string]: unknown;
}

interface GitCheckoutResult {
  content: { type: string; text: string }[];
  details?: unknown;
  isError?: boolean;
}

export async function execute(params: { branch: string; create?: boolean }, ctx: GitCheckoutCtx): Promise<GitCheckoutResult> {
  const { branch, create } = params;
  try {
    const result = await runGit(ctx, buildCheckoutArgs(params));
    if (result.code !== 0) return gitFailure("checkout", result.stderr, result.code);
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- stdout nullish fallback intentional
    return gitSuccess(result.stdout ?? `Switched to ${branch}`, {
      branch,
      created: create ?? false,
    });
  } catch (error: unknown) {
    return gitError(errorMessage(error));
  }
}

export default { execute, schema };