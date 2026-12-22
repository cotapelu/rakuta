import type { MultiSessionManager } from '../manager.js';
import type { SessionMetadata } from '../registry.js';
import type { SessionState } from '../registry-types.js';
import { formatSession } from '../utils.js';

export async function operationCreate(
  mgr: MultiSessionManager,
  params: { name?: string; tags?: string[] }
): Promise<{
  content: { type: string; text: string }[];
  details: {
    operation: string;
    sessionId: string;
    name: string | undefined;
    tags: string[];
    filePath: string;
    parentId: string | null;
    state: SessionState;
  };
 }> {
  const meta = await createChildSession(mgr, params);
  return buildCreateResult(meta);
}

async function createChildSession(
  mgr: MultiSessionManager,
  params: { name?: string; tags?: string[] }
): Promise<SessionMetadata> {
  const opts: { name?: string; tags?: string[] } = {};
  if (params.name !== undefined) opts.name = params.name;
  if (params.tags !== undefined) opts.tags = params.tags;
  return await mgr.createChild(opts);
}

function buildCreateResult(meta: SessionMetadata) {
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
