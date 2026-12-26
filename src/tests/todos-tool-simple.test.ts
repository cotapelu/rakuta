import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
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

function items(details: any) { return details.items; }

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "todos-simple-test-"));
  handlers = {};
  context = { cwd, sessionManager: { getBranch: () => [] } };
  tool = makeTool(handlers);
  newSession();
});

afterEach(() => { rmSync(cwd, { recursive: true, force: true }); });

describe("add", () => {
  it("thêm task và sinh id tự động", async () => {
    const r = await run({ add: { content: "Viết code" } });
    expect(r.isError).toBe(false);
    expect(items(r.details)).toHaveLength(1);
    expect(items(r.details)[0]).toMatchObject({ id: "task-1", content: "Viết code", status: "pending" });
  });

  it("tùy chọn status khi thêm", async () => {
    const r = await run({ add: { content: "Làm xong", status: "completed" } });
    expect(items(r.details)[0].status).toBe("completed");
  });

  it("từ chối nếu thiếu content", async () => {
    const r = await run({ add: {} });
    expect(r.isError).toBe(true);
  });
});

describe("add validation status", () => {
  it("từ chối status không hợp lệ", async () => {
    const r = await run({ add: { content: "Test", status: "abcxyz" } });
    expect(r.isError).toBe(true);
    expect(r.details.error).toContain("add.status");
  });

  it("chấp nhận status hợp lệ: pending", async () => {
    const r = await run({ add: { content: "A", status: "pending" } });
    expect(r.isError).toBe(false);
    expect(items(r.details)[0].status).toBe("pending");
  });

  it("chấp nhận status hợp lệ: in_progress", async () => {
    const r = await run({ add: { content: "B", status: "in_progress" } });
    expect(r.isError).toBe(false);
    expect(items(r.details)[0].status).toBe("in_progress");
  });

  it("chấp nhận status hợp lệ: completed", async () => {
    const r = await run({ add: { content: "C", status: "completed" } });
    expect(r.isError).toBe(false);
    expect(items(r.details)[0].status).toBe("completed");
  });

  it("chấp nhận status hợp lệ: abandoned", async () => {
    const r = await run({ add: { content: "D", status: "abandoned" } });
    expect(r.isError).toBe(false);
    expect(items(r.details)[0].status).toBe("abandoned");
  });
});

describe("update validation status", () => {
  beforeEach(async () => {
    await run({ add: { content: "A" } });
  });

  it("từ chối status không hợp lệ khi update", async () => {
    const r = await run({ update: { id: "task-1", status: "invalid_status_123" } });
    expect(r.isError).toBe(true);
    expect(r.details.error).toContain("update.status");
  });

  it("không thay đổi item khi status không hợp lệ", async () => {
    await run({ update: { id: "task-1", status: "invalid_status_123" } });
    const r = await run({ list: {} });
    expect(items(r.details)[0].status).toBe("pending");
  });

  it("chấp cập nhật status hợp lệ", async () => {
    const r = await run({ update: { id: "task-1", status: "completed" } });
    expect(r.isError).toBe(false);
    expect(items(r.details)[0].status).toBe("completed");
  });
});

describe("list", () => {
  it("trả về danh sách trống khi chưa có task", async () => {
    const r = await run({ list: {} });
    expect(r.isError).toBe(false);
    expect(items(r.details)).toEqual([]);
  });

  it("liệt kê tất cả task với id và trạng thái", async () => {
    await run({ add: { content: "task A" } });
    await run({ add: { content: "task B" } });
    const r = await run({ list: {} });
    const texts = items(r.details).map((t: any) => t.content);
    expect(texts).toEqual(["task A", "task B"]);
  });
});

describe("update", () => {
  beforeEach(async () => {
    await run({ add: { content: "A" } });
    await run({ add: { content: "B" } });
  });

  it("cập nhật status", async () => {
    const r = await run({ update: { id: "task-1", status: "completed" } });
    expect(r.isError).toBe(false);
    expect(items(r.details)[0].status).toBe("completed");
  });

  it("cập nhật content", async () => {
    const r = await run({ update: { id: "task-2", content: "B mới" } });
    expect(items(r.details)[1].content).toBe("B mới");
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

describe("remove", () => {
  beforeEach(async () => {
    await run({ add: { content: "A" } });
    await run({ add: { content: "B" } });
  });

  it("xóa task theo id", async () => {
    const r = await run({ remove: { id: "task-1" } });
    expect(r.isError).toBe(false);
    expect(items(r.details).map((t: any) => t.id)).toEqual(["task-2"]);
  });

  it("từ chối nếu thiếu id", async () => {
    const r = await run({ remove: {} });
    expect(r.isError).toBe(true);
  });
});

describe("clear", () => {
  it("xóa sạch và reset id", async () => {
    await run({ add: { content: "A" } });
    const rClear = await run({ clear: {} });
    expect(items(rClear.details)).toEqual([]);
    const r2 = await run({ add: { content: "Mới" } });
    expect(items(r2.details)[0].id).toBe("task-1");
  });
});

describe("quy tắc 1 operation mỗi call", () => {
  it("từ chối gọi 2 operation cùng lúc", async () => {
    const r = await run({ add: { content: "X" }, list: {} });
    expect(r.isError).toBe(true);
  });

  it("từ chối nếu không chỉ định operation", async () => {
    const r = await run({});
    expect(r.isError).toBe(true);
  });
});

describe("dạng gọi operation + params (field form)", () => {
  it("add qua { operation: 'add', params: {...} }", async () => {
    const r = await run({ operation: "add", params: { content: "Trường operation" } });
    expect(r.isError).toBe(false);
    expect(items(r.details)).toHaveLength(1);
    expect(items(r.details)[0].content).toBe("Trường operation");
  });

  it("update qua { operation: 'update', params: {...} }", async () => {
    await run({ add: { content: "A" } });
    const r = await run({ operation: "update", params: { id: "task-1", status: "completed" } });
    expect(r.isError).toBe(false);
    expect(items(r.details)[0].status).toBe("completed");
  });

  it("list qua { operation: 'list', params: {} }", async () => {
    await run({ add: { content: "X" } });
    const r = await run({ operation: "list", params: {} });
    expect(r.isError).toBe(false);
    expect(items(r.details)).toHaveLength(1);
  });

  it("từ chối operation không hợp lệ qua field form", async () => {
    const r = await run({ operation: "abc", params: {} });
    expect(r.isError).toBe(true);
  });
});

describe("persistence", () => {
  it("lưu vào file ./.piclaw/agent/todos.json", async () => {
    await run({ add: { content: "Lưu file" } });
    expect(existsSync(join(cwd, ".piclaw", "agent", "todos.json"))).toBe(true);
  });
});
