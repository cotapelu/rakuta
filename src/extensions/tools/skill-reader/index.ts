import type {
  ExtensionAPI,
  ToolDefinition,
  AgentToolResult,
  AgentToolUpdateCallback,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { validateSkillName, loadSkillFromMap, getSkillsDir, type SkillResult } from './read-skill.js';

/**
 * Extension tool definition for skill_reader.
 * Provides hot-reloadable, disableable skill loading via extension API.
 */
export function createSkillReaderTool(): ToolDefinition {
  return buildSkillReaderTool();
}

function buildSkillReaderTool(): ToolDefinition {
  const parameters = Type.Object({
    command: Type.String({ enum: ['read_skill'] }),
    args: Type.Object({
      skill: Type.Optional(Type.String({ description: 'Skill name to load' })),
      legacy: Type.Optional(Type.Boolean({ description: 'Also search legacy hardcoded paths in dist/', default: false })),
    }),
  });

  return {
    name: 'skill_reader',
    label: 'Skill Reader (Extension)',
    description: 'Load a skill via extension (hot-reloadable, disableable via config). Supports SDK discovery and legacy fallback.',
    parameters,
    execute: createSkillReaderExecute(),
  };
}

function createSkillReaderExecute(): ToolDefinition['execute'] {
  return async (
    _toolCallId: string,
    params: { command: string; args: { skill?: string; legacy?: boolean } },
    _signal: AbortSignal | undefined,
    _onUpdate: AgentToolUpdateCallback<unknown> | undefined,
    _ctx: ExtensionContext
  ): Promise<AgentToolResult<unknown>> => {
    if (params.command !== 'read_skill') {
      return unknownCommandError(params.command);
    }

    return await handleReadSkill(params.args.skill, _ctx);
  };
}

async function handleReadSkill(skill: string | undefined, ctx: ExtensionContext): Promise<AgentToolResult<unknown>> {
  const validation = validateSkillName(skill);
  if (validation) {
    return skillResultToAgentResult(validation);
  }

  const skillsDir = getSkillsDir();
  const dirError = await checkSkillsDir(skillsDir);
  if (dirError) {
    return skillResultToAgentResult(dirError);
  }
  const result = await loadSkillFromMap(skillsDir, skill ?? '', ctx);
  return skillResultToAgentResult(result);
}

function unknownCommandError(cmd: string): AgentToolResult<unknown> {
  return {
    content: [{ type: 'text', text: `Unknown command: ${cmd}. Available: read_skill` }],
    details: {},
    isError: true,
  };
}

function skillResultToAgentResult(result: SkillResult): AgentToolResult<unknown> {
  return {
    content: [{ type: 'text', text: result.stdout ?? result.stderr }],
    details: {},
    isError: result.code !== 0,
  };
}

async function checkSkillsDir(_dir: string): Promise<SkillResult | null> {
  await Promise.resolve();
  return null;
}

/**
 * Extension factory - registers the skill_reader tool with Pi.
 */
export default function registerSkillReaderExtension(pi: ExtensionAPI): void {
  pi.registerTool(createSkillReaderTool());
}

// Re-export for testing
export { loadSkillCore } from '../../../tools/skills/skill-core.js';