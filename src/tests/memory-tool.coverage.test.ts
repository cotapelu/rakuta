import { describe, expect, it } from "vitest";
import { registerMemoryTool } from "../extensions/tools/memory-tool.js";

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

/** Registers the memory tool and hands back its execute seam. */
function setupMemoryTool() {
  const tools: any[] = [];
  const api = {
    registerTool: (tool: any) => tools.push(tool),
    appendEntry: () => {},
    on: () => () => {},
  } as any;
  registerMemoryTool(api);
  return { tool: tools.find((t) => t.name === "memory") };
}

/** Registers the tool and captures the session event handlers. */
function setupWithHandlers() {
  // The host invokes handlers as (event, ctx), so the raw handler is captured.
  const handlers: Array<(event: string, ctx: any) => Promise<void>> = [];
  const tools: any[] = [];
  const api = {
    registerTool: (tool: any) => tools.push(tool),
    appendEntry: () => {},
    on: (_event: string, handler: (ctx: any) => Promise<void>) => handlers.push(handler),
  } as any;
  registerMemoryTool(api);
  return { tool: tools.find((t) => t.name === "memory"), handlers };
}

/** Builds a session branch holding exactly the given entries. */
const ctxWith = (entries: any[]) => ({ sessionManager: { getBranch: () => entries } }) as any;

/** A toolResult entry that looks like a memory-tool result. */
const memoryEntry = (details: any) => ({
  type: "message",
  message: { role: "toolResult", toolName: "memory", details },
});

describe("memory tool state reconstruction (session replay)", () => {
  it("restores memories and nextId from the last matching toolResult entry", async () => {
    const { tool, handlers } = setupWithHandlers();
    await handlers[0]("session_start", ctxWith([
      memoryEntry({ memories: [{ id: 1, text: "old", created: 0 }], nextId: 2 }),
      memoryEntry({ memories: [{ id: 2, text: "new", created: 0 }], nextId: 3 }),
    ]));
    const added = await tool.execute("c", { action: "add", text: "next" }, undefined, undefined, ctxWith([]));
    // The last matching entry wins, and the next id continues from it.
    expect(added.content[0].text).toBe("Stored memory #3");
    const listed = await tool.execute("c", { action: "list" }, undefined, undefined, ctxWith([]));
    expect(listed.content[0].text).toContain("#2: new");
  });

  it("keeps nextId at 1 when the restored entry carries no nextId", async () => {
    const { tool, handlers } = setupWithHandlers();
    await handlers[0]("session_start", ctxWith([
      memoryEntry({ memories: [{ id: 5, text: "kept", created: 0 }] }),
    ]));
    const added = await tool.execute("c", { action: "add", text: "next" }, undefined, undefined, ctxWith([]));
    expect(added.content[0].text).toBe("Stored memory #1");
  });

  it("ignores entries that are not memory toolResults", async () => {
    const { tool, handlers } = setupWithHandlers();
    await handlers[0]("session_start", ctxWith([
      { type: "system", text: "noise" },
      { type: "message", message: { role: "user", toolName: "memory", details: { memories: [], nextId: 9 } } },
      { type: "message", message: { role: "toolResult", toolName: "other", details: { memories: [], nextId: 9 } } },
    ]));
    const listed = await tool.execute("c", { action: "list" }, undefined, undefined, ctxWith([]));
    expect(listed.content[0].text).toBe("No memories stored.");
    const added = await tool.execute("c", { action: "add", text: "fresh" }, undefined, undefined, ctxWith([]));
    expect(added.content[0].text).toBe("Stored memory #1");
  });

  it("ignores matching entries whose details are missing or malformed", async () => {
    const { tool, handlers } = setupWithHandlers();
    await handlers[0]("session_start", ctxWith([
      memoryEntry(undefined),
      memoryEntry({}),
      memoryEntry({ memories: "not-an-array", nextId: 4 }),
    ]));
    const listed = await tool.execute("c", { action: "list" }, undefined, undefined, ctxWith([]));
    expect(listed.content[0].text).toBe("No memories stored.");
  });
});

describe("memory tool mutex serialization", () => {
  it("serializes concurrent executions instead of interleaving them", async () => {
    const { tool } = setupMemoryTool();
    const [a, b] = await Promise.all([
      tool.execute("c1", { action: "add", text: "first" }, undefined, undefined, ctxWith([])),
      tool.execute("c2", { action: "add", text: "second" }, undefined, undefined, ctxWith([])),
    ]);
    const ids = [a.content[0].text, b.content[0].text].map((t: string) => Number(t.replace(/\D/g, "")));
    expect(ids.sort()).toEqual([1, 2]);
    const listed = await tool.execute("c3", { action: "list" }, undefined, undefined, ctxWith([]));
    expect(listed.content[0].text).toBe("#1: first\n#2: second");
  });
});

describe("memory tool search rendering", () => {
  it("renders a hit without tags without bracket decoration", async () => {
    const { tool } = setupMemoryTool();
    await tool.execute("c1", { action: "add", text: "plain text" }, undefined, undefined, ctxWith([]));
    const result = await tool.execute("c2", { action: "search", query: "plain" }, undefined, undefined, ctxWith([]));
    expect(result.content[0].text).toContain("#1: plain text");
    expect(result.content[0].text).not.toContain("[");
  });
});

describe("memory tool result rendering (remaining switch arms)", () => {
  it("renders the list variant with memories", () => {
    const { tool } = setupMemoryTool();
    const out = tool.renderResult(
      { details: { action: "list", memories: [{ id: 1, text: "x" }], nextId: 2 } },
      { isPartial: false } as any,
      theme,
    );
    expect(out.text).toContain("1 memories");
  });

  it("renders the list variant when empty", () => {
    const { tool } = setupMemoryTool();
    const out = tool.renderResult(
      { details: { action: "list", memories: [], nextId: 1 } },
      { isPartial: false } as any,
      theme,
    );
    expect(out.text).toContain("No memories");
  });

  it("renders the list variant when details.memories is absent", () => {
    const { tool } = setupMemoryTool();
    const out = tool.renderResult(
      { details: { action: "list", nextId: 1 } },
      { isPartial: false } as any,
      theme,
    );
    expect(out.text).toContain("No memories");
  });

  it("renders the get/delete/clear/search variants", () => {
    const { tool } = setupMemoryTool();
    for (const action of ["get", "delete", "clear", "search"]) {
      const out = tool.renderResult(
        { details: { action, memories: [{ id: 1, text: "x" }], nextId: 2 } },
        { isPartial: false } as any,
        theme,
      );
      expect(out.text).toContain(action);
    }
  });
});