/**
 * Compact `git log`.
 *
 * Ported verbatim from `src/token-saver/rtk/filters/gitLog.js`. Three output
 * modes reach a model — default (commit headers with a full body),
 * `--oneline`, and `--graph` — and all three are handled here because the model
 * cannot tell the caller to re-run with different flags. What survives is the
 * information a model uses: sha, subject, author, date, and the diffstat line
 * that says how large the change was. What goes is commit-body prose, graph
 * decoration, and any embedded diff, none of which changes what the model can
 * conclude about the history.
 *
 * @module pi-extension/token-saver/filters/gitLog.js
 */

import { GIT_LOG_MAX_LINES } from '../constants.js'
import type { RtkFilter } from '../applyFilter.js'

export function gitLog(text: string, maxLines = GIT_LOG_MAX_LINES): string {
  if (!text) return ''

  const input = String(text)
  const lines = input.split('\n')
  const out: string[] = []
  let skipped = 0
  let inCommit = false
  let subjectSeen = false

  // Every mode pushes through here so the cap applies uniformly, and the
  // dropped count is reported at the end instead of being silently lost.
  function pushLine(l: string) {
    if (out.length < maxLines) {
      out.push(l)
      return true
    }
    skipped++
    return false
  }

  // `--graph` without `--oneline` prefixes every line with decoration. The
  // module header says decoration goes, and the graph-oneline path below
  // already strips it — but the in-commit block pushed the decorated line
  // verbatim, so a graphed history kept `*`, `|` and `\` noise a model reads
  // past, and a subject came out as `Subject: |       Fix the bug`.
  //
  // Only the decoration characters are stripped, NOT the whitespace after them:
  // the four spaces that indent a commit subject are what the subject matcher
  // below looks for, so removing them would silently drop every subject too.
  function stripDecoration(line: string): string {
    return line.replace(/^[*|/\\]+/, '')
  }

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const line = raw.trimEnd()
    const trimmed = stripDecoration(line).trim()

    // commit <sha> header — starts new commit entry
    // Also matched with leading graph decoration (`*   commit abc1234...` — --graph without --oneline)
    if (/^commit [0-9a-f]{7,40}$/i.test(trimmed) || /^[*|/\\ ]+commit [0-9a-f]{7,40}/i.test(stripDecoration(line))) {
      inCommit = true
      subjectSeen = false
      pushLine(trimmed)
      continue
    }

    if (inCommit) {
      // Author / Date — keep as-is (already column 0 in raw, or graph-prefix stripped by commit-header match)
      if (/^[*|/\\ ]*(Author|Date):/i.test(stripDecoration(line))) {
        pushLine(trimmed)
        continue
      }
      // blank — skip
      if (trimmed === '') continue
      // indented subject (4 spaces, optionally preceded by graph decoration) — first one is subject
      if (!subjectSeen && /^[*|/\\ ]*    \S/.test(stripDecoration(line))) {
        pushLine('  Subject: ' + trimmed)
        subjectSeen = true
        continue
      }
      // stat summary: "N file(s) changed, N insertions(+), N deletions(-)"
      if (/^\d+ file\w* changed/.test(trimmed)) {
        pushLine('  ' + trimmed)
        continue
      }
      // embedded diff header — one-line marker
      if (trimmed.startsWith('diff --git ')) {
        pushLine('  ... diff body omitted')
        continue
      }
      // everything else in commit body — drop
      continue
    }

    // Not in a commit block (--oneline / --graph modes):

    // Graph decoration + sha + subject: "*|/\ <sha7> <subject>"
    const graphMatch = trimmed.match(/^[*|/\\ ]+([0-9a-f]{7,40}\s+.+)/i)
    if (graphMatch) {
      pushLine(graphMatch[1])
      continue
    }

    // Plain oneline: "<sha7> <subject>"
    if (/^[0-9a-f]{7,40}\s+/.test(trimmed)) {
      pushLine(trimmed)
      continue
    }

    // Pure graph decoration (no sha) — drop
    if (/^[*|/\\ ]+$/.test(trimmed) && /[*|/\\]/.test(trimmed)) {
      continue
    }

    // A line that was decoration only, which stripping left empty. It carries no
    // information, so it must not reach the output: two blank lines would read
    // as "the log printed nothing", which is a different fact from a history.
    if (trimmed === '') continue

    // catch-all pass-through
    pushLine(trimmed)
  }

  if (skipped > 0) out.push(`... (${skipped} more lines)`)

  const result = out.join('\n')
  // A filter must never make the request bigger or blank it out; both are
  // worse than the original, so the original wins.
  if (!result && input) return input
  if (result.length > input.length) return input
  return result
}

;(gitLog as RtkFilter).filterName = 'git-log'
