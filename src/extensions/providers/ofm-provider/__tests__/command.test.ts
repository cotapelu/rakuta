/**
 * Unit tests for the /ofm command surface: status, refresh, saver verbs and
 * the chain subcommands (add / edit / set / remove / enable / disable).
 *
 * The command is driven through the registered handler with a fake context, so
 * every notification the user would see is asserted.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  const homedir = () => process.env.OFM_DATA_DIR ?? actual.homedir();
  return { ...actual, homedir, default: { ...actual, homedir } };
});

async function loadOfm() {
  vi.resetModules();
  return import('../index.js');
}

let dataDir: string;
let original: string | undefined;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofm-cmd-'));
  original = process.env.OFM_DATA_DIR;
  process.env.OFM_DATA_DIR = dataDir;
  vi.spyOn(fs, 'appendFileSync').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  if (original === undefined) delete process.env.OFM_DATA_DIR;
  else process.env.OFM_DATA_DIR = original;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

/** Build the fake pi + ctx and return the /ofm command handler and spies. */
async function bootOfm(options: { fetch?: any; models?: Record<string, any> } = {}) {
  if (options.fetch) {
    vi.stubGlobal('fetch', options.fetch);
  } else {
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline');
    });
  }
  const ofmProvider = (await loadOfm()).default;
  const notify = vi.fn();
  const providers: Array<[string, any]> = [];
  const virtuals: any[] = [];
  const unregistered: string[] = [];
  const pi = {
    handlers: new Map<string, Array<(...args: any[]) => any>>(),
    on(event: string, handler: (...args: any[]) => any) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
    },
    registerProvider(id: string, payload: any) {
      providers.push([id, payload]);
    },
    unregisterProvider(id: string) {
      unregistered.push(id);
    },
    registerVirtualModel(payload: any) {
      virtuals.push(payload);
    },
    unregisterVirtualModel(_provider: string, id: string) {
      unregistered.push(id);
    },
    registerCommand(name: string, payload: any) {
      (this as any).command = payload.handler;
    },
  };
  await ofmProvider(pi);
  const models = options.models ?? {};
  const ctx = {
    hasUI: true,
    modelRegistry: {
      find: (provider: string, id: string) => models[`${provider}/${id}`] ?? undefined,
      getModelsOfType: (_type: string, _provider: string) => [],
    },
    ui: {
      notify,
      input: vi.fn(),
      editor: vi.fn(),
      select: vi.fn(),
    },
  };
  return { command: (pi as any).command, ctx, notify, providers, virtuals, unregistered };
}

const kiloModel = { id: 'reflection-beam-free', provider: 'ofm-kilo', input: ['text'], contextWindow: 131072, maxTokens: 32768 };

describe('/ofm status', () => {
  it('reports the lane sizes and a clean tree without UI noise', async () => {
    const { command, ctx, notify } = await bootOfm();
    ctx.hasUI = false;
    await command('', ctx);
    // head defaults to status; without UI the notify stays silent.
    expect(notify).not.toHaveBeenCalled();
  });

  it('notifies the lane counts with UI', async () => {
    const { command, ctx, notify } = await bootOfm();
    await command('', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('ofm-kilo:'), 'info');
  });
});

describe('/ofm refresh', () => {
  it('re-registers both providers and reports counts', async () => {
    const { command, ctx, notify, providers, unregistered } = await bootOfm();
    const before = providers.length;
    await command('refresh', ctx);
    expect(unregistered).toContain('ofm-kilo');
    expect(providers.length).toBe(before + 2);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('refreshed:'), 'info');
  });
});

