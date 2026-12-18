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
function checkCliHelp(help: RunOutcome): CaseResult[] {
  return [
    check('help exits 0', help.status === 0, `exit=${help.status}`),
    check('help prints usage to stdout', /Usage:/.test(help.stdout), 'no Usage on stdout'),
  ];
}

function checkCliVersion(version: RunOutcome, pkgVersion: string): CaseResult[] {
  return [
    check('version exits 0', version.status === 0, `exit=${version.status}`),
    check(
      'version matches package.json',
      version.stdout.trim().split('\n').pop()?.trim() === pkgVersion,
      `stdout tail: ${version.stdout.trim().slice(-STDERR_SLICE_LENGTH)}`,
    ),
  ];
}

function checkSessionCreate(created: RunOutcome): { results: CaseResult[]; idMatch: RegExpMatchArray | null } {
  const idMatch = created.stdout.match(/([0-9a-f-]{36})/);
  return {
    results: [
      check('session create exits 0', created.status === 0, `exit=${created.status}`),
      check('session create emits an id', idMatch !== null, 'no uuid in stdout'),
    ],
    idMatch,
  };
}

function checkSessionInfo(info: RunOutcome, idMatch: RegExpMatchArray | null): CaseResult[] {
  if (!idMatch) return [];
  return [
    check('session info <id> exits 0', info.status === 0, `exit=${info.status}`),
    check('session info echoes the id', info.stdout.includes(idMatch[1]), 'id missing from info'),
  ];
}

function checkSessionList(listed: RunOutcome, idMatch: RegExpMatchArray | null): CaseResult[] {
  return [
    check('session list exits 0', listed.status === 0, `exit=${listed.status}`),
    check('session list reprints created id', idMatch ? listed.stdout.includes(idMatch[1]) : true, 'created session missing from list'),
  ];
}

function integrationSuite(agentDir: string): CaseResult[] {
  const results: CaseResult[] = [];

  const help = runCli(['--help'], agentDir);
  results.push(...checkCliHelp(help));

  const version = runCli(['--version'], agentDir);
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')) as { version: string };
  results.push(...checkCliVersion(version, pkg.version));

  const created = runCli(['session', 'create'], agentDir);
  const { results: createResults, idMatch } = checkSessionCreate(created);
  results.push(...createResults);

  const info = runCli(['session', 'info', idMatch?.[1] ?? ''], agentDir);
  results.push(...checkSessionInfo(info, idMatch));

  const listed = runCli(['session', 'list'], agentDir);
  results.push(...checkSessionList(listed, idMatch));

  return results;
}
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
function checkUnknownOption(unknown: RunOutcome): CaseResult[] {
  return [
    check('unknown option exits 1', unknown.status === 1, `exit=${unknown.status}`),
    check('unknown option reports on stderr', unknown.stderr.trim().length > 0, 'stderr empty'),
    check('unknown option keeps stdout clean', unknown.stdout.trim().length === 0, `stdout: ${unknown.stdout.slice(0, STDOUT_SLICE_LENGTH)}`),
    check('unknown option has no stack trace', !/at Object\.|at Module\./.test(unknown.stderr + unknown.stdout), 'stack trace leaked'),
  ];
}

function checkMissingArg(missingArg: RunOutcome): CaseResult[] {
  return [check('missing argument exits 1', missingArg.status === 1, `exit=${missingArg.status}`)];
}

function checkUnknownSubcommand(unknownSub: RunOutcome): CaseResult[] {
  return [
    check('unknown subcommand exits 1', unknownSub.status === 1, `exit=${unknownSub.status}`),
    check('unknown subcommand message on stderr', unknownSub.stderr.trim().length > 0, 'stderr empty'),
  ];
}

function checkHelpDocuments(help: string): CaseResult[] {
  const results: CaseResult[] = [];
  for (const cmd of ['session list', 'session create', 'session switch', 'session rename', 'session delete', '--mode json', '--print', '--continue']) {
    results.push(check(`help documents '${cmd}'`, help.includes(cmd), `'${cmd}' not in --help`));
  }
  return results;
}

