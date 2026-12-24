/**
 * Compact `ls -la` output.
 *
 * Ported verbatim from `src/token-saver/rtk/filters/ls.js`. A long listing is
 * columns the model does not use — permissions, links, owner, group, a date
 * whose exact value is noise — repeated per entry. What a model needs is the
 * names, which are directories, and roughly how big the files are. The
 * extension histogram at the end doubles as a cheap "what kind of project is
 * this" signal that survives even when the entries themselves are capped.
 *
 * @module pi-extension/token-saver/filters/ls.js
 */

import { LS_EXT_SUMMARY_TOP, LS_NOISE_DIRS } from '../constants.js'
import type { RtkFilter } from '../applyFilter.js'

// Rust LS_DATE_RE: month + day + (year|HH:MM)
const LS_DATE_RE = /\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+(\d{4}|\d{2}:\d{2})\s+/

const BYTES_PER_MIB = 1_048_576;
const BYTES_PER_KIB = 1024;
const MIN_BEFORE_PARTS = 4;

function humanSize(bytes: number): string {
  if (bytes >= BYTES_PER_MIB) return `${(bytes / BYTES_PER_MIB).toFixed(1)}M`
  if (bytes >= BYTES_PER_KIB) return `${(bytes / BYTES_PER_KIB).toFixed(1)}K`
  return `${bytes}B`
}

/** One parsed `ls -l` row, or null when the line is not a listing entry. */
interface LsRow {
  fileType: string
  size: number
  name: string
}

/**
 * Parse one `ls -l` row by anchoring on the date column.
 *
 * Anchoring on the date rather than splitting from the left is what makes this
 * survive filenames with spaces and `ls` variants that add columns: everything
 * after the date is the name, and the size is the rightmost bare number before
 * it. Returns null for rows that are not listing entries (headers, blanks,
 * "total N" is filtered by the caller).
 */
function parseLsLine(line: string): LsRow | null {
  const m = LS_DATE_RE.exec(line)
  if (m === null) return null
  const name = line.slice(m.index + m[0].length)
  const beforeDate = line.slice(0, m.index)
  const beforeParts = beforeDate.split(/\s+/).filter(Boolean)
  if (beforeParts.length < MIN_BEFORE_PARTS) return null

  const perms = beforeParts[0]
  const fileType = perms !== undefined ? perms.charAt(0) : ''

  // size = rightmost parseable number before the date
  let size = 0
  for (let i = beforeParts.length - 1; i >= 0; i--) {
    const n = Number(beforeParts[i])
    if (Number.isInteger(n) && String(n) === beforeParts[i]) { size = n; break }
  }
  return { fileType, size, name }
}

type LsCollect = {
  dirs: string[]
  files: Array<[string, string]>
  byExt: Map<string, number>
}

function newLsCollect(): LsCollect {
  return { dirs: [], files: [], byExt: new Map() }
}

function shouldSkipLine(line: string): boolean {
  return line.startsWith('total ') || line.length === 0
}

function shouldSkipName(name: string): boolean {
  return name === '.' || name === '..' || LS_NOISE_DIRS.includes(name)
}

function collectRow(parsed: LsRow, acc: LsCollect): void {
  if (shouldSkipName(parsed.name)) return

  if (parsed.fileType === 'd') {
    acc.dirs.push(parsed.name)
    return
  }

  if (parsed.fileType !== '-' && parsed.fileType !== 'l') return

  const dot = parsed.name.lastIndexOf('.')
  const ext = dot > 0 ? parsed.name.slice(dot) : 'no ext'
  acc.byExt.set(ext, (acc.byExt.get(ext) ?? 0) + 1)
  acc.files.push([parsed.name, humanSize(parsed.size)])
}

function buildLsBody(acc: LsCollect): string {
  let out = ''
  for (const d of acc.dirs) out += `${d}/\n`
  for (const [name, size] of acc.files) out += `${name}  ${size}\n`
  return out
}

function buildLsSummary(acc: LsCollect): string {
  let summary = `\nSummary: ${acc.files.length} files, ${acc.dirs.length} dirs`
  if (acc.byExt.size === 0) return summary

  const ext = Array.from(acc.byExt.entries()).sort((a, b) => b[1] - a[1])
  const parts = ext.slice(0, LS_EXT_SUMMARY_TOP).map(([e, c]) => `${c} ${e}`)
  summary += ` (${parts.join(', ')}`
  if (ext.length > LS_EXT_SUMMARY_TOP) {
    summary += `, +${ext.length - LS_EXT_SUMMARY_TOP} more`
  }
  summary += ')'
  return summary
}

export function ls(input: string): string {
  const acc = newLsCollect()

  for (const line of input.split('\n')) {
    if (shouldSkipLine(line)) continue
    const parsed = parseLsLine(line)
    if (parsed === null) continue
    collectRow(parsed, acc)
  }

  // Nothing recognisable: not an `ls -l` listing, so pass it through rather
  // than answer with an empty or misleading compaction.
  if (acc.dirs.length === 0 && acc.files.length === 0) return input

  return buildLsBody(acc) + buildLsSummary(acc)
}

;(ls as RtkFilter).filterName = 'ls'
