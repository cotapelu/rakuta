import { Type } from "typebox";
import * as fs from "fs/promises";
import * as path from "path";
import { getSkillsDir } from "./skills-dir.js";

function toStringSafe(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value)
}

/**
 * Schema for read_skill command
 */
export const schema = Type.Object({
  skill: Type.Optional(Type.String({ description: "Skill name to retrieve (without .md). If omitted, lists all available skills." })),
});

/** Skills directory (bundled with extension) — layout owned by skills-dir.ts. */
export { getSkillsDir };

/**
 * Execute load_skill command
 *
 * Behavior:
 * - No args / empty skill → list all skill names
 * - With skill name → read .md file and return its content
 *
 * IMPORTANT: This tool only RETRIEVES skill content for LLM inspection.
 * It does NOT register skills with Pi or modify system state.
 */
export type SkillResult = { stdout: string; stderr: string; code: number }

export function validateSkillName(skill: unknown): SkillResult | null {
  if (typeof skill === 'string' && !/^[a-zA-Z0-9_-]+$/.test(skill)) {
    return {
      stdout: '',
      stderr: `Invalid skill name: ${skill}. Only alphanumeric, hyphen, and underscore allowed.`,
      code: 1,
    };
  }
  if (skill !== undefined && skill !== null && typeof skill !== 'string') {
    return {
      stdout: '',
      stderr: `Invalid skill name: ${toStringSafe(skill)}. Only alphanumeric, hyphen, and underscore allowed.`,
      code: 1,
    };
  }
  return null;
}

async function checkSkillsDir(skillsDir: string): Promise<SkillResult | null> {
  try {
    const stat = await fs.stat(skillsDir);
    if (!stat.isDirectory()) {
      return { stdout: "", stderr: `Skills directory not found: ${skillsDir}`, code: 1 };
    }
    return null;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return { stdout: "", stderr: `Cannot access skills directory: ${skillsDir} (${msg})`, code: 1 };
  }
}

function buildSkillMap(skillsDir: string, mdFiles: string[]): Map<string, string> {
  const skillMap = new Map<string, string>();
  for (const file of mdFiles) {
    const name = path.basename(file, '.md');
    skillMap.set(name, path.join(skillsDir, file));
  }
  return skillMap;
}

function listSkills(skillMap: Map<string, string>, skillsDir: string): SkillResult {
  const lines = [
    `Available skills (${skillMap.size}) in ${skillsDir}:`,
    ...Array.from(skillMap.keys()).sort().map((s) => `  • ${s}`),
    "",
    `To view a skill: skill_loader({ command:'load_skill', args:{ skill:'<name>' } })`,
  ];
  return { stdout: lines.join('\n'), stderr: "", code: 0 };
}

interface ResourceLoaderContext {
  session?: {
    services?: {
      resourceLoader?: {
        loadSkill?: (skill: string) => Promise<{ content: string }>;
      };
    };
  };
}

async function tryResourceLoader(skill: string, ctx: unknown): Promise<SkillResult | null> {
  const typedCtx = ctx as ResourceLoaderContext | undefined;
  const resourceLoader = typedCtx?.session?.services?.resourceLoader;
  if (resourceLoader && typeof resourceLoader.loadSkill === 'function') {
    try {
      const resource = await resourceLoader.loadSkill(skill);
      return { stdout: resource.content, stderr: "", code: 0 };
    } catch {}
  }
  return null;
}

function skillNotFoundError(skill: string, skillMap: Map<string, string>): SkillResult {
  return {
    stdout: "",
    stderr: `Skill '${skill}' not found. Available: ${Array.from(skillMap.keys()).join(', ')}`,
    code: 1,
  };
}

async function readSkillFile(filePath: string): Promise<SkillResult> {
  try {
    const content = await fs.readFile(filePath, 'utf-8');
    return { stdout: content, stderr: "", code: 0 };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return { stdout: "", stderr: `load_skill error: ${msg}`, code: 1 };
  }
}

/** The name → path map for every .md in the skills directory. */
async function loadSkillMap(skillsDir: string): Promise<Map<string, string>> {
  const files = await fs.readdir(skillsDir);
  return buildSkillMap(skillsDir, files.filter((f) => f.endsWith('.md')));
}

/** The named skill's content: from disk, else the SDK loader, else not-found. */
async function resolveSkillContent(
  skill: string,
  skillMap: Map<string, string>,
  ctx: unknown,
): Promise<SkillResult> {
  const filePath = skillMap.get(skill);
  if (filePath !== undefined) return await readSkillFile(filePath);
  const resourceResult = await tryResourceLoader(skill, ctx);
  if (resourceResult) return resourceResult;
  return skillNotFoundError(skill, skillMap);
}

interface ExecuteLoadSkillArgs {
  skill?: string;
}

export async function executeLoadSkill(
  args: unknown,
  _cwd: string,
  _signal?: AbortSignal,
  _ctx?: unknown
): Promise<SkillResult> {
  const typedArgs = args as ExecuteLoadSkillArgs | undefined;
  const skill = typedArgs?.skill;
  const validation = validateSkillName(skill);
  if (validation) return validation;

  const skillsDir = getSkillsDir();
  const dirError = await checkSkillsDir(skillsDir);
  if (dirError) return dirError;

  return await loadSkillFromMap(skillsDir, skill ?? '', _ctx);
}

export async function loadSkillFromMap(
  skillsDir: string,
  skill: string,
  _ctx: unknown
): Promise<SkillResult> {
  try {
    const skillMap = await loadSkillMap(skillsDir);
    if (skillMap.size === 0) return emptySkillResult(skillsDir);
    if (!skill) return listSkills(skillMap, skillsDir);

    return await resolveSkillContent(skill, skillMap, _ctx);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return buildLoadSkillError(msg);
  }
}

function emptySkillResult(skillsDir: string): SkillResult {
  return { stdout: `No skill templates found in ${skillsDir}`, stderr: "", code: 0 };
}

function buildLoadSkillError(message: string): SkillResult {
  return { stdout: "", stderr: `load_skill error: ${message}`, code: 1 };
}

export default { schema, executeLoadSkill };
