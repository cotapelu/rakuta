import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MultiSessionManager } from '../manager.js';
import type { AgentSessionRuntime } from '@earendil-works/pi-coding-agent';

/**
 * `MultiSessionManager` is the production singleton behind every session
 * operation. Its external surface is the `AgentSessionRuntime` (session file,
 * `newSession`, `switchSession`, `dispose`); the `SessionRegistry` and the
 * `Mutex` are the REAL ones, because the manager's job is to coordinate them.
 *
 * `persistPath` is left empty unless a test exercises persistence, so no test
 * touches the filesystem; the two tests that do spy on the registry's own
 * save/load methods instead of stubbing `fs`.
 */

/** A runtime stub that behaves like a session host: it owns the "current" file. */
function createRuntime(overrides: Record<string, unknown> = {}) {
  const state = { sessionFile: '/sessions/root.jsonl' };
  let childCounter = 0;
  const runtime = {
    session: state,
    // Creating a session moves the host to the new file — that is how the
    // manager learns which file the child got.
    newSession: vi.fn(async () => {
      childCounter += 1;
      state.sessionFile = `/sessions/child-${childCounter}.jsonl`;
      return {};
    }),
    switchSession: vi.fn(async () => {}),
    dispose: vi.fn(async () => {}),
    ...overrides,
  };
  return runtime as unknown as AgentSessionManager;
}

/** Convenience wrapper so the casts stay in one place. */
type AgentSessionManager = AgentSessionRuntime & Record<string, unknown>;

/** `createdAt` has millisecond resolution, so ordering needs a real gap. */
const tick = (ms = 2) => new Promise((resolve) => setTimeout(resolve, ms));

function build(options: Record<string, unknown> = {}, runtime = createRuntime()) {
  const mgr = new MultiSessionManager(runtime, options as never);
  return { mgr, runtime };
}

describe('construction', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('registers the runtime session as the root', () => {
    const { mgr } = build();

    const root = mgr.getRoot();
    expect(root).not.toBeNull();
    expect(root).toMatchObject({
      filePath: '/sessions/root.jsonl',
      name: 'parent',
      tags: ['root', 'parent'],
      parentId: null,
      isActive: true,
    });
    expect(mgr.getActive()?.id).toBe(root!.id);
  });

  it('exposes the runtime it was built with', () => {
    const runtime = createRuntime();
    const { mgr } = build({}, runtime);

    expect(mgr.getRuntime()).toBe(runtime);
  });

  it('treats an empty session file as a registration with no path', () => {
    const { mgr } = build({}, createRuntime({ session: { sessionFile: '' } }));

    expect(mgr.getRoot()?.filePath).toBe('');
  });

  it('does not throw when the persistence file cannot be read', () => {
    const registryProto = Object.getPrototypeOf(new (class X {})());
    void registryProto;
    const { mgr } = build({ persistPath: '/definitely/missing/sessions.json' });

    // The constructor fire-and-forgets the load with `.catch(() => {})`, so a
    // missing or corrupt file must not prevent the manager from being built.
    expect(mgr.getRoot()).not.toBeNull();
  });

  it('persists on child creation when a persist path is configured', async () => {
    const { mgr } = build({ persistPath: '/tmp/sessions.json' });
    const save = vi.spyOn(mgr.getRegistry(), 'saveToFile').mockResolvedValue(undefined);

    await mgr.createChild({ name: 'c1' });

    expect(save).toHaveBeenCalledWith('/tmp/sessions.json');
  });
});

