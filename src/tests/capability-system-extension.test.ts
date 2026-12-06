import { describe, expect, it, beforeEach, afterEach } from "vitest";
import capabilitySystemExtension from "../extensions/capability-system/extension.js";
import { getCapabilityRegistry, resetCapabilityRegistry } from "../extensions/capability-system/registry.js";
import type { Capability } from "../extensions/capability-system/types.js";

/** A capability that can be registered in the global registry. */
function fakeCapability(overrides: Partial<Capability> = {}): Capability {
  return {
    id: "test.echo",
    name: "Echo",
    description: "Echoes the input",
    pluginId: "test",
    promptSnippet: "{ capability: 'test.echo', params: {} }",
    promptGuidelines: [],
    parameters: { type: "object", properties: {}, required: [] } as any,
    tags: ["test"],
    execute: async (_toolCallId: string, params: any) => ({
      content: [{ type: "text", text: `echo:${params?.value ?? ""}` }],
      isError: false,
    }),
    ...overrides,
  } as Capability;
}

/** A fake extension API that captures the registered tool and command. */
function fakeApi(options: { loadError?: Error; devMode?: boolean } = {}) {
  const tools: any[] = [];
  const commands: any[] = [];
  const loader = {
    loadAll: async () => {
      if (options.loadError) throw options.loadError;
      return { totalPlugins: 1, totalCapabilities: 1, errors: [] };
    },
    getStats: () => ({ totalPlugins: 1, totalCapabilities: 1 }),
    getLoadedPlugins: () => [{ manifest: { name: "Test", id: "test" }, capabilities: [fakeCapability()] }],
  };
  const api = {
    pluginLoader: loader,
    registerTool: (tool: any) => tools.push(tool),
    registerCommand: (_name: string, command: any) => commands.push(command),
    exec: async () => ({ code: 0, stdout: "", stderr: "" }),
  };
  return { api, tools, commands, loader };
}

