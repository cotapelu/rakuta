#!/usr/bin/env node
/**
 * Team Manager Impl — Barrel
 *
 * Re-exports from focused modules extracted from the team God Object.
 */

export { AgentTeam } from "./team-manager-impl-core.js";
export type { AgentTeamRuntime, TeamTaskSnapshot, TeamStatus, BootPiclawTeamOptions } from "./team-agent-types.js";
export { MAX_TEAM_SIZE, DEFAULT_MAX_RETRIES, validateOptions, generateTeamId, bootPiclawTeam, startCompletionMonitor, executeTeamTasks } from "./team-boot.js";
export { TeamRegistry } from "./team-manager-impl-registry.js";