describe('createChild', () => {
  it('creates a child, derives its id from the new session file and names it by count', async () => {
    const { mgr, runtime } = build();

    const child = await mgr.createChild({ tags: ['mine'] });

    expect(runtime.newSession).toHaveBeenCalledWith({ parentSession: '/sessions/root.jsonl' });
    expect(child).toMatchObject({ name: 'child-1', tags: ['mine', 'child'], parentId: mgr.getRoot()!.id });
    expect(mgr.getChildren()).toHaveLength(1);
  });

  it('honours an explicit name', async () => {
    const { mgr } = build();

    const child = await mgr.createChild({ name: 'Named' });

    expect(child.name).toBe('Named');
  });

  it('honours an explicit parent session', async () => {
    const { mgr } = build();
    const first = await mgr.createChild({ name: 'first' });

    const second = await mgr.createChild({ name: 'second', parentSession: first.id });

    expect(second.parentId).toBe(first.id);
  });

  it('rejects an empty parent session string (?? does not treat "" as absent)', async () => {
    const { mgr } = build();

    await expect(mgr.createChild({ parentSession: '' })).rejects.toThrow('No parent session available');
  });

  it('rejects creation once the session limit is reached', async () => {
    const { mgr } = build({ maxSessions: 2 });

    await mgr.createChild({ name: 'one' });
    await expect(mgr.createChild({ name: 'two' })).rejects.toThrow(
      'Max sessions limit (2) reached. Dispose old sessions before creating new ones.'
    );
  });

  it('rejects a cancelled session creation', async () => {
    const { mgr } = build({}, createRuntime({ newSession: vi.fn(async () => ({ cancelled: true })) }));

    await expect(mgr.createChild({})).rejects.toThrow('Session creation was cancelled');
  });

  it('does not register anything when creation is cancelled', async () => {
    const { mgr } = build({}, createRuntime({ newSession: vi.fn(async () => ({ cancelled: true })) }));

    await expect(mgr.createChild({})).rejects.toThrow();
    expect(mgr.getChildren()).toHaveLength(0);
  });

  it('leaves the NEW child active, mirroring the runtime that just moved to it', async () => {
    const { mgr } = build();
    const rootId = mgr.getRoot()!.id;

    const child = await mgr.createChild({ name: 'c1' });

    // `register()` deactivates the previous active session, so exactly one
    // session is active at any time — the invariant the rest of the manager
    // (switchTo, dispose, diagnostics) relies on.
    expect(mgr.getActive()?.id).toBe(child.id);
    expect(mgr.get(rootId)?.isActive).toBe(false);
    expect(mgr.getRoot()?.isActive).toBe(false);
  });

  it('nests each new child under the ACTIVE session when no parent is given', async () => {
    const { mgr } = build();
    const first = await mgr.createChild({ name: 'first' });
    const second = await mgr.createChild({ name: 'second' });

    // `resolveParentId` prefers the active session, and creating a child makes it
    // active — so consecutive `createChild()` calls build a CHAIN, not siblings.
    // Pinned because `getChildren()` (direct children of the root) therefore
    // holds only the first one, which is what `switchToChild(index)` walks.
    expect(second.parentId).toBe(first.id);
    expect(mgr.getChildren()).toHaveLength(1);
    expect(mgr.list({ includeDisposed: true })).toHaveLength(3);
  });

  it('attaches to the root when an explicit parent is given', async () => {
    const { mgr } = build();
    const rootId = mgr.getRoot()!.id;

    const a = await mgr.createChild({ name: 'a', parentSession: rootId });
    const b = await mgr.createChild({ name: 'b', parentSession: rootId });

    expect([a.parentId, b.parentId]).toEqual([rootId, rootId]);
    expect(mgr.getChildren()).toHaveLength(2);
  });

  it('serialises concurrent creations through the mutex', async () => {
    const { mgr, runtime } = build();
    let inFlight = 0;
    let maxInFlight = 0;
    let counter = 0;
    runtime.newSession = vi.fn(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      counter += 1;
      (runtime as unknown as { session: { sessionFile: string } }).session.sessionFile =
        `/sessions/child-${counter}.jsonl`;
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return {};
    });

    await Promise.all([mgr.createChild({}), mgr.createChild({}), mgr.createChild({})]);

    expect(maxInFlight).toBe(1);
    // Every concurrent call must land: the chain form is still three sessions.
    expect(mgr.list({ includeDisposed: true })).toHaveLength(4);
  });
});

