/**
 * benchmark.performance scenario implementations.
 *
 * Extracted from benchmark.ts to satisfy quality gate (max-lines: 300).
 */

import { promises as fsp } from "fs";
import { dirname, join, relative } from "path";
import { fileURLToPath } from "url";
import { parseInWorker } from "./parser-worker.js";
import type { EditOperation } from "./safe_edit.ts";
import { CALL_GRAPH_SMALL_DEPTH, CALL_GRAPH_LARGE_DEPTH } from "./benchmark-core.ts";

/**
 * Every directory this module's capabilities can live in, across layouts.
 *
 * `vp pack` flattens this module into a chunk at the root of `dist/`, so
 * `import.meta.url` resolves to `dist/` and the sibling `.ts` sources the
 * benchmark parses sit one segment deeper. The source layout is tried first so a
 * checked-out tree (and its tests) behave exactly as before.
 */
export function capabilitiesDirCandidates(): string[] {
  const selfDir = dirname(fileURLToPath(import.meta.url));
  return [
    selfDir,
    join(selfDir, 'extensions', 'capability-system', 'plugins', 'codebase', 'capabilities'),
  ];
}

/** The first capabilities directory that actually holds `.ts` sources. */
export async function capabilitiesDir(): Promise<string> {
  for (const dir of capabilitiesDirCandidates()) {
    try {
      const entries = await fsp.readdir(dir);
      if (entries.some(f => f.endsWith('.ts'))) return dir;
    } catch {
      // absent — try the next layout
    }
  }
  return capabilitiesDirCandidates()[0];
}

/** Benchmark the parser on one of this module's own capability sources. */
export async function benchAnalyzeFile(): Promise<void> {
  const dir = await capabilitiesDir();
  const targetFile = (await fsp.readdir(dir)).find(f => f.endsWith('.ts') && !f.includes('test'));
  if (!targetFile) return;
  await parseInWorker(await fsp.readFile(join(dir, targetFile), 'utf-8'));
}

/** Benchmark one structural edit through the safe-edit capability. */
export async function benchSafeEdit(cwd: string, ctx?: any): Promise<void> {
  const tmpDir = await fsp.mkdtemp(join(cwd, 'benchmark-safe-edit-'));
  try {
    const tmpFileAbs = join(tmpDir, 'test.ts');
    await fsp.writeFile(tmpFileAbs, `function add(a: number, b: number): number {\n  return a + b;\n}\n`, 'utf-8');
    const operations: EditOperation[] = [{
      file: relative(cwd, tmpFileAbs),
      editType: 'replace',
      range: { start: 0, end: 3 },
      newCode: `function add(a: number, b: number): number {\n  // optimized\n  return a + b;\n}`
    }];
    const safeEdit = await import('./safe_edit.js');
    await safeEdit.execute({ operations }, { cwd, exec: ctx?.exec });
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
}

/** Benchmark the call-graph capability on one file, at a given result limit. */
export async function benchCallGraph(cwd: string, ctx: any, fileRel: string, limit: number): Promise<void> {
  const callGraph = await import('./call_graph.js');
  await callGraph.execute({
    file: fileRel,
    entryPoints: undefined,
    query: { kind: 'call', depth: 0, includeCrossFile: false, limit }
  }, { cwd, exec: ctx?.exec });
}

/** Benchmark the dependency-tree capability across the capability files. */
export async function benchDependencyTree(cwd: string, ctx?: any): Promise<void> {
  const files = [
    'extensions/capability-system/plugins/codebase/capabilities/safe_edit.ts',
    'extensions/capability-system/plugins/codebase/capabilities/call_graph.ts',
    'extensions/capability-system/plugins/codebase/capabilities/benchmark.ts',
  ];
  const depTree = await import('./dependency_tree.js');
  await depTree.execute({ files, entryPoints: undefined }, { cwd, exec: ctx?.exec });
}

/** Benchmark the parser on a caller-named project file. */
export async function benchCustom(customFile: string): Promise<void> {
  // The previous implementation ran `new Function(customCode)`, i.e. arbitrary
  // code supplied through the tool schema — that is remote code execution, not
  // a benchmark, so it is gone. Parsing keeps the scenario useful (time the
  // parser on any file in the repo) without an execution sink.
  if (!customFile) {
    throw new Error("Scenario 'custom' requires 'customFile' (a project-relative path to parse).");
  }
  await parseInWorker(await fsp.readFile(customFile, 'utf-8'));
}

/** Every benchmark scenario, keyed by its declared name. */
export function benchmarkScenarios(
  cwd: string,
  customFile: string | undefined,
  ctx: any,
): Record<string, () => Promise<void>> {
  return {
    analyze_file: () => benchAnalyzeFile(),
    safe_edit: () => benchSafeEdit(cwd, ctx),
    call_graph_small: () => benchCallGraph(cwd, ctx, 'extensions/capability-system/plugins/codebase/capabilities/safe_edit.ts', CALL_GRAPH_SMALL_DEPTH),
    call_graph_large: () => benchCallGraph(cwd, ctx, 'extensions/capability-system/plugins/codebase/capabilities/benchmark.ts', CALL_GRAPH_LARGE_DEPTH),
    dependency_tree_deep: () => benchDependencyTree(cwd, ctx),
    custom: () => benchCustom(customFile!),
  };
}

export async function runIteration(scenario: string, cwd: string, customFile?: string, ctx?: any): Promise<void> {
  const run = benchmarkScenarios(cwd, customFile, ctx)[scenario];
  if (!run) throw new Error(`Unknown scenario: ${scenario}`);
  await run();
}
