import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setRuntime, parentTools } from '../parent-tools.js';
import { messageBus } from '../message-bus.js';

/**
 * `parent-tools.ts` is what a PARENT agent calls to coordinate children — the
 * five operations the multi-agent tool advertises. It sat at 6.45% statements
 * for its whole life: nothing verified that the runtime guard fires, that an
 * unknown child is reported, or that a timeout is turned into a readable message
 * instead of a hang.
 *
 * The runtime is stubbed (the child process is the real external dependency) and
 * the real MessageBus is used, so the delivery path is exercised too.
 */

/** A runtime stub with spies for the five operations the tools call. */
function stubRuntime(overrides: Record<string, unknown> = {}) {
  const runtime = {
    spawnChild: vi.fn(async () => 'child-1-1000'),
    getChild: vi.fn(() => ({ id: 'child-1-1000', type: 'llm', status: 'running', mission: 'analyse' })),
    listChildren: vi.fn(() => [
      { id: 'child-1-1000', type: 'llm', status: 'running', mission: 'analyse auth' },
      { id: 'child-2-2000', type: 'test-runner', status: 'completed', mission: 'run tests' },
    ]),
    terminateChild: vi.fn(async () => undefined),
    takeChildResult: vi.fn(),
    sendToChild: vi.fn(),
    ...overrides,
  };
  setRuntime(runtime as never);
  return runtime;
}

describe('parentTools — the runtime guard', () => {
  beforeEach(() => {
    setRuntime(null as never);
  });
  afterEach(() => {
    setRuntime(null as never);
    vi.restoreAllMocks();
  });

  it('refuses every operation before a runtime is installed', async () => {
    for (const [name, params] of [
      ['spawnChild', { type: 'llm', mission: 'm' }],
      ['sendMessage', { childId: 'child-1-1000', message: { type: 'cancel' } }],
      ['listChildren', {}],
      ['terminateChild', { childId: 'child-1-1000' }],
    ] as const) {
      await expect(
        (parentTools as never as Record<string, (p: unknown) => Promise<unknown>>)[name](params),
      ).rejects.toThrow('MultiAgentRuntime not initialized');
    }
  });

  it('accepts a runtime once installed', async () => {
    const runtime = stubRuntime();

    const result = await parentTools.spawnChild({ type: 'llm', mission: 'go' });

    expect(runtime.spawnChild).toHaveBeenCalled();
    expect(result.details.childId).toBe('child-1-1000');
  });
});

describe('parentTools.spawnChild', () => {
  beforeEach(() => stubRuntime());
  afterEach(() => {
    setRuntime(null as never);
    vi.restoreAllMocks();
  });

  it('defaults context and tools to empty', async () => {
    const runtime = stubRuntime();

    await parentTools.spawnChild({ type: 'llm', mission: 'analyse' });

    expect(runtime.spawnChild).toHaveBeenCalledWith({
      type: 'llm',
      mission: 'analyse',
      context: {},
      tools: [],
    });
  });

  it('forwards an explicit context and tool list', async () => {
    const runtime = stubRuntime();

    await parentTools.spawnChild({
      type: 'custom',
      mission: 'analyse',
      context: { files: ['src/auth/*'] },
      tools: ['read', 'grep'],
    });

    expect(runtime.spawnChild).toHaveBeenCalledWith({
      type: 'custom',
      mission: 'analyse',
      context: { files: ['src/auth/*'] },
      tools: ['read', 'grep'],
    });
  });

  it('reports the child id, its type and its mission back to the parent', async () => {
    const result = await parentTools.spawnChild({ type: 'executor', mission: 'summarise' });

    expect(result.content[0].text).toContain('Spawned child child-1-1000');
    expect(result.content[0].text).toContain('executor');
    expect(result.content[0].text).toContain('summarise');
    expect(result.details).toEqual({ childId: 'child-1-1000' });
  });

  it('propagates a runtime failure instead of reporting a phantom child', async () => {
    stubRuntime({ spawnChild: vi.fn(async () => { throw new Error('worker crashed'); }) });

    await expect(parentTools.spawnChild({ type: 'llm', mission: 'm' })).rejects.toThrow('worker crashed');
  });
});

