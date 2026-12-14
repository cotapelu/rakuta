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

/** Process a line while inside a commit block (excluding subject detection). */
function processCommitLine(
  stripped: string,
  pushLine: (l: string) => void
): boolean {
  // Author / Date — keep as-is
  if (/^(Author|Date):/i.test(stripped)) {
    pushLine(stripped)
    return true
  }
  // blank — skip
  if (stripped === '') return true
  // stat summary: "N file(s) changed, N insertions(+), N deletions(-)"
  if (/^\d+ file\w* changed/.test(stripped)) {
    pushLine('  ' + stripped)
    return true
  }
  // embedded diff header — one-line marker
  if (stripped.startsWith('diff --git ')) {
    pushLine('  ... diff body omitted')
    return true
  }
  // everything else in commit body — drop
  return false
}

/** Process a line in --oneline or --graph mode (not inside a commit block). */
function processOnelineOrGraphLine(
  stripped: string,
  pushLine: (l: string) => void
): boolean {
  // Graph decoration + sha + subject: "*|/\ <sha7> <subject>"
  const graphMatch = stripped.match(/^[*|/\\ ]+([0-9a-f]{7,40}\s+.+)/i)
  if (graphMatch) {
    pushLine(graphMatch[1])
    return true
  }

  // Plain oneline: "<sha7> <subject>"
  if (/^[0-9a-f]{7,40}\s+/.test(stripped)) {
    pushLine(stripped)
    return true
  }

  // Pure graph decoration (no sha) — drop
  if (/^[*|/\\ ]+$/i.test(stripped) && /[*|/\\]/.test(stripped)) {
    return true
  }

  return false
}

/** Format the final output, applying skipped count and safety guards. */
function formatOutput(out: string[], skipped: number, input: string): string {
  if (skipped > 0) out.push(`... (${skipped} more lines)`)

  const result = out.join('\n')

  // A filter must never make the request bigger or blank it out; both are
  // worse than the original, so the original wins.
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
  raw: string,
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

/** Fold every input line into the output: headers, commit bodies, prose. */
function accumulateGitLog(
  lines: string[],
  maxLines: number,
): { out: string[]; skipped: number } {
  const out: string[] = []
  let skipped = 0
  const state = newGitLogState()

  const pushLine = (l: string): void => {
    if (out.length < maxLines) {
      out.push(l)
    } else {
      skipped++
    }
  }

  for (const raw of lines) {
    const line = raw.trimEnd()
    const strippedNoTrim = stripGraphDecoration(line)
    const stripped = strippedNoTrim.trim()

    if (isCommitHeader(stripped, raw)) {
      handleCommitHeader(stripped, raw, state, pushLine)
      continue
    }

    if (state.inCommit) {
      handleInCommitLine(stripped, strippedNoTrim, state, pushLine)
      continue
    }

    handleNonCommitLine(stripped, pushLine)
  }

  return { out, skipped }
}

export function gitLog(text: string, maxLines = GIT_LOG_MAX_LINES): string {
  if (!text) return ''

  const input = String(text)
  const { out, skipped } = accumulateGitLog(input.split('\n'), maxLines)

  return formatOutput(out, skipped, input)
}

;(gitLog as RtkFilter).filterName = 'git-log'