# Evolution Roadmap (3-6 months)

**Purpose**: Track strategic refactors, infrastructure evolution, and debt reduction trajectory.

---

## Current Trajectory (as of 2026-12-09)

- **Health Score**: ~51/100 (baseline)
- **Quality Gate**: 86/100 (below 90 threshold)
- **Test Count**: 2484 passing
- **Coverage**: Statements 93.64%, Branches 87.67%, Functions 93.72%, Lines 94.83%
- **Key Blockers**: 13 God Objects, extensive blocking I/O, missing evolution tracking

---

## Upcoming Refactors (Priority Order)

| Priority | Module | Reason | Estimated Effort | Target Date |
|----------|--------|--------|------------------|-------------|
| **P0** | `team-manager.ts` (1105 lines) | God Object, concurrency complexity, test flakiness | 16-24h | Week 1-2 |
| **P0** | `bash-actions.ts` (836 lines) | God Object, core tool infra, security surface | 12-16h | Week 2-3 |
| **P1** | `plugin-loader.ts` (482 lines) | Dynamic imports, plugin lifecycle | 6-8h | Week 3-4 |
| **P1** | `command-executor.ts` (457 lines) | Command pipeline, hook management | 6-8h | Week 4 |
| **P1** | `master-tool.ts` (457 lines) | Registry + execution coupling | 6-8h | Week 4-5 |
| **P2** | `extension.ts` (437 lines) | Capability system core | 4-6h | Week 5 |
| **P2** | `catalog.ts` (434 lines) | OFM provider catalog | 4-6h | Week 5-6 |
| **P2** | `chains.ts` (430 lines) | Chain evaluation logic | 4-6h | Week 6 |
| **P2** | `cli.ts` (426 lines) | CLI entry point | 4-6h | Week 6 |
| **P2** | `command-registry.ts` (399 lines) | Command scanning | 4-6h | Week 6-7 |
| **P3** | `commands.ts` (386 lines) | OFM commands | 3-4h | Week 7 |
| **P3** | `task-manager.ts` (371 lines) | Task management | 3-4h | Week 7 |
| **P3** | `fingerprint.ts` (370 lines) | Fingerprinting | 3-4h | Week 7-8 |

---

## Blocking I/O Elimination Plan

| Phase | Files | Approach | Target |
|-------|-------|----------|--------|
| **Phase 1** | cli/dependencies.ts, cli/session-operations.ts, cli/session-mutations.ts, cli/session-store.ts | Replace with async fs (fs.promises) | Week 1 |
| **Phase 2** | ofm-provider/saver-stats.ts, disclaimer.ts, saver-store.ts, chain-store.ts | Add async variants, deprecate sync | Week 2 |
| **Phase 3** | context-logger.ts, skill-reader.ts, keybinding-extension.ts | Replace sync with async | Week 3 |

---

## Infrastructure Evolution

| Initiative | Rationale | Timeline |
|------------|-----------|----------|
| **Add complexity linting** | Enforce ≤10 cyclomatic, ≤20 lines/function in CI | Week 1 |
| **Add duplication detection** | Catch copy-paste >5 lines | Week 1 |
| **Automated dependency updates** | Dependabot + weekly audit fix | Week 2 |
| **Performance benchmarks** | Baseline p50/p99 for key operations | Week 3 |
| **Structured logging migration** | JSON logs with correlation IDs | Week 4 |
| **OpenTelemetry integration** | Distributed tracing for multi-agent | Week 5-6 |
| **Health check endpoints** | /health/live, /health/ready for all services | Week 6 |
| **Circuit breaker standardization** | Unified pattern across all external calls | Week 7 |

---

## Debt Reduction Plan

