import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * `operationCleanup` touches the real filesystem (readdir/stat/unlink of the
 * session directory), so the fs promises module is mocked. The mock functions
 * live in `vi.hoisted` so the references stay stable across module
 * re-evaluation — a plain `vi.mock` factory loses its implementations when a
 * test re-imports the module under test (Cycle 30 lesson).
 */
const fsMock = vi.hoisted(() => ({
  readdir: vi.fn(),
  stat: vi.fn(),
  unlink: vi.fn(),
  mkdir: vi.fn(),
}));

vi.mock('node:fs/promises', () => ({ default: fsMock, ...fsMock }));

const { operationCleanup } = await import('../operations/cleanup.js');
type CleanupParams = { olderThanDays?: number; keepCount?: number; dryRun?: boolean };

const DAY_MS = 24 * 60 * 60 * 1000;

/** One directory entry as `readdir(..., { withFileTypes: true })` reports it. */
function dirent(name: string, isFile = true) {
  return { name, isFile: () => isFile };
}

function stat(mtimeMs: number, size = 10) {
  return { mtime: new Date(mtimeMs), size };
}

/** Manager stub: cleanup only needs `getRuntime()` (and `recordCleanup`). */
function createMockManager(overrides: Record<string, unknown> = {}): any {
  return {
    getRuntime: vi.fn(() => ({ services: { sessionManager: { dir: '/sessions' } } })),
    recordCleanup: vi.fn(),
    ...overrides,
  };
}

/** Wire readdir/stat so each named file gets the given age in days. */
function givenSessionFiles(files: Record<string, number>) {
  const names = Object.keys(files);
  fsMock.readdir.mockResolvedValue(names.map((n) => dirent(n)));
  fsMock.stat.mockImplementation(async (file: string) => {
    const name = String(file).split('/').pop() ?? '';
    return stat(Date.now() - (files[name] ?? 0) * DAY_MS);
  });
}

describe('operationCleanup', () => {
  beforeEach(() => {
    fsMock.readdir.mockReset();
    fsMock.stat.mockReset();
    fsMock.unlink.mockReset();
    fsMock.unlink.mockResolvedValue(undefined);
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
  });

  it('rejects a runtime with no session manager', async () => {
    const mgr = createMockManager({ getRuntime: vi.fn(() => ({ services: {} })) });

    await expect(operationCleanup(mgr, {})).rejects.toThrow('Session manager not available');
  });

  it('rejects a session manager that exposes no directory', async () => {
    const mgr = createMockManager({
      getRuntime: vi.fn(() => ({ services: { sessionManager: {} } })),
    });

    await expect(operationCleanup(mgr, {})).rejects.toThrow('Cannot determine session directory');
  });

  it('accepts the alternative sessionDir property', async () => {
    givenSessionFiles({});
    const mgr = createMockManager({
      getRuntime: vi.fn(() => ({ services: { sessionManager: { sessionDir: '/other' } } })),
    });

    const result = await operationCleanup(mgr, {});

    expect(fsMock.readdir).toHaveBeenCalledWith('/other', { withFileTypes: true });
    expect(result.details).toMatchObject({ operation: 'cleanup', filesConsidered: 0 });
  });

  it('only considers .jsonl files, never directories', async () => {
    fsMock.readdir.mockResolvedValue([
      dirent('a.jsonl'),
      dirent('notes.txt'),
      dirent('sub', false),
    ]);
    fsMock.stat.mockResolvedValue(stat(Date.now()));

    const result = await operationCleanup(createMockManager(), {});

    expect(result.details.filesConsidered).toBe(1);
    expect(fsMock.stat).toHaveBeenCalledTimes(1);
  });

  it('dry-run reports what it would delete without unlinking', async () => {
    givenSessionFiles({ 'old.jsonl': 90, 'new.jsonl': 1 });

    const result = await operationCleanup(createMockManager(), { dryRun: true, keepCount: 0 });

    expect(fsMock.unlink).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain('🧹 Cleanup dry-run: would delete 2 session files');
    expect(result.details).toMatchObject({
      operation: 'cleanup',
      dryRun: true,
      filesAffected: 2,
      // Selection order is oldest-first (files are sorted by mtime ascending),
      // so an operator reading the report deletes in age order.
      deletedFiles: ['old.jsonl', 'new.jsonl'],
    });
    expect(result.details.filesToDelete).toBe(2);
    expect(result.details.filesDeleted).toBeUndefined();
  });

  it('keepCount protects the most recent files', async () => {
    givenSessionFiles({ 'a.jsonl': 30, 'b.jsonl': 20, 'c.jsonl': 10 });

    const result = await operationCleanup(createMockManager(), { dryRun: true, keepCount: 2 });

    expect(result.details.deletedFiles).toEqual(['a.jsonl']);
  });

  it('olderThanDays deletes an aged file even inside the keepCount window', async () => {
    givenSessionFiles({ 'a.jsonl': 10, 'b.jsonl': 45, 'c.jsonl': 90 });

    const result = await operationCleanup(createMockManager(), { dryRun: true, keepCount: 100, olderThanDays: 30 });

    expect(result.details.deletedFiles).toEqual(['c.jsonl', 'b.jsonl']);
  });

  it('deletes and records the stats when not a dry run', async () => {
    givenSessionFiles({ 'old.jsonl': 90, 'new.jsonl': 1 });
    const mgr = createMockManager();

    const result = await operationCleanup(mgr, { keepCount: 0 });

    expect(fsMock.unlink).toHaveBeenCalledTimes(2);
    expect(mgr.recordCleanup).toHaveBeenCalledWith(2);
    expect(result.content[0].text).toContain('✅ Cleanup complete: deleted 2 session files');
    expect(result.details).toMatchObject({ dryRun: false, filesDeleted: 2 });
    expect(result.details.filesToDelete).toBeUndefined();
  });

  it('never deletes the same file twice (deduplicated selection)', async () => {
    givenSessionFiles({ 'a.jsonl': 90, 'b.jsonl': 90, 'c.jsonl': 90 });

    const result = await operationCleanup(createMockManager(), { keepCount: 0 });

    expect(result.details.deletedFiles).toHaveLength(3);
    expect(new Set(result.details.deletedFiles).size).toBe(3);
  });

  it('survives an unlink failure and still reports the selection', async () => {
    givenSessionFiles({ 'old.jsonl': 90 });
    fsMock.unlink.mockRejectedValue(new Error('EBUSY'));
    const mgr = createMockManager();

    const result = await operationCleanup(mgr, { keepCount: 0 });

    expect(result.isError).toBeUndefined();
    expect(mgr.recordCleanup).toHaveBeenCalledWith(1);
    expect(result.details.deletedFiles).toEqual(['old.jsonl']);
  });

  it('skips recordCleanup when the manager does not implement it', async () => {
    givenSessionFiles({});
    const mgr = createMockManager({ recordCleanup: undefined });

    const result = await operationCleanup(mgr, {});

    expect(result.details.filesAffected).toBe(0);
  });

  it('uses the documented defaults (30 days, keep 100)', async () => {
    givenSessionFiles({});

    const result = await operationCleanup(createMockManager(), {});

    expect(result.content[0].text).toContain('older than 30 days, keep most recent 100');
  });
});