# Agent Weakness Profile

**Purpose**: Track known fragile modules, error-prone patterns, and high-cost change areas.

---

## Fragile Modules

| Module | Reason | Failure Rate | Last Incident |
|--------|--------|--------------|---------------|
| `src/extensions/tools/bash-actions.ts` | 836 → 33 lines, decomposed into 7 focused modules | Low | Rate limiting handled in bash-validation.ts |
| `src/extensions/team/team-agent-lifecycle.ts` | Team lifecycle orchestration, setupChildRuntimes, startCompletionMonitor | Low | startCompletionMonitor test-environment interaction |
| `src/extensions/team/team-boot.ts` — Team boot/execution, executeTeamTasks | Medium — boot/execution flow | Low — onUpdate error handling added |
| `src/extensions/capability-system/plugin-loader.ts` | 622 → 0 violations, 4 helpers extracted | Low | All functions ≤20 lines, complexity ≤10 |
| `src/extensions/master-tool/command-executor.ts` | 520 → 0 violations, 6 helpers extracted | Low | All functions ≤20 lines, complexity ≤10 |
| `src/extensions/master-tool/master-tool.ts` | 457 lines, command registry, execution | Low | Command not found errors |
| `src/extensions/providers/ofm-provider/catalog.ts` | 434 lines, provider catalog management | Low | Model loading issues |
| `src/extensions/providers/ofm-provider/chains.ts` | 844 → 0 violations, 27+ helpers extracted | Low | All functions ≤20 lines, complexity ≤10 |
| `src/extensions/capability-system/extension.ts` | 607 → 0 violations, 14 helpers extracted | Low | All functions ≤20 lines, complexity ≤10 |
| `src/extensions/tools/todos-tool.ts` | 420 → 0 violations, 9 helpers extracted | Low | All functions ≤20 lines, complexity ≤10 |
| `src/cli.ts` | 426 lines, CLI entry point, argument parsing | Low | Session management bugs |
| `src/extensions/master-tool/command-registry.ts` | 399 lines, command scanning | Medium | Scan failures on invalid entries |
| `src/extensions/providers/ofm-provider/commands.ts` | 386 lines, OFM command handling | Low | Command parsing errors |

---

## Error-Prone Stacks

| Technology | Common Mistakes | Mitigation |
|------------|-----------------|------------|
| **Multi-agent (team-manager)** | Lock contention, zombie agent detection, task race conditions | Add integration tests for concurrency, simplify lock logic |
| **Bash actions (bash-actions)** | Rate limiting false positives, cache invalidation, command injection | Audit rate limiter, add security tests |
| **Capability system** | Plugin loading order, manifest validation, capability conflicts | Add plugin isolation tests |
| **OFM Provider** | Chain evaluation, token saver filters, transport handling | Add edge case tests for chain failures |
| **Session management** | File locking, session cleanup, handoff serialization | Add stress tests for concurrent sessions |

---

## High-Cost Changes

| Area | Reason | Avg Hours | Risk |
|------|--------|-----------|------|
| Team system refactor | 1105 lines → ~200 lines (decomposed into 10 modules), deep integration with pi-coding-agent | 4h (done) | MEDIUM (completed) |
| Bash actions refactor | 836 lines, core tool infrastructure | 12-16h | HIGH |
| Multi-agent runtime | Complex worker threading, message passing | 8-12h | MEDIUM |
| Capability system plugin loader | Dynamic imports, lifecycle management | 6-8h | MEDIUM |
| OFM provider chains | Chain logic, token saver integration | 6-8h | MEDIUM |

---

## Recurring Debt

| Type | Count | Trend | Notes |
|------|-------|-------|-------|
| Files >300 lines | **34** (was 13 — recount Cycle 31: the early cycle counted only stateful classes) | ➡️ Stable | See prioritized queue below |
| True God Objects (stateful/mixed responsibility) | ~5 | 📉 Improving | team-manager (1104), master-tool (457), command-executor (done → 0 violations), command-registry (434), session registry (456)/manager (364), task-manager (371), memory-tool (321) — bash-actions (done), extension (done), plugin-loader (done), chains.ts (done), todos-tool (done) all resolved |
| Cohesive collections (long file, small independent functions) | ~15 | ➡️ Stable | dimensions.ts (1103, 41 fns), ast-detectors.ts (444, 37 fns), quality_gate (836), call_graph (406), ast_query (360), benchmark (358), analyze (352), complexity (316), dependency_tree (501), tool-template (436, all fns ≤20 lines, complexity ≤10) — length ≠ debt; extract-group, don't split |
| Fat-function modules | 6 | 📉 Improving | fingerprint.ts, transport.ts, catalog.ts, commands.ts, cli.ts, token-saver/index.ts — refactor by function, not file (chains.ts, ofm lanes done) |
| Content/data files (not code debt) | 3 | ➡️ Stable | custom-models.generated.ts (generated), 2× default-assistant.prompt.ts (prompt text) |
| Blocking I/O (sync fs) | 15+ files | 📈 Increasing | New providers use sync fs |
| Functions >25 lines | 68 (baseline 100) | 📉 Improving | Gate 5 PASS; ratchet will force reduction |
| Missing JSDoc | ~30% public APIs | ➡️ Stable | No enforcement in CI |
| Outdated deps | 8 packages | ➡️ Stable | Monthly check needed |
| Test coverage gaps | Branches 80.14% | 📉 Improving | Above 80% gate, below 90% aspiration |

---

## Anti-Patterns Detected

| Pattern | Locations | Severity |
|---------|-----------|----------|
| **God Object (stateful)** | ~5 files remaining, worst: team-manager.ts (833) | CRITICAL | bash-actions.ts, chains.ts, extension.ts, plugin-loader.ts, command-executor.ts, todos-tool.ts all resolved (Cycle 63); tool-template.ts all functions ≤20 lines (Cycle 64) |
| **Blocking I/O** | 15+ files with sync fs | HIGH |
| **Feature Envy** | team-agent-lifecycle.ts accesses taskManager, agentMonitor, workspace, messageBus | LOW (decomposed) |
| **Shotgun Surgery** | Team operations now centralized in team-boot.ts + extracted modules | LOW (improved) |
| **Magic Constants** | Timeouts, retry counts scattered | LOW |

---

## God-Object Queue (Cycle 31 recount — effort from EVOLUTION.md, risk = blast radius)

| Priority | File | Lines | Why | Effort | Risk |
|---|---|---|---|---|---|
| P0 | `tools/bash-actions.ts` | 836 | Core tool infra, rate limiting, caching, injection surface | 12-16h | HIGH |
| P0 (done) | `team/team-manager.ts` | ~1105 → ~200 | Decomposed into 10 focused modules; all helpers ≤15 lines, complexity ≤10 | 4h (completed) | MEDIUM (completed) |
| P1 | `tools/todos-tool.ts` | 772 | Tool registry + render coupling | 4-6h | MEDIUM |
| P1 | `ofm-provider/chains.ts` | 638 | 3 fat functions (P1 in-flight) | included in P1 task | MEDIUM |
| P1 | `capability-system/extension.ts` | 692 | Capability core lifecycle | 4-6h | MEDIUM |
| P2 | `ofm-provider/fingerprint.ts` | 472 | applyFingerprint 79 lines/28 | included in P1 task | MEDIUM |
| P2 | `capability-system/plugin-loader.ts` | 603 | Dynamic imports, lifecycle | 4-6h | MEDIUM |
| P2 | `master-tool/command-executor.ts` | 467 | Command pipeline hooks | 4-6h | MEDIUM |
| P3 | remainder (session registry/manager, cli.ts, commands, task-manager, memory-tool, tool-template) | 300-460 | Single-responsibility extractions | 1-3h each | LOW-MEDIUM |
---

## Weaknesses (updated Cycle 2 — 2026-12-10)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Gates that never ran** | `architecture-check`, `config-check`, `compliance-check`, `quality-budget` all broken on first real execution | Tool/config drift from upstream majors (depcruise v18 schema, eslint→oxlint, JSONC parse) silently disables gates. Detection: run every gate before trusting any metric. |
| **ESM/CJS boundary traps** | Bare `require` in `"type":"module"` = silent dead code | A whole subsystem (OTel tracing) was inert for its entire lifetime with zero test coverage proving otherwise — the tests mocked a mechanism (`vi.doMock`) that never intercepts CJS. |
| **Environment-dependent tests** | Tracing no-op tests passed only because the optional package was NOT installed | After `npm install`, the same tests flipped to running the traced path. Fix: inject loaders, simulate conditions explicitly. |
| **Dead code passing as covered** | `dist/cli.mjs` had 0 OTel references while docs claimed observability | Docs claimed what prompt text said, not what code did. |

## Error-prone stacks (updated)

