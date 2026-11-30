import { describe, expect, it } from "vitest";
import { MemoryListComponent, registerMemoryTool } from "../extensions/tools/memory-tool.js";

/** A theme stub: every colour helper is the identity function. */
const theme = {
  fg: (_c: string, t: string) => t,
  bold: (t: string) => t,
  dim: (_c: string, t: string) => t,
  muted: (_c: string, t: string) => t,
  accent: "accent",
  text: "text",
  success: "success",
  warning: "warning",
  error: "error",
  toolTitle: "toolTitle",
} as any;

/** Registers the memory tool and hands back its execute/render seams. */
function setupMemoryTool() {
  const tools: any[] = [];
  const entries: any[] = [];
  const api = {
    registerTool: (tool: any) => tools.push(tool),
    appendEntry: (kind: string, payload: any) => entries.push({ kind, payload }),
    on: () => () => {},
  } as any;
  registerMemoryTool(api);
  const tool = tools.find((t) => t.name === "memory");
  expect(tool).toBeDefined();
  return { tool, entries, api };
}

/** Session context expectations for every execute() call. */
const sessionBranch = (items: any[] = []) =>
  ({ sessionManager: { getBranch: () => items } }) as any;

describe("memory tool registration", () => {
  it("registers the memory tool with all four render seams", () => {
    const { tool } = setupMemoryTool();
    expect(tool.name).toBe("memory");
    expect(typeof tool.execute).toBe("function");
    expect(typeof tool.renderCall).toBe("function");
    expect(typeof tool.renderResult).toBe("function");
  });

  it("restores state from the session on session_start and session_tree", async () => {
    const handlers: Array<() => Promise<void>> = [];
    const api = {
      registerTool: () => {},
      appendEntry: () => {},
      on: (event: string, handler: () => Promise<void>) => {
        if (event === "session_start" || event === "session_tree") handlers.push(handler);
      },
    } as any;
    registerMemoryTool(api);

    expect(handlers).toHaveLength(2);
    const ctx = sessionBranch();
    // The host invokes these as (event, ctx).
    await handlers[0]("session_start", ctx);
    await handlers[1]("session_tree", ctx);
  });
});

