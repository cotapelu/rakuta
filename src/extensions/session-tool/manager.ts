import type { AgentSessionRuntime } from '@earendil-works/pi-coding-agent';
import { SessionRegistry } from './registry.js';
import { logger } from '../../logger.js';
import { Mutex } from './concurrency.js';

export interface MultiSessionManagerOptions {
  allowMultipleChildren?: boolean;
  maxSessions?: number;
  maxHistoryEntries?: number;
  persistPath?: string;
}

export class MultiSessionManager {
  private readonly runtime: AgentSessionRuntime;
  private readonly registry: SessionRegistry;
  private readonly options: Required<MultiSessionManagerOptions>;
  private rootSessionId: string | null = null;
  private readonly sessionMutex = new Mutex();
  private cleanupStats = {
    operations: 0,
    totalCleaned: 0,
    lastCleanup: undefined as Date | undefined,
  };

  constructor(runtime: AgentSessionRuntime, options: MultiSessionManagerOptions = {}) {
    const maxHistory = options.maxHistoryEntries ?? 1000;
    this.runtime = runtime;
    this.registry = new SessionRegistry({ maxHistoryEntries: maxHistory });
    this.options = {
      allowMultipleChildren: true,
      maxSessions: 0,
      maxHistoryEntries: maxHistory,
      persistPath: options.persistPath ?? '',
      ...options,
    };
    this.initializeParentSession();
    if (this.options.persistPath) {
      this.registry.loadFromFile(this.options.persistPath).catch(() => {});
    }
  }

  private initializeParentSession(): void {
    const parentSession = this.runtime.session;
    const meta = this.registry.register(parentSession.sessionFile ?? '', {
      name: 'parent',
      tags: ['root', 'parent'],
      parentId: null,
    });
    this.rootSessionId = meta.id;
    logger.debug(`Parent session registered: ${meta.id} (${meta.filePath})`);
  }

  getRegistry(): SessionRegistry {
    return this.registry;
  }

  recordCleanup(deletedCount: number): void {
    this.cleanupStats.operations++;
    this.cleanupStats.totalCleaned += deletedCount;
    this.cleanupStats.lastCleanup = new Date();
  }

  getRuntime(): AgentSessionRuntime {
    return this.runtime;
  }

  private async persistRegistry(): Promise<void> {
    if (this.options.persistPath) {
      try {
        await this.registry.saveToFile(this.options.persistPath);
      } catch {}
    }
  }

  async createChild(options: {
  name?: string;
  tags?: string[];
  parentSession?: string;
} = {}): Promise<import('./registry.js').SessionMetadata> {
  return this.sessionMutex.run(() => this.registerNewChild(options));
}

/** The mutex-protected body of `createChild`: validate, create, register, persist. */
private async registerNewChild(options: {
  name?: string;
  tags?: string[];
  parentSession?: string;
}): Promise<import('./registry.js').SessionMetadata> {
    const parentId = resolveParentId(options, this.registry, this.rootSessionId);
    if (!parentId) {
      throw new Error('No parent session available');
    }
    checkSessionLimit(this.options.maxSessions, this.registry.count);
    const parentMeta = this.registry.get(parentId);
    const childSession = await createChildSession(this.runtime, parentMeta?.filePath ?? undefined);
    const metadata = registerChildMetadata(
      this.registry,
      childSession.sessionFile ?? '',
      options,
      parentId,
      this.registry.count,
    );
    logger.debug(`Created child session: ${metadata.id} (parent: ${parentId})`);
    await this.persistRegistry();
    return metadata;
}

  async switchTo(sessionId: string): Promise<void> {
    return this.sessionMutex.run(() => this.switchActiveSession(sessionId));
  }

  /** The mutex-protected body of `switchTo`: validate, activate, rollback on failure. */
  private async switchActiveSession(sessionId: string): Promise<void> {
      this.requireSession(sessionId);
      if (this.isAlreadyActive(sessionId)) {
        throw new Error(`Already active on session: ${sessionId}`);
      }
      const targetMeta = this.requireMetadata(sessionId);
      // Capture the previous active BEFORE setActive moves it: the old rollback
      // read getActive() inside the catch, i.e. the failed target itself.
      const previousActiveId = this.registry.getActive()?.id ?? this.rootSessionId;
      const succeeded = this.registry.setActive(sessionId);
      if (!succeeded) {
        throw new Error(`Failed to activate session: ${sessionId}`);
      }
      try {
        await this.runtime.switchSession(targetMeta.filePath);
        logger.debug(`Switched to session: ${sessionId} (${targetMeta.filePath})`);
        await this.persistRegistry();
      } catch (err) {
        if (previousActiveId) this.registry.setActive(previousActiveId);
        throw err;
      }
  }

