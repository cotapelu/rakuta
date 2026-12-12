import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolveRuntimeModulePath } from './runtime-module.js';

const mocks = vi.hoisted(() => ({
  existsSync: vi.fn(),
}));

vi.mock('node:fs', () => ({ existsSync: mocks.existsSync }));
vi.mock('node:path', () => ({ basename: vi.fn(), dirname: vi.fn(), extname: vi.fn(), join: vi.fn() }));

const { basename, dirname, extname, join } = await import('node:path');

describe('resolveRuntimeModulePath', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    extname.mockImplementation((p: string) => p.slice(p.lastIndexOf('.')));
    basename.mockImplementation((p: string, ext?: string) => {
      const base = p.split('/').pop() || '';
      return ext ? base.replace(ext, '') : base;
    });
    dirname.mockImplementation((p: string) => p.substring(0, p.lastIndexOf('/')) || '.');
    join.mockImplementation((...parts: string[]) => parts.join('/'));
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('returns path as-is when extension is not .ts', () => {
    extname.mockReturnValue('.js');
    const result = resolveRuntimeModulePath('/foo/bar.js');
    expect(result).toBe('/foo/bar.js');
    expect(mocks.existsSync).not.toHaveBeenCalled();
  });

  it('returns path when .ts file exists', () => {
    extname.mockReturnValue('.ts');
    mocks.existsSync.mockReturnValue(true);
    const result = resolveRuntimeModulePath('/foo/bar.ts');
    expect(result).toBe('/foo/bar.ts');
    expect(mocks.existsSync).toHaveBeenCalledWith('/foo/bar.ts');
  });

  it('returns .js when .ts not exists but .js exists', () => {
    extname.mockReturnValue('.ts');
    mocks.existsSync.mockImplementation((p: string) => p.endsWith('.js'));
    const result = resolveRuntimeModulePath('/foo/bar.ts');
    expect(result).toBe('/foo/bar.js');
  });

  it('returns .mjs when .ts and .js not exist but .mjs exists', () => {
    extname.mockReturnValue('.ts');
    mocks.existsSync.mockImplementation((p: string) => p.endsWith('.mjs'));
    const result = resolveRuntimeModulePath('/foo/bar.ts');
    expect(result).toBe('/foo/bar.mjs');
  });

  it('returns original .ts path when neither .js nor .mjs exist', () => {
    extname.mockReturnValue('.ts');
    mocks.existsSync.mockReturnValue(false);
    const result = resolveRuntimeModulePath('/foo/bar.ts');
    expect(result).toBe('/foo/bar.ts');
  });
});