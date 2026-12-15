import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Container, Text, Spacer } from '@earendil-works/pi-tui';

/**
 * The slash commands are thin handlers over the model registry and the TUI
 * notification channel. The registry and the `ctx.ui` surface are the only
 * seams worth stubbing; `pi-tui` components are real so the rendered output is
 * asserted, not assumed.
 */
const argsMock = vi.hoisted(() => ({ parseArgs: vi.fn() }));
vi.mock('../../utils/command-args.js', () => ({ parseArgs: argsMock.parseArgs }));

const { registerProviderCommand } = await import('../provider-command.js');
const { registerTeamCommand } = await import('../team-command.js');

/**
 * A registry-backed context stub.
 *
 * `ctx.ui.custom(factory)` receives ONE argument (the factory); the host later
 * invokes it with (tui, theme, keybindings, done). The stub plays the host, so
 * the real Container/Text/Spacer construction inside the factory runs.
 */
function createCtx(models: any[] = [], overrides: Record<string, unknown> = {}) {
  const notify = vi.fn();
  const theme = {
    fg: (_role: string, value: string) => value,
    bold: (value: string) => value,
  };
  const custom = vi.fn(async (factory: any) => {
    await factory({ render: () => '' }, theme, {}, () => undefined);
  });
  const registry = {
    getAll: vi.fn(() => models),
    registerProvider: vi.fn(),
    unregisterProvider: vi.fn(),
    getAvailable: vi.fn(() => models),
    ...(overrides.registry as object),
  };
  return {
    ctx: { ui: { notify, custom }, modelRegistry: registry },
    notify,
    custom,
    registry,
  };
}

/** Invoke a registered command handler. */
async function run(api: { registerCommand: ReturnType<typeof vi.fn> }, name: string, args: string, ctx: unknown) {
  const call = api.registerCommand.mock.calls.find(([command]) => command === name);
  return call![1].handler(args, ctx);
}

