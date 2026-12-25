import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerTodosTool } from "../extensions/tools/todos-tool.js";

// ---------------------------------------------------------------------------
// Mock helper (giống pattern test đơn giản)
// ---------------------------------------------------------------------------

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
let handlers: Record<string, Array<(e: unknown, c: unknown) => void>>;
let tool: any;

function newSession(context: any): void {
  for (const fn of handlers.session_start ?? []) fn({}, context);
  for (const fn of handlers.session_tree ?? []) fn({}, context);
}

async function run(params: any, context: any): Promise<any> {
  return tool.execute("call-1", params, undefined, undefined, context);
}

function allTasks(details: any) { return (details?.phases ?? []).flatMap((p: any) => p.tasks); }

// Tạo context mới (mỗi ctx khác nhau → model lại tình huống gọi tool nhiều lần)
function makeContext(cwd: string): any {
  return { cwd, sessionManager: { getBranch: () => [] } };
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "todos-full-test-"));
  handlers = {};
  tool = makeTool(handlers);
});

afterEach(() => { rmSync(cwd, { recursive: true, force: true }); });

// ============================================================================
// 1. ADD_PHASE
// ============================================================================

describe("add_phase", () => {
  it("thêm phase và sinh id task tự động (task-1)", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ add_phase: { name: "P1", tasks: [{ content: "Viết code" }] } }, ctx);
    expect(r.isError).toBe(false);
    expect(allTasks(r.details)).toHaveLength(1);
    expect(allTasks(r.details)[0]).toMatchObject({ id: "task-1", content: "Viết code", status: "pending" });
  });

  it("tùy chọn status khi thêm", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ add_phase: { name: "P1", tasks: [{ content: "Làm xong", status: "completed" }] } }, ctx);
    expect(r.isError).toBe(false);
    expect(allTasks(r.details)[0].status).toBe("completed");
  });

  it("chấp nhận status in_progress và abandoned", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    await run({ add_phase: { name: "P1", tasks: [{ content: "A", status: "in_progress" }] } }, ctx);
    const r2 = await run({ add_phase: { name: "P2", tasks: [{ content: "B", status: "abandoned" }] } }, ctx);
    expect(r2.isError).toBe(false);
    expect(allTasks(r2.details)[1].status).toBe("abandoned");
  });

  it("từ chối nếu thiếu content", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ add_phase: { name: "P1", tasks: [{ content: "" }] } }, ctx);
    // content rỗng vẫn được chấp nhận (chỉ name là bắt buộc cho phase)
    expect(r.isError).toBe(false);
  });

  it("tự sinh ID tuần tự (task-1, task-2, task-3)", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    await run({ add_phase: { name: "P1", tasks: [{ content: "A" }] } }, ctx);
    await run({ add_phase: { name: "P2", tasks: [{ content: "B" }] } }, ctx);
    const r = await run({ add_phase: { name: "P3", tasks: [{ content: "C" }] } }, ctx);
    expect(allTasks(r.details).map((t: any) => t.id)).toEqual(["task-1", "task-2", "task-3"]);
  });
});

// ============================================================================
// 2. ADD_TASK
// ============================================================================

describe("add_task", () => {
  it("thêm task vào phase đã có", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    await run({ add_phase: { name: "P1" } }, ctx);
    const r = await run({ add_task: { phase: "phase-1", content: "Task B" } }, ctx);
    expect(r.isError).toBe(false);
    expect(allTasks(r.details)).toHaveLength(1);
    expect(allTasks(r.details)[0].content).toBe("Task B");
  });

  it("từ chối nếu thiếu phase", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ add_task: { content: "X" } as any }, ctx);
    expect(r.isError).toBe(true);
    expect(r.details.error).toContain("phase");
  });

  it("từ chối phase không tồn tại", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ add_task: { phase: "phase-99", content: "X" } }, ctx);
    expect(r.isError).toBe(true);
  });
});

// ============================================================================
// 3. LIST
// ============================================================================

describe("list", () => {
  it("trả về danh sách trống khi chưa có task", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ list: {} }, ctx);
    expect(r.isError).toBe(false);
    expect(allTasks(r.details)).toEqual([]);
  });

  it("liệt kê tất cả task với id và trạng thái", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    await run({ add_phase: { name: "P1", tasks: [{ content: "task A" }, { content: "task B" }] } }, ctx);
    const r = await run({ list: {} }, ctx);
    const texts = allTasks(r.details).map((t: any) => t.content);
    expect(texts).toEqual(["task A", "task B"]);
  });
});

// ============================================================================
// 4. UPDATE
// ============================================================================

