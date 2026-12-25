import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// MOCK PATHS ARE RELATIVE TO THIS FILE (src/cli/__tests__/), so every sibling
// module is reached with `../` — not `./`. Getting this wrong silently loads the
// REAL module and the test fails for the wrong reason (Cycle 44, again).
/**
 * `runAgent` is the CLI's agent entry point: it lazily imports the SDK (so
 * `--help`/`--version` stay fast), resolves the session file and then chooses
 * between print mode and the interactive TUI. Everything it touches is mocked —
 * including the two dynamic `import()`s, which is the point: asserting the
 * branch it takes requires observing which one was loaded.
 */
const mocks = vi.hoisted(() => ({
  existsSync: vi.fn(() => true),
  access: vi.fn(async () => undefined),
  createRuntime: vi.fn(async () => ({ marker: 'runtime' })),
  findSession: vi.fn(),
  runPrintMode: vi.fn(async () => 7),
  interactiveRun: vi.fn(async () => {}),
}));

vi.mock('node:fs', () => ({
  ...(vi.importActual('node:fs') as Record<string, unknown>),
  existsSync: mocks.existsSync,
  readFileSync: vi.fn(() => '{}'),
  promises: {
    access: mocks.access,
  },
}));
// `../../main.js` is relative to THIS file (src/cli/__tests__/) — Cycle 44 lesson.
vi.mock('../../main.js', () => ({ createRuntime: mocks.createRuntime }));
vi.mock('../agent-dir.js', () => ({ agentDir: () => '/home/user/.pi' }));
vi.mock('../session-store.js', () => ({
  findSession: mocks.findSession,
  projectSessionRoot: () => '/home/user/.pi/sessions/project',
}));
vi.mock('../utils/package-root.js', () => ({ findPackageRoot: () => '/home/user/project' }));
vi.mock('../utils/program-name.js', () => ({ readProgramName: () => 'rakuta' }));
vi.mock('@earendil-works/pi-coding-agent', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    runPrintMode: mocks.runPrintMode,
    InteractiveMode: class {
      run = mocks.interactiveRun;
    },
  };
});

const { runAgent } = await import('../dependencies.js');

/**
 * `process.stdout.isTTY` is a getter that is ABSENT when stdout is not a TTY
 * (which is exactly the case under vitest), so `vi.spyOn(..., 'get')` throws.
 * Define the property instead of spying on it.
 */
function setIsTTY(value: boolean | undefined): void {
  Object.defineProperty(process.stdout, 'isTTY', { value, configurable: true });
}

type CliOptions = Record<string, unknown>;

/** The options shape `runAgent` reads. */
function options(overrides: CliOptions = {}): CliOptions {
  return { print: false, json: false, resume: false, ...overrides };
}

describe('runAgent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.existsSync.mockReturnValue(true);
    mocks.access.mockResolvedValue(undefined);
    mocks.createRuntime.mockResolvedValue({ marker: 'runtime' });
    mocks.runPrintMode.mockResolvedValue(7);
  });
  afterEach(() => {
    setIsTTY(undefined);
    vi.restoreAllMocks();
  });

  it('creates the runtime without a session file when none was requested', async () => {
    await runAgent(options() as never, 'hello');

    expect(mocks.createRuntime).toHaveBeenCalledWith({ sessionFile: "", resume: false });
  });

  it('resolves an explicit path-like session and forwards it', async () => {
    await runAgent(options({ session: '/tmp/my-session.jsonl' }) as never, 'hi');

    expect(mocks.createRuntime).toHaveBeenCalledWith({ sessionFile: '/tmp/my-session.jsonl', resume: false });
  });

  it('ignores a path-like session that does not exist', async () => {
    mocks.access.mockRejectedValue(new Error('ENOENT'));

    await runAgent(options({ session: '/tmp/missing.jsonl' }) as never, 'hi');

    expect(mocks.createRuntime).toHaveBeenCalledWith({ sessionFile: "", resume: false });
  });

  it('treats a relative path with separators as a path, not an id', async () => {
    mocks.access.mockRejectedValue(new Error('ENOENT'));

    await runAgent(options({ session: 'nested/dir' }) as never, 'hi');

    expect(mocks.findSession).not.toHaveBeenCalled();
    expect(mocks.createRuntime).toHaveBeenCalledWith({ sessionFile: "", resume: false });
  });

  it('looks a bare id up in the project and global session roots', async () => {
    mocks.findSession.mockReturnValue({ filePath: '/home/user/.pi/sessions/project/abc.jsonl' });

    await runAgent(options({ session: 'abc' }) as never, 'hi');

    expect(mocks.findSession).toHaveBeenCalledWith(
      ['/home/user/.pi/sessions/project', '/home/user/.pi/sessions'],
      'abc',
    );
    expect(mocks.createRuntime).toHaveBeenCalledWith({
      sessionFile: '/home/user/.pi/sessions/project/abc.jsonl',
      resume: false,
    });
  });

  it('starts a fresh session when the id is unknown', async () => {
    mocks.findSession.mockReturnValue(undefined);

    await runAgent(options({ session: 'ghost' }) as never, 'hi');

    expect(mocks.createRuntime).toHaveBeenCalledWith({ sessionFile: "", resume: false });
  });

  it('honours a name that merely ends in .jsonl but has no separator', async () => {
    mocks.findSession.mockReturnValue({ filePath: '/found/x.jsonl' });

    await runAgent(options({ session: 'x.jsonl' }) as never, 'hi');

    expect(mocks.access).toHaveBeenCalledWith('x.jsonl');
  });

  it('runs print mode when a message is given with --print', async () => {
    const exitCode = await runAgent(options({ print: true }) as never, 'do the thing');

    expect(mocks.runPrintMode).toHaveBeenCalledWith({ marker: 'runtime' }, { mode: 'text', initialMessage: 'do the thing' });
    expect(mocks.interactiveRun).not.toHaveBeenCalled();
    expect(exitCode).toBe(7);
  });

  it('selects the JSON mode with --print --json', async () => {
    await runAgent(options({ print: true, json: true }) as never, 'do the thing');

    expect(mocks.runPrintMode).toHaveBeenCalledWith(expect.anything(), { mode: 'json', initialMessage: 'do the thing' });
  });

  it('falls back to print mode when stdout is not a TTY', async () => {
    setIsTTY(false);

    await runAgent(options() as never, 'piped message');

    expect(mocks.runPrintMode).toHaveBeenCalledTimes(1);
    expect(mocks.interactiveRun).not.toHaveBeenCalled();
  });

  it('starts the interactive TUI for a plain invocation', async () => {
    setIsTTY(true);

    const exitCode = await runAgent(options() as never, 'hello there');

    expect(mocks.interactiveRun).toHaveBeenCalledTimes(1);
    expect(mocks.runPrintMode).not.toHaveBeenCalled();
    expect(exitCode).toBe(0);
  });

  it('starts the interactive TUI without an initial message', async () => {
    setIsTTY(true);

    await runAgent(options() as never);

    expect(mocks.interactiveRun).toHaveBeenCalledTimes(1);
  });

  it('does not choose print mode without a message, even with --print', async () => {
    setIsTTY(true);

    await runAgent(options({ print: true }) as never);

    // `--print` alone is not a print run: it needs a message to print.
    expect(mocks.runPrintMode).not.toHaveBeenCalled();
    expect(mocks.interactiveRun).toHaveBeenCalledTimes(1);
  });

  it('forwards the resume flag', async () => {
    await runAgent(options({ resume: true }) as never, 'hi');

    expect(mocks.createRuntime).toHaveBeenCalledWith({ sessionFile: "", resume: true });
  });
});