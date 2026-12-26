#!/usr/bin/env node
// eslint-disable max-lines
/**
 * Plugin Loader
 */

import { access, readFile, readdir } from "fs/promises";
import { watch } from "fs";
import { join, dirname, resolve } from "path";
import { pathToFileURL, fileURLToPath } from "url";
import {
  type PluginManifest,
  type PluginLoaderOptions,
  type LoadedPlugin,
  type Capability,
  type PluginLoaderStats,
  type CapabilityManifest,
  type CapabilityRegistry,
  // CapabilityExecute removed - unused
  MANIFEST_FILENAME,
} from "./types.js";
import type { ExtensionContext, AgentToolResult } from "@earendil-works/pi-coding-agent";
import { getCapabilityRegistry } from "./registry.js";
import { generateCapabilityGuidelines, extractMinimalParams } from "./guideline-generator.js";
import { resolveRuntimeModulePath } from "../runtime-module.js";
import { createLogger } from '../utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const BACKOFF_BASE_MS = 200;
const MAX_LOAD_RETRIES = 5;
const NEW_PLUGIN_DEBOUNCE_MS = 500;
const RELOAD_DEBOUNCE_MS = 200;

/** Everything one capability is built from, in one bundle. */
interface CapabilityParts {
  pluginId: string;
  capMan: CapabilityManifest;
  pluginMan: PluginManifest;
  executeFn: (params: Record<string, unknown>, ctx: ExtensionContext) => Promise<AgentToolResult<unknown>>;
  renderResultFn: Capability["renderResult"] | undefined;
  capabilityId: string;
  finalGuidelines: string[];
  promptSnippet: string;
}

export class PluginLoader {
  private options: Required<PluginLoaderOptions>;
  /**
   * The registry is resolved per call rather than captured in the constructor:
   * `resetCapabilityRegistry()` (a test seam, and a host embedding more than one
   * agent) swaps the singleton, and a loader that captured the old one would
   * register into a registry nobody reads.
   */
  private get registry(): CapabilityRegistry {
    return getCapabilityRegistry();
  }
  private loadedPlugins: Map<string, LoadedPlugin> = new Map();
  private resolveCache: Map<string, { module: unknown; timestamp: number }> = new Map();
  private watchHandles: Map<string, { close: () => void }> = new Map();
  private reloadTimers: Map<string, NodeJS.Timeout> = new Map();
  private newPluginTimers: Map<string, NodeJS.Timeout> = new Map();
  private rootWatcher: { close: () => void } | null = null;
  private loadPromise: Promise<PluginLoaderStats> | null = null;
  private isLoaded = false;

  constructor(options: PluginLoaderOptions = {}) {
    this.options = {
      pluginsDir: options.pluginsDir ?? join(__dirname, "..", "..", "plugins"),
      watchMode: options.watchMode ?? false,
      onPluginLoaded: options.onPluginLoaded ?? (() => {}),
      onPluginUnloaded: options.onPluginUnloaded ?? (() => {})
    };
  }

  async loadAll(): Promise<PluginLoaderStats> {
    if (this.isLoaded) {
      return this.getStats();
    }
    if (this.loadPromise) {
      return await this.loadPromise;
    }
    return await this.startLoad();
  }

  /** Run the one-shot load, dropping the cached promise so a failure may retry. */
  private startLoad(): Promise<PluginLoaderStats> {
    this.loadPromise = (async () => {
      try {
        const stats = await this.performLoadAll();
        this.isLoaded = true;
        return stats;
      } catch (error) {
        this.loadPromise = null; // Allow retry
        throw error;
      }
    })();
    return this.loadPromise;
  }

  private async pluginsDirExists(pluginsDir: string): Promise<boolean> {
    return await access(pluginsDir).then(() => true).catch(() => false);
  }

  private async performLoadAll(): Promise<PluginLoaderStats> {
    const errors: Array<{ pluginId: string; error: string }> = [];
    const pluginsDir = resolve(this.options.pluginsDir);

    if (!(await this.pluginsDirExists(pluginsDir))) {
      return this.makeEmptyStats();
    }

    const pluginFolders = await this.getPluginFolders(pluginsDir);
    await this.loadPlugins(pluginFolders, errors);

    if (this.options.watchMode) this.startWatchMode(pluginsDir);

    return this.assembleStats(errors);
  }