  async switchToParent(): Promise<void> {
    if (!this.rootSessionId) {
      throw new Error('Parent session not available');
    }
    await this.switchTo(this.rootSessionId);
  }

  async switchToChild(childIdOrIndex: string | number): Promise<void> {
    const children = this.registry.getChildren(this.rootSessionId!);
    if (children.length === 0) {
      throw new Error('No child sessions available');
    }
    const targetId = typeof childIdOrIndex === 'number'
      ? this.resolveChildIndex(children, childIdOrIndex)
      : childIdOrIndex;
    await this.switchTo(targetId);
  }

  async switchToLastChild(): Promise<void> {
    const children = this.registry.getChildren(this.rootSessionId!);
    if (children.length === 0) {
      throw new Error('No child sessions available');
    }
    const mostRecent = this.mostRecentChild(children);
    await this.switchTo(mostRecent.id);
  }

  async dispose(sessionId: string | null = null, disposeRuntime: boolean = false): Promise<void> {
    const targetId = sessionId ?? this.registry.getActive()?.id;
    if (!targetId) {
      throw new Error('No session specified and no active session');
    }
    const meta = this.registry.get(targetId);
    if (!meta) {
      throw new Error(`Session not found: ${targetId}`);
    }
    if (meta.isActive && !disposeRuntime) {
      await this.deactivateActiveSession(meta, targetId);
    }
    if (meta.id === this.rootSessionId && !disposeRuntime) {
      throw new Error('Cannot dispose parent session without disposing runtime. Set disposeRuntime=true if intended.');
    }
    this.registry.unregister(targetId, 'user_request');
    await this.persistRegistry();
    this.reportDisposal(targetId, disposeRuntime);
  }

  /** Tear the runtime down too when asked, then log what actually went away. */
  private async reportDisposal(targetId: string, disposeRuntime: boolean): Promise<void> {
    if (disposeRuntime) {
      await this.runtime.dispose();
      this.registry.clear();
      logger.info('Runtime and all sessions disposed');
    } else {
      logger.info(`Disposed session: ${targetId}`);
    }
  }

  rename(sessionId: string, name: string): import('./registry.js').SessionMetadata | null {
    return this.registry.update(sessionId, { name });
  }

  addTags(sessionId: string, ...tags: string[]): import('./registry.js').SessionMetadata | null {
    const meta = this.registry.get(sessionId);
    if (!meta) return null;
    const updatedTags = [...new Set([...meta.tags, ...tags])];
    return this.registry.update(sessionId, { tags: updatedTags });
  }

  removeTags(sessionId: string, ...tags: string[]): import('./registry.js').SessionMetadata | null {
    const meta = this.registry.get(sessionId);
    if (!meta) return null;
    return this.registry.update(sessionId, { tags: meta.tags.filter((tag) => !tags.includes(tag)) });
  }

  get(sessionId: string): import('./registry.js').SessionMetadata | null {
    return this.registry.get(sessionId);
  }

  list(options?: { includeDisposed?: boolean }): import('./registry.js').SessionMetadata[] {
    return this.registry.list(options);
  }

  getActive(): import('./registry.js').SessionMetadata | null {
    return this.registry.getActive();
  }

  getRoot(): import('./registry.js').SessionMetadata | null {
    return this.rootSessionId ? this.registry.get(this.rootSessionId) : null;
  }

  getChildren(): import('./registry.js').SessionMetadata[] {
    return this.rootSessionId ? this.registry.getChildren(this.rootSessionId) : [];
  }

  getTree(): { roots: import('./registry.js').SessionTreeNode[] } {
    return this.registry.getTree();
  }

  findByFilePath(filePath: string): import('./registry.js').SessionMetadata | null {
    return this.registry.findByFilePath(filePath);
  }

  getHistory(limit?: number): import('./registry.js').SessionHistoryEntry[] {
    return this.registry.getHistory(limit);
  }

