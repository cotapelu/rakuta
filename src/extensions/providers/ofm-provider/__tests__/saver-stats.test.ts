/**
 * Unit tests for the per-lane savings readings.
 *
 * `node:fs` is faked in-memory: the real module persists to ~/.piclaw on init,
 * and a unit test must not write to the user's home.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const files = new Map<string, string>();
vi.mock('node:fs', () => ({
  readFileSync: (file: string) => {
    const value = files.get(file);
    if (value === undefined) throw new Error('ENOENT');
    return value;
  },
  writeFileSync: (file: string, data: string) => {
    files.set(file, data);
  },
  mkdirSync: () => {},
  default: {
    readFileSync: (file: string) => {
      const value = files.get(file);
      if (value === undefined) throw new Error('ENOENT');
      return value;
    },
    writeFileSync: (file: string, data: string) => {
      files.set(file, data);
    },
    mkdirSync: () => {},
  },
}));

async function loadStats() {
  vi.resetModules();
  return import('../saver-stats.js');
}

const reading = (bytesBefore: number, bytesAfter: number) => ({
  enabled: true,
  bytesBefore,
  bytesAfter,
  saved: bytesBefore - bytesAfter,
  hits: [],
});

describe('saver-stats', () => {
  beforeEach(() => {
    files.clear();
  });

  it('starts with no readings', async () => {
    const { allSavings, lastSavings } = await loadStats();
    expect(allSavings()).toEqual([]);
    expect(lastSavings('ofm-kilo')).toBeUndefined();
  });

  it('records and reads one lane', async () => {
    const { recordSavings, lastSavings } = await loadStats();
    const stats = reading(1000, 600);
    recordSavings('ofm-kilo', stats);
    const saved = lastSavings('ofm-kilo');
    expect(saved?.stats.saved).toBe(400);
    expect(saved?.at).toBeGreaterThan(0);
  });

  it('lists readings for both lanes in a stable order', async () => {
    const { recordSavings, allSavings } = await loadStats();
    recordSavings('ofm-opencode', reading(500, 250));
    recordSavings('ofm-kilo', reading(900, 100));
    recordSavings('unknown-lane', reading(1, 1));
    const all = allSavings();
    expect(all.map((entry) => entry.provider)).toEqual(['ofm-kilo', 'ofm-opencode']);
  });

  it('persists to disk and rehydrates on the next load', async () => {
    const first = await loadStats();
    first.recordSavings('ofm-kilo', reading(2000, 1000));
    const persisted = [...files.entries()].find(([file]) => file.endsWith('saver-stats.json'));
    expect(persisted).toBeDefined();
    const second = await loadStats();
    expect(second.lastSavings('ofm-kilo')?.stats.saved).toBe(1000);
  });

  it('replaces a reading for the same lane', async () => {
    const { recordSavings, lastSavings } = await loadStats();
    recordSavings('ofm-kilo', reading(100, 50));
    recordSavings('ofm-kilo', reading(300, 100));
    expect(lastSavings('ofm-kilo')?.stats.saved).toBe(200);
  });
});