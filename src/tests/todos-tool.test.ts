/**
 * tests/todos-tool.test.ts
 *
 * Full coverage for the RAM-only, flat, no-phases `todos` tool.
 * All state lives in module RAM and is shared across calls, so every
 * test starts with `op: 'clear'` to reset the list and the id counter.
 */

import { describe, expect, it, beforeEach } from "vitest";
import { registerTodosTool } from "../extensions/tools/todos-tool.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeTool(): any {
  const tools: any[] = [];
  const api = {
    registerTool: (t: any) => tools.push(t),
    appendEntry: () => {},
    on: () => {},
    sendMessage: () => {},
  };
  registerTodosTool(api as any);
  return tools.find((t) => t.name === "todos");
}

const ctx = { cwd: process.cwd(), sessionManager: { getBranch: () => [] } } as any;

async function run(tool: any, params: any): Promise<any> {
  return tool.execute("call-1", params, undefined, undefined, ctx);
}

beforeEach(async () => {
  await run(makeTool(), { op: "clear" });
});

// ---------------------------------------------------------------------------
// add
// ---------------------------------------------------------------------------

describe("add", () => {
  it("adds a todo and auto-promotes it to in_progress", async () => {
    const tool = makeTool();
    const r = await run(tool, { op: "add", content: "First" });
    expect(r.isError).toBe(false);
    expect(r.details.todos).toHaveLength(1);
    expect(r.details.todos[0]).toMatchObject({ id: 1, content: "First", status: "in_progress" });
  });

  it("assigns incrementing ids", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    await run(tool, { op: "add", content: "B" });
    const r = await run(tool, { op: "add", content: "C" });
    expect(r.details.todos.map((t: any) => t.id)).toEqual([1, 2, 3]);
  });

  it("keeps only the first todo in_progress", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    const r = await run(tool, { op: "add", content: "B" });
    expect(r.details.todos.map((t: any) => t.status)).toEqual(["in_progress", "pending"]);
  });

  it("stores optional notes", async () => {
    const tool = makeTool();
    const r = await run(tool, { op: "add", content: "A", notes: "ctx" });
    expect(r.details.todos[0].notes).toBe("ctx");
  });

  it("rejects missing content", async () => {
    const r = await run(makeTool(), { op: "add" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("content");
  });

  it("rejects non-string content", async () => {
    const r = await run(makeTool(), { op: "add", content: 42 });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("content");
  });
});

// ---------------------------------------------------------------------------
// list
// ---------------------------------------------------------------------------

describe("list", () => {
  it("reports empty state with a how-to hint", async () => {
    const r = await run(makeTool(), { op: "list" });
    expect(r.isError).toBe(false);
    expect(r.content[0].text).toContain("No todos yet");
    expect(r.details.todos).toEqual([]);
  });

  it("renders every todo with id and status", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "Alpha" });
    await run(tool, { op: "add", content: "Beta" });
    const r = await run(tool, { op: "list" });
    const text = r.content[0].text;
    expect(text).toContain("#1");
    expect(text).toContain("#2");
    expect(text).toContain("Alpha");
    expect(text).toContain("Beta");
    expect(text).toContain("[in_progress]");
    expect(text).toContain("[pending]");
  });
});

// ---------------------------------------------------------------------------
// update
// ---------------------------------------------------------------------------

describe("update", () => {
  beforeEach(async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    await run(tool, { op: "add", content: "B" });
  });

  it("marks a todo completed and promotes the next pending task", async () => {
    const tool = makeTool();
    const r = await run(tool, { op: "update", id: 1, status: "completed" });
    expect(r.isError).toBe(false);
    const byId = (id: number) => r.details.todos.find((t: any) => t.id === id);
    expect(byId(1).status).toBe("completed");
    expect(byId(2).status).toBe("in_progress");
  });

  it("updates content", async () => {
    const tool = makeTool();
    const r = await run(tool, { op: "update", id: 1, content: "rewritten" });
    expect(r.details.todos[0].content).toBe("rewritten");
  });

  it("updates notes", async () => {
    const tool = makeTool();
    const r = await run(tool, { op: "update", id: 1, notes: "why" });
    expect(r.details.todos[0].notes).toBe("why");
  });

  it("collapses a second in_progress back to pending", async () => {
    const tool = makeTool();
    const r = await run(tool, { op: "update", id: 2, status: "in_progress" });
    const byId = (id: number) => r.details.todos.find((t: any) => t.id === id);
    expect(byId(2).status).toBe("pending");
    expect(byId(1).status).toBe("in_progress");
  });

  it("rejects a missing id", async () => {
    const r = await run(makeTool(), { op: "update", status: "completed" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("id");
  });

  it("rejects an unknown id", async () => {
    const r = await run(makeTool(), { op: "update", id: 999, status: "completed" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("not found");
  });

  it("rejects an invalid status", async () => {
    const r = await run(makeTool(), { op: "update", id: 1, status: "done" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Invalid status");
  });

  it("does not apply a status change when the status is invalid", async () => {
    const r = await run(makeTool(), { op: "update", id: 1, status: "nope", content: "should-not-land" });
    expect(r.isError).toBe(true);
    expect(r.details.todos.find((t: any) => t.id === 1).content).toBe("A");
  });
});

// ---------------------------------------------------------------------------
// remove
// ---------------------------------------------------------------------------

describe("remove", () => {
  it("removes the todo with that id", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    await run(tool, { op: "add", content: "B" });
    const r = await run(tool, { op: "remove", id: 2 });
    expect(r.isError).toBe(false);
    expect(r.details.todos.map((t: any) => t.id)).toEqual([1]);
  });

  it("promotes the next pending task when the active one is removed", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    await run(tool, { op: "add", content: "B" });
    const r = await run(tool, { op: "remove", id: 1 });
    expect(r.details.todos.find((t: any) => t.id === 2).status).toBe("in_progress");
  });

  it("rejects a missing id", async () => {
    const r = await run(makeTool(), { op: "remove" });
    expect(r.isError).toBe(true);
  });

  it("rejects an unknown id", async () => {
    const r = await run(makeTool(), { op: "remove", id: 42 });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("not found");
  });
});

// ---------------------------------------------------------------------------
// clear
// ---------------------------------------------------------------------------

describe("clear", () => {
  it("empties the list", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    await run(tool, { op: "add", content: "B" });
    const r = await run(tool, { op: "clear" });
    expect(r.isError).toBe(false);
    expect(r.details.todos).toEqual([]);
  });

  it("resets the id counter", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    await run(tool, { op: "add", content: "B" });
    await run(tool, { op: "clear" });
    const r = await run(tool, { op: "add", content: "C" });
    expect(r.details.todos[0].id).toBe(1);
  });

  it("clears an empty list without error", async () => {
    const r = await run(makeTool(), { op: "clear" });
    expect(r.isError).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// tool shape
// ---------------------------------------------------------------------------

describe("tool shape", () => {
  it("has the expected name and hints", () => {
    const tool = makeTool();
    expect(tool.name).toBe("todos");
    expect(tool.description).toContain("op: 'add'");
    expect(tool.promptGuidelines).toContain("RAM ONLY");
    expect(tool.promptGuidelines).toContain("NO PHASES");
  });

  it("exposes every op in its snippet", () => {
    const tool = makeTool();
    const snippet = tool.promptSnippet;
    for (const op of ["add", "list", "update", "remove", "clear"]) {
      expect(snippet).toContain(`op: '${op}'`);
    }
  });
});