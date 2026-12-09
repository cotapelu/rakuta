#!/usr/bin/env node
/**
 * Todo Tool - RAM-only, flat, dead simple
 * - ONE level: no phases, no nesting. Just a flat list of todos.
 * - Lives in RAM for the app's lifetime. No files. Restart = fresh list.
 * - 5 ops: add, list, update, remove, clear
 * - Flat format: todos({ op: 'add', content: 'Task' })
 * - Auto: only ONE task is 'in_progress' at a time.
 */

import type { ToolDefinition, ExtensionAPI, ExtensionContext, AgentToolResult } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Mutex } from "../utils/mutex.js";

// ============================================================================
// Types
// ============================================================================

export type TodoStatus = "pending" | "in_progress" | "completed" | "abandoned";

export interface TodoItem {
  id: number;
  content: string;
  status: TodoStatus;
  notes?: string;
}

export interface TodoToolDetails {
  todos: TodoItem[];
}

// ============================================================================
// RAM store - one list, one mutex, lives as long as the process
// ============================================================================

const todos: TodoItem[] = [];
let nextId = 1;
const mutex = new Mutex();

const VALID_STATUSES: TodoStatus[] = ["pending", "in_progress", "completed", "abandoned"];

/** Only one in_progress; if none, promote the first pending task. */
function normalizeInProgress(): void {
  const inProg = todos.filter(t => t.status === "in_progress");
  if (inProg.length > 1) for (const t of inProg.slice(1)) t.status = "pending";
  if (inProg.length > 0) return;
  const first = todos.find(t => t.status === "pending");
  if (first) first.status = "in_progress";
}

function snapshot(): TodoItem[] {
  return todos.map(t => ({ ...t }));
}

// ============================================================================
// Operations - one function each, no nesting, obvious behavior
// ============================================================================

function opAdd(content: string, notes?: string): string[] {
  if (!content || typeof content !== "string") return ["add requires 'content' (string)"];
  todos.push({ id: nextId++, content, status: "pending", notes });
  normalizeInProgress();
  return [];
}

function opUpdate(op: any): string[] {
  if (op.id === undefined || typeof op.id !== "number") return ["update requires 'id' (number)"];
  const todo = todos.find(t => t.id === op.id);
  if (!todo) return [`Task ${op.id} not found`];
  if (op.status !== undefined) {
    if (typeof op.status !== "string" || !VALID_STATUSES.includes(op.status)) {
      return [`Invalid status: ${op.status}. Use pending, in_progress, completed, abandoned.`];
    }
    todo.status = op.status;
  }
  if (op.content !== undefined) {
    if (typeof op.content !== "string") return ["'content' must be a string"];
    todo.content = op.content;
  }
  if (op.notes !== undefined) todo.notes = op.notes;
  normalizeInProgress();
  return [];
}

function opRemove(op: any): string[] {
  if (op.id === undefined || typeof op.id !== "number") return ["remove requires 'id' (number)"];
  const idx = todos.findIndex(t => t.id === op.id);
  if (idx === -1) return [`Task ${op.id} not found`];
  todos.splice(idx, 1);
  normalizeInProgress();
  return [];
}

function opClear(): string[] {
  todos.length = 0;
  nextId = 1;
  return [];
}

// ============================================================================
// Summary text
// ============================================================================

function formatSummary(errors: string[]): string {
  if (errors.length > 0) return `⚠️ ${errors.join("; ")}`;
  if (todos.length === 0) return "No todos yet. Add one: todos({ op: 'add', content: 'Task' })";
  const pending = todos.filter(t => t.status === "pending").length;
  const inProg = todos.filter(t => t.status === "in_progress").length;
  const done = todos.filter(t => t.status === "completed" || t.status === "abandoned").length;
  const lines: string[] = [`✅ ${todos.length} todos (${done} done, ${inProg} active, ${pending} pending)`];
  for (const t of todos) {
    const mark = t.status === "completed" ? "✓" : t.status === "abandoned" ? "✗" : t.status === "in_progress" ? "→" : " ";
    lines.push(`  ${mark} #${t.id} [${t.status}] ${t.content}`);
  }
  return lines.join("\n");
}

function buildResult(errors: string[]): AgentToolResult<TodoToolDetails> {
  return {
    content: [{ type: "text", text: formatSummary(errors) }],
    details: { todos: snapshot() },
    isError: errors.length > 0,
  };
}

// ============================================================================
// Execute
// ============================================================================

