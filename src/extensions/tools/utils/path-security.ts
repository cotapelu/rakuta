/**
 * Path Security Utilities
 *
 * Prevents path traversal attacks by ensuring all file operations
 * stay within the allowed working directory.
 */

import { resolve, dirname, basename, sep } from "path";
import { realpathSync, existsSync } from "fs";

/** Append the platform separator so `startsWith` never matches a sibling directory. */
function withSeparator(path: string): string {
  return path.endsWith(sep) ? path : path + sep;
}

/**
 * Collapse symlinks in `path`.
 *
 * The lexical `resolve()` result alone is not a containment check: a symlink
 * inside the working directory can point outside it, and the lexical path still
 * starts with the cwd. `realpathSync` collapses the symlink so callers compare
 * where the file *actually* is. A path that does not exist yet is resolved via
 * its parent directory with the basename re-attached, so a file cannot be created
 * through a symlinked parent either.
 */
function canonicalize(path: string): string {
  try {
    if (existsSync(path)) return realpathSync(path);
    const parent = dirname(path);
    if (existsSync(parent)) return resolve(realpathSync(parent), basename(path));
    return path;
  } catch {
    return path;
  }
}

/** Only a slash at a boundary starts an absolute path; `src/a.ts` does not. */
function hasNoParentReference(canonicalPath: string): boolean {
  return !canonicalPath.split(sep).includes("..");
}

/**
 * Normalizes and validates that a user-provided path resolves within the cwd.
 *
 * @param cwd - The current working directory (base allowed path)
 * @param userPath - User-provided file path (relative or absolute)
 * @returns The resolved absolute path (guaranteed within cwd)
 * @throws Error if path resolves outside cwd or attempts traversal
 */
export function resolveSecurePath(cwd: string, userPath: string): string {
  if (!userPath || typeof userPath !== "string") {
    throw new Error("Invalid path: must be a non-empty string");
  }

  const absoluteCwd = resolve(cwd);
  const absolutePath = resolve(absoluteCwd, userPath);

  // Containment is decided on the canonicalised paths, not the lexical ones.
  const realCwd = canonicalize(absoluteCwd);
  const realPath = canonicalize(absolutePath);

  if (!withSeparator(realPath).startsWith(withSeparator(realCwd))) {
    throw new Error(`Access denied: path '${userPath}' is outside working directory`);
  }

  // Defense in depth: no parent-directory reference survives canonicalisation,
  // so one that does is a sign something bypassed the checks above.
  if (!hasNoParentReference(realPath)) {
    throw new Error(`Access denied: path '${userPath}' contains parent directory reference`);
  }

  return absolutePath;
}

/**
 * Validates that a set of user-provided paths all resolve within the cwd.
 *
 * @param cwd - Current working directory
 * @param paths - Array of user-provided relative or absolute paths
 * @returns Array of resolved absolute paths
 */
export function resolveSecurePaths(cwd: string, paths: string[]): string[] {
  return paths.map(p => resolveSecurePath(cwd, p));
}