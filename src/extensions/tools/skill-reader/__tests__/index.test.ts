/**
 * skill-reader index tests — coverage for skill reader extension tool
 * (was ~79% statements / ~68% branches).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createSkillReaderTool } from '../index.js';

vi.mock('../../../../runtime/context.js', () => ({
  getCurrentResourceLoader: vi.fn(),
}));

vi.mock('../read-skill.js', () => ({
  validateSkillName: vi.fn(),
  loadSkillFromMap: vi.fn(),
  getSkillsDir: vi.fn(() => '/skills'),
}));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(),
}));

import { getCurrentResourceLoader } from '../../../../runtime/context.js';
import { validateSkillName, loadSkillFromMap, getSkillsDir } from '../read-skill.js';
import { readFile } from 'fs/promises';

const mockGetCurrentResourceLoader = getCurrentResourceLoader as ReturnType<typeof vi.fn>;
const mockValidateSkillName = validateSkillName as ReturnType<typeof vi.fn>;
const mockLoadSkillFromMap = loadSkillFromMap as ReturnType<typeof vi.fn>;
const mockGetSkillsDir = getSkillsDir as ReturnType<typeof vi.fn>;
const mockReadFile = readFile as ReturnType<typeof vi.fn>;

function makeCtx(overrides: Record<string, unknown> = {}): any {
  return {
    tools: {
      get: vi.fn(() => undefined),
    },
    ...overrides,
  };
}

describe('createSkillReaderTool', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSkillsDir.mockReturnValue('/skills');
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it('creates tool with correct name and parameters', () => {
    const tool = createSkillReaderTool();
    expect(tool.name).toBe('skill_reader');
    expect(tool.parameters).toBeDefined();
  });

  it('returns unknown command error for non-read_skill command', async () => {
    const tool = createSkillReaderTool();
    const result = await tool.execute('call-1', { command: 'unknown', args: {} } as any, undefined, undefined, makeCtx());
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Unknown command: unknown');
  });

  it('calls validateSkillName for read_skill command', async () => {
    const tool = createSkillReaderTool();
    mockValidateSkillName.mockReturnValue(null);
    mockGetCurrentResourceLoader.mockReturnValue({ getSkills: () => ({ skills: [], diagnostics: [] }) });

    await tool.execute('call-1', { command: 'read_skill', args: { skill: 'foo' } } as any, undefined, undefined, makeCtx());

    expect(mockValidateSkillName).toHaveBeenCalledWith('foo');
  });

  it('returns validation error when skill name invalid', async () => {
    const tool = createSkillReaderTool();
    mockValidateSkillName.mockReturnValue({ code: 1, stdout: '', stderr: 'Invalid skill name' });
    mockGetCurrentResourceLoader.mockReturnValue({ getSkills: () => ({ skills: [], diagnostics: [] }) });

    const result = await tool.execute('call-1', { command: 'read_skill', args: { skill: '' } } as any, undefined, undefined, makeCtx());
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Invalid skill name');
  });

  it('loads skill from map when no skill name given', async () => {
    const tool = createSkillReaderTool();
    mockValidateSkillName.mockReturnValue(null);
    mockLoadSkillFromMap.mockResolvedValue({ code: 0, stdout: 'skill content', stderr: '' });
    mockGetCurrentResourceLoader.mockReturnValue({ getSkills: () => ({ skills: [], diagnostics: [] }) });

    const result = await tool.execute('call-1', { command: 'read_skill', args: {} } as any, undefined, undefined, makeCtx());
    expect(mockLoadSkillFromMap).toHaveBeenCalled();
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain('skill content');
  });

  it('returns skill not found when SDK discovery finds nothing', async () => {
    const tool = createSkillReaderTool();
    mockValidateSkillName.mockReturnValue(null);
    mockLoadSkillFromMap.mockResolvedValue({ code: 1, stdout: '', stderr: 'not found' });
    mockGetCurrentResourceLoader.mockReturnValue({ getSkills: () => ({ skills: [], diagnostics: [] }) });

    const result = await tool.execute('call-1', { command: 'read_skill', args: { skill: 'missing' } } as any, undefined, undefined, makeCtx());
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('not found');
  });

  it('handles readFile error in legacy fallback', async () => {
    const tool = createSkillReaderTool();
    mockValidateSkillName.mockReturnValue(null);
    mockLoadSkillFromMap.mockResolvedValue({ code: 1, stdout: '', stderr: '' });
    mockGetCurrentResourceLoader.mockReturnValue({ getSkills: () => ({ skills: [], diagnostics: [] }) });
    mockReadFile.mockRejectedValue(new Error('ENOENT'));

    const result = await tool.execute('call-1', { command: 'read_skill', args: { skill: 'legacy', legacy: true } } as any, undefined, undefined, makeCtx());
    expect(result.isError).toBe(true);
  });
});
