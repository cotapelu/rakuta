/**
 * session-tool manager helpers.
 *
 * Extracted from manager.ts to satisfy quality gate (max-lines: 300).
 */

export function resolveParentId(
  options: { parentSession?: string },
  registry: any,
  rootSessionId: string | null,
): string | null {
  return options.parentSession ?? registry.getActive()?.id ?? rootSessionId;
}

export function checkSessionLimit(maxSessions: number, count: number): void {
  if (maxSessions > 0 && count >= maxSessions) {
    throw new Error(`Max sessions limit (${maxSessions}) reached. Dispose old sessions before creating new ones.`);
  }
}

export async function createChildSession(
  runtime: any,
  parentFilePath: string | undefined,
): Promise<{ sessionFile: string }> {
  const result = await runtime.newSession({ parentSession: parentFilePath });
  if (result.cancelled) {
    throw new Error('Session creation was cancelled');
  }
  return runtime.session;
}

export function registerChildMetadata(
  registry: any,
  sessionFile: string,
  options: { name?: string; tags?: string[] },
  parentId: string,
  count: number,
): import('./registry.js').SessionMetadata {
  return registry.register(sessionFile, {
    name: options.name ?? `child-${count}`,
    tags: [...(options.tags ?? []), 'child'],
    parentId,
  });
}
