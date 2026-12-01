/**
 * Unit tests for the context logger extension: PII redaction, the disabled
 * flag, the default path and the failure path.
 *
 * fs is faked: the default log path is RELATIVE to the process cwd, and a real
 * write would land inside the repository (vendor finding N-93). The SDK is
 * faked so `getAgentDir()` cannot touch the machine's home directory.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import { logger } from '../../logger.js';
import contextLogger from '../../extensions/context-logger.js';

const mocks = vi.hoisted(() => {
  const appended: Array<{ file: string; data: string }> = [];
  const fakeFs = { existsSync: vi.fn(() => true), mkdirSync: vi.fn() };
  const appendFile = vi.fn(async (file: string, data: string) => {
    appended.push({ file, data });
  });
  return { appended, fakeFs, appendFile };
});
const { appended, fakeFs, appendFile } = mocks;

vi.mock('node:fs', () => ({ ...mocks.fakeFs, default: mocks.fakeFs }));
vi.mock('node:fs/promises', () => ({ appendFile: mocks.appendFile, default: { appendFile: mocks.appendFile } }));
vi.mock('@earendil-works/pi-coding-agent', () => ({ getAgentDir: () => '/tmp/jf-ctx-agent/x' }));

const fakePi = (flags: Record<string, unknown>) => ({
  registerFlag: vi.fn(),
  on: vi.fn(),
  getFlag: (name: string) => flags[name],
}) as any;

/** Run the extension and return its before_provider_request handler. */
function handler(flags: Record<string, unknown>) {
  const pi = fakePi(flags);
  expect(contextLogger(pi)).toEqual({});
  const call = pi.on.mock.calls.find((entry: any[]) => entry[0] === 'before_provider_request')!;
  return call[1];
}

/** Invoke the handler with a payload and parse the single written JSON line. */
async function loggedEntry(flags: Record<string, unknown>, payload: unknown) {
  await handler(flags)({ payload });
  return JSON.parse(appended[0].data.trim());
}

const PII_PAYLOAD = {
  model: { id: 'm1' },
  context: {
    messages: [
      { role: 'user', content: 'mail jane@example.com, SSN 123-45-6789, phone 0123456789' },
      { role: 'tool', content: 'api_key: "sk-abcdef123456"' },
    ],
    password: 'hunter2',
  },
  options: {},
};

beforeEach(() => {
  appended.length = 0;
  fakeFs.existsSync.mockReturnValue(true);
  fakeFs.existsSync.mockClear();
  fakeFs.mkdirSync.mockClear();
  appendFile.mockClear();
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
    await handler({ contextLogFile: logFile })({ payload: PII_PAYLOAD });
    expect(appended).toHaveLength(1);
    expect(appended[0].file).toBe(logFile);
    expect(appended[0].data.endsWith('\n')).toBe(true);
    const entry = JSON.parse(appended[0].data.trim());
    expect(entry.model).toEqual({ id: 'm1' });
    expect(entry.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('redacts emails, SSNs, phone numbers and quoted secret values', async () => {
    const entry = await loggedEntry({ contextLogFile: 'x.log' }, PII_PAYLOAD);
    const messages = entry.context.messages;
    expect(messages[0].content).toBe('mail [REDACTED_EMAIL], SSN [REDACTED_SSN], phone [REDACTED_PHONE]');
    expect(messages[1].content).toBe('[REDACTED_SECRET]');
  });

  it('redacts values of keys named like secrets', async () => {
    const entry = await loggedEntry({ contextLogFile: 'x.log' }, PII_PAYLOAD);
    expect(entry.context.password).toBe('[REDACTED]');
  });

  it('redacts nested structures recursively, keeping other values', async () => {
    const entry = await loggedEntry({ contextLogFile: 'x.log' }, {
      model: 'm',
      context: { deep: { list: [{ token: 'abc', keep: 1, u: undefined }, null, 'call 0123456789'] } },
      options: {},
    });
    const list = entry.context.deep.list;
    expect(list[0].token).toBe('[REDACTED]');
    expect(list[0].keep).toBe(1);
    expect(list[1]).toBeNull();
    expect(list[2]).toBe('call [REDACTED_PHONE]');
  });

  it('does not write when the flag is "false" or empty', async () => {
    for (const value of ['false', '']) {
      await handler({ contextLogFile: value })({ payload: { model: 'm', context: {}, options: {} } });
    }
    expect(appended).toHaveLength(0);
  });

  it('creates the log directory when missing', async () => {
    fakeFs.existsSync.mockReturnValue(false);
    await handler({ contextLogFile: path.join('newdir', 'context.log') })({ payload: { model: 'm', context: {}, options: {} } });
    expect(fakeFs.mkdirSync).toHaveBeenCalledWith(path.join('newdir'), { recursive: true });
  });

  it('uses the default relative path when no flag is set (finding N-93)', async () => {
    await handler({ contextLogFile: undefined })({ payload: { model: 'm', context: { a: 1 }, options: {} } });
    expect(appended).toHaveLength(1);
    expect(path.isAbsolute(appended[0].file)).toBe(false);
    expect(appended[0].file.endsWith(path.join('context', 'context.log'))).toBe(true);
  });

  it('swallows a write failure and reports it through the logger', async () => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    appendFile.mockRejectedValueOnce(new Error('EACCES'));
    const failing = handler({ contextLogFile: path.join('tmpdir', 'x.log') });
    await expect(failing({ payload: { model: 'm', context: {}, options: {} } })).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith('[ContextLogger] Failed to write log:', expect.anything());
  });
});