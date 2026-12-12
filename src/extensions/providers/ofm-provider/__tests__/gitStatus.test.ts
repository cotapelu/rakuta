/**
 * Unit tests for the git-status filter (porcelain and long-form dialects).
 */

import { describe, it, expect } from 'vitest';
import { gitStatus } from '../token-saver/filters/gitStatus.js';

describe('gitStatus', () => {
  it('reports an empty listing as a clean tree', () => {
    expect(gitStatus('')).toBe('Clean working tree');
    expect(gitStatus('   ')).toBe('Clean working tree');
  });

  it('reads the porcelain branch header', () => {
    const out = gitStatus('## main...origin/main');
    expect(out).toContain('* main...origin/main');
    expect(out).toContain('clean — nothing to commit');
  });

  it('reads the long-form branch header', () => {
    const out = gitStatus('On branch feature/x');
    expect(out).toContain('* feature/x');
  });

  it('counts untracked files', () => {
    const out = gitStatus('?? new.ts');
    expect(out).toContain('? Untracked: 1 files');
    expect(out).toContain('   new.ts');
  });

  it('counts staged files from the index column', () => {
    const out = gitStatus('M  staged.ts');
    expect(out).toContain('+ Staged: 1 files');
    expect(out).toContain('   staged.ts');
  });

  it('also counts A/D/R/C index states as staged', () => {
    const out = gitStatus(['A  a.ts', 'D  b.ts', 'R  c.ts', 'C  d.ts'].join('\n'));
    expect(out).toContain('+ Staged: 4 files');
  });

  it('counts worktree changes from column 2', () => {
    const out = gitStatus(' M touched.ts');
    expect(out).toContain('~ Modified: 1 files');
    expect(out).toContain('   touched.ts');
  });

  it('counts worktree deletions from column 2', () => {
    const out = gitStatus(' D gone.ts');
    expect(out).toContain('~ Modified: 1 files');
    expect(out).toContain('   gone.ts');
  });

  it('counts unmerged states as conflicts', () => {
    const out = gitStatus('UU conflict.ts');
    expect(out).toContain('conflicts: 1 files');
  });

  it('parses the long-form sections', () => {
    const input = [
      'On branch main',
      'modified:   a.ts',
      'deleted:    b.ts',
      'new file:   c.ts',
      'renamed:    old.ts -> new.ts',
      'both modified: d.ts',
    ].join('\n');
    const out = gitStatus(input);
    expect(out).toContain('* main');
    // 'new file' AND 'renamed' both count as staged.
    expect(out).toContain('+ Staged: 2 files');
    expect(out).toContain('   c.ts');
    expect(out).toContain('\n~ Modified: 2 files');
    expect(out).toContain('conflicts: 1 files');
  });

  it('caps staged file listings at STATUS_MAX_FILES and counts the rest', () => {
    const rows = Array.from({ length: 12 }, (_, i) => `M  f${i}.ts`).join('\n');
    const out = gitStatus(rows);
    expect(out).toContain('+ Staged: 12 files');
    expect(out).toContain('   f9.ts');
    expect(out).not.toContain('   f10.ts');
    expect(out).toContain('   ... +2 more');
  });

  it('caps modified and untracked listings independently', () => {
    const rows = [
      ...Array.from({ length: 11 }, (_, i) => ` M m${i}.ts`),
      ...Array.from({ length: 12 }, (_, i) => `?? u${i}.ts`),
    ].join('\n');
    const out = gitStatus(rows);
    expect(out).toContain('~ Modified: 11 files');
    expect(out).toContain('   ... +1 more');
    expect(out).toContain('? Untracked: 12 files');
    expect(out).toContain('   ... +2 more');
  });

  it('reports a parsed-but-empty porcelain status explicitly', () => {
    // Branch header only: parsed, but nothing staged/modified/untracked.
    const out = gitStatus('## main');
    expect(out).toContain('clean — nothing to commit');
  });

  it('ignores unrecognized lines', () => {
    const out = gitStatus('random noise line');
    expect(out).toContain('clean — nothing to commit');
    expect(out).not.toContain('random noise line');
  });

  it('declares its filter name for stats', () => {
    expect((gitStatus as unknown as { filterName: string }).filterName).toBe('git-status');
  });
});