  getDiagnostics(): {
    totalSessions: number;
    activeSessionId: string | null;
    rootSessionId: string | null;
    childCount: number;
    disposedCount: number;
    historySize: number;
    cleanup?: { operations: number; totalCleaned: number; lastCleanup?: string };
  } {
    const all = this.registry.list({ includeDisposed: true });
    const nonDisposed = this.registry.list();
    return {
      totalSessions: all.length,
      activeSessionId: this.registry.getActive()?.id ?? null,
      rootSessionId: this.rootSessionId,
      childCount: this.registry.getChildren(this.rootSessionId!).length,
      disposedCount: all.length - nonDisposed.length,
      historySize: this.registry.getHistory().length,
      ...this.cleanupReport(),
    };
  }

  /** The cleanup block, present only once a cleanup has actually run. */
  private cleanupReport(): {
    cleanup?: { operations: number; totalCleaned: number; lastCleanup?: string };
  } {
    if (this.cleanupStats.operations === 0) return {};
    return {
      cleanup: {
        operations: this.cleanupStats.operations,
        totalCleaned: this.cleanupStats.totalCleaned,
        lastCleanup: this.cleanupStats.lastCleanup?.toISOString(),
      },
    };
  }

  exportMetadata(): unknown {
    return {
      sessions: this.registry.list({ includeDisposed: true }).map((entry) => ({
        id: entry.id,
        filePath: entry.filePath,
        parentId: entry.parentId,
        createdAt: entry.createdAt.toISOString(),
        name: entry.name,
        tags: entry.tags,
        state: entry.state,
        isActive: entry.isActive,
      })),
      rootSessionId: this.rootSessionId,
      activeSessionId: this.registry.getActive()?.id ?? null,
      tree: this.registry.getTree(),
    };
  }

  async clearAll(): Promise<void> {
    const sessions = this.registry.list();
    for (const session of sessions) {
      await this.dispose(session.id);
    }
  }

  private isAlreadyActive(sessionId: string) {
    return this.registry.getActive()?.id === sessionId;
  }

  private async deactivateActiveSession(
    meta: import('./registry.js').SessionMetadata,
    targetId: string
  ): Promise<void> {
    const parentMeta = this.registry.get(this.rootSessionId!);
    if (parentMeta && parentMeta.id !== targetId) {
      await this.switchTo(this.rootSessionId!);
    } else {
      const alternatives = this.registry.list().filter((entry) => entry.id !== targetId);
      if (alternatives.length > 0) {
        await this.switchTo(alternatives[0].id);
      }
    }
  }

  private resolveChildIndex(children: import('./registry.js').SessionMetadata[], index: number): string {
    const sorted = this.mostRecentFirst(children);
    if (index < 0 || index >= sorted.length) {
      throw new Error(`Child index out of range: ${index}`);
    }
    return sorted[index].id;
  }

  private mostRecentFirst(children: import('./registry.js').SessionMetadata[]): import('./registry.js').SessionMetadata[] {
    return [...children].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  private mostRecentChild(children: import('./registry.js').SessionMetadata[]): import('./registry.js').SessionMetadata {
    return this.mostRecentFirst(children)[0];
  }

  private requireSession(sessionId: string): void {
    if (!this.registry.has(sessionId)) {
      throw new Error(`Session not found: ${sessionId}`);
    }
  }

  private requireMetadata(sessionId: string): import('./registry.js').SessionMetadata {
    const meta = this.registry.get(sessionId);
    if (!meta) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    return meta;
  }
}

function resolveParentId(
  options: { parentSession?: string },
  registry: any,
  rootSessionId: string | null,
): string | null {
  return options.parentSession ?? registry.getActive()?.id ?? rootSessionId;
}

function checkSessionLimit(maxSessions: number, count: number): void {
  if (maxSessions > 0 && count >= maxSessions) {
    throw new Error(`Max sessions limit (${maxSessions}) reached. Dispose old sessions before creating new ones.`);
  }
}

async function createChildSession(
  runtime: any,
  parentFilePath: string | undefined,
): Promise<{ sessionFile: string }> {
  const result = await runtime.newSession({ parentSession: parentFilePath });
  if (result.cancelled) {
    throw new Error('Session creation was cancelled');
  }
  return runtime.session;
}

function registerChildMetadata(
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