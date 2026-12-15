import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * `size.ts` and `team.ts` collect their counters by shelling out (`exec` via
 * `promisify`) and by reading `package.json` / `CODEOWNERS` from disk. Both
 * external systems are stubbed here; the modules under test are the real ones.
 *
 * The mocks live in `vi.hoisted` so the references stay stable across module
 * re-evaluation (Cycle 30 lesson).
 */
const fsMock = vi.hoisted(() => ({
  readFile: vi.fn(),
  access: vi.fn(),
}));
const execMock = vi.hoisted(() => ({ exec: vi.fn() }));

vi.mock('node:fs', () => ({
  promises: fsMock,
  constants: { F_OK: 0 },
  default: { promises: fsMock, constants: { F_OK: 0 } },
}));
// `team.ts`/`deployment.ts` read the flag off the *promises* namespace
// (`fs.constants.F_OK` where `fs` is the imported `promises` object), so the
// mock must carry it there too — the real `fs.promises.constants` exists.
(fsMock as unknown as { constants: unknown }).constants = { F_OK: 0 };
vi.mock('node:child_process', () => ({ exec: execMock.exec, default: { exec: execMock.exec } }));

const { detectSize } = await import('../project-profile/size.js');
const { detectTeam } = await import('../project-profile/team.js');
type Evidence = Record<string, any>;

const CWD = '/repo';

/** Route every `exec` call to the stdout its command implies. */
function givenCounters(counters: Record<string, string>) {
  execMock.exec.mockImplementation((command: string, _opts: unknown, cb: any) => {
    const match = Object.entries(counters).find(([key]) => command.includes(key));
    const stdout = match ? `${match[1]}\n` : '\n';
    cb(null, { stdout });
  });
}

describe('detectSize', () => {
  beforeEach(() => {
    fsMock.readFile.mockReset();
    fsMock.access.mockReset();
    execMock.exec.mockReset();
  });

  it('collects every counter into the evidence and classifies', async () => {
    givenCounters({
      'wc -l | ': '120000', // shared by the file/line counters, matched below
    });
    execMock.exec.mockImplementation((command: string, _o: unknown, cb: any) => {
      if (command.includes('*.test.*')) return cb(null, { stdout: '260\n' });
      if (command.includes('-exec cat')) return cb(null, { stdout: '120000\n' });
      return cb(null, { stdout: '600\n' });
    });
    fsMock.readFile.mockResolvedValue(
      JSON.stringify({ dependencies: { a: '1' }, devDependencies: { b: '1', c: '1' } })
    );

    const evidence: Evidence = {};
    await expect(detectSize(CWD, evidence)).resolves.toBe('large');

    expect(evidence).toMatchObject({
      loc: 120000,
      fileCount: 600,
      testCount: 260,
      dependencyCount: 3,
    });
  });

  it('classifies a small project', async () => {
    execMock.exec.mockImplementation((command: string, _o: unknown, cb: any) => {
      if (command.includes('*.test.*')) return cb(null, { stdout: '10\n' });
      if (command.includes('-exec cat')) return cb(null, { stdout: '900\n' });
      return cb(null, { stdout: '40\n' });
    });
    fsMock.readFile.mockResolvedValue(JSON.stringify({ dependencies: {}, devDependencies: {} }));

    await expect(detectSize(CWD, {})).resolves.toBe('small');
  });

  it('classifies a medium project when only the dependency count is high', async () => {
    execMock.exec.mockImplementation((command: string, _o: unknown, cb: any) => {
      if (command.includes('*.test.*')) return cb(null, { stdout: '60\n' });
      if (command.includes('-exec cat')) return cb(null, { stdout: '40000\n' });
      return cb(null, { stdout: '150\n' });
    });
    fsMock.readFile.mockResolvedValue(
      JSON.stringify({ dependencies: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`d${i}`, '1'])) })
    );

    // 30 deps is below the "large" trigger of 50, and none of the other
    // counters cross their threshold either.
    await expect(detectSize(CWD, {})).resolves.toBe('medium');
  });

  it('treats a non-numeric counter as zero instead of NaN', async () => {
    execMock.exec.mockImplementation((_c: string, _o: unknown, cb: any) => cb(null, { stdout: 'not-a-number\n' }));
    fsMock.readFile.mockResolvedValue(JSON.stringify({}));

    const evidence: Evidence = {};
    // Every counter parses to 0, which classify() reads as a small project.
    await expect(detectSize(CWD, evidence)).resolves.toBe('small');

    expect(evidence.loc).toBe(0);
    expect(evidence.fileCount).toBe(0);
  });

  it('reports zero dependencies when the manifest cannot be read', async () => {
    execMock.exec.mockImplementation((command: string, _o: unknown, cb: any) => {
      if (command.includes('*.test.*')) return cb(null, { stdout: '0\n' });
      if (command.includes('-exec cat')) return cb(null, { stdout: '10\n' });
      return cb(null, { stdout: '5\n' });
    });
    fsMock.readFile.mockRejectedValue(new Error('ENOENT'));

    const evidence: Evidence = {};
    await expect(detectSize(CWD, evidence)).resolves.toBe('small');

    expect(evidence.dependencyCount).toBe(0);
  });

  it('falls back to medium when a counter fails', async () => {
    execMock.exec.mockImplementation((_c: string, _o: unknown, cb: any) => cb(new Error('spawn failed')));

    await expect(detectSize(CWD, {})).resolves.toBe('medium');
  });
});

