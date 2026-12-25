#!/usr/bin/env node
// eslint-disable max-lines
/**
 * Todo Tool - Phase-based task management for LLM
 * - 6 ops: add_phase, add_task, update, remove_task, delete, list
 * - Operation is the KEY (not a field)
 * - Auto-normalizes: only ONE in_progress task at a time
 * - File persistence: ./.piclaw/agent/todos.json
 * - Every function ≤20 lines, complexity ≤10
 */

import { promises as fs } from "node:fs";
import { dirname, join } from "node:path";
import { type TSchema } from "typebox";
import { type ToolDefinition, type ExtensionAPI, type ExtensionContext, type AgentToolResult, type Theme } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Mutex } from "../utils/mutex.js";

const CONFIG_DIR_NAME = ".piclaw";

// ============================================================================
// Types
// ============================================================================

export type TodoStatus = "pending" | "in_progress" | "completed" | "abandoned";

export interface TodoItem {
  id: string;
  content: string;
  status: TodoStatus;
  notes?: string | undefined;
  details?: string | undefined;
}

export interface TodoPhase {
  id: string;
  name: string;
  tasks: TodoItem[];
}

export interface TodoToolDetails {
  phases: TodoPhase[];
  storage: "session" | "memory" | "file";
  error?: string | undefined;
}

export interface TodoFile {
  phases: TodoPhase[];
  nextTaskId: number;
  nextPhaseId: number;
}

interface TodoSessionState {
  phases: TodoPhase[];
  nextTaskId: number;
  nextPhaseId: number;
  loaded: boolean;
}

const FILE_MUTEX = new Mutex();
const sessionStates = new WeakMap<ExtensionContext, TodoSessionState>();

function getFilePath(cwd: string): string { return join(cwd, CONFIG_DIR_NAME, "agent", "todos.json"); }

// ============================================================================
// File I/O
// ============================================================================

async function loadFromFile(cwd: string): Promise<TodoSessionState> {
  const fp = getFilePath(cwd);
  try {
    const raw = await fs.readFile(fp, "utf8");
    const parsed = JSON.parse(raw) as TodoFile;
    const phases: TodoPhase[] = Array.isArray(parsed.phases) ? parsed.phases : [];
    const nextTaskId = typeof parsed.nextTaskId === "number" && parsed.nextTaskId > 0 ? parsed.nextTaskId : 1;
    const nextPhaseId = typeof parsed.nextPhaseId === "number" && parsed.nextPhaseId > 0 ? parsed.nextPhaseId : 1;
    return { phases, nextTaskId, nextPhaseId, loaded: true };
  } catch {
    return { phases: [], nextTaskId: 1, nextPhaseId: 1, loaded: true };
  }
}

async function saveToFile(cwd: string, phases: TodoPhase[], nextTaskId: number, nextPhaseId: number): Promise<void> {
  const fp = getFilePath(cwd);
  const dir = dirname(fp);
  await fs.mkdir(dir, { recursive: true });
  const tmp = fp + `.tmp.${Date.now()}.${process.pid}.json`;
  await fs.writeFile(tmp, JSON.stringify({ phases, nextTaskId, nextPhaseId }, null, 2));
  await fs.rename(tmp, fp);
}

// ============================================================================
// Session state
// ============================================================================

async function getSessionState(ctx: ExtensionContext): Promise<TodoSessionState> {
  let s = sessionStates.get(ctx);
  if (s === undefined) {
    s = await loadFromFile(ctx.cwd);
    sessionStates.set(ctx, s);
  }
  if (!s.loaded) {
    const loaded = await loadFromFile(ctx.cwd);
    s.phases = loaded.phases;
    s.nextTaskId = loaded.nextTaskId;
    s.nextPhaseId = loaded.nextPhaseId;
    s.loaded = true;
    sessionStates.set(ctx, s);
  }
  return s;
}

// ============================================================================
// Helpers
// ============================================================================

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function getStr(obj: Record<string, unknown>, key: string): string | undefined {
  const v = obj[key];
  return typeof v === "string" ? v : undefined;
}

function isStatus(s: string): s is TodoStatus {
  return ["pending", "in_progress", "completed", "abandoned"].includes(s);
}