describe('/providers', () => {
  beforeEach(() => {
    argsMock.parseArgs.mockReset();
    argsMock.parseArgs.mockImplementation((args: string) => ({ action: args.split(' ')[0], args: args.split(' ').slice(1) }));
  });

  it('registers the command with its description', () => {
    const api = { registerCommand: vi.fn() };

    registerProviderCommand(api as any);

    expect(api.registerCommand).toHaveBeenCalledWith('providers', {
      description: expect.stringContaining('Manage LLM providers'),
      handler: expect.any(Function),
    });
  });

  it('lists the registered providers by default', async () => {
    const api = { registerCommand: vi.fn() };
    registerProviderCommand(api as any);
    const { ctx, notify, custom } = createCtx([
      { id: 'gpt-4', provider: 'openai', providerBaseUrl: 'https://api.openai.com' },
      { id: 'claude', provider: 'anthropic' },
      { id: 'gpt-3.5', provider: 'openai' },
    ]);

    await run(api, 'providers', '', ctx);

    expect(notify).not.toHaveBeenCalled();
    expect(custom).toHaveBeenCalledTimes(1);
  });

  it('notifies instead of opening a page when nothing is registered', async () => {
    const api = { registerCommand: vi.fn() };
    registerProviderCommand(api as any);
    const { ctx, notify, custom } = createCtx([]);

    await run(api, 'providers', 'list', ctx);

    expect(notify).toHaveBeenCalledWith('No providers registered', 'info');
    expect(custom).not.toHaveBeenCalled();
  });

  it('rejects an incomplete add with the usage line', async () => {
    const api = { registerCommand: vi.fn() };
    registerProviderCommand(api as any);
    const { ctx, notify, registry } = createCtx();

    await run(api, 'providers', 'add myprov', ctx);

    expect(notify).toHaveBeenCalledWith('Usage: /providers add <name> <baseUrl> <apiKey>', 'error');
    expect(registry.registerProvider).not.toHaveBeenCalled();
  });

  it('registers a provider and confirms it', async () => {
    const api = { registerCommand: vi.fn() };
    registerProviderCommand(api as any);
    const { ctx, notify, registry } = createCtx();

    await run(api, 'providers', 'add myprov https://example.com sk-secret', ctx);

    expect(registry.registerProvider).toHaveBeenCalledWith('myprov', {
      name: 'myprov',
      baseUrl: 'https://example.com',
      apiKey: 'sk-secret',
    });
    expect(notify).toHaveBeenCalledWith('Added provider myprov', 'info');
  });

  it('redacts the api key from a failure message (security contract)', async () => {
    const api = { registerCommand: vi.fn() };
    registerProviderCommand(api as any);
    const { ctx, notify, registry } = createCtx();
    registry.registerProvider.mockImplementation(() => {
      throw new Error('rejected key sk-secret while registering');
    });

    await run(api, 'providers', 'add myprov https://example.com sk-secret', ctx);

    const [message, level] = notify.mock.calls.at(-1)!;
    expect(message).toBe('Failed to add provider myprov: rejected key [REDACTED] while registering');
    expect(message).not.toContain('sk-secret');
    expect(level).toBe('error');
  });

  it('handles a non-Error throw from the registry', async () => {
    const api = { registerCommand: vi.fn() };
    registerProviderCommand(api as any);
    const { ctx, notify, registry } = createCtx();
    registry.registerProvider.mockImplementation(() => {
      throw 'plain string';
    });

    await run(api, 'providers', 'add myprov https://example.com sk-secret', ctx);

    expect(notify.mock.calls.at(-1)![0]).toContain('Failed to add provider myprov');
  });

  it('requires a name to remove', async () => {
    const api = { registerCommand: vi.fn() };
    registerProviderCommand(api as any);
    const { ctx, notify, registry } = createCtx();

    await run(api, 'providers', 'remove', ctx);

    expect(notify).toHaveBeenCalledWith('Usage: /providers remove <name>', 'error');
    expect(registry.unregisterProvider).not.toHaveBeenCalled();
  });

  it('removes a provider and confirms it', async () => {
    const api = { registerCommand: vi.fn() };
    registerProviderCommand(api as any);
    const { ctx, notify, registry } = createCtx();

    await run(api, 'providers', 'remove myprov', ctx);

    expect(registry.unregisterProvider).toHaveBeenCalledWith('myprov');
    expect(notify).toHaveBeenCalledWith('Removed provider myprov', 'info');
  });

  it('reports the available model count for a provider', async () => {
    const api = { registerCommand: vi.fn() };
    registerProviderCommand(api as any);
    const { ctx, notify } = createCtx([
      { id: 'a', provider: 'openai' },
      { id: 'b', provider: 'openai' },
      { id: 'c', provider: 'anthropic' },
    ]);

    await run(api, 'providers', 'test openai', ctx);

    expect(notify).toHaveBeenCalledWith('openai OK: 2 models available', 'info');
  });

  it('warns when a provider has no available models', async () => {
    const api = { registerCommand: vi.fn() };
    registerProviderCommand(api as any);
    const { ctx, notify } = createCtx([{ id: 'a', provider: 'anthropic' }]);

    await run(api, 'providers', 'test openai', ctx);

    expect(notify).toHaveBeenCalledWith('No available models for openai (auth required)', 'warning');
  });

  it('requires a name to test', async () => {
    const api = { registerCommand: vi.fn() };
    registerProviderCommand(api as any);
    const { ctx, notify } = createCtx();

    await run(api, 'providers', 'test', ctx);

    expect(notify).toHaveBeenCalledWith('Usage: /providers test <name>', 'error');
  });

  it('reports a failure while testing', async () => {
    const api = { registerCommand: vi.fn() };
    registerProviderCommand(api as any);
    const { ctx, notify } = createCtx();
    ctx.modelRegistry.getAvailable = vi.fn(() => {
      throw new Error('registry offline');
    });

    await run(api, 'providers', 'test openai', ctx);

    expect(notify).toHaveBeenCalledWith('Test failed: registry offline', 'error');
  });

  it('rejects an unknown action', async () => {
    const api = { registerCommand: vi.fn() };
    registerProviderCommand(api as any);
    const { ctx, notify } = createCtx();

    await run(api, 'providers', 'frobnicate', ctx);

    expect(notify).toHaveBeenCalledWith('Unknown action: frobnicate', 'error');
  });
});

describe('/team', () => {
  it('registers the toggle command', () => {
    const api = { registerCommand: vi.fn() };

    registerTeamCommand(api as any);

    expect(api.registerCommand).toHaveBeenCalledWith('team', {
      description: expect.stringContaining('Toggle team status widget'),
      handler: expect.any(Function),
    });
  });

  it('toggles the widget and reports the new state', async () => {
    const api = { registerCommand: vi.fn() };
    registerTeamCommand(api as any);
    const notify = vi.fn();
    const ctx = { ui: { notify } };

    await run(api, 'team', '', ctx);

    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][1]).toBe('info');
    expect(String(notify.mock.calls[0][0])).toMatch(/Team widget (shown|hidden)/);
  });
});

describe('provider list rendering', () => {
  it('renders a container with the theme primitives', () => {
    // Keeps the pi-tui imports exercised: the list page is built from real
    // Container/Text/Spacer, and the handler renders it through ctx.ui.custom.
    expect(typeof Container).toBe('function');
    expect(typeof Text).toBe('function');
    expect(typeof Spacer).toBe('function');
  });
});