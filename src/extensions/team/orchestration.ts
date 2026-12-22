#!/usr/bin/env node
/**
 * Team orchestration (N-6 seam).
 *
 * Extraction from team-manager.ts: the run-level operations that sit ABOVE the
 * AgentTeam runtime — building a team from roles, booting the piclaw team,
 * driving a task batch to completion, and the completion monitor that reports
 * progress back to the caller. These coordinate a team; they are not part of
 * the team's own state machine.
 */

import type { AgentToolResult, AgentSessionRuntime } from "@earendil-works/pi-coding-agent";
// Value imports: this module sits ABOVE the team runtime, and the cycle with
// team-manager.ts resolves at call time (both sides use each other's bindings
// only inside function bodies).
import { AgentTeam, validateOptions } from "./team-manager.js";
import { TeamRegistry } from "./registry.js";
import type { RegisteredTeam } from "./team-types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger('team-orchestration');

const TEAM_ID_RANDOM_SLICE_START = 2;
const TEAM_ID_RANDOM_SLICE_END = 8;
const MONITOR_INTERVAL_MS = 1000;

export { validateOptions };


function createTeamBase(team: AgentTeam, roles: string[]): void {
  for (const role of roles) {
    team.agentStatuses.set(role, { currentTaskIndex: null, status: 'idle' });
  }
  team.roles = roles;
  team.size = roles.length;
}

function generateTeamId(): string {
  // eslint-disable-next-line no-magic-numbers
  return `team-${Date.now()}-${Math.random().toString(36).slice(TEAM_ID_RANDOM_SLICE_START, TEAM_ID_RANDOM_SLICE_END)}`;
}

function normalizeRoles(teamSize: number, teamRoles: string[]): { roles: string[]; allRoles: string[] } {
  const { roles: normalizedRoles } = validateOptions(teamSize, teamRoles);
  const allRoles = ["parent", ...normalizedRoles];
  return { roles: normalizedRoles, allRoles };
}

function createAndBootTeam(parentRuntime: AgentSessionRuntime, allRoles: string[], agentCwd: string | ((role: string) => string) | undefined): AgentTeam {
  const team = new AgentTeam();
  team.setTeamId(generateTeamId());
  createTeamBase(team, allRoles);

  team.setupChildRuntimes(parentRuntime, agentCwd);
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

function sendImmediateStartUpdate(team: AgentTeam, onUpdate?: (update: AgentToolResult<unknown>) => void, tasks?: string[]): void {
  onUpdate?.(team.createUpdate(
    `✅ Team started (teamId: ${team.id}). Progress updates will follow.`,
    { teamId: team.id, agentCount: team.roles.length, totalTasks: tasks?.length ?? 0 }
  ));
}

async function sendCompletionUpdate(team: AgentTeam, onUpdate?: (update: AgentToolResult<unknown>) => void): Promise<void> {
  const finalStatus = await team.getTeamStatus();
  onUpdate?.(team.createUpdate(
    `🎉 Team execution complete: ${finalStatus.completedTasks}/${finalStatus.totalTasks} tasks done`,
    { completed: finalStatus.completedTasks, total: finalStatus.totalTasks }
  ));
}

async function waitForChildPromises(team: AgentTeam): Promise<void> {
  try {
    await Promise.all(team.childPromises);
  } finally {
    if (team.monitorInterval) {
      clearInterval(team.monitorInterval);
      team.monitorInterval = null;
    }
  }
}

export async function executeTeamTasks(
  team: AgentTeam,
  tasks: string[],
  onUpdate?: (update: AgentToolResult<unknown>) => void,
  _options?: { wait?: boolean; maxTurnsPerAgent?: number }
): Promise<AgentTeam> {
  team.setOnUpdate(onUpdate);
  team.initialize(tasks);
  team.startAgentLoops();
  startCompletionMonitor(team);

  if (_options?.wait) {
    await waitForChildPromises(team);
    await sendCompletionUpdate(team, onUpdate);
  } else {
    sendImmediateStartUpdate(team, onUpdate, tasks);
  }
  return team;
}


