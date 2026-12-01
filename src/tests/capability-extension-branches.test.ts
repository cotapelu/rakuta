/**
 * Branch coverage for the capability router (extension.ts) — the execute,
 * renderCall and renderResult closures the router tool registers, plus the
 * nested-call and interval-state helpers they drive.
 *
 * The injection surface and the registration flow are pinned by
 * capability-system-extension.test.ts; this file drives the closures that
 * remain uncovered (19 branch sites: cwd fallbacks, nested callCapability
 * guards, suggestion lookup, param formatting, renderer delegation and the
 * partial-progress interval).
 */

import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { Text } from "@earendil-works/pi-tui";
import capabilitySystemExtension from "../extensions/capability-system/extension.js";
import { getCapabilityRegistry, resetCapabilityRegistry } from "../extensions/capability-system/registry.js";
import type { Capability } from "../extensions/capability-system/types.js";
import { logger } from "../extensions/utils/logger.js";

function fakeCapability(overrides: Partial<Capability> = {}): Capability {
  return {
    id: "test.echo",
    name: "Echo",
    description: "Echoes the input",
    pluginId: "test",
    promptSnippet: "",
    promptGuidelines: [],
    parameters: { type: "object", properties: {}, required: [] } as any,
    tags: ["test"],
    execute: async (_id: string, params: any) => ({ content: [{ type: "text", text: `echo:${params?.value ?? ""}` }] }),
    ...overrides,
  } as Capability;
}

/** Register a capability and build the router tool via the extension factory. */
async function routerWith(caps: Capability[], onExec?: (cwd: string) => void) {
  resetCapabilityRegistry();
  const registry = getCapabilityRegistry();
  for (const cap of caps) registry.register(cap);
  const tools: any[] = [];
  const api = {
    pluginLoader: {
      loadAll: async () => ({ totalPlugins: 1, totalCapabilities: caps.length, errors: [] }),
      getStats: () => ({ totalPlugins: 1, totalCapabilities: caps.length }),
      getLoadedPlugins: () => [{ manifest: { name: "Test", id: "test" }, capabilities: caps }],
    },
    registerTool: (tool: any) => tools.push(tool),
    registerCommand: () => {},
    exec: async (_c: string, _a: string[], o: { cwd?: string }) => {
      onExec?.(String(o.cwd));
      return { code: 0, stdout: "", stderr: "" };
    },
  };
  await capabilitySystemExtension(api);
  return tools[0];
}

const theme = { fg: (_s: string, t: string) => t, bold: (t: string) => t };

beforeEach(() => resetCapabilityRegistry());
afterEach(() => {
  resetCapabilityRegistry();
  vi.restoreAllMocks();
  delete process.env.PICLAW_DEV;
});

describe("router execute", () => {
  it("requires a capability id", async () => {
    const tool = await routerWith([]);
    const result = await tool.execute("call", {}, undefined, undefined, {});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Missing 'capability'");
  });

  it("suggests ids containing the tail segment of an unknown capability", async () => {
    const tool = await routerWith([fakeCapability({ id: "git.status", name: "Status" })]);
    const result = await tool.execute("call", { capability: "status", params: {} }, undefined, undefined, {});
    expect(result.content[0].text).toContain("Not found: status");
    expect(result.content[0].text).toContain("git.status");
    expect(result.details.error).toBe("not_found");
  });

  it("reports 'none' when nothing matches", async () => {
    const tool = await routerWith([fakeCapability({ id: "git.status" })]);
    const result = await tool.execute("call", { capability: "zzz", params: {} }, undefined, undefined, {});
    expect(result.content[0].text).toContain("Suggestions: none");
  });

  it("stamps the capability id onto the result details", async () => {
    const tool = await routerWith([fakeCapability()]);
    const result = await tool.execute("call", { capability: "test.echo", params: { value: 1 } }, undefined, undefined, {});
    expect(result.content[0].text).toBe("echo:1");
    expect(result.details.capabilityId).toBe("test.echo");
  });

  it("maps a thrown capability to an error result", async () => {
    const boom = fakeCapability({ execute: async () => { throw new Error("boom"); } });
    const tool = await routerWith([boom]);
    const result = await tool.execute("call", { capability: "test.echo", params: {} }, undefined, undefined, {});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("boom");
    expect(result.details.capabilityId).toBe("test.echo");
  });

  it("resolves ctx.exec cwd from ctx, then process.cwd", async () => {
    const seen: string[] = [];
    const cap = fakeCapability({
      execute: async (_id, _p, _s, _u, ctx: any) => {
        await ctx.exec("noop", []);
        return { content: [{ type: "text", text: "ok" }] };
      },
    });
    const tool = await routerWith([cap], (cwd) => seen.push(cwd));
    await tool.execute("call", { capability: "test.echo", params: {} }, undefined, undefined, { cwd: "/from-ctx" });
    expect(seen).toEqual(["/from-ctx"]);
  });

  it("routes nested callCapability to a registered capability, then rejects one level deeper", async () => {
    let nestedError = "";
    // The guard lives in the INNER capability's context: its callCapability is
    // the one-level rejection.
    const inner = fakeCapability({
      id: "test.inner",
      execute: async (_id, _p, _s, _u, ctx: any) => {
        try { await ctx.callCapability("test.echo", {}); } catch (e) { nestedError = String(e); }
        return { content: [{ type: "text", text: "inner" }] };
      },
    });
    const outer = fakeCapability({
      execute: async (_id, _p, _s, _u, ctx: any) => {
        await ctx.callCapability("test.inner", {});
        return { content: [{ type: "text", text: "outer" }] };
      },
    });
    const tool = await routerWith([outer, inner]);
    const result = await tool.execute("call", { capability: "test.echo", params: {} }, undefined, undefined, {});
    expect(result.content[0].text).toBe("outer");
    expect(nestedError).toContain("Nested callCapability not supported");
  });

  it("rejects callCapability for an unknown id", async () => {
    let error = "";
    const cap = fakeCapability({
      execute: async (_id, _p, _s, _u, ctx: any) => {
        try { await ctx.callCapability("nope.nope", {}); } catch (e) { error = String(e); }
        return { content: [{ type: "text", text: "x" }] };
      },
    });
    const tool = await routerWith([cap]);
    await tool.execute("call", { capability: "test.echo", params: {} }, undefined, undefined, {});
    expect(error).toContain("Capability not found: nope.nope");
  });
});

