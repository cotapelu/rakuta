/**
 * runtime factory tests — coverage for factory helper functions
 * (was 60% branches).
 */

import { describe, it, expect, vi } from 'vitest';
import {
  buildServicesOptions,
  buildSessionOptions,
  assembleRuntime,
} from '../factory.js';

vi.mock('@earendil-works/pi-coding-agent', () => ({
  createAgentSessionServices: vi.fn(),
  createAgentSessionFromServices: vi.fn(),
}));

describe('buildServicesOptions', () => {
  it('builds options with cwd and resourceLoaderOptions', () => {
    const opts = buildServicesOptions('/tmp/cwd', undefined, []);
    expect(opts.cwd).toBe('/tmp/cwd');
    expect(opts.resourceLoaderOptions).toBeDefined();
    expect(opts.resourceLoaderOptions.promptsOverride).toBeDefined();
    expect(opts.resourceLoaderOptions.extensionFactories).toEqual([]);
    expect(opts.agentDir).toBeUndefined();
  });

  it('includes agentDir when provided', () => {
    const opts = buildServicesOptions('/tmp/cwd', '/tmp/agent', []);
    expect(opts.agentDir).toBe('/tmp/agent');
  });
});

describe('buildSessionOptions', () => {
  it('builds options with services and sessionManager', () => {
    const services = {} as any;
    const sessionManager = {} as any;
    const opts = buildSessionOptions(services, sessionManager, undefined, undefined);
    expect(opts.services).toBe(services);
    expect(opts.sessionManager).toBe(sessionManager);
    expect(opts.sessionStartEvent).toBeUndefined();
    expect(opts.customTools).toBeUndefined();
  });

  it('includes sessionStartEvent when provided', () => {
    const services = {} as any;
    const sessionManager = {} as any;
    const event = { type: 'session_start' } as any;
    const opts = buildSessionOptions(services, sessionManager, event, undefined);
    expect(opts.sessionStartEvent).toBe(event);
  });

  it('includes customTools when provided', () => {
    const services = {} as any;
    const sessionManager = {} as any;
    const tools = [{ name: 'test' }] as any;
    const opts = buildSessionOptions(services, sessionManager, undefined, tools);
    expect(opts.customTools).toBe(tools);
  });
});

describe('assembleRuntime', () => {
  it('assembles runtime from valid result and services', () => {
    const session = { id: 'session-1' } as any;
    const services = { diagnostics: [] } as any;
    const result = {
      session,
      extensionsResult: {},
      diagnostics: [],
    } as any;

    const assembled = assembleRuntime(result, services);
    expect(assembled.session).toBe(session);
    expect(assembled.services).toBe(services);
    expect(assembled.extensionsResult).toEqual({});
    expect(assembled.diagnostics).toEqual([]);
  });

  it('includes modelFallbackMessage when present', () => {
    const session = { id: 'session-1' } as any;
    const services = { diagnostics: [] } as any;
    const result = {
      session,
      extensionsResult: {},
      diagnostics: [],
      modelFallbackMessage: 'fallback used',
    } as any;

    const assembled = assembleRuntime(result, services);
    expect(assembled.modelFallbackMessage).toBe('fallback used');
  });

  it('throws when session is missing', () => {
    const services = { diagnostics: [] } as any;
    const result = { extensionsResult: {} } as any;
    expect(() => assembleRuntime(result, services)).toThrow('invalid result');
  });

  it('omits modelFallbackMessage when undefined', () => {
    const session = { id: 'session-1' } as any;
    const services = { diagnostics: [] } as any;
    const result = {
      session,
      extensionsResult: {},
      diagnostics: [],
    } as any;

    const assembled = assembleRuntime(result, services);
    expect(assembled.modelFallbackMessage).toBeUndefined();
  });
});
