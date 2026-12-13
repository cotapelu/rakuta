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

    // 2. Legacy fallback (opt-in)
    if (options.legacy) {
      const paths = options.legacyPaths ?? DEFAULT_LEGACY_PATHS.map(dir => join(dir, `${skillName}.md`));
      
      for (const p of paths) {
        try {
          const content = await readFile(p, 'utf-8');
          return { content: [{ type: 'text', text: content }], source: 'legacy', skillName };
        } catch {
          // continue to next path
        }
      }
    }

    // 3. Not found
    const available = skills.map((s: { name: string }) => s.name).join(', ') || 'none';
    return { content: [{ type: 'text', text: `Skill "${skillName}" not found. Available (SDK): ${available}` }], source: 'sdk', skillName };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: 'text', text: message }], source: 'sdk', skillName };
  }
}