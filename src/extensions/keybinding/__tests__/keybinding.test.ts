/**
 * Unit tests for the keybinding extension: terminal key normalisation and the
 * session_start wiring.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// homedir is redirected so loadKeybindings reads a config under the temp dir.
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  const homedir = () => process.env.OFM_DATA_DIR ?? actual.homedir();
  return { ...actual, homedir, default: { ...actual, homedir } };
});

import { normalizeTerminalKey, registerKeybindingExtension } from '../keybinding-extension.js';
import { CONFIG_DIR_NAME } from '@earendil-works/pi-coding-agent';

/** The config file the extension reads, under the package's dot-directory. */
function writeKeybindingsConfig(bindings: Record<string, string>): void {
  const dir = path.join(process.env.OFM_DATA_DIR ?? os.homedir(), CONFIG_DIR_NAME);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ keybindings: bindings }));
}

describe('normalizeTerminalKey', () => {
  it('lowercases a single printable character', () => {
    expect(normalizeTerminalKey('A')).toBe('a');
    expect(normalizeTerminalKey('t')).toBe('t');
  });

  it('ignores escape but maps ctrl-letter control codes', () => {
    expect(normalizeTerminalKey('\x1b')).toBeNull();
    expect(normalizeTerminalKey('\x01')).toBe('ctrl+a');
    expect(normalizeTerminalKey('\x1a')).toBe('ctrl+z');
  });

  it('rejects a non-escape multi-byte sequence', () => {
    expect(normalizeTerminalKey('ab')).toBeNull();
  });

  it('maps SS3 function keys F1-F4', () => {
    expect(normalizeTerminalKey('\x1bOP')).toBe('f1');
    expect(normalizeTerminalKey('\x1bOS')).toBe('f4');
    expect(normalizeTerminalKey('\x1bOX')).toBeNull();
  });

  it('maps simple arrows', () => {
    expect(normalizeTerminalKey('\x1b[A')).toBe('up');
    expect(normalizeTerminalKey('\x1b[B')).toBe('down');
    expect(normalizeTerminalKey('\x1b[C')).toBe('right');
    expect(normalizeTerminalKey('\x1b[D')).toBe('left');
  });

  it('maps home/end and the tilde function table', () => {
    expect(normalizeTerminalKey('\x1b[H')).toBe('home');
    expect(normalizeTerminalKey('\x1b[F')).toBe('end');
    expect(normalizeTerminalKey('\x1b[15~')).toBe('f5');
    expect(normalizeTerminalKey('\x1b[24~')).toBe('f12');
    expect(normalizeTerminalKey('\x1b[1~')).toBeNull(); // unknown tilde number
  });

  it('decodes CSI modifiers into ctrl/alt/shift combos', () => {
    // xterm modifier = 1 + bitmask(shift=1, alt=2, ctrl=4).
    expect(normalizeTerminalKey('\x1b[1;5A')).toBe('ctrl+up');
    expect(normalizeTerminalKey('\x1b[1;3A')).toBe('alt+up');
    expect(normalizeTerminalKey('\x1b[1;7A')).toBe('ctrl+alt+up');
    expect(normalizeTerminalKey('\x1b[1;2C')).toBe('shift+right');
    // The decoder emits ctrl, then alt, then shift — alt+shift for mask 3.
    expect(normalizeTerminalKey('\x1b[1;4D')).toBe('alt+shift+left');
  });

  it('rejects garbage or unmatched CSI shapes', () => {
    expect(normalizeTerminalKey('\x1b[1;xA')).toBeNull();
    expect(normalizeTerminalKey('\x1b[999ZZ')).toBeNull();
    expect(normalizeTerminalKey('\x1b[1;5Z')).toBeNull();
  });
});

