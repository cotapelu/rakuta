/**
 * Unit tests for the tree-output filter.
 */

import { describe, it, expect } from 'vitest';
import { tree } from '../token-saver/filters/tree.js';
import { TREE_MAX_LINES } from '../token-saver/constants.js';

describe('tree', () => {
  it('keeps structure lines verbatim', () => {
    const input = ['.', '├── src', '│   └── a.ts', '└── b.ts'].join('\n');
    expect(tree(input)).toBe(input);
  });

  it('drops the trailing "N directories, M files" summary', () => {
    const input = ['.', '└── a.ts', '', '3 directories, 12 files'].join('\n');
    const out = tree(input);
    expect(out).not.toContain('directories');
  });

  it('drops leading and trailing blank lines', () => {
    const input = ['', '', '.', '└── a.ts', '', ''].join('\n');
    expect(tree(input)).toBe('.\n└── a.ts');
  });

  it('caps overly long trees and counts the dropped lines', () => {
    const lines = ['.', ...Array.from({ length: TREE_MAX_LINES + 10 }, (_, i) => `├── f${i}`)];
    const out = tree(lines.join('\n')).split('\n');
    expect(out).toHaveLength(TREE_MAX_LINES + 1);
    // filtered has TREE_MAX_LINES + 11 lines; the cap drops 11.
    expect(out[out.length - 1]).toBe('... +11 more lines');
  });

  it('passes input through when everything is blank', () => {
    expect(tree('\n\n')).toBe('');
  });

  it('declares its filter name for stats', () => {
    expect((tree as unknown as { filterName: string }).filterName).toBe('tree');
  });
});