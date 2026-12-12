/**
 * Unit tests for the system.health capability: every check, both branches of
 * the sub-system verdicts, and the isError flag.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let sessionManager: unknown;
let pluginLoader: unknown;
let sessionManagerThrows = false;
vi.mock('../../../../plugin-loader.js', () => ({
  getGlobalLoader: () => pluginLoader,
}));
vi.mock('../../../../../session-tool/index.js', () => ({
  getSessionManager: () => {
    if (sessionManagerThrows) throw new Error('sm down');
    return sessionManager;
  },
}));

import { execute } from '../health.js';

const run = async () => {
  const result = await execute({}, {});
  return { ...result, parsed: JSON.parse(result.content[0].text) };
};

const controlledMemory = (usedMB: number, totalMB: number) =>
  vi.spyOn(process, 'memoryUsage').mockReturnValue({
    heapUsed: usedMB * 1024 * 1024,
    heapTotal: totalMB * 1024 * 1024,
    rss: 0, external: 0, arrayBuffers: 0,
  } as unknown as NodeJS.MemoryUsage);

describe('system.health', () => {
  beforeEach(() => {
    sessionManager = undefined;
    pluginLoader = undefined;
    sessionManagerThrows = false;
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.KILO_API_KEY;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports degraded without subsystems but no error', async () => {
    controlledMemory(100, 1000);
    const { parsed, isError } = await run();
    expect(parsed.status).toBe('degraded'); // no session manager / loader / keys
    expect(isError).toBe(false);
    expect(parsed.checks.node.status).toBe('ok');
    expect(parsed.checks.memory.status).toBe('ok');
    expect(parsed.checks.uptime.status).toBe('ok');
    expect(parsed.checks.sessionManager.status).toBe('warning');
    expect(parsed.checks.pluginLoader.status).toBe('warning');
    expect(parsed.checks.providerConnectivity.status).toBe('warning');
  });

  it('reports healthy with both subsystems initialized and keys present', async () => {
    controlledMemory(100, 1000);
    sessionManager = { sessions: [] };
    pluginLoader = { getStats: () => ({ totalPlugins: 2, totalCapabilities: 9 }) };
    process.env.OPENAI_API_KEY = 'sk-test';
    const { parsed, isError } = await run();
    expect(parsed.status).toBe('healthy');
    expect(isError).toBe(false);
    expect(parsed.checks.sessionManager.detail).toContain('active sessions');
    expect(parsed.checks.pluginLoader.detail).toBe('2 plugins, 9 capabilities');
    expect(parsed.checks.providerConnectivity.status).toBe('ok');
  });

  it('degrades the verdict when memory nears the heap ceiling', async () => {
    controlledMemory(950, 1000); // 95% used
    sessionManager = { sessions: [] };
    pluginLoader = { getStats: () => ({ totalPlugins: 1, totalCapabilities: 1 }) };
    process.env.KILO_API_KEY = 'k';
    const { parsed } = await run();
    expect(parsed.checks.memory.status).toBe('warning');
    expect(parsed.status).toBe('degraded');
  });

  it('reports unhealthy and isError when a subsystem getter throws', async () => {
    controlledMemory(100, 1000);
    sessionManagerThrows = true;
    const { parsed, isError } = await run();
    expect(parsed.checks.sessionManager.status).toBe('error');
    expect(parsed.checks.sessionManager.detail).toContain('sm down');
    expect(parsed.status).toBe('unhealthy');
    expect(isError).toBe(true);
  });

  it('carries a timestamp and every check name', async () => {
    controlledMemory(100, 1000);
    const { parsed } = await run();
    expect(parsed.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(Object.keys(parsed.checks).sort()).toEqual([
      'memory', 'node', 'pluginLoader', 'providerConnectivity', 'sessionManager', 'uptime',
    ]);
  });
});