# ADR-0001: Architecture Enforcement Boundaries for rakuta-pi-sdk

- **Status**: Accepted
- **Date**: 2026-12-10
- **Deciders**: Autonomous engineering cycle (FULL.md §3.10 exception process)
- **Related**: FULL.md §3.10 (Architecture Drift), §26.2 (Architecture Enforcement Matrix), §28.1 (lessons)

## Context

`architecture-check` (dependency-cruiser v18) was added to enforce architecture rules on this repo. It never ran successfully: its config contained options rejected by the v18 schema (`options.validate`, `progress: true`, `reporterOptions.err.columns`, glob-array `exclude`), so the gate crashed before evaluating any rule. On the first successful run it reported **267 violations (256 errors)** — because the custom rules encoded an aspirational Modular Monolith architecture (`Domain`/`Application`/`Infrastructure` layers, per-module packages) that this codebase does not have, and because `no-cross-module-imports` fired on every *intra*-module import (dependency-cruiser cannot backreference capture groups, so `from` and `to` matching the same module still trigger the rule).

rakuta-pi-sdk is a **CLI/SDK plugin host**: ~31k LOC, 167 modules, `src/{cli,runtime,extensions,tools,utils,prompts}` — presentation layer, runtime bootstrap, extension subsystems, builtin tools, shared utilities. There are no Domain/Infrastructure layers and no per-module packages.

## Decision

Encode the boundaries that exist in reality and are mechanically checkable:

1. `no-cli-to-internals` (error): `src/cli/**` may import extension/tool **public barrels** (`index.ts`) only, never internal files. Rationale: presentation must not bypass the registry seam.
2. `no-runtime-to-cli` (error): `src/runtime/**` must not import `src/cli/**`. Dependencies point inward: `main.ts → runtime → extensions/tools`.
3. Feature-subsystem cross-imports are a **code-review rule**, not a mechanical rule: today only shared infra (`src/utils/`, `src/extensions/utils/`, `logger.ts`, `package-root.ts`) is imported across subsystems, and the only aggregator is `src/extensions/factory.ts` (registry). A per-pair enumeration would be ~110 near-duplicate rules with no backreference support — speculative machinery (FULL.md §8.4). Reviewed manually in PRs.
4. The aspirational layer rules are **not encoded**. A rule that matches zero paths gives false assurance ("0 errors" = "0 rules", FULL.md §28.1). If the project ever grows real layers, re-add with positive controls.

## Consequences

- `npm run architecture-check` runs with the v18-valid config and the real tree shows **0 errors / 11 warnings** (3 circular, 8 orphans — all pre-existing, warn severity, tracked).
- Regression-tested with negative + positive controls (`src/tests/architecture-config.test.ts`): planted `cli → extensions internals` and `runtime → cli` imports must fail the gate.
- Single source of truth: `.dependency-cruiser.cjs`. The duplicate `.dependency-cruiser.json` was removed (duplicate mappings are the documented root cause of tooling failures — FULL.md §28 lesson 1).
- `@opentelemetry/api` declared as `optionalDependencies` — the tracer (`src/extensions/utils/tracing.ts`) loads it via `createRequire` in a try/catch and degrades to a no-op span when absent.