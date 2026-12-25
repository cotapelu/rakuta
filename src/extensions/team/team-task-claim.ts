#!/usr/bin/env node
/**
 * Team Task Claim - claimNextTask, claimTask, findNextClaimableIndex, isClaimable,
 * syncTaskStatus, releaseTask, canReleaseTask, resetTaskToPending, setRoleIdle.
 * Extracted from team-manager-impl-core.ts (Cycle: God Object burn-down).
 */

import type { AgentTeam, TeamTaskState } from "./team-agent-types.js";

/** Claim next pending task for a role */
export function claimNextTask(team: AgentTeam, role: string): number | null {
  const idx = findNextClaimableIndex(team);
  if (idx === null) return null;
  const state = team.taskStatusMap.get(idx);
  if (!state) return null;
  state.status = "in_progress";
  state.assignee = role;
  const tmEnt = team.taskManager.taskStatuses.get(idx);
  if (tmEnt) {
    tmEnt.assignee = role;
    tmEnt.status = "in_progress";
  }
  updateAgentStatusOnClaim(team, role, idx);
  syncPendingIndicesAfterClaim(team, idx);
  notifyTaskClaimed(team, role, idx);
  return idx;
}

/** Update agent and monitor status after a task is claimed. */
function updateAgentStatusOnClaim(team: AgentTeam, role: string, idx: number): void {
  team.agentStatuses.set(role, { currentTaskIndex: idx, status: "working" });
  team.agentMonitor.setAgentStatus(role, {
    currentTaskIndex: idx,
    status: "working",
  });
}

/** Remove claimed index from both pendingIndices lists. */
function syncPendingIndicesAfterClaim(team: AgentTeam, idx: number): void {
  const pi = team.taskManager.pendingIndices;
  const piIdx = pi.indexOf(idx);
  if (piIdx !== -1) pi.splice(piIdx, 1);
  const tpi = team.pendingIndices;
  const tpiIdx = tpi.indexOf(idx);
  if (tpiIdx !== -1) tpi.splice(tpiIdx, 1);
}

/** Notify listeners that a task was claimed. */
function notifyTaskClaimed(team: AgentTeam, role: string, idx: number): void {
  team.notifyUpdate(`🔨 Agent ${role} claimed task ${idx}`, {
    agent: role,
    taskIndex: idx,
    retryCount: 0,
  });
}

/** Claim next pending task for a role (alias kept for compatibility with tests). */
export function claimTask(team: AgentTeam, role: string): number | null {
  return claimNextTask(team, role);
}

/** Tìm index task pending tiếp theo có thể claim, sync trạng thái từ taskManager nếu cần. */
export function findNextClaimableIndex(team: AgentTeam): number | null {
  for (let i = 0; i < team.tasks.length; i++) {
    syncTaskStatus(team, i);
    const state = team.taskStatusMap.get(i);
    if (!state) continue;
    if (!isClaimable(team, state, i)) continue;
    return i;
  }
  return null;
}

/** Kiểm tra task có thể claim ngay: status pending và (không có retryAvailableAt hoặc đã hết hạn). */
export function isClaimable(team: AgentTeam, state: TeamTaskState, i: number): boolean {
  if (state.status !== "pending") return false;
  const retryAt = state.retryAvailableAt;
  if (retryAt === undefined || retryAt <= Date.now()) return true;
  // taskStatusMap chưa hết hạn nhưng taskManager đã expire (test set trực tiếp): sync và cho phép claim.
  const tmRetry = team.taskManager.taskStatuses.get(i)?.retryAvailableAt;
  return tmRetry !== undefined && tmRetry <= Date.now();
}

/** Đồng bộ trạng thái task từ taskManager vào taskStatusMap cho index i. */
export function syncTaskStatus(team: AgentTeam, i: number): void {
  const state = team.taskStatusMap.get(i);
  const srcEntry = team.taskManager.taskStatuses.get(i);
  if (!state && srcEntry) {
    team.taskStatusMap.set(i, { ...srcEntry });
    return;
  }
  if (!state || !srcEntry) return;
  state.status = srcEntry.status;
  state.assignee = srcEntry.assignee;
  state.retryCount = srcEntry.retryCount;
}

/** Kiểm tra task có thể release không (trạng thái in_progress và assignee khớp). */
export function canReleaseTask(
  _team: AgentTeam,
  state: TeamTaskState | undefined,
  role: string
): boolean {
  if (!state || state.assignee !== role || state.status === "completed" || state.status === "failed")
    return false;
  return true;
}

/** Đặt task về trạng thái pending và xóa assignee. */
export function resetTaskToPending(
  _team: AgentTeam,
  state: TeamTaskState | undefined,
  tmEntry: TeamTaskState | undefined
): void {
  if (!state) return;
  state.assignee = null;
  state.status = "pending";
  if (tmEntry) {
    tmEntry.assignee = null;
    tmEntry.status = "pending";
  }
}

/** Đặt role về trạng thái idle. */
export function setRoleIdle(team: AgentTeam, role: string): void {
  team.agentStatuses.set(role, { currentTaskIndex: null, status: "idle" });
  team.agentMonitor.setAgentStatus(role, { currentTaskIndex: null, status: "idle" });
}
