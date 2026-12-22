/**
 * The team registry: the process-wide store of live teams, with the
 * inactivity auto-dispose timers. Extracted from team-manager.ts (Cycle 32,
 * P0 God Object burn-down).
 *
 * The boundary is one-directional through a read-only facade
 * (`RegisteredTeam` in team-types.ts, which imports nothing): the registry
 * never calls into a team except through that surface, and team-manager.ts
 * re-exports the class so the existing import paths hold.
 */

import type { RegisteredTeam, TeamRegistryStatus } from "./team-types.js";
import { logger } from "../utils/logger.js";

export class TeamRegistry {
  private static instance: TeamRegistry | null = null;
  private teams: Map<string, RegisteredTeam> = new Map();
  private autoDisposeTimers: Map<string, NodeJS.Timeout> = new Map();
  private readonly AUTO_DISPOSE_DELAY = 5 * 60 * 1000; // 5 minutes
  // eslint-disable-next-line no-magic-numbers
  private readonly AUTO_DISPOSE_POLL_INTERVAL = 200; // ms

  private constructor() {}

  static getInstance(): TeamRegistry {
    TeamRegistry.instance ??= new TeamRegistry();
    return TeamRegistry.instance;
  }

  register(teamId: string, team: RegisteredTeam): void {
    this.teams.set(teamId, team);
    logger.info(`Registered team ${teamId}`);
  }

  unregister(teamId: string): void {
    this.clearAutoDisposeTimer(teamId);
    this.teams.delete(teamId);
    logger.info(`Unregistered team ${teamId}`);
  }

  get(teamId: string): RegisteredTeam | undefined {
    return this.teams.get(teamId);
  }

  has(teamId: string): boolean {
    return this.teams.has(teamId);
  }

  getAll(): Map<string, RegisteredTeam> {
    return new Map(this.teams);
  }

  // Reset auto-dispose timer for a team (called on query)
  resetAutoDisposeTimer(teamId: string): void {
    this.clearAutoDisposeTimer(teamId);
    const team = this.teams.get(teamId);
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- team nullish guard intentional
    if (team) {
      const timer = setTimeout(() => {
        // Timer-driven cleanup: already late by definition, so a rejection here
        // has nothing to report to and must not escape the timer callback.
        void this.autoDisposeTeam(teamId).catch((err) => {
          logger.warn(`auto-dispose failed for team ${teamId}: ${err instanceof Error ? err.message : String(err)}`);
        });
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
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- team nullish guard intentional
    if (team) {
      try {
        await team.dispose();
        this.unregister(teamId);
        logger.info(`Auto-disposed team ${teamId} after inactivity`);
      } catch (e) {
        logger.error(`[TeamRegistry] Failed to auto-dispose team ${teamId}:`, e);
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

      await new Promise(resolve => setTimeout(resolve, this.AUTO_DISPOSE_POLL_INTERVAL));
    }
  }

  async getTeamStatus(teamId: string): Promise<TeamRegistryStatus | null> {
    const team = this.teams.get(teamId);
    if (!team) return null;
    // Reset auto-dispose timer on any query
    this.resetAutoDisposeTimer(teamId);
    return await team.getTeamStatus();
  }
}