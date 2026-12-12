/**
 * Unit tests for the saver settings store.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SAVER_DEFAULTS, saverPath, normalizeSaver, readSaver, writeSaver } from '../saver-store.js';

let dataDir: string;
let original: string | undefined;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofm-saver-'));
  original = process.env.OFM_DATA_DIR;
  process.env.OFM_DATA_DIR = dataDir;
});
afterEach(() => {
  if (original === undefined) delete process.env.OFM_DATA_DIR;
  else process.env.OFM_DATA_DIR = original;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('saverPath', () => {
  it('joins the data dir with saver.json', () => {
    expect(saverPath()).toBe(path.join(dataDir, 'saver.json'));
  });
});

describe('SAVER_DEFAULTS', () => {
  it('starts with the saver off and both families off', () => {
    expect(SAVER_DEFAULTS.rtk).toBe(false);
    expect(SAVER_DEFAULTS.caveman).toBe('off');
    expect(SAVER_DEFAULTS.ponytail).toBe('off');
  });

  it('is frozen', () => {
    expect(Object.isFrozen(SAVER_DEFAULTS)).toBe(true);
  });
});

describe('normalizeSaver', () => {
  it('keeps a real level and coerces junk to off', () => {
    expect(normalizeSaver({ rtk: true, caveman: 'full', ponytail: 'lite' })).toEqual({ rtk: true, caveman: 'full', ponytail: 'lite' });
    expect(normalizeSaver({ caveman: 'nonsense' }).caveman).toBe('off');
    expect(normalizeSaver({ ponytail: 42 }).ponytail).toBe('off');
  });

  it('rejects a non-boolean rtk back to the default', () => {
    expect(normalizeSaver({ rtk: 'yes' }).rtk).toBe(SAVER_DEFAULTS.rtk);
    expect(normalizeSaver({ rtk: false }).rtk).toBe(false);
  });


  it('returns the defaults for junk input', () => {
    expect(normalizeSaver(null)).toEqual({ ...SAVER_DEFAULTS });
    expect(normalizeSaver('nope')).toEqual({ ...SAVER_DEFAULTS });
    expect(normalizeSaver([1, 2])).toEqual({ ...SAVER_DEFAULTS });
  });
});

describe('readSaver', () => {
  it('returns the defaults on a first run', () => {
    expect(readSaver()).toEqual({ ...SAVER_DEFAULTS });
  });

  it('returns the defaults for a damaged file', () => {
    fs.writeFileSync(saverPath(), 'not json at all');
    expect(readSaver()).toEqual({ ...SAVER_DEFAULTS });
  });

  it('reads the stored switches', () => {
    fs.writeFileSync(saverPath(), JSON.stringify({ version: 1, saver: { rtk: true, caveman: 'ultra', ponytail: 'full' } }));
    expect(readSaver()).toEqual({ rtk: true, caveman: 'ultra', ponytail: 'full' });
  });

  it('normalizes a stored typo', () => {
    fs.writeFileSync(saverPath(), JSON.stringify({ saver: { caveman: 'typo' } }));
    expect(readSaver().caveman).toBe('off');
  });
});

describe('writeSaver', () => {
  it('merges a patch over the stored value', () => {
    writeSaver({ rtk: true });
    expect(writeSaver({ caveman: 'full' })).toEqual({ rtk: true, caveman: 'full', ponytail: 'off' });
  });

  it('keeps an absent field', () => {
    writeSaver({ caveman: 'lite' });
    expect(writeSaver({ ponytail: 'ultra' }).caveman).toBe('lite');
  });

  it('normalizes a stored typo out on the next write', () => {
    fs.writeFileSync(saverPath(), JSON.stringify({ saver: { rtk: true, caveman: 'typo' } }));
    expect(writeSaver({ ponytail: 'lite' }).caveman).toBe('off');
  });

  it('persists atomically with mode 0600', () => {
    writeSaver({ rtk: true });
    expect(fs.existsSync(`${saverPath()}.tmp`)).toBe(false);
    expect((fs.statSync(saverPath()).mode & 0o777)).toBe(0o600);
    const raw = JSON.parse(fs.readFileSync(saverPath(), 'utf8'));
    expect(raw.version).toBe(1);
    expect(raw.saver.rtk).toBe(true);
  });
});