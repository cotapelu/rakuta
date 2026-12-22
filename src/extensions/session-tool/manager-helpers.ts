/**
 * session-tool manager helpers.
 *
 * Extracted from manager.ts to satisfy quality gate (max-lines: 300).
 */

import type { AgentSessionRuntime } from '@earendil-works/pi-coding-agent';
import type { SessionRegistry, SessionMetadata } from './registry.js';

export function resolveParentId(
  options: { parentSession?: string },
  registry: SessionRegistry,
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
  runtime: AgentSessionRuntime,
  parentFilePath: string | undefined,
): Promise<{ sessionFile: string }> {
  const result = await runtime.newSession(
    parentFilePath !== undefined ? { parentSession: parentFilePath } : {},
  );
  if (result.cancelled) {
    throw new Error('Session creation was cancelled');
  }
  return { sessionFile: runtime.session.sessionFile ?? '' };
}

export function registerChildMetadata(
  registry: SessionRegistry,
  sessionFile: string,
  options: { name?: string; tags?: string[] },
  parentId: string,
  count: number,
): SessionMetadata {
  return registry.register(sessionFile, {
    name: options.name ?? `child-${count}`,
    tags: [...(options.tags ?? []), 'child'],
    parentId,
  });
}