| Debt Type | Current | Target | Strategy |
|-----------|---------|--------|----------|
| **God Objects** | 13 files >300 lines | 0 files >300 lines | Extract classes, apply Single Responsibility |
| **Blocking I/O** | 15+ files | 0 sync fs in hot paths | Async fs.promises, worker threads for CPU-bound |
| **Branch Coverage** | 87.67% | ≥90% | Add tests for error paths, edge cases |
| **JSDoc Coverage** | ~70% | ≥95% public APIs | Enforce in CI, generate templates |
| **Outdated Dependencies** | 8 packages | 0 critical, ≤2 minor | Weekly `npm update`, monthly major review |
| **Security Vulnerabilities** | 1 (minimatch) | 0 | Audit fix, upgrade pi-coding-agent |

---

## Architecture Evolution

| Area | Current State | Target State | Migration Path |
|------|---------------|--------------|----------------|
| **Team System** | Monolithic AgentTeam (1105 lines) | Modular: TaskManager, AgentMonitor, Workspace, MessageBus separate | Extract classes, maintain interface |
| **Bash Actions** | Monolithic executor (836 lines) | Separate: ShellExecutor, GlobExecutor, Cache, RateLimiter | Extract strategies |
| **Capability System** | Plugin loader + registry coupled | Separate: PluginLoader, CapabilityRegistry, CapabilityExecutor | Phase 1: extract loader |
| **OFM Provider** | Chains, catalog, commands in large files | Domain-driven: ChainEngine, ModelCatalog, CommandRouter | Extract per-domain |
| **Session Management** | Multiple files with sync fs | Unified SessionStore with async backend | Single async interface |

---

## Success Metrics (3-Month Targets)

| Metric | Current | 3-Month Target | Measurement |
|--------|---------|----------------|-------------|
| **Quality Gate Score** | 86/100 | ≥95/100 | CI gate |
| **Health Score** | 51/100 | ≥75/100 | Weekly calc |
| **God Objects** | 13 | 0 | LOC analysis |
| **Blocking I/O** | 15+ files | 0 in hot paths | Grep audit |
| **Branch Coverage** | 87.67% | ≥90% | CI coverage |
| **JSDoc Coverage** | ~70% | ≥95% | Doc coverage tool |
| **Critical Vulnerabilities** | 1 | 0 | npm audit |
| **MTTR (Mean Time to Recovery)** | Unknown | <30 min | Incident log |

---

## Review Schedule

- **Weekly**: Health score calculation, metric trends
- **Bi-weekly**: Refactor progress review, blocker resolution
- **Monthly**: Dependency audit, security scan, architecture review
- **Quarterly**: Full evolution roadmap update, strategy adjustment
---

## Cycle 2 Update (2026-12-10) — Gate integrity before feature work

- **Trajectory change**: the top blocker class is now *gate trust* (metrics that were never measured correctly), not only God Objects. Before Cycle 2, 4 of 9 quality gates were broken on first real execution; all now run with parsed verdicts + regression controls.
- **New actionable debt (measured, not estimated)**: 156 functions >20 lines, 35 functions complexity >10 (TS-compiler measurement via `scripts/quality-budget-lib.ts`, ratchet-enforced — only decreases allowed). Worst offenders listed by the gate: `chains.ts` functions at 40-78 lines/complexity 40, `fingerprint.ts` `applyFingerprint` 79 lines/complexity 28 — these top the refactor queue above the God-Object list because they are cheap wins the ratchet now forces.
- **Next refactors (inserted at front)**:
  1. `src/extensions/providers/ofm-provider/chains.ts` — 3 functions over budget (P1, 2-4h)
  2. `src/extensions/providers/ofm-provider/fingerprint.ts` — `applyFingerprint` over budget (P1, 1-2h)
  3. `team-manager.ts` God Object (unchanged, P0, 16-24h)
  4. Correlation-ID log field unification (COMPLIANCE gap, Cycle 2 registered, P2)
- **Infrastructure evolution**: OTel path is now real (was dead code). When `@opentelemetry/api` is installed (optional dep) every capability call emits a span with `PI_TRACE` gating; embedding hosts can inject their own tracer via `setOtelLoader`.
