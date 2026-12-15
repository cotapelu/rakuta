#!/usr/bin/env node
/**
 * Team type contracts shared across the team module.
 *
 * Import-free on purpose: a type module that other team modules import must not
 * drag an implementation with it, or the module graph grows cycles around what
 * should be a pure contract. The team-registry ↔ team-manager cycle (Cycle 35)
 * ran through exactly one such type-only import.
 */

/** A task as a team's progress snapshot reports it (mirrors `TeamTaskSnapshot`). */
export type TeamRegistryTask = {
  index: number;
  assignee: string | null;
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  result: string;
  retryCount: number;
  retryAvailableAt?: number;
};

/**
 * A team's status as the registry reports it: the read-only subset of the team's
 * own status that cross-module consumers actually read (the registry's
 * completion check and the team widget's task/agent census).
 */
export type TeamRegistryStatus = {
  agents: Array<{ id: string; currentTaskIndex: number | null; status: string }>;
  tasks: TeamRegistryTask[];
  completedTasks: number;
  failedTasks: number;
  pendingTasks: number;
  totalTasks: number;
  isComplete: boolean;
};

/**
 * The lifecycle + status surface a live team exposes to the registry — a
 * read-only facade (§6 cross-module): the registry never calls into a team
 * except through this, so the boundary stays one-directional.
 */
export interface RegisteredTeam {
  dispose: () => Promise<void>;
  getTeamStatus: () => Promise<TeamRegistryStatus>;
}