/**
 * Unit tests for the extension entry: the factory wiring and the internals
 * the chain routing exposes (registerChain, clampLevel, intersections).
 *
 * The factory normally writes a debug log to /tmp and fetches live listings;
 * both are intercepted here so the test is offline and side-effect free.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let dataDir: string;
let originalDataDir: string | undefined;

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  const homedir = () => process.env.OFM_DATA_DIR ?? actual.homedir();
  return { ...actual, homedir, default: { ...actual, homedir } };
});

async function loadIndex() {
  vi.resetModules();
  const module = await import('../index.js');
  return module;
}

const fakeModel = (id: string, provider: string, extra: Record<string, unknown> = {}) => ({
  id,
  provider,
  input: ['text'],
  contextWindow: 131072,
  maxTokens: 32768,
  ...extra,
});

/** A pi fake that records every registration and handler. */
function fakePi() {
  const handlers = new Map<string, Array<(...args: any[]) => any>>();
  const commands = new Map<string, any>();
  const providers: Array<[string, any]> = [];
  const virtuals: any[] = [];
  return {
    handlers,
    commands,
    providers,
    virtuals,
    on(event: string, handler: (...args: any[]) => any) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
    registerProvider(id: string, payload: any) {
      providers.push([id, payload]);
    },
    unregisterProvider() {},
    registerVirtualModel(payload: any) {
      virtuals.push(payload);
    },
    unregisterVirtualModel() {},
    registerCommand(name: string, payload: any) {
      commands.set(name, payload);
    },
  };
}

const listingResponse = (data: unknown) =>
  new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofm-index-'));
  originalDataDir = process.env.OFM_DATA_DIR;
  process.env.OFM_DATA_DIR = dataDir;
  vi.spyOn(fs, 'appendFileSync').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  if (originalDataDir === undefined) delete process.env.OFM_DATA_DIR;
  else process.env.OFM_DATA_DIR = originalDataDir;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('internals.clampLevel', () => {
  it('returns off for a model with no map', async () => {
    const { internals } = await loadIndex();
    expect(internals.clampLevel('high', {})).toBe('off');
  });

  it('passes a supported level through', async () => {
    const { internals } = await loadIndex();
    const model = { thinkingLevelMap: { off: 'off', low: 'low', high: 'high' } };
    expect(internals.clampLevel('high', model)).toBe('high');
  });

  it('clamps upward to the next supported level', async () => {
    const { internals } = await loadIndex();
    const model = { thinkingLevelMap: { off: 'off', low: 'low', high: 'high' } };
    expect(internals.clampLevel('minimal', model)).toBe('low');
  });

  it('clamps downward when nothing above is supported', async () => {
    const { internals } = await loadIndex();
    const model = { thinkingLevelMap: { off: 'off', low: 'low' } };
    expect(internals.clampLevel('max', model)).toBe('low');
  });

  it('returns off when the map supports nothing but off', async () => {
    const { internals } = await loadIndex();
    const model = { thinkingLevelMap: { off: 'off' } };
    expect(internals.clampLevel('high', model)).toBe('off');
  });

  it('ignores a null rung and keeps searching', async () => {
    const { internals } = await loadIndex();
    const model = { thinkingLevelMap: { off: 'off', low: null, medium: 'medium' } };
    expect(internals.clampLevel('low', model)).toBe('medium');
  });
});

describe('internals.registerChain', () => {
  it('registers a virtual model under the chain id', async () => {
    const { internals } = await loadIndex();
    const pi = fakePi();
    const chain = { id: 'chain:my-chain', name: 'My Chain', models: ['ofm-kilo/a'], strategy: 'fallback', stickyLimit: 1, enabled: true };
    internals.registerChain(pi, chain);
    expect(pi.virtuals).toHaveLength(1);
    expect(pi.virtuals[0].provider).toBe('ofm-chain');
    expect(pi.virtuals[0].id).toBe('my-chain');
    expect(pi.virtuals[0].name).toBe('My Chain');
    expect(pi.virtuals[0].thinkingLevels).toEqual(['off']);
  });

  it('takes the intersection limits from the resolved links', async () => {
    const { internals } = await loadIndex();
    const pi = fakePi();
    const ctx = {
      modelRegistry: {
        find: (provider: string, id: string) => fakeModel(id, provider, {
          input: provider === 'p1' ? ['text', 'image'] : ['text'],
          contextWindow: provider === 'p1' ? 200000 : 100000,
          maxTokens: provider === 'p1' ? 8000 : 4000,
          thinkingLevelMap: { off: 'off', low: 'low' },
        }),
      },
    };
    const chain = { id: 'chain:x', name: 'X', models: ['p1/a', 'p2/b'], strategy: 'fallback', stickyLimit: 1, enabled: true };
    internals.registerChain(pi, chain, ctx);
    const registered = pi.virtuals[0];
    expect(registered.input).toEqual(['text']);
    expect(registered.contextWindow).toBe(100000);
    expect(registered.maxTokens).toBe(4000);
    expect(registered.thinkingLevels).toEqual(['off', 'low']);
  });

  it('routes to the first live link and clamps the level', async () => {
    const { internals } = await loadIndex();
    const pi = fakePi();
    const routeCtx = {
      modelRegistry: {
        find: (provider: string, id: string) => fakeModel(id, provider, { thinkingLevelMap: { off: 'off', low: 'low' } }),
      },
    };
    const chain = { id: 'chain:y', name: 'Y', models: ['p1/a', 'p1/b'], strategy: 'fallback', stickyLimit: 1, enabled: true };
    internals.registerChain(pi, chain);
    const route = pi.virtuals[0].route;
    const decision = route({ reason: 'user', thinkingLevel: 'high', state: {}, messages: [] }, routeCtx);
    expect(decision.model.id).toBe('a');
    expect(decision.thinkingLevel).toBe('low');
    expect(decision.state.lastPick).toBe('p1/a');
  });

  it('refuses to route when no link resolves right now', async () => {
    const { internals } = await loadIndex();
    const pi = fakePi();
    const chain = { id: 'chain:z', name: 'Z', models: ['p1/a'], strategy: 'fallback', stickyLimit: 1, enabled: true };
    internals.registerChain(pi, chain);
    expect(() => pi.virtuals[0].route({ reason: 'user', state: {}, messages: [] }, { modelRegistry: { find: () => undefined } }))
      .toThrow(/no link that exists right now/);
  });
});

