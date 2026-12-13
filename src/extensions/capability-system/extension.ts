#!/usr/bin/env node
/**
 * Capability System Extension
 */

import { logger as log } from "../utils/logger.js";
import { existsSync, readdirSync } from "node:fs";
import { join, dirname } from "path";
import type { Component } from "@earendil-works/pi-tui";
import { Container, Text, truncateToWidth } from "@earendil-works/pi-tui";
import { fileURLToPath } from "url";
import { PluginLoader, getGlobalLoader, setGlobalLoader, createPluginLoader } from "./plugin-loader.js";
import { getCapabilityRegistry } from "./registry.js";
import type { Capability } from "./types.js";
import type { CapabilityContext } from "./types.js";
import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { createCapabilityDiscoveryCapability } from "./prompt-integration.js";
import { withSpan } from "../utils/tracing.js";

// Simple truncateToVisualLines implementation (matches pi-tui internal)
function truncateToVisualLines(text: string, maxLines: number, width: number): { visualLines: string[]; skippedCount: number } {
  const lines: string[] = [];
  let skipped = 0;
  for (const line of text.split('\n')) {
    if (lines.length >= maxLines) {
      skipped++;
      continue;
    }
    let pos = 0;
    while (pos < line.length) {
      if (lines.length >= maxLines) {
        skipped++;
        break;
      }
      lines.push(line.slice(pos, pos + width));
      pos += width;
    }
  }
  return { visualLines: lines, skippedCount: skipped };
}

