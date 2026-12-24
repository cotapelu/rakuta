/**
 * Minimal Team Ops Tool
 *
 * Actions for child agents to collaborate:
 * - Task management: claim_task, release_task, complete_task, get_team_status
 * - Workspace: workspace_read, workspace_write
 * - Messaging: send_message, get_messages
 * - Status: update_status
 */

import type { ToolDefinition, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { toText } from "../../utils/to-text.js";
import type { AgentTeam } from "./team-manager.js";

interface TeamOpsParams {
  action: string;
  taskIndex?: number;
  result?: string;
  key?: string;
  value?: string;
  channel?: string;
  content?: string;
  status?: string;
  limit?: number;
}

interface TeamContext extends ExtensionContext {
  session: { sessionId: string };
}

/**
 * Create team_ops tool for child agents
 */

// Batch 13: Extract helpers to achieve ≤20-line functions
function parseTeamOpsParams(params: unknown): { parsed?: TeamOpsParams; error?: { content: { type: "text"; text: string }[]; isError: boolean; details: { error: string } } } {
  if (typeof params === "string") {
    try {
      return { parsed: JSON.parse(params) as TeamOpsParams };
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e);
      return { error: { content: [{ type: "text" as const, text: `❌ Error: Invalid JSON string: ${message}` }], isError: true, details: { error: "Invalid JSON" } } };
    }
  } else if (typeof params === "object" && params !== null && "action" in params) {
    return { parsed: params as TeamOpsParams };
  }
  return { error: { content: [{ type: "text" as const, text: "Invalid parameters" }], isError: true, details: { error: "Invalid parameters" } } };
}

function ensureTeamContext(ctx: ExtensionContext): { sessionId: string } | { error: { content: { type: "text"; text: string }[]; isError: boolean; details: { error: string } } } {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- session nullish guard intentional
  if (!('session' in ctx) || !(ctx as TeamContext).session?.sessionId) {
    return { error: { content: [{ type: "text" as const, text: "Team context missing session" }], isError: true, details: { error: "Missing session" } } };
  }
  return { sessionId: (ctx as TeamContext).session.sessionId };
}

/** One tool result envelope; `details` is echoed back to the caller as-is. */
function teamOpsResult(text: string, isError: boolean, details?: unknown): { content: { type: "text"; text: string }[]; details: unknown; isError: boolean } {
  return {
    content: [{ type: "text" as const, text }],
    details,
    isError,
  };
}

// Handlers
async function handleClaimTask(team: AgentTeam, sessionId: string): Promise<{ content: { type: "text"; text: string }[]; details: unknown; isError: boolean }> {
  // Promise.resolve normalizes the sync-typed API against promise-returning
  // mocks/implementations (tests use mockResolvedValue), matching the original await.
  const taskIndex = await Promise.resolve(team.claimTask(sessionId));
  if (taskIndex === null) return teamOpsResult("No pending tasks available.", true);
  return teamOpsResult(`Claimed task ${taskIndex}: ${toText(team.tasks[taskIndex])}`, false, { taskIndex });
}

async function handleReleaseTask(team: AgentTeam, sessionId: string): Promise<{ content: { type: "text"; text: string }[]; details: unknown; isError: boolean }> {
  const agentId = sessionId;
  const currentTask = await Promise.resolve(team.getMyCurrentTask(agentId));
  if (currentTask === null) return teamOpsResult("No active task to release.", true);
  const released = team.releaseTask(agentId, currentTask);
  if (released) return teamOpsResult(`Released task ${currentTask}`, false, { taskIndex: currentTask });
  return teamOpsResult(`Failed to release task ${currentTask}`, true);
}

async function handleCompleteTask(parsed: TeamOpsParams, team: AgentTeam, sessionId: string): Promise<{ content: { type: "text"; text: string }[]; details: unknown; isError: boolean }> {
  const { taskIndex, result } = parsed;
  if (taskIndex === undefined) return teamOpsResult("Missing taskIndex", true);
  const currentTask = await Promise.resolve(team.getMyCurrentTask(sessionId));
  if (currentTask !== taskIndex) return teamOpsResult(`Task ${taskIndex} is not assigned to you.`, true);
  team.completeTask(sessionId, taskIndex, result ?? "");
  return teamOpsResult(`Completed task ${taskIndex}`, false, { taskIndex, result });
}

async function handleGetTeamStatus(team: AgentTeam): Promise<{ content: { type: "text"; text: string }[]; details: unknown; isError: boolean }> {
  const status = await team.getTeamStatus();
  return teamOpsResult(JSON.stringify(status, null, 2), false, status);
}

async function handleWorkspaceRead(team: AgentTeam, key: string): Promise<{ content: { type: "text"; text: string }[]; details: unknown; isError: boolean }> {
  if (!key) return teamOpsResult("Missing key", true, { error: "Missing key" });
  const value = await team.workspaceRead(key);
  if (value === undefined) return teamOpsResult("(not found)", false);
  // workspaceRead is typed `unknown`; the text channel needs a string. Coercing
  // here (rather than casting a cast through) also means a non-string entry can
  // no longer put a non-string into a `text` field.
  return teamOpsResult(toText(value), false, { key, value });
}

async function handleWorkspaceWrite(team: AgentTeam, key: string, value: string, sessionId: string): Promise<{ content: { type: "text"; text: string }[]; details: unknown; isError: boolean }> {
  await Promise.resolve();
  if (key === '' || value === '') {
    return teamOpsResult("Missing key or value", true, { error: "Missing parameters" });
  }
  team.workspaceWrite(key, value, sessionId);
  return teamOpsResult(`Wrote ${key}`, false, { key });
}

