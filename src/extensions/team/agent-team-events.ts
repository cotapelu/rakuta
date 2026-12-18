/**
 * Team event types.
 *
 * Extracted from team-manager.ts to break circular dependency between
 * team-manager.ts and team-registry.ts (Cycle 35).
 */

export interface TeamEvent {
  type: string;
  stopReason?: unknown;
  message?: unknown;
  toolName?: unknown;
  isStart?: boolean;
}
