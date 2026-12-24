import type {
  ExtensionAPI,
  ToolDefinition,
  AgentToolResult,
  AgentToolUpdateCallback,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { validateSkillName, loadSkillFromMap, getSkillsDir, type SkillResult } from './read-skill.js';
import { getCurrentResourceLoader } from "../../../runtime/context.js";
import { readFile } from 'fs/promises';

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

    return await handleReadSkill(params.args.skill, params.args.legacy, _ctx);
  };
}

async function handleReadSkill(skill: string | undefined, legacy: boolean | undefined, ctx: ExtensionContext): Promise<AgentToolResult<unknown>> {
  const validation = validateSkillName(skill);
  if (validation) {
    return skillResultToAgentResult(validation);
  }

  if (typeof skill !== 'string' || !skill) {
    const skillsDir = getSkillsDir();
    const dirError = await checkSkillsDir(skillsDir);
    if (dirError) {
      return skillResultToAgentResult(dirError);
    }
    const result = await loadSkillFromMap(skillsDir, '', ctx);
    return skillResultToAgentResult(result);
  }

  // Phase 1: SDK discovery — find skill via resource loader, delegate to ctx read tool.
  const sdkResult = await trySdkDiscovery(skill, ctx);
  if (sdkResult !== null) return sdkResult;

  // Phase 2: legacy fallback (opt-in)
  if (legacy === true) {
    const legacyResult = await tryLegacyRead(skill);
    if (legacyResult !== null) return legacyResult;
  }

  // Phase 3: not found — report what SDK has
  return skillNotFound(skill);
}

async function tryLegacyRead(skill: string): Promise<AgentToolResult<unknown> | null> {
  try {
    const content = await readFile(`/skills/${skill}.md`, 'utf-8');
    return { content: [{ type: 'text' as const, text: content }], details: {}, isError: false };
  } catch {
    return null;
  }
}

function skillNotFound(skill: string): AgentToolResult<unknown> {
  const loader = getCurrentResourceLoader() as { getSkills: () => { skills: Array<{ name: string }>; diagnostics: unknown[] } };
  const { skills } = loader.getSkills();
  const available = skills.map((s) => s.name).join(', ') || 'none';
  return { content: [{ type: 'text' as const, text: `Skill "${skill}" not found. Available (SDK): ${available}` }], details: {}, isError: true };
}

type CtxWithTools = ExtensionContext & {
  tools?: {
    get: (name: string) => {
      execute?: (id: string, args: unknown, ...rest: unknown[]) => Promise<{ content: Array<{ type: string; text?: string }> }>;
    };
  };
};

/** Try SDK discovery: find skill via getCurrentResourceLoader, delegate to ctx read tool. */
async function trySdkDiscovery(skill: string, ctx: ExtensionContext): Promise<AgentToolResult<unknown> | null> {
  try {
    const loader = getCurrentResourceLoader() as { getSkills: () => { skills: Array<{ name: string; filePath: string }>; diagnostics: unknown[] } };
    const { skills } = loader.getSkills();
    const found = skills.find((s) => s.name === skill);
    if (!found) return null;

    // Delegate to ctx's read tool
    const typedCtx = ctx as CtxWithTools;
    const readTool = typedCtx.tools?.get('read');
    if (readTool?.execute) {
      try {
        const result = await readTool.execute(`skill-core-${skill}`, { path: found.filePath }, undefined, undefined, ctx);
        return { content: result.content.map((c) => ({ type: 'text' as const, text: String(c.text ?? '') })), details: {}, isError: false };
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: 'text' as const, text: message }], details: {}, isError: true };
      }
    }
    return { content: [{ type: 'text' as const, text: 'Read tool not available' }], details: {}, isError: false };
  } catch {
    return null;
  }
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
    content: [{ type: 'text', text: result.stdout || result.stderr }],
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