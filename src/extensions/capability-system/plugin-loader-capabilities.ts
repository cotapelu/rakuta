#!/usr/bin/env node
/**
 * Plugin Loader — Capabilities
 *
 * Capability metadata building and path resolution helpers.
 * Extracted from plugin-loader.ts (Cycle: God Object burn-down).
 */

import { join } from "path";
import { resolveRuntimeModulePath } from "../runtime-module.js";
import { generateCapabilityGuidelines, extractMinimalParams } from "./guideline-generator.js";
import type { CapabilityManifest } from "./types.js";

type BuildCapabilityBaseParts = {
  capabilityId: string;
  capMan: CapabilityManifest;
  pluginId: string;
  pluginMan: { tags?: unknown[]; id: string };
  promptSnippet: string;
  finalGuidelines: string[];
};

type BuildCapabilityBaseResult = {
  id: string;
  name: string;
  description: string;
  pluginId: string;
  promptSnippet: string;
  promptGuidelines: string[];
  parameters: unknown;
  outputSchema: unknown;
  execute: unknown;
  tags: unknown[];
  dependencies: unknown[];
  permissions: unknown[];
};

/** Resolve execute/renderer module paths from manifest references. */
export async function resolveCapabilityPaths(
  pluginPath: string,
  capMan: CapabilityManifest
): Promise<{ executePath: string; rendererPath: string | null }> {
  const executePath = await resolveRuntimeModulePath(join(pluginPath, capMan.execute));
  const rendererPath = capMan.renderer !== undefined && capMan.renderer !== '' ? await resolveRuntimeModulePath(join(pluginPath, capMan.renderer)) : null;
  return { executePath, rendererPath };
}

/** Build guidelines and prompt snippet for a capability. */
export function buildCapabilityMetadata(
  capabilityId: string,
  capMan: CapabilityManifest
): { finalGuidelines: string[]; promptSnippet: string } {
  const finalGuidelines = generateCapabilityGuidelines(
    capabilityId,
    capMan.inputSchema,
    capMan.outputSchema,
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- promptGuidelines nullish fallback intentional
    capMan.promptGuidelines ?? []
  );
  const minimalParams = extractMinimalParams(capMan.inputSchema);
  const promptSnippet = JSON.stringify({ capability: capabilityId, params: minimalParams }, null, 2);
  return { finalGuidelines, promptSnippet };
}

function buildCapabilityTags(pluginMan: { tags?: unknown[] }): unknown[] {
  return pluginMan.tags ?? [];
}

function buildCapabilityDependencies(capMan: CapabilityManifest): unknown[] {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- dependencies nullish fallback intentional
  return capMan.dependencies ?? [];
}

function buildCapabilityPermissions(capMan: CapabilityManifest): unknown[] {
  return capMan.permissions ?? [];
}

function buildCapabilityCommon(parts: BuildCapabilityBaseParts): Pick<BuildCapabilityBaseResult, 'id' | 'pluginId' | 'promptSnippet' | 'promptGuidelines'> {
  return {
    id: parts.capabilityId,
    pluginId: parts.pluginId,
    promptSnippet: parts.promptSnippet,
    promptGuidelines: parts.finalGuidelines,
  };
}

function buildCapabilitySchema(capMan: CapabilityManifest): Pick<BuildCapabilityBaseResult, 'parameters' | 'outputSchema'> {
  return {
    parameters: capMan.inputSchema,
    outputSchema: capMan.outputSchema,
  };
}

/** The static half of a capability: everything except execute/renderResult. */
export function buildCapabilityBase(parts: BuildCapabilityBaseParts): BuildCapabilityBaseResult {
  const common = buildCapabilityCommon(parts);
  const schema = buildCapabilitySchema(parts.capMan);
  return {
    ...common,
    name: parts.capMan.name,
    description: parts.capMan.description,
    ...schema,
    execute: undefined,
    tags: buildCapabilityTags(parts.pluginMan),
    dependencies: buildCapabilityDependencies(parts.capMan),
    permissions: buildCapabilityPermissions(parts.capMan),
  };
}
