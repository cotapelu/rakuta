# TODO — Actionable Queue

> This is the queue the auto-continue reminder points at
> (`src/extensions/hooks/auto-continue.ts` → `auto-continue-reminder.ts`:
> *"Continue next task in docs/TODO.md, remember update done and git commit."*).
> Both queue owners and the production message referenced this path while the
> file itself did not exist (Cycle 43); it exists again, so the instruction the
> agent receives is true.
>
> **How this queue is worked** (one item per cycle, in priority order):
> 1. Re-measure the item before starting — a queue entry without a measured
>    number is a hypothesis, not a task (Cycle 32/35 lesson).
> 2. State the acceptance command in the item; the item is done when that
>    command exits 0, with the output captured.
> 3. Mark `[x]` only with the evidence (command + exit code + number) appended.
> 4. Record the cycle in `docs/AGENT_METRICS.md`, the lesson in
>    `docs/AGENT_PROFILE.md`, the trajectory in `docs/EVOLUTION.md`.

**Status legend**: `[ ]` open · `[~]` in progress · `[x]` done (evidence below) · `[?]` blocked on a non-engineering decision.

---

## Verified state (Cycle 47 — 2026-12-15)

| Gate | Result |
|---|---|
| `make all-gates` (27 gates + Gate 5b mutation) | **EXIT=0**, 0 FAIL lines |
| Tests | **4122 pass / 0 fail** (300 files) |
| Coverage (aggregate) | 94.42 stmts · 88.50 branch · 94.59 funcs · 95.90 lines (all ≥80) |
| Files below 50% branch | **0** (26 at Cycle 43's start → 17 → 9 → 6 → 3 → 0) |
| `npm run check` (lint + type) | EXIT=0, 0 errors in 307 files |
| Mutation (Gate 5b) | 55/55 killed (quality-budget-lib 39, path-security 1, mutex 15) |
| Architecture (depcruise) | 0 errors / 0 warnings |
| Artifact verify (Gate 4) | 60/60 |

The P1 per-file coverage queue is **closed**: no source file is below 50% branch
coverage. What remains below 80% is individual functions, listed at the bottom.

Numbers below are measured from `coverage/coverage-summary.json` of that run,
not estimated.

---

## P1 — Coverage: CLOSED (Cycle 46)

No source file is below 50% branch coverage. The pattern held for all of it:
where a suite exists the file is at 84–100%, where none existed it was at 0%.
Every file below reached ≥95% branch once a suite existed.

### Residual function-level gaps (below 80% branch, ranked by ABSOLUTE uncovered branches — measured)

| # | File | Uncov br | Branch % | Note |
|---|---|---|---|---|
- [x] ~~`src/extensions/tools/todos-tool.ts` (66)~~ — closed to 86.76% branch in Cycle 52, with a real defect found (an array passed the object validator)
- [x] ~~`.../capabilities/audit/ast-detectors.ts` (63)~~ — closed to 88.67% branch in Cycle 53, with a real security defect found (the HMAC check read the secret instead of the options)
- [x] ~~`.../capabilities/dependency_tree.ts` (32)~~ — Cycle 54: a real defect fixed (every `.js` specifier was dropped → an empty tree) + 21 tests; **31 uncovered paths remain** (helpers 43–74, resolution fallbacks 160/174/176, formatter 286–344) — the same metric says this file is NOT finished
| 4 | `src/extensions/capability-system/registry.ts` | 16 | 72.88% | duplicate detection |
| 5 | `src/cli/session-store.ts` | 12 | 79.31% | session store |

- [x] ~~`multi-agent/message-bus.ts` (29, **6.45% stmts**)~~ — closed Cycle 50, with a real defect found
- [x] ~~`multi-agent/parent-tools.ts` (16, **6.45% stmts**)~~ — closed Cycle 50, 100%
| 3 | `.../capabilities/ast_query.ts` | 44 | 73.00% | AST query |
| 5 | `.../capabilities/analyze_ast.ts` | 26 | 76.14% | AST analysis |
| 6 | `src/extensions/capability-system/registry.ts` | 16 | 72.88% | duplicate detection |
| 7 | `src/cli/session-store.ts` | 12 | 79.31% | session store |
| 8 | `.../capabilities/benchmark.ts` / `renderers/todos-renderer.ts` / `tools/utils/metrics.ts` | 8 each | 71–76% | small residuals |

- [x] ~~`utils/tracing.ts` (10)~~ — closed Cycle 47
- [x] ~~`session-tool/operations/list.ts` (10)~~ — closed Cycle 47
- [x] ~~both loggers (26)~~ — closed Cycle 47, with a real defect found (JSON channel ignored the level gate)
- [ ] **[T] `src/runtime/lifecycle.ts` — 66.66% branch / 83.33% stmts.**
  `initRuntime`/`shutdownRuntime` idempotency and double-shutdown.
- [ ] **[T] `src/extensions/capability-system/plugins/git/capabilities/git-command.ts` — 50% branch.**
  The dispatch table's fall-through branch.
- [ ] **[T] `src/tools/multi-agent/router.ts` — 50% branch / 86.36% stmts.**
  Operation dispatch; `definition.ts` reports 0% functions (declare-only).
- [ ] **[T] `src/utils/program-name.ts` — 55.55% branch / 91.66% stmts.**
  The `jf` compat map (needs the product decision below first).

## P2 — Debt with a measured owner

- [?] **`session-tool/manager.ts`: `clearAll()` can never clear the root.**
  It disposes children and then stops at `dispose()`'s root guard, so a "full
  clear" is impossible without `disposeRuntime: true`. Pinned by
  `manager.test.ts` (`always stops at the root…`). Decision needed: should
  `clearAll` also drop the root (which also destroys the runtime), or should it
  be documented as "clear every child"? Not an engineering call.

- [?] **Same-millisecond `createdAt` makes "most recent first" an artefact.**
  `mostRecentFirst` (manager) and `registry.list()` both sort by `createdAt`
  DESC; equal timestamps tie and V8's stable sort keeps insertion order, so
  index 0 is the OLDER session. Pinned by `manager.test.ts` with a real 2ms gap.
  Decision: add a deterministic secondary key (insertion order / monotonic
  counter), or document the tie-break as an implementation detail.

- [ ] **[T] `src/extensions/session-tool/operations/list.ts` — 58.33% branch / 70.37% stmts.**
  Close the remaining branches (empty list / >3 tags / active-vs-inactive) in
  the existing operations suites.

- [?] **`parseYaml` lowercases the value but not the key** (`project-profile/override.ts`).
  A user writing `Size: Large` in `docs/PROJECT_PROFILE_OVERRIDE.md` gets the
  override silently dropped, because the consumer looks for `profile.size`.
  Pinned as-is by `project-profile-risk-override.test.ts`; changing it is a
  behaviour change (and an API for override files), so it needs an owner's call.

- [ ] **[U] Dependency drift — 8 packages behind (`npm outdated`), monthly cadence.**
  `@types/node`, `vitest`, `prettier` and friends. Patch/minor only in one
  batch, then re-run `make all-gates`.

- [ ] **[D] JSDoc coverage ~30% of public APIs, no CI enforcement.**
  Decide whether to add a doc-coverage gate or to accept the current state;
  do not add a gate that measures nothing (Cycle 38 lesson).

## P3 — Blocked on a product decision (not an engineering task)

- [?] **`jf` branding surface** (asked four times, still unanswered):
  6 Prometheus series `jf_command_*`, the `jf_tags` session-tag type in
  persisted session files, and the `/prompt jf` typed token are un-renamable
  without breaking dashboards / orphaning saved tags / breaking a typed
  command. Full inventory in `src/utils/program-name.ts`. Needs the owner's
  decision; until then, no rename.

---

## Completed (evidence, newest first)

### Cycle 43 (2026-12-15) — v5.0 directive: red suite repaired + full 27-gate sweep
- [x] **P0 red suite**: the working tree had dropped `await tool.execute(...)`
  in `handleGenericSubtool` (`src/extensions/tools/subtool-loader.ts`) — a
  mechanical `@ts-ignore` removal took the `await` with it, so every generic
  sub-tool call normalised to "no content, no error" (a silent success for a
  failed read). 2 tests failed → restored `await` → **3835 pass / 0 fail**.
  *Verify*: `npx vitest run src/tests/subtool-loader.test.ts` EXIT=0 (21 tests).
- [x] **§4.4 duplicate**: `auto-continue.ts` ran its own inline copy of the
  reminder discovery while the unit-tested `auto-continue-reminder.ts` was
  imported by nothing but its own suite (the Cycle 32/36/41 pattern). Wired the
  hook to the tested module; both copies resolved identically.
  *Verify*: `npx vitest run src/extensions/hooks/__tests__/` EXIT=0 (31 tests).
- [x] **[T] session-tool operations 0% → 100%**: +54 tests across
  `operations-read`, `router`, `cleanup.operation`, `handoff.operation`.
  *Verify*: coverage 87.76 → 89.47 stmts / 81.43 → 83.10 branch; files <50%
  branch 26 → 17.
- [x] **Full 27-gate pipeline**: `make all-gates` EXIT=0 (was never run as a
  whole since Cycle 41).

### Cycle 44 (2026-12-15) — project-profile + session-tool entry points: 17 → 9 files <50% branch
- [x] **P1 coverage queue (project-profile)**: +57 tests across 4 suites; every
  file in `src/project-profile/` now 93.75–100% branch (was 0–58%).
- [x] **P1 coverage queue (session-tool entry)**: `index.ts` 11.76% → 87.5%
  branch, `handoff.ts` 0% → 100%, `commands/provider-command.ts` 0% → covered
  incl. the api-key redaction contract (+35 tests).
- [x] **REAL BUG**: `session_start` handler threw with no try/catch → an
  unhandled rejection that left the session tool silently unregistered. Now
  caught + logged; pinned by a test that asserts the promise resolves.
  *Verify*: `npx vitest run src/extensions/session-tool/__tests__/index.test.ts`
  EXIT=0 (9 tests).
- [x] **Full 27-gate pipeline**: `make all-gates` EXIT=0, tests **3927/3927**
  (291 files), coverage 91.41/84.88/91.66/92.82, mutation 55/55 killed.

### Cycle 45 (2026-12-15) — `manager.ts` 0% → 84.94% branch; a real rollback defect
- [x] **P1 coverage queue head** (`session-tool/manager.ts`, 360 lines, 0%):
  +49 tests with the real registry and the real mutex; only the
  `AgentSessionRuntime` stubbed. Mutex serialisation proven
  (`maxInFlight === 1` over 3 concurrent `createChild`).
- [x] **REAL BUG**: `switchTo`'s rollback re-read `getActive()` after
  `setActive` had already moved it → the registry stayed on the FAILED target
  while the runtime never moved (probe-verified: registry `session_root` vs
  runtime `/sessions/child-1.jsonl`). Fixed by capturing the pre-state.
  *Verify*: `npx vitest run src/extensions/session-tool/__tests__/manager.test.ts`
  EXIT=0 (49 tests).
- [x] **Self-inflicted ratchet hit, fixed in-cycle**: a 5-line comment pushed
  `switchTo` to 26 lines → Gate 5 failed 41 → 42; comment trimmed, budget EXIT=0.
- [x] **Full 27-gate pipeline**: `make all-gates` EXIT=0, tests **3976/3976**
  (292 files), coverage 93.13/86.55/93.65/94.70, files <50% branch **6**,
  mutation 55/55 killed.

### Cycle 46 (2026-12-15) — P1 coverage queue CLOSED: 3 → 0 files below 50% branch
- [x] **Queue worked to exhaustion** (+95 tests, 5 suites): `kilo-provider`
  3.63% → 96.36%, `piclaw-header` 22.72% → 100%, `cli/dependencies` 11.76% →
  100%, `compaction/algorithm` 31.81% → 95.45%, `session-tool/utils` 39.13% →
  95.65%, `ofm-provider-provider` 25% → covered.
- [x] **5 REAL defects found by the tests written for this queue**:
  (1) `preserveRecent: false` compacted NOTHING — the flag's documented meaning
  and the code's meaning were inverted (`compaction/algorithm.ts`);
  (2) the 30% recent-message budget was compared per message, never spent —
  monotonicity now pinned; (3) a 503 answered "listing was not JSON" because
  the status check ran after the body parse (`kilo-provider.ts`);
  (4) a roster mock captured a value instead of a binding and silently emptied
  the provider's roster in tests; (5) a mock path relative to the wrong
  directory loaded the real module (third occurrence → standing rule).
  *Verify*: `make all-gates` EXIT=0, tests **4071/4071** (298 files),
  coverage 94.30/88.18/94.56/95.88, mutation 55/55 killed.
- [x] **Dead import found**: `src/cli/dependencies.test.ts` imports
  `resolveSessionFile`, which is not exported — the real behaviour is now
  covered through `runAgent` in `src/cli/__tests__/run-agent.test.ts`.

### Cycle 47 (2026-12-15) — observability core: a real contract violation
- [x] **REAL BUG**: `src/extensions/utils/logger.ts`'s `write()` computed the
  level gate and then **ignored it on the JSON path** — `PI_LOG_LEVEL=off` did
  not silence the machine-readable channel, contradicting the module's own
  documented contract. Fixed; both loggers now held to one shared suite
  (`src/tests/logger-json-meta.test.ts`, 17 cases each).
  *Verify*: `make all-gates` EXIT=0, tests **4122/4122** (300 files),
  coverage 94.42/88.50/94.59/95.90.
- [x] **+51 tests**: the two loggers (JSON meta rendering for every value class),
  `tracing.ts`'s defensive arms (+5 on the existing suite), and
  `session-tool/operations/list.ts` (+12, new suite).
- [x] **Self-inflicted ratchet hit (4th)**, fixed in-cycle: one gate line pushed
  `write()` to 26 lines → Gate 5 failed 41 → 42; the history comment compressed,
  budget EXIT=0. Standing rule: run `npm run quality-budget` (2s) after ANY edit
  to a measured file.