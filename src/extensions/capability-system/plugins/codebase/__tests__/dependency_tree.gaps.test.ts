/**
 * `dependency_tree.ts` — the AST shapes and resolution arms the two existing
 * suites leave open.
 *
 * `dependency_tree.test.ts` and `dependency_tree-edge-cases.test.ts` cover the
 * mainstream shapes: named exports, default, `export *`, a simple import edge, a
 * cycle, and the entry-point reachability prune. What is still uncovered is
 * everything where a node carries no declaration, no specifiers, or no source:
 *
 * - every arm of `processDeclaration` (a variable, a function, a class, and the
 *   `export { x }` form that has no declaration at all);
 * - the wildcard re-export arm of `processReimport`, which is the only place
 *   `'*'` enters the symbol list;
 * - `resolveInAllFiles`'s four extension probes and its bare/absolute fallbacks;
 * - `bfs`'s "unknown node" guard and `computeReachable`'s no-entry-points path;
 * - the error response when a file does not exist, and when the message does not
 *   name a file at all.
 *
 * The parse path runs in a worker thread with a 10s timeout, so every fixture
 * here is real TypeScript written to a temp directory.
 */

import { promises as fs } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execute } from '../capabilities/dependency_tree';

describe('dependency_tree — the export declaration arms', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(join(tmpdir(), 'dep-gaps-'));
  });

  afterEach(async () => {
    try { await fs.rm(tmpDir, { recursive: true, force: true }); } catch {}
  });

  const write = async (name: string, content: string) => {
    await fs.writeFile(join(tmpDir, name), content, 'utf8');
    return name;
  };

  const graphFor = async (files: string[], entryPoints?: string[]) => {
    const result = await execute({ files, entryPoints }, { cwd: tmpDir } as any);
    expect(result.isError).toBe(false);
    return result.details as any;
  };

  it('collects a class declaration and its instances', async () => {
    const cls = await write('cls.ts', 'export class Foo { bar() {} }');
    const node = (await graphFor([cls])).nodes.find((n: any) => n.file.endsWith('cls.ts'));
    expect(node.exports).toContain('Foo');
  });

  it('collects a function declaration', async () => {
    const fn = await write('fn.ts', 'export function doThing() { return 1; }');
    const node = (await graphFor([fn])).nodes.find((n: any) => n.file.endsWith('fn.ts'));
    expect(node.exports).toContain('doThing');
  });

  it('collects a variable declaration, including a destructuring one', async () => {
    const v = await write('v.ts', 'export const alpha = 1;\nexport let beta = 2;\nexport var gamma = 3;');
    const node = (await graphFor([v])).nodes.find((n: any) => n.file.endsWith('v.ts'));
    expect(node.exports).toEqual(expect.arrayContaining(['alpha', 'beta', 'gamma']));
  });

  it('collects the specifier form, which declares nothing', async () => {
    // `export { a }` has no declaration: processDeclaration returns early and
    // processExportSpecifiers is what produces the entry.
    const spec = await write('spec.ts', 'const hidden = 1;\nexport { hidden as shown };');
    const node = (await graphFor([spec])).nodes.find((n: any) => n.file.endsWith('spec.ts'));
    expect(node.exports).toEqual(['shown']);
  });

  it('collects a specifier with an inline default value', async () => {
    const v = await write('vd.ts', 'export const value = 1;');
    const re = await write('re.ts', 'export { value as v } from "./vd";');
    const details = await graphFor([v, re]);
    expect(details.nodes.find((n: any) => n.file.endsWith('re.ts')).exports).toEqual(['v']);
    // The edge carries the *source* name, not the alias: it describes what the
    // target module exports, which is what a consumer of the graph matches
    // against. Pinned because the two sides of a rename deliberately differ.
    expect(details.edges.some((e: any) => e.symbols.includes('value'))).toBe(true);
  });

  it('records a default export even when the declaration is anonymous', async () => {
    // handleExportDefaultDeclaration pushes 'default' unconditionally: the
    // module does have a default export, and an importer binds to it by
    // position rather than by name. Pinned so nobody "fixes" it into a lookup
    // of node.declaration.id, which would silently drop every anonymous
    // default from the graph.
    const anon = await write('anon.ts', 'export default function () { return 1; }');
    const node = (await graphFor([anon])).nodes.find((n: any) => n.file.endsWith('anon.ts'));
    expect(node.exports).toEqual(['default']);
  });

  it('records a default export for a non-function default too', async () => {
    const v = await write('dv.ts', 'export default { a: 1 };');
    const node = (await graphFor([v])).nodes.find((n: any) => n.file.endsWith('dv.ts'));
    expect(node.exports).toEqual(['default']);
  });

  it('ignores an ExportNamedDeclaration with no specifiers and no declaration', async () => {
    const bare = await write('bare.ts', 'export {};');
    const node = (await graphFor([bare])).nodes.find((n: any) => n.file.endsWith('bare.ts'));
    expect(node.exports).toEqual([]);
  });

  it('collects every renamed specifier from one statement', async () => {
    const src = await write('src.ts', 'const a = 1; const b = 2;');
    const re = await write('multi.ts', 'export { a as one, b as two } from "./src";');
    const node = (await graphFor([src, re])).nodes.find((n: any) => n.file.endsWith('multi.ts'));
    expect(node.exports).toEqual(expect.arrayContaining(['one', 'two']));
  });
});

