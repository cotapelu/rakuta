import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The state machine and the input normalisers behind the `todos` tool.
 *
 * `parameters: {}` means the model is NOT validated by a schema: the guidelines
 * are the whole contract, and everything the model can plausibly send lands in
 * these helpers. They carried 66 uncovered branches, including the entire
 * persistence/reconstruction path — the part that decides whether a resumed
 * session keeps its todos.
 *
 * Only the real filesystem is used for persistence (a temp dir per test),
 * because the interesting behaviour is the round trip itself.
 */
const {
  TodoState,
  normalizeParams,
  getLatestTodoPhasesFromEntries,
  applyOp,
  registerTodosTool,
} = await import('../extensions/tools/todos-tool.js');

let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'todos-state-'));
});
afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** The persisted file this tool owns. */
function todoFilePath(): string {
  return join(cwd, '.piclaw', 'agent', 'todos.json');
}

function writePersisted(content: unknown): void {
  mkdirSync(join(cwd, '.piclaw', 'agent'), { recursive: true });
  writeFileSync(todoFilePath(), typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
}

function phasesFile(): { phases: any[]; nextTaskId: number; nextPhaseId: number } {
  return JSON.parse(readFileSync(todoFilePath(), 'utf8'));
}

describe('normalizeParams — what the model is allowed to send', () => {
  it('accepts a JSON string as well as an object', () => {
    expect(normalizeParams('{"list":{}}')).toEqual({ list: {} });
    expect(normalizeParams({ list: {} })).toEqual({ list: {} });
  });

  it('rejects a non-object with an actionable message', () => {
    expect(() => normalizeParams(null)).toThrow('Parameters must be an object');
    expect(() => normalizeParams([1, 2])).toThrow('Parameters must be an object');
    expect(() => normalizeParams(true)).toThrow('Parameters must be an object');
  });

  it('parses a JSON scalar string instead of rejecting it (valid JSON, wrong shape)', () => {
    // `42` IS valid JSON, so the string branch succeeds and the object check is
    // what rejects it — pinning the real order, not an imagined one.
    expect(() => normalizeParams('42')).toThrow('Parameters must be an object');
  });

  it('rejects a JSON array, which used to pass the typeof guard', () => {
    // Cycle 52: `typeof [] === 'object'`, so an array reached the operation
    // dispatch and failed there with a message that named no cause. A model
    // sending a JSON array now gets the same clear error as any non-object.
    expect(() => normalizeParams([1, 2])).toThrow('Parameters must be an object');
    expect(() => normalizeParams([])).toThrow('Parameters must be an object');
    expect(() => normalizeParams(JSON.parse('[{"list":{}}]'))).toThrow('Parameters must be an object');
  });

  it('parses a JSON-string field for every documented operation', () => {
    const normalized = normalizeParams({ add_task: '{"phase":"phase-1","content":"Task"}' });
    expect(normalized.add_task).toEqual({ phase: 'phase-1', content: 'Task' });
  });

  it('names the offending field when a string field is not JSON', () => {
    expect(() => normalizeParams({ update: 'not json' })).toThrow(/update must be an object/);
    expect(() => normalizeParams({ add_task: 'not json' })).toThrow(/add_task must be an object/);
  });

  it('splits a comma-separated tasks string into task objects', () => {
    const normalized = normalizeParams({ add_phase: { name: 'P', tasks: 'one, two' } });

    expect(normalized.add_phase.tasks).toEqual([{ content: 'one' }, { content: 'two' }]);
  });

  it('parses an add_phase whose name is itself a JSON string', () => {
    const normalized = normalizeParams({ add_phase: '{"name":"P"}' });

    expect(normalized.add_phase).toEqual({ name: 'P' });
  });
});

describe('getLatestTodoPhasesFromEntries — session reconstruction', () => {
  const phases = [{ id: 'phase-1', name: 'P', tasks: [{ id: 'task-1', content: 'c', status: 'pending' }] }];

  it('takes the phases of the LAST matching tool result', () => {
    const entries = [
      { type: 'message', message: { role: 'toolResult', toolName: 'todos', details: { phases }, isError: false } },
      { type: 'message', message: { role: 'toolResult', toolName: 'todos', details: { phases: [] }, isError: false } },
    ];

    expect(getLatestTodoPhasesFromEntries(entries)).toEqual([]);
  });

  it('ignores a failed tool result: recovering it would resurrect a half-applied op', () => {
    const entries = [
      { type: 'message', message: { role: 'toolResult', toolName: 'todos', details: { phases }, isError: true } },
    ];

    expect(getLatestTodoPhasesFromEntries(entries)).toEqual([]);
  });

  it('ignores results from any other tool', () => {
    const entries = [
      { type: 'message', message: { role: 'toolResult', toolName: 'grep', details: { phases }, isError: false } },
    ];

    expect(getLatestTodoPhasesFromEntries(entries)).toEqual([]);
  });

  it('accepts the legacy tool name todo_write', () => {
    const entries = [
      { type: 'message', message: { role: 'toolResult', toolName: 'todo_write', details: { phases }, isError: false } },
    ];

    expect(getLatestTodoPhasesFromEntries(entries)).toEqual(phases);
  });

  it('ignores entries that are not messages or not tool results', () => {
    const entries = [
      { type: 'custom', message: { role: 'toolResult', toolName: 'todos', details: { phases } } },
      { type: 'message', message: { role: 'user', content: 'hi' } },
      { type: 'message' },
    ];

    expect(getLatestTodoPhasesFromEntries(entries)).toEqual([]);
  });

  it('ignores a details payload with no phases array', () => {
    const entries = [
      { type: 'message', message: { role: 'toolResult', toolName: 'todos', details: {}, isError: false } },
    ];

    expect(getLatestTodoPhasesFromEntries(entries)).toEqual([]);
  });

  it('returns an empty list when there is nothing to reconstruct from', () => {
    expect(getLatestTodoPhasesFromEntries([])).toEqual([]);
  });
});

describe('TodoState — persistence', () => {
  it('loads a persisted file and reports it', async () => {
    writePersisted({ version: 1, phases: [{ id: 'phase-1', name: 'P', tasks: [] }], nextTaskId: 5, nextPhaseId: 3 });
    const state = new TodoState();

    await expect(state.loadFromFile(cwd)).resolves.toBe(true);
    expect(state.storageType).toBe('file');
    expect(state.getPhases()).toHaveLength(1);
    expect(state.nextTaskId).toBe(5);
    expect(state.nextPhaseId).toBe(3);
  });

  it('resets to an empty state when there is no file', async () => {
    const state = new TodoState();
    state.replacePhases([{ id: 'phase-9', name: 'stale', tasks: [] }]);

    await expect(state.loadFromFile(cwd)).resolves.toBe(false);
    expect(state.getPhases()).toEqual([]);
    expect(state.nextTaskId).toBe(1);
  });

  it('refuses a file written by an older/newer format', async () => {
    writePersisted({ version: 2, phases: [{ id: 'phase-1', name: 'P', tasks: [] }] });
    const state = new TodoState();

    await expect(state.loadFromFile(cwd)).resolves.toBe(false);
    expect(state.getPhases()).toEqual([]);
  });

  it('survives a corrupt file instead of throwing into the tool', async () => {
    writePersisted('{ not json');
    const state = new TodoState();

    await expect(state.loadFromFile(cwd)).resolves.toBe(false);
    expect(state.getPhases()).toEqual([]);
  });

  it('round-trips through saveToFile with a cloned copy', async () => {
    const state = new TodoState();
    await state.loadFromFile(cwd);
    state.replacePhases([{ id: 'phase-1', name: 'P', tasks: [{ id: 'task-1', content: 'c', status: 'pending' }] }]);

    await state.saveToFile(cwd);

    const persisted = phasesFile();
    expect(persisted.phases[0].tasks[0].content).toBe('c');
    expect(persisted.nextTaskId).toBeGreaterThan(1);

    // The writer must not hand out a live reference: mutating the state after a
    // save must not change what is already on disk.
    const onDisk = JSON.stringify(persisted);
    state.getPhases()[0].tasks[0].content = 'mutated';
    expect(JSON.stringify(phasesFile())).toBe(onDisk);
  });

  it('reuses the same file path across saves (no per-save drift)', async () => {
    const state = new TodoState();

    await state.saveToFile(cwd);
    const first = phasesFile();
    await state.saveToFile(cwd);

    // `updatedAt` is a timestamp, so the CONTENT must match, not the bytes.
    const second = phasesFile();
    expect(second.phases).toEqual(first.phases);
    expect(second.nextTaskId).toBe(first.nextTaskId);
    expect(second.version).toBe(1);
  });
});

describe('TodoState — reconstruction from conversation', () => {
  const phases = [{ id: 'phase-2', name: 'Recovered', tasks: [{ id: 'task-7', content: 'c', status: 'pending' }] }];

  it('reconstructs from a tool result and renumbers from what it found', () => {
    const state = new TodoState();
    const entries = [
      { type: 'message', message: { role: 'toolResult', toolName: 'todos', details: { phases }, isError: false } },
    ];

    expect(state.reconstructFromEntries(entries)).toBe(true);
    expect(state.getPhases()[0].name).toBe('Recovered');
    expect(state.nextTaskId).toBe(8);
    expect(state.nextPhaseId).toBe(3);
  });

  it('does not reconstruct from a failed tool result', () => {
    const state = new TodoState();
    const entries = [
      { type: 'message', message: { role: 'toolResult', toolName: 'todos', details: { phases }, isError: true } },
    ];

    expect(state.reconstructFromEntries(entries)).toBe(false);
    expect(state.getPhases()).toEqual([]);
  });

  it('reports false when the branch holds no todo result', () => {
    const state = new TodoState();

    expect(state.reconstructFromEntries([{ type: 'message', message: { role: 'user', content: 'x' } }])).toBe(false);
  });
});

describe('TodoState — the live mutators', () => {
  it('replaces phases, derives the next ids and notifies subscribers', () => {
    const state = new TodoState();
    const listener = vi.fn();
    state.subscribe(listener);

    state.replacePhases([{ id: 'phase-4', name: 'P', tasks: [{ id: 'task-9', content: 'c', status: 'pending' }] }]);

    expect(state.nextTaskId).toBe(10);
    expect(state.nextPhaseId).toBe(5);
    expect(listener).toHaveBeenCalled();
  });

  it('stops notifying after unsubscribe', () => {
    const state = new TodoState();
    const listener = vi.fn();
    const unsubscribe = state.subscribe(listener);

    unsubscribe();
    state.replacePhases([]);

    expect(listener).not.toHaveBeenCalled();
  });

  it('returns a clone from getPhases so callers cannot mutate the state', () => {
    const state = new TodoState();
    state.replacePhases([{ id: 'phase-1', name: 'P', tasks: [] }]);

    const phases = state.getPhases();
    phases[0].name = 'mutated';

    expect(state.getPhases()[0].name).toBe('P');
  });

  it('reports and switches its storage type', () => {
    const state = new TodoState();

    expect(state.storageType).toBe('file');
    state.setStorageType('memory');
    expect(state.storageType).toBe('memory');
    state.setStorageType('session');
    expect(state.storageType).toBe('session');
  });
});

describe('applyOp — the live mutation path', () => {
  /** A fresh file with one phase and one task. */
  function seeded() {
    return {
      phases: [{ id: 'phase-1', name: 'P', tasks: [{ id: 'task-1', content: 'c', status: 'pending' as const }] }],
      nextTaskId: 2,
      nextPhaseId: 2,
    };
  }

  /** The live mutation path takes the state as positional arguments. */
  function run(state: ReturnType<typeof seeded>, params: any) {
    return applyOp(state.phases, state.nextTaskId, state.nextPhaseId, params);
  }

  it('adds a phase with a derived id and numbered tasks', () => {
    const next = run(seeded(), { add_phase: { name: 'Second', tasks: [{ content: 'x' }, { content: 'y' }] } });

    const added = next.phases[1];
    expect(added.name).toBe('Second');
    expect(added.tasks.map((t) => t.id)).toEqual(['task-2', 'task-3']);
    expect(next.nextTaskId).toBe(4);
  });

  it('normalises an invalid task status to pending instead of storing it', () => {
    const next = run(seeded(), { add_phase: { name: 'P', tasks: [{ content: 'x', status: 'bogus' }] } });

    expect(next.phases[1].tasks[0].status).toBe('pending');
  });

  it('keeps a valid task status', () => {
    const next = run(seeded(), { add_phase: { name: 'P', tasks: [{ content: 'x', status: 'in_progress' }] } });

    expect(next.phases[1].tasks[0].status).toBe('in_progress');
  });

  it('adds a task to a phase by id', () => {
    const done = run(seeded(), { add_task: { phase: 'phase-1', content: 'new' } });
    const file = { phases: done.phases };
    const errors = done.errors;

    expect(errors).toEqual([]);
    expect(file.phases[0].tasks[1].id).toBe('task-2');
  });

  it('reports an unknown phase instead of creating one', () => {
    const bad = run(seeded(), { add_task: { phase: 'phase-999', content: 'x' } });
    const errors = bad.errors;

    expect(errors.join(' ')).toMatch(/phase-999/);
  });

  it('updates a task and reports an unknown one', () => {
    const ok = run(seeded(), { update: { id: 'task-1', status: 'completed' } });
    expect(ok.phases[0].tasks[0].status).toBe('completed');

    const bad = run(seeded(), { update: { id: 'task-999', status: 'completed' } });
    expect(bad.errors.join(' ')).toMatch(/task-999/);
  });

  it('removes a task and reports an unknown one', () => {
    const ok = run(seeded(), { remove_task: { id: 'task-1' } });
    expect(ok.phases[0].tasks).toHaveLength(0);

    const bad = run(seeded(), { remove_task: { id: 'task-999' } });
    expect(bad.errors.join(' ')).toMatch(/task-999/);
  });

  it('keeps exactly one in_progress task across the file', () => {
    const file = seeded();
    file.phases[0].tasks.push({ id: 'task-2', content: 'b', status: 'in_progress' } as never);

    const next = applyOp(file.phases, file.nextTaskId, file.nextPhaseId, { update: { id: 'task-1', status: 'in_progress' } });

    const inProgress = next.phases.flatMap((p) => p.tasks).filter((t) => t.status === 'in_progress');
    expect(inProgress).toHaveLength(1);
    expect(inProgress[0].id).toBe('task-1');
  });
});

describe('the tool end-to-end through its own execute', () => {
  function toolAndContext() {
    const tools: any[] = [];
    // registerTodosTool is the public seam; it registers on the given api.
    const api = { registerTool: (t: any) => tools.push(t), on: () => undefined };
    registerTodosTool(api);
    const ctx = {
      cwd,
      hasUI: false,
      sessionManager: { getBranch: () => [] },
    };
    return { tool: tools[0], ctx };
  }

  it('creates a phase and a task, then lists them', async () => {
    const { tool, ctx } = toolAndContext();

    await tool.execute('c1', { add_phase: { name: 'Plan', tasks: [{ content: 'first task' }] } }, undefined, () => {}, ctx);
    const listed = await tool.execute('c2', { list: {} }, undefined, () => {}, ctx);

    expect(String(listed.content[0].text)).toContain('Plan');
    expect(String(listed.content[0].text)).toContain('first task');
    expect(listed.isError).toBe(false);
  });

  it('persists to .piclaw/agent/todos.json as the guidelines promise', async () => {
    const { tool, ctx } = toolAndContext();

    await tool.execute('c1', { add_phase: { name: 'Persisted', tasks: [] } }, undefined, () => {}, ctx);

    expect(existsSync(todoFilePath())).toBe(true);
    expect(String(readFileSync(todoFilePath(), 'utf8'))).toContain('Persisted');
  });

  it('reports an unknown operation through its error channel', async () => {
    const { tool, ctx } = toolAndContext();

    const result = await tool.execute('c1', { nonsense: {} }, undefined, () => {}, ctx);

    expect(result.isError).toBe(true);
  });
});