import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execute } from '../capabilities/dependency_tree';

/**
 * Specifier resolution and cycle detection.
 *
 * The resolution cases were written against a probe of the real resolver, which
 * exposed a defect worth its own test: a TypeScript file imports its sibling as
 * `./b.js` (the convention Node's ESM resolution requires), and the resolver —
 * which only ever APPENDED an extension — could not express that, so every such
 * import was dropped. Run against this repository the tree came out with
 * `totalEdges: 0` while the sources carry 233 `.js` specifiers.
 */
let dir: string;

/** Write a set of files into a fresh temp project and return its path. */
function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'dep-tree-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return root;
}

function run(root: string, files: string[], entryPoints?: string[]) {
  return execute({ files, entryPoints }, { cwd: root });
}

/** The edge keys of a successful run, as `from -> to`. */
async function edges(root: string, files: string[]): Promise<string[]> {
  const result = await run(root, files);
  return (result.details?.edges ?? []).map((e: any) => `${e.from} -> ${e.to}`);
}

describe('specifier resolution', () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dep-tree-res-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('resolves an extension-less relative specifier', async () => {
    const root = project({ 'a.ts': "import { b } from './b'; export const a = 1;", 'b.ts': 'export const b = 2;' });

    expect(await edges(root, ['a.ts', 'b.ts'])).toEqual(['a.ts -> b.ts']);
  });

  it('resolves a .js specifier to the .ts file on disk (the TypeScript convention)', async () => {
    // Cycle 54: this produced NO edge — a whole TypeScript tree came out empty.
    const root = project({ 'a.ts': "import { b } from './b.js'; export const a = 1;", 'b.ts': 'export const b = 2;' });

    expect(await edges(root, ['a.ts', 'b.ts'])).toEqual(['a.ts -> b.ts']);
  });

  it('resolves a .jsx specifier to the .tsx file on disk', async () => {
    const root = project({
      'c.tsx': "import { d } from './d.jsx'; export const c = 1;",
      'd.tsx': 'export const d = 1;',
    });

    expect(await edges(root, ['c.tsx', 'd.tsx'])).toEqual(['c.tsx -> d.tsx']);
  });

  it('still resolves a real .js file when one exists', async () => {
    const root = project({
      'a.ts': "import { b } from './b.js'; export const a = 1;",
      'b.js': 'export const b = 2;',
    });

    // The literal file wins over the extension swap.
    expect(await edges(root, ['a.ts', 'b.js'])).toEqual(['a.ts -> b.js']);
  });

  it('resolves a specifier through a subdirectory', async () => {
    const root = project({
      'src/a.ts': "import { b } from './nested/b'; export const a = 1;",
      'src/nested/b.ts': 'export const b = 2;',
    });

    expect(await edges(root, ['src/a.ts', 'src/nested/b.ts'])).toEqual(['src/a.ts -> src/nested/b.ts']);
  });

  it('resolves a parent-directory specifier', async () => {
    const root = project({
      'src/deep/a.ts': "import { b } from '../b'; export const a = 1;",
      'src/b.ts': 'export const b = 2;',
    });

    expect(await edges(root, ['src/deep/a.ts', 'src/b.ts'])).toEqual(['src/deep/a.ts -> src/b.ts']);
  });

  it('drops a bare package specifier (nothing on disk to resolve to)', async () => {
    const root = project({ 'a.ts': "import x from 'lodash'; export const a = 1;" });

    expect(await edges(root, ['a.ts'])).toEqual([]);
  });

  it('drops a relative specifier whose target is not in the file set', async () => {
    const root = project({ 'a.ts': "import { b } from './missing'; export const a = 1;" });

    expect(await edges(root, ['a.ts'])).toEqual([]);
  });
});

describe('re-exports', () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dep-tree-re-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('records an edge for a wildcard re-export', async () => {
    const root = project({ 'a.ts': "export * from './b';", 'b.ts': 'export const b = 2;' });

    expect(await edges(root, ['a.ts', 'b.ts'])).toEqual(['a.ts -> b.ts']);
  });

  it('records an edge for a named re-export', async () => {
    const root = project({ 'a.ts': "export { b } from './b';", 'b.ts': 'export const b = 2;' });

    expect(await edges(root, ['a.ts', 'b.ts'])).toEqual(['a.ts -> b.ts']);
  });

  it('resolves a re-export that uses the .js convention', async () => {
    const root = project({ 'a.ts': "export * from './b.js';", 'b.ts': 'export const b = 2;' });

    expect(await edges(root, ['a.ts', 'b.ts'])).toEqual(['a.ts -> b.ts']);
  });
});

