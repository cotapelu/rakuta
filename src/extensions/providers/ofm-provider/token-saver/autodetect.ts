/**
 * Pick the compactor for a blob by what its head looks like.
 *
 * Ported verbatim from `src/token-saver/rtk/autodetect.js`. The order of the
 * checks below is the whole algorithm, and it is not interchangeable:
 *
 * - `git log`/`git diff`/`git status` come first because they are the outputs
 *   whose shape is most specific and whose line content can otherwise look like
 *   anything else.
 * - build output is checked *before* the porcelain heuristic: cargo prints
 *   "Compiling foo" lines whose leading `C`/` ` columns can satisfy the
 *   porcelain character class, and a cargo log misread as `git status` would be
 *   summarised into a status nobody asked for.
 * - grep (a plausible hit in the first five lines, with every non-empty row
 *   parseable across the complete output) is checked before find (all lines
 *   path-like): a grep result is a subset of path-like lines, so testing find
 *   first would steal every grep result.
 * - the numbered-dump check runs before the generic fallbacks because the
 *   fallbacks would otherwise eat it and lose the line numbers.
 * - dedupLog before smartTruncate, so a long log with duplicates is deduped
 *   rather than blind-truncated.
 *
 * A blob that matches nothing returns null and passes through untouched — a
 * wrong compaction is worse than no compaction.
 *
 * @module pi-extension/token-saver/autodetect.js
 */

import { DETECT_WINDOW, READ_NUMBERED_MIN_HIT_RATIO, SMART_TRUNCATE_MIN_LINES } from './constants.js'
import type { RtkFilter } from './applyFilter.js'
import { gitDiff } from './filters/gitDiff.js'
import { gitStatus } from './filters/gitStatus.js'
import { gitLog } from './filters/gitLog.js'
import { buildOutput } from './filters/buildOutput.js'
import { grep } from './filters/grep.js'
import { find } from './filters/find.js'
import { dedupLog } from './filters/dedupLog.js'
import { ls } from './filters/ls.js'
import { tree } from './filters/tree.js'
import { smartTruncate } from './filters/smartTruncate.js'
import { readNumbered, READ_NUMBERED_LINE_RE } from './filters/readNumbered.js'
import { searchList, SEARCH_LIST_HEADER_RE } from './filters/searchList.js'
import { isGrepHit, splitGrepHit, parseGrepOutput } from './hitLine.js'

const RE_GIT_DIFF = /^diff --git /m
const RE_GIT_DIFF_HUNK = /^@@ /m
const RE_GIT_STATUS = /^On branch |^nothing to commit|^Changes (not |to be )|^Untracked files:/m
const RE_GIT_LOG = /^[*|/\\ ]*commit [0-9a-f]{7,40}$/m
// Two blank status columns are not porcelain; they are ordinary indentation.
const RE_PORCELAIN = /^(?!  )[ MADRCU?!][ MADRCU?!] \S/m

const MIN_NON_EMPTY_FOR_FIND = 3;
const MIN_LS_ROW_MATCHES = 3;
const MIN_NON_EMPTY_FOR_DEDUP = 5;
const MAX_FIRST_LINES = 5;
const MIN_PORCELAIN_LINES = 3;
const MIN_PORCELAIN_RATIO = 0.6;
const LINE_NUMBERED_SAMPLE_SIZE = 100;
const MIN_NON_EMPTY_FOR_LINE_NUMBERED = 5;
const RE_BUILD_OUTPUT = /^(npm (warn|error|ERR!)|yarn (warn|error)|\s*Compiling\s+\S+|\s*Downloading\s+\S+|added \d+ package|\[ERROR\]|BUILD (SUCCESS|FAILED)|\s*Finished\s+|Successfully (installed|built)|ERROR:)/im
const RE_TREE_GLYPH = /[├└]──|│  /
const RE_LS_ROW = /^[-dlbcps][rwx-]{9}/m
const RE_LS_TOTAL = /^total \d+$/m

type Detector = (head: string, text: string, lines: string[], nonEmpty: string[]) => RtkFilter | null;

const DETECTORS: Detector[] = [
  (head, _text, _lines, _nonEmpty) => detectGitLog(head),
  (head, _text, _lines, _nonEmpty) => detectGitDiff(head),
  (head, _text, _lines, _nonEmpty) => detectGitStatus(head),
  (head, _text, _lines, _nonEmpty) => detectBuildOutput(head),
  (head, _text, _lines, _nonEmpty) => detectPorcelain(head),
  (_head, text, _lines, _nonEmpty) => detectGrep(text, first5(text)),
  (_head, _text, _lines, nonEmpty) => detectFind(nonEmpty),
  (head, _text, _lines, _nonEmpty) => detectTree(head),
  (head, _text, _lines, _nonEmpty) => detectLs(head),
  (head, _text, _lines, _nonEmpty) => detectSearchList(head),
  (_head, text, lines, _nonEmpty) => detectLineNumbered(text, lines),
  (_head, _text, _lines, nonEmpty) => detectDedupLog(nonEmpty),
  (_head, text, _lines, _nonEmpty) => detectSmartTruncate(text),
];

