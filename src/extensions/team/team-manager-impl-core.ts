#!/usr/bin/env node
/**
 * Team Manager Impl Core - AgentTeam class.
 *
 * Split from the original 989-line God Object into focused modules:
 *   team-agent-lifecycle.ts   - dispose, setupChildRuntimes, registerRuntime, setTeamId,
 *                               computeAgentCwd, computeAgentPaths, startCompletionMonitor
 *   team-agent-loop.ts        - runAgentLoop, executeAgentPrompt, buildMission, getPromptFn,
 *                               handleNoTask, waitMsUntilNextRetry
 *   team-boot.ts              - executeTeamTasks, validateOptions, generateTeamId,
 *                               bootPiclawTeam, MAX_TEAM_SIZE, DEFAULT_MAX_RETRIES
 *   team-lock.ts              - withLock
 *   team-task-claim.ts        - claimNextTask, claimTask, findNextClaimableIndex, isClaimable,
 *                               syncTaskStatus, canReleaseTask, resetTaskToPending, setRoleIdle
 *   team-task-result.ts       - applyFailureResult, syncBothSources, reportFailure,
 *                               handleAgentFailure, failureErrorMessage, markTaskFailed,
 *                               markTaskPending, addTaskToPendingIndices
 *   team-task-status.ts       - getTeamStatus, countTasksByStatus, buildTaskItem,
 *                               syncTaskManagerFromTaskMap, syncTaskMapFromTaskManager,
 *                               initTaskStatuses, resetAgentStatuses, completeTaskLoop,
 *                               markTaskFailed, markTaskPending, addTaskToPendingIndices
 *   team-workspace-comm.ts    - workspace methods, publishMessage, getMessages, getResults,
 *                               getContext, sendMessage, updateStatus, notifyUpdate,
 *                               handleAgentEvent, getBootstrapPrompt, getContinuationPrompt,
 *                               shouldTerminate, waitForCompletion
 */

import type {
  AgentTeamRuntime,
  TeamStatus,
  TeamTaskState,
  TeamTaskSnapshot,
  TeamUpdate,
  TeamUpdateParam,
} from "./team-agent-types.js";
import { TaskManager } from "./task-manager.js";
import { AgentMonitor, type AgentStatus } from "./agent-monitor.js";
import { SharedWorkspace } from "./workspace.js";
import { AgentMessageBus } from "./agent-message-bus.js";
import { createAgentWorkspace } from "./agent-workspace.js";

import {
  disposeTeam,
  registerRuntime,
  setupChildRuntimes,
  computeAgentCwd,
  computeAgentPaths,
} from "./team-agent-lifecycle.js";
import {
  runAgentLoop as runAgentLoopImpl,
  executeAgentPrompt as executeAgentPromptImpl,
} from "./team-agent-loop.js";
import { withLock } from "./team-lock.js";
import {
  claimNextTask,
  claimTask,
  canReleaseTask,
  resetTaskToPending,
  setRoleIdle,
} from "./team-task-claim.js";
import {
  getTeamStatus,
  syncTaskManagerFromTaskMap,
  syncTaskMapFromTaskManager,
  initTaskStatuses,
  resetAgentStatuses,
  addTaskToPendingIndices,
} from "./team-task-status.ts";
import {
  handleAgentFailure,
} from "./team-task-result.ts";
import {
  workspaceRead,
  workspaceWrite,
  workspaceGetEntry,
  workspaceListByPrefix,
  workspaceList,
  workspaceDelete,
  workspaceClear,
  workspaceToObject,
  getWorkspace,
  publishMessage,
  getMessages,
  getResults,
  notifyUpdate as notifyUpdateImpl,
  handleAgentEvent,
  getBootstrapPrompt,
  getContinuationPrompt,
  shouldTerminate as shouldTerminateImpl,
  waitForCompletion as waitForCompletionImpl,
  sendMessage,
  updateStatus,
} from "./team-workspace-comm.ts";

export class AgentTeam {
  roles: string[] = [];
  size = 0;
  id = '';
  monitorInterval: ReturnType<typeof setInterval> | null = null;
  lockQueue: Array<{ resolve: () => void; reject: (e: unknown) => void }> = [];
  lockHeld = false;
  childPromises: Promise<unknown>[] = [];
  disposed = false;
  tasks: TeamTaskSnapshot[] = [];
  childControllers = new Map<string, AbortController>();
  runtimes: unknown[] = [];
  parentRuntime?: AgentTeamRuntime;
  onUpdate: ((update: TeamUpdateParam) => void) | undefined = undefined;
  pendingIndices: number[] = [];

