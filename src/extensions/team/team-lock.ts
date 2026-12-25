#!/usr/bin/env node
/**
 * Team Lock - withLock serialization helper.
 * Extracted from team-manager-impl-core.ts (Cycle: God Object burn-down).
 */

import type { AgentTeam } from "./team-agent-types.js";

/** Serialize a mutation against the team. */
export async function withLock<T>(
  team: AgentTeam,
  fn: () => T | Promise<T>
): Promise<T> {
  const run = async (): Promise<T> => {
    team.lockHeld = true;
    try {
      return await fn();
    } finally {
      team.lockHeld = false;
      const next = team.lockQueue.shift();
      if (next) next.resolve();
    }
  };
  if (team.lockHeld) {
    return await new Promise<T>((resolve, reject) => {
      team.lockQueue.push({ resolve: () => resolve(run()), reject });
    });
  }
  return await run();
}