describe('cycle detection', () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dep-tree-cyc-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('reports a two-node cycle, closed by its start', async () => {
    const root = project({
      'a.ts': "import { b } from './b'; export const a = 1;",
      'b.ts': "import { a } from './a'; export const b = 2;",
    });

    const result = await run(root, ['a.ts', 'b.ts']);

    expect(result.details.cycles).toEqual([['a.ts', 'b.ts', 'a.ts']]);
    expect(result.details.summary).toMatchObject({ cycleCount: 1, totalEdges: 2 });
  });

  it('reports a three-node ring', async () => {
    const root = project({
      'a.ts': "import { b } from './b'; export const a = 1;",
      'b.ts': "import { c } from './c'; export const b = 2;",
      'c.ts': "import { a } from './a'; export const c = 3;",
    });

    const result = await run(root, ['a.ts', 'b.ts', 'c.ts']);

    expect(result.details.cycles).toEqual([['a.ts', 'b.ts', 'c.ts', 'a.ts']]);
  });

  it('reports a self-import as a cycle of one node', async () => {
    const root = project({ 'a.ts': "import { x } from './a'; export const y = 1;" });

    const result = await run(root, ['a.ts']);

    expect(result.details.cycles).toEqual([['a.ts', 'a.ts']]);
  });

  it('finds nothing in an acyclic tree', async () => {
    const root = project({
      'a.ts': "import { b } from './b'; export const a = 1;",
      'b.ts': "import { c } from './c'; export const b = 2;",
      'c.ts': 'export const c = 3;',
    });

    const result = await run(root, ['a.ts', 'b.ts', 'c.ts']);

    expect(result.details.cycles).toEqual([]);
    expect(result.details.summary.cycleCount).toBe(0);
  });

  it('finds a cycle built with .js specifiers too', async () => {
    // Before Cycle 54 neither edge existed, so no cycle could be reported.
    const root = project({
      'a.ts': "import { b } from './b.js'; export const a = 1;",
      'b.ts': "import { a } from './a.js'; export const b = 2;",
    });

    const result = await run(root, ['a.ts', 'b.ts']);

    expect(result.details.cycles).toEqual([['a.ts', 'b.ts', 'a.ts']]);
  });

  it('reports each distinct cycle once, not once per entry point', async () => {
    const root = project({
      'a.ts': "import { b } from './b'; export const a = 1;",
      'b.ts': "import { a } from './a'; export const b = 2;",
      'c.ts': "import { a } from './a'; export const c = 3;",
    });

    const result = await run(root, ['a.ts', 'b.ts', 'c.ts']);

    expect(result.details.summary.cycleCount).toBe(1);
  });
});

describe('entry points and failures', () => {
  it('prunes the tree to what the entry points reach', async () => {
    const root = project({
      'a.ts': "import { b } from './b'; export const a = 1;",
      'b.ts': "import { c } from './c'; export const b = 2;",
      'c.ts': 'export const c = 3;',
    });

    const result = await run(root, ['a.ts', 'b.ts', 'c.ts'], ['b.ts']);

    // Only b and c remain reachable from the entry point.
    expect(result.details.summary.totalFiles).toBe(2);
    expect(result.details.nodes.map((n: any) => n.file)).toEqual(['b.ts', 'c.ts']);
  });

  it('treats files with no incoming imports as entries when none are given', async () => {
    const root = project({
      'a.ts': "import { b } from './b'; export const a = 1;",
      'b.ts': 'export const b = 2;',
    });

    const result = await run(root, ['a.ts', 'b.ts']);

    expect(result.details.summary.totalFiles).toBe(2);
  });

  it('rejects an empty file list with a readable message', async () => {
    const root = project({ 'a.ts': 'export const a = 1;' });

    const result = await run(root, []);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('No files provided');
    expect(result.details.error).toBe('files required');
  });

  it('names the file that could not be read', async () => {
    const root = project({ 'a.ts': 'export const a = 1;' });

    const result = await run(root, ['nope.ts']);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('nope.ts');
    expect(result.details.file).toBe('nope.ts');
  });
});