describe('/ofm saver', () => {
  it('reports the switches with no verb', async () => {
    const { command, ctx, notify } = await bootOfm();
    await command('saver', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('token saver: OFF'), 'info');
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('no request measured yet'), 'info');
  });

  it('turns the saver on and off', async () => {
    const { command, ctx, notify } = await bootOfm();
    await command('saver on', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('token saver on'), 'info');
    const { readSaver } = await import('../saver-store.js');
    expect(readSaver().rtk).toBe(true);
    await command('saver off', ctx);
    expect(readSaver().rtk).toBe(false);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('token saver off'), 'info');
  });

  it('sets a caveman level and refuses an unknown one', async () => {
    const { command, ctx, notify } = await bootOfm();
    await command('saver caveman full', ctx);
    const { readSaver } = await import('../saver-store.js');
    expect(readSaver().caveman).toBe('full');
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('caveman full'), 'info');
    await command('saver caveman nonsense', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('usage: /ofm saver caveman'), 'info');
  });

  it('turns a family off with the off level', async () => {
    const { command, ctx, notify } = await bootOfm();
    await command('saver ponytail off', ctx);
    const { readSaver } = await import('../saver-store.js');
    expect(readSaver().ponytail).toBe('off');
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('ponytail off'), 'info');
  });

  it('refuses an unknown ponytail level', async () => {
    const { command, ctx, notify } = await bootOfm();
    await command('saver ponytail ultra-max', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('usage: /ofm saver ponytail'), 'info');
  });

  it('reports usage for an unknown verb', async () => {
    const { command, ctx, notify } = await bootOfm();
    await command('saver frobnicate', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('usage: /ofm saver on|off'), 'info');
  });

  it('stats reports an empty reading set', async () => {
    const { command, ctx, notify } = await bootOfm();
    await command('saver stats', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('no request measured yet'), 'info');
  });
});

describe('/ofm chain add', () => {
  it('adds a chain with live links and stores it', async () => {
    const { command, ctx, notify, virtuals } = await bootOfm({ models: { 'ofm-kilo/reflection-beam-free': kiloModel } });
    await command('chain add My Chain | ofm-kilo/reflection-beam-free', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('added with 1/1 links live'), 'info');
    expect(virtuals).toHaveLength(1);
    const { readChains } = await import('../chain-store.js');
    const stored = readChains();
    expect(stored[0].name).toBe('My Chain');
    expect(stored[0].models).toEqual(['ofm-kilo/reflection-beam-free']);
  });

  it('names dead links but still adds', async () => {
    const { command, ctx, notify } = await bootOfm({ models: { 'ofm-kilo/reflection-beam-free': kiloModel } });
    await command('chain add C | ofm-kilo/reflection-beam-free | ofm-kilo/missing', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('not resolving right now'), 'info');
    const { readChains } = await import('../chain-store.js');
    expect(readChains()).toHaveLength(1);
  });

  it('refuses an add whose links are all dead', async () => {
    const { command, ctx, notify } = await bootOfm({ models: {} });
    await command('chain add C | ofm-kilo/missing', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('no link resolves right now'), 'info');
    const { readChains } = await import('../chain-store.js');
    expect(readChains()).toHaveLength(0);
  });

  it('reports a parse error with an example', async () => {
    const { command, ctx, notify } = await bootOfm();
    await command('chain add NoLinks', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/usage: \/ofm chain add/), 'info');
  });

  it('refuses a bad link spelling', async () => {
    const { command, ctx, notify } = await bootOfm();
    await command('chain add C | bad-link', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('is not a provider/model link'), 'info');
  });
});

describe('/ofm chain list / remove / enable / disable', () => {
  const seed = async (command: any, ctx: any, models = { 'ofm-kilo/reflection-beam-free': kiloModel }) => {
    ctx.modelRegistry.find = (provider: string, id: string) => (models as any)[`${provider}/${id}`];
    await command('chain add Seeded | ofm-kilo/reflection-beam-free', ctx);
  };

  it('lists the chains with a disabled marker', async () => {
    const { command, ctx, notify } = await bootOfm({ models: { 'ofm-kilo/reflection-beam-free': kiloModel } });
    await seed(command, ctx);
    notify.mockClear();
    await command('chain', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('chain:seeded'), 'info');
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('▶'), 'info');
  });

  it('reports an empty chain list', async () => {
    const { command, ctx, notify } = await bootOfm();
    await command('chain', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('no chains yet'), 'info');
  });

  it('removes a chain and unregisters its virtual model', async () => {
    const { command, ctx, notify, unregistered } = await bootOfm({ models: { 'ofm-kilo/reflection-beam-free': kiloModel } });
    await seed(command, ctx);
    notify.mockClear();
    await command('chain remove Seeded', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('removed'), 'info');
    expect(unregistered).toContain('seeded');
    const { readChains } = await import('../chain-store.js');
    expect(readChains()).toHaveLength(0);
  });

  it('reports removing an unknown chain', async () => {
    const { command, ctx, notify } = await bootOfm();
    await command('chain remove Nope', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('no chain named'), 'info');
  });

  it('disables and re-enables a chain', async () => {
    const { command, ctx, notify, unregistered, virtuals } = await bootOfm({ models: { 'ofm-kilo/reflection-beam-free': kiloModel } });
    await seed(command, ctx);
    notify.mockClear();
    await command('chain disable Seeded', ctx);
    expect(unregistered).toContain('seeded');
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('disabled'), 'info');
    const before = virtuals.length;
    await command('chain enable Seeded', ctx);
    expect(virtuals.length).toBe(before + 1);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('enabled'), 'info');
  });

  it('skips a disabled chain when listing', async () => {
    const { command, ctx, notify } = await bootOfm({ models: { 'ofm-kilo/reflection-beam-free': kiloModel } });
    await seed(command, ctx);
    await command('chain disable Seeded', ctx);
    notify.mockClear();
    await command('chain', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('⏸'), 'info');
  });
});

