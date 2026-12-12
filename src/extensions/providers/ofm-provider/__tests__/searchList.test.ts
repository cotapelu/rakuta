/**
 * Unit tests for the search-list (Cursor Glob) filter.
 */

import { describe, it, expect } from 'vitest';
import { searchList, SEARCH_LIST_HEADER_RE } from '../token-saver/filters/searchList.js';
import { SEARCH_LIST_PER_DIR_MAX, SEARCH_LIST_TOTAL_DIR_MAX } from '../token-saver/constants.js';

const HEADER = "Result of search in 'src/**/*.ts' (total 3 files):";

describe('searchList', () => {
  it('returns the input unchanged when the list is empty', () => {
    const input = [HEADER].join('\n');
    expect(searchList(input)).toBe(input);
  });

  it('groups paths by parent directory and keeps the header', () => {
    const input = [HEADER, '- src/a.ts', '- src/b.ts', '- lib/c.ts'].join('\n');
    const out = searchList(input);
    expect(out).toContain(HEADER);
    expect(out).toContain('3 files in 2 dirs:');
    expect(out).toContain('src/ (2):');
    expect(out).toContain('lib/ (1):');
  });

  it('ignores non-list lines after the header', () => {
    const input = [HEADER, '- src/a.ts', 'noise'].join('\n');
    const out = searchList(input);
    expect(out).not.toContain('noise');
    expect(out).toContain('  a.ts');
  });

  it('caps names per directory and counts the rest', () => {
    const paths = Array.from({ length: 12 }, (_, i) => `- src/f${i}.ts`).join('\n');
    const out = searchList([HEADER, paths].join('\n'));
    expect(out).toContain('  f9.ts');
    expect(out).toContain(`  +${12 - SEARCH_LIST_PER_DIR_MAX}`);
  });

  it('caps total directories and names the rest', () => {
    const paths = Array.from(
      { length: SEARCH_LIST_TOTAL_DIR_MAX + 4 },
      (_, i) => `- dir${i}/f.ts`,
    ).join('\n');
    const out = searchList([HEADER, paths].join('\n'));
    expect(out).toContain('+4 more dirs');
  });

  it('treats a path without a slash as a current-directory entry', () => {
    const out = searchList([HEADER, '- plain.ts'].join('\n'));
    expect(out).toContain('./ (1):');
    expect(out).toContain('  plain.ts');
  });

  it('trims trailing blank lines', () => {
    const out = searchList([HEADER, '- src/a.ts', ''].join('\n'));
    expect(out.endsWith('a.ts')).toBe(true);
  });

  it('returns the input when there is no list at all', () => {
    const input = ['not a header', 'plain line'].join('\n');
    expect(searchList(input)).toBe(input);
  });

  it('exposes the header regex for the autodetector', () => {
    expect(SEARCH_LIST_HEADER_RE.test(HEADER)).toBe(true);
    expect(SEARCH_LIST_HEADER_RE.test('nope')).toBe(false);
  });

  it('declares its filter name for stats', () => {
    expect((searchList as unknown as { filterName: string }).filterName).toBe('search-list');
  });
});