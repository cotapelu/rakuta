import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  PluginLoader,
  createPluginLoader,
  getGlobalLoader,
  setGlobalLoader,
} from "../extensions/capability-system/plugin-loader.js";
import { getCapabilityRegistry, resetCapabilityRegistry } from "../extensions/capability-system/registry.js";

/** A minimal valid manifest for a plugin folder. */
function manifest(overrides: Record<string, unknown> = {}) {
  return {
    id: "demo",
    name: "Demo Plugin",
    description: "A demo plugin for the tests",
    version: "1.0.0",
    tags: ["demo"],
    capabilities: [
      {
        id: "ping",
        name: "Ping",
        description: "Answer with pong",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        execute: "capabilities/ping.js",
        renderer: null,
        promptGuidelines: [],
        dependencies: [],
      },
    ],
    ...overrides,
  };
}

/** Write a plugin folder with a manifest and an execute module. */
function writePlugin(
  root: string,
  folder: string,
  manifestValue: Record<string, unknown>,
  executeSource = "export async function execute() { return { content: [{ type: 'text', text: 'pong' }] }; }",
): string {
  const pluginPath = join(root, folder);
  mkdirSync(join(pluginPath, "capabilities"), { recursive: true });
  writeFileSync(join(pluginPath, "manifest.json"), JSON.stringify(manifestValue), "utf-8");
  writeFileSync(join(pluginPath, "capabilities", "ping.js"), executeSource, "utf-8");
  return pluginPath;
}

describe("plugin loader", () => {
  let root: string;

  beforeEach(() => {
    resetCapabilityRegistry();
    root = mkdtempSync(join(tmpdir(), "jf-plugin-loader-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    resetCapabilityRegistry();
  });

  it("loads a plugin and registers its capability", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root });

    const stats = await loader.loadAll();

    expect(stats.totalPlugins).toBe(1);
    expect(stats.totalCapabilities).toBe(1);
    expect(getCapabilityRegistry().has("demo.ping")).toBe(true);
  });

  it("exposes the loaded plugins and their statistics", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root });
    await loader.loadAll();

    const plugins = loader.getLoadedPlugins();

    expect(plugins).toHaveLength(1);
    expect(plugins[0].manifest.id).toBe("demo");
    expect(loader.getStats().totalPlugins).toBe(1);
  });

  it("loads a single plugin by folder name", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root });

    const loaded = await loader.loadPlugin("demo");

    expect(loaded.manifest.id).toBe("demo");
    expect(loaded.capabilities).toHaveLength(1);
  });

  it("reports a missing manifest", async () => {
    mkdirSync(join(root, "empty"), { recursive: true });
    const loader = createPluginLoader({ pluginsDir: root });

    await expect(loader.loadPlugin("empty")).rejects.toThrow(/Missing manifest\.json/);
  });

  it("rejects a manifest without an id", async () => {
    writePlugin(root, "broken", manifest({ id: undefined }));
    const loader = createPluginLoader({ pluginsDir: root });

    await expect(loader.loadPlugin("broken")).rejects.toThrow(/Missing 'id'/);
  });

  it("rejects a manifest with an invalid plugin id", async () => {
    writePlugin(root, "broken", manifest({ id: "Not Valid" }));
    const loader = createPluginLoader({ pluginsDir: root });

    await expect(loader.loadPlugin("broken")).rejects.toThrow(/Invalid plugin ID/);
  });

  it("rejects a manifest without capabilities", async () => {
    writePlugin(root, "broken", manifest({ capabilities: [] }));
    const loader = createPluginLoader({ pluginsDir: root });

    await expect(loader.loadPlugin("broken")).rejects.toThrow(/At least one capability/);
  });

  it("reports a capability without an execute function", async () => {
    writePlugin(root, "broken", manifest(), "export const notExecute = 1;");
    const loader = createPluginLoader({ pluginsDir: root });

    await expect(loader.loadPlugin("broken")).rejects.toThrow(/Missing execute function/);
  });

  it("collects the errors of a broken plugin without failing the load", async () => {
    writePlugin(root, "demo", manifest());
    mkdirSync(join(root, "broken"), { recursive: true });
    writeFileSync(join(root, "broken", "manifest.json"), "{ not json", "utf-8");
    const loader = createPluginLoader({ pluginsDir: root });

    const stats = await loader.loadAll();

    expect(stats.totalPlugins).toBe(1);
    expect(stats.errors.length).toBeGreaterThan(0);
  });

  it("unloads every plugin and its capabilities", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root });
    await loader.loadAll();

    loader.unloadAll();

    expect(loader.getStats().totalPlugins).toBe(0);
    expect(getCapabilityRegistry().has("demo.ping")).toBe(false);
  });

  it("keeps the global loader reference", () => {
    const loader = new PluginLoader({ pluginsDir: root });

    setGlobalLoader(loader);

    expect(getGlobalLoader()).toBe(loader);
  });
});

