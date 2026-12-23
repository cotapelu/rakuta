#!/usr/bin/env node
// eslint-disable max-lines

import type { ExtensionAPI, ExtensionContext, Theme, ToolDefinition, AgentToolResult } from "@earendil-works/pi-coding-agent";
import { matchesKey, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

// Simple async mutex to prevent race conditions
class Mutex {
  private locked = false;
  private queue: (() => void)[] = [];
  async lock(): Promise<() => void> {
    if (!this.locked) { this.locked = true; return () => this.unlock(); }
    return await new Promise(resolve => { this.queue.push(() => resolve(() => this.unlock())); });
  }
  private unlock() {
    if (this.queue.length > 0) { const next = this.queue.shift(); if (next) next(); } else { this.locked = false; }
  }
}

const stateMutex = new Mutex();

const MEMORY_TEXT_PREVIEW_LENGTH = 80;
const MEMORY_TEXT_CALL_PREVIEW_LENGTH = 30;

const DEFAULT_MAX_SHOW = 50;
const MEM_TEXT_PREVIEW_MAX = 60;

/** The tool's declared `details`: the list plus the bookkeeping the renderer reads. */
interface MemoryDetails {
  action: string;
  memories: Memory[];
  nextId: number;
  error?: string;
  targetId?: number;
}

/** Arguments as the model sends them, before validation. */
interface MemoryParams {
  action?: unknown;
  text?: unknown;
  tags?: unknown;
  id?: unknown;
  query?: unknown;
}

export interface Memory {
  id: number;
  text: string;
  tags?: string[];
  created: number;
}

// --- State Encapsulation ---

class MemoryState {
  memories: Memory[] = [];
  nextId = 1;
}

// --- Error Builder ---

/** One memory result envelope. */
type MemoryResult = AgentToolResult<MemoryDetails>;

/** Read an unvalidated parameter as a string. */
function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Read an unvalidated parameter as a number. */
function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Read an unvalidated parameter as a string array. */
function asStringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : undefined;
}

function buildError(state: MemoryState, action: string, error: string, extra: Partial<MemoryDetails> = {}): MemoryResult {
  return {
    content: [{ type: "text" as const, text: `Error: ${error}` }],
    details: { action, memories: [...state.memories], nextId: state.nextId, error, ...extra },
    isError: true
  };
}

// --- Action Handlers (≤20 lines each) ---

function executeAdd(state: MemoryState, api: ExtensionAPI, params: MemoryParams): MemoryResult {
  const text = asString(params.text);
  if (!text) return buildError(state, "add", "text required");
  const mem: Memory = { id: state.nextId++, text, tags: asStringArray(params.tags) ?? [], created: Date.now() };
  state.memories.push(mem);
  api.appendEntry("memory", mem);
  return { content: [{ type: "text", text: `Stored memory #${mem.id}` }], details: { action: "add", memories: [...state.memories], nextId: state.nextId }, isError: false };
}

function executeList(state: MemoryState): MemoryResult {
  const details = { action: "list", memories: [...state.memories], nextId: state.nextId };
  if (state.memories.length === 0) return { content: [{ type: "text", text: "No memories stored." }], details, isError: false };
  const lines = state.memories.map(m => `#${m.id}: ${m.text.length > MEMORY_TEXT_PREVIEW_LENGTH ? m.text.substring(0, MEMORY_TEXT_PREVIEW_LENGTH) + "..." : m.text}${m.tags?.length ? ` [${m.tags.join(", ")}]` : ""}`);
  return { content: [{ type: "text", text: lines.join("\n") }], details, isError: false };
}

function executeGet(state: MemoryState, _api: ExtensionAPI, params: MemoryParams): MemoryResult {
  const id = asNumber(params.id);
  if (id === undefined) return buildError(state, "get", "id required");
  const mem = state.memories.find(m => m.id === id);
  if (!mem) return { content: [{ type: "text", text: `Memory #${id} not found` }], details: { action: "get", memories: [...state.memories], nextId: state.nextId, targetId: id, error: `#${id} not found` }, isError: false };
  return { content: [{ type: "text", text: mem.text }], details: { action: "get", memories: [...state.memories], nextId: state.nextId, targetId: id }, isError: false };
}

