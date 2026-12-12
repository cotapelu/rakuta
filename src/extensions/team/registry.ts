#!/usr/bin/env node
/**
 * The team registry (N-6 seam).
 *
 * Extraction from team-manager.ts: the process-wide registry of live teams and
 * their auto-dispose lifecycle (an idle team is released after five minutes so
 * a crashed run cannot leak agent runtimes forever). The registry is a distinct
 * subject from the AgentTeam runtime it holds.
 */

import type { AgentTeam } from "./team-manager.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger('team-registry');

export class TeamRegistry {
  private static instance: TeamRegistry | null = null;
  private teams: Map<string, AgentTeam> = new Map();
  private locked = false;
  private autoDisposeTimers: Map<string, NodeJS.Timeout> = new Map();
  private readonly AUTO_DISPOSE_DELAY = 5 * 60 * 1000; // 5 minutes

  private constructor() {}

  static getInstance(): TeamRegistry {
    if (!TeamRegistry.instance) {
      TeamRegistry.instance = new TeamRegistry();
    }
    return TeamRegistry.instance;
  }

  register(teamId: string, team: AgentTeam): void {
    this.teams.set(teamId, team);
    log.info(`[TeamRegistry] Registered team ${teamId}`);
  }

  unregister(teamId: string): void {
    this.clearAutoDisposeTimer(teamId);
    this.teams.delete(teamId);
    log.info(`[TeamRegistry] Unregistered team ${teamId}`);
  }

  get(teamId: string): AgentTeam | undefined {
    return this.teams.get(teamId);
  }

  has(teamId: string): boolean {
    return this.teams.has(teamId);
  }

  getAll(): Map<string, AgentTeam> {
    return new Map(this.teams);
  }

  // Reset auto-dispose timer for a team (called on query)
  resetAutoDisposeTimer(teamId: string): void {
    this.clearAutoDisposeTimer(teamId);
    const team = this.teams.get(teamId);
    if (team) {
      const timer = setTimeout(() => {
        void this.autoDisposeTeam(teamId);
      }, this.AUTO_DISPOSE_DELAY).unref?.();
      if (timer) {
        this.autoDisposeTimers.set(teamId, timer);
      }
    }
  }

  private clearAutoDisposeTimer(teamId: string): void {
    const timer = this.autoDisposeTimers.get(teamId);
    if (timer) {
      clearTimeout(timer);
      this.autoDisposeTimers.delete(teamId);
    }
  }

  private async autoDisposeTeam(teamId: string): Promise<void> {
    const team = this.teams.get(teamId);
    if (team) {
      try {
        await team.dispose();
        this.unregister(teamId);
        log.info(`[TeamRegistry] Auto-disposed team ${teamId} after inactivity`);
      } catch (e) {
        log.error(`[TeamRegistry] Failed to auto-dispose team ${teamId}:`, e);
      }
    }
  }

  async waitForTeam(teamId: string, timeoutMs?: number): Promise<boolean> {
    const team = this.teams.get(teamId);
    if (!team) {
      throw new Error(`Team ${teamId} not found in registry`);
    }

    const startTime = Date.now();
    while (true) {
      const status = await team.getTeamStatus();
      if (status.completedTasks === status.totalTasks && status.totalTasks > 0) {
        return true;
      }
      if (timeoutMs && Date.now() - startTime > timeoutMs) {
        return false;
      }
       
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }

  async getTeamStatus(teamId: string): Promise<{
    agents: Array<{ id: string; currentTaskIndex: number | null; status: string }>;
    tasks: Array<{ index: number; assignee: string | null; status: string; result: string }>;
    completedTasks: number;
    totalTasks: number;
  } | null> {
    const team = this.teams.get(teamId);
    if (!team) return null;
    // Reset auto-dispose timer on any query
    this.resetAutoDisposeTimer(teamId);
    return await team.getTeamStatus();
  }
}
