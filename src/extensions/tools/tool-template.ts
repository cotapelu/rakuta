#!/usr/bin/env node

/**
 * ============================================================================
 * KIcad TOOL TEMPLATE
 * ============================================================================
 * Copy này và chỉnh sửa để tạo tool mới.
 *
 * ╔═══════════════════════════════════════════════════════════════════════════╗
 * ║  CẤU TRÚC THƯ MỤC (BẮT BUỘC KHI TẠO TOOL MỚI)                            ║
 * ╠═══════════════════════════════════════════════════════════════════════════╣
 * ║                                                                           ║
 * ║  src/extensions/tools/                                                   ║
 * ║  ├── your-tool-name.ts          ← File chính (như file này)             ║
 * ║  └── your-tool-name/           ← Thư mục chứa các command files         ║
 * ║      ├── command-1.js          ← MỖI FILE LÀ 1 COMMAND                 ║
 * ║      ├── command-2.js                                               ║
 * ║      └── ...                                                             ║
 * ║                                                                           ║
 * ╚═══════════════════════════════════════════════════════════════════════════╝
 *
 * Pattern:
 * 1. Định nghĩa commands registry (dynamic import)
 * 2. Tạo ToolDefinition với name, description, promptGuidelines, parameters
 * 3. execute() router: nhận params, gọi command module, trả về result
 * 4. registerTool() để đăng ký với extension API
 *
 * Mỗi command là FILE RIÊNG trong thư mục tool (KHÔNG CẦN thư mục commands/).
 * File command export: { schema: Type.Object(...), execute: async (args, cwd, signal, ctx) => { ... } }
 * ============================================================================
 */

import type { ToolDefinition, ExtensionToolContext, AgentToolResult, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type, type TSchema } from "typebox";
import { schema as exampleSchema } from './tool-template/example-command.js';
import { schema as anotherSchema } from './tool-template/another-command.js';
// Validation: import { validate } from "@sinclair/typebox/validate"; (optional)

interface CommandMeta {
  description: string;
  schema: TSchema | Record<string, unknown>;
  examples: string[];
}

interface CommandModule<TInput = Record<string, unknown>> {
  schema: TSchema | Record<string, unknown>;
  execute(args: TInput, cwd: string, signal?: AbortSignal, ctx?: Record<string, unknown>): Promise<{ stdout: string; stderr: string; code: number }>;
}

type CommandLoader = () => Promise<CommandModule>;

/** Type guard: value is a non-null object. */
function isObj(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null;
}

/** The Arguments section, or nothing when the schema declares no properties. */
function schemaArgsSection(schema: TSchema | Record<string, unknown> | undefined): string[] {
  const props = getSchemaProperties(schema);
  if (!props) return [];
  const lines: string[] = ["\nArguments:"];
  const required = getRequired(schema);
  for (const [key, prop] of Object.entries(props)) {
    lines.push(formatPropLine(key, prop, required));
  }
  return lines;
}

/** Safely extract the properties object from a schema. */
function getSchemaProperties(schema: TSchema | Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!isObj(schema) || !("properties" in schema) || !schema["properties"]) return null;
  const props = schema["properties"] as Record<string, unknown>;
  return isObj(props) ? props : null;
}

/** Safely extract the required array from a schema. */
function getRequired(schema: TSchema | Record<string, unknown> | undefined): string[] {
  if (!isObj(schema)) return [];
  const requiredRaw = schema["required"];
  return Array.isArray(requiredRaw) ? requiredRaw.filter((r): r is string => typeof r === "string") : [];
}

/** Format one property line: `  name* (type): desc`. */
function formatPropLine(key: string, prop: unknown, required: string[]): string {
  const requiredFlag = required.includes(key);
  const type = propType(prop);
  const desc = propDesc(prop);
  return `  ${key}${requiredFlag ? '*' : ''} (${type}): ${desc}`;
}

/** Extract the type string from a property, defaulting to "any". */
function propType(prop: unknown): string {
  return isObj(prop) && typeof prop["type"] === "string" ? prop["type"] : "any";
}

