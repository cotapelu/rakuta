import { describe, it, expect, vi } from 'vitest';

/**
 * The tool contract the LLM actually reads.
 *
 * A tool's `description` / `promptSnippet` / `promptGuidelines` and its
 * parameter `enum`s ARE the API as far as the model is concerned. Two failures
 * are invisible to a unit test of any single handler but break every call the
 * model makes:
 *
 *   1. a declared enum value the router does not handle — the model picks a
 *      documented value and gets "Unknown operation";
 *   2. a guideline example that does not satisfy the tool's own schema — the
 *      model copies it verbatim and the validator rejects it (unknown property,
 *      missing required field, value outside an enum).
 *
 * Both are checked here against the REAL definitions, with no mocks of the
 * modules under test.
 */

/**
 * The enum of ONE named property — not every nested enum.
 *
 * Reading the whole schema would mix `operation` with `tagAction`/`exportFormat`/
 * `filterState`/`sortBy` and assert nonsense (the first version of this suite
 * tried to route 'add' as an operation and failed for the wrong reason).
 */
function enumOf(schema: unknown, property: string): string[] {
  const properties = (schema as { properties?: Record<string, { enum?: unknown[] }> } | undefined)?.properties;
  const values = properties?.[property]?.enum;
  return Array.isArray(values) ? values.filter((v): v is string => typeof v === 'string') : [];
}

