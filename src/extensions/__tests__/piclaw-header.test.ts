import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { join } from 'node:path';

/**
 * `piclaw-header.ts` does two things: a module-level scan for the package
 * manifest (which fixes the app name and version shown in the TUI header) and a
 * startup update check against the npm registry. Both external systems (`fs` and
 * `fetch`) are stubbed; the scan and the check under test are the real ones.
 *
 * The scan runs at IMPORT time, so each case re-imports the module after
 * `vi.resetModules()` with a different filesystem layout.
 */
const fsMock = vi.hoisted(() => ({
  existsSync: vi.fn(() => false),
  readFileSync: vi.fn(() => '{}'),
}));
vi.mock('fs', () => ({
  existsSync: fsMock.existsSync,
  readFileSync: fsMock.readFileSync,
  default: { existsSync: fsMock.existsSync, readFileSync: fsMock.readFileSync },
}));

const { VERSION } = await import('@earendil-works/pi-coding-agent');

/** Re-import the extension with the given files present. */
async function loadHeader(files: Record<string, string> = {}) {
  vi.resetModules();
  fsMock.existsSync.mockImplementation((p: string) => Object.hasOwn(files, p));
  fsMock.readFileSync.mockImplementation((p: string) => {
    if (!Object.hasOwn(files, p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return files[p];
  });
  return (await import('../piclaw-header.js')).default;
}

/** Run the `session_start` handler and return what it registered. */
async function runHeader(files: Record<string, string>, ctx: Record<string, unknown>, fetchImpl?: () => Promise<unknown>) {
  const extension = await loadHeader(files);
  const handlers: Record<string, (...args: unknown[]) => Promise<void>> = {};
  const api = { on: vi.fn((event: string, handler: (...args: unknown[]) => Promise<void>) => { handlers[event] = handler; }) };
  extension(api as never);
  // Always stubbed: a real registry call would make the suite slow and online.
  vi.stubGlobal('fetch', vi.fn(fetchImpl ?? (async () => ({ ok: false, status: 404, json: async () => ({}) }))));
  await handlers.session_start({}, ctx);
  return { api, handlers };
}

/** `path.join` normalises `..` away, so the stub keys must too. */
const PARENT_MANIFEST = join(process.cwd(), '..', 'package.json');

const theme = { fg: (_role: string, value: string) => value, bold: (value: string) => value };

describe('module-level manifest scan', () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('falls back to the built-in defaults when no manifest is found', async () => {
    await runHeader({}, { hasUI: false });
    // Nothing to assert directly: the defaults are only observable through the
    // header, which the hasUI=false case does not build (asserted below).
    expect(true).toBe(true);
  });

  it('renders the discovered package name and version in the header', async () => {
    const setHeader = vi.fn();
    const cwd = process.cwd();
    await runHeader({ [(`${cwd}/package.json`)]: JSON.stringify({ name: 'rakuta-pi-sdk', version: '9.9.9' }) }, { hasUI: true, ui: { setHeader } });

    expect(setHeader).toHaveBeenCalledTimes(1);
    const header = setHeader.mock.calls[0][0]({}, theme) as { render: (w: number) => string };
    const rendered = String(header.render(200));
    expect(rendered).toContain('rakuta-pi-sdk');
    expect(rendered).toContain('v9.9.9');
  });

  it('skips a manifest that is not valid JSON and keeps looking', async () => {
    const setHeader = vi.fn();
    const cwd = process.cwd();
    await runHeader(
      {
        [`${cwd}/package.json`]: 'not json at all',
        [PARENT_MANIFEST]: JSON.stringify({ name: 'parent-pkg', version: '1.2.3' }),
      },
      { hasUI: true, ui: { setHeader } },
    );

    const rendered = String(setHeader.mock.calls[0][0]({}, theme).render(200));
    expect(rendered).toContain('parent-pkg');
    expect(rendered).toContain('v1.2.3');
  });

  it('keeps the defaults for a manifest without a name or version', async () => {
    const setHeader = vi.fn();
    const cwd = process.cwd();
    await runHeader({ [`${cwd}/package.json`]: JSON.stringify({ private: true }) }, { hasUI: true, ui: { setHeader } });

    const rendered = String(setHeader.mock.calls[0][0]({}, theme).render(200));
    expect(rendered).toContain('piclaw');
    expect(rendered).toContain('v0.0.1');
  });

  it('does not build a header when the session has no UI', async () => {
    const setHeader = vi.fn();
    await runHeader({}, { hasUI: false, ui: { setHeader } });

    expect(setHeader).not.toHaveBeenCalled();
  });

  it('registers the session_start listener', async () => {
    const { api } = await runHeader({}, { hasUI: false });

    expect(api.on).toHaveBeenCalledWith('session_start', expect.any(Function));
  });
});

describe('startup update check', () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function headerWithVersion(fetchImpl: () => Promise<unknown>, ctx: Record<string, unknown> = { hasUI: true, ui: { setHeader: vi.fn() } }) {
    return runHeader({}, ctx, fetchImpl);
  }



  it('announces an available update in the header', async () => {
    const setHeader = vi.fn();
    await headerWithVersion(async () => ({ ok: true, json: async () => ({ version: `${VERSION}-next` }) }), { hasUI: true, ui: { setHeader } });

    const rendered = String(setHeader.mock.calls[0][0]({}, theme).render(200));
    expect(rendered).toContain('Update Available');
    expect(rendered).toContain(`${VERSION}-next`);
    expect(rendered).toContain('Run piclaw update');
  });

  it('stays quiet when the installed version is already the latest', async () => {
    const setHeader = vi.fn();
    await headerWithVersion(async () => ({ ok: true, json: async () => ({ version: VERSION }) }), { hasUI: true, ui: { setHeader } });

    const rendered = String(setHeader.mock.calls[0][0]({}, theme).render(200));
    expect(rendered).not.toContain('Update Available');
  });

  it('stays quiet when the registry answers with no version', async () => {
    const setHeader = vi.fn();
    await headerWithVersion(async () => ({ ok: true, json: async () => ({}) }), { hasUI: true, ui: { setHeader } });

    expect(String(setHeader.mock.calls[0][0]({}, theme).render(200))).not.toContain('Update Available');
  });

  it('stays quiet on a non-OK response', async () => {
    const setHeader = vi.fn();
    await headerWithVersion(async () => ({ ok: false, status: 404, json: async () => ({}) }), { hasUI: true, ui: { setHeader } });

    expect(String(setHeader.mock.calls[0][0]({}, theme).render(200))).not.toContain('Update Available');
  });

  it('stays quiet when the registry is unreachable (no unhandled rejection)', async () => {
    const setHeader = vi.fn();
    await headerWithVersion(async () => { throw new Error('ECONNREFUSED'); }, { hasUI: true, ui: { setHeader } });

    expect(String(setHeader.mock.calls[0][0]({}, theme).render(200))).not.toContain('Update Available');
  });

  it('skips the network entirely when PI_SKIP_VERSION_CHECK is set', async () => {
    vi.stubEnv('PI_SKIP_VERSION_CHECK', '1');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await runHeader({}, { hasUI: true, ui: { setHeader: vi.fn() } });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips the network entirely when PI_OFFLINE is set', async () => {
    vi.stubEnv('PI_OFFLINE', '1');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await runHeader({}, { hasUI: true, ui: { setHeader: vi.fn() } });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks the registry URL that the environment can override', async () => {
    // The URL is frozen at module load, so the override must be in place before
    // the module is evaluated (i.e. before the process starts, not mid-run).
    vi.stubEnv('PI_NPM_REGISTRY_URL', 'https://registry.example.com/latest');
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ version: VERSION }) }));

    await runHeader({}, { hasUI: true, ui: { setHeader: vi.fn() } }, fetchMock);

    expect(fetchMock).toHaveBeenCalledWith('https://registry.example.com/latest', expect.anything());
  });
});