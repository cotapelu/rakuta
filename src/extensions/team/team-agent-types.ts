#!/usr/bin/env node
/**
 * Team Agent Types - shared type contracts across team modules.
 * Import-free on purpose: no implementation imports, only types.
 * Extracted from team-manager-impl-core.ts (Cycle: God Object burn-down).
 */

import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
export type { AgentToolResult };
import type { TaskManager } from "./task-manager.js";
import type { AgentMonitor } from "./agent-monitor.js";
import type { SharedWorkspace } from "./workspace.js";
import type { AgentWorkspace } from "./agent-workspace.js";
import type { AgentMessageBus } from "./agent-message-bus.js";

export type AgentTeamRuntime = unknown;
export type TeamTaskSnapshot = unknown;

export interface TeamTaskState {
  status: "pending" | "in_progress" | "completed" | "failed";
  assignee: string | null;
  result: string;
  retryCount: number;
  retryAvailableAt?: number;
}

export interface TeamStatus {
  isComplete: boolean;
  totalTasks: number;
  completedTasks: number;
  failedTasks: number;
  pendingTasks: number;
  teamId: string;
  tasks: Array<{
    index: number;
    assignee: string | null;
    status: string;
    result: string;
    retryCount: number;
    retryAvailableAt?: number;
  }>;
}

export interface TeamUpdate {
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown>;
  isError: false;
}

/** Parameter type for notifyUpdate / onUpdate callbacks. */
export type TeamUpdateParam = string | {
  content: Array<{ type: string; text: string }>;
  details?: unknown;
  isError?: boolean;
};

export interface BootPiclawTeamOptions {
  teamSize?: number;
  teamRoles?: string[];
  agentCwd?: string;
  parentRuntime?: AgentTeamRuntime;
  [key: string]: unknown;
}

/** Public surface of AgentTeam that other modules may call. */
export interface AgentTeam {
  // identifiers
  roles: string[];
  size: number;
  id: string;
  monitorInterval: ReturnType<typeof setInterval> | null;
  disposed: boolean;
  tasks: TeamTaskSnapshot[];
  parentRuntime?: AgentTeamRuntime;
  onUpdate: ((update: TeamUpdateParam) => void) | undefined;

  // state maps (public for cross-module access)
  pendingIndices: number[];
  taskStatusMap: Map<number, TeamTaskState>;
  taskOwns: Map<number, string[]>;
  roleByAgentId: Map<string, string>;
  childControllers: Map<string, AbortController>;
  runtimes: unknown[];
  lockQueue: Array<{ resolve: () => void; reject: (e: unknown) => void }>;
  lockHeld: boolean;
  childPromises: Promise<unknown>[];

  // agentStatuses getter
  agentStatuses: Map<string, { currentTaskIndex: number | null; status: string }>;

  // sub-modules (properly typed)
  taskManager: TaskManager;
  agentMonitor: AgentMonitor;
  workspace: SharedWorkspace;
  agentWorkspace: AgentWorkspace;
  messageBus: AgentMessageBus;

  // lifecycle
  setTeamId(id: string): void;
  dispose(): Promise<void>;
  registerRuntime(runtime: AgentTeamRuntime, role: string): void;
  setupChildRuntimes(
    parentRuntime: unknown,
    agentCwd: string | ((role: string) => string) | undefined
  ): Promise<void>;
  withLock<T>(fn: () => T | Promise<T>): Promise<T>;
  reclaimZombieAgents(): void;

  // task claim / status
  claimNextTask(role: string): number | null;
  claimTask(role: string): number | null;
  getMyCurrentTask(role: string): number | null;
  releaseTask(role: string, taskIndex: number): boolean;
  completeTask(role: string, taskIndex: number, result: string): void;
  reportResult(taskIndex: number, result: string): void;

  // task state access
  getTaskStatus(i: number): TeamTaskState | undefined;
  getAllTaskStatuses(): Array<[number, unknown]>;

  // team status
  getTeamStatus(): Promise<TeamStatus>;

  // lifecycle events
  startAgentLoops(
    roles: string[],
    getRuntime: (role: string) => AgentTeamRuntime
  ): void;
  initialize(tasks: string[], taskOwns?: Map<number, string[]>): void;

  // workspace
  workspaceRead(key: string): unknown;
  workspaceWrite(key: string, value: unknown, owner: string): void;
  workspaceGetEntry(key: string): { value: unknown; owner: string; timestamp: number } | undefined;
  workspaceListByPrefix(prefix: string): string[];
  workspaceList(): string[];
  workspaceDelete(key: string): boolean;
  workspaceClear(): void;
  workspaceToObject(): Record<string, unknown>;
  getWorkspace(): { [key: string]: unknown };

  // messages
  publishMessage(channel: string, from: string, content: string): void;
  getMessages(channel: string, limit?: number): unknown[];
  getResults(): string[];
  updateHeartbeat(role: string): void;

  // misc
  createUpdate(
    message: string,
    details?: Record<string, unknown>
  ): TeamUpdate;
  setOnUpdate(fn: ((update: TeamUpdateParam) => void) | undefined): void;
  notifyUpdate(
    contentOrUpdate: string | { content: Array<{ type: string; text: string }>; details?: unknown; isError?: boolean },
    details?: unknown,
    isError?: boolean
  ): void;
  getContext(): { getTeamSummary: () => { totalTasks: number; completedTasks: number; activeAgents: number } };
  updateStatus(agentId: string, status: string): Promise<void>;
  handleAgentEvent(_agentId: string, event: unknown): Promise<void>;
  getBootstrapPrompt(role: string): Promise<string>;
  getContinuationPrompt(turn: number): Promise<string>;
  shouldTerminate(
    _agentId: string,
    _status: unknown,
    _turnCount: number,
    _maxTurns: number
  ): boolean;
  waitForCompletion(): Promise<boolean>;
  executeLoopIterationHelper(
    role: string,
    runtime: AgentTeamRuntime,
    turnCount: number,
    maxTurns: number
  ): Promise<boolean>;

  // events
  getEventText(role: string, event: unknown): string | null;

  // cwd
  computeAgentCwd(
    resolver: string | ((role: string) => string) | undefined,
    role: string,
    parentCwd: string
  ): string;
  computeAgentPaths(
    agentCwd: string | ((role: string) => string) | undefined,
    role: string,
    runtime: unknown
  ): { agentSessionDir: string; agentCwd: string };
}
