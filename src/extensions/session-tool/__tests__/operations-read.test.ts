import { describe, it, expect, vi } from 'vitest';
import { operationInfo } from '../operations/info.js';
import { operationTree } from '../operations/tree.js';
import { operationDelete } from '../operations/delete.js';
import { operationHistory } from '../operations/history.js';
import { operationExport } from '../operations/export.js';
import type { MultiSessionManager } from '../manager.js';

const CREATED_AT = new Date('2026-01-02T03:04:05.000Z');

function meta(overrides: Record<string, unknown> = {}): any {
  return {
    id: 's1',
    name: 'My Session',
    filePath: '/sessions/s1.jsonl',
    isActive: false,
    tags: [],
    parentId: undefined,
    state: 'active',
    createdAt: CREATED_AT,
    ...overrides,
  };
}

/** Manager stub: only the members these five operations read. */
function createMockManager(overrides: Record<string, unknown> = {}): MultiSessionManager {
  return {
    getActive: vi.fn(() => undefined),
    get: vi.fn(() => meta()),
    getRegistry: vi.fn(() => ({ getChildren: vi.fn(() => []) })),
    dispose: vi.fn(async () => {}),
    getHistory: vi.fn(() => []),
    getTree: vi.fn(() => ({ roots: [] })),
    getRoot: vi.fn(() => undefined),
    ...overrides,
  } as any as MultiSessionManager;
}

describe('operationInfo', () => {
  it('renders the human block and the structured payload', () => {
    const mgr = createMockManager();

    const result = operationInfo(mgr, { sessionId: 's1' });

    expect(result.content[0].text).toContain('ID: s1');
    expect(result.content[0].text).toContain('Tags: (none)');
    expect(result.content[0].text).toContain('Parent: (none)');
    expect(result.details).toEqual({
      operation: 'info',
      session: {
        id: 's1',
        name: 'My Session',
        state: 'active',
        isActive: false,
        tags: [],
        filePath: '/sessions/s1.jsonl',
        parentId: undefined,
        createdAt: CREATED_AT.toISOString(),
        childCount: 0,
      },
    });
  });

  it('falls back to the active session and counts its children', () => {
    const mgr = createMockManager({
      getActive: vi.fn(() => meta({ id: 'active-1', isActive: true })),
      get: vi.fn(() => meta({ id: 'active-1', tags: ['a'], parentId: 'root', isActive: true })),
      getRegistry: vi.fn(() => ({ getChildren: vi.fn(() => [{}, {}]) })),
    });

    const result = operationInfo(mgr, {});

    expect(mgr.get).toHaveBeenCalledWith('active-1');
    expect(result.content[0].text).toContain('Tags: a');
    expect(result.content[0].text).toContain('Parent: root');
    expect(result.details.session.childCount).toBe(2);
  });

  it('rejects a call with neither an active session nor an id', () => {
    const mgr = createMockManager();

    expect(() => operationInfo(mgr, {})).toThrow('No active session and no sessionId provided');
  });

  it('rejects an unknown session id', () => {
    const mgr = createMockManager({ get: vi.fn(() => undefined) });

    expect(() => operationInfo(mgr, { sessionId: 'missing' })).toThrow('Session not found: missing');
  });
});

describe('operationTree', () => {
  it('renders the root header, the tree lines and the node count', () => {
    const roots = [
      { session: meta({ id: 'root' }), children: [{ session: meta({ id: 'child' }), children: [] }] },
    ];
    const mgr = createMockManager({
      getTree: vi.fn(() => ({ roots })),
      getRoot: vi.fn(() => meta({ id: 'root', name: 'Root Session' })),
    });

    const result = operationTree(mgr);

    expect(result.content[0].text).toContain('Root: root "Root Session"');
    expect(result.content[0].text).toContain('root "My Session"');
    expect(result.details).toEqual({ operation: 'tree', rootId: 'root', totalNodes: 2 });
  });

  it('omits the root header when there is no root session', () => {
    const mgr = createMockManager({ getTree: vi.fn(() => ({ roots: [] })) });

    const result = operationTree(mgr);

    expect(result.content[0].text).not.toContain('Root:');
    expect(result.details).toEqual({ operation: 'tree', rootId: undefined, totalNodes: 0 });
  });
});

