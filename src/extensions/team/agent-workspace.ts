/**
 * AgentWorkspace encapsulates shared workspace operations for a team.
 * Provides thread-safe (via external lock) access to the SharedWorkspace.
 */
import type { SharedWorkspace } from "./workspace.js";

/** Facade over the shared workspace scoped to one agent team. */
export interface AgentWorkspace {
  clear(): void;
  set(key: string, value: unknown, owner: string): void;
  get(key: string): unknown;
  getEntry(key: string): { value: unknown; owner: string; timestamp: number } | undefined;
  list(): string[];
  listByPrefix(prefix: string): string[];
  delete(key: string): boolean;
  toObject(): Record<string, unknown>;
  readonly underlying: SharedWorkspace;
}

export function createAgentWorkspace(workspace: SharedWorkspace): AgentWorkspace {
  /**
   * Clears the entire workspace.
   */
  function clear(): void {
    workspace.clear();
  }

  /**
   * Writes a key-value pair to the shared workspace.
   * @param key - Workspace key.
   * @param value - Value to store.
   * @param owner - Agent ID that owns this write.
   */
  function set(key: string, value: unknown, owner: string): void {
    workspace.set(key, value, owner);
  }

  /**
   * Reads a value from the shared workspace.
   * @param key - Workspace key.
   * @returns The stored value, or undefined if not present.
   */
  function get(key: string): unknown {
    return workspace.get(key);
  }

  /**
   * Gets a full workspace entry (includes metadata).
   * @param key - Workspace key.
   * @returns Entry or undefined.
   */
  function getEntry(key: string): { value: unknown; owner: string; timestamp: number } | undefined {
    return workspace.getEntry(key);
  }

  /**
   * Lists all keys in the workspace.
   * @returns Array of keys.
   */
  function list(): string[] {
    return workspace.list();
  }

  /**
   * Lists keys with a specific prefix.
   * @param prefix - Prefix to filter by.
   * @returns Array of matching keys.
   */
  function listByPrefix(prefix: string): string[] {
    return workspace.listByPrefix(prefix);
  }

  /**
   * Deletes a key from the workspace.
   * @param key - Key to delete.
   * @returns True if key existed and was deleted.
   */
  function deleteKey(key: string): boolean {
    return workspace.delete(key);
  }

  /**
   * Returns the entire workspace as a plain object.
   * @returns Object mapping keys to values.
   */
  function toObject(): Record<string, unknown> {
    return workspace.toObject();
  }

  return {
    clear,
    set,
    get,
    getEntry,
    list,
    listByPrefix,
    delete: deleteKey,
    toObject,
    get underlying(): SharedWorkspace {
      return workspace;
    },
  };
}
