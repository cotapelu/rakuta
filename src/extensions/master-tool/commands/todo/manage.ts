#!/usr/bin/env node
// eslint-disable max-lines
import { Text } from "@earendil-works/pi-tui";

/**
 * Todo Manager Command - Stateful Example
 *
 * Demonstrates full stateful command capabilities:
 * - State class with mutex
 * - File persistence (.piclaw/commands/todo.manage.json)
 * - Auto-restore from session/file
 * - Auto-save on dirty
 * - Custom renderer
 *
 * Category: productivity
 */

import { Type } from "typebox";
import { promises as fs } from "fs";
import { join, dirname } from "path";
// import { fileURLToPath } from "url"; // unused

const MAX_RECENT_TASKS = 10;
import { Mutex } from "../../utils/mutex.js";
// import { withFileMutationQueue } from "@earendil-works/pi-coding-agent"; // unused
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { CommandResult } from "../../types/command-module.js";

/** The shape of the persisted JSON file. */
interface PersistedSnapshot {
  tasks?: TodoItem[];
  nextId?: number;
}

/** The argument shape this command accepts, mirroring its TypeBox schema. */
interface TodoManageArgs {
  action: "add" | "list" | "toggle" | "remove";
  content?: string;
  id?: number;
}

/** Renderer payload for a single task, as stored in `CommandResult.data`. */
interface RenderTask {
  id: number;
  content: string;
  done: boolean;
}

/** The `list` renderer payload. */
interface RenderListData {
  tasks: RenderTask[];
  stats: { total: number; done: number; pending: number };
}

// __dirname and __filename unused

// ============================================================================
// 1. STATE CLASS
// ============================================================================

export interface TodoItem {
  id: number;
  content: string;
  done: boolean;
  createdAt: number;
}

export class TodoState {
  private _tasks: TodoItem[] = [];
  private _nextId = 1;
  public mutex = new Mutex();
  private _dirty = false;
  private _listeners = new Set<() => void>();

  get tasks(): TodoItem[] { return this._tasks; }
  get isDirty(): boolean { return this._dirty; }
  set isDirty(val: boolean) { this._dirty = val; }

  markDirty(): void {
    this._dirty = true;
    this.notify();
  }

  markClean(): void {
    this._dirty = false;
  }

