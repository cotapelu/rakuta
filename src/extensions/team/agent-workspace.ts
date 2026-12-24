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

function makeClear(workspace: SharedWorkspace): () => void {
  return () => workspace.clear();
}

function makeSet(workspace: SharedWorkspace): (key: string, value: unknown, owner: string) => void {
  return (key: string, value: unknown, owner: string): void => {
    workspace.set(key, value, owner);
  };
}

function makeGet(workspace: SharedWorkspace): (key: string) => unknown {
  return (key: string): unknown => workspace.get(key);
}

function makeGetEntry(workspace: SharedWorkspace): (key: string) => { value: unknown; owner: string; timestamp: number } | undefined {
  return (key: string): { value: unknown; owner: string; timestamp: number } | undefined => workspace.getEntry(key);
}

function makeList(workspace: SharedWorkspace): () => string[] {
  return (): string[] => workspace.list();
}

function makeListByPrefix(workspace: SharedWorkspace): (prefix: string) => string[] {
  return (prefix: string): string[] => workspace.listByPrefix(prefix);
}

function makeDeleteKey(workspace: SharedWorkspace): (key: string) => boolean {
  return (key: string): boolean => workspace.delete(key);
}

function makeToObject(workspace: SharedWorkspace): () => Record<string, unknown> {
  return (): Record<string, unknown> => workspace.toObject();
}

/** Create an AgentWorkspace facade over the given shared workspace. */
export function createAgentWorkspace(workspace: SharedWorkspace): AgentWorkspace {
  const clear = makeClear(workspace);
  const set = makeSet(workspace);
  const get = makeGet(workspace);
  const getEntry = makeGetEntry(workspace);
  const list = makeList(workspace);
  const listByPrefix = makeListByPrefix(workspace);
  const deleteKey = makeDeleteKey(workspace);
  const toObject = makeToObject(workspace);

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
