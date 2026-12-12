/**
 * Unit tests for the one-time notice store.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NOTICE_VERSION, ackPath, readAck, shouldNotice, writeAck, noticeText } from '../disclaimer.js';

let dataDir: string;
let originalDataDir: string | undefined;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofm-notice-'));
  originalDataDir = process.env.OFM_DATA_DIR;
  process.env.OFM_DATA_DIR = dataDir;
});
afterEach(() => {
  if (originalDataDir === undefined) delete process.env.OFM_DATA_DIR;
  else process.env.OFM_DATA_DIR = originalDataDir;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('ackPath', () => {
  it('joins the data dir with the file name', () => {
    expect(ackPath()).toBe(path.join(dataDir, 'notice-ack.json'));
  });

  it('accepts an explicit data dir over the env', () => {
    expect(ackPath('/tmp/explicit')).toBe(path.join('/tmp/explicit', 'notice-ack.json'));
  });
});

describe('readAck', () => {
  it('returns 0 on a first run', () => {
    expect(readAck()).toBe(0);
  });

  it('returns the stored version', () => {
    fs.writeFileSync(ackPath(), JSON.stringify({ version: 7 }));
    expect(readAck()).toBe(7);
  });

  it('returns 0 for a damaged file', () => {
    fs.writeFileSync(ackPath(), 'not json');
    expect(readAck()).toBe(0);
  });

  it('returns 0 when the version field is not a number', () => {
    fs.writeFileSync(ackPath(), JSON.stringify({ version: 'x' }));
    expect(readAck()).toBe(0);
  });
});

describe('shouldNotice / writeAck', () => {
  it('notices on a first run and not after the ack', () => {
    expect(shouldNotice()).toBe(true);
    expect(writeAck()).toBe(NOTICE_VERSION);
    expect(shouldNotice()).toBe(false);
  });

  it('notices again when the stored version is older', () => {
    fs.writeFileSync(ackPath(), JSON.stringify({ version: NOTICE_VERSION - 1 }));
    expect(shouldNotice()).toBe(true);
  });

  it('overwrites a newer stored version rather than downgrading', () => {
    fs.writeFileSync(ackPath(), JSON.stringify({ version: NOTICE_VERSION + 10 }));
    expect(shouldNotice()).toBe(false);
  });

  it('creates the data directory when it is missing', () => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    expect(writeAck()).toBe(NOTICE_VERSION);
    expect(fs.existsSync(ackPath())).toBe(true);
  });
});

describe('noticeText', () => {
  it('names both lanes, the logging cost and the data warning', () => {
    const text = noticeText();
    expect(text).toContain('ofm-kilo');
    expect(text).toContain('ofm-opencode');
    expect(text).toContain('logged');
    expect(text).toContain('session/IP');
    expect(text).toContain('passwords');
  });
});