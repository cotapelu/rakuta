# Changelog

All notable changes to **rakuta-pi-sdk** are documented here.
Format follows [SemVer 2.0](https://semver.org/) and [Conventional Commits](https://www.conventionalcommits.org/).

## [Unreleased]

### Added
- 27-gate production pipeline wired end-to-end (`make all-gates`): the pipeline
  script set that previously existed only partially now ships secret-scan,
  compliance-check, license-check, observability-check, config-check,
  package-audit, sign-off-check, coverage-gate, quality-budget, plus built-CLI
  integration/contract/performance (`scripts/cli-smoke.ts`), chaos
  (`scripts/chaos-check.ts`) and stress (`scripts/stress-check.ts`) suites.
- Architecture enforcement: `npm run architecture-check`
  (dependency-cruiser v18) calibrated to this codebase's real boundaries, with
  negative + positive regression controls
  (`src/tests/architecture-config.test.ts`); decision recorded in
  `docs/ADRs/ADR-0001-architecture-boundaries.md`.
- Quality-budget ratchet measured with the TypeScript compiler API
  (`scripts/quality-budget-lib.ts`, `.quality-budget.json`) — first real
  measurement: 156 functions >20 lines, 35 functions complexity >10.
- OpenTelemetry loader-injection seam (`setOtelLoader`) — embedding hosts can
  supply their own tracer; `@opentelemetry/api` is a declared optional
  dependency and the traced path is now real (previously dead code).
- Documentation set per FULL.md §24.1: `DEVELOPMENT.md`, `TESTING.md`,
  `DEPLOYMENT.md`, `DATABASE.md`, `API.md`, `ONBOARDING.md`,
  `VERIFICATION_STEPS.md`, `docs/ADRs/`, this changelog.
- CI job `quality` runs in FULL.md §26.2 order (lint → type-check →
  test+coverage → security scan → architecture check → upload artifacts).

### Fixed
- **`session create` failed with ENOENT on a fresh agent directory** — the
  session directory is now created before the draft write (regression test in
  `src/tests/session-cli.test.ts`).
- **Tracing subsystem was inert** — bare `require()` in an ESM package threw
  `ReferenceError` on every call, silently degrading every capability call to
  the no-op span. Now uses `createRequire` + injectable loader; containment
  (startSpan/context.with/span-lifecycle throws) implemented and tested.
- Gates that crashed on first real execution: `architecture-check` (invalid v18
  config), `quality-budget` (unavailable eslint in this toolchain),
  `config-check` (JSONC tsconfig), `compliance-check` (missing control markers),
  `package-audit` (wrong assumption about `npm pack --json` shape), plus the
  three gate scripts the Makefile referenced but that did not exist.

### Changed
- `.github/workflows/ci.yml`: job renamed to `quality`, architecture check and
  coverage-artifact upload added.

## [0.1.0]

Initial published baseline.