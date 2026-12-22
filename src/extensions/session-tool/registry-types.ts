/**
 * session-tool registry types and interfaces.
 *
 * Extracted from registry.ts to satisfy quality gate (max-lines: 300).
 */

export interface SessionMetadata {
  /** Unique identifier (derived from session file or generated) */
  id: string;
  /** Full path to the session JSONL file */
  filePath: string;
  /** Parent session ID (null for root/original) */
  parentId: string | null;
  /** When this session was created */
  createdAt: Date;
  /** User-provided name (may be undefined) */
  name: string | undefined;
  /** Tags for categorization */
  tags: string[];
  /** Current state: 'active', 'inactive', 'disposed' */
  state: SessionState;
  /** Whether this session is the current active session in the runtime */
  isActive: boolean;
}

/**
 * Session state values and type
 */
export const SessionState = {
  /** Session is currently active in runtime */
  ACTIVE: 'active',
  /** Session exists but is not currently active */
  INACTIVE: 'inactive',
  /** Session has been disposed and should be removed */
  DISPOSED: 'disposed',
} as const;

export type SessionState = typeof SessionState[keyof typeof SessionState];

/**
 * Operations that can be performed on sessions
 */
export type SessionOperation =
  | 'create'
  | 'switch'
  | 'dispose'
  | 'rename'
  | 'tag_add'
  | 'tag_remove'
  | 'update_state'
  | 'update';

/**
 * Session history entry for audit trail
 */
export interface SessionHistoryEntry {
  timestamp: Date;
  operation: SessionOperation;
  sessionId: string;
  details: Record<string, unknown>;
  actor: 'user' | 'system' | 'tool';
}

/**
 * SessionRegistry options
 */
export interface SessionRegistryOptions {
  /** Maximum number of history entries to retain (default: 1000, 0 = unlimited) */
  maxHistoryEntries?: number;
}

/**
 * Tree node for session hierarchy
 */
export interface SessionTreeNode {
  session: SessionMetadata;
  children: SessionTreeNode[];
}
