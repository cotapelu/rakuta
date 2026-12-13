import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { defaultSessionRoot, currentProjectSessionRoot, resolveSessionFile, readPackageVersion, createDefaultDependencies } from './dependencies.js';

const mocks = vi.hoisted(() => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
}));

vi.mock('node:fs', () => ({ existsSync: mocks.existsSync, readFileSync: mocks.readFileSync }));
vi.mock('node:path', () => ({ dirname: vi.fn(), join: vi.fn() }));
vi.mock('node:url', () => ({ fileURLToPath: vi.fn() }));
vi.mock('./agent-dir.js', () => ({ agentDir: vi.fn(() => '/home/user/.pi') }));
vi.mock('./session-store.js', () => ({
  findSession: vi.fn(),
  projectSessionRoot: vi.fn(() => '/home/user/.pi/sessions/project'),
}));
vi.mock('../utils/package-root.js', () => ({
  findPackageRoot: vi.fn(() => '/home/user/project'),
}));
vi.mock('../utils/program-name.js', () => ({ readProgramName: vi.fn(() => 'rakuta') }));
vi.mock('./run.js', () => ({ CliOptions: {}, CliDependencies: {}, SessionOperations: {} }));

const { dirname, join } = await import('node:path');
const { fileURLToPath } = await import('node:url');
const { findPackageRoot } = await import('../utils/package-root.js');
const { agentDir } = await import('./agent-dir.js');
const { findSession, projectSessionRoot } = await import('./session-store.js');

describe('cli/dependencies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fileURLToPath.mockReturnValue('/home/user/project/src/cli/dependencies.ts');
    dirname.mockImplementation((p: string) => p.substring(0, p.lastIndexOf('/')) || '.');
    join.mockImplementation((...parts: string[]) => parts.join('/'));
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  describe('defaultSessionRoot', () => {
    it('returns agentDir/sessions', () => {
      expect(defaultSessionRoot()).toBe('/home/user/.pi/sessions');
      expect(agentDir).toHaveBeenCalled();
    });
  });

  describe('currentProjectSessionRoot', () => {
    it('returns project session root', () => {
      expect(currentProjectSessionRoot()).toBe('/home/user/.pi/sessions/project');
      expect(agentDir).toHaveBeenCalled();
      expect(projectSessionRoot).toHaveBeenCalledWith('/home/user/.pi', process.cwd());
    });
  });

  describe('readPackageVersion', () => {
    it('returns version from package.json', () => {
      findPackageRoot.mockReturnValue('/home/user/project');
      mocks.readFileSync.mockReturnValue('{"version": "1.2.3"}');
      const result = readPackageVersion();
      expect(result).toBe('1.2.3');
      expect(mocks.readFileSync).toHaveBeenCalledWith('/home/user/project/package.json', 'utf8');
    });

    it('returns "unknown" when version missing', () => {
      findPackageRoot.mockReturnValue('/home/user/project');
      mocks.readFileSync.mockReturnValue('{"name": "test"}');
      const result = readPackageVersion();
      expect(result).toBe('unknown');
    });

    it('returns "unknown" on read error', () => {
      findPackageRoot.mockReturnValue('/home/user/project');
      mocks.readFileSync.mockImplementation(() => { throw new Error('ENOENT'); });
      const result = readPackageVersion();
      expect(result).toBe('unknown');
    });

    it('returns "unknown" on JSON parse error', () => {
      findPackageRoot.mockReturnValue('/home/user/project');
      mocks.readFileSync.mockReturnValue('not valid json');
      const result = readPackageVersion();
      expect(result).toBe('unknown');
    });

    it('returns "unknown" when package.json has no version field', () => {
      findPackageRoot.mockReturnValue('/home/user/project');
      mocks.readFileSync.mockReturnValue('{}');
      const result = readPackageVersion();
      expect(result).toBe('unknown');
    });
  });

  describe('createDefaultDependencies', () => {
    it('returns all required dependency functions', () => {
      findPackageRoot.mockReturnValue('/home/user/project');
      mocks.readFileSync.mockReturnValue('{"version": "2.0.0"}');
      const deps = createDefaultDependencies();
      expect(deps).toHaveProperty('write');
      expect(deps).toHaveProperty('writeError');
      expect(deps).toHaveProperty('version', '2.0.0');
      expect(deps).toHaveProperty('projectSessionRoot');
      expect(deps).toHaveProperty('globalSessionRoot');
      expect(deps).toHaveProperty('runAgent');
      expect(deps).toHaveProperty('sessionOperations');
      expect(typeof deps.write).toBe('function');
      expect(typeof deps.writeError).toBe('function');
      expect(typeof deps.runAgent).toBe('function');
      expect(typeof deps.sessionOperations).toBe('function');
    });

    it('uses correct global session root path', () => {
      findPackageRoot.mockReturnValue('/home/user/project');
      mocks.readFileSync.mockReturnValue('{"version": "2.0.0"}');
      const deps = createDefaultDependencies();
      expect(defaultSessionRoot()).toBe('/home/user/.pi/sessions');
    });

    it('uses correct project session root path', () => {
      findPackageRoot.mockReturnValue('/home/user/project');
      mocks.readFileSync.mockReturnValue('{"version": "2.0.0"}');
      const deps = createDefaultDependencies();
      expect(currentProjectSessionRoot()).toBe('/home/user/.pi/sessions/project');
    });
  });
});
