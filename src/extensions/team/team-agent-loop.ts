#!/usr/bin/env node
/**
 * Team Agent Loop - runAgentLoop, executeAgentPrompt, buildMission, getPromptFn,
 * handleNoTask, waitMsUntilNextRetry, executeLoopIterationHelper.
 * Extracted from team-manager-impl-core.ts (Cycle: God Object burn-down).
 */

import type { AgentTeam, AgentTeamRuntime } from "./team-agent-types.js";
import { handleAgentFailure } from "./team-task-result.js";

/** Xử lý khi không còn task claim được: chờ retry hoặc thoát vòng lặp. */
export async function handleNoTask(
  team: AgentTeam,
  role: string
): Promise<"wait" | "exit"> {
  const waitMs = waitMsUntilNextRetry(team);
  if (waitMs !== undefined) {
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    return "wait";
  }
  team.agentStatuses.set(role, { currentTaskIndex: null, status: "idle" });
  (team.agentMonitor as { setAgentStatus(role: string, status: { currentTaskIndex: number | null; status: string }): void }).setAgentStatus(role, {
    currentTaskIndex: null,
    status: "idle",
  });
  return "exit";
}

/** Thời gian (ms) còn lại đến lần retry sớm nhất among pending tasks, hoặc undefined nếu không có. */
export function waitMsUntilNextRetry(team: AgentTeam): number | undefined {
  let earliest: number | undefined;
  const now = Date.now();
  for (let i = 0; i < team.tasks.length; i++) {
    const st = team.taskStatusMap.get(i);
    if (!st) continue;
    if (
      st.status === "pending" &&
      st.retryAvailableAt !== undefined &&
      st.retryAvailableAt > now
    ) {
      if (earliest === undefined || st.retryAvailableAt < earliest) {
        earliest = st.retryAvailableAt;
      }
    }
  }
  return earliest !== undefined ? Math.max(0, earliest - now) : undefined;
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

/** ═════════════════════════════════════════════════════════════════════
 *  VÒNG LOOP CHÍNH — giống InteractiveMode while(true)
 *  Lấy task từ queue, gọi prompt, hoàn thành, lặp lại.
 * ═════════════════════════════════════════════════════════════════════ */
export async function runAgentLoop(
  team: AgentTeam,
  role: string,
  runtime: AgentTeamRuntime,
  controller: AbortController
): Promise<void> {
  while (!controller.signal.aborted) {
    const taskIndex = team.claimNextTask(role);
    if (taskIndex === null) {
      const action = await handleNoTask(team, role);
      if (action === "exit") break;
      continue;
    }

    try {
      await executeAgentPrompt(team, role, runtime, taskIndex);
      completeTaskLoop(team, role, taskIndex);
    } catch (err) {
      handleAgentFailure(team, role, taskIndex, err);
    }
    // Không break — tiếp tục vòng lặp lấy task tiếp theo
  }
}

/** ═════════════════════════════════════════════════════════════════════
 *  Gọi session.prompt() VỚI NHIỆM VỤ CỤ THỂ (không gọi rỗng)
 * ═════════════════════════════════════════════════════════════════════ */
/** Xây dựng chuỗi nhiệm vụ (mission) gửi đến agent cho một task. */
export function buildMission(
  taskIndex: number,
  task: string,
  owns: string[]
): string {
  return `Task ${taskIndex}: ${task}\n\nFiles you can modify: ${owns.length > 0 ? owns.join(", ") : "none"}\n\nComplete this task and report the result.`;
}

/** Lấy hàm prompt từ runtime của role, hoặc ném lỗi nếu không có. */
export function getPromptFn(
  runtime: AgentTeamRuntime
): (mission: string) => Promise<unknown> {
  const prompt = (runtime as { session?: { prompt?: unknown } } | undefined)?.session?.prompt;
  if (typeof prompt !== "function") {
    throw new Error("No prompt function for role");
  }
  return prompt as (mission: string) => Promise<unknown>;
}

export async function executeAgentPrompt(
  team: AgentTeam,
  role: string,
  runtime: AgentTeamRuntime,
  taskIndex: number
): Promise<void> {
  const task = team.tasks[taskIndex];
  if (!task) throw new Error(`Task ${taskIndex} not found`);

  const prompt = getPromptFn(runtime);

  const owns = team.taskOwns.get(taskIndex) ?? [];
  const mission = buildMission(taskIndex, task as string, owns);

  try {
    const output = await prompt(mission);
    const state = team.taskStatusMap.get(taskIndex);
    if (state) state.result = String(output);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    team.notifyUpdate(`Prompt error for ${role} on task ${taskIndex}: ${message}`);
    throw err;
  }
}