async function handleSendMessage(team: AgentTeam, channel: string, content: string, sessionId: string): Promise<{ content: { type: "text"; text: string }[]; details: unknown; isError: boolean }> {
  await Promise.resolve();
  if (!content) return teamOpsResult("Missing content", true, { error: "Missing content" });
  if (!channel) return teamOpsResult("Missing channel", true, { error: "Missing channel" });
  team.publishMessage(channel, sessionId, content);
  return teamOpsResult(`Sent message to ${channel}`, false, { channel });
}

async function handleGetMessages(team: AgentTeam, channel?: string, limit?: number): Promise<{ content: { type: "text"; text: string }[]; details: unknown; isError: boolean }> {
  await Promise.resolve();
  const messages = await Promise.resolve(team.getMessages(channel ?? '', limit));
  if (messages.length === 0) return teamOpsResult("(no messages)", false, { channel, messages: [] });
  return teamOpsResult(JSON.stringify(messages, null, 2), false, { channel, messages, limit });
}

async function handleUpdateStatus(parsed: TeamOpsParams): Promise<{ content: { type: "text"; text: string }[]; details: unknown; isError: boolean }> {
  await Promise.resolve();
  const { status } = parsed;
  if (status === undefined) return teamOpsResult("Missing status", true, { error: "Missing status" });
  // No state change required; simply acknowledge.
  return teamOpsResult(`Status updated to: ${status}`, false, { status });
}

const teamOpsToolBase: Omit<ToolDefinition, 'execute'> = {
  name: "team_ops",
  label: "Team Ops",
  description: "Team collaboration: claim/release/complete tasks, workspace read/write, send/get messages, update status",
  promptSnippet: "Manage tasks, workspace, and communication within a team",
  promptGuidelines: [
    "This tool is exclusively available to team member agents (child agents), NOT the main agent.",
    "Use team_ops to interact with your team during collaborative work.",
    "Start with action='claim_task' to get a task from the queue.",
    "After completing work, use action='complete_task' with taskIndex and result.",
    "Share data via workspace_write(key, value) and retrieve with workspace_read(key).",
    "Communicate with teammates using send_message(channel, content).",
    "Check team status with get_team_status to see progress.",
    "Release tasks you cannot complete with release_task to free them for others.",
    "Note: Team members run autonomously in a loop - claim, work, complete, repeat.",
    "Main agent cannot directly control team members; coordination happens via workspace and messages."
  ],
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: [
          "claim_task",
          "release_task",
          "complete_task",
          "get_team_status",
          "workspace_read",
          "workspace_write",
          "send_message",
          "get_messages",
          "update_status",
        ],
        description: "Action to perform"
      },
      // Task params
      taskIndex: { type: "number", description: "Task index (for complete_task)" },
      result: { type: "string", description: "Task result (for complete_task)" },
      // Workspace params
      key: { type: "string", description: "Workspace key" },
      value: { type: "string", description: "Value to write (string)" },
      // Messaging params
      channel: { type: "string", description: "Channel (default: team.chat)" },
      content: { type: "string", description: "Message content" },
      // Status params
      status: { type: "string", description: "Agent status (idle, working, etc.)" },
    },
    required: ["action"]
  }
};

/** Every team_ops action, keyed by its declared action name. */
function teamOpsActions(team: AgentTeam): Record<string, (p: TeamOpsParams, sessionId: string) => Promise<{ content: { type: "text"; text: string }[]; details: unknown; isError: boolean }>> {
  return {
    claim_task: (_p, sessionId) => handleClaimTask(team, sessionId),
    release_task: (_p, sessionId) => handleReleaseTask(team, sessionId),
    complete_task: (p, sessionId) => handleCompleteTask(p, team, sessionId),
    get_team_status: (_p, _sessionId) => handleGetTeamStatus(team),
    workspace_read: (p, _sessionId) => handleWorkspaceRead(team, p.key ?? ''),
    workspace_write: (p, sessionId) => handleWorkspaceWrite(team, p.key ?? '', p.value ?? '', sessionId),
    send_message: (p, sessionId) => handleSendMessage(team, p.channel ?? '', p.content ?? '', sessionId),
    get_messages: (p, _sessionId) => handleGetMessages(team, p.channel, p.limit),
    update_status: (p, _sessionId) => handleUpdateStatus(p)
  };
}

/** The envelope for an action that threw: message for the user, stack for the log. */
function teamOpsFailure(error: unknown): { content: { type: "text"; text: string }[]; details: unknown; isError: boolean } {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack : undefined;
  return teamOpsResult(`❌ Error: ${message}`, true, { error: message, stack });
}

/**
 * The tool's execute: parse the params, resolve the calling session, dispatch
 * to the action, and trap anything the action threw into a readable result.
 */
async function executeTeamOps(
  team: AgentTeam,
  params: unknown,
  ctx: ExtensionContext,
): Promise<{ content: { type: "text"; text: string }[]; details: unknown; isError: boolean }> {
  const parseResult = parseTeamOpsParams(params);
  if (parseResult.error) return parseResult.error;
  const parsed = parseResult.parsed;
  if (!parsed) return teamOpsResult("Invalid params", true, { error: "invalid_params" });
  const teamCtx = ensureTeamContext(ctx);
  if ('error' in teamCtx) return teamCtx.error;
  const handler = teamOpsActions(team)[parsed.action];
  if (!handler) return teamOpsResult(`Unknown action: ${parsed.action}`, true, { error: "Invalid action" });
  try {
    return await handler(parsed, teamCtx.sessionId);
  } catch (error: unknown) {
    return teamOpsFailure(error);
  }
}

export function createTeamOpsTool(team: AgentTeam): ToolDefinition {
  return {
    ...teamOpsToolBase,
    execute: async (_toolCallId, params, _signal, _onUpdate, ctx) =>
      await executeTeamOps(team, params, ctx),
  };
}
