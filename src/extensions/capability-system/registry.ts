#!/usr/bin/env node
/**
 * Capability Registry - Singleton
 *
 * Central registry for all capabilities.
 * Provides registration, lookup, search, and system prompt generation.
 */

import type { Capability, CapabilityRegistry } from "./types.js";

class RegistryImpl implements CapabilityRegistry {
  private capabilities: Map<string, Capability> = new Map();
  private pluginCapabilities: Map<string, Set<string>> = new Map();

  register(capability: Capability): void {
    if (this.capabilities.has(capability.id)) {
      throw new Error(`Capability '${capability.id}' is already registered`);
    }
    this.capabilities.set(capability.id, capability);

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

  private formatCapabilityPrompt(cap: Capability): string[] {
    const lines: string[] = [`### ${cap.name}`, `ID: \`${cap.id}\``, cap.description, ""];

    if (cap.promptGuidelines && cap.promptGuidelines.length > 0) {
      lines.push("**Guidelines:**");
      for (const guideline of cap.promptGuidelines) {
        lines.push(`- ${guideline}`);
      }
      lines.push("");
    }

    const paramSummary = this.summarizeParameters(cap.parameters);
    if (paramSummary) {
      lines.push(`**Parameters:** \`${paramSummary}\``);
      lines.push("");
    }

    lines.push("---");
    lines.push("");
    return lines;
  }

  getSystemPromptSection(options: any = {}): string {
    const capabilities = this.applyFilter(this.listAll(), options);

    if (capabilities.length === 0) {
      return "";
    }

    const lines: string[] = [
      "## Available Capabilities",
      "",
      "You have access to the following capabilities (tools):",
      ""
    ];

    for (const cap of capabilities) {
      lines.push(...this.formatCapabilityPrompt(cap));
    }

    return lines.join('\n');
  }

  private applyFilter(capabilities: Capability[], options: any): Capability[] {
    return this.limitCapabilities(
      this.sortCapabilities(
        this.filterByExcludeTags(
          this.filterByTags(capabilities, options),
          options
        ),
        options
      ),
      options
    );
  }

  private filterByTags(caps: Capability[], options: any): Capability[] {
    if (!options.filterTags?.length) return caps;
    return caps.filter(cap => options.filterTags.some((tag: string) => cap.tags.includes(tag)));
  }

  private filterByExcludeTags(caps: Capability[], options: any): Capability[] {
    if (!options.excludeTags?.length) return caps;
    return caps.filter(cap => !options.excludeTags.some((tag: string) => cap.tags.includes(tag)));
  }

  private sortCapabilities(caps: Capability[], options: any): Capability[] {
    if (options.sortBy === 'name') {
      return [...caps].sort((a, b) => a.name.localeCompare(b.name));
    } else if (options.sortBy === 'plugin') {
      return [...caps].sort((a, b) => a.pluginId.localeCompare(b.pluginId) || a.name.localeCompare(b.name));
    }
    return caps;
  }

  private limitCapabilities(caps: Capability[], options: any): Capability[] {
    if (options.maxCapabilities && options.maxCapabilities > 0) {
      return caps.slice(0, options.maxCapabilities);
    }
    return caps;
  }

  private summarizeParameters(schema: any): string {
    if (!schema || !schema.properties) return "{}";

    const props = schema.properties as Record<string, any>;
    const summaries: string[] = [];

    for (const [key, prop] of Object.entries(props)) {
      const type = prop.type || 'any';
      const required = schema.required?.includes(key);
      summaries.push(`${key}: ${type}${required ? '*' : ''}`);
    }

    return `{ ${summaries.join(', ')} }`;
  }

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

    return { total: caps.length, byPlugin, byTag };
  }
}

let globalRegistry: RegistryImpl | null = null;

export function getCapabilityRegistry(): CapabilityRegistry {
  if (!globalRegistry) {
    globalRegistry = new RegistryImpl();
  }
  return globalRegistry;
}

export function resetCapabilityRegistry(): void {
  globalRegistry = null;
}

export function createRegistry(): CapabilityRegistry {
  return new RegistryImpl();
}

export default getCapabilityRegistry();
