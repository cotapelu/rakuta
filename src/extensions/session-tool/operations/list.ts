import type { SessionMetadata } from '../registry.js';
import type { MultiSessionManager } from '../manager.js';

const MAX_TAGS_DISPLAY = 3;

/** Keep only the sessions whose liveness matches the filter. */
function filterByState(sessions: SessionMetadata[], filterState?: 'active' | 'inactive' | 'all'): SessionMetadata[] {
  if (filterState !== 'active' && filterState !== 'inactive') return sessions;
  return sessions.filter((s) => s.isActive === (filterState === 'active'));
}

/** Newest first by default; the explicit keys sort by name or id. */
function sortSessions(sessions: SessionMetadata[], sortBy?: 'created' | 'name' | 'id'): SessionMetadata[] {
  if (sortBy === 'name') {
    sessions.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  } else if (sortBy === 'id') {
    sessions.sort((a, b) => a.id.localeCompare(b.id));
  } else {
    sessions.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }
  return sessions;
}

export function operationList(
  mgr: MultiSessionManager,
  params: {
    filterState?: 'active' | 'inactive' | 'all';
    sortBy?: 'created' | 'name' | 'id';
    limit?: number;
  }
): { sessions: SessionMetadata[] } {
  const includeDisposed = params.filterState === 'all';
  let sessions = filterByState(mgr.list({ includeDisposed }), params.filterState);

  sessions = sortSessions(sessions, params.sortBy);

  // Limit
  if (params.limit && params.limit > 0) {
    sessions = sessions.slice(0, params.limit);
  }

  return { sessions };
}

export function formatListOutput(sessions: SessionMetadata[], mgr: MultiSessionManager): string {
  const activeId = mgr.getActive()?.id;
  const lines = sessions.map((s) => {
    const active = s.id === activeId ? '🟢' : '⚪';
    const name = s.name ? `"${s.name}"` : '(unnamed)';
    const tags = s.tags.length > 0 ? `[${s.tags.slice(0, MAX_TAGS_DISPLAY).join(', ')}]` : '';
    const file = s.filePath.split('/').pop();
    return `${active} ${s.id} ${name} ${tags} (${file})`;
  });

  return (
    `📋 Sessions (${sessions.length} total, ${mgr.getActive()?.id ? '1 active' : '0 active'}):\n` +
    lines.join('\n')
  );
}
