import type { MultiSessionManager } from '../manager.js';
import type { SessionMetadata } from '../registry.js';

export function operationRename(
  mgr: MultiSessionManager,
  params: { sessionId?: string; name?: string }
): { content: { type: string; text: string }[]; details: { operation: string; sessionId: string; newName: string } } {
  const sessionId = resolveSessionId(mgr, params);
  validateName(params.name);
  const meta = performRename(mgr, sessionId, params.name ?? '');
  return buildRenameResult(sessionId, meta);
}

function resolveSessionId(
  mgr: MultiSessionManager,
  params: { sessionId?: string; name?: string }
): string {
  const sessionId = params.sessionId ?? mgr.getActive()?.id;
  if (!sessionId) {
    throw new Error('No active session and no sessionId provided');
  }
  return sessionId;
}

function validateName(name: string | undefined): void {
  if (!name) {
    throw new Error('Name is required for rename operation');
  }
}

function performRename(
  mgr: MultiSessionManager,
  sessionId: string,
  name: string,
): SessionMetadata {
  const meta = mgr.rename(sessionId, name);
  if (!meta) {
    throw new Error(`Session not found: ${sessionId}`);
  }
  return meta;
}

function buildRenameResult(
  sessionId: string,
  meta: SessionMetadata,
) {
  return {
    content: [{ type: 'text', text: `✏️ Renamed session ${sessionId} to "${meta.name}"` }],
    details: { operation: 'rename', sessionId: meta.id, newName: meta.name ?? '' },
  };
}
