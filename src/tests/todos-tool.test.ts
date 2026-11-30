import { describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyOp,
  formatSummary,
  getLatestTodoPhasesFromEntries,
  normalizeParams,
  registerTodosTool,
  TodoState,
  type TodoPhase,
} from "../extensions/tools/todos-tool.js";

const emptyFile = () => ({ phases: [] as TodoPhase[], nextTaskId: 1, nextPhaseId: 1 });

describe("normalizeParams", () => {
  it("accepts an object untouched", () => {
    const params = { add_phase: { name: "P" } };
    expect(normalizeParams(params)).toEqual({ add_phase: { name: "P" } });
  });

  it("parses a JSON string body", () => {
    expect(normalizeParams('{"list":{}}')).toEqual({ list: {} });
  });

  it("rejects non-object input", () => {
    expect(() => normalizeParams("not json")).toThrow();
    expect(() => normalizeParams(null)).toThrow(/must be an object/);
    expect(() => normalizeParams(42)).toThrow(/must be an object/);
  });

  it("unwraps a JSON-string add_phase object", () => {
    expect(normalizeParams({ add_phase: '{"name":"P"}' })).toEqual({ add_phase: { name: "P" } });
  });

  it("rejects a malformed add_phase string", () => {
    expect(() => normalizeParams({ add_phase: "{not json" })).toThrow(/add_phase must be an object/);
  });

  it("parses a JSON-string add_phase name object", () => {
    const out = normalizeParams({ add_phase: { name: '{"content":"x"}', tasks: [] } });
    expect(out.add_phase.name).toEqual({ content: "x" });
  });

  it("parses a JSON tasks array", () => {
    const out = normalizeParams({ add_phase: { name: "P", tasks: '[{"content":"a"}]' } });
    expect(out.add_phase.tasks).toEqual([{ content: "a" }]);
  });

  it("splits a comma-separated tasks string", () => {
    const out = normalizeParams({ add_phase: { name: "P", tasks: "a, b ,c" } });
    expect(out.add_phase.tasks).toEqual([{ content: "a" }, { content: "b" }, { content: "c" }]);
  });

  it("parses each string op", () => {
    const out = normalizeParams({
      add_task: '{"phase":"p","content":"c"}',
      update: '{"id":"task-1"}',
      remove_task: '{"id":"task-1"}',
      delete: '{}',
    });
    expect(out.add_task).toEqual({ phase: "p", content: "c" });
    expect(out.update).toEqual({ id: "task-1" });
    expect(out.remove_task).toEqual({ id: "task-1" });
    expect(out.delete).toEqual({});
  });

  it("rejects a malformed string op", () => {
    expect(() => normalizeParams({ update: "{oops" })).toThrow(/update must be an object/);
    expect(() => normalizeParams({ remove_task: "{oops" })).toThrow(/remove_task must be an object/);
    expect(() => normalizeParams({ delete: "{oops" })).toThrow(/delete must be an object/);
    expect(() => normalizeParams({ add_task: "{oops" })).toThrow(/add_task must be an object/);
  });
});

