#!/usr/bin/env tsx

/**
 * Generate Custom Models Script
 *
 * Fetch models từ models.dev API cho các custom providers đã khai báo.
 *
 * Để thêm provider mới: thêm key vào CUSTOM_PROVIDERS trong
 * src/extensions/providers/registry.ts rồi chạy lại script này.
 *
 * Chạy: npm run generate-custom-models
 */

import { writeFileSync, mkdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import type { Model } from "@earendil-works/pi-ai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const DEFAULT_CONTEXT_WINDOW = 4096;
const DEFAULT_MAX_TOKENS = 4096;

const PROJECT_ROOT = join(__dirname, "..");
const OUTPUT_DIR = join(PROJECT_ROOT, "src", "extensions", "providers", "models");
const OUTPUT_FILE = join(OUTPUT_DIR, "custom-models.generated.ts");

interface ModelsDevProvider {
  id: string;
  env?: string[];
  npm?: string;
  api: string; // base URL
  name: string;
  doc?: string;
  models: Record<string, any>;
}

interface ModelsDevModel {
  id: string;
  name: string;
  tool_call?: boolean;
  reasoning?: boolean;
  limit?: { context?: number; output?: number };
  cost?: { input?: number; output?: number; cache_read?: number; cache_write?: number };
  modalities?: { input?: string[] };
}

// ============================================================================
// CUSTOM PROVIDER KEYS
// Import từ registry (được khai báo tập trung)
// ============================================================================
const { CUSTOM_PROVIDERS } = await import(
  join(PROJECT_ROOT, "src", "extensions", "providers", "registry.ts"));
const CUSTOM_PROVIDER_KEYS = CUSTOM_PROVIDERS as readonly string[];

function getApiTypeFromNpm(npm?: string): string {
  if (!npm) return "openai-completions";
  if (npm.includes("@ai-sdk/anthropic")) return "anthropic-messages";
  if (npm.includes("@ai-sdk/google")) return "google-generative-ai";
  // @ai-sdk/openai, @ai-sdk/openai-compatible, etc.
  return "openai-completions";
}

function escapeName(name: string): string {
  return name.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

interface ModelInfo {
  id: string;
  name: string;
  api: any;
  provider: string;
  baseUrl: string;
  reasoning: boolean;
  input: string[];
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
  contextWindow: number;
  maxTokens: number;
}

function buildModalityInput(m: ModelsDevModel): string[] {
  return m.modalities?.input?.includes("image") ? ["text", "image"] : ["text"];
}

function buildCost(m: ModelsDevModel): { input: number; output: number; cacheRead: number; cacheWrite: number } {
  return {
    input: m.cost?.input || 0,
    output: m.cost?.output || 0,
    cacheRead: m.cost?.cache_read || 0,
    cacheWrite: m.cost?.cache_write || 0,
  };
}

function buildContextAndTokens(m: ModelsDevModel): { contextWindow: number; maxTokens: number } {
  return {
    contextWindow: m.limit?.context || DEFAULT_CONTEXT_WINDOW,
    maxTokens: m.limit?.output || DEFAULT_MAX_TOKENS,
  };
}

function buildModelInfo(modelId: string, m: ModelsDevModel, apiType: string, provider: string, baseUrl: string): ModelInfo | null {
  if (m.tool_call !== true) return null;
  return {
    id: modelId,
    name: m.name || modelId,
    api: apiType,
    provider,
    baseUrl,
    reasoning: m.reasoning === true,
    input: buildModalityInput(m),
    cost: buildCost(m),
    ...buildContextAndTokens(m),
  };
}

function shouldSkipProvider(apiType: string): boolean {
  return apiType !== "openai-completions";
}

function processProviderModels(key: string, provider: ModelsDevProvider): ModelInfo[] {
  const models: ModelInfo[] = [];
  if (!provider?.models || !provider.api) {
    console.log(`  ⚠️  ${key}: Missing provider data or api field in models.dev`);
function processModelsFromProvider(providerModels: Record<string, ModelsDevModel>, apiType: string, key: string, baseUrl: string): { models: ModelInfo[]; count: number } {
  const models: ModelInfo[] = [];
  let modelCount = 0;
  for (const [modelId, model] of Object.entries(providerModels)) {
    const m = model as ModelsDevModel;
    const info = buildModelInfo(modelId, m, apiType, key, baseUrl);
    if (!info) continue;
    models.push(info);
    modelCount++;
  }
  return { models, count: modelCount };
}

function processProviderModels(key: string, provider: ModelsDevProvider): ModelInfo[] {
  const models: ModelInfo[] = [];
  if (!provider?.models || !provider.api) {
    console.log(`  ⚠️  ${key}: Missing provider data or api field in models.dev`);
    return models;
  }

  const apiType = getApiTypeFromNpm(provider.npm) as any;
  if (shouldSkipProvider(apiType)) {
    console.log(`  ⏭️  ${key}: Skipping (api type: ${apiType}, not openai-completions)`);
    return models;
  }
  const baseUrl = provider.api;

  const { models: providerModels, count: modelCount } = processModelsFromProvider(provider.models, apiType, key, baseUrl);
  models.push(...providerModels);

  console.log(`  ✅ ${key}: ${modelCount} model(s) (api: ${apiType}, baseUrl: ${baseUrl})`);
  return models;
}

async function loadModelsDevData(): Promise<Model<any>[]> {
  console.log("Fetching models from models.dev API...");
  const response = await fetch("https://models.dev/api.json");
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = (await response.json()) as Record<string, ModelsDevProvider | undefined>;

  const models: Model<any>[] = [];
  for (const key of CUSTOM_PROVIDER_KEYS) {
    const provider = data[key];
    const providerModels = processProviderModels(key, provider);
    models.push(...providerModels);
  }

  console.log(`\nTotal loaded: ${models.length} models`);
  return models;
}

function groupModelsByProvider(models: Model<any>[]): Record<string, Record<string, Model<any>>> {
  const providers: Record<string, Record<string, Model<any>>> = {};
  for (const model of models) {
    if (!providers[model.provider]) {
      providers[model.provider] = {};
    }
    providers[model.provider][model.id] = model;
  }
  return providers;
}

function buildModelEntryLines(modelId: string, model: Model<any>): string[] {
  const inputArray = model.input.includes("image") ? '["text", "image"]' : '["text"]';
  const lines: string[] = [];
  lines.push(`    "${modelId}": {`);
  lines.push(`      id: "${escapeName(model.id)}",`);
  lines.push(`      name: "${escapeName(model.name)}",`);
  lines.push(`      api: "${model.api}",`);
  lines.push(`      provider: "${model.provider}",`);
  lines.push(`      baseUrl: "${model.baseUrl}",`);
  lines.push(`      reasoning: ${model.reasoning},`);
  lines.push(`      input: ${inputArray},`);
  lines.push(`      cost: {`);
  lines.push(`        input: ${model.cost.input},`);
  lines.push(`        output: ${model.cost.output},`);
  lines.push(`        cacheRead: ${model.cost.cacheRead},`);
  lines.push(`        cacheWrite: ${model.cost.cacheWrite},`);
  lines.push(`      },`);
  lines.push(`      contextWindow: ${model.contextWindow},`);
  lines.push(`      maxTokens: ${model.maxTokens},`);
  lines.push(`    } satisfies Model<"${model.api}">,`);
  return lines;
}

function buildModelLines(providerModels: Record<string, Model<any>>): string[] {
  const lines: string[] = [];
  const sortedModelIds = Object.keys(providerModels).sort();
  for (const modelId of sortedModelIds) {
    const model = providerModels[modelId];
    lines.push(...buildModelEntryLines(modelId, model));
  }
  return lines;
}

function buildHeaderLines(): string[] {
  return [
    "// THIS FILE IS AUTO-GENERATED",
    "// Source: https://models.dev/api.json",
    `// Generated: ${new Date().toISOString()}`,
    "// DO NOT EDIT MANUALLY - Run 'npm run generate-custom-models' to update",
    "",
    "import type { Model } from \"@earendil-works/pi-ai\";",
    "",
    "export const CUSTOM_MODELS = {",
  ];
}

function buildProviderSectionLines(providerName: string, providerModels: Record<string, Model<any>>): string[] {
  const lines: string[] = [];
  lines.push(`  "${providerName}": {`);
  lines.push(...buildModelLines(providerModels));
  lines.push(`  },`);
  return lines;
}

function generateFileLines(providers: Record<string, Record<string, Model<any>>>): string[] {
  const lines = buildHeaderLines();

  const sortedProviderNames = Object.keys(providers).sort();
  for (const providerName of sortedProviderNames) {
    const providerModels = providers[providerName];
    lines.push(...buildProviderSectionLines(providerName, providerModels));
  }

  lines.push(`} as const;`);
  return lines;
}

async function generate(): Promise<void> {
  console.log("🚀 Generating custom models from models.dev...\n");

  try {
    const allModels = await loadModelsDevData();
    const providers = groupModelsByProvider(allModels);
    const lines = generateFileLines(providers);

    mkdirSync(OUTPUT_DIR, { recursive: true });
    writeFileSync(OUTPUT_FILE, lines.join("\n"), "utf-8");
    console.log(`\n✅ Generated: ${OUTPUT_FILE}\n`);
  } catch (error) {
    console.error("❌ Generation failed:", error);
    if (error instanceof Error) console.error(`   Error: ${error.message}`);
    process.exit(1);
  }
}

// void: top-level entry of a CLI script; failures exit(1) inside generate().
void generate();