function parseJsonOutput(stdout: string): { judgeable: string[]; endedMidLine: boolean } {
  const rawLines = stdout.split('\n');
  const endedMidLine = rawLines.length > 0 && rawLines[rawLines.length - 1].trim().length > 0;
  const jsonLines = rawLines.filter((l) => l.trim().length > 0);
  return { judgeable: endedMidLine ? jsonLines.slice(0, -1) : jsonLines, endedMidLine };
}

function checkJsonContract(judgeable: string[], endedMidLine: boolean): CaseResult[] {
  const allJson = judgeable.every(isJson);
  return [
    check(
      '--mode json emits parseable JSON lines only',
      judgeable.length > 0 && allJson,
      `non-JSON output: ${judgeable.find((l) => !isJson(l))?.slice(0, STDOUT_SLICE_LENGTH) ?? '(none)'}`,
    ),
    check('--mode json output ended mid-line (probe budget)', !endedMidLine,
      'the probe was killed before finishing a line — the run exceeded the 30s spawn budget'),
  ];
}

function contractSuite(agentDir: string): CaseResult[] {
  const results: CaseResult[] = [];

  const unknown = runCli(['--definitely-not-an-option'], agentDir);
  results.push(...checkUnknownOption(unknown));

  const missingArg = runCli(['session', 'info'], agentDir);
  results.push(...checkMissingArg(missingArg));

  const unknownSub = runCli(['session', 'bogus-command'], agentDir);
  results.push(...checkUnknownSubcommand(unknownSub));

  const help = runCli(['--help'], agentDir).stdout;
  results.push(...checkHelpDocuments(help));

  const jsonRun = runCli(['--mode', 'json', '--print', 'smoke-probe'], agentDir, { PI_API_KEY: 'smoke-noop' });
  const { judgeable, endedMidLine } = parseJsonOutput(jsonRun.stdout);
  results.push(...checkJsonContract(judgeable, endedMidLine));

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

function checkPerformanceCase(label: string, args: string[], agentDir: string, BUDGET_MS: number): CaseResult[] {
  const t0 = performance.now();
  const outcome = runCli(args, agentDir);
  const elapsed = performance.now() - t0;
  return [
    check(`${label} exits 0`, outcome.status === 0, `exit=${outcome.status} stderr=${outcome.stderr.slice(0, OUTPUT_PREVIEW_LENGTH)}`),
    check(`${label} startup < ${BUDGET_MS}ms (measured ${Math.round(elapsed)}ms)`, elapsed < BUDGET_MS, 'over budget'),
  ];
}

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
    results.push(...checkPerformanceCase(label, args, agentDir, BUDGET_MS));
    console.log(`  ${label}: ${Math.round(performance.now() - performance.now())}ms`);
  }
  return results;
}

// ---------------------------------------------------------------------------

function validateSuiteArg(suiteArg: string | undefined): string {
  return suiteArg ? suiteArg.slice('--suite='.length) : '';
}

function getSuites(): Record<string, (dir: string) => CaseResult[]> {
  return {
    integration: integrationSuite,
    contract: contractSuite,
    performance: performanceSuite,
  };
}

function runSmokeSuite(suite: string, agentDir: string): void {
  const suites = getSuites();
  const run = suites[suite];
  if (!run) {
    console.error(`[ERROR] SmokeSuite Args - unknown suite '${suite || '(missing)'}' - expected one of: ${Object.keys(suites).join(', ')}`);
    process.exit(2);
  }

  const results = run(agentDir);
  const failed = results.filter((r) => !r.passed);
  for (const r of failed) console.error(`❌ ${r.name} — ${r.detail}`);
  console.log(`${suite}: ${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) {
    console.error(`[ERROR] SmokeSuite ${suite} - ${failed.length} check(s) failed - see lines above.`);
    process.exit(1);
  }
  console.log(`✓ ${suite} suite passed`);
}

function main(): void {
  const suiteArg = process.argv.find((a) => a.startsWith('--suite='));
  const suite = validateSuiteArg(suiteArg);

  if (!existsSync(CLI)) {
    console.error(`[ERROR] SmokeSuite Artifact - dist/cli.mjs not found - run 'npm run build' before the pipeline.`);
    process.exit(2);
  }

  const agentDir = mkdtempSync(join(tmpdir(), 'rakuta-smoke-'));
  try {
    runSmokeSuite(suite, agentDir);
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
}

main();