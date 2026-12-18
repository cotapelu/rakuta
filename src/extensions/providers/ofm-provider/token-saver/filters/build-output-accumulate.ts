/**
 * build-output line accumulation logic.
 *
 * Extracted from buildOutput.ts to satisfy quality gate (max-lines: 300).
 */

import { type BuildAccumulator, recordCompiling, recordDeprecation, recordDownloading, recordError, recordSummary, recordWarning, startCargoError, startCargoWarning } from './build-output-types.ts'
import { classifyLine } from './build-output-classify.ts'

export function handleLineType(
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

/**
 * A rustc error block's continuation lines, consumed while the block is open.
 * @returns 'consumed' when the line belongs to the open block, 'ended' when
 * the block closed before this line (which still needs classifying).
 */
export function consumeCargoBlock(
  line: string,
  trimmed: string,
  acc: BuildAccumulator,
): 'consumed' | 'ended' {
  if (!trimmed) return 'ended'
  if (isCargoContinuation(line)) {
    acc.errors.push(line)
    return 'consumed'
  }
  return 'ended'
}

function isCargoContinuation(line: string): boolean {
  return /^\s*(-->|\||\d+\s*\||=)/.test(line)
}

/** Fold every line into the accumulator: cargo blocks, then classification. */
export function accumulateLines(lines: string[], acc: BuildAccumulator): void {
  let inCargoError = false

  for (const line of lines) {
    const trimmed = line.trim()

    if (inCargoError && consumeCargoBlock(line, trimmed, acc) === 'consumed') continue
    inCargoError = false

    if (!trimmed) continue

    const lineType = classifyLine(trimmed)
    handleLineType(lineType, trimmed, acc)

    if (lineType === 'cargo-error-start' || lineType === 'cargo-warning-start') {
      inCargoError = true
    }
  }
}
