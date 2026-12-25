#!/usr/bin/env node
/**
 * Simple Team Tool
 *
 * Single tool: team_run
 * Just provide tasks, team size, roles -> team auto-completes
 */

import { bootPiclawTeam, executeTeamTasks, TeamRegistry } from "./team-manager.js";
import type { ToolDefinition, AgentToolUpdateCallback, AgentToolResult, ExtensionContext, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { TeamUpdateParam } from "./team-agent-types.js";

interface TeamToolParams {
  teamId?: string;
  tasks?: string[];
  teamSize?: number;
  teamRoles?: string[];
}
// TeamToolContext not needed explicitly; we'll use ExtensionContext and cast for runtime access.

const PARAM_PREVIEW_LENGTH = 20;


export function registerTeamTool(api: ExtensionAPI): void {
  api.registerTool(createTeamTool());
}

// Batch 12: Extract helpers to reduce team-tool function length
function parseTeamToolParams(params: unknown): { parsed?: TeamToolParams; error?: AgentToolResult } {
  if (typeof params === "string") {
    if (params.startsWith('call_')) {
      return { error: { content: [{ type: "text" as const, text: `❌ Error: team_run expects a JSON object with tasks and optional teamSize. Received a call reference string (${params.substring(0, PARAM_PREVIEW_LENGTH)}...). Call references must be resolved before passing to tools.` }], isError: true, details: { error: "Unresolved call reference" } } };
    }
    try {
      return { parsed: JSON.parse(params) as TeamToolParams };
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e);
      return { error: { content: [{ type: "text" as const, text: `❌ Error: Invalid JSON string: ${message}` }], isError: true, details: { error: "Invalid JSON" } } };
    }
  } else if (typeof params === "object" && params !== null) {
    return { parsed: params };
  }
  return { error: { content: [{ type: "text" as const, text: "Invalid parameters: expected object or JSON string" }], isError: true, details: { error: "Invalid parameters" } } };
}

function wrapTeamOnUpdate(
  onUpdate?: AgentToolUpdateCallback<unknown>
): ((update: TeamUpdateParam) => void) | undefined {
  if (!onUpdate) return undefined;
  const messageHistory: Array<{ type: "text"; text: string }> = [];
  return (update: TeamUpdateParam) => {
    if (typeof update === "string") {
      onUpdate({ content: [{ type: "text" as const, text: update }], details: {}, isError: false });
      return;
    }
    if (Array.isArray(update.content)) {
      for (const block of update.content) {
        if (block.type === "text") messageHistory.push({ type: "text" as const, text: block.text });
      }
      onUpdate({
        content: [...messageHistory],
        details: update.details,
        isError: update.isError ?? false,
      });
    }
  };
}

async function handleTeamQuery(teamId: string): Promise<AgentToolResult> {
  const registry = TeamRegistry.getInstance();
  const team = registry.get(teamId);
  if (!team) {
    return { content: [{ type: "text" as const, text: `Error: Team with ID ${teamId} not found` }], isError: true, details: { error: "Team not found" } };
  }
  registry.resetAutoDisposeTimer(teamId);
  const status = await team.getTeamStatus();
  return { content: [{ type: "text" as const, text: `📊 Team ${teamId} status: ${status.completedTasks}/${status.totalTasks} tasks completed, ${status.agents.length} agents` }], details: { teamId, status, running: status.completedTasks < status.totalTasks }, isError: false };
}

/** What a valid team creation needs: the tasks and the runtime to boot from. */
type TeamCreationInput = { tasks: string[]; parentRuntime: unknown };

/** The validation that must pass before a team can be booted. */
function validateTeamCreation(
  parsed: TeamToolParams,
  ctx: ExtensionContext,
): { error: AgentToolResult } | { input: TeamCreationInput } {
  const { tasks } = parsed;
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- tasks nullish guard intentional
  if (!tasks || !Array.isArray(tasks) || tasks.length === 0) {
    return { error: { content: [{ type: "text" as const, text: "Error: tasks must be a non-empty array of strings when creating a new team" }], isError: true, details: { error: "Invalid tasks parameter" } } };
  }
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ctx nullish guard intentional
  const parentRuntime = ctx?.runtime;
  if (!parentRuntime) {
    return { error: { content: [{ type: "text" as const, text: "No runtime context available. team_run must be called from an active agent session." }], isError: true, details: { error: "No runtime context" } } };
  }
  return { input: { tasks, parentRuntime } };
}

/** The fire-and-forget result handed back once the team is started. */
function teamStartedResult(team: { id: string; roles: string[] }, tasks: string[]): AgentToolResult {
  return {
    content: [{ type: "text" as const, text: `✅ Team started: ${team.id}\nAgents: ${team.roles.join(", ")}\nTasks: ${tasks.length}\n\nProgress updates will be shown automatically.\nTo check status, call team_run({teamId: "${team.id}")` }],
    details: { teamId: team.id, agentCount: team.roles.length, totalTasks: tasks.length, status: 'running' },
    isError: false
  };
}

/** Report a boot/execution failure to the caller and the UI. */
function teamFailureResult(error: unknown, onUpdate: ((update: TeamUpdateParam) => void) | undefined): AgentToolResult {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack : undefined;
  onUpdate?.({ content: [{ type: "text" as const, text: `❌ Team execution failed: ${message}` }], details: { error: message, stack }, isError: true });
  return { content: [{ type: "text" as const, text: `❌ Team execution failed: ${message}` }], details: { error: message, stack: stack ?? null }, isError: true };
}

