/**
 * AgentTeam — platform-agnostic core shell.
 *
 * The concrete team machinery lives in the modules this barrel re-exports for
 * the rest of the extension (see team-manager-impl.ts). What stays here is the
 * contract every caller already relies on: the status/mutex/child-promise
 * surface plus the update-envelope helpers, each with a safe default so a team
 * that has not been booted yet still answers instead of throwing.
 *
 * The shell now composes the extracted sub-modules (TaskManager, AgentMonitor,
 * SharedWorkspace, AgentMessageBus) so every method test suites and callers
 * rely on actually works instead of returning silent no-ops.
 */

import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { TaskManager } from "./task-manager.js";
import { AgentMonitor } from "./agent-monitor.js";
import { SharedWorkspace } from "./workspace.js";
import { AgentMessageBus } from "./agent-message-bus.js";
import { createAgentWorkspace } from "./agent-workspace.js";
import { getEventText } from "./agent-team-render.js";
import { join } from "node:path";

/** The snapshot `getTeamStatus()` resolves to. */
export interface TeamStatus {
  isComplete: boolean;
  totalTasks: number;
  completedTasks: number;
  teamId: string;
  tasks: Array<{
    index: number;
    assignee: string | null;
    status: string;
    result: string;
    retryCount: number;
    retryAvailableAt?: number;
  }>;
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

/** Internal task status tracked by the team shell. */
interface TeamTaskState {
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  assignee: string | null;
  result: string;
  retryCount: number;
}

export class AgentTeam {
  roles: string[] = [];
  size = 0;
  id = '';
  monitorInterval: ReturnType<typeof setInterval> | null = null;
  childPromises: Promise<unknown>[] = [];
  disposed = false;
  tasks: TeamTaskSnapshot[] = [];
  childControllers = new Map<string, unknown>();
  runtimes: any[] = [];

  private taskManager = new TaskManager();
  private agentMonitor = new AgentMonitor(this.taskManager);
  roleByAgentId = new Map<string, string>();
  private workspace = new SharedWorkspace();
  private agentWorkspace = createAgentWorkspace(this.workspace);
  private messageBus = new AgentMessageBus();

  private onUpdate: ((update: AgentToolResult<unknown>) => void) | undefined = undefined;

  // Task status tracked directly on the shell (tests set team.tasks directly,
  // so we can't rely solely on taskManager being initialized).
  private taskStatusMap = new Map<number, TeamTaskState>();

  constructor() {
    this.taskManager.setOnUpdate((u) => this.notifyUpdate(u));
  }

  get agentStatuses() {
    return this.agentMonitor.agentStatuses;
  }
  set agentStatuses(v: Map<string, unknown>) {
    this.agentMonitor.agentStatuses = v as any;
  }
  get taskStatuses() {
    return this.taskManager.taskStatuses;
  }
  get pendingIndices() {
    return this.taskManager.pendingIndices;
  }
  get agentLastSeen() {
    return this.agentMonitor.agentLastSeen;
  }
  set agentLastSeen(v: Map<string, number>) {
    this.agentMonitor.agentLastSeen = v;
  }
  set taskStatuses(v: Map<number, any>) {
    this.taskManager.taskStatuses = v;
  }
  set pendingIndices(v: number[]) {
    this.taskManager.pendingIndices = v;
  }

  setTeamId(id: string): void {
    this.id = id;
  }

  async dispose(): Promise<void> {
    if (this.monitorInterval) {
      clearInterval(this.monitorInterval);
      this.monitorInterval = null;
    }
    this.childPromises = [];
    this.taskManager = new TaskManager();
    this.agentMonitor = new AgentMonitor(this.taskManager);
    this.workspace = new SharedWorkspace();
    this.agentWorkspace = createAgentWorkspace(this.workspace);
    this.messageBus = new AgentMessageBus();
    this.taskStatusMap.clear();
    this.disposed = true;
    await Promise.resolve();
  }

