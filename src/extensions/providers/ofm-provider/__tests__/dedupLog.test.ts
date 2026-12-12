/**
 * Unit tests for the dedup-log fallback filter.
 */

import { describe, it, expect } from 'vitest';
import { dedupLog } from '../token-saver/filters/dedupLog.js';
import { DEDUP_LINE_MAX } from '../token-saver/constants.js';

describe('dedupLog', () => {
  it('collapses a duplicate run into one line plus a marker', () => {
    const out = dedupLog(['a', 'a', 'a'].join('\n'));
    expect(out).toBe('a\n  ... (2 duplicate lines)');
  });

  it('keeps distinct lines verbatim', () => {
    const out = dedupLog(['a', 'b', 'c'].join('\n'));
    expect(out).toBe('a\nb\nc');
  });

  it('collapses a blank streak to a single blank and resets run tracking', () => {
    // The blank is pushed before the lazy run marker, so the marker
    // sits right after the single surviving blank line.
    const out = dedupLog(['a', 'a', '', '', 'b'].join('\n'));
    expect(out).toBe('a\n\n  ... (1 duplicate lines)\nb');
  });

  it('reports the trailing duplicate run at the end', () => {
    const out = dedupLog(['x', 'x', 'x'].join('\n'));
    expect(out).toBe('x\n  ... (2 duplicate lines)');
  });

  it('caps the output at DEDUP_LINE_MAX with a truncation marker', () => {
    const lines = Array.from({ length: DEDUP_LINE_MAX + 10 }, (_, i) => `line ${i}`);
    const out = dedupLog(lines.join('\n')).split('\n');
    expect(out).toHaveLength(DEDUP_LINE_MAX + 1);
    expect(out[out.length - 1]).toBe(`... (truncated at ${DEDUP_LINE_MAX} lines)`);
  });

  it('does not mark a run after a single occurrence', () => {
    const out = dedupLog('once');
    expect(out).toBe('once');
    expect(out).not.toContain('duplicate');
  });

  it('declares its filter name for stats', () => {
    expect((dedupLog as unknown as { filterName: string }).filterName).toBe('dedup-log');
  });
});