describe('parentTools.sendMessage', () => {
  beforeEach(() => stubRuntime());
  afterEach(() => {
    setRuntime(null as never);
    vi.restoreAllMocks();
  });

  it('delivers through the bus and confirms', async () => {
    const runtime = stubRuntime();
    const spy = vi.spyOn(messageBus, 'sendToChild');

    const result = await parentTools.sendMessage({ childId: 'child-1-1000', message: { type: 'cancel' } });

    expect(spy).toHaveBeenCalledWith('child-1-1000', { type: 'cancel' });
    expect(runtime.sendToChild).toHaveBeenCalledWith('child-1-1000', { type: 'cancel' });
    expect(result.content[0].text).toBe('Message sent to child child-1-1000');
  });

  it('rejects an unknown child by id, not by silence', async () => {
    stubRuntime({ getChild: vi.fn(() => undefined) });

    await expect(
      parentTools.sendMessage({ childId: 'ghost', message: { type: 'cancel' } }),
    ).rejects.toThrow('Child not found: ghost');
  });

  it('does not put a message on the bus for an unknown child', async () => {
    stubRuntime({ getChild: vi.fn(() => undefined) });
    const spy = vi.spyOn(messageBus, 'sendToChild');

    await expect(
      parentTools.sendMessage({ childId: 'ghost', message: { type: 'cancel' } }),
    ).rejects.toThrow();

    expect(spy).not.toHaveBeenCalled();
  });
});

describe('parentTools.listChildren', () => {
  beforeEach(() => stubRuntime());
  afterEach(() => {
    setRuntime(null as never);
    vi.restoreAllMocks();
  });

  it('lists every child with its id, type, status and mission', async () => {
    const result = await parentTools.listChildren({});

    expect(result.content[0].text).toBe(
      'child-1-1000 (llm) [running]: analyse auth\nchild-2-2000 (test-runner) [completed]: run tests',
    );
    expect(result.details).toHaveLength(2);
  });

  it('reports an empty roster explicitly', async () => {
    stubRuntime({ listChildren: vi.fn(() => []) });

    const result = await parentTools.listChildren({});

    expect(result.content[0].text).toBe('No children');
    expect(result.details).toEqual([]);
  });

  it('forwards a status filter to the runtime', async () => {
    const runtime = stubRuntime();

    await parentTools.listChildren({ status: 'completed' });

    expect(runtime.listChildren).toHaveBeenCalledWith('completed');
  });
});

describe('parentTools.terminateChild', () => {
  beforeEach(() => stubRuntime());
  afterEach(() => {
    setRuntime(null as never);
    vi.restoreAllMocks();
  });

  it('terminates and confirms, forwarding the force flag', async () => {
    const runtime = stubRuntime();

    const result = await parentTools.terminateChild({ childId: 'child-1-1000', force: true });

    expect(runtime.terminateChild).toHaveBeenCalledWith('child-1-1000', true);
    expect(result.content[0].text).toBe('Child child-1-1000 terminated');
  });

  it('passes force=false for a graceful shutdown', async () => {
    const runtime = stubRuntime();

    await parentTools.terminateChild({ childId: 'child-1-1000', force: false });

    expect(runtime.terminateChild).toHaveBeenCalledWith('child-1-1000', false);
  });

  it('propagates a termination failure', async () => {
    stubRuntime({ terminateChild: vi.fn(async () => { throw new Error('worker stuck'); }) });

    await expect(parentTools.terminateChild({ childId: 'child-1-1000', force: true })).rejects.toThrow('worker stuck');
  });
});

