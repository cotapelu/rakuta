import { describe, it, expect, vi } from 'vitest';
import { operationList } from '../operations/list.js';
import type { SessionMetadata } from '../registry.js';
import type { MultiSessionManager } from '../manager.js';

function meta(overrides: Partial<SessionMetadata> = {}): SessionMetadata {
  return {
    id: 's1',
    filePath: '/sessions/s1.jsonl',
    parentId: null,
    createdAt: new Date('2026-01-02T00:00:00.000Z'),
    name: undefined,
    tags: [],
    state: 'active' as never,
    isActive: false,
    ...overrides,
  } as SessionMetadata;
}

/** Manager stub: `operationList` only reads `list()`. */
function mgrReturning(sessions: SessionMetadata[]): MultiSessionManager {
  return { list: vi.fn(() => sessions) } as unknown as MultiSessionManager;
}

const params = (overrides: Record<string, unknown> = {}) =>
  overrides as Parameters<typeof operationList>[1];

describe('operationList — filtering', () => {
  it('returns everything when no filter is given', () => {
    const sessions = [meta({ id: 'a', isActive: true }), meta({ id: 'b' })];

    expect(operationList(mgrReturning(sessions), params()).sessions).toHaveLength(2);
  });

  it('passes includeDisposed only for the "all" filter', () => {
    const list = vi.fn(() => [meta()]);
    const mgr = { list } as unknown as MultiSessionManager;

    operationList(mgr, params({ filterState: 'all' }));
    expect(list).toHaveBeenCalledWith({ includeDisposed: true });

    operationList(mgr, params({ filterState: 'active' }));
    expect(list).toHaveBeenLastCalledWith({ includeDisposed: false });
  });

  it('keeps only the active sessions for the "active" filter', () => {
    const sessions = [meta({ id: 'a', isActive: true }), meta({ id: 'b', isActive: false })];

    const result = operationList(mgrReturning(sessions), params({ filterState: 'active' }));

    expect(result.sessions.map((s) => s.id)).toEqual(['a']);
  });

  it('keeps only the inactive sessions for the "inactive" filter', () => {
    const sessions = [meta({ id: 'a', isActive: true }), meta({ id: 'b', isActive: false })];

    const result = operationList(mgrReturning(sessions), params({ filterState: 'inactive' }));

    expect(result.sessions.map((s) => s.id)).toEqual(['b']);
  });

  it('treats an unknown filter as no filter', () => {
    const sessions = [meta({ id: 'a', isActive: true }), meta({ id: 'b' })];

    const result = operationList(mgrReturning(sessions), params({ filterState: 'whatever' as never }));

    expect(result.sessions).toHaveLength(2);
  });
});

describe('operationList — sorting', () => {
  it('sorts newest first by default', () => {
    const sessions = [
      meta({ id: 'old', createdAt: new Date('2026-01-01T00:00:00.000Z') }),
      meta({ id: 'new', createdAt: new Date('2026-06-01T00:00:00.000Z') }),
    ];

    const result = operationList(mgrReturning(sessions), params());

    expect(result.sessions.map((s) => s.id)).toEqual(['new', 'old']);
  });

  it('sorts by name, treating an unnamed session as an empty string', () => {
    const sessions = [
      meta({ id: 'c', name: 'Charlie' }),
      meta({ id: 'anon' }),
      meta({ id: 'a', name: 'Alpha' }),
    ];

    const result = operationList(mgrReturning(sessions), params({ sortBy: 'name' }));

    expect(result.sessions.map((s) => s.id)).toEqual(['anon', 'a', 'c']);
  });

  it('sorts by id', () => {
    const sessions = [meta({ id: 'z' }), meta({ id: 'a' }), meta({ id: 'm' })];

    const result = operationList(mgrReturning(sessions), params({ sortBy: 'id' }));

    expect(result.sessions.map((s) => s.id)).toEqual(['a', 'm', 'z']);
  });

  it('honours the explicit "created" key as newest-first too', () => {
    const sessions = [
      meta({ id: 'old', createdAt: new Date('2026-01-01T00:00:00.000Z') }),
      meta({ id: 'new', createdAt: new Date('2026-06-01T00:00:00.000Z') }),
    ];

    const result = operationList(mgrReturning(sessions), params({ sortBy: 'created' }));

    expect(result.sessions.map((s) => s.id)).toEqual(['new', 'old']);
  });
});

describe('operationList — limit', () => {
  it('slices to the requested limit', () => {
    const sessions = [meta({ id: 'a' }), meta({ id: 'b' }), meta({ id: 'c' })];

    const result = operationList(mgrReturning(sessions), params({ limit: 2 }));

    expect(result.sessions.map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('ignores a zero or negative limit', () => {
    const sessions = [meta({ id: 'a' }), meta({ id: 'b' })];

    expect(operationList(mgrReturning(sessions), params({ limit: 0 })).sessions).toHaveLength(2);
    expect(operationList(mgrReturning(sessions), params({ limit: -3 })).sessions).toHaveLength(2);
  });

  it('applies the limit AFTER the sort, not before', () => {
    const sessions = [
      meta({ id: 'old', createdAt: new Date('2026-01-01T00:00:00.000Z') }),
      meta({ id: 'new', createdAt: new Date('2026-06-01T00:00:00.000Z') }),
    ];

    const result = operationList(mgrReturning(sessions), params({ limit: 1 }));

    expect(result.sessions.map((s) => s.id)).toEqual(['new']);
  });
});