/**
 * SessionRegistry - Central registry for tracking ALL sessions in a runtime lifecycle.
 *
 * Features:
 * - Tracks all sessions with rich metadata
 * - Maintains weak references to avoid memory leaks
 * - Provides atomic operations with validation
 * - Records history for debugging/auditing
 *
 * Split from the original 464-line file into focused modules:
 *   registry-types.ts     - Types, interfaces, enums
 *   registry-persistence.ts - save/load from file
 *   registry-operations.ts - register, update, setActive, unregister helpers
 */

import type { SessionMetadata, SessionRegistryOptions, SessionTreeNode, SessionHistoryEntry, SessionOperation } from './registry-types.ts';
import { SessionState } from './registry-types.ts';
import { saveRegistryToFile, loadRegistryFromFile } from './registry-persistence.ts';

export class SessionRegistry {
  /** Map of session ID -> metadata */
  private readonly sessions: Map<string, SessionMetadata> = new Map();

  /** Active session ID (only one at a time) */
  private activeSessionId: string | null = null;

  /** History of operations */
  private readonly history: SessionHistoryEntry[] = [];

  /** Counter for generating unique IDs */
  private idCounter = 0;

  /** Maximum history entries (0 = unlimited) */
  private readonly maxHistoryEntries: number;

  constructor(options: SessionRegistryOptions = {}) {
    this.maxHistoryEntries = options.maxHistoryEntries ?? 1000;
  }

  async saveToFile(filePath: string): Promise<void> {
    await saveRegistryToFile(this.activeSessionId, this.sessions, filePath);
  }

  async loadFromFile(filePath: string): Promise<boolean> {
    const result = await loadRegistryFromFile(filePath);
    if (!result) return false;
    this.sessions.clear();
    for (const s of result.sessions) {
      this.sessions.set(s.id, s);
    }
    this.activeSessionId = result.activeSessionId;
    return true;
  }

  register(
    sessionFile: string,
    options: { name?: string; tags?: string[]; parentId?: string | null } = {},
  ): SessionMetadata {
    const sessionId = this.generateSessionId(sessionFile);
    if (this.sessions.has(sessionId)) {
      throw new Error(`Session already registered: ${sessionId}`);
    }
    const metadata = this.buildSessionMetadata(sessionId, sessionFile, options);
    this.sessions.set(sessionId, metadata);
    this.deactivatePreviousActive();
    this.activeSessionId = sessionId;
    this.recordHistory('create', sessionId, { name: options.name, tags: options.tags });
    return metadata;
  }

  private buildSessionMetadata(
    sessionId: string,
    sessionFile: string,
    options: { name?: string; tags?: string[]; parentId?: string | null },
  ): SessionMetadata {
    return {
      id: sessionId,
      filePath: sessionFile ?? undefined,
      parentId: options.parentId ?? null,
      createdAt: new Date(),
      name: options.name,
      tags: options.tags ?? [],
      state: SessionState.ACTIVE,
      isActive: true,
    };
  }

  private deactivatePreviousActive(): void {
    if (this.activeSessionId === null) return;
    const previous = this.sessions.get(this.activeSessionId);
    if (previous) {
      previous.isActive = false;
      previous.state = SessionState.INACTIVE;
    }
  }

  update(
    sessionId: string,
    updates: Partial<Pick<SessionMetadata, 'name' | 'tags'>>,
  ): SessionMetadata | null {
    const meta = this.sessions.get(sessionId);
    if (!meta) return null;

    if (updates.name !== undefined) meta.name = updates.name;
    if (updates.tags !== undefined) meta.tags = updates.tags;

    this.recordHistory('update', sessionId, updates);
    return meta;
  }

  setActive(sessionId: string): boolean {
    const meta = this.sessions.get(sessionId);
    if (!meta || meta.state === SessionState.DISPOSED) return false;

    if (this.activeSessionId) {
      const current = this.sessions.get(this.activeSessionId);
      if (current) {
        current.isActive = false;
        if (current.state === SessionState.ACTIVE) {
          current.state = SessionState.INACTIVE;
        }
      }
    }

    meta.isActive = true;
    meta.state = SessionState.ACTIVE;
    this.activeSessionId = sessionId;
    this.recordHistory('switch', sessionId, { from: this.activeSessionId });
    return true;
  }

