/**
 * Unit tests for the context logger extension: PII redaction, the disabled
 * flag, the default path and the failure path.
 *
 * Payload shape pinned from pi-ai (anthropic-messages/buildParams): the
 * before_provider_request payload is the PROVIDER REQUEST PARAMS
 * ({ model, messages, system?, tools?, max_tokens, stream }) — not the
 * { model, context, options } triple the logger was originally written
 * against, so `context` used to be logged as null forever.
 *
 * fs is faked: the default log path is RELATIVE to the process cwd, and a real
 * write would land inside the repository (vendor finding N-93). The SDK is
 * faked so `getAgentDir()` cannot touch the machine's home directory.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import contextLogger from '../../extensions/context-logger.js';

const mocks = vi.hoisted(() => {
  const appended: Array<{ file: string; data: string }> = [];
  const fakeFs = { existsSync: vi.fn(() => true), mkdirSync: vi.fn() };
  const fsPromises = { access: vi.fn(async () => undefined), mkdir: vi.fn(async () => undefined) };
  const appendFile = vi.fn(async (file: string, data: string) => {
    appended.push({ file, data });
  });
  return { appended, fakeFs, fsPromises, appendFile };
});
const { appended, fakeFs, fsPromises, appendFile } = mocks;

vi.mock('node:fs', () => ({ ...mocks.fakeFs, default: mocks.fakeFs, promises: mocks.fsPromises }));
vi.mock('node:fs/promises', () => ({ ...mocks.fsPromises, appendFile: mocks.appendFile, default: { ...mocks.fsPromises, appendFile: mocks.appendFile } }));

const fakePi = (flags: Record<string, unknown>) => ({
  registerFlag: vi.fn(),
  on: vi.fn(),
  getFlag: (name: string) => flags[name],
}) as any;

/** Run the extension and return its before_provider_request handler. */
function handler(flags: Record<string, unknown>) {
  const pi = fakePi(flags);
  const result = contextLogger(pi);
  expect(result).toBeUndefined();
  const call = pi.on.mock.calls.find((entry: any[]) => entry[0] === 'before_provider_request')!;
  return call[1];
}

const PII_PAYLOAD = {
  model: 'm1',
  messages: [
    { role: 'user', content: 'mail jane@example.com, SSN 123-45-6789, phone 0123456789' },
    { role: 'tool', content: 'api_key: "sk-abcdef123456"' },
  ],
  system: 'You are a helper. password: correcthorsebatterystaple',
  max_tokens: 1024,
  stream: true,
};

/** Invoke the handler with a payload and parse the single written JSON line. */
async function loggedEntry(flags: Record<string, unknown>, payload: unknown) {
  await handler(flags)({ payload });
  return JSON.parse(appended[0].data.trim());
}

beforeEach(() => {
  appended.length = 0;
  fakeFs.existsSync.mockClear();
  fakeFs.mkdirSync.mockClear();
  fsPromises.access.mockClear();
  fsPromises.mkdir.mockClear();
  appendFile.mockClear();
  fakeFs.existsSync.mockReturnValue(true);
  fsPromises.access.mockResolvedValue(undefined);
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
    expect(entry.model).toBe('m1');
    expect(entry.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('logs the provider request params as context (never null)', async () => {
    const entry = await loggedEntry({ contextLogFile: 'x.log' }, PII_PAYLOAD);
    expect(entry.context).not.toBeNull();
    expect(entry.context.messages).toHaveLength(2);
    expect(entry.context.system).toContain('[REDACTED_SECRET]');
    // Conservative over-redaction: any key CONTAINING 'token' (max_tokens)
    // has its value redacted — a safe false positive, pinned as behaviour.
    expect(entry.context.max_tokens).toBe('[REDACTED]');
    expect(entry.context.stream).toBe(true);
  });

  it('redacts emails, SSNs, phone numbers and quoted secret values', async () => {
    const entry = await loggedEntry({ contextLogFile: 'x.log' }, PII_PAYLOAD);
    const messages = entry.context.messages;
    expect(messages[0].content).toBe('mail [REDACTED_EMAIL], SSN [REDACTED_SSN], phone [REDACTED_PHONE]');
    expect(messages[1].content).toBe('[REDACTED_SECRET]');
  });

  it('redacts values of keys named like secrets', async () => {
    const entry = await loggedEntry({ contextLogFile: 'x.log' }, PII_PAYLOAD);
    expect(entry.context.system).toBe('You are a helper. [REDACTED_SECRET]');
  });

  it('redacts secret values inside strings, quoted and unquoted', async () => {
    const entry = await loggedEntry({ contextLogFile: 'x.log' }, {
      model: 'm',
      messages: [
        { role: 'user', content: 'quoted api_key: "sk-abcdef123456" here' },
        { role: 'user', content: 'bare token: sk-abcdef123456 here' },
        { role: 'user', content: 'max_tokens: 1024 and stream: true stay' },
      ],
    });
    expect(entry.context.messages[0].content).toBe('quoted [REDACTED_SECRET] here');
    expect(entry.context.messages[1].content).toBe('bare [REDACTED_SECRET] here');
    expect(entry.context.messages[2].content).toBe('max_tokens: 1024 and stream: true stay');
  });

  it('redacts nested structures recursively, keeping other values', async () => {
    const entry = await loggedEntry({ contextLogFile: 'x.log' }, {
      model: 'm',
      tools: [{ name: 't', deep: { list: [{ token: 'abc', keep: 1, u: undefined }, null, 'call 0123456789'] } }],
    });
    const list = entry.context.tools[0].deep.list;
    expect(list[0].token).toBe('[REDACTED]');
    expect(list[0].keep).toBe(1);
    expect(list[1]).toBeNull();
    expect(list[2]).toBe('call [REDACTED_PHONE]');
  });

  it('treats a missing payload as an empty object', async () => {
    await handler({ contextLogFile: 'x.log' })({ payload: undefined });
    const entry = JSON.parse(appended[0].data.trim());
    expect(entry.context).toEqual({});
    expect(entry.model).toBeUndefined();
  });

  it('does not write when the flag is "false" or empty', async () => {
    for (const value of ['false', '']) {
      await handler({ contextLogFile: value })({ payload: { model: 'm', messages: [] } });
    }
    expect(appended).toHaveLength(0);
  });

  it('creates the log directory when missing', async () => {
    fsPromises.access.mockRejectedValue(new Error('ENOENT'));
    await handler({ contextLogFile: path.join('newdir', 'context.log') })({ payload: { model: 'm', messages: [] } });
    expect(fsPromises.mkdir).toHaveBeenCalledWith(path.join('newdir'), { recursive: true });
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
    // Cycle 38: the extension logger's contract is STDERR, not console. This
    // test used to spy on console.error, which passed only because the logger
    // echoed every level through console.* (the echo that leaked info/debug to
    // stdout and broke `--mode json`). It now pins the contract: the failure is
    // reported on stderr, and the request still resolves.
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    appendFile.mockRejectedValueOnce(new Error('EACCES'));
    const failing = handler({ contextLogFile: path.join('tmpdir', 'x.log') });
    await expect(failing({ payload: { model: 'm', context: {}, options: {} } })).resolves.toBeUndefined();
    const written = stderr.mock.calls.map((c) => String(c[0])).join('');
    expect(written).toContain('[context-logger]');
    expect(written).toContain('Failed to write log:');
    stderr.mockRestore();
  });
});