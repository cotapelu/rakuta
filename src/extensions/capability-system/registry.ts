#!/usr/bin/env node
/**
 * Capability Registry - Singleton
 *
 * Central registry for all capabilities.
 * Provides registration, lookup, search, and system prompt generation.
 */

import type { Capability, CapabilityRegistry, SystemPromptOptions } from "./types.js";
// Type import removed - unused

function renderCapabilityGuidelines(cap: Capability): string[] {
  if (!cap.promptGuidelines || cap.promptGuidelines.length === 0) return [];
  const lines: string[] = ["**Guidelines:**", ""];
  for (const guideline of cap.promptGuidelines) {
    lines.push(`- ${guideline}`);
  }
  lines.push("");
  return lines;
}

function renderCapabilityParameters(cap: Capability, summarizeParameters: (p: unknown) => string | undefined): string[] {
  const paramSummary = summarizeParameters(cap.parameters);
  if (!paramSummary) return [];
  return [`**Parameters:** \`${paramSummary}\``, ""];
}

function renderCapabilityBlock(cap: Capability, summarizeParameters: (p: unknown) => string | undefined): string[] {
  const lines: string[] = [
    `### ${cap.name}`,
    `ID: \`${cap.id}\``,
    cap.description,
    "",
    ...renderCapabilityGuidelines(cap),
    ...renderCapabilityParameters(cap, summarizeParameters),
    "---",
    "",
  ];
  return lines;
}

function buildSystemPromptHeader(): string[] {
  return [
    "## Available Capabilities",
    "",
    "You have access to the following capabilities (tools):",
    "",
  ];
}

class RegistryImpl implements CapabilityRegistry {
  private capabilities: Map<string, Capability> = new Map();
  private pluginCapabilities: Map<string, Set<string>> = new Map(); // pluginId -> Set<capabilityId>

  // ============================================================================
  // REGISTRATION
  // ============================================================================

  register(capability: Capability): void {
    if (this.capabilities.has(capability.id)) {
      throw new Error(`Capability '${capability.id}' is already registered`);
    }

    this.capabilities.set(capability.id, capability);

    // Track plugin -> capabilities
    let pluginCaps = this.pluginCapabilities.get(capability.pluginId);
    if (!pluginCaps) {
      pluginCaps = new Set();
      this.pluginCapabilities.set(capability.pluginId, pluginCaps);
    }
    pluginCaps.add(capability.id);
  }

  unregister(id: string): boolean {
    const cap = this.capabilities.get(id);
    if (!cap) return false;

    this.capabilities.delete(id);

    const pluginCaps = this.pluginCapabilities.get(cap.pluginId);
    if (pluginCaps) {
      pluginCaps.delete(id);
      if (pluginCaps.size === 0) {
        this.pluginCapabilities.delete(cap.pluginId);
      }
    }

    return true;
  }

  // ============================================================================
  // LOOKUP
  // ============================================================================

  get(id: string): Capability | undefined {
    return this.capabilities.get(id);
  }

  has(id: string): boolean {
    return this.capabilities.has(id);
  }

  listAll(): Capability[] {
    return Array.from(this.capabilities.values());
  }

  listByPlugin(pluginId: string): Capability[] {
    const pluginCaps = this.pluginCapabilities.get(pluginId);
    if (!pluginCaps) return [];

    return Array.from(pluginCaps)
      .map(id => this.capabilities.get(id))
      .filter((cap): cap is Capability => cap !== undefined);
  }

  listByTag(tag: string): Capability[] {
    return this.listAll().filter(cap => cap.tags.includes(tag));
  }

  search(query: string): Capability[] {
    const lowerQuery = query.toLowerCase();
    return this.listAll().filter(cap =>
      cap.name.toLowerCase().includes(lowerQuery) ||
      cap.description.toLowerCase().includes(lowerQuery) ||
      cap.id.toLowerCase().includes(lowerQuery) ||
      cap.tags.some(tag => tag.toLowerCase().includes(lowerQuery))
    );
  }

  getCapabilityIds(): string[] {
    return Array.from(this.capabilities.keys());
  }

  // ============================================================================
  // SYSTEM PROMPT GENERATION
  // ============================================================================