function executeDelete(state: MemoryState, api: ExtensionAPI, params: MemoryParams): MemoryResult {
  const id = asNumber(params.id);
  if (id === undefined) return buildError(state, "delete", "id required");
  const index = state.memories.findIndex(m => m.id === id);
  if (index === -1) return { content: [{ type: "text", text: `Memory #${id} not found` }], details: { action: "delete", memories: [...state.memories], nextId: state.nextId, targetId: id, error: `#${id} not found` }, isError: false };
  const deleted = state.memories.splice(index, 1)[0];
  api.appendEntry("memory", { ...deleted, _deleted: true });
  return { content: [{ type: "text", text: `Deleted memory #${id}` }], details: { action: "delete", memories: [...state.memories], nextId: state.nextId, targetId: id }, isError: false };
}

function executeClear(state: MemoryState, api: ExtensionAPI): MemoryResult {
  const count = state.memories.length;
  for (const mem of state.memories) api.appendEntry("memory", { ...mem, _deleted: true });
  state.memories = [];
  state.nextId = 1;
  return { content: [{ type: "text", text: `Cleared ${count} memories` }], details: { action: "clear", memories: [], nextId: state.nextId }, isError: false };
}

function executeSearch(state: MemoryState, params: MemoryParams): MemoryResult {
  const query = asString(params.query);
  if (!query) return buildError(state, "search", "query required");
  const q = query.toLowerCase();
  const results = state.memories.filter(m => m.text.toLowerCase().includes(q) || (m.tags?.some(t => t.toLowerCase().includes(q))));
  const lines = results.map(m => `#${m.id}: ${m.text}${m.tags?.length ? ` [${m.tags.join(", ")}]` : ""}`);
  const summary = `Found ${results.length} of ${state.memories.length} memories:\n` + lines.join("\n");
  return { content: [{ type: "text", text: summary }], details: { action: "search", memories: results, nextId: state.nextId }, isError: false };
}

// --- State Restoration ---

const reconstructState = async (state: MemoryState, _api: ExtensionAPI, ctx: ExtensionContext) => {
  const release = await stateMutex.lock();
  try {
    state.memories = [];
    state.nextId = 1;
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type !== "message" || entry.message.role !== "toolResult" || entry.message.toolName !== "memory") continue;
      const details = entry.message.details as { memories?: Memory[]; nextId?: number } | undefined;
      if (!details || !Array.isArray(details.memories)) continue;
      state.memories = details.memories;
      state.nextId = details.nextId ?? state.nextId;
    }
  } finally {
    release();
  }
};

// --- TUI Component: Memory List ---

export class MemoryListComponent {
  private memories: Memory[];
  private theme: Theme;
  private onClose: () => void;
  private cachedWidth?: number;
  private cachedLines?: string[];

  constructor(memories: Memory[], theme: Theme, onClose: () => void) {
    this.memories = memories;
    this.theme = theme;
    this.onClose = onClose;
  }

  handleInput(data: string): void {
    if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) {
      this.onClose();
    }
  }

  render(width: number): string[] {
    if (this.cachedWidth && this.cachedWidth === width && this.cachedLines) {
      return this.cachedLines;
    }
    this.cachedLines = buildMemoryLines(this.memories, this.theme);
    this.cachedWidth = width;
    return this.cachedLines;
  }

  invalidate(): void {
    delete this.cachedWidth;
    delete this.cachedLines;
  }
}

function buildMemoryLines(memories: Memory[], theme: Theme, maxShow = DEFAULT_MAX_SHOW): string[] {
  const th = theme;
  const lines: string[] = [];
  lines.push("");
  lines.push(th.fg("accent", " Memories "));
  lines.push("");
  if (memories.length === 0) {
    lines.push(`  ${th.fg("dim", "No memories stored.")}`);
  } else {
    lines.push(`  ${th.fg("muted", `${memories.length} memories`)}`);
    lines.push("");
    lines.push(...renderMemoryList(memories, theme, maxShow));
  }
  lines.push("");
  lines.push(`  ${th.fg("dim", "Escape=Close")}`);
  lines.push("");
  return lines;
}