  private makeEmptyStats(): PluginLoaderStats {
    return { totalPlugins: 0, totalCapabilities: 0, loadTimeMs: 0, errors: [] };
  }

  private async getPluginFolders(pluginsDir: string): Promise<string[]> {
    const entries = await readdir(pluginsDir, { withFileTypes: true });
    return entries.filter(d => d.isDirectory()).map(d => d.name);
  }

  private async loadPlugins(folders: string[], errors: Array<{ pluginId: string; error: string }>): Promise<void> {
    for (const folder of folders) {
      try {
        await this.loadPlugin(folder);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push({ pluginId: folder, error: message });
      }
    }
  }

  private assembleStats(errors: Array<{ pluginId: string; error: string }>): PluginLoaderStats {
    const totalCapabilities = Array.from(this.loadedPlugins.values()).reduce((s, p) => s + p.capabilities.length, 0);
    return {
      totalPlugins: this.loadedPlugins.size,
      totalCapabilities,
      loadTimeMs: 0,
      errors
    };
  }

  /**
   * Wait for the initial plugin load to complete.
   * Returns a promise that resolves with stats when loading finishes.
   * If already loaded, returns a resolved promise with current stats.
   */
  waitForLoad(): Promise<PluginLoaderStats> {
    if (this.isLoaded) {
      return Promise.resolve(this.getStats());
    }
    if (this.loadPromise) {
      return this.loadPromise;
    }
    return this.loadAll();
  }

  async loadPlugin(pluginFolder: string): Promise<LoadedPlugin> {
    const pluginPath = join(this.options.pluginsDir, pluginFolder);
    const manifestPath = join(pluginPath, MANIFEST_FILENAME);

    if (!(await access(manifestPath).then(() => true).catch(() => false))) throw new Error(`Missing ${MANIFEST_FILENAME}`);

    const manifestContent = await readFile(manifestPath, "utf-8");
    const manifest: PluginManifest = JSON.parse(manifestContent) as PluginManifest;
    this.validateManifest(manifest, pluginFolder);

    if (this.loadedPlugins.has(manifest.id)) {
      this.unloadPlugin(manifest.id);
    }

    const capabilities = await this.loadCapabilities(pluginFolder, pluginPath, manifest);
    return this.finalizePlugin(pluginFolder, pluginPath, manifest, capabilities);
  }

  private async loadCapabilities(
    pluginFolder: string,
    pluginPath: string,
    manifest: PluginManifest
  ): Promise<Capability[]> {
    log.error("DEBUG loadCapabilities pluginPath: %s, caps: %o", pluginPath, manifest.capabilities);
    const capabilities: Capability[] = [];
    for (const capMan of manifest.capabilities) {
      log.error("DEBUG loadCapabilities loop capMan.execute: %o, join: %s", capMan.execute, join(pluginPath, capMan.execute));
      try {
        const capability = await this.createCapability(pluginFolder, pluginPath, capMan, manifest);
        capabilities.push(capability);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`Capability '${capMan.id}' failed: ${message}`);
      }
    }
    return capabilities;
  }

  /** The reload/unload pair one loaded plugin exposes. */
