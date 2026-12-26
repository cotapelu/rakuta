#!/usr/bin/env node
// eslint-disable max-lines
/**
 * Capability System Extension
 */

import { logger as log } from "../utils/logger.js";
import { existsSync, readdirSync } from "node:fs";
import { join, dirname } from "path";
import { type Component, Text } from "@earendil-works/pi-tui";
import {
  TopTierRenderComponent,
  rebuildTopTierComponent,
  statusHeaderLine,
} from "../utils/top-tier-renderer.ts";
import { fileURLToPath } from "url";
import { getGlobalLoader, setGlobalLoader, createPluginLoader, type PluginLoader } from "./plugin-loader.js";
import { getCapabilityRegistry } from "./registry.js";
import type {
  Capability,
  CapabilityContext,
  CapabilityRegistry,
  CapabilityExtensionAPI,
  LoadedPlugin,
  PluginLoaderStats,
  ToolRenderResultOptions,
  ToolRenderContext,
} from "./types.js";
import type { ExtensionContext, AgentToolResult, Theme, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { createCapabilityDiscoveryCapability } from "./prompt-integration.js";
import { withSpan } from "../utils/tracing.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PLUGIN_INVENTORY_DIVIDER_LENGTH = 30;
const PARTIAL_UPDATE_INTERVAL_MS = 500;
const CAPABILITY_SUGGEST_LIMIT = 5;

type RouterErrorResult = AgentToolResult<{ error: string; capability: string }>;

/** Register every capability-system surface the host exposes. */
function registerSurfaces(api: CapabilityExtensionAPI, registry: CapabilityRegistry, loader: PluginLoader): void {
  // Load plugins fire-and-forget
  void loadPluginsAsync(loader);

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
export default function capabilitySystemExtension(api: CapabilityExtensionAPI): Promise<Record<string, never>> {
  log.info("Initializing...");

  const registry = getCapabilityRegistry();

  // Initialize plugin loader
  const loader = initializePluginLoader(api);

  registerSurfaces(api, registry, loader);

  // Return empty object to satisfy extension discovery
  return Promise.resolve({});
}

/** Initializes the plugin loader (with custom or default). */
function initializePluginLoader(api: CapabilityExtensionAPI): PluginLoader {
  const customLoader: PluginLoader | undefined = api.pluginLoader;
  const loader = customLoader ?? createPluginLoader({
    pluginsDir: getPluginsPath(),
    watchMode: isDevMode(),
    onPluginLoaded: (m) => log.info(`Loaded plugin: ${m.name}`),
    onPluginUnloaded: (id) => log.info(`Unloaded: ${id}`),
  });

  // Set global loader only if using default (production) loader
  if (customLoader === undefined) {
    setGlobalLoader(loader);
  }
  return loader;
}

/** Loads plugins asynchronously (fire-and-forget). */
async function loadPluginsAsync(loader: PluginLoader): Promise<void> {
  try {
    const stats = await loader.loadAll();
    log.info(`${stats.totalPlugins} plugins, ${stats.totalCapabilities} capabilities`);
    if (stats.errors.length) log.warn(stats.errors);
  } catch (err) {
    log.error("Plugin loading failed:", err);
  }
}

/** Registers the discovery capability if not already present. */
function registerDiscoveryCapability(registry: CapabilityRegistry): void {
  const discoveryId = 'system.capabilities';
  if (!registry.has(discoveryId)) {
    registry.register(createCapabilityDiscoveryCapability());
  } else {
    log.info('Discovery capability already registered, skipping');
  }
}

/** The plain-text inventory the /plugins command shows. */
function formatPluginInventory(stats: PluginLoaderStats, plugins: LoadedPlugin[]): string {
  let out = `📦 Capability System\n${"=".repeat(PLUGIN_INVENTORY_DIVIDER_LENGTH)}\n\nPlugins: ${stats.totalPlugins}\nCapabilities: ${stats.totalCapabilities}\n\n`;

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
function showTextPage(ctx: ExtensionContext, text: string): void {
  ctx.ui.custom((_tui: unknown, _theme: unknown, _kb: unknown, done: (result: unknown) => void) => {
    const comp: Component = new Text(text);
    Object.assign(comp, { handleInput: (data: string) => { if (data === 'escape' || data === 'ctrl+c') done(undefined); } });
    return comp;
  }).catch((err: unknown) => log.error('[Extensions] Failed to show text page:', err));
}

function notifyPluginNotInitialized(ctx: ExtensionContext): void {
  ctx.ui.notify("Not initialized", "error");
}

function showPluginInventory(ctx: ExtensionContext): void {
  const loader = getGlobalLoader();
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- loader nullish check is intentional
  if (loader === undefined || loader === null) { notifyPluginNotInitialized(ctx); return; }
  showTextPage(ctx, formatPluginInventory(loader.getStats(), loader.getLoadedPlugins()));
}

/** Registers the plugins command in dev mode. */
function registerPluginsCommand(api: CapabilityExtensionAPI): void {
  if (typeof api.registerCommand !== 'function') return;

  api.registerCommand('plugins', {
    description: 'List loaded plugins (debug)',
    handler: async (_args: string, ctx: ExtensionContext) => {
      await Promise.resolve();
      showPluginInventory(ctx);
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

/** Resolves capability name from ID via registry. */
export function getCapabilityName(capId: string): string {
  const registry = getCapabilityRegistry();
  const cap = registry.get(capId);
  return cap?.name ?? capId;
}

/** Everything one capability invocation needs, so signatures stay short. */
interface InvocationInputs {
  ctx: ExtensionContext;
  cap: Capability;
  registry: CapabilityRegistry;
  api: CapabilityExtensionAPI;
  signal: AbortSignal;
  toolCallId: string;
  onUpdate: ((data: unknown) => void) | null | undefined;
}

/**
 * `exec` bound to one run's abort signal.
 *
 * It rebuilds `{ code, stdout, stderr }` instead of forwarding the host result
 * verbatim: the SDK's exec result may carry more fields, and capabilities must
 * see exactly this shape.
 */
function signalBoundExec(ctx: ExtensionContext, api: CapabilityExtensionAPI, signal: AbortSignal) {
  return async (
    command: string,
    args: string[],
    options: { cwd?: string; env?: Record<string, string> } = {},
  ): Promise<{ code: number; stdout: string; stderr: string }> => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- cwd nullish fallback intentional
    const cwd = options.cwd ?? ctx.cwd ?? process.cwd();
    const execResult = await api.exec(command, args, { ...options, cwd, signal });
    return { code: execResult.code, stdout: execResult.stdout, stderr: execResult.stderr };
  };
}

/** Builds the enhanced context passed to capability execution. */
function buildEnhancedContext(inputs: InvocationInputs): CapabilityContext {
  return {
    ...inputs.ctx,
    cwd: resolveCwd(inputs.ctx),
    exec: signalBoundExec(inputs.ctx, inputs.api, inputs.signal),
    getCurrentCapability: () => inputs.cap,
    getCapability: (id: string) => inputs.registry.get(id),
    listCapabilitiesByTag: listCapabilitiesByTag(inputs.registry),
    callCapability: makeCapabilityCaller(inputs),
  };
}

/** Resolve the working directory for a capability context. */
function resolveCwd(ctx: ExtensionContext): string {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- cwd nullish fallback intentional
  return ctx.cwd ?? process.cwd();
}

/** Build a listCapabilitiesByTag filter bound to a registry. */
function listCapabilitiesByTag(registry: CapabilityRegistry) {
  return (tag: string) =>
    registry.listAll().filter((c: Capability) => c.tags.includes(tag));
}

/** Builds the inner capability context for a nested callCapability. */
function buildInnerCapabilityContext(inputs: InvocationInputs, innerCap: Capability): CapabilityContext {
  return {
    ...inputs.ctx,
    exec: signalBoundExec(inputs.ctx, inputs.api, inputs.signal),
    getCurrentCapability: () => innerCap,
    getCapability: (cid: string) => inputs.registry.get(cid),
    listCapabilitiesByTag: listCapabilitiesByTag(inputs.registry),
    callCapability: async () => { await Promise.resolve(); throw new Error("Nested callCapability not supported"); },
    cwd: resolveCwd(inputs.ctx),
  };
}

/** Builds the callCapability function for a capability invocation. */
function makeCapabilityCaller(inputs: InvocationInputs) {
  return async (id: string, params: Record<string, unknown>): Promise<AgentToolResult<unknown>> => {
    const innerCap = inputs.registry.get(id);
    if (innerCap === undefined) throw new Error(`Capability not found: ${id}`);
    const innerCtx = buildInnerCapabilityContext(inputs, innerCap);
    const result = (await innerCap.execute(inputs.toolCallId, params, inputs.signal, inputs.onUpdate, innerCtx)) as AgentToolResult<unknown>;
    return result;
  };
}

/** Group capabilities by the plugin that provides them. */
function groupByPlugin(caps: Capability[]): Map<string, Capability[]> {
  const byPlugin = new Map<string, Capability[]>();
  for (const cap of caps) {
    const pluginCaps = byPlugin.get(cap.pluginId) ?? [];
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

/** Builds a single plugin's guideline section. */
function buildPluginGuidelineSection(pluginId: string, byPlugin: Map<string, Capability[]>): string[] {
  const capsForPlugin = byPlugin.get(pluginId);
  if (capsForPlugin === undefined) return [];
  return pluginGuidelineLines(pluginId, capsForPlugin);
}

/** Builds the prompt guidelines listing all available capabilities. */
function buildGuidelines(registry: CapabilityRegistry): string[] {
  const byPlugin = groupByPlugin(registry.listAll());

  const guidelines: string[] = [
    "Execute any registered capability.",
    "First call system.capabilities() to see the full list and get current capabilities.",
    "Then call the specific capability you need.",
    "",
    "Available capabilities by plugin:"
  ];

  for (const pluginId of Array.from(byPlugin.keys()).sort()) {
    guidelines.push(...buildPluginGuidelineSection(pluginId, byPlugin));
  }

  guidelines.push("");
  guidelines.push("Format: { capability: 'plugin.capability', params: { ... } }");
  guidelines.push("Example: { capability: 'system.capabilities', params: { tag: 'git' } }");
  return guidelines;
}

/** Stamp a capability result with the capability that produced it. */
function tagCapabilityResult(result: AgentToolResult<unknown>, capabilityId: string): AgentToolResult<unknown> {
  const details = result.details as Record<string, unknown> | undefined;
  result.details = { ...details, capabilityId };
  return result;
}

/** The user-facing envelope for a capability that threw. */
function capabilityFailure(error: unknown, cap: Capability): AgentToolResult<unknown> {
  const msg = error instanceof Error ? error.message : String(error);
  return { content: [{ type: "text" as const, text: `❌ ${msg}` }], isError: true, details: { error: msg, capabilityId: cap.id } };
}

/** Log a capability run's completion with its duration and outcome. */
function logCapabilityCompletion(cap: Capability, startTime: number, result: AgentToolResult<unknown>): void {
  const duration = Date.now() - startTime;
  const hasErrorContent = result.content.some((c) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- c nullish guard intentional
    if (typeof c === 'object' && c !== null && 'text' in c && typeof c.text === 'string') {
      return c.text.includes('❌');
    }
    return false;
  });
  const isError = result.isError ?? hasErrorContent;
  log.info(`[CapabilityRouter] ${isError ? "❌" : "✅"} ${cap.name} (${cap.id}) completed in ${duration}ms`);
}

/** Run one capability inside its span, tagging the result with its origin. */
async function runCapability(inputs: InvocationInputs, capParams: Record<string, unknown>, toolCallId: string): Promise<AgentToolResult<unknown>> {
  const effectiveSignal = inputs.signal instanceof AbortSignal ? inputs.signal : new AbortController().signal;
  const enhancedCtx = buildEnhancedContext({ ...inputs, signal: effectiveSignal, toolCallId });
  return await withSpan(`capability.${inputs.cap.id}`, { "capability.id": inputs.cap.id }, async () =>
    await inputs.cap.execute(toolCallId, capParams, effectiveSignal, inputs.onUpdate, enhancedCtx)
  ) as AgentToolResult<unknown>;
}

/** Executes a capability with timing, logging, and error handling. */
async function executeCapability(
  inputs: InvocationInputs,
  capParams: Record<string, unknown>,
  toolCallId: string,
): Promise<AgentToolResult<unknown>> {
  const cap = inputs.cap;
  const startTime = Date.now();

  log.info(`[CapabilityRouter] Starting: ${cap.name} (${cap.id})`);

  let result: AgentToolResult<unknown> | undefined;
  try {
    result = await runCapability(inputs, capParams, toolCallId);
    return tagCapabilityResult(result, cap.id);
  } catch (error: unknown) {
    return capabilityFailure(error, cap);
  } finally {
    if (result !== undefined) logCapabilityCompletion(cap, startTime, result);
  }
}

/** Renders the command line display for a capability call. */
/** Formats capability parameters for display. */
function formatCapabilityParams(params: Record<string, unknown>): string {
  const paramEntries = Object.entries(params);
  if (paramEntries.length === 0) return '';

  const paramParts = paramEntries.map(([key, value]) => {
    if (Array.isArray(value)) return `${key}: ${value.join(', ')}`;
    if (typeof value === 'object' && value !== null) return `${key}: ${JSON.stringify(value)}`;
    return `${key}: ${String(value)}`;
  });
  return ' (' + paramParts.join(', ') + ')';
}

function startRouterTiming(state: RouterRendererState, context: ToolRenderContext<RouterRendererState>): void {
  if (context.executionStarted && state.startedAt === undefined) {
    state.startedAt = Date.now();
    delete state.endedAt;
  }
}

function resolveCapId(args: Record<string, unknown>): string {
  const capabilityVal = args['capability'];
  return typeof capabilityVal === 'string' ? capabilityVal : 'unknown';
}

function routerCommandText(capName: string, params: Record<string, unknown>): string {
  return `$ ${capName}${formatCapabilityParams(params)}`;
}

/**
 * Renders the command line display for a capability call.
 *
 * Contracts pinned by tests (capability-extension-branches.test.ts):
 *  - records `state.startedAt` once, only when `context.executionStarted`;
 *  - READS `context.lastComponent` but never writes it back;
 *  - reuses the previous Text component (identity) when one is supplied;
 *  - falls back to the id `unknown` when args carry no capability.
 *
 * Display: clear-line + full-width background header (see statusHeaderLine).
 */
function renderRouterCall(args: Record<string, unknown>, theme: Theme, context: ToolRenderContext<RouterRendererState>): Text {
  const state: RouterRendererState = context.state ?? {};
  startRouterTiming(state, context);

  const capId = resolveCapId(args);
  const capName = getCapabilityName(capId);
  const paramsVal = args['params'];
  const params = (typeof paramsVal === 'object' && paramsVal !== null ? paramsVal : {}) as Record<string, unknown>;

  const command = routerCommandText(capName, params);
  const text = theme.fg('toolTitle', theme.bold(statusHeaderLine(command, theme, true, false)));
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- lastComponent nullish fallback intentional
  const comp: Text = context.lastComponent as Text ?? new Text('', 0, 0);
  comp.setText(text);
  return comp;
}

/** Updates the timer interval for partial results. */
function updatePartialInterval(state: RouterRendererState, options: ToolRenderResultOptions, context: ToolRenderContext<RouterRendererState>): void {
  if (state.startedAt !== undefined && options.isPartial && !state.interval) {
    state.interval = setInterval(() => context.invalidate(), PARTIAL_UPDATE_INTERVAL_MS);
  }
}

/** Clears the timer interval and records end time. */
function finalizeTiming(state: RouterRendererState, options: ToolRenderResultOptions, context: ToolRenderContext<RouterRendererState>): void {
  if (!options.isPartial || context.isError) {
    state.endedAt = Date.now();
    if (state.interval) {
      clearInterval(state.interval);
      delete state.interval;
    }
  }
}

/** Tries to use the capability's custom renderer. */
function tryCustomRenderer(cap: Capability | undefined, result: AgentToolResult<unknown>, options: ToolRenderResultOptions, theme: Theme): TopTierRenderComponent | null {
  if (cap?.renderResult !== undefined) {
    try { return cap.renderResult(result, options, theme) as TopTierRenderComponent; } catch (e) {
      log.error('Capability renderer error:', e);
    }
  }
  return null;
}

function resolveCapabilityId(result: AgentToolResult<unknown>): string | undefined {
  const details = result.details as Record<string, unknown> | undefined;
  const capabilityIdVal = details === undefined ? undefined : details['capabilityId'];
  return typeof capabilityIdVal === 'string' ? capabilityIdVal : undefined;
}

function findCapabilityById(capabilityId: string | undefined): Capability | undefined {
  if (capabilityId === undefined) return undefined;
  return getCapabilityRegistry().get(capabilityId);
}

/** Builds the default render result component. */
function buildDefaultRenderComponent(
  result: AgentToolResult<unknown>,
  options: ToolRenderResultOptions,
  theme: Theme,
  context: ToolRenderContext<RouterRendererState>,
): TopTierRenderComponent {
  const capabilityId = resolveCapabilityId(result);
  const cap = findCapabilityById(capabilityId);

  const custom = tryCustomRenderer(cap, result, options, theme);
  if (custom !== null) return custom;

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- state nullish fallback intentional
  const state: RouterRendererState = context.state ?? {};
  updatePartialInterval(state, options, context);
  finalizeTiming(state, options, context);

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- lastComponent nullish fallback intentional
  const component: TopTierRenderComponent = context.lastComponent as TopTierRenderComponent ?? new TopTierRenderComponent();
  rebuildTopTierComponent(component, result, options, theme, state.startedAt, state.endedAt);
  component.invalidate();
  return component;
}

/**
 * Renders the result component for a capability execution.
 *
 * Contracts pinned by tests:
 *  - looks the capability up through `details.capabilityId` ONLY;
 *  - delegates to the capability's own `renderResult`, returning its value verbatim
 *    (whatever it is), and logs + falls back to the default component when it throws;
 *  - owns the partial-progress interval for the timing line.
 *
 * Default component: clear-line + status background + full-width pad, so a
 * pending -> success/error transition cannot leave the old background behind.
 */
function renderRouterResult(result: AgentToolResult<unknown>, options: ToolRenderResultOptions, theme: Theme, context: ToolRenderContext<RouterRendererState>): TopTierRenderComponent {
  return buildDefaultRenderComponent(result, options, theme, context);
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
function capabilityNotFound(capability: string, registry: CapabilityRegistry) {
  const suggestions = registry.listAll()
    .filter((c: Capability) => c.id.includes(capability.split('.').pop() ?? ''))
    .slice(0, CAPABILITY_SUGGEST_LIMIT).map((c: Capability) => c.id);
  return {
    content: [{ type: "text" as const, text: `❌ Not found: ${capability}\nSuggestions: ${suggestions.length > 0 ? suggestions.join(', ') : 'none'}` }],
    isError: true,
    details: { error: "not_found", capability }
  };
}

/** Resolve a capability id to its invocation target, or an error envelope. */
function resolveCapability(capability: string, registry: CapabilityRegistry): { cap: Capability } | { error: RouterErrorResult } {
  const cap = registry.get(capability);
  return cap !== undefined ? { cap } : { error: capabilityNotFound(capability, registry) };
}

function resolveCapabilityParam(params: Record<string, unknown>): string | undefined {
  const capability = params['capability'];
  return typeof capability === 'string' ? capability : undefined;
}

function missingCapabilityError(): AgentToolResult<unknown> {
  return { content: [{ type: "text" as const, text: "Missing 'capability'" }], isError: true, details: {} };
}

function resolveCapParams(params: Record<string, unknown>): Record<string, unknown> {
  const capParamsVal = params['params'];
  return typeof capParamsVal === 'object' && capParamsVal !== null ? capParamsVal as Record<string, unknown> : {};
}

function buildInvocationInputs(ctx: unknown, cap: Capability, registry: CapabilityRegistry, api: CapabilityExtensionAPI, signal: AbortSignal, toolCallId: string, onUpdate: unknown): InvocationInputs {
  return { ctx: ctx as ExtensionContext, cap, registry, api, signal, toolCallId, onUpdate: onUpdate as ((data: unknown) => void) | undefined };
}

/** The router tool's execute: resolve the capability id, then run it. */
async function routeCapability(
  params: Record<string, unknown>, signal: AbortSignal, onUpdate: unknown, ctx: unknown, toolCallId: string, registry: CapabilityRegistry, api: CapabilityExtensionAPI,
): Promise<AgentToolResult<unknown>> {
  const capStr = resolveCapabilityParam(params);
  if (capStr === undefined || capStr === '') return missingCapabilityError();
  const resolved = resolveCapability(capStr, registry);
  if ('error' in resolved) return resolved.error;
  const inputs = buildInvocationInputs(ctx, resolved.cap, registry, api, signal, toolCallId, onUpdate);
  return await executeCapability(inputs, resolveCapParams(params), toolCallId);
}

function routerDescription(allCaps: Capability[]): string {
  const pluginCount = new Set(allCaps.map(c => c.pluginId)).size;
  return `Execute any of ${allCaps.length} registered capabilities across ${pluginCount} plugins (git, dev, security, system, etc.). Discover available operations with system.capabilities().`;
}

function routerOnUpdate(onUpdate: unknown): ((data: unknown) => void) | undefined {
  return typeof onUpdate === 'function' ? (onUpdate as (data: unknown) => void) : undefined;
}

/** Creates the main capability router tool with all its handlers. */
export function createCapabilityRouterTool(api: CapabilityExtensionAPI): ToolDefinition {
  const registry = getCapabilityRegistry();
  const allCaps = registry.listAll();
  const guidelines = buildGuidelines(registry);
  return {
    name: "capability",
    label: "Capability Router",
    description: routerDescription(allCaps),
    promptSnippet: "{ capability: 'system.capabilities', params: {} }",
    promptGuidelines: guidelines,
    parameters: ROUTER_PARAMETERS,
    async execute(toolCallId: string, params: Record<string, unknown>, signal: AbortSignal, onUpdate: unknown, ctx: unknown): Promise<AgentToolResult<unknown>> {
      return await routeCapability(params, signal, routerOnUpdate(onUpdate), ctx, toolCallId, registry, api);
    },
    renderCall: ((args: unknown, theme: Theme, context: ToolRenderContext<RouterRendererState, unknown>): Component =>
      renderRouterCall(args as Record<string, unknown>, theme, context)),
    renderResult: ((result: AgentToolResult<unknown>, options: ToolRenderResultOptions, theme: Theme, context: ToolRenderContext<RouterRendererState, unknown>): Component =>
      renderRouterResult(result, options, theme, context)),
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
    // eslint-disable-next-line node/no-sync
    const entries = readdirSync(dir, { withFileTypes: true });
    // eslint-disable-next-line node/no-sync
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
  const env = process.env['PICLAW_PLUGINS_DIR'];
  if (env) return env;
  const startDir = pluginsPathStartDir ?? moduleDir();
  const candidates = pluginsPathCandidates(startDir, undefined);
  for (const candidate of candidates) {
    if (isPluginsDir(candidate)) return candidate;
  }
  // No candidate holds a manifest: return the historical default so the loader
  // reports the missing manifest instead of a silently guessed directory.
  return candidates[0] ?? '';
}

function isDevMode(): boolean {
  return process.env['NODE_ENV'] === 'development' || process.env['PICLAW_DEV'] === '1';
}

// Export for unit testing
export { getPluginsPath, isDevMode };
