import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The profile writer decides whether a DETECTION FAILURE may overwrite a good
 * measurement. Every detector falls back to a category when its subprocess is
 * unavailable, so the profile looks complete while carrying no evidence — and
 * writing it turned `docs/PROJECT_PROFILE.md` into `LOC: N/A`, which reads as
 * "not applicable" rather than "could not measure".
 */
const fsMock = vi.hoisted(() => ({
  mkdir: vi.fn(async () => undefined),
  writeFile: vi.fn(async () => undefined),
}));
vi.mock('node:fs', () => ({ promises: fsMock, default: { promises: fsMock } }));

const { writeProjectProfile } = await import('../write.js');
import type { ProjectProfile } from '../types.js';

function profile(evidence: Record<string, unknown>): ProjectProfile {
  return { size: 'large', risk: 'high', deployment: 'cloud', team: 'small', evidence };
}

describe('writeProjectProfile', () => {
  beforeEach(() => {
    fsMock.mkdir.mockClear();
    fsMock.writeFile.mockClear();
  });

  it('writes the report when the detectors measured something', async () => {
    await writeProjectProfile(profile({ loc: 99016, fileCount: 589, testCount: 312 }));

    expect(fsMock.writeFile).toHaveBeenCalledTimes(1);
    expect(String(fsMock.writeFile.mock.calls[0][0])).toContain('PROJECT_PROFILE.md');
  });

  it('keeps the previous file when NOTHING was measured', async () => {
    await writeProjectProfile(profile({}));

    // Overwriting a good measurement with N/A loses the only data there is.
    expect(fsMock.writeFile).not.toHaveBeenCalled();
    expect(fsMock.mkdir).not.toHaveBeenCalled();
  });

  it('still writes when only one detector produced evidence', async () => {
    await writeProjectProfile(profile({ riskKeywordCounts: { high: 3, medium: 10, low: 1 } }));

    expect(fsMock.writeFile).toHaveBeenCalledTimes(1);
  });

  it('creates the docs directory before writing', async () => {
    await writeProjectProfile(profile({ loc: 1 }));

    expect(fsMock.mkdir).toHaveBeenCalledWith(expect.stringContaining('docs'), { recursive: true });
  });

  it('renders the measured numbers into the file it writes', async () => {
    await writeProjectProfile(profile({ loc: 4242 }));

    const written = String(fsMock.writeFile.mock.calls[0][1]);
    expect(written).toContain('4242');
  });
});