function renderMemoryList(memories: Memory[], theme: Theme, maxShow: number): string[] {
  const th = theme;
  const toShow = memories.slice(0, maxShow);
  const lines: string[] = [];
  for (const mem of toShow) {
    const id = th.fg("accent", `#${mem.id}`);
    const preview = mem.text.length > MEM_TEXT_PREVIEW_MAX ? mem.text.substring(0, MEM_TEXT_PREVIEW_MAX) + "..." : mem.text;
    const text = th.fg("text", preview);
    const tags = mem.tags && mem.tags.length > 0 ? th.fg("dim", ` [${mem.tags.join(", ")}]`) : "";
    lines.push(`  ${id} ${text}${tags}`);
  }
  if (memories.length > maxShow) {
    lines.push(`  ${th.fg("dim", `...and ${memories.length - maxShow} more.`)}`);
  }
  return lines;
}

// --- Render Helpers (module-level) ---

function renderPartial(theme: Theme): Text { return new Text(theme.fg("warning", "Processing..."), 0, 0); }
function renderError(theme: Theme, error: string): Text { return new Text(theme.fg("error", `Error: ${error}`), 0, 0); }
function renderDefault(result: MemoryResult, theme: Theme): Text {
  const first = result?.content?.[0];
  return new Text(theme.fg("muted", first && first.type === "text" ? first.text ?? "" : ""), 0, 0);
}
function renderAdd(details: MemoryDetails, theme: Theme): Text {
  const added = details.memories && details.memories[details.memories.length - 1];
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- added nullish fallback intentional
  return new Text(theme.fg("success", "✓ Stored ") + theme.fg("accent", `#${added?.id ?? "?"}`), 0, 0);
}
function renderList(details: MemoryDetails, theme: Theme): Text {
  const memories = details.memories ?? [];
  const count = memories.length;
  if (count === 0) return new Text(theme.fg("dim", "No memories"), 0, 0);
  return new Text(theme.fg("success", `✓ ${count} memories`), 0, 0);
}
function renderSuccess(action: string, theme: Theme): Text {
  return new Text(theme.fg("success", `✓ ${action}`), 0, 0);
}

function memoryRenderCall(args: MemoryParams, theme: Theme): Text {
  const th = theme;
  const action = asString(args.action) ?? "";
  let text = th.fg("toolTitle", th.bold("memory ")) + th.fg("muted", action);
  const previewSource = asString(args.text);
  if (previewSource) {
    const preview = previewSource.substring(0, MEMORY_TEXT_CALL_PREVIEW_LENGTH) + (previewSource.length > MEMORY_TEXT_CALL_PREVIEW_LENGTH ? "..." : "");
    text += " " + th.fg("dim", '"' + preview + '"');
  }
  const id = asNumber(args.id);
  if (id !== undefined) text += " " + th.fg("accent", "#" + id);
  const tags = asStringArray(args.tags);
  if (tags && tags.length > 0) text += " " + th.fg("warning", `[${tags.length} tags]`);
  return new Text(text, 0, 0);
}

function isPartialRender(options: { expanded: boolean; isPartial: boolean }): boolean {
  return options.isPartial;
}

function renderPartialResult(th: Theme): Text {
  return renderPartial(th);
}

function renderErrorResult(th: Theme, details?: MemoryDetails): Text | null {
  if (details?.error) return renderError(th, details.error);
  return null;
}

function getAction(details?: MemoryDetails): string | undefined {
  return details?.action;
}

function renderActionResult(result: MemoryResult, action: string | undefined, details: MemoryDetails, th: Theme): Text {
  switch (action) {
    case "add": return renderAdd(details, th);
    case "list": return renderList(details, th);
    case "get":
    case "delete":
    case "clear":
    case "search": return renderSuccess(action, th);
    case undefined:
    case "":
    default: return renderDefault(result, th);
  }
}

function memoryRenderResult(result: MemoryResult, options: { expanded: boolean; isPartial: boolean }, theme: Theme): Text {
  const th = theme;
  if (isPartialRender(options)) return renderPartialResult(th);
  const details = result.details ?? { action: "", memories: [], nextId: 0 };
  const errorResult = renderErrorResult(th, details);
  if (errorResult) return errorResult;
  const action = getAction(details);
  return renderActionResult(result, action, details, th);
}

// --- Tool Metadata (module-level constant) ---

