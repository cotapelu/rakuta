/**
 * Compact a unified diff for model consumption.
 *
 * Ported verbatim from `src/token-saver/rtk/filters/gitDiff.js`. A diff is the
 * one tool output whose *shape* is as informative as its content: which files
 * changed, how much each hunk moved, and what the changed lines say. The
 * line-by-line body of every hunk is what costs tokens, so this filter keeps
 * file names, hunk headers and a bounded window of each hunk, and replaces the
 * rest with an explicit count. The count matters — a model that cannot tell a
 * diff was truncated will reason as if it saw the whole change.
 *
 * @module pi-extension/token-saver/filters/gitDiff.js
 */

import { GIT_DIFF_HUNK_MAX_LINES } from '../constants.js'
import type { RtkFilter } from '../applyFilter.js'

const DEFAULT_GIT_DIFF_MAX_LINES = 500;

/**
 * @param diff - raw `git diff` output
 * @param maxLines - cap on output lines; the trailing marker is appended when
 *   the cap is hit, so the caller can tell a complete compaction from a
 *   truncated one.
 */
type DiffState = {
  currentFile: string
  added: number
  removed: number
  inHunk: boolean
  hunkShown: number
  hunkSkipped: number
  wasTruncated: boolean
}

function newDiffState(): DiffState {
  return {
    currentFile: '',
    added: 0,
    removed: 0,
    inHunk: false,
    hunkShown: 0,
    hunkSkipped: 0,
    wasTruncated: false,
  }
}

function flushHunk(result: string[], state: DiffState): void {
  if (state.hunkSkipped <= 0) return
  result.push(`  ... (${state.hunkSkipped} lines truncated)`)
  state.wasTruncated = true
  state.hunkSkipped = 0
}

function closeFile(result: string[], state: DiffState): void {
  if (state.currentFile === '') return
  if (state.added > 0 || state.removed > 0) {
    result.push(`  +${state.added} -${state.removed}`)
  }
}

function fileHeader(line: string, state: DiffState, result: string[]): void {
  flushHunk(result, state)
  closeFile(result, state)
  const parts = line.split(' b/')
  state.currentFile = parts.length > 1 ? parts.slice(1).join(' b/') : 'unknown'
  result.push(`\n${state.currentFile}`)
  state.added = 0
  state.removed = 0
  state.inHunk = false
  state.hunkShown = 0
}

function hunkHeader(line: string, state: DiffState, result: string[]): void {
  flushHunk(result, state)
  state.inHunk = true
  state.hunkShown = 0
  result.push(`  ${line}`)
}

function handleAddedLine(
  line: string,
  state: DiffState,
  result: string[],
  maxHunkLines: number,
): void {
  state.added += 1
  if (state.hunkShown < maxHunkLines) {
    result.push(`  ${line}`)
    state.hunkShown += 1
  } else {
    state.hunkSkipped += 1
  }
}

function handleRemovedLine(
  line: string,
  state: DiffState,
  result: string[],
  maxHunkLines: number,
): void {
  state.removed += 1
  if (state.hunkShown < maxHunkLines) {
    result.push(`  ${line}`)
    state.hunkShown += 1
  } else {
    state.hunkSkipped += 1
  }
}

function handleContextLine(
  line: string,
  state: DiffState,
  result: string[],
  maxHunkLines: number,
): void {
  if (state.hunkShown >= maxHunkLines || line.startsWith('\\')) return
  if (state.hunkShown > 0) {
    result.push(`  ${line}`)
    state.hunkShown += 1
  }
}

/** One line inside a hunk: added, removed, or context. */
function handleHunkLine(
  line: string,
  state: DiffState,
  result: string[],
  maxHunkLines: number,
): void {
  if (line.startsWith('+') && !line.startsWith('+++')) {
    handleAddedLine(line, state, result, maxHunkLines)
    return
  }
  if (line.startsWith('-') && !line.startsWith('---')) {
    handleRemovedLine(line, state, result, maxHunkLines)
    return
  }
  handleContextLine(line, state, result, maxHunkLines)
}

function processDiffLine(
  line: string,
  state: DiffState,
  result: string[],
  maxHunkLines: number,
): { stop: boolean } | null {
  if (line.startsWith('diff --git')) {
    fileHeader(line, state, result)
    return null
  }
  if (line.startsWith('@@')) {
    hunkHeader(line, state, result)
    return null
  }
  if (state.inHunk) {
    handleHunkLine(line, state, result, maxHunkLines)
  }
  return null
}

function truncateCapReached(result: string[], state: DiffState): void {
  result.push('\n... (more changes truncated)')
  state.wasTruncated = true
}

function finalizeDiff(result: string[], state: DiffState): void {
  flushHunk(result, state)
  closeFile(result, state)
  if (state.wasTruncated) {
    result.push('[full diff: rtk git diff --no-compact]')
  }
}

export function gitDiff(diff: string, maxLines = DEFAULT_GIT_DIFF_MAX_LINES): string {
  const result: string[] = []
  const state = newDiffState()
  const maxHunkLines = GIT_DIFF_HUNK_MAX_LINES
  const lines = diff.split('\n')

  for (const line of lines) {
    const stop = processDiffLine(line, state, result, maxHunkLines)
    if (stop !== null && stop.stop) break
    if (result.length >= maxLines) {
      truncateCapReached(result, state)
      break
    }
  }

  finalizeDiff(result, state)
  return result.join('\n')
}

;(gitDiff as RtkFilter).filterName = 'git-diff'

;(gitDiff as RtkFilter).filterName = 'git-diff'