describe('/ofm chain set', () => {
  const seed = async (command: any, ctx: any) => {
    await command('chain add Seeded | ofm-kilo/reflection-beam-free', ctx);
  };
  const boot = (models: Record<string, any> = { 'ofm-kilo/reflection-beam-free': kiloModel }) => bootOfm({ models });

  it('replaces the links through the file', async () => {
    const { command, ctx, notify } = await boot({ 'ofm-kilo/reflection-beam-free': kiloModel, 'ofm-kilo/other': { id: 'other', provider: 'ofm-kilo' } });
    await seed(command, ctx);
    notify.mockClear();
    await command('chain set Seeded links ofm-kilo/other', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('now links 1/1 live'), 'info');
    const { readChains } = await import('../chain-store.js');
    expect(readChains()[0].models).toEqual(['ofm-kilo/other']);
  });

  it('refuses a link replacement with dead links', async () => {
    const { command, ctx, notify } = await boot({ 'ofm-kilo/reflection-beam-free': kiloModel });
    await seed(command, ctx);
    notify.mockClear();
    await command('chain set Seeded links ofm-kilo/dead-one', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('no link resolves right now'), 'info');
  });

  it('sets the strategy with a sticky window', async () => {
    const { command, ctx, notify } = await boot();
    await seed(command, ctx);
    notify.mockClear();
    await command('chain set Seeded strategy round-robin:3', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('round-robin:3'), 'info');
    const { readChains } = await import('../chain-store.js');
    expect(readChains()[0].strategy).toBe('round-robin');
    expect(readChains()[0].stickyLimit).toBe(3);
  });

  it('refuses an unknown strategy', async () => {
    const { command, ctx, notify } = await boot();
    await seed(command, ctx);
    notify.mockClear();
    await command('chain set Seeded strategy smart', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('strategy must be fallback or round-robin'), 'info');
  });

  it('sets the sticky window alone', async () => {
    const { command, ctx, notify } = await boot();
    await seed(command, ctx);
    notify.mockClear();
    await command('chain set Seeded sticky 5', ctx);
    const { readChains } = await import('../chain-store.js');
    expect(readChains()[0].stickyLimit).toBe(5);
  });

  it('refuses a sticky window out of range', async () => {
    const { command, ctx, notify } = await boot();
    await seed(command, ctx);
    notify.mockClear();
    await command('chain set Seeded sticky 99', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('sticky must be 1..16'), 'info');
  });

  it('reports a usage error for an unknown chain', async () => {
    const { command, ctx, notify } = await boot();
    await command('chain set Nope strategy fallback', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('usage: /ofm chain set'), 'info');
  });

  it('reports a usage error for a malformed set', async () => {
    const { command, ctx, notify } = await boot();
    await command('chain set Seeded', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('usage: /ofm chain set'), 'info');
  });
});

