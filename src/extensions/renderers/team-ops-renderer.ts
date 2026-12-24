#!/usr/bin/env node

/**
 * Team Ops Renderer
 *
 * Beautiful UI for team_ops tool results.
 * Shows team status, tasks, workspace, messages.
 */

import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { registerMessageRenderer } from "./registration.js";

const TASK_PREVIEW_LENGTH = 40;

interface TeamStatusDetails {
  action: "get_team_status";
  teamId: string;
  totalAgents: number;
  activeAgents: number;
  pendingTasks: number;
  completedTasks: number;
  agents: Array<{ id: string; status: string; currentTask?: string }>;
  error?: string;
}

interface WorkspaceDetails {
  action: "workspace_read" | "workspace_write";
  key: string;
  value?: unknown;
}

interface MessageDetails {
  action: "get_messages";
  messages: Array<{ from: string; channel: string; content: string }>;
}

interface CommandDetails {
  action: "send_message" | "claim_task" | "complete_task" | "release_task" | "update_status";
  channel?: string;
  taskIndex?: number;
  status?: string;
}

type TeamOpsDetails = TeamStatusDetails | WorkspaceDetails | MessageDetails | CommandDetails;

function agentIcon(status: string): string {
  switch (status) {
    case "working": return "🔄";
    case "idle": return "💤";
    default: return "⚪";
  }
}

function renderTeamStatus(details: TeamStatusDetails, theme: Theme): string[] {
  const lines: string[] = [];
  if (details.error) {
    lines.push(theme.fg("accent", "👥 Team Ops").bold());
    lines.push(`❌ ${details.error}`);
    return lines;
  }
  lines.push(theme.fg("accent", "👥 Team Ops").bold());
  lines.push(`Team: ${details.teamId}`);
  lines.push(`Agents: ${details.activeAgents}/${details.totalAgents} active`);
  lines.push(`Tasks: ${details.pendingTasks} pending, ${details.completedTasks} completed`);
  for (const agent of details.agents) {
    const task = agent.currentTask ? `: ${agent.currentTask.slice(0, TASK_PREVIEW_LENGTH)}` : "";
    lines.push(`${agentIcon(agent.status)} ${agent.id}: ${agent.status}${task}`);
  }
  return lines;
}

function renderWorkspaceRead(details: WorkspaceDetails): string[] {
  const hasValue = details.value !== undefined && details.value !== null;
  return [`Workspace key: ${details.key}`, hasValue ? String(details.value) : "No value set"];
}

function renderWorkspaceWrite(details: WorkspaceDetails): string[] {
  return [`✓ Wrote to workspace: ${details.key}`];
}

function renderMessages(details: MessageDetails): string[] {
  const lines: string[] = [`Messages (${details.messages.length}):`];
  const shown = details.messages.slice(0, 10);
  for (const m of shown) {
    lines.push(`[${m.channel}] ${m.from}: ${m.content}`);
  }
  if (details.messages.length > 10) {
    lines.push(`...and ${details.messages.length - 10} more.`);
  }
  return lines;
}

function renderCommand(details: CommandDetails): string[] {
  switch (details.action) {
    case "send_message":
      return [`✓ Message sent to ${details.channel ?? "team.chat"}`];
    case "claim_task":
      return details.taskIndex !== undefined ? [`✓ Claimed task #${details.taskIndex}`] : ["No tasks available"];
    case "complete_task":
      return details.taskIndex !== undefined ? [`✓ Completed task #${details.taskIndex}`] : [];
    case "release_task":
      return details.taskIndex !== undefined ? [`↩ Released task #${details.taskIndex}`] : [];
    case "update_status":
      return details.status !== undefined ? [`● Status updated: ${details.status}`] : [];
    default:
      return [];
  }
}

function buildTeamOpsLines(details: TeamOpsDetails | undefined, theme: Theme): string[] {
  if (!details) return [];
  switch (details.action) {
    case "get_team_status":
      return renderTeamStatus(details, theme);
    case "workspace_read":
      return renderWorkspaceRead(details);
    case "workspace_write":
      return renderWorkspaceWrite(details);
    case "get_messages":
      return renderMessages(details);
    case "send_message":
    case "claim_task":
    case "complete_task":
    case "release_task":
    case "update_status":
      return renderCommand(details);
    default:
      const action = String((details as { action: string }).action);
      return [`Unknown action: ${action}`];
  }
}

/** Register the team_ops renderer when the extension API supports it. */
export function registerTeamOpsRenderer(api: ExtensionAPI): void {
  registerMessageRenderer(api, "team_ops", (_msg: unknown, _options: unknown, theme: unknown) => {
    const details = (_msg as { details?: unknown }).details as TeamOpsDetails | undefined;
    return new Text(buildTeamOpsLines(details, theme as Theme).join("\n"));
  });
}