const MEMORY_PARAMETERS = Type.Object({
  action: Type.Union([
    Type.Literal("add"),
    Type.Literal("list"),
    Type.Literal("get"),
    Type.Literal("delete"),
    Type.Literal("clear"),
    Type.Literal("search"),
  ], { description: "Action to perform" }),
  text: Type.Optional(Type.String({ description: "Text to store (required for add)" })),
  tags: Type.Optional(Type.Array(Type.String(), { description: "Optional tags" })),
  id: Type.Optional(Type.Integer({ description: "Memory ID (for get/delete)" })),
  query: Type.Optional(Type.String({ description: "Search query (for search)" })),
});

type MemoryParamsSchema = typeof MEMORY_PARAMETERS;

/** The tool definition shape, with its schema and details pinned down. */
type MemoryToolDefinition = ToolDefinition<MemoryParamsSchema, MemoryDetails>;

const MEMORY_TOOL_METADATA = {
  name: "memory" as const,
  label: "Memory",
  description: "Store and retrieve arbitrary text snippets with optional tags. Actions: add, list, get, delete, clear, search",
  promptSnippet: "memory({ action: '<action>', ...params })",
  promptGuidelines: [
    "Add: memory({ action: 'add', text: 'Important fact', tags?: ['tag1', 'tag2'] })",
    "List: memory({ action: 'list' })",
    "Get: memory({ action: 'get', id: <number> })",
    "Delete: memory({ action: 'delete', id: <number> })",
    "Clear: memory({ action: 'clear' })",
    "Search: memory({ action: 'search', query: 'text' })",
    "Memories persist in session and support branching.",
    "If the user says 'remember this', 'save this', 'note that', or provides important information (facts, decisions, code snippets, URLs, deadlines), proactively use the memory tool with action 'add' to store it.",
    "Include relevant tags: e.g., ['project', 'code'], ['meeting'], ['decision'], ['research']",
    "Use memory.search to retrieve stored information when the user asks 'what did we say about X', 'do you remember', or references past info.",
    "Prefer storing concise, factual statements rather than long conversational exchanges.",
    "When uncertain if something should be remembered, ask the user: 'Should I save this to memory?'",
  ],
  parameters: MEMORY_PARAMETERS
};

// --- Execute Handler Factory ---

type ParsedParams = { data: MemoryParams } | { error: string };

function parseParams(params: MemoryParams | string): ParsedParams {
  if (typeof params === "string") {
    try { return { data: JSON.parse(params) as MemoryParams }; } catch (e: unknown) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }
  return { data: params };
}

function dispatchAction(state: MemoryState, api: ExtensionAPI, action: string, params: MemoryParams) {
  switch (action) {
    case "add": return executeAdd(state, api, params);
    case "list": return executeList(state);
    case "get": return executeGet(state, api, params);
    case "delete": return executeDelete(state, api, params);
    case "clear": return executeClear(state, api);
    case "search": return executeSearch(state, params);
    default: return buildError(state, "unknown_action", `Unknown action: ${action}`);
  }
}

function createExecuteHandler(state: MemoryState, api: ExtensionAPI, mutex: Mutex): MemoryToolDefinition['execute'] {
  return async (_toolCallId: unknown, params: unknown, _signal: unknown, _onUpdate: unknown, _ctx: ExtensionContext) => {
    const release = await mutex.lock();
    try {
      const parsed = parseParams(params as MemoryParams | string);
      if ('error' in parsed) return buildError(state, "invalid_json", parsed.error);
      const action = asString(parsed.data.action) ?? "";
      return dispatchAction(state, api, action, parsed.data);
    } finally { release(); }
  };
}

// --- Registration ---

export function registerMemoryTool(api: ExtensionAPI): void {
  const state = new MemoryState();

  // Setup event listeners to restore state from session
  api.on("session_start", async (_event, ctx) => { await reconstructState(state, api, ctx); });
  api.on("session_tree", async (_event, ctx) => { await reconstructState(state, api, ctx); });

  const tool: MemoryToolDefinition = {
    ...MEMORY_TOOL_METADATA,
    execute: createExecuteHandler(state, api, stateMutex),
    renderCall: memoryRenderCall,
    renderResult: memoryRenderResult,
  };

  api.registerTool(tool);
}
