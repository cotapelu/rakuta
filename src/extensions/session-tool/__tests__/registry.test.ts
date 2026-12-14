/**
 * Registry persistence tests (saveToFile / loadFromFile round trip).
 *
 * `node:fs/promises` is faked in-memory: the real module writes to the user's
 * home directory, and a unit test must not.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const files = new Map<string, string>();
vi.mock('node:fs/promises', () => ({
  readFile: async (file: string) => {
    const value = files.get(file);
    if (value === undefined) throw new Error('ENOENT');
    return value;
  },
  writeFile: async (file: string, data: string) => {
    files.set(file, data);
  },
  mkdir: async () => {},
  default: {
    readFile: async (file: string) => {
      const value = files.get(file);
      if (value === undefined) throw new Error('ENOENT');
      return value;
    },
    writeFile: async (file: string, data: string) => {
      files.set(file, data);
    },
    mkdir: async () => {},
  },
}));

async function loadRegistry() {
  vi.resetModules();
  return import('../registry.js');
}

const FILE = '/tmp/registry-test.json';

describe('SessionRegistry persistence', () => {
  beforeEach(() => {
    files.clear();
    vi.resetModules();
  });

  it('round trips registered sessions through a file', async () => {
    const { SessionRegistry } = await loadRegistry();
    const registry = new SessionRegistry();

    registry.register('/sessions/a.jsonl', { name: 'alpha', tags: ['x'] });
    registry.register('/sessions/b.jsonl', { name: 'beta', parentId: null });

    await registry.saveToFile(FILE);
    expect(files.has(FILE)).toBe(true);

    const fresh = new SessionRegistry();
    expect(await fresh.loadFromFile(FILE)).toBe(true);

    const ids = fresh.list().map((m) => m.id);
    expect(ids).toHaveLength(2);
    const restored = fresh.list().find((m) => m.name === 'alpha')!;
    expect(restored.tags).toEqual(['x']);
    // registering the second session deactivated the first (single-active)
    expect(restored.state).toBe('inactive');
    expect(restored.isActive).toBe(false);
    // the newest session stays active across the round trip
    expect(fresh.getActive()?.name).toBe('beta');
    expect(fresh.getActive()?.state).toBe('active');
  });

  it('applies defaults for fields the file omits', async () => {
    const { SessionRegistry } = await loadRegistry();
    files.set(
      FILE,
      JSON.stringify({
        sessions: [{ id: 's1', filePath: '/f1', createdAt: '2026-01-02T03:04:05.000Z' }],
      }),
    );

    const registry = new SessionRegistry();
    expect(await registry.loadFromFile(FILE)).toBe(true);

    const meta = registry.list()[0];
    expect(meta.parentId).toBeNull();
    expect(meta.tags).toEqual([]);
    expect(meta.state).toBe('inactive');
    expect(meta.isActive).toBe(false);
    expect(meta.createdAt.toISOString()).toBe('2026-01-02T03:04:05.000Z');
  });

  it('restores the active session id when present', async () => {
    const { SessionRegistry } = await loadRegistry();
    files.set(
      FILE,
      JSON.stringify({
        activeSessionId: 's2',
        sessions: [
          { id: 's1', filePath: '/f1', createdAt: '2026-01-01T00:00:00.000Z', isActive: false },
          { id: 's2', filePath: '/f2', createdAt: '2026-01-01T00:00:00.000Z', isActive: true },
        ],
      }),
    );

    const registry = new SessionRegistry();
    await registry.loadFromFile(FILE);

    expect(registry.getActive()?.id).toBe('s2');
  });

  it('rejects a payload whose sessions is not an array', async () => {
    const { SessionRegistry } = await loadRegistry();
    files.set(FILE, JSON.stringify({ sessions: 'nope' }));

    const registry = new SessionRegistry();
    expect(await registry.loadFromFile(FILE)).toBe(false);
    expect(registry.list()).toHaveLength(0);
  });

  it('rejects a missing file (read failure)', async () => {
    const { SessionRegistry } = await loadRegistry();
    const registry = new SessionRegistry();

    expect(await registry.loadFromFile('/tmp/definitely-absent.json')).toBe(false);
  });

  it('rejects invalid JSON', async () => {
    const { SessionRegistry } = await loadRegistry();
    files.set(FILE, '{not json');

    const registry = new SessionRegistry();
    expect(await registry.loadFromFile(FILE)).toBe(false);
  });
});