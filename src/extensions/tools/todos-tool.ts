#!/usr/bin/env node
// eslint-disable max-lines
/**
 * Simple Todo Tool - Dễ dùng cho LLM
 * - 5 ops: add, list, update, remove, clear
 * - Operation là KEY (không phải field)
 * - Chỉ 1 op mỗi call
 * - Tự sinh ID (task-1, task-2, ...)
 * - Lưu file: ./.piclaw/agent/todos.json
 * - State persist qua các lần gọi qua file + Mutex toàn cục
 */

import { promises as fs } from "node:fs";
import { dirname, join } from "node:path";
import { Type } from "typebox";
import { type ToolDefinition, type ExtensionAPI, type ExtensionContext, type AgentToolResult, type Theme } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Mutex } from "../utils/mutex.js";
const CONFIG_DIR_NAME = ".piclaw";

// ============================================================================
// Types (đơn giản)
// ============================================================================

export type TodoStatus = "pending" | "in_progress" | "completed" | "abandoned";

export interface TodoItem {
  id: string;
  content: string;
  status: TodoStatus;
  notes?: string | undefined;
  details?: string | undefined;
}

export interface TodoFile {
  items: TodoItem[];
  nextId: number;
}

export interface TodoToolDetails {
  items: TodoItem[];
  storage: "session" | "memory" | "file";
  error?: string | undefined;
}

interface TodoSessionState {
  items: TodoItem[];
  nextId: number;
  loaded: boolean;
}

// Mutex toàn cục (singleton) dùng cho tất cả session — tránh race condition
// khi nhiều lần gọi song song ghi cùng file .piclaw/agent/todos.json
const FILE_MUTEX = new Mutex();

const sessionStates = new WeakMap<ExtensionContext, TodoSessionState>();

function getFilePath(cwd: string): string { return join(cwd, CONFIG_DIR_NAME, "agent", "todos.json"); }

async function loadFromFile(cwd: string): Promise<TodoSessionState> {
  const fp = getFilePath(cwd);
  try {
    const raw = await fs.readFile(fp, "utf8");
    const parsed = JSON.parse(raw) as TodoFile;
    const items: TodoItem[] = Array.isArray(parsed.items) ? parsed.items : [];
    const nextId = typeof parsed.nextId === "number" && parsed.nextId > 0 ? parsed.nextId : items.length + 1;
    return { items, nextId, loaded: true };
  } catch {
    // File chưa tồn tại hoặc hỏng → bắt đầu từ trạng thái rỗng
    return { items: [], nextId: 1, loaded: true };
  }
}

async function saveToFile(cwd: string, items: TodoItem[], nextId: number): Promise<void> {
  const fp = getFilePath(cwd);
  const dir = dirname(fp);
  await fs.mkdir(dir, { recursive: true });
  const tmp = fp + `.tmp.${Date.now()}.${process.pid}.json`;
  await fs.writeFile(tmp, JSON.stringify({ items, nextId }, null, 2));
  await fs.rename(tmp, fp);
}

// ============================================================================
// Session state (gắn vào ExtensionContext, nhưng nội dung được load/lưu file)
// ============================================================================

