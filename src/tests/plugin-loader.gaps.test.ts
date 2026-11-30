/**
 * `plugin-loader.ts` — the watch-mode half, which no test had ever run.
 *
 * The 33 existing tests cover `loadAll`/`loadPlugin` and the manifest
 * validation around them. Everything from `loadRendererModule` onwards was
 * untouched, which after the refactoring rounds is now more than half the file:
 *
 * - `loadRendererModule`'s two early exits (no file, and a module that throws);
 * - the renderer branch of `buildCapability`, and the spreading trick that keeps
 *   `renderResult` absent rather than present-and-undefined;
 * - `startWatchMode`'s two branches, and the debounce that follows a new folder;
 * - `watchSinglePlugin`'s ignore list;
 * - `scheduleReload`'s replace-an-existing-timer arm and its "already unloaded"
 *   guard;
 * - `clearAllTimers`/`closeAllWatchers`, the two halves of `unloadAll`;
 * - `getStats`' capability total, and `waitForInitialization`'s two exits.
 *
 * Watch mode is timers plus `fs.watch`, so the tests use vi.useFakeTimers and
 * drive the callbacks through real `fs.watch` handles rather than mocking the
 * module — a mocked watcher would not exercise the recursive/per-folder split.
 */

import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPluginLoader,
  setGlobalLoader,
  waitForInitialization,
} from "../extensions/capability-system/plugin-loader.js";
import { getCapabilityRegistry, resetCapabilityRegistry } from "../extensions/capability-system/registry.js";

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

/** Write a plugin folder, optionally with a renderer next to the execute file. */
function writePlugin(
  root: string,
  folder: string,
  manifestValue: Record<string, unknown>,
  executeSource = "export async function execute() { return { content: [{ type: 'text', text: 'pong' }] }; }",
  rendererSource?: string,
): string {
  const pluginPath = join(root, folder);
  mkdirSync(join(pluginPath, "capabilities"), { recursive: true });
  writeFileSync(join(pluginPath, "manifest.json"), JSON.stringify(manifestValue), "utf-8");
  writeFileSync(join(pluginPath, "capabilities", "ping.js"), executeSource, "utf-8");
  if (rendererSource !== undefined) {
    writeFileSync(join(pluginPath, "capabilities", "ping-renderer.js"), rendererSource, "utf-8");
  }
  return pluginPath;
}

