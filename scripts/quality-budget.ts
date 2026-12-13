#!/usr/bin/env tsx
/**
 * Quality Budget Gate (Gate 5 — FULL.md §20.1)
 *
 * Fails when the number of functions over the size/complexity ceilings
 * INCREASES from the committed baseline (a ratchet: the budget may shrink,
 * never grow). Measurement is done by scripts/quality-budget-lib.ts via the
 * TypeScript compiler API — same verdict in every environment, no external
 * linter required, no substring-matching of tool output.
 *
 * Fail-closed: any unexpected error (unreadable baseline, measurement crash)
 * exits CODE 2 with an actionable message. A gate that cannot measure must
 * fail, not crash silently and not pass by default.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import {
  analyzeSource,
  FUNCTION_LINE_LIMIT,
  COMPLEXITY_LIMIT,
  type FunctionMetric,
} from './quality-budget-lib.js';

const BASELINE_FILE = resolve('.quality-budget.json');

interface BudgetMetrics {
  functionCountOver20: number;
  functionCountOver10Complexity: number;
  timestamp: string;
}

/** Lists every .ts file under src/ (test files excluded: they are not shipped code). */
function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listSourceFiles(full));
    } else if (entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

/** True for test files: never shipped, so never part of the shipped-code budget. */
function isTestFile(filePath: string): boolean {
  return (/\.(test|spec)\.[cm]?[jt]sx?$/.test(filePath) || filePath.includes('__tests__') || filePath.includes('/test/'));
}

function currentViolations(): { over20: FunctionMetric[]; over10: FunctionMetric[] } {
  const files = listSourceFiles(resolve('src')).filter(
    (f) =>
      !f.includes(`${resolve('src')}${resolve('/')}tests`) &&
      !isTestFile(f) &&
      !f.endsWith('.d.ts'),
  );
  const found: FunctionMetric[] = [];
  for (const file of files) {
    found.push(...analyzeSource(relative(process.cwd(), file), readFileSync(file, 'utf-8')));
  }
  return {
    over20: found.filter((m) => m.lines > FUNCTION_LINE_LIMIT),
    over10: found.filter((m) => m.complexity > COMPLEXITY_LIMIT),
  };
}

function count(metrics: FunctionMetric[]): number {
  return metrics.length;
}

function loadBaseline(): BudgetMetrics | null {
  if (!existsSync(BASELINE_FILE)) return null;
  try {
    const parsed = JSON.parse(readFileSync(BASELINE_FILE, 'utf-8')) as BudgetMetrics;
    if (typeof parsed.functionCountOver20 !== 'number' || typeof parsed.functionCountOver10Complexity !== 'number') {
      throw new Error('baseline shape invalid');
    }
    return parsed;
  } catch (err) {
    console.error(
      `[ERROR] QualityBudget LoadBaseline - baseline unreadable: ${(err as Error).message} - ` +
        'delete .quality-budget.json and re-run to re-snapshot, or fix the JSON.',
    );
    process.exit(2);
  }
}

function saveBaseline(metrics: BudgetMetrics): void {
  writeFileSync(BASELINE_FILE, `${JSON.stringify(metrics, null, 2)}\n`);
}

function report(label: string, metrics: FunctionMetric[]): void {
  for (const m of metrics.slice(0, 15)) {
    console.log(`  - ${m.file}:${m.line} ${m.name} — ${m.lines} lines, complexity ${m.complexity}`);
  }
  if (metrics.length > 15) console.log(`  ... and ${metrics.length - 15} more`);
  if (metrics.length === 0) console.log(`  (none)`);
}

function main(): void {
  console.log('=== Quality Budget Gate (Gate 5) ===');

  const { over20, over10 } = currentViolations();
  const current: BudgetMetrics = {
    functionCountOver20: count(over20),
    functionCountOver10Complexity: count(over10),
    timestamp: new Date().toISOString(),
  };
  console.log(`Functions >${FUNCTION_LINE_LIMIT} lines: ${current.functionCountOver20}`);
  console.log(`Functions complexity >${COMPLEXITY_LIMIT}: ${current.functionCountOver10Complexity}`);

  const baseline = loadBaseline();

  if (!baseline) {
    saveBaseline(current);
    console.log('No baseline found — snapshot created. Run again to enforce the ratchet.');
    process.exit(0);
  }

  if (over20.length > 0) {
    console.log(`Over ${FUNCTION_LINE_LIMIT} lines:`);
    report('over20', over20);
  }
  if (over10.length > 0) {
    console.log(`Over complexity ${COMPLEXITY_LIMIT}:`);
    report('over10', over10);
  }

  if (current.functionCountOver20 > baseline.functionCountOver20) {
    console.error(
      `[ERROR] QualityBudget Ratchet - functions >${FUNCTION_LINE_LIMIT} lines increased from ` +
        `${baseline.functionCountOver20} to ${current.functionCountOver20} - extract/refactor before pushing.`,
    );
    process.exit(1);
  }
  if (current.functionCountOver10Complexity > baseline.functionCountOver10Complexity) {
    console.error(
      `[ERROR] QualityBudget Ratchet - functions complexity >${COMPLEXITY_LIMIT} increased from ` +
        `${baseline.functionCountOver10Complexity} to ${current.functionCountOver10Complexity} - ` +
        'flatten with guard clauses before pushing.',
    );
    process.exit(1);
  }

  if (
    current.functionCountOver20 < baseline.functionCountOver20 ||
    current.functionCountOver10Complexity < baseline.functionCountOver10Complexity
  ) {
    console.log('✓ Quality budget improved — updating baseline.');
    saveBaseline(current);
  }

  console.log('✓ Quality budget passed');
}

try {
  main();
} catch (err) {
  console.error(
    `[ERROR] QualityBudget Measure - unexpected failure: ${(err as Error).message} - gate fails closed.`,
  );
  process.exit(2);
}