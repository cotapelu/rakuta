#!/usr/bin/env node
// eslint-disable max-lines
/**
 * Full-Featured Todo Tool - Complete implementation with all backup features
 * - 6 ops: delete, add_phase, add_task, update, remove_task, list
 * - Auto-normalize: one in_progress task
 * - File persistence: ./${CONFIG_DIR_NAME}/agent/todos.json
 * - System messages + auto-continue
 * - Strict validation + mergeCallAndResult
 *
 * @module tools/todos-tool
 */

import { promises as fs } from "node:fs";
import { dirname, join } from "node:path";
import { type ToolDefinition, type ExtensionAPI, type ExtensionContext, type AgentToolResult, type Theme, type SessionEntry, withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Mutex } from "../utils/mutex.js";
import { logger } from "../../logger.js";
// import { getAgentDir } from "@earendil-works/pi-coding-agent"; // unused

/**
 * Declared schema. Every operation is an object payload keyed by its own name
 * (`add_phase`, `update`, ...) and validated by hand inside `execute`, so the
 * declared schema is a permissive object.
 */
/**
 * The todos tool declares no schema: the operation IS the key
 * (`todos({ add_phase: {...} })`), so the host sees an empty object and the
 * operation handler validates by hand.
 */
const TODO_PARAMETERS = {} as const;

type TodoParamsSchema = typeof TODO_PARAMETERS;

/** A parsed tool payload: an object whose values are not statically known. */
type ParamsObject = Record<string, unknown>;

