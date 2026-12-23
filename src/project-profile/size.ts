/**
 * Size detection: LOC, files, tests, dependencies.
 */

import { promises as fs } from 'node:fs';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { logger } from '../logger.js';
import type { Evidence } from './types.js';

const execAsync = promisify(exec);

/** Stdout budget for the shell counters below (see risk.ts). */
const KB = 1024;
const MB = KB * KB;
const GREP_MAX_BUFFER_MULTIPLIER = 32;
/** Stdout budget for the shell counters below (see risk.ts). */
const GREP_MAX_BUFFER = GREP_MAX_BUFFER_MULTIPLIER * MB;

/** Size classification thresholds (LOC, files, tests, deps). */
const SMALL_LOC = 10_000;
const SMALL_FILES = 100;
const SMALL_TESTS = 50;
const SMALL_DEPS = 20;
const LARGE_LOC = 100_000;
const LARGE_FILES = 500;
const LARGE_TESTS = 200;
const LARGE_DEPS = 50;

async function countWith(cwd: string, command: string): Promise<number> {
  // A generous maxBuffer: these commands pipe through `wc -l`, but a
  // non-zero exit on a repository without git history must not be mistaken
  // for a detection failure.
  const { stdout } = await execAsync(command, { cwd, maxBuffer: GREP_MAX_BUFFER });
  const n = parseInt(stdout.trim(), 10);
  return Number.isFinite(n) ? n : 0;
}

/** Number of TypeScript/JavaScript files below `src`. */
function countFiles(cwd: string): Promise<number> {
  return countWith(cwd, 'find src -type f \\( -name "*.ts" -o -name "*.js" \\) 2>/dev/null | wc -l');
}

/** Number of lines of code below `src`. */
function countLines(cwd: string): Promise<number> {
  return countWith(
    cwd,
    'find src -type f \\( -name "*.ts" -o -name "*.js" \\) -exec cat {} + 2>/dev/null | wc -l',
  );
}

/** Number of test files below `src`. */
function countTests(cwd: string): Promise<number> {
  return countWith(
    cwd,
    'find src -type f \\( -name "*.test.*" -o -name "*.spec.*" \\) 2>/dev/null | wc -l',
  );
}

/** Number of direct and development dependencies. */
async function countDependencies(cwd: string): Promise<number> {
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(cwd, 'package.json'), 'utf-8')) as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
    return Object.keys(pkg.dependencies ?? {}).length + Object.keys(pkg.devDependencies ?? {}).length;
  } catch {
    return 0;
  }
}

/** Classify the project size from the collected counters. */
function classify(loc: number, files: number, tests: number, deps: number): 'small' | 'medium' | 'large' {
  if (loc < SMALL_LOC && files < SMALL_FILES && tests < SMALL_TESTS && deps < SMALL_DEPS) return 'small';
  if (loc > LARGE_LOC || files > LARGE_FILES || tests > LARGE_TESTS || deps > LARGE_DEPS) return 'large';
  return 'medium';
}

/** Detect the size category of the project. */
export async function detectSize(cwd: string, evidence: Evidence): Promise<'small' | 'medium' | 'large'> {
  try {
    const fileCount = await countFiles(cwd);
    const loc = await countLines(cwd);
    const testCount = await countTests(cwd);
    const dependencyCount = await countDependencies(cwd);

    evidence["fileCount"] = fileCount;
    evidence["loc"] = loc;
    evidence["testCount"] = testCount;
    evidence["dependencyCount"] = dependencyCount;

    return classify(loc, fileCount, testCount, dependencyCount);
  } catch (error) {
    logger.warn('[ProjectProfile] Size detection failed', { error: String(error) });
    return 'medium';
  }
}
