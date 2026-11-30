import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The loader resolves its sub-tools through SDK factories at call time, so the
 * only seam worth stubbing is the factory itself. ESM namespaces cannot be
 * spied on, hence vi.mock with a hoisted registry the tests can populate.
 */
const sdk = vi.hoisted(() => ({
  /** tool factory -> stub, or undefined for "use the recorded default". */
  handlers: {} as Record<string, undefined | (() => any)>,
  created: {} as Record<string, number>,
  calls: {} as Record<string, string[]>,
}));

vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  const stub = (name: string) => (cwd: string, ...rest: unknown[]) => {
    sdk.created[name] = (sdk.created[name] ?? 0) + 1;
    const tool = sdk.handlers[name]?.() ?? { execute: async () => ({}) };
    (sdk.calls[name] ??= []).push(JSON.stringify([cwd, ...rest]));
    return tool;
  };
  return {
    ...actual,
    createReadToolDefinition: stub("read"),
    createLsToolDefinition: stub("ls"),
    createFindToolDefinition: stub("find"),
    createGrepToolDefinition: stub("grep"),
    createBashToolDefinition: stub("bash"),
  };
});

const { createSubLoaderToolDefinition, registerSubToolLoaderExtension } = await import(
  "../extensions/tools/subtool-loader.js"
);

/** Registers the tool and returns its execute seam. */
function setup() {
  const tools: any[] = [];
  registerSubToolLoaderExtension({ registerTool: (t: any) => tools.push(t) } as any);
  return tools[0];
}

const ctx = () => ({ cwd: process.cwd(), sessionManager: { getBranch: () => [] } }) as any;
const exec = (tool: any, subtool: unknown, args: Record<string, unknown> = {}, executionCtx: any = ctx()) =>
  tool.execute(`call-${subtool ?? "none"}`, { subtool, args }, undefined, () => {}, executionCtx);

describe("subtool loader definition", () => {
  it("describes the five sub-tools and requires both parameters", () => {
    const def = createSubLoaderToolDefinition();
    expect(def.name).toBe("subtool_loader");
    expect(def.parameters.required).toEqual(["subtool", "args"]);
    expect(def.parameters.properties.subtool.enum).toEqual(["http", "ls", "find", "grep", "read"]);
  });

  it("documents every sub-tool's argument shape", () => {
    const guidelines = (createSubLoaderToolDefinition().promptGuidelines ?? []).join("\n");
    for (const name of ["read", "ls", "find", "grep", "http"]) {
      expect(guidelines).toContain(name);
    }
  });

  it("registers the extension", () => {
    const tools: any[] = [];
    registerSubToolLoaderExtension({ registerTool: (t: any) => tools.push(t) } as any);
    expect(tools).toHaveLength(1);
    expect(tools[0].name).toBe("subtool_loader");
  });
});

