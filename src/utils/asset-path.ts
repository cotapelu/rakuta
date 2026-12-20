/* eslint-disable node/no-sync -- sync fs probing is deliberate at module scope */
/**
 * Resolve a path-based runtime asset across build layouts.
 *
 * A bundler (`vp pack`) inlines every module into a chunk at the root of
 * `dist/`, so `__dirname` no longer carries the source-relative path the source
 * tree had: an asset that lived at `src/extensions/tools/<name>/<asset>` is
 * emitted at `dist/extensions/tools/<name>/<asset>`, deeper than
 * `join(__dirname, "<asset>")` computes. Every path-based loader therefore has
 * to try the layouts rather than assume one.
 *
 * `statSync` probing (not a try/catch around `import`) is deliberate: the
 * choice must be decidable at module scope, before anything is imported.
 */
import { readdirSync, statSync } from "node:fs";

// eslint-disable-next-line node/no-sync -- statSync probing is deliberate for module-scope decisions
/** True when `dir` exists and is a directory. */
export function isDirectory(dir: string): boolean {
  try {
    // eslint-disable-next-line node/no-sync -- sync fs probing is deliberate at module scope
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** Direct children of `dir`, or [] when it cannot be read. */
function entriesOf(dir: string): string[] {
  try {
    // eslint-disable-next-line node/no-sync -- sync fs probing is deliberate at module scope
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * The first candidate directory that exists and satisfies `probe`.
 *
 * `probe` defaults to "holds at least one entry", which is what a directory a
 * loader subsequently reads from must look like. Callers that need a specific
 * marker (a `manifest.json` sibling, a `.md` template) pass their own.
 */
export function firstDirWith(
  candidates: string[],
  probe: (entries: string[]) => boolean = (entries) => entries.length > 0,
): string | undefined {
  for (const candidate of candidates) {
    if (!isDirectory(candidate)) continue;
    if (probe(entriesOf(candidate))) return candidate;
  }
  return undefined;
}

/** The first candidate that is an existing file. */
export function firstExistingFile(candidates: string[]): string | undefined {
  for (const candidate of candidates) {
    try {
      // eslint-disable-next-line node/no-sync -- statSync probing is deliberate for module-scope decisions
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // absent — try the next layout
    }
  }
  return undefined;
}

/** True when a directory contains at least one Markdown template. */
export function holdsMarkdown(entries: string[]): boolean {
  return entries.some((entry) => entry.endsWith(".md"));
}