describe('parentTools.checkChild', () => {
  beforeEach(() => stubRuntime());
  afterEach(() => {
    setRuntime(null as never);
    vi.restoreAllMocks();
  });

  it('returns completed status with result when child finished', async () => {
    const runtime = stubRuntime({
      getChild: vi.fn(() => ({
        id: 'child-1-1000',
        type: 'llm',
        status: 'completed',
        mission: 'scan src',
        result: { output: '1146 files found' },
        createdAt: '2024-01-01',
      })),
    });

    const result = await parentTools.checkChild({ childId: 'child-1-1000' });

    expect(runtime.getChild).toHaveBeenCalledWith('child-1-1000');
    expect(result.content[0].text).toContain('completed');
    expect(result.content[0].text).toContain('1146 files found');
    expect(result.details?.status).toBe('completed');
  });

  it('returns running status when child is still busy', async () => {
    const runtime = stubRuntime({
      getChild: vi.fn(() => ({
        id: 'child-1-1000',
        type: 'llm',
        status: 'running',
        mission: 'scan src',
        result: undefined,
        createdAt: '2024-01-01',
      })),
    });

    const result = await parentTools.checkChild({ childId: 'child-1-1000' });

    expect(result.content[0].text).toContain('still running');
    expect(result.details?.status).toBe('running');
  });

  it('returns error status when child failed', async () => {
    const runtime = stubRuntime({
      getChild: vi.fn(() => ({
        id: 'child-1-1000',
        type: 'llm',
        status: 'error',
        mission: 'scan src',
        error: 'Something went wrong',
        createdAt: '2024-01-01',
      })),
    });

    const result = await parentTools.checkChild({ childId: 'child-1-1000' });

    expect(result.content[0].text).toContain('error');
    expect(result.content[0].text).toContain('Something went wrong');
    expect(result.details?.status).toBe('error');
  });

  it('rejects when child does not exist', async () => {
    stubRuntime({ getChild: vi.fn(() => undefined) });

    await expect(parentTools.checkChild({ childId: 'ghost' })).rejects.toThrow(
      'Child not found: ghost'
    );
  });
});

describe('parentTools.takeChildResult', () => {
  beforeEach(() => stubRuntime());
  afterEach(() => {
    setRuntime(null as never);
    vi.restoreAllMocks();
  });

  it('takes a pending result that was emitted by child', async () => {
    const runtime = stubRuntime({
      takeChildResult: vi.fn(async () => ({
        status: 'completed',
        result: '1146 files found',
        output: '1146 files found',
      })),
    });

    const result = await parentTools.takeChildResult({ childId: 'child-1-1000' });

    expect(runtime.takeChildResult).toHaveBeenCalledWith('child-1-1000');
    expect(result.content[0].text).toContain('completed');
    expect(result.content[0].text).toContain('1146 files found');
    expect(result.details?.status).toBe('completed');
    expect(result.details?.output).toBe('1146 files found');
  });

  it('returns details with running status when no pending result', async () => {
    const runtime = stubRuntime({
      takeChildResult: vi.fn(async () => ({
        status: 'running',
        result: undefined,
        output: undefined,
      })),
    });

    const result = await parentTools.takeChildResult({ childId: 'child-1-1000' });

    expect(result.content[0].text).toContain('running');
    expect(result.details?.status).toBe('running');
  });

  it('throws when takeChildResult fails', async () => {
    const runtime = stubRuntime({
      takeChildResult: vi.fn(async () => {
        throw new Error('Child not found: ghost');
      }),
    });

    await expect(parentTools.takeChildResult({ childId: 'ghost' })).rejects.toThrow(
      'Child not found: ghost'
    );
  });
});

describe('parentTools — the exported collection', () => {
  it('exposes exactly the six operations the tool advertises', () => {
    expect(Object.keys(parentTools)).toEqual([
      'spawnChild',
      'sendMessage',
      'checkChild',
      'takeChildResult',
      'listChildren',
      'terminateChild',
    ]);
  });
});