/**
 * The behaviours the suite above does not reach: `loadAll`'s caching, the
 * capability wrapper that sits between the model's tool call and the tool, the
 * two loader callbacks (which do NOT share an argument shape), the
 * `LoadedPlugin` handles, and the metadata each capability carries.
 */
describe("plugin loader — caching and sharing", () => {
  let root: string;

  beforeEach(() => {
    resetCapabilityRegistry();
    root = mkdtempSync(join(tmpdir(), "jf-plugin-loader-cache-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    resetCapabilityRegistry();
  });

  it("does not double-load when loadAll is called twice", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root });

    await loader.loadAll();
    const second = await loader.loadAll();

    // The second call returns the cached stats rather than walking again.
    expect(second.totalPlugins).toBe(1);
    expect(loader.getLoadedPlugins()).toHaveLength(1);
  });

  it("shares one promise across concurrent loadAll calls", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root });

    const [first, second] = await Promise.all([loader.loadAll(), loader.loadAll()]);

    expect(first).toEqual(second);
    expect(loader.getLoadedPlugins()).toHaveLength(1);
  });

  it("waitForLoad resolves to the same stats", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root });

    await loader.loadAll();
    const stats = await loader.waitForLoad();

    expect(stats.totalPlugins).toBe(1);
  });

  it("waitForLoad triggers the load when it has not started", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root });

    const stats = await loader.waitForLoad();

    expect(stats.totalPlugins).toBe(1);
  });
});

describe("plugin loader — the capability execute wrapper", () => {
  let root: string;

  beforeEach(() => {
    resetCapabilityRegistry();
    root = mkdtempSync(join(tmpdir(), "jf-plugin-loader-exec-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    resetCapabilityRegistry();
  });

  const SOURCES = {
    pong: "export async function execute() { return { content: [{ type: 'text', text: 'pong' }] }; }",
    details: "export async function execute() { return { content: [{ type: 'text', text: 'pong' }], details: { from: 'demo' } }; }",
    throws: "export async function execute() { throw new Error('boom inside the tool'); }",
  } as const;

  /** Load one plugin whose capability runs `source`, and return the capability. */
  async function loadCapability(source: keyof typeof SOURCES) {
    writePlugin(root, "demo", manifest(), SOURCES[source]);
    const loader = createPluginLoader({ pluginsDir: root });
    const stats = await loader.loadAll();
    // Fail loudly here rather than on a null dereference below.
    expect(stats.errors).toEqual([]);
    return getCapabilityRegistry().get("demo.ping")!;
  }

  it("stamps the capabilityId onto the details", async () => {
    const capability = await loadCapability("ok");
    const result = await capability.execute!("call-1", {}, null, null, { cwd: root } as never);

    expect(result.isError).not.toBe(true);
    expect((result.details as Record<string, unknown>).capabilityId).toBe("demo.ping");
  });

  it("preserves the module's own details alongside the stamp", async () => {
    const capability = await loadCapability("details");
    const result = await capability.execute!("call-1", {}, null, null, { cwd: root } as never);

    expect(result.details).toMatchObject({ from: "demo", capabilityId: "demo.ping" });
  });

  it("turns a thrown error into a structured isError result, never a rejection", async () => {
    // This wrapper sits between the model's tool call and the tool: rejecting
    // would fail the whole turn instead of reporting one tool's failure.
    const capability = await loadCapability("throws");
    const result = await capability.execute!("call-1", {}, null, null, { cwd: root } as never);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("demo.ping error");
    expect(result.content[0].text).toContain("boom inside the tool");
    expect((result.details as Record<string, unknown>).capabilityId).toBe("demo.ping");
  });

  it("passes the module's content through unchanged", async () => {
    const capability = await loadCapability("ok");
    const result = await capability.execute!("call-1", {}, null, null, { cwd: root } as never);

    expect(result.content[0].text).toBe("pong");
  });
});

describe("plugin loader — callbacks and handles", () => {
  let root: string;

  beforeEach(() => {
    resetCapabilityRegistry();
    root = mkdtempSync(join(tmpdir(), "jf-plugin-loader-cb-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    resetCapabilityRegistry();
  });

  it("onPluginLoaded receives the manifest object", async () => {
    writePlugin(root, "demo", manifest());
    const seen: unknown[] = [];
    const loader = createPluginLoader({ pluginsDir: root, onPluginLoaded: (m: unknown) => seen.push(m) });

    await loader.loadAll();

    expect(seen).toHaveLength(1);
    expect((seen[0] as { id: string }).id).toBe("demo");
  });

  it("onPluginUnloaded receives the plugin ID, which is a string and not the manifest", async () => {
    // The two callbacks do NOT share a shape. Pinned because the asymmetry is
    // exactly what a caller would assume away.
    writePlugin(root, "demo", manifest());
    const seen: unknown[] = [];
    const loader = createPluginLoader({ pluginsDir: root, onPluginUnloaded: (value: unknown) => seen.push(value) });

    await loader.loadAll();
    loader.unloadAll();

    expect(seen).toEqual(["demo"]);
  });

  it("reloads a plugin through its LoadedPlugin handle", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root });
    await loader.loadAll();

    const reloaded = await loader.getLoadedPlugins()[0].reload();

    expect(reloaded.manifest.id).toBe("demo");
    expect(loader.getLoadedPlugins()).toHaveLength(1);
  });

  it("unloads through the handle, removing the capability from the registry", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root });
    await loader.loadAll();

    loader.getLoadedPlugins()[0].unload();

    expect(loader.getStats().totalPlugins).toBe(0);
    expect(getCapabilityRegistry().has("demo.ping")).toBe(false);
  });
});

