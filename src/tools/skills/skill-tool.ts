import type { ExtensionToolContext, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { loadSkillCore, type LoadSkillOptions } from './skill-core.js';

export const skillTool: ToolDefinition = {
  name: 'skills',
  label: 'Load Skill',
  description: 'Load a skill by name. Uses SDK discovery (primary) with optional legacy hardcoded path fallback.',
  parameters: {
    type: 'object',
    properties: {
      skill: { type: 'string', description: 'Skill name to load' },
      legacy: { type: 'boolean', description: 'Also search legacy hardcoded paths in dist/', default: false },
    },
    required: ['skill'],
  },
  async execute(_toolCallId, params: { skill: string; legacy?: boolean }, _signal, _onUpdate, ctx: ExtensionToolContext) {
    const options: LoadSkillOptions = {};
    if (params.legacy !== undefined) options.legacy = params.legacy;
    const result = await loadSkillCore(ctx, params.skill, options);
    return { content: result.content, details: {} };
  },
};