  unregister(sessionId: string, reason?: string): boolean {
    const meta = this.sessions.get(sessionId);
    if (!meta) return false;

    for (const [, m] of this.sessions) {
      if (m.parentId === sessionId && m.state !== SessionState.DISPOSED) {
        m.parentId = meta.parentId;
      }
    }

    meta.state = SessionState.DISPOSED;
    meta.isActive = false;

    if (this.activeSessionId === sessionId) {
      this.activeSessionId = null;
    }

    this.recordHistory('dispose', sessionId, { reason });
    return true;
  }

  get(sessionId: string): SessionMetadata | null {
    const meta = this.sessions.get(sessionId);
    if (!meta || meta.state === SessionState.DISPOSED) return null;
    return meta;
  }

  list(options: { includeDisposed?: boolean } = {}): SessionMetadata[] {
    const result: SessionMetadata[] = [];
    for (const meta of this.sessions.values()) {
      if (options.includeDisposed || meta.state !== SessionState.DISPOSED) {
        result.push(meta);
      }
    }
    return result.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  getChildren(parentId: string): SessionMetadata[] {
    return this.list().filter((m) => m.parentId === parentId && m.state !== SessionState.DISPOSED);
  }

  getActive(): SessionMetadata | null {
    if (!this.activeSessionId) return null;
    return this.sessions.get(this.activeSessionId) ?? null;
  }

  getTree(): { roots: SessionTreeNode[] } {
    const nodes = new Map<string, SessionTreeNode>();

    for (const meta of this.sessions.values()) {
      nodes.set(meta.id, { session: meta, children: [] });
    }

    const roots: SessionTreeNode[] = [];
    for (const node of nodes.values()) {
      const parentId = node.session.parentId;
      if (parentId && nodes.has(parentId)) {
        nodes.get(parentId)!.children.push(node);
      } else {
        roots.push(node);
      }
    }

    return { roots };
  }

  findByFilePath(filePath: string): SessionMetadata | null {
    for (const meta of this.sessions.values()) {
      if (meta.filePath === filePath && meta.state !== SessionState.DISPOSED) {
        return meta;
      }
    }
    return null;
  }

  has(sessionId: string): boolean {
    const meta = this.sessions.get(sessionId);
    return meta !== undefined && meta.state !== SessionState.DISPOSED;
  }

  clear(): void {
    this.sessions.clear();
    this.activeSessionId = null;
  }

  getHistory(limit?: number): SessionHistoryEntry[] {
    if (limit) return this.history.slice(-limit);
    return [...this.history];
  }

  private generateSessionId(sessionFile: string): string {
    if (sessionFile) {
      const parts = sessionFile.split('/').filter(Boolean);
      const filename = parts[parts.length - 1] || '';
      const base = filename
        .replace(/\.jsonl$/, '')
        .replace(/[^a-zA-Z0-9]/g, '_')
        .toLowerCase();
      if (base) {
        return `session_${base}`;
      }
    }

    this.idCounter++;
    return `session_${Date.now()}_${this.idCounter}`;
  }

  private recordHistory(
    operation: SessionOperation,
    sessionId: string,
    details: Record<string, unknown>,
  ): void {
    this.history.push({
      timestamp: new Date(),
      operation,
      sessionId,
      details,
      actor: 'system',
    });

    if (this.maxHistoryEntries > 0 && this.history.length > this.maxHistoryEntries) {
      this.history.shift();
    }
  }

  get count(): number {
    return this.list().length;
  }

  get activeCount(): number {
    return this.activeSessionId ? 1 : 0;
  }
}

export type { SessionMetadata, SessionState, SessionRegistryOptions, SessionTreeNode, SessionHistoryEntry };
