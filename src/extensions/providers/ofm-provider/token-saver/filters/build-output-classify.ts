/**
 * build-output line classifiers.
 *
 * Extracted from buildOutput.ts to satisfy quality gate (max-lines: 300).
 */

import type { LineType } from './build-output-types.ts'

export const RE_CARGO_ERR_CONT = /^\s*(-->|\||\d+\s*\||=)/

export type LineClassifier = { test: (t: string) => boolean; type: LineType }

export function isNpmOrYarnError(trimmed: string): boolean {
  return /^npm (ERR!|error)/i.test(trimmed) || /^yarn error/i.test(trimmed)
}

export function isDeprecation(trimmed: string): boolean {
  return /^npm warn deprecated/i.test(trimmed)
}

export function isNpmOrYarnWarning(trimmed: string): boolean {
  return /^npm warn/i.test(trimmed) || /^yarn warn/i.test(trimmed)
}

export function isCargoErrorStart(trimmed: string): boolean {
  return /^error(\[|:)/i.test(trimmed) || trimmed.startsWith('error -->')
}

export function isCargoWarningStart(trimmed: string): boolean {
  return /^warning(\[|:)/i.test(trimmed) || trimmed.startsWith('warning -->')
}

export function isErrorLine(trimmed: string): boolean {
  return /^error(\[|:)/i.test(trimmed) || trimmed.startsWith('error -->')
}

export function isWarningLine(trimmed: string): boolean {
  return /^warning(\[|:)/i.test(trimmed) || trimmed.startsWith('warning -->')
}

export function isErrorPrefix(trimmed: string): boolean {
  return /^ERROR:/i.test(trimmed)
}

export function isBuildFailed(trimmed: string): boolean {
  return /^\[ERROR\]/i.test(trimmed) || /^BUILD FAILED/i.test(trimmed)
}

export function isWarningPrefix(trimmed: string): boolean {
  return /^\[WARNING\]/i.test(trimmed)
}

export function isCompiling(trimmed: string): boolean {
  return /^\s*Compiling\s+\S+/i.test(trimmed)
}

export function isDownloading(trimmed: string): boolean {
  return /^\s*Downloading\s+\S+/i.test(trimmed) || /^Fetching\s+/i.test(trimmed)
}

export function isCargoContinuation(line: string): boolean {
  return RE_CARGO_ERR_CONT.test(line)
}

export function isSummaryLine(trimmed: string): boolean {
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

export const LINE_CLASSIFIERS: LineClassifier[] = [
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

export function classifyLine(trimmed: string): LineType {
  for (const { test, type } of LINE_CLASSIFIERS) {
    if (test(trimmed)) return type
  }
  return 'unknown'
}
