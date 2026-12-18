export class AgentTeam {
  agentStatuses = new Map();
  roles: any[] = [];
  size = 0;
  id = '';
  monitorInterval: any = null;
  childPromises: any[] = [];
  setTeamId(_id: string): void {}
  setupChildRuntimes(_team: any, _agentCwd: any): void {}
  withLock(_fn: () => any): any { return null; }
  reclaimZombieAgents(): void {}
  getTeamStatus(): any { return { isComplete: false, totalTasks: 0 }; }
  createUpdate(..._args: any[]): any { return {}; }
  setOnUpdate(..._args: any[]): void {}
  initialize(..._args: any[]): void {}
  startAgentLoops(..._args: any[]): void {}
  claimTask(..._args: any[]): any { return null; }
  tasks: any[] = [];
  getMyCurrentTask(..._args: any[]): any { return null; }
  releaseTask(..._args: any[]): boolean { return true; }
  completeTask(..._args: any[]): void {}
  workspaceRead(..._args: any[]): any { return null; }
  workspaceWrite(..._args: any[]): void {}
  publishMessage(..._args: any[]): void {}
  getMessages(..._args: any[]): any[] { return []; }
}

export type AgentTeamRuntime = any;
export type TeamTaskSnapshot = any;
export type TeamStatus = any;
export type BootPiclawTeamOptions = any;
export const MAX_TEAM_SIZE = 10;
export const DEFAULT_MAX_RETRIES = 3;
export function validateOptions(_teamSize: number, _teamRoles: string[]): { roles: string[]; allRoles: string[] } {
  return { roles: _teamRoles, allRoles: ["parent", ..._teamRoles] };
}
export function generateTeamId(): string { return 'team-1'; }
export function bootPiclawTeam(..._args: any[]): any { return null; }
export function startCompletionMonitor(..._args: any[]): void {}
export function executeTeamTasks(..._args: any[]): any { return null; }
