#!/usr/bin/env node
/**
 * git.status capability
 */

import { Type } from "typebox";
import {
  errorMessage,
  gitError,
  gitFailure,
  gitSuccess,
  runGit,
} from "./git-command.js";

export const schema = Type.Object({}, { additionalProperties: false });

/** The prefix of the branch header in the porcelain output. */
const BRANCH_PREFIX = "## ";

/** Porcelain status code length (two chars: XY in "XY path"). */
const STATUS_CODE_LENGTH = 2;

/** Offset where the file path starts in a porcelain line (after "XY "). */
const FILE_PATH_OFFSET = 3;

/** The file lines of the porcelain output, without the branch header. */
function fileLines(stdout: string): string[] {
  return stdout
    .trim()
    .split("\n")
    .filter(Boolean)
    .filter((line) => !line.startsWith(BRANCH_PREFIX));
}

/** The branch of the porcelain output. */
function parseBranch(lines: string[]): string {
  const branchLine = lines.find((line) => line.startsWith(BRANCH_PREFIX));
  if (branchLine === undefined) return "(unknown)";
  return branchLine.slice(BRANCH_PREFIX.length).split("...")[0] ?? "(unknown)";
}

/** The staged, unstaged and untracked files of the porcelain output. */
function classifyFiles(lines: string[]): { staged: string[]; unstaged: string[]; untracked: string[] } {
  const staged: string[] = [];
  const unstaged: string[] = [];
  const untracked: string[] = [];

  for (const line of lines) {
    const code = line.slice(0, STATUS_CODE_LENGTH);
    const file = line.slice(FILE_PATH_OFFSET);
    if (code === "??") {
      untracked.push(file);
    } else if (code.startsWith(" ")) {
      unstaged.push(`${code} ${file}`);
    } else {
      staged.push(`${code} ${file}`);
    }
  }

  return { staged, unstaged, untracked };
}

/** The human readable summary of the working tree. */
function buildSummary(files: { staged: string[]; unstaged: string[]; untracked: string[] }, branch: string): string {
  return [
    `Branch: ${branch}`,
    `Staged: ${files.staged.length}`,
    files.staged.length > 0 ? `  ${files.staged.join("\n  ")}` : "",
    `Unstaged: ${files.unstaged.length}`,
    files.unstaged.length > 0 ? `  ${files.unstaged.join("\n  ")}` : "",
    `Untracked: ${files.untracked.length}`,
    files.untracked.length > 0 ? `  ${files.untracked.join("\n  ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

interface GitStatusCtx {
  cwd?: string;
  exec?: (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
  [key: string]: unknown;
}

interface GitStatusResult {
  content: { type: string; text: string }[];
  details?: unknown;
  isError?: boolean;
}

export async function execute(_params: Record<string, never>, ctx: GitStatusCtx): Promise<GitStatusResult> {
  try {
    return await runGitStatus(ctx);
  } catch (error: unknown) {
    return gitError(errorMessage(error));
  }
}

async function runGitStatus(ctx: GitStatusCtx): Promise<GitStatusResult> {
  const result = await runGit(ctx, ["status", "--porcelain", "--branch"]);
  if (result.code !== 0) return gitFailure("status", result.stderr, result.code);

  const lines = result.stdout.trim().split("\n").filter(Boolean);
  const files = classifyFiles(fileLines(result.stdout));
  const branch = parseBranch(lines);

  return gitSuccess(buildSummary(files, branch), {
    branch,
    staged: files.staged,
    unstaged: files.unstaged,
    untracked: files.untracked,
    totalFiles: fileLines(result.stdout).length,
  });
}

export default { execute, schema };