describe("router renderCall", () => {
  it("records the start time once and formats params", async () => {
    const tool = await routerWith([]);
    const state: Record<string, unknown> = {};
    const context = { state, executionStarted: true, lastComponent: undefined };
    const comp = tool.renderCall({ capability: "test.echo", params: { arr: ["a", "b"], obj: { k: 1 }, s: 2 } }, theme, context);
    expect(comp).toBeInstanceOf(Text);
    expect(String(state.startedAt)).toMatch(/^\d+$/);
    // lastComponent is owned by the renderer framework: renderCall only READS
    // it, so it must stay untouched here.
    expect(context.lastComponent).toBeUndefined();
  });

  it("falls back to 'unknown' and reuses the previous component", async () => {
    const tool = await routerWith([]);
    const state: Record<string, unknown> = {};
    const first = tool.renderCall({}, theme, { state, executionStarted: true, lastComponent: undefined });
    const again = tool.renderCall({ capability: "test.echo" }, theme, { state, executionStarted: false, lastComponent: first });
    expect(again).toBe(first);
  });
});

describe("router renderResult", () => {
  it("delegates to the capability renderer", async () => {
    const cap = fakeCapability({ renderResult: () => "rendered" } as any);
    const tool = await routerWith([cap]);
    const out = tool.renderResult({ details: { capabilityId: "test.echo" } }, {}, theme, { state: {} });
    expect(out).toBe("rendered");
  });

  it("falls back to the component when the renderer throws", async () => {
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});
    const cap = fakeCapability({ renderResult: () => { throw new Error("render boom"); } } as any);
    const tool = await routerWith([cap]);
    const out = tool.renderResult({ details: { capabilityId: "test.echo" } }, {}, theme, { state: {} });
    expect(out).toBeDefined();
    expect(error).toHaveBeenCalled();
  });

  it("builds the default component and starts the progress interval while partial", async () => {
    vi.useFakeTimers();
    const tool = await routerWith([fakeCapability()]);
    const state: Record<string, unknown> = { startedAt: Date.now() };
    const context = { state, invalidate: () => {}, lastComponent: undefined };
    const out = tool.renderResult({ content: [] }, { isPartial: true }, theme, context);
    expect(out).toBeDefined();
    expect(state.interval).toBeDefined();
    vi.useRealTimers();
  });

  it("stops the interval on a non-partial result", async () => {
    const tool = await routerWith([fakeCapability()]);
    const state: Record<string, unknown> = { startedAt: Date.now() };
    const context = { state, invalidate: () => {}, lastComponent: undefined, isError: false };
    tool.renderResult({ content: [] }, { isPartial: true }, theme, context);
    expect(state.interval).toBeDefined();
    tool.renderResult({ content: [] }, { isPartial: false }, theme, context);
    expect(state.interval).toBeUndefined();
    expect(state.endedAt).toBeDefined();
  });

  it("looks up the capability through details.capabilityId only", async () => {
    const tool = await routerWith([fakeCapability()]);
    const context = { state: {}, invalidate: () => {}, lastComponent: undefined };
    const out = tool.renderResult({ content: [] }, {}, theme, context);
    expect(out).toBeDefined();
  });
});