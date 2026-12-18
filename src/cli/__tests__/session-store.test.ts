import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  listSessions,
  findSession,
  deleteSession,
  projectSessionRoot,
} from '../session-store.js';

/**
 * `session-store.ts` reads `.jsonl` session transcripts off disk and builds
 * summaries. It sat at 79.31% branch coverage: the early-return and error
 * paths of `readdirSync`, `openSync`, `statSync`, `rmSync`, and the prefix
 * matching in `pickSession` were never exercised.
 *
 * Tests run against a real temp directory tree so every branch hits real fs.
 */

function headerLine(id: string, timestamp?: string, cwd?: string): string {
  return JSON.stringify({ type: 'session', id, timestamp: timestamp ?? '2024-01-01T00:00:00Z', cwd: cwd ?? '' });
}

function infoLine(name?: string): string {
  return JSON.stringify({ type: 'session_info', name: name ?? 'unnamed' });
}

function tagsLine(tags: string[]): string {
  return JSON.stringify({ type: 'custom', customType: 'jf_tags', data: { tags } });
}

function writeSession(dir: string, filename: string, lines: string[]): string {
  const path = join(dir, filename);
  writeFileSync(path, lines.join('\n') + '\n');
  return path;
}

describe('session-store — listSessions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'session-store-test-'));

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    // Clean up temp files created during tests
    for (const entry of readdirSync(dir)) {
      rmSync(join(dir, entry), { recursive: true, force: true });
    }
  });

  it('collects .jsonl files recursively and ignores other file types', () => {
    writeSession(dir, '1700000000_abc.jsonl', [headerLine('abc'), infoLine('Alpha')]);
    writeSession(dir, '1700000001_def.jsonl', [headerLine('def'), infoLine('Beta')]);
    writeFileSync(join(dir, 'notes.txt'), 'not a session');

    const summaries = listSessions([dir]);
    expect(summaries.map((s) => s.id).sort()).toEqual(['abc', 'def']);
  });

  it('recurses into subdirectories', () => {
    const sub = join(dir, 'sub');
    mkdirSync(sub, { recursive: true });
    writeSession(sub, '1700000002_ghi.jsonl', [headerLine('ghi'), infoLine('Gamma')]);

    const summaries = listSessions([dir]);
    expect(summaries.map((s) => s.id)).toContain('ghi');
  });

  it('skips files without a session id header', () => {
    writeFileSync(join(dir, 'empty.jsonl'), 'not a session header\n');
    writeSession(dir, '1700000003_jkl.jsonl', [headerLine('jkl')]);

    const summaries = listSessions([dir]);
    expect(summaries.map((s) => s.id)).toEqual(['jkl']);
  });

  it('sorts by timestamp descending', () => {
    writeSession(dir, '1700000000_old.jsonl', [headerLine('old', '2024-01-01T00:00:00Z')]);
    writeSession(dir, '1700000002_new.jsonl', [headerLine('new', '2024-06-01T00:00:00Z')]);
    writeSession(dir, '1700000001_mid.jsonl', [headerLine('mid', '2024-03-01T00:00:00Z')]);

    const summaries = listSessions([dir]);
    expect(summaries.map((s) => s.id)).toEqual(['new', 'mid', 'old']);
  });

  it('returns empty array for nonexistent root', () => {
    const summaries = listSessions(['/tmp/nonexistent-session-dir-xyz']);
    expect(summaries).toEqual([]);
  });
});

describe('session-store — findSession', () => {
  const dir = mkdtempSync(join(tmpdir(), 'session-store-test-'));

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const entry of readdirSync(dir)) {
      rmSync(join(dir, entry), { recursive: true, force: true });
    }
  });

  it('finds by exact id', () => {
    writeSession(dir, '1700000000_abc.jsonl', [headerLine('abc'), infoLine('Alpha'), tagsLine(['a', 'b'])]);

    const found = findSession([dir], 'abc');
    expect(found?.id).toBe('abc');
    expect(found?.name).toBe('Alpha');
    expect(found?.tags).toEqual(['a', 'b']);
  });

  it('skips a malformed jf_tags line instead of crashing', () => {
    const lines = [
      headerLine('mal'),
      infoLine('Malformed'),
      '{ not valid json: jf_tags',
      tagsLine(['valid-tag']),
    ];
    writeSession(dir, '1700000000_mal.jsonl', lines);

    const found = findSession([dir], 'mal');
    expect(found?.id).toBe('mal');
    expect(found?.tags).toEqual(['valid-tag']);
  });

  it('finds by unique prefix', () => {
    writeSession(dir, '1700000000_abc.jsonl', [headerLine('abc')]);

    const found = findSession([dir], 'ab');
    expect(found?.id).toBe('abc');
  });

  it('returns undefined for ambiguous prefix', () => {
    writeSession(dir, '1700000000_abc1.jsonl', [headerLine('abc1')]);
    writeSession(dir, '1700000001_abc2.jsonl', [headerLine('abc2')]);

    const found = findSession([dir], 'abc');
    expect(found).toBeUndefined();
  });

  it('returns undefined when no session matches', () => {
    const found = findSession([dir], 'ghost');
    expect(found).toBeUndefined();
  });
});

describe('session-store — deleteSession', () => {
  const dir = mkdtempSync(join(tmpdir(), 'session-store-test-'));

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const entry of readdirSync(dir)) {
      rmSync(join(dir, entry), { recursive: true, force: true });
    }
  });

  it('returns false when session not found', () => {
    expect(deleteSession([dir], 'ghost')).toBe(false);
  });

  it('deletes the session file and returns true', () => {
    const path = writeSession(dir, '1700000000_abc.jsonl', [headerLine('abc')]);

    expect(deleteSession([dir], 'abc')).toBe(true);
    expect(() => statSync(path)).toThrow();
  });
});

describe('session-store — projectSessionRoot', () => {
  it('encodes cwd into a safe path', () => {
    const root = projectSessionRoot('/tmp/.agent', '/home/user/project');
    expect(root).toContain('--home-user-project--');
    expect(root).toBe(join('/tmp/.agent', 'sessions', '--home-user-project--'));
  });

  it('handles cwd with special chars', () => {
    const root = projectSessionRoot('/tmp/.agent', '/tmp/a:b/c\\d');
    expect(root).toContain('--tmp-a-b-c-d--');
  });
});
