#!/usr/bin/env node

/**
 * Piclaw Extensions - Factory Module
 *
 * This module contains the main extension aggregator function
 * and configuration utilities for extension loading.
 */

import { registerKiloProvider } from "./providers/kilo-provider.js";
import { registerOfmProvider } from "./providers/ofm-provider-provider.js";
import { registerNvidiaProvider } from "./providers/nvidia-provider.js";
import { registerTodosTool, registerMemoryTool, registerBashAction } from "./tools/index.js";
// Tools moved to plugins: git, test, format, audit, build, metrics, secret-scanner, scripts
import { registerTeamTool } from "./team/index.js";
import { registerSubToolLoaderExtension } from "./tools/subtool-loader.js";
import { registerToolTemplate } from "./tools/tool-template.js";
import capabilitySystemExtension from "./capability-system/extension.js";
import { registerSkillReaderExtension } from "./tools/skill-reader.js";
import autoContinueExtension from "./hooks/auto-continue.js";
import autoCompact85Extension from "./hooks/auto-compact-85.js";
import contextLoggerExtension from "./context-logger.js";
import promptHookExtension from "./prompt-hooks/index.js";

// Import master-tool extension
import { registerMasterTool } from "./master-tool/index.js";
import { logger } from "./utils/logger.js";


import piclawHeader from "./piclaw-header.js";
import { registerTodosRenderer } from "./renderers/todos-renderer.js";
import { registerTeamWidget } from "./team/team-widget.js";
import { registerMemoryRenderer } from "./renderers/memory-renderer.js";
import { registerBranchSummaryRenderer } from "./renderers/branch-summary-renderer.js";
import { registerTeamOpsRenderer } from "./renderers/team-ops-renderer.js";

import { registerTeamCommand } from "./commands/team-command.js";
import { registerProviderCommand } from "./commands/provider-command.js";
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
 * Main extension aggregator function
 *
 * Registers all custom extensions for Piclaw.
 * Called by the extension factory system.
 */
export default async function extensionsAggregator(api: import("@earendil-works/pi-coding-agent").ExtensionAPI): Promise<any> {
  // ============================================================================
  // 1. CAPABILITY SYSTEM (Plugin Architecture)
  // ============================================================================
  // Loads plugins from ./plugins folder and registers capability router tool
  await safeRegister('capability-system', capabilitySystemExtension, api);

  // Register providers
  await safeRegister('kilo-provider', registerKiloProvider, api);
  await safeRegister('ofm-provider', registerOfmProvider, api);
  await safeRegister('nvidia-provider', registerNvidiaProvider, api);

  // Register custom tools
  await safeRegister('todos-tool', registerTodosTool, api);
  await safeRegister('memory-tool', registerMemoryTool, api);
  await safeRegister('team-tool', registerTeamTool, api);
  await safeRegister('tool-template', registerToolTemplate, api);
  await safeRegister('skill-reader', registerSkillReaderExtension, api);

  // Register universal tool
  // registerUniversalTool(api); // DEPRECATED - removed
  // Register sub-tool loader
  await safeRegister('subtool-loader', registerSubToolLoaderExtension, api);
  // Register Bash Action (shell + glob)
  await safeRegister('bash-action', registerBashAction, api);

  // Register custom message renderers
  await safeRegister('todos-renderer', registerTodosRenderer, api);
  await safeRegister('memory-renderer', registerMemoryRenderer, api);
  await safeRegister('team-widget', registerTeamWidget, api);
  await safeRegister('branch-summary-renderer', registerBranchSummaryRenderer, api);
  await safeRegister('team-ops-renderer', registerTeamOpsRenderer, api);

  // Register commands

  await safeRegister('team-command', registerTeamCommand, api);
  await safeRegister('provider-command', registerProviderCommand, api);
  // Register keybinding extension
  await safeRegister('keybinding', registerKeybindingExtension, api);

  // Register Auto Continue Extension
  await safeRegister('auto-continue', autoContinueExtension, api);

  // Register Auto Compact at 75% Extension
  await safeRegister('auto-compact-85', autoCompact85Extension, api);

  // Register Piclaw Header
  await safeRegister('piclaw-header', piclawHeader, api);

  // Register Context Logger Extension
  await safeRegister('context-logger', contextLoggerExtension, api);

  // Register Prompt Hooks Extension
  await safeRegister('prompt-hooks', promptHookExtension, api);

  // Register master-tool extension
  await safeRegister('master-tool', registerMasterTool, api);

  // Return an empty object to satisfy extension discovery requirements
  return {};
}

/**
 * Returns array of extension factory functions
 * Used by the extension loader system
 */
export function getExtensionFactories() {
  return [extensionsAggregator];
}

// Re-export aggregator with clear name
export { extensionsAggregator };

// Type-only export for consistency
export type { extensionsAggregator as ExtensionsAggregator };
