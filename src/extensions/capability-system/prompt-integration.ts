#!/usr/bin/env node
/**
 * System Prompt Integration
 */

import { getCapabilityRegistry } from "./registry.js";
import type { SystemPromptOptions, Capability, CapabilityExecute, CapabilityResult } from "./types.js";
import { Type } from "typebox";

/**
 * Enhances base prompt with capabilities section.
 */
export function enhancePromptWithCapabilities(
  basePrompt: string,
  options: SystemPromptOptions = {}
): string {
  const capabilitiesSection = getCapabilitiesSection(options);
  if (capabilitiesSection === '') return basePrompt;

  const insertIndex = findInsertionIndex(basePrompt);
  if (insertIndex !== -1) {
    return basePrompt.slice(0, insertIndex) + "\n\n" + capabilitiesSection + basePrompt.slice(insertIndex);
  }
  return basePrompt + "\n\n" + capabilitiesSection;
}

function findInsertionIndex(basePrompt: string): number {
  const guidelinesIndex = basePrompt.indexOf("\n\n## Guidelines");
  const notesIndex = basePrompt.indexOf("\n\n## Notes");
  if (guidelinesIndex !== -1) return guidelinesIndex;
  if (notesIndex !== -1) return notesIndex;
  return -1;
}

/**
 * Get just the capabilities section (for debugging).
 */
export function getCapabilitiesSection(options?: SystemPromptOptions): string {
  const registry = getCapabilityRegistry();
  return registry.getSystemPromptSection(options);
}

// ============================================================================
// SLASH COMMANDS
// ============================================================================

export function generateSlashCommands(sortBy: 'plugin' | 'name' = 'plugin'): Array<{ command: string; description: string; capabilityId: string }> {
  const registry = getCapabilityRegistry();
  const capabilities = registry.listAll();
  const sorted = sortCapabilities(capabilities, sortBy);
  return sorted.map(mapToSlashCommand);
}

function sortCapabilities(capabilities: Capability[], sortBy: 'plugin' | 'name'): Capability[] {
  return [...capabilities].sort((a, b) => {
    if (sortBy === 'plugin') return comparePlugin(a, b);
    return a.name.localeCompare(b.name);
  });
}

function comparePlugin(a: Capability, b: Capability): number {
  const pluginCmp = a.pluginId.localeCompare(b.pluginId);
  if (pluginCmp !== 0) return pluginCmp;
  const aShort = a.id.split('.').pop() ?? a.id;
  const bShort = b.id.split('.').pop() ?? b.id;
  return aShort.localeCompare(bShort);
}

function mapToSlashCommand(cap: Capability): { command: string; description: string; capabilityId: string } {
  return {
    command: `/${cap.id.replace(/\./g, '.')}`,
    description: cap.description,
    capabilityId: cap.id
  };
}

export function parseSlashCommand(input: string): string | null {
  if (!input.startsWith('/')) return null;
  const cmd = input.slice(1).trim();
  if (cmd === '') return null;
  const capabilityId = cmd.replace(/\s/g, '.');
  // Validate capability ID against safe pattern (alphanumeric, dots, hyphens, underscores)
  if (!/^[a-zA-Z0-9._-]+$/.test(capabilityId)) return null;
  const registry = getCapabilityRegistry();
  return registry.has(capabilityId) ? capabilityId : null;
}

// ============================================================================
// CAPABILITY DISCOVERY
// ============================================================================

export function createCapabilityDiscoveryCapability(): Capability {
  return {
    id: "system.capabilities",
    name: "List Capabilities",
    description: "List all available capabilities, optionally filtered by tags.",
    pluginId: "system",
    promptSnippet: "{ capability: 'system.capabilities', params: { tag?: 'git' } }",
    promptGuidelines: [
      "Use this to discover what operations are available.",
      "Optional filter by tag: system.capabilities({ tag: 'git' })",
      "Returns list of capability IDs, names, and descriptions."
    ],
    parameters: Type.Object({
      tag: Type.Optional(Type.String({ description: "Filter by tag (e.g., 'git', 'test', 'analyze')" }))
    }),
    execute: executeCapabilityDiscovery,
    tags: ["system", "meta"],
    dependencies: []
  };
}

const executeCapabilityDiscovery: CapabilityExecute = async (_toolCallId, params, _signal, _onUpdate, _ctx): Promise<CapabilityResult> => {
    await Promise.resolve();
  const registry = getCapabilityRegistry();
  const filterTag = params["tag"] as string | undefined;
  const capabilities = filterTag !== undefined ? registry.listByTag(filterTag) : registry.listAll();
  return buildDiscoveryResponse(capabilities, filterTag);
};

function buildDiscoveryResponse(capabilities: Capability[], filterTag: string | undefined): CapabilityResult {
  const list = capabilities.map(cap => ({
    id: cap.id,
    name: cap.name,
    description: cap.description,
    tags: cap.tags,
    guidelines: cap.promptGuidelines.slice(0, 2)
  }));
  return {
    content: [{ type: "text", text: JSON.stringify(list, null, 2) }],
    details: { capabilities: list, count: list.length, filter: filterTag },
    isError: false
  };
}

// Default export
export default enhancePromptWithCapabilities;
