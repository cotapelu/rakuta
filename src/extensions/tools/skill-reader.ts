import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionToolContext,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import * as fsp from "fs/promises";
import * as skillsDir from "./skill-reader/skills-dir.js";

const MD_EXTENSION_LENGTH = 3;

// ============================================================================
// 1. COMMANDS REGISTRY (Dynamic imports)
// ============================================================================

/** What a dynamically imported command module exports. */
interface SkillCommandModule {
  /** The command entry point; some modules spell it `executeLoadSkill`. */
  execute?: (args: SkillArgs, cwd: string, signal?: AbortSignal, ctx?: ExtensionToolContext) => Promise<unknown>
  executeLoadSkill?: (args: SkillArgs, cwd: string, signal?: AbortSignal, ctx?: ExtensionToolContext) => Promise<unknown>
}

/** The `args` a sub-command receives. */
type SkillArgs = Record<string, unknown>

/** One command's loader: a dynamic import of its module. */
type CommandLoader = () => Promise<SkillCommandModule>

const commands: Record<string, CommandLoader> = {
  read_skill: () => import('./skill-reader/read-skill.js'),
};

// ============================================================================
// 2. COMMAND METADATA
// ============================================================================

/** One command's discovery metadata, shown when it is called with no args. */
interface CommandMeta {
  description: string
  schema: unknown
  examples: string[]
}

const commandMeta: Record<string, CommandMeta> = {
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

async function executeCommand(
  loader: CommandLoader,
  args: SkillArgs,
  cwd: string,
  signal?: AbortSignal,
  ctx?: ExtensionToolContext,
): Promise<unknown> {
  const mod = await loader();
  const execFn = mod.execute ?? mod.executeLoadSkill;
  if (typeof execFn !== "function") throw new Error("Command module missing execute function");
  return await execFn(args, cwd, signal, ctx);
}

// Helper for discovery mode to reduce nesting depth in execute()
function buildDiscoveryOutput(command: string, meta: CommandMeta): AgentToolResult<unknown> {
  const lines: string[] = [`=== ${command} ===`, `Description: ${meta.description}`, '', 'Arguments:'];
  const schema = meta.schema as { properties?: Record<string, unknown>; required?: string[] } | undefined;
  if (schema?.properties) {
    const props = schema.properties as Record<string, { type?: unknown; description?: unknown }>;
    for (const [key, prop] of Object.entries(props)) {
      const required = schema.required?.includes(key) ?? false;
      const type = typeof prop.type === 'string' ? prop.type : 'any';
      const desc = typeof prop.description === 'string' ? prop.description : '';
      lines.push(`  ${key}${required ? '*' : ''} (${type}): ${desc}`);
    }
  }
  if (meta.examples.length > 0) lines.push('', 'Examples:', `  ${meta.examples[0]}`);
  return { content: [{ type: 'text' as const, text: lines.join('\n') }], details: { mode: 'discovery', command }, isError: false };
}

// Additional test-only commands for branch coverage
if (process.env['COVERAGE_TEST'] === 'true') {
  commands['test_no_meta'] = async () => { await Promise.resolve(); return {}; };
  commandMeta['test_no_properties'] = {
    description: 'Test command with no schema properties',
    schema: { type: 'object' },
    examples: ['example use']
  };
  commands['test_no_properties'] = async () => { await Promise.resolve(); return {}; };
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
  commands['test_branch_all'] = async () => { await Promise.resolve(); return {}; };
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
      .map(f => f.slice(0, -MD_EXTENSION_LENGTH)) // remove '.md'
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

function getSkillParameters(): Record<string, unknown> {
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

function unknownCommand(command: string, available: string[]): AgentToolResult<unknown> {
  return {
    content: [{ type: 'text', text: `Unknown command: ${command}. Available: ${available.join(', ')}` }],
    details: null,
    isError: true,
  };
}

/** What a command module returns: the SDK's tool result plus `code`/`stdout`. */
interface SkillCommandResult {
  code?: number
  stdout?: string
  stderr?: string
  [key: string]: unknown
}

function commandFailed(command: string, result: SkillCommandResult): AgentToolResult<unknown> {
  const message = result.stderr ?? result.stdout ?? `skill_reader ${command} failed`;
  return { content: [{ type: 'text', text: message }], details: result, isError: true };
}

function commandError(command: string, error: unknown): AgentToolResult<unknown> {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: 'text', text: `skill_reader ${command} error: ${message}` }],
    details: { error: message, command },
    isError: true,
  };
}

function commandOk(result: SkillCommandResult): AgentToolResult<unknown> {
  return { content: [{ type: 'text' as const, text: result.stdout ?? "" }], details: result, isError: false };
}

async function executeSkillLoader(
  command: string,
  args: Record<string, unknown>,
  ctx: ExtensionToolContext,
  signal: AbortSignal | undefined,
): Promise<AgentToolResult<unknown>> {
  const hasLoader = Object.prototype.hasOwnProperty.call(commands, command);
  if (!hasLoader) return unknownCommand(command, Object.keys(commands));
  const loader = commands[command];
  if (!loader) return unknownCommand(command, Object.keys(commands));
  if (Object.keys(args).length === 0) {
    const hasMeta = Object.prototype.hasOwnProperty.call(cm, command);
    if (hasMeta) {
      return handleDiscovery(command);
    }
    // No meta: try to execute the loader anyway to exercise the module path
    return await executeCommandWithErrorHandling(loader, command, args, ctx, signal);
  }
  return await executeCommandWithErrorHandling(loader, command, args, ctx, signal);
}

function handleDiscovery(command: string): AgentToolResult<unknown> {
  const hasMeta = Object.prototype.hasOwnProperty.call(cm, command);
  if (hasMeta) {
    const meta = cm[command];
    if (meta) return buildDiscoveryOutput(command, meta);
  }
  return unknownCommand(command, Object.keys(commands));
}

async function executeCommandWithErrorHandling(
  loader: CommandLoader,
  command: string,
  args: Record<string, unknown>,
  ctx: ExtensionToolContext,
  signal: AbortSignal | undefined,
): Promise<AgentToolResult<unknown>> {
  try {
    const sessionCwd = (ctx as { session?: { cwd?: unknown } } | undefined)?.session?.cwd;
    const cwd = typeof sessionCwd === "string" ? sessionCwd : process.cwd();
    const result = await executeCommand(loader, args, cwd, signal, ctx) as SkillCommandResult;
    if (result.code !== 0) return commandFailed(command, result);
    return commandOk(result);
  } catch (error: unknown) {
    return commandError(command, error);
  }
}

async function skillLoaderExecute(
  _toolCallId: string,
  params: unknown,
  signal: AbortSignal | undefined,
  _onUpdate: unknown,
  ctx: ExtensionToolContext,
): Promise<AgentToolResult<unknown>> {
  const { command = "", args = {} } = (params ?? {}) as { command?: string; args?: Record<string, unknown> };
  return await executeSkillLoader(command, args, ctx, signal);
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
export async function registerSkillReaderExtension(api: ExtensionAPI): Promise<void> {
  api.registerTool(await createSkillLoaderTool());
}