  public getSystemPromptSection(options: unknown = {}): string {
    const capabilities = this.applyFilter(this.listAll(), options as SystemPromptOptions | undefined);

    if (capabilities.length === 0) {
      return "";
    }

    const lines: string[] = [...buildSystemPromptHeader()];
    for (const cap of capabilities) {
      lines.push(...renderCapabilityBlock(cap, this.summarizeParameters.bind(this)));
    }

    return lines.join('\n');
  }

  private applyFilter(capabilities: Capability[], options: SystemPromptOptions | undefined): Capability[] {
    if (!options) return capabilities;
    let result = capabilities;
    result = filterByTags(result, options.filterTags);
    result = excludeByTags(result, options.excludeTags);
    result = sortCapabilities(result, options.sortBy);
    result = limitCapabilities(result, options.maxCapabilities);
    return result;
  }

  private summarizeParameters(schema: unknown): string {
    // Extract top-level properties for quick summary
    const s = schema as { properties?: Record<string, { type?: string; [key: string]: unknown }>; required?: string[] } | undefined;
    if (!s || !s.properties) {
      return "{}";
    }

    const props = s.properties;
    const summaries: string[] = [];

    for (const [key, prop] of Object.entries(props)) {
      const type = prop.type || 'any';
      const required = s.required?.includes(key);
      summaries.push(`${key}: ${type}${required ? '*' : ''}`);
    }

    return `{ ${summaries.join(', ')} }`;
  }

  // ============================================================================
  // STATISTICS
  // ============================================================================

  getStats(): { total: number; byPlugin: Record<string, number>; byTag: Record<string, number> } {
    const caps = this.listAll();
    const byPlugin: Record<string, number> = {};
    const byTag: Record<string, number> = {};

    for (const cap of caps) {
      byPlugin[cap.pluginId] = (byPlugin[cap.pluginId] || 0) + 1;
      for (const tag of cap.tags) {
        byTag[tag] = (byTag[tag] || 0) + 1;
      }
    }

    return {
      total: caps.length,
      byPlugin,
      byTag
    };
  }
}

// ============================================================================
// SINGLETON
// ============================================================================

/** Lọc capabilities theo danh sách tag. */
function filterByTags(capabilities: Capability[], filterTags?: string[]): Capability[] {
  if (!filterTags || filterTags.length === 0) return capabilities;
  return capabilities.filter(cap =>
    filterTags.some((tag: string) => cap.tags.includes(tag))
  );
}

/** Loại bỏ capabilities có tag trong excludeTags. */
function excludeByTags(capabilities: Capability[], excludeTags?: string[]): Capability[] {
  if (!excludeTags || excludeTags.length === 0) return capabilities;
  return capabilities.filter(cap =>
    !excludeTags.some((tag: string) => cap.tags.includes(tag))
  );
}

/** Sắp xếp capabilities theo sortBy. */
function sortCapabilities(capabilities: Capability[], sortBy?: string): Capability[] {
  if (!sortBy) return capabilities;
  const sorted = [...capabilities];
  if (sortBy === 'name') {
    sorted.sort((a, b) => a.name.localeCompare(b.name));
  } else if (sortBy === 'plugin') {
    sorted.sort((a, b) => a.pluginId.localeCompare(b.pluginId) || a.name.localeCompare(b.name));
  }
  return sorted;
}

/** Giới hạn số lượng capabilities trả về. */
function limitCapabilities(capabilities: Capability[], maxCapabilities?: number): Capability[] {
  if (!maxCapabilities || maxCapabilities <= 0) return capabilities;
  return capabilities.slice(0, maxCapabilities);
}

let globalRegistry: RegistryImpl | null = null;

/**
 * Get or create the global capability registry.
 */
export function getCapabilityRegistry(): CapabilityRegistry {
  if (!globalRegistry) {
    globalRegistry = new RegistryImpl();
  }
  return globalRegistry;
}

/**
 * Reset the global registry (for testing).
 */
export function resetCapabilityRegistry(): void {
  globalRegistry = null;
}

/**
 * Create a new isolated registry instance (for testing).
 */
export function createRegistry(): CapabilityRegistry {
  return new RegistryImpl();
}

// Default export for convenience
export default getCapabilityRegistry();
