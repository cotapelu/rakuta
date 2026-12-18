import type { MultiSessionManager } from '../manager.js';
import { formatSession } from '../utils.js';

export async function operationCreate(
  mgr: MultiSessionManager,
  params: { name?: string; tags?: string[] }
) {
  const meta = await createChildSession(mgr, params);
  return buildCreateResult(meta);
}

async function createChildSession(
  mgr: MultiSessionManager,
  params: { name?: string; tags?: string[] }
) {
  return await mgr.createChild({
    name: params.name,
    tags: params.tags,
  });
}

function buildCreateResult(meta: import('../registry.js').SessionMetadata) {
  return {
    content: [{ type: 'text', text: `✅ Created new child session: ${formatSession(meta)}` }],
    details: {
      operation: 'create',
      sessionId: meta.id,
      name: meta.name,
      tags: meta.tags,
      filePath: meta.filePath,
      parentId: meta.parentId,
      state: meta.state,
    },
  };
}
