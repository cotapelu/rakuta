#!/usr/bin/env tsx
/**
 * Coverage Gate (Gate 8)
 * Reads coverage summary file (vitest JSON summary) and enforces thresholds.
 * All four metrics (statements, branches, functions, lines) MUST be >= 80%.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const COVERAGE_SUMMARY_FILE = resolve('coverage/coverage-summary.json');

interface CoverageSummary {
  total: {
    statements: { pct: number };
    branches: { pct: number };
    functions: { pct: number };
    lines: { pct: number };
  };
}

function main(): void {
  console.log('=== Gate 8: Coverage Gate ===');
  
  if (!existsSync(COVERAGE_SUMMARY_FILE)) {
    console.error(`❌ Coverage summary not found: ${COVERAGE_SUMMARY_FILE}`);
    console.error('Run "npm run test:coverage" first to generate coverage report');
    process.exit(1);
  }
  
  const content = readFileSync(COVERAGE_SUMMARY_FILE, 'utf-8');
  const summary: CoverageSummary = JSON.parse(content);
  
  const thresholds = {
    statements: 80,
    branches: 80,
    functions: 80,
    lines: 80,
  };
  
  const actual = {
    statements: summary.total.statements.pct,
    branches: summary.total.branches.pct,
    functions: summary.total.functions.pct,
    lines: summary.total.lines.pct,
  };
  
  console.log('Coverage Report:');
  console.log(`  Statements: ${actual.statements.toFixed(2)}% (threshold: ${thresholds.statements}%)`);
  console.log(`  Branches:   ${actual.branches.toFixed(2)}% (threshold: ${thresholds.branches}%)`);
  console.log(`  Functions:  ${actual.functions.toFixed(2)}% (threshold: ${thresholds.functions}%)`);
  console.log(`  Lines:      ${actual.lines.toFixed(2)}% (threshold: ${thresholds.lines}%)`);
  
  let hasFailures = false;
  for (const [metric, threshold] of Object.entries(thresholds)) {
    if (actual[metric as keyof typeof actual] < threshold) {
      console.error(`❌ ${metric} coverage ${actual[metric as keyof typeof actual].toFixed(2)}% < ${threshold}%`);
      hasFailures = true;
    }
  }
  
  if (hasFailures) {
    process.exit(1);
  }
  
  console.log('✓ Coverage gate passed (all metrics >= 80%)');
}

main();