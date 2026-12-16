#!/usr/bin/env node

/**
 * Team Ops Renderer
 *
 * Beautiful UI for team_ops tool results.
 * Shows team status, tasks, workspace, messages.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { ICONS } from "../utils/icons.js";

const MAX_AGENT_TASK_PREVIEW = 40;
const MAX_MESSAGES_DISPLAY = 10;
const MAX_MESSAGE_PREVIEW = 60;
const MAX_VALUE_PREVIEW = 200;

interface TeamStatusDetails {
  teamId: string;
  totalAgents: number;
  activeAgents: number;
  pendingTasks: number;
  completedTasks: number;
  agents?: Array<{ id: string; status: string; currentTask?: string }>;
}

interface TeamMessage {
  from: string;
  channel: string;
  content: string;
  timestamp: string;
}

// interface WorkspaceEntry unused - removed

/**
 * Register the team_ops renderer.
 */
function renderGetTeamStatus(details: any, _theme: any): string[] {
  const status = details as TeamStatusDetails;
  const lines: string[] = [];
  lines.push(`\nTeam: ${status.teamId}`);
  lines.push(`Agents: ${status.activeAgents}/${status.totalAgents} active`);
  lines.push(`Tasks: ${status.pendingTasks} pending, ${status.completedTasks} completed`);

  if (status.agents && status.agents.length > 0) {
    lines.push("\nAgents:");
    for (const agent of status.agents) {
      const statusIcon = agent.status === "working" ? "🔄" : "💤";
      lines.push(`  ${statusIcon} ${agent.id}: ${agent.status}${agent.currentTask ? ` - ${agent.currentTask.substring(0, MAX_AGENT_TASK_PREVIEW)}...` : ''}`);
    }
  }
  return lines;
}

function renderGetMessages(details: any, theme: any): string[] {
  const messages = details.messages as TeamMessage[] || [];
  const lines: string[] = [];
  lines.push(`\nMessages (${messages.length}):`);
  for (const msg of messages.slice(0, MAX_MESSAGES_DISPLAY)) {
    lines.push(`  [${msg.channel}] ${theme.fg("accent", msg.from)}: ${msg.content.substring(0, MAX_MESSAGE_PREVIEW)}${msg.content.length > MAX_MESSAGE_PREVIEW ? '...' : ''}`);
  }
  if (messages.length > MAX_MESSAGES_DISPLAY) {
    lines.push(`  ${theme.fg("dim", `...and ${messages.length - MAX_MESSAGES_DISPLAY} more.`)}`);
  }
  return lines;
}

function renderWorkspaceRead(details: any, theme: any): string[] {
  const lines: string[] = [];
  lines.push(`\nWorkspace key: ${theme.fg("accent", details.key)}`);
  if (details.value !== undefined) {
    lines.push(`Value: ${theme.fg("text", details.value.substring(0, MAX_VALUE_PREVIEW))}${details.value.length > MAX_VALUE_PREVIEW ? '...' : ''}`);
  } else {
    lines.push(theme.fg("dim", "No value set"));
  }
  return lines;
}

function renderWorkspaceWrite(details: any, theme: any): string[] {
  return [`\n${theme.fg("success", ICONS.success + " Wrote to workspace")}: ${details.key}`];
}

function renderSendMessage(details: any, theme: any): string[] {
  return [`\n${theme.fg("success", ICONS.success + " Message sent")} to ${details.channel || 'team.chat'}`];
}

function renderClaimTask(details: any, theme: any): string[] {
  if (details.taskIndex !== undefined) {
    return [`\n${theme.fg("success", ICONS.success + " Claimed task")} #${details.taskIndex}`];
  }
  return [`\n${theme.fg("warning", "No tasks available")}`];
}

function renderCompleteTask(details: any, theme: any): string[] {
  return [`\n${theme.fg("success", ICONS.success + " Completed task")} #${details.taskIndex}`];
}

function renderReleaseTask(details: any, theme: any): string[] {
  return [`\n${theme.fg("accent", "↩ Released task")} #${details.taskIndex}`];
}

function renderUpdateStatus(details: any, theme: any): string[] {
  return [`\n${theme.fg("accent", ICONS.statusUpdated + " Status updated")}: ${details.status}`];
}

/** Header line shared by every team_ops result. */
function pushHeader(lines: string[], theme: any): void {
  lines.push(theme.fg("accent", "👥 Team Ops").bold());
}

/** The tool's own content line, unless the result is an error line. */
function pushContent(lines: string[], contentText: string, theme: any): void {
  if (contentText && !contentText.includes("❌")) {
    lines.push(`\n${theme.fg("text", contentText)}`);
  }
}

/** One renderer per team_ops action (table stays module-level: no per-call build). */
const TEAM_OPS_RENDERERS: Record<string, (d: any, t: any) => string[]> = {
  get_team_status: renderGetTeamStatus,
  get_messages: renderGetMessages,
  workspace_read: renderWorkspaceRead,
  workspace_write: renderWorkspaceWrite,
  send_message: renderSendMessage,
  claim_task: renderClaimTask,
  complete_task: renderCompleteTask,
  release_task: renderReleaseTask,
  update_status: renderUpdateStatus,
};

/** The action's own block, or the unknown-action notice. */
function pushActionBlock(lines: string[], details: any, theme: any): void {
  const renderer = TEAM_OPS_RENDERERS[details.action];
  if (renderer) {
    lines.push(...renderer(details, theme));
    return;
  }
  lines.push(`\n${theme.fg("warning", `Unknown action: ${details.action}`)}`);
}

/** The full rendered text for one team_ops result message. */
function renderTeamOpsResult(msg: any, theme: any): Text {
  const details = msg.details;
  if (!details) {
    return new Text("👥 Team operation");
  }

  const lines: string[] = [];
  pushHeader(lines, theme);
  pushContent(lines, msg.content?.[0]?.text || "", theme);

  if (details.error || msg.isError) {
    lines.push(`\n${theme.fg("error", `❌ ${details.error || "Error occurred"}`)}`);
    return new Text(lines.join("\n"));
  }

  pushActionBlock(lines, details, theme);
  return new Text(lines.join("\n"));
}

export function registerTeamOpsRenderer(api: ExtensionAPI): void {
  if (typeof api.registerMessageRenderer !== 'function') {
    return;
  }

  api.registerMessageRenderer("team_ops_result", (msg: any, _options, theme) =>
    renderTeamOpsResult(msg, theme)
  );
}
