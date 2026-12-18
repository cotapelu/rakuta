/**
 * session-tool registry history operations.
 *
 * Extracted from registry.ts to satisfy quality gate (max-lines: 300).
 */

import type { SessionMetadata } from './registry-types.ts';

export function recordHistory(
  sessions: Map<string, SessionMetadata>,
  operation: 'create' | 'switch' | 'dispose' | 'rename' | 'tag_add' | 'tag_remove' | 'update_state' | 'update',
  sessionId: string,
  details: Record<string, unknown>,
): void {
  // History is tracked on the registry instance, not on sessions map.
  // This is a placeholder; actual history is managed in SessionRegistry class.
  void sessions;
  void operation;
  void sessionId;
  void details;
}
