/**
 * The agent-event shapes the team renders and handles. Extracted from
 * team-manager.ts (Cycle 32) so the renderers and the event loop share one
 * description of the event vocabulary instead of an inline structural type.
 */

/** One event of an agent session, as the team's loop sees it. */
export type TeamEvent = {
  type: string;
  stopReason?: unknown;
  message?: unknown;
  toolName?: unknown;
};