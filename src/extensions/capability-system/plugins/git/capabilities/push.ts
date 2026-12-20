#!/usr/bin/env node
/**
 * git.push capability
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
  remote: Type.Optional(Type.String({ description: "Remote name (default: origin)" })),
  branch: Type.Optional(Type.String({ description: "Branch to push (default: current)" })),
  setUpstream: Type.Optional(Type.Boolean({ description: "Set upstream tracking" }))
}, { additionalProperties: false });

/** The argument vector of a push. */
function buildPushArgs(remote: string, branch?: string, setUpstream?: boolean): string[] {
  // "push --force" and friends rewrite remote history, so neither the remote
  // nor the branch may be a value git would parse as an option.
  assertGitIdentifier("remote", remote);
  if (branch) assertGitIdentifier("branch", branch);
  const args = ["push"];
  if (setUpstream) args.push("-u");
  args.push(remote);
  if (branch) args.push(branch);
  return args;
}

interface GitPushCtx {
  cwd?: string;
  exec?: (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
  [key: string]: unknown;
}

interface GitPushResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(params: { remote?: string; branch?: string; setUpstream?: boolean }, ctx: GitPushCtx): Promise<GitPushResult> {
  const { remote = "origin", branch, setUpstream = false } = params;
  try {
    const result = await runGit(ctx, buildPushArgs(remote, branch, setUpstream));
    if (result.code !== 0) return gitFailure("push", result.stderr, result.code);
    const target = `✅ Pushed to ${remote}${branch ? `/${branch}` : ""}`;
    return gitSuccess(result.stdout || target, { remote, branch, setUpstream });
  } catch (error: unknown) {
    return gitError(errorMessage(error));
  }
}

export default { execute, schema };