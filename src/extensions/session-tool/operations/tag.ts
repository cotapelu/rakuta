import type { MultiSessionManager } from '../manager.js';

type TagParams = { sessionId?: string; tags?: string[]; tagAction?: 'add' | 'remove' };

/** The session to tag and the validated action to apply. */
function resolveTagTarget(
  mgr: MultiSessionManager,
  params: TagParams,
): { sessionId: string; tags: string[]; tagAction: 'add' | 'remove' } {
  const sessionId = params.sessionId ?? mgr.getActive()?.id;
  if (!sessionId) {
    throw new Error('No active session and no sessionId provided');
  }
  if (!params.tags || params.tags.length === 0) {
    throw new Error('Tags are required for tag operation');
  }
  if (!params.tagAction) {
    throw new Error('tagAction (add or remove) is required');
  }
  return { sessionId, tags: params.tags, tagAction: params.tagAction };
}

export function operationTag(mgr: MultiSessionManager, params: TagParams): { content: { type: string; text: string }[]; details: { operation: string; action: 'add' | 'remove'; sessionId: string; tags: string[] } } {
  const { sessionId, tags, tagAction } = resolveTagTarget(mgr, params);

  const meta = tagAction === 'add' ? mgr.addTags(sessionId, ...tags) : mgr.removeTags(sessionId, ...tags);

  if (!meta) {
    throw new Error(`Session not found: ${sessionId}`);
  }

  return {
    content: [
      {
        type: 'text',
        text: `🏷️ ${tagAction === 'add' ? 'Added' : 'Removed'} tags ${tags.join(', ')} to session ${sessionId}. Current tags: ${meta.tags.join(', ') || '(none)'}`,
      },
    ],
    details: { operation: 'tag', action: tagAction, sessionId: meta.id, tags: meta.tags },
  };
}
