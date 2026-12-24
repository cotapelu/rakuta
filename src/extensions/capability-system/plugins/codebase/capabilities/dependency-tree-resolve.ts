/**
 * Dependency tree module resolution.
 *
 * Extracted from dependency_tree.ts to satisfy quality gate
 * (max-lines: 300, max-lines-per-function: 20, max-depth: 3).
 */

import { dirname, resolve } from "path";

/** Resolve a module specifier to a file path within the provided set of files. */
export function resolveInAllFiles(specifier: string, referrer: string, allFiles: Set<string>): string | null {
  // Skip external packages (node_modules or non-relative)
  if (!specifier.startsWith(".") && !specifier.startsWith("/")) {
    return null;
  }
  const refDir = dirname(referrer);
  const base = resolve(refDir, specifier);
  return resolveModule(base, specifier, allFiles);
}

function resolveModule(base: string, specifier: string, allFiles: Set<string>): string | null {
  const extensions = [".ts", ".tsx", ".js", ".jsx", ""];
  for (const ext of extensions) {
    const candidate = base + ext;
    if (allFiles.has(candidate)) return candidate;
  }
  // The specifier already carries a JS extension: look for its typed twin.
  const typed = resolveTypedCounterpart(base, allFiles);
  if (typed !== '') return typed;
  // If the specifier itself is an absolute path present in allFiles
  if (allFiles.has(specifier)) return specifier;
  // Also try resolving the specifier as is relative to cwd (if it's absolute)
  if (allFiles.has(resolve(specifier))) return resolve(specifier);
  return null;
}

/**
 * The typed counterpart of a specifier that already carries a JS extension.
 *
 * A TypeScript file imports its sibling as `./b.js` (the ESM convention Node's
 * resolution requires), which is `./b.ts` on disk. APPENDING an extension cannot
 * express that — the specifier already has one — so before Cycle 54 every such
 * import was dropped, and a whole TypeScript tree came out with `totalEdges: 0`
 * (this repository carries 233 `.js` specifiers in `src/`).
 */
export const TYPED_EXTENSIONS: ReadonlyArray<readonly [string, string]> = [
  [".js", ".ts"],
  [".jsx", ".tsx"],
  [".mjs", ".mts"],
];

/** Resolve a `./x.js` specifier to the `./x.ts` file, when that is what exists. */
export function resolveTypedCounterpart(base: string, allFiles: Set<string>): string | null {
  for (const [from, to] of TYPED_EXTENSIONS) {
    if (!base.endsWith(from)) continue;
    const candidate = `${base.slice(0, -from.length)}${to}`;
    if (allFiles.has(candidate)) return candidate;
  }
  return null;
}
