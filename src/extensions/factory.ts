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
import type { CapabilityExtensionAPI } from "./capability-system/types.js";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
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
import { bootMark } from "../utils/boot-mark.js";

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
  register: (api: ExtensionAPI) => unknown,
  api: ExtensionAPI,
): Promise<void> {
  try {
    await register(api);
    logger.info(`Registered ${label}`);
  } catch (err) {
    logger.error(`[Extensions] Failed to register ${label}:`, err);
  }
}

/**
 * One extension registration step, in the order it must run.
 *
 * `mark` is emitted right after the step; `groupMark`, when present, is
 * emitted once the whole section the step closes is done — the section markers
 * are the only other timing marks the aggregator produces.
 */
interface RegistrationStep {
  label: string;
  register: (api: ExtensionAPI) => unknown;
  mark: string;
  groupMark?: string;
}

/**
 * The complete registration order.
 *
 * Kept as data rather than 27 near-identical statement pairs so order and marks
 * stay reviewable in one place. The multi-agent tool is deliberately absent: it
 * is registered once, through `registerAllBuiltinAndCustomTools` in
 * `src/tools/index.ts` (the same single registration the upstream fork uses).
 * Registering it
 * here as well produced two identical `multi-agent` tools.
 */
const REGISTRATION_STEPS: readonly RegistrationStep[] = [
  { label: 'capability-system', register: (api) => capabilitySystemExtension(api as CapabilityExtensionAPI), mark: 'after-capability-system' },
  { label: 'kilo-provider', register: registerKiloProvider, mark: 'after-kilo-provider' },
  { label: 'ofm-provider', register: registerOfmProvider, mark: 'after-ofm-provider' },
  { label: 'nvidia-provider', register: registerNvidiaProvider, mark: 'after-nvidia-provider' },
  { label: 'todos-tool', register: registerTodosTool, mark: 'after-todos-tool' },
  { label: 'memory-tool', register: registerMemoryTool, mark: 'after-memory-tool' },
  { label: 'team-tool', register: registerTeamTool, mark: 'after-team-tool' },
  { label: 'tool-template', register: registerToolTemplate, mark: 'after-tool-template' },
  { label: 'skill-reader', register: registerSkillReaderExtension, mark: 'after-skill-reader' },
  { label: 'subtool-loader', register: registerSubToolLoaderExtension, mark: 'after-subtool-loader' },
  { label: 'bash-action', register: registerBashAction, mark: 'after-bash-action' },
  { label: 'session-tool', register: sessionToolExtension, mark: 'after-session-tool', groupMark: 'after-custom-tools' },
  { label: 'todos-renderer', register: registerTodosRenderer, mark: 'after-todos-renderer' },
  { label: 'memory-renderer', register: registerMemoryRenderer, mark: 'after-memory-renderer' },
  { label: 'team-widget', register: registerTeamWidget, mark: 'after-team-widget' },
  { label: 'branch-summary-renderer', register: registerBranchSummaryRenderer, mark: 'after-branch-summary-renderer' },
  { label: 'team-ops-renderer', register: registerTeamOpsRenderer, mark: 'after-team-ops-renderer', groupMark: 'after-renderers' },
  { label: 'keybinding', register: registerKeybindingExtension, mark: 'after-keybinding' },
  { label: 'auto-continue', register: autoContinueExtension, mark: 'after-auto-continue' },
  { label: 'auto-compact-85', register: autoCompact85Extension, mark: 'after-auto-compact-85' },
  { label: 'piclaw-header', register: piclawHeader, mark: 'after-piclaw-header' },
  { label: 'context-logger', register: contextLoggerExtension, mark: 'after-context-logger' },
  { label: 'prompt-hooks', register: promptHookExtension, mark: 'after-prompt-hooks' },
  { label: 'prompt-hook-extension', register: promptHookExtensionFull, mark: 'after-prompt-hook-extension' },
  { label: 'master-tool', register: registerMasterTool, mark: 'after-master-tool' },
  { label: 'provider-command', register: registerProviderCommand, mark: 'after-provider-command' },
  { label: 'team-command', register: registerTeamCommand, mark: 'after-team-command', groupMark: 'after-remaining-extensions' },
];

/**
 * Main extension aggregator function.
 *
 * Registers all custom extensions for Piclaw. Called by the extension factory
 * system.
 */
export default async function extensionsAggregator(
  api: ExtensionAPI,
  // eslint-disable-next-line no-explicit-any -- ExtensionFactory requires a void-compatible return type; the resolved {} value is part of the loader contract (asserted by factory-resilience tests).
): Promise<any> {
  bootMark('extensionsAggregator-start');

  // Capability system first (it owns plugin discovery), then providers, tools,
  // renderers and the remaining extensions — sequentially, so each step's
  // timing mark means what it says.
  for (const step of REGISTRATION_STEPS) {
    await safeRegister(step.label, step.register, api);
    bootMark(step.mark);
    if (step.groupMark !== undefined && step.groupMark !== '') bootMark(step.groupMark);
  }

  // Return an empty object to satisfy extension discovery requirements
  bootMark('extensionsAggregator-end');
  return {};
}

/**
 * Returns array of extension factory functions.
 * Used by the extension loader system.
 */
export function getExtensionFactories(): ((api: ExtensionAPI) => Promise<unknown>)[] {
  return [extensionsAggregator];
}

// Re-export aggregator with clear name
export { extensionsAggregator };

// Type-only export for consistency
export type { extensionsAggregator as ExtensionsAggregator };