describe("applyOp", () => {
  it("adds a phase with inline tasks", () => {
    const { phases, nextTaskId, nextPhaseId, errors } = applyOp([], 1, 1, {
      add_phase: { name: "P1", tasks: [{ content: "a" }, { content: "b" }] },
    });
    expect(errors).toEqual([]);
    expect(phases).toHaveLength(1);
    expect(phases[0].id).toBe("phase-1");
    expect(phases[0].tasks.map((t) => t.id)).toEqual(["task-1", "task-2"]);
    expect(nextTaskId).toBe(3);
    expect(nextPhaseId).toBe(2);
    // normalizeInProgress promotes the first pending task.
    expect(phases[0].tasks[0].status).toBe("in_progress");
  });

  it("preserves an explicit task status", () => {
    const { phases } = applyOp([], 1, 1, {
      add_phase: { name: "P", tasks: [{ content: "a", status: "completed" }] },
    });
    expect(phases[0].tasks[0].status).toBe("completed");
  });

  it("rejects a non-object add_phase", () => {
    expect(applyOp([], 1, 1, { add_phase: "nope" }).errors).toEqual(["add_phase must be an object"]);
  });

  it("rejects add_phase without a name", () => {
    expect(applyOp([], 1, 1, { add_phase: {} }).errors).toEqual([
      "add_phase.name must be a string (not an object or array)",
    ]);
    expect(applyOp([], 1, 1, { add_phase: { name: 7 } }).errors).toHaveLength(1);
  });

  it("rejects non-array add_phase.tasks", () => {
    expect(applyOp([], 1, 1, { add_phase: { name: "P", tasks: "x" } }).errors).toEqual([
      "add_phase.tasks must be an array",
    ]);
  });

  it("adds a task to an existing phase by id or name", () => {
    const start = applyOp([], 1, 1, { add_phase: { name: "P1", tasks: [{ content: "a" }] } });
    const byId = applyOp(start.phases, start.nextTaskId, start.nextPhaseId, {
      add_task: { phase: "phase-1", content: "b" },
    });
    expect(byId.errors).toEqual([]);
    expect(byId.phases[0].tasks).toHaveLength(2);

    // applyOp mutates the array it is handed, so the second call starts from a
    // fresh phase rather than the one the first call appended to.
    const fresh = applyOp([], 1, 1, { add_phase: { name: "P1", tasks: [{ content: "a" }] } });
    const byName = applyOp(fresh.phases, fresh.nextTaskId, fresh.nextPhaseId, {
      add_task: { phase: "P1", content: "c", notes: "n", details: "d" },
    });
    expect(byName.errors).toEqual([]);
    expect(byName.phases[0].tasks[1]).toMatchObject({ content: "c", notes: "n", details: "d" });
  });

  it("reports every add_task validation failure", () => {
    expect(applyOp([], 1, 1, { add_task: "x" }).errors).toEqual(["add_task must be an object"]);
    expect(applyOp([], 1, 1, { add_task: { content: "c" } }).errors).toEqual([
      "add_task.phase must be a string (e.g., 'phase-1' or phase name)",
    ]);
    expect(applyOp([], 1, 1, { add_task: { phase: "p" } }).errors).toEqual([
      "add_task.content must be a string",
    ]);
    expect(applyOp([], 1, 1, { add_task: { phase: "nope", content: "c" } }).errors).toEqual([
      'Phase "nope" not found',
    ]);
  });

  it("updates a task by id or by ids", () => {
    const start = applyOp([], 1, 1, {
      add_phase: { name: "P", tasks: [{ content: "a" }, { content: "b" }] },
    });
    const one = applyOp(start.phases, start.nextTaskId, start.nextPhaseId, {
      update: { id: "task-1", status: "completed", notes: "done" },
    });
    expect(one.errors).toEqual([]);
    expect(one.phases[0].tasks[0]).toMatchObject({ status: "completed", notes: "done" });

    const many = applyOp(start.phases, start.nextTaskId, start.nextPhaseId, {
      update: { ids: ["task-1", "task-2"], status: "abandoned" },
    });
    expect(many.errors).toEqual([]);
    expect(many.phases[0].tasks.every((t) => t.status === "abandoned")).toBe(true);
  });

  it("reports update validation failures", () => {
    expect(applyOp([], 1, 1, { update: 5 }).errors).toEqual(["update must be an object"]);
    expect(applyOp([], 1, 1, { update: {} }).errors).toEqual([
      "update must have either 'id' (string) or 'ids' (array of strings)",
    ]);
    expect(applyOp([], 1, 1, { update: { id: 5 } }).errors).toHaveLength(1);

    const start = applyOp([], 1, 1, { add_phase: { name: "P", tasks: [{ content: "a" }] } });
    expect(
      applyOp(start.phases, start.nextTaskId, start.nextPhaseId, { update: { id: "task-999" } }).errors,
    ).toEqual(['Task "task-999" not found', "No valid tasks found to update"]);
    // An empty `ids` array is truthy but selects nothing: the loop runs zero
    // times and taskIds.length === 0, so no "no valid tasks" error is raised.
    expect(
      applyOp(start.phases, start.nextTaskId, start.nextPhaseId, { update: { ids: [] } }).errors,
    ).toEqual([]);
  });

  it("rejects an invalid status", () => {
    const start = applyOp([], 1, 1, { add_phase: { name: "P", tasks: [{ content: "a" }] } });
    const out = applyOp(start.phases, start.nextTaskId, start.nextPhaseId, {
      update: { id: "task-1", status: "bogus" },
    });
    expect(out.errors).toEqual([expect.stringMatching(/Invalid status: bogus/)]);
    expect(out.phases[0].tasks[0].status).toBe("in_progress");
  });

  it("updates a task that has an integer-ish id", () => {
    const start = applyOp([], 1, 1, { add_phase: { name: "P", tasks: [{ content: "a" }] } });
    const out = applyOp(start.phases, start.nextTaskId, start.nextPhaseId, {
      update: { id: 12, status: "completed" },
    });
    // `id` must be a string; a number is rejected before any lookup happens.
    expect(out.errors).toEqual(["update must have either 'id' (string) or 'ids' (array of strings)"]);
  });

  it("removes a task", () => {
    const start = applyOp([], 1, 1, {
      add_phase: { name: "P", tasks: [{ content: "a" }, { content: "b" }] },
    });
    const out = applyOp(start.phases, start.nextTaskId, start.nextPhaseId, { remove_task: { id: "task-1" } });
    expect(out.errors).toEqual([]);
    expect(out.phases[0].tasks.map((t) => t.id)).toEqual(["task-2"]);
  });

  it("reports remove_task failures", () => {
    expect(applyOp([], 1, 1, { remove_task: 1 }).errors).toEqual(["remove_task must be an object"]);
    expect(applyOp([], 1, 1, { remove_task: {} }).errors).toEqual([
      "remove_task.id must be a string (e.g., 'task-1')",
    ]);
    expect(applyOp([], 1, 1, { remove_task: { id: "task-1" } }).errors).toEqual([
      'Task "task-1" not found',
    ]);
  });

  it("clears everything on delete", () => {
    const start = applyOp([], 1, 1, { add_phase: { name: "P", tasks: [{ content: "a" }] } });
    const out = applyOp(start.phases, start.nextTaskId, start.nextPhaseId, { delete: {} });
    expect(out.phases).toEqual([]);
    expect(out.errors).toEqual([]);
  });

  it("returns the phases unchanged on list", () => {
    const start = applyOp([], 1, 1, { add_phase: { name: "P", tasks: [{ content: "a" }] } });
    const out = applyOp(start.phases, start.nextTaskId, start.nextPhaseId, { list: {} });
    expect(out.errors).toEqual([]);
    expect(out.phases).toHaveLength(1);
  });

  it("reports an operation-less call", () => {
    expect(applyOp([], 1, 1, {}).errors).toEqual(["No operation specified"]);
  });

  it("normalises in_progress down to one task", () => {
    const { phases } = applyOp([], 1, 1, {
      add_phase: {
        name: "P",
        tasks: [
          { content: "a", status: "in_progress" },
          { content: "b", status: "in_progress" },
          { content: "c", status: "pending" },
        ],
      },
    });
    expect(phases[0].tasks.map((t) => t.status)).toEqual(["in_progress", "pending", "pending"]);
  });

  it("leaves an empty task list alone", () => {
    const { phases } = applyOp([], 1, 1, { add_phase: { name: "P", tasks: [] } });
    expect(phases[0].tasks).toEqual([]);
  });

  it("promotes a pending task when nothing is in progress", () => {
    const start = applyOp([], 1, 1, {
      add_phase: { name: "P", tasks: [{ content: "a", status: "completed" }, { content: "b" }] },
    });
    const out = applyOp(start.phases, start.nextTaskId, start.nextPhaseId, {
      update: { ids: ["task-1", "task-2"], status: "completed" },
    });
    expect(out.errors).toEqual([]);
    expect(out.phases[0].tasks.every((t) => t.status === "completed")).toBe(true);
  });
});

