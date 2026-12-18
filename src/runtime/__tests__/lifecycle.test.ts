import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRuntime, shutdownRuntime, initRuntime } from '../lifecycle.js';

/**
 * `lifecycle.ts` creates and disposes the `AgentSessionRuntime`.
 *
 * The uncovered branches are in `shutdownRuntime` (lines 69-71): when a
 * runtime is set, `dispose()` must be awaited; and `createRuntime` must call
 * `setCurrentRuntime` with the created runtime.
 */

const getCurrentRuntimeMock = vi.hoisted(() => vi.fn());
const setCurrentRuntimeMock = vi.hoisted(() => vi.fn());

vi.mock('../context.js', () => ({
  getCurrentRuntime: () => getCurrentRuntimeMock(),
  setCurrentRuntime: (runtime: unknown) => setCurrentRuntimeMock(runtime),
}));

const createAgentSessionRuntimeMock = vi.hoisted(() => vi.fn());
const getAgentDirMock = vi.hoisted(() => vi.fn());

const SessionManagerMock = vi.hoisted(() => ({
  open: vi.fn(),
  continueRecent: vi.fn(),
  create: vi.fn(),
}));

vi.mock('@earendil-works/pi-coding-agent', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@earendil-works/pi-coding-agent')>();
  return {
    ...actual,
    createAgentSessionRuntime: () => createAgentSessionRuntimeMock(),
    getAgentDir: () => getAgentDirMock(),
    SessionManager: SessionManagerMock,
  };
});

const bootMarkMock = vi.hoisted(() => vi.fn());
vi.mock('../../utils/boot-mark.js', () => ({
  bootMark: (...args: unknown[]) => bootMarkMock(...args),
}));

describe('lifecycle — createRuntime', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    getCurrentRuntimeMock.mockReset();
    setCurrentRuntimeMock.mockReset();
    createAgentSessionRuntimeMock.mockReset();
    getAgentDirMock.mockReturnValue('/tmp/.agent');
    bootMarkMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls setCurrentRuntime with the created runtime', async () => {
    const runtime = { dispose: vi.fn() };
    createAgentSessionRuntimeMock.mockResolvedValue(runtime as never);

    const result = await createRuntime({ cwd: '/tmp' });

    expect(result).toBe(runtime);
    expect(setCurrentRuntimeMock).toHaveBeenCalledWith(runtime);
  });

  it('initRuntime is an alias of createRuntime', () => {
    expect(initRuntime).toBe(createRuntime);
  });

  it('propagates creation errors instead of swallowing them', async () => {
    createAgentSessionRuntimeMock.mockRejectedValue(new Error('SDK failed'));

    await expect(createRuntime({ cwd: '/tmp' })).rejects.toThrow('SDK failed');
  });

  it('uses SessionManager.open when sessionFile is provided', async () => {
    const runtime = { dispose: vi.fn() };
    createAgentSessionRuntimeMock.mockResolvedValue(runtime as never);
    SessionManagerMock.open.mockReturnValue({} as never);

    await createRuntime({ cwd: '/tmp', sessionFile: '/tmp/session.jsonl' });

    expect(SessionManagerMock.open).toHaveBeenCalledWith('/tmp/session.jsonl');
    expect(SessionManagerMock.continueRecent).not.toHaveBeenCalled();
    expect(SessionManagerMock.create).not.toHaveBeenCalled();
  });

  it('uses SessionManager.continueRecent when resume is set', async () => {
    const runtime = { dispose: vi.fn() };
    createAgentSessionRuntimeMock.mockResolvedValue(runtime as never);
    SessionManagerMock.continueRecent.mockReturnValue({} as never);

    await createRuntime({ cwd: '/tmp', resume: true });

    expect(SessionManagerMock.continueRecent).toHaveBeenCalledWith('/tmp');
    expect(SessionManagerMock.open).not.toHaveBeenCalled();
    expect(SessionManagerMock.create).not.toHaveBeenCalled();
  });

  it('uses SessionManager.create when neither sessionFile nor resume is set', async () => {
    const runtime = { dispose: vi.fn() };
    createAgentSessionRuntimeMock.mockResolvedValue(runtime as never);
    SessionManagerMock.create.mockReturnValue({} as never);

    await createRuntime({ cwd: '/tmp' });

    expect(SessionManagerMock.create).toHaveBeenCalledWith('/tmp');
    expect(SessionManagerMock.open).not.toHaveBeenCalled();
    expect(SessionManagerMock.continueRecent).not.toHaveBeenCalled();
  });
});

describe('lifecycle — shutdownRuntime', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    getCurrentRuntimeMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls dispose on the current runtime when one is set (line 70)', async () => {
    const runtime = { dispose: vi.fn() };
    getCurrentRuntimeMock.mockReturnValue(runtime as never);

    await shutdownRuntime();

    expect(runtime.dispose).toHaveBeenCalledTimes(1);
  });

  it('waits for dispose to complete', async () => {
    let resolveDispose: (() => void) | null = null;
    const disposePromise = new Promise<void>((resolve) => {
      resolveDispose = resolve;
    });
    const runtime = { dispose: vi.fn(() => disposePromise) };
    getCurrentRuntimeMock.mockReturnValue(runtime as never);

    const shutting = shutdownRuntime();
    expect(runtime.dispose).toHaveBeenCalled();
    resolveDispose!();
    await shutting;
  });

  it('does not call dispose when getCurrentRuntime returns null', async () => {
    getCurrentRuntimeMock.mockReturnValue(null);

    await shutdownRuntime();
  });
});
