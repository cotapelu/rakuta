import { describe, it, expect, vi, beforeEach } from 'vitest';
import { operationTag } from '../operations/tag.js';
import { operationList } from '../operations/list.js';
import type { MultiSessionManager } from '../manager.js';
import type { SessionMetadata } from '../registry.js';

function meta(id: string, name: string, overrides: Partial<SessionMetadata> = {}): any {
  return {
    id,
    name,
    filePath: `/path/${id}`,
    isActive: false,
    tags: [],
    createdAt: new Date(),
    ...overrides,
  };
}

function createMockManager(overrides: Partial<MultiSessionManager> = {}): MultiSessionManager {
  return {
    getActive: vi.fn(),
    addTags: vi.fn(),
    removeTags: vi.fn(),
    list: vi.fn(() => []),
    ...overrides,
  } as any as MultiSessionManager;
}

describe('operationTag', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('adds tags to the explicit session', () => {
    const mgr = createMockManager({
      addTags: vi.fn(() => meta('s1', 'One', { tags: ['a', 'b'] })),
    });

    const result = operationTag(mgr, { sessionId: 's1', tags: ['a', 'b'], tagAction: 'add' });

    expect(mgr.addTags).toHaveBeenCalledWith('s1', 'a', 'b');
    expect(result.content[0].text).toContain('Added tags a, b');
    expect(result.content[0].text).toContain('Current tags: a, b');
    expect(result.details).toEqual({ operation: 'tag', action: 'add', sessionId: 's1', tags: ['a', 'b'] });
  });

  it('removes tags from the active session when sessionId omitted', () => {
    const mgr = createMockManager({
      getActive: vi.fn(() => meta('active', 'Active')),
      removeTags: vi.fn(() => meta('active', 'Active', { tags: ['keep'] })),
    });

    const result = operationTag(mgr, { tags: ['drop'], tagAction: 'remove' });

    expect(mgr.removeTags).toHaveBeenCalledWith('active', 'drop');
    expect(result.content[0].text).toContain('Removed tags drop');
  });

  it('reports "(none)" when the session ends with no tags', () => {
    const mgr = createMockManager({
      // removing the last tag leaves the session with none
      removeTags: vi.fn(() => meta('s1', 'One', { tags: [] })),
    });

    const result = operationTag(mgr, { sessionId: 's1', tags: ['last'], tagAction: 'remove' });

    expect(result.content[0].text).toContain('Current tags: (none)');
  });

  it('throws when no sessionId and no active session', () => {
    const mgr = createMockManager({ getActive: vi.fn(() => null) });

    expect(() => operationTag(mgr, { tags: ['a'], tagAction: 'add' }))
      .toThrow('No active session and no sessionId provided');
  });

  it('throws when tags are missing or empty', () => {
    const mgr = createMockManager({ getActive: vi.fn(() => meta('a', 'A')) });

    expect(() => operationTag(mgr, { sessionId: 'a', tagAction: 'add' }))
      .toThrow('Tags are required for tag operation');
    expect(() => operationTag(mgr, { sessionId: 'a', tags: [], tagAction: 'add' }))
      .toThrow('Tags are required for tag operation');
  });

  it('throws when tagAction is missing', () => {
    const mgr = createMockManager({ getActive: vi.fn(() => meta('a', 'A')) });

    expect(() => operationTag(mgr, { sessionId: 'a', tags: ['x'] }))
      .toThrow('tagAction (add or remove) is required');
  });

  it('throws when the session is not found (manager returns null)', () => {
    const mgr = createMockManager({
      addTags: vi.fn(() => null),
      removeTags: vi.fn(() => null),
    });

    expect(() => operationTag(mgr, { sessionId: 'missing', tags: ['a'], tagAction: 'add' }))
      .toThrow('Session not found: missing');
    expect(() => operationTag(mgr, { sessionId: 'missing', tags: ['a'], tagAction: 'remove' }))
      .toThrow('Session not found: missing');
  });
});

describe('operationList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const three = () => [
    meta('old', 'Zulu', { createdAt: new Date('2026-01-01'), isActive: false }),
    meta('mid', 'alpha', { createdAt: new Date('2026-02-01'), isActive: true }),
    meta('new', 'mike', { createdAt: new Date('2026-03-01'), isActive: false }),
  ];

  it('lists newest first by default', () => {
    const mgr = createMockManager({ list: vi.fn(() => three()) });

    const { sessions } = operationList(mgr, {});

    expect(sessions.map((s) => s.id)).toEqual(['new', 'mid', 'old']);
    expect(mgr.list).toHaveBeenCalledWith({ includeDisposed: false });
  });

  it('includes disposed sessions for filterState=all', () => {
    const mgr = createMockManager({ list: vi.fn(() => three()) });

    operationList(mgr, { filterState: 'all' });

    expect(mgr.list).toHaveBeenCalledWith({ includeDisposed: true });
  });

  it('filters by active/inactive', () => {
    const mgr = createMockManager({ list: vi.fn(() => three()) });

    expect(operationList(mgr, { filterState: 'active' }).sessions.map((s) => s.id)).toEqual(['mid']);
    expect(operationList(mgr, { filterState: 'inactive' }).sessions.map((s) => s.id)).toEqual(['new', 'old']);
  });

  it('sorts by name (locale compare, unnamed last-ish)', () => {
    const mgr = createMockManager({
      list: vi.fn(() => [meta('a', 'Zulu'), meta('b', 'alpha'), meta('c', '')]),
    });

    const { sessions } = operationList(mgr, { sortBy: 'name' });

    expect(sessions.map((s) => s.name)).toEqual(['', 'alpha', 'Zulu']);
  });

  it('sorts by id', () => {
    const mgr = createMockManager({ list: vi.fn(() => [meta('c', ''), meta('a', ''), meta('b', '')]) });

    const { sessions } = operationList(mgr, { sortBy: 'id' });

    expect(sessions.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });

  it('applies a positive limit and ignores zero/negative', () => {
    const mgr = createMockManager({ list: vi.fn(() => three()) });

    expect(operationList(mgr, { limit: 2 }).sessions).toHaveLength(2);
    expect(operationList(mgr, { limit: 0 }).sessions).toHaveLength(3);
    expect(operationList(mgr, { limit: -1 }).sessions).toHaveLength(3);
  });
});