private pluginLifecycle(pluginFolder: string, manifest: PluginManifest): Pick<LoadedPlugin, 'reload' | 'unload'> {
    return {
      reload: async () => {
        this.unloadPlugin(manifest.id);
        return await this.loadPlugin(pluginFolder);
      },
      unload: () => this.unloadPlugin(manifest.id)
    };
  }

  /** Register every capability the plugin contributes. */
  private registerCapabilities(capabilities: Capability[]): void {
    for (const cap of capabilities) {
      this.registry.register(cap);
    }
  }

  private registerAndNotify(manifest: PluginManifest, capabilities: Capability[]): void {
    this.registerCapabilities(capabilities);
    this.options.onPluginLoaded(manifest);
  }

  private maybeWatchPlugin(pluginPath: string, pluginId: string): void {
    if (this.options.watchMode) {
      this.watchSinglePlugin(pluginPath, pluginId);
    }
  }

  private finalizePlugin(
    pluginFolder: string,
    pluginPath: string,
    manifest: PluginManifest,
    capabilities: Capability[]
  ): LoadedPlugin {
    const loaded: LoadedPlugin = {
      manifest,
      capabilities,
      ...this.pluginLifecycle(pluginFolder, manifest),
    };
    this.loadedPlugins.set(manifest.id, loaded);
    this.registerAndNotify(manifest, capabilities);
    this.maybeWatchPlugin(pluginPath, manifest.id);
    return loaded;
  }

  /** The execute/render implementations one capability's paths resolve to. */
  private async loadCapabilityModules(
    pluginPath: string,
    capMan: CapabilityManifest,
  ): Promise<{
    executeFn: (params: Record<string, unknown>, ctx: ExtensionContext) => Promise<AgentToolResult<unknown>>;
    renderResultFn: Capability["renderResult"] | undefined;
  }> {
    const { executePath, rendererPath } = await resolveCapabilityPaths(pluginPath, capMan);
    const { executeFn } = await this.loadExecuteModule(executePath);
    const renderResultFn = rendererPath ? await this.loadRendererModule(rendererPath) : undefined;
    return { executeFn, renderResultFn };
  }

  private async createCapability(
    pluginId: string,
    pluginPath: string,
    capMan: CapabilityManifest,
    pluginMan: PluginManifest
  ): Promise<Capability> {
    const capabilityId = `${pluginMan.id}.${capMan.id}`;
    const { executeFn, renderResultFn } = await this.loadCapabilityModules(pluginPath, capMan);
    const { finalGuidelines, promptSnippet } = buildCapabilityMetadata(capabilityId, capMan);
    return this.buildCapability({
      pluginId, capMan, pluginMan, executeFn, renderResultFn, capabilityId, finalGuidelines, promptSnippet,
    });
  }

  private async loadExecuteModule(executePath: string): Promise<{executeFn: (params: Record<string, unknown>, ctx: ExtensionContext) => Promise<AgentToolResult<unknown>>}> {
    const executeModule = await this.dynamicImport(executePath);
    const rawExecuteFn = (executeModule as Record<string, unknown>)["execute"] ?? (executeModule as Record<string, unknown>)["default"];
    if (typeof rawExecuteFn !== "function") throw new Error("Missing execute function");
    const executeFn = rawExecuteFn as (params: Record<string, unknown>, ctx: ExtensionContext) => Promise<AgentToolResult<unknown>>;
    return { executeFn };
  }

  private async loadRendererModule(rendererPath: string): Promise<Capability["renderResult"] | undefined> {
    if (!(await access(rendererPath).then(() => true).catch(() => false))) return undefined;
    try {
      const rendererModule = await this.dynamicImport(rendererPath);
      return ((rendererModule as Record<string, unknown>)["renderResult"] ?? (rendererModule as Record<string, unknown>)["default"]) as Capability["renderResult"] | undefined;
    } catch {
      return undefined;
    }
  }

  private buildCapability(parts: CapabilityParts): Capability {
    const base = buildCapabilityBase(parts);
    base.execute = this.createExecuteHandler(parts.capabilityId, parts.executeFn);
    return parts.renderResultFn ? { ...base, renderResult: parts.renderResultFn } : base;
  }

  /**
   * Tag a capability's own details with its id, without disturbing an array
   * (array details are a list the caller built, not a bag to extend).
   */
  private tagCapabilityDetails(result: AgentToolResult<unknown>, capabilityId: string): unknown {
    return result.details && typeof result.details === 'object' && !Array.isArray(result.details)
      ? { ...result.details, capabilityId }
      : { capabilityId };
  }

  /** The failed-call result: the message the model reads, plus the raw cause. */
  private capabilityFailure(capabilityId: string, error: unknown): AgentToolResult<unknown> {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [{ type: "text" as const, text: `❌ ${capabilityId} error: ${message}` }],
      details: { error: message, capabilityId },
      isError: true
    };
  }

  private createExecuteHandler(
    capabilityId: string,
    executeFn: (params: Record<string, unknown>, ctx: ExtensionContext) => Promise<AgentToolResult<unknown>>
  ): Capability["execute"] {
    return async (
      _toolCallId: string,
      params: Record<string, unknown>,
      _signal: AbortSignal | null | undefined,
      _onUpdate: ((data: unknown) => void) | null | undefined,
      ctx: ExtensionContext
    ): Promise<AgentToolResult<unknown>> => {
      try {
        const result = await executeFn(params, ctx);
        return { ...result, details: this.tagCapabilityDetails(result, capabilityId) };
      } catch (error: unknown) {
        return this.capabilityFailure(capabilityId, error);
      }
    };
  }

  private async dynamicImport(filePath: string): Promise<unknown> {
    // Use cache-busting query param for true hot-reload (ESM cache cannot be cleared programmatically)
    const fileUrl = pathToFileURL(filePath);
    fileUrl.search = `t=${Date.now()}`;
    const module = (await import(fileUrl.toString())) as Record<string, unknown>;
    this.resolveCache.set(filePath, { module, timestamp: Date.now() });
    return module;
  }

  private startWatchMode(pluginsDir: string): void {
    // Root watcher to detect new plugin folders and deletions
    this.rootWatcher = watch(pluginsDir, { recursive: false }, (event: string, filename: string | null) => {
      this.handleRootWatchEvent(pluginsDir, event, filename).catch((err: unknown) => {
        log.error(`[PluginLoader] Failed to handle watch event for ${filename ?? 'unknown'}:`, err);
      });
    });
  }

  /** Handle one root-directory watch event: load new plugin folders, unload deleted ones. */
  private async handleRootWatchEvent(pluginsDir: string, event: string, filename: string | null): Promise<void> {
    if (!filename) return;
    if (event !== 'rename') return;

    const pluginPath = join(pluginsDir, filename);
    const pluginExists = await access(pluginPath).then(() => true).catch(() => false);
    if (pluginExists) {
      // New plugin folder created - schedule load with debounce to wait for manifest
      this.scheduleNewPluginLoad(filename);
    } else {
      // Plugin folder was deleted
      this.unloadPlugin(filename);
    }
  }

  /**
   * Load a newly-discovered plugin, waiting for its manifest with exponential
   * backoff: an editor that saves by write-to-temp-then-rename makes the folder
   * visible before the manifest lands, and a single check would report a plugin
   * that is in fact on its way.
   */
  private async tryLoadNewPlugin(pluginFolder: string, manifestPath: string, retries: number): Promise<void> {
    const maxRetries = MAX_LOAD_RETRIES;
    if (await access(manifestPath).then(() => true).catch(() => false)) {
      await this.loadPlugin(pluginFolder).catch(err => {
        log.error(`[PluginLoader] Delayed load failed for ${pluginFolder}:`, err);
      });
      return;
    }
    if (retries < maxRetries) {
      setTimeout(() => {
        this.tryLoadNewPlugin(pluginFolder, manifestPath, retries + 1).catch((err: unknown) => {
          log.error(`[PluginLoader] Delayed load failed for ${pluginFolder}:`, err);
        });
      }, BACKOFF_BASE_MS * Math.pow(2, retries + 1));
      return;
    }
    log.warn(`[PluginLoader] Manifest not found for ${pluginFolder} after ${maxRetries} retries, skipping`);
  }

  private loadNewPluginWithRetry(pluginFolder: string, manifestPath: string): void {
    this.tryLoadNewPlugin(pluginFolder, manifestPath, 0).catch((err: unknown) => {
      log.error(`[PluginLoader] Initial load failed for ${pluginFolder}:`, err);
    });
  }

  private scheduleNewPluginLoad(pluginFolder: string): void {
    // Clear any pending load for this plugin
    const existing = this.newPluginTimers.get(pluginFolder);
    if (existing) {
      clearTimeout(existing);
    }

    const timer = setTimeout(() => {
      this.newPluginTimers.delete(pluginFolder);
      const manifestPath = join(join(this.options.pluginsDir, pluginFolder), MANIFEST_FILENAME);
      this.loadNewPluginWithRetry(pluginFolder, manifestPath);
    }, NEW_PLUGIN_DEBOUNCE_MS); // ${NEW_PLUGIN_DEBOUNCE_MS}ms debounce allows file system operations to complete

    this.newPluginTimers.set(pluginFolder, timer);
  }

  private watchSinglePlugin(pluginPath: string, pluginId: string): void {
    const watcher = watch(pluginPath, { recursive: true }, (_event: string, filename: string | null) => {
      if (!filename) return;
      if (filename.includes('node_modules') || filename.includes('.git')) return;

      // Clear module cache for this plugin before reload to ensure fresh imports
      this.resolveCache.clear();
      // Debounce reload to avoid flooding on rapid changes
      this.scheduleReload(pluginId);
    });

    this.watchHandles.set(pluginId, { close: () => watcher.close() });
  }

  private validateManifest(manifest: PluginManifest, _pluginFolder: string): void {
    this.validateRequiredFields(manifest);
    this.validatePluginIdFormat(manifest.id);
    this.validateCapabilities(manifest.capabilities);
  }

  private validateRequiredFields(manifest: PluginManifest): void {
    if (!manifest.id) throw new Error("Missing 'id'");
    if (!manifest.name) throw new Error("Missing 'name'");
    if (!manifest.description) throw new Error("Missing 'description'");
    if (!manifest.version) throw new Error("Missing 'version'");
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- capabilities nullish guard intentional
    if (!manifest.capabilities) throw new Error("Missing 'capabilities'");
  }

  private validatePluginIdFormat(pluginId: string): void {
    if (!/^[a-z][a-z0-9_-]*$/.test(pluginId)) {
      throw new Error(`Invalid plugin ID: ${pluginId}`);
    }
  }

  private validateCapabilities(capabilities: unknown): void {
    if (!Array.isArray(capabilities) || capabilities.length === 0) {
      throw new Error("At least one capability required");
    }
    for (const cap of capabilities as Record<string, unknown>[]) {
      this.validateCapability(cap);
    }
  }

  private validateCapability(cap: Record<string, unknown>): void {
    if (!cap["id"] || !cap["execute"]) throw new Error("Capability missing id/execute");
    const capId = typeof cap["id"] === "string" ? cap["id"] : JSON.stringify(cap["id"]);
    if (!/^[a-z][a-z0-9_-]*$/.test(capId)) {
      throw new Error(`Invalid capability ID: ${capId}`);
    }
  }

  private clearAllTimers(): void {
    for (const timer of this.reloadTimers.values()) clearTimeout(timer);
    this.reloadTimers.clear();
    for (const timer of this.newPluginTimers.values()) clearTimeout(timer);
    this.newPluginTimers.clear();
  }

  private unloadAllPlugins(): void {
    const pluginIds = Array.from(this.loadedPlugins.keys());
    for (const pluginId of pluginIds) {
      this.unloadPlugin(pluginId);
    }
  }

  private closeAllWatchers(): void {
    this.resolveCache.clear();
    for (const handle of this.watchHandles.values()) handle.close();
    this.watchHandles.clear();
    this.rootWatcher?.close();
  }

  unloadAll(): void {
    this.clearAllTimers();
    this.unloadAllPlugins();
    this.closeAllWatchers();
  }

  getStats(): PluginLoaderStats {
    const totalCapabilities = Array.from(this.loadedPlugins.values()).reduce((sum, p) => sum + p.capabilities.length, 0);
    return { totalPlugins: this.loadedPlugins.size, totalCapabilities, loadTimeMs: 0, errors: [] };
  }

  getLoadedPlugins(): LoadedPlugin[] {
    return Array.from(this.loadedPlugins.values());
  }

  private scheduleReload(pluginId: string): void {
    // Clear any pending reload
    const existing = this.reloadTimers.get(pluginId);
    if (existing) {
      clearTimeout(existing);
    }

    const timer = setTimeout(() => {
      this.reloadTimers.delete(pluginId);
      if (this.loadedPlugins.has(pluginId)) {
        this.loadPlugin(pluginId).catch(err => log.error(`[PluginLoader] Reload failed for ${pluginId}:`, err));
      }
    }, RELOAD_DEBOUNCE_MS); // ${RELOAD_DEBOUNCE_MS}ms debounce

    this.reloadTimers.set(pluginId, timer);
  }

  private clearReloadTimer(pluginId: string): void {
    const timer = this.reloadTimers.get(pluginId);
    if (timer) {
      clearTimeout(timer);
      this.reloadTimers.delete(pluginId);
    }
  }

  private closeWatcher(pluginId: string): void {
    const handle = this.watchHandles.get(pluginId);
    if (handle) {
      handle.close();
      this.watchHandles.delete(pluginId);
    }
  }

  private unloadPlugin(pluginId: string): void {
    this.clearReloadTimer(pluginId);
    this.closeWatcher(pluginId);
    const plugin = this.loadedPlugins.get(pluginId);
    if (!plugin) return;
    for (const cap of plugin.capabilities) {
      this.registry.unregister(cap.id);
    }
    this.loadedPlugins.delete(pluginId);
    this.options.onPluginUnloaded(pluginId);
  }
}

