#!/usr/bin/env node
/**
 * Team Agent Lifecycle - dispose, setupChildRuntimes, registerRuntime, setTeamId,
 * computeAgentCwd, computeAgentPaths, startCompletionMonitor.
 * Extracted from team-manager-impl-core.ts (Cycle: God Object burn-down).
 */

import { join } from "node:path";
import type { AgentTeam, AgentTeamRuntime } from "./team-agent-types.js";
import { TeamRegistry } from "./team-registry.js";

const MONITOR_INTERVAL_MS = 1000;

/** Dispose all child runtimes, abort loops, clear monitor interval. */
export async function disposeTeam(team: AgentTeam): Promise<void> {
  abortAllLoops(team);
  await disposeAllRuntimes(team);
  team.runtimes = [];
  clearMonitorInterval(team);
  resetTeamSubModules(team);
  team.disposed = true;
  await Promise.resolve();
}

function abortAllLoops(team: AgentTeam): void {
  for (const [, controller] of team.childControllers) {
    controller.abort();
  }
  team.childControllers.clear();
}

async function disposeAllRuntimes(team: AgentTeam): Promise<void> {
  for (const child of team.runtimes) {
    if (typeof (child as { dispose?: () => unknown }).dispose === "function") {
      await (child as { dispose: () => Promise<unknown> }).dispose();
    }
  }
}

function clearMonitorInterval(team: AgentTeam): void {
  if (team.monitorInterval) {
    clearInterval(team.monitorInterval);
    team.monitorInterval = null;
  }
}

function resetTeamSubModules(team: AgentTeam): void {
  team.childPromises = [];
  team.taskStatusMap.clear();
  team.taskOwns.clear();
}

/** Register a runtime for a role, keyed by session id. */
export function registerRuntime(
  team: AgentTeam,
  runtime: AgentTeamRuntime,
  role: string
): void {
  const sessionId = (runtime as { session?: { sessionId?: unknown } } | undefined)?.session?.sessionId ?? role;
  const sessionIdStr = typeof sessionId === 'string' ? sessionId : JSON.stringify(sessionId);
  team.agentMonitor.registerAgent(sessionIdStr, role);
  if (!team.roles.includes(role)) {
    team.roles.push(role);
  }
  team.roleByAgentId.set(sessionIdStr, role);
  const session = (runtime as { session?: { subscribe?: unknown } } | undefined)?.session;
  const subscribe = session?.subscribe as (() => void) | undefined;
  if (subscribe) {
    subscribe();
  }
}

/** Set team id. */
export function setTeamId(team: AgentTeam, id: string): void {
  team.id = id;
}

/** Setup child runtimes for each role. Populates team.runtimes array. */
export async function setupChildRuntimes(
  team: AgentTeam,
  parentRuntime: unknown,
  agentCwd: string | ((role: string) => string) | undefined
): Promise<void> {
  if (team.disposed) throw new Error('Team disposed');
  if (team.roles.length === 0) throw new Error('No agent roles defined');
  team.runtimes = [];
  const parentSession = (parentRuntime as { session?: { sessionFile?: unknown } } | undefined)?.session?.sessionFile;
  for (const role of team.roles) {
    if (role === 'parent') continue;
    const child = await createChildSession(team, parentRuntime, agentCwd, role, parentSession);
    team.registerRuntime(child, role);
    team.runtimes.push(child ?? { cwd: computeAgentCwd(agentCwd, role, process.cwd()), agentDir: '/agent', role });
  }
  await Promise.resolve();
}

async function createChildSession(
  team: AgentTeam,
  parentRuntime: unknown,
  agentCwd: string | ((role: string) => string) | undefined,
  role: string,
  parentSession: unknown
): Promise<unknown> {
  const cwd = computeAgentCwd(agentCwd, role, process.cwd());
  const paths = computeAgentPaths(team, agentCwd, role, { cwd, agentDir: cwd });
  const newSession = (parentRuntime as { newSession?: unknown } | undefined)?.newSession;
  if (typeof newSession !== 'function') return undefined;
  const child = await (newSession as (opts: { cwd: string; agentDir: string; parentSession?: unknown }) => Promise<unknown>)({ cwd, agentDir: paths.agentSessionDir, parentSession });
  if (child && typeof child === 'object' && 'session' in child && child.session) {
    const session = child.session as { subscribe?: unknown } | undefined;
    const subscribe = session?.subscribe as ((evt: unknown) => void) | undefined;
    if (subscribe) {
      subscribe((event: unknown) => {
        void team.handleAgentEvent(role, event);
      });
    }
  }
  return child;
}

/** Compute agent cwd for a role. */
export function computeAgentCwd(
  resolver: string | ((role: string) => string) | undefined,
  role: string,
  parentCwd: string
): string {
  if (typeof resolver === "function") {
    const cwd = resolver(role);
    if (typeof cwd !== 'string' || cwd === '') {
      throw new Error(`agentCwd is undefined for role ${role}`);
    }
    return cwd;
  }
  if (resolver !== undefined) {
    return resolver;
  }
  return parentCwd;
}

/** Compute agent paths (cwd + session dir) for a role. */
export function computeAgentPaths(
  team: AgentTeam,
  agentCwd: string | ((role: string) => string) | undefined,
  role: string,
  runtime: unknown
): { agentSessionDir: string; agentCwd: string } {
  const agentCwdResolved = computeAgentCwd(
    agentCwd,
    role,
    (runtime as { cwd?: string } | undefined)?.cwd ?? process.cwd()
  );
  const agentSessionDir = join(
    (runtime as { agentDir?: string } | undefined)?.agentDir ?? "/agent",
    "teams",
    team.id,
    role
  );
  return { agentSessionDir, agentCwd: agentCwdResolved };
}

/** Start the completion monitor interval (reclaim zombie agents + get team status). */
export function startCompletionMonitor(team: AgentTeam): void {
  team.monitorInterval = setInterval(() => {
    void runMonitorTick(team);
  }, MONITOR_INTERVAL_MS);
}

/** Một tick của completion monitor. Toàn bộ logic bọc try/catch nên không reject. */
async function runMonitorTick(team: AgentTeam): Promise<void> {
  try {
    await team.withLock(() => team.reclaimZombieAgents());
  } catch (e: unknown) {
    process.stderr.write(`Reclaim error: ${e instanceof Error ? e.message : String(e)}\n`);
  }
  try {
    const status = await team.getTeamStatus();
    if (status.isComplete && status.totalTasks > 0) {
      clearMonitorInterval(team);
      try {
        TeamRegistry.getInstance().resetAutoDisposeTimer(team.id);
      } catch (e2: unknown) {
        process.stderr.write(
          `Failed to schedule auto-dispose: ${e2 instanceof Error ? e2.message : String(e2)}\n`
        );
      }
    }
  } catch (e: unknown) {
    process.stderr.write(`Status error: ${e instanceof Error ? e.message : String(e)}\n`);
  }
}
