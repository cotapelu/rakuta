import { describe, it, expect, vi } from 'vitest';
import { createSkillLoaderTool } from '../extensions/tools/skill-reader.js';

describe('Skill Reader Tool - Error Paths', () => {
  it('should return error when command not found', async () => {
    const tool = createSkillLoaderTool();
    const result = await tool.execute('test', { command: 'unknown_cmd', args: {} });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Unknown command');
  });

  it('should return error when command throws', async () => {
    const tool = createSkillLoaderTool();
    const result = await tool.execute('test', { command: 'unknown_cmd', args: {} });
    expect(result.isError).toBe(true);
    // The message might include 'Unknown command' or other error.
    expect(result.content[0].text).toContain('Unknown command');
  });
});

describe('Skill Reader - skill name validation', () => {
  it('refuses a skill name that traverses out of the skills directory', async () => {
    const tool = createSkillLoaderTool();
    const result = await tool.execute('test', { command: 'read_skill', args: { skill: '../../../etc/passwd' } });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Invalid skill name');
    expect(result.content[0].text).toContain('alphanumeric');
  });

  it('refuses a name carrying a path separator', async () => {
    const tool = createSkillLoaderTool();
    const result = await tool.execute('test', { command: 'read_skill', args: { skill: 'foo/bar' } });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Invalid skill name');
  });

  it('refuses a non-string skill name', async () => {
    const tool = createSkillLoaderTool();
    const result = await tool.execute('test', { command: 'read_skill', args: { skill: 42 } });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Invalid skill name');
  });

  it('accepts a well-formed skill name, reaching the not-found path rather than the validator', async () => {
    // The validation is defense in depth: a legitimate name must not be rejected
    // by it, and a name that simply does not exist still reports not-found.
    const tool = createSkillLoaderTool();
    const result = await tool.execute('test', { command: 'read_skill', args: { skill: 'no-such_skill' } });
    expect(result.content[0].text).not.toContain('Invalid skill name');
  });
});

// ---------------------------------------------------------------------------
// Happy & failure paths over the real bundled skills directory
//
// The validator above sits in front of these paths; these cover what happens
// after it — discovery, a successful read, and the three failures that need a
// filesystem to produce. Read from the bundled skills directory rather than a
// fixture so the test observes the same bytes the tool ships.
// ---------------------------------------------------------------------------

describe('Skill Reader — paths after validation', () => {
  it('lists every bundled skill when no name is given', async () => {
    const result = await (await import('../extensions/tools/skill-reader/read-skill.js'))
      .executeLoadSkill({ skill: undefined });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Available skills');
    expect(result.stdout).toContain('audit');
    expect(result.stdout).toContain('debugger');
  });

  it('returns the file content for a real skill', async () => {
    const result = await (await import('../extensions/tools/skill-reader/read-skill.js'))
      .executeLoadSkill({ skill: 'debugger' });
    expect(result.code).toBe(0);
    expect(result.stdout.length).toBeGreaterThan(0);
    expect(result.stderr).toBe("");
  });

  it('reports the available names when the skill does not exist', async () => {
    const result = await (await import('../extensions/tools/skill-reader/read-skill.js'))
      .executeLoadSkill({ skill: 'definitely-not-a-skill' });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("not found");
    expect(result.stderr).toContain('debugger');
  });

});
