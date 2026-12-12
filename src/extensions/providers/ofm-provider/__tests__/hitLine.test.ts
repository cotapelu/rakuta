/**
 * Unit tests for grep-hit parsing (splitGrepHit / isGrepHit / parseGrepOutput).
 */

import { describe, it, expect } from 'vitest';
import { splitGrepHit, isGrepHit, parseGrepOutput } from '../token-saver/hitLine.js';

describe('splitGrepHit', () => {
  it('splits file:line:content on the first two colons', () => {
    expect(splitGrepHit('src/a.ts:42:const x = 1')).toEqual({
      file: 'src/a.ts',
      line: '42',
      content: 'const x = 1',
    });
  });

  it('keeps colons in the content field', () => {
    const hit = splitGrepHit('src/a.ts:7:http://x');
    expect(hit).toEqual({ file: 'src/a.ts', line: '7', content: 'http://x' });
  });

  it('starts the search past a Windows drive prefix', () => {
    const hit = splitGrepHit('C:\\repo\\a.ts:9:hit');
    expect(hit).toEqual({ file: 'C:\\repo\\a.ts', line: '9', content: 'hit' });
  });

  it('returns null when the line has fewer than two colons', () => {
    expect(splitGrepHit('no colons')).toBeNull();
    expect(splitGrepHit('one:colon')).toBeNull();
  });
});

describe('isGrepHit', () => {
  it('accepts a well-formed hit', () => {
    expect(isGrepHit('src/a.ts:12:content')).toBe(true);
  });

  it('rejects a non-numeric line field', () => {
    expect(isGrepHit('src/a.ts:abc:content')).toBe(false);
  });

  it('rejects an empty file field', () => {
    expect(isGrepHit(':12:content')).toBe(false);
  });

  it('rejects a file field with whitespace', () => {
    expect(isGrepHit('my file.ts:12:content')).toBe(false);
  });

  it('rejects a file without a path shape', () => {
    expect(isGrepHit('noslash:12:content')).toBe(false);
  });

  it('accepts a path-shaped file without an extension', () => {
    expect(isGrepHit('src/Makefile:3:all:')).toBe(true);
  });
});

describe('parseGrepOutput', () => {
  it('parses every non-empty row and skips blanks', () => {
    const hits = parseGrepOutput(['src/a.ts:1:x', '', 'src/b.ts:2:y'].join('\n'));
    expect(hits).toHaveLength(2);
    expect(hits![0]).toEqual({ file: 'src/a.ts', line: '1', content: 'x' });
  });

  it('refuses the whole blob when any row fails to parse', () => {
    expect(parseGrepOutput(['src/a.ts:1:x', 'garbage'].join('\n'))).toBeNull();
  });

  it('refuses a row whose file field is blank', () => {
    expect(parseGrepOutput(':1:x')).toBeNull();
  });

  it('returns null when there is nothing to parse', () => {
    expect(parseGrepOutput('')).toBeNull();
    expect(parseGrepOutput('   ')).toBeNull();
  });

  it('accepts filenames with spaces (whole-output parsing is permissive)', () => {
    const hits = parseGrepOutput('my file.txt:3:hit');
    expect(hits).toHaveLength(1);
    expect(hits![0].file).toBe('my file.txt');
  });
});