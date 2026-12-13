import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
// import type { Static } from "typebox"; // unused
import * as fsp from "fs/promises";
import * as skillsDir from "./skill-reader/skills-dir.js";

// ============================================================================
// 1. COMMANDS REGISTRY (Dynamic imports)
// ============================================================================

const commands: Record<string, () => Promise<any>> = {
  // @ts-ignore
  read_skill: () => import('./skill-reader/read-skill.js'),
};

// ============================================================================
// 2. COMMAND METADATA
// ============================================================================

const commandMeta: Record<string, {
  description: string;
  schema: any;
  examples: string[];
}> = {
  read_skill: {
    description: "Retrieve skill template content for LLM inspection (does not register with Pi)",
    schema: Type.Object({
      skill: Type.Optional(Type.String({ description: "Skill name to retrieve (without .md). If omitted, lists all available skills." })),
    }),
    examples: [
      "skill_reader({ command: 'read_skill', args: {} })",
      "skill_reader({ command: 'read_skill', args: { skill: 'debugger' } })",
    ]
  },
  // Thêm command metadata ở đây...
};

const cm = commandMeta;

async function executeCommand(loader: () => Promise<any>, args: any, cwd: string, signal?: AbortSignal, ctx?: any): Promise<any> {
  const mod = await loader();
  const execFn = mod.execute || mod.executeLoadSkill;
  if (!execFn) throw new Error("Command module missing execute function");
  return await execFn(args, cwd, signal, ctx);
}

// Helper for discovery mode to reduce nesting depth in execute()
function buildDiscoveryOutput(command: string, meta: any) {
  const lines: string[] = [`=== ${command} ===`, `Description: ${meta.description}`, '', 'Arguments:'];
  const schema = meta.schema;
  if (schema?.properties) {
    const props = schema.properties as Record<string, any>;
    Object.entries(props).forEach(([key, prop]) => {
      const required = schema.required?.includes(key);
      const type = prop?.type || 'any';
      const desc = prop.description || '';
      lines.push(`  ${key}${required ? '*' : ''} (${type}): ${desc}`);
    });
  }
  if (meta.examples?.length > 0) lines.push('', 'Examples:', `  ${meta.examples[0]}`);
  return { content: [{ type: 'text' as const, text: lines.join('\n') }], details: { mode: 'discovery', command }, isError: false };
}

// Additional test-only commands for branch coverage
if (process.env.COVERAGE_TEST === 'true') {
  (commands as any)['test_no_meta'] = async () => ({} as any);
  commandMeta['test_no_properties'] = {
    description: 'Test command with no schema properties',
    schema: { type: 'object' },
    examples: ['example use']
  };
  (commands as any)['test_no_properties'] = async () => ({} as any);
  commandMeta['test_branch_all'] = {
    description: 'Test command for branch coverage',
    schema: {
      type: 'object',
      properties: {
        reqProp: { description: 'Required property (no type)' },
        noType: {},
        noDesc: { type: 'string' }
      },
      required: ['reqProp']
    },
    examples: []
  };
  (commands as any)['test_branch_all'] = async () => ({} as any);
}

// ============================================================================
// 2.5. HELPER FUNCTIONS FOR DYNAMIC SKILL DISCOVERY
// ============================================================================

/**
 * Skills directory, resolved by the module that owns the layout.
 *
 * `vp pack` flattens this module to the root of `dist/`, so the skills sit
 * deeper than any `join(__dirname, ...)` guess. `skills-dir.ts` owns that layout
 * for both readers, so the dynamic skill list and `read_skill` never resolve
 * two different directories.
 */
function getSkillsDir(): string {
  return skillsDir.getSkillsDir();
}

async function getAvailableSkills(): Promise<string[]> {
  try {
    const skillsDirPath = getSkillsDir();
    const files = await fsp.readdir(skillsDirPath);
    return files
      .filter(f => f.endsWith('.md'))
      .map(f => f.slice(0, -3)) // remove '.md'
      .sort();
  } catch {
    // Silently return empty if directory not accessible
    return [];
  }
}