  taskManager = new TaskManager();
  agentMonitor = new AgentMonitor(this.taskManager);
  roleByAgentId = new Map<string, string>();
  workspace = new SharedWorkspace();
  agentWorkspace = createAgentWorkspace(this.workspace);
  messageBus = new AgentMessageBus();

  taskStatusMap = new Map<number, TeamTaskState>();
  taskOwns = new Map<number, string[]>(); // taskIndex -> list of files owned

  constructor() {
    this.taskManager.setOnUpdate((u) => this.notifyUpdate(u as unknown as TeamUpdateParam));
  }

  get agentStatuses() {
    return this.agentMonitor.agentStatuses;
  }
  set agentStatuses(v: Map<string, { currentTaskIndex: number | null; status: string }>) {
    this.agentMonitor.agentStatuses = v as Map<string, AgentStatus>;
  }
  get taskStatuses() {
    return this.taskManager.taskStatuses;
  }
  get agentLastSeen() {
    return this.agentMonitor.agentLastSeen;
  }
  set agentLastSeen(v: Map<string, number>) {
    this.agentMonitor.agentLastSeen = v;
  }
  set taskStatuses(v: Map<number, unknown>) {
    this.taskManager.taskStatuses = v as Map<number, TeamTaskState>;
  }

  setTeamId(id: string): void {
    this.id = id;
  }

  async dispose(): Promise<void> {
    return disposeTeam(this);
  }

  registerRuntime(runtime: AgentTeamRuntime, role: string): void {
    registerRuntime(this, runtime, role);
  }

  async setupChildRuntimes(
    parentRuntime: unknown,
    agentCwd: string | ((role: string) => string) | undefined
  ): Promise<void> {
    return setupChildRuntimes(this, parentRuntime, agentCwd);
  }

  async withLock<T>(fn: () => T | Promise<T>): Promise<T> {
    return withLock(this, fn);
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
    // Avoid duplicates
    if (low > 0 && this.pendingIndices[low - 1] === idx) return;
    if (low < this.pendingIndices.length && this.pendingIndices[low] === idx) return;
    this.pendingIndices.splice(low, 0, idx);
  }

  reclaimZombieAgents(): void {
    syncTaskManagerFromTaskMap(this);
    this.agentMonitor.reclaimZombieAgents();
    syncTaskMapFromTaskManager(this);
    // Keep team-level pendingIndices in sync with taskManager after reclaim
    this.pendingIndices = [...this.taskManager.pendingIndices];
  }

  getTaskStatus(i: number): TeamTaskState | undefined {
    return this.taskStatusMap.get(i);
  }

  getAllTaskStatuses(): Array<[number, unknown]> {
    return Array.from(this.taskManager.getAllTaskStatuses());
  }

  getTeamStatus(): Promise<TeamStatus> {
    return Promise.resolve(getTeamStatus(this));
  }

  createUpdate(message: string, details: Record<string, unknown> = {}): TeamUpdate {
    return { content: [{ type: 'text', text: message }], details, isError: false };
  }

  setOnUpdate(fn: ((update: TeamUpdateParam) => void) | undefined): void {
    this.onUpdate = fn;
  }

  initialize(tasks: string[], taskOwns?: Map<number, string[]>): void {
    this.tasks = tasks;
    this.taskManager.initialize(tasks);
    this.pendingIndices = [...this.taskManager.pendingIndices];
    this.taskStatusMap.clear();
    this.taskOwns.clear();
    initTaskStatuses(this, tasks, taskOwns);
    resetAgentStatuses(this);
    this.agentMonitor.resetAll();
    this.messageBus.clear();
    this.workspace.clear();
  }

  startAgentLoops(
    roles: string[] = [],
    getRuntime: (role: string) => AgentTeamRuntime = () => undefined
  ): void {
    for (const role of roles) {
      if (role === 'parent') continue;
      const controller = new AbortController();
      this.childControllers.set(role, controller);

      const runtime = getRuntime(role);
      if (!runtime) continue;
      this.runAgentLoop(role, runtime, controller).catch((err) => {
        this.notifyUpdate(`Loop error for ${role}: ${err instanceof Error ? err.message : String(err)}`);
      });
    }
  }

  async runAgentLoop(
    role: string,
    runtime: AgentTeamRuntime,
    controller: AbortController
  ): Promise<void> {
    return runAgentLoopImpl(this, role, runtime, controller);
  }