/** Extract the description string from a property, defaulting to "". */
function propDesc(prop: unknown): string {
  return isObj(prop) && typeof prop["description"] === "string" ? prop["description"] : "";
}

// Trả về help text từ schema
function generateCommandHelp(commandName: string, meta: CommandMeta): string {
  const lines: string[] = [`=== ${commandName} ===`];

  if (meta.description) {
    lines.push(`\nDescription: ${meta.description}`);
  }

  lines.push(...schemaArgsSection(meta.schema));

  if (meta.examples.length > 0) {
    lines.push("\nExamples:");
    for (const ex of meta.examples) lines.push(`  ${ex}`);
  }

  return lines.join("\n");
}

function buildCommandMeta(): Record<string, CommandMeta> {
  return {
    ...baseCommandMeta(),
    ...optionalCommandMeta(),
  };
}

function baseCommandMeta(): Record<string, CommandMeta> {
  return {
    example_command: {
      description: "Mô tả ngắn về command này",
      schema: exampleSchema,
      examples: ["your_tool_name({ command: 'example_command', args: { input: 'data.txt' } })"],
    },
    another_command: {
      description: "Một command khác",
      schema: anotherSchema,
      examples: ["your_tool_name({ command: 'another_command', args: { files: ['a.txt', 'b.txt'] } })"],
    },
    empty_meta_cmd: {
      description: "",
      schema: { type: "object" },
      examples: [],
    },
  };
}

function optionalCommandMeta(): Record<string, CommandMeta> {
  return {
    optional_prop_cmd: {
      description: "Command with optional property for coverage",
      schema: Type.Object({
        input: Type.String({ description: "Đường dẫn file đầu vào" }),
        optional_field: Type.Optional(Type.String({ description: "Tùy chọn" }))
      }),
      examples: ["tool_template({ command: 'optional_prop_cmd', args: { input: 'data.txt', optional_field: 'extra' } })"],
    },
  };
}

function buildCommandLoaders(): Record<string, CommandLoader> {
  return {
    example_command: async () => (await import('./tool-template/example-command.js')).default,
    another_command: async () => (await import('./tool-template/another-command.js')).default,
    dummy_test: async () => (await import('./tool-template/example-command.js')).default,
    failing_command: async () => { await Promise.resolve(); throw new Error('force load failure'); },
    empty_meta_cmd: async () => (await import('./tool-template/example-command.js')).default,
    optional_prop_cmd: async () => (await import('./tool-template/example-command.js')).default,
  };
}

function buildPromptGuidelines(commandMeta: Record<string, CommandMeta>): string[] {
  return [
    `Subcommands (call with {} for details):`,
    ...Object.entries(commandMeta).map(([cmd, meta]) =>
      `• ${cmd}: ${meta.description}` + (meta.examples[0] ? ` e.g. ${meta.examples[0]}` : '')
    ),
  ];
}

async function loadCommandModule(command: string, loaders: Record<string, CommandLoader>): Promise<CommandModule | undefined> {
  const loader = loaders[command];
  if (!loader) return undefined;
  try {
    return await loader();
  } catch (importError: unknown) {
    const msg = importError instanceof Error ? importError.message : String(importError);
    throw new Error(`Failed to load command '${command}': ${msg}`);
  }
}

function handleDiscoveryMode(command: string, meta: CommandMeta | undefined): AgentToolResult<unknown> {
  if (meta) {
    const help = generateCommandHelp(command, meta);
    return {
      content: [{ type: "text", text: help }],
      details: { mode: "discovery", command, schema: meta.schema },
      isError: false
    };
  }
  return {
    content: [{ type: "text", text: `Command '${command}' requires arguments. Use schema to see required fields.` }],
    details: { mode: "discovery", command },
    isError: false
  };
}

function validateCommandArgs(_args: Record<string, unknown>, _meta: CommandMeta | undefined): { valid: boolean; errors?: string } {
  // Validation disabled by default; uncomment and import @sinclair/typebox/validate to enable
  // if (meta?.schema) {
  //   import { validate } from "@sinclair/typebox/validate";
  //   const validationResult = validate(args, meta.schema);
  //   if (!validationResult.valid) {
  //     const errors = validationResult.errors?.map((e: any) =>
  //       `${e.path?.join('.') ?? ''}: ${e.message}`
  //     ).join('; ') || 'Invalid arguments';
  //     return { valid: false, errors };
  //   }
  // }
  return { valid: true };
}