function findTask(phases: TodoPhase[], id: string): TodoItem | undefined {
  for (const phase of phases) {
    const task = phase.tasks.find(t => t.id === id);
    if (task !== undefined) return task;
  }
  return undefined;
}

function findPhase(phases: TodoPhase[], idOrName: string): TodoPhase | undefined {
  return phases.find(p => p.id === idOrName || p.name === idOrName);
}

function nextIds(phases: TodoPhase[]): { nextTaskId: number; nextPhaseId: number } {
  let maxTask = 0; let maxPhase = 0;
  for (const phase of phases) {
    const m = /^phase-(\d+)$/.exec(phase.id);
    if (m) { const v = parseInt(m[1]!, 10); if (Number.isFinite(v) && v > maxPhase) maxPhase = v; }
    for (const task of phase.tasks) {
      const m2 = /^task-(\d+)$/.exec(task.id);
      if (m2) { const v = parseInt(m2[1]!, 10); if (Number.isFinite(v) && v > maxTask) maxTask = v; }
    }
  }
  return { nextTaskId: maxTask + 1, nextPhaseId: maxPhase + 1 };
}

function normalizeInProgress(phases: TodoPhase[]): void {
  const all = phases.flatMap(p => p.tasks);
  if (all.length === 0) return;
  const inProg = all.filter(t => t.status === "in_progress");
  // Đảm bảo tối đa 1 task đang in_progress; các task còn lại giữ trạng thái ban đầu.
  if (inProg.length > 1) for (const t of inProg.slice(1)) t.status = "pending";
}

// ============================================================================
// Parameter normalization: exactly 1 operation key
// ============================================================================

const OPS = ["add_phase", "add_task", "update", "remove_task", "delete", "list"] as const;

function countOps(p: Record<string, unknown>): number {
  return OPS.filter(k => k in p).length;
}

function getOpName(p: Record<string, unknown>): string | null {
  for (const k of OPS) if (k in p) return k;
  return null;
}

function normalizeParams(p: unknown): Record<string, unknown> | null {
  try {
    if (typeof p === "string") p = JSON.parse(p);
    if (!isObj(p)) return null;
    const obj = p as Record<string, unknown>;
    const hasRealOp = OPS.some((k) => k in obj);
    if (hasRealOp) return obj;
    const op = getStr(obj, "operation");
    const opParams = obj["params"];
    if (op !== undefined && isObj(opParams)) {
      return { [op]: opParams };
    }
    return obj;
  } catch { return null; }
}

// ============================================================================
// Operation handlers (each ≤20 lines)
// ============================================================================

function handleAddPhase(phases: TodoPhase[], op: Record<string, unknown>, nextTaskId: number, nextPhaseId: number): { phases: TodoPhase[]; nextTaskId: number; nextPhaseId: number; errors: string[] } {
  const errors: string[] = [];
  const name = getStr(op, "name");
  if (name === undefined) { errors.push("add_phase.name phải là chuỗi"); return { phases, nextTaskId, nextPhaseId, errors }; }
  const tasksRaw = op["tasks"];
  const tasks = parseTasks(tasksRaw, nextTaskId);
  const { id: phaseId, nextPhaseId: npid } = makePhaseId(nextPhaseId);
  phases.push({ id: phaseId, name, tasks: tasks.items });
  normalizeInProgress(phases);
  const { nextTaskId: ntid } = nextIds(phases);
  return { phases, nextTaskId: ntid, nextPhaseId: npid, errors };
}

function parseTasks(tasksRaw: unknown, baseId: number): { items: TodoItem[]; nextId: number } {
  const items: TodoItem[] = [];
  let nextId = baseId;
  if (!Array.isArray(tasksRaw)) return { items, nextId };
  for (const t of tasksRaw) {
    if (!isObj(t)) continue;
    const content = getStr(t, "content") ?? "";
    const statusStr = getStr(t, "status");
    const status = statusStr !== undefined && isStatus(statusStr) ? statusStr : "pending";
    items.push({ id: `task-${nextId++}`, content, status, notes: getStr(t, "notes"), details: getStr(t, "details") });
  }
  return { items, nextId };
}