/** Type guard: value is a non-null, non-array object. */
function isObj(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function isTaskInputArray(val: unknown): val is TodoTaskInput[] {
  return Array.isArray(val) && val.every((t): t is TodoTaskInput => isObj(t));
}

/** Get a string property from a params object, or undefined when absent/wrong type. */
function getStr(obj: Record<string, unknown>, key: string): string | undefined {
  const v = obj[key];
  return typeof v === "string" ? v : undefined;
}

/** Get an array property from a params object, or undefined when absent/wrong type. */
function getArr(obj: Record<string, unknown>, key: string): unknown[] | undefined {
  const v = obj[key];
  return Array.isArray(v) ? v : undefined;
}

const CONFIG_DIR_NAME = ".piclaw";
// --- Types (migrated from tool-types.ts) ---
export type TodoStatus = "pending" | "in_progress" | "completed" | "abandoned";

export interface TodoTaskInput {
  content: string;
  status?: TodoStatus;
  notes: string | undefined;
  details: string | undefined;
}

export interface TodoPhaseInput {
  name: string;
  tasks?: TodoTaskInput[];
}

export interface TodosAddPhaseParams {
  add_phase: TodoPhaseInput;
}

export interface TodosAddTaskParams {
  add_task: {
    phase: string;
    content: string;
    notes?: string;
    details?: string;
  };
}

export interface TodosUpdateParams {
  update: {
    id?: string;
    ids?: string[];
    status?: TodoStatus;
    content?: string;
    notes?: string;
    details?: string;
  };
}

export interface TodosRemoveTaskParams {
  remove_task: { id: string };
}

export interface TodosDeleteParams {
  delete: Record<string, never>;
}

export interface TodosListParams {
  list: Record<string, never>;
}

export type TodosParams =
  | TodosAddPhaseParams
  | TodosAddTaskParams
  | TodosUpdateParams
  | TodosRemoveTaskParams
  | TodosDeleteParams
  | TodosListParams;

// Result types
export interface TodoItem {
  id: string;
  content: string;
  status: TodoStatus;
  notes?: string;
  details?: string;
}

export interface TodoPhase {
  id: string;
  name: string;
  tasks: TodoItem[];
}

export interface TodoToolDetails {
  phases: TodoPhase[];
  storage: "session" | "memory" | "file";
  error?: string;
}

export interface TodoFile {
  phases: TodoPhase[];
  nextTaskId: number;
  nextPhaseId: number;
}


// Per-session state storage
interface TodoSessionState {
  state: TodoState;
  mutex: Mutex;
}
const sessionStates = new WeakMap<ExtensionContext, TodoSessionState>();

function getSessionState(ctx: ExtensionContext): TodoSessionState {
  let s = sessionStates.get(ctx);
  if (s === undefined) {
    const mutex = new Mutex();
    const state = new TodoState();
    s = { state, mutex };
    sessionStates.set(ctx, s);
  }
  return s;
}


export interface TodoFile {
  phases: TodoPhase[];
  nextTaskId: number;
  nextPhaseId: number;
}

interface PersistedTodo {
  version: 1;
  phases: TodoPhase[];
  nextTaskId: number;
  nextPhaseId: number;
  updatedAt: string;
}


// ============================================================================
// Schemas - REMOVED: Using manual validation inside execute to reduce token size
// ============================================================================
//
// Previously we had complex TypeBox schemas:
// const StatusEnum = Type.String();
// const InputTask = Type.Object({ content: Type.String(), status: Type.Optional(StatusEnum), ... });
// ... etc
//
// Now we use parameters: {} and validate manually in execute()

// ============================================================================
// File I/O - Project-based storage
// ============================================================================

function getProjectTodoFilePath(cwd: string): string { return join(cwd, CONFIG_DIR_NAME, "agent", "todos.json"); }

async function loadTodoFromFile(cwd: string): Promise<TodoFile | null> {
  const filePath = getProjectTodoFilePath(cwd);
  try {
    await fs.access(filePath);
  } catch {
    return null;
  }
  try {
    const content = await fs.readFile(filePath, "utf-8");
    const parsed: unknown = JSON.parse(content);
    if (!isPersistedTodo(parsed)) return null;
    return { phases: parsed.phases, nextTaskId: parsed.nextTaskId, nextPhaseId: parsed.nextPhaseId };
  } catch (e) {
    logger.error("Load todos failed:", e);
    return null;
  }
}

function isPersistedTodo(val: unknown): val is PersistedTodo {
  if (!isObj(val)) return false;
  return typeof val["version"] === "number"
    && Array.isArray(val["phases"])
    && typeof val["nextTaskId"] === "number"
    && typeof val["nextPhaseId"] === "number";
}

async function saveTodoToFile(cwd: string, todo: TodoFile): Promise<void> {
  const filePath = getProjectTodoFilePath(cwd);
  const dir = dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const persisted: PersistedTodo = {
    version: 1,
    phases: todo.phases,
    nextTaskId: todo.nextTaskId,
    nextPhaseId: todo.nextPhaseId,
    updatedAt: new Date().toISOString(),
  };
  // Atomic write: write to temp file then rename
  const tempPath = filePath + `.tmp.${Date.now()}.${process.pid}.json`;
  await fs.writeFile(tempPath, JSON.stringify(persisted, null, 2));
  await fs.rename(tempPath, filePath);
}

// ============================================================================
// Helpers (IDENTICAL to backup)
// ============================================================================

function clonePhases(phases: TodoPhase[]): TodoPhase[] {
  return phases.map(p => ({ ...p, tasks: p.tasks.map(t => ({ ...t })) }));
}

function findTask(phases: TodoPhase[], id: string): TodoItem | undefined {
  for (const phase of phases) {
    const task = phase.tasks.find(t => t.id === id);
    if (task !== undefined) return task;
  }
  return undefined;
}

function buildPhaseFromInput(
  input: { name: string; tasks?: TodoTaskInput[] | undefined },
  phaseId: string,
  nextTaskId: number,
): { phase: TodoPhase; nextTaskId: number } {
  const tasks: TodoItem[] = []; let tid = nextTaskId;
  for (const t of input.tasks ?? []) {
    let status: TodoStatus = "pending";
    if (t.status !== undefined && ["pending","in_progress","completed","abandoned"].includes(t.status)) status = t.status;
    tasks.push({ id: `task-${tid++}`, content: t.content, status, notes: t.notes ?? "", details: t.details ?? "" });
  }
  return { phase: { id: phaseId, name: input.name, tasks }, nextTaskId: tid };
}

function parseNumericId(id: string, prefix: string): number | null {
  const m = new RegExp(`^${prefix}-(\\d+)$`).exec(id);
  if (m === null) return null;
  const v = parseInt(m[1] ?? "0", 10);
  return Number.isFinite(v) ? v : null;
}

function getNextIds(phases: TodoPhase[]): { nextTaskId: number; nextPhaseId: number } {
  let maxTaskId = 0, maxPhaseId = 0;
  for (const phase of phases) {
    const pId = parseNumericId(phase.id, "phase");
    if (pId !== null && pId > maxPhaseId) maxPhaseId = pId;
    for (const task of phase.tasks) {
      const tId = parseNumericId(task.id, "task");
      if (tId !== null && tId > maxTaskId) maxTaskId = tId;
    }
  }
  return { nextTaskId: maxTaskId + 1, nextPhaseId: maxPhaseId + 1 };
}

function normalizeInProgress(phases: TodoPhase[]): void {
  const all = phases.flatMap(p => p.tasks);
  if (all.length === 0) return;
  const inProg = all.filter(t => t.status === "in_progress");
  if (inProg.length > 1) for (const t of inProg.slice(1)) t.status = "pending";
  if (inProg.length > 0) return;
  const first = all.find(t => t.status === "pending");
  if (first !== undefined) first.status = "in_progress";
}

// ============================================================================
// Input normalization helpers (extracted)
// ============================================================================

function parseJsonField(obj: Record<string, unknown>, key: string, fieldName?: string): void {
  const v = obj[key];
  if (typeof v === "string") {
    try {
      obj[key] = JSON.parse(v);
    } catch (e) {
      throw new Error(`${fieldName ?? key} must be an object, not a string. Error parsing: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

function parseAddPhase(normalized: Record<string, unknown>): void {
  const addPhaseRaw = normalized["add_phase"];
  if (!isObj(addPhaseRaw)) return;
  const addPhase = addPhaseRaw;
  parseJsonField(addPhase, "name");
  const name = getStr(addPhase, "name");
  if (name !== undefined && name.startsWith("{")) {
    try { addPhase["name"] = JSON.parse(name); } catch {}
  }
  const tasksRaw = addPhase["tasks"];
  if (typeof tasksRaw === "string") {
    try { addPhase["tasks"] = JSON.parse(tasksRaw); } catch { addPhase["tasks"] = tasksRaw.split(",").map(s => ({ content: s.trim() })); }
  }
}

function parseStringOps(normalized: Record<string, unknown>, ops: string[]): void {
  for (const op of ops) {
    const v = normalized[op];
    if (typeof v === "string") {
      try { normalized[op] = JSON.parse(v); }
      catch (e) { throw new Error(`${op} must be an object, not a string. Error parsing: ${e instanceof Error ? e.message : String(e)}`); }
    }
  }
}

export function normalizeParams(params: unknown): ParamsObject {
  if (typeof params === "string") params = JSON.parse(params);
  // An ARRAY passes `typeof === 'object'`, so it used to slip through this guard
  // and fail later inside the operation dispatch with a message that names no
  // cause. A model sending a JSON array (a plausible mistake for a tool whose
  // guidelines show object parameters) gets the same clear error as any other
  // non-object.
  if (!isObj(params)) throw new Error("Parameters must be an object");
  const normalized = params;
  parseAddPhase(normalized);
  parseStringOps(normalized, ["add_task", "update", "remove_task", "delete"]);
  return normalized;
}

// ============================================================================
// Apply single op (IDENTICAL to backup)
// ============================================================================

function makeEmptyFile(): TodoFile {
  return { phases: [], nextTaskId: 1, nextPhaseId: 1 };
}

// Helper to apply update operations to a single task, reducing nesting depth.
function applyTaskUpdates(task: TodoItem, op: ParamsObject, errors: string[]): void {
  const statusVal = getStr(op, "status");
  if (statusVal !== undefined && isTodoStatus(statusVal)) {
    task.status = statusVal;
  } else if (statusVal !== undefined) {
    errors.push(`Invalid status: ${statusVal}. Must be pending, in_progress, completed, or abandoned.`);
  }
  const content = getStr(op, "content");
  if (content !== undefined) task.content = content;
  const notes = getStr(op, "notes");
  if (notes !== undefined) task.notes = notes;
  const details = getStr(op, "details");
  if (details !== undefined) task.details = details;
}

/** Narrow an unvalidated parameter field to a string, or '' when absent. */
function isTodoStatus(s: string): s is TodoStatus {
  return ["pending", "in_progress", "completed", "abandoned"].includes(s);
}

// Operation handlers for applySingleOp (extracted for length compliance)
function applyDeleteOp(_file: TodoFile): { file: TodoFile; errors: string[] } {
  return { file: makeEmptyFile(), errors: [] };
}

function applyAddPhaseOp(file: TodoFile, op: ParamsObject): { file: TodoFile; errors: string[] } {
  const errors: string[] = [];
  if (!isObj(op)) { errors.push("add_phase must be an object"); return { file, errors }; }
  const name = getStr(op, "name");
  if (name === undefined) { errors.push("add_phase.name must be a string"); return { file, errors }; }
  const tasksRaw = getArr(op, "tasks");
  if (!Array.isArray(tasksRaw)) {
    errors.push("add_phase.tasks must be an array of objects");
    return { file, errors };
  }
  const tasksList = tasksRaw ? (isTaskInputArray(tasksRaw) ? tasksRaw : []) : [];
  const { phase, nextTaskId } = buildPhaseFromInput({ name, tasks: tasksList }, phaseId, file.nextTaskId);
  file.phases.push(phase);
  file.nextTaskId = nextTaskId;
  normalizeInProgress(file.phases);
  return { file, errors };
}

function parseTasks(tasksRaw: unknown): TodoTaskInput[] | null {
  if (!Array.isArray(tasksRaw)) return tasksRaw === undefined ? [] : null;
  const tasks: TodoTaskInput[] = [];
  for (const t of tasksRaw) {
      if (isObj(t)) {
        const content = getStr(t, "content") ?? "";
        const statusStr = getStr(t, "status");
        const status = statusStr !== undefined && isTodoStatus(statusStr) ? statusStr : "pending";
        tasks.push({
          content,
          status,
          notes: getStr(t, "notes"),
          details: getStr(t, "details"),
        });
      }
  }
  return tasks;
}

function createTask(op: ParamsObject, nextTaskId: number): { task: TodoItem; nextTaskId: number } | null {
  const content = getStr(op, "content");
  if (content === undefined) return null;
  const notes = getStr(op, "notes");
  const details = getStr(op, "details");
  const task: TodoItem = { id: `task-${nextTaskId++}`, content, status: "pending" };
  if (notes !== undefined) task.notes = notes;
  if (details !== undefined) task.details = details;
  return { task, nextTaskId };
}

function applyAddTaskOp(file: TodoFile, op: ParamsObject): { file: TodoFile; errors: string[] } {
  const errors: string[] = [];
  if (!isObj(op)) { errors.push("add_task must be an object"); return { file, errors }; }
  const phase = getStr(op, "phase");
  if (phase === undefined) { errors.push("add_task.phase must be a string"); return { file, errors }; }
  const content = getStr(op, "content");
  if (content === undefined) { errors.push("add_task.content must be a string"); return { file, errors }; }
  const target = file.phases.find((p) => p.id === phase || p.name === phase);
  if (target === undefined) { errors.push(`Phase "${phase}" not found`); return { file, errors }; }
  
  const result = createTask(op, file.nextTaskId);
  if (result === null) { errors.push("add_task.content must be a string"); return { file, errors }; }
  
  target.tasks.push(result.task);
  file.nextTaskId = result.nextTaskId;
  normalizeInProgress(file.phases);
  
  return { file, errors };
}

function resolveTaskIds(op: ParamsObject): string[] | null {
  if (!isObj(op)) return null;
  const ids = getArr(op, "ids");
  if (Array.isArray(ids)) return ids.filter((id): id is string => typeof id === "string");
  const id = getStr(op, "id");
  if (id !== undefined) return [id];
  return null;
}

function validateUpdateOp(op: ParamsObject, errors: string[]): string[] | null {
  if (!isObj(op)) {
    errors.push("update must be an object");
    return null;
  }
  const taskIds = resolveTaskIds(op);
  if (taskIds === null) {
    errors.push("update must have either 'id' (string) or 'ids' (array of strings)");
    return null;
  }
  return taskIds;
}

function applyUpdatesToTasks(
  file: TodoFile,
  taskIds: string[],
  op: ParamsObject,
  errors: string[],
): boolean {
  let hasValidUpdates = false;
  for (const taskId of taskIds) {
    const task = findTask(file.phases, taskId);
    if (task === undefined) {
      errors.push(`Task "${taskId}" not found`);
      continue;
    }
    hasValidUpdates = true;
    applyTaskUpdates(task, op, errors);
  }
  return hasValidUpdates;
}

function applyUpdateOp(file: TodoFile, op: ParamsObject): { file: TodoFile; errors: string[] } {
  const errors: string[] = [];
  const taskIds = validateUpdateOp(op, errors);
  if (taskIds === null) return { file, errors };
  const hasValidUpdates = applyUpdatesToTasks(file, taskIds, op, errors);
  if (!hasValidUpdates && taskIds.length > 0) errors.push("No valid tasks found to update");
  normalizeInProgress(file.phases);
  return { file, errors };
}

function applyRemoveTaskOp(file: TodoFile, op: ParamsObject): { file: TodoFile; errors: string[] } {
  const errors: string[] = [];
  if (!isObj(op)) { errors.push("remove_task must be an object"); return { file, errors }; }
  const id = getStr(op, "id");
  if (id === undefined) { errors.push("remove_task.id must be a string (e.g., 'task-1')"); return { file, errors }; }
  let removed = false;
  for ( const phase of file.phases) {
    const idx = phase.tasks.findIndex((t) => t.id === id);
    if (idx !== -1) { phase.tasks.splice(idx, 1); removed = true; break; }
  }
  if (!removed) errors.push(`Task "${id}" not found`);
  normalizeInProgress(file.phases);
  return { file, errors };
}

function applyListOp(_file: TodoFile): { file: TodoFile; errors: string[] } {
  return { file: _file, errors: [] };
}


function applySingleOp(file: TodoFile, params: ParamsObject): { file: TodoFile; errors: string[] } {
  const errors: string[] = [];
  const del = params["delete"];
  if (del !== undefined) return applyDeleteOp(file);
  const addPhase = params["add_phase"];
  if (isObj(addPhase)) return applyAddPhaseOp(file, addPhase);
  const addTask = params["add_task"];
  if (isObj(addTask)) return applyAddTaskOp(file, addTask);
  const update = params["update"];
  if (isObj(update)) return applyUpdateOp(file, update);
  const removeTask = params["remove_task"];
  if (isObj(removeTask)) return applyRemoveTaskOp(file, removeTask);
  const list = params["list"];
  if (list !== undefined) return applyListOp(file);
  errors.push("No operation specified");
  normalizeInProgress(file.phases);
  return { file, errors };
}


function renderSummaryHeader(errors: string[], tasks: TodoItem[]): string[] {
  const lines: string[] = [];
  if (errors.length > 0) {
    lines.push(`⚠️ Errors: ${errors.join("; ")}`);
  } else {
    const pending = tasks.filter((t) => t.status === "pending" || t.status === "in_progress").length;
    const completed = tasks.filter((t) => t.status === "completed").length;
    lines.push(`✅ Todo updated: ${pending} remaining, ${completed} completed.`);
    lines.push(`📊 Use /todos to view, or continue with next task.`);
    lines.push("");
  }
  return lines;
}

function renderRemainingTasksList(remainingTasks: Array<TodoItem & { phase: string }>): string[] {
  if (remainingTasks.length === 0) return ["Remaining items: none."];
  const lines: string[] = [`Remaining items (${remainingTasks.length}):`];
  remainingTasks.forEach(task => {
    lines.push(`  - ${task.id} ${task.content} [${task.status}] (${task.phase})`);
    if (task.status === "in_progress" && task.details !== undefined && task.details.length > 0) {
      task.details.split("\n").forEach(line => lines.push(`      ${line}`));
    }
  });
  return lines;
}

function renderPhaseProgress(
  current: TodoPhase | undefined,
  currentIdx: number,
  phases: TodoPhase[]
): string {
  const done = current?.tasks.filter((t) => t.status === "completed" || t.status === "abandoned").length ?? 0;
  return `Phase ${currentIdx + 1}/${phases.length} "${current?.name ?? "unknown"}" — ${done}/${current?.tasks.length ?? 0} tasks complete`;
}

export function formatSummary(phases: TodoPhase[], errors: string[]): string {
  const tasks = phases.flatMap(p => p.tasks);
  if (tasks.length === 0) return errors.length > 0 ? `Errors: ${errors.join("; ")}` : "Todo list cleared.";
  const remainingTasks = phases
    .map(p => ({ name: p.name, tasks: p.tasks.filter(t => t.status === "pending" || t.status === "in_progress") }))
    .filter(p => p.tasks.length > 0)
    .flatMap(p => p.tasks.map(t => ({ ...t, phase: p.name })));
  let currentIdx = phases.findIndex(p => p.tasks.some(t => t.status === "pending" || t.status === "in_progress"));
  if (currentIdx === -1) currentIdx = phases.length - 1;
  const current = phases[currentIdx];
  const lines: string[] = [];
  lines.push(...renderSummaryHeader(errors, tasks));
  lines.push(...renderRemainingTasksList(remainingTasks));
  lines.push(renderPhaseProgress(current, currentIdx, phases));
  return lines.join("\n");
}

/**
 * Extracts the latest todo phases from a list of message entries.
 * Used for reconstructing state from conversation history.
 */
export function getLatestTodoPhasesFromEntries(entries: SessionEntry[]): TodoPhase[] {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e === undefined || e.type !== 'message') continue;
    const m = e.message;
    // A stored entry may predate the message field, or carry a non-message
    // payload; reconstruction must skip it rather than assume its shape.
    if (m.role !== 'toolResult') continue;
    if (m.toolName !== 'todos' && m.toolName !== 'todo_write') continue;
    if (m.isError) continue;
    const d = m.details;
    if (isObj(d) && Array.isArray(d["phases"])) return d["phases"] as TodoPhase[];
  }
  return [];
}

// ============================================================================
// Helper functions (from backup)
// ============================================================================

function countOperations(params: ParamsObject): number {
  let count = 0;
  if (params["add_phase"] !== undefined) count++;
  if (params["add_task"] !== undefined) count++;
  if (params["update"] !== undefined) count++;
  if (params["remove_task"] !== undefined) count++;
  if (params["delete"] !== undefined) count++;
  if (params["list"] !== undefined) count++;
  return count;
}

function getOperationName(params: ParamsObject): string {
  if (params["delete"] !== undefined) return "delete";
  if (params["add_phase"] !== undefined) return "add_phase";
  if (params["add_task"] !== undefined) return "add_task";
  if (params["update"] !== undefined) return "update";
  if (params["remove_task"] !== undefined) return "remove_task";
  if (params["list"] !== undefined) return "list";
  return "unknown";
}


export function applyOp(
  phases: TodoPhase[],
  nextTaskId: number,
  nextPhaseId: number,
  params: ParamsObject
): { phases: TodoPhase[]; nextTaskId: number; nextPhaseId: number; errors: string[] } {
  const file: TodoFile = { phases, nextTaskId, nextPhaseId };
  const { file: updated, errors } = applySingleOp(file, params);
  return {
    phases: updated.phases,
    nextTaskId: updated.nextTaskId,
    nextPhaseId: updated.nextPhaseId,
    errors
  };
}

// ============================================================================
// State (Enhanced with session-based detection)
// ============================================================================
export class TodoState {
  phases: TodoPhase[] = []; nextTaskId: number = 1; nextPhaseId: number = 1; storageType: "session" | "memory" | "file" = "file"; private listeners: Set<() => void> = new Set();
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private notify(): void { for (const l of this.listeners) l(); }
  async loadFromFile(cwd: string): Promise<boolean> { const fileData = await loadTodoFromFile(cwd); if (fileData === null) { this.phases = []; this.nextTaskId = 1; this.nextPhaseId = 1; this.storageType = "file"; return false; } this.phases = clonePhases(fileData.phases); this.nextTaskId = fileData.nextTaskId; this.nextPhaseId = fileData.nextPhaseId; this.storageType = "file"; this.notify(); return true; }
  async saveToFile(cwd: string): Promise<void> { const ids = getNextIds(this.phases); await saveTodoToFile(cwd, { phases: clonePhases(this.phases), nextTaskId: ids.nextTaskId, nextPhaseId: ids.nextPhaseId }); }
  reconstructFromEntries(entries: SessionEntry[]): boolean { let found = false; for (let i = entries.length - 1; i >= 0; i--) { const e = entries[i]; if (e === undefined || e.type !== "message") continue; const m = e.message; if (m.role !== "toolResult") continue; if (m.toolName !== "todos" && m.toolName !== "todo_write") continue; /* A failed call carries no usable phases: recovering them would resurrect a half-applied operation as if it had succeeded. getLatestTodoPhasesFromEntries already guards this; the loader path did not. */ if (m.isError) continue; const d = m.details; if (isObj(d) && Array.isArray(d["phases"])) { this.phases = clonePhases(d["phases"] as TodoPhase[]); const ids = getNextIds(this.phases); this.nextTaskId = ids.nextTaskId; this.nextPhaseId = ids.nextPhaseId; found = true; break; } } return found; }
  addPhase(name: string, tasks?: TodoTaskInput[]): TodoPhase { const phaseId = `phase-NaN`; const { phase, nextTaskId } = buildPhaseFromInput({ name, tasks }, phaseId, this.nextTaskId); this.nextTaskId = nextTaskId; this.phases.push(phase); normalizeInProgress(this.phases); this.notify(); return phase; }
  addTask(phaseId: string, content: string, notes?: string, details?: string): TodoItem | null { const phase = this.phases.find(p => p.id === phaseId); if (phase === undefined) return null; const task: TodoItem = { id: `task-NaN`, content, status: "pending" }; if (notes !== undefined) task.notes = notes; if (details !== undefined) task.details = details; phase.tasks.push(task); normalizeInProgress(this.phases); this.notify(); const last = phase.tasks[phase.tasks.length - 1]; return last ?? null; }
  updateTask(taskId: string, updates: Partial<Pick<TodoItem, "status" | "content" | "notes" | "details">>): TodoItem | null { const task = findTask(this.phases, taskId); if (task === undefined) return null; if (updates.status !== undefined) task.status = updates.status; if (updates.content !== undefined) task.content = updates.content; if (updates.notes !== undefined) task.notes = updates.notes; if (updates.details !== undefined) task.details = updates.details; normalizeInProgress(this.phases); this.notify(); return task; }
  removeTask(taskId: string): boolean { for (const phase of this.phases) { const idx = phase.tasks.findIndex(t => t.id === taskId); if (idx !== -1) { phase.tasks.splice(idx, 1); normalizeInProgress(this.phases); this.notify(); return true; } } return false; }
  replacePhases(phases: TodoPhase[]): void { this.phases = clonePhases(phases); normalizeInProgress(this.phases); const ids = getNextIds(this.phases); this.nextTaskId = ids.nextTaskId; this.nextPhaseId = ids.nextPhaseId; this.notify(); }
  getPhases(): TodoPhase[] { return clonePhases(this.phases); }
  setStorageType(type: "session" | "memory" | "file"): void { this.storageType = type; }
}

// ============================================================================
// Render Functions (Enhanced with backup's formatTodoLine)
// ============================================================================

// BACKUP: formatTodoLine function (adapted for pi-tui Text)
// formatTodoLineExtension unused - removed
function renderTodosCall(args: unknown, theme: Theme): Text {
  const params: ParamsObject = isObj(args) ? args : {};
  const op = params["delete"] !== undefined ? "delete" : params["add_phase"] !== undefined ? "add_phase" : params["add_task"] !== undefined ? "add_task" : params["update"] !== undefined ? "update" : params["remove_task"] !== undefined ? "remove_task" : params["list"] !== undefined ? "list" : "todo";
  const text = `${theme.fg("toolTitle", theme.bold("todos"))} ${theme.fg("muted", op)}`;
  return new Text(text, 0, 0);
}

function renderTaskLine(task: TodoItem, theme: Theme): string {
  const color = task.status === "completed" || task.status === "abandoned" ? "dim" : task.status === "in_progress" ? "accent" : "text";
  const prefix = task.status === "in_progress" ? "→" : task.status === "completed" ? "✓" : task.status === "abandoned" ? "✗" : " ";
  return `${theme.fg(color, `  ${prefix} ${task.id} ${task.content}`)}`;
}

function renderPhase(phase: TodoPhase, expanded: boolean, theme: Theme): string[] {
  const lines: string[] = [];
  if (expanded) {
    for (const task of phase.tasks) {
      lines.push(renderTaskLine(task, theme));
      if (task.status === "in_progress" && task.details !== undefined && task.details.length > 0) {
        for (const line of task.details.split("\n")) lines.push(theme.fg("dim", `    ${line}`));
      }
    }
  } else {
    for (const task of phase.tasks.slice(0, 5)) lines.push(renderTaskLine(task, theme));
    if (phase.tasks.length > 5) lines.push(theme.fg("dim", `  ... ${phase.tasks.length - 5} more`));
  }
  return lines;
}

function renderTodosResult(result: AgentToolResult<TodoToolDetails>, options: { expanded: boolean; isPartial: boolean }, theme: Theme): Text {
  const details = result.details;
  if (details.error !== undefined) return new Text(theme.fg("error", `Error: ${details.error}`), 0, 0);
  if (options.isPartial) return new Text(theme.fg("warning", "Processing..."), 0, 0);

  const phases = details.phases.filter((p) => p.tasks.length > 0);
  const allTasks = phases.flatMap((p) => p.tasks);
  if (allTasks.length === 0) return new Text(theme.fg("dim", "No todos"), 0, 0);

  const lines: string[] = [theme.fg("toolTitle", `Todos: ${allTasks.length} tasks`)];
  phases.forEach(phase => {
    if (phases.length > 1) lines.push(theme.fg("accent", `▼ ${phase.name}`));
    lines.push(...renderPhase(phase, options.expanded, theme));
  });

  return new Text(lines.join("\n"), 0, 0);
}


// ============================================================================
// Helper functions for execute (length compliance)
// ============================================================================

type ParseResult = { p: ParamsObject; errors: string[] } | { p: null; errors: string[] };

function parseAndValidateParams(params: unknown): ParseResult {
  try {
    let p: unknown = params;
    if (typeof params === "string") p = JSON.parse(params);
    if (typeof p !== "object" || p === null) return { p: null, errors: ["Parameters must be an object"] };
    return { p: normalizeParams(p), errors: [] };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return { p: null, errors: [msg] };
  }
}

function getOperationInfo(p: ParamsObject): { op: string | null; errors: string[] } {
  const errors: string[] = [];
  const opCount = countOperations(p);
  if (opCount === 0) errors.push("No operation specified. Use: add_phase, add_task, update, remove_task, delete, or list");
  if (opCount > 1) errors.push("Multiple operations detected. Use only ONE operation per call.");
  const opName = getOperationName(p);
  const op = opName === "unknown" ? null : opName;
  if (op === null) errors.push("No operation. Use: add_phase, add_task, update, remove_task, list");
  return { op, errors };
}

async function applyAndUpdateState(session: TodoSessionState, p: ParamsObject): Promise<{ errors: string[] }> {
  const { phases, nextTaskId, nextPhaseId, errors } = applyOp(
    session.state.phases,
    session.state.nextTaskId,
    session.state.nextPhaseId,
    p
  );
  session.state.phases = phases;
  session.state.nextTaskId = nextTaskId;
  session.state.nextPhaseId = nextPhaseId;
  return { errors };
}

async function persistStateIfNeeded(session: TodoSessionState, ctx: ExtensionContext, op: string, errors: string[]): Promise<void> {
  if (errors.length !== 0 || op === "list") return;
  try {
    const filePath = getProjectTodoFilePath(ctx.cwd);
    await withFileMutationQueue(filePath, async () => { await session.state.saveToFile(ctx.cwd); });
    session.state.setStorageType("file");
  } catch (e: unknown) {
    errors.push(`Save failed: ${e instanceof Error ? e.message : String(e)}`);
    session.state.setStorageType("memory");
  }
}

function formatResultSummary(session: TodoSessionState, errors: string[]): string {
  return formatSummary(session.state.getPhases(), errors);
}

async function maybeSendSystemMessage(api: ExtensionAPI, op: string, summaryText: string): Promise<void> {
  try {
    // sendMessage is a fire-and-forget host call: it returns void, not a
    // Promise, so awaiting it flagged `await-thenable` for no benefit.
    api.sendMessage(
      { customType: "todo_update", content: `[System: Todo ${op}] ${summaryText.split("\n")[0]}`, display: false },
      { triggerTurn: false }
    );
  } catch {}
  return;
}

function buildResult(session: TodoSessionState, errors: string[], summaryText: string): AgentToolResult<TodoToolDetails> {
  const details: TodoToolDetails = { phases: session.state.getPhases(), storage: session.state.storageType };
  if (errors.length > 0) details.error = errors.join("; ");
  return {
    content: [{ type: "text", text: summaryText }],
    details,
    isError: errors.length > 0
  };
}

// ============================================================================
// Tool Factory (with mergeCallAndResult support)
// ============================================================================

async function handleSessionEvent(_event: unknown, ctx: ExtensionContext): Promise<void> {
  const session = getSessionState(ctx), cwd = ctx.cwd, release = await session.mutex.lock();
  try {
    const found = session.state.reconstructFromEntries(ctx.sessionManager.getBranch());
    if (!found) {
      const loaded = await session.state.loadFromFile(cwd);
      if (!loaded) session.state.setStorageType("memory");
    } else {
      session.state.setStorageType("session");
    }
  } finally { release(); }
}

async function executeOrchestration(session: TodoSessionState, params: unknown, ctx: ExtensionContext, api: ExtensionAPI): Promise<AgentToolResult<TodoToolDetails>> {
  const parsed = parseAndValidateParams(params);
  if (parsed.p === null) return buildResult(session, parsed.errors, formatResultSummary(session, parsed.errors));
  const { op, errors: opErrors } = getOperationInfo(parsed.p);
  if (opErrors.length > 0) return buildResult(session, opErrors, formatResultSummary(session, opErrors));
  const { errors: applyErrors } = await applyAndUpdateState(session, parsed.p);
  const allErrors = [...opErrors, ...applyErrors];
  const opStr = op ?? '';
  await persistStateIfNeeded(session, ctx, opStr, allErrors);
  const summaryText = formatResultSummary(session, allErrors);
  if (op !== null && op !== "list" && allErrors.length === 0) await maybeSendSystemMessage(api, opStr, summaryText);
  return buildResult(session, allErrors, summaryText);
}

function createExecuteHandler(api: ExtensionAPI): ToolDefinition<TodoParamsSchema, TodoToolDetails>['execute'] {
  return async (_toolCallId, params, _signal, _onUpdate, ctx) => {
    const session = getSessionState(ctx);
    const release = await session.mutex.lock();
    try { return await executeOrchestration(session, params, ctx, api); } finally { release(); }
  };
}

const TODOS_PROMPT_GUIDELINES = [
  "RULE: Operation is the KEY. todos({ OPERATION: params }), NOT { operation: name, params: {...} }",
  "",
  "TEMPLATES:",
  "• add_phase: todos({ add_phase: { name: 'Phase', tasks: [{ content: 'Task' }] } })",
  "• add_task:  todos({ add_task: { phase: 'phase-1', content: 'Task' } })",
  "  ⚠️ phase must be ID (phase-1), NOT name",
  "• update:    todos({ update: { id: 'task-5', status: 'in_progress' } })",
  "  Batch:    todos({ update: { ids: ['task-1','task-2'], status: 'completed' } })",
  "  status: pending|in_progress|completed|abandoned",
  "• remove_task: todos({ remove_task: { id: 'task-3' } })",
  "• delete: todos({ delete: {} })",
  "• list: todos({ list: {} })",
  "",
  "AUTO-RULES:",
  "• Only ONE task can be 'in_progress' (auto-normalizes others to 'pending')",
  "• Data persists to " + CONFIG_DIR_NAME + "/agent/todos.json",
  "• Use 'details' field only for in_progress context (multiline)",
  "• Task IDs are auto: task-1, task-2... Find them by running todos({ list: {} })"
];

function createTodoTool(api: ExtensionAPI): ToolDefinition<TodoParamsSchema, TodoToolDetails> {
  api.on("session_start", handleSessionEvent);
  api.on("session_tree", handleSessionEvent);
  return {
    name: "todos",
    label: "Todo",
    description: "Complete todo management: add_phase, add_task, update, remove_task, delete, list. Auto-normalizes ONE in_progress task. Persists to " + CONFIG_DIR_NAME + "/agent/todos.json. add_task accepts phase name or ID. update supports batch update via ids array.",
    promptSnippet: "todos({ OPERATION: {...} }). All params are OBJECTS (not JSON strings). Ops: add_phase, add_task, update, remove_task, delete, list.",
    promptGuidelines: TODOS_PROMPT_GUIDELINES,
    // No schema: the operation is the key (see TODOS_PROMPT_GUIDELINES).
    parameters: {},
    execute: createExecuteHandler(api),
    renderCall: renderTodosCall,
    renderResult: renderTodosResult
  };
}

// ============================================================================
// Export
// ============================================================================

export function registerTodosTool(api: ExtensionAPI): void {
  api.registerTool(createTodoTool(api));
}


