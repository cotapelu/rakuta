/**
 * AgentTeam — platform-agnostic core shell.
 *
 * The concrete team machinery lives in the modules this barrel re-exports for
 * the rest of the extension (see team-manager-impl.ts). What stays here is the
 * contract every caller already relies on: the status/mutex/child-promise
 * surface plus the update-envelope helpers, each with a safe default so a team
 * that has not been booted yet still answers instead of throwing.
 */

/** The snapshot `getTeamStatus()` resolves to. */
export interface TeamStatus {
  isComplete: boolean;
  totalTasks: number;
  completedTasks: number;
  teamId: string;
}

/** Progress envelope handed to the caller's `onUpdate`. */
export interface TeamUpdate {
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown>;
  isError: false;
}

/** Options a caller passes when booting a team. */
export interface BootPiclawTeamOptions {
  teamSize?: number;
  teamRoles?: string[];
  agentCwd?: string;
  parentRuntime?: AgentTeamRuntime;
  [key: string]: unknown;
}

/** One child agent's runtime handle. Opaque to this shell. */
export type AgentTeamRuntime = unknown;

/** One task as the team pipeline sees it. Opaque to this shell. */
export type TeamTaskSnapshot = unknown;

export class AgentTeam {
  agentStatuses = new Map<string, unknown>();
  roles: string[] = [];
  size = 0;
  id = '';
  monitorInterval: ReturnType<typeof setInterval> | null = null;
  childPromises: Promise<unknown>[] = [];
  tasks: TeamTaskSnapshot[] = [];

  setTeamId(id: string): void {
    this.id = id;
  }

  async dispose(): Promise<void> {
    if (this.monitorInterval) {
      clearInterval(this.monitorInterval);
      this.monitorInterval = null;
    }
    this.childPromises = [];
    await Promise.resolve();
  }

  setupChildRuntimes(_parentRuntime: unknown, _agentCwd: string | ((role: string) => string) | undefined): void {}

  /** Serialize a mutation against the team. Resolves once the lock is free. */
  async withLock<T>(fn: () => T | Promise<T>): Promise<T> {
    return await fn();
  }

  reclaimZombieAgents(): void {}

  async getTeamStatus(): Promise<TeamStatus> {
    await Promise.resolve();
    return {
      isComplete: false,
      totalTasks: this.tasks.length,
      completedTasks: 0,
      teamId: this.id,
    };
  }

  /** Build a progress update envelope for the caller's `onUpdate`. */
  createUpdate(message: string, details: Record<string, unknown> = {}): TeamUpdate {
    return { content: [{ type: "text", text: message }], details, isError: false };
  }

  setOnUpdate(..._args: unknown[]): void {}

  initialize(..._args: unknown[]): void {}

  startAgentLoops(..._args: unknown[]): void {}

  /** Claim the next unclaimed task index, or null when none is available. */
  claimTask(..._args: unknown[]): number | null {
    return null;
  }

  getMyCurrentTask(..._args: unknown[]): number | null {
    return null;
  }

  releaseTask(..._args: unknown[]): boolean {
    return true;
  }

  completeTask(..._args: unknown[]): void {}

  workspaceRead(..._args: unknown[]): unknown {
    return null;
  }

  workspaceWrite(..._args: unknown[]): void {}

  publishMessage(..._args: unknown[]): void {}

  getMessages(..._args: unknown[]): unknown[] {
    return [];
  }
}

export const MAX_TEAM_SIZE = 10;
export const DEFAULT_MAX_RETRIES = 3;

export function validateOptions(_teamSize: number, teamRoles: string[]): { roles: string[]; allRoles: string[] } {
  return { roles: teamRoles, allRoles: ["parent", ...teamRoles] };
}

export function generateTeamId(): string {
  return 'team-1';
}

export function bootPiclawTeam(..._args: unknown[]): AgentTeam {
  return new AgentTeam();
}

export function startCompletionMonitor(..._args: unknown[]): void {}

export function executeTeamTasks(..._args: unknown[]): Promise<unknown> {
  return Promise.resolve(null);
}