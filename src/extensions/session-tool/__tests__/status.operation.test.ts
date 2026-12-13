import { describe, it, expect, vi } from 'vitest';
import { operationStatus } from '../operations/status.js';
import type { MultiSessionManager } from '../manager.js';

function meta(id: string, name: string): any {
  return { id, name, filePath: `/path/${id}`, isActive: false, tags: [], createdAt: new Date() };
}

function createMockManager(overrides: Partial<MultiSessionManager> = {}): MultiSessionManager {
  return {
    getActive: vi.fn(),
    getRoot: vi.fn(),
    getChildren: vi.fn(),
    getDiagnostics: vi.fn(),
    ...overrides,
  } as any as MultiSessionManager;
}

describe('operationStatus', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns status with active and root sessions', () => {
    const mgr = createMockManager({
      getActive: vi.fn(() => meta('active', 'Active')),
      getRoot: vi.fn(() => meta('root', 'Root')),
      getChildren: vi.fn(() => [meta('c1', 'Child1'), meta('c2', 'Child2')]),
      getDiagnostics: vi.fn(() => ({ totalSessions: 3, disposedCount: 0, historySize: 5 })),
    });

    const result = operationStatus(mgr);

    expect(mgr.getActive).toHaveBeenCalled();
    expect(mgr.getRoot).toHaveBeenCalled();
    expect(mgr.getChildren).toHaveBeenCalled();
    expect(mgr.getDiagnostics).toHaveBeenCalled();
    expect(result.content[0].text).toContain('Active Session: active ("Active")');
    expect(result.content[0].text).toContain('Root Session: root');
    expect(result.content[0].text).toContain('Total Sessions: 3');
    expect(result.content[0].text).toContain('Children: 2');
    expect(result.content[0].text).toContain('Disposed: 0');
    expect(result.content[0].text).toContain('History Entries: 5');
    expect(result.details.activeSession).toEqual({ id: 'active', name: 'Active', filePath: '/path/active' });
    expect(result.details.rootSession).toEqual({ id: 'root', name: 'Root', filePath: '/path/root' });
    expect(result.details.children).toEqual([{ id: 'c1', name: 'Child1' }, { id: 'c2', name: 'Child2' }]);
  });

  it('returns status with no active or root session', () => {
    const mgr = createMockManager({
      getActive: vi.fn(() => null),
      getRoot: vi.fn(() => null),
      getChildren: vi.fn(() => []),
      getDiagnostics: vi.fn(() => ({ totalSessions: 0, disposedCount: 0, historySize: 0 })),
    });

    const result = operationStatus(mgr);

    expect(result.content[0].text).toContain('Active Session: none');
    expect(result.content[0].text).toContain('Root Session: none');
    expect(result.content[0].text).toContain('Total Sessions: 0');
    expect(result.content[0].text).toContain('Children: 0');
    expect(result.details.activeSession).toBeNull();
    expect(result.details.rootSession).toBeNull();
    expect(result.details.children).toEqual([]);
  });

  it('handles active session without name', () => {
    const mgr = createMockManager({
      getActive: vi.fn(() => ({ id: 'anon', name: undefined, filePath: '/path/anon' })),
      getRoot: vi.fn(() => null),
      getChildren: vi.fn(() => []),
      getDiagnostics: vi.fn(() => ({ totalSessions: 1, disposedCount: 0, historySize: 0 })),
    });

    const result = operationStatus(mgr);

    expect(result.content[0].text).toContain('Active Session: anon ');
    expect(result.details.activeSession).toEqual({ id: 'anon', name: undefined, filePath: '/path/anon' });
  });
});
