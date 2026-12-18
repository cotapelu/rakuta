#!/usr/bin/env tsx
/**
 * Mutation testing for the gate scripts (FULL-ORDER §16: mutation target ≥70%
 * killed).
 *
 * A passing test suite proves the code does what the tests expect; it does
 * NOT prove the tests would notice a wrong answer. Mutation testing answers
 * that: every mutant (a single, deliberate defect) is planted into the
 * library, the test suite re-runs, and a mutant that survives means the
 * suite has a blind spot there.
 *
 * No new dependency (no Stryker): the TypeScript compiler API this package
 * already depends on parses the target, and `vitest run` executes the suite
 * against the mutated file, one mutant at a time.
 *
 * The target file is mutated IN PLACE and restored after every run:
 *   - the restore is in a `finally` plus a `process` exit trap,
 *   - a `.bak` copy is kept for the whole run and verified by hash,
 *   - a crashed run is recoverable with `git checkout -- <target>`.
 */

import { readFileSync, writeFileSync, copyFileSync, renameSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');

const MAX_NUMERIC_MUTANT_VALUE = 10_000;
const OUTPUT_SLICE_LENGTH = 400;
const OUTPUT_HEAD_SLICE_COUNT = 3;
const OUTPUT_HEAD_SLICE_LENGTH = 200;

/**
 * The mutation targets: a pure library and the file whose suite defends it.
 *
 * Cycle 41: extended beyond the gate scripts into PRODUCT code, chosen by the
 * same rule the directive sets — pure logic, no I/O, so a mutant's effect is
 * deterministic and the per-target cost is that file's suite (~1.4s each),
 * not the whole run. Selection criteria, all measured:
 *   - `path-security.ts` — the injection-defense surface (§9.15). The Cycle-29
 *     `resolveSecurePath` wrong-argument defect lived here; a mutation blind
 *     spot in it is a security blind spot.
 *   - `mutex.ts` — the concurrency primitive every shared-state path takes.
 *     The Cycle-35 split-brain registry bug was a locking/ordering defect of
 *     exactly this class.
 * `render-utils.ts` was measured and deliberately skipped (2 tests, pure
 * formatting, lowest value of the three candidates).
 */
/**
 * `testTimeoutMs` bounds ONE mutant's run. It exists because a mutant whose only
 * effect is a HANG costs the suite's full default test timeout (30s) before it
 * fails: measured, the gate went ~100s → ~525s when the mutex target joined,
 * almost entirely hanging mutants. §16 requires unit tests under 100ms, so 5s is
 * already 50x the directive's own budget; a suite that legitimately needs more
 * sets its own value here.
 */
interface MutationTarget {
  source: string;
  test: string;
  testTimeoutMs?: number;
}

const DEFAULT_TEST_TIMEOUT_MS = 5_000;

const TARGETS: MutationTarget[] = [
  { source: 'scripts/quality-budget-lib.ts', test: 'src/tests/quality-budget.test.ts' },
  { source: 'src/extensions/tools/utils/path-security.ts', test: 'src/extensions/tools/utils/__tests__/path-security.test.ts' },
  // NOTE (Cycle 41): the pairing above was first written against
  // `master-tool/__tests__/mutex.test.ts` — which tests a DIFFERENT class
  // (`master-tool/utils/mutex.ts`, the one with `tryLock`). The shared Mutex
  // therefore had NO suite, which is exactly what the gate reported as 13/13
  // survivors. Its real suite now exists next to it and is the pairing here.
  { source: 'src/extensions/utils/mutex.ts', test: 'src/extensions/utils/__tests__/mutex.test.ts' },
];

const KILL_TARGET = 0.7;
const RUN_TIMEOUT_MS = 60_000;

interface Mutant {
  id: string;
  start: number;
  end: number;
  text: string;
  kind: string;
}

/** Operator swaps that keep the file parseable and change a decision. */
const COMPARISON_SWAPS: Record<string, string> = {
  [ts.SyntaxKind.GreaterThanToken]: '>=',
  [ts.SyntaxKind.GreaterThanEqualsToken]: '>',
  [ts.SyntaxKind.LessThanToken]: '<=',
  [ts.SyntaxKind.LessThanEqualsToken]: '<',
  [ts.SyntaxKind.EqualsEqualsToken]: '!==',
  [ts.SyntaxKind.ExclamationEqualsToken]: '===',
};

const LOGICAL_SWAPS: Record<string, string> = {
  [ts.SyntaxKind.AmpersandAmpersandToken]: '||',
  [ts.SyntaxKind.BarBarToken]: '&&',
  [ts.SyntaxKind.QuestionQuestionToken]: '||',
};

/** Nudge a numeric literal by one step in each direction. */
function numericMutants(node: ts.NumericLiteral): Array<{ text: string; kind: string }> {
  const value = Number(node.text);
  if (!Number.isFinite(value)) return [];
  const out: Array<{ text: string; kind: string }> = [];
  if (value > 1) out.push({ text: String(value - 1), kind: 'numeric-1' });
  if (value < MAX_NUMERIC_MUTANT_VALUE) out.push({ text: String(value + 1), kind: 'numeric+1' });
  return out;
}

/** One mutant per mutation point in the file. */
function pushMutant(mutants: Mutant[], sourceFile: ts.SourceFile, node: ts.Node, text: string, kind: string): void {
  mutants.push({
    id: `${kind}@${sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1}`,
    start: node.getStart(),
    end: node.getEnd(),
    text,
    kind,
  });
}

function visitMutantNodes(node: ts.Node, sourceFile: ts.SourceFile, mutants: Mutant[], push: (mutants: Mutant[], sourceFile: ts.SourceFile, node: ts.Node, text: string, kind: string) => void): void {
  if (ts.isNumericLiteral(node)) {
    for (const m of numericMutants(node)) push(mutants, sourceFile, node, m.text, m.kind);
  } else if (ts.isBinaryExpression(node) && COMPARISON_SWAPS[node.operatorToken.kind]) {
    push(mutants, sourceFile, node.operatorToken, COMPARISON_SWAPS[node.operatorToken.kind], 'comparison');
  } else if (ts.isBinaryExpression(node) && LOGICAL_SWAPS[node.operatorToken.kind]) {
    push(mutants, sourceFile, node.operatorToken, LOGICAL_SWAPS[node.operatorToken.kind], 'logical');
  } else if (node.kind === ts.SyntaxKind.TrueKeyword) {
    push(mutants, sourceFile, node, 'false', 'boolean');
  } else if (node.kind === ts.SyntaxKind.FalseKeyword) {
    push(mutants, sourceFile, node, 'true', 'boolean');
  }
  ts.forEachChild(node, child => visitMutantNodes(child, sourceFile, mutants, push));
}

function collectMutants(filePath: string, content: string): Mutant[] {
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const mutants: Mutant[] = [];
  visitMutantNodes(sourceFile, sourceFile, mutants, pushMutant);
  return mutants;
}

/** Apply one mutant: spans are disjoint, so splice from the end backwards. */
function applyMutant(content: string, mutant: Mutant): string {
  return content.slice(0, mutant.start) + mutant.text + content.slice(mutant.end);
}

function runSuite(testFile: string, testTimeoutMs: number): { killed: boolean; output: string } {
  const result = spawnSync('npx', ['vitest', 'run', testFile, '--reporter=dot', `--testTimeout=${testTimeoutMs}`], {
    cwd: root,
    encoding: 'utf-8',
    timeout: RUN_TIMEOUT_MS,
  });
  return {
    killed: result.status !== 0,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`.slice(-OUTPUT_SLICE_LENGTH),
  };
}

function main(): void {
function processMutant(mutant: Mutant, sourcePath: string, original: string, target: any, survivors: string[]): void {
  writeFileSync(sourcePath, applyMutant(original, mutant));
  const { killed, output } = runSuite(target.test, target.testTimeoutMs ?? DEFAULT_TEST_TIMEOUT_MS);
  if (killed) {
    console.log(`  ✓ ${mutant.id} — killed`);
  } else {
    survivors.push(`${target.source} ${mutant.id}`);
    console.log(`  ✗ ${mutant.id} — SURVIVED`);
    if (output.trim()) console.log(`    (suite still passed: ${output.split('\n').slice(-OUTPUT_HEAD_SLICE_COUNT).join(' | ').slice(0, OUTPUT_HEAD_SLICE_LENGTH)})`);
  }
}

function reportMutationResults(totalMutants: number, killedMutants: number, survivors: string[], KILL_TARGET: number): void {
  const rate = totalMutants > 0 ? killedMutants / totalMutants : 0;
  console.log(`  killed ${killedMutants}/${totalMutants} (${(rate * 100).toFixed(1)}%, target ${(KILL_TARGET * 100).toFixed(0)}%)`);
  if (survivors.length > 0) {
    console.log('  surviving mutants (suite blind spots):');
    for (const s of survivors) console.log(`    - ${s}`);
  }
  if (rate < KILL_TARGET) {
    console.error(`[ERROR] MutationSuite Score - ${(rate * 100).toFixed(1)}% killed < ${(KILL_TARGET * 100).toFixed(0)}% target - the suite does not defend this library`);
    process.exit(1);
  }
  console.log('✓ Mutation suite passed');
}

function processMutationTarget(target: any, sourcePath: string, original: string, survivors: string[]): { totalMutants: number; killedMutants: number } {
  let totalMutants = 0;
  let killedMutants = 0;

  const mutants = collectMutants(target.source, original);
  console.log(`=== Mutation Suite: ${target.source} (${mutants.length} mutants) ===`);

  for (const mutant of mutants) {
    totalMutants += 1;
    processMutant(mutant, sourcePath, original, target, survivors);
    if (!survivors.includes(`${target.source} ${mutant.id}`)) killedMutants += 1;
  }

  return { totalMutants, killedMutants };
}

function createRestoreHandler(sourcePath: string, backupPath: string, original: string): () => void {
  const restore = (): void => {
    if (existsSync(backupPath)) {
      renameSync(backupPath, sourcePath);
    }
    const hash = createHash('sha256').update(readFileSync(sourcePath)).digest('hex');
    if (hash !== createHash('sha256').update(original).digest('hex')) {
      console.error(`[ERROR] MutationSuite Restore - ${sourcePath} was NOT restored - run: git checkout -- ${sourcePath}`);
      process.exit(2);
    }
  };
  process.on('exit', restore);
  return restore;
}

function runOneTarget(target: any, sourcePath: string, original: string, survivors: string[]): { totalMutants: number; killedMutants: number } {
  const backupPath = `${sourcePath}.mutation-bak`;
  copyFileSync(sourcePath, backupPath);
  const restore = createRestoreHandler(sourcePath, backupPath, original);

  try {
    return processMutationTarget(target, sourcePath, original, survivors);
  } finally {
    restore();
    process.off('exit', restore);
  }
}

function main(): void {
  let totalMutants = 0;
  let killedMutants = 0;
  const survivors: string[] = [];

  for (const target of TARGETS) {
    const sourcePath = resolve(root, target.source);
    const original = readFileSync(sourcePath, 'utf-8');
    const { totalMutants: t, killedMutants: k } = runOneTarget(target, sourcePath, original, survivors);
    totalMutants += t;
    killedMutants += k;
  }

  reportMutationResults(totalMutants, killedMutants, survivors, KILL_TARGET);
}

main();