function makePhaseId(nextPhaseId: number): { id: string; nextPhaseId: number } {
  const id = `phase-${nextPhaseId}`;
  return { id, nextPhaseId: nextPhaseId + 1 };
}

function handleAddTask(phases: TodoPhase[], op: Record<string, unknown>, nextTaskId: number): { phases: TodoPhase[]; nextTaskId: number; errors: string[] } {
  const errors: string[] = [];
  const phaseRef = getStr(op, "phase");
  if (phaseRef === undefined) { errors.push("add_task.phase phải là chuỗi"); return { phases, nextTaskId, errors }; }
  const content = getStr(op, "content");
  if (content === undefined) { errors.push("add_task.content phải là chuỗi"); return { phases, nextTaskId, errors }; }
  const target = findPhase(phases, phaseRef);
  if (target === undefined) { errors.push(`Phase "${phaseRef}" không tìm thấy`); return { phases, nextTaskId, errors }; }
  target.tasks.push({ id: `task-${nextTaskId}`, content, status: "pending", notes: getStr(op, "notes"), details: getStr(op, "details") });
  normalizeInProgress(phases);
  return { phases, nextTaskId: nextTaskId + 1, errors };
}

function handleUpdate(phases: TodoPhase[], op: Record<string, unknown>, errors: string[]): { phases: TodoPhase[]; errors: string[] } {
  const taskIds = resolveTaskIds(op, errors);
  if (taskIds === null) return { phases, errors };
  for (const taskId of taskIds) {
    const task = findTask(phases, taskId);
    if (task === undefined) { errors.push(`Task "${taskId}" không tìm thấy`); continue; }
    applyTaskUpdates(task, op, errors);
  }
  normalizeInProgress(phases);
  return { phases, errors };
}

function resolveTaskIds(op: Record<string, unknown>, errors: string[]): string[] | null {
  if (!isObj(op)) { errors.push("update phải là đối tượng"); return null; }
  const ids = op["ids"];
  if (Array.isArray(ids)) return ids.filter((id): id is string => typeof id === "string");
  const id = getStr(op, "id");
  if (id !== undefined) return [id];
  errors.push("update phải có 'id' (chuỗi) hoặc 'ids' (mảng chuỗi)");
  return null;
}

function applyTaskUpdates(task: TodoItem, op: Record<string, unknown>, errors: string[]): void {
  const statusVal = getStr(op, "status");
  if (statusVal !== undefined) {
    if (isStatus(statusVal)) task.status = statusVal;
    else errors.push(`Trạng thái không hợp lệ: ${statusVal}`);
  }
  const content = getStr(op, "content");
  if (content !== undefined) task.content = content;
  const notes = getStr(op, "notes");
  if (notes !== undefined) task.notes = notes;
  const details = getStr(op, "details");
  if (details !== undefined) task.details = details;
}

function handleRemoveTask(phases: TodoPhase[], op: Record<string, unknown>): { phases: TodoPhase[]; errors: string[] } {
  const errors: string[] = [];
  const id = getStr(op, "id");
  if (!id) { errors.push("remove_task.id phải là chuỗi"); return { phases, errors }; }
  let removed = false;
  for (const phase of phases) {
    const idx = phase.tasks.findIndex(t => t.id === id);
    if (idx !== -1) { phase.tasks.splice(idx, 1); removed = true; break; }
  }
  if (!removed) errors.push(`Task "${id}" không tìm thấy`);
  normalizeInProgress(phases);
  return { phases, errors };
}

function handleDelete(): { phases: TodoPhase[]; errors: string[] } {
  return { phases: [], errors: [] };
}

function handleList(phases: TodoPhase[]): { phases: TodoPhase[]; errors: string[] } {
  return { phases, errors: [] };
}

// ============================================================================
// Apply single op
// ============================================================================

