/**
 * Unit tests for the context logger extension: PII redaction, the disabled
 * flag, the default path and the failure path.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import contextLogger from '../context-logger.js';

// fs is faked: the default log path is RELATIVE to the process cwd, and a real
// write would land inside the repository (finding N-93: the default path is
// derived from the home directory's name, not the agent dir's).
const mocks = vi.hoisted(() => {
  const appended: Array<{ file: string; data: string }> = [];
  const fakeFs = { existsSync: vi.fn(() => true), mkdirSync: vi.fn() };
  const appendFile = vi.fn(async (file: string, data: string) => {
    appended.push({ file, data });
  });
  return { appended, fakeFs, appendFile };
});
const { appended, fakeFs, appendFile } = mocks;
// The factories reference `mocks.*` directly: only the vi.hoisted binding is
// hoisted above the static imports, the destructured consts are not.
vi.mock('node:fs', () => ({ ...mocks.fakeFs, default: mocks.fakeFs }));
vi.mock('node:fs/promises', () => ({ appendFile: mocks.appendFile, default: { appendFile: mocks.appendFile } }));

const fakePi = (flags: Record<string, unknown>) => ({
  registerFlag: vi.fn(),
  on: vi.fn(),
  getFlag: (name: string) => flags[name],
}) as any;

/** Run the extension and return its before_provider_request handler. */
function handler(flags: Record<string, unknown>) {
  const pi = fakePi(flags);
  const result = contextLogger(pi);
  expect(result).toEqual({});
  const call = pi.on.mock.calls.find((entry: any[]) => entry[0] === 'before_provider_request')!;
  return call[1];
}

beforeEach(() => {
  appended.length = 0;
  fakeFs.existsSync.mockClear();
  fakeFs.mkdirSync.mockClear();
  appendFile.mockClear();
  fakeFs.existsSync.mockReturnValue(true);
});
afterEach(() => {
  vi.clearAllMocks();
});

describe('contextLogger', () => {
  it('registers both flags', () => {
    const pi = fakePi({});
    contextLogger(pi);
    const names = pi.registerFlag.mock.calls.map((call: any[]) => call[0]);
    expect(names).toEqual(['contextLogFile', 'contextLogAppend']);
  });

  it('writes a redacted JSON line to the configured file', async () => {
    const logFile = path.join('tmpdir', 'ctx', 'context.log');
    const handlerFn = handler({ contextLogFile: logFile });
    await handlerFn({
      payload: {
        model: { id: 'm1' },
        context: {
          messages: [
            { role: 'user', content: 'mail me at jane@example.com, SSN 123-45-6789, phone 0123456789' },
            { role: 'tool', content: 'api_key: "sk-abcdef123456"' },
          ],
          password: 'hunter2',
        },
        options: { headers: { authorization: 'Bearer x' } },
      },
    });
    expect(appended).toHaveLength(1);
    expect(appended[0].file).toBe(logFile);
    const written = appended[0].data;
    expect(written.endsWith('\n')).toBe(true);
    const entry = JSON.parse(written.trim());
    expect(entry.model).toEqual({ id: 'm1' });
    expect(entry.context.messages[0].content).toContain('[REDACTED_EMAIL]');
    expect(entry.context.messages[0].content).toContain('[REDACTED_SSN]');
    expect(entry.context.messages[0].content).toContain('[REDACTED_PHONE]');
    expect(entry.context.messages[1].content).toContain('[REDACTED_SECRET]');
    expect(entry.context.password).toBe('[REDACTED]');
    expect(entry.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('redacts nested structures recursively', async () => {
    const logFile = path.join('tmpdir', 'nested.log');
    const handlerFn = handler({ contextLogFile: logFile });
    await handlerFn({
      payload: {
        model: 'm',
        context: { deep: { list: [{ token: 'abc', keep: 1 }, null, 'call 0123456789'] } },
        options: {},
      },
    });
    const entry = JSON.parse(appended[0].data.trim());
    expect(entry.context.deep.list[0].token).toBe('[REDACTED]');
    expect(entry.context.deep.list[0].keep).toBe(1);
    expect(entry.context.deep.list[1]).toBeNull();
    expect(entry.context.deep.list[2]).toBe('call [REDACTED_PHONE]');
  });

  it('does not write when the flag is "false" or empty', async () => {
    for (const value of ['false', '']) {
      const handlerFn = handler({ contextLogFile: value });
      await handlerFn({ payload: { model: 'm', context: {}, options: {} } });
    }
    expect(appended).toHaveLength(0);
  });

  it('logs to the user config directory by default (N-93 fixed)', async () => {
    const handlerFn = handler({ contextLogFile: undefined });
    await handlerFn({ payload: { model: 'm', context: { a: 1 }, options: {} } });
    // The default is an ABSOLUTE path under the user's config directory, not a
    // cwd-relative one derived from the home directory's name.
    expect(appended).toHaveLength(1);
    expect(path.isAbsolute(appended[0].file)).toBe(true);
    expect(appended[0].file.startsWith(os.homedir())).toBe(true);
    expect(appended[0].file.endsWith(path.join('context', 'context.log'))).toBe(true);
  });

  it('swallows a write failure without breaking the request', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    appendFile.mockRejectedValueOnce(new Error('EACCES'));
    const failing = handler({ contextLogFile: path.join('tmpdir', 'x.log') });
    await expect(failing({ payload: { model: 'm', context: {}, options: {} } })).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith('[context-logger]', 'Failed to write log:', expect.anything());
  });
});