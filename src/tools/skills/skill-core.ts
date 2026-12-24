import { getCurrentResourceLoader } from '../../runtime/context.js';
import type { ExtensionAPI, Skill } from '@earendil-works/pi-coding-agent';
import { readFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export interface LoadSkillOptions {
  legacy?: boolean;
  legacyPaths?: string[];
}

type CtxWithReadTool = ExtensionAPI & {
  tools?: {
    get: (name: string) => {
      execute?: (id: string, args: unknown, ...rest: unknown[]) => Promise<{ content: Array<{ type: string; text?: string }> }>;
    };
  };
};

export interface SkillLoadResult {
  content: { type: 'text'; text: string }[];
  source: 'sdk' | 'legacy';
  skillName: string;
}

const DEFAULT_LEGACY_PATHS = [
  join(__dirname, '..', '..', '..', 'dist', 'tools', 'skills', 'skills-md'),
  join(__dirname, '..', '..', '..', 'dist', 'extensions', 'tools', 'skill-reader', 'skills'),
];

/** Find a skill by name in the SDK skills list. */
function findSkillInSdk(skills: Array<{ name: string; filePath: string }>, skillName: string): { name: string; filePath: string } | null {
  for (const skill of skills) {
    if (skill.name === skillName) return skill;
  }
  return null;
}

/** Phase 1: SDK discovery — read through the context's own read tool. */
async function loadFromSdk(
  ctx: ExtensionAPI,
  skill: { name: string; filePath: string },
  skillName: string
): Promise<SkillLoadResult | null> {
  try {
    const readTool = (ctx as CtxWithReadTool).tools?.get('read');
    if (readTool?.execute) {
      const result = await readTool.execute('skill-core-' + skillName, { path: skill.filePath }, undefined, undefined, ctx);
      return {
        content: result.content.map((c) => ({ type: 'text' as const, text: String(c.text ?? '') })),
        source: 'sdk',
        skillName,
      };
    }
    return { content: [{ type: 'text', text: 'Read tool not available' }], source: 'sdk', skillName };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: 'text', text: message }], source: 'sdk', skillName };
  }
}

/** Phase 2: legacy filesystem fallback (opt-in), first readable path wins. */
async function loadFromLegacy(
  skillName: string,
  options: LoadSkillOptions
): Promise<SkillLoadResult | null> {
  const paths = options.legacyPaths ?? DEFAULT_LEGACY_PATHS.map(dir => join(dir, `${skillName}.md`));
  for (const p of paths) {
    try {
      const content = await readFile(p, 'utf-8');
      return { content: [{ type: 'text', text: content }], source: 'legacy', skillName };
    } catch {
      // continue to next path
    }
  }
  return null;
}

/** Phase 3: nothing matched — report what the SDK does have. */
function notFoundResult(skills: Array<{ name: string }>, skillName: string): SkillLoadResult {
  const joined = skills.map((s) => s.name).join(', ');
  const available = joined !== '' ? joined : 'none';
  return { content: [{ type: 'text', text: `Skill "${skillName}" not found. Available (SDK): ${available}` }], source: 'sdk', skillName };
}

/**
 * Core logic shared by both `skills` (built-in) and `skill_reader` (extension) tools.
 * - Primary: SDK discovery via DefaultResourceLoader
 * - Fallback: Legacy hardcoded paths (opt-in)
 * - Delegate content loading to built-in `read` tool
 * - Returns error as content (never throws)
 */
async function tryLegacyFallback(
  skillName: string,
  options: LoadSkillOptions
): Promise<SkillLoadResult | null> {
  if (options.legacy !== true) return null;
  const legacy = await loadFromLegacy(skillName, options);
  if (legacy !== null) return legacy;
  return null;
}

async function trySdkDiscovery(ctx: unknown, skillName: string): Promise<SkillLoadResult | null> {
  const loader = (getCurrentResourceLoader()) as { getSkills: () => { skills: Skill[]; diagnostics: unknown[] } };
  const { skills } = loader.getSkills();
  const skill = findSkillInSdk(skills, skillName);
  if (skill === null) return null;
  return await loadFromSdk(ctx as ExtensionAPI, skill, skillName);
}

export async function loadSkillCore(
  ctx: unknown,
  skillName: string,
  options: LoadSkillOptions = {}
): Promise<SkillLoadResult> {
  try {
    const fromSdk = await trySdkDiscovery(ctx, skillName);
    if (fromSdk !== null) return fromSdk;

    const legacy = await tryLegacyFallback(skillName, options);
    if (legacy !== null) return legacy;

    const loader = (getCurrentResourceLoader()) as { getSkills: () => { skills: Skill[]; diagnostics: unknown[] } };
    const { skills } = loader.getSkills();
    return notFoundResult(skills, skillName);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: 'text', text: message }], source: 'sdk', skillName };
  }
}