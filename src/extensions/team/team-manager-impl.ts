#!/usr/bin/env node
/**
 * Team Manager Impl — Barrel
 *
 * Re-exports from focused modules extracted from team-manager-impl.ts (Cycle: God Object burn-down).
 */

export { AgentTeam } from "./team-manager-impl-core.js";
export type { AgentTeamRuntime, TeamTaskSnapshot, TeamStatus, BootPiclawTeamOptions } from "./team-manager-impl-core.js";
export { MAX_TEAM_SIZE, DEFAULT_MAX_RETRIES, validateOptions, generateTeamId, bootPiclawTeam, startCompletionMonitor, executeTeamTasks } from "./team-manager-impl-core.js";
export { TeamRegistry } from "./team-manager-impl-registry.js";
