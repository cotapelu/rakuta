/**
 * tests/todos-tool.test.ts
 *
 * Full coverage for the phased, file-persisted `todos` tool.
 *
 * Two facts of the runtime shape the harness below:
 *
 * - state lives in a `WeakMap` keyed by `ExtensionContext`, so one context per
 *   test plays the role of one agent session;
 * - the state is only (re)loaded when the `session_start` / `session_tree`
 *   event fires — `execute` never re-reads the file on its own. `newSession()`
 *   reproduces that event so "reload from disk" can be tested.
 *
 * Every test gets its own temporary `cwd`, so the repository's own
 * `.piclaw/agent/todos.json` is never touched.
 */

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerTodosTool } from "../extensions/tools/todos-tool.js";

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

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

/** Fire the session events a brand new session would receive. */
function newSession(): void {
  for (const fn of handlers.session_start ?? []) fn({}, context);
  for (const fn of handlers.session_tree ?? []) fn({}, context);
}

async function run(params: any, target: any = tool, session: any = context): Promise<any> {
  return target.execute("call-1", params, undefined, undefined, session);
}

/** Flat view of every task across every phase, for readable assertions. */
interface FlatTask {
  id: string;
  content: string;
  status: string;
  phase: string;
  notes?: string;
  details?: string;
}

function tasks(details: any): FlatTask[] {
  return (details.phases as any[]).flatMap((p: any) =>
    p.tasks.map((t: any) => ({
      id: t.id,
      content: t.content,
      status: t.status,
      phase: p.name,
      notes: t.notes,
      details: t.details,
    }))
  );
}

function byId(details: any, id: string) {
  return tasks(details).find((t) => t.id === id);
}

/** The on-disk envelope. */
function disk(): any {
  return JSON.parse(readFileSync(join(cwd, ".piclaw", "agent", "todos.json"), "utf-8"));
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "todos-test-"));
  handlers = {};
  context = { cwd, sessionManager: { getBranch: () => [] } };
  tool = makeTool(handlers);
  newSession();
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// add_phase
// ---------------------------------------------------------------------------

