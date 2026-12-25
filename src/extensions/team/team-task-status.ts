#!/usr/bin/env node
/**
 * Team Task Status - getTeamStatus, countTasksByStatus, buildTaskItem,
 * syncTaskManagerFromTaskMap, syncTaskMapFromTaskManager, initTaskStatuses,
 * resetAgentStatuses, completeTask, reportResult, completeTaskLoop,
 * markTaskFailed, markTaskPending, addTaskToPendingIndices.
 * Extracted from team-manager-impl-core.ts (Cycle: God Object burn-down).
 */

import type { AgentTeam, TeamTaskState, TeamStatus } from "./team-agent-types.js";

type TaskItem = {
  index: number;
  assignee: string | null;
  status: string;
  result: string;
  retryCount: number;
  retryAvailableAt?: number;
};

/** Xây dựng chuỗi nhiệm vụ (mission) gửi đến agent cho một task. */
export function buildTaskItem(team: AgentTeam, i: number): TaskItem {
  const state = team.taskStatusMap.get(i);
  return {
    index: i,
    assignee: state?.assignee ?? null,
    status: state?.status ?? "pending",
    result: state?.result ?? "",
    retryCount: state?.retryCount ?? 0,
    ...buildRetryAvailableAt(state),
  };
}

function buildRetryAvailableAt(state: TeamTaskState | undefined): { retryAvailableAt?: number } {
  const retryAvailableAt = state?.retryAvailableAt;
  if (retryAvailableAt !== undefined) {
    return { retryAvailableAt };
  }
  return {};
}

/** Đếm số task theo từng trạng thái từ danh sách task items. */
export function countTasksByStatus(
  taskList: TeamStatus["tasks"]
): { completedTasks: number; failedTasks: number; pendingTasks: number } {
  let completedTasks = 0;
  let failedTasks = 0;
  let pendingTasks = 0;
  for (const item of taskList) {
    if (item.status === "completed") completedTasks++;
    else if (item.status === "failed") failedTasks++;
    else pendingTasks++;
  }
  return { completedTasks, failedTasks, pendingTasks };
}

/** Đồng bộ taskManager.taskStatuses từ taskStatusMap trước khi reclaim
 *  (claimNextTask chỉ viết vào taskStatusMap, chưa cập nhật taskManager) */
export function syncTaskManagerFromTaskMap(team: AgentTeam): void {
  for (let i = 0; i < team.tasks.length; i++) {
    const state = team.taskStatusMap.get(i);
    const tmState = team.taskManager.getTaskStatus(i);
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
export function syncTaskMapFromTaskManager(team: AgentTeam): void {
  const all = team.taskManager.getAllTaskStatuses();
  for (const [idx, task] of all) {
    const state = team.taskStatusMap.get(Number(idx));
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

/** Khởi tạo taskStatusMap và taskOwns từ danh sách tasks */
export function initTaskStatuses(
  team: AgentTeam,
  tasks: string[],
  taskOwns?: Map<number, string[]>
): void {
  for (let i = 0; i < tasks.length; i++) {
    team.taskStatusMap.set(i, {
      status: "pending",
      assignee: null,
      result: "",
      retryCount: 0,
    });
    if (taskOwns) {
      team.taskOwns.set(i, taskOwns.get(i) ?? []);
    }
  }
}

/** Đặt lại trạng thái idle cho mọi agent role */
export function resetAgentStatuses(team: AgentTeam): void {
  for (const role of team.agentMonitor.agentStatuses.keys()) {
    team.agentStatuses.set(role, { currentTaskIndex: null, status: "idle" });
  }
  for (const role of team.roles) {
    team.agentStatuses.set(role, { currentTaskIndex: null, status: "idle" });
  }
}

/** Lấy trạng thái toàn bộ team. */
export function getTeamStatus(team: AgentTeam): TeamStatus {
  const tasks = team.tasks.map((_, i) => {
    const state = team.taskStatusMap.get(i);
    return {
      index: i,
      assignee: state?.assignee ?? null,
      status: state?.status ?? "pending",
      result: state?.result ?? "",
      retryCount: state?.retryCount ?? 0,
      ...(state?.retryAvailableAt !== undefined ? { retryAvailableAt: state.retryAvailableAt } : {}),
    };
  });
  const { completedTasks, failedTasks, pendingTasks } = countTasksByStatus(tasks);
  return {
    isComplete: completedTasks + failedTasks === team.tasks.length && team.tasks.length > 0,
    totalTasks: team.tasks.length,
    completedTasks,
    failedTasks,
    pendingTasks,
    teamId: team.id,
    tasks,
  };
}

/** Đánh dấu task hoàn thành và thông báo. */
export function completeTaskLoop(
  team: AgentTeam,
  role: string,
  taskIndex: number
): void {
  const state = team.taskStatusMap.get(taskIndex);
  if (state) {
    state.status = "completed";
    state.result = "completed by " + role;
    state.assignee = null;
  }
  team.agentStatuses.set(role, { currentTaskIndex: null, status: "idle" });
  team.agentMonitor.setAgentStatus(role, {
    currentTaskIndex: null,
    status: "idle",
  });
  team.notifyUpdate(`✅ Agent ${role} completed task ${taskIndex}`, {
    agent: role,
    taskIndex,
  });
}

/** Ghi lỗi ra stderr và thông báo sự cố qua onUpdate. */
export function reportFailure(
  team: AgentTeam,
  role: string,
  taskIndex: number,
  errMsg: string,
  retryCount: number
): void {
  process.stderr.write(
    `[AgentTeam] Task ${taskIndex} failed for agent ${role}: ${errMsg}\n`
  );
  team.notifyUpdate(
    `❌ Task ${taskIndex} failed after ${retryCount} retries (agent: ${role})`,
    {
      agent: role,
      taskIndex,
      retryCount,
      error: errMsg,
    },
    true
  );
}

/** Đánh dấu task là failed và xóa retryAvailableAt. */
export function markTaskFailed(
  _team: AgentTeam,
  m: TeamTaskState,
  t: TeamTaskState,
  errMsg: string
): void {
  m.status = "failed";
  m.result = errMsg;
  delete m.retryAvailableAt;
  t.status = "failed";
  t.result = errMsg;
  delete t.retryAvailableAt;
}

/** Đánh dấu task là pending và thiết lập retryAvailableAt. */
export function markTaskPending(
  _team: AgentTeam,
  m: TeamTaskState,
  t: TeamTaskState,
  retryCount: number
): void {
  const retryAt = Date.now() + (retryCount * 1000);
  m.status = "pending";
  m.retryAvailableAt = retryAt;
  t.status = "pending";
  t.retryAvailableAt = retryAt;
}

/** Thêm taskIndex vào pendingIndices nếu chưa có. */
export function addTaskToPendingIndices(team: AgentTeam, taskIndex: number): void {
  if (team.pendingIndices.indexOf(taskIndex) === -1) {
    team.pendingIndices.push(taskIndex);
    team.pendingIndices.sort((a, b) => a - b);
  }
}