function applyOp(state: TodoSessionState, p: Record<string, unknown>): { errors: string[] } {
  const errors: string[] = [];
  const op = getOpName(p);
  if (op === null) { errors.push("Không có operation. Dùng: add_phase, add_task, update, remove_task, delete, list"); return { errors }; }
  const opParams = isObj(p[op]) ? (p[op] as Record<string, unknown>) : {};

  if (op === "add_phase") {
    const { phases, nextTaskId, nextPhaseId, errors: e } = handleAddPhase(state.phases, opParams, state.nextTaskId, state.nextPhaseId);
    state.phases = phases; state.nextTaskId = nextTaskId; state.nextPhaseId = nextPhaseId; errors.push(...e);
  } else if (op === "add_task") {
    const { phases, nextTaskId, errors: e } = handleAddTask(state.phases, opParams, state.nextTaskId);
    state.phases = phases; state.nextTaskId = nextTaskId; errors.push(...e);
  } else if (op === "update") {
    const { phases, errors: e } = handleUpdate(state.phases, opParams, errors);
    state.phases = phases; errors.push(...e);
  } else if (op === "remove_task") {
    const { phases, errors: e } = handleRemoveTask(state.phases, opParams);
    state.phases = phases; errors.push(...e);
  } else if (op === "delete") {
    const { phases, errors: e } = handleDelete();
    state.phases = phases; state.nextTaskId = 1; state.nextPhaseId = 1; errors.push(...e);
  } else if (op === "list") {
    const { phases, errors: e } = handleList(state.phases);
    state.phases = phases; errors.push(...e);
  }

  return { errors };
}

// ============================================================================
// Render
// ============================================================================

function renderItem(item: TodoItem): string {
  const mark = item.status === "completed" ? "✓" : item.status === "in_progress" ? "→" : item.status === "abandoned" ? "✗" : " ";
  const extra = item.details ? `\n      ${item.details}` : "";
  return `  ${mark} ${item.id} ${item.content} [${item.status}]${extra}`;
}

function formatSummary(phases: TodoPhase[], errors: string[]): string {
  const allTasks = phases.flatMap(p => p.tasks);
  if (allTasks.length === 0) return errors.length ? `Lỗi: ${errors.join("; ")}` : "Danh sách todo trống.";
  const pending = allTasks.filter(i => i.status === "pending" || i.status === "in_progress").length;
  const done = allTasks.filter(i => i.status === "completed").length;
  const lines = [`✅ Todo: ${pending} còn lại, ${done} đã hoàn thành.`];
  if (errors.length) lines.unshift(`⚠️ Lỗi: ${errors.join("; ")}`);
  lines.push("");
  for (const phase of phases) {
    lines.push(`▼ ${phase.name}`);
    lines.push(...phase.tasks.map(renderItem));
  }
  return lines.join("\n");
}

// ============================================================================
// Tool factory
// ============================================================================

// The operation is the KEY, so there is no field schema — the guidelines are the contract.
const PARAMETERS = {} as unknown as TSchema;

function createExecuteHandler(_api: ExtensionAPI): ToolDefinition<typeof PARAMETERS, TodoToolDetails>['execute'] {
  return async (_id, params, _signal, _onUpdate, ctx) => {
    const release = await FILE_MUTEX.lock();
    try {
      const session = await getSessionState(ctx);
      const p = normalizeParams(params);
      if (p === null) {
        return { content: [{ type: "text", text: "Tham số phải là đối tượng (object)" }], details: { phases: session.phases, storage: "memory" }, isError: true };
      }

      const opCount = countOps(p);
      if (opCount === 0) {
        return { content: [{ type: "text", text: "Chưa chỉ định operation. Dùng: add_phase, add_task, update, remove_task, delete, list" }], details: { phases: session.phases, storage: "memory" }, isError: true };
      }
      if (opCount > 1) {
        return { content: [{ type: "text", text: "Chỉ được 1 operation mỗi call" }], details: { phases: session.phases, storage: "memory" }, isError: true };
      }

      const { errors } = applyOp(session, p);
      const opName = getOpName(p) ?? "";

      if (errors.length === 0 && opName !== "list") {
        try { await saveToFile(ctx.cwd, session.phases, session.nextTaskId, session.nextPhaseId); } catch (e) {
          errors.push(`Lưu file thất bại: ${e instanceof Error ? e.message : String(e)}`);
        }
      }

      const text = formatSummary(session.phases, errors);
      return {
        content: [{ type: "text", text }],
        details: { phases: session.phases, storage: "memory", error: errors.length ? errors.join("; ") : undefined },
        isError: errors.length > 0,
      };
    } finally { release(); }
  };
}