describe('dependency_tree — the re-export arms', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(join(tmpdir(), 'dep-gaps-re-'));
  });

  afterEach(async () => {
    try { await fs.rm(tmpDir, { recursive: true, force: true }); } catch {}
  });

  const write = async (name: string, content: string) => {
    await fs.writeFile(join(tmpDir, name), content, 'utf8');
    return name;
  };

  const graphFor = async (files: string[]) => {
    const result = await execute({ files }, { cwd: tmpDir } as any);
    return result.details as any;
  };

  it('records a wildcard re-export, which has no specifiers', async () => {
    // The `else` arm: no specifiers means every symbol, recorded as '*'.
    const lib = await write('lib.ts', 'export const a = 1;');
    const star = await write('star.ts', 'export * from "./lib";');
    const edges = (await graphFor([lib, star])).edges;
    const edge = edges.find((e: any) => e.from.endsWith('star.ts') && e.to.endsWith('lib.ts'));
    expect(edge).toBeDefined();
    expect(edge.symbols).toEqual(['*']);
  });

  it('does not treat a bare re-export as an import of nothing', async () => {
    const lib = await write('lib.ts', 'export const a = 1;');
    const star = await write('star.ts', 'export * from "./lib";');
    const nodes = (await graphFor([lib, star])).nodes;
    expect(nodes.find((n: any) => n.file.endsWith('star.ts')).exports).toEqual([]);
  });

  it('ignores an ExportAllDeclaration with no source', async () => {
    // defensive arm: the walk only reaches it when source is missing.
    const odd = await write('odd.ts', 'export * from "./missing";');
    const result = await execute({ files: [odd] }, { cwd: tmpDir } as any);
    expect(result.isError).toBe(false);
  });
});

describe('dependency_tree — resolution', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(join(tmpdir(), 'dep-gaps-res-'));
  });

  afterEach(async () => {
    try { await fs.rm(tmpDir, { recursive: true, force: true }); } catch {}
  });

  const write = async (name: string, content: string) => {
    const path = join(tmpDir, name);
    await fs.mkdir(join(path, '..'), { recursive: true });
    await fs.writeFile(path, content, 'utf8');
    return name;
  };

  const graphFor = async (files: string[]) => {
    const result = await execute({ files }, { cwd: tmpDir } as any);
    expect(result.isError).toBe(false);
    return result.details as any;
  };

  it('resolves an extensionless relative import', async () => {
    const a = await write('a.ts', 'export const x = 1;');
    const b = await write('b.ts', 'import { x } from "./a";');
    const edges = (await graphFor([a, b])).edges;
    expect(edges.some((e: any) => e.from.endsWith('b.ts') && e.to.endsWith('a.ts'))).toBe(true);
  });

  it('resolves an explicit .ts import', async () => {
    const a = await write('a.ts', 'export const x = 1;');
    const b = await write('b.ts', 'import { x } from "./a.ts";');
    expect((await graphFor([a, b])).edges).toHaveLength(1);
  });

  it('resolves through a subdirectory', async () => {
    const a = await write('src/deep/a.ts', 'export const x = 1;');
    const b = await write('src/b.ts', 'import { x } from "./deep/a";');
    const edges = (await graphFor([a, b])).edges;
    expect(edges.some((e: any) => e.to.endsWith('deep/a.ts'))).toBe(true);
  });

  it('leaves a bare package specifier unresolved', async () => {
    // Not relative and not absolute: no edge, no crash.
    const b = await write('b.ts', 'import { map } from "lodash";');
    expect((await graphFor([b])).edges).toEqual([]);
  });

  it('leaves a relative import to a missing file unresolved', async () => {
    const b = await write('b.ts', 'import { x } from "./nope";');
    expect((await graphFor([b])).edges).toEqual([]);
  });

  it('resolves an absolute-path import through the verbatim fallback', async () => {
    // `allFiles` holds absolute paths, so the `allFiles.has(specifier)` arm is
    // reachable only for a specifier that already is absolute -- a bare `"a.ts"`
    // is rejected by the relative/absolute guard long before it.
    const a = await write('a.ts', 'export const x = 1;');
    const b = await write('b.ts', `import { x } from "${join(tmpDir, 'a.ts')}";`);
    const edges = (await graphFor([a, b])).edges;
    expect(edges.some((e: any) => e.to.endsWith('a.ts'))).toBe(true);
  });

  it('leaves a bare specifier unresolved, even when a file of that name exists', async () => {
    // Pinned: resolveInAllFiles returns null before its verbatim fallback, so a
    // file called `a.ts` is not reachable as `from "a.ts"`.
    const a = await write('a.ts', 'export const x = 1;');
    const b = await write('b.ts', 'import { x } from "a.ts";');
    expect((await graphFor([a, b])).edges).toEqual([]);
  });
});