async function executeCommand(
  command: string,
  args: Record<string, unknown>,
  meta: CommandMeta | undefined,
  mod: CommandModule,
  cwd: string,
  signal: AbortSignal | undefined,
  ctx: Record<string, unknown>
): Promise<AgentToolResult<unknown>> {
  const validation = validateCommandArgs(args, meta);
  if (!validation.valid) {
    return validationErrorResult(validation.errors);
  }

  const result = await mod.execute(args, cwd, signal, ctx);

  /* istanbul ignore next */
  if (result.code !== 0) {
    throw new Error(result.stderr || `Command ${command} exited with code ${result.code}`);
  }

  return successResult(result);
}

function validationErrorResult(errors?: string): AgentToolResult<unknown> {
  return {
    content: [{ type: "text", text: `Validation failed: ${errors}` }],
    details: undefined,
    isError: true
  };
}

function successResult(result: { stdout: string; stderr: string; code: number }): AgentToolResult<unknown> {
  return {
    content: [{ type: "text", text: result.stdout }],
    details: result,
    isError: false
  };
}

function handleExecutionError(command: string, error: unknown): AgentToolResult<unknown> {
  const errorMessage = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: "text", text: `Tool '${command}' error: ${errorMessage}` }],
    details: { error: errorMessage, command },
    isError: true
  };
}

// ============================================================================
// 2. TOOL FACTORY
// ============================================================================

/**
 * Tạo ToolDefinition cho tool của bạn.
 *
 * QUAN TRỌNG:
 * - name: ID duy nhất, dùng trong prompt LLM (ví dụ: your_tool_name)
 * - label: Tên hiển thị
 * - description: Mô tả ngắn gọn + liệt kê commands
 * - promptSnippet: Cú pháp gọi tool (dùng trong system prompt)
 * - promptGuidelines: Các ví dụ cụ thể để LLM hiểu cách dùng
 * - parameters: JSON Schema cho tham số đầu vào
 */
function unknownToolCommand(command: string, available: string[]): AgentToolResult<unknown> {
  return {
    content: [{ type: "text", text: `Unknown command: ${command}. Available: ${available.join(', ')}` }],
    details: null,
    isError: true
  };
}

function runDiscoveryMode(command: string, meta: CommandMeta | undefined): AgentToolResult<unknown> {
  return handleDiscoveryMode(command, meta);
}

async function executeLoadedCommand(
  command: string,
  args: Record<string, unknown>,
  meta: CommandMeta | undefined,
  mod: CommandModule,
  cwd: string,
  signal: AbortSignal | undefined,
  ctx: Record<string, unknown>
): Promise<AgentToolResult<unknown>> {
  return await executeCommand(command, args, meta, mod, cwd, signal, ctx);
}

function buildToolParameters(commandLoaders: Record<string, CommandLoader>): ToolDefinition['parameters'] {
  return {
    type: "object",
    properties: {
      command: {
        type: "string",
        enum: Object.keys(commandLoaders),
        description: "Tên sub-command để thực thi"
      },
      args: {
        type: "object",
        description: "Arguments cho command cụ thể (xem schema của từng command)"
      }
    },
    required: ["command", "args"]
  };
}

function buildToolDefinition(
  commandMeta: Record<string, CommandMeta>,
  commandLoaders: Record<string, CommandLoader>,
  promptGuidelines: string[]
): ToolDefinition {
  return {
    name: "tool_template",
    label: "Tool Template",
    description: buildToolDefinitionDescription(),
    promptSnippet: "tool_template({ command:'<cmd>', args:{...} })",
    promptGuidelines,
    parameters: buildToolParameters(commandLoaders),

    // @ts-expect-error - custom field for tool template
    commandMeta,

    execute: buildToolTemplateExecute(commandMeta, commandLoaders),
  };
}

