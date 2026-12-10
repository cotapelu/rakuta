# TESTING

Test strategy, commands, and CI integration for **rakuta-pi-sdk**.

## Stack

- **Vitest** (via `vite-plus`, `vp test`) — unit + integration tests.
- **Coverage**: `@vitest/coverage-v8`, enforced by `npm run coverage-gate` (reads the coverage summary; **all four metrics ≥ 80%**).
- **Built-CLI suites** (`scripts/cli-smoke.ts`, `scripts/chaos-check.ts`, `scripts/stress-check.ts`) — Gates 9/10/17/18/21 of the 27-gate pipeline; they exercise the real published artifact `dist/cli.mjs`, not dev sources.

## Commands

```bash
npm run test                 # full suite
npm run test -- --coverage   # suite + coverage report
npm run coverage-gate        # fail if any metric < 80%
make all-gates               # entire 27-gate pipeline incl. smoke/chaos/stress
```

Current suite (measured, 2026-12-10): **167 test files / 2502 tests, all green**.
Coverage at last gate run: statements 93.64% · branches 87.67% · functions 93.72% · lines 94.83% (thresholds: 80/80/80/80).

## Pyramid as applied here

| Layer | Where | Notes |
|---|---|---|
| Unit (many) | `src/**/*.test.ts`, `src/tests/`, colocated `__tests__/` | pure logic; external systems mocked |
| Integration (few) | `src/tests/session-cli.test.ts` (real SDK), built-CLI suites | real implementations, real artifact |
| E2E / CLI contract | `scripts/cli-smoke.ts --suite=contract` | exit codes + channel contract of the shipped binary |
| Static analysis | `vp lint` + `tsc --noEmit` + `architecture-check` | the foundation layer of the pyramid |

## Rules this repo enforces (FULL.md §17–§20)

- Error paths and failure modes are first-class: every gate script and every suite
  distinguishes "expected failure" from "silent pass". A test that cannot fail is a
  defect — see `src/tests/tracing.test.ts` for the worked example (old tests passed
  through a mock the runtime never reached).
- Regression tests pin **root cause**, not symptom: `src/tests/session-cli.test.ts`
  pins `session create` on a fresh agent dir; `src/tests/architecture-config.test.ts`
  pins planted architecture violations being caught.
- Coverage counting is honest: sources are included (including dynamically-loaded
  modules — they must be imported directly by a test to appear in the report), test
  files excluded. Percentages must be *measured*, never estimated.
- The quality-budget ratchet (`npm run quality-budget`, `.quality-budget.json`) fails
  when the count of functions >20 lines or complexity >10 **increases**.

## Built-CLI suites in detail

Run against an isolated agent dir (`PI_CODING_AGENT_DIR` = mkdtemp), so the real
session store is never touched:

| Suite | Command | What it proves |
|---|---|---|
| integration | `--suite=integration` | `--help`, `--version`, `session create/info/list` work end-to-end on the shipped artifact |
| contract | `--suite=contract` | unknown option → exit 1 + stderr + clean stdout; `--help` documents every command; `--mode json` emits only parseable JSON lines |
| performance | `--suite=performance` | startup budget for non-interactive invocations (regression guard, not micro-benchmark) |
| chaos | `scripts/chaos-check.ts` | faults (unknown id, missing arg, unconfirmed destructive op, corrupted session file, agent-dir path collision, leading-dash identifier) are contained: stable exit codes, no stack traces, actionable stderr |
| stress | `scripts/stress-check.ts` | N concurrent `session create` on the shared registry: no lost update, no duplicate id, within wall-clock budget (sized for 4-core machines; sizing rationale in the script) |