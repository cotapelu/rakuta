# Agent Weakness Profile

**Purpose**: Track known fragile modules, error-prone patterns, and high-cost change areas.

---

## Fragile Modules

| Module | Reason | Failure Rate | Last Incident |
|--------|--------|--------------|---------------|
| `src/extensions/team/team-manager.ts` | 1105 lines, God Object, complex concurrency logic, lock management | High | Multiple test flakiness in team tests |
| `src/extensions/tools/bash-actions.ts` | 836 lines, God Object, command execution, rate limiting, caching | Medium | Rate limit errors in CI |
| `src/extensions/capability-system/plugin-loader.ts` | 482 lines, dynamic imports, plugin lifecycle | Medium | Plugin loading failures |
| `src/extensions/master-tool/command-executor.ts` | 457 lines, command execution pipeline | Low | Before/after hook errors |
| `src/extensions/master-tool/master-tool.ts` | 457 lines, command registry, execution | Low | Command not found errors |
| `src/extensions/providers/ofm-provider/catalog.ts` | 434 lines, provider catalog management | Low | Model loading issues |
| `src/extensions/providers/ofm-provider/chains.ts` | 430 lines, chain processing | Low | Chain evaluation errors |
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
| Team system refactor | 1105 lines, deep integration with pi-coding-agent | 16-24h | HIGH |
| Bash actions refactor | 836 lines, core tool infrastructure | 12-16h | HIGH |
| Multi-agent runtime | Complex worker threading, message passing | 8-12h | MEDIUM |
| Capability system plugin loader | Dynamic imports, lifecycle management | 6-8h | MEDIUM |
| OFM provider chains | Chain logic, token saver integration | 6-8h | MEDIUM |

---

## Recurring Debt

| Type | Count | Trend | Notes |
|------|-------|-------|-------|
| Files >300 lines | **34** (was 13 — recount Cycle 31: the early cycle counted only stateful classes) | ➡️ Stable | See prioritized queue below |
| True God Objects (stateful/mixed responsibility) | ~12 | ➡️ Stable | team-manager (1104), bash-actions (836), extension (692), plugin-loader (603), master-tool (457), command-executor (467), command-registry (434), session registry (456)/manager (364), task-manager (371), todos-tool (772), memory-tool (321), tool-template (436) |
| Cohesive collections (long file, small independent functions) | ~14 | ➡️ Stable | dimensions.ts (1103, 41 fns), ast-detectors.ts (444, 37 fns), quality_gate (836), call_graph (406), ast_query (360), benchmark (358), analyze (352), complexity (316), dependency_tree (501) — length ≠ debt; extract-group, don't split |
| Fat-function modules | 8 | 📉 Improving | chains.ts, fingerprint.ts, transport.ts, catalog.ts, commands.ts, cli.ts, token-saver/index.ts, ofm lanes — refactor by function, not file |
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
| **God Object (stateful)** | ~12 files, worst: team-manager.ts (1104, 22 methods), bash-actions.ts (836) | CRITICAL |
| **Blocking I/O** | 15+ files with sync fs | HIGH |
| **Feature Envy** | team-manager accesses taskManager, agentMonitor, workspace, messageBus extensively | MEDIUM |
| **Shotgun Surgery** | Team operations spread across team-manager, team-tool, team-ops-tool, task-manager | MEDIUM |
| **Magic Constants** | Timeouts, retry counts scattered | LOW |

---

## God-Object Queue (Cycle 31 recount — effort from EVOLUTION.md, risk = blast radius)

| Priority | File | Lines | Why | Effort | Risk |
|---|---|---|---|---|---|
| P0 | `team/team-manager.ts` | 1104 | 22 methods, concurrency (locks, zombie detection), test flakiness history | 16-24h | HIGH |
| P0 | `tools/bash-actions.ts` | 836 | Core tool infra, rate limiting, caching, injection surface | 12-16h | HIGH |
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
