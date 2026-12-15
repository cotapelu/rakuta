import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * ONE suite, TWO subjects.
 *
 * `src/logger.ts` and `src/extensions/utils/logger.ts` implement the same
 * structured-logging contract in two files (each owns its own channel surface).
 * Their JSON value rendering was the last uncovered path in both — and it is the
 * path an operator greps at 3am, because an `Error` logged as `{}` carries no
 * diagnostic at all.
 *
 * Driving both modules from one suite also pins that they AGREE: the divergence
 * it found (level gating in JSON mode) is exactly the kind of thing two copies
 * let drift.
 */
type Level = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';
type Subject = { name: string; create: (tag?: string, level?: Level) => (...args: unknown[]) => void };

const SUBJECTS: Array<{ name: string; load: () => Promise<Subject> }> = [
  {
    name: 'src/logger.ts',
    load: async () => {
      const mod = await import('../logger.js');
      return {
        name: 'src/logger.ts',
        create: (tag, level = 'warn') => mod.createLogger(tag)[level],
      };
    },
  },
  {
    name: 'src/extensions/utils/logger.ts',
    load: async () => {
      const mod = await import('../extensions/utils/logger.js');
      return {
        name: 'extensions/utils/logger.ts',
        create: (tag, level = 'warn') => mod.createLogger(tag)[level],
      };
    },
  },
];

/** Capture stderr and return the parsed JSON line the subject emitted. */
async function captureJson(subject: Subject, args: unknown[], tag?: string) {
  const spy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const log = subject.create(tag);
  try {
    log(...args);
    const written = spy.mock.calls.map((call) => String(call[0])).join('');
    return JSON.parse(written.trim());
  } finally {
    spy.mockRestore();
  }
}

describe.each(SUBJECTS)('$name — JSON meta rendering', (entry) => {
  let subject: Subject;

  beforeEach(async () => {
    vi.stubEnv('PI_LOG_LEVEL', 'debug');
    vi.stubEnv('PI_LOG_FORMAT', 'json');
    subject = await entry.load();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('renders a tagged entry with the tag field', async () => {
    const parsed = await captureJson(subject, ['hello'], 'mytag');

    expect(parsed.message).toBe('hello');
    expect(parsed.tag).toBe('mytag');
    expect(parsed.level).toBe('warn');
  });

  it('omits the tag field for an untagged logger', async () => {
    expect((await captureJson(subject, ['hello'])).tag).toBeUndefined();
  });

  it('keeps primitives in meta as they are', async () => {
    const parsed = await captureJson(subject, ['m', 42, true, null, 'text']);

    expect(parsed.meta).toEqual([42, true, null, 'text']);
  });

  it('flattens an Error into its fields instead of serialising it as {}', async () => {
    const parsed = await captureJson(subject, ['m', new Error('boom')]);

    expect(parsed.meta[0]).toMatchObject({ name: 'Error', message: 'boom' });
    expect(parsed.meta[0].stack).toContain('boom');
    expect(parsed.meta[0]).not.toEqual({});
  });

  it('keeps an errno code and the error cause', async () => {
    const error = Object.assign(new Error('read failed'), { code: 'ENOENT' });
    (error as unknown as { cause: unknown }).cause = new Error('disk gone');
    const parsed = await captureJson(subject, ['m', error]);

    expect(parsed.meta[0].code).toBe('ENOENT');
    expect(parsed.meta[0].cause).toMatchObject({ message: 'disk gone' });
  });

  it('renders a function by name, and an anonymous one as anonymous', async () => {
    const named = function myHandler() {};
    const anonymous = () => {};
    const parsed = await captureJson(subject, ['m', named, anonymous]);

    expect(parsed.meta).toEqual(['[function myHandler]', '[function anonymous]']);
  });

  it('renders a symbol by its string form', async () => {
    const parsed = await captureJson(subject, ['m', Symbol('op')]);

    expect(parsed.meta).toEqual(['Symbol(op)']);
  });

  it('renders a bigint by its string form (JSON.stringify cannot)', async () => {
    const parsed = await captureJson(subject, ['m', 9007199254740993n]);

    expect(parsed.meta).toEqual(['9007199254740993']);
  });

  it('keeps nested objects and arrays', async () => {
    const parsed = await captureJson(subject, ['m', { a: { b: [1, 2] } }]);

    expect(parsed.meta).toEqual([{ a: { b: [1, 2] } }]);
  });

  it('falls back to the util format for a value JSON cannot represent', async () => {
    const circular: Record<string, unknown> = { name: 'loop' };
    circular.self = circular;
    const parsed = await captureJson(subject, ['m', circular]);

    // Not a crash, not a silent drop: the string form carries the information.
    expect(typeof parsed.meta[0]).toBe('string');
    expect(parsed.meta[0]).toContain('loop');
  });

  it('uses an empty message when the first argument is absent', async () => {
    const parsed = await captureJson(subject, []);

    expect(parsed.message === '' || parsed.message === undefined).toBe(true);
  });

  it('formats a non-string first argument into the message', async () => {
    const parsed = await captureJson(subject, [{ code: 7 }]);

    expect(parsed.message).toContain('code');
    expect(parsed.meta).toBeUndefined();
  });

  it('omits meta entirely when there is only a message', async () => {
    const parsed = await captureJson(subject, ['plain']);

    expect(parsed.meta).toBeUndefined();
  });
});

describe.each(SUBJECTS)('$name — level gate in JSON mode', (entry) => {
  let subject: Subject;

  beforeEach(async () => {
    vi.stubEnv('PI_LOG_FORMAT', 'json');
    subject = await entry.load();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('honours PI_LOG_LEVEL=off in JSON mode too (off means off)', async () => {
    vi.stubEnv('PI_LOG_LEVEL', 'off');
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    subject.create()('must not appear');

    expect(spy).not.toHaveBeenCalled();
  });

  it('silences a level below the configured minimum', async () => {
    vi.stubEnv('PI_LOG_LEVEL', 'warn');
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    subject.create(undefined, 'info')('info line');

    expect(spy).not.toHaveBeenCalled();
  });

  it('emits a level at or above the configured minimum', async () => {
    vi.stubEnv('PI_LOG_LEVEL', 'warn');
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    subject.create()('error line');

    expect(spy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(spy.mock.calls[0][0]))).toMatchObject({ level: 'warn' });
  });

  it('keeps every diagnostic off stdout', async () => {
    vi.stubEnv('PI_LOG_LEVEL', 'debug');
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

    subject.create()('diagnostic');

    expect(stdout).not.toHaveBeenCalled();
  });
});