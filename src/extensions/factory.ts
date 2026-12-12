#!/usr/bin/env node

/**
 * Piclaw Extensions - Factory Module (Merged: tau + rakuta)
 *
 * Single extension aggregator. Keeps rakuta's resilient `safeRegister` pattern
 * and rakuta's extra extensions (master-tool, nvidia-provider, bash-action),
 * while registering everything tau registers (multi-agent-tool, session-tool,
 * provider/team slash commands).
 */

import { registerKiloProvider } from "./providers/kilo-provider.js";
import { registerOfmProvider } from "./providers/ofm-provider-provider.js";
import { registerNvidiaProvider } from "./providers/nvidia-provider.js";
import { registerTodosTool, registerMemoryTool, registerBashAction } from "./tools/index.js";
import { registerTeamTool } from "./team/index.js";
import { registerSubToolLoaderExtension } from "./tools/subtool-loader.js";
import { registerToolTemplate } from "./tools/tool-template.js";
import capabilitySystemExtension from "./capability-system/extension.js";
import { registerSkillReaderExtension } from "./tools/skill-reader.js";
import autoContinueExtension from "./hooks/auto-continue.js";
import autoCompact85Extension from "./hooks/auto-compact-85.js";
import contextLoggerExtension from "./context-logger.js";
import promptHookExtension, { promptHookExtensionFull } from "./prompt-hooks/index.js";
import sessionToolExtension from "./session-tool/index.js";
import { registerProviderCommand } from "./commands/provider-command.js";
import { registerTeamCommand } from "./commands/team-command.js";
import { registerMasterTool } from "./master-tool/index.js";
import { logger } from "./utils/logger.js";

import piclawHeader from "./piclaw-header.js";
import { registerTodosRenderer } from "./renderers/todos-renderer.js";
import { registerTeamWidget } from "./team/team-widget.js";
import { registerMemoryRenderer } from "./renderers/memory-renderer.js";
import { registerBranchSummaryRenderer } from "./renderers/branch-summary-renderer.js";
import { registerTeamOpsRenderer } from "./renderers/team-ops-renderer.js";

import { registerKeybindingExtension } from "./keybinding/keybinding-extension.js";

/**
 * Register one extension in isolation.
 *
 * An extension that throws during registration is logged and skipped. Without
 * this, a single failing registration aborts the aggregator and every extension
 * registered after it never loads — the failure then surfaces much later, as
 * "tool not found" at the moment the model calls it, with no hint that the
 * cause was a startup error several lines earlier.
 */
async function safeRegister(
  label: string,
  register: (api: import("@earendil-works/pi-coding-agent").ExtensionAPI) => unknown,
  api: import("@earendil-works/pi-coding-agent").ExtensionAPI,
): Promise<void> {
  try {
    await register(api);
    logger.info(`Registered ${label}`);
  } catch (err) {
    logger.error(`[Extensions] Failed to register ${label}:`, err);
  }
}

/**
 * Main extension aggregator function.
 *
 * Registers all custom extensions for Piclaw. Called by the extension factory
 * system.
 */
export default async function extensionsAggregator(api: import("@earendil-works/pi-coding-agent").ExtensionAPI): Promise<any> {
  // ============================================================================
  // 1. CAPABILITY SYSTEM (Plugin Architecture) - must run first
  // ============================================================================
  await safeRegister('capability-system', capabilitySystemExtension, api);

  // ============================================================================
  // 2. PROVIDERS - run in parallel (independent)
  // ============================================================================
  await Promise.all([
    safeRegister('kilo-provider', registerKiloProvider, api),
    safeRegister('ofm-provider', registerOfmProvider, api),
    safeRegister('nvidia-provider', registerNvidiaProvider, api),
  ]);

  // ============================================================================
  // 3. CUSTOM TOOLS - run in parallel (independent)
  // ============================================================================
  await Promise.all([
    safeRegister('todos-tool', registerTodosTool, api),
    safeRegister('memory-tool', registerMemoryTool, api),
    safeRegister('team-tool', registerTeamTool, api),
    safeRegister('tool-template', registerToolTemplate, api),
    safeRegister('skill-reader', registerSkillReaderExtension, api),
    safeRegister('subtool-loader', registerSubToolLoaderExtension, api),
    safeRegister('bash-action', registerBashAction, api),
    // The multi-agent tool is registered once, through
    // `registerAllBuiltinAndCustomTools` in `src/tools/index.ts` (the same
    // single registration jf uses). It used to be registered here as well,
    // which produced two identical `multi-agent` tools.
    safeRegister('session-tool', sessionToolExtension, api),
  ]);

  // ============================================================================
  // 4. CUSTOM RENDERERS - run in parallel (independent)
  // ============================================================================
  await Promise.all([
    safeRegister('todos-renderer', registerTodosRenderer, api),
    safeRegister('memory-renderer', registerMemoryRenderer, api),
    safeRegister('team-widget', registerTeamWidget, api),
    safeRegister('branch-summary-renderer', registerBranchSummaryRenderer, api),
    safeRegister('team-ops-renderer', registerTeamOpsRenderer, api),
  ]);

  // ============================================================================
  // 5. Remaining extensions - parallel (no dependencies between them)
  // ============================================================================
  await Promise.all([
    safeRegister('keybinding', registerKeybindingExtension, api),
    safeRegister('auto-continue', autoContinueExtension, api),
    safeRegister('auto-compact-85', autoCompact85Extension, api),
    safeRegister('piclaw-header', piclawHeader, api),
    safeRegister('context-logger', contextLoggerExtension, api),
    safeRegister('prompt-hooks', promptHookExtension, api),
    safeRegister('prompt-hook-extension', promptHookExtensionFull, api),
    safeRegister('master-tool', registerMasterTool, api),
    safeRegister('provider-command', registerProviderCommand, api),
    safeRegister('team-command', registerTeamCommand, api),
  ]);

  // Return an empty object to satisfy extension discovery requirements
  return {};
}

/**
 * Returns array of extension factory functions.
 * Used by the extension loader system.
 */
export function getExtensionFactories() {
  return [extensionsAggregator];
}

// Re-export aggregator with clear name
export { extensionsAggregator };

// Type-only export for consistency
export type { extensionsAggregator as ExtensionsAggregator };