async function execute(params: any): Promise<AgentToolResult<TodoToolDetails>> {
  if (typeof params !== "object" || params === null) {
    return buildResult(["Parameters must be an object"]);
  }
  const op = params.op;
  if (typeof op !== "string" || op === "") {
    return buildResult(["Missing 'op'. Use: add, list, update, remove, clear."]);
  }
  let errors: string[] = [];
  switch (op) {
    case "add": errors = opAdd(params.content, params.notes); break;
    case "list": break;
    case "update": errors = opUpdate(params); break;
    case "remove": errors = opRemove(params); break;
    case "clear": errors = opClear(); break;
    default: errors = [`Unknown op: '${op}'. Use: add, list, update, remove, clear.`];
  }
  return buildResult(errors);
}

// ============================================================================
// Render (TUI)
// ============================================================================

function renderCall(args: any, theme: any): Text {
  const op = args.op ?? "todo";
  return new Text(`${theme.fg("toolTitle", theme.bold("todos"))} ${theme.fg("muted", op)}`, 0, 0);
}

function renderResult(result: any, options: any, theme: any): Text {
  if (options?.isPartial) return new Text(theme.fg("warning", "Working..."), 0, 0);
  const todos: TodoItem[] = result?.details?.todos ?? [];
  if (todos.length === 0) return new Text(theme.fg("dim", "No todos"), 0, 0);
  const lines = todos.map(t => {
    const mark = t.status === "completed" ? "✓" : t.status === "abandoned" ? "✗" : t.status === "in_progress" ? "→" : " ";
    const color = t.status === "in_progress" ? "accent" : "dim";
    return theme.fg(color, `  ${mark} #${t.id} ${t.content}`);
  });
  return new Text(lines.join("\n"), 0, 0);
}

// ============================================================================
// Tool
// ============================================================================

const PROMPT_GUIDELINES = `
TODO TOOL
RAM ONLY
NO PHASES

FORMAT (memorize):
  todos({ op: '<add|list|update|remove|clear>', ...params })

EXAMPLES (copy these):
  Add:    todos({ op: 'add', content: 'Do the thing' })
  List:   todos({ op: 'list' })
  Update: todos({ op: 'update', id: 1, status: 'completed' })
  Remove: todos({ op: 'remove', id: 1 })
  Clear:  todos({ op: 'clear' })

Fields:
  id      number (auto-assigned on add, returned by list)
  content string (required for add)
  status  'pending' | 'in_progress' | 'completed' | 'abandoned'
  notes   string (optional, any extra context)

Rules:
  • Only ONE todo can be 'in_progress' at a time (auto-enforced).
  • Data lives in RAM only — it disappears when the app restarts.
  • IDs start at 1 and increment.

WRONG CALLS (never do these):
  { add_task: 'x' }      → use op: 'add'
  { remove: 'x' }        → id must be a number
  { update: { id: 1 } }  → flat: { op: 'update', id: 1, status: '...' }
`;

function createTodoTool(_api: ExtensionAPI): ToolDefinition<any, TodoToolDetails> {
  return {
    name: "todos",
    label: "Todo",
    description:
      "RAM-only flat todo list. NO phases. " +
      "todos({ op: 'add', content: 'Task' }) — add. " +
      "todos({ op: 'list' }) — list. " +
      "todos({ op: 'update', id: 1, status: 'completed' }) — update (id: number). " +
      "todos({ op: 'remove', id: 1 }) — remove (id: number). " +
      "todos({ op: 'clear' }) — clear all. " +
      "Status: pending | in_progress | completed | abandoned. " +
      "Only ONE in_progress. Data lost on app restart.",
    promptSnippet:
      "todos({ op: 'add', content: 'Task' })\n" +
      "todos({ op: 'add', content: 'Task', notes: 'context' })\n" +
      "todos({ op: 'list' })\n" +
      "todos({ op: 'update', id: 1, status: 'completed' })\n" +
      "todos({ op: 'remove', id: 1 })\n" +
      "todos({ op: 'clear' })",
    promptGuidelines: PROMPT_GUIDELINES.split('\n').filter(Boolean),
    parameters: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["add", "list", "update", "remove", "clear"], description: "Operation to perform" },
        content: { type: "string", description: "Todo content (required for add)" },
        id: { type: "number", description: "Todo ID (required for update, remove)" },
        status: { type: "string", enum: ["pending", "in_progress", "completed", "abandoned"], description: "New status (for update)" },
        notes: { type: "string", description: "Optional notes (for add, update)" }
      },
      required: ["op"]
    },
    execute: async (_toolCallId: string, params: any, _signal: AbortSignal | undefined, _onUpdate: any, _ctx: ExtensionContext): Promise<AgentToolResult<TodoToolDetails>> => {
      const release = await mutex.lock();
      try {
        let p = params;
        if (typeof p === "string") p = JSON.parse(p);
        return await execute(p);
      } catch (e: any) {
        return buildResult([e instanceof Error ? e.message : String(e)]);
      } finally {
        release();
      }
    },
    renderCall,
    renderResult,
  };
}

export function registerTodosTool(api: ExtensionAPI): void {
  api.registerTool(createTodoTool(api));
}