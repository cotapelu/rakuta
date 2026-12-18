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
 * Split from the original 307-line file into focused modules:
 *   build-output-types.ts   - Types, constants, accumulator helpers
 *   build-output-classify.ts - Line classification functions
 *   build-output-accumulate.ts - Line accumulation logic
 *   build-output-format.ts   - Output formatting helpers
 */

import type { RtkFilter } from '../applyFilter.js'
import { newAccumulator } from './build-output-types.ts'
import { accumulateLines } from './build-output-accumulate.ts'
import { formatOutput } from './build-output-format.ts'

export function buildOutput(input: string): string {
  const lines = input.split('\n')
  if (lines.length === 0) return input

  const acc = newAccumulator()
  accumulateLines(lines, acc)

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

;(buildOutput as RtkFilter).filterName = 'build-output'