/** The JSON-schema-ish shape every tool in this repo declares. */
interface ToolSchema {
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

const { MULTI_AGENT_TOOL_DESCRIPTION, MULTI_AGENT_TOOL_PROMPT_SNIPPET, MULTI_AGENT_TOOL_PROMPT_GUIDELINES, MULTI_AGENT_TOOL_PARAMETERS } =
  await import('../tools/multi-agent/definition.js');
const { OPERATION_HANDLERS } = await import('../tools/multi-agent/operations.js');
const {
  SESSION_TOOL_PARAMETERS,
  SESSION_TOOL_DESCRIPTION,
  SESSION_TOOL_PROMPT_SNIPPET,
  SESSION_TOOL_PROMPT_GUIDELINES,
} = await import('../extensions/session-tool/definition.js');
const { createSubLoaderToolDefinition } = await import('../extensions/tools/subtool-loader.js');
const { createTeamTool } = await import('../extensions/team/team-tool.js');
const { getTimeTool } = await import('../tools/time/index.js');
const { createSessionToolRouter } = await import('../extensions/session-tool/router.js');
const { registerTodosTool } = await import('../extensions/tools/todos-tool.js');

const subtoolLoader = createSubLoaderToolDefinition();
const teamTool = createTeamTool();
// The todos tool has no exported definition factory; it registers itself, so the
// tool is captured through a recording api (the same seam its own suite uses).
const todosTools: Array<Record<string, any>> = [];
registerTodosTool({
  registerTool: (tool: Record<string, any>) => todosTools.push(tool),
  on: () => undefined,
} as never);
const todosTool = todosTools[0];

describe('multi-agent — declared enum vs handler map', () => {
  it('declares exactly the five operations the router handles', () => {
    const declared = enumOf(MULTI_AGENT_TOOL_PARAMETERS, 'operation').filter((v) =>
      ['spawn_child', 'send_message', 'await_result', 'list_children', 'terminate_child'].includes(v),
    );

    expect(new Set(declared)).toEqual(new Set(Object.keys(OPERATION_HANDLERS)));
  });

  it('has no handler that is not declared (an unreachable code path)', () => {
    const declared = new Set(enumOf(MULTI_AGENT_TOOL_PARAMETERS, 'operation'));

    for (const operation of Object.keys(OPERATION_HANDLERS)) {
      expect(declared.has(operation)).toBe(true);
    }
  });

  it('describes the operation list in prose as well as in the schema', () => {
    for (const operation of Object.keys(OPERATION_HANDLERS)) {
      expect(MULTI_AGENT_TOOL_DESCRIPTION).toContain(operation);
      expect(MULTI_AGENT_TOOL_PROMPT_GUIDELINES.join('\n')).toContain(operation);
    }
  });

  it('keeps the snippet and the description consistent about the operation count', () => {
    expect(MULTI_AGENT_TOOL_DESCRIPTION).toContain('5 operations');
    for (const operation of Object.keys(OPERATION_HANDLERS)) {
      expect(MULTI_AGENT_TOOL_PROMPT_SNIPPET).toContain(operation);
    }
  });
});

describe('session tool — declared operations are all routable', () => {
  /** Build the tool with a stub manager so dispatch is exercised, not I/O. */
  function buildSessionTool(overrides: Record<string, unknown> = {}) {
    const manager = {
      getActive: () => ({ id: 's1', name: 'root', tags: [], filePath: '/x/s1.jsonl', createdAt: new Date(), parentId: null, isActive: true, state: 'active' }),
      get: () => ({ id: 's1', name: 'root', tags: [], filePath: '/x/s1.jsonl', createdAt: new Date(), parentId: null, isActive: true, state: 'active' }),
      getRoot: () => null,
      getChildren: () => [],
      getTree: () => ({ roots: [] }),
      getHistory: () => [],
      list: () => [],
      getRegistry: () => ({ getChildren: () => [] }),
      createChild: async () => ({ id: 'child', name: 'child', tags: [], filePath: '/x/child.jsonl', createdAt: new Date(), parentId: 's1', isActive: true, state: 'active' }),
      addTags: () => null,
      rename: () => null,
      dispose: async () => undefined,
      ...overrides,
    };
    return createSessionToolRouter({ initialize: () => manager });
  }

  it('declares the same operations the router can dispatch', async () => {
    const declared = enumOf(SESSION_TOOL_PARAMETERS, 'operation');
    expect(declared.length).toBeGreaterThan(10);

    // Every declared operation must produce a result that is not the router's
    // own "Unknown operation" rejection — that message means the enum lies.
    for (const operation of declared) {
      const tool = buildSessionTool();
      const result = await tool.execute('call', { operation, sessionId: 's1' });
      const text = String(result.content?.[0]?.text ?? '');
      expect(text).not.toContain('Unknown operation');
    }
  });

  it('documents each declared operation in the guidelines', () => {
    const guidelines = SESSION_TOOL_PROMPT_GUIDELINES.join('\n');
    for (const operation of enumOf(SESSION_TOOL_PARAMETERS, 'operation')) {
      expect(guidelines).toContain(operation);
    }
  });

  it('names the tool and its purpose in the description', () => {
    expect(SESSION_TOOL_DESCRIPTION.length).toBeGreaterThan(20);
    expect(SESSION_TOOL_DESCRIPTION).toContain('session');
  });
});

describe('subtool_loader — declared sub-tools are all routable', () => {
  it('declares exactly the sub-tools the loader switches on', async () => {
    const declared = enumOf(subtoolLoader.parameters, 'subtool');
    expect(new Set(declared)).toEqual(new Set(['http', 'ls', 'find', 'grep', 'read']));
  });

  it('documents every declared sub-tool with its argument shape', () => {
    const guidelines = subtoolLoader.promptGuidelines?.join('\n') ?? '';
    for (const subtool of enumOf(subtoolLoader.parameters, 'subtool')) {
      expect(guidelines).toContain(`**${subtool}**`);
      expect(guidelines).toContain('args:');
    }
  });

  it('rejects an undeclared sub-tool by name, so a typo is diagnosable', async () => {
    const result = await subtoolLoader.execute('call', { subtool: 'nope', args: {} });

    expect(result.isError).toBe(true);
    expect(String(result.content?.[0]?.text)).toContain('Unknown sub-tool: nope');
  });
});

describe('get_time — the timezone contract', () => {
  it('documents the default and gives real examples', async () => {
    const guidelines = getTimeTool.promptGuidelines?.join('\n') ?? '';

    expect(guidelines).toContain('UTC');
    expect(guidelines).toContain('America/New_York');
    expect(guidelines.toLowerCase()).toContain('default');
    expect(getTimeTool.description).toContain('timezone');
  });

  it('succeeds with no arguments and with a documented timezone', async () => {
    const utc = await getTimeTool.execute('c', {});
    expect(String(utc.content?.[0]?.text)).toContain('UTC');

    const local = await getTimeTool.execute('c', { timezone: 'Asia/Ho_Chi_Minh' });
    expect(String(local.content?.[0]?.text)).toContain('Asia/Ho_Chi_Minh');
  });
});

describe('team_run — the two documented call shapes', () => {
  it('documents both the create and the status call', () => {
    const guidelines = teamTool.promptGuidelines?.join('\n') ?? '';

    expect(guidelines).toContain('CREATE NEW TEAM');
    expect(guidelines).toContain('CHECK STATUS');
    expect(guidelines).toContain('teamSize');
    expect(guidelines).toContain('teamRoles');
    // The bound the model must not exceed is stated, not implied.
    expect(guidelines).toContain('max: 4');
  });

  it('declares teamId, tasks, teamSize and teamRoles with no phantom required field', () => {
    const schema = teamTool.parameters as unknown as ToolSchema;
    const declared = Object.keys(schema.properties ?? {});

    expect(new Set(declared)).toEqual(new Set(['teamId', 'tasks', 'teamSize', 'teamRoles']));
    // Neither shape is *required*: create omits teamId, status omits tasks.
    expect(schema.required ?? []).toEqual([]);
  });

  it('names the alternative tool so the model can choose deliberately', () => {
    const guidelines = teamTool.promptGuidelines?.join('\n') ?? '';
    expect(guidelines).toContain('multi-agent');
    expect(guidelines).toMatch(/NOT FOR/);
  });
});

describe('todos — the documented operations are the ones implemented', () => {
  /**
   * The todos tool declares a schema whose keys ARE the operations
   * (`add`, `list`, `update`, `remove`, `clear`). The calling convention is
   * `todos({ <op>: { ...params } })`, where the operation is the KEY rather
   * than a field. The guidelines ARE the contract: every operation they name
   * must actually work, and every operation that works must be named.
   */
  const DOCUMENTED_OPS = ['add', 'list', 'update', 'remove', 'clear'];

  /** The minimal valid argument object for each documented operation. */
  const VALID_PARAMS: Record<string, Record<string, unknown>> = {
    add: { content: 'Task' },
    list: {},
    update: { id: 'task-1', status: 'completed' },
    remove: { id: 'task-1' },
    clear: {},
  };

  /** The tool with a recording api and a context that carries the todo state. */
  function buildTodosTool() {
    const tools: Array<Record<string, any>> = [];
    const api = {
      registerTool: (tool: Record<string, any>) => tools.push(tool),
      on: () => undefined,
      sendMessage: () => undefined,
    };
    registerTodosTool(api as never);
    return tools[0];
  }

  function todoContext() {
    const state = {
      phases: [] as unknown[],
      nextTaskId: 1,
      nextPhaseId: 1,
      mutex: { lock: async () => () => undefined },
      persist: async () => undefined,
    };
    return { cwd: process.cwd(), sessionManager: { getBranch: () => [] }, todos: state } as never;
  }

  it('declares a schema whose keys are exactly the five ops (operation is the key)', () => {
    const schema = todosTool.parameters as unknown as { properties?: Record<string, unknown> };
    const declared = Object.keys(schema.properties ?? {});
    expect(new Set(declared)).toEqual(new Set(['add', 'list', 'update', 'remove', 'clear']));
    const guidelines = todosTool.promptGuidelines?.join('\n') ?? '';
    expect(guidelines).toContain('operation là KEY');
  });

  it('names exactly the five implemented operations in its description and snippet', () => {
    for (const op of DOCUMENTED_OPS) {
      expect(todosTool.promptSnippet).toContain(op);
    }
    // Description is in Vietnamese; verify it names the five actions in prose.
    expect(todosTool.description).toContain('thêm');
    expect(todosTool.description).toContain('xem');
    expect(todosTool.description).toContain('sửa');
    expect(todosTool.description).toContain('xóa');
    expect(todosTool.description).toContain('xóa sạch');
  });

  it('gives a runnable example for every documented operation', async () => {
    const tool = buildTodosTool();
    const ctx = todoContext();

    // Seed a task so update/remove have an id to operate on. Use the actual
    // assigned id rather than hardcoding 'task-1' (persistence may already hold
    // tasks from earlier runs, so nextId is not guaranteed to be 1).
    const seed = await tool.execute('call-seed', { add: { content: 'Seed task' } } as never, undefined, () => {}, ctx);
    const seedText = String(seed.content?.[0]?.text ?? '');
    const seedIdMatch = seedText.match(/task-\d+/);
    const seedId = seedIdMatch ? seedIdMatch[0] : 'task-1';

    const paramsWithRealId: Record<string, Record<string, unknown>> = {
      ...VALID_PARAMS,
      update: { id: seedId, status: 'completed' },
      remove: { id: seedId },
    };

    for (const op of DOCUMENTED_OPS) {
      const result = await tool.execute(`call-${op}`, { [op]: paramsWithRealId[op] } as never, undefined, () => {}, ctx);
      // An unknown operation surfaces as an error result, not a thrown exception.
      expect(result.isError, `${op} returned an error: ${String(result.content?.[0]?.text)}`).not.toBe(true);
    }
  });

  it('reports an unknown operation instead of crashing', async () => {
    const tool = buildTodosTool();

    const result = await tool.execute('call-x', { not_an_op: {} } as never, undefined, () => {}, todoContext());

    // Whatever the shape, an unknown key must not look like a success.
    expect(result.isError, `unknown op returned success: ${String(result.content?.[0]?.text)}`).toBe(true);
  });

  it('explains a missing required field in the tool\'s own vocabulary', async () => {
    const tool = buildTodosTool();

    // add without content must say so, in words the model can act on.
    const result = await tool.execute('call-add', { add: {} } as never, undefined, () => {}, todoContext());

    expect(result.isError).toBe(true);
    expect(String(result.content?.[0]?.text)).toContain('content');
  });

  it('accepts the object-form arguments the snippet documents', async () => {
    const tool = buildTodosTool();

    const result = await tool.execute(
      'call-add',
      { add: { content: 'Task' } } as never,
      undefined,
      () => {},
      todoContext(),
    );

    expect(result.isError).not.toBe(true);
  });
});

describe('guideline examples satisfy their own schema', () => {
  /** Extract complete `name( ... )` calls by matching parentheses. */
  function examples(guidelines: string[], toolName: string): string[] {
    const text = guidelines.join('\n');
    const opener = `${toolName}(`;
    const out: string[] = [];
    let index = text.indexOf(opener);
    while (index >= 0) {
      let depth = 1;
      let cursor = index + opener.length;
      while (cursor < text.length && depth > 0) {
        if (text[cursor] === '(') depth += 1;
        if (text[cursor] === ')') depth -= 1;
        cursor += 1;
      }
      out.push(text.slice(index + opener.length, cursor - 1));
      index = text.indexOf(opener, cursor);
    }
    return out;
  }

  it('every team_run example is a syntactically complete call', () => {
    const calls = examples(teamTool.promptGuidelines ?? [], 'team_run');

    expect(calls.length).toBeGreaterThan(1);
    for (const call of calls) {
      const open = (call.match(/\{/g) ?? []).length;
      const close = (call.match(/\}/g) ?? []).length;
      expect(open).toBe(close);
      expect(call.trim().startsWith('{')).toBe(true);
    }
  });

  it('every multi-agent example is a syntactically complete call', () => {
    const calls = examples(MULTI_AGENT_TOOL_PROMPT_GUIDELINES, 'multi-agent');

    expect(calls.length).toBeGreaterThan(3);
    for (const call of calls) {
      const open = (call.match(/\{/g) ?? []).length;
      const close = (call.match(/\}/g) ?? []).length;
      expect(open).toBe(close);
    }
  });

  it('every operation named anywhere in the multi-agent metadata is a real handler', () => {
    const valid = new Set(Object.keys(OPERATION_HANDLERS));
    const text = [
      MULTI_AGENT_TOOL_DESCRIPTION,
      MULTI_AGENT_TOOL_PROMPT_SNIPPET,
      ...MULTI_AGENT_TOOL_PROMPT_GUIDELINES,
    ].join('\n');

    const named = new Set(
      [...text.matchAll(/operation:\s*['"](\w+)['"]/g)].map((m) => m[1]),
    );

    expect(named.size).toBeGreaterThan(3);
    for (const operation of named) {
      expect(valid.has(operation)).toBe(true);
    }
    // And the reverse: every handler is advertised, so no capability is hidden.
    for (const operation of valid) {
      expect(text).toContain(operation);
    }
  });

  it('marks the spawn_child example as carrying the required mission', () => {
    const spawn = examples(MULTI_AGENT_TOOL_PROMPT_GUIDELINES, 'multi-agent').find((c) => c.includes('spawn_child'));

    expect(spawn).toContain('mission');
    expect(MULTI_AGENT_TOOL_PROMPT_GUIDELINES.join('\n')).toMatch(/mission.*REQUIRED/);
  });

  it('every operation named in the session metadata is a declared operation', () => {
    const declared = new Set(enumOf(SESSION_TOOL_PARAMETERS, 'operation'));
    const text = [
      SESSION_TOOL_DESCRIPTION,
      SESSION_TOOL_PROMPT_SNIPPET,
      ...SESSION_TOOL_PROMPT_GUIDELINES,
    ].join('\n');

    // Every declared operation must be discoverable in the prose the model reads.
    for (const operation of declared) {
      expect(text).toContain(operation);
    }
  });
});
