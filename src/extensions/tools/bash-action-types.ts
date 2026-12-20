/**
 * The bash-action contract: what an action declares and what running it
 * returns. Extracted from bash-actions.ts (Cycle 32) so the executor, the
 * meta commands and the actions themselves (shell, glob) share one source of
 * truth for these types instead of importing them from the entry module.
 */

import type { Theme } from '@earendil-works/pi-coding-agent';

export interface BashAction {
  name: string;
  description: string;
  schema: unknown;
  buildCommand: (args: unknown) => string;
  render?: (result: BashResult, theme: Theme, options?: unknown) => unknown;
  options?: {
    cache?: { ttl: number };
    rateLimit?: { max: number; windowMs: number };
    timeout?: number;
  };
}

export interface BashResult {
  stdout: string;
  stderr: string;
  code: number;
  duration: number;
  cached?: boolean;
}