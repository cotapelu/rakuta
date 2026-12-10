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
| God Objects (>300 lines) | 13 | 📈 Increasing | New features added to existing large files |
| Blocking I/O (sync fs) | 15+ files | 📈 Increasing | New providers use sync fs |
| Missing JSDoc | ~30% public APIs | ➡️ Stable | No enforcement in CI |
| Outdated deps | 8 packages | ➡️ Stable | Monthly check needed |
| Test coverage gaps | Branches 87.67% | 📉 Decreasing | Branch coverage below 90% target |

---

## Anti-Patterns Detected

| Pattern | Locations | Severity |
|---------|-----------|----------|
| **God Object** | 13 files >300 lines | CRITICAL |
| **Blocking I/O** | 15+ files with sync fs | HIGH |
| **Feature Envy** | team-manager accesses taskManager, agentMonitor, workspace, messageBus extensively | MEDIUM |
| **Shotgun Surgery** | Team operations spread across team-manager, team-tool, team-ops-tool, task-manager | MEDIUM |
| **Magic Constants** | Timeouts, retry counts scattered | LOW |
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
