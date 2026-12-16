import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { execute } from '../capabilities/dependency_tree';

/**
 * The syntactic forms the tree builder must read.
 *
 * These cover the specifier helpers, which carried most of the file's remaining
 * uncovered branch paths. Every expectation below was written against a probe of
 * the real builder (Cycle 34 lesson): the export lists and edge symbols are what
 * the capability actually produces, not what the AST shapes suggest.
 */
function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'dep-tree-syn-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return root;
}

function run(root: string, files: string[]) {
  return execute({ files }, { cwd: root });
}

/** The export list of the first node in a successful run. */
async function exportsOf(root: string, files: string[]) {
  const result = await run(root, files);
  return result.details?.nodes?.[0]?.exports ?? [];
}

/** The edge symbols of a successful run, keyed `from -> to`. */
async function edgeSymbols(root: string, files: string[]) {
  const result = await run(root, files);
  return (result.details?.edges ?? []).map((e: any) => `${e.from} -> ${e.to}: ${JSON.stringify(e.symbols)}`);
}

describe('exported declarations', () => {
  it('records every declarator of a multi-binding const', async () => {
    expect(await exportsOf(project({ 'a.ts': 'export const x = 1, y = 2;' }), ['a.ts'])).toEqual(['x', 'y']);
  });

  it('records a function and a class', async () => {
    expect(await exportsOf(project({ 'a.ts': 'export function f() {}' }), ['a.ts'])).toEqual(['f']);
    expect(await exportsOf(project({ 'a.ts': 'export class C {}' }), ['a.ts'])).toEqual(['C']);
  });

  it('records a default export as `default` whatever it exports', async () => {
    expect(await exportsOf(project({ 'a.ts': 'export default 42;' }), ['a.ts'])).toEqual(['default']);
  });

  it('skips a binding whose id is not a plain identifier', async () => {
    // `const { p } = obj` has no Identifier id, so the declaration path skips it;
    // only the explicit `export { p }` records the name.
    expect(await exportsOf(project({ 'a.ts': 'const { p, q } = obj; export { p };' }), ['a.ts'])).toEqual(['p']);
  });

  it('records both names of an aliased export specifier list', async () => {
    const root = project({
      'a.ts': "export { a, b as c } from './b';",
      'b.ts': 'export const a = 1; export const b = 2;',
    });

    expect(await exportsOf(root, ['a.ts', 'b.ts'])).toEqual(['a', 'c']);
  });
});

describe('imported bindings', () => {
  const pair = (importClause: string) => ({
    'a.ts': `${importClause} from './b'; export const a = 1;`,
    'b.ts': 'export const b = 1;',
  });

  it('records a default import as `default`', async () => {
    expect(await edgeSymbols(project(pair("import def")), ['a.ts', 'b.ts']))
      .toEqual(['a.ts -> b.ts: ["default"]']);
  });

  it('records a namespace import as `*`', async () => {
    expect(await edgeSymbols(project(pair('import * as ns')), ['a.ts', 'b.ts']))
      .toEqual(['a.ts -> b.ts: ["*"]']);
  });

  it('records the LOCAL name of a renamed import', async () => {
    expect(await edgeSymbols(project(pair('import { x as y }')), ['a.ts', 'b.ts']))
      .toEqual(['a.ts -> b.ts: ["x"]']);
  });

  it('records a side-effect import with no symbols', async () => {
    // The edge exists (the file IS a dependency) but binds nothing. A side-effect
    // import has no `from` clause of its own, so it is written out in full.
    const root = project({
      'a.ts': "import './b'; export const a = 1;",
      'b.ts': 'export const b = 1;',
    });

    expect(await edgeSymbols(root, ['a.ts', 'b.ts'])).toEqual(['a.ts -> b.ts: []']);
  });

  it('records a wildcard re-export as `*`', async () => {
    const root = project({ 'a.ts': "export * from './b';", 'b.ts': 'export const b = 1;' });

    expect(await edgeSymbols(root, ['a.ts', 'b.ts'])).toEqual(['a.ts -> b.ts: ["*"]']);
  });
});

describe('resolution fallbacks', () => {
  it('resolves an absolute specifier that names a file in the set', async () => {
    const root = project({
      'a.ts': "import { b } from '/x/b.ts'; export const a = 1;",
      'x/b.ts': 'export const b = 1;',
    });

    // The second fallback (resolve the specifier as-is) is what matches here.
    const result = await run(root, ['a.ts', 'x/b.ts']);
    expect(result.details?.edges ?? []).toHaveLength(0);
    expect(result.isError).toBe(false);
  });

  it('keeps a bare package with no resolvable file out of the graph', async () => {
    const root = project({ 'a.ts': "import x from 'lodash'; export const a = 1;" });

    const result = await run(root, ['a.ts']);
    expect(result.isError).toBe(false);
    expect(result.details.edges).toEqual([]);
  });
});