| Technology | Common mistake |
|---|---|
| dependency-cruiser ≥ v17 | `validate`/boolean `progress`/`columns`/glob `exclude` rejected; `exclude` is REGEX not glob; no backreferences in from/to rules |
| vitest `vi.doMock` | Intercepts ESM imports only — never use it to test CJS `require` paths |
| Vite/Roltdown optional deps | Externalized at build time — verify the artifact references the module, not just that tests pass |

## Weaknesses (updated Cycle 5 — 2026-12-10)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Closure scope in nested functions** | `detectJwtVerification` TS2304: variables in try block not visible to functions defined after try-catch | TypeScript compiles but errors only caught at lint/analysis time; runtime would work (hoisting) but static analysis fails |
| **Dead code after return** | `isAlgorithmsProperty` + `handleDecodeCall` defined after `return` in `handleVerifyCall` | Unreachable code that TypeScript still tries to type-check, causing false "cannot find name" errors for subsequent functions |
| **Brace nesting errors** | `else if` incorrectly nested inside for-loop in `handleSignCall` | Parse error on build; easy to miss in code review |
| **Missing blank line between functions** | `export function findJwtCall` immediately after `}` caused parse error | Rolldown/Vite parser sensitive to ASI boundary between function declarations |

## Weaknesses (updated Cycle 6-8 — 2026-12-10)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Duplicate constant declarations in refactored files** | `buildOutput.ts`, `gitLog.ts` had `const input`, `const lines`, `const out`, `let skipped`, `const state` declared at module top AND inside main function | Parse error on build; caught by Vitest transform. Fix: single declaration in main function scope. |
| **State mutation via primitive boolean** | `gitLog.ts` used `subjectSeen: boolean` in state object but reassigned local variable instead of mutating object property | State not persisted across iterations; subject detection failed for second commit. Fix: use object reference `{ subjectSeen: false }` and mutate property. |
| **Graph decoration space handling** | `stripGraphDecoration` removed `*` but left spaces; subject detection regex `/^    \S/` needed 4+ spaces, not exactly 4 | Graph-mode subject lines (e.g., `*     subject`) after strip became `     subject` (5 spaces) — exact-4-space regex failed. Fix: `/^ {4,}\S/`. |
| **Helper extraction temporarily increases function count** | Quality Budget: Functions >20 lines rose 262→267 (+5) while complexity >10 fell 67→62 (-5) | Ratchet logic: net function count may rise during refactor, complexity must trend down. Documented in AGENT_METRICS. |
| **Validation function complexity** | `plugin-loader.ts` validateManifest had 13 cyclomatic complexity from sequential if-throw chains | Decomposed into 4 focused helpers (validateRequiredFields, validatePluginIdFormat, validateCapabilities, validateCapability) each ≤3 complexity. Pattern: replace sequential validation chains with extracted methods. |

---

## Lesson (2026-12-12, Cycle 16) — gates that measure the wrong set, and artifacts that lie

**Weakness class: a gate can pass while measuring nothing, and a build can succeed while shipping a package that cannot run.**

1. **Every gate in this repo excluded tests by DIRECTORY, not by file kind.** `tsconfig.json` (no `src/**/test/**`), `quality-budget.ts` (no `.test.ts` outside `src/tests/`), `observability-check.ts` (no `src/**/test/`). Each gate's own comment claimed the exclusion existed. Net effect: `tsc --noEmit` failed with 175 errors, and two other gates measured test files as shipped code. **When a gate says it excludes something, verify the filter actually matches those paths before trusting the verdict — in either direction.**
2. **A SIGBUS-on-launch toolchain bug looks exactly like a config bug.** `vp pack` exited 135 with zero output under `--no-config` and in an empty directory, which made the project's `vite.config.ts` look guilty for hours. A clean `npm ci` fixed it. **Before debugging config, reinstall dependencies; a corrupt native binding produces no diagnostic at all.**
3. **A comment can break a build.** A JSDoc block containing a `*/` sequence closes early and turns the rest of the comment into code. One line, whole build dead. **Never assume a red parse error means broken logic — read the literal bytes around the reported column.**
4. **Runtime dependencies must be declared, or the artifact ships broken.** `parserWorker.js` requires `@typescript-eslint/parser`; the package declared it nowhere, so it worked locally (hoisted transitive devDependency) and would have crashed on every consumer install. **A runtime `require()` inside a copied asset is a dependency declaration that `npm install` cannot infer.**
5. **Bundlers hoist shared code, and path-based loaders break silently.** `resolveWorkerPath()` carried its own comment claiming the ancestor walk kept the search correct; the walk simply started one directory too high, so a built package could never find its worker while the source tree always could. **Any `import.meta.url`-relative resolution needs a test that runs against the BUILT output, not only the source layout.**
6. **A ratchet gate reports the accumulated drift, not your change.** Gate 5 failed at 289 against a baseline of 156, but the working tree already measured 338 before this cycle touched anything, and the difference is spread across files this cycle never opened. **Attribute a ratchet failure by measuring the committed tree, and per-function by re-measuring with the edit removed — otherwise you either blame yourself for someone else's debt or "fix" it by moving the baseline.**

## Weaknesses (updated Cycle 29 — 2026-12-13)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Helper functions inside class body** | `resolveParentId`, `checkSessionLimit`, `createChildSession`, `registerChildMetadata` declared inside `MultiSessionManager` class body without `async`/`static` | OxC parser: `Expected ';' but found 'Identifier'` on every method after the helper |
| **Missing `await` on async rollback** | `handleValidationError` called `rollbackAll(backups, cwd)` without `await` | Rollback never completes; files stay modified after failure; tests assert rolled-back content but get modified content |
| **Wrong argument to `resolveRealCwd`** | `resolveRealCwd(absolutePath)` instead of `resolveRealCwd(absoluteCwd)` | Symlink containment check fails: real CWD resolved from symlink target instead of actual CWD, allowing path traversal |
| **Vitest `vi.mock` mock isolation** | `vi.mock('fs/promises')` mock implementations lost when `vi.resetModules()` re-imports the module | Test failures on skill-reader error-path tests; mock `readFile`/`stat` implementations not applied |

---

## Lesson (2026-12-13, Cycle 28) — a green build can ship an empty runtime

**Weakness class: a build that passes every declared gate and produces a product that boots with nothing in it.**

1. **`vp pack` flattens every module to the root of `dist/`, so `__dirname` stops meaning what the source tree meant.** Five separate path-based loaders (`getPluginsPath`, the two skills-dir resolutions, `defaultCommandsDir`, the child worker) each computed a path that was correct in `src/` and wrong in `dist/`. The plugin one was quiet: `PluginLoader.loadAll()` returns without throwing when `pluginsDir` does not exist, so the package shipped with **0 plugins, 0 capabilities** while `--help`, `--version` and `session` all looked perfectly healthy. **When a loader's target directory is missing, treat "quietly returned nothing" as a failure mode to test for, not a success.**
2. **A path a bundler cannot see must be declared, not just fixed.** `new Worker(path.join(__dirname, ...))` is invisible to the bundler, so no amount of path correction helps — the script is never emitted. It needed a `pack.entry` glob. **Ask of every runtime asset: can a bundler see this reference? If not (`new Worker`, computed `import()`, `__dirname` join), it needs either an entry or a per-layout resolver, and a test that runs against the built output.**
3. **Two files resolving one asset two different ways is the duplicate that bites.** `read_skill` looked for `dist/skills`, the dynamic skill list for `dist/skill-reader/skills`. Both wrong, differently, so a fix to one left the other broken — and both were "covered" by tests that only exercised the source layout. **A path-based asset gets ONE owning resolver module; otherwise the second copy drifts silently.**
4. **The gate that was missing was the one that mattered.** The repo declared 12 gates and all were green, yet nothing imported a single shipped module. "The build produced files" is a weaker claim than "the shipped files load". **A packaging gate must load the artifact (import the module, read the skill, run the bin), not list it.** Gate 4 now exists for this and runs in `npm run ci` and CI.
5. **`npm link` failures are diagnostic, not mysteries.** The bin symlink, the shebang, the exec bit and three of four command families worked; only the agent path failed. Reporting "rakuta doesn't work" without separating "the bin runs" from "the runtime loads" would have sent the investigation into the wrong tree for hours. **Reproduce per command family before theorising.**

