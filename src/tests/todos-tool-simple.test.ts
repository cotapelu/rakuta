import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerTodosTool } from "../extensions/tools/todos-tool.js";

function makeTool(handlers: Record<string, Array<(e: unknown, c: unknown) => void>>): any {
  const tools: any[] = [];
  const api = {
    registerTool: (t: any) => tools.push(t),
    on: (event: string, fn: any) => { (handlers[event] ??= []).push(fn); },
    sendMessage: () => {},
  };
  registerTodosTool(api as any);
  return tools.find((t) => t.name === "todos");
}

let cwd: string;
let context: any;
let handlers: Record<string, Array<(e: unknown, c: unknown) => void>>;
let tool: any;

function newSession(): void {
  for (const fn of handlers.session_start ?? []) fn({}, context);
  for (const fn of handlers.session_tree ?? []) fn({}, context);
}

async function run(params: any): Promise<any> {
  return tool.execute("call-1", params, undefined, undefined, context);
}

function allTasks(details: any) { return (details?.phases ?? []).flatMap((p: any) => p.tasks); }

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "todos-simple-test-"));
  handlers = {};
  context = { cwd, sessionManager: { getBranch: () => [] } };
  tool = makeTool(handlers);
  newSession();
});

afterEach(() => { rmSync(cwd, { recursive: true, force: true }); });

describe("add_phase", () => {
  it("thêm phase và sinh id task tự động", async () => {
    const r = await run({ add_phase: { name: "P1", tasks: [{ content: "Viết code" }] } });
    expect(r.isError).toBe(false);
    expect(allTasks(r.details)).toHaveLength(1);
    expect(allTasks(r.details)[0]).toMatchObject({ id: "task-1", content: "Viết code", status: "pending" });
  });

  it("tùy chọn status khi thêm task trong phase", async () => {
    const r = await run({ add_phase: { name: "P1", tasks: [{ content: "Làm xong", status: "completed" }] } });
    expect(allTasks(r.details)[0].status).toBe("completed");
  });

  it("từ chối nếu thiếu name", async () => {
    const r = await run({ add_phase: {} as any });
    expect(r.isError).toBe(true);
  });

  it("add_task vào phase", async () => {
    await run({ add_phase: { name: "P1" } });
    const r = await run({ add_task: { phase: "phase-1", content: "Task B" } });
    expect(r.isError).toBe(false);
    expect(allTasks(r.details)).toHaveLength(1);
    expect(allTasks(r.details)[0].content).toBe("Task B");
  });

  it("từ chối add_task nếu thiếu phase", async () => {
    const r = await run({ add_task: { content: "X" } as any });
    expect(r.isError).toBe(true);
    expect(r.details.error).toContain("phase");
  });

  it("từ chối add_task nếu thiếu content", async () => {
    await run({ add_phase: { name: "P1" } });
    const r = await run({ add_task: { phase: "phase-1" } as any });
    expect(r.isError).toBe(true);
  });
});

describe("list", () => {
  it("trả về danh sách trống khi chưa có task", async () => {
    const r = await run({ list: {} });
    expect(r.isError).toBe(false);
    expect(allTasks(r.details)).toEqual([]);
  });

  it("liệt kê tất cả task với id và trạng thái", async () => {
    await run({ add_phase: { name: "P1", tasks: [{ content: "task A" }, { content: "task B" }] } });
    const r = await run({ list: {} });
    const texts = allTasks(r.details).map((t: any) => t.content);
    expect(texts).toEqual(["task A", "task B"]);
  });
});

describe("update", () => {
  beforeEach(async () => {
    await run({ add_phase: { name: "P1", tasks: [{ content: "A" }, { content: "B" }] } });
  });

  it("cập nhật status", async () => {
    const r = await run({ update: { id: "task-1", status: "completed" } });
    expect(r.isError).toBe(false);
    expect(allTasks(r.details)[0].status).toBe("completed");
  });

  it("cập nhật content", async () => {
    const r = await run({ update: { id: "task-2", content: "B mới" } });
    expect(allTasks(r.details)[1].content).toBe("B mới");
  });

  it("cập nhật notes và details", async () => {
    const r = await run({ update: { id: "task-1", notes: "ghi chú", details: "chi tiết" } });
    expect(r.isError).toBe(false);
    expect(allTasks(r.details)[0].notes).toBe("ghi chú");
    expect(allTasks(r.details)[0].details).toBe("chi tiết");
  });

  it("từ chối status không hợp lệ khi update", async () => {
    const r = await run({ update: { id: "task-1", status: "invalid_status_123" } });
    expect(r.isError).toBe(true);
    expect(r.details.error).toContain("không hợp lệ");
  });

  it("từ chối nếu thiếu id", async () => {
    const r = await run({ update: { status: "completed" } });
    expect(r.isError).toBe(true);
  });

  it("từ chối id không tồn tại", async () => {
    const r = await run({ update: { id: "task-99", status: "completed" } });
    expect(r.isError).toBe(true);
  });
});

describe("remove_task", () => {
  beforeEach(async () => {
    await run({ add_phase: { name: "P1", tasks: [{ content: "A" }, { content: "B" }] } });
  });

  it("xóa task theo id", async () => {
    const r = await run({ remove_task: { id: "task-1" } });
    expect(r.isError).toBe(false);
    expect(allTasks(r.details).map((t: any) => t.id)).toEqual(["task-2"]);
  });

  it("từ chối nếu thiếu id", async () => {
    const r = await run({ remove_task: {} });
    expect(r.isError).toBe(true);
  });

  it("từ chối id không tồn tại", async () => {
    const r = await run({ remove_task: { id: "task-99" } });
    expect(r.isError).toBe(true);
  });
});

describe("delete", () => {
  it("xóa sạch và reset id về task-1", async () => {
    await run({ add_phase: { name: "P1", tasks: [{ content: "A" }] } });
    const rClear = await run({ delete: {} });
    expect(allTasks(rClear.details)).toEqual([]);
    const r2 = await run({ add_phase: { name: "P2", tasks: [{ content: "Mới" }] } });
    expect(allTasks(r2.details)[0].id).toBe("task-1");
  });
});

describe("quy tắc 1 operation mỗi call", () => {
  it("từ chối gọi 2 operation cùng lúc", async () => {
    const r = await run({ add_phase: { name: "X" }, list: {} });
    expect(r.isError).toBe(true);
  });

  it("từ chối nếu không chỉ định operation", async () => {
    const r = await run({});
    expect(r.isError).toBe(true);
  });
});

describe("dạng gọi operation + params (field form)", () => {
  it("add_phase qua { operation: 'add_phase', params: {...} }", async () => {
    const r = await run({ operation: "add_phase", params: { name: "Trường operation" } });
    expect(r.isError).toBe(false);
  });

  it("update qua { operation: 'update', params: {...} }", async () => {
    await run({ add_phase: { name: "P1", tasks: [{ content: "A" }] } });
    const r = await run({ operation: "update", params: { id: "task-1", status: "completed" } });
    expect(r.isError).toBe(false);
    expect(allTasks(r.details)[0].status).toBe("completed");
  });

  it("từ chối operation không hợp lệ qua field form", async () => {
    const r = await run({ operation: "abc", params: {} });
    expect(r.isError).toBe(true);
  });
});

describe("persistence", () => {
  it("lưu vào file ./.piclaw/agent/todos.json", async () => {
    await run({ add_phase: { name: "P1", tasks: [{ content: "Lưu file" }] } });
    expect(existsSync(join(cwd, ".piclaw", "agent", "todos.json"))).toBe(true);
  });
});
