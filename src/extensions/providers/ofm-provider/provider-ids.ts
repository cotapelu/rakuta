/**
 * Single source of truth for OFM lane provider IDs.
 *
 * These two string constants used to live in `kilo.ts` and `opencode.ts`,
 * which forced `saver-stats.ts` to import from both lanes to build its
 * per-provider readings loop — and since both lanes import `recordSavings`
 * from `saver-stats.ts`, that was a module cycle. This module imports
 * nothing, so every lane, the stats reader, and the aggregators can share
 * the IDs without any dependency direction between them.
 *
 * @module pi-extension/provider-ids.js
 */

/** Lane ID for the Kilo provider. */
export const KILO_PROVIDER_ID = 'ofm-kilo'

/** Lane ID for the OpenCode provider. */
export const OPENCODE_PROVIDER_ID = 'ofm-opencode'

/** Every OFM lane ID, in canonical listing order. */
export const ALL_PROVIDER_IDS = [KILO_PROVIDER_ID, OPENCODE_PROVIDER_ID] as const