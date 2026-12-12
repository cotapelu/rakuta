/**
 * Unit tests for the read-numbered filter (head+tail window).
 */

import { describe, it, expect } from 'vitest';
import { readNumbered, READ_NUMBERED_LINE_RE } from '../token-saver/filters/readNumbered.js';
import { SMART_TRUNCATE_HEAD, SMART_TRUNCATE_TAIL, SMART_TRUNCATE_MIN_LINES } from '../token-saver/constants.js';

describe('readNumbered', () => {
  it('returns the input unchanged below the minimum line count', () => {
    const lines = Array.from({ length: SMART_TRUNCATE_MIN_LINES - 1 }, (_, i) => `${i + 1}|line`);
    expect(readNumbered(lines.join('\n'))).toBe(lines.join('\n'));
  });

  it('keeps the head window, a marker and the tail window at the threshold', () => {
    const lines = Array.from({ length: SMART_TRUNCATE_MIN_LINES }, (_, i) => `${i + 1}|line ${i}`);
    const out = readNumbered(lines.join('\n')).split('\n');
    expect(out).toHaveLength(SMART_TRUNCATE_HEAD + 1 + SMART_TRUNCATE_TAIL);
    expect(out[0]).toBe('1|line 0');
    expect(out[SMART_TRUNCATE_HEAD]).toBe(
      `... +${SMART_TRUNCATE_MIN_LINES - SMART_TRUNCATE_HEAD - SMART_TRUNCATE_TAIL} lines truncated (file continues)`,
    );
    expect(out[out.length - 1]).toBe(`${SMART_TRUNCATE_MIN_LINES}|line ${SMART_TRUNCATE_MIN_LINES - 1}`);
  });

  it('exposes the numbered-line regex for the autodetector', () => {
    expect(READ_NUMBERED_LINE_RE.test('  12|content')).toBe(true);
    expect(READ_NUMBERED_LINE_RE.test('12|nope')).toBe(true);
    // A line that does not start with digits + pipe is not numbered.
    expect(READ_NUMBERED_LINE_RE.test('x12|nope')).toBe(false);
  });

  it('declares its filter name for stats', () => {
    expect((readNumbered as unknown as { filterName: string }).filterName).toBe('read-numbered');
  });
});