/**
 * session-tool registry write operations (register, update, setActive, unregister).
 *
 * Extracted from registry.ts to satisfy quality gate (max-lines: 300).
 */

import type { SessionMetadata } from './registry-types.ts';
import { SessionState } from './registry-types.ts';
import { recordHistory } from './registry-history.ts';

const RANDOM_ID_RANGE = 10000;

export function registerSession(
  sessions: Map<string, SessionMetadata>,
  parentMap: Map<string, string | null>,
  sessionFile: string,
  options: { name?: string; tags?: string[]; parentId?: string | null },
  activeSessionId: string | null,
): { metadata: SessionMetadata; newActiveSessionId: string } {
  const sessionId = generateSessionId(sessionFile);
  validateSessionNotExists(sessions, sessionId);

  const metadata = buildSessionMetadata(sessionId, sessionFile, options);
  sessions.set(sessionId, metadata);
  parentMap.set(sessionId, options.parentId ?? null);

  deactivatePreviousActive(sessions, activeSessionId);
  recordHistory(sessions, 'create', sessionId, { name: options.name, tags: options.tags });

  return { metadata, newActiveSessionId: sessionId };
}

function validateSessionNotExists(sessions: Map<string, SessionMetadata>, sessionId: string): void {
  if (sessions.has(sessionId)) {
    throw new Error(`Session already registered: ${sessionId}`);
  }
}

function buildSessionMetadata(
  sessionId: string,
  sessionFile: string,
  options: { name?: string; tags?: string[]; parentId?: string | null },
): SessionMetadata {
  return {
    id: sessionId,
    filePath: sessionFile ?? undefined,
    parentId: options.parentId ?? null,
    createdAt: new Date(),
    name: options.name,
    tags: options.tags ?? [],
    state: SessionState.ACTIVE,
    isActive: true,
  };
}

function deactivatePreviousActive(
  sessions: Map<string, SessionMetadata>,
  activeSessionId: string | null,
): string | null {
  if (activeSessionId === null) return null;
  const previous = sessions.get(activeSessionId);
  if (previous) {
    previous.isActive = false;
    previous.state = SessionState.INACTIVE;
  }
  return activeSessionId;
}

export function updateSession(
  sessions: Map<string, SessionMetadata>,
  sessionId: string,
  updates: Partial<Pick<SessionMetadata, 'name' | 'tags'>>,
): SessionMetadata | null {
  const meta = sessions.get(sessionId);
  if (!meta) return null;

  if (updates.name !== undefined) meta.name = updates.name;
  if (updates.tags !== undefined) meta.tags = updates.tags;

  recordHistory(sessions, 'update', sessionId, updates);
  return meta;
}

export function setActiveSession(
  sessions: Map<string, SessionMetadata>,
  activeSessionId: string | null,
  sessionId: string,
): { success: boolean; newActiveSessionId: string | null } {
  const meta = sessions.get(sessionId);
  if (!meta || meta.state === SessionState.DISPOSED) {
    return { success: false, newActiveSessionId: activeSessionId };
  }

  deactivateCurrentSession(sessions, activeSessionId);

  meta.isActive = true;
  meta.state = SessionState.ACTIVE;
  recordHistory(sessions, 'switch', sessionId, { from: activeSessionId });

  return { success: true, newActiveSessionId: sessionId };
}

function deactivateCurrentSession(
  sessions: Map<string, SessionMetadata>,
  activeSessionId: string | null,
): void {
  if (activeSessionId) {
    const current = sessions.get(activeSessionId);
    if (current) {
      current.isActive = false;
      if (current.state === SessionState.ACTIVE) {
        current.state = SessionState.INACTIVE;
      }
    }
  }
}

export function unregisterSession(
  sessions: Map<string, SessionMetadata>,
  activeSessionId: string | null,
  sessionId: string,
  reason?: string,
): { success: boolean; newActiveSessionId: string | null } {
  const meta = sessions.get(sessionId);
  if (!meta) return { success: false, newActiveSessionId: activeSessionId };

  reparentChildren(sessions, sessionId, meta.parentId);
  markSessionDisposed(meta);

  const newActive = activeSessionId === sessionId ? null : activeSessionId;
  recordHistory(sessions, 'dispose', sessionId, { reason });
  return { success: true, newActiveSessionId: newActive };
}

function reparentChildren(
  sessions: Map<string, SessionMetadata>,
  sessionId: string,
  newParentId: string | null,
): void {
  for (const [, m] of sessions) {
    if (m.parentId === sessionId && m.state !== SessionState.DISPOSED) {
      m.parentId = newParentId;
    }
  }
}

function markSessionDisposed(meta: SessionMetadata): void {
  meta.state = SessionState.DISPOSED;
  meta.isActive = false;
}

function generateSessionId(sessionFile: string): string {
  if (sessionFile) {
    const parts = sessionFile.split('/').filter(Boolean);
    const filename = parts[parts.length - 1] || '';
    const base = filename
      .replace(/\.jsonl$/, '')
      .replace(/[^a-zA-Z0-9]/g, '_')
      .toLowerCase();
    if (base) {
      return `session_${base}`;
    }
  }
  return `session_${Date.now()}_${Math.floor(Math.random() * RANDOM_ID_RANGE)}`;
}
