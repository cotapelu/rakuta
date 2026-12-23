const setVitest = vi.hoisted(() => {
  process.env.VITEST = 'true';
});

const originalExit = process.exit;
const exitMock = vi.hoisted(() => vi.fn());
process.exit = exitMock as any;

const mockCreateSession = vi.hoisted(() => vi.fn());
vi.mock('@earendil-works/pi-coding-agent', () => ({
  createAgentSessionFromServices: mockCreateSession,
}));

const mockPostMessage = vi.hoisted(() => vi.fn());
const handlersHolder = vi.hoisted(() => ({
  handlers: [] as Array<(msg: unknown) => void>,
}));
const mockOn = vi.hoisted(() => {
  const m = vi.fn((_event: string, handler: (msg: unknown) => void) => {
    handlersHolder.handlers.push(handler);
  });
  (m as any)._handlers = handlersHolder.handlers;
  return m;
});
vi.mock('node:worker_threads', () => ({
  parentPort: {
    postMessage: mockPostMessage,
    on: mockOn,
  },
  workerData: {
    config: { id: 'child-1' },
    services: {
      modelRuntime: {
        getModel: vi.fn().mockResolvedValue({}),
      },
    },
    sessionManager: {},
    model: 'anthropic/claude-sonnet-4-20250514',
    thinkingLevel: 'medium',
    mission: 'test mission',
    context: {},
    tools: ['read', 'write'],
  },
}));

vi.mock('../message-bus.js', () => ({
  messageBus: {
    sendToChild: vi.fn(),
  },
}));

vi.mock('../child-tools.js', () => ({
  setCurrentChildId: vi.fn(),
}));

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createAgentSessionFromServices } from '@earendil-works/pi-coding-agent';
import { parentPort } from 'node:worker_threads';
import { main } from '../worker/child-worker.js';

describe('child-worker — loop (session reuse across multiple tasks)', () => {
  let sessionMock: any;

  beforeEach(() => {
    vi.restoreAllMocks();
    exitMock.mockClear();
    process.exit = exitMock as any;
    mockPostMessage.mockClear();

    sessionMock = {
      prompt: vi.fn(async (msg: string) => `result: ${msg}`),
    };

    mockCreateSession.mockResolvedValue({
      session: sessionMock,
    });

    handlersHolder.handlers.length = 0;

    mockOn.mockImplementation((_event: string, handler: (msg: unknown) => void) => {
      handlersHolder.handlers.push(handler);
    });
    (mockOn as any)._handlers = handlersHolder.handlers;
  });

  afterEach(() => {
    process.exit = originalExit;
    vi.restoreAllMocks();
  });

  it('should create session once and reuse it across multiple task messages', async () => {
    await main();

    expect(mockCreateSession).toHaveBeenCalledTimes(1);

    const handlers = handlersHolder.handlers as Array<(msg: unknown) => void>;

    await handlers[0]({ type: 'task', payload: { mission: 'mission 1', context: {}, tools: [] } });
    await handlers[0]({ type: 'task', payload: { mission: 'mission 2', context: {}, tools: [] } });

    expect(sessionMock.prompt).toHaveBeenCalledTimes(2);
    expect(sessionMock.prompt).toHaveBeenCalledWith(expect.stringContaining('mission 1'));
    expect(sessionMock.prompt).toHaveBeenCalledWith(expect.stringContaining('mission 2'));
    expect(mockCreateSession).toHaveBeenCalledTimes(1);
    expect(mockPostMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'result' })
    );
  });

  it('should send error and continue loop on prompt failure', async () => {
    await main();

    sessionMock.prompt = vi.fn(async () => {
      throw new Error('boom');
    });

    const handlers = handlersHolder.handlers as Array<(msg: unknown) => void>;

    await handlers[0]({ type: 'task', payload: { mission: 'fail mission', context: {}, tools: [] } });

    expect(mockPostMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error' })
    );

    sessionMock.prompt = vi.fn(async () => 'recovered');
    await handlers[0]({ type: 'task', payload: { mission: 'recover mission', context: {}, tools: [] } });

    expect(mockPostMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'result', payload: expect.objectContaining({ output: 'recovered' }) })
    );
  });

  it('should handle cancel message by posting error', async () => {
    await main();

    const handlers = handlersHolder.handlers as Array<(msg: unknown) => void>;

    await handlers[0]({ type: 'cancel' });

    expect(mockPostMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', payload: expect.objectContaining({ message: 'Cancelled' }) })
    );
  });
});
