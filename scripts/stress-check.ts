#!/usr/bin/env tsx
/**
 * Load/Stress suite (Gate 18 of the 27-gate pipeline).
 *
 * Drives the built CLI through N concurrent session creations against ONE
 * shared registry (isolated agent dir), then asserts the registry invariants
 * FULL.md §20.5 demands: no lost update, no duplicate id, no budget overrun.
 *
 * Each `session create` is a separate OS process doing create-then-rename into
 * the same directory — the exact shared-state surface where races (lost
 * update, duplicate final name) would surface if they existed.
 *
 * NOTE: the CLI runs are spawned ASYNC (not spawnSync — a sync spawn blocks the
 * event loop and silently serialises the "concurrent" lane, which is how this
 * gate once took 588s to do 24s of work).
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const CLI = resolve(root, 'dist/cli.mjs');

// Sizing: this gate runs on developer machines (4 cores is the floor). The
// concurrent-write invariants (lost update / duplicate id) are detectable at
// N=100; spawning 500 heavy node processes on a throttled box turns a 15s
// gate into a 6-minute one (measured: 500@25 → 340s under loadavg 12).
const TOTAL = 100;
const CONCURRENCY = 10;
/** Wall-clock ceiling for the whole run. */
const BUDGET_MS = 90_000;

/**
 * Counts session files under the isolated agent dir.
 *
 * Deliberately DISCOVERS the sessions directory instead of recomputing the
 * CLI's cwd-slug: the slug is a display convention (its collapsing rule is
 * internal), and a hard-coded pattern silently reports "0 files" — a lost
 * update that is only the gate being wrong.
 */
function countSessionFiles(agentDir: string): number {
  let count = 0;
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        walk(join(dir, entry.name));
      } else if (entry.name.endsWith('.jsonl') && !entry.name.startsWith('.')) {
        count += 1;
      }
    }
  };
  walk(join(agentDir, 'sessions'));
  return count;
}

interface CreateOutcome {
  status: number;
  id: string | null;
}

function createSession(agentDir: string): Promise<CreateOutcome> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn('node', [CLI, 'session', 'create'], {
      cwd: root,
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.on('error', rejectPromise);
    child.on('close', (status) => {
      const match = stdout.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
      resolvePromise({ status: status ?? -1, id: match ? match[1] : null });
    });
  });
}

async function runPool(count: number, poolSize: number, worker: () => Promise<CreateOutcome>): Promise<CreateOutcome[]> {
  const outcomes: CreateOutcome[] = [];
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < count) {
      outcomes[next++] = await worker();
    }
  };
  await Promise.all(Array.from({ length: Math.min(poolSize, count) }, lane));
  return outcomes;
}

async function main(): Promise<void> {
  const started = Date.now();
  const agentDir = mkdtempSync(join(tmpdir(), 'rakuta-stress-'));
  try {
    const outcomes = await runPool(TOTAL, CONCURRENCY, () => createSession(agentDir));
    const elapsed = Date.now() - started;

    const failures = outcomes.filter((o) => o.status !== 0 || !o.id);
    const ids = outcomes.map((o) => o.id).filter((id): id is string => id !== null);
    const duplicates = ids.length - new Set(ids).size;

    const fileCount = countSessionFiles(agentDir);

    const problems: string[] = [];
    if (failures.length > 0) problems.push(`${failures.length}/${TOTAL} creates failed (exit=${failures[0]?.status})`);
    if (duplicates > 0) problems.push(`${duplicates} duplicate session ids`);
    if (fileCount !== TOTAL) problems.push(`registry holds ${fileCount} files, expected ${TOTAL} (lost update)`);
    if (elapsed > BUDGET_MS) problems.push(`budget overrun: ${elapsed}ms > ${BUDGET_MS}ms`);

    console.log(`  ${TOTAL} concurrent creates (pool ${CONCURRENCY}): ${elapsed}ms, ${fileCount} files, ${ids.length} ids`);
    for (const p of problems) console.error(`❌ ${p}`);
    if (problems.length > 0) {
      console.error(`[ERROR] StressSuite - ${problems.length} invariant(s) violated.`);
      process.exit(1);
    }
    console.log('✓ Load stress test passed');
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  console.error(`[ERROR] StressSuite Run - ${(err as Error).message}`);
  process.exit(1);
});