describe('switching', () => {
  it('activates the target and asks the runtime to switch', async () => {
    const { mgr, runtime } = build();
    const child = await mgr.createChild({ name: 'c1' });

    await mgr.switchTo(mgr.getRoot()!.id);

    expect(runtime.switchSession).toHaveBeenCalledWith('/sessions/root.jsonl');
    expect(mgr.getActive()?.id).not.toBe(child.id);
  });

  it('refuses to switch to the session that is already active', async () => {
    const { mgr } = build();
    const child = await mgr.createChild({}); // child is active immediately

    await expect(mgr.switchTo(child.id)).rejects.toThrow('Already active on session: ');
  });

  it('refuses an unknown session', async () => {
    const { mgr } = build();

    await expect(mgr.switchTo('ghost')).rejects.toThrow('Session not found: ghost');
  });

  it('restores the previous active session when the runtime switch fails', async () => {
    const runtime = createRuntime({
      switchSession: vi.fn(async () => {
        throw new Error('runtime refused');
      }),
    });
    const { mgr } = build({}, runtime);
    const child = await mgr.createChild({ name: 'c1' });
    const rootId = mgr.getRoot()!.id;

    // The child is active right after creation, so the failing switch is the one
    // BACK to the root: the registry must not stay pointed at the failed target.
    await expect(mgr.switchTo(rootId)).rejects.toThrow('runtime refused');

    // Registry and runtime agree again — the invariant this guards.
    expect(mgr.getActive()?.id).toBe(child.id);
    expect(mgr.get(child.id)?.isActive).toBe(true);
    expect(mgr.getRoot()?.isActive).toBe(false);
  });

  it('switches to the root session', async () => {
    const { mgr, runtime } = build();
    await mgr.createChild({});
    runtime.switchSession.mockClear();

    await mgr.switchToParent();

    expect(runtime.switchSession).toHaveBeenCalledWith('/sessions/root.jsonl');
    expect(mgr.getActive()?.id).toBe(mgr.getRoot()!.id);
  });

  it('refuses switching to a child when there are none', async () => {
    const { mgr } = build();

    await expect(mgr.switchToChild(0)).rejects.toThrow('No child sessions available');
    await expect(mgr.switchToLastChild()).rejects.toThrow('No child sessions available');
  });

  it('resolves a child index against the most-recent-first order', async () => {
    const { mgr } = build();
    const rootId = mgr.getRoot()!.id;
    const first = await mgr.createChild({ name: 'first', parentSession: rootId });
    await tick();
    const second = await mgr.createChild({ name: 'second', parentSession: rootId });
    await mgr.switchToParent(); // move off the newest child first

    await mgr.switchToChild(0);
    expect(mgr.getActive()?.id).toBe(second.id);

    await mgr.switchToParent();
    await mgr.switchToChild(1);
    expect(mgr.getActive()?.id).toBe(first.id);
  });

  it('rejects an out-of-range child index', async () => {
    const { mgr } = build();
    await mgr.createChild({});

    await expect(mgr.switchToChild(5)).rejects.toThrow('Child index out of range: 5');
    await expect(mgr.switchToChild(-1)).rejects.toThrow('Child index out of range: -1');
  });

  it('accepts a child id directly', async () => {
    const { mgr } = build();
    const child = await mgr.createChild({});
    await mgr.switchToParent();

    await mgr.switchToChild(child.id);

    expect(mgr.getActive()?.id).toBe(child.id);
  });

  it('switches to the most recently created child', async () => {
    const { mgr } = build();
    const rootId = mgr.getRoot()!.id;
    await mgr.createChild({ name: 'first', parentSession: rootId });
    await tick();
    const second = await mgr.createChild({ name: 'second', parentSession: rootId });
    await mgr.switchToParent();

    await mgr.switchToLastChild();

    expect(mgr.getActive()?.id).toBe(second.id);
  });
});