describe('internals capability helpers', () => {
  it('re-exports intersectCapabilities and normalizeChains', async () => {
    const { internals } = await loadIndex();
    expect(internals.normalizeChains([{ name: 'C', models: ['p/a'] }])).toHaveLength(1);
    expect(internals.intersectCapabilities([])).toEqual({});
  });
});

describe('factory', () => {
  it('registers both lanes, the command and answers with snapshots offline', async () => {
    const ofmProvider = (await loadIndex()).default;
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline');
    });
    const pi = fakePi();
    await ofmProvider(pi);
    const ids = pi.providers.map(([id]) => id);
    expect(ids).toContain('ofm-kilo');
    expect(ids).toContain('ofm-opencode');
    expect(pi.providers[0][1].models.length).toBeGreaterThan(10);
    expect(pi.commands.has('ofm')).toBe(true);
    // The debug log write was spied away.
    // N-91: the factory no longer appends debug lines to /tmp.
    expect(fs.appendFileSync).not.toHaveBeenCalled();
  });

  it('serves live rosters when the listings answer', async () => {
    const ofmProvider = (await loadIndex()).default;
    vi.stubGlobal('fetch', (input: any) => {
      const url = String(input);
      if (url.includes('kilo')) return Promise.resolve(listingResponse([{ id: 'kilo/one:free', isFree: true, name: 'One' }]));
      return Promise.resolve(listingResponse([{ id: 'beam-free', name: 'Beam', api: { 'chat-completions': {} } }]));
    });
    const pi = fakePi();
    await ofmProvider(pi);
    const kilo = pi.providers.find(([id]) => id === 'ofm-kilo')!;
    expect(kilo[1].models).toHaveLength(1);
    const opencode = pi.providers.find(([id]) => id === 'ofm-opencode')!;
    expect(opencode[1].models).toHaveLength(1);
  });

  it('shows the notice once on an interactive session start', async () => {
    const ofmProvider = (await loadIndex()).default;
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline');
    });
    const pi = fakePi();
    await ofmProvider(pi);
    const noticeHandlers = pi.handlers.get('session_start') ?? [];
    const notify = vi.fn();
    noticeHandlers[noticeHandlers.length - 1]({}, { hasUI: true, ui: { notify } });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][1]).toBe('warning');
    // A second session is silent.
    const notify2 = vi.fn();
    noticeHandlers[noticeHandlers.length - 1]({}, { hasUI: true, ui: { notify: notify2 } });
    expect(notify2).not.toHaveBeenCalled();
  });

  it('stays silent on a session without UI', async () => {
    const ofmProvider = (await loadIndex()).default;
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline');
    });
    const pi = fakePi();
    await ofmProvider(pi);
    const handlers = pi.handlers.get('session_start') ?? [];
    const notify = vi.fn();
    handlers.forEach((handler) => handler({}, { hasUI: false, ui: { notify } }));
    expect(notify).not.toHaveBeenCalled();
  });

  it('appends an active prompt family to the system prompt', async () => {
    const ofmProvider = (await loadIndex()).default;
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline');
    });
    const { writeSaver } = await import('../saver-store.js');
    writeSaver({ caveman: 'full' });
    const pi = fakePi();
    await ofmProvider(pi);
    const handlers = pi.handlers.get('before_agent_start') ?? [];
    let result: any;
    for (const handler of handlers) result = handler({ systemPrompt: 'user rules' }) ?? result;
    expect(result.systemPrompt.startsWith('user rules')).toBe(true);
    expect(result.systemPrompt.length).toBeGreaterThan(20);
  });
});