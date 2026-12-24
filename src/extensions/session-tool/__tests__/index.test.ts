import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * `index.ts` owns the session-tool singleton: it builds the manager once, hands
 * it to the router and exposes the lifecycle the extension wrapper drives. The
 * runtime, the agent dir, the manager constructor and the router factory are
 * the four external seams, so all four are stubbed and the wiring under test is
 * the real one.
 */
const loggerMock = vi.hoisted(() => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
const runtimeMock = vi.hoisted(() => ({ getCurrentRuntime: vi.fn() }));
const sdkMock = vi.hoisted(() => ({ getAgentDir: vi.fn() }));
const managerMock = vi.hoisted(() => ({ MultiSessionManager: vi.fn() }));
const routerMock = vi.hoisted(() => ({ createSessionToolRouter: vi.fn() }));

// NOTE: mock paths resolve relative to THIS file (three levels down), not to
// the module under test — a wrong path silently falls through to the real
// module and the test then fails for the wrong reason.
vi.mock('../../../runtime/context.js', () => ({ getCurrentRuntime: runtimeMock.getCurrentRuntime }));
vi.mock('../../../logger.js', () => ({ logger: loggerMock.logger }));
vi.mock('@earendil-works/pi-coding-agent', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getAgentDir: sdkMock.getAgentDir,
}));
vi.mock('../manager.js', () => ({ MultiSessionManager: managerMock.MultiSessionManager }));
vi.mock('../router.js', () => ({ createSessionToolRouter: routerMock.createSessionToolRouter }));

const index = await import('../index.js');

/** The manager instance the stub constructor hands back. */
function fakeManager() {
  return { marker: 'manager', getActive: vi.fn(() => undefined) };
}

/** Stub the three seams `initializeSessionTool` depends on. */
function givenSeams(options: { agentDir?: string; runtime?: unknown } = {}) {
  const mgr = fakeManager();
  // A regular function (not an arrow) so `new MultiSessionManager(...)` works;
  // returning an object from a constructor overrides `this` with the stub.
  managerMock.MultiSessionManager.mockImplementation(function fakeCtor() { return mgr; });
  runtimeMock.getCurrentRuntime.mockReturnValue(options.runtime ?? { marker: 'runtime' });
  sdkMock.getAgentDir.mockReturnValue(options.agentDir);
  return mgr;
}

describe('session tool singleton', () => {
  beforeEach(() => {
    index.resetSessionTool();
    runtimeMock.getCurrentRuntime.mockReset();
    sdkMock.getAgentDir.mockReset();
    managerMock.MultiSessionManager.mockReset();
    routerMock.createSessionToolRouter.mockReset();
    routerMock.createSessionToolRouter.mockImplementation(() => ({ name: 'session' }));
  });

  it('has no manager before initialization', () => {
    expect(index.getSessionManager()).toBeNull();
  });

  it('builds the manager once and keeps it', () => {
    const mgr = givenSeams({ agentDir: '/agent' });

    index.initializeSessionTool();

    expect(managerMock.MultiSessionManager).toHaveBeenCalledTimes(1);
    expect(managerMock.MultiSessionManager).toHaveBeenCalledWith({ marker: 'runtime' }, {
      allowMultipleChildren: true,
      maxSessions: 0,
      persistPath: '/agent/sessions.json',
    });
    expect(index.getSessionManager()).toBe(mgr);
  });

  it('is idempotent: a second initialization keeps the first manager', () => {
    givenSeams({ agentDir: '/agent' });

    index.initializeSessionTool();
    index.initializeSessionTool();

    expect(managerMock.MultiSessionManager).toHaveBeenCalledTimes(1);
  });

  it('omits the persistence path when there is no agent dir', () => {
    givenSeams({ agentDir: undefined });

    index.initializeSessionTool();

    expect(managerMock.MultiSessionManager).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ persistPath: '' })
    );
  });

  it('lazily initializes on the first router initialize, then reuses it', () => {
    const mgr = givenSeams({ agentDir: '/agent' });

    const tool = index.createSessionTool();
    const context = routerMock.createSessionToolRouter.mock.calls[0][0];

    expect(context.initialize()).toBe(mgr);
    expect(context.initialize()).toBe(mgr);
    expect(managerMock.MultiSessionManager).toHaveBeenCalledTimes(1);
    expect(tool).toEqual({ name: 'session' });
  });

  it('resets the singleton so the next initialize builds a new manager', () => {
    givenSeams({ agentDir: '/agent' });

    index.createSessionTool();
    index.resetSessionTool();
    expect(index.getSessionManager()).toBeNull();

    const second = givenSeams({ agentDir: '/agent' });
    index.createSessionTool();
    routerMock.createSessionToolRouter.mock.calls[1][0].initialize();

    expect(index.getSessionManager()).toBe(second);
    expect(managerMock.MultiSessionManager).toHaveBeenCalledTimes(1);
  });

  it('registers the tool on session_start', async () => {
    givenSeams({ agentDir: '/agent' });
    const registerTool = vi.fn();
    const handlers: Record<string, (...args: unknown[]) => void> = {};
    const api = {
      on: vi.fn((event: string, handler: (...args: unknown[]) => void) => { handlers[event] = handler; }),
      // The handler registers through the closed-over `api`, not through the
      // event's second argument — pinned so a future refactor keeps that wiring.
      registerTool,
    };

    index.default(api as any);

    expect(api.on).toHaveBeenCalledWith('session_start', expect.any(Function));
    await handlers.session_start({}, {});

    expect(registerTool).toHaveBeenCalledTimes(1);
    expect(registerTool.mock.calls[0][0]).toEqual({ name: 'session' });
  });

  it('reports a registration failure instead of rejecting unobserved', async () => {
    givenSeams({ agentDir: '/agent' });
    loggerMock.logger.error.mockClear();
    const handlers: Record<string, (...args: unknown[]) => Promise<void>> = {};
    const api = {
      on: vi.fn((event: string, handler: (...args: unknown[]) => Promise<void>) => { handlers[event] = handler; }),
      registerTool: vi.fn(() => { throw new Error('registry closed'); }),
    };

    index.default(api as any);

    // Must resolve: the handler is async, so a bare throw would become an
    // unhandled rejection (which vitest fails the whole run on).
    await expect(handlers.session_start({}, {})).resolves.toBeUndefined();
    expect(loggerMock.logger.error).toHaveBeenCalledWith(
      'Failed to register the session tool',
      expect.objectContaining({ error: expect.stringContaining('registry closed') })
    );
  });
});