async function getSessionState(ctx: ExtensionContext): Promise<TodoSessionState> {
  let s = sessionStates.get(ctx);
  if (s === undefined) {
    s = await loadFromFile(ctx.cwd);
    sessionStates.set(ctx, s);
  }
  if (!s.loaded) {
    const loaded = await loadFromFile(ctx.cwd);
    s.items = loaded.items;
    s.nextId = loaded.nextId;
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

const MAX_CONTENT_LENGTH = 120;
function truncateContent(s: string): string {
  return s.length > MAX_CONTENT_LENGTH ? s.slice(0, MAX_CONTENT_LENGTH) : s;
}

// ============================================================================
// Parameter normalization: chỉ cho 1 operation key
// ============================================================================

const OPS = ["add", "list", "update", "remove", "clear"] as const;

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
// Apply single op
// ============================================================================

function applyAddOp(state: TodoSessionState, opParams: Record<string, unknown>): { errors: string[] } {
  const errors: string[] = [];
  const content = getStr(opParams, "content");
  if (!content) { errors.push("add.content phải là chuỗi"); return { errors }; }
  const statusStr = getStr(opParams, "status");
  if (statusStr !== undefined && !isStatus(statusStr)) {
    errors.push("add.status phải là một trong: pending, in_progress, completed, abandoned");
    return { errors };
  }
  const status: TodoStatus = statusStr ?? "pending";
  state.items.push({ id: `task-${state.nextId++}`, content: truncateContent(content), status, notes: getStr(opParams, "notes"), details: getStr(opParams, "details") });
  return { errors };
}

function applyUpdateOp(state: TodoSessionState, opParams: Record<string, unknown>): { errors: string[] } {
  const errors: string[] = [];
  const id = getStr(opParams, "id");
  if (!id) { errors.push("update.id phải là chuỗi (ví dụ 'task-1')"); return { errors }; }
  const item = state.items.find(i => i.id === id);
  if (!item) { errors.push(`Không tìm thấy task "${id}"`); return { errors }; }
  const content = getStr(opParams, "content");
  if (content) item.content = truncateContent(content);
  const statusStr = getStr(opParams, "status");
  if (statusStr !== undefined && !isStatus(statusStr)) {
    errors.push("update.status phải là một trong: pending, in_progress, completed, abandoned");
    return { errors };
  }
  if (statusStr) item.status = statusStr;
  const notes = getStr(opParams, "notes");
  if (notes !== undefined) item.notes = notes;
  const details = getStr(opParams, "details");
  if (details !== undefined) item.details = details;
  return { errors };
}

function applyRemoveOp(state: TodoSessionState, opParams: Record<string, unknown>): { errors: string[] } {
  const errors: string[] = [];
  const id = getStr(opParams, "id");
  if (!id) { errors.push("remove.id phải là chuỗi"); return { errors }; }
  const idx = state.items.findIndex(i => i.id === id);
  if (idx === -1) { errors.push(`Không tìm thấy task "${id}"`); return { errors }; }
  state.items.splice(idx, 1);
  return { errors };
}

function applyClearOp(state: TodoSessionState): { errors: string[] } {
  state.items = [];
  state.nextId = 1;
  return { errors: [] };
}

function applyOp(state: TodoSessionState, p: Record<string, unknown>): { errors: string[] } {
  const errors: string[] = [];
  const op = getOpName(p);
  if (op === null) { errors.push("Không có operation"); return { errors }; }
  const opParams = isObj(p[op]) ? (p[op] as Record<string, unknown>) : {};

  if (op === "add") return applyAddOp(state, opParams);
  if (op === "list") return { errors };
  if (op === "update") return applyUpdateOp(state, opParams);
  if (op === "remove") return applyRemoveOp(state, opParams);
  if (op === "clear") return applyClearOp(state);

  errors.push("Không có operation. Dùng: add, list, update, remove, clear");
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

function formatSummary(items: TodoItem[], errors: string[]): string {
  if (items.length === 0) return errors.length ? `Lỗi: ${errors.join("; ")}` : "Danh sách todo trống.";
  const pending = items.filter(i => i.status === "pending" || i.status === "in_progress").length;
  const done = items.filter(i => i.status === "completed").length;
  const lines = [`✅ Todo: ${pending} còn lại, ${done} đã hoàn thành.`];
  if (errors.length) lines.unshift(`⚠️ Lỗi: ${errors.join("; ")}`);
  lines.push("");
  lines.push(...items.map(renderItem));
  return lines.join("\n");
}

// ============================================================================
// Tool factory
// ============================================================================

const PARAMETERS = Type.Object({
  add: Type.Optional(Type.Object({ content: Type.String(), status: Type.Optional(Type.String()), notes: Type.Optional(Type.String()), details: Type.Optional(Type.String()) })),
  list: Type.Optional(Type.Object({})),
  update: Type.Optional(Type.Object({ id: Type.String(), content: Type.Optional(Type.String()), status: Type.Optional(Type.String()), notes: Type.Optional(Type.String()), details: Type.Optional(Type.String()) })),
  remove: Type.Optional(Type.Object({ id: Type.String() })),
  clear: Type.Optional(Type.Object({})),
});

type TodoContent = { type: "text"; text: string };

function invalidParamsResult(session: TodoSessionState): { content: TodoContent[]; details: TodoToolDetails; isError: boolean } {
  return { content: [{ type: "text", text: "Tham số phải là đối tượng (object)" }], details: { items: session.items, storage: "memory" }, isError: true };
}

function noOpResult(session: TodoSessionState): { content: TodoContent[]; details: TodoToolDetails; isError: boolean } {
  return { content: [{ type: "text", text: "Chưa chỉ định operation. Dùng: add, list, update, remove, clear" }], details: { items: session.items, storage: "memory" }, isError: true };
}

function multiOpResult(session: TodoSessionState): { content: TodoContent[]; details: TodoToolDetails; isError: boolean } {
  return { content: [{ type: "text", text: "Chỉ được 1 operation mỗi call" }], details: { items: session.items, storage: "memory" }, isError: true };
}

function buildTodoResult(session: TodoSessionState, errors: string[]): { content: TodoContent[]; details: TodoToolDetails; isError: boolean } {
  const text = formatSummary(session.items, errors);
  return {
    content: [{ type: "text", text }],
    details: { items: session.items, storage: "memory", error: errors.length ? errors.join("; ") : undefined },
    isError: errors.length > 0,
  };
}

function shouldSaveAfterOp(opName: string, errors: string[]): boolean {
  return errors.length === 0 && opName !== "list";
}

function createExecuteHandler(_api: ExtensionAPI): ToolDefinition<typeof PARAMETERS, TodoToolDetails>['execute'] {
  return async (_id, params, _signal, _onUpdate, ctx) => {
    const release = await FILE_MUTEX.lock();
    try {
      const session = await getSessionState(ctx);
      const p = normalizeParams(params);
      if (p === null) return invalidParamsResult(session);

      const opCount = countOps(p);
      if (opCount === 0) return noOpResult(session);
      if (opCount > 1) return multiOpResult(session);

      const { errors } = applyOp(session, p);
      const opName = getOpName(p) ?? "";

      if (shouldSaveAfterOp(opName, errors)) {
        try { await saveToFile(ctx.cwd, session.items, session.nextId); } catch (e) {
          errors.push(`Lưu file thất bại: ${e instanceof Error ? e.message : String(e)}`);
        }
      }

      return buildTodoResult(session, errors);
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
  const items = result.details.items;
  if (!items.length) return new Text(theme.fg("dim", "Không có todo nào"), 0, 0);
  const lines = [`Todo: ${items.length} task`, ...items.map(renderItem)];
  return new Text(lines.join("\n"), 0, 0);
}

// ============================================================================
// Prompt snippet & guide (tiếng Việt) — LLM đọc là dùng được ngay
// ============================================================================

export const TODOS_PROMPT_SNIPPET = `
todos({ OPERATION: { ... } })   // khuyên dùng: operation là KEY
todos({ operation: '...', params: { ... } })  // cũng được
Operation là KEY hoặc trường operation. Chỉ 1 operation mỗi call.
Ops: add, list, update, remove, clear
Ví dụ: todos({ add: { content: "Viết code" } })
`;

export const TODOS_PROMPT_GUIDE_VI = `
# HƯỚNG DẪN DÙNG CÔNG CỤ TODOS (tiếng Việt)

## QUY TẮC VẰNG (bắt buộc đọc trước khi gọi)

1. **Có 2 cách gọi, chọn cách nào cũng được:**
   - Cách A (khuyên dùng): operation là KEY.
     DÚNG: todos({ add: { content: "Viết code" } })
   - Cách B: operation là trường 'operation' + 'params'.
     DÚNG: todos({ operation: "add", params: { content: "Viết code" } })
   Tool tự chuẩn hóa về cách A bên trong.

2. **Mỗi lần gọi chỉ được 1 operation.**
   DÚNG: 1 call = 1 operation (add HOẶC list HOẶC update…)
   SAI: 1 call chứa đồng thời add và list.

3. **Tất cả giá trị là object**, không phải chuỗi JSON.

4. **ID tự sinh** định dạng 'task-1', 'task-2', … Dùng 'list' để xem id của từng task.

5. Danh sách được lưu vào './.piclaw/agent/todos.json'.

---

## CÁC OPERATION

### 1. add — Thêm task mới
todos({ add: { content: "Nội dung công việc", status?: "pending"|"in_progress"|"completed"|"abandoned", notes?: "ghi chú", details?: "chi tiết" } })

- content (bắt buộc): mô tả công việc.
- status (tùy chọn): mặc định là "pending".
- notes, details (tùy chọn): thông tin bổ sung.

Ví dụ: todos({ add: { content: "Đọc tài liệu API", status: "pending" } })

### 2. list — Xem danh sách todo
todos({ list: {} })

- Trả về toàn bộ task đã thêm, kèm id, nội dung, trạng thái.
- Dùng để lấy id trước khi gọi update hoặc remove.

Ví dụ: todos({ list: {} })

### 3. update — Cập nhật task
todos({ update: { id: "task-1", content?: "nội dung mới", status?: "completed", notes?: "...", details?: "..." } })

- id (bắt buộc): định dạng 'task-1', 'task-2'…
- Các trường còn lại tùy chọn; chỉ cập nhật những trường bạn cung cấp.

Ví dụ: todos({ update: { id: "task-1", status: "completed" } })
Ví dụ: todos({ update: { id: "task-2", content: "Sửa lại giao diện" } })

### 4. remove — Xóa task
todos({ remove: { id: "task-1" } })

- id (bắt buộc): định dạng 'task-1', 'task-2'…

Ví dụ: todos({ remove: { id: "task-3" } })

### 5. clear — Xóa sạch toàn bộ
todos({ clear: {} })

- Xóa tất cả task, reset id về 1.

Ví dụ: todos({ clear: {} })

---

## VÍ DỤ THỰC TẾ

todos({ add: { content: "Khởi tạo dự án", status: "in_progress" } })
todos({ add: { content: "Viết component", status: "pending" } })
todos({ list: {} })
todos({ update: { id: "task-1", status: "completed" } })
todos({ remove: { id: "task-2" } })
todos({ clear: {} })

---

## LƯU Ý

- Chỉ 1 operation mỗi call. Gọi 2 operation cùng lúc sẽ báo lỗi.
- Nếu quên id của task, hãy gọi 'todos({ list: {} })' trước.
- ID được tự động gán, không cần bạn tự chọn.
- Nếu tool báo lỗi, đọc lại thông báo và sửa đối số theo quy tắc trên.
`;

function createTodoTool(api: ExtensionAPI): ToolDefinition<typeof PARAMETERS, TodoToolDetails> {
  return {
    name: "todos",
    label: "Todo",
    description:
      "Quản lý todo: thêm, xem, sửa, xóa, xóa sạch. 1 operation mỗi call. ID tự sinh (task-1, …).",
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
