#!/usr/bin/env node
/**
 * Plugin Loader — Helpers
 *
 * Pure helper functions for plugin loading.
 * Extracted from plugin-loader.ts (Cycle: God Object burn-down).
 */

import type { PluginLoaderStats } from "./types.js";
import type { AgentToolResult } from "@earendil-works/pi-coding-agent";

function makeEmptyStats(): PluginLoaderStats {
  return { totalPlugins: 0, totalCapabilities: 0, loadTimeMs: 0, errors: [] };
}

function assembleStats(loadedPluginsSize: number, totalCapabilities: number, errors: Array<{ pluginId: string; error: string }>): PluginLoaderStats {
  return {
    totalPlugins: loadedPluginsSize,
    totalCapabilities,
    loadTimeMs: 0,
    errors
  };
}

function tagCapabilityDetails(result: AgentToolResult<unknown>, capabilityId: string): unknown {
  return result.details !== null && result.details !== undefined && typeof result.details === 'object' && !Array.isArray(result.details)
    ? { ...result.details, capabilityId }
    : { capabilityId };
}

function capabilityFailure(capabilityId: string, error: unknown): AgentToolResult<unknown> {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: "text" as const, text: `❌ ${capabilityId} error: ${message}` }],
    details: { error: message, capabilityId },
    isError: true
  };
}

export { makeEmptyStats, assembleStats, tagCapabilityDetails, capabilityFailure };
