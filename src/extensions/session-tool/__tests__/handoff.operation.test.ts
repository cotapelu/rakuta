import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The handoff operations read and write the child bus files on disk, so the fs
 * promises module is mocked. The mock functions live in `vi.hoisted` so the
 * references stay stable across module re-evaluation (Cycle 30 lesson).
 */
const fsMock = vi.hoisted(() => ({
  mkdir: vi.fn(),
  writeFile: vi.fn(),
  readFile: vi.fn(),
}));

vi.mock('node:fs/promises', () => ({ default: fsMock, ...fsMock }));

const handoff = await import('../operations/handoff.js');
const { operationPrepareChild, operationChildRead, operationChildWrite, operationParentRead, operationCompleteChild } = handoff;

function jsonlName(file: string): string {
  return String(file).split('/').pop() ?? '';
}

/** Everything the handoff operations read off the manager. */
function createMockManager(overrides: Record<string, unknown> = {}): any {
  return {
    getActive: vi.fn(() => ({ id: 'child-1', name: 'Child Session' })),
    get: vi.fn(() => ({ id: 'child-1', name: 'Child Session' })),
    createChild: vi.fn(async () => ({ id: 'child-1', name: 'Child Session' })),
    addTags: vi.fn(),
    ...overrides,
  };
}

describe('operationPrepareChild', () => {
  beforeEach(() => {
    fsMock.mkdir.mockReset();
    fsMock.writeFile.mockReset();
    fsMock.readFile.mockReset();
    fsMock.mkdir.mockResolvedValue(undefined);
    fsMock.writeFile.mockResolvedValue(undefined);
  });

  it('requires a mission in the contract', async () => {
    const mgr = createMockManager();

    await expect(
      operationPrepareChild(mgr, { contract: {} as any })
    ).rejects.toThrow('contract.mission is required for prepare_child');
    expect(mgr.createChild).not.toHaveBeenCalled();
  });

  it('writes the contract and the pending status for the new child', async () => {
    const mgr = createMockManager();

    const result = await operationPrepareChild(mgr, {
      name: 'Child Session',
      tags: ['extra'],
      contract: {
        mission: 'analyze auth',
        allowedFiles: ['src/auth/*'],
        outputPath: '/tmp/out.md',
        doneCriteria: ['contract verified'],
      },
    });

    expect(mgr.createChild).toHaveBeenCalledWith({ name: 'Child Session', tags: ['child', 'handoff', 'extra'] });
    expect(fsMock.mkdir).toHaveBeenCalledTimes(1);
    expect(fsMock.writeFile).toHaveBeenCalledTimes(2);

    const [busPath, busContent] = fsMock.writeFile.mock.calls[0];
    expect(String(busPath)).toContain('child-1');
    expect(String(busContent)).toContain('# Contract for Child Session');
    expect(String(busContent)).toContain('SessionID: child-1');
    expect(String(busContent)).toContain('analyze auth');
    expect(String(busContent)).toContain('- src/auth/*');
    expect(String(busContent)).toContain('- contract verified');
    expect(String(busContent)).toContain('/tmp/out.md');

    const [statusPath, statusContent] = fsMock.writeFile.mock.calls[1];
    expect(String(statusPath)).toContain('child-1');
    expect(JSON.parse(String(statusContent))).toMatchObject({ status: 'pending', mission: 'analyze auth' });

    expect(result.content[0].text).toContain('Prepared child child-1 (Child Session)');
    expect(result.details).toMatchObject({
      operation: 'prepare_child',
      sessionId: 'child-1',
      outputPath: '/tmp/out.md',
    });
  });

  it('renders the "(none)" placeholder for omitted contract lists', async () => {
    const mgr = createMockManager();

    await operationPrepareChild(mgr, { contract: { mission: 'm' } as any });

    const busContent = String(fsMock.writeFile.mock.calls[0][1]);
    expect(busContent).toContain('## Allowed Files\n(none)');
    expect(busContent).toContain('## Done Criteria\n(none)');
    expect(busContent).toContain('# Contract for child');
  });
});

describe('operationChildRead', () => {
  beforeEach(() => {
    fsMock.readFile.mockReset();
  });

  it('reads the contract of the active session', async () => {
    fsMock.readFile.mockResolvedValue('# Contract body');
    const mgr = createMockManager();

    const result = await operationChildRead(mgr, {});

    expect(fsMock.readFile).toHaveBeenCalledTimes(1);
    expect(String(fsMock.readFile.mock.calls[0][0])).toContain('child-1');
    expect(result.content[0].text).toBe('# Contract body');
    expect(result.details).toMatchObject({ operation: 'child_read', sessionId: 'child-1' });
  });

  it('reads an explicit session id', async () => {
    fsMock.readFile.mockResolvedValue('body');
    const mgr = createMockManager();

    await operationChildRead(mgr, { sessionId: 'other' });

    expect(String(fsMock.readFile.mock.calls[0][0])).toContain('other');
  });

  it('explains a missing contract instead of leaking the fs error', async () => {
    fsMock.readFile.mockRejectedValue(new Error('ENOENT'));
    const mgr = createMockManager();

    await expect(operationChildRead(mgr, {})).rejects.toThrow(
      'Contract not found for session child-1. Did you use prepare_child?'
    );
  });

  it('requires an active session', async () => {
    const mgr = createMockManager({ getActive: vi.fn(() => undefined) });

    await expect(operationChildRead(mgr, {})).rejects.toThrow('No active session');
  });
});

