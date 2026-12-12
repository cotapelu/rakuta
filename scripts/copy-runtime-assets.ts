import { access, copyFile, cp, mkdir, readdir, stat } from "node:fs/promises";
import { dirname, extname, join, relative } from "node:path";

/**
 * Copy the runtime assets that `vp pack` does not emit.
 *
 * `vp pack` bundles the `.ts` entry points into `.mjs` chunks, but the runtime
 * also loads several files *by path*, and a bundler cannot see those:
 *
 * - `manifest.json` of every plugin — `PluginLoader` reads it to know which
 *   capabilities a plugin provides (`Missing manifest.json` otherwise);
 * - the skill markdown the `skills` tool and the `skill-reader` resolve from
 *   disk;
 * - the README / architecture docs shipped alongside the extensions.
 *
 * Without this step those files exist in `src/` but not in `dist/`, so every
 * capability, every skill and every slash-command prompt disappears from a
 * published package even though the code builds and tests green.
 */
export const SOURCE_ROOTS = ["src/extensions", "src/tools/skills/skills-md"];
export const RUNTIME_EXTENSIONS = new Set([".md", ".json", ".js"]);

/** True when the file is a runtime asset that has to be copied verbatim. */
export function isRuntimeAsset(filePath: string): boolean {
  return RUNTIME_EXTENSIONS.has(extname(filePath).toLowerCase());
}

/** The `dist/` path a `src/` file maps to. */
export function targetPathFor(filePath: string, sourceRoot = "src"): string {
  return join("dist", relative(sourceRoot, filePath));
}

/** Resolves to false instead of throwing when the path is missing. */
export async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * True when the source tree still holds the `.ts` of this `.js` file.
 *
 * A `.js` file next to its `.ts` sibling is a dev-only helper (the compiler
 * output would overwrite it); it is deliberately skipped so the checked-in
 * source, not a stale artifact, is what ships.
 */
export async function hasTypeScriptSibling(filePath: string): Promise<boolean> {
  return pathExists(filePath.replace(/\.js$/i, ".ts"));
}

/** True for files that must never be copied into the published package. */
export function isSkippable(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  return (
    normalized.includes("/__tests__/") ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(normalized) ||
    /\.(bak|ts_bk|disabled)$/.test(normalized) ||
    normalized.endsWith('.js.disabled')
  );
}

/** Recursively list every file below `root`. */
async function collectFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(full)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

/** Split a tree into the files that ship and the files that stay behind. */
export async function collectRuntimeAssets(
  roots: string[] = SOURCE_ROOTS
): Promise<{ copy: string[]; skipped: string[] }> {
  const copy: string[] = [];
  const skipped: string[] = [];
  for (const root of roots) {
    if (!(await pathExists(root))) continue;
    for (const file of await collectFiles(root)) {
      if (isSkippable(file) || !isRuntimeAsset(file)) {
        skipped.push(file);
        continue;
      }
      if (extname(file).toLowerCase() === ".js" && (await hasTypeScriptSibling(file))) {
        skipped.push(file);
        continue;
      }
      copy.push(file);
    }
  }
  return { copy, skipped };
}

/** Copy every runtime asset into `dist/` and return how many were copied. */
export async function copyRuntimeAssets(roots: string[] = SOURCE_ROOTS): Promise<number> {
  const { copy } = await collectRuntimeAssets(roots);
  for (const file of copy) {
    const target = targetPathFor(file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(file, target);
  }
  process.stdout.write(`✓ Copied ${copy.length} runtime asset(s) into dist/\n`);
  return copy.length;
}

/** The JSON summaries printed by the standalone modes below. */
function report(label: string, value: unknown): void {
  process.stdout.write(`${JSON.stringify({ [label]: value }, null, 2)}\n`);
}

async function listAssets(): Promise<void> {
  const { copy, skipped } = await collectRuntimeAssets();
  report("copy", copy.map((f) => targetPathFor(f)));
  process.stdout.write(`skipped: ${skipped.length}\n`);
}

/** Ensure a directory exists, to be reused by the packaging steps. */
export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

/** True when `path` is (inside) a directory. */
export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** Recursive copy helper re-exported for the packaging scripts. */
export { cp };

const invokedDirectly = process.argv[1]?.endsWith("copy-runtime-assets.ts") ?? false;
const invokedAsList = process.argv.includes("--list");

if (invokedDirectly) {
  if (invokedAsList) {
    await listAssets();
  } else {
    await copyRuntimeAssets();
  }
}