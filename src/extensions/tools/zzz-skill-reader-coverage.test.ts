import { describe, it, expect, vi, beforeAll } from 'vitest';

// Mock fs.readdirSync to throw an error. Must be at module top level: vitest 5
// rejects vi.mock declared inside a describe block (it is hoisted anyway).
vi.mock('fs', () => ({
  readdirSync: () => { throw new Error('permission denied'); }
}));

describe('skill-reader coverage (unreadable skills dir)', () => {
  beforeAll(() => {
    // Clear module cache to ensure fresh import with mock
    vi.resetModules();
  });

  let createSkillLoaderTool: any;

  beforeAll(async () => {
    const mod = await import('./skill-reader.js');
    createSkillLoaderTool = mod.createSkillLoaderTool;
  });

  it('should handle unreadable skills directory and show no skills', async () => {
    const tool = await createSkillLoaderTool();
    const guidelines = tool.promptGuidelines as string[];
    expect(guidelines).toContain('CURRENT SKILLS (auto-discovered):');
  });
});