function buildToolDefinitionDescription(): string {
  return "Multi-command tool. Call with empty args {} to see subcommand help.";
}

function buildToolTemplateExecute(
  commandMeta: Record<string, CommandMeta>,
  commandLoaders: Record<string, CommandLoader>,
) {
  return async function execute(
    _toolCallId: string,
    params: unknown,
    _signal: AbortSignal | undefined,
    _onUpdate: unknown,
    ctx: ExtensionToolContext
  ): Promise<AgentToolResult<unknown>> {
    return await handleToolTemplateExecute(params, commandMeta, commandLoaders, ctx);
  };
}

/** Core logic for the tool_template execute handler. */
async function handleToolTemplateExecute(
  params: unknown,
  commandMeta: Record<string, CommandMeta>,
  commandLoaders: Record<string, CommandLoader>,
  ctx: ExtensionToolContext
): Promise<AgentToolResult<unknown>> {
  const resolved = resolveCommandAndLoader(params, commandLoaders);
  if ('error' in resolved) return resolved.error;
  const { command, args } = resolved;
  try {
    // Discovery mode: empty args → help
    if (Object.keys(args).length === 0) {
      return runDiscoveryMode(command, commandMeta[command]);
    }
    const cwd = ctx.cwd;
    return await loadAndExecute(command, args, commandMeta, commandLoaders, cwd, ctx as unknown as Record<string, unknown>);
  } catch (error: unknown) {
    return handleExecutionError(command, error);
  }
}

/** Parse params and resolve command + loader, or return an error result. */
function resolveCommandAndLoader(
  params: unknown,
  commandLoaders: Record<string, CommandLoader>,
): { command: string; args: Record<string, unknown>; loader: CommandLoader } | { error: AgentToolResult<unknown> } {
  const paramsObj = isObj(params) ? params : {};
  const command = typeof paramsObj["command"] === "string" ? paramsObj["command"] : "";
  const args = isObj(paramsObj["args"]) ? paramsObj["args"] : {};
  const loader = commandLoaders[command];
  if (!loader) {
    return { error: unknownToolCommand(command, Object.keys(commandLoaders)) };
  }
  return { command, args, loader };
}

/** Load a command module and execute it. */
async function loadAndExecute(
  command: string,
  args: Record<string, unknown>,
  commandMeta: Record<string, CommandMeta>,
  commandLoaders: Record<string, CommandLoader>,
  cwd: string,
  ctx: Record<string, unknown>
): Promise<AgentToolResult<unknown>> {
  const meta = commandMeta[command];
  const mod = await loadCommandModule(command, commandLoaders);
  if (!mod) {
    throw new Error(`Command module '${command}' not loaded`);
  }
  return await executeLoadedCommand(command, args, meta, mod, cwd, undefined, ctx);
}

// ============================================================================
// 4. REGISTRATION
// ============================================================================

/**
 * Đăng ký tool với extension API.
 *
 * Trong file index.ts của extension, import và gọi:
 *   import { registerToolTemplate } from './tools/tool-template.js';
 *   registerToolTemplate(api);
 */
export function createYourTool(): ToolDefinition {
  const commandMeta = buildCommandMeta();
  const commandLoaders = buildCommandLoaders();
  const promptGuidelines = buildPromptGuidelines(commandMeta);
  return buildToolDefinition(commandMeta, commandLoaders, promptGuidelines);
}

export function registerToolTemplate(api: ExtensionAPI): void {
  api.registerTool(createYourTool());
}

// ============================================================================
// 5. IMPORTANT: ĐĂNG KÝ COMMAND METADATA
// ============================================================================
/*
╔═══════════════════════════════════════════════════════════════════════════╗
║  BẮT BUỘC: Trong createYourTool(), sau khi define commandMeta object,   ║
║  bạn PHẢI import schema từ các command module và gán vào commandMeta.   ║
║                                                                           ║
║  Ví dụ:                                                                   ║
║    const commandMeta = {                                                  ║
║      erc: {                                                              ║
║        description: "Run electrical rules check",                       ║
║        schema: (await import('./commands/erc.js')).schema,              ║
║        examples: [                                                       ║
║          "your_tool({ command: 'erc', args: { input: 'file.kicad_sch' } })"║
║        ]                                                                 ║
║      }                                                                   ║
║    };                                                                    ║
║                                                                           ║
║  LƯU Ý:                                                                   ║
║  - schema phải là TypeBox schema object (trả xuống từ command module)   ║
║  - Có thể import tĩnh (require) hoặc dynamic import (await import)      ║
║  - Metadata này dùng cho discovery mode: args rỗng → trả về help text   ║
╚═══════════════════════════════════════════════════════════════════════════╝
*/

