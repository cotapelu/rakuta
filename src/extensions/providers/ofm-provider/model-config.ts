/**
 * The chat-model config the ofm lanes register, and the listing rows it is
 * built from.
 *
 * Both lanes map untrusted gateway JSON onto the same shape, and both must stay
 * assignable to the host's `ProviderModelConfig` for `registerProvider` — so
 * the mapping is declared once here instead of being restated per lane.
 */

import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";

/**
 * The chat variant of the host's model config, with the two fields every lane
 * rewrites (`input`, `cost`) re-declared as the plain literals they are built
 * from, so a row mapping does not have to widen them to satisfy the host, and
 * with the dimensions a row may omit left optional rather than required.
 */
export type LaneChatModelConfig = Omit<
  Extract<ProviderModelConfig, { reasoning: boolean }>,
  "input" | "cost" | "contextWindow" | "maxTokens"
> & {
  /** Lanes advertise text, or text and image. */
  input: ("text" | "image")[];
  /** Per-1M figures, the host's cost convention. */
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /** A row that declares no window still needs host defaults applied. */
  contextWindow?: number;
  maxTokens?: number;
};

/**
 * One listing row as a gateway sends it.
 *
 * The lanes speak different dialects — opencode nests `limit`/`modalities`
 * under capabilities, kilo keeps effort under `top_provider` — and every field
 * is untrusted until a validator runs, so all of them are optional and read
 * through the guards in the mappers.
 */
export interface GatewayRow {
  id?: unknown;
  name?: unknown;
  api?: unknown;
  limit?: unknown;
  modalities?: unknown;
  capabilities?: unknown;
  context_length?: unknown;
  top_provider?: unknown;
  architecture?: unknown;
  isFree?: unknown;
  supported_parameters?: unknown;
  efforts?: unknown;
  vision?: unknown;
  contextWindow?: unknown;
  maxOutput?: unknown;
  reasoning?: unknown;
  [key: string]: unknown;
}

/** The capabilities block a lane declares for a model. */
export interface LaneCapabilities {
  contextWindow?: unknown;
  maxOutput?: unknown;
  efforts?: unknown;
  vision?: unknown;
}

/** The per-model usage-limit block. */
export interface LaneLimit {
  context?: unknown;
  output?: unknown;
}