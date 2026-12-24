/**
 * session-tool registry persistence (save/load from file).
 *
 * Extracted from registry.ts to satisfy quality gate (max-lines: 300).
 */

import { SessionState, type SessionMetadata } from './registry-types.ts';

/** One persisted row, restored with its defaults. */
export function toMetadata(s: unknown): SessionMetadata {
  const row = s as { id: string; filePath: string; parentId?: string; createdAt?: string; name?: string; tags?: string[]; state?: string; isActive?: boolean };
  return {
    id: row.id,
    filePath: row.filePath,
    parentId: row.parentId ?? null,
    createdAt: row.createdAt ? new Date(row.createdAt) : new Date(),
    name: row.name ?? '',
    tags: row.tags ?? [],
    state: (row.state ?? SessionState.INACTIVE) as SessionState,
    isActive: row.isActive ?? false,
  };
}

/** Persist registry metadata to a JSON file. */
export async function saveRegistryToFile(
  activeSessionId: string | null,
  sessions: Map<string, SessionMetadata>,
  filePath: string,
): Promise<void> {
  const data = serializeRegistry(activeSessionId, sessions);
  await writeRegistryToFile(data, filePath);
}

function serializeRegistry(
  activeSessionId: string | null,
  sessions: Map<string, SessionMetadata>,
): unknown {
  return {
    activeSessionId,
    sessions: Array.from(sessions.values()).map(m => ({
      id: m.id,
      filePath: m.filePath,
      parentId: m.parentId,
      createdAt: m.createdAt.toISOString(),
      name: m.name,
      tags: m.tags,
      state: m.state,
      isActive: m.isActive,
    })),
  };
}

async function writeRegistryToFile(data: unknown, filePath: string): Promise<void> {
  const dir = (await import('node:path')).dirname(filePath);
  const fs = await import('node:fs/promises');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

/** Load registry metadata from a JSON file. */
export async function loadRegistryFromFile(
  filePath: string,
): Promise<{ activeSessionId: string | null; sessions: SessionMetadata[] } | false> {
  const fs = await import('node:fs/promises');
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const data = JSON.parse(raw) as { activeSessionId?: string | null; sessions?: unknown[] };
    if (!data || !Array.isArray(data.sessions)) return false;
    return {
      activeSessionId: data.activeSessionId ?? null,
      sessions: data.sessions.map(toMetadata),
    };
  } catch {
    return false;
  }
}
