/**
 * Compact `git status`, in both of its dialects.
 *
 * Ported verbatim from `src/token-saver/rtk/filters/gitStatus.js`. Porcelain
 * output (`--porcelain`, and what most agent tools run) is two status columns
 * plus a path, one line per file; long-form output is prose with
 * `modified:   path` sections. A model only needs the branch, the counts, and
 * enough of the path list to recognise its own work — not a hundred lines of
 * per-file ceremony. Both dialects are parsed here because the wire gives no
 * hint which one a tool used, and a porcelain-only parser silently reports
 * "clean" for long-form input (which is how a model concludes there is nothing
 * to commit while edits sit unstaged).
 *
 * @module pi-extension/token-saver/filters/gitStatus.js
 */

import { STATUS_MAX_FILES, STATUS_MAX_UNTRACKED } from '../constants.js'
import type { RtkFilter } from '../applyFilter.js'

const PORCELAIN_MIN_LENGTH = 3;
const PORCELAIN_PATH_OFFSET = 3;

interface GitStatusState {
  branch: string
  stagedFiles: string[]
  modifiedFiles: string[]
  untrackedFiles: string[]
  staged: number
  modified: number
  untracked: number
  conflicts: number
}

function initState(): GitStatusState {
  return {
    branch: '',
    stagedFiles: [],
    modifiedFiles: [],
    untrackedFiles: [],
    staged: 0,
    modified: 0,
    untracked: 0,
    conflicts: 0,
  }
}

/** Column 1 (the index): a staged marker, or a conflict. */
function handleIndexColumn(x: string, file: string, state: GitStatusState): void {
  if ('MADRC'.includes(x)) {
    state.staged++
    state.stagedFiles.push(file)
  } else if (x === 'U') {
    state.conflicts++
  }
}

/** Column 2 (the worktree): modified or deleted but not staged. */
function handleWorktreeColumn(y: string, file: string, state: GitStatusState): void {
  if (y === 'M' || y === 'D') {
    state.modified++
    state.modifiedFiles.push(file)
  }
}

function parsePorcelainLine(raw: string, state: GitStatusState): boolean {
  if (raw.length < PORCELAIN_MIN_LENGTH || !/^[ MADRCU?!][ MADRCU?!] /.test(raw)) {
    return false
  }

  const file = raw.slice(PORCELAIN_PATH_OFFSET)

  if (raw.slice(0, 2) === '??') {
    state.untracked++
    state.untrackedFiles.push(file)
    return true
  }

  const idxCol = raw[0]
  const wtCol = raw[1]
  if (idxCol !== undefined) handleIndexColumn(idxCol, file, state)
  if (wtCol !== undefined) handleWorktreeColumn(wtCol, file, state)
  return true
}

function parseLongFormLine(raw: string, state: GitStatusState): boolean {
  const longMatch = raw.match(/^\s*(modified|new file|deleted|renamed|both modified):\s+(.+)$/)
  if (!longMatch) return false

  const kind = longMatch[1]
  const path = longMatch[2]?.trim()
  if (kind === 'both modified') {
    state.conflicts++
  } else if ((kind === 'modified' || kind === 'deleted') && path !== undefined) {
    state.modified++
    state.modifiedFiles.push(path)
  } else if ((kind === 'new file' || kind === 'renamed') && path !== undefined) {
    state.staged++
    state.stagedFiles.push(path)
  }
  return true
}

function parseBranchLine(raw: string, state: GitStatusState): boolean {
  // Long-form branch detection
  const longBranch = raw.match(/^On branch (\S+)/)
  if (longBranch) {
    const branch = longBranch[1]
    if (branch !== undefined) state.branch = branch
    return true
  }

  // Porcelain branch header: "## main...origin/main"
  if (raw.startsWith('##')) {
    state.branch = raw.replace(/^##\s*/, '')
    return true
  }

  return false
}

function formatFileList(files: string[], maxFiles: number, _prefix: string, label: string, count: number): string {
  let out = `${label}: ${count} files\n`
  for (const f of files.slice(0, maxFiles)) out += `   ${f}\n`
  if (files.length > maxFiles) {
    out += `   ... +${files.length - maxFiles} more\n`
  }
  return out
}

/** The non-empty sections, in display order. */
function formatSections(state: GitStatusState): string {
  let out = ''
  if (state.staged > 0) {
    out += formatFileList(state.stagedFiles, STATUS_MAX_FILES, '   ', '+ Staged', state.staged)
  }

  if (state.modified > 0) {
    out += formatFileList(state.modifiedFiles, STATUS_MAX_FILES, '   ', '~ Modified', state.modified)
  }

  if (state.untracked > 0) {
    out += formatFileList(state.untrackedFiles, STATUS_MAX_UNTRACKED, '   ', '? Untracked', state.untracked)
  }

  if (state.conflicts > 0) {
    out += `conflicts: ${state.conflicts} files\n`
  }

  return out
}

/** True when nothing at all was found. */
function isCleanState(state: GitStatusState): boolean {
  return state.staged === 0 && state.modified === 0 && state.untracked === 0 && state.conflicts === 0
}

function formatOutput(state: GitStatusState): string {
  let out = state.branch ? `* ${state.branch}\n` : ''
  out += formatSections(state)

  // An empty status is a fact the model must be told explicitly: silence reads
  // as "the command failed", and the model then runs status again.
  if (isCleanState(state)) {
    out += 'clean — nothing to commit\n'
  }

  return out.replace(/\n+$/, '')
}

function isEmptyInput(input: string): boolean {
  const lines = input.split('\n')
  return lines.length === 0 || (lines.length === 1 && lines[0] !== undefined && !lines[0].trim())
}

function parseLines(lines: string[], state: GitStatusState): void {
  for (const raw of lines) {
    if (!raw.trim()) continue

    if (parseBranchLine(raw, state)) continue
    if (parsePorcelainLine(raw, state)) continue
    if (parseLongFormLine(raw, state)) continue
  }
}

export function gitStatus(input: string): string {
  if (isEmptyInput(input)) {
    return 'Clean working tree'
  }

  const state = initState()
  parseLines(input.split('\n'), state)
  return formatOutput(state)
}

;(gitStatus as RtkFilter).filterName = 'git-status'