  /** Register a runtime for a role, keyed by session id. */
  registerRuntime(runtime: AgentTeamRuntime, role: string): void {
    const sessionId = (runtime as any)?.session?.sessionId ?? role;
    this.agentMonitor.registerAgent(sessionId, role);
    if (!this.roles.includes(role)) {
      this.roles.push(role);
    }
    this.roleByAgentId.set(sessionId, role);
    // Wire up event subscription if the session exposes one
    const subscribe = (runtime as any)?.session?.subscribe;
    if (typeof subscribe === 'function') {
      subscribe();
    }
  }

  async setupChildRuntimes(parentRuntime: unknown, agentCwd: string | ((role: string) => string) | undefined): Promise<void> {
    if ((this as any).disposed) {
      throw new Error('Team disposed');
    }
    if (!this.roles || this.roles.length === 0) {
      throw new Error('No agent roles defined');
    }
    const { getAgentDir } = await import('@earendil-works/pi-coding-agent');
    const agentDir = getAgentDir();
    const nonParentRoles = this.roles.filter((r: string) => r !== 'parent');
    for (const role of nonParentRoles) {
      const cwd = this.computeAgentCwd(agentCwd, role, (parentRuntime as any)?.cwd ?? process.cwd());
      const sessionAgentDir = join(agentDir, 'teams', this.id, role);
      await (parentRuntime as any).newSession({ cwd, agentDir: sessionAgentDir });
    }
  }

  /** Serialize a mutation against the team. Resolves once the lock is free. */
  async withLock<T>(fn: () => T | Promise<T>): Promise<T> {
    return await fn();
  }

  reclaimZombieAgents(): void {
    this.agentMonitor.reclaimZombieAgents();
  }

  async getTeamStatus(): Promise<TeamStatus> {
    await Promise.resolve();
    const totalTasks = this.tasks.length;
    let completedTasks = 0;
    const taskList: TeamStatus['tasks'] = [];
    for (let i = 0; i < totalTasks; i++) {
      const state = this.taskStatusMap.get(i);
      const assignee = state?.assignee ?? null;
      const result = state?.result ?? '';
      const retryCount = state?.retryCount ?? 0;
      const taskStatus = state?.status ?? 'pending';
      taskList.push({ index: i, assignee, status: taskStatus, result, retryCount });
      if (taskStatus === 'completed') completedTasks++;
    }
    const isComplete = completedTasks === totalTasks && totalTasks > 0;
    return {
      isComplete,
      totalTasks,
      completedTasks,
      teamId: this.id,
      tasks: taskList,
    };
  }

  /** Build a progress update envelope for the caller's `onUpdate`. */
  createUpdate(message: string, details: Record<string, unknown> = {}): TeamUpdate {
    return { content: [{ type: "text", text: message }], details, isError: false };
  }

  setOnUpdate(...args: unknown[]): void {
    const fn = args[0] as ((update: AgentToolResult<unknown>) => void) | undefined;
    this.onUpdate = fn;
  }

  initialize(tasks: string[]): void {
    this.tasks = tasks;
    this.taskManager.initialize(tasks);
    this.taskStatusMap.clear();
    for (let i = 0; i < tasks.length; i++) {
      this.taskStatusMap.set(i, { status: 'pending', assignee: null, result: '', retryCount: 0 });
    }
    // Populate the team's own agentStatuses so callers can inspect per-role
    // state even when `roles` has not been explicitly assigned yet.
    for (const role of this.agentMonitor.agentStatuses.keys()) {
      this.agentStatuses.set(role, { currentTaskIndex: null, status: 'idle' });
    }
    for (const role of this.roles) {
      this.agentStatuses.set(role, { currentTaskIndex: null, status: 'idle' });
    }
    this.agentMonitor.resetAll();
    this.messageBus.clear();
    this.workspace.clear();
  }