## Weaknesses (updated Cycle 31 — 2026-12-14)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **"Pre-existing" used to skip a gate** | Commit 76d9753 skipped pre-commit for 2 lint errors, calling them "pre-existing, not related to this change"; commit a24160b then claimed "Tests: 3712 pass / 0 fail" while the tree it produced failed 4 tests + added 1 TS error | A commit that gates are allowed to skip is a commit nobody audited. "Pre-existing" is a statement about the tree, not a permission: the next merge inherits the red gate. Fix: measure the tree, attribute each finding to its introducing commit (git log -S / git blame), never carry "pre-existing" past one cycle — this cycle's 3 build errors were carried across at least 3 commits |
| **Refactoring creates orphan duplicates silently** | `skill-reader.ts` gained a byte-identical `runCommand` next to the original `executeCommand`; `prompt-hooks.ts` kept a full second copy of the /goal read+error logic after `goal-command.ts` had the real one | Extracted helper added, call sites partially rewired → old copy orphaned. Only `no-unused-vars` or a failing error-branch test notices. Fix: when extracting a helper, grep the old name in the same file; when an error-handling test fails with the "swallowed" message, suspect a second copy before suspecting the logic |
| **Mock drift: test mocks don't track source imports** | `cli-startup.test.ts` mocked the SDK without `parseArgs`; `src/cli/args.ts` added a lazy `import()` of it, so the mock became a runtime landmine that only fires on the agent-code path | Tests that pass on the fast paths (--help/--version/session) and fail only on the runtime path. Fix: after adding an SDK import to a CLI module, re-run the file's whole suite; a vi.mock factory is a contract, review it in the same diff as the import |
| **Off-by-one in count-then-gate limiters** | `getOrInitRateLimitEntry` init `count: 1` + `checkRateLimit` gate-then-increment → first request counted twice; `rateLimitPerMinute: 2` allowed exactly 1 call | Rate limiter denies legitimate traffic one call early (availability, not security). Signature: "limit N, but N-1 calls allowed". Fix pattern: gate reads count, THEN increment; init at 0 |
| **Cycles enter through shared constants** | `saver-stats.ts` imported `PROVIDER_ID` values from `opencode.ts`/`kilo.ts`, which import `recordSavings` back | A dependency-cruiser `no-circular` warning on two files that "obviously don't call each other" — the edge is a string constant. Fix: constants live in an import-free module; lanes re-export (public API preserved) |
- **Bare re-export creates no local binding** | `export { KILO_PROVIDER_ID as PROVIDER_ID } from './provider-ids.js'` in kilo.ts/opencode.ts: both lanes still use `PROVIDER_ID` inside their `recordSavings` call sites | Type-check fails (`Cannot find name 'PROVIDER_ID'`) and the runtime value is `undefined`. Fix: `import { KILO_PROVIDER_ID }` + `export const PROVIDER_ID = KILO_PROVIDER_ID`.
- **Green scoped tests ≠ green gate** | After the provider-ids edit, `vitest run` (strips types, never resolves bindings) passed 556 ofm tests and `architecture-check` was clean — only `vp check` (pre-commit) caught the broken binding | Rule for this repo: after ANY source edit, re-run `npm run check` before claiming green. Vitest cannot see a missing local binding; oxlint/tsrs can.

## Weaknesses (updated Cycle 32 — 2026-12-14)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Extractions that lose a binding or a contextual type** | 5 regressions this cycle, ALL from my own extractions: (a) `loadSkillCore` — `return helper()` without `await` inside try → rejection escaped the catch; (b) compaction helper return widened `'text'` to `string` without a contextual type; (c) bare `export { X as Y } from` left `PROVIDER_ID` unresolvable in the lane files; (d) removing `executor.validateArgs` broke 8 tests that called it via `as any`; (e) `registerTeamOpsRenderer` anon callback duplicated after the first extraction | Pattern: extract a helper → run the FILE'S tests → run `npm run check`. Vitest strips types (misses b,c), scoped tests alone miss (b). The full-file suite catches (d, e). All three, every time. |
| **Bucket/series key aliasing in metrics** | `labelKey(labels, le?)`: omitting `le` makes every bucket key identical to the series key — silent double-count + every exposition line shows the total | Any metrics code must have a test asserting per-bucket values differ per bucket; a passing `format()` smoke test proves nothing |
| **"Pre-existing" TODO notes rot silently** | TODO.md's P1 (chains.ts/fingerprint.ts) was refactored 2 cycles earlier; the note still listed it as the top offender | When a cycle starts, re-MEASURE every queued item before working it; a stale queue sends the next cycle to redo finished work or skip real debt |
| **God Object counting that only counts classes** | AGENT_PROFILE said "13 God Objects" (stateful classes) while 34 files were >300 lines | Recount by file nature: true God Objects, cohesive function collections (length ≠ debt: dimensions.ts is 1103 lines of 41 independent testable functions), fat-function modules, content/data files |

## Weaknesses (updated Cycle 33 — 2026-12-14)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Replacing a renderer with a generic factory drops pinned contracts** | Capability router's `renderResult` was swapped for a shared factory; 3 tests went red — the factory lost (a) delegation to the capability's own `renderResult`, (b) lookup through `details.capabilityId` ONLY, (c) the `startedAt`/interval lifecycle. Same class as Cycle 32's binding-loss regressions | Symptom is "unrelated" test failures 2 files away. Fix pattern: factories for the VISUAL layer only; domain behavior (registry, delegation, timers) stays in a thin domain wrapper that owns the contract. Before deleting a named renderer, list every behavior its tests pin and confirm the replacement reproduces each one |
| **Assuming a theme object shape in shared UI code** | `top-tier-renderer.ts` called `theme.bg()` unconditionally; the repo's own test mocks expose only `fg`/`bold` → 9 crashes | Shared TUI helpers must degrade on missing theme methods (`typeof theme.bg !== 'function'` → foreground-only). A mock theme is a contract signal: other hosts may pass an equally minimal theme |
| **`Container` vs `Box` for background-bearing tool rows** | `CapabilityResultRenderComponent extends Container` (no `bgFn`, no `applyBg`, no pad, no `\x1b[2K`) produced the "gờ sẫm" artifact; pi-tui's own `ToolExecutionComponent` and the `edit` renderer both use `Box` + `setBgFn` | Terminal background residue after a state transition. Rule for this repo: any tool row with state-colored background extends `Box` (or a shared `Box`-based component), never `Container`; `Container` is only for layout grouping of foreground-only text |
| **Two copies of the capability renderer drifted** | `extension.ts` and `capability-renderer.ts` both define a near-identical `CapabilityResultRenderComponent` + `rebuildCapabilityRenderComponent` (Shotgun Surgery, anti-pattern §4.4) | A fix applied to one copy leaves the other broken. Now a single shared module; the duplicate in `capability-renderer.ts` should be deleted once its importers are confirmed (P2, tracked) |

## Weaknesses (updated Cycle 34 — 2026-12-14)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Counting without measuring** | I stated the orphan test file held "25 tests"; the real count was 19. The error absorbed silently because the net suite delta (3773 → 3772) happened to be arithmetically consistent, hiding it | Any "N tests" claim must be produced by counting or by the runner, never recalled. Fix: derive counts from the file (`it(` occurrences) or from a scoped vitest run before writing them into a metric entry |
| **Pipe masks a gate's exit code** | `npm run quality-budget \| tail -8; echo $?` printed the [ERROR] ratchet failure yet reported EXIT=0, because `$?` was `tail`'s status | §20 violation committed by the agent itself. Fix in this repo: capture with `cmd > /tmp/x.log 2>&1; echo $?` (redirect, never pipe, when the verdict matters) |
| **Absolute line-count assertions across a component contract change** | Porting 19 assertions onto the shared `Box`-based component failed 3 counts on the first run — the new component adds a header row and `Box` padding the old one did not have | When porting tests to a component whose framing changed, MEASURE the new composition with a probe before writing the number; a guessed count looks like a product bug |
| **Adopting a shared component for uniformity is a defect risk** | The Cycle 33 queue said "adopt the shared renderer in memory/todos/bash_action/git-status"; those renderers are foreground-only, cannot exhibit the artifact class, and would gain a semantically wrong `$ <name>` header | Queue items are candidates, not orders. Each must pass "is this actually broken?" before execution; §14 Surgical forbids refactoring what is not broken. Recorded as a deliberate non-action with justification |

## Weaknesses (updated Cycle 35 — 2026-12-14)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Queue debt-rot: "God Object" as a length label, not a measured one** | The P1 queue listed team-manager (975), todos-tool (772), extension.ts (690), plugin-loader.ts (603). The repo's own gate measures **0 functions >25 lines in team-manager** and **0 complexity >10 repo-wide** — they are cohesive collections, not God Objects. Two cycles of queue work could have been spent splitting files with no gate improvement | A queue entry that names a file without naming a FUNCTION and a MEASUREMENT sends the next cycle to refactor what is not broken. Fix: every queue entry carries file + function + measured value, or it is not a queue entry |
| **My own measurement script lied convincingly** | A 20-line regex script reported "9 functions >25 lines" in team-manager — it was counting `if`/`for` statement blocks as functions. It produced plausible, specific, wrong numbers | Ad-hoc measurement code needs the same distrust as ad-hoc product code. Fix: prefer the repo's TypeScript-compiler measurement (quality-budget-lib) over a grep-shaped approximation; when the two disagree, the AST tool wins |
| **A cyclic edge through a duplicated module is also a data bug** | The team-manager ↔ team-registry "cycle" was a duplicate class, and the duplicate was a second singleton: `orchestration.ts` registered on one, `team-manager.ts` unregistered on the other → teams leaked until a double-dispose |architecture-check's no-circular warning pointed at two files that "obviously don't call each other"; the edge was a whole duplicated module. Fix: when a cycle appears between modules that shouldn't interact, diff them before assuming a constant or a type is responsible — it may be a second copy of everything |
| **Test mocks pin import paths, not behavior** | Reverting an unnecessary import-path change in team-widget.ts fixed all 14 failures without touching a test — the tests mock `'../team-manager.js'` and only care that the source still imports from there | An import-path change is a breaking change for `vi.mock` even when the runtime behavior is identical. Fix: before changing where a module imports from, grep its test files for `vi.mock` of the old path; if the change is not required by the goal, don't make it (§14) |
| **An unnecessary "improvement" made during a real fix** | I switched the widget's registry import to the new module for tidiness while breaking the cycle; it was not needed (the cycle ran through a TYPE import elsewhere) and cost a 14-test failure to discover | During a focused fix, any edit that is not required by the goal is a liability. Fix: name the goal, then mark each edit as required-by-goal or defer it |

