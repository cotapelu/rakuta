#!/usr/bin/env node
/**
 * git.diff capability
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
  revision: Type.Optional(Type.String({ description: "Revision to diff against (default: HEAD)" }))
}, { additionalProperties: false });

interface GitDiffCtx {
  cwd?: string;
  exec?: (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
  [key: string]: unknown;
}

interface GitDiffResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: unknown;
}

export async function execute(params: { revision?: string } = {}, ctx: GitDiffCtx): Promise<GitDiffResult> {
  const revision = params.revision ?? "HEAD";
  try {
    // "--color=never" follows the user value; a revision starting with "-"
    // would turn into an option and change what is diffed.
    assertGitIdentifier("revision", revision);
    const result = await runGit(ctx, ["diff", revision, "--color=never"]);
    if (result.code !== 0) return gitFailure("diff", result.stderr, result.code);
    const output = result.stdout !== "" ? result.stdout : "(no changes)";
    return gitSuccess(output, { revision, lines: output.split("\n").length });
  } catch (error: unknown) {
    return gitError(errorMessage(error));
  }
}

export default { execute, schema };