describe("memory tool execution", () => {
  it("adds a memory", async () => {
    const { tool, entries } = setupMemoryTool();
    const result = await tool.execute(
      "call-1",
      { action: "add", text: "hello", tags: ["a"] },
      undefined,
      undefined,
      sessionBranch(),
    );
    expect(result.content[0].text).toBe("Stored memory #1");
    expect(result.details.memories).toHaveLength(1);
    expect(entries).toEqual([{ kind: "memory", payload: expect.objectContaining({ text: "hello" }) }]);
  });

  it("rejects add without text", async () => {
    const { tool } = setupMemoryTool();
    const result = await tool.execute("call-1", { action: "add" }, undefined, undefined, sessionBranch());
    expect(result.content[0].text).toBe("Error: text required");
    expect(result.details.error).toBe("text required");
  });

  it("lists memories, truncating long text and appending tags", async () => {
    const { tool } = setupMemoryTool();
    await tool.execute("call-1", { action: "add", text: "x".repeat(100), tags: ["t1", "t2"] }, undefined, undefined, sessionBranch());
    await tool.execute("call-2", { action: "add", text: "short" }, undefined, undefined, sessionBranch());
    const result = await tool.execute("call-3", { action: "list" }, undefined, undefined, sessionBranch());
    expect(result.content[0].text).toContain("#1: " + "x".repeat(80) + "...");
    expect(result.content[0].text).toContain("[t1, t2]");
    expect(result.content[0].text).toContain("#2: short");
  });

  it("reports an empty list", async () => {
    const { tool } = setupMemoryTool();
    const result = await tool.execute("call-1", { action: "list" }, undefined, undefined, sessionBranch());
    expect(result.content[0].text).toBe("No memories stored.");
    expect(result.details.memories).toEqual([]);
  });

  it("gets a memory by id and reports a miss", async () => {
    const { tool } = setupMemoryTool();
    await tool.execute("call-1", { action: "add", text: "hello" }, undefined, undefined, sessionBranch());
    const hit = await tool.execute("call-2", { action: "get", id: 1 }, undefined, undefined, sessionBranch());
    expect(hit.content[0].text).toBe("hello");
    expect(hit.details.targetId).toBe(1);

    const miss = await tool.execute("call-3", { action: "get", id: 99 }, undefined, undefined, sessionBranch());
    expect(miss.content[0].text).toBe("Memory #99 not found");
    expect(miss.details.error).toBe("#99 not found");
  });

  it("requires an id for get", async () => {
    const { tool } = setupMemoryTool();
    const result = await tool.execute("call-1", { action: "get" }, undefined, undefined, sessionBranch());
    expect(result.content[0].text).toBe("Error: id required");
  });

  it("deletes a memory and reports a miss", async () => {
    const { tool, entries } = setupMemoryTool();
    await tool.execute("call-1", { action: "add", text: "a" }, undefined, undefined, sessionBranch());
    await tool.execute("call-2", { action: "add", text: "b" }, undefined, undefined, sessionBranch());
    const ok = await tool.execute("call-3", { action: "delete", id: 1 }, undefined, undefined, sessionBranch());
    expect(ok.content[0].text).toBe("Deleted memory #1");
    expect(ok.details.memories).toHaveLength(1);
    expect(entries.some((e) => e.payload._deleted)).toBe(true);

    const miss = await tool.execute("call-4", { action: "delete", id: 1 }, undefined, undefined, sessionBranch());
    expect(miss.content[0].text).toBe("Memory #1 not found");
    expect(miss.details.error).toBe("#1 not found");
  });

  it("requires an id for delete", async () => {
    const { tool } = setupMemoryTool();
    const result = await tool.execute("call-1", { action: "delete" }, undefined, undefined, sessionBranch());
    expect(result.content[0].text).toBe("Error: id required");
  });

  it("clears every memory and resets the counter", async () => {
    const { tool, entries } = setupMemoryTool();
    await tool.execute("call-1", { action: "add", text: "a" }, undefined, undefined, sessionBranch());
    await tool.execute("call-2", { action: "add", text: "b" }, undefined, undefined, sessionBranch());
    const result = await tool.execute("call-3", { action: "clear" }, undefined, undefined, sessionBranch());
    expect(result.content[0].text).toBe("Cleared 2 memories");
    expect(result.details.nextId).toBe(1);

    const after = await tool.execute("call-4", { action: "add", text: "c" }, undefined, undefined, sessionBranch());
    expect(after.content[0].text).toBe("Stored memory #1");
    expect(entries).toHaveLength(5); // 2 adds + 2 clear tombstones + 1 add
  });

  it("searches text and tags", async () => {
    const { tool } = setupMemoryTool();
    await tool.execute("call-1", { action: "add", text: "Hello World", tags: ["alpha"] }, undefined, undefined, sessionBranch());
    await tool.execute("call-2", { action: "add", text: "unrelated" }, undefined, undefined, sessionBranch());

    const byText = await tool.execute("call-3", { action: "search", query: "hello" }, undefined, undefined, sessionBranch());
    expect(byText.content[0].text).toContain("Found 1 of 2");
    expect(byText.details.memories).toHaveLength(1);

    const byTag = await tool.execute("call-4", { action: "search", query: "ALPHA" }, undefined, undefined, sessionBranch());
    expect(byTag.content[0].text).toContain("Found 1 of 2");

    const none = await tool.execute("call-5", { action: "search", query: "zzz" }, undefined, undefined, sessionBranch());
    expect(none.content[0].text).toContain("Found 0 of 2");
  });

  it("requires a query for search", async () => {
    const { tool } = setupMemoryTool();
    const result = await tool.execute("call-1", { action: "search" }, undefined, undefined, sessionBranch());
    expect(result.content[0].text).toBe("Error: query required");
  });

  it("rejects an unknown action", async () => {
    const { tool } = setupMemoryTool();
    const result = await tool.execute("call-1", { action: "explode" }, undefined, undefined, sessionBranch());
    expect(result.content[0].text).toBe("Error: Unknown action: explode");
  });

  it("reports invalid JSON params", async () => {
    const { tool } = setupMemoryTool();
    const result = await tool.execute("call-1", "[not json", undefined, undefined, sessionBranch());
    expect(result.content[0].text).toContain("Error:");
    expect(result.details.action).toBe("invalid_json");
  });

  it("accepts a JSON string body", async () => {
    const { tool } = setupMemoryTool();
    const result = await tool.execute("call-1", '{"action":"add","text":"hi"}', undefined, undefined, sessionBranch());
    expect(result.content[0].text).toBe("Stored memory #1");
  });

  it("surfaces a broken session branch instead of swallowing it", async () => {
    // reconstructState does not catch, so a throwing getBranch must propagate:
    // silently ignoring it would resurrect stale memories on resume.
    const handlers: Array<(ctx: any) => Promise<void>> = [];
    registerMemoryTool({
      registerTool: () => {},
      appendEntry: () => {},
      on: (_e: string, h: (ctx: any) => Promise<void>) => handlers.push(h),
    } as any);
    const ctx = { sessionManager: { getBranch: () => { throw new Error("boom"); } } } as any;
    await expect(handlers[0]("session_start", ctx)).rejects.toThrow("boom");
  });
});

