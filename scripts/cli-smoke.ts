#!/usr/bin/env tsx
/**
 * Built-CLI smoke suites (Gates 9, 10, 17 of the 27-gate pipeline).
 *
 * Exercises the actual published artifact (`dist/cli.mjs`) — the bundle a user
 * runs — not the dev sources. Verdicts are exit-code + parsed-output based
 * (never substring heuristics on human-readable progress lines, FULL.md
 * §28.1). Every suite fails closed: an unexpected spawn error or missing
 * artifact fails the gate with an actionable message.
 *
 * Usage: cli-smoke.ts --suite=integration|contract|performance
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ESM-safe dirname: this package is "type": "module", where __dirname does
// not exist (the same class of bug that left OTel tracing silently dead).
const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const CLI = resolve(root, 'dist/cli.mjs');

const STDOUT_SLICE_LENGTH = 80;
const STDERR_SLICE_LENGTH = 40;
const OUTPUT_PREVIEW_LENGTH = 120;

export interface CaseResult {
  name: string;
  passed: boolean;
  detail: string;
}

interface RunOutcome {
  status: number;
  stdout: string;
  stderr: string;
}

/** Runs the built CLI with an isolated agent dir so the real session store is never touched. */
function runCli(args: string[], agentDir: string, extraEnv: NodeJS.ProcessEnv = {}): RunOutcome {
  const result = spawnSync('node', [CLI, ...args], {
    cwd: root,
    encoding: 'utf-8',
    timeout: 30_000,
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, ...extraEnv },
  });
  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function check(name: string, condition: boolean, detail: string): CaseResult {
  return { name, passed: condition, detail: condition ? 'ok' : detail };
}

// ---------------------------------------------------------------------------
// Gate 9 — Integration: the built artifact answers its real commands.
// ---------------------------------------------------------------------------

function integrationSuite(agentDir: string): CaseResult[] {
  const results: CaseResult[] = [];

  const help = runCli(['--help'], agentDir);
  results.push(check('help exits 0', help.status === 0, `exit=${help.status}`));
  results.push(check('help prints usage to stdout', /Usage:/.test(help.stdout), 'no Usage on stdout'));

  const version = runCli(['--version'], agentDir);
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')) as { version: string };
  results.push(check('version exits 0', version.status === 0, `exit=${version.status}`));
  results.push(
    check(
      'version matches package.json',
      version.stdout.trim().split('\n').pop()?.trim() === pkg.version,
      `stdout tail: ${version.stdout.trim().slice(-STDERR_SLICE_LENGTH)}`,
    ),
  );

  const created = runCli(['session', 'create'], agentDir);
  const idMatch = created.stdout.match(/([0-9a-f-]{36})/);
  results.push(check('session create exits 0', created.status === 0, `exit=${created.status}`));
  results.push(check('session create emits an id', idMatch !== null, 'no uuid in stdout'));

  if (idMatch) {
    const info = runCli(['session', 'info', idMatch[1]], agentDir);
    results.push(check('session info <id> exits 0', info.status === 0, `exit=${info.status}`));
    results.push(check('session info echoes the id', info.stdout.includes(idMatch[1]), 'id missing from info'));
  }

  const listed = runCli(['session', 'list'], agentDir);
  results.push(check('session list exits 0', listed.status === 0, `exit=${listed.status}`));
  results.push(check('session list reprints created id', idMatch ? listed.stdout.includes(idMatch[1]) : true, 'created session missing from list'));

  return results;
}

// ---------------------------------------------------------------------------
// Gate 10 — Contract: documented CLI surface, channels and exit codes.
// ---------------------------------------------------------------------------

