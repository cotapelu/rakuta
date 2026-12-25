#!/usr/bin/env node
/**
 * Team Boot - executeTeamTasks, validateOptions, generateTeamId, bootPiclawTeam.
 * Extracted from team-manager-impl-core.ts (Cycle: God Object burn-down).
 * startCompletionMonitor is re-exported from team-agent-lifecycle.ts.
 */

import type { AgentTeam, TeamUpdateParam } from "./team-agent-types.js";
import { AgentTeam as AgentTeamClass } from "./team-manager-impl-core.js";
import { startCompletionMonitor } from "./team-agent-lifecycle.js";
export { startCompletionMonitor };

export const MAX_TEAM_SIZE = 4;
export const DEFAULT_MAX_RETRIES = 3;
export const TEAM_ID_RADIX = 36;
export const TEAM_ID_RANDOM_SLICE_START = 2;
export const TEAM_ID_RANDOM_SLICE_END = 8;

export function validateOptions(
  _teamSize: number,
  teamRoles: string[]
): { roles: string[]; allRoles: string[]; size: number } {
  const size = Math.max(1, Math.min(_teamSize, MAX_TEAM_SIZE));
  const roles = teamRoles.slice(0, size);
  while (roles.length < size) {
    roles.push(`agent-${roles.length + 1}`);
  }
  return { roles, allRoles: ["parent", ...roles], size };
}

export function generateTeamId(): string {
  return `team-${Date.now()}-${Math.random().toString(TEAM_ID_RADIX).slice(TEAM_ID_RANDOM_SLICE_START, TEAM_ID_RANDOM_SLICE_END)}`;
}

export async function bootPiclawTeam(
  parentRuntime: unknown,
  options: { teamSize?: number; teamRoles?: string[]; agentCwd?: string | ((role: string) => string) } = {}
): Promise<AgentTeam> {
  const teamSize = options.teamSize ?? 2;
  const teamRoles = options.teamRoles ?? [];
  const { roles: normalizedRoles } = validateOptions(teamSize, teamRoles);
  const allRolesWithParent = ["parent", ...normalizedRoles];

  const team = new AgentTeamClass() as unknown as AgentTeam;
  team.setTeamId(generateTeamId());
  team.roles = allRolesWithParent;
  team.size = allRolesWithParent.length;
  team.parentRuntime = parentRuntime;

  for (const role of allRolesWithParent) {
    team.registerRuntime(parentRuntime, role);
  }

  await team.setupChildRuntimes(parentRuntime, options.agentCwd);
  return team;
}

export async function executeTeamTasks(
  team: AgentTeam,
  tasks: string[],
  onUpdate?: (update: TeamUpdateParam) => void,
  _options?: { wait?: boolean; maxTurnsPerAgent?: number }
): Promise<AgentTeam> {
  team.setOnUpdate(onUpdate);
  initializeTeamTasks(team, tasks);
  const roleToRuntime = buildRoleToRuntimeMap(team);
  const childRoles = team.roles.filter((r) => r !== 'parent');
  team.startAgentLoops(childRoles, (role) => roleToRuntime.get(role));
  startCompletionMonitor(team);

  try {
    if (_options?.wait && team.childPromises.length > 0) {
      await Promise.all(team.childPromises);
    }
    sendCompletionUpdate(team, onUpdate);
    return team;
  } finally {
    clearMonitorInterval(team);
  }
}

function initializeTeamTasks(team: AgentTeam, tasks: string[]): void {
  const taskOwns = new Map<number, string[]>();
  for (let i = 0; i < tasks.length; i++) {
    taskOwns.set(i, []);
  }
  team.initialize(tasks, taskOwns);
}

function buildRoleToRuntimeMap(team: AgentTeam): Map<string, unknown> {
  const roleToRuntime = new Map<string, unknown>();
  for (const [idx, role] of team.roles.entries()) {
    roleToRuntime.set(role, team.runtimes[idx]);
  }
  return roleToRuntime;
}

function sendCompletionUpdate(team: AgentTeam, onUpdate?: (update: TeamUpdateParam) => void): void {
  try {
    const summary = team.getContext().getTeamSummary();
    onUpdate?.(
      team.createUpdate(
        `Team execution complete: ${summary.completedTasks}/${summary.totalTasks} tasks done`,
        { completed: summary.completedTasks, total: summary.totalTasks }
      )
    );
  } catch (e: unknown) {
    process.stderr.write(
      `Failed to send immediate start update: ${e instanceof Error ? e.message : String(e)}\n`
    );
  }
}

function clearMonitorInterval(team: AgentTeam): void {
  if (team.monitorInterval) {
    clearInterval(team.monitorInterval);
    team.monitorInterval = null;
  }
}
