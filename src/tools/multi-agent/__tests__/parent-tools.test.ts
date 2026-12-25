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
      ['awaitResult', { childId: 'child-1-1000' }],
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

describe('parentTools.awaitResult', () => {
  beforeEach(() => stubRuntime());
  afterEach(() => {
    setRuntime(null as never);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('rejects an unknown child', async () => {
    stubRuntime({ getChild: vi.fn(() => undefined) });

    await expect(parentTools.awaitResult({ childId: 'ghost' })).rejects.toThrow('Child not found: ghost');
  });

  it('resolves with the child result message', async () => {
    const answered = parentTools.awaitResult({ childId: 'child-1-1000', timeoutMs: 5000 });

    // The child answers on the bus; the waiter must hear it.
    messageBus.sendToParent({ type: 'result', payload: { output: 'the answer' } }, 'child-1-1000');

    await expect(answered).resolves.toMatchObject({
      details: { type: 'result', payload: { output: 'the answer' } },
    });
    expect(String((await answered).content[0].text)).toContain('Result received from child child-1-1000');
  });

  it('reports a timeout as a message, not a hang', async () => {
    vi.useFakeTimers();
    const waiting = parentTools.awaitResult({ childId: 'child-1-1000', timeoutMs: 1000 });

    await vi.advanceTimersByTimeAsync(1000);
    const result = await waiting;

    expect(result.details).toBeNull();
    expect(result.content[0].text).toBe('Timeout waiting for result from child child-1-1000');
  });

  it('defaults the timeout to 120s', async () => {
    // Pinned on the argument handed to the bus, not by waiting: the default is a
    // contract (the parent blocks for two minutes by default), and advancing
    // 119s of fake timers costs more than it proves.
    const spy = vi.spyOn(messageBus, 'waitForParentMessage').mockResolvedValue(null);

    await parentTools.awaitResult({ childId: 'child-1-1000' });

    expect(spy).toHaveBeenCalledWith('child-1-1000', 'result', 120000);
  });

  it('honours an explicit timeout', async () => {
    const spy = vi.spyOn(messageBus, 'waitForParentMessage').mockResolvedValue(null);

    await parentTools.awaitResult({ childId: 'child-1-1000', timeoutMs: 2500 });

    expect(spy).toHaveBeenCalledWith('child-1-1000', 'result', 2500);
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

describe('parentTools — the exported collection', () => {
  it('exposes exactly the five operations the tool advertises', () => {
    expect(Object.keys(parentTools)).toEqual([
      'spawnChild',
      'sendMessage',
      'awaitResult',
      'listChildren',
      'terminateChild',
    ]);
  });
});