  async executeAgentPrompt(
    role: string,
    runtime: AgentTeamRuntime,
    taskIndex: number
  ): Promise<void> {
    return executeAgentPromptImpl(this, role, runtime, taskIndex);
  }

  claimTask(role: string): number | null {
    return claimTask(this, role);
  }

  claimNextTask(role: string): number | null {
    return claimNextTask(this, role);
  }

  getMyCurrentTask(role: string): number | null {
    const status = this.agentStatuses.get(role) as
      | { currentTaskIndex: number | null; status: string }
      | undefined;
    return status?.currentTaskIndex ?? null;
  }

  releaseTask(role: string, taskIndex: number): boolean {
    const state = this.taskStatusMap.get(taskIndex);
    if (!canReleaseTask(this, state, role)) return false;
    resetTaskToPending(this, state, this.taskManager.taskStatuses.get(taskIndex));
    addTaskToPendingIndices(this, taskIndex);
    setRoleIdle(this, role);
    return true;
  }

  completeTask(role: string, taskIndex: number, result: string): void {
    const state = this.taskStatusMap.get(taskIndex);
    if (!state || state.assignee !== role) return;
    state.status = 'completed';
    state.result = result;
    state.assignee = null;
    const tmEntry = this.taskManager.taskStatuses.get(taskIndex);
    if (tmEntry) {
      tmEntry.status = 'completed';
      tmEntry.assignee = null;
      tmEntry.result = result;
    }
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
    handleAgentFailure(this, role, taskIndex, error);
  }

  getEventText(role: string, event: unknown): string | null {
    if (typeof event !== 'object' || event === null) return null;
    const evt = event as Record<string, unknown>;
    const type = evt['type'];
    if (type === 'agent_start') return `[${role}] Agent started`;
    if (type === 'agent_end') return this.getAgentEndText(role, evt);
    if (type === 'message_start') return this.getMessageStartText(role, evt);
    if (type === 'tool_execution_start') return this.getToolExecutionText(role, evt, 'start');
    if (type === 'tool_execution_end') return this.getToolExecutionText(role, evt, 'end');
    return null;
  }

  workspaceRead(key: string): unknown {
    return workspaceRead(this, key);
  }

  private getAgentEndText(role: string, evt: Record<string, unknown>): string | null {
    const stopReason = (evt as { stopReason?: unknown }).stopReason;
    if (stopReason === 'error') return `[${role}] Agent finished: error`;
    if (stopReason === 'completed') return `[${role}] Agent finished: completed`;
    return `[${role}] Agent finished: ${String(stopReason ?? 'unknown')}`;
  }

  private getMessageStartText(role: string, evt: Record<string, unknown>): string | null {
    const message = (evt as { message?: unknown }).message;
    if (!isMessageObject(message)) return null;
    const msg = message as { role?: unknown; content?: unknown; text?: unknown };
    const msgRole = msg.role;
    if (!isUserOrAssistant(msgRole)) return null;
    const text = extractMessageText(msg);
    const prefix = msgRole === 'user' ? 'User' : 'Assistant';
    return `[${role}] ${prefix}: ${text}`;
  }

  private getToolExecutionText(role: string, evt: Record<string, unknown>, kind: 'start' | 'end'): string | null {
    const toolName = (evt as { toolName?: unknown }).toolName;
    if (typeof toolName !== 'string') return null;
    return kind === 'start' ? `[${role}] Tool: ${toolName}` : `[${role}] Tool ${toolName} done`;
  }

  workspaceWrite(key: string, value: unknown, owner: string): void {
    workspaceWrite(this, key, value, owner);
  }

  workspaceGetEntry(key: string): { value: unknown; owner: string; timestamp: number } | undefined {
    return workspaceGetEntry(this, key);
  }

  workspaceListByPrefix(prefix: string): string[] {
    return workspaceListByPrefix(this, prefix);
  }

  workspaceList(): string[] {
    return workspaceList(this);
  }

  workspaceDelete(key: string): boolean {
    return workspaceDelete(this, key);
  }

  workspaceClear(): void {
    workspaceClear(this);
  }

  workspaceToObject(): Record<string, unknown> {
    return workspaceToObject(this);
  }

  getWorkspace() {
    return getWorkspace(this);
  }

  publishMessage(channel: string, from: string, content: string): void {
    publishMessage(this, channel, from, content);
  }

  getMessages(channel: string, limit?: number): unknown[] {
    return getMessages(this, channel, limit);
  }