// ============================================================================
// 3. TOOL DEFINITION
// ============================================================================

// --- Helper Functions for Skill Loader ---
function getSkillPromptGuidelines(skills: string[]): string[] {
  const skillListLines: string[] = ['CURRENT SKILLS (auto-discovered):'];
  if (skills.length > 0) {
    skillListLines.push(`  Available skills (${skills.length}):`);
    for (const s of skills) {
      skillListLines.push(`    • ${s}`);
    }
    const exampleSkill = skills[0];
    skillListLines.push(`  Example: skill_reader({ command:'read_skill', args:{ skill:'${exampleSkill}' } })`);
  } else {
    skillListLines.push(`  No skills currently available.`);
  }
  return [`skill_reader commands:`,`• read_skill: Read skill template from skills/ directory`,`  - args:{} → list all available skill names`,`  - args:{skill:'<name>'} → return full skill content as text`,...skillListLines,`  Note: Skills are read-only. Place .md files in skills/ to add new ones.`];
}

function getSkillSnippet(skills: string[]): string {
  const skillsConcise = skills.length > 0
    ? `// skills: ${skills.join(', ')}`
    : `// no skills available`;
  return `skill_reader({ command:'read_skill', args:{skill:'<skill-name>'} })  ${skillsConcise}`;
}

function getSkillParameters(): any {
  return {
    type: "object",
    properties: {
      command: {
        type: "string",
        enum: Object.keys(commands),
        description: "Sub-command name"
      },
      args: {
        type: "object",
        description: "Arguments for the selected sub-command"
      }
    },
    required: ["command", "args"]
  };
}

function unknownCommand(command: string, available: string[]) {
  return {
    content: [{ type: 'text', text: `Unknown command: ${command}. Available: ${available.join(', ')}` }],
    details: null,
    isError: true,
  };
}

function commandFailed(command: string, result: any) {
  const message = result.stderr || result.stdout || `skill_reader ${command} failed`;
  return { content: [{ type: 'text', text: message }], details: result, isError: true };
}

function commandError(command: string, error: Error) {
  return {
    content: [{ type: 'text', text: `skill_reader ${command} error: ${error.message}` }],
    details: { error: error.message, command },
    isError: true,
  };
}

function commandOk(result: any) {
  return { content: [{ type: 'text', text: result.stdout }], details: result, isError: false };
}

async function runCommand(loader: () => Promise<any>, args: any, cwd: string, signal?: AbortSignal, ctx?: any): Promise<any> {
  const mod = await loader();
  const execFn = mod.execute || mod.executeLoadSkill;
  if (!execFn) throw new Error("Command module missing execute function");
  return await execFn(args, cwd, signal, ctx);
}

async function skillLoaderExecute(_toolCallId: string, params: any, signal?: AbortSignal, _onUpdate?: any, ctx?: any): Promise<any> {
  const { command, args } = params;
  const loader = commands[command];
  if (!loader) return unknownCommand(command, Object.keys(commands));
  try {
    if (Object.keys(args).length === 0) {
      const meta = cm[command];
      if (meta) return buildDiscoveryOutput(command, meta);
    }
    const cwd = ctx?.session?.cwd ?? process.cwd();
    const result = await runCommand(loader, args, cwd, signal, ctx);
    if (result.code !== 0) {
      return commandFailed(command, result);
    }
    return commandOk(result);
  } catch (error: any) {
    return commandError(command, error);
  }
}

export async function createSkillLoaderTool(): Promise<ToolDefinition> {
  const skills = await getAvailableSkills();
  return {
    name: "skill_reader",
    label: "Skill Reader",
    description: "Retrieve skill .md content for LLM inspection (does not register with Pi).",
    promptSnippet: getSkillSnippet(skills),
    promptGuidelines: getSkillPromptGuidelines(skills),
    parameters: getSkillParameters(),
    execute: skillLoaderExecute
  };
}
export async function registerSkillReaderExtension(api: import("@earendil-works/pi-coding-agent").ExtensionAPI): Promise<void> {
  api.registerTool(await createSkillLoaderTool());
}

