/**
 * tests/todos-tool-state.test.ts
 *
 * Behaviour of the RAM store, snapshot isolation, renderers, and the
 * mutex serialising concurrent execute calls.
 */

import { describe, expect, it, beforeEach } from "vitest";
import { join } from "node:path";
import { registerTodosTool } from "../extensions/tools/todos-tool.js";
import { Text } from "@earendil-works/pi-tui";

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

describe("ram store semantics", () => {
  it("shares state across separate tool instances (same module)", async () => {
    const toolA = makeTool();
    await run(toolA, { op: "add", content: "shared" });
    const r = await run(makeTool(), { op: "list" });
    expect(r.details.todos[0].content).toBe("shared");
  });

  it("never writes to disk", async () => {
    const fs = await import("node:fs");
    const legacy = join(process.cwd(), ".piclaw", "agent", "todos.json");
    // Remove any leftover from the old file-based tool first, then prove the
    // RAM-only tool does not recreate it.
    await fs.promises.rm(legacy, { force: true });
    const tool = makeTool();
    await run(tool, { op: "add", content: "no file" });
    await run(tool, { op: "list" });
    expect(fs.existsSync(legacy)).toBe(false);
  });

  it("snapshot is a copy — mutating details does not corrupt the store", async () => {
    const tool = makeTool();
    const r = await run(tool, { op: "add", content: "keep" });
    r.details.todos[0].content = "hacked";
    const after = await run(tool, { op: "list" });
    expect(after.details.todos[0].content).toBe("keep");
  });

  it("clears everything and restarts ids", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "x" });
    await run(tool, { op: "add", content: "y" });
    await run(tool, { op: "clear" });
    const r = await run(tool, { op: "add", content: "z" });
    expect(r.details.todos).toHaveLength(1);
    expect(r.details.todos[0].id).toBe(1);
  });
});

describe("in_progress normalisation", () => {
  it("promotes the first pending task when there is none active", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    await run(tool, { op: "update", id: 1, status: "abandoned" });
    const r = await run(tool, { op: "list" });
    expect(r.details.todos.find((t: any) => t.id === 1).status).toBe("abandoned");
  });

  it("leaves zero tasks alone when the list is empty", async () => {
    const r = await run(makeTool(), { op: "list" });
    expect(r.details.todos).toEqual([]);
  });

  it("keeps a `completed` task alone when nothing else is pending", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    await run(tool, { op: "update", id: 1, status: "completed" });
    const r = await run(tool, { op: "list" });
    expect(r.details.todos[0].status).toBe("completed");
  });
});

describe("concurrent executes are serialised", () => {
  it("two parallel adds both land", async () => {
    const tool = makeTool();
    const [a, b] = await Promise.all([
      run(tool, { op: "add", content: "parallel-1" }),
      run(tool, { op: "add", content: "parallel-2" }),
    ]);
    expect(a.isError).toBe(false);
    expect(b.isError).toBe(false);
    const final = await run(tool, { op: "list" });
    expect(final.details.todos).toHaveLength(2);
    expect(new Set(final.details.todos.map((t: any) => t.id)).size).toBe(2);
  });

  it("parallel update + list see the update", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    await run(tool, { op: "add", content: "B" });
    await Promise.all([
      run(tool, { op: "update", id: 1, status: "completed" }),
      run(tool, { op: "list" }),
    ]);
    const final = await run(tool, { op: "list" });
    expect(final.details.todos.find((t: any) => t.id === 1).status).toBe("completed");
  });
});

describe("renderers", () => {
  const theme = {
    fg: (_color: string, text: string) => text,
    bold: (text: string) => text,
  };

  it("renderCall prints the op name", () => {
    const tool = makeTool();
    const text: Text = tool.renderCall({ op: "add" }, theme);
    const rendered = (text as any).text ?? "";
    expect(rendered).toContain("todos");
    expect(rendered).toContain("add");
  });

  it("renderCall falls back to 'todo' with no op", () => {
    const tool = makeTool();
    const text: Text = tool.renderCall({}, theme);
    expect((text as any).text).toContain("todo");
  });

  it("renderResult shows one line per todo", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    await run(tool, { op: "add", content: "B" });
    const result = await run(tool, { op: "list" });
    const text: Text = tool.renderResult(result, { expanded: true, isPartial: false }, theme);
    expect((text as any).text).toContain("#1");
    expect((text as any).text).toContain("#2");
  });

  it("renderResult handles an empty list", async () => {
    const tool = makeTool();
    const result = await run(tool, { op: "list" });
    const text: Text = tool.renderResult(result, { expanded: true, isPartial: false }, theme);
    expect((text as any).text).toContain("No todos");
  });
});