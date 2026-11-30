#!/usr/bin/env node

/**
 * File System Operations
 * Convenience wrappers for common file operations.
 *
 * These provide typed schemas and cleaner error handling vs raw bash.
 * For general command execution, use the built-in 'bash' tool.
 */

import { Type } from "typebox";

// ============================================================================
// Schemas
// ============================================================================

export const lsSchema = Type.Object({
  path: Type.Optional(Type.String()),
  recursive: Type.Optional(Type.Boolean()),
  all: Type.Optional(Type.Boolean()), // Show hidden files (-la)
});

export const findSchema = Type.Object({
  path: Type.Optional(Type.String()),
  pattern: Type.String({ description: "Glob pattern (e.g., '*.ts', '**/*.js')" }),
  maxDepth: Type.Optional(Type.Number()),
});

/**
 * Shell metacharacters that have no place in a glob pattern.
 *
 * `find` receives the pattern as an argv element, so this is not the injection
 * `executeRead` prevents — it stops a malformed pattern from reaching the
 * process at all and keeps the error attributable to this tool rather than to
 * a shell.
 */
const SHELL_METACHARACTERS = /[;&|`$(){}\[\]<>!]/;

export const grepSchema = Type.Object({
  pattern: Type.String({ description: "Search pattern (regex)" }),
  path: Type.Optional(Type.String()),
  include: Type.Optional(Type.String()), // File glob (--include)
  exclude: Type.Optional(Type.String()), // File/dir to exclude (--exclude)
  ignoreCase: Type.Optional(Type.Boolean()),
});

export const readSchema = Type.Object({
  path: Type.String({ description: "File path to read" }),
  offset: Type.Optional(Type.Number()), // Skip first N lines (1-indexed)
  limit: Type.Optional(Type.Number()),  // Read only N lines
});

// ============================================================================
// Executors
// ============================================================================

/**
 * Accept a line offset only when it is a positive integer.
 *
 * The schema declares `Type.Number()`, but a model can still emit a string, and
 * interpolating one into `tail -n +${offset}` is the same command injection as
 * an unescaped quote. Anything that is not a positive integer is dropped rather
 * than forwarded to the shell.
 */
function toLineNumber(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isInteger(value) && value > 0 ? value : undefined;
  if (typeof value === "string" && /^[0-9]+$/.test(value)) {
    const parsed = Number.parseInt(value, 10);
    return parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

/**
 * List directory contents (ls)
 */
export async function executeLs(
  args: any,
  cwd: string,
  signal?: AbortSignal,
  ctx?: any,
) {
  const { path, recursive = false, all = false } = args as { path?: string; recursive?: boolean; all?: boolean };
  try {
    const lsArgs: string[] = [];
    if (all) lsArgs.push("-la");
    else if (recursive) lsArgs.push("-lR");
    else if (path) lsArgs.push("-l", path);
    else lsArgs.push("-l");

    const targetPath = path || cwd;
    const result = await ctx!.exec("ls", lsArgs, { cwd: targetPath, signal });
    return {
      content: [{ type: "text", text: result.stdout || result.stderr }],
      details: { exitCode: result.code, killed: result.killed, path: targetPath },
      isError: result.code !== 0,
    } as const;
  } catch (error: any) {
    return { content: [{ type: "text", text: `ls error: ${error.message}` }], details: undefined, isError: true } as const;
  }
}

/**
 * Find files by pattern (find)
 */
export async function executeFind(
  args: any,
  cwd: string,
  signal?: AbortSignal,
  ctx?: any,
) {
  const { pattern, path = cwd, maxDepth } = args as { pattern: string; path?: string; maxDepth?: number };
  try {
    if (!pattern || SHELL_METACHARACTERS.test(pattern)) {
      return { content: [{ type: "text", text: `find error: invalid pattern (contains shell metacharacters)` }], details: undefined, isError: true } as const;
    }
    const findArgs: string[] = [path];
    if (maxDepth) findArgs.push("-maxdepth", String(maxDepth));
    findArgs.push("-name", pattern);

    const result = await ctx!.exec("find", findArgs, { cwd, signal });
    return {
      content: [{ type: "text", text: result.stdout || result.stderr }],
      details: { exitCode: result.code, killed: result.killed, pattern, path },
      isError: result.code !== 0,
    } as const;
  } catch (error: any) {
    return { content: [{ type: "text", text: `find error: ${error.message}` }], details: undefined, isError: true } as const;
  }
}

/**
 * Search file contents (grep)
 */
export async function executeGrep(
  args: any,
  cwd: string,
  signal?: AbortSignal,
  ctx?: any,
) {
  const { pattern, path = cwd, include, exclude, ignoreCase = false } = args as {
    pattern: string;
    path?: string;
    include?: string;
    exclude?: string;
    ignoreCase?: boolean;
  };
  try {
    const grepArgs: string[] = [];
    if (ignoreCase) grepArgs.push("-i");
    if (include) grepArgs.push("--include", include);
    if (exclude) grepArgs.push("--exclude", exclude);
    grepArgs.push("-r"); // recursive
    grepArgs.push(pattern);

    const result = await ctx!.exec("grep", grepArgs, { cwd: path || cwd, signal });
    return {
      content: [{ type: "text", text: result.stdout || result.stderr }],
      details: { exitCode: result.code, killed: result.killed, pattern, path: path || cwd },
      isError: result.code !== 0,
    } as const;
  } catch (error: any) {
    return { content: [{ type: "text", text: `grep error: ${error.message}` }], details: undefined, isError: true } as const;
  }
}

/**
 * Read file contents with optional offset/limit
 */
export async function executeRead(
  args: any,
  cwd: string,
  signal?: AbortSignal,
  ctx?: any,
) {
  const { path, offset, limit } = args as { path: string; offset?: number; limit?: number };
  try {
    // Use bash + cat + tail/head for streaming.
    //
    // The path arrives from the model, and this command runs through a shell.
    // A single quote in the path closes the quoting early, and everything after
    // it executes as its own command ('a'; rm -rf /; echo 'b'), so the quote is
    // escaped by closing and reopening the quoted string with a backslash.
    const safePath = path.replace(/'/g, "'\\''");
    let cmd = `cat '${safePath}'`;
    // The offsets are typed as numbers, but a model can still pass a string.
    // Interpolating one into a shell command is the same injection, so they are
    // validated before they are formatted.
    const startLine = toLineNumber(offset);
    const endLine = toLineNumber(limit);
    if (startLine !== undefined) cmd += ` | tail -n +${startLine}`;
    if (endLine !== undefined) cmd += ` | head -n ${endLine}`;

    const result = await ctx!.exec("bash", ["-c", cmd], { cwd, signal });
    return {
      content: [{ type: "text", text: result.stdout || result.stderr }],
      details: { exitCode: result.code, killed: result.killed, path, offset, limit },
      isError: result.code !== 0,
    } as const;
  } catch (error: any) {
    return { content: [{ type: "text", text: `read error: ${error.message}` }], details: undefined, isError: true } as const;
  }
}
