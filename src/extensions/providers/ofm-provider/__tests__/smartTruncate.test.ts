/**
 * Unit tests for the smart-truncate fallback filter.
 */

import { describe, it, expect } from 'vitest';
import { smartTruncate } from '../token-saver/filters/smartTruncate.js';
import { SMART_TRUNCATE_HEAD, SMART_TRUNCATE_TAIL, SMART_TRUNCATE_MIN_LINES } from '../token-saver/constants.js';

describe('smartTruncate', () => {
  it('returns the input unchanged below the minimum line count', () => {
    const lines = Array.from({ length: SMART_TRUNCATE_MIN_LINES - 1 }, (_, i) => `l${i}`);
    expect(smartTruncate(lines.join('\n'))).toBe(lines.join('\n'));
  });

  it('keeps head and tail windows around a marker at the threshold', () => {
    const lines = Array.from({ length: SMART_TRUNCATE_MIN_LINES }, (_, i) => `l${i}`);
    const out = smartTruncate(lines.join('\n')).split('\n');
    expect(out).toHaveLength(SMART_TRUNCATE_HEAD + 1 + SMART_TRUNCATE_TAIL);
    expect(out[0]).toBe('l0');
    expect(out[SMART_TRUNCATE_HEAD]).toBe(
      `... +${SMART_TRUNCATE_MIN_LINES - SMART_TRUNCATE_HEAD - SMART_TRUNCATE_TAIL} lines truncated`,
    );
    expect(out[out.length - 1]).toBe(`l${SMART_TRUNCATE_MIN_LINES - 1}`);
  });

  it('declares its filter name for stats', () => {
    expect((smartTruncate as unknown as { filterName: string }).filterName).toBe('smart-truncate');
  });
});