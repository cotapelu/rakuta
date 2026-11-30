/**
 * Shared Workspace for Team Collaboration
 * In-memory key-value store accessible by all team members
 */
export interface WorkspaceEntry {
  value: unknown;
  owner: string;
  timestamp: number;
}

export class SharedWorkspace {
  private data: Map<string, WorkspaceEntry> = new Map();

  /**
   * Write a key-value pair to workspace
   */
  set(key: string, value: unknown, owner: string): void {
    this.data.set(key, {
      value,
      owner,
      timestamp: Date.now(),
    });
  }

  /**
   * Read a value from workspace
   */
  get(key: string): unknown {
    const entry = this.data.get(key);
    return entry?.value;
  }

  /**
   * Get entry metadata
   */
  getEntry(key: string): WorkspaceEntry | undefined {
    return this.data.get(key);
  }

  /**
   * List all keys
   */
  list(): string[] {
    return Array.from(this.data.keys());
  }

  /**
   * List keys by prefix
   */
  listByPrefix(prefix: string): string[] {
    return this.list().filter(k => k.startsWith(prefix));
  }

  /**
   * Delete a key
   */
  delete(key: string): boolean {
    return this.data.delete(key);
  }

  /**
   * Clear all data
   */
  clear(): void {
    this.data.clear();
  }

  /**
   * Get all entries as plain object.
   *
   * Every value is deep-cloned. The workspace is shared by all team members,
   * so handing out the live reference lets one agent's `result.data.tasks`
   * write corrupt the store every other member reads. A value that cannot be
   * cloned (a function, a proxy) falls back to the reference rather than
   * throwing away the whole snapshot.
   */
  toObject(): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    for (const [key, entry] of this.data) {
      try {
        obj[key] = structuredClone(entry.value);
      } catch {
        obj[key] = entry.value;
      }
    }
    return obj;
  }
}
