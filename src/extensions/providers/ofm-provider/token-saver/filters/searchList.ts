/**
 * Compact Cursor's Glob result list.
 *
 * Ported verbatim from `src/token-saver/rtk/filters/searchList.js`. Shape: a
 * "Result of search in '...' (total N files):" header followed by "- path"
 * lines. The total in the header is kept even when the body is capped, so the
 * model still learns how many matches exist and can narrow the glob instead of
 * trusting an incomplete list. Grouping by parent directory mirrors the find
 * compactor, because the same reasoning applies: the repetition is the cost, the
 * tree shape is the information.
 *
 * @module pi-extension/token-saver/filters/searchList.js
 */

import { SEARCH_LIST_PER_DIR_MAX, SEARCH_LIST_TOTAL_DIR_MAX } from '../constants.js'
import type { RtkFilter } from '../applyFilter.js'

const HEADER_RE = /^Result of search in '[^']*' \(total (\d+) files?\):/

function extractPaths(lines: string[]): string[] {
  const paths: string[] = []
  for (const raw of lines) {
    const t = raw.trim()
    if (!t.startsWith('- ')) continue
    paths.push(t.slice(2))
  }
  return paths
}

function groupByDir(paths: string[]): Map<string, string[]> {
  const byDir = new Map<string, string[]>()
  for (const p of paths) {
    const slash = p.lastIndexOf('/')
    const dir = slash === -1 ? '.' : (p.slice(0, slash) !== '' ? p.slice(0, slash) : '/')
    const name = slash === -1 ? p : p.slice(slash + 1)
    if (!byDir.has(dir)) byDir.set(dir, [])
    byDir.get(dir)?.push(name)
  }
  return byDir
}

function renderDirEntry(dir: string, names: string[]): string {
  let out = `${dir}/ (${names.length}):\n`
  for (const n of names.slice(0, SEARCH_LIST_PER_DIR_MAX)) out += `  ${n}\n`
  if (names.length > SEARCH_LIST_PER_DIR_MAX) {
    out += `  +${names.length - SEARCH_LIST_PER_DIR_MAX}\n`
  }
  return out + '\n'
}

function renderRemainingDirs(total: number, shown: number): string {
  return total > shown ? `+${total - shown} more dirs\n` : ''
}

function parseHeaderAndPaths(lines: string[]): { header: string; paths: string[] } {
  const header = lines[0] ?? ''
  const paths = extractPaths(lines.slice(1))
  return { header, paths }
}

export function searchList(input: string): string {
  const lines = input.split('\n')
  if (lines.length === 0) return input

  const { header, paths } = parseHeaderAndPaths(lines)
  if (paths.length === 0) return input

  return buildSearchResult(lines, header, paths)
}

function buildSearchResult(_lines: string[], header: string, paths: string[]): string {
  const byDir = groupByDir(paths)
  const dirs = Array.from(byDir.keys()).sort()
  let out = `${header}\n${paths.length} files in ${dirs.length} dirs:\n\n`

  const shownDirs = dirs.slice(0, SEARCH_LIST_TOTAL_DIR_MAX)
  for (const dir of shownDirs) {
    out += renderDirEntry(dir, byDir.get(dir) ?? [])
  }
  out += renderRemainingDirs(dirs.length, shownDirs.length)

  return out.replace(/\n+$/, '')
}

;(searchList as RtkFilter).filterName = 'search-list'

/** Exposed for autodetect. */
export const SEARCH_LIST_HEADER_RE = HEADER_RE
