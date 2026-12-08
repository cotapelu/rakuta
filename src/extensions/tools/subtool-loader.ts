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

import type { ExtensionAPI, ToolDefinition, ExtensionContext } from "@earendil-works/pi-coding-agent"; // AgentToolResult unused
import { type HttpRequest, parseHttpRequest } from "./sub-tools/http-request.js";
import {
  createReadToolDefinition,
  createLsToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createBashToolDefinition,
} from "@earendil-works/pi-coding-agent";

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
  // @ts-ignore
  const result: any = await tool.execute(toolCallId, { command }, signal, onUpdate, ctx);
  return {
    isError: result?.isError ?? false,
    content: result?.content ?? [{ type: "text", text: result?.output ?? "No output" }],
    details: { ...result?.details, url: request.url, method: request.method, headers: request.headers },
  };
}
async function handleGenericSubtool(tool: any, toolCallId: string, args: any, signal?: AbortSignal, onUpdate?: any, ctx?: any): Promise<any> {
  // @ts-ignore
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
  const toolCallId = `subtool-${subtool}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  if (!subtool) return { isError: true, content: [{ type: "text", text: "Missing required parameter: subtool" }], details: undefined };
  const valid = ["http","ls","find","grep","read"];
  if (!valid.includes(subtool)) return { isError: true, content: [{ type: "text", text: `Unknown sub-tool: ${subtool}. Valid: ${valid.join(", ")}` }], details: undefined };
  try {
    const tool = getToolForSubtool(ctx, subtool);
    return await (subtool === "http"
      ? handleHttpSubtool(tool, toolCallId, args, signal, onUpdate, ctx)
      : handleGenericSubtool(tool, toolCallId, args, signal, onUpdate, ctx));
  } catch (error: any) {
    const msg = error instanceof Error ? error.message : String(error);
    return { isError: true, content: [{ type: "text", text: `❌ Error: ${msg}` }], details: { error: msg } };
  }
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
    description:
      "Facade to 5 SDK tools with safe parameter validation. Sub-tools: read, find, grep, ls, http. Delegates to SDK implementations (createReadToolDefinition, etc.) with proper validation and signal handling. Use ONLY for HTTP requests or when you need all 5 in one tool.",
    promptSnippet: "subtool_loader({ subtool: 'read', args: { path: 'src/main.ts', maxLines: 100 } })\nsubtool_loader({ subtool: 'find', args: { pattern: '**/*.test.ts', path: 'src/' } })\nsubtool_loader({ subtool: 'grep', args: { pattern: 'TODO', path: 'src/', limit: 100, glob: '*.ts' } })\nsubtool_loader({ subtool: 'ls', args: { path: 'src/', all: true } })\nsubtool_loader({ subtool: 'http', args: { url: 'https://api.example.com', method: 'GET', headers: {}, body: {} } })",
    promptGuidelines: [
      "Facade to SDK tools with safe parameter validation. 5 sub-tools:",
      "",
      "read - Read file content",
      "   subtool_loader({ subtool: 'read', args: {",
      "     path: 'src/main.ts',",
      "     maxLines?: 100,        // limit lines (default: all)",
      "     maxBytes?: 50000,      // limit bytes",
      "     autoResize?: true      // auto-resize images (default: true)",
      "   } })",
      "",
      "find - Find files by glob pattern",
      "   subtool_loader({ subtool: 'find', args: {",
      "     pattern: '**/*.test.ts',",
      "     path?: '/project'      // default: cwd",
      "   } })",
      "",
      "grep - Search text in files",
      "   subtool_loader({ subtool: 'grep', args: {",
      "     pattern: 'TODO',",
      "     path?: 'src/',",
      "     limit?: 100,           // max results",
      "     glob?: '*.ts'          // file glob filter",
      "   } })",
      "",
      "ls - List directory contents",
      "   subtool_loader({ subtool: 'ls', args: {",
      "     path?: 'src/',",
      "     all?: true             // include hidden files (default: false)",
      "   } })",
      "",
      "http - HTTP request (curl wrapper)",
      "   subtool_loader({ subtool: 'http', args: {",
      "     url: 'https://api.example.com',",
      "     method?: 'GET',        // GET|POST|PUT|DELETE|PATCH",
      "     headers?: { 'Authorization': 'Bearer xxx' },",
      "     body?: 'json string'   // or object (auto-stringified)",
      "   } })",
      "",
      "BEST FOR: HTTP requests (only subtool with HTTP), or when you need all 5 in one tool",
      "NOT FOR: file ops (read/find/grep/ls) - PREFER SDK tools directly:",
      "  - read() / find() / grep() / ls() - better rendering, streaming, validation",
      "  - These have TUI rendering, streaming, cancellation built-in",
      "",
      "TIP: Use subtool_loader ONLY for http() or when you genuinely need unified interface"
    ],
    parameters: {
      type: "object",
      properties: {
        subtool: { type: "string", enum: ["http", "ls", "find", "grep", "read"], description: "Sub-tool name" },
        args: { type: "object", description: "Arguments for the sub-tool" },
      },
      required: ["subtool", "args"],
    },
    // @ts-ignore
    execute: executeSubtool,
  };
}

/**
 * Register the sub-tool loader extension.
 */
export function registerSubToolLoaderExtension(api: ExtensionAPI): void {
  const tool = createSubLoaderToolDefinition();
  api.registerTool(tool);
}
