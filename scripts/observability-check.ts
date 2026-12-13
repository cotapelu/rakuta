#!/usr/bin/env tsx
/**
 * Observability Validation (Gate 24)
 * Per FULL.md §10: Requires stderr channel in logger; fails on direct console.log/console.debug in production sources.
 * Checks:
 * - Logger uses stderr for diagnostic output
 * - No console.log/console.debug in production sources (src/ excluding tests)
 * - Structured JSON logs
 * - Correlation ID propagation
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

function main(): void {
  console.log('=== Gate 24: Observability Validation ===');
  
  let hasFailures = false;
  
  // Check 1: No console.log/debug in production sources
  console.log('Checking for console.log/debug in production sources...');
  const grepResult = spawnSync('grep', [
    '-r', '-n', '-E',
    'console\\.(log|debug|info|warn|error)\\(',
    '--include=*.ts',
    '--exclude-dir=node_modules',
    '--exclude-dir=dist',
    '--exclude-dir=coverage',
    '--exclude-dir=__tests__',
    // `src/**/test/` holds the standalone integration harnesses
    // (acceptance-live.ts, preflight.ts, kilo-integration.ts …): deliberately
    // named without a `.test.` infix, so `--exclude=*.test.ts` and
    // `--exclude-dir=__tests__` never matched them and the gate failed on
    // harness stdout while the shipped sources were clean.
    '--exclude-dir=test',
    '--exclude=*.test.ts',
    'src/'
  ], { encoding: 'utf-8' });
  
  if (grepResult.status === 0 && grepResult.stdout.trim()) {
    // Check if they're in allowed files (scripts, logger itself)
    const lines = grepResult.stdout.trim().split('\n');
    const violations = lines.filter(line => {
      // Allow in logger.ts (it IS the logger)
      if (line.includes('src/logger.ts')) return false;
      // Allow in scripts/
      if (line.includes('scripts/')) return false;
      return true;
    });
    
    if (violations.length > 0) {
      console.error('❌ Direct console.* calls found in production sources:');
      for (const v of violations) {
        console.error(`  ${v}`);
      }
      hasFailures = true;
    }
  }
  
  // Check 2: Logger exists and uses stderr
  const loggerPath = resolve('src/logger.ts');
  if (existsSync(loggerPath)) {
    const loggerContent = readFileSync(loggerPath, 'utf-8');
    if (!loggerContent.includes('stderr')) {
      console.error('❌ Logger does not use stderr for diagnostic output');
      hasFailures = true;
    } else {
      console.log('✓ Logger uses stderr');
    }
    
    // Check for structured JSON logs
    if (!loggerContent.includes('JSON') && !loggerContent.includes('json')) {
      console.warn('⚠️  Logger may not emit structured JSON logs');
    } else {
      console.log('✓ Logger appears to support structured JSON');
    }
  } else {
    console.error('❌ Logger not found at src/logger.ts');
    hasFailures = true;
  }
  
  // Check 3: Correlation ID support (X-Request-ID)
  const files = ['src/logger.ts', 'src/runtime/context.ts', 'src/cli.ts'];
  let hasCorrelationId = false;
  for (const file of files) {
    if (existsSync(resolve(file))) {
      const content = readFileSync(resolve(file), 'utf-8');
      if (content.includes('requestId') || content.includes('X-Request-ID') || content.includes('correlation')) {
        hasCorrelationId = true;
        break;
      }
    }
  }
  
  if (hasCorrelationId) {
    console.log('✓ Correlation ID support detected');
  } else {
    console.warn('⚠️  Correlation ID (X-Request-ID) propagation not clearly implemented');
  }
  
  if (hasFailures) {
    process.exit(1);
  }
  
  console.log('✓ Observability validation passed');
}

main();