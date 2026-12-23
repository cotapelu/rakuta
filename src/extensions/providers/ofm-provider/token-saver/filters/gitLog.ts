/**
 * Compact `git log`.
 *
 * Ported verbatim from `src/token-saver/rtk/filters/gitLog.js`. Three output
 * modes reach a model — default (commit headers with a full body),
 * `--oneline`, and `--graph` — and all three are handled here because the model
 * cannot tell the caller to re-run with different flags. What survives is the
 * information a model uses: sha, subject, author, date, and the diffstat line
 * that says how large the change was. What goes is commit-body prose, graph
 * decoration, and any embedded diff, none of which changes what the model can
 * conclude about the history.
 *
 * @module pi-extension/token-saver/filters/gitLog.js
 */

import { GIT_LOG_MAX_LINES } from '../constants.js'
import type { RtkFilter } from '../applyFilter.js'

/** Strip graph decoration characters (*, |, /, \) from the start of a line. */
function stripGraphDecoration(line: string): string {
  return line.replace(/^[*|/\\]+/, '')
}

/** Check if a line is a commit header (with or without graph decoration). */
function isCommitHeader(stripped: string, raw: string): boolean {
  return (
    /^commit [0-9a-f]{7,40}$/i.test(stripped) ||
    /^[*|/\\ ]+commit [0-9a-f]{7,40}/i.test(stripGraphDecoration(raw))
  )
}

function isAuthorDateLine(stripped: string): boolean {
  return /^(Author|Date):/i.test(stripped);
}

function isStatSummaryLine(stripped: string): boolean {
  return /^\d+ file\w* changed/.test(stripped);
}

function isDiffHeaderLine(stripped: string): boolean {
  return stripped.startsWith('diff --git ');
}

function processCommitLine(
  stripped: string,
  pushLine: (l: string) => void
): boolean {
  if (isAuthorDateLine(stripped)) {
    pushLine(stripped);
    return true;
  }
  if (stripped === '') return true;
  if (isStatSummaryLine(stripped)) {
    pushLine('  ' + stripped);
    return true;
  }
  if (isDiffHeaderLine(stripped)) {
    pushLine('  ... diff body omitted');
    return true;
  }
  return false;
}

function isPlainOneline(stripped: string): boolean {
  return /^[0-9a-f]{7,40}\s+/.test(stripped);
}

function isPureGraphDecoration(stripped: string): boolean {
  return /^[*|/\\ ]+$/i.test(stripped) && /[*|/\\]/.test(stripped);
}

function processOnelineOrGraphLine(
  stripped: string,
  pushLine: (l: string) => void
): boolean {
  const graphMatch = tryGraphMatch(stripped);
  if (graphMatch) {
    const line = graphMatch[1];
    if (line !== undefined) pushLine(line);
    return true;
  }

  if (isPlainOneline(stripped)) {
    pushLine(stripped);
    return true;
  }

  return isPureGraphDecoration(stripped);
}

function tryGraphMatch(stripped: string): RegExpMatchArray | null {
  return stripped.match(/^[*|/\\ ]+([0-9a-f]{7,40}\s+.+)/i);
}

function formatOutput(out: string[], skipped: number, input: string): string {
  if (skipped > 0) out.push(`... (${skipped} more lines)`)

  const result = out.join('\n')

  if (!result && input) return input
  if (result.length > input.length) return input
  return result
}

type GitLogState = {
  inCommit: boolean
  subjectSeen: boolean
}

function newGitLogState(): GitLogState {
  return { inCommit: false, subjectSeen: false }
}

function handleCommitHeader(
  stripped: string,
  _raw: string,
  state: GitLogState,
  pushLine: (l: string) => void,
): void {
  state.inCommit = true
  state.subjectSeen = false
  pushLine(stripped)
}

function handleInCommitLine(
  stripped: string,
  strippedNoTrim: string,
  state: GitLogState,
  pushLine: (l: string) => void,
): void {
  if (!state.subjectSeen && /^ {4,}\S/.test(strippedNoTrim)) {
    pushLine('  Subject: ' + stripped)
    state.subjectSeen = true
    return
  }
  if (processCommitLine(stripped, pushLine)) return
}

function handleNonCommitLine(
  stripped: string,
  pushLine: (l: string) => void,
): boolean {
  if (processOnelineOrGraphLine(stripped, pushLine)) return true
  if (stripped === '') return true
  pushLine(stripped)
  return true
}

function pushBounded(out: string[], maxLines: number, skippedRef: { value: number }): (l: string) => void {
  return (l: string): void => {
    if (out.length < maxLines) {
      out.push(l)
    } else {
      skippedRef.value++
    }
  }
}

function processLine(
  raw: string,
  state: GitLogState,
  pushLine: (l: string) => void,
): void {
  const { stripped, strippedNoTrim } = parseLine(raw)

  if (isCommitHeader(stripped, raw)) {
    handleCommitHeader(stripped, raw, state, pushLine)
    return
  }

  if (state.inCommit) {
    handleInCommitLine(stripped, strippedNoTrim, state, pushLine)
    return
  }

  handleNonCommitLine(stripped, pushLine)
}

function parseLine(raw: string): { line: string; stripped: string; strippedNoTrim: string } {
  const line = raw.trimEnd()
  const strippedNoTrim = stripGraphDecoration(line)
  const stripped = strippedNoTrim.trim()
  return { line, stripped, strippedNoTrim }
}

/** Fold every input line into the output: headers, commit bodies, prose. */
function accumulateGitLog(
  lines: string[],
  maxLines: number,
): { out: string[]; skipped: number } {
  const out: string[] = []
  const skippedRef = { value: 0 }
  const state = newGitLogState()
  const pushLine = pushBounded(out, maxLines, skippedRef)

  for (const raw of lines) {
    processLine(raw, state, pushLine)
  }

  return { out, skipped: skippedRef.value }
}

export function gitLog(text: string, maxLines = GIT_LOG_MAX_LINES): string {
  if (!text) return ''

  const input = String(text)
  const { out, skipped } = accumulateGitLog(input.split('\n'), maxLines)

  return formatOutput(out, skipped, input)
}

;(gitLog as RtkFilter).filterName = 'git-log'