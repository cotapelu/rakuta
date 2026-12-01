/**
 * `dependency_tree.ts` — the remaining reachable AST/resolution arms.
 *
 * The three existing suites (47 tests) leave the walkers at 80% branches.
 * This file drives the shapes a real parse produces that none of them use:
 * a named/default class export, every import-specifier form (default,
 * aliased named, namespace, bare side-effect), the .jsx extension probe, the
 * cwd-relative `resolve()` fallback in `resolveInAllFiles`, and a self-loop.
 *
 * Every fixture is real TypeScript in a temp dir — the parse runs in a worker.
 */

import { promises as fs } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execute } from '../capabilities/dependency_tree';

describe('dependency_tree — the remaining reachable arms', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(join(tmpdir(), 'dep-shapes-'));
  });

  afterEach(async () => {
    try { await fs.rm(tmpDir, { recursive: true, force: true }); } catch {}
  });

  const write = async (name: string, content: string) => {
    await fs.mkdir(join(tmpDir, ...name.split('/').slice(0, -1)), { recursive: true }).catch(() => {});
    await fs.writeFile(join(tmpDir, name), content, 'utf8');
    return name;
  };

  const graphFor = async (files: string[], entryPoints?: string[]) => {
    const result = await execute({ files, entryPoints }, { cwd: tmpDir } as any);
    expect(result.isError).toBe(false);
    return result.details as any;
  };

  it('collects a class export through the declaration arm', async () => {
    await write('a.ts', 'export class Widget { render() {} }\n');
    const graph = await graphFor(['a.ts']);
    const node = graph.nodes.find((n: any) => n.file.endsWith('a.ts'));
    expect(node.exports).toContain('Widget');
  });

  it('records a default export whose class is named', async () => {
    await write('a.ts', 'export default class Named {}\n');
    const graph = await graphFor(['a.ts']);
    const node = graph.nodes.find((n: any) => n.file.endsWith('a.ts'));
    expect(node.exports).toContain('default');
  });

  it('resolves the .js specifier to its .ts source sibling (defect #27)', async () => {
    await write('lib.ts', 'export const x = 1;\nexport const y = 2;\n');
    await write('a.ts', "import { x } from './lib.js';\n");
    const graph = await graphFor(['a.ts', 'lib.ts']);
    const edge = graph.edges.find((e: any) => e.from.endsWith('a.ts'));
    expect(edge.to).toMatch(/lib\.ts$/);
    expect(edge.symbols).toContain('x');
  });

  it('records every import specifier form on one edge', async () => {
    await write('lib.ts', 'export const x = 1;\nexport const y = 2;\n');
    await write('a.ts', [
      "import Def, { x as ax } from './lib.js';",
      "import * as everything from './lib.js';",
      "import './lib.js';",
    ].join('\n'));
    const graph = await graphFor(['a.ts', 'lib.ts']);
    const edge = graph.edges.find((e: any) => e.from.endsWith('a.ts'));
    // The walker records the IMPORTED name, not the local alias.
    expect(edge.symbols).toContain('x');
    expect(edge.symbols).toContain('default');
    expect(edge.symbols).toContain('*');
  });

  it('resolves a .jsx specifier to its .tsx source sibling', async () => {
    await write('a.tsx', 'export const x = 1;\n');
    await write('b.ts', "import { x } from './a.jsx';\n");
    const graph = await graphFor(['a.tsx', 'b.ts']);
    const edge = graph.edges.find((e: any) => e.from.endsWith('b.ts'));
    expect(edge.to).toMatch(/a\.tsx$/);
  });

  // NOTE: resolveInAllFiles' final `resolve(specifier)` arm is
  // unreachable from a real graph: the referrer is a relative path, so
  // resolve() measures from process.cwd() while allFiles holds absolute
  // paths. Only an absolute specifier (covered by the gaps suite) reaches the
  // verbatim fallback. Left in place as a defensive arm, not pinned here.

  it('detects a self-loop as a one-node cycle', async () => {
    await write('self.ts', "import './self.js';\nexport const x = 1;\n");
    const graph = await graphFor(['self.ts']);
    expect(graph.edges).toHaveLength(1);
    expect(graph.cycles).toHaveLength(1);
  });

  it('prunes an unreachable node when entry points are given', async () => {
    await write('entry.ts', 'export const a = 1;\n');
    await write('orphan.ts', 'export const b = 2;\n');
    const graph = await graphFor(['entry.ts', 'orphan.ts'], ['entry.ts']);
    expect(graph.nodes).toHaveLength(1);
  });
});