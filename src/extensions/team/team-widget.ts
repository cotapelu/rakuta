#!/usr/bin/env node
/**
 * Team Status Widget
 *
 * Shows live team overview in the UI widget area.
 * Displays: active teams, task progress, agent statuses.
 * Supports toggle via /team command.
 */

import type { ExtensionAPI, ExtensionContext, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { logger } from "../utils/logger.js";
// TeamRegistry's value import stays on team-manager.js: that path is what the
// widget's tests mock, and the value edge does not participate in the cycle (the
// cycle ran through the registry's type import, now moved to team-types.ts).
import { TeamRegistry } from "./team-manager.js";
import type { RegisteredTeam } from "./team-types.js";

// Unique symbol for per-session state attachment
const TEAM_WIDGET_STATE = Symbol('teamWidgetState');

const TEAM_ID_SLICE_LENGTH = 6;
const WIDGET_REFRESH_INTERVAL_MS = 2000;

interface TeamWidgetSessionState {
  enabled: boolean;
  ctx: ExtensionContext | null;
  intervalId: NodeJS.Timeout | null;
}

// Using ExtensionContext directly; state stored via symbol

interface AgentStatus {
  id: string;
  currentTaskIndex: number | null;
  status: string;
}

interface TeamStatus {
  agents: AgentStatus[];
  tasks: Array<{ index: number; assignee: string | null; status: 'pending' | 'in_progress' | 'completed' | 'failed'; result: string; retryCount: number; retryAvailableAt?: number }>;
  completedTasks: number;
  failedTasks: number;
  pendingTasks: number;
  totalTasks: number;
  isComplete: boolean;
}

function getState(ctx: ExtensionContext): TeamWidgetSessionState | undefined {
  return (ctx as unknown as Record<symbol, TeamWidgetSessionState>)[TEAM_WIDGET_STATE];
}

export function ensureState(ctx: ExtensionContext): TeamWidgetSessionState {
  let state = getState(ctx);
  if (!state) {
    state = { enabled: true, ctx: ctx, intervalId: null };
    (ctx as unknown as Record<symbol, TeamWidgetSessionState>)[TEAM_WIDGET_STATE] = state;
  }
  return state;
}

/** The widget's own title line. */
export function buildHeaderLines(theme: ExtensionUIContext["theme"]): string[] {
  return [theme.fg("accent", "👥 Team").bold(), ""];
}

/**
 * The block for one team: its short id, task progress and agent census.
 *
 * Four lines rather than one: a single dense line forces the reader to parse
 * two ratios out of one string, and the widget is read at a glance.
 */
export function buildTeamLines(ui: ExtensionUIContext, teamId: string, status: TeamStatus): string[] {
  const shortId = teamId.slice(-TEAM_ID_SLICE_LENGTH);
  const lines: string[] = [];
  lines.push(ui.theme.fg("accent", `Team ${shortId}`));
  lines.push(`  Tasks: ${status.completedTasks}/${status.totalTasks} (pending: ${status.pendingTasks}, failed: ${status.failedTasks})`);
  const agentCount = status.agents.length;
  const idleAgents = status.agents.filter((a) => a.status === 'idle').length;
  const workingAgents = status.agents.filter((a) => a.status === 'working' || a.status === 'in_progress').length;
  lines.push(`  Agents: ${agentCount} (idle: ${idleAgents}, working: ${workingAgents})`);
  lines.push(""); // spacer
  return lines;
}

function processTeams(ui: ExtensionUIContext, teams: Map<string, RegisteredTeam>, lines: string[]): Promise<void> {
  return new Promise((resolve) => {
    let pending = teams.size;
    if (pending === 0) { resolve(); return; }
    for (const [teamId, team] of teams) {
      team.getTeamStatus().then(
        (status) => {
          lines.push(...buildTeamLines(ui, teamId, status));
          if (--pending === 0) resolve();
        },
        () => {
          lines.push(ui.theme.fg("error", `Team ${teamId.slice(-TEAM_ID_SLICE_LENGTH)}: error fetching status`));
          if (--pending === 0) resolve();
        }
      );
    }
  });
}

export function refreshWidget(ui: ExtensionUIContext): Promise<void> {
  return new Promise((resolve) => {
    try {
      const registry = TeamRegistry.getInstance();
      const teams = registry.getAll() as Map<string, RegisteredTeam>;
      const lines: string[] = [...buildHeaderLines(ui.theme)];
      if (teams.size === 0) {
        // No active teams — the header alone is not a widget, so the slot is
        // cleared rather than left showing a title with nothing under it.
        ui.setWidget("team", undefined);
        resolve();
        return;
      }
      processTeams(ui, teams, lines)
        .then(() => { ui.setWidget("team", lines); resolve(); })
        .catch((err) => { logger.warn(`team widget render failed: ${err instanceof Error ? err.message : String(err)}`); resolve(); });
    } catch { resolve(); }
  });
}

export function startWidget(ctx: ExtensionContext): void {
  const state = ensureState(ctx);
  // Prevent double start
  if (state.intervalId) return;
  state.ctx = ctx;
  const ui = ctx.ui;
  // Initial refresh
  refreshWidget(ui).catch(() => {});
  // Periodic refresh every 2 seconds
  state.intervalId = setInterval(() => {
    if (state.enabled && state.ctx) {
      refreshWidget(state.ctx.ui).catch(() => {});
    }
  }, WIDGET_REFRESH_INTERVAL_MS);
}

export function stopWidget(state: TeamWidgetSessionState): void {
  if (state.intervalId) {
    clearInterval(state.intervalId);
    state.intervalId = null;
  }
  if (state.ctx) {
    try {
      state.ctx.ui.setWidget("team", undefined);
    } catch {
      // ignore if UI gone
    }
    state.ctx = null; // break reference
  }
}

/**
 * Toggle team widget visibility.
 * @returns new enabled state (true = visible)
 */
export function toggleTeamWidget(ctx: ExtensionContext): boolean {
  const state = ensureState(ctx);
  state.enabled = !state.enabled;
  if (state.enabled) {
    startWidget(ctx);
  } else {
    stopWidget(state);
  }
  return state.enabled;
}

/**
 * Get current team widget enabled state for a given session context.
 */
export function getTeamWidgetEnabled(ctx: ExtensionContext): boolean {
  const state = getState(ctx);
  return state?.enabled ?? true;
}

export function registerTeamWidget(api: ExtensionAPI): void {
  api.on('session_start', async (_event, ctx: ExtensionContext) => {
    await Promise.resolve();
    const state: TeamWidgetSessionState = { enabled: true, ctx: ctx, intervalId: null };
    (ctx as unknown as Record<symbol, TeamWidgetSessionState>)[TEAM_WIDGET_STATE] = state;
    if (state.enabled) startWidget(ctx);
    api.on('session_shutdown', () => {
      stopWidget(state);
      delete (ctx as unknown as Record<symbol, TeamWidgetSessionState>)[TEAM_WIDGET_STATE];
    });
  });
}