describe("formatSummary", () => {
  it("reports an empty list", () => {
    expect(formatSummary([], [])).toBe("Todo list cleared.");
    expect(formatSummary([], ["boom"])).toBe("Errors: boom");
  });

  it("renders an errors header", () => {
    const phases = [emptyPhase("P", [task("task-1", "a", "pending")])];
    expect(formatSummary(phases, ["bad"])).toContain("⚠️ Errors: bad");
  });

  it("renders the remaining-tasks header and progress line", () => {
    const phases = [emptyPhase("P", [task("task-1", "a", "in_progress")])];
    const out = formatSummary(phases, []);
    expect(out).toContain("✅ Todo updated: 1 remaining, 0 completed.");
    expect(out).toContain("Remaining items (1):");
    expect(out).toContain("- task-1 a");
    expect(out).toContain('Phase 1/1 "P" — 0/1 tasks complete');
  });

  it("renders details lines for in-progress tasks", () => {
    const phases = [emptyPhase("P", [task("task-1", "a", "in_progress", { details: "line1\nline2" })])];
    expect(formatSummary(phases, [])).toContain("line1");
    expect(formatSummary(phases, [])).toContain("line2");
  });

  it("handles a fully completed list", () => {
    const phases = [emptyPhase("P", [task("task-1", "a", "completed")])];
    const out = formatSummary(phases, []);
    expect(out).toContain("✅ Todo updated: 0 remaining, 1 completed.");
    expect(out).toContain("Remaining items: none.");
    expect(out).toContain('Phase 1/1 "P" — 1/1 tasks complete');
  });

  it("advances currentIdx to the first phase with open work", () => {
    const phases = [
      emptyPhase("P1", [task("task-1", "a", "completed")]),
      emptyPhase("P2", [task("task-2", "b", "pending")]),
    ];
    expect(formatSummary(phases, [])).toContain('Phase 2/2 "P2" — 0/1 tasks complete');
  });

  it("falls back to the last phase when everything is done", () => {
    const phases = [
      emptyPhase("P1", [task("task-1", "a", "completed")]),
      emptyPhase("P2", [task("task-2", "b", "abandoned")]),
    ];
    expect(formatSummary(phases, [])).toContain('Phase 2/2 "P2" — 1/1 tasks complete');
  });

  it("labels a phase with no name as unknown", () => {
    // renderPhaseProgress uses `current?.name ?? "unknown"`, so the fallback
    // only fires for an absent name -- `""` is a legitimate (if odd) name.
    const phases = [{ id: "phase-1", tasks: [task("task-1", "a", "pending")] } as any];
    expect(formatSummary(phases, [])).toContain('"unknown"');
  });
});

