#!/usr/bin/env node
/**
 * Team Workspace & Comm - workspace methods, publishMessage, getMessages,
 * getResults, getContext, sendMessage, updateStatus, notifyUpdate,
 * handleAgentEvent, getBootstrapPrompt, getContinuationPrompt, shouldTerminate,
 * waitForCompletion.
 * Extracted from team-manager-impl-core.ts (Cycle: God Object burn-down).
 */

import type { AgentTeam } from "./team-agent-types.js";

export function workspaceRead(team: AgentTeam, key: string): unknown {
  return team.agentWorkspace.get(key);
}

export function workspaceWrite(
  team: AgentTeam,
  key: string,
  value: unknown,
  owner: string
): void {
  team.agentWorkspace.set(key, value, owner);
}

export function workspaceGetEntry(
  team: AgentTeam,
  key: string
): { value: unknown; owner: string; timestamp: number } | undefined {
  return team.agentWorkspace.getEntry(key);
}

export function workspaceListByPrefix(team: AgentTeam, prefix: string): string[] {
  return team.agentWorkspace.listByPrefix(prefix);
}

export function workspaceList(team: AgentTeam): string[] {
  return team.agentWorkspace.list();
}

export function workspaceDelete(team: AgentTeam, key: string): boolean {
  return team.agentWorkspace.delete(key);
}

export function workspaceClear(team: AgentTeam): void {
  team.agentWorkspace.clear();
}

export function workspaceToObject(team: AgentTeam): Record<string, unknown> {
  return team.agentWorkspace.toObject();
}

export function getWorkspace(team: AgentTeam): { [key: string]: unknown } {
  return team.agentWorkspace as unknown as { [key: string]: unknown };
}

export function publishMessage(
  team: AgentTeam,
  channel: string,
  from: string,
  content: string
): void {
  team.messageBus.publish(channel, from, content);
}

export function getMessages(team: AgentTeam, channel: string, limit?: number): unknown[] {
  return team.messageBus.getMessages(channel, limit);
}

export function getResults(team: AgentTeam): string[] {
  return team.tasks.map((_, i) => team.taskStatusMap.get(i)?.result ?? '');
}

export function updateHeartbeat(team: AgentTeam, role: string): void {
  team.agentMonitor.updateHeartbeat(role);
}

export function getContext(team: AgentTeam): { getTeamSummary: () => { totalTasks: number; completedTasks: number; activeAgents: number } } {
  return {
    getTeamSummary: () => {
      const activeAgents = Array.from(team.agentStatuses.values()).filter(
        (a) => a.status === 'working'
      ).length;
      return {
        totalTasks: team.tasks.length,
        completedTasks: Array.from(team.taskStatusMap.values()).filter(
          (t) => t.status === 'completed'
        ).length,
        activeAgents,
      };
    },
  };
}

export async function sendMessage(
  team: AgentTeam,
  channel: string,
  content: string
): Promise<void> {
  await Promise.resolve();
  team.messageBus.sendMessage(channel, content);
}

export async function updateStatus(
  team: AgentTeam,
  agentId: string,
  status: string
): Promise<void> {
  await Promise.resolve();
  const role = team.roleByAgentId.get(agentId) ?? agentId;
  const existing = team.agentStatuses.get(role);
  team.agentStatuses = new Map(team.agentStatuses);
  team.agentStatuses.set(role, {
    currentTaskIndex: existing?.currentTaskIndex ?? null,
    status,
  });
}

export function notifyUpdate(
  team: AgentTeam,
  contentOrUpdate: string | { content: Array<{ type: string; text: string }>; details?: unknown; isError?: boolean },
  details?: unknown,
  isError?: boolean
): void {
  const update: { content: Array<{ type: string; text: string }>; details?: unknown; isError?: boolean } =
    typeof contentOrUpdate === 'string'
      ? { content: [{ type: 'text', text: contentOrUpdate }], details, isError: isError ?? false }
      : contentOrUpdate;
  if (team.onUpdate) {
    try {
      team.onUpdate(update);
    } catch {
      // swallow listener errors
    }
  }
}

export async function handleAgentEvent(
  team: AgentTeam,
  _agentId: string,
  event: unknown
): Promise<void> {
  await Promise.resolve();
  if (!event || typeof event !== 'object') return;
  const { type } = event as { type?: unknown };
  if (typeof type !== 'string') return;
  const role = String(_agentId);
  const text = team.getEventText(role, event);
  if (text === null) return;
  const isError = type === 'agent_end' && (event as { stopReason?: unknown }).stopReason === 'error';
  team.notifyUpdate(text, { agent: role, eventType: type }, isError);
}

export async function getBootstrapPrompt(team: AgentTeam, role: string): Promise<string> {
  await Promise.resolve();
  const taskList = team.tasks.length > 0 ? team.tasks.join('\n') : '(no tasks)';
  return `Bootstrap prompt for ${role}\nTasks:\n${taskList}`;
}

const RECENT_MESSAGES_LIMIT = 5;

export async function getContinuationPrompt(team: AgentTeam, turn: number): Promise<string> {
  await Promise.resolve();
  const all = Array.from(team.messageBus.getState().values()).flat();
  const recent = all.slice(-RECENT_MESSAGES_LIMIT).map((m) => `${m.from}: ${m.content}`).join('\n');
  return `Turn ${turn + 1}\n${recent}`;
}

export function shouldTerminate(
  _agentId: string,
  _status: unknown,
  _turnCount: number,
  _maxTurns: number
): boolean {
  return false;
}

export function waitForCompletion(): Promise<boolean> {
  return Promise.resolve(false);
}