function contractSuite(agentDir: string): CaseResult[] {
  const results: CaseResult[] = [];

  // Unknown option: rejected, exit 1, message on stderr — stdout stays clean
  // for machine consumers.
  const unknown = runCli(['--definitely-not-an-option'], agentDir);
  results.push(check('unknown option exits 1', unknown.status === 1, `exit=${unknown.status}`));
  results.push(check('unknown option reports on stderr', unknown.stderr.trim().length > 0, 'stderr empty'));
  results.push(check('unknown option keeps stdout clean', unknown.stdout.trim().length === 0, `stdout: ${unknown.stdout.slice(0, STDOUT_SLICE_LENGTH)}`));
  results.push(check('unknown option has no stack trace', !/at Object\.|at Module\./.test(unknown.stderr + unknown.stdout), 'stack trace leaked'));

  // Missing required argument: rejected with exit 1.
  const missingArg = runCli(['session', 'info'], agentDir);
  results.push(check('missing argument exits 1', missingArg.status === 1, `exit=${missingArg.status}`));

  // Unknown subcommand.
  const unknownSub = runCli(['session', 'bogus-command'], agentDir);
  results.push(check('unknown subcommand exits 1', unknownSub.status === 1, `exit=${unknownSub.status}`));
  results.push(check('unknown subcommand message on stderr', unknownSub.stderr.trim().length > 0, 'stderr empty'));

  // --help lists the documented session commands (contract completeness).
  const help = runCli(['--help'], agentDir).stdout;
  for (const cmd of ['session list', 'session create', 'session switch', 'session rename', 'session delete', '--mode json', '--print', '--continue']) {
    results.push(check(`help documents '${cmd}'`, help.includes(cmd), `'${cmd}' not in --help`));
  }

  // Channel contract: --mode json streams JSON events (no human prose on stdout).
  const jsonRun = runCli(['--mode', 'json', '--print', 'smoke-probe'], agentDir, { PI_API_KEY: 'smoke-noop' });
  // Cycle 53: this probe exceeds the 30s spawn budget when the provider is slow
  // (a bogus key makes every attempt retry), and `spawnSync` then KILLS the child
  // and returns whatever it captured — which can end MID-LINE. An unterminated
  // final line cannot be judged as a channel violation; counting it as one made
  // this gate fail for the wrong reason (it passed on every re-run).
  const rawLines = jsonRun.stdout.split('\n');
  const endedMidLine = rawLines.length > 0 && rawLines[rawLines.length - 1].trim().length > 0;
  const jsonLines = rawLines.filter((l) => l.trim().length > 0);
  const judgeable = endedMidLine ? jsonLines.slice(0, -1) : jsonLines;
  const allJson = judgeable.every(isJson);
  results.push(
    check(
      '--mode json emits parseable JSON lines only',
      judgeable.length > 0 && allJson,
      `non-JSON output: ${judgeable.find((l) => !isJson(l))?.slice(0, STDOUT_SLICE_LENGTH) ?? '(none)'}`,
    ),
  );
  // Truncation is reported on its own: it is a probe-budget signal, not a
  // channel violation, and the two must never be confused again.
  results.push(
    check('--mode json output ended mid-line (probe budget)', !endedMidLine,
      'the probe was killed before finishing a line — the run exceeded the 30s spawn budget'),
  );

  return results;
}

function isJson(line: string): boolean {
  try {
    JSON.parse(line);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Gate 17 — Performance sanity: startup budget for non-interactive invocations.
// ---------------------------------------------------------------------------

function performanceSuite(agentDir: string): CaseResult[] {
  // Budgets are generous absolute ceilings (not aspirational targets): this
  // suite guards against order-of-magnitude regressions (SDK import storms,
  // sync I/O on startup), not micro-optimisation drift.
  const BUDGET_MS = 5000;
  const results: CaseResult[] = [];

  const cases: Array<{ label: string; args: string[] }> = [
    { label: '--help', args: ['--help'] },
    { label: '--version', args: ['--version'] },
    { label: 'session list', args: ['session', 'list'] },
  ];
  for (const { label, args } of cases) {
    const t0 = performance.now();
    const outcome = runCli(args, agentDir);
    const elapsed = performance.now() - t0;
    results.push(check(`${label} exits 0`, outcome.status === 0, `exit=${outcome.status} stderr=${outcome.stderr.slice(0, OUTPUT_PREVIEW_LENGTH)}`));
    results.push(
      check(`${label} startup < ${BUDGET_MS}ms (measured ${Math.round(elapsed)}ms)`, elapsed < BUDGET_MS, 'over budget'),
    );
    console.log(`  ${label}: ${Math.round(elapsed)}ms`);
  }
  return results;
}

// ---------------------------------------------------------------------------

function main(): void {
  const suiteArg = process.argv.find((a) => a.startsWith('--suite='));
  const suite = suiteArg ? suiteArg.slice('--suite='.length) : '';

  if (!existsSync(CLI)) {
    console.error(`[ERROR] SmokeSuite Artifact - dist/cli.mjs not found - run 'npm run build' before the pipeline.`);
    process.exit(2);
  }

  const suites: Record<string, (dir: string) => CaseResult[]> = {
    integration: integrationSuite,
    contract: contractSuite,
    performance: performanceSuite,
  };

  const run = suites[suite];
  if (!run) {
    console.error(`[ERROR] SmokeSuite Args - unknown suite '${suite || '(missing)'}' - expected one of: ${Object.keys(suites).join(', ')}`);
    process.exit(2);
  }

  const agentDir = mkdtempSync(join(tmpdir(), 'rakuta-smoke-'));
  try {
    const results = run(agentDir);
    const failed = results.filter((r) => !r.passed);
    for (const r of failed) console.error(`❌ ${r.name} — ${r.detail}`);
    console.log(`${suite}: ${results.length - failed.length}/${results.length} checks passed`);
    if (failed.length > 0) {
      console.error(`[ERROR] SmokeSuite ${suite} - ${failed.length} check(s) failed - see lines above.`);
      process.exit(1);
    }
    console.log(`✓ ${suite} suite passed`);
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
}

main();