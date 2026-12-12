/**
 * Unit tests for the grep-output filter.
 */

import { describe, it, expect } from 'vitest';
import { grep } from '../token-saver/filters/grep.js';
import { GREP_PER_FILE_MAX } from '../token-saver/constants.js';

describe('grep', () => {
  it('groups matches by file and keeps line numbers', () => {
    const input = ['src/a.ts:10:const a = 1', 'src/a.ts:20:const b = 2'].join('\n');
    const out = grep(input);
    expect(out).toContain('2 matches in 1F:');
    expect(out).toContain('[file] src/a.ts (2):');
    expect(out).toContain('  10: const a = 1');
    expect(out).toContain('  20: const b = 2');
  });

  it('passes through input that is not grep output', () => {
    // No colons at all: the row cannot be split into file:line:content.
    const input = 'a plain line with no separators';
    expect(grep(input)).toBe(input);
  });

  it('passes through rows whose line field is not numeric', () => {
    const input = 'src/a.ts:notanumber:content';
    expect(grep(input)).toBe(input);
  });

  it('passes through when a row has no space-free file field', () => {
    // parseGrepOutput rejects the whole blob when any row fails to parse.
    const input = ['src/a.ts:1:x', 'not a hit'].join('\n');
    expect(grep(input)).toBe(input);
  });

  it('pads line numbers to width 4 and trims content', () => {
    const out = grep('src/a.ts:7:   spaced');
    expect(out).toContain('   7: spaced');
  });

  it('caps matches per file at 10 and counts the rest', () => {
    const rows = Array.from({ length: 14 }, (_, i) => `src/a.ts:${i + 1}:match${i}`);
    const out = grep(rows.join('\n'));
    expect(out).toContain(`  10: match9`);
    expect(out).not.toContain('match10');
    expect(out).toContain(`  +${14 - GREP_PER_FILE_MAX}`);
  });

  it('sorts files for stable output', () => {
    const input = ['z.ts:1:a', 'a.ts:1:b'].join('\n');
    const out = grep(input);
    expect(out.indexOf('a.ts')).toBeLessThan(out.indexOf('z.ts'));
  });

  it('handles multiple files', () => {
    const input = ['a/x.ts:1:one', 'b/y.ts:2:two'].join('\n');
    const out = grep(input);
    expect(out).toContain('2 matches in 2F:');
    expect(out).toContain('[file] a/x.ts (1):');
    expect(out).toContain('[file] b/y.ts (1):');
  });

  it('accepts filenames with spaces when the fields still parse', () => {
    // parseGrepOutput only requires non-empty file + numeric line.
    const out = grep('my file.txt:3:hit');
    expect(out).toContain('[file] my file.txt (1):');
    expect(out).toContain('   3: hit');
  });

  it('declares its filter name for stats', () => {
    expect((grep as unknown as { filterName: string }).filterName).toBe('grep');
  });
});