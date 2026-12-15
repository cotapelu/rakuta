import { describe, it, expect, vi } from 'vitest';
import { formatSession, countNodes, formatListOutput, renderTree } from '../utils.js';
import type { SessionMetadata, SessionTreeNode } from '../registry.js';
import type { MultiSessionManager } from '../manager.js';

function meta(overrides: Partial<SessionMetadata> = {}): SessionMetadata {
  return {
    id: 's1',
    filePath: '/sessions/s1.jsonl',
    parentId: null,
    createdAt: new Date('2026-01-02T03:04:05.000Z'),
    name: 'My Session',
    tags: [],
    state: 'active' as never,
    isActive: false,
    ...overrides,
  } as SessionMetadata;
}

/** Manager stub: the formatters only ask for the active session. */
function mgrWithActive(active?: SessionMetadata): MultiSessionManager {
  return { getActive: vi.fn(() => active) } as unknown as MultiSessionManager;
}

/** A tree node with the given children. */
function node(session: SessionMetadata, children: SessionTreeNode[] = []): SessionTreeNode {
  return { session, children } as SessionTreeNode;
}

describe('formatSession', () => {
  it('marks the active session and shows its name and tags', () => {
    const line = formatSession(meta({ isActive: true, tags: ['a', 'b'] }));

    expect(line).toContain('🟢');
    expect(line).toContain('"My Session"');
    expect(line).toContain('[a, b]');
    expect(line).toContain('s1.jsonl');
  });

  it('marks an inactive session and labels an unnamed one', () => {
    const line = formatSession(meta({ isActive: false, name: undefined }));

    expect(line).toContain('⚪');
    expect(line).toContain('(unnamed)');
    expect(line).not.toContain('[');
  });

  it('renders the file name only, never the whole path', () => {
    expect(formatSession(meta({ filePath: '/deep/nested/dir/x.jsonl' }))).toContain('(x.jsonl,');
  });
});

describe('countNodes', () => {
  it('counts a single node', () => {
    expect(countNodes(node(meta()))).toBe(1);
  });

  it('counts a whole subtree recursively', () => {
    const tree = node(meta(), [
      node(meta({ id: 'a' }), [node(meta({ id: 'a1' })), node(meta({ id: 'a2' }))]),
      node(meta({ id: 'b' })),
    ]);

    expect(countNodes(tree)).toBe(5);
  });

  it('counts an empty branch as zero', () => {
    expect(countNodes(node(meta(), []))).toBe(1);
  });
});

describe('formatListOutput', () => {
  it('reports the total and the active marker', () => {
    const active = meta({ id: 'active', isActive: true });
    const out = formatListOutput([meta(), active], mgrWithActive(active));

    expect(out).toContain('📋 Sessions (2 total, 1 active)');
    expect(out).toContain('🟢 active');
    expect(out).toContain('⚪ s1');
  });

  it('reports zero active when nothing is active', () => {
    expect(formatListOutput([meta()], mgrWithActive(undefined))).toContain('1 total, 0 active');
  });

  it('labels an unnamed session and shows at most three tags', () => {
    const out = formatListOutput([meta({ name: undefined, tags: ['a', 'b', 'c', 'd'] })], mgrWithActive(undefined));

    expect(out).toContain('(unnamed)');
    expect(out).toContain('[a, b, c]');
    // The fourth tag is dropped by the 3-tag cap (not merely reordered).
    expect(out).not.toContain('d]');
    expect(out).not.toContain(', d');
  });

  it('omits the tag block entirely when there are no tags', () => {
    const out = formatListOutput([meta()], mgrWithActive(undefined));

    expect(out).not.toContain('[');
  });

  it('renders the file name only', () => {
    expect(formatListOutput([meta({ filePath: '/a/b/c.jsonl' })], mgrWithActive(undefined))).toContain('(c.jsonl)');
  });
});

describe('renderTree', () => {
  it('renders an empty forest as no lines', () => {
    expect(renderTree([])).toEqual([]);
  });

  it('uses the last-child connector for the final root', () => {
    const lines = renderTree([node(meta({ id: 'only' }))]);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('└──');
    expect(lines[0]).toContain('⚪');
  });

  it('uses the branch connector for earlier roots', () => {
    const lines = renderTree([node(meta({ id: 'first' })), node(meta({ id: 'second' }))]);

    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('├──');
    expect(lines[1]).toContain('└──');
  });

  it('indents children under their parent', () => {
    const lines = renderTree([node(meta({ id: 'root' }), [node(meta({ id: 'child' }))])]);

    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('└──');
    expect(lines[1]).toContain('    └──');
  });

  it('keeps the vertical bar while a sibling branch is still open', () => {
    const tree = [
      node(meta({ id: 'root' }), [node(meta({ id: 'a' })), node(meta({ id: 'b' }))]),
      node(meta({ id: 'other' })),
    ];

    const lines = renderTree(tree);

    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain('│   ├──'); // first child of a non-last root
    expect(lines[2]).toContain('│   └──');
    expect(lines[3]).toContain('└──');
  });

  it('renders an unnamed session with its placeholder', () => {
    expect(renderTree([node(meta({ name: undefined }))])[0]).toContain('(unnamed)');
  });

  it('honours a caller-supplied prefix', () => {
    const lines = renderTree([node(meta())], 'ROOT> ');

    expect(lines[0]).toContain('ROOT> └──');
  });
});