describe("plugin loader — manifest validation the suite above does not reach", () => {
  let root: string;

  beforeEach(() => {
    resetCapabilityRegistry();
    root = mkdtempSync(join(tmpdir(), "jf-plugin-loader-val-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    resetCapabilityRegistry();
  });

  const refused: Array<[string, Record<string, unknown>]> = [
    ["missing name", { name: undefined }],
    ["missing description", { description: undefined }],
    ["missing version", { version: undefined }],
    ["missing capabilities", { capabilities: undefined }],
    ["an id starting with a digit", { id: "1demo" }],
    ["an id with a space", { id: "not valid" }],
  ];

  for (const [label, over] of refused) {
    it(`refuses a plugin with ${label}`, async () => {
      writePlugin(root, "broken", manifest(over));
      const loader = createPluginLoader({ pluginsDir: root });

      await expect(loader.loadPlugin("broken")).rejects.toThrow();
    });
  }

  it("refuses a capability entry with no id", async () => {
    writePlugin(root, "broken", manifest({ capabilities: [{ execute: "capabilities/ping.js" }] }));
    const loader = createPluginLoader({ pluginsDir: root });

    await expect(loader.loadPlugin("broken")).rejects.toThrow(/Capability missing id\/execute/);
  });

  it("refuses a capability whose id is not a slug", async () => {
    writePlugin(root, "broken", manifest({
      capabilities: [{ ...manifest().capabilities[0], id: "Not A Slug" }],
    }));
    const loader = createPluginLoader({ pluginsDir: root });

    await expect(loader.loadPlugin("broken")).rejects.toThrow(/Invalid capability ID/);
  });
});

describe("plugin loader — capability metadata", () => {
  let root: string;

  beforeEach(() => {
    resetCapabilityRegistry();
    root = mkdtempSync(join(tmpdir(), "jf-plugin-loader-meta-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    resetCapabilityRegistry();
  });

  it("generates a prompt snippet naming the capability and its params", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root });
    await loader.loadAll();

    const snippet = getCapabilityRegistry().get("demo.ping")!.promptSnippet;

    expect(snippet).toContain("demo.ping");
    expect(JSON.parse(snippet!).params).toBeTruthy();
  });

  it("carries the plugin's tags onto each capability", async () => {
    writePlugin(root, "demo", manifest({ tags: ["demo", "code"] }));
    const loader = createPluginLoader({ pluginsDir: root });
    await loader.loadAll();

    expect(getCapabilityRegistry().get("demo.ping")!.tags).toEqual(["demo", "code"]);
  });
});
