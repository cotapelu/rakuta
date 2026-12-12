/**
 * tests/todos-tool-state.test.ts
 *
 * Behaviour of the persisted state: snapshot isolation, the mutex serialising
 * concurrent `execute` calls, reconstruction from conversation entries, the
 * storage-type reporting, and the two TUI renderers.
 */

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Text } from "@earendil-works/pi-tui";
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

/** Fire the session events for the current context. */
function newSession(): void {
  for (const fn of handlers.session_start ?? []) fn({}, context);
  for (const fn of handlers.session_tree ?? []) fn({}, context);
}

async function run(params: any, target: any = tool, session: any = context): Promise<any> {
  return target.execute("call-1", params, undefined, undefined, session);
}

async function seed(content: string[]): Promise<any> {
  return run({ add_phase: { name: "Seeded", tasks: content.map((c) => ({ content: c })) } });
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "todos-state-"));
  handlers = {};
  context = { cwd, sessionManager: { getBranch: () => [] } };
  tool = makeTool(handlers);
  newSession();
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// state semantics
// ---------------------------------------------------------------------------

describe("state semantics", () => {
  it("keeps state across separate tool instances in the same context", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "shared" }] } });
    const r = await run({ list: {} }, makeTool(handlers));
    expect(r.details.phases[0].tasks[0].content).toBe("shared");
  });

  it("isolates state between contexts", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "first" }] } });
    // A raw context that never received the session event has no state.
    const r = await run({ list: {} }, tool, { cwd, sessionManager: { getBranch: () => [] } });
    expect(r.details.phases).toEqual([]);
  });

  it("returns a snapshot — mutating details does not corrupt the store", async () => {
    const r = await seed(["a1"]);
    r.details.phases[0].tasks[0].content = "tampered";
    r.details.phases.push({ id: "phase-9", name: "injected", tasks: [] });
    const again = await run({ list: {} });
    expect(again.details.phases[0].tasks[0].content).toBe("a1");
    expect(again.details.phases).toHaveLength(1);
  });

  it("reports storage=file once the state has been written", async () => {
    const r = await seed(["a1"]);
    expect(r.details.storage).toBe("file");
  });

  it("surfaces a save failure as an error and falls back to memory", async () => {
    // Point cwd at a regular file, so mkdir of `<cwd>/.piclaw/agent` fails.
    const bad = mkdtempSync(join(tmpdir(), "todos-bad-"));
    const blocker = join(bad, "blocker");
    writeFileSync(blocker, "not a directory");
    const r = await run(
      { add_phase: { name: "A", tasks: [{ content: "a1" }] } },
      tool,
      { cwd: blocker, sessionManager: { getBranch: () => [] } }
    );
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Save failed");
    expect(r.details.storage).toBe("memory");
    rmSync(bad, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// reconstruction from conversation entries
// ---------------------------------------------------------------------------

describe("reconstruction from conversation entries", () => {
  it("prefers the phases recorded on the newest tool result", async () => {
    const phases = [
      {
        id: "phase-1",
        name: "From session",
        tasks: [
          { id: "task-1", content: "recovered", status: "in_progress" },
          { id: "task-2", content: "next", status: "pending" },
        ],
      },
    ];
    context = {
      cwd,
      sessionManager: {
        getBranch: () => [
          { type: "message", message: { role: "user", content: "hello" } },
          {
            type: "message",
            message: { role: "toolResult", toolName: "todos", isError: false, details: { phases } },
          },
        ],
      },
    };
    tool = makeTool(handlers);
    newSession();

    const r = await run({ list: {} });
    expect(r.details.storage).toBe("session");
    expect(r.details.phases[0].tasks[0].content).toBe("recovered");

    // nextTaskId is derived from the recovered ids, so a new task must not
    // collide with task-2.
    const added = await run({ add_task: { phase: "phase-1", content: "new" } });
    expect(added.details.phases[0].tasks[2].id).toBe("task-3");
  });

  it("accepts results recorded under the legacy todo_write tool name", async () => {
    context = {
      cwd,
      sessionManager: {
        getBranch: () => [
          {
            type: "message",
            message: {
              role: "toolResult",
              toolName: "todo_write",
              isError: false,
              details: { phases: [{ id: "phase-1", name: "Legacy", tasks: [{ id: "task-1", content: "old", status: "pending" }] }] },
            },
          },
        ],
      },
    };
    tool = makeTool(handlers);
    newSession();
    const r = await run({ list: {} });
    expect(r.details.storage).toBe("session");
    expect(r.details.phases[0].tasks[0].content).toBe("old");
  });

  it("ignores entries from other tools", async () => {
    context = {
      cwd,
      sessionManager: {
        getBranch: () => [
          {
            type: "message",
            message: { role: "toolResult", toolName: "something_else", details: { phases: [] } },
          },
        ],
      },
    };
    tool = makeTool(handlers);
    newSession();
    const r = await run({ list: {} });
    expect(r.details.storage).toBe("memory");
    expect(r.details.phases).toEqual([]);
  });

  it("ignores errored tool results", async () => {
    context = {
      cwd,
      sessionManager: {
        getBranch: () => [
          {
            type: "message",
            message: {
              role: "toolResult",
              toolName: "todos",
              isError: true,
              details: { phases: [{ id: "p", name: "x", tasks: [] }] },
            },
          },
        ],
      },
    };
    tool = makeTool(handlers);
    newSession();
    const r = await run({ list: {} });
    expect(r.details.storage).toBe("memory");
  });
});

// ---------------------------------------------------------------------------
// summary formatting
// ---------------------------------------------------------------------------

describe("summary formatting", () => {
  it("counts remaining and completed tasks", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }, { content: "a2" }, { content: "a3" }] } });
    await run({ update: { ids: ["task-1", "task-2"], status: "completed" } });
    const r = await run({ list: {} });
    expect(r.content[0].text).toContain("1 remaining, 2 completed");
  });

  it("reports the current phase progress", async () => {
    await run({ add_phase: { name: "First", tasks: [{ content: "a1" }, { content: "a2" }] } });
    await run({ update: { id: "task-1", status: "completed" } });
    const r = await run({ list: {} });
    expect(r.content[0].text).toContain('Phase 1/1 "First" — 1/2 tasks complete');
  });

  it("lists the remaining items with their phase", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }] } });
    await run({ add_phase: { name: "B", tasks: [{ content: "b1" }] } });
    await run({ update: { id: "task-1", status: "completed" } });
    const r = await run({ list: {} });
    // task-1 completed, so the single in_progress is promoted to task-2.
    expect(r.content[0].text).toContain("Remaining items (1):");
    expect(r.content[0].text).toContain("task-2 b1 [in_progress] (B)");
  });

  it("indents the details of the in_progress task", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }] } });
    await run({ update: { id: "task-1", details: "step one\nstep two" } });
    const r = await run({ list: {} });
    expect(r.content[0].text).toContain("      step one");
    expect(r.content[0].text).toContain("      step two");
  });

  it("reports the error when the list is still empty", async () => {
    // With no tasks at all the summary takes its short form.
    const r = await run({ update: { id: "task-404", status: "completed" } });
    expect(r.content[0].text).toContain('Task "task-404" not found');
  });

  it("shows the error banner when tasks exist", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }] } });
    const r = await run({ update: { id: "task-404", status: "completed" } });
    expect(r.content[0].text).toContain("⚠️ Errors:");
  });

  it("reports an abandoned task in the phase progress", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }, { content: "a2" }] } });
    await run({ update: { id: "task-1", status: "abandoned" } });
    const r = await run({ list: {} });
    expect(r.content[0].text).toContain('Phase 1/1 "A" — 1/2 tasks complete');
  });
});

// ---------------------------------------------------------------------------
// concurrency
// ---------------------------------------------------------------------------

describe("concurrency", () => {
  it("serialises concurrent writes so no update is lost", async () => {
    await run({ add_phase: { name: "A", tasks: [{ content: "a1" }, { content: "a2" }, { content: "a3" }] } });
    const results = await Promise.all(
      ["task-1", "task-2", "task-3"].map((id) => run({ update: { id, status: "completed" } }))
    );
    const last = results[results.length - 1];
    expect(last.isError).toBe(false);
    expect(last.details.phases[0].tasks.every((t: any) => t.status === "completed")).toBe(true);
    expect(last.content[0].text).toContain("0 remaining, 3 completed");
  });
});

// ---------------------------------------------------------------------------
// renderers
// ---------------------------------------------------------------------------

describe("renderers", () => {
  /** A theme stub: every method returns the text it was given. */
  const theme: any = {
    fg: (_color: string, text: string) => text,
    bold: (text: string) => text,
  };

  /** `renderCall` / `renderResult` hand back a pi-tui `Text` component. */
  function plain(component: any): string {
    return component.render(400).join("\n");
  }

  it("renderCall shows the operation being run", () => {
    expect(plain(tool.renderCall({ add_phase: { name: "A" } }, theme))).toContain("add_phase");
  });

  it("renderCall maps each operation key to its label", () => {
    expect(plain(tool.renderCall({ delete: {} }, theme))).toContain("delete");
    expect(plain(tool.renderCall({ list: {} }, theme))).toContain("list");
    expect(plain(tool.renderCall({ update: {} }, theme))).toContain("update");
    expect(plain(tool.renderCall({}, theme))).toContain("todo");
  });

  it("renderResult prints the phases with the task count", async () => {
    const r = await seed(["a1", "a2"]);
    const rendered = plain(tool.renderResult(r, { expanded: true, isPartial: false }, theme));
    expect(rendered).toContain("Todos: 2 tasks");
    expect(rendered).toContain("task-1 a1");
    expect(rendered).toContain("task-2 a2");
  });

  it("renderResult truncates a long phase and says how many are hidden", async () => {
    const r = await seed(["a", "b", "c", "d", "e", "f", "g"]);
    const rendered = plain(tool.renderResult(r, { expanded: false, isPartial: false }, theme));
    expect(rendered).toContain("... 2 more");
    expect(rendered).not.toContain("task-7");
  });

  it("renderResult shows every task when expanded", async () => {
    const r = await seed(["a", "b", "c", "d", "e", "f", "g"]);
    expect(plain(tool.renderResult(r, { expanded: true, isPartial: false }, theme))).toContain("task-7");
  });

  it("renderResult hides the phase header when there is only one phase", async () => {
    const r = await seed(["a1"]);
    expect(plain(tool.renderResult(r, { expanded: true, isPartial: false }, theme))).not.toContain("▼");
  });

  it("renderResult shows the phase header for several phases", async () => {
    await run({ add_phase: { name: "One", tasks: [{ content: "a" }] } });
    await run({ add_phase: { name: "Two", tasks: [{ content: "b" }] } });
    const r = await run({ list: {} });
    const rendered = plain(tool.renderResult(r, { expanded: true, isPartial: false }, theme));
    expect(rendered).toContain("▼ One");
    expect(rendered).toContain("▼ Two");
  });

  it("renderResult skips phases that have no tasks", async () => {
    await run({ add_phase: { name: "Empty" } });
    await run({ add_phase: { name: "Full", tasks: [{ content: "a" }] } });
    const r = await run({ list: {} });
    const rendered = plain(tool.renderResult(r, { expanded: true, isPartial: false }, theme));
    // Only one phase survives the filter, so no header is printed for it; the
    // task it holds is still rendered.
    expect(rendered).not.toContain("▼");
    expect(rendered).toContain("task-1 a");
  });

  it("renderResult reports a partial run", () => {
    // Without details the renderer short-circuits to an empty component, so the
    // partial branch is only reachable with a result payload.
    const r = plain(tool.renderResult({ details: { phases: [] } }, { expanded: false, isPartial: true }, theme));
    expect(r).toContain("Processing...");
  });

  it("renderResult reports an empty list", () => {
    const r = plain(tool.renderResult({ details: { phases: [] } }, { expanded: false, isPartial: false }, theme));
    expect(r).toContain("No todos");
  });

  it("renderResult reports an error from details", () => {
    const r = plain(tool.renderResult({ details: { phases: [], error: "boom" } }, { expanded: false, isPartial: false }, theme));
    expect(r).toContain("Error: boom");
  });
});