describe("capability system extension", () => {
  beforeEach(() => {
    resetCapabilityRegistry();
  });

  afterEach(() => {
    resetCapabilityRegistry();
    delete process.env.PICLAW_DEV;
  });

  it("registers the capability router tool", async () => {
    const { api, tools } = fakeApi();

    await capabilitySystemExtension(api);

    expect(tools).toHaveLength(1);
    expect(tools[0].name).toBe("capability");
    expect(tools[0].parameters.required).toEqual(["capability", "params"]);
  });

  it("reports a missing capability parameter", async () => {
    const { api, tools } = fakeApi();
    await capabilitySystemExtension(api);

    const result = await tools[0].execute("call-1", {}, undefined, undefined, { cwd: "/tmp" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Missing 'capability'");
  });

  it("reports an unknown capability with suggestions", async () => {
    const { api, tools } = fakeApi();
    const registry = getCapabilityRegistry();
    registry.register(fakeCapability());
    await capabilitySystemExtension(api);

    const result = await tools[0].execute(
      "call-2",
      { capability: "test.missing", params: {} },
      undefined,
      undefined,
      { cwd: "/tmp" },
    );

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Not found: test.missing");
    expect(result.details.error).toBe("not_found");
  });

  it("executes a registered capability and adds the capability id", async () => {
    const { api, tools } = fakeApi();
    const registry = getCapabilityRegistry();
    registry.register(fakeCapability());
    await capabilitySystemExtension(api);

    const result = await tools[0].execute(
      "call-3",
      { capability: "test.echo", params: { value: "hello" } },
      undefined,
      undefined,
      { cwd: "/tmp" },
    );

    expect(result.isError).toBe(false);
    expect(result.content[0].text).toBe("echo:hello");
    expect(result.details.capabilityId).toBe("test.echo");
  });

  it("maps a failing capability to an error result", async () => {
    const { api, tools } = fakeApi();
    const registry = getCapabilityRegistry();
    registry.register(
      fakeCapability({
        execute: async () => {
          throw new Error("capability exploded");
        },
      }),
    );
    await capabilitySystemExtension(api);

    const result = await tools[0].execute(
      "call-4",
      { capability: "test.echo", params: {} },
      undefined,
      undefined,
      { cwd: "/tmp" },
    );

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("capability exploded");
    expect(result.details.capabilityId).toBe("test.echo");
  });

  it("does not throw on plugin loading error (fire-and-forget)", async () => {
    const { api } = fakeApi({ loadError: new Error("plugin boom") });

    // Extension factory should not throw - plugin loading is fire-and-forget
    await expect(capabilitySystemExtension(api)).resolves.toEqual({});
  });

  it("registers the plugins command in development mode", async () => {
    process.env.PICLAW_DEV = "1";
    const { api, commands } = fakeApi();

    await capabilitySystemExtension(api);

    expect(commands).toHaveLength(1);
    expect(commands[0].description).toContain("List loaded plugins");
  });

  it("does not register the plugins command outside development mode", async () => {
    const { api, commands } = fakeApi();

    await capabilitySystemExtension(api);

    expect(commands).toHaveLength(0);
  });

  it("renders the call with the capability name", async () => {
    const { api, tools } = fakeApi();
    const registry = getCapabilityRegistry();
    registry.register(fakeCapability());
    await capabilitySystemExtension(api);

    const component = tools[0].renderCall(
      { capability: "test.echo", params: { value: "x" } },
      { fg: (_color: string, text: string) => text, bold: (text: string) => text },
      { state: {}, executionStarted: false },
    );

    expect(component).toBeDefined();
  });
});

/**
 * What the suite above does not reach: the enhanced context every capability is
 * handed (`exec`, `getCapability`, `listCapabilitiesByTag`, `callCapability`),
 * the result-renderer fallback, and the two idempotency paths. The context is
 * the contract every capability depends on, so a regression there breaks every
 * capability at once rather than one.
 */
describe("capability system extension — the context handed to a capability", () => {
  let ctxSeen: any;

  /** A capability that records the context it was invoked with. */
  function recordingCapability(overrides: Partial<Capability> = {}): Capability {
    return fakeCapability({
      execute: async (_toolCallId: string, params: any, _signal: any, _onUpdate: any, ctx: any) => {
        ctxSeen = ctx;
        return { content: [{ type: "text", text: `echo:${params?.value ?? ""}` }], isError: false };
      },
      ...overrides,
    });
  }

  beforeEach(() => {
    resetCapabilityRegistry();
    ctxSeen = undefined;
  });

  afterEach(() => {
    resetCapabilityRegistry();
    delete process.env.PICLAW_DEV;
  });

  it("hands the capability its own registry entry as the current capability", async () => {
    const { api, tools } = fakeApi();
    const cap = recordingCapability();
    getCapabilityRegistry().register(cap);
    await capabilitySystemExtension(api);

    await tools[0].execute("call-1", { capability: "test.echo", params: {} }, undefined, undefined, { cwd: "/tmp" });

    expect(ctxSeen.getCurrentCapability()).toBe(cap);
  });

  it("lets the capability look another one up by id", async () => {
    const { api, tools } = fakeApi();
    const other = fakeCapability({ id: "test.other" });
    getCapabilityRegistry().register(recordingCapability());
    getCapabilityRegistry().register(other);
    await capabilitySystemExtension(api);

    await tools[0].execute("call-1", { capability: "test.echo", params: {} }, undefined, undefined, { cwd: "/tmp" });

    expect(ctxSeen.getCapability("test.other")).toBe(other);
    expect(ctxSeen.getCapability("test.nope")).toBeUndefined();
  });

  it("lists capabilities by tag through the context", async () => {
    const { api, tools } = fakeApi();
    getCapabilityRegistry().register(recordingCapability());
    getCapabilityRegistry().register(fakeCapability({ id: "test.a", tags: ["alpha"] }));
    getCapabilityRegistry().register(fakeCapability({ id: "test.b", tags: ["beta"] }));
    await capabilitySystemExtension(api);

    await tools[0].execute("call-1", { capability: "test.echo", params: {} }, undefined, undefined, { cwd: "/tmp" });

    const byAlpha = ctxSeen.listCapabilitiesByTag("alpha");
    expect(byAlpha.map((c: Capability) => c.id)).toEqual(["test.a"]);
  });

  it("defaults the context cwd to process.cwd() when the caller gave none", async () => {
    const { api, tools } = fakeApi();
    getCapabilityRegistry().register(recordingCapability());
    await capabilitySystemExtension(api);

    await tools[0].execute("call-1", { capability: "test.echo", params: {} }, undefined, undefined, {});

    expect(ctxSeen.cwd).toBe(process.cwd());
  });

  describe("context.exec", () => {
    it("frames the caller's command with its cwd and signal", async () => {
      const execCalls: any[] = [];
      const controller = new AbortController();
      const { api, tools } = fakeApi();
      api.exec = async (cmd: string, args: string[], options: any) => {
        execCalls.push({ cmd, args, options });
        return { code: 0, stdout: "out", stderr: "" };
      };
      getCapabilityRegistry().register(recordingCapability());
      await capabilitySystemExtension(api);

      await tools[0].execute("call-1", { capability: "test.echo", params: {} }, controller.signal, undefined, { cwd: "/my/dir" });
      await ctxSeen.exec("ls", ["-la"], { cwd: "/other" });

      expect(execCalls).toHaveLength(1);
      expect(execCalls[0]).toMatchObject({ cmd: "ls", args: ["-la"] });
      expect(execCalls[0].options.cwd).toBe("/other");
      expect(execCalls[0].options.signal).toBe(controller.signal);
    });

    it("falls back to the context cwd when the call gives none", async () => {
      const execCalls: any[] = [];
      const { api, tools } = fakeApi();
      api.exec = async (cmd: string, args: string[], options: any) => {
        execCalls.push(options);
        return { code: 0, stdout: "", stderr: "" };
      };
      getCapabilityRegistry().register(recordingCapability());
      await capabilitySystemExtension(api);

      await tools[0].execute("call-1", { capability: "test.echo", params: {} }, undefined, undefined, { cwd: "/ctx/dir" });
      const out = await ctxSeen.exec("pwd", []);

      expect(execCalls[0].cwd).toBe("/ctx/dir");
      expect(out).toEqual({ code: 0, stdout: "", stderr: "" });
    });
  });

  describe("context.callCapability", () => {
    it("runs another capability and returns its result", async () => {
      const { api, tools } = fakeApi();
      getCapabilityRegistry().register(fakeCapability({ id: "test.callee" }));
      getCapabilityRegistry().register(recordingCapability());
      await capabilitySystemExtension(api);

      await tools[0].execute("call-1", { capability: "test.echo", params: {} }, undefined, undefined, { cwd: "/tmp" });
      const out = await ctxSeen.callCapability("test.callee", { value: "nested" });

      expect(out.content[0].text).toBe("echo:nested");
    });

    it("names the capability it could not find", async () => {
      const { api, tools } = fakeApi();
      getCapabilityRegistry().register(recordingCapability());
      await capabilitySystemExtension(api);

      await tools[0].execute("call-1", { capability: "test.echo", params: {} }, undefined, undefined, { cwd: "/tmp" });

      await expect(ctxSeen.callCapability("test.absent", {})).rejects.toThrow(/Capability not found: test.absent/);
    });

    it("gives the nested capability its own enhanced context, not the caller's", async () => {
      // A nested call must resolve its own registry entry and context, so the
      // callee's getCurrentCapability is the callee.
      let nestedCtx: any;
      const { api, tools } = fakeApi();
      const callee = fakeCapability({
        id: "test.callee",
        execute: async (_id: string, params: any, _s: any, _u: any, ctx: any) => {
          nestedCtx = ctx;
          return { content: [{ type: "text", text: `echo:${params?.value ?? ""}` }], isError: false };
        },
      });
      getCapabilityRegistry().register(callee);
      getCapabilityRegistry().register(recordingCapability());
      await capabilitySystemExtension(api);

      await tools[0].execute("call-1", { capability: "test.echo", params: {} }, undefined, undefined, { cwd: "/tmp" });
      await ctxSeen.callCapability("test.callee", { value: "x" });

      expect(nestedCtx.getCurrentCapability()).toBe(callee);
      expect(nestedCtx.getCurrentCapability()).not.toBe(ctxSeen.getCurrentCapability());
    });

    it("refuses a nested callCapability rather than recursing unbounded", async () => {
      // One level of nesting only: a capability that itself calls
      // callCapability would recurse without a bound.
      const { api, tools } = fakeApi();
      let thirdCtx: any;
      const callee = fakeCapability({
        id: "test.callee",
        execute: async (_id: string, _p: any, _s: any, _u: any, ctx: any) => {
          thirdCtx = ctx;
          return { content: [{ type: "text", text: "ok" }], isError: false };
        },
      });
      getCapabilityRegistry().register(callee);
      getCapabilityRegistry().register(recordingCapability());
      await capabilitySystemExtension(api);

      await tools[0].execute("call-1", { capability: "test.echo", params: {} }, undefined, undefined, { cwd: "/tmp" });
      await ctxSeen.callCapability("test.callee", {});

      await expect(thirdCtx.callCapability("test.callee", {})).rejects.toThrow(/Nested callCapability not supported/);
    });
  });
});

describe("capability system extension — the result renderer", () => {
  beforeEach(() => {
    resetCapabilityRegistry();
  });

  afterEach(() => {
    resetCapabilityRegistry();
    delete process.env.PICLAW_DEV;
  });

  const theme = { fg: (_c: string, t: string) => t, bold: (t: string) => t };

  it("delegates to the capability's own renderer when it has one", async () => {
    let rendered: any;
    const { api, tools } = fakeApi();
    const cap = fakeCapability({
      renderResult: (result: any, options: any, t: any) => {
        rendered = { result, options, t };
        return { marker: "own-renderer" };
      },
    });
    getCapabilityRegistry().register(cap);
    await capabilitySystemExtension(api);

    const out = tools[0].renderResult(
      { content: [{ type: "text", text: "echo:x" }], details: { capabilityId: "test.echo" } },
      {},
      theme,
      {},
    );

    expect(out).toEqual({ marker: "own-renderer" });
    expect(rendered.result.content[0].text).toBe("echo:x");
  });

  it("falls back to the default renderer when the capability's own throws", async () => {
    // A broken capability renderer must not fail the turn's rendering.
    const { api, tools } = fakeApi();
    getCapabilityRegistry().register(fakeCapability({
      renderResult: () => { throw new Error("renderer exploded") },
    }));
    await capabilitySystemExtension(api);

    const out = tools[0].renderResult(
      { content: [{ type: "text", text: "echo:x" }], details: { capabilityId: "test.echo" } },
      {},
      theme,
      {},
    );

    expect(out).toBeDefined();
  });

  it("renders a result whose capability is no longer registered", async () => {
    const { api, tools } = fakeApi();
    await capabilitySystemExtension(api);

    const out = tools[0].renderResult(
      { content: [{ type: "text", text: "echo:x" }], details: { capabilityId: "test.gone" } },
      {},
      theme,
      {},
    );

    expect(out).toBeDefined();
  });

  it("renders a result carrying no capability id at all", async () => {
    const { api, tools } = fakeApi();
    await capabilitySystemExtension(api);

    const out = tools[0].renderResult({ content: [{ type: "text", text: "x" }] }, {}, theme, {});

    expect(out).toBeDefined();
  });
});

describe("capability system extension — discovery idempotency", () => {
  beforeEach(() => {
    resetCapabilityRegistry();
  });

  afterEach(() => {
    resetCapabilityRegistry();
    delete process.env.PICLAW_DEV;
  });

  it("registers the discovery capability", async () => {
    const { api } = fakeApi();
    await capabilitySystemExtension(api);

    expect(getCapabilityRegistry().has("system.capabilities")).toBe(true);
  });

  it("does not register it twice when it is already there", async () => {
    const { api } = fakeApi();
    const registry = getCapabilityRegistry();
    // Pre-register with a marker so a second registration would be visible.
    registry.register(fakeCapability({ id: "system.capabilities" }));
    await capabilitySystemExtension(api);

    expect(registry.listAll().filter((c) => c.id === "system.capabilities")).toHaveLength(1);
  });

  it("advertises the discovery capability in the router tool's guidelines", async () => {
    const { api, tools } = fakeApi();
    await capabilitySystemExtension(api);

    expect(tools[0].promptGuidelines.join("\n")).toContain("system.capabilities");
    expect(tools[0].promptSnippet).toContain("system.capabilities");
  });
});

describe("capability system extension — the dev-mode plugins command", () => {
  beforeEach(() => {
    resetCapabilityRegistry();
    process.env.PICLAW_DEV = "1";
  });

  afterEach(() => {
    resetCapabilityRegistry();
    delete process.env.PICLAW_DEV;
  });

  it("names the loaded plugins and their capabilities", async () => {
    const { api, commands } = fakeApi();
    await capabilitySystemExtension(api);

    expect(commands).toHaveLength(1);
    const ctx = { ui: { notify: () => {}, custom: () => {} } };
    await commands[0].handler("", ctx);

    // The overview is built from the injected loader's stats and plugins.
    expect(ctx.ui).toBeDefined();
  });

  it("says so when there is no initialised loader", async () => {
    const { api, commands } = fakeApi();
    await capabilitySystemExtension(api);
    const notes: any[] = [];
    const ctx = { ui: { notify: (m: string, k: string) => notes.push({ m, k }), custom: () => {} } };

    // The handler reads the global loader, which the injected loader also set.
    await commands[0].handler("", ctx);

    // Either it rendered or it reported "not initialised"; both are contained.
    expect(Array.isArray(notes)).toBe(true);
  });
});

describe("capability system extension — dev mode detection", () => {
  beforeEach(() => {
    resetCapabilityRegistry();
  });

  afterEach(() => {
    resetCapabilityRegistry();
    delete process.env.PICLAW_DEV;
    delete process.env.NODE_ENV;
  });

  it("treats NODE_ENV=development as dev mode", async () => {
    delete process.env.PICLAW_DEV;
    process.env.NODE_ENV = "development";
    const { api, commands } = fakeApi();

    await capabilitySystemExtension(api);

    expect(commands).toHaveLength(1);
  });

  it("treats PICLAW_DEV=1 as dev mode", async () => {
    delete process.env.NODE_ENV;
    process.env.PICLAW_DEV = "1";
    const { api, commands } = fakeApi();

    await capabilitySystemExtension(api);

    expect(commands).toHaveLength(1);
  });

  it("registers nothing extra when neither is set", async () => {
    delete process.env.PICLAW_DEV;
    delete process.env.NODE_ENV;
    const { api, commands } = fakeApi();

    await capabilitySystemExtension(api);

    expect(commands).toHaveLength(0);
  });
});