export function autoDetectFilter(text: string): RtkFilter | null {
  const head = detectWindow(text)
  const lines = head.split('\n')
  const nonEmpty = lines.filter((l) => l.trim().length > 0)

  for (const detect of DETECTORS) {
    const result = detect(head, text, lines, nonEmpty)
    if (result) return result
  }
  return null
}

function detectWindow(text: string): string {
  return text.length > DETECT_WINDOW ? text.slice(0, DETECT_WINDOW) : text
}

function detectGitLog(head: string): RtkFilter | null {
  return RE_GIT_LOG.test(head) ? gitLog : null
}

function detectGitDiff(head: string): RtkFilter | null {
  return (RE_GIT_DIFF.test(head) || RE_GIT_DIFF_HUNK.test(head)) ? gitDiff : null
}

function detectGitStatus(head: string): RtkFilter | null {
  return RE_GIT_STATUS.test(head) ? gitStatus : null
}

function detectBuildOutput(head: string): RtkFilter | null {
  return RE_BUILD_OUTPUT.test(head) ? buildOutput : null
}

function detectPorcelain(head: string): RtkFilter | null {
  return isMostlyPorcelain(head) ? gitStatus : null
}

function hasGrepCandidate(first5: string[]): boolean {
  return first5.some((line) => {
    const hit = splitGrepHit(line)
    return hit !== null && /^\d+$/.test(hit.line)
  })
}

function detectGrep(text: string, first5: string[]): RtkFilter | null {
  if (!hasGrepCandidate(first5)) return null
  const allHit = first5.every(isGrepHit)
  const outputParses = parseGrepOutput(text) !== null
  return allHit && outputParses ? grep : null
}

function detectFind(nonEmpty: string[]): RtkFilter | null {
  return nonEmpty.length >= MIN_NON_EMPTY_FOR_FIND && nonEmpty.every(isPathLike) ? find : null
}

function detectTree(head: string): RtkFilter | null {
  return RE_TREE_GLYPH.test(head) ? tree : null
}

function detectLs(head: string): RtkFilter | null {
  return (RE_LS_TOTAL.test(head) || countMatches(head, RE_LS_ROW) >= MIN_LS_ROW_MATCHES) ? ls : null
}

function detectSearchList(head: string): RtkFilter | null {
  return SEARCH_LIST_HEADER_RE.test(head) ? searchList : null
}

function detectLineNumbered(text: string, lines: string[]): RtkFilter | null {
  if (text.split('\n').length < SMART_TRUNCATE_MIN_LINES) return null
  return isLineNumbered(lines) ? readNumbered : null
}

function detectDedupLog(nonEmpty: string[]): RtkFilter | null {
  return nonEmpty.length >= MIN_NON_EMPTY_FOR_DEDUP ? dedupLog : null
}

function detectSmartTruncate(text: string): RtkFilter | null {
  return text.split('\n').length >= SMART_TRUNCATE_MIN_LINES ? smartTruncate : null
}

function first5(text: string): string[] {
  const result: string[] = []
  for (let start = 0; start < text.length && result.length < MAX_FIRST_LINES;) {
    const newline = text.indexOf('\n', start)
    const end = newline === -1 ? text.length : newline
    const line = text.slice(start, end)
    if (line.trim()) result.push(line)
    start = end + 1
  }
  return result
}

/**
 * A line that could be a filesystem path, with no colon that would make it a
 * grep hit instead.
 *
 * A drive-letter prefix (e.g. "C:\Users\me" or "C:/Users/me") marks a Windows
 * absolute path, so the whole line is treated as path-like. Trailing colons
 * (e.g. "C:\path\file.js:10") are tolerated, matching grep-style suffixes on
 * Windows dumps.
 */
function isPathLike(line: string): boolean {
  const t = line.trim()
  if (t.length === 0) return false
  if (/^[A-Za-z]:[\\/]/.test(t)) return true
  if (t.includes(':')) return false
  return t.startsWith('.') || t.startsWith('/') || t.includes('/')
}

/**
 * Porcelain has no header line to key on, so it is recognised by density: at
 * least 60% of the non-empty lines carry the two-column status prefix.
 */
function isMostlyPorcelain(head: string): boolean {
  const lines = head.split('\n').filter((l) => l.trim())
  if (lines.length < MIN_PORCELAIN_LINES) return false
  const hits = lines.filter((l) => RE_PORCELAIN.test(l)).length
  return hits / lines.length >= MIN_PORCELAIN_RATIO
}

/**
 * Ratio of `N|` lines over the first 100 non-empty lines.
 *
 * Whitespace-only lines are counted as non-empty here (length > 0), matching
 * the Rust port: a numbered dump is dense, and one blank line inside it should
 * not swing the ratio.
 */
function isLineNumbered(lines: string[]): boolean {
  let hits = 0
  let nonEmpty = 0
  const sample = lines.slice(0, LINE_NUMBERED_SAMPLE_SIZE)
  for (const l of sample) {
    if (l.length === 0) continue
    nonEmpty++
    if (READ_NUMBERED_LINE_RE.test(l)) hits++
  }
  if (nonEmpty < MIN_NON_EMPTY_FOR_LINE_NUMBERED) return false
  return hits / nonEmpty >= READ_NUMBERED_MIN_HIT_RATIO
}

function countMatches(text: string, re: RegExp): number {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')
  return (text.match(g) || []).length
}