function renderTodosCall(args: unknown, theme: Theme): Text {
  const p = isObj(args) ? args : {};
  const op = getOpName(p) ?? "todo";
  return new Text(`${theme.fg("toolTitle", theme.bold("todos"))} ${theme.fg("muted", op)}`, 0, 0);
}

function renderTodosResult(result: AgentToolResult<TodoToolDetails>, _opts: { expanded: boolean; isPartial: boolean }, theme: Theme): Text {
  if (result.details.error) return new Text(theme.fg("error", `Lỗi: ${result.details.error}`), 0, 0);
  const phases = result.details.phases;
  const allTasks = phases.flatMap(p => p.tasks);
  if (!allTasks.length) return new Text(theme.fg("dim", "Không có todo nào"), 0, 0);
  const lines = [`Todo: ${allTasks.length} task`];
  for (const phase of phases) {
    lines.push(`▼ ${phase.name}`);
    lines.push(...phase.tasks.map(renderItem));
  }
  return new Text(lines.join("\n"), 0, 0);
}

// ============================================================================
// Prompt snippet & guide
// ============================================================================

export const TODOS_PROMPT_SNIPPET = `
todos({ OPERATION: { ... } })   // khuyên dùng: operation là KEY
todos({ operation: '...', params: { ... } })  // cũng được
Operation là KEY hoặc trường operation. Chỉ 1 operation mỗi call.
Ops: add_phase, add_task, update, remove_task, delete, list
Ví dụ: todos({ add_phase: { name: "Phase 1", tasks: [{ content: "Task 1" }] } })
`;

export const TODOS_PROMPT_GUIDE_VI = `
# HƯỚNG DẪN DÙNG CÔNG CỤ TODOS (tiếng Việt)

## QUY TẮC VẰNG

1. **Có 2 cách gọi, chọn cách nào cũng được:**
   - Cách A (khuyên dùng): operation là KEY.
     **Operation is the KEY** — the operation name is the object key, not a field.
     DÚNG: todos({ add_phase: { name: "Phase 1" } })
   - Cách B: operation là trường 'operation' + 'params'.
     DÚNG: todos({ operation: "add_phase", params: { name: "Phase 1" } })

2. **Mỗi lần gọi chỉ được 1 operation.**

3. **Tất cả giá trị là object**, không phải chuỗi JSON.

4. **ID tự sinh** định dạng 'phase-1', 'phase-2', 'task-1', 'task-2', …

## CÁC OPERATION

### 1. add_phase — Thêm阶段 mới
todos({ add_phase: { name: "Tên giai đoạn", tasks?: [{ content: "Nội dung", status?: "pending"|"in_progress"|"completed"|"abandoned" }] } })

### 2. add_task — Thêm task vào giai đoạn
todos({ add_task: { phase: "phase-1", content: "Nội dung công việc", notes?: "...", details?: "..." } })

### 3. update — Cập nhật task
todos({ update: { id: "task-1", status?: "completed", content?: "...", notes?: "...", details?: "..." } })
todos({ update: { ids: ["task-1","task-2"], status: "completed" } })

### 4. remove_task — Xóa task
todos({ remove_task: { id: "task-1" } })

### 5. delete — Xóa sạch
todos({ delete: {} })

### 6. list — Xem danh sách
todos({ list: {} })

---

- Chỉ 1 task có thể 'in_progress' (tự động chuẩn hóa)
- Dữ liệu lưu vào ./.piclaw/agent/todos.json
`;

function createTodoTool(api: ExtensionAPI): ToolDefinition<typeof PARAMETERS, TodoToolDetails> {
  return {
    name: "todos",
    label: "Todo",
    description:
      "Quản lý todo theo giai đoạn: add_phase, add_task, update, remove_task, delete, list. 1 operation mỗi call. ID tự sinh (phase-1, task-1, …).",
    promptSnippet: TODOS_PROMPT_SNIPPET,
    promptGuidelines: TODOS_PROMPT_GUIDE_VI.split("\n"),
    parameters: PARAMETERS,
    execute: createExecuteHandler(api),
    renderCall: renderTodosCall,
    renderResult: renderTodosResult,
  };
}

export function registerTodosTool(api: ExtensionAPI): void {
  api.registerTool(createTodoTool(api));
}
