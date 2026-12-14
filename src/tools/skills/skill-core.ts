import { getCurrentResourceLoader } from '../../runtime/context.js';
import { readFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export interface LoadSkillOptions {
  legacy?: boolean;
  legacyPaths?: string[];
}

export interface SkillLoadResult {
  content: { type: 'text'; text: string }[];
  source: 'sdk' | 'legacy';
  skillName: string;
}

const DEFAULT_LEGACY_PATHS = [
  join(__dirname, '..', '..', '..', 'dist', 'tools', 'skills', 'skills-md'),
  join(__dirname, '..', '..', '..', 'dist', 'extensions', 'tools', 'skill-reader', 'skills'),
];

/** Phase 1: SDK discovery — read through the context's own read tool. */
async function loadFromSdk(
  ctx: any,
  skill: { name: string; filePath: string },
  skillName: string
): Promise<SkillLoadResult> {
  const readTool = ctx.tools.get('read');
  if (!readTool) {
    return { content: [{ type: 'text', text: 'Read tool not available in context' }], source: 'sdk', skillName };
  }
  const result = await readTool.execute(
    `skill-core-${skillName}`,
    { path: skill.filePath },
    undefined,
    undefined,
    ctx
  );
  return { content: result.content, source: 'sdk', skillName };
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
  const available = skills.map((s) => s.name).join(', ') || 'none';
  return { content: [{ type: 'text', text: `Skill "${skillName}" not found. Available (SDK): ${available}` }], source: 'sdk', skillName };
}

/**
 * Core logic shared by both `skills` (built-in) and `skill_reader` (extension) tools.
 * - Primary: SDK discovery via DefaultResourceLoader
 * - Fallback: Legacy hardcoded paths (opt-in)
 * - Delegate content loading to built-in `read` tool
 * - Returns error as content (never throws)
 */
export async function loadSkillCore(
  ctx: any,
  skillName: string,
  options: LoadSkillOptions = {}
): Promise<SkillLoadResult> {
  try {
    const loader = getCurrentResourceLoader();
    const { skills } = loader.getSkills();

    // 1. SDK discovery (primary)
    const skill = skills.find((s: { name: string }) => s.name === skillName);
    if (skill) {
      // await inside try: a read-tool rejection must land in the catch below.
      return await loadFromSdk(ctx, skill, skillName);
    }

    // 2. Legacy fallback (opt-in)
    if (options.legacy) {
      const legacy = await loadFromLegacy(skillName, options);
      if (legacy) return legacy;
    }

    // 3. Not found
    return notFoundResult(skills, skillName);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: 'text', text: message }], source: 'sdk', skillName };
  }
}