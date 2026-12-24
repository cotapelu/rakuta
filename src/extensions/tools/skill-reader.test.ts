import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createSkillReaderTool } from './skill-reader/index.js';
import registerSkillReaderExtension from './skill-reader/index.js';
import { getCurrentResourceLoader } from '../../runtime/context.js';

// Mock fs/promises for legacy fallback tests
vi.mock('fs/promises', () => ({
  readFile: vi.fn(),
  readdir: vi.fn().mockResolvedValue([]),
}));
import { readFile } from 'fs/promises';

vi.mock('../../runtime/context.js', () => ({
  getCurrentResourceLoader: vi.fn(),
}));

interface MockReadTool {
  execute: ReturnType<typeof vi.fn>;
}

interface MockResourceLoader {
  getSkills: ReturnType<typeof vi.fn>;
}

describe('skill-reader extension tool', () => {
  let mockReadTool: MockReadTool;
  let mockResourceLoader: MockResourceLoader;
  let mockCtx: any;

  beforeEach(() => {
    vi.clearAllMocks();

    mockReadTool = {
      execute: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '# Audit\n\nSecurity audit skill content' }],
      }),
    };

    mockResourceLoader = {
      getSkills: vi.fn().mockReturnValue({
        skills: [
          { name: 'audit', filePath: '/skills/audit/SKILL.md', description: 'Security audit' },
          { name: 'debugger', filePath: '/skills/debugger/SKILL.md', description: 'Debug code' },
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
    it('should create tool definition with correct metadata', () => {
      const tool = createSkillReaderTool();
      expect(tool.name).toBe('skill_reader');
      expect(tool.label).toBe('Skill Reader (Extension)');
      expect(tool.description).toContain('hot-reloadable');
      expect(tool.parameters).toBeDefined();
      expect((tool.parameters as any).properties.command.enum).toContain('read_skill');
    });

    it('should have skill and legacy args', () => {
      const tool = createSkillReaderTool();
      const argsProps = (tool.parameters as any).properties.args.properties;
      expect(argsProps.skill.type).toBe('string');
      expect(argsProps.legacy.type).toBe('boolean');
      expect(argsProps.legacy.default).toBe(false);
    });
  });

  describe('execute - SDK Discovery', () => {
    it('should load skill via SDK and delegate to read tool', async () => {
      const tool = createSkillReaderTool();
      const result = await tool.execute(
        'test-call',
        { command: 'read_skill', args: { skill: 'audit' } },
        undefined,
        undefined,
        mockCtx
      );

      expect(mockResourceLoader.getSkills).toHaveBeenCalled();
      expect(mockCtx.tools.get).toHaveBeenCalledWith('read');
      expect(mockReadTool.execute).toHaveBeenCalledWith(
        'skill-core-audit',
        { path: '/skills/audit/SKILL.md' },
        undefined,
        undefined,
        mockCtx
      );
      expect(result.content[0].text).toContain('Security audit skill content');
    });

    it('should return error content if skill not found', async () => {
      const tool = createSkillReaderTool();
      const result = await tool.execute(
        'test-call',
        { command: 'read_skill', args: { skill: 'nonexistent' } },
        undefined,
        undefined,
        mockCtx
      );

      expect(result.content[0].text).toContain('Skill "nonexistent" not found');
      expect(result.content[0].text).toContain('audit, debugger');
    });

    it('should return error for unknown command', async () => {
      const tool = createSkillReaderTool();
      const result = await tool.execute(
        'test-call',
        { command: 'unknown', args: {} },
        undefined,
        undefined,
        mockCtx
      );

      expect(result.content[0].text).toContain('Unknown command');
    });
  });

  describe('execute - Legacy Fallback', () => {
    it('should fallback to legacy paths when legacy=true and SDK not found', async () => {
      vi.mocked(getCurrentResourceLoader).mockReturnValue({ getSkills: vi.fn().mockReturnValue({ skills: [], diagnostics: [] }) });
      vi.mocked(readFile).mockResolvedValue('# Legacy Skill\n\nLegacy content');

      const tool = createSkillReaderTool();
      const result = await tool.execute(
        'test-call',
        { command: 'read_skill', args: { skill: 'old-skill', legacy: true } },
        undefined,
        undefined,
        mockCtx
      );

      expect(readFile).toHaveBeenCalled();
      expect(result.content[0].text).toContain('Legacy content');
    });

    it('should NOT use legacy when legacy=false', async () => {
      vi.mocked(getCurrentResourceLoader).mockReturnValue({ getSkills: vi.fn().mockReturnValue({ skills: [], diagnostics: [] }) });

      const tool = createSkillReaderTool();
      const result = await tool.execute(
        'test-call',
        { command: 'read_skill', args: { skill: 'missing' } },
        undefined,
        undefined,
        mockCtx
      );

      expect(readFile).not.toHaveBeenCalled();
      expect(result.content[0].text).toContain('Skill "missing" not found');
    });
  });

  describe('Extension Registration', () => {
    it('should register tool with extension API', () => {
      const api = { registerTool: vi.fn() };
      registerSkillReaderExtension(api);
      expect(api.registerTool).toHaveBeenCalledTimes(1);
      const registeredTool = api.registerTool.mock.calls[0][0];
      expect(registeredTool.name).toBe('skill_reader');
    });
  });

  describe('Error Handling', () => {
    it('should handle read tool rejection', async () => {
      mockReadTool.execute.mockRejectedValue(new Error('Read failed'));

      const tool = createSkillReaderTool();
      const result = await tool.execute(
        'test-call',
        { command: 'read_skill', args: { skill: 'audit' } },
        undefined,
        undefined,
        mockCtx
      );

      expect(result.content[0].text).toContain('Read failed');
    });

    it('should handle missing read tool in context', async () => {
      const badCtx = { tools: { get: vi.fn(() => null) } };

      const tool = createSkillReaderTool();
      const result = await tool.execute(
        'test-call',
        { command: 'read_skill', args: { skill: 'audit' } },
        undefined,
        undefined,
        badCtx
      );

      expect(result.content[0].text).toContain('Read tool not available');
    });
  });
});