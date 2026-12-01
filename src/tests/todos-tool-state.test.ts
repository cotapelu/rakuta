/**
 * `todos-tool.ts` — the state class and operation arms the two existing
 * suites leave open (25 branch sites): the TodoState mutation API, applyOp's
 * update/remove paths and validation errors, formatSummary's multi-phase
 * summary, and normalizeParams' JSON-field handling.
 */

import { describe, expect, it } from "vitest";
import {
  applyOp,
  formatSummary,
  normalizeParams,
  TodoState,
  type TodoPhase,
} from "../extensions/tools/todos-tool.js";

const phase = (id: string, name: string, tasks: any[] = []): TodoPhase =>
  ({ id, name, tasks }) as TodoPhase;

const task = (id: string, content: string, status = "pending", extra: Record<string, unknown> = {}) =>
  ({ id, content, status, ...extra });

describe("TodoState mutation API", () => {
  it("adds a task to a known phase and rejects an unknown one", () => {
    const state = new TodoState();
    state.phases = [phase("phase-1", "P")];
    const added = state.addTask("phase-1", "write tests", "n", "d");
    expect(added).toMatchObject({ id: "task-1", content: "write tests", notes: "n", details: "d" });
    expect(state.addTask("nope", "x")).toBeNull();
  });

  it("updates each mutable field and rejects an unknown task", () => {
    const state = new TodoState();
    state.phases = [phase("phase-1", "P", [task("task-1", "a")])];
    const updated = state.updateTask("task-1", { status: "completed", content: "b", notes: "n", details: "d" });
    expect(updated).toMatchObject({ status: "completed", content: "b", notes: "n", details: "d" });
    expect(state.updateTask("nope", { status: "completed" })).toBeNull();
  });

  it("removes an existing task and reports a missing one", () => {
    const state = new TodoState();
    state.phases = [phase("phase-1", "P", [task("task-1", "a")])];
    expect(state.removeTask("task-1")).toBe(true);
    expect(state.phases[0].tasks).toHaveLength(0);
    expect(state.removeTask("task-1")).toBe(false);
  });

  it("replaces phases wholesale and re-derives the id counters", () => {
    const state = new TodoState();
    state.replacePhases([phase("phase-7", "P", [task("task-9", "a", "completed")])]);
    expect(state.getPhases()).toHaveLength(1);
    expect(state.nextTaskId).toBe(10);
    expect(state.nextPhaseId).toBe(8);
  });

  it("adds a phase with tasks and advances both counters", () => {
    const state = new TodoState();
    const created = state.addPhase("P", [{ content: "a" }]);
    expect(created.id).toBe("phase-1");
    expect(created.tasks[0].id).toBe("task-1");
    expect(state.addPhase("Q").id).toBe("phase-2");
  });

  it("carries storage type and notifies subscribers", () => {
    const state = new TodoState();
    let calls = 0;
    const unsubscribe = state.subscribe(() => { calls += 1; });
    state.setStorageType("memory");
    expect(state.storageType).toBe("memory");
    state.addPhase("P");
    expect(calls).toBe(1);
    unsubscribe();
    state.addPhase("Q");
    expect(calls).toBe(1);
  });
});

describe("applyOp", () => {
  const base = () => [phase("phase-1", "P", [task("task-1", "a")])];

  it("applies a status update", () => {
    const out = applyOp(base(), 2, 2, { update: { id: "task-1", status: "completed" } });
    expect(out.phases[0].tasks[0].status).toBe("completed");
    expect(out.errors).toEqual([]);
  });

  it("applies content and details updates", () => {
    const content = applyOp(base(), 2, 2, { update: { id: "task-1", content: "b" } });
    expect(content.phases[0].tasks[0].content).toBe("b");
    const details = applyOp(base(), 2, 2, { update: { id: "task-1", details: "d" } });
    expect(details.phases[0].tasks[0].details).toBe("d");
  });

  it("removes a task by id", () => {
    const out = applyOp(base(), 2, 2, { remove_task: { id: "task-1" } });
    expect(out.phases[0].tasks).toHaveLength(0);
  });

  it("reports an unknown task rather than throwing", () => {
    const out = applyOp(base(), 2, 2, { update: { id: "nope", status: "completed" } });
    expect(out.errors.length).toBeGreaterThan(0);
  });

  it("adds a task into a phase and advances the counter", () => {
    const out = applyOp(base(), 2, 2, { add_task: { phase: "phase-1", content: "b" } });
    expect(out.phases[0].tasks).toHaveLength(2);
    expect(out.phases[0].tasks[1].id).toBe("task-2");
  });

  it("rejects an add_task aimed at an unknown phase", () => {
    const out = applyOp(base(), 2, 2, { add_task: { phase: "nope", content: "b" } });
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("not found");
  });

  it("adds a phase with inline tasks", () => {
    const out = applyOp(base(), 2, 2, { add_phase: { name: "Q", tasks: [{ content: "x" }] } });
    expect(out.phases).toHaveLength(2);
    expect(out.phases[1].tasks[0].id).toBe("task-2");
  });

  it("clears the whole list for a delete op", () => {
    // `delete` is the clear-everything op; per-task removal is remove_task.
    const out = applyOp(base(), 2, 2, { delete: true });
    expect(out.phases).toEqual([]);
    expect(out.nextTaskId).toBe(1);
  });
});

describe("normalizeParams", () => {
  it("parses JSON strings for each operation field", () => {
    const out = normalizeParams({
      add_task: '{"phase_id":"phase-1","content":"a"}',
      update: '{"id":"task-1","status":"completed"}',
    });
    expect(out.add_task).toEqual({ phase_id: "phase-1", content: "a" });
    expect(out.update.status).toBe("completed");
  });

  it("names the offending field when JSON is malformed", () => {
    expect(() => normalizeParams({ update: "{oops" })).toThrow(/update must be an object/);
    expect(() => normalizeParams({ add_task: "{oops" })).toThrow(/add_task must be an object/);
    expect(() => normalizeParams({ remove_task: "{oops" })).toThrow(/remove_task must be an object/);
    expect(() => normalizeParams({ delete: "{oops" })).toThrow(/delete must be an object/);
  });

  it("splits a comma string into tasks when add_phase.tasks is not JSON", () => {
    const out = normalizeParams({ add_phase: { name: "P", tasks: "a, b" } });
    expect(out.add_phase.tasks).toEqual([{ content: "a" }, { content: "b" }]);
  });

  it("rejects non-object parameters", () => {
    expect(() => normalizeParams(42)).toThrow(/Parameters must be an object/);
  });
});

describe("formatSummary", () => {
  it("summarizes the current phase across a multi-phase list", () => {
    const phases = [
      phase("phase-1", "One", [task("task-1", "a", "completed"), task("task-2", "b", "pending")]),
      phase("phase-2", "Two", [task("task-3", "c", "in_progress")]),
    ];
    const summary = formatSummary(phases, []);
    expect(summary).toContain("One");
    expect(summary).toContain("1/2 tasks complete");
  });

  it("reports errors alongside the phases", () => {
    const summary = formatSummary([phase("phase-1", "One", [task("task-1", "a")])], ["bad thing"]);
    expect(summary).toContain("bad thing");
  });

  it("reports a cleared list", () => {
    expect(formatSummary([], [])).toBe("Todo list cleared.");
  });
});