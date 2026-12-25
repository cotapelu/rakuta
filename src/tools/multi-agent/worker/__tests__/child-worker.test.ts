/**
 * child-worker tests — coverage for the previously uncovered worker runtime
 * (was ~72% statements / ~35% branches).
 */

import { describe, it, expect, vi } from 'vitest';
import { parseModel, buildSessionOptions, type WorkerData } from '../child-worker.js';

function makeData(overrides: Partial<WorkerData> = {}): WorkerData {
  return {
    config: {
      id: 'child-1',
      type: 'llm',
      mission: 'test mission',
      context: {},
      tools: [],
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    services: {},
    sessionManager: {} as any,
    tools: ['read'],
    ...overrides,
  };
}

describe('parseModel', () => {
  it('splits provider/id when slash present', () => {
    expect(parseModel('anthropic/claude-3')).toEqual({ provider: 'anthropic', id: 'claude-3' });
    expect(parseModel('openai/gpt-4')).toEqual({ provider: 'openai', id: 'gpt-4' });
  });

  it('defaults provider to anthropic when no slash', () => {
    expect(parseModel('claude')).toEqual({ provider: 'anthropic', id: 'claude' });
    expect(parseModel('gpt-4')).toEqual({ provider: 'anthropic', id: 'gpt-4' });
  });
});

describe('buildSessionOptions', () => {
  it('uses explicit model via getModel', () => {
    const getModel = vi.fn(() => ({ id: 'model-1' }));
    const data = makeData({
      model: 'anthropic/claude-3',
      services: { modelRuntime: { getModel } },
    });

    const opts = buildSessionOptions(data);

    expect(getModel).toHaveBeenCalledWith('anthropic', 'claude-3');
    expect(opts.model).toEqual({ id: 'model-1' });
  });

  it('throws when explicit model not found', () => {
    const getModel = vi.fn(() => undefined);
    const data = makeData({
      model: 'anthropic/claude-3',
      services: { modelRuntime: { getModel } },
    });

    expect(() => buildSessionOptions(data)).toThrow('Model not found: anthropic/claude-3');
  });

  it('falls back to default model when no explicit model', () => {
    const getDefaultModel = vi.fn(() => ({ id: 'default-model' }));
    const data = makeData({
      services: { modelRuntime: { getDefaultModel } },
    });

    const opts = buildSessionOptions(data);

    expect(getDefaultModel).toHaveBeenCalled();
    expect(opts.model).toEqual({ id: 'default-model' });
  });

  it('falls back to services.model when no model runtime', () => {
    const data = makeData({
      services: { model: { id: 'services-model' } as any },
    });

    const opts = buildSessionOptions(data);

    expect(opts.model).toEqual({ id: 'services-model' });
  });

  it('throws when no model configured at all', () => {
    const data = makeData({ services: {} });

    expect(() => buildSessionOptions(data)).toThrow(
      'No model configured for child agent; parent session must provide a model.',
    );
  });

  it('includes thinkingLevel when set', () => {
    const getDefaultModel = vi.fn(() => ({ id: 'default-model' }));
    const data = makeData({
      thinkingLevel: 'high',
      services: { modelRuntime: { getDefaultModel } },
    });

    const opts = buildSessionOptions(data);

    expect(opts.thinkingLevel).toBe('high');
  });

  it('omits thinkingLevel when not set', () => {
    const getDefaultModel = vi.fn(() => ({ id: 'default-model' }));
    const data = makeData({
      services: { modelRuntime: { getDefaultModel } },
    });

    const opts = buildSessionOptions(data);

    expect(opts.thinkingLevel).toBeUndefined();
  });

  it('passes services, sessionManager and tools through', () => {
    const getDefaultModel = vi.fn(() => ({ id: 'default-model' }));
    const services = { modelRuntime: { getDefaultModel } };
    const sessionManager = {} as any;
    const tools = ['read', 'grep'];
    const data = makeData({ services, sessionManager, tools });

    const opts = buildSessionOptions(data);

    expect(opts.services).toBe(services);
    expect(opts.sessionManager).toBe(sessionManager);
    expect(opts.tools).toEqual(tools);
  });
});
