/**
 * session-tool session manager.
 *
 * Orchestrates multi-session lifecycle: create, switch, dispose, registry,
 * diagnostics, export. Split from the original 391-line God Object into:
 *   manager-core.ts     - Main class definition
 *   manager-session.ts  - Session operations (create, switch, dispose)
 *   manager-diagnostics.ts - Diagnostics and export helpers
 *   manager-helpers.ts   - Shared helper functions
 */

import type { AgentSessionRuntime } from '@earendil-works/pi-coding-agent';
import { SessionRegistry, type SessionMetadata, type SessionTreeNode, type SessionHistoryEntry } from './registry.js';
import { logger } from '../../logger.js';
import { Mutex } from './concurrency.js';
import { registerNewChild, switchActiveSession, deactivateActiveSession, type SessionCreationOptions } from './manager-session.ts';
import { buildDiagnostics, buildExportMetadata } from './manager-diagnostics.ts';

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
  private cleanupStats: { operations: number; totalCleaned: number; lastCleanup?: Date } = {
    operations: 0,
    totalCleaned: 0,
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

  async createChild(options: SessionCreationOptions = {}): Promise<SessionMetadata> {
    return await this.sessionMutex.run(() => registerNewChild(
      this.runtime, this.registry, this.rootSessionId, options,
      () => this.persistRegistry(),
      this.options.maxSessions,
    ));
  }

  async switchTo(sessionId: string): Promise<void> {
    await this.sessionMutex.run(async () => {
      await switchActiveSession(
        this.registry, this.rootSessionId, sessionId,
        async (filePath) => { await this.runtime.switchSession(filePath); },
        () => this.persistRegistry(),
      );
    });
  }

  async switchToParent(): Promise<void> {
    if (!this.rootSessionId) {
      throw new Error('Parent session not available');
    }
    await this.switchTo(this.rootSessionId ?? '');
  }

  async switchToChild(childIdOrIndex: string | number): Promise<void> {
    const children = this.registry.getChildren(this.rootSessionId ?? '');
    if (children.length === 0) {
      throw new Error('No child sessions available');
    }
    const targetId = typeof childIdOrIndex === 'number'
      ? this.resolveChildIndex(children, childIdOrIndex)
      : childIdOrIndex;
    await this.switchTo(targetId);
  }

  async switchToLastChild(): Promise<void> {
    const children = this.registry.getChildren(this.rootSessionId ?? '');
    if (children.length === 0) {
      throw new Error('No child sessions available');
    }
    const mostRecent = this.mostRecentChild(children);
    await this.switchTo(mostRecent.id);
  }

  async dispose(sessionId: string | null = null, disposeRuntime: boolean = false): Promise<void> {
    const targetId = this.resolveDisposeTarget(sessionId);
    const meta = this.validateDisposeTarget(targetId);
    await this.deactivateIfNeeded(meta, targetId, disposeRuntime);
    this.checkParentDisposeConstraint(meta, targetId, disposeRuntime);
    this.registry.unregister(targetId, 'user_request');
    await this.persistRegistry();
    this.reportDisposal(targetId, disposeRuntime);
  }

  private resolveDisposeTarget(sessionId: string | null): string {
    const targetId = sessionId ?? this.registry.getActive()?.id;
    if (!targetId) {
      throw new Error('No session specified and no active session');
    }
    return targetId;
  }

  private validateDisposeTarget(targetId: string): SessionMetadata {
    const meta = this.registry.get(targetId);
    if (!meta) {
      throw new Error(`Session not found: ${targetId}`);
    }
    return meta;
  }

  private async deactivateIfNeeded(
    meta: SessionMetadata,
    targetId: string,
    disposeRuntime: boolean,
  ): Promise<void> {
    if (meta.isActive && !disposeRuntime) {
      await deactivateActiveSession(
        this.registry, this.rootSessionId,
        async (filePath) => { await this.runtime.switchSession(filePath); },
        targetId,
      );
    }
  }

  private checkParentDisposeConstraint(
    meta: SessionMetadata,
    _targetId: string,
    disposeRuntime: boolean,
  ): void {
    if (meta.id === this.rootSessionId && !disposeRuntime) {
      throw new Error('Cannot dispose parent session without disposing runtime. Set disposeRuntime=true if intended.');
    }
  }

  /** Tear the runtime down too when asked, then log what actually went away. */
  private reportDisposal(targetId: string, disposeRuntime: boolean): void {
    if (disposeRuntime) {
      void this.runtime.dispose();
      this.registry.clear();
      logger.info('Runtime and all sessions disposed');
    } else {
      logger.info(`Disposed session: ${targetId}`);
    }
  }

  rename(sessionId: string, name: string): SessionMetadata | null {
    return this.registry.update(sessionId, { name });
  }

  addTags(sessionId: string, ...tags: string[]): SessionMetadata | null {
    const meta = this.registry.get(sessionId);
    if (!meta) return null;
    const updatedTags = [...new Set([...meta.tags, ...tags])];
    return this.registry.update(sessionId, { tags: updatedTags });
  }

  removeTags(sessionId: string, ...tags: string[]): SessionMetadata | null {
    const meta = this.registry.get(sessionId);
    if (!meta) return null;
    return this.registry.update(sessionId, { tags: meta.tags.filter((tag) => !tags.includes(tag)) });
  }

  get(sessionId: string): SessionMetadata | null {
    return this.registry.get(sessionId);
  }

  list(options?: { includeDisposed?: boolean }): SessionMetadata[] {
    return this.registry.list(options?.includeDisposed);
  }

  getActive(): SessionMetadata | null {
    return this.registry.getActive();
  }

  getRoot(): SessionMetadata | null {
    return this.rootSessionId ? this.registry.get(this.rootSessionId) : null;
  }

  getChildren(): SessionMetadata[] {
    return this.rootSessionId ? this.registry.getChildren(this.rootSessionId) : [];
  }

  getTree(): { roots: SessionTreeNode[] } {
    return this.registry.getTree();
  }

  findByFilePath(filePath: string): SessionMetadata | null {
    return this.registry.findByFilePath(filePath);
  }

  getHistory(limit?: number): SessionHistoryEntry[] {
    return this.registry.getHistory(limit);
  }

  getDiagnostics(): unknown {
    return buildDiagnostics(this.registry, this.rootSessionId, this.cleanupStats);
  }

  exportMetadata(): unknown {
    return buildExportMetadata(this.registry, this.rootSessionId);
  }

  async clearAll(): Promise<void> {
    const sessions = this.registry.list();
    for (const session of sessions) {
      await this.dispose(session.id);
    }
  }

  private resolveChildIndex(children: SessionMetadata[], index: number): string {
    const sorted = this.mostRecentFirst(children);
    if (index < 0 || index >= sorted.length) {
      throw new Error(`Child index out of range: ${index}`);
    }
    const child = sorted[index];
    if (child === undefined) {
      throw new Error(`Child index out of range: ${index}`);
    }
    return child.id;
  }

  private mostRecentFirst(children: SessionMetadata[]): SessionMetadata[] {
    return [...children].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  private mostRecentChild(children: SessionMetadata[]): SessionMetadata {
    const sorted = this.mostRecentFirst(children);
    if (sorted.length === 0) {
      throw new Error('No children available');
    }
    const child = sorted[0];
    if (child === undefined) {
      throw new Error('No children available');
    }
    return child;
  }
}
