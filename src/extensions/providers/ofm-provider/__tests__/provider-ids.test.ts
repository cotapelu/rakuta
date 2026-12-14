/**
 * provider-ids.ts contract: one source of truth for the OFM lane IDs.
 *
 * The two lanes used to declare their own PROVIDER_ID constants and
 * saver-stats.ts imported them back, which made a module cycle
 * (saver-stats -> kilo/opencode -> saver-stats). The IDs now live in an
 * import-free module; this test locks the invariant that the lanes, the stats
 * reader and the shared constants can never drift apart again.
 *
 * `node:fs` is faked in-memory for the same reason as saver-stats.test.ts:
 * the real module persists to ~/.piclaw, and a unit test must not write home.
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
  rmSync: () => {},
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
    rmSync: () => {},
  },
}));

/** Real RtkStats shape (token-saver/index.ts), minimal. */
const reading = (bytesBefore: number, bytesAfter: number) => ({
  enabled: true,
  bytesBefore,
  bytesAfter,
  saved: bytesBefore - bytesAfter,
  hits: [],
});

describe('provider-ids', () => {
  beforeEach(() => {
    files.clear();
    vi.resetModules();
  });

  it('exports the two OFM lane ids and their canonical order', async () => {
    const { KILO_PROVIDER_ID, OPENCODE_PROVIDER_ID, ALL_PROVIDER_IDS } = await import(
      '../provider-ids.js'
    );

    expect(KILO_PROVIDER_ID).toBe('ofm-kilo');
    expect(OPENCODE_PROVIDER_ID).toBe('ofm-opencode');
    expect(ALL_PROVIDER_IDS).toEqual(['ofm-kilo', 'ofm-opencode']);
  });

  it('kilo lane re-exports the shared id (no local copy)', async () => {
    const kilo = await import('../kilo.js');
    const { KILO_PROVIDER_ID } = await import('../provider-ids.js');

    expect(kilo.PROVIDER_ID).toBe(KILO_PROVIDER_ID);
  });

  it('opencode lane re-exports the shared id (no local copy)', async () => {
    const opencode = await import('../opencode.js');
    const { OPENCODE_PROVIDER_ID } = await import('../provider-ids.js');

    expect(opencode.PROVIDER_ID).toBe(OPENCODE_PROVIDER_ID);
  });

  it('saver-stats keys readings by the shared ids (cycle stays broken)', async () => {
    const saverStats = await import('../saver-stats.js');
    const { KILO_PROVIDER_ID, OPENCODE_PROVIDER_ID } = await import('../provider-ids.js');

    saverStats.resetReadings();
    saverStats.recordSavings(KILO_PROVIDER_ID, reading(1000, 600));
    saverStats.recordSavings(OPENCODE_PROVIDER_ID, reading(2000, 1200));

    const providers = saverStats.allSavings().map((entry) => entry.provider);
    expect(providers).toEqual([KILO_PROVIDER_ID, OPENCODE_PROVIDER_ID]);

    saverStats.resetReadings();
  });
});