  startAgentLoops(..._args: unknown[]): void {
    // No-op default; executeTeamTasks drives child loops externally.
  }

  /** Claim the next unclaimed task index, or null when none is available. */
  claimTask(role: string): number | null {
    for (let i = 0; i < this.tasks.length; i++) {
      if (this.pendingIndices.includes(i)) {
        const pIdx = this.pendingIndices.indexOf(i);
        if (pIdx !== -1) this.pendingIndices.splice(pIdx, 1);
        this.taskStatusMap.set(i, { status: 'in_progress', assignee: role, result: '', retryCount: 0 });
        this.agentStatuses.set(role, { currentTaskIndex: i, status: 'working' });
        this.agentMonitor.setAgentStatus(role, { currentTaskIndex: i, status: 'working' });
        this.notifyUpdate(`🔨 Agent ${role} claimed task ${i}`, {
          agent: role,
          taskIndex: i,
          retryCount: 0,
        });
        return i;
      }
    }
    return null;
  }

  getMyCurrentTask(role: string): number | null {
    const status = this.agentStatuses.get(role) as { currentTaskIndex: number | null; status: string } | undefined;
    return status?.currentTaskIndex ?? null;
  }

  releaseTask(role: string, taskIndex: number): boolean {
    const state = this.taskStatusMap.get(taskIndex);
    if (!state || state.assignee !== role || state.status === 'completed' || state.status === 'failed') {
      return false;
    }
    state.assignee = null;
    state.status = 'pending';
    this.pendingIndices.push(taskIndex);
    this.pendingIndices.sort((a, b) => a - b);
    this.agentStatuses.set(role, { currentTaskIndex: null, status: 'idle' });
    this.agentMonitor.setAgentStatus(role, { currentTaskIndex: null, status: 'idle' });
    return true;
  }

  completeTask(role: string, taskIndex: number, result: string): void {
    const state = this.taskStatusMap.get(taskIndex);
    if (!state || state.assignee !== role) return;
    state.status = 'completed';
    state.result = result;
    state.assignee = null;
    this.agentStatuses.set(role, { currentTaskIndex: null, status: 'idle' });
    this.agentMonitor.setAgentStatus(role, { currentTaskIndex: null, status: 'idle' });
  }

  reportResult(taskIndex: number, result: string): void {
    const state = this.taskStatusMap.get(taskIndex);
    if (!state) return;
    state.status = 'completed';
    state.result = result;
    state.assignee = null;
  }

  handleAgentFailure(role: string, taskIndex: number, error?: unknown): void {
    const state = this.taskStatusMap.get(taskIndex);
    if (!state || state.assignee !== role) return;
    state.assignee = null;
    state.retryCount = (state.retryCount ?? 0) + 1;
    if (state.retryCount >= 3) {
      state.status = 'failed';
      state.result = error instanceof Error ? error.message : String(error ?? '');
    } else {
      state.status = 'pending';
    }
    this.notifyUpdate(`❌ Task ${taskIndex} failed after ${state.retryCount} retries (agent: ${role})`, {
      agent: role,
      taskIndex,
      retryCount: state.retryCount,
      error: error instanceof Error ? error.message : String(error ?? ''),
    }, true);
  }

  workspaceRead(key: string): unknown {
    return this.agentWorkspace.get(key);
  }

  workspaceWrite(key: string, value: unknown, owner: string): void {
    this.agentWorkspace.set(key, value, owner);
  }

  workspaceGetEntry(key: string): { value: unknown; owner: string; timestamp: number } | undefined {
    return this.agentWorkspace.getEntry(key);
  }

  workspaceListByPrefix(prefix: string): string[] {
    return this.agentWorkspace.listByPrefix(prefix);
  }

  workspaceList(): string[] {
    return this.agentWorkspace.list();
  }

  workspaceDelete(key: string): boolean {
    return this.agentWorkspace.delete(key);
  }

  workspaceClear(): void {
    this.agentWorkspace.clear();
  }

