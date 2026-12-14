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
function createRunTracker(out: string[]) {
  let prev: string | null = null
  let runCount = 0

  return {
    isDuplicate(line: string): boolean {
      return line === prev
    },
    onDuplicate(): void {
      runCount += 1
    },
    onLine(line: string): void {
      out.push(line)
      prev = line
      runCount = 1
    },
    reset(): void {
      prev = null
      runCount = 0
    },
    flush(): void {
      if (prev !== null && runCount > 1) {
        out.push(`  ... (${runCount - 1} duplicate lines)`)
      }
    },
  }
}

export function dedupLog(input: string): string {
  const lines = input.split('\n')
  const out: string[] = []
  const run = createRunTracker(out)
  let blankStreak = 0

  for (const line of lines) {
    if (line.trim() === '') {
      // Collapse a blank streak to one blank: paragraph structure survives,
      // but a page of padding does not.
      if (blankStreak < 1) out.push(line)
      blankStreak += 1
      run.flush()
      run.reset()
      continue
    }
    blankStreak = 0
    if (run.isDuplicate(line)) {
      run.onDuplicate()
      continue
    }
    run.flush()
    run.onLine(line)
    if (out.length >= DEDUP_LINE_MAX) {
      out.push(`... (truncated at ${DEDUP_LINE_MAX} lines)`)
      return out.join('\n')
    }
  }
  run.flush()
  return out.join('\n')
}

;(dedupLog as RtkFilter).filterName = 'dedup-log'
