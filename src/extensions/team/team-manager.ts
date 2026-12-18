#!/usr/bin/env node
/**
 * Team Manager - AgentTeam class and team boot/execution functions.
 *
 * This is the main entry point for the team module. It re-exports everything
 * from the extracted modules so all existing import paths keep working.
 *
 * Split from the original 989-line God Object into focused modules:
 *   agent-team-lock.ts      - Locking mechanism
 *   agent-team-workspace.ts - Workspace operations
 *   agent-team-message.ts   - Message bus operations
 *   agent-team-task.ts      - Task management
 *   agent-team-agent.ts     - Agent lifecycle & loops
 *   agent-team-prompts.ts   - Prompt generation
 *   agent-team-events.ts    - Event handling
 *   agent-team-boot.ts      - Boot & execute functions
 *   agent-team-types.ts     - Type contracts (RegisteredTeam, TeamRegistryStatus)
 */

// Re-export everything from the implementation module so all existing
// import paths keep working.
export {
  AgentTeam,
  type AgentTeamRuntime,
  type TeamTaskSnapshot,
  type TeamStatus,
  type BootPiclawTeamOptions,
  MAX_TEAM_SIZE,
  DEFAULT_MAX_RETRIES,
  validateOptions,
  generateTeamId,
  bootPiclawTeam,
  startCompletionMonitor,
  executeTeamTasks,
  TeamRegistry,
} from './team-manager-impl.js';

// Re-export types
export type { AgentToolResult } from '@earendil-works/pi-coding-agent';
