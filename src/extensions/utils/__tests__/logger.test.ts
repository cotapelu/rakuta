import { describe, it, expect, vi, afterEach } from 'vitest';
import { createLogger, logger } from '../logger.js';

type WriteSpy = ReturnType<typeof vi.spyOn>;

function captureWrites(): { stdout: WriteSpy; stderr: WriteSpy } {
  return {
    stdout: vi.spyOn(process.stdout, 'write').mockImplementation(() => true),
    stderr: vi.spyOn(process.stderr, 'write').mockImplementation(() => true),
  };
}

function writtenText(spy: WriteSpy): string {
  return spy.mock.calls.map((call) => String(call[0])).join('');
}

describe('createLogger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('should create logger with no prefix', () => {
    const { stdout, stderr } = captureWrites();
    const l = createLogger();

    l.log('test log');
    expect(writtenText(stdout)).toBe('test log\n');

    l.error('test error');
    l.warn('test warn');
    l.stderr('test stderr');

    expect(writtenText(stderr)).toBe(
      '[ERROR] test error\n[WARN] test warn\ntest stderr\n',
    );
  });

  it('should create logger with prefix', () => {
    const { stdout, stderr } = captureWrites();
    const l = createLogger('MyTag');

    l.log('msg');
    expect(writtenText(stdout)).toBe('[MyTag] msg\n');

    l.error('err');
    l.warn('warn');

    expect(writtenText(stderr)).toBe('[MyTag] [ERROR] err\n[MyTag] [WARN] warn\n');
  });

  it('default logger should work', () => {
    const { stdout } = captureWrites();
    logger.log('default log');
    expect(writtenText(stdout)).toBe('default log\n');
  });

  it('keeps diagnostics off stdout', () => {
    const { stdout, stderr } = captureWrites();
    const l = createLogger('Channel');

    l.info('info stays on stderr');
    l.debug('debug stays on stderr');

    expect(stdout).not.toHaveBeenCalled();
    expect(stderr).not.toHaveBeenCalled();
  });

  it('shows low levels when PI_LOG_LEVEL enables them', () => {
    vi.stubEnv('PI_LOG_LEVEL', 'debug');
    const { stdout, stderr } = captureWrites();
    const l = createLogger('Channel');

    l.info('info stays on stderr');
    l.debug('debug stays on stderr');

    expect(stdout).not.toHaveBeenCalled();
    expect(writtenText(stderr)).toBe(
      '[Channel] [INFO] info stays on stderr\n[Channel] [DEBUG] debug stays on stderr\n',
    );
  });

  it('formats non-string arguments', () => {
    const { stderr } = captureWrites();
    const l = createLogger();

    l.error('failed', { code: 42 });

    expect(writtenText(stderr)).toContain('failed');
    expect(writtenText(stderr)).toContain('42');
  });
});

