import type { ToolDefinition, ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { loadSkillCore } from '../../../tools/skills/skill-core.js';
import type { LoadSkillOptions } from '../../../tools/skills/skill-core.js';

/**
 * Extension tool definition for skill_reader.
 * Provides hot-reloadable, disableable skill loading via extension API.
 */
export const createSkillReaderTool = (): ToolDefinition => ({
  name: 'skill_reader',
  label: 'Skill Reader (Extension)',
  description: 'Load a skill via extension (hot-reloadable, disableable via config). Supports SDK discovery and legacy fallback.',
  parameters: {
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
  },
  async execute(toolCallId, params: { command: string; args: { skill: string; legacy?: boolean } }, signal, onUpdate, ctx) {
    if (params.command !== 'read_skill') {
      return { content: [{ type: 'text', text: `Unknown command: ${params.command}. Available: read_skill` }], details: {} };
    }
    const options: LoadSkillOptions = { legacy: params.args.legacy };
    const result = await loadSkillCore(ctx, params.args.skill, options);
    return { content: result.content, details: {} };
  },
});

/**
 * Extension factory - registers the skill_reader tool with Pi.
 */
export default function registerSkillReaderExtension(pi: ExtensionAPI) {
  pi.registerTool(createSkillReaderTool());
}

// Re-export for testing
export { loadSkillCore } from '../../../tools/skills/skill-core.js';