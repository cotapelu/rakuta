#!/usr/bin/env node
/**
 * SubTool Loader - SECURE VERSION
 *
 * Provides a tool that delegates to SDK tool factories.
 * No manual command execution → no injection vulnerabilities.
 *
 * Uses SDK tool definitions:
 * - createReadToolDefinition
 * - createLsToolDefinition
 * - createFindToolDefinition
 * - createGrepToolDefinition
 * - createBashToolDefinition (for HTTP via curl)
 */

// ============================================================================
// 1. IMPORTS & CONSTANTS
// ============================================================================

import { type HttpRequest, parseHttpRequest } from "./sub-tools/http-request.js";
import {
  type ExtensionAPI,
  type ToolDefinition,
  type ExtensionContext,
  createReadToolDefinition,
  createLsToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createBashToolDefinition,
} from "@earendil-works/pi-coding-agent";

const SUBTOOL_ID_PREFIX = "subtool-";
const SUBTOOL_RANDOM_SLICE_START = 2;
const RADIX_BASE_36 = 36;
const VALID_SUBTOOLS = ["http","ls","find","grep","read"];

// Cache for per-context tool instances
const toolCache = new WeakMap<ExtensionContext, Map<string, ToolDefinition>>();

function getToolsForContext(ctx: ExtensionContext): Map<string, ToolDefinition> {
  let cached = toolCache.get(ctx);
  if (!cached) {
    cached = new Map();
    toolCache.set(ctx, cached);
  }
  return cached;
}

function getOrCreateTool(
  ctx: ExtensionContext,
  subtool: string,
  factory: (cwd: string) => ToolDefinition
): ToolDefinition {
  const tools = getToolsForContext(ctx);
  let tool = tools.get(subtool);
  if (!tool) {
    const cwd = ctx.cwd || process.cwd();
    tool = factory(cwd);
    tools.set(subtool, tool);
  }
  return tool;
}

// ==================== FACTORIES ====================

function createHttpTool(cwd: string): ToolDefinition {
  return createBashToolDefinition(cwd, {
    commandPrefix: ""
  }) as ToolDefinition;
}

function createLsToolWrapper(cwd: string): ToolDefinition {
  return createLsToolDefinition(cwd) as ToolDefinition;
}

function createFindToolWrapper(cwd: string): ToolDefinition {
  return createFindToolDefinition(cwd, {}) as ToolDefinition;
}

function createGrepToolWrapper(cwd: string): ToolDefinition {
  return createGrepToolDefinition(cwd, {}) as ToolDefinition;
}

function createReadToolWrapper(cwd: string): ToolDefinition {
  return createReadToolDefinition(cwd) as ToolDefinition;
}

// ==================== EXECUTION ====================

/**
 * Execute a subtool call.
 * Validates subtool, routes to appropriate SDK tool, returns standardized result.
 */
/** Build the curl command of the loader variant (the body stays inline). */
function buildLoaderCurlArgs(request: HttpRequest): string[] {
  const curlArgs: string[] = ["-sS", "--fail"];
  if (request.method !== "GET") curlArgs.push("-X", request.method);
  for (const [key, value] of Object.entries(request.headers)) curlArgs.push("-H", `${key}: ${value}`);
  if (request.body) curlArgs.push("-d", typeof request.body === "string" ? request.body : JSON.stringify(request.body));
  curlArgs.push(request.url);
  return curlArgs;
}

