/**
 * The agent team's event rendering: one line per lifecycle event, for the
 * streaming UI. Extracted from team-manager.ts (Cycle 32, P0 God Object
 * burn-down) — every function here is pure (no team state), so the rendering
 * contract is testable without an AgentTeam.
 */

import type { TeamEvent } from './agent-team-events.js';

export function renderAgentStart(role: string): string {
  return `[${role}] Agent started`;
}

export function renderAgentEnd(role: string, stopReason?: unknown): string {
  return `[${role}] Agent finished: ${String(stopReason)}`;
}

const MESSAGE_PREVIEW_LENGTH = 200;

export function renderMessageStart(role: string, message?: unknown): string | null {
  if (message === undefined || message === null || typeof message !== 'object') return null;
  const msg = message as { role?: string; content?: unknown };
  if (msg.role !== 'user' && msg.role !== 'assistant') return null;
  const content = extractText(msg);
  if (content === '') return null;
  const prefix = msg.role === 'user' ? 'User' : 'Assistant';
  return `[${role}] ${prefix}: ${content.substring(0, MESSAGE_PREVIEW_LENGTH)}`;
}

export function renderToolExecution(role: string, toolName: unknown, isStart: boolean): string | null {
  if (typeof toolName !== 'string') return null;
  return isStart
    ? `[${role}] Tool: ${toolName}`
    : `[${role}] Tool ${toolName} done`;
}

/**
 * Extract plain text from a message object (handles array content).
 *
 * No object guard here on purpose: callers that need one check before this
 * runs, so the guard was unreachable (Cycle 176).
 */
export function extractText(message: unknown): string {
  const msg = message as { content?: unknown };
  if (typeof msg.content === 'string') return msg.content;
  const parts = (msg.content ?? []) as Array<{ type: string; text?: string }>;
  const texts = parts.filter(c => c.type === 'text').map(c => c.text).filter(Boolean);
  return texts.join('');
}

/** The line one agent event renders to, or null when it renders to nothing. */
export function getEventText(role: string, e: TeamEvent): string | null {
  switch (e.type) {
    case 'agent_start':
      return renderAgentStart(role);
    case 'agent_end':
      return renderAgentEnd(role, e.stopReason);
    case 'message_start':
      return renderMessageStart(role, e.message);
    case 'tool_execution_start':
      return renderToolExecution(role, e.toolName, true);
    case 'tool_execution_end':
      return renderToolExecution(role, e.toolName, false);
    case 'message_update':
      return null;
    default:
      return null;
  }
}