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

export function buildOutput(input: string): string {
  const lines = input.split('\n')
  if (lines.length === 0) return input

  const errors: string[] = []
  const warnings: string[] = []
  const deprecations: string[] = []
  let summary: string | null = null
  let compilingCount = 0
  let downloadingCount = 0
  let inCargoError = false

  for (const line of lines) {
    const trimmed = line.trim()

    // Continuation of cargo error block: keep verbatim while in block
    if (inCargoError) {
      if (!trimmed) { inCargoError = false; continue }
      if (isCargoContinuation(line)) { errors.push(line); continue }
      inCargoError = false
    }

    if (!trimmed) continue

    const lineType = classifyLine(trimmed)
    switch (lineType) {
      case 'error':
        errors.push(line)
        break
      case 'warning':
        warnings.push(line)
        break
      case 'deprecation':
        deprecations.push(line)
        break
      case 'compiling':
        compilingCount++
        break
      case 'downloading':
        downloadingCount++
        break
      case 'summary':
        summary = summary ? `${summary}\n${line}` : line
        break
      case 'cargo-error-start':
        errors.push(line)
        inCargoError = true
        break
      case 'cargo-warning-start':
        warnings.push(line)
        inCargoError = true
        break
      case 'cargo-continuation':
        // This is handled in the inCargoError block above
        break
      case 'skip':
        break
      default:
        break
    }
  }

  return formatOutput(errors, warnings, deprecations, summary, compilingCount, downloadingCount, input)
}

function classifyLine(trimmed: string): LineType {
  if (isNpmOrYarnError(trimmed)) return 'error'
  if (isDeprecation(trimmed)) return 'deprecation'
  if (isNpmOrYarnWarning(trimmed)) return 'warning'
  if (isCargoErrorStart(trimmed)) return 'cargo-error-start'
  if (isCargoWarningStart(trimmed)) return 'cargo-warning-start'
  if (isErrorLine(trimmed)) return 'error'
  if (isWarningLine(trimmed)) return 'warning'
  if (isErrorPrefix(trimmed)) return 'error'
  if (isBuildFailed(trimmed)) return 'error'
  if (isWarningPrefix(trimmed)) return 'warning'
  if (isCompiling(trimmed)) return 'compiling'
  if (isDownloading(trimmed)) return 'downloading'
  if (isSummaryLine(trimmed)) return 'summary'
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