describe('operationChildWrite', () => {
  beforeEach(() => {
    fsMock.mkdir.mockReset();
    fsMock.writeFile.mockReset();
    fsMock.mkdir.mockResolvedValue(undefined);
    fsMock.writeFile.mockResolvedValue(undefined);
  });

  it('requires content', async () => {
    const mgr = createMockManager();

    await expect(operationChildWrite(mgr, { content: '' })).rejects.toThrow(
      'content is required for child_write'
    );
    expect(fsMock.writeFile).not.toHaveBeenCalled();
  });

  it('must be called from inside the child session', async () => {
    const mgr = createMockManager({ getActive: vi.fn(() => undefined) });

    await expect(operationChildWrite(mgr, { content: 'x' })).rejects.toThrow(
      'No active session - child_write must be called from within child session'
    );
  });

  it('writes the output, the completed status and tags the session', async () => {
    const mgr = createMockManager();

    const result = await operationChildWrite(mgr, { content: 'the output', checkpoint: 'half way' });

    expect(fsMock.mkdir).toHaveBeenCalledTimes(1);
    expect(fsMock.writeFile).toHaveBeenCalledTimes(2);
    expect(String(fsMock.writeFile.mock.calls[0][1])).toBe('the output');
    expect(JSON.parse(String(fsMock.writeFile.mock.calls[1][1]))).toMatchObject({
      status: 'completed',
      lastCheckpoint: 'half way',
    });
    expect(mgr.addTags).toHaveBeenCalledWith('child-1', 'completed');
    expect(result.details).toMatchObject({ operation: 'child_write', sessionId: 'child-1' });
  });

  it('records a null checkpoint when none is given', async () => {
    const mgr = createMockManager();

    await operationChildWrite(mgr, { content: 'x' });

    expect(JSON.parse(String(fsMock.writeFile.mock.calls[1][1])).lastCheckpoint).toBeNull();
  });
});

describe('operationParentRead', () => {
  beforeEach(() => {
    fsMock.readFile.mockReset();
  });

  it('requires a session id', async () => {
    const mgr = createMockManager();

    await expect(operationParentRead(mgr, { sessionId: '' })).rejects.toThrow(
      'sessionId is required for parent_read'
    );
  });

  it('rejects an unknown session before touching the bus', async () => {
    const mgr = createMockManager({ get: vi.fn(() => undefined) });

    await expect(operationParentRead(mgr, { sessionId: 'ghost' })).rejects.toThrow('Session not found: ghost');
    expect(fsMock.readFile).not.toHaveBeenCalled();
  });

  it('returns the output and the parsed status', async () => {
    fsMock.readFile.mockImplementation(async (file: string) =>
      jsonlName(file).includes('status') ? '{"status":"completed"}' : 'the child output'
    );
    const mgr = createMockManager();

    const result = await operationParentRead(mgr, { sessionId: 'child-1' });

    expect(result.content[0].text).toContain('the child output');
    expect(result.content[0].text).toContain('"status":"completed"');
    expect(result.details).toMatchObject({
      operation: 'parent_read',
      sessionId: 'child-1',
      output: 'the child output',
      status: { status: 'completed' },
    });
  });

  it('explains an incomplete child instead of leaking the fs error', async () => {
    fsMock.readFile.mockRejectedValue(new Error('ENOENT'));
    const mgr = createMockManager();

    await expect(operationParentRead(mgr, { sessionId: 'child-1' })).rejects.toThrow(
      'Output or status not found for session child-1. Child may not have completed.'
    );
  });
});

describe('operationCompleteChild', () => {
  beforeEach(() => {
    fsMock.writeFile.mockReset();
    fsMock.writeFile.mockResolvedValue(undefined);
  });

  it('marks the active child completed', async () => {
    const mgr = createMockManager();

    const result = await operationCompleteChild(mgr, {});

    expect(JSON.parse(String(fsMock.writeFile.mock.calls[0][1]))).toMatchObject({ status: 'completed' });
    expect(mgr.addTags).toHaveBeenCalledWith('child-1', 'completed');
    expect(result.details).toMatchObject({ operation: 'complete_child', sessionId: 'child-1' });
  });

  it('marks an explicit session completed', async () => {
    const mgr = createMockManager({ getActive: vi.fn(() => undefined) });

    await operationCompleteChild(mgr, { sessionId: 'child-9' });

    expect(mgr.addTags).toHaveBeenCalledWith('child-9', 'completed');
  });

  it('requires a resolvable session', async () => {
    const mgr = createMockManager({ getActive: vi.fn(() => undefined) });

    await expect(operationCompleteChild(mgr, {})).rejects.toThrow('No session specified');
    expect(fsMock.writeFile).not.toHaveBeenCalled();
  });
});