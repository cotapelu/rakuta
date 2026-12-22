#!/usr/bin/env node
/**
 * Plugin Loader — Validation
 *
 * Manifest and capability validation helpers.
 * Extracted from plugin-loader.ts (Cycle: God Object burn-down).
 */

import type { PluginManifest } from "./types.js";

function validateRequiredFields(manifest: PluginManifest): void {
  if (!manifest.id) throw new Error("Missing 'id'");
  if (!manifest.name) throw new Error("Missing 'name'");
  if (!manifest.description) throw new Error("Missing 'description'");
  if (!manifest.version) throw new Error("Missing 'version'");
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- capabilities nullish check intentional
  if (!manifest.capabilities) throw new Error("Missing 'capabilities'");
}

function validatePluginIdFormat(pluginId: string): void {
  if (!/^[a-z][a-z0-9_-]*$/.test(pluginId)) {
    throw new Error(`Invalid plugin ID: ${pluginId}`);
  }
}

function validateCapability(cap: Record<string, unknown>): void {
  if (!cap["id"] || !cap["execute"]) throw new Error("Capability missing id/execute");
  const capId = typeof cap["id"] === "string" ? cap["id"] : JSON.stringify(cap["id"]);
  if (!/^[a-z][a-z0-9_-]*$/.test(capId)) {
    throw new Error(`Invalid capability ID: ${capId}`);
  }
}

function validateCapabilities(capabilities: unknown): void {
  if (!Array.isArray(capabilities) || capabilities.length === 0) {
    throw new Error("At least one capability required");
  }
  for (const cap of capabilities as Record<string, unknown>[]) {
    validateCapability(cap);
  }
}

function validateManifest(manifest: PluginManifest): void {
  validateRequiredFields(manifest);
  validatePluginIdFormat(manifest.id);
  validateCapabilities(manifest.capabilities);
}

export { validateManifest, validateRequiredFields, validatePluginIdFormat, validateCapability, validateCapabilities };
