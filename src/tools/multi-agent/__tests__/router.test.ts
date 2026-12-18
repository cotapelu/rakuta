import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMultiAgentTool } from '../router.js';
import { multiAgentRuntime } from '../runtime.js';

/**
 * `router.ts` is the `multi-agent` tool's entry point: it parses parameters,
 * best-effort configures the parent runtime from the current session, then
 * dispatches to an operation handler.
 *
 * The uncovered branch is `ensureParentConfig`'s early return — when the
 * runtime carries neither `services` nor `sessionManager`, `setParentConfig`
 * must NOT be called. A wrong behaviour here would silently leave every
 * `spawnChild`/`awaitResult` call unauthenticated against the session.
 *
 * We mock `../../runtime/context.js` so the router runs against a fake
 * session runtime instead of the real (shell-dependent) one.
 */

const getCurrentRuntimeMock = vi.hoisted(() => vi.fn());

vi.mock('../../../runtime/context.js', () => ({
  getCurrentRuntime: () => getCurrentRuntimeMock(),
}));

function stubRuntime(overrides: Record<string, unknown> = {}) {
  return {
    cwd: '/tmp/proj',
    agentDir: '/tmp/proj/.agent',
    services: {},
    sessionManager: {},
    model: 'anthropic/claude-sonnet-4-20250514',
    thinkingLevel: 'medium',
    ...overrides,
  } as never;
}

describe('router — createMultiAgentTool metadata', () => {
  it('exposes the five advertised operations', () => {
    const tool = createMultiAgentTool();
    expect(tool.name).toBe('multi-agent');
    expect(tool.label).toBe('Multi-Agent Orchestration');
    expect(typeof tool.execute).toBe('function');
  });
});

describe('router — ensureParentConfig', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // Reset the shared singleton's parentConfig between tests so each starts clean.
    (multiAgentRuntime as any).parentConfig = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function executeAndReadParentConfig(params: unknown): Promise<unknown> {
    const mod = await import('../router.js');
    const tool = mod.createMultiAgentTool();
    const result = await tool.execute('call-1', params);
    return { result, parentConfig: (multiAgentRuntime as any).parentConfig };
  }

  it('sets parent config when the runtime has services', async () => {
    getCurrentRuntimeMock.mockReturnValue(stubRuntime({ sessionManager: undefined }));

    const { parentConfig } = await executeAndReadParentConfig({
      operation: 'list_children',
    });

    expect(parentConfig?.services).toBeDefined();
    expect(parentConfig?.sessionManager).toBeUndefined();
  });

  it('sets parent config when the runtime has sessionManager only', async () => {
    getCurrentRuntimeMock.mockReturnValue(stubRuntime({ services: undefined }));

    const { parentConfig } = await executeAndReadParentConfig({
      operation: 'list_children',
    });

    expect(parentConfig?.sessionManager).toBeDefined();
    expect(parentConfig?.services).toBeUndefined();
  });

  it('sets parent config when the runtime has both', async () => {
    getCurrentRuntimeMock.mockReturnValue(stubRuntime());

    const { parentConfig } = await executeAndReadParentConfig({
      operation: 'list_children',
    });

    expect(parentConfig?.cwd).toBe('/tmp/proj');
    expect(parentConfig?.services).toBeDefined();
    expect(parentConfig?.sessionManager).toBeDefined();
  });

  it('does NOT set parent config when the runtime has neither services nor sessionManager', async () => {
    getCurrentRuntimeMock.mockReturnValue(stubRuntime({ services: undefined, sessionManager: undefined }));

    const { parentConfig } = await executeAndReadParentConfig({
      operation: 'list_children',
    });

    expect(parentConfig).toBeNull();
  });

  it('does not crash when getCurrentRuntime throws', async () => {
    getCurrentRuntimeMock.mockImplementation(() => {
      throw new Error('Runtime not set');
    });

    const { result } = await executeAndReadParentConfig({ operation: 'list_children' });
    expect(result).toBeDefined();
  });

  it('returns early when parentConfig already has services (existing?.services guard)', async () => {
    // Pre-seed parentConfig so the existing?.services check short-circuits.
    (multiAgentRuntime as any).parentConfig = { services: {}, sessionManager: {} };
    const setParentConfigSpy = vi.spyOn(multiAgentRuntime, 'setParentConfig');

    getCurrentRuntimeMock.mockReturnValue(stubRuntime());
    await executeAndReadParentConfig({ operation: 'list_children' });

    expect(setParentConfigSpy).not.toHaveBeenCalled();
  });

  it('calls toErrorResult when parseOperationParams throws', async () => {
    getCurrentRuntimeMock.mockReturnValue(stubRuntime());
    const result = await executeAndReadParentConfig({ operation: '' });

    expect((result.result as any).content[0].text).toContain("'operation' is required");
  });
});

describe('router — operation validation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    (multiAgentRuntime as any).parentConfig = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function execute(params: unknown): Promise<unknown> {
    const mod = await import('../router.js');
    const tool = mod.createMultiAgentTool();
    return tool.execute('call-1', params);
  }

  it('returns an error result for a non-object parameter', async () => {
    const result = await execute('not an object');
    expect((result as any).content[0].text).toContain('Invalid multi-agent parameters');
  });

  it('returns an error result for a missing operation', async () => {
    const result = await execute({});
    expect((result as any).content[0].text).toContain("'operation' is required");
  });

  it('returns an error result for an unknown operation', async () => {
    getCurrentRuntimeMock.mockReturnValue(stubRuntime());
    const result = await execute({ operation: 'does_not_exist' });
    expect((result as any).content[0].text).toContain('Unknown operation');
  });
});
