import type { MultiSessionManager } from '../manager.js';
import type { SessionMetadata } from '../registry.js';
import { formatSession } from '../utils.js';

export async function operationSwitch(mgr: MultiSessionManager, params: { sessionId?: string }): Promise<{ content: { type: string; text: string }[]; details: { operation: string; sessionId: string; name: string; filePath: string; activeSession: string | undefined } }> {
  const targetId = resolveTargetId(mgr, params);
  await mgr.switchTo(targetId);
  const target = mgr.get(targetId)
  if (target === undefined || target === null) throw new Error('Session not found')
  return buildSwitchResult(target, mgr);
}

function resolveTargetId(mgr: MultiSessionManager, params: { sessionId?: string }): string {
  const targetId =
    params.sessionId === 'parent'
      ? mgr.getRoot()?.id
      : params.sessionId === 'last'
        ? mgr.getChildren()[0]?.id
        : params.sessionId;

  if (!targetId) {
    throw new Error('Target session not specified or not found');
  }
  return targetId;
}

function buildSwitchResult(
  target: SessionMetadata,
  mgr: MultiSessionManager,
): { content: { type: string; text: string }[]; details: { operation: string; sessionId: string; name: string; filePath: string; activeSession: string | undefined } } {
  return {
    content: [{ type: 'text', text: `🔄 Switched to session: ${formatSession(target)}` }],
    details: {
      operation: 'switch',
      sessionId: target.id,
      name: target.name ?? '',
      filePath: target.filePath,
      activeSession: mgr.getActive()?.id ?? '',
    },
  };
}