describe('registerKeybindingExtension', () => {
  let dataDir: string;
  let original: string | undefined;
  let inputs: Array<(data: string) => any>;
  let unsubscribe: ReturnType<typeof vi.fn>;
  let sendUserMessage: ReturnType<typeof vi.fn>;
  let notify: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofm-keys-'));
    original = process.env.OFM_DATA_DIR;
    process.env.OFM_DATA_DIR = dataDir;
    inputs = [];
    unsubscribe = vi.fn();
    sendUserMessage = vi.fn();
    notify = vi.fn();
  });

  afterEach(() => {
    if (original === undefined) delete process.env.OFM_DATA_DIR;
    else process.env.OFM_DATA_DIR = original;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const fakeApi = () => ({ on: vi.fn(), sendUserMessage }) as any;
  const fakeCtx = (overrides: { isIdle?: () => boolean; hasUI?: boolean } = {}) => ({
    ui: {
      onTerminalInput: (cb: (data: string) => any) => {
        inputs.push(cb);
        return unsubscribe;
      },
      notify,
    },
    isIdle: overrides.isIdle ?? (() => true),
    hasUI: overrides.hasUI ?? true,
  }) as any;

  const start = async (bindings: Record<string, string>, ctx?: any) => {
    writeKeybindingsConfig(bindings);
    const api = fakeApi();
    registerKeybindingExtension(api);
    const handler = api.on.mock.calls.find((call: any[]) => call[0] === 'session_start')![1];
    await handler({}, ctx ?? fakeCtx());
    return api;
  };

  it('rejects a single key without ctrl+shift modifier', async () => {
    await start({ team: 't' });
    expect(inputs[0]('t')).toBeUndefined();
    expect(sendUserMessage).not.toHaveBeenCalled();
  });

  it('rejects ctrl-only key without shift modifier', async () => {
    await start({ tree: 'ctrl+r' });
    expect(inputs[0]('\x12')).toBeUndefined(); // ctrl+r, thiếu shift
    expect(sendUserMessage).not.toHaveBeenCalled();
  });

  it('passes an unbound key through', async () => {
    await start({ team: 'ctrl+shift+t' });
    expect(inputs[0]('z')).toBeUndefined();
    expect(sendUserMessage).not.toHaveBeenCalled();
  });

  it('passes terminal data through while the agent is busy', async () => {
    await start({ team: 'ctrl+shift+t' }, fakeCtx({ isIdle: () => false }));
    expect(inputs[0]('t')).toBeUndefined();
    expect(sendUserMessage).not.toHaveBeenCalled();
  });

  it('does nothing when no bindings are configured', async () => {
    await start({});
    expect(inputs).toHaveLength(0);
  });

  it('tolerates a damaged config file', async () => {
    const dir = path.join(dataDir, CONFIG_DIR_NAME);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.json'), '{broken');
    const api = fakeApi();
    registerKeybindingExtension(api);
    const handler = api.on.mock.calls.find((call: any[]) => call[0] === 'session_start')![1];
    await expect(handler({}, fakeCtx())).resolves.toBeUndefined();
    expect(inputs).toHaveLength(0);
  });

  it('requires ctrl+shift modifier to fire a bound command', async () => {
    // \x1b[1;6C = CSI with modifier 6 (ctrl+shift) on arrow right
    await start({ team: 'ctrl+shift+right' });
    expect(inputs[0]('\x1b[1;6C')).toEqual({ consume: true });
    expect(sendUserMessage).toHaveBeenCalledWith('/team');
  });

  it('notifies when the slash command fails to dispatch', async () => {
    sendUserMessage.mockImplementation(() => {
      throw new Error('dispatch failed');
    });
    await start({ team: 'ctrl+shift+right' });
    inputs[0]('\x1b[1;6C'); // ctrl+shift+right
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('dispatch failed'), 'error');
  });

  it('unsubscribes the listener on session shutdown', async () => {
    const api = await start({ team: 't' });
    const shutdown = api.on.mock.calls.find((call: any[]) => call[0] === 'session_shutdown')![1];
    shutdown();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});