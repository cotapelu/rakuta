/**
 * session-tool manager session operations (create, switch, dispose).
 *
 * Extracted from manager.ts to satisfy quality gate (max-lines: 300).
 */

import { resolveParentId, checkSessionLimit, createChildSession, registerChildMetadata } from './manager-helpers.ts';

export interface SessionCreationOptions {
  name?: string;
  tags?: string[];
  parentSession?: string;
}

export async function registerNewChild(
  runtime: any,
  registry: any,
  rootSessionId: string | null,
  options: SessionCreationOptions,
  persistRegistry: () => Promise<void>,
  maxSessions: number,
): Promise<import('./registry.js').SessionMetadata> {
  const parentId = resolveParent(options, registry, rootSessionId);
  const metadata = await createAndRegisterChild(runtime, registry, options, parentId, maxSessions);
  await persistRegistry();
  return metadata;
}

function resolveParent(
  options: SessionCreationOptions,
  registry: any,
  rootSessionId: string | null,
): string {
  const parentId = resolveParentId(options, registry, rootSessionId);
  if (!parentId) {
    throw new Error('No parent session available');
  }
  return parentId;
}

async function createAndRegisterChild(
  runtime: any,
  registry: any,
  options: SessionCreationOptions,
  parentId: string,
  maxSessions: number,
): Promise<import('./registry.js').SessionMetadata> {
  checkSessionLimit(maxSessions, registry.count);
  const parentMeta = registry.get(parentId);
  const childSession = await createChildSession(runtime, parentMeta?.filePath ?? undefined);
  return registerChildMetadata(
    registry,
    childSession.sessionFile ?? '',
    options,
    parentId,
    registry.count,
  );
}

export async function switchActiveSession(
  registry: any,
  rootSessionId: string | null,
  sessionId: string,
  switchSession: (filePath: string) => Promise<void>,
  persistRegistry: () => Promise<void>,
): Promise<void> {
  validateSwitchTarget(registry, sessionId);
  await performSwitch(registry, rootSessionId, sessionId, switchSession, persistRegistry);
}

function validateSwitchTarget(registry: any, sessionId: string): void {
  if (!registry.has(sessionId)) {
    throw new Error(`Session not found: ${sessionId}`);
  }
  if (registry.getActive()?.id === sessionId) {
    throw new Error(`Already active on session: ${sessionId}`);
  }
}

async function performSwitch(
  registry: any,
  rootSessionId: string | null,
  sessionId: string,
  switchSession: (filePath: string) => Promise<void>,
  persistRegistry: () => Promise<void>,
): Promise<void> {
  const targetMeta = registry.get(sessionId);
  const previousActiveId = registry.getActive()?.id ?? rootSessionId;
  const succeeded = registry.setActive(sessionId);
  if (!succeeded) {
    throw new Error(`Failed to activate session: ${sessionId}`);
  }
  await switchWithRollback(registry, targetMeta, switchSession, persistRegistry, previousActiveId);
}

async function switchWithRollback(
  registry: any,
  targetMeta: any,
  switchSession: (filePath: string) => Promise<void>,
  persistRegistry: () => Promise<void>,
  previousActiveId: string | null,
): Promise<void> {
  try {
    await switchSession(targetMeta.filePath);
    await persistRegistry();
  } catch (err) {
    if (previousActiveId) registry.setActive(previousActiveId);
    throw err;
  }
}

export async function deactivateActiveSession(
  registry: any,
  rootSessionId: string | null,
  switchSession: (filePath: string) => Promise<void>,
  targetId: string,
): Promise<void> {
  const parentMeta = registry.get(rootSessionId!);
  if (parentMeta && parentMeta.id !== targetId) {
    registry.setActive(parentMeta.id);
    await switchSession(parentMeta.filePath);
  } else {
    const alternatives = registry.list().filter((entry: import('./registry.js').SessionMetadata) => entry.id !== targetId);
    if (alternatives.length > 0) {
      registry.setActive(alternatives[0].id);
      await switchSession(alternatives[0].filePath);
    }
  }
}
