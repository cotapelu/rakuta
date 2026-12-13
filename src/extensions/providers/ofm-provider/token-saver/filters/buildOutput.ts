/**
 * Compact build-tool output (npm, yarn, cargo, rustc, maven, gradle).
 *
 * Ported verbatim from `src/token-saver/rtk/filters/buildOutput.js`. Build logs
 * are mostly progress: "Compiling X" once per crate, "Downloading X" once per
 * package, deprecation spam. The parts a model can act on are the errors (with
 * rustc's continuation lines, which carry the file, the span and the note), a
 * bounded number of warnings, and the final summary. Everything else is
 * replaced by counts, so the model still learns that work happened without
 * paying for each line of it.
 *
 * @module pi-extension/token-saver/filters/buildOutput.js
 */

import type { RtkFilter } from '../applyFilter.js'

// Cargo/rustc error continuation: " --> file:line", "  |", "N | code", "  = note: ..."
const RE_CARGO_ERR_CONT = /^\s*(-->|\||\d+\s*\||=)/
const DEPRECATION_KEEP = 3
const WARNING_KEEP = 5

type LineType =
  | 'error'
  | 'warning'
  | 'deprecation'
  | 'compiling'
  | 'downloading'
  | 'summary'
  | 'cargo-error-start'
  | 'cargo-warning-start'
  | 'cargo-continuation'
  | 'skip'
  | 'unknown'

type BuildAccumulator = {
  errors: string[]
  warnings: string[]
  deprecations: string[]
  summary: string | null
  inCargoError: boolean
  compilingCount: number
  downloadingCount: number
}

function newAccumulator(): BuildAccumulator {
  return {
    errors: [],
    warnings: [],
    deprecations: [],
    summary: null,
    inCargoError: false,
    compilingCount: 0,
    downloadingCount: 0,
  }
}

function recordError(line: string, acc: BuildAccumulator): void {
  acc.errors.push(line)
}

function recordWarning(line: string, acc: BuildAccumulator): void {
  acc.warnings.push(line)
}

function recordDeprecation(line: string, acc: BuildAccumulator): void {
  acc.deprecations.push(line)
}

function recordCompiling(acc: BuildAccumulator): void {
  acc.compilingCount += 1
}

function recordDownloading(acc: BuildAccumulator): void {
  acc.downloadingCount += 1
}

function recordSummary(line: string, acc: BuildAccumulator): void {
  acc.summary = acc.summary ? `${acc.summary}\n${line}` : line
}

function startCargoError(line: string, acc: BuildAccumulator): void {
  acc.errors.push(line)
  acc.inCargoError = true
}

function startCargoWarning(line: string, acc: BuildAccumulator): void {
  acc.warnings.push(line)
  acc.inCargoError = true
}

function handleLineType(
  lineType: string,
  line: string,
  acc: BuildAccumulator,
): void {
  const handlers: Record<string, (line: string, acc: BuildAccumulator) => void> = {
    error: recordError,
    warning: recordWarning,
    deprecation: recordDeprecation,
    compiling: (_line, a) => recordCompiling(a),
    downloading: (_line, a) => recordDownloading(a),
    summary: recordSummary,
    'cargo-error-start': startCargoError,
    'cargo-warning-start': startCargoWarning,
    'cargo-continuation': () => {},
  }
  const handler = handlers[lineType]
  if (handler) handler(line, acc)
}

export function buildOutput(input: string): string {
  const lines = input.split('\n')
  if (lines.length === 0) return input

  const acc = newAccumulator()
  let inCargoError = false

  for (const line of lines) {
    const trimmed = line.trim()

    if (inCargoError) {
      if (!trimmed) { inCargoError = false; continue }
      if (isCargoContinuation(line)) { acc.errors.push(line); continue }
      inCargoError = false
    }

    if (!trimmed) continue

    const lineType = classifyLine(trimmed)
    handleLineType(lineType, trimmed, acc)

    if (lineType === 'cargo-error-start' || lineType === 'cargo-warning-start') {
      inCargoError = true
    }
  }

  return formatOutput(
    acc.errors,
    acc.warnings,
    acc.deprecations,
    acc.summary,
    acc.compilingCount,
    acc.downloadingCount,
    input,
  )
}

type LineClassifier = { test: (t: string) => boolean; type: LineType }