describe('/ofm chain edit', () => {
  const boot = (models: Record<string, any> = { 'ofm-kilo/reflection-beam-free': kiloModel }) => bootOfm({ models });
  it('runs the wizard and stores the result', async () => {
    const { command, ctx, notify } = await boot({ 'ofm-kilo/reflection-beam-free': kiloModel, 'ofm-kilo/other': { id: 'other', provider: 'ofm-kilo' } });
    await command('chain add Seeded | ofm-kilo/reflection-beam-free', ctx);
    ctx.ui.input.mockResolvedValueOnce('Renamed');
    ctx.ui.editor.mockResolvedValueOnce('ofm-kilo/other\nofm-kilo/reflection-beam-free');
    ctx.ui.select.mockResolvedValueOnce('round-robin');
    ctx.ui.input.mockResolvedValueOnce('2');
    notify.mockClear();
    await command('chain edit Seeded', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('updated:'), 'info');
    const { readChains } = await import('../chain-store.js');
    const [chain] = readChains();
    expect(chain.name).toBe('Renamed');
    expect(chain.strategy).toBe('round-robin');
    expect(chain.stickyLimit).toBe(2);
    expect(chain.models).toEqual(['ofm-kilo/other', 'ofm-kilo/reflection-beam-free']);
  });

  it('cancels on an empty name', async () => {
    const { command, ctx, notify } = await boot();
    await command('chain add Seeded | ofm-kilo/reflection-beam-free', ctx);
    ctx.ui.input.mockResolvedValueOnce(undefined);
    notify.mockClear();
    await command('chain edit Seeded', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('edit cancelled'), 'info');
  });

  it('cancels on an empty editor', async () => {
    const { command, ctx, notify } = await boot();
    await command('chain add Seeded | ofm-kilo/reflection-beam-free', ctx);
    ctx.ui.input.mockResolvedValueOnce('Same');
    ctx.ui.editor.mockResolvedValueOnce(undefined);
    notify.mockClear();
    await command('chain edit Seeded', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('edit cancelled'), 'info');
  });

  it('refuses a bad link list', async () => {
    const { command, ctx, notify } = await boot();
    await command('chain add Seeded | ofm-kilo/reflection-beam-free', ctx);
    ctx.ui.input.mockResolvedValueOnce('Same');
    ctx.ui.editor.mockResolvedValueOnce('not a link');
    notify.mockClear();
    await command('chain edit Seeded', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('is not a provider/model link'), 'info');
  });

  it('cancels on an empty strategy', async () => {
    const { command, ctx, notify } = await boot();
    await command('chain add Seeded | ofm-kilo/reflection-beam-free', ctx);
    ctx.ui.input.mockResolvedValueOnce('Same');
    ctx.ui.editor.mockResolvedValueOnce('ofm-kilo/reflection-beam-free');
    ctx.ui.select.mockResolvedValueOnce(undefined);
    notify.mockClear();
    await command('chain edit Seeded', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('edit cancelled'), 'info');
  });

  it('refuses an edit with no live links', async () => {
    const { command, ctx, notify } = await boot();
    await command('chain add Seeded | ofm-kilo/reflection-beam-free', ctx);
    ctx.ui.input.mockResolvedValueOnce('Same');
    ctx.ui.editor.mockResolvedValueOnce('ofm-kilo/dead');
    ctx.ui.select.mockResolvedValueOnce('fallback');
    notify.mockClear();
    await command('chain edit Seeded', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('no link resolves right now'), 'info');
  });

  it('logs the interactive-required hint in headless mode (N-94 fixed)', async () => {
    // The notify helper is gated on ctx.hasUI, so the hint ALSO goes to the
    // logger — the headless session is the one that would swallow it.
    // Cycle 38: the hint moved from info to warn (a message the user must see
    // is warn-level; info is gated quiet by default), and it reaches STDERR,
    // not the console echo. Both halves are pinned here.
    const info = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const { command, ctx, notify } = await boot();
    await command('chain add Seeded | ofm-kilo/reflection-beam-free', ctx);
    ctx.hasUI = false;
    notify.mockClear();
    info.mockClear();
    await command('chain edit Seeded', ctx);
    expect(notify).not.toHaveBeenCalled();
    const written = info.mock.calls.map((c) => String(c[0])).join('');
    expect(written).toContain('[ofm-provider]');
    expect(written).toContain('[WARN]');
    expect(written).toContain('needs an interactive session');
    info.mockRestore();
  });

  it('reports an unknown chain', async () => {
    const { command, ctx, notify } = await boot();
    await command('chain edit Nope', ctx);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('no chain named'), 'info');
  });
});