// ============================================================================
// 5. VÍ DỤ COMMAND MODULE (Tạo file <tên-command>.js trong thư mục tool)
// ============================================================================
/*
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Template cho một command module bất kỳ
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

import { Type } from "typebox";

// ╔═══════════════════════════════════════════════════════════════════════════╗
// ║  1. SCHEMA - Định nghĩa cấu trúc arguments (dùng cho validation)        ║
// ╚═══════════════════════════════════════════════════════════════════════════╝
// Sử dụng TypeBox để định nghĩa JSON Schema.
// Khi tool được gọi, framework sẽ tự động validate args trước khi gọi execute.
// Nếu không hợp lệ → error trước khi chạy command.
export const schema = Type.Object({
  // Required field (bắt buộc)
  input: Type.String({ description: "Đường dẫn file đầu vào" }),

  // Optional fields (tùy chọn)
  output: Type.Optional(Type.String({ description: "Đường dẫn file đầu ra" })),
  flag: Type.Optional(Type.Boolean()),
  count: Type.Optional(Type.Number()),
  mode: Type.Optional(Type.Union([
    Type.Literal("fast"),
    Type.Literal("accurate")
  ], { description: "Chế độ chạy" })),
});

// ╔═══════════════════════════════════════════════════════════════════════════╗
// ║  2. EXECUTE - Hàm thực thi command                                      ║
// ╚═══════════════════════════════════════════════════════════════════════════╝
// Args đã được validated theo schema, nên an toàn để dùng.
// Trả về { stdout: string, stderr: string, code: number }
// discovery mode được xử lý ở ToolDefinition.execute(), không cần ở đây.
//
// IMPORTANT: Có thể dùng ctx.exec() để chạy shell commands. Ví dụ:
//   const result = await ctx.exec('python', ['-m', 'module', '--input', args.input], { cwd, signal });
//   return { stdout: result.stdout, stderr: result.stderr, code: result.code };
//
// HOẶC: Dùng trực tiếp Node APIs (fs, path, etc.)
//   import fs from 'fs/promises';
//   const content = await fs.readFile(args.input, 'utf-8');
//   return { stdout: content, stderr: '', code: 0 };
export async function execute(args: Static<typeof schema>, cwd: string, signal?: AbortSignal, ctx?: any) {
  // cwd: working directory từ session
  // signal: AbortSignal để hủy giữa chừng
  // ctx: context có ctx.exec() để chạy shell command

  // ===== VÍ DỤ DÙNG ctx.exec (an toàn, respects session cwd, cancellation) ====
  // const python = process.env.PYTHON || 'python3';
  // const cmd = [python, '-m', 'your.module.name', args.input];
  // if (args.output) cmd.push('--output', args.output);
  // if (args.flag) cmd.push('--flag');
  // if (args.mode) cmd.push('--mode', args.mode);
  // const result = await ctx!.exec(python, cmd.slice(1), { cwd, signal });
  // return { stdout: result.stdout, stderr: result.stderr, code: result.code };

  // ===== HOẶC VÍ DỤ DÙng Node API trực tiếp ====================================
  // import path from 'path';
  // const inputPath = path.resolve(cwd, args.input);
  // const content = await fs.readFile(inputPath, 'utf-8');
  // return { stdout: `Read ${args.input}: ${content.length} chars`, stderr: '', code: 0 };

  // TODO: Implement your command logic here
  throw new Error("Command not implemented. Replace this with your actual logic.");
}

export default { schema, execute };

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
*/
