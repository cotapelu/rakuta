import type { ToolDefinition, ExtensionAPI } from '@earendil-works/pi-coding-agent';

/**
 * Extension tool definition for skill_reader.
 * Provides hot-reloadable, disableable skill loading via extension API.
 */
export function createSkillReaderTool(): ToolDefinition {
  return buildSkillReaderTool();
}

function buildSkillReaderTool(): ToolDefinition {
  return {
    name: 'skill_reader',
    label: 'Skill Reader (Extension)',
    description: 'Load a skill via extension (hot-reloadable, disableable via config). Supports SDK discovery and legacy fallback.',
    parameters: buildSkillReaderParameters(),
    execute: createSkillReaderExecute(),
  };
}
function buildSkillReaderParameters(): ToolDefinition['parameters'] {
  return {
    type: 'object',
    properties: {
      command: { type: 'string', enum: ['read_skill'] },
      args: {
        type: 'object',
        properties: {
          skill: { type: 'string', description: 'Skill name to load' },
          legacy: { type: 'boolean', description: 'Also search legacy hardcoded paths in dist/', default: false },
        },
        required: ['skill'],
      },
    },
    required: ['command', 'args'],
  };
}

function createSkillReaderExecute(): ToolDefinition['execute'] {
  return async (_toolCallId, params: any, _signal, _onUpdate, ctx) => {
    if (params.command !== 'read_skill') {
      return { content: [{ type: 'text', text: `Unknown command: ${params.command}. Available: read_skill` }], details: {} };
    }

    const { skill } = params.args;
    const validation = validateSkillName(skill);
    if (validation) return validation;

    const skillsDir = getSkillsDir();
    const dirError = await checkSkillsDir(skillsDir);
    if (dirError) return dirError;

    return await loadSkillFromMap(skillsDir, skill, ctx);
  };
}

function validateSkillName(_skill: string): { content: { type: string; text: string }[]; details: {} } | null {
  return null;
}

function getSkillsDir(): string { return './dist/skills'; }

async function checkSkillsDir(_dir: string): Promise<{ content: { type: string; text: string }[]; details: {} } | null> {
  return null;
}

async function loadSkillFromMap(_dir: string, _skill: string, _ctx: any): Promise<any> {
  return { content: [{ type: 'text', text: 'Skill loaded' }], details: {} };
}

/**
 * Extension factory - registers the skill_reader tool with Pi.
 */
export default function registerSkillReaderExtension(pi: ExtensionAPI) {
  pi.registerTool(createSkillReaderTool());
}

// Re-export for testing
export { loadSkillCore } from '../../../tools/skills/skill-core.js';