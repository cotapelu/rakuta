#!/usr/bin/env node
/**
 * Shared helpers for the git plugin capabilities.
 *
 * Every capability builds the argument vector of a git command from user
 * supplied identifiers. Git parses an argument that starts with "-" as an
 * option, so `git checkout -f` silently discards the uncommitted changes of the
 * working tree (CWE-88, argument injection). The helpers below run the command,
 * normalize its result and reject the identifiers that git would misread.
 */

/** The result of a git command as returned by the extension context. */
export interface GitCommandResult {
  code: number;
  stdout: string;
  stderr: string;
  content: { type: string; text: string }[];
  isError?: boolean;
  details?: Record<string, unknown>;
}

/** The message of a thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Reject an identifier that git would parse as an option.
 * Throws an `Error` that the capability turns into an error result.
 */
export function assertGitIdentifier(label: string, value: string): void {
  if (value === '') throw new Error(`Invalid ${label}: the value must not be empty`);
  if (value.startsWith('-')) {
    throw new Error(`Invalid ${label}: '${value}' must not start with '-'`);
  }
}

interface GitCommandCtx {
  cwd?: string;
  exec?: (cmd: string, args: string[], options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;
  [key: string]: unknown;
}

/** Run a git command in the working directory of the context. */
export async function runGit(ctx: GitCommandCtx, args: string[]): Promise<GitCommandResult> {
  const cwd = ctx.cwd ?? process.cwd();
  const execResult = await ctx.exec?.('git', args, { cwd }) ?? { code: 1, stdout: '', stderr: 'exec not available' };
  return {
    code: execResult.code,
    stdout: execResult.stdout,
    stderr: execResult.stderr,
    content: [{ type: 'text' as const, text: execResult.stdout || execResult.stderr }],
    isError: execResult.code !== 0,
  };
}

/** The result of a git command that failed. */
export function gitFailure(command: string, stderr: string, exitCode: number): GitCommandResult {
  return {
    code: exitCode,
    stdout: '',
    stderr,
    content: [{ type: 'text' as const, text: `❌ git ${command} failed:\n${stderr}` }],
    isError: true,
    details: { error: stderr, exitCode },
  };
}

/** The result of a git command that could not be run at all. */
export function gitError(message: string): GitCommandResult {
  return {
    code: 1,
    stdout: '',
    stderr: message,
    content: [{ type: 'text' as const, text: `❌ Error: ${message}` }],
    isError: true,
    details: { error: message },
  };
}

/** The result of a git command that succeeded. */
export function gitSuccess(text: string, details: Record<string, unknown>): GitCommandResult {
  return {
    code: 0,
    stdout: text,
    stderr: '',
    content: [{ type: 'text' as const, text }],
    details,
    isError: false,
  };
}
