/**
 * Compact `find` output: one path per line, grouped by directory.
 *
 * Ported verbatim from `src/token-saver/rtk/filters/find.js`. A find result is a
 * path list, and a path list's information is "how many files, and where" — the
 * repeated parent directory on every line is the cost. Grouping by directory
 * with basenames keeps the shape of the tree (which is what a model reasons over
 * when deciding where to look) while dropping the repetition. Per-directory and
 * total-directory caps bound a runaway tree.
 *
 * @module pi-extension/token-saver/filters/find.js
 */

import { FIND_PER_DIR_MAX, FIND_TOTAL_DIR_MAX } from '../constants.js'
import type { RtkFilter } from '../applyFilter.js'

/** One path split into (dir, basename), accepting Unix and Windows separators. */
function splitPath(path: string): { dir: string; basename: string } {
  const lastSep = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (lastSep === -1) return { dir: '.', basename: path }
  // Rust: PathBuf::from(path).parent().display() + file_name().display()
  return { dir: path.slice(0, lastSep) !== '' ? path.slice(0, lastSep) : '/', basename: path.slice(lastSep + 1) }
}

/** Paths grouped by directory, in first-seen order per group. */
function groupByDir(paths: string[]): Map<string, string[]> {
  const byDir = new Map<string, string[]>()
  for (const path of paths) {
    const { dir, basename } = splitPath(path)
    if (!byDir.has(dir)) byDir.set(dir, [])
    byDir.get(dir)?.push(basename)
  }
  return byDir
}

/** One directory block: label, basenames, per-directory overflow notice. */
function renderDirBlock(dir: string, files: string[]): string {
  // Normalise Windows separators so the grouped label is comparable with the
  // Unix-shaped labels in the same list.
  const dirLabel = dir.replace(/\\/g, '/')
  let out = `${dirLabel}/  (${files.length})\n`
  for (const f of files.slice(0, FIND_PER_DIR_MAX)) out += `  ${f}\n`
  if (files.length > FIND_PER_DIR_MAX) {
    out += `  +${files.length - FIND_PER_DIR_MAX}\n`
  }
  return out
}

export function find(input: string): string {
  const lines = input.split('\n').filter((l) => l.trim() !== '')
  if (lines.length === 0) return input

  const byDir = groupByDir(lines)

  // Rust: dirs.sort_by_key(|(d, _)| d.clone())
  const dirs = Array.from(byDir.keys()).sort()
  let out = `${lines.length} files in ${dirs.length} dirs:\n\n`

  for (const dir of dirs.slice(0, FIND_TOTAL_DIR_MAX)) {
    out += renderDirBlock(dir, byDir.get(dir) ?? [])
  }
  if (dirs.length > FIND_TOTAL_DIR_MAX) {
    out += `\n+${dirs.length - FIND_TOTAL_DIR_MAX} more dirs\n`
  }

  return out
}

;(find as RtkFilter).filterName = 'find'
