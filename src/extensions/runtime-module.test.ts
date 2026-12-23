import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolveRuntimeModulePath } from './runtime-module.js';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
}));

vi.mock('node:fs/promises', () => ({ access: mocks.access }));
vi.mock('node:path', () => ({ basename: vi.fn(), dirname: vi.fn(), extname: vi.fn(), join: vi.fn() }));

const { basename, dirname, extname, join } = await import('node:path');

describe('resolveRuntimeModulePath', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    extname.mockImplementation((p: string) => p.slice(p.lastIndexOf('.')));
    basename.mockImplementation((p: string, ext?: string) => {
      const base = p.split('/').pop() ?? '';
      return ext ? base.replace(ext, '') : base;
    });
    dirname.mockImplementation((p: string) => p.substring(0, p.lastIndexOf('/')) || '.');
    join.mockImplementation((...parts: string[]) => parts.join('/'));
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('returns path as-is when extension is not .ts', async () => {
    extname.mockReturnValue('.js');
    const result = await resolveRuntimeModulePath('/foo/bar.js');
    expect(result).toBe('/foo/bar.js');
    expect(mocks.access).not.toHaveBeenCalled();
  });

  it('returns path when .ts file exists', async () => {
    extname.mockReturnValue('.ts');
    mocks.access.mockResolvedValue(undefined);
    const result = await resolveRuntimeModulePath('/foo/bar.ts');
    expect(result).toBe('/foo/bar.ts');
    expect(mocks.access).toHaveBeenCalledWith('/foo/bar.ts');
  });

  it('returns .js when .ts not exists but .js exists', async () => {
    extname.mockReturnValue('.ts');
    mocks.access.mockImplementation((p: string) => p.endsWith('.js') ? Promise.resolve(undefined) : Promise.reject(new Error('not found')));
    const result = await resolveRuntimeModulePath('/foo/bar.ts');
    expect(result).toBe('/foo/bar.js');
  });

  it('returns .mjs when .ts and .js not exist but .mjs exists', async () => {
    extname.mockReturnValue('.ts');
    mocks.access.mockImplementation((p: string) => p.endsWith('.mjs') ? Promise.resolve(undefined) : Promise.reject(new Error('not found')));
    const result = await resolveRuntimeModulePath('/foo/bar.ts');
    expect(result).toBe('/foo/bar.mjs');
  });

  it('returns original .ts path when neither .js nor .mjs exist', async () => {
    extname.mockReturnValue('.ts');
    mocks.access.mockRejectedValue(new Error('not found'));
    const result = await resolveRuntimeModulePath('/foo/bar.ts');
    expect(result).toBe('/foo/bar.ts');
  });
});