describe("add_phase", () => {
  it("creates a phase with tasks and returns generated ids", async () => {
    const r = await run({ add_phase: { name: "Phase A", tasks: [{ content: "t1" }, { content: "t2" }] } });
    expect(r.isError).toBe(false);
    expect(r.details.phases).toHaveLength(1);
    expect(r.details.phases[0]).toMatchObject({ id: "phase-1", name: "Phase A" });
    expect(r.details.phases[0].tasks.map((t: any) => t.id)).toEqual(["task-1", "task-2"]);
  });

  it("auto-promotes the first pending task to in_progress", async () => {
    const r = await run({ add_phase: { name: "P", tasks: [{ content: "a" }, { content: "b" }] } });
    expect(tasks(r.details).map((t) => t.status)).toEqual(["in_progress", "pending"]);
  });

  it("keeps only one in_progress across phases", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }, { content: "a2" }] } });
    const r = await run({ add_phase: { name: "B", tasks: [{ content: "b1" }, { content: "b2" }] } });
    expect(tasks(r.details).filter((t) => t.status === "in_progress")).toHaveLength(1);
    expect(byId(r.details, "task-1").status).toBe("in_progress");
    expect(byId(r.details, "task-3").status).toBe("pending");
  });

  it("persists nextTaskId / nextPhaseId so ids continue after a reload", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }] } });
    await run({ add_phase: { name: "B", tasks: [{ content: "b1" }] } });
    expect(disk()).toMatchObject({ version: 1, nextTaskId: 3, nextPhaseId: 3 });
    expect(disk().updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("rejects a phase without a name", async () => {
    const r = await run({ add_phase: { tasks: [{ content: "x" }] } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("add_phase.name must be a string");
  });

  it("splits a comma-separated tasks string instead of rejecting it", async () => {
    const r = await run({ add_phase: { name: "P", tasks: "one, two" } });
    expect(r.isError).toBe(false);
    expect(r.details.phases[0].tasks.map((t: any) => t.content)).toEqual(["one", "two"]);
  });

  it("rejects a task list that is neither an array nor a string", async () => {
    const r = await run({ add_phase: { name: "P", tasks: 42 } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("add_phase.tasks must be an array");
  });
});

// ---------------------------------------------------------------------------
// add_task
// ---------------------------------------------------------------------------

describe("add_task", () => {
  beforeEach(async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }] } });
  });

  it("targets a phase by id", async () => {
    const r = await run({ add_task: { phase: "phase-1", content: "a2" } });
    expect(r.isError).toBe(false);
    expect(byId(r.details, "task-2")).toMatchObject({ content: "a2", phase: "A" });
  });

  it("targets a phase by name", async () => {
    const r = await run({ add_task: { phase: "A", content: "a2" } });
    expect(r.isError).toBe(false);
    expect(byId(r.details, "task-2").content).toBe("a2");
  });

  it("rejects an unknown phase", async () => {
    const r = await run({ add_task: { phase: "phase-9", content: "x" } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('Phase "phase-9" not found');
  });

  it("rejects a missing content", async () => {
    const r = await run({ add_task: { phase: "phase-1" } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("add_task.content must be a string");
  });
});

// ---------------------------------------------------------------------------
// update
// ---------------------------------------------------------------------------

describe("update", () => {
  beforeEach(async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }, { content: "a2" }] } });
  });

  it("marks a task completed and promotes the next pending task", async () => {
    const r = await run({ update: { id: "task-1", status: "completed" } });
    expect(r.isError).toBe(false);
    expect(byId(r.details, "task-1").status).toBe("completed");
    expect(byId(r.details, "task-2").status).toBe("in_progress");
  });

  it("collapses a second in_progress back to pending", async () => {
    const r = await run({ update: { id: "task-2", status: "in_progress" } });
    expect(byId(r.details, "task-1").status).toBe("in_progress");
    expect(byId(r.details, "task-2").status).toBe("pending");
  });

  it("updates content, notes and details", async () => {
    const r = await run({
      update: { id: "task-1", content: "rewritten", notes: "why", details: "multiline\ncontext" },
    });
    expect(byId(r.details, "task-1")).toMatchObject({
      content: "rewritten",
      notes: "why",
      details: "multiline\ncontext",
    });
  });

  it("updates several tasks in one call via ids", async () => {
    const r = await run({ update: { ids: ["task-1", "task-2"], status: "completed" } });
    expect(tasks(r.details).every((t) => t.status === "completed")).toBe(true);
  });

  it("rejects a missing id", async () => {
    const r = await run({ update: { status: "completed" } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("'id' (string) or 'ids'");
  });

  it("rejects an unknown id", async () => {
    const r = await run({ update: { id: "task-99", status: "completed" } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('Task "task-99" not found');
  });

  it("rejects an invalid status", async () => {
    const r = await run({ update: { id: "task-1", status: "done" } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Invalid status");
  });

  it("rejects the status but still applies the other fields of the same update", async () => {
    const r = await run({ update: { id: "task-1", status: "nope", content: "rewritten" } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Invalid status: nope");
    // jf applies the fields it could validate and reports the one it could not.
    expect(byId(r.details, "task-1").content).toBe("rewritten");
    expect(byId(r.details, "task-1").status).not.toBe("nope");
  });
});

// ---------------------------------------------------------------------------
// remove_task / delete / list
// ---------------------------------------------------------------------------

describe("remove_task", () => {
  beforeEach(async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }, { content: "a2" }] } });
  });

  it("removes the task with that id", async () => {
    const r = await run({ remove_task: { id: "task-2" } });
    expect(r.isError).toBe(false);
    expect(tasks(r.details).map((t) => t.id)).toEqual(["task-1"]);
  });

  it("promotes the next pending task when the active one is removed", async () => {
    const r = await run({ remove_task: { id: "task-1" } });
    expect(byId(r.details, "task-2").status).toBe("in_progress");
  });

  it("rejects a missing id", async () => {
    const r = await run({ remove_task: {} });
    expect(r.isError).toBe(true);
  });

  it("rejects an unknown id", async () => {
    const r = await run({ remove_task: { id: "task-42" } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('Task "task-42" not found');
  });
});

describe("delete", () => {
  it("empties the list and reports it", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }] } });
    const r = await run({ delete: {} });
    expect(r.isError).toBe(false);
    expect(r.details.phases).toEqual([]);
    expect(r.content[0].text).toContain("Todo list cleared.");
  });

  it("resets the id counter", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }] } });
    await run({ delete: {} });
    expect(disk()).toMatchObject({ phases: [], nextTaskId: 1, nextPhaseId: 1 });
    const r = await run({ add_phase: { name: "B", tasks: [{ content: "b1" }] } });
    expect(tasks(r.details)[0].id).toBe("task-1");
  });
});

