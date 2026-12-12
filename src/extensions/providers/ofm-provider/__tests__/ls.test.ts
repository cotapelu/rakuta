/**
 * Unit tests for the ls filter.
 */

import { describe, it, expect } from 'vitest';
import { ls } from '../token-saver/filters/ls.js';

const row = (type: string, size: number, month = 'Jan', day = 1, name = 'x') =>
  `${type}rw-r--r--  1 user group ${size} ${month} ${day} 2024 ${name}`;

describe('ls', () => {
  it('lists directories with a trailing slash', () => {
    const out = ls(row('d', 4096, 'Jan', 1, 'src'));
    expect(out).toBe('src/\n\nSummary: 0 files, 1 dirs');
  });

  it('lists files with human-readable sizes', () => {
    const out = ls(row('-', 2048, 'Feb', 3, 'a.ts'));
    expect(out).toContain('a.ts  2.0K');
    expect(out).toContain('Summary: 1 files, 0 dirs');
  });

  it('formats byte, K and M sizes', () => {
    const input = [
      row('-', 100, 'Jan', 1, 'small.txt'),
      row('-', 1048576, 'Feb', 2, 'big.bin'),
    ].join('\n');
    const out = ls(input);
    expect(out).toContain('small.txt  100B');
    expect(out).toContain('big.bin  1.0M');
  });

  it('counts symlinks as files (l type)', () => {
    const out = ls(row('l', 10, 'Mar', 4, 'link'));
    expect(out).toContain('link  10B');
  });

  it('skips the total header, blank lines, dot entries and noise dirs', () => {
    const input = [
      'total 16',
      '',
      row('d', 4096, 'Jan', 1, '.'),
      row('d', 4096, 'Jan', 1, '..'),
      row('d', 4096, 'Jan', 1, 'node_modules'),
      row('d', 4096, 'Jan', 1, 'src'),
    ].join('\n');
    const out = ls(input);
    expect(out).not.toContain('node_modules');
    expect(out).not.toMatch(/(^|\n)\.\.?\//);
    expect(out).toContain('src/');
  });

  it('summarizes extensions with the top 5 and counts the rest', () => {
    const rows = [
      '.ts', '.ts', '.ts', '.ts', '.ts', '.ts',
      '.js', '.js',
      '.md',
      '.json',
      '.css',
      '.html',
    ].map((ext, i) => row('-', 1, 'Jan', 1, `f${i}${ext}`));
    const input = [...rows, row('-', 1, 'Jan', 1, 'noext')].join('\n');
    const out = ls(input);
    expect(out).toContain('6 .ts');
    expect(out).toContain('2 .js');
    expect(out).toContain('+2 more');
  });

  it('treats a leading dot as a dotfile, not an extension', () => {
    const out = ls(row('-', 1, 'Jan', 1, '.gitignore'));
    expect(out).toContain('no ext');
  });

  it('passes through input that is not an ls listing', () => {
    const input = 'hello world';
    expect(ls(input)).toBe(input);
  });

  it('returns null rows for short headers via passthrough', () => {
    const input = 'total 8\nnot a listing';
    expect(ls(input)).toBe(input);
  });

  it('handles HH:MM date columns', () => {
    const out = ls('-rw-r--r-- 1 u g 10 Jan  2 10:30 x.ts');
    expect(out).toContain('x.ts  10B');
  });

  it('handles filenames with spaces after the date column', () => {
    const out = ls('-rw-r--r-- 1 u g 512 Jan  2 2024 my file.txt');
    expect(out).toContain('my file.txt  512B');
  });

  it('declares its filter name for stats', () => {
    expect((ls as unknown as { filterName: string }).filterName).toBe('ls');
  });
});