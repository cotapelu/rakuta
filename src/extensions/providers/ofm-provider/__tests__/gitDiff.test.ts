/**
 * Unit tests for the git-diff filter.
 */

import { describe, it, expect } from 'vitest';
import { gitDiff } from '../token-saver/filters/gitDiff.js';

describe('gitDiff', () => {
  it('keeps file names, hunk headers and change counts', () => {
    const input = [
      'diff --git a/foo.ts b/foo.ts',
      'index 123..456 100644',
      '--- a/foo.ts',
      '+++ b/foo.ts',
      '@@ -1,3 +1,4 @@',
      ' context',
      '-old',
      '+new',
    ].join('\n');
    const out = gitDiff(input);
    expect(out).toContain('\nfoo.ts');
    expect(out).toContain('  @@ -1,3 +1,4 @@');
    // A leading context line before any shown change is dropped.
    expect(out).not.toContain('  context');
    expect(out).toContain('  -old');
    expect(out).toContain('  +new');
    expect(out).toContain('  +1 -1');
    // File headers are not counted as changes
    expect(out).not.toContain('+2');
  });

  it('takes the path after the first " b/" so paths containing b/ survive', () => {
    const input = 'diff --git a/x/y b b/x/y b file.ts';
    const out = gitDiff(input);
    expect(out).toContain('\nx/y b file.ts');
  });

  it('falls back to "unknown" when the diff header cannot be split', () => {
    const out = gitDiff('diff --git malformed');
    expect(out).toContain('unknown');
  });

  it('does not count +++/--- headers as changes', () => {
    const input = [
      'diff --git a/f b/f',
      '--- a/f',
      '+++ b/f',
      '@@ -1 +1 @@',
      '-a',
      '+b',
    ].join('\n');
    const out = gitDiff(input);
    expect(out).toContain('  +1 -1');
  });

  it('caps a hunk at 100 shown lines and reports the skipped count', () => {
    const plusLines = Array.from({ length: 105 }, (_, i) => `+l${i}`);
    const input = ['diff --git a/big b/big', '@@ -1,105 +1,105 @@', ...plusLines].join('\n');
    const out = gitDiff(input);
    const shown = out.split('\n').filter((l) => /^  \+l\d+$/.test(l));
    expect(shown).toHaveLength(100);
    expect(out).toContain('  ... (5 lines truncated)');
  });

  it('keeps a context line only after a change has been shown', () => {
    const input = [
      'diff --git a/c b/c',
      '@@ -1,3 +1,3 @@',
      ' first-context',
      '-old',
      '+new',
      ' second-context',
    ].join('\n');
    const out = gitDiff(input);
    expect(out).not.toContain('  first-context');
    expect(out).toContain('  second-context');
  });

  it('ignores the no-newline marker', () => {
    const input = [
      'diff --git a/n b/n',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      '\\ No newline at end of file',
    ].join('\n');
    const out = gitDiff(input);
    expect(out).not.toContain('No newline');
    expect(out).toContain('  +1 -1');
  });

  it('caps the total output at maxLines and truncates mid-diff', () => {
    const hunks = Array.from({ length: 40 }, (_, i) => [
      `diff --git a/f${i} b/f${i}`,
      `@@ -1,2 +1,2 @@`,
      `-old${i}`,
      `+new${i}`,
    ].join('\n')).join('\n');
    const out = gitDiff(hunks, 10);
    expect(out).toContain('\n... (more changes truncated)');
    expect(out).toContain('[full diff: rtk git diff --no-compact]');
    // The per-hunk flush still ran for the interrupted file
    expect(out).toMatch(/  \+\d+ -\d+|\n\.\.\. \(more changes truncated\)/);
  });

  it('reminds how to get the full diff whenever truncation happened', () => {
    const input = [
      'diff --git a/f b/f',
      '@@ -1 +1 @@',
      ...Array.from({ length: 101 }, (_, i) => `+x${i}`),
    ].join('\n');
    const out = gitDiff(input);
    expect(out).toContain('[full diff: rtk git diff --no-compact]');
  });

  it('returns an empty string for an empty diff', () => {
    expect(gitDiff('')).toBe('');
  });

  it('declares its filter name for stats', () => {
    expect((gitDiff as unknown as { filterName: string }).filterName).toBe('git-diff');
  });
});