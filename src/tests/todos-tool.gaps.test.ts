/**
 * tests/todos-tool.gaps.test.ts
 *
 * Edge cases the main suite does not cover: params arriving as JSON strings,
 * non-object params, malformed operations, unusual field shapes, and the
 * "exactly one operation per call" rule.
 */

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerTodosTool } from "../extensions/tools/todos-tool.js";

function makeTool(handlers: Record<string, Array<(e: unknown, c: unknown) => void>>): any {
  const tools: any[] = [];
  const api = {
    registerTool: (t: any) => tools.push(t),
    appendEntry: () => {},
    on: (event: string, fn: any) => {
      (handlers[event] ??= []).push(fn);
    },
    sendMessage: () => {},
  };
  registerTodosTool(api as any);
  return tools.find((t) => t.name === "todos");
}

let cwd: string;
let context: any;
let handlers: Record<string, Array<(e: unknown, c: unknown) => void>>;
let tool: any;

async function run(params: any): Promise<any> {
  return tool.execute("call-1", params, undefined, undefined, context);
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "todos-gaps-"));
  handlers = {};
  context = { cwd, sessionManager: { getBranch: () => [] } };
  tool = makeTool(handlers);
  for (const fn of handlers.session_start ?? []) fn({}, context);
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

describe("bad input shapes", () => {
  it("errors on a missing operation key", async () => {
    const r = await run({ content: "no operation here" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("No operation specified");
  });

  it("errors on two operations in one call", async () => {
    const r = await run({
      add_phase: { name: "A", tasks: [{ content: "a" }] },
      update: { id: "task-1", status: "completed" },
    });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Multiple operations");
  });

  it("errors when params are not an object", async () => {
    const r = await run(42);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Parameters must be an object");
  });

  it("errors when params are null", async () => {
    const r = await run(null);
    expect(r.isError).toBe(true);
  });

  it("errors on invalid JSON passed as a string", async () => {
    const r = await run("{not json");
    expect(r.isError).toBe(true);
  });

  it("errors on an empty params object", async () => {
    const r = await run({});
    expect(r.isError).toBe(true);
  });
});

describe("JSON-string params", () => {
  it("accepts the whole payload as a JSON string", async () => {
    const r = await run(JSON.stringify({ add_phase: { name: "A", tasks: [{ content: "a1" }] } }));
    expect(r.isError).toBe(false);
    expect(r.details.phases[0].tasks[0].content).toBe("a1");
  });

  it("accepts a nested operation as a JSON string", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }] } });
    const r = await run(JSON.stringify({ update: { id: "task-1", status: "completed" } }));
    expect(r.isError).toBe(false);
    expect(r.details.phases[0].tasks[0].status).toBe("completed");
  });

  it("splits a comma-separated tasks string into task objects", async () => {
    const r = await run({ add_phase: { name: "A", tasks: "one, two , three" } });
    expect(r.isError).toBe(false);
    expect(r.details.phases[0].tasks.map((t: any) => t.content)).toEqual(["one", "two", "three"]);
  });

  it("accepts a task list given as a JSON string", async () => {
    const r = await run({
      add_phase: { name: "A", tasks: JSON.stringify([{ content: "a1" }, { content: "a2" }]) },
    });
    expect(r.isError).toBe(false);
    expect(r.details.phases[0].tasks.map((t: any) => t.content)).toEqual(["a1", "a2"]);
  });
});

describe("unusual field shapes", () => {
  it("rejects add_phase.name that is an object", async () => {
    const r = await run({ add_phase: { name: { nested: true }, tasks: [{ content: "x" }] } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("add_phase.name must be a string");
  });

  it("rejects an array phase name", async () => {
    const r = await run({ add_phase: { name: ["A"], tasks: [] } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("add_phase.name must be a string");
  });

  it("rejects add_task.phase that is not a string", async () => {
    const r = await run({ add_task: { phase: 7, content: "x" } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("add_task.phase must be a string");
  });

  it("rejects add_task.content that is not a string", async () => {
    const r = await run({ add_task: { phase: "phase-1", content: 7 } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("add_task.content must be a string");
  });

  it("rejects an empty task id on remove_task", async () => {
    const r = await run({ remove_task: { id: "" } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("remove_task.id must be a string");
  });

  it("applies a batch update even when one id is unknown", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }, { content: "a2" }] } });
    const r = await run({ update: { ids: ["task-1", "task-404"], status: "completed" } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('Task "task-404" not found');
    expect(r.details.phases[0].tasks[0].status).toBe("completed");
  });
});

describe("empty-task phases", () => {
  it("keeps a phase with no tasks and reports an empty list", async () => {
    const r = await run({ add_phase: { name: "Empty" } });
    expect(r.isError).toBe(false);
    expect(r.details.phases).toHaveLength(1);
    expect(r.details.phases[0].tasks).toEqual([]);
    expect(r.content[0].text).toContain("Todo list cleared.");
  });

  it("can add tasks to a phase created empty", async () => {
    await run({ add_phase: { name: "Empty" } });
    const r = await run({ add_task: { phase: "phase-1", content: "later" } });
    expect(r.isError).toBe(false);
    expect(r.details.phases[0].tasks[0].content).toBe("later");
  });
});

describe("errors are surfaced, not thrown", () => {
  it("returns an isError result instead of rejecting", async () => {
    await expect(run({ add_phase: { tasks: [{ content: "x" }] } })).resolves.toMatchObject({
      isError: true,
    });
  });

  it("does not persist when the operation failed", async () => {
    await run({ add_phase: { name: {} } });
    expect(existsSync(join(cwd, ".piclaw", "agent", "todos.json"))).toBe(false);
  });
});