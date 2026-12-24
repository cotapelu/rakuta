import type { MultiSessionManager } from '../manager.js';
import type { SessionMetadata } from '../registry-types.js';

/** The human-readable info block. */
function formatSessionInfo(meta: SessionMetadata, childCount: number): string {
  return (
    `📄 Session Info:\n` +
    `ID: ${meta.id}\n` +
    `Name: ${meta.name ?? '(unnamed)'}\n` +
    `State: ${meta.state}\n` +
    `Active: ${meta.isActive}\n` +
    `Tags: ${meta.tags.length > 0 ? meta.tags.join(', ') : '(none)'}\n` +
    `File: ${meta.filePath}\n` +
    `Parent: ${meta.parentId ?? '(none)'}\n` +
    `Created: ${meta.createdAt.toLocaleString()}\n` +
    `Children: ${childCount}`
  );
}

/** The structured payload for programmatic callers. */
function sessionInfoDetails(meta: SessionMetadata, childCount: number) {
  return {
    operation: 'info',
    session: {
      id: meta.id,
      name: meta.name ?? '',
      state: meta.state,
      isActive: meta.isActive,
      tags: meta.tags,
      filePath: meta.filePath,
      parentId: meta.parentId,
      createdAt: meta.createdAt.toISOString(),
      childCount,
    },
  };
}

export function operationInfo(mgr: MultiSessionManager, params: { sessionId?: string }): { content: { type: string; text: string }[]; details: { operation: string; session: { id: string; name: string; state: string; isActive: boolean; tags: string[]; filePath: string; parentId: string | null; createdAt: string; childCount: number } } } {
  const sessionId = params.sessionId ?? mgr.getActive()?.id;
  if (sessionId === undefined || sessionId === '') {
    throw new Error('No active session and no sessionId provided');
  }

  const meta = mgr.get(sessionId);
  if (meta === null || meta === undefined) {
    throw new Error(`Session not found: ${sessionId}`);
  }

  const childCount = mgr.getRegistry().getChildren(meta.id).length;

  return {
    content: [{ type: 'text', text: formatSessionInfo(meta, childCount) }],
    details: sessionInfoDetails(meta, childCount),
  };
}