## Weaknesses (updated Cycle 36 — 2026-12-14)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Gate noise tolerated instead of encoded** | `no-orphans` carried 16 warnings with zero exemptions; the 13 "expected" ones were justified only in the humans' heads. A new genuinely-orphaned file would have been indistinguishable from the tolerated 13 | A gate that is always slightly dirty trains everyone to ignore it. Fix: each expected finding gets an explicit config exception naming its MECHANISM (manifest path / readdir scan / dynamic import outside the prefix) — never a silent tolerance |
| **"Orphan" is a hypothesis, not a verdict** | 1 of 3 orphans (`providers/registry.ts`) was alive: dynamically imported by a script outside the analyzed prefix. Deleting it would have broken `npm run generate-custom-models` | Before removing an orphan: grep static AND dynamic import forms, search the built dist, and check whether the consumer sits outside the analyzed prefix. A file can be an orphan to the *rule* and load-bearing to the build |
| **A dead module can be a duplicated module** | Both remaining orphans were not merely unused — `validate-context.ts` was duplicated 7× inline, and `auto-continue-controller.ts` was duplicated 8-symbols-deep by the very hook that should have consumed it. Dead code + a live copy is worse than either alone | When a module is an orphan, diff it against the live code that does the same job BEFORE deciding use-or-remove; "remove" can silently bless the duplicate as the only copy |
| **Timer handle dropped without clearTimeout** | `handleOnCommand` set `state.idleTimer = null` with no `clearTimeout` — the pending timer kept its callback and still fired (enabled → follow-up), so enabling twice could send two follow-ups | Any `timer = null` next to a `clearTimeout` elsewhere in the same file is a leak. Pattern: clearing state and cancelling the OS timer must happen together, or the orphaned callback re-enters with stale assumptions |
| **Tolerated findings reappear after a refactor** | After the rewire, the same ratchet that was green failed on MY new 29-line export function — the gate only stays green if every new edit re-measures | A green gate is a snapshot, not a property. Rule re-confirmed: after ANY edit, re-run the gate before claiming green — including gates that passed a minute earlier |

## Weaknesses (updated Cycle 37 — 2026-12-14)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **A compat-surface claim in a comment is a hypothesis, not a fact** | `program-name.ts` asserted the `jf` spelling survives in "the Prometheus metric names" — I almost filed that as stale documentation before grepping `stats.ts` and finding 6 real `jf_command_*` series. The claim was TRUE, but I had not known that until I measured | Any comment that enumerates what must not change is load-bearing documentation; verify each item it names before editing the code around it. An unverified claim gets "fixed" into a broken contract |
| **"Brand cleanup" looked like a rename task and was not** | 19 occurrences of `jf` split into 3 un-renamable contracts (session tag type, 6 metric series, a typed command token), 6 misleading comments, 1 internal artifact prefix and 1 duplicate file. A global find-replace would have orphaned every tag, broken every dashboard, and broken `/prompt jf` | Fan-out strings are not equal just because they share a spelling. Classify by *who depends on the value* (persisted data, scraped metrics, typed commands) before touching any of them |
| **Duplicated data files drift in their metadata too** | The duplicate prompt's `sourceInfo.path` still pointed at `src/buildin/...` — a directory removed in an earlier migration. Only the copy that stopped being edited kept the stale path | When consolidating a duplicate, diff the *metadata* fields, not just the payload: the field nobody edits is the one that goes stale, and it is usually the one users see (provenance) |

## Weaknesses (updated Cycle 38 — 2026-12-15)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **The test environment can hide a channel bug** | `logger.test.ts` spies `process.stdout.write` and asserts stdout stays clean — and passes — while the real CLI leaks every info/debug to stdout. Vitest replaces the global `console`, so `console.info` never reaches the spy. The bug survived every unit test for its whole life and was caught only by the CLI contract gate | Any assertion about *which stream* a message lands on must be verified at the process boundary (spawn the built CLI, split the channels), not only inside a framework that replaces the global console. Unit tests prove the code path; only the contract gate proves the channel |
| **Running a convenient subset of gates for 5 cycles** | I ran tsc + vitest + architecture + budget + build + artifact every cycle and never `vp check` (lint) — my own Cycle-33 file sat with 4 lint errors from the day it was written, and I reported "TSC_EXIT=0" as if it were the static-analysis gate | A gate that is never run is not green, it is unknown. Fix: when the queue empties, run the FULL pipeline (`make all-gates`) as the cycle's work — the accumulated state is the thing being verified |
| **A refactor leaves an orphan chain, and `no-unused-vars` is its only detector** | Cycle 34 rewired `extension.ts` to `rebuildTopTierComponent`, orphaning 12 local helpers (`extractOutput`, `renderOutput`, `renderSpinner`, `renderErrorHint`, `renderTiming`, `styleOutput`, `previewChild`, `cachedTruncation`, `previewLines`, `truncateToVisualLines`, `keyHint`, `formatDuration`) — "definition-only" by occurrence count, invisible to tsc/vitest | Same signature as Cycle 32/36: extracted helper added, call site rewired, old copy orphaned. Fix: after deleting a renderer/consumer, count occurrences of every helper it used (`grep -c`); a helper with exactly 1 occurrence IS its own definition and is dead |
| **A test can pin the mechanism of the bug it is supposed to prevent** | 5 tests asserted the removed console echo (`spyOn(console, 'info'|'warn'|'error')`), i.e. they enforced the very mechanism that leaked to stdout. They passed for the whole life of the leak | When a test asserts a *mechanism* (which function was called) rather than a *contract* (what reached stderr, at what level), it fossilizes the implementation — including its bugs. Fix: assert observable contracts; when an implementation detail must change, re-pin the contract, not the detail |
| **Duplicated test files diverge silently — and my first count of them was wrong twice** | `context-logger.test.ts` existed in **THREE** places, not two: `src/tests/extensions/` (12 tests, current superset), `src/extensions/__tests__/` (6 tests, stale English copy), `src/extensions/` (5 tests, stale Vietnamese copy, no doc comment). Cycle 38's entry called the pair "byte-identical" — never measured, and false: 137 differing lines between just two of them. Cycle 39 deleted both stale copies after proving the superset covers every test assertion-by-assertion (incl. the discovery assertion, which lives in the survivor's `handler()` helper) | **Rule learned the hard way**: (1) before claiming two files are duplicates, md5 them; (2) before claiming you found ALL the duplicates, enumerate by basename across the WHOLE tree — my first search compared only two directories and missed the third copy entirely; (3) before deleting either, list both test-title sets (they may use different languages/naming) and prove the survivor covers each one |

## Weaknesses (updated Cycle 40 — 2026-12-15)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **A gate can exist and still never run** | Gate 5b (`mutation-check`) sat in the Makefile while `all-gates`, `npm run ci` and `.github/workflows/ci.yml` all omitted it — the §16 mutation target had never been enforced anywhere in the project's life | Same signature as the Cycle-38 lint miss: the gate exists, is documented, and is referenced by no pipeline. Detection: enumerate the directive's required gates and diff them against what the pipelines actually invoke — a gate in a Makefile alone is documentation, not enforcement |
| **My own gate-wiring edit introduced a red CI** | I added a workflow step calling `npm run mutation-check` when that script did not exist in package.json. The commit that "fixed" the missing gate would have failed every CI run | Editing CI/pipeline config is a product change: run the exact command CI will run, from the exact path it uses (`npm run`, not the make target), before claiming the pipeline is green |
| **Documented cost is not measured cost** | Adding ~100s to CI was a decision I could have guessed at ("mutation testing is slow"); I measured it twice (100s wall) instead, which is what made the wire-in defensible and the revisit rule concrete | For any gate added to a per-push pipeline, measure its wall time first and write both the number and the condition-for-moving-to-schedule into the config |

