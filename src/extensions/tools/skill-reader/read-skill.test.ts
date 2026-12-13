import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as path from 'path';
import { fileURLToPath } from 'url';

// Mock fs/promises at module level using vi.hoisted so mock fns persist
// across resetModules() calls in beforeEach.
const mockReadFile = vi.hoisted(() => vi.fn());
const mockStat = vi.hoisted(() => vi.fn());
const mockReaddir = vi.hoisted(() => vi.fn());

vi.mock('fs/promises', () => ({
  stat: mockStat,
  readdir: mockReaddir,
  readFile: mockReadFile,
}));

// Helper to compute __dirname for tests
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const mockSkillsDir = path.join(__dirname, 'skills');

let executeLoadSkill: any;

beforeEach(async () => {
  vi.resetModules();
  const mod = await import('./read-skill.js');
  executeLoadSkill = mod.executeLoadSkill;
});

describe('read-skill command module', () => {
  const mockCwd = '/test/cwd';

  describe('executeLoadSkill', () => {
    it('should return error if skills directory is not a directory', async () => {
      mockStat.mockResolvedValue({ isDirectory: () => false });

      const result = await executeLoadSkill({}, mockCwd, undefined, {});

      expect(result.code).toBe(1);
      expect(result.stderr).toContain(`Skills directory not found: ${mockSkillsDir}`);
      expect(result.stdout).toBe('');
    });

    it('should return error if fs.stat throws', async () => {
      mockStat.mockRejectedValue(new Error('Permission denied'));

      const result = await executeLoadSkill({}, mockCwd, undefined, {});

      expect(result.code).toBe(1);
      expect(result.stderr).toContain(`Cannot access skills directory: ${mockSkillsDir}`);
      expect(result.stdout).toBe('');
    });

    it('should handle empty skills directory', async () => {
      mockStat.mockResolvedValue({ isDirectory: () => true });
      mockReaddir.mockResolvedValue([]);

      const result = await executeLoadSkill({}, mockCwd, undefined, {});

      expect(result.code).toBe(0);
      expect(result.stdout).toContain(`No skill templates found in ${mockSkillsDir}`);
      expect(result.stderr).toBe('');
    });

    it('should list skills in discovery mode when no skill specified', async () => {
      mockStat.mockResolvedValue({ isDirectory: () => true });
      mockReaddir.mockResolvedValue(['audit.md', 'code-review.md', 'debugger.md']);

      const result = await executeLoadSkill({}, mockCwd, undefined, {});

      expect(result.code).toBe(0);
      expect(result.stdout).toContain('Available skills (3)');
      expect(result.stdout).toContain('  • audit');
      expect(result.stdout).toContain('  • code-review');
      expect(result.stdout).toContain('  • debugger');
      expect(result.stderr).toBe('');
    });

    it('should return error when skill not found', async () => {
      mockStat.mockResolvedValue({ isDirectory: () => true });
      mockReaddir.mockResolvedValue(['audit.md', 'debugger.md']);

      const result = await executeLoadSkill({ skill: 'nonexistent' }, mockCwd, undefined, {});

      expect(result.code).toBe(1);
      expect(result.stderr).toContain("Skill 'nonexistent' not found");
      expect(result.stderr).toContain('audit, debugger');
      expect(result.stdout).toBe('');
    });

    it('should return skill content when skill exists', async () => {
      mockStat.mockResolvedValue({ isDirectory: () => true });
      mockReaddir.mockResolvedValue(['audit.md']);
      const skillContent = '# Audit Skill\n\nDescription';
      mockReadFile.mockResolvedValue(skillContent);

      const result = await executeLoadSkill({ skill: 'audit' }, mockCwd, undefined, {});

      expect(result.code).toBe(0);
      expect(result.stdout).toBe(skillContent);
      expect(result.stderr).toBe('');
      expect(mockReadFile).toHaveBeenCalledWith(path.join(mockSkillsDir, 'audit.md'), 'utf-8');
    });

    it('should handle errors accessing skills directory', async () => {
      mockStat.mockRejectedValue(new Error('Unexpected error'));

      const result = await executeLoadSkill({ skill: 'any' }, mockCwd, undefined, {});

      expect(result.code).toBe(1);
      expect(result.stderr).toContain('Cannot access skills directory:');
      expect(result.stdout).toBe('');
    });

    it('should handle readFile errors for specific skill', async () => {
      mockStat.mockResolvedValue({ isDirectory: () => true });
      mockReaddir.mockResolvedValue(['audit.md']);
      mockReadFile.mockImplementation(() => { throw new Error('File corrupted'); });

      const result = await executeLoadSkill({ skill: 'audit' }, mockCwd, undefined, {});

      expect(result.code).toBe(1);
      expect(result.stderr).toContain('load_skill error: File corrupted');
      expect(result.stdout).toBe('');
    });

    it('should handle skill file with various names', async () => {
      mockStat.mockResolvedValue({ isDirectory: () => true });
      mockReaddir.mockResolvedValue(['test-skill.md', 'skill_with_underscore.md']);
      mockReadFile.mockResolvedValue('Content');

      const result = await executeLoadSkill({ skill: 'test-skill' }, mockCwd, undefined, {});

      expect(result.code).toBe(0);
      expect(result.stdout).toBe('Content');
    });

    it('should handle signal parameter (cancellation)', async () => {
      mockStat.mockResolvedValue({ isDirectory: () => true });
      mockReaddir.mockResolvedValue([]);
      // Minimal AbortSignal mock for test
      const mockSignal = { aborted: false } as unknown as AbortSignal;

      const result = await executeLoadSkill({}, mockCwd, mockSignal, {});

      expect(result.code).toBe(0);
    });
  });
});
