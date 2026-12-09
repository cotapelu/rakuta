/**
 * tests/todos-tool.gaps.test.ts
 *
 * Edge cases the main suite does not cover: bad op strings, JSON-string
 * params, non-object params, and unusual field shapes.
 */

import { describe, expect, it, beforeEach } from "vitest";
import { registerTodosTool } from "../extensions/tools/todos-tool.js";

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

describe("bad input shapes", () => {
  it("errors on a missing op key", async () => {
    const r = await run(makeTool(), { content: "no op here" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("op");
  });

  it("errors on an empty op string", async () => {
    const r = await run(makeTool(), { op: "", content: "x" });
    expect(r.isError).toBe(true);
  });

  it("errors on a non-string op", async () => {
    const r = await run(makeTool(), { op: 7 });
    expect(r.isError).toBe(true);
  });

  it("errors on an unknown op value", async () => {
    const r = await run(makeTool(), { op: "add_task", phase: "p" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Unknown op");
  });

  it("errors on null params", async () => {
    const r = await run(makeTool(), null);
    expect(r.isError).toBe(true);
  });

  it("errors on non-object params", async () => {
    const r = await run(makeTool(), 12345);
    expect(r.isError).toBe(true);
  });

  it("accepts a JSON string body", async () => {
    const r = await run(makeTool(), '{"op":"add","content":"from-json"}');
    expect(r.isError).toBe(false);
    expect(r.details.todos[0].content).toBe("from-json");
  });

  it("errors on malformed JSON string body", async () => {
    const r = await run(makeTool(), "{not-json");
    expect(r.isError).toBe(true);
  });

  it("errors on an empty-string JSON body", async () => {
    const r = await run(makeTool(), "");
    expect(r.isError).toBe(true);
  });
});

describe("add edge cases", () => {
  it("rejects an empty content string", async () => {
    const r = await run(makeTool(), { op: "add", content: "" });
    expect(r.isError).toBe(true);
  });

  it("ignores a notes value that is not a string", async () => {
    const r = await run(makeTool(), { op: "add", content: "A", notes: 99 });
    expect(r.isError).toBe(false);
    expect(r.details.todos[0].content).toBe("A");
  });

  it("accepts a content string containing op-like words", async () => {
    const r = await run(makeTool(), { op: "add", content: "op: add is just text" });
    expect(r.isError).toBe(false);
    expect(r.details.todos[0].content).toBe("op: add is just text");
  });
});

describe("update edge cases", () => {
  beforeEach(async () => {
    await run(makeTool(), { op: "add", content: "A" });
  });

  it("rejects a string id", async () => {
    const r = await run(makeTool(), { op: "update", id: "1", status: "completed" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("id");
  });

  it("rejects a non-string content", async () => {
    const r = await run(makeTool(), { op: "update", id: 1, content: ["no"] });
    expect(r.isError).toBe(true);
  });

  it("accepts an update with no field changes at all", async () => {
    const r = await run(makeTool(), { op: "update", id: 1 });
    expect(r.isError).toBe(false);
    expect(r.details.todos[0].content).toBe("A");
  });

  it("errors before mutating when the status is invalid", async () => {
    const r = await run(makeTool(), { op: "update", id: 1, status: false });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Invalid status");
  });
});

describe("remove edge cases", () => {
  beforeEach(async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    await run(tool, { op: "add", content: "B" });
  });

  it("rejects a string id", async () => {
    const r = await run(makeTool(), { op: "remove", id: "2" });
    expect(r.isError).toBe(true);
  });

  it("rejects id zero", async () => {
    const r = await run(makeTool(), { op: "remove", id: 0 });
    expect(r.isError).toBe(true);
  });

  it("rejects a negative id", async () => {
    const r = await run(makeTool(), { op: "remove", id: -1 });
    expect(r.isError).toBe(true);
  });
});

describe("summary output shapes", () => {
  it("summarises counts correctly", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    await run(tool, { op: "add", content: "B" });
    await run(tool, { op: "update", id: 1, status: "completed" });
    const r = await run(tool, { op: "list" });
    expect(r.content[0].text).toMatch(/2 todos \(1 done, 1 active, 0 pending\)/);
  });

  it("counts abandoned as done", async () => {
    const tool = makeTool();
    await run(tool, { op: "add", content: "A" });
    await run(tool, { op: "add", content: "B" });
    await run(tool, { op: "update", id: 1, status: "abandoned" });
    const r = await run(tool, { op: "list" });
    expect(r.content[0].text).toMatch(/1 done, 1 active, 0 pending/);
  });
});