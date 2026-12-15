import { existsSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";

/**
 * Resolve a module path for runtime import.
 *
 * Plugin manifests reference the TypeScript sources (`capabilities/foo.ts`).
 * Two build outputs have to keep working:
 *
 * - development: the `.ts` file is present and is imported as-is (tsx / Node
 *   type stripping);
 * - `vp pack`: the file is emitted as `<name>.mjs` next to where the source
 *   was, so the sibling `.mjs` has to win when the `.ts` is gone;
 * - a plain `tsc` emit (`<name>.js`) is still honoured for parity with the upstream
 *   build pipeline.
 *
 * The compiled sibling is only chosen when the source is absent, so a checked
 * out source tree always runs the TypeScript the developer is editing.
 */
export function resolveRuntimeModulePath(modulePath: string): string {
  if (extname(modulePath) !== ".ts") {
    return modulePath;
  }
  if (existsSync(modulePath)) {
    return modulePath;
  }
  const dir = dirname(modulePath);
  const stem = basename(modulePath, ".ts");
  const mjsPath = join(dir, `${stem}.mjs`);
  if (existsSync(mjsPath)) {
    return mjsPath;
  }
  const jsPath = join(dir, `${stem}.js`);
  return existsSync(jsPath) ? jsPath : modulePath;
}