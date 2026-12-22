/**
 * Generic fallback compactor: collapse duplicate runs, cap the line count.
 *
 * Ported verbatim from `src/token-saver/rtk/filters/dedupLog.js`. This is what
 * runs when a blob matches no known tool shape. It assumes nothing about the
 * format — a log line repeated 500 times is 500 chances for the model to
 * misread it as progress, and one line plus "500 duplicate lines" carries the
 * same fact. A hard line cap keeps a runaway loop from filling the context.
 *
 * @module pi-extension/token-saver/filters/dedupLog.js
 */

import { DEDUP_LINE_MAX } from '../constants.js'
import type { RtkFilter } from '../applyFilter.js'

/**
 * The duplicate-run tracker: a run is only reported once a different line
 * (or the end) proves it is over, so the marker sits where the run was.
 */
type RunTracker = {
  isDuplicate(line: string): boolean
  onDuplicate(): void
  onLine(line: string): void
  reset(): void
  flush(): void
}

class RunTrackerImpl implements RunTracker {
  private prev: string | null = null
  private runCount = 0
  private out: string[]

  constructor(out: string[]) {
    this.out = out
  }

  isDuplicate(line: string): boolean {
    return line === this.prev
  }

  onDuplicate(): void {
    this.runCount += 1
  }

  onLine(line: string): void {
    this.out.push(line)
    this.prev = line
    this.runCount = 1
  }

  reset(): void {
    this.prev = null
    this.runCount = 0
  }

  flush(): void {
    if (this.prev !== null && this.runCount > 1) {
      this.out.push(`  ... (${this.runCount - 1} duplicate lines)`)
    }
  }
}

function createRunTracker(out: string[]): RunTracker {
  return new RunTrackerImpl(out)
}

function isBlank(line: string): boolean {
  return line.trim() === ''
}

export function dedupLog(input: string): string {
  const lines = input.split('\n')
  const out: string[] = []
  const run = createRunTracker(out)
  let blankStreak = 0

  for (const line of lines) {
    blankStreak = processDedupLine(line, out, blankStreak, run)
    if (out.length >= DEDUP_LINE_MAX) {
      return buildTruncatedResult(out)
    }
  }
  run.flush()
  return out.join('\n')
}

function processDedupLine(
  line: string,
  out: string[],
  blankStreak: number,
  run: RunTracker,
): number {
  if (isBlank(line)) {
    return handleBlankLine(line, out, blankStreak, run)
  }
  return handleNonBlankLine(line, out, run)
}

function handleBlankLine(
  line: string,
  out: string[],
  blankStreak: number,
  run: RunTracker,
): number {
  if (blankStreak < 1) out.push(line)
  blankStreak += 1
  run.flush()
  run.reset()
  return blankStreak
}

function handleNonBlankLine(
  line: string,
  _out: string[],
  run: RunTracker,
): number {
  if (run.isDuplicate(line)) {
    run.onDuplicate()
    return 0
  }
  run.flush()
  run.onLine(line)
  return 0
}

function buildTruncatedResult(out: string[]): string {
  out.push(`... (truncated at ${DEDUP_LINE_MAX} lines)`)
  return out.join('\n')
}

;(dedupLog as RtkFilter).filterName = 'dedup-log'
