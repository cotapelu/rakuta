/**
 * Path Security Utilities
 *
 * Prevents path traversal attacks by ensuring all file operations
 * stay within the allowed working directory.
 */

import { resolve, dirname, basename, sep } from "path";
import { realpathSync, existsSync } from "fs";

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

  // Resolve to absolute path
  const absoluteCwd = resolve(cwd);
  let absolutePath: string;

  try {
    absolutePath = resolve(absoluteCwd, userPath);
  } catch {
    throw new Error(`Invalid path: ${userPath}`);
  }

  // Resolve symlinks: use realpathSync on the existing portion of the path.
  //
  // The lexical `resolve()` check alone is not a containment check: a symlink
  // inside the working directory can point outside it, and the lexical path
  // still starts with the cwd. `realpathSync` collapses the symlink so the
  // comparison is made against where the file *actually* is. For a path that
  // does not exist yet (a new file write), the parent directory is canonicalised
  // and the basename re-attached, so an attacker cannot create the file through
  // a symlinked parent.
  let realCwd: string;
  let realPath: string;
  try {
    realCwd = realpathSync(absoluteCwd);
  } catch {
    realCwd = absoluteCwd;
  }
  try {
    if (existsSync(absolutePath)) {
      realPath = realpathSync(absolutePath);
    } else {
      // File doesn't exist yet (e.g., new file write): resolve parent dir
      const parentDir = dirname(absolutePath);
      if (existsSync(parentDir)) {
        realPath = resolve(realpathSync(parentDir), basename(absolutePath));
      } else {
        realPath = absolutePath;
      }
    }
  } catch {
    realPath = absolutePath;
  }

  // Compare against the canonicalised cwd, using the platform separator rather
  // than a hardcoded '/' — a POSIX-only check silently breaks on Windows.
  const normalizedCwd = realCwd.endsWith(sep) ? realCwd : realCwd + sep;
  const normalizedPath = realPath.endsWith(sep) ? realPath : realPath + sep;

  if (!normalizedPath.startsWith(normalizedCwd)) {
    throw new Error(`Access denied: path '${userPath}' is outside working directory`);
  }

  // Defense in depth: no parent-directory reference survives canonicalisation,
  // so one that does is a sign something bypassed the checks above.
  const pathSegments = realPath.split(sep);
  for (const segment of pathSegments) {
    if (segment === "..") {
      throw new Error(`Access denied: path '${userPath}' contains parent directory reference`);
    }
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