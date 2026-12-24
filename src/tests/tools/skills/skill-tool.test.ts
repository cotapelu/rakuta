/**
 * Skill Loader Tool Tests
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { skillTool } from '../../../tools/skills/skill-tool.js';
import { getCurrentResourceLoader } from '../../../runtime/context.js';

vi.mock('../../../runtime/context.js', () => ({
  getCurrentResourceLoader: vi.fn(),
}));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(),
  readdir: vi.fn().mockResolvedValue([]),
}));

import { readFile } from 'fs/promises';

interface MockReadTool {
  execute: ReturnType<typeof vi.fn>;
}

interface MockResourceLoader {
  getSkills: ReturnType<typeof vi.fn>;
}

const skillExecute = skillTool.execute as unknown as (
  toolCallId: string,
  params: { skill: string; legacy?: boolean; [key: string]: any },
  signal?: any,
  onUpdate?: any,
  ctx?: any
) => Promise<any>;

describe('Skill Loader Tool', () => {
  let mockReadTool: MockReadTool;
  let mockResourceLoader: MockResourceLoader;
  let mockCtx: any;

  beforeEach(() => {
    vi.clearAllMocks();

    mockReadTool = {
      execute: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '# Test Skill\n\nContent from read tool' }],
      }),
    };

    mockResourceLoader = {
      getSkills: vi.fn().mockReturnValue({
        skills: [
          { name: 'analyze-code', filePath: '/skills/analyze-code/SKILL.md', description: 'Analyze code' },
          { name: 'refactor-extract', filePath: '/skills/refactor-extract/SKILL.md', description: 'Extract methods' },
        ],
        diagnostics: [],
      }),
    };

    mockCtx = {
      tools: {
        get: vi.fn((name: string) => (name === 'read' ? mockReadTool : null)),
      },
    };

    vi.mocked(getCurrentResourceLoader).mockReturnValue(mockResourceLoader);
    vi.mocked(readFile).mockResolvedValue('# Legacy Skill\n\nLegacy content');
  });

  describe('Tool Definition', () => {
    it('should have correct name and description', () => {
      expect(skillTool.name).toBe('skills');
      expect(skillTool.description).toContain('Load a skill by name');
    });

    it('should require skill parameter', () => {
      const params = skillTool.parameters as unknown as Record<string, any>;
      expect(params.required).toContain('skill');
      expect(params.properties.skill.type).toBe('string');
    });

    it('should have optional legacy parameter', () => {
      const params = skillTool.parameters as unknown as Record<string, any>;
      expect(params.properties.legacy.type).toBe('boolean');
      expect(params.properties.legacy.default).toBe(false);
    });
  });

  describe('execute - SDK Discovery', () => {
    it('should load skill via SDK discovery and delegate to read tool', async () => {
      const result = await skillExecute('test-call', { skill: 'analyze-code' }, undefined, undefined, mockCtx);

      expect(mockResourceLoader.getSkills).toHaveBeenCalled();
      expect(mockCtx.tools.get).toHaveBeenCalledWith('read');
      expect(mockReadTool.execute).toHaveBeenCalledWith(
        'skill-core-analyze-code',
        { path: '/skills/analyze-code/SKILL.md' },
        undefined,
        undefined,
        mockCtx
      );
      expect(result.content[0].text).toContain('Content from read tool');
    });

    it('should return error content if skill not found in SDK', async () => {
      const result = await skillExecute('test-call', { skill: 'nonexistent' }, undefined, undefined, mockCtx);

      expect(result.content[0].text).toContain('Skill "nonexistent" not found');
      expect(result.content[0].text).toContain('analyze-code, refactor-extract');
    });

    it('should return error content when read tool fails', async () => {
      mockReadTool.execute.mockRejectedValue(new Error('Read tool failed'));

      const result = await skillExecute('test-call', { skill: 'analyze-code' }, undefined, undefined, mockCtx);

      expect(result.content[0].text).toContain('Read tool failed');
    });
  });

  describe('execute - Legacy Fallback', () => {
    it('should fallback to legacy paths when legacy=true and SDK not found', async () => {
      mockResourceLoader.getSkills.mockReturnValue({ skills: [], diagnostics: [] });
      vi.mocked(readFile).mockResolvedValue('# Legacy Skill\n\nLegacy content');

      const result = await skillExecute('test-call', { skill: 'old-skill', legacy: true }, undefined, undefined, mockCtx);

      expect(readFile).toHaveBeenCalled();
      expect(result.content[0].text).toContain('Legacy content');
    });

    it('should return error content when both SDK and legacy fail', async () => {
      mockResourceLoader.getSkills.mockReturnValue({ skills: [], diagnostics: [] });
      vi.mocked(readFile).mockRejectedValue(new Error('ENOENT'));

      const result = await skillExecute('test-call', { skill: 'missing', legacy: true }, undefined, undefined, mockCtx);

      expect(result.content[0].text).toContain('Skill "missing" not found');
    });

    it('should NOT use legacy fallback when legacy=false (default)', async () => {
      mockResourceLoader.getSkills.mockReturnValue({ skills: [], diagnostics: [] });

      const result = await skillExecute('test-call', { skill: 'missing' }, undefined, undefined, mockCtx);

      expect(readFile).not.toHaveBeenCalled();
      expect(result.content[0].text).toContain('Skill "missing" not found');
    });
  });

  describe('execute - Edge Cases', () => {
    it('should return error when read tool not available in context', async () => {
      const badCtx = { tools: { get: vi.fn(() => null) } };

      const result = await skillExecute('test-call', { skill: 'analyze-code' }, undefined, undefined, badCtx);

      expect(result.content[0].text).toContain('Read tool not available');
    });
  });
});