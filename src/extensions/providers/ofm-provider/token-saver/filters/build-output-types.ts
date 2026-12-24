/**
 * build-output types, constants, and accumulator helpers.
 *
 * Extracted from buildOutput.ts to satisfy quality gate (max-lines: 300).
 */

// Cargo/rustc error continuation: " --> file:line", "  |", "N | code", "  = note: ..."
export const RE_CARGO_ERR_CONT = /^\s*(-->|\||\d+\s*\||=)/
export const DEPRECATION_KEEP = 3
export const WARNING_KEEP = 5

export type LineType =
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

export type BuildAccumulator = {
  errors: string[]
  warnings: string[]
  deprecations: string[]
  summary: string | null
  inCargoError: boolean
  compilingCount: number
  downloadingCount: number
}

export function newAccumulator(): BuildAccumulator {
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

export function recordError(line: string, acc: BuildAccumulator): void {
  acc.errors.push(line)
}

export function recordWarning(line: string, acc: BuildAccumulator): void {
  acc.warnings.push(line)
}

export function recordDeprecation(line: string, acc: BuildAccumulator): void {
  acc.deprecations.push(line)
}

export function recordCompiling(acc: BuildAccumulator): void {
  acc.compilingCount += 1
}

export function recordDownloading(acc: BuildAccumulator): void {
  acc.downloadingCount += 1
}

export function recordSummary(line: string, acc: BuildAccumulator): void {
  acc.summary = acc.summary !== '' && acc.summary !== null ? `${acc.summary}\n${line}` : line
}

export function startCargoError(line: string, acc: BuildAccumulator): void {
  acc.errors.push(line)
  acc.inCargoError = true
}

export function startCargoWarning(line: string, acc: BuildAccumulator): void {
  acc.warnings.push(line)
  acc.inCargoError = true
}