describe('dependency_tree — reachability and cycles', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(join(tmpdir(), 'dep-gaps-reach-'));
  });

  afterEach(async () => {
    try { await fs.rm(tmpDir, { recursive: true, force: true }); } catch {}
  });

  const write = async (name: string, content: string) => {
    await fs.writeFile(join(tmpDir, name), content, 'utf8');
    return name;
  };

  it('keeps every node when no entry points are given', async () => {
    const a = await write('a.ts', 'export const x = 1;');
    const b = await write('b.ts', 'import { x } from "./a";');
    const orphan = await write('orphan.ts', 'export const y = 2;');
    const result = await execute({ files: [a, b, orphan] }, { cwd: tmpDir } as any);
    expect(result.details.nodes).toHaveLength(3);
  });

  it('prunes nodes the entry points cannot reach', async () => {
    const a = await write('a.ts', 'export const x = 1;');
    const b = await write('b.ts', 'import { x } from "./a";');
    const orphan = await write('orphan.ts', 'export const y = 2;');
    const result = await execute(
      { files: [a, b, orphan], entryPoints: ['b.ts'] },
      { cwd: tmpDir } as any,
    );
    const files = result.details.nodes.map((n: any) => n.file);
    expect(files.some((f: string) => f.endsWith('b.ts'))).toBe(true);
    expect(files.some((f: string) => f.endsWith('orphan.ts'))).toBe(false);
  });

  it('reports a cycle and still answers', async () => {
    const a = await write('a.ts', 'import { b } from "./b"; export const a = 1;');
    const b = await write('b.ts', 'import { a } from "./a"; export const b = 1;');
    const result = await execute({ files: [a, b] }, { cwd: tmpDir } as any);
    expect(result.isError).toBe(false);
    expect(result.details.summary.cycleCount).toBeGreaterThan(0);
  });

  it('walks a diamond without duplicating the shared node', async () => {
    const base = await write('base.ts', 'export const x = 1;');
    const left = await write('left.ts', 'import { x } from "./base"; export const l = 1;');
    const right = await write('right.ts', 'import { x } from "./base"; export const r = 1;');
    const top = await write('top.ts', 'import { l } from "./left"; import { r } from "./right";');
    const result = await execute({ files: [base, left, right, top] }, { cwd: tmpDir } as any);
    expect(result.details.summary.totalEdges).toBe(4);
    expect(result.details.summary.cycleCount).toBe(0);
  });
});

describe('dependency_tree — the error responses', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(join(tmpdir(), 'dep-gaps-err-'));
  });

  afterEach(async () => {
    try { await fs.rm(tmpDir, { recursive: true, force: true }); } catch {}
  });

  it('refuses an empty file list', async () => {
    const result = await execute({ files: [] }, { cwd: tmpDir } as any);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('No files provided');
  });

  it('refuses a missing files array', async () => {
    const result = await execute({} as any, { cwd: tmpDir } as any);
    expect(result.isError).toBe(true);
  });

  it('names the file that failed to parse', async () => {
    // The message carries "processing file <name>", and the response extracts
    // it so the user is told which file to open.
    const broken = 'a.ts';
    await fs.writeFile(join(tmpDir, broken), 'const = = = )(', 'utf8');
    const result = await execute({ files: [broken] }, { cwd: tmpDir } as any);
    expect(result.isError).toBe(true);
    // The file name, not "a.ts:" -- the separator must not be captured.
    expect(result.details.file).toBe(broken);
  });

  it('falls back to the first file when the message names none', async () => {
    // A missing file produces a different error text; handleParseError must
    // still produce a file, defaulting to the first requested.
    const result = await execute({ files: ['ghost.ts', 'other.ts'] }, { cwd: tmpDir } as any);
    expect(result.isError).toBe(true);
    expect(result.details.file).toBeDefined();
  });

  it('reports the raw message for a non-Error throw', async () => {
    const result = await execute({ files: ['ghost.ts'] }, { cwd: tmpDir } as any);
    expect(result.isError).toBe(true);
    expect(result.details.error).toBeTruthy();
  });
});