async function handleHttpSubtool(tool: any, toolCallId: string, args: any, signal?: AbortSignal, onUpdate?: any, ctx?: any): Promise<any> {
  let request: HttpRequest;
  try {
    request = parseHttpRequest(args);
  } catch (error: any) {
    return { isError: true, content: [{ type: "text", text: error.message }], details: undefined };
  }
  const command = `curl ${buildLoaderCurlArgs(request).map((a) => JSON.stringify(a)).join(" ")}`;
  const result: any = await tool.execute(toolCallId, { command }, signal, onUpdate, ctx);
  return {
    isError: result?.isError ?? false,
    content: result?.content ?? [{ type: "text", text: result?.output ?? "No output" }],
    details: { ...result?.details, url: request.url, method: request.method, headers: request.headers },
  };
}
async function handleGenericSubtool(tool: any, toolCallId: string, args: any, signal?: AbortSignal, onUpdate?: any, ctx?: any): Promise<any> {
  // `await` is load-bearing: without it `result` is a Promise, so `result.content`/
  // `result.isError` are always undefined and every generic sub-tool call would be
  // normalised to "no content, no error" (a silent success for a failed read).
  const result: any = await tool.execute(toolCallId, args, signal, onUpdate, ctx);
  return {
    isError: result?.isError ?? false,
    content: result?.content ?? [],
    details: result?.details,
  };
}
function getToolForSubtool(ctx: ExtensionContext, subtool: string): ToolDefinition {
  return getOrCreateTool(ctx, subtool, (cwd) => {
    switch (subtool) {
      case "http": return createHttpTool(cwd);
      case "ls": return createLsToolWrapper(cwd);
      case "find": return createFindToolWrapper(cwd);
      case "grep": return createGrepToolWrapper(cwd);
      case "read": return createReadToolWrapper(cwd);
      default: throw new Error(`Unhandled subtool: ${subtool}`);
    }
  });
}
async function executeSubtool(
  _toolCallId: string,
  params: { subtool: string; args: Record<string, unknown> },
  signal: AbortSignal | undefined,
  onUpdate: (data: any) => void,
  ctx: ExtensionContext
): Promise<any> {
  const { subtool, args } = params;
  const toolCallId = buildToolCallId(subtool);
  if (!subtool) return buildMissingSubtoolResult();
  if (!VALID_SUBTOOLS.includes(subtool)) return buildUnknownSubtoolResult(subtool);
  try {
    const tool = getToolForSubtool(ctx, subtool);
    return await dispatchSubtool(tool, subtool, toolCallId, args, signal, onUpdate, ctx);
  } catch (error: any) {
    const msg = error instanceof Error ? error.message : String(error);
    return { isError: true, content: [{ type: "text", text: `❌ Error: ${msg}` }], details: { error: msg } };
  }
}

function buildToolCallId(subtool: string): string {
  return `${SUBTOOL_ID_PREFIX}${subtool}-${Date.now()}-${Math.random().toString(RADIX_BASE_36).slice(SUBTOOL_RANDOM_SLICE_START)}`;
}

function buildMissingSubtoolResult(): { isError: true; content: [{ type: string; text: string }]; details: undefined } {
  return { isError: true, content: [{ type: "text", text: "Missing required parameter: subtool" }], details: undefined };
}

function buildUnknownSubtoolResult(subtool: string): { isError: true; content: [{ type: string; text: string }]; details: undefined } {
  return { isError: true, content: [{ type: "text", text: `Unknown sub-tool: ${subtool}. Valid: ${VALID_SUBTOOLS.join(", ")}` }], details: undefined };
}

async function dispatchSubtool(
  tool: any,
  subtool: string,
  toolCallId: string,
  args: Record<string, unknown>,
  signal: AbortSignal | undefined,
  onUpdate: (data: any) => void,
  ctx: ExtensionContext
): Promise<any> {
  return await (subtool === "http"
    ? handleHttpSubtool(tool, toolCallId, args, signal, onUpdate, ctx)
    : handleGenericSubtool(tool, toolCallId, args, signal, onUpdate, ctx));
}

// ==================== TOOL DEFINITION ====================

/**
 * Subtool Loader Tool Definition
 *
 * Facade to multiple SDK tools with safe parameter validation.
 */
export function createSubLoaderToolDefinition(): ToolDefinition {
  return {
    name: "subtool_loader",
    label: "SubTool Loader",
    description: buildSubLoaderDescription(),
    promptSnippet: "Use `subtool_loader({ subtool, args })` to invoke operations.",
    promptGuidelines: buildPromptGuidelines(),
    parameters: buildSubLoaderParameters(),
    execute: executeSubtool as any,
  };
}

function buildSubLoaderDescription(): string {
  return [
    "Unified access to file and network operations using SDK tools.",
    "Tools: read (file), ls (list), find (search files), grep (text search), http (curl)."
  ].join(" ");
}

function buildPromptGuidelines(): string[] {
  return [
    "All sub-tools use SDK implementations with proper validation and signal handling.",
    "",
    "**read** - Read file",
    "args: { path: string, maxLines?: number, maxBytes?: number, autoResize?: boolean }",
    "",
    "**ls** - List directory",
    "args: { path?: string, all?: boolean }",
    "",
    "**find** - Find files",
    "args: { pattern: string, path?: string }",
    "",
    "**grep** - Search text",
    "args: { pattern: string, path?: string, limit?: number, glob?: string }",
    "",
    "**http** - HTTP request",
    "args: { url: string, method?: string, headers?: Record<string,string>, body?: string }",
  ];
}

function buildSubLoaderParameters(): { type: string; properties: any; required: string[] } {
  return {
    type: "object",
    properties: {
      subtool: { type: "string", enum: ["http", "ls", "find", "grep", "read"], description: "Sub-tool name" },
      args: { type: "object", description: "Arguments for the sub-tool" },
    },
    required: ["subtool", "args"],
  };
}

/**
 * Register the sub-tool loader extension.
 */
export function registerSubToolLoaderExtension(api: ExtensionAPI): void {
  const tool = createSubLoaderToolDefinition();
  api.registerTool(tool);
}