// Additional tests for branch coverage
describe('createLogger - branch coverage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  function captureWrites(): { stdout: WriteSpy; stderr: WriteSpy } {
    return {
      stdout: vi.spyOn(process.stdout, 'write').mockImplementation(() => true),
      stderr: vi.spyOn(process.stderr, 'write').mockImplementation(() => true),
    };
  }

  function writtenText(spy: WriteSpy): string {
    return spy.mock.calls.map((call) => String(call[0])).join('');
  }

  it('JSON format outputs structured JSON', () => {
    vi.stubEnv('PI_LOG_FORMAT', 'json');
    const { stderr } = captureWrites();
    const l = createLogger('TestTag');

    l.error('json error', { foo: 'bar' });

    const output = writtenText(stderr).trim();
    const parsed = JSON.parse(output);
    expect(parsed.level).toBe('error');
    expect(parsed.tag).toBe('TestTag');
    expect(parsed.message).toBe('json error');
    expect(parsed.meta).toEqual([{ foo: 'bar' }]);
    expect(parsed.timestamp).toBeDefined();
  });

  it('JSON format handles Error objects in meta', () => {
    vi.stubEnv('PI_LOG_FORMAT', 'json');
    const { stderr } = captureWrites();
    const l = createLogger();

    const err = new Error('test error');
    err.stack = 'stack trace';
    // @ts-ignore
    err.code = 'ERR_TEST';
    l.error('error with err', err);

    const output = writtenText(stderr).trim();
    const parsed = JSON.parse(output);
    expect(parsed.level).toBe('error');
    expect(parsed.message).toBe('error with err');
    expect(parsed.meta?.[0]).toMatchObject({ name: 'Error', message: 'test error', code: 'ERR_TEST', stack: 'stack trace' });
  });

  it('JSON format handles non-serializable values', () => {
    vi.stubEnv('PI_LOG_FORMAT', 'json');
    const { stderr } = captureWrites();
    const l = createLogger();

    const circular: any = { a: 1 };
    circular.self = circular;
    l.error('circular', circular);

    const output = writtenText(stderr).trim();
    const parsed = JSON.parse(output);
    expect(parsed.meta?.[0]).toBeDefined();
  });

  // Cycle 38 regression. The bug: the pretty path echoed through console.info /
  // console.debug, which write to STDOUT in Node. The unit tests could not see
  // it because vitest replaces the global console (so the process.stdout spy
  // never fired) — only the CLI contract gate caught it. These pin the channel
  // split for EVERY level, at the most permissive gate, where an echo would be
  // loudest.
  it('keeps every diagnostic level off stdout even when PI_LOG_LEVEL enables them', () => {
    vi.stubEnv('PI_LOG_LEVEL', 'trace');
    const { stdout, stderr } = captureWrites();
    const l = createLogger('Channel');

    l.trace('t');
    l.debug('d');
    l.info('i');
    l.warn('w');
    l.error('e');
    l.fatal('f');

    expect(stdout).not.toHaveBeenCalled();
    expect(writtenText(stderr)).toContain('[Channel] [INFO] i');
  });

  it('keeps the log() channel as the only stdout writer', () => {
    const { stdout } = captureWrites();
    const l = createLogger('User');

    l.log('user-facing output');

    expect(writtenText(stdout)).toBe('[User] user-facing output\n');
  });

  it('silences all output when PI_LOG_LEVEL=off', () => {
    vi.stubEnv('PI_LOG_LEVEL', 'off');
    const { stdout, stderr } = captureWrites();
    const l = createLogger();

    l.error('should not appear');
    l.warn('should not appear');
    l.info('should not appear');
    l.debug('should not appear');
    l.trace('should not appear');

    expect(stdout).not.toHaveBeenCalled();
    expect(stderr).not.toHaveBeenCalled();
  });

  it('silences all output when PI_LOG_LEVEL=none', () => {
    vi.stubEnv('PI_LOG_LEVEL', 'none');
    const { stderr } = captureWrites();
    const l = createLogger();

    l.error('silent');
    expect(stderr).not.toHaveBeenCalled();
  });

  it('invalid PI_LOG_LEVEL defaults to warn', () => {
    vi.stubEnv('PI_LOG_LEVEL', 'invalid');
    const { stderr } = captureWrites();
    const l = createLogger();

    l.warn('warn shows');
    l.info('info does not');

    expect(writtenText(stderr)).toContain('warn shows');
    expect(writtenText(stderr)).not.toContain('info does not');
  });

  it('trace level is gated by PI_LOG_LEVEL', () => {
    vi.stubEnv('PI_LOG_LEVEL', 'trace');
    const { stderr } = captureWrites();
    const l = createLogger('TraceTest');

    l.trace('trace message');
    l.debug('debug message');

    expect(writtenText(stderr)).toContain('[TRACE] trace message');
    expect(writtenText(stderr)).toContain('[DEBUG] debug message');
  });

  it('fatal level emits on stderr', () => {
    const { stderr } = captureWrites();
    const l = createLogger();

    l.fatal('fatal error');

    expect(writtenText(stderr)).toContain('[FATAL] fatal error');
  });

  it('empty args produce empty message', () => {
    const { stderr } = captureWrites();
    const l = createLogger();

    l.error();
    l.warn();

    expect(writtenText(stderr)).toBe('[ERROR]\n[WARN]\n');
  });

  it('untagged logger emits message without tag prefix on console channel', () => {
    const { stderr } = captureWrites();
    const l = createLogger(); // no tag

    l.error('untagged error');

    expect(writtenText(stderr)).toContain('untagged error');
    expect(writtenText(stderr)).not.toContain('[undefined]');
  });

  it('stderr method writes to stderr without level marker', () => {
    const { stderr } = captureWrites();
    const l = createLogger('StderrTest');

    l.stderr('direct stderr');

    expect(writtenText(stderr)).toBe('direct stderr\n');
  });
});