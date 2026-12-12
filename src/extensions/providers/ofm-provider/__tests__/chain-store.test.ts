/**
 * Unit tests for the durable chain store.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chainsPath, readChains, writeChains } from '../chain-store.js';

let dataDir: string;
let original: string | undefined;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofm-chains-'));
  original = process.env.OFM_DATA_DIR;
  process.env.OFM_DATA_DIR = dataDir;
});
afterEach(() => {
  if (original === undefined) delete process.env.OFM_DATA_DIR;
  else process.env.OFM_DATA_DIR = original;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('chainsPath', () => {
  it('joins the data dir with chains.json', () => {
    expect(chainsPath()).toBe(path.join(dataDir, 'chains.json'));
  });

  it('accepts an OFM_DATA_DIR override via the env', () => {
    process.env.OFM_DATA_DIR = '/tmp/other-ofm';
    expect(chainsPath()).toBe(path.join('/tmp/other-ofm', 'chains.json'));
  });
});

describe('readChains', () => {
  it('returns an empty list on a first run', () => {
    expect(readChains()).toEqual([]);
  });

  it('returns an empty list for a damaged file', () => {
    fs.writeFileSync(chainsPath(), '{broken');
    expect(readChains()).toEqual([]);
  });

  it('reads a bare array payload', () => {
    fs.writeFileSync(chainsPath(), JSON.stringify([{ name: 'C', models: ['p/a'] }]));
    expect(readChains()).toHaveLength(1);
  });

  it('reads the versioned {chains} envelope', () => {
    fs.writeFileSync(chainsPath(), JSON.stringify({ version: 1, chains: [{ name: 'C', models: ['p/a', 'p/b'] }] }));
    const chains = readChains();
    expect(chains).toHaveLength(1);
    expect(chains[0].models).toEqual(['p/a', 'p/b']);
  });

  it('re-normalizes what it reads (never trusts the file)', () => {
    fs.writeFileSync(chainsPath(), JSON.stringify([{ name: 'C', models: ['p/a', 'not-a-link'], strategy: 'nonsense' }]));
    const [chain] = readChains();
    expect(chain.models).toEqual(['p/a']);
    expect(chain.strategy).toBe('fallback');
  });
});

describe('writeChains', () => {
  it('normalizes and persists, returning what was stored', () => {
    const stored = writeChains([{ name: 'C', models: ['p/a', 'p/a'] }, { name: '', models: ['p/b'] }]);
    expect(stored).toHaveLength(1);
    expect(stored[0].models).toEqual(['p/a']);
    const raw = JSON.parse(fs.readFileSync(chainsPath(), 'utf8'));
    expect(raw.version).toBe(1);
    expect(raw.chains).toHaveLength(1);
  });

  it('writes atomically (no tmp file left behind, mode 0600)', () => {
    writeChains([{ name: 'C', models: ['p/a'] }]);
    expect(fs.existsSync(`${chainsPath()}.tmp`)).toBe(false);
    expect((fs.statSync(chainsPath()).mode & 0o777)).toBe(0o600);
  });

  it('round-trips through readChains', () => {
    const rows = [
      { name: 'First', models: ['p/a', 'p/b'], strategy: 'round-robin', stickyLimit: 2 },
      { name: 'Second', models: ['p/c'], enabled: false },
    ];
    writeChains(rows);
    const read = readChains();
    expect(read).toHaveLength(2);
    expect(read[0].strategy).toBe('round-robin');
    expect(read[1].enabled).toBe(false);
  });

  it('overwrites a previous file', () => {
    writeChains([{ name: 'A', models: ['p/a'] }]);
    writeChains([{ name: 'B', models: ['p/b'] }]);
    expect(readChains()[0].name).toBe('B');
  });
});