import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type WriteSpy = ReturnType<typeof vi.spyOn>;

async function importLogger() {
  vi.resetModules();
  return import('../logger.js');
}

function captureWrites(): { stdout: WriteSpy; stderr: WriteSpy } {
  return {
    stdout: vi.spyOn(process.stdout, 'write').mockImplementation(() => true),
    stderr: vi.spyOn(process.stderr, 'write').mockImplementation(() => true),
  };
}

function writtenText(spy: WriteSpy): string {
  return spy.mock.calls.map((call) => String(call[0])).join('');
}

describe('logger', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    delete process.env.PI_LOG_LEVEL;
    delete process.env.PI_LOG_FORMAT;
  });

  it('logs JSON format when PI_LOG_FORMAT=json and PI_LOG_LEVEL=info', async () => {
    process.env.PI_LOG_FORMAT = 'json';
    process.env.PI_LOG_LEVEL = 'info';
    const { logger: reloadedLogger } = await importLogger();
    const { stdout, stderr } = captureWrites();

    reloadedLogger.info('test-message', { foo: 'bar' }, 123);

    expect(stdout).not.toHaveBeenCalled();
    const parsed = JSON.parse(writtenText(stderr));
    expect(parsed).toMatchObject({
      timestamp: expect.any(String),
      level: 'info',
      message: 'test-message',
      meta: [{ foo: 'bar' }, 123],
    });
  });

  it('logs JSON for the configured level and every more severe level', async () => {
    process.env.PI_LOG_FORMAT = 'json';
    process.env.PI_LOG_LEVEL = 'warn';
    const { logger: reloadedLogger } = await importLogger();
    const { stderr } = captureWrites();

    reloadedLogger.info('info-msg');
    reloadedLogger.warn('warn-msg');
    reloadedLogger.error('error-msg');

    const entries = writtenText(stderr)
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(entries.map((entry) => entry.level)).toEqual(['warn', 'error']);
    expect(entries[0].message).toBe('warn-msg');
  });

  it('does not log if PI_LOG_LEVEL is unset', async () => {
    delete process.env.PI_LOG_LEVEL;
    delete process.env.PI_LOG_FORMAT;
    const { logger: reloadedLogger } = await importLogger();
    const { stdout, stderr } = captureWrites();

    reloadedLogger.info('silent');

    expect(stdout).not.toHaveBeenCalled();
    expect(stderr).not.toHaveBeenCalled();
  });

  it('logs pretty format when PI_LOG_FORMAT is not json', async () => {
    process.env.PI_LOG_LEVEL = 'info';
    delete process.env.PI_LOG_FORMAT;
    const { logger: reloadedLogger } = await importLogger();
    const { stderr } = captureWrites();

    reloadedLogger.info('pretty-msg', 'extra');

    expect(writtenText(stderr)).toBe('[INFO] pretty-msg extra\n');
  });

  it('handles no-args gracefully', async () => {
    process.env.PI_LOG_FORMAT = 'json';
    process.env.PI_LOG_LEVEL = 'error';
    const { logger: reloadedLogger } = await importLogger();
    const { stderr } = captureWrites();

    reloadedLogger.error();

    const parsed = JSON.parse(writtenText(stderr));
    expect(parsed).toHaveProperty('timestamp');
    expect(parsed.level).toBe('error');
    expect(parsed.message).toBeUndefined();
  });

  const levels = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;
  levels.forEach((lvl) => {
    it(`logs pretty format for ${lvl}`, async () => {
      process.env.PI_LOG_FORMAT = 'pretty';
      process.env.PI_LOG_LEVEL = lvl;
      const { logger: reloadedLogger } = await importLogger();
      const { stderr } = captureWrites();

      (reloadedLogger as unknown as Record<string, any>)[lvl](`${lvl}-msg`, 'arg2');

      expect(writtenText(stderr)).toBe(`[${lvl.toUpperCase()}] ${lvl}-msg arg2\n`);
    });
  });

  levels.forEach((lvl) => {
    it(`logs JSON format for ${lvl}`, async () => {
      process.env.PI_LOG_FORMAT = 'json';
      process.env.PI_LOG_LEVEL = lvl;
      const { logger: reloadedLogger } = await importLogger();
      const { stderr } = captureWrites();

      (reloadedLogger as unknown as Record<string, any>)[lvl](`${lvl}-message`, { key: 'value' });

      const parsed = JSON.parse(writtenText(stderr));
      expect(parsed).toMatchObject({
        timestamp: expect.any(String),
        level: lvl,
        message: `${lvl}-message`,
        meta: [{ key: 'value' }],
      });
    });
  });

  it('uses pretty format by default when PI_LOG_FORMAT unset', async () => {
    process.env.PI_LOG_LEVEL = 'debug';
    delete process.env.PI_LOG_FORMAT;
    const { logger: reloadedLogger } = await importLogger();
    const { stderr } = captureWrites();

    reloadedLogger.debug('debug-default');

    expect(writtenText(stderr)).toBe('[DEBUG] debug-default\n');
  });

  it('writes diagnostics to stderr, never to stdout', async () => {
    process.env.PI_LOG_FORMAT = 'pretty';
    process.env.PI_LOG_LEVEL = 'trace';
    const { logger: reloadedLogger } = await importLogger();
    const { stdout, stderr } = captureWrites();

    reloadedLogger.trace('trace-msg');

    expect(stdout).not.toHaveBeenCalled();
    expect(writtenText(stderr)).toBe('[TRACE] trace-msg\n');
  });
});

