/**
 * Unit tests for the find-output filter.
 */

import { describe, it, expect } from 'vitest';
import { find } from '../token-saver/filters/find.js';
import { FIND_PER_DIR_MAX, FIND_TOTAL_DIR_MAX } from '../token-saver/constants.js';

describe('find', () => {
  it('returns the input unchanged when there are no paths', () => {
    expect(find('')).toBe('');
    expect(find('   \n  \n')).toBe('   \n  \n');
  });

  it('groups paths by directory with a count header', () => {
    const input = ['src/a.ts', 'src/b.ts', 'lib/c.ts'].join('\n');
    const out = find(input);
    expect(out.startsWith('3 files in 2 dirs:\n')).toBe(true);
    expect(out).toContain('src/  (2)');
    expect(out).toContain('  a.ts');
    expect(out).toContain('  b.ts');
    expect(out).toContain('lib/  (1)');
    expect(out).toContain('  c.ts');
  });

  it('groups bare filenames under "."', () => {
    const out = find('somefile.txt');
    expect(out).toBe('1 files in 1 dirs:\n\n./  (1)\n  somefile.txt\n');
  });

  it('handles root-level paths', () => {
    const out = find('/etc/nginx.conf');
    expect(out).toContain('/  (1)');
    expect(out).toContain('  nginx.conf');
  });

  it('normalizes Windows separators in the grouped label', () => {
    const out = find('src\\lib\\a.js');
    expect(out).toContain('src/lib/  (1)');
    expect(out).toContain('  a.js');
  });

  it('splits on the last separator only', () => {
    const out = find('a/b/c/d.txt');
    expect(out).toContain('a/b/c/  (1)');
    expect(out).toContain('  d.txt');
  });

  it('caps files per directory and counts the rest', () => {
    const paths = Array.from({ length: 12 }, (_, i) => `src/f${i}.ts`).join('\n');
    const out = find(paths);
    expect(out).toContain('  f9.ts');
    expect(out).toContain(`  +${12 - FIND_PER_DIR_MAX}`);
  });

  it('caps the total directory count and names the rest', () => {
    const paths = Array.from({ length: FIND_TOTAL_DIR_MAX + 5 }, (_, i) => `dir${i}/f.ts`).join('\n');
    const out = find(paths);
    expect(out).toContain(`+5 more dirs`);
  });

  it('sorts directories for stable output', () => {
    const out = find(['z/a.ts', 'a/b.ts', 'm/c.ts'].join('\n'));
    const firstDirPos = out.indexOf('a/');
    const lastDirPos = out.indexOf('z/');
    expect(firstDirPos).toBeLessThan(lastDirPos);
  });

  it('declares its filter name for stats', () => {
    expect((find as unknown as { filterName: string }).filterName).toBe('find');
  });
});