  subscribe(listener: () => void): () => void {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  private notify(): void {
    for (const l of this._listeners) l();
  }

  // Atomic add
  async add(content: string): Promise<TodoItem> {
    const release = await this.mutex.lock();
    try {
      const item: TodoItem = {
        id: this._nextId++,
        content,
        done: false,
        createdAt: Date.now()
      };
      this._tasks.push(item);
      this.markDirty();
      return item;
    } finally {
      release();
    }
  }

  // Atomic toggle
  async toggle(id: number): Promise<boolean> {
    const release = await this.mutex.lock();
    try {
      const task = this._tasks.find(t => t.id === id);
      if (!task) return false;
      task.done = !task.done;
      this.markDirty();
      return true;
    } finally {
      release();
    }
  }

  // Atomic remove
  async remove(id: number): Promise<boolean> {
    const release = await this.mutex.lock();
    try {
      const idx = this._tasks.findIndex(t => t.id === id);
      if (idx === -1) return false;
      this._tasks.splice(idx, 1);
      this.markDirty();
      return true;
    } finally {
      release();
    }
  }

  // Get snapshot (clone)
  getSnapshot(): { tasks: TodoItem[]; nextId: number } {
    return {
      tasks: this._tasks.map(t => ({ ...t })),
      nextId: this._nextId
    };
  }

  // Load from file
  async load(ctx: ExtensionContext): Promise<boolean> {
    const filePath = TodoState.getPersistencePath(ctx, "todo.manage");
    try {
      const content = await fs.readFile(filePath, "utf-8");
      const data = JSON.parse(content) as { phases?: unknown[]; nextTaskId?: number; nextPhaseId?: number };
      await this.restoreFromData(data as PersistedSnapshot);
      return true;
    } catch {
      // File doesn't exist or parse error - fresh state
      this.resetToFreshState();
      return false;
    }
  }

  private async restoreFromData(data: PersistedSnapshot): Promise<void> {
    const release = await this.mutex.lock();
    try {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- data.tasks nullish fallback intentional
      this._tasks = data.tasks?.map((t: TodoItem) => ({ ...t, createdAt: t.createdAt ?? Date.now() })) ?? [];
      this._nextId = data.nextId ?? 1;
      this.markClean();
      this.notify();
    } finally {
      release();
    }
  }

  private resetToFreshState(): void {
    this._tasks = [];
    this._nextId = 1;
    this.markClean();
  }

  // Save to file (atomic)
  async save(ctx: ExtensionContext): Promise<void> {
    if (!this.isDirty) return;

    const filePath = TodoState.getPersistencePath(ctx, "todo.manage");
    const dir = dirname(filePath);

    const release = await this.mutex.lock();
    try {
      await fs.mkdir(dir, { recursive: true });

      const snapshot = this.getSnapshot();
      const tempPath = filePath + `.tmp.${Date.now()}.${process.pid}.json`;
      await fs.writeFile(tempPath, JSON.stringify(snapshot, null, 2));
      await fs.rename(tempPath, filePath);

      this.markClean();
    } finally {
      release();
    }
  }

  // Static helper to get persistence path
  static getPersistencePath(ctx: ExtensionContext, commandName: string): string {
    return join(ctx.cwd, ".piclaw", "commands", `${commandName}.json`);
  }
}

// ============================================================================
// 2. COMMAND METADATA
// ============================================================================

export const metadata = {
  name: "todo.manage",
  category: "productivity",
  description: "Manage todo list with persistence, mutex safety, and custom UI",
  longDescription: `
Full-featured todo manager with:
- Add, toggle, remove tasks
- Automatic persistence to .piclaw/commands/todo.manage.json
- Mutex-safe concurrent access
- Session restore
- Auto-save on changes
- Beautiful TUI renderer
  `.trim(),
  examples: [
    "master_tool({ command: 'todo.manage', args: { action: 'add', content: 'Buy milk' } })",
    "master_tool({ command: 'todo.manage', args: { action: 'list' } })",
    "master_tool({ command: 'todo.manage', args: { action: 'toggle', id: 1 } })",
    "master_tool({ command: 'todo.manage', args: { action: 'remove', id: 2 } })"
  ],
  tags: ["productivity", "stateful", "example"],
  permissions: ["fs:write"],
  experimental: false
};

// ============================================================================
// 3. SCHEMA
// ============================================================================

export const schema = Type.Object({
  action: Type.Union([
    Type.Literal("add"),
    Type.Literal("list"),
    Type.Literal("toggle"),
    Type.Literal("remove")
  ], { description: "Action to perform" }),
  content: Type.Optional(Type.String({ description: "Task content (required for add)" })),
  id: Type.Optional(Type.Integer({ description: "Task ID (required for toggle/remove)" }))
}, { additionalProperties: false });
// --- Execute Handlers (≤20 lines) ---

async function handleAdd(state: TodoState, args: TodoManageArgs): Promise<CommandResult> {
  if (!args.content) return { code: 1, stdout: '', stderr: 'content required for add action', data: { error: 'validation' } };
  const item = await state.add(args.content);
  return { code: 0, stdout: `✅ Added task #${item.id}: ${item.content}`, stderr: '', data: { action: 'add', item } };
}

function handleList(state: TodoState): Promise<CommandResult> {
  const tasks = state.tasks;
  const pending = tasks.filter(t => !t.done).length;
  const done = tasks.filter(t => t.done).length;
  let output = `📝 Todo List\n\n`;
  output += `Total: ${tasks.length} (${done} done, ${pending} pending)\n\n`;
  if (tasks.length === 0) {
    output += 'No tasks. Add one with action=\'add\'.\\n';
  } else {
    for (const task of tasks) {
      const icon = task.done ? '✅' : '⏳';
      output += `${icon} [${task.id}] ${task.content}\\n`;
    }
  }
  return Promise.resolve({ code: 0, stdout: output.trim(), stderr: '', data: { action: 'list', tasks, stats: { total: tasks.length, done, pending } } });
}

async function handleToggle(state: TodoState, args: TodoManageArgs): Promise<CommandResult> {
  if (args.id === undefined) return { code: 1, stdout: '', stderr: 'id required for toggle action', data: { error: 'validation' } };
  const toggled = await state.toggle(args.id);
  if (!toggled) return { code: 1, stdout: '', stderr: `Task #${args.id} not found`, data: { error: 'not_found' } };
  const taskAfter = state.tasks.find(t => t.id === args.id)
  if (!taskAfter) return { code: 1, stdout: '', stderr: `Task #${args.id} not found`, data: { error: 'not_found' } };
  return { code: 0, stdout: `✅ Toggled task #${args.id}: ${taskAfter.done ? 'done' : 'pending'}`, stderr: '', data: { action: 'toggle', id: args.id, done: taskAfter.done } };
}

async function handleRemove(state: TodoState, args: TodoManageArgs): Promise<CommandResult> {
  if (args.id === undefined) return { code: 1, stdout: '', stderr: 'id required for remove action', data: { error: 'validation' } };
  const removed = await state.remove(args.id);
  if (!removed) return { code: 1, stdout: '', stderr: `Task #${args.id} not found`, data: { error: 'not_found' } };
  return { code: 0, stdout: `✅ Removed task #${args.id}`, stderr: '', data: { action: 'remove', id: args.id } };
}

// ============================================================================
// 4. EXECUTE (State will be injected via ctx.commandState)
// ============================================================================

function validateState(ctx?: ExtensionContext & { commandState?: TodoState }): TodoState | null {
  const state = (ctx)?.commandState;
  if (!state) return null;
  return state;
}

function checkSignal(signal?: AbortSignal): { code: number; stdout: string; stderr: string; data: { error: string } } | null {
  if (signal?.aborted) return { code: 1, stdout: '', stderr: 'Operation cancelled', data: { error: 'cancelled' } };
  return null;
}

async function routeAction(state: TodoState, args: TodoManageArgs): Promise<CommandResult> {
  switch (args.action) {
    case 'add': return await handleAdd(state, args);
    case 'list': return await handleList(state);
    case 'toggle': return await handleToggle(state, args);
    case 'remove': return await handleRemove(state, args);
    default: return { code: 1, stdout: '', stderr: 'Unknown action: ' + String(args.action), data: { error: 'unknown_action' } };
  }
}

export async function execute(
  args: TodoManageArgs,
  _cwd: string,
  signal?: AbortSignal,
  ctx?: ExtensionContext & { commandState?: TodoState }
): Promise<CommandResult> {
  const state = validateState(ctx);
  if (!state) return { code: 1, stdout: '', stderr: 'State not initialized. This command requires stateful support.', data: { error: 'state_missing' } };
  const signalResult = checkSignal(signal);
  if (signalResult) return signalResult;
  try {
    return await routeAction(state, args);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { code: 1, stdout: '', stderr: 'Error: ' + message, data: { error: message } };
  }
}

// ============================================================================
// 5. CUSTOM RENDERER

// --- Render Helpers (≤20 lines) ---

function renderAdd(theme: Theme, data: { item: RenderTask }): Text {
  const item = data.item;
  const line1 = theme.fg('success', '✓ Added todo');
  const line2 = theme.fg('accent', '#' + item.id) + ': ' + item.content;
  return new Text(line1 + '\n' + line2, 0, 0);
}

function renderList(theme: Theme, data: RenderListData): Text {
  const lines: string[] = [];
  lines.push(theme.fg('accent', '📝 Todo List').bold());
  lines.push('');
  lines.push('Total: ' + theme.fg('accent', data.stats.total.toString()) + ' | ' + theme.fg('success', data.stats.done + ' done') + ' | ' + theme.fg('text', data.stats.pending + ' pending'));
  if (data.tasks.length > 0) {
    lines.push('');
    const recent = data.tasks.slice(-MAX_RECENT_TASKS);
    for (const task of recent) {
      const icon = task.done ? '✅' : '⏳';
      const color = task.done ? 'dim' : 'text';
      lines.push(icon + ' ' + theme.fg(color, '[' + task.id + '] ' + task.content));
    }
    if (data.tasks.length > MAX_RECENT_TASKS) lines.push(theme.fg('dim', '... and ' + (data.tasks.length - MAX_RECENT_TASKS) + ' more'));
  } else {
    lines.push('\nNo tasks yet. Add one with action=\'add\'.');
  }
  return new Text(lines.join('\n'), 0, 0);
}

function renderToggle(theme: Theme, data: { id: number; done: boolean }): Text {
  const line1 = theme.fg('success', '✓ Toggled task #' + data.id);
  const status = data.done ? 'DONE' : 'PENDING';
  const color = data.done ? 'success' : 'text';
  const line2 = 'Status: ' + theme.fg(color, status);
  return new Text(line1 + '\n' + line2, 0, 0);
}

function renderRemove(theme: Theme, data: { id: number }): Text {
  return new Text(theme.fg('warning', '🗑️  Removed task #' + data.id), 0, 0);
}

function renderDefault(result: CommandResult, theme: Theme): Text {
  return new Text(theme.fg('muted', result.stdout), 0, 0);
}
// ============================================================================

export function renderResult(result: CommandResult, _options: unknown, theme: Theme): Text {
  if (result.code !== 0) return new Text(theme.fg("error", "❌ " + result.stderr), 0, 0);
  const data = result.data as { action: string } | undefined;
  if (!data) return new Text(theme.fg("text", result.stdout), 0, 0);
  switch (data.action) {
    case "add": return renderAdd(theme, data as unknown as { item: RenderTask });
    case "list": return renderList(theme, data as unknown as { tasks: RenderTask[]; stats: { total: number; done: number; pending: number } });
    case "toggle": return renderToggle(theme, data as unknown as { id: number; done: boolean });
    case "remove": return renderRemove(theme, data as unknown as { id: number });
    default: return renderDefault(result, theme);
  }
}

export const StateClass = TodoState;
export const getPersistencePath = (ctx: ExtensionContext, commandName: string): string => TodoState.getPersistencePath(ctx, commandName);

export default { metadata, schema, execute, renderResult, StateClass, getPersistencePath };
