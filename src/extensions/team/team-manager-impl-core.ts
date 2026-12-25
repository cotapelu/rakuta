#!/usr/bin/env node
/**
 * AgentTeam — platform-agnostic core shell.
 * Đã sửa: startAgentLoops không còn no-op, chạy vòng loop thực sự cho mỗi role.
 */

import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { TaskManager } from "./task-manager.js";
import { AgentMonitor } from "./agent-monitor.js";
import { SharedWorkspace } from "./workspace.js";
import { AgentMessageBus } from "./agent-message-bus.js";
import { createAgentWorkspace } from "./agent-workspace.js";
import { getEventText } from "./agent-team-render.js";
import { join } from "node:path";
import { TeamRegistry } from "./team-registry.js";
import { createLogger } from "../utils/logger.js";

const MONITOR_INTERVAL_MS = 1000;
const log = createLogger('team');

export interface TeamStatus {
  isComplete: boolean;
  totalTasks: number;
  completedTasks: number;
  failedTasks: number;
  pendingTasks: number;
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

export interface TeamUpdate {
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown>;
  isError: false;
}

export interface BootPiclawTeamOptions {
  teamSize?: number;
  teamRoles?: string[];
  agentCwd?: string;
  parentRuntime?: AgentTeamRuntime;
  [key: string]: unknown;
}

export type AgentTeamRuntime = unknown;
export type TeamTaskSnapshot = unknown;

interface TeamTaskState {
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  assignee: string | null;
  result: string;
  retryCount: number;
  retryAvailableAt?: number;
}

export class AgentTeam {
  roles: string[] = [];
  size = 0;
  id = '';
  monitorInterval: ReturnType<typeof setInterval> | null = null;
  private lockQueue: Array<{ resolve: () => void; reject: (e: unknown) => void }> = [];
  private lockHeld = false;
  childPromises: Promise<unknown>[] = [];
  disposed = false;
  tasks: TeamTaskSnapshot[] = [];
  childControllers = new Map<string, AbortController>();
  runtimes: any[] = [];
  parentRuntime?: any;

  private taskManager = new TaskManager();
  private agentMonitor = new AgentMonitor(this.taskManager);
  roleByAgentId = new Map<string, string>();
  private workspace = new SharedWorkspace();
  private agentWorkspace = createAgentWorkspace(this.workspace);
  private messageBus = new AgentMessageBus();

  private onUpdate: ((update: AgentToolResult<unknown>) => void) | undefined = undefined;
  private taskStatusMap = new Map<number, TeamTaskState>();
  private taskOwns = new Map<number, string[]>(); // taskIndex -> list of files owned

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
    // Abort all running loops
    for (const [_role, controller] of this.childControllers) {
      controller.abort();
    }
    this.childControllers.clear();

