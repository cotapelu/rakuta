import { describe, it, expect, vi } from 'vitest';
import { operationCreate } from '../operations/create.js';
import type { MultiSessionManager } from '../manager.js';

function meta(id: string, name: string): any {
  return {
    id,
    name,
    filePath: `/path/${id}`,
    isActive: false,
    tags: [],
    parentId: undefined,
    state: 'active',
    createdAt: new Date(),
  };
}

function createMockManager(overrides: Partial<MultiSessionManager> = {}): MultiSessionManager {
  return {
    createChild: vi.fn(),
    ...overrides,
  } as any as MultiSessionManager;
}

describe('operationCreate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates child session with name and tags', async () => {
    const mgr = createMockManager({
      createChild: vi.fn(() => meta('s1', 'My Session')),
    });

    const result = await operationCreate(mgr, { name: 'My Session', tags: ['tag1', 'tag2'] });

    expect(mgr.createChild).toHaveBeenCalledWith({
      name: 'My Session',
      tags: ['tag1', 'tag2'],
    });
    expect(result.content[0].text).toContain('Created new child session');
    expect(result.details).toEqual({
      operation: 'create',
      sessionId: 's1',
      name: 'My Session',
      tags: [],
      filePath: '/path/s1',
      parentId: undefined,
      state: 'active',
    });
  });

  it('creates child session without name', async () => {
    const mgr = createMockManager({
      createChild: vi.fn(() => meta('s2', 'Untitled')),
    });

    const result = await operationCreate(mgr, {});

    expect(mgr.createChild).toHaveBeenCalledWith({
      name: undefined,
      tags: undefined,
    });
    expect(result.content[0].text).toContain('Created new child session');
    expect(result.details.sessionId).toBe('s2');
  });

  it('creates child session without tags', async () => {
    const mgr = createMockManager({
      createChild: vi.fn(() => meta('s3', 'No Tags')),
    });

    const result = await operationCreate(mgr, { name: 'No Tags' });

    expect(mgr.createChild).toHaveBeenCalledWith({
      name: 'No Tags',
      tags: undefined,
    });
    expect(result.details.tags).toEqual([]);
  });
});