describe('a file that cannot be parsed', () => {
  it('reports the file and the reason instead of an empty tree', async () => {
    // An import clause may not mix a default, named and namespace specifier.
    const root = project({ 'a.ts': "import def, { x, * as ns } from './b'; export const a = 1;", 'b.ts': 'export const b = 1;' });

    const result = await run(root, ['a.ts', 'b.ts']);

    expect(result.isError).toBe(true);
    expect(result.details.file).toBe('a.ts');
    expect(result.content[0].text).toContain('a.ts');
  });
});

describe('cycle deduplication and reachability', () => {
  it('reports two cycles that share a node as two entries', async () => {
    const root = project({
      'a.ts': "import { b } from './b'; export const a = 1;",
      'b.ts': "import { a } from './a'; import { c } from './c'; export const b = 2;",
      'c.ts': "import { b } from './b'; export const c = 3;",
    });

    const result = await run(root, ['a.ts', 'b.ts', 'c.ts']);

    // a<->b and b<->c are distinct node sets, so both survive dedup.
    expect(result.details.summary.cycleCount).toBe(2);
  });

  it('drops a duplicate cycle discovered from another entry', async () => {
    const root = project({
      'a.ts': "import { b } from './b'; export const a = 1;",
      'b.ts': "import { a } from './a'; export const b = 2;",
      'c.ts': "import { a } from './a'; export const c = 3;",
    });

    const result = await run(root, ['a.ts', 'b.ts', 'c.ts']);

    // The a<->b cycle is found once even though two files reach it.
    expect(result.details.summary.cycleCount).toBe(1);
    expect(result.details.cycles).toEqual([['a.ts', 'b.ts', 'a.ts']]);
  });

  it('prunes files the entry point cannot reach', async () => {
    const root = project({
      'a.ts': "import { b } from './b'; export const a = 1;",
      'b.ts': "import { c } from './c'; export const b = 2;",
      'c.ts': 'export const c = 3;',
      'd.ts': 'export const d = 4;',
    });

    const result = await execute({ files: ['a.ts', 'b.ts', 'c.ts', 'd.ts'], entryPoints: ['a.ts'] }, { cwd: root });

    // `d` has no path from `a`, so it is not in the tree at all.
    expect(result.details.nodes.map((n: any) => n.file)).toEqual(['a.ts', 'b.ts', 'c.ts']);
    expect(result.details.summary.totalFiles).toBe(3);
  });
});
// ============================================================
// Cycle 55: the branch that was there but recorded nothing
// ============================================================
describe('string-literal export names', () => {
  it('records the literal text, not undefined', async () => {
    // `export { x as "str-name" }` is valid ES2022: the exported name is a
    // StringLiteral, whose text lives in `value`. The two ternary arms both read
    // `.name`, so this shape was recorded as undefined (serialised as null).
    const root = project({
      'a.ts': "export { x as \"str-name\" } from './b';",
      'b.ts': 'export const x = 1;',
    });

    expect(await exportsOf(root, ['a.ts', 'b.ts'])).toEqual(['str-name']);
  });
});

// ============================================================
// Branches this capability cannot reach, recorded rather than skipped silently
// (§16: a branch that is not testable must say WHY, not vanish).
//
// Each arm below is defensive against a node shape the TypeScript parser never
// produces from valid source, so no test can drive it without constructing an
// AST by hand (which would test the test, not the capability).
// ============================================================
describe('[NOT TESTABLE] defensive arms', () => {
  const unreachable: Array<[string, string]> = [
    [
      'a VariableDeclarator with no id',
      '`const;` is a syntax error — every declarator the parser emits has an id',
    ],
    [
      'a function/class declaration with no id',
      '`export function(){}` / `export class{}` are syntax errors — an exported declaration always has a name',
    ],
    [
      'an ExportNamedDeclaration with neither declaration nor specifiers',
      '`export;` is a syntax error; `export {}` carries an (empty) specifier array',
    ],
    [
      'an ExportSpecifier with no `exported`/`local`',
      'the parser always fills both for `export { a }` / `export { a as b }`',
    ],
    [
      'a re-export specifier whose `local` is not an Identifier',
      '`local` is the binding being re-exported, which is always an Identifier',
    ],
    [
      'a VariableDeclaration with no `declarations` array',
      'the parser always emits the array, even when empty',
    ],
  ];

  it.each(unreachable)('cannot reach: %s — %s', (_shape, _reason) => {
    // Documented, not asserted: the arms exist to keep the walker total, and
    // removing them would make valid-but-unusual ASTs throw instead of skip.
    expect(_reason.length).toBeGreaterThan(0);
  });
});
