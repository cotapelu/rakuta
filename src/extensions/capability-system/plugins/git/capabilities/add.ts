#!/usr/bin/env node
/**
 * git.add capability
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
  files: Type.Optional(Type.Array(Type.String(), { description: "File paths to stage" })),
  all: Type.Optional(Type.Boolean({ description: "Stage all changes (git add -A)" }))
}, {
  // Must have either files or all
  // Using conditional logic in execute
  additionalProperties: false
});

/** The argument vector of an add. */
function buildGitAddArgs(params: { files?: string[]; all?: boolean }): string[] {
  if (params.all) {
    return ["add", "-A"];
  }
  if (params.files && params.files.length > 0) {
    // A pathspec that begins with "-" is parsed as an option by git
    // (CWE-88, argument injection), so it is rejected before the vector is
    // built. `-A` above is the literal this capability emits itself.
    for (const file of params.files) assertGitIdentifier("file", file);
    return ["add", ...params.files];
  }
  throw new Error("Must specify either 'files' array or 'all: true'");
}

interface GitAddCtx {
  cwd?: string;
  exec?: (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
  [key: string]: unknown;
}

interface GitAddResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(params: { files?: string[]; all?: boolean }, ctx: GitAddCtx): Promise<GitAddResult> {
  try {
    const result = await runGit(ctx, buildGitAddArgs(params));
    if (result.code !== 0) return gitFailure("add", result.stderr, result.code);
    const target = params.all ? "all changes" : params.files?.join(", ") ?? "";
    return gitSuccess(`✅ Staged ${target}`, { files: params.files, all: params.all });
  } catch (error: unknown) {
    return gitError(errorMessage(error));
  }
}

export default { execute, schema };