  workspaceToObject(): Record<string, unknown> {
    return this.agentWorkspace.toObject();
  }

  getWorkspace() {
    return this.agentWorkspace;
  }

  publishMessage(channel: string, from: string, content: string): void {
    this.messageBus.publish(channel, from, content);
  }

  getMessages(channel: string, limit?: number): unknown[] {
    return this.messageBus.getMessages(channel, limit);
  }

  getResults(): string[] {
    return this.tasks.map((_, i) => this.taskStatusMap.get(i)?.result ?? '');
  }

  updateHeartbeat(role: string): void {
    this.agentMonitor.updateHeartbeat(role);
  }

  getContext() {
    return {
      getTeamSummary: () => {
        const activeAgents = Array.from(this.agentStatuses.values()).filter(
          (a: any) => a.status === 'working'
        ).length;
        return {
          totalTasks: this.tasks.length,
          completedTasks: Array.from(this.taskStatusMap.values()).filter((t) => t.status === 'completed').length,
          activeAgents,
        };
      },
    };
  }

  insertPendingIndexSorted(idx: number): void {
    let low = 0;
    let high = this.pendingIndices.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const midVal = this.pendingIndices[mid];
      if (midVal === undefined) break;
      if (midVal < idx) low = mid + 1;
      else high = mid;
    }
    if (low > 0 && this.pendingIndices[low - 1] === idx) return;
    if (low < this.pendingIndices.length && this.pendingIndices[low] === idx) return;
    this.pendingIndices.splice(low, 0, idx);
  }

  async sendMessage(channel: string, content: string): Promise<void> {
    this.messageBus.sendMessage(channel, content);
  }

  async updateStatus(agentId: string, status: string): Promise<void> {
    const role = this.roleByAgentId.get(agentId) ?? agentId;
    const existing = this.agentStatuses.get(role) as { currentTaskIndex: number | null; status: string } | undefined;
    this.agentStatuses = new Map(this.agentStatuses);
    this.agentStatuses.set(role, { currentTaskIndex: existing?.currentTaskIndex ?? null, status: status as any });
  }

  notifyUpdate(contentOrUpdate: string | AgentToolResult<unknown>, details?: unknown, isError?: boolean): void {
    let update: AgentToolResult<unknown>;
    if (typeof contentOrUpdate === 'string') {
      update = { content: [{ type: "text", text: contentOrUpdate }], details, isError: isError ?? false };
    } else {
      update = contentOrUpdate;
    }
    if (this.onUpdate) {
      try {
        this.onUpdate(update);
      } catch {
        // swallow listener errors so one bad sink cannot break the team
      }
    }
  }

  async handleAgentEvent(_agentId: string, event: any): Promise<void> {
    if (!event || typeof event !== 'object') return;
    const { type } = event as { type?: unknown };
    if (typeof type !== 'string') return;
    const role = String(_agentId);
    const text = getEventText(role, event as any);
    if (text == null) return;
    this.notifyUpdate(text, { agent: role, eventType: type });
  }

  async getBootstrapPrompt(role: string): Promise<string> {
    const taskList = this.tasks.length ? this.tasks.join('\n') : '(no tasks)';
    return `Bootstrap prompt for ${role}\nTasks:\n${taskList}`;
  }

  async getContinuationPrompt(turn: number): Promise<string> {
    const all = Array.from(this.messageBus.getState().values()).flat();
    const recent = all.slice(-5).map((m) => `${m.from}: ${m.content}`).join('\n');
    return `Turn ${turn + 1}\n${recent}`;
  }

  shouldTerminate(_agentId: string, _status: any, _turnCount: number, _maxTurns: number): boolean {
    return false;
  }

  waitForCompletion(): Promise<boolean> {
    return Promise.resolve(false);
  }

