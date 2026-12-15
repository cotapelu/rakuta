import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * `risk.ts` scans the repository with `git grep` and has two fallback layers;
 * `override.ts` reads a markdown override file. Both external systems (the
 * child process and the filesystem) are stubbed; the logic under test is real.
 */
const fsMock = vi.hoisted(() => ({ readFile: vi.fn(), access: vi.fn() }));
const execMock = vi.hoisted(() => ({ exec: vi.fn() }));

vi.mock('node:fs', () => ({ promises: fsMock }));
(fsMock as unknown as { constants: unknown }).constants = { F_OK: 0 };
vi.mock('node:child_process', () => ({ exec: execMock.exec, default: { exec: execMock.exec } }));

const { detectRisk } = await import('../project-profile/risk.js');
const { loadOverride } = await import('../project-profile/override.js');
type Evidence = Record<string, any>;

const CWD = '/repo';

/** `git grep` prints one line per match; the age code decides the failure mode. */
function givenGrep(stdout: string, failure?: { code: number }) {
  execMock.exec.mockImplementation((_c: string, _o: unknown, cb: any) => {
    if (failure) {
      const error = Object.assign(new Error('git grep failed'), { code: failure.code });
      return cb(error, { stdout: '' });
    }
    cb(null, { stdout });
  });
}

describe('detectRisk', () => {
  beforeEach(() => {
    fsMock.readFile.mockReset();
    fsMock.access.mockReset();
    execMock.exec.mockReset();
  });

  it('classifies high when a high-risk keyword matches', async () => {
    givenGrep('src/x.ts:1:payment gateway\nsrc/y.ts:2:card number\n');

    const evidence: Evidence = {};
    await expect(detectRisk(CWD, evidence)).resolves.toBe('high');

    expect(evidence.riskKeywordCounts.high).toBeGreaterThan(0);
  });

  it('classifies medium when only medium keywords match', async () => {
    execMock.exec.mockImplementation((command: string, _o: unknown, cb: any) => {
      if (command.includes('payment')) return cb(null, { stdout: '\n' }); // high list: no match
      if (command.includes('webhook')) return cb(null, { stdout: 'src/a.ts:1:webhook handler\n' });
      return cb(null, { stdout: '\n' });
    });

    await expect(detectRisk(CWD, {})).resolves.toBe('medium');
  });

  it('classifies low when nothing matches', async () => {
    givenGrep('\n');

    await expect(detectRisk(CWD, {})).resolves.toBe('low');
  });

  it('ignores blank lines when counting matches', async () => {
    givenGrep('src/a.ts:1:payment\n\n\nsrc/b.ts:2:card\n\n');

    const evidence: Evidence = {};
    await detectRisk(CWD, evidence);

    expect(evidence.riskKeywordCounts.high).toBe(2);
  });

  it('treats exit code 1 (no match) as a clean scan, not a failure', async () => {
    givenGrep('', { code: 1 });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));

    await expect(detectRisk(CWD, {})).resolves.toBe('low');
  });

  it('falls back to the compliance file when the scan itself fails', async () => {
    givenGrep('', { code: 128 });
    fsMock.access.mockResolvedValue(undefined); // docs/COMPLIANCE.md exists

    await expect(detectRisk(CWD, {})).resolves.toBe('high');
  });

  it('falls back to medium when the scan fails and there is no compliance file', async () => {
    givenGrep('', { code: 128 });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));

    await expect(detectRisk(CWD, {})).resolves.toBe('medium');
  });

  it('falls back when every keyword scan throws', async () => {
    execMock.exec.mockImplementation((_c: string, _o: unknown, cb: any) => cb(new Error('spawn failed')));
    fsMock.access.mockRejectedValue(new Error('ENOENT'));

    await expect(detectRisk(CWD, {})).resolves.toBe('medium');
  });
});

describe('loadOverride', () => {
  beforeEach(() => {
    fsMock.readFile.mockReset();
  });

  it('reads the override block from the front matter', async () => {
    fsMock.readFile.mockResolvedValue('---\nsize: LARGE\nrisk: High\n---\n\n# Body\n');

    await expect(loadOverride(CWD)).resolves.toEqual({ size: 'large', risk: 'high' });
  });

  it('reads an inline override when there is no front matter', async () => {
    fsMock.readFile.mockResolvedValue('team: Solo\nDEPS: 12\n');

    await expect(loadOverride(CWD)).resolves.toEqual({ team: 'solo', DEPS: '12' });
  });

  it('normalises the value but NOT the key (keys must be written lowercase)', async () => {
    fsMock.readFile.mockResolvedValue('---\nSize: LARGE\n---\n');

    // Pinned as-is on purpose: `parseYaml` lowercases only the value, so a
    // capitalised key is silently dropped by the consumer that looks for
    // `profile.size`. Changing it is a behaviour change, not a test fix — it is
    // logged in docs/TODO.md instead.
    await expect(loadOverride(CWD)).resolves.toEqual({ Size: 'large' });
  });

  it('lowercases every value', async () => {
    fsMock.readFile.mockResolvedValue('---\ndeployment: On-Prem\n---\n');

    await expect(loadOverride(CWD)).resolves.toEqual({ deployment: 'on-prem' });
  });

  it('returns null when the file holds no key/value pair', async () => {
    fsMock.readFile.mockResolvedValue('# Just a heading\n\nsome prose\n');

    await expect(loadOverride(CWD)).resolves.toBeNull();
  });

  it('returns null when the override file does not exist', async () => {
    fsMock.readFile.mockRejectedValue(new Error('ENOENT'));

    await expect(loadOverride(CWD)).resolves.toBeNull();
  });

  it('ignores non-matching lines while parsing', async () => {
    fsMock.readFile.mockResolvedValue('- a bullet\nsize: small\nnot a pair\n');

    await expect(loadOverride(CWD)).resolves.toEqual({ size: 'small' });
  });
});