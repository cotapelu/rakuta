#!/usr/bin/env node

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';

vi.mock('@earendil-works/pi-coding-agent', () => ({
  createBashToolDefinition: vi.fn(() => ({ name: 'bash', execute: vi.fn() })),
}));

vi.mock('@earendil-works/pi-tui', () => ({
  Text: class Text {
    constructor(public content: string) {}
  },
}));

import * as BashActions from '../bash-actions';

function ctx(): ExtensionContext {
  return { cwd: process.cwd(), session: { id: 't' }, config: {}, logger: {} } as any;
}

/** Every function found in a value tree (recursive). */
function collectFunctions(value: any, out: Function[] = [], depth = 0): Function[] {
  if (typeof value === 'function') {
    out.push(value as Function);
    return out;
  }
  if (value === null || typeof value !== 'object' || depth > 6) return out;
  for (const v of Object.values(value)) collectFunctions(v, out, depth + 1);
  return out;
}

describe('bash_action tool result clone safety (regression: "(args) => args.command could not be cloned")', () => {
  let executor: any;

  beforeEach(() => {
    executor = new BashActions.BashActionExecutor(ctx(), { cacheSize: 10, cacheDefaultTTL: 1000 });
    executor.registerAction({
      name: 'shell',
      description: 'arbitrary bash',
      schema: {
        type: 'object',
        properties: { command: { type: 'string' } },
        required: ['command'],
      },
      buildCommand: (args: any) => args.command,
      render: (r: any) => r,
      options: { cache: { ttl: 0 }, rateLimit: { max: 5, windowMs: 60000 }, timeout: 30000 },
    });
    executor.registerAction({
      name: 'glob',
      description: 'find files',
      schema: null,
      buildCommand: (a: any) => a.pattern,
    });
  });

  it('listActions() keeps the live action objects (with functions) internally', () => {
    const actions = executor.listActions();
    expect(collectFunctions(actions).length).toBeGreaterThan(0);
  });

  describe('createBashActionTool().execute', () => {
    let tool: any;

    beforeEach(() => {
      tool = BashActions.createBashActionTool();
    });

    it('returns a structuredClone-safe result for action "list"', async () => {
      const result = await tool.execute(
        'call-1',
        { action: 'list', args: {} },
        undefined,
        undefined,
        ctx()
      );
      expect(collectFunctions(result)).toEqual([]);
      expect(() => structuredClone(result)).not.toThrow();
    });

    it('returns a structuredClone-safe result for action "stats"', async () => {
      const result = await tool.execute(
        'call-2',
        { action: 'stats', args: {} },
        undefined,
        undefined,
        ctx()
      );
      expect(collectFunctions(result)).toEqual([]);
      expect(() => structuredClone(result)).not.toThrow();
    });

    it('returns a structuredClone-safe result for the help meta command', async () => {
      const result = await tool.execute(
        'call-3',
        { action: 'shell', args: {} },
        undefined,
        undefined,
        ctx()
      );
      expect(collectFunctions(result)).toEqual([]);
      expect(() => structuredClone(result)).not.toThrow();
    });

    it('serializes arg metadata (name/args/required) instead of raw functions', async () => {
      const result = await tool.execute(
        'call-4',
        { action: 'list', args: {} },
        undefined,
        undefined,
        ctx()
      );
      const shell = result.details.actions.find((a: any) => a.name === 'shell');
      expect(shell.name).toBe('shell');
      expect(shell.argNames).toEqual(['command', 'timeout']);
      expect(shell.required).toEqual(['command']);
      expect(shell.buildCommand).toBeUndefined();
      expect(shell.render).toBeUndefined();
      expect(shell.options.rateLimit).toEqual({ max: 5, windowMs: 60000 });
    });

    it('sanitizes custom actions carrying arbitrary extra function fields', () => {
      const summary = BashActions.serializeAction({
        name: 'custom',
        description: 'uses extra callbacks',
        schema: { type: 'object', properties: { p: { type: 'string' } }, required: ['p'] },
        buildCommand: () => 'echo hi',
        onDone: (x: any) => x,
        nested: { deep: { cb: () => 1 } },
        options: { cache: { ttl: 5000, onEvict: () => undefined } },
      } as any);
      expect(collectFunctions(summary)).toEqual([]);
      expect(() => structuredClone(summary)).not.toThrow();
      // Only the clone-safe metadata subset survives; callbacks are dropped.
      expect(summary.onDone).toBeUndefined();
      expect(summary.nested).toBeUndefined();
      expect(summary.argNames).toEqual(['p']);
      expect(summary.options).toEqual({ cache: { ttl: 5000 } });
    });

    it('still returns clone-safe error results on failure', async () => {
      const result = await tool.execute(
        'call-6',
        { action: 'nope', args: {} },
        undefined,
        undefined,
        ctx()
      );
      expect(result.isError).toBe(true);
      expect(() => structuredClone(result)).not.toThrow();
    });
  });
});