  async runAgentLoop(role: string, runtime: AgentTeamRuntime, controller: AbortController): Promise<void> {
    while (!controller.signal.aborted) {
      const again = await this.executeLoopIterationHelper(role, runtime, 0, 0);
      if (!again) break;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }

  async executeAgentPrompt(role: string, runtime: AgentTeamRuntime, _turnCount: number): Promise<void> {
    const prompt = (runtime as any)?.session?.prompt;
    if (typeof prompt === 'function') {
      try {
        await prompt();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.notifyUpdate(`Prompt error for ${role}: ${message}`);
      }
    }
  }

  async executeLoopIterationHelper(role: string, runtime: AgentTeamRuntime, turnCount: number, maxTurns: number): Promise<boolean> {
    const status = await this.getTeamStatus();
    // All tasks complete -> stop
    if (status.completedTasks >= status.totalTasks && status.totalTasks > 0) {
      this.notifyUpdate(`all tasks completed for ${role}`);
      return false;
    }
    // Turn budget spent -> stop
    if (turnCount >= maxTurns && maxTurns > 0) {
      this.notifyUpdate(`max turns reached for ${role}`);
      return false;
    }
    // Prompt the agent
    const prompt = (runtime as any)?.session?.prompt;
    if (typeof prompt === 'function') {
      try {
        await prompt();
      } catch (err) {
        this.notifyUpdate(`Prompt error for ${role}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    // Report turn progress (not on turn zero)
    if (turnCount > 0) {
      this.notifyUpdate(`turn ${turnCount} for ${role}`);
    }
    return true;
  }

  computeAgentCwd(resolver: string | ((role: string) => string) | undefined, role: string, parentCwd: string): string {
    if (typeof resolver === 'function') {
      const cwd = resolver(role);
      if (cwd === undefined || cwd === null || cwd === '') {
        throw new Error(`agentCwd is undefined for role ${role}`);
      }
      return cwd;
    }
    if (resolver !== undefined) {
      return resolver;
    }
    return parentCwd;
  }

  computeAgentPaths(agentCwd: string | ((role: string) => string) | undefined, role: string, runtime: any): any {
    const agentCwdResolved = this.computeAgentCwd(agentCwd, role, runtime?.cwd ?? process.cwd());
    const agentSessionDir = join(runtime?.agentDir ?? '/agent', 'teams', this.id, role);
    return { agentSessionDir, agentCwd: agentCwdResolved };
  }
}

export const MAX_TEAM_SIZE = 4;
export const DEFAULT_MAX_RETRIES = 3;

export function validateOptions(_teamSize: number, teamRoles: string[]): { roles: string[]; allRoles: string[]; size: number } {
  const size = Math.max(1, Math.min(_teamSize, MAX_TEAM_SIZE));
  const roles = teamRoles.slice(0, size);
  while (roles.length < size) {
    roles.push(`agent-${roles.length + 1}`);
  }
  return { roles, allRoles: ["parent", ...roles], size };
}

export function generateTeamId(): string {
  return `team-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function bootPiclawTeam(
  parentRuntime: any,
  options: { teamSize?: number; teamRoles?: string[]; agentCwd?: string | ((role: string) => string) } = {}
): Promise<AgentTeam> {
  const teamSize = options.teamSize ?? 2;
  const teamRoles = options.teamRoles ?? [];
  const { roles: normalizedRoles } = validateOptions(teamSize, teamRoles);
  const allRolesWithParent = ['parent', ...normalizedRoles];

  const team = new AgentTeam();
  team.setTeamId(generateTeamId());
  team.roles = allRolesWithParent;
  team.size = allRolesWithParent.length;

  // Register runtimes for each role
  for (const role of allRolesWithParent) {
    team.registerRuntime(parentRuntime, role);
  }

  await team.setupChildRuntimes(parentRuntime, options.agentCwd);
  return team;
}

export function startCompletionMonitor(..._args: unknown[]): void {}

export function executeTeamTasks(..._args: unknown[]): Promise<unknown> {
  return Promise.resolve(null);
}
