# ONBOARDING

New here? This page gets you productive in the **rakuta-pi-sdk** codebase in one
sitting. Read `DEVELOPMENT.md` for setup details; this file is the map.

## What this product is

A coding-agent CLI/SDK (command `rakuta`) built on the Pi SDK
(`@earendil-works/pi-*`). It ships one bundle (`dist/cli.mjs`) that can run
interactively, in print mode, or stream JSON events — plus extension and tool
registration for the host.

## The 10-minute tour

```
src/
├── cli/            CLI layer: args, help, session operations, output guard
│                   (presentation only — must not reach into extensions/tools)
├── runtime/        AgentSessionRuntime factory + lifecycle + current-context
│                   accessors (bootstrap; no business logic)
├── extensions/     Extension subsystems (capability-system, providers,
│                   master-tool, team, keybinding, renderers, hooks, utils)
├── tools/          Builtin tools (multi-agent, skills) + barrel
├── utils/          Cross-cutting helpers (package-root, worker-cleanup)
├── prompts/        Default assistant prompt
├── logger.ts       Structured JSON logger → stderr, PII-free
└── main.ts / cli.ts / index.ts   entry points
scripts/            the 27-gate pipeline scripts (release tooling, not shipped)
```

Dependency direction: `main.ts → runtime → extensions/tools`; `cli/` stays a
consumer of public barrels (`index.ts`). The architecture gate
(`npm run architecture-check`) enforces exactly these boundaries — see
`docs/ADRs/ADR-0001-architecture-boundaries.md` for the rationale and for which
rules are deliberately review-enforced instead.

## Things that will bite you (learned the hard way here)

1. **ESM has no `__dirname` and no bare `require`.** Both failures are silent-ish
   dead code: this repo shipped an entire tracing subsystem that never worked
   because `require()` threw `ReferenceError` in every call. Use
   `fileURLToPath(new URL('.', import.meta.url))` / `createRequire(import.meta.url)`.
2. **`vi.doMock` does not intercept CJS requires.** Tests that "prove" a mocked
   module is used may be passing through a completely different path. Assert the
   *mock's own methods were called*, or inject the loader (see
   `src/extensions/utils/tracing.ts` + its tests).
3. **A gate that never ran is not a gate.** Several pipeline gates were broken on
   first real execution (invalid tool config versions, wrong tool assumptions).
   When you touch a gate, run it.
4. **Spawn sync blocks the event loop** — "concurrent" suites using `spawnSync`
   are sequential with extra steps. Use `spawn` for parallel lanes.
5. **`npm run build` regenerates `custom-models.generated.ts` from a live API.**
   That churn is not review content — restore it before committing.

## First tasks (suggested)

1. `npm ci && npm run build && node dist/cli.mjs --help` — get the artifact running.
2. `make quick` — see the fast gates pass.
3. `make all-gates` — watch the full 27-gate pipeline (a few minutes).
4. Pick a TODO item (see `TODO.md`); the quality-budget ratchet lists the current
   worst functions (`npm run quality-budget`).

## Conventions

- Conventional Commits; pre-commit hook runs the full check + suite — a failing
  hook blocks the commit, and that is intentional.
- No `console.*` in `src/` production code; structured logger to stderr only.
- Functions ≤20 lines, cyclomatic complexity ≤10 for new code (enforced as a
  ratchet, not retroactively — the baseline is committed).
- Docs drift from code is a defect: update the doc in the same change.

## Where to ask

Architecture decisions are in `docs/ADRs/`; the project's health narrative is in
`docs/AGENT_METRICS.md`, `docs/AGENT_PROFILE.md`, `docs/EVOLUTION.md`.