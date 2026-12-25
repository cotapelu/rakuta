#!/usr/bin/env node
/**
 * Team Task Result - applyFailureResult, syncBothSources, reportFailure,
 * handleAgentFailure, failureErrorMessage.
 * Extracted from team-manager-impl-core.ts (Cycle: God Object burn-down).
 */

import type { AgentTeam, TeamTaskState } from "./team-agent-types.js";

const MAX_RETRIES = 3;

/** Xây dựng chuỗi lỗi từ đối tượng error hoặc chuỗi thô. */
export function failureErrorMessage(error?: unknown): string {
  if (error instanceof Error) return error.message;
  if (error === null || error === undefined) return '';
  return JSON.stringify(error);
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

export function handleAgentFailure(
  team: AgentTeam,
  role: string,
  taskIndex: number,
  error?: unknown
): void {
  const mapState = team.taskStatusMap.get(taskIndex);
  const tmState = team.taskManager.taskStatuses.get(taskIndex);
  const state = mapState ?? tmState;
  if (!state || state.assignee !== role) return;

  syncBothSources(team, taskIndex, mapState, tmState);
  const m = team.taskStatusMap.get(taskIndex);
  const t = team.taskManager.taskStatuses.get(taskIndex);
  if (!m || !t) return;
  m.assignee = null;
  t.assignee = null;
  const errMsg = failureErrorMessage(error);
  const retryCount = Math.max(t.retryCount, m.retryCount) + 1;
  applyFailureResult(team, m, t, taskIndex, retryCount, errMsg);
  reportFailure(team, role, taskIndex, errMsg, retryCount);
}

export function syncBothSources(
  _team: AgentTeam,
  taskIndex: number,
  mapState: unknown,
  tmState: unknown
): void {
  if (mapState && !tmState) {
    _team.taskManager.taskStatuses.set(taskIndex, { ...(mapState as TeamTaskState) });
  } else if (tmState && !mapState) {
    _team.taskStatusMap.set(taskIndex, { ...(tmState as TeamTaskState) });
  }
}

export function applyFailureResult(
  team: AgentTeam,
  m: TeamTaskState,
  t: TeamTaskState,
  taskIndex: number,
  retryCount: number,
  errMsg: string
): void {
  m.retryCount = retryCount;
  t.retryCount = retryCount;
  if (retryCount >= MAX_RETRIES) {
    markTaskFailed(team, m, t, errMsg);
  } else {
    markTaskPending(team, m, t, retryCount);
    addTaskToPendingIndices(team, taskIndex);
  }
}

/** Đánh dấu task là failed và xóa retryAvailableAt. */
export function markTaskFailed(
  _team: AgentTeam,
  m: TeamTaskState,
  t: TeamTaskState,
  errMsg: string
): void {
  m.status = 'failed';
  m.result = errMsg;
  delete m.retryAvailableAt;
  t.status = 'failed';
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
  m.status = 'pending';
  m.retryAvailableAt = retryAt;
  t.status = 'pending';
  t.retryAvailableAt = retryAt;
}

/** Thêm taskIndex vào pendingIndices nếu chưa có. */
export function addTaskToPendingIndices(team: AgentTeam, taskIndex: number): void {
  if (team.pendingIndices.indexOf(taskIndex) === -1) {
    team.pendingIndices.push(taskIndex);
    team.pendingIndices.sort((a, b) => a - b);
  }
}
