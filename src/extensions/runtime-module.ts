import { existsSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";

/**
 * Resolve a module path for runtime import.
 *
 * Extension manifests and command registries reference TypeScript sources
 * (`capabilities/foo.ts`). During development the source is used as-is (tsx /
 * Node type stripping). In a published package only the compiled JavaScript is
 * shipped, so the compiled sibling is used when the source is absent.
 */
export function resolveRuntimeModulePath(modulePath: string): string {
  if (extname(modulePath) !== ".ts") {
    return modulePath;
  }
  if (existsSync(modulePath)) {
    return modulePath;
  }
  const dir = dirname(modulePath);
  const base = basename(modulePath, ".ts");
  // Emitted siblings in resolution order: tsc emit (.js, pre-Cycle-154) first,
  // then the vp pack emit (.mjs). First existing wins; source path is the
  // last resort (tsx / Node type stripping in dev).
  for (const ext of [".js", ".mjs"]) {
    const compiled = join(dir, `${base}${ext}`);
    if (existsSync(compiled)) return compiled;
  }
  return modulePath;
}
