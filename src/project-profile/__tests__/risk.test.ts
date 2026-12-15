import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * `risk.ts` decides the compliance posture of the whole project, and its evidence
 * is rendered into `docs/PROJECT_PROFILE.md`. The failure path used to publish
 * `{high: 0, medium: 0, low: 0}` into the evidence BEFORE checking whether the
 * scan had actually run, so a failed scan rendered as measured zeros — a reader
 * cannot tell "no risky keywords" from "never scanned".
 */
const execMock = vi.hoisted(() => ({ exec: vi.fn() }));
const fsMock = vi.hoisted(() => ({ access: vi.fn() }));

vi.mock('node:child_process', () => ({ exec: execMock.exec, default: { exec: execMock.exec } }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>();
  return {
    ...actual,
    promises: { ...actual.promises, access: fsMock.access },
    default: actual.default,
  };
});

const { detectRisk } = await import('../risk.js');

/** `git grep` prints one line per matching file line. */
function grepAnswers(perLevel: Record<string, string>) {
  execMock.exec.mockImplementation((command: string, _opts: unknown, cb: any) => {
    const level = Object.keys(perLevel).find((key) => command.includes(key));
    const stdout = level ? perLevel[level] : '';
    cb(null, { stdout });
  });
}

const evidence = () => ({}) as Record<string, unknown>;

describe('detectRisk — a scan that ran', () => {
  beforeEach(() => {
    execMock.exec.mockReset();
    fsMock.access.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());

  it('publishes the counts and classifies high when a high keyword matches', async () => {
    grepAnswers({
      payment: 'src/pay.ts:1:payment\n',
      webhook: 'src/hook.ts:1:webhook\n',
      'internal tool': '',
    });
    const ev = evidence();

    await expect(detectRisk('/repo', ev)).resolves.toBe('high');
    expect(ev.riskKeywordCounts).toEqual({ high: 1, medium: 1, low: 0 });
  });

  it('classifies medium when only medium keywords match', async () => {
    grepAnswers({
      payment: '',
      webhook: 'src/hook.ts:1:webhook\n',
      'internal tool': '',
    });
    const ev = evidence();

    await expect(detectRisk('/repo', ev)).resolves.toBe('medium');
    expect(ev.riskKeywordCounts.high).toBe(0);
  });

  it('classifies low when nothing matches', async () => {
    grepAnswers({ payment: '', webhook: '', 'internal tool': '' });
    const ev = evidence();

    await expect(detectRisk('/repo', ev)).resolves.toBe('low');
    expect(ev.riskKeywordCounts).toEqual({ high: 0, medium: 0, low: 0 });
  });

  it('counts only non-blank lines', async () => {
    grepAnswers({
      payment: 'a:1:payment\n\n\nb:2:card\n\n',
      webhook: '',
      'internal tool': '',
    });
    const ev = evidence();

    await detectRisk('/repo', ev);

    expect(ev.riskKeywordCounts.high).toBe(2);
  });

  it('treats exit code 1 (no match) as a clean scan, not a failure', async () => {
    execMock.exec.mockImplementation((_c: string, _o: unknown, cb: any) => {
      cb(Object.assign(new Error('no match'), { code: 1 }), { stdout: '' });
    });
    const ev = evidence();

    await expect(detectRisk('/repo', ev)).resolves.toBe('low');
    // A clean scan that found nothing still publishes its zeros — the counts are
    // real, unlike the failure path below.
    expect(ev.riskKeywordCounts).toEqual({ high: 0, medium: 0, low: 0 });
  });
});

describe('detectRisk — a scan that failed', () => {
  beforeEach(() => {
    execMock.exec.mockReset();
    // The default of a reset mock is a RESOLVED promise, which would look like
    // "the file exists"; the fallback's answer depends on this, so set it.
    fsMock.access.mockReset();
    fsMock.access.mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
  });
  afterEach(() => vi.restoreAllMocks());

  it('publishes NO counts, so the report cannot show measured zeros', async () => {
    execMock.exec.mockImplementation((_c: string, _o: unknown, cb: any) => {
      cb(new Error('spawn /bin/sh ENOENT'), { stdout: '' });
    });
    const ev = evidence();

    await expect(detectRisk('/repo', ev)).resolves.toBe('medium'); // no COMPLIANCE.md
    expect(ev.riskKeywordCounts).toBeUndefined();
  });

  it('falls back to high when the compliance document exists', async () => {
    execMock.exec.mockImplementation((_c: string, _o: unknown, cb: any) => {
      cb(new Error('spawn /bin/sh ENOENT'), { stdout: '' });
    });
    fsMock.access.mockResolvedValue(undefined);
    const ev = evidence();

    await expect(detectRisk('/repo', ev)).resolves.toBe('high');
    expect(ev.riskKeywordCounts).toBeUndefined();
  });

  it('falls back to medium when a non-zero exit code is not "no match"', async () => {
    execMock.exec.mockImplementation((_c: string, _o: unknown, cb: any) => {
      cb(Object.assign(new Error('fatal'), { code: 128 }), { stdout: '' });
    });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));
    const ev = evidence();

    await expect(detectRisk('/repo', ev)).resolves.toBe('medium');
    expect(ev.riskKeywordCounts).toBeUndefined();
  });

  it('survives a non-Error throw from the scan', async () => {
    execMock.exec.mockImplementation((_c: string, _o: unknown, cb: any) => cb('plain string'));
    fsMock.access.mockRejectedValue(new Error('ENOENT'));
    const ev = evidence();

    await expect(detectRisk('/repo', ev)).resolves.toBe('medium');
    expect(ev.riskKeywordCounts).toBeUndefined();
  });
});