describe("list", () => {
  it("reports an empty list without error", async () => {
    const r = await run({ list: {} });
    expect(r.isError).toBe(false);
    expect(r.content[0].text).toContain("Todo list cleared.");
    expect(r.details.phases).toEqual([]);
  });

  it("renders every task with id, status and phase", async () => {
    await run({ add_phase: { name: "Alpha", tasks: [{ content: "first" }, { content: "second" }] } });
    const r = await run({ list: {} });
    const text = r.content[0].text;
    expect(text).toContain('Phase 1/1 "Alpha"');
    expect(text).toContain("task-1 first [in_progress]");
    expect(text).toContain("task-2 second [pending]");
  });

  it("does not persist: list leaves the file untouched", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }] } });
    const before = readFileSync(join(cwd, ".piclaw", "agent", "todos.json"), "utf-8");
    await run({ list: {} });
    expect(readFileSync(join(cwd, ".piclaw", "agent", "todos.json"), "utf-8")).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// persistence
// ---------------------------------------------------------------------------

describe("persistence", () => {
  it("writes the todo file atomically and leaves no temp files behind", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }] } });
    expect(existsSync(join(cwd, ".piclaw", "agent", "todos.json"))).toBe(true);
    const leftovers = readdirSync(join(cwd, ".piclaw", "agent")).filter((f) =>
      f.startsWith("todos.json.tmp.")
    );
    expect(leftovers).toEqual([]);
  });

  it("reloads the phases a previous session wrote to disk", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }, { content: "a2" }] } });
    await run({ update: { id: "task-2", status: "completed" } });

    // A second context is a new session: the state has to be recovered from
    // the file the first one wrote, which only happens on the session event.
    context = { cwd, sessionManager: { getBranch: () => [] } };
    tool = makeTool(handlers);
    newSession();

    const r = await run({ list: {} });
    expect(byId(r.details, "task-1").content).toBe("a1");
    expect(byId(r.details, "task-2").status).toBe("completed");
    expect(r.details.storage).toBe("file");
  });

  it("starts empty and reports memory storage when no file exists", async () => {
    const r = await run({ list: {} });
    expect(r.details.storage).toBe("memory");
    expect(r.details.phases).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// tool shape
// ---------------------------------------------------------------------------

describe("tool shape", () => {
  it("has the expected name and hints", () => {
    expect(tool.name).toBe("todos");
    expect(tool.description).toContain("add_phase");
    expect(tool.description).toContain(".piclaw/agent/todos.json");
  });

  it("advertises the operation-key calling convention", () => {
    const joined = [...tool.promptGuidelines, tool.promptSnippet].join("\n");
    expect(joined).toContain("Operation is the KEY");
    for (const op of ["add_phase", "add_task", "update", "remove_task", "delete", "list"]) {
      expect(joined).toContain(op);
    }
  });
});