describe('dispose', () => {
  it('refuses when there is nothing to dispose', async () => {
    const { mgr } = build();
    vi.spyOn(mgr.getRegistry(), 'getActive').mockReturnValue(null);

    await expect(mgr.dispose()).rejects.toThrow('No session specified and no active session');
  });

  it('refuses an unknown session', async () => {
    const { mgr } = build();

    await expect(mgr.dispose('ghost')).rejects.toThrow('Session not found: ghost');
  });

  it('unregisters an inactive session without touching the runtime', async () => {
    const { mgr, runtime } = build();
    const child = await mgr.createChild({});

    await mgr.dispose(child.id);

    expect(mgr.get(child.id)).toBeNull();
    expect(runtime.dispose).not.toHaveBeenCalled();
  });

  it('switches back to the root before disposing the active child', async () => {
    const { mgr, runtime } = build();
    const child = await mgr.createChild({}); // the child is the active one
    runtime.switchSession.mockClear();

    await mgr.dispose(child.id);

    expect(runtime.switchSession).toHaveBeenCalledWith('/sessions/root.jsonl');
    expect(mgr.getActive()?.id).toBe(mgr.getRoot()!.id);
  });

  it('refuses to dispose the root session without disposing the runtime', async () => {
    const { mgr } = build();

    await expect(mgr.dispose(mgr.getRoot()!.id)).rejects.toThrow(
      'Cannot dispose parent session without disposing runtime. Set disposeRuntime=true if intended.'
    );
  });

  it('disposes the runtime and clears the registry when asked', async () => {
    const { mgr, runtime } = build();
    const child = await mgr.createChild({});

    await mgr.dispose(mgr.getRoot()!.id, true);

    expect(runtime.dispose).toHaveBeenCalledTimes(1);
    expect(mgr.get(child.id)).toBeNull();
    expect(mgr.getRoot()).toBeNull();
    expect(mgr.list({ includeDisposed: true })).toHaveLength(0);
  });

  it('disposes an arbitrary inactive session by id', async () => {
    const { mgr } = build();
    const a = await mgr.createChild({ name: 'a' });
    const b = await mgr.createChild({ name: 'b' });

    await mgr.dispose(a.id);

    expect(mgr.get(a.id)).toBeNull();
    expect(mgr.get(b.id)).not.toBeNull();
  });
});

describe('metadata operations', () => {
  it('renames a session', () => {
    const { mgr } = build();
    const rootId = mgr.getRoot()!.id;

    expect(mgr.rename(rootId, 'Renamed')?.name).toBe('Renamed');
    expect(mgr.get(rootId)?.name).toBe('Renamed');
  });

  it('renaming an unknown session returns null', () => {
    const { mgr } = build();

    expect(mgr.rename('ghost', 'x')).toBeNull();
  });

  it('adds tags and deduplicates', async () => {
    const { mgr } = build();
    const child = await mgr.createChild({ tags: ['child', 'dup'] });

    mgr.addTags(child.id, 'dup', 'new');

    // `createChild` appends 'child' to whatever was passed, so the starting set
    // is ['child','dup'] here; addTags dedupes into insertion order.
    expect(mgr.get(child.id)?.tags).toEqual(['child', 'dup', 'new']);
  });

  it('adding tags to an unknown session returns null', () => {
    const { mgr } = build();

    expect(mgr.addTags('ghost', 'x')).toBeNull();
  });

  it('removes only the requested tags', async () => {
    const { mgr } = build();
    const child = await mgr.createChild({ tags: ['a', 'b'] });

    mgr.removeTags(child.id, 'a');

    expect(mgr.get(child.id)?.tags).toEqual(['b', 'child']);
  });

  it('removing tags from an unknown session returns null', () => {
    const { mgr } = build();

    expect(mgr.removeTags('ghost', 'x')).toBeNull();
  });
});