// ---------------------------------------------------------------------------
// JSON channel and Errors
//
// `JSON.stringify` cannot serialise an Error: `message` and `stack` are
// non-enumerable prototype own of Error.prototype, so an Error becomes `{}`.
// Every `logger.error('...', err)` in the codebase therefore produced a
// structured record with no diagnostic content — the exact channel an operator
// reads when something has already gone wrong. Measured before the fix:
//   {"meta":[{}]}
// ---------------------------------------------------------------------------

describe('JSON logging of thrown errors', () => {
  beforeEach(() => {
    // A write spy left installed by an earlier test would otherwise capture
    // that test's output too, and the parse below would see a non-JSON line.
    vi.restoreAllMocks();
    process.env.PI_LOG_FORMAT = 'json';
    process.env.PI_LOG_LEVEL = 'error';
  });
  afterEach(() => { process.env.PI_LOG_FORMAT = 'pretty'; process.env.PI_LOG_LEVEL = 'error'; vi.restoreAllMocks(); });

  it('keeps the message and the stack in the structured record', async () => {
    const { logger: reloadedLogger } = await importLogger();
    const { stderr } = captureWrites();

    reloadedLogger.error('registration failed', new Error('the actual failure message'));

    const entry = JSON.parse(writtenText(stderr));
    expect(entry.meta[0].message).toBe('the actual failure message');
    expect(entry.meta[0].stack).toContain('the actual failure message');
    expect(entry.meta[0].name).toBe('Error');
  });

  it('keeps the errno code, which is the field the caller branches on', async () => {
    const { logger: reloadedLogger } = await importLogger();
    const { stderr } = captureWrites();

    const err = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    reloadedLogger.error('read failed', err);

    const entry = JSON.parse(writtenText(stderr));
    expect(entry.meta[0].code).toBe('EACCES');
  });

  it('keeps the cause chain rather than truncating at the outer error', async () => {
    const { logger: reloadedLogger } = await importLogger();
    const { stderr } = captureWrites();

    const err = new Error('outer', { cause: new Error('inner cause') });
    reloadedLogger.error('nested failed', err);

    const entry = JSON.parse(writtenText(stderr));
    expect(entry.meta[0].cause.message).toBe('inner cause');
  });

  it('renders a non-serialisable value instead of dropping it', async () => {
    const { logger: reloadedLogger } = await importLogger();
    const { stderr } = captureWrites();

    // A cyclic object throws inside JSON.stringify, which the old code let
    // escape the logging call.
    const cyclic: Record<string, unknown> = { name: 'cyclic' };
    cyclic.self = cyclic;
    expect(() => reloadedLogger.error('cycle failed', cyclic)).not.toThrow();

    const entry = JSON.parse(writtenText(stderr));
    expect(entry.meta[0]).toBeDefined();
  });

  it('leaves an ordinary object untouched', async () => {
    const { logger: reloadedLogger } = await importLogger();
    const { stderr } = captureWrites();

    reloadedLogger.error('plain failed', { requestId: 'r-1', userId: 7 });

    const entry = JSON.parse(writtenText(stderr));
    expect(entry.meta[0]).toEqual({ requestId: 'r-1', userId: 7 });
  });
});
