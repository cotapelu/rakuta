#!/usr/bin/env tsx
/**
 * Chaos / Failure-Mode suite (Gate 21 of the 27-gate pipeline).
 *
 * Injects faults at the built CLI (`dist/cli.mjs`) — the artifact users run —
 * and asserts the failure contract of FULL.md §20.6: stable exit codes, clean
 * stdout (no stack traces, no partial output), and an actionable message on
 * stderr. A crash here means a stack trace escaped to the user (CLI contract
 * violation), not just a failed command.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const STDERR_SLICE_LEN = 120;
const STDOUT_SLICE_LEN = 80;
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const CLI = resolve(root, 'dist/cli.mjs');

interface Fault {
  name: string;
  args: string[];
  /** Accepted exit codes for this fault (all stable, not crash codes). */
  expectExit: number[];
  /** Substrings required in stderr (actionable message), if any. */
  stderrContains?: string[];
  stdoutMustBeEmpty?: boolean;
}

const STACK_PATTERNS = [/^\s+at\s+/m, /ERR_UNHANDLED/, /Cannot read properties of/];

const FAULTS: Fault[] = [
  {
    name: 'unknown session id is reported, not crashed',
    args: ['session', 'info', '00000000-0000-0000-0000-000000000000'],
    expectExit: [1],
    stderrContains: ['No session matching', '❌'],
    stdoutMustBeEmpty: true,
  },
  {
    name: 'missing required argument is rejected',
    args: ['session', 'rename', '00000000-0000-0000-0000-000000000000'],
    expectExit: [1],
    stdoutMustBeEmpty: true,
  },
  {
    name: 'destructive op without --yes is refused',
    args: ['session', 'delete', '00000000-0000-0000-0000-000000000000'],
    expectExit: [1],
    stderrContains: ['--yes'],
    stdoutMustBeEmpty: true,
  },
  {
    name: 'unknown subcommand is rejected',
    args: ['session', 'definitely-not-a-command'],
    expectExit: [1],
    stdoutMustBeEmpty: true,
  },
  {
    name: 'unknown option is rejected',
    args: ['--no-such-flag'],
    expectExit: [1],
    stdoutMustBeEmpty: true,
  },
  {
    name: 'user-supplied identifier is a value, never an option (FULL.md §12.11)',
    // A leading-dash id must not be parsed as an option; the command must
    // treat it as a lookup key and fail cleanly, not execute as a flag.
    args: ['session', 'info', '--', '--delete'],
    expectExit: [1],
    stdoutMustBeEmpty: true,
  },
];

interface FaultResult {
  name: string;
  passed: boolean;
  detail: string;
}

function checkExitCode(status: number, fault: Fault): string | null {
  if (!fault.expectExit.includes(status)) {
    return `exit=${status} (expected one of ${fault.expectExit.join(', ')})`;
  }
  return null;
}

function checkStackPatterns(stdout: string, stderr: string): string | null {
  for (const pattern of STACK_PATTERNS) {
    if (pattern.test(stdout) || pattern.test(stderr)) {
      return `stack/crash leaked via ${pattern}`;
    }
  }
  return null;
}

function checkStdoutEmpty(stdout: string, fault: Fault): string | null {
  if (fault.stdoutMustBeEmpty && stdout.trim().length > 0) {
    return `stdout not clean: ${stdout.slice(0, STDOUT_SLICE_LEN)}`;
  }
  return null;
}

function checkStderrContains(stderr: string, fault: Fault): string | null {
  for (const needle of fault.stderrContains ?? []) {
    if (!stderr.includes(needle)) {
      return `stderr missing '${needle}' (got: ${stderr.slice(0, STDERR_SLICE_LEN)})`;
    }
  }
  return null;
}

function checkNoStderrOnFailure(status: number, stderr: string): string | null {
  if (status !== 0 && stderr.trim().length === 0) {
    return 'failed with no stderr explanation';
  }
  return null;
}

function spawnFaultCommand(fault: Fault, agentDir: string): { stdout: string; stderr: string; status: number } {
  const result = spawnSync('node', [CLI, ...fault.args], {
    cwd: root,
    encoding: 'utf-8',
    timeout: 30_000,
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
  });
  return {
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    status: result.status ?? -1,
  };
}

function runFault(fault: Fault, agentDir: string): FaultResult {
  const { stdout, stderr, status } = spawnFaultCommand(fault, agentDir);

  const checks: (() => string | null)[] = [
    () => checkExitCode(status, fault),
    () => checkStackPatterns(stdout, stderr),
    () => checkStdoutEmpty(stdout, fault),
    () => checkStderrContains(stderr, fault),
    () => checkNoStderrOnFailure(status, stderr),
  ];
  for (const check of checks) {
    const detail = check();
    if (detail) return { name: fault.name, passed: false, detail };
  }
  return { name: fault.name, passed: true, detail: `exit=${status}` };
}

function runSessionList(agentDir: string): { stdout: string; stderr: string; status: number } {
  const listed = spawnSync('node', [CLI, 'session', 'list'], {
    cwd: root,
    encoding: 'utf-8',
    timeout: 30_000,
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
  });
  return {
    stdout: listed.stdout ?? '',
    stderr: listed.stderr ?? '',
    status: listed.status ?? -1,
  };
}

function checkCorruptedSessionFile(agentDir: string): FaultResult {
  const sessionsDir = join(agentDir, 'sessions', '--corrupt-slug--');
  mkdirSync(sessionsDir, { recursive: true });
  writeFileSync(join(sessionsDir, 'broken_1.jsonl'), 'not json at all\n{{{');
  const listed = runSessionList(agentDir);
  const listOut = listed.stdout + listed.stderr;
  const hasStack = STACK_PATTERNS.some((p) => p.test(listOut));
  return {
    name: 'corrupted session file does not crash the lister',
    passed: !hasStack && (listed.status === 0 || listed.status === 1),
    detail: `exit=${listed.status} stack=${hasStack}`,
  };
}

function checkAgentDirFileCollision(agentDir: string): FaultResult {
  const filePath = join(agentDir, 'not-a-dir');
  writeFileSync(filePath, 'x');
  const info = runSessionList(filePath);
  const fileOut = info.stdout + info.stderr;
  return {
    name: 'agent-dir path collision fails cleanly',
    passed: (info.status === 0 || info.status === 1) && !STACK_PATTERNS.some((p) => p.test(fileOut)),
    detail: `exit=${info.status}`,
  };
}

/** Corrupted-state faults: garbage data where the tool expects its own files. */
function corruptStateFaults(agentDir: string): FaultResult[] {
  return [checkCorruptedSessionFile(agentDir), checkAgentDirFileCollision(agentDir)];
}

function main(): void {
  const agentDir = mkdtempSync(join(tmpdir(), 'rakuta-chaos-'));
  try {
    const results = [
      ...FAULTS.map((f) => runFault(f, agentDir)),
      ...corruptStateFaults(agentDir),
    ];
    const failed = results.filter((r) => !r.passed);
    for (const r of failed) console.error(`❌ ${r.name} — ${r.detail}`);
    console.log(`chaos: ${results.length - failed.length}/${results.length} faults contained`);
    if (failed.length > 0) {
      console.error(`[ERROR] ChaosSuite - ${failed.length} fault(s) escaped the failure contract.`);
      process.exit(1);
    }
    console.log('✓ Chaos test passed');
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
}

main();