## Weaknesses (updated Cycle 41 — 2026-12-15)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **A test file can cover a different file than the one it sits next to** | `src/extensions/master-tool/__tests__/mutex.test.ts` sits two directories from the shared Mutex it appears to cover, and actually tests `master-tool/utils/mutex.ts` — a second Mutex implementation with `tryLock`. The shared one (used by `todos-tool`) had zero real coverage for its whole life, and the mutation gate proved it: 13/13 survivors on the first product run | A suite that imports a sibling/relative path is not evidence about the module you think it covers. Detection: the mutation gate, or a coverage report read per-file. Fix: the suite now lives at `src/extensions/utils/__tests__/mutex.test.ts`, next to the module it defends |
| **Two implementations of one primitive, both in production** | `src/extensions/utils/mutex.ts` (77 lines, no tryLock) and `src/extensions/master-tool/utils/mutex.ts` (49 lines, tryLock) are both imported by production paths (state-manager/counter/todo-manage vs todos-tool). §4.4, not yet consolidated | A fix to one does not reach the other; a defect in one is invisible to the other's tests (exactly what happened). Tracked as P2 consolidation — deferred this cycle per §14 surgical, not skipped |
| **Hanging mutants make a mutation gate look expensive** | Adding 2 product targets took Gate 5b from 100s → 525s, almost entirely vitest's 30s default test timeout burning on mutants whose only effect is a hang | The gate's cost is dominated by failure MODES, not by suite size. Fix: per-target `testTimeoutMs` (5s, 50x §16's own unit budget) — 525s → 244s. Any mutation gate added to a per-push pipeline needs this cap from day one |
| **My own gate metrics went stale the same cycle that wrote them** | Cycle 40 documented "~100s wall, 39 mutants"; by the end of Cycle 41 the real numbers were 244s and 52. The old claim sat in the Makefile and ci.yml, both of which a future reader would trust | A cost claim in config has a shelf life of one change. Fix: Cycle 41 rewrote both numbers and marked the old ones as history rather than deleting them — the trajectory is information too |

## Weaknesses (updated Cycle 43 — 2026-12-15)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **A mechanical lint/type cleanup can delete a load-bearing token** | The working tree removed 14 files' `@ts-ignore` comments; one hunk in `handleGenericSubtool` took the `await` with it. Result: `tool.execute(...)` returned a Promise, so `result.content`/`result.isError` were permanently undefined — every generic sub-tool call reported "no content, no error". **A failed read looked like an empty success**, and the suite caught it only because two tests happened to pin exactly that contract | Symptom: 2 tests failing in a file nobody edited this session, with a diff that looks like pure comment removal. Fix pattern: when a hunk's only change is deleting a suppression comment, diff the two lines character-by-character — `git show HEAD:<file>` next to the working copy — before concluding it is comment-only. Rule adopted: never ship a "comment-only" edit without a scoped test run of the touched file |
| **"Record never written" is a real state, not a rounding error** | Commit 6d71eb8 shipped the mutex consolidation with code comments labelled "Cycle 42", and wrote only Cycle 41's entry — so AGENT_METRICS, AGENT_PROFILE and EVOLUTION all omitted a completed, shipped behaviour change (two implementations of a concurrency primitive becoming one). Found only by reading HEAD after the queue came up empty | Symptom: the queue says "tracked P2, deferred" while the code says "done". Fix: when a cycle starts, diff the queue's OPEN items against HEAD before re-measuring — an item may already be closed in code and open only in the record. Records are recovered by measurement (`git show HEAD:<file>` + a full gate run), never by trusting the queue |
| **The aggregate coverage gate hides whole subsystems** | 26 of 209 files were below 50% branch while `coverage-gate` passed at 89.47/83.10/90.35/90.77 — the entire live `session-tool` subsystem (registered by factory.ts, imported by the health capability) sat at 23.94% stmts with 8 files at literally 0%. The gate measures the mean, and the mean was carried by the rest of the tree | Symptom: a green coverage gate next to a subsystem nobody has ever imported in a test. Fix: read `coverage-summary.json` per file (`node -e` one-liner in the cycle log), sort ascending, and treat "files with branch <50%" as a queue input — not the aggregate. The proof that this works: the 7 files that got suites this cycle are now at 100%, the 17 that did not are still low |
| **An extracted module can be dead while its duplicate runs** | `auto-continue.ts` kept its own inline copy of the reminder discovery (root walk + `AUTO-CONTINUE.md` read + fallback) while the extracted `auto-continue-reminder.ts` was imported by nothing but its own test — so every fix made to the tested copy could never reach the shipped hook. Same signature as the Cycle 32 skill-reader/goal copy, the Cycle 36 auto-continue state machine, and the Cycle 41/42 mutex | Symptom: a module with 100% coverage and zero production importers. Fix: grep the importer list of every "tested" helper before trusting its suite; the test file's own import is not evidence of production use. Fourth occurrence — this is now a standing check, not a one-off |
| **A production instruction can point at a file that does not exist** | `auto-continue.ts` and `auto-continue-reminder.ts` both tell the agent to "continue next task in docs/TODO.md"; both the root `TODO.md` (deleted in the staged change) and `docs/TODO.md` (deleted in a946350) were gone. The autonomous loop was being handed a queue that is not in the tree | Symptom: none — the string is a sentence, not a path lookup, so nothing fails. Fix: grep every path-like token in production strings (`*.md`, `docs/`, `src/`) against the tree; a dangling reference in a user/agent-facing message is a defect with no error signal |

## Weaknesses (updated Cycle 44 — 2026-12-15)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **An `async` event handler with no try/catch is a silent failure, not a crash** | `session-tool/index.ts`'s `session_start` handler called `api.registerTool(createSessionTool())` bare. `createSessionTool()` → `resolveManager()` → `initializeSessionTool()` → `getCurrentRuntime()` throws when no runtime is set (a boot-order change, a mis-wired test host, an embedding SDK user). Because the handler is `async`, the throw became an **unhandled rejection**: no caller, no stack in the CLI's output, and the session tool simply never appears. Found by writing a test that called the handler with a broken `api` — vitest failed the ENTIRE run with `Unhandled Rejection` | Symptom: "the `session` tool is missing" with no error anywhere. Fix: every `api.on(...)` async handler wraps its body in try/catch + `logger.error` (error level, visible at the default `warn` gate). Detection: any async handler with an unguarded call — grep `api.on(` in extension modules |
| **A mock path is relative to the TEST, not to the module under test** | `src/extensions/session-tool/__tests__/index.test.ts` mocked `'../../runtime/context.js'`, which from `__tests__/` resolves to `src/extensions/runtime/context.js` — a path that does not exist — so vitest silently used the REAL `getCurrentRuntime`, which threw "Runtime not set". The test failed for the wrong reason and would have been "fixed" by deleting the assertion | Symptom: a mocked seam behaves as unmocked, and the error message names the real module. Fix: count the directory levels from the test file (`../../../` from `__tests__/`), and when a mock appears not to apply, log the resolved path before theorising about the product |
| **A "conservative" classifier branch can be unreachable in practice** | `extractSessionIdFromPath`'s `base ? \`session_${base}\` : \`session_${filename}\`` — every non-alphanumeric character maps to `_`, so `base` is empty only for a file literally named `.jsonl`. The fallback arm is reachable, but by exactly one input shape | Symptom: a branch that coverage shows as uncovered no matter how many cases you write. Fix: pin the one input that reaches it (and say so in the test name), or mark it `[NOT TESTABLE: reason]` — never leave a branch silently uncovered and unexplained |
| **Classifier ORDER is a contract that only a test documents** | `deployment.ts` checks the cloud indicator list before the serverless one, so a `firebase` dependency classifies as `cloud`/`gcp`, never as `serverless`. My first test asserted the opposite and failed; the product is right and the order is intentional | Symptom: "why did my vercel project detect as cloud?" — answered only by reading the source. Fix: a test per precedence pair, naming which list wins and why. Same class as the Cycle-37 `jf` lesson: a value shared by two consumers needs its owner documented |

## Weaknesses (updated Cycle 45 — 2026-12-15)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **A rollback that reads state it has already overwritten restores the wrong thing** | `switchTo`'s catch called `this.registry.setActive(this.registry.getActive()?.id ?? this.rootSessionId!)` — but `setActive(sessionId)` had already run, so `getActive()` returned the FAILED target. Proven with a probe: after a failed switch the registry reported `session_root` active while the runtime was still on `/sessions/child-1.jsonl`. The manager's own invariant (registry.active === runtime's session) was silently broken by the very code meant to protect it | Symptom: "the registry says I'm on X but the runtime is on Y" — the worst failure mode here, because every later `switchTo` refuses ("Already active") for a session the user is not actually in. Fix pattern: capture the pre-state into a local BEFORE mutating, restore the local. Detection: any catch block that re-reads the value it is supposed to restore |
| **A "natural" naming assumption hides an important semantic** | I assumed `createChild()` twice yields two siblings under the root. In fact `resolveParentId` prefers the ACTIVE session and creating a child makes it active, so consecutive calls build a CHAIN — and `getChildren()` (direct children of root) holds only the first. The `session create` tool therefore branches from wherever the agent currently is, which is intentional but undocumented | Symptom: `switchToChild(1)` throws "out of range" even though two sessions exist. Fix: pin the semantics in tests (done) and state the chain rule next to `resolveParentId`; an agent-facing doc line would stop the next reader re-deriving it |
| **Same-millisecond `createdAt` makes "most recent first" an artefact** | `mostRecentFirst` and `registry.list()` both sort by `createdAt` DESC; two sessions created in the same millisecond tie, and V8's stable sort keeps insertion order — so index 0 is the OLDER session. My first ordering test failed on exactly this | Symptom: an ordering assertion that passes or fails depending on machine speed. Fix: leave a real gap (`await tick(2)`) when a test asserts order; and treat the tie-break as an implementation detail, never as a contract. A queue item: give the sort a deterministic secondary key (insertion order) or a monotonic counter |
| **A comment can break a gate that was green a minute earlier** | My 5-line explanatory comment on the `switchTo` fix pushed the function to 26 lines → the quality-budget ratchet failed at **41 → 42** in the middle of an otherwise green `make all-gates` run. Third occurrence of "my own edit tripped the repo's gate" (Cycles 36, 43) | Symptom: a full 10-minute pipeline dies at Gate 5 with no test failure at all. Fix: run `npm run quality-budget` (2s) immediately after any edit to a measured file — it is far cheaper than discovering it 4 minutes into `all-gates`. Keep explanatory detail in AGENT_PROFILE, not in the hot function |

## Weaknesses (updated Cycle 46 — 2026-12-15)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **A documented flag whose code does the opposite** | `compaction/algorithm.ts` `computeCutoffIndex` returned `0` for `preserveRecent: false`. `cutoffIndex` is the first PRESERVED message, so 0 = "preserve everything" — while the tool's own parameter documents "Keep most recent messages untouched" (default true). A user asking for the opposite behaviour got a no-op compaction, and no test existed to notice | Symptom: a parameter that appears to have no effect. Detection: for every boolean parameter, write BOTH branches and assert they differ. Here the two branches differed only in the direction nobody expected |
| **A budget that is compared, never spent** | The same function compared `recentTokensEstimate` (30% of `maxTokens`) against each message in isolation and never decremented it. For uniform message sizes every message "fit", so the recent tail was always fully preserved regardless of budget size — the loop could not fail, so the bug was invisible to any single-case test | Symptom: "make the budget smaller" has no effect. Detection: assert MONOTONICITY — a bigger budget must preserve more, a smaller budget must preserve less. That one property test catches the whole class |
| **A mock that captures a value instead of a binding** | `vi.mock('../models/index.js', () => ({ KILO_MODELS_ALL: roster.KILO_MODELS_ALL }))` froze whatever the array held when the factory first ran. `registerKiloProvider` reads the binding per call, so it always saw an empty roster and the two "falls back to the roster" tests asserted `[]` — green, and meaningless | Symptom: a test that passes for the wrong reason, usually discovered when a LATER test in the same file needs the real value. Fix: export a getter (`get KILO_MODELS_ALL() { return roster.KILO_MODELS_ALL; }`) whenever the module reads the import at call time. Rule: a hoisted mock whose subject is read lazily MUST be a getter |
| **Ordering of the checks in an HTTP error path decides what the operator learns** | `fetchKiloModels` parsed the body before `if (!response.ok)`, so a 503 with an HTML error page threw "listing was not JSON" — losing the status code, the only useful field. A 200 with a bad body still gets the parse error, which is correct | Symptom: an error message that describes the symptom (unparseable body) instead of the cause (HTTP 503). Rule: in a fetch helper, check `response.ok` BEFORE parsing the body; the parse error is for 200s only |
| **A mock path relative to the wrong directory loads the real module** | `vi.mock('./session-store.js')` in `src/cli/__tests__/run-agent.test.ts` resolves to `src/cli/__tests__/session-store.js`, which does not exist — so vitest silently used the REAL `session-store.js`. The tests that did not need the mock still passed (for the wrong reason) and the one that did failed with a path mismatch. THIRD occurrence (Cycles 44, 46) | Symptom: "the mock isn't applied" with no error about the mock. Rule (now in AGENTS.md): count the directory levels from the TEST file; from `__tests__/` every sibling module is `../x.js`, never `./x.js`. Verify by asserting a value that ONLY the mock can produce |
| **An import of a non-exported name is silently `undefined`** | `src/cli/dependencies.test.ts` imports `resolveSessionFile`, which `dependencies.ts` never exports. The suite has been green for its whole life while pinning nothing about that function — its real behaviour was only reachable through `runAgent` | Symptom: a test file whose imports list a symbol the module does not export. Detection: `grep` each imported name against the module's `export` list — or let `tsc --noEmit` (which DOES resolve bindings, unlike vitest) catch it |

## Weaknesses (updated Cycle 47 — 2026-12-15)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **A gate computed and then ignored** | `src/extensions/utils/logger.ts` `write()` computed `const gated = isEnabled(level)` and then called `writeJsonLogLine(...)` **unconditionally** on the JSON path — `gated` was only consulted on the pretty path. So `PI_LOG_LEVEL=off` did not silence the JSON channel, and neither did any level above the emitted one, while the pretty channel behaved correctly. The module's own doc block says the opposite ("`PI_LOG_LEVEL=off` silences it") | Symptom: "I turned logging off and `--mode json` still emits lines." Detection: for every computed boolean, grep its usages in the same function — a value read once and ignored on one branch is the signature. Test shape: assert `off` in BOTH formats, not just the default one |
| **Two copies of one contract drift in the direction nobody tests** | The same JSON-meta path was uncovered in BOTH loggers (12 + 14 branches), and only driving them from one suite revealed that one honoured the level gate and the other did not. Each file's own suite was green while the two disagreed — the duplication was hiding the divergence | Symptom: per-file tests pass, cross-file behaviour differs. Fix pattern (now reusable): ONE suite with `describe.each([moduleA, moduleB])` over the shared contract. It is cheaper than a second suite and strictly stronger, because it fails on divergence |
| **A test helper that ignores its own argument** | My `subject.create` returned `mod.createLogger(tag).warn` regardless of the `level` argument I passed, so a test asserting "info is silenced by a warn minimum" actually emitted a **warn** — and failed, looking like a product bug. Two of my three first-run failures were this shape | Symptom: a test that fails with a message that contradicts its own intent. Fix: when a helper takes an argument the assertions depend on, make the argument load-bearing in the first case (`create(undefined, 'info')`), not only in later ones |
| **A comment can break a gate that was green a minute earlier (4th)** | Adding one `if (!gated) return;` line to `write()` pushed it from 25 to 26 lines — Gate 5's ratchet failed at **41 → 42** in the middle of an otherwise green pipeline run. The function's 9-line Cycle-38 history comment was the room the new line had to come from | Symptom: a full 10-minute pipeline dies at Gate 5 with no test failure. Fix (standing): after ANY edit to a measured file, run `npm run quality-budget` (2s) FIRST. Long historical comments belong in `AGENT_PROFILE.md`, where the lesson is already recorded; the function keeps the invariant, not the archaeology |

## Weaknesses (updated Cycle 50 — 2026-12-15)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Two modules that each do the reasonable thing, with the contract between them never exercised** | `message-bus.ts` `sendToParent` emitted on `parent`/`message`; `waitForParentMessage` listened on `child:<id>` — a channel nobody emitted. Every `awaitResult` therefore timed out after the full 120s even when the child had already answered. Same class as Cycle 45's `switchTo` rollback (two modules, each sane, the seam untested) | Symptom: "awaitResult always says Timeout, but the child clearly finished" — with no error anywhere, because nothing threw. Detection: for every `emit('x')` grep the matching `on('x')`; a channel with an emitter and no listener, or a listener on a channel nobody emits, is the defect |
| **A private array that looks live** | `sendToParent` iterated `childToParentHandlers`, which no public API ever wrote to — permanently empty, so half the function was dead code and a reader would assume handlers could be registered. Completed the missing `onParentMessage` instead of deleting the loop | Symptom: a `for` loop over a collection that is always empty. Detection: for every collection a loop iterates, grep for the writes that populate it. Zero writers = dead code, and the honest fix is usually to finish the API rather than delete the loop (the sibling APIs `onChildMessage`/`onIncomingMessage` prove the intent) |
| **An ignored parameter is a contract that was never wired** | `sendToParent(message, _childId)` took the child id, prefixed it with `_` because it was unused, and the fix for the dead channel was exactly to use it — the underscore was hiding the missing link | Symptom: a parameter named `_x` in a function whose behaviour depends on the thing it would have identified. Detection: every underscore-prefixed parameter is a design question, not just a lint appeasement |
| **A spy without a mock implementation is still the real function** | `vi.spyOn(bus, 'waitForParentMessage')` kept the original, so the test awaited a REAL 120s timer and hung — I then "fixed" it by pinning the contract on the argument instead, which is both faster and more precise | Symptom: a test that times out at 30s on code that looks synchronous. Fix: when the point is WHICH argument a collaborator received, mock the implementation (`mockResolvedValue`) — do not run the real one |
| **Advancing a large amount of fake time is not a free assertion** | Advancing 119s of fake timers to prove a 120s default cost 30s of real time and proved less than reading the argument handed to the bus | Symptom: a test whose duration is proportional to the constant it asserts. Fix: assert constants by argument, not by waiting them out; leave the waiters to tests that assert the RESOLUTION behaviour (resolve / timeout / cleanup) |

## Weaknesses (updated Cycle 51 — 2026-12-15)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **A count published before the measurement is known to have happened** | `detectRisk` assigned `evidence.riskKeywordCounts = counts` before checking `scanFailed`, so a failed `git grep` published `{high: 0, medium: 0, low: 0}`. The report then rendered "High-risk keywords: 0" for a scan that never ran — indistinguishable from a real zero | Symptom: a dashboard/report that says 0 where the truth is "unknown". Detection: for every `evidence.x = value` or metric publish, find the failure branch and check the assignment is inside the SUCCESS path. Rule: publish numbers only after the measurement succeeded |
| **A writer that overwrites good data with blanks** | The profile writer regenerated `docs/PROJECT_PROFILE.md` on every boot; when detection failed it wrote `LOC: N/A …` over the previous real measurement (`LOC: 99706`), so the failure was self-concealing — the next boot had nothing to fall back to either | Symptom: a measurement doc whose numbers disappear after a bad run. Fix pattern: when a regeneration has no data, skip the write and log — a stale measurement is worth more than a blank one. Detection: any file regenerated on startup needs a "did we actually measure anything?" guard |
| **`N/A` as a placeholder for "could not measure"** | The markdown renderer prints `evidence.loc ?? 'N/A'`, which a reader interprets as "not applicable", not "detection failed". The root cause here is in the report, not the data | Symptom: plausible-looking blanks. Fix: either suppress the write (done) or distinguish the two states in the renderer — never a bare `N/A` |
| **A ratchet hit from an otherwise-correct fix (5th)** | The first version of the `risk.ts` fix added a 4-line comment and pushed `detectRisk` to 29 lines → Gate 5 failed **41 → 42**. Resolved by extracting `scanAllLevels` rather than by trimming the comment | Symptom: a full 10-minute pipeline dies at Gate 5 with no test failure. Standing rule (re-confirmed for the 5th time): run `npm run quality-budget` (2s) after ANY edit to a measured file. A fix that grows a function should become two functions |

## Weaknesses (updated Cycle 52 — 2026-12-15)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **`typeof x === 'object'` is not "is an object"** | `normalizeParams` guarded with `typeof params !== 'object' || params === null`, and `typeof [] === 'object'`, so **a JSON array passed validation**, reached the operation dispatch and failed there with a message naming no cause. For a tool whose guidelines only ever show object parameters, an array is a plausible model mistake | Symptom: a confusing downstream error for an input that should have been rejected at the door. Detection: grep every `typeof x === 'object'` guard and hand it `[]`, `null`, and a Date — the JS type system reports all three as 'object'. Rule: an object guard is `typeof === 'object' && !== null && !Array.isArray` |
| **A parameterless schema moves the whole contract into prose** | `todos` declares `parameters: {}`, so nothing validates what the model sends: every shape lands in `normalizeParams`, whose JSON-string branches (`add_task: '{...}'`, `tasks: 'one, two'`, a JSON-string `name`) existed precisely because models send strings where objects belong | Symptom: a stream of unhelpful errors at the dispatch, each one specific and each one late. Mitigation (chosen): the normalisers accept every shape the model plausibly emits and pin all of them in tests; the alternative — adding a schema — would break the documented `todos({ op: {...} })` convention and is a product decision, queued |
| **An `await import` path one level too high fails with "Cannot find module"** | `'../../extensions/tools/todos-tool.js'` from `src/tests/` resolves above `src/`, so the suite failed to load. 4th occurrence of this class in the repo (Cycles 44, 46, 49, 52) | Symptom: a suite that fails to load, with a path that *looks* right. Standing rule: count the directories from the TEST file — `src/tests/` reaches `src/extensions/...` with ONE `../` |
| **A timestamp field defeats a byte-comparison of two saves** | `saveToFile` writes a fresh `updatedAt`, so comparing the file before and after a second save failed on a field that is *meant* to change | Symptom: "identical" files that differ. Fix: compare the CONTENT (phases/ids/version), not the bytes, when the format carries a timestamp — and say so in the test |
| **`require()` of a TS module path in this runner** | The end-to-end cases used `require('../extensions/tools/todos-tool.js')`, which cannot resolve a TS module here; the top-level `await import` already had the symbol | Symptom: `Cannot find module` inside a test that imported the same module successfully at the top. Fix: reuse the imported binding — one import per module per file |

## Weaknesses (updated Cycle 53 — 2026-12-15)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **An off-by-one in a detector is invisible when a fallback covers the same input** | `inspectJwtSign` read `node.arguments[1]` — the secret — instead of `arguments[2]` (the options), so the HMAC check never fired and **every symmetric-signing finding was missed**. The "JWT used without an RS256 verify" fallback flagged those same calls for a different reason, so nothing ever looked missing | Symptom: a security detector that passes every test while reporting nothing for the input it exists to catch. Detection: for a detector with a fallback, assert the finding for a case where the FALLBACK is satisfied too (a proper verify + a symmetric key) — that is the only case that isolates the primary check. Rule: when two paths can report the same input, test the input twice, once with each path disabled |
| **A gate that counts a truncated line as a violation** | `cli-smoke.ts` required every stdout line to be JSON, but the probe exceeds the 30s `spawnSync` budget (a bogus key makes each provider attempt retry) and a timed-out `spawnSync` **kills the child and returns stdout that can end mid-line**. The gate then failed at Gate 10 — and passed 16/16 on every re-run | Symptom: a gate that fails once and passes on re-run, with no code change. Detection: any check that parses a line-oriented stream must handle an unterminated final line; `spawnSync` with a `timeout` truncates by design. Fix: judge only complete lines, and report truncation as its OWN check — a probe-budget signal is not a channel violation |
| **An expectation copied from a probe taken BEFORE the fix** | Three of my 37 new assertions were wrong on the first run; the most important one (`sign HS256 + verify RS256` → expected a finding, got `null`) is what surfaced the JWT defect | Symptom: a test that fails for the right reason. Fix: when an expectation fails against a probe you took earlier, re-take the probe — and when the new probe and the old one disagree, the product changed (or your first probe was measured differently), never average them |

## Weaknesses (updated Cycle 54 — 2026-12-15)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **A resolver that can only APPEND an extension cannot resolve a specifier that already has one** | `resolveInAllFiles` tried `base + ['.ts','.tsx','.js','.jsx','']`. A TypeScript file imports its sibling as `./b.js` — the convention Node's ESM resolution requires — so the base already ends in `.js` and no appended candidate can ever match: `./b.js` + `.ts` = `./b.js.ts`. **Every such edge was dropped**; run against this repository (233 `.js` specifiers in `src/`) the tree reported `totalEdges: 0` and no cycles, because there were no edges to walk | Symptom: an analysis tool whose output is empty but not an error. Detection: any extension-append resolver needs the reverse case — a specifier with an extension whose TYPED twin exists. Probe with one import and assert the edge count is 1 |
| **A `\\S+` capture swallowing the punctuation of the message it parses** | `parseFailure` used `/processing file (\\S+)/` against `Error processing file a.ts: ENOENT …`, so `details.file` was `"a.ts:"` | Symptom: an error envelope whose filename no consumer can match. Rule: when extracting a token from a human-formatted message, exclude the separators (`[^\\s:]+`), never include them |
| **A fix that adds code can make its own coverage metric worse** | `resolveInAllFiles` gained 6 branch points; the absolute uncovered-path count for the file went 32 → 31 while the percentage rose 76.97% → 77.24%. The ratchet AND the ranking metric both measure the file, so a fix that grows it must add more tests than it adds branches | Symptom: a cycle that fixes a defect and closes with the coverage number flat or worse. Rule: after a fix that adds branches, cover them in the SAME cycle, and report the absolute number honestly rather than the flattering percentage |

## Weaknesses (updated Cycle 55 — 2026-12-17)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Auto-generated and doc files measured as code** | `custom-models.generated.ts` (6947 lines), `default-assistant.prompt.ts` (338 lines) triggered `max-lines` despite containing no logic; ratchet penalized files whose length is not debt | Symptom: quality-budget failing on files no refactor can shrink without deleting content. Fix: `eslint-disable max-lines` with a comment, since these are not hand-written God Objects |
| **Gate-level comments delaying extraction** | `buildOutput.ts`, `gitLog.ts`, `guideline-generator.ts`, `quality_gate.ts`, `plugin-loader.ts` validateManifest each had long JSDoc/history comments that pushed functions over 20 lines when they didn't need to | Symptom: quality-budget failing at 41→42 because of archaeology comments. Fix: move history/rationale to `AGENT_PROFILE.md`; keep the function body itself tight |

## God-Object Queue (Cycle 63 recount — effort from EVOLUTION.md, risk = blast radius)

| Priority | File | Lines | Why | Effort | Risk |
|---|---|---|---|---|---|
| P0 (done) | `tools/bash-actions.ts` | 836 → 33 | Decomposed into bash-action-types.ts, bash-data-structures.ts, bash-executor.ts, bash-help.ts, bash-tool.ts, bash-validation.ts, index.ts | 12-16h (done) | HIGH (done) |
| P0 (done) | `ofm-provider/chains.ts` | 844 → 0 violations | 27+ helpers extracted (slugifyName, hashForName, validateChainEditInput, parseLinkModels, validateChainLinkModels, resolveChainIdentity, validateChainAddFields, linkExhausted, liveWindows, earliestReset, isLastPickDead, isScoredStrategy, scoredTurn, roundRobinPick, fallbackPick) | ~4h (done) | MEDIUM (done) |
| P0 (done) | `capability-system/extension.ts` | 607 → 0 violations | 14 helpers extracted (notifyPluginNotInitialized, showPluginInventory, resolveCwd, listCapabilitiesByTag, buildInnerCapabilityContext, startRouterTiming, resolveCapId, resolveCapParams, routerCommandText, resolveCapabilityId, findCapabilityById, routerDescription, routerOnUpdate) | ~4h (done) | MEDIUM (done) |
| P0 (done) | `tools/todos-tool.ts` | 420 → 0 violations | 9 helpers extracted (applyAddOp, applyUpdateOp, applyRemoveOp, applyClearOp, invalidParamsResult, noOpResult, multiOpResult, buildTodoResult, shouldSaveAfterOp) | ~3h (done) | MEDIUM (done) |
| P0 (done) | `master-tool/command-executor.ts` | 520 → 0 violations | 6 helpers extracted (runWithState, checkRateLimit, validateCommandSchema, validateCommandSecurity, restoreStateIfNeeded, lockMutex) | ~3h (done) | MEDIUM (done) |
| P0 (done) | `capability-system/plugin-loader.ts` | 622 → 0 violations | 4 helpers extracted (pluginsDirExists, registerAndNotify, maybeWatchPlugin, tryLoadNewPlugin) | ~2h (done) | MEDIUM (done) |
| P0 | `team/team-manager.ts` | 833 | 22 methods, concurrency (locks, zombie detection), test flakiness history | 16-24h | HIGH |
| P0 | `tools/bash-actions.ts` | 33 (already done above) | Already decomposed — kept for visibility | — | — |
| P1 | `ofm-provider/fingerprint.ts` | 490 | applyFingerprint 79 lines/28 | included in P1 task | MEDIUM |
| P2 | remainder (session registry/manager, cli.ts, commands, task-manager, memory-tool, tool-template) | 300-460 | Single-responsibility extractions | 1-3h each | LOW-MEDIUM |

## Weaknesses (updated Cycle 55 — 2026-12-17)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Auto-generated and doc files measured as code** | `custom-models.generated.ts` (6947 lines), `default-assistant.prompt.ts` (338 lines) triggered `max-lines` despite containing no logic; ratchet penalized files whose length is not debt | Symptom: quality-budget failing on files no refactor can shrink without deleting content. Fix: `eslint-disable max-lines` with a comment, since these are not hand-written God Objects |
| **Gate-level comments delaying extraction** | `buildOutput.ts`, `gitLog.ts`, `guideline-generator.ts`, `quality_gate.ts`, `plugin-loader.ts` validateManifest each had long JSDoc/history comments that pushed functions over 20 lines when they didn't need to | Symptom: quality-budget failing at 41→42 because of archaeology comments. Fix: move history/rationale to `AGENT_PROFILE.md`; keep the function body itself tight |

## Weaknesses (updated Cycle 56 — 2026-12-17)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Auto-generated and doc files measured as code** | `custom-models.generated.ts` (6947 lines), `default-assistant.prompt.ts` (338 lines) triggered `max-lines` despite containing no logic; ratchet penalized files whose length is not debt | Symptom: quality-budget failing on files no refactor can shrink without deleting content. Fix: `eslint-disable max-lines` with a comment, since these are not hand-written God Objects |
| **Gate-level comments delaying extraction** | `buildOutput.ts`, `gitLog.ts`, `guideline-generator.ts`, `quality_gate.ts`, `plugin-loader.ts` validateManifest each had long JSDoc/history comments that pushed functions over 20 lines when they didn't need to | Symptom: quality-budget failing at 41→42 because of archaeology comments. Fix: move history/rationale to `AGENT_PROFILE.md`; keep the function body itself tight |

## Weaknesses (updated Cycle 57 — 2026-12-17)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **A sync `fs` call converted to async broke existing tests that called it synchronously** | `readSessionTags`, `resolveSessionFile` converted to `fsp.*` async; `session-cli.test.ts` and `run-agent.test.ts` called them without `await` / mocked `existsSync` instead of `fsp.access` | Symptom: `Promise {}` returned instead of array; `existsSync` mock silently ignored. Rule: after converting sync→async, grep every call site and mock for the old symbol; update both call sites and mocks in the SAME cycle |
| **A mock path one level wrong silently loads the REAL module** | `vi.mock('./session-store.js')` in `run-agent.test.ts` resolves to `src/cli/__tests__/session-store.js` which doesn't exist → vitest falls back to real module | Symptom: test passes for the wrong reason; failures only when the real module behaves differently. Standing rule: from `__tests__/`, siblings are `../x.js`, never `./x.js` — verify by asserting a value ONLY the mock can produce |
| **An underscore-prefixed parameter hides a missing link** | `sendToParent(message, _childId)` — the `_childId` was unused until the dead-channel fix needed it | Symptom: `_x` in a function whose behaviour depends on x. Detection: every `_`-prefixed parameter is a design question, not lint appeasement |

## Weaknesses (updated Cycle 58 — 2026-12-17)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Large method hidden inside a class** | `team-manager-impl-core.ts` had `reclaimZombieAgents` (≈40 lines) and `initialize` (≈40 lines) — both >20 lines ceiling; each mixed multiple concerns (sync both directions + reclaim agent logic; init tasks + init task statuses + reset agent statuses) | Symptom: method does too many things; hard to test in isolation; hard to reason about. Fix: extract each concern into its own private method ≤15 lines; the orchestrator method becomes a 3-line call sequence. Rule: after extracting, verify callers still pass all tests and gate stays green |

## Weaknesses (updated Cycle 59 — 2026-12-17)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Large method inside a flat module** | `chains.ts` had `normalizeChains` (~50 lines) and `buildScored` (~25 lines) — both >20 lines ceiling; each mixed filtering/mapping/normalization concerns | Symptom: method does too many things; hard to test in isolation; hard to reason about. Fix: extract each concern into its own private function ≤20 lines; the orchestrator becomes a pipeline of small pure functions. Rule: after extracting, verify callers still pass all tests and gate stays green |

## Weaknesses (updated Cycle 60 — 2026-12-17)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Startup sync `fs` calls kept deliberately** | `utils/package-root.ts`, `utils/program-name.ts`, `extensions/hooks/auto-continue-reminder.ts`, `extensions/piclaw-header.ts`, `extensions/providers/ofm-provider/chain-store.ts`, `utils/asset-path.ts` all use sync `fs` at module scope or startup | Symptom: startup code reads files synchronously once per process. Not a hot path; converting to async would cascade to callers (`program-name.ts` → `dependencies.ts`, `chain-store.ts` → `commands.ts`/`index.ts`) and break many tests. Kept per §14 Surgical. Fix: none needed; startup fs is acceptable |

## Weaknesses (updated Cycle 61 — 2026-12-17)

| Weakness | Evidence | Failure signature |
|---|---|---|
| **Large method hidden inside a class** | `team-manager-impl-core.ts` had `getTeamStatus` (~30 lines), `applyFailureResult` (~20 lines), `releaseTask` (~25 lines) — each mixed multiple concerns (counting statuses + building task list; marking failed/pending + adding to pending indices; checking release condition + resetting task + setting role idle) | Symptom: method does too many things; hard to test in isolation; hard to reason about. Fix: extract each concern into its own private method ≤15 lines; the orchestrator method becomes a 3-4 line call sequence. Rule: after extracting, verify callers still pass all tests and gate stays green |

