/**
 * session-tool manager session operations (create, switch, dispose).
 *
 * Extracted from manager.ts to satisfy quality gate (max-lines: 300).
 */

import { resolveParentId, checkSessionLimit, createChildSession, registerChildMetadata } from './manager-helpers.ts';
import type { AgentSessionRuntime } from '@earendil-works/pi-coding-agent';
import type { SessionRegistry, SessionMetadata } from './registry.js';

export interface SessionCreationOptions {
  name?: string;
  tags?: string[];
  parentSession?: string;
}

export async function registerNewChild(
  runtime: AgentSessionRuntime,
  registry: SessionRegistry,
  rootSessionId: string | null,
  options: SessionCreationOptions,
  persistRegistry: () => Promise<void>,
  maxSessions: number,
): Promise<SessionMetadata> {
  const parentId = resolveParent(options, registry, rootSessionId);
  const metadata = await createAndRegisterChild(runtime, registry, options, parentId, maxSessions);
  await persistRegistry();
  return metadata;
}

function resolveParent(
  options: SessionCreationOptions,
  registry: SessionRegistry,
  rootSessionId: string | null,
): string {
  const parentId = resolveParentId(options, registry, rootSessionId);
  if (!parentId) {
    throw new Error('No parent session available');
  }
  return parentId;
}

async function createAndRegisterChild(
  runtime: AgentSessionRuntime,
  registry: SessionRegistry,
  options: SessionCreationOptions,
  parentId: string,
  maxSessions: number,
): Promise<SessionMetadata> {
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
  registry: SessionRegistry,
  rootSessionId: string | null,
  sessionId: string,
  switchSession: (filePath: string) => Promise<void>,
  persistRegistry: () => Promise<void>,
): Promise<void> {
  validateSwitchTarget(registry, sessionId);
  await performSwitch(registry, rootSessionId, sessionId, switchSession, persistRegistry);
}

function validateSwitchTarget(registry: SessionRegistry, sessionId: string): void {
  if (!registry.has(sessionId)) {
    throw new Error(`Session not found: ${sessionId}`);
  }
  if (registry.getActive()?.id === sessionId) {
    throw new Error(`Already active on session: ${sessionId}`);
  }
}

async function performSwitch(
  registry: SessionRegistry,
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
  // `validateSwitchTarget` already proved the id exists, so the rollback path
  // only ever runs with a real target; the guard keeps that provable to types.
  if (!targetMeta) {
    throw new Error(`Session not found: ${sessionId}`);
  }
  await switchWithRollback(registry, targetMeta, switchSession, persistRegistry, previousActiveId);
}

async function switchWithRollback(
  registry: SessionRegistry,
  targetMeta: SessionMetadata,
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
  registry: SessionRegistry,
  rootSessionId: string | null,
  switchSession: (filePath: string) => Promise<void>,
  targetId: string,
): Promise<void> {
  if (!rootSessionId) return;
  const parentMeta = registry.get(rootSessionId);
  if (parentMeta && parentMeta.id !== targetId) {
    registry.setActive(parentMeta.id);
    await switchSession(parentMeta.filePath);
  } else {
    const alternatives = registry.list().filter((entry: SessionMetadata) => entry.id !== targetId);
    if (alternatives.length > 0) {
      const alt = alternatives[0];
      if (alt !== undefined) {
        registry.setActive(alt.id);
        await switchSession(alt.filePath);
      }
    }
  }
}
