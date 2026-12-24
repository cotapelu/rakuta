/**
 * Resolve a module's own location robustly across layouts.
 *
 * A bundler (vp pack / rolldown) inlines every module into one output file, so
 * `import.meta.url`-relative paths computed for the source tree
 * (`src/cli/dependencies.ts` -> `../../package.json`) point somewhere else
 * entirely once bundled (`dist/cli.mjs` -> above the repo root). Walking up to
 * the nearest `package.json` is layout-independent.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/** Walk up from `startDir` to the nearest ancestor that contains package.json. */
export function findPackageRoot(startDir: string): string {
  let dir = startDir;
  while (dir !== dirname(dir)) {
    // eslint-disable-next-line node/no-sync -- sync fs used for package root resolution
    if (existsSync(join(dir, "package.json"))) return dir;
    dir = dirname(dir);
  }
  return startDir;
}