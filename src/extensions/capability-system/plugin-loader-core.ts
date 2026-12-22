#!/usr/bin/env node
/**
 * Plugin Loader — Core
 *
 * Core PluginLoader class: plugin discovery, loading, unloading, stats.
 * Extracted from plugin-loader.ts (Cycle: God Object burn-down).
 */

import { access, readFile, readdir } from "fs/promises";
import { join, dirname, resolve } from "path";
import { fileURLToPath } from "url";
import {
  type PluginManifest,
  type PluginLoaderOptions,
  type LoadedPlugin,
  type Capability,
  type PluginLoaderStats,
  type CapabilityManifest,
  type CapabilityRegistry,
  MANIFEST_FILENAME,
} from "./types.js";
import type { ExtensionContext, AgentToolResult } from "@earendil-works/pi-coding-agent";
import { getCapabilityRegistry } from "./registry.js";
import { validateManifest } from "./plugin-loader-validation.js";
import { resolveCapabilityPaths, buildCapabilityMetadata, buildCapabilityBase } from "./plugin-loader-capabilities.js";
import { makeEmptyStats, assembleStats, tagCapabilityDetails, capabilityFailure } from "./plugin-loader-helpers.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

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
  private get registry(): CapabilityRegistry { return getCapabilityRegistry(); }
  private loadedPlugins: Map<string, LoadedPlugin> = new Map();
  private resolveCache: Map<string, { module: unknown; timestamp: number }> = new Map();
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
    if (this.isLoaded) return this.getStats();
    if (this.loadPromise) return await this.loadPromise;
    return await this.startLoad();
  }

  private startLoad(): Promise<PluginLoaderStats> {
    this.loadPromise = (async () => {
      try {
        const stats = await this.performLoadAll();
        this.isLoaded = true;
        return stats;
      } catch (error) {
        this.loadPromise = null;
        throw error;
      }
    })();
    return this.loadPromise;
  }

  private async performLoadAll(): Promise<PluginLoaderStats> {
    const errors: Array<{ pluginId: string; error: string }> = [];
    const pluginsDir = resolve(this.options.pluginsDir);
    if (!(await access(pluginsDir).then(() => true).catch(() => false))) return makeEmptyStats();
    const entries = await readdir(pluginsDir, { withFileTypes: true });
    const pluginFolders = entries.filter(d => d.isDirectory()).map(d => d.name);
    await this.loadPlugins(pluginFolders, errors);
    return assembleStats(this.loadedPlugins.size, 0, errors);
  }

  private async loadPlugins(folders: string[], errors: Array<{ pluginId: string; error: string }>): Promise<void> {
    for (const folder of folders) {
      try { await this.loadPlugin(folder); }
      catch (err: unknown) { errors.push({ pluginId: folder, error: err instanceof Error ? err.message : String(err) }); }
    }
  }

  waitForLoad(): Promise<PluginLoaderStats> {
    if (this.isLoaded) return Promise.resolve(this.getStats());
    if (this.loadPromise) return this.loadPromise;
    return this.loadAll();
  }

  async loadPlugin(pluginFolder: string): Promise<LoadedPlugin> {
    const pluginPath = join(this.options.pluginsDir, pluginFolder);
    const manifestPath = join(pluginPath, MANIFEST_FILENAME);
    if (!(await access(manifestPath).then(() => true).catch(() => false))) throw new Error(`Missing ${MANIFEST_FILENAME}`);
    const manifestContent = await readFile(manifestPath, "utf-8");
    const manifest: PluginManifest = JSON.parse(manifestContent) as PluginManifest;
    validateManifest(manifest);
    if (this.loadedPlugins.has(manifest.id)) this.unloadPlugin(manifest.id);
    const capabilities = await this.loadCapabilities(pluginFolder, pluginPath, manifest);
    return this.finalizePlugin(pluginFolder, pluginPath, manifest, capabilities);
  }

  private async loadCapabilities(pluginFolder: string, pluginPath: string, manifest: PluginManifest): Promise<Capability[]> {
    const capabilities: Capability[] = [];
    for (const capMan of manifest.capabilities) {
      try { capabilities.push(await this.createCapability(pluginFolder, pluginPath, capMan, manifest)); }
      catch (err: unknown) { throw new Error(`Capability '${capMan.id}' failed: ${err instanceof Error ? err.message : String(err)}`); }
    }
    return capabilities;
  }

  private registerCapabilities(capabilities: Capability[]): void {
    for (const cap of capabilities) this.registry.register(cap);
  }

  private finalizePlugin(pluginFolder: string, _pluginPath: string, manifest: PluginManifest, capabilities: Capability[]): LoadedPlugin {
    const loaded: LoadedPlugin = { manifest, capabilities,
      reload: async () => { this.unloadPlugin(manifest.id); return await this.loadPlugin(pluginFolder); },
      unload: () => this.unloadPlugin(manifest.id)
    };
    this.loadedPlugins.set(manifest.id, loaded);
    this.registerCapabilities(capabilities);
    this.options.onPluginLoaded(manifest);
    return loaded;
  }

  private async loadCapabilityModules(pluginPath: string, capMan: CapabilityManifest): Promise<{ executeFn: (params: Record<string, unknown>, ctx: ExtensionContext) => Promise<AgentToolResult<unknown>>; renderResultFn: Capability["renderResult"] | undefined }> {
    const { executePath, rendererPath } = await resolveCapabilityPaths(pluginPath, capMan);
    const { executeFn } = await this.loadExecuteModule(executePath);
    const renderResultFn = rendererPath ? await this.loadRendererModule(rendererPath) : undefined;
    return { executeFn, renderResultFn };
  }

  private async createCapability(pluginId: string, pluginPath: string, capMan: CapabilityManifest, pluginMan: PluginManifest): Promise<Capability> {
    const capabilityId = `${pluginMan.id}.${capMan.id}`;
    const { executeFn, renderResultFn } = await this.loadCapabilityModules(pluginPath, capMan);
    const { finalGuidelines, promptSnippet } = buildCapabilityMetadata(capabilityId, capMan);
    return this.buildCapability({ pluginId, capMan, pluginMan, executeFn, renderResultFn, capabilityId, finalGuidelines, promptSnippet });
  }

  private async loadExecuteModule(executePath: string): Promise<{ executeFn: (params: Record<string, unknown>, ctx: ExtensionContext) => Promise<AgentToolResult<unknown>> }> {
    const executeModule = await this.dynamicImport(executePath);
    const rawExecuteFn = (executeModule as Record<string, unknown>)["execute"] ?? (executeModule as Record<string, unknown>)["default"];
    if (typeof rawExecuteFn !== "function") throw new Error("Missing execute function");
    return { executeFn: rawExecuteFn as (params: Record<string, unknown>, ctx: ExtensionContext) => Promise<AgentToolResult<unknown>> };
  }

  private async loadRendererModule(rendererPath: string): Promise<Capability["renderResult"] | undefined> {
    try {
      const rendererModule = await this.dynamicImport(rendererPath) as { renderResult?: Capability["renderResult"]; default?: Capability["renderResult"] };
      return rendererModule.renderResult ?? rendererModule.default;
    } catch { return undefined; }
  }

  private buildCapability(parts: CapabilityParts): Capability {
    const base = buildCapabilityBase(parts) as Capability;
    base.execute = this.createExecuteHandler(parts.capabilityId, parts.executeFn);
    return parts.renderResultFn ? { ...base, renderResult: parts.renderResultFn } : base;
  }

  private capabilityFailure(capabilityId: string, error: unknown): AgentToolResult<unknown> {
    return capabilityFailure(capabilityId, error);
  }

  private createExecuteHandler(capabilityId: string, executeFn: (params: Record<string, unknown>, ctx: ExtensionContext) => Promise<AgentToolResult<unknown>>): Capability["execute"] {
    return async (_toolCallId: string, params: Record<string, unknown>, _signal: AbortSignal | null | undefined, _onUpdate: ((data: unknown) => void) | null | undefined, ctx: ExtensionContext): Promise<AgentToolResult<unknown>> => {
      try {
        const result = await executeFn(params, ctx);
        return { ...result, details: tagCapabilityDetails(result, capabilityId) };
      } catch (error: unknown) { return this.capabilityFailure(capabilityId, error); }
    };
  }

  private async dynamicImport(filePath: string): Promise<unknown> {
    const fileUrl = `file://${filePath}?t=${Date.now()}`;
    const module = (await import(fileUrl)) as Record<string, unknown>;
    this.resolveCache.set(filePath, { module, timestamp: Date.now() });
    return module;
  }

  private unloadAllPlugins(): void {
    for (const pluginId of Array.from(this.loadedPlugins.keys())) this.unloadPlugin(pluginId);
  }

  unloadAll(): void { this.unloadAllPlugins(); }

  getStats(): PluginLoaderStats {
    const totalCapabilities = Array.from(this.loadedPlugins.values()).reduce((sum, p) => sum + p.capabilities.length, 0);
    return { totalPlugins: this.loadedPlugins.size, totalCapabilities, loadTimeMs: 0, errors: [] };
  }

  getLoadedPlugins(): LoadedPlugin[] { return Array.from(this.loadedPlugins.values()); }

  private unloadPlugin(pluginId: string): void {
    const plugin = this.loadedPlugins.get(pluginId);
    if (!plugin) return;
    for (const cap of plugin.capabilities) this.registry.unregister(cap.id);
    this.loadedPlugins.delete(pluginId);
    this.options.onPluginUnloaded(pluginId);
  }
}

export function createPluginLoader(options?: PluginLoaderOptions): PluginLoader {
  return new PluginLoader(options);
}