const LINE_CLASSIFIERS: LineClassifier[] = [
  { test: isNpmOrYarnError, type: 'error' },
  { test: isDeprecation, type: 'deprecation' },
  { test: isNpmOrYarnWarning, type: 'warning' },
  { test: isCargoErrorStart, type: 'cargo-error-start' },
  { test: isCargoWarningStart, type: 'cargo-warning-start' },
  { test: isErrorLine, type: 'error' },
  { test: isWarningLine, type: 'warning' },
  { test: isErrorPrefix, type: 'error' },
  { test: isBuildFailed, type: 'error' },
  { test: isWarningPrefix, type: 'warning' },
  { test: isCompiling, type: 'compiling' },
  { test: isDownloading, type: 'downloading' },
  { test: isSummaryLine, type: 'summary' },
]

function classifyLine(trimmed: string): LineType {
  for (const { test, type } of LINE_CLASSIFIERS) {
    if (test(trimmed)) return type
  }
  return 'unknown'
}

function isNpmOrYarnError(trimmed: string): boolean {
  return /^npm (ERR!|error)/i.test(trimmed) || /^yarn error/i.test(trimmed)
}

function isDeprecation(trimmed: string): boolean {
  return /^npm warn deprecated/i.test(trimmed)
}

function isNpmOrYarnWarning(trimmed: string): boolean {
  return /^npm warn/i.test(trimmed) || /^yarn warn/i.test(trimmed)
}

function isCargoErrorStart(trimmed: string): boolean {
  return /^error(\[|:)/i.test(trimmed) || trimmed.startsWith('error -->')
}

function isCargoWarningStart(trimmed: string): boolean {
  return /^warning(\[|:)/i.test(trimmed) || trimmed.startsWith('warning -->')
}

function isErrorLine(trimmed: string): boolean {
  return /^error(\[|:)/i.test(trimmed) || trimmed.startsWith('error -->')
}

function isWarningLine(trimmed: string): boolean {
  return /^warning(\[|:)/i.test(trimmed) || trimmed.startsWith('warning -->')
}

function isErrorPrefix(trimmed: string): boolean {
  return /^ERROR:/i.test(trimmed)
}

function isBuildFailed(trimmed: string): boolean {
  return /^\[ERROR\]/i.test(trimmed) || /^BUILD FAILED/i.test(trimmed)
}

function isWarningPrefix(trimmed: string): boolean {
  return /^\[WARNING\]/i.test(trimmed)
}

function isCompiling(trimmed: string): boolean {
  return /^\s*Compiling\s+\S+/i.test(trimmed)
}

function isDownloading(trimmed: string): boolean {
  return /^\s*Downloading\s+\S+/i.test(trimmed) || /^Fetching\s+/i.test(trimmed)
}

function isCargoContinuation(line: string): boolean {
  return RE_CARGO_ERR_CONT.test(line)
}

function isSummaryLine(trimmed: string): boolean {
  return (
    /^(added|removed|changed|audited|installed)\s+\d+\s+package/i.test(trimmed) ||
    /^\s*Finished\s+/i.test(trimmed) ||
    /^BUILD SUCCESS/i.test(trimmed) ||
    /^\d+\s+(vulnerabilities|packages?|warnings?|errors?)/i.test(trimmed) ||
    /^Successfully (installed|built)/i.test(trimmed) ||
    /^To address .* issues/i.test(trimmed) ||
    /^Run `npm (audit|fund)`/i.test(trimmed) ||
    /packages are looking for funding/i.test(trimmed)
  )
}

function formatOutput(
  errors: string[],
  warnings: string[],
  deprecations: string[],
  summary: string | null,
  compilingCount: number,
  downloadingCount: number,
  input: string
): string {
  let out = ''

  // Keep first N deprecations verbatim (package name + reason), count the rest
  const keepDep = deprecations.slice(0, DEPRECATION_KEEP)
  for (const d of keepDep) out += `${d}\n`
  if (deprecations.length > DEPRECATION_KEEP) {
    out += `... +${deprecations.length - DEPRECATION_KEEP} more deprecated packages\n`
  }

  if (compilingCount > 0) {
    out += `Compiled ${compilingCount} packages\n`
  }
  if (downloadingCount > 0) {
    out += `Downloaded ${downloadingCount} packages\n`
  }

  for (const e of errors) out += `${e}\n`

  const keepWarnings = warnings.slice(0, WARNING_KEEP)
  for (const w of keepWarnings) out += `${w}\n`
  if (warnings.length > WARNING_KEEP) {
    out += `... +${warnings.length - WARNING_KEEP} more warnings\n`
  }

  if (summary) out += `${summary}\n`

  // If every line was progress noise there is nothing to say; the original is
  // more honest than an empty string (which would read as "the build printed
  // nothing").
  return out.replace(/\n+$/, '') || input
}

;(buildOutput as RtkFilter).filterName = 'build-output'