describe('read-only views', () => {
  it('lists sessions and hides disposed ones by default', async () => {
    const { mgr } = build();
    const child = await mgr.createChild({});

    expect(mgr.list()).toHaveLength(2);
    await mgr.dispose(child.id);
    expect(mgr.list()).toHaveLength(1);
    expect(mgr.list({ includeDisposed: true })).toHaveLength(2);
  });

  it('finds a session by its file path', async () => {
    const { mgr } = build();

    expect(mgr.findByFilePath('/sessions/root.jsonl')?.name).toBe('parent');
    expect(mgr.findByFilePath('/nope.jsonl')).toBeNull();
  });

  it('reads the history with and without a limit', async () => {
    const { mgr } = build();
    const child = await mgr.createChild({});
    await mgr.switchToParent();
    await mgr.dispose(child.id);

    expect(mgr.getHistory().length).toBeGreaterThan(0);
    expect(mgr.getHistory(1)).toHaveLength(1);
  });

  it('builds a tree rooted at the root session', async () => {
    const { mgr } = build();
    const child = await mgr.createChild({});

    const tree = mgr.getTree();

    expect(tree.roots).toHaveLength(1);
    expect(tree.roots[0].session.id).toBe(mgr.getRoot()!.id);
    expect(tree.roots[0].children[0].session.id).toBe(child.id);
  });
});

describe('diagnostics and export', () => {
  it('reports the session counts without a cleanup block before any cleanup', async () => {
    const { mgr } = build();
    const child = await mgr.createChild({});

    const diagnostics = mgr.getDiagnostics();

    expect(diagnostics).toMatchObject({
      totalSessions: 2,
      // The newest child is the active one (see the createChild invariant).
      activeSessionId: child.id,
      rootSessionId: mgr.getRoot()!.id,
      childCount: 1,
      disposedCount: 0,
    });
    expect(diagnostics.cleanup).toBeUndefined();
  });

  it('adds the cleanup block after a recorded cleanup', async () => {
    const { mgr } = build();
    await mgr.dispose((await mgr.createChild({})).id);

    mgr.recordCleanup(3);

    expect(mgr.getDiagnostics().cleanup).toMatchObject({ operations: 1, totalCleaned: 3 });
    expect(mgr.getDiagnostics().cleanup?.lastCleanup).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('accumulates cleanup statistics', () => {
    const { mgr } = build();

    mgr.recordCleanup(2);
    mgr.recordCleanup(3);

    expect(mgr.getDiagnostics().cleanup).toMatchObject({ operations: 2, totalCleaned: 5 });
  });

  it('exports the registry snapshot with ISO timestamps', async () => {
    const { mgr } = build();
    const child = await mgr.createChild({ name: 'c1' });

    const snapshot = mgr.exportMetadata() as { sessions: any[]; rootSessionId: string | null };

    expect(snapshot.rootSessionId).toBe(mgr.getRoot()!.id);
    expect(snapshot.sessions).toHaveLength(2);
    // Located by id, not by index: `list()` sorts by createdAt DESC and the two
    // sessions are created in the same millisecond, so the order is a tie-break
    // artefact rather than a contract (tracked in docs/TODO.md).
    const exported = snapshot.sessions.find((s) => s.id === child.id);
    expect(exported).toMatchObject({ name: 'c1', isActive: true });
    expect(exported.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe('clearAll (documented limitation, not a fix)', () => {
  it('always stops at the root, which needs the runtime to be disposed', async () => {
    const { mgr } = build();
    await mgr.createChild({});

    // The root is protected by the same guard as `dispose(root)`, so a full
    // clear is impossible without `disposeRuntime`. Pinned deliberately: whether
    // `clearAll` SHOULD also drop the root (and the runtime with it) is a product
    // decision tracked in docs/TODO.md — this test records what the code does
    // today so any change has to be deliberate.
    await expect(mgr.clearAll()).rejects.toThrow('Cannot dispose parent session');

    expect(mgr.getRoot()).not.toBeNull();
  });

  it('leaves the registry usable after the abort', async () => {
    const { mgr } = build();
    await mgr.createChild({});

    await expect(mgr.clearAll()).rejects.toThrow();

    expect(mgr.list().length).toBeGreaterThan(0);
    expect(mgr.getActive()).not.toBeNull();
  });
});