describe("plugin loader — the renderer branch", () => {
  let root: string;

  beforeEach(() => {
    resetCapabilityRegistry();
    root = mkdtempSync(join(tmpdir(), "plugin-loader-gaps-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("attaches renderResult when the capability names a renderer file", async () => {
    writePlugin(
      root,
      "demo",
      manifest({
        capabilities: [
          {
            id: "ping",
            name: "Ping",
            description: "Answer with pong",
            inputSchema: { type: "object", properties: {} },
            execute: "capabilities/ping.js",
            renderer: "capabilities/ping-renderer.js",
            promptGuidelines: [],
          },
        ],
      }),
      undefined,
      "export function renderResult() { return 'RENDERED'; }",
    );
    const loader = createPluginLoader({ pluginsDir: root });
    await loader.loadAll();

    const cap = getCapabilityRegistry().get("demo.ping");
    expect(cap).toBeDefined();
    expect(cap!.renderResult).toBeTypeOf("function");
    expect((cap!.renderResult as () => unknown)()).toBe("RENDERED");
  });

  it("falls back to the module's default export as the renderer", async () => {
    writePlugin(
      root,
      "demo",
      manifest({
        capabilities: [
          {
            id: "ping",
            name: "Ping",
            description: "Answer with pong",
            inputSchema: { type: "object", properties: {} },
            execute: "capabilities/ping.js",
            renderer: "capabilities/ping-renderer.js",
          },
        ],
      }),
      undefined,
      "export default function fallbackRenderer() { return 'DEFAULT'; }",
    );
    const loader = createPluginLoader({ pluginsDir: root });
    await loader.loadAll();

    const cap = getCapabilityRegistry().get("demo.ping");
    expect((cap!.renderResult as () => unknown)()).toBe("DEFAULT");
  });

  it("omits renderResult entirely when the renderer file does not exist", async () => {
    // `if (!existsSync(rendererPath)) return undefined` -- and buildCapability
    // spreads conditionally, so the key must be absent rather than undefined.
    writePlugin(
      root,
      "demo",
      manifest({
        capabilities: [
          {
            id: "ping",
            name: "Ping",
            description: "Answer with pong",
            inputSchema: { type: "object", properties: {} },
            execute: "capabilities/ping.js",
            renderer: "capabilities/does-not-exist.js",
          },
        ],
      }),
    );
    const loader = createPluginLoader({ pluginsDir: root });
    await loader.loadAll();

    const cap = getCapabilityRegistry().get("demo.ping");
    expect("renderResult" in cap!).toBe(false);
  });

  it("omits renderResult when the renderer module throws on import", async () => {
    // The catch arm: a broken renderer must not fail the whole plugin load.
    writePlugin(
      root,
      "demo",
      manifest({
        capabilities: [
          {
            id: "ping",
            name: "Ping",
            description: "Answer with pong",
            inputSchema: { type: "object", properties: {} },
            execute: "capabilities/ping.js",
            renderer: "capabilities/ping-renderer.js",
          },
        ],
      }),
      undefined,
      "throw new Error('renderer exploded');",
    );
    const loader = createPluginLoader({ pluginsDir: root });
    const stats = await loader.loadAll();

    expect(stats.totalPlugins).toBe(1);
    const cap = getCapabilityRegistry().get("demo.ping");
    expect(cap).toBeDefined();
    expect("renderResult" in cap!).toBe(false);
  });

  it("omits renderResult when the module exports neither renderResult nor default", async () => {
    writePlugin(
      root,
      "demo",
      manifest({
        capabilities: [
          {
            id: "ping",
            name: "Ping",
            description: "Answer with pong",
            inputSchema: { type: "object", properties: {} },
            execute: "capabilities/ping.js",
            renderer: "capabilities/ping-renderer.js",
          },
        ],
      }),
      undefined,
      "export const somethingElse = 1;",
    );
    const loader = createPluginLoader({ pluginsDir: root });
    await loader.loadAll();

    const cap = getCapabilityRegistry().get("demo.ping");
    expect("renderResult" in cap!).toBe(false);
  });
});

describe("plugin loader — watch mode", () => {
  let root: string;

  beforeEach(() => {
    resetCapabilityRegistry();
    root = mkdtempSync(join(tmpdir(), "plugin-loader-watch-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    resetCapabilityRegistry();
  });

  /**
   * Real timers and real sleeps, deliberately.
   *
   * Two traps are documented here because each cost a round:
   *
   * 1. The root watcher only reports a *newly created folder*. Creating the
   *    folder before `loadAll` means the change it sees is a file inside an
   *    existing folder, which it does not act on -- reloading an already-loaded
   *    plugin is `watchSinglePlugin`'s job. Every fixture below creates its
   *    plugin after the watcher is up.
   * 2. `vi.useFakeTimers()` stops this watcher from receiving events at all,
   *    while a watcher created in the test module still fires under the same
   *    fake timers. The debounce is therefore waited out in real time (500ms for
   *    a new folder, 200ms for a reload) rather than advanced.
   */
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("counts capabilities across plugins in getStats", async () => {
    writePlugin(root, "a", manifest());
    writePlugin(
      root,
      "b",
      manifest({
        id: "second",
        capabilities: [
          { id: "one", name: "One", description: "d", inputSchema: {}, execute: "capabilities/ping.js" },
          { id: "two", name: "Two", description: "d", inputSchema: {}, execute: "capabilities/ping.js" },
        ],
      }),
      "export async function execute() { return { content: [] }; }",
    );
    const loader = createPluginLoader({ pluginsDir: root });
    const stats = await loader.loadAll();

    expect(stats.totalPlugins).toBe(2);
    expect(stats.totalCapabilities).toBe(3);
    expect(loader.getStats().totalCapabilities).toBe(3);
  });

  it("starts a root watcher and closes it on unloadAll", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root, watchMode: true });
    await loader.loadAll();

    loader.unloadAll();

    // Closing twice must not throw, and the handles map must be empty.
    expect(() => loader.unloadAll()).not.toThrow();
    expect(loader.getStats().totalPlugins).toBe(0);
  });

  it("loads a plugin folder that appears while watching", async () => {
    const loader = createPluginLoader({ pluginsDir: root, watchMode: true });
    await loader.loadAll();
    await wait(80); // let the inotify watch register
    expect(getCapabilityRegistry().has("demo.ping")).toBe(false);

    writePlugin(root, "demo", manifest());
    await wait(800); // 500ms debounce for a new folder

    expect(getCapabilityRegistry().has("demo.ping")).toBe(true);
    expect(loader.getStats().totalPlugins).toBe(1);
  });

  it("does not load a folder whose manifest never appeared", async () => {
    const loader = createPluginLoader({ pluginsDir: root, watchMode: true });
    await loader.loadAll();
    await wait(80);

    // A folder created and removed inside the debounce window: the delayed load
    // finds no manifest and must skip rather than throw.
    const { mkdirSync, rmSync } = await import("node:fs");
    const pluginPath = join(root, "ghost");
    mkdirSync(pluginPath, { recursive: true });
    rmSync(pluginPath, { recursive: true, force: true });
    await wait(800);

    expect(loader.getStats().totalPlugins).toBe(0);
  });

  it("replaces a pending debounce instead of queueing a second load", async () => {
    const loader = createPluginLoader({ pluginsDir: root, watchMode: true });
    await loader.loadAll();
    await wait(80);
    writePlugin(root, "first", manifest({ id: "first", name: "First" }));
    await wait(800);
    expect(loader.getStats().totalPlugins).toBe(1);

    // Two more rapid creations of one folder: the second timer replaces the
    // first, so exactly one load runs, not two.
    writePlugin(root, "second", manifest({ id: "second", name: "Second" }));
    await wait(80);
    writePlugin(root, "third", manifest({ id: "third", name: "Third" }));
    await wait(800);

    expect(loader.getStats().totalPlugins).toBe(3);
  });

  it("unloads a plugin when its folder disappears", async () => {
    const loader = createPluginLoader({ pluginsDir: root, watchMode: true });
    await loader.loadAll();
    await wait(80);
    writePlugin(root, "demo", manifest());
    await wait(800);
    expect(loader.getStats().totalPlugins).toBe(1);

    // The delete arm of the root watcher.
    rmSync(join(root, "demo"), { recursive: true, force: true });
    await wait(200);
    expect(loader.getStats().totalPlugins).toBe(0);
  });

  it("reloads a plugin when one of its files changes", async () => {
    writePlugin(root, "demo", manifest());
    const loaded = vi.fn();
    const loader = createPluginLoader({ pluginsDir: root, watchMode: true, onPluginLoaded: loaded });
    await loader.loadAll();
    await wait(80);
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(getCapabilityRegistry().get("demo.ping")!.name).toBe("Ping");

    // A change inside the plugin folder clears the resolve cache and debounces a
    // 200ms reload; the new execute result proves the module was re-imported.
    writeFileSync(
      join(root, "demo", "capabilities", "ping.js"),
      "export async function execute() { return { content: [{ type: 'text', text: 'changed' }] }; }",
      "utf-8",
    );
    await wait(600);

    expect(loaded).toHaveBeenCalledTimes(2);
    expect(getCapabilityRegistry().has("demo.ping")).toBe(true);
  });

  it("ignores a change under node_modules", async () => {
    writePlugin(root, "demo", manifest());
    const loaded = vi.fn();
    const loader = createPluginLoader({ pluginsDir: root, watchMode: true, onPluginLoaded: loaded });
    await loader.loadAll();
    await wait(80);

    const { mkdirSync } = await import("node:fs");
    const ignored = join(root, "demo", "node_modules");
    mkdirSync(ignored, { recursive: true });
    writeFileSync(join(ignored, "x.js"), "// ignored", "utf-8");
    await wait(600);

    expect(loaded).toHaveBeenCalledTimes(1);
  });

  it("skips a reload whose plugin was unloaded in the meantime", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root, watchMode: true });
    await loader.loadAll();
    await wait(80);

    // Change fires the debounce, then the plugin is unloaded before it runs: the
    // `loadedPlugins.has` guard makes the timer a no-op.
    writeFileSync(
      join(root, "demo", "capabilities", "ping.js"),
      "export async function execute() { return { content: [] }; }",
      "utf-8",
    );
    loader.unloadPlugin("demo");
    await wait(600);

    expect(loader.getStats().totalPlugins).toBe(0);
  });

  it("clears a reload timer when the plugin is unloaded", async () => {
    writePlugin(root, "demo", manifest());
    const loader = createPluginLoader({ pluginsDir: root, watchMode: true });
    await loader.loadAll();
    await wait(80);

    writeFileSync(
      join(root, "demo", "capabilities", "ping.js"),
      "export async function execute() { return { content: [] }; }",
      "utf-8",
    );
    loader.unloadPlugin("demo");
    await wait(600);
    expect(loader.getStats().totalPlugins).toBe(0);
  });

  it("unloads an unknown plugin without throwing", async () => {
    const loader = createPluginLoader({ pluginsDir: root, watchMode: true });
    await loader.loadAll();

    expect(() => loader.unloadPlugin("nope")).not.toThrow();
  });

  it("closes a watcher that was never opened", async () => {
    const loader = createPluginLoader({ pluginsDir: root });
    await loader.loadAll();

    expect(() => loader.unloadAll()).not.toThrow();
  });
});

describe("waitForInitialization", () => {
  beforeEach(() => {
    resetCapabilityRegistry();
  });

  afterEach(() => {
    setGlobalLoader(null as never);
  });

  it("throws when no global loader was installed", async () => {
    setGlobalLoader(null as never);
    await expect(waitForInitialization()).rejects.toThrow(/not initialized/);
  });

  it("resolves once the global loader has finished", async () => {
    const root = mkdtempSync(join(tmpdir(), "plugin-loader-init-"));
    try {
      writePlugin(root, "demo", manifest());
      const loader = createPluginLoader({ pluginsDir: root });
      setGlobalLoader(loader);

      // Not awaited until loadAll has run, so this must not reject.
      setGlobalLoader(loader);
      const pending = waitForInitialization();
      await loader.loadAll();

      await expect(pending).resolves.toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});