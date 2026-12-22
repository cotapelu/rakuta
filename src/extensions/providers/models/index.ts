#!/usr/bin/env node

/**
 * Custom Models Index
 * Export models cho custom providers.
 * Combines hardcoded fallback models với generated models từ models.dev.
 */

import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";

// Hardcoded fallback models
import { KILO_MODELS } from "./kilo-models.js";

// Re-export for external use
export { KILO_MODELS };

// Generated models (nested: { provider: { modelId: model } })
let generatedModels: Record<string, Record<string, ProviderModelConfig>> = {};

try {
  const gen = await import("./custom-models.generated.js");
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- CUSTOM_MODELS nullish fallback intentional
  generatedModels = gen.CUSTOM_MODELS || {};
} catch {
  // No generated models file - will use hardcoded fallbacks
}

/**
 * Get models array cho một provider.
 */
export function getProviderModels(providerName: string): ProviderModelConfig[] {
  const providerModels = generatedModels[providerName];
  if (providerModels) {
    return Object.values(providerModels);
  }

  // Fallback to hardcoded
  switch (providerName) {
    case "kilo":
      return KILO_MODELS;
    default:
      return [];
  }
}

// Convenience
export const KILO_MODELS_ALL = getProviderModels("kilo");