  getResults(): string[] {
    return getResults(this);
  }

  updateHeartbeat(role: string): void {
    this.agentMonitor.updateHeartbeat(role);
  }

  getContext(): { getTeamSummary: () => { totalTasks: number; completedTasks: number; activeAgents: number } } {
    return {
      getTeamSummary: () => {
        const activeAgents = Array.from(this.agentStatuses.values()).filter(
          (a) => a.status === 'working'
        ).length;
        return {
          totalTasks: this.tasks.length,
          completedTasks: Array.from(this.taskStatusMap.values()).filter(
            (t) => t.status === 'completed'
          ).length,
          activeAgents,
        };
      },
    };
  }

  async sendMessage(channel: string, content: string): Promise<void> {
    await sendMessage(this, channel, content);
  }

  async updateStatus(agentId: string, status: string): Promise<void> {
    await updateStatus(this, agentId, status);
  }

  notifyUpdate(
    contentOrUpdate: TeamUpdateParam,
    details?: unknown,
    isError?: boolean
  ): void {
    notifyUpdateImpl(this, contentOrUpdate, details, isError);
  }

  async handleAgentEvent(_agentId: string, event: unknown): Promise<void> {
    await handleAgentEvent(this, _agentId, event);
  }

  async getBootstrapPrompt(role: string): Promise<string> {
    return getBootstrapPrompt(this, role);
  }

  async getContinuationPrompt(turn: number): Promise<string> {
    return getContinuationPrompt(this, turn);
  }

  shouldTerminate(_agentId: string, _status: unknown, _turnCount: number, _maxTurns: number): boolean {
    return shouldTerminateImpl(_agentId, _status, _turnCount, _maxTurns);
  }

  waitForCompletion(): Promise<boolean> {
    return waitForCompletionImpl();
  }

  async executeLoopIterationHelper(
    role: string,
    runtime: AgentTeamRuntime,
    turnCount: number,
    maxTurns: number
  ): Promise<boolean> {
    const status = await this.getTeamStatus();
    if (allTasksCompleted(status)) {
      this.notifyUpdate(`all tasks completed for ${role}`);
      return false;
    }
    if (maxTurnsReached(turnCount, maxTurns)) {
      this.notifyUpdate(`max turns reached for ${role}`);
      return false;
    }
    await runPromptSafely(runtime, role, (msg) => this.notifyUpdate(msg));
    if (turnCount > 0) {
      this.notifyUpdate(`turn ${turnCount} for ${role}`);
    }
    return true;
  }

  computeAgentCwd(
    resolver: string | ((role: string) => string) | undefined,
    role: string,
    parentCwd: string
  ): string {
    return computeAgentCwd(resolver, role, parentCwd);
  }

  computeAgentPaths(
    agentCwd: string | ((role: string) => string) | undefined,
    role: string,
    runtime: any
  ): { agentSessionDir: string; agentCwd: string } {
    return computeAgentPaths(this, agentCwd, role, runtime);
  }
}

/** True when `value` is a non-null object (a message envelope). */
function isMessageObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** True when `role` is a message role this renderer handles. */
function isUserOrAssistant(role: unknown): role is 'user' | 'assistant' {
  return role === 'user' || role === 'assistant';
}

/** Extract plain text from a message's `content` (array of blocks) or `text` field. */
function extractMessageText(msg: { role?: unknown; content?: unknown; text?: unknown }): string {
  if (Array.isArray(msg.content)) {
    return (msg.content as Array<{ type?: unknown; text?: unknown }>)
      .map((c) => (c.type === 'text' ? String(c.text ?? '') : ''))
      .join('');
  }
  return String(msg.content ?? msg.text ?? '');
}

/** True when every task is completed and there is at least one task. */
function allTasksCompleted(status: TeamStatus): boolean {
  return status.completedTasks >= status.totalTasks && status.totalTasks > 0;
}

/** True when the turn budget is exhausted. */
function maxTurnsReached(turnCount: number, maxTurns: number): boolean {
  return turnCount >= maxTurns && maxTurns > 0;
}

/** Execute the runtime's prompt function if present, reporting errors via onError. */
async function runPromptSafely(
  runtime: AgentTeamRuntime,
  role: string,
  onError: (msg: string) => void
): Promise<void> {
  const prompt = (runtime as { session?: { prompt?: unknown } } | undefined)?.session?.prompt;
  if (typeof prompt === 'function') {
    try {
      await prompt();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onError(`Prompt error for ${role}: ${msg}`);
    }
  }
}
