/**
 * build-output output formatting helpers.
 *
 * Extracted from buildOutput.ts to satisfy quality gate (max-lines: 300).
 */

import { DEPRECATION_KEEP, WARNING_KEEP } from './build-output-types.ts'

/** Deprecations: keep the first N verbatim (package name + reason), count the rest. */
export function appendDeprecations(out: string, deprecations: string[]): string {
  let o = out
  for (const d of deprecations.slice(0, DEPRECATION_KEEP)) o += `${d}\n`
  if (deprecations.length > DEPRECATION_KEEP) {
    o += `... +${deprecations.length - DEPRECATION_KEEP} more deprecated packages\n`
  }
  return o
}

/** The collapsed progress counts, when there was any progress. */
export function appendCounts(out: string, compilingCount: number, downloadingCount: number): string {
  let o = out
  if (compilingCount > 0) o += `Compiled ${compilingCount} packages\n`
  if (downloadingCount > 0) o += `Downloaded ${downloadingCount} packages\n`
  return o
}

/** Warnings: first N verbatim, rest counted. */
export function appendWarnings(out: string, warnings: string[]): string {
  let o = out
  for (const w of warnings.slice(0, WARNING_KEEP)) o += `${w}\n`
  if (warnings.length > WARNING_KEEP) {
    o += `... +${warnings.length - WARNING_KEEP} more warnings\n`
  }
  return o
}

export function formatOutput(
  errors: string[],
  warnings: string[],
  deprecations: string[],
  summary: string | null,
  compilingCount: number,
  downloadingCount: number,
  input: string
): string {
  let out = appendDeprecations('', deprecations)
  out = appendCounts(out, compilingCount, downloadingCount)
  for (const e of errors) out += `${e}\n`
  out = appendWarnings(out, warnings)
  if (summary !== null && summary !== '') out += `${summary}\n`

  // If every line was progress noise there is nothing to say; the original is
  // more honest than an empty string (which would read as "the build printed
  // nothing").
  const trimmed = out.replace(/\n+$/, '');
  return trimmed !== '' ? trimmed : input
}