describe("memory tool rendering", () => {
  it("renders a partial state", () => {
    const { tool } = setupMemoryTool();
    expect(tool.renderResult({}, { isPartial: true } as any, theme).text).toContain("Processing...");
  });

  it("renders an error", () => {
    const { tool } = setupMemoryTool();
    expect(tool.renderResult({ details: { error: "nope" } }, { isPartial: false } as any, theme).text).toContain(
      "Error: nope",
    );
  });

  it("renders the default variant from the tool output", () => {
    const { tool } = setupMemoryTool();
    const out = tool.renderResult(
      { content: [{ type: "text", text: "Stored memory #1" }] },
      { isPartial: false } as any,
      theme,
    );
    expect(out.text).toContain("Stored memory #1");
    // The renderer also fills in an empty body without throwing.
    expect(tool.renderResult({}, { isPartial: false } as any, theme).text).toBeDefined();
  });

  it("renders the add variant", () => {
    const { tool } = setupMemoryTool();
    const out = tool.renderResult(
      {
        details: { action: "add", memories: [{ id: 7, text: "hi" }] },
      },
      { isPartial: false } as any,
      theme,
    );
    expect(out.text).toContain("Stored");
    expect(out.text).toContain("#7");
  });

  it("renders the add variant with no memories yet", () => {
    const { tool } = setupMemoryTool();
    const out = tool.renderResult(
      { details: { action: "add", memories: [] } },
      { isPartial: false } as any,
      theme,
    );
    expect(out.text).toContain("Stored");
  });

  it("renders the call preview for every action", () => {
    const { tool } = setupMemoryTool();
    // renderCall(args, theme, context).
    for (const action of ["add", "list", "get", "delete", "clear", "search", "other"]) {
      expect(tool.renderCall({ action }, theme, {})).toBeDefined();
    }
    expect(tool.renderCall({}, theme, {})).toBeDefined();
    // Long text is previewed and truncated.
    expect(tool.renderCall({ action: "add", text: "y".repeat(60) }, theme, {}).text).toContain("...");
    expect(tool.renderCall({ action: "add", text: "short" }, theme, {}).text).toContain("short");
    // id and tags get their own preview branches (there is no query branch).
    expect(tool.renderCall({ action: "get", id: 3 }, theme, {}).text).toContain("#3");
    expect(tool.renderCall({ action: "add", text: "t", tags: ["a", "b"] }, theme, {}).text).toContain(
      "[2 tags]",
    );
  });
});

describe("MemoryListComponent", () => {
  const memories = [
    { id: 1, text: "one", created: 0 },
    { id: 2, text: "two", tags: ["t"], created: 0 },
  ];

  it("renders a list of memories", () => {
    const component = new MemoryListComponent(memories, theme, () => {});
    const lines = component.render(80);
    expect(lines.join("\n")).toContain("2 memories");
    expect(lines.join("\n")).toContain("#1");
  });

  it("renders the empty state", () => {
    const component = new MemoryListComponent([], theme, () => {});
    expect(component.render(80).join("\n")).toContain("No memories stored.");
  });

  it("closes on escape and ctrl+c", () => {
    let closed = 0;
    const component = new MemoryListComponent(memories, theme, () => { closed++; });
    component.handleInput("\x1b");
    component.handleInput("\x03");
    expect(closed).toBe(2);
  });

  it("ignores other keys", () => {
    let closed = 0;
    const component = new MemoryListComponent(memories, theme, () => { closed++; });
    component.handleInput("x");
    expect(closed).toBe(0);
  });

  it("caches the rendered lines until invalidated", () => {
    const component = new MemoryListComponent(memories, theme, () => {});
    const first = component.render(80);
    expect(component.render(80)).toBe(first);
    component.invalidate();
    expect(component.render(80)).not.toBe(first);
  });

  it("re-renders when the width changes", () => {
    const component = new MemoryListComponent(memories, theme, () => {});
    expect(component.render(80)).not.toBe(component.render(100));
  });

  it("truncates long text and notes the overflow beyond maxShow", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, text: "x".repeat(80), created: 0 }));
    const component = new MemoryListComponent(many, theme, () => {});
    const lines = component.render(200);
    expect(lines.join("\n")).toContain("...and 10 more.");
    expect(lines.join("\n")).toContain("...");
  });
});