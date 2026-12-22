/**
 * Compact `grep -rn` output ("file:lineno:content").
 *
 * Ported verbatim from `src/token-saver/rtk/filters/grep.js`. The raw form
 * repeats the full path on every match, so a symbol found 40 times in one file
 * costs 40 path repetitions. This filter groups by file, keeps the first 10
 * matches per file with their line numbers, and says how many were dropped. A
 * model that sees "+30" knows the symbol is dense in that file and can read the
 * file; one shown all 40 lines learns nothing extra and pays for the paths.
 *
 * @module pi-extension/token-saver/filters/grep.js
 */

import { GREP_PER_FILE_MAX } from '../constants.js'
import { parseGrepOutput } from '../hitLine.js'
import type { RtkFilter } from '../applyFilter.js'

/** Right-padding width for line numbers in grep output. */
const LINE_NUMBER_PAD_WIDTH = 4;

/** Matches grouped by file, in stable sorted order (same prompt bytes twice). */
function groupByFile(hits: Array<{ file: string; line: string; content: string }>): Map<string, Array<[string, string]>> {
  const byFile = new Map<string, Array<[string, string]>>()
  for (const { file, line: lineNumStr, content } of hits) {
    if (!byFile.has(file)) byFile.set(file, [])
    byFile.get(file)?.push([lineNumStr, content])
  }
  // Rust: files.sort_by_key(|(f, _)| *f)
  return new Map([...byFile.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

/** One file's block: header, the first N matches, the overflow count. */
function renderFileBlock(file: string, matches: Array<[string, string]>): string {
  let out = `[file] ${file} (${matches.length}):\n`
  for (const [lineNum, content] of matches.slice(0, GREP_PER_FILE_MAX)) {
    // Rust: format!("  {:>4}: {}", line_num, content.trim())
    out += `  ${lineNum.padStart(LINE_NUMBER_PAD_WIDTH)}: ${content.trim()}\n`
  }
  if (matches.length > GREP_PER_FILE_MAX) {
    out += `  +${matches.length - GREP_PER_FILE_MAX}\n`
  }
  return `${out}\n`
}

export function grep(input: string): string {
  // Direct callers need the same whole-output safety as autodetection.
  const hits = parseGrepOutput(input)
  if (hits === null) return input

  const byFile = groupByFile(hits)
  let out = `${hits.length} matches in ${byFile.size}F:\n\n`
  for (const [file, matches] of byFile) {
    out += renderFileBlock(file, matches)
  }

  return out
}

;(grep as RtkFilter).filterName = 'grep'