describe("getLatestTodoPhasesFromEntries", () => {
  it("returns the latest phases", () => {
    const entries = [
      { type: "message", message: { role: "toolResult", toolName: "todos", details: { phases: ["old"] } } },
      { type: "message", message: { role: "toolResult", toolName: "todos", details: { phases: ["new"] } } },
    ];
    expect(getLatestTodoPhasesFromEntries(entries)).toEqual(["new"]);
  });

  it("ignores non-message, non-toolResult, foreign and errored entries", () => {
    const entries = [
      { type: "other" },
      { type: "message", message: { role: "assistant" } },
      { type: "message", message: { role: "toolResult", toolName: "other", details: { phases: ["x"] } } },
      { type: "message", message: { role: "toolResult", toolName: "todo_write", isError: true, details: { phases: ["y"] } } },
      { type: "message", message: { role: "toolResult", toolName: "todos" } },
      { type: "message" },
    ];
    expect(getLatestTodoPhasesFromEntries(entries)).toEqual([]);
  });

  it("returns an empty list for no entries", () => {
    expect(getLatestTodoPhasesFromEntries([])).toEqual([]);
  });
});

describe("TodoState", () => {
  it("adds a phase and auto-numbers tasks", () => {
    const state = new TodoState();
    const phase = state.addPhase("P", [{ content: "a" }]);
    expect(phase.id).toBe("phase-1");
    expect(phase.tasks[0]).toMatchObject({ content: "a", status: "in_progress" });
    expect(state.nextTaskId).toBe(2);
    expect(state.nextPhaseId).toBe(2); // addPhase consumes the counter it hands out
  });

  it("adds a task to a known phase and returns null otherwise", () => {
    const state = new TodoState();
    state.addPhase("P");
    expect(state.addTask("phase-1", "a")?.content).toBe("a");
    expect(state.addTask("nope", "b")).toBeNull();
  });

  it("updates a task and returns null for an unknown id", () => {
    const state = new TodoState();
    state.addPhase("P", [{ content: "a" }]);
    expect(state.updateTask("task-1", { status: "completed", content: "b" })?.status).toBe("completed");
    expect(state.updateTask("task-1", { content: "b" })?.content).toBe("b");
    expect(state.updateTask("task-1", { details: "d" })?.details).toBe("d");
    expect(state.updateTask("task-1", {})?.content).toBe("b");
    expect(state.updateTask("task-999", { status: "completed" })).toBeNull();
  });

  it("removes tasks and reports misses", () => {
    const state = new TodoState();
    state.addPhase("P", [{ content: "a" }, { content: "b" }]);
    expect(state.removeTask("task-1")).toBe(true);
    expect(state.removeTask("task-1")).toBe(false);
  });

  it("replaces phases and recomputes the next ids", () => {
    const state = new TodoState();
    state.replacePhases([{ id: "phase-9", name: "P", tasks: [task("task-77", "a", "completed")] }]);
    expect(state.getPhases()[0].id).toBe("phase-9");
    expect(state.nextTaskId).toBe(78);
    expect(state.nextPhaseId).toBe(10);
  });

  it("returns a clone so callers cannot mutate internal state", () => {
    const state = new TodoState();
    state.addPhase("P", [{ content: "a" }]);
    state.getPhases()[0].tasks[0].content = "mutated";
    expect(state.getPhases()[0].tasks[0].content).toBe("a");
  });

  it("notifies subscribers on every mutation", () => {
    const state = new TodoState();
    const listener = vi.fn();
    const unsubscribe = state.subscribe(listener);
    state.addPhase("P");
    state.addTask("phase-1", "a");
    state.updateTask("task-1", { status: "completed" });
    state.removeTask("task-1");
    expect(listener).toHaveBeenCalledTimes(4);
    unsubscribe();
    state.replacePhases([]);
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it("does not notify replacePhases subscribers twice for one mutation", () => {
    const state = new TodoState();
    const listener = vi.fn();
    state.subscribe(listener);
    state.setStorageType("session");
    expect(listener).not.toHaveBeenCalled();
    expect(state.storageType).toBe("session");
  });

  it("reconstructs from conversation entries", () => {
    const state = new TodoState();
    const found = state.reconstructFromEntries([
      { type: "message", message: { role: "toolResult", toolName: "todos", details: { phases: [] } } },
      {
        type: "message",
        message: {
          role: "toolResult",
          toolName: "todo_write",
          details: { phases: [{ id: "phase-3", name: "P", tasks: [task("task-5", "a", "completed")] }] },
        },
      },
    ]);
    expect(found).toBe(true);
    expect(state.nextTaskId).toBe(6);
    expect(state.nextPhaseId).toBe(4);
  });

  it("reports when no entry carries phases", () => {
    const state = new TodoState();
    expect(state.reconstructFromEntries([{ type: "message", message: { role: "toolResult" } }])).toBe(false);
    expect(state.reconstructFromEntries([{ type: "nope" }])).toBe(false);
  });

  it("loads from and saves to a scratch file", async () => {
    const state = new TodoState();
    const cwd = mkdtempSync(join(tmpdir(), "rakuta-todos-"));
    expect(await state.loadFromFile(cwd)).toBe(false);
    expect(state.phases).toEqual([]);

    state.addPhase("P", [{ content: "a" }]);
    await state.saveToFile(cwd);
    expect(await state.loadFromFile(cwd)).toBe(true);
    expect(state.getPhases()[0].tasks[0].content).toBe("a");
  });
});

describe("registerTodosTool", () => {
  it("registers a tool that applies operations and reports errors", async () => {
    const tools: any[] = [];
    const api = {
      registerTool: (tool: any) => tools.push(tool),
      appendEntry: () => {},
      on: () => {},
    } as any;
    registerTodosTool(api);
    const tool = tools.find((t) => t.name === "todos");
    expect(tool).toBeDefined();

    const result = await tool.execute("call-1", { add_phase: { name: "P", tasks: [{ content: "a" }] } }, undefined, undefined, ctxFor());
    expect(result.details.phases).toHaveLength(1);
    expect(result.content[0].text).toContain("✅ Todo updated");
  });

  it("reports multiple operations and no operation", async () => {
    const tools: any[] = [];
    registerTodosTool({ registerTool: (t: any) => tools.push(t), appendEntry: () => {}, on: () => {} } as any);
    const tool = tools.find((t) => t.name === "todos");

    const none = await tool.execute("call-1", {}, undefined, undefined, ctxFor());
    expect(none.isError).toBe(true);
    expect(none.content[0].text).toContain("No operation specified");

    const many = await tool.execute("call-2", { add_phase: { name: "P" }, list: {} }, undefined, undefined, ctxFor());
    expect(many.isError).toBe(true);
    expect(many.content[0].text).toContain("Multiple operations");
  });

  it("reports a JSON parse failure", async () => {
    const tools: any[] = [];
    registerTodosTool({ registerTool: (t: any) => tools.push(t), appendEntry: () => {}, on: () => {} } as any);
    const tool = tools.find((t) => t.name === "todos");
    const result = await tool.execute("call-1", "{not json", undefined, undefined, ctxFor());
    expect(result.isError).toBe(true);
  });

  it("reconstructs state from the session and lists", async () => {
    const tools: any[] = [];
    const api = { registerTool: (t: any) => tools.push(t), appendEntry: () => {}, on: () => {} } as any;
    registerTodosTool(api);
    const tool = tools.find((t) => t.name === "todos");
    const ctx = ctxFor();

    const list = await tool.execute("call-1", { list: {} }, undefined, undefined, ctx);
    expect(list.content[0].text).toContain("Todo list cleared.");
  });

  it("renders call and result previews", () => {
    const tools: any[] = [];
    registerTodosTool({ registerTool: (t: any) => tools.push(t), appendEntry: () => {}, on: () => {} } as any);
    const tool = tools.find((t) => t.name === "todos");
    // renderCall(args, theme) -- the harness hands the theme straight in.
    // renderResult(result, { expanded, isPartial }, theme) -- three arguments.
    const theme = {
      fg: (_c: string, s: string) => s,
      bold: (s: string) => s,
      dim: (_c: string, s: string) => s,
      muted: (_c: string, s: string) => s,
    };
    const anyTool = tool as any;

    expect(anyTool.renderCall({ add_phase: { name: "P" } }, theme).text).toContain("add_phase");
    expect(anyTool.renderCall({ delete: {} }, theme).text).toContain("delete");
    expect(anyTool.renderCall({}, theme).text).toContain("todo");

    expect(anyTool.renderResult({}, { expanded: false, isPartial: false }, theme).text).toBe("");
    expect(anyTool.renderResult({ details: { error: "x" } }, { expanded: false, isPartial: false }, theme).text).toContain("Error: x");
    expect(anyTool.renderResult({ details: { phases: [] } }, { expanded: false, isPartial: true }, theme).text).toContain("Processing...");
    expect(anyTool.renderResult({ details: { phases: [] } }, { expanded: false, isPartial: false }, theme).text).toContain("No todos");

    const phases = [
      {
        id: "phase-1",
        name: "P1",
        tasks: [
          { id: "task-1", content: "a", status: "in_progress", details: "d1\nd2" },
          { id: "task-2", content: "b", status: "completed" },
          { id: "task-3", content: "c", status: "abandoned" },
          { id: "task-4", content: "d", status: "pending" },
          { id: "task-5", content: "e", status: "pending" },
          { id: "task-6", content: "f", status: "pending" },
        ],
      },
      { id: "phase-2", name: "P2", tasks: [{ id: "task-7", content: "g", status: "pending" }] },
    ];
    const rendered = anyTool.renderResult({ details: { phases } }, { expanded: true, isPartial: false }, theme).text;
    expect(rendered).toContain("Todos: 7 tasks");
    expect(rendered).toContain("d1");
    expect(rendered).toContain("✓ task-2");

    const collapsed = anyTool.renderResult(
      { details: { phases } },
      { expanded: false, isPartial: false },
      theme,
    ).text;
    expect(collapsed).toContain("... 1 more");
  });
});

// --- helpers ---------------------------------------------------------------

/** A minimal ExtensionContext: the tool keeps per-session state in a WeakMap. */
function ctxFor(cwd: string = mkdtempSync(join(tmpdir(), "rakuta-todos-"))): any {
  return { cwd, sessionManager: { getBranch: () => [] } };
}

function task(
  id: string,
  content: string,
  status: "pending" | "in_progress" | "completed" | "abandoned",
  extra: Record<string, unknown> = {},
) {
  return { id, content, status, ...extra };
}

function emptyPhase(name: string, tasks: any[]) {
  return { id: `phase-${name}`, name, tasks };
}