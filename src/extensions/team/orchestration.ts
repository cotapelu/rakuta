#!/usr/bin/env node
/**
 * Team orchestration (N-6 seam).
 * Đã sửa: executeTeamTasks truyền getRuntime factory vào startAgentLoops,
 * tạo session riêng cho mỗi role nếu cần.
 */

import type { AgentSessionRuntime } from "@earendil-works/pi-coding-agent";
import { AgentTeam, validateOptions } from "./team-manager.js";
import { TeamRegistry } from "./registry.js";
import type { RegisteredTeam } from "./team-types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger('team-orchestration');

const TEAM_ID_RANDOM_SLICE_START = 2;
const TEAM_ID_RANDOM_SLICE_END = 8;
const MONITOR_INTERVAL_MS = 1000;
const TEAM_ID_RANDOM_BASE = 36;

export { validateOptions };

function createTeamBase(team: AgentTeam, roles: string[]): void {
  for (const role of roles) {
    team.agentStatuses.set(role, { currentTaskIndex: null, status: 'idle' });
  }
  team.roles = roles;
  team.size = roles.length;
}

function generateTeamId(): string {
  return `team-${Date.now()}-${Math.random().toString(TEAM_ID_RANDOM_BASE).slice(TEAM_ID_RANDOM_SLICE_START, TEAM_ID_RANDOM_SLICE_END)}`;
}

function normalizeRoles(teamSize: number, teamRoles: string[]): { roles: string[]; allRoles: string[] } {
  const { roles: normalizedRoles } = validateOptions(teamSize, teamRoles);
  const allRoles = ["parent", ...normalizedRoles];
  return { roles: normalizedRoles, allRoles };
}

async function createAndBootTeam(parentRuntime: AgentSessionRuntime, allRoles: string[], agentCwd: string | ((role: string) => string) | undefined): Promise<AgentTeam> {
  const team = new AgentTeam();
  team.setTeamId(generateTeamId());
  createTeamBase(team, allRoles);

  await team.setupChildRuntimes(parentRuntime, agentCwd);
  TeamRegistry.getInstance().register(team.id, team as unknown as RegisteredTeam);

  return team;
}

export async function bootPiclawTeam(
  parentRuntime: AgentSessionRuntime,
  options: {
    teamSize?: number;
    teamRoles?: string[];
    tools?: string[];
    agentCwd?: string | ((role: string) => string);
  } = {}
): Promise<AgentTeam> {
  await Promise.resolve();
  const { allRoles } = normalizeRoles(
    options.teamSize ?? 2,
    Array.isArray(options.teamRoles) ? options.teamRoles : []
  );

  return createAndBootTeam(parentRuntime, allRoles, options.agentCwd);
}

export function startCompletionMonitor(team: AgentTeam): void {
  team.monitorInterval = setInterval(() => {
    team.withLock(() => team.reclaimZombieAgents()).catch((e: unknown) => log.error('Reclaim error:', e));
    team.getTeamStatus().then((status) => {
      if (status.isComplete && status.totalTasks > 0) {
        if (team.monitorInterval) clearInterval(team.monitorInterval);
        team.monitorInterval = null;
        try {
          TeamRegistry.getInstance().resetAutoDisposeTimer(team.id);
        } catch (e: unknown) {
          log.warn('Failed to schedule auto-dispose:', e);
        }
      }
    }).catch((e: unknown) => log.error('Status error:', e));
  }, MONITOR_INTERVAL_MS);
}