describe("subtool execution", () => {
  beforeEach(() => {
    // Stub handlers and counters are module-scoped: without a reset they leak
    // between tests and make the cache assertions order-dependent.
    sdk.handlers = {};
    sdk.created = {};
    sdk.calls = {};
  });

  it("rejects a missing subtool", async () => {
    const result = await exec(setup(), undefined);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("Missing required parameter: subtool");
    expect(result.details).toBeUndefined();
  });

  it("rejects an empty-string subtool", async () => {
    const result = await exec(setup(), "");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("Missing required parameter: subtool");
  });

  it("rejects an unknown subtool and lists the valid ones", async () => {
    const result = await exec(setup(), "nope");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Unknown sub-tool: nope");
    expect(result.content[0].text).toContain("http, ls, find, grep, read");
  });

  it("reports a tool that throws while being resolved", async () => {
    sdk.handlers.ls = () => {
      throw new Error("factory exploded");
    };
    const result = await exec(setup(), "ls");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("factory exploded");
    expect(result.details.error).toBe("factory exploded");
  });

  it("reports a non-Error throw as a string", async () => {
    sdk.handlers.ls = () => {
      throw "plain string";
    };
    const result = await exec(setup(), "ls");
    expect(result.content[0].text).toContain("plain string");
  });

  it("routes generic sub-tools and normalises the result", async () => {
    sdk.handlers.ls = () => ({
      execute: async () => ({ content: [{ type: "text", text: "listing" }], details: { count: 2 } }),
    });
    const result = await exec(setup(), "ls", { path: "." });
    expect(result.content[0].text).toBe("listing");
    expect(result.details).toEqual({ count: 2 });
  });

  it("defaults isError and content for a generic sub-tool that returns nothing", async () => {
    sdk.handlers.find = () => ({ execute: async () => undefined });
    const result = await exec(setup(), "find");
    expect(result.isError).toBe(false);
    expect(result.content).toEqual([]);
    expect(result.details).toBeUndefined();
  });

  it("propagates a generic sub-tool failure", async () => {
    sdk.handlers.grep = () => ({
      execute: async () => ({ isError: true, details: { reason: "bad pattern" } }),
    });
    const result = await exec(setup(), "grep");
    expect(result.isError).toBe(true);
    expect(result.details).toEqual({ reason: "bad pattern" });
  });

  it("passes args straight through to the generic sub-tool", async () => {
    const seen: unknown[] = [];
    sdk.handlers.read = () => ({
      execute: async (_id: string, args: unknown) => {
        seen.push(args);
        return {};
      },
    });
    await exec(setup(), "read", { path: "a.ts", maxLines: 4 });
    expect(seen).toEqual([{ path: "a.ts", maxLines: 4 }]);
  });

  it("carries url/method/headers into the details for http", async () => {
    sdk.handlers.bash = () => ({ execute: async () => ({ output: "body", details: { code: 200 } }) });
    const result = await exec(setup(), "http", { url: "https://example.com" });
    expect(result.isError).toBe(false);
    expect(result.details).toMatchObject({ url: "https://example.com", method: "GET", code: 200 });
  });

  it("sends a non-GET request with its headers and body", async () => {
    const commands: string[] = [];
    sdk.handlers.bash = () => ({
      execute: async (_id: string, args: { command: string }) => {
        commands.push(args.command);
        return { output: "ok" };
      },
    });
    await exec(setup(), "http", {
      url: "https://example.com",
      method: "post",
      headers: { "X-A": "b" },
      body: { k: 1 },
    });
    expect(commands).toHaveLength(1);
    // Every argument is JSON-quoted, so "-X" and "POST" are separate tokens.
    expect(commands[0]).toContain('"-X" "POST"');
    expect(commands[0]).toContain('"-H" "X-A: b"');
    expect(commands[0]).toContain('"-d" "{\\"k\\":1}"');
    expect(commands[0]).toContain('"https://example.com"');
  });

  it("stringifies a raw string body rather than quoting JSON", async () => {
    const commands: string[] = [];
    sdk.handlers.bash = () => ({
      execute: async (_id: string, args: { command: string }) => {
        commands.push(args.command);
        return {};
      },
    });
    await exec(setup(), "http", { url: "https://example.com", method: "post", body: "raw=body" });
    expect(commands[0]).toContain('"-d" "raw=body"');
  });

  it("returns an error result when the underlying http tool fails", async () => {
    sdk.handlers.bash = () => ({
      execute: async () => ({ isError: true, content: [{ type: "text", text: "boom" }] }),
    });
    const result = await exec(setup(), "http", { url: "https://example.com" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("boom");
  });

  it("falls back to a default content shape when the http tool returns nothing", async () => {
    sdk.handlers.bash = () => ({ execute: async () => undefined });
    const result = await exec(setup(), "http", { url: "https://example.com" });
    expect(result.isError).toBe(false);
    expect(result.content).toEqual([{ type: "text", text: "No output" }]);
  });

  it("caches per-context tool instances", async () => {
    const tool = setup();
    const shared = ctx();
    await exec(tool, "read", {}, shared);
    await exec(tool, "read", {}, shared);
    expect(sdk.created.read).toBe(1);
    // A fresh context builds its own instance.
    await exec(tool, "read", {}, ctx());
    expect(sdk.created.read).toBe(2);
  });

  it("rebuilds the tool when the cached entry is missing for a new subtool", async () => {
    const tool = setup();
    const shared = ctx();
    await exec(tool, "ls", {}, shared);
    await exec(tool, "find", {}, shared);
    expect(sdk.created.ls).toBe(1);
    expect(sdk.created.find).toBe(1);
  });

  it("passes the context cwd to the factory", async () => {
    const tool = setup();
    await exec(tool, "ls", {}, { cwd: "/tmp/elsewhere" } as any);
    expect(sdk.calls.ls?.[0]).toContain("/tmp/elsewhere");
  });

  it("falls back to process.cwd() when the context has none", async () => {
    const tool = setup();
    await exec(tool, "ls", {}, { sessionManager: { getBranch: () => [] } } as any);
    expect(sdk.calls.ls?.[0]).toContain(process.cwd());
  });
});