export function createPluginLoader(options?: PluginLoaderOptions): PluginLoader {
  return new PluginLoader(options);
}

let globalLoader: PluginLoader | null = null;
export function setGlobalLoader(loader: PluginLoader): void { globalLoader = loader; }
export function getGlobalLoader(): PluginLoader | null { return globalLoader; }

/**
 * Helper for tests: wait until the capability system has finished loading plugins.
 * Throws if the system was not initialized (extensionsAggregator not yet run).
 */
export async function waitForInitialization(): Promise<void> {
  const loader = getGlobalLoader();
  if (!loader) {
    throw new Error("Capability system not initialized. Ensure the capabilitySystemExtension has been called.");
  }
  await loader.waitForLoad();
}

/** Resolve execute/renderer module paths from manifest references. */
async function resolveCapabilityPaths(
  pluginPath: string,
  capMan: CapabilityManifest
): Promise<{ executePath: string; rendererPath: string | null }> {
  const executePath = await resolveRuntimeModulePath(join(pluginPath, capMan.execute));
  const rendererPath = capMan.renderer ? await resolveRuntimeModulePath(join(pluginPath, capMan.renderer)) : null;
  return { executePath, rendererPath };
}

/** Build guidelines and prompt snippet for a capability. */
function buildCapabilityMetadata(
  capabilityId: string,
  capMan: CapabilityManifest
): { finalGuidelines: string[]; promptSnippet: string } {
  const finalGuidelines = generateCapabilityGuidelines(
    capabilityId,
    capMan.inputSchema,
    capMan.outputSchema,
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- promptGuidelines nullish fallback intentional
    capMan.promptGuidelines ?? []
  );
  const minimalParams = extractMinimalParams(capMan.inputSchema);
  const promptSnippet = JSON.stringify({
    capability: capabilityId,
    params: minimalParams
  }, null, 2);
  return { finalGuidelines, promptSnippet };
}

/** Xây dựng object capability cơ bản (không có renderResult, chưa gán execute). */
/** The static half of a capability: everything except execute/renderResult. */
function buildCapabilityBase(parts: CapabilityParts): Capability {
  const base: Capability = {
    id: parts.capabilityId,
    name: parts.capMan.name,
    description: parts.capMan.description,
    pluginId: parts.pluginId,
    promptSnippet: parts.promptSnippet,
    promptGuidelines: parts.finalGuidelines,
    parameters: parts.capMan.inputSchema,
    execute: undefined as unknown as Capability["execute"],
    tags: parts.pluginMan.tags,
    dependencies: parts.capMan.dependencies
  };
  if (parts.capMan.outputSchema !== undefined) {
    base.outputSchema = parts.capMan.outputSchema;
  }
  if (parts.capMan.permissions !== undefined) {
    base.permissions = parts.capMan.permissions;
  }
  return base;
}

export default PluginLoader;


const log = createLogger('plugin-loader');