async function executeTeamCreation(parsed: TeamToolParams, ctx: ExtensionContext, onUpdate: ((update: TeamUpdateParam) => void) | undefined): Promise<AgentToolResult> {
  const validation = validateTeamCreation(parsed, ctx);
  if ('error' in validation) return validation.error;
  const { tasks, parentRuntime } = validation.input;
  const { teamSize, teamRoles } = parsed;

  try {
    onUpdate?.({ content: [{ type: "text" as const, text: `🚀 Starting team with ${teamSize ?? 2} agents for ${tasks.length} tasks` }], details: { teamSize, teamRoles, taskCount: tasks.length }, isError: false });
    const bootOptions: { teamSize?: number; teamRoles?: string[] } = {};
    if (teamSize !== undefined) bootOptions.teamSize = teamSize;
    if (teamRoles !== undefined) bootOptions.teamRoles = teamRoles;
    // Promise.resolve normalizes the sync-typed API against promise-returning
    // mocks/implementations (tests use mockResolvedValue), matching the original await.
    const team = await Promise.resolve(bootPiclawTeam(parentRuntime, bootOptions));
    onUpdate?.({ content: [{ type: "text" as const, text: `✅ Team booted: ${team.roles.join(", ")}` }], details: { roles: team.roles, teamId: team.id }, isError: false });
    await executeTeamTasks(team, tasks, onUpdate, {});
    return teamStartedResult(team, tasks);
  } catch (error: unknown) {
    return teamFailureResult(error, onUpdate);
  }
}

/**
 * Execute team_run operation.
 *
 * @param toolCallId - Unique identifier for this tool call
 * @param params - Parameters for team operation (object) or JSON string
 * @param signal - AbortSignal (unused)
 * @param onUpdate - Optional callback for progress updates
 * @param ctx - Extension context
 * @returns Promise resolving to tool result
 */
async function executeTeamTool(_toolCallId: string, params: unknown, _signal: AbortSignal | undefined, _onUpdate: AgentToolUpdateCallback<unknown> | undefined, ctx: ExtensionContext): Promise<AgentToolResult> {
  const parseResult = parseTeamToolParams(params);
  if (parseResult.error) return parseResult.error;
  const parsed = parseResult.parsed;
  if (!parsed) return { content: [{ type: 'text', text: 'Invalid params' }], isError: true } as AgentToolResult;
  const wrappedOnUpdate = wrapTeamOnUpdate(_onUpdate);
  if (parsed.teamId) {
    return await handleTeamQuery(parsed.teamId);
  }
  return await executeTeamCreation(parsed, ctx, wrappedOnUpdate);
}

/** The tool's prompt guidelines (static text: kept out of the factory). */
const TEAM_TOOL_GUIDELINES = [
  "HIGH-LEVEL: Fire-and-forget team execution. Auto-managed.",
  "",
  "CREATE NEW TEAM:",
  "  team_run({ tasks: ['task 1', 'task 2', 'task 3'], teamSize?: 2, teamRoles?: ['planner','coder','reviewer'] })",
  "  → Returns teamId immediately. Team runs in background.",
  "  → Progress updates sent automatically via onUpdate.",
  "",
  "CHECK STATUS:",
  "  team_run({ teamId: '<returned-id>' })",
  "  → Returns: completed/total tasks, agent count, running status.",
  "",
  "PARAMETERS:",
  "  • tasks (required): string[] - task descriptions for agents",
  "  • teamSize (optional): number - agents count (default: 2, max: 4)",
  "  • teamRoles (optional): string[] - roles per agent (e.g., ['planner','coder','reviewer'])",
  "",
  "BEST FOR: Parallel independent tasks where you don't need fine-grained control",
  "   Example: ['write tests for auth', 'update docs', 'refactor utils']",
  "",
  "NOT FOR: Sequential dependent tasks, or when you need to guide each agent",
  "",
  "VS multi-agent TOOL:",
  "  • team_run: High-level, fire-and-forget, auto-managed, returns teamId",
  "  • multi-agent: Low-level, YOU control spawn/send/await/terminate each child",
  "  • Use multi-agent when you need to pass context, send messages, await results",
  "",
  "WORKFLOW: Create → do other work → check status via teamId"
];

/** The tool's JSON schema (static shape: kept out of the factory). */
const TEAM_TOOL_PARAMETERS = {
  type: "object",
  properties: {
    teamId: {
      type: "string",
      description: "ID of an existing team to query (optional)"
    },
    tasks: {
      type: "array",
      items: { type: "string" },
      description: "List of tasks to be completed by the team (required for new team)"
    },
    teamSize: {
      type: "number",
      description: "Number of agents in the team (default: 2, max: 4)"
    },
    teamRoles: {
      type: "array",
      items: { type: "string" },
      description: "Optional roles for each agent (e.g., ['planner', 'coder', 'reviewer'])"
    }
  },
  required: []
};

export function createTeamTool(): ToolDefinition {
  return {
    name: "team_run",
    label: "Team Run",
    description: "High-level fire-and-forget team orchestration. Create team with tasks array -> returns teamId immediately -> team runs in background -> progress via onUpdate -> check status with teamId. Self-managed, non-blocking. Uses bootPiclawTeam + executeTeamTasks internally.",
    promptSnippet: "team_run({ tasks: ['task 1', 'task 2'], teamSize?: 2, teamRoles?: ['planner','coder'] })\nteam_run({ teamId: 'team-abc' })  // check status",
    promptGuidelines: TEAM_TOOL_GUIDELINES,
    parameters: TEAM_TOOL_PARAMETERS,
    execute: executeTeamTool
  };
}
