/**
 * Unit tests for the git-log filter (default / oneline / graph modes).
 */

import { describe, it, expect } from 'vitest';
import { gitLog } from '../token-saver/filters/gitLog.js';

describe('gitLog', () => {
  it('returns an empty string for empty input', () => {
    expect(gitLog('')).toBe('');
    expect(gitLog(undefined as unknown as string)).toBe('');
  });

  it('keeps commit, author, date, subject and stat lines; drops the body', () => {
    const input = [
      'commit 1234567890abcdef1234567890abcdef12345678',
      'Author: Jane <jane@example.com>',
      'Date:   Mon Jan 1 00:00:00 2024 +0000',
      '',
      '    feat: add a thing',
      '',
      '    Long body prose nobody needs.',
      ' 3 files changed, 10 insertions(+), 2 deletions(-)',
    ].join('\n');
    const out = gitLog(input);
    expect(out).toContain('commit 1234567890abcdef1234567890abcdef12345678');
    expect(out).toContain('Author: Jane <jane@example.com>');
    expect(out).toContain('Date:   Mon Jan 1 00:00:00 2024 +0000');
    expect(out).toContain('Subject: feat: add a thing');
    expect(out).toContain('  3 files changed, 10 insertions(+), 2 deletions(-)');
    expect(out).not.toContain('Long body prose');
  });

  it('emits a one-line marker for an embedded diff body', () => {
    const input = [
      'commit 1234567',
      'Author: A <a@b.c>',
      '',
      '    subj',
      '',
      'diff --git a/x b/x',
      'index 1..2 100644',
    ].join('\n');
    const out = gitLog(input);
    expect(out).toContain('  ... diff body omitted');
  });

  it('accepts graph-decorated commit headers', () => {
    // Body prose is dropped, so a real commit block compacts smaller.
    const input = [
      '*   commit 1234567890abcdef1234567890abcdef12345678',
      '* Author: A <a@b.c>',
      '* ',
      '*     graph subject',
      '* ',
      '*     a body line that must be dropped',
      '*     another body line that must be dropped',
      '* 3 files changed, 10 insertions(+), 2 deletions(-)',
    ].join('\n');
    const out = gitLog(input);
    expect(out).toContain('commit 1234567890abcdef1234567890abcdef12345678');
    expect(out).toContain('graph subject');
    expect(out).not.toContain('body line');
    // N-88 fixed: the graph-decorated diffstat line survives.
    expect(out).toContain('3 files changed, 10 insertions(+), 2 deletions(-)');
  });

  it('never grows the blob: a compaction that would be larger is dropped', () => {
    // The graph decoration is stripped from every reported line, and the
    // never-grow guard is measured in characters: a filter whose output is
    // longer than its input is worse than the original, so the original wins.
    const input = [
      '*   commit 1234567890abcdef1234567890abcdef12345678',
      '| Author: A <a@b.c>',
      '|',
      '|     graph subject',
    ].join('\n');
    const out = gitLog(input);
    expect(out.length).toBeLessThanOrEqual(input.length);
    expect(out).not.toContain('|');
  });

  it('keeps only the first indented subject', () => {
    const input = [
      'commit 1234567',
      'Author: A <a@b.c>',
      '',
      '    first subject',
      '    second indentation is body',
    ].join('\n');
    const out = gitLog(input);
    expect(out).toContain('Subject: first subject');
    expect(out).not.toContain('second indentation');
  });

  it('keeps plain oneline entries', () => {
    const out = gitLog(['abc1234 fix: thing', 'def5678 feat: other'].join('\n'));
    expect(out).toContain('abc1234 fix: thing');
    expect(out).toContain('def5678 feat: other');
  });

  it('strips graph decoration from oneline-style entries', () => {
    const out = gitLog('*| 1234567 merge: x');
    expect(out).toBe('1234567 merge: x');
  });

  it('drops pure graph decoration lines', () => {
    const input = ['|/', '|\\'].join('\n');
    // Every line is dropped, so the honest fallback is the original blob.
    expect(gitLog(input)).toBe(input);
  });

  it('falls back to the input when compaction would not help', () => {
    // One long line: the subject rewrite is not shorter than the original.
    const input = 'commit 1234567';
    expect(gitLog(input)).toContain('commit 1234567');
  });

  it('passes through unrecognized lines', () => {
    expect(gitLog('some random header line')).toBe('some random header line');
  });

  it('caps output at maxLines and reports the skipped count', () => {
    const commits = Array.from(
      { length: 5 },
      (_, i) => `commit 12345678abcd${i}`,
    ).join('\n');
    const out = gitLog(commits, 3);
    expect(out).toContain('... (2 more lines)');
  });

  it('recovers via input fallback when the result is longer than the input', () => {
    // 'Subject: ' prefix growth elsewhere; header passthrough must stay honest.
    const input = 'a\nb\nc';
    expect(gitLog(input)).toBe('a\nb\nc');
  });

  it('declares its filter name for stats', () => {
    expect((gitLog as unknown as { filterName: string }).filterName).toBe('git-log');
  });
});