    // Dispose all child runtimes created by setupChildRuntimes
    for (const child of this.runtimes) {
      if (child?.dispose) await child.dispose();
    }
    this.runtimes = [];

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
    this.taskOwns.clear();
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
      const child = await (parentRuntime as any).newSession({ cwd, agentDir: sessionAgentDir, parentSession: (parentRuntime as any)?.session?.sessionFile });
      this.runtimes.push(child);
      const sessionId = (child as any)?.session?.sessionId ?? role;
      this.roleByAgentId.set(sessionId, role);
      const subscribe = (child as any)?.session?.subscribe;
      if (typeof subscribe === 'function') subscribe((_e: unknown, _ctx: unknown) => {});
    }
  }

  /** Serialize a mutation against the team. */
  async withLock<T>(fn: () => T | Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      this.lockHeld = true;
      try {
        return await fn();
      } finally {
        this.lockHeld = false;
        const next = this.lockQueue.shift();
        if (next) next.resolve();
      }
    };
    if (this.lockHeld) {
      return new Promise<T>((resolve, reject) => {
        this.lockQueue.push({ resolve: () => resolve(run()), reject });
      });
    }
    return run();
  }

  reclaimZombieAgents(): void {
    this.syncTaskManagerFromTaskMap();
    this.agentMonitor.reclaimZombieAgents();
    this.syncTaskMapFromTaskManager();
  }

  /** Đồng bộ taskManager.taskStatuses từ taskStatusMap trước khi reclaim
   *  (claimNextTask chỉ viết vào taskStatusMap, chưa cập nhật taskManager) */
  private syncTaskManagerFromTaskMap(): void {
    for (let i = 0; i < this.tasks.length; i++) {
      const state = this.taskStatusMap.get(i);
      const tmState = this.taskManager.getTaskStatus(i);
      if (state && tmState) {
        tmState.assignee = state.assignee;
        tmState.status = state.status;
        tmState.result = state.result;
        tmState.retryCount = state.retryCount;
        if (state.retryAvailableAt !== undefined) {
          tmState.retryAvailableAt = state.retryAvailableAt;
        } else {
          delete tmState.retryAvailableAt;
        }
      }
    }
  }

  /** Đồng bộ taskStatusMap từ taskManager sau khi reclaim
   *  (taskStatusMap là source of truth cho getTeamStatus) */
  private syncTaskMapFromTaskManager(): void {
    const all = this.taskManager.getAllTaskStatuses();
    for (const [idx, task] of all) {
      const state = this.taskStatusMap.get(Number(idx));
      if (state) {
        state.status = task.status;
        state.result = task.result;
        state.assignee = task.assignee;
        state.retryCount = task.retryCount;
        if (task.retryAvailableAt !== undefined) {
          state.retryAvailableAt = task.retryAvailableAt;
        } else {
          delete state.retryAvailableAt;
        }
      }
    }
  }

  private buildTaskItem(i: number): { index: number; assignee: string | null; status: string; result: string; retryCount: number; retryAvailableAt?: number } {
    const state = this.taskStatusMap.get(i);
    const assignee = state?.assignee ?? null;
    const result = state?.result ?? '';
    const retryCount = state?.retryCount ?? 0;
    const taskStatus = state?.status ?? 'pending';
    const taskItem: { index: number; assignee: string | null; status: string; result: string; retryCount: number; retryAvailableAt?: number } = {
      index: i,
      assignee,
      status: taskStatus,
      result,
      retryCount,
    };
    const retryAvailableAt = state?.retryAvailableAt;
    if (retryAvailableAt !== undefined) {
      taskItem.retryAvailableAt = retryAvailableAt;
    }
    return taskItem;
  }

  async getTeamStatus(): Promise<TeamStatus> {
    await Promise.resolve();
    const totalTasks = this.tasks.length;
    const taskList: TeamStatus['tasks'] = [];
    for (let i = 0; i < totalTasks; i++) {
      taskList.push(this.buildTaskItem(i));
    }
    const { completedTasks, failedTasks, pendingTasks } = this.countTasksByStatus(taskList);
    const isComplete = completedTasks === totalTasks && totalTasks > 0;
    return {
      isComplete,
      totalTasks,
      completedTasks,
      failedTasks,
      pendingTasks,
      teamId: this.id,
      tasks: taskList,
    };
  }

  /** Đếm số task theo từng trạng thái từ danh sách task items. */
  private countTasksByStatus(taskList: TeamStatus['tasks']): { completedTasks: number; failedTasks: number; pendingTasks: number } {
    let completedTasks = 0;
    let failedTasks = 0;
    let pendingTasks = 0;
    for (const item of taskList) {
      if (item.status === 'completed') completedTasks++;
      else if (item.status === 'failed') failedTasks++;
      else pendingTasks++;
    }
    return { completedTasks, failedTasks, pendingTasks };
  }

  createUpdate(message: string, details: Record<string, unknown> = {}): TeamUpdate {
    return { content: [{ type: "text", text: message }], details, isError: false };
  }

  setOnUpdate(...args: unknown[]): void {
    const fn = args[0] as ((update: AgentToolResult<unknown>) => void) | undefined;
    this.onUpdate = fn;
  }

  /** Initialize tasks and record file ownership for each task */
  initialize(tasks: string[], taskOwns?: Map<number, string[]>): void {
    this.tasks = tasks;
    this.taskManager.initialize(tasks);
    this.taskStatusMap.clear();
    this.taskOwns.clear();
    this.initTaskStatuses(tasks, taskOwns);
    this.resetAgentStatuses();
    this.agentMonitor.resetAll();
    this.messageBus.clear();
    this.workspace.clear();
  }

  /** Khởi tạo taskStatusMap và taskOwns từ danh sách tasks */
  private initTaskStatuses(tasks: string[], taskOwns?: Map<number, string[]>): void {
    for (let i = 0; i < tasks.length; i++) {
      this.taskStatusMap.set(i, { status: 'pending', assignee: null, result: '', retryCount: 0 });
      if (taskOwns) {
        this.taskOwns.set(i, taskOwns.get(i) ?? []);
      }
    }
  }

  /** Đặt lại trạng thái idle cho mọi agent role */
  private resetAgentStatuses(): void {
    for (const role of this.agentMonitor.agentStatuses.keys()) {
      this.agentStatuses.set(role, { currentTaskIndex: null, status: 'idle' });
    }
    for (const role of this.roles) {
      this.agentStatuses.set(role, { currentTaskIndex: null, status: 'idle' });
    }
  }

  /** ════════════════════════════════════════════════════════════════════
   *  SỬA: startAgentLoops KHÔNG CÒN NO-OP. Chạy vòng loop cho mỗi role.
   * ════════════════════════════════════════════════════════════════════ */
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

  /** Thời gian (ms) còn lại đến lần retry sớm nhất among pending tasks, hoặc undefined nếu không có. */
  private waitMsUntilNextRetry(): number | undefined {
    let earliest: number | undefined;
    const now = Date.now();
    for (let i = 0; i < this.tasks.length; i++) {
      const st = this.taskStatusMap.get(i);
      if (st?.status === 'pending' && st?.retryAvailableAt !== undefined && st.retryAvailableAt > now) {
        if (earliest === undefined || st.retryAvailableAt < earliest) {
          earliest = st.retryAvailableAt;
        }
      }
    }
    return earliest !== undefined ? Math.max(0, earliest - now) : undefined;
  }

  /** ════════════════════════════════════════════════════════════════════
   *  VÒNG LOOP CHÍNH — giống InteractiveMode while(true)
   *  Lấy task từ queue, gọi prompt, hoàn thành, lặp lại.
   * ════════════════════════════════════════════════════════════════════ */
  /** Xử lý khi không còn task claim được: chờ retry hoặc thoát vòng lặp. */
  private async handleNoTask(role: string): Promise<'wait' | 'exit'> {
    const waitMs = this.waitMsUntilNextRetry();
    if (waitMs !== undefined) {
      await new Promise(resolve => setTimeout(resolve, waitMs));
      return 'wait';
    }
    this.agentStatuses.set(role, { currentTaskIndex: null, status: 'idle' });
    this.agentMonitor.setAgentStatus(role, { currentTaskIndex: null, status: 'idle' });
    return 'exit';
  }

  /** Đánh dấu task hoàn thành và thông báo. */
  private completeTaskLoop(role: string, taskIndex: number): void {
    const state = this.taskStatusMap.get(taskIndex);
    if (state) {
      state.status = 'completed';
      state.result = 'completed by ' + role;
      state.assignee = null;
    }
    this.agentStatuses.set(role, { currentTaskIndex: null, status: 'idle' });
    this.agentMonitor.setAgentStatus(role, { currentTaskIndex: null, status: 'idle' });
    this.notifyUpdate(`✅ Agent ${role} completed task ${taskIndex}`, {
      agent: role,
      taskIndex,
    });
  }

  /** ════════════════════════════════════════════════════════════════════
   *  VÒNG LOOP CHÍNH — giống InteractiveMode while(true)
   *  Lấy task từ queue, gọi prompt, hoàn thành, lặp lại.
   * ════════════════════════════════════════════════════════════════════ */
  async runAgentLoop(role: string, runtime: AgentTeamRuntime, controller: AbortController): Promise<void> {
    while (!controller.signal.aborted) {
      const taskIndex = this.claimNextTask(role);
      if (taskIndex === null) {
        const action = await this.handleNoTask(role);
        if (action === 'exit') break;
        continue;
      }

      try {
        await this.executeAgentPrompt(role, runtime, taskIndex);
        this.completeTaskLoop(role, taskIndex);
      } catch (err) {
        this.handleAgentFailure(role, taskIndex, err);
      }
      // Không break — tiếp tục vòng lặp lấy task tiếp theo
    }
  }

  /** ════════════════════════════════════════════════════════════════════
   *  Gọi session.prompt() VỚI NHIỆM VỤ CỤ THỂ (không gọi rỗng)
   * ════════════════════════════════════════════════════════════════════ */
  /** Xây dựng chuỗi nhiệm vụ (mission) gửi đến agent cho một task. */
  private buildMission(taskIndex: number, task: string, owns: string[]): string {
    return `Task ${taskIndex}: ${task}\n\nFiles you can modify: ${owns.length > 0 ? owns.join(', ') : 'none'}\n\nComplete this task and report the result.`;
  }

  /** Lấy hàm prompt từ runtime của role, hoặc ném lỗi nếu không có. */
  private getPromptFn(role: string, runtime: AgentTeamRuntime): (mission: string) => Promise<unknown> {
    const prompt = (runtime as any)?.session?.prompt;
    if (typeof prompt !== 'function') {
      throw new Error(`No prompt function for role ${role}`);
    }
    return prompt as (mission: string) => Promise<unknown>;
  }

  async executeAgentPrompt(role: string, runtime: AgentTeamRuntime, taskIndex: number): Promise<void> {
    const task = this.tasks[taskIndex];
    if (!task) throw new Error(`Task ${taskIndex} not found`);

    const prompt = this.getPromptFn(role, runtime);

    const owns = this.taskOwns.get(taskIndex) ?? [];
    const mission = this.buildMission(taskIndex, task as string, owns);

    try {
      const output = await prompt(mission);
      const state = this.taskStatusMap.get(taskIndex);
      if (state) state.result = String(output);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.notifyUpdate(`Prompt error for ${role} on task ${taskIndex}: ${message}`);
      throw err;
    }
  }

  /** Claim next pending task for a role (alias kept for compatibility with tests). */
  claimTask(role: string): number | null {
    return this.claimNextTask(role);
  }

  /** Claim next pending task for a role */
  claimNextTask(role: string): number | null {
    const idx = this.findNextClaimableIndex(role);
    if (idx === null) return null;
    const state = this.taskStatusMap.get(idx);
    if (!state) return null;
    state.status = 'in_progress';
    state.assignee = role;
    const tmEnt = this.taskManager.taskStatuses.get(idx);
    if (tmEnt) {
      tmEnt.assignee = role;
      tmEnt.status = 'in_progress';
    }
    this.agentStatuses.set(role, { currentTaskIndex: idx, status: 'working' });
    this.agentMonitor.setAgentStatus(role, { currentTaskIndex: idx, status: 'working' });
    // Keep taskManager.pendingIndices in sync so readers of pendingIndices stay consistent.
    const pi = this.taskManager.pendingIndices;
    const piIdx = pi.indexOf(idx);
    if (piIdx !== -1) pi.splice(piIdx, 1);
    this.notifyUpdate(`🔨 Agent ${role} claimed task ${idx}`, {
      agent: role,
      taskIndex: idx,
      retryCount: 0,
    });
    return idx;
  }

  /** Đồng bộ trạng thái task từ taskManager vào taskStatusMap cho index i. */
  private syncTaskStatus(i: number): void {
    const state = this.taskStatusMap.get(i);
    const srcEntry = this.taskManager.taskStatuses.get(i);
    if (!state && srcEntry) {
      this.taskStatusMap.set(i, { ...srcEntry });
      return;
    }
    if (!state || !srcEntry) return;
    state.status = srcEntry.status;
    state.assignee = srcEntry.assignee;
    state.retryCount = srcEntry.retryCount;
  }

  /** Kiểm tra task có thể claim ngay: status pending và (không có retryAvailableAt hoặc đã hết hạn). */
  private isClaimable(state: any, i: number): boolean {
    if (state.status !== 'pending') return false;
    const retryAt = state.retryAvailableAt;
    if (retryAt === undefined || retryAt <= Date.now()) return true;
    // taskStatusMap chưa hết hạn nhưng taskManager đã expire (test set trực tiếp): sync và cho phép claim.
    const tmRetry = this.taskManager.taskStatuses.get(i)?.retryAvailableAt;
    return tmRetry !== undefined && tmRetry <= Date.now();
  }

  /** Tìm index task pending tiếp theo có thể claim, sync trạng thái từ taskManager nếu cần. */
  private findNextClaimableIndex(_role: string): number | null {
    for (let i = 0; i < this.tasks.length; i++) {
      this.syncTaskStatus(i);
      const state = this.taskStatusMap.get(i);
      if (!state) continue;
      if (!this.isClaimable(state, i)) continue;
      return i;
    }
    return null;
  }

  getMyCurrentTask(role: string): number | null {
    const status = this.agentStatuses.get(role) as { currentTaskIndex: number | null; status: string } | undefined;
    return status?.currentTaskIndex ?? null;
  }

  releaseTask(role: string, taskIndex: number): boolean {
    const state = this.taskStatusMap.get(taskIndex);
    if (!this.canReleaseTask(state, role)) return false;
    this.resetTaskToPending(state, this.taskManager.taskStatuses.get(taskIndex));
    this.addTaskToPendingIndices(taskIndex);
    this.setRoleIdle(role);
    return true;
  }

  /** Kiểm tra task có thể release không (trạng thái in_progress và assignee khớp). */
  private canReleaseTask(state: TeamTaskState | undefined, role: string): boolean {
    if (!state || state.assignee !== role || state.status === 'completed' || state.status === 'failed') return false;
    return true;
  }

  /** Đặt task về trạng thái pending và xóa assignee. */
  private resetTaskToPending(state: TeamTaskState | undefined, tmEntry: TeamTaskState | undefined): void {
    if (!state) return;
    state.assignee = null;
    state.status = 'pending';
    if (tmEntry) {
      tmEntry.assignee = null;
      tmEntry.status = 'pending';
    }
  }

  /** Đặt role về trạng thái idle. */
  private setRoleIdle(role: string): void {
    this.agentStatuses.set(role, { currentTaskIndex: null, status: 'idle' });
    this.agentMonitor.setAgentStatus(role, { currentTaskIndex: null, status: 'idle' });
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

  /** Xây dựng chuỗi lỗi từ đối tượng error hoặc chuỗi thô. */
  private failureErrorMessage(error?: unknown): string {
    return error instanceof Error ? error.message : String(error ?? '');
  }

  /** Ghi lỗi ra stderr và thông báo sự cố qua onUpdate. */
  private reportFailure(role: string, taskIndex: number, errMsg: string, retryCount: number): void {
    process.stderr.write(`[AgentTeam] Task ${taskIndex} failed for agent ${role}: ${errMsg}\n`);
    this.notifyUpdate(`❌ Task ${taskIndex} failed after ${retryCount} retries (agent: ${role})`, {
      agent: role,
      taskIndex,
      retryCount,
      error: errMsg,
    }, true);
  }

  handleAgentFailure(role: string, taskIndex: number, error?: unknown): void {
    const mapState = this.taskStatusMap.get(taskIndex);
    const tmState = this.taskManager.taskStatuses.get(taskIndex);
    const state = mapState ?? tmState;
    if (!state || state.assignee !== role) return;

    this.syncBothSources(taskIndex, mapState, tmState);
    const m = this.taskStatusMap.get(taskIndex);
    const t = this.taskManager.taskStatuses.get(taskIndex);
    if (!m || !t) return;
    m.assignee = null;
    t.assignee = null;
    const errMsg = this.failureErrorMessage(error);
    const retryCount = Math.max(t.retryCount ?? 0, m.retryCount ?? 0) + 1;
    this.applyFailureResult(m, t, taskIndex, retryCount, errMsg);
    this.reportFailure(role, taskIndex, errMsg, retryCount);
  }

  private syncBothSources(taskIndex: number, mapState: any, tmState: any): void {
    if (mapState && !tmState) this.taskManager.taskStatuses.set(taskIndex, { ...mapState });
    else if (tmState && !mapState) this.taskStatusMap.set(taskIndex, { ...tmState });
  }

  private applyFailureResult(m: any, t: any, taskIndex: number, retryCount: number, errMsg: string): void {
    m.retryCount = retryCount;
    t.retryCount = retryCount;
    if (retryCount >= 3) {
      this.markTaskFailed(m, t, errMsg);
    } else {
      this.markTaskPending(m, t, retryCount);
      this.addTaskToPendingIndices(taskIndex);
    }
  }

  /** Đánh dấu task là failed và xóa retryAvailableAt. */
  private markTaskFailed(m: any, t: any, errMsg: string): void {
    m.status = 'failed';
    m.result = errMsg;
    m.retryAvailableAt = undefined as any;
    t.status = 'failed';
    t.result = errMsg;
    t.retryAvailableAt = undefined as any;
  }

  /** Đánh dấu task là pending và thiết lập retryAvailableAt. */
  private markTaskPending(m: any, t: any, retryCount: number): void {
    const retryAt = Date.now() + (retryCount * 1000);
    m.status = 'pending';
    m.retryAvailableAt = retryAt;
    t.status = 'pending';
    t.retryAvailableAt = retryAt;
  }

  /** Thêm taskIndex vào pendingIndices nếu chưa có. */
  private addTaskToPendingIndices(taskIndex: number): void {
    if (this.pendingIndices.indexOf(taskIndex) === -1) {
      this.pendingIndices.push(taskIndex);
      this.pendingIndices.sort((a, b) => a - b);
    }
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
    await Promise.resolve();
    this.messageBus.sendMessage(channel, content);
  }

  async updateStatus(agentId: string, status: string): Promise<void> {
    await Promise.resolve();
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
        // swallow listener errors
      }
    }
  }

  async handleAgentEvent(_agentId: string, event: any): Promise<void> {
    await Promise.resolve();
    if (!event || typeof event !== 'object') return;
    const { type } = event as { type?: unknown };
    if (typeof type !== 'string') return;
    const role = String(_agentId);
    const text = getEventText(role, event as any);
    if (text == null) return;
    const isError = type === 'agent_end' && (event as any).stopReason === 'error';
    this.notifyUpdate(text, { agent: role, eventType: type }, isError);
  }

  async getBootstrapPrompt(role: string): Promise<string> {
    await Promise.resolve();
    const taskList = this.tasks.length ? this.tasks.join('\n') : '(no tasks)';
    return `Bootstrap prompt for ${role}\nTasks:\n${taskList}`;
  }

  async getContinuationPrompt(turn: number): Promise<string> {
    await Promise.resolve();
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

  async executeLoopIterationHelper(role: string, runtime: AgentTeamRuntime, turnCount: number, maxTurns: number): Promise<boolean> {
    // Giữ lại để backward-compat với tests, nhưng không dùng trong runAgentLoop mới
    const status = await this.getTeamStatus();
    if (status.completedTasks >= status.totalTasks && status.totalTasks > 0) {
      this.notifyUpdate(`all tasks completed for ${role}`);
      return false;
    }
    if (turnCount >= maxTurns && maxTurns > 0) {
      this.notifyUpdate(`max turns reached for ${role}`);
      return false;
    }
    const prompt = (runtime as any)?.session?.prompt;
    if (typeof prompt === 'function') {
      try {
        await prompt();
      } catch (err) {
        this.notifyUpdate(`Prompt error for ${role}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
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

export async function executeTeamTasks(
  team: AgentTeam,
  tasks: string[],
  onUpdate?: (update: AgentToolResult<unknown>) => void,
  _options?: { wait?: boolean; maxTurnsPerAgent?: number }
): Promise<AgentTeam> {
  team.setOnUpdate(onUpdate);
  const taskOwns = new Map<number, string[]>();
  for (let i = 0; i < tasks.length; i++) {
    taskOwns.set(i, []);
  }

  // Immediate start update (swallow onUpdate errors)
  try {
    onUpdate?.(team.createUpdate('Immediate start update', {}));
  } catch {
    process.stderr.write(`Failed to send immediate start update: update fail\n`);
  }

  team.initialize(tasks, taskOwns);
  const roles = team.roles.filter(r => r !== 'parent');
  // Map role -> child runtime riêng biệt (tạo trong setupChildRuntimes, lưu ở this.runtimes).
  // KHÔNG dùng team.parentRuntime cho tất cả role — điều đó làm agent chạy chung runtime cha,
  // không isolates, không song sleeping thực sự.
  const roleToRuntime = new Map<string, any>();
  for (const [idx, role] of roles.entries()) {
    roleToRuntime.set(role, team.runtimes[idx]);
  }
  team.startAgentLoops(roles, (role) => roleToRuntime.get(role));
  startCompletionMonitor(team);

  try {
    // Wait for child promises to settle if requested
    if (_options?.wait && team.childPromises?.length) {
      await Promise.all(team.childPromises);
    }

    // Completion message
    try {
      const summary = team.getContext().getTeamSummary();
      onUpdate?.(team.createUpdate(
        `Team execution complete: ${summary.completedTasks}/${summary.totalTasks} tasks done`,
        { completed: summary.completedTasks, total: summary.totalTasks }
      ));
    } catch {
      // swallow listener errors
    }

    return team;
  } finally {
    // Clear monitor interval if set
    if (team.monitorInterval) {
      clearInterval(team.monitorInterval);
      team.monitorInterval = null;
    }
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
  team.parentRuntime = parentRuntime;

  for (const role of allRolesWithParent) {
    team.registerRuntime(parentRuntime, role);
  }

  await team.setupChildRuntimes(parentRuntime, options.agentCwd);
  return team;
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