describe('operationDelete', () => {
  it('disposes the requested session and reports the disk note', async () => {
    const mgr = createMockManager();

    const result = await operationDelete(mgr, { sessionId: 's1' });

    expect(mgr.dispose).toHaveBeenCalledWith('s1');
    expect(result.content[0].text).toContain('🗑️ Deleted session from registry: s1');
    expect(result.content[0].text).toContain('session file remains on disk');
    expect(result.details).toEqual({ operation: 'delete', sessionId: 's1' });
  });

  it('falls back to the active session id', async () => {
    const mgr = createMockManager({ getActive: vi.fn(() => meta({ id: 'active-1' })) });

    await operationDelete(mgr, {});

    expect(mgr.dispose).toHaveBeenCalledWith('active-1');
  });

  it('rejects a call with no resolvable session', async () => {
    const mgr = createMockManager();

    await expect(operationDelete(mgr, {})).rejects.toThrow('No active session and no sessionId provided');
    expect(mgr.dispose).not.toHaveBeenCalled();
  });
});

describe('operationHistory', () => {
  it('lists the entries and mirrors them into the details payload', () => {
    const entries = [
      { timestamp: new Date('2026-01-02T03:04:05.000Z'), operation: 'create', sessionId: 's1', details: { name: 'x' } },
    ];
    const mgr = createMockManager({ getHistory: vi.fn(() => entries) });

    const result = operationHistory(mgr, {});

    expect(mgr.getHistory).toHaveBeenCalledWith(20);
    expect(result.content[0].text).toContain('📜 Operation History (last 1 entries)');
    expect(result.content[0].text).toContain('[create] s1 - {"name":"x"}');
    expect(result.details.count).toBe(1);
    expect(result.details.entries[0].timestamp).toBe('2026-01-02T03:04:05.000Z');
  });

  it('honours an explicit limit and reports an empty history', () => {
    const mgr = createMockManager();

    const result = operationHistory(mgr, { limit: 5 });

    expect(mgr.getHistory).toHaveBeenCalledWith(5);
    expect(result.details.count).toBe(0);
    expect(result.details.entries).toEqual([]);
  });
});

describe('operationExport', () => {
  it('derives a safe file name from the session name', () => {
    const mgr = createMockManager({ get: vi.fn(() => meta({ name: 'My Session!' })) });
    const now = vi.spyOn(Date, 'now').mockReturnValue(1700000000000);

    const result = operationExport(mgr, { sessionId: 's1' });

    expect(result.details).toEqual({
      operation: 'export',
      sessionId: 's1',
      format: 'json',
      path: 'session-my_session_-1700000000000.json',
    });
    expect(result.content[0].text).toContain('not yet fully implemented');
    now.mockRestore();
  });

  it('falls back to the session id when the name is empty', () => {
    const mgr = createMockManager({ get: vi.fn(() => meta({ name: undefined })) });
    const now = vi.spyOn(Date, 'now').mockReturnValue(1700000000000);

    const result = operationExport(mgr, { sessionId: 's1' });

    expect(result.details.path).toBe('session-s1-1700000000000.json');
    now.mockRestore();
  });

  it('honours an explicit format and path', () => {
    const mgr = createMockManager();

    const result = operationExport(mgr, { sessionId: 's1', exportFormat: 'html', exportPath: '/tmp/out.html' });

    expect(result.details).toEqual({
      operation: 'export',
      sessionId: 's1',
      format: 'html',
      path: '/tmp/out.html',
    });
  });

  it('rejects a call with no resolvable session', () => {
    const mgr = createMockManager();

    expect(() => operationExport(mgr, {})).toThrow('No active session and no sessionId provided');
  });

  it('rejects an unknown session id', () => {
    const mgr = createMockManager({ get: vi.fn(() => undefined) });

    expect(() => operationExport(mgr, { sessionId: 'missing' })).toThrow('Session not found: missing');
  });
});