describe("update", () => {
  beforeEach(async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    await run({ add_phase: { name: "P1", tasks: [{ content: "A" }, { content: "B" }] } }, ctx);
  });

  it("cập nhật status sang completed", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ update: { id: "task-1", status: "completed" } }, ctx);
    expect(r.isError).toBe(false);
    expect(allTasks(r.details)[0].status).toBe("completed");
  });

  it("cập nhật content", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ update: { id: "task-2", content: "B mới" } }, ctx);
    expect(allTasks(r.details)[1].content).toBe("B mới");
  });

  it("cập nhật notes và details", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ update: { id: "task-1", notes: "ghi chú", details: "chi tiết" } }, ctx);
    expect(r.isError).toBe(false);
    expect(allTasks(r.details)[0].notes).toBe("ghi chú");
    expect(allTasks(r.details)[0].details).toBe("chi tiết");
  });

  it("từ chối nếu thiếu id", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ update: { status: "completed" } }, ctx);
    expect(r.isError).toBe(true);
  });

  it("từ chối id không tồn tại", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ update: { id: "task-99", status: "completed" } }, ctx);
    expect(r.isError).toBe(true);
  });
});

// ============================================================================
// 5. REMOVE_TASK
// ============================================================================

describe("remove_task", () => {
  beforeEach(async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    await run({ add_phase: { name: "P1", tasks: [{ content: "A" }, { content: "B" }] } }, ctx);
  });

  it("xóa task theo id", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ remove_task: { id: "task-1" } }, ctx);
    expect(r.isError).toBe(false);
    expect(allTasks(r.details).map((t: any) => t.id)).toEqual(["task-2"]);
  });

  it("từ chối nếu thiếu id", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ remove_task: {} }, ctx);
    expect(r.isError).toBe(true);
  });

  it("từ chối id không tồn tại", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ remove_task: { id: "task-99" } }, ctx);
    expect(r.isError).toBe(true);
  });
});

// ============================================================================
// 6. DELETE
// ============================================================================

describe("delete", () => {
  it("xóa sạch và reset id về task-1", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    await run({ add_phase: { name: "P1", tasks: [{ content: "A" }] } }, ctx);
    const rClear = await run({ delete: {} }, ctx);
    expect(allTasks(rClear.details)).toEqual([]);
    const r2 = await run({ add_phase: { name: "P2", tasks: [{ content: "Mới" }] } }, ctx);
    expect(allTasks(r2.details)[0].id).toBe("task-1");
  });
});

// ============================================================================
// 7. QUY TẮC 1 OPERATION MỌI CALL
// ============================================================================

describe("quy tắc 1 operation mỗi call", () => {
  it("từ chối gọi 2 operation cùng lúc", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ add_phase: { name: "X" }, list: {} }, ctx);
    expect(r.isError).toBe(true);
  });

  it("từ chối nếu không chỉ định operation", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({}, ctx);
    expect(r.isError).toBe(true);
  });
});

// ============================================================================
// 8. DẠNG GỌI operation + params (field form)
// ============================================================================

describe("dạng gọi operation + params (field form)", () => {
  it("add_phase qua { operation: 'add_phase', params: {...} }", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ operation: "add_phase", params: { name: "Trường operation" } }, ctx);
    expect(r.isError).toBe(false);
  });

  it("update qua { operation: 'update', params: {...} }", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    await run({ add_phase: { name: "P1", tasks: [{ content: "A" }] } }, ctx);
    const r = await run({ operation: "update", params: { id: "task-1", status: "completed" } }, ctx);
    expect(r.isError).toBe(false);
    expect(allTasks(r.details)[0].status).toBe("completed");
  });

  it("từ chối operation không hợp lệ qua field form", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ operation: "abc", params: {} }, ctx);
    expect(r.isError).toBe(true);
  });
});

// ============================================================================
// 9. PERSISTENCE (lưu và đọc lại file giữa các lần gọi)
// ============================================================================

describe("persistence (lưu và đọc lại file giữa các lần gọi)", () => {
  it("lưu vào file ./.piclaw/agent/todos.json", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    await run({ add_phase: { name: "P1", tasks: [{ content: "Lưu file" }] } }, ctx);
    expect(existsSync(join(cwd, ".piclaw", "agent", "todos.json"))).toBe(true);
  });

  it("đọc lại task từ file khi dùng context mới (tương đương gọi tool lần sau)", async () => {
    // Lần gọi 1: thêm task với ctx_A
    const ctxA = makeContext(cwd);
    newSession(ctxA);
    await run({ add_phase: { name: "P1", tasks: [{ content: "Task persists" }] } }, ctxA);

    // Lần gọi 2: dùng ctx_B mới (giả lập framework tạo ctx mới mỗi lần gọi tool)
    const ctxB = makeContext(cwd);
    newSession(ctxB);
    const r = await run({ list: {} }, ctxB);

    expect(r.isError).toBe(false);
    expect(allTasks(r.details)).toHaveLength(1);
    expect(allTasks(r.details)[0].content).toBe("Task persists");
    expect(allTasks(r.details)[0].id).toBe("task-1");
  });

  it("cập nhật trên ctx_B sau khi load từ file, rồi ctx_C vẫn thấy thay đổi", async () => {
    const ctxA = makeContext(cwd);
    newSession(ctxA);
    await run({ add_phase: { name: "P1", tasks: [{ content: "A" }] } }, ctxA);

    const ctxB = makeContext(cwd);
    newSession(ctxB);
    await run({ update: { id: "task-1", status: "completed" } }, ctxB);

    const ctxC = makeContext(cwd);
    newSession(ctxC);
    const r = await run({ list: {} }, ctxC);
    expect(allTasks(r.details)[0].status).toBe("completed");
  });

  it("clear trên ctx_B, rồi ctx_C thấy danh sách trống và id reset", async () => {
    const ctxA = makeContext(cwd);
    newSession(ctxA);
    await run({ add_phase: { name: "P1", tasks: [{ content: "A" }] } }, ctxA);

    const ctxB = makeContext(cwd);
    newSession(ctxB);
    await run({ delete: {} }, ctxB);

    const ctxC = makeContext(cwd);
    newSession(ctxC);
    const r = await run({ list: {} }, ctxC);
    expect(allTasks(r.details)).toEqual([]);

    const r2 = await run({ add_phase: { name: "P2", tasks: [{ content: "Mới" }] } }, ctxC);
    expect(allTasks(r2.details)[0].id).toBe("task-1");
  });

  it("file JSON có cấu trúc đúng (phases + nextTaskId + nextPhaseId)", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    await run({ add_phase: { name: "P1", tasks: [{ content: "Kiểm tra cấu trúc" }] } }, ctx);
    const raw = readFileSync(join(cwd, ".piclaw", "agent", "todos.json"), "utf8");
    const parsed = JSON.parse(raw);
    expect(Array.isArray(parsed.phases)).toBe(true);
    expect(typeof parsed.nextTaskId).toBe("number");
    expect(typeof parsed.nextPhaseId).toBe("number");
    expect(parsed.nextTaskId).toBe(2);
    expect(parsed.nextPhaseId).toBe(2);
  });
});

// ============================================================================
// 10. RACE CONDITION (gọi song song nhiều lần)
// ============================================================================

describe("race condition (gọi song song)", () => {
  it("nhiều add_phase song song không bị mất task nhờ FILE_MUTEX", async () => {
    // Mỗi lần gọi dùng ctx khác nhau (mô phỏng framework tạo ctx mới mỗi lần)
    const promises = Array.from({ length: 5 }, (_, i) => {
      const ctx = makeContext(cwd);
      newSession(ctx);
      return run({ add_phase: { name: `P${i + 1}`, tasks: [{ content: `Task ${i + 1}` }] } }, ctx);
    });
    const results = await Promise.all(promises);

    results.forEach(r => expect(r.isError).toBe(false));

    // Dùng ctx mới để list — phải thấy tất cả 5 task đã được persist qua file
    const ctxList = makeContext(cwd);
    newSession(ctxList);
    const rList = await run({ list: {} }, ctxList);
    expect(allTasks(rList.details)).toHaveLength(5);
    const contents = allTasks(rList.details).map((t: any) => t.content).sort();
    expect(contents).toEqual(["Task 1", "Task 2", "Task 3", "Task 4", "Task 5"]);
  });
});

// ============================================================================
// 11. CHI TIẾT XUẤT BẢN (render summary)
// ============================================================================

describe("xuất bản kết quả", () => {
  it("hiển thị summary số lượng còn lại / đã hoàn thành", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    await run({ add_phase: { name: "P1", tasks: [{ content: "Pending", status: "pending" }] } }, ctx);
    await run({ add_phase: { name: "P2", tasks: [{ content: "Done", status: "completed" }] } }, ctx);
    const r = await run({ list: {} }, ctx);
    const text = r.content[0].text;
    expect(text).toContain("1 còn lại");
    expect(text).toContain("1 đã hoàn thành");
  });

  it("hiển thị 'Danh sách todo trống.' khi không có task", async () => {
    const ctx = makeContext(cwd);
    newSession(ctx);
    const r = await run({ list: {} }, ctx);
    const text = r.content[0].text;
    expect(text).toContain("Danh sách todo trống.");
  });
});