// Simple keyHint implementation
function keyHint(action: string, fallback: string): string {
  return fallback;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/** Register every capability-system surface the host exposes. */
function registerSurfaces(api: any, registry: any, loader: PluginLoader): void {
  // Load plugins fire-and-forget
  loadPluginsAsync(loader);

  // Register discovery capability
  registerDiscoveryCapability(registry);

  // Register capability router tool
  api.registerTool(createCapabilityRouterTool(api));

  // Register plugins command in dev mode
  if (isDevMode()) {
    registerPluginsCommand(api);
  }
}

/**
 * Extension factory.
 */
export default async function capabilitySystemExtension(api: any): Promise<any> {
  log.info("Initializing...");

  const registry = getCapabilityRegistry();

  // Initialize plugin loader
  const loader = initializePluginLoader(api);

  registerSurfaces(api, registry, loader);

  // Return empty object to satisfy extension discovery
  return {};
}

/** Initializes the plugin loader (with custom or default). */
function initializePluginLoader(api: any): PluginLoader {
  const customLoader = api?.pluginLoader as PluginLoader | undefined;
  const loader = customLoader || createPluginLoader({
    pluginsDir: getPluginsPath(),
    watchMode: isDevMode(),
    onPluginLoaded: (m) => log.info(`Loaded plugin: ${m.name}`),
    onPluginUnloaded: (id) => log.info(`Unloaded: ${id}`)
  });

  // Set global loader only if using default (production) loader
  if (!customLoader) {
    setGlobalLoader(loader);
  }
  return loader;
}

/** Loads plugins asynchronously (fire-and-forget). */
function loadPluginsAsync(loader: PluginLoader): void {
  void loader.loadAll().then((stats) => {
    log.info(`${stats.totalPlugins} plugins, ${stats.totalCapabilities} capabilities`);
    if (stats.errors.length) log.warn(stats.errors);
  }).catch((err) => {
    log.error("Plugin loading failed:", err);
  });
}

/** Registers the discovery capability if not already present. */
function registerDiscoveryCapability(registry: any): void {
  const discoveryId = 'system.capabilities';
  if (!registry.has(discoveryId)) {
    registry.register(createCapabilityDiscoveryCapability());
  } else {
    log.info('Discovery capability already registered, skipping');
  }
}

/** The plain-text inventory the /plugins command shows. */
function formatPluginInventory(stats: any, plugins: any[]): string {
  let out = `📦 Capability System\n${"=".repeat(30)}\n\nPlugins: ${stats.totalPlugins}\nCapabilities: ${stats.totalCapabilities}\n\n`;

  for (const p of plugins) {
    out += `📦 ${p.manifest.name} (${p.manifest.id})\n`;
    for (const c of p.capabilities) {
      out += `  • ${c.name} (${c.id})\n`;
    }
    out += "\n";
  }
  return out;
}

/** Show a scrollable text page that closes on escape or ctrl+c. */
function showTextPage(ctx: any, text: string): void {
  ctx.ui.custom((tui: any, theme: any, kb: any, done: any) => {
    const comp = new Text(text);
    // @ts-ignore
    comp.handleInput = (data: string) => {
      if (data === 'escape' || data === 'ctrl+c') done(undefined);
    };
    return comp as Component;
  });
}

/** Registers the plugins command in dev mode. */
function registerPluginsCommand(api: any): void {
  if (typeof api.registerCommand !== 'function') return;

  api.registerCommand('plugins', {
    description: 'List loaded plugins (debug)',
    handler: async (args: string, ctx: any) => {
      const loader = getGlobalLoader();
      if (!loader) { ctx.ui?.notify?.("Not initialized", "error"); return; }
      showTextPage(ctx, formatPluginInventory(loader.getStats(), loader.getLoadedPlugins()));
    }
  });
}

// ============================================================================
// Router Tool - Extracted Components (reduces function size from 320 to ~80 lines)
// ============================================================================

interface RouterRendererState {
  startedAt?: number;
  endedAt?: number;
  interval?: NodeJS.Timeout;
}

const CAPABILITY_PREVIEW_LINES = 5;

/** Formats milliseconds as human-readable duration string. */
export function formatDuration(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/** Renders capability execution results with preview/expanded modes. */
export class CapabilityResultRenderComponent extends Container {
  state: {
    cachedWidth?: number;
    cachedLines?: string[];
    cachedSkipped?: number;
  } = {};
}

/** Extracts text output from result content. */
function extractOutput(result: any): string {
  if (!result.content) return "";
  return result.content
    .filter((c: any) => c.type === "text")
    .map((c: any) => c.text || "")
    .join("\n")
    .trim();
}

/** The truncation result cache for one width. */
interface PreviewCache {
  cachedLines?: string[];
  cachedSkipped?: number;
  cachedWidth?: number;
}

/** Truncate for this width, reusing the previous result when it still fits. */
function cachedTruncation(
  state: PreviewCache,
  styledOutput: string,
  width: number,
): { visualLines: string[]; skippedCount: number } {
  if (state.cachedLines === undefined || state.cachedWidth !== width) {
    const preview = truncateToVisualLines(styledOutput, CAPABILITY_PREVIEW_LINES, width);
    state.cachedLines = preview.visualLines;
    state.cachedSkipped = preview.skippedCount;
    state.cachedWidth = width;
  }
  return { visualLines: state.cachedLines ?? [], skippedCount: state.cachedSkipped ?? 0 };
}

/** The preview body, with the "earlier lines" hint when some were dropped. */
function previewLines(state: PreviewCache, styledOutput: string, width: number, theme: any): string[] {
  const { visualLines, skippedCount } = cachedTruncation(state, styledOutput, width);
  if (skippedCount > 0) {
    const hint =
      theme.fg("muted", `... (${skippedCount} earlier lines,`) +
      ` ${keyHint("app.tools.expand", "to expand")}${theme.fg("muted", ")")}`;
    return ["", truncateToWidth(hint, width, "..."), ...visualLines];
  }
  return ["", ...visualLines];
}

/** The lazy preview child: truncates once per width, caching the result. */
function previewChild(state: any, styledOutput: string, theme: any): any {
  return {
    render: (width: number) => previewLines(state, styledOutput, width, theme),
    invalidate: () => {
      state.cachedWidth = undefined;
      state.cachedLines = undefined;
      state.cachedSkipped = undefined;
    },
  };
}

/** Paint every line of `output` in the tool-output colour. */
function styleOutput(output: string, theme: any): string {
  return output.split("\n").map((line: string) => theme.fg("toolOutput", line)).join("\n");
}

/** Renders the output content (expanded or preview mode). */
function renderOutput(
  component: CapabilityResultRenderComponent,
  output: string,
  options: any,
  theme: any,
): void {
  if (!output) return;
  const styledOutput = styleOutput(output, theme);

  if (options.expanded) {
    component.addChild(new Text(`\n${styledOutput}`, 0, 0));
    return;
  }

  component.addChild(previewChild(component.state, styledOutput, theme));
}

/** Renders the loading spinner for in-progress operations. */
function renderSpinner(component: CapabilityResultRenderComponent, theme: any): void {
  const spinnerFrames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  const frame = spinnerFrames[Math.floor(Date.now() / 100) % spinnerFrames.length];
  component.addChild(new Text(`\n${theme.fg("accent", `${frame} Running...`)}`, 0, 0));
}

/** Renders retry hint for failed operations. */
function renderErrorHint(component: CapabilityResultRenderComponent, result: any, theme: any): void {
  if (result?.isError) {
    component.addChild(new Text(`\n${theme.fg("warning", "Retry: re-run the capability or check parameters")}`, 0, 0));
  }
}

/** Renders timing information. */
function renderTiming(
  component: CapabilityResultRenderComponent,
  options: any,
  theme: any,
  startedAt: number | undefined,
  endedAt: number | undefined,
): void {
  if (startedAt === undefined) return;
  const label = options.isPartial ? "Elapsed" : "Took";
  const endTime = endedAt ?? Date.now();
  component.addChild(new Text(`\n${theme.fg("muted", `${label} ${formatDuration(endTime - startedAt)}`)}`, 0, 0));
}

/** Rebuilds the render component based on result and options. */
export function rebuildCapabilityRenderComponent(
  component: CapabilityResultRenderComponent,
  result: any,
  options: any,
  theme: any,
  startedAt: number | undefined,
  endedAt: number | undefined,
): void {
  component.clear();

  const output = extractOutput(result);
  renderOutput(component, output, options, theme);

  if (options.isPartial) renderSpinner(component, theme);
  if (result?.isError) renderErrorHint(component, result, theme);
  if (startedAt !== undefined) renderTiming(component, options, theme, startedAt, endedAt);
}

/** Resolves capability name from ID via registry. */
export function getCapabilityName(capId: string): string {
  const registry = getCapabilityRegistry();
  const cap = registry.get(capId);
  return cap?.name || capId;
}

/** Everything one capability invocation needs, so signatures stay short. */
interface InvocationInputs {
  ctx: any;
  cap: Capability;
  registry: any;
  api: any;
  signal: AbortSignal;
  toolCallId: string;
  onUpdate: any;
}

/**
 * `exec` bound to one run's abort signal.
 *
 * It rebuilds `{ code, stdout, stderr }` instead of forwarding the host result
 * verbatim: the SDK's exec result may carry more fields, and capabilities must
 * see exactly this shape.
 */
function signalBoundExec(ctx: any, api: any, signal: AbortSignal) {
  return async (
    command: string,
    args: string[],
    options: { cwd?: string; env?: Record<string, string> } = {},
  ): Promise<{ code: number; stdout: string; stderr: string }> => {
    const cwd = options.cwd || ctx.cwd || process.cwd();
    const execResult = await api.exec(command, args, { ...options, cwd, signal });
    return { code: execResult.code, stdout: execResult.stdout, stderr: execResult.stderr };
  };
}

/** The CapabilityContext shape every invocation gets. */
function capabilityContext(inputs: InvocationInputs): CapabilityContext {
  return {
    ...inputs.ctx,
    cwd: inputs.ctx.cwd || process.cwd(),
    exec: signalBoundExec(inputs.ctx, inputs.api, inputs.signal),
    getCurrentCapability: () => inputs.cap,
    getCapability: (id: string) => inputs.registry.get(id),
    listCapabilitiesByTag: (tag: string) =>
      inputs.registry.listAll().filter((c: Capability) => c.tags.includes(tag)),
  };
}

/** Builds the enhanced context passed to capability execution. */
function buildEnhancedContext(inputs: InvocationInputs): CapabilityContext {
  return {
    ...capabilityContext(inputs),
    callCapability: async (id: string, innerParams: Record<string, any>): Promise<AgentToolResult<any>> => {
      const innerCap = inputs.registry.get(id);
      if (!innerCap) throw new Error(`Capability not found: ${id}`);
      const innerCtx: CapabilityContext = {
        ...capabilityContext({ ...inputs, cap: innerCap }),
        callCapability: () => Promise.reject(new Error("Nested callCapability not supported")),
      };
      return innerCap.execute(inputs.toolCallId, innerParams, inputs.signal, inputs.onUpdate, innerCtx);
    },
  };
}

/** Group capabilities by the plugin that provides them. */
function groupByPlugin(caps: Capability[]): Map<string, Capability[]> {
  const byPlugin = new Map<string, Capability[]>();
  for (const cap of caps) {
    const pluginCaps = byPlugin.get(cap.pluginId) || [];
    pluginCaps.push(cap);
    byPlugin.set(cap.pluginId, pluginCaps);
  }
  return byPlugin;
}

/** The guideline lines listing one plugin's capabilities. */
function pluginGuidelineLines(pluginId: string, caps: Capability[]): string[] {
  const lines = [`\n**${pluginId}** (${caps.length}):`];
  for (const cap of caps) {
    lines.push(`- ${cap.id}: ${cap.description}`);
  }
  return lines;
}

/** Builds the prompt guidelines listing all available capabilities. */
function buildGuidelines(registry: any): string[] {
  const byPlugin = groupByPlugin(registry.listAll());

  const guidelines: string[] = [
    "Execute any registered capability.",
    "First call system.capabilities() to see the full list and get current capabilities.",
    "Then call the specific capability you need.",
    "",
    "Available capabilities by plugin:"
  ];

  for (const pluginId of Array.from(byPlugin.keys()).sort()) {
    guidelines.push(...pluginGuidelineLines(pluginId, byPlugin.get(pluginId)!));
  }

  guidelines.push("");
  guidelines.push("Format: { capability: 'plugin.capability', params: { ... } }");
  guidelines.push("Example: { capability: 'system.capabilities', params: { tag: 'git' } }");
  return guidelines;
}

/** Stamp a capability result with the capability that produced it. */
function tagCapabilityResult(result: any, capabilityId: string): any {
  if (result && typeof result === 'object') {
    result.details = result.details || {};
    result.details.capabilityId = capabilityId;
  }
  return result;
}

/** The user-facing envelope for a capability that threw. */
function capabilityFailure(error: unknown, cap: Capability) {
  const msg = error instanceof Error ? error.message : String(error);
  return { content: [{ type: "text" as const, text: `❌ ${msg}` }], isError: true, details: { error: msg, capabilityId: cap.id } };
}

/** Log a capability run's completion with its duration and outcome. */
function logCapabilityCompletion(cap: Capability, startTime: number, result: any): void {
  const duration = Date.now() - startTime;
  const isError = result?.isError || (result?.content && result.content.some((c: any) => c.text?.includes('❌')));
  log.info(`[CapabilityRouter] ${isError ? "❌" : "✅"} ${cap.name} (${cap.id}) completed in ${duration}ms`);
}

/** Run one capability inside its span, tagging the result with its origin. */
async function runCapability(inputs: InvocationInputs, capParams: any, toolCallId: string): Promise<any> {
  const effectiveSignal = inputs.signal instanceof AbortSignal ? inputs.signal : new AbortController().signal;
  const enhancedCtx = buildEnhancedContext({ ...inputs, signal: effectiveSignal, toolCallId });
  return withSpan(`capability.${inputs.cap.id}`, { "capability.id": inputs.cap.id }, async () =>
    inputs.cap.execute(toolCallId, capParams, effectiveSignal, inputs.onUpdate, enhancedCtx)
  );
}

/** Executes a capability with timing, logging, and error handling. */
async function executeCapability(
  inputs: InvocationInputs,
  capParams: any,
  toolCallId: string,
): Promise<any> {
  const cap = inputs.cap;
  const startTime = Date.now();

  log.info(`[CapabilityRouter] Starting: ${cap.name} (${cap.id})`);

  let result: any;
  try {
    result = await runCapability(inputs, capParams, toolCallId);
    return tagCapabilityResult(result, cap.id);
  } catch (error: unknown) {
    return capabilityFailure(error, cap);
  } finally {
    logCapabilityCompletion(cap, startTime, result);
  }
}

/** Renders the command line display for a capability call. */
/** Formats capability parameters for display. */
function formatCapabilityParams(params: Record<string, any>): string {
  const paramEntries = Object.entries(params);
  if (paramEntries.length === 0) return '';

  const paramParts = paramEntries.map(([key, value]) => {
    if (Array.isArray(value)) return `${key}: ${value.join(', ')}`;
    if (typeof value === 'object' && value !== null) return `${key}: ${JSON.stringify(value)}`;
    return `${key}: ${String(value)}`;
  });
  return ' (' + paramParts.join(', ') + ')';  }

/** Renders the command line display for a capability call. */
function renderRouterCall(args: any, theme: any, context: any): Text {
  const state = (context.state ?? {}) as RouterRendererState;
  if (context.executionStarted && state.startedAt === undefined) {
    state.startedAt = Date.now();
    state.endedAt = undefined;
  }

  const capId = args?.capability || 'unknown';
  const capName = getCapabilityName(capId);
  const params = args?.params ?? {};

  const command = `$ ${capName}${formatCapabilityParams(params)}`;
  const text = theme.fg('toolTitle', theme.bold(command));
  const comp = (context.lastComponent as Text | undefined) ?? new Text('', 0, 0);
  comp.setText(text);
  return comp;
}

/** Updates the timer interval for partial results. */
function updatePartialInterval(state: RouterRendererState, options: any, context: any): void {
  if (state.startedAt !== undefined && options.isPartial && !state.interval) {
    state.interval = setInterval(() => context.invalidate(), 500);
  }
}

/** Clears the timer interval and records end time. */
function finalizeTiming(state: RouterRendererState, options: any, context: any): void {
  if (!options.isPartial || context.isError) {
    state.endedAt ??= Date.now();
    if (state.interval) {
      clearInterval(state.interval);
      state.interval = undefined;
    }
  }
}

/** Tries to use the capability's custom renderer. */
function tryCustomRenderer(cap: any, result: any, options: any, theme: any): CapabilityResultRenderComponent | null {
  if (cap?.renderResult) {
    try { return cap.renderResult(result, options, theme); } catch (e) {
      log.error('Capability renderer error:', e);
    }
  }
  return null;
}

/** Renders the result component for a capability execution. */
function renderRouterResult(result: any, options: any, theme: any, context: any): CapabilityResultRenderComponent {
  const details = result.details || {};
  const capabilityId = details.capabilityId;

  const registry = getCapabilityRegistry();
  const cap = capabilityId ? registry.get(capabilityId) : null;

  const custom = tryCustomRenderer(cap, result, options, theme);
  if (custom) return custom;

  const state = (context.state ?? {}) as RouterRendererState;

  updatePartialInterval(state, options, context);
  finalizeTiming(state, options, context);

  const component = (context.lastComponent as CapabilityResultRenderComponent | undefined) ?? new CapabilityResultRenderComponent();
  rebuildCapabilityRenderComponent(component, result, options, theme, state.startedAt, state.endedAt);
  component.invalidate();
  return component;
}

/** The router tool's declared parameters. */
const ROUTER_PARAMETERS = {
  type: "object",
  properties: {
    capability: {
      type: "string",
      description: "Capability ID (e.g., 'git.status', 'dev.test', 'security.scan', 'system.metrics')"
    },
    params: {
      type: "object",
      description: "Arguments for the capability (see each capability's schema)"
    }
  },
  required: ["capability", "params"]
};

/** The not-found envelope, carrying the closest capability ids. */
function capabilityNotFound(capability: string, registry: any) {
  const suggestions = registry.listAll()
    .filter((c: any) => c.id.includes(capability.split('.').pop() || ''))
    .slice(0, 5).map((c: any) => c.id);
  return {
    content: [{ type: "text" as const, text: `❌ Not found: ${capability}\nSuggestions: ${suggestions.length > 0 ? suggestions.join(', ') : 'none'}` }],
    isError: true,
    details: { error: "not_found", capability }
  };
}

/** Resolve a capability id to its invocation target, or an error envelope. */
function resolveCapability(capability: string, registry: any): { cap: Capability } | { error: any } {
  const cap = registry.get(capability);
  return cap ? { cap } : { error: capabilityNotFound(capability, registry) };
}

/** The router tool's execute: resolve the capability id, then run it. */
async function routeCapability(
  params: any, signal: any, onUpdate: any, ctx: any, toolCallId: string, registry: any, api: any,
): Promise<any> {
  const { capability, params: capParams } = params;
  if (!capability) {
    return { content: [{ type: "text" as const, text: "Missing 'capability'" }], isError: true };
  }
  const resolved = resolveCapability(capability, registry);
  if ('error' in resolved) return resolved.error;
  const inputs: InvocationInputs = { ctx, cap: resolved.cap, registry, api, signal, toolCallId, onUpdate };
  return executeCapability(inputs, capParams, toolCallId);
}

/** Creates the main capability router tool with all its handlers. */
export function createCapabilityRouterTool(api: any) {
  const registry = getCapabilityRegistry();
  const allCaps = registry.listAll();
  const guidelines = buildGuidelines(registry);
  const description = `Execute any of ${allCaps.length} registered capabilities across ${new Set(allCaps.map(c => c.pluginId)).size} plugins (git, dev, security, system, etc.). Discover available operations with system.capabilities().`;
  return {
    name: "capability",
    id: "capability.router",
    label: "Capability Router",
    description,
    promptSnippet: "{ capability: 'system.capabilities', params: {} }",
    promptGuidelines: guidelines,
    parameters: ROUTER_PARAMETERS,
    async execute(toolCallId: string, params: any, signal: any, onUpdate: any, ctx: any): Promise<any> {
      return routeCapability(params, signal, onUpdate, ctx, toolCallId, registry, api);
    },
    renderCall: renderRouterCall,
    renderResult: renderRouterResult
  };
}


// ============================================================================
// Helpers
// ============================================================================

/** Where the directory of this module points, as seen by the running bundle. */
function moduleDir(): string {
  return __dirname;
}

/**
 * Every directory the plugins tree can live in, in resolution order.
 *
 * `vp pack` inlines each module into a chunk at the *root* of `dist/`, so
 * `__dirname` no longer carries the source-relative path that
 * `src/extensions/capability-system/` had: the plugins that manifests resolve
 * against actually sit at `dist/extensions/capability-system/plugins`. The
 * first candidate keeps the checked-out source tree working; the rest cover the
 * bundled and published layouts.
 */
export function pluginsPathCandidates(startDir: string = moduleDir(), env?: string): string[] {
  if (env) return [env];
  return [
    join(startDir, "plugins"),
    join(startDir, "capability-system", "plugins"),
    join(startDir, "extensions", "capability-system", "plugins"),
  ];
}

/** True when a directory contains the manifest every plugin directory carries. */
function isPluginsDir(dir: string): boolean {
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    return entries.some((entry: { name: string; isDirectory: () => boolean }) =>
      entry.isDirectory() && existsSync(join(dir, entry.name, "manifest.json"))
    );
  } catch {
    return false;
  }
}

/** The directory `getPluginsPath` resolves from (tests inject the layout). */
let pluginsPathStartDir: string | undefined;

/** Point `getPluginsPath` at a different starting directory (unit-test seam). */
export function setPluginsPathOverrideForTest(startDir: string): void {
  pluginsPathStartDir = startDir;
}

function getPluginsPath(): string {
  const env = process.env.PICLAW_PLUGINS_DIR;
  if (env) return env;
  const startDir = pluginsPathStartDir ?? moduleDir();
  const candidates = pluginsPathCandidates(startDir, undefined);
  for (const candidate of candidates) {
    if (isPluginsDir(candidate)) return candidate;
  }
  // No candidate holds a manifest: return the historical default so the loader
  // reports the missing manifest instead of a silently guessed directory.
  return candidates[0];
}

function isDevMode(): boolean {
  return process.env.NODE_ENV === 'development' || process.env.PICLAW_DEV === '1';
}

// Export for unit testing
export { truncateToVisualLines, keyHint, getPluginsPath, isDevMode };