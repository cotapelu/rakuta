/**
 * Path Security Utilities
 *
 * Prevents path traversal attacks by ensuring all file operations
 * stay within the allowed working directory.
 */

import { resolve, dirname, basename, sep } from 'path';
import { realpathSync, existsSync } from 'fs';

/**
 * Normalizes and validates that a user-provided path resolves within the cwd.
 * 
 * @param cwd - The current working directory (base allowed path)
 * @param userPath - User-provided file path (relative or absolute)
 * @returns The resolved absolute path (guaranteed within cwd)
 * @throws Error if path resolves outside cwd or attempts traversal
 */
function validateUserPath(userPath: string): void {
  if (!userPath || typeof userPath !== 'string') {
    throw new Error('Invalid path: must be a non-empty string');
  }
}

function resolveAbsolutePath(cwd: string, userPath: string): string {
  const absoluteCwd = resolve(cwd);
  try {
    return resolve(absoluteCwd, userPath);
  } catch {
    throw new Error(`Invalid path: ${userPath}`);
  }
}

function resolveRealCwd(absoluteCwd: string): string {
  try {
    return realpathSync(absoluteCwd);
  } catch {
    return absoluteCwd;
  }
}

function resolveRealPath(absolutePath: string): string {
  try {
    if (existsSync(absolutePath)) {
      return realpathSync(absolutePath);
    }
    const parentDir = dirname(absolutePath);
    if (existsSync(parentDir)) {
      return resolve(realpathSync(parentDir), basename(absolutePath));
    }
  } catch {}
  return absolutePath;
}

function normalizePathWithSep(p: string): string {
  return p.endsWith(sep) ? p : p + sep;
}

function isPathWithinCwd(realPath: string, realCwd: string, userPath: string): void {
  const normalizedCwd = normalizePathWithSep(realCwd);
  const normalizedPath = normalizePathWithSep(realPath);
  if (!normalizedPath.startsWith(normalizedCwd)) {
    throw new Error(`Access denied: path '${userPath}' is outside working directory`);
  }
}

function checkParentDirectoryRefs(realPath: string, userPath: string): void {
  const pathSegments = realPath.split(sep);
  for (const segment of pathSegments) {
    if (segment === '..') {
      throw new Error(`Access denied: path '${userPath}' contains parent directory reference`);
    }
  }
}

export function resolveSecurePath(cwd: string, userPath: string): string {
  validateUserPath(userPath);
  const absoluteCwd = resolve(cwd);
  const absolutePath = resolveAbsolutePath(cwd, userPath);
  const realCwd = resolveRealCwd(absoluteCwd);
  const realPath = resolveRealPath(absolutePath);
  isPathWithinCwd(realPath, realCwd, userPath);
  checkParentDirectoryRefs(realPath, userPath);
  return absolutePath;
}

/**
 * Validates an array of file paths all within cwd.
 * 
 * @param cwd - Current working directory
 * @param paths - Array of user-provided paths
 * @returns Array of resolved absolute paths
 */
export function resolveSecurePaths(cwd: string, paths: string[]): string[] {
  return paths.map(p => resolveSecurePath(cwd, p));
}