describe('detectTeam', () => {
  beforeEach(() => {
    fsMock.readFile.mockReset();
    fsMock.access.mockReset();
    execMock.exec.mockReset();
  });

  it('collects the git counters and the CODEOWNERS flag', async () => {
    givenCounters({});
    execMock.exec.mockImplementation((command: string, _o: unknown, cb: any) => {
      if (command.includes('git shortlog')) return cb(null, { stdout: '3\n' });
      if (command.includes('git log')) return cb(null, { stdout: '42\n' });
      return cb(null, { stdout: '0\n' });
    });
    fsMock.access.mockResolvedValue(undefined); // CODEOWNERS exists

    const evidence: Evidence = {};
    await expect(detectTeam(CWD, evidence)).resolves.toBe('large-org');

    expect(evidence).toMatchObject({ authorCount30d: 3, commits30d: 42, prCountEstimate: 0, hasCODEOWNERS: true });
  });

  it('reports a solo author', async () => {
    execMock.exec.mockImplementation((command: string, _o: unknown, cb: any) => {
      if (command.includes('git shortlog')) return cb(null, { stdout: '1\n' });
      if (command.includes('git log')) return cb(null, { stdout: '12\n' });
      return cb(null, { stdout: '0\n' });
    });
    fsMock.access.mockRejectedValue(new Error('ENOENT')); // no CODEOWNERS

    await expect(detectTeam(CWD, {})).resolves.toBe('solo');
  });

  it('treats a zero author count as one author', async () => {
    execMock.exec.mockImplementation((command: string, _o: unknown, cb: any) => {
      if (command.includes('git shortlog')) return cb(null, { stdout: '0\n' });
      if (command.includes('git log')) return cb(null, { stdout: '5\n' });
      return cb(null, { stdout: '0\n' });
    });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));

    const evidence: Evidence = {};
    await expect(detectTeam(CWD, evidence)).resolves.toBe('solo');

    expect(evidence.authorCount30d).toBe(1);
  });

  it('reports a small team for several authors without a review process', async () => {
    execMock.exec.mockImplementation((command: string, _o: unknown, cb: any) => {
      if (command.includes('git shortlog')) return cb(null, { stdout: '4\n' });
      if (command.includes('git log')) return cb(null, { stdout: '300\n' });
      return cb(null, { stdout: '2\n' });
    });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));

    await expect(detectTeam(CWD, {})).resolves.toBe('small');
  });

  it('escalates to large-org on pull-request volume alone', async () => {
    execMock.exec.mockImplementation((command: string, _o: unknown, cb: any) => {
      if (command.includes('git shortlog')) return cb(null, { stdout: '2\n' });
      if (command.includes('git log')) return cb(null, { stdout: '5\n' });
      return cb(null, { stdout: '25\n' }); // origin/pull/* branches
    });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));

    await expect(detectTeam(CWD, {})).resolves.toBe('large-org');
  });

  it('falls back to small when the git scan fails', async () => {
    execMock.exec.mockImplementation((_c: string, _o: unknown, cb: any) => cb(new Error('not a git repo')));

    await expect(detectTeam(CWD, {})).resolves.toBe('small');
  });
});