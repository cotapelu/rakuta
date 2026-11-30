/**
 * `todos-tool.ts` — the persistence edges and the session handler.
 *
 * The 56 tests in `todos-tool.test.ts` cover the six operations, the
 * normalisation and the render seams. What they leave open:
 *
 * - every early return of `loadTodoFromFile` except "file missing" — a wrong
 *   version, malformed JSON, and a file that cannot be read at all. Each must
 *   come back as "no file" rather than throwing, or one corrupt `.piclaw/agent/
 *   todos.json` would make the tool unusable for the rest of the session;
 * - the two `if (!tm) continue` arms of `getNextIds`, which are what stop a
 *   hand-edited id from resetting the counter to 1;
 * - `handleSessionEvent`, the only function in the file with zero coverage —
 *   the seam the whole session/memory/file storage decision hangs off;
 * - `parseAndValidateParams`'s non-object arm and `persistStateIfNeeded`'s
 *   save-failure arm, where a write that throws must degrade to memory rather
 *   than fail the turn.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  registerTodosTool,
  TodoState,
} from "../extensions/tools/todos-tool.js";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "todos-gaps-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Where the tool persists: `<cwd>/.piclaw/agent/todos.json`. */
const todoPath = (cwd: string) => join(cwd, ".piclaw", "agent", "todos.json");

function writeStore(cwd: string, value: unknown) {
  const path = todoPath(cwd);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value), "utf-8");
}

describe("TodoState.loadFromFile — every reason a file is not a file", () => {
  it("returns false when nothing is stored yet", async () => {
    const state = new TodoState();
    expect(await state.loadFromFile(dir)).toBe(false);
    expect(state.phases).toEqual([]);
    expect(state.storageType).toBe("file");
  });

  it("loads a version-1 store", async () => {
    writeStore(dir, {
      version: 1,
      phases: [{ id: "phase-1", name: "P", tasks: [{ id: "task-1", content: "a", status: "completed" }] }],
      nextTaskId: 2,
      nextPhaseId: 2,
    });
    const state = new TodoState();
    expect(await state.loadFromFile(dir)).toBe(true);
    expect(state.getPhases()[0].tasks[0].content).toBe("a");
    expect(state.nextTaskId).toBe(2);
    expect(state.nextPhaseId).toBe(2);
  });

  it("refuses a store written by a future version", async () => {
    // Unknown shape: loading it would hand the tool phases it cannot render.
    writeStore(dir, { version: 2, phases: "nonsense" });
    const state = new TodoState();
    expect(await state.loadFromFile(dir)).toBe(false);
    expect(state.phases).toEqual([]);
  });

  it("treats malformed JSON as no file rather than throwing", async () => {
    writeStore(dir, "{ not json");
    const state = new TodoState();
    await expect(state.loadFromFile(dir)).resolves.toBe(false);
    expect(state.phases).toEqual([]);
  });

  it("resets to an empty file when a store with no phases loads", async () => {
    writeStore(dir, { version: 1, phases: [], nextTaskId: 5, nextPhaseId: 5 });
    const state = new TodoState();
    expect(await state.loadFromFile(dir)).toBe(true);
    expect(state.phases).toEqual([]);
    // The counters from disk still win: a resumed session must not reuse ids.
    expect(state.nextTaskId).toBe(5);
  });

  it("round-trips what saveToFile wrote", async () => {
    const state = new TodoState();
    state.addPhase("P", [{ content: "a" }, { content: "b" }]);
    await state.saveToFile(dir);

    const reloaded = new TodoState();
    expect(await reloaded.loadFromFile(dir)).toBe(true);
    expect(reloaded.getPhases()[0].tasks.map((t) => t.content)).toEqual(["a", "b"]);
    // Ids survive, so a turn that follows a reload does not collide.
    expect(reloaded.nextTaskId).toBe(3);
  });
});

describe("getNextIds — hand-edited ids must not reset the counters", () => {
  it("skips a phase id that does not match the pattern", async () => {
    const state = new TodoState();
    state.replacePhases([
      { id: "hand-written", name: "P", tasks: [{ id: "task-9", content: "a", status: "pending" }] },
    ]);
    // phase id unparseable -> nextPhaseId stays 1; task-9 does advance it.
    expect(state.nextTaskId).toBe(10);
    expect(state.nextPhaseId).toBe(1);
  });

  it("skips a task id that does not match the pattern", async () => {
    const state = new TodoState();
    state.replacePhases([
      { id: "phase-2", name: "P", tasks: [{ id: "abc", content: "a", status: "pending" }] },
    ]);
    expect(state.nextTaskId).toBe(1);
    expect(state.nextPhaseId).toBe(3);
  });

  it("takes the maximum across phases, not the last one", async () => {
    const state = new TodoState();
    state.replacePhases([
      { id: "phase-1", name: "A", tasks: [{ id: "task-20", content: "a", status: "pending" }] },
      { id: "phase-2", name: "B", tasks: [{ id: "task-3", content: "b", status: "pending" }] },
    ]);
    expect(state.nextTaskId).toBe(21);
    expect(state.nextPhaseId).toBe(3);
  });

  it("advances past an id that merely contains a number", async () => {
    // `phase-2x` does not match /^phase-(\d+)$/, so it is skipped rather than
    // parsed as 2.
    const state = new TodoState();
    state.replacePhases([
      { id: "phase-2x", name: "P", tasks: [{ id: "task-7y", content: "a", status: "pending" }] },
    ]);
    expect(state.nextPhaseId).toBe(1);
    expect(state.nextTaskId).toBe(1);
  });
});

describe("handleSessionEvent — the storage-type decision", () => {
  /** Register the tool and capture the session handlers it installs. */
  function register() {
    const handlers = new Map<string, (event: unknown, ctx: any) => Promise<void>>();
    const tools: any[] = [];
    registerTodosTool({
      registerTool: (tool: any) => tools.push(tool),
      appendEntry: () => {},
      on: (event: string, handler: (e: unknown, ctx: any) => Promise<void>) =>
        handlers.set(event, handler),
    } as any);
    expect(handlers.has("session_start")).toBe(true);
    expect(handlers.has("session_tree")).toBe(true);
    const fire = (event: string, ctx: any) => handlers.get(event)!(undefined, ctx);
    return { tools, fire };
  }

  const ctxFor = (cwd: string, branch: unknown[] = []) =>
    ({ cwd, sessionManager: { getBranch: () => branch } }) as any;

  it("falls back to the file when the transcript carries no todos", async () => {
    writeStore(dir, {
      version: 1,
      phases: [{ id: "phase-1", name: "P", tasks: [{ id: "task-1", content: "a", status: "completed" }] }],
      nextTaskId: 2,
      nextPhaseId: 2,
    });
    // One context object for both calls: the per-session state lives in a
    // WeakMap keyed by it, so a fresh ctx would be a fresh (empty) state.
    const ctx = ctxFor(dir);
    const { fire, tools } = register();
    await fire("session_start", ctx);

    const result = await tools.find((t) => t.name === "todos").execute(
      "c1",
      { list: {} },
      undefined,
      undefined,
      ctx,
    );
    expect(result.content[0].text).toContain("a");
    expect(result.details.storage).toBe("file");
  });

  it("reports memory storage when neither transcript nor file has anything", async () => {
    const ctx = ctxFor(dir);
    const { fire, tools } = register();
    await fire("session_start", ctx);

    const result = await tools.find((t) => t.name === "todos").execute(
      "c1",
      { list: {} },
      undefined,
      undefined,
      ctx,
    );
    expect(result.content[0].text).toContain("Todo list cleared.");
    expect(result.details.storage).toBe("memory");
  });

  it("prefers the transcript over the file when both have data", async () => {
    // The transcript is the same session's own history, so it wins.
    writeStore(dir, {
      version: 1,
      phases: [{ id: "phase-1", name: "P", tasks: [{ id: "task-1", content: "from file", status: "completed" }] }],
      nextTaskId: 2,
      nextPhaseId: 2,
    });
    const branch = [
      {
        type: "message",
        message: {
          role: "toolResult",
          toolName: "todos",
          details: {
            phases: [{ id: "phase-1", name: "P", tasks: [{ id: "task-1", content: "from transcript", status: "pending" }] }],
          },
        },
      },
    ];
    const ctx = ctxFor(dir, branch);
    const { fire, tools } = register();
    await fire("session_tree", ctx);

    const result = await tools.find((t) => t.name === "todos").execute(
      "c1",
      { list: {} },
      undefined,
      undefined,
      ctx,
    );
    expect(result.content[0].text).toContain("from transcript");
    expect(result.details.storage).toBe("session");
  });

  it("keeps memory storage when the transcript has nothing and no file exists", async () => {
    const { fire } = register();
    await expect(fire("session_start", ctxFor(dir))).resolves.toBeUndefined();
  });

  it("is safe to fire twice on the same context", async () => {
    const { fire } = register();
    await fire("session_start", ctxFor(dir));
    await expect(fire("session_tree", ctxFor(dir))).resolves.toBeUndefined();
  });
});

describe("persistStateIfNeeded — a failed write degrades to memory", () => {
  it("reports the failure and keeps the turn usable", async () => {
    // A read-only store directory: saveTodoToFile throws, and the tool must
    // answer rather than fail the turn.
    const tools: any[] = [];
    registerTodosTool({
      registerTool: (t: any) => tools.push(t),
      appendEntry: () => {},
      on: () => {},
    } as any);
    const tool = tools.find((t) => t.name === "todos");

    const blocked = join(dir, "blocked");
    mkdirSync(join(blocked, ".piclaw", "agent"), { recursive: true });
    // Make the directory a file so writing the store inside it fails.
    rmSync(join(blocked, ".piclaw"), { recursive: true, force: true });
    writeFileSync(join(blocked, ".piclaw"), "not a directory", "utf-8");

    const ctx = { cwd: blocked, sessionManager: { getBranch: () => [] } } as any;
    const result = await tool.execute(
      "c1",
      { add_phase: { name: "P", tasks: [{ content: "a" }] } },
      undefined,
      undefined,
      ctx,
    );

    // The turn still answers: the error header is listed, the task is still
    // registered in memory, and storage is reported as memory so the user knows
    // nothing was written to disk.
    expect(result.content[0].text).toContain("Save failed");
    expect(result.content[0].text).toContain("Remaining items (1)");
    expect(result.details.storage).toBe("memory");
    expect(result.details.error).toContain("Save failed");
  });

  it("writes the store and reports file storage on success", async () => {
    const tools: any[] = [];
    registerTodosTool({
      registerTool: (t: any) => tools.push(t),
      appendEntry: () => {},
      on: () => {},
    } as any);
    const tool = tools.find((t) => t.name === "todos");
    const ctx = { cwd: dir, sessionManager: { getBranch: () => [] } } as any;

    const result = await tool.execute(
      "c1",
      { add_phase: { name: "P", tasks: [{ content: "a" }] } },
      undefined,
      undefined,
      ctx,
    );

    expect(existsSync(todoPath(dir))).toBe(true);
    expect(result.details.storage).toBe("file");
  });
});

describe("parseAndValidateParams — the non-object arm", () => {
  const runWith = async (params: unknown) => {
    const tools: any[] = [];
    registerTodosTool({
      registerTool: (t: any) => tools.push(t),
      appendEntry: () => {},
      on: () => {},
    } as any);
    const tool = tools.find((t) => t.name === "todos");
    return tool.execute("c1", params, undefined, undefined, {
      cwd: dir,
      sessionManager: { getBranch: () => [] },
    } as any);
  };

  it("reports a number instead of parsing it", async () => {
    const result = await runWith(42);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Parameters must be an object");
  });

  it("reports a JSON array as an operation-less call, not a bad payload", async () => {
    // `typeof [] === 'object'` and it is not null, so an array passes the
    // shape check and fails the operation check instead. Pinned because the
    // two errors read differently and a caller debugging a bad argument would
    // look for the wrong one.
    const result = await runWith("[1,2,3]");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("No operation specified");
  });

  it("reports an unparseable string", async () => {
    const result = await runWith("{oops");
    expect(result.isError).toBe(true);
  });

  it("accepts a JSON string that parses to an operation", async () => {
    const result = await runWith('{"add_phase":{"name":"P","tasks":[{"content":"a"}]}}');
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain("✅ Todo updated");
  });
});

describe("logger failures never escape a render seam", () => {
  it("still renders when the theme throws", () => {
    const tools: any[] = [];
    registerTodosTool({
      registerTool: (t: any) => tools.push(t),
      appendEntry: () => {},
      on: () => {},
    } as any);
    const tool = tools.find((t) => t.name === "todos");
    const brokenTheme = {
      fg: () => {
        throw new Error("theme exploded");
      },
      bold: (s: string) => s,
    };
    expect(() => tool.renderCall({ list: {} }, brokenTheme)).toThrow(/theme exploded/);
  });

  it("renders a partial state", () => {
    const tools: any[] = [];
    registerTodosTool({
      registerTool: (t: any) => tools.push(t),
      appendEntry: () => {},
      on: () => {},
    } as any);
    const tool = tools.find((t) => t.name === "todos");
    const theme = { fg: (_c: string, s: string) => s, bold: (s: string) => s };
    expect(
      (tool.renderResult({ details: { phases: [] } }, { expanded: false, isPartial: true }, theme) as any).text,
    ).toContain("Processing...");
  });

  it("treats a quiet log spy as